// Vdex for Organisations, company sign-in and a Vdex from before it (B6; docs/organisations-design.md §12.11). One device of
// the team runs js/org as it was before company sign-in. Beside a company sign-in that is not the only way in, it goes on
// as ever; once it is the only way, that device is signed out with its copy and what waits kept, an emailed code is
// refused in words it has, and the same device updated signs in with the company and sends what waited. And a Vdex with
// organisations off, or in no team, asks nothing about companies. Real devices against the Worker in workerd.
const path = require('path'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const { mockIdp } = require(path.join(REPO, 'tests/org-mock-idp.cjs')), { resolver, companySignIn } = require(path.join(REPO, 'tests/org-sso.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(100); } };
const BEFORE = 'daead5f';   // (the last commit before company sign-in; every module of js/org is served as it was there)
const files = new Set(execFileSync('git', ['-C', REPO, 'ls-tree', '-r', '--name-only', BEFORE, 'js/org'], { encoding: 'utf8' }).trim().split('\n')), kept = new Map();
const was = f => { if (!kept.has(f)) kept.set(f, execFileSync('git', ['-C', REPO, 'show', BEFORE + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 26 })); return kept.get(f); };
const look = d => d.page.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText : '', said: s && s.querySelector('.org-say') ? s.querySelector('.org-say').textContent : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [], toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|') }; });
const is = (d, title, ms) => until(async () => { const s = await look(d); return s.title === title && s; }, ms).then(async s => s || look(d));
const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const session = d => d.page.evaluate(async () => (await (await import('./js/org/api.js')).session()) || null);
const openAgain = d => d.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    const dns = resolver(), idp = mockIdp({ provider: 'okta', domain: 'acme.example' });
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100 }, outbound: async r => (await dns.handle(r.clone())) || idp.handle(r) });
    const served = new Set(), missed = new Set(), asked = [], old = r => { const f = 'js/org/' + new URL(r.request().url()).pathname.split('/js/org/')[1]; if (!files.has(f)) { missed.add(f); return r.fulfill({ status: 404, body: '' }); } served.add(f); return r.fulfill({ status: 200, contentType: 'text/javascript', body: was(f) }); }, isOld = u => u.pathname.includes('/js/org/');
    const aged = { newContext: async o => { const ctx = await browser.newContext({ ...o, serviceWorkers: 'block' }); await ctx.route(isOld, old); ctx.on('request', q => { const p = new URL(q.url()).pathname; if (p.startsWith('/org/')) asked.push(p); }); return ctx; } };
    const ada = await B.device(browser, '6'); await B.startTeam(org, ada, 'ada@acme.example');
    const bo = await B.device(aged, '6'); await B.joinTeam(org, ada, bo, 'bo@acme.example', ['bookings', 'crew']);
    const mid = await bo.page.evaluate(() => O.team.me.mid), did = await bo.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'device')).did);


    /* ---- company sign-in beside emailed codes ---- */
    const srv = await companySignIn({ org, admin: ada, idp, dns, domain: 'acme.example' }); await org.hooks({ ent: true, seats: 20 });
    await bo.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await O.sync.pull(O.team, { why: 'test' }); });
    const push = (id, title) => bo.page.evaluate(async ([i, t]) => { O.store.update(d => { d.bookings.push({ id: i, title: t, date: '2030-02-01', status: 'Confirmed', crew: [], gear: [], updatedAt: Date.now() }); }); await new Promise(r => setTimeout(r, 400)); await O.settle(O.team, 4000); return O.team.pending().n; }, [id, title]);
    const at = d => d.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* as it is */ } return O.store.db.bookings.map(b => b.id); });
    ok('(one device runs js/org as it was, which has no company sign-in)', served.has('js/org/api.js') && served.has('js/org/shell.js') && !files.has('js/org/company.js') && missed.size === 0, [...missed]);
    let r = await push('b1', 'First'); const there = await until(async () => (await at(ada)).includes('b1'));
    ok('company sign-in set up, with emailed codes as well: the older device goes on as before', r === 0 && there && (await session(bo)) !== null, r);
    await bo.page.evaluate(async () => { (await import('./js/org/api.js')).signOut(); }); await until(async () => !(await session(bo)), 5000); let s = await is(bo, 'Sign in again', 6000);
    if (s.title === 'Sign in again') await tap(bo, 'Sign in again'); else await openAgain(bo);
    await bo.page.waitForSelector('#org-email'); let after = Date.now(); await tap(bo, 'Email me a code'); await bo.page.waitForSelector('#org-code'); await bo.page.fill('#org-code', (await org.codeFor('bo@acme.example', { after })) || ''); await tap(bo, 'Continue');
    r = await until(() => session(bo));
    ok('…and signs in again with an emailed code, though its company could', r && r.mid === mid && !asked.some(p => p.startsWith('/org/sso')), [r && r.mid, asked.filter(p => /sso/.test(p))]);

    /* ---- company sign-in only ---- */
    await ada.page.evaluate(async t => { const v = { session: 30, ssoOnly: true }, when = Date.now(), x = O.team._; window.__p = { ...v, at: when, by: x.me.did, sig: await x.me.sign('policy', { t, policy: v, at: when }) }; }, srv.tid);
    const only = on => (async () => org.fetch('/_test/policy?team=' + encodeURIComponent(srv.tid), { method: 'POST', body: { put: on ? await ada.page.evaluate(() => window.__p) : null } }))();
    r = await only(true); ok('(the team takes the company’s sign-in only)', r.status === 200 && r.body.stored && r.body.stored.ssoOnly === true, r);
    const waits = await push('b2', 'Second, kept'); await until(async () => !(await session(bo)), 15000); s = await is(bo, '', 3000);
    const line = await until(() => bo.page.evaluate(() => { const l = document.getElementById('orgLine'); return !!l && !l.hidden && l.innerText; }));   // (it asked by itself once already in this visit: now its line does)
    r = await bo.page.evaluate(() => ({ there: !!window.vdexTeam.team, n: window.vdexTeam.team.pending().n, ids: O.store.db.bookings.map(b => b.id) }));
    ok('the older device is signed out, and says so; its copy and the change that waits are kept', waits >= 1 && (await session(bo)) === null && /signed out/i.test(line || '') && /Sign in again/.test(line) && r.there && r.n >= 1 && r.ids.includes('b2'), [waits, line, s, r]);
    ok('…the primary admin, who keeps emailed codes, is not', (await session(ada)) !== null && (await at(ada)).includes('b1'));
    // The server refuses the code itself where the address signs in with its company: answered for here, and held to it by spec 435.
    const verify = u => u.pathname === '/org/auth/verify', no = q => q.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"sso-only"}' }); await bo.ctx.route(verify, no);
    if (s.title === 'Sign in again') await tap(bo, 'Sign in again'); else await openAgain(bo);
    await bo.page.waitForSelector('#org-email'); await tap(bo, 'Email me a code'); await bo.page.waitForSelector('#org-code'); await bo.page.fill('#org-code', '123456'); await tap(bo, 'Continue'); s = await until(async () => { const v = await look(bo); return v.said && v; }) || await look(bo);
    ok('…an emailed code is refused there in words, never a code name, and nothing is lost', s.said.length > 10 && !/sso|undefined|\{/.test(s.said) && (await bo.page.evaluate(() => window.vdexTeam.team.pending().n)) >= 1, s);
    await bo.ctx.unroute(verify, no);

    /* ---- an older admin and the team's session length ---- */
    const policy = u => /^\/org\/t\/[^/]+\/policy$/.test(u.pathname), stub = q => (q.request().method() === 'POST' ? q.fulfill({ status: 426, contentType: 'application/json', body: '{"error":"proto"}' }) : q.fallback());
    await only(false); const cy = await B.device(aged, '6'); const joins = B.joinTeam(org, ada, cy, 'cy@acme.example', ['bookings']);
    await until(() => ada.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* again */ } const w = [...O.team._.waiting.values()]; for (const q of w) await O.team.admin.admit(q); return w.length; })); const cmid = await joins;
    await ada.page.evaluate(async m => { await O.team.admin.makeAdmin(m); await O.settle(); }, cmid);
    await cy.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); });
    await cy.ctx.route(policy, stub);
    r = await cy.page.evaluate(async () => { const el = document.createElement('div'); el.id = 'len'; document.body.append(el); (await import('./js/org/session-ui.js')).card(el, O.team); const end = Date.now() + 8000; while (!el.querySelector('input:not([disabled])') && Date.now() < end) await new Promise(res => setTimeout(res, 100)); const i = el.querySelector('[data-session="7"]'); i.click(); await new Promise(res => setTimeout(res, 1500)); return { toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), now: (el.querySelector('input:checked') || { dataset: {} }).dataset.session }; }).catch(e => String(e));
    ok('an older admin’s device that changes the session length is refused, says it could not be saved, and shows the length as it was', /could not be saved/.test(r.toast || '') && r.now === '30', r);
    await cy.ctx.unroute(policy, stub); await only(true);

    /* ---- the same device, updated ---- */
    await bo.page.goto('about:blank'); await bo.ctx.unroute(isOld, old); await srv.browser(bo); Object.assign(idp.person, { sub: 'bo', email: 'bo@acme.example', authTime: Date.now() - 60e3, claims: {} });
    await bo.page.goto(URL0); await until(() => bo.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); await openAgain(bo); s = await is(bo, 'Sign in with your company', 10000);
    ok('updated, the same device is offered its company’s sign-in at once', s.title === 'Sign in with your company', s);
    await tap(bo, 'Sign in with your company'); s = await is(bo, 'Check your email, just this once'); after = Date.now(); await tap(bo, 'Send the code'); await bo.page.waitForSelector('#org-code'); await bo.page.fill('#org-code', await until(() => srv.codeFor('bo@acme.example', { after }))); await tap(bo, 'Continue');
    r = await until(async () => { const v = await session(bo); return v && (await bo.page.evaluate(() => window.vdexTeam.team.pending().n)) === 0 && v; }, 25000);
    ok('…it signs in as the same member on the same device', r && r.mid === mid && (await bo.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'device')).did)) === did, [r, await look(bo)]);
    ok('…and what waited is sent', !!(await until(async () => (await at(ada)).includes('b2'))));
    for (const d of [ada, bo, cy]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);

    /* ---- organisations off, and a device in no team ---- */
    for (const [say, mode] of [['organisations off', ''], ['organisations on, on a device in no team', 'on']]) {
      await org.set({ vars: { ORG: mode } }); const ctx = await browser.newContext({ serviceWorkers: 'block' }), got = [], page = await ctx.newPage(); ctx.on('request', q => got.push(new URL(q.url()).pathname));
      await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} }); await ctx.addInitScript(require(path.join(REPO, 'tests/helpers.cjs')).acceptTerms());
      await page.goto(URL0 + (mode ? '' : 'index.html#team=sso.x.off')); await page.waitForSelector('#rolodex .drum-btn'); await sleep(1500);
      ok(`${say}: nothing is asked about a company, none of its files is loaded and nothing is shown`, !got.some(p => /^\/org\/sso|js\/org\/(company|sso)/.test(p)) && await page.evaluate(() => !document.querySelector('.sheet') && !/sign-in/i.test(document.querySelector('#page') ? document.querySelector('#page').innerText : '')), got.filter(p => /org/.test(p)));
      await ctx.close();
    }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close().catch(() => {}); if (org) await org.stop();
})();
