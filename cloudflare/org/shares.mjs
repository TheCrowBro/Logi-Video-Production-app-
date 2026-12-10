// Vdex for Organisations, the server: bookings shared with a freelancer or a guest (B2, idea 4; design §13.7). Such a
// member holds no key of the Bookings page, so an admin's device seals each booking they may see to each of their
// devices (js/org/shares.js) and leaves it here, signed. This server keeps the newest of each, opens nothing, and gives
// a member only the shares made for them. Who a share is for (a member id), an opaque id and tag the admin's device
// chose, its size and times are all it learns. Methods of the Team object (team.mjs adds them to its prototype), kept
// here so the team's own file changes little.
import { LIMITS, FRAMES } from '../../js/org/proto.js';
import { verify as verifySig, b64u, sha256, utf8 } from '../../js/org/keys.js';
import { hooks } from './index.mjs';
import { now, limit, refuse } from './secrets.mjs';

const B22 = /^[A-Za-z0-9_-]{22}$/;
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
    if (freed) this.addUsage(-freed, 0);
  },
  // GET /t/:t/shares?since=<c>: this member's shares changed after c, a deleted one as { id, gone }. The admin's device
  // asks with all=1 for every share's member, id, tag and signing device (never its bytes), to see what it must put or take away.
  // POST, the admin's device: { put: [{ mid, id, tag, at, ct, sig }], del: [{ mid, id, at, sig }] }, each signed with the
  // purpose `share` over { t, mid, id, tag, at, h } (h: the SHA-256 of ct, '' for a deletion).
  async op_shares(b, x, p) {
    if (b.put === undefined && b.del === undefined) {
      const me = this.count(this.device(x), 'read');
      if (p.all === '1') { if (!me.admin) refuse('forbidden'); const t0 = now(); if (t0 - (this.shareAllAt || 0) < limit('sharesAllEvery')) refuse('busy', { why: 'shares' }); this.shareAllAt = t0; return { all: this.all('SELECT mid, id, tag, by FROM shares WHERE gone = 0') }; } // (`by`: the device that signed it, so one dropped since is sealed again)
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
    const items = [];
    for (const it of [...put.map(i => ({ ...i, gone: false })), ...del.map(i => ({ ...i, gone: true }))]) {
      if (!isObj(it) || !B22.test(String(it.id)) || !isInt(it.at) || typeof it.sig !== 'string') refuse('bad-request');
      if (!it.gone && (typeof it.ct !== 'string' || !B22.test(String(it.tag)))) refuse('bad-request');
      if (!it.gone && it.ct.length > limit('shareSealed')) refuse('too-large');
      if (!it.gone && !sharable(st, it.mid)) refuse('not-found', { why: 'member' });
      const h = it.gone ? '' : b64u.enc(await sha256(utf8(it.ct)));
      if (!(await verifySig(me.sign, 'share', { t: this.tid, mid: it.mid, id: it.id, tag: it.gone ? '' : it.tag, at: it.at, h }, it.sig))) refuse('forbidden');
      items.push(it);
    }
    const t = now(); let delta = 0, taken = 0;
    this.state.storage.transactionSync(() => {
      for (const it of items) {
        const cur = this.one('SELECT at, size, gone FROM shares WHERE mid = ? AND id = ?', String(it.mid), it.id);
        if (cur && it.at <= cur.at) continue; // an older one, or the same one again: the newest stays
        if (it.gone && !cur) continue;
        if (!it.gone && !cur && this.one('SELECT COUNT(*) AS n FROM shares WHERE mid = ? AND gone = 0', it.mid).n >= limit('sharesPerMember')) refuse('busy', { why: 'shares' });
        const size = it.gone ? 0 : it.ct.length, c = (this.c = this.counter() + 1);
        if (!it.gone && delta + size - (cur ? cur.size : 0) > 0 && this.usage().text + delta + size - (cur ? cur.size : 0) > limit('quotaText', hooks.quota(this.face()).text)) refuse('quota-text');
        this.sql.exec('INSERT OR REPLACE INTO shares VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', String(it.mid), it.id, me.did, it.at, size, c, it.gone ? 1 : 0, it.gone ? '' : it.tag, it.gone ? '' : it.ct, it.sig);
        delta += size - (cur ? cur.size : 0); taken++;
      }
      if (taken) this.put('counter', this.c);
    });
    if (delta) this.addUsage(delta, 0);
    if (taken) { const mids = new Set(items.map(i => i.mid)), c = this.counter(); this.broadcast({ t: FRAMES.sync, c }, a => mids.has(a.mid)); }
    return { taken, t };
  },
};
