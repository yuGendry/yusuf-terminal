// JARVIS - main process: windows, tray, hotkey, and the bridge between the UI and your PC.
const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, globalShortcut, safeStorage, powerMonitor, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

const { Store } = require('./src/store');
const games = require('./src/games');
const sys = require('./src/system');
const { Monitor } = require('./src/monitor');
const { Music } = require('./src/music');
const { GameMode } = require('./src/gamemode');
const { Jarvis } = require('./src/ai');
const localAI = require('./src/local-ai');
const { Contact } = require('./src/notify');

const APP_ID = 'com.yugendry.jarvis';

// Installer helper: `JARVIS.exe --create-shortcuts <out.json>` makes the Start Menu and
// Desktop shortcuts (with the right icon and taskbar ID), writes their paths, and exits.
if (process.argv.includes('--create-shortcuts')) {
  app.setName('JARVIS');
  app.whenReady().then(() => {
    const out = process.argv[process.argv.indexOf('--create-shortcuts') + 1];
    const startMenu = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const links = [path.join(startMenu, 'JARVIS.lnk'), path.join(app.getPath('desktop'), 'JARVIS.lnk')];
    const made = [];
    for (const lnk of links) {
      try {
        fs.mkdirSync(path.dirname(lnk), { recursive: true });
        const ok = shell.writeShortcutLink(lnk, 'create', { // 'create' also overwrites an existing one
          target: process.execPath,
          cwd: path.dirname(process.execPath),
          description: 'JARVIS - your PC\'s AI assistant',
          icon: path.join(__dirname, 'assets', 'icon.ico'),
          iconIndex: 0,
          appUserModelId: APP_ID,
        });
        if (ok) made.push(lnk);
      } catch (e) { console.error('shortcut failed', lnk, e.message); }
    }
    if (out) fs.writeFileSync(out, JSON.stringify(made));
    app.exit(made.length ? 0 : 1);
  });
  return;
}

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setName('JARVIS');
// Let YouTube Music start playing without a click, even while its window is hidden.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

let win = null;
let tray = null;
let store, monitor, music, gameMode, jarvis, contact;
let library = { games: [], steamPath: null, steamUser: null, scannedAt: 0 };
let quitting = false;

const ICON = path.join(__dirname, 'assets', 'icon.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray.png');

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  // If JARVIS hits an error mid-task while you're away, let you know.
  if (channel === 'ai:error' && contact && !/API key|isn't downloaded|not set up|isn't installed/i.test(payload.message || '')) {
    contact.reachIfAway('error', 'JARVIS ran into a problem', payload.message || 'Something went wrong while I was working.', 'ai-error');
  }
}

function notify(title, body) {
  if (Notification.isSupported()) new Notification({ title, body, icon: ICON, silent: false }).show();
}

// ---------- API key (encrypted with the OS keychain when available) ----------
function getApiKey() {
  const s = store.settings;
  if (s.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
    try { return safeStorage.decryptString(Buffer.from(s.apiKeyEnc, 'base64')); } catch { /* fall through */ }
  }
  return s.apiKeyPlain || process.env.ANTHROPIC_API_KEY || '';
}
function setApiKey(key) {
  key = String(key || '').trim();
  if (!key) return store.updateSettings({ apiKeyEnc: '', apiKeyPlain: '' });
  if (safeStorage.isEncryptionAvailable()) store.updateSettings({ apiKeyEnc: safeStorage.encryptString(key).toString('base64'), apiKeyPlain: '' });
  else store.updateSettings({ apiKeyPlain: key, apiKeyEnc: '' });
}
// Other secrets (e.g. the Twilio auth token), encrypted the same way.
function getSecret(name) {
  const enc = (store.settings.secrets || {})[name];
  if (!enc) return '';
  if (enc.startsWith('plain:')) return enc.slice(6);
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return ''; }
}
function setSecret(name, value) {
  value = String(value || '').trim();
  const secrets = { ...(store.settings.secrets || {}) };
  if (!value) delete secrets[name];
  else secrets[name] = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(value).toString('base64') : `plain:${value}`;
  store.updateSettings({ secrets });
}
function publicSettings() {
  const { apiKeyEnc, apiKeyPlain, secrets, ...rest } = store.settings;
  const key = getApiKey();
  return { ...rest, hasApiKey: !!key, apiKeyHint: key ? `${key.slice(0, 7)}…${key.slice(-4)}` : '', hasTwilioToken: !!getSecret('twilioToken') };
}

// ---------- library ----------
async function scanLibrary() {
  try {
    library = await games.scanAll(store.settings, store.activity);
  } catch (e) {
    console.error('library scan failed', e);
  }
  send('library', libraryPayload());
  return libraryPayload();
}
function libraryPayload() {
  return { ...library, recommendations: games.recommend(library.games) };
}

async function launchGame(id) {
  const g = library.games.find((x) => x.id === id);
  if (!g) return { ok: false, error: 'Game not found in library' };
  try {
    if (g.source === 'custom') sys.launchExe(g.exe, g.args);
    else await shell.openExternal(g.launch);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const ev = store.logEvent('launch', `Launched ${g.name}`, g.source === 'steam' ? 'via Steam' : g.source === 'epic' ? 'via Epic Games' : '');
  send('activity', ev);
  return { ok: true, launched: g.name };
}

async function confirmAction(title, detail = '') {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  // Waiting on you while you're away: give you a call so the task doesn't sit stuck.
  if (contact) contact.reachIfAway('approval', 'JARVIS needs your approval', `${title}. Come back to the PC to allow or deny it.`, `approval:${title}`);
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Allow', 'Deny'], defaultId: 1, cancelId: 1, noLink: true,
    title: 'JARVIS', message: title, detail, icon: nativeImage.createFromPath(ICON),
  });
  const ok = r.response === 0;
  send('activity', store.logEvent('permission', `${ok ? 'Allowed' : 'Denied'}: ${title}`, detail.slice(0, 200)));
  return ok;
}

// ---------- windows ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1100, minHeight: 700,
    frame: false, show: false, backgroundColor: '#04070c', icon: ICON, title: 'JARVIS',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  // Tell Windows how to relaunch JARVIS from a taskbar pin (otherwise pinning a
  // `npm start` window saves bare electron.exe, which opens an empty Electron app).
  if (process.platform === 'win32') {
    win.setAppDetails({
      appId: APP_ID,
      appIconPath: path.join(__dirname, 'assets', 'icon.ico'),
      appIconIndex: 0,
      relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: 'JARVIS',
    });
  }
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!(store.settings.startMinimized && process.argv.includes('--hidden'))) win.show(); });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!store.settings._trayHintShown) {
      notify('JARVIS is still running', 'I\'m in the system tray. Press Ctrl+Alt+J to summon me.');
      store.updateSettings({ _trayHintShown: true });
    }
  });
  win.on('maximize', () => send('win:state', { maximized: true }));
  win.on('unmaximize', () => send('win:state', { maximized: false }));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); shell.openExternal(url); } });
}

function showWindow(focusChat = false) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (focusChat) send('ui:summon', {});
}

function buildTray() {
  const img = fs.existsSync(TRAY_ICON) ? nativeImage.createFromPath(TRAY_ICON) : nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('JARVIS');
  tray.on('click', () => showWindow());
  refreshTrayMenu();
}
function refreshTrayMenu() {
  if (!tray) return;
  const presets = store.settings.presets || [];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open JARVIS', click: () => showWindow() },
    { label: 'Ask JARVIS…', click: () => showWindow(true) },
    { type: 'separator' },
    {
      label: 'Game Mode',
      submenu: [
        ...(presets.length ? presets.map((p) => ({ label: p.name, click: () => gameMode.engage(p) })) : [{ label: 'No presets yet', enabled: false }]),
        { type: 'separator' },
        { label: 'Disengage', enabled: !!gameMode.active, click: () => gameMode.disengage() },
      ],
    },
    { label: 'Music: Play / Pause', click: () => music.control('toggle') },
    { label: 'Music: Next track', click: () => music.control('next') },
    { label: 'Show music player', click: () => music.ensure(true) },
    { type: 'separator' },
    { label: 'Quit JARVIS', click: () => { quitting = true; app.quit(); } },
  ]));
}

function registerHotkey() {
  globalShortcut.unregisterAll();
  const key = store.settings.hotkey || 'CommandOrControl+Alt+J';
  try { globalShortcut.register(key, () => (win && win.isVisible() && win.isFocused() ? win.hide() : showWindow(true))); } catch { /* invalid accelerator */ }
  try {
    globalShortcut.register('MediaPlayPause', () => music.win && music.control('toggle'));
    globalShortcut.register('MediaNextTrack', () => music.win && music.control('next'));
    globalShortcut.register('MediaPreviousTrack', () => music.win && music.control('previous'));
  } catch { /* taken by another app */ }
}

function applyLoginItem() {
  if (process.platform === 'linux') return;
  // Installed copies run JARVIS.exe directly; `npm start` runs electron.exe and needs the app folder too.
  const args = app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'];
  app.setLoginItemSettings({ openAtLogin: !!store.settings.startWithSystem, args });
}

// ---------- IPC ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return await fn(...args); } catch (e) { console.error(channel, e); return { ok: false, error: e.message }; }
  });
}

function registerIpc() {
  handle('init', async () => ({
    settings: publicSettings(),
    staticInfo: await sys.getStaticInfo(),
    library: libraryPayload(),
    monitor: monitor.snapshot(),
    activity: store.summary(7),
    music: music.state,
    gameMode: gameMode.status(),
    chat: jarvis.history(),
    platform: process.platform,
    version: app.getVersion(),
  }));

  handle('settings:update', (patch) => {
    patch = { ...patch };
    if ('apiKey' in patch) { setApiKey(patch.apiKey); delete patch.apiKey; }
    if ('twilioToken' in patch) { setSecret('twilioToken', patch.twilioToken); delete patch.twilioToken; }
    delete patch.hasApiKey; delete patch.apiKeyHint; delete patch.apiKeyEnc; delete patch.apiKeyPlain; delete patch.secrets; delete patch.hasTwilioToken;
    if (patch.ntfyEnabled && !store.settings.ntfyTopic && !patch.ntfyTopic) patch.ntfyTopic = contact.newTopic();
    const before = store.settings;
    store.updateSettings(patch);
    if ('startWithSystem' in patch) applyLoginItem();
    if (patch.hotkey && patch.hotkey !== before.hotkey) registerHotkey();
    if ('presets' in patch) refreshTrayMenu();
    if ('musicHome' in patch) music._home = patch.musicHome;
    if ('steamPath' in patch || 'customGames' in patch) scanLibrary();
    return publicSettings();
  });

  handle('library:scan', () => scanLibrary());
  handle('game:launch', (id) => launchGame(id));
  handle('game:store', (appid) => shell.openExternal(`steam://store/${appid}`));
  handle('game:folder', (id) => { const g = library.games.find((x) => x.id === id); return g && g.installDir ? shell.openPath(g.installDir) : 'not found'; });
  handle('game:pickExe', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pick the game\'s .exe', properties: ['openFile'], filters: process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe', 'lnk', 'bat', 'url'] }] : [] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('game:addCustom', (g) => {
    const list = [...(store.settings.customGames || []), { id: `custom:${Date.now()}`, name: g.name, path: g.path, args: g.args || '', cover: g.cover || '' }];
    store.updateSettings({ customGames: list });
    return scanLibrary();
  });
  handle('game:removeCustom', (id) => {
    store.updateSettings({ customGames: (store.settings.customGames || []).filter((g) => g.id !== id) });
    return scanLibrary();
  });

  handle('activity:summary', () => store.summary(7));
  handle('monitor:snapshot', () => monitor.snapshot());
  handle('activity:clear', () => { store.activity = { events: [], screen: {}, gaming: {}, sessions: [] }; store._write('activity', true); return store.summary(7); });
  handle('processes:top', () => sys.topProcesses(14));
  handle('process:close', (name, force) => sys.closeApp(name, force));
  handle('app:open', (name) => sys.openApp(name, store.settings.quickApps));
  handle('app:openTarget', (target, label) => sys.openTarget(target, label));
  handle('app:index', () => sys.buildAppIndex().map((a) => ({ name: a.name, target: a.target })));
  handle('url:open', (url) => sys.openUrl(url));

  handle('music:play', (q, opts) => music.play(q, opts || {}));
  handle('music:control', (action, value) => music.control(action, value));
  handle('music:state', () => music.refresh());

  handle('gamemode:engage', (preset) => gameMode.engage(preset));
  handle('gamemode:disengage', () => gameMode.disengage());

  handle('ai:ask', (text) => { jarvis.ask(String(text || '').slice(0, 20000)); return { ok: true }; });
  handle('ai:stop', () => jarvis.stop());
  handle('ai:reset', () => { jarvis.reset(); return { ok: true }; });
  handle('ai:history', () => jarvis.history());

  // Free local AI (Ollama) setup.
  let pullAbort = null;
  handle('local:status', () => localAI.status(store.settings.localModel));
  handle('local:recommended', () => localAI.RECOMMENDED);
  handle('local:install', () => localAI.install((p) => send('local:progress', p)));
  handle('local:start', () => localAI.ensureRunning());
  handle('local:pull', async (model) => {
    pullAbort = new AbortController();
    const m = model || store.settings.localModel;
    const r = await localAI.pull(m, (p) => send('local:progress', { ...p, model: m }), pullAbort.signal).catch((e) => ({ ok: false, error: pullAbort.signal.aborted ? 'Download cancelled.' : e.message }));
    const cancelled = pullAbort.signal.aborted;
    pullAbort = null;
    if (r.ok) store.logEvent('system', `Downloaded AI model ${m}`);
    if (!cancelled) contact.reachIfAway(r.ok ? 'alert' : 'error', r.ok ? 'Your AI model finished downloading' : 'The AI model download failed', r.ok ? `${m} is ready. I can talk now, for free.` : (r.error || 'Unknown error.'), `pull:${m}`);
    return r;
  });
  handle('local:cancelPull', () => { if (pullAbort) pullAbort.abort(); });

  handle('contact:test', async () => {
    const r = await contact.reach('This is a test', 'If you can hear this, I can reach you when something goes wrong while you are away.', { test: true });
    store.logEvent('system', r.ok ? `Test contact sent (${(r.via || []).join(', ')})` : 'Test contact failed', (r.errors || [r.error]).filter(Boolean).join(' | '));
    return r;
  });
  handle('contact:away', () => ({ away: contact.isAway(), idleSeconds: powerMonitor.getSystemIdleTime(), locked: contact.locked }));

  handle('win:minimize', () => win.minimize());
  handle('win:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  handle('win:close', () => win.close());
  handle('win:quit', () => { quitting = true; app.quit(); });
}

// ---------- boot ----------
app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'));
  music = new Music();
  music._home = store.settings.musicHome;
  monitor = new Monitor({ store, getGames: () => library.games, getIdleSeconds: () => powerMonitor.getSystemIdleTime() });
  gameMode = new GameMode({ store, music, launchGame, confirm: confirmAction });
  contact = new Contact({ store, getSecret, getIdleSeconds: () => powerMonitor.getSystemIdleTime() });
  powerMonitor.on('lock-screen', () => { contact.locked = true; });
  powerMonitor.on('unlock-screen', () => { contact.locked = false; });
  const ctx = { store, monitor, music, gameMode, launchGame, confirm: confirmAction, getLibrary: () => library, contact };
  jarvis = new Jarvis({ store, ctx, send, getApiKey });

  registerIpc();
  createWindow();
  buildTray();
  registerHotkey();
  applyLoginItem();

  store.logEvent('system', 'JARVIS online');
  await scanLibrary();
  setInterval(scanLibrary, 10 * 60000);

  monitor.on('stats', (s) => send('stats', s));
  monitor.on('activity', (ev) => send('activity', ev));
  monitor.on('alert', (a) => {
    send('alert', a);
    notify(`JARVIS · ${a.title}`, a.detail);
    contact.reachIfAway('alert', a.title, a.detail, `alert:${a.title}`);
  });
  monitor.on('game', (g) => {
    send('game', g);
    // Free the GPU memory the local AI holds so the game gets all of it.
    if (g.type === 'start' && store.settings.provider !== 'claude') localAI.unload(store.settings.localModel);
    if (g.type === 'end') {
      if (g.game.minutes >= 5) notify('GG', `You played ${g.game.name} for ${g.game.minutes >= 60 ? `${Math.floor(g.game.minutes / 60)}h ${g.game.minutes % 60}m` : `${g.game.minutes} min`}.`);
      if (gameMode.active && gameMode.active.preset.gameId === g.game.id) gameMode.disengage();
      scanLibrary();
    }
  });
  monitor.start();

  music.on('state', (s) => send('music', s));
  music.on('track', (s) => send('activity', store.logEvent('music', `Now playing: ${s.title}`, s.artist)));
  gameMode.on('progress', (s) => { send('gamemode', s); refreshTrayMenu(); });
});

app.on('second-instance', () => showWindow());
app.on('before-quit', () => {
  quitting = true;
  if (gameMode && gameMode.active) gameMode.disengage({ quiet: true });
  monitor && monitor.stop();
  music && music.destroy();
  store && store.flush();
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { /* stay in tray */ });
