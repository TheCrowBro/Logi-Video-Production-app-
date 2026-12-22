// A stand-in for a company's identity provider (OpenID Connect), for the organisation specs: nothing here touches the
// network. It answers discovery, keys, authorize, token and userinfo as Okta, Entra, Google, Auth0 or any other provider does,
// and can be told to misbehave. Plug it into the Worker with startOrg({ outbound: idp.handle }), hand idp.handle to a
// browser's page.route, or call it directly (specs of cloudflare/org/oidc.mjs).
//
//   const { mockIdp, visit } = require('../org-mock-idp.cjs');
//   const idp = mockIdp({ provider: 'okta', redirects: null, now: () => Date.now() });
//   idp.issuer, .clientId, .secret, .tenant (entra), .hd (google), .org (auth0)
//   idp.person           who is signed in at the company: { sub, email, authTime (ms), claims: { … } }. Change it at will
//   idp.setup            what an admin would type for it (cleanSetup's input; the secret is idp.secret)
//   idp.handle(request)  → Response, or undefined for another host
//   idp.rotate({ keep }) new signing keys; the old ones stay published with keep: true. idp.old: the ones before
//   idp.thin             leaves email_verified out of the id_token, to be asked for at userinfo: Okta's way whenever an access
//                        token is given too, and so its default; settable for any other provider
//   idp.hits             { discovery, jwks, authorize, token, userinfo }: how often each was asked; idp.asked: the token requests
//   idp.redirects        the registered redirect addresses (a list), or null for any: authorize refuses another
//   idp.hostile          what it does wrong, all empty at first:
//     claims: { … }      put over the id_token's claims (undefined takes one out)
//     alg, kid, key      sign with 'none' | 'HS256' | 'PS256' | 'ES256' | …; name that kid (null: none); use those keys (idp.old, a mockKeys())
//     header: { … }      put over the token's header
//     userinfo: { … }    put over the userinfo answer; noAccess: the token answer has no access token
//     discovery: { … }   put over the discovery document; jwksHeaders: { … } the keys' HTTP headers
//     iss                the `iss` beside the code: a string, or null for none (Google sends one; the others not)
//     noAuthTime         leaves auth_time out; ignoresMaxAge: never signs the person in again (Google
//                        never does); noPkce: takes any verifier
//     error              authorize answers that error; status: { token: 500 … } the answer of that endpoint
//     relay: { to, url } authorize sends the person on to another provider, as the mix-up attack does: `to` a mock,
//                        `url(params)` the address to open there
// visit(url, idps) → { path, state, code, iss, error, refused, at }: opens an authorize address as a browser would, through
//   any relays, to the redirect address it ends at (`path`: its last part); refused: a provider's own error page.
const crypto = require('crypto');
const b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const rnd = n => crypto.randomBytes(n).toString('hex');
const guid = () => crypto.randomUUID();

// A provider's signing keys: one RSA (RS256, PS256) and one P-256 (ES256).
function mockKeys({ bits = 2048 } = {}) {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: bits }), ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), kid = rnd(6);
  return { rsa, ec, kid, jwks: [{ ...rsa.publicKey.export({ format: 'jwk' }), use: 'sig', kid: 'r' + kid }, { ...ec.publicKey.export({ format: 'jwk' }), use: 'sig', alg: 'ES256', kid: 'e' + kid }] };
}
function sign(keys, alg, data, secret) {
  if (alg === 'none') return '';
  if (alg === 'HS256') return crypto.createHmac('sha256', secret).update(data).digest('base64url');
  if (alg === 'ES256') return crypto.sign('sha256', Buffer.from(data), { key: keys.ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  if (alg === 'PS256') return crypto.sign('sha256', Buffer.from(data), { key: keys.rsa.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }).toString('base64url');
  return crypto.sign(alg === 'RS512' ? 'sha512' : 'sha256', Buffer.from(data), keys.rsa.privateKey).toString('base64url');
}

function mockIdp({ provider = 'oidc', host = provider + '-' + rnd(3) + '.idp.example', domain = 'acme.example', redirects = null, now = () => Date.now(), auth = provider === 'okta' || provider === 'oidc' ? 'basic' : 'post' } = {}) {
  const tenant = guid(), base = provider === 'google' ? 'https://accounts.google.com' : provider === 'entra' ? 'https://login.microsoftonline.com' : 'https://' + host;
  const issuer = provider === 'entra' ? base + '/' + tenant + '/v2.0' : provider === 'auth0' ? base + '/' : base;
  const at = {
    okta: { authorize: base + '/oauth2/v1/authorize', token: base + '/oauth2/v1/token', jwks: base + '/oauth2/v1/keys', userinfo: base + '/oauth2/v1/userinfo' },
    entra: { authorize: base + '/' + tenant + '/oauth2/v2.0/authorize', token: base + '/' + tenant + '/oauth2/v2.0/token', jwks: base + '/' + tenant + '/discovery/v2.0/keys', userinfo: 'https://graph.microsoft.com/oidc/userinfo' },
    google: { authorize: base + '/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', jwks: 'https://www.googleapis.com/oauth2/v3/certs', userinfo: 'https://openidconnect.googleapis.com/v1/userinfo' },
    auth0: { authorize: base + '/authorize', token: base + '/oauth/token', jwks: base + '/.well-known/jwks.json', userinfo: base + '/userinfo' },
    oidc: { authorize: base + '/authorize', token: base + '/token', jwks: base + '/jwks', userinfo: base + '/userinfo' },
  }[provider];
  const idp = {
    provider, issuer, at, tenant, hd: domain, org: 'org_' + rnd(8), clientId: provider === 'entra' ? guid() : 'client-' + rnd(6), secret: 'S~' + rnd(8) + '.+/=%&', redirects, keys: mockKeys(), old: null, codes: new Map(), access: new Map(), thin: provider === 'okta',
    person: { sub: (provider === 'auth0' ? 'samlp|acme|' : '') + rnd(8), email: 'jo@' + domain, authTime: now() - 60e3, claims: {} },
    hostile: {}, hits: { discovery: 0, jwks: 0, authorize: 0, token: 0, userinfo: 0 }, asked: [],
    rotate({ keep = false } = {}) { idp.old = idp.keys; idp.keys = mockKeys(); idp.also = keep ? idp.old.jwks : []; },
  };
  idp.also = [];
  idp.setup = { provider, clientId: idp.clientId, ...(provider === 'entra' ? { tenant } : provider === 'google' ? { hd: domain } : { issuer }), ...(provider === 'auth0' ? { org: idp.org, connection: 'acme' } : {}) };
  // What each provider says in its discovery document (Entra says nothing of PKCE).
  idp.document = () => ({
    issuer, authorization_endpoint: at.authorize, token_endpoint: at.token, jwks_uri: at.jwks, userinfo_endpoint: at.userinfo, response_types_supported: ['code', 'id_token'], subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: provider === 'auth0' ? ['HS256', 'RS256', 'PS256'] : provider === 'oidc' ? ['ES256', 'RS256'] : ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    ...(provider === 'entra' ? {} : { code_challenge_methods_supported: ['S256', 'plain'] }), ...(provider === 'google' ? { authorization_response_iss_parameter_supported: true } : {}), ...idp.hostile.discovery,
  });
  // The claims each provider puts in an id_token for this person.
  idp.claims = (q = {}) => {
    const p = idp.person, sec = Math.floor(now() / 1000), H = idp.hostile;
    const c = { iss: issuer, aud: idp.clientId, sub: p.sub, iat: sec, exp: sec + 3600, nonce: q.nonce, email: p.email, name: 'Jo', ...(H.noAuthTime ? {} : { auth_time: Math.floor(p.authTime / 1000) }),
      ...((provider === 'okta' || provider === 'oidc') && !idp.thin ? { email_verified: true } : {}), ...(provider === 'okta' ? { preferred_username: p.email, amr: ['pwd', 'mfa'] } : {}),
      ...(provider === 'entra' ? { tid: tenant, oid: guid(), nbf: sec, ver: '2.0', preferred_username: p.email, xms_edov: true } : {}),
      ...(provider === 'google' ? { hd: idp.hd, azp: idp.clientId, email_verified: true } : {}), ...(provider === 'auth0' ? { org_id: idp.org, email_verified: false } : {}), ...p.claims, ...H.claims };
    for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
    return c;
  };
  // …and what its userinfo answers whoever brings the access token of that person's sign-in.
  idp.info = person => ({ sub: person.sub, name: 'Jo', email: person.email, email_verified: true, ...idp.hostile.userinfo });
  idp.token = claims => {
    const H = idp.hostile, keys = H.key || idp.keys, alg = H.alg || (provider === 'oidc' ? 'ES256' : 'RS256'), kid = H.kid === undefined ? (alg === 'ES256' ? 'e' : 'r') + keys.kid : H.kid;
    const data = b64({ typ: 'JWT', alg, ...(kid === null ? {} : { kid }), ...H.header }) + '.' + b64(claims);
    return data + '.' + sign(keys, alg, data, H.hmac || idp.secret);
  };
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const go = (to, q) => { const u = new URL(to); for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) u.searchParams.set(k, v); return new Response(null, { status: 302, headers: { Location: u.href } }); };
  function authorize(q) {
    const H = idp.hostile, p = idp.person;
    if (H.relay) return new Response(null, { status: 302, headers: { Location: H.relay.url(q) } });
    if (q.client_id !== idp.clientId || (idp.redirects && !idp.redirects.includes(q.redirect_uri))) return new Response('This app is not set up here', { status: 400 });
    const iss = H.iss === undefined ? (provider === 'google' ? issuer : null) : H.iss, back = r => go(q.redirect_uri, { ...r, state: q.state, iss });
    if (H.error) return back({ error: H.error, error_description: '<b>words of its own</b>' });
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge || '') || !String(q.scope).split(' ').includes('openid')) return back({ error: 'invalid_request' });
    const stale = q.max_age !== undefined && now() - p.authTime > Number(q.max_age) * 1000;
    if ((stale || q.prompt === 'login') && !H.ignoresMaxAge && provider !== 'google') { if (q.prompt === 'none') return back({ error: 'login_required' }); p.authTime = now(); }
    const code = rnd(20); idp.codes.set(code, q); idp.last = q;
    return back({ code });
  }
  async function token(request) {
    const f = Object.fromEntries(new URLSearchParams(await request.text())), h = request.headers.get('authorization') || '', q = idp.codes.get(f.code); let id = f.client_id, secret = f.client_secret;
    const un = v => decodeURIComponent(v.replace(/\+/g, ' '));
    if (h.startsWith('Basic ')) { const [a, b] = Buffer.from(h.slice(6), 'base64').toString().split(':'); id = un(a); secret = un(b); }
    idp.asked.push({ method: request.method, form: f, by: h ? 'basic' : 'post' });
    if (id !== idp.clientId || secret !== idp.secret || (h ? 'basic' : 'post') !== auth) return json({ error: 'invalid_client' }, 401);
    idp.codes.delete(f.code); // a code works once, whatever comes of it
    if (request.method !== 'POST' || f.grant_type !== 'authorization_code' || !q || f.redirect_uri !== q.redirect_uri || (!idp.hostile.noPkce && crypto.createHash('sha256').update(f.code_verifier || '').digest('base64url') !== q.code_challenge)) return json({ error: 'invalid_grant' }, 400);
    const access = rnd(16); idp.access.set(access, { ...idp.person });
    return json({ ...(idp.hostile.noAccess ? {} : { access_token: access }), token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile', id_token: idp.token(idp.claims(q)) });
  }
  idp.handle = async request => {
    const u = new URL(request.url), where = u.origin + u.pathname, st = idp.hostile.status || {};
    const what = where === issuer.replace(/\/$/, '') + '/.well-known/openid-configuration' ? 'discovery' : where === at.jwks ? 'jwks' : where === at.token ? 'token' : where === at.authorize ? 'authorize' : where === at.userinfo ? 'userinfo' : null;
    if (!what) return u.origin === base && provider !== 'entra' && provider !== 'google' ? new Response('not found', { status: 404 }) : undefined;
    idp.hits[what]++;
    if (st[what]) return new Response('no', { status: st[what], headers: st[what] >= 300 && st[what] < 400 ? { Location: 'https://elsewhere.example/' } : {} });
    if (what === 'discovery') return json(idp.document());
    if (what === 'jwks') return json({ keys: [...(idp.hostile.jwks || idp.keys.jwks), ...idp.also] }, 200, idp.hostile.jwksHeaders || { 'Cache-Control': 'public, max-age=86400' });
    if (what === 'userinfo') { const by = idp.access.get((/^Bearer (\S+)$/.exec(request.headers.get('authorization') || '') || [])[1]); return by && request.method === 'GET' ? json(idp.info(by)) : json({ error: 'invalid_token' }, 401); }
    return what === 'token' ? token(request) : authorize(Object.fromEntries(u.searchParams));
  };
  return idp;
}

async function visit(url, idps) {
  for (let hops = 0; hops < 10; hops++) {
    let res; for (const idp of idps) if ((res = await idp.handle(new Request(url)))) break;
    if (!res || res.status !== 302) return { refused: true, at: url, status: res && res.status };
    url = res.headers.get('location'); const u = new URL(url);
    if (u.pathname.startsWith('/org/sso/callback/')) { const g = k => (u.searchParams.has(k) ? u.searchParams.get(k) : undefined); return { path: u.pathname.split('/').pop(), state: g('state'), code: g('code'), iss: g('iss'), error: g('error'), at: url }; }
  }
  return { refused: true, at: url };
}
module.exports = { mockIdp, mockKeys, visit };
