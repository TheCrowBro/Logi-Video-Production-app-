// The staff list from a provider (B6, Part C) in specs: the organisation harness (tests/org-harness.cjs) with
//   POST /_test/scim-team   { tid, left?: { mid, ah, op }, demoted?: mid, forget?, late?: id } → { rows, kv }: what the team's own files ask of
//                      cloudflare/org/scim.mjs as someone goes, as an admin becomes a member and as the team ends; and
//                      what the team holds of the list. `late`: a row read once and written, written again and deleted
//                      as it was read, and written once more with the token switched off meanwhile → `late`, the answers
// and, while cloudflare/org/index.mjs does not name scimRoute, with scim.mjs joined to the Worker here: its tables, its
// operations, the provider's address and GET and POST /org/t/:t/people. Once index.mjs does, only that address is added.
//
//   const S = require('../org-scim-early.cjs');
//   const D = S.resolver(), org = await S.startOrg({ root, vars, limits, outbound: D.handle });
//   const T = await S.team(org, D, 'ada@acme.example');     an Enterprise team that lets devices in by hand and has proven acme.example
//   T.setup('okta'); T.make(); T.revoke(); T.lift(mid, hold); T.hide(body); T.people(query)      the admins' side
//   T.send(method, path, { type, body, token, auth, ip })   the provider's, for tests/org-mock-scim.cjs
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const REPO = path.resolve(__dirname, '..'), H = require('./org-harness.cjs');

const SEAM = `
import { scimOps as scimOps_, SCIM_TABLES as scimTables_ } from '../cloudflare/org/scim.mjs';
const scimFetch_ = RealTeam.prototype.fetch;
RealTeam.prototype.fetch = async function (request) {
  if (new URL(request.url).pathname !== '/_scim') return scimFetch_.call(this, request);
  const b = await request.json(); this.tid = b.tid;
  if (b.left) this.state.storage.transactionSync(() => this.scimLeft(b.left.mid, b.left.ah, b.left.op));
  if (b.demoted) { const after = []; this.state.storage.transactionSync(() => this.scimDemoted(b.demoted, after)); for (const f of after) f(); }
  if (b.forget) this.scimForget();
  let late; if (b.late) {
    const rec = this.kv('scim'), s = this.scimStore({ rid: this.kv('rid'), hash: rec.hash }), r = await s.get(b.late), f = { key: r.u.userName.toLowerCase(), address: '', was: '', change: '', moved: false }, u = externalId => ({ ...r.u, externalId });
    late = [await s.save(r, u('one'), f), await s.save(r, u('two'), f), await s.remove(r, f)]; const now = await s.get(b.late); this.put('scim', null);
    late.push(await s.save(now, u('three'), f).catch(e => ({ code: e.code }))); this.put('scim', rec);
  }
  const t = tables(this), kv = k => { const r = rows(this, 'SELECT v FROM kv WHERE k = ?', k)[0]; return r ? JSON.parse(r.v) : null; };
  return json({ rows: t.includes('scim_users') ? rows(this, 'SELECT * FROM scim_users ORDER BY at, id') : [], kv: Object.fromEntries(['scim', 'scimOff', 'scimAt', 'scimSet', 'scimMiss', 'held', 'told', 'rid'].map(k => [k, kv(k)])), counted: this.daily().n, ...(late ? { late } : {}) });
};
const scimTest_ = async (request, env) => { const b = await request.json(); return stubOf(env, 'TEAM', b.tid).fetch('https://object/_scim', { method: 'POST', body: JSON.stringify(b) }); };
`;
const WIRING = `
import { scimRoute as scimRoute_ } from '../cloudflare/org/scim.mjs';
import { requester as scimWho_, forTeam as scimFor_, readJson as scimJson_ } from '../cloudflare/org/router.mjs';
import { bearer as scimBearer_ } from '../cloudflare/org/auth.mjs';
import { modeOf as scimMode_, no as scimNo_, reply as scimReply_ } from '../cloudflare/org/secrets.mjs';
Object.assign(RealTeam.prototype, scimOps_);
const scimIndexes_ = RealTeam.prototype.indexes;
RealTeam.prototype.indexes = function (...a) { const out = scimIndexes_.apply(this, a); for (const q of scimTables_) this.sql.exec(q); return out; };
const scimWired_ = async (request, env) => {
  const url = new URL(request.url), s = /^\\/org\\/scim\\/v2\\/([0-9a-f]{32})((?:\\/.*)?)$/.exec(url.pathname), p = /^\\/org\\/t\\/(t_[A-Za-z0-9_-]{22})\\/people$/.exec(url.pathname), mode = scimMode_(env);
  if (!s && !p) return null;
  if (mode === 'off') return scimNo_('not-ready');
  if (s) return scimRoute_(request, env, { params: { rid: s[1], rest: s[2] }, url, who: scimWho_(request), mode });
  const auth = await scimBearer_(request, env); if (!auth) return scimNo_('unauthorised');
  const x = scimFor_(auth, p[1]), rd = request.headers.get('X-Org-Reads'); if (rd !== null) x.reads = Number(rd);
  const r = await team(env, p[1], 'people', { x, b: request.method === 'POST' ? await scimJson_(request) : {}, p: { t: p[1], ...Object.fromEntries(['after', 'id'].map(k => [k, url.searchParams.get(k)]).filter(([, v]) => v !== null)) } });
  return scimReply_(r.body, r.status);
};
`;
// The harness reads its Worker's entry before it first waits for anything, so for that long it is given a longer one.
function startOrg(options = {}) {
  const root = options.root || process.env.VDEX_ROOT || REPO, entry = path.join(__dirname, 'org-worker-entry.mjs'), real = fs.readFileSync;
  const wired = /scimRoute/.test(real(path.join(root, 'cloudflare/org/index.mjs'), 'utf8'));
  const last = 'return worker.fetch(request, env, ctx);';
  fs.readFileSync = function (file, ...a) {
    const text = real.call(fs, file, ...a); if (path.resolve(String(file)) !== entry) return text;
    if (!text.includes(last)) throw new Error('org-worker-entry.mjs no longer ends as org-scim-early.cjs expects');
    return text.replace(last, () => `if (url.pathname === '/_test/scim-team') return scimTest_(request, env);\n    ${wired ? '' : 'const early = await scimWired_(request, env); if (early) return early;\n    '}${last}`)
      .replace("if (url.pathname.startsWith('/_test/'))", "if (url.pathname.startsWith('/_test/') && url.pathname !== '/_test/scim-team')") + SEAM + (wired ? '' : WIRING);
  };
  try { return H.startOrg(options); } finally { fs.readFileSync = real; }
}
// The resolver domain proof asks: every name in `txt` has that text.
function resolver() {
  const txt = new Map();
  return { txt, handle: async request => {
    const u = new URL(request.url); if (u.hostname !== 'cloudflare-dns.com') return undefined;
    const name = u.searchParams.get('name'), got = txt.get(name);
    return new Response(JSON.stringify(got ? { Status: 0, Question: [{ name, type: 16 }], Answer: [{ name, type: 16, TTL: 300, data: '"' + got + '"' }] } : { Status: 3, Question: [{ name, type: 16 }] }), { headers: { 'Content-Type': 'application/dns-json' } });
  } };
}
const inside = (org, tid, body = {}) => org.fetch('/_test/scim-team', { method: 'POST', body: { tid, ...body } }).then(r => r.body);

async function team(org, D, email, { strict = true, domain = email.split('@')[1] } = {}) {
  const { proto } = org.K, admin = await org.person(email); admin.reads = proto.ADMINS_READS;
  await admin.signIn('start'); const made = await admin.startTeam(); if (made.status !== 201) throw new Error('no team ' + JSON.stringify(made.body));
  const at = p => '/t/' + T.tid + p;
  const T = {
    org, admin, tid: admin.tid, token: null, was: 0, rid: null,
    people: (query = '', by = admin) => by.api('GET', at('/people' + query)),
    post: (body, by = admin) => by.api('POST', at('/people'), body),
    sign: async (purpose, said, by = admin, time = org.now()) => ({ at: time, sig: await by.dev.sign(purpose, { t: T.tid, ...said, at: time }) }),
    setup: (provider = 'okta', by = admin) => T.post({ do: 'setup', provider }, by).then(r => { if (r.body.base) T.rid = r.body.base.split('/').pop(); return r; }),
    newToken: () => 'vsc1.' + T.rid + '.' + crypto.randomBytes(32).toString('base64url'),
    // A token as the app makes one: { r, token, body }; the team's own (`T.token`) is the last that was taken.
    async make({ by = admin, was = T.was, revokeNow = false, token = T.newToken(), time } = {}) {
      const hash = crypto.createHash('sha256').update(token).digest('base64url'), said = { do: 'make', hash, was, revokeNow }, body = { ...said, ...(await T.sign('policy', { scim: said }, by, time)) }, r = await T.post(body, by);
      if (r.status === 200) { T.token = token; T.was = r.body.token.at; } return { r, token, body };
    },
    async revoke({ by = admin, was = T.was, time } = {}) { const said = { do: 'revoke', was }; const r = await T.post({ ...said, ...(await T.sign('policy', { scim: said }, by, time)) }, by); if (r.status === 200) { T.was = 0; } return r; },
    async lift(mid, hold, { by = admin, time } = {}) { return T.post({ do: 'lift', mid, hold, ...(await T.sign('scimLift', { mid, hold }, by, time)) }, by); },
    hide: (body, by = admin) => T.post({ do: 'hide', ...body }, by),
    inside: body => inside(org, T.tid, body),
    // The answer in the form tests/org-mock-scim.cjs reads. `auth`: the whole header in place of the token's.
    async send(method, p, { type, body, token = T.token, auth, ip = '10.77.0.1', rid = T.rid, ...more } = {}) {
      const r = await org.fetch('/org/scim/v2/' + rid + p, { method, body, ip, headers: { ...(auth === null ? {} : { Authorization: auth !== undefined ? auth : 'Bearer ' + token }), ...(type ? { 'Content-Type': type } : {}) }, ...more });
      return { status: r.status, headers: r.headers && r.headers.entries ? Object.fromEntries(r.headers) : r.headers, body: r.body === '' ? null : r.body, cut: r.cut };
    },
    async prove(name) {
      const sign = async d => { const time = org.now(); return { do: d, domain: name, at: time, sig: await admin.dev.sign('policy', { t: T.tid, domains: { do: d, domain: name }, at: time }) }; };
      const a = await admin.api('POST', at('/domains'), await sign('add')); D.txt.set('_vdex-challenge.' + name, a.body.domains[name].record.text);
      const r = await admin.api('POST', at('/domains'), { do: 'check', domain: name }); if (r.status !== 200) throw new Error('not proven ' + JSON.stringify(r.body));
    },
    // An invitation in another role than a member's.
    async inviteAs(role, address, pages) {
      const prep = await admin.api('POST', at('/invite/prepare'), { email: address, role }), mid = 'm_' + crypto.randomBytes(12).toString('base64url'), t = org.now();
      const r = await admin.post('invite', { mid, ah: prep.body.ah, pages, exp: t + 14 * 86400e3, role, ...(role === 'guest' ? { until: t + 7 * 86400e3 } : {}) }); if (r.status !== 200) throw new Error('not invited ' + JSON.stringify([prep.body, r.body])); return { mid, ah: prep.body.ah };
    },
    // Someone goes as the log says it (`op`: uninvite, remove), and scim.mjs is told. `told`: what it is told, when that is
    // another thing (lapse: the server's clock would have to move two weeks).
    async gone(p, op, told = op) { await admin.sync(); const r = await admin.post(op, { mid: p.mid }); if (r.status !== 200) throw new Error('not gone ' + JSON.stringify(r.body)); return T.inside({ left: { mid: p.mid, ah: p.ah, op: told } }); },
    async promote(mid) {
      await admin.sync(); const { log } = org.K, e = await admin.entry('admins', { mid, admin: true }), next = await log.reduce(admin.state, e), m = admin.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
      for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const r = await admin.api('POST', at('/log'), { prev: admin.state.head, entries: [e], wraps: await admin.wraps(list, next) }); if (r.status !== 200) throw new Error('not promoted ' + JSON.stringify(r.body)); await admin.take([e]);
    },
    async demote(mid) { await admin.sync(); const r = await admin.post('admins', { mid, admin: false, pages: ['bookings'] }); if (r.status !== 200) throw new Error('not demoted ' + JSON.stringify(r.body)); return T.inside({ demoted: mid }); },
    // Someone in the team: invited, and joined. { mid, ah, …person }
    async member(address, pages = ['bookings'], { role = '' } = {}) {
      const inv = role ? await T.inviteAs(role, address, pages) : await admin.invite(address, pages), p = await org.person(address); p.reads = proto.ADMINS_READS;
      await p.signIn('join'); await p.join(T.tid, inv.mid); await admin.sync(); await admin.admit(p.req, 'admin'); await p.joined(); await p.sync(); p.mid = p.mid || inv.mid; return p;
    },
  };
  await org.hooks({ ent: true });
  if (domain) await T.prove(domain);
  if (strict) { const r = await admin.post('settings', { admit: 'strict' }); if (r.status !== 200) throw new Error('not strict ' + JSON.stringify(r.body)); }
  return T;
}
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 5000, startCodesPerRequesterDay: 5000, codesPerTrialTeamDay: 5000, codesPerAddressDay: 1000, codesPerAddressHour: 1000, joinsPerRequesterHour: 5000, joinsPerRequesterDay: 5000, openPerMinute: 50000, openPerDay: 500000, deviceBurst: 5000, scimSayMs: 60 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
module.exports = { startOrg, resolver, team, inside, ROOMY, VARS };
