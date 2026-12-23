// Vdex for Organisations, company sign-in over SAML from start to finish (B6, Part D), with nothing of Vdex's own stood in
// for: the admin's acts through the real routes, the Meter's list and deleting, a member's way in and back. Auth0 and the
// company behind it are tests/org-mock-auth0.cjs. First the server alone (theServer): what a change of certificate does to
// everybody's links when Auth0 really has it, or really may; then real pages (theScreens): an admin sets it up, a member
// comes in, and the certificate is changed under them. 450 to 453 have each half's every case.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { mockAuth0 } = require(path.join(REPO, 'tests/org-mock-auth0.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 1200), DAY = 86400e3, MIN = 60e3, HOST = 'vdex-test.eu.auth0.com', AT = 'login.acme.example', SITE = 'https://vdex.crowmade.app';
const pem = n => fs.readFileSync(path.join(REPO, 'tests/fixtures/saml/certs', n + '.pem'), 'utf8'), bare = n => pem(n).replace(/-----[^-]+-----|\s/g, '');
const xml = (cert, signIn = `https://${AT}/saml`) => `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://${AT}/id"><IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${bare(cert)}</X509Certificate></X509Data></KeyInfo></KeyDescriptor><SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${signIn}"/></IDPSSODescriptor></EntityDescriptor>`;
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch { v = false; } if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 60)); } };
const LIMITS = { ssoAskMs: 0, auth0PaceMs: 0, auth0WaitMs: 20 };
// Auth0, and the company's metadata at `site` (path → text).
const service = now => { const a = mockAuth0({ host: HOST, now }), site = new Map(); return { a, site, web: { handle: async q => { const u = new URL(q.url); return !['idp.acme.example', 'files.stranger.example'].includes(u.hostname) ? undefined : new Response(site.get(u.pathname) || 'no', { status: site.has(u.pathname) ? 200 : 404 }); } } }; };
const U = p => 'https://idp.acme.example' + p;

async function theServer() {
  const { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs')), S = await ssoOrg({ limits: LIMITS }), { org } = S, { keys } = org.K; let r;
  try {
    const { a, site, web } = service(() => org.now()); S.idps.push(a, web); await org.set({ vars: a.vars });
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), bea = await S.member(ada, 'bea@acme.example'), cat = await S.member(ada, 'cat@acme.example'), P = '/t/' + ada.tid + '/sso';
    const sha = async t => keys.b64u.enc(await keys.sha256(keys.utf8(t))); let last = 0;
    const act = async (what, more = {}) => { const at = last = Math.max(org.now(), last + 1), said = { do: what, ...more, ...(more.saml && more.saml.cert ? { saml: { ...more.saml, cert: await sha(more.saml.cert) } } : {}) }; return ada.api('POST', P, { do: what, ...more, at, sig: await ada.dev.sign('policy', { t: ada.tid, sso: said, at }) }); };
    const get = async () => (await ada.api('GET', P)).body, held = () => org.peek({ team: ada.tid }), meter = async () => (await org.peek({ meter: '1' })).auth0, said = x => [x.status, x.body.error || (x.body.link ? 'link' : x.body.token ? 'in' : ''), x.body.why].filter(v => v !== undefined && v !== '').join(' ');
    const test = async (live = false) => { const t = org.now(), x = await ada.api('POST', P, { do: 'test', device: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: 'web' }, back: 'web', at: t, proof: await ada.dev.sign('sso', { email: '', did: ada.did, at: t, back: 'web', kind: 'web', again: '' }), ...(live ? { live } : {}) }); if (!x.body.url) return J(x.body); a.forget(); const b = await S.back(ada, x.body.url); return b.test ? 't' : b.why; };

    /* ---- from nothing to a member's sign-in ---- */
    r = await act('draft', { provider: 'auth0' }); const d = r.body.next.saml, name = (await held()).ssoNext.connection, firm = a.company(AT, { cert: bare('rsa-2028'), acs: d.acs, entity: d.entity });
    const is = (email, nameId = 'E-' + email) => { a.forget(); firm.person = { email, nameId }; }, comes = async (p, email = p.email, nameId) => { is(email, nameId); return S.trip(p); };
    site.set('/m', xml('rsa-2028')); r = await act('save', { saml: { url: U('/m') } }); is(ada.email);
    const early = said(await S.start(bea).then(x => ({ status: x.status, body: x.body }))), t1 = await test(), half = await get(), on1 = await act('on', { v: half.next.v }), t2 = await test(), whole = await get(), on2 = await act('on', { v: whole.next.v });
    ok('the company is given the two addresses from the draft, and Vdex its metadata: saved, tested twice, on', r.body.next.saml.step === 'made' && early === '200' && t1 === 't' && half.next.saml.tests === 1 && said(on1) === '400 bad-request test' && t2 === 't' && !!whole.next.testedAt && on2.status === 200 && on2.body.live.saml.host === AT, J([r.body, early, t1, half.next, on1.body, t2, on2.body]));
    ok('…and nothing of whoever tested is left at Auth0', a.users.size === 0 && firm.trips === 2, J([...a.users.keys()]));
    is(bea.email); r = [said(await S.link(bea)), said(await comes(bea))]; ok('a member signs in: with a code the first time, and then without', J(r) === J(['200 in', '200 in']), J(r));

    /* ---- what Auth0 notes of a person ---- */
    const sub = `samlp|${name}|E-${bea.email}`, sealed = J((await meter()).who); await org.settle(); await org.alarm({ meter: '1' }); const soon = a.users.has(sub);
    await org.skew(11 * MIN); a.fault('who-drop', 503); await org.alarm({ meter: '1' }); const failed = [a.users.has(sub), (await meter()).who.length]; await org.skew(20 * MIN); await org.alarm({ meter: '1' }); const gone = [a.users.has(sub), (await meter()).who.length]; await org.skew(0);
    ok('what Auth0 noted of them is deleted there ten minutes later, and tried again if that fails; the Meter keeps their id sealed until then, and no longer', soon && failed[0] && failed[1] > 0 && J(gone) === '[false,0]' && !sealed.includes(bea.email), J([soon, failed, gone, sealed]));
    ok('…and they are still themselves at their next sign-in', said(await comes(bea)) === '200 in');
    is('jo@elsewhere.example'); r = await S.arrive(bea); await until(async () => (await meter()).who.length === 2); ok('somebody Vdex refused is on that list too', r.why === 'domain' && (await meter()).who.length === 2, J([r.why, (await meter()).who.length]));

    /* ---- the company's own new certificate, and somebody else's ---- */
    firm.cert = bare('rsa-2031'); r = await S.arrive(bea).then(async x => [x.why, (await get()).live.saml.last]); ok('the company signs with another certificate: nobody gets in, and the admins\' card says why', r[0] === 'saml-certificate' && r[1] && r[1].why === 'saml-certificate', J(r));
    site.set('/m', xml('rsa-2031')); r = await act('renew', { saml: { url: U('/m') } }); const fresh = r.body.live.saml; r = [r.status, said(await comes(bea)), (await get()).live.saml];
    ok('the metadata address read again: they are in at once without a code, which shows that it works', r[0] === 200 && fresh.fresh === true && !fresh.last && r[1] === '200 in' && !r[2].fresh && !r[2].last, J([fresh, r]));
    const thief = await S.person(bea.email), mailed = () => org.mail.filter(m => /^Your Vdex code/.test(m.subject)).length;
    site.set('/mine', xml('rsa-2031')); const same = await act('renew', { saml: { url: U('/mine') } }); site.set('/mine', xml('rsa-2028')); const own = await act('renew', { saml: { url: U('/mine') } }); firm.cert = bare('rsa-2028'); r = await comes(thief, bea.email); const n = mailed(), prim = await comes(await S.person(ada.email), ada.email);
    ok('an admin\'s own address, first with a copy of the company\'s details and then with a certificate of their own: whoever comes with that as somebody else is asked for the code in that person\'s mail, and gets nowhere as the primary admin', same.body.same === true && own.status === 200 && said(r) === '200 link' && !thief.token && mailed() === n && said(prim) === '409 sso-link primary', J([same.body.same, own.body, r, prim.body]));

    /* ---- the old one back ---- */
    r = [said(await S.link(cat).catch(e => ({ status: 0, body: { error: String(e) } })))]; is(cat.email, 'THEIRS'); r = [said(await S.link(cat)), said(await comes(cat, cat.email, 'THEIRS'))]; const with2 = J(r);
    is(bea.email); const way = await S.visit((await S.start(bea)).body.url), tokens = a.idp.hits.token; r = await act('back'); const late = await S.callback(bea, way), late2 = a.idp.hits.token - tokens; const wrong = await S.arrive(bea); firm.cert = bare('rsa-2031'); const mine = said(await comes(bea)), other = said(await comes(cat, cat.email, 'THEIRS'));
    ok('the old certificate put back: a sign-in begun before is not even asked about, the other certificate lets nobody in, people\'s own links count again', r.status === 200 && late.why === 'changed' && late2 === 0 && wrong.why === 'saml-certificate' && mine === '200 in', J([r.body.live, late.why, late2, wrong.why, mine]));
    ok('…and the links made in between do not', with2 === J(['200 in', '200 in']) && other === '200 link', J([with2, other]));

    a.fault('con-set', 'lose'); r = await act('renew', { saml: { signIn: `https://${AT}/saml`, cert: pem('rsa-2028') } }); const has = Buffer.from(a.named(name).con.options.signingCert, 'base64').toString().replace(/-----[^-]+-----|\s/g, '') === bare('rsa-2028'), rec = (await get()).live.saml; firm.cert = bare('rsa-2028'); const lost = said(await comes(await S.person(bea.email), bea.email));
    ok('a certificate that Auth0 took, but whose answer never came: nobody is taken for somebody else by it either', said(r) === '400 bad-request saml-down' && has && rec.open === true && lost === '200 link', J([r.body, has, rec, lost]));
    r = await act('renew'); ok('…and asked again, Auth0 has it', r.status === 200 && !r.body.live.saml.open, J(r.body)); await act('back'); firm.cert = bare('rsa-2031'); ok('…and back once more', said(await comes(bea)) === '200 in');

    /* ---- "company sign-in only" ---- */
    let pat = 0; const policy = async ssoOnly => { pat = Math.max(org.now(), pat + 1); const p = { session: 30, ssoOnly }; return ada.api('POST', '/t/' + ada.tid + '/policy', { policy: p, at: pat, sig: await ada.dev.sign('policy', { t: ada.tid, policy: p, at: pat }) }); }, now_ = async () => (await ada.api('GET', '/t/' + ada.tid + '/policy')).body.effective;
    is(ada.email); const live = await test(true), set = await policy(true), held1 = await now_(); firm.cert = bare('rsa-2028'); site.set('/m', xml('rsa-2028')); await act('renew', { saml: { url: U('/m') } }); const pause = await now_(), swap = await act('off'); is(ada.email); const live2 = await test(true), after = await now_();
    ok('with company sign-in only on, a new certificate pauses it until somebody has got in with it, and turning sign-in off is still refused', live === 't' && set.status === 200 && held1.ssoOnly === true && pause.ssoOnly === false && pause.paused === 'setup' && /^\d+ sso-only on$/.test(said(swap)) && live2 === 't' && after.ssoOnly === true, J([live, set.status, held1, pause, said(swap), live2, after]));

    site.set('/m', xml('rsa-2031')); a.fault('con-set', 503); r = [said(await act('renew', { saml: { url: U('/m') } })), (await now_()).paused]; is(bea.email); r.push(said(await S.trip(bea)), (await now_()).ssoOnly, (await act('renew')).status, await now_(), (await get()).live.saml.fresh);
    ok('Auth0 did not take it at first, and somebody got in with the old certificate meanwhile: once it has the new one, that is still to be tried, and the switch waits', J(r.slice(0, 5)) === J(['400 bad-request saml-down', 'setup', '200 in', true, 200]) && r[5].ssoOnly === false && r[5].paused === 'setup' && r[6] === true, J(r));
    firm.cert = bare('rsa-2031'); is(ada.email); r = [await test(true), (await now_()).ssoOnly]; site.set('/m', xml('rsa-2028')); a.fault('con-set', async () => { firm.cert = bare('rsa-2031'); is(ada.email); r.push(await test(true)); a.named(name).con.options.signingCert = Buffer.from(pem('rsa-2028')).toString('base64'); return new Response('{}', { status: 200 }); }); r.push((await act('renew', { saml: { url: U('/m') } })).status, (await now_()).paused, (await get()).recent);
    ok('…also when that is while Auth0 is being asked, and it is no test of the new one', J(r) === J(['t', true, 't', 200, 'setup', false]), J(r));

    // One nobody ever got in with, and the seven days of the one that worked go by: what can be put back is no better.
    const box = n => ({ signIn: `https://${AT}/saml`, cert: pem(n) }), stands = async () => { const e = await now_(), l = (await get()).live.saml; return [e.ssoOnly, e.paused || '', l.fresh === true]; };
    firm.cert = bare('rsa-2028'); is(ada.email); r = [await test(true), await stands(), (await act('renew', { saml: box('p256') })).status]; await org.skew(7.1 * DAY); r.push((await act('renew', { saml: box('rsa-2055') })).status, (await act('back')).status, await stands()); is(bea.email); r.push((await S.arrive(bea)).why);
    ok('a wrong certificate, a week, another, and "put the old one back": that is the wrong one again, so the switch goes on waiting, and nobody is shut out by it', J(r) === J(['t', [true, '', false], 200, 200, 200, [false, 'setup', true], 'saml-certificate']), J(r));
    firm.cert = bare('p256'); is(ada.email); r = [await test(true), await stands(), (await act('renew', { saml: box('rsa-2055') })).status, await stands(), (await act('back')).status, await stands()];
    ok('…until somebody has got in with it; and from then on it is one that worked, with which the switch holds as soon as it is back', J(r) === J(['t', [true, '', false], 200, [false, 'setup', true], 200, [true, '', false]]), J(r));

    /* ---- a metadata address that is anybody's ---- */
    await policy(false); const F = 'https://files.stranger.example/m'; site.set('/m', xml('rsa-2031')); firm.cert = bare('rsa-2031'); await act('renew', { saml: { url: F } }); const shown = (await get()).live.saml; is(bea.email); const mine2 = [said(await S.link(bea)), said(await comes(bea))];
    site.set('/m', xml('rsa-2055')); firm.cert = bare('rsa-2055'); r = await act('renew', { saml: { url: F } }); const then = said(await comes(await S.person(bea.email), bea.email));
    ok('another certificate at a metadata address that is not the company\'s own: taken, but whoever comes with it is asked for the code, as an admin may have put it there', shown.asks === true && mine2[1] === '200 in' && r.status === 200 && then === '200 link', J([shown, mine2, r.body, then]));

    /* ---- gone ---- */
 r = await act('clear'); await until(async () => (await meter()).rows.every(x => x.gone)); await org.alarm({ meter: '1' }); await org.settle();
    ok('removed: nothing of it is left at Auth0, nor on the Meter\'s list, and people are sent an email code', r.status === 200 && a.connections.size + a.orgs.size === 0 && (await meter()).rows.length === 0 && (await S.start(bea)).body.sso === false, J([r.body, a.connections.size, a.orgs.size, (await meter()).rows]));
  } finally { await org.stop(); }
}

async function theScreens() {
  const { chromium } = require('playwright'), { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs')), { acceptTerms } = require(path.join(REPO, 'tests/helpers.cjs'));
  const org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, ...LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100 } }), browser = await chromium.launch(), I = k => '#org-sso-' + k; let r, s;
  try {
    const { a, site, web } = service(() => org.now()), leaks = [], read = [], errors = []; org.idps.push(a, web); await org.set({ vars: a.vars });
    // Auth0's page, and the way on to the company and back to this server. A browser is its own to Auth0: no session there is another's.
    const provider = async d => {
      await d.ctx.route(u => /(^|\.)crowmade\.app$/.test(u.hostname), q => { leaks.push(q.request().url()); return q.abort(); });
      await d.ctx.route(u => u.hostname === HOST, async q => {
        const page = to => q.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Company</title>${to ? `<script>location.replace(${JSON.stringify(to)})</script>` : ''}` });
        a.forget(); const res = await a.handle(new Request(q.request().url())); if (res.status !== 302) return page('');
        const back = new URL(res.headers.get('location')), x = await org.fetch(back.pathname + back.search, { raw: true, ip: d.ip }), to = x.headers.get('location') || ''; return page(to.startsWith(SITE + '/') ? new URL(to.slice(SITE.length + 1), URL0).href : '');
      });
    };
    const ada = await B.device(browser, '9'), p = ada.page; await p.setViewportSize({ width: 390, height: 844 }); await provider(ada); await org.hooks({ ent: true, seats: 20 }); await B.startTeam(org, ada, 'ada@acme.example');
    const rec = await p.evaluate(async () => { const D = await import('./js/org/domains.js'); await O.team.admin.settings({ admit: 'strict' }); await O.settle(); return (await D.add(O.team, 'acme.example')).list[0].record; }); org.dns.set(rec.name, rec.text);
    await p.evaluate(async () => { await (await import('./js/org/domains.js')).check(O.team, 'acme.example'); for (const e of ['jo', 'sam']) await O.team.admin.invite({ email: e + '@acme.example', name: e, pages: ['bookings'], mail: false }); await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const look = () => p.evaluate(() => { const c = document.querySelector('.org-sso'), t = q => (c && c.querySelector(q) ? c.querySelector(q).innerText.trim() : ''); if (!c) return { none: true };
      return { state: t('[data-sso-state]'), notes: [...c.querySelectorAll('[data-sso-note]')].map(x => x.dataset.ssoNote), live: t('[data-sso-saml]'), acs: t('#org-sso-saml-acs'), entity: t('#org-sso-saml-entity'), said: [...c.querySelectorAll('[data-sso-said]')].map(x => x.textContent).filter(Boolean).join(' '), at: c.querySelector('.org-sso-result') ? c.querySelector('.org-sso-result').dataset.ssoResult : '', result: t('.org-sso-result'), only: t('[data-sso-only]'), busy: c.getAttribute('aria-busy'), does: [...c.querySelectorAll('button[data-sso-do]')].filter(b => b.offsetParent).map(b => b.dataset.ssoDo) }; });
    const is = async (fn, ms) => { let v = {}; await until(async () => { v = await look(); return !v.none && !v.busy && fn(v); }, ms); return v; };
    const sheet = d => d.page.evaluate(() => { const l = document.querySelectorAll('.sheet'), x = l[l.length - 1]; return x ? { title: x.getAttribute('aria-label'), text: x.querySelector('.sheet-body').innerText, buttons: [...x.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) } : { title: '', text: '', buttons: [] }; });
    const inSheet = async (d, fn, ms = 25000) => { let v = {}; await until(async () => { v = await sheet(d); return fn(v); }, ms); if (d !== ada) read.push(v.text); return v; }, tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
    // (the page is left and opened again: the test's answer is the one that was not there before)
    const test = async (sel = I('test')) => { await p.evaluate(() => { window.__left = true; }); await p.click(sel); await until(() => p.evaluate(() => !window.__left && !!(window.vdexTeam && window.vdexTeam.team)), 25000); return is(v => !!v.at, 25000); };
    const shot = n => (process.env.VDEX_SHOTS ? p.screenshot({ path: path.join(process.env.VDEX_SHOTS, n + '.png') }) : null);

    /* ---- the admin sets it up ---- */
    await until(async () => (await look()).state === 'Not set up'); await p.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); await p.check(I('p-auth0')); await p.waitForSelector(I('saml')); await p.click(I('saml')); s = await is(v => !!v.acs);
    const firm = a.company(AT, { cert: bare('rsa-2028'), acs: s.acs, entity: s.entity }); firm.person = { email: 'ada@acme.example', nameId: 'E1' }; site.set('/m', xml('rsa-2028'));
    a.fault('con-app', 503); await p.fill(I('saml-url'), U('/m')); await p.click(I('save')); s = await is(v => /did not answer/.test(v.said)); const kept = [s.does.includes('saml-again'), s.said]; await p.click(I('saml-again')); s = await is(v => v.state === 'Set up, not tested yet');
    ok('the addresses on the card are the ones the company needs; Auth0 not answering is said, and Try again carries on from there', kept[0] && /did not answer/.test(kept[1]) && s.state === 'Set up, not tested yet' && a.connections.size === 1 && a.orgs.size === 1, J([kept, s]));
    const t1 = await test(), t2 = await test(); ok('tested twice, each time to the company and back to the card', t1.at === 'first' && /ada@acme\.example\. Now once more/.test(t1.result) && t2.at === 'ok' && t2.does.includes('on') && firm.trips === 2, J([t1, t2, firm.trips]));
    await p.click(I('on')); s = await is(v => /^On/.test(v.state)); ok('on', /^On/.test(s.state) && s.live.includes(`With ${AT} (SAML)`), J(s)); await shot('on');

    /* ---- a member comes in ---- */
    const phone = async (n, email) => { const ip = '10.54.0.' + n, ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, extraHTTPHeaders: { 'X-Test-IP': ip } }), d = { ctx, ip }; await ctx.route('https://api.open-meteo.com/**', q => q.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' })); await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch { /* none */ } }); await ctx.addInitScript(acceptTerms()); await provider(d); d.page = await ctx.newPage(); d.page.on('pageerror', e => errors.push(e.message));
      await d.page.goto(URL0 + 'index.html#team=join'); await inSheet(d, v => v.title === 'Join a team'); await d.page.fill('#org-email', email); await d.page.check('#org-agree'); await tap(d, 'Continue'); await inSheet(d, v => v.title === COMPANY); return d; };
    const COMPANY = 'Sign in with your company', WAIT = 'Waiting for your admin', letIn = () => until(() => p.evaluate(async () => { const S = await import('./js/org/sync.js'), t = window.vdexTeam.team; try { await S.pull(t, { why: 'test' }); } catch { /* again */ } const w = [...t._.waiting.values()]; for (const q of w) await t.admin.admit(q); return w.length; }), 20000), inTeam = d => until(() => d.page.evaluate(() => !!(localStorage.getItem('logi-space') && window.vdexTeam && window.vdexTeam.team)), 25000);
    firm.person = { email: 'jo@acme.example', nameId: 'E2' }; const jo = await phone(1, 'jo@acme.example'); s = await sheet(jo); const where = s.text; await tap(jo, COMPANY); s = await inSheet(jo, v => v.title === 'Check your email, just this once'); const after = Date.now(); await tap(jo, 'Send the code'); await jo.page.waitForSelector('#org-code'); const code = await until(() => { const m = org.mail.filter(x => x.to === 'jo@acme.example' && x.at >= after && /^Your Vdex code: \d{6}$/.test(x.subject)).at(-1); return m && m.subject.slice(-6); }); await jo.page.fill('#org-code', code); await tap(jo, 'Continue'); const wait = await inSheet(jo, v => v.title === WAIT); await letIn();
    ok('a member: told where they sign in and what they pass on the way, there and back, one code, let in by the admin, in', where.includes(`You sign in at ${AT}`) && where.includes(`you pass ${HOST}`) && /signed you in as jo@acme\.example/.test(s.text) && wait.title === WAIT && !!(await inTeam(jo)), J([where, s, wait]));

    /* ---- "company sign-in only", and a new certificate ---- */
    firm.person = { email: 'ada@acme.example', nameId: 'E1' }; await p.evaluate(() => window.logiGo('settings')); await p.evaluate(() => window.logiGo('team')); await is(v => /^On/.test(v.state)); await p.click(I('only')); await inSheet(ada, v => v.title === 'Only company sign-in?'); await tap(ada, 'Turn it on'); s = await is(v => /^On\./.test(v.only)); const was = s.only;
    firm.cert = bare('rsa-2031'); site.set('/m', xml('rsa-2031')); a.fault('con-set', 503); await p.click(I('saml-new')); await tap(ada, 'Read the link again'); r = await inSheet(ada, v => /Found a new certificate/.test(v.text)); await tap(ada, 'Close'); s = await is(v => v.notes.includes('open'));
    ok('the link read again, and Auth0 does not answer: the new certificate is there, may not be in use yet, and the switch waits for it', /^On\./.test(was) && /may not be in use yet/.test(r.text) && r.buttons.includes('Test it') && s.notes.join() === 'open,fresh' && /^On, paused until the new certificate has worked/.test(s.only), J([was, r, s])); await shot('open');
    await p.click(I('saml-again')); s = await is(v => !v.notes.includes('open')); const again = s; s = await test(I('saml-test')); s = await is(v => /^On\./.test(v.only));
    ok('…Try again, tested once, and the switch holds again', again.notes.join() === 'fresh' && /The new certificate is in use now/.test(again.said) && !s.notes.length && s.at === 'ok' && /^On\./.test(s.only), J([again, s]));
    firm.person = { email: 'jo@acme.example', nameId: 'E2' }; const two = await phone(2, 'jo@acme.example'); await tap(two, COMPANY); s = await inSheet(two, v => v.title === WAIT || /just this once/.test(v.title)); ok('…and the member\'s next device needs no code, as the company itself published the certificate', s.title === WAIT, J(s));

    /* ---- one put in by hand, and the old one back ---- */
    await p.click(I('saml-new')); await p.check(I('new-how-boxes')); await p.fill(I('new-cert'), pem('p256')); a.fault('con-set', 400); await tap(ada, 'Use this certificate'); const no = await inSheet(ada, v => /could not use those details/.test(v.text)), still = await look(); await tap(ada, 'Use this certificate'); r = await inSheet(ada, v => /is in use now/.test(v.text)); await tap(ada, 'Close'); const pause = (await look()).only;
    ok('one Auth0 will not take changes nothing, and the same press again is not turned away', /could not use those details/.test(no.text) && !still.notes.length && /The new certificate is in use now/.test(r.text) && !/changed since you looked/.test(r.text) && /^On, paused/.test(pause), J([no, still.notes, r, pause]));
    s = await is(v => v.notes.join() === 'fresh'); a.fault('con-set', 503); await p.click(I('saml-back')); await tap(ada, 'Put it back'); const down = await inSheet(ada, v => /did not answer/.test(v.text)); await tap(ada, 'Put it back'); await until(async () => !(await sheet(ada)).title); s = await is(v => !v.notes.length);
    ok('…and the old one is put back, also when Auth0 has to be asked twice', /did not answer/.test(down.text) && !s.notes.length && /The old certificate is back in use/.test(s.said) && /^On\./.test(s.only) && Buffer.from([...a.connections.values()][0].options.signingCert, 'base64').toString().replace(/-----[^-]+-----|\s/g, '') === bare('rsa-2031'), J([down, s]));
    const three = await phone(3, 'jo@acme.example'); await tap(three, COMPANY); s = await inSheet(three, v => v.title === WAIT || /just this once/.test(v.title)); ok('…and everybody\'s link counts again', s.title === WAIT, J(s));

    /* ---- gone ---- */
    await p.click(I('remove')); await tap(ada, 'Remove it'); s = await is(v => v.state === 'Not set up'); await until(async () => (await org.peek({ meter: '1' })).auth0.rows.every(x => x.gone)); await org.alarm({ meter: '1' });
    ok('Remove takes it away here and at Auth0', s.state === 'Not set up' && a.connections.size + a.orgs.size === 0, J([s, a.connections.size, a.orgs.size]));
    ok('no member has read "SAML", "Auth0", "SSO" or "IdP" but in the address itself; nothing went to the real addresses; no page errors', read.length > 8 && !/saml|auth0|\bsso\b|\bidp\b/i.test(read.join(' ').replaceAll(HOST, '')) && !leaks.length && !errors.length && !ada.errors.length, J([leaks, errors, ada.errors]));
  } finally { await browser.close(); await org.stop(); }
}

(async () => { for (const part of [theServer, theScreens]) try { await part(); } catch (e) { ok(part.name + ' ran to its end', false, String((e && e.stack) || e)); } })();
