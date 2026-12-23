// Vdex for Organisations, the server: the owner's tools (docs/organisations-design.md §10.12). POST /org/admin takes
// requests from the owner's own page (tools/licence-generator.html, a file on their computer), each one a note signed
// with the owner's key (key 1, or the spare 9: the keys /licence/admin trusts) and good for 10 minutes. A note is
// signed as an organisation request, so one made for a licence never counts here, nor the other way round.
//
// Whatever is wrong with a request (not signed, another key, an old one, not a request at all) the answer is the same
// `unauthorised`, which tells nothing. No secret travels: the key never leaves the owner's page.
//
//   look           a team, found by its admin's address (the page never asks for a team id): its state, dates, seats,
//                  usage, and Stripe's ids for its subscriptions
//   owed           the owner's list (every answer to `look` carries it too): the subscriptions the
//                  server cancelled whose buyer should have money back, and those it could not cancel, which are
//                  still being charged. The server refunds nothing: the owner does, in Stripe, by hand
//   owed-done      take one subscription off that list (it has been seen to)
//   trial-days     give that team's trial more days (1 to 90). The same note sent twice gives them once
//   allow-start    clear an address's trial mark, so it can start one more team with a free trial
//   totals         the Meter's totals: trials, the day's emails, what teams hold, the brakes; what SAML company sign-in has at
//                  Auth0 (`saml`: whether it is set up, places used and allowed, what is being deleted, what is stuck, and
//                  the one address to register there); and what is on sale, and
//                  whether the Stripe key may cancel (`cancels`: yes, no, unknown)
//   wind-down      end every team, for the service's wind-down (docs/organisations.md "Winding the service down"):
//                  the note must say `confirm: 'end every team'`. It walks the teams in batches (`n`, 1 to 100, 25 by
//                  default; `after`: where the last batch ended, its `next`) and marks each to end: from then on it
//                  takes no writes, and its own alarm cancels its subscriptions at Stripe (what was paid for time not
//                  used goes on the owner's list), emails its admin through its own queue that the service has closed,
//                  and deletes it, whatever ORG says. → { teams, marked, gone, busy, next } (next: null at the end).
//                  The same note again marks nothing twice
//   notice-all     email every team's admin a notice of the owner's (docs/organisations.md "Telling every admin"): the
//                  note must say `confirm: 'email every admin'`, a fixed `kind` and a `date`, and nothing else of its
//                  own (no words: the server alone holds the admins' addresses, and an email is never more than fixed
//                  words, notices.mjs). `service-notice`: the service closes after `date`, its last day, at least 60
//                  days ahead (the terms' promise). `breach`: the server's security may have been breached, found on
//                  `date` (not ahead). `subprocessor`: the companies that handle teams' information for us change on
//                  `date`, at least 30 days ahead (the terms' promise). It walks the teams in batches as wind-down does, and each team queues the
//                  email to its own admin in its own mail queue, inside the day's notices (raise ORG_EMAILS_PER_DAY
//                  first). → { teams, queued, already, gone, busy, next }. A team is told a notice (kind and date)
//                  once, however often the note is sent
//   checks         the weekly licence check's list (check.mjs): each team it found something in, with what it found
//                  (kinds and counts, never content), the week of four, its banned members and its admin's address; the
//                  ban list; the desktop codes it found something on; the open cases with their evidence, and the
//                  last decisions
//   decide         a case: { case, do: 'ban' } bans the member (or the code) as the check used to by itself;
//                  { case, do: 'dismiss' } bans nothing and starts their count again. A case nobody decides closes
//                  as dismissed after 7 days. Nothing is banned without this
//   lift           lift a ban: { tid, mid } one member's, { tid } every one of the team's (its count of weeks starts
//                  again), { ref } a desktop code's
//   domain-release release a company's email domain from whichever team has proven it (B6, B1): { domain }. That team's
//                  admin is told by email. → { held } false when no team held it. Which team is not said
// New trials are stopped with the variable ORG_TRIALS_MAX=0 (§4.4), which needs no tool. No tool reads content: the
// server holds none it could read.
import codes from '../../desktop/licence-codes.js';
import KEYS from '../../desktop/licence-keys.json';
import { BILLING, ERR } from '../../js/org/proto.js';
import { now, DAY, reply, refuse, meter, mailbox, trialbox, team as inTeam, ahOf, thOf } from './secrets.mjs';
import { readJson } from './router.mjs';
import { cleanEmail } from '../worker.mjs';
import { load, view, quota, change, shop, dayAfter, mayCancel } from './billing.mjs';
import { ownerChecks } from './check.mjs';
import { cannot } from './domains.mjs';
import { domBox, holderOf } from './domainlock.mjs';
import { auth0 } from './auth0.mjs';
import { newCfg, redirectUri } from './oidc.mjs';

const MIN = 60e3;
// The owner's page is a local file, so these answers (and no others under /org) may be read from another origin.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
const out = (body, status = 200) => reply(body, status, CORS);

export async function admin(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const refused = () => out({ error: 'unauthorised' }, ERR.unauthorised);
  let b; try { b = await readJson(request, 8000); } catch { return refused(); }
  const v = await codes.readNote('org-admin', b, { keys: KEYS, signers: codes.OWNER_KIDS });
  if (!v || !Number.isFinite(v.at) || Math.abs(now() - v.at) > 10 * MIN) return refused();
  if (v.op === 'owed-done') {
    if (typeof v.sub !== 'string' || !/^sub_[A-Za-z0-9]{6,250}$/.test(v.sub)) return out({ error: 'bad-request' }, ERR['bad-request']);
    await meter(env, 'owed-drop', { sub: v.sub });
  }
  const list = await meter(env, 'owed-list', {}), owed = list.status === 200 ? list.body.owed : null;
  if (v.op === 'owed' || v.op === 'owed-done') return owed ? out({ ok: true, owed }) : out({ error: 'server' }, ERR.server);
  if (v.op === 'totals') {
    const r = await meter(env, 'totals', {}), s = shop(env), a = auth0(env), saml = await meter(env, 'auth0-totals', {});
    return r.status === 200 ? out({ ok: true, ...r.body, sells: { base: s.sells('base'), seats: s.sells('seats') }, cancels: await mayCancel(env), ...(saml.status === 200 ? { saml: { ...saml.body, set: !!a, max: a ? a.max : 0, callback: a ? redirectUri(await newCfg('auth0', a.clientId)) : null } } : {}) }) : out({ error: 'server' }, ERR.server);
  }
  if (v.op === 'checks' || v.op === 'decide' || v.op === 'lift') { const r = await ownerChecks(env, v); return out(r.body, r.status); } // the weekly licence check (check.mjs)
  if (v.op === 'wind-down') {
    const n = v.n === undefined ? 25 : Number(v.n), after = v.after === undefined ? '' : v.after;
    if (v.confirm !== 'end every team' || !Number.isInteger(n) || n < 1 || n > 100 || typeof after !== 'string' || (after && !/^t_[A-Za-z0-9_-]{22}$/.test(after))) return out({ error: 'bad-request' }, ERR['bad-request']);
    const ids = await meter(env, 'team-ids', { after, n });
    if (ids.status !== 200) return out({ error: 'server' }, ERR.server);
    const got = { teams: ids.body.tids.length, marked: 0, gone: 0, busy: [] };
    for (const tid of ids.body.tids) {
      const r = await inTeam(env, tid, 'hook', { x: { tid }, b: { op: 'wind-down', at: v.at }, p: { name: 'admin', auth: '' } }).catch(() => ({ status: 500, body: {} }));
      if (r.status === 200 && r.body.marked) got.marked++;
      else if (r.status === 200 && r.body.gone) got.gone++;
      else if (r.status === 410 || (r.body && (r.body.error === 'ended' || r.body.error === 'forbidden'))) got.gone++; // deleted, or never made
      else if (r.status !== 200) got.busy.push(tid); // asked again with the same `after`, it is marked then
    }
    return out({ ok: true, ...got, next: ids.body.more ? ids.body.tids[ids.body.tids.length - 1] : null });
  }
  if (v.op === 'notice-all') {
    const n = v.n === undefined ? 25 : Number(v.n), after = v.after === undefined ? '' : v.after;
    if (!noticeAllOk(v, n, after)) return out({ error: 'bad-request' }, ERR['bad-request']);
    const ids = await meter(env, 'team-ids', { after, n });
    if (ids.status !== 200) return out({ error: 'server' }, ERR.server);
    const got = { teams: ids.body.tids.length, queued: 0, already: 0, gone: 0, busy: [] };
    for (const tid of ids.body.tids) {
      const r = await inTeam(env, tid, 'hook', { x: { tid }, b: { op: 'notice-all', kind: v.kind, date: v.date }, p: { name: 'admin', auth: '' } }).catch(() => ({ status: 500, body: {} }));
      if (r.status === 200 && r.body.queued) got.queued++;
      else if (r.status === 200 && r.body.already) got.already++;
      else if (r.status === 200 && r.body.gone) got.gone++;
      else if (r.status === 410 || (r.body && (r.body.error === 'ended' || r.body.error === 'forbidden'))) got.gone++; // deleted, or never made
      else got.busy.push(tid); // (ending, or not reached): asked again with the same `after`, it is told then
    }
    return out({ ok: true, ...got, next: ids.body.more ? ids.body.tids[ids.body.tids.length - 1] : null });
  }
  if (v.op === 'domain-release') {
    if (cannot(v.domain)) return out({ error: 'bad-request' }, ERR['bad-request']);
    // The team first, so that it never thinks it holds a domain whose lock is free; then the lock, and any team waiting for it.
    const had = await holderOf(env, v.domain).catch(() => undefined); if (had === undefined) return out({ error: 'server' }, ERR.server);
    if (had) { const r = await inTeam(env, had.tid, 'domainTold', { x: { tid: had.tid }, b: { what: 'owner', domain: v.domain } }); if (r.status !== 200) return out({ error: 'busy' }, ERR.busy); }
    const r = await domBox(env, v.domain, 'domainRelease', { any: true });
    return r.status === 200 ? out({ ok: true, held: !!had }) : out({ error: 'server' }, ERR.server);
  }
  const email = cleanEmail(v.email);
  if (!email || !['look', 'trial-days', 'allow-start'].includes(v.op)) return out({ error: 'bad-request' }, ERR['bad-request']);
  const ah = await ahOf(env, email), th = await thOf(env, email);
  if (v.op === 'allow-start') await trialbox(env, th, 'trial-clear', {});
  // The address's own Mailbox says which team it is in (§10.5); its trial mark lives under its trial name.
  const box = await mailbox(env, ah, 'peek', { iat: Number.MAX_SAFE_INTEGER }), mark = await trialbox(env, th, 'trial-peek', {});
  const at = box.status === 200 ? box.body.in : null, trial = mark.status === 200 && mark.body.trial === 'used' ? 'used' : 'free';
  if (!at || at.role !== 'admin') return v.op === 'trial-days' ? out({ error: 'not-found' }, ERR['not-found']) : out({ ok: true, trial, team: null, member: !!at, owed });
  const r = await inTeam(env, at.tid, 'hook', { x: { tid: at.tid }, b: { op: v.op, days: v.days, at: v.at }, p: { name: 'admin', auth: '' } });
  return r.status === 200 ? out({ ok: true, trial, team: r.body, owed }) : out(r.body && r.body.error ? r.body : { error: 'server' }, r.status);
}

// A notice-all note: its fields and no others, a fixed kind, and its date a real day: a last day at least 60 days
// ahead (12:00 UTC on the day after it, the moment a last day ends, billing.mjs dayAfter), a breach found by
// today, or the day another company begins to handle teams' information, at least 30 whole days ahead.
export const NOTICE_ALL = ['service-notice', 'breach', 'subprocessor'];
const NOTICE_FIELDS = ['op', 'at', 'confirm', 'kind', 'date', 'n', 'after'];
export function dayOfDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null; const t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s ? t : null; }
function noticeAllOk(v, n, after) {
  if (v.confirm !== 'email every admin' || !NOTICE_ALL.includes(v.kind) || Object.keys(v).some(k => !NOTICE_FIELDS.includes(k))) return false;
  if (!Number.isInteger(n) || n < 1 || n > 100 || typeof after !== 'string' || (after && !/^t_[A-Za-z0-9_-]{22}$/.test(after))) return false;
  const day = dayOfDate(v.date), t = now(); if (day === null) return false;
  if (v.kind === 'subprocessor') return day >= t + 30 * DAY;
  return v.kind === 'service-notice' ? day + DAY + DAY / 2 >= t + 60 * DAY : day <= t && day > t - 365 * DAY;
}

// Inside the team's own object.
export function adminCall(team, b) {
  return team.object.serial(async () => {
    if (b.op === 'wind-down') {
      const st = team.state;
      if (!st || st.ended || team.object.kv('going')) return { gone: true };
      if (team.kv.get('down')) return { marked: false };
      team.kv.put('down', { at: team.now() });
      await team.object.windDownMarked();
      return { marked: true };
    }
    if (b.op === 'notice-all') {
      const st = team.state;
      if (!st || st.ended || team.object.kv('going') || team.kv.get('down')) return { gone: true }; // (a team winding down is told it has closed)
      if (!NOTICE_ALL.includes(b.kind) || dayOfDate(b.date) === null) refuse('bad-request');
      const told = team.kv.get('notices') || {}, key = b.kind + ':' + b.date;
      if (told[key]) return { already: true };
      if (!(await team.object.mailAdmin(b.kind, { date: b.date }))) return { gone: true }; // no admin's address: nobody to tell
      team.kv.put('notices', Object.fromEntries([...Object.entries(told), [key, team.now()]].slice(-20)));
      return { queued: true };
    }
    if (b.op === 'trial-days') {
      const days = Number(b.days), v = view(team);
      if (!Number.isInteger(days) || days < 1 || days > 90) refuse('bad-request');
      if (v.state === 'paid' || v.state === 'late') refuse('bad-request', { why: 'paid' });
      let ends = null;
      await change(team, async bill => {
        if (!(b.at > (bill.adminAt || 0))) return; // this note was acted on already
        const t = team.now();
        bill.trialEnds = ends = bill.trialEnds > t ? bill.trialEnds + days * DAY : dayAfter(t + days * DAY); // a trial that has ended starts again from today
        // (a warning of the old days that still waits in the queue goes with them: change() drops what is no longer true)
        bill.readonlySince = null; bill.deleteOn = null; bill.stop = null; bill.lw = null; bill.adminAt = b.at;
        delete bill.told.stopped; delete bill.told.unpaidEnding;
      });
      if (ends && load(team).trial) await meter(team.env, 'trial-end', { tid: team.tid, at: ends }).catch(() => null); // its place among the trials is held until the new end
    }
    const bill = load(team), made = team.made || {};
    return {
      tid: team.tid, made: { at: made.at, trial: !!made.trial, why: made.why }, billing: view(team, { admin: true }), usage: team.usage(), quota: quota(team),
      subs: Object.keys(bill.subs).map(id => { const s = bill.subs[id]; return { sub: id, kind: s.kind, status: s.status, until: s.until, paid: s.paid || 0, qty: s.qty, ...(s.missing ? { missing: s.missing } : {}), ...(s.gone ? { gone: s.gone } : {}) }; }), // `missing`: since when Stripe has shown nothing of it (the key may be of another account or mode); `gone`: taken as ended for that, since then (§10.11)
      undone: Object.keys(bill.undone).length, trialDays: BILLING.trialDays,
    };
  });
}
