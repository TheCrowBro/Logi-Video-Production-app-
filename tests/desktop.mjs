#!/usr/bin/env node
// Desktop smoke test: launches the Electron app (under xvfb-run on Linux), checks the window, the local server,
// the update bridge, and that no page errors or policy violations occur.
import { _electron as electron, chromium } from 'playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = await electron.launch({ args: ['desktop/main.js', '--no-sandbox'], cwd: repo, env: { ...process.env, NODE_OPTIONS: '', VDEX_TEST_NO_BROWSER: '1' }, timeout: 60000 });
const win = await app.firstWindow({ timeout: 60000 }), app0win = win;
const bad = []; win.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) bad.push(m.text()); }); win.on('pageerror', e => bad.push('pageerror: ' + e.message));
await win.waitForLoadState('domcontentloaded');
const { TERMS_RECORD } = createRequire(import.meta.url)('./helpers.cjs');
await win.evaluate(t => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('vdex-seen-version', '9999'); localStorage.setItem('logi-terms', t); localStorage.setItem('logi-lock-setup', 'skip'); }, TERMS_RECORD); // no tour, terms agreed, no PIN set-up (a PIN left in the profile still asks below)
await win.reload();
// A PIN left in this computer's test profile asks first; one from before longer PINs is then offered a new one, once, and is kept.
const pastLock = async (win = app0win) => { if (!(await win.locator('.lock').count())) return; await win.keyboard.type('2468'); await win.waitForSelector('.pin-offer, #rolodex .drum-btn', { timeout: 30000 }); if (await win.locator('.pin-offer').count()) await win.getByRole('button', { name: 'Keep my current PIN' }).click(); };
await pastLock();
await win.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
// Vdex for Organisations is off in this copy of the app (desktop/org.json says so, and nothing switched it on for this
// start): the page is told so, and the app's server passes nothing on to the organisation's server. What the page gets
// at /org/… is what any address without a file gets, the app itself, as before there was a way through.
const orgOff = await win.evaluate(async () => { const r = await fetch('/org/status', { cache: 'no-store' }); // (not an answer the browser kept from a start with organisations on)
  return { flag: window.vdexDesktop.org, sso: 'companySignIn' in window.vdexDesktop || 'cancelCompanySignIn' in window.vdexDesktop, status: r.status, type: r.headers.get('content-type') || '', app: /<title>/i.test(await r.text()) }; });
orgOff.back = await (await fetch(new URL(win.url()).origin + '/?sso=x&n=y')).text().then(t => (/has expired|company/i.test(t.slice(0, 1500)) || !/id="app"/.test(t) ? 'a note' : 'the app')); // (a company sign-in's way back is not there either)
orgOff.post = (await fetch(new URL(win.url()).origin + '/org/auth/start', { method: 'POST', headers: { Origin: new URL(win.url()).origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: '{}' })).status; // as the app's own page would send it
const orgOffOk = orgOff.flag === false && orgOff.sso === false && orgOff.status === 200 && /^text\/html/.test(orgOff.type) && orgOff.app && orgOff.back === 'the app' && orgOff.post === 405;
console.log((orgOffOk ? 'PASS' : 'FAIL') + ' organisations are off in the desktop app until its own file switches them on: the page is told so, has no way to a company sign-in, and nothing is passed on to the organisation\'s server —', JSON.stringify(orgOff));
const info = await win.evaluate(async () => ({ url: location.href, bridge: !!window.vdexDesktop, state: window.vdexDesktop && (await window.vdexDesktop.updateState()).status, serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length, licence: window.vdexDesktop && window.vdexDesktop.licence && (await window.vdexDesktop.licence.state()) }));
// Sign-ins open in the web browser and come back through the local server, only for sign-ins the app started.
const base = new URL(info.url).origin;
const signin = {};
signin.refusesOthers = (await win.evaluate(() => window.vdexDesktop.openSignIn('https://evil.example/oauth2/authorize?state=vdex-x'))) === false;
signin.opens = (await win.evaluate(() => window.vdexDesktop.openSignIn('https://www.dropbox.com/oauth2/authorize?client_id=k&state=vdex-desktoptest'))) === true
  && (await app.evaluate(() => global.__vdexLastExternal)).startsWith('https://www.dropbox.com/');
const stranger = await fetch(base + '/?state=vdex-unknown&code=x');
signin.ignoresUnknown = stranger.ok && /has expired/.test(await stranger.text()); // never the app itself in the web browser
const back = await fetch(base + '/?state=vdex-desktoptest&code=abc');
signin.tellsTab = back.ok && /close this tab/.test(await back.text());
await win.waitForURL(u => /code=abc/.test(u.toString()) || !/state=/.test(u.toString()), { timeout: 15000 }).catch(() => {});
await win.waitForLoadState('domcontentloaded'); await new Promise(r => setTimeout(r, 800));
await pastLock(); // the PIN asks again after the reload
await win.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
signin.handsBack = !/state=vdex-desktoptest/.test(win.url()) && /out of date/.test(await win.evaluate(() => import('./js/store.js').then(s => s.cloud.notice))); 
signin.onceOnly = /has expired/.test(await (await fetch(base + '/?state=vdex-desktoptest&code=abc')).text());
signin.noWorkerHere = (await fetch(base + '/sw.js')).status === 404;
await win.evaluate(() => { window.__g = window.vdexDesktop.googleSignIn({ client: 'c.apps.googleusercontent.com', scope: 'https://www.googleapis.com/auth/drive.appdata', hint: 'h@example.com' }); });
await new Promise(r => setTimeout(r, 300));
const gUrl = await app.evaluate(() => global.__vdexLastExternal);
const gPage = await fetch(gUrl);
const gHtml = await gPage.text();
signin.googlePage = gPage.ok && /Continue with Google/.test(gHtml) && /h@example\.com/.test(gHtml) && /script-src 'nonce-/.test(gPage.headers.get('content-security-policy') || '');
const key = (gHtml.match(/"key":"([^"]+)"/) || [])[1];
const answer = JSON.stringify({ access_token: 'gt', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.appdata' });
signin.googleNeedsPage = (await fetch(gUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: answer })).status === 403
  && (await fetch(gUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', 'X-Vdex-Key': key }, body: answer })).status === 403
  && (await fetch(gUrl)).status === 404; // the page is served once
const post = await fetch(gUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Vdex-Key': key }, body: answer });
const got = await win.evaluate(() => window.__g);
signin.googleAnswer = post.status === 204 && got.access_token === 'gt';
signin.googleOnce = (await fetch(gUrl)).status === 404 && (await fetch(base + '/__vdex/google?n=guess')).status === 404;
// Asked for a code (Vdex 1.7.9: the server keeps Google signed in), the page uses Google's code window, and the code
// comes back to the app the same way.
await win.evaluate(() => { window.__gc = window.vdexDesktop.googleSignIn({ client: 'c.apps.googleusercontent.com', scope: 'https://www.googleapis.com/auth/drive.appdata', hint: '', code: true }); });
await new Promise(r => setTimeout(r, 300));
const cUrl = await app.evaluate(() => global.__vdexLastExternal), cHtml = await (await fetch(cUrl)).text(), cKey = (cHtml.match(/"key":"([^"]+)"/) || [])[1];
const cPost = await fetch(cUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Vdex-Key': cKey }, body: JSON.stringify({ code: '4/desk', scope: 'https://www.googleapis.com/auth/drive.appdata' }) });
signin.googleCode = cUrl !== gUrl && /"code":true/.test(cHtml) && /initCodeClient/.test(cHtml) && cPost.status === 204 && (await win.evaluate(() => window.__gc)).code === '4/desk' && /"code":false/.test(gHtml);
// Apple (iCloud): the same one-time page, with its own token checks, and a newer Connect replacing a waiting one
signin.icloudRefusesOdd = (await win.evaluate(() => window.vdexDesktop.icloudSignIn({ container: 'not a container', apiToken: 'x' }))).error === 'refused';
await win.evaluate(() => { window.__a1 = window.vdexDesktop.icloudSignIn({ container: 'iCloud.test.vdex', apiToken: 'abc123' }); });
await new Promise(r => setTimeout(r, 300));
await win.evaluate(() => { window.__a = window.vdexDesktop.icloudSignIn({ container: 'iCloud.test.vdex', apiToken: 'abc123' }); });
await new Promise(r => setTimeout(r, 300));
const aUrl = await app.evaluate(() => global.__vdexLastExternal);
signin.icloudReplaces = (await win.evaluate(() => window.__a1)).error === 'replaced';
signin.icloudNotGoogle = (await fetch(aUrl.replace('/__vdex/icloud', '/__vdex/google'))).status === 404;
const aPage = await fetch(aUrl), aHtml = await aPage.text(), aCsp = aPage.headers.get('content-security-policy') || '';
signin.icloudPage = /\/__vdex\/icloud\?n=/.test(aUrl) && aPage.ok && /Continue with Apple/.test(aHtml) && /iCloud\.test\.vdex/.test(aHtml) && /connect-src 'self' https:\/\/api\.apple-cloudkit\.com/.test(aCsp) && /script-src 'nonce-/.test(aCsp);
// the pages' own scripts must be valid JavaScript once served (escaping inside the template is easy to get wrong)
const parses = html => [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].every(m => { try { new Function(m[1]); return true; } catch { return false; } }) && /<script nonce="[^"]+">/.test(html);
signin.pagesParse = parses(gHtml) && parses(cHtml) && parses(aHtml);
const aKey = (aHtml.match(/"key":"([^"]+)"/) || [])[1];
const aPost = await fetch(aUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Vdex-Key': aKey }, body: JSON.stringify({ ckSession: 'ck-session-1' }) });
signin.icloudAnswer = aPost.status === 204 && (await win.evaluate(() => window.__a)).ckSession === 'ck-session-1' && (await fetch(aUrl)).status === 404;
// The licence bridge answers, and with no licence keys built in yet (desktop/licence-keys.json is empty) nobody is
// asked for a code; a refused caller (a page that is not the app) gets nothing.
const keysIn = Object.keys(JSON.parse((await import('node:fs')).readFileSync(resolve(repo, 'desktop/licence-keys.json'), 'utf8'))).length > 0;
const licenceOk = !!info.licence && info.licence.canEdit === true && (keysIn ? ['trial', 'founder', 'licensed'].includes(info.licence.mode) : info.licence.mode === 'off');
console.log((licenceOk ? 'PASS' : 'FAIL') + ' desktop licence bridge answers' + (keysIn ? '' : ' and stays out of the way until licence keys are built in') + ' —', JSON.stringify(info.licence));
// The price with tax for Buy: the main process asks the licence server and passes on only the price's shape (or
// nothing, offline or before the server has the address). It must never throw.
const priced = await win.evaluate(() => window.vdexDesktop.licence.localPrice().then(p => ({ p }), e => ({ error: String(e && e.message) })));
const priceOk = !priced.error && (priced.p === null || (typeof priced.p === 'object' && 'taxed' in priced.p && (priced.p.taxed === null || /^\d+\.\d\d$/.test(priced.p.taxed.total))));
console.log((priceOk ? 'PASS' : 'FAIL') + ' the desktop bridge answers the price with tax (or nothing) without failing —', JSON.stringify(priced));
// The privacy policy links to the deletion page: the app's own server must serve it (package.json lists it for the installers; spec 99 checks that list).
const policy = await (await fetch(base + '/privacy.html')).text(), deletion = await fetch(base + '/delete-account.html');
const deletionOk = /href="delete-account\.html"/.test(policy) && deletion.status === 200 && /^text\/html/.test(deletion.headers.get('content-type') || '') && /support@crowmade\.app/.test(await deletion.text());
console.log((deletionOk ? 'PASS' : 'FAIL') + ' the desktop app serves the deletion page the privacy policy links to');
// The app's local address opened in an ordinary web browser (not the app's window, so no desktop licence): the
// website's licence check runs there, finds no licence server at that address (the app's server answers with its own
// page), and so licences are on: a 30-day trial, then read-only, like any other browser (report item 1).
const browser = await chromium.launch();
const inBrowser = {};
try {
  const ctx = await browser.newContext();
  await ctx.addInitScript(t => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('vdex-seen-version', '9999'); localStorage.setItem('logi-terms', t); localStorage.setItem('logi-lock-setup', 'skip'); }, TERMS_RECORD);
  const tab = await ctx.newPage();
  const look = () => tab.evaluate(() => import('./js/licence.js').then(async m => { await m.initLicence(); const s = m.licenceState(), store = await import('./js/store.js'); return { bridge: !!window.vdexDesktop, mode: s && s.mode, trialLeft: s && s.trialLeft, canEdit: s && s.canEdit, paid: store.isPaid(), changed: store.update(d => { d.profile = { ...d.profile, name: 'Browser ' + Date.now() }; }) }; }));
  await tab.goto(base + '/'); await tab.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
  inBrowser.first = await look();
  // As if the browser had first opened it 31 days ago (an earlier version's stored "off" included): read-only.
  await tab.evaluate(() => localStorage.setItem('vdex-licence', JSON.stringify({ on: false, statusAt: Date.now() - 7 * 3600e3, first: Date.now() - 31 * 86400e3, seen: Date.now() - 60e3 })));
  await tab.reload(); await tab.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
  inBrowser.later = await look();
  await ctx.close();
} finally { await browser.close(); }
const browserOk = !inBrowser.first.bridge && inBrowser.first.mode === 'trial' && inBrowser.first.trialLeft === 30 && inBrowser.first.paid === false && inBrowser.first.changed === true
  && inBrowser.later.mode === 'ended' && inBrowser.later.canEdit === false && inBrowser.later.changed === false && inBrowser.later.paid === false;
console.log((browserOk ? 'PASS' : 'FAIL') + ' the app\'s local address in an ordinary web browser gets the website\'s trial and then read-only, not a free Vdex —', JSON.stringify(inBrowser));
// Any page in the person's web browser can ask the app's server for any address. One with a zero byte in it is answered
// 400, and nothing is thrown in the main process (Electron would show its error box, and the request would hang).
await app.evaluate(() => { global.__thrown = []; process.on('uncaughtException', e => global.__thrown.push(String(e && e.message))); });
const net = await import('node:net');
const raw = path => new Promise(res => { const s = net.connect(Number(new URL(base).port), '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`)); let d = ''; s.on('data', c => { d += c; }); s.on('close', () => res(d.split('\r\n')[0] || 'no answer')); s.on('error', e => res('error ' + e.message)); setTimeout(() => { s.destroy(); res(d.split('\r\n')[0] || 'no answer'); }, 4000); });
const odd = [await raw('/js/%00.js'), await raw('/%00'), await raw('/index.html')], thrown = await app.evaluate(() => global.__thrown);
const oddOk = odd[0] === 'HTTP/1.1 400 Bad Request' && odd[1] === 'HTTP/1.1 400 Bad Request' && odd[2] === 'HTTP/1.1 200 OK' && thrown.length === 0;
console.log((oddOk ? 'PASS' : 'FAIL') + ' an address with a zero byte in it is answered 400 and throws nothing in the main process —', JSON.stringify([odd, thrown]));
// A page of Vdex's own in a second window (the privacy policy) has no address bar and no Back: a link on it to another
// website opens in the web browser, and the window stays on Vdex's page.
await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = u => { global.__opened.push(u); return Promise.resolve(); }; });
const [child] = await Promise.all([app.waitForEvent('window'), win.evaluate(() => { window.open('privacy.html'); })]);
await child.waitForLoadState('domcontentloaded');
await child.locator('a[href="https://policies.google.com/privacy"]').first().click({ timeout: 5000 }).catch(() => {});
await new Promise(r => setTimeout(r, 1500));
const second = { url: child.url(), opened: await app.evaluate(() => global.__opened) };
const childOk = /^http:\/\/localhost:4783\d\/privacy\.html$/.test(second.url) && JSON.stringify(second.opened) === '["https://policies.google.com/privacy"]';
console.log((childOk ? 'PASS' : 'FAIL') + ' a link to another website on Vdex\'s privacy policy, in its own window, opens in the web browser and the window stays —', JSON.stringify(second));
await child.close().catch(() => {});
// A link to Vdex's own website (vdex.crowmade.app: a team's join link, the price page) is another website to the app: in
// the main window it opens in the web browser, whether it opens a window or is followed, and the app stays where it was.
await app.evaluate(() => { global.__opened = []; });
const winAt = win.url(), windows0 = app.windows().length;
await win.evaluate(() => { window.open('https://vdex.crowmade.app/index.html#team=start'); });
await win.evaluate(() => { const a = document.createElement('a'); a.href = 'https://vdex.crowmade.app/pricing.html'; document.body.append(a); a.click(); a.remove(); });
await new Promise(r => setTimeout(r, 1500));
const site = { opened: await app.evaluate(() => global.__opened), windows: app.windows().length - windows0, url: win.url(), was: winAt };
const siteOk = JSON.stringify(site.opened) === '["https://vdex.crowmade.app/index.html#team=start","https://vdex.crowmade.app/pricing.html"]' && site.url === winAt && site.windows === 0;
console.log((siteOk ? 'PASS' : 'FAIL') + ' a vdex.crowmade.app link in the desktop app (a new window, or followed) opens in the web browser, and the app stays on its own page —', JSON.stringify(site));
const signinOk = Object.values(signin).every(Boolean);
console.log((signinOk ? 'PASS' : 'FAIL') + ' desktop sign-ins open in the web browser and come back only for sign-ins the app started —', JSON.stringify(signin));
await app.close();

// ---- Vdex for Organisations: the way through the app's own server (desktop/main.js) ----
// The app is started again with organisations switched on, as the owner's own start is (VDEX_ORG=1), and with a
// stand-in for the organisation's server, which notes everything that reaches it. The app's own page reaches it at
// /org/…; nothing else on the computer does, and nothing but /org/… is ever passed on.
const http = await import('node:http'), cryptoN = await import('node:crypto');
const seen = [], sockets = [];
const standIn = http.createServer((req, res) => {
  let body = ''; req.setEncoding('utf8'); req.on('data', c => { body += c; });
  req.on('end', () => {
    const p = new URL(req.url, 'http://x').pathname;
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || null, head: req.headers['x-org-head'] || null, cookie: req.headers.cookie || null, origin: req.headers.origin || null, type: req.headers['content-type'] || null, install: req.headers['x-vdex-install'] || null, body });
    if (p === '/org/status') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }); return res.end('{"mode":"on","apps":"join"}'); }
    if (p === '/org/t/x/push') { res.writeHead(429, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '7', 'Set-Cookie': 'k=v', 'X-Other': 'no' }); return res.end(JSON.stringify({ error: 'busy', retry: 7000 })); }
    if (p === '/org/buy') { res.writeHead(302, { Location: `http://127.0.0.1:${standIn.address().port}/elsewhere` }); return res.end(); }
    if (p === '/foreign.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>Another site</title>'); }
    res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"not-found"}');
  });
});
// The live connection: a WebSocket the stand-in accepts by hand. It greets, and answers "ping" with "pong".
const frame = text => { const b = Buffer.from(text); return Buffer.concat([Buffer.from([0x81, b.length]), b]); };
standIn.on('upgrade', (req, socket) => {
  sockets.push({ url: req.url, origin: req.headers.origin || null, host: req.headers.host, cookie: req.headers.cookie || null });
  const accept = cryptoN.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(frame('hello'));
  socket.on('data', d => { if ((d[0] & 0x0f) !== 1) return; const len = d[1] & 0x7f, mask = d.subarray(2, 6), text = Buffer.from(d.subarray(6, 6 + len).map((c, i) => c ^ mask[i % 4])).toString(); if (text === 'ping') socket.write(frame('pong')); });
  socket.on('error', () => {});
});
await new Promise(r => standIn.listen(0, '127.0.0.1', r));
const upstream = `http://127.0.0.1:${standIn.address().port}`;
const app2 = await electron.launch({ args: ['desktop/main.js', '--no-sandbox'], cwd: repo, env: { ...process.env, NODE_OPTIONS: '', VDEX_TEST_NO_BROWSER: '1', VDEX_ORG: '1', VDEX_LICENCE_SITE: upstream }, timeout: 60000 });
const win2 = await app2.firstWindow({ timeout: 60000 });
const policy2 = []; win2.on('console', m => { if (/Content Security Policy|Refused to/.test(m.text())) policy2.push(m.text()); });
await win2.waitForLoadState('domcontentloaded');
await pastLock(win2);
await win2.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
const base2 = new URL(win2.url()).origin, org = {};
const orgSeen = () => seen.filter(s => s.url.startsWith('/org')).length;
// the app's own page: the answer, its status and the headers the page needs come back; the token and the body go out, a cookie never
const own = await win2.evaluate(async () => {
  document.cookie = 'vdex-test=1; path=/';
  const s = await fetch('/org/status'), p = await fetch('/org/t/x/push?a=1', { method: 'POST', headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json', 'X-Org-Head': '7' }, body: '{"items":[1]}' });
  const buy = await fetch('/org/buy?p=ticket').then(r => 'answered ' + r.status, () => 'failed');
  const other = await fetch('/licence/web/status').then(async r => ({ status: r.status, type: r.headers.get('content-type') || '' }));
  const dots = await fetch('/org/../licence/admin', { method: 'POST', body: '{}' }).then(r => r.status, () => 'failed');
  return { flag: window.vdexDesktop.org, status: await s.json(), cache: s.headers.get('cache-control'), push: p.status, retry: p.headers.get('retry-after'), cookie: p.headers.get('set-cookie'), extra: p.headers.get('x-other'), busy: await p.json(), buy, other, dots };
});
const pushed = seen.find(s => s.url === '/org/t/x/push?a=1') || {};
org.flag = own.flag === true;
org.passes = own.status.mode === 'on' && own.cache === 'public, max-age=300' && own.push === 429 && own.retry === '7' && own.busy.error === 'busy';
org.carriesOnlyWhatIsNeeded = pushed.method === 'POST' && pushed.auth === 'Bearer token-1' && pushed.head === '7' && pushed.type === 'application/json' && pushed.body === '{"items":[1]}' && pushed.cookie === null && own.cookie === null && own.extra === null;
org.noRedirect = own.buy === 'failed' && !seen.some(s => s.url === '/elsewhere'); // the server's redirect is not followed, and not handed to the page
org.orgOnly = /^text\/html/.test(own.other.type) && own.dots === 405 && !seen.some(s => /^\/licence\/(web|admin)/.test(s.url)); // any other address of the site is the app's own answer, never passed on
// the live connection, both ways, with the site's own name as its origin and no cookie
const live = await win2.evaluate(() => new Promise(done => { const got = []; let ws; try { ws = new WebSocket(`ws://${location.host}/org/t/x/live?k=ticket`); } catch (e) { return done({ error: String(e) }); } ws.onmessage = e => { got.push(e.data); if (e.data === 'hello') ws.send('ping'); if (e.data === 'pong') { ws.close(); done({ got }); } }; ws.onerror = () => done({ error: 'error', got }); setTimeout(() => done({ error: 'timed out', got }), 8000); }));
org.socket = JSON.stringify(live.got) === '["hello","pong"]' && sockets.length === 1 && sockets[0].url === '/org/t/x/live?k=ticket' && sockets[0].origin === upstream && sockets[0].host === new URL(upstream).host && sockets[0].cookie === null && policy2.length === 0;
// Everything else on the computer: a request that names another page as its origin, one that names none (a program,
// or an address typed into a browser), one whose Host is another site's (a name pointed at this computer), and a
// socket from another page. None reaches the organisation's server, and each gets what it got before.
const before = orgSeen(), socketsBefore = sockets.length;
const netN = await import('node:net');
const rawTo = (text, port = Number(new URL(base2).port)) => new Promise(res => { const s = netN.connect(port, '127.0.0.1', () => s.write(text)); let d = ''; s.on('data', c => { d += c; }); s.on('close', () => res(d.split('\r\n')[0] || 'no answer')); s.on('error', e => res('error ' + e.message)); setTimeout(() => { s.destroy(); res(d.split('\r\n')[0] || 'no answer'); }, 4000); });
const foreign = {
  otherOrigin: await fetch(base2 + '/org/status', { headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } }).then(async r => r.status + ' ' + (/<title>/i.test(await r.text()) ? 'the app' : 'something else')),
  otherOriginPost: (await fetch(base2 + '/org/t/x/push', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' })).status,
  noOrigin: await fetch(base2 + '/org/status').then(async r => r.status + ' ' + (/<title>/i.test(await r.text()) ? 'the app' : 'something else')),
  noOriginPost: (await fetch(base2 + '/org/t/x/push', { method: 'POST', body: '{}' })).status,
  sameSiteOnly: (await fetch(base2 + '/org/t/x/push', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-site' }, body: '{}' })).status,
  otherHost: await rawTo(`POST /org/t/x/push HTTP/1.1\r\nHost: evil.example:${new URL(base2).port}\r\nOrigin: ${base2}\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`),
  socket: await rawTo(`GET /org/t/x/live?k=ticket HTTP/1.1\r\nHost: ${new URL(base2).host}\r\nOrigin: https://evil.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`),
  socketNoOrigin: await rawTo(`GET /org/t/x/live?k=ticket HTTP/1.1\r\nHost: ${new URL(base2).host}\r\nSec-Fetch-Site: same-origin\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`), // a browser always names the page a socket comes from
  socketElsewhere: await rawTo(`GET /index.html HTTP/1.1\r\nHost: ${new URL(base2).host}\r\nOrigin: ${base2}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`),
};
// …and a real page of another site, in a real browser, trying every way a page has
const other = await chromium.launch();
try {
  const tab = await (await other.newContext()).newPage();
  await tab.goto(upstream + '/foreign.html');
  foreign.page = await tab.evaluate(async to => {
    const tryFetch = (path, init) => fetch(to + path, init).then(r => r.type + ' ' + r.status, () => 'failed');
    const ws = await new Promise(done => { let w; try { w = new WebSocket(to.replace('http', 'ws') + '/org/t/x/live?k=ticket'); } catch (e) { return done('refused'); } w.onopen = () => done('open'); w.onmessage = () => done('message'); w.onerror = () => done('refused'); setTimeout(() => done('nothing'), 5000); });
    return { get: await tryFetch('/org/status', { mode: 'no-cors' }), post: await tryFetch('/org/t/x/push', { method: 'POST', mode: 'no-cors', body: '{}' }), cors: await tryFetch('/org/t/x/push', { method: 'POST', headers: { Authorization: 'Bearer stolen' }, body: '{}' }), ws };
  }, base2);
} finally { await other.close(); }
org.refusesOthers = orgSeen() === before && sockets.length === socketsBefore
  && foreign.otherOrigin === '200 the app' && foreign.otherOriginPost === 405 && foreign.noOrigin === '200 the app' && foreign.noOriginPost === 405 && foreign.sameSiteOnly === 405
  && foreign.otherHost === 'HTTP/1.1 405 Method Not Allowed' && foreign.socket === 'HTTP/1.1 404 Not Found' && foreign.socketNoOrigin === 'HTTP/1.1 404 Not Found' && foreign.socketElsewhere === 'HTTP/1.1 404 Not Found'
  && foreign.page.ws === 'refused' && foreign.page.cors === 'failed';
// Signing in to a team with the person's company: its page opens in the web browser, and the answer comes back through
// the app's own server to the page that asked, once, by the short hash of the sign-in's state in the address.
const sso = {}, refused = [];
{
const tagOf = state => cryptoN.createHash('sha256').update(state).digest('base64url').slice(0, 22), text = (path) => fetch(base2 + path).then(r => r.text());
const BACK = encodeURIComponent('https://vdex.crowmade.app/org/sso/callback/0123456789abcdef'), page = (state, more = '') => `https://login.acme.example/authorize?client_id=c&redirect_uri=${BACK}&state=${state}${more}`;
const lastOut = () => app2.evaluate(() => global.__vdexLastExternal || ''), ask = url => win2.evaluate(u => window.vdexDesktop.companySignIn(u), url);
const go = (url, as) => win2.evaluate(([u, k]) => { (window.__sso = window.__sso || {})[k] = window.vdexDesktop.companySignIn(u); }, [url, as]).then(() => new Promise(r => setTimeout(r, 200))), got = as => win2.evaluate(k => Promise.race([window.__sso[k], new Promise(r => setTimeout(() => r('waits'), 400))]), as);
await win2.evaluate(() => { window.__here = 1; }); const was = win2.url(), out0 = await lastOut();
for (const url of [page('s').replace('https:', 'http:'), page('s').replace('vdex.crowmade.app', 'evil.example'), page('s').replace('vdex.crowmade.app', 'vdex.crowmade.app.evil.example'), page('s').replace('%2Forg%2Fsso%2Fcallback%2F', '%2Fother%2F'), page(''), 'https://login.acme.example/authorize?state=s', 'javascript:alert(1)', 'file:///etc/passwd', '']) refused.push((await ask(url)).error);
sso.refusesOthers = refused.every(e => e === 'refused') && (await lastOut()) === out0;
sso.refusesOtherFrames = (await app2.evaluate(async ({ ipcMain, webContents }, url) => { const f = ipcMain._invokeHandlers.get('sso:open'), main = webContents.getAllWebContents()[0]; return (await f({ sender: main, senderFrame: { url: 'https://evil.example/', parent: null } }, url)).error; }, page('s'))) === 'refused';
await go(page('state-one'), 'one');
sso.opens = (await lastOut()) === page('state-one') && (await got('one')) === 'waits';
sso.wrong = /has expired/.test(await text(`/?sso=stolen.answer&n=${tagOf('another')}`)) && /has expired/.test(await text('/?sso=stolen.answer&n=')) && (await got('one')) === 'waits';
sso.oddAnswer = /has expired/.test(await text(`/?sso=${encodeURIComponent('<b>x</b>')}&n=${tagOf('state-one')}`)) && (await got('one')) === 'waits';
const done = await text(`/?sso=hand-back.key_1&n=${tagOf('state-one')}`);
sso.comesBack = /Almost done/.test(done) && /it is finishing your sign-in/.test(done) && !/hand-back/.test(done) && !/id="app"/.test(done) && JSON.stringify(await got('one')) === '{"sso":"hand-back.key_1"}';
const late = await text(`/?sso=hand-back.key_1&n=${tagOf('state-one')}`);
sso.once = /has expired/.test(late) && /choose Sign in with your company again/.test(late) && !/id="app"/.test(late);
await go(page('state-two'), 'two'); await go(page('state-three'), 'three');
sso.newPressReplaces = JSON.stringify(await got('two')) === '{"error":"replaced"}' && (await got('three')) === 'waits' && /has expired/.test(await text(`/?sso=x.denied&n=${tagOf('state-two')}`));
await win2.evaluate(() => window.vdexDesktop.cancelCompanySignIn());
sso.cancels = JSON.stringify(await got('three')) === '{"error":"cancelled"}' && /has expired/.test(await text(`/?sso=late.one&n=${tagOf('state-three')}`));
sso.windowStays = win2.url() === was && (await win2.evaluate(() => window.__here)) === 1;
await win2.evaluate(async () => { for (const p of ['/org/sso/finish', '/org/sso/start', '/org/auth/verify']) await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); });
const install = p => (seen.find(s => s.url === p) || {}).install; sso.installTag = !!install('/org/sso/finish') && install('/org/sso/finish') === install('/org/auth/verify') && install('/org/sso/start') === null;
// A page that is reloaded waits for nothing any more: the answer to its trip is not taken.
await go(page('state-five'), 'five'); const waited = (await got('five')) === 'waits'; await win2.reload(); await win2.waitForLoadState('domcontentloaded');
sso.reloadEnds = waited && (await lastOut()) === page('state-five') && /has expired/.test(await text(`/?sso=late.two&n=${tagOf('state-five')}`));
await app2.close(); standIn.close();
// …and with another program on the address the server sends the browser to: said, and nothing is opened
const squat = http.createServer((q, r) => r.end('another program')); await new Promise((res, rej) => { squat.once('error', rej); squat.listen(Number(new URL(base2).port), '127.0.0.1', res); });
const app3 = await electron.launch({ args: ['desktop/main.js', '--no-sandbox'], cwd: repo, env: { ...process.env, NODE_OPTIONS: '', VDEX_TEST_NO_BROWSER: '1', VDEX_ORG: '1', VDEX_LICENCE_SITE: upstream }, timeout: 60000 });
const win3 = await app3.firstWindow({ timeout: 60000 }); await win3.waitForLoadState('domcontentloaded');
sso.addressTaken = (await win3.evaluate(u => window.vdexDesktop.companySignIn(u), page('state-four'))).error === 'address_taken' && !(await app3.evaluate(() => global.__vdexLastExternal || '')).includes('state-four');
await app3.close(); squat.close();
}
const ssoOk = Object.values(sso).every(Boolean);
console.log((ssoOk ? 'PASS' : 'FAIL') + ' a company sign-in opens in the web browser and comes back once, to the page that asked; the window goes nowhere —', JSON.stringify({ sso, refused }));

// ---- The same, whole, with the organisation Worker itself (tests/org-harness.cjs) ----
// A person joins a team that takes its company's sign-in only: from the address step in the app's window, out to the web
// browser, back by the address the server sends the browser to, and on to the team. Only the company's own page is a
// stand-in (tests/org-mock-idp.cjs). The app has a profile of its own, so that no team stays in this computer's.
const whole = {}, story = {};
{
const need = createRequire(import.meta.url), { startOrg, ssoTeam } = need('./org-harness.cjs'), fs = await import('node:fs'), os = await import('node:os');
const home = fs.mkdtempSync(resolve(os.tmpdir(), 'vdex-desktop-')), server = await startOrg({ root: repo, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '3000' }, limits: { authStartMs: 0, ssoStartMs: 0, domainCheckMs: 0, policyCacheMs: 0 } });
let app4 = null, person = null;
try {
  const T = await ssoTeam(server, { only: true }), email = 'dee@' + T.domain; await server.hooks({ ent: true, seats: 20 });
  const asked = await T.ada.invite(email, ['bookings']); if (asked.res.status !== 200) throw new Error('not invited ' + JSON.stringify(asked.res));
  app4 = await electron.launch({ args: ['desktop/main.js', '--no-sandbox'], cwd: repo, env: { ...process.env, NODE_OPTIONS: '', XDG_CONFIG_HOME: home, VDEX_TEST_NO_BROWSER: '1', VDEX_ORG: '1', VDEX_LICENCE_SITE: server.url }, timeout: 60000 });
  const w = await app4.firstWindow({ timeout: 60000 }), errors = []; w.on('pageerror', e => errors.push(e.message)); await w.waitForLoadState('domcontentloaded');
  await w.evaluate(t => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('vdex-seen-version', '9999'); localStorage.setItem('logi-terms', t); localStorage.setItem('logi-lock-setup', 'skip'); }, TERMS_RECORD);
  await w.reload(); await w.waitForSelector('#rolodex .drum-btn', { timeout: 30000 }); whole.ownProfile = (await app4.evaluate(({ app }) => app.getPath('userData'))).startsWith(home);
  person = await chromium.launch(); const tab = await person.newPage();
  const sheet = () => w.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return s ? { title: s.getAttribute('aria-label'), text: s.querySelector('.sheet-body').innerText } : { title: '', text: '' }; }).catch(() => ({ title: '', text: '' }));
  const is = async (title, ms = 15000) => { const end = Date.now() + ms; for (;;) { const s = await sheet(); if (s.title === title) return s; if (Date.now() > end) throw new Error(`not at “${title}” but at ${JSON.stringify(s)}`); await new Promise(r => setTimeout(r, 80)); } };
  const tap = label => w.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click(), out = () => app4.evaluate(() => global.__vdexLastExternal || '');
  const COMPANY = 'Sign in with your company', WAITS = 'Finish in your web browser', CODE = 'Check your email, just this once', port = new URL(w.url()).port;
  await w.evaluate(() => { window.__here = 1; import('./js/org/first-use.js').then(m => m.open('join')); });
  await is('Join a team'); await w.fill('#org-email', email); await w.check('#org-agree'); await tap('Continue'); await is(COMPANY); T.as(email);
  // Refused at the company first: the browser is sent back with the reason, by the same road.
  T.idp.hostile = { error: 'access_denied' }; await tap(COMPANY); await is(WAITS); const one = await out(), no = await T.S.back(T.ada, one); T.idp.hostile = {};
  await tab.goto(no.to); story.no = [no.to, await tab.title(), await is('Your sign-in did not finish')];
  whole.refused = no.why === 'denied' && no.to.startsWith(`http://127.0.0.1:${port}/?sso=x.denied&n=`) && story.no[1] === 'Almost done' && /it was cancelled, or your company has not given you Vdex/.test(story.no[2].text);
  // Then let through. The answer to the first trip, brought again, is not this one's.
  await tap('Try again'); await is(WAITS); const two = await out(), yes = await T.S.back(T.ada, two);
  await tab.goto(no.to); const stale = await tab.title(); await tab.goto(yes.to); story.yes = [yes.to, stale, await tab.title(), await is(CODE)];
  whole.comesBack = two !== one && !!yes.h && yes.to === `http://127.0.0.1:${port}/?sso=${yes.h}&n=${cryptoN.createHash('sha256').update(new URL(two).searchParams.get('state')).digest('base64url').slice(0, 22)}` && stale === 'This sign-in has expired' && story.yes[2] === 'Almost done' && story.yes[3].text.includes(email);
  await tab.reload(); whole.once = (await tab.title()) === 'This sign-in has expired';
  const after = Date.now(); await tap('Send the code'); await w.waitForSelector('#org-code'); await w.fill('#org-code', (await T.S.code(email, after)) || ''); await tap('Continue'); await is('Waiting for your admin');
  const { joins } = (await T.ada.api('GET', `/t/${T.tid}/joins`)).body; await T.ada.sync(); const let_ = await T.ada.admit(joins.find(j => j.mid === asked.mid).req, 'admin');
  const team = await w.waitForFunction(() => window.vdexTeam && window.vdexTeam.team && { tid: window.vdexTeam.team.tid, mid: window.vdexTeam.team.me.mid }, null, { timeout: 30000 }).then(h => h.jsonValue());
  const token = await w.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'session')).token), claims = await T.S.payload(token); story.team = [let_.status, team, { ...claims, ah: '' }];
  whole.inTheTeam = team.tid === T.tid && team.mid === asked.mid && claims.via === 'sso' && claims.kind === 'desktop' && claims.tid === T.tid;
  whole.windowStays = (await w.evaluate(() => window.__here)) === 1 && errors.length === 0; story.errors = errors;
} catch (e) { whole.finished = false; story.crash = String((e && e.stack) || e); } finally { if (person) await person.close().catch(() => {}); if (app4) await app4.close().catch(() => {}); await server.stop(); fs.rmSync(home, { recursive: true, force: true }); }
}
const wholeOk = Object.values(whole).every(Boolean);
console.log((wholeOk ? 'PASS' : 'FAIL') + ' against the organisation Worker itself: from the app\'s window to the company and back by the address the server gives, into the team —', JSON.stringify({ whole, ...(wholeOk ? {} : { story }) }));
const orgOk = Object.values(org).every(Boolean);
console.log((orgOk ? 'PASS' : 'FAIL') + ' switched on, the desktop app passes its own page\'s /org/ requests and live connection to the organisation\'s server, and nothing else from anywhere —', JSON.stringify({ org, own, pushed, live, sockets, foreign, policy2 }));
const ok = orgOffOk && orgOk && ssoOk && wholeOk && licenceOk && signinOk && priceOk && deletionOk && browserOk && oddOk && childOk && /^http:\/\/localhost:4783\d\/$/.test(info.url) && info.bridge && info.state === 'dev' && info.serviceWorkers === 0 && bad.length === 0;
console.log((ok ? 'PASS' : 'FAIL') + ' desktop app launches, serves locally, exposes the update bridge, keeps no service worker, no errors —', JSON.stringify(info), bad.join(' | '));
process.exit(ok ? 0 : 1);
