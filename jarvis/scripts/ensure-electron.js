// Newer npm versions block dependencies' install scripts, so Electron never
// downloads its app binary. This runs Electron's own installer if it's missing.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.join(__dirname, '..', 'node_modules', 'electron');
if (!fs.existsSync(path.join(dir, 'package.json'))) {
  console.error('Electron is not installed. Run "npm install" first.');
  process.exit(1);
}
const version = require(path.join(dir, 'package.json')).version;
let installed = '';
try { installed = fs.readFileSync(path.join(dir, 'dist', 'version'), 'utf8').trim().replace(/^v/, ''); } catch { /* not there */ }
const hasPath = fs.existsSync(path.join(dir, 'path.txt'));
if (installed === version && hasPath) process.exit(0);

console.log(`Downloading Electron ${version} (one time, about 100 MB)...`);
const r = spawnSync(process.execPath, [path.join(dir, 'install.js')], { stdio: 'inherit', cwd: dir });
if (r.status !== 0) {
  console.error('\nElectron download failed. Check your internet connection (or antivirus) and run "npm start" again.');
  process.exit(r.status || 1);
}
console.log('Electron ready.');
