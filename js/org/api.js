// Vdex for Organisations: the one way a device talks to the organisation's server (docs/organisations-design.md
// §10.2, §11.6, §25.7; the routes as track S1 built them, cloudflare/org/index.mjs). Every address is the page's own
// origin and relative (`/org/…`), so the same code runs on the website, in the store apps and in the desktop app, whose
// own local server passes `/org/` on. It adds the sign-in token, renews a token near its end, waits and tries again
// when the server says `busy`, and turns every refusal into an ApiError with the server's own code.
//
// What is kept, sealed, in the team's cache (js/org/idb.js): `meta.session` (the token, its end, the address's hash,
// the team and member it is in, and the person's own address, which the server is given again when a team is started
// or joined so that it can send the one new-device email) and `meta.device` (this device's two private keys).
import { ROUTES, route, TIMES, ORG_TERMS_VERSION } from './proto.js';
import { ADMINS_READS, SESSION } from './proto.js';   // (what this build reads, said with every request: the device lock rule keeps a Vdex from before it out, B5d; and a team with more than one admin, B6)
import { newDevice, openDevice } from './keys.js';
import { open, exists } from './idb.js';

// code: a key of ERR, or `offline` (the request could not be sent), `timeout`, `cancelled` (a held request stopped).
export class ApiError extends Error {
  constructor(code, { status = 0, retry = 0, body = null } = {}) { super(code); this.name = 'ApiError'; this.code = code; this.status = status; this.retry = retry; this.body = body; }
}
const sleep = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(signal.reason || new DOMException('Aborted', 'AbortError')); }, { once: true }); });

/* --------------------------------------------- online, and who listens --------------------------------------------- */
const listeners = { online: new Set(), offline: new Set(), 'signed-out': new Set() };
const emit = (name, data) => { for (const fn of [...listeners[name]]) { try { fn(data); } catch (e) { console.warn('org:', e); } } };
export function on(name, fn) { if (!listeners[name]) throw new Error('no such event: ' + name); listeners[name].add(fn); return () => listeners[name].delete(fn); }
// Online: the browser says so, and the last request that was sent got an answer.
let reached = true;
export const online = () => reached && (typeof navigator === 'undefined' || navigator.onLine !== false);
const reach = up => { const was = online(); reached = up; const now = online(); if (now !== was) emit(now ? 'online' : 'offline'); };
if (typeof addEventListener === 'function') {
  addEventListener('online', () => { reached = true; emit('online'); });
  addEventListener('offline', () => emit('offline'));
}

/* ------------------------------------------------ the session ------------------------------------------------ */
let kept; // undefined: not read yet; null: signed out (read again each time: another tab may have signed in since)
let forgetting = null; // a sign-out still being written to the cache: a read waits for it, so it does not bring the old one back
let gen = 0;           // counts sign-ins and sign-outs (this tab's and the others'): a read that was on its way across one is not kept
// Reading never makes the cache: a device that is in no team and has never signed in keeps nothing at all.
const meta = async (key, value) => { if (value === undefined || value === null) { if (!(await exists())) return undefined; } const db = await open(); if (value === undefined) return db.get('meta', key); if (value === null) return db.del('meta', key); return db.put('meta', key, value); };
// (a locked or missing cache: no session, and asked again next time)
const read = async () => {
  if (forgetting) await forgetting;
  if (kept === undefined || kept === null) {
    const g = gen; let v; try { v = (await meta('session')) || null; } catch { return null; }
    if (!v && !outWhy) try { const w = (await meta('outWhy')) || ''; if (g === gen && !outWhy) outWhy = w; } catch { /* asked again next time */ }
    if (g !== gen) return read();                                       // signed out or in meanwhile: read what is there now
    kept = v;
  }
  return kept;
};
const pub = s => (s ? { token: s.token, exp: s.exp, ah: s.ah, mid: s.mid || null, tid: s.tid || null, ...(Number.isSafeInteger(s.aat) ? { aat: s.aat, days: s.days, ...(s.own ? { own: true } : {}) } : {}) } : null);
// B6, A3: the team's session length. A sign-in lasts `days` from the last real one (`aat`), whatever is done in between;
// sessionEnd(s) → when Vdex will ask to sign in again (null for a session kept before B6, whose token's end says it).
export const sessionEnd = s => (s && Number.isSafeInteger(s.aat) && Number.isSafeInteger(s.days) ? s.aat + s.days * TIMES.day : null);
// Why the server last ended this device's sign-in, if it said (`session`: the session's length ran out; `sso`: the team
// takes the company's sign-in only, and this was an emailed code's; `held`: the company's staff list says this person is no
// longer there, so only an admin can let them back in); cleared at the next sign-in. `held` is kept in the cache too, so
// that a start after it does not say that the sign-in ran out.
const WHYS = ['session', 'sso', 'held'];
let outWhy = '';
const heardWhy = e => { const w = e.code === 'unauthorised' && e.body && e.body.why; if (!WHYS.includes(w)) return false; outWhy = w; return true; };
const keepWhy = () => meta('outWhy', outWhy === 'held' ? outWhy : null).catch(() => { /* no cache to keep it in */ });
export const signedOutWhy = () => outWhy;
export async function session() { return pub(await read()); }
// The team's session length as the team holds it now (B6, A3: GET policy), kept with this sign-in, so its end, the notice
// and the renewal window follow an admin's change at once rather than at the next renewal (the server applies it at once).
// Not where the person's company sent a length of its own with the sign-in (`own`): the team's does not reach that one.
export async function followDays(days, tid) {
  const s = await read();
  if (!s || s.own || !Number.isSafeInteger(s.aat) || !SESSION.days.includes(days) || s.days === days || (tid && s.tid !== tid)) return false;
  kept = { ...s, days }; await meta('session', kept);
  return true;
}
export async function signOut() {
  const had = await read(); kept = null; me = undefined; gen++;
  const f = forgetting = meta('session', null).catch(() => { /* no cache to forget it in */ }).finally(() => { if (forgetting === f) forgetting = null; });
  await f; await keepWhy();
  if (had) { emit('signed-out'); tabs('signed-out'); }
}
// The other tabs of this browser keep their own copy of the session in memory: a sign-out or a sign-in here tells
// them to read the cache again, and a sign-out is said in each of them too (its shell then says the device is signed
// out, as the tab that was refused does).
let chan = null;
try {
  if (typeof BroadcastChannel === 'function') {
    chan = new BroadcastChannel('vdex-org-session');
    chan.onmessage = e => { const t = e && e.data && e.data.t; if (t !== 'signed-out' && t !== 'signed-in') return; kept = undefined; gen++; outWhy = WHYS.includes(e.data.why) ? e.data.why : ''; if (t === 'signed-out') { me = undefined; emit('signed-out'); } };
  }
} catch { chan = null; }
const tabs = t => { try { if (chan) chan.postMessage({ t, why: outWhy }); } catch { /* the channel is closed */ } };
// stopped(): a sign-in of this device's own member was refused because their company has stopped their access: a device
// that was signed out for another reason, or knew of none, says that from now on, in every tab. stopped(false): such a
// sign-in was told that they are no longer in the team, so there is nothing an admin could let them back in to.
export async function stopped(on = true) {
  if ((outWhy === 'held') === on || (await read())) return;
  outWhy = on ? 'held' : ''; gen++; await keepWhy(); emit('signed-out'); tabs('signed-out');
}
// This device: its keys are made once, at its first sign-in, and rest sealed in the cache.
let me, spare = null;   // (spare: keys made to ask whether an address signs in with its company, kept only once it does)
async function device(make) {
  if (me) return me;
  let d = await meta('device');
  if (!d) { if (!make) return null; const fresh = spare || (await newDevice()); d = { did: fresh.did, pub: fresh.pub, jwk: fresh.jwk }; await meta('device', d); spare = null; }
  return (me = await openDevice(d.jwk, d.pub));
}
const kindOf = () => signIn.kind || (typeof window !== 'undefined' && window.vdexDesktop ? 'desktop' : typeof window !== 'undefined' && window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'ios' ? 'ios' : 'web');
// A token is good for 30 days and is renewed in its last week, by a challenge this device signs (§10.3); with a shorter
// session (B6, A3), in its last quarter (a day's session: its last 6 hours). Renewing never moves the session's end.
export const renewWindow = s => Math.min(7 * TIMES.day, ((s && Number.isSafeInteger(s.days) ? s.days : 30) * TIMES.day) / 4);
let renewing = null, lastAt = 0, capped = 0;
// A token that already ends at its session's end (B6, A3) gains nothing from a renewal: it is asked at most once an hour
// then (which still learns a session the team has made longer since), not before every request of the session's last window.
const atEnd = s => { const end = sessionEnd(s); return end !== null && s.exp >= end; };
async function fresh() {
  const s = await read();
  if (!s || s.exp - Date.now() > renewWindow(s)) return s;
  if (atEnd(s) && Date.now() - capped < 3600e3) return s;
  renewing = renewing || (async () => {
    try {
      const dev = await device(false); if (!dev) return;
      const at = (lastAt = Math.max(Date.now(), lastAt + 1)), r = await send('authRefresh', { body: { token: s.token, at, sig: await dev.sign('auth', { token: s.token, at }) }, quiet: true }, null);
      kept = { ...s, token: r.token, exp: r.exp, ...(Number.isSafeInteger(r.aat) ? { aat: r.aat, days: r.days } : {}) }; await meta('session', kept);
      if (atEnd(kept)) capped = Date.now();   // (renewed to the session's end: nothing more to gain for an hour)
    } catch (e) {
      // `removed`: this sign-in was ended (the member left or was removed). Anything else, a refusal included (another
      // tab may have renewed the token a moment ago): the cache is read again and the token in hand is tried as it is.
      if (e instanceof ApiError && e.code === 'removed') await signOut();
      else if (e instanceof ApiError && heardWhy(e)) await signOut();   // (the session's length ran out: sign in again, B6 A3)
      else kept = undefined;
    }
  })().finally(() => { renewing = null; });
  await renewing;
  return read();
}

/* ------------------------------------------------ one request ------------------------------------------------ */
const POSTS = ['ssoStart', 'ssoFinish', 'authStart', 'authVerify', 'authRefresh', 'authForget', 'teamsCheck', 'teams', 'push', 'wraps', 'wrapRefuse', 'joinRefuse', 'invitePrepare', 'inviteResend', 'msg', 'read', 'files', 'fileDone', 'number', 'ticket', 'buyTicket', 'archive', 'end', 'noInvites', 'webhook', 'admin'];
const OPEN = ['ssoStart', 'ssoFinish', 'status', 'price', 'authStart', 'authVerify', 'authRefresh', 'buy', 'noInvites'];
const methodOf = (name, o) => o.method || (name === 'chunk' ? (o.bytes ? 'PUT' : 'GET') : POSTS.includes(name) || o.body !== undefined ? 'POST' : 'GET');
const codeOf = status => (status === 401 ? 'unauthorised' : status === 404 ? 'not-found' : status === 413 ? 'too-large' : status === 429 ? 'busy' : status === 503 ? 'not-ready' : 'server');
async function send(name, o, s) {
  const method = methodOf(name, o), headers = {};
  if (s) headers.Authorization = 'Bearer ' + s.token;
  if (o.head !== undefined && o.head !== null) headers['X-Org-Head'] = String(o.head); // this device's own verified log head (§7.6)
  headers['X-Org-Reads'] = String(ADMINS_READS); // what this build reads (B5d, B6: a later build says its own level, never less)
  let body;
  if (o.bytes) { body = o.bytes; headers['Content-Type'] = 'application/octet-stream'; }
  else if (o.body !== undefined) {
    // The person's own address rides with a start and a join, always: without it the server sends no new-device email.
    const b = s && s.email && (name === 'teams' || name === 'join' || name === 'digest') && o.body && o.body.email === undefined ? { ...o.body, email: s.email } : o.body;
    body = JSON.stringify(b); headers['Content-Type'] = 'application/json';
  }
  const q = o.query ? '?' + new URLSearchParams(Object.entries(o.query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : '';
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(new ApiError('timeout')), o.ms || (o.bytes || name === 'chunk' || name === 'push' ? 120e3 : 30e3));
  const outer = o.signal; if (outer) { if (outer.aborted) stop.abort(outer.reason); else outer.addEventListener('abort', () => stop.abort(outer.reason), { once: true }); }
  let res;
  try { res = await fetch(route(name, o.params || {}) + (q === '?' ? '' : q), { method, headers, body, signal: stop.signal, cache: 'no-store', credentials: 'omit', redirect: 'manual' }); }
  catch (e) {
    clearTimeout(timer);
    if (outer && outer.aborted) throw e;                                  // the caller stopped it: its own error
    if (stop.signal.aborted) throw new ApiError('timeout');
    if (!o.quiet) reach(false); else reached = false;
    throw new ApiError('offline');
  }
  try {
    if (res.ok && name === 'chunk' && method === 'GET') { const bytes = new Uint8Array(await res.arrayBuffer()); reach(true); return bytes; }
    let data = null; try { data = await res.json(); } catch { /* not JSON: an error page from something in between */ }
    reach(true);
    if (res.ok && data && typeof data === 'object') return data;
    const code = data && typeof data.error === 'string' ? data.error : res.ok ? 'server' : codeOf(res.status);
    throw new ApiError(code, { status: res.status, retry: data && Number(data.retry) > 0 ? Number(data.retry) : 0, body: data });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (outer && outer.aborted) throw e;
    throw new ApiError(stop.signal.aborted ? 'timeout' : 'offline');     // the answer broke off on its way
  } finally { clearTimeout(timer); }
}
// request(name, { params, query, body, bytes, signal, quiet, head, method, ms }) → json, or bytes for a chunk that is read.
// name: a key of ROUTES. `head`: this device's log head, for a team's routes. `quiet`: a failure to reach the server
// is not announced (a poll in the background). `method`: only where a path has more than the usual one (DELETE). `ms`: how
// long an answer may take, where that is not the usual half a minute.
export async function request(name, o = {}) {
  if (!Object.prototype.hasOwnProperty.call(ROUTES, name)) throw new Error('no such route: ' + name);
  const began = Date.now(), free = OPEN.includes(name); let reread = false;
  for (;;) {
    const s = free ? null : await fresh();
    if (!free && !s) throw new ApiError('unauthorised', { status: 401, ...(outWhy ? { body: { why: outWhy } } : {}) }); // (why this device was signed out, as the server said it then)
    try { return await send(name, o, s); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      // Busy: wait as long as the server says and ask again, for half a minute at most in all.
      if (e.code === 'busy' && e.retry > 0 && Date.now() - began + e.retry <= TIMES.busyWaitMs) { await sleep(e.retry + 20, o.signal); continue; }
      // A token the server no longer takes: this device is signed out (its team's copy stays as it is).
      if (e.code === 'unauthorised' && !free && s) {
        heardWhy(e);
        kept = undefined; const now = await read();                    // (another tab of this browser may hold a newer token)
        if (now && now.token !== s.token && !reread) { reread = true; continue; }
        if (now && now.token === s.token) await signOut();
        else if (!now) emit('signed-out');                           // (another tab signed out first: this one says it too)
      }
      throw e;
    }
  }
}

/* ------------------------------------------------- status, sign-in ------------------------------------------------- */
let stat = null;
// GET /org/status → { mode, apps, v, min, terms }, kept for an hour ({ mode: 'off' } and nothing else while off).
export async function status({ fresh: again = false } = {}) {
  if (!again && stat && Date.now() - stat.at < TIMES.statusTeamMs) return stat.value;
  const value = await request('status');
  stat = { at: Date.now(), value };
  return value;
}
// signIn.start(email, purpose) → { left }: a 6-digit code is emailed (purpose: 'start' | 'join' | 'recover' | 'forget').
// signIn.verify(email, code, purpose, me?) → the session, with `role` and the address's `invitations`. `me`: a Device to
// sign in as; without one, this device's own keys are used, and made at its first sign-in.
// signIn.kind: which app this is ('web' | 'play' | 'ios' | 'desktop'), set by the shell before the first sign-in.
// signIn.company: signing in with the person's company (B6, docs/organisations-design.md §12.11):
// .way() → { back, port? }: how this app opens the company's page and is come back to, as the server is told: `web` and
//   `android` leave the page and are opened again, `desktop` has the person's own web browser come back to the app's local
//   address (`port`), `ios` has the phone's sign-in window. null: this app cannot.
// .start(email, { again, ms }) → { url, host, to? } to open, or null: that address's domain has no company sign-in (or this app
//   cannot do it). `again`: 'fresh' (sign in there anew) | 'other' (choose another account). No answer in `ms`: `timeout`.
//   A device that has no keys yet keeps none for asking. `to`: the company's own host, when `host` is only on the way there.
// .finish(h, { send, code }) → the hand-back, by the device that started it: { again: true } (signed in there too long ago),
//   { link: 'code' | 'sent', email } (a first time: a code is needed, or has been mailed), or { email, tid, mid, role,
//   invitations, keep() }: nothing is signed in here until keep() → as verify gives it.
const keepSession = async (r, email, did) => {
  kept = { token: r.token, exp: r.exp, ah: r.ah, mid: r.in ? r.in.mid : null, tid: r.in ? r.in.tid : null, email: String(email).trim().toLowerCase(), did, ...(Number.isSafeInteger(r.aat) ? { aat: r.aat, days: r.days, ...(r.own === true ? { own: true } : {}) } : {}) }; gen++; outWhy = '';
  await meta('session', kept); await keepWhy(); tabs('signed-in');
  return { ...pub(kept), ...(r.only ? { only: r.only } : {}), role: r.in ? r.in.role : null, invitations: r.invitations || [] };
};
const company = {
  way() {
    const w = typeof window === 'undefined' ? {} : window, cap = w.Capacitor;
    if (w.vdexDesktop) return w.vdexDesktop.companySignIn ? { back: 'desktop', port: Number(location.port) } : null;
    if (cap && cap.getPlatform && cap.getPlatform() === 'ios') return { back: 'ios' };
    return { back: kindOf() === 'play' ? 'android' : 'web' };
  },
  async start(email, { again = '', ms = 5000 } = {}) {
    const kind = kindOf(), way = company.way(); if (!way) return null;
    let dev = await device(false); if (!dev) { spare = spare || (await newDevice()); dev = await openDevice(spare.jwk, spare.pub); }
    const at = Date.now(), proof = await dev.sign('sso', { email, did: dev.did, at, back: way.back, kind, again });
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms); let r;
    try { r = await request('ssoStart', { body: { email, device: { did: dev.did, sign: dev.pub.sign, dh: dev.pub.dh, kind }, ...way, terms: ORG_TERMS_VERSION, ...(again ? { again } : {}), at, proof }, signal: stop.signal }); }
    catch (e) { throw stop.signal.aborted ? new ApiError('timeout') : e; } finally { clearTimeout(timer); }
    let to = null; try { to = r.sso === true ? new URL(r.url) : null; } catch { /* no address: as none */ }
    if (!to || to.protocol !== 'https:') return null;
    await device(true);
    return { url: to.href, host: to.host, ...(typeof r.to === 'string' && /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](:\d{2,5})?$/.test(r.to) ? { to: r.to } : {}) };
  },
  async finish(h, { send = false, code = '' } = {}) {
    const dev = await device(false); if (!dev) throw new ApiError('forbidden', { status: 403 });
    const at = Date.now(), proof = await dev.sign('ssoFinish', { h, did: dev.did, at });
    const r = await request('ssoFinish', { body: { h, did: dev.did, at, proof, ...(send ? { send: true } : {}), ...(code ? { code: String(code) } : {}) } });
    if (r.again === true) return { again: true };
    if (r.link) return { link: r.link, email: r.email };
    return { email: r.email, tid: r.in ? r.in.tid : null, mid: r.in ? r.in.mid : null, role: r.in ? r.in.role : null, invitations: r.invitations || [], keep: () => keepSession(r, r.email, dev.did) };
  },
};
export const signIn = {
  kind: '', company,
  async start(email, purpose) { const r = await request('authStart', { body: { email, purpose, terms: ORG_TERMS_VERSION } }); return { left: r.left }; },
  async verify(email, code, purpose, as) {
    const dev = as && typeof as.sign === 'function' ? as : await device(true), at = Date.now();
    const proof = await dev.sign('auth', { email, purpose, did: dev.did, at });
    const r = await request('authVerify', { body: { email, code: String(code), purpose, device: { did: dev.did, sign: dev.pub.sign, dh: dev.pub.dh, kind: kindOf() }, at, proof } });
    return keepSession(r, email, dev.did);
  },
};

/* ------------------------------------------------ held requests ------------------------------------------------ */
// held(name, fn) → { done, cancel() }: the one way a screen may say "Vdex will try again" (§11.6). fn is run now;
// when the server could not be reached, or was busy or closed, it is run again when the connection returns and every
// half minute, until it answers. The name is kept in `meta.held` until then, so the next start knows there is
// something to finish (held.names() lists them; whoever asked gives fn again). A refusal ends it: `done` rejects.
const WAIT = ['offline', 'timeout', 'server', 'not-ready', 'closed', 'busy', 'busy-day'];
const mark = async (name, on) => { try { if (!(await exists())) return; const all = (await meta('held')) || {}; if (on) all[name] = all[name] || Date.now(); else delete all[name]; await meta('held', all); } catch { /* no cache: it is held for this visit only */ } };
export function held(name, fn) {
  let stopped = false, wake = () => {};
  const off = on('online', () => wake());
  const done = (async () => {
    try {
      await mark(name, true);
      for (;;) {
        if (stopped) throw new ApiError('cancelled');
        try { const v = await fn(); await mark(name, false); return v; } catch (e) {
          if (stopped) throw new ApiError('cancelled');
          if (!(e instanceof ApiError) || !WAIT.includes(e.code)) { await mark(name, false); throw e; }
        }
        await new Promise(res => { const t = setTimeout(res, TIMES.heldRetryMs); wake = () => { clearTimeout(t); res(); }; });
      }
    } finally { off(); }
  })();
  done.catch(() => {}); // whoever holds `done` hears it; nobody else needs to
  return { done, cancel() { stopped = true; wake(); return mark(name, false); } };
}
held.names = async () => { try { return Object.keys((await meta('held')) || {}); } catch { return []; } };
