// Vdex for Organisations, company sign-in (B6, Part B): the protocol module cloudflare/org/oidc.mjs by itself, against
// the stand-in providers of tests/org-mock-idp.cjs. Each rule on a setup, a discovery document, a state, a redirect, a
// code exchange, a provider's keys and an id_token refuses alone, with everything else right:
//   a  a whole sign-in with Okta, Entra, Google, Auth0 and any other provider, and what each is asked
//   b  the setup and the discovery document    c  the state: sealed, one team's, ten minutes, once
//   d  what comes back: errors, codes, the exchange    e  the id_token's signature and the keys
//   f  the id_token's claims, provider by provider, and userinfo where the token is thin
//   g  the mix-up attack    h  the same module inside workerd
// The clock is the server's own seam (secrets.mjs `testing`), which the providers share. Needs `npm ci --prefix cloudflare` for h.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, NM = path.join(REPO, 'cloudflare/node_modules');
const { mockIdp, mockKeys, visit } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 300), MIN = 60e3, DAY = 86400e3, rnd = n => crypto.randomBytes(n).toString('hex');

process.exitCode = 1; // until the end is reached: a spec that stops half-way has not passed
(async () => {
  const O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), S = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs')), P = await import(path.join(ROOT, 'js/org/proto.js'));
  const env = { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64') };
  const now = () => S.now(), sec = () => Math.floor(now() / 1000);
  const device = { did: 'd_' + rnd(10), sign: 'k'.repeat(87), dh: 'h'.repeat(87), kind: 'web' }, isProvenDomain = async d => d === 'acme.example';
  const why = async fn => { try { await (typeof fn === 'function' ? fn() : fn); return 'taken'; } catch (e) { return e instanceof O.SsoError && O.WHY.includes(e.why) && e.message === e.why ? e.why : 'threw ' + (e && e.stack || e); } };
  const KINDS = ['okta', 'entra', 'google', 'auth0', 'oidc'];
  // A team with a provider set up. `sso.go(change)`: a whole sign-in, with things changed on the way.
  const team = async (idp, opts = {}) => {
    const setup = { ...(await O.cleanSetup({ ...idp.setup, ...opts.setup }, { isProvenDomain })), cfg: await O.newCfg(idp.provider, idp.clientId) }, used = new Set(), t = { idp, rid: rnd(16), setup, cache: O.memoryCache(), used, once: id => !used.has(id) && !!used.add(id) };
    t.fetcher = (u, i) => idp.handle(new Request(u, i)); t.meta = await O.discover(setup, { fetcher: t.fetcher });
    t.start = (more = {}) => O.startFlow(env, { rid: t.rid, setup, meta: t.meta, device, back: 'web', email: idp.person.email, maxAge: 7 * 86400, ...more });
    t.finish = (r, more = {}) => O.finishFlow(env, { ...r, setup, meta: t.meta, secret: idp.secret, once: t.once, cache: t.cache, isProvenDomain, fetcher: t.fetcher, ...more });
    t.go = async ({ start, finish } = {}) => t.finish(await visit((await t.start(start)).url, [idp]), finish);
    return t;
  };
  const make = async (provider, o = {}) => team(mockIdp({ provider, now, ...o }));
  // A sign-in whose provider misbehaves in one way: the refusal, and all well again after.
  const wrong = async (t, hostile, more) => { t.idp.hostile = hostile; const w = await why(() => t.go(more)); t.idp.hostile = {}; return w; };
  const claim = (t, claims) => wrong(t, { claims });
  const T = {};

  /* ------------------------------------------------ a: whole sign-ins ------------------------------------------------ */
  for (const p of KINDS) {
    const t = T[p] = await make(p), started = await t.start(), q = new URL(started.url).searchParams, r = await visit(started.url, [t.idp]);
    ok(`${p}: the authorize address asks for a code with PKCE S256, a nonce, the age and the setup's own redirect address`, started.url.startsWith(t.idp.at.authorize + '?') && q.get('response_type') === 'code' && q.get('client_id') === t.idp.clientId && q.get('redirect_uri') === 'https://vdex.crowmade.app/org/sso/callback/' + t.setup.cfg && q.get('scope') === 'openid email profile' && q.get('code_challenge_method') === 'S256' && q.get('code_challenge').length === 43 && q.get('nonce').length === 43 && q.get('max_age') === (p === 'google' ? null : '604800') && q.get('login_hint') === 'jo@acme.example' && q.get('state').startsWith(t.rid + '.'), started.url);
    ok(`${p}: only the provider's own extras are sent`, q.get('hd') === (p === 'google' ? 'acme.example' : null) && q.get('organization') === (p === 'auth0' ? t.idp.org : null) && q.get('connection') === (p === 'auth0' ? 'acme' : null) && q.get('claims') === null, started.url);
    t.idp.person.email = 'Jo@Acme.example'; // the token's address is put in lower case
    let who; const w = await why(async () => { who = await t.finish(r); }); t.idp.person.email = 'jo@acme.example';
    const { flow, ...person } = who || {}, asked = t.idp.asked.at(-1);
    ok(`${p}: the answer is the person at their company, and when they last signed in there${p === 'google' ? ' (Google: here)' : ''}`, w === 'taken' && J(person) === J({ iss: t.idp.issuer, sub: t.idp.person.sub, email: 'jo@acme.example', domain: 'acme.example', aat: p === 'google' ? flow && flow.at : Math.floor(t.idp.person.authTime / 1000) * 1000, days: null }), w + J(person));
    ok(`${p}: …with the device, and nothing else, that started it`, !!flow && flow.did === device.did && flow.sign === device.sign && flow.dh === device.dh && flow.kind === 'web' && flow.back === 'web' && flow.rid === t.rid && flow.cfg === t.setup.cfg, J(flow));
    ok(`${p}: the code went once to the token endpoint, with the verifier and the secret (${asked && asked.by})`, t.idp.hits.token === 1 && asked.method === 'POST' && asked.by === (p === 'okta' || p === 'oidc' ? 'basic' : 'post') && asked.form.redirect_uri === O.redirectUri(t.setup.cfg) && crypto.createHash('sha256').update(asked.form.code_verifier).digest('base64url') === q.get('code_challenge') && (asked.by === 'post') === ('client_secret' in asked.form), J(asked));
    ok(`${p}: ${p === 'okta' ? 'its thin id_token sends Vdex to userinfo once for the address' : 'everything is in the id_token, and userinfo is not asked'}`, t.idp.hits.userinfo === (p === 'okta' ? 1 : 0), J(t.idp.hits));
    ok(`${p}: neither the verifier, the nonce, the device nor the secret can be read in the address`, ![asked.form.code_verifier, device.did, t.idp.secret].some(x => started.url.includes(x) || Buffer.from(q.get('state').split('.')[1], 'base64url').toString('latin1').includes(x)) && !Buffer.from(q.get('state').split('.')[1], 'base64url').toString('latin1').includes(q.get('nonce')));
  }
  const okta = T.okta, entra = T.entra, google = T.google, auth0 = T.auth0, oidc = T.oidc;
  ok('PS256 is taken too', (await wrong(okta, { alg: 'PS256' })) === 'taken');
  ok('a company that has been signed in for longer than the age is asked to sign in again, and the new time counts', await (async () => { okta.idp.person.authTime = now() - 9 * DAY; const p = await okta.go(); return now() - p.aat < 5000; })());
  const desk = await okta.go({ start: { back: 'desktop', port: 51234 } });
  ok('a desktop sign-in carries its port back; a port anywhere else, or none, is refused', desk.flow.port === 51234 && desk.flow.back === 'desktop' && (await why(() => okta.start({ back: 'desktop' }))) === 'setup' && (await why(() => okta.start({ port: 51234 }))) === 'setup' && (await why(() => okta.start({ back: 'desktop', port: 80 }))) === 'setup' && (await why(() => okta.start({ back: 'javascript:' }))) === 'setup');

  /* ----------------------------------------------- b: setup and discovery ----------------------------------------------- */
  const clean = (p, change) => why(() => O.cleanSetup({ ...T[p].idp.setup, ...change }, { isProvenDomain }));
  const issuers = async (p, list) => { const out = []; for (const issuer of list) out.push([issuer, await clean(p, { issuer })]); return out; };
  let r = await issuers('oidc', ['http://idp.example', 'https://user:pw@idp.example', 'https://idp.example/#x', 'https://idp.example/?a=1', 'https://idp.example?', 'https://IDP.example', 'https://idp.example/a/../b', 'https://127.0.0.1', 'https://2130706433', 'https://[::1]', 'https://localhost', 'https://printer.local', 'https://db.internal', 'https://idp.example.', 'https://vdex.crowmade.app', 'https://crowmade.app/x', 'idp.example', '', null, 'https://idp.example:443']);
  ok('an issuer is an https address in its one spelling, with a public name, and not Vdex itself', r.every(x => x[1] === 'issuer'), J(r.filter(x => x[1] !== 'issuer')));
  r = await issuers('oidc', ['https://idp.example', 'https://idp.example/', 'https://idp.example/realms/acme', 'https://idp.example:8443/realms/acme']);
  ok('…with a path, a closing slash or a port of its own if it has one', r.every(x => x[1] === 'taken'), J(r));
  r = await issuers('oidc', ['https://accounts.google.com', 'https://login.microsoftonline.com/' + entra.idp.tenant + '/v2.0', 'https://sts.windows.net/x/']);
  ok('Google and Microsoft cannot be set up as "any provider", past their own rules', r.every(x => x[1] === 'provider-kind'), J(r));
  r = await issuers('okta', ['https://acme.okta.example/oauth2/default', 'https://acme.okta.example/']);
  ok('Okta: its own server or a custom one, and no other path', r.every(x => x[1] === 'taken') && (await clean('okta', { issuer: 'https://acme.okta.example/other' })) === 'issuer' && (await O.cleanSetup({ ...okta.idp.setup, issuer: 'https://acme.okta.example/' }, {})).issuer === 'https://acme.okta.example', J(r));
  ok('Entra: one company\'s tenant by its id; personal accounts, "common" and "organizations" are refused', (await clean('entra', { tenant: '9188040d-6c67-4c5b-b112-36a304b66dad' })) === 'personal-tenant' && (await clean('entra', { tenant: '9188040D-6C67-4C5B-B112-36A304B66DAD' })) === 'personal-tenant' && (await clean('entra', { tenant: 'common' })) === 'tenant' && (await clean('entra', { tenant: 'organizations' })) === 'tenant' && (await clean('entra', { tenant: undefined })) === 'tenant');
  ok('Google: the Workspace domain must be one the team has proven', (await clean('google', { hd: 'other.example' })) === 'hd' && (await clean('google', { hd: '' })) === 'hd' && (await why(() => O.cleanSetup(google.idp.setup, { isProvenDomain: () => 'yes' }))) === 'hd');
  { const mine = 'signin.crowmade.app', at = (p, host, ours) => why(() => O.cleanSetup({ ...T[p].idp.setup, issuer: 'https://' + host + '/' }, { isProvenDomain, ours })), doc = async (setup, ours) => { const own = mockIdp({ provider: setup.provider, host: mine }), f = async (url, init) => { const d = await (await own.handle(new Request(url, init))).json(); delete d.userinfo_endpoint; return new Response(JSON.stringify(d)); }; return why(() => O.discover({ ...setup, issuer: own.issuer }, { fetcher: f, ours })); };
    r = [await at('auth0', mine, mine), await at('auth0', mine), await at('auth0', 'x.crowmade.app', mine), await at('auth0', 'x.' + mine, mine), await at('oidc', mine, mine), await at('okta', mine, mine), await doc(auth0.setup, mine), await doc(auth0.setup), await doc(oidc.setup, mine)];
    ok('an address of Vdex\'s own is taken for Auth0 alone, and only the very one it is told of; its document too', J(r) === J(['taken', 'issuer', 'issuer', 'issuer', 'issuer', 'issuer', 'taken', 'discovery-origin', 'discovery-origin']), J(r)); }
  { const gives = (body, init) => () => new Response(body, init), get = async f => { try { const v = await O.fetchDoc('https://login.acme.example/metadata', { fetcher: f }); return v === null ? 'large' : Buffer.from(v).toString('latin1'); } catch (e) { return e.why; } }; let how = null;
    r = [await get((u, i) => { how = i; return new Response(new Uint8Array([0xff, 0xfe, 0x3c])); }), await get(gives('x'.repeat(512 * 1024 + 1))), await get(gives(null, { status: 302, headers: { Location: 'https://evil.example/' } })), await get(gives('no', { status: 404 })), await get(() => { throw new Error('down'); })];
    ok('a document that is not JSON comes as its bytes, whatever they are; one over 512 KB is said to be too large; a redirect is not followed, and anything else is no answer', J(r) === J(['\u00ff\u00fe<', 'large', 'unreachable', 'unreachable', 'unreachable']) && how.redirect === 'manual' && !!how.signal, J(r)); }
  ok('Auth0: the organisation is needed, and an address with no path', (await clean('auth0', { org: undefined })) === 'org' && (await clean('auth0', { org: 'acme' })) === 'org' && (await clean('auth0', { connection: 'a b' })) === 'org' && (await clean('auth0', { issuer: 'https://acme.auth0.example/x' })) === 'issuer');
  ok('an unknown provider, a missing client id and a client id with a space are refused', (await clean('okta', { provider: 'saml' })) === 'setup' && (await clean('okta', { provider: '__proto__' })) === 'setup' && (await clean('okta', { clientId: '' })) === 'client' && (await clean('okta', { clientId: 'a b' })) === 'client' && (await why(() => O.cleanSetup(null, {}))) === 'setup');
  const cfgs = [await O.newCfg('okta', 'x'), await O.newCfg('okta', 'x'), await O.newCfg('google', 'x'), await O.newCfg('google', 'x'), await O.newCfg('google', 'y'), await O.newCfg('auth0', 'x'), await O.newCfg('auth0', 'x'), await O.newCfg('auth0', 'y')];
  ok('each setup has a redirect address of its own, new each time; Google\'s is one for one client, and never changes, as the owner registers it once; so is Auth0\'s', cfgs[2] === 'b500937a615d0b2f8e040daccb2efe5e' && cfgs[5] === '7775a8b27af6e2bfae0a3c3191188f14' && cfgs[5] === cfgs[6] && cfgs[5] !== cfgs[7] && cfgs.every(c => /^[0-9a-f]{32}$/.test(c)) && cfgs[0] !== cfgs[1] && cfgs[2] === cfgs[3] && cfgs[2] !== cfgs[4] && (await why(async () => O.redirectUri('../x'))) === 'setup');
  const disc = async (t, discovery, setup = t.setup) => { t.idp.hostile = { discovery }; const w = await why(() => O.discover(setup, { fetcher: t.fetcher })); t.idp.hostile = {}; return w; };
  ok('discovery must name exactly the issuer it was asked as', (await disc(oidc, { issuer: 'https://other.example' })) === 'discovery-issuer' && (await disc(oidc, { issuer: oidc.idp.issuer + '/' })) === 'discovery-issuer' && (await disc(oidc, { issuer: undefined })) === 'discovery-issuer' && (await disc(entra, { issuer: 'https://login.microsoftonline.com/{tenantid}/v2.0' })) === 'discovery-issuer');
  r = []; for (const t of [oidc, okta, entra, google, auth0]) for (const k of ['token_endpoint', 'jwks_uri', 'authorization_endpoint']) r.push([t.idp.provider, k, await disc(t, { [k]: 'https://evil.example/x' }), await disc(t, { [k]: undefined }), await disc(t, { [k]: t.idp.at.token.replace('https:', 'http:') })]);
  ok('the token endpoint, the keys and the authorize page must be on the issuer\'s own origin, or the named provider\'s known ones', r.every(x => x.slice(2).every(w => w === 'discovery-origin')), J(r.filter(x => !x.slice(2).every(w => w === 'discovery-origin'))));
  ok('…its origin exactly: not a longer name, another port, or a sign-in name in the address', (await disc(oidc, { token_endpoint: oidc.idp.issuer + '.evil.example/token' })) === 'discovery-origin' && (await disc(oidc, { jwks_uri: oidc.idp.issuer + ':8443/jwks' })) === 'discovery-origin' && (await disc(oidc, { token_endpoint: oidc.idp.issuer.replace('https://', 'https://x@') + '/token' })) === 'discovery-origin');
  r = []; for (const t of [oidc, okta]) for (const v of ['https://evil.example/userinfo', t.idp.at.userinfo.replace('https:', 'http:'), t.idp.issuer + '.evil.example/userinfo', 7]) r.push([t.idp.provider, v, await disc(t, { userinfo_endpoint: v })]);
  ok('userinfo must be there too, where Vdex may ask it; a provider need not have one, and elsewhere it is not looked at', r.every(x => x[2] === 'discovery-origin') && (await disc(oidc, { userinfo_endpoint: undefined })) === 'taken' && (await disc(entra, {})) === 'taken' && (await disc(google, {})) === 'taken' && !entra.meta.userinfo && !google.meta.userinfo && !auth0.meta.userinfo && okta.meta.userinfo === okta.idp.at.userinfo, J(r));
  ok('a provider without codes, PKCE S256, a signature Vdex reads or a client secret it can send is refused; Entra, which says nothing of PKCE, is not', (await disc(oidc, { response_types_supported: ['id_token'] })) === 'discovery-support' && (await disc(oidc, { code_challenge_methods_supported: ['plain'] })) === 'discovery-support' && (await disc(oidc, { code_challenge_methods_supported: undefined })) === 'discovery-support' && (await disc(oidc, { id_token_signing_alg_values_supported: ['HS256', 'none'] })) === 'discovery-support' && (await disc(oidc, { token_endpoint_auth_methods_supported: ['private_key_jwt'] })) === 'discovery-support' && !('code_challenge_methods_supported' in entra.idp.document()));
  ok('…and one that takes the secret only in the request gets it there', await (async () => { const idp = mockIdp({ provider: 'oidc', now, auth: 'post' }); idp.hostile = { discovery: { token_endpoint_auth_methods_supported: ['client_secret_post'] } }; const t = await team(idp); return (await why(() => t.go())) === 'taken' && idp.asked[0].by === 'post'; })());
  oidc.idp.hostile = { status: { discovery: 302 } }; const moved = await why(() => O.discover(oidc.setup, { fetcher: oidc.fetcher })); oidc.idp.hostile = { status: { discovery: 500 } }; const down = await why(() => O.discover(oidc.setup, { fetcher: oidc.fetcher })); oidc.idp.hostile = {};
  let seen = null; const refused = async res => why(() => O.discover(oidc.setup, { fetcher: async (u, i) => { seen = i; return res(); } }));
  ok('a redirect is not followed, and a provider that is down, never answers, says too much or no JSON is `unreachable`', moved === 'unreachable' && down === 'unreachable' && (await refused(() => { throw new Error('x'); })) === 'unreachable' && seen.redirect === 'manual' && seen.signal instanceof AbortSignal && (await refused(() => new Response('{"a":"' + 'x'.repeat(600 * 1024) + '"}'))) === 'unreachable' && (await refused(() => new Response('<html>'))) === 'unreachable' && (await refused(() => new Response('[]'))) === 'unreachable', moved + ' ' + down);
  S.testing.limits.ssoMs = 60; const slow = Date.now(), hung = await why(() => O.discover(oidc.setup, { fetcher: (u, i) => new Promise((res, rej) => { const awake = setTimeout(res, 3000); i.signal.addEventListener('abort', () => { clearTimeout(awake); rej(i.signal.reason); }); }) })); delete S.testing.limits.ssoMs;
  ok('…and one that hangs is given up', hung === 'unreachable' && Date.now() - slow < 3000, hung);
  const sealed = await O.sealSecret(env, 'team-a', okta.idp.secret);
  ok('a client secret is sealed for its team: it opens for that team only, and never as a state', !sealed.includes(okta.idp.secret) && sealed !== (await O.sealSecret(env, 'team-a', okta.idp.secret)) && (await O.openSecret(env, 'team-a', sealed)) === okta.idp.secret && (await O.openSecret(env, 'team-b', sealed)) === null && (await O.openSecret({ ...env, ORG_SECRET: crypto.randomBytes(32).toString('base64') }, 'team-a', sealed)) === null && (await S.openSso(env, 'state|team-a', sealed)) === null && (await S.openText(env, sealed)) === null && (await why(() => O.sealSecret(env, 'team-a', 'a\nb'))) === 'client');

  /* ---------------------------------------------------- c: the state ---------------------------------------------------- */
  const s1 = await okta.start(), st = s1.state, other = rnd(16);
  ok('a state names its team to the server, and opens only whole and under that name', O.ridOf(st) === okta.rid && (await O.openState(env, st)).did === device.did && (await why(() => O.openState(env, other + st.slice(32)))) === 'state' && (await why(() => O.openState(env, st.slice(0, -2) + (st.endsWith('AA') ? 'BB' : 'AA')))) === 'state' && (await why(() => O.openState(env, st.slice(0, 200)))) === 'state');
  ok('…and not when made up, missing, too long or sealed by another server', (await why(() => O.openState(env, undefined))) === 'state' && (await why(() => O.openState(env, ''))) === 'state' && (await why(() => O.openState(env, ['a']))) === 'state' && (await why(() => O.openState(env, okta.rid + '.' + 'A'.repeat(200)))) === 'state' && (await why(() => O.openState(env, okta.rid + '.' + 'A'.repeat(9000)))) === 'state' && (await why(() => O.openState({ ...env, ORG_SECRET: crypto.randomBytes(32).toString('base64') }, st))) === 'state' && O.ridOf('x') === null && O.ridOf(undefined) === null && (await why(async () => O.openState(env, okta.rid + '.' + await S.sealSso(env, 'state|' + okta.rid, JSON.stringify({ id: 'x', pad: 'x'.repeat(200) }))))) === 'state');
  let back = await visit(s1.url, [okta.idp]); const t0 = okta.idp.hits.token;
  S.testing.skew = 10 * MIN - 5000; const nearly = await why(() => O.openState(env, st)); S.testing.skew = 10 * MIN + 1000; const late = await why(() => okta.finish(back)); S.testing.skew = 0;
  ok('it lasts ten minutes, and a late one is refused before any code is sent', nearly === 'taken' && late === 'expired' && okta.idp.hits.token === t0 && P.SSO.flowMin === 10, nearly + ' ' + late);
  const first = await why(() => okta.finish(back)), again = await why(() => okta.finish(back));
  ok('it is used once: a second answer on it is refused before any code is sent', first === 'taken' && again === 'used' && okta.idp.hits.token === t0 + 1, first + ' ' + again);
  ok('a list of used states that cannot say yes refuses', (await why(() => okta.go({ finish: { once: async () => undefined } }))) === 'used');
  const many = await Promise.all(Array.from({ length: 200 }, () => okta.start())), idsSeen = new Set((await Promise.all(many.map(m => O.openState(env, m.state)))).flatMap(f => [f.id, f.nonce, f.verifier]));
  ok('two hundred starts keep nothing and each has an id, nonce and verifier of its own', idsSeen.size === 600 && okta.idp.hits.token === t0 + 1);

  /* ------------------------------------------------- d: what comes back ------------------------------------------------- */
  const n0 = okta.idp.hits.token;
  back = await visit((await okta.start()).url, [okta.idp]);
  const cfgWrong = await why(() => okta.finish({ ...back, path: rnd(16) })), cfgGone = await why(() => okta.finish(back, { setup: { ...okta.setup, cfg: rnd(16) } })), issMoved = await why(() => okta.finish(back, { setup: { ...okta.setup, issuer: 'https://new.example' } })), noPath = await why(() => okta.finish({ ...back, path: undefined })), next = rnd(16), older = await why(() => okta.finish({ ...back, path: next }, { setup: { ...okta.setup, cfg: next } }));
  ok('an answer at another setup\'s address, or for a setup changed since, is refused before any code is sent', [cfgWrong, cfgGone, issMoved, noPath, older].every(w => w === 'mix-up') && okta.idp.hits.token === n0, J([cfgWrong, cfgGone, issMoved, noPath, older]));
  ok('an `iss` beside the code must be the issuer; Google\'s two spellings are both its own', (await why(() => okta.finish({ ...back, iss: 'https://evil.example' }))) === 'mix-up' && (await why(() => okta.finish({ ...back, iss: '' }))) === 'mix-up' && okta.idp.hits.token === n0 && (await why(() => okta.finish({ ...back, iss: okta.idp.issuer }))) === 'taken' && (await wrong(google, { iss: 'accounts.google.com' })) === 'taken' && (await wrong(google, { iss: 'https://evil.example' })) === 'mix-up');
  ok('a provider that says it always sends `iss` is held to it', google.meta.iss === true && (await wrong(google, { iss: null })) === 'mix-up' && okta.meta.iss === false);
  const words = []; for (const e of ['access_denied', 'server_error', '<script>']) words.push(await wrong(okta, { error: e }));
  ok('a provider\'s error becomes a fixed word, and no code is sent', J(words) === J(['denied', 'provider-error', 'provider-error']) && okta.idp.hits.token === n0 + 1, J(words));
  const errored = await okta.start(); okta.idp.hostile = { error: 'access_denied' }; const refusal = await visit(errored.url, [okta.idp]); okta.idp.hostile = {}; const e1 = await why(() => okta.finish(refusal)), e2 = await why(async () => okta.finish(await visit(errored.url, [okta.idp])));
  ok('…and uses its state up: a code on it afterwards is refused', e1 === 'denied' && e2 === 'used', e1 + ' ' + e2);
  const codeOf = async code => { const b = await visit((await okta.start()).url, [okta.idp]); return why(() => okta.finish({ ...b, code })); };
  ok('no code, a list of them, or one with odd characters is refused; one the provider does not know, too', (await codeOf(undefined)) === 'code' && (await codeOf(['a'])) === 'code' && (await codeOf('a b')) === 'code' && (await codeOf('x'.repeat(9000))) === 'code' && (await codeOf('made-up')) === 'exchange');
  ok('a wrong client secret is said as one (client-refused); a provider that is down and one that redirects the exchange are refused', (await why(() => okta.go({ finish: { secret: 'wrong' } }))) === 'client-refused' && (await wrong(okta, { status: { token: 503 } })) === 'unreachable' && (await wrong(okta, { status: { token: 302 } })) === 'exchange');
  // Only the provider not taking Vdex's own secret is `client-refused`: 401, or 400 with that error. A stranger's code never is.
  const token = answer => why(async () => { const b = await visit((await okta.start()).url, [okta.idp]); return okta.finish(b, { fetcher: (u, i) => (u === okta.meta.token ? answer() : okta.fetcher(u, i)) }); }), json = (body, status) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const said = [await token(json({ error: 'invalid_client' }, 401)), await token(json({ error: 'invalid_client' }, 400)), await token(() => new Response('no', { status: 401 })), await token(json({ error: 'invalid_grant' }, 400)), await token(() => new Response('no', { status: 400 })), await token(json({ error: 'invalid_client' }, 403)), await token(json({ id_token: 'a.b.c' }, 400)), await token(json({ error: 'invalid_client' }, 503))];
  ok('…only a 401, or a 400 that names the client, is said so; any other refusal is `exchange`, and a 400 is never read as an answer', J(said) === J(['client-refused', 'client-refused', 'client-refused', 'exchange', 'exchange', 'exchange', 'exchange', 'unreachable']), J(said));
  // What start may ask of the provider beside the usual.
  const params = async more => { const q = new URL((await okta.start(more)).url).searchParams; return [q.get('prompt'), q.get('login_hint') !== null, q.get('max_age')]; };
  const asked = [await params({}), await params({ prompt: 'login' }), await params({ prompt: 'select_account' }), await params({ prompt: 'none' }), await params({ maxAge: 0, oldest: 300 })];
  ok('start sends prompt=login or select_account and no other; the address is not sent beside select_account; the oldest answer allowed is not what is asked for', J(asked) === J([[null, true, '604800'], ['login', true, '604800'], ['select_account', false, '604800'], [null, true, '604800'], [null, true, '0']]), J(asked));
  const aged = async more => why(() => okta.go({ start: more })), odd = await Promise.all([-1, 1.5, '60'].map(oldest => why(() => okta.start({ oldest }))));
  okta.idp.hostile = { claims: { auth_time: Math.floor(Date.now() / 1000) - 3600 } }; const ages = [await aged({ maxAge: 0, oldest: 7200 }), await aged({ maxAge: 0 }), await aged({ maxAge: 0, oldest: 600 })]; okta.idp.hostile = {};
  ok('…an answer an hour old passes where `oldest` allows it, and not where it does not or is left out; an odd one is refused at the start', ages[0] === 'taken' && ages[1] !== 'taken' && ages[1] === ages[2] && odd.every(w => w !== 'taken'), J([ages, odd]));
  ok('a code taken from another sign-in fails on its verifier (PKCE)', await (async () => { const a = await visit((await okta.start()).url, [okta.idp]), b = await visit((await okta.start()).url, [okta.idp]); return (await why(() => okta.finish({ ...a, code: b.code }))) === 'exchange'; })());
  ok('…and on its nonce where the provider does not check that', await (async () => { const a = await visit((await okta.start()).url, [okta.idp]), b = await visit((await okta.start()).url, [okta.idp]); okta.idp.hostile = { noPkce: true }; const w = await why(() => okta.finish({ ...a, code: b.code })); okta.idp.hostile = {}; return w === 'nonce'; })());

  /* ----------------------------------------------- e: signature and keys ----------------------------------------------- */
  const pem = okta.idp.keys.rsa.publicKey.export({ type: 'spki', format: 'pem' });
  ok('`none` and HS256 (with the client secret, or the public key as its secret) are refused as such, and so is RS512', (await wrong(okta, { alg: 'none' })) === 'alg' && (await wrong(okta, { alg: 'HS256', kid: 'r' + okta.idp.keys.kid })) === 'alg' && (await wrong(okta, { alg: 'HS256', hmac: pem, kid: 'r' + okta.idp.keys.kid })) === 'alg' && (await wrong(okta, { alg: 'RS512' })) === 'alg' && (await wrong(okta, { header: { alg: 'toString' } })) === 'alg' && (await wrong(okta, { header: { alg: undefined } })) === 'alg');
  ok('a token signed by other keys under the provider\'s kid is refused; so is one with claims changed after signing', (await wrong(okta, { key: { ...mockKeys(), kid: okta.idp.keys.kid } })) === 'signature' && (await why(async () => { const [h, , s] = okta.idp.token(okta.idp.claims()).split('.'); return O.readIdToken([h, Buffer.from(J({ sub: 'x' })).toString('base64url'), s].join('.'), okta); })) === 'signature');
  ok('a header that asks for something unknown (`crit`), no kid, or a shape that is not a signed token is refused', (await wrong(okta, { header: { crit: ['b64'], b64: false } })) === 'token' && (await wrong(okta, { kid: null })) === 'kid' && (await why(() => O.readIdToken('a.b', okta))) === 'token' && (await why(() => O.readIdToken('a.b.c.d.e', okta))) === 'token' && (await why(() => O.readIdToken('W10.e30.x', okta))) === 'token');
  const k = await make('oidc'), jw = () => k.idp.hits.jwks;
  await k.go(); await k.go(); const kept = jw();
  k.idp.rotate(); const rotated = await why(() => k.go()), afterRotate = jw(), oldKey = await wrong(k, { key: k.idp.old }), u1 = await wrong(k, { kid: 'made-up' }), u2 = await wrong(k, { kid: 'made-up-2' }), quiet = jw();
  ok('the keys are asked for once and kept; an unknown kid (keys rotated) asks once more, and the sign-in goes on', kept === 1 && rotated === 'taken' && afterRotate === 2, J([kept, rotated, afterRotate]));
  ok('a key the provider took away, and a made-up kid, are refused without asking again within five minutes', oldKey === 'kid' && u1 === 'kid' && u2 === 'kid' && quiet === 2, J([oldKey, u1, u2, quiet]));
  S.testing.skew = 6 * MIN; const u3 = await wrong(k, { kid: 'made-up' }), once6 = jw(), u4 = await wrong(k, { kid: 'made-up' }), still = jw(); S.testing.skew = 25 * 3600e3; await why(() => k.go()); const day = jw(); S.testing.skew = 0;
  ok('…after five minutes an unknown kid asks once again; and the keys are never kept over a day', u3 === 'kid' && u4 === 'kid' && once6 === 3 && still === 3 && day === 4, J([u3, once6, still, day]));
  const h = await make('okta'), hj = () => h.idp.hits.jwks; h.idp.hostile = { jwksHeaders: { 'Cache-Control': 'max-age=1200', Age: '300' } }; await h.go(); S.testing.skew = 14 * MIN; await h.go(); const in14 = hj(); S.testing.skew = 16 * MIN; await h.go(); const in16 = hj(); S.testing.skew = 0;
  ok('a shorter life the provider gives its keys is kept to', in14 === 1 && in16 === 2, J([in14, in16]));
  r = []; for (const cc of ['no-store', 'no-cache', 'max-age=0']) { const t = await make('okta'); t.idp.hostile = { jwksHeaders: { 'Cache-Control': cc } }; await t.go(); S.testing.skew = 4 * MIN; await t.go(); const in4 = t.idp.hits.jwks; S.testing.skew = 6 * MIN; await t.go(); r.push([cc, in4, t.idp.hits.jwks]); S.testing.skew = 0; }
  ok('keys not to be kept at all are kept five minutes, and no longer', r.every(x => x[1] === 1 && x[2] === 2), J(r));
  const mv = await make('okta'); await mv.go(); mv.idp.at.jwks = mv.idp.issuer + '/oauth2/v1/new-keys'; mv.idp.rotate(); mv.meta = await O.discover(mv.setup, { fetcher: mv.fetcher }); const oldAt = await wrong(mv, { key: mv.idp.old }), mvHits = mv.idp.hits.jwks;
  ok('keys kept from an old address are not used once the provider has moved it', oldAt === 'kid' && mvHits === 2 && (await why(() => mv.go())) === 'taken', J([oldAt, mvHits]));
  const f = await make('okta'); await f.go(); f.idp.rotate(); const fj = f.idp.hits.jwks, f1 = await wrong(f, { status: { jwks: 500 } }), f2 = await why(() => f.go()), f3 = f.idp.hits.jwks - fj; S.testing.skew = 6 * MIN; const f4 = await why(() => f.go()); S.testing.skew = 0;
  ok('a provider whose keys cannot be fetched is not asked again at once, and works again after', f1 === 'unreachable' && f2 === 'kid' && f3 === 1 && f4 === 'taken', J([f1, f2, f3, f4]));
  const keyed = async change => { const t = await make('okta'); t.idp.hostile.jwks = t.idp.keys.jwks.map(change); const jwks = t.idp.hostile.jwks; return wrong(t, { jwks }); };
  const small = await make('okta'); small.idp.keys = mockKeys({ bits: 1024 });
  ok('a key for sealing, for another algorithm or shorter than 2048 bits makes no signature', (await keyed(x => ({ ...x, use: 'enc' }))) === 'kid' && (await keyed(x => ({ ...x, key_ops: ['encrypt'] }))) === 'kid' && (await keyed(x => ({ ...x, alg: 'PS256' }))) === 'kid' && (await keyed(x => ({ ...x, alg: 'HS256' }))) === 'kid' && (await why(() => small.go())) === 'kid' && (await keyed(x => x)) === 'taken');
  ok('two keys of one kid: the one that made the signature is found', await (async () => { const t = await make('okta'), o = mockKeys(); const jwks = [{ ...o.jwks[0], kid: 'r' + t.idp.keys.kid }, ...t.idp.keys.jwks]; return (await wrong(t, { jwks })) === 'taken'; })());
  ok('one issuer\'s keys are never read for another\'s', (await O.jwksKey(okta.idp.issuer)) !== (await O.jwksKey(oidc.idp.issuer)) && /^jwks:[\w-]{22}$/.test(await O.jwksKey(okta.idp.issuer)));

  /* ------------------------------------------------------- f: claims ------------------------------------------------------- */
  const each = async (t, list) => { const bad = []; for (const [claims, want] of list) { const got = await claim(t, claims); if (got !== want) bad.push([claims, want, got]); } return bad; };
  const is = (name, bad) => ok(name, bad.length === 0, J(bad));
  is('iss: exactly the issuer', await each(okta, [[{ iss: 'https://evil.example' }, 'iss'], [{ iss: okta.idp.issuer + '/' }, 'iss'], [{ iss: undefined }, 'iss']]));
  is('iss: Google\'s two spellings, pinned as one', [...await each(google, [[{ iss: 'accounts.google.com' }, 'taken'], [{ iss: 'http://accounts.google.com' }, 'iss']]), ...await (async () => { google.idp.hostile = { claims: { iss: 'accounts.google.com' } }; const p = await google.go(); google.idp.hostile = {}; return p.iss === 'https://accounts.google.com' ? [] : [p.iss]; })()]);
  const me = okta.idp.clientId;
  is('aud: this client; with several, azp must be it too', await each(okta, [[{ aud: 'other' }, 'aud'], [{ aud: undefined }, 'aud'], [{ aud: [] }, 'aud'], [{ aud: [me] }, 'taken'], [{ aud: [me, 'other'] }, 'azp'], [{ aud: [me, 'other'], azp: 'other' }, 'azp'], [{ aud: [me, 'other'], azp: me }, 'taken'], [{ azp: 'other' }, 'azp'], [{ aud: [me, 5], azp: me }, 'aud']]));
  is('exp and iat, with five minutes for clocks that differ', await each(okta, [[{ exp: sec() - 310 }, 'exp'], [{ exp: sec() - 280 }, 'taken'], [{ exp: undefined }, 'exp'], [{ exp: String(sec() + 600) }, 'exp'], [{ iat: sec() + 330 }, 'iat'], [{ iat: sec() + 280 }, 'taken'], [{ iat: undefined }, 'iat'], [{ nbf: sec() + 330 }, 'iat']]));
  is('nonce and sub', await each(okta, [[{ nonce: 'x' }, 'nonce'], [{ nonce: undefined }, 'nonce'], [{ sub: undefined }, 'sub'], [{ sub: '' }, 'sub'], [{ sub: 7 }, 'sub'], [{ sub: 'x'.repeat(600) }, 'sub']]));
  is('auth_time: missing, too old (the provider ignored the age) or in the future', [...await each(okta, [[{ auth_time: undefined }, 'auth-time-missing'], [{ auth_time: '5' }, 'auth-time-missing'], [{ auth_time: sec() - 7 * 86400 - 320 }, 'auth-time-old'], [{ auth_time: sec() - 7 * 86400 - 280 }, 'taken'], [{ auth_time: sec() + 330 }, 'auth-time-future']]), ...await each(entra, [[{ auth_time: undefined }, 'auth-time-missing']])]);
  const aatOf = async (t, claims) => { t.idp.hostile = { claims }; const p = await t.go(); t.idp.hostile = {}; return p; };
  const ahead = await aatOf(okta, { auth_time: sec() + 200 });
  ok('a provider\'s clock a little ahead never gives a sign-in later than now', ahead.aat <= now() && now() - ahead.aat < 5000, J(ahead.aat));
  r = []; for (const authTime of [now() - 9 * DAY, now() - 60e3, undefined]) { google.idp.person.authTime = authTime ?? now(); google.idp.hostile = { noAuthTime: !authTime }; let p = null; const w = await why(async () => { p = await google.go(); }); r.push([w, !!p && p.aat === p.flow.at]); } google.idp.hostile = {}; google.idp.person.authTime = now() - 60e3;
  ok('Google cannot be asked to sign a person in again: however old its own session, theirs here counts from this sign-in', r.every(x => x[0] === 'taken' && x[1]), J(r));
  // The address, from the id_token (a provider that puts all of it there) and from userinfo (Okta's thin id_token).
  const unproven = [[{ email_verified: false }, 'email-unverified'], [{ email_verified: 'true' }, 'email-unverified'], [{ email_verified: 1 }, 'email-unverified']];
  const atProven = [[{ email: 'jo@other.example' }, 'domain'], [{ email: 'jo@mail.acme.example' }, 'domain'], [{ email: 'jo@notacme.example' }, 'domain'], [{ email: 'jo@acme.example.evil.example' }, 'domain'], [{ email: 'JO@ACME.EXAMPLE' }, 'taken']];
  const spelt = [[{ email: 'jo@evil.example@acme.example' }, 'email'], [{ email: 'jo@acme.example ' }, 'email'], [{ email: 'jo@acme.example\n' }, 'email'], [{ email: '\u212Aim@acme.example' }, 'email'], [{ email: ['jo@acme.example'] }, 'email'], [{ email: 'jo@acme.example.' }, 'email'], [{ email: 'x'.repeat(250) + '@acme.example' }, 'email']];
  const eachInfo = async (t, list) => { const bad = []; for (const [userinfo, want] of list) { const got = await wrong(t, { userinfo }); if (got !== want) bad.push([userinfo, want, got]); } return bad; };
  const nowhere = [[{ email_verified: undefined }, 'email-unverified'], [{ email: undefined }, 'email']];
  is('any other provider, Google, and Okta by either road: email_verified must be true itself', [...await each(oidc, unproven), ...await each(google, [...unproven, nowhere[0]]), ...await each(okta, unproven), ...await eachInfo(okta, [...unproven, ...nowhere])]);
  is('the address must be at a proven domain exactly: no subdomain, no longer name', [...await each(oidc, atProven), ...await eachInfo(okta, atProven)]);
  is('…and an address: one @, plain letters, nothing around it', [...await each(oidc, spelt), ...await each(google, [nowhere[1]]), ...await eachInfo(okta, spelt)]);
  is('userinfo is believed only about the same person, `sub` for `sub`', await eachInfo(okta, [[{ sub: 'somebody-else' }, 'userinfo'], [{ sub: undefined }, 'userinfo'], [{ sub: [okta.idp.person.sub] }, 'userinfo'], [{ sub: okta.idp.person.sub.toUpperCase() + ' ' }, 'userinfo']]));
  const only = await (async () => { okta.idp.hostile = { userinfo: { iss: 'https://evil.example', aud: 'other', nonce: 'x', auth_time: sec() + 9999, vdex_session_days: 30 } }; const p = await okta.go(); okta.idp.hostile = {}; return p; })();
  ok('…and only for the address: nothing else in it is read', only.iss === okta.idp.issuer && only.days === null && only.aat === Math.floor(okta.idp.person.authTime / 1000) * 1000, J(only));
  const pair = await (async () => { okta.idp.hostile = { claims: { email: 'boss@acme.example' } }; const p = await okta.go(); okta.idp.hostile = {}; return p.email; })();
  ok('the address and its proof are taken from one answer: a verified address never vouches for another in the id_token', pair === 'jo@acme.example', pair);
  const bare = await make('oidc'), asks = () => bare.idp.hits.userinfo; r = [await why(() => bare.go()), asks(), await wrong(bare, { claims: { email: undefined } }), asks(), await wrong(bare, { claims: { nonce: 'x', email: undefined } }), asks()];
  bare.idp.thin = true; r.push(await why(() => bare.go()), asks()); bare.meta = { ...bare.meta, userinfo: null }; r.push(await why(() => bare.go()), asks());
  ok('any other provider with a thin id_token works the same way; userinfo is asked only when something is missing and all else is right, and a provider without one is refused', J(r) === J(['taken', 0, 'taken', 1, 'nonce', 1, 'taken', 2, 'email-unverified', 2]), J(r));
  r = [await wrong(okta, { status: { userinfo: 503 } }), await wrong(okta, { status: { userinfo: 401 } }), await wrong(okta, { status: { userinfo: 302 } }), await wrong(okta, { noAccess: true })];
  ok('userinfo that is down, refuses or redirects, and a sign-in without an access token, let nobody in', J(r) === J(['unreachable', 'userinfo', 'userinfo', 'email-unverified']), J(r));
  ok('a domain check that answers anything but true refuses', (await why(() => okta.go({ finish: { isProvenDomain: () => 'acme.example' } }))) === 'domain' && (await why(() => okta.go({ finish: { isProvenDomain: () => true } }))) === 'taken');
  is('Entra: the setup\'s own tenant; never a personal account or a guest', await each(entra, [[{ tid: crypto.randomUUID() }, 'other-company'], [{ tid: undefined }, 'other-company'], [{ tid: '9188040d-6c67-4c5b-b112-36a304b66dad' }, 'personal-tenant'], [{ idp: 'https://sts.windows.net/x/' }, 'guest'], [{ acct: 1 }, 'guest'], [{ acct: '1' }, 'guest'], [{ acct: 0 }, 'taken']]));
  is('Entra: the email only with xms_edov, else the sign-in name when it is at a proven domain', await each(entra, [[{ xms_edov: false, preferred_username: 'jo@acme.onmicrosoft.example' }, 'email-unverified'], [{ xms_edov: undefined, preferred_username: undefined }, 'email-unverified'], [{ xms_edov: undefined, preferred_username: 'jo_gmail.com#EXT#@acme.example' }, 'email-unverified'], [{ xms_edov: true, email: 'jo@other.example' }, 'domain'], [{ xms_edov: 'false' }, 'taken'], [{ xms_edov: undefined }, 'taken']]));
  const boss = await aatOf(entra, { xms_edov: false, email: 'boss@acme.example' }), proven = await aatOf(entra, { email: 'boss@acme.example' });
  ok('…so an unproven email in the directory never stands in for somebody else', boss.email === 'jo@acme.example' && proven.email === 'boss@acme.example', J([boss.email, proven.email]));
  const edov = []; for (const v of ['false', 'true', 1, '1', {}, [true]]) edov.push((await aatOf(entra, { xms_edov: v, email: 'boss@acme.example' })).email);
  ok('…and xms_edov counts only as true itself, not as a word or a number', edov.every(e => e === 'jo@acme.example'), J(edov));
  is('Google: the Workspace domain in the token, not in the request', await each(google, [[{ hd: 'other.example' }, 'other-company'], [{ hd: undefined }, 'other-company']]));
  is('Auth0: the organisation in the token; SAML\'s missing email_verified is taken', await each(auth0, [[{ org_id: 'org_other' }, 'other-company'], [{ org_id: undefined }, 'other-company'], [{ email_verified: undefined }, 'taken'], [{ email: 'jo@other.example' }, 'domain']]));
  const days = []; for (const v of [1, 7, 30, '14', 0, 31, 7.5, -1, 'week', '007', null, [7]]) days.push((await aatOf(okta, { vdex_session_days: v })).days);
  ok('the company\'s session length: 1 to 30 whole days, as a number or its digits; anything else is as if absent', J(days) === J([1, 7, 30, 14, null, null, null, null, null, null, null, null]), J(days));

  /* ------------------------------------------------------ g: the mix-up ------------------------------------------------------ */
  // Mallory's team A sets up an issuer of its own, which sends no `iss` and passes its visitor on to team B's provider,
  // as team B's client. Both providers are honest to what was registered: B's takes only team B's redirect address.
  const A = await make('oidc'), B = await make('okta'); B.idp.redirects = [O.redirectUri(B.setup.cfg)];
  const onB = change => ({ relay: { url: q => { const u = new URL(B.idp.at.authorize); for (const [key, v] of Object.entries({ ...q, client_id: B.idp.clientId, redirect_uri: O.redirectUri(B.setup.cfg), ...change })) u.searchParams.set(key, v); return u.href; } } });
  const spent = () => A.idp.hits.token + B.idp.hits.token;
  A.idp.hostile = onB({ redirect_uri: O.redirectUri(A.setup.cfg) }); const step1 = await visit((await A.start()).url, [A.idp, B.idp]);
  ok('mix-up, step 1: team B\'s provider does not send anyone to team A\'s redirect address', step1.refused === true && step1.status === 400);
  A.idp.hostile = onB({}); const step2 = await visit((await A.start()).url, [A.idp, B.idp]), s0 = spent(), asA = await why(() => A.finish(step2)), asB = await why(() => B.finish(step2));
  ok('mix-up, step 2: team A\'s state with team B\'s code arrives at team B\'s address, and is refused as either team before any code is sent', !!step2.code && step2.path === B.setup.cfg && step2.iss === undefined && asA === 'mix-up' && asB === 'mix-up' && spent() === s0, J([asA, asB]));
  ok('mix-up, step 3: moved to team A\'s address by hand, the code goes to team A\'s provider at most, never to team B\'s, and signs nobody in', (await why(() => A.finish({ ...step2, path: A.setup.cfg }))) === 'exchange' && B.idp.hits.token === 0);
  const own = await visit((await B.start()).url, [B.idp]), replay = await why(() => B.finish({ ...own, code: step2.code }));
  ok('mix-up, step 4: the victim\'s code replayed on a sign-in started with team B fails on its verifier', replay === 'exchange', replay);
  A.idp.hostile = {};
  ok('…and a state of team A\'s renamed to team B\'s does not open', (await why(async () => B.finish({ ...(await visit((await A.start()).url, [A.idp])), state: B.rid + (await A.start()).state.slice(32), path: B.setup.cfg }))) === 'state');

  /* ------------------------------------------------------ h: in workerd ------------------------------------------------------ */
  if (!fs.existsSync(path.join(NM, 'miniflare'))) { ok('the module runs in workerd (npm ci --prefix cloudflare)', false); return; }
  const esbuild = require(path.join(NM, 'esbuild')), { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  const contents = `import * as O from './cloudflare/org/oidc.mjs';
    const isProvenDomain = d => d === 'acme.example', used = new Set(), once = id => !used.has(id) && !!used.add(id);
    export default { async fetch(request, env) { const b = await request.json(); try {
      if (b.op === 'start') { const setup = { ...(await O.cleanSetup(b.setup, { isProvenDomain })), cfg: await O.newCfg(b.setup.provider, b.setup.clientId) }, meta = await O.discover(setup); return Response.json({ setup, meta, ...(await O.startFlow(env, { rid: b.rid, setup, meta, device: b.device, back: 'web', maxAge: 86400 })) }); }
      return Response.json(await O.finishFlow(env, { ...b.back, setup: b.setup, meta: b.meta, secret: b.secret, once, isProvenDomain }));
    } catch (e) { return Response.json({ why: e.why || String(e) }); } } };`;
  const built = await esbuild.build({ stdin: { contents, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent' });
  const idps = KINDS.map(provider => mockIdp({ provider })), mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: built.outputFiles[0].text, compatibilityDate: '2026-10-01', bindings: env, outboundService: async req => { for (const i of idps) { const res = await i.handle(req); if (res) return res; } return new Response('unexpected', { status: 599 }); } }));
  const call = async body => (await mf.dispatchFetch('https://worker.example/', { method: 'POST', body: JSON.stringify(body) })).json();
  try {
    for (const idp of idps) {
      const s = await call({ op: 'start', setup: idp.setup, rid: rnd(16), device }), b = s.url ? await visit(s.url, [idp]) : null, end = b ? await call({ op: 'finish', setup: s.setup, meta: s.meta, secret: idp.secret, back: b }) : s, twice = b ? await call({ op: 'finish', setup: s.setup, meta: s.meta, secret: idp.secret, back: b }) : s;
      ok(`${idp.provider}: the whole sign-in works in Cloudflare's runtime, once`, end.email === 'jo@acme.example' && end.iss === idp.issuer && twice.why === 'used', J([end, twice]));
    }
    const idp = idps[0], s = await call({ op: 'start', setup: idp.setup, rid: rnd(16), device }); idp.hostile = { alg: 'PS256' }; const ps = await call({ op: 'finish', setup: s.setup, meta: s.meta, secret: idp.secret, back: await visit(s.url, [idp]) });
    idp.hostile = { status: { discovery: 302 } }; const red = await call({ op: 'start', setup: idp.setup, rid: rnd(16), device });
    ok('…PS256 there too, and a redirect is refused, not followed', ps.email === 'jo@acme.example' && red.why === 'unreachable', J([ps, red]));
  } finally { await mf.dispose().catch(() => {}); }
  process.exitCode = 0;
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
