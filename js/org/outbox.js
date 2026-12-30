// Vdex for Organisations: what waits to be sent, in order, across restarts (docs/organisations-design.md §7.4, §8.5,
// §8.8, §9.3, §25.11). One thing to send is one value in the cache's `out` store, sealed like everything there; a
// record's edit itself waits beside the record (`recs`: `local`, with the `base` it started from) and a message
// beside its room (`msgs`), so a restart loses nothing.
//
//  - A record is sealed when it is sent, never before: the latest edit, on top of the version the server last
//    confirmed. An edit made while a push is on its way only moves the edit; when the answer comes the confirmed copy
//    becomes the new base, and what moved on is sent again on top. So nothing is sent over a merged result, and
//    nothing is lost (§8.8).
//  - Before anything is sent, this device signs `lapse` for invitations that ran out and changes the key of every
//    scope that is due and that it holds (§7.4); what belongs to a due scope is held back until the new key is in.
//  - What the server refuses for good moves to Not saved, with what it was and why, and stays until the person tries
//    again or discards it. `read-only` and `over-seats` are no refusal of an item: the team's gate has closed, and
//    what was queued waits.
//  - Log entries are never queued signed: log() builds, signs and sends one now, on this device's own head, and builds
//    it again if another device got there first.
import { LIMITS, TIMES, SCOPES, scopeOfKind, scopeOfRoom, mayWriteKind, BUDGET_READS, floorFor } from './proto.js';
import { dayOfRoom, lockOf } from './proto.js';   // (B5b: a shoot day's room; B5d: the device lock rule)
const isDay = room => !!dayOfRoom(room);
import { b64u, blindOf, newScope, kcOf, ringWith } from './keys.js';
import { append, reduce, dueFor, holders, scopesOf, roleOf } from './log.js';
import { sealRecord, sealMessage, pvOf, EnvelopeError } from './envelope.js';
import { check } from './shape.js';
import { merge3, MergeError } from './merge3.js';
import { ApiError } from './api.js';
import * as live from './live.js';
import * as act from './act.js'; // the admin activity log's entries (B2, idea 9)

const kindOf = rid => rid.slice(0, rid.indexOf(':'));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const NET = ['offline', 'timeout', 'server', 'not-ready', 'closed', 'busy', 'busy-day'];   // tried again later, by itself
const SHUT = ['read-only', 'over-seats'];
let cur = null, paused = false;

function wire(team) {
  const x = team._;
  if (!x.out) {
    Object.assign(x, { items: new Map(), byRid: new Map(), byMsg: new Map(), dirty: new Set(), going: new Set(), flushing: false, lastKey: 0, tries: 0, timer: 0, lapsed: new Map(), own: b64u.enc(crypto.getRandomValues(new Uint8Array(9))), toJot: new Set(), jots: new Map(), jotted: Promise.resolve(), jotAt: 0, saying: 0 });
    x.out = { queue: rids => queue(x, rids), log: build => doLog(x, build), fail: (rid, why) => fail(x, rid, why), done: rid => done(x, rid), load: first => load(x, first), busy: () => x.dirty.size > 0 || x.flushing || x.going.size > 0 || x.saying > 0, mine: rid => x.dirty.has(rid) || x.going.has(rid), drain: () => doDrain(x), rekey: (s, e) => rotate(x, s, st => st.scopes[s].e === e && roleOf(st, x.me.did) === 'admin'), kick: () => { if (!x.kicked) { x.kicked = true; setTimeout(() => { x.kicked = false; if (cur && cur._ === x) kick(cur); }, 0); } } };
  }
  cur = team;
  return x;
}
const nextKey = x => (x.lastKey = Math.max(x.lastKey + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000)));
const putItem = (x, key, t = null) => (t ? t.put('out', key, x.items.get(key)) : x.db.put('out', key, x.items.get(key)));
async function dropItem(x, key, t = null) { const it = x.items.get(key); if (!it) return; x.items.delete(key); if (it.kind === 'rec') x.byRid.delete(it.rid); if (it.kind === 'msg') x.byMsg.delete(it.id); if (t) t.del('out', key); else await x.db.del('out', key); }
// The queue, read from the cache: at a start, and whenever another tab says it has written to it.
// Only the tab that leads writes a team's records (§5.7). A tab that follows hands each of its edits over as an item
// of the queue that carries the edit itself (`edit`: the body, and what it started from); the leader takes those in
// here, in the order they were written, and from then on they are its own edits that wait. Until then the following
// tab shows its own edit from the item.
async function load(x, first = false) {
  const mine = x.leader ? [] : [...x.items].filter(([, it]) => it.edit && (x.dirty.has(it.rid) || x.going.has(it.rid)));
  x.items.clear(); x.byRid.clear(); x.byMsg.clear();
  const edits = [], reads = [];
  for (const { key, value } of await x.db.all('out')) {
    x.lastKey = Math.max(x.lastKey, key);
    if (x.leader && value.own === x.own) continue;                  // (this page's own safe copy of an edit it still holds: jot())
    if (value.kind === 'rec' && has(value, 'edit')) { edits.push([key, value]); if (x.leader) continue; }
    if (value.kind === 'read' && value.from && x.leader) { reads.push([key, value]); continue; }
    x.items.set(key, value); if (value.kind === 'rec') x.byRid.set(value.rid, key); if (value.kind === 'msg') x.byMsg.set(value.id, key);
  }
  if (!x.leader) { for (const [, it] of edits) { if (it.edit) x.local.set(it.rid, { body: it.edit.body, text: x.sync.text(kindOf(it.rid), it.edit.body), base: it.edit.base || null, at: it.at }); else x.local.delete(it.rid); } for (const [k, it] of mine) x.items.set(k, it); return; }
  const taken = [], asked = [];
  for (const [, it] of edits) {
    const had = x.local.get(it.rid), kind = kindOf(it.rid), row = x.rows.get(x.ridKey.get(it.rid)), at = had ? had.base : row && row.ok ? row : null;
    // (a safe copy older than what its page went on to merge the edit with, or had sent: what the cache holds beside the record is the later)
    if (it.own && it.edit && at && at.ver > (it.edit.base ? it.edit.base.ver : 0)) { if (had && !taken.includes(it.rid)) taken.push(it.rid); continue; }
    if (!it.edit) x.local.delete(it.rid);
    else if (has(it.edit, 'from')) { const why = await takeOver(x, it, had); if (why) asked.push([it.rid, why]); }
    else { x.local.set(it.rid, { body: it.edit.body, text: x.sync.text(kind, it.edit.body), base: had ? had.base : it.edit.base || null, at: it.at }); if (!had) await x.sync.rebase(it.rid); }   // (a version this tab took in meanwhile: merged, as from any device)
    if (!taken.includes(it.rid)) taken.push(it.rid);
  }
  for (const [, it] of reads) await readNow(x, it.room, it.seq);
  if (first) for (const rid of x.local.keys()) if (!x.byRid.has(rid) && !taken.includes(rid)) taken.push(rid);   // (an edit whose place in the queue was never written: queued again)
  if (taken.length) await queue(x, taken);
  for (const [rid, why] of asked) await fail(x, rid, why);
  if (edits.length || reads.length) await x.db.tx(['out'], t => { for (const [key] of [...edits, ...reads]) t.del('out', key); });
}
// An edit handed over by a tab that follows: what the person changed of what that tab's page showed (`from`), put on
// top of what this tab holds now (its own edit that waits, or the version it holds), exactly as a version from another
// device would be merged with it (§5.7, §8.6). A field both tabs changed keeps the later (the follower's) and offers the
// other; a record deleted meanwhile goes to Not saved; one deleted there over a newer version stays deleted, said.
async function takeOver(x, it, had) {
  const rid = it.rid, kind = kindOf(rid), text = x.sync.text, k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null;
  const held = row && row.ok && row.ver > 0 ? { ver: row.ver, body: row.body } : null;
  const now = had ? had.body : held ? held.body : null, base = had ? had.base : held || it.edit.base || null;
  let body = it.edit.body, why = '';
  if (text(kind, it.edit.from) !== text(kind, now)) {
    try {
      const m = merge3(kind, it.edit.from, body, now);
      if (m.gone === 'theirs') why = 'deleted';
      else if (m.gone === 'mine') { body = null; x.sync.notice({ id: 'kept-deleted:' + rid + ':' + (held ? held.ver : 0), kind: 'deleted-over', rid }); }
      else {
        const t2 = text(kind, m.merged);
        if (t2.startsWith('bad:') && !text(kind, body).startsWith('bad:')) why = 'merge';
        else { body = m.merged === null || t2.startsWith('bad:') ? m.merged : check(kind, m.merged).body; if (m.conflicts.length) await x.sync.keepConflict(rid, m.conflicts); }
      }
    } catch (e) { if (!(e instanceof MergeError)) throw e; why = 'merge'; }
  }
  if (!why && held && text(kind, body) === text(kind, held.body)) { x.local.delete(rid); return ''; }   // as this tab holds it: nothing waits
  x.local.set(rid, { body, text: text(kind, body), base, at: it.at });
  return why;
}

/* ------------------------------------------------ records that wait ------------------------------------------------ */
// record(team, rid): called by team.changed() for each record whose edit it has just put in memory. The write into
// the cache follows at once, in one transaction for the edit and its place in the queue; until it is done the
// change is held in memory, and a page closed in that instant is asked to wait.
export function record(team, rid) {
  const x = wire(team); x.dirty.add(rid);
  if (x.leader && x.on) { x.toJot.add(rid); if (!x.jotAt) x.jotAt = setTimeout(() => { x.jotAt = 0; jot(x); }, 0); }
  if (x.flushing) return;
  x.flushing = true;
  x.run(async () => { const rids = [...x.dirty], jots = [...x.jots.values()]; x.dirty.clear(); x.toJot.clear(); x.jots.clear(); x.flushing = false; x.going = new Set(rids); try { await x.jotted; await (x.leader ? queue(x, rids, jots) : hand(x, rids)); } finally { x.going = new Set(); } }).then(() => { if (x.leader) { kick(team); x.tell({ t: 'in' }); } else x.tell({ t: 'out' }); }, e => { x.flushing = false; console.error('org:', e); });
}
// The tab that leads writes an edit in its turn, and that turn may be the network's: a push or a pull that hangs keeps
// it for as long as a request may take. So an edit that has to wait is also written into the cache at once, as a tab that
// follows hands one over: a page closed (or ended by the phone) meanwhile loses nothing, and its next start takes it in.
// queue() takes the copy away in the transaction that writes the edit itself; load() passes over this page's own (`own`).
function jot(x) {
  if (!x.toJot.size) return;
  x.jotted = x.jotted.then(() => {
    const rids = [...x.toJot]; x.toJot.clear(); if (!rids.length) return undefined;
    return x.db.tx(['out'], t => { for (const rid of rids) { const l = x.local.get(rid); if (!x.jots.has(rid)) x.jots.set(rid, nextKey(x)); t.put('out', x.jots.get(rid), { kind: 'rec', rid, own: x.own, edit: l ? { body: l.body, base: l.base || null } : null, tries: 0, error: '', at: Date.now() }); } });
  }).catch(e => console.warn('org:', e));
}
// In a tab that follows: each edit goes into the queue as it is, for the tab that leads to take in.
async function hand(x, rids) {
  const keys = [];
  for (const rid of rids) { const loc = x.local.get(rid), key = nextKey(x); x.items.set(key, { kind: 'rec', rid, edit: loc ? { body: loc.body, base: loc.base || null, ...(has(loc, 'from') ? { from: loc.from } : {}) } : null, tries: 0, error: '', at: Date.now() }); x.byRid.set(rid, key); keys.push(key); }
  await x.db.tx(['out'], t => { for (const key of keys) putItem(x, key, t); });
}
async function queue(x, rids, jots = []) {
  const rows = [], dels = [], touched = [], gone = [];
  for (const rid of rids) {
    const scope = scopeOfKind(kindOf(rid)), loc = x.local.get(rid); let k = x.ridKey.get(rid);
    if (!k) { if (!loc || !x.ring[scope]) continue; k = await blindOf(x.ring[scope].blind, rid); x.ridKey.set(rid, k); }
    let row = x.rows.get(k); if (!row) { row = { s: scope, k, rid, ver: 0, ct: '', ok: false }; x.rows.set(k, row); }
    row.rid = rid;
    const key = x.byRid.get(rid);
    if (loc) {
      rows.push(row);
      if (key === undefined) { const nk = nextKey(x); x.items.set(nk, { kind: 'rec', rid, k, tries: 0, error: '', at: Date.now() }); x.byRid.set(rid, nk); touched.push(nk); }
      else { const it = x.items.get(key); if (it.error && it.error !== 'deleted') { it.error = ''; it.tries = 0; touched.push(key); } }   // edited again after a refusal: tried again
    } else {
      if (key !== undefined) gone.push(key);
      if (!(row.ver > 0) && !row.bad) { x.rows.delete(k); x.ridKey.delete(rid); dels.push(k); } else rows.push(row); // made and deleted here before it was ever sent: nothing is left of it
    }
  }
  const out = r => { const l = x.local.get(r.rid); return { s: r.s, rid: r.rid, ver: r.ver || 0, e: r.e || 0, f: r.f || 0, hn: r.hn || 0, ct: r.ct || '', ok: !!r.ok, ...(r.bad ? { bad: r.bad } : {}), ...(l ? { local: { body: l.body, over: !!l.over }, base: l.base || null } : {}) }; };
  await x.db.tx(['recs', 'out'], async t => { for (const r of rows) t.put('recs', r.k, out(r)); for (const k of dels) t.del('recs', k); for (const key of touched) putItem(x, key, t); for (const key of gone) await dropItem(x, key, t); for (const key of jots) t.del('out', key); });
}
// The edit of a record is through (sent, or merged away): nothing of it waits any more.
async function done(x, rid) { const key = x.byRid.get(rid); if (key !== undefined) await dropItem(x, key); }
// Refused for good: it moves to Not saved, with its reason, and is not sent again until the person says so.
async function fail(x, rid, why) {
  let key = x.byRid.get(rid);
  if (key === undefined) { key = nextKey(x); x.items.set(key, { kind: 'rec', rid, k: x.ridKey.get(rid) || '', tries: 0, error: '', at: Date.now() }); x.byRid.set(rid, key); }
  const it = x.items.get(key); it.error = why; await putItem(x, key);
  x.emit('refused', { rid, why, id: key });
}

/* ---------------------------------------------------- the log ---------------------------------------------------- */
// log(team, op, body, { wraps, bundle, pack, mail }) → the entry, once the server has taken it. `wraps` may be a
// function of the state after the entry (a wrap is judged against that state). OrgLogError: this device's own reducer
// refuses the entry, and it is never sent. ApiError: the server's refusal.
export function log(team, op, body, extra = {}) { const x = wire(team); return x.run(() => doLog(x, () => ({ op, body, extra }))).then(r => r && r.entry); }
// build(state) → { op, body, extra } | null (nothing to do any more), asked again each time the head has moved.
// extra.still(): asked once the entry is signed, just before it is sent; false sends nothing (→ null).
// `first` (B6): an entry another device signed at this head (the primary admin's step-down), sent before this one in one
// batch; when the head has moved past it, ApiError 'conflict' (why 'handover'): it is to be signed again.
// Nothing is signed for a team this device is out of (the history alert, removed, or the team deleted): the screens
// offer nothing that would, and the engine refuses it too (§7.6, §11.7), with the reason the device has.
const outError = x => new ApiError(x.gone === 'ended' ? 'ended' : x.gone === 'removed' ? 'removed' : 'alert', { status: x.gone === 'ended' ? 410 : 403 });
// How often an entry is built again because the head had moved: five times for what people do at the same moment, and once
// for each scope. When a device or a member is taken out, every scope falls due at once, and the other devices change the
// keys one after another, each change an entry of its own: what the person asked for here has to outlast all of them.
const HEAD_TRIES = 5 + SCOPES.length;
async function doLog(x, build) {
  for (let i = 0; i < HEAD_TRIES; i++) {
    if (x.gone) throw outError(x);
    const st = x.state, plan = await build(st);
    if (!plan) return null;
    const first = plan.first || null;
    if (first && first.prev !== st.head) throw new ApiError('conflict', { status: 409, body: { error: 'conflict', why: 'handover' } });
    const st1 = first ? await reduce(st, first) : st;
    const entry = await append(st1, x.me, plan.op, plan.body, Date.now());
    const next = await reduce(st1, entry), extra = plan.extra || {};
    const wraps = typeof extra.wraps === 'function' ? await extra.wraps(next) : extra.wraps;
    if (extra.still && !(await extra.still())) return null;      // (asked last thing before it is sent: still wanted?)
    let res;
    try { res = await x.req('log', { body: { prev: st.head, entries: first ? [first, entry] : [entry], ...(wraps && wraps.length ? { wraps } : {}), ...(extra.bundle ? { bundle: extra.bundle } : {}), ...(extra.pack ? { pack: extra.pack } : {}), ...(extra.mail ? { mail: extra.mail } : {}), ...(extra.email ? { email: extra.email } : {}), ...(extra.own && extra.own.length ? { own: extra.own } : {}) } }); } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'head') throw e;
      const was = x.head.n;                                        // another device got there first: its entries, verified, then again
      await x.sync.takeLog(e.body && e.body.log, e.body && e.body.head);
      if (x.gone) throw outError(x);
      if (x.head.n === was) throw e;
      continue;
    }
    if (first) await x.sync.applyOwn(first, st1);
    await x.sync.applyOwn(entry, next);
    return { entry, res };
  }
  throw new ApiError('head', { status: 409 });
}
// What a device does for the team before it sends anything (§7.4): `lapse` for invitations past their time by this
// device's own clock (the server checks its own too), and for guests in the team past their end (B2: any device of the
// team signs it, as for an invitation; the server already refuses the guest's own devices from that end), then a new
// key for every due scope this device holds, with a wrap for itself, for the recovery key and for every other holder in
// the same request.
const lapses = (m, now) => !!m && ((m.state === 'invited' && now > m.exp) || (m.state === 'member' && !!m.until && now > m.until));
async function dueWork(x) {
  for (const d of dueFor(x.state, x.me.did, Date.now())) {
    if (x.gone) return;
    if (d.do === 'lapse') {
      if (Date.now() - (x.lapsed.get(d.mid) || 0) < 60e3) continue;
      x.lapsed.set(d.mid, Date.now());
      try { await doLog(x, s => (lapses(s.members[d.mid], Date.now()) ? { op: 'lapse', body: { mid: d.mid } } : null)); } catch (e) { if (!(e instanceof ApiError) || NET.includes(e.code)) throw e; }   // the server's clock is not past it yet: later
    } else { try { await rotate(x, d.s); } catch (e) { if (!(e instanceof ApiError) || !REFUSED_KEY.includes(e.code)) throw e; } }   // the server would not take this device's new key: another holder changes it, and what else waits here still goes
  }
}
const REFUSED_KEY = ['bad-wrap', 'wrap-refused', 'bad-entry', 'bad-request', 'busy'];
// `why(state)`: asked instead of "is the scope due" (an admin's device may change a key at any time, by the log's rule 8).
async function rotate(x, s, why = null) {
  if (!x.ring[s]) return false;                                    // no key of this scope yet: another holder changes it
  const key = newScope().key, blind = x.ring[s].blind, kc = await kcOf(key, blind); let e = 0;   // a new key; the scope's blind key stays
  const did = x.me.did;
  const took = await doLog(x, st => {
    if (!(why ? why(st) : st.scopes[s].due) || !scopesOf(st, did).includes(s)) return null;
    e = st.scopes[s].e + 1;
    // The server takes a new key only with a wrap for every holder after the entry (§6.4): all of them go with it.
    return { op: 'rotate', body: { s, e, kc }, extra: { wraps: next => x.sync.wrapsFor(next, holders(next, s).map(id => ({ s, e, to: id })), { [s]: { blind, keys: { [e]: key } } }) } };
  });
  if (!took) return false;
  x.ring[s] = ringWith(x.ring[s], e, key, blind);
  await x.db.put('meta', 'ring', x.ringOut());
  return true;
}

/* ------------------------------------------------------ messages ------------------------------------------------------ */
// message(team, { room, id, ver, text, mentions, files, reply, gone }) → { id }. Without an id: a new message. With
// one: an edit (the same id, the next version) or, with `gone`, a deletion. It is kept beside its room and shown as
// "Sending…" until the server has given it its place.
export function message(team, m) {
  const x = wire(team), id = m.id || b64u.enc(crypto.getRandomValues(new Uint8Array(16))).slice(0, 22);
  if (!scopeOfRoom(m.room)) throw new ApiError('bad-request', { status: 400 });
  const kept = x.run(async () => {
    const c = await x.sync.chat(m.room), had = await x.db.get('msgs', [m.room, 'p', id]), seq = c.ids.get(id), held = seq ? c.msgs.get(seq) : null, at = Date.now();
    if (m.id && !held && !had) throw new ApiError('not-found', { status: 404 });
    if (had && !held && m.gone) { const key = x.byMsg.get(id); await x.db.tx(['msgs', 'out'], async t => { t.del('msgs', [m.room, 'p', id]); if (key !== undefined) await dropItem(x, key, t); }); x.emit('change', { rids: [], rooms: [m.room] }); return; } // written and deleted before it was sent
    const ver = held ? held.ver + 1 : 1, mid = held ? held.mid : x.mid();
    const p = { room: m.room, id, ver, mid, at, ...(m.gone ? { gone: true } : { text: String(m.text === undefined ? '' : m.text), mentions: m.mentions || [], files: m.files || [], ...(m.reply ? { reply: m.reply } : {}), ...(ver > 1 ? { edited: { by: x.mid(), at } } : {}) }) };
    let key = x.byMsg.get(id);
    if (had && had.q) p.q = had.q;
    if (key === undefined) { key = nextKey(x); if (!p.q) p.q = key; x.items.set(key, { kind: 'msg', room: m.room, id, tries: 0, error: '', at }); x.byMsg.set(id, key); } else { const it = x.items.get(key); it.error = ''; it.tries = 0; }
    await x.db.tx(['msgs', 'out'], t => { t.put('msgs', [m.room, 'p', id], p); putItem(x, key, t); });
    x.emit('change', { rids: [], rooms: [m.room] });
  });
  x.saying++;                                                       // (a page closed before it is in the cache is asked to wait)
  kept.then(() => { x.saying--; if (x.leader) kick(team); else x.tell({ t: 'out' }); }, () => { x.saying--; });
  return kept.then(() => ({ id }));
}
async function sendMsg(x, key, it) {
  const pk = [it.room, 'p', it.id], p = await x.db.get('msgs', pk), scope = scopeOfRoom(it.room);
  if (!p) return dropItem(x, key);
  const failed = async why => { it.error = why; p.failed = why; await x.db.tx(['msgs', 'out'], t => { t.put('msgs', pk, p); putItem(x, key, t); }); x.emit('refused', { room: it.room, id: it.id, why, item: key }); x.emit('change', { rids: [], rooms: [it.room] }); };
  // A booking's room shared with this freelancer (B2): written with the room's own key, given in the share, for the
  // Bookings key's epoch now; until it has come (the admin's device shares it again after a new key) the message waits.
  const given = !x.scopes().includes(scope) && scope === 'bookings' && roleOf(x.state, x.me.did) === 'freelancer' && x.roomKeys && x.roomKeys.get(it.room);
  if (!x.scopes().includes(scope) && !given) return failed('forbidden');
  const sc = x.state.scopes[scope];
  if (given ? !given.keys[sc.e] : sc.due || !x.ring[scope] || !x.ring[scope].keys[sc.e]) return 'held';
  // Once every device of the team reads it, a booking's message is sealed with its room's key (ROOM_READS, B2).
  const keyed = !!given || (scope === 'bookings' && !!x.team && x.team.roomsReady === true) || isDay(it.room); // (a shoot day's room: always with its own key, B5b)
  const c = await x.sync.chat(it.room);
  let sealed = p.sealed && p.sealed.e === sc.e ? p.sealed : null;      // sent before and not answered: the same bytes again, which answers the same place
  if (!sealed) {
    const seq = c.ids.get(it.id), held = seq ? c.msgs.get(seq) : null, top = Math.max(0, ...c.msgs.keys()), last = top ? c.msgs.get(top) : null;
    try {
      const s = await sealMessage({ tid: x.tid, me: x.me, head: x.head, ring: x.ring, room: it.room, id: it.id, ver: p.ver, after: held ? held.after : last ? [last.seq, last.id, last.mid] : [0, '', ''], mid: p.mid, ...(p.gone ? { gone: true } : { text: p.text, mentions: p.mentions, files: p.files, reply: p.reply, edited: p.edited }), at: p.at,
        ...(keyed ? { keyed: true, epoch: sc.e, roomKey: (r, e) => (given ? given.keys[e] || null : null) } : {}) });
      sealed = { e: s.e, f: s.f, ct: s.ct };
    } catch (e) { if (!(e instanceof EnvelopeError)) throw e; return failed(e.code === 'size' ? 'too-large' : e.code); }
    p.sealed = sealed; await x.db.put('msgs', pk, p);
  }
  let r;
  const seqH = c.ids.get(it.id), entry = await act.seal(x, act.filesActs(x, it.room, p, seqH ? c.msgs.get(seqH) : null)); // files added or taken away (B2, idea 9)
  try { r = await x.req('msg', { body: { room: it.room, id: it.id, ver: p.ver, e: sealed.e, f: sealed.f, ct: sealed.ct, files: p.gone ? [] : (p.files || []).map(f => f.fid), ...(entry ? { act: entry } : {}) } }); } catch (e) {
    if (!(e instanceof ApiError) || NET.includes(e.code) || e.code === 'removed' || e.code === 'ended' || e.code === 'unauthorised') throw e;
    if (SHUT.includes(e.code)) { shut(x, e.code); return 'shut'; }
    if (e.code === 'epoch') { p.sealed = null; await x.db.put('msgs', pk, p); return 'epoch'; }
    if (e.code === 'replay') { await x.sync.tail(it.room); const s2 = c.ids.get(it.id), h2 = s2 ? c.msgs.get(s2) : null; if (h2 && h2.ver >= p.ver) { await x.db.tx(['msgs', 'out'], async t => { t.del('msgs', pk); await dropItem(x, key, t); }); return 'sent'; } }
    // A file it names is no longer on the server: an upload no message names is deleted 7 days after it finished
    // (team.mjs), so a message held here longer names a file that is gone. Never lost without a word: it goes to Not
    // saved as `file-gone`, naming the files, and the person sends them again.
    if (e.code === 'not-found' && e.body && e.body.why === 'file') { const gone = new Set(Array.isArray(e.body.fids) ? e.body.fids : []); it.lost = p.lost = (p.files || []).filter(f => gone.has(f.fid)).map(f => String(f.name || 'a file').slice(0, 200)); return failed('file-gone'); }
    return failed(e.code);
  }
  await x.db.tx(['msgs', 'out'], async t => { t.del('msgs', pk); await dropItem(x, key, t); });
  await x.sync.frame({ t: 'msg', room: it.room, seq: r.seq, id: it.id, ver: p.ver, mid: p.mid, e: sealed.e, f: sealed.f, at: r.at, ct: sealed.ct });
  return 'sent';
}
// read(team, room, seq): this member has read the room up to seq. Marks only go up; the member's other devices hear.
export function read(team, room, seq) {
  const x = wire(team);
  return x.run(async () => {
    const c = await x.sync.chat(room); if (!(seq > c.read)) return false;
    if (!x.leader) { const key = nextKey(x); x.items.set(key, { kind: 'read', room, seq, from: 1, tries: 0, error: '', at: Date.now() }); await putItem(x, key); return true; }   // the tab that leads moves the mark
    return readNow(x, room, seq);
  }).then(v => { if (v) { if (x.leader) kick(team); else x.tell({ t: 'out' }); } return v; });
}

async function readNow(x, room, seq) {
  await x.sync.frame({ t: 'read', room, seq });
  if (live.mark(room, seq)) return true;                              // over the socket, where one is up
  let key = [...x.items].find(([, it]) => it.kind === 'read' && it.room === room);
  if (key) { key[1].seq = Math.max(key[1].seq, seq); key = key[0]; } else { key = nextKey(x); x.items.set(key, { kind: 'read', room, seq, tries: 0, error: '', at: Date.now() }); }
  await putItem(x, key);
  return true;
}

/* ----------------------------------------------------- draining ----------------------------------------------------- */
// The team's gate has closed (read-only, or over its seats): what is queued waits. It opens when the billing state
// changes; and once a minute one push is tried, in case nobody said so.
function shut(x, code) { x.closedAt = Date.now(); if (x.closed !== code) { x.closed = code; x.emit('billing', x.billing); x.tell({ t: 'in', billing: true }); } }
// drain(team): sends what waits, in order. One at a time, in step with the pulls. A failure to reach the server
// leaves everything as it is; it is tried again after 2 s, 5 s, 15 s, 60 s, then every 5 minutes, and at once when
// the connection returns.
export function drain(team) { const x = wire(team); return x.run(() => doDrain(x)); }
const kick = team => { drain(team).catch(e => { if (!(e instanceof ApiError)) console.error('org:', e); }); };
async function doDrain(x) {
  clearTimeout(x.timer); x.timer = 0;
  if (paused || x.gone || x.locked || x.stopped || !x.leader) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false && x.tries > 0) return again(x);   // the browser has no network: not worth asking yet
  try {
    await dueWork(x);
    let sent = false;
    if (!x.closed || Date.now() - (x.closedAt || 0) > 60e3) { const was = x.closed; x.closed = ''; sent = await pushRecords(x); sent = (await sendMessages(x)) || sent; if (was && !x.closed) x.emit('billing', x.billing); }
    await sendReads(x);
    x.tries = 0;
    if (sent && !x.gone) await x.sync.pull('push');                 // after its own push (§8.4)
  } catch (e) {
    if (e instanceof x.sync.Stop) return;
    if (e instanceof ApiError && (NET.includes(e.code) || e.code === 'head')) return again(x);
    if (e instanceof ApiError && (e.code === 'removed' || e.code === 'ended' || e.code === 'unauthorised')) return;
    throw e;
  }
}
function again(x) { const ms = TIMES.outboxRetryMs[Math.min(x.tries, TIMES.outboxRetryMs.length - 1)]; x.tries++; clearTimeout(x.timer); x.timer = setTimeout(() => { if (cur && cur._ === x) kick(cur); }, ms); }
// An admin's write of a freelancer's days names the freelancer (B4b review: cloudflare/org/fown.mjs), so the record is
// theirs to write on the server, even where someone else wrote it first.
const ownOf = (x, role, kind, body) => { const m = kind === 'avail' && role === 'admin' && body && typeof body.id === 'string' ? x.state.members[body.id] : null; return m && m.role === 'freelancer' && m.state !== 'gone' ? { own: body.id } : {}; };
// The approvals floor (§15.15): every push says what this build reads (`reads`), and an admin's write of team:main names
// the level its rule needs of every writer (`floor`: proto.js floorFor, TB_READS while a Team Budget approval is on, APPR_READS while anything else needs approval, else 0), which the server
// then holds older devices to (cloudflare/org/team.mjs op_push). Sent with each team:main, so the server's floor follows
// the rule as merged, whichever admin wrote it last.
const floorOf = (role, rid, body) => (role === 'admin' && rid === 'team:main' && body ? { floor: floorFor(body.approve) } : {});
// …and the device lock rule (B5d, §15.21), which the server keeps and tells every device: sent with each team:main that has one.
const lockItem = (role, rid, body) => (role === 'admin' && rid === 'team:main' && body && lockOf(body.lock) ? { lock: lockOf(body.lock) } : {});
async function pushRecords(x) {
  let any = false;
  for (let round = 0; round < 12; round++) {
    const batch = [], role = roleOf(x.state, x.me.did), scopes = scopesOf(x.state, x.me.did); let bytes = 0, behind = false;
    for (const [key, it] of [...x.items]) {
      if (it.kind !== 'rec' || it.error) continue;
      const rid = it.rid, kind = kindOf(rid), scope = scopeOfKind(kind); let loc = x.local.get(rid);
      if (!loc) { await dropItem(x, key); continue; }
      if (!scopes.includes(scope) || !mayWriteKind(role, kind)) { await fail(x, rid, 'forbidden'); continue; }
      const sc = x.state.scopes[scope];
      if (sc.due || !x.ring[scope] || !x.ring[scope].keys[sc.e]) continue;            // held back until the scope's new key is in (§7.4)
      const row = x.rows.get(it.k), on = row && row.bad && row.bad.ver > (row.ver || 0) && row.bad.why !== 'epoch' && row.bad.why !== 'ahead' ? row.bad : row && row.ver > 0 ? row : null, at = Date.now();
      // A booking's stage goes through the approval gate as it is sent, as on the page (space.js changed()): a change that
      // waited (one an older Vdex made before it was updated, Not saved's Try again) never moves it past Confirmed unapproved.
      if (kind === 'booking' && x.apprGate && loc.body) { const fixed = x.apprGate(loc.body, on && on.ok ? on.body : null); if (fixed) x.local.set(rid, (loc = { ...loc, body: fixed, text: x.sync.text(kind, fixed) })); }
      let sealed;
      try { sealed = await sealRecord({ tid: x.tid, me: x.me, head: x.head, ring: x.ring, rid, ver: (on ? on.ver : 0) + 1, pv: on ? await pvOf(on.ct) : '', body: loc.body, at }); } catch (e) { if (!(e instanceof EnvelopeError)) throw e; await fail(x, rid, e.code === 'size' ? 'too-large' : e.code); continue; }
      if (batch.length && bytes + sealed.ct.length > LIMITS.pushBytes) break;
      bytes += sealed.ct.length;
      batch.push({ rid, text: loc.text, sent: { ...sealed, at, body: loc.body === null ? null : check(kind, loc.body).body, text: loc.text }, item: { ...sealed, base: on ? on.ver : 0, ...ownOf(x, role, kind, loc.body), ...floorOf(role, rid, loc.body), ...lockItem(role, rid, loc.body) }, was: !on ? null : on.ok ? on.body : undefined });
      if (batch.length >= LIMITS.pushItems) break;
    }
    if (!batch.length) break;
    const entry = await act.seal(x, batch.map((b, i) => act.describe(x, b.rid, b.sent.body, b.was, i)), true); // (B2, idea 9)
    const r = await x.req('push', { body: { items: batch.map(b => b.item), reads: BUDGET_READS, ...(entry ? { act: entry } : {}) } }), changed = [];
    for (let i = 0; i < batch.length; i++) {
      const b = batch[i], res = (r.results || [])[i] || { error: 'server' };
      if (res.ok) { if (await x.sync.confirm(b.rid, b.sent)) await done(x, b.rid); any = true; changed.push(b.rid); }
      else if (res.error === 'conflict') { const how = await x.sync.conflict(b.rid, res.cur); if (how === 'lost') { const it = x.items.get(x.byRid.get(b.rid)); if (it && ++it.tries > 3) await fail(x, b.rid, 'conflict'); } changed.push(b.rid); }
      else if (res.error === 'epoch') behind = true;                                  // this device's log is behind, or the scope has just fallen due
      else if (SHUT.includes(res.error)) { shut(x, res.error); return any; }
      else await fail(x, b.rid, res.error);
    }
    if (changed.length) { x.sync.assemble(); x.emit('change', { rids: changed }); x.tell({ t: 'in', recs: changed }); }
    if (behind) { await x.sync.pull('epoch'); if (x.gone) return any; await dueWork(x); }
  }
  return any;
}
async function sendMessages(x) {
  let any = false; const stuck = new Set();
  for (const [key, it] of [...x.items]) {
    if (it.kind !== 'msg' || it.error || stuck.has(it.room)) continue;                 // a room's messages go in the order they were written
    let how = await sendMsg(x, key, it);
    if (how === 'epoch') { await x.sync.pull('epoch'); if (x.gone) return any; await dueWork(x); how = await sendMsg(x, key, it); }
    if (how === 'sent') any = true; else if (how === 'shut') return any; else if (how === 'held' || how === 'epoch') stuck.add(it.room);
  }
  return any;
}
async function sendReads(x) {
  const reads = [...x.items].filter(([, it]) => it.kind === 'read');
  if (!reads.length) return;
  await x.req('read', { body: { marks: Object.fromEntries(reads.map(([, it]) => [it.room, it.seq])) }, quiet: true });
  for (const [key] of reads) await dropItem(x, key);
}
// pause() and resume(): at the lock everything waits (§5.4); at the unlock it carries on.
export function pause() { paused = true; }
export function resume() { paused = false; if (cur) kick(cur); }

/* ------------------------------------------------ what the person sees ------------------------------------------------ */
// list(team) → [{ id, kind, what, title, of, tries, error, rid?, room?, text?, files? }]: everything that waits to be
// sent, and (with an `error`) everything the server refused for good. A record is named as the person knows it, never
// by its id: `what` is “its title” (its kind), or its kind alone ("a booking") when it has no title on this device;
// `title` and `of` are the two parts. A message is `what` 'a message'; one refused for a file the server no longer has
// (`file-gone`) lists the files' names in `files`. `text` is what was typed, so that it can be copied.
const OF = { booking: ['a booking', 'booking'], bmoney: ['a booking’s money', 'booking’s money'], crew: ['a crew member', 'crew member'], cmoney: ['a crew member’s rate', 'crew member’s rate'], gmoney: ['an item’s maintenance costs', 'item’s maintenance costs'], gear: ['an item of equipment', 'equipment'], kit: ['a kit', 'kit'], venue: ['a venue', 'venue'], policy: ['an insurance policy', 'insurance policy'], log: ['a timecode log', 'timecode log'], tpl: ['a project template', 'project template'], chk: ['the checklist templates', 'checklist templates'], billing: ['the billing settings', 'billing settings'], pricelist: ['the price list', 'price list'], team: ['the team’s details', 'team’s details'], dir: ['a member’s details', 'member’s details'], dev: ['a device’s name', 'device’s name'], role: ['a crew role', 'crew role'], arch: ['an archived booking’s note', 'archived booking’s note'], cli: ['a client contact', 'client contact'], cteam: ['a crew team', 'crew team'], comp: ['a company', 'company'] }; // (cli, cteam, comp: Contacts, 1.8.0)
const titleOf = b => (b && typeof b === 'object' ? String(b.title || b.name || b.label || '').trim() : '');
function named(x, rid) {
  const kind = kindOf(rid), cores = { bmoney: ['booking'], cmoney: ['crew', 'cli'], gmoney: ['gear'], cli: ['crew'] }[kind] || [], seen = r => { const l = x.local.get(r), k = x.ridKey.get(r), row = k ? x.rows.get(k) : null; return titleOf(l && l.body) || titleOf(row && row.ok ? row.body : null) || titleOf(l && l.base && l.base.body); };
  const title = seen(rid) || cores.map(c => seen(c + ':' + rid.slice(kind.length + 1))).find(Boolean) || '', [a, of] = OF[kind] || ['a record', 'record'];
  return { what: title ? `“${title.slice(0, 80)}” (${of})` : a, title, of };
}
export function list(team) {
  const x = wire(team), out = [];
  for (const [key, it] of x.items) {
    if (it.kind === 'rec') { const loc = x.local.get(it.rid), b = loc && loc.body; out.push({ id: key, kind: 'rec', ...named(x, it.rid), tries: it.tries || 0, error: it.error || '', rid: it.rid, text: b ? JSON.stringify(b) : '' }); }
    else if (it.kind === 'msg') out.push({ id: key, kind: 'msg', what: 'a message', title: '', of: 'message', tries: it.tries || 0, error: it.error || '', room: it.room, ...(it.lost ? { files: [...it.lost] } : {}) });
  }
  return out;
}
// retry(id): an item of Not saved is sent again (for one deleted while it was being edited: put back). discard(id):
// it is dropped, and the record shows again as the server holds it. A message whose file the server no longer has
// (`file-gone`) is not sent again (false): that file never comes back, and a new upload is a new file, so the person
// sends the file again in a new message.
export function retry(id) {
  if (!cur) return Promise.resolve(false); const team = cur, x = team._;
  return x.run(async () => { const it = x.items.get(id); if (!it || (it.kind === 'msg' && it.error === 'file-gone')) return false; it.error = ''; it.tries = 0; delete it.lost; await putItem(x, id); if (it.kind === 'msg') { const p = await x.db.get('msgs', [it.room, 'p', it.id]); if (p) { delete p.failed; delete p.lost; await x.db.put('msgs', [it.room, 'p', it.id], p); } } return true; }).then(v => { if (v) kick(team); return v; });
}
export function discard(id) {
  if (!cur) return Promise.resolve(false); const team = cur, x = team._;
  return x.run(async () => {
    const it = x.items.get(id); if (!it) return false;
    if (it.kind === 'rec') { x.local.delete(it.rid); await queue(x, [it.rid]); x.sync.assemble(); x.emit('change', { rids: [it.rid] }); }
    else if (it.kind === 'msg') { await x.db.tx(['msgs', 'out'], async t => { t.del('msgs', [it.room, 'p', it.id]); await dropItem(x, id, t); }); x.emit('change', { rids: [], rooms: [it.room] }); }
    else await dropItem(x, id);
    return true;
  });
}
