// Vdex for Organisations, where company sign-in over SAML (B6, Part D) meets the staff list from the company's provider
// (Part C), for a team that has both: through the real Worker in workerd, a stand-in Auth0 (tests/org-mock-auth0.cjs) and
// a provider that sends its staff list (tests/org-mock-scim.cjs). Whoever the list has locked out is told so at the end of
// a SAML sign-in as at any other, before anything is mailed, and what Auth0 noted of them is deleted; a new certificate,
// and the pause it brings to "company sign-in only", changes nothing of that; one alarm sees to both; taking one away
// leaves the other; and the team's end leaves nothing of either. What the person reads is 453's; each alone, 443's and 451's.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1400) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const S = require(path.join(REPO, 'tests/org-scim-early.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs')), { ssoOn } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const DAY = 86400e3, MIN = 60e3, J = JSON.stringify, nap = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await nap(50); } };
const said = a => (a.status === 200 ? (a.body.link ? 'link' : 'in') : [a.status, a.body.error, a.body.why].join(' ')), HELD = '401 unauthorised held', GONE = '403 removed held';

process.exitCode = 1; // until the end is reached: a spec that stops half-way has not passed
(async () => {
  let org = null, r; const D = S.resolver();
  try {
    { // Every part of the team's object is put on one prototype: a name two of them had would quietly be the later one's.
      const es = require(path.join(REPO, 'cloudflare/node_modules/esbuild')), team = fs.readFileSync(path.join(ROOT, 'cloudflare/org/team.mjs'), 'utf8'), parts = [...team.matchAll(/^Object\.assign\(Team\.prototype, ([^)]+)\)/gm)].flatMap(m => m[1].split(',').map(s => s.trim()));
      const built = await es.build({ stdin: { contents: team + `\nexport const PARTS = { ${parts} };`, resolveDir: path.join(ROOT, 'cloudflare/org'), loader: 'js' }, bundle: true, format: 'esm', platform: 'node', write: false, external: ['cloudflare:*'], logLevel: 'silent' });
      const { PARTS } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')), whose = new Map(), own = team.slice(team.indexOf('export class Team')); for (const [n, o] of Object.entries(PARTS)) for (const k of Object.keys(o)) whose.set(k, [...(whose.get(k) || []), n]);
      for (const m of new Set([...own.slice(0, own.indexOf('\n}\n')).matchAll(/^ {2}(?:async )?(\w+)\(/gm)].map(x => x[1]))) if (whose.has(m)) whose.get(m).push('Team');
      r = [...whose].filter(([, l]) => l.length > 1); ok('no two parts of the team\'s object have an operation of the same name', !r.length && ['samlOps', 'scimOps', 'scimTellOps', 'ssoOps', 'policyOps'].every(n => parts.includes(n)), [r, parts]);
    }
    org = await S.startOrg({ root: ROOT, vars: S.VARS, limits: { ...S.ROOMY, refusedPerSignInDay: 5000, ssoStartMs: 0, invitePerTeamDay: 200, trialPeekMs: 0, policyCacheMs: 0, auth0PaceMs: 0, auth0WaitMs: 20 }, outbound: D.handle });
    const { proto } = org.K, T = await S.team(org, D, 'ada@acme.example'), ada = T.admin, P = '/t/' + T.tid, okta = M.okta(T.send), rows = new Map(); await T.setup(); await T.make();
    const who = e => ({ userName: e, givenName: 'Given', familyName: 'Family', externalId: 'x-' + e }), held = async () => (await T.inside()).kv.held || {};
    const off = async p => { if (!rows.has(p.email)) rows.set(p.email, (await okta.assign(who(p.email))).id); else await okta.reassign(rows.get(p.email)); await okta.unassign(rows.get(p.email)); if (!(await held())[p.mid]) throw new Error('not locked out ' + p.email); };
    const back = async p => { const a = await T.lift(p.mid, (await held())[p.mid].id); if (a.status !== 200) throw new Error('not let back in ' + J(a.body)); }, pull = p => p.api('GET', P + '/sync?since=');
    const O = await ssoOn(org), s = await O.saml(ada), is = p => { s.a.forget(); Object.assign(s.firm.person, { email: p.email, nameId: 'E-' + p.email }); }, comes = p => { is(p); return O.trip(p); }, mailed = (from, p) => org.mail.slice(from).filter(m => m.to === p.email).map(m => m.subject);
    const peek = () => org.peek({ team: T.tid }), noted = async () => (await org.peek({ meter: '1' })).auth0.who.length;
    const bea = await T.member('bea@acme.example'), cat = await T.member('cat@acme.example'), dan = await T.member('dan@acme.example'), gil = await T.member('gil@acme.example');

    /* ---- the end of a SAML sign-in ---- */
    is(cat); const first = await O.arrive(cat); await off(cat); let from = org.mail.length; r = [await O.finish(cat, first.h), await O.finish(cat, first.h, { send: true })]; await nap(300);
    ok('somebody the staff list has locked out signs in through SAML for the first time: told that, and at which address, before a code is mailed', r.every(a => said(a) === GONE && a.body.email === cat.email) && !mailed(from, cat).length, [r.map(a => [a.status, a.body]), mailed(from, cat)]);
    ok('…and what Auth0 noted of them is on the Meter\'s list, to be deleted there', !!(await until(async () => (await noted()) === 1)) && s.a.users.size === 1, [await noted(), s.a.users.size]);
    is(bea); r = [said(await O.link(bea)), said(await comes(bea))]; await off(bea); r.push(said(await pull(bea)), said(await comes(bea))); await back(bea); is(bea); const way = await O.arrive(bea); await off(bea); r.push(said(await O.finish(bea, way.h)));
    ok('…so is somebody who has used it before, also when it comes while they are on their way back; and the sign-in they have opens nothing', J(r) === J(['in', 'in', HELD, GONE, GONE]), r);
    await back(bea); r = [said(await pull(bea)), said(await comes(bea))]; ok('…let back in, they come in as before and need no code', J(r) === J(['in', 'in']), r);

    /* ---- another certificate meanwhile ---- */
    await off(bea); is(bea); const late = await O.arrive(bea); await s.cert('rsa-2031', {}, { fresh: true }); from = org.mail.length; r = [said(await O.finish(bea, late.h)), said(await comes(bea)), mailed(from, bea).length];
    ok('the certificate is changed while they are locked out: a sign-in from before it is over, and the next says that they are locked out, not that a code is needed', J(r) === J(['409 sso-link changed', GONE, 0]), r);
    ok('…which has shown all the same that the new certificate works', !(await peek()).sso.fresh); await back(bea); r = said(await comes(bea)); ok('…and once let back in they show, as everyone does with it, that they read their own mail', r === 'link', r); await O.link(bea);

    /* ---- "company sign-in only", and its pause ---- */
    await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: { put: { session: 30, ssoOnly: true, at: 1, by: 'test', sig: 'test' } } }); await off(dan);
    const asks = async p => { const n = org.mail.length; await org.fetch('/org/auth/start', { method: 'POST', ip: p.ip, body: { email: p.email, purpose: 'join', terms: proto.ORG_TERMS_VERSION } }); const m = await until(() => org.mail.slice(n).find(y => y.to === p.email), 3000); return !m ? '' : /^\d{6}/.test(m.subject) ? 'code' : m.subject; }, both = async () => [said(await pull(dan)), await asks(dan), said(await pull(gil)), await asks(gil)];
    r = [await both()]; await s.put({ fresh: true }); r.push(await both()); await s.put({ fresh: undefined }); r.push(await both());
    const on = [HELD, 'Your access to your team on Vdex', '401 unauthorised sso', 'Sign in to Vdex with your company'], paused = [HELD, 'Your access to your team on Vdex', 'in', 'code'];
    ok('company sign-in only, its pause for a new certificate, and its return: they come and go for everyone else, and whoever is locked out is told only that', J(r) === J([on, paused, on]), r);

    /* ---- one alarm ---- */
    await s.put({ saml: { ...s.setup.saml, ends: org.now() + 6 * DAY } }); await O.test('sso', { tid: T.tid, nobody: true }); await org.skew(61 * MIN); await org.alarm({ team: T.tid }); r = await peek();
    ok('a primary admin who has only just taken over, and has no address here yet: neither email is counted as sent, and the alarm comes again within a day', !r.admin && !r.mailq.length && !r.sso.warned && !!r.scimSaid.due && !r.scimSaid.n && r.alarm < Date.now() + DAY + MIN, [r.admin, r.mailq, r.sso.warned, r.scimSaid, r.alarm - Date.now()]);
    await ada.signIn('join'); await until(async () => (await peek()).admin); from = org.mail.length; await org.skew(DAY + 61 * MIN); for (let i = 0; i < 2; i++) await org.alarm({ team: T.tid }); await org.settle(); await until(() => mailed(from, ada).length > 1, 3000); r = mailed(from, ada).sort();
    ok('one alarm tells the primary admin both that the certificate runs out and that somebody who left still needs an admin, once each', r.length === 2 && /^Someone needs removing from your team on Vdex$/.test(r[0]) && /certificate runs out on/.test(r[1]), r);
    for (let i = 0; i < 2; i++) await org.alarm({ team: T.tid }); await org.settle(); await nap(100); const k = await peek(); ok('…and neither is said again at once; both are still to come', mailed(from, ada).length === 2 && k.sso.warned.days === 7 && k.scimSaid.n === 1 && k.scimSaid.due > org.now() && k.alarm > Date.now(), [mailed(from, ada), k.sso.warned, k.scimSaid, k.alarm]);
    await org.skew(0);

    /* ---- one without the other ---- */
    const auto = async () => said(await ada.post('settings', { admit: 'auto' })), gone = async () => { await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: { put: { session: 30, at: 2, by: 'test', sig: 'test' } } }); return O.test('sso', { tid: T.tid, clear: true }); };
    r = [await auto()]; await gone(); r.push(await auto(), (await T.send('GET', '/Users')).status, said(await pull(dan)), (await O.start(gil)).body.sso);
    ok('SAML taken away: the staff list goes on, at the same address and with the same token; whoever is locked out stays so; and devices are still let in by hand, now for the list\'s sake', J(r) === J(['409 sso-strict ', '409 sso-strict scim', 200, HELD, false]), r);
    await s.put(); await T.revoke(); r = [(await T.send('GET', '/Users')).status, await auto()]; is(gil); r.push(said(await O.link(gil)), said(await comes(dan)));
    ok('the staff list\'s token taken away: company sign-in goes on, and whoever was locked out by it is still told so there', J(r) === J([401, '409 sso-strict ', 'in', GONE]), r);

    /* ---- the end of the team ---- */
    T.was = 0; await T.make(); await O.test('ask', { meter: true, op: 'auth0-take', body: { tid: T.tid, name: s.name, max: 5 } }); await O.test('ask', { meter: true, op: 'auth0-ids', body: { tid: T.tid, name: s.name, con: s.con.id, org: s.org.id } }); await O.test('sso', { tid: T.tid, used: true });
    const t0 = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: ada.ip, body: { email: ada.email, purpose: 'forget', terms: proto.ORG_TERMS_VERSION } }); const code = await org.codeFor(ada.email, { after: t0 });
    await org.set({ fail: ['auth0-keep'] }); await ada.sync(); const entry = await ada.entry('end', {}), e = await ada.api('POST', P + '/end', { code, prev: ada.state.head, entry, entries: [entry] }), left = v => ['sso', 'ssoNext', 'ssoTest', 'scim', 'scimSet', 'held', 'told'].filter(n => v[n] !== null && v[n] !== undefined).concat(v.scimUsers.length || v.ssoIds.length ? ['people'] : []);
    const v1 = await peek(), no = (await T.send('GET', '/Users')).status; await org.set({ fail: [] }); await org.alarm({ team: T.tid }); const v2 = await peek(); for (let i = 0; i < 8 && s.a.connections.size + s.a.orgs.size; i++) { await org.skew((i + 1) * 10 * MIN); await org.alarm({ meter: '1' }); }
    ok('the team ends while the Meter does not answer: the staff list, whom it locked out and the sign-in are gone at once, and the provider is a stranger', e.status === 200 && !left(v1).length && v1.samlUsed === true && no === 401, [e.status, e.body, left(v1), v1.samlUsed, no]);
    ok('…and what stood at Auth0 is deleted once the Meter has heard, the people it noted too', v2.samlUsed === null && !left(v2).length && s.a.connections.size + s.a.orgs.size === 0 && s.a.users.size === 0 && (await noted()) === 0, [v2.samlUsed, s.a.connections.size, s.a.orgs.size, [...s.a.users.keys()], await noted()]);
    ok('no address, name or token in anything the server logged, and no fault', !/@|Family|vsc1\.|saml|samlp/i.test(org.logs.map(l => l.message).join('\n')) && !org.logs.some(l => l.level === 'error'), org.logs.filter(l => l.level === 'error' || /@|samlp/i.test(l.message)).map(l => l.message));
    process.exitCode = 0;
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
