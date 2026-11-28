// Makes sure Electron's app binary is downloaded and unpacked.
//
// Why this exists: newer npm versions block dependencies' install scripts, so
// Electron never downloads itself. And Electron's own unzipper uses a native
// add-on that Windows (Smart App Control / app control policies) can refuse to
// load ("Cannot find native binding... npm has a bug related to optional
// dependencies"). So we download with @electron/get and unzip with the
// operating system's built-in tools instead: tar.exe / PowerShell on Windows,
// unzip / ditto / tar elsewhere.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.join(__dirname, '..', 'node_modules', 'electron');
const dist = path.join(dir, 'dist');

function platformPath() {
  if (process.platform === 'win32') return 'electron.exe';
  if (process.platform === 'darwin') return 'Electron.app/Contents/MacOS/Electron';
  return 'electron';
}

function isInstalled(version) {
  try {
    const v = fs.readFileSync(path.join(dist, 'version'), 'utf8').trim().replace(/^v/, '');
    const p = fs.readFileSync(path.join(dir, 'path.txt'), 'utf8').trim();
    return v === version && p === platformPath() && fs.existsSync(path.join(dist, p));
  } catch {
    return false;
  }
}

function tryRun(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true });
  return r.status === 0;
}

function unzip(zip, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  if (process.platform === 'win32') {
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(tar) && tryRun(tar, ['-xf', zip, '-C', dest])) return true;
    const ps = `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`;
    return tryRun('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps]);
  }
  if (process.platform === 'darwin' && tryRun('ditto', ['-x', '-k', zip, dest])) return true;
  if (tryRun('unzip', ['-q', '-o', zip, '-d', dest])) return true;
  return tryRun('tar', ['-xf', zip, '-C', dest]);
}

async function main() {
  if (!fs.existsSync(path.join(dir, 'package.json'))) {
    console.error('Electron is not installed. Run "npm install" first.');
    process.exit(1);
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (isInstalled(version)) return;

  console.log(`Downloading Electron ${version} (one time, about 100 MB)...`);
  const { downloadArtifact } = await import('@electron/get');
  let zip;
  try {
    zip = await downloadArtifact({
      version,
      artifactName: 'electron',
      platform: process.platform,
      arch: process.arch,
      checksums: JSON.parse(fs.readFileSync(path.join(dir, 'checksums.json'), 'utf8')),
    });
  } catch (e) {
    console.error(`\nCould not download Electron: ${e.message}\nCheck your internet connection (or antivirus/firewall) and run "npm start" again.`);
    process.exit(1);
  }

  console.log('Unpacking...');
  if (!unzip(zip, dist)) {
    console.error(`\nCould not unpack Electron. You can unzip this file by hand into node_modules\\electron\\dist:\n  ${zip}`);
    process.exit(1);
  }
  const types = path.join(dist, 'electron.d.ts');
  if (fs.existsSync(types)) fs.renameSync(types, path.join(dir, 'electron.d.ts'));
  fs.writeFileSync(path.join(dir, 'path.txt'), platformPath());
  if (!isInstalled(version)) {
    console.error('Electron was unpacked but the app file is missing. Your antivirus may have removed it.');
    process.exit(1);
  }
  console.log('Electron ready.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
