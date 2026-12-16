// Vdex for Organisations, the server: how long a team keeps things (idea 25). The admin chooses how long chat messages,
// the files sent in chats and archived bookings' notes are kept (js/org/proto.js KEEP), each within the privacy notice's
// longest, which is while the team exists (0, the default). The team's alarm deletes what is older, once a day, by the
// times this server already holds (a message's last write, a file's finished upload, an archive's day): it opens
// nothing and reads no content. These are methods of the Team object (team.mjs adds them to its prototype), kept here
// so the team's own file changes little.
import { KEEP } from '../../js/org/proto.js';
import { verify as verifySig } from '../../js/org/keys.js';
import { DAY, limit, refuse } from './secrets.mjs';
import { removeFile } from './files.mjs';

const MIN = 60e3;
const B22 = /^[A-Za-z0-9_-]{22}$/;
const isInt = v => Number.isSafeInteger(v);
// A day of keeping (a test makes it short: the one seam, secrets.mjs `testing`).
const dayMs = () => limit('keepDayMs', DAY);
const nextDay = (t, d = dayMs()) => t + d - (t % d) + Math.min(MIN, d);
export const KEEP_NONE = Object.freeze({ chat: 0, files: 0, arch: 0 });
// The keys of an archived booking's other records (its note, and its money part), named by the admin's device when the
// archive is confirmed (op_archive's `keys`, under its signature), so that they can go when the team's rule says.
const NOTES = 'CREATE TABLE IF NOT EXISTS keepnote (k TEXT PRIMARY KEY, keys TEXT, at INTEGER)';
// They are required (review): an archive without them, from a build before the rule, would leave its note for ever.
export const noteKeysOk = keys => (Array.isArray(keys) && keys.length >= 1 && keys.length <= 2 && keys.every(k => typeof k === 'string' && B22.test(k)));
export function keepNotes(team, k, keys, at) { if (!keys) return; team.sql.exec(NOTES); team.sql.exec('INSERT OR REPLACE INTO keepnote VALUES (?, ?, ?)', k, JSON.stringify(keys), at); }

export const keepOps = {
  keeping() { return { ...KEEP_NONE, act: KEEP.actDefault, ...(this.kv('keep') || {}) }; }, // (act: the admin activity log's entries, B2 idea 9: a year unless the admin chooses)
  // GET /t/:t/keep: how long the team keeps things (every member may see it). POST, the admin's device, signed over
  // { t, set, at } with the purpose `keep`: { set: { chat, files, arch } }, each one of KEEP's choices; a newer Vdex adds
  // `act` (the activity log, B2 idea 9), and an older one's set, without it, leaves the activity log's setting as it is.
  async op_keep(b, x) {
    if (b.set === undefined) { this.count(this.device(x)); return { keep: this.keeping(), ...(this.lockNow() ? { lock: this.lockNow() } : {}) }; }   // (and the device lock rule: a device the rule closed asks only this, B5d review)
    const me = this.count(this.admin(x)), s = b.set;
    const act = s && typeof s === 'object' && Object.prototype.hasOwnProperty.call(s, 'act'); // (B2: the activity log's days)
    if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).length !== (act ? 4 : 3) || !KEEP.chatDays.includes(s.chat) || !KEEP.filesDays.includes(s.files) || !KEEP.archDays.includes(s.arch) || (act && !KEEP.actDays.includes(s.act)) || !isInt(b.at)) refuse('bad-request');
    if (!(await verifySig(me.sign, 'keep', { t: this.tid, set: { chat: s.chat, files: s.files, arch: s.arch, ...(act ? { act: s.act } : {}) }, at: b.at }, b.sig))) refuse('forbidden');
    this.put('keep', { chat: s.chat, files: s.files, arch: s.arch, act: act ? s.act : this.keeping().act });
    this.put('kept', null); // a new rule is looked at in the next minute, not tomorrow
    this.state.waitUntil(this.wake(Date.now() + MIN).catch(() => {}));
    if (this.actTake) this.actTake(b.act, null, me.did); // its activity entry (activity.mjs)
    return { keep: this.keeping() };
  },
  // The alarm's part (team.mjs tick()): → when it wants the alarm again, or null when the team keeps everything.
  async keepTick(t) {
    const k = this.keeping(); if (!k.chat && !k.files && !k.arch) return null;
    const d = dayMs(), ran = this.kv('kept') || {}, day = Math.floor(t / d), max = limit('keepPerRun', KEEP.perRun);
    if (ran.day === day && !ran.more) return nextDay(t, d);
    let more = false, text = 0, files = 0; const fids = [], rooms = new Map();
    this.state.storage.transactionSync(() => {
      if (k.chat) {
        // Messages last written before the cut, in rooms that are not archived (an archived room holds none): each with
        // the files it names, and the room's kept unread counts, made afresh at the next sync.
        const rows = this.all("SELECT room, seq, id, size FROM msgs WHERE at < ? AND NOT (room LIKE 'b.%' AND substr(room, 3, 22) IN (SELECT k FROM arch)) LIMIT ?", t - k.chat * d, max + 1);
        if (rows.length > max) more = true;
        for (const r of rows.slice(0, max)) {
          for (const f of this.all('SELECT fid FROM files WHERE room = ? AND msg = ?', r.room, r.id)) { files += this.forgetFile(f.fid); fids.push(f.fid); }
          this.sql.exec('DELETE FROM msgs WHERE room = ? AND seq = ?', r.room, r.seq); text += r.size;
          rooms.set(r.room, Math.max(rooms.get(r.room) || 0, r.seq));
        }
        for (const [room, seq] of rooms) { this.sql.exec('DELETE FROM unread WHERE room = ? AND lo < ?', room, seq); this.bump(room); }
      }
      if (k.files) {
        const rows = this.all('SELECT fid FROM files WHERE done = 1 AND msg IS NOT NULL AND at < ? LIMIT ?', t - k.files * d, max + 1);
        if (rows.length > max) more = true;
        for (const f of rows.slice(0, max)) { files += this.forgetFile(f.fid); fids.push(f.fid); }
      }
      if (k.arch) {
        this.sql.exec(NOTES);
        const rows = this.all('SELECT k, at FROM arch WHERE at < ? AND how != ? LIMIT ?', t - k.arch * d, 'kept-out', max + 1);
        if (rows.length > max) more = true;
        for (const a of rows.slice(0, max)) {
          const n = this.one('SELECT keys FROM keepnote WHERE k = ?', a.k), ks = [a.k, ...(n ? JSON.parse(n.keys) : [])];
          for (const key of ks) { const r = this.one('SELECT s, size FROM recs WHERE k = ?', key); if (r) { text += r.size; this.sql.exec('DELETE FROM recs WHERE s = ? AND k = ?', r.s, key); } }
          this.sql.exec('DELETE FROM keepnote WHERE k = ?', a.k);
          this.sql.exec('UPDATE arch SET how = ? WHERE k = ?', 'kept-out', a.k); // (the row stays: the booking's room is never opened again)
        }
      }
      this.put('kept', { day, more });
    });
    if (text || files) this.addUsage(-text, -files);
    for (const fid of fids) await removeFile(this.env, this.tid, fid).catch(() => this.sweepSoon());
    if (rooms.size || fids.length) { const c = this.changed(); this.broadcast({ t: 'sync', c }); }
    return more ? t + Math.min(MIN, d) : nextDay(t, d);
  },
};
