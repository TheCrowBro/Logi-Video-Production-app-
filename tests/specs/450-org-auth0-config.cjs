// Vdex for Organisations, SAML's setup on the server (B6, Part D): what is made, changed and removed at Auth0
// (cloudflare/org/auth0.mjs), and the Meter's list of it, its limit and its deleting (samlmeter.mjs). Auth0 is
// tests/org-mock-auth0.cjs. The first part asks the module itself; the second runs the real Meter in workerd; the third a
// team: what an admin's act carries and what is signed of it, off and on again, and what goes with the team. Then a whole
// set-up through the real routes: draft, save, another certificate and the old one back (theAdmin); what happens by itself,
// by the clock (theClock); and what only the server's own parts can show (theParts).
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, NM = path.join(REPO, 'cloudflare/node_modules');
const { mockAuth0, SCOPES } = require(path.join(REPO, 'tests/org-mock-auth0.cjs')), { visit } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const J2 = v => String(JSON.stringify(v)), J = v => J2(v).slice(0, 1200), pem = n => fs.readFileSync(path.join(REPO, 'tests/fixtures/saml/certs', n + '.pem'), 'utf8'), bare = n => pem(n).replace(/-----[^-]+-----|\s/g, '');
const HOST = 'vdex-test.eu.auth0.com', DAY = 86400e3, MIN = 60e3;

async function modules() {
  const A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), S = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs')), O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), L = await import(path.join(ROOT, 'js/org/saml.js'));
  const env = {}, logs = [], told = [], real = globalThis.fetch, log = console.error; let a, outside = 0;
  globalThis.fetch = async (url, init) => { if (/oauth\/token$/.test(url)) await new Promise(x => setTimeout(x, 40)); const r = await a.handle(new Request(url, init)); if (!r) { outside++; throw new TypeError('no such host'); } return r; };
  console.error = (...x) => { const t = x.join(' '); if (/^org /.test(t)) logs.push(t); else log(...x); };
  const on = { tell: async (k, n) => { told.push(n ? k + ' ' + n : k); } }, fresh = (o = {}) => { a = mockAuth0({ host: HOST, ...o }); S.testing.vars = { ...a.vars }; told.length = 0; logs.length = 0; return a; };
  const D = await L.cleanSaml({ signIn: 'https://login.acme.example/saml', cert: pem('rsa-2028') }), D2 = await L.cleanSaml({ signIn: 'https://login.acme.example/new', cert: pem('rsa-2031'), bind: 'post' });
  const why = async f => { try { return { got: await f() }; } catch (e) { return e instanceof A.Auth0Error ? e.why : 'crash ' + e.stack; } };
  // A setup's row, its ids written down as the Meter does.
  const rowOf = (name = A.newName()) => ({ name, con: null, org: null }), make = (row, d = D, o = on) => A.ensure(env, row, d, async ids => { Object.assign(row, ids); }, o);
  try {
    /* ---- settings ---- */
    fresh(); const cfg = A.auth0(env);
    ok('the settings: the tenant\'s own address for its API and, without another, for signing in; one connection unless the owner says more', J(cfg) === J({ tenant: 'vdex-test', host: HOST, signin: HOST, issuer: `https://${HOST}/`, clientId: a.idp.clientId, secret: a.idp.secret, mgmtId: a.mgmtId, mgmtSecret: a.mgmtSecret, max: 1 }), J(cfg));
    const less = Object.keys(a.vars).filter(k => { S.testing.vars = { ...a.vars, [k]: '' }; return A.auth0(env) !== null; }), dom = v => { S.testing.vars = { ...a.vars, ...v }; return A.auth0(env); };
    ok('any one of them missing: SAML is not there at all', less.length === 0 && Object.keys(a.vars).length === 5, less.join());
    ok('…nor with a tenant outside the European Union, or an address that is not one', ['vdex.us.auth0.com', 'vdex.auth0.com', 'vdex.au.auth0.com', 'vdex.eu.auth0.com.evil.example', 'https://vdex.eu.auth0.com', 'eu.auth0.com'].every(d => dom({ ORG_AUTH0_DOMAIN: d }) === null) && ['https://signin.crowmade.app', 'signin.crowmade.app/x', 'SIGNIN.crowmade.app', '10.0.0.1', 'signin'].every(d => dom({ ORG_AUTH0_SIGNIN: d }) === null));
    const own = dom({ ORG_AUTH0_SIGNIN: 'signin.crowmade.app', ORG_AUTH0_DOMAIN: 'vdex.eu-2.auth0.com', ORG_AUTH0_MAX: '3' });
    ok('…and with an address of our own for signing in: people pass through that, the API keeps the tenant\'s', !!own && own.host === 'vdex.eu-2.auth0.com' && own.tenant === 'vdex' && own.signin === 'signin.crowmade.app' && own.issuer === 'https://signin.crowmade.app/' && own.max === 3, J(own));
    const n1 = A.newName(), shown = A.shownFor(own, n1);
    ok('a setup\'s name is made up, and its two addresses follow from it alone, with nothing asked', A.NAME.test(n1) && n1 !== A.newName() && J(shown) === J({ acs: `https://signin.crowmade.app/login/callback?connection=${n1}`, entity: `urn:auth0:vdex:${n1}` }) && a.asked.length === 0, J(shown));

    /* ---- made ---- */
    fresh(); let row = rowOf(), r = await why(() => make(row)), there = a.named(row.name);
    const con = there.con, org = there.org, body = s => a.asked.filter(x => x.step === s).map(x => x.body);
    ok('made: a connection, Vdex\'s app let in to it, an organization; each id handed over as it is made', J(r.got) === J({ con: con.id, org: org.id }) && row.con === con.id && row.org === org.id && J(a.steps()) === J(['token', 'con-make', 'con-app', 'org-make']), J([r, a.steps()]));
    const OPT = (d, name) => ({ signInEndpoint: d.signIn, signingCert: '', protocolBinding: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-' + (d.bind === 'post' ? 'POST' : 'Redirect'), entityId: `urn:auth0:vdex-test:${name}`, signSAMLRequest: true, signatureAlgorithm: 'rsa-sha256', digestAlgorithm: 'sha256', disableSignout: true, debug: false, idpinitiated: { enabled: false }, user_id_attribute: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier', fieldsMap: { email: ['email', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'] } });
    const cm = body('con-make')[0], optOk = (o, d, name) => J({ ...o, signingCert: '' }) === J(OPT(d, name)) && Buffer.from(o.signingCert, 'base64').toString().replace(/-----[^-]+-----|\s/g, '') === d.cert && !!new crypto.X509Certificate(Buffer.from(o.signingCert, 'base64'));
    ok('…with exactly this, and nothing of who the customer is: only the made-up name, the sign-in address and the certificate', J(Object.keys(cm)) === J(['name', 'strategy', 'options']) && cm.strategy === 'samlp' && optOk(cm.options, D, row.name) && J(body('con-app')) === J([[{ client_id: a.idp.clientId, status: true }]]) && J(body('org-make')) === J([{ name: row.name, display_name: row.name, enabled_connections: [{ connection_id: con.id, assign_membership_on_login: true, show_as_button: false }] }]), J(a.asked));
    a.asked.length = 0; r = await why(() => make(row, D2));
    ok('saved again with other details: the same connection, looked at first, and given every option again', J(a.steps()) === J(['con-read', 'con-set', 'con-app', 'org-read', 'org-add']) && a.connections.size === 1 && a.orgs.size === 1 && J(Object.keys(body('con-set')[0])) === J(['options']) && optOk(body('con-set')[0].options, D2, row.name), J(a.asked));
    a.asked.length = 0; r = await why(() => A.update(env, row, D, on));
    ok('a new certificate: the same', r.got === undefined && !('why' in r) && J(a.steps()) === J(['con-read', 'con-set']) && optOk(body('con-set')[0].options, D, row.name) && con.options.idpinitiated.enabled === false, J([r, a.steps()]));

    /* ---- an answer lost, or no answer ---- */
    const steps = ['token', 'con-make', 'con-app', 'org-make'], out = [];
    for (const s of steps) for (const w of ['lose', 503, 429, 'crash']) {
      fresh(); row = rowOf(); S.testing.limits.auth0WaitMs = 20; let first;
      if (w === 'crash') { let n = 0; const at = steps.indexOf(s); if (at < 1 || s === 'con-app') continue; first = await why(() => A.ensure(env, row, D, async () => { if (++n === (s === 'con-make' ? 1 : 2)) throw new A.Auth0Error('saml-down'); }, on)); } // made, and never written down
      else { a.fault(s, w, w === 429 && s !== 'token' ? 2 : 1); first = await why(() => make(row)); }
      const then = await why(() => make(row)); out.push([s, w, first, !!then.got && then.got.con === a.named(row.name).con.id && then.got.org === a.named(row.name).org.id, a.connections.size, a.orgs.size, [...a.named(row.name).org.links.values()][0].assign, a.named(row.name).con.clients.size]);
    }
    ok('an answer lost, a refusal for now, or a stop between two steps, then Save again: one connection and one organization, whole', out.length === 14 && out.every(x => x[2] === 'saml-down' && x[3] && x[4] === 1 && x[5] === 1 && x[6] && x[7] === 1), J(out));
    fresh(); row = rowOf(); await make(row); const bareOrg = a.named(row.name).org; bareOrg.links.clear(); row.org = null; a.fault('org-add', 404); const nay = await why(() => make(row)); r = await why(() => make(row));
    ok('…and an organization found there without its connection is given it, or it is not said to be done', nay === 'saml-down' && !!r.got && bareOrg.links.size === 1 && a.orgs.size === 1, J(r));
    fresh(); row = rowOf(); await make(row); a.connections.clear(); a.orgs.clear(); r = await why(() => make(row));
    ok('deleted by hand at Auth0: saving again makes them anew', !!r.got && a.connections.size === 1 && a.orgs.size === 1 && row.con === [...a.connections.keys()][0], J(r));
    // Only the connection deleted there: its link to the organization goes with it, and the new one needs its own.
    const linked = () => { const t = a.named(row.name); return !!t.con && !!t.org && t.org.links.size === 1 && !!t.org.links.get(t.con.id) && t.org.links.get(t.con.id).assign === true && t.org.links.get(t.con.id).button === false; }, gone = async () => { fresh(); row = rowOf(); await make(row); const was = row.org; a.connections.clear(); a.named(row.name).org.links.clear(); return was; };
    let kept = await gone(); r = await why(() => make(row));
    ok('…only its connection deleted there: the new one is let in to the organization that was kept', !!r.got && row.org === kept && a.orgs.size === 1 && linked(), J([r, a.steps()]));
    kept = await gone(); a.fault('org-add', 503); const half = await why(() => make(row)), unlinked = !linked(); r = await why(() => make(row));
    ok('…and if that fails, the next Save does it', half === 'saml-down' && unlinked && !!r.got && row.org === kept && linked(), J([half, r, a.steps()]));
    fresh(); row = rowOf(); r = await why(() => A.ensure(env, row, D, async () => false, on));
    ok('thrown away while it was being made: it stops at the next step', r === 'saml-down' && a.orgs.size === 0 && !a.steps().includes('con-app'), J([r, a.steps()]));
    fresh(); a.fault('con-make', 400); r = [await why(() => make(rowOf()))]; row = rowOf(); await make(row); a.fault('con-set', 400); r.push(await why(() => A.update(env, row, D2, on)));
    ok('details Auth0 will not take are said apart from its being down', J(r) === J(['saml-refused', 'saml-refused']) && told.length === 0, J([r, told]));
    fresh(); S.testing.limits.auth0Ms = 80; const t0 = Date.now(); a.fault('con-make', 'hang'); r = await why(() => make(rowOf())); const took = Date.now() - t0; a.calm(); a.newToken();
    ok('Auth0 that never answers is waited for only so long', r === 'saml-down' && took < 2000, J([r, took])); delete S.testing.limits.auth0Ms;
    S.testing.vars = {}; r = [await why(() => make(rowOf())), await why(() => A.update(env, row, D, on)), await A.removeOne(env, row, on), await A.forgetUser(env, `samlp|${row.name}|jo`, on)]; const none = a.steps().length; S.testing.vars = { ...a.vars };
    ok('without the settings nothing is asked, and nothing is called gone', J(r) === J(['saml-down', 'saml-down', { con: false, org: false }, false]) && a.steps().length === none, J(r));

    /* ---- somebody else's ---- */
    fresh(); const mine = rowOf(), theirs = rowOf(); await make(mine); await make(theirs); const before = J([...a.connections.values()].map(c => c.options)), crossed = { ...mine, con: theirs.con, org: theirs.org };
    a.asked.length = 0; r = [await why(() => make({ ...crossed })), await why(() => A.update(env, crossed, D2, on)), await A.removeOne(env, crossed, on), await A.removeOne(env, { ...mine, con: 'con_a/../x' }, on)];
    ok('ids that lead to another team\'s connection: it is not changed, not deleted, and the owner is told', J(r) === J(['saml-down', 'saml-down', { con: false, org: false }, { con: false, org: false }]) && J([...a.connections.values()].map(c => c.options)) === before && a.orgs.size === 2 && a.asked.every(x => x.method === 'GET') && told.length === 4 && told.every(x => x === 'odd ' + mine.name), J([r, told, a.asked]));
    told.length = 0; a.asked.length = 0; const own1 = a.connections.get(mine.con); own1.strategy = 'oidc'; r = [await why(() => make({ ...mine })), await why(() => A.update(env, mine, D2, on)), await A.removeOne(env, mine, on)]; own1.strategy = 'samlp';
    ok('…nor one of the right name that is not SAML', J(r) === J(['saml-down', 'saml-down', { con: false, org: false }]) && a.asked.length === 3 && a.asked.every(x => x.step === 'con-read') && told.length === 3, J([r, told, a.asked]));
    told.length = 0; r = await A.removeOne(env, { ...mine, org: theirs.org }, on);
    ok('…an organization too', J(r) === J({ con: true, org: false }) && a.orgs.size === 2 && a.connections.size === 1 && J(told) === J(['odd ' + mine.name]), J([r, told]));

    /* ---- the token, and Vdex's own keys ---- */
    fresh(); a.newToken(); const many = await Promise.all([...Array(10)].map(() => make(rowOf()).catch(e => e)));
    ok('ten at once ask for one token', many.every(x => x.con) && a.tokensGiven === 1, J([a.tokensGiven, many[0]]));
    a.newToken(); a.asked.length = 0; r = await why(() => make(rowOf()));
    ok('a token Auth0 no longer takes is changed once, and the work done', !!r.got && a.tokensGiven === 2 && J(a.steps().slice(0, 3)) === J(['con-make', 'token', 'con-make']), J([r, a.steps()]));
    fresh({ scopes: SCOPES.filter(s => s !== 'create:organizations') }); r = await why(() => make(rowOf())); const scoped = [...told];
    fresh(); S.testing.vars.ORG_AUTH0_MGMT_CLIENT_SECRET = 'wrong-secret'; const r2 = await why(() => make(rowOf()));
    ok('a scope that is missing, or keys Auth0 refuses: the owner is told, the team only that it is down', r === 'saml-down' && r2 === 'saml-down' && J(scoped) === J(['keys']) && J(told) === J(['keys']), J([r, r2, scoped, told]));
    // Auth0 fixes what a token may do when it gives it: once refused, one is not kept for the rest of its day.
    const clock = Date.now; fresh({ scopes: SCOPES.filter(s => s !== 'create:organizations') }); row = rowOf(); r = [await why(() => make(row)), await why(() => make(row))]; const given = a.tokensGiven; a.scopes = SCOPES;
    try { Date.now = () => clock() + 61e3; r.push(await why(() => make(row))); } finally { Date.now = clock; }
    ok('the missing scope is added at Auth0: a minute later Save works, with a new token, and no more than one was asked for before', r[0] === 'saml-down' && r[1] === 'saml-down' && given === 1 && !!r[2].got && a.tokensGiven === 2, J([r, given, a.tokensGiven]));
    fresh(); a.tokenLife = 59; row = rowOf(); r = await why(() => make(row)); const each = a.tokensGiven, asks = a.asked.filter(x => x.step !== 'token').length; fresh(); a.tokenLife = 120; const r4 = await why(() => make(rowOf()));
    ok('a token is not used in its last minute', !!r.got && asks === 3 && each === 3 && !!r4.got && a.tokensGiven === 1, J([r, asks, each, a.tokensGiven]));
    const big = n => async () => new Response(JSON.stringify({ id: 'con_big', pad: 'x'.repeat(n) }), { status: 201 }); fresh(); a.fault('con-make', big(600 * 1024)); r = [await why(() => A.ensure(env, rowOf(), D, async () => false, on))]; let whole = null; a.fault('con-make', big(400 * 1024)); await why(() => A.ensure(env, rowOf(), D, async i => { whole = i.con; return false; }, on));
    ok('an answer of more than 512 KB is no answer', r[0] === 'saml-down' && logs.includes('org auth0 con-make 0') && whole === 'con_big', J([r, logs, whole]));
    // The wait after a 429, by the clock: until Auth0 says (whole seconds), at most the limit, which is also what is waited when it does not say.
    const slow = async (reset, max) => { fresh(); if (max === undefined) delete S.testing.limits.auth0WaitMs; else S.testing.limits.auth0WaitMs = max; a.fault('con-make', async () => new Response('{}', { status: 429, headers: reset ? { 'X-RateLimit-Reset': String(reset) } : {} })); const x = await why(() => make(rowOf())), t = a.asked.filter(y => y.step === 'con-make').map(y => y.at); return { done: !!x.got, tries: t.length, ms: t[1] - t[0], second: t[1] }; };
    const soon = Math.ceil(Date.now() / 1000) + 1, w = [await slow(soon), await slow(0, 300), await slow(soon + 3600, 300), await slow(1, 5000)];
    ok('after too many requests it waits until Auth0 says, or as long as it may, before the second', w.every(x => x.done && x.tries === 2) && w[0].second >= soon * 1000 - 5 && w[1].ms >= 295 && w[2].ms >= 295 && w[2].ms < 5000 && w[3].ms < 4000, J([soon, w]));
    fresh(); a.fault('con-make', 429, 1); S.testing.limits.auth0WaitMs = 20; r = await why(() => make(rowOf())); let busy = 0; a.fault('con-make', 429, 2); const r3 = await why(() => make(rowOf(), D, { ...on, busy: () => { busy++; } }));
    ok('too many requests: tried once more, then left for later', !!r.got && r3 === 'saml-down' && busy === 1, J([r, r3, busy]));
    a.fault('con-make', 401, 2); a.fault('org-make', 500); await why(() => make(rowOf())); await why(() => make(rowOf()));
    ok('a log line is the step and the status, and nothing Auth0 said', logs.length >= 3 && logs.every(l => /^org auth0 [a-z]+(-[a-z]+)? \d+$/.test(l)), J(logs));

    /* ---- removed ---- */
    fresh(); row = rowOf(); await make(row); a.asked.length = 0; r = await A.removeOne(env, row, on);
    ok('removed: each looked at first, the connection before the organization', J(r) === J({ con: true, org: true }) && a.connections.size + a.orgs.size === 0 && J(a.steps()) === J(['con-read', 'con-drop', 'org-read', 'org-drop']), J([r, a.steps()]));
    r = [await A.removeOne(env, row, on), await A.removeOne(env, rowOf(), on)]; ok('…again, or when nothing was ever made: gone', r.every(x => x.con && x.org), J(r));
    r = await why(() => make({ ...row, con: null, org: null })); ok('…and the same name cannot be used again at once, which is why each draft has a new one', r === 'saml-down', J(r));
    row = rowOf(); await make(row); r = await A.removeOne(env, { name: row.name, con: null, org: null }, on);
    ok('ids that were never written down are found by the name', J(r) === J({ con: true, org: true }) && !a.named(row.name).con && !a.named(row.name).org, J(r));
    row = rowOf(); await make(row); a.fault('org-drop', 500); r = await A.removeOne(env, row, on);
    ok('half done is said as half done', J(r) === J({ con: true, org: false }), J(r));

    /* ---- a person, and a whole sign-in through both halves ---- */
    fresh(); row = rowOf(); await make(row); const acme = a.company('login.acme.example', { cert: D.cert, ...A.shownFor(A.auth0(env), row.name) });
    const proven = d => d === 'acme.example', setup = { ...(await O.cleanSetup({ provider: 'auth0', issuer: a.idp.issuer, clientId: a.idp.clientId, org: row.org, connection: row.name }, { isProvenDomain: proven })), cfg: 'a'.repeat(32) }, meta = await O.discover(setup);
    S.testing.vars.ORG_SECRET = crypto.randomBytes(32).toString('base64'); S.testing.vars.ORG_TOKEN_SECRET = crypto.randomBytes(32).toString('base64');
    const trip = async () => { const s = await O.startFlow(env, { rid: 'b'.repeat(32), setup, meta, device: { did: 'd_1', sign: 'x', dh: 'y', kind: 'web' }, back: 'web', maxAge: 0 }), v = await visit(s.url, [a]); if (v.refused) return 'stopped'; try { return await O.finishFlow(env, { ...v, setup, meta, secret: a.idp.secret, once: () => true, isProvenDomain: proven, cache: O.memoryCache() }); } catch (e) { return e.why || 'crash ' + e; } };
    const one = await trip(), sub = `samlp|${row.name}|${acme.person.nameId}`;
    ok('what is made there signs a person in: from Vdex to the company and back, with their Name ID and address', one.sub === sub && one.email === 'jo@acme.example' && a.users.has(sub), J(one));
    r = await A.forgetUser(env, sub, on); const two = await trip();
    ok('they are deleted at Auth0 afterwards, and come back as the same person, the company asked each time', r === true && two.sub === sub && acme.trips === 2, J([r, two, acme.trips]));
    a.asked.length = 0; r = [await A.forgetUser(env, sub, on), await A.forgetUser(env, sub, on), await A.forgetUser(env, 'samlp|other|jo', on), await A.forgetUser(env, 'auth0|1', on), await A.forgetUser(env, null, on)];
    ok('…already gone counts as gone, and nobody but Vdex\'s own is ever asked about', r.every(x => x === true) && a.asked.length === 2 && a.users.size === 0, J([r, a.asked]));
    const odd = `samlp|${row.name}|a/b?c#d|é ../x`; a.users.set(odd, {}); r = await A.forgetUser(env, odd, on); ok('…whatever is in their id', r === true && a.users.size === 0);
    a.fault('who-drop', 500); a.users.set(sub, {}); ok('…and not gone is said', (await A.forgetUser(env, sub, on)) === false && a.users.size === 1);
    const bads = {}; for (const [k, v] of Object.entries({ closed: { closed: true }, 'another audience': { entity: 'urn:else' }, 'another certificate': { cert: D2.cert }, 'an answer to nothing': { noRelay: true }, 'another address to answer to': { acs: 'https://else.example/' }, 'no address sent': { noEmail: true } })) { const was = { ...acme }; Object.assign(acme, v); bads[k] = await trip(); for (const x of Object.keys(v)) acme[x] = was[x]; }
    ok('…and what is wrong at the company stops it', J(bads) === J({ closed: 'stopped', 'another audience': 'provider-error', 'another certificate': 'provider-error', 'an answer to nothing': 'provider-error', 'another address to answer to': 'stopped', 'no address sent': 'email' }), J(bads));
    acme.person.nameId = 'E-new'; [...a.named(row.name).org.links.values()][0].assign = false; r = await trip();
    ok('without membership given at sign-in nobody new could ever come in (why ensure sets it)', r === 'denied', J(r));
    ok('and in all of this nobody but Auth0 was asked', outside === 0, String(outside));
  } finally { globalThis.fetch = real; console.error = log; S.testing.vars = {}; S.testing.limits = {}; }
}

/* ================================================ the Meter, in workerd ================================================ */
// meter.mjs as it is, but that its alarm waits for the spec.
const ENTRY = `
import { Meter as Real } from './cloudflare/org/meter.mjs';
import { testing, sealSso, now } from './cloudflare/org/secrets.mjs';
import { readMetadata } from './js/org/saml.js';
const all = (m, q) => [...m.sql.exec(q)], json = v => new Response(JSON.stringify(v));
export class Meter extends Real {
  // The runtime's own alarm does nothing while a spec runs it by hand (limits.byHand), so each step is met at its time.
  async alarm() { if (!testing.limits.byHand) await super.alarm(); }
  async fetch(q) {
    const p = new URL(q.url).pathname;
    if (p === '/_alarm') { await this.state.storage.deleteAlarm(); await super.alarm(); return json({ next: await this.state.storage.getAlarm() - Date.now() }); }
    if (p === '/_peek') { const at = await this.state.storage.getAlarm(); return json({ rows: all(this, 'SELECT * FROM auth0 ORDER BY at, name'), who: all(this, 'SELECT * FROM auth0_who'), told: all(this, 'SELECT * FROM auth0_told'), fresh: all(this, 'SELECT * FROM auth0_new'), alarm: at === null ? null : at - Date.now(), notices: this.mailUsed(new Date(now()).toISOString().slice(0, 10), 'notice') }); }
    if (p === '/_wake') { await this.state.storage.setAlarm(Date.now() + (await q.json()).ms); return json({}); }
    return super.fetch(q);
  }
}
export default { async fetch(q, env) {
  const u = new URL(q.url), b = await q.json().catch(() => ({}));
  if (u.pathname === '/set') { if (b.vars) Object.assign(testing.vars, b.vars); if (b.limits) Object.assign(testing.limits, b.limits); for (const k of b.real || []) delete testing.limits[k]; if ('skew' in b) testing.skew = b.skew; return json({ ok: true }); }
  if (u.pathname === '/seal') return json({ who: await sealSso(env, 'who', b.sub) });
  if (u.pathname === '/read') try { return json(await readMetadata(Uint8Array.from(atob(b.b64), c => c.charCodeAt(0)))); } catch (e) { return json({ why: e.why }); }
  return env.METER.get(env.METER.idFromName('meter')).fetch('https://object' + u.pathname, { method: 'POST', body: JSON.stringify(b) });
} };`;

async function theMeter() {
  const esbuild = require(path.join(NM, 'esbuild')), { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  const built = await esbuild.build({ stdin: { contents: ENTRY, resolveDir: ROOT, sourcefile: 'meter-entry.mjs', loader: 'js' }, bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent' });
  const A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), a = mockAuth0({ host: HOST }), mail = [], logs = []; let held = null, mails = 200, strayed = 0;
  const outbound = async q => { if (new URL(q.url).hostname === 'else.example') { strayed++; return new Response('{}'); } if (new URL(q.url).hostname === 'api.resend.com') { if (mails !== 200) return new Response('{}', { status: mails }); mail.push(await q.json()); return new Response('{}'); } if (held && new URL(q.url).pathname.startsWith('/api/v2/')) await held(q); return (await a.handle(new Request(q.url, { method: q.method, headers: [...q.headers], ...(q.method === 'GET' || q.method === 'HEAD' ? {} : { body: await q.text() }) }))) || new Response('unexpected', { status: 599 }); };
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: built.outputFiles[0].text, compatibilityDate: '2026-10-01', host: '127.0.0.1', port: 0, outboundService: outbound, durableObjects: { METER: { className: 'Meter', useSQLite: true } },
    bindings: { ORG: 'on', ORG_PLACE: 'auto', ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64'), RESEND_API_KEY: 're_test', ...a.vars, ORG_AUTH0_MAX: '2', ORG_CHECK_EMAIL: 'owner@vdex.example' }, handleStructuredLogs: ({ message }) => { logs.push(String(message)); } }));
  try {
    const url = String(await mf.ready), ask = async (op, b = {}) => { const r = await fetch(url + op, { method: 'POST', body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
    const peek = () => ask('_peek'), alarm = () => ask('_alarm'), tidOf = c => 't_' + c.repeat(22), T1 = tidOf('a'), T2 = tidOf('b'), T3 = tidOf('c'), settle = async () => { for (let n = -1; n !== mail.length;) { n = mail.length; await new Promise(r => setTimeout(r, 120)); } };
    let skew = 0; const later = async ms => { skew += ms; await ask('set', { skew }); };
    await ask('set', { limits: { auth0PaceMs: 0, auth0WaitMs: 20, byHand: 1 } });
    const take = (tid, name = A.newName(), max = 2) => ask('auth0-take', { tid, name, max }).then(r => ({ ...r, name }));
    // A setup made at Auth0, as a team's Save makes it, its ids written in the Meter.
    const made = async (tid, name) => { const con = { id: 'con_' + crypto.randomBytes(8).toString('hex'), name, strategy: 'samlp', options: {}, clients: new Set() }, org = { id: 'org_' + crypto.randomBytes(8).toString('hex'), name, links: new Map(), members: new Set() }; a.connections.set(con.id, con); a.orgs.set(org.id, org); return { con: con.id, org: org.id, wrote: await ask('auth0-ids', { tid, name, con: con.id, org: org.id }) }; };
    const row = async name => (await peek()).rows.find(r => r.name === name) || null;

    const daily = r => r.next > DAY - MIN && r.next <= DAY;
    let r = await alarm(); ok('with nothing at Auth0 the alarm asks nothing, and wants no other than the Meter\'s own of each day', daily(r) && a.asked.length === 0, J(r));

    /* ---- the owner's limit ---- */
    r = await Promise.all([take(T1, undefined, 1), take(T2, undefined, 1)]); const won = r.find(x => x.ok), lost = r.find(x => !x.ok); await settle();
    ok('two teams at once for the last place: one has it, the other is told it is full, and the owner is emailed', !!won && !!lost && lost.why === 'full' && mail.length === 1 && mail[0].to[0] === 'owner@vdex.example' && /no room for another SAML team/.test(mail[0].subject), J([r, mail]));
    r = [await take(T2, undefined, 1), await take(T3, undefined, 1)]; await settle();
    ok('…once a day, however many ask', r.every(x => x.why === 'full') && mail.length === 1, J([r, mail.length]));
    const owner = won === undefined ? T1 : (await row(won.name)).tid; r = await take(owner, won.name, 1); const thief = await take(owner === T1 ? T2 : T1, won.name, 9);
    ok('the same setup asked for again has its place already; another team cannot have it', r.ok === true && thief.status !== 200, J([r, thief]));
    const ids = await made(owner, won.name); r = await ask('auth0-row', { tid: owner, name: won.name }); const none = await ask('auth0-row', { tid: owner === T1 ? T2 : T1, name: won.name });
    ok('its ids are kept, for its own team', ids.wrote.gone === false && r.row.con === ids.con && r.row.org === ids.org && none.row === null, J([ids, r, none]));

    /* ---- given up, and deleted ---- */
    await ask('auth0-keep', { tid: owner, names: [won.name] }); ok('a team that still has it keeps it', (await row(won.name)).gone === null);
    a.fault('con-drop', 503); r = await ask('auth0-keep', { tid: owner, names: [] }); await alarm(); let p = await row(won.name); const still = await take(T3, undefined, 1);
    ok('given up while Auth0 is down: still there, still paid for, so its place is still taken; tried again a minute later', r.gone === 1 && a.connections.size === 1 && !!p && p.done === 0 && p.tries === 1 && still.why === 'full' && p.next - (Date.now() + skew) > 50e3 && p.next - (Date.now() + skew) <= MIN, J([r, p, still]));
    await later(MIN + 1e3); a.fault('con-drop', async () => new Response(null, { status: 302, headers: { Location: 'https://else.example/' } })); await alarm(); p = await row(won.name);
    ok('sent on to another address by Auth0: not followed, and not taken for deleted', strayed === 0 && a.connections.size === 1 && !!p && p.done === 0 && p.tries === 2, J([strayed, p]));
    await ask('auth0-keep', { tid: owner, names: [] }); ok('…and saying so again changes nothing', J(await row(won.name)) === J(p), J(p));
    await later(2 * MIN + 1e3); a.fault('org-drop', 503); await alarm(); p = await row(won.name); const now1 = await take(T3, undefined, 1);
    ok('the connection gone and the organization not yet: the place is free at once', a.connections.size === 0 && a.orgs.size === 1 && p.done === 1 && now1.ok === true, J([p, now1]));
    await later(4 * MIN + 1e3); r = await alarm(); ok('…then the rest goes, and the line with it', a.orgs.size === 0 && (await row(won.name)) === null && daily(r), J([await peek(), r]));

    /* ---- made a moment too late ---- */
    await ask('auth0-keep', { tid: T3, names: [], busy: true }); p = await peek(); await alarm();
    ok('given up while it is being made: left for five minutes', p.rows.length === 1 && p.rows[0].next - p.rows[0].gone === 5 * MIN && (await peek()).rows.length === 1 && p.alarm > 4 * MIN && p.alarm <= 5 * MIN, J(p));
    r = (await made(T3, now1.name)).wrote; ok('…its ids are taken, and it is told to stop', r.gone === true, J(r)); await later(5 * MIN + 1e3); await alarm();
    ok('…and it is deleted', a.connections.size + a.orgs.size === 0 && (await peek()).rows.length === 0);
    r = (await made(T3, now1.name)).wrote; p = await peek(); ok('something made after even that is written down again, to be deleted now', r.gone === true && p.rows.length === 1 && p.rows[0].gone !== null && p.alarm <= 1e3, J([r, p])); await alarm();
    ok('…so nothing is left at Auth0', a.connections.size + a.orgs.size === 0 && (await peek()).rows.length === 0, J(await peek()));
    { const x = await take(T1); await ask('auth0-keep', { tid: T1, names: [] }); let once = true; held = async q => { if (once && /organizations/.test(q.url)) { once = false; await made(T1, x.name); } }; await alarm(); held = null; p = await row(x.name);
      ok('…also when its ids come in while the Meter is deleting it: the line stays until those are gone', !!p && p.con !== null && a.connections.size === 1, J(p)); await later(DAY); await alarm(); ok('…and they go too', a.connections.size + a.orgs.size === 0 && (await row(x.name)) === null, J(await peek())); }

    /* ---- three a day ---- */
    const T4 = tidOf('d'); r = []; for (let i = 0; i < 4; i++) { r.push(await take(T4, undefined, 9)); if (i < 3) await ask('auth0-keep', { tid: T4, names: [] }); if (i < 3) await alarm(); }
    ok('a team\'s fourth new setup in a day waits for tomorrow, though the others are long deleted', J(r.map(x => x.why || x.ok)) === J([true, true, true, 'day']), J(r));
    const other = await take(T1, undefined, 9); await later(DAY); const morrow = await take(T4, undefined, 9); ok('…another team\'s does not', other.ok && morrow.ok, J([other, morrow]));
    for (const t of [T1, T4]) await ask('auth0-keep', { tid: t, names: [] }); await alarm();

    /* ---- somebody else's, and what will not go ---- */
    const mine = await take(T1), theirs = await take(T2), b = await made(T2, theirs.name); await ask('auth0-ids', { tid: T1, name: mine.name, con: b.con }); mail.length = 0; await ask('auth0-keep', { tid: T1, names: [] }); await alarm(); await settle();
    ok('an id that leads to another team\'s connection: nothing is touched, and the owner is told its made-up name and no more', a.connections.has(b.con) && a.orgs.has(b.org) && mail.length === 1 && mail[0].text.includes(mine.name) && !mail[0].text.includes(theirs.name) && !/t_[a-z]{22}/.test(J(mail)), J(mail));
    await later(7 * DAY); mail.length = 0; await alarm(); await settle(); r = await ask('auth0-totals');
    ok('after a week the owner is told it is stuck, and sees it in the totals', mail.some(m => /could not be deleted/.test(m.subject) && m.text.includes(mine.name)) && J(r) === J({ status: 200, used: 2, going: 1, stuck: [mine.name], who: 0 }), J([mail, r]));
    mail.length = 0; await ask('set', { vars: { ORG_EMAILS_PER_DAY: '0' } }); r = await ask('auth0-tell', { kind: 'client' }); await ask('set', { vars: { ORG_EMAILS_PER_DAY: '' } });
    ok('with none of the day\'s notices left it sends nothing', r.told === false && mail.length === 0, J([r, mail])); const spent = (await peek()).notices;
    mail.length = 0; mails = 500; await ask('auth0-tell', { kind: 'client' }); mails = 200; r = [await ask('auth0-tell', { kind: 'client' }), await ask('auth0-tell', { kind: 'client' }), await ask('auth0-tell', { kind: 'constructor' })];
    ok('an email that did not go is tried when it next happens; one that went is not sent twice that day', J(r.map(x => x.told)) === J([true, false, false]) && mail.length === 1, J([r, mail]));
    const spent1 = (await peek()).notices; ok('…and only the one that went is counted among the day\'s notices', spent1 === spent + 1, J([spent, spent1]));
    mail.length = 0; await ask('set', { vars: { ORG_CHECK_EMAIL: '' } }); await ask('auth0-tell', { kind: 'keys' }); await ask('set', { vars: { ORG_CHECK_EMAIL: 'owner@vdex.example' } });
    ok('without an address of the owner\'s own it goes to support', mail.length === 1 && J(mail[0].to) === J(['support@crowmade.app']), J(mail));
    p = await row(mine.name); await ask('set', { vars: { ORG_AUTH0_MGMT_CLIENT_SECRET: '' } }); a.asked.length = 0; await later(2 * DAY); r = await alarm();
    ok('without the settings the list is kept, nothing asked, and looked at again in a day', a.asked.length === 0 && (await peek()).rows.length === 2 && Math.abs(r.next - DAY) < 2e3, J(r));
    await ask('set', { vars: { ORG_AUTH0_MGMT_CLIENT_SECRET: a.mgmtSecret, ORG: '' } }); r = await alarm(); ok('…and with organisations off nothing at all is done', a.asked.length === 0 && daily(r), J(r)); await ask('set', { vars: { ORG: 'closed' } });
    a.connections.get(b.con).name = 'x'; a.connections.delete(b.con); await alarm(); ok('…closed to new teams, it still deletes', (await row(mine.name)) === null, J(await peek())); await ask('set', { vars: { ORG: 'on' } });

    /* ---- people ---- */
    const jo = `samlp|${theirs.name}|jo`, k = crypto.createHash('sha256').update(jo).digest('base64url'), who = (await ask('seal', { sub: jo })).who, there = () => Date.now() + skew;
    a.users.set(jo, {}); a.asked.length = 0; await ask('auth0-forget', { who, k, at: there() + 10 * MIN }); await alarm(); p = await peek();
    ok('a person is left for ten minutes, and nothing kept says who', a.users.size === 1 && p.who.length === 1 && !J(p).includes('|jo') && p.alarm <= 10 * MIN && p.alarm > 9 * MIN, J(p));
    await later(6 * MIN); await ask('auth0-forget', { who, k, at: there() + 10 * MIN }); await later(6 * MIN); await alarm(); const early = a.users.size; await later(5 * MIN); await alarm();
    ok('…ten from the last time they signed in, then deleted', early === 1 && a.users.size === 0 && (await peek()).who.length === 0, J([early, await peek()]));
    a.users.set(jo, {}); await ask('auth0-forget', { who, k, at: there() }); a.fault('who-drop', 503, 3); const waits = []; for (let i = 0; i < 3; i++) { r = await alarm(); waits.push(Math.round(r.next / MIN)); await later(r.next + 1e3); } await alarm();
    ok('a failure is tried again: after a minute, two, four, until they are gone', J(waits) === J([1, 2, 4]) && a.users.size === 0, J(waits));
    // Signed in again at the very moment they are being deleted, whether Auth0 does it or not: the new ten minutes stand.
    for (const fails of [false, true]) { a.users.set(jo, {}); await ask('auth0-forget', { who, k, at: there() }); if (fails) a.fault('who-drop', 500); let once = true; held = async q => { if (once && q.method === 'DELETE') { once = false; await ask('auth0-forget', { who, k, at: there() + 10 * MIN }); } }; await alarm(); held = null; p = await peek(); a.users.set(jo, {});
      const left = p.who.length === 1 && p.who[0].next - there(); await later(10 * MIN + 1e3); await alarm(); ok('signed in again while being deleted' + (fails ? ', which failed' : '') + ': deleted ten minutes after that', !once && left > 9 * MIN && left <= 10 * MIN && a.users.size === 0 && (await peek()).who.length === 0, J([once, left, p.who, await peek()])); }
    let longest = 0; a.users.set(jo, {}); await ask('auth0-forget', { who, k, at: there() }); a.fault('who-drop', 500, 1e3); mail.length = 0; for (let i = 0; i < 40 && (await peek()).who.length; i++) { await later(DAY + MIN); if (i % 2) await ask('auth0-forget', { who, k, at: there() }); r = await alarm(); longest = Math.max(longest, r.next || 0); } await settle(); a.calm();
    ok('…for two weeks, though they sign in all the while; then it is given up and the owner told', (await peek()).who.length === 0 && mail.filter(m => /could not be deleted/.test(m.subject)).length === 1 && !J(mail).includes('jo'), J(mail)); a.users.clear();
    ok('…never more than a day between two tries, however many have failed', longest <= DAY && longest > DAY - MIN, String(longest));
    { const list = []; for (let i = 0; i < 4; i++) { const s = `samlp|${theirs.name}|p${i}`; a.users.set(s, {}); list.push(s); await ask('auth0-forget', { who: (await ask('seal', { sub: s })).who, k: crypto.createHash('sha256').update(s).digest('base64url'), at: there() }); }
      a.asked.length = 0; a.fault('who-drop', 429, 2); r = await alarm(); const asked = a.steps().filter(s => s === 'who-drop').length;
      ok('Auth0 has had enough: the run ends there, and goes on a minute later', asked === 2 && a.users.size === 4 && r.next >= 59e3 && r.next <= MIN, J([asked, r]));
      await ask('set', { limits: { auth0PaceMs: 100 } }); await later(2 * MIN); const from = Date.now(); await alarm(); const took = Date.now() - from; ok('one request after another, never faster than set', a.users.size === 0 && took >= 300, String(took));
      const people = async n => { for (let i = 0; i < n; i++) { const s = `samlp|${theirs.name}|q${i}`; a.users.set(s, {}); await ask('auth0-forget', { who: (await ask('seal', { sub: s })).who, k: crypto.createHash('sha256').update(s).digest('base64url'), at: there() }); } a.asked.length = 0; };
      await people(3); await ask('set', { real: ['auth0PaceMs'] }); await alarm(); const ats = a.asked.map(x => x.at); ok('…which is 600 ms, unless a spec says otherwise', ats.length === 3 && ats.every((x, i) => !i || x - ats[i - 1] >= 590), J(ats)); await ask('set', { limits: { auth0PaceMs: 0 } });
      await people(51); r = await alarm(); const first = a.asked.length; await later(2e3); await alarm(); ok('at most 50 in one run, and the rest straight after', first === 50 && r.next <= 1e3 && a.users.size === 0, J([first, r])); }

    await ask('auth0-keep', { tid: T2, names: [] }); await alarm(); { const x = await take(T2); await made(T2, x.name); await ask('set', { limits: { byHand: 0 } }); await ask('auth0-keep', { tid: T2, names: [] }); for (let i = 0; i < 60 && a.connections.size + a.orgs.size; i++) await new Promise(y => setTimeout(y, 50)); }
    ok('nobody has to run it: giving a setup up sets the alarm off', a.connections.size + a.orgs.size === 0, J(await peek())); await ask('set', { limits: { byHand: 1 } });

    { const during = async f => { const x = await take(T2); await made(T2, x.name); await ask('auth0-keep', { tid: T2, names: [] }); let once = true; held = async () => { if (once) { once = false; await f(); } }; const n = await alarm(); held = null; return n.next; };
      const sooner = await during(() => ask('_wake', { ms: 20e3 })); await alarm();
      const s1 = `samlp|${A.newName()}|z`; await ask('auth0-forget', { who: (await ask('seal', { sub: s1 })).who, k: crypto.createHash('sha256').update(s1).digest('base64url'), at: there() + 20 * MIN }); const slow = await during(() => later(10 * MIN)); await later(DAY); await alarm();
      ok('while Auth0 is being asked, an alarm set for sooner stays, and the next is reckoned from when it has answered', sooner <= 20e3 && slow <= 10 * MIN && slow > 9 * MIN, J([sooner, slow])); }

    a.users.set(jo, {}); await ask('auth0-forget', { who, k, at: there() }); await ask('set', { vars: { ORG_AUTH0_MGMT_CLIENT_SECRET: '' } }); a.asked.length = 0; await later(13 * DAY); await alarm(); const kept13 = (await peek()).who.length; await later(2 * DAY); r = await alarm();
    ok('with the settings taken out it asks Auth0 nothing, and still forgets by itself who was waiting, after the same two weeks', kept13 === 1 && (await peek()).who.length === 0 && a.asked.length === 0, J([kept13, await peek(), r])); await ask('set', { vars: { ORG_AUTH0_MGMT_CLIENT_SECRET: a.mgmtSecret } }); a.users.clear();

    /* ---- what may be sent to it, and what it says ---- */
    const kept = await take(T2); r = []; for (const [op, v] of [['auth0-take', { tid: 'x', name: A.newName() }], ['auth0-take', { tid: T1, name: 'acme' }], ['auth0-ids', { tid: T1, name: A.newName(), con: 'con_1/../2' }], ['auth0-ids', { tid: T1, name: A.newName() }], ['auth0-ids', { tid: T1, name: kept.name, con: 'con_1' }], ['auth0-keep', { tid: T1 }], ['auth0-keep', { tid: T1, names: ['x'] }], ['auth0-forget', { who: 1, k, at: 1 }], ['auth0-forget', { who, k, at: 'x' }]]) r.push((await ask(op, v)).status);
    ok('anything not written as it should be is refused', r.every(s => s >= 400 && s < 500), J(r));
    const said = logs.filter(l => !l.startsWith('NOSENTRY')); // (the local runtime's own, of an alarm moved by hand)
    ok('no secret, token, address or word of Auth0\'s is in the log', said.every(l => /^org (auth0 [a-z]+(-[a-z]+)? \d+|mail resend-500)$/.test(l)) && said.length > 0, J(said.filter(l => !/^org (auth0|mail)/.test(l))));
    r = await Promise.all(['okta.xml', 'app-only.xml'].map(f => ask('read', { b64: fs.readFileSync(path.join(REPO, 'tests/fixtures/saml', f)).toString('base64') }))); const u16 = await ask('read', { b64: Buffer.from('\uFEFF' + fs.readFileSync(path.join(REPO, 'tests/fixtures/saml/okta.xml'), 'utf8'), 'utf16le').toString('base64') });
    ok('metadata is read in the Worker as on a device, UTF-16 too', r[0].certs && r[0].certs[0].cert === bare('rsa-2028') && r[1].why === 'saml-app' && J(u16) === J(r[0]), J([r, u16]));
  } finally { await mf.dispose().catch(() => {}); }
}

/* ================================================== a team, in workerd ================================================== */
async function theTeam() {
  const { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs')), S = await ssoOrg(), { org } = S, { proto, keys } = org.K;
  const X = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs'));
  try {
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), P = '/t/' + ada.tid + '/sso', held = async (p = ada) => org.peek({ team: p.tid }), sha = async t => keys.b64u.enc(await keys.sha256(keys.utf8(t)));
    const act = async (what, more = {}, signs = null) => { const at = org.now(), said = { do: what, ...more, ...(more.saml && more.saml.cert !== undefined ? { saml: { ...more.saml, cert: await sha(String(more.saml.cert)) } } : {}), ...signs }; return ada.api('POST', P, { do: what, ...more, at, sig: await ada.dev.sign('policy', { t: ada.tid, sso: said, at }) }); };
    const err = (r, code, why) => r.status === proto.ERR[code] && r.body.error === code && r.body.why === why, get = async () => (await ada.api('GET', P)).body;
    /* ---- which setup it is, and whose links ---- */
    { // (written out: every team set up before this keeps its links, and a test keeps standing)
      const rec = { provider: 'okta', issuer: 'https://acme.okta.example', clientId: 'c1' }, one = { provider: 'auth0', issuer: 'https://x.eu.auth0.com/', clientId: 'c', connection: 'n', saml: { key: 'a' } }, other = { ...one, saml: { key: 'b', signIn: 'x' } };
      ok('another provider\'s set of links is what it was; SAML\'s is another for each key, and for nothing else of its details', (await X.linkSet(rec)) === 'Atm9Ipp_mQdIgFwx2Sq4r_' && (await X.linkSet(one)) !== (await X.linkSet(other)) && (await X.linkSet(one)) === (await X.linkSet({ ...one, saml: { key: 'a', signIn: 'x' } })) && (await X.appOf(rec)) === 'c1' && (await X.appOf(one)) === 'c|' + (await X.linkSet(one)));
      const v = body => S.test('setuphash', body).then(r => r.body.v), full = { ...one, saml: { signIn: 's', entity: null, bind: 'post', cert: 'c', url: 'u', key: 'k' } }, was = await v(full), by = async change => (await v({ ...full, saml: { ...full.saml, ...change } })) !== was;
      ok('…so is what says which setup it is: for SAML it goes by who may sign and where, and by nothing that only tells of it', (await v({ ...rec, cfg: 'a'.repeat(32), secret: 'sealed' })) === 'BMpzphfOPih7LHQIX6pNjv' && (await by({ signIn: 't' })) && (await by({ entity: 'e' })) && (await by({ bind: 'redirect' })) && (await by({ cert: 'd' })) && (await by({ url: 'w' })) && (await by({ key: 'l' })) && !(await by({ ends: 1, mark: 'm', certs: [], since: 2 })) && (await v({ ...full, fresh: true, open: true, last: {} })) === was); }

    /* ---- what an act carries, and what is signed of it ---- */
    const s = await S.saml(ada, { more: { testedAt: org.now(), testedBy: ada.did } }), saml = { cert: pem('rsa-2031'), signIn: 'https://login.acme.example/saml' }; let r = await get();
    ok('an admin sees that there is SAML, and of such a setup nothing of Vdex\'s own app at Auth0', r.saml === true && r.live.provider === 'auth0' && 'saml' in r.live && !['issuer', 'clientId', 'redirect'].some(k => k in r.live) && !J(r).includes(s.a.idp.clientId), J(r));
    r = [await act('renew'), await act('renew', { saml: {} }), await act('renew', { saml: { cert: 1 } }), await act('renew', { saml: { key: 'x' } }), await act('renew', { saml: 'x' }), await act('back', { saml }), await act('save', { saml, issuer: 'https://x.example' }), await act('draft', { provider: 'okta', saml })];
    ok('SAML\'s details are texts of a few names, and stand alone', r.every(x => err(x, 'bad-request')), J(r));
    r = [await act('renew', { saml }, { saml }), await act('renew', { saml }, { saml: { cert: await sha(pem('rsa-2028')), signIn: saml.signIn } }), await act('renew', { saml }, { saml: { cert: await sha(saml.cert), signIn: 'https://else.example/' } }), await act('renew', { saml })];
    ok('…signed as they are, the certificate by its hash', r.slice(0, 3).every(x => err(x, 'forbidden')) && r[3].body.error !== 'forbidden', J(r));
    ok('the live setup is not changed by a save: with no draft there is nothing to save into', err(await act('save', { saml }), 'not-found'));
    r = await act('draft', { provider: 'okta' }); r = [r, await act('save', { saml })]; await act('discard'); ok('…nor does another provider\'s draft take a certificate', r[0].status === 200 && err(r[1], 'bad-request', 'setup'), J(r));

    /* ---- off and on again ---- */
    await s.put({ lived: undefined }); const was = (await held()).sso.testedAt; r = await act('off'); let next = (await held()).ssoNext; const v = r.body.next && r.body.next.v;
    ok('turned off, it can be turned on again as it was', r.status === 200 && !!v && was > 0 && next.testedAt === was && !!next.meta && (await held()).sso === null, J([r, next]));
    ok('…and its draft takes SAML\'s details and no others', err(await act('save', { issuer: 'https://x.example', clientId: 'x' }), 'bad-request', 'setup') && (await act('save', { saml })).body.why !== 'setup');
    const moved = async vars => { await org.set({ vars }); const x = [await act('on', { v }), (await get()).saml]; await org.set({ vars: { ORG_AUTH0_SIGNIN: null, ...s.a.vars } }); return x; };
    r = [await moved({ ORG_AUTH0_SIGNIN: 'signin.crowmade.app' }), await moved({ ORG_AUTH0_CLIENT_ID: 'another' }), await moved({ ORG_AUTH0_CLIENT_SECRET: '' })];
    ok('…but not while Vdex\'s app there is another, answers at another address, or is not set', r.every(x => err(x[0], 'not-ready')) && J(r.map(x => x[1])) === J([true, true, false]), J(r));
    r = await act('on', { v }); ok('…then on, and marked as having been', r.status === 200 && (await held()).sso.lived === true, J(r));
    const off = async change => { await s.put({ testedAt: org.now(), testedBy: ada.did, was: { saml: {}, until: 1 }, last: { at: 1, why: 'x' }, ...change }); await act('off'); next = (await held()).ssoNext; return next; }, clean = n => !['fresh', 'open', 'was', 'last'].some(k => k in n);
    r = [await off({ fresh: true }), await off({ fresh: undefined, open: true })];
    ok('a certificate that nobody has got in with is to be tested before it is turned on again, and one that Auth0 may not have is to be saved again', clean(r[0]) && !r[0].testedAt && !!r[0].meta && clean(r[1]) && !r[1].testedAt && !r[1].meta, J(r));

    /* ---- the end of the team ---- */
    const A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), bob = await S.team('bob@other.example'), name = A.newName(), kept = A.newName(), ask = (op, body) => S.test('ask', { meter: true, op, body });
    await ask('auth0-take', { tid: ada.tid, name, max: 5 }); await ask('auth0-take', { tid: bob.tid, name: kept, max: 5 }); await S.test('sso', { tid: ada.tid, used: true });
    const asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: ada.ip, body: { email: ada.email, purpose: 'forget', terms: proto.ORG_TERMS_VERSION } }); const code = await org.codeFor(ada.email, { after: asked });
    await org.set({ fail: ['auth0-keep'] }); await ada.sync(); const entry = await ada.entry('end', {}); r = await ada.api('POST', '/t/' + ada.tid + '/end', { code, prev: ada.state.head, entry, entries: [entry] });
    const first = await held(); await org.set({ fail: [] }); await org.alarm({ team: ada.tid }); const then = await held(), list = (await org.peek({ meter: '1' })).auth0.rows, gone = n => (list.find(x => x.name === n) || {}).gone;
    ok('a team that ends has the Meter delete what it had at Auth0, and asks again until the Meter has heard it; another team\'s stays', r.status === 200 && first.samlUsed === true && then.samlUsed === null && !!then.going && gone(name) > 0 && gone(kept) === null, J([r, first.samlUsed, then.samlUsed, list]));
  } finally { await org.stop(); }
}

/* ============================================= an admin sets SAML up ============================================= */
const xml = ({ entity = 'https://idp.acme.example/meta', signIn = 'https://login.acme.example/saml', certs = ['rsa-2028'] } = {}) => `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entity}"><IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">${certs.map(c => `<KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${bare(c)}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>`).join('')}<SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${signIn}"/></IDPSSODescriptor></EntityDescriptor>`;
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 25)); } };
// A server with a stand-in Auth0, a company whose metadata is at `site` (path → what it answers), and what an admin does.
async function anOrg({ signin = HOST, max = '9', limits = {} } = {}) {
  const { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs')), S = await ssoOrg({ limits: { ssoAskMs: 0, auth0PaceMs: 0, auth0WaitMs: 20, ...limits } }), { org } = S, { proto, keys } = org.K;
  const a = mockAuth0({ host: HOST, signin, now: () => org.now() }), site = new Map(), read = [];
  S.idps.push(a, { handle: async q => { const u = new URL(q.url); if (u.hostname !== 'idp.acme.example') return undefined; read.push(u.pathname); const v = site.get(u.pathname); return v === undefined ? new Response('no', { status: 404 }) : typeof v === 'string' ? new Response(v) : v(q); } });
  await org.set({ vars: { ...a.vars, ORG_AUTH0_MAX: max } });
  const sha = async t => keys.b64u.enc(await keys.sha256(keys.utf8(t))); let last = 0;
  const act = async (p, what, more = {}) => { const at = last = Math.max(org.now(), last + 1), said = { do: what, ...more, ...(more.saml && more.saml.cert !== undefined ? { saml: { ...more.saml, cert: await sha(String(more.saml.cert)) } } : {}) }; return p.api('POST', '/t/' + p.tid + '/sso', { do: what, ...more, at, sig: await p.dev.sign('policy', { t: p.tid, sso: said, at }) }); };
  return { S, org, a, site, read, act, get: async p => (await p.api('GET', '/t/' + p.tid + '/sso')).body, held: p => org.peek({ team: p.tid }), meter: async () => (await org.peek({ meter: '1' })).auth0, ask: (op, body) => S.test('ask', { meter: true, op, body }), sweep: () => org.alarm({ meter: '1' }),
    err: (r, code, why) => r.status === proto.ERR[code] && r.body.error === code && r.body.why === why };
}
const BOX = { signIn: 'https://login.acme.example/saml', cert: pem('rsa-2028') }, NEW = { signIn: BOX.signIn, cert: pem('rsa-2031') };

async function theAdmin() {
  const o = await anOrg({ limits: { samlNewPerDay: 50 } }), { S, org, a, site, read, act, get, held, meter, ask, sweep, err } = o; let r;
  try {
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), bea = await S.member(ada, 'bea@acme.example'), certAt = () => { const c = [...a.connections.values()][0]; return c && Buffer.from(c.options.signingCert, 'base64').toString().replace(/-----[^-]+-----|\s/g, ''); };

    /* ---- the draft ---- */
    r = await act(ada, 'draft', { provider: 'auth0' }); const d = r.body.next, name = (await held(ada)).ssoNext.connection;
    ok('SAML chosen: the two addresses for the company\'s provider are there at once, and nothing was asked of Auth0', r.status === 200 && d.saml.step === 'details' && d.saml.acs === `https://${HOST}/login/callback?connection=${name}` && d.saml.entity === `urn:auth0:vdex-test:${name}` && d.saved === false && a.asked.length === 0 && (await meter()).rows.length === 0 && !('keep' in d.saml), J(r));
    await act(ada, 'draft', { provider: 'auth0' }); ok('…and stay the same however often it is chosen', (await get(ada)).next.saml.acs === d.saml.acs);
    r = []; for (const k of ['issuer', 'clientId', 'org', 'connection', 'con', 'cfg', 'key', 'secret']) r.push(await act(ada, 'save', { saml: BOX, [k]: 'https://evil.example/' }), await act(ada, 'save', { saml: { ...BOX, [k]: 'https://evil.example/' } }));
    ok('anything that is the server\'s to say is refused when an admin sends it, never dropped, and nobody is asked', r.every(x => err(x, 'bad-request')) && a.asked.length === 0 && !(await held(ada)).samlUsed, J(r.map(x => x.body)));

    /* ---- what cannot be read ---- */
    site.set('/page', '<!doctype html><html><body>Sign in</body></html>'); site.set('/big', () => new Response('<a>' + 'x'.repeat(600 * 1024))); site.set('/moved', () => new Response(null, { status: 302, headers: { Location: 'https://idp.acme.example/two' } })); site.set('/hang', () => new Promise(done => setTimeout(() => done(new Response('late')), 1500)));
    site.set('/two', xml({ certs: ['rsa-2028', 'rsa-2031'] })); site.set('/entity', '<!DOCTYPE x [<!ENTITY a "b">]>' + xml()); await org.set({ limits: { ssoMs: 400 } });
    const U = p => 'https://idp.acme.example' + p, bads = [[{ url: U('/page') }, 'saml-page'], [{ url: U('/big') }, 'saml-large'], [{ url: U('/moved') }, 'unreachable'], [{ url: U('/hang') }, 'unreachable'], [{ url: U('/none') }, 'unreachable'], [{ url: U('/entity') }, 'saml-xml'], [{ url: U('/two'), pick: '00000000' }, 'saml-cert'], [{ url: 'https://10.0.0.1/meta' }, 'saml-url'], [{ url: 'https://idp.acme.internal/meta' }, 'saml-url'], [{ url: 'https://vdex.crowmade.app/meta' }, 'saml-ours'], [{ url: `https://${HOST}/samlp/metadata` }, 'saml-ours'], [{ url: 'http://idp.acme.example/two' }, 'saml-url'], [{ ...BOX, cert: 'x' }, 'saml-cert'], [{ ...BOX, cert: pem('rsa-1024') }, 'saml-weak'], [{ ...BOX, cert: '-----BEGIN PRIVATE KEY-----\nAAAA' }, 'saml-key'], [{ ...BOX, signIn: `https://${HOST}/x` }, 'saml-ours'], [{ url: U('/two'), signIn: BOX.signIn }, 'saml-xml']];
    r = []; for (const [saml, why] of bads) { const x = await act(ada, 'save', { saml }); if (!err(x, 'bad-request', why)) r.push([saml.url || saml.signIn, x.body]); } await org.set({ limits: { ssoMs: null } });
    ok('an address or a certificate that will not do is refused with its reason: a page, too much, sent on elsewhere, no answer, not on the internet, ours', r.length === 0, J(r));
    ok('…nothing is made or kept of it, and no address in numbers or of ours was asked', a.asked.length === 0 && !(await held(ada)).ssoNext.saml && read.every(p => ['/page', '/big', '/moved', '/hang', '/none', '/entity', '/two'].includes(p)) && read.filter(p => p === '/two').length === 1, J(read));
    { const t = await S.team('tim@other.example'); await act(t, 'draft', { provider: 'auth0' }); r = await act(t, 'save', { saml: BOX }); ok('a team with no domain proven cannot save it, and nothing is asked', err(r, 'domain-proof') && a.asked.length === 0, J(r)); }

    /* ---- saved ---- */
    r = await act(ada, 'save', { saml: { url: U('/two') } }); let n = (await held(ada)).ssoNext; const con = a.named(name).con, orgn = a.named(name).org;
    ok('saved from a link: the server read it, took the certificate that lasts longest, and made one connection and one organization', r.status === 200 && r.body.next.saved === true && r.body.next.saml.step === 'made' && certAt() === bare('rsa-2031') && n.org === orgn.id && !!n.meta && a.connections.size === 1 && a.orgs.size === 1 && J((await meter()).rows.map(x => [x.name, x.con, x.org, x.gone])) === J([[name, con.id, orgn.id, null]]), J([r, a.steps()]));
    const s1 = r.body.next.saml; ok('…the admin sees where people sign in, until when its certificate runs, and both to choose from', s1.host === 'login.acme.example' && new Date(s1.ends).getUTCFullYear() === 2031 && s1.over === false && s1.certs.length === 2 && s1.url === U('/two') && s1.keep === r.body.next.at + 14 * DAY && s1.tests === 0, J(s1));
    const told = J2(a.asked.map(x => [x.path, x.body])), secret = v => [n.saml.key, a.idp.secret, a.mgmtSecret, a.mgmtId, con.id].filter(x => J2(v).includes(x));
    ok('Auth0 is told nothing of who the customer is, and no address to read', !told.includes(ada.tid) && !told.includes('ada@') && !/"acme|idp\.acme/.test(told) && !told.includes('enabled_clients') && told.includes('"assign_membership_on_login":true'), told);
    ok('…and the admin\'s answer has no secret, no key of its links and no id at Auth0 in it', secret(r.body).length === 0 && !J2(r.body).includes(bare('rsa-2031')), J(r.body));
    r = await act(ada, 'save', { saml: { url: U('/two'), pick: s1.certs[1].mark } });
    ok('…the other certificate chosen: the same connection has it', r.status === 200 && certAt() === bare('rsa-2028') && a.connections.size === 1 && a.named(name).con === con && r.body.next.saml.mark === s1.certs[1].mark, J(r.body));

    /* ---- Auth0 fails, or is slow ---- */
    const was = (await held(ada)).ssoNext; a.fault('con-set', 503); r = await act(ada, 'save', { saml: NEW }); n = (await held(ada)).ssoNext; const go = await act(ada, 'on', { v: (await get(ada)).next.v || 'x' }); let g = await get(ada);
    ok('Auth0 fails: what was sent is kept, but it is not saved: it cannot be tested or turned on', err(r, 'bad-request', 'saml-down') && !n.meta && n.saml.signIn === BOX.signIn && n.saml.key !== was.saml.key && g.next.saml.step === 'open' && g.next.saved === false && err(go, 'not-found'), J([r, go, g.next]));
    r = await act(ada, 'save', { saml: NEW }); ok('…and Save again carries on', r.status === 200 && r.body.next.saml.step === 'made' && a.connections.size === 1 && a.orgs.size === 1, J(r.body));
    a.fault('con-set', 400); r = await act(ada, 'save', { saml: BOX }); ok('details Auth0 will not take are said as that', err(r, 'bad-request', 'saml-refused'), J(r)); await act(ada, 'save', { saml: BOX });
    { let open; const held1 = new Promise(done => { open = done; }); let asked = null; a.fault('con-app', async () => { asked = true; await held1; return new Response(null, { status: 204 }); });
      const slow = act(ada, 'save', { saml: BOX }); await until(() => asked); const t0 = Date.now(), quick = await ada.post('settings', { admit: 'strict' }), took = Date.now() - t0; let over = false; slow.then(() => { over = true; }); await new Promise(x => setTimeout(x, 20)); const waiting = !over; open(); r = await slow;
      ok('while Auth0 is slow the rest of the team\'s work goes on', waiting && quick.status !== undefined && quick.status < 500 && took < 3000 && r.status === 200, J([waiting, quick, took, r.status])); }
    { let open, asked = false; const gate = new Promise(done => { open = done; }); const was2 = [...a.connections.values()][0]; a.fault('con-set', async () => { asked = true; await gate; was2.options.signingCert = Buffer.from(pem('rsa-2028')).toString('base64'); return new Response('{}', { status: 503 }); }); // (it takes the first, and its answer is lost)
      const one = act(ada, 'save', { saml: BOX }); await until(() => asked); const two = act(ada, 'save', { saml: NEW }); await until(async () => (await held(ada)).ssoNext.saml.cert === bare('rsa-2031')); await new Promise(x => setTimeout(x, 150)); open(); r = [await one, await two]; n = (await held(ada)).ssoNext;
      ok('two saves at once: Auth0 is asked about one after the other, and ends with what the draft says', err(r[0], 'conflict') && r[1].status === 200 && certAt() === bare('rsa-2031') && n.saml.cert === bare('rsa-2031') && !!n.meta && a.connections.size === 1, J(r)); }
    { let done = null; await act(ada, 'discard'); await until(async () => (await meter()).rows.every(x => x.gone)); await sweep(); await act(ada, 'draft', { provider: 'auth0' }); const nm = (await held(ada)).ssoNext.connection;
      a.fault('con-app', async () => { done = await act(ada, 'discard'); return new Response(null, { status: 204 }); }); r = await act(ada, 'save', { saml: BOX }); await until(async () => (await meter()).rows.every(x => x.gone));
      const early = (await meter()).rows; await sweep(); const left = a.connections.size; await org.skew(6 * MIN); await sweep(); await org.skew(0);
      ok('thrown away while it was being made: Save says so, nothing of it comes back, and a few minutes later nothing is left at Auth0', done.status === 200 && err(r, 'conflict') && (await held(ada)).ssoNext === null && early.length === 1 && early[0].name === nm && left === 1 && a.connections.size + a.orgs.size === 0, J([r, early, a.connections.size, a.orgs.size])); }

    { let done = null; await act(ada, 'draft', { provider: 'auth0' }); const nm = (await held(ada)).ssoNext.connection, from = a.asked.length; a.fault('con-make', async () => { done = await act(ada, 'discard'); await until(async () => ((await meter()).rows.find(x => x.name === nm) || {}).gone); return new Response(JSON.stringify({ id: 'con_abc', name: nm, strategy: 'samlp' }), { status: 201 }); });
      r = await act(ada, 'save', { saml: BOX }); const steps = a.asked.slice(from).map(x => x.step); ok('…and nothing more is made for it', done.status === 200 && err(r, 'conflict') && steps.includes('con-make') && !steps.includes('con-app'), J([r, steps])); await org.skew(6 * MIN); await sweep(); await org.skew(0); }

    /* ---- one that is live, and beside it ---- */
    const s = await S.saml(ada, { a, more: { lived: true } }); await S.test('sso', { tid: ada.tid, used: true }); await ask('auth0-take', { tid: ada.tid, name: s.name, max: 9 }); await ask('auth0-ids', { tid: ada.tid, name: s.name, con: s.con.id, org: s.org.id });
    const live = async () => (await held(ada)).sso, auth = () => Buffer.from(s.con.options.signingCert, 'base64').toString().replace(/-----[^-]+-----|\s/g, ''), proven = () => s.put({ saml: { ...s.setup.saml }, fresh: undefined, open: undefined, was: undefined, last: undefined, warned: undefined }), linkBea = () => S.test('sso', { tid: ada.tid, link: bea.ah }), linked = async () => (await get(ada)).links.some(l => l.mid === bea.mid);
    // (put in place anew, as somebody has got in with it)
    const settled = async (o2 = {}) => { a.calm(); s.con.options.signingCert = Buffer.from(pem(o2.cert || 'rsa-2028')).toString('base64'); const L = await import(path.join(ROOT, 'js/org/saml.js')), c = await L.readCert(pem(o2.cert || 'rsa-2028')); s.setup = { ...s.setup, saml: { signIn: BOX.signIn, entity: o2.entity === undefined ? null : o2.entity, bind: 'redirect', cert: c.cert, ends: c.ends, mark: c.mark, certs: [{ mark: c.mark, ends: c.ends }], key: crypto.randomBytes(8).toString('hex'), since: org.now(), ...(o2.url ? { url: o2.url } : {}) } }; await proven(); return live(); };
    let l0 = await settled(), l1; await linkBea(); a.asked.length = 0;
    r = await act(ada, 'renew', { saml: BOX }); ok('the certificate that is in use already: said as the same, nothing changed, nothing asked', r.status === 200 && r.body.same === true && J(await live()) === J(l0) && a.asked.length === 0, J(r.body));
    let seenKey = null; const setOnce = async () => { seenKey = (await live()).saml.key; return new Response('{}', { status: 503 }); };
    a.fault('con-set', setOnce); r = await act(ada, 'renew', { saml: NEW }); l1 = await live(); g = await get(ada);
    ok('another certificate: written here with a new key before Auth0 is asked, so nobody\'s link counts with it whatever Auth0 then has', seenKey && seenKey === l1.saml.key && l1.saml.key !== l0.saml.key && l1.saml.since > l0.saml.since && !(await linked()), J([seenKey, l0.saml.key, l1.saml.key]));
    ok('…no answer from it: said so, and the card shows it is not sure, with the old one to go back to', err(r, 'bad-request', 'saml-down') && l1.open === true && l1.fresh === true && g.live.saml.open === true && g.live.saml.fresh === true && g.live.saml.back.ends === l0.saml.ends && Math.abs(g.live.saml.back.until - org.now() - 7 * DAY) < MIN && !l1.testedAt && !l1.testedBy, J([r, g.live]));
    r = await act(ada, 'renew'); const l2 = await live(); ok('…tried again without sending it again: Auth0 has it, and nothing else has changed', r.status === 200 && !l2.open && l2.fresh === true && auth() === bare('rsa-2031') && l2.saml.key === l1.saml.key && J(l2.was) === J(l1.was) && err(await act(ada, 'renew'), 'bad-request'), J([r.body, l2]));
    await S.test('sso', { tid: ada.tid, link: 'someone' }); const ids = (await held(ada)).ssoIds.length;
    r = await act(ada, 'renew', { saml: { ...NEW, signIn: 'https://login.acme.example/other' } }); const l3 = await live(); ok('another before anybody has got in with that one: the one to go back to is still the one that worked', r.status === 200 && l3.was.saml.cert === bare('rsa-2028') && l3.was.until === l1.was.until && l3.saml.signIn.endsWith('/other') && s.con.options.signInEndpoint.endsWith('/other'), J(l3)); ok('…and a link made with the one between them is gone, but not those from before', ids === 2 && (await held(ada)).ssoIds.length === 1, J([ids, (await held(ada)).ssoIds]));
    a.asked.length = 0; r = await act(ada, 'back'); l1 = await live(); ok('the old one put back: with its own key, so everybody\'s link counts again, and no longer to be tried first', r.status === 200 && l1.saml.key === l0.saml.key && l1.saml.cert === l0.saml.cert && l1.saml.since > l3.saml.since && !l1.fresh && !l1.was && !l1.testedAt && auth() === bare('rsa-2028') && s.con.options.signInEndpoint === BOX.signIn && (await linked()), J([r.body, l1]));
    ok('…once', err(await act(ada, 'back'), 'bad-request', 'saml-back')); await s.put({ was: { saml: l0.saml, until: org.now() - 1000 } }); ok('…and not after its seven days, before the clock has taken it away', err(await act(ada, 'back'), 'bad-request', 'saml-back') && !(await get(ada)).live.saml.back); await s.put({ was: undefined });
    { const opt = a.asked.filter(x => x.step === 'con-set').map(x => Object.keys(x.body.options).length); ok('every change gives Auth0 all the options', opt.length === 1 && opt[0] === 12, J(opt)); }

    l0 = await settled(); await linkBea(); a.fault('con-set', 400); r = await act(ada, 'renew', { saml: NEW }); l1 = await live();
    ok('one that Auth0 will not take: what was in use is in use, tested and linked as it was', err(r, 'bad-request', 'saml-refused') && J({ ...l1, at: 0, by: 0, sig: 0 }) === J({ ...l0, at: 0, by: 0, sig: 0 }) && (await linked()), J([r, l1]));
    await act(ada, 'renew', { saml: NEW }); a.fault('con-set', 503); r = await act(ada, 'back'); l1 = await live();
    ok('putting it back while Auth0 does not answer: the new one stays, and the card is not sure', err(r, 'bad-request', 'saml-down') && l1.saml.cert === bare('rsa-2031') && l1.open === true && !!l1.was && !(await linked()), J([r, l1])); r = await act(ada, 'back'); ok('…and again, once it does', r.status === 200 && (await live()).saml.key === l0.saml.key, J(r));

    /* ---- while Auth0 has not said what it has ---- */
    await settled({ cert: 'rsa-2031' }); await s.put({ open: true, was: { saml: l0.saml, until: org.now() + DAY } }); r = await act(ada, 'renew', { saml: { signIn: BOX.signIn, cert: pem('p256') } }); ok('one that Auth0 never confirmed, with which somebody seems to have got in, does not take the place of the one to go back to: they may have done so with that', r.status === 200 && (await live()).was.saml.cert === bare('rsa-2028'), J((await live()).was));
    await settled({ cert: 'rsa-2031' }); await s.put({ open: true }); await act(ada, 'renew', { saml: { signIn: BOX.signIn, cert: pem('p256') } }); l1 = await live(); r = await act(ada, 'back'); ok('…and with none from before it is kept, but as one still to be tried, also once it is back', l1.was.saml.cert === bare('rsa-2031') && l1.was.fresh === true && r.status === 200 && (await live()).saml.cert === bare('rsa-2031') && (await live()).fresh === true, J([l1.was, r.body]));
    { const usedNow = async () => { l0 = await settled(); await act(ada, 'renew', { saml: NEW }); const n0 = await live(); await s.put({ saml: n0.saml, was: n0.was, testedAt: org.now(), testedBy: ada.did }); };
      await usedNow(); let done = null, during = null; a.fault('con-set', async () => { during = (await live()).open; done = await act(ada, 'off'); s.con.options.signingCert = Buffer.from(pem('rsa-2028')).toString('base64'); return new Response('{}', { status: 200 }); });
      r = await act(ada, 'back'); const nx = (await held(ada)).ssoNext, on3 = await act(ada, 'on', { v: (await get(ada)).next.v || 'x' });
      ok('turned off while the old one is being put back: which one Auth0 has is not known, so it is to be saved and tested again', during === true && done.status === 200 && err(r, 'conflict') && nx.saml.cert === bare('rsa-2031') && !nx.meta && !nx.testedAt && err(on3, 'not-found'), J([during, done, r, nx.testedAt, on3]));
      await usedNow(); await act(ada, 'discard'); a.fault('con-set', 400); r = await act(ada, 'back'); l1 = await live(); ok('…and one that Auth0 will not take back leaves the card as sure as it was', err(r, 'bad-request', 'saml-refused') && !l1.open && l1.saml.cert === bare('rsa-2031') && !!l1.was, J([r, l1])); }

    /* ---- a certificate the company itself published ---- */
    const url = U('/live'), ent = 'https://idp.acme.example/meta'; site.set('/live', xml({ certs: ['rsa-2031'] })); l0 = await settled({ url, entity: ent }); await linkBea(); r = await act(ada, 'renew', { saml: { url } }); l1 = await live();
    ok('another certificate at the very address in use: the company has put it there, so its people keep their links; it is still to be tried', r.status === 200 && l1.saml.key === l0.saml.key && l1.saml.cert === bare('rsa-2031') && l1.saml.since > l0.saml.since && l1.fresh === true && (await linked()), J(l1));
    r = await act(ada, 'back'); ok('…and put back it still has them', r.status === 200 && (await live()).saml.key === l0.saml.key && (await linked()), J(r));
    /* ---- the link read again, and what was sent leaves open ---- */
    site.set('/live', xml({ certs: ['rsa-2031', 'rsa-2028'] })); const L2 = await import(path.join(ROOT, 'js/org/saml.js')), of2 = async n => { const c = await L2.readCert(pem(n)); return { mark: c.mark, ends: c.ends }; }, c31 = await of2('rsa-2031'), c28 = await of2('rsa-2028'), c25 = await of2('rsa-2025'), shorter = async (certs, now_) => { await settled({ url, entity: ent }); await s.put({ saml: { ...s.setup.saml, certs } }); site.set('/live', xml({ certs: now_ })); a.asked.length = 0; l0 = await live(); r = await act(ada, 'renew', { saml: { url } }); l1 = await live(); return r; };
    await shorter([c31, c28], ['rsa-2031', 'rsa-2028']); ok('the link read again with nothing new at it, where the certificate in use is not the one that lasts longest: it stays in use', r.body.same === true && J(l1) === J(l0) && a.asked.length === 0, J([r.body, l1.saml.ends]));
    await shorter([c28, c25], ['rsa-2031', 'rsa-2028']); const newer = l1.saml.mark; await shorter([c31, c28], ['rsa-2031']); ok('…but a new one there is taken, and so is the other when the one in use has gone', newer === c31.mark && l1.saml.mark === c31.mark && l1.fresh === true, J([newer, l1.saml.mark]));
    await shorter([c31, c28], ['rsa-2031', 'rsa-2028']); r = await act(ada, 'renew', { saml: { url, pick: c31.mark } }); ok('…and one that is chosen', r.status === 200 && (await live()).saml.mark === c31.mark, J(r.body));
    { const bind = () => s.con.options.protocolBinding.split(':').at(-1), post = async () => { await settled({ entity: ent }); await s.put({ saml: { ...s.setup.saml, bind: 'post' } }); return live(); };
      l0 = await post(); r = await act(ada, 'renew', { saml: BOX }); const same2 = r.body.same === true && J(await live()) === J(l0); r = await act(ada, 'renew', { saml: NEW }); l1 = await live();
      ok('a certificate by itself, for a provider that is asked by POST: it is still asked so, by the name it had; the same certificate is no change', same2 && r.status === 200 && bind() === 'HTTP-POST' && l1.saml.bind === 'post' && l1.saml.entity === ent && l1.saml.cert === bare('rsa-2031'), J([same2, bind(), l1.saml]));
      await post(); await act(ada, 'renew', { saml: { ...NEW, signIn: 'https://login.acme.example/new' } }); l1 = await live(); const at2 = [l1.saml.bind, l1.saml.entity]; await post(); await act(ada, 'renew', { saml: { ...NEW, bind: 'redirect', entity: 'urn:new' } }); l1 = await live(); ok('…not at another sign-in address, nor against what is said', J([at2, [l1.saml.bind, l1.saml.entity]]) === J([['redirect', null], ['redirect', 'urn:new']]), J([at2, l1.saml])); }

    /* ---- a metadata address that is not the company's ---- */
    { const places = []; for (const at of ['https://files.stranger.example/m', 'https://acme.example.stranger.example/m', 'https://notacme.example/m', 'https://login.acme.example:8443/m']) { await settled({ url: at, entity: ent }); places.push((await get(ada)).live.saml.asks); } await settled({ url: 'https://login.other.example/m', entity: ent }); await s.put({ saml: { ...s.setup.saml, signIn: 'https://login.other.example/sso' } }); places.push((await get(ada)).live.saml.asks); await settled({ url, entity: ent }); places.push((await get(ada)).live.saml.asks);
      ok('the admins are told of a metadata address that is neither where people sign in nor at a proven domain', J(places) === J([true, true, true, undefined, undefined, undefined]), J(places)); }
    const moved = async (o3, at = '/live') => { l0 = await settled({ url, entity: ent }); await linkBea(); site.set(at, xml(o3)); r = await act(ada, 'renew', { saml: { url: U(at) } }); l1 = await live(); return r.status === 200 && l1.saml.key !== l0.saml.key && !(await linked()); };
    const m = [await moved({ certs: ['rsa-2031'], entity: 'https://else.example/' }), await moved({ certs: ['rsa-2031'], signIn: 'https://login.acme.example/two' }), await moved({ certs: ['rsa-2031'] }, '/other')];
    ok('…but not when the same address names another provider or another sign-in page, nor from another address on the same host', J(m) === J([true, true, true]), J(m));
    l0 = await settled({ url, entity: ent }); await linkBea(); site.set('/mine', xml()); r = await act(ada, 'renew', { saml: { url: U('/mine') } }); l1 = await live(); site.set('/mine', xml({ certs: ['rsa-2031'] })); const then = await act(ada, 'renew', { saml: { url: U('/mine') } }), l4 = await live();
    ok('an address that shows the same details is not kept, so what is put there later is a stranger\'s certificate like any other', r.body.same === true && l1.saml.url === url && then.status === 200 && l4.saml.key !== l0.saml.key && !(await linked()), J([r.body.same, l1.saml, l4.saml]));
    site.set('/live', xml({ certs: ['rsa-2028'] })); l0 = await settled({ url, entity: ent }); site.set('/live', xml({ certs: ['rsa-2028', 'rsa-2025'] })); r = await act(ada, 'renew', { saml: { url } }); ok('…and when the address in use shows another beside the one in use, the admin can choose it', r.body.same === true && r.body.live.saml.certs.length === 2 && (await live()).saml.key === l0.saml.key, J(r.body.live));

    /* ---- a reminder that still waits to be sent ---- */
    const waits = async () => { await settled(); await s.put({ saml: { ...s.setup.saml, ends: org.now() + 20 * DAY }, warned: undefined, was: undefined }); org.mailStatus = 500; await org.alarm({ team: ada.tid }); return (await held(ada)).mailq.filter(m => m.kind === 'saml-ends').length; }, left = async () => (await held(ada)).mailq.filter(m => m.kind === 'saml-ends').length;
    r = [await waits(), (await act(ada, 'renew', { saml: NEW })).status, await left(), await waits(), (await act(ada, 'off')).status, await left()]; org.mailStatus = 200;
    ok('…is not sent once the company has given another certificate, or its sign-in is off', J(r) === J([1, 200, 0, 1, 200, 0]), J(r));

    /* ---- off, on, beside ---- */
    l0 = await settled(); r = await act(ada, 'renew', { saml: NEW }); const off = await act(ada, 'off'), on = await act(ada, 'on', { v: off.body.next.v });
    ok('another certificate, off, on: it is to be tested first', r.status === 200 && off.status === 200 && err(on, 'bad-request', 'test'), J([off.body.next, on]));
    const key = (await held(ada)).ssoNext.saml.key; r = await act(ada, 'save', { saml: NEW }); ok('turned off, and saved again as it is: the links go on; with another certificate they do not', r.status === 200 && (await held(ada)).ssoNext.saml.key === key && (await act(ada, 'save', { saml: BOX })).status === 200 && (await held(ada)).ssoNext.saml.key !== key, J(r));
    await settled(); await act(ada, 'discard'); r = await act(ada, 'draft', { provider: 'auth0' }); await act(ada, 'save', { saml: NEW }); const beside = (await held(ada)).ssoNext.connection, both = [s.name, beside].every(x => a.named(x).con); await act(ada, 'off'); await until(async () => ((await meter()).rows.find(x => x.name === beside) || { gone: 1 }).gone); await sweep();
    ok('a second SAML setup beside the live one has a connection of its own, which goes when the live one is turned off and takes its place', both && beside !== s.name && !a.named(beside).con && !!a.named(s.name).con, J([beside, (await meter()).rows]));
    await settled(); await act(ada, 'discard'); r = await act(ada, 'draft', { provider: 'okta' }); ok('SAML\'s details are never put into another provider\'s draft, whatever is live', err(await act(ada, 'save', { saml: NEW }), 'bad-request', 'setup') && err(await act(bea, 'renew', { saml: NEW }), 'forbidden')); await act(ada, 'discard');

    /* ---- without Enterprise ---- */
    site.set('/live', xml({ certs: ['rsa-2031'] })); l0 = await settled({ url, entity: ent }); await act(ada, 'draft', { provider: 'auth0' }); await org.hooks({ ent: false });
    r = [await act(ada, 'save', { saml: BOX }), await act(ada, 'renew', { saml: NEW }), await act(ada, 'renew', { saml: { url: U('/two') } })]; const gone1 = r.every(x => err(x, 'enterprise')); r = await act(ada, 'renew', { saml: { url } }); const back = await act(ada, 'back'); site.set('/live', xml({ certs: ['rsa-2031'], entity: 'https://else.example/' })); const other = await act(ada, 'renew', { saml: { url } });
    ok('Enterprise over: no setup and no certificate from an admin; what the company publishes where it always has is still taken, and the old one can be put back', gone1 && r.status === 200 && back.status === 200 && err(other, 'enterprise'), J([r.body, back.body, other]));
    r = await act(ada, 'clear'); await until(async () => (await meter()).rows.every(x => x.gone)); await sweep(); ok('…and it can be removed, and goes at Auth0 too', r.status === 200 && r.body.live === null && !a.named(s.name).con && !a.named(s.name).org, J(r)); await org.hooks({ ent: true });

    /* ---- the owner's limit, and Auth0 down at a removal ---- */
    await org.set({ vars: { ORG_AUTH0_MAX: '1' } }); const cat = await S.team('cat@cat.example', { domain: 'cat.example' }); await act(ada, 'draft', { provider: 'auth0' }); await act(cat, 'draft', { provider: 'auth0' }); r = [await act(ada, 'save', { saml: BOX }), await act(cat, 'save', { saml: BOX })];
    ok('no place left: said, and what was sent is kept', r[0].status === 200 && err(r[1], 'bad-request', 'saml-full') && (await get(cat)).next.saml.step === 'open' && (await get(cat)).next.saml.host === 'login.acme.example', J(r));
    a.fault('con-drop', 503, 99); r = await act(ada, 'discard'); await until(async () => (await meter()).rows.every(x => x.gone)); await sweep(); const still = [r.body.next, a.connections.size]; a.calm(); await org.skew(2 * MIN); await sweep(); r = await act(cat, 'save', { saml: BOX }); await org.skew(0);
    ok('…removed while Auth0 is down: gone from Vdex at once, from there when it answers, and then the place is another\'s', still[0] === null && still[1] === 1 && r.status === 200 && a.connections.size === 1, J([still, r]));
    await org.set({ vars: { ORG_AUTH0_MAX: '9' }, limits: { samlNewPerDay: null } }); r = []; const dan = await S.team('dan@dan.example', { domain: 'dan.example' }); for (let i = 0; i < 4; i++) { await act(dan, 'draft', { provider: 'auth0' }); r.push(await act(dan, 'save', { saml: BOX })); await act(dan, 'discard'); }
    ok('a team\'s fourth new setup in a day waits for tomorrow', r.slice(0, 3).every(x => x.status === 200) && err(r[3], 'bad-request', 'saml-day'), J(r));
    await act(dan, 'draft', { provider: 'auth0' }); await org.set({ limits: { ssoAskMs: null }, vars: { ORG_AUTH0_CLIENT_SECRET: '' } }); r = [await act(dan, 'save', { saml: BOX }), (await get(dan)).next.saml, await act(dan, 'discard'), await act(dan, 'draft', { provider: 'auth0' })]; await org.set({ vars: a.vars });
    ok('without Vdex\'s settings for Auth0 it is not ready, and says that this is on Vdex\'s side', err(r[0], 'not-ready') && r[1].down === true && r[1].acs === null && r[2].status === 200 && err(r[3], 'not-ready'), J(r));
    await act(dan, 'draft', { provider: 'auth0' }); r = [await act(dan, 'save', { saml: { ...BOX, cert: 'x' } }), await act(dan, 'save', { saml: { url: U('/two') } }), await act(dan, 'save', { saml: { url: U('/two') } })]; ok('one save straight after another waits', err(r[2], 'busy') || err(r[1], 'busy'), J(r));
    const lines = org.logs.map(l => l.message).filter(l => /^org auth0/.test(l)), text = org.logs.map(l => l.message).join('\n'); ok('no secret, token or word of Auth0\'s is in a log line', lines.length > 0 && lines.every(l => /^org auth0 [a-z]+(-[a-z]+)? \d+$/.test(l)) && ![a.idp.secret, a.mgmtSecret, a.mgmtId].some(x => text.includes(x)), J(lines.slice(0, 5)));
  } finally { await org.stop(); }
}

/* ================================================ by the clock ================================================ */
async function theClock() {
  const o = await anOrg({ signin: 'signin.crowmade.app' }), { S, org, a, act, get, held, meter, ask, sweep } = o; let r;
  try {
    const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), eve = await S.team('eve@eve.example', { domain: 'eve.example' }), flo = await S.team('flo@flo.example', { domain: 'flo.example' }), tick = p => org.alarm({ team: p.tid }), names = async () => (await meter()).rows.filter(x => !x.gone).map(x => x.name);
    await act(ada, 'draft', { provider: 'auth0' }); r = await act(ada, 'save', { saml: BOX }); const n = (await held(ada)).ssoNext;
    ok('at an address of Vdex\'s own: saved, its document read there, and the company sends people to that one', r.status === 200 && r.body.next.saml.step === 'made' && r.body.next.saml.acs === `https://signin.crowmade.app/login/callback?connection=${n.connection}` && n.issuer === 'https://signin.crowmade.app/', J(r));
    await act(eve, 'draft', { provider: 'auth0' });
    const s = await S.saml(flo, { a, at: 'login.flo.example' }), end = days => org.now() + days * DAY; await S.test('sso', { tid: flo.tid, used: true }); await ask('auth0-take', { tid: flo.tid, name: s.name, max: 9 }); await ask('auth0-ids', { tid: flo.tid, name: s.name, con: s.con.id, org: s.org.id });
    await S.test('sso', { tid: flo.tid, link: 'someone' }); await s.put({ was: { saml: s.setup.saml, until: end(7) }, saml: { ...s.setup.saml, key: 'a-new-one', ends: end(31) } });

    /* ---- what the Meter did not hear ---- */
    const lost = 'vdex-00112233445566aa'; await ask('auth0-take', { tid: ada.tid, name: lost, max: 9 }); await tick(ada); await until(async () => !(await names()).includes(lost)); ok('what the team no longer has is given up, and what it has is not', J((await names()).sort()) === J([n.connection, s.name].sort()), J(await names()));
    await ask('auth0-take', { tid: ada.tid, name: 'vdex-00112233445566ab', max: 9 }); await tick(ada); const same = (await names()).length; await org.skew(DAY); await tick(ada); ok('…asked once a day, so one that was missed is put right the next', same === 3 && (await names()).length === 2, J([same, await names()]));

    /* ---- the certificate runs out ---- */
    const mails = () => org.mail.filter(m => m.to === flo.email && /certificate runs out/.test(m.subject)), at = async days => { await org.skew(days * DAY); await tick(flo); await tick(flo); await org.flush(); return mails().length; };
    r = [await at(1.5), await at(3), await at(6)]; ok('thirty days before a certificate runs out the primary admin is told, once', J(r) === J([1, 1, 1]) && /^Your company\u2019s sign-in certificate runs out on \d{1,2} [A-Z][a-z]+ \d{4}$/.test(mails()[0].subject) && /New certificate/.test(mails()[0].text), J([r, mails()]));
    const back = (await held(flo)).sso, ids = (await held(flo)).ssoIds.length; r = await at(8); const gone = (await held(flo)).sso; ok('after seven days the certificate from before can be put back no longer', !!back.was && !gone.was && r === 1 && ids === 1 && (await held(flo)).ssoIds.length === 0, J([back.was, gone.was, ids]));

    /* ---- setups that nobody turns on ---- */
    await tick(ada); await tick(eve); const kept = !!(await held(ada)).ssoNext; await org.skew(14.1 * DAY); await tick(ada); await tick(eve); await until(async () => !(await names()).includes(n.connection)); await sweep();
    ok('saved and never turned on: gone after fourteen days, at Auth0 too; one that was never saved is kept, as it costs nothing', kept && (await held(ada)).ssoNext === null && !a.named(n.connection).con && !!(await held(eve)).ssoNext, J([kept, (await held(ada)).ssoNext]));
    r = [await at(23), await at(24.5), await at(30.2), await at(30.5), await at(33)]; ok('…told again seven days before, and one day before, and never after', J(r) === J([1, 2, 3, 3, 3]), J(r));

    /* ---- one that has been on ---- */
    const L = (await held(flo)).sso; ok('one that is live stays however long', !!L && L.connection === s.name && !!a.named(s.name).con);
    r = await org.peek({ team: eve.tid }); ok('…and so does a draft with nothing saved, after thirty days', !!r.ssoNext && r.ssoNext.provider === 'auth0');
    await org.skew(0);
  } finally { await org.stop(); }
}

/* ========================================== the server's own parts ========================================== */
async function theParts() {
  const built = await require(path.join(NM, 'esbuild')).build({ stdin: { contents: "export * from './cloudflare/org/saml.mjs'; export { testing, openSso, linkSet } from './cloudflare/org/secrets.mjs'; export { ssoMail } from './cloudflare/org/mail.mjs'; export { hooks } from './cloudflare/org/index.mjs';", resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
  const M = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')), A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), told = []; let gate = null, status = 200, asked = 0;
  const env = { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64'), METER: { idFromName: () => 'm', get: () => ({ fetch: async (u, i) => { const op = new URL(typeof u === 'string' ? u : u.url).pathname.slice(1), text = typeof u === 'string' ? i.body : await u.text(); if (gate) await gate; told.push([op, JSON.parse(text)]); return new Response(JSON.stringify({ ok: true, gone: 0 }), { status }); } }) } };
  const a = mockAuth0({ host: HOST }), real = globalThis.fetch; Object.assign(env, a.vars); globalThis.fetch = async (u, i) => { asked++; return a.handle(new Request(u, i)); };
  try {
    const name = A.newName(), rec = { provider: 'auth0', issuer: `https://${HOST}/`, clientId: a.idp.clientId, connection: name, cfg: 'c'.repeat(32), meta: {}, at: 1, saml: { signIn: 'https://x.example/', cert: 'c', key: 'k', since: 1, ends: 9e15, mark: 'm' } }, kv = { samlUsed: true, sso: rec }, events = [];
    const T = Object.assign({ env, tid: 't_' + 'a'.repeat(22), state: { waitUntil() {} }, queue: Promise.resolve(), kv: k => (k in kv ? kv[k] : null), put: (k, v) => { kv[k] = v; events.push(k); }, exists: () => true, wake: async () => {}, daily: () => kv.daily || (kv.daily = {}), ssoLive: () => kv.sso, serial(f) { const run = this.queue.then(f); this.queue = run.catch(() => {}); return run; }, ssoSwitched: () => false, ssoTell() {}, face: () => ({}), sql: { exec: () => [] } }, M.samlOps);
    let open; gate = new Promise(done => { open = done; }); const first = T.samlTurn(() => gate), sync = T.samlSync(), late = A.newName(); await new Promise(x => setTimeout(x, 20)); kv.ssoNext = { ...rec, connection: late }; open(); gate = null; await first; await sync;
    ok('a draft made while the Meter is about to be told what the team has is on that list: its addresses are the customer\'s already', J(told.map(x => [x[0], x[1].names])) === J([['auth0-keep', [name, late]]]) && told[0][1].busy === false, J(told));
    status = 500; const heard = await T.samlSync(); status = 200; ok('…and a list that the Meter did not take is told again', heard === false && kv.daily.samlSync === false);
    /* ---- after a sign-in ---- */
    told.length = 0; const sub = `samlp|${name}|jo@acme.example`, hash = crypto.createHash('sha256').update(sub).digest('base64url'); await T.samlSeen(rec, sub); await T.samlSeen(rec, `samlp|${late}|jo`); await T.samlSeen(rec, 'auth0|jo');
    ok('whoever has signed in is to be deleted at Auth0 ten minutes on, said to the Meter sealed; nobody of another connection is', told.length === 1 && told[0][0] === 'auth0-forget' && told[0][1].k === hash && (await M.openSso(env, 'who', told[0][1].who)) === sub && !J2(told).includes('jo@') && Math.abs(told[0][1].at - Date.now() - 10 * MIN) < 5e3 && asked === 0, J(told));
    a.users.set(sub, {}); await T.samlSeen(rec, sub, true); ok('…after an admin\'s test at once, so that the second test finds nobody there; and the Meter knows, should that have failed', a.users.size === 0 && told.length === 2, J([a.users.size, told.length]));
    M.testing.limits.samlForgetMs = 60; a.fault('who-drop', 'hang'); let t0 = Date.now(); await T.samlSeen(rec, sub, true); t0 = Date.now() - t0; ok('…and an Auth0 that does not answer does not hold the admin\'s browser', t0 < 3000, String(t0)); delete M.testing.limits.samlForgetMs;
    /* ---- the last failure ---- */
    events.length = 0; await T.samlLast(rec, 'saml-certificate'); const l1 = kv.sso.last; await T.samlLast(rec, 'saml-certificate'); await T.samlLast(rec, 'token'); await T.samlLast({ ...rec, connection: late }, 'denied');
    ok('how a sign-in failed is a line on the card and no more: of what an admin can put right, of the setup in use, and not written over and over', l1.why === 'saml-certificate' && Math.abs(l1.at - Date.now()) < 5e3 && kv.sso.last === l1 && J(events) === J(['sso']), J([kv.sso.last, events]));
    /* ---- closed for a while ---- */
    const D = 86400e3, t = 1000 * D; kv.sso = null; kv.ssoNext = { ...rec, at: t - 13 * D, testedAt: t - 13.5 * D }; T.ssoDrop = k => { kv[k] = null; }; T.sso_discard = () => { kv.ssoNext = null; }; kv.daily = { samlSync: true };
    await T.samlTick(t + 3 * D, 3 * D); const stays = !!kv.ssoNext; await T.samlTick(t + 4.1 * D); ok('the time the server was closed is given to a setup that waits to be turned on', stays && kv.ssoNext === null);
    kv.ssoNext = { ...rec, at: t, testedAt: t + 5 * D }; await T.samlTick(t + 18 * D); const two = !!kv.ssoNext; await T.samlTick(t + 19.1 * D); ok('…its fourteen days run from the last good test, if that was later; and once it has been on, it is not thrown away', two && kv.ssoNext === null);
    kv.ssoNext = { ...rec, at: t, lived: true }; await T.samlTick(t + 60 * D); ok('…turned off for sixty days it is still there', !!kv.ssoNext); kv.ssoNext = null;
    kv.sso = { ...rec, was: { saml: rec.saml, until: t + D }, saml: { ...rec.saml, ends: t + 500 * D } }; await T.samlTick(t + 2 * D, 2 * D); ok('…and to the days in which the old certificate can be put back', kv.sso.was && kv.sso.was.until === t + 3 * D, J(kv.sso.was));
    /* ---- the live setup changes ---- */
    const said = [], sent = []; T.ssoSwitched = () => true; T.ssoTell = (...x) => said.push(x[0]); T.mailAdmin = async k => sent.push(k); kv.ssoTest = { slot: 'ssoNext' }; await T.samlPut(rec); const other = !!kv.ssoTest; kv.ssoTest = { slot: 'sso' }; await T.samlPut(rec);
    ok('other details in use: a test of those before goes, one of the draft stays; and with company sign-in only on, open pages hear that it may have stopped or begun', other && kv.ssoTest === null && J(said) === J(['policy', 'policy']), J([other, kv.ssoTest, said]));
    const ent0 = M.hooks.isEnterprise; M.hooks.isEnterprise = () => true; kv.admin = 'sealed'; kv.sso = { ...rec, saml: { ...rec.saml, ends: t + 5 * D } }; await T.samlTick(t); const one = sent.length; kv.sso = { ...rec, saml: { ...rec.saml, ends: t - D } }; await T.samlTick(t); ok('several reminders due are one; and none is sent of a certificate that has run out already', one === 1 && sent.length === 1, J([one, sent]));
    const mail = M.ssoMail('saml-ends', { ends: Date.UTC(2028, 2, 3, 12) }); ok('the reminder is fixed words and a date', mail.subject === 'Your company\u2019s sign-in certificate runs out on 3 March 2028' && !/SAML|Auth0/.test(mail.text), J(mail));
    const says = [], tells = async (ent, url) => { M.hooks.isEnterprise = () => ent; T.mailAdmin = async (k, v) => says.push(M.ssoMail(k, v).text); kv.sso = { ...rec, saml: { ...rec.saml, url, ends: t + 5 * D } }; await T.samlTick(t); }; await tells(true); await tells(false, 'https://x.example/m'); await tells(false); M.hooks.isEnterprise = ent0;
    ok('…and names what is there to press: without Enterprise only the link can be read again, and with none saved it says so', /New certificate/.test(says[0]) && /Read the link again/.test(says[1]) && !/New certificate/.test(says[1] + says[2]) && /only with Enterprise/.test(says[2]) && !/Enterprise/.test(says[0] + says[1]), J(says));
  } finally { globalThis.fetch = real; M.testing.limits = {}; }
}

(async () => { for (const part of [modules, theMeter, theTeam, theAdmin, theClock, theParts]) try { await part(); } catch (e) { ok(part.name + ' ran to its end', false, String((e && e.stack) || e)); } })();
