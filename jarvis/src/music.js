// YouTube Music player: a real music.youtube.com window (stays signed in,
// can be hidden while it plays) that JARVIS controls from the app and the AI.
const { BrowserWindow } = require('electron');
const EventEmitter = require('events');

const PARTITION = 'persist:ytmusic';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

// Turn any YouTube / YouTube Music link into a YouTube Music URL.
function toMusicUrl(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s) && !/youtu/i.test(s)) return null; // not a link, treat as search
  let u;
  try { u = new URL(/^https?:/i.test(s) ? s : 'https://' + s); } catch { return null; }
  if (u.hostname === 'youtu.be') return `https://music.youtube.com/watch?v=${u.pathname.slice(1)}${u.searchParams.get('list') ? '&list=' + u.searchParams.get('list') : ''}`;
  if (/(^|\.)youtube\.com$/.test(u.hostname)) {
    u.hostname = 'music.youtube.com';
    return u.toString();
  }
  return null;
}

class Music extends EventEmitter {
  constructor() {
    super();
    this.win = null;
    this.state = { open: false, playing: false, title: '', artist: '', album: '', art: '', url: '', position: 0, duration: 0, volume: 100 };
    this._poll = null;
  }

  ensure(show = false) {
    if (this.win && !this.win.isDestroyed()) {
      if (show) { this.win.show(); this.win.focus(); }
      return this.win;
    }
    this.win = new BrowserWindow({
      width: 1180, height: 760, show,
      title: 'JARVIS · YouTube Music',
      backgroundColor: '#030303',
      autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, backgroundThrottling: false, contextIsolation: true, sandbox: true },
    });
    this.win.webContents.setUserAgent(UA);
    this.win.webContents.setAudioMuted(false);
    // Closing the player window just hides it so the music keeps going.
    this.win.on('close', (e) => {
      if (!this._quitting) { e.preventDefault(); this.win.hide(); }
    });
    this.win.on('closed', () => { this.win = null; this.state.open = false; this.emit('state', this.state); });
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      if (/accounts\.google\.com|youtube\.com/.test(url)) return { action: 'allow' };
      require('electron').shell.openExternal(url);
      return { action: 'deny' };
    });
    this.state.open = true;
    clearInterval(this._poll);
    this._poll = setInterval(() => this.refresh(), 1500);
    return this.win;
  }

  async load(url, { show = false, autoplay = true } = {}) {
    const win = this.ensure(show);
    this.state.url = url;
    await win.loadURL(url).catch(() => {});
    if (autoplay) {
      // Give the page a moment, then make sure it is actually playing.
      setTimeout(() => this._exec(`(() => { const v = document.querySelector('video'); if (v && v.paused) { const b = document.querySelector('#play-pause-button'); b ? b.click() : v.play(); } })()`), 3500);
    }
    return { ok: true, url };
  }

  // Play a link, or search YouTube Music and start the top result.
  async play(queryOrUrl, opts = {}) {
    const url = toMusicUrl(queryOrUrl);
    if (url) return this.load(url, opts);
    const q = String(queryOrUrl || '').trim();
    if (!q) return this.control('play');
    const win = this.ensure(opts.show);
    await win.loadURL(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`).catch(() => {});
    // Click the play button on the top result (or first song) once results render.
    const clicked = await this._exec(`new Promise((resolve) => {
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        const top = document.querySelector('ytmusic-card-shelf-renderer ytmusic-play-button-renderer, ytmusic-card-shelf-renderer #play-button')
          || document.querySelector('ytmusic-shelf-renderer ytmusic-responsive-list-item-renderer ytmusic-play-button-renderer');
        if (top) { clearInterval(t); top.click(); resolve(true); }
        else if (tries > 40) { clearInterval(t); resolve(false); }
      }, 250);
    })`);
    this.state.url = win.webContents.getURL();
    return clicked ? { ok: true, playing: q } : { ok: false, error: `Opened YouTube Music search for "${q}" but couldn't auto-play a result. You may need to sign in once (open the player).` };
  }

  async control(action, value) {
    if (!this.win || this.win.isDestroyed()) {
      if (action === 'play' || action === 'toggle') { await this.load(this._home || 'https://music.youtube.com/', { autoplay: false }); return { ok: true, note: 'Opened YouTube Music' }; }
      return { ok: false, error: 'Music player is not open.' };
    }
    const js = {
      toggle: `(() => { const b = document.querySelector('#play-pause-button'); if (b) b.click(); else { const v = document.querySelector('video'); v && (v.paused ? v.play() : v.pause()); } })()`,
      play: `(() => { const v = document.querySelector('video'); if (v && v.paused) { const b = document.querySelector('#play-pause-button'); b ? b.click() : v.play(); } })()`,
      pause: `(() => { const v = document.querySelector('video'); if (v && !v.paused) { const b = document.querySelector('#play-pause-button'); b ? b.click() : v.pause(); } })()`,
      next: `(() => { const b = document.querySelector('.next-button, tp-yt-paper-icon-button.next-button'); b && b.click(); })()`,
      previous: `(() => { const b = document.querySelector('.previous-button, tp-yt-paper-icon-button.previous-button'); b && b.click(); })()`,
      shuffle: `(() => { const b = document.querySelector('.shuffle, tp-yt-paper-icon-button.shuffle'); b && b.click(); })()`,
      like: `(() => { const b = document.querySelector('#like-button-renderer #button-shape-like button, ytmusic-like-button-renderer .like'); b && b.click(); })()`,
      volume: `(() => { const v = document.querySelector('video'); if (v) v.volume = ${Math.max(0, Math.min(100, Number(value) || 0)) / 100}; })()`,
      seek: `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${Number(value) || 0}; })()`,
    }[action];
    if (action === 'show') { this.win.show(); this.win.focus(); return { ok: true }; }
    if (action === 'hide') { this.win.hide(); return { ok: true }; }
    if (action === 'stop') { await this._exec(`(() => { const v = document.querySelector('video'); v && v.pause(); })()`); return { ok: true }; }
    if (!js) return { ok: false, error: `Unknown music action: ${action}` };
    await this._exec(js);
    setTimeout(() => this.refresh(), 400);
    return { ok: true, action };
  }

  async refresh() {
    if (!this.win || this.win.isDestroyed()) return this.state;
    const info = await this._exec(`(() => {
      const v = document.querySelector('video');
      const m = navigator.mediaSession && navigator.mediaSession.metadata;
      const art = m && m.artwork && m.artwork.length ? m.artwork[m.artwork.length - 1].src : '';
      return { playing: !!(v && !v.paused && !v.ended), title: m ? m.title : '', artist: m ? m.artist : '', album: m ? m.album : '', art,
        position: v ? v.currentTime : 0, duration: v && isFinite(v.duration) ? v.duration : 0, volume: v ? Math.round(v.volume * 100) : 100 };
    })()`);
    if (info) {
      const changed = info.title !== this.state.title || info.playing !== this.state.playing;
      Object.assign(this.state, info, { open: true, visible: this.win.isVisible() });
      if (changed && info.title) this.emit('track', { ...this.state });
    }
    this.emit('state', { ...this.state });
    return this.state;
  }

  async _exec(js) {
    if (!this.win || this.win.isDestroyed()) return null;
    try { return await this.win.webContents.executeJavaScript(js, true); } catch { return null; }
  }

  destroy() {
    this._quitting = true;
    clearInterval(this._poll);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
  }
}

module.exports = { Music, toMusicUrl };
