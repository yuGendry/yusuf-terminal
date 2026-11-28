// Game library: scans Steam + Epic Games installs, merges custom games,
// reads Steam playtime, builds recommendations and fuzzy-finds games by name.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const vdf = require('./vdf');

const IS_WIN = process.platform === 'win32';
const STEAM_ID64_BASE = 76561197960265728n;

// Things Steam installs that aren't games.
const NON_GAME_IDS = new Set(['228980', '1070560', '1391110', '1628350', '1493710', '1826330', '250820', '1161040', '1580130', '2180100', '2348590', '1887720']);
const NON_GAME_NAME = /(proton|steam linux runtime|steamworks|redistributable|soundtrack|dedicated server|sdk$|steamvr)/i;

function execFileP(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 8000, ...opts }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

async function regValue(key, name) {
  if (!IS_WIN) return null;
  const out = await execFileP('reg', ['query', key, '/v', name]);
  const m = out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`, 'i'));
  return m ? m[1].trim() : null;
}

async function findSteamPath(override) {
  const candidates = [];
  if (override) candidates.push(override);
  if (IS_WIN) {
    const hkcu = await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');
    if (hkcu) candidates.push(hkcu.replace(/\//g, '\\'));
    const hklm = await regValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath');
    if (hklm) candidates.push(hklm);
    candidates.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(os.homedir(), 'Library/Application Support/Steam'));
  } else {
    candidates.push(
      path.join(os.homedir(), '.steam/steam'),
      path.join(os.homedir(), '.local/share/Steam'),
      path.join(os.homedir(), '.var/app/com.valvesoftware.Steam/.local/share/Steam'),
    );
  }
  return candidates.find((p) => exists(path.join(p, 'steamapps'))) || null;
}

function steamLibraries(steamPath) {
  const libs = new Set([steamPath]);
  const text = readText(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  if (text) {
    const root = vdf.get(vdf.parse(text), 'libraryfolders') || {};
    for (const [key, val] of Object.entries(root)) {
      if (!/^\d+$/.test(key)) continue;
      const p = typeof val === 'string' ? val : val && val.path;
      if (p) libs.add(p.replace(/\\\\/g, '\\'));
    }
  }
  return [...libs].filter((p) => exists(path.join(p, 'steamapps')));
}

function steamUsers(steamPath) {
  const text = readText(path.join(steamPath, 'config', 'loginusers.vdf'));
  if (!text) return [];
  const users = vdf.get(vdf.parse(text), 'users') || {};
  return Object.entries(users).map(([id64, u]) => {
    let accountId = null;
    try { accountId = String(BigInt(id64) - STEAM_ID64_BASE); } catch { /* ignore */ }
    return {
      id64, accountId,
      name: vdf.get(u, 'PersonaName') || vdf.get(u, 'AccountName') || '',
      mostRecent: vdf.get(u, 'MostRecent') === '1',
      timestamp: Number(vdf.get(u, 'Timestamp') || 0),
    };
  });
}

// Returns { appid: { lastPlayed(ms), playtimeMin, playtime2wkMin } }
function steamPlaytime(steamPath, users) {
  const dir = path.join(steamPath, 'userdata');
  let ids = [];
  try { ids = fs.readdirSync(dir).filter((d) => /^\d+$/.test(d)); } catch { return {}; }
  const recent = users.find((u) => u.mostRecent) || users.sort((a, b) => b.timestamp - a.timestamp)[0];
  // Prefer the most recent login; otherwise the localconfig modified last.
  let chosen = recent && ids.includes(recent.accountId) ? recent.accountId : null;
  if (!chosen) {
    let best = 0;
    for (const id of ids) {
      try {
        const m = fs.statSync(path.join(dir, id, 'config', 'localconfig.vdf')).mtimeMs;
        if (m > best) { best = m; chosen = id; }
      } catch { /* none */ }
    }
  }
  if (!chosen) return {};
  const text = readText(path.join(dir, chosen, 'config', 'localconfig.vdf'));
  if (!text) return {};
  const apps = vdf.get(vdf.parse(text), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps') || {};
  const out = {};
  for (const [appid, a] of Object.entries(apps)) {
    if (!a || typeof a !== 'object') continue;
    out[appid] = {
      lastPlayed: Number(vdf.get(a, 'LastPlayed') || 0) * 1000,
      playtimeMin: Number(vdf.get(a, 'Playtime') || 0),
      playtime2wkMin: Number(vdf.get(a, 'Playtime2wks') || 0),
    };
  }
  return out;
}

function steamCovers(steamPath, appid) {
  const local = [];
  const cache = path.join(steamPath, 'appcache', 'librarycache');
  for (const p of [
    path.join(cache, `${appid}_library_600x900.jpg`),
    path.join(cache, String(appid), 'library_600x900.jpg'),
  ]) if (exists(p)) local.push(fileUrl(p));
  // Newer Steam clients keep art in hashed subfolders: appcache/librarycache/<appid>/<hash>/library_600x900.jpg
  try {
    const sub = path.join(cache, String(appid));
    for (const d of fs.readdirSync(sub)) {
      const p = path.join(sub, d, 'library_600x900.jpg');
      if (exists(p)) { local.push(fileUrl(p)); break; }
    }
  } catch { /* no folder */ }
  const cdn = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';
  return {
    portrait: [...local, `${cdn}/${appid}/library_600x900.jpg`, `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`],
    header: [`${cdn}/${appid}/header.jpg`, `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`],
    hero: [`${cdn}/${appid}/library_hero.jpg`, `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_hero.jpg`],
  };
}

function fileUrl(p) {
  return 'file:///' + p.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');
}

async function scanSteam(override) {
  const steamPath = await findSteamPath(override);
  if (!steamPath) return { steamPath: null, games: [], user: null };
  const users = steamUsers(steamPath);
  const play = steamPlaytime(steamPath, users);
  const games = [];
  const seen = new Set();
  for (const lib of steamLibraries(steamPath)) {
    const appsDir = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(appsDir).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      const st = vdf.get(vdf.parse(readText(path.join(appsDir, f)) || ''), 'AppState');
      if (!st) continue;
      const appid = String(vdf.get(st, 'appid') || '');
      const name = vdf.get(st, 'name') || `App ${appid}`;
      if (!appid || seen.has(appid) || NON_GAME_IDS.has(appid) || NON_GAME_NAME.test(name)) continue;
      seen.add(appid);
      const flags = Number(vdf.get(st, 'StateFlags') || 0);
      const p = play[appid] || {};
      const lastPlayed = Math.max(p.lastPlayed || 0, Number(vdf.get(st, 'LastPlayed') || 0) * 1000);
      games.push({
        id: `steam:${appid}`,
        source: 'steam',
        appid,
        name,
        installDir: path.join(appsDir, 'common', vdf.get(st, 'installdir') || ''),
        sizeBytes: Number(vdf.get(st, 'SizeOnDisk') || 0),
        lastUpdated: Number(vdf.get(st, 'LastUpdated') || 0) * 1000,
        lastPlayed,
        playtimeMin: p.playtimeMin || 0,
        playtime2wkMin: p.playtime2wkMin || 0,
        needsUpdate: !(flags & 4) || !!(flags & 2),
        covers: steamCovers(steamPath, appid),
        launch: `steam://rungameid/${appid}`,
      });
    }
  }
  const u = users.find((x) => x.mostRecent) || users[0] || null;
  return { steamPath, games, user: u ? { name: u.name, id64: u.id64 } : null };
}

function scanEpic() {
  if (!IS_WIN) return [];
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.item')); } catch { return []; }
  const games = [];
  for (const f of files) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (m.bIsIncompleteInstall || (m.AppCategories && !m.AppCategories.includes('games'))) continue;
      const id = `${m.CatalogNamespace}%3A${m.CatalogItemId}%3A${m.AppName}`;
      games.push({
        id: `epic:${m.AppName}`,
        source: 'epic',
        name: m.DisplayName || m.AppName,
        installDir: m.InstallLocation,
        sizeBytes: Number(m.InstallSize || 0),
        lastPlayed: 0, playtimeMin: 0, playtime2wkMin: 0, lastUpdated: 0,
        covers: { portrait: [], header: [], hero: [] },
        launch: `com.epicgames.launcher://apps/${id}?action=launch&silent=true`,
      });
    } catch { /* bad manifest */ }
  }
  return games;
}

function customGames(list) {
  return (list || []).map((g) => ({
    id: g.id,
    source: 'custom',
    name: g.name,
    installDir: g.path ? path.dirname(g.path) : '',
    exe: g.path,
    args: g.args || '',
    sizeBytes: 0, lastPlayed: g.lastPlayed || 0, playtimeMin: g.playtimeMin || 0, playtime2wkMin: 0, lastUpdated: 0,
    covers: { portrait: g.cover ? [g.cover] : [], header: g.cover ? [g.cover] : [], hero: [] },
    launch: g.path,
  }));
}

// Merge JARVIS's own tracked sessions (works for every launcher) into the game stats.
function mergeTracked(games, activity) {
  const byName = {};
  for (const s of activity.sessions || []) {
    const k = s.gameId || s.name;
    const e = (byName[k] ||= { last: 0, minutes: 0 });
    e.last = Math.max(e.last, s.end || s.start);
    e.minutes += Math.round(((s.end || s.start) - s.start) / 60000);
  }
  for (const g of games) {
    const t = byName[g.id] || byName[g.name];
    if (!t) continue;
    g.lastPlayed = Math.max(g.lastPlayed, t.last);
    if (g.source !== 'steam') g.playtimeMin = Math.max(g.playtimeMin, t.minutes);
  }
  return games;
}

async function scanAll(settings, activity) {
  const steam = await scanSteam(settings.steamPath);
  const games = mergeTracked([...steam.games, ...scanEpic(), ...customGames(settings.customGames)], activity);
  games.sort((a, b) => (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name));
  return { games, steamPath: steam.steamPath, steamUser: steam.user, scannedAt: Date.now() };
}

// ---------- recommendations ----------
const DAY = 86400000;

function recommend(games, now = Date.now()) {
  const picks = [];
  const used = new Set();
  const add = (g, tag, reason) => {
    if (!g || used.has(g.id)) return;
    used.add(g.id);
    picks.push({ ...g, tag, reason });
  };
  const hrs = (m) => (m / 60 >= 10 ? Math.round(m / 60) : (m / 60).toFixed(1));
  const played = games.filter((g) => g.lastPlayed > 0);

  const fresh = (list) => list.find((g) => !used.has(g.id));

  const recent = [...played].sort((a, b) => b.lastPlayed - a.lastPlayed)[0];
  if (recent && now - recent.lastPlayed < 14 * DAY) add(recent, 'Jump back in', `You played this ${ago(recent.lastPlayed, now)}. Pick up where you left off.`);

  const hot = fresh([...games].filter((g) => g.playtime2wkMin > 0).sort((a, b) => b.playtime2wkMin - a.playtime2wkMin));
  if (hot) add(hot, 'On a streak', `${hrs(hot.playtime2wkMin)}h in the last two weeks. You clearly love it right now.`);

  const rediscover = games
    .filter((g) => g.playtimeMin > 300 && g.lastPlayed > 0 && now - g.lastPlayed > 30 * DAY)
    .sort((a, b) => b.playtimeMin - a.playtimeMin)[0];
  if (rediscover) add(rediscover, 'Rediscover', `${hrs(rediscover.playtimeMin)}h played, but you haven't touched it in ${Math.round((now - rediscover.lastPlayed) / DAY)} days.`);

  const fav = fresh([...games].filter((g) => g.playtimeMin > 60).sort((a, b) => b.playtimeMin - a.playtimeMin));
  if (fav) add(fav, 'All-time favourite', `${hrs(fav.playtimeMin)} hours total. One of your most played.`);

  const updated = games.filter((g) => g.lastUpdated && now - g.lastUpdated < 5 * DAY && g.playtimeMin > 0).sort((a, b) => b.lastUpdated - a.lastUpdated)[0];
  if (updated) add(updated, 'Fresh update', `Updated ${ago(updated.lastUpdated, now)}. There may be new content waiting.`);

  const untouched = games.filter((g) => !g.lastPlayed && !g.playtimeMin).sort((a, b) => b.sizeBytes - a.sizeBytes);
  for (const g of untouched.slice(0, 2)) add(g, 'Never played', 'Installed but never launched. Give it a shot tonight?');

  const second = fresh([...played].filter((g) => now - g.lastPlayed < 7 * DAY).sort((a, b) => b.lastPlayed - a.lastPlayed));
  if (second) add(second, 'Played this week', `Last played ${ago(second.lastPlayed, now)}. Keep the run going.`);

  // Fill up with anything else so the row is never empty.
  for (const g of games) { if (picks.length >= 6) break; add(g, 'In your library', g.playtimeMin ? `${hrs(g.playtimeMin)}h played so far.` : 'Ready to play.'); }
  return picks.slice(0, 6);
}

function ago(t, now = Date.now()) {
  const d = now - t;
  if (d < 3600000) return `${Math.max(1, Math.round(d / 60000))} min ago`;
  if (d < DAY) return `${Math.round(d / 3600000)}h ago`;
  if (d < 2 * DAY) return 'yesterday';
  return `${Math.round(d / DAY)} days ago`;
}

// ---------- fuzzy search ----------
const ALIASES = {
  cs: 'counter strike', cs2: 'counter strike 2', csgo: 'counter strike', gta: 'grand theft auto', gtav: 'grand theft auto v', gta5: 'grand theft auto v',
  rdr2: 'red dead redemption 2', rdr: 'red dead redemption', r6: 'rainbow six', siege: 'rainbow six siege', pubg: 'pubg battlegrounds',
  cod: 'call of duty', mw: 'modern warfare', bf: 'battlefield', lol: 'league of legends', dota: 'dota 2', tf2: 'team fortress 2',
  apex: 'apex legends', fn: 'fortnite', mc: 'minecraft', rl: 'rocket league', er: 'elden ring', bg3: 'baldurs gate 3', fh5: 'forza horizon 5',
  ets2: 'euro truck simulator 2', gmod: 'garrys mod', ow: 'overwatch', ow2: 'overwatch 2',
};

const norm = (s) => String(s || '').toLowerCase().replace(/[®™©:'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const acronym = (s) => norm(s).split(' ').map((w) => (/^\d+$|^[ivx]+$/.test(w) ? w : w[0])).join('');

function findGame(games, query) {
  const q = norm(query);
  if (!q) return null;
  const expanded = ALIASES[q.replace(/ /g, '')] || q;
  let best = null;
  let bestScore = 0;
  for (const g of games) {
    const n = norm(g.name);
    let s = 0;
    if (n === q || n === expanded) s = 100;
    else if (String(g.appid) === q) s = 99;
    else if (acronym(g.name) === q.replace(/ /g, '')) s = 90;
    else if (n.startsWith(expanded)) s = 80;
    else if (n.includes(expanded)) s = 70;
    else {
      const words = expanded.split(' ');
      const hit = words.filter((w) => n.split(' ').some((x) => x.startsWith(w))).length;
      s = hit ? (hit / words.length) * 60 : 0;
    }
    if (s > bestScore || (s === bestScore && best && g.lastPlayed > best.lastPlayed)) { best = g; bestScore = s; }
  }
  return bestScore >= 30 ? best : null;
}

module.exports = { scanAll, scanSteam, recommend, findGame, ago, fileUrl, steamLibraries, _norm: norm };
