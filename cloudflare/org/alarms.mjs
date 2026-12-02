// Vdex for Organisations, the server: what a team's alarm does for billing when it is due
// (docs/organisations-design.md §10.11, §12.2, §12.7, §12.8). Each Team object has one alarm (team.mjs); after its own
// work it asks here, and is told when to come back. Every deadline is kept in the team's own storage as a time, and the
// alarm is the object's own, so both survive the object being put away and the Worker being published again.
//
// What falls due, by this server's clock: 3 days before a trial's end and the end itself; for a team that got no
// trial, 3 days before its 14 days are up; the day a team turns read-only; each of the last 7 days before deletion;
// the deletion day; day 0, day 11 and day 14 of more members than seats; a day after Stripe was last asked about a
// subscription, and an hour after its paid period's end (an event may be lost: Stripe is asked); a used purchase
// ticket with no payment yet (the same); and Stripe's event ids when they are 30 days old.
//
// While ORG is `closed` or unset the team's alarm never reaches this file: nothing is sent and nothing is deleted. It
// notes when the stop began; the first alarm that runs open again hands over the time that passed (`paused`), and
// every deadline still ahead when the stop began is moved on by it (DOC-6).
import { BILLING } from '../../js/org/proto.js';
import { DAY, meter } from './secrets.mjs';
import { send } from './mail.mjs';
import { load, save, forget, view, change, readSubs, claim, nextClaim, awake, real, PAYING, OVER } from './billing.mjs';
import { noticesDue, nextNotice, noticeMail } from './notices.mjs';

const HOUR = 3600e3, MIN = 60e3;
// When the alarm next asks Stripe about a subscription that is not over, with no event to prompt it: a day after
// Stripe's last answer; for one being paid for, also an hour after its period's end (then hourly, for as long as
// Stripe still shows that period); and an hour after a try that failed.
const askAt = s => { const at = s.at || 0, due = PAYING.includes(s.status) ? Math.min(at + DAY, Math.max(s.until + HOUR, at + HOUR)) : at + DAY; return Math.max(due, (s.tried || 0) > at ? s.tried + HOUR : 0); };
const rows = (team, q, ...a) => [...team.sql.exec(q, ...a)];

// A team was made: its trial (or its 14 unpaid days) is written down, and the alarm set for the first thing due.
export async function onStart(team) {
  const bill = load(team); save(team, bill);
  const next = nextNotice(bill, view(team), team.now());
  if (next) await team.setAlarm(real(team, next));
}
// One alarm at a time, and never beside a webhook that is changing the same record: the team's own queue.
export function onAlarm(team, t, { paused = 0 } = {}) { return team.object.serial(() => run(team, t, paused)); }

async function run(team, t, paused) {
  awake(team, t); // this alarm runs open: the clock a team's days are read by runs again
  const tid = team.tid, env = team.env;
  let asked = true; const tell = { trial: null };
  await change(team, async bill => {
    // The time the server was closed is added to every deadline that was still ahead when it closed.
    if (paused > 0) {
      const from = t - paused, on = d => (d && d > from ? d + paused : d), was = { trialEnds: bill.trialEnds, deleteOn: bill.deleteOn };
      bill.trialEnds = on(bill.trialEnds); bill.deleteOn = on(bill.deleteOn);
      if (bill.over) bill.over.readonlyOn = on(bill.over.readonlyOn);
      if (bill.lw) bill.lw.on = on(bill.lw.on);
      // A notice already sent for a deadline is not sent again because the deadline moved with the stop.
      if (bill.told.trialEnding === was.trialEnds) bill.told.trialEnding = bill.trialEnds;
      if (bill.told.unpaidEnding === was.deleteOn) bill.told.unpaidEnding = bill.deleteOn;
      if (bill.trial && !bill.freed && bill.trialEnds !== was.trialEnds) tell.trial = bill.trialEnds; // the Meter keeps the trial's place until its new end
      if (bill.lwOn && bill.lwOn === was.deleteOn && bill.deleteOn !== was.deleteOn) bill.lwOn = null;   // …and the last week is told again, below
    }
    // What Stripe would have told us, had no event been lost: a subscription that is not over is asked of Stripe once a
    // day, and an hour after its paid period's end. On the deletion day every one that could still be alive is asked
    // first, and Stripe for any payment whose event never came: a team is never deleted on old news. If Stripe cannot
    // be asked, deleting waits.
    const stopped = !!bill.deleteOn && t >= bill.deleteOn, ids = Object.keys(bill.subs).filter(id => {
      const s = bill.subs[id];
      return !OVER.includes(s.status) && (stopped || t >= askAt(s));
    });
    try { if (ids.length) await readSubs(team, bill, ids); await claim(team, bill, { force: stopped }); }
    catch { asked = false; for (const id of ids) bill.subs[id].tried = t; }
  });
  let bill = load(team); const v = view(team, { admin: true });
  if (tell.trial) await meter(env, 'trial-end', { tid, at: tell.trial }).catch(() => null);

  // The deletion day (§10.11): an unpaid team's whole storage goes, with no log entry (the server cannot sign one).
  if ((v.state === 'readonly' || v.state === 'unpaid') && t >= v.deleteOn) {
    if (!asked) return t + HOUR;
    const to = await team.adminAddress();
    if (Object.values(bill.subs).some(s => PAYING.includes(s.status))) console.error('org alarm subscription-outlives-team ' + tid); // e.g. seats still paid for: the owner cancels them in Stripe
    await meter(env, 'last-week', { tid, until: 0 }).catch(() => null);
    await meter(env, 'sub-drop', { tid }).catch(() => null);
    await team.destroy({ keepLog: false });
    forget(team);
    // The last email cannot wait in the team's queue: the queue has just been deleted with the team.
    if (to) { const share = await meter(env, 'mail-take', { cls: 'notice', kind: 'deleted' }).catch(() => null); if (share && share.status === 200 && share.body.ok) await send(env, { to, ...noticeMail('deleted'), key: 'vdex-org-deleted-' + tid }); }
    return null;
  }

  // The Meter holds back one of the day's notices for each team in its last week (meter.mjs): tell it who is.
  const week = v.state === 'readonly' && t >= v.deleteOn - BILLING.lastWeekDays * DAY ? v.deleteOn : null;
  if (week && bill.lwOn !== week) await meter(env, 'last-week', { tid, since: week - BILLING.lastWeekDays * DAY, until: week }).catch(() => null);
  else if (!week && bill.lwOn) await meter(env, 'last-week', { tid, until: 0 }).catch(() => null);

  // The notices that are due. Each is queued once and marked; S1's queue sends it within the notices' share.
  const due = noticesDue(bill, v, t), overOn = v.over && t >= v.over.readonlyOn ? v.over.readonlyOn : undefined;
  if (due.length || (bill.lwOn || null) !== week || bill.told.overOn !== overOn) {
    for (const n of due) { if (n.kind === 'last-week') team.sql.exec("DELETE FROM mailq WHERE kind = 'last-week'"); await team.queueMail(n.kind, n.data); } // a day's warning that never left is replaced, not doubled
    await change(team, async b => {
      for (const n of due) { if (n.lw) b.lw = n.lw; else b.told[n.key] = n.value; }
      b.lwOn = week;
      if (overOn) b.told.overOn = overOn; else delete b.told.overOn; // the day members turn read-only: the change above tells every socket
    });
    bill = load(team);
  }

  // Tidy: Stripe's event ids after 30 days, and seat subscriptions that ended more than 30 days ago with their marks.
  // (A base subscription's record stays: it is what says the team was once paid for.)
  team.sql.exec('DELETE FROM events WHERE at < ?', t - BILLING.eventDays * DAY);
  const old = Object.keys(bill.subs).filter(id => bill.subs[id].kind === 'seats' && OVER.includes(bill.subs[id].status) && t - (bill.subs[id].at || 0) > BILLING.eventDays * DAY);
  if (old.length) await change(team, async b => { for (const id of old) { delete b.subs[id]; for (const k of Object.keys(b.undone)) if (b.undone[k].sub === id) delete b.undone[k]; } });

  // When to come back.
  const at = [nextNotice(bill, v, t), nextClaim(team, t)];
  for (const s of Object.values(load(team).subs)) if (!OVER.includes(s.status)) at.push(askAt(s) + MIN);
  const first = (rows(team, 'SELECT MIN(at) AS a FROM events')[0] || {}).a; if (first) at.push(first + BILLING.eventDays * DAY + MIN);
  if (due.length) at.push(t + 2e3); // the queue is drained by the alarm: come straight back for what was just queued
  const later = at.filter(x => x && x > t);
  return later.length ? Math.min(...later) : null;
}
