// Company sign-in for the organisation specs (B6: 432, 434), without a browser: devices that start, go to a stand-in
// provider (org-mock-idp.cjs) and come back, through the real routes of the Worker in workerd.
//
//   const { ssoOrg } = require('../org-sso-flow.cjs');
//   const S = await ssoOrg({ limits });        S.org: org-harness.cjs's; its clock is the providers' too
//   const S = await ssoOn(org)                 the same, on an org startOrg() made already (org-harness.cjs ssoTeam)
//   ada = await S.team('ada@acme.example', { domain: 'acme.example' })   a team on Enterprise, each device let in by an admin, its domain proven
//   idp = await S.turnOn(ada, 'okta')          its company sign-in, live (put in place by the test seam). { idp }: one made before
//   s = await S.saml(ada, { host, name, cert, signin, person, more })   its company sign-in, live, over SAML: a stand-in Auth0 (org-mock-auth0.cjs)
//                                              that has its connection and organization, a company behind it, and the setup put in
//                                              place by the test seam. s.a, s.firm (the company), s.con, s.org, s.name, s.setup;
//                                              s.put({ saml, … }) puts it in place again, changed;
//                                              await s.cert(name, { key }) gives the company and the setup another certificate; { a }: one stand-in for several teams
//   bea = await S.member(ada, 'bea@acme.example')                        somebody in the team, let in by hand
//   S.start(p, { again, email, back, … })      → the answer of /org/sso/start (at, terms, proof, device: put over the body's)
//   S.back(p, url)                             opens it as a browser would, up to Vdex → { status, h?, why?, test?, n? (the desktop's and the iPhone's), to (Location), page, sent (the callback's address) }
//   S.finish(p, h, { send, code, at, proof })  → the answer of /org/sso/finish; p keeps the token
//   S.trip(p, o)                               start, back and finish; with S.link(p, o) also the first link's code → the last answer (h in p.h)
//   S.code(email, after)                       the newest first-link code sent there, or null
//   S.dns                                      the team domains' records: a Map; S.prove(admin, domain), S.unprove(admin, domain)
//   S.row(p), S.links(p)                       the team's hand-backs and links, as peek gives them
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const { startOrg } = require('./org-harness.cjs');
const { mockIdp, visit } = require('./org-mock-idp.cjs'), { mockAuth0 } = require('./org-mock-auth0.cjs');
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '..');
const ROOMY = { authStartMs: 0, ssoStartMs: 0, domainCheckMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, refusedPerSignInDay: 5000, trialPeekMs: 0, policyCacheMs: 0, codesUnpaidShare: 1 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const J = v => String(JSON.stringify(v)).slice(0, 900), sleep = ms => new Promise(r => setTimeout(r, ms));

async function ssoOrg({ limits = {}, vars = {} } = {}) {
  return ssoOn(await startOrg({ root: ROOT, vars: { ...VARS, ...vars }, limits: { ...ROOMY, ...limits } }));
}
async function ssoOn(org) {
  await org.hooks({ ent: true });
  const O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), { proto } = org.K, { idps, dns } = org;
  const S = { org, O, dns, idps };
  S.test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body });
  S.person = async (email, o) => { const p = await org.person(email, o); p.reads = proto.ADMINS_READS; return p; };
  const domains = async (p, what, domain) => { const at = org.now(); return p.api('POST', '/t/' + p.tid + '/domains', { do: what, domain, at, sig: await p.dev.sign('policy', { t: p.tid, domains: { do: what, domain }, at }) }); };
  S.prove = async (p, domain) => {
    let r = await domains(p, 'add', domain); if (r.status !== 200) throw new Error('no domain ' + J(r.body));
    dns.set('_vdex-challenge.' + domain, r.body.domains[domain].record.text); r = await p.api('POST', '/t/' + p.tid + '/domains', { do: 'check', domain });
    if (r.status !== 200 || !r.body.domains[domain].stands) throw new Error('not proven ' + J(r.body));
  };
  S.unprove = (p, domain) => domains(p, 'remove', domain);
  S.team = async (email, { domain = null } = {}) => {
    const p = await S.person(email); await p.signIn('start'); let r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    await p.signIn('join'); r = await p.post('settings', { admit: 'strict' }); if (r.status !== 200) throw new Error('not strict ' + J(r.body));
    if (domain) await S.prove(p, domain);
    return p;
  };
  S.member = async (admin, email, pages = ['bookings']) => {
    const p = await S.person(email), inv = await admin.invite(email, pages); await p.signIn('join'); await p.join(admin.tid, inv.mid);
    await admin.sync(); const r = await admin.admit(p.req, 'admin'); if (r.status !== 200) throw new Error('not let in ' + J(r.body)); await p.joined(); await p.sync(); return p;
  };
  S.idp = (provider, o = {}) => { const idp = mockIdp({ provider, now: () => org.now(), ...o }); idps.push(idp); return idp; };
  S.turnOn = async (p, provider, { idp = S.idp(provider), secret = idp.secret, meta, ...more } = {}) => {
    const setup = { ...(await O.cleanSetup(idp.setup, { isProvenDomain: () => true })), ...more };
    meta = meta || (await O.discover(setup, { fetcher: (url, init) => idp.handle(new Request(url, init)) }));
    if (idp.provider === 'google') await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: idp.clientId, ORG_GOOGLE_CLIENT_SECRET: idp.secret } });
    const r = await S.test('sso', { tid: p.tid, setup, meta, ...(idp.provider === 'google' ? {} : { secret }) }); if (r.status !== 200) throw new Error('not on ' + J(r.body));
    idp.cfg = r.body.cfg; idp.rid = r.body.rid; return idp;
  };
  S.saml = async (p, { a = null, host = 'vdex-test.eu.auth0.com', signin = host, name, cert = 'rsa-2028', at = 'login.acme.example', person = {}, more = {} } = {}) => {
    const A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), L = await import(path.join(ROOT, 'js/org/saml.js')), rnd = n => crypto.randomBytes(n).toString('hex');
    if (!a) { a = mockAuth0({ host, signin, now: () => org.now() }); idps.push(a); await org.set({ vars: a.vars }); }
    const cfg = { tenant: a.host.split('.')[0], signin: a.signin }, pem = n => fs.readFileSync(path.join(__dirname, 'fixtures/saml/certs', n + '.pem'), 'utf8'), read = async n => L.readCert(pem(n), { at: org.now() }); name = name || A.newName();
    const details = async (n, o = {}) => { const { cert: c, ends, mark } = await read(n); return { signIn: `https://${at}/saml`, entity: null, bind: 'redirect', cert: c, ends, mark, certs: [{ mark, ends }], key: rnd(8), since: org.now(), ...o }; }, saml = await details(cert);
    const con = { id: 'con_' + rnd(8), name, strategy: 'samlp', options: A.optionsFrom(cfg, name, saml), clients: new Set([a.idp.clientId]) }, orgn = { id: 'org_' + rnd(8), name, links: new Map([[con.id, { assign: true, button: false }]]), members: new Set() };
    a.connections.set(con.id, con); a.orgs.set(orgn.id, orgn);
    const firm = a.company(at, { cert: saml.cert, ...A.shownFor(cfg, name) }); Object.assign(firm.person, person);
    const s = { a, con, org: orgn, name, firm, details, setup: { provider: 'auth0', issuer: a.idp.issuer, clientId: a.idp.clientId, org: orgn.id, connection: name, saml, lived: true, ...more } };
    s.meta = await O.discover(s.setup, { ours: a.signin, fetcher: (url, init) => a.handle(new Request(url, init)) });
    s.put = async (change = {}) => { s.setup = { ...s.setup, ...change }; const r = await S.test('sso', { tid: p.tid, setup: s.setup, meta: s.meta }); if (r.status !== 200) throw new Error('not on ' + J(r.body)); s.setup.cfg = r.body.cfg; return s; };
    s.cert = async (n, o = {}, change = {}) => { const d = await details(n, o); con.options = A.optionsFrom(cfg, name, d); firm.cert = d.cert; return s.put({ ...change, saml: d }); };
    return s.put();
  };
  S.body = async (p, { again, email = p.email, back = 'web', at = org.now(), ...over } = {}) => {
    const kind = p.kind, proof = await p.dev.sign('sso', { email, did: p.did, at, back, kind, again: again || '' });
    return { email, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind }, back, terms: proto.ORG_TERMS_VERSION, ...(again === undefined ? {} : { again }), at, proof, ...over };
  };
  S.start = async (p, o) => org.fetch('/org/sso/start', { method: 'POST', ip: p.ip, body: await S.body(p, o) });
  S.callback = async (p, where) => {
    const r = await org.fetch(where, { ip: p.ip, raw: true }), to = r.headers.get('location'), page = r.body.toString(), m = /(?:#team=sso\.|^http:\/\/127\.0\.0\.1:\d+\/\?sso=|^vdex:\/\/signin\?sso=)(?:(t)|x\.([a-z-]+)|(v1\.[^&]+))(?:&n=([A-Za-z0-9_-]{22}))?$/.exec(to || ''), n = m && m[4] ? { n: m[4] } : {};
    return { status: r.status, headers: r.headers, to, page, sent: where, ...n, ...(m && m[1] ? { test: true } : m && m[2] ? { why: m[2] } : m ? { h: m[3] } : {}) };
  };
  S.visit = async url => { const v = await visit(url, idps); if (v.refused) throw new Error('the provider refused ' + J(v)); const u = new URL(v.at); return u.pathname + u.search; };
  S.back = async (p, url) => S.callback(p, await S.visit(url));
  S.finish = async (p, h, { send, code, at = org.now(), proof, headers, ip = p.ip } = {}) => {
    const r = await org.fetch('/org/sso/finish', { method: 'POST', ip, headers, body: { h, did: p.did, at, proof: proof || (await p.dev.sign('ssoFinish', { h, did: p.did, at })), ...(send ? { send: true } : {}), ...(code === undefined ? {} : { code }) } });
    if (r.status === 200 && r.body.token) { p.token = r.body.token; p.ah = r.body.ah; }
    return r;
  };
  S.arrive = async (p, o) => { const s = await S.start(p, o); if (!s.body.url) throw new Error('not started ' + J(s.body)); const b = await S.back(p, s.body.url); p.h = b.h; return b; };
  S.trip = async (p, o) => { const b = await S.arrive(p, o); return b.h ? S.finish(p, b.h, o && o.finish) : { status: 0, body: { why: b.why, page: b.page } }; };
  S.code = async (email, after = 0, wait = 3000) => { const until = Date.now() + wait; for (;;) { const m = org.mail.filter(x => x.to === email && x.at >= after && /^Your Vdex code: \d{6}$/.test(x.subject)).pop(); if (m) return m.subject.slice(-6); if (Date.now() > until) return null; await sleep(30); } };
  S.link = async (p, o = {}) => { const r = await S.trip(p, o); if (!r.body.link) return r; const after = Date.now(), s = await S.finish(p, p.h, { send: true }); if (s.status !== 200) return s; return S.finish(p, p.h, { code: await S.code(r.body.email, after) }); };
  S.row = async p => (await org.peek({ team: p.tid })).ssoback;
  S.links = async p => (await org.peek({ team: p.tid })).ssoIds;
  S.payload = async token => (await S.test('token', { token })).body.payload;
  return S;
}
module.exports = { ssoOrg, ssoOn, ROOMY, VARS };
