// POST /google/token: keeps Google Drive signed in (js/google-refresh.js). Google gives a page an hour's access at a
// time; a renewal key (Google's refresh token) gets a new hour without asking the person again, but only a server that
// holds the client secret of Vdex's Google client can use one. This is that server, and it does nothing else:
//  - { code, redirect_uri, code_verifier? } turns the one-time code from Google's sign-in into an hour's access and
//    a renewal key (a verifier is required with the page's own address, where Vdex always uses PKCE); { refresh }
//    renews; { revoke } gives the key back to Google (Disconnect, Erase all data);
//    { check: true } only says whether renewals are on. Google's answer goes straight back to the device that asked,
//    and only its access_token, expires_in, scope and refresh_token: nothing is stored here, nothing is logged, and
//    every answer carries Cache-Control: no-store;
//  - the client is always Vdex's own (GOOGLE_CLIENT_ID, or the one the app ships in js/cloud-config.js), never one
//    the request names, and the code's return address must be one Vdex uses: 'postmessage' (Google's sign-in window
//    on the website, in the desktop app's page and in the iPhone app's sign-in window) or the iPhone app's page that
//    signs in the other way (REDIRECTS);
//  - only Vdex's own pages ask: https://vdex.crowmade.app (the website; the Google Play app, which is the website in
//    Chrome; the iPhone app, which shows the website, and its sign-in window) and http://localhost:47831 (the desktop
//    app's page, the only other address its sign-ins are registered at), with CORS answering that one origin exactly.
//    A request with no Origin counts only with Sec-Fetch-Site: same-origin, which a browser sets itself;
//  - the body is read up to 4 KB; 10 seconds in all; each connection (an IPv4 address, or an IPv6 /64) may ask 30
//    times a minute and 1000 times a day, counted in this copy of the Worker's memory only;
//  - without the secret GOOGLE_CLIENT_SECRET (set in the Cloudflare dashboard, never in the repository) every request
//    is answered { error: 'off' }, and the app signs in to Google as it did before, an hour at a time.
import { CLOUD_APPS } from '../js/cloud-config.js';
import { dropRest } from './body.mjs';

const SITE = 'https://vdex.crowmade.app', DESKTOP = 'http://localhost:47831';
export const REDIRECTS = ['postmessage', SITE + '/signin-google.html'];
const TOKEN = 'https://oauth2.googleapis.com/token', REVOKE = 'https://oauth2.googleapis.com/revoke';
const TIMEOUT = 10e3, PER_MINUTE = 30, PER_DAY = 1000;
// Google's own words for a refusal that are passed on; anything else is 'upstream'.
const GOOGLE_ERRORS = new Set(['invalid_grant', 'invalid_request', 'invalid_client', 'unauthorized_client', 'invalid_scope', 'unsupported_grant_type']);

const counts = new Map();
function limited(who) {
  const t = Date.now(), minute = Math.floor(t / 60e3), day = Math.floor(t / 864e5);
  if (counts.size > 5000) counts.clear();
  let c = counts.get(who); if (!c || c.day !== day) { c = { day, n: 0, minute, m: 0 }; counts.set(who, c); }
  if (c.minute !== minute) { c.minute = minute; c.m = 0; }
  if (c.n >= PER_DAY || c.m >= PER_MINUTE) return true;
  c.n++; c.m++; return false;
}
// The page that asks: the site itself, or the desktop app's page (which needs CORS).
const askedBy = request => {
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  if (origin == null) return site === 'same-origin' ? SITE : '';
  if (origin === SITE) return site == null || site === 'same-origin' ? SITE : '';
  return origin === DESKTOP ? DESKTOP : '';
};
const corsFor = from => (from === DESKTOP ? { 'Access-Control-Allow-Origin': DESKTOP, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' } : { Vary: 'Origin' });
const answer = (status, body, from = '') => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...corsFor(from) } });
// A code, a key or a verifier: a short run of the characters Google uses, nothing else.
const fair = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9\-._~/+=%]+$/.test(v);

async function readBody(request) {
  // The body is read only up to 4 KB (a code or a key is far shorter): a flood of megabytes is dropped, never held whole.
  try {
    if (Number(request.headers.get('Content-Length')) > 4096 || !request.body) return null;
    const reader = request.body.getReader(), parts = []; let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > 4096) { await dropRest(reader); return null; }
      parts.push(value);
    }
    const b = new Uint8Array(n); let at = 0; for (const p of parts) { b.set(p, at); at += p.byteLength; }
    const body = JSON.parse(new TextDecoder().decode(b));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

async function google(url, form, signal) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form).toString(), redirect: 'manual', cache: 'no-store', signal });
}

export async function handleGoogleToken(request, env, who) {
  const from = askedBy(request);
  if (request.method === 'OPTIONS') return from === DESKTOP ? new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', ...corsFor(from) } }) : answer(403, { error: 'origin' });
  if (request.method !== 'POST') return answer(405, { error: 'method' }, from);
  if (!from) return answer(403, { error: 'origin' });
  const secret = String(env.GOOGLE_CLIENT_SECRET || ''), client = String(env.GOOGLE_CLIENT_ID || CLOUD_APPS.google || '').trim();
  if (!secret || !client) return answer(200, { error: 'off' }, from);
  if (limited(who)) return answer(429, { error: 'busy' }, from);
  const body = await readBody(request);
  if (!body) return answer(400, { error: 'bad-request' }, from);
  if (body.check === true) return answer(200, { on: true }, from);
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    if ('revoke' in body) {
      if (!fair(body.revoke, 2048)) return answer(400, { error: 'bad-request' }, from);
      const r = await google(REVOKE, { token: body.revoke }, signal);
      try { await r.body?.cancel(); } catch { /* nothing to drop */ }
      // A key Google no longer knows is as good as given back.
      return r.ok || r.status === 400 ? answer(200, { ok: true }, from) : answer(502, { error: 'upstream' }, from);
    }
    let form;
    if ('refresh' in body) {
      if (!fair(body.refresh, 2048)) return answer(400, { error: 'bad-request' }, from);
      form = { grant_type: 'refresh_token', refresh_token: body.refresh, client_id: client, client_secret: secret };
    } else if ('code' in body) {
      if (!fair(body.code, 2048)) return answer(400, { error: 'bad-request' }, from);
      if (!REDIRECTS.includes(body.redirect_uri)) return answer(400, { error: 'redirect' }, from);
      if (body.code_verifier != null && !(typeof body.code_verifier === 'string' && /^[A-Za-z0-9\-._~]{43,128}$/.test(body.code_verifier))) return answer(400, { error: 'bad-request' }, from);
      // Vdex asks for a code on its page's own address only with PKCE: one without a verifier is from a sign-in
      // someone else started (a crafted link to Google's page), whose code only Google's own check would stop.
      if (body.redirect_uri !== 'postmessage' && !body.code_verifier) return answer(400, { error: 'bad-request' }, from);
      form = { grant_type: 'authorization_code', code: body.code, redirect_uri: body.redirect_uri, client_id: client, client_secret: secret };
      if (body.code_verifier) form.code_verifier = body.code_verifier;
    } else return answer(400, { error: 'bad-request' }, from);
    const r = await google(TOKEN, form, signal);
    let j = null; try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok || !j || typeof j.access_token !== 'string') {
      const e = j && typeof j.error === 'string' && GOOGLE_ERRORS.has(j.error) ? j.error : 'upstream';
      return answer(e === 'upstream' ? 502 : 400, { error: e }, from);
    }
    const out = { access_token: j.access_token, expires_in: Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600, scope: typeof j.scope === 'string' ? j.scope : '' };
    if (typeof j.refresh_token === 'string' && j.refresh_token) out.refresh_token = j.refresh_token;
    return answer(200, out, from);
  } catch (e) {
    // Never anything Google or the device sent: only what kind of failure it was.
    return answer(504, { error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'unreachable' }, from);
  }
}
