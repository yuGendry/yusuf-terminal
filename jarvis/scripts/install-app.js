// Installs JARVIS as its own app: `npm run install-app`
//
// Windows: copies JARVIS into %LOCALAPPDATA%\Programs\JARVIS (no admin needed),
// creates Start Menu + Desktop shortcuts, and registers it in Settings > Apps
// > Installed apps so it can be uninstalled like any other program.
//
// Layout (the standard Electron app layout, no build tools or unsigned installers):
//   JARVIS.exe            <- Electron's runtime, renamed
//   resources\app\        <- this app's code + its runtime dependencies
//   uninstall.ps1
//
// Testing flags: --target <dir> installs somewhere else, --layout-only skips
// shortcuts / registry / launching (lets the layout be checked on any OS).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
const IS_WIN = process.platform === 'win32';
const layoutOnly = flag('--layout-only');

if (!IS_WIN && !layoutOnly) {
  console.error('The one-click installer is for Windows. On macOS/Linux run "npm run dist:mac" or "npm run dist:linux" to build an app.');
  process.exit(1);
}

const target = path.resolve(opt('--target') || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'JARVIS'));
const exeName = IS_WIN ? 'JARVIS.exe' : 'jarvis';
const exePath = path.join(target, exeName);
const appDir = path.join(target, 'resources', 'app');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function step(msg) { console.log(`\n> ${msg}`); }
function run(cmd, args, opts = {}) { return spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true, ...opts }); }

// 1. Electron runtime must be downloaded.
step('Checking Electron');
const ensure = run(process.execPath, [path.join(__dirname, 'ensure-electron.js')]);
if (ensure.status !== 0) process.exit(1);
const electronDist = path.join(ROOT, 'node_modules', 'electron', 'dist');

// 2. Close a running installed copy so its files can be replaced.
if (IS_WIN && !layoutOnly) {
  step('Closing JARVIS if it is running');
  run('taskkill', ['/IM', 'JARVIS.exe', '/F'], { stdio: 'ignore' });
  spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 800'], { stdio: 'ignore' });
}

// 3. Copy Electron's runtime and rename the executable.
step(`Installing to ${target}`);
try {
  fs.rmSync(target, { recursive: true, force: true });
} catch (e) {
  console.error(`Could not replace the old install (${e.message}). Close JARVIS (tray icon > Quit) and try again.`);
  process.exit(1);
}
fs.mkdirSync(target, { recursive: true });
fs.cpSync(electronDist, target, { recursive: true });
const electronExe = path.join(target, IS_WIN ? 'electron.exe' : 'electron');
if (fs.existsSync(electronExe)) fs.renameSync(electronExe, exePath);
fs.rmSync(path.join(target, 'resources', 'default_app.asar'), { force: true });

// 4. Copy the app code.
fs.mkdirSync(appDir, { recursive: true });
for (const item of ['main.js', 'preload.js', 'package.json', 'src', 'renderer', 'assets']) {
  fs.cpSync(path.join(ROOT, item), path.join(appDir, item), { recursive: true });
}

// 5. Copy only the runtime dependencies (not Electron or the build tools).
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
let copied = 0;
for (const [key, info] of Object.entries(lock.packages || {})) {
  if (!key.startsWith('node_modules/') || info.dev || info.devOptional) continue;
  const src = path.join(ROOT, key);
  if (!fs.existsSync(src)) continue; // optional package for another platform
  const dest = path.join(appDir, key);
  if (fs.existsSync(dest)) continue; // nested inside an already-copied package
  fs.cpSync(src, dest, { recursive: true, dereference: true });
  copied++;
}
console.log(`  copied app + ${copied} packages`);

if (layoutOnly) {
  console.log(`\nLayout ready at ${target}`);
  process.exit(0);
}

// 6. Shortcuts (made by JARVIS itself so they carry the right icon and taskbar ID).
step('Creating Start Menu and Desktop shortcuts');
const linksFile = path.join(os.tmpdir(), `jarvis-links-${Date.now()}.json`);
run(exePath, ['--create-shortcuts', linksFile]);
let links = [];
try { links = JSON.parse(fs.readFileSync(linksFile, 'utf8')); fs.rmSync(linksFile, { force: true }); } catch { /* none */ }
if (!links.length) {
  // Fallback: make them with Windows Script Host.
  const icon = path.join(appDir, 'assets', 'icon.ico');
  const ps = [
    '$s = New-Object -ComObject WScript.Shell',
    "$sm = [Environment]::GetFolderPath('Programs')",
    "$dt = [Environment]::GetFolderPath('Desktop')",
    'foreach ($p in @((Join-Path $sm "JARVIS.lnk"), (Join-Path $dt "JARVIS.lnk"))) {',
    `  $l = $s.CreateShortcut($p); $l.TargetPath = '${exePath.replace(/'/g, "''")}'; $l.WorkingDirectory = '${target.replace(/'/g, "''")}'; $l.IconLocation = '${icon.replace(/'/g, "''")},0'; $l.Description = 'JARVIS'; $l.Save(); Write-Output $p`,
    '}',
  ].join('\r\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  links = String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x.endsWith('.lnk') && fs.existsSync(x));
}
links.forEach((l) => console.log(`  ${l}`));
if (!links.length) console.log(`  (could not create shortcuts - you can still run ${exePath})`);

// 7. Uninstaller + "Installed apps" entry.
step('Registering in Windows Installed apps');
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;
const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\JARVIS';
const uninstall = [
  '# JARVIS uninstaller (your settings and history in %APPDATA%\\JARVIS are kept)',
  "$ErrorActionPreference = 'SilentlyContinue'",
  'Stop-Process -Name JARVIS -Force',
  'Start-Sleep -Milliseconds 800',
  ...links.map((l) => `Remove-Item -LiteralPath ${psq(l)} -Force`),
  `Remove-Item -Path ${psq('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\JARVIS')} -Recurse -Force`,
  "$run = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'",
  `(Get-ItemProperty -Path $run).PSObject.Properties | Where-Object { "$($_.Value)" -like ${psq(`*${exePath}*`)} } | ForEach-Object { Remove-ItemProperty -Path $run -Name $_.Name -Force }`,
  `Start-Process -FilePath cmd.exe -ArgumentList ${psq(`/c timeout /t 2 /nobreak & rmdir /s /q "${target}"`)} -WindowStyle Hidden`,
  "Write-Host 'JARVIS has been uninstalled.'",
].join('\r\n');
fs.writeFileSync(path.join(target, 'uninstall.ps1'), uninstall);

let sizeKB = 0;
(function du(p) {
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const f = path.join(p, e.name);
    if (e.isDirectory()) du(f); else sizeKB += Math.ceil(fs.statSync(f).size / 1024);
  }
})(target);

const reg = (name, type, value) => run('reg', ['add', regKey, '/v', name, '/t', type, '/d', String(value), '/f'], { stdio: 'ignore' });
reg('DisplayName', 'REG_SZ', 'JARVIS');
reg('DisplayVersion', 'REG_SZ', pkg.version);
reg('Publisher', 'REG_SZ', pkg.author || 'JARVIS');
reg('DisplayIcon', 'REG_SZ', path.join(appDir, 'assets', 'icon.ico'));
reg('InstallLocation', 'REG_SZ', target);
reg('UninstallString', 'REG_SZ', `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${path.join(target, 'uninstall.ps1')}"`);
reg('NoModify', 'REG_DWORD', 1);
reg('NoRepair', 'REG_DWORD', 1);
reg('EstimatedSize', 'REG_DWORD', sizeKB);
console.log('  done');

// 8. Launch it.
step('Starting JARVIS');
spawn(exePath, [], { detached: true, stdio: 'ignore', cwd: target }).unref();
console.log(`
JARVIS is installed!
  - Open it from the Start menu or the desktop shortcut (search "JARVIS").
  - Right-click it in the taskbar > "Pin to taskbar" to keep it there.
  - Turn on Settings > System > "Start JARVIS when the PC starts" to have it always ready.
  - Uninstall from Windows Settings > Apps > Installed apps > JARVIS.
  - You can delete the downloaded folder now; the installed copy doesn't need it.
`);
