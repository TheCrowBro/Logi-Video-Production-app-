// Vdex for Organisations, the server: bookings shared with a freelancer or a guest (B2, idea 4; design §13.7). Such a
// member holds no key of the Bookings page, so an admin's device seals each booking they may see to each of their
// devices (js/org/shares.js) and leaves it here, signed. This server keeps the newest of each, opens nothing, and gives
// a member only the shares made for them. Who a share is for (a member id), an opaque id and tag the admin's device
// chose, its size and times are all it learns. Methods of the Team object (team.mjs adds them to its prototype), kept
// here so the team's own file changes little.
import { LIMITS, FRAMES, MAGIC, SCOPE_ID, mayRoom, dayOfRoom } from '../../js/org/proto.js';
import { verify as verifySig, b64u, sha256, utf8 } from '../../js/org/keys.js';
import { hooks } from './index.mjs';
import { unitDaysOk } from './unit.mjs'; // (a share's shoot days: B5b)
import { now, limit, refuse } from './secrets.mjs';

const B22 = /^[A-Za-z0-9_-]{22}$/, BROOM = /^b\.[A-Za-z0-9_-]{22}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isSafeInteger(v);
// Who may be shared with: a freelancer or a guest the log has in the team (an invitation too: it is shared once in).
const sharable = (st, mid) => typeof mid === 'string' && Object.prototype.hasOwnProperty.call(st.members, mid) && st.members[mid].state !== 'gone' && (st.members[mid].role === 'freelancer' || st.members[mid].role === 'guest');

export const shareOps = {
  // A member's shares go when they do, and when they are no longer a freelancer or guest (team.mjs, in the entry's
  // transaction). What they took is given back to the team's room.
  dropShares(mid) {
    const freed = (this.one('SELECT COALESCE(SUM(size), 0) AS n FROM shares WHERE mid = ?', mid) || { n: 0 }).n;
    this.sql.exec('DELETE FROM shares WHERE mid = ?', mid);
    this.unitDrop(mid); // (and the shoot days that were theirs: B5b, unit.mjs)
    if (freed) this.addUsage(-freed, 0);
  },
  // Booking chats (B2, the owner's decision of 10 December): a share may name the booking's room (`room`, `b.<key>`: the
  // record's own server key, which the server knows already), and a freelancer or guest is then let into that room as
  // one with Bookings is: its list and unread count, its pages, read marks, files, the live frames and the export. A
  // freelancer also posts there (guests only read: mayPost). Every road to a room asks this.
  inRoom(me, room) {
    if (me.role !== 'freelancer' && me.role !== 'guest') return mayRoom(me.role, me.scopes, room);
    if (dayOfRoom(room)) return this.inDay(me, room); // (a shoot day's room: only the days that are theirs, B5b: unit.mjs)
    if (!BROOM.test(String(room))) return mayRoom(me.role, me.scopes, room);
    if (!me.sharedRooms) me.sharedRooms = new Set(this.all('SELECT room FROM shares WHERE mid = ? AND gone = 0 AND room IS NOT NULL', me.mid).map(r => r.room)); // (once a request)
    return mayRoom(me.role, me.scopes, room, me.sharedRooms);
  },
  // The members a booking's room is shared with (for its live frames).
  sharedWith(room) { if (dayOfRoom(room)) return this.dayWith(room); return new Set(this.all('SELECT mid FROM shares WHERE room = ? AND gone = 0', String(room)).map(r => r.mid)); },
  // POST /t/:t/reseal (B2): an admin's device seals again, under the room's own key, a booking's messages written before
  // the switch (js/org/envelope.js resealMessage): the same message, version, epoch and size, the room flag set. The
  // server checks only that: it cannot read either, and every device checks the writer's signature inside. Nothing is
  // counted against the room for text (the size does not change); the room's change counter moves (an archive's copy
  // is confirmed only at the counter it was made at).
  op_reseal(b, x) {
    const me = this.count(this.admin(x)), items = b.items;
    if (!BROOM.test(String(b.room)) || !Array.isArray(items) || !items.length || items.length > LIMITS.pushItems) refuse('bad-request');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may);
    if (this.archived(b.room)) refuse('not-found');
    let taken = 0;
    this.state.storage.transactionSync(() => {
      for (const it of items) {
        if (!isObj(it) || !B22.test(String(it.id)) || !isInt(it.ver) || !isInt(it.e) || !isInt(it.f) || typeof it.ct !== 'string' || it.ct.length > LIMITS.messageSealed * 1.4) refuse('bad-request');
        const cur = this.one('SELECT ver, e, f, size FROM msgs WHERE room = ? AND id = ?', b.room, it.id);
        if (!cur || cur.ver !== it.ver || cur.e !== it.e || (cur.f & 2)) continue; // (gone, changed since, or sealed so already: nothing to do)
        let ct; try { ct = b64u.dec(it.ct); } catch { refuse('bad-request'); }
        if (it.f !== (cur.f | 2) || ct.length !== cur.size || String.fromCharCode(...ct.subarray(0, 4)) !== MAGIC.msg || ct[4] !== it.f || ct[5] !== SCOPE_ID.bookings || new DataView(ct.buffer, ct.byteOffset).getUint32(6) !== it.e) refuse('bad-request');
        this.sql.exec('UPDATE msgs SET f = ?, ct = ? WHERE room = ? AND id = ?', it.f, ct, b.room, it.id); taken++;
      }
      if (taken) this.bump(b.room);
    });
    return { taken };
  },
  // GET /t/:t/shares?since=<c>: this member's shares changed after c, a deleted one as { id, gone }. The admin's device
  // asks with all=1 for every share's member, id, tag and signing device (never its bytes), to see what it must put or take away.
  // POST, the admin's device: { put: [{ mid, id, tag, at, ct, sig, room? }], del: [{ mid, id, at, sig }] }, each signed
  // with the purpose `share` over { t, mid, id, tag, at, h } (h: the SHA-256 of ct, '' for a deletion). `room` (B2): the
  // booking's chat the share lets them into, sent only once the team seals booking rooms with their own keys. `reads`:
  // what the device's build reads, which the approvals floor holds a put to (§15.15).
  async op_shares(b, x, p) {
    if (b.put === undefined && b.del === undefined) {
      const me = this.count(this.device(x), 'read');
      if (p.all === '1') { if (!me.admin) refuse('forbidden'); const t0 = now(); if (t0 - (this.shareAllAt || 0) < limit('sharesAllEvery')) refuse('busy', { why: 'shares' }); this.shareAllAt = t0; const days = this.unitAll(); return { all: this.all('SELECT mid, id, tag, by, room FROM shares WHERE gone = 0').map(r => (days.has(r.mid + '|' + r.id) ? { ...r, days: days.get(r.mid + '|' + r.id) } : r)) }; } // (`days`: the shoot days' rooms it lets them into, B5b) // (`by`: the device that signed it, so one dropped since is sealed again; `room`: the chat it lets them into)
      // A page at most syncBytes long (their sizes first, then the bytes of those the page takes), in the order written.
      const since = Number(p.since) || 0, rows = this.all('SELECT id, c, size FROM shares WHERE mid = ? AND c > ? ORDER BY c LIMIT ?', me.mid, since, LIMITS.syncItems), out = [];
      let size = 0, more = rows.length === LIMITS.syncItems;
      for (const r of rows) {
        if (out.length && size + r.size > limit('syncBytes')) { more = true; break; }
        const x2 = this.one('SELECT id, by, at, c, gone, tag, ct, sig FROM shares WHERE mid = ? AND id = ?', me.mid, r.id); size += r.size;
        out.push(x2.gone ? { id: x2.id, c: x2.c, gone: true } : { id: x2.id, by: x2.by, at: x2.at, c: x2.c, tag: x2.tag, ct: x2.ct, sig: x2.sig });
      }
      return { shares: out, more, c: more ? out[out.length - 1].c : Math.max(since, this.counter()) };
    }
    const me = this.count(this.admin(x)), st = me.st, put = b.put || [], del = b.del || [];
    if (!Array.isArray(put) || !Array.isArray(del) || put.length + del.length < 1 || put.length + del.length > LIMITS.pushItems) refuse('bad-request');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may);
    // The approvals floor (§15.15) holds a share's put as it holds a push: an admin's device on an older Vdex (no `reads`)
    // could seal into a freelancer's or guest's share an edit the server refused it. A removal is never held.
    const floor = this.floor(); if (floor && put.length && !(isInt(b.reads) && b.reads >= floor)) refuse('proto', { why: 'floor', min: floor });
    const items = [];
    for (const it of [...put.map(i => ({ ...i, gone: false })), ...del.map(i => ({ ...i, gone: true }))]) {
      if (!isObj(it) || !B22.test(String(it.id)) || !isInt(it.at) || typeof it.sig !== 'string') refuse('bad-request');
      if (!it.gone && (typeof it.ct !== 'string' || !B22.test(String(it.tag)))) refuse('bad-request');
      if (!it.gone && it.ct.length > limit('shareSealed')) refuse('too-large');
      if (!it.gone && !sharable(st, it.mid)) refuse('not-found', { why: 'member' });
      if (!it.gone && it.room !== undefined && !BROOM.test(String(it.room))) refuse('bad-request');
      if (!it.gone && !unitDaysOk(it.days, it.room)) refuse('bad-request'); // (its shoot days: day rooms of that booking alone, B5b)
      const h = it.gone ? '' : b64u.enc(await sha256(utf8(it.ct)));
      if (!(await verifySig(me.sign, 'share', { t: this.tid, mid: it.mid, id: it.id, tag: it.gone ? '' : it.tag, at: it.at, h }, it.sig))) refuse('forbidden');
      items.push(it);
    }
    const t = now(); let delta = 0, taken = 0;
    this.state.storage.transactionSync(() => {
      for (const it of items) {
        const cur = this.one('SELECT at, size, gone, room FROM shares WHERE mid = ? AND id = ?', String(it.mid), it.id);
        if (cur && it.at <= cur.at) continue; // an older one, or the same one again: the newest stays
        if (it.gone && !cur) continue;
        if (!it.gone && !cur && this.one('SELECT COUNT(*) AS n FROM shares WHERE mid = ? AND gone = 0', it.mid).n >= limit('sharesPerMember')) refuse('busy', { why: 'shares' });
        const size = it.gone ? 0 : it.ct.length, c = (this.c = this.counter() + 1);
        if (!it.gone && delta + size - (cur ? cur.size : 0) > 0 && this.usage().text + delta + size - (cur ? cur.size : 0) > limit('quotaText', hooks.quota(this.face()).text)) refuse('quota-text');
        // (a put that names no room keeps the one it had: an admin's device on an older Vdex puts shares without it, B2)
        const room = it.gone ? null : it.room !== undefined ? String(it.room) : cur && !cur.gone ? cur.room : null;
        this.sql.exec('INSERT OR REPLACE INTO shares (mid, id, by, at, size, c, gone, tag, ct, sig, room) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', String(it.mid), it.id, me.did, it.at, size, c, it.gone ? 1 : 0, it.gone ? '' : it.tag, it.gone ? '' : it.ct, it.sig, room);
        // (a room no longer shared with them: their read mark and kept count there go, B2)
        this.unitPut(String(it.mid), it.id, it.gone ? [] : it.days, room); // (B5b: unit.mjs)
        if (cur && cur.room && room !== cur.room && !this.one('SELECT 1 AS x FROM shares WHERE mid = ? AND room = ? AND gone = 0', String(it.mid), cur.room)) { this.sql.exec('DELETE FROM reads WHERE mid = ? AND room = ?', String(it.mid), cur.room); this.sql.exec('DELETE FROM unread WHERE mid = ? AND room = ?', String(it.mid), cur.room); }
        delta += size - (cur ? cur.size : 0); taken++;
      }
      if (taken) this.put('counter', this.c);
    });
    if (delta) this.addUsage(delta, 0);
    if (taken) { const mids = new Set(items.map(i => i.mid)), c = this.counter(); this.broadcast({ t: FRAMES.sync, c }, a => mids.has(a.mid)); }
    return { taken, t };
  },
};
