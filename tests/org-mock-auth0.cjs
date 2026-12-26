// A stand-in for Auth0, for the organisation specs (B6, Part D): its Management API, with the connections, organizations
// and people it holds, and its sign-in, which passes a person on to their company's SAML provider and back. Nothing here
// touches the network. It is as awkward as Auth0 is said to be; each rule names the page it comes from ([n]), and one
// that no page of Auth0's confirms is marked (unconfirmed): the first run against a real tenant settles those.
//
//   const { mockAuth0 } = require('../org-mock-auth0.cjs');
//   const a = mockAuth0({ host: 'vdex-test.eu.auth0.com', signin: host, now: () => Date.now(), plan: { connections: 30 } });
//   a.vars                 the Worker's settings for it (ORG_AUTH0_…)
//   a.handle(request)      → Response, or undefined for another host. For startOrg({ outbound }), page.route or fetch
//   a.idp                  its OpenID Connect half (org-mock-idp.cjs): keys, hostile answers, hits
//   a.company(host, { cert, acs, entity })   a company whose own provider signs people in at https://<host>/…; → c:
//     c.cert, c.acs, c.entity     what its admin put in there: its certificate (base64), and Vdex's two addresses
//     c.person                    who signs in: { nameId, email }
//     c.closed, c.fresh, c.noEmail, c.noRelay, c.weird    that account is closed; a new Name ID each time; no address sent;
//                                 its answer comes back without what it was asked with; its answer is in no known way wrong
//     c.trips                     how often it was really asked
//   a.connections, .orgs, .users   what it holds (Maps by id); a.named(name) → { con, org }
//   a.asked                every request to the Management API: { step, method, path, body, status, at }
//   a.fault(step, what, times = 1)   the next `times` requests of that step: 'lose' (does the work, and the answer never
//                          comes), 'hang' (nothing, ever), a status, or a function that gives the whole Response. A step is 'token', or as
//                          in ROUTES below
//   a.tokenLife            seconds a management token lasts (a day); a.scopes: what the next one given may do
//   a.forget()             ends Auth0's own session with everyone, as a new browser has none
//   a.newToken()           every management token given so far stops working
//
// [1] api/management/v2/organizations/post-organizations   [2] …/connections/post-connections   [3] authenticate/login/max-age-reauthentication
// [4] api/management/v2/connections/patch-connections-by-id   [5] …/saml-sso-integrations/configure-auth0-saml-service-provider
// [6] pricing   [8] support: troubleshoot-auth0-saml-configurations   [9] …/connections/patch-clients   [10] …/connections/delete-connections-by-id
// [11] …/users/delete-users-by-id   [12] customize/login-pages/custom-error-pages   [13] …/define-organization-behavior   [14] …/organizations/delete-organizations-by-id
const crypto = require('crypto');
const { mockIdp } = require('./org-mock-idp.cjs');
const rnd = n => crypto.randomBytes(n).toString('hex');
const SCOPES = ['read:connections', 'create:connections', 'update:connections', 'update:connections_options', 'delete:connections', 'read:organizations', 'create:organizations', 'delete:organizations', 'create:organization_connections', 'delete:users'];
const CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/';
const OPTIONS = ['signInEndpoint', 'signOutEndpoint', 'signingCert', 'protocolBinding', 'entityId', 'signSAMLRequest', 'signatureAlgorithm', 'digestAlgorithm', 'disableSignout', 'debug', 'idpinitiated', 'user_id_attribute', 'fieldsMap', 'requestTemplate', 'destinationUrl', 'recipientUrl', 'metadataXml', 'metadataUrl', 'deflate', 'set_user_root_attributes', 'domain_aliases', 'icon_url'];

function mockAuth0({ host = 'vdex-test.eu.auth0.com', signin = host, now = () => Date.now(), plan = { connections: 30 }, scopes = SCOPES, callbacks = null } = {}) {
  const tenant = host.split('.')[0], idp = mockIdp({ provider: 'auth0', host: signin, now }), who = new WeakMap(), tokens = new Map(), dying = new Map(), faults = new Map(), companies = new Map();
  let session = new Map(); // Auth0's own, for one browser: by connection, who and when (which is what makes it answer without asking the company)
  const a = {
    host, signin, idp, connections: new Map(), orgs: new Map(), users: new Map(), asked: [], scopes, callbacks, mgmtId: 'mgmt-' + rnd(6), mgmtSecret: 'M~' + rnd(16), tokensGiven: 0, tokenLife: 86400,
    named: name => ({ con: [...a.connections.values()].find(c => c.name === name) || null, org: [...a.orgs.values()].find(o => o.name === name) || null }),
    fault(step, what, times = 1) { faults.set(step, [...(faults.get(step) || []), ...Array(times).fill(what)]); },
    calm() { faults.clear(); }, forget() { session = new Map(); }, newToken() { tokens.clear(); }, steps: () => a.asked.map(x => x.step),
    company(at, { cert = null, acs = null, entity = null } = {}) { const c = { host: at, cert, acs, entity, person: { nameId: 'E' + rnd(3), email: 'jo@acme.example' }, trips: 0 }; companies.set(at, c); return c; },
  };
  a.vars = { ORG_AUTH0_DOMAIN: host, ...(signin === host ? {} : { ORG_AUTH0_SIGNIN: signin }), ORG_AUTH0_CLIENT_ID: idp.clientId, ORG_AUTH0_CLIENT_SECRET: idp.secret, ORG_AUTH0_MGMT_CLIENT_ID: a.mgmtId, ORG_AUTH0_MGMT_CLIENT_SECRET: a.mgmtSecret };
  const json = (body, status = 200, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  // Its error answers say everything it was sent, the caller's secret among it: nothing of them may be kept or logged.
  const bad = (status, errorCode, message, body) => json({ statusCode: status, error: 'Error', errorCode, message: message + ' (sent by ' + a.mgmtId + ' ' + a.mgmtSecret + ': ' + JSON.stringify(body || null) + ')' }, status);
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v), only = (o, keys) => isObj(o) && Object.keys(o).every(k => keys.includes(k));

  /* ------------------------------------------------- the Management API ------------------------------------------------- */
  // A connection's options as Auth0 keeps them: exactly what was sent, and its own choice for the rest [4]. (The choices
  // themselves are from [5], or unconfirmed: what matters here is that they are not Vdex's.)
  const options = o => ({ protocolBinding: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST', signSAMLRequest: false, idpinitiated: { enabled: true }, user_id_attribute: CLAIM + 'upn', fieldsMap: {}, entityId: null, ...o });
  const pemOf = v => { const p = typeof v === 'string' ? Buffer.from(v, 'base64').toString() : ''; try { new crypto.X509Certificate(p); return p.replace(/-----[^-]+-----|\s/g, ''); } catch { return null; } };
  const optionsWrong = o => (!only(o, OPTIONS) ? 'Additional properties not allowed' : !/^https:\/\//.test(o.signInEndpoint || '') ? 'signInEndpoint' : !pemOf(o.signingCert) ? 'signingCert' : o.metadataXml || o.metadataUrl ? 'this stand-in is never given metadata' : null);
  const shown = c => ({ id: c.id, name: c.name, strategy: c.strategy }); // (options are left out without read:connections_options)
  const linkOf = l => (only(l, ['connection_id', 'assign_membership_on_login', 'show_as_button', 'is_signup_enabled']) && a.connections.has(l.connection_id) ? { assign: l.assign_membership_on_login === true, button: l.show_as_button !== false } : null);
  const drop = c => { a.connections.delete(c.id); dying.set(c.name, now() + 30e3); for (const o of a.orgs.values()) o.links.delete(c.id); for (const [id, u] of a.users) if (u.connection === c.name) a.users.delete(id); session.delete(c.id); }; // (its people go with it: unconfirmed)
  // [step, method, path, scopes, what it does]
  const ROUTES = [
    ['con-make', 'POST', /^connections$/, ['create:connections'], (m, b) => {
      if (!only(b, ['name', 'strategy', 'options', 'enabled_clients', 'display_name', 'is_domain_connection', 'show_as_button', 'realms', 'metadata']) || b.strategy !== 'samlp' || !/^[a-zA-Z0-9](-?[a-zA-Z0-9])*$/.test(b.name || '') || b.name.length > 128) return bad(400, 'invalid_body', 'Payload validation error', b);
      const wrong = optionsWrong(b.options); if (wrong) return bad(400, 'invalid_body', wrong, b);
      if (dying.get(b.name) > now()) return bad(409, 'conflict', 'A connection with the same name is being deleted, try again later', b); // [2]
      if (a.named(b.name).con) return bad(409, 'conflict', 'A connection with the same name already exists', b);
      if (a.connections.size >= plan.connections) return bad(403, 'operation_not_supported', 'You have reached the limit of connections for this subscription', b); // (or it is billed: unconfirmed) [6]
      const c = { id: 'con_' + rnd(8), name: b.name, strategy: 'samlp', options: options(b.options), clients: new Set(b.enabled_clients || []) }; a.connections.set(c.id, c); return json({ ...shown(c), enabled_clients: [...c.clients] }, 201);
    }],
    ['con-find', 'GET', /^connections$/, ['read:connections'], (m, b, q) => json([...a.connections.values()].filter(c => (!q.get('strategy') || c.strategy === q.get('strategy')) && (!q.get('name') || c.name === q.get('name'))).map(shown))],
    ['con-read', 'GET', /^connections\/([^/]+)$/, ['read:connections'], m => { const c = a.connections.get(m[1]); return c ? json(shown(c)) : bad(404, 'inexistent_connection', 'The connection does not exist'); }],
    ['con-set', 'PATCH', /^connections\/([^/]+)$/, ['update:connections', 'update:connections_options'], (m, b) => {
      const c = a.connections.get(m[1]); if (!c) return bad(404, 'inexistent_connection', 'The connection does not exist', b);
      if (!only(b, ['options', 'display_name', 'enabled_clients', 'is_domain_connection', 'show_as_button', 'realms', 'metadata'])) return bad(400, 'invalid_body', 'Payload validation error', b);
      const wrong = optionsWrong(b.options); if (wrong) return bad(400, 'invalid_body', wrong, b);
      c.options = options(b.options); return json(shown(c)); // the whole of them, never merged [4]
    }],
    ['con-app', 'PATCH', /^connections\/([^/]+)\/clients$/, ['update:connections'], (m, b) => { // [9]
      const c = a.connections.get(m[1]); if (!c) return bad(404, 'inexistent_connection', 'The connection does not exist', b);
      if (!Array.isArray(b) || !b.length || b.length > 50 || !b.every(x => only(x, ['client_id', 'status']) && typeof x.status === 'boolean' && x.client_id === idp.clientId)) return bad(400, 'invalid_body', 'Payload validation error', b);
      for (const x of b) c.clients[x.status ? 'add' : 'delete'](x.client_id); return json(null, 204);
    }],
    ['con-drop', 'DELETE', /^connections\/([^/]+)$/, ['delete:connections'], m => { const c = a.connections.get(m[1]); if (!c) return bad(404, 'inexistent_connection', 'The connection does not exist'); drop(c); return json({ deleted_at: new Date(now()).toISOString() }, 202); }], // [10]
    ['org-make', 'POST', /^organizations$/, ['create:organizations', 'create:organization_connections'], (m, b) => { // [1]
      if (!only(b, ['name', 'display_name', 'branding', 'metadata', 'enabled_connections', 'token_quota']) || !/^[a-z0-9][a-z0-9_-]{0,49}$/.test(b.name || '')) return bad(400, 'invalid_body', 'Payload validation error', b);
      const links = new Map(); for (const l of b.enabled_connections || []) { const x = linkOf(l); if (!x) return bad(400, 'invalid_body', 'Unknown connection', b); links.set(l.connection_id, x); }
      if (a.named(b.name).org) return bad(409, 'organization_conflict', 'An organization with this name already exists', b);
      const o = { id: 'org_' + rnd(8), name: b.name, display: b.display_name, links, members: new Set() }; a.orgs.set(o.id, o); return json({ id: o.id, name: o.name, display_name: o.display }, 201);
    }],
    ['org-find', 'GET', /^organizations\/name\/([^/]+)$/, ['read:organizations'], m => { const o = a.named(m[1]).org; return o ? json({ id: o.id, name: o.name }) : bad(404, 'inexistent_organization', 'No organization found by that name'); }],
    ['org-read', 'GET', /^organizations\/([^/]+)$/, ['read:organizations'], m => { const o = a.orgs.get(m[1]); return o ? json({ id: o.id, name: o.name }) : bad(404, 'inexistent_organization', 'No organization found by that id'); }],
    ['org-add', 'POST', /^organizations\/([^/]+)\/enabled_connections$/, ['create:organization_connections'], (m, b) => {
      const o = a.orgs.get(m[1]), x = linkOf(b); if (!o) return bad(404, 'inexistent_organization', 'No organization found by that id', b); if (!x) return bad(400, 'invalid_body', 'Payload validation error', b);
      if (o.links.has(b.connection_id)) return bad(409, 'conflict', 'The connection is already enabled', b); o.links.set(b.connection_id, x); return json({ connection_id: b.connection_id }, 201);
    }],
    ['org-drop', 'DELETE', /^organizations\/([^/]+)$/, ['delete:organizations'], m => { if (!a.orgs.delete(m[1])) return bad(404, 'inexistent_organization', 'No organization found by that id'); return json(null, 204); }], // its people stay in the tenant [14]
    ['who-drop', 'DELETE', /^users\/(.+)$/, ['delete:users'], m => { const id = decodeURIComponent(m[1]); if (!a.users.delete(id)) return bad(404, 'inexistent_user', 'The user does not exist'); for (const o of a.orgs.values()) o.members.delete(id); return json(null, 204); }], // [11]
  ];
  // A fault, or the work: `lose` does it and gives no answer.
  async function met(step, request, work) {
    const list = faults.get(step), what = list && list.length ? list.shift() : null;
    if (what === 'hang') { await new Promise(res => { const t = setTimeout(res, 20000); if (request.signal) request.signal.addEventListener('abort', () => { clearTimeout(t); res(); }); }); throw new TypeError('no answer'); }
    if (typeof what === 'function') return what(request);
    if (typeof what === 'number') return what === 429 ? json({ statusCode: 429, message: 'Global limit has been reached ' + a.mgmtSecret }, 429, { 'X-RateLimit-Limit': '2', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000)) }) : bad(what, 'fault', 'as told');
    const out = await work(); if (what === 'lose') throw new TypeError('the answer was lost'); return out;
  }
  async function manage(request, u) {
    const path = u.pathname.slice('/api/v2/'.length), text = await request.text(); let body; try { body = text ? JSON.parse(text) : undefined; } catch { body = '?'; }
    const route = ROUTES.find(([, method, re]) => method === request.method && re.test(path)), step = route ? route[0] : 'none', note = { step, method: request.method, path: path + u.search, body, status: 0, at: Date.now() }; a.asked.push(note);
    const res = await met(step, request, () => {
      const t = tokens.get((/^Bearer (\S+)$/.exec(request.headers.get('authorization') || '') || [])[1]);
      if (!t || t.until <= now()) return bad(401, 'invalid_token', 'Invalid token', body);
      if (!route) return bad(404, 'not_found', 'Not Found', body);
      if (!route[3].every(s => t.scopes.includes(s))) return bad(403, 'insufficient_scope', 'Insufficient scope, expected: ' + route[3].join(','), body);
      if (body === '?') return bad(400, 'invalid_body', 'not JSON');
      return route[4](route[2].exec(path), body, u.searchParams);
    });
    note.status = res.status; return res;
  }
  async function managementToken(request) {
    const b = await request.json().catch(() => ({})), note = { step: 'token', method: 'POST', path: 'oauth/token', body: { ...b, client_secret: b.client_secret === a.mgmtSecret ? '(right)' : '(wrong)' }, status: 0 }; a.asked.push(note);
    const res = await met('token', request, () => {
      if (b.client_id !== a.mgmtId || b.client_secret !== a.mgmtSecret) return json({ error: 'access_denied', error_description: 'Unauthorized ' + b.client_secret }, 401);
      if (b.audience !== `https://${host}/api/v2/`) return json({ error: 'access_denied', error_description: 'Service not found: ' + b.audience }, 403); // the tenant's own name, never the sign-in address
      const token = rnd(24); a.tokensGiven++; tokens.set(token, { scopes: a.scopes, until: now() + a.tokenLife * 1000 }); return json({ access_token: token, token_type: 'Bearer', expires_in: a.tokenLife, scope: a.scopes.join(' ') });
    });
    note.status = res.status; return res;
  }

  /* --------------------------------------------------- the sign-in --------------------------------------------------- */
  // What is wrong before anyone's identity is known is Auth0's own error page [12]; after that, an error back to the app.
  const page = why => new Response('<h1>Oops!, something went wrong</h1><p>' + why + '</p>', { status: 400, headers: { 'Content-Type': 'text/html' } });
  async function authorize(request, u) {
    const q = Object.fromEntries(u.searchParams), org = a.orgs.get(q.organization), c = a.named(q.connection).con;
    if (q.client_id !== idp.clientId) return page('Unknown client');
    if (a.callbacks && !a.callbacks.includes(q.redirect_uri)) return page('Callback URL mismatch');
    if (!q.organization) return page('parameter organization is required for this client'); // [13]
    if (!org) return page('parameter organization is invalid');
    if (!c || !org.links.has(c.id) || !c.clients.has(idp.clientId)) return page('the connection is not enabled for this organization'); // (unconfirmed: which page)
    const back = (error, words) => { const to = new URL(q.redirect_uri); for (const [k, v] of Object.entries({ error, error_description: words, state: q.state })) to.searchParams.set(k, v); return new Response(null, { status: 302, headers: { Location: to.href } }); };
    let s = session.get(c.id);
    // Its own session answers without the company being asked, unless it is older than max_age allows [3]. (That
    // max_age=0 sends the person on to the company over SAML: unconfirmed.)
    if (!s || (q.max_age !== undefined && now() - s.at >= Number(q.max_age) * 1000)) {
      const o = c.options, firm = companies.get(new URL(o.signInEndpoint).host); if (!firm) return page('the company\'s own page did not open');
      firm.trips++;
      if (firm.acs !== `https://${signin}/login/callback?connection=${c.name}`) return page('the company sent the answer somewhere else');
      if (firm.closed) return page('the company\'s own page: this account is closed'); // (it never comes back)
      if (firm.noRelay) return back('invalid_request', 'IdP-Initiated login is not enabled for connection "' + c.name + '"'); // [8]
      if (firm.entity !== (o.entityId || `urn:auth0:${tenant}:${c.name}`)) return back('invalid_request', 'Audience is invalid. Configured: ' + o.entityId); // [8]
      if (firm.cert !== pemOf(o.signingCert)) return back('invalid_request', 'The signing certificate thumbprint does not match'); // (these words: unconfirmed)
      if (firm.weird) return back('invalid_request', '<img src=x>' + 'x'.repeat(10e3));
      // Which attribute is a person's id: as set, else upn, then name [5]; this company sends neither, but its address.
      const nameId = firm.fresh ? '_' + rnd(8) : firm.person.nameId, id = o.user_id_attribute === CLAIM + 'nameidentifier' ? nameId : firm.person.email, mail = [].concat((o.fieldsMap || {}).email || []).some(n => ['email', CLAIM + 'emailaddress'].includes(n)) && !firm.noEmail ? firm.person.email : undefined;
      s = { sub: 'samlp|' + c.name + '|' + id, email: mail, at: now() }; session.set(c.id, s); // (that form of `sub`: unconfirmed)
    }
    a.users.set(s.sub, { connection: c.name, email: s.email }); // noted at every sign-in
    if (!org.members.has(s.sub)) { if (!org.links.get(c.id).assign) return back('access_denied', 'user ' + s.sub + ' is not part of the ' + org.id + ' organization'); org.members.add(s.sub); } // [1]
    // The code itself is the OpenID Connect half's; whose it is, is remembered beside it.
    idp.person = { sub: s.sub, email: s.email, authTime: s.at, claims: {} }; idp.last = null;
    const url = new URL(u); url.searchParams.delete('max_age'); const res = await idp.handle(new Request(url));
    if (idp.last) who.set(idp.last, { sub: s.sub, email: s.email, org: org.id, at: s.at });
    return res;
  }
  // The person and organization of that very sign-in, whoever has signed in since.
  const claims = idp.claims;
  idp.claims = q => { const w = who.get(q); if (w) { idp.person = { sub: w.sub, email: w.email, authTime: w.at, claims: {} }; idp.org = w.org; } return claims(q); };
  a.handle = async request => {
    const u = new URL(request.url); if (u.host !== host && u.host !== signin) return undefined;
    if (u.host === host && u.pathname === '/oauth/token' && /json/.test(request.headers.get('content-type') || '')) return managementToken(request);
    if (u.pathname.startsWith('/api/v2/')) return u.host === host ? manage(request, u) : new Response('not found', { status: 404 });
    if (u.host !== signin) return new Response('not found', { status: 404 });
    return u.pathname === '/authorize' ? authorize(request, u) : idp.handle(request);
  };
  return a;
}
module.exports = { mockAuth0, SCOPES };
