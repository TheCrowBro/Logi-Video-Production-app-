// Google Drive stays signed in (Vdex 1.7.9). The server side: /google/token (cloudflare/google-token.mjs) bundled with
// the Worker as Wrangler does and run in Cloudflare's own runtime (workerd, through Miniflare), with Google's token and
// revoke addresses faked: off without the client secret, Vdex's own pages only (CORS for the desktop app's page alone),
// the client always its own, the code's return address from a short list, only the four fields of Google's answer
// passed on and never the secret, a body cap, a rate limit, revoking. The app side, with Google's sign-in script and
// the server stood in for: the first Connect gets a code and keeps the renewal key; when the hour is up a Drive call
// renews with no window, one renewal at a time; a key Google no longer honours is dropped and a sign-in asked for;
// Disconnect and Erase all data give the key back; the key is in no backup, report or cloud copy and goes nowhere but
// the server; the server off, or a developer's own client, signs in as before; the iPhone app's page and sign-in
// window ask for a code, with PKCE on the other way. Needs `npm ci --prefix cloudflare` for the Worker part.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { acceptTerms, menuClick } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');
const NM = path.join(REPO, 'cloudflare/node_modules');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SITE = 'https://vdex.crowmade.app', DESKTOP = 'http://localhost:47831';
const DRIVE_APP = 'https://www.googleapis.com/auth/drive.appdata', DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file', CAL = 'https://www.googleapis.com/auth/calendar.app.created';
const IDS = { dropbox: '', google: '123-test.apps.googleusercontent.com', microsoft: '', icloud: { container: '', apiToken: '' } };
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function workerPart() {
  if (!fs.existsSync(path.join(NM, 'miniflare'))) { console.log('FAIL the Worker part needs Wrangler\'s runtime — run: npm ci --prefix cloudflare'); return; }
  const esbuild = require(path.join(NM, 'esbuild'));
  const { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  const out = await esbuild.build({ entryPoints: [path.join(ROOT, 'cloudflare/worker.mjs')], bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent' });
  const script = out.outputFiles[0].text;
  const CLIENT = /google: '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'js/cloud-config.js'), 'utf8'))[1];
  const SECRET = 'GOCSPX-test-' + crypto.randomBytes(9).toString('hex');
  const calls = []; let googleSays = null, down = false;
  const outbound = async request => {
    const u = new URL(request.url), body = request.method === 'POST' ? await request.text() : '';
    calls.push({ url: u.origin + u.pathname, method: request.method, form: Object.fromEntries(new URLSearchParams(body)), headers: Object.fromEntries(request.headers) });
    if (down) throw new Error('no route to Google');
    if (u.href === 'https://oauth2.googleapis.com/revoke') return new Response('{}', { status: 200 });
    if (u.href !== 'https://oauth2.googleapis.com/token') return new Response('unexpected', { status: 599 });
    if (googleSays) return googleSays();
    const f = Object.fromEntries(new URLSearchParams(body));
    if (f.grant_type === 'refresh_token' && f.refresh_token === 'rt-gone') return Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 });
    return Response.json({ access_token: 'ya29.fresh', expires_in: 3599, scope: DRIVE_APP + ' ' + DRIVE_FILE, token_type: 'Bearer', id_token: 'eyJ.id.token', ...(f.grant_type === 'authorization_code' ? { refresh_token: '1//rt-new' } : {}), client_secret_echo: f.client_secret });
  };
  const opts = bindings => convertV4MiniflareOptions({ modules: true, script, compatibilityDate: '2026-10-01', kvNamespaces: ['LICENCES'], bindings, outboundService: outbound, serviceBindings: { ASSETS: req => new Response('static file ' + new URL(req.url).pathname) } });
  let ipN = 0; const nextIp = () => `198.51.100.${++ipN}`;
  const post = (mf, body, { origin = SITE, site = 'same-origin', ip = nextIp(), raw = null, method = 'POST', extra = {} } = {}) => mf.dispatchFetch(SITE + '/google/token', { method, headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(origin ? { Origin: origin } : {}), ...(site ? { 'Sec-Fetch-Site': site } : {}), ...extra }, body: method === 'POST' || method === 'PUT' ? (raw != null ? raw : JSON.stringify(body)) : undefined });
  // A request that fails on the way (the connection cut, Miniflare gone) comes back as status 0 with the reason, so the
  // check it belongs to fails and says why, and the spec carries on.
  const read = async rp => {
    let r, text;
    try { r = await rp; text = await r.text(); } catch (e) { return { status: 0, text: 'the request failed: ' + (e && e.message) + (e && e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : ''), j: {}, cc: '', acao: null }; }
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, j, cc: r.headers.get('cache-control') || '', acao: r.headers.get('access-control-allow-origin') };
  };
  let off, mf, mf2;
  try {
    /* ------------------------------ off without the secret ------------------------------ */
    off = new Miniflare(opts({}));
    const o1 = await read(post(off, { check: true })), o2 = await read(post(off, { code: 'c', redirect_uri: 'postmessage' }));
    ok('without GOOGLE_CLIENT_SECRET the route answers { error: "off" } to any request and asks Google nothing', o1.status === 200 && o1.j && o1.j.error === 'off' && o2.j && o2.j.error === 'off' && calls.length === 0 && /no-store/.test(o1.cc), JSON.stringify([o1, o2]));
    ok('…and the rest of the site is the static files as before', (await (await off.dispatchFetch(SITE + '/index.html')).text()) === 'static file /index.html');

    mf = new Miniflare(opts({ GOOGLE_CLIENT_SECRET: SECRET }));
    /* ------------------------------------ who may ask ------------------------------------ */
    const chk = await read(post(mf, { check: true }));
    ok('with the secret set, Vdex\'s own page is told renewals are on', chk.status === 200 && chk.j && chk.j.on === true && /no-store/.test(chk.cc) && !chk.acao, JSON.stringify(chk));
    const evil = await read(post(mf, { check: true }, { origin: 'https://evil.example', site: 'cross-site' }));
    const lookalike = await read(post(mf, { check: true }, { origin: 'https://vdex.crowmade.app.evil.example', site: 'cross-site' }));
    const otherPort = await read(post(mf, { check: true }, { origin: 'http://localhost:47832', site: 'cross-site' }));
    const crossSite = await read(post(mf, { check: true }, { origin: SITE, site: 'cross-site' }));
    const bare = await read(post(mf, { check: true }, { origin: null, site: null }));
    const bareSame = await read(post(mf, { check: true }, { origin: null, site: 'same-origin' }));
    ok('another site, a look-alike name, the desktop app\'s address on another port, a cross-site request and one naming no page are refused', [evil, lookalike, otherPort, crossSite, bare].every(r => r.status === 403 && r.j.error === 'origin' && !r.acao) && bareSame.status === 200 && bareSame.j.on === true, JSON.stringify([evil, lookalike, otherPort, crossSite, bare, bareSame].map(r => r.status)));
    const desk = await read(post(mf, { check: true }, { origin: DESKTOP, site: 'cross-site' }));
    const pre = await mf.dispatchFetch(SITE + '/google/token', { method: 'OPTIONS', headers: { Origin: DESKTOP, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    const preEvil = await mf.dispatchFetch(SITE + '/google/token', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    ok('the desktop app\'s page (http://localhost:47831) is answered, with CORS for that origin alone, its preflight too', desk.status === 200 && desk.j.on === true && desk.acao === DESKTOP && pre.status === 204 && pre.headers.get('access-control-allow-origin') === DESKTOP && /POST/.test(pre.headers.get('access-control-allow-methods') || '') && /content-type/i.test(pre.headers.get('access-control-allow-headers') || '') && preEvil.status === 403 && !preEvil.headers.get('access-control-allow-origin'), JSON.stringify([desk, pre.status, preEvil.status]));
    const get = await read(mf.dispatchFetch(SITE + '/google/token', { headers: { Origin: SITE } }));
    ok('only POST', get.status === 405 && get.j.error === 'method', JSON.stringify(get));

    /* ------------------------------------ the code ------------------------------------ */
    calls.length = 0;
    const ex = await read(post(mf, { code: '4/0Ab-code_1', redirect_uri: 'postmessage', client_id: 'someone-else.apps.googleusercontent.com', client_secret: 'theirs' }));
    const sent = calls[0] || { form: {} };
    ok('a code from Google\'s window is exchanged with Vdex\'s own client and secret, whatever client the request names', ex.status === 200 && calls.length === 1 && sent.url === 'https://oauth2.googleapis.com/token' && sent.form.grant_type === 'authorization_code' && sent.form.code === '4/0Ab-code_1' && sent.form.redirect_uri === 'postmessage' && sent.form.client_id === CLIENT && sent.form.client_secret === SECRET && !('code_verifier' in sent.form), JSON.stringify({ ...sent.form, client_secret: sent.form.client_secret === SECRET ? '(the secret)' : sent.form.client_secret }));
    ok('…and only access_token, expires_in, scope and refresh_token come back: no id_token, nothing else of Google\'s, never the secret', ex.j && JSON.stringify(Object.keys(ex.j).sort()) === JSON.stringify(['access_token', 'expires_in', 'refresh_token', 'scope']) && ex.j.refresh_token === '1//rt-new' && ex.j.access_token === 'ya29.fresh' && !ex.text.includes(SECRET) && /no-store/.test(ex.cc), ex.text.replace(SECRET, '(the secret)'));
    calls.length = 0;
    const page = await read(post(mf, { code: '4/page', redirect_uri: SITE + '/signin-google.html', code_verifier: 'v'.repeat(43) + '-._~' }));
    ok('the iPhone page\'s other way: its own address and the PKCE verifier are passed on', page.status === 200 && calls[0] && calls[0].form.redirect_uri === SITE + '/signin-google.html' && calls[0].form.code_verifier === 'v'.repeat(43) + '-._~', JSON.stringify(calls[0] && calls[0].form.redirect_uri));
    calls.length = 0;
    const badRedirects = await Promise.all(['https://evil.example/cb', SITE + '/signin-google.html?x=1', 'http://vdex.crowmade.app/signin-google.html', SITE + '/', '', null, 'POSTMESSAGE'].map(r => read(post(mf, { code: '4/x', redirect_uri: r }))));
    const badVerifier = await read(post(mf, { code: '4/x', redirect_uri: 'postmessage', code_verifier: 'short' }));
    const badCode = await read(post(mf, { code: 'a b&c', redirect_uri: 'postmessage' }));
    // Vdex asks for a code on the page's own address only with PKCE (js/google-refresh.js signIn), so a code for that
    // address without a verifier comes from a sign-in someone else started (a crafted link to Google's page): refused.
    const noVerifier = await read(post(mf, { code: '4/x', redirect_uri: SITE + '/signin-google.html' }));
    ok('a code for the iPhone page\'s address without the PKCE verifier is refused before Google is asked', noVerifier.status === 400 && noVerifier.j.error === 'bad-request' && calls.length === 0, noVerifier.text);
    ok('any other return address, a malformed verifier or code is refused before Google is asked',badRedirects.every(r => r.status === 400 && r.j.error === 'redirect') && badVerifier.status === 400 && badCode.status === 400 && calls.length === 0, JSON.stringify(badRedirects.map(r => r.j && r.j.error)));

    /* ------------------------------ renewing and giving back ------------------------------ */
    calls.length = 0;
    const rn = await read(post(mf, { refresh: '1//rt-new' }));
    ok('a renewal key gets a new hour: refresh_token grant, Vdex\'s client, only the four fields back', rn.status === 200 && rn.j.access_token === 'ya29.fresh' && !('refresh_token' in rn.j) && !('id_token' in rn.j) && calls[0] && calls[0].form.grant_type === 'refresh_token' && calls[0].form.refresh_token === '1//rt-new' && calls[0].form.client_id === CLIENT && !rn.text.includes(SECRET), rn.text);
    const gone = await read(post(mf, { refresh: 'rt-gone' }));
    ok('a key Google no longer honours is said in Google\'s word, invalid_grant, with nothing else of its answer', gone.status === 400 && JSON.stringify(gone.j) === '{"error":"invalid_grant"}', gone.text);
    calls.length = 0;
    const rv = await read(post(mf, { revoke: '1//rt-new' }));
    ok('revoking passes the key to Google\'s revoke address and nothing else', rv.status === 200 && rv.j.ok === true && calls.length === 1 && calls[0].url === 'https://oauth2.googleapis.com/revoke' && JSON.stringify(calls[0].form) === '{"token":"1//rt-new"}', JSON.stringify(calls));
    googleSays = () => new Response('<html>Server Error with ' + SECRET + '</html>', { status: 500 });
    const up = await read(post(mf, { refresh: '1//rt-new' }));
    googleSays = () => Response.json({ error: 'invalid_client', error_description: 'The OAuth client was not found.', secret: SECRET }, { status: 401 });
    const ic = await read(post(mf, { refresh: '1//rt-new' }));
    googleSays = null; down = true;
    const unreach = await read(post(mf, { refresh: '1//rt-new' }));
    down = false;
    ok('Google failing is a short word (upstream, invalid_client; unreachable, which Miniflare\'s stand-in for Google reports as a 500 and so as upstream), never Google\'s own text or the secret', up.status === 502 && up.j.error === 'upstream' && ic.j.error === 'invalid_client' && ((unreach.status === 504 && unreach.j.error === 'unreachable') || (unreach.status === 502 && unreach.j.error === 'upstream')) && ![up, ic, unreach].some(r => r.text.includes(SECRET) || /Server Error|not found/.test(r.text)), JSON.stringify([up.j, ic.j, unreach.j]));
    calls.length = 0;
    const big = await read(post(mf, null, { raw: JSON.stringify({ refresh: 'x'.repeat(5000) }) }));
    const bigNoLength = await read(mf.dispatchFetch(SITE + '/google/token', { method: 'POST', headers: { Origin: SITE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': nextIp() }, body: new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new TextEncoder().encode('{"refresh":"' + 'y'.repeat(1500))); c.close(); } }), duplex: 'half' }));
    const junk = await read(post(mf, null, { raw: 'not json' })), arr = await read(post(mf, [1, 2])), none = await read(post(mf, { hello: 1 }));
    ok('a body over 4 KB, with or without its length said, and one that is not a request are refused, and Google is not asked', big.status === 400 && bigNoLength.status === 400 && junk.status === 400 && arr.status === 400 && none.status === 400 && calls.length === 0, JSON.stringify([big.status, bigNoLength.status, junk.status, arr.status, none.status, calls.length]));

    /* ------------------------------------ the rate limit ------------------------------------ */
    const ip = '203.0.113.9', statuses = [];
    for (let i = 0; i < 31; i++) statuses.push((await read(post(mf, { check: true }, { ip }))).status);
    const other = await read(post(mf, { check: true }, { ip: '203.0.113.10' }));
    const v6a = '2001:db8:1:2::1', v6b = '2001:db8:1:2:ffff::7';
    for (let i = 0; i < 30; i++) await read(post(mf, { check: true }, { ip: v6a }));
    const sameBlock = await read(post(mf, { check: true }, { ip: v6b }));
    ok('each connection may ask 30 times a minute (an IPv6 /64 counts as one); the next gets 429, others carry on', statuses.slice(0, 30).every(s => s === 200) && statuses[30] === 429 && other.status === 200 && sameBlock.status === 429, JSON.stringify(statuses.slice(28)) + ' ' + sameBlock.status);

    /* ------------------------------- the client id, set by the owner ------------------------------- */
    mf2 = new Miniflare(opts({ GOOGLE_CLIENT_SECRET: SECRET, GOOGLE_CLIENT_ID: 'owner-set.apps.googleusercontent.com' }));
    calls.length = 0;
    await post(mf2, { refresh: '1//rt-new' });
    ok('GOOGLE_CLIENT_ID, when set, is the client used', calls[0] && calls[0].form.client_id === 'owner-set.apps.googleusercontent.com');

    /* ------------------------------------ nothing logged ------------------------------------ */
    const src = fs.readFileSync(path.join(ROOT, 'cloudflare/google-token.mjs'), 'utf8');
    ok('the route logs nothing and stores nothing (no console, no KV, no cache)', !/console\.|env\.LICENCES|caches\.|\.put\(/.test(src));
    const wr = JSON.parse(fs.readFileSync(path.join(ROOT, 'cloudflare/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    const siteRoutes = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/site-files.mjs'), 'utf8').match(/export const WORKER_ROUTES = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
    const swRoutes = JSON.parse(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const WORKER_ROUTES = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
    ok('/google/token is the Worker\'s in Wrangler\'s rule, the site\'s list and the service worker\'s (never answered from the offline copy)', wr.assets.run_worker_first.includes('/google/token') && siteRoutes.includes('/google/token') && swRoutes.includes('/google/token'));
    const repoFiles = ['js/cloud-config.js', 'cloudflare/wrangler.jsonc', 'cloudflare/worker.mjs', 'cloudflare/google-token.mjs', 'js/google-refresh.js', 'js/providers.js'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    ok('no client secret is in the repository\'s files (Google\'s start with GOCSPX-)', !/GOCSPX-/.test(repoFiles));
  } finally {
    for (const m of [off, mf, mf2]) if (m) await m.dispose().catch(() => {});
  }
}

/* =========================================== the app =========================================== */
async function appPart(browser) {
  const errors = [];
  const newPage = async ({ server = 'on', ids = IDS, own = '', iphone = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
    const W = { server, mode: { refresh: 'ok' }, seen: [], codes: 0, refreshes: 0, revoked: [], n: 0, all: [] };
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.route('**/js/cloud-config.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: `export const CLOUD_APPS = ${JSON.stringify(ids)};` }));
    // Vdex's server, stood in for (cloudflare/google-token.mjs answers the same way).
    await ctx.route('**/google/token', async route => {
      const req = route.request(); let b = {}; try { b = JSON.parse(req.postData() || '{}'); } catch { /* none */ }
      W.seen.push(b);
      const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify(body) });
      if (W.server === 'off') return reply({ error: 'off' });
      if (b.check) return reply({ on: true });
      if (b.revoke) { W.revoked.push(b.revoke); return reply({ ok: true }); }
      if (b.code) { W.codes++; W.n++; return reply({ access_token: 'acc-code-' + W.n, expires_in: 3599, scope: b.redirect_uri === 'postmessage' || b.code_verifier ? W.scopeBack || DRIVE_APP : DRIVE_APP, refresh_token: 'rt-SECRET-' + W.n }); }
      if (b.refresh) {
        W.refreshes++;
        if (W.mode.refresh === 'net') return route.abort('internetdisconnected');
        if (W.mode.refresh === 'gone') return reply({ error: 'invalid_grant' }, 400);
        if (W.mode.refresh === 'slow') await sleep(400);
        W.n++; return reply({ access_token: 'acc-renewed-' + W.n, expires_in: 3599, scope: W.scopeBack || DRIVE_APP });
      }
      return reply({ error: 'bad-request' }, 400);
    });
    let gfiles = 0;
    await ctx.route('https://www.googleapis.com/**', route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
      const u = route.request().url(), j = (s, b) => route.fulfill({ status: s, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(b) });
      if (/upload\/drive/.test(u)) { gfiles++; return j(200, { id: 'file1' }); }
      if (/drive\/v3\/about/.test(u)) return j(200, { user: { displayName: 'Gee Test', emailAddress: 'gee@example.com' } });
      if (/alt=media/.test(u)) return j(404, {});
      return j(200, { files: [] });
    });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    if (own) await ctx.addInitScript(o => { localStorage.setItem('logi-own-google', o); }, own);
    await ctx.addInitScript(() => {
      // Google's sign-in script, standing in for its windows: the code client and the hour-at-a-time token client.
      window.__g = { code: [], token: [] };
      window.google = { accounts: { oauth2: {
        initCodeClient: cfg => ({ requestCode: () => { window.__g.code.push({ client_id: cfg.client_id, scope: cfg.scope, ux_mode: cfg.ux_mode, login_hint: cfg.login_hint, include_granted_scopes: cfg.include_granted_scopes }); setTimeout(() => cfg.callback(window.__gcancel ? { error: 'access_denied' } : { code: '4/code-' + window.__g.code.length, scope: cfg.scope }), 10); } }),
        initTokenClient: cfg => ({ requestAccessToken: o => { window.__g.token.push({ client_id: cfg.client_id, scope: cfg.scope, o }); setTimeout(() => cfg.callback({ access_token: 'gtok-hour', expires_in: 3600, scope: cfg.scope }), 10); } }),
      } } };
    });
    if (iphone) await ctx.addInitScript(() => {
      // The iPhone app's sign-in window, answering as signin-google.html does when Google's window opens there (or
      // the other way, when window.__other is set), with a record of what it was asked.
      window.__auth = [];
      const P = methods => { const o = {}; for (const [m, fn] of Object.entries(methods)) o[m] = async (a = {}) => fn(a); o.addListener = async () => ({ remove() {} }); return o; };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {
        App: P({}),
        WebAuth: P({ start: a => {
          window.__auth.push(a.url); const u = new URL(a.url);
          if (!/signin-google\.html/.test(u.pathname)) return { cancelled: true };
          const q = new URLSearchParams({ google: '1', code: '4/phone-' + window.__auth.length, scope: u.searchParams.get('scope'), state: window.__wrongState ? 'not-it' : u.searchParams.get('state'), redirect_uri: window.__other ? location.origin + '/signin-google.html' : 'postmessage' });
          return { url: 'vdex://signin?' + q };
        } }),
      } };
    });
    const page = await ctx.newPage();
    // Every request the page makes, with its body: the key may go only to Vdex's server.
    page.on('request', r => { W.all.push({ url: r.url(), method: r.method(), body: r.postData() || '' }); });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if ((m.type() === 'error' && !/^Failed to load resource: the server responded with a status of (400|404)/.test(m.text()) && !/ERR_INTERNET_DISCONNECTED/.test(m.text())) || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
    page.on('dialog', d => d.accept());
    await page.goto(BASE + (iphone ? 'index.html?src=ios' : '')); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page, W, files: () => gfiles };
  };
  const synced = page => page.waitForFunction(() => document.getElementById('cloudBtn')?.dataset.state === 'synced', null, { timeout: 15000 }).then(() => true, () => false);
  const openCloud = async page => { await menuClick(page, '#cloudBtn'); await page.waitForSelector('.sheet .storage'); await sleep(200); };
  const held = page => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('logi-google-refresh')); } catch { return null; } });
  // The hour is up: the token Vdex keeps is past its time (the store forgets it only in memory, so it is aged on the disk too).
  const hourUp = page => page.evaluate(async scope => {
    const t = JSON.parse(localStorage.getItem('logi-google-tokens') || '{}'); for (const k of Object.keys(t)) t[k].exp = Date.now() - 1000; localStorage.setItem('logi-google-tokens', JSON.stringify(t));
    (await import('./js/providers.js')).forgetGoogleToken(scope);
  }, DRIVE_APP);
  const token = (page, scope, interactive) => page.evaluate(([s, i]) => import('./js/providers.js').then(p => p.googleToken(s, i)).then(t => t, e => e.name + ': ' + e.message), [scope, interactive]);

  /* ----------------------------------- the website, server on ----------------------------------- */
  { const { ctx, page, W, files } = await newPage();
    await openCloud(page);
    await page.locator('.sheet .cloud-choice[data-svc="gdrive"] button').click();
    const linked = await synced(page);
    const g = await page.evaluate(() => window.__g), h1 = await held(page), ex = W.seen.find(b => b.code);
    ok('the first Connect asks Google\'s window for a code (Vdex\'s own client, the private app-data permission, popup), not an hour\'s token', linked && g.code.length === 1 && g.token.length === 0 && g.code[0].client_id === IDS.google && g.code[0].scope === DRIVE_APP && g.code[0].ux_mode === 'popup' && g.code[0].include_granted_scopes === true && files() >= 1, JSON.stringify(g));
    ok('…the server makes the code into an hour and a renewal key (return address postmessage, no verifier), and the key is kept on this device with what it covers', ex && ex.code === '4/code-1' && ex.redirect_uri === 'postmessage' && !ex.code_verifier && h1 && h1.token === 'rt-SECRET-1' && h1.scopes === DRIVE_APP && W.seen.some(b => b.check), JSON.stringify([ex, h1]));
    await page.waitForFunction(() => localStorage.getItem('logi-google-email') === 'gee@example.com', null, { timeout: 8000 }).catch(() => {});
    await page.keyboard.press('Escape'); await sleep(200);

    // The hour is up: a Drive call renews with no window.
    await hourUp(page);
    const before = W.refreshes;
    await page.evaluate(async () => (await import('./js/store.js')).sync());
    const resynced = await synced(page);
    const g2 = await page.evaluate(() => window.__g);
    ok('when the hour is up, a Drive sync renews through the server with no Google window and no tap', resynced && W.refreshes === before + 1 && g2.code.length === 1 && g2.token.length === 0 && /acc-renewed-/.test(await page.evaluate(() => localStorage.getItem('logi-google-tokens'))), JSON.stringify({ refreshes: W.refreshes - before, g2 }));
    // Several callers at once: one renewal.
    await hourUp(page); W.mode.refresh = 'slow'; const b2 = W.refreshes;
    const both = await page.evaluate(scope => import('./js/providers.js').then(p => Promise.all([p.googleToken(scope, false), p.googleToken(scope, false), p.googleToken(scope, true)])), DRIVE_APP);
    W.mode.refresh = 'ok';
    ok('…one renewal at a time: three callers at once share it', W.refreshes === b2 + 1 && both.every(t => t === both[0] && /acc-renewed-/.test(t)), JSON.stringify([W.refreshes - b2, both]));
    // A permission the key does not cover is not renewed: that needs Google's window.
    const b3 = W.refreshes, cal = await token(page, CAL, false);
    ok('a permission the key does not cover (the calendar) is not renewed, and asks for a sign-in as before', /^NotAllowedError/.test(cal) && W.refreshes === b3, cal);
    // No connection: the key is kept, and the error is the one callers already handle.
    await hourUp(page); W.mode.refresh = 'net';
    const net = await token(page, DRIVE_APP, false), keptOnNet = await held(page);
    ok('with the server out of reach the renewal says NotAllowedError (as an hour up always did) and the key is kept', /^NotAllowedError/.test(net) && keptOnNet && keptOnNet.token === 'rt-SECRET-1', net);
    W.mode.refresh = 'ok';
    ok('…and renews once the server can be reached again', /acc-renewed-/.test(await token(page, DRIVE_APP, false)));

    // Before giving it back: the key is in no backup, report or cloud copy, and has gone only to Vdex's server.
    const leaks = await page.evaluate(async () => {
      const store = await import('./js/store.js'), fb = await import('./js/feedback.js');
      return { backup: store.exportJSON(), report: fb.details(), db: localStorage.getItem('logi-db-v1') || '' };
    });
    const sentWithKey = W.all.filter(r => (r.body + r.url).includes('rt-SECRET'));
    ok('the renewal key is in no backup file, the database, the feedback report or the copy written to Google Drive', !/rt-SECRET/.test(leaks.backup + leaks.report + leaks.db) && W.all.filter(r => /googleapis\.com/.test(r.url)).every(r => !(r.body + r.url).includes('rt-SECRET')), sentWithKey.map(r => r.url).join(', '));
    ok('…and every request that carried it went to Vdex\'s server', sentWithKey.length > 0 && sentWithKey.every(r => new URL(r.url).pathname === '/google/token' && r.method === 'POST'), sentWithKey.map(r => r.url).join(', '));

    // Google no longer honours the key (removed in the Google account): dropped, and a sign-in is asked for.
    await hourUp(page); W.mode.refresh = 'gone';
    await page.evaluate(async () => (await import('./js/store.js')).sync());
    const asks = await page.waitForFunction(() => document.getElementById('cloudBtn')?.dataset.state === 'needs-permission', null, { timeout: 8000 }).then(() => true, () => false);
    ok('a key Google no longer honours (invalid_grant) is dropped, and Vdex asks to sign in again as before', asks && !(await held(page)), JSON.stringify(await held(page)));
    W.mode.refresh = 'ok';
    const again = await token(page, DRIVE_APP, true), h2 = await held(page);
    ok('…signing in again gets a code and a new key, and Drive carries on', /^acc-code-/.test(again) && h2 && /^rt-SECRET-/.test(h2.token) && h2.token !== 'rt-SECRET-1' && (await page.evaluate(() => window.__g.code.length)) === 2, JSON.stringify([again, h2]));

    // The calendar feed asks for drive.file on top: one more code, and the new key covers both.
    W.scopeBack = DRIVE_APP + ' ' + DRIVE_FILE;
    const feed = await token(page, DRIVE_FILE, true), h3 = await held(page), g3 = await page.evaluate(() => window.__g.code.slice(-1)[0]);
    ok('a further permission (the feed\'s drive.file) asks once, for every permission held so far, naming the account; the new key covers both', /^acc-code-/.test(feed) && g3.scope === DRIVE_FILE + ' ' + DRIVE_APP && g3.login_hint === 'gee@example.com' && h3.scopes.split(' ').sort().join(' ') === [DRIVE_APP, DRIVE_FILE].sort().join(' '), JSON.stringify([g3, h3]));
    // The organisation archive's Google Drive (js/org/archive.js) takes the person's sign-in through googleToken.
    await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('logi-google-tokens') || '{}'); for (const k of Object.keys(t)) t[k].exp = Date.now() - 1000; localStorage.setItem('logi-google-tokens', JSON.stringify(t)); });
    await page.evaluate(async s => { const p = await import('./js/providers.js'); p.forgetGoogleToken(s); }, DRIVE_APP + ' ' + DRIVE_FILE);
    const b4 = W.refreshes, arch = await token(page, DRIVE_FILE, false);
    ok('the archive\'s quiet ask for drive.file (googleToken, no window) is renewed too', /acc-renewed-/.test(arch) && W.refreshes === b4 + 1, arch);

    // Disconnect: the key goes back to Google and is forgotten.
    const k = (await held(page)).token;
    await openCloud(page);
    await page.locator('.sheet button:has-text("Disconnect")').click(); await sleep(500);
    ok('Disconnect forgets the key on this device only, giving nothing back to Google (that would sign out the person\'s other devices)', !(await held(page)) && !W.revoked.length && !(await page.evaluate(() => localStorage.getItem('logi-google-scopes'))), JSON.stringify(W.revoked));
    await page.keyboard.press('Escape'); await sleep(200);

    // Erase all data does too, even with only the calendar's part left.
    W.scopeBack = DRIVE_APP + ' ' + CAL;
    await token(page, CAL, true);
    const k2 = (await held(page)).token;
    await page.evaluate(async scope => (await import('./js/providers.js')).forgetGoogleToken(scope, true), DRIVE_APP); // Drive let go: the calendar still uses the key
    const kept = await held(page); await sleep(200);
    ok('letting go of one part (Drive) keeps the key while another (the calendar) still uses it, and gives nothing back', kept && kept.token === k2 && kept.scopes === CAL && !W.revoked.includes(k2), JSON.stringify(kept));
    await Promise.all([page.waitForEvent('load', { timeout: 10000 }).catch(() => {}), page.evaluate(async () => (await import('./js/store.js')).eraseAll())]);
    await sleep(300);
    ok('Erase all data leaves no key on this device and gives nothing back to Google', !W.revoked.length && !(await held(page)), JSON.stringify(W.revoked));
    await ctx.close();
  }

  /* -------------------- Disconnect while a renewal is on its way; the server turned off -------------------- */
  { const { ctx, page, W } = await newPage();
    W.scopeBack = DRIVE_APP + ' ' + CAL;
    await token(page, DRIVE_APP + ' ' + CAL, true); // Drive and the calendar, in one sign-in
    const k0 = await held(page);
    // The calendar is disconnected while a Drive renewal is on its way: the answer must not bring its permission back.
    await hourUp(page); W.mode.refresh = 'slow';
    const r1 = await page.evaluate(([app, cal]) => import('./js/providers.js').then(p => { const t = p.googleToken(app, false).then(x => x, e => e.name); setTimeout(() => p.forgetGoogleToken(cal, true), 100); return t; }), [DRIVE_APP, CAL]);
    await sleep(100); const k1 = await held(page);
    ok('a calendar Disconnect while a Drive renewal is on its way stays let go of: the key no longer covers the calendar', k0 && k0.scopes.split(' ').length === 2 && /acc-renewed-/.test(r1) && k1 && k1.scopes === DRIVE_APP, JSON.stringify([k0, r1, k1]));
    // Drive is disconnected (the last part) while a renewal is on its way: the key is given back, and the late answer
    // neither connects Drive again nor hands the caller an hour of a sign-in that was just given back.
    await hourUp(page);
    const r2 = await page.evaluate(app => import('./js/providers.js').then(p => { const t = p.googleToken(app, false).then(x => x, e => e.name); setTimeout(() => p.gdriveAdapter().signOut(), 100); return t; }), DRIVE_APP);
    await sleep(100);
    const after = await page.evaluate(() => ({ on: localStorage.getItem('logi-gdrive-on'), scopes: localStorage.getItem('logi-google-scopes'), tokens: localStorage.getItem('logi-google-tokens') }));
    ok('a Drive Disconnect while a renewal is on its way stays disconnected: no hour handed out, Drive not switched back on, its permission not asked for again', r2 === 'NotAllowedError' && !after.on && !/drive/.test(after.scopes || '') && !/acc-renewed/.test(after.tokens || '') && !(await held(page)) && W.revoked.length === 0, JSON.stringify([r2, after, W.revoked]));
    W.mode.refresh = 'ok';
    // The server is turned off (its secret removed) while Vdex is open with a key: the next tap signs in as before,
    // with no consent screen for a code the server can no longer use.
    W.scopeBack = DRIVE_APP; await token(page, DRIVE_APP, true); await hourUp(page);
    const codes = await page.evaluate(() => window.__g.code.length); W.server = 'off';
    const r3 = await token(page, DRIVE_APP, true), g = await page.evaluate(() => window.__g);
    ok('the server turned off while Vdex is open: a tap signs in an hour at a time, with no wasted code window', r3 === 'gtok-hour' && g.code.length === codes && g.token.length === 1, JSON.stringify([r3, g.code.length - codes, g.token.length]));
    await ctx.close();
  }

  /* ----------------------------- the server off; a developer's own client ----------------------------- */
  { const { ctx, page, W } = await newPage({ server: 'off' });
    await openCloud(page);
    await page.locator('.sheet .cloud-choice[data-svc="gdrive"] button').click();
    const linked = await synced(page), g = await page.evaluate(() => window.__g);
    ok('with the server off (no secret), Connect signs in an hour at a time exactly as before, and keeps no key', linked && g.code.length === 0 && g.token.length === 1 && g.token[0].scope === DRIVE_APP && !(await held(page)) && !W.seen.some(b => b.code || b.refresh), JSON.stringify(g));
    await hourUp(page);
    const after = await token(page, DRIVE_APP, false);
    ok('…and an hour later says NotAllowedError, as before', /^NotAllowedError/.test(after), after);
    await ctx.close();
  }
  { const { ctx, page, W } = await newPage({ own: 'mine-own.apps.googleusercontent.com' });
    const t = await token(page, DRIVE_APP, true), g = await page.evaluate(() => window.__g);
    ok('a developer\'s own Google client signs in as before and never asks Vdex\'s server (which has no secret for it)', t === 'gtok-hour' && g.token.length === 1 && g.token[0].client_id === 'mine-own.apps.googleusercontent.com' && g.code.length === 0 && W.seen.length === 0, JSON.stringify(W.seen));
    await ctx.close();
  }
  { // Someone signed in before 1.7.9 holds an hour's token and no key: it keeps working, then a sign-in is asked for once.
    const { ctx, page, W } = await newPage();
    await page.evaluate(scope => { localStorage.setItem('logi-google-tokens', JSON.stringify({ [scope]: { value: 'old-hour', exp: Date.now() + 30 * 60e3 } })); localStorage.setItem('logi-google-scopes', scope); }, DRIVE_APP);
    const still = await token(page, DRIVE_APP, false);
    await hourUp(page);
    const then = await token(page, DRIVE_APP, false), afterTap = await token(page, DRIVE_APP, true);
    ok('an hour\'s token from before 1.7.9 is used for the rest of its hour, then a sign-in is asked for once and brings a key', still === 'old-hour' && /^NotAllowedError/.test(then) && /^acc-code-/.test(afterTap) && (await held(page)) && W.refreshes === 0, JSON.stringify([still, then, afterTap]));
    await ctx.close();
  }

  /* ----------------------------------- the iPhone app ----------------------------------- */
  { const { ctx, page, W } = await newPage({ iphone: true });
    const t = await token(page, DRIVE_APP, true), a = new URL(await page.evaluate(() => window.__auth[0])), ex = W.seen.find(b => b.code);
    ok('the iPhone app opens Vdex\'s page asking for a code, with a state and a PKCE challenge, and the server exchanges Google\'s window\'s code (postmessage)', /^acc-code-/.test(t) && a.pathname === '/signin-google.html' && a.searchParams.get('code') === '1' && a.searchParams.get('client') === IDS.google && /^[\w-]{20,}$/.test(a.searchParams.get('state') || '') && /^[\w-]{43}$/.test(a.searchParams.get('challenge') || '') && ex && ex.redirect_uri === 'postmessage' && !ex.code_verifier && (await held(page)), a.href + ' ' + JSON.stringify(ex));
    await page.evaluate(() => { window.__other = true; localStorage.removeItem('logi-google-refresh'); localStorage.removeItem('logi-google-tokens'); }); W.seen.length = 0;
    await page.evaluate(async () => (await import('./js/providers.js')).forgetGoogleToken('https://www.googleapis.com/auth/drive.appdata'));
    const t2 = await token(page, DRIVE_APP, true), a2 = new URL(await page.evaluate(() => window.__auth.slice(-1)[0])), ex2 = W.seen.find(b => b.code);
    const challengeOk = ex2 && ex2.code_verifier && b64url(crypto.createHash('sha256').update(ex2.code_verifier).digest()) === a2.searchParams.get('challenge');
    ok('…the other way (Google\'s page and back to signin-google.html) is exchanged with that page\'s address and the verifier only the app held, which answers the challenge', /^acc-code-/.test(t2) && ex2 && ex2.redirect_uri === new URL(BASE).origin + '/signin-google.html' && challengeOk, JSON.stringify(ex2));
    await page.evaluate(() => { window.__wrongState = true; localStorage.removeItem('logi-google-tokens'); localStorage.removeItem('logi-google-refresh'); }); W.seen.length = 0;
    await page.evaluate(async () => (await import('./js/providers.js')).forgetGoogleToken('https://www.googleapis.com/auth/drive.appdata'));
    const stale = await token(page, DRIVE_APP, true);
    ok('…and an answer for another sign-in (a state not its own) is refused, with no code sent', !/^acc-/.test(stale) && !W.seen.some(b => b.code), stale);
    await ctx.close();
  }

  /* ---------------------------- Vdex's Google sign-in page (signin-google.html) ---------------------------- */
  { const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
    await ctx.route('https://accounts.google.com/gsi/client', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google = { accounts: { oauth2: { initCodeClient: cfg => ({ requestCode: () => { window.__creq = { client_id: cfg.client_id, scope: cfg.scope, ux_mode: cfg.ux_mode, login_hint: cfg.login_hint }; setTimeout(() => cfg.callback({ code: "4/page-code", scope: cfg.scope }), 0); } }), initTokenClient: cfg => ({ requestAccessToken: o => { window.__treq = 1; setTimeout(() => cfg.callback({ access_token: "gtok-page", expires_in: 3599, scope: cfg.scope }), 0); } }) } } };' }));
    let toGoogle = null;
    await ctx.route('https://accounts.google.com/o/oauth2/v2/auth**', r => { toGoogle = r.request().url(); return r.fulfill({ status: 200, contentType: 'text/html', body: '<p>Google</p>' }); });
    await ctx.addInitScript(() => { window.__vdexSignin = u => { window.__bounced = u; }; });
    const p = await ctx.newPage(); const err = []; p.on('pageerror', e => err.push(e.message)); p.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) err.push(m.text()); });
    const q = new URLSearchParams({ client: IDS.google, scope: DRIVE_APP, code: '1', state: 'app-state-1', challenge: 'c'.repeat(43) });
    await p.goto(BASE + 'signin-google.html?' + q + '#hint=' + encodeURIComponent('jo@example.com')); await sleep(300);
    await p.locator('#go').click(); await p.waitForFunction(() => !!window.__bounced, null, { timeout: 5000 }).catch(() => {});
    const b = new URL(await p.evaluate(() => window.__bounced || 'about:blank')), creq = await p.evaluate(() => window.__creq);
    ok('asked for a code, the page uses Google\'s code window (naming the account) and hands the app the code, the app\'s state and postmessage', b.protocol === 'vdex:' && b.searchParams.get('code') === '4/page-code' && b.searchParams.get('state') === 'app-state-1' && b.searchParams.get('redirect_uri') === 'postmessage' && !b.searchParams.has('access_token') && creq && creq.ux_mode === 'popup' && creq.login_hint === 'jo@example.com' && !(await p.evaluate(() => window.__treq)), b.href);
    await p.goto(BASE + 'signin-google.html?' + q); await sleep(300);
    await p.evaluate(() => { document.getElementById('alt').hidden = false; });
    await Promise.all([p.waitForURL(/accounts\.google\.com/, { timeout: 5000 }).catch(() => {}), p.locator('#other').click()]);
    const g = toGoogle ? new URL(toGoogle) : new URL('about:blank'), here = new URL(BASE).origin + '/signin-google.html';
    ok('the other way asks Google for a code: offline, its consent screen, the app\'s PKCE challenge, this page as the return address and a state of its own', g.searchParams.get('response_type') === 'code' && g.searchParams.get('access_type') === 'offline' && g.searchParams.get('prompt') === 'consent' && g.searchParams.get('code_challenge') === 'c'.repeat(43) && g.searchParams.get('code_challenge_method') === 'S256' && g.searchParams.get('redirect_uri') === here && /^vdexg-/.test(g.searchParams.get('state') || '') && g.searchParams.get('include_granted_scopes') === 'true', toGoogle);
    await p.goto(BASE + 'signin-google.html?' + new URLSearchParams({ state: g.searchParams.get('state'), code: '4/back-code', scope: DRIVE_APP })); await p.waitForFunction(() => !!window.__bounced, null, { timeout: 5000 }).catch(() => {});
    const b2 = new URL(await p.evaluate(() => window.__bounced || 'about:blank'));
    ok('…and back from Google, hands the app the code with this page\'s address and the app\'s state, and takes the code out of its own address', b2.searchParams.get('code') === '4/back-code' && b2.searchParams.get('redirect_uri') === here && b2.searchParams.get('state') === 'app-state-1' && !/code=/.test(await p.evaluate(() => location.search)), b2.href);
    await p.evaluate(() => { window.__bounced = null; });
    await p.goto(BASE + 'signin-google.html?' + new URLSearchParams({ state: 'vdexg-someone-else', code: '4/forged' })); await sleep(300);
    ok('a code for a sign-in this page did not start is not handed on', !(await p.evaluate(() => window.__bounced)) && /out of date/.test(await p.locator('#t').innerText()));
    ok('…with no errors and nothing its security policy refuses', err.length === 0, err.join(' | '));
    await ctx.close();
  }

  // The key is sealed by the lock with the other sign-ins, and nothing else in Vdex reads it.
  const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok('the lock seals the renewal key with the other sign-ins', /const SEALED = \[[^\]]*'logi-google-refresh'/.test(src('js/lock.js')));
  const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));
  const readers = walk('js').filter(f => src(f).includes('logi-google-refresh')).sort();
  ok('only the renewal module, Google\'s sign-in, the lock and the erase know the key (no backup, sync, team or report code)', JSON.stringify(readers) === JSON.stringify(['js/google-refresh.js', 'js/lock.js', 'js/providers.js', 'js/store.js']), readers.join(', '));
  ok('no script error in the app', errors.length === 0, errors.join(' | '));
}

(async () => {
  let browser;
  try {
    await workerPart();
    browser = await chromium.launch();
    await appPart(browser);
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { if (browser) await browser.close(); }
})();
