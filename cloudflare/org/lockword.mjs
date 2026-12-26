// Vdex for Organisations, the server: a freelancer's or a guest's word on their own device's lock (B5d, idea 11, as the
// owner changed it; docs/organisations-design.md §15.21). An admin's or a member's device says how its lock stands in
// its own dev: record; a freelancer or a guest holds no team key and writes no record, so while the team has a lock rule
// their device gives its word here instead: sealed on the device (js/org/devlock-admin.js, keys.js sealFor) for each
// admin's device and the person's own devices, a box for each, never the PIN. The server cannot open it. It keeps it
// against the device and its member (`lockword`): a freelancer's or guest's device writes only its own word, sealed only
// for devices the log names as an admin's or that person's, each box within LOCK.wordChars, at most LOCK.boxes of them,
// and a person gives at most LOCK.wordsDay words a day (all their devices together). What the boxes hold is counted in
// the team's text quota (addUsage), as records are. An admin reads every word, each with only the box for the asking
// device; the person's own devices read their own; a member, none. Inside each box the device signs its word, so the
// server cannot make one up (devlock-admin.js signedWord). A word goes with its device (team.mjs dropDevice: a device
// removed, its person leaving, removed or a guest's lapse), at once when a guest's time is over even before any device
// writes the lapse (GET lets it go), when its person is no longer a freelancer or a guest, when the rule is off, and
// with the team. These are methods of the Team object (team.mjs adds them to its prototype), kept here so the team's own
// file changes little.
import { now, limit, refuse, dayOf, untilTomorrow } from './secrets.mjs';
import { LOCK } from '../../js/org/proto.js';

const BOX = /^[A-Za-z0-9_-]+$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const OUTSIDE = ['freelancer', 'guest'];

export const lockwordOps = {
  // Made only by op_lockword, never inside a caller's transaction (a rollback would undo it and leave `lwMade` true).
  lockwordTable() {
    if (this.lwMade) return;
    this.sql.exec('CREATE TABLE IF NOT EXISTS lockword (did TEXT PRIMARY KEY, mid TEXT, box TEXT, at INTEGER, day TEXT, n INTEGER)');
    this.lwMade = true;
  },
  // GET /t/:t/lockword → { words: [{ did, mid, at, box, to? }] }: an admin's device, every word with its own box (or
  // null); a freelancer's or guest's, their own words with their own box and `to`, who each is sealed for (so a device
  // writes again only when its readers change); anyone else, none. POST { box }: this device's word, { did: sealed };
  // { box: null } takes it back (never refused).
  async op_lockword(b, x) {
    const me = this.count(this.device(x)); this.lockwordTable();
    if (b.box === undefined) {
      if (Object.keys(b).length) refuse('bad-request');
      const found = me.admin ? this.all('SELECT did, mid, box, at FROM lockword WHERE box IS NOT NULL') : OUTSIDE.includes(me.role) ? this.all('SELECT did, mid, box, at FROM lockword WHERE mid = ? AND box IS NOT NULL', me.mid) : [];
      const t = now(), rows = found.filter(r => { const m = me.st.members[r.mid]; if (m && m.state === 'member' && OUTSIDE.includes(m.role) && m.devices && m.devices[r.did] && !(m.until && m.until <= t)) return true; lockwordForget(this, { did: r.did }); return false; });   // (a guest past their end, before any device has written the lapse: their word goes now)
      return { words: rows.map(r => { const box = JSON.parse(r.box), own = r.mid === me.mid; return { did: r.did, mid: r.mid, at: r.at, box: typeof box[me.did] === 'string' ? box[me.did] : null, ...(own ? { to: Object.keys(box).sort() } : {}) }; }) };
    }
    if (Object.keys(b).length !== 1) refuse('bad-request');
    if (b.box === null) { const had = this.one('SELECT LENGTH(box) AS n FROM lockword WHERE did = ? AND box IS NOT NULL', me.did); this.sql.exec('UPDATE lockword SET box = NULL WHERE did = ?', me.did); if (had && had.n) this.addUsage(-had.n, 0); return { ok: true }; }   // (the row's count for the day stays)
    if (!OUTSIDE.includes(me.role)) refuse('forbidden');   // (an admin's or a member's word is in its own dev: record)
    if (!this.lockNow() || !isObj(b.box)) refuse('bad-request');
    const st = me.st, to = Object.keys(b.box);
    if (!to.length || to.length > LOCK.boxes) refuse('bad-request');
    for (const did of to) {
      const v = b.box[did], mid = Object.keys(st.members).find(m => st.members[m].devices && Object.prototype.hasOwnProperty.call(st.members[m].devices, did)), m = mid && st.members[mid];
      if (!m || m.state === 'gone' || !(mid === me.mid || m.role === 'admin')) refuse('bad-request');   // (only admins' devices and the person's own)
      if (typeof v !== 'string' || !v.length || v.length > LOCK.wordChars || !BOX.test(v)) refuse('bad-request');
    }
    const t = now(), day = dayOf(t), used = this.all('SELECT n FROM lockword WHERE mid = ? AND day = ?', me.mid, day).reduce((s, r) => s + r.n, 0);
    if (used >= limit('lockWordsDay', LOCK.wordsDay)) refuse('busy-day', { why: 'lockword', retry: untilTomorrow(t) });   // (`why`: the Worker does not hold the route back for it, so taking it back still answers)
    const cur = this.one('SELECT day, n, LENGTH(box) AS len FROM lockword WHERE did = ?', me.did), n = cur && cur.day === day ? cur.n : 0, text = JSON.stringify(b.box);
    this.sql.exec('INSERT OR REPLACE INTO lockword VALUES (?, ?, ?, ?, ?, ?)', me.did, me.mid, text, t, day, n + 1);
    this.addUsage(text.length - (cur && cur.len ? cur.len : 0), 0);   // (in the team's text quota, as records are)
    return { ok: true };
  },
};
// A device's word goes with it (did), a person's with them (mid), or every word (neither: the rule is off, the team goes),
// and what it held leaves the team's text quota. Called inside callers' transactions, so it makes no table: with none
// there is nothing to take away.
export function lockwordForget(t, { did, mid } = {}) {
  if (!t.lwMade && !t.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lockword'")) return;
  const [where, ...a] = did !== undefined ? [' WHERE did = ?', String(did)] : mid !== undefined ? [' WHERE mid = ?', String(mid)] : [''];
  const freed = (t.one('SELECT SUM(LENGTH(box)) AS n FROM lockword' + where, ...a) || {}).n || 0;
  t.sql.exec('DELETE FROM lockword' + where, ...a);
  if (freed) t.addUsage(-freed, 0);
}
