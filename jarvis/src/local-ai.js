// Free local brain: runs an open model on your own GPU through Ollama (https://ollama.com).
// No API key, no cost, works offline. Same tools as the Claude brain.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { TOOL_DEFS, executeTool } = require('./tools');

// OLLAMA_HOST may be set to a bind address like "0.0.0.0" or ":11434"; always talk to it on localhost.
function resolveHost() {
  const raw = (process.env.OLLAMA_HOST || '').trim();
  if (!raw) return 'http://127.0.0.1:11434';
  try {
    const u = new URL(/^https?:\/\//.test(raw) ? raw : `http://${raw.startsWith(':') ? '127.0.0.1' + raw : raw}`);
    if (!u.hostname || u.hostname === '0.0.0.0' || u.hostname === '::' || u.hostname === '[::]') u.hostname = '127.0.0.1';
    if (!u.port) u.port = '11434';
    return `${u.protocol}//${u.host}`;
  } catch {
    return 'http://127.0.0.1:11434';
  }
}
const HOST = resolveHost();
const MAX_RESULT_CHARS = 12000;

// Models that work well with tools on a 24 GB card, best first.
const RECOMMENDED = [
  { tag: 'qwen3.8:27b', label: 'Qwen 3.8 27B: smartest (recommended for RTX 4090 / 24 GB)', sizeGB: 18 },
  { tag: 'gemma4:26b', label: 'Gemma 4 26B: very fast, slightly less sharp (16 GB+)', sizeGB: 17 },
  { tag: 'gemma4:12b', label: 'Gemma 4 12B: for 8-12 GB graphics cards', sizeGB: 8 },
  { tag: 'gemma4:e4b', label: 'Gemma 4 E4B: small and quick, any modern GPU', sizeGB: 7 },
];

// Tools in Ollama's (OpenAI-style) format.
const OLLAMA_TOOLS = TOOL_DEFS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

async function api(p, body, { signal, timeout = 8000 } = {}) {
  const ctrl = new AbortController();
  const timer = timeout ? setTimeout(() => ctrl.abort(), timeout) : null;
  if (signal) signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    const res = await fetch(HOST + p, body === undefined
      ? { signal: ctrl.signal }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Read an NDJSON streaming response line by line.
async function* ndjson(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { yield JSON.parse(line); } catch { /* partial */ } }
    }
  }
  if (buf.trim()) { try { yield JSON.parse(buf); } catch { /* ignore */ } }
}

function ollamaExe() {
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe']
    : ['/usr/local/bin/ollama', '/usr/bin/ollama', '/opt/homebrew/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama'];
  return candidates.find((p) => p && fs.existsSync(p)) || 'ollama';
}

// Run a command without blocking the app; true if it exits with code 0 in time.
function runsOk(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let p;
    try { p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore' }); } catch { return finish(false); }
    p.on('error', () => finish(false));
    p.on('exit', (code) => finish(code === 0));
    setTimeout(() => { try { p.kill(); } catch { /* gone */ } finish(false); }, timeoutMs);
  });
}

// ---------- status / setup ----------
async function status(model) {
  const out = { installed: false, running: false, version: null, models: [], model, hasModel: false, host: HOST };
  try {
    const r = await api('/api/version', undefined, { timeout: 2500 });
    if (r.ok) { out.running = true; out.installed = true; out.version = (await r.json()).version; }
  } catch { /* not running */ }
  if (!out.running) {
    const exe = ollamaExe();
    out.installed = exe !== 'ollama' || (await runsOk(exe, ['--version'], 4000));
    return out;
  }
  try {
    const r = await api('/api/tags', undefined, { timeout: 4000 });
    const j = await r.json();
    out.models = (j.models || []).map((m) => ({ name: m.name, sizeGB: Math.round((m.size / 1e9) * 10) / 10 }));
    out.hasModel = out.models.some((m) => m.name === model || m.name === `${model}:latest` || m.name.split(':')[0] === model);
  } catch { /* ignore */ }
  return out;
}

// Start the Ollama server if it's installed but not running.
async function ensureRunning() {
  try { if ((await api('/api/version', undefined, { timeout: 2000 })).ok) return true; } catch { /* start it */ }
  const exe = ollamaExe();
  try {
    const child = spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch { return false; }
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { if ((await api('/api/version', undefined, { timeout: 1500 })).ok) return true; } catch { /* wait */ }
  }
  return false;
}

// Install Ollama (Windows: winget; otherwise / on failure: open the download page).
async function install(onProgress) {
  const say = (status) => onProgress && onProgress({ status });
  if (process.platform === 'win32') {
    say('Installing Ollama… If Windows asks for permission, click Yes. This can take a few minutes.');
    const ok = await new Promise((resolve) => {
      let done = false;
      let poll = null;
      let limit = null;
      const finish = (v) => { if (!done) { done = true; clearInterval(poll); clearTimeout(limit); resolve(v); } };
      let p;
      try {
        p = spawn('winget', ['install', '-e', '--id', 'Ollama.Ollama', '--accept-source-agreements', '--accept-package-agreements', '--silent', '--disable-interactivity'], { windowsHide: true });
      } catch { return finish(false); }
      p.on('error', () => finish(false));
      p.on('exit', (code) => finish(code === 0 || ollamaExe() !== 'ollama'));
      // Show winget's progress lines, minus spinner noise.
      const relay = (d) => {
        const line = String(d).split(/[\r\n]+/).map((x) => x.replace(/[^\x20-\x7E█▒]/g, '').trim()).filter((x) => x.length > 3 && !/^[-\\|/ ]+$/.test(x)).pop();
        if (line) say(line.slice(0, 140));
      };
      p.stdout && p.stdout.on('data', relay);
      p.stderr && p.stderr.on('data', relay);
      // Some installers start Ollama and keep winget waiting; finish as soon as it's there.
      poll = setInterval(async () => {
        try { if ((await api('/api/version', undefined, { timeout: 1500 })).ok) finish(true); } catch { /* not yet */ }
      }, 3000);
      limit = setTimeout(() => finish(ollamaExe() !== 'ollama'), 8 * 60000);
    });
    if (ok) {
      say('Starting Ollama…');
      await ensureRunning();
      return { ok: true };
    }
    say('Automatic install didn\'t work, so I opened the download page.');
  }
  require('electron').shell.openExternal('https://ollama.com/download');
  return { ok: false, openedDownloadPage: true };
}

// Download a model, reporting progress.
async function pull(model, onProgress, signal) {
  if (!(await ensureRunning())) return { ok: false, error: 'Ollama is not running. Install it first.' };
  const res = await api('/api/pull', { model, stream: true }, { signal, timeout: 0 });
  if (!res.ok) return { ok: false, error: `Download failed (${res.status}).` };
  for await (const ev of ndjson(res)) {
    if (ev.error) return { ok: false, error: ev.error };
    onProgress && onProgress({ status: ev.status, total: ev.total || 0, completed: ev.completed || 0 });
  }
  return { ok: true };
}

// Free the GPU memory (used when a game starts).
async function unload(model) {
  try { await api('/api/generate', { model, keep_alive: 0 }, { timeout: 5000 }); } catch { /* fine */ }
}

// ---------- the brain ----------
class LocalBrain {
  constructor({ store, ctx, send, buildSystemPrompt }) {
    this.store = store;
    this.ctx = ctx;
    this.send = send;
    this.buildSystemPrompt = buildSystemPrompt;
  }

  get messages() {
    if (!Array.isArray(this.store.chat.local)) this.store.chat.local = [];
    return this.store.chat.local;
  }

  history() {
    const out = [];
    for (const m of this.messages) {
      if (m.role === 'user') out.push({ role: 'user', text: String(m.content).replace(/^\[Context:[^\]]*\]\n?/, '') });
      else if (m.role === 'assistant') {
        if (m.content) out.push({ role: 'assistant', text: m.content });
        for (const tc of m.tool_calls || []) out.push({ role: 'tool', name: tc.function.name, input: tc.function.arguments, status: 'done' });
      }
    }
    return out;
  }

  // Keep the conversation inside the model's context window (rough: 4 chars per token).
  _window(system, budgetTokens) {
    const msgs = this.messages;
    let used = system.length / 4 + 3500; // tools + reply headroom
    let start = msgs.length;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      used += (String(m.content || '').length + JSON.stringify(m.tool_calls || '').length) / 4 + 8;
      if (used > budgetTokens) break;
      start = i;
    }
    while (start < msgs.length && msgs[start].role !== 'user') start++; // begin on a user turn
    return msgs.slice(start);
  }

  async ask(text, contextLine, signal) {
    const s = this.store.settings;
    const model = s.localModel || RECOMMENDED[0].tag;
    const numCtx = Number(s.localContext) || 16384;

    if (!(await ensureRunning())) {
      throw new Error('The free local AI (Ollama) isn\'t installed or running. Open Settings → AI brain and click "Set up free AI".');
    }

    const system = this.buildSystemPrompt({
      userName: s.userName || this.ctx.getLibrary().steamUser?.name || '',
      osName: `${os.type()} ${os.release()}`,
      memories: s.memories || [],
      presets: s.presets || [],
      webSearch: false,
    }) + '\n\nYou have no web access in this mode; if asked about current news, say so briefly. Always call tools through the function-calling interface, never by writing them out as text.';

    this.messages.push({ role: 'user', content: `${contextLine}\n${text}` });
    this.store.saveChat(this.store.chat.messages);

    let spoken = '';
    for (let turn = 0; turn < 12; turn++) {
      if (signal.aborted) break;
      // Free the GPU right after answering while you're gaming, otherwise keep it warm for 10 min.
      const gaming = !!(this.ctx.monitor.currentGame || this.ctx.gameMode.active);
      let res;
      try {
        res = await api('/api/chat', {
          model,
          messages: [{ role: 'system', content: system }, ...this._window(system, numCtx)],
          tools: OLLAMA_TOOLS,
          stream: true,
          think: !!s.localThink,
          keep_alive: gaming ? 0 : '10m',
          options: { num_ctx: numCtx },
        }, { signal, timeout: 0 });
      } catch (e) {
        if (signal.aborted) break;
        throw new Error(`Couldn't reach the local AI: ${e.message}`);
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        if (res.status === 404 || /not found/i.test(body)) throw new Error(`The model "${model}" isn't downloaded yet. Open Settings → AI brain and click "Download model".`);
        throw new Error(`Local AI error (${res.status}): ${body.slice(0, 200)}`);
      }

      let content = '';
      const toolCalls = [];
      let thinkingShown = false;
      try {
        for await (const ev of ndjson(res)) {
          if (ev.error) throw new Error(ev.error);
          const m = ev.message || {};
          if (m.thinking && !thinkingShown) { thinkingShown = true; this.send('ai:tool', { id: `think${turn}`, name: 'thinking', status: 'running' }); }
          if (m.content) {
            content += m.content;
            spoken += m.content;
            this.send('ai:delta', { text: m.content });
          }
          for (const tc of m.tool_calls || []) toolCalls.push(tc);
        }
      } catch (e) {
        if (signal.aborted) break;
        throw e;
      }
      if (thinkingShown) this.send('ai:tool', { id: `think${turn}`, name: 'thinking', status: 'done' });

      const assistant = { role: 'assistant', content };
      if (toolCalls.length) assistant.tool_calls = toolCalls.map((tc) => ({ function: { name: tc.function.name, arguments: tc.function.arguments || {} } }));
      this.messages.push(assistant);
      this.store.saveChat(this.store.chat.messages);
      if (!toolCalls.length) break;

      for (let i = 0; i < assistant.tool_calls.length; i++) {
        const tc = assistant.tool_calls[i];
        const name = tc.function.name;
        let input = tc.function.arguments;
        if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = { _raw: input }; } }
        const id = `l${Date.now()}${i}`;
        let result;
        if (signal.aborted) result = { error: 'Cancelled by the user.' };
        else {
          this.send('ai:tool', { id, name, input, status: 'running' });
          try { result = await executeTool(name, input, this.ctx); } catch (e) { result = { error: e.message }; }
          const failed = !!(result && (result.error || result.declined));
          this.send('ai:tool', { id, name, input, status: failed ? 'failed' : 'done', summary: failed ? String(result.error || 'declined').slice(0, 140) : 'done' });
        }
        let out = JSON.stringify(result ?? { ok: true });
        if (out.length > MAX_RESULT_CHARS) out = out.slice(0, MAX_RESULT_CHARS) + '…[truncated]';
        this.messages.push({ role: 'tool', tool_name: name, content: out });
      }
      this.store.saveChat(this.store.chat.messages);
      spoken += '\n';
    }
    return spoken.trim();
  }
}

module.exports = { LocalBrain, RECOMMENDED, status, ensureRunning, install, pull, unload, HOST };
