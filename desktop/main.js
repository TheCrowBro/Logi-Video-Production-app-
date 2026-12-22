// Vdex desktop: the web app in its own window. The app is served from a small local web server at
// http://localhost:47831 so it behaves exactly as it does in Chrome: service worker, saved data, sign-ins.
'use strict';
const { app, BrowserWindow, Menu, dialog, screen, session, shell, ipcMain, net: web } = require('electron');
const crypto = require('crypto');
const { initUpdater } = require('./updater.js');
const { wireLicence } = require('./licence.js');
const { wireCalendars } = require('./ical-fetch.js');
const http = require('http');
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');            // the web app (inside app.asar once packaged)
const DEFAULT_PORT = 47831;                           // part of the address the browser stores data under, so it stays fixed
// Sign-in pages open in the person's own web browser (Dropbox, Google, Microsoft and Apple ask apps not to show them in
// an app window); the answer comes back to this local server and is handed to the Vdex window.
const SIGNIN_HOSTS = new Set(['www.dropbox.com', 'login.microsoftonline.com']);
const GUIDE = 'https://vdex.crowmade.app/';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.ics': 'text/calendar; charset=utf-8',
};

app.setAppUserModelId('app.vdex.desktop'); // Windows attributes notifications to Vdex
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let origin = '';
let busy = null; // set when the usual port was taken and another had to be used
let pendingReturn = null; // a sign-in answer waiting for the window to open
let loopbackShared = false; // set when another program holds the IPv6 side of our address: sign-ins could reach it, so they are refused

/* --------------------------------- sign-ins --------------------------------- */
const signinStates = new Set();   // Dropbox/Microsoft sign-ins this app started and is waiting for
const pagePending = new Map();    // one-time code -> a Google or Apple sign-in page waiting in the web browser
const openOut = url => { global.__vdexLastExternal = url; if (!process.env.VDEX_TEST_NO_BROWSER) shell.openExternal(url).catch(() => {}); };
const fromApp = e => { try { return isOurs(new URL(e.senderFrame.url).origin); } catch { return false; } };
const signinSafe = () => !busy && !loopbackShared; // only at the usual address, held entirely by Vdex
function bringBack() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function note(res, title, text) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><body style="font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;text-align:center"><h1 style="font-size:1.4rem">${esc(title)}</h1><p>${esc(text)}</p></body>`);
}
// The Google and Apple pages run in the web browser at this app's address (which Google and Apple know), sign in with
// the service's own window, and post the answer back here with the one-time code.
// With code (the app's server renews Google's sign-in: js/google-refresh.js), the page asks Google for a one-time code
// instead of an hour's access; the app has the server make it into an hour and a renewal key.
function googlePage(res, nonce, { client, scope, hint, key, code }) {
  const sn = crypto.randomBytes(16).toString('base64');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${sn}' https://accounts.google.com/gsi/client; style-src 'unsafe-inline' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; img-src https: data:` });
  const cfg = JSON.stringify({ client, scope, hint: hint || '', nonce, key, code: !!code }).replace(/</g, '\\u003c');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in to Google for Vdex</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;text-align:center"><h1 style="font-size:1.4rem">Sign in to Google for Vdex</h1>
<p id="t">Click the button, sign in and click Allow. Vdex only uses its own private area of your Google Drive.</p>
<button id="go" style="font:inherit;font-weight:700;padding:12px 22px;border-radius:10px;border:0;background:#1a73e8;color:#fff;cursor:pointer" disabled>Continue with Google</button>
<script nonce="${sn}" src="https://accounts.google.com/gsi/client"></script>
<script nonce="${sn}">
const C = ${cfg}, t = document.getElementById('t'), go = document.getElementById('go');
const send = r => fetch('/__vdex/google?n=' + encodeURIComponent(C.nonce), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vdex-Key': C.key }, body: JSON.stringify(r) })
  .then(x => { go.hidden = true; if (!x.ok) { t.textContent = 'This sign-in has expired, or a newer one took over. Go back to Vdex and tap Connect again. You can close this tab.'; return; } t.textContent = r.error ? 'Sign-in not finished. Go back to Vdex and tap Connect to try again. You can close this tab.' : 'Done. Go back to Vdex; you can close this tab.'; })
  .catch(() => { t.textContent = 'Vdex has closed, or this sign-in has expired. Open Vdex and try again.'; });
const ready = () => { go.disabled = false; go.onclick = () => C.code
  ? google.accounts.oauth2.initCodeClient({ client_id: C.client, scope: C.scope, ux_mode: 'popup', include_granted_scopes: true, ...(C.hint ? { login_hint: C.hint } : {}), callback: r => send(r.code ? { code: r.code, scope: r.scope || C.scope } : { error: r.error || 'failed' }), error_callback: e => send({ error: e.type || 'failed' }) }).requestCode()
  : google.accounts.oauth2.initTokenClient({ client_id: C.client, scope: C.scope, callback: r => send(r), error_callback: e => send({ error: e.type || 'failed' }) }).requestAccessToken(C.hint ? { prompt: '', login_hint: C.hint } : { prompt: '' }); };
window.google && google.accounts ? ready() : addEventListener('load', ready);
</script></body>`);
}
function applePage(res, nonce, { container, apiToken, environment, key }) {
  const sn = crypto.randomBytes(16).toString('base64');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${sn}'; style-src 'unsafe-inline'; connect-src 'self' https://api.apple-cloudkit.com` });
  const cfg = JSON.stringify({ container, apiToken, environment, nonce, key }).replace(/</g, '\\u003c');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in to iCloud for Vdex</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;text-align:center"><h1 style="font-size:1.4rem">Sign in to iCloud for Vdex</h1>
<p id="t">Click the button and sign in with your Apple ID. Tick “Keep me signed in” so Apple asks less often. Vdex only uses its own private space in your iCloud.</p>
<button id="go" style="font:inherit;font-weight:700;padding:12px 22px;border-radius:10px;border:0;background:#000;color:#fff;cursor:pointer">Continue with Apple</button>
<script nonce="${sn}">
const C = ${cfg}, t = document.getElementById('t'), go = document.getElementById('go');
const send = r => fetch('/__vdex/icloud?n=' + encodeURIComponent(C.nonce), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vdex-Key': C.key }, body: JSON.stringify(r) })
  .then(x => { go.hidden = true; if (!x.ok) { t.textContent = 'This sign-in has expired, or a newer one took over. Go back to Vdex and tap Connect again. You can close this tab.'; return; } t.textContent = r.error ? 'Sign-in not finished. Go back to Vdex and tap Connect to try again. You can close this tab.' : 'Done. Go back to Vdex; you can close this tab.'; })
  .catch(() => { t.textContent = 'Vdex has closed, or this sign-in has expired. Open Vdex and try again.'; });
const current = 'https://api.apple-cloudkit.com/database/1/' + encodeURIComponent(C.container) + '/' + (C.environment === 'development' ? 'development' : 'production') + '/public/users/caller?ckAPIToken=' + encodeURIComponent(C.apiToken);
go.onclick = async () => {
  const w = window.open('', 'vdex-icloud', 'width=640,height=700'); // straight from the click, or the browser blocks it
  if (!w) { t.textContent = 'The Apple window was blocked. Allow pop-ups for this page and click again.'; return; }
  let url = ''; try { url = (await (await fetch(current, { credentials: 'omit' })).json()).redirectURL || ''; } catch (e) { /* below */ }
  if (!url) { w.close(); t.textContent = 'iCloud could not be reached. Check the connection and click again.'; return; }
  w.location.href = url;
  let settled = false;
  // Only Apple's own sites, and only from that window (or a frame inside it), with an answer in it.
  const apple = o => { try { const h = new URL(o); return h.protocol === 'https:' && ['apple.com', 'icloud.com', 'apple-cloudkit.com'].some(d => h.hostname === d || h.hostname.endsWith('.' + d)); } catch (x) { return false; } };
  const fromPopup = s => { try { return !!s && (s === w || s.top === w); } catch (x) { return false; } };
  const got = e => { if (settled || !fromPopup(e.source) || !apple(e.origin) || !e.data || typeof e.data !== 'object' || !(e.data.ckWebAuthToken || e.data.ckSession || e.data.errorMessage)) return;
    settled = true; removeEventListener('message', got); try { w.close(); } catch (x) { /* closed */ }
    const tok = e.data.ckWebAuthToken || e.data.ckSession; send(tok ? { ckSession: String(tok) } : { error: 'failed' }); };
  addEventListener('message', got);
  const watch = setInterval(() => { if (!w.closed) return; clearInterval(watch); setTimeout(() => { if (!settled) { removeEventListener('message', got); t.textContent = 'The Apple window was closed before signing in. Click the button to try again.'; } }, 1500); }, 500);
};
</script></body>`);
}
ipcMain.handle('signin:open', (e, url) => {
  if (!fromApp(e) || !signinSafe()) return false;
  let u; try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || !SIGNIN_HOSTS.has(u.hostname)) return false;
  const state = u.searchParams.get('state'); if (state) { signinStates.add(state); setTimeout(() => signinStates.delete(state), 30 * 60e3); }
  openOut(u.href); return true;
});
ipcMain.handle('signin:google', (e, opts = {}) => new Promise(resolve => {
  if (!fromApp(e)) return resolve({ error: 'refused' });
  if (!signinSafe()) return resolve({ error: 'address_taken' });
  waitForPage('google', { client: String(opts.client || ''), scope: String(opts.scope || ''), hint: String(opts.hint || ''), code: opts.code === true }, resolve);
}));
ipcMain.handle('signin:icloud', (e, opts = {}) => new Promise(resolve => {
  if (!fromApp(e)) return resolve({ error: 'refused' });
  if (!signinSafe()) return resolve({ error: 'address_taken' });
  const container = String(opts.container || ''), apiToken = String(opts.apiToken || ''), environment = opts.environment === 'development' ? 'development' : '';
  if (!/^iCloud\.[A-Za-z0-9.-]+$/.test(container) || !/^[A-Za-z0-9]+$/.test(apiToken)) return resolve({ error: 'refused' });
  waitForPage('icloud', { container, apiToken, environment }, resolve);
}));
// One sign-in page at a time: Connect tapped again replaces the one still waiting. It expires after five minutes.
function waitForPage(kind, opts, resolve) {
  for (const p of [...pagePending.values()]) p.resolve({ error: 'replaced' });
  const nonce = crypto.randomBytes(24).toString('base64url');
  const timer = setTimeout(() => { pagePending.delete(nonce); resolve({ error: 'timed_out' }); }, 5 * 60e3);
  pagePending.set(nonce, { kind, opts, resolve: r => { clearTimeout(timer); pagePending.delete(nonce); resolve(r); } });
  openOut(`${origin}/__vdex/${kind}?n=${encodeURIComponent(nonce)}`);
}

// Signing in to a team with one's company (js/org/company.js). The company's own page opens in the web browser, at an
// address only its admin and Vdex's server know, so there is no list to hold it to: it must be https, and must send its
// answer to Vdex's server and nowhere else. The server sends the browser on to this app's local address with ?sso=… and
// n, a short hash of the sign-in's state, so only the one this app is waiting for is taken, once. The page gets the
// answer as the promise's result; the window goes nowhere, and Vdex is never opened in the web browser by it. One at a
// time, for as long as the server gives the sign-in; a page that is reloaded or closed waits for nothing any more.
const SSO_WAIT = 10 * 60e3, SSO_BACK = 'https://vdex.crowmade.app/org/sso/callback/';
let ssoWaiting = null; // { n, done(result) }
ipcMain.handle('sso:open', (e, url) => new Promise(resolve => {
  if (!ORG_ON || !fromApp(e)) return resolve({ error: 'refused' });
  if (!signinSafe()) return resolve({ error: 'address_taken' });
  let u; try { u = new URL(url); } catch { return resolve({ error: 'refused' }); }
  const state = u.searchParams.get('state');
  if (u.protocol !== 'https:' || u.username || u.password || !state || !String(u.searchParams.get('redirect_uri')).startsWith(SSO_BACK)) return resolve({ error: 'refused' });
  if (ssoWaiting) ssoWaiting.done({ error: 'replaced' });
  const page = e.sender, gone = () => w.done({ error: 'cancelled' }), w = { n: crypto.createHash('sha256').update(state).digest('base64url').slice(0, 22), done: r => { clearTimeout(timer); page.removeListener('did-navigate', gone); page.removeListener('destroyed', gone); if (ssoWaiting === w) ssoWaiting = null; resolve(r); } };
  const timer = setTimeout(() => w.done({ error: 'timed_out' }), SSO_WAIT);
  page.on('did-navigate', gone); page.on('destroyed', gone);
  ssoWaiting = w; openOut(u.href);
}));
ipcMain.handle('sso:cancel', e => { if (fromApp(e) && ssoWaiting) ssoWaiting.done({ error: 'cancelled' }); });

/* ------------------------- Vdex for Organisations: the way to its server ------------------------- */
// A team's data is on Vdex's own server. The page reaches it at its own address, /org/…, exactly as it does on the
// website, so the page's security policy allows the requests and the server needs no rules for other origins: this
// local server passes them on to vdex.crowmade.app and hands the answers back. It answers every program and every
// web page on this computer, though, so it passes on only what the app's own page sends, and nothing else:
//  - only while organisations are switched on in this copy of the app (ORG_ON below);
//  - only an address under /org/, as the address reads once its dots are resolved: no other address of the site, and
//    no other site, can be reached through here;
//  - only with this app's own Host (a site whose name was pointed at this computer sends its own name), and from this
//    app's own page: its Origin where the browser sends one, and otherwise Sec-Fetch-Site: same-origin, which a browser
//    sets itself and no page can.
// Anything else gets the answer it got before there was a way through. A request goes out with Electron's net.fetch,
// as the licence's do, so the system's proxy settings hold; it carries the sign-in token, the content type and the
// body, no cookie and no header of this app's own but the computer's install tag on a sign-in (installTag() below), and a redirect is never followed. Nothing is kept. The live
// connection (a WebSocket) is passed on with Node's own TLS, which knows no system proxy: behind one there is no
// socket, and the page asks at intervals instead.
// Organisations are off in every installer until desktop/org.json says { "on": true } (the release that brings them);
// VDEX_ORG=1 switches them on for a start of the owner's own. The page learns it as vdexDesktop.org (preload.js).
const ORG_ON = process.env.VDEX_ORG === '1' || (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'org.json'), 'utf8')).on === true; } catch { return false; } })();
const TEST_SITE = !app.isPackaged && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(process.env.VDEX_LICENCE_SITE || '') ? process.env.VDEX_LICENCE_SITE : ''; // tests only
const ORG_SITE = TEST_SITE || 'https://vdex.crowmade.app';
const ORG_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE']);
const ORG_MAX = 16 * 1024 * 1024; // twice the largest request the server takes
function orgAllowed(req, u) {
  if (!ORG_ON || !origin || !(u.pathname === '/org' || u.pathname.startsWith('/org/'))) return false;
  if (req.headers.host !== new URL(origin).host) return false;
  const from = req.headers.origin, site = req.headers['sec-fetch-site'];
  return from != null ? from === origin && (site == null || site === 'same-origin') : site === 'same-origin';
}
// When it signs in to a team, the app names this computer by the short tag the licence server shows for it on a
// licence code's list (12 characters of a hash of the random ID this install made, desktop/licence.js; never the ID
// itself): the weekly licence check (cloudflare/org/check.mjs) can then keep a banned member's computer from signing
// in to any team. Nothing else is added to any request.
function installTag() {
  try { const id = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'licence.json'), 'utf8')).install; return typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id) ? crypto.createHash('sha256').update('vdex-seat|' + id).digest('base64url').slice(0, 12) : ''; } catch { return ''; }
}
function orgPass(req, res, u) {
  if (!ORG_METHODS.has(req.method)) { res.writeHead(405); return res.end(); }
  const parts = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > ORG_MAX) { res.writeHead(413, { Connection: 'close' }); res.end(); req.destroy(); } else parts.push(c); });
  req.on('error', () => {});
  req.on('end', async () => {
    if (size > ORG_MAX) return;
    const headers = {}; for (const k of ['authorization', 'content-type', 'accept', 'x-org-head', 'x-org-reads']) if (req.headers[k]) headers[k] = req.headers[k]; // x-org-head: how far this device has read the team's membership log; x-org-reads: what its Vdex reads (the device lock rule, B5d)
    if (req.method === 'POST' && (u.pathname === '/org/auth/verify' || u.pathname === '/org/sso/finish')) { const it = installTag(); if (it) headers['x-vdex-install'] = it; } // the one header of the app's own (below)
    try {
      const r = await web.fetch(ORG_SITE + u.pathname + u.search, { method: req.method, headers, body: req.method === 'GET' ? undefined : Buffer.concat(parts), cache: 'no-store', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(120e3) });
      if (!(r.status >= 200 && r.status < 600) || (r.status >= 300 && r.status < 400)) throw new Error('not an answer to pass on'); // a redirect: the server sends the page none
      const body = Buffer.from(await r.arrayBuffer()), out = { 'X-Content-Type-Options': 'nosniff' };
      for (const [k, name] of [['content-type', 'Content-Type'], ['cache-control', 'Cache-Control'], ['retry-after', 'Retry-After']]) { const v = r.headers.get(k); if (v) out[name] = v; }
      res.writeHead(r.status, out); res.end(body);
    } catch { res.destroy(); } // the server could not be reached: the page's request fails, as it does in a browser with no connection
  });
}
// The live connection: the same checks, then the two ends are joined. A browser always names the page a socket is
// opened from (Origin), so that is asked for here; the server is told the site's own, as the website's page would.
function orgUpgrade(req, socket, head) {
  const no = () => { try { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch { /* gone already */ } };
  let u; try { u = new URL(req.url, 'http://localhost'); } catch { return no(); }
  if (!orgAllowed(req, u) || req.method !== 'GET' || req.headers.origin !== origin || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') return no();
  const to = new URL(ORG_SITE), secure = to.protocol === 'https:', port = Number(to.port) || (secure ? 443 : 80);
  const lines = [`GET ${u.pathname}${u.search} HTTP/1.1`, `Host: ${to.host}`, `Origin: ${to.origin}`, 'Connection: Upgrade', 'Upgrade: websocket'];
  for (const k of ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) if (req.headers[k]) lines.push(`${k}: ${req.headers[k]}`);
  const up = secure ? tls.connect({ host: to.hostname, port, servername: to.hostname, ALPNProtocols: ['http/1.1'] }) : net.connect({ host: to.hostname, port });
  const end = () => { socket.destroy(); up.destroy(); };
  up.on('error', end); socket.on('error', end); up.on('close', end); socket.on('close', end);
  up.once(secure ? 'secureConnect' : 'connect', () => { up.write(lines.join('\r\n') + '\r\n\r\n'); if (head && head.length) up.write(head); socket.pipe(up); up.pipe(socket); });
}

/* ------------------------------- local server ------------------------------- */
function handler(req, res) {
  let u; try { u = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
  if (orgAllowed(req, u)) return orgPass(req, res, u); // a team's server, for the app's own page (above)
  // Google and Apple: the sign-in page, and its answer.
  const kind = u.pathname === '/__vdex/google' ? 'google' : u.pathname === '/__vdex/icloud' ? 'icloud' : '';
  if (kind) {
    const p = pagePending.get(u.searchParams.get('n') || '');
    if (!p || p.kind !== kind) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('This sign-in has expired. Open Vdex and try again.'); }
    if (req.method === 'GET') { // served once; the answer must carry the key that only this page was given
      if (p.key) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('This sign-in page was already opened. Go back to Vdex and try again.'); }
      p.key = crypto.randomBytes(24).toString('base64url');
      return (kind === 'google' ? googlePage : applePage)(res, u.searchParams.get('n'), { ...p.opts, key: p.key });
    }
    if (req.method === 'POST') {
      if (req.headers.origin !== origin || !/^application\/json/.test(req.headers['content-type'] || '') || !p.key || req.headers['x-vdex-key'] !== p.key) { res.writeHead(403); return res.end(); }
      let body = ''; req.setEncoding('utf8');
      req.on('data', c => { body += c; if (body.length > 65536) req.destroy(); });
      req.on('end', () => { let r; try { r = JSON.parse(body); } catch { r = { error: 'unreadable' }; } p.resolve(r && typeof r === 'object' ? r : { error: 'unreadable' }); res.writeHead(204); res.end(); bringBack(); });
      return;
    }
  }
  // A team's company sign-in coming back in the web browser: its answer goes to the page that waits for it, and the tab can close.
  if (ORG_ON && req.method === 'GET' && u.pathname === '/' && u.searchParams.has('sso') && u.searchParams.has('n')) {
    const got = u.searchParams.get('sso'), w = ssoWaiting;
    if (!w || u.searchParams.get('n') !== w.n || !/^[A-Za-z0-9._-]{1,4096}$/.test(got)) return note(res, 'This sign-in has expired', 'Go back to Vdex and choose Sign in with your company again. You can close this tab.');
    w.done({ sso: got }); bringBack();
    return note(res, 'Almost done', 'Go back to Vdex: it is finishing your sign-in. You can close this tab.');
  }
  // Dropbox and Microsoft: the sign-in coming back in the web browser. Hand it to the Vdex window; the tab can close.
  const state = u.searchParams.get('state') || '';
  if (req.method === 'GET' && u.pathname === '/' && signinStates.has(state) && (u.searchParams.has('code') || u.searchParams.has('error'))) {
    signinStates.delete(state);
    const back = new URL(origin + '/'); u.searchParams.forEach((v, k) => back.searchParams.set(k, v));
    if (win) { win.loadURL(back.href); bringBack(); } else { pendingReturn = back.href; createWindow(); } // a Mac keeps running with no window
    if (u.searchParams.has('error')) return note(res, 'Sign-in not finished', 'Nothing was connected. Go back to Vdex to see why, and tap Connect to try again. You can close this tab.');
    return note(res, 'Almost done', 'Go back to Vdex: it is finishing your sign-in. You can close this tab.');
  }
  if (req.method === 'GET' && u.pathname === '/' && /^vdex(ms)?-/.test(state) && (u.searchParams.has('code') || u.searchParams.has('error'))) {
    // Not one this app is waiting for (already used, too old, or from before a restart): never boot the app in the web browser.
    const fromWindow = win && (req.headers['user-agent'] || '').includes('Electron/');
    if (!fromWindow) return note(res, 'This sign-in has expired', 'Go back to Vdex and tap Connect again. You can close this tab.');
  }
  // The offline worker is for the website only; one installed here by a web browser would answer the sign-in pages.
  if (u.pathname === '/sw.js') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not used in the desktop app'); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let pathname;
  try { pathname = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end(); }
  if (pathname.includes('\0')) { res.writeHead(400); return res.end(); } // no file has such a name, and opening one throws
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  let file = path.normalize(path.join(ROOT, pathname));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  if (!path.extname(file)) file = path.join(ROOT, 'index.html'); // the sign-in return address and share links land on the app shell
  // Any page in the person's web browser can ask this server for any address: no request may throw in the main
  // process (Electron would show its error box), so a path that cannot even be opened is simply not found.
  let stream;
  try { stream = fs.createReadStream(file); } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  stream.on('open', () => {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') { stream.destroy(); res.end(); } else stream.pipe(res);
  });
  stream.on('error', () => { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); });
}

const listen = (port, host) => new Promise((resolve, reject) => {
  const s = http.createServer(handler);
  s.on('upgrade', orgUpgrade);
  s.on('error', reject);
  s.listen(port, host, () => resolve(s));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function startServer() {
  // Saved data belongs to the address, so wait a little for the usual port before falling back to another.
  for (let attempt = 0; attempt < 8; attempt++) {
    try { await listen(DEFAULT_PORT, '127.0.0.1'); return DEFAULT_PORT; } catch (e) { if (e.code !== 'EADDRINUSE') throw e; await sleep(250 * (attempt + 1)); }
  }
  for (let port = DEFAULT_PORT + 1; port < DEFAULT_PORT + 20; port++) {
    try { await listen(port, '127.0.0.1'); busy = port; return port; } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
  }
  throw new Error('No free local port for Vdex');
}

/* ----------------------------------- window ---------------------------------- */
const stateFile = () => path.join(app.getPath('userData'), 'desktop-state.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; } };
const writeState = patch => { try { fs.writeFileSync(stateFile(), JSON.stringify({ ...readState(), ...patch })); } catch { /* ignore */ } };

const external = url => { try { const u = new URL(url); if (['http:', 'https:', 'mailto:', 'tel:', 'sms:'].includes(u.protocol)) shell.openExternal(url); } catch { /* not a link */ } };
const isOurs = url => url === origin || url.startsWith(origin + '/');

// Pop-ups: the print window stays inside the app; everything else, sign-in pages included, goes to the web browser.
// The teleprompter's window (prompter.html) goes full screen on a second display when there is one.
function prompterWindow(contents) {
  const here = screen.getDisplayMatching(BrowserWindow.fromWebContents(contents)?.getBounds() || screen.getPrimaryDisplay().bounds);
  const other = screen.getAllDisplays().find(d => d.id !== here.id);
  const b = (other || here).workArea;
  return { x: b.x, y: b.y, width: other ? b.width : Math.min(1024, b.width), height: other ? b.height : Math.min(640, b.height), fullscreen: !!other, autoHideMenuBar: true, backgroundColor: '#000000' };
}
function policeWindowOpen(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url) && new URL(url).pathname === '/prompter.html') return { action: 'allow', overrideBrowserWindowOptions: prompterWindow(contents) };
    if (!url || url === 'about:blank' || isOurs(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 560, height: 720, autoHideMenuBar: true, backgroundColor: '#ffffff' } };
    external(url);
    return { action: 'deny' };
  });
  // A window of Vdex's own pages (the privacy policy, the terms, the print window) has no address bar and no Back: a
  // link in it to another website opens in the web browser, as in the main window, and the window stays on its page.
  contents.on('did-create-window', child => { policeWindowOpen(child.webContents); child.webContents.on('will-navigate', (e, url) => { if (isOurs(url)) return; e.preventDefault(); external(url); }); });
}

function createWindow() {
  const saved = readState().bounds;
  const fits = saved && screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return saved.x >= a.x - 20 && saved.y >= a.y - 20 && saved.x + saved.width <= a.x + a.width + 20 && saved.y + saved.height <= a.y + a.height + 20;
  });
  win = new BrowserWindow({
    ...(fits ? saved : { width: 1240, height: 860 }),
    minWidth: 360, minHeight: 600,
    title: 'Vdex', backgroundColor: '#14110f', autoHideMenuBar: true, show: false,
    icon: path.join(ROOT, 'icons', 'icon-512.png'),
    // (the page is sandboxed, so its preload script can read no file: whether organisations are on is handed over as an argument)
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, additionalArguments: ORG_ON ? ['--vdex-org'] : [] },
  });
  if (readState().maximized) win.maximize();
  win.once('ready-to-show', () => {
    win.show();
    if (busy) dialog.showMessageBox(win, {
      type: 'warning', title: 'Vdex',
      message: `Another program is using the address Vdex normally runs at on this computer (localhost:${DEFAULT_PORT}).`,
      detail: `Vdex has opened at localhost:${busy} for now, so it may look empty: your saved data stays with the usual address and comes back once that other program closes and you reopen Vdex.`,
    });
  });
  win.on('close', () => { writeState({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }); });
  win.on('closed', () => { win = null; });
  policeWindowOpen(win.webContents);
  // Links the page navigates to itself (maps, tel:, mailto:) open outside.
  win.webContents.on('will-navigate', (e, url) => { if (isOurs(url)) return; e.preventDefault(); external(url); });
  win.loadURL(pendingReturn || origin + '/'); pendingReturn = null;
}

function setPermissions() {
  const ours = contents => { try { return isOurs(contents.getURL()); } catch { return false; } };
  const ses = session.defaultSession;
  // The app may use the camera, microphone, location, notifications and so on; other pages (sign-in pop-ups) may not.
  ses.setPermissionRequestHandler((contents, permission, callback) => callback(ours(contents)));
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => (requestingOrigin && isOurs(requestingOrigin.replace(/\/$/, ''))) || (contents ? ours(contents) : false));
}

function setMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Go to Vdex', accelerator: 'CmdOrCtrl+Shift+H', click: () => { if (win) win.loadURL(origin + '/'); } },
      { type: 'separator' },
      { role: mac ? 'close' : 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Vdex website', click: () => shell.openExternal(GUIDE) }] },
  ]));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win && origin) createWindow(); });

app.whenReady().then(async () => {
  try {
    const port = await startServer();
    listen(port, '::1').catch(e => { if (e.code === 'EADDRINUSE') loopbackShared = true; }); // IPv6 loopback as well, where the system has it; taken by someone else means no sign-ins
    origin = `http://localhost:${port}`;
  } catch (e) {
    dialog.showErrorBox('Vdex could not start', String(e && e.message || e));
    return app.quit();
  }
  setPermissions();
  setMenu();
  // The licence (desktop/licence.js). An earlier version of Vdex ran here if it left desktop-state.json (written only
  // by Vdex, when its window closes) without the licence's copy of the trial start in it, which versions with a
  // licence always add; that is read before this run opens a window, and those installs keep Vdex free. (Chromium's
  // own storage folders are no sign: they can exist before any page has run.)
  const dir = app.getPath('userData');
  wireLicence({
    ipcMain, fromApp, shell, dir, getWindow: () => win,
    hasPriorData: () => fs.existsSync(stateFile()) && !readState().licence,
    mirror: { get: () => readState().licence || null, set: v => writeState({ licence: v }) },
    site: TEST_SITE, // tests only
  });
  wireCalendars({ ipcMain, fromApp, fetch: (url, init) => web.fetch(url, init) }); // outside calendars, fetched here (desktop/ical-fetch.js)
  createWindow();
  initUpdater(() => win);
});
