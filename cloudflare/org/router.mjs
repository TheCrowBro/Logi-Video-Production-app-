// Vdex for Organisations, the server: paths to route names, body size limits, who is asking, and the limits that are
// counted in the Worker's own memory (docs/organisations-design.md §10.2, §10.8, §10.10). The Meter is one object, so
// ordinary requests never ask it: these counts live here, in each copy of the Worker, and a count lost when a copy is
// put away errs toward allowing.
import { PREFIX, ROUTES, LIMITS, FEED, CLINK, LOCK } from '../../js/org/proto.js';
import { now, dayOf, untilTomorrow, limit, Refusal, refuse } from './secrets.mjs';

/* ----------------------------------------------------- paths ----------------------------------------------------- */
// ROUTES is the one list of paths (js/org/proto.js). Which methods each takes, and what it needs:
//   open    no sign-in; limited per requester          token   a valid sign-in token
//   team    a token, and the Team object decides whether its device is in the team
const R = (methods, needs, extra = {}) => ({ methods, needs, ...extra });
const MiB = 1024 * 1024;
export const TABLE = {
  status: R(['GET'], 'none'), price: R(['GET'], 'open'),
  authStart: R(['POST'], 'open'), authVerify: R(['POST'], 'open'), authRefresh: R(['POST'], 'open'),
  authForget: R(['POST'], 'token'), me: R(['GET'], 'token'), teamsCheck: R(['POST'], 'token'),
  teams: R(['POST'], 'token', { max: 256 * 1024 }), join: R(['POST', 'GET'], 'token'),
  buy: R(['GET'], 'open'), noInvites: R(['GET', 'POST'], 'open'), webhook: R(['POST'], 'none', { max: MiB }), admin: R(['POST', 'OPTIONS'], 'none'),
  sync: R(['GET'], 'team'), push: R(['POST'], 'team', { max: LIMITS.pushBytes * 1.4 + 64 * 1024 }),
  log: R(['GET', 'POST'], 'team', { max: MiB }), wraps: R(['POST'], 'team'), wrapRefuse: R(['POST'], 'team'),
  recovery: R(['GET'], 'team'), pack: R(['GET'], 'team'), joins: R(['GET'], 'team'), joinRefuse: R(['POST'], 'team'),
  invitePrepare: R(['POST'], 'team'), inviteResend: R(['POST'], 'team'),
  msg: R(['POST'], 'team', { max: LIMITS.messageSealed * 1.4 + 8 * 1024 }), room: R(['GET'], 'team'), read: R(['POST'], 'team'),
  files: R(['POST'], 'team'), file: R(['GET', 'DELETE'], 'team'), chunk: R(['PUT', 'GET'], 'team', { bulk: true }), fileDone: R(['POST'], 'team'),
  number: R(['POST'], 'team'), ticket: R(['POST'], 'team'), live: R(['GET'], 'ticket'),
  billing: R(['GET'], 'team'), buyTicket: R(['POST'], 'team'), exportAll: R(['GET'], 'team', { bulk: true }), archive: R(['POST'], 'team'), end: R(['POST'], 'team'),
  keep: R(['GET', 'POST'], 'team'), // (B1: keeping.mjs)
  space: R(['GET'], 'team'), // (B1: usage.mjs)
  digest: R(['GET', 'POST'], 'team'), digestOff: R(['GET', 'POST'], 'open'), // (B1: digest.mjs)
  shares: R(['GET', 'POST'], 'team', { max: LIMITS.pushBytes * 1.4 + 64 * 1024 }), // (B2: shares.mjs)
  reseal: R(['POST'], 'team', { max: LIMITS.pushItems * LIMITS.messageSealed * 1.4 + 64 * 1024 }), // (B2: shares.mjs, a booking's messages under its room's key)
  activity: R(['GET', 'POST'], 'team', { max: 2 * MiB }), // (B2: activity.mjs; POST: an admin device's boxes of the key)
  feed: R(['GET', 'POST'], 'team', { max: FEED.bytes * 1.2 + 4096 }), cal: R(['GET', 'HEAD'], 'feed'), // (B4c: feeds.mjs; cal: a calendar app, by the feed's secret address)
  policy: R(['GET', 'POST'], 'team'), // (B6, A3: policy.mjs, the session length)
  handover: R(['GET', 'POST'], 'team'), // (B6: a primary admin's step-down waiting for the heir, team.mjs op_handover)
  domains: R(['GET', 'POST'], 'team'), // (B6, B1: domains.mjs, the team's email domains)
  ssoStart: R(['POST'], 'open', { sso: 1 }), ssoCallback: R(['GET'], 'open', { sso: 1, page: 1 }), ssoFinish: R(['POST'], 'open', { sso: 1 }), // (B6, company sign-in: sso.mjs. sso: counted by ssoLimit(); page: a person's browser asks, so it is answered with a page, never JSON)
  sso: R(['GET', 'POST'], 'team'), // (B6: ssosetup.mjs, the company sign-in's setup)
  scim: R(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], 'scim'), // (B6: scim.mjs scimRoute(), the staff list's provider. It answers everything itself, in SCIM's form; index.mjs hands it the request before any other rule)
  people: R(['GET', 'POST'], 'team'), // (B6: scim.mjs op_people, the admins' side of the staff list)
  lockword: R(['GET', 'POST'], 'team', { max: LOCK.boxes * (LOCK.wordChars + 64) + 1024 }), // (B5d: lockword.mjs, a freelancer's or guest's word on their lock)
  clinks: R(['GET', 'POST'], 'team', { max: CLINK.snapBytes + CLINK.metaSealed + 8192 }), clinkFile: R(['PUT'], 'team', { bulk: true }), client: R(['GET'], 'link'), clientFile: R(['GET', 'HEAD'], 'link'), // (B5a: clinks.mjs; client, clientFile: the client page, by the link's proof)
};
const PARAM = { t: 't_[A-Za-z0-9_-]{22}', mid: 'm_[A-Za-z0-9_-]{16}', fid: '[A-Za-z0-9_-]{1,64}', i: '\\d{1,3}', room: 'g|[bd]\\.[A-Za-z0-9_-]{22}(?:\\.d[1-9][0-9]{0,2})?' }; // General, a booking's room, a department's (B2), a booking's shoot day's (B5b: the server's scopeOfRoom refuses a department's with a day)
PARAM.k = '[A-Za-z0-9_-]{' + FEED.key + '}'; // (a calendar feed's secret: B4c)
PARAM.cid = '[A-Za-z0-9_-]{' + CLINK.id + '}'; // (a client link's id: B5a)
PARAM.cfg = '[0-9a-f]{32}'; // (a company sign-in setup's own redirect address: B6, oidc.mjs newCfg)
PARAM.rid = '[0-9a-f]{32}'; // (a team's routing number: B6, rid.mjs)
PARAM.rest = '(?:/.*)?'; // (the provider's path after it, whatever it is: B6, scim.mjs)
const COMPILED = Object.keys(ROUTES).map(name => {
  const keys = [], re = new RegExp('^' + ROUTES[name].replace(/:([a-z]+)/g, (m, k) => { keys.push(k); return '(' + PARAM[k] + ')'; }) + '$');
  return { name, re, keys };
});
// A path under /org → { name, params }, or null. A path can be a longer route's start (files/:fid and files/:fid/done),
// so every template is tried whole. `rest` is given as it was sent: scim-proto.mjs reads it and answers for one that
// cannot be read (a `%` alone would throw here). No other parameter's pattern takes a `%`.
export function match(pathname) {
  const p = pathname.slice(PREFIX.length) || '/';
  for (const r of COMPILED) { const m = r.re.exec(p); if (m) return { name: r.name, params: Object.fromEntries(r.keys.map((k, i) => [k, k === 'rest' ? m[i + 1] : decodeURIComponent(m[i + 1])])) }; }
  return null;
}

/* ----------------------------------------------------- bodies ----------------------------------------------------- */
// A body over its limit is refused from its Content-Length before it is read; one with no length is read through a
// counter that stops at the limit (§10.8).
export async function readText(request, max = LIMITS.jsonBody) {
  const len = request.headers.get('Content-Length');
  if (len !== null && !(Number(len) <= max)) refuse('too-large');
  if (!request.body) return '';
  const reader = request.body.getReader(), parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.length; if (size > max) { await reader.cancel().catch(() => {}); refuse('too-large'); }
    parts.push(value);
  }
  const all = new Uint8Array(size); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(all); } catch { return refuse('bad-request'); }
}
// A body is taken only as JSON (`Content-Type: application/json`): another site's page can send a text or a form with
// no question asked first, but a browser asks before it sends JSON from another site, and this server never says yes.
export async function readJson(request, max) {
  const text = await readText(request, max);
  if (!text) return {}; // a POST that needs to say nothing (a ticket, an upload finished)
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) refuse('bad-request');
  let v; try { v = JSON.parse(text); } catch { refuse('bad-request'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) refuse('bad-request');
  return v;
}

/* ------------------------------------------------- who is asking ------------------------------------------------- */
// A browser names the page a request comes from: Sec-Fetch-Site, which no page can set, and Origin. A request that
// changes something is taken only from Vdex's own page, or from no page at all (the desktop app's way through, a
// script): so another site cannot make its visitors' browsers ask for codes, each from its own internet address. A
// browser too old to send Sec-Fetch-Site still sends Origin with a POST from another site.
export function crossSite(request, url) {
  const site = request.headers.get('Sec-Fetch-Site'), from = request.headers.get('Origin');
  if (site !== null) return site !== 'same-origin' && site !== 'none';
  return from !== null && from !== url.origin;
}
// Cloudflare puts the visitor's address in CF-Connecting-IP (a visitor cannot set it). An IPv4 address counts as
// itself. An IPv6 address counts by its first 56 bits: one home or server is often given a /56 or a /48 whole, and by
// /64 one /48 would be 65,536 requesters (§22.5).
export function requester(request) {
  const ip = String(request.headers.get('CF-Connecting-IP') || '').trim().toLowerCase().slice(0, 64);
  if (!ip.includes(':')) return ip || '?';
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1); // an IPv4 address written the IPv6 way (::ffff:1.2.3.4)
  const [a, b] = ip.split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  const groups = (b === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]).map(g => parseInt(g, 16) || 0);
  return [groups[0], groups[1], groups[2], (groups[3] || 0) >> 8].map(g => (g || 0).toString(16)).join(':') + '::/56';
}

// What a team's object is told of the one asking: the token's payload, and the team that is asked (`tid`). A company
// sign-in's token carries a `tid` of its own, the one team it is good for (B6): it goes along as `home`, which the
// object checks against itself (team.mjs fetch()). Every call to a team on a person's behalf is made with this, never by
// writing `tid` over the payload's own. `auth`: null for a call nobody signed in for.
export const forTeam = (auth, tid, more = {}) => ({ ...(auth || {}), tid, ...(auth && auth.tid !== undefined ? { home: auth.tid } : {}), ...more });
// Whether a sign-in may ask this route at all, before any handler (B6): a company's token is good for its own team, and
// beside that for what it is in and for joining it. Any other route is closed to it unless it names that team.
export const ownRoute = (auth, name, params) => (auth.tid === undefined ? auth.via !== 'sso' : params.t ? params.t === auth.tid : name === 'me' || name === 'join');

/* ------------------------------------------------ counts in memory ------------------------------------------------ */
// Each map is emptied when it grows past a bound, so a flood of made-up keys cannot fill the Worker's memory.
const bounded = (map, max = 20000) => { if (map.size > max) map.clear(); return map; };
// A requester with no sign-in: 30 requests a minute and 300 a day.
const open = new Map();
export function openLimit(who) {
  const t = now(), day = dayOf(t), minute = Math.floor(t / 60e3);
  let r = bounded(open).get(who); if (!r || r.day !== day) { r = { day, n: 0, minute, m: 0 }; open.set(who, r); }
  if (r.minute !== minute) { r.minute = minute; r.m = 0; }
  if (r.n >= limit('openPerDay')) refuse('busy', { retry: untilTomorrow(t) });
  if (r.m >= limit('openPerMinute')) refuse('busy', { retry: 60e3 - (t % 60e3) });
  r.n++; r.m++;
}
// Company sign-in's three open addresses (B6), counted apart: a whole office signs in from behind one internet address
// on one morning. What does not check there (a state, a hand-back or a proof the server did not make) is counted by
// openLimit() as well, by its handler (sso.mjs), as live() does for a socket without a good ticket.
const ssoOpen = new Map();
export function ssoLimit(who) {
  const t = now(), day = dayOf(t), minute = Math.floor(t / 60e3);
  let r = bounded(ssoOpen).get(who); if (!r || r.day !== day) { r = { day, n: 0, minute, m: 0 }; ssoOpen.set(who, r); }
  if (r.minute !== minute) { r.minute = minute; r.m = 0; }
  if (r.n >= limit('ssoPerDay', 3000)) refuse('busy', { retry: untilTomorrow(t) });
  if (r.m >= limit('ssoPerMinute', 120)) refuse('busy', { retry: 60e3 - (t % 60e3) });
  r.n++; r.m++;
}
// A signed-in device: a bucket of 240 requests refilled 4 a second; chunks and export pages have a bucket of their
// own, 60 a minute, so a big upload cannot starve the rest.
const buckets = new Map();
export function deviceLimit(did, bulk) {
  const t = now(), key = (bulk ? 'b:' : 'd:') + did, size = bulk ? limit('bulkPerMinute') : limit('deviceBurst'), rate = bulk ? limit('bulkPerMinute') / 60e3 : limit('devicePerSecond') / 1e3;
  let b = bounded(buckets).get(key); if (!b) { b = { n: size, at: t }; buckets.set(key, b); }
  b.n = Math.min(size, b.n + Math.max(0, t - b.at) * rate); b.at = t;
  if (b.n < 1) refuse('busy', { retry: Math.ceil((1 - b.n) / rate) });
  b.n -= 1;
}
// Refusals count against the sign-in that earned them, never against a team (SEC-02, and build 1's finding): a removed
// member, or a stranger who has only a team's id, is answered `removed`, `forbidden` or `unauthorised` by the team's
// object 20 times in a day, and after that by the Worker alone, which then does not call the object at all.
const refused = new Map();
const refusedKey = auth => auth.ah + '|' + auth.did;
export function refusedLimit(auth) {
  const r = refused.get(refusedKey(auth)), t = now();
  if (r && r.day === dayOf(t) && r.n >= limit('refusedPerSignInDay')) refuse('busy-day', { retry: untilTomorrow(t) });
}
export function countRefused(auth) {
  const day = dayOf(), key = refusedKey(auth); let r = bounded(refused).get(key);
  if (!r || r.day !== day) { r = { day, n: 0 }; refused.set(key, r); }
  r.n++;
}
// A device its team's object has told `busy-day` (the team's day, the member's quarter, the brake) is told so by the
// Worker for a while after (10 minutes, never past the retry it was given), for that route, without calling the
// object: every call that reaches it is billed. Not a log post, nor one to the staff list: an admin's entries that put a
// team right, and what stops its token or lets somebody back in, are never refused for the day, whatever else was. (Per running copy of the Worker, as every count here: the Cloudflare rate
// limiting rule on /org/* in docs/organisations.md is the bound across them.)
const busy = new Map();
const busyKey = (auth, tid, name, method) => ((name === 'log' || name === 'people') && method !== 'GET' ? '' : auth.did + '|' + tid + '|' + name);
export function busyKnown(auth, tid, name, method) {
  const key = busyKey(auth, tid, name, method), r = key ? busy.get(key) : null, t = now();
  if (r && r.until > t) refuse('busy-day', { retry: r.retry - (t - r.at) });
}
export function busyNoted(auth, tid, name, method, retry) {
  const key = busyKey(auth, tid, name, method), t = now();
  if (key && Number.isFinite(retry) && retry > 0) bounded(busy).set(key, { at: t, retry, until: t + Math.min(retry, limit('busyKeptMs', 10 * 60e3)) });
}
// Join requests, per requester: 3 an hour and 6 a day. Only a request the team had not seen is counted: the same
// device asking again is the same request (§11.4).
const joins = new Map();
export function joinLimit(who, count) {
  const t = now(); let r = bounded(joins).get(who) || [];
  r = r.filter(x => t - x < 86400e3);
  if (r.length >= limit('joinsPerRequesterDay')) refuse('busy', { retry: r[0] + 86400e3 - t });
  const hour = r.filter(x => t - x < 3600e3);
  if (hour.length >= limit('joinsPerRequesterHour')) refuse('busy', { retry: hour[0] + 3600e3 - t });
  if (count) { r.push(t); joins.set(who, r); }
}

/* ------------------------------------------------------ logs ------------------------------------------------------ */
// Errors and refusals only (decisions 19 and 23): one line with the route's name, the error code and the team id.
// Never a line for a request that was answered, a socket frame or a chunk; never an address, a token, a code, a ticket,
// a key, a record or a message. A requester who keeps being refused for being too fast gets one line a minute.
const said = new Map();
export function logRefusal(name, code, tid, who) {
  if (code === 'busy' || code === 'busy-day') {
    const key = name + '|' + code + '|' + (who || ''), minute = Math.floor(now() / 60e3);
    if (bounded(said, 5000).get(key) === minute) return;
    said.set(key, minute);
  }
  (code === 'server' ? console.error : console.warn)('org ' + name + ' ' + code + (tid ? ' ' + tid : ''));
}
export { Refusal };
