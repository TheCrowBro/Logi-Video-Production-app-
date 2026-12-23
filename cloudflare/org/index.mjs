// Vdex for Organisations, the server: everything under /org (docs/organisations-design.md §4.3, §10, §17, §25.16).
// cloudflare/worker.mjs hands every /org request to handleOrg() and exports the three objects from here. The server
// holds a team's data sealed on its devices and can never read it; what it checks, it checks in team.mjs.
//
// While the Worker's ORG variable is unset this file answers and does nothing else: /org/status says { mode: 'off' },
// every other address 503 not-ready; no object is made, nothing is stored, no secret is read (§17).
//
// As built, where §10.2 left a detail open (track D2 builds js/org/api.js against these):
//   X-Org-Head: <n>     a device sends its own verified log head with any team request. `removed` and `ended` answers
//                       then carry { head, log, more }: the entries since that head (a removed device: up to the entry
//                       that took it out, and GET …/log serves it no further). Without the header: from the genesis
//   sync                the cursor is the server's own text (never read by a device). The answer also has `c`, the
//                       team's change counter, which `hello` and `sync` frames carry, and for the admin `notes` and
//                       `refusals`. `log` is the entries after X-Org-Head (or after the cursor's own mark)
//   auth/verify         the body carries `at` beside `proof`; the proof is over the email exactly as sent
//   auth/start          `terms` is needed for `start` and `join` only
//   teams               the body may carry `email`, the admin's own address (checked against the token), for notices
//   join                POST may carry `email`, the joiner's own address, for the one new-device notice; GET takes
//                       ?tid= (else the address's team and invitations are asked) and ?from= for a long log
//   log (POST)          { head } and, with an invitation's `mail`, mail: 'sent' | 'cap'. A body of at most 1 MiB
//   wraps               { taken, refused }; wraps/refuse also takes the admin's { clear: { by: <mid>, to: <mid> } }
//   recovery, pack      ?from= pages a long log ({ head, log, more })
//   room                a page is newest first
//   end                 the code is one asked for with purpose `forget`
import { ERR, PROTO_V, ORG_TERMS_VERSION, PREFIX, QUOTA, LIMITS, seatsOf } from '../../js/org/proto.js';
import { modeOf, appsOf, ready, reply, no, Refusal, refuse, team, readTicket, stubOf } from './secrets.mjs';
import { TABLE, match, requester, crossSite, readJson, openLimit, ssoLimit, forTeam, ownRoute, deviceLimit, refusedLimit, countRefused, logRefusal, busyKnown, busyNoted } from './router.mjs';
import { digestOff } from './digest.mjs';
import { calFeed } from './feeds.mjs'; // (B4c: a calendar feed's public address)
import { clientGet, putClinkFile } from './clinks.mjs'; // (B5a: a client link's public address, and its files' uploads)
import { bearer, checkSite, authStart, authVerify, authRefresh, authForget, noInvites, me, teamsCheck, teamsStart, join } from './auth.mjs';
import { ssoStart, ssoCallback, ssoFinish } from './sso.mjs'; // (B6: company sign-in's open routes)
import { scimRoute } from './scim.mjs'; // (B6: the staff list a company's provider keeps)
import { madeBy } from './policy.mjs';
import { ssoPage } from './mail.mjs';
import { putChunk, getChunk, fileState, fileDone } from './files.mjs';
export { Team } from './team.mjs';
import { geoOf } from './check.mjs';
export { Mailbox } from './mailbox.mjs';
export { Meter } from './meter.mjs';

/* ------------------------------------------- where S1 and S2 meet (§25.16) ------------------------------------------- */
// S1's code calls S2's through this one object. Below are S1's stand-ins: every team is on trial with no end, nothing
// is ever read-only, and the routes that sell answer not-ready. S2 replaces them in its marked block, by assigning to
// `hooks` (Object.assign(hooks, { … })), and changes nothing else in S1's files.
//   team            what team.mjs's face() gives: { tid, env, now(), state (the log's state), made ({ at, place, trial,
//                   why: 'free' | 'used' | 'full' }), kv.get/put (S2's own keys in the team's storage), counts() →
//                   { members, invitations }, usage() → { text, files }, broadcast(frame, pred), billingChanged() (a
//                   `bill` frame to every socket), setAlarm(at), queueMail(kind, data) (to the admin), adminAddress(),
//                   ticket(kind, id, exp), destroy({ keepLog }), sql, object }
//   billing(team, { admin }) → §12.5's state; members get it without Stripe's ids
//   deviceBilling(team, { admin, store }) → what a device is shown of it, on every road (a pull, `hello`, a `bill` frame,
//                   a start's answer, GET billing): with `sell`; Stripe's ids only on an admin's device outside a store app
//   mayWrite(team, mid) → true | 'read-only' | 'over-seats'      maySeat(team) → true | 'seats' | 'over-seats' | 'read-only'
//   quota(team) → { text, files, requestsDay }
//   onStart(team, { trial })       a team was made: `trial` says whether it took a free trial's place
//   onSale(env) → whether anything can be bought: while not, the alarm runs no billing deadline (it notes a pause)
//   onAlarm(team, now, { paused }) → the next time S2 wants the alarm, or null. `paused`: milliseconds the server was
//                                   closed since the alarm last ran open (add them to every deadline, §10.11)
//   onUnsold(team, now) → the same, in place of onAlarm while nothing is on sale: what is not a deadline goes on
//   call(team, name, body, me)     runs inside the team's object for a route of S2's: info.hook(name, body, auth)
//   mail(team, kind, data) → { subject, text, html } for a queued notice of S2's kinds
//   routes[name](request, env, ctx, info) → Response, for buy, buyTicket, billing, webhook, admin and price.
//     info = { url, params, auth (a token's payload, or null), who (the requester), mode,
//              hook(name, body, auth: 'admin' | 'device' | '') → { status, body } from call() inside the team's object }
const notReady = () => no('not-ready');
export const hooks = {
  billing: team => { const c = team.counts(); return { state: 'trial', trialEnds: null, seats: seatsOf(0), members: c.members, invitations: c.invitations }; },
  deviceBilling: (team, o) => ({ ...hooks.billing(team, o), sell: false }),
  mayWrite: () => true,
  isEnterprise: () => false, // (B6) whether the team is on Enterprise: S2's billing says
  maySeat: team => { const c = team.counts(); return c.members + c.invitations < seatsOf(0) ? true : 'seats'; },
  quota: () => ({ text: QUOTA.trial.text, files: QUOTA.trial.files, requestsDay: LIMITS.requestsDay.trial }),
  onStart: () => {}, onAlarm: () => null, onUnsold: () => null, onSale: () => true, call: notReady, mail: null,
  routes: { buy: notReady, buyTicket: notReady, billing: notReady, webhook: notReady, admin: notReady, price: notReady },
};

/* ---- org: S2 ---- */
// Billing and time (§12, §10.11, §10.12): the Payment Links, tickets and the webhook (billing.mjs), the notices' words
// and days (notices.mjs), what the alarm does for a team's deadlines (alarms.mjs) and the owner's tools (admin.mjs).
// `call` runs inside a team's own object, and only for the names below: no route hands it a name of a device's choosing.
import { billing, deviceBilling, mayWrite, maySeat, quota, calls, price, buy, buyTicket, billingRoute, webhook, onEnd, onEnded, dropEnded, onWindDown, forget, shop, isEnterprise } from './billing.mjs';
import { onStart, onAlarm, onUnsold } from './alarms.mjs';
import { mail } from './notices.mjs';
import { admin, adminCall } from './admin.mjs';
const CALLS = { __proto__: null, ...calls, admin: adminCall }; // the names are this track's own: only billing.mjs and admin.mjs call in
Object.assign(hooks, {
  billing, deviceBilling, mayWrite, maySeat, quota, onStart, onAlarm, mail,
  isEnterprise, // (team) → whether it is on Enterprise now (B6): every Enterprise-only route refuses `enterprise` without it
  onUnsold, // (team, now) → when it is next wanted, or null: while nothing is on sale, the cancellations already decided are still made
  onSale: env => shop(env).sells('base'), // (env): something can be bought; while nothing can, no billing deadline runs (team.mjs tick())
  onEnd, // (team, body of POST /t/:t/end) → { all, done, left, none }: the admin is deleting the team; S1's op_end asks once the `end` entry has passed every test and the team is `ending`, outside its queue, before it takes the entry. A refusal, or `left` not empty, keeps the team
  onEndFailed: dropEnded, // (team): the end failed and the team stays: the cancellations it decided, and has not made, are taken back
  onEnded, // (team, what onEnd answered): in the queue, once the log has taken the `end` entry, before the team's data goes
  onWindDown, // (team) → { all, left }: the owner's wind-down (admin.mjs): every subscription of the team cancelled at Stripe; `left`: those Stripe did not answer about (the alarm comes back for them)
  onGone: forget, // (team): a team the wind-down deleted is forgotten by billing's own memory
  call: (team, name, body, me) => CALLS[name](team, body, me),
  routes: { buy, buyTicket, billing: billingRoute, webhook, admin, price },
});
/* ---- end org: S2 ---- */

/* ------------------------------------------------------ status ------------------------------------------------------ */
// What ORG says, once the secrets and bindings it needs are there (without them organisations stay off).
export async function orgMode(env) { const m = modeOf(env); return m === 'off' || (await ready(env)) ? m : 'off'; }
// The one member the licence's status answer gains, and only while ORG is `on` (§4.4): otherwise that answer is byte
// for byte what it was.
export async function orgStatus(env) { return modeOf(env) === 'on' && (await ready(env)) ? { mode: 'on', apps: appsOf(env) } : null; }
const STATUS_HEADERS = { 'Cache-Control': 'public, max-age=300' };
// The refusals that count towards a sign-in's day (router.mjs countRefused). Not a session that ran out, nor one that must be
// a company's (`unauthorised`, why `session` or `sso`; B6): a tab left open keeps asking, and would use up the day of the
// good sign-in that follows on the same device. Nor that of someone the staff list has locked out (why `held`), who would
// still be shut out for the day once let back in.
const counts = (code, why) => why !== 'held' && (['removed', 'forbidden', 'not-invited'].includes(code) || (code === 'unauthorised' && why !== 'session' && why !== 'sso'));
const WHILE_CLOSED = ['authStart', 'authVerify', 'authForget', 'end', 'admin'];

/* ------------------------------------------------- team routes ------------------------------------------------- */
// The route's name → the operation in the team's object, and what the address carries for it.
const query = (url, names) => Object.fromEntries(names.map(n => [n, url.searchParams.get(n)]).filter(([, v]) => v !== null));
const TEAM_OPS = {
  sync: { op: 'sync', q: ['since'] }, push: { op: 'push' }, wraps: { op: 'wraps' }, wrapRefuse: { op: 'wrapRefuse' },
  recovery: { op: 'recovery', q: ['from'] }, pack: { op: 'pack', q: ['from'] }, joins: { op: 'joins' }, joinRefuse: { op: 'joinRefuse' },
  invitePrepare: { op: 'invitePrepare' }, inviteResend: { op: 'inviteResend' }, msg: { op: 'msg' }, room: { op: 'room', q: ['before', 'limit', 'unkeyed', 'after'] }, read: { op: 'read' },
  files: { op: 'files' }, number: { op: 'number' }, ticket: { op: 'ticket' }, exportAll: { op: 'exportAll', q: ['cursor'] }, archive: { op: 'archive' }, end: { op: 'end' },
  keep: { op: 'keep' }, // (B1: keeping.mjs)
  space: { op: 'space' }, // (B1: usage.mjs)
  digest: { op: 'digest' }, // (B1: digest.mjs)
  shares: { op: 'shares', q: ['since', 'all'] }, // (B2: shares.mjs)
  reseal: { op: 'reseal' }, // (B2: shares.mjs)
  activity: { op: 'activity', q: ['before', 'limit'] }, // (B2: activity.mjs)
  feed: { op: 'feed' }, // (B4c: feeds.mjs)
  clinks: { op: 'clinks' }, // (B5a: clinks.mjs)
  lockword: { op: 'lockword' }, // (B5d: lockword.mjs)
  handover: { op: 'handover' }, // (B6: team.mjs)
  policy: { op: 'policy' }, // (B6, A3: policy.mjs)
  domains: { op: 'domains' }, // (B6, B1: domains.mjs)
  sso: { op: 'sso' }, // (B6: ssosetup.mjs)
  people: { op: 'people', q: ['after', 'id'] }, // (B6: scim.mjs)
};
async function teamRoute(request, env, ctx, name, params, auth, url) {
  const x = forTeam(auth, params.t), head = request.headers.get('X-Org-Head');
  if (head !== null && /^\d{1,9}$/.test(head)) x.head = Number(head); // the device's own log head: the answer carries the entries since
  const rd = request.headers.get('X-Org-Reads'); if (rd !== null && /^\d{1,2}$/.test(rd)) x.reads = Number(rd); // what the device's Vdex reads: the device lock rule keeps one from before it out (B5d)
  x.geo = geoOf(request); // the request's country and region, for the weekly licence check (check.mjs)
  if (name === 'chunk') return request.method === 'PUT' ? putChunk(request, env, x, params) : getChunk(env, x, params);
  if (name === 'file' && request.method === 'GET') return fileState(env, x, params);
  if (name === 'fileDone') return fileDone(env, x, params);
  if (name === 'clinkFile') return putClinkFile(request, env, x, params); // (B5a)
  let op, p = { ...params };
  if (name === 'file') op = 'fileDelete';
  else if (name === 'log') { op = request.method === 'GET' ? 'logGet' : 'logPost'; Object.assign(p, query(url, ['from'])); }
  else { op = TEAM_OPS[name].op; Object.assign(p, query(url, TEAM_OPS[name].q || [])); }
  const b = request.method === 'POST' ? await readJson(request, TABLE[name].max) : {};
  const r = await team(env, params.t, op, { x, b, p });
  // The team's own mark on a refusal to a caller that is none of its devices: counted like `forbidden`, and not passed on.
  if (r.status >= 400 && r.body && r.body.stranger === true) { delete r.body.stranger; countRefused(auth); }
  return reply(r.body, r.status);
}
// GET /org/t/:t/live?k=: the ticket's signature, team and time are checked here, before the team's object is touched,
// so a socket without one costs the team nothing (SEC-05).
// A request without a good ticket is a request with no sign-in, and counts against the requester like any other; one
// with a ticket does not, so a whole office behind one internet address can open its sockets again at one moment.
async function live(request, env, params, url, who) {
  const v = await readTicket(env, 'live', url.searchParams.get('k') || '');
  if (!v || v.t !== params.t || typeof v.did !== 'string' || typeof v.id !== 'string') { openLimit(who); refuse('unauthorised'); }
  if (request.headers.get('Upgrade') !== 'websocket') refuse('unauthorised');
  const headers = new Headers(request.headers); headers.set('x-org', JSON.stringify({ tid: params.t, did: v.did, id: v.id, kind: typeof v.kind === 'string' ? v.kind : '', geo: geoOf(request), ...(Number.isInteger(v.rd) ? { rd: v.rd } : {}), ...(Number.isInteger(v.aat) ? { aat: v.aat } : {}), ...madeBy(v) })); // the kind of the sign-in it was asked under, and how it was made (policy.mjs)
  return stubOf(env, 'TEAM', params.t).fetch(new Request('https://object/live', { headers }));
}

/* ------------------------------------------------------ handleOrg ------------------------------------------------------ */
export async function handleOrg(request, env, ctx) {
  const url = new URL(request.url), found = url.pathname === PREFIX ? null : match(url.pathname), name = found ? found.name : '', params = found ? found.params : {};
  const mode = modeOf(env), who = requester(request);
  let auth = null;
  // (page: an address a person's browser is sent to is answered with a page. Only while organisations are off or not
  // ready is it the same dark answer as everywhere.)
  const refusal = (code, extra) => { logRefusal(name || 'none', code, params.t, who); if (auth && counts(code, extra && extra.why)) countRefused(auth); return name && TABLE[name].page && code !== 'not-ready' ? ssoPage(ERR[code] || 500) : no(code, extra); };
  try {
    if (name === 'status' && request.method === 'GET') {
      const m = await orgMode(env);
      return m === 'off' ? reply({ mode: 'off' }, 200, STATUS_HEADERS) : reply({ mode: m, apps: appsOf(env), v: PROTO_V, min: PROTO_V, terms: ORG_TERMS_VERSION, ...(checkSite(env) ? { check: checkSite(env) } : {}) }, 200, STATUS_HEADERS);
    }
    // Stripe's events are taken in whatever ORG says, so no payment, refund or cancellation is lost while closed
    // (§10.11). S2's handler checks the signature before it calls any object; the stand-in answers not-ready.
    const info = { url, params, auth: null, who, mode, hook: (hookName, body, kind = '') => team(env, params.t || (body && body.tid), 'hook', { x: forTeam(info.auth, params.t || (body && body.tid)), b: body || {}, p: { name: hookName, auth: kind } }) };
    if (name === 'webhook' && request.method === 'POST') return await hooks.routes.webhook(request, env, ctx, info);
    if (mode === 'off') return no('not-ready'); // dark: not logged, nothing looked at
    // A company's provider (B6) is answered in SCIM's form whatever is wrong, closed and a method that is none included, so
    // it is handed over before the rules below: they answer as Vdex's own devices are answered. No device signs it in, no
    // page of a browser's sends it, and its limits are its own (scim.mjs).
    if (name === 'scim') return await scimRoute(request, env, { params, url, who, mode });
    // While closed, what lets people leave stays open, as the terms promise they always can (review 36): a code to
    // delete (auth/start and auth/verify answer `closed` for any other purpose: auth.mjs), Delete my organisation
    // sign-in, and an admin's delete of their team; and the owner's signed tools, which the wind-down needs.
    if (mode === 'closed' && !WHILE_CLOSED.includes(name)) return refusal('closed');
    if (!(await ready(env))) return refusal('not-ready');
    if (!found) return refusal('not-found');
    const route = TABLE[name];
    if (!route.methods.includes(request.method)) return refusal('method');
    // Nothing that changes anything from another site's page (router.mjs). The owner's tool is a local file, signed.
    if (name !== 'admin' && request.method !== 'GET' && request.method !== 'HEAD' && crossSite(request, url)) return refusal('forbidden');
    let res;
    if (name === 'admin') res = await hooks.routes.admin(request, env, ctx, info); // signed with the owner's key, as /licence/admin: S2 checks it
    else if (name === 'live') res = await live(request, env, params, url, who);
    else if (name === 'cal') res = await calFeed(request, env, params, who); // (B4c: counted per feed, and per requester for addresses that are none)
    else if (name === 'client' || name === 'clientFile') res = await clientGet(request, env, params, who); // (B5a: counted per link, and per requester for proofs that open none)
    else if (route.needs === 'open') {
      if (route.sso) ssoLimit(who); else openLimit(who);
      if (name === 'authStart') res = await authStart(request, env, ctx, who);
      else if (name === 'authVerify') res = await authVerify(request, env, ctx);
      else if (name === 'authRefresh') res = await authRefresh(request, env);
      else if (name === 'noInvites') res = await noInvites(request, env);
      else if (name === 'ssoStart') res = await ssoStart(request, env, ctx, who);
      else if (name === 'ssoCallback') res = await ssoCallback(request, env, ctx, params, who);
      else if (name === 'ssoFinish') res = await ssoFinish(request, env, ctx, who);
      else if (name === 'digestOff') res = await digestOff(request, env); // (B1: digest.mjs)
      else res = await hooks.routes[name](request, env, ctx, info); // buy, price
    } else {
      auth = await bearer(request, env);
      if (!auth) { openLimit(who); return refusal('unauthorised'); }
      info.auth = auth;
      { const rd = request.headers.get('X-Org-Reads'); if (rd !== null && /^\d{1,2}$/.test(rd)) auth.reads = Number(rd); } // (what its Vdex reads, on every road to the team, its billing and joining too: B6, the admins gate)
      if (auth.only === 'forget' && name !== 'authForget') return auth.onlyWhy === 'sso' ? refusal('sso-only') : auth.onlyWhy === 'held' ? refusal('removed', { why: 'held' }) : refusal('banned', { contact: 'support@crowmade.app' }); // a sign-in to delete it, of a banned person, of one who signs in with their company or of one whom its staff list has locked out (auth.mjs)
      if (!ownRoute(auth, name, params)) return refusal('forbidden'); // a company's sign-in, at anything but its own team (B6; the team's object asks again: team.mjs fetch())
      deviceLimit(auth.did, !!route.bulk);
      if (route.needs === 'team' || name === 'join') refusedLimit(auth);
      if (name === 'me') res = await me(request, env, ctx, auth);
      else if (name === 'authForget') res = await authForget(request, env, ctx, auth);
      else if (name === 'teamsCheck') res = await teamsCheck(request, env, ctx, auth, who);
      else if (name === 'teams') res = await teamsStart(request, env, ctx, auth, who);
      else if (name === 'join') res = await join(request, env, ctx, auth, who);
      else if (name === 'billing' || name === 'buyTicket') res = await hooks.routes[name](request, env, ctx, info);
      else { busyKnown(auth, params.t, name, request.method); res = await teamRoute(request, env, ctx, name, params, auth, url); }
    }
    if (res.status >= 400 && res.status !== 101) {
      let code = '', why = '', retry = 0; try { const body = await res.clone().json(); code = body.error || ''; why = body.why; retry = body.why ? 0 : body.retry; } catch { /* a page, or a stream */ }
      if (code === 'busy-day' && auth && params.t && name !== 'billing' && name !== 'buyTicket') busyNoted(auth, params.t, name, request.method, retry);
      if (code) { logRefusal(name, code, params.t, who); if (auth && counts(code, why)) countRefused(auth); }
    }
    return res;
  } catch (e) {
    if (e instanceof Refusal) return refusal(e.code, e.extra);
    console.error('org ' + (name || 'none') + ' server ' + (params.t || '') + ' ' + String((e && e.stack) || '').split('\n').slice(1, 2).join('').trim()); // where, never what
    return TABLE[name] && TABLE[name].page ? ssoPage(ERR.server) : no('server');
  }
}
