// Persistent JSON storage for settings, activity history and chat.
// Files live in Electron's userData folder (e.g. %APPDATA%/JARVIS on Windows).
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  userName: '',
  apiKeyEnc: '',          // API key, encrypted with the OS keychain (safeStorage)
  apiKeyPlain: '',        // only used if the OS has no keychain available
  provider: 'local',      // 'local' = free AI on your GPU (Ollama), 'claude' = Claude API
  localModel: 'qwen3.8:27b',
  localContext: 16384,    // tokens of conversation the local model can see
  localThink: false,      // let the local model reason before answering (smarter, slower)
  model: 'claude-opus-5-5',
  effort: 'low',          // low = snappy chat, raise for harder requests
  voice: true,            // JARVIS speaks replies out loud
  voiceName: '',
  confirmActions: true,   // ask before running commands / closing apps / power actions
  webSearch: true,
  steamPath: '',
  startWithSystem: false,
  startMinimized: false,
  hotkey: 'CommandOrControl+Alt+J',
  customGames: [],        // [{id, name, path, args, cover}]
  quickApps: [],          // [{id, name, target}]
  presets: [],            // game mode presets
  memories: [],           // facts JARVIS remembers about you
  musicHome: 'https://music.youtube.com/',
  highPerfDuringGameMode: true,
  focusTracking: true,
  // Reach me when I'm away
  contactEnabled: false,
  contactPhone: '',       // stored only on this PC
  contactMethod: 'telegram', // 'telegram' (free call via CallMeBot) | 'twilio' (real phone call, paid)
  telegramUser: '',
  twilioSid: '',
  twilioFrom: '',
  ntfyEnabled: false,
  ntfyTopic: '',
  awayMinutes: 10,
  contactOnAlerts: true,
  contactOnApproval: true,
  contactOnErrors: true,
  secrets: {},
};

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.files = {
      settings: path.join(dir, 'settings.json'),
      activity: path.join(dir, 'activity.json'),
      chat: path.join(dir, 'chat.json'),
    };
    this.settings = { ...DEFAULT_SETTINGS, ...this._read(this.files.settings, {}) };
    this.activity = {
      events: [], screen: {}, gaming: {}, sessions: [],
      ...this._read(this.files.activity, {}),
    };
    this.chat = this._read(this.files.chat, { messages: [], local: [] });
    if (!Array.isArray(this.chat.messages)) this.chat.messages = [];
    if (!Array.isArray(this.chat.local)) this.chat.local = [];
    this._timers = {};
  }

  _read(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  _write(name, now = false) {
    const doWrite = () => {
      const data = name === 'settings' ? this.settings : name === 'activity' ? this.activity : this.chat;
      const tmp = this.files[name] + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, this.files[name]);
      } catch (e) {
        console.error('store write failed', name, e.message);
      }
    };
    clearTimeout(this._timers[name]);
    if (now) return doWrite();
    this._timers[name] = setTimeout(doWrite, 800);
  }

  flush() {
    for (const name of Object.keys(this.files)) {
      if (this._timers[name]) { clearTimeout(this._timers[name]); this._write(name, true); }
    }
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    this._write('settings');
    return this.settings;
  }

  saveChat(messages) {
    this.chat.messages = messages;
    this._write('chat');
  }

  // ---- activity ----
  logEvent(type, title, detail = '') {
    const ev = { t: Date.now(), type, title, detail };
    this.activity.events.push(ev);
    if (this.activity.events.length > 3000) this.activity.events.splice(0, this.activity.events.length - 3000);
    this._write('activity');
    return ev;
  }

  static dayKey(t = Date.now()) {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  addScreenTime(app, seconds, t = Date.now()) {
    const day = Store.dayKey(t);
    const bucket = (this.activity.screen[day] ||= {});
    bucket[app] = (bucket[app] || 0) + seconds;
    this._prune(this.activity.screen);
    this._write('activity');
  }

  addGameTime(gameName, seconds, t = Date.now()) {
    const day = Store.dayKey(t);
    const bucket = (this.activity.gaming[day] ||= {});
    bucket[gameName] = (bucket[gameName] || 0) + seconds;
    this._prune(this.activity.gaming);
    this._write('activity');
  }

  addSession(session) {
    this.activity.sessions.push(session);
    if (this.activity.sessions.length > 1000) this.activity.sessions.shift();
    this._write('activity');
  }

  _prune(map) {
    const keys = Object.keys(map).sort();
    while (keys.length > 120) delete map[keys.shift()];
  }

  // Summary used by the dashboard and the AI.
  summary(days = 7) {
    const out = { days: [], screenToday: [], gamingToday: [], recentEvents: [], recentSessions: [] };
    const now = Date.now();
    for (let i = days - 1; i >= 0; i--) {
      const key = Store.dayKey(now - i * 86400000);
      const g = this.activity.gaming[key] || {};
      const s = this.activity.screen[key] || {};
      out.days.push({
        day: key,
        gamingSeconds: Object.values(g).reduce((a, b) => a + b, 0),
        screenSeconds: Object.values(s).reduce((a, b) => a + b, 0),
      });
    }
    const today = Store.dayKey(now);
    const toList = (obj) => Object.entries(obj || {}).map(([name, seconds]) => ({ name, seconds })).sort((a, b) => b.seconds - a.seconds);
    out.screenToday = toList(this.activity.screen[today]).slice(0, 12);
    out.gamingToday = toList(this.activity.gaming[today]).slice(0, 12);
    out.recentEvents = this.activity.events.slice(-80).reverse();
    out.recentSessions = [...this.activity.sessions].sort((a, b) => b.end - a.end).slice(0, 20);
    return out;
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
