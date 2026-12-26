// Vdex for Organisations, the server: the Meter's part of SAML company sign-in (B6, Part D; auth0.mjs). The Meter keeps
// the one list of what exists at Auth0, so the owner's limit is exact for everyone; and its alarm does all the deleting
// there, again and again until it is done, so a team that changes, stops or ends never waits for Auth0.
//   auth0       a connection and organization, by their made-up name: whose, their ids once known, when it was given up
//               (`gone`), and how the removal goes (`tries`, `next`; `done`: the connection is gone, so its place is free)
//   auth0_who   a person to delete at Auth0, some minutes after a sign-in: the hash of their id there, and that id sealed
//   auth0_told  what the owner has been emailed about, once a day of each kind
//   auth0_new   how many setups a team has begun today
//
// For the Meter (meter.mjs), as check.mjs is: auth0Tables(sql) in its constructor, AUTH0_OPS on its prototype, and
// auth0Alarm(this, t) in its alarm, last of all (see there).
import { SAML } from '../../js/org/saml.js';
import { now, DAY, dayOf, conf, limit, modeOf, reply, no, openSso } from './secrets.mjs';
import { CONTACT } from './check.mjs';
import { auth0, removeOne, forgetUser, NAME } from './auth0.mjs';
import { send } from './mail.mjs';

const MIN = 60e3, TID = /^t_[A-Za-z0-9_-]{22}$/, sleep = ms => new Promise(r => setTimeout(r, ms));
const backoff = tries => Math.min(DAY, MIN * 2 ** Math.min(tries, 20));
const STUCK = 7 * DAY, GIVE_UP = 14 * DAY;

export function auth0Tables(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS auth0 (name TEXT PRIMARY KEY, tid TEXT, con TEXT, org TEXT, at INTEGER, gone INTEGER, tries INTEGER DEFAULT 0, next INTEGER, done INTEGER DEFAULT 0)');
  sql.exec('CREATE TABLE IF NOT EXISTS auth0_who (k TEXT PRIMARY KEY, who TEXT, at INTEGER, next INTEGER, tries INTEGER DEFAULT 0)');
  sql.exec('CREATE TABLE IF NOT EXISTS auth0_told (kind TEXT PRIMARY KEY, day TEXT)');
  sql.exec('CREATE TABLE IF NOT EXISTS auth0_new (tid TEXT PRIMARY KEY, day TEXT, n INTEGER)');
}

// What the owner is told, never with a team, a person or a customer in it; at most the made-up name.
const TOLD = {
  full: ['no room for another SAML team', 'A team wants to set up SAML company sign-in, and every connection you allow (ORG_AUTH0_MAX) is taken. It has been told to try again another day. To let it in, raise the plan at Auth0 if it needs it, then ORG_AUTH0_MAX.'],
  keys: ['Auth0 refuses Vdex\'s management keys', 'Auth0 did not accept the management application\'s id and secret, or it lacks a scope it needs, or the plan does not allow the request. Nobody\'s sign-in has stopped, but no team can set SAML up or change it, and nothing is being deleted there. Check ORG_AUTH0_MGMT_CLIENT_ID and ORG_AUTH0_MGMT_CLIENT_SECRET, and that application\'s scopes.'],
  client: ['Auth0 refuses Vdex\'s sign-in keys', 'Auth0 did not accept Vdex\'s own client id and secret at a sign-in. People whose company uses SAML cannot sign in with it until this is put right; emailed codes still work where the team allows them. Check ORG_AUTH0_CLIENT_ID and ORG_AUTH0_CLIENT_SECRET.'],
  odd: ['something at Auth0 is not what Vdex made', 'A connection or organization at Auth0 no longer has the name Vdex gave it, so Vdex left it alone. Look for it in the Auth0 dashboard, and check whether somebody changed it by hand.'],
  stuck: ['something at Auth0 could not be deleted', 'Vdex has tried for days to delete something at Auth0 and could not. A connection left there may still cost money, and a person left there should not be. Look for it in the Auth0 dashboard and delete it by hand.'],
};
// Brings the alarm nearer, if it is set for later than that many ms from now.
const nearer = async (m, ms) => { const at = Date.now() + Math.max(0, ms), was = await m.state.storage.getAlarm(); if (was === null || at < was) await m.state.storage.setAlarm(at); };
const free = m => m.one('SELECT COUNT(*) AS n FROM auth0 WHERE done = 0').n;

export const AUTH0_OPS = {
  // → whether the owner has now been emailed. One of the day's notices; with none left it is tried when it next happens.
  async auth0Tell(kind, name = '') {
    const t = now(), day = dayOf(t), w = Object.prototype.hasOwnProperty.call(TOLD, kind) && TOLD[kind], what = NAME.test(name) && (kind === 'odd' || kind === 'stuck') ? ' Its name there: ' + name + '.' : '';
    if (!w || this.one('SELECT kind FROM auth0_told WHERE kind = ? AND day = ?', kind, day) || !this.takeNotice(t, true)) return false;
    this.sql.exec('INSERT OR REPLACE INTO auth0_told VALUES (?, ?)', kind, day); // before sending, so two at once are one email
    const to = String(conf(this.env, 'ORG_CHECK_EMAIL') || '').trim() || CONTACT, text = w[1] + what;
    const sent = await send(this.env, { to, subject: 'Vdex: ' + w[0], text: text + '\n', html: '<p>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>', key: 'vdex-org-auth0-' + kind + '-' + day }).catch(() => false);
    if (sent) this.takeNotice(t); else this.sql.exec('DELETE FROM auth0_told WHERE kind = ?', kind);
    return !!sent;
  },
  async op_auth0_tell(b) { return reply({ ok: true, told: await this.auth0Tell(String(b.kind), String(b.name || '')) }); },
  // A place for a team's new setup, before anything of it is made at Auth0. Everything not yet deleted there counts, also
  // what is on its way out: it is paid for until it is gone. `max`: the owner's limit.
  op_auth0_take(b, t) {
    if (!TID.test(b.tid) || !NAME.test(b.name)) return no('bad-request');
    const was = this.one('SELECT tid, gone FROM auth0 WHERE name = ?', b.name);
    if (was) return was.tid === b.tid && was.gone === null ? reply({ ok: true }) : no('conflict');
    const day = dayOf(t), d = this.one('SELECT n FROM auth0_new WHERE tid = ? AND day = ?', b.tid, day), n = d ? d.n : 0;
    if (n >= limit('samlNewPerDay', SAML.newPerDay)) return reply({ ok: false, why: 'day' });
    if (free(this) >= (Number.isSafeInteger(b.max) && b.max >= 0 ? b.max : (auth0(this.env) || { max: 0 }).max)) { this.state.waitUntil(this.auth0Tell('full')); return reply({ ok: false, why: 'full' }); }
    this.sql.exec('INSERT OR REPLACE INTO auth0_new VALUES (?, ?, ?)', b.tid, day, n + 1);
    this.sql.exec('INSERT INTO auth0 (name, tid, at) VALUES (?, ?, ?)', b.name, b.tid, t);
    return reply({ ok: true });
  },
  // What Auth0 made has these ids. For a setup already given up, or not on the list any more, it is written down to be
  // deleted: something made a moment too late is never left there. → { gone }: whether it is one of those
  async op_auth0_ids(b, t) {
    const con = b.con === undefined ? null : b.con, org = b.org === undefined ? null : b.org, id = (v, p) => v === null || (typeof v === 'string' && new RegExp('^' + p + '_[A-Za-z0-9]{1,64}$').test(v));
    if (!TID.test(b.tid) || !NAME.test(b.name) || !id(con, 'con') || !id(org, 'org') || (!con && !org)) return no('bad-request');
    const was = this.one('SELECT tid, gone, done FROM auth0 WHERE name = ?', b.name);
    if (was && was.tid !== b.tid) return no('conflict');
    if (!was) this.sql.exec('INSERT INTO auth0 (name, tid, con, org, at, gone, next, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', b.name, b.tid, con, org, t, t, t, con ? 0 : 1);
    else this.sql.exec('UPDATE auth0 SET con = COALESCE(?, con), org = COALESCE(?, org), done = CASE WHEN ? IS NULL THEN done ELSE 0 END WHERE name = ?', con, org, con, b.name);
    if (!was) await nearer(this, 0);
    return reply({ ok: true, gone: !was || was.gone !== null });
  },
  // The setups a team still has (none: it has ended). Every other of its is given up now. Safe to repeat. `busy`: the
  // team is asking Auth0 about one at this moment, so the deleting waits until that is surely over.
  async op_auth0_keep(b, t) {
    if (!TID.test(b.tid) || !Array.isArray(b.names) || b.names.length > 4 || !b.names.every(n => NAME.test(n))) return no('bad-request');
    const next = t + (b.busy === true ? 5 * MIN : 0), out = [...this.sql.exec('SELECT name FROM auth0 WHERE tid = ? AND gone IS NULL', b.tid)].map(r => r.name).filter(n => !b.names.includes(n));
    for (const n of out) this.sql.exec('UPDATE auth0 SET gone = ?, next = ?, tries = 0 WHERE name = ?', t, next, n);
    if (out.length) await nearer(this, next - t);
    return reply({ ok: true, gone: out.length });
  },
  op_auth0_row(b) { return reply({ row: this.one('SELECT name, tid, con, org, at, gone FROM auth0 WHERE name = ? AND tid = ?', String(b.name), String(b.tid)) }); },
  // A person to be deleted at Auth0 at `at`: `who` is their id there, sealed (sealSso, 'who'), `k` its hash. Signed in
  // again meanwhile: later, by the new time.
  async op_auth0_forget(b, t) {
    if (typeof b.k !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(b.k) || typeof b.who !== 'string' || b.who.length > 4000 || !Number.isFinite(b.at)) return no('bad-request');
    const at = Math.min(Math.max(t, Math.floor(b.at)), t + DAY);
    // (`at` stays the first time it was due while deleting them keeps failing: a daily sign-in must not hide that)
    this.sql.exec('INSERT INTO auth0_who (k, who, at, next) VALUES (?, ?, ?, ?) ON CONFLICT (k) DO UPDATE SET who = excluded.who, at = CASE WHEN tries > 0 THEN at ELSE excluded.at END, next = excluded.next', b.k, b.who, at, at);
    await nearer(this, at - t);
    return reply({ ok: true });
  },
  // For the owner's totals. `used`: places taken; `going`: given up and not all gone; `who`: people waiting to be deleted.
  op_auth0_totals(b, t) {
    return reply({ used: free(this), going: this.one('SELECT COUNT(*) AS n FROM auth0 WHERE gone IS NOT NULL').n, stuck: [...this.sql.exec('SELECT name FROM auth0 WHERE gone <= ? ORDER BY gone LIMIT 20', t - STUCK)].map(r => r.name), who: this.one('SELECT COUNT(*) AS n FROM auth0_who').n });
  },
};

// The alarm's part: deletes what is due, one after another, no faster than Auth0's smallest plan allows, and stops for
// a minute when Auth0 has had enough or does not answer. → when it is next wanted (Infinity: not at all). While it
// waits for Auth0 the Meter goes on answering, so more may have come in: the answer is worked out at the very end, and
// the Meter's own next alarm must be set from it straight away.
export async function auth0Alarm(m, t) {
  if (modeOf(m.env) === 'off') return Infinity;
  m.sql.exec('DELETE FROM auth0_told WHERE day < ?', dayOf(t)); m.sql.exec('DELETE FROM auth0_new WHERE day < ?', dayOf(t));
  const next = () => { const a = m.one('SELECT MIN(next) AS n FROM auth0 WHERE gone IS NOT NULL').n, w = m.one('SELECT MIN(next) AS n FROM auth0_who').n; return Math.min(a === null ? Infinity : a, w === null ? Infinity : w); };
  // Somebody not deleted there in the two weeks is given up on whether or not Auth0 can be asked: their id is not kept for ever.
  if (!auth0(m.env)) m.sql.exec('DELETE FROM auth0_who WHERE at <= ?', t - GIVE_UP);
  if (!auth0(m.env)) return next() === Infinity ? Infinity : Math.max(next(), t + DAY); // the settings are not there: kept, and looked at again tomorrow
  let stop = false, last = 0, left = limit('auth0RunMax', 50);
  const on = { tell: (kind, name) => m.auth0Tell(kind, name), busy: () => { stop = true; }, pace: async () => { const ms = last + limit('auth0PaceMs', 600) - Date.now(); if (ms > 0) await sleep(ms); last = Date.now(); } };
  for (let r; left > 0 && !stop && (r = m.one('SELECT * FROM auth0 WHERE gone IS NOT NULL AND next <= ? ORDER BY next LIMIT 1', t)); left--) {
    const got = await removeOne(m.env, r, on), late = now() - r.gone >= STUCK;
    // Only if no id came in while it was asked: then something was made meanwhile, and it is looked at again.
    const sameIds = 'name = ? AND con IS ? AND org IS ?', ids = [r.name, r.con, r.org];
    if (got.con && got.org) m.sql.exec('DELETE FROM auth0 WHERE ' + sameIds, ...ids);
    else if (got.con) m.sql.exec('UPDATE auth0 SET done = 1 WHERE ' + sameIds, ...ids);
    m.sql.exec('UPDATE auth0 SET tries = tries + 1, next = ? WHERE name = ?', t + backoff(r.tries), r.name);
    if (late && !(got.con && got.org)) await m.auth0Tell('stuck', r.name);
  }
  for (let r; left > 0 && !stop && (r = m.one('SELECT * FROM auth0_who WHERE next <= ? ORDER BY next LIMIT 1', t)); left--) {
    const sub = await openSso(m.env, 'who', r.who), gone = sub === null || (await forgetUser(m.env, sub, on)), late = !gone && now() - r.at >= GIVE_UP; // (one that does not open can never be asked about)
    if (gone || late) m.sql.exec('DELETE FROM auth0_who WHERE k = ? AND next = ?', r.k, r.next); // (signed in again meanwhile: the new time stands)
    else m.sql.exec('UPDATE auth0_who SET tries = tries + 1, next = ? WHERE k = ? AND next = ?', t + backoff(r.tries), r.k, r.next);
    if (late) await m.auth0Tell('stuck');
  }
  const n = next(); return n > t ? n : t + (stop ? MIN : 1e3);
}
