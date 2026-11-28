// Background watcher: live stats, which app is focused (screen time),
// apps opening/closing, game sessions and health alerts.
const { spawn } = require('child_process');
const EventEmitter = require('events');
const path = require('path');
const sys = require('./system');

const POLL_MS = 5000;
const IGNORE_APPS = /^(textinputhost|shellexperiencehost|searchhost|startmenuexperiencehost|lockapp|applicationframehost|systemsettings|nvidia share|nvcontainer|gamebar|gamebarftserver|widgets|jarvis|electron|windowsterminalhost|crossdeviceresume)$/i;

// One long-lived PowerShell that reports focus + windows + Steam's running game every few seconds.
const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System; using System.Runtime.InteropServices;
public class JarvisWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
}
"@
while ($true) {
  $fgPid = 0
  [void][JarvisWin]::GetWindowThreadProcessId([JarvisWin]::GetForegroundWindow(), [ref]$fgPid)
  $apps = @(Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object {
    $p = $null; try { $p = $_.Path } catch {}
    $d = $null; try { $d = $_.Description } catch {}
    [pscustomobject]@{ n = $_.ProcessName; d = $d; t = $_.MainWindowTitle; id = $_.Id; p = $p }
  })
  $steam = (Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -Name RunningAppID -ErrorAction SilentlyContinue).RunningAppID
  $out = [pscustomobject]@{ fg = $fgPid; apps = $apps; steam = $steam }
  [Console]::Out.WriteLine("JARVIS:" + ($out | ConvertTo-Json -Compress -Depth 3))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds ${POLL_MS}
}
`;

class Monitor extends EventEmitter {
  constructor({ store, getGames, getIdleSeconds }) {
    super();
    this.store = store;
    this.getGames = getGames;
    this.getIdleSeconds = getIdleSeconds || (() => 0);
    this.latestStats = null;
    this.history = [];       // last ~2 minutes of stats for sparklines
    this.windows = [];       // currently open windowed apps
    this.foreground = null;  // { name, title }
    this.currentGame = null; // { id, name, start }
    this._prevWindowNames = null;
    this._alerts = {};
    this._ticks = 0;
    this._ps = null;
    this._stopped = false;
  }

  start() {
    this._statsTimer = setInterval(() => this._pollStats(), 2000);
    this._pollStats();
    if (sys.IS_WIN) this._startPowerShell();
    else this._fallbackTimer = setInterval(() => this._pollFallback(), POLL_MS);
  }

  stop() {
    this._stopped = true;
    clearInterval(this._statsTimer);
    clearInterval(this._fallbackTimer);
    if (this._ps) { try { this._ps.kill(); } catch { /* ignore */ } }
    if (this.currentGame) this._endGame();
  }

  async _pollStats() {
    try {
      this._ticks++;
      const s = await sys.getStats({ withGpu: this._ticks % 3 === 1 });
      if (!s.gpu && this.latestStats?.gpu) s.gpu = this.latestStats.gpu;
      this.latestStats = s;
      this.history.push({ t: s.t, cpu: s.cpu, mem: s.mem, gpu: s.gpu?.load ?? null, rx: s.netRx, tx: s.netTx });
      if (this.history.length > 60) this.history.shift();
      this.emit('stats', s);
      this._checkAlerts(s);
    } catch (e) { /* keep going */ }
  }

  _checkAlerts(s) {
    const recent = this.history.slice(-15); // ~30s
    const fire = (key, title, detail) => {
      if (Date.now() - (this._alerts[key] || 0) < 10 * 60000) return;
      this._alerts[key] = Date.now();
      this.store.logEvent('alert', title, detail);
      this.emit('alert', { title, detail });
    };
    if (recent.length >= 15 && recent.every((h) => h.cpu > 92)) fire('cpu', 'CPU maxed out', 'CPU has been above 92% for 30 seconds.');
    if (s.mem > 92) fire('mem', 'Memory almost full', `RAM usage is at ${s.mem}%.`);
    if (s.cpuTemp && s.cpuTemp > 92) fire('temp', 'CPU running hot', `CPU temperature is ${s.cpuTemp}°C.`);
    if (s.gpu?.temp && s.gpu.temp > 87) fire('gtemp', 'GPU running hot', `GPU temperature is ${s.gpu.temp}°C.`);
    for (const d of s.disks || []) if (d.use > 95) fire('disk' + d.mount, 'Disk almost full', `${d.mount} is ${d.use}% full.`);
    if (s.battery && !s.battery.charging && s.battery.percent < 15) fire('batt', 'Battery low', `${s.battery.percent}% remaining.`);
  }

  _startPowerShell() {
    if (this._stopped) return;
    // -EncodedCommand (UTF-16LE base64) avoids any quoting / stdin parsing issues with the multi-line script.
    const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
    this._ps = ps;
    let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('JARVIS:')) continue;
        try { this._handleSnapshot(JSON.parse(line.slice(7))); } catch { /* partial */ }
      }
    });
    ps.on('exit', () => { if (!this._stopped) setTimeout(() => this._startPowerShell(), 5000); });
    ps.on('error', () => {});
  }

  _handleSnapshot(snap) {
    let apps = snap.apps || [];
    if (!Array.isArray(apps)) apps = [apps];
    const windows = apps
      .filter((a) => a && a.n && !IGNORE_APPS.test(a.n) && !(a.n === 'explorer' && a.t === 'Program Manager'))
      .map((a) => ({ name: friendly(a), process: a.n, title: a.t, pid: a.id, path: a.p || '' }));
    const fg = windows.find((w) => w.pid === snap.fg) || null;
    this._ingest(windows, fg, Number(snap.steam || 0));
  }

  async _pollFallback() {
    let fg = null;
    if (sys.IS_MAC) {
      const r = await sys.run('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true']);
      if (r.ok && r.stdout.trim()) fg = { name: r.stdout.trim(), process: r.stdout.trim(), title: '' };
    } else {
      const r = await sys.run('xdotool', ['getactivewindow', 'getwindowname']);
      if (r.ok && r.stdout.trim()) {
        const title = r.stdout.trim();
        fg = { name: title.split(/ [-—–] /).pop(), process: '', title };
      }
    }
    // Detect games by matching running process paths against install folders.
    const games = this.getGames() || [];
    let windows = [];
    if (this._ticks % 2 === 0 && games.length) {
      const procs = await require('systeminformation').processes().catch(() => ({ list: [] }));
      windows = (procs.list || []).filter((p) => p.path || p.command).map((p) => ({ name: p.name, process: p.name, title: '', pid: p.pid, path: path.join(p.path || '', p.name || '') + ' ' + (p.command || '') }));
    }
    this._ingest(windows, fg, 0, true);
  }

  _ingest(windows, fg, steamAppId, partial = false) {
    const now = Date.now();
    const idle = this.getIdleSeconds();

    // Screen time: credit the focused app when you're actually at the PC.
    if (fg && idle < 120 && this.store.settings.focusTracking) this.store.addScreenTime(fg.name, POLL_MS / 1000, now);
    this.foreground = fg;

    // Apps opened / closed (Windows gives us real window lists).
    if (!partial) {
      const names = new Set(windows.map((w) => w.name));
      if (this._prevWindowNames) {
        for (const n of names) if (!this._prevWindowNames.has(n)) this.emit('activity', this.store.logEvent('app-open', `Opened ${n}`));
        for (const n of this._prevWindowNames) if (!names.has(n)) this.emit('activity', this.store.logEvent('app-close', `Closed ${n}`));
      }
      this._prevWindowNames = names;
      this.windows = windows;
    }

    // Game detection.
    const games = this.getGames() || [];
    let game = null;
    if (steamAppId) game = games.find((g) => g.appid === String(steamAppId)) || { id: `steam:${steamAppId}`, name: `Steam game ${steamAppId}` };
    if (!game && windows.length) {
      for (const g of games) {
        if (!g.installDir || g.installDir.length < 6) continue;
        const dir = g.installDir.toLowerCase().replace(/[\\/]+$/, '');
        if (windows.some((w) => (w.path || '').toLowerCase().startsWith(dir) || (w.path || '').toLowerCase().includes(dir + path.sep))) { game = g; break; }
      }
    }
    if (partial && !game && this.currentGame && windows.length === 0) return; // no process data this tick

    if (game && (!this.currentGame || this.currentGame.id !== game.id)) {
      if (this.currentGame) this._endGame();
      this.currentGame = { id: game.id, name: game.name, start: now, lastTick: now };
      this.emit('activity', this.store.logEvent('game-start', `Started playing ${game.name}`));
      this.emit('game', { type: 'start', game: this.currentGame });
    } else if (!game && this.currentGame) {
      this._endGame();
    } else if (game && this.currentGame) {
      const secs = Math.round((now - this.currentGame.lastTick) / 1000);
      this.currentGame.lastTick = now;
      if (secs > 0 && secs < 120) this.store.addGameTime(this.currentGame.name, secs, now);
    }
  }

  _endGame() {
    const g = this.currentGame;
    this.currentGame = null;
    const end = Date.now();
    const minutes = Math.round((end - g.start) / 60000);
    this.store.addSession({ gameId: g.id, name: g.name, start: g.start, end });
    this.emit('activity', this.store.logEvent('game-end', `Stopped playing ${g.name}`, `Session: ${fmtMinutes(minutes)}`));
    this.emit('game', { type: 'end', game: { ...g, end, minutes } });
  }

  snapshot() {
    return {
      stats: this.latestStats,
      history: this.history,
      foreground: this.foreground,
      windows: this.windows.map(({ name, title, process }) => ({ name, title, process })),
      currentGame: this.currentGame,
    };
  }
}

function friendly(a) {
  const d = (a.d || '').trim();
  if (d && d.length <= 40 && !/^(host process|runtime broker|application frame host)/i.test(d)) return d;
  return a.n.charAt(0).toUpperCase() + a.n.slice(1);
}

function fmtMinutes(m) {
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

module.exports = { Monitor, fmtMinutes };
