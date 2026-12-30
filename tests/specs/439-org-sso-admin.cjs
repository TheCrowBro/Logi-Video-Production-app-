// Vdex for Organisations, company sign-in as an admin sets it up (B6; js/org/sso.js, js/org/domains.js, js/org/session-ui.js):
// the card on the Team page from nothing to "the only way in": the domain, each provider's steps and settings, a test that
// goes to the provider and back, turning it on, the people linked, and "company sign-in only" with every state its words
// have; then changing it, turning it off and removing it, what the Notices card, the activity log and the frame say, and
// who sees none of it. Real pages against the organisation Worker in workerd, with a stand-in for the providers
// (tests/org-mock-idp.cjs). What is said here is what an admin reads, so the words are held to it.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs')), { mockIdp } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };
const PIN = '246813', DAY = 86400e3, SITE = 'https://vdex.crowmade.app', DOM = 'acme.example', COLOURS = ['dark', 'light'];
const I = k => '#org-sso-' + k;

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoAskMs: 0, ssoPerMinute: 5000 } });
    const idps = Object.fromEntries(['okta', 'entra', 'google', 'oidc'].map(p => [p, mockIdp({ provider: p, domain: DOM, now: () => org.now() })])); org.idps.push(...Object.values(idps));
    const okta = idps.okta; okta.redirects = [];
    browser = await chromium.launch();
    const leaks = [], away = []; let stay = false;
    // The provider's page, and the way back from it to this server (as tests/org-sso.cjs does it).
    const provider = async d => {
      await d.ctx.route(u => /(^|\.)crowmade\.app$/.test(u.hostname), r => { leaks.push(r.request().url()); return r.abort(); });
      for (const idp of Object.values(idps)) await d.ctx.route(u => u.href.startsWith(idp.at.authorize), async r => {
        const page = (to = '') => r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Company</title><h1>The company’s sign-in</h1>${to ? `<script>location.replace(${JSON.stringify(to)})</script>` : ''}` });
        away.push(new URL(r.request().url())); if (stay) return page();
        const res = await idp.handle(new Request(r.request().url())); if (res.status !== 302) return page();
        const back = new URL(res.headers.get('location')), a = await org.fetch(back.pathname + back.search, { raw: true, ip: d.ip }), to = a.headers.get('location') || '';
        return page(to.startsWith(SITE + '/') ? new URL(to.slice(SITE.length + 1), URL0).href : '');
      });
    };
    const ada = await B.device(browser, '7'), bea = await B.device(browser, '7'), cal = await B.device(browser, '7'), dan = await B.device(browser, '7'), eve = await B.device(browser, '7');
    const all = [ada, bea, cal, dan, eve]; for (const d of all) await d.page.setViewportSize({ width: 390, height: 844 });
    await provider(ada); await provider(bea);
    await org.hooks({ seats: 20 });
    await B.startTeam(org, ada, 'ada@' + DOM); const tid = await ada.page.evaluate(() => O.team.tid);
    const beaMid = await B.joinTeam(org, ada, bea, 'bea@' + DOM, ['bookings', 'crew']); const calMid = await B.joinTeam(org, ada, cal, 'cal@' + DOM, ['bookings']); await B.joinTeam(org, ada, dan, 'dan@other.example', ['bookings']);
    const pull = d => d.page.evaluate(async () => { const t = window.vdexTeam ? window.vdexTeam.team : O.team; const S = await import('./js/org/sync.js'); await S.pull(t, { why: 'test' }); await t._.run(() => {}); });
    // The Team page, in the shell, as it opens; the same again after a page load, behind the PIN once there is one.
    const page = async d => { await d.page.evaluate(async () => { const Sh = await import('./js/org/shell.js'); if (window.O) await Sh.open(O.team, { front: true }); await window.logiGo('team'); }); };
    const reload = async (d, pin = true) => { await d.page.goto('about:blank'); await d.page.goto(URL0); await unlock(d, pin); await until(() => d.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team)), 20000); await d.page.evaluate(() => window.logiGo('team')); };
    const unlock = async (d, pin = true) => { if (!pin) return; await d.page.waitForSelector('.lock'); await d.page.keyboard.type(PIN); await d.page.waitForFunction(() => !document.querySelector('.lock')); };
    const away2 = d => d.page.evaluate(() => window.logiGo(window.logiPage() === 'team' ? 'settings' : 'team'));
    const look = d => d.page.evaluate(() => {
      const r = document.querySelector('.org-sso'), t = q => (r && r.querySelector(q) ? r.querySelector(q).innerText.trim() : ''); if (!r) return { none: true };
      return { state: t('[data-sso-state]'), text: r.innerText, open: [...r.querySelectorAll('details[data-sso]')].filter(x => x.open).map(x => x.dataset.sso), heads: [...r.querySelectorAll('details[data-sso] > summary')].filter(x => !x.parentNode.hidden).map(x => x.textContent), said: [...r.querySelectorAll('[data-sso-said]')].map(x => x.textContent).filter(Boolean).join(' '),
        only: t('[data-sso-only]'), onlyAt: r.querySelector('[data-sso-only]') ? r.querySelector('[data-sso-only]').dataset.ssoOnly : '', box: r.querySelector('#org-sso-only') ? { checked: r.querySelector('#org-sso-only').checked, disabled: r.querySelector('#org-sso-only').disabled } : null, result: t('.org-sso-result'), focus: document.activeElement ? document.activeElement.id : '', busy: r.getAttribute('aria-busy'), wide: document.documentElement.scrollWidth > innerWidth + 1, address: t('#org-sso-address'),
        bad: Object.fromEntries([...r.querySelectorAll('[aria-invalid]')].map(i => [i.id.slice(8), i.getAttribute('aria-describedby').split(' ').map(k => document.getElementById(k).textContent).join(' ')])) };
    });
    const is = async (d, fn, ms) => { let s = null; await until(async () => { s = await look(d); return !s.none && !s.busy && fn(s); }, ms); return s || {}; };
    const sheet = d => d.page.evaluate(() => { const a = document.querySelectorAll('.sheet'), s = a[a.length - 1]; return s ? { title: s.getAttribute('aria-label'), text: s.querySelector('.sheet-body').innerText, focus: s.contains(document.activeElement) } : { title: '', text: '' }; });
    const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
    const pin = async (d, code = PIN) => { const f = d.page.locator('.sheet[aria-label="Your PIN"] form'); await f.locator('input').fill(code); await f.locator('button[type=submit]').click(); };
    const notices = d => d.page.evaluate(() => [...document.querySelectorAll('[data-part="notices"] .org-notice')].map(l => l.dataset.kind + ': ' + l.querySelector('p').innerText));
    // The card drawn aside, with what the server answers changed (`how` runs in the page: it gives req's stand-in and `out`).
    // window.__a: { el, posts: what it sent, end() }.
    const aside = async how => { await ada.page.evaluate(`window.__how = ${how}; 0`); await ada.page.evaluate(async () => {
      const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, el = document.createElement('div'), posts = [], o = window.__how(); document.body.append(el);
      const req = async (n, q) => { if (n === 'sso' && q && q.body) posts.push(q.body); return o.req ? o.req(n, q, t._.req) : t._.req(n, q); };
      const off = S.card(el, { ...t, _: { ...t._, req } }, { out: () => (o.out ? o.out() : '') }); window.__a = { el, posts, end() { off(); el.remove(); delete window.__a; } };
    }); };
    const drawn = (re, ms = 5000) => until(() => ada.page.evaluate(x => new RegExp(x).test(window.__a.el.innerText) && window.__a.el.innerText, re.source), ms).then(async v => v || 'not there: ' + (await ada.page.evaluate(() => window.__a.el.innerText)));
    const end = () => ada.page.evaluate(() => window.__a.end());
    const store = async (d, more) => { await d.page.evaluate(m => { if (m) localStorage.setItem('vdex-licence', JSON.stringify({ play: true })); else localStorage.removeItem('vdex-licence'); }, more); await away2(d); await away2(d); await sleep(700); };
    let r, s;

    /* ------------------------------------------------ without Enterprise ------------------------------------------------ */
    await page(ada); s = await is(ada, v => /Enterprise/.test(v.text || ''));
    ok('a team without Enterprise: one line that says what it is and what it comes with, and nothing to press; nobody is sent to buy what is not on sale', /Okta, Microsoft Entra, Google Workspace or another\. It comes with Enterprise\.$/.test(s.text.trim()) && (await ada.page.locator('.org-sso button').count()) === 0, s);
    const naming = () => ada.page.evaluate(() => /Company sign-in/.test(document.querySelector('[data-group=devices] > summary').textContent)), named = [];
    await store(ada, true); s = await look(ada); ok('…in a store app nothing of it is shown', s.none === true, s); await until(async () => !(await naming()), 3000); named.push(await naming()); await store(ada, false);
    ok('…and its group does not name it there; elsewhere it does, and it stands after the Activity log', named[0] === false && await until(naming) && await ada.page.evaluate(() => document.querySelector('.org-sso-slot').closest('.org-sec').previousElementSibling.dataset.section === 'activity'), named);

    /* ------------------------------------------------ the first part, the domain ------------------------------------------------ */
    await org.hooks({ ent: true }); await reload(ada, false); s = await is(ada, v => v.state === 'Not set up');
    ok('on Enterprise: not set up, with the first part open and no other', s.state === 'Not set up' && s.open.join() === 'domains' && /prove a domain first/.test(s.heads[0]) && s.heads.length === 3, s);
    await ada.page.fill('.org-domains input[data-dom="new"]', DOM); await ada.page.click('.org-domains [data-dom="add"]');
    const rec = await until(() => ada.page.evaluate(() => { const v = document.querySelectorAll('.org-dom-text'); return v.length > 1 && { name: v[0].textContent, text: v[1].textContent }; }));
    org.dns.set(rec.name, rec.text); await ada.page.click('.org-domains [data-dom="check"]'); s = await is(ada, v => /is proven$/.test(v.heads && v.heads[0]));
    ok('the domain proven, its summary says so', s.heads[0] === 'Your email domains, acme.example is proven', s.heads);
    r = await until(() => ada.page.evaluate(() => document.activeElement.dataset.dom === 'check')); const doms = await ada.page.evaluate(() => [document.querySelector('.org-domains').innerText, document.activeElement.tagName]);
    ok('…nothing still says to prove it, and the focus is on Check, where it was', !!r && /acme\.example is proven by its DNS record/.test(doms[0]) && !/Now prove it/.test(doms[0]), doms);

    /* ------------------------------------------------ each provider's settings ------------------------------------------------ */
    await reload(ada, false); s = await is(ada, v => v.open && v.open.join() === 'provider');
    ok('next is the provider, opened by itself; new devices are still let in by anyone, which is said with a way to change it', s.open.join() === 'provider' && /needs an admin to let each new device in/.test(s.text) && (await ada.page.locator(I('strict')).count()) === 1, s);
    await ada.page.click(I('strict')); s = await is(ada, v => !v.none && !/needs an admin to let/.test(v.text));
    ok('…turned on from here', (await ada.page.evaluate(() => window.vdexTeam.team.state.admit)) === 'strict', s.said);
    ok('Google is there but cannot be chosen while Vdex has no client there', await ada.page.locator(I('p-google')).isDisabled() && /Google Workspace, not available yet/.test(s.text), s.text);
    const seen = {};
    for (const p of ['okta', 'entra', 'oidc']) { await ada.page.check(I('p-' + p)); s = await is(ada, v => /\/org\/sso\/callback\//.test(v.address) && v.address !== (seen.last || {}).address, 8000); seen[p] = seen.last = s; }
    ok('each provider has its numbered steps with a redirect address of its own, before the boxes', ['okta', 'entra', 'oidc'].every(p => seen[p].address.startsWith(SITE + '/org/sso/callback/')) && new Set(['okta', 'entra', 'oidc'].map(p => seen[p].address)).size === 3 && /Okta Admin Console/.test(seen.okta.text) && /Certificates & secrets/.test(seen.entra.text) && /PKCE/.test(seen.oidc.text)
      && await ada.page.evaluate(a => { const c = document.getElementById('org-sso-address'), i = document.getElementById(a); return !!(c.compareDocumentPosition(i) & 4); }, 'org-sso-clientId'), seen);
    ok('…and the page is no wider than the phone in any of them', !seen.okta.wide && !seen.entra.wide && !seen.oidc.wide);
    await ada.page.check(I('p-okta')); s = await is(ada, v => /Okta Admin Console/.test(v.text) && /callback/.test(v.address) && v.address !== seen.oidc.address, 8000);
    await ada.page.click(I('save')); s = await is(ada, v => Object.keys(v.bad).length > 0);
    ok('Save with nothing typed: every box says what it wants, tied to it, and the focus goes to the first', s.focus === 'org-sso-issuer' && /Type your Okta address/.test(s.bad.issuer) && /Type the client ID/.test(s.bad.clientId) && /Type the client secret/.test(s.bad.secret), s);
    // Typed text outlasts the page's own redraws and a reload; the secret only the redraws.
    await ada.page.fill(I('issuer'), new URL(okta.issuer).host); await ada.page.fill(I('clientId'), 'half-typed'); await ada.page.fill(I('secret'), 'not-kept-anywhere');
    r = await ada.page.evaluate(async () => { const said = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { said.push(t); } } }); Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); document.getElementById('org-sso-send').click(); await new Promise(q => setTimeout(q, 200)); return said; });
    ok('Send these steps to someone: the steps, the redirect address and what to bring back; never what was typed, the secret least of all', r.length === 1 && /Okta Admin Console/.test(r[0]) && r[0].includes((await look(ada)).address) && /- Client secret/.test(r[0]) && /in a safe way, not by email/.test(r[0]) && /DNS record for Vdex only for a team your own company runs/.test(r[0]) && !/half-typed|not-kept-anywhere/.test(r[0]), r);
    await ada.page.evaluate(() => { const t = window.vdexTeam.team; for (const fn of t._.listeners.billing) fn({}); }); await sleep(300);
    r = await ada.page.evaluate(() => ['issuer', 'clientId', 'secret'].map(k => document.getElementById('org-sso-' + k).value));
    ok('a billing answer that redraws Team settings leaves what is typed here', r[1] === 'half-typed' && r[2] === 'not-kept-anywhere', r); await sleep(500);
    await ada.page.focus(I('secret')); await ada.page.evaluate(async () => { document.querySelector('[data-part="settings"]').dataset.old = '1'; (await import('./js/store.js')).touch(); }); await until(() => ada.page.evaluate(() => !document.querySelector('[data-part="settings"][data-old]')));
    r = await ada.page.evaluate(() => [document.getElementById('org-sso-secret').value, document.activeElement.id, document.querySelector('details[data-sso=provider]').open]);
    ok('…and so does the whole page drawn again, as when a colleague’s change arrives: the secret, the open part and the focus', r[0] === 'not-kept-anywhere' && r[1] === 'org-sso-secret' && r[2], r); await sleep(500);
    const raw = await ada.page.evaluate(async () => { const out = []; for (const { name } of await indexedDB.databases()) { const db = await new Promise(res => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); }); for (const st of db.objectStoreNames) { const l = await new Promise(res => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => res(q.result); }); for (const v of l) { const f = o => { if (typeof o === 'string') out.push(o); else if (o instanceof ArrayBuffer || ArrayBuffer.isView(o)) out.push(new TextDecoder('latin1').decode(o)); else if (o && typeof o === 'object' && !(o instanceof CryptoKey)) Object.values(o).forEach(f); }; f(v); } } db.close(); } return out.join('\n') + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }); });
    ok('…and it is nowhere on the device in the clear, nor the secret anywhere at all', raw.length > 1000 && !raw.includes('half-typed') && !raw.includes('not-kept-anywhere'));
    await reload(ada, false); await is(ada, v => v.open && v.open.join() === 'provider' && /callback/.test(v.address));
    r = await ada.page.evaluate(() => ['issuer', 'clientId', 'secret'].map(k => document.getElementById('org-sso-' + k).value));
    ok('after the page is opened again the address and the client ID are still there, and the secret is not', r[0] === new URL(okta.issuer).host && r[1] === 'half-typed' && r[2] === '', r);
    // Refusals, each under its box.
    await ada.page.fill(I('issuer'), 'nobody.example'); await ada.page.fill(I('secret'), okta.secret); await ada.page.click(I('save')); s = await is(ada, v => !!v.bad.issuer);
    ok('an address with no sign-in at it is refused under its box, with what was typed kept', /did not answer|no sign-in at that address/.test(s.bad.issuer) && s.focus === 'org-sso-issuer' && (await ada.page.inputValue(I('secret'))) === okta.secret, s);
    // The good one.
    await ada.page.fill(I('issuer'), new URL(okta.issuer).host); await ada.page.fill(I('clientId'), okta.clientId); okta.redirects = [s.address];
    await ada.page.click(I('save')); s = await is(ada, v => v.state === 'Set up, not tested yet');
    ok('saved: the provider answered, the next part opens with the focus on it, and nobody can use it yet', s.state === 'Set up, not tested yet' && s.open.join() === 'try' && s.focus === 'org-sso-s-try' && /Your provider, Okta, done/.test(s.heads[1]) && /Now try it/.test(s.said), s);
    ok('…the secret is not shown again: the box says one is saved', (await ada.page.inputValue(I('secret'))) === '' && /A secret is saved\. Type a new one to replace it\./.test(await ada.page.textContent(I('secret-hint'))));

    /* ------------------------------------------------ the test, there and back ------------------------------------------------ */
    await ada.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN);
    okta.hostile = { error: 'access_denied' }; await ada.page.click(I('test')); await unlock(ada); s = await is(ada, v => /did not work/i.test(v.result || '') && v.focus === 'org-sso-result', 25000);
    ok('a test the provider refused: back behind the PIN on the Team page, with the cause for an admin and the focus on it', /It did not work, so nothing has changed\./i.test(s.result) && /Check that you are given the Vdex app there/.test(s.result) && s.focus === 'org-sso-result' && s.open.join() === 'try', s);
    okta.hostile = {}; okta.person = { sub: 'x1', email: 'ada@elsewhere.example', authTime: Date.now() - 60e3, claims: {} }; await ada.page.click(I('test')); await unlock(ada); s = await is(ada, v => /not at a domain/.test(v.result || ''), 25000);
    ok('…an address at a domain the team has not proven', /not at a domain your team has proven/.test(s.result), s);
    stay = true; await ada.page.click(I('test')); await ada.page.waitForFunction(() => document.title === 'Company'); await ada.page.goto(URL0); await unlock(ada); await until(() => ada.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team)), 20000); await ada.page.evaluate(() => window.logiGo('team')); s = await is(ada, v => /came back before it finished/.test(v.result || ''), 15000); stay = false;
    ok('…and somebody who came back with nothing is told so', /You came back before it finished/.test(s.result), s);
    okta.person = { sub: 'ada', email: 'ada@' + DOM, authTime: Date.now() - 60e3, claims: { vdex_session_days: 14 } }; const token0 = await ada.page.evaluate(async () => (await (await import('./js/org/api.js')).session()).token);
    await ada.page.click(I('test')); await unlock(ada); s = await is(ada, v => /It works/i.test(v.result || '') && v.focus === 'org-sso-result', 25000);
    ok('a test that works says who signed in, that the domain is proven, and the company’s own length', /It works\./i.test(s.result) && s.result.includes('ada@' + DOM) && /acme\.example is proven/.test(s.result) && /every 14 days/.test(s.result) && s.focus === 'org-sso-result' && s.state === 'Tested, not on yet', s);
    ok('…it asked the provider for the admin’s own address, and signed nobody in: this device’s own sign-in is as it was', away.at(-1).searchParams.get('login_hint') === 'ada@' + DOM && (await ada.page.evaluate(async () => (await (await import('./js/org/api.js')).session()).token)) === token0);
    ok('…a page went nowhere it should not', leaks.length === 0, leaks);

    /* ------------------------------------------------ on ------------------------------------------------ */
    await ada.page.click(I('on')); s = await is(ada, v => /^On\./.test(v.state || ''));
    ok('turned on: who can use it is said', s.state === 'On. People at acme.example can use it.' && /Tell your team/.test(s.text), s);
    r = await until(async () => { r = await ada.page.evaluate(() => { const b = document.getElementById('org-strict'), t = document.querySelector('.org-settings'); return { on: b.checked, held: b.disabled, hint: document.getElementById('org-strict-hint').textContent, session: t.querySelector('.org-session').textContent }; }); return r.held && /14 days/.test(r.session) && r; }) || r;
    ok('Approve each device myself is ticked and out of reach, with the reason; the session card speaks of the company’s sign-in and its own length', r.on && r.held && /^Company sign-in needs this\./.test(r.hint) && /with your company’s sign-in or an email code/.test(r.session) && /says every 14 days, so that is used/.test(r.session), r);

    /* ------------------------------------------------ people ------------------------------------------------ */
    r = await ada.page.evaluate(async () => { const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, w = S.whom(t, ['acme.example']), n = l => l.map(m => m.email).sort().join(); return { covered: n(w.covered), primary: w.primary.email, elsewhere: n(w.elsewhere), here: n(w.here), under: n(S.whom(t, ['mail.acme.example']).covered) }; });
    ok('who is covered: staff at the proven domain, never the primary admin, nor another domain or a name under it', r.covered === 'bea@acme.example,cal@acme.example' && r.primary === 'ada@acme.example' && r.elsewhere === 'dan@other.example' && r.here.split(',').length === 3 && r.under === '', r);
    r = await ada.page.evaluate(async () => { const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, w = S.whom({ ...t, members: () => [...t.members(), { mid: 'j', role: 'member', state: 'member', email: 'Jo@bücher.example' }, { mid: 'k', role: 'member', state: 'member', email: 'kim@XN--bcher-kva.example' }] }, ['xn--bcher-kva.example']); return [w.covered.map(m => m.mid).join(), w.here.map(m => m.mid).join(), w.elsewhere.some(m => m.mid === 'j')]; });
    ok('…an address with an international name in its own letters keeps emailed codes, as the server has it', r[0] === 'k' && r[1] === 'k' && r[2], r);
    // Bea signs in with the company for the first time (through the Worker's own routes, from her own device).
    const link = async (d, email) => {
      Object.assign(okta.person, { sub: 'sub-' + email, email, authTime: Date.now() - 60e3 }); const after = Date.now();
      const to = await d.page.evaluate(e => O.api.signIn.company.start(e), email), res = await okta.handle(new Request(to.url)), back = new URL(res.headers.get('location')), a = await org.fetch(back.pathname + back.search, { raw: true, ip: d.ip }), h = decodeURIComponent((a.headers.get('location') || '').split('#team=sso.')[1] || '');
      await d.page.evaluate(x => O.api.signIn.company.finish(x, { send: true }), h); const code = await until(() => { const m = org.mail.filter(x => x.to === email && x.at >= after && /^Your Vdex code: \d{6}$/.test(x.subject)).at(-1); return m && m.subject.slice(-6); });
      return d.page.evaluate(async ([x, c]) => { const f = await O.api.signIn.company.finish(x, { code: c }); await f.keep(); return f.email; }, [h, code]);
    };
    r = await bea.page.evaluate(async () => { const real = window.fetch, out = []; for (const to of ['login.acme.example', 'login.acme.example:8443', undefined, 7, ['login.acme.example'], 'https://x.example/', 'a b.example', '<b>x</b>.example', 'x'.repeat(300) + '.example']) { window.fetch = async () => new Response(JSON.stringify({ sso: true, url: 'https://way.example/a', host: 'way.example', to }), { headers: { 'Content-Type': 'application/json' } }); try { out.push(await O.api.signIn.company.start('bea@acme.example')); } finally { window.fetch = real; } } return out; });
    ok('where the person will sign in, when the address that opens is only on the way there, is taken only if it is a plain name', JSON.stringify(r.map(x => x.to || '')) === JSON.stringify(['login.acme.example', 'login.acme.example:8443', '', '', '', '', '', '', '']) && r.every(x => x.host === 'way.example'), r);
    ok('(Bea signs in with the company)', (await link(bea, 'bea@' + DOM)) === 'bea@' + DOM);
    await reload(ada); s = await is(ada, v => /1 of 3/.test((v.heads || []).join()));
    await ada.page.click(I('s-people')); r = await ada.page.evaluate(() => document.querySelector('details[data-sso=people]').innerText);
    ok('People: how many have used it, and who has, since when', /1 of 3 people at acme\.example has used company sign-in\./.test(r) && /TEAM-SECRET bea, since /.test(r), r);
    await ada.page.click('details[data-sso=people] details summary'); r = await ada.page.evaluate(() => document.querySelector('details[data-sso=people] details').innerText);
    ok('…and who has not', /cal/.test(r) && !/bea/.test(r) && !/dan/.test(r), r);

    /* ------------------------------------------------ company sign-in only ------------------------------------------------ */
    s = await look(ada);
    ok('the switch is there, off, and may be turned on after the test an hour ago at most', s.box && !s.box.checked && !s.box.disabled && /Staff at your proven domains must use company sign-in\. The primary admin \(You\), freelancers, guests and people at other domains keep email codes\./.test(s.text), s.box);
    await ada.page.click(I('only')); await until(async () => (await sheet(ada)).title === 'Only company sign-in?'); r = await sheet(ada);
    ok('it opens a sheet first: who has to, who is signed out, who keeps codes, who has never used it', /2 people at acme\.example sign in with your company from now on/.test(r.text) && /signed in with an email code are signed out now/.test(r.text) && /These keep email codes: .*\(primary admin\); TEAM-SECRET dan, whose address is not at a proven domain\./.test(r.text)
      && /1 of the 2 has not used company sign-in yet: TEAM-SECRET cal\./.test(r.text) && /older Vdex has to update/.test(r.text) && r.text.includes('ada@' + DOM + ' can still sign in with an email code and turn this off') && !/You are one of them/.test(r.text) && r.focus, r);
    ok('…and nothing is changed yet', !(await look(ada)).box.checked);
    await tap(ada, 'Not now'); s = await look(ada); ok('Not now leaves it off, with the focus back on the box', !s.box.checked && s.focus === 'org-sso-only', s.focus);
    await ada.page.click(I('only')); await until(async () => (await sheet(ada)).title === 'Only company sign-in?'); await tap(ada, 'Turn it on'); await pin(ada); s = await is(ada, v => v.onlyAt === 'on', 15000);
    ok('Turn it on asks for the PIN, and then it is on, with who last set it and when', s.onlyAt === 'on' && s.box.checked && /^On\. The sign-in settings were last changed by you on /.test(s.only) && s.state === 'On, and the only way in for staff' && (await sheet(ada)).title === '', s);
    const policy = async () => (await org.fetch('/_test/ask', { method: 'POST', body: { tid, op: 'policyFor', body: {} } })).body;
    ok('…the server holds it', (await policy()).ssoOnly === true, await policy());
    r = await bea.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'); return S.read(O.team); });
    ok('another device checks the signature on it', r.ssoOnly === true && r.checked === true && !r.paused, r);
    // The length and the switch are one signed value: a change of one keeps the other, also when both are made at once.
    await ada.page.locator('.org-settings [data-session="7"]').check(); await ada.page.locator('.org-settings [data-session-save]').click(); await until(async () => (await policy()).session === 7);
    ok('a new session length leaves the switch on', (await policy()).ssoOnly === true && (await policy()).session === 7, await policy());
    r = await ada.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'), t = window.vdexTeam.team, x = { ...t._, req: async (n, o) => { const g = await t._.req(n, o); if (!o || !o.body) { await S.set(t, { session: 30 }); } return g; } }; try { await S.set({ ...t, _: x }, { session: 1 }); return 'set'; } catch (e) { return e.code + ': ' + S.setSay(e); } });
    ok('…and of two admins at once the second is told, and undoes nothing', r === 'conflict: Another admin has just changed this. Look again, then choose.' && (await policy()).session === 30 && (await policy()).ssoOnly === true, [r, await policy()]);
    // Every state in words.
    const redraw = async () => { await pull(ada); await away2(ada); await away2(ada); };
    await org.hooks({ ent: false, entEnded: Date.now() - DAY }); await redraw(); s = await is(ada, v => v.onlyAt === 'enterprise');
    ok('Enterprise ended: on, paused, in words; the settings cannot be changed, turning off and removing can', /^On, paused: Enterprise ended\. Everyone can sign in with an email code until the team is on Enterprise again\.$/.test(s.only) && /these settings cannot be changed\. Company sign-in still works\./.test(s.text) && (await ada.page.locator(I('save')).count()) === 0 && (await ada.page.locator(I('test')).count()) === 0 && (await ada.page.locator(I('off')).count()) === 1 && (await ada.page.locator(I('remove')).count()) === 1 && s.box.checked && !s.box.disabled, s);
    await store(ada, true); s = await is(ada, v => v.onlyAt === 'enterprise'); ok('…in a store app its state is still said, with no word on buying', /Enterprise has ended/.test(s.text) && !/Subscription|comes with|Buy|buy/.test(s.text), s.text); await store(ada, false);
    await org.hooks({ ent: false, entEnded: null, entGrace: Date.now() + 9 * DAY }); await redraw(); s = await is(ada, v => /carries on/.test(v.text || ''));
    ok('in the 30 days after it: carries on, until when', /Enterprise has ended\. Company sign-in carries on, and its settings can be changed until \d+ \w+ \d{4}\./.test(s.text), [s.text]);
    await org.hooks({ entGrace: null, ent: false, entEnded: Date.now() - DAY }); await redraw(); await is(ada, v => v.onlyAt === 'enterprise');
    await ada.page.evaluate(() => { window.__toasts = []; window.__seen = new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent); }); window.__seen.observe(document.body, { childList: true }); });
    const toasts = d => d.page.evaluate(() => window.__toasts);
    await org.hooks({ entGrace: null, entEnded: null, ent: true }); await pull(ada); s = await is(ada, v => v.onlyAt === 'on');
    ok('Enterprise again, with the card open: on again, from the same signed value, and it is said', s.onlyAt === 'on' && (await toasts(ada)).includes('Company sign-in only applies again.'), [s, await toasts(ada)]);
    // Another domain while the switch is on: its people are held to it from the moment it is proven.
    const dom = k => ada.page.locator(`.org-domains [data-domain="other.example"] [data-dom="${k}"]`), other = () => ada.page.evaluate(() => { const l = document.querySelector('.org-domains [data-domain="other.example"]'); return l ? { text: l.innerText, state: l.dataset.state, focus: document.activeElement.dataset.dom || '' } : {}; });
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=domains]').open = true; }); await ada.page.fill('.org-domains input[data-dom="new"]', 'other.example'); await ada.page.click('.org-domains [data-dom="add"]'); r = await until(async () => { const o = await other(); return o.state && o; });
    ok('a domain added while company sign-in only is on: before it is proven it says whom that takes in', /Company sign-in only is on\. As soon as other\.example is proven, its one person signs in with your company, and can no longer use an email code\. Check first that they are given Vdex at your provider\./.test(r.text), r);
    await ada.page.evaluate(() => { document.querySelector('.org-domains [data-domain="other.example"] [data-dom-mail]').open = true; }); const at0 = Date.now(); await ada.page.locator('.org-domains [data-domain="other.example"] select').selectOption('postmaster'); await dom('send').click(); const c0 = await until(() => { const m = org.mail.find(x => x.to === 'postmaster@other.example' && x.at >= at0); return m && /^\d{6}/.exec(m.subject)[0]; });
    await dom('code').fill(c0); await dom('use').click(); r = await other();
    ok('…the emailed code asks before it is used', r.state === 'new' && /Go on\? Once other\.example is proven, those at it who used an email code are signed out\./.test(r.text) && r.focus === 'use-yes', r);
    await dom('use-no').click(); r = [await other(), await dom('code').inputValue()]; ok('…Not now leaves it, and the code typed', r[0].state === 'new' && r[1] === c0 && r[0].focus === 'use', r);
    const rec2 = await ada.page.evaluate(() => [...document.querySelectorAll('.org-domains [data-domain="other.example"] .org-dom-text')].map(x => x.textContent)); org.dns.set(rec2[0], rec2[1]);
    await dom('check').click(); r = await other(); ok('…and so does Check', r.state === 'new' && r.focus === 'check-yes', r);
    await dom('check-yes').click(); r = await until(async () => { const o = await other(); return o.state === 'dns' && o; });
    ok('…gone on with, it is proven, and whom that took in is said', /other\.example is proven by its DNS record\. From now on its one person signs in with your company\./.test(r.text) && !/As soon as/.test(r.text), r);
    await is(ada, v => /2 of 2|acme\.example and other\.example/.test(v.heads[0])); r = await dan.page.evaluate(() => O.team._.req('policy').then(() => 'in', e => e.code + ' ' + (e.body || {}).why)); ok('…as the server has it', r === 'unauthorised sso', r);
    r = await until(async () => (await other()).focus === 'check'); ok('…with the focus on its Check, as Go on is gone', !!r, await other());
    await dom('remove').click(); await dom('remove-yes').click(); await until(async () => !(await other()).state); await is(ada, v => v.heads[0] === 'Your email domains, acme.example is proven');
    r = await until(() => ada.page.evaluate(() => document.activeElement.dataset.dom === 'new')); ok('…and once it is removed, on the box that adds one', !!r, await ada.page.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));
    r = await ada.page.evaluate(async () => { // the card for answers the server could give, drawn aside
      const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, el = document.createElement('div'), out = {}; document.body.append(el); const wait = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(q => setTimeout(q, 50)); };
      const draw = async (k, pol, sso, sel) => { const x = { ...t._, req: async (n, o) => { const g = await t._.req(n, o); return n === 'policy' ? pol(g) : n === 'sso' ? sso(g) : g; } }; const off = S.card(el, { ...t, _: x }); await wait(() => el.querySelector(sel)); const e = el.querySelector(sel); out[k] = [e ? e.textContent : '', el.querySelector('[data-sso-state]').textContent, (el.querySelector('#org-sso-only') || {}).checked, [...el.querySelectorAll('.org-sso > .stack p')].map(p => p.textContent).join(' ')]; off(); el.replaceChildren(); };
      const same = g => g, eff = p => g => ({ ...g, effective: { ...g.effective, ssoOnly: false, paused: p } });
      await draw('domain', eff('domain'), g => ({ ...g, domains: [] }), '[data-sso-only=domain]'); await draw('setup', eff('setup'), g => ({ ...g, live: null, links: [] }), '[data-sso-only=setup]');
      await draw('forged', g => ({ ...g, policy: { ...g.policy, session: 1 }, session: 1 }), same, '[data-sso-only=unsure]');
      await draw('untested', g => ({ ...g, policy: null, effective: { session: 30 } }), g => ({ ...g, test: { ...g.test, at: Date.now() - 61 * 60e3 }, links: [] }), '[data-sso-only=untested]');
      await draw('failing', same, g => ({ ...g, fail: { at: Date.now(), why: 'client-refused' } }), '[data-sso-only=on]'); el.remove(); return out; });
    ok('paused for want of a domain, or of a setup, each in its words', r.domain[0] === 'On, paused: no email domain is proven. Everyone can sign in with an email code.' && r.domain[1] === 'Off: no proven domain' && r.setup[0] === 'On, paused: company sign-in is not set up. Everyone can sign in with an email code.' && r.setup[2] === true, r);
    ok('a value changed on the server: “could not check who set this”, never shown as anyone’s', r.forged[0] === 'Vdex could not check who set this. Set it again to be sure.', r.forged);
    ok('no test in the last hour: it says to try first', /^Try company sign-in first \(it must have worked in the last hour\)\./.test(r.untested[0]) && r.untested[2] === false, r.untested);
    ok('a provider that refuses Vdex: something needs the admin, and what', r.failing[1] === 'On, but something needs you' && /no longer accepts Vdex’s client secret/.test(r.failing[3]), r.failing);
    // The same, by what else is so at that moment: a setup that has stopped working, Enterprise over or ending, no domain, Google.
    r = await ada.page.evaluate(async () => {
      const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, me = t._.me.did, n = Date.now(), out = {}, wait = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(q => setTimeout(q, 50)); };
      const draw = async (k, { pol = g => g, sso = g => g, billing = t.billing }) => {
        const el = document.createElement('div'); document.body.append(el); const T2 = { ...t, billing, _: { ...t._, req: async (q, o) => { const g = await t._.req(q, o); return q === 'policy' ? pol(g) : q === 'sso' ? sso(g) : g; } } }, off = S.card(el, T2); await wait(() => el.querySelector('[data-sso=try] .actions'));
        const b = el.querySelector('#org-sso-test'), only = el.querySelector('#org-sso-only'); out[k] = { text: el.textContent, state: el.querySelector('[data-sso-state]').textContent, head: el.querySelector('#org-sso-s-try').textContent, test: b ? b.textContent + (b.classList.contains('primary') ? '!' : '') : '', tell: !!el.querySelector('#org-sso-tell'), can: !!only && !only.disabled, rows: S.rows(T2).map(l => l.dataset.kind + ': ' + l.querySelector('p').textContent) }; off(); el.remove(); };
      const good = g => ({ ...g, test: { live: true, by: me, at: n - 5 * 60e3, email: 'ada@acme.example' } }), bad = g => ({ ...good(g), fail: { at: n, why: 'client-refused' }, recent: false }), none = g => ({ ...g, policy: null, effective: { session: 30 } }), over = g => ({ ...g, effective: { ...g.effective, ssoOnly: false, paused: 'enterprise' } }), google = l => g => ({ ...good(g), live: { ...g.live, provider: 'google', hd: 'acme.example' }, domains: l });
      await draw('works', { sso: good, pol: none }); await draw('broke', { sso: bad }); await draw('ended', { sso: g => ({ ...bad(g), ent: false }), pol: over, billing: { ent: false, entEnded: n } }); await draw('over', { sso: g => ({ ...g, ent: false }), pol: over, billing: { ent: false, entEnded: n } });
      await draw('bare', { sso: g => ({ ...g, domains: [] }) }); await draw('grace', { billing: { ent: false, entGrace: n + 9 * 86400e3 } }); await draw('elsewhere', { sso: g => ({ ...good(g), recent: false }), pol: none });
      await draw('google', { sso: google(['acme.example', 'other.example']), pol: none }); await draw('lost', { sso: google(['other.example']) }); return out; });
    ok('a test that worked is not shown once the setup has stopped working since: Test it is what to do', /It works\./.test(r.works.text) && r.works.test === 'Test it again' && !/It works\./.test(r.broke.text) && r.broke.test === 'Test it!', [r.works, r.broke]);
    ok('Enterprise over and the setup failing: one sentence that says both, with nothing to type in a box that is not there', /Enterprise has ended, and company sign-in has stopped working\. Its settings can be changed again only with Enterprise\. Everyone can sign in with an email code\./.test(r.ended.text) && !/still works|type it|You can try it/.test(r.ended.text) && r.ended.rows.some(x => /^sso-fail: Company sign-in stopped working at .* only with Enterprise\. Everyone can sign in with an email code\.$/.test(x)), r.ended);
    ok('Test it speaks of trying only where there is a button for it, and of telling the team only where somebody can use it', /Company sign-in is on\./.test(r.over.text) && !/You can try it/.test(r.over.text) && r.over.test === '' && r.over.tell && /Company sign-in is off until a domain is proven\./.test(r.bare.text) && !r.bare.tell && r.bare.head === 'Test it' && !/Company sign-in is on\./.test(r.bare.text), [r.over, r.bare]);
    ok('while Enterprise’s 30 days run out, the card and the Notices card say that the switch pauses after them', /After that, Company sign-in only is paused: everyone can sign in with an email code again\./.test(r.grace.text) && r.grace.rows.some(x => /^sso-grace: Enterprise has ended, so Company sign-in only is paused after \d+ \w+ \d{4}: everyone can sign in with an email code again\.$/.test(x)) && !r.works.rows.some(x => /^sso-grace/.test(x)), r.grace);
    ok('the switch is offered only where the server would take it: not for a sign-in on another device', r.works.can && !r.elsewhere.can && /Try company sign-in first/.test(r.elsewhere.text), [r.works, r.elsewhere]);
    ok('with Google only the people at the one domain it names are counted, and that domain is named where it is missing', r.google.state === 'On. People at acme.example can use it.' && /Staff at acme\.example must use company sign-in\./.test(r.google.text) && / of 3 people at acme\.example /.test(r.google.text) && r.lost.state === 'Off: acme.example is not proven' && /Company sign-in is off until acme\.example is proven\./.test(r.lost.text), [r.google, r.lost]);
    r = await ada.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'), t = window.vdexTeam.team, x = { ...t._, req: async (n, o) => { const g = await t._.req(n, o); return { ...g, policy: { ...g.policy, session: 1 }, session: 1 }; } }; try { await S.set({ ...t, _: x }, { session: 7 }); return 'set'; } catch (e) { return e.code + ': ' + S.setSay(e); } });
    ok('…and a new length does not sign a switch nobody vouches for', /^unsure: Vdex could not check who set Company sign-in only\. Set that again first/.test(r), r);
    ok('the last proven domain asks before it is removed, with how many it is about', await (async () => { await ada.page.evaluate(() => { document.querySelector('details[data-sso=domains]').open = true; }); await ada.page.click('.org-domains [data-dom="remove"]'); const t = await ada.page.textContent('.org-domains'); await ada.page.click('.org-domains [data-dom="remove-no"]'); return t.includes('Remove acme.example? Company sign-in for its 2 people stops at once, and they sign in with an email code.'); })());

    /* ------------------------------------------------ words elsewhere: the notice, the Notices card, the log ------------------------------------------------ */
    await bea.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); });
    await ada.page.evaluate(() => window.logiGo('bookings')); 
    await ada.page.evaluate(async m => { const D = await import('./js/org/domains.js'); D.notice({ t: 'domainNotice', what: 'sso-relink', mid: m }); }, beaMid); await until(async () => (await sheet(ada)).title === 'Company sign-in'); r = await sheet(ada);
    ok('on another page an admin is told whose company account has changed', /TEAM-SECRET bea’s company account has changed, so Vdex has stopped their sign-in\. If you know why, unlink them in Company sign-in, People\./.test(r.text), r);
    await tap(ada, 'Open Company sign-in'); s = await is(ada, v => v.open && v.open.includes('people') && v.focus === 'org-sso-s-people');
    ok('…and taken there', s.focus === 'org-sso-s-people', s);
    okta.hostile = {};
    r = await ada.page.evaluate(async () => { const D = await import('./js/org/domains.js'), out = []; const t = window.vdexTeam.team; for (const [w, d] of [['failing', 'a.example'], ['taking', 'a.example'], ['lapsed', 'a.example'], ['yours', 'a.example'], ['proven', 'a.example']]) out.push(D.noticeWords(w, d)); D.notice({ what: 'sso-failing' }, { ...t, can: () => false }); return { out, sheets: document.querySelectorAll('.sheet').length }; });
    ok('…each notice has its words, what only redraws has none, and somebody who is no admin is told nothing', r.out.slice(0, 4).every(Boolean) && r.out[4] === '' && r.sheets === 0, r);
    r = await ada.page.evaluate(async () => { const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, n = Date.now(), DAY = 86400e3, el = document.createElement('div'); document.body.append(el); let rows = [];
      const sso = g => ({ ...g, fail: { at: n, why: 'unreachable' }, live: { ...g.live, secretEnds: n + 6 * DAY } }), d = o => ({ at: 1, by: 'd', record: { name: 'n', text: 't' }, ...o });
      const dom = g => ({ ...g, domains: { 'a.example': d({ stands: true, how: 'dns', failing: n, lapse: n + 14 * DAY }), 'b.example': d({ stands: true, how: 'mail', until: n + 9 * DAY }), 'c.example': d({ stands: true, how: 'mail', until: n + 99 * DAY, taking: { from: n + 7 * DAY } }), 'd.example': d({ lapsed: { why: 'dns' } }), 'e.example': d({ stands: true, how: 'mail', until: n + 99 * DAY }) } });
      const T2 = { ...t, _: { ...t._, req: async (k, o) => { const g = await t._.req(k, o); return k === 'sso' ? sso(g) : k === 'domains' ? dom(g) : g; } } }; const off = S.card(el, T2); for (let i = 0; i < 100 && rows.length < 6; i++) { await new Promise(q => setTimeout(q, 50)); rows = S.rows(T2); } off(); el.remove(); return rows.map(l => l.dataset.kind + ': ' + l.querySelector('p').textContent); });
    ok('the Notices card has a row for each thing an admin has to look at, with its day, and for nothing else', r.length === 6 && ['sso-fail: Company sign-in stopped working at', 'sso-secret: The client secret for company sign-in runs out on', 'dom-failing: Vdex can no longer find the DNS record for a.example. Put it back by', 'dom-ending: The proof of b.example runs out on', 'dom-taking: Another team has proven c.example by a DNS record. It becomes theirs on', 'dom-lapsed: d.example is no longer proven'].every(w => r.some(x => x.startsWith(w))), r);

    /* ------------------------------------------------ new settings beside the live ones ------------------------------------------------ */
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await ada.page.fill(I('clientId'), 'client-2'); await ada.page.fill(I('secret'), 'another-secret-22'); const was = (await look(ada)).address;
    await ada.page.click(I('save')); await is(ada, v => /redirect address of its own/.test(v.said || '')); await ada.page.click(I('s-provider')); s = await is(ada, v => /callback/.test(v.address));
    ok('another app at the same provider: a new address, which is said; what is in use stays in use', s.address !== was && s.state === 'On, and the only way in for staff' && /In use now: Okta/.test(s.text) && /not in use until you have tried them/.test(s.text), s);
    ok('…and it is not offered to be turned on untested', (await ada.page.locator(I('on')).count()) === 0);
    await ada.page.click(I('discard')); s = await is(ada, v => /What was in use is still in use/.test(v.said || ''));
    ok('…Forget these changes goes back to what is in use', s.address === was && (await ada.page.inputValue(I('clientId'))) === okta.clientId, s);

    /* ------------------------------------------------ off, unlink, and gone ------------------------------------------------ */
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=people]').open = true; }); await ada.page.click(`[data-sso-link="${beaMid}"] button`); await until(async () => /^Unlink/.test((await sheet(ada)).title)); r = await sheet(ada); await tap(ada, 'Unlink'); s = await is(ada, v => /0 of 3/.test((v.heads || []).join()));
    ok('Unlink asks first, and says what happens', /They stay signed in; next time they do the first sign-in again, with an emailed code\./.test(r.text) && /0 of 3/.test(s.heads.join()), [r, s.heads]);
    await ada.page.click(I('only')); await pin(ada, '111111'); await sleep(400); ok('a wrong PIN turns nothing off', (await policy()).ssoOnly === true && (await look(ada)).box.checked);
    await ada.page.click(I('only')); await pin(ada); s = await is(ada, v => v.box && !v.box.checked);
    ok('with the right one the switch is off: everyone can use a code again', !(await policy()).ssoOnly && /Everyone can use an email code again\./.test(s.said), s);

    // A new secret beside the settings in use, and what "off" does to it.
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await ada.page.fill(I('secret'), okta.secret); await ada.page.click(I('save')); await is(ada, v => /Now try it/.test(v.said || ''));
    await ada.page.click(I('off')); r = await sheet(ada); await tap(ada, 'Not now'); ok('Turn it off says that new settings saved and not turned on are deleted', /The new settings you saved and have not turned on are deleted\./.test(r.text), r);
    await aside(() => ({ req: async (n, o, real) => { const g = await real(n, o); return n === 'sso' && !(o && o.body) ? { ...g, test: { live: true, by: g.live.by, at: Date.now(), why: 'denied' } } : g; } })); r = await drawn(/did not work/i);
    ok('a test of the settings in use is shown also while new ones wait, and as theirs', /The settings in use now:\s*It did not work, so nothing has changed\.\s*Your provider did not let you in/i.test(r) && await ada.page.evaluate(() => !!window.__a.el.querySelector('#org-sso-result')) && /Test it\b(?! again)/.test(r), r); await end();
    // Another app: the sheet that replaces what is in use.
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); Object.assign(okta, { clientId: 'client-3', secret: 'another-secret-33', redirects: null }); await ada.page.fill(I('clientId'), okta.clientId); await ada.page.fill(I('secret'), okta.secret); await ada.page.click(I('save')); await is(ada, v => /redirect address of its own/.test(v.said || ''));
    okta.person = { sub: 'ada', email: 'ada@' + DOM, authTime: Date.now() - 60e3, claims: {} }; await ada.page.click(I('test')); await unlock(ada); await is(ada, v => /It works/i.test(v.result || ''), 25000); await ada.page.click(I('on')); await until(async () => /new settings/.test((await sheet(ada)).title)); r = await sheet(ada);
    ok('another app in place of the one in use: a sheet says that nobody is signed out, and that everyone does the first sign-in again', r.title === 'Use the new settings?' && /used from now on\. Nobody is signed out\./.test(r.text) && /Everyone does the first sign-in again, with an emailed code\./.test(r.text), r);
    await tap(ada, 'Turn it on'); s = await is(ada, v => /Company sign-in is on\./.test(v.said || '')); ok('…and it is in use', /^On\./.test(s.state) && (await ada.page.locator(I('on')).count()) === 0 && (await ada.page.locator(I('discard')).count()) === 0 && (await org.peek({ team: tid })).ssoIds.length === 0, s);

    // Another admin meanwhile: what is turned off or removed is never other than what the sheet said.
    const behind = what => ada.page.evaluate(async w => { const { b64u } = await import('./js/org/keys.js'), t = window.vdexTeam.team, x = t._, g = await x.req('sso'), sso = w === 'on' ? { do: 'on', v: g.next.v } : { do: w }, at = Math.max(Date.now(), ...[g.live, g.next].map(q => (q ? q.at + 1 : 0))); void b64u; await x.req('sso', { body: { ...sso, at, sig: await x.me.sign('policy', { t: x.tid, sso, at }) } }); }, what);
    const slots = () => ada.page.evaluate(async () => { const g = await window.vdexTeam.team._.req('sso'); return [!!g.live, !!(g.next && g.next.saved)].join(); });
    await behind('off'); await ada.page.click(I('remove')); r = [await sheet(ada)]; await tap(ada, 'Remove it'); await pin(ada); await until(async () => /changed since you looked/.test((await sheet(ada)).text)); r.push(await sheet(ada));
    ok('turned off by somebody else since: Remove does nothing, says why, and says anew what it would do', /links to company accounts are forgotten/.test(r[0].text) && /The settings have changed since you looked\. Check them, then try again\./.test(r[1].text) && /The settings you saved are deleted\. Nobody signs in with them now\./.test(r[1].text) && (await slots()) === 'false,true', [r, await slots()]);
    await tap(ada, 'Not now'); s = await look(ada); ok('…and the card shows them as they are', s.state === 'Tested, not on yet', s.state);
    await behind('on'); await ada.page.click(I('remove')); r = [await sheet(ada)]; await tap(ada, 'Remove it'); await pin(ada); await until(async () => /changed since you looked/.test((await sheet(ada)).text)); r.push(await sheet(ada));
    ok('turned on by somebody else since, while this card still shows a draft: it is not deleted', /Nobody signs in with them now/.test(r[0].text) && /links to company accounts are forgotten/.test(r[1].text) && (await slots()) === 'true,false', [r, await slots()]);
    await tap(ada, 'Not now');

    // The desktop app: the test goes to the person's own web browser, which may never answer.
    await ada.page.evaluate(() => { window.__trips = []; window.vdexDesktop = { companySignIn: url => new Promise(res => { const l = window.__trips; if (l.length) l.at(-1).res({ error: 'replaced' }); l.push({ url, res }); }), cancelCompanySignIn: async () => { window.__stopped = (window.__stopped || 0) + 1; window.__trips.at(-1).res({ error: 'cancelled' }); } }; document.querySelector('details[data-sso=try]').open = true; });
    await ada.page.click(I('test')); s = await is(ada, v => /in your web browser/.test(v.text || ''));
    ok('in the desktop app a test says that the web browser has opened, and where, with Open the page again and Cancel', s.text.includes(`Vdex opened ${new URL(okta.issuer).host} in your web browser. Sign in there, and Vdex carries on by itself.`) && (await ada.page.locator(I('trip-open')).count()) === 1 && (await ada.page.locator(I('trip-stop')).count()) === 1 && !s.busy, s);
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await ada.page.click(I('save')); s = await is(ada, v => /saved already/.test(v.said || ''), 4000); ok('…meanwhile the rest of the card can be used', /These are the settings that are saved already/.test(s.said), s.said);
    await ada.page.click(I('trip-open')); r = await until(() => ada.page.evaluate(() => window.__trips.length === 2 && window.__trips[0].url === window.__trips[1].url)); s = await look(ada); ok('…the page is opened again, and the first one’s end changes nothing', !!r && /in your web browser/.test(s.text), s.text);
    await ada.page.click(I('trip-stop')); s = await is(ada, v => /redirect address/.test(v.result || '') && v.focus === 'org-sso-result'); ok('…cancelled, it says what the likeliest mistake is, and it can be tried again', /copy the address in step 2 again/.test(s.result) && s.focus === 'org-sso-result' && await ada.page.evaluate(() => window.__stopped === 1) && (await ada.page.locator(I('test')).count()) === 1, s);
    await ada.page.click(I('test')); const url = await until(() => ada.page.evaluate(() => window.__trips.length === 3 && window.__trips[2].url)), res = await okta.handle(new Request(url)), back = new URL(res.headers.get('location')), a = await org.fetch(back.pathname + back.search, { raw: true, ip: ada.ip }), home = new URL(a.headers.get('location'));
    await ada.page.evaluate(v => window.__trips[2].res({ sso: v }), home.searchParams.get('sso')); s = await is(ada, v => /It works/i.test(v.result || '') && v.focus === 'org-sso-result'); ok('…and its answer comes in by itself', home.hostname === '127.0.0.1' && /It works/i.test(s.result) && !/in your web browser/.test(s.text) && s.focus === 'org-sso-result', [home.href, s.focus, s]);
    await ada.page.evaluate(() => { delete window.vdexDesktop; });
    // The iPhone app: the phone's own window, closed before the end.
    await ada.page.evaluate(() => { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { WebAuth: { start: async () => ({}) } } }; }); await ada.page.click(I('test')); s = await is(ada, v => /window was closed/.test(v.said || '')); await ada.page.evaluate(() => { delete window.Capacitor; });
    ok('in the iPhone app a closed sign-in window is said as that', /The sign-in window was closed before it finished\. Nothing was changed\./.test(s.said) && !/tell your admin/.test(s.said), s.said);
    // A sign-in there from too long ago: no number that may be wrong, and the next test asks for a new one.
    await aside(() => ({ req: async (n, o, real) => { if (n === 'sso' && o && o.body) throw Object.assign(new Error('x'), { code: 'offline' }); const g = await real(n, o); return n === 'sso' ? { ...g, test: { live: true, by: g.live.by, at: Date.now(), why: 'auth-time-old' } } : g; } })); r = await drawn(/longer ago/);
    ok('a provider’s sign-in from too long ago: no number of days', /longer ago than your team allows/.test(r) && !/30 days ago/.test(r), r); await ada.page.evaluate(() => window.__a.el.querySelector('#org-sso-test').click()); r = await until(() => ada.page.evaluate(() => window.__a.posts[0])); ok('…and the next test asks for a sign-in made now', r && r.do === 'test' && r.again === 'fresh', r); await end();

    // The card on a device that could not read it, once it can.
    await aside(() => { window.__out = 'Signed out, say.'; return { out: () => window.__out }; }); r = await drawn(/Signed out/); await ada.page.evaluate(() => { window.__out = ''; dispatchEvent(new Event('org-change')); }); r = await drawn(/People at acme\.example can use it/);
    ok('signed in again with the Team page open, the card is there', /People at acme\.example can use it/.test(r) && !/Signed out/.test(r), r); await end();
    await aside(() => ({ req: async (n, o, real) => { if (!window.__net) throw Object.assign(new Error('x'), { code: 'offline' }); return real(n, o); } })); r = await drawn(/Check the connection/); const again = () => ada.page.evaluate(() => window.__a.el.querySelector('#org-sso-load').click());
    await again(); await sleep(300); const r1 = await drawn(/Check the connection/); await ada.page.evaluate(() => { window.__net = 1; }); await again(); s = await drawn(/People at acme\.example can use it/); ok('…and one that could not be fetched has Try again', /could not be fetched/.test(r1) && /People at acme\.example can use it/.test(s), [r1, s]); await end();
    await ada.page.evaluate(() => { window.__net = 0; }); await aside(() => ({ req: async (n, o, real) => { if (!window.__net) throw Object.assign(new Error('x'), { code: 'offline' }); return real(n, o); } })); await drawn(/Check the connection/); await ada.page.evaluate(() => { window.__net = 1; window.vdexTeam.team._.emit('sync', {}); }); s = await drawn(/People at acme\.example can use it/); ok('…or comes by itself as the team is reached again', /People at acme\.example can use it/.test(s), s); await end();

    // An admin who is one of those the switch is about, signed in with an emailed code.
    await B.signIn(org, cal, 'cal@' + DOM, 'join'); await ada.page.evaluate(m => window.vdexTeam.team.admin.makeAdmin(m), calMid);   // (his emailed code of before was ended by the switch)
    await provider(cal); await reload(cal, false); await until(async () => { await pull(cal); return cal.page.evaluate(() => window.vdexTeam.team.can('admin')); }, 20000);
    await away2(cal); await away2(cal); await is(cal, v => /^On\./.test(v.state || '')); okta.person = { sub: 'cal', email: 'cal@' + DOM, authTime: Date.now() - 60e3, claims: {} };
    await cal.page.evaluate(() => { document.querySelector('details[data-sso=try]').open = true; }); await cal.page.click(I('test')); await is(cal, v => /cal@acme\.example/.test(v.result || ''), 25000);
    await cal.page.evaluate(() => { window.__toasts = []; new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent); }).observe(document.body, { childList: true }); });
    const open0 = await is(ada, v => v.box && !v.box.checked, 5000);
    await cal.page.click(I('only')); await until(async () => (await sheet(cal)).title === 'Only company sign-in?'); r = await sheet(cal); await tap(cal, 'Turn it on'); s = await is(cal, v => /signed out of the team/.test(v.text || ''));
    ok('a covered admin turns it on: they are told they are one of them, it is on, and they are told to sign in with the company, not that it failed', /You are one of them\./.test(r.text) && (await policy()).ssoOnly === true && /This device is signed out of the team\. Sign in again/.test(s.text) && (await cal.page.evaluate(() => document.querySelectorAll('.sheet[aria-label="Only company sign-in?"]').length)) === 0 && (await toasts(cal)).includes('Company sign-in only is on. Sign in again with your company.'), [r, s, await toasts(cal), await sheet(cal)]);
    s = await is(ada, v => v.onlyAt === 'on', 8000); ok('…and the card another admin has open shows it by itself', s.onlyAt === 'on' && s.box.checked && s.state === 'On, and the only way in for staff' && !!open0.box && !open0.box.checked, [open0, s]);
    await reload(ada); await is(ada, v => v.onlyAt === 'on'); r = await until(() => ada.page.evaluate(() => { const e = document.querySelector('.org-settings [data-session-said]'); return e && e.textContent; }));
    ok('the session card does not say that the one who turned the switch chose the length', r === 'The sign-in settings were last changed by TEAM-SECRET cal.', r);
    await ada.page.click(I('remove')); r = await sheet(ada); await ada.ctx.route(u => /\/sso$/.test(u.pathname), q => (q.request().method() === 'POST' ? q.abort() : q.fallback())); await tap(ada, 'Remove it'); await pin(ada);
    await until(async () => /only is off now/.test((await sheet(ada)).text), 20000); s = await sheet(ada);
    ok('Remove says everything it does; if only its first half goes through, that is said', /links to company accounts are forgotten/.test(r.text) && /Company sign-in only is turned off too\./.test(r.text) && /Company sign-in only is off now, but the rest did not go through\./.test(s.text) && !(await policy()).ssoOnly, [r, s]);
    await ada.ctx.unroute(u => /\/sso$/.test(u.pathname)).catch(() => {}); await ada.ctx.unrouteAll({ behavior: 'ignoreErrors' }); await provider(ada);
    r = await sheet(ada); ok('…and the sheet no longer speaks of the switch', !/is turned off too/.test(r.text), r);
    await tap(ada, 'Remove it'); await pin(ada); s = await is(ada, v => v.state === 'Not set up', 15000); r = (await org.peek({ team: tid })); const kv = JSON.stringify(r);
    ok('…and pressed again it is all gone, the links too', s.state === 'Not set up' && !kv.includes(okta.clientId) && (r.ssoIds || []).length === 0 && !s.box, [s, (r.ssoIds || []).length]);
    r = await until(() => ada.page.evaluate(() => { const b = document.getElementById('org-strict'); return !b.disabled && b.checked; })); ok('Approve each device myself is the admin’s to change again', !!r);
    r = await ada.page.evaluate(async () => { const A = await import('./js/org/activity.js'); await A.upkeep(window.vdexTeam.team); const g = await A.read(window.vdexTeam.team); return g.rows.filter(x => x.group === 'settings').map(x => A.line(x)); });
    const has = w => r.some(x => x.includes(w));
    ok('the activity log has each of these, by whom, and no secret or address of the provider’s', has('set up company sign-in with Okta') && has('turned on company sign-in with Okta') && has('turned on company sign-in only') && has('turned off company sign-in only') && has('changed the company sign-in settings') && has('removed company sign-in') && has('unlinked the company account of “TEAM-SECRET bea”') && !JSON.stringify(r).includes('idp.example'), r);
    r = await ada.page.evaluate(async t => { const A = await import('./js/org/activity.js'), team = window.vdexTeam.team, x = { ...team._, req: async () => ({ entries: ['failing', 'relink', 'primary-code', 'newer'].map((w, i) => ({ seq: 90 + i, at: 5, ev: { k: 'sso', w, ...(w === 'relink' ? { mid: t } : {}) } })), mine: [], held: [] }) }; return (await A.page({ ...team, _: x })).rows.map(x1 => A.line(x1)); }, beaMid);
    ok('…and what the server saw, in words', /^Company sign-in stopped working/.test(r[0]) && /^TEAM-SECRET bea signed in with another company account/.test(r[1]) && r[2] === 'The primary admin signed in with an email code while company sign-in only was on' && r[3] === 'Company sign-in changed', r);

    /* ------------------------------------------------ Entra and Google, whole ------------------------------------------------ */
    await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: idps.google.clientId, ORG_GOOGLE_CLIENT_SECRET: idps.google.secret } });
    const whole = async (p, fill) => {
      await reload(ada); await is(ada, v => v.state === 'Not set up'); await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await ada.page.check(I('p-' + p));
      if (p !== 'google') await is(ada, v => /callback/.test(v.address)); await fill(); await ada.page.click(I('save')); let v = await is(ada, q => q.state === 'Set up, not tested yet'); if (v.state !== 'Set up, not tested yet') return v;
      idps[p].person = { sub: 'ada', email: 'ada@' + DOM, authTime: Date.now() - 60e3, claims: {} }; await ada.page.click(I('test')); await unlock(ada); await is(ada, q => /It works/i.test(q.result || ''), 25000); await ada.page.click(I('on')); v = await is(ada, q => /^On\./.test(q.state || '')); return v;
    };
    s = await whole('entra', async () => { await ada.page.fill(I('tenant'), 'not-a-guid'); await ada.page.fill(I('clientId'), idps.entra.clientId); await ada.page.fill(I('secret'), idps.entra.secret); await ada.page.click(I('save')); const v = await is(ada, q => !!q.bad.tenant); ok('Entra: a wrong directory ID is said under its box', /It looks like 1234abcd-/.test(v.bad.tenant), v.bad); await ada.page.fill(I('tenant'), idps.entra.tenant); await ada.page.fill(I('ends'), new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10)); });
    ok('Entra goes the whole way; the day its secret runs out is on the Notices card', /^On\./.test(s.state) && !s.wide && (await until(async () => (await notices(ada)).some(x => /sso-secret: The client secret for company sign-in runs out on .* Make a new one at Microsoft Entra/.test(x)))), [s, await notices(ada)]);
    await ada.page.click(I('off')); await tap(ada, 'Turn it off'); await pin(ada); s = await is(ada, v => v.state === 'Tested, not on yet');
    ok('Turn it off keeps the settings, still tested, ready to be turned on again', s.state === 'Tested, not on yet' && (await ada.page.locator(I('on')).count()) === 1, s);
    await ada.page.click(I('remove')); r = await sheet(ada); await tap(ada, 'Remove it'); await pin(ada); await is(ada, v => v.state === 'Not set up');
    ok('…settings that are not in use are removed with words of their own', /The settings you saved are deleted\. Nobody signs in with them now\./.test(r.text), r);
    s = await whole('google', async () => { ok('Google: nothing to set up there, only the domain to choose', /Nothing to set up at Google/.test((await look(ada)).text) && (await ada.page.locator(I('secret')).count()) === 0 && (await ada.page.locator(I('address')).count()) === 0); await ada.page.selectOption(I('hd'), DOM); });
    ok('Google goes the whole way', /^On\./.test(s.state), s);
    // The switch on, Vdex's own client at Google gone, and another setup turned on: the switch is back with it, which is said.
    await ada.page.click(I('only')); await tap(ada, 'Turn it on'); await pin(ada); await is(ada, v => v.onlyAt === 'on'); await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: '', ORG_GOOGLE_CLIENT_SECRET: '' } }); await reload(ada); s = await is(ada, v => v.onlyAt === 'setup'); ok('(the switch waits for a setup)', s.onlyAt === 'setup', s);
    await ada.page.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await ada.page.check(I('p-okta')); await is(ada, v => /callback/.test(v.address)); await ada.page.fill(I('issuer'), new URL(okta.issuer).host); await ada.page.fill(I('clientId'), okta.clientId); await ada.page.fill(I('secret'), okta.secret); await ada.page.click(I('save')); await is(ada, v => /Now try it/.test(v.said || ''));
    okta.person = { sub: 'ada', email: 'ada@' + DOM, authTime: Date.now() - 60e3, claims: {} }; await ada.page.click(I('test')); await unlock(ada); await is(ada, v => /It works/i.test(v.result || ''), 25000); await ada.page.click(I('on')); await until(async () => /settings/.test((await sheet(ada)).title)); r = await sheet(ada);
    ok('a setup turned on while the switch waits for one: the sheet says it applies again, and to whom', /Company sign-in only applies again as soon as this is on\. 2 people at acme\.example sign in with your company from now on\. Those who signed in with an email code are signed out now\./.test(r.text) && !/Nobody is signed out/.test(r.text), r);
    await tap(ada, 'Turn it on'); s = await is(ada, v => v.onlyAt === 'on'); ok('…and then the card says that it does', s.onlyAt === 'on' && s.state === 'On, and the only way in for staff' && /company sign-in only applies again/.test(s.said), s);
    // The notice before a session ends, for one whose length the company gave.
    r = await ada.page.evaluate(async () => {
      const db = await (await import('./js/org/idb.js')).open(), S = await import('./js/org/session-ui.js'), s0 = await db.get('meta', 'session'), chan = new BroadcastChannel('vdex-org-session'), fresh = async v => { await db.put('meta', 'session', v); chan.postMessage({ t: 'signed-in' }); await new Promise(q => setTimeout(q, 200)); }, out = [];
      for (const own of [true, undefined]) { await fresh({ ...s0, days: 14, aat: Date.now() - 13.5 * 86400e3, own }); const stop = S.watch({ tid: s0.tid }, () => {}); for (let i = 0; i < 40 && !document.querySelector('[data-session-notice]'); i++) await new Promise(q => setTimeout(q, 50)); const n = document.querySelector('[data-session-notice]'); out.push(n ? n.textContent : ''); if (n) n.querySelector('.btn.ghost').click(); stop(); }
      await fresh(s0); chan.close(); return out; });
    ok('the notice before a session ends says whose length it is: the company’s, or the team’s', /Your company asks everyone to sign in again every 14 days/.test(r[0]) && /Your team asks everyone/.test(r[1]), r);

    /* ------------------------------------------------ reading and reach ------------------------------------------------ */
    const contrast = d => d.page.evaluate(() => {
      const lum = c => { const [q, w, e] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * q + .7152 * w + .0722 * e; }, rgb = s2 => { const m = s2.match(/[\d.]+/g).map(Number); return m.length > 3 && m[3] < 1 ? null : m.slice(0, 3); };
      const bg = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c) return c; } return [255, 255, 255]; }, out = [];
      for (const e of document.querySelectorAll('.org-sso *')) { if (!e.offsetParent || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || e.disabled || e.matches('.btn.primary') || e.closest('label:has(input:disabled)')) continue; const a = lum(rgb(getComputedStyle(e).color)), b = lum(bg(e)), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); if (k < 4.5) out.push([e.textContent.slice(0, 40), Math.round(k * 10) / 10, getComputedStyle(e).color, bg(e).join()]); }
      return out; });
    await ada.page.evaluate(() => { document.documentElement.dataset.text = 'xlarge'; for (const d of document.querySelectorAll('.org-sso details')) d.open = true; }); await ada.page.setViewportSize({ width: 320, height: 700 }); await sleep(400);
    r = await ada.page.evaluate(() => { const root = document.querySelector('.org-sso'); return { wide: document.documentElement.scrollWidth > innerWidth + 1, out: [...root.querySelectorAll('*')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.tagName + ':' + e.textContent.slice(0, 30)), small: [...root.querySelectorAll('button, summary, .check, select, input:not([type=radio]):not([type=checkbox])')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.tagName + ':' + (e.id || e.textContent.slice(0, 30))), unnamed: [...root.querySelectorAll('input, select')].filter(i => !(i.labels && i.labels.length)).length, legend: !!root.querySelector('fieldset > legend') }; });
    ok('320 px in Extra large: nothing runs off the side, everything to press is 44 px high, every box has its label', !r.wide && r.out.length === 0 && r.small.length === 0 && r.unnamed === 0 && r.legend, r);
    for (const c of COLOURS) { await ada.page.evaluate(v => { document.documentElement.dataset.scheme = v; }, c); await sleep(900); r = await contrast(ada); ok(`every word stands out enough in the ${c} colours (4.5 to 1)`, r.length === 0, r); }
    // By the keyboard alone: from the summary into the boxes.
    await ada.page.evaluate(() => { for (const d of document.querySelectorAll('.org-sso details')) d.open = false; document.getElementById('org-sso-s-provider').focus(); }); await ada.page.keyboard.press('Enter'); await ada.page.keyboard.press('Tab'); r = await ada.page.evaluate(() => [document.querySelector('details[data-sso=provider]').open, document.activeElement.type, document.activeElement.name]);
    ok('the keyboard opens a part and goes on into it', r[0] && r[1] === 'radio' && r[2] === 'org-sso-p', r);

    /* ------------------------------------------------ who sees none of it ------------------------------------------------ */
    await pull(bea).catch(() => {}); await page(bea); await sleep(800); s = await look(bea);
    ok('a member sees no card', s.none === true && (await bea.page.evaluate(() => !document.querySelector('.org-sso-slot .card') && !performance.getEntriesByType('resource').some(e => /org\/sso\.js/.test(e.name)))), s);
    for (const [d, email, more] of [[eve, 'eve@' + DOM, { role: 'freelancer' }]]) {
      const inv = await ada.page.evaluate(([e, m]) => window.vdexTeam.team.admin.invite({ email: e, name: 'Eve', pages: [], mail: false, ...m }).catch(x => ({ bad: x.code })), [email, more]);
      if (inv.bad) { console.log('(a freelancer cannot be invited here yet: ' + inv.bad + ')'); continue; } void d;
      r = await ada.page.evaluate(async () => { const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, l = [...t.members(), { mid: 'f', role: 'freelancer', state: 'member', email: 'f@acme.example' }, { mid: 'g', role: 'guest', state: 'member', email: 'g@acme.example' }, { mid: 'i', role: 'member', state: 'invited', email: 'i@acme.example' }], w = S.whom({ ...t, members: () => l }, ['acme.example']); return [w.covered.map(m => m.mid), w.outside.map(m => m.mid)]; });
      ok('freelancers and guests are never covered, wherever their address is, nor somebody only invited', !r[0].some(m => ['f', 'g', 'i'].includes(m)) && r[1].join() === 'f,g', r);
    }
    await ada.page.evaluate(() => { document.documentElement.dataset.text = ''; }); r = await ada.page.evaluate(async () => { const S = await import('./js/org/sso.js'), t = window.vdexTeam.team, el = document.createElement('div'); document.body.append(el); const off = S.card(el, t, { out: () => 'Signed out, say.' }); await new Promise(q => setTimeout(q, 600)); const v = [el.innerText, el.querySelectorAll('button, input').length]; off(); el.remove(); return v; });
    ok('on a device that is signed out or out of its team: a line that says so, and nothing to press', /Signed out, say\./.test(r[0]) && r[1] === 0, r);
    const errors = all.flatMap(d => d.errors); ok('no page errors', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
