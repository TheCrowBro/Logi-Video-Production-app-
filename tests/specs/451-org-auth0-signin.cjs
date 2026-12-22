// Vdex for Organisations, signing in with a company whose provider speaks only SAML (B6, Part D), without a browser:
// through the real routes of the Worker in workerd, a stand-in for Auth0 (tests/org-mock-auth0.cjs) and the company behind
// it. The live setup is put in place by the test seam (tests/org-sso-flow.cjs S.saml()): how an admin gets there is 450's.
// Here: a member signs in as with any other company; another certificate is another set of links, and the one before it
// keeps its own; what that does to a sign-in on its way and to "company sign-in only"; Vdex's app at Auth0 gone or moved.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900), DAY = 86400e3;

process.exitCode = 1; // until the end is reached: a spec that stops half-way has not passed
(async () => {
  const S = await ssoOrg(), { org } = S; let r;
  try {
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), bea = await S.member(ada, 'bea@acme.example'), P = '/t/' + ada.tid;
    const s = await S.saml(ada), said = x => [x.status, x.body.error || (x.body.link ? 'link' : x.body.token ? 'in' : ''), x.body.why].filter(v => v !== undefined && v !== '').join(' ');
    const is = (email, nameId = 'E-' + email) => { s.a.forget(); Object.assign(s.firm.person, { email, nameId }); }, links = async () => (await S.links(ada)).filter(l => l.ah === bea.ah).length, seen = async () => (await ada.api('GET', P + '/sso')).body;

    is(bea.email); r = await S.link(bea);
    ok('a member signs in through Auth0 as with any other company: a code to their address once, and never again', said(r) === '200 in' && s.firm.trips === 1 && said(await S.trip(bea)) === '200 in' && (await links()) === 1, J([r, s.firm.trips]));

    /* ---- another certificate ---- */
    const before = s.setup.saml, shows = async () => (await seen()).links.map(l => l.mid).includes(bea.mid);
    ok('(their admin sees the link)', await shows());
    await s.cert('rsa-2028', { key: before.key, signIn: before.signIn + '?new' }); is(bea.email); r = await S.trip(bea);
    ok('a change that says nothing new of who may sign keeps the links', said(r) === '200 in', J(r));
    await s.cert('rsa-2031'); is(bea.email); r = await S.trip(bea); const cut = await shows();
    ok('another certificate: whoever comes with it shows once more that they read their own mail, and the admin sees no link until then', said(r) === '200 link' && cut === false, J([r, cut]));
    r = await S.link(bea); ok('…and with that they are linked, beside the link from before', said(r) === '200 in' && (await links()) === 2 && (await shows()), J([r, await links()]));
    await s.cert('rsa-2028', { key: before.key }); is(bea.email); r = await S.trip(bea);
    ok('…so when the old certificate is put back, nobody needs a code again', said(r) === '200 in' && (await links()) === 2, J(r));

    is(bea.email); const back = await S.arrive(bea); await s.cert('rsa-2031'); r = await S.finish(bea, back.h);
    ok('a sign-in on its way while the certificate is changed lets nobody in', said(r) === '409 sso-link off', J(r));
    { // (the same in the moment between two of the server's own steps, which no request can hit on purpose)
      const built = await require(path.join(REPO, 'cloudflare/node_modules/esbuild')).build({ entryPoints: [path.join(ROOT, 'cloudflare/org/sso.mjs')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
      const { ssoOps } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')), rec = { issuer: 'i', clientId: 'c', connection: 'n', saml: { key: 'a' } }, st = { admin: 'm_0', members: { m_1: { ah: 'x', state: 'member' } } };
      const asks = live => { try { return ssoOps.ssoFor.call({ ssoTeam: () => st, ssoLive: () => live, ssoProven: () => true }, { ls: 'l', email: bea.email, did: 'd' }, 'x', rec, 'l'); } catch (e) { return e.code; } };
      ok('…also when it is changed between two looks at the setup', asks({ ...rec, saml: { key: 'a' } }) === 'm_1' && asks({ ...rec, saml: { key: 'b' } }) === 'sso-link', J([asks(rec), asks({ ...rec, saml: { key: 'b' } })])); }

    /* ---- "company sign-in only" ---- */
    let at = 0; const only = async () => { at = Math.max(org.now(), at + 1); const policy = { session: 30, ssoOnly: true }; return ada.api('POST', P + '/policy', { policy, at, sig: await ada.dev.sign('policy', { t: ada.tid, policy, at }) }); }, effective = async () => (await ada.api('GET', P + '/policy')).body.effective;
    is(ada.email); const mine = await S.link(ada); await s.put({ fresh: true }); r = [(await seen()).recent, await only()];
    ok('a certificate that nobody has got in with yet is no test of it for "company sign-in only"', said(mine) === '200 in' && r[0] === false && said(r[1]) === '403 sso-only setup', J([mine, r]));
    await s.put({ fresh: undefined }); r = [(await seen()).recent, await only(), await effective()]; await s.put({ fresh: true }); r.push(await effective()); await s.put({ fresh: undefined, open: true }); r.push(await effective());
    ok('…once somebody has, it is; and a new certificate pauses the switch until somebody gets in with that, whatever Auth0 has said of it', r[0] === true && r[1].status === 200 && r[2].ssoOnly === true && r[3].ssoOnly === false && r[3].paused === 'setup' && r[4].ssoOnly === true, J(r)); await s.put({ open: undefined });

    /* ---- Vdex's own app at Auth0 ---- */
    const start = async () => (await S.start(bea)).body, was = async vars => { await org.set({ vars }); const x = await start(); await org.set({ vars: { ORG_AUTH0_SIGNIN: null, ...s.a.vars } }); return x; };
    r = [await was({ ORG_AUTH0_MGMT_CLIENT_SECRET: '' }), await was({ ORG_AUTH0_CLIENT_ID: 'another' }), await was({ ORG_AUTH0_SIGNIN: 'signin.crowmade.app' }), await start()];
    ok('without Vdex\'s settings for Auth0, or with those of another app or address, everyone has emailed codes; with them back, company sign-in is there', r.slice(0, 3).every(x => x.sso === false) && !!r[3].url, J(r));
    const own = await S.saml(ada, { host: 'vdex-own.eu.auth0.com', signin: 'signin.crowmade.app' }); own.a.forget(); Object.assign(own.firm.person, { email: bea.email, nameId: 'E1' });
    r = await S.start(bea); ok('at an address of Vdex\'s own people pass through that one', !!r.body.url && new URL(r.body.url).hostname === 'signin.crowmade.app', J(r)); r = await S.link(bea); ok('…and are signed in', said(r) === '200 in', J(r));
    const meta = async () => (await org.peek({ team: ada.tid })).sso.metaAt, then = await meta(); await org.skew(2 * DAY); await S.test('sso', { tid: ada.tid, freshen: true });
    ok('…whose own document is read again a day later, as any provider\'s is', (await meta()) > then, J([then, await meta()]));
    ok('SAML is said nowhere to a member', !/saml/i.test(J(r.body)) && !/saml/i.test(J(await start())));
    process.exitCode = 0;
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { await org.stop(); }
})();
