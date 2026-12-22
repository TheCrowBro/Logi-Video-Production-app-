// Vdex for Organisations, SAML's setup on the server (B6, Part D): what is made, changed and removed at Auth0
// (cloudflare/org/auth0.mjs), and the Meter's list of it, its limit and its deleting (samlmeter.mjs). Auth0 is
// tests/org-mock-auth0.cjs. The first part asks the module itself; the second runs the real Meter in workerd; the third a
// team: what an admin's act carries and what is signed of it, off and on again, and what goes with the team.
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, NM = path.join(REPO, 'cloudflare/node_modules');
const { mockAuth0, SCOPES } = require(path.join(REPO, 'tests/org-mock-auth0.cjs')), { visit } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 1200), pem = n => fs.readFileSync(path.join(REPO, 'tests/fixtures/saml/certs', n + '.pem'), 'utf8'), bare = n => pem(n).replace(/-----[^-]+-----|\s/g, '');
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

(async () => { for (const part of [modules, theMeter, theTeam]) try { await part(); } catch (e) { ok(part.name + ' ran to its end', false, String((e && e.stack) || e)); } })();
