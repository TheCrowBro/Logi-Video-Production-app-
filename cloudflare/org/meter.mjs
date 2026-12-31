// Vdex for Organisations, the server: the Meter object (docs/organisations-design.md §10.6, §10.8, §10.9, §16.2).
// One in all, named `meter`. Counters and two short lists: no content, no address, and a requester only as a tag made with the
// server's secret and the day. It is asked each time only for what must be exact for everyone (a trial's place, the
// day's emails); everything else reaches it in batches, so it never sits on an ordinary request's path.
//   mail    the day's organisation emails, by class (start, code, invite, notice): each class has its own share
//   req     per requester and day: codes asked for, codes to start a team
//   trials  each trial: when it started, when its place is free again, the requester's 30-day tag
//   teams   per team: its kind (trial, unpaid, paid…), the bytes it holds, the day's requests and sign-in codes
//   subs    which team a Stripe subscription or customer belongs to (S2's webhook finds a team by it)
//   lastweek  the teams in their last 7 days before deletion: each is owed one of the day's notices
//   owed    the subscriptions S2 cancelled whose buyer should have money back, and those Stripe would not let it
//           cancel: the owner's list (S2's tools show it; the owner refunds or cancels in Stripe, by hand)
//   auth0*  what SAML company sign-in has at Auth0, and its deleting (samlmeter.mjs)
import { EMAILS, BILLING, QUOTA, LIMITS } from '../../js/org/proto.js';
import { now, dayOf, DAY, untilTomorrow, reply, no, planOf, numberOf, limit } from './secrets.mjs';
import { meterTables, meterAlarm, METER_OPS } from './check.mjs'; // the weekly licence check's lists (§10.13)
import { auth0Tables, AUTH0_OPS, auth0Alarm } from './samlmeter.mjs'; // what SAML company sign-in has at Auth0 (B6)

const CLASSES = Object.keys(EMAILS.classes);
// The day's emails for a class: its share of ORG_EMAILS_PER_DAY, which scales every share alike.
export const shareOf = (env, cls) => Math.floor((EMAILS.classes[cls] || 0) * numberOf(env, 'ORG_EMAILS_PER_DAY', EMAILS.perDay) / EMAILS.perDay);

export class Meter {
  constructor(state, env) {
    this.state = state; this.env = env;
    const sql = state.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS mail (day TEXT, cls TEXT, n INTEGER, PRIMARY KEY (day, cls))');
    sql.exec('CREATE TABLE IF NOT EXISTS req (tag TEXT, day TEXT, codes INTEGER, starts INTEGER, PRIMARY KEY (tag, day))');
    sql.exec('CREATE TABLE IF NOT EXISTS trials (tid TEXT PRIMARY KEY, tag TEXT, at INTEGER, ends INTEGER)');
    sql.exec('CREATE TABLE IF NOT EXISTS teams (tid TEXT PRIMARY KEY, kind TEXT, txt INTEGER, files INTEGER, day TEXT, reqs INTEGER, codes INTEGER)');
    sql.exec('CREATE TABLE IF NOT EXISTS subs (id TEXT PRIMARY KEY, tid TEXT, kind TEXT)');
    sql.exec('CREATE TABLE IF NOT EXISTS lastweek (tid TEXT PRIMARY KEY, since INTEGER, until INTEGER)');
    sql.exec('CREATE TABLE IF NOT EXISTS owed (sub TEXT PRIMARY KEY, tid TEXT, why TEXT, amount INTEGER, currency TEXT, paid INTEGER, at INTEGER)');
    meterTables(sql); auth0Tables(sql);
  }
  get sql() { return this.state.storage.sql; }
  one(q, ...a) { return [...this.sql.exec(q, ...a)][0] || null; }
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1), b = await request.json().catch(() => ({})), t = now();
    try {
      const fn = this['op_' + op.replace(/-/g, '_')];
      if (!fn) return no('not-found');
      const out = fn.call(this, b, t);
      if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(Date.now() + DAY);
      return out;
    } catch (e) { console.error('org meter ' + op + ' server'); return no('server'); }
  }
  // A digest (idea 19) has a share of its own, ORG_DIGESTS_PER_DAY (0 unless set: none is sent), apart from the 30 a
  // day of the other classes, so no summary ever takes a sign-in code's or a notice's place.
  digestTake(t) {
    const day = dayOf(t), share = Math.max(0, Math.floor(numberOf(this.env, 'ORG_DIGESTS_PER_DAY', 0)) || 0);
    if (this.mailUsed(day, 'digest') >= share) return reply({ ok: false, why: 'share' });
    this.sql.exec("INSERT INTO mail VALUES (?, 'digest', 1) ON CONFLICT (day, cls) DO UPDATE SET n = n + 1", day);
    return reply({ ok: true });
  }
  mailUsed(day, cls) { const r = this.one('SELECT n FROM mail WHERE day = ? AND cls = ?', day, cls); return r ? r.n : 0; }

  /* ---------------------------------------------------- codes ---------------------------------------------------- */
  // A requester asks for a code. Counted here whether or not anything is sent, so the count says nothing about the
  // address. `room`: the class's share of the day still has an email in it.
  op_code_ask(b, t) {
    const day = dayOf(t), cls = b.purpose === 'start' ? 'start' : 'code';
    const r = this.one('SELECT codes, starts FROM req WHERE tag = ? AND day = ?', b.tag, day) || { codes: 0, starts: 0 };
    // (a whole office may be one requester: with more email in the day it may ask for more, up to half of the codes' share)
    const maxCodes = limit('codesPerRequesterDay', Math.max(LIMITS.codesPerRequesterDay, Math.min(LIMITS.codesPerOfficeDay, Math.floor(shareOf(this.env, 'code') / 2)))), maxStarts = limit('startCodesPerRequesterDay');
    if (r.codes >= maxCodes || (cls === 'start' && r.starts >= maxStarts)) return reply({ ok: false, retry: untilTomorrow(t) });
    r.codes++; if (cls === 'start') r.starts++;
    this.sql.exec('INSERT OR REPLACE INTO req VALUES (?, ?, ?, ?)', b.tag, day, r.codes, r.starts);
    return reply({ ok: true, left: Math.max(0, Math.min(maxCodes - r.codes, cls === 'start' ? maxStarts - r.starts : Infinity)), room: this.mailUsed(day, cls) < shareOf(this.env, cls) });
  }
  // One email of a class is about to be sent: is there room in its share? For a code to join, recover or forget, `teams`
  // names the teams the address is in or invited to: codes for the addresses of one team that has not paid are at most
  // 3 a day (§10.9), so one trial's admin cannot use up everyone's sign-in codes with addresses of their own.
  op_mail_take(b, t) {
    if (b.cls === 'digest') return this.digestTake(t); // (B1, idea 19)
    const day = dayOf(t), cls = CLASSES.includes(b.cls) ? b.cls : 'notice';
    if (this.mailUsed(day, cls) >= shareOf(this.env, cls)) return reply({ ok: false, why: 'share' });
    // Within the notices' share the last week's warnings go first, and the email that says a team has been deleted
    // with them: one is held back for each team in its last week that has not had today's (at most 7 of the 8), so
    // no other notice can use them up, and with none due the whole share is free. Of what is left, the new-device
    // email goes before the other notices: it is a security notice, so the last free place is always kept for one.
    const lastWeek = cls === 'notice' && (b.kind === 'last-week' || b.kind === 'deleted'), other = cls === 'notice' && !lastWeek;
    if (other && shareOf(this.env, 'notice') - this.mailUsed(day, 'notice') - this.lastWeekDue(day, t) < (b.kind === 'device' ? 1 : 2)) return reply({ ok: false, why: 'reserved' });
    // Of the codes' share, those for addresses in no paid team (in or invited to teams that have not paid, or in no
    // team) take at most a part, together (`code:free`): the rest is kept for the members of paid teams, so teams
    // made to be thrown away, however many, never leave a paying member without a code to sign in, recover or delete.
    let unpaid = false;
    if (cls === 'code') {
      const teams = Array.isArray(b.teams) ? b.teams : [], rows = teams.slice(0, 8).map(tid => this.one('SELECT tid, kind, day, codes FROM teams WHERE tid = ?', tid) || { tid, kind: 'trial', day, codes: 0 });
      unpaid = !rows.some(r => r.kind === 'paid' || r.kind === 'late');
      if (unpaid && this.mailUsed(day, 'code:free') >= Math.floor(limit('codesUnpaidShare', EMAILS.codesUnpaidShare) * shareOf(this.env, 'code') / EMAILS.classes.code)) return reply({ ok: false, why: 'share' });
      if (unpaid && rows.length) {
        const free = rows.find(r => (r.day === day ? r.codes : 0) < limit('codesPerTrialTeamDay', EMAILS.codesPerTrialTeamDay));
        if (!free) return reply({ ok: false, why: 'team' });
        this.sql.exec('INSERT INTO teams (tid, kind, txt, files, day, reqs, codes) VALUES (?, ?, 0, 0, ?, 0, 1) ON CONFLICT (tid) DO UPDATE SET codes = CASE WHEN day = excluded.day THEN codes + 1 ELSE 1 END, reqs = CASE WHEN day = excluded.day THEN reqs ELSE 0 END, day = excluded.day', free.tid, free.kind, day);
      }
    }
    this.sql.exec('INSERT INTO mail VALUES (?, ?, 1) ON CONFLICT (day, cls) DO UPDATE SET n = n + 1', day, cls);
    if (unpaid) this.sql.exec("INSERT INTO mail VALUES (?, 'code:free', 1) ON CONFLICT (day, cls) DO UPDATE SET n = n + 1", day);
    if (lastWeek) this.sql.exec("INSERT INTO mail VALUES (?, 'notice:lw', 1) ON CONFLICT (day, cls) DO UPDATE SET n = n + 1", day);
    return reply({ ok: true });
  }
  // The last-week warnings still due today: the teams whose last week includes today (S2 tells the Meter of a team
  // with an address to write to when its week has begun, and when it is over: alarms.mjs), less those sent today.
  lastWeekDue(day, t) {
    const teams = [...this.sql.exec('SELECT until FROM lastweek')].filter(r => day <= dayOf(r.until)).length; // the last warning goes the day before the deletion day, and the email that says it is deleted on that day
    const kept = Math.floor(EMAILS.lastWeekReserved * shareOf(this.env, 'notice') / EMAILS.classes.notice);
    return Math.max(0, Math.min(kept, teams) - this.mailUsed(day, 'notice:lw'));
  }
  // A team enters its last week before deletion ({ tid, since, until }), or leaves it (paid, or deleted: until 0).
  op_last_week(b) {
    if (typeof b.tid !== 'string') return no('bad-request');
    if (Number.isFinite(b.since) && Number.isFinite(b.until) && b.until > b.since) this.sql.exec('INSERT OR REPLACE INTO lastweek VALUES (?, ?, ?)', b.tid, b.since, b.until);
    else this.sql.exec('DELETE FROM lastweek WHERE tid = ?', b.tid);
    return reply({ ok: true });
  }
  // S2's list for the owner (billing.mjs): one row for a subscription, the latest word on it.
  op_owed_put(b, t) {
    if (typeof b.sub !== 'string' || typeof b.tid !== 'string') return no('bad-request');
    const was = this.one('SELECT amount, currency, paid FROM owed WHERE sub = ?', b.sub.slice(0, 200)) || {}, n = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    this.sql.exec('INSERT OR REPLACE INTO owed VALUES (?, ?, ?, ?, ?, ?, ?)', b.sub.slice(0, 200), b.tid.slice(0, 40), String(b.why || '').slice(0, 20), n(b.amount) || was.amount || 0, String(b.currency || was.currency || '').slice(0, 8), n(b.paid) || was.paid || 0, t);
    return reply({ ok: true });
  }
  op_owed_list() { return reply({ owed: [...this.sql.exec('SELECT sub, tid, why, amount, currency, paid, at FROM owed ORDER BY at DESC LIMIT 200')] }); }
  // A subscription the list said was still being charged has now been cancelled (rulings-7, 5): it is no longer
  // charged, so that line goes. What had been paid for it stays on the list, under the reason it was cancelled.
  op_owed_cancelled(b, t) {
    if (typeof b.sub !== 'string') return no('bad-request');
    const sub = b.sub.slice(0, 200), was = this.one("SELECT amount FROM owed WHERE sub = ? AND why = 'uncancelled'", sub);
    if (was && was.amount > 0) this.sql.exec('UPDATE owed SET why = ?, at = ? WHERE sub = ?', String(b.why || '').slice(0, 20), t, sub);
    else if (was) this.sql.exec('DELETE FROM owed WHERE sub = ?', sub);
    return reply({ ok: true });
  }
  // …and one put on the list for a cancellation that is no longer to be made (the team paid after all, or its admin's
  // end failed): that line goes, if it still says that reason.
  op_owed_withdraw(b) { if (typeof b.sub !== 'string') return no('bad-request'); this.sql.exec('DELETE FROM owed WHERE sub = ? AND why = ?', b.sub.slice(0, 200), String(b.why || '').slice(0, 20)); return reply({ ok: true }); }
  op_owed_drop(b) { this.sql.exec('DELETE FROM owed WHERE sub = ?', String(b.sub)); return reply({ ok: true }); }
  op_mail_peek(b, t) { return reply({ room: this.mailUsed(dayOf(t), b.cls) < shareOf(this.env, b.cls) }); }

  /* ---------------------------------------------------- trials ---------------------------------------------------- */
  // May a free trial start now? 10 at once (ORG_TRIALS_MAX); and while the account is on Workers Free, 20 starts in any
  // 30 days for everyone and one from one requester (§12.2). `tags`: the requester's tag for this 30-day window and
  // for the one before, so the 30 days slide though the tag changes.
  trialRoom(b, t) {
    const max = numberOf(this.env, 'ORG_TRIALS_MAX', BILLING.trialsAtOnce);
    if (this.one('SELECT COUNT(*) AS n FROM trials WHERE ends > ?', t).n >= max) return false;
    if (planOf(this.env) !== 'free') return true;
    const since = t - 30 * DAY, tags = Array.isArray(b.tags) ? b.tags : [];
    if (this.one('SELECT COUNT(*) AS n FROM trials WHERE at > ?', since).n >= numberOf(this.env, 'ORG_TRIALS_PER_30_DAYS', BILLING.trialsPer30Days)) return false;
    const mine = this.one('SELECT COUNT(*) AS n FROM trials WHERE at > ? AND (tag = ? OR tag = ?)', since, tags[0] || '-', tags[1] || '-').n;
    return mine < numberOf(this.env, 'ORG_TRIALS_PER_REQUESTER', BILLING.trialsPerRequester30Days);
  }
  op_trial_peek(b, t) { return reply({ trial: this.trialRoom(b, t) ? 'free' : 'full' }); }
  op_trial_start(b, t) {
    if (this.one('SELECT tid FROM trials WHERE tid = ?', b.tid)) return reply({ trial: 'free' }); // the same start, sent again
    if (!this.trialRoom(b, t)) return reply({ trial: 'full' });
    this.sql.exec('INSERT INTO trials VALUES (?, ?, ?, ?)', b.tid, (b.tags && b.tags[0]) || '', t, t + BILLING.trialDays * DAY);
    return reply({ trial: 'free' });
  }
  // A trial's place is freed the day it ends, paid or not (decision 21). S2 moves the day when a trial is given more
  // days, or ends early because the team paid or was deleted.
  op_trial_end(b, t) { this.sql.exec('UPDATE trials SET ends = ? WHERE tid = ?', Number.isFinite(b.at) ? b.at : t, b.tid); return reply({ ok: true }); }

  /* ---------------------------------------------------- teams ---------------------------------------------------- */
  // A team says what it holds and how many requests it has taken today (every 50 requests, when its bytes moved by
  // 1 MB, and hourly). The answer is the two brakes and the request brake of §16.2: what every team that has not paid
  // may use together while the account is on Workers Free.
  op_team_report(b, t) {
    const day = dayOf(t), was = this.one('SELECT day, codes FROM teams WHERE tid = ?', b.tid);
    this.sql.exec('INSERT OR REPLACE INTO teams VALUES (?, ?, ?, ?, ?, ?, ?)', b.tid, String(b.kind || 'trial'), Math.max(0, Math.floor(b.text) || 0), Math.max(0, Math.floor(b.files) || 0), day, Math.max(0, Math.floor(b.reqs) || 0), was && was.day === day ? was.codes : 0);
    return reply({ ok: true, brake: this.brakes(day) });
  }
  brakes(day) {
    if (planOf(this.env) !== 'free') return { text: false, files: false, requests: false };
    const s = this.one("SELECT COALESCE(SUM(txt), 0) AS txt, COALESCE(SUM(files), 0) AS files, COALESCE(SUM(CASE WHEN day = ? THEN reqs ELSE 0 END), 0) AS reqs FROM teams WHERE kind NOT IN ('paid', 'late')", day);
    return { text: s.txt >= limit('freeAllText', QUOTA.freeAll.text), files: s.files >= limit('freeAllFiles', QUOTA.freeAll.files), requests: s.reqs >= limit('freeAllRequests', QUOTA.freeAll.requestsDay) };
  }
  // The owner's wind-down (admin.mjs) walks every team the Meter knows of, in batches by id: those that report here,
  // those with a trial's place (kept 31 days after it ends) and those with a subscription. A team made reports at once
  // (team.mjs start()); one that is gone answers so when it is asked.
  op_team_ids(b) {
    const after = typeof b.after === 'string' ? b.after.slice(0, 40) : '', n = Math.max(1, Math.min(100, Math.floor(b.n) || 25));
    const tids = [...this.sql.exec('SELECT tid FROM (SELECT tid FROM teams UNION SELECT tid FROM trials UNION SELECT tid FROM subs) WHERE tid > ? ORDER BY tid LIMIT ?', after, n + 1)].map(r => r.tid);
    return reply({ tids: tids.slice(0, n), more: tids.length > n });
  }
  op_team_gone(b, t) { this.sql.exec('DELETE FROM teams WHERE tid = ?', b.tid); this.sql.exec('DELETE FROM chk_teams WHERE tid = ?', b.tid); this.sql.exec('DELETE FROM chk_cases WHERE tid = ?', b.tid); this.sql.exec('UPDATE trials SET ends = ? WHERE tid = ? AND ends > ?', t, b.tid, t); return reply({ ok: true }); }
  // The owner's tool (S2): the totals, never anything about one person.
  op_totals(b, t) {
    const day = dayOf(t);
    return reply({
      day, plan: planOf(this.env), brake: this.brakes(day),
      trials: { running: this.one('SELECT COUNT(*) AS n FROM trials WHERE ends > ?', t).n, last30: this.one('SELECT COUNT(*) AS n FROM trials WHERE at > ?', t - 30 * DAY).n },
      mail: Object.fromEntries(CLASSES.map(c => [c, { used: this.mailUsed(day, c), share: shareOf(this.env, c) }])),
      teams: [...this.sql.exec('SELECT kind, COUNT(*) AS n, COALESCE(SUM(txt), 0) AS txt, COALESCE(SUM(files), 0) AS files, COALESCE(SUM(CASE WHEN day = ? THEN reqs ELSE 0 END), 0) AS reqs FROM teams GROUP BY kind', day)],
    });
  }
  // Which team a Stripe subscription or customer belongs to (§10.6): Stripe's later events carry no reference of ours.
  op_sub_set(b) { if (typeof b.id !== 'string' || typeof b.tid !== 'string') return no('bad-request'); this.sql.exec('INSERT OR REPLACE INTO subs VALUES (?, ?, ?)', b.id.slice(0, 200), b.tid, String(b.kind || '')); return reply({ ok: true }); }
  op_sub_get(b) { const r = this.one('SELECT tid, kind FROM subs WHERE id = ?', String(b.id)); return r ? reply(r) : no('not-found'); }
  op_sub_drop(b) { this.sql.exec('DELETE FROM subs WHERE tid = ?', String(b.tid)); return reply({ ok: true }); }

  // Once a day: yesterday's counts, and trials whose 30 days are long over, go.
  async alarm() {
    const t = now(), keep = dayOf(t - 2 * DAY);
    this.sql.exec('DELETE FROM mail WHERE day < ?', keep);
    this.sql.exec('DELETE FROM req WHERE day < ?', keep);
    this.sql.exec('DELETE FROM trials WHERE at < ? AND ends < ?', t - 31 * DAY, t);
    this.sql.exec('DELETE FROM lastweek WHERE until < ?', t - DAY);
    const checks = await meterAlarm(this, t).catch(() => null); // the weekly licence check's own (check.mjs)
    // Last, as it asks Auth0 and may take a minute (samlmeter.mjs): the clock is read again after it, and an alarm set
    // meanwhile for sooner stays.
    const saml = await auth0Alarm(this, t).catch(() => now() + 3600e3), end = now(), at = Date.now() + Math.max(1e3, Math.min(DAY, checks ? checks - end : DAY, saml - end)), set = await this.state.storage.getAlarm();
    if (set === null || set <= Date.now() || at < set) await this.state.storage.setAlarm(at);
  }
}
// The weekly licence check's operations (check.mjs): the ban list, the owner's list of findings, desktop codes.
Object.assign(Meter.prototype, METER_OPS);
Object.assign(Meter.prototype, AUTH0_OPS); // (B6: samlmeter.mjs)
