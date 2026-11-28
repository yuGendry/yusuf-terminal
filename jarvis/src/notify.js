// "Reach me when I'm away": phone call / Telegram call / phone push when something
// goes wrong while you're not at the PC. Your number lives only in your local settings.
const crypto = require('crypto');

const xmlEsc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function request(url, opts = {}, timeout = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(t);
  }
}

// Free: CallMeBot rings your Telegram app and reads the message aloud.
const CALLMEBOT_AUTH = 'https://api2.callmebot.com/txt/auth.php';

// CallMeBot wants the user as "+447..." or "@name" literally: it does not decode %2B / %40.
function callmebotUser(user) {
  const u = String(user || '').trim();
  if (u.startsWith('@')) return '@' + encodeURIComponent(u.slice(1));
  return '+' + u.replace(/^00/, '').replace(/[^\d]/g, '');
}

async function telegramCall(user, message) {
  const q = `user=${callmebotUser(user)}&` + new URLSearchParams({ text: clean(message, 250), lang: 'en-GB-Standard-B', rpt: '2', cc: 'missed' });
  let r;
  try { r = await request(`https://api.callmebot.com/start.php?${q}`); } catch { r = null; }
  if (!r || !r.ok) r = await request(`http://api.callmebot.com/start.php?${q}`);
  // Reply is an HTML page; keep just its visible text.
  const body = r.text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  if (/not authori|authorization for .* not (received|found)/i.test(body)) {
    return { ok: false, error: `CallMeBot isn't allowed to call you yet. Click "Authorise CallMeBot" in Settings (or open ${CALLMEBOT_AUTH}), log in with Telegram, then send the test again. If you use your phone number, it must be the number on your Telegram account; otherwise enter your Telegram @username instead.` };
  }
  if (!r.ok || /\berror\b|wrong format|invalid|denied|not found/i.test(body)) {
    return { ok: false, error: `Telegram call failed: ${body.replace(/How to use CallMeBot API.*/i, '').slice(0, 200) || `HTTP ${r.status}`}` };
  }
  return { ok: true, via: 'Telegram call' };
}

// Paid: Twilio places a real phone call and speaks the message.
async function twilioCall({ sid, token, from, to }, message) {
  const say = xmlEsc(clean(message, 600));
  const twiml = `<Response><Say voice="Polly.Brian" language="en-GB">${say}</Say><Pause length="1"/><Say voice="Polly.Brian" language="en-GB">Again: ${say}</Say></Response>`;
  const r = await request(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Twiml: twiml }),
  });
  if (!r.ok) {
    let msg = r.text;
    try { msg = JSON.parse(r.text).message; } catch { /* raw */ }
    return { ok: false, error: `Twilio call failed (${r.status}): ${clean(msg, 200)}` };
  }
  return { ok: true, via: 'phone call' };
}

// Free: urgent push notification through the ntfy app (ntfy.sh).
async function ntfyPush(topic, title, message) {
  const r = await request(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers: { Title: clean(title, 120), Priority: 'urgent', Tags: 'rotating_light,computer' },
    body: clean(message, 1000),
  });
  return r.ok ? { ok: true, via: 'phone notification' } : { ok: false, error: `Notification failed (${r.status})` };
}

class Contact {
  constructor({ store, getSecret, getIdleSeconds }) {
    this.store = store;
    this.getSecret = getSecret;
    this.getIdleSeconds = getIdleSeconds;
    this.locked = false;
    this._recent = []; // timestamps of calls
    this._lastByKey = {};
  }

  get s() { return this.store.settings; }

  isAway() {
    return this.locked || this.getIdleSeconds() >= (Number(this.s.awayMinutes) || 10) * 60;
  }

  newTopic() { return `jarvis-${crypto.randomBytes(9).toString('hex')}`; }

  // Reach the user. `key` de-duplicates repeats of the same problem.
  async reach(title, message, { key = title, test = false } = {}) {
    const s = this.s;
    if (!test && !s.contactEnabled) return { ok: false, skipped: 'contact is off' };
    const now = Date.now();
    if (!test) {
      if (now - (this._lastByKey[key] || 0) < 30 * 60000) return { ok: false, skipped: 'already contacted about this recently' };
      this._recent = this._recent.filter((t) => now - t < 3600000);
      if (this._recent.length >= 4) return { ok: false, skipped: 'hourly limit reached' };
      this._lastByKey[key] = now;
      this._recent.push(now);
    }
    const spoken = `Hello, this is JARVIS on your PC. ${title}. ${message}`;
    const results = [];
    const phone = String(s.contactPhone || '').replace(/[^\d+]/g, '');
    if (s.contactMethod === 'twilio') {
      const token = this.getSecret('twilioToken');
      if (!s.twilioSid || !token || !s.twilioFrom || !phone) results.push({ ok: false, error: 'Twilio needs your phone number, Account SID, Auth Token and Twilio number.' });
      else results.push(await twilioCall({ sid: s.twilioSid.trim(), token, from: s.twilioFrom.replace(/[^\d+]/g, ''), to: phone }, spoken).catch((e) => ({ ok: false, error: e.message })));
    } else if (s.contactMethod === 'telegram') {
      const user = (s.telegramUser || '').trim() || phone;
      if (!user) results.push({ ok: false, error: 'Add your phone number (or Telegram @username).' });
      else results.push(await telegramCall(user, spoken).catch((e) => ({ ok: false, error: e.message })));
    }
    if (s.ntfyEnabled && s.ntfyTopic) results.push(await ntfyPush(s.ntfyTopic, `JARVIS: ${title}`, message).catch((e) => ({ ok: false, error: e.message })));
    if (!results.length) return { ok: false, error: 'No contact method is set up.' };
    const ok = results.some((r) => r.ok);
    return { ok, via: results.filter((r) => r.ok).map((r) => r.via), errors: results.filter((r) => !r.ok).map((r) => r.error) };
  }

  // Only when away (or always, if the user asked JARVIS to contact them).
  async reachIfAway(kind, title, message, key) {
    const s = this.s;
    if (!s.contactEnabled || !this.isAway()) return null;
    if (kind === 'alert' && s.contactOnAlerts === false) return null;
    if (kind === 'approval' && s.contactOnApproval === false) return null;
    if (kind === 'error' && s.contactOnErrors === false) return null;
    return this.reach(title, message, { key });
  }
}

module.exports = { Contact, telegramCall, twilioCall, ntfyPush, callmebotUser, CALLMEBOT_AUTH };
