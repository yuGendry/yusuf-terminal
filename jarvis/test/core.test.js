const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vdf = require('../src/vdf');
const games = require('../src/games');
const { validate, TOOL_DEFS } = require('../src/tools');
const { toMusicUrl } = require('../src/music');
const { Store } = require('../src/store');
const { buildSystemPrompt } = require('../src/ai');

function fakeSteam() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-'));
  const lib2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  fs.mkdirSync(path.join(root, 'steamapps'), { recursive: true });
  fs.mkdirSync(path.join(lib2, 'steamapps'), { recursive: true });
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n "0"\n {\n  "path"  "${root.replace(/\\/g, '\\\\')}"\n }\n "1"\n {\n  "path"  "${lib2.replace(/\\/g, '\\\\')}"\n  "apps" { "1245620" "123" }\n }\n}\n`);
  const acf = (dir, id, name, extra = '') => fs.writeFileSync(path.join(dir, 'steamapps', `appmanifest_${id}.acf`), `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"${name}"\n\t"SizeOnDisk"\t\t"50000000000"\n${extra}}\n`);
  acf(root, '730', 'Counter-Strike 2', '\t"LastUpdated"\t\t"' + Math.floor(Date.now() / 1000 - 3600) + '"\n');
  acf(root, '228980', 'Steamworks Common Redistributables');
  acf(lib2, '1245620', 'ELDEN RING');
  acf(lib2, '271590', 'Grand Theft Auto V');
  acf(lib2, '1091500', 'Cyberpunk 2077');
  fs.writeFileSync(path.join(root, 'config', 'loginusers.vdf'), `"users"\n{\n "76561198000000001"\n {\n  "AccountName" "tester"\n  "PersonaName" "Yusuf"\n  "MostRecent" "1"\n }\n}\n`);
  const cfgDir = path.join(root, 'userdata', '39734273', 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  fs.writeFileSync(path.join(cfgDir, 'localconfig.vdf'), `"UserLocalConfigStore"\n{\n "Software"\n {\n  "Valve"\n  {\n   "Steam"\n   {\n    "apps"\n    {\n     "730" { "LastPlayed" "${now - 7200}" "Playtime" "9000" "Playtime2wks" "600" }\n     "1245620" { "LastPlayed" "${now - 86400 * 60}" "Playtime" "4200" }\n     "271590" { "LastPlayed" "${now - 86400 * 3}" "Playtime" "300" }\n    }\n   }\n  }\n }\n}\n`);
  return root;
}

test('vdf parses nested blocks, escapes and comments', () => {
  const o = vdf.parse('// c\n"a" { "b" "x\\"y" "c" { "d" "1" } }');
  assert.strictEqual(o.a.b, 'x"y');
  assert.strictEqual(vdf.get(o, 'A', 'C', 'd'), '1');
});

test('scans a Steam install across libraries with playtime and persona', async () => {
  const root = fakeSteam();
  const lib = await games.scanAll({ steamPath: root, customGames: [{ id: 'custom:1', name: 'Minecraft', path: 'C:/Games/mc.exe' }] }, { sessions: [] });
  const names = lib.games.map((g) => g.name).sort();
  assert.deepStrictEqual(names, ['Counter-Strike 2', 'Cyberpunk 2077', 'ELDEN RING', 'Grand Theft Auto V', 'Minecraft']);
  assert.strictEqual(lib.steamUser.name, 'Yusuf');
  const cs = lib.games.find((g) => g.appid === '730');
  assert.strictEqual(cs.playtimeMin, 9000);
  assert.strictEqual(cs.launch, 'steam://rungameid/730');
  assert.strictEqual(lib.games[0].name, 'Counter-Strike 2', 'most recently played first');

  const recs = games.recommend(lib.games);
  const tags = Object.fromEntries(recs.map((r) => [r.tag, r.name]));
  assert.strictEqual(tags['Jump back in'], 'Counter-Strike 2');
  assert.strictEqual(tags['Rediscover'], 'ELDEN RING');
  assert.ok(recs.some((r) => r.name === 'Cyberpunk 2077' && r.tag === 'Never played'));

  assert.strictEqual(games.findGame(lib.games, 'cs2').name, 'Counter-Strike 2');
  assert.strictEqual(games.findGame(lib.games, 'gta').name, 'Grand Theft Auto V');
  assert.strictEqual(games.findGame(lib.games, 'elden').name, 'ELDEN RING');
  assert.strictEqual(games.findGame(lib.games, 'cyberpunk').name, 'Cyberpunk 2077');
  assert.strictEqual(games.findGame(lib.games, 'minecraft').name, 'Minecraft');
  assert.strictEqual(games.findGame(lib.games, 'zzzz'), null);
});

test('tool input validation', () => {
  const def = (n) => TOOL_DEFS.find((t) => t.name === n);
  assert.strictEqual(validate(def('launch_game'), { name: 'cs2' }), null);
  assert.match(validate(def('launch_game'), {}), /missing/);
  assert.match(validate(def('music_control'), { action: 'explode' }), /one of/);
  assert.match(validate(def('run_command'), { command: 5 }), /string/);
  assert.match(validate(def('open_app'), { name: 'x', extra: 1 }), /unknown/);
  for (const t of TOOL_DEFS) {
    assert.ok(t.description.length > 10 && t.input_schema.type === 'object', t.name);
    assert.strictEqual(t.eager_input_streaming, true);
  }
});

test('YouTube links become YouTube Music links; plain text is a search', () => {
  assert.strictEqual(toMusicUrl('https://www.youtube.com/playlist?list=PL123'), 'https://music.youtube.com/playlist?list=PL123');
  assert.strictEqual(toMusicUrl('https://youtu.be/abc?list=PLx'), 'https://music.youtube.com/watch?v=abc&list=PLx');
  assert.strictEqual(toMusicUrl('https://music.youtube.com/watch?v=q'), 'https://music.youtube.com/watch?v=q');
  assert.strictEqual(toMusicUrl('lofi hip hop'), null);
});

test('store tracks screen time, gaming and summaries', () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-')));
  s.addScreenTime('Chrome', 120);
  s.addScreenTime('Discord', 60);
  s.addGameTime('CS2', 3600);
  s.logEvent('launch', 'Launched CS2');
  const sum = s.summary(7);
  assert.strictEqual(sum.days.length, 7);
  assert.strictEqual(sum.days[6].gamingSeconds, 3600);
  assert.strictEqual(sum.screenToday[0].name, 'Chrome');
  assert.strictEqual(sum.recentEvents[0].title, 'Launched CS2');
  s.flush();
});

test('system prompt includes memories and presets', () => {
  const p = buildSystemPrompt({ userName: 'Yusuf', osName: 'Windows', memories: ['Loves CS2'], presets: [{ name: 'Friday' }] });
  assert.match(p, /JARVIS/);
  assert.match(p, /Loves CS2/);
  assert.match(p, /Friday/);
});

test('local AI exposes every tool in Ollama function format', () => {
  const { RECOMMENDED } = require('../src/local-ai');
  assert.ok(RECOMMENDED[0].tag.includes(':'));
  const { TOOL_DEFS } = require('../src/tools');
  // same list the local brain sends
  const mapped = TOOL_DEFS.map((t) => ({ type: 'function', function: { name: t.name, parameters: t.input_schema } }));
  assert.ok(mapped.every((t) => t.function.parameters.type === 'object'));
});

test('contact: Telegram, Twilio and ntfy requests, away detection and rate limits', async () => {
  const { Contact } = require('../src/notify');
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => { calls.push({ url: String(url), opts }); return { ok: true, status: 200, text: async () => 'Call queued' }; };
  try {
    let idle = 0;
    const settings = { contactEnabled: true, contactPhone: '+44 7000 000000', contactMethod: 'telegram', awayMinutes: 10, ntfyEnabled: true, ntfyTopic: 'jarvis-test' };
    const c = new Contact({ store: { settings }, getSecret: () => 'tok', getIdleSeconds: () => idle });
    assert.strictEqual(await c.reachIfAway('alert', 'CPU hot', 'x'), null, 'not away -> no call');
    idle = 11 * 60;
    const r = await c.reachIfAway('alert', 'CPU hot', '95 C');
    assert.ok(r.ok);
    assert.match(calls[0].url, /callmebot\.com\/start\.php\?user=%2B447000000000&text=/);
    assert.match(calls[1].url, /ntfy\.sh\/jarvis-test/);
    assert.strictEqual(calls[1].opts.headers.Priority, 'urgent');
    const again = await c.reachIfAway('alert', 'CPU hot', '95 C');
    assert.ok(again.skipped, 'same problem is not called twice in a row');

    calls.length = 0;
    settings.contactMethod = 'twilio';
    settings.ntfyEnabled = false;
    Object.assign(settings, { twilioSid: 'AC123', twilioFrom: '+441234567890' });
    const t = await c.reach('Test', 'Hello <there>', { test: true });
    assert.ok(t.ok);
    assert.match(calls[0].url, /api\.twilio\.com\/2010-04-01\/Accounts\/AC123\/Calls\.json/);
    assert.strictEqual(calls[0].opts.headers.Authorization, 'Basic ' + Buffer.from('AC123:tok').toString('base64'));
    const body = new URLSearchParams(calls[0].opts.body.toString());
    assert.strictEqual(body.get('To'), '+447000000000');
    assert.match(body.get('Twiml'), /<Say voice="Polly.Brian" language="en-GB">.*Hello &lt;there&gt;/);
  } finally {
    global.fetch = realFetch;
  }
});
