// The tools JARVIS's AI can use on your PC, and the code that runs them.
const sys = require('./system');
const { findGame, recommend, ago } = require('./games');
const { fmtMinutes } = require('./monitor');

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOL_DEFS = [
  {
    name: 'get_system_status',
    description: 'Live PC health: CPU/GPU/RAM load, temperatures, disks, network, uptime, battery, plus the hardware specs. Use for questions like "how is my PC doing" or "is anything running hot".',
    input_schema: obj({}),
  },
  {
    name: 'get_running_apps',
    description: 'What is open on the PC right now: open windows, the focused app, the game being played, and the top processes by CPU and memory.',
    input_schema: obj({}),
  },
  {
    name: 'get_activity',
    description: 'What has been going on on the PC: today\'s screen time per app, gaming time per game, the last 7 days of totals, recent gaming sessions and a timeline of recent events (apps opened/closed, games started, alerts).',
    input_schema: obj({ limit: { type: 'integer', description: 'How many recent events to include (default 30).' } }),
  },
  {
    name: 'list_games',
    description: 'The user\'s installed game library (Steam, Epic, and games they added) with total playtime, last played time and size, plus JARVIS\'s built-in recommendations. Call this before recommending what to play.',
    input_schema: obj({ query: { type: 'string', description: 'Optional filter by name.' } }),
  },
  {
    name: 'launch_game',
    description: 'Launch a game by name (fuzzy: "cs2", "gta", "elden ring" all work). Steam games launch through Steam.',
    input_schema: obj({ name: { type: 'string', description: 'Game name or Steam app id.' } }, ['name']),
  },
  {
    name: 'open_app',
    description: 'Open an application by name, e.g. "Discord", "Chrome", "Spotify", "Steam", "OBS", "task manager", "settings". Searches the Start Menu and desktop shortcuts.',
    input_schema: obj({ name: { type: 'string' } }, ['name']),
  },
  {
    name: 'close_app',
    description: 'Close a running application by name (e.g. "chrome", "discord"). Set force to kill it if it will not close normally.',
    input_schema: obj({ name: { type: 'string' }, force: { type: 'boolean' } }, ['name']),
  },
  {
    name: 'open_url',
    description: 'Open a website or app link in the default browser / handler (https://..., steam://..., discord://...).',
    input_schema: obj({ url: { type: 'string' } }, ['url']),
  },
  {
    name: 'open_path',
    description: 'Open a file or folder in its default program / File Explorer. Accepts full paths, ~, %ENV% vars, or shortcuts: desktop, downloads, documents, pictures, music, videos.',
    input_schema: obj({ path: { type: 'string' } }, ['path']),
  },
  {
    name: 'play_music',
    description: 'Play music on YouTube Music. Give a YouTube / YouTube Music link (song, album or playlist) or a search like "lofi hip hop" or "Drake God\'s Plan"; the top result starts playing.',
    input_schema: obj({ query: { type: 'string', description: 'A YouTube/YouTube Music URL or a search query.' }, show_player: { type: 'boolean', description: 'Bring the player window to the front.' } }, ['query']),
  },
  {
    name: 'music_control',
    description: 'Control the YouTube Music player: play, pause, toggle, next, previous, shuffle, like, volume (value 0-100), show or hide the player window.',
    input_schema: obj({ action: { type: 'string', enum: ['play', 'pause', 'toggle', 'next', 'previous', 'shuffle', 'like', 'volume', 'show', 'hide'] }, value: { type: 'number' } }, ['action']),
  },
  {
    name: 'now_playing',
    description: 'What song is playing on YouTube Music right now.',
    input_schema: obj({}),
  },
  {
    name: 'start_game_mode',
    description: 'Engage Game Mode: High Performance power plan, close distracting apps, open companion apps (e.g. Discord), start music, then launch the game. Use a saved preset by name, or describe one inline.',
    input_schema: obj({
      preset: { type: 'string', description: 'Name of a saved Game Mode preset.' },
      game: { type: 'string', description: 'Game to launch (name).' },
      music: { type: 'string', description: 'YouTube Music link or search to play.' },
      open_apps: { type: 'array', items: { type: 'string' } },
      close_apps: { type: 'array', items: { type: 'string' } },
    }),
  },
  {
    name: 'stop_game_mode',
    description: 'End Game Mode: restore the previous power plan and pause the music.',
    input_schema: obj({}),
  },
  {
    name: 'set_volume',
    description: 'Set the PC\'s master volume (0-100), or toggle mute.',
    input_schema: obj({ level: { type: 'number' }, mute_toggle: { type: 'boolean' } }),
  },
  {
    name: 'power_action',
    description: 'Lock, sleep, restart or shut down the PC, or cancel a pending restart/shutdown.',
    input_schema: obj({ action: { type: 'string', enum: ['lock', 'sleep', 'restart', 'shutdown', 'cancel'] } }, ['action']),
  },
  {
    name: 'run_command',
    description: 'Run a shell command on the user\'s PC (PowerShell on Windows, sh elsewhere) and return its output. Full access: use it for anything the other tools cannot do (files, settings, network info, installing via winget, etc.). Prefer safe, read-only commands when just looking things up. The user may be asked to approve it.',
    input_schema: obj({ command: { type: 'string' }, reason: { type: 'string', description: 'One short sentence shown to the user explaining why.' }, timeout_seconds: { type: 'integer' } }, ['command']),
  },
  {
    name: 'contact_me',
    description: 'Call or message the user on their phone (Telegram call, real phone call or phone notification, whatever they set up in Settings). Use when they asked to be told when something finishes (e.g. "call me when the download is done") or something urgent needs them. Do not use for normal replies.',
    input_schema: obj({ title: { type: 'string', description: 'Short headline, e.g. "Download finished".' }, message: { type: 'string', description: 'What to say, one or two sentences.' } }, ['title', 'message']),
  },
  {
    name: 'remember',
    description: 'Save a lasting fact about the user (favourite games, music taste, preferences, their schedule) so you remember it in future chats.',
    input_schema: obj({ fact: { type: 'string' } }, ['fact']),
  },
  {
    name: 'forget',
    description: 'Delete remembered facts that contain the given text.',
    input_schema: obj({ text: { type: 'string' } }, ['text']),
  },
];

// Stream tool inputs as they're generated; we validate them ourselves before running.
for (const t of TOOL_DEFS) t.eager_input_streaming = true;

const DANGEROUS = new Set(['run_command', 'close_app', 'power_action']);

function validate(def, input) {
  const s = def.input_schema;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'input must be an object';
  for (const r of s.required || []) if (input[r] === undefined || input[r] === null || input[r] === '') return `missing required field "${r}"`;
  for (const [k, v] of Object.entries(input)) {
    const p = s.properties[k];
    if (!p) return `unknown field "${k}"`;
    const type = Array.isArray(v) ? 'array' : typeof v;
    if (p.type === 'integer' ? !Number.isInteger(v) : p.type !== type) return `field "${k}" must be ${p.type}`;
    if (p.enum && !p.enum.includes(v)) return `field "${k}" must be one of ${p.enum.join(', ')}`;
    if (p.type === 'array' && p.items && v.some((x) => typeof x !== p.items.type)) return `field "${k}" must contain ${p.items.type}s`;
  }
  return null;
}

const gb = (b) => (b / 1073741824).toFixed(1) + ' GB';
const hrs = (m) => (m >= 600 ? Math.round(m / 60) : Math.round(m / 6) / 10) + 'h';

async function executeTool(name, input, ctx) {
  const def = TOOL_DEFS.find((t) => t.name === name);
  if (!def) return { error: `Unknown tool ${name}` };
  const bad = validate(def, input);
  if (bad) return { error: `INVALID_INPUT: ${bad}` };

  if (DANGEROUS.has(name) && ctx.store.settings.confirmActions) {
    const summary = name === 'run_command'
      ? { title: 'JARVIS wants to run a command', detail: `${input.reason ? input.reason + '\n\n' : ''}${input.command}` }
      : name === 'close_app'
        ? { title: `JARVIS wants to close ${input.name}`, detail: input.force ? 'It will be force-closed (unsaved work may be lost).' : 'It will be asked to close normally.' }
        : { title: `JARVIS wants to ${input.action} the PC`, detail: input.action === 'lock' || input.action === 'cancel' ? '' : 'Save your work first.' };
    const safe = name === 'power_action' && (input.action === 'lock' || input.action === 'cancel');
    if (!safe && !(await ctx.confirm(summary.title, summary.detail))) return { declined: true, message: 'The user declined this action.' };
  }

  const games = () => ctx.getLibrary().games || [];
  switch (name) {
    case 'get_system_status': {
      const info = await sys.getStaticInfo();
      const s = ctx.monitor.latestStats || (await sys.getStats({ withGpu: true }));
      return {
        hardware: info,
        cpu: `${s.cpu}%${s.cpuTemp ? `, ${s.cpuTemp}°C` : ''}`,
        gpu: s.gpu ? `${s.gpu.load}%${s.gpu.temp ? `, ${s.gpu.temp}°C` : ''}${s.gpu.memTotal ? `, VRAM ${Math.round(s.gpu.memUsed)}/${Math.round(s.gpu.memTotal)} MB` : ''}` : 'no live GPU data',
        ram: `${gb(s.memUsed)} of ${gb(s.memTotal)} (${s.mem}%)`,
        disks: (s.disks || []).map((d) => `${d.mount} ${d.use}% used, ${gb(d.size - d.used)} free`),
        network: `down ${(s.netRx / 1048576).toFixed(2)} MB/s, up ${(s.netTx / 1048576).toFixed(2)} MB/s`,
        uptime: fmtMinutes(Math.round(s.uptime / 60)),
        battery: s.battery,
      };
    }
    case 'get_running_apps': {
      const top = await sys.topProcesses(8);
      return {
        focused: ctx.monitor.foreground ? `${ctx.monitor.foreground.name} — ${ctx.monitor.foreground.title}` : 'unknown',
        currentGame: ctx.monitor.currentGame ? `${ctx.monitor.currentGame.name} (for ${fmtMinutes(Math.round((Date.now() - ctx.monitor.currentGame.start) / 60000))})` : 'none',
        windows: ctx.monitor.windows.map((w) => `${w.name}: ${w.title}`).slice(0, 30),
        topCpu: top.byCpu.map((p) => `${p.name} ${p.cpu}%`),
        topMemory: top.byMem.map((p) => `${p.name} ${p.memMB} MB`),
        processCount: top.total,
      };
    }
    case 'get_activity': {
      const sm = ctx.store.summary(7);
      return {
        screenTimeToday: sm.screenToday.map((a) => `${a.name}: ${fmtMinutes(Math.round(a.seconds / 60))}`),
        gamingToday: sm.gamingToday.map((a) => `${a.name}: ${fmtMinutes(Math.round(a.seconds / 60))}`),
        last7Days: sm.days.map((d) => `${d.day}: gaming ${fmtMinutes(Math.round(d.gamingSeconds / 60))}, screen ${fmtMinutes(Math.round(d.screenSeconds / 60))}`),
        recentSessions: sm.recentSessions.slice(0, 10).map((s) => `${s.name}: ${fmtMinutes(Math.round((s.end - s.start) / 60000))}, ${ago(s.end)}`),
        recentEvents: sm.recentEvents.slice(0, input.limit || 30).map((e) => `${new Date(e.t).toLocaleString()}: ${e.title}${e.detail ? ' (' + e.detail + ')' : ''}`),
      };
    }
    case 'list_games': {
      let list = games();
      if (input.query) { const q = input.query.toLowerCase(); list = list.filter((g) => g.name.toLowerCase().includes(q)); }
      return {
        count: list.length,
        games: list.slice(0, 150).map((g) => ({
          name: g.name, source: g.source, playtime: g.playtimeMin ? hrs(g.playtimeMin) : '0h',
          last2Weeks: g.playtime2wkMin ? hrs(g.playtime2wkMin) : undefined,
          lastPlayed: g.lastPlayed ? ago(g.lastPlayed) : 'never', size: g.sizeBytes ? gb(g.sizeBytes) : undefined,
        })),
        recommendations: recommend(games()).map((g) => `${g.name} [${g.tag}]: ${g.reason}`),
      };
    }
    case 'launch_game': {
      const g = findGame(games(), input.name);
      if (!g) return { error: `No installed game matches "${input.name}". Use list_games to see the library.` };
      return ctx.launchGame(g.id);
    }
    case 'open_app': return sys.openApp(input.name, ctx.store.settings.quickApps);
    case 'close_app': return sys.closeApp(input.name, !!input.force);
    case 'open_url': return sys.openUrl(input.url);
    case 'open_path': return sys.openPath(input.path);
    case 'play_music': return ctx.music.play(input.query, { show: !!input.show_player });
    case 'music_control': return ctx.music.control(input.action, input.value);
    case 'now_playing': {
      const s = await ctx.music.refresh();
      return s.title ? { playing: s.playing, title: s.title, artist: s.artist, album: s.album } : { playing: false, note: 'Nothing is playing.' };
    }
    case 'start_game_mode': {
      const saved = ctx.store.settings.presets || [];
      let preset = input.preset ? saved.find((p) => p.name.toLowerCase() === input.preset.toLowerCase()) || saved.find((p) => p.name.toLowerCase().includes(input.preset.toLowerCase())) : null;
      if (input.preset && !preset && !input.game) return { error: `No preset called "${input.preset}". Saved presets: ${saved.map((p) => p.name).join(', ') || 'none'}` };
      preset = { ...(preset || { name: 'Game Mode' }) };
      if (input.game) {
        const g = findGame(games(), input.game);
        if (!g) return { error: `No installed game matches "${input.game}".` };
        preset.gameId = g.id;
        if (!input.preset) preset.name = `Game Mode: ${g.name}`;
      }
      if (input.music) preset.musicUrl = input.music;
      if (input.open_apps) preset.openApps = input.open_apps;
      if (input.close_apps) preset.closeApps = input.close_apps;
      const st = await ctx.gameMode.engage(preset);
      return { engaged: true, steps: st.steps.map((s) => `${s.label}: ${s.status}${s.detail ? ' (' + s.detail + ')' : ''}`) };
    }
    case 'stop_game_mode': return ctx.gameMode.disengage();
    case 'set_volume': {
      if (input.mute_toggle) return sys.toggleMute();
      if (typeof input.level !== 'number') return { error: 'Give a level 0-100 or mute_toggle.' };
      return sys.setVolume(input.level);
    }
    case 'power_action': return sys.power(input.action);
    case 'run_command': return sys.runCommand(input.command, input.timeout_seconds || 60);
    case 'contact_me': {
      if (!ctx.contact || !ctx.store.settings.contactEnabled) return { error: 'Phone contact is not set up. The user can turn it on in Settings > Reach me when I\'m away.' };
      return ctx.contact.reach(input.title, input.message, { key: `ai:${input.title}:${Date.now()}` });
    }
    case 'remember': {
      const mem = [...(ctx.store.settings.memories || []), input.fact.slice(0, 300)].slice(-60);
      ctx.store.updateSettings({ memories: mem });
      return { ok: true, remembered: input.fact };
    }
    case 'forget': {
      const before = ctx.store.settings.memories || [];
      const after = before.filter((m) => !m.toLowerCase().includes(input.text.toLowerCase()));
      ctx.store.updateSettings({ memories: after });
      return { ok: true, removed: before.length - after.length };
    }
    default: return { error: `Unhandled tool ${name}` };
  }
}

module.exports = { TOOL_DEFS, executeTool, validate, DANGEROUS };
