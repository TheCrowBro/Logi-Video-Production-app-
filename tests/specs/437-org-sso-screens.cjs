// Vdex for Organisations, signing in with the company on a member's own device (B6), web and Android: the address step
// that asks first and falls back to the emailed code in the same press; the step that says where the person will sign in;
// the way out and back, through the PIN too; the first time's code; another account than the one typed; signing in again;
// a sign-in left half-way, or started somewhere else; and the words for everything that can go wrong. Real devices
// against the organisation Worker in workerd, with a stand-in for the company's provider (tests/org-sso.cjs). What is
// said here is what a person reads, so the words are held to it.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs')), { acceptTerms } = require(path.join(REPO, 'tests/helpers.cjs'));
const { mockIdp } = require(path.join(REPO, 'tests/org-mock-idp.cjs')), { resolver, companySignIn } = require(path.join(REPO, 'tests/org-sso.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };
const PIN = '246813', DAY = 86400e3;

let n = 0;
// A person's device, on Vdex and nothing more.
async function phone(browser, srv, { width = 360, tour = 'done', sw = 'allow' } = {}) {
  const ip = '10.37.0.' + (++n), ctx = await browser.newContext({ viewport: { width, height: 780 }, serviceWorkers: sw, extraHTTPHeaders: { 'X-Test-IP': ip } }), d = { ctx, ip, errors: [], asked: [], starts: [], out: [] };   // (starts: what it sent to start a company sign-in; out: where its own sign-in was refused)
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  if (tour) await ctx.addInitScript(t => { try { localStorage.setItem('logi-tour', t); } catch (e) {} }, tour);
  await ctx.addInitScript(acceptTerms());
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org/')) d.asked.push(u.pathname); if (u.pathname === START) d.starts.push(q.postDataJSON()); });
  ctx.on('response', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org/') && q.status() === 401) d.out.push(u.pathname); });
  if (srv) await srv.browser(d);
  d.page = await ctx.newPage(); d.page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  return d;
}
const go = async (d, at = '') => { await d.page.goto('about:blank'); await d.page.goto(URL0 + at); };
const look = d => d.page.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [], said: s && s.querySelector('.org-say') ? s.querySelector('.org-say').textContent : '', main: s && s.querySelector('.btn.primary') ? s.querySelector('.btn.primary').innerText : '', wide: document.documentElement.scrollWidth > innerWidth + 1, focus: !!s && s.contains(document.activeElement), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), space: localStorage.getItem('logi-space') }; });
const is = async (d, title, ms = 20000) => { const end = Date.now() + ms; let s; for (;;) { try { s = await look(d); } catch { s = {}; } if (s.title === title || Date.now() > end) return s; await sleep(60); } };
const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const note = d => d.page.evaluate(async () => { const idb = await import('./js/org/idb.js'); return (await idb.exists()) ? (await (await idb.open()).get('meta', 'ssoGoing')) || null : null; });
const setNote = (d, more) => d.page.evaluate(async m => { const db = await (await import('./js/org/idb.js')).open(), g = await db.get('meta', 'ssoGoing'), now = Date.now(); await db.put('meta', 'ssoGoing', { ...g, ...m, ...(m.until ? { until: now + m.until } : {}), ...(m.back ? { back: now + m.back } : {}) }); }, more);
// Everything the server says here is the server's own, but for what one that works cannot be brought to say: that it is
// broken, not there yet or too busy, that something in between answers for it, that no answer comes. Those are put on one path,
// one after another; the last one stays. → a way to take it off.
const answers = async (d, what, ...list) => { const at = u => u.pathname === what, f = q => { const a = list.length > 1 ? list.shift() : list[0]; f.n++; return a === 'cut' ? q.abort() : a === 'hold' ? undefined : a === 'pass' ? q.fallback() : q.fulfill({ status: a[0], contentType: typeof a[1] === 'string' ? 'text/html' : 'application/json', body: typeof a[1] === 'string' ? a[1] : JSON.stringify(a[1]) }); }; f.n = 0; await d.ctx.route(at, f); return { off: () => d.ctx.unroute(at, f), n: () => f.n }; };
const START = '/org/sso/start', FINISH = '/org/sso/finish';
const inTeam = (d, email) => until(() => d.page.evaluate(e => { const t = localStorage.getItem('logi-space') && window.vdexTeam && window.vdexTeam.team; return !!t && (!e || t.member(t.me.mid).email === e); }, email), 25000);
const COMPANY = 'Sign in with your company', CODE = 'Check your email, just this once', BAD = 'Your sign-in did not finish';
// The address step, filled in and pressed.
async function address(d, email, at = '#team=join') { await go(d, 'index.html' + at); await is(d, 'Join a team'); await d.page.fill('#org-email', email); await d.page.check('#org-agree'); await tap(d, 'Continue'); }

(async () => {
  let org = null, browser = null;
  try {
    const dns = resolver(), idp = mockIdp({ provider: 'okta', domain: 'acme.example' });
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100 }, outbound: async r => (await dns.handle(r.clone())) || idp.handle(r) });
    browser = await chromium.launch();
    const ada = await B.device(browser, '7'); await B.startTeam(org, ada, 'ada@acme.example');
    const srv = await companySignIn({ org, admin: ada, idp, dns, domain: 'acme.example' }), host = new URL(idp.at.authorize).host;
    await org.hooks({ ent: true, seats: 60 });
    const invite = (email, more = {}) => ada.page.evaluate(a => O.team.admin.invite(a), { email, name: email.split('@')[0], pages: ['bookings'], mail: false, ...more });
    const letIn = () => until(() => ada.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* again */ } const w = [...O.team._.waiting.values()]; for (const req of w) await O.team.admin.admit(req); await O.settle(); return w.length; }), 20000);
    const as = (email, sub = email) => { idp.person = { sub, email, authTime: Date.now() - 60e3, claims: {} }; idp.hostile = {}; };
    let r, s;

    /* -------------------------------------------- the words cover the reasons -------------------------------------------- */
    const W = await import(path.join(ROOT, 'js/org/company-words.js')), { WHY } = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs'));
    const own = ['unknown', 'off', 'primary', 'sso-relink', 'clock', 'link-expired', 'sso-only', 'held', 'port-taken', 'browser-late', 'no-window'];
    ok('there are words for every reason the server can give, and for no other', JSON.stringify(Object.keys(W.SSO_WORDS).sort()) === JSON.stringify([...new Set([...WHY, ...own])].sort()), Object.keys(W.SSO_WORDS).filter(k => ![...WHY, ...own].includes(k)));
    ok('…each in plain words with a way on, none of them its code name', Object.entries(W.SSO_WORDS).every(([k, w]) => /\.$/.test(w.text) && ['again', 'fresh', 'other', 'code', 'company', 'close'].includes(w.next) && !(k.includes('-') && w.text.includes(k))) && W.ssoSay('nothing-known') === null);
    ok('…and a setup that has broken says how the one person who can still get in puts it right', /Only an admin can put this right: tell them\. If you are the team’s primary admin, use an email code to sign in and put it right\./.test(W.SSO_WORDS['client-refused'].text));

    /* -------------------------------------------- the emailed code as before -------------------------------------------- */
    await invite('out@other.example'); await invite('jo@acme.example');
    const out = await phone(browser, srv); let after = Date.now();
    await address(out, 'out@other.example'); s = await is(out, 'Check your email');
    ok('an address whose domain has no company sign-in: one press, and the emailed code as before', s.title === 'Check your email' && srv.starts.length === 1 && !!(await org.codeFor('out@other.example', { after })), s);
    ok('…and asking kept nothing on the device: its keys are made when it signs in', await out.page.evaluate(async () => !(await (await import('./js/org/idb.js')).exists())));
    let few = await answers(out, '/org/auth/start', [429, { error: 'busy', why: 'codes', retry: 6 * 3600e3 }]); await address(out, 'out@other.example'); r = await until(async () => { const v = await look(out); return v.said && v; }); await few.off();
    ok('one internet connection that has had its day’s codes is told that, and to use another, not to wait a minute', !!r && /This internet connection has asked for all the codes it can in one day\. Try again on another connection, such as mobile data, or tomorrow\./.test(r.said), r);
    const jo = await phone(browser, srv);
    for (const [say, answer] of [['is not ready', r1 => r1.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not-ready"}' })], ['does not know the question', r1 => r1.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not-found"}' })], ['breaks', r1 => r1.fulfill({ status: 500, contentType: 'text/html', body: 'x' })], ['never answers', () => {}], ['names an address that is not https', r1 => r1.fulfill({ status: 200, contentType: 'application/json', body: '{"sso":true,"url":"javascript:alert(1)","host":"acme.example"}' })]]) {
      const at = u => u.pathname === '/org/sso/start'; await jo.ctx.route(at, answer); after = Date.now();
      await address(jo, 'jo@acme.example'); s = await is(jo, 'Check your email');
      ok(`the server ${say}: the code goes out in the same press`, s.title === 'Check your email' && !!(await org.codeFor('jo@acme.example', { after })), s);
      await jo.ctx.unroute(at, answer);
    }

    /* -------------------------------------------- a first time, whole -------------------------------------------- */
    as('jo@acme.example'); const mails = org.mail.length, before = srv.finishes.length;
    await address(jo, 'jo@acme.example'); s = await is(jo, COMPANY);
    ok('a domain with company sign-in: the step says whose sign-in it is and where the person will be sent', s.title === COMPANY && s.text.includes('acme.example') && s.text.includes(host) && /An admin of your team lets this device in/.test(s.text), s);
    ok('…with the emailed code and another address beside it; at 360 px nothing runs over the edge, and the step has the focus', JSON.stringify(s.buttons) === JSON.stringify([COMPANY, 'Email me a code instead', 'Use another address']) && !s.wide && s.focus, s);
    await sleep(1500);
    ok('…and Vdex does not go there by itself', srv.away.length === 0 && (await is(jo, COMPANY)).title === COMPANY && (await note(jo)) === null);
    await tap(jo, COMPANY); s = await is(jo, CODE);
    const q = srv.away[0] && srv.away[0].searchParams, b0 = srv.starts.at(-1);
    ok('the press opens the provider’s own address, asked for at that moment, signed by this device', srv.away.length === 1 && srv.away[0].host === host && q.get('login_hint') === 'jo@acme.example' && b0.back === 'web' && b0.device.did === (await jo.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'device')).did)), String(srv.away[0]));
    ok('back in Vdex: the company says who it is; the first time an emailed code is needed too, and none is mailed yet', s.title === CODE && /Your company signed you in as jo@acme\.example/.test(s.text) && s.buttons.includes('Send the code') && s.buttons.includes('Use another account') && org.mail.length === mails, s);
    ok('…the hand-back has left the address bar', !(await jo.page.evaluate(() => location.href)).includes('sso') && srv.last.includes('#team=sso.'));
    after = Date.now(); await tap(jo, 'Send the code'); await jo.page.waitForSelector('#org-code');
    r = await jo.page.evaluate(() => { const i = document.getElementById('org-code'); return [i.autocomplete, i.inputMode, document.activeElement === i]; });
    ok('Send the code: the box for it, for one-time codes and digits, with the focus', JSON.stringify(r) === JSON.stringify(['one-time-code', 'numeric', true]), r);
    await jo.page.fill('#org-code', '12'); await tap(jo, 'Continue'); await until(async () => (await look(jo)).said);
    const asked0 = srv.finishes.length; s = await look(jo);
    const code = await until(() => srv.codeFor('jo@acme.example', { after })), wrong = code === '111111' ? '222222' : '111111';
    await jo.page.fill('#org-code', wrong); await tap(jo, 'Continue'); r = await until(async () => /not right/.test((await look(jo)).said) && look(jo));
    ok('too few digits are not sent; a wrong code is said under the box', /Type the 6 digits/.test(s.said) && srv.finishes.length === asked0 + 1 && r && r.said === 'That code is not right. Check the email and type it again.', [s.said, r]);
    // The page is opened again here, as when a phone has put Vdex away to show the email.
    await go(jo); s = await is(jo, CODE);
    ok('Vdex opened again at this point carries on where it was: the box for the code', s.title === CODE && await jo.page.isVisible('#org-code'), s);
    await jo.page.fill('#org-code', code.slice(0, 3) + ' ' + code.slice(3)); await tap(jo, 'Continue'); s = await is(jo, 'Waiting for your admin');
    ok('the code, typed with a space, signs in and joins at once: the wait for an admin, with the safety code', s.title === 'Waiting for your admin' && /Your company has said who you are\. Your admin still lets each new device in\./.test(s.text) && /\d{5}/.test(s.text), s);
    ok('…the note of the trip is gone', (await note(jo)) === null);
    await letIn(); r = await inTeam(jo);
    ok('the admin lets the device in, and the team opens', !!r, await look(jo));
    const jomid = await jo.page.evaluate(() => window.vdexTeam.team.me.mid);
    r = await jo.page.evaluate(async () => { const v = await (await (await import('./js/org/idb.js')).open()).get('meta', 'session'); return { token: v.token, email: v.email }; }); const pl = (await org.fetch('/_test/token', { method: 'POST', body: { token: r.token } })).body.payload;
    ok('the sign-in kept is a company one: good for this team only, with the address the company gave', r.email === 'jo@acme.example' && pl.via === 'sso' && pl.tid === srv.tid, [r.email, pl]);

    /* -------------------------------------------- signing in again -------------------------------------------- */
    const signOut = d => d.page.evaluate(async () => { (await import('./js/org/api.js')).signOut(); });
    // (once a visit Vdex asks by itself; after that the person opens it, as from Account)
    const again = async d => { await until(async () => !(await d.page.evaluate(async () => (await import('./js/org/api.js')).session())) , 5000); await sleep(1200); if ((await look(d)).title === 'Sign in again' && !(await d.page.$('#org-email'))) await tap(d, 'Sign in again'); else await d.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); }); await is(d, COMPANY, 6000); };   // (no press: the address is asked about as the sheet opens)
    await signOut(jo); await again(jo); s = await is(jo, COMPANY);
    ok('signing in again asks the same way, with nothing said of a first time', s.title === COMPANY && !/first time/.test(s.text) && s.text.includes(host), s);
    let sent = srv.finishes.length; srv.lose = 1; const mail1 = org.mail.length;
    await tap(jo, COMPANY); r = await until(async () => /You are signed in to .* again/.test((await look(jo)).toast) && look(jo), 25000);
    ok('back from the company the team is signed in to again, with no code, though the first answer was lost on its way', !!r && srv.finishes.length === sent + 2 && org.mail.length === mail1 && r.title === '', [r, srv.finishes.length - sent]);
    ok('…nobody was asked to “sign in again” over it', !/Sign in again/.test((await look(jo)).title));

    // Another person of the company, on this device.
    await invite('sam@acme.example'); await signOut(jo); as('sam@acme.example');
    await again(jo); await is(jo, COMPANY); await tap(jo, COMPANY); s = await is(jo, 'Another account');
    ok('another person of the company on this device: told who is who, and not signed in', s.title === 'Another account' && s.text.includes('sam@acme.example') && s.text.includes('jo@acme.example') && await jo.page.evaluate(async () => !(await (await import('./js/org/api.js')).session())), s);
    as('jo@acme.example'); await tap(jo, 'Try again'); r = await until(async () => /signed in to .* again/.test((await look(jo)).toast), 20000);
    ok('…Try again asks the company for another account, and signs the right one in', !!r && srv.away.at(-1).searchParams.get('prompt') === 'login', String(srv.away.at(-1)));

    // Signed in at the company longer ago than the team allows, by a provider that does not heed being asked.
    await ada.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'); await S.set(O.team, 7); });
    const seven = await org.fetch('/org/t/' + srv.tid + '/policy', { token: await ada.page.evaluate(async () => (await O.api.session()).token), headers: { 'X-Org-Reads': '10' } });
    if (seven.body.session === 7) {
      await signOut(jo); as('jo@acme.example'); idp.person.authTime = Date.now() - 8 * DAY; idp.hostile = { ignoresMaxAge: true };
      const trips = srv.away.length; await again(jo); await is(jo, COMPANY); await tap(jo, COMPANY); s = await is(jo, BAD, 25000);
      ok('signed in there too long ago: Vdex asks for a fresh sign-in by itself once, and no more', srv.away.length === trips + 2 && srv.away.at(-1).searchParams.get('prompt') === 'login' && s.title === BAD && /tell your admin/.test(s.text), [srv.away.length - trips, s]);
      idp.hostile = {}; await tap(jo, 'Try again'); r = await until(async () => /signed in to .* again/.test((await look(jo)).toast), 20000);
      ok('…and with a real one there, in', !!r, await look(jo));
    } else ok('the team’s session is 7 days', false, seven.body);

    // Through the PIN, and a hand-back that waits behind it.
    await signOut(jo);
    await jo.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN); await again(jo); await is(jo, COMPANY); sent = srv.finishes.length; await tap(jo, COMPANY);
    await jo.page.waitForSelector('.lock'); await sleep(1200);
    ok('back behind the PIN: nothing is asked of the server until it is typed', srv.finishes.length === sent && srv.last.includes('#team=sso.'));
    await jo.page.keyboard.type(PIN); await jo.page.waitForFunction(() => !document.querySelector('.lock')); r = await until(async () => /signed in to .* again/.test((await look(jo)).toast), 25000);
    ok('…then the sign-in finishes', !!r && srv.finishes.length === sent + 1, await look(jo));

    /* -------------------------------------------- half-way -------------------------------------------- */
    const kim = await phone(browser, srv); as('kim@acme.example'); await invite('kim@acme.example'); srv.stay = true;
    await address(kim, 'kim@acme.example', '?src=play#team=join'); await is(kim, COMPANY); await tap(kim, COMPANY); await kim.page.waitForFunction(() => document.title === 'Company'); srv.stay = false;
    ok('the Google Play app says it is Android’s', srv.starts.at(-1).back === 'android' && srv.starts.at(-1).device.kind === 'play', srv.starts.at(-1));
    await go(kim); s = await is(kim, COMPANY);
    ok('somebody who comes back with nothing is told so, and can go on', s.title === COMPANY && s.text.includes('You came back before the sign-in finished. Nothing was changed.') && s.text.includes(host) && s.buttons.includes('Email me a code instead'), s);
    await go(kim); await kim.page.waitForSelector('#rolodex .drum-btn'); await sleep(2500);
    ok('…once for each trip', (await look(kim)).title === '', await look(kim));
    // The provider's answer to that same trip still counts.
    await kim.page.goto('about:blank'); await kim.page.goto(String(srv.away.at(-1))); s = await is(kim, CODE);
    ok('…and the answer to it, when it comes after all, is still taken', s.title === CODE, s);
    after = Date.now(); await tap(kim, 'Email me a code instead'); s = await is(kim, 'Check your email');
    ok('the emailed code is there at every step, and lets go of the trip', !!(await org.codeFor('kim@acme.example', { after })) && s.title === 'Check your email' && (await note(kim)) === null, s);

    // A form left open underneath.
    await address(kim, 'kim@acme.example'); await is(kim, COMPANY); const trips = srv.away.length;
    await kim.page.evaluate(() => { const f = document.createElement('div'); f.className = 'sheet-back'; f.dataset.keeps = ''; f.id = 'form-under'; f.style.display = 'none'; document.body.prepend(f); });
    await tap(kim, COMPANY); r = await until(async () => (await look(kim)).said);
    ok('with a form left open underneath, Vdex does not leave the page', !!r && /Save or close what you are writing first/.test((await look(kim)).said) && srv.away.length === trips, await look(kim));
    await kim.page.evaluate(() => document.getElementById('form-under').remove());

    /* -------------------------------------------- somebody else's, and the wrong place -------------------------------------------- */
    const pat = await phone(browser, srv); await pat.page.goto(URL0); await pat.page.waitForSelector('#rolodex .drum-btn'); sent = srv.finishes.length;
    await go(pat, 'index.html' + srv.last.slice(srv.last.indexOf('#'))); s = await is(pat, COMPANY);
    ok('a hand-back on a device that started nothing: said in words, and nothing is asked of the server', s.title === COMPANY && /started in another window or app/.test(s.text) && /If you did not start it, close this: nobody has been signed in\./.test(s.text) && JSON.stringify(s.buttons) === '["Close"]' && srv.finishes.length === sent, s);
    ok('…nor is the hand-back shown, or anything kept', !s.text.includes(srv.last.split('sso.')[1]) && await pat.page.evaluate(async () => !(await (await import('./js/org/idb.js')).exists())));

    /* -------------------------------------------- another address than the one typed -------------------------------------------- */
    as('lee@acme.example'); await invite('lee@acme.example'); let mailed = Date.now();
    await address(pat, 'pat@acme.example'); await is(pat, COMPANY); await tap(pat, COMPANY); s = await is(pat, 'Another address');
    ok('the company names another address than the one typed: said first, with nothing mailed', s.title === 'Another address' && s.text.includes('lee@acme.example') && s.text.includes('not pat@acme.example') && s.main === 'Use another account' && s.buttons.includes('Carry on as lee@acme.example') && !(await srv.codeFor('lee@acme.example', { after: mailed })), s);
    await tap(pat, 'Carry on as'); await pat.page.waitForSelector('#org-code'); const lcode = await until(() => srv.codeFor('lee@acme.example', { after: mailed }));
    ok('…Carry on mails the code to the address the company gave', !!lcode && (await look(pat)).text.includes('lee@acme.example'));
    await pat.page.fill('#org-code', lcode); await tap(pat, 'Continue'); s = await is(pat, 'Waiting for your admin'); await letIn(); r = await inTeam(pat, 'lee@acme.example');
    ok('…and that member joins', r, s);

    /* -------------------------------------------- a join link, across the trip and the PIN -------------------------------------------- */
    as('max@acme.example'); const inv = await invite('max@acme.example', { link: true }), max = await phone(browser, srv);
    await go(max); await max.page.waitForSelector('#rolodex .drum-btn'); await max.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN);
    const unlock = async d => { await d.page.waitForSelector('.lock'); await d.page.keyboard.type(PIN); await d.page.waitForFunction(() => !document.querySelector('.lock')); };
    await go(max, 'index.html' + inv.link.slice(inv.link.indexOf('#'))); await unlock(max); await is(max, 'Join a team'); await max.page.fill('#org-email', 'max@acme.example'); await max.page.check('#org-agree'); await tap(max, 'Continue'); s = await is(max, COMPANY);
    ok('with a join link, nothing is said of an admin letting the device in: the link does', s.title === COMPANY && !/lets this device in/.test(s.text), s);
    await tap(max, COMPANY); await unlock(max); await is(max, CODE); r = await max.page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
    ok('…the link is kept sealed on the way, never in the page’s open storage', !r.includes(inv.link.slice(-20)));
    after = Date.now(); await tap(max, 'Send the code'); await max.page.waitForSelector('#org-code'); await max.page.fill('#org-code', await until(() => srv.codeFor('max@acme.example', { after }))); await tap(max, 'Continue');
    r = await inTeam(max, 'max@acme.example');
    ok('…and it lets the device in after the trip and the PIN', !!r, await look(max));

    /* -------------------------------------------- what goes wrong -------------------------------------------- */
    const zoe = await phone(browser, srv); await invite('zoe@acme.example');
    const trip = async (email = 'zoe@acme.example') => { await address(zoe, email); await is(zoe, COMPANY); await tap(zoe, COMPANY); };
    as('zoe@acme.example'); idp.hostile = { error: 'access_denied' }; await trip(); s = await is(zoe, BAD);
    ok('refused at the company: said, with a way on and the emailed code; the provider’s own words are nowhere', s.title === BAD && /it was cancelled, or your company has not given you Vdex/.test(s.text) && s.main === 'Try again' && s.buttons.includes('Email me a code instead') && s.buttons.includes('Close') && !/words of its own/.test(await zoe.page.content()) && !s.wide, s);
    idp.hostile = {}; await tap(zoe, 'Try again'); s = await is(zoe, CODE);
    ok('…Try again goes there again', s.title === CODE, s);
    await tap(zoe, 'Send the code'); await zoe.page.waitForSelector('#org-code');
    for (let i = 0; i < 2; i++) { await tap(zoe, 'Send a new code'); r = await until(async () => /new code is on its way/.test((await look(zoe)).said)); await sleep(100); await zoe.page.evaluate(() => { document.querySelector('.org-say').textContent = ''; }); }
    await tap(zoe, 'Send a new code'); s = await until(async () => { const v = await look(zoe); return v.said && v; });
    ok('three codes for one sign-in and no more: said, with the box still there for the last one', !!r && s && /That was the last code for this sign-in/.test(s.said) && await zoe.page.isVisible('#org-code'), s);
    as('zoe@gmail.example'); await trip(); s = await is(zoe, BAD);
    ok('an account at another domain: Use another account first, and a word for the admin', s.main === 'Use another account' && /work address/.test(s.text) && /Tell your admin: domain/.test(s.text), s);
    as('nobody@acme.example'); await trip(); s = await is(zoe, BAD);
    ok('the company still has somebody else signed in, whom nobody invited: who is who, and another account first; Try again, which would only bring them back, is not there', /signed you in as nobody@acme\.example, not zoe@acme\.example\. nobody@acme\.example is not invited to a team on Vdex yet/.test(s.text) && s.main === 'Use another account' && s.buttons.includes('Copy the address') && !s.buttons.includes('Try again') && !s.wide, s);
    as('zoe@acme.example'); await tap(zoe, 'Use another account'); s = await is(zoe, CODE);
    ok('…and that goes to the company with the choice of an account, and on as the right person', s.title === CODE && srv.away.at(-1).searchParams.get('prompt') === 'login', [s, String(srv.away.at(-1))]);
    as('nobody@acme.example'); await trip('nobody@acme.example'); s = await is(zoe, BAD);
    ok('an address nobody invited: which one, and Copy the address', /nobody@acme\.example is not invited to a team on Vdex yet/.test(s.text) && s.buttons.includes('Copy the address') && s.main === 'Close', s);
    as('ada@acme.example'); await trip(); s = await is(zoe, BAD);
    ok('the primary admin’s company account on somebody’s device: said, with whose it was, another account first and the emailed code there', /signed you in as ada@acme\.example, not zoe@acme\.example/.test(s.text) && s.main === 'Use another account' && s.buttons.includes('Email me a code instead'), s);
    await trip('ada@acme.example'); s = await is(zoe, BAD);
    ok('the primary admin’s own new device: an emailed code instead', /You are your team’s primary admin/.test(s.text) && s.main === 'Email me a code instead', s);
    let ans;
    as('jo@acme.example', 'a-different-account'); await trip(); s = await is(zoe, BAD);
    ok('somebody else’s address with another company account: who is who', /signed you in as jo@acme\.example, not zoe@acme\.example/.test(s.text) && s.main === 'Use another account', s);
    await trip('jo@acme.example'); s = await is(zoe, BAD);
    ok('another company account than the one linked to that address: stopped, and who can unlink it', /Your company account has changed/.test(s.text) && /Ask an admin to unlink you/.test(s.text), s);
    as('zoe@acme.example'); await address(zoe, 'zoe@acme.example'); await is(zoe, COMPANY); await srv.off(); await tap(zoe, COMPANY); s = await is(zoe, BAD);
    ok('company sign-in turned off meanwhile: said, and the emailed code first', /not using company sign-in just now/.test(s.text) && s.main === 'Email me a code instead', s);
    await srv.on();
    for (const [w, want] of [['<img src=x onerror=alert(1)>', 'unknown'], ['constructor', 'unknown'], ['expired', '']]) {
      srv.stay = true; await address(zoe, 'zoe@acme.example'); await is(zoe, COMPANY); await tap(zoe, COMPANY); await zoe.page.waitForFunction(() => document.title === 'Company'); srv.stay = false;
      await go(zoe, 'index.html#team=sso.x.' + encodeURI(w)); s = await is(zoe, BAD);
      ok(`a reason in the address (${w.slice(0, 12)}…) is only ever one Vdex knows, and nothing of it is drawn`, s.title === BAD && (want ? s.text.includes('Tell your admin: ' + want) : /took too long/.test(s.text)) && !(await zoe.page.$('.sheet img')), s);
    }
    const down = u => u.pathname === '/org/sso/start', cut = q1 => q1.abort(); await zoe.ctx.route(down, cut); await tap(zoe, 'Try again'); r = await until(async () => (await look(zoe)).said);
    ok('no connection: said, and the step stays', !!r && /could not reach its server/.test((await look(zoe)).said), await look(zoe));
    await zoe.ctx.unroute(down, cut);

    /* -------------------------------------------- a sign-in that waits, and what comes meanwhile -------------------------------------------- */
    const ana = await phone(browser, srv); as('ana@acme.example'); await invite('ana@acme.example');
    const out1 = async (d = ana, email = 'ana@acme.example') => { srv.stay = true; await address(d, email); await is(d, COMPANY); await tap(d, COMPANY); await d.page.waitForFunction(() => document.title === 'Company'); srv.stay = false; };
    const answer = async (d = ana) => { await d.page.goto('about:blank'); await d.page.goto(String(srv.away.at(-1))); };
    await address(ana, 'ana@acme.example'); await is(ana, COMPANY); const gone = srv.away.length;
    const moved = mockIdp({ provider: 'okta', domain: 'acme.example' }), newHost = new URL(moved.at.authorize).host; await srv.on(moved); await tap(ana, COMPANY); s = await until(async () => { const v = await look(ana); return /has moved/.test(v.text) && v; }); await srv.on();
    ok('the company’s sign-in is at another address by the time of the press: that is said first, and nothing is opened', s && s.text.includes(newHost) && srv.away.length === gone && ana.page.url().startsWith(URL0), s || ana.page.url());
    ans = await answers(ana, FINISH, [500, 'x'], [429, { error: 'busy' }], [503, { error: 'not-ready' }], [200, '<h1>Sign in to the wifi</h1>'], 'pass'); await tap(ana, COMPANY); await until(async () => (await look(ana)).text.includes(host)); await tap(ana, COMPANY);   // (it is back where it was, which is said again)
    await is(ana, 'Signing you in'); await sleep(8300); s = await look(ana);
    ok('the server breaking, busy or not ready, or a page from something in between: Vdex goes on trying, says so after a while, and offers an emailed code', s.title === 'Signing you in' && /taking longer than usual\. Vdex is still trying\./.test(s.text) && s.buttons.includes('Email me a code instead') && s.buttons.includes('Close'), s);
    s = await is(ana, CODE); await ans.off();
    ok('…and gets there, on the same trip', s.title === CODE && ans.n() === 5, [s, ans.n()]);
    ans = await answers(ana, FINISH, 'cut'); await address(ana, 'ana@acme.example'); await is(ana, COMPANY); await tap(ana, COMPANY); await is(ana, 'Signing you in'); await sleep(8300);
    const noCode = await answers(ana, '/org/auth/start', 'cut'); await tap(ana, 'Email me a code instead'); r = await until(async () => /could not reach its server/.test((await look(ana)).said)); const n1 = ans.n(); r = r && await until(() => ans.n() > n1, 8000); await noCode.off();
    ok('…an emailed code that cannot be sent then is said, and the trying goes on', !!r, await look(ana));
    await until(async () => (await look(ana)).buttons.includes('Email me a code instead'), 10000); await tap(ana, 'Email me a code instead'); s = await is(ana, 'Check your email'); const n2 = ans.n(); await sleep(3500);
    ok('…and one that is sent ends it', s.title === 'Check your email' && ans.n() <= n2 + 1 && (await note(ana)) === null && (await look(ana)).title === 'Check your email', [n2, ans.n()]); await ans.off();

    ans = await answers(ana, FINISH, 'hold'); await address(ana, 'ana@acme.example'); await is(ana, COMPANY); await tap(ana, COMPANY); await is(ana, 'Signing you in'); await until(() => ans.n() === 1); await ans.off(); await go(ana); s = await is(ana, CODE);
    ok('Vdex opened again while it was signing in: it carries on with the answer it had', s.title === CODE, s);
    after = Date.now(); await tap(ana, 'Send the code'); await ana.page.waitForSelector('#org-code'); s = await look(ana);
    ok('the step says from when its 15 minutes count', /within 15 minutes of signing in with your company/.test(s.text), s);
    const acode = await until(() => srv.codeFor('ana@acme.example', { after })), kept = (await note(ana)).h;
    for (const [what, at, asks] of [['the same answer again', 'x.used', 0], ['any other failure', 'x.off', 0], ['the end of somebody’s test', 't', 0], ['a hand-back that is nobody’s', 'junk', 1]]) {
      sent = srv.finishes.length; await go(ana, 'index.html#team=sso.' + at); await ana.page.waitForSelector('#org-code', { timeout: 15000 }).catch(() => {}); s = await look(ana);
      ok(`at the code step, ${what} in the address ends nothing: the box is still there`, s.title === CODE && await ana.page.isVisible('#org-code') && ((await note(ana)) || {}).h === kept && srv.finishes.length === sent + asks, [s, srv.finishes.length - sent]);
    }
    await ana.page.fill('#org-code', acode); await tap(ana, 'Continue'); s = await is(ana, 'Waiting for your admin');
    ok('…and the code that was mailed still signs in', s.title === 'Waiting for your admin', s);
    await tap(ana, 'Cancel my request'); await is(ana, '');

    const bo = await phone(browser, srv); as('bo@acme.example'); await invite('bo@acme.example');
    for (const [what, at, says] of [['a failure', 'x.off', /not using company sign-in just now/], ['a hand-back that is nobody’s', 'junk', /took too long/]]) {
      await out1(bo, 'bo@acme.example'); await go(bo, 'index.html#team=sso.' + at); s = await is(bo, BAD); await answer(bo); r = await is(bo, CODE);
      ok(`while the person is at the company, ${what} opened from anywhere is said, and the true answer still counts`, says.test(s.text) && r.title === CODE, [s, r]);
    }
    await out1(bo, 'bo@acme.example'); await bo.page.goto(URL0); await is(bo, COMPANY); await setNote(bo, { until: -1000 }); sent = srv.finishes.length; await answer(bo); s = await is(bo, BAD);
    ok('an answer that comes when the trip’s 15 minutes are over: said, and nothing is asked of the server', /took too long/.test(s.text) && srv.finishes.length === sent && (await note(bo)) === null, [s, srv.finishes.length - sent]);
    await out1(bo, 'bo@acme.example'); await bo.page.goto(URL0); await is(bo, COMPANY); await setNote(bo, { until: -1000, h: 'x', back: -1000 }); await go(bo); await bo.page.waitForSelector('#rolodex .drum-btn'); await until(async () => (await note(bo)) === null); sent = srv.finishes.length; await sleep(1500);
    ok('…and one that was left till then is let go of at the next start, without a word', (await look(bo)).title === '' && (await note(bo)) === null && srv.finishes.length === sent, await look(bo));
    await out1(bo, 'bo@acme.example'); await bo.page.goto(URL0); await is(bo, COMPANY); await setNote(bo, { h: 'x', back: -292e3 }); ans = await answers(bo, FINISH, 'cut'); await go(bo); r = await is(bo, 'Signing you in'); s = await is(bo, BAD, 25000); const n3 = ans.n(); await sleep(3500);
    ok('a hand-back whose 5 minutes run out while there is no reaching the server: said, and no longer asked for', r.title === 'Signing you in' && /took too long/.test(s.text) && n3 >= 1 && ans.n() === n3, [r, s, n3, ans.n()]); await ans.off();
    await out1(bo, 'bo@acme.example'); await bo.page.goto(URL0); await is(bo, COMPANY); await setNote(bo, { purpose: 'test' }); sent = srv.finishes.length; await go(bo, 'index.html#team=sso.t'); await bo.page.waitForSelector('#rolodex .drum-btn'); await until(async () => (await note(bo)) === null); await sleep(500);
    ok('back from an admin’s test: nobody is signed in, and its note is gone', srv.finishes.length === sent && (await note(bo)) === null && (await look(bo)).title === '', [srv.finishes.length - sent, await look(bo)]);

    // (the browser can let go of a page's files while they load: they are dropped here, once, by hand)
    const lia = await phone(browser, srv, { sw: 'block' }); as('lia@acme.example'); await invite('lia@acme.example');
    for (const [what, file] of [['a team’s file', '/js/org/company.js'], ['the first of the team’s files', '/js/org/boot.js'], ['one of the app’s own files', '/js/terms.js']]) {
      await out1(lia, 'lia@acme.example'); let dropped = 0; const at = u => u.pathname === file, drop = q1 => (dropped++ ? q1.fallback() : q1.abort()); await lia.ctx.route(at, drop);
      await go(lia, 'index.html#team=sso.x.off'); s = await is(lia, BAD); await lia.ctx.unroute(at, drop); await lia.page.evaluate(() => sessionStorage.removeItem('vdex-again')); // (each start is one of its own; an older Chrome gets there by loading the page again)
      ok(`back from the company, ${what} does not come the first time: it is asked for again, and the answer is shown`, s.title === BAD && dropped > 1, [s, dropped]);
    }

    /* -------------------------------------------- a member who was removed -------------------------------------------- */
    as('lee@acme.example'); await pat.page.goto('about:blank'); await go(pat); await pat.page.waitForFunction(() => window.vdexTeam && window.vdexTeam.team); await signOut(pat);
    const gone1 = await pat.page.evaluate(() => window.vdexTeam.team.me.mid), away = () => pat.page.evaluate(async () => !(await (await import('./js/org/api.js')).session()));
    await until(away, 10000);   // (signed out before the removal: a device still signed in hears of it by itself, and says so in other words)
    await ada.page.evaluate(async m => { await O.team.admin.remove(m); await O.settle(); }, gone1);
    await again(pat); await is(pat, COMPANY); await tap(pat, COMPANY); s = await until(async () => { const v = await look(pat); return /^You are no longer in/.test(v.title) && v; }, 20000) || await look(pat);
    ok('signing in again as a member who has been removed: told that, with the way to take the team off this device', /^You are no longer in/.test(s.title) && /lee@acme\.example is no longer in/.test(s.text) && s.buttons.some(x => /^Remove .* from this device$/.test(x)) && await away(), s);
    await invite('lee@acme.example'); await tap(pat, 'Not now'); await again(pat); await is(pat, COMPANY); await tap(pat, COMPANY); await is(pat, CODE);
    after = Date.now(); await tap(pat, 'Send the code'); await pat.page.waitForSelector('#org-code'); await pat.page.fill('#org-code', await until(() => srv.codeFor('lee@acme.example', { after }))); await tap(pat, 'Continue'); s = await until(async () => { const v = await look(pat); return /has an invitation waiting/.test(v.text) && v; }, 20000) || await look(pat);
    ok('…invited again since: that is said, and the sign-in, which is not this device’s member’s, is not kept', /^You are no longer in/.test(s.title) && /has an invitation waiting/.test(s.text) && await away(), s);

    /* -------------------------------------------- a new device, with its set-up walkthrough to come -------------------------------------------- */
    const eve = await phone(browser, srv, { tour: '' }); as('eve@acme.example'); await invite('eve@acme.example');
    const tour = () => eve.page.evaluate(() => !!document.querySelector('.tour-card'));
    await out1(eve, 'eve@acme.example'); await go(eve); s = await is(eve, COMPANY); await sleep(3500);
    ok('a new device, back with nothing: told so, and the walkthrough does not come over it', /You came back before/.test(s.text) && !(await tour()) && (await look(eve)).focus, s);
    await answer(eve); await is(eve, CODE); await tap(eve, 'Send the code'); await eve.page.waitForSelector('#org-code'); await go(eve); s = await is(eve, CODE); await sleep(3500); r = await look(eve);
    ok('…nor over the code step after a reload, which keeps the focus', s.title === CODE && await eve.page.isVisible('#org-code') && !(await tour()) && r.focus, [r, await tour()]);
    await eve.page.keyboard.press('Escape'); r = await until(tour, 6000);
    ok('…it comes when the step is closed', r === true);

    /* -------------------------------------------- while teams are in their beta -------------------------------------------- */
    await org.set({ vars: { ORG: 'beta' } }); const bea = await phone(browser, srv), mark = () => bea.page.evaluate(() => { const v = JSON.parse(localStorage.getItem('vdex-org-status')); return v && v.mode; }); as('bea@acme.example'); await invite('bea@acme.example');
    await address(bea, 'bea@acme.example'); await is(bea, COMPANY); r = await mark(); await tap(bea, COMPANY); await is(bea, CODE); await tap(bea, 'Send the code'); await bea.page.waitForSelector('#org-code'); await go(bea); s = await is(bea, CODE);
    ok('in the beta, a new device opened again at the code step carries on there too', r === null && s.title === CODE && await bea.page.isVisible('#org-code').catch(() => false), [r, s]);
    after = Date.now(); if (s.title === CODE) { await tap(bea, 'Email me a code instead'); s = await is(bea, 'Check your email'); await until(async () => (await note(bea)) === null); }
    ok('…a trip given up takes along what it kept of the switch', (await mark()) === null && (await note(bea)) === null, [await mark(), s]);
    await out1(bea, 'bea@acme.example'); ans = await answers(bea, '/org/status', 'cut'); await answer(bea); s = await is(bea, CODE); await ans.off();
    ok('…and an answer that comes while the server cannot say whether teams are on is not lost', s.title === CODE, s);
    if (s.title === CODE) { after = Date.now(); await tap(bea, 'Send the code'); await bea.page.waitForSelector('#org-code'); await bea.page.fill('#org-code', await until(() => srv.codeFor('bea@acme.example', { after }))); await tap(bea, 'Continue'); s = await is(bea, 'Waiting for your admin'); }
    ok('…signed in, the device keeps the switch', s.title === 'Waiting for your admin' && (await mark()) === 'beta', [s, await mark()]);
    await org.set({ vars: { ORG: 'on' } });

    /* -------------------------------------------- the labels, and a team that is started -------------------------------------------- */
    const uma = await phone(browser, srv); await go(uma, 'index.html#team=join'); s = await is(uma, 'Join a team');
    ok('joining: the button says Continue, and the step says a company may be asked instead', s.main === 'Continue' && /If your team signs in with your company, Vdex takes you there instead\./.test(s.text), s);
    sent = srv.starts.length; await go(uma, 'index.html#team=start'); s = await is(uma, 'Start a team'); after = Date.now();
    await uma.page.fill('#org-email', 'uma@acme.example'); await uma.page.check('#org-agree'); await tap(uma, 'Email me a code'); r = await is(uma, 'Check your email');
    ok('starting a team keeps its emailed code, and never asks about a company', s.main === 'Email me a code' && r.title === 'Check your email' && srv.starts.length === sent && !uma.asked.includes(START), [s, srv.starts.length - sent]);

    /* -------------------------------------------- signing in again, in one press -------------------------------------------- */
    const openAgain = (d, o) => d.page.evaluate(async v => { (await import('./js/org/shell.js')).signInAgain(v); }, o), sessionOf = d => d.page.evaluate(async () => (await (await import('./js/org/api.js')).session()) || null);
    const quiet = async d => { await until(async () => !(await sessionOf(d)), 5000); await until(async () => (await look(d)).title === 'Sign in again', 3000); if ((await look(d)).title === 'Sign in again') await tap(d, 'Not now'); await is(d, ''); };
    await signOut(jo); as('jo@acme.example'); await quiet(jo); let begun = srv.starts.length, aways = srv.away.length;
    await openAgain(jo, { again: 'fresh' }); s = await is(jo, COMPANY, 6000);
    ok('signing in again: the company’s step is there with nothing pressed, asked for once, and says what was changed is kept', s.title === COMPANY && srv.starts.length === begun + 1 && /What you changed on this device is kept/.test(s.text) && srv.away.length === aways, [s, srv.starts.length - begun]);
    await tap(jo, COMPANY); await unlock(jo); r = await until(async () => /signed in to .* again/.test((await look(jo)).toast), 25000);
    ok('…one press signs in; asked for from the notice before the end, the company is asked for a real sign-in', !!r && srv.away.length === aways + 1 && srv.away.at(-1).searchParams.get('prompt') === 'login', [srv.away.length - aways, srv.away.slice(aways).map(u => u.searchParams.get('prompt')), await look(jo)]);
    ok('…a sign-in that ends later in the same visit is asked for again', (await signOut(jo), (await until(async () => (await look(jo)).title === 'Sign in again', 6000))) === true, await look(jo));
    await tap(jo, 'Not now'); await is(jo, '');
    aways = srv.away.length; idp.hostile = { error: 'access_denied' }; await openAgain(jo, { again: 'fresh' }); await is(jo, COMPANY, 6000); await tap(jo, COMPANY); await unlock(jo); s = await is(jo, BAD); idp.hostile = {};
    await tap(jo, 'Try again'); await unlock(jo); r = await until(async () => /signed in to .* again/.test((await look(jo)).toast), 25000);
    ok('…a real sign-in that did not finish the first time is still asked for by Try again', s.title === BAD && !!r && JSON.stringify(srv.away.slice(aways).map(u => u.searchParams.get('prompt'))) === '["login","login"]', [s, srv.away.slice(aways).map(u => u.searchParams.get('prompt'))]);
    // Back from an admin's test, or with somebody else's answer: a sign-in that ends is still asked for.
    await jo.page.evaluate(async () => { const db = await (await import('./js/org/idb.js')).open(), now = Date.now(); await db.put('meta', 'ssoGoing', { at: now, until: now + 600e3, purpose: 'test', email: 'jo@acme.example', host: 'x', stage: 'away' }); });
    await go(jo, 'index.html#team=sso.t'); await unlock(jo); await inTeam(jo); await until(async () => (await note(jo)) === null); await sleep(500); await signOut(jo); s = await is(jo, 'Sign in again', 6000);
    ok('after the way back from an admin’s test, a sign-in that ends later in the visit is asked for', s.title === 'Sign in again' && s.buttons.includes('Not now'), s);
    await go(jo, 'index.html#team=sso.junk'); await unlock(jo); s = await is(jo, COMPANY); await sleep(1500); const over = (await look(jo)).title; await tap(jo, 'Close'); r = await is(jo, 'Sign in again', 6000);
    ok('…and an answer from somewhere else is said first, then the sign-in that has ended is asked for', /started in another window or app/.test(s.text) && over === COMPANY && r.title === 'Sign in again' && r.buttons.includes('Not now'), [s, over, r]);
    await tap(jo, 'Not now'); await is(jo, '');
    ans = await answers(jo, START, 'hold', 'pass'); await openAgain(jo); await jo.page.waitForSelector('#org-email'); await jo.page.fill('#org-email', 'someone@acme.example'); await sleep(3000); s = await look(jo); await ans.off();
    ok('an address being typed is never taken away by the answer', s.title === 'Sign in again' && s.main === 'Continue' && await jo.page.inputValue('#org-email') === 'someone@acme.example', s);
    await jo.page.keyboard.press('Escape'); await is(jo, '');
    begun = srv.starts.length; const slow = u => u.pathname === START, held = async r1 => { await sleep(900); return r1.fallback(); }; await jo.ctx.route(slow, held);
    await openAgain(jo); await jo.page.waitForSelector('#org-email'); await tap(jo, 'Continue'); s = await is(jo, COMPANY, 6000); await jo.ctx.unroute(slow, held);
    ok('a press while the answer is on its way uses that answer', s.title === COMPANY && srv.starts.length === begun + 1, [s, srv.starts.length - begun]);
    await tap(jo, 'Use another address'); await jo.page.waitForSelector('#org-email'); await sleep(1500); s = await look(jo);
    ok('…Use another address stays there', s.title === 'Sign in again' && srv.starts.length === begun + 1, s);
    await jo.page.keyboard.press('Escape'); await is(jo, '');

    // The company sends a length of its own: it is kept as such, and the team's does not reach it.
    as('jo@acme.example'); idp.person.claims = { vdex_session_days: 14 }; await openAgain(jo); await is(jo, COMPANY, 6000); await tap(jo, COMPANY); await unlock(jo); await until(async () => /signed in to .* again/.test((await look(jo)).toast), 25000);
    const own1 = await sessionOf(jo); await jo.page.evaluate(async t => { await (await import('./js/org/api.js')).followDays(1, t); }, srv.tid); const own2 = await sessionOf(jo);
    ok('a length the company sent is this sign-in’s own: kept as such, and the team’s length does not shorten it', own1 && own1.days === 14 && own1.own === true && JSON.stringify(own2) === JSON.stringify(own1) && own1.exp === own1.aat + 14 * DAY, [own1, own2]);
    const kept1 = () => jo.page.evaluate(async () => (await (await import('./js/org/idb.js')).open()).get('meta', 'session')), v1 = await kept1();
    await jo.page.evaluate(async () => { const db = await (await import('./js/org/idb.js')).open(), v = await db.get('meta', 'session'); await db.put('meta', 'session', { ...v, exp: Date.now() + 86400e3 }); });
    await go(jo); await unlock(jo); await jo.page.evaluate(async () => { await (await import('./js/org/api.js')).request('me'); }); const v2 = await until(async () => { const v = await kept1(); return v.token !== v1.token && v; }, 8000);
    r = v2 && [v2.own, v2.days, v2.aat === v1.aat, v2.exp === v1.exp];
    ok('…through a renewal too', JSON.stringify(r) === JSON.stringify([true, 14, true, true]), [r, v1.exp, v2 && v2.exp]);
    idp.person.claims = {};

    /* -------------------------------------------- the team takes the company’s sign-in only -------------------------------------------- */
    await inTeam(jo);
    const invited = async d => { after = Date.now(); await tap(d, 'Email me a code instead'); await d.page.waitForSelector('#org-code'); return org.codeFor(d.email, { after }); };   // (→ the code mailed)
    const type = async (d, code) => { await d.page.fill('#org-code', code || ''); await tap(d, 'Continue'); };
    Object.assign(jo, { email: 'jo@acme.example' }); Object.assign(uma, { email: 'uma@acme.example' });
    await signOut(jo); await quiet(jo); await openAgain(jo); await is(jo, COMPANY, 6000); await type(jo, await invited(jo)); await until(() => sessionOf(jo)); await is(jo, '');
    await go(jo); await unlock(jo); await inTeam(jo);   // (a visit of its own: Vdex asks by itself once in each)
    jo.out.length = 0; r = await srv.only(true);
    await jo.page.evaluate(async () => { const sy = await import('./js/org/sync.js'); await sy.pull(window.vdexTeam.team, { why: 'test' }).catch(() => {}); }); s = await is(jo, 'Sign in again');
    ok('company sign-in only, met with an emailed code’s sign-in: said as that, with what was changed kept', r.ssoOnly === true && !r.paused && s.title === 'Sign in again' && /now uses your company’s sign-in\. Until you sign in with your company, nothing goes to the team or comes from it\. What you changed is kept\./.test(s.text) && !/No code/i.test(s.text), [r, s]);
    ok('…and the device keeps why, for whoever asks', await jo.page.evaluate(async () => (await import('./js/org/api.js')).signedOutWhy()) === 'sso' && !(await sessionOf(jo)), jo.out);
    // Codes that were mailed just before the switch was turned on, and are typed after it.
    await srv.only(false); await tap(jo, 'Sign in again'); await is(jo, COMPANY, 6000); const jcode = await invited(jo);
    s = await look(jo); ok('the code step says that no code will work where the email says so', /If the email says to use company sign-in, no code will work for this address\./.test(s.text), s);
    await invite('uma@acme.example'); await address(uma, 'uma@acme.example'); await is(uma, COMPANY); const ucode = await invited(uma); await srv.only(true);
    await type(jo, jcode); s = await is(jo, BAD);
    ok('an emailed code there: refused in words, with the company’s sign-in as the way on and no other code', !!jcode && /Your team now signs in with your company\. That code cannot be used\./.test(s.text) && s.main === COMPANY && !s.buttons.some(x => /code|Try again/.test(x)) && !s.wide, s);
    as('jo@acme.example'); await tap(jo, COMPANY); await unlock(jo); r = await until(() => sessionOf(jo), 25000);
    ok('…which signs in', !!r && r.mid === jomid, [r, await look(jo)]);
    await type(uma, ucode); s = await is(uma, BAD);
    ok('…the same for somebody who joins', !!ucode && /That code cannot be used/.test(s.text) && s.main === COMPANY, s);
    as('uma@acme.example'); await tap(uma, COMPANY); await is(uma, CODE); await org.set({ limits: { ssoCodesTeamDay: 0 } }); await tap(uma, 'Send the code'); r = await until(async () => (await look(uma)).said); s = await look(uma); await org.set({ limits: { ssoCodesTeamDay: null } });
    ok('no more first-time codes today, the whole team’s or this person’s: said without blaming them', /cannot send any more of these codes today/.test(s.said) && !/\byou(r)? have\b|used up/i.test(s.said), s);

    /* -------------------------------------------- the same rule, met at Join and while waiting -------------------------------------------- */
    // Invited by another team too, which takes codes: so a code is mailed, and good, and only the team itself can refuse it.
    const pia = await org.person('pia@other.example'); pia.reads = org.K.proto.ADMINS_READS; await org.trialClear(pia.email); await pia.signIn('start'); r = await pia.startTeam(); await pia.signIn('join');
    const theirs = await pia.invite('tia@acme.example', ['bookings'], { mail: false, days: 3 }); ok('(another team, without company sign-in, invites the same person)', r.status === 201 && theirs.res && theirs.res.status === 200, [r, theirs.res]);
    const tia = await phone(browser, srv), tom = await phone(browser, srv); Object.assign(tia, { email: 'tia@acme.example' }); Object.assign(tom, { email: 'tom@acme.example' }); await invite('tia@acme.example'); await invite('tom@acme.example');
    const joins = d => d.out.filter(p => p === '/org/join').length, WAIT = 'Waiting for your admin', MORE = 'You are invited to more than one team';
    const joinOurs = async () => { await is(tia, MORE); await tia.page.evaluate(() => { const no = new Date(Date.now() + 3 * 86400e3).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }); [...document.querySelectorAll('.org-invites label')].find(l => !l.textContent.includes(no)).querySelector('input').click(); }); await tap(tia, 'Join'); };
    const company = async (d, title) => { await tap(d, COMPANY); s = await is(d, title, 8000); if (s.title !== title) { await tap(d, COMPANY); s = await is(d, title); } return s; };   // (the way there was named before the code: pressed once; if not, twice)
    const firstCode = async d => { after = Date.now(); await tap(d, 'Send the code'); await d.page.waitForSelector('#org-code'); await type(d, await until(() => srv.codeFor(d.email, { after }))); return is(d, WAIT); };
    await address(tia, tia.email); await is(tia, COMPANY); await type(tia, await invited(tia)); await joinOurs(); s = await is(tia, BAD, 6000);
    ok('a good code, and the team it is for takes the company’s sign-in only: said at Join, with that as the way on', s.title === BAD && /That code cannot be used/.test(s.text) && s.main === COMPANY && !s.buttons.some(x => /code|Try again/.test(x)) && joins(tia) === 1, [s, tia.out]);
    // (signed in at the company two days ago: good for this team's seven, and no longer once it asks every day)
    as('tia@acme.example'); idp.person.authTime = Date.now() - 2 * DAY; await company(tia, CODE); s = await firstCode(tia);
    ok('…and it leads on to the same team', s.title === WAIT && /Your company has said who you are/.test(s.text), s);
    const length = days => ada.page.evaluate(async d => { await (await import('./js/org/session-ui.js')).set(O.team, d); }, days);
    tia.out.length = 0; await length(1); s = await is(tia, 'Join a team', 20000); r = await until(async () => (await look(tia)).said); await length(7);
    ok('a sign-in that runs out while a device waits: the step to sign in again, which says why and that the request is kept', s.title === 'Join a team' && /ran out while you waited.*request to join is kept/.test(r) && joins(tia) === 1 && await tia.page.inputValue('#org-email') === 'tia@acme.example', [s, r, tia.out]);
    await go(tia); s = await is(tia, 'Sign in again', 8000);
    ok('…closed there and opened again: Vdex says it, once, instead of nothing', s.title === 'Sign in again' && /waiting to be let in to a team, and its sign-in has run out/.test(s.text) && s.main === 'Sign in again' && s.buttons.includes('Not now') && !s.wide, s);
    await tap(tia, 'Not now'); await is(tia, ''); await tia.page.evaluate(async () => { const e = document.createElement('div'); e.className = 'org-account'; document.body.append(e); await (await import('./js/org/account.js')).draw(e); }); r = await until(() => tia.page.evaluate(() => { const e = document.querySelector('.org-account'); return !!e && /its sign-in has ended/.test(e.textContent) && [...e.querySelectorAll('button')].map(b => b.textContent); }), 8000);
    ok('…and Account says the same, with Sign in again and Cancel my request', !!r && r.includes('Sign in again') && r.includes('Cancel my request'), r);
    // The switch turned on while two devices wait that signed in with a code: one with its screen open, one with it closed.
    await srv.only(false); await address(tia, tia.email); await is(tia, COMPANY); await type(tia, await invited(tia)); await joinOurs(); await is(tia, WAIT);
    await address(tom, tom.email); await is(tom, COMPANY); await type(tom, await invited(tom)); await is(tom, 'You are invited'); await tap(tom, 'Join'); r = await is(tom, WAIT); await tap(tom, 'Close'); await is(tom, '');
    tia.out.length = tom.out.length = 0; await srv.only(true); s = await is(tia, 'Sign in again');
    ok('the team turns to the company’s sign-in only while a device waits: its screen says so and that the request is kept, with nothing about a code, and with the way on', s.title === 'Sign in again' && /The team you asked to join now uses your company’s sign-in\. Sign in with your company, so that you can be let in\.\s+Your request to join is kept\./.test(s.text) && !/code/.test(s.text) && s.main === COMPANY && joins(tia) === 1, [s, tia.out]);
    as('tia@acme.example'); s = await company(tia, WAIT);
    ok('…signed in so, it waits on', s.title === WAIT, s);
    s = await is(tom, 'Sign in again');
    ok('with the waiting screen closed, a screen of its own says it', r.title === WAIT && /now uses your company’s sign-in/.test(s.text) && s.main === 'Sign in again' && joins(tom) === 1, [r, s, tom.out]);
    as('tom@acme.example'); await tap(tom, 'Sign in again'); await is(tom, 'Join a team'); await tom.page.check('#org-agree'); await tap(tom, 'Continue'); await is(tom, COMPANY); await tap(tom, COMPANY); await is(tom, CODE); s = await firstCode(tom); await letIn(); r = [await inTeam(tom, tom.email), await inTeam(tia, tia.email)];
    ok('…and signed in from there, the same request is let in', !!r[0] && !!r[1], [s, await look(tom), await look(tia)]);
    // Her second device waits, and there she asks to delete her sign-in: refused, as she is in a team.
    const two = await phone(browser, srv); two.email = tia.email; as(tia.email); await address(two, two.email); await is(two, COMPANY); await tap(two, COMPANY); r = [(await is(two, WAIT)).title]; await tap(two, 'Close'); await is(two, '');
    await two.page.evaluate(async () => { const e = document.createElement('div'); e.className = 'org-account'; document.body.append(e); await (await import('./js/org/account.js')).draw(e); }); await two.page.evaluate(() => [...document.querySelectorAll('.org-account button')].find(b => b.textContent === 'Delete my organisation sign-in').click());
    await is(two, 'Delete my organisation sign-in'); await two.page.fill('#org-forget-email', two.email); after = Date.now(); await tap(two, 'Email me a code'); await two.page.waitForSelector('#org-forget-code'); await two.page.fill('#org-forget-code', await org.codeFor(two.email, { after }));
    await tap(two, 'Delete my sign-in'); r.push(await until(async () => { const v = await look(two); return /in a team/.test(v.said || v.text) && (v.said || v.text); })); await two.page.keyboard.press('Escape'); s = await is(two, 'Sign in again');
    ok('a device that waits, and is refused as it asks to delete its sign-in, is not left with one that is good for nothing else: it is asked to sign in again', r[0] === WAIT && !!r[1] && s.title === 'Sign in again' && /request to join is kept/.test(s.text), [r, s, await two.page.evaluate(async () => { const v = await (await import('./js/org/api.js')).session(); return !!v; })]);
    await srv.only(false);

    /* -------------------------------------------- the iPhone app -------------------------------------------- */
    // The website inside Capacitor (stand-in, as in spec 113). The phone's own window is one too: it goes to the company and
    // back as the real one does (srv.walk), and hands over the address the server ends it on.
    const iphone = async (window_ = true) => {
      const d = await phone(browser, srv); d.opened = [];
      await d.ctx.exposeFunction('__opened', u => { d.opened.push(u); return d.comes ? d.comes(u) : null; });
      await d.ctx.addInitScript(has => { const plug = new Proxy({}, { get: (t, k) => (k === 'addListener' ? async () => ({ remove() {} }) : k === 'then' ? undefined : async () => ({})) }), all = { WebAuth: { start: async ({ url }) => ({ url: await window.__opened(url) }) } }; window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: new Proxy({}, { get: (t, k) => (k === 'WebAuth' ? (has ? all.WebAuth : undefined) : k === 'then' ? undefined : plug), has: (t, k) => k !== 'WebAuth' || has }) }; }, window_);
      return d;
    };
    as('ivy@acme.example'); await invite('ivy@acme.example'); const ivy = await iphone(); ivy.email = 'ivy@acme.example'; await address(ivy, 'ivy@acme.example'); s = await is(ivy, COMPANY); await ivy.page.evaluate(() => { window.__same = 1; });
    ivy.comes = () => null; await tap(ivy, COMPANY); await until(async () => /window was closed/.test((await look(ivy)).text)); s = await look(ivy);
    ok('the iPhone app opens the phone’s sign-in window; closed before the end, that is said and nothing was changed', s.title === COMPANY && /The sign-in window was closed before it finished\. Nothing was changed\./.test(s.text) && ivy.opened.length === 1 && ivy.starts.every(b => b.back === 'ios') && (await note(ivy)) === null, [s, ivy.starts.map(b => b.back)]);
    const earlier = await srv.walk(ivy.opened[0]); sent = srv.finishes.length; ivy.comes = () => earlier; await tap(ivy, COMPANY); s = await is(ivy, BAD);
    ok('…an answer to another trip is not taken, and nothing is asked of the server', /^vdex:\/\/signin\?sso=v1\./.test(earlier) && /Tell your admin: unknown/.test(s.text) && srv.finishes.length === sent, [earlier, s]);
    ivy.comes = u => srv.walk(u); idp.hostile = { error: 'access_denied' }; await tap(ivy, 'Try again'); s = await until(async () => { const v = await look(ivy); return v.title === BAD && /it was cancelled/.test(v.text) && v; }) || await look(ivy); idp.hostile = {};
    ok('…refused at the company: that is what is said', /it was cancelled, or your company has not given you Vdex/.test(s.text), s);
    await tap(ivy, 'Try again'); s = await is(ivy, CODE);
    ok('…the right one finishes on the same page, with nothing loaded again', s.title === CODE && srv.finishes.length === sent + 1 && await ivy.page.evaluate(() => window.__same === 1) && /^v1\./.test(((await note(ivy)) || {}).h || ''), [s, srv.finishes.length - sent]);
    s = await firstCode(ivy); await letIn(); r = await inTeam(ivy, ivy.email); const ipay = (await org.fetch('/_test/token', { method: 'POST', body: { token: await ivy.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'session')).token) } })).body.payload;
    ok('…and from the window to the team it is one go, signed in as an iPhone with the company', s.title === WAIT && !!r && ipay.kind === 'ios' && ipay.via === 'sso' && await ivy.page.evaluate(() => window.__same === 1), [s, ipay]);
    const isa = await iphone(false); await address(isa, 'ivy@acme.example'); s = await is(isa, COMPANY);
    ok('an iPhone app from before the sign-in window: how to update, and the emailed code meanwhile', /Update Vdex from the App Store to sign in with your company\./.test(s.text) && s.main === 'Email me a code instead' && !s.buttons.includes(COMPANY), s);

    /* -------------------------------------------- the desktop app -------------------------------------------- */
    // Its bridge (desktop/preload.js), stood in for: the app itself is held to it, with the real server too, in
    // tests/desktop.mjs. What comes back through it is the server's own answer (srv.walk).
    const comeBack = async u => ({ sso: new URL(await srv.walk(u)).searchParams.get('sso') });
    const desk = async bridge => { const d = await phone(browser, srv, { width: 900 }); d.cancels = 0; d.opened = []; await d.ctx.exposeFunction('__sso', u => { d.opened.push(u); return d.comes(u); }); await d.ctx.exposeFunction('__ssoStop', () => { d.cancels++; if (d.stop) d.stop(); });
      await d.ctx.addInitScript(b => { window.vdexDesktop = { org: true, updateState: async () => ({ status: 'dev' }), onStatus() {}, ...(b ? { companySignIn: u => window.__sso(u), cancelCompanySignIn: async () => { window.__ssoStop(); } } : {}) }; }, bridge);
      return d; };
    as('dee@acme.example'); await invite('dee@acme.example'); const dee = await desk(true); await address(dee, 'dee@acme.example'); s = await is(dee, COMPANY);
    ok('the desktop app says that the company’s page opens in the web browser', /It opens in your web browser\./.test(s.text) && dee.starts[0].back === 'desktop' && dee.starts[0].port === Number(new URL(URL0).port), [s, dee.starts[0]]);
    dee.comes = () => new Promise(res => { dee.stop = () => res({ error: 'cancelled' }); dee.give = res; }); const WEB = 'Finish in your web browser';
    await tap(dee, COMPANY); s = await is(dee, WEB);
    ok('…then waits, naming where it went, with the page to open again and Cancel', s.text.includes(host) && /Waiting for your web browser/.test(s.text) && JSON.stringify(s.buttons) === JSON.stringify(['Open the page again', 'Cancel']) && s.focus && !s.wide, s);
    await tap(dee, 'Cancel'); s = await is(dee, COMPANY); r = await dee.page.evaluate(() => document.activeElement.textContent);
    ok('…Cancel goes back with the focus where it was, and lets go of the trip', dee.cancels === 1 && r === COMPANY && (await note(dee)) === null, [dee.cancels, r]);
    await tap(dee, COMPANY); await is(dee, WEB); const first = dee.give; let n0 = 0; dee.comes = () => { n0++; first({ error: 'replaced' }); return new Promise(res => { dee.give = res; }); }; let asks = dee.starts.length; await tap(dee, 'Open the page again'); await until(() => n0 === 1); await sleep(300); s = await look(dee);
    ok('…the page opened again: still waiting, at the same address, and the first one ending says nothing', s.title === WEB && dee.starts.length === asks && dee.opened.at(-1) === dee.opened.at(-2), s);
    const old = dee.opened.length; dee.comes = () => new Promise(res => { dee.give = res; }); await org.skew(9 * 60e3); await dee.page.evaluate(() => { const real = Date.now; window.__back = () => { Date.now = real; }; Date.now = () => real() + 9 * 60e3; });
    await tap(dee, 'Open the page again'); await until(() => dee.opened.length > old, 6000); await dee.page.evaluate(() => window.__back()); await org.skew(0); s = await is(dee, WEB);
    ok('…pressed 9 minutes on, when that address is nearly out of date: a new one is asked for, and opened', s.title === WEB && dee.starts.length === asks + 1 && dee.opened.length === old + 1 && !dee.opened.slice(0, old).includes(dee.opened[old]), [dee.starts.length - asks, dee.opened]);
    sent = srv.finishes.length; dee.give(await comeBack(dee.opened[old])); s = await is(dee, CODE);
    ok('…its answer finishes the sign-in here', s.title === CODE && srv.finishes.length === sent + 1, s);
    for (const [error, says, main] of [['timed_out', /That took too long, so the sign-in has run out\./, 'Try again'], ['address_taken', /another program on this computer is using the connection Vdex needs/, 'Email me a code instead']]) {
      await address(dee, 'dee@acme.example'); await is(dee, COMPANY); dee.comes = () => ({ error }); await tap(dee, COMPANY); s = await is(dee, BAD);
      ok(`the desktop app’s own trouble (${error}) is said, with a way on`, says.test(s.text) && s.buttons.includes(main), s);
    }
    await dee.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN); await go(dee, 'index.html#team=join'); await unlock(dee);
    await is(dee, 'Join a team'); await dee.page.fill('#org-email', 'dee@acme.example'); await dee.page.check('#org-agree'); await tap(dee, 'Continue'); await is(dee, COMPANY);
    dee.comes = () => new Promise(res => { dee.give = res; }); await tap(dee, COMPANY); await is(dee, WEB); await dee.page.evaluate(async () => { (await import('./js/lock.js')).lockNow(); }); await dee.page.waitForSelector('.lock');
    sent = srv.finishes.length; dee.give(await comeBack(dee.opened.at(-1))); await sleep(1200); const locked = srv.finishes.length - sent; await unlock(dee); s = await is(dee, CODE);
    ok('an answer that comes while Vdex is locked waits for the PIN, then finishes', locked === 0 && s.title === CODE && srv.finishes.length === sent + 1, [locked, s]);
    const dan = await desk(false); after = Date.now(); await address(dan, 'dee@acme.example'); s = await is(dan, 'Check your email');
    ok('a desktop app from before this has no way there: the emailed code, and nothing asked about a company', s.title === 'Check your email' && dan.starts.length === 0, s);

    /* -------------------------------------------- small, large and by keyboard -------------------------------------------- */
    const xl = await phone(browser, srv, { width: 320 }); await xl.ctx.addInitScript(() => { try { localStorage.setItem('logi-prefs', JSON.stringify({ text: 'xlarge' })); } catch (e) {} }); as('xl@acme.example');
    await address(xl, 'xl@acme.example'); s = await is(xl, COMPANY); const big = await xl.page.evaluate(() => document.documentElement.dataset.text);
    ok('at 320 px in Extra large, nothing of the company’s step runs over the edge', big === 'xlarge' && !s.wide && s.focus, [big, s]);
    for (let i = 0; i < 12 && (await xl.page.evaluate(() => document.activeElement.textContent.trim())) !== COMPANY; i++) await xl.page.keyboard.press('Tab');
    await xl.page.keyboard.press('Enter'); s = await is(xl, BAD);
    ok('…and it is gone through by keyboard, to words that fit too', s.title === BAD && !s.wide && s.focus, s);

    /* -------------------------------------------- what it costs, and what it leaves -------------------------------------------- */
    const fresh = await phone(browser, null); fresh.files = []; fresh.ctx.on('request', q2 => fresh.files.push(new URL(q2.url()).pathname)); await go(fresh); await fresh.page.waitForSelector('#rolodex .drum-btn'); await sleep(800);
    ok('a device in no team loads neither of the new files', !fresh.files.some(f => /js\/org\/company/.test(f)));
    ok('nothing went to an address of crowmade.app', srv.leaks.length === 0, srv.leaks);
    ok('no device asked for a hand-back that was not its own, and jo is the same member still', srv.finishes.length > 0 && before === 0 && await jo.page.evaluate(m => window.vdexTeam.team.me.mid === m, jomid));
    const errors = [ada, out, jo, kim, pat, max, zoe, ana, bo, eve, bea, uma, tia, tom, ivy, isa, dee, dan, xl, fresh, lia].flatMap(d => d.errors); ok('no page errors', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
