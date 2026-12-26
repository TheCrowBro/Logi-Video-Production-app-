// Vdex for Organisations, the server: a chat room for each shoot day of a booking, the "unit" (B5b, idea 12; design
// §15.19). A day's room is named by the booking's room and the day's stable id (`b.<key>.d2`: proto.js dayOfRoom), and is
// a booking room in every other way: its scope is Bookings, its messages are sealed with its own room key (FLAGS.room),
// it is archived with its booking. What this file adds, as methods of the Team object (team.mjs adds them to its
// prototype, as shares.mjs's), so the team's own file changes little:
//
// - which days of a booking shared with a freelancer or guest are theirs (`dayshares`: one row for each member, share and
//   day room, put with the share by the admin's device: the day rooms their crew card is on, or for a guest every day of
//   the booking), so the server lets them into those rooms alone; the keys that open them come in the share itself;
// - at most `UNIT.rooms` day rooms a booking (`unitRooms`), refused at a room's first message or upload;
// - a day room's messages and files go with its booking's when the booking's copy is confirmed (op_archive), and every
//   change to a day room moves the booking room's change counter too, so a copy made before it is refused (rulings-7, 9).
// The server learns that a booking has day rooms, how many, and who is let into which: never a date, a name or a word.
import { UNIT, LIMITS, dayOfRoom, mayRoom } from '../../js/org/proto.js';
import { limit, refuse, untilTomorrow } from './secrets.mjs';
import { hooks } from './index.mjs';

const TABLES = ['CREATE TABLE IF NOT EXISTS dayshares (mid TEXT, id TEXT, room TEXT, PRIMARY KEY (mid, id, room))',
  'CREATE INDEX IF NOT EXISTS dayshares_room ON dayshares (room, mid)'];
// The booking's room a day's room belongs to ('' for any other room), and the rooms of a booking's days.
export const parentOf = room => { const d = dayOfRoom(room); return d ? d.booking : ''; };
const daysOf = (team, bookingRoom) => team.all('SELECT room FROM rooms WHERE substr(room, 1, 25) = ? UNION SELECT room FROM roomv WHERE substr(room, 1, 25) = ?', bookingRoom + '.', bookingRoom + '.').map(r => r.room);   // (with a message, or an upload only)

export const unitOps = {
  unitTables() { if (!this.unitMade) { for (const q of TABLES) this.sql.exec(q); this.unitMade = true; } },
  // Is a freelancer or guest let into this day's room? Only by a share's day row (once a request).
  inDay(me, room) {
    this.unitTables();
    if (!me.sharedDays) me.sharedDays = new Set(this.all('SELECT d.room AS room FROM dayshares d JOIN shares s ON s.mid = d.mid AND s.id = d.id WHERE d.mid = ? AND s.gone = 0', me.mid).map(r => r.room));
    return mayRoom(me.role, me.scopes, room, me.sharedDays);
  },
  // The freelancers and guests a day's room is shared with (for its live frames).
  dayWith(room) { this.unitTables(); return new Set(this.all('SELECT d.mid AS mid FROM dayshares d JOIN shares s ON s.mid = d.mid AND s.id = d.id WHERE d.room = ? AND s.gone = 0', String(room)).map(r => r.mid)); },
  // A share's days, as its put names them (`days`: day rooms of one booking, the one whose room the share names where it
  // names one; checked by unitDaysOk before anything is kept). A put without `days` keeps what the share had (an admin's
  // device on an older Vdex puts shares without them); a deletion takes them all. A day no longer theirs: their
  // read mark and kept count there go, as a booking room's do. Put again with the same days (a booking changed, a key
  // changed) it writes nothing; each day put on or taken off counts as an item of the team's day of writes, as a push's
  // records do (op_push: `writesDay`), and past it the share is refused (busy-day) and nothing of the put is kept.
  unitPut(mid, id, days, gone) {
    this.unitTables();
    if (days === undefined && !gone) return;
    const had = this.all('SELECT room FROM dayshares WHERE mid = ? AND id = ?', mid, id).map(r => r.room), now = !gone && Array.isArray(days) ? days : [];
    const moved = now.filter(r => !had.includes(r)).length + had.filter(r => !now.includes(r)).length;
    if (!moved) return;
    const d = this.daily();
    if ((d.w || 0) + moved > limit('writesDay', hooks.quota(this.face()).requestsDay * LIMITS.writesPerRequest)) refuse('busy-day', { why: 'writes', retry: untilTomorrow() });
    d.w = (d.w || 0) + moved;
    this.sql.exec('DELETE FROM dayshares WHERE mid = ? AND id = ?', mid, id);
    for (const r of now) this.sql.exec('INSERT OR IGNORE INTO dayshares VALUES (?, ?, ?)', mid, id, r);
    for (const r of had) if (!now.includes(r) && !this.one('SELECT 1 AS x FROM dayshares WHERE mid = ? AND room = ?', mid, r)) { this.sql.exec('DELETE FROM reads WHERE mid = ? AND room = ?', mid, r); this.sql.exec('DELETE FROM unread WHERE mid = ? AND room = ?', mid, r); }
  },
  unitDrop(mid) { this.unitTables(); this.sql.exec('DELETE FROM dayshares WHERE mid = ?', mid); },
  // The team is deleted: every share's days go with the shares (team.mjs destroy).
  unitForget() { this.unitTables(); this.sql.exec('DELETE FROM dayshares'); },
  // The days of every share, for the admin's list (shares all=1): 'mid|id' → [room…].
  unitAll() { this.unitTables(); const out = new Map(); for (const r of this.all('SELECT mid, id, room FROM dayshares')) { const k = r.mid + '|' + r.id; if (!out.has(k)) out.set(k, []); out.get(k).push(r.room); } return out; },
  // A day room's first message or upload: refused past `unitRooms` day rooms for its booking.
  unitRoom(room) {
    const p = parentOf(room); if (!p || this.one('SELECT 1 AS x FROM rooms WHERE room = ?', room) || this.roomV(room)) return;
    if (daysOf(this, p).length >= limit('unitRooms', UNIT.rooms)) refuse('forbidden', { why: 'days' });
  },
  // A booking's day rooms, for its archive.
  unitRooms(bookingRoom) { return daysOf(this, bookingRoom); },
};
// Is `days` (a share put's) a list of day rooms of one booking (the room `room`, where the put names one), each once, at
// most UNIT.rooms?
export const unitDaysOk = (days, room) => days === undefined || (Array.isArray(days) && days.length <= UNIT.rooms && new Set(days).size === days.length && days.every(r => parentOf(r) && parentOf(r) === (room === undefined ? parentOf(days[0]) : room)));
