// Vdex for Organisations, SCIM's token and transport (B6, Part C; cloudflare/org/scim-proto.mjs), at the module: the
// bearer token is made once, kept as a hash, checked whole, changed over with or without a gap, and taken back with the
// member who made it; bodies are taken as SCIM's own type; every refusal of the server's is said in SCIM's form.
// The routes, the Enterprise gate and the limits by team are the Worker's, tested once it is connected.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const J = v => String(JSON.stringify(v)).slice(0, 600);
const { memoryStore, direct, URN } = require(path.join(REPO, 'tests/org-mock-scim.cjs'));

(async () => {
  const M = await import(path.join(ROOT, 'cloudflare/org/scim-proto.mjs')), { SCIM, ERR } = await import(path.join(ROOT, 'js/org/proto.js'));
  ok('proto: SCIM is 600 requests a minute and 5,000 people a team', J(SCIM) === J({ perMin: 600, users: 5000 }) && Object.isFrozen(SCIM), J(SCIM));
  const T0 = Date.UTC(2026, 11, 22, 9), DAY = 86400e3, bearer = t => 'Bearer ' + t;

  /* ---- made and kept ---- */
  const rid = M.newRid(), other = M.newRid(), a = await M.newToken(rid), b = await M.newToken(rid);
  ok('a routing id is 32 small hex characters, so the address has no underscore', M.RID.test(rid) && rid !== other && !M.RID.test(rid.toUpperCase()) && !M.RID.test(rid + '0'), rid);
  ok('a token names its team\'s routing id and carries 256 random bits', new RegExp('^vsc1\\.' + rid + '\\.[A-Za-z0-9_-]{43}$').test(a.token) && a.token !== b.token, a.token.length);
  ok('…and is made for a routing id only', await M.newToken('t_team').then(() => false, () => true));
  let rec = M.tokenRotate(null, { hash: a.hash, by: 'm_ada', at: T0 });
  ok('the record holds a hash and who made it, never the token', J(rec) === J({ hash: a.hash, by: 'm_ada', at: T0, last: null }) && /^[A-Za-z0-9_-]{43}$/.test(a.hash) && !a.token.includes(a.hash), J(rec));
  ok('…and an admin\'s screen is told no hash', !J(M.tokenShown(rec, T0)).includes(a.hash) && M.tokenShown(rec, T0).by === 'm_ada' && M.tokenShown(null, T0) === null, J(M.tokenShown(rec, T0)));

  /* ---- checked ---- */
  ok('the right token is taken', (await M.tokenCheck(rec, bearer(a.token), rid, T0)) === 'now');
  ok('…whatever the casing of Bearer', (await M.tokenCheck(rec, 'bearer ' + a.token, rid, T0)) === 'now');
  const last = a.token.slice(-1) === 'A' ? 'B' : 'A';
  const wrong = { none: null, empty: '', basic: 'Basic ' + Buffer.from('okta:' + a.token).toString('base64'), bare: a.token, another: bearer(b.token), 'one letter off': bearer(a.token.slice(0, -1) + last), cut: bearer(a.token.slice(0, -1)), longer: bearer(a.token + 'A'), 'two tokens': bearer(a.token + ' ' + a.token), 'the hash itself': bearer('vsc1.' + rid + '.' + a.hash), huge: bearer('x'.repeat(100000)) };
  for (const [name, h] of Object.entries(wrong)) ok('refused: ' + name, (await M.tokenCheck(rec, h, rid, T0)) === null);
  ok('refused at another team\'s address, though the token is whole', (await M.tokenCheck(rec, bearer(a.token), other, T0)) === null);
  ok('refused where a team has no token', (await M.tokenCheck(null, bearer(a.token), rid, T0)) === null && (await M.tokenCheck({}, bearer(a.token), rid, T0)) === null);
  {
    // Time cannot be tested here without guessing, so the code is read: both hashes go whole through same().
    const src = require('fs').readFileSync(path.join(ROOT, 'cloudflare/org/scim-proto.mjs'), 'utf8'), fn = (src.split('export async function tokenCheck')[1] || '').split('\n}')[0];
    ok('both hashes are compared by the constant-time compare alone, before anything is decided', (fn.match(/same\(h, r\.(hash|prev) \|\| NONE\) && !!r\.\1/g) || []).length === 2 && !/h ===|=== h|rid ===/.test(fn), fn);
  }

  /* ---- changed over ---- */
  const c = await M.newToken(rid), over = M.tokenRotate(rec, { hash: b.hash, by: 'm_bea', at: T0 + DAY });
  ok('changed over: the new token is taken, and the old one for 7 days more', (await M.tokenCheck(over, bearer(b.token), rid, T0 + DAY)) === 'now' && (await M.tokenCheck(over, bearer(a.token), rid, T0 + 8 * DAY - 1)) === 'prev');
  ok('…and not after', (await M.tokenCheck(over, bearer(a.token), rid, T0 + 8 * DAY)) === null && (await M.tokenCheck(over, bearer(b.token), rid, T0 + 400 * DAY)) === 'now');
  ok('…which the screen is told until then', M.tokenShown(over, T0 + DAY).prevUntil === T0 + 8 * DAY && !('prevUntil' in M.tokenShown(over, T0 + 9 * DAY)));
  const twice = M.tokenRotate(over, { hash: c.hash, by: 'm_bea', at: T0 + 2 * DAY });
  ok('changed twice: only the one before is still taken', (await M.tokenCheck(twice, bearer(b.token), rid, T0 + 2 * DAY)) === 'prev' && (await M.tokenCheck(twice, bearer(a.token), rid, T0 + 2 * DAY)) === null);
  const now = M.tokenRotate(rec, { hash: b.hash, by: 'm_bea', at: T0, revokeNow: true });
  ok('"revoke now" stops the old token at once', !('prev' in now) && (await M.tokenCheck(now, bearer(a.token), rid, T0)) === null);
  ok('…which is the default when the change follows a removal', !('prev' in M.tokenRotate(rec, { hash: b.hash, by: 'm_bea', at: T0, afterRemoval: true })) && 'prev' in M.tokenRotate(rec, { hash: b.hash, by: 'm_bea', at: T0, afterRemoval: true, revokeNow: false }));

  /* ---- taken back ---- */
  ok('the member who made the token is gone: it goes, and the one before it', M.tokenRevoke(rec, 'm_ada') === null && M.tokenRevoke(over, 'm_bea') === null);
  const half = M.tokenRevoke(over, 'm_ada');
  ok('the member who made the one before is gone: that one goes, today\'s stays', (await M.tokenCheck(half, bearer(a.token), rid, T0 + DAY)) === null && (await M.tokenCheck(half, bearer(b.token), rid, T0 + DAY)) === 'now' && half.by === 'm_bea', J(half));
  ok('anyone else gone changes nothing', M.tokenRevoke(over, 'm_cy') === over && M.tokenRevoke(null, 'm_cy') === null);
  const used = M.tokenUsed(rec, T0 + 5);
  ok('"last used" is kept, written at most once a minute', used.last === T0 + 5 && M.tokenUsed(used, T0 + 60e3) === used && M.tokenUsed(used, T0 + 60005).last === T0 + 60005);

  /* ---- the transport ---- */
  const bad = M.refusalOf('unauthorised');
  ok('a refused token is a 401 in SCIM\'s form, naming Bearer', bad.status === 401 && bad.body.status === '401' && bad.body.schemas[0] === 'urn:ietf:params:scim:api:messages:2.0:Error' && /^Bearer/.test(bad.headers['WWW-Authenticate']) && /^application\/scim\+json/.test(bad.headers['Content-Type']), J(bad));
  ok('without Enterprise it is a 403 (the provider cannot pay)', M.refusalOf('enterprise').status === 403 && ERR.enterprise === 402);
  const busy = M.refusalOf('busy', { retry: 1500 });
  ok('too many requests is a 429 that says when to come back', busy.status === 429 && busy.headers['Retry-After'] === '2', J(busy));
  const all = Object.keys(ERR).map(k => [k, M.refusalOf(k)]);
  ok('every refusal the server has is a SCIM error with words', all.every(([, r]) => r.status >= 400 && r.body.status === String(r.status) && r.body.detail.length > 5) && M.refusalOf('made-up').status === 500, J(all.find(([, r]) => !r.body.detail)));
  const store = memoryStore(), send = direct(M, store), post = (type, body) => send('POST', '/Users', { type, body });
  const one = n => JSON.stringify({ schemas: [URN.user], userName: n + '@studio.example' });
  const types = [];
  for (const [i, t] of ['application/scim+json', 'application/json', 'Application/SCIM+JSON; charset=utf-8', 'application/json;charset=UTF-8'].entries()) types.push((await post(t, one('p' + i))).status);
  ok('a body is taken as application/scim+json and application/json', types.every(s => s === 201), J(types));
  const not = []; for (const t of ['', 'text/plain', 'application/jsonp', 'application/x-www-form-urlencoded']) not.push((await post(t, one('q'))).status);
  ok('…and as nothing else (415)', not.every(s => s === 415) && store.rows.size === 4, J(not));
  const broken = await post('application/scim+json', '{"userName":');
  ok('a body that is not JSON is invalidSyntax', broken.status === 400 && broken.body.scimType === 'invalidSyntax', J(broken));
  ok('every answer says application/scim+json and no-store', send.trace.every(r => r.headers['content-type'].startsWith('application/scim+json') && r.headers['cache-control'] === 'no-store'));
  const src = require('fs').readFileSync(path.join(ROOT, 'cloudflare/org/scim-proto.mjs'), 'utf8');
  ok('the module stores, sends and logs nothing itself', !/\b(fetch|console|env|sql)\b\s*[.(]/.test(src));
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
