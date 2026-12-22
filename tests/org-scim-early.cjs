// The staff list from a provider (B6, Part C) in specs: the organisation harness (tests/org-harness.cjs), a team with a
// proven domain that lets devices in by hand, its admins' side of the list and its provider's. All of it goes through the
// real Worker; what a team holds of the list is read with POST /_test/scim (tests/org-worker-entry.mjs).
//
//   const S = require('../org-scim-early.cjs');
//   const D = S.resolver(), org = await S.startOrg({ root, vars, limits, outbound: D.handle });
//   const T = await S.team(org, D, 'ada@acme.example');     an Enterprise team that lets devices in by hand and has proven acme.example
//   T.setup('okta'); T.make(); T.revoke(); T.lift(mid, hold); T.hide(body); T.people(query)      the admins' side
//   T.send(method, path, { type, body, token, auth, ip })   the provider's, for tests/org-mock-scim.cjs
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const H = require('./org-harness.cjs');

// Whether the team's own log tells the staff list of someone who goes, and of an admin made a member (team.mjs, scim.mjs
// scimLeft() and scimDemoted()). Until it does, gone() and demote() below ask for it themselves, after the entry; once it
// does they only post the entry, so nothing is done twice.
let tells = { left: false, demoted: false };
function startOrg(options = {}) {
  const text = fs.readFileSync(path.join(options.root || process.env.VDEX_ROOT || path.resolve(__dirname, '..'), 'cloudflare/org/team.mjs'), 'utf8');
  tells = { left: /this\.scimLeft\(/.test(text), demoted: /this\.scimDemoted\(/.test(text) };
  return H.startOrg(options);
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
const inside = (org, tid, body = {}) => org.fetch('/_test/scim', { method: 'POST', body: { tid, ...body } }).then(r => r.body);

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
    // An invitation in another role than a member's, or one that runs out sooner (`ms`: from now).
    async inviteAs(role, address, pages, { ms = 14 * 86400e3 } = {}) {
      const prep = await admin.api('POST', at('/invite/prepare'), { email: address, role }), mid = 'm_' + crypto.randomBytes(12).toString('base64url'), t = org.now();
      const r = await admin.post('invite', { mid, ah: prep.body.ah, pages, exp: t + ms, ...(role === 'member' ? {} : { role }), ...(role === 'guest' ? { until: t + 7 * 86400e3 } : {}) }); if (r.status !== 200) throw new Error('not invited ' + JSON.stringify([prep.body, r.body])); return { mid, ah: prep.body.ah };
    },
    // Someone goes, as the log says it (`op`: remove, uninvite, or lapse once the time of an inviteAs(…, { ms }) is past)
    // → what the team holds of the list then.
    async gone(p, op) { await admin.sync(); const r = await admin.post(op, { mid: p.mid }); if (r.status !== 200) throw new Error('not gone ' + JSON.stringify(r.body)); return T.inside(tells.left ? {} : { left: { mid: p.mid, ah: p.ah, op } }); },
    async promote(mid) {
      await admin.sync(); const { log } = org.K, e = await admin.entry('admins', { mid, admin: true }), next = await log.reduce(admin.state, e), m = admin.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
      for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const r = await admin.api('POST', at('/log'), { prev: admin.state.head, entries: [e], wraps: await admin.wraps(list, next) }); if (r.status !== 200) throw new Error('not promoted ' + JSON.stringify(r.body)); await admin.take([e]);
    },
    async demote(mid) { await admin.sync(); const r = await admin.post('admins', { mid, admin: false, pages: ['bookings'] }); if (r.status !== 200) throw new Error('not demoted ' + JSON.stringify(r.body)); return T.inside(tells.demoted ? {} : { demoted: mid }); },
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
