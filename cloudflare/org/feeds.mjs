// Vdex for Organisations, the server: a person's own calendar feed (B4c, idea 17; docs/organisations-design.md §15.16).
// A calendar app (Google, Apple, Outlook) subscribes to an address and reads it now and then; it cannot open what a
// team's devices seal, so a feed is the one thing of a team the server keeps readable. It is the person's choice and
// theirs alone: off until they turn it on (with a warning that says this), written only by their own device, of their
// own bookings, shifts, call times and holds, with only the fields they chose (by default a title and the times). The
// address carries a long random secret (FEED.key characters, 256 bits), which the server keeps only as a hash: it can
// serve the feed to whoever has the address, and cannot make the address again. Renew gives a new secret (the old
// address stops at once); Off deletes the feed; leaving or being removed from the team deletes it, and the team's
// deletion deletes it with everything else. Served with no-store, so no cache keeps a copy, and within limits: a feed
// is read at most FEED.getsHour times an hour and FEED.getsDay a day, a requester who asks for addresses that are no
// feed is stopped after FEED.missesHour in an hour, and a member writes their feed at most FEED.putsDay times a day,
// FEED.bytes at most. These are methods of the Team object (team.mjs adds them to its prototype), and the Worker's
// handler for the public address, kept here so the team's own file changes little.
// The team's admin may turn calendar links off for the whole team (an owner's decision, after B4c): the choice is sent
// signed by an admin's device (as the keeping choices are: keeping.mjs), kept in the kv as `feedset` { off, at, seen }, and
// while it is off every feed of the team is deleted, none can be turned on or written, and none is served. Turned on
// again, people may opt in again; nothing comes back by itself.
// While the device lock rule is on (B5d, §15.21) its admin may also stop calendar links (the rule's `feeds: 'stop'`, kept
// with it in kv `lock`): no feed is served, as if there were none, and nothing is deleted, so each is served again, at
// the same address, once the rule keeps them or is off. A person's look says `lockStop`, so their card can say why.
import { now, limit, refuse, team as inTeam, no, dayOf, untilTomorrow } from './secrets.mjs';
import { FEED, lockFeedsStop } from '../../js/org/proto.js';
import { b64u, utf8, verify as verifySig } from '../../js/org/keys.js';

const MID = /^m_[A-Za-z0-9_-]{16}$/;
const TEAM_SKEW = 5 * 60e3;   // how far from the server's clock an admin's calendar-links choice may be dated
const KH = /^[A-Za-z0-9_-]{43}$/;
const BAD_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const hashOf = async k => b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8('vdex-org feed v1\n' + k))));
const bounded = (map, max = 20000) => { if (map.size > max) map.clear(); return map; };
// A feed's text as a calendar app reads it: a calendar, of plain text lines, within the size.
export function feedTextOk(text) {
  if (typeof text !== 'string' || !text.length) return false;
  if (utf8(text).length > limit('feedBytes', FEED.bytes)) return false;
  if (BAD_CHARS.test(text)) return false;
  return /^BEGIN:VCALENDAR\r?\n/.test(text) && /\r?\nEND:VCALENDAR\r?\n?$/.test(text);
}
const state = r => ({ on: !!r, at: r ? r.at : 0, size: r && r.text ? utf8(r.text).length : 0, ...(r && r.fields != null ? { fields: fieldsOf(r.fields) } : {}) });
// What the feed shows (B4c, after review): the names of the fields the person ticked, kept on the row so every one of
// their devices writes the same (a device that writes with another choice is refused `conflict`, with this one, and
// writes again with it). A list of FEED.fields' names, as text; a field's name says nothing a feed's text does not.
const fieldsOk = v => Array.isArray(v) && v.length <= FEED.fields.length && v.every(f => FEED.fields.includes(f)) && new Set(v).size === v.length;
const fieldsText = v => JSON.stringify(FEED.fields.filter(f => v.includes(f)));
function fieldsOf(text) { try { const v = JSON.parse(text); return fieldsOk(v) ? v : []; } catch { return []; } }
const isInt = v => Number.isSafeInteger(v);

export const feedOps = {
  feedTable() {
    if (this.feedsMade) return;
    this.sql.exec('CREATE TABLE IF NOT EXISTS feeds (mid TEXT PRIMARY KEY, kh TEXT UNIQUE, text TEXT, at INTEGER, day TEXT, n INTEGER, fields TEXT)');
    try { this.sql.exec('ALTER TABLE feeds ADD COLUMN fields TEXT'); } catch { /* there already */ }
    this.feedsMade = true;
  },
  // GET /t/:t/feed → { feed: { on, at, size } } for this device's member. POST { do: 'on' | 'renew' } → the same and `k`,
  // the new secret (shown once, to this device: the server keeps only its hash); { do: 'put', text } the feed's text;
  // { do: 'off' } deletes it (never refused). `fields` (on, put): the names of what it shows; with a put, `set: true`
  // makes them the feed's choice, and without it a put with another choice is refused `conflict` with the feed's own.
  // `teamOff` (every answer): the team's admin has turned calendar links off. { do: 'team', off, at, sig }, an admin's
  // device, signed over { t, off, at } with the purpose `feeds`: turns them off (every feed of the team deleted) or on
  // again. The last one the server takes stands, whatever each device's clock says: `at` is only checked to be within
  // TEAM_SKEW of the server's clock (`clock` otherwise, so a device far off cannot block the next change), and a choice
  // sent again in that time is refused `replay` (`seen`: the signatures taken within it). `at` kept: the server's time.
  feedsOff() { const s = this.kv('feedset'); return !!(s && s.off); },
  feedsLockStop() { return lockFeedsStop(this.lockNow()); },   // (the device lock rule stops calendar links: none is served, none deleted)
  async op_feed(b, x) {
    const me = this.count(this.device(x)); this.feedTable();
    const row = () => this.one('SELECT mid, kh, text, at, day, n, fields FROM feeds WHERE mid = ?', me.mid);
    const answer = r => ({ feed: { ...state(r), ...(this.feedsOff() ? { teamOff: true } : {}), ...(this.feedsLockStop() ? { lockStop: true } : {}) } });
    if (b.do === undefined) return answer(row());
    if (b.do === 'off') { this.sql.exec('DELETE FROM feeds WHERE mid = ?', me.mid); return answer(null); }
    if (b.do === 'team') {
      if (!me.admin) refuse('forbidden');
      if (typeof b.off !== 'boolean' || !isInt(b.at) || typeof b.sig !== 'string' || Object.keys(b).some(k => !['do', 'off', 'at', 'sig'].includes(k))) refuse('bad-request');
      if (!(await verifySig(me.sign, 'feeds', { t: this.tid, off: b.off, at: b.at }, b.sig))) refuse('forbidden');
      const t = now(); if (Math.abs(b.at - t) > TEAM_SKEW) refuse('clock');
      const was = this.kv('feedset'), seen = (was && Array.isArray(was.seen) ? was.seen : []).filter(x => Math.abs(x.at - t) <= TEAM_SKEW);
      if (seen.some(x => x.sig === b.sig)) refuse('replay');
      this.put('feedset', { off: b.off, at: t, seen: [...seen, { at: b.at, sig: b.sig }].slice(-50) });
      if (b.off) this.sql.exec('DELETE FROM feeds');   // (every feed of the team, at once: none comes back when they are allowed again)
      return answer(row());
    }
    if (this.feedsOff()) refuse('feeds-off');   // (the team's admin turned calendar links off: none is turned on, renewed or written)
    if (!['on', 'renew', 'put'].includes(b.do) || (b.fields !== undefined && !fieldsOk(b.fields)) || (b.set !== undefined && (b.set !== true || b.do !== 'put' || b.fields === undefined))) refuse('bad-request');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may);
    const t = now(), day = dayOf(t), cur = row(), n = cur && cur.day === day ? cur.n : 0;
    if (n >= limit('feedPutsDay', FEED.putsDay)) refuse('busy-day', { why: 'feed', retry: untilTomorrow(t) });   // (a feed written too often today: tomorrow; `why`: the Worker does not hold the route back for it, so Off and a look still answer)
    if (b.do === 'put') {
      if (!cur) refuse('not-found');
      if (!feedTextOk(b.text)) refuse(typeof b.text === 'string' && utf8(b.text).length > limit('feedBytes', FEED.bytes) ? 'too-large' : 'bad-request');
      const want = b.fields === undefined ? null : fieldsText(b.fields);
      if (cur.fields != null && b.set !== true && want !== cur.fields) refuse('conflict', { fields: fieldsOf(cur.fields) });   // (another device of theirs chose otherwise since)
      this.sql.exec('UPDATE feeds SET text = ?, at = ?, day = ?, n = ?, fields = ? WHERE mid = ?', b.text, t, day, n + 1, want == null ? cur.fields : want, me.mid);
      return answer(row());
    }
    const k = b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
    this.sql.exec('INSERT OR REPLACE INTO feeds VALUES (?, ?, ?, ?, ?, ?, ?)', me.mid, await hashOf(k), cur ? cur.text : null, t, day, n + 1, b.fields !== undefined ? fieldsText(b.fields) : cur ? cur.fields : null);
    return { ...answer(row()), k };
  },
  // From the Worker, for the public address (it has hashed the secret): the text, while its member is still in the team
// (and, a guest, within their time: the log's `until`).
  op_calGet(b) {
    if (!this.exists() || !KH.test(String(b.kh || ''))) refuse('not-found');
    const st = this.log(); if (!st) refuse('not-found');
    this.feedTable();
    if (this.feedsOff()) refuse('not-found');   // (calendar links turned off for the team: none is served)
    const r = this.one('SELECT mid, text FROM feeds WHERE kh = ?', b.kh);
    if (!r || !r.text) refuse('not-found');
    const m = st.members[r.mid]; if (!m || m.state !== 'member') { feedForget(this, r.mid); refuse('not-found'); } // (left or removed: it goes)
    if (this.isHeld(r.mid)) refuse('not-found', { why: 'stopped' }); // (locked out by the company's staff list, B6: it stays, to be served again once an admin lets them back in, and is no miss, as below)
    if (m.until && m.until <= now()) { feedForget(this, r.mid); refuse('not-found'); } // (a guest past their end, before any device has written their lapse: it goes too)
    // Stopped while the device lock rule is on: none is served, and each stays to be served again. Its address is a real
    // feed's, so the Worker answers 404 without counting a miss against the calendar app that keeps asking (B5d review).
    if (this.feedsLockStop()) refuse('not-found', { why: 'stopped' });
    return { text: r.text };
  },
};
// A member's feed goes when they leave or are removed; without `mid`, every feed (the team's deletion).
export function feedForget(t, mid) {
  t.feedTable();
  if (mid === undefined) { t.sql.exec('DELETE FROM feeds'); t.put('feedset', null); }
  else if (MID.test(String(mid))) t.sql.exec('DELETE FROM feeds WHERE mid = ?', mid);
}

/* ----------------------------------------------- the public address ----------------------------------------------- */
// GET /org/cal/:t/:k. Counted in this copy of the Worker's memory (as router.mjs counts): each feed's reads by the hour
// and the day, and each requester's misses, so guessing addresses costs the guesser and never a team.
const reads = new Map(), misses = new Map();
const HEADERS = { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Disposition': 'inline; filename="vdex-team.ics"' };
export async function calFeed(request, env, params, who) {
  const t = now(), hour = Math.floor(t / 3600e3), day = dayOf(t);
  let m = bounded(misses).get(who); if (!m || m.hour !== hour) { m = { hour, n: 0 }; misses.set(who, m); }
  if (m.n >= limit('feedMissesHour', FEED.missesHour)) refuse('busy', { retry: 3600e3 - (t % 3600e3) });
  const kh = await hashOf(params.k), key = params.t + '|' + kh;
  let r = bounded(reads).get(key); if (!r || r.day !== day) { r = { day, n: 0, hour, h: 0 }; reads.set(key, r); }
  if (r.hour !== hour) { r.hour = hour; r.h = 0; }
  if (r.n >= limit('feedGetsDay', FEED.getsDay)) refuse('busy', { retry: untilTomorrow(t) });
  if (r.h >= limit('feedGetsHour', FEED.getsHour)) refuse('busy', { retry: 3600e3 - (t % 3600e3) });
  const got = await inTeam(env, params.t, 'calGet', { x: { tid: params.t }, b: { kh } });
  if (got.status === 404 && got.body && got.body.why === 'stopped') { r.n++; r.h++; return no('not-found'); }   // (a real feed, stopped by the device lock rule or while its person is locked out: a read of it, no miss, and the same 404)
  if (got.status !== 200 || !got.body || typeof got.body.text !== 'string') { m.n++; reads.delete(key); return no('not-found'); }
  r.n++; r.h++;
  return new Response(request.method === 'HEAD' ? null : got.body.text, { status: 200, headers: HEADERS });
}
