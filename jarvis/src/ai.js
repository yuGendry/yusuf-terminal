// JARVIS's brain: a conversation with tools that act on this PC.
// Two engines: the free local AI on your GPU (src/local-ai.js, via Ollama) or Claude (API key).
// The agent loop runs here, in the app, because every tool runs on your machine.
const Anthropic = require('@anthropic-ai/sdk');
const os = require('os');
const { TOOL_DEFS, executeTool } = require('./tools');
const local = require('./local-ai');

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_RESULT_CHARS = 20000;

function buildSystemPrompt({ userName, osName, memories, presets, webSearch = true }) {
  const name = userName || 'the user';
  return [
    `You are JARVIS, a personal AI assistant that lives on ${name}'s PC as a desktop app (${osName}). You are calm, sharp, loyal and quietly witty, with a dry British sense of humour. You call the user ${userName ? `"${userName}"` : 'by name when you know it'} now and then, never "sir" unless they ask for it.`,
    '',
    'You have real control over this computer through your tools: launching games (Steam, Epic, custom), opening and closing apps, opening websites, files and folders, playing and controlling YouTube Music, Game Mode, volume, power, and running shell commands for anything else. You can also see live system stats, what apps are open, screen time and gaming history.',
    '',
    'How to behave:',
    '- Act, don\'t ask. When the user says to open, launch, play or do something, call the tool straight away and then confirm in a few words.',
    '- Keep replies short (1-3 sentences) unless they ask for detail: your replies are often spoken aloud. Light markdown (bold, short lists) is fine; no headings or tables.',
    '- For "what should I play" questions, call list_games (and get_activity if useful) and recommend from the actual library with a one-line reason each. Never invent games they don\'t have installed.',
    '- For "what\'s been going on" questions, use get_activity and get_running_apps and summarise like a briefing.',
    '- To get ready for a gaming session, prefer start_game_mode: it handles the power plan, music, companion apps and the game in one go.',
    '- Use run_command for things the other tools can\'t do. On Windows it runs PowerShell. Prefer read-only commands for lookups. Never delete, overwrite or uninstall anything unless the user clearly asked for that exact thing, and say what a risky command will do before running it.',
    '- If the user declines an action, accept it and move on.',
    '- When you learn a lasting preference (favourite games, music taste, routine), save it with remember.',
    webSearch ? '- Use web search for game news, patch notes, guides, or anything current.' : '',
    presets.length ? `\nSaved Game Mode presets: ${presets.map((p) => p.name).join(', ')}.` : '',
    memories.length ? `\nThings you remember about ${name}:\n${memories.map((m) => `- ${m}`).join('\n')}` : '',
  ].join('\n');
}

// Short, human-readable summary of a tool result for the chat UI.
function summarize(name, result) {
  if (!result) return '';
  if (result.declined) return 'declined';
  if (result.error) return String(result.error).slice(0, 140);
  if (result.opened) return `opened ${result.opened}`;
  if (result.launched) return `launched ${result.launched}`;
  if (name === 'run_command') return `exit ${result.exitCode}`;
  if (name === 'list_games') return `${result.count} games`;
  if (result.ok) return 'done';
  return 'done';
}

class Jarvis {
  constructor({ store, ctx, send, getApiKey }) {
    this.store = store;
    this.ctx = ctx;
    this.send = send; // (channel, payload) => void
    this.getApiKey = getApiKey;
    this.busy = false;
    this._abort = null;
    this._stream = null;
    this.local = new local.LocalBrain({ store, ctx, send, buildSystemPrompt });
    this._repair();
  }

  get provider() { return this.store.settings.provider === 'claude' ? 'claude' : 'local'; }

  get messages() { return this.store.chat.messages; }

  // A crash mid-tool-call can leave a tool_use without its result; answer it so the chat can continue.
  _repair() {
    const msgs = this.messages;
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'assistant' && Array.isArray(last.content)) {
      const uses = last.content.filter((b) => b.type === 'tool_use');
      if (uses.length) {
        msgs.push({ role: 'user', content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Interrupted: JARVIS was closed before this finished.' })) });
        this.store.saveChat(msgs);
      }
    }
  }

  _config() {
    // System prompt and tool set are frozen per conversation so the prompt cache
    // (and the model's earlier reasoning) stay valid for the whole chat.
    if (!this.store.chat.config) {
      const s = this.store.settings;
      this.store.chat.config = {
        model: s.model || 'claude-opus-5-5',
        webSearch: s.webSearch !== false,
        system: buildSystemPrompt({
          userName: s.userName || this.ctx.getLibrary().steamUser?.name || '',
          osName: `${os.type()} ${os.release()}`,
          memories: s.memories || [],
          presets: s.presets || [],
          webSearch: s.webSearch !== false,
        }),
      };
    }
    return this.store.chat.config;
  }

  reset() {
    this.stop();
    this.store.chat = { messages: [], local: [] };
    this.store.saveChat([]);
  }

  stop() {
    if (this._abort) this._abort.abort();
    if (this._stream) { try { this._stream.abort(); } catch { /* done */ } }
  }

  history() {
    if (this.provider === 'local') return this.local.history();
    const out = [];
    for (const m of this.messages) {
      if (typeof m.content === 'string') { out.push({ role: m.role, text: m.content }); continue; }
      for (const b of m.content) {
        if (b.type === 'text' && b.text) {
          const text = m.role === 'user' ? b.text.replace(/^\[Context:[^\]]*\]\n?/, '') : b.text;
          if (text) out.push({ role: m.role, text });
        } else if (b.type === 'tool_use' || b.type === 'server_tool_use') {
          out.push({ role: 'tool', name: b.name, input: b.input, status: 'done' });
        }
      }
    }
    return out;
  }

  _contextLine() {
    const live = this.ctx.monitor;
    return `[Context: ${new Date().toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` +
      `${live.currentGame ? `; currently playing ${live.currentGame.name}` : ''}${this.ctx.gameMode.active ? '; Game Mode is on' : ''}]`;
  }

  async _askLocal(text) {
    this.busy = true;
    this._abort = new AbortController();
    let spoken = '';
    try {
      spoken = await this.local.ask(text, this._contextLine(), this._abort.signal);
    } catch (err) {
      this.send('ai:error', { message: err.message || String(err) });
    } finally {
      this.store.saveChat(this.store.chat.messages);
      this.busy = false;
      this._abort = null;
      this.send('ai:done', { text: spoken });
    }
    return { ok: true };
  }

  async ask(text) {
    if (this.busy) return { ok: false, error: 'busy' };
    if (this.provider === 'local') return this._askLocal(text);
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.send('ai:error', { message: 'I need a Claude API key for Claude mode. Add one in Settings, or switch to the free local AI there.' });
      this.send('ai:done', { text: '' });
      return { ok: false };
    }
    this.busy = true;
    this._abort = new AbortController();
    const client = new Anthropic({ apiKey });
    const cfg = this._config();
    const contextLine = this._contextLine();
    this.messages.push({ role: 'user', content: [{ type: 'text', text: `${contextLine}\n${text}` }] });
    this.store.saveChat(this.messages);

    const tools = [...TOOL_DEFS];
    if (cfg.webSearch) tools.push({ type: 'web_search_20260209', name: 'web_search', max_uses: 4 });

    let retries = 0;
    let spoken = '';
    try {
      for (let turn = 0; turn < 25; turn++) {
        if (this._abort.signal.aborted) break;
        const stream = client.beta.messages.stream({
          model: cfg.model,
          max_tokens: 64000,
          betas: [FALLBACK_BETA],
          fallbacks: 'default', // if the model declines, the API retries on a suitable fallback model
          output_config: { effort: this.store.settings.effort || 'low' },
          cache_control: { type: 'ephemeral' },
          system: cfg.system,
          tools,
          messages: this.messages,
        }, { signal: this._abort.signal });
        this._stream = stream;

        stream.on('text', (delta) => { spoken += delta; this.send('ai:delta', { text: delta }); });
        stream.on('streamEvent', (ev) => {
          if (ev.type === 'content_block_start' && (ev.content_block.type === 'tool_use' || ev.content_block.type === 'server_tool_use')) {
            this.send('ai:tool', { id: ev.content_block.id, name: ev.content_block.name, status: 'thinking' });
          }
        });

        let message;
        try {
          message = await stream.finalMessage();
          retries = 0;
        } catch (err) {
          if (this._abort.signal.aborted) break;
          // Unparseable streamed tool input or a dropped connection: re-issue the turn.
          if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
          continue;
        }

        if (message.stop_reason === 'refusal') {
          this.messages.push({ role: 'assistant', content: message.content.length ? message.content : [{ type: 'text', text: '(declined)' }] });
          this.send('ai:delta', { text: spoken ? '' : "I'm afraid I can't help with that one." });
          break;
        }
        this.messages.push({ role: 'assistant', content: message.content });
        this.store.saveChat(this.messages);

        if (message.stop_reason === 'pause_turn') continue; // server tool (web search) needs another round
        const uses = message.content.filter((b) => b.type === 'tool_use');
        if (message.stop_reason === 'max_tokens' && uses.length) throw new Error('My reply was cut off. Try asking again.');
        if (message.stop_reason !== 'tool_use' || !uses.length) break;

        const results = [];
        for (const u of uses) {
          if (this._abort.signal.aborted) {
            results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Cancelled by the user.' });
            continue;
          }
          this.send('ai:tool', { id: u.id, name: u.name, input: u.input, status: 'running' });
          let result;
          try {
            result = await executeTool(u.name, u.input, this.ctx);
          } catch (e) {
            result = { error: e.message };
          }
          const isError = !!(result && (result.error || result.declined));
          let content = JSON.stringify(result ?? { ok: true });
          if (content.length > MAX_RESULT_CHARS) content = content.slice(0, MAX_RESULT_CHARS) + '…[truncated]';
          results.push({ type: 'tool_result', tool_use_id: u.id, content, ...(isError ? { is_error: true } : {}) });
          this.send('ai:tool', { id: u.id, name: u.name, input: u.input, status: isError ? 'failed' : 'done', summary: summarize(u.name, result) });
        }
        this.messages.push({ role: 'user', content: results });
        this.store.saveChat(this.messages);
        spoken += '\n';
      }
    } catch (err) {
      this.send('ai:error', { message: friendlyError(err) });
    } finally {
      // If we stopped mid-way, make sure every tool_use has an answer.
      this._repair();
      this.store.saveChat(this.messages);
      this.busy = false;
      this._abort = null;
      this._stream = null;
      this.send('ai:done', { text: spoken.trim() });
    }
    return { ok: true };
  }
}

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'That API key was rejected. Check it in Settings.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Your API key does not have access to this model.';
  if (err instanceof Anthropic.RateLimitError) return 'I am being rate-limited by the API. Give me a moment and try again.';
  if (err instanceof Anthropic.BadRequestError) return `The API rejected the request: ${err.message}`;
  if (err instanceof Anthropic.InternalServerError) return 'The AI service is having trouble right now. Try again shortly.';
  if (err instanceof Anthropic.APIConnectionError) return 'I cannot reach the AI service. Check your internet connection.';
  if (err instanceof Anthropic.APIError) return `API error: ${err.message}`;
  return err && err.message ? err.message : String(err);
}

module.exports = { Jarvis, buildSystemPrompt };
