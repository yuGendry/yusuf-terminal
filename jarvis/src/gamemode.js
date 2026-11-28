// Game Mode: one button that gets the whole PC ready to play.
// Steps: performance power plan -> close distractions -> open companion apps
// -> start your music -> launch the game. Disengaging puts things back.
const EventEmitter = require('events');
const sys = require('./system');

class GameMode extends EventEmitter {
  constructor({ store, music, launchGame, confirm }) {
    super();
    this.store = store;
    this.music = music;
    this.launchGame = launchGame;
    this.confirm = confirm; // async (title, detail) => boolean
    this.active = null;     // { preset, startedAt, prevPlan }
  }

  status() {
    return this.active ? { active: true, preset: this.active.preset, startedAt: this.active.startedAt, steps: this.active.steps } : { active: false };
  }

  async engage(preset) {
    if (this.active) await this.disengage({ quiet: true });
    const p = {
      name: preset.name || 'Game Mode',
      gameId: preset.gameId || '',
      musicUrl: preset.musicUrl || '',
      openApps: preset.openApps || [],
      closeApps: preset.closeApps || [],
      highPerf: preset.highPerf ?? this.store.settings.highPerfDuringGameMode,
      musicVolume: preset.musicVolume ?? null,
      showPlayer: !!preset.showPlayer,
    };
    const steps = [];
    this.active = { preset: p, startedAt: Date.now(), prevPlan: null, steps };
    const step = async (label, fn) => {
      const s = { label, status: 'running' };
      steps.push(s);
      this.emit('progress', this.status());
      try {
        const r = await fn();
        s.status = r && r.ok === false ? 'failed' : r && r.skipped ? 'skipped' : 'done';
        s.detail = (r && (r.detail || r.error)) || '';
      } catch (e) {
        s.status = 'failed';
        s.detail = e.message;
      }
      this.emit('progress', this.status());
    };

    if (p.highPerf && sys.IS_WIN) {
      await step('Switching to High Performance power plan', async () => {
        this.active.prevPlan = await sys.getPowerPlan();
        const r = await sys.setPowerPlan(sys.HIGH_PERF);
        return { ...r, detail: this.active.prevPlan ? `was ${this.active.prevPlan.name}` : '' };
      });
    }

    if (p.closeApps.length) {
      await step(`Closing distractions: ${p.closeApps.join(', ')}`, async () => {
        if (this.store.settings.confirmActions && !(await this.confirm('Close these apps for Game Mode?', p.closeApps.join('\n')))) return { skipped: true, detail: 'you said no' };
        const closed = [];
        for (const a of p.closeApps) { const r = await sys.closeApp(a); if (r.ok) closed.push(...r.closed); }
        return { ok: true, detail: closed.length ? `closed ${closed.join(', ')}` : 'nothing was running' };
      });
    }

    for (const a of p.openApps) {
      await step(`Opening ${a}`, () => sys.openApp(a, this.store.settings.quickApps));
    }

    if (p.musicUrl) {
      await step('Starting your music', async () => {
        const r = await this.music.play(p.musicUrl, { show: p.showPlayer });
        if (p.musicVolume != null) setTimeout(() => this.music.control('volume', p.musicVolume), 5000);
        return r;
      });
    }

    if (p.gameId) {
      await step('Launching the game', () => this.launchGame(p.gameId));
    }

    this.store.logEvent('game-mode', `Game Mode engaged: ${p.name}`);
    this.emit('progress', this.status());
    return this.status();
  }

  async disengage({ quiet = false } = {}) {
    if (!this.active) return { active: false };
    const a = this.active;
    this.active = null;
    if (a.prevPlan) await sys.setPowerPlan(a.prevPlan.guid);
    if (!quiet) {
      await this.music.control('pause').catch(() => {});
      const mins = Math.round((Date.now() - a.startedAt) / 60000);
      this.store.logEvent('game-mode', `Game Mode ended: ${a.preset.name}`, `${mins} min`);
    }
    this.emit('progress', this.status());
    return { active: false };
  }
}

module.exports = { GameMode };
