/* JARVIS renderer: all the UI. Talks to the main process through window.jarvis (preload.js). */
(() => {
  const api = window.jarvis;
  const S = {
    settings: {}, staticInfo: {}, library: { games: [], recommendations: [] }, monitor: { history: [], windows: [] },
    activity: { days: [], screenToday: [], gamingToday: [], recentEvents: [], recentSessions: [] }, music: {}, gameMode: { active: false },
    view: 'dashboard', busy: false, actFilter: 'all', appIndex: null,
  };

  // ---------------- helpers ----------------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const icon = (id) => `<svg><use href="#${id}"/></svg>`;
  const pad = (n) => String(n).padStart(2, '0');
  function fmtDur(sec, short = false) {
    sec = Math.round(sec || 0);
    if (sec < 60) return short ? `${sec}s` : `${sec} sec`;
    const m = Math.round(sec / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return `${h}h ${pad(m % 60)}m`;
  }
  const fmtHours = (min) => (min >= 600 ? `${Math.round(min / 60)}h` : `${(min / 60).toFixed(1)}h`);
  function fmtBytes(b, d = 1) {
    if (!b) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
    return `${(b / 1024 ** i).toFixed(i >= 3 ? d : 0)} ${u[i]}`;
  }
  const fmtRate = (b) => `${fmtBytes(b)}/s`;
  function ago(t) {
    if (!t) return 'never';
    const d = Date.now() - t;
    if (d < 60000) return 'just now';
    if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
    if (d < 86400000) return `${Math.round(d / 3600000)}h ago`;
    if (d < 172800000) return 'yesterday';
    if (d < 30 * 86400000) return `${Math.round(d / 86400000)} days ago`;
    return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const mmss = (s) => `${Math.floor((s || 0) / 60)}:${pad(Math.floor((s || 0) % 60))}`;
  const hashHue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

  function cover(game, kind = 'portrait') {
    const list = [...((game.covers && game.covers[kind]) || []), ...((game.covers && game.covers.header) || [])];
    if (!list.length) return placeholder(game.name);
    return `<img loading="lazy" src="${esc(list[0])}" data-fallbacks="${esc(JSON.stringify(list.slice(1)))}" data-name="${esc(game.name)}" alt="" />`;
  }
  function placeholder(name) {
    const h = hashHue(name);
    return `<div class="ph-cover" style="--c1:hsl(${h} 55% 26%);--c2:hsl(${(h + 40) % 360} 50% 9%)">${esc(name)}</div>`;
  }
  // Image fallback chain (inline onerror is blocked by our CSP, so handle it here).
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || !img.dataset.fallbacks) return;
    const rest = JSON.parse(img.dataset.fallbacks || '[]');
    if (rest.length) { img.dataset.fallbacks = JSON.stringify(rest.slice(1)); img.src = rest[0]; }
    else if (img.dataset.name) img.outerHTML = placeholder(img.dataset.name);
    else img.style.visibility = 'hidden';
  }, true);

  function toast(title, body = '', kind = '') {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.innerHTML = `<b>${esc(title)}</b>${body ? `<span class="muted">${esc(body)}</span>` : ''}`;
    $('#toasts').appendChild(t);
    setTimeout(() => { t.style.transition = 'opacity .4s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 4200);
  }

  // Tooltips for anything with data-tip.
  const tip = $('#tooltip');
  document.addEventListener('mousemove', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.classList.add('hidden'); return; }
    tip.textContent = el.dataset.tip;
    tip.classList.remove('hidden');
    const x = Math.min(window.innerWidth - tip.offsetWidth - 10, e.clientX + 14);
    tip.style.left = `${x}px`;
    tip.style.top = `${e.clientY - tip.offsetHeight - 12}px`;
  });

  function modal(html) {
    $('#modalBody').innerHTML = html;
    $('#modal').classList.remove('hidden');
    return $('#modalBody');
  }
  function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });

  // Sparkline gradient (shared).
  $('svg defs').insertAdjacentHTML('beforeend', '<linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3fd0f5" stop-opacity=".35"/><stop offset="100%" stop-color="#3fd0f5" stop-opacity="0"/></linearGradient>');

  // ---------------- boot ----------------
  async function boot() {
    const lines = ['Initializing neural core', 'Calibrating sensors', 'Scanning game libraries', 'Linking YouTube Music', 'Establishing system control', 'All systems online'];
    const log = $('#bootLog');
    const bar = $('#bootBar');
    let i = 0;
    const timer = setInterval(() => {
      if (i < lines.length) {
        log.insertAdjacentHTML('beforeend', `<div>${lines[i]}…</div>`);
        bar.style.width = `${((i + 1) / lines.length) * 100}%`;
        i++;
      }
    }, 260);
    const data = await api.init();
    S.localRec = await api.localRecommended();
    Object.assign(S, {
      settings: data.settings, staticInfo: data.staticInfo, library: data.library, monitor: data.monitor,
      activity: data.activity, music: data.music, gameMode: data.gameMode, platform: data.platform,
    });
    await new Promise((r) => setTimeout(r, Math.max(0, lines.length * 260 + 250 - 0)));
    clearInterval(timer);
    $('#app').classList.remove('hidden');
    $('#boot').classList.add('done');
    renderAll();
    renderChatHistory(data.chat || []);
    if (S.settings.provider === 'claude') {
      if (!S.settings.hasApiKey) setTimeout(() => toast('Welcome to JARVIS', 'Add your Claude API key in Settings, or switch to the free local AI.'), 1200);
    } else {
      api.localStatus().then((st) => {
        S.localStatus = st;
        if (!st.running || !st.hasModel) setTimeout(() => toast('Set up your free AI', 'Settings → AI brain: two clicks and JARVIS can talk, no API key needed.'), 1200);
      });
    }
  }

  function renderAll() {
    renderHeader();
    renderDashboard();
    renderGames();
    renderGameMode();
    renderActivity();
    renderSettings();
    renderMusicDock();
  }

  // ---------------- navigation ----------------
  function go(view) {
    S.view = view;
    $$('.nav').forEach((n) => n.classList.toggle('active', n.dataset.view === view));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
    if (view === 'activity') api.activity().then((a) => { S.activity = a; renderActivity(); });
    if (view === 'chat') setTimeout(() => $('#chatInput').focus(), 50);
    if (view === 'dashboard') loadProcs();
    if (view === 'settings') refreshLocalBox();
  }
  $$('.nav').forEach((n) => n.addEventListener('click', () => go(n.dataset.view)));
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) { go(g.dataset.goto); return; }
    const a = e.target.closest('[data-ask]');
    if (a) { e.preventDefault(); askJarvis(a.dataset.ask); }
  });

  // ---------------- title bar ----------------
  $('#btnMin').onclick = () => api.minimize();
  $('#btnMax').onclick = () => api.maximize();
  $('#btnClose').onclick = () => api.close();
  setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);

  function renderHeader() {
    const pill = $('#statusPill');
    const gm = S.gameMode.active;
    pill.className = `pill ${gm ? 'gm' : ''} ${S.busy ? 'busy' : ''}`;
    $('b', pill).textContent = S.busy ? 'Thinking' : gm ? 'Game Mode engaged' : 'All systems online';
    document.body.classList.toggle('gamemode', !!gm);
    $('#navGmDot').classList.toggle('hidden', !gm);
    const cg = S.monitor.currentGame;
    $('#tbNow').textContent = cg ? `▶ Playing ${cg.name}` : S.music.playing && S.music.title ? `♪ ${S.music.title} — ${S.music.artist}` : '';
  }

  // ---------------- dashboard ----------------
  function userName() {
    return S.settings.userName || (S.library.steamUser && S.library.steamUser.name) || S.staticInfo.user || '';
  }
  function greeting() {
    const h = new Date().getHours();
    const part = h < 5 ? 'Burning the midnight oil' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    const n = userName();
    return `${part}${n ? `, ${n}` : ''}.`;
  }

  function renderDashboard() {
    $('#heroDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    $('#heroGreeting').textContent = greeting();
    renderHeroSummary();
    renderStats();
    renderRecs();
    renderScreenTime($('#screenBars'), S.activity.screenToday, $('#screenTotal'));
    renderGamingChart($('#gamingChart'), S.activity.days, $('#gamingTotal'));
    renderTimeline($('#dashTimeline'), S.activity.recentEvents.slice(0, 25));
    renderOpenApps();
    $('#navGameCount').textContent = S.library.games.length || '';
  }

  function renderHeroSummary() {
    const st = S.monitor.stats;
    const bits = [];
    if (S.monitor.currentGame) bits.push(`You're in ${S.monitor.currentGame.name}, ${fmtDur((Date.now() - S.monitor.currentGame.start) / 1000)} so far.`);
    else {
      const last = [...S.library.games].sort((a, b) => b.lastPlayed - a.lastPlayed)[0];
      if (last && last.lastPlayed) bits.push(`Last played ${last.name} ${ago(last.lastPlayed)}.`);
    }
    if (st) {
      const health = st.cpu > 85 || st.mem > 88 ? 'Your PC is working hard' : 'Systems nominal';
      bits.push(`${health}: CPU ${st.cpu}%, RAM ${st.mem}%${st.gpu ? `, GPU ${st.gpu.load}%` : ''}.`);
    }
    const gameSec = S.activity.gamingToday.reduce((a, g) => a + g.seconds, 0);
    const scrSec = S.activity.screenToday.reduce((a, g) => a + g.seconds, 0);
    if (scrSec > 60) bits.push(`${fmtDur(scrSec)} screen time today${gameSec > 60 ? `, ${fmtDur(gameSec)} of it gaming` : ''}.`);
    if (S.music.playing && S.music.title) bits.push(`Now playing ${S.music.title}.`);
    $('#heroSummary').textContent = bits.join(' ') || 'Systems nominal. What are we doing today?';
  }

  function sparkPath(values, w = 200, h = 38, max = 100) {
    if (values.length < 2) return { line: '', area: '' };
    const m = Math.max(max, ...values) || 1;
    const step = w / (values.length - 1);
    const pts = values.map((v, i) => [i * step, h - 2 - ((v || 0) / m) * (h - 4)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    return { line, area: `${line}L${w},${h}L0,${h}Z` };
  }

  function statTile(key, label, ic, value, unit, sub, series, max = 100, meter = null) {
    const p = sparkPath(series, 200, 38, max);
    const lvl = meter == null ? '' : meter > 90 ? 'bad' : meter > 75 ? 'warn' : '';
    return `<div class="panel stat" data-k="${key}">
      <div class="stat-top">${icon(ic)}${label}</div>
      <div class="stat-val">${value}<small>${unit}</small></div>
      <div class="stat-sub" title="${esc(sub)}">${esc(sub)}</div>
      ${meter != null ? `<div class="meter"><i class="${lvl}" style="width:${Math.min(100, meter)}%"></i></div>` : ''}
      <svg class="spark" viewBox="0 0 200 38" preserveAspectRatio="none"><path class="a" d="${p.area}"/><path class="l" d="${p.line}"/></svg>
    </div>`;
  }

  function renderStats() {
    const st = S.monitor.stats;
    const hist = S.monitor.history || [];
    const si = S.staticInfo;
    if (!st) { $('#statsRow').innerHTML = '<div class="panel stat span-full"><div class="empty">Reading sensors…</div></div>'; return; }
    const disk = (st.disks || [])[0];
    const gpuHist = hist.map((h) => h.gpu ?? 0);
    const netHist = hist.map((h) => (h.rx || 0) / 1024);
    $('#statsRow').innerHTML = [
      statTile('cpu', 'CPU', 'i-cpu', st.cpu, '%', `${si.cpu || ''}${st.cpuTemp ? ` · ${st.cpuTemp}°C` : ''}`, hist.map((h) => h.cpu), 100, st.cpu),
      statTile('gpu', 'GPU', 'i-gpu', st.gpu ? st.gpu.load : '—', st.gpu ? '%' : '', `${si.gpu || ''}${st.gpu && st.gpu.temp ? ` · ${st.gpu.temp}°C` : ''}`, gpuHist, 100, st.gpu ? st.gpu.load : null),
      statTile('ram', 'Memory', 'i-ram', st.mem, '%', `${fmtBytes(st.memUsed)} of ${fmtBytes(st.memTotal)}`, hist.map((h) => h.mem), 100, st.mem),
      statTile('net', 'Network', 'i-net', fmtBytes(st.netRx).split(' ')[0], ` ${fmtBytes(st.netRx).split(' ')[1]}/s`, `↓ ${fmtRate(st.netRx)}  ↑ ${fmtRate(st.netTx)}`, netHist, 1),
      disk ? statTile('disk', `Disk ${disk.mount}`, 'i-disk', disk.use, '%', `${fmtBytes(disk.size - disk.used)} free of ${fmtBytes(disk.size)}`, [], 100, disk.use)
        : statTile('up', 'Uptime', 'i-activity', fmtDur(st.uptime).split(' ')[0], '', `${si.os || ''}`, [], 100),
    ].join('');
    // reactor gauge
    const c = 615.75;
    $('#heroGaugeVal').style.strokeDashoffset = c - (c * st.cpu) / 100;
    $('#heroGaugeVal').style.stroke = st.cpu > 90 ? 'var(--bad)' : st.cpu > 75 ? 'var(--warn)' : 'var(--accent)';
    $('#heroCpu').textContent = st.cpu;
  }

  function renderRecs() {
    const recs = S.library.recommendations || [];
    if (!recs.length) {
      $('#recs').innerHTML = `<div class="empty span-full" style="grid-column:1/-1">No games found yet. Install Steam games or add one in the <a href="#" data-goto="games">library</a>.</div>`;
      return;
    }
    $('#recs').innerHTML = recs.map((g) => `
      <div class="rec" data-game="${esc(g.id)}">
        ${cover(g)}
        <div class="shade"></div>
        <button class="play-fab" data-play="${esc(g.id)}" title="Play">${icon('i-play')}</button>
        <div class="info"><span class="tag">${esc(g.tag)}</span><h3>${esc(g.name)}</h3><p>${esc(g.reason)}</p></div>
      </div>`).join('');
  }

  function renderScreenTime(root, list, totalEl) {
    const total = list.reduce((a, x) => a + x.seconds, 0);
    if (totalEl) totalEl.textContent = total ? fmtDur(total) : '';
    if (!list.length) {
      root.innerHTML = `<div class="empty">${S.platform === 'win32' ? 'Nothing tracked yet today. Screen time fills in as you use your PC.' : 'Focus tracking works best on Windows.'}</div>`;
      return;
    }
    const max = list[0].seconds || 1;
    root.innerHTML = list.slice(0, 8).map((x) => `
      <div class="hbar" data-tip="${esc(x.name)}: ${fmtDur(x.seconds)}"><span class="n">${esc(x.name)}</span><span class="v">${fmtDur(x.seconds, true)}</span>
      <div class="track"><i style="width:${Math.max(2, (x.seconds / max) * 100)}%"></i></div></div>`).join('');
  }

  function renderGamingChart(root, days, totalEl) {
    const total = days.reduce((a, d) => a + d.gamingSeconds, 0);
    if (totalEl) totalEl.textContent = total ? `${fmtDur(total)} total` : '';
    const max = Math.max(3600, ...days.map((d) => d.gamingSeconds));
    const today = days.length ? days[days.length - 1].day : '';
    root.innerHTML = days.map((d) => {
      const date = new Date(`${d.day}T12:00:00`);
      const lbl = date.toLocaleDateString(undefined, { weekday: 'short' });
      const pct = (d.gamingSeconds / max) * 100;
      const full = date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
      return `<div class="vcol ${d.day === today ? 'today' : ''}" data-tip="${esc(full)}: ${d.gamingSeconds ? fmtDur(d.gamingSeconds) : 'no gaming'}">
        <span class="val">${d.gamingSeconds >= 60 ? fmtHours(d.gamingSeconds / 60) : ''}</span>
        <div class="bar ${d.gamingSeconds ? '' : 'zero'}" style="height:${Math.max(1.5, pct)}%"></div>
        <span class="lbl">${esc(lbl)}</span></div>`;
    }).join('');
  }

  const EV = {
    'app-open': ['↗', 'app'], 'app-close': ['✕', 'app'], launch: ['🚀', 'game'], 'game-start': ['🎮', 'game'], 'game-end': ['🏁', 'game'],
    'game-mode': ['⚡', 'game'], music: ['🎵', 'music'], alert: ['⚠️', 'alert'], permission: ['🔐', 'permission'], system: ['◉', 'system'],
  };
  function renderTimeline(root, events) {
    if (!events.length) { root.innerHTML = '<div class="empty">Quiet so far. I\'ll log apps, games, music and alerts here.</div>'; return; }
    root.innerHTML = events.map((e) => {
      const [ic, group] = EV[e.type] || ['•', 'system'];
      return `<li class="${group}"><span class="ic">${ic}</span><div>${esc(e.title)}${e.detail ? `<div class="d">${esc(e.detail)}</div>` : ''}</div><span class="t" data-tip="${esc(new Date(e.t).toLocaleString())}">${clock(e.t)}</span></li>`;
    }).join('');
  }

  function renderOpenApps() {
    const wins = S.monitor.windows || [];
    const fg = S.monitor.foreground;
    $('#openCount').textContent = wins.length ? `${wins.length} windows` : '';
    if (!wins.length) {
      $('#openApps').innerHTML = `<div class="empty" style="grid-column:1/-1">${S.platform === 'win32' ? 'Reading open windows…' : 'Open-window tracking is available on Windows. Focused app: ' + esc(fg ? fg.name : 'unknown')}</div>`;
      return;
    }
    const uniq = [];
    const seen = new Set();
    for (const w of wins) { if (!seen.has(w.name)) { seen.add(w.name); uniq.push(w); } }
    $('#openApps').innerHTML = uniq.map((w) => {
      const h = hashHue(w.name);
      return `<div class="oapp ${fg && fg.name === w.name ? 'fg' : ''}" title="${esc(w.title)}">
        <span class="av" style="background:hsl(${h} 75% 62%)">${esc(w.name[0] || '?')}</span>
        <div><b>${esc(w.name)}</b><small>${esc(w.title)}</small></div>
        <button class="x" data-close="${esc(w.process)}" title="Close ${esc(w.name)}">${icon('i-x')}</button></div>`;
    }).join('');
  }
  $('#openApps').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-close]');
    if (!b) return;
    const r = await api.closeProcess(b.dataset.close, false);
    toast(r.ok ? `Closed ${b.dataset.close}` : 'Could not close', r.error || '', r.ok ? 'good' : 'bad');
  });

  async function loadProcs() {
    const p = await api.topProcesses();
    if (!p || !p.byCpu) return;
    const rows = p.byMem.slice(0, 9);
    const cpuOf = Object.fromEntries(p.byCpu.map((x) => [x.name, x.cpu]));
    $('#procTable').innerHTML = `<tr><th>Process</th><th>CPU</th><th>Memory</th></tr>${rows.map((r) => `<tr><td title="${esc(r.name)}${r.count > 1 ? ` (${r.count} processes)` : ''}">${esc(r.name)}</td><td>${Number(cpuOf[r.name] ?? r.cpu).toFixed(1)}%</td><td>${r.memMB >= 1024 ? (r.memMB / 1024).toFixed(1) + ' GB' : r.memMB + ' MB'}</td></tr>`).join('')}`;
  }
  $('#refreshProcs').onclick = loadProcs;
  setInterval(() => { if (S.view === 'dashboard' && document.visibilityState === 'visible') loadProcs(); }, 15000);

  $('#heroAsk').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#heroInput').value.trim();
    if (!v) return;
    $('#heroInput').value = '';
    askJarvis(v);
  });

  // Play buttons / game cards anywhere.
  document.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-play]');
    if (p) {
      e.stopPropagation();
      const g = S.library.games.find((x) => x.id === p.dataset.play);
      const r = await api.launchGame(p.dataset.play);
      toast(r.ok ? `Launching ${g ? g.name : 'game'}` : 'Launch failed', r.ok ? 'Have fun.' : r.error, r.ok ? 'good' : 'bad');
      return;
    }
    const c = e.target.closest('[data-game]');
    if (c) openGame(c.dataset.game);
  });

  // ---------------- chat ----------------
  const log = $('#chatLog');
  let cur = null; // { bubble, text, tools }

  function scrollChat() { log.scrollTop = log.scrollHeight; }
  function addMsg(role, text, extra = '') {
    $('#chatEmpty').classList.add('hidden');
    const m = document.createElement('div');
    m.className = `msg ${role}`;
    m.innerHTML = role === 'ai'
      ? `<div class="avatar"><svg class="reactor" viewBox="0 0 200 200"><use href="#reactor"/></svg></div><div class="bubble ${extra}"></div>`
      : `<div class="bubble"></div>`;
    const b = $('.bubble', m);
    if (role === 'ai') b.innerHTML = MD.render(text); else b.textContent = text;
    log.appendChild(m);
    scrollChat();
    return b;
  }
  const TOOL_LABEL = {
    get_system_status: 'Checking system status', get_running_apps: 'Looking at open apps', get_activity: 'Reviewing activity', list_games: 'Scanning your library',
    launch_game: 'Launching game', open_app: 'Opening app', close_app: 'Closing app', open_url: 'Opening link', open_path: 'Opening', play_music: 'Playing music',
    music_control: 'Music', now_playing: 'Checking what\'s playing', start_game_mode: 'Engaging Game Mode', stop_game_mode: 'Ending Game Mode', set_volume: 'Setting volume',
    power_action: 'Power', run_command: 'Running command', thinking: 'Thinking it through', contact_me: 'Contacting you', remember: 'Remembering', forget: 'Forgetting', web_search: 'Searching the web',
  };
  function toolDetail(name, input) {
    if (!input) return '';
    if (name === 'run_command') return input.command;
    return input.title || input.name || input.query || input.url || input.path || input.game || input.preset || input.action || input.fact || (input.level != null ? `${input.level}%` : '');
  }
  function toolChip(t) {
    const st = t.status === 'done' ? icon('i-check') : t.status === 'failed' ? icon('i-x') : '';
    const detail = toolDetail(t.name, t.input);
    return `<span class="s">${st}</span><b>${esc(TOOL_LABEL[t.name] || t.name)}</b>${detail ? `<code>${esc(detail)}</code>` : ''}${t.summary && t.status === 'failed' ? `<span class="muted">— ${esc(t.summary)}</span>` : ''}`;
  }

  function renderChatHistory(items) {
    $$('.msg, .tools', log).forEach((n) => n.remove());
    $('#chatEmpty').classList.toggle('hidden', items.length > 0);
    let tools = null;
    for (const it of items) {
      if (it.role === 'tool') {
        if (!tools) { tools = document.createElement('div'); tools.className = 'tools'; log.appendChild(tools); }
        const c = document.createElement('span');
        c.className = 'toolchip done';
        c.innerHTML = toolChip(it);
        tools.appendChild(c);
        continue;
      }
      tools = null;
      addMsg(it.role === 'user' ? 'user' : 'ai', it.text);
    }
    scrollChat();
  }

  function askJarvis(text) {
    text = String(text || '').trim();
    if (!text || S.busy) return;
    go('chat');
    stopSpeaking();
    addMsg('user', text);
    cur = { bubble: addMsg('ai', ''), text: '', tools: null };
    setBusy(true);
    api.ask(text);
  }

  function setBusy(b) {
    S.busy = b;
    document.body.classList.toggle('thinking', b);
    $('#chatSend').classList.toggle('hidden', b);
    $('#chatStop').classList.toggle('hidden', !b);
    $('#chatStatus').textContent = b ? 'Thinking…' : 'Standing by';
    renderHeader();
  }

  api.on.delta(({ text }) => {
    if (!cur) cur = { bubble: addMsg('ai', ''), text: '', tools: null };
    if (cur.tools) { cur = { bubble: addMsg('ai', ''), text: '', tools: null }; }
    cur.text += text;
    cur.bubble.innerHTML = MD.render(cur.text);
    scrollChat();
  });
  api.on.tool((t) => {
    if (!cur) cur = { bubble: null, text: '', tools: null };
    if (cur.bubble && !cur.text) { cur.bubble.closest('.msg').remove(); cur.bubble = null; }
    if (!cur.tools) { cur.tools = document.createElement('div'); cur.tools.className = 'tools'; log.appendChild(cur.tools); }
    let chip = cur.tools.querySelector(`[data-id="${CSS.escape(t.id)}"]`);
    if (!chip) { chip = document.createElement('span'); chip.dataset.id = t.id; cur.tools.appendChild(chip); }
    chip.className = `toolchip ${t.status}`;
    chip.innerHTML = toolChip(t);
    $('#chatStatus').textContent = t.status === 'running' ? `${TOOL_LABEL[t.name] || t.name}…` : 'Thinking…';
    scrollChat();
  });
  api.on.done(({ text }) => {
    if (cur && cur.bubble && !cur.text) cur.bubble.closest('.msg').remove();
    cur = null;
    setBusy(false);
    if (S.settings.voice && text) speak(text);
  });
  api.on.error(({ message }) => {
    if (cur && cur.bubble && !cur.text) cur.bubble.closest('.msg').remove();
    addMsg('ai', `⚠️ ${message}`, 'err');
    cur = null;
    if (/API key/i.test(message)) toast('API key needed', 'Open Settings → AI brain.', 'bad');
    if (/Ollama|local AI|isn't downloaded/i.test(message)) toast('Free AI not set up yet', 'Open Settings → AI brain to finish setup.', 'bad');
  });

  const input = $('#chatInput');
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(180, input.scrollHeight)}px`; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); }
  });
  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    input.style.height = 'auto';
    askJarvis(v);
  });
  $('#chatStop').onclick = () => { api.stop(); stopSpeaking(); };
  $('#newChat').onclick = async () => {
    if (S.busy) api.stop();
    await api.resetChat();
    stopSpeaking();
    renderChatHistory([]);
    toast('New conversation', 'Fresh start.');
  };

  // ---- voice (text to speech) ----
  let voices = [];
  const loadVoices = () => { voices = speechSynthesis.getVoices(); };
  loadVoices();
  speechSynthesis.onvoiceschanged = () => { loadVoices(); if (S.view === 'settings') renderSettings(); };
  function pickVoice() {
    if (S.settings.voiceName) { const v = voices.find((x) => x.name === S.settings.voiceName); if (v) return v; }
    const prefs = [/Ryan.*Natural/i, /Thomas.*Natural/i, /Microsoft (George|Ryan)/i, /Google UK English Male/i, /Daniel/i, /en-GB/i];
    for (const p of prefs) { const v = voices.find((x) => p.test(x.name) || p.test(x.lang)); if (v) return v; }
    return voices.find((v) => /^en/i.test(v.lang)) || null;
  }
  function speak(text) {
    const t = MD.plain(text).slice(0, 700);
    if (!t) return;
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(t);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1.03;
    u.pitch = 0.95;
    speechSynthesis.speak(u);
  }
  function stopSpeaking() { try { speechSynthesis.cancel(); } catch { /* none */ } }
  function syncVoiceBtn() { $('#voiceToggle').classList.toggle('on', !!S.settings.voice); }
  $('#voiceToggle').onclick = async () => {
    S.settings = await api.updateSettings({ voice: !S.settings.voice });
    syncVoiceBtn();
    if (!S.settings.voice) stopSpeaking();
    toast(S.settings.voice ? 'Voice on' : 'Voice off', S.settings.voice ? 'I\'ll read my replies out loud.' : '');
  };

  // ---------------- games ----------------
  ['gameSearch', 'gameFilter', 'gameSort'].forEach((id) => $(`#${id}`).addEventListener('input', renderGames));
  $('#rescan').onclick = async () => { toast('Rescanning', 'Looking for games…'); S.library = await api.scanLibrary(); renderGames(); renderRecs(); toast('Library updated', `${S.library.games.length} games found.`, 'good'); };
  $('#addGame').onclick = () => addGameModal();

  function renderGames() {
    const q = $('#gameSearch').value.trim().toLowerCase();
    const f = $('#gameFilter').value;
    const sort = $('#gameSort').value;
    let list = S.library.games.filter((g) => (f === 'all' || g.source === f) && (!q || g.name.toLowerCase().includes(q)));
    const cmp = {
      recent: (a, b) => (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name),
      playtime: (a, b) => b.playtimeMin - a.playtimeMin,
      name: (a, b) => a.name.localeCompare(b.name),
      size: (a, b) => b.sizeBytes - a.sizeBytes,
    }[sort];
    list = [...list].sort(cmp);
    const all = S.library.games;
    const total = all.reduce((a, g) => a + g.playtimeMin, 0);
    const bySrc = (s) => all.filter((g) => g.source === s).length;
    $('#libSummary').textContent = all.length
      ? `${all.length} games · ${bySrc('steam')} Steam · ${bySrc('epic')} Epic · ${bySrc('custom')} added · ${fmtHours(total)} played${S.library.steamUser ? ` · signed in as ${S.library.steamUser.name}` : ''}`
      : S.library.steamPath ? 'Steam found, but no installed games yet.' : 'Steam not found. Set its folder in Settings, or add games manually.';
    const running = S.monitor.currentGame && S.monitor.currentGame.id;
    $('#gameGrid').innerHTML = list.length ? list.map((g) => `
      <div class="gcard" data-game="${esc(g.id)}">
        <div class="cover">${cover(g)}<span class="src">${esc(g.source)}</span>${running === g.id ? '<span class="running">PLAYING</span>' : ''}
          <button class="play-fab" data-play="${esc(g.id)}" title="Play">${icon('i-play')}</button></div>
        <h3 title="${esc(g.name)}">${esc(g.name)}</h3>
        <small>${g.playtimeMin ? fmtHours(g.playtimeMin) + ' · ' : ''}${g.lastPlayed ? ago(g.lastPlayed) : 'Never played'}</small>
      </div>`).join('') : `<div class="empty" style="grid-column:1/-1">${q ? 'No games match that search.' : 'No games here yet.'}</div>`;
  }

  function openGame(id) {
    const g = S.library.games.find((x) => x.id === id);
    if (!g) return;
    const hero = [...(g.covers.hero || []), ...(g.covers.header || [])];
    const body = modal(`
      <div class="drawer-hero" id="gHero"><h2>${esc(g.name)}</h2></div>
      <div class="kv">
        <div><small>Total played</small><b>${g.playtimeMin ? fmtHours(g.playtimeMin) : '0h'}</b></div>
        <div><small>Last 2 weeks</small><b>${g.playtime2wkMin ? fmtHours(g.playtime2wkMin) : '—'}</b></div>
        <div><small>Last played</small><b style="font-size:15px">${ago(g.lastPlayed)}</b></div>
        <div><small>Size</small><b>${g.sizeBytes ? fmtBytes(g.sizeBytes) : '—'}</b></div>
      </div>
      <div class="head-actions">
        <button class="btn primary" data-play="${esc(g.id)}">${icon('i-play')}Play</button>
        <button class="btn gold" id="gGm">${icon('i-bolt')}Game Mode</button>
        <button class="btn ghost" id="gAsk">Ask JARVIS for tips</button>
        ${g.source === 'steam' ? `<button class="btn ghost" id="gStore">${icon('i-store')}Store page</button>` : ''}
        ${g.installDir ? `<button class="btn ghost" id="gFolder">${icon('i-folder')}Files</button>` : ''}
        ${g.source === 'custom' ? `<button class="btn danger" id="gRemove">${icon('i-trash')}Remove</button>` : ''}
      </div>`);
    // Hero image with fallbacks.
    const img = new Image();
    let i = 0;
    img.onload = () => { $('#gHero', body) && ($('#gHero', body).style.backgroundImage = `url("${img.src}")`); };
    img.onerror = () => { if (++i < hero.length) img.src = hero[i]; };
    if (hero.length) img.src = hero[0];
    $('#gAsk', body).onclick = () => { closeModal(); askJarvis(`Give me some quick tips and what's new for ${g.name}.`); };
    $('#gGm', body).onclick = () => { closeModal(); presetModal({ name: `${g.name} night`, gameId: g.id, openApps: ['Discord'], closeApps: [], highPerf: true }); };
    $('#gStore', body) && ($('#gStore', body).onclick = () => api.openStore(g.appid));
    $('#gFolder', body) && ($('#gFolder', body).onclick = () => api.openGameFolder(g.id));
    $('#gRemove', body) && ($('#gRemove', body).onclick = async () => { S.library = await api.removeCustomGame(g.id); closeModal(); renderGames(); renderRecs(); });
    body.addEventListener('click', (e) => { if (e.target.closest('[data-play]')) setTimeout(closeModal, 150); });
  }

  function addGameModal() {
    const body = modal(`<h2>Add a game</h2>
      <div class="form">
        <label>Game program (.exe or shortcut)<div style="display:flex;gap:8px"><input id="agPath" style="flex:1" placeholder="C:\\Games\\MyGame\\game.exe" /><button class="btn ghost" id="agPick">Browse…</button></div></label>
        <label>Name<input id="agName" placeholder="My Game" /></label>
        <label>Launch arguments (optional)<input id="agArgs" placeholder="-fullscreen" /></label>
        <label>Cover image URL (optional)<input id="agCover" placeholder="https://…/cover.jpg" /></label>
      </div>
      <div class="actions"><button class="btn ghost" id="agCancel">Cancel</button><button class="btn primary" id="agSave">Add game</button></div>`);
    $('#agPick', body).onclick = async () => {
      const p = await api.pickExe();
      if (!p) return;
      $('#agPath', body).value = p;
      if (!$('#agName', body).value) $('#agName', body).value = p.split(/[\\/]/).pop().replace(/\.(exe|lnk|bat|url)$/i, '').replace(/[-_]/g, ' ');
    };
    $('#agCancel', body).onclick = closeModal;
    $('#agSave', body).onclick = async () => {
      const path = $('#agPath', body).value.trim();
      const name = $('#agName', body).value.trim();
      if (!path || !name) { toast('Need a program and a name', '', 'bad'); return; }
      S.library = await api.addCustomGame({ path, name, args: $('#agArgs', body).value.trim(), cover: $('#agCover', body).value.trim() });
      closeModal(); renderGames(); renderRecs();
      toast('Game added', name, 'good');
    };
  }

  // ---------------- game mode ----------------
  let gmTimer = null;
  function renderGameMode() {
    const st = S.gameMode;
    const root = $('#gmStatus');
    clearInterval(gmTimer);
    if (st.active) {
      const p = st.preset;
      const g = S.library.games.find((x) => x.id === p.gameId);
      root.innerHTML = `<div class="gm-active">
        <div class="eyebrow" style="color:var(--gold)">Game Mode engaged</div>
        <h2>${esc(p.name)}</h2>
        <div class="gm-timer" id="gmElapsed">0:00</div>
        <ul class="steps">${(st.steps || []).map((s) => `<li class="${s.status}"><span class="s">${s.status === 'done' ? icon('i-check') : s.status === 'failed' ? icon('i-x') : s.status === 'skipped' ? '–' : ''}</span><span>${esc(s.label)} ${s.detail ? `<small>· ${esc(s.detail)}</small>` : ''}</span></li>`).join('')}</ul>
        <div class="head-actions">
          ${g ? `<button class="btn gold" data-play="${esc(g.id)}">${icon('i-play')}Relaunch ${esc(g.name)}</button>` : ''}
          <button class="btn danger" id="gmOff">Disengage</button>
        </div></div>`;
      const tick = () => {
        const s = Math.floor((Date.now() - st.startedAt) / 1000);
        const el = $('#gmElapsed');
        if (el) el.textContent = `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
      };
      tick();
      gmTimer = setInterval(tick, 1000);
      $('#gmOff').onclick = () => api.disengageGameMode();
    } else {
      const presets = S.settings.presets || [];
      const recent = [...S.library.games].sort((a, b) => b.lastPlayed - a.lastPlayed);
      root.innerHTML = `<div class="gm-idle">
        <button class="engage-btn" id="gmGo">ENGAGE<small>GAME MODE</small></button>
        <div class="gm-pick" style="flex:1;min-width:0">
          <label>Preset</label>
          <select id="gmPreset">
            ${presets.map((p) => `<option value="p:${esc(p.id)}">${esc(p.name)}</option>`).join('')}
            <option value="quick">Quick: just a game…</option>
          </select>
          <div id="gmQuick" class="${presets.length ? 'hidden' : ''}">
            <label>Game</label>
            <select id="gmGame">${recent.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('') || '<option value="">No games found</option>'}</select>
            <label>Music (optional)</label>
            <input id="gmMusic" style="width:100%;margin-bottom:14px" placeholder="YouTube Music link or search, e.g. gaming mix" />
          </div>
          <p>Switches to the High Performance power plan${S.platform === 'win32' ? '' : ' (Windows)'}, closes distractions, opens your companion apps, starts your music, then launches the game. Disengage puts your power plan back.</p>
        </div></div>`;
      const sel = $('#gmPreset');
      if (!presets.length) sel.value = 'quick';
      sel.onchange = () => $('#gmQuick').classList.toggle('hidden', sel.value !== 'quick');
      $('#gmGo').onclick = async () => {
        let preset;
        if (sel.value === 'quick') preset = { name: 'Quick Game Mode', gameId: $('#gmGame').value, musicUrl: $('#gmMusic').value.trim(), highPerf: true };
        else preset = presets.find((p) => `p:${p.id}` === sel.value);
        if (!preset) return;
        await api.engageGameMode(preset);
      };
    }
    renderPresets();
    renderNowPlaying();
    renderHeader();
  }

  function renderPresets() {
    const presets = S.settings.presets || [];
    if (!presets.length) {
      $('#presets').innerHTML = '<div class="empty" style="grid-column:1/-1">No presets yet. Make one for each game night: pick a game, link a YouTube Music playlist, and choose which apps to open or close.</div>';
      return;
    }
    $('#presets').innerHTML = presets.map((p) => {
      const g = S.library.games.find((x) => x.id === p.gameId);
      const bg = g ? [...(g.covers.hero || []), ...(g.covers.header || [])][0] : '';
      return `<div class="preset">
        <div class="bg" ${bg ? `style="background-image:url('${esc(bg)}')"` : ''}></div>
        <div class="body"><h3>${esc(p.name)}</h3>
          <ul>
            <li>🎮 ${g ? esc(g.name) : '<span class="muted">No game</span>'}</li>
            <li>🎵 ${p.musicUrl ? esc(p.musicUrl) : '<span class="muted">No music</span>'}</li>
            <li>↗ ${p.openApps && p.openApps.length ? esc(p.openApps.join(', ')) : '<span class="muted">No apps to open</span>'}</li>
            <li>✕ ${p.closeApps && p.closeApps.length ? esc(p.closeApps.join(', ')) : '<span class="muted">Closes nothing</span>'}</li>
          </ul>
          <div class="row">
            <button class="btn gold" data-engage="${esc(p.id)}">${icon('i-bolt')}Engage</button>
            <button class="btn ghost icon" data-edit="${esc(p.id)}" title="Edit">${icon('i-edit')}</button>
            <button class="btn ghost icon" data-del="${esc(p.id)}" title="Delete">${icon('i-trash')}</button>
          </div></div></div>`;
    }).join('');
  }
  $('#presets').addEventListener('click', async (e) => {
    const presets = S.settings.presets || [];
    const en = e.target.closest('[data-engage]');
    const ed = e.target.closest('[data-edit]');
    const de = e.target.closest('[data-del]');
    if (en) await api.engageGameMode(presets.find((p) => p.id === en.dataset.engage));
    if (ed) presetModal(presets.find((p) => p.id === ed.dataset.edit));
    if (de) { S.settings = await api.updateSettings({ presets: presets.filter((p) => p.id !== de.dataset.del) }); renderGameMode(); }
  });
  $('#newPreset').onclick = () => presetModal(null);

  function presetModal(p) {
    const isNew = !p || !p.id;
    p = { name: '', gameId: '', musicUrl: '', openApps: [], closeApps: [], highPerf: true, showPlayer: false, musicVolume: '', ...(p || {}) };
    const games = [...S.library.games].sort((a, b) => a.name.localeCompare(b.name));
    const body = modal(`<h2>${isNew ? 'New' : 'Edit'} Game Mode preset</h2>
      <div class="form">
        <label>Preset name<input id="pName" value="${esc(p.name)}" placeholder="Friday night CS2" /></label>
        <label>Game to launch<select id="pGame"><option value="">— none —</option>${games.map((g) => `<option value="${esc(g.id)}" ${g.id === p.gameId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
        <label>YouTube Music (playlist / song link, or a search)<input id="pMusic" value="${esc(p.musicUrl)}" placeholder="https://music.youtube.com/playlist?list=…" /></label>
        <div class="row2">
          <label>Apps to open (comma separated)<input id="pOpen" value="${esc((p.openApps || []).join(', '))}" placeholder="Discord, OBS" /></label>
          <label>Apps to close (comma separated)<input id="pClose" value="${esc((p.closeApps || []).join(', '))}" placeholder="chrome, teams" /></label>
        </div>
        <div class="row2">
          <label>Music volume % (optional)<input id="pVol" type="number" min="0" max="100" value="${esc(p.musicVolume ?? '')}" placeholder="60" /></label>
          <div></div>
        </div>
        <label class="inline">High Performance power plan while playing<span class="switch"><input type="checkbox" id="pPerf" ${p.highPerf ? 'checked' : ''}/><span></span></span></label>
        <label class="inline">Show the music player window<span class="switch"><input type="checkbox" id="pShow" ${p.showPlayer ? 'checked' : ''}/><span></span></span></label>
      </div>
      <div class="actions"><button class="btn ghost" id="pCancel">Cancel</button><button class="btn primary" id="pSave">Save preset</button></div>`);
    $('#pCancel', body).onclick = closeModal;
    $('#pSave', body).onclick = async () => {
      const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
      const gameId = $('#pGame', body).value;
      const game = S.library.games.find((g) => g.id === gameId);
      const vol = $('#pVol', body).value;
      const np = {
        id: p.id || `p${Date.now()}`,
        name: $('#pName', body).value.trim() || (game ? `${game.name} session` : 'Game Mode'),
        gameId, musicUrl: $('#pMusic', body).value.trim(),
        openApps: list($('#pOpen', body).value), closeApps: list($('#pClose', body).value),
        highPerf: $('#pPerf', body).checked, showPlayer: $('#pShow', body).checked,
        musicVolume: vol === '' ? null : Number(vol),
      };
      const presets = [...(S.settings.presets || [])];
      const i = presets.findIndex((x) => x.id === np.id);
      if (i >= 0) presets[i] = np; else presets.push(np);
      S.settings = await api.updateSettings({ presets });
      closeModal();
      go('gamemode');
      renderGameMode();
      toast('Preset saved', np.name, 'good');
    };
  }

  function renderNowPlaying() {
    const m = S.music;
    const root = $('#npBig');
    if (m.title) {
      root.innerHTML = `${m.art ? `<img src="${esc(m.art)}" alt="" />` : `<div class="art-ph">${icon('i-music')}</div>`}
        <div style="min-width:0"><h3>${esc(m.title)}</h3><p>${esc(m.artist || '')}</p>
        <div class="ctl"><button class="btn ghost icon" data-mc="previous">${icon('i-prev')}</button><button class="btn primary icon" data-mc="toggle">${icon(m.playing ? 'i-pause' : 'i-play')}</button><button class="btn ghost icon" data-mc="next">${icon('i-next')}</button><button class="btn ghost sm" data-mc="like">👍 Like</button></div></div>`;
    } else {
      root.innerHTML = `<div class="art-ph">${icon('i-music')}</div><div><h3>Nothing playing</h3><p>Paste a playlist below, or tell JARVIS "play some synthwave".</p></div>`;
    }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mc]');
    if (b) api.musicControl(b.dataset.mc);
  });
  $('#ytShow').onclick = () => api.musicControl('show').then((r) => { if (!r.ok) api.musicPlay(S.settings.musicHome || 'https://music.youtube.com/', { show: true }); });
  $('#ytForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('#ytInput').value.trim();
    if (!v) return;
    toast('Starting music', v);
    const r = await api.musicPlay(v, {});
    if (!r.ok) toast('Music', r.error, 'bad');
  });

  // ---------------- music dock ----------------
  function renderMusicDock() {
    const m = S.music;
    const show = m.open && m.title;
    $('#musicDock').classList.toggle('hidden', !show);
    if (!show) return;
    $('#mdArt').src = m.art || '';
    $('#mdTitle').textContent = m.title;
    $('#mdArtist').textContent = m.artist || '';
    $('#mdPlay').innerHTML = icon(m.playing ? 'i-pause' : 'i-play');
    $('#mdPos').textContent = mmss(m.position);
    $('#mdDur').textContent = mmss(m.duration);
    $('#mdBar').style.width = m.duration ? `${(m.position / m.duration) * 100}%` : '0';
    if (document.activeElement !== $('#mdVol')) $('#mdVol').value = m.volume ?? 100;
  }
  $('#mdPlay').onclick = () => api.musicControl('toggle');
  $('#mdNext').onclick = () => api.musicControl('next');
  $('#mdPrev').onclick = () => api.musicControl('previous');
  $('#mdShow').onclick = () => api.musicControl('show');
  $('#mdVol').addEventListener('input', (e) => api.musicControl('volume', Number(e.target.value)));

  // ---------------- activity ----------------
  $('#actFilter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    S.actFilter = b.dataset.f;
    $$('#actFilter button').forEach((x) => x.classList.toggle('on', x === b));
    renderActivity();
  });

  function renderActivity() {
    const a = S.activity;
    const scr = a.screenToday.reduce((s, x) => s + x.seconds, 0);
    const gam = a.gamingToday.reduce((s, x) => s + x.seconds, 0);
    const week = a.days.reduce((s, d) => s + d.gamingSeconds, 0);
    const weekAgo = Date.now() - 7 * 86400000;
    const sessions = a.recentSessions.filter((s) => s.end > weekAgo).length;
    $('#actTiles').innerHTML = [
      ['Screen time today', scr ? fmtDur(scr) : '—', a.screenToday[0] ? `Mostly ${a.screenToday[0].name}` : 'Tracking'],
      ['Gaming today', gam ? fmtDur(gam) : '—', a.gamingToday[0] ? a.gamingToday[0].name : 'No games yet'],
      ['Gaming this week', week ? fmtDur(week) : '—', `${(week / 3600 / 7).toFixed(1)}h per day on average`],
      ['Sessions this week', sessions || '0', a.recentSessions[0] ? `Last: ${a.recentSessions[0].name}` : ''],
    ].map(([l, v, s]) => `<div class="panel tile"><small>${esc(l)}</small><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join('');
    renderGamingChart($('#actGamingChart'), a.days, null);
    renderScreenTime($('#actScreen'), a.screenToday, null);
    const groups = { all: null, app: ['app-open', 'app-close', 'launch'], game: ['game-start', 'game-end', 'game-mode', 'launch'], music: ['music'], alert: ['alert'], permission: ['permission'] };
    const g = groups[S.actFilter];
    renderTimeline($('#actTimeline'), a.recentEvents.filter((e) => !g || g.includes(e.type)));
    $('#actSessions').innerHTML = a.recentSessions.length
      ? a.recentSessions.map((s) => `<li><div><b>${esc(s.name)}</b><small>${new Date(s.start).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></div><span>${fmtDur((s.end - s.start) / 1000)}</span></li>`).join('')
      : '<div class="empty">Play a game and your sessions show up here.</div>';
  }

  // ---------------- settings ----------------
  // ---- free local AI (Ollama) setup box ----
  let localBusy = null; // 'install' | 'pull'
  function localModelOptions(current) {
    const rec = S.localRec || [];
    const installed = (S.localStatus && S.localStatus.models) || [];
    const opts = rec.map((m) => [m.tag, m.label]);
    for (const m of installed) if (!opts.some(([t]) => t === m.name)) opts.push([m.name, `${m.name} (installed, ${m.sizeGB} GB)`]);
    if (current && !opts.some(([t]) => t === current)) opts.push([current, current]);
    return opts.map(([v, l]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(l)}</option>`).join('') + '<option value="__custom">Other model…</option>';
  }
  let localProgressText = '';
  async function refreshLocalBox() {
    let box = $('#localBox');
    if (!box) return;
    if (localBusy) {
      // Something is still installing/downloading: show that instead of a blank "checking".
      box.innerHTML = `<b>${localBusy === 'install' ? 'Installing Ollama…' : 'Downloading the AI model…'}</b>
        <div class="meter ${localBusy === 'pull' ? '' : 'hidden'}" id="lMeter"><i style="width:0"></i></div><p class="small muted" id="lProg">${esc(localProgressText || 'Working…')}</p>
        <div class="row">${localBusy === 'install' ? '<button class="btn ghost sm" id="lManual">Taking too long? Install it from ollama.com instead</button>' : '<button class="btn danger sm" id="lCancel">Cancel download</button>'}</div>`;
      $('#lManual', box) && ($('#lManual', box).onclick = () => { localBusy = null; api.openUrl('https://ollama.com/download'); refreshLocalBox(); });
      $('#lCancel', box) && ($('#lCancel', box).onclick = () => api.localCancelPull());
      return;
    }
    let st;
    try {
      st = await Promise.race([api.localStatus(), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 15000))]);
      if (!st || st.ok === false) throw new Error((st && st.error) || 'no answer');
    } catch (e) {
      box = $('#localBox');
      if (box) {
        box.innerHTML = `<b>Couldn't check the local AI</b><p>${esc(e.message)}. Make sure Ollama is installed (ollama.com/download), then try again.</p>
          <div class="row"><button class="btn primary" id="lRetry">Check again</button><button class="btn ghost" id="lDl">Open ollama.com</button></div>`;
        $('#lRetry').onclick = refreshLocalBox;
        $('#lDl').onclick = () => api.openUrl('https://ollama.com/download');
      }
      return;
    }
    S.localStatus = st;
    box = $('#localBox');
    if (!box) return;
    const model = S.settings.localModel;
    const rec = (S.localRec || []).find((m) => m.tag === model);
    let html;
    if (!st.installed) {
      html = `<b>Step 1 of 2: install Ollama</b><p>Ollama is the free program that runs AI models on your graphics card. JARVIS can install it for you, or you can get it from ollama.com.</p>
        <div class="row"><button class="btn primary" id="lInstall">Install Ollama</button><button class="btn ghost" id="lDl">Download from ollama.com</button><button class="btn ghost" id="lRecheck">I installed it, check again</button></div>`;
    } else if (!st.running) {
      html = `<b>Ollama is installed but not running</b><p>Start it to use the free AI.</p><div class="row"><button class="btn primary" id="lStart">Start Ollama</button></div>`;
    } else if (!st.hasModel) {
      html = `<b>Step 2 of 2: download the AI model</b><p><b>${esc(model)}</b>${rec ? ` is about ${rec.sizeGB} GB` : ''}. It's a one-time download and is saved on your PC.</p>
        <div class="row"><button class="btn primary" id="lPull">Download model</button></div>`;
    } else {
      html = `<b class="keyok" style="font-size:14px">✓ Free AI ready</b><p>${esc(model)} running on your GPU with Ollama ${esc(st.version || '')}. No API key needed.</p>
        <div class="row"><button class="btn ghost sm" id="lTest">Say hello</button></div>`;
    }
    box.innerHTML = html + '<div class="meter hidden" id="lMeter"><i style="width:0"></i></div><p class="small muted" id="lProg"></p>';
    $('#lRecheck', box) && ($('#lRecheck', box).onclick = refreshLocalBox);
    $('#lDl', box) && ($('#lDl', box).onclick = () => api.openUrl('https://ollama.com/download'));
    $('#lTest', box) && ($('#lTest', box).onclick = () => askJarvis('Hey JARVIS, are you online? Tell me in one line how my PC is doing.'));
    $('#lStart', box) && ($('#lStart', box).onclick = async () => { $('#lProg').textContent = 'Starting…'; await api.localStart(); refreshLocalBox(); });
    $('#lInstall', box) && ($('#lInstall', box).onclick = async () => {
      localBusy = 'install';
      localProgressText = 'Starting the installer…';
      refreshLocalBox();
      const r = await api.localInstall().catch((e) => ({ ok: false, error: e.message }));
      localBusy = null;
      localProgressText = '';
      if (!r.ok && r.openedDownloadPage) toast('Download Ollama', 'I opened ollama.com in your browser. Install it, then click "check again".');
      refreshLocalBox();
    });
    $('#lPull', box) && ($('#lPull', box).onclick = async () => {
      localBusy = 'pull';
      localProgressText = 'Starting download…';
      refreshLocalBox();
      const r = await api.localPull(model).catch((e) => ({ ok: false, error: e.message }));
      localBusy = null;
      localProgressText = '';
      if (r.ok) toast('AI model downloaded', 'JARVIS is ready to talk, for free.', 'good');
      else toast('Download stopped', r.error || '', 'bad');
      S.settings = await api.updateSettings({});
      renderSettings();
    });
  }
  let lastPct = 0;
  api.on.localProgress((p) => {
    if (p.total) {
      lastPct = Math.min(100, (p.completed / p.total) * 100);
      localProgressText = `${p.status || 'Downloading'}: ${fmtBytes(p.completed)} of ${fmtBytes(p.total)} (${lastPct.toFixed(0)}%)`;
    } else localProgressText = p.status || '';
    const m = $('#lMeter');
    const t = $('#lProg');
    if (m && p.total) { m.classList.remove('hidden'); $('i', m).style.width = `${lastPct}%`; }
    if (t) t.textContent = localProgressText;
  });

  // A <label> wrapper makes clicking the slider toggle the (hidden) checkbox.
  function sw(id, checked) { return `<label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}/><span></span></label>`; }
  function renderSettings() {
    const s = S.settings;
    const models = [['claude-opus-5-5', 'Claude Opus 5.5 (recommended)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (faster, cheaper)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (fastest, cheapest)'], ['claude-fable-5-2', 'Claude Fable 5.2 (most capable)']];
    const enVoices = voices.filter((v) => /^en/i.test(v.lang));
    const isLocal = s.provider !== 'claude';
    $('#settingsForm').innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>${icon('i-chat')}AI brain</h2></div>
        <div class="field stack"><label>Which AI should JARVIS use?</label>
          <div class="seg brain-seg" id="sProvider">
            <button data-prov="local" class="${isLocal ? 'on' : ''}">Free: runs on your PC</button>
            <button data-prov="claude" class="${isLocal ? '' : 'on'}">Claude: API key</button>
          </div>
          <p>${isLocal ? 'Free forever, private and offline. It runs an open AI model on your graphics card using Ollama.' : 'The smartest option, but it needs a paid Claude API key.'}</p></div>
        ${isLocal ? `
        <div class="localbox" id="localBox"><span class="muted">Checking the local AI…</span></div>
        <div class="field"><label>Model</label><select id="sLocalModel">${localModelOptions(s.localModel)}</select><p>Bigger models are smarter but use more video memory. After changing, click Download if it isn't on your PC yet.</p></div>
        <div class="field"><label>Think before answering</label>${sw('sThink', s.localThink)}<p>Smarter on tricky questions, but a few seconds slower. Off is best for quick commands.</p></div>
        <div class="field"><label>Conversation memory</label><select id="sCtx">${[[8192, 'Short (8K)'], [16384, 'Normal (16K)'], [32768, 'Long (32K)']].map(([v, l]) => `<option value="${v}" ${Number(s.localContext) === v ? 'selected' : ''}>${l}</option>`).join('')}</select><p>Longer remembers more of the chat but uses more video memory.</p></div>
        ` : `
        <div class="field stack"><label>Claude API key ${s.hasApiKey ? `<span class="keyok">✓ connected (${esc(s.apiKeyHint)})</span>` : ''}</label>
          <div class="row"><input type="password" id="sKey" placeholder="${s.hasApiKey ? 'Paste a new key to replace it' : 'sk-ant-…'}" /><button class="btn primary" id="sKeySave">Save</button>${s.hasApiKey ? '<button class="btn ghost" id="sKeyDel">Remove</button>' : ''}</div>
          <p>Get a key at <a href="https://console.anthropic.com/settings/keys" target="_blank" style="color:var(--accent)">console.anthropic.com</a>. It's encrypted with your OS keychain and never leaves this PC except to talk to Claude.</p></div>
        <div class="field"><label>Model</label><select id="sModel">${models.map(([v, l]) => `<option value="${v}" ${s.model === v ? 'selected' : ''}>${l}</option>`).join('')}</select><p>Takes effect on your next new chat.</p></div>
        <div class="field"><label>Thinking effort</label><select id="sEffort">${['low', 'medium', 'high'].map((v) => `<option ${s.effort === v ? 'selected' : ''}>${v}</option>`).join('')}</select><p>Low is snappy for everyday commands. Raise it for tricky questions.</p></div>
        <div class="field"><label>Web search</label>${sw('sWeb', s.webSearch)}<p>Lets JARVIS look up game news, patch notes and guides.</p></div>
        `}
        <div class="field"><label>Ask before risky actions</label>${sw('sConfirm', s.confirmActions)}<p>Shell commands, closing apps and power actions pop up an Allow / Deny prompt first. Turn off to give JARVIS full unattended control.</p></div>
      </div>

      <div class="panel" id="contactPanel">
        <div class="panel-head"><h2>${icon('i-activity')}Reach me when I'm away</h2>${sw('sContact', s.contactEnabled)}</div>
        <p class="muted small" style="margin-top:-6px">If something goes wrong while you're away from the PC (an alert, a task stuck waiting for your OK, an error), JARVIS calls you. You count as away when the PC has been idle for a while or the screen is locked.</p>
        <div class="field stack"><label>Your phone number</label><div class="row"><input id="sPhone" type="tel" value="${esc(s.contactPhone)}" placeholder="+44 7…" /><button class="btn ghost" id="sPhoneSave">Save</button></div><p>Stored only on this PC.</p></div>
        <div class="field stack"><label>How should JARVIS reach you?</label>
          <div class="seg brain-seg" id="sMethod">
            <button data-m="telegram" class="${s.contactMethod !== 'twilio' ? 'on' : ''}">Telegram call (free)</button>
            <button data-m="twilio" class="${s.contactMethod === 'twilio' ? 'on' : ''}">Real phone call (Twilio)</button>
          </div></div>
        ${s.contactMethod === 'twilio' ? `
        <div class="localbox"><b>Real phone call via Twilio</b><p>Rings your actual number and reads the problem out loud. Costs pennies per call. Twilio's free trial can call your own (verified) number. Sign up at <a href="https://www.twilio.com/try-twilio" target="_blank" style="color:var(--accent)">twilio.com</a>, then copy these from the Twilio Console:</p>
          <div class="list-edit">
            <input id="sTwSid" value="${esc(s.twilioSid)}" placeholder="Account SID (starts with AC…)" />
            <input id="sTwToken" type="password" placeholder="${s.hasTwilioToken ? 'Auth Token saved ✓ (paste to replace)' : 'Auth Token'}" />
            <input id="sTwFrom" value="${esc(s.twilioFrom)}" placeholder="Your Twilio phone number, e.g. +44 7…" />
            <div class="row"><button class="btn ghost" id="sTwSave">Save Twilio details</button></div>
          </div></div>` : `
        <div class="localbox"><b>Free call through Telegram</b><p>JARVIS rings your Telegram app (like a normal call) and reads the problem out loud. One-time setup:</p>
          <p>1. Have <b>Telegram</b> on your phone (signed up with the number above).<br>2. Click <b>Authorise CallMeBot</b>, then <b>Log in with Telegram</b> on that page and confirm on your phone. This allows it to call you.<br>3. Click <b>Send test</b> below.</p>
          <div class="row"><button class="btn primary sm" id="sAuthBot">Authorise CallMeBot</button><button class="btn ghost sm" id="sOpenBot">Or open @CallMeBot_txtbot</button></div>
          <div class="field stack" style="border:0;padding-bottom:0"><label>Telegram @username (optional, if calls to your number don't work)</label><div class="row"><input id="sTgUser" value="${esc(s.telegramUser)}" placeholder="@yourname" /><button class="btn ghost" id="sTgSave">Save</button></div></div>
        </div>`}
        <div class="field"><label>Also send an urgent phone notification (free)</label>${sw('sNtfy', s.ntfyEnabled)}<p>${s.ntfyEnabled && s.ntfyTopic ? `Install the <b>ntfy</b> app on your phone, tap +, and subscribe to: <code class="selectable">${esc(s.ntfyTopic)}</code>` : 'Uses the free ntfy app as a backup to the call.'}</p></div>
        <div class="field"><label>Count me as away after</label><select id="sAway">${[5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${Number(s.awayMinutes) === m ? 'selected' : ''}>${m} min idle</option>`).join('')}</select></div>
        <div class="field"><label>Call about PC alerts (overheating, disk full…)</label>${sw('sCAlert', s.contactOnAlerts !== false)}</div>
        <div class="field"><label>Call when a task needs my approval</label>${sw('sCAppr', s.contactOnApproval !== false)}</div>
        <div class="field"><label>Call when a JARVIS task fails</label>${sw('sCErr', s.contactOnErrors !== false)}</div>
        <div class="field"><label>Try it now</label><button class="btn primary sm" id="sContactTest">Send test</button><p id="sContactResult"></p></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>${icon('i-voice')}Voice &amp; you</h2></div>
        <div class="field stack"><label>What should JARVIS call you?</label><div class="row"><input id="sName" value="${esc(s.userName)}" placeholder="${esc(userName() || 'Your name')}" /><button class="btn ghost" id="sNameSave">Save</button></div></div>
        <div class="field"><label>Speak replies out loud</label>${sw('sVoice', s.voice)}</div>
        <div class="field"><label>Voice</label><select id="sVoiceName"><option value="">Automatic (British)</option>${enVoices.map((v) => `<option value="${esc(v.name)}" ${s.voiceName === v.name ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Test the voice</label><button class="btn ghost sm" id="sVoiceTest">${icon('i-voice')}Play sample</button></div>
        <div class="field stack"><label>Things JARVIS remembers about you</label>
          <div class="list-edit">${(s.memories || []).length ? s.memories.map((m, i) => `<div class="item"><span>${esc(m)}</span><button class="icon-btn" data-mem="${i}">${icon('i-trash')}</button></div>`).join('') : '<p>Nothing yet. Tell JARVIS things like "remember I main Jett in Valorant".</p>'}</div></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>${icon('i-games')}Games &amp; music</h2></div>
        <div class="field stack"><label>Steam folder ${S.library.steamPath ? `<span class="keyok">✓ found ${esc(S.library.steamPath)}</span>` : '<span style="color:var(--warn);font-size:12px">not found</span>'}</label>
          <div class="row"><input id="sSteam" value="${esc(s.steamPath)}" placeholder="Auto-detect (leave empty)" /><button class="btn ghost" id="sSteamSave">Save &amp; rescan</button></div></div>
        <div class="field stack"><label>Games you added</label>
          <div class="list-edit">${(s.customGames || []).length ? s.customGames.map((g) => `<div class="item"><span>${esc(g.name)}</span><small>${esc(g.path)}</small><button class="icon-btn" data-rmgame="${esc(g.id)}">${icon('i-trash')}</button></div>`).join('') : '<p>None. Use "Add game" in the library for non-Steam games.</p>'}</div></div>
        <div class="field stack"><label>YouTube Music start page</label><div class="row"><input id="sMusicHome" value="${esc(s.musicHome)}" /><button class="btn ghost" id="sMusicSave">Save</button></div><p>Open the player once and sign in to use your own playlists and likes.</p></div>
        <div class="field"><label>High Performance power plan in Game Mode</label>${sw('sPerf', s.highPerfDuringGameMode)}</div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>${icon('i-window')}Quick apps</h2></div>
        <p class="muted small" style="margin-top:-6px">Name an app or shortcut so JARVIS can always open it ("open my editor").</p>
        <div class="list-edit" id="qaList">${(s.quickApps || []).map((a) => `<div class="item"><span>${esc(a.name)}</span><small>${esc(a.target)}</small><button class="icon-btn" data-rmqa="${esc(a.id)}">${icon('i-trash')}</button></div>`).join('')}</div>
        <div class="field stack"><div class="row"><input id="qaName" placeholder="Name, e.g. editor" style="max-width:160px" /><input id="qaTarget" list="qaIndex" placeholder="App, path or link (start typing)…" /><button class="btn ghost" id="qaAdd">Add</button></div><datalist id="qaIndex"></datalist></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>${icon('i-settings')}System</h2></div>
        <div class="field"><label>Start JARVIS when the PC starts</label>${sw('sBoot', s.startWithSystem)}</div>
        <div class="field"><label>Start hidden in the tray</label>${sw('sMin', s.startMinimized)}</div>
        <div class="field"><label>Track screen time</label>${sw('sFocus', s.focusTracking)}<p>Notes which app is in focus so the dashboard can show your day. Stays on this PC.</p></div>
        <div class="field stack"><label>Summon hotkey</label><div class="row"><input id="sHotkey" value="${esc(s.hotkey)}" /><button class="btn ghost" id="sHotkeySave">Save</button></div><p>Electron accelerator format, e.g. CommandOrControl+Alt+J or F10.</p></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>${icon('i-trash')}Data</h2></div>
        <div class="field"><label>Start a fresh conversation</label><button class="btn ghost sm" id="sResetChat">Reset chat</button></div>
        <div class="field"><label>Clear activity history</label><button class="btn danger sm" id="sClearAct">Clear</button></div>
        <div class="field"><label>Quit JARVIS completely</label><button class="btn danger sm" id="sQuit">Quit</button><p>Closing the window only hides JARVIS to the tray.</p></div>
        <div class="field"><label>Version</label><span class="muted">JARVIS 1.0 · ${esc(S.staticInfo.os || '')}</span></div>
      </div>`;

    const save = async (patch, msg) => { S.settings = await api.updateSettings(patch); if (msg) toast(msg, '', 'good'); return S.settings; };
    const bindSwitch = (id, key) => { $(`#${id}`).onchange = (e) => save({ [key]: e.target.checked }); };
    bindSwitch('sConfirm', 'confirmActions'); bindSwitch('sPerf', 'highPerfDuringGameMode');
    $$('#sProvider [data-prov]').forEach((b) => { b.onclick = async () => {
      if (b.dataset.prov === (isLocal ? 'local' : 'claude')) return;
      await save({ provider: b.dataset.prov }, b.dataset.prov === 'local' ? 'Switched to the free local AI' : 'Switched to Claude');
      renderChatHistory(await api.chatHistory());
      renderSettings();
    }; });
    if (isLocal) {
      bindSwitch('sThink', 'localThink');
      $('#sCtx').onchange = (e) => save({ localContext: Number(e.target.value) });
      $('#sLocalModel').onchange = async (e) => {
        let v = e.target.value;
        if (v === '__custom') { v = (prompt('Ollama model tag (e.g. qwen3.8:27b):') || '').trim(); if (!v) { renderSettings(); return; } }
        await save({ localModel: v }, `Model: ${v}`);
        renderSettings();
      };
      refreshLocalBox();
    } else {
      bindSwitch('sWeb', 'webSearch');
      $('#sModel').onchange = (e) => save({ model: e.target.value }, 'Model saved: used from your next new chat');
      $('#sEffort').onchange = (e) => save({ effort: e.target.value });
      $('#sKeySave').onclick = async () => {
        const k = $('#sKey').value.trim();
        if (!k) return;
        await save({ apiKey: k }, 'API key saved');
        renderSettings();
      };
      $('#sKeyDel') && ($('#sKeyDel').onclick = async () => { await save({ apiKey: '' }, 'API key removed'); renderSettings(); });
    }
    bindSwitch('sBoot', 'startWithSystem'); bindSwitch('sMin', 'startMinimized'); bindSwitch('sFocus', 'focusTracking');
    bindSwitch('sContact', 'contactEnabled'); bindSwitch('sCAlert', 'contactOnAlerts'); bindSwitch('sCAppr', 'contactOnApproval'); bindSwitch('sCErr', 'contactOnErrors');
    $('#sNtfy').onchange = async (e) => { await save({ ntfyEnabled: e.target.checked }); renderSettings(); };
    $('#sAway').onchange = (e) => save({ awayMinutes: Number(e.target.value) });
    $('#sPhoneSave').onclick = () => {
      const v = $('#sPhone').value.trim();
      if (v && !/^\+\d[\d\s-]{6,}$/.test(v)) { toast('Use the international format', 'Start with + and your country code, e.g. +44 7…', 'bad'); return; }
      save({ contactPhone: v }, 'Phone number saved');
    };
    $$('#sMethod [data-m]').forEach((b) => { b.onclick = async () => { await save({ contactMethod: b.dataset.m }); renderSettings(); }; });
    $('#sOpenBot') && ($('#sOpenBot').onclick = () => api.openUrl('https://t.me/CallMeBot_txtbot'));
    $('#sAuthBot') && ($('#sAuthBot').onclick = () => api.openUrl('https://api2.callmebot.com/txt/auth.php'));
    $('#sTgSave') && ($('#sTgSave').onclick = () => save({ telegramUser: $('#sTgUser').value.trim() }, 'Saved'));
    $('#sTwSave') && ($('#sTwSave').onclick = async () => {
      const patch = { twilioSid: $('#sTwSid').value.trim(), twilioFrom: $('#sTwFrom').value.trim() };
      const tok = $('#sTwToken').value.trim();
      if (tok) patch.twilioToken = tok;
      await save(patch, 'Twilio details saved');
      renderSettings();
    });
    $('#sContactTest').onclick = async () => {
      const out = $('#sContactResult');
      out.textContent = 'Calling…';
      const r = await api.contactTest();
      out.innerHTML = r.ok ? `<span class="keyok">✓ Sent by ${esc((r.via || []).join(' + '))}. Your phone should ring in a few seconds.</span>${r.errors && r.errors.length ? `<br>${esc(r.errors.join(' '))}` : ''}`
        : `<span style="color:var(--bad)">${esc((r.errors || [r.error]).filter(Boolean).join(' ') || 'Failed')}</span>`;
    };
    $('#sVoice').onchange = async (e) => { await save({ voice: e.target.checked }); syncVoiceBtn(); };
    $('#sVoiceName').onchange = (e) => save({ voiceName: e.target.value });
    $('#sVoiceTest').onclick = () => speak(`Good ${new Date().getHours() < 12 ? 'morning' : 'evening'}${userName() ? ', ' + userName() : ''}. All systems are online and your games are ready.`);
    $('#sNameSave').onclick = async () => { await save({ userName: $('#sName').value.trim() }, 'Name saved'); renderDashboard(); };
    $('#sSteamSave').onclick = async () => { await save({ steamPath: $('#sSteam').value.trim() }, 'Rescanning library…'); };
    $('#sMusicSave').onclick = () => save({ musicHome: $('#sMusicHome').value.trim() || 'https://music.youtube.com/' }, 'Saved');
    $('#sHotkey') && ($('#sHotkeySave').onclick = () => save({ hotkey: $('#sHotkey').value.trim() }, 'Hotkey saved'));
    $('#sResetChat').onclick = async () => { await api.resetChat(); renderChatHistory([]); toast('Chat reset'); };
    $('#sClearAct').onclick = async () => { if (!confirm('Clear all activity history?')) return; S.activity = await api.clearActivity(); renderActivity(); renderDashboard(); };
    $('#sQuit').onclick = () => api.quit();
    $$('[data-mem]').forEach((b) => { b.onclick = async () => { const m = [...(S.settings.memories || [])]; m.splice(Number(b.dataset.mem), 1); await save({ memories: m }); renderSettings(); }; });
    $$('[data-rmgame]').forEach((b) => { b.onclick = async () => { S.library = await api.removeCustomGame(b.dataset.rmgame); renderSettings(); renderGames(); }; });
    $$('[data-rmqa]').forEach((b) => { b.onclick = async () => { await save({ quickApps: (S.settings.quickApps || []).filter((a) => a.id !== b.dataset.rmqa) }); renderSettings(); }; });
    $('#qaTarget').addEventListener('focus', async () => {
      if (!S.appIndex) S.appIndex = await api.appIndex();
      $('#qaIndex').innerHTML = (S.appIndex || []).slice(0, 800).map((a) => `<option value="${esc(a.target)}">${esc(a.name)}</option>`).join('');
    }, { once: true });
    $('#qaAdd').onclick = async () => {
      const name = $('#qaName').value.trim();
      const target = $('#qaTarget').value.trim();
      if (!name || !target) { toast('Need a name and a target', '', 'bad'); return; }
      await save({ quickApps: [...(S.settings.quickApps || []), { id: `qa${Date.now()}`, name, target }] }, `Added ${name}`);
      renderSettings();
    };
    syncVoiceBtn();
  }

  // ---------------- command palette ----------------
  const pal = $('#palette');
  const palInput = $('#palInput');
  let palItems = [];
  let palSel = 0;
  function openPalette() {
    pal.classList.remove('hidden');
    palInput.value = '';
    renderPalette();
    setTimeout(() => palInput.focus(), 20);
    if (!S.appIndex) api.appIndex().then((x) => { S.appIndex = x; });
  }
  function closePalette() { pal.classList.add('hidden'); }
  function renderPalette() {
    const q = palInput.value.trim();
    const ql = q.toLowerCase();
    palItems = [];
    if (q) {
      const games = S.library.games.filter((g) => g.name.toLowerCase().includes(ql)).slice(0, 5);
      const apps = (S.appIndex || []).filter((a) => a.name.toLowerCase().includes(ql)).slice(0, 4);
      palItems.push({ kind: 'ask', label: `Ask JARVIS: “${q}”`, run: () => askJarvis(q) });
      games.forEach((g) => palItems.push({ kind: 'game', g, label: `Play ${g.name}`, run: () => api.launchGame(g.id).then((r) => toast(r.ok ? `Launching ${g.name}` : 'Launch failed', r.error || '', r.ok ? 'good' : 'bad')) }));
      apps.forEach((a) => palItems.push({ kind: 'app', label: `Open ${a.name}`, run: () => api.openTarget(a.target, a.name) }));
      if (games.length && games[0].name.toLowerCase().startsWith(ql)) palItems.unshift(palItems.splice(1, 1)[0]);
    } else {
      palItems = [
        { kind: 'ask', label: 'What should I play?', run: () => askJarvis('What should I play right now?') },
        { kind: 'ask', label: 'Brief me on my PC', run: () => askJarvis('Give me a quick briefing on my PC and today.') },
        { kind: 'nav', label: 'Open Game Mode', run: () => go('gamemode') },
        ...S.library.recommendations.slice(0, 3).map((g) => ({ kind: 'game', g, label: `Play ${g.name}`, run: () => api.launchGame(g.id) })),
      ];
    }
    palSel = 0;
    drawPalette();
  }
  function drawPalette() {
    $('#palResults').innerHTML = palItems.map((it, i) => `<li class="${i === palSel ? 'sel' : ''}" data-i="${i}">
      ${it.kind === 'game' ? (it.g.covers.portrait[0] ? `<img src="${esc(it.g.covers.portrait[0])}" data-fallbacks="${esc(JSON.stringify(it.g.covers.header || []))}" alt=""/>` : `<span class="pi">${icon('i-games')}</span>`)
        : `<span class="pi">${icon(it.kind === 'app' ? 'i-window' : it.kind === 'nav' ? 'i-bolt' : 'i-chat')}</span>`}
      <span>${esc(it.label)}</span><span class="k">${it.kind}</span></li>`).join('');
  }
  palInput.addEventListener('input', renderPalette);
  palInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { palSel = Math.min(palItems.length - 1, palSel + 1); drawPalette(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { palSel = Math.max(0, palSel - 1); drawPalette(); e.preventDefault(); }
    if (e.key === 'Enter' && palItems[palSel]) { const it = palItems[palSel]; closePalette(); it.run(); }
    if (e.key === 'Escape') closePalette();
  });
  $('#palResults').addEventListener('click', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    const it = palItems[Number(li.dataset.i)];
    closePalette();
    it.run();
  });
  pal.addEventListener('mousedown', (e) => { if (e.target === pal) closePalette(); });
  $('#openPalette').onclick = openPalette;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); pal.classList.contains('hidden') ? openPalette() : closePalette(); }
    if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal();
  });

  // ---------------- live events ----------------
  api.on.stats((s) => {
    S.monitor.stats = s;
    S.monitor.history = [...(S.monitor.history || []), { t: s.t, cpu: s.cpu, mem: s.mem, gpu: s.gpu ? s.gpu.load : null, rx: s.netRx, tx: s.netTx }].slice(-60);
    if (S.view === 'dashboard' && document.visibilityState === 'visible') { renderStats(); renderHeroSummary(); }
  });
  let actRefresh = null;
  api.on.activity((ev) => {
    S.activity.recentEvents = [ev, ...S.activity.recentEvents].slice(0, 200);
    clearTimeout(actRefresh);
    actRefresh = setTimeout(async () => {
      S.activity = await api.activity();
      const snap = await api.snapshot();
      S.monitor = { ...S.monitor, windows: snap.windows, foreground: snap.foreground, currentGame: snap.currentGame };
      if (S.view === 'dashboard') renderDashboard();
      if (S.view === 'activity') renderActivity();
    }, 600);
  });
  // Refresh open windows / focus every few seconds without spamming IPC.
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || S.view !== 'dashboard') return;
    const [a, snap] = await Promise.all([api.activity(), api.snapshot()]);
    S.activity = a;
    S.monitor = { ...S.monitor, windows: snap.windows, foreground: snap.foreground, currentGame: snap.currentGame };
    renderScreenTime($('#screenBars'), a.screenToday, $('#screenTotal'));
    renderOpenApps();
  }, 10000);
  api.on.alert((a) => toast(`⚠️ ${a.title}`, a.detail, 'bad'));
  api.on.game((g) => {
    if (g.type === 'start') { S.monitor.currentGame = g.game; toast(`🎮 ${g.game.name}`, 'Game detected. Have fun!'); }
    else { S.monitor.currentGame = null; if (g.game.minutes >= 1) toast('GG', `${g.game.name}: ${fmtDur(g.game.minutes * 60)}`, 'good'); }
    renderHeader(); renderGames(); renderHeroSummary();
  });
  api.on.library((lib) => { S.library = lib; renderGames(); renderRecs(); $('#navGameCount').textContent = lib.games.length || ''; if (S.view === 'gamemode') renderGameMode(); });
  api.on.music((m) => { const changed = m.title !== S.music.title || m.playing !== S.music.playing; S.music = m; renderMusicDock(); if (changed) { renderNowPlaying(); renderHeader(); } });
  api.on.gamemode((st) => {
    const was = S.gameMode.active;
    S.gameMode = st;
    renderGameMode();
    if (st.active && !was) { go('gamemode'); toast('⚡ Game Mode engaged', st.preset.name); }
    if (!st.active && was) toast('Game Mode off', 'Power plan restored.');
  });
  api.on.summon(() => { openPalette(); });

  boot();
})();
