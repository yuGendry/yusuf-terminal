// Everything that touches the operating system: live stats, processes,
// opening apps / files / URLs, closing apps, shell commands, volume and power.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const si = require('systeminformation');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

function electronShell() {
  try { return require('electron').shell; } catch { return null; }
}

function run(cmd, args, { timeout = 15000, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || (err && !stdout ? err.message : '')) });
    });
    if (input) { child.stdin.write(input); child.stdin.end(); }
  });
}

const powershell = (script, opts) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], opts);

// ---------------- stats ----------------
let staticInfo = null;
async function getStaticInfo() {
  if (staticInfo) return staticInfo;
  const [cpu, osInfo, graphics, mem] = await Promise.all([
    si.cpu().catch(() => ({})),
    si.osInfo().catch(() => ({})),
    si.graphics().catch(() => ({ controllers: [] })),
    si.mem().catch(() => ({})),
  ]);
  const gpus = (graphics.controllers || []).filter((g) => g.model && !/basic display|virtual|microsoft/i.test(g.model));
  staticInfo = {
    cpu: `${cpu.manufacturer || ''} ${cpu.brand || ''}`.trim() || os.cpus()[0]?.model || 'CPU',
    cores: cpu.cores || os.cpus().length,
    physicalCores: cpu.physicalCores || null,
    os: `${osInfo.distro || os.type()} ${osInfo.release || ''}`.trim(),
    hostname: os.hostname(),
    user: os.userInfo().username,
    gpu: gpus.map((g) => g.model).join(' + ') || 'GPU',
    vramMB: gpus[0]?.vram || null,
    totalMem: mem.total || os.totalmem(),
  };
  return staticInfo;
}

let lastNet = null;
async function getStats({ withGpu = false } = {}) {
  const [load, mem, temp, net, fsSize, battery, gfx] = await Promise.all([
    si.currentLoad().catch(() => ({})),
    si.mem().catch(() => ({})),
    si.cpuTemperature().catch(() => ({})),
    si.networkStats().catch(() => []),
    si.fsSize().catch(() => []),
    si.battery().catch(() => ({})),
    withGpu ? si.graphics().catch(() => null) : Promise.resolve(null),
  ]);
  const rx = net.reduce((a, n) => a + (n.rx_sec || 0), 0);
  const tx = net.reduce((a, n) => a + (n.tx_sec || 0), 0);
  lastNet = { rx, tx };
  const out = {
    t: Date.now(),
    cpu: Math.round(load.currentLoad ?? 0),
    cpuTemp: temp.main && temp.main > 0 ? Math.round(temp.main) : null,
    memUsed: mem.active ?? mem.used ?? 0,
    memTotal: mem.total ?? os.totalmem(),
    mem: mem.total ? Math.round(((mem.active ?? mem.used) / mem.total) * 100) : 0,
    netRx: Math.max(0, lastNet.rx),
    netTx: Math.max(0, lastNet.tx),
    disks: fsSize.filter((d) => d.size > 5e9).slice(0, 6).map((d) => ({ mount: d.mount, size: d.size, used: d.used, use: Math.round(d.use || 0) })),
    battery: battery && battery.hasBattery ? { percent: battery.percent, charging: battery.isCharging } : null,
    uptime: os.uptime(),
  };
  if (gfx) {
    const g = (gfx.controllers || []).find((c) => c.utilizationGpu != null) || null;
    out.gpu = g ? { load: Math.round(g.utilizationGpu), temp: g.temperatureGpu ?? null, memUsed: g.memoryUsed ?? null, memTotal: g.memoryTotal ?? null } : null;
  }
  return out;
}

async function topProcesses(limit = 12) {
  const p = await si.processes().catch(() => ({ list: [] }));
  const merged = {};
  for (const x of p.list || []) {
    const name = (x.name || '').replace(/\.exe$/i, '');
    if (!name || /^(system idle process|idle|system)$/i.test(name)) continue;
    const e = (merged[name] ||= { name, cpu: 0, memMB: 0, count: 0, pids: [] });
    e.cpu += x.cpu || 0;
    e.memMB += (x.memRss || 0) / 1024;
    e.count++;
    if (e.pids.length < 30) e.pids.push(x.pid);
  }
  const list = Object.values(merged).map((e) => ({ ...e, cpu: Math.round(e.cpu * 10) / 10, memMB: Math.round(e.memMB) }));
  return {
    byCpu: [...list].sort((a, b) => b.cpu - a.cpu).slice(0, limit),
    byMem: [...list].sort((a, b) => b.memMB - a.memMB).slice(0, limit),
    total: (p.list || []).length,
  };
}

// ---------------- app index ----------------
let appIndex = null;
let appIndexAt = 0;

function walk(dir, depth, out, exts) {
  if (depth < 0) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (IS_MAC && e.name.endsWith('.app')) { out.push({ name: e.name.replace(/\.app$/, ''), target: p }); continue; }
      walk(p, depth - 1, out, exts);
    } else if (exts.some((x) => e.name.toLowerCase().endsWith(x))) {
      out.push({ name: e.name.replace(/\.(lnk|url|desktop)$/i, ''), target: p });
    }
  }
}

function buildAppIndex() {
  if (appIndex && Date.now() - appIndexAt < 10 * 60000) return appIndex;
  const out = [];
  if (IS_WIN) {
    const dirs = [
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(os.homedir(), 'Desktop'),
      path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
    ];
    for (const d of dirs) walk(d, 4, out, ['.lnk', '.url']);
  } else if (IS_MAC) {
    for (const d of ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')]) walk(d, 2, out, []);
  } else {
    for (const d of ['/usr/share/applications', path.join(os.homedir(), '.local/share/applications'), '/var/lib/flatpak/exports/share/applications']) {
      const files = [];
      walk(d, 1, files, ['.desktop']);
      for (const f of files) {
        const text = (() => { try { return fs.readFileSync(f.target, 'utf8'); } catch { return ''; } })();
        const m = text.match(/^Name=(.+)$/m);
        out.push({ name: m ? m[1].trim() : f.name, target: f.target });
      }
    }
  }
  const junk = /uninstall|readme|help|license|website|documentation|release notes|support/i;
  appIndex = out.filter((a) => !junk.test(a.name));
  appIndexAt = Date.now();
  return appIndex;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function findApp(name) {
  const q = norm(name);
  let best = null;
  let bestScore = 0;
  for (const a of buildAppIndex()) {
    const n = norm(a.name);
    let s = 0;
    if (n === q) s = 100;
    else if (n.startsWith(q)) s = 80 - Math.min(20, n.length - q.length);
    else if (n.includes(q)) s = 60 - Math.min(20, n.length - q.length);
    else if (q.split(' ').every((w) => n.includes(w))) s = 45;
    if (s > bestScore) { best = a; bestScore = s; }
  }
  return bestScore >= 40 ? best : null;
}

// URI schemes / built-ins that work without searching.
const WIN_BUILTINS = {
  steam: 'steam://open/main', 'steam library': 'steam://open/games', 'steam store': 'steam://store', 'steam friends': 'steam://open/friends',
  'steam big picture': 'steam://open/bigpicture', discord: 'discord://', spotify: 'spotify:', 'epic games': 'com.epicgames.launcher://store', epic: 'com.epicgames.launcher://store',
  xbox: 'xbox:', settings: 'ms-settings:', 'windows settings': 'ms-settings:', 'sound settings': 'ms-settings:sound', 'display settings': 'ms-settings:display',
  'bluetooth': 'ms-settings:bluetooth', 'windows update': 'ms-settings:windowsupdate', 'game bar': 'ms-gamebar:', 'microsoft store': 'ms-windows-store:',
  calculator: 'calculator:', 'task manager': 'exe:taskmgr', notepad: 'exe:notepad', explorer: 'exe:explorer', 'file explorer': 'exe:explorer',
  'command prompt': 'exe:cmd', cmd: 'exe:cmd', powershell: 'exe:powershell', terminal: 'exe:wt', paint: 'exe:mspaint', 'control panel': 'exe:control',
};

async function openApp(name, quickApps = []) {
  const shell = electronShell();
  const q = norm(name);
  const quick = quickApps.find((a) => norm(a.name) === q) || quickApps.find((a) => norm(a.name).includes(q));
  if (quick) return openTarget(quick.target, quick.name);

  if (IS_WIN && WIN_BUILTINS[q]) return openTarget(WIN_BUILTINS[q], name);
  const found = findApp(name);
  if (found) return openTarget(found.target, found.name);

  if (IS_MAC) {
    const r = await run('open', ['-a', name]);
    if (r.ok) return { ok: true, opened: name };
  }
  if (!IS_WIN && !IS_MAC) {
    const r = await run('which', [q.replace(/ /g, '-')]);
    if (r.ok && r.stdout.trim()) {
      spawn(r.stdout.trim(), [], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true, opened: name };
    }
  }
  if (!shell) return { ok: false, error: 'Shell unavailable' };
  return { ok: false, error: `I couldn't find an app called "${name}" in the Start Menu. Try the exact name, or add it under Settings > Quick apps.` };
}

async function openTarget(target, label = target) {
  const shell = electronShell();
  if (target.startsWith('exe:')) {
    const exe = target.slice(4);
    spawn(exe, [], { detached: true, stdio: 'ignore', shell: IS_WIN }).unref();
    return { ok: true, opened: label };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:\\/i.test(target)) {
    await shell.openExternal(target);
    return { ok: true, opened: label };
  }
  if (IS_MAC && target.endsWith('.app')) { await run('open', [target]); return { ok: true, opened: label }; }
  if (!IS_WIN && !IS_MAC && target.endsWith('.desktop')) {
    await run('gtk-launch', [path.basename(target, '.desktop')]);
    return { ok: true, opened: label };
  }
  const err = await shell.openPath(target);
  return err ? { ok: false, error: err } : { ok: true, opened: label };
}

async function openUrl(url) {
  const shell = electronShell();
  let u = String(url || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  if (/^(javascript|file|data|vbscript):/i.test(u)) return { ok: false, error: 'That kind of link is blocked for safety.' };
  await shell.openExternal(u);
  return { ok: true, opened: u };
}

async function openPath(p) {
  const shell = electronShell();
  const expanded = String(p || '')
    .replace(/^~(?=$|[\\/])/, os.homedir())
    .replace(/%([^%]+)%/g, (_, v) => process.env[v] || `%${v}%`);
  const special = { desktop: 'Desktop', downloads: 'Downloads', documents: 'Documents', pictures: 'Pictures', music: 'Music', videos: 'Videos' };
  const target = special[expanded.toLowerCase()] ? path.join(os.homedir(), special[expanded.toLowerCase()]) : expanded;
  if (!fs.existsSync(target)) return { ok: false, error: `Path not found: ${target}` };
  const err = await shell.openPath(target);
  return err ? { ok: false, error: err } : { ok: true, opened: target };
}

function launchExe(exe, args = '') {
  const argv = String(args || '').match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, '')) || [];
  const child = spawn(exe, argv, { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// ---------------- processes ----------------
async function findProcesses(name) {
  const q = norm(name).replace(/ /g, '');
  const p = await si.processes().catch(() => ({ list: [] }));
  return (p.list || []).filter((x) => {
    const n = norm((x.name || '').replace(/\.exe$/i, '')).replace(/ /g, '');
    return n && (n === q || n.startsWith(q) || (q.length >= 4 && n.includes(q)));
  });
}

async function closeApp(name, force = false) {
  const procs = await findProcesses(name);
  if (!procs.length) return { ok: false, error: `No running process matches "${name}".` };
  const names = [...new Set(procs.map((p) => p.name))];
  if (IS_WIN) {
    for (const n of names) await run('taskkill', ['/IM', /\.exe$/i.test(n) ? n : `${n}.exe`, '/T', ...(force ? ['/F'] : [])]);
  } else {
    for (const p of procs) { try { process.kill(p.pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { /* gone */ } }
  }
  return { ok: true, closed: names, count: procs.length };
}

// ---------------- shell ----------------
async function runCommand(command, timeoutSec = 60) {
  const timeout = Math.min(300, Math.max(5, timeoutSec)) * 1000;
  const r = IS_WIN
    ? await powershell(command, { timeout })
    : await run('/bin/sh', ['-c', command], { timeout });
  const clip = (s) => (s.length > 8000 ? s.slice(0, 8000) + `\n...[${s.length - 8000} more characters]` : s);
  return { ok: r.ok, exitCode: r.code, stdout: clip(r.stdout), stderr: clip(r.stderr) };
}

// ---------------- volume / power ----------------
async function setVolume(level) {
  const v = Math.max(0, Math.min(100, Math.round(level)));
  if (IS_WIN) {
    // Volume keys move in 2% steps: go to zero, then step up.
    const ups = Math.round(v / 2);
    await powershell(`$w=New-Object -ComObject WScript.Shell; 1..50|%{$w.SendKeys([char]174)}; if(${ups} -gt 0){1..${ups}|%{$w.SendKeys([char]175)}}`);
  } else if (IS_MAC) {
    await run('osascript', ['-e', `set volume output volume ${v}`]);
  } else {
    await run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', `${v}%`]);
  }
  return { ok: true, volume: v };
}

async function toggleMute() {
  if (IS_WIN) await powershell('(New-Object -ComObject WScript.Shell).SendKeys([char]173)');
  else if (IS_MAC) await run('osascript', ['-e', 'set volume output muted (not (output muted of (get volume settings)))']);
  else await run('pactl', ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']);
  return { ok: true };
}

const HIGH_PERF = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
async function getPowerPlan() {
  if (!IS_WIN) return null;
  const r = await run('powercfg', ['/getactivescheme']);
  const m = r.stdout.match(/([0-9a-f]{8}-[0-9a-f-]{27})\s*\(([^)]+)\)/i);
  return m ? { guid: m[1], name: m[2] } : null;
}
async function setPowerPlan(guid) {
  if (!IS_WIN) return { ok: false, error: 'Power plans are Windows only' };
  let r = await run('powercfg', ['/setactive', guid]);
  if (!r.ok && guid === HIGH_PERF) r = await run('powercfg', ['/setactive', 'SCHEME_MIN']);
  return { ok: r.ok };
}

async function power(action) {
  const map = IS_WIN
    ? { lock: ['rundll32.exe', ['user32.dll,LockWorkStation']], sleep: ['rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']], restart: ['shutdown', ['/r', '/t', '10']], shutdown: ['shutdown', ['/s', '/t', '10']], cancel: ['shutdown', ['/a']] }
    : IS_MAC
      ? { lock: ['pmset', ['displaysleepnow']], sleep: ['pmset', ['sleepnow']], restart: ['osascript', ['-e', 'tell app "System Events" to restart']], shutdown: ['osascript', ['-e', 'tell app "System Events" to shut down']], cancel: ['true', []] }
      : { lock: ['loginctl', ['lock-session']], sleep: ['systemctl', ['suspend']], restart: ['systemctl', ['reboot']], shutdown: ['systemctl', ['poweroff']], cancel: ['shutdown', ['-c']] };
  const m = map[action];
  if (!m) return { ok: false, error: `Unknown power action ${action}` };
  const r = await run(m[0], m[1]);
  return { ok: r.ok, action, note: action === 'restart' || action === 'shutdown' ? 'Happening in 10 seconds. Say "cancel shutdown" to abort.' : undefined };
}

module.exports = {
  IS_WIN, IS_MAC, run, powershell, getStaticInfo, getStats, topProcesses, buildAppIndex, findApp, openApp, openTarget,
  openUrl, openPath, launchExe, findProcesses, closeApp, runCommand, setVolume, toggleMute, getPowerPlan, setPowerPlan, HIGH_PERF, power,
};
