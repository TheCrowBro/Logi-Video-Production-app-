// Vdex for Organisations, signing in with a company whose provider speaks only SAML (B6, Part D), without a browser:
// through the real routes of the Worker in workerd, a stand-in for Auth0 (tests/org-mock-auth0.cjs) and the company behind
// it. The live setup is put in place by the test seam (tests/org-sso-flow.cjs S.saml()): how an admin gets there is 450's.
// Here: a member signs in as with any other company, and only through this company's own connection, asked anew each time;
// what goes wrong there, and what is Vdex's own to look after; the two tests before a setup can be turned on; another certificate is another set of links, and the one before it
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
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), bea = await S.member(ada, 'bea@acme.example'), cat = await S.member(ada, 'cat@acme.example'), kim = await S.member(ada, 'kim@acme.example'), P = '/t/' + ada.tid;
    const s = await S.saml(ada), said = x => [x.status, x.body.error || (x.body.link ? 'link' : x.body.token ? 'in' : ''), x.body.why].filter(v => v !== undefined && v !== '').join(' ');
    const is = (email, nameId = 'E-' + email) => { s.a.forget(); Object.assign(s.firm.person, { email, nameId }); }, links = async () => (await S.links(ada)).filter(l => l.ah === bea.ah).length, seen = async () => (await ada.api('GET', P + '/sso')).body;

    is(bea.email); r = await S.link(bea);
    ok('a member signs in through Auth0 as with any other company: a code to their address once, and never again', said(r) === '200 in' && s.firm.trips === 1 && said(await S.trip(bea)) === '200 in' && (await links()) === 1, J([r, s.firm.trips]));

    /* ---- the company is asked, every time, and it is this one ---- */
    const peek = async (p = ada) => org.peek({ team: p.tid }), told = async () => (await peek()).samlTold, mails = () => org.mail.filter(m => !/^Your Vdex code/.test(m.subject)).length;
    r = await S.start(bea); const plain = J(r.body);
    ok('who starts is told the company\'s own address beside the one they pass through, and nothing else of the setup', J(Object.keys(r.body).sort()) === J(['host', 'sso', 'to', 'url']) && r.body.to === 'login.acme.example' && r.body.host === 'vdex-test.eu.auth0.com' && !plain.includes(s.setup.saml.cert.slice(0, 40)) && !plain.includes(s.setup.saml.key), plain);
    r = await S.payload(bea.token); ok('their session is a company sign-in\'s, counted from now', r.via === 'sso' && r.tid === ada.tid && Math.abs(r.aat - org.now()) < 60e3, J(r));
    const lives = s.firm.trips; await S.trip(bea); ok('Auth0\'s own session signs nobody in: the company is asked again', s.firm.trips === lives + 1, String(s.firm.trips - lives));
    s.firm.closed = true; const shut = await S.start(bea).then(x => S.visit(x.body.url)).catch(e => String(e.message)); s.firm.closed = false;
    ok('…so whoever the company has shut out does not come in, though that session is still there', /refused/.test(shut), shut);
    await S.trip(bea); await org.skew(6 * 60e3); { const u = new URL((await S.start(bea)).body.url); u.searchParams.delete('max_age'); const n = s.firm.trips; r = await S.back(bea, u.href); ok('…and an address changed so that the company is not asked gives an answer too old to take', s.firm.trips === n && r.why === 'auth-time-old', J([r.to, s.firm.trips - n])); }

    const bob = await S.team('bob@other.example', { domain: 'other.example' }), his = await S.saml(bob, { a: s.a, at: 'login.other.example', person: { nameId: 'B1', email: bea.email } }), seenBefore = (await told()).length;
    const through = async (org_, con) => { s.a.forget(); const u = new URL((await S.start(bea)).body.url); u.searchParams.set('organization', org_); u.searchParams.set('connection', con); const n = s.a.idp.hits.token, x = await S.back(bea, u.href); return [x.why || x.to, s.a.idp.hits.token - n]; };
    r = [await through(his.org.id, his.name)]; s.org.links.set(his.con.id, { assign: true, button: false }); r.push(await through(s.org.id, his.name)); s.org.links.delete(his.con.id);
    ok('another team\'s provider signs nobody in here, whoever it says they are: not through its own organization, nor when that one stands beside ours', J(r) === J([['other-company', 1], ['other-company', 1]]), J(r));
    ok('…and what Auth0 noted of its people is not this team\'s to delete', (await told()).length === seenBefore, J(await told()));

    /* ---- what is wrong there ---- */
    const wrong = async change => { s.a.forget(); const was = { ...s.firm }; Object.assign(s.firm, change); const n = (await told()).length, x = await S.arrive(bea); for (const k of Object.keys(change)) s.firm[k] = was[k]; return [x.why, (await told()).slice(n).map(t => t.join(' ').replace(/samlp\S+/, 'them')).join(', ')]; };
    is(bea.email); await org.settle(); const quiet = mails();
    r = [await wrong({ cert: 'AAAA' }), await wrong({ entity: 'urn:else' }), await wrong({ noRelay: true }), await wrong({ noEmail: true }), await wrong({ weird: true })];
    ok('what is wrong at the company comes back as one word of Vdex\'s, and as that to the admins\' card; what no word fits, only to the person', J(r) === J([['saml-certificate', 'last saml-certificate'], ['saml-audience', 'last saml-audience'], ['saml-started', 'last saml-started'], ['email', 'seen them false, last email'], ['provider-error', '']]), J(r));
    r = await wrong({ person: { nameId: 'E9', email: 'jo@elsewhere.example' } }); ok('somebody Vdex does not take is deleted at Auth0 as well', J(r) === J(['domain', 'seen them false']), J(r));
    const guess = async more => { const u = new URL('https://x' + (await S.visit((await S.start(bea)).body.url))); for (const [k, v] of Object.entries(more)) v === null ? u.searchParams.delete(k) : u.searchParams.set(k, v); return S.callback(bea, u.pathname + u.search); };
    r = [await guess({ code: 'made-up' }), await guess({ code: null, error: 'invalid_request', error_description: 'Audience <b>WORDS</b> ' + 'x'.repeat(5e3) })]; await org.settle(); let k = await peek();
    ok('a made-up answer in the address does nothing but fail: no email, no word of it kept, company sign-in not said to have stopped', r[0].why === 'exchange' && r[1].why === 'saml-audience' && !/WORDS|<b>/.test(J([r[1].to, r[1].page, k.sso, k.ssoFail, k.ssoTest])) && k.ssoFail === null && mails() === quiet, J([r.map(x => x.to), k.ssoFail, mails() - quiet]));
    s.a.idp.hostile = { status: { token: 503 } }; r = [(await S.arrive(bea)).why]; s.a.idp.hostile = {}; await org.settle(); k = await peek();
    ok('Auth0 not answering is not the company\'s: the team\'s admins are told nothing, and nothing is marked as broken', J(r) === J(['unreachable']) && k.ssoFail === null && mails() === quiet, J([r, k.ssoFail, mails() - quiet]));
    const right = s.a.idp.secret; s.a.idp.secret = 'changed'; r = [(await S.arrive(bea)).why, (await S.arrive(bea)).why]; s.a.idp.secret = right; await org.flush(); await org.settle(); k = await peek(); const sent = org.mail.filter(m => !/^Your Vdex code/.test(m.subject)).slice(quiet);
    ok('…nor is Auth0 not taking Vdex\'s own secret, of which the owner is told, once', J(r) === J(['client-refused', 'client-refused']) && k.ssoFail === null && sent.length === 1 && /Auth0 refuses Vdex's sign-in keys/.test(sent[0].subject) && sent[0].to !== ada.email, J([r, k.ssoFail, sent.map(m => [m.to, m.subject])]));

    /* ---- another certificate ---- */
    const before = s.setup.saml, shows = async () => (await seen()).links.map(l => l.mid).includes(bea.mid);
    ok('(their admin sees the link)', await shows());
    await s.cert('rsa-2028', { key: before.key, signIn: before.signIn + '?new' }); is(bea.email); r = await S.trip(bea);
    ok('a change that says nothing new of who may sign keeps the links', said(r) === '200 in', J(r));
    await s.cert('rsa-2031'); is(bea.email); r = await S.trip(bea); const cut = await shows();
    ok('another certificate: whoever comes with it shows once more that they read their own mail, and the admin sees no link until then', said(r) === '200 link' && cut === false, J([r, cut]));
    { const thief = await S.person(ada.email); is(ada.email); const x = await S.trip(thief); is(bea.email); ok('…and nobody comes in as the primary admin with it, on a device that is not theirs', said(x) === '409 sso-link primary' && !thief.token, J(x)); }
    r = await S.link(bea); ok('…and with that they are linked, beside the link from before', said(r) === '200 in' && (await links()) === 2 && (await shows()), J([r, await links()]));
    await s.cert('rsa-2028', { key: before.key }); is(bea.email); r = await S.trip(bea);
    ok('…so when the old certificate is put back, nobody needs a code again', said(r) === '200 in' && (await links()) === 2, J(r));

    is(bea.email); const back = await S.arrive(bea); await s.cert('rsa-2031'); r = await S.finish(bea, back.h);
    ok('a sign-in on its way while the certificate is changed lets nobody in', said(r) === '409 sso-link changed', J(r));
    { is(bea.email); const at = await S.visit((await S.start(bea)).body.url), n = s.a.idp.hits.token; await s.cert('rsa-2028', { key: before.key }); r = [await S.callback(bea, at), s.a.idp.hits.token - n];
      ok('…nor one that had not come back yet, also when the certificate is one from before: it is not even asked who it was', r[0].why === 'changed' && r[1] === 0, J([r[0].to, r[1]]));
      is(bea.email); const real = s.a.handle; let once = true; s.a.handle = async q => { if (once && new URL(q.url).pathname === '/oauth/token') { once = false; await s.cert('rsa-2031'); } return real(q); }; r = await S.arrive(bea); s.a.handle = real;
      ok('…nor one for which it is changed while Auth0 is being asked', !once && r.why === 'changed', J(r.to)); }
    { // (the same in the moment between two of the server's own steps, which no request can hit on purpose)
      const built = await require(path.join(REPO, 'cloudflare/node_modules/esbuild')).build({ entryPoints: [path.join(ROOT, 'cloudflare/org/sso.mjs')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
      const { ssoOps } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')), rec = { issuer: 'i', clientId: 'c', connection: 'n', saml: { key: 'a' } }, st = { admin: 'm_0', members: { m_1: { ah: 'x', state: 'member' } } };
      const asks = (live, con, proven = true, held = false) => { try { return ssoOps.ssoFor.call({ ssoTeam: () => st, ssoLive: () => live, ssoProven: () => proven, isHeld: () => held }, { ls: 'l', email: bea.email, did: 'd', con }, 'x', rec, 'l'); } catch (e) { return e.code + ' ' + e.extra.why; } }, other = { ...rec, saml: { key: 'b' } };
      ok('…also when it is changed between two looks at the setup', asks({ ...rec, saml: { key: 'a' } }, 'n') === 'm_1' && asks(other, 'n') === 'sso-link changed', J([asks(rec, 'n'), asks(other, 'n')]));
      r = [asks(other, 'm'), asks(other, undefined), asks(null, 'n'), asks(other, 'n', false)]; ok('…and it is `changed` only for the same setup, still on, at a domain that is still theirs', r.every(x => x === 'sso-link off'), J(r));
      const mine = { ...rec, saml: { key: 'a' } }, was = st.members; r = [asks(mine, 'n', true, true), asks(other, 'n', true, true)]; st.members = { m_1: { ah: 'x', state: 'gone' } }; r.push(asks(mine, 'n', true, true)); st.members = { m_1: { ah: 'x', state: 'member', until: 1 } }; r.push(asks(mine, 'n', true, true)); st.members = { m_0: { ah: 'x', state: 'member' } }; r.push(asks(mine, 'n', true, true)); st.members = was;
      ok('…who is locked out by the staff list hears that only once the setup is right and they are still in the team, and before anything about the primary admin', J(r) === J(['removed held', 'sso-link changed', 'not-invited undefined', 'not-invited undefined', 'removed held']), J(r)); }

    /* ---- "company sign-in only" ---- */
    let at = 0; const only = async () => { at = Math.max(org.now(), at + 1); const policy = { session: 30, ssoOnly: true }; return ada.api('POST', P + '/policy', { policy, at, sig: await ada.dev.sign('policy', { t: ada.tid, policy, at }) }); }, effective = async () => (await ada.api('GET', P + '/policy')).body.effective;
    is(ada.email); const mine = await S.link(ada); await s.put({ fresh: true }); r = [(await seen()).recent, await only()];
    ok('a certificate that nobody has got in with yet is no test of it for "company sign-in only"', said(mine) === '200 in' && r[0] === false && said(r[1]) === '403 sso-only setup', J([mine, r]));
    await s.put({ fresh: undefined }); r = [(await seen()).recent, await only(), await effective()]; await s.put({ fresh: true }); r.push(await effective()); await s.put({ fresh: undefined, open: true }); r.push(await effective());
    ok('…once somebody has, it is; and a new certificate pauses the switch until somebody gets in with that, whatever Auth0 has said of it', r[0] === true && r[1].status === 200 && r[2].ssoOnly === true && r[3].ssoOnly === false && r[3].paused === 'setup' && r[4].ssoOnly === true, J(r)); await s.put({ open: undefined });

    { is(cat.email); await S.link(cat); await s.put({ fresh: true, open: true, last: { at: 1, why: 'email' } });
      await kim.signIn('join'); const sock = await kim.live(), paused = await effective(); is(cat.email); r = await S.trip(cat); const bye = await sock.wait('bye', 3000), now_ = await effective(), rec = (await peek()).sso; sock.close();
      ok('the first who gets in with a new certificate ends the pause: the switch holds again, and whoever came in with an emailed code meanwhile is asked to sign in with the company', paused.ssoOnly === false && said(r) === '200 in' && now_.ssoOnly === true && !!bye && bye.why === 'sso' && !rec.fresh, J([paused, r, now_, bye, rec.fresh]));
      ok('…and the last failure is over; that Auth0 may not have the change is not theirs to say', !rec.last && rec.open === true, J([rec.last, rec.open]));
      await s.put({ fresh: undefined, open: undefined, last: undefined }); }

    /* ---- an admin's tests ---- */
    let last = 0; const act = async (what, more = {}) => { last = Math.max(org.now(), last + 1); const sso = { do: what, ...more }; return ada.api('POST', P + '/sso', { ...sso, at: last, sig: await ada.dev.sign('policy', { t: ada.tid, sso, at: last }) }); };
    const asks = async (more = {}) => { const t = org.now(); return ada.api('POST', P + '/sso', { do: 'test', device: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: 'web' }, back: 'web', at: t, proof: await ada.dev.sign('sso', { email: '', did: ada.did, at: t, back: 'web', kind: 'web', again: '' }), ...more }); };
    const test = async (firm, person, more) => { s.a.forget(); Object.assign(firm.person, person); const x = await asks(more); if (!x.body.url) return 'no ' + J(x.body); const b = await S.back(ada, x.body.url); return b.test ? 't' : b.why; };
    const JO = { nameId: 'N1', email: 'jo@acme.example' }, stood = async () => { const x = await peek(); return [!!(x.ssoNext && x.ssoNext.testedAt), !!(x.ssoTest && x.ssoTest.first)]; };
    { let q = await only(); if (q.status !== 200) throw new Error('not only ' + J(q)); const policy = { session: 30, ssoOnly: false }; at = Math.max(org.now(), at + 1); q = await ada.api('POST', P + '/policy', { policy, at, sig: await ada.dev.sign('policy', { t: ada.tid, policy, at }) }); if (q.status !== 200) throw new Error('not off ' + J(q)); }
    await s.put({ fresh: true }); r = await asks({ live: true }); const kept = (await told()).length, live1 = await test(s.firm, JO, { live: true }); k = await peek();
    ok('a test names the company\'s address too; one of the live setup is one sign-in, and is what ends the pause as well', r.body.to === 'login.acme.example' && live1 === 't' && k.sso.testedAt > 1 && !k.sso.fresh && !k.ssoTest.first, J([r.body.to, live1, k.sso.fresh, k.ssoTest]));
    ok('…and what Auth0 noted of whoever tested goes at once', J((await told()).slice(kept)) === J([['seen', `samlp|${s.name}|N1`, true]]), J((await told()).slice(kept)));

    await s.put({ fresh: true, testedAt: 1 }); r = await act('off'); if (r.status !== 200) throw new Error('not off ' + J(r)); // (a draft that nobody has tested)
    let v = (await seen()).next.v; const on = async () => { const x = await act('on', { v }); return said(x); }, before2 = await stood();
    const t1 = await test(s.firm, JO), s1 = await stood(), on1 = await on(), rec1 = (await seen()).recent, t2 = await test(s.firm, JO), s2 = await stood();
    ok('a new SAML setup is tested twice: the first good sign-in is half of it, and does not let it be turned on', J([before2, t1, s1, on1, rec1]) === J([[false, false], 't', [false, true], '400 bad-request test', false]), J([before2, t1, s1, on1, rec1]));
    ok('…the second, as the same person with the same account, is the other half', t2 === 't' && J(s2) === J([true, true]), J([t2, s2]));
    const x1 = await test(s.firm, { ...JO, nameId: 'N2' }), s3 = await stood(), on2 = await on(), said3 = (await peek()).ssoTest.why;
    ok('a provider that gives the same person another identifier is found out, whatever was shown before, and cannot be turned on', x1 === 'saml-name' && said3 === 'saml-name' && s3[0] === false && on2 === '400 bad-request test', J([x1, said3, s3, on2]));
    s.firm.fresh = true; r = [await test(s.firm, JO), await test(s.firm, JO)]; s.firm.fresh = false; ok('…each time anew: never tested', J(r) === J(['t', 'saml-name']) && (await stood())[0] === false, J(r));
    r = [await test(s.firm, JO), await test(s.firm, { nameId: 'M1', email: 'max@acme.example' }), (await stood())[0]]; s.firm.noEmail = true; r.push(await test(s.firm, { nameId: 'M1' })); s.firm.noEmail = false; r.push((await stood())[0], await test(s.firm, { nameId: 'M1', email: 'max@acme.example' }), (await stood())[0]);
    ok('two people\'s one test each are not two of one; what was put right there after a `saml-name` begins anew, and a test that fails between two good ones does not take the first away', J(r) === J(['t', 't', false, 'email', false, 't', true]), J(r));
    const n1 = (await peek()).ssoTest; r = await on(); k = await peek(); ok('…then it is turned on', r === '200' && !!k.sso && n1.first.ah !== 'max@acme.example' && !J(n1).includes('M1') && !J(n1).includes('max@'), J([r, n1]));

    // Another setup beside the live one: its tests are never the live one's.
    await s.put({ fresh: true, testedAt: 1 }); await act('off'); const two = await S.saml(ada, { a: s.a, at: 'login2.acme.example', person: { ...JO } }); v = (await seen()).next.v;
    r = [await test(s.firm, JO), await test(two.firm, JO, { live: true }), await test(s.firm, JO), (await stood())[0], await test(s.firm, JO), (await stood())[0]]; const rec2 = (await seen()).recent;
    ok('a draft beside the live setup is tested through its own company, twice in a row, and its tests are never the live one\'s', J(r) === J(['t', 't', 't', false, 't', true]) && rec2 === false && two.firm.trips === 1 && (await peek()).sso.connection === two.name, J([r, rec2, two.firm.trips]));
    is(bea.email); Object.assign(two.firm.person, { nameId: 'E-bea', email: bea.email }); r = await S.link(bea); ok('…and until it is turned on people go in through the old one', said(r) === '200 in' && (await S.start(bea)).body.to === 'login2.acme.example', J(r));
    await act('discard'); await s.put();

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
