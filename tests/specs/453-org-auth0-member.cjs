// Vdex for Organisations, company sign-in over SAML (B6, Part D), as a member meets it: nothing they read says "SAML", and
// a reason that is the company's provider's own is said in the words of any other company sign-in. The screens are real ones;
// the server's answers and Vdex's own service at the other end are stand-ins.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, J = v => String(JSON.stringify(v)).slice(0, 900);
(async () => {
  const W = await import(path.join(ROOT, 'js/org/company-words.js')), O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), mine = O.WHY.filter(w => /^saml-/.test(w));
  const says = mine.map(w => W.ssoSay(w));
  ok('what a member reads when their company\'s SAML provider gets it wrong: plain words, something to do, and a reference that does not say "SAML"', mine.length === 4 && says.every(x => x.text && x.ref && !/saml/i.test(J(x))), J(says));
  const c = W.ssoSay('changed'); ok('…and when the setup was changed under them: that, and nothing to report', /changed just now/.test(c.text) && !c.ref, J(c));
  const ref = mine.map(w => W.ssoRef(w)); ok('…that reference is what their admin\'s card shows beside its own words', ref.every((x, i) => /^answer: [a-z]+$/.test(x) && x === says[i].ref), J(ref));

  /* ---- every reason, where the way leads through Vdex's own service ---- */
  const to = 'login.acme.example', all = Object.keys(W.SSO_WORDS).map(w => [w, W.ssoSay(w, { to })]), of = w => W.ssoSay(w, { to });
  ok('no reason sends them to another account, which Vdex cannot ask for there: it says where to sign out, and Try again', all.every(([, x]) => x.next !== 'other' && !/Use another account|Sign in there again/.test(x.text)) && ['domain', 'guest', 'other-company'].every(w => of(w).next === 'again' && of(w).text.includes(`Open ${to}, sign out there`)), J(all.filter(([, x]) => x.next === 'other')));
  ok('…and with any other provider that way on is still there', ['domain', 'guest', 'other-company'].every(w => W.ssoSay(w).next === 'other' && !/sign out there/.test(W.ssoSay(w).text)));
  ok('what is wrong on Vdex\'s side is not put on their company, and "We have been told" is said only of what Vdex\'s owner is told', ['signature', 'aud', 'nonce', 'auth-time-missing'].every(w => /fault on Vdex’s side/.test(of(w).text) && of(w).next === 'code') && J(all.filter(([, x]) => /have been told/.test(x.text)).map(x => x[0])) === J(['client-refused']) && /Vdex could not check/.test(of('exchange').text));
  ok('too long ago is never the word for it, as every sign-in there is a new one', !/too long ago/.test(of('auth-time-old').text + W.ssoSay('auth-time-old', { to, twice: true }).text) && of('auth-time-old').next === 'again');
  const other = W.ssoSay('not-invited', { email: 'x@acme.example', typed: 'jo@acme.example', to }); ok('another address than the one typed: which, how to change it, and what to ask an admin', /signed you in as x@acme\.example, not jo@acme\.example/.test(other.text) && other.text.includes('sign out there') && /invite exactly that address/.test(other.text) && other.copy === 'x@acme.example' && other.next === 'again', J(other));
  ok('none of it says "SAML", "Auth0", "SSO" or "IdP"', !/\bsaml|auth0|\bsso\b|\bidp\b/i.test(all.map(([, x]) => x.text + ' ' + x.ref).join(' ')));

  /* ---- the screens ---- */
  const { chromium } = require('playwright'), { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs')), { acceptTerms } = require(path.join(REPO, 'tests/helpers.cjs')), URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
  const org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS }), browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 780 }, serviceWorkers: 'block' }), errors = [], away = [], read = []; await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch { /* none */ } }); await ctx.addInitScript(acceptTerms());
    // The server's answers, one at a time; and Vdex's own service, which here only takes the person.
    let host = 'vdex-test.eu.auth0.com', company = to, finish = { status: 200, body: {} }; const starts = [];
    await ctx.route(u => u.pathname === '/org/sso/start', r => { starts.push(r.request().postDataJSON()); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sso: true, url: `https://${host}/authorize?state=s`, host, ...(company ? { to: company } : {}) }) }); });
    await ctx.route(u => u.pathname === '/org/sso/finish', r => r.fulfill({ status: finish.status, contentType: 'application/json', body: JSON.stringify(finish.body) }));
    await ctx.route(u => /auth0\.com$|^signin\.crowmade\.app$|okta\.com$/.test(u.hostname), r => { away.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Company</title>' }); });
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    const look = async () => { const s = await page.evaluate(() => { const a = document.querySelectorAll('.sheet'), s = a[a.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText.replace(/\s+/g, ' ') : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [], wide: document.documentElement.scrollWidth > innerWidth + 1 }; }); return s; };
    const is = async (fn, ms = 20000) => { const end = Date.now() + ms; let s = {}; for (;;) { try { s = await look(); if (fn(s)) break; } catch { /* the page is changing */ } if (Date.now() > end) break; await sleep(60); } read.push(s.text || ''); return s; };
    const tap = label => page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click(), open = async at => { await page.goto('about:blank'); await page.goto(URL0 + 'index.html' + at); };
    const address = async () => { await open('#team=join'); await is(s => s.title === 'Join a team'); await page.fill('#org-email', 'jo@acme.example'); await page.check('#org-agree'); await tap('Continue'); return is(s => s.title === STEP && !/Continue/.test(s.buttons.join())); };
    const STEP = 'Sign in with your company', BAD = 'Your sign-in did not finish', leave = async () => { await tap(STEP); await page.waitForFunction(() => document.title === 'Company'); }, trip = async (status, body) => { finish = { status, body }; await address(); await leave(); await open('#team=sso.v1.hand.back'); };
    let s = await address();
    ok('before leaving: the company\'s own address is where they sign in, and the one they pass is named as what it is', s.text.includes(`You sign in at ${to}, then come back here. On the way you pass vdex-test.eu.auth0.com, which Vdex uses for this.`) && !/iPhone/.test(s.text) && !s.wide, J(s));
    await leave(); await open(''); s = await is(v => /came back before/.test(v.text)); ok('come back with nothing: both are named again, from the note of the trip', s.text.includes(`You sign in at ${to}`) && s.text.includes('you pass vdex-test.eu.auth0.com'), J(s));
    company = 'login.new.example'; await tap(STEP); s = await is(v => /has moved/.test(v.text)); ok('the company\'s address has changed since it was said: that is said first', /has moved\. Check the address below/.test(s.text) && s.text.includes('login.new.example'), J(s)); company = to;
    host = 'signin.crowmade.app'; s = await address(); ok('at an address of Vdex\'s own: that it belongs to Vdex', s.text.includes('you pass signin.crowmade.app, which belongs to Vdex.'), J(s));
    company = 'a b<i>'; s = await address(); ok('an answer whose company address is none is as one without', s.text.includes('You sign in at signin.crowmade.app, then come back here.') && !/On the way/.test(s.text), J(s)); company = to;

    await trip(200, { link: 'code', email: 'jo@acme.example' }); s = await is(v => /just this once/.test(v.title)); ok('the first time\'s step has no "Use another account", and says what to do instead', !s.buttons.includes('Use another account') && s.buttons.includes('Try again') && s.text.includes(`Not you? Vdex can’t switch the account for you. Open ${to}, sign out there`), J(s));
    const n = starts.length; await tap('Try again'); await page.waitForFunction(() => document.title === 'Company'); ok('…and Try again asks for no other account', starts.length === n + 1 && !starts.at(-1).again, J(starts.at(-1)));
    await trip(200, { link: 'code', email: 'sam@acme.example' }); s = await is(v => v.title === 'Another address'); ok('another address than the one typed: the same', !s.buttons.includes('Use another account') && s.buttons[0] === 'Try again' && s.text.includes('sign out there') && s.buttons.includes('Carry on as sam@acme.example'), J(s));
    await trip(409, { error: 'sso-link', why: 'changed' }); s = await is(v => v.title === BAD); ok('the setup changed under them: that, and Try again', /was changed just now\. Try again\./.test(s.text) && s.buttons[0] === 'Try again', J(s));
    finish = { status: 200, body: {} }; await address(); await leave(); await open('#team=sso.x.saml-certificate'); s = await is(v => v.title === BAD); ok('a reason of the company\'s provider: something to tell an admin, in words that are no code', /Tell your admin: answer: certificate/.test(s.text) && s.buttons.includes('Email me a code instead'), J(s));
    await address(); await leave(); await open('#team=sso.x.other-company'); s = await is(v => v.title === BAD); ok('an account of another company: where to sign out, and no other way to switch', s.text.includes('sign out there') && !s.buttons.includes('Use another account') && s.buttons[0] === 'Try again', J(s));
    ok('nothing a member has read says "SAML", "Auth0", "SSO" or "IdP", but for the address itself', read.length > 9 && !/saml|auth0|\bsso\b|\bidp\b/i.test(read.join(' ').replace(/vdex-test\.eu\.auth0\.com/g, '')), J(read));

    company = ''; host = 'acme.okta.com'; await trip(200, { link: 'code', email: 'sam@acme.example' }); s = await is(v => v.title === 'Another address'); ok('with any other provider nothing of this is said, and another account can be asked for', s.buttons[0] === 'Use another account' && !/sign out there/.test(s.text), J(s));

    /* ---- on a device that is in the team ---- */
    const ada = await B.device(browser, '8'); await ada.page.route(u => u.pathname === '/org/sso/start', x => x.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sso: true, url: 'https://signin.crowmade.app/authorize?state=s', host: 'signin.crowmade.app', to }) })); await B.startTeam(org, ada, 'ada@acme.example'); await ada.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); });
    const words = await ada.page.evaluate(async () => { const C = await import('./js/org/company.js'), F = await import('./js/org/first-use.js'), out = {}; const S = F.kit.begin('x'); Object.assign(S.S, { email: 'ada@acme.example', again: false });
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { WebAuth: { start: async () => ({}) } } }; C.step(S, { host: 'signin.crowmade.app', to: 'login.acme.example' }); out.ios = document.querySelector('.sheet .sheet-body').innerText; delete window.Capacitor;
      window.vdexDesktop = { companySignIn: () => new Promise(() => {}), cancelCompanySignIn: async () => {} }; C.step(S, { host: 'signin.crowmade.app', to: 'login.acme.example' }); out.desk = document.querySelector('.sheet .sheet-body').innerText; [...document.querySelectorAll('.sheet .sheet-body button')].find(q => q.textContent === 'Sign in with your company').click();
      for (let i = 0; i < 80 && !/Waiting for your web browser/.test(document.querySelector('.sheet').innerText); i++) await new Promise(q => setTimeout(q, 50)); out.wait = document.querySelector('.sheet .sheet-body').innerText; delete window.vdexDesktop; S.close(); return out; });
    ok('in the desktop app: both are named before the web browser opens, and while it is open', /It opens in your web browser/.test(words.desk) && words.desk.includes('You sign in at login.acme.example') && /Vdex opened \S+ in your web browser, which takes you on to login\.acme\.example\./.test(words.wait), J(words));
    ok('on an iPhone it also says to tap Continue when the phone asks about that address', /If your iPhone asks about that address, tap Continue\./.test(words.ios), J(words));
    ok('no page errors', errors.length === 0 && ada.errors.length === 0, J([errors, ada.errors]));
  } finally { await browser.close(); await org.stop(); }
})().catch(e => ok('the spec ran to its end', false, String((e && e.stack) || e)));
