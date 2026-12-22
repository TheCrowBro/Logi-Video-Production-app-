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
async function phone(browser, srv, { width = 360 } = {}) {
  const ip = '10.37.0.' + (++n), ctx = await browser.newContext({ viewport: { width, height: 780 }, extraHTTPHeaders: { 'X-Test-IP': ip } }), d = { ctx, ip, errors: [], asked: [] };
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org/')) d.asked.push(u.pathname); });
  if (srv) await srv.browser(d);
  d.page = await ctx.newPage(); d.page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  return d;
}
const go = async (d, at = '') => { await d.page.goto('about:blank'); await d.page.goto(URL0 + at); };
const look = d => d.page.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [], said: s && s.querySelector('.org-say') ? s.querySelector('.org-say').textContent : '', main: s && s.querySelector('.btn.primary') ? s.querySelector('.btn.primary').innerText : '', wide: document.documentElement.scrollWidth > innerWidth + 1, focus: !!s && s.contains(document.activeElement), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), space: localStorage.getItem('logi-space') }; });
const is = async (d, title, ms = 20000) => { const end = Date.now() + ms; let s; for (;;) { try { s = await look(d); } catch { s = {}; } if (s.title === title || Date.now() > end) return s; await sleep(60); } };
const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const note = d => d.page.evaluate(async () => { const idb = await import('./js/org/idb.js'); return (await idb.exists()) ? (await (await idb.open()).get('meta', 'ssoGoing')) || null : null; });
const inTeam = (d, email) => until(() => d.page.evaluate(e => { const t = localStorage.getItem('logi-space') && window.vdexTeam && window.vdexTeam.team; return !!t && (!e || t.member(t.me.mid).email === e); }, email), 25000);
const COMPANY = 'Sign in with your company', CODE = 'Check your email, just this once', BAD = 'Your sign-in did not finish';
// The address step, filled in and pressed.
async function address(d, email, at = '#team=join') { await go(d, 'index.html' + at); await is(d, 'Join a team'); await d.page.fill('#org-email', email); await d.page.check('#org-agree'); await tap(d, 'Email me a code'); }

(async () => {
  let org = null, browser = null;
  try {
    const dns = resolver(), idp = mockIdp({ provider: 'okta', domain: 'acme.example' });
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100 }, outbound: async r => (await dns.handle(r.clone())) || idp.handle(r) });
    browser = await chromium.launch();
    const ada = await B.device(browser, '7'); await B.startTeam(org, ada, 'ada@acme.example');
    const srv = await companySignIn({ org, admin: ada, idp, dns, domain: 'acme.example' }), host = new URL(idp.at.authorize).host;
    console.log('(the server’s routes: ' + (srv.real ? 'its own' : 'a stand-in') + ')');
    const invite = (email, more = {}) => ada.page.evaluate(a => O.team.admin.invite(a), { email, name: email.split('@')[0], pages: ['bookings'], mail: false, ...more });
    const letIn = () => until(() => ada.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* again */ } const w = [...O.team._.waiting.values()]; for (const req of w) await O.team.admin.admit(req); await O.settle(); return w.length; }), 20000);
    const as = (email, sub = email) => { idp.person = { sub, email, authTime: Date.now() - 60e3, claims: {} }; idp.hostile = {}; };
    let r, s;

    /* -------------------------------------------- the words cover the reasons -------------------------------------------- */
    const W = await import(path.join(ROOT, 'js/org/company-words.js')), { WHY } = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs'));
    const own = ['unknown', 'off', 'primary', 'sso-relink', 'clock', 'link-expired'];
    ok('there are words for every reason the server can give, and for no other', JSON.stringify(Object.keys(W.SSO_WORDS).sort()) === JSON.stringify([...new Set([...WHY, ...own])].sort()), Object.keys(W.SSO_WORDS).filter(k => ![...WHY, ...own].includes(k)));
    ok('…each in plain words with a way on, none of them its code name', Object.entries(W.SSO_WORDS).every(([k, w]) => /\.$/.test(w.text) && ['again', 'fresh', 'other', 'code', 'close'].includes(w.next) && !(k.includes('-') && w.text.includes(k))) && W.ssoSay('nothing-known') === null);

    /* -------------------------------------------- the emailed code as before -------------------------------------------- */
    await invite('out@other.example'); await invite('jo@acme.example');
    const out = await phone(browser, srv); let after = Date.now();
    await address(out, 'out@other.example'); s = await is(out, 'Check your email');
    ok('an address whose domain has no company sign-in: one press, and the emailed code as before', s.title === 'Check your email' && srv.starts.length === 1 && !!(await org.codeFor('out@other.example', { after })), s);
    ok('…and asking kept nothing on the device: its keys are made when it signs in', await out.page.evaluate(async () => !(await (await import('./js/org/idb.js')).exists())));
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
    const again = async d => { await until(async () => !(await d.page.evaluate(async () => (await import('./js/org/api.js')).session())) , 5000); await sleep(1200); if ((await look(d)).title === 'Sign in again' && !(await d.page.$('#org-email'))) await tap(d, 'Sign in again'); else await d.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); }); await d.page.waitForSelector('#org-email'); await tap(d, 'Email me a code'); };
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
    await go(max, 'index.html' + inv.link.slice(inv.link.indexOf('#'))); await unlock(max); await is(max, 'Join a team'); await max.page.fill('#org-email', 'max@acme.example'); await max.page.check('#org-agree'); await tap(max, 'Email me a code'); s = await is(max, COMPANY);
    ok('with a join link, nothing is said of an admin letting the device in: the link does', s.title === COMPANY && !/lets this device in/.test(s.text), s);
    await tap(max, COMPANY); await unlock(max); await is(max, CODE); r = await max.page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
    ok('…the link is kept sealed on the way, never in the page’s open storage', !r.includes(inv.link.slice(-20)));
    after = Date.now(); await tap(max, 'Send the code'); await max.page.waitForSelector('#org-code'); await max.page.fill('#org-code', await until(() => srv.codeFor('max@acme.example', { after }))); await tap(max, 'Continue');
    r = await inTeam(max, 'max@acme.example');
    ok('…and it lets the device in after the trip and the PIN', !!r, await look(max));

    /* -------------------------------------------- what goes wrong -------------------------------------------- */
    const zoe = await phone(browser, srv); await invite('zoe@acme.example');
    const trip = async () => { await address(zoe, 'zoe@acme.example'); await is(zoe, COMPANY); await tap(zoe, COMPANY); };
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
    as('nobody@acme.example'); await trip(); await is(zoe, BAD); s = await look(zoe);
    ok('an address nobody invited: which one, and Copy the address', /nobody@acme\.example is not invited to a team on Vdex yet/.test(s.text) && s.buttons.includes('Copy the address') && s.main === 'Close', s);
    as('ada@acme.example'); await trip(); s = await is(zoe, BAD);
    ok('the primary admin’s new device: an emailed code instead', /You are your team’s primary admin/.test(s.text) && s.main === 'Email me a code instead', s);
    as('jo@acme.example', 'a-different-account'); await trip(); s = await is(zoe, BAD);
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

    /* -------------------------------------------- what it costs, and what it leaves -------------------------------------------- */
    const fresh = await phone(browser, null); fresh.files = []; fresh.ctx.on('request', q2 => fresh.files.push(new URL(q2.url()).pathname)); await go(fresh); await fresh.page.waitForSelector('#rolodex .drum-btn'); await sleep(800);
    ok('a device in no team loads neither of the new files', !fresh.files.some(f => /js\/org\/company/.test(f)));
    ok('nothing went to an address of crowmade.app', srv.leaks.length === 0, srv.leaks);
    ok('no device asked for a hand-back that was not its own, and jo is the same member still', srv.finishes.length > 0 && before === 0 && await jo.page.evaluate(m => window.vdexTeam.team.me.mid === m, jomid));
    const errors = [ada, out, jo, kim, pat, max, zoe, fresh].flatMap(d => d.errors); ok('no page errors', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
