// Vdex for Organisations, the server: company sign-in over OpenID Connect (B6, Part B). This module is the protocol and
// nothing else: it checks a team's setup and its provider's discovery document, makes the address a person is sent to,
// reads what comes back, exchanges the code, validates the id_token and, where that is thin, asks userinfo for the
// address. It has no route, keeps nothing and lets nobody in: who the person is to the team, the single-use list, the
// hand-back to the device and the token are its caller's.
// What it needs from outside is handed to it:
//   isProvenDomain(domain) → bool (or a promise of one)   whether the team has proven that domain. Asked with a
//                                                         lower-case name, and only an exact match counts
//   once(id, exp) → bool (or a promise)                   true the first time it is asked for that id, false ever after
//                                                         (to be remembered until `exp`): a state is used once
//   cache { get(key), put(key, value) }                   where a provider's public keys are kept (plain JSON)
//   fetcher(url, init) → Response                         fetch, unless a spec stands in for it
//
// A setup: { provider, issuer, clientId, cfg, tenant?, hd?, org?, connection?, auth? }. `cfg` (32 hex) names the setup's
// own redirect address, so an answer meant for one setup is refused at another before any code is exchanged (RFC 9700
// §4.4.2.2). The client secret is never part of it: it is sealed with sealSecret() and given to finishFlow() by itself.
//
// A sign-in, in the caller's hands:
//   setup = { ...(await cleanSetup(input, { isProvenDomain })), cfg }; meta = await discover(setup)
//   { url } = await startFlow(env, { rid, setup, meta, device, back, port, email, maxAge })    the device opens `url`
//   rid = ridOf(state) → the team → person = await finishFlow(env, { state, path, code, iss, error, setup, meta, secret, once, cache, isProvenDomain })
//
// Every refusal is a SsoError whose `why` is one of WHY. Nothing a provider sent is ever in it, nor any secret, code or token.
import { SSO, SESSION, DEVICE_KINDS } from '../../js/org/proto.js';
import { b64u, sha256, utf8 } from '../../js/org/keys.js';
import { now, limit, same, sealSso, openSso } from './secrets.mjs';
import { SITE } from './mail.mjs';

export const WHY = Object.freeze([
  // the setup, told to the admin who is making it
  'setup', 'issuer', 'provider-kind', 'client', 'tenant', 'personal-tenant', 'hd', 'org', 'discovery-issuer', 'discovery-origin', 'discovery-support',
  // the provider did not answer, or not with what it should
  'unreachable',
  // what came back to the redirect address
  'state', 'expired', 'mix-up', 'used', 'denied', 'provider-error', 'code', 'exchange', 'client-refused',
  // the id_token
  'token', 'alg', 'kid', 'signature', 'iss', 'aud', 'azp', 'exp', 'iat', 'nonce', 'sub', 'auth-time-missing', 'auth-time-old', 'auth-time-future', 'other-company', 'guest',
  // the address in it, or in userinfo
  'userinfo', 'email', 'email-unverified', 'domain',
  // SAML, through Auth0 (saml.mjs): what is wrong at the company's provider; another identifier at the second of the two
  // tests; and a sign-in begun before who may sign was changed
  'saml-audience', 'saml-certificate', 'saml-started', 'saml-name', 'changed',
]);
export class SsoError extends Error { constructor(why) { super(why); this.why = why; } }
const no = why => { throw new SsoError(why); };

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const plain = (v, max) => text(v, max) && /^[\x21-\x7e]+$/.test(v); // printable ASCII, no spaces
const HEX32 = /^[0-9a-f]{32}$/, GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/; // names only: an internet address in numbers has no such last label
const random = n => crypto.getRandomValues(new Uint8Array(n));
const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

/* ------------------------------------------------------ the setup ------------------------------------------------------ */
const GOOGLE = 'https://accounts.google.com', ENTRA = 'https://login.microsoftonline.com';
const PERSONAL = '9188040d-6c67-4c5b-b112-36a304b66dad';          // Entra's tenant of personal Microsoft accounts: nobody's company
const ELSEWHERE = [GOOGLE, ENTRA, 'https://sts.windows.net'];     // these have rules of their own, so never set up as "any provider"
const ASKS_INFO = ['okta', 'oidc'];                               // these may leave the address, or its proof, out of the id_token and give it at userinfo
// Where each endpoint may be. The named providers' are known; any other provider's are on its issuer's own origin.
const ENDPOINTS = { google: { authorize: GOOGLE, token: 'https://oauth2.googleapis.com', jwks: 'https://www.googleapis.com' }, entra: { authorize: ENTRA, token: ENTRA, jwks: ENTRA } };
// How the client secret is sent when the setup does not say: what each provider's own apps start with ('' : as discovery says).
const AUTH = { okta: 'basic', entra: 'post', google: 'post', auth0: 'post', oidc: '' };

// An https address in its one spelling: no name or password in it, no fragment, a real host name, not one of ours; but
// `ours`, the one host of Vdex's own that Auth0 may answer at (auth0.mjs `signin`; given for that provider alone).
function address(v, ours = null) {
  if (!plain(v, 500)) return null;
  let u; try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || v.includes('#') || !HOST.test(u.hostname) || /(^|\.)(local|localhost|internal)$/.test(u.hostname) || (/(^|\.)crowmade\.app$/.test(u.hostname) && u.hostname !== ours)) return null;
  return u.href === v || u.href === v + '/' ? u : null;
}
// What an admin typed, made a setup: refused unless whole. `cfg` is the caller's to add (newCfg).
export async function cleanSetup(v, { isProvenDomain, ours = null } = {}) {
  if (!isObj(v) || !SSO.providers.includes(v.provider)) no('setup');
  const p = v.provider, out = { provider: p };
  if (!plain(v.clientId, 256)) no('client');
  if (v.auth !== undefined && v.auth !== 'basic' && v.auth !== 'post') no('client');
  if (p === 'entra') {
    const t = String(v.tenant || '').trim().toLowerCase();
    if (!GUID.test(t)) no('tenant'); // 'common' and 'organizations' let any company's people in
    if (t === PERSONAL) no('personal-tenant');
    out.issuer = ENTRA + '/' + t + '/v2.0'; out.tenant = t;
  } else if (p === 'google') {
    const hd = String(v.hd || '').trim().toLowerCase();
    if (!HOST.test(hd) || (await isProvenDomain(hd)) !== true) no('hd');
    out.issuer = GOOGLE; out.hd = hd;
  } else {
    const typed = String(v.issuer || '').trim(), u = address(typed, p === 'auth0' ? ours : null);
    if (!u || u.search) no('issuer');
    if (ELSEWHERE.includes(u.origin)) no('provider-kind');
    if (p === 'okta') { // the org's own server, or a custom one of it
      const path = u.pathname.replace(/\/$/, '');
      if (path && !/^\/oauth2\/[A-Za-z0-9_-]{1,64}$/.test(path)) no('issuer');
      out.issuer = u.origin + path;
    } else if (p === 'auth0') { // Auth0's issuer ends in a slash
      if (u.pathname !== '/') no('issuer');
      if (!/^org_[A-Za-z0-9]{1,64}$/.test(String(v.org || ''))) no('org');
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(v.connection || ''))) no('org');
      out.issuer = u.origin + '/'; out.org = v.org; out.connection = v.connection;
    } else out.issuer = typed; // compared exactly from here on
  }
  out.clientId = v.clientId; if (v.auth) out.auth = v.auth;
  return out;
}
// A setup's own redirect address. Google and Auth0 have one client, Vdex's, whose redirect address the owner registers once:
// its `cfg` is always the same for the same client. Every other setup gets a new one, and again when its issuer or client changes.
export async function newCfg(provider, clientId) { return provider === 'google' || provider === 'auth0' ? hex((await sha256(utf8('vdex-org sso ' + provider + ' cfg v1|' + clientId))).subarray(0, 16)) : hex(random(16)); }
export const redirectUri = cfg => (HEX32.test(cfg) ? SITE + '/org/sso/callback/' + cfg : no('setup'));
// The client secret at rest: opened for the team it was sealed for, and no other.
export const secretOk = v => plain(v, 1024);
export const sealSecret = async (env, tid, secret) => (secretOk(secret) ? sealSso(env, 'secret|' + tid, secret) : no('client'));
export const openSecret = (env, tid, sealed) => openSso(env, 'secret|' + tid, sealed);

/* ---------------------------------------------- asking the provider ---------------------------------------------- */
const BODY_MAX = 512 * 1024;
const real = (url, init) => fetch(url, init);
// One request: a redirect is not followed (it would leave the address that was checked), the answer is read up to
// BODY_MAX, and it must all be here within `ssoMs`.
// `refusals`: the body of a 400 is read as well (an OAuth error's `error`). `raw`: the answer's own bytes, whatever they are.
async function ask(url, init, fetcher, { refusals = false, raw = false } = {}) {
  try {
    const res = await fetcher(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(limit('ssoMs', 5000)) });
    if (res.status !== 200 && !(refusals && res.status === 400)) { try { await res.body?.cancel(); } catch { /* gone */ } return { status: res.status, body: null, headers: res.headers }; }
    const parts = []; let size = 0; const reader = res.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > BODY_MAX) { await reader.cancel().catch(() => {}); return { status: 0, body: null, large: true }; } parts.push(value); }
    const all = new Uint8Array(size); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    if (raw) return { status: res.status, body: all, headers: res.headers };
    let body = null; try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); } catch { /* not JSON */ }
    return { status: res.status, body: isObj(body) ? body : null, headers: res.headers };
  } catch { return { status: 0, body: null }; }
}

// A document that is not JSON: a SAML provider's metadata, at an address saml.js cleanSaml() has passed. → its bytes, or
// null when there are more than BODY_MAX of them.
export async function fetchDoc(url, { fetcher = real } = {}) {
  const r = await ask(url, { headers: { Accept: 'application/samlmetadata+xml, application/xml, text/xml, */*' } }, fetcher, { raw: true });
  return r.body || (r.large ? null : no('unreachable'));
}

// The provider's discovery document, checked: { authorize, token, jwks, userinfo (or null), auth, iss }. It must name
// exactly the issuer it was asked as, and endpoints where they may be; so a setup cannot send a code, or a person, to
// somebody else's provider.
export async function discover(setup, { fetcher = real, ours = null } = {}) {
  if (setup.provider !== 'auth0') ours = null;
  const r = await ask(setup.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration', { headers: { Accept: 'application/json' } }, fetcher), d = r.body;
  if (!d) no('unreachable');
  if (d.issuer !== setup.issuer) no('discovery-issuer');
  const own = new URL(setup.issuer).origin, at = ENDPOINTS[setup.provider] || { authorize: own, token: own, jwks: own };
  const urls = { authorize: d.authorization_endpoint, token: d.token_endpoint, jwks: d.jwks_uri };
  for (const k of Object.keys(urls)) { const u = address(urls[k], ours); if (!u || u.origin !== at[k]) no('discovery-origin'); }
  // Where Vdex may have to ask it for the address, userinfo is held to the same rule; it need not have one.
  let userinfo = null;
  if (ASKS_INFO.includes(setup.provider) && has(d, 'userinfo_endpoint')) { userinfo = d.userinfo_endpoint; const u = address(userinfo); if (!u || u.origin !== own) no('discovery-origin'); }
  const list = (k, dflt) => (Array.isArray(d[k]) ? d[k] : dflt);
  // Entra supports S256 and does not say so in its document; every other provider must say it.
  if (!list('response_types_supported', []).includes('code') || (setup.provider !== 'entra' && !list('code_challenge_methods_supported', []).includes('S256')) || !list('id_token_signing_alg_values_supported', ['RS256']).some(a => has(ALGS, a))) no('discovery-support');
  const ways = list('token_endpoint_auth_methods_supported', ['client_secret_basic']);
  const auth = setup.auth || AUTH[setup.provider] || (ways.includes('client_secret_basic') ? 'basic' : 'post');
  if (!ways.includes('client_secret_' + auth)) no('discovery-support');
  return { authorize: urls.authorize, token: urls.token, jwks: urls.jwks, userinfo, auth, iss: d.authorization_response_iss_parameter_supported === true };
}

/* ------------------------------------------------------ start ------------------------------------------------------ */
const PROMPTS = ['login', 'select_account'];
export const BACKS = Object.freeze(['web', 'android', 'desktop', 'ios']);
const FLOW = ['id', 'cfg', 'iss', 'nonce', 'verifier', 'did', 'sign', 'dh', 'kind', 'back', 'port', 'max', 'at', 'exp'];
// The address to open, and nothing kept: the sign-in travels sealed in `state` (its device, setup, nonce, PKCE verifier
// and end), under a seal that names the team's routing id, which stands before it in the clear. `maxAge`: the longest
// ago, in seconds, the person may have signed in at their company; always given by a team with a session length.
// Google is not told it: it does not sign a person in again when asked (see checkClaims). `oldest`: the longest ago the
// answer may say they did, when that is more than what is asked for (some providers do not heed the question); as
// `maxAge` when left out. `prompt`: 'login' (sign in again, whatever their session there says) or 'select_account' (the
// provider's list of accounts; the address typed is then not sent, which Microsoft does not take beside it).
// Auth0 keeps a session of its own with each browser, and would go on signing in somebody the company has shut out: so it
// is asked for a sign-in made now, whatever the caller gives, and the company is asked every time. It is not sent the
// address, nor `prompt`: which company's sign-in it is, is already said.
export async function startFlow(env, { rid, setup, meta, device, back, port = null, email = '', maxAge = null, oldest = null, prompt = '' }) {
  if (!HEX32.test(rid) || !HEX32.test(setup.cfg) || !isObj(device) || !plain(device.did, 100) || !plain(device.sign, 200) || !plain(device.dh, 200) || !DEVICE_KINDS.includes(device.kind)) no('setup');
  if (!BACKS.includes(back) || (back === 'desktop') !== (port !== null) || (port !== null && !(Number.isSafeInteger(port) && port >= 1024 && port <= 65535)) || [maxAge, oldest].some(v => v !== null && !(Number.isSafeInteger(v) && v >= 0))) no('setup');
  if (setup.provider === 'auth0') { maxAge = 0; oldest = 0; prompt = ''; email = ''; }
  const at = now(), exp = at + SSO.flowMin * 60e3, nonce = b64u.enc(random(32)), verifier = b64u.enc(random(32)), id = b64u.enc(random(16));
  const flow = { id, cfg: setup.cfg, iss: setup.issuer, nonce, verifier, did: device.did, sign: device.sign, dh: device.dh, kind: device.kind, back, port, max: oldest === null ? maxAge : oldest, at, exp };
  const state = rid + '.' + (await sealSso(env, 'state|' + rid, JSON.stringify(flow)));
  const u = new URL(meta.authorize), q = (k, v) => u.searchParams.set(k, v);
  q('response_type', 'code'); q('client_id', setup.clientId); q('redirect_uri', redirectUri(setup.cfg)); q('scope', 'openid email profile');
  q('state', state); q('nonce', nonce); q('code_challenge', b64u.enc(await sha256(utf8(verifier)))); q('code_challenge_method', 'S256');
  if (maxAge !== null && setup.provider !== 'google') q('max_age', String(maxAge));
  if (PROMPTS.includes(prompt)) q('prompt', prompt);
  if (email && prompt !== 'select_account') q('login_hint', email);
  if (setup.provider === 'google') q('hd', setup.hd);
  if (setup.provider === 'auth0') { q('organization', setup.org); q('connection', setup.connection); }
  return { url: u.href, state, exp };
}
// Which team a state says it is for (to find that team; the seal proves it in openState), or null.
const STATE = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{100,4000})$/;
export const ridOf = state => (typeof state === 'string' && STATE.exec(state) || [])[1] || null;
export async function openState(env, state) {
  const m = typeof state === 'string' && STATE.exec(state); if (!m) no('state');
  let f = null; try { f = JSON.parse(await openSso(env, 'state|' + m[1], m[2])); } catch { /* not ours */ }
  if (!isObj(f) || !FLOW.every(k => k in f) || !Number.isFinite(f.exp)) no('state');
  if (now() >= f.exp) no('expired');
  return { rid: m[1], ...f };
}

/* ------------------------------------------------------ callback ------------------------------------------------------ */
const issForms = setup => (setup.provider === 'google' ? [GOOGLE, 'accounts.google.com'] : [setup.issuer]);
// Auth0's own words for what is most often wrong at a company's SAML provider, looked for in its `error_description` and then
// dropped: they are never kept, shown or logged. (Anybody can write them into an address, so they choose a reason and no more.)
function samlWhy(error, detail) {
  const s = typeof detail === 'string' ? detail.slice(0, 500) : '';
  return /audience/i.test(s) ? 'saml-audience' : /thumbprint|certificate|signature/i.test(s) ? 'saml-certificate' : /idp-initiated|inresponseto|relaystate/i.test(s) ? 'saml-started' : error === 'access_denied' ? 'denied' : 'provider-error';
}
// What came to a redirect address, taken to its end. `path`: the cfg in the address it came to; `state`, `code`, `iss`,
// `error`, `detail` (error_description; read for Auth0 alone): its query (undefined where absent); `setup`: the team's setup as it is now. Everything that can be refused
// without the provider is refused before the code is sent anywhere, and the state is used up before that too.
// `since` (ms): when who may sign for the company last changed; a sign-in begun before that is `changed`, and its code goes
// nowhere. `seen(sub)`: told of whoever Auth0 has signed in, before it is known whether Vdex takes them.
// → { iss, sub, email, domain, aat, days, flow }: the pair to pin (`iss` in one spelling), the lower-case address, when
// they last really signed in (ms; for Google, when this sign-in started), the session length their company sends (1 to 30, or null), and the state's flow, of
// which `did`, `sign`, `dh` and `kind` are the only device the answer may be handed to.
export async function finishFlow(env, { state, path, code, iss, error, detail, setup, meta, secret, once, cache = shared, isProvenDomain, since = null, seen = null, fetcher = real }) {
  const flow = await openState(env, state);
  if (!HEX32.test(String(path)) || path !== flow.cfg || path !== setup.cfg || flow.iss !== setup.issuer) no('mix-up');
  if (iss !== undefined && iss !== null ? !issForms(setup).includes(iss) : meta.iss) no('mix-up'); // RFC 9207: a provider that says it sends `iss` must
  if ((await once(flow.id, flow.exp)) !== true) no('used');
  if (since !== null && flow.at <= since) no('changed');
  if (error !== undefined && error !== null) no(setup.provider === 'auth0' ? samlWhy(error, detail) : error === 'access_denied' ? 'denied' : 'provider-error');
  if (!plain(code, 8192)) no('code');
  const got = await exchange({ setup, meta, secret, code, verifier: flow.verifier, fetcher }), claims = await readIdToken(got.idToken, { setup, meta, cache, fetcher });
  if (setup.provider === 'auth0' && seen && text(claims.sub, 512)) seen(claims.sub);
  return { ...(await checkClaims(claims, { setup, nonce: flow.nonce, maxAge: flow.max, startedAt: flow.at, isProvenDomain, info: sub => userInfo({ meta, access: got.access, sub, fetcher }) })), flow };
}
// The code for the id_token, at the setup's own token endpoint, with the PKCE verifier and the client's secret; and the
// access token beside it, which is used for userinfo at most and then forgotten.
export async function exchange({ setup, meta, secret, code, verifier, fetcher = real }) {
  if (!secretOk(secret)) no('client');
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(setup.cfg), code_verifier: verifier }), headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (meta.auth === 'basic') { const enc = v => new URLSearchParams({ v }).toString().slice(2); headers.Authorization = 'Basic ' + btoa(enc(setup.clientId) + ':' + enc(secret)); } // (RFC 6749 §2.3.1: each form-encoded first)
  else { form.set('client_id', setup.clientId); form.set('client_secret', secret); }
  const r = await ask(meta.token, { method: 'POST', headers, body: form.toString() }, fetcher, { refusals: true });
  if (r.status === 0 || r.status >= 500) no('unreachable');
  // The provider does not take Vdex's own secret (it ran out, or was changed): said apart, as an admin can put it right.
  // Everything else about a code is `exchange`, so a stranger's made-up one never says this (RFC 6749 §5.2).
  if (r.status === 401 || (r.status === 400 && r.body && r.body.error === 'invalid_client')) no('client-refused');
  if (r.status !== 200 || !r.body || !text(r.body.id_token, 64 * 1024)) no('exchange');
  return { idToken: r.body.id_token, access: plain(r.body.access_token, 16 * 1024) ? r.body.access_token : null };
}
// What userinfo says of the address of the person the id_token is about: { email, email_verified }, and nothing else of
// it. Okta leaves email_verified out of an id_token given with an access token, as a code's always is, and OpenID
// Connect lets any provider do so (Core §5.4). The answer is not signed: it is believed for coming over TLS from the
// issuer's own origin, and only when it is about exactly the same `sub` (Core §5.3.2). Null when it cannot be asked.
export async function userInfo({ meta, access, sub, fetcher = real }) {
  if (!meta.userinfo || !access) return null;
  const r = await ask(meta.userinfo, { headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' } }, fetcher);
  if (r.status === 0 || r.status >= 500) no('unreachable');
  if (!r.body || r.body.sub !== sub) no('userinfo');
  return { email: r.body.email, email_verified: r.body.email_verified };
}

/* -------------------------------------------- the provider's public keys -------------------------------------------- */
const ALGS = Object.freeze({
  RS256: { kty: 'RSA', key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, sig: { name: 'RSASSA-PKCS1-v1_5' } },
  PS256: { kty: 'RSA', key: { name: 'RSA-PSS', hash: 'SHA-256' }, sig: { name: 'RSA-PSS', saltLength: 32 } },
  ES256: { kty: 'EC', key: { name: 'ECDSA', namedCurve: 'P-256' }, sig: { name: 'ECDSA', hash: 'SHA-256' } },
});
const KEYS_MAX_MS = 24 * 3600e3, REFETCH_MS = 5 * 60e3, KEYS = 100;
export const memoryCache = (max = 200) => { const m = new Map(); return { get: k => m.get(k) ?? null, put: (k, v) => { if (m.size >= max) m.clear(); m.set(k, v); } }; };
const shared = memoryCache(); // this copy of the Worker's own, until the caller keeps them longer
export const jwksKey = async issuer => 'jwks:' + b64u.enc(await sha256(utf8(issuer))).slice(0, 22);
// A key as it is kept: only what checking a signature needs, and only a key that may do that (an RSA key of 2048 to
// 8192 bits, or a P-256 one).
function cleanKey(j) {
  if (!isObj(j) || !text(j.kid, 512) || (has(j, 'use') && j.use !== 'sig') || (Array.isArray(j.key_ops) && !j.key_ops.includes('verify')) || (has(j, 'alg') && !has(ALGS, j.alg))) return null;
  const base = { kid: j.kid, ...(has(j, 'alg') ? { alg: j.alg } : {}) };
  try {
    if (j.kty === 'RSA') { const n = b64u.dec(j.n), bytes = n.length - n.findIndex(b => b !== 0); b64u.dec(j.e); return bytes >= 256 && bytes <= 1024 ? { ...base, kty: 'RSA', n: j.n, e: j.e } : null; }
    if (j.kty === 'EC' && j.crv === 'P-256' && b64u.dec(j.x).length === 32 && b64u.dec(j.y).length === 32) return { ...base, kty: 'EC', crv: 'P-256', x: j.x, y: j.y };
  } catch { /* not a key */ }
  return null;
}
// How long the provider says its keys may be kept: never over a day, nor under the five minutes between two refetches.
function lifetime(headers) {
  const cc = String(headers.get('cache-control') || '').toLowerCase(), max = /(?:^|[\s,])max-age=(\d{1,9})/.exec(cc);
  let ms = KEYS_MAX_MS;
  if (/no-store|no-cache/.test(cc)) ms = 0;
  else if (max) ms = (Number(max[1]) - (Number(headers.get('age')) || 0)) * 1000;
  return Math.min(KEYS_MAX_MS, Math.max(REFETCH_MS, ms));
}
async function fetchKeys(meta, forced, fetcher) {
  const r = await ask(meta.jwks, { headers: { Accept: 'application/json' } }, fetcher);
  if (!r.body || !Array.isArray(r.body.keys)) no('unreachable');
  const t = now(); return { uri: meta.jwks, keys: r.body.keys.slice(0, KEYS).map(cleanKey).filter(Boolean), until: t + lifetime(r.headers), forced };
}
// The keys that may have made a signature with that kid and alg. A kid the kept set does not have asks the provider
// again, once, and not again for five minutes (keys do rotate; a made-up kid must not become a stream of requests).
async function keysFor(setup, meta, kid, alg, cache, fetcher) {
  const at = await jwksKey(setup.issuer), t = now(), fit = c => c.keys.filter(k => k.kid === kid && k.kty === ALGS[alg].kty && (!k.alg || k.alg === alg));
  let c = await cache.get(at);
  if (!isObj(c) || c.uri !== meta.jwks || !(t < c.until && c.until <= t + KEYS_MAX_MS)) { c = await fetchKeys(meta, 0, fetcher); await cache.put(at, c); return fit(c); }
  if (fit(c).length || t < c.forced + REFETCH_MS) return fit(c);
  await cache.put(at, { ...c, forced: t }); // before asking, so a provider that fails is not asked again at once either
  c = await fetchKeys(meta, t, fetcher); await cache.put(at, c);
  return fit(c);
}

/* ----------------------------------------------------- the id_token ----------------------------------------------------- */
// The claims of an id_token whose signature is the provider's. `none`, HS… and any other algorithm are refused before
// a key is looked for; so is a header that asks for something this reader does not know (`crit`).
export async function readIdToken(token, { setup, meta, cache = shared, fetcher = real }) {
  const parts = text(token, 64 * 1024) ? token.split('.') : []; if (parts.length !== 3) no('token');
  const json = s => { try { const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b64u.dec(s))); return isObj(v) ? v : no('token'); } catch { return no('token'); } };
  const head = json(parts[0]);
  if (typeof head.alg !== 'string' || !has(ALGS, head.alg)) no('alg');
  if ('crit' in head) no('token');
  if (!text(head.kid, 512)) no('kid');
  let sig; try { sig = b64u.dec(parts[2]); } catch { no('signature'); }
  const list = await keysFor(setup, meta, head.kid, head.alg, cache, fetcher), a = ALGS[head.alg]; if (!list.length) no('kid');
  for (const { kid, alg, ...jwk } of list) {
    try { if (await crypto.subtle.verify(a.sig, await crypto.subtle.importKey('jwk', jwk, a.key, false, ['verify']), sig, utf8(parts[0] + '.' + parts[1]))) return json(parts[1]); } catch (e) { if (e instanceof SsoError) throw e; /* a key that does not import made no signature */ }
  }
  return no('signature');
}
// An address as a provider gives it: plain ASCII before it is put in lower case (some other letters turn into ASCII ones).
function addressOf(v) {
  if (!text(v, 254) || !/^[\x21-\x3f\x41-\x7e]+@[A-Za-z0-9.-]+$/.test(v)) return null;
  const email = v.toLowerCase(), domain = email.slice(email.indexOf('@') + 1);
  return HOST.test(domain) ? { email, domain } : null;
}
export const sessionClaim = v => { const n = typeof v === 'string' && /^[1-9][0-9]?$/.test(v) ? Number(v) : v; return Number.isSafeInteger(n) && n >= 1 && n <= SESSION.claimMax ? n : null; }; // (a SAML attribute, and some directories' fields, come as text)
// Every rule on the claims, each on its own refusal. `maxAge` (s): the oldest sign-in start allowed, or null; `startedAt` (ms);
// `info(sub)`: asks userinfo, only once everything else is right and only if the address or its proof is missing.
export async function checkClaims(c, { setup, nonce, maxAge, startedAt, isProvenDomain, info = async () => null }) {
  const p = setup.provider, t = now(), sec = t / 1000, skew = SSO.skewSec, num = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (!issForms(setup).includes(c.iss)) no('iss');
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(setup.clientId) || !aud.every(a => typeof a === 'string')) no('aud');
  if (aud.length > 1 || has(c, 'azp') ? c.azp !== setup.clientId : false) no('azp');
  if (!num(c.exp) || !(c.exp > sec - skew)) no('exp');
  if (!num(c.iat) || c.iat > sec + skew || (has(c, 'nbf') && !(num(c.nbf) && c.nbf <= sec + skew))) no('iat');
  if (typeof c.nonce !== 'string' || !text(nonce, 200) || !same(c.nonce, nonce)) no('nonce');
  if (!text(c.sub, 512)) no('sub');
  // When they last really signed in at their company. Google does not sign a person in again when asked, so an old
  // auth_time there would shut them out with no way back in: for Google this sign-in's own start stands, and how long its
  // people stay signed in to it is the company's own setting there.
  let aat = startedAt;
  if (p === 'google') { /* the start */ } else if (has(c, 'auth_time')) {
    if (!num(c.auth_time)) no('auth-time-missing');
    if (c.auth_time > sec + skew) no('auth-time-future');
    if (maxAge !== null && sec - c.auth_time > maxAge + skew) no('auth-time-old');
    aat = Math.min(Math.floor(c.auth_time * 1000), t);
  } else if (maxAge !== null) no('auth-time-missing');
  // Whose company, and whether the address is really theirs.
  let who = null;
  if (p === 'google' && (typeof c.hd !== 'string' || c.hd.toLowerCase() !== setup.hd)) no('other-company');
  // (the organization alone would let in whoever came through another connection of it, by a changed address: also a draft's)
  const by = 'samlp|' + setup.connection + '|';
  if (p === 'auth0' && (c.org_id !== setup.org || !c.sub.startsWith(by) || c.sub.length === by.length)) no('other-company');
  if (p === 'entra') {
    if (c.tid === PERSONAL) no('personal-tenant');
    if (c.tid !== setup.tenant) no('other-company');
    if (has(c, 'idp') || String(c.acct) === '1') no('guest');
    if (has(c, 'email') && c.xms_edov === true) who = addressOf(c.email);
    else { who = addressOf(c.preferred_username); if (!who || who.email.includes('#') || (await isProvenDomain(who.domain)) !== true) no('email-unverified'); } // `email` alone is whatever the directory's admin, or the person, typed
  } else {
    let at = c; // both from one answer: a verified address in one never vouches for another in the other
    if (ASKS_INFO.includes(p) && !(has(c, 'email') && has(c, 'email_verified'))) at = (await info(c.sub)) || c;
    if (p !== 'auth0' && at.email_verified !== true) no('email-unverified'); // (SAML has no such word: the pinned company and the first link's code stand in for it)
    who = addressOf(at.email);
  }
  if (!who) no('email');
  if ((await isProvenDomain(who.domain)) !== true) no('domain');
  return { iss: setup.issuer, sub: c.sub, email: who.email, domain: who.domain, aat, days: sessionClaim(c[SESSION.claim]) };
}
