// Vdex for Organisations, the server: what a team's alarm does for billing when it is due
// (docs/organisations-design.md §10.11, §12.2, §12.7, §12.8). Each Team object has one alarm (team.mjs); after its own
// work it asks here, and is told when to come back. Every deadline is kept in the team's own storage as a time, and the
// alarm is the object's own, so both survive the object being put away and the Worker being published again.
//
// What falls due, by this server's clock: 3 days before a trial's end and the end itself; for a team that got no
// trial, 3 days before its 14 days are up; the day a team turns read-only; each of the last 7 days before deletion;
// the deletion day; day 0, day 11 and day 14 of more members than seats; a day after Stripe was last asked about a
// subscription (an event may be lost: Stripe is asked); 5 minutes after a purchase ticket's use with no payment yet
// (the same); and Stripe's event ids when they are 30 days old.
//
// While ORG is `closed` or unset the team's alarm never reaches this file: nothing is sent and nothing is deleted. It
// notes when the stop began; the first alarm that runs open again hands over the time that passed (`paused`), and
// every deadline is moved on by it (DOC-6).
import { BILLING } from '../../js/org/proto.js';
import { DAY, meter, untilTomorrow } from './secrets.mjs';
import { send } from './mail.mjs';
import { load, save, forget, view, change, ask, keep, askClaims, takeSession, nextClaim, heldUntil, endSubs, cancels, nextCancel, moved, awake, real, OVER } from './billing.mjs';
import { noticesDue, nextNotice, noticeMail, stale, NOTICES } from './notices.mjs';

const HOUR = 3600e3, MIN = 60e3;
// When the alarm next asks Stripe about a subscription that is not over, with no event to prompt it: a day after
// Stripe's last answer, and an hour after a try that failed.
const askAt = s => ((s.tried || 0) > (s.at || 0) ? s.tried + HOUR : (s.at || 0) + DAY);
const rows = (team, q, ...a) => [...team.sql.exec(q, ...a)];

// A team was made: its trial (or its 14 unpaid days) is written down, and the alarm set for the first thing due. The
// Meter keeps the trial's place until the hour the team's trial really ends.
export async function onStart(team) {
  const bill = load(team); save(team, bill);
  if (bill.trial) await meter(team.env, 'trial-end', { tid: team.tid, at: bill.trialEnds }).catch(() => null);
  const next = nextNotice(bill, view(team, { admin: true }), team.now());
  if (next) await team.setAlarm(real(team, Math.min(next, team.now() + DAY)));
}
// One alarm at a time. Stripe is asked first, outside the team's queue; the rest is done inside it, so never beside
// a webhook that is changing the same record; then, outside it again, the cancellations that are due are made (those
// the run decided on, and those Stripe did not answer before: review 24). On the deletion day the team is deleted in
// a last short turn of the queue, once Stripe has cancelled what it decided to cancel.
export async function onAlarm(team, t, { paused = 0 } = {}) {
  if (team.object.ending && team.object.ending()) return t + MIN; // its admin is deleting it just now
  awake(team, t); // this alarm runs open: the clock a team's days are read by runs again
  // A stop is given back with a day more than was measured: it was first noticed by an alarm, which may have come
  // up to a day after it began (every team with a deadline wakes at least once a day, below).
  const add = paused > 0 ? paused + DAY : 0, b0 = load(team), on = moved(b0.deleteOn, add), stopped = !!on && t >= on;
  // What Stripe would have told us, had no event been lost: a subscription that is not over is asked of Stripe once a
  // day. On the deletion day every one that could still be alive is asked first (one whose end was only ever Stripe
  // showing nothing of it, too), and Stripe for any payment whose event never came: a team is never deleted on old
  // news. If Stripe cannot be asked, deleting waits.
  const ids = Object.keys(b0.subs).filter(id => { const s = b0.subs[id]; return OVER.includes(s.status) ? stopped && !!s.gone : stopped || t >= askAt(s); });
  let got = {}, found = [], asked = true;
  try { if (ids.length) got = await ask(team, ids); found = await askClaims(team, { force: stopped }); } catch { asked = false; }
  const next = await team.object.serial(() => run(team, t, add, { ids, got, found, asked }));
  const deleting = !!(next && next.deleting), c = await cancels(team, { all: deleting, deleting }), later = nextCancel(team, { deleting });
  if (deleting) return c.left.length ? later : team.object.serial(() => deleteNow(team, t, next.deleting.all && !c.refused.length));
  const at = [next, later].filter(x => x); return at.length ? Math.min(...at) : null;
}
// While nothing is on sale no billing deadline runs (team.mjs tick()), but a cancellation already decided is no
// deadline: one Stripe did not answer is still tried again, when it is due, or the buyer is charged again meanwhile.
export async function onUnsold(team) {
  if (team.object.ending && team.object.ending()) return null; // its admin's end makes them
  await cancels(team);
  return nextCancel(team);
}
// The deletion day's last turn: nobody is charged for a team that is gone, so it comes once its subscriptions have
// been cancelled (`all`: false when one could not be). The last email takes its place among the day's notices, and
// goes, before the team does: it cannot wait in the team's queue, which goes with the team. With no place left today
// (the Meter holds one back for it), the team waits for tomorrow's, for at most a week; then it goes all the same, and
// the log says the email did not. (Should the team be other than it was a moment ago, the alarm runs again.)
async function deleteNow(team, t, all) {
  const tid = team.tid, env = team.env, v = view(team, { admin: true });
  if (!((v.state === 'readonly' || v.state === 'unpaid') && t >= v.deleteOn)) return t + MIN;
  if (!all) console.error('org subscription-outlives-team ' + tid);
  const to = await team.adminAddress(), share = to ? await meter(env, 'mail-take', { cls: 'notice', kind: 'deleted' }).catch(() => null) : null;
  if (share && share.status === 200 && share.body.ok) await send(env, { to, ...noticeMail('deleted', { charged: !all }), key: 'vdex-org-deleted-' + tid });
  else if (to && t < v.deleteOn + BILLING.lastWeekDays * DAY) return t + untilTomorrow(t) + MIN;
  else if (to) console.error('org alarm deleted-untold ' + tid);
  await meter(env, 'sub-drop', { tid }).catch(() => null);
  await meter(env, 'last-week', { tid, until: 0 }).catch(() => null);
  await team.destroy({ keepLog: false });
  forget(team);
  return null;
}

async function run(team, t, add, stripe) {
  const tid = team.tid, env = team.env;
  let asked = stripe.asked; const tell = { trial: null };
  await change(team, async bill => {
    // The time the server was closed is added to every deadline (one that had passed before the stop stays passed).
    if (add > 0) {
      const on = d => moved(d, add), was = { trialEnds: bill.trialEnds, deleteOn: bill.deleteOn };
      bill.trialEnds = on(bill.trialEnds); bill.deleteOn = on(bill.deleteOn);
      if (bill.over) bill.over.readonlyOn = on(bill.over.readonlyOn);
      if (bill.lw) bill.lw.on = on(bill.lw.on);
      // A notice already sent for a deadline is not sent again because the deadline moved with the stop.
      if (bill.told.trialEnding === was.trialEnds) bill.told.trialEnding = bill.trialEnds;
      if (bill.told.unpaidEnding === was.deleteOn) bill.told.unpaidEnding = bill.deleteOn;
      if (bill.trial && !bill.freed && bill.trialEnds !== was.trialEnds) tell.trial = bill.trialEnds; // the Meter keeps the trial's place until its new end
      if (bill.lwOn && bill.lwOn === was.deleteOn && bill.deleteOn !== was.deleteOn) bill.lwOn = null;   // …and the last week is told again, below
    }
    try { if (!asked) throw new Error('not asked'); keep(team, bill, stripe.got); }
    catch { asked = false; for (const id of stripe.ids) if (bill.subs[id]) bill.subs[id].tried = t; }
  });
  // Each payment found is taken by itself, whole or not at all: one that fails half way (Stripe not answering) leaves
  // nothing of it kept, and its event, or the next alarm, takes it again from the start.
  for (const a of stripe.found) { try { await change(team, b => takeSession(team, b, a)); } catch { asked = false; } }
  let bill = load(team); const v = view(team, { admin: true });
  if (tell.trial) await meter(env, 'trial-end', { tid, at: tell.trial }).catch(() => null);

  // A warning still waiting in the queue for a day with room is taken out the moment it is no longer true (its day has
  // gone, or the team is no longer as it says): the alarm runs at each such moment, and before the queue comes to it.
  for (const r of rows(team, 'SELECT id, kind, data FROM mailq')) if (NOTICES.includes(r.kind) && stale(team, r.kind, JSON.parse(r.data || '{}'))) team.sql.exec('DELETE FROM mailq WHERE id = ?', r.id);

  // The deletion day (§10.11): an unpaid team's whole storage goes, with no log entry (the server cannot sign one).
  if ((v.state === 'readonly' || v.state === 'unpaid') && t >= v.deleteOn) {
    if (!asked) return t + HOUR;
    // A subscription Stripe shows nothing of may be alive all the same (a key of the wrong account or mode is shown
    // nothing either): no team is deleted while one of its subscriptions is in that doubt.
    // (One Stripe has shown as over, or one taken as ended, is out of that doubt whatever mark it still carries.)
    if (Object.values(bill.subs).some(s => s.missing && !OVER.includes(s.status))) { console.error('org alarm subscription-missing ' + tid); return t + DAY; }
    // A purchase begun before the deletion day may still be on Stripe's page: it holds the deletion until 24 hours
    // and a minute after its ticket was used, and Stripe is asked again then. One begun after that day holds nothing.
    const held = heldUntil(team, v.deleteOn); if (held > t) return held;
    // Nobody is charged for a team that is gone: its subscriptions are put in the cancellation queue, as Stripe showed
    // them a moment ago (above), and cancelled once the queue is let go; then the team is deleted (deleteNow()).
    const got = { ...stripe.got }; for (const a of stripe.found) Object.assign(got, a.got || {});
    let all = true; try { all = await endSubs(team, 'deleted', got); } catch { return t + HOUR; }
    return { deleting: { all } };
  }

  // The Meter holds back one of the day's notices for each team in its last week (meter.mjs): tell it who is. A team
  // with no address to write to is owed none.
  const lastWeek = v.state === 'readonly' && t >= v.deleteOn - BILLING.lastWeekDays * DAY, week = lastWeek && (await team.adminAddress()) ? v.deleteOn : null;
  if (week && bill.lwOn !== week) await meter(env, 'last-week', { tid, since: week - BILLING.lastWeekDays * DAY, until: week }).catch(() => null);
  else if (!week && bill.lwOn) await meter(env, 'last-week', { tid, until: 0 }).catch(() => null);

  // The notices that are due. Each is queued once and marked; S1's queue sends it within the notices' share.
  const due = noticesDue(bill, v, t), overOn = v.over && t >= v.over.readonlyOn ? v.over.readonlyOn : undefined;
  let queued = 0;
  if (due.length || (bill.lwOn || null) !== week || bill.told.overOn !== overOn) {
    const sent = new Set(); for (const n of due) if (await team.queueMail(n.kind, n.data)) { queued++; sent.add(n); }
    await change(team, async b => {
      // (a last-week warning is marked when the queue comes to send it, which is before this runs again: notices.mjs.
      // With no address to send to, nothing is queued and nothing marked: it is due still when the alarm next runs, in a day.)
      for (const n of due) if (!n.lw && sent.has(n)) b.told[n.key] = n.value;
      b.lwOn = week;
      if (overOn) b.told.overOn = overOn; else delete b.told.overOn; // the day members turn read-only: the change above tells every socket
    });
    bill = load(team);
  }

  // Stripe's event ids are kept 30 days.
  team.sql.exec('DELETE FROM events WHERE at < ?', t - BILLING.eventDays * DAY);

  // When to come back.
  const at = [nextNotice(bill, v, t), nextClaim(team, t)];
  for (const s of Object.values(load(team).subs)) if (!OVER.includes(s.status)) at.push(askAt(s) + MIN);
  const first = (rows(team, 'SELECT MIN(at) AS a FROM events')[0] || {}).a; if (first) at.push(first + BILLING.eventDays * DAY + MIN);
  if (queued) at.push(t + 2e3); // the queue is drained by the alarm: come straight back for what was just queued
  // A team with a deadline running wakes at least once a day, so that a stop of the server is noticed within a day.
  if (v.state !== 'paid' || v.over || v.lateEnds) at.push(t + DAY);
  const later = at.filter(x => x && x > t);
  return later.length ? Math.min(...later) : null;
}
