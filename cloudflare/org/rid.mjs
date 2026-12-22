// Vdex for Organisations, the server: a team's routing number (B6). A company's provider is given addresses that name
// the team: where it sends a person back (sso.mjs), and later where it keeps the staff list (scim-proto.mjs). They never
// carry the team's id, but this: 32 hex digits made at random, which say nothing and can be looked up only here.
//
// The Team keeps its own number (kv `rid`), made the first time one is needed and the same until the team ends. The way
// back, from the number to the team, is a Mailbox object of its own, named 'r:' and the number, so it needs no new kind
// of object; its `m` holds only `route`, the team's id.
import { now, limit, reply, no, refuse, call } from './secrets.mjs';
import { newRid } from './scim-proto.mjs';

const RID = /^[0-9a-f]{32}$/;
const ridBox = (env, rid, op, body = {}) => call(env, 'MAILBOX', 'r:' + rid, op, body);
// The Mailbox's part. Reading one that is none writes nothing.
export const ridBoxOps = {
  op_ridSet(b) {
    if (typeof b.tid !== 'string' || !b.tid) return no('bad-request');
    const m = this.load() || {}; if (m.route && m.route !== b.tid) return no('conflict');
    if (m.route !== b.tid) { m.route = b.tid; this.save(m); }
    return reply({ ok: true });
  },
  op_ridGet() { const m = this.load(); return reply({ tid: (m && m.route) || null }); },
  async op_ridDrop(b, t) { const m = this.load(); if (m && m.route && m.route === b.tid) { delete m.route; this.save(m); await this.tidyLater(t); } return reply({ ok: true }); },
};

// For the Worker: the team a number names, or null. One that is found is kept ten minutes in each running copy of the
// Worker (a team that has ended refuses by itself); one that is not is never kept, so a number made a moment ago works.
// When the lookup cannot be asked: refused `server`, never taken for a number that names nobody.
const kept = new Map();
export async function teamOfRid(env, rid) {
  if (typeof rid !== 'string' || !RID.test(rid)) return null;
  const t = now(), c = kept.get(rid); if (c && t - c.at >= 0 && t - c.at < limit('ridKeptMs', 10 * 60e3)) return c.tid;
  const r = await ridBox(env, rid, 'ridGet'); if (r.status !== 200) refuse('server');
  kept.delete(rid); if (!r.body.tid) return null;
  if (kept.size >= 5000) kept.clear();
  kept.set(rid, { tid: r.body.tid, at: t }); return r.body.tid;
}

// The Team's part (team.mjs adds it to its prototype).
export const ridOps = {
  // The team's number, or null; with `make`, one is made if there is none. The way back is written first: a number the
  // team gives out always leads to it.
  async rid(make = false) {
    const have = this.kv('rid'); if (have || !make) return have;
    const rid = newRid(), r = await ridBox(this.env, rid, 'ridSet', { tid: this.tid }); if (r.status !== 200) refuse('server');
    const st = this.log(), first = this.kv('rid'); // (two at once: the first to be written stands)
    if (first || !st || st.ended || this.kv('going')) { await ridBox(this.env, rid, 'ridDrop', { tid: this.tid }).catch(() => null); if (first) return first; refuse('ended'); }
    this.put('rid', rid); return rid;
  },
  // The team ends: the way back goes. false: it did not, and the end tries again (team.mjs destroy()).
  async ridForget() {
    const rid = this.exists() ? this.kv('rid') : null; if (!rid) return true;
    const r = await ridBox(this.env, rid, 'ridDrop', { tid: this.tid }).catch(() => null); if (!r || r.status !== 200) return false;
    this.put('rid', null); return true;
  },
};
