// Vdex for Organisations: pulling, verifying and assembling a team's data on this device (docs/organisations-design.md
// §7.6, §8, §9, §25.10). The server orders what devices wrote and can read none of it; this file believes nothing the
// server says that a device's own signature does not carry. In the order a pull takes things in (§8.4):
//   the log        every entry through the same reduce() the server ran, on top of this device's own head. A head that
//                  goes down, a log that does not hold this device's head, an entry that does not verify: the history
//                  alert, and syncing stops. That this device was removed, or the team ended, it believes only from
//                  entries it verified itself (§11.7), and it deletes nothing
//   wraps          each checked against the log and opened; one that fails is reported to the server, signed (SEC-08)
//   needs          keys this device holds are wrapped for devices its own verified log names, and for nobody else
//   join requests  a device that asks to be let in is let in, where the team's rule allows it (§11.3)
//   records        each opened by envelope.js against the head it names; refused ones are kept sealed, counted and
//                  never shown; a version that arrives while an edit of this device waits is merged three ways (§8.6)
//   rooms          each room's last message and this member's read mark; the tail of every room that moved
// and then assemble() rebuilds the team's database from what verified.
//
// Every function here takes the Team that js/org/space.js made. What the modules of this track share lives on its
// engine, `team._` (described at the top of space.js); this file hangs its own part there as `team._.sync`.
import * as store from '../store.js';
import { LIST_KIND, SINGLE_KIND, MONEY_SPLIT, LIMITS, BILLING, SCOPES, archiveRule, scopeOfKind, scopeOfRoom, mayWriteKind, roomOfBooking, WRAP_REFUSALS } from './proto.js';
import { dayOfRoom } from './proto.js';   // (B5b: a shoot day's room)
import { SMALLER_LEVELS, sendDefaults } from './proto.js';   // Make smaller (§9.6.1); the sending defaults
import { b64u, hashOf, utf8, verify as verifySig, unwrap, wrap, blindOf, blindAt, ringWith, canon, safetyCode, KeyError } from './keys.js';
import { reduce, checkWrap, checkJoin, scopesOf, roleOf, memberOf, recipient, holders, OrgLogError, allRead } from './log.js';
import { openRecord, openMessage, EnvelopeError } from './envelope.js';
import { merge3, MergeError } from './merge3.js';
import { join, keepRows } from './split.js';
import { CLIENTS, CLIENT_SPLIT, BILLING_FIELDS } from './proto.js';   // (a person's client part, under the clients scope: Contacts, 1.8.0)
const CLIENT_INTO = CLIENT_SPLIT.crew.into;
import { check } from './shape.js';
import { ApiError } from './api.js';
import { ACT } from './proto.js'; // the admin activity log's upkeep (B2, idea 9)
import { VALUE_READS } from './proto.js';
import { BUDGET_READS } from './proto.js'; // what this build reads (space.js label, the newest level): a kind refused by an older build is taken again (B4a)
// A member's dir record as space.js members() reads it: name and address, their departments (B2, idea 8), and for a
// freelancer or guest the crew card that is theirs and the bookings shared with them (B2, §13.7; admin.link()).
const isId = v => typeof v === 'string' && v.length > 0 && v.length <= 128;
const dirOf = b => ({ name: b.name || '', email: b.email || '', ...(Array.isArray(b.depts) ? { depts: [...b.depts] } : {}),
  ...(isId(b.crew) ? { crew: b.crew } : {}), ...(Array.isArray(b.shares) ? { shares: b.shares.filter(isId).slice(0, LIMITS.sharesPerMember) } : {}) });

const STEP = 32;            // every 32nd log entry is kept with the state after it, so an old head is never far to replay
const STATES = 64;          // how many of those states are held in memory at once
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const kindOf = rid => rid.slice(0, rid.indexOf(':')), idOf = rid => rid.slice(rid.indexOf(':') + 1);
const LISTS = Object.fromEntries(Object.entries(LIST_KIND).map(([list, kind]) => [kind, list]));
const SINGLES = Object.fromEntries(Object.entries(SINGLE_KIND).map(([field, rid]) => [rid, field]));
const MONEY_OF = Object.fromEntries(Object.entries(MONEY_SPLIT).map(([kind, r]) => [kind, r.into]));
const VALS = MONEY_SPLIT.gear.fields;   // an item's value and price (an owner's decision: VALUE_READS)
// A stop that is not a failure: the history alert went up, or this device learned it is out of the team.
class Stop extends Error { constructor(why) { super(why); this.name = 'Stop'; } }
// The canonical text of a body as it will be sealed: what two copies are compared by (§8.3, §8.8). null: deleted.
const textOf = (kind, body) => { if (body === null || body === undefined) return 'gone'; const c = check(kind, body); if (c.ok) { try { return canon(c.body); } catch { /* not sealable: below */ } } return 'bad:' + JSON.stringify(body); };

function wire(team) {
  const x = team._;
  if (!x.sync) x.sync = { pull: why => doPull(x, why), takeLog: (entries, head) => takeLog(x, entries, head), applyOwn: (entry, next) => logTurn(x, () => (entry.n === x.head.n + 1 ? applyLog(x, [[entry, next]]) : null)), out: e => refusedOut(x, e), conflict: (rid, cur) => takeConflict(x, rid, cur), confirm: (rid, row) => confirm(x, rid, row), keep: wraps => takeWraps(x, wraps), supply: needs => supply(x, needs), joins: list => takeJoins(x, list), wrapsFor: (state, list, ring) => wrapsFor(x, state, list, ring), stateAt: n => stateAt(x, n), reopen: all => reopen(x, all), assemble: () => doAssemble(x), alert: (why, detail) => raise(x, why, detail), notice: n => notice(x, n), text: textOf, frame: f => frame(x, f), rebase: rid => rebase(x, rid), keepConflict: (rid, fields) => keepConflict(x, rid, fields), archived: () => dropArchived(x), chat: name => loadRoom(x, name), unread: name => unreadOf(x, name), tail: name => fetchPage(x, name, 0), billing: (b, o) => keepBilling(x, b, o), retry: rooms => retryShared(x, rooms), drop: room => dropRoom(x, room), Stop };
  return x;
}

/* ------------------------------------------------ alerts and notices ------------------------------------------------ */
// The history alert (§7.6): for what only a server can do. Syncing stops on this device and stays stopped until the
// person has the log checked again (Team → recheck()); nothing is deleted. It is kept, so the next start shows it too.
function raise(x, why, detail = '') {
  if (!x.gone) {
    x.gone = 'alert'; x.alert = { why, detail, at: Date.now() };
    x.settings = { ...(x.settings || {}), alert: x.alert };
    x.db.put('meta', 'settings', x.settings).catch(() => {});
    x.emit('alert', { ...x.alert }); x.stop();
  }
  throw new Stop('alert');
}
// A notice stays until it is seen (Team → notices): { id, kind, …, at, seen }. One id is raised once.
function notice(x, n) {
  if (x.notices.some(o => o.id === n.id)) return false;
  x.notices.push({ at: Date.now(), seen: false, ...n });
  if (x.notices.length > 200) x.notices.splice(0, x.notices.length - 200);
  x.db.put('meta', 'notices', x.notices).catch(() => {});
  x.emit('notice', n);
  return true;
}
// A member's device signed something that names another history than this device holds: another hash for a number of
// the log (`log`), another version before a record's, another message before a message's (§3.4). Any member's device
// can write such a thing, so by itself it is never the history alert: the item is refused, and a notice names the
// signer's member, at most once a day. But a split of the log shown by the server would come to light the same way,
// from every device on its other side. So when the devices of two or more members name another log than this
// device's, that is the alert (why: 'fork'). Who did is remembered (settings.differ), so each member counts once:
// after the log has been checked again, only a further member raises it again. Nothing for a signer who has left.
async function differs(x, did, log) {
  const mid = did ? memberOf(x.state, did) : '';
  if (!mid) return;
  notice(x, { id: 'history:' + mid + ':' + Math.floor(Date.now() / 864e5), kind: 'history', did, mid });
  const known = (x.settings && x.settings.differ) || {};
  if (!log || has(known, mid)) return;
  x.settings = { ...(x.settings || {}), differ: { ...known, [mid]: { did, at: Date.now() } } };
  await x.db.put('meta', 'settings', x.settings);
  const now = Object.keys(x.settings.differ).filter(m => has(x.state.members, m) && x.state.members[m].state === 'member');
  if (now.length >= 2) raise(x, 'fork', 'the devices of ' + now.length + ' members name another history of the team than this device holds');
}
const signKeyOf = (state, did) => { const mid = memberOf(state, did); return mid ? state.members[mid].devices[did].sign : null; };

/* ---------------------------------------------------- the log ---------------------------------------------------- */
// The state as it was at entry n, for judging what an old writer held. States are kept by number in memory; in the
// cache every 32nd entry carries its state, so any other is at most 31 verified entries away.
// They are worked out one at a time, so records opened side by side share the walk: nothing in here may ask for a state.
function stateAt(x, n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > x.head.n) return null;
  if (x.states.has(n)) return x.states.get(n);
  const p = (x.stateq || Promise.resolve()).then(() => walkTo(x, n)); x.stateq = p.catch(() => {}); return p;
}
async function walkTo(x, n) {
  if (x.states.has(n)) return x.states.get(n);
  let from = n; while (from % STEP !== 0 && !x.states.has(from)) from--;
  let st = x.states.get(from) || null;
  // The whole stretch of 32 is read at once: the next number asked for is most often in it too.
  if (!x.walk || x.walk.from > from || x.walk.to < n) { const to = Math.min(x.head.n, n - (n % STEP) + STEP - 1); x.walk = { from, to, rows: await x.db.all('log', { from, to }) }; }
  for (const { key, value } of x.walk.rows) {
    if (key < from) continue;
    if (key > n) break;
    if (key === from) { if (!st) st = value.s || (key === 0 ? await reduce(null, value.e) : null); } else if (st) st = await reduce(st, value.e);
    if (st) x.states.set(key, st);
  }
  fewStates(x, n);
  return st && st.n === n ? st : null;
}
// The oldest in memory go first; never the head's, nor the one asked for.
function fewStates(x, n) { for (const k of x.states.keys()) { if (x.states.size <= STATES) break; if (k !== n && k !== x.head.n) x.states.delete(k); } }
// New entries are verified on top of this device's own head, and only then kept. `head`: what the server says its
// head is (a sync answer); a proof that this device is out is taken without one.
// One at a time: the head is read, entries are verified on it, and the new head is kept, with nothing in between.
function logTurn(x, fn) { const p = (x.logq || Promise.resolve()).then(fn); x.logq = p.catch(() => {}); return p; }
const takeLog = (x, entries, head) => logTurn(x, () => takeLogNow(x, entries, head));
async function takeLogNow(x, entries, head) {
  let state = x.state; const fresh = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || !Number.isSafeInteger(e.n)) raise(x, 'log', 'format');
    if (e.n < state.n) continue;                                       // already held (a device that could not send its head is given the log from further back)
    if (e.n === state.n) { let h = ''; try { h = await hashOf(e); } catch { /* not an entry */ } if (h !== state.head) raise(x, 'fork', 'another entry at this device\'s head'); continue; }
    try { state = await reduce(state, e); } catch (err) { if (err instanceof OrgLogError || err instanceof KeyError) raise(x, 'log', err.code); throw err; }
    fresh.push([e, state]);
  }
  if (head) {
    if (!head || !Number.isSafeInteger(head.n) || typeof head.h !== 'string') raise(x, 'log', 'format');
    if (head.n < state.n) raise(x, 'rollback', 'the server\'s head is below this device\'s');         // its head never goes down
    if (head.n === state.n && head.h !== state.head) raise(x, 'fork', 'another history at the same number');
  }
  if (fresh.length) await applyLog(x, fresh);
  return !!head && head.n > x.head.n; // true: the server has more than it gave
}
async function applyLog(x, fresh) {
  const before = x.state, last = fresh[fresh.length - 1][1];
  await x.db.tx(['log', 'meta'], t => {
    for (const [e, s] of fresh) t.put('log', e.n, e.n % STEP === 0 ? { e, s } : { e });
    t.put('meta', 'state', last); t.put('meta', 'head', { n: last.n, h: last.head });
  });
  for (const [e, s] of fresh) x.states.set(e.n, s);
  x.state = last; x.head = { n: last.n, h: last.head }; fewStates(x, last.n);
  await afterLog(x, before, fresh.map(f => f[0]));
  if (x.leader) x.tell({ t: 'in', log: true });                    // every tab of this browser reads the log again (§5.7)
}
// What follows from new entries: this device out of the team, pages gained and lost, devices that joined.
async function afterLog(x, before, entries) {
  const st = x.state, did = x.me.did;
  for (const mid of Object.keys(st.members)) for (const d of Object.keys(st.members[mid].devices)) if (!x.safety.has(d)) x.safety.set(d, await safetyCode(x.tid, d));
  for (const e of entries) if (e.op === 'admit') x.admits.set(e.body.device.did, { via: e.body.via, mid: e.body.mid, by: e.by, n: e.n });
  if (st.ended) return goneNow(x, 'ended');
  const mid = memberOf(st, did);
  const had = before ? scopesOf(before, did) : [], now = scopesOf(st, did), lost = had.filter(s => !now.includes(s));
  if (!mid) return goneNow(x, 'removed', had);
  if (lost.length) await dropScopes(x, lost);
  // A page given (back) to this device: the server's cursor may still stand where this device last read that page
  // (it learned of the loss outside a pull, from a record or a message naming a newer head, and dropped its records),
  // so the pulls start again from the first page, and every record of the page comes again (§8.4).
  // A page gained has no mark "read whole up to this key" yet: a mark left from before the page was lost (a cache an
  // older Vdex wrote) would refuse the page's older records for good.
  const gained = now.filter(s => !had.includes(s));
  if (before && gained.length) { for (const s of gained) delete x.full[s]; if (x.cursor) x.cursor = ''; await x.db.put('meta', 'cursor', { c: x.cursor, full: x.full }); }
  if (lost.length || gained.length) doAssemble(x);
  if (x.out) x.out.kick();                                           // a scope may have fallen due: this device changes its key (§7.4)
  const admin = st.members[mid].role === 'admin';
  for (const e of entries) {
    if (e.op !== 'admit' || e.body.device.did === did || !(admin || e.body.mid === mid) || !memberOf(st, e.body.device.did)) continue;
    notice(x, { id: 'device:' + e.body.device.did, kind: 'device', mid: e.body.mid, did: e.body.device.did, via: e.body.via, safety: x.safety.get(e.body.device.did) }); // "A new device joined as Sam" (§11.3 step 5)
  }
  // A join request the log has closed (the device let in, here or by another admin device) is read, and waits no more.
  let closed = false;
  for (const n of x.notices) if (n.kind === 'join' && !n.seen && has(st.seen, String(n.did))) { n.seen = true; x.waiting.delete(n.did); closed = true; }
  if (closed) x.db.put('meta', 'notices', x.notices).catch(() => {});
  if (entries.length) x.emit('change', { log: true, rids: [] });
}
// This device is out (removed, or the team ended), by entries it verified itself. It stops syncing and deletes
// nothing: the copy stays until the person's own tap (§11.7).
function goneNow(x, why, had = []) {
  if (x.gone === why) return;
  if (had.length) { x.lastScopes = had; x.settings = { ...(x.settings || {}), scopes: had }; x.db.put('meta', 'settings', x.settings).catch(() => {}); } // what it could see stays to be seen
  x.gone = why; x.stop();
  if (!x.leaving) x.emit('gone', { why });                          // (leaving is this person's own doing: it is said once, as `left`, when the copy goes)
}
// A `removed` or `ended` answer carries the entries since this device's head. Only when those verify and show it is
// the answer believed. Without them: the history alert, and nothing is deleted.
async function refusedOut(x, e) {
  if (x.gone) return;
  try {
    let page = (e && e.body) || {};
    for (let i = 0; i < 200; i++) {
      await takeLog(x, page.log || page.entries, null);
      if (x.gone || !page.more) break;
      const r = await x.api.request('log', { params: { t: x.tid }, query: { from: x.head.n + 1 }, quiet: true }).catch(() => null);
      if (!r || !Array.isArray(r.entries) || !r.entries.length) break;
      page = r;
    }
    if (!x.gone) raise(x, e.code === 'ended' ? 'ended-unproven' : 'removed-unproven', 'the server says so and showed no entry that does');
  } catch (err) { if (!(err instanceof Stop)) throw err; }
}
// A page taken away: its key, its records and (for Bookings) its chats leave this device at once (§8.4, §13.2). What
// this device had seen of each record is remembered as a floor, so nothing older can be shown to it later. An edit
// that still waited stays in the outbox, where the person is told it could not be sent.
async function dropScopes(x, lost) {
  const dels = [];
  for (const [k, row] of [...x.rows]) {
    if (!lost.includes(row.s)) continue;
    x.floors[k] = Math.max(x.floors[k] || 0, (row.ver || 1) - 1);   // the version it held may be shown to it again; nothing older
    if (row.rid && x.local.has(row.rid)) { Object.assign(row, { ver: 0, ct: '', ok: false, body: undefined, bad: undefined }); continue; }
    x.rows.delete(k); if (row.rid) x.ridKey.delete(row.rid); dels.push(k);
  }
  for (const s of lost) { delete x.ring[s]; delete x.full[s]; }
  const rooms = lost.includes('bookings') ? [...x.chats.keys()].filter(r => scopeOfRoom(r) === 'bookings') : [];
  await x.db.tx(['recs', 'meta'], t => { for (const k of dels) t.del('recs', k); t.put('meta', 'floors', x.floors); t.put('meta', 'ring', x.ringOut()); t.put('meta', 'cursor', { c: x.cursor, full: x.full }); }); // the page's mark goes with it
  for (const r of rooms) await dropRoom(x, r);
}

/* ------------------------------------------------- wraps and needs ------------------------------------------------- */
// A wrap for this device (§6.4): its sender held the scope and signed it, by this device's own log; it opens; the key
// in it is the one the log names. It keeps only keys of scopes its member holds. A wrap that fails is reported.
async function takeWraps(x, wraps, as = null) {
  const me = as || x.me, state = x.state, mine = as ? null : scopesOf(state, x.me.did); let got = 0;
  for (const w of Array.isArray(wraps) ? wraps : []) {
    if (!w || typeof w !== 'object' || w.to !== me.did || !SCOPES.includes(w.s) || (mine && !mine.includes(w.s))) continue;
    const held = x.ring[w.s];
    if (held && held.keys[w.e]) continue;                              // one good wrap is enough
    let why = '';
    try {
      await checkWrap(state, w);
      const k = await unwrap(w, { tid: x.tid, me, byPub: signKeyOf(state, w.by), kc: (state.kcs[w.s] || {})[w.e] });
      // The log's check covers the blind key too, so a wrap that opens is never reported for differing from another.
      x.ring[w.s] = ringWith(held, w.e, k.key, k.blind); got++;
      (x.newKeys || (x.newKeys = new Set())).add(w.s);                  // (messages that waited sealed for it are opened at the end of the pull)
      if (held && !same(held.blind, x.ring[w.s].blind)) x.reblind = true;   // a lower epoch came with the scope's own blind key: places are worked out again
    } catch (e) { why = e instanceof OrgLogError ? e.why || 'writer' : e instanceof KeyError && WRAP_REFUSALS.includes(e.code) ? e.code : 'open'; }
    if (why && !as) await refuseWrap(x, w, why);
  }
  if (got && !as) await x.db.put('meta', 'ring', x.ringOut());   // (what waited for a key is opened at the end of the pull)
  return got;
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// The report makes the server delete that wrap and list the need again for every other holder. It must get there:
// the server counts a wrap as delivered once it has been sent, so a refusal that could not be reported stops the
// pull, and the wrap comes again with the next one.
async function refuseWrap(x, w, why) {
  const at = Date.now();
  try { await x.req('wrapRefuse', { body: { s: w.s, e: w.e, by: w.by, why, at, sig: await x.me.sign('refuse', { t: x.tid, s: w.s, e: w.e, to: x.me.did, by: w.by, why, at }) }, quiet: true }); } catch (e) { if (!(e instanceof ApiError) || ['offline', 'timeout', 'server', 'busy', 'not-ready'].includes(e.code)) throw e; }
  x.emit('refused', { wrap: { s: w.s, e: w.e, by: w.by }, why });
}
// Wraps of keys from `ring` (this device's own, unless given) for [{ s, e, to }], to recipients and with keys the
// state names. Nothing is wrapped for a recipient the state does not show as a holder of that scope.
async function wrapsFor(x, state, list, ring = x.ring) {
  const out = [];
  for (const n of list) {
    const to = recipient(state, n.to), k = ring[n.s];
    if (!to || !k || !k.keys[n.e] || !holders(state, n.s).includes(n.to) || !(n.e >= 1 && n.e <= state.scopes[n.s].e)) continue;
    out.push(await wrap({ tid: x.tid, s: n.s, e: n.e, key: k.keys[n.e], blind: blindAt(k, n.e), to: n.to, toDh: to.dh, by: x.me }));
  }
  return out;
}
// The server's list of missing wraps only says where to look (§6.4): each is checked against this device's own log.
async function supply(x, needs) {
  const mine = scopesOf(x.state, x.me.did), list = (Array.isArray(needs) ? needs : []).filter(n => n && mine.includes(n.s) && typeof n.to === 'string' && n.to !== x.me.did && !x.supplied.has(n.s + '|' + n.e + '|' + n.to)); // (once a pull; a need that shows again at the next was refused by its device, and is met again)
  if (!list.length) return 0;
  // Who was let in how is in the log this device keeps: read once a visit, for the notice below.
  if (!x.admitsRead) { x.admitsRead = true; for (const { value } of await x.db.all('log')) if (value.e.op === 'admit' && !x.admits.has(value.e.body.device.did)) x.admits.set(value.e.body.device.did, { via: value.e.body.via, mid: value.e.body.mid, by: value.e.by, n: value.e.n }); }
  const wraps = await wrapsFor(x, x.state, list); let taken = 0;
  for (let i = 0; i < wraps.length; i += LIMITS.wrapsBatch) {
    const batch = wraps.slice(i, i + LIMITS.wrapsBatch);
    try { const r = await x.req('wraps', { body: { wraps: batch }, quiet: true }); taken += r.taken || 0; } catch (e) { if (!(e instanceof ApiError) || e.code === 'offline' || e.code === 'timeout') throw e; } // refused (`wrap-refused`): not asked again this visit
    for (const w of batch) { x.supplied.add(w.s + '|' + w.e + '|' + w.to); gaveKeys(x, w.to); }
  }
  return taken;
}
// A device that gives keys to one let in automatically says so itself, at once, whoever signed the admission (§11.3).
function gaveKeys(x, did) {
  const a = x.admits.get(did);
  if (a && a.via === 'auto') notice(x, { id: 'gave:' + did, kind: 'gave-keys', mid: a.mid, did, safety: x.safety.get(did) || '' });
}
// Join requests that wait (§11.3). Where the team lets devices in by itself, and the request is the device's own,
// for a member the log names, this device appends the admission and gives the keys it holds. The admin's own new
// device, every device in strict mode, and one that asks with a company sign-in (`strict`, B6: the server takes no
// other admission of it), is only shown to the admin.
async function takeJoins(x, list) {
  for (const j of Array.isArray(list) ? list : []) {
    const req = j && j.req, st = x.state;
    if (!req || typeof req !== 'object' || x.joinsSeen.has(req.did) || has(st.seen, String(req.did))) continue;
    const m = has(st.members, String(req.mid)) ? st.members[req.mid] : null;
    if (!m || (m.state !== 'invited' && m.state !== 'member') || req.t !== x.tid || !(await checkJoin(req))) continue;
    x.joinsSeen.add(req.did);
    const code = await safetyCode(x.tid, req.did);
    if (st.admit !== 'auto' || m.role === 'admin' || j.strict === true) { if (roleOf(st, x.me.did) === 'admin') { x.waiting.set(req.did, req); notice(x, { id: 'join:' + req.did, kind: 'join', mid: req.mid, did: req.did, req, safety: code }); } continue; }
    try {
      const done = await x.out.log(s => (has(s.seen, req.did) || !has(s.members, req.mid) || s.admit !== 'auto' ? null : { op: 'admit', body: { mid: req.mid, device: { did: req.did, sign: req.sign, dh: req.dh }, via: 'auto', req }, extra: { wraps: next => keysFor(x, next, req.did) } }));
      if (done) { x.safety.set(req.did, code); notice(x, { id: 'gave:' + req.did, kind: 'gave-keys', mid: req.mid, did: req.did, safety: code }); }
    } catch (e) { if (e instanceof Stop) throw e; if (!(e instanceof ApiError) && !(e instanceof OrgLogError)) throw e; x.joinsSeen.delete(req.did); } // refused, or done by another device first: looked at again at the next pull
  }
}
// Every key this device holds that `did` should have, at most one request's worth (the rest follow as needs).
async function keysFor(x, state, did) {
  const list = []; for (const s of scopesOf(state, did)) if (x.ring[s]) for (const e of Object.keys(x.ring[s].keys).map(Number).sort((a, b) => b - a)) list.push({ s, e, to: did });
  return wrapsFor(x, state, list.slice(0, LIMITS.wrapsBatch));
}

/* ---------------------------------------------------- records ---------------------------------------------------- */
const floorOf = (x, k) => Math.max(x.floors[k] || 0, (x.rows.get(k) || {}).ver || 0);
const ctxFor = (x, over = {}) => ({ tid: x.tid, ring: x.ring, stateAt: n => stateAt(x, n), floor: k => floorOf(x, k), held: k => { const r = x.rows.get(k); return r && r.ver > 0 && r.ct ? { ver: r.ver, hn: r.hn, ct: r.ct, ...(r.ok && r.body && typeof r.body.by === 'string' ? { maker: r.body.by } : {}) } : null; }, ...over });
const rowOut = (x, row) => { const l = row.rid ? x.local.get(row.rid) : null; return { s: row.s, rid: row.rid || '', ver: row.ver || 0, e: row.e || 0, f: row.f || 0, hn: row.hn || 0, ct: row.ct || '', ok: !!row.ok, ...(row.bad ? { bad: row.bad } : {}), ...(l ? { local: { body: l.body, over: !!l.over }, base: l.base || null } : {}) }; };
// While a page of a pull is taken in, its records wait to be written together (doPull); one with an edit of this device waiting is written at once.
const saveRow = (x, row, t = null) => (!t && x.saves && !(row.rid && x.local.has(row.rid)) ? void x.saves.add(row.k) : t ? t.put('recs', row.k, rowOut(x, row)) : x.db.put('recs', row.k, rowOut(x, row)));
// Codes for which a device that holds a good earlier version writes it again on top (§8.3): a bad write does not stand.
const OVER = ['format', 'sig', 'writer', 'kind', 'shape', 'stale-head', 'size', 'epoch-old'];

// One record from the server. → its rid when what this device shows may have changed.
// `served`: a version this device was served before and kept sealed (no key for it yet, or ahead of its log), taken
// again now: it was looked at against what the device had had in full when it came, and is not looked at again.
async function takeRec(x, rec, { served = false } = {}) {
  if (!rec || typeof rec !== 'object' || typeof rec.k !== 'string' || !SCOPES.includes(rec.s)) return null;
  const row = x.rows.get(rec.k);
  if (row && row.ver === rec.ver && row.ct === rec.ct) return null;                       // what this device holds already (its own push, coming back)
  if (row && row.bad && row.bad.ver === rec.ver && row.bad.ct === rec.ct && row.bad.why !== 'epoch' && row.bad.why !== 'ahead') return null; // refused before
  // Two different versions under one number: only a server can show that (§3.4).
  if (row && row.ver > 0 && row.ver === rec.ver && row.ct !== rec.ct) {
    row.bad = { ver: rec.ver, e: rec.e, f: rec.f, ct: rec.ct, why: 'chain', at: Date.now() }; await saveRow(x, row);   // kept as refused, so it is said once
    raise(x, 'chain', 'two versions of a record under one number');
  }
  let inner;
  try {
    // A version at or under what this device has seen of the record: an old one served again (§8.9).
    if (Number.isSafeInteger(rec.ver) && rec.ver <= floorOf(x, rec.k)) throw new EnvelopeError('replay', 'not newer than what this device has seen');
    // Once this device has had everything past a change of key, a version it had not seen under the older key is refused (§22.5).
    // A version served before the device held its older key is not one of those: a whole pull may come between (rulings-7, 12).
    if (!served && x.full[rec.s] && rec.e < x.full[rec.s]) throw new EnvelopeError('epoch', 'old');
    inner = await openRecord(rec, ctxFor(x));
  } catch (e) {
    if (!(e instanceof EnvelopeError)) throw e;
    return refuseRec(x, rec, e);
  }
  return accept(x, rec, inner);
}
// A refused record is never shown: it is kept sealed beside what this device holds, counted, and listed for the admin.
async function refuseRec(x, rec, e) {
  const why = e.code === 'epoch' && e.detail === 'old' ? 'epoch-old' : e.code;
  if (why === 'replay') { x.emit('refused', { k: rec.k, why }); return null; }   // an older version served again: not taken, and nothing else
  const row = x.rows.get(rec.k) || { s: rec.s, k: rec.k, rid: '', ver: 0, ct: '', ok: false };
  const had = row.bad && row.bad.ver === rec.ver && row.bad.ct === rec.ct;
  row.bad = { ver: rec.ver, e: rec.e, f: rec.f, ct: rec.ct, why, at: Date.now(), ...(why === 'kind' || why === 'shape' ? { reads: BUDGET_READS } : {}) };
  x.rows.set(rec.k, row);
  await saveRow(x, row);
  if (why === 'epoch') return null;                                                // no key for it yet: opened when the key comes
  if (why === 'ahead') { if (!had) await aheadNotice(x, rec, 'rec'); return null; }
  if (!had) x.emit('refused', { k: rec.k, rid: row.rid, why, ...(e.by ? { by: e.by } : {}) });
  // Its signer names another history than this device holds: a notice, and never the alert for one member alone.
  if (!had && e.by) await differs(x, e.by, why === 'writer');
  // A device that holds a good earlier version and may write the kind pushes its good version on top (§8.3).
  if (!had && OVER.includes(why) && rec.ver > row.ver && row.rid && row.ver > 0 && row.ok && !x.local.has(row.rid) && mayWriteKind(roleOf(x.state, x.me.did), kindOf(row.rid)) && scopesOf(x.state, x.me.did).includes(row.s) && (kindOf(row.rid) !== 'ttpl' || roleOf(x.state, x.me.did) === 'admin' || (row.body && row.body.by) === x.mid())) { // (a template: its maker or an admin, B4a)
    x.local.set(row.rid, { body: row.body, text: textOf(kindOf(row.rid), row.body), base: { ver: row.ver, body: row.body }, over: true });
    await x.queue([row.rid]);
  }
  return null;
}
// Something names a log head above this device's, and the pull just before did not reach it (§7.6): a notice that
// names the signing device and its member, at most once a day for one signer. Never the history alert: any member's
// device can write such a number. The signer is named only when its signature checks with the key the log gives it.
async function aheadNotice(x, item, kind) {
  let by = '', mid = '';
  try {
    const inner = await peek(x, item, kind), key = inner && signKeyOf(x.state, inner.by);
    if (key && (await verifySig(key, kind, inner, inner.sig))) { by = inner.by; mid = memberOf(x.state, by); }
  } catch { /* nobody to name */ }
  x.emit('refused', { k: item.k || item.id, why: 'ahead', by });
  const day = Math.floor(Date.now() / 864e5);
  if (by) notice(x, { id: 'ahead:' + by + ':' + day, kind: 'ahead', did: by, mid });
}
// The inside of a sealed record or message, read without judging it. Only for naming the signer of something refused.
async function peek(x, item, kind) {
  const ct = b64u.dec(item.ct), scope = SCOPES[ct[5]], epoch = new DataView(ct.buffer, ct.byteOffset).getUint32(6), k = x.ring[scope] && x.ring[scope].keys[epoch];
  if (!k) return null;
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(kind === 'rec' ? 'vdex-org rec key v1' : 'vdex-org msg key v1') }, await crypto.subtle.importKey('raw', k, 'HKDF', false, ['deriveBits']), 256);
  const aad = kind === 'rec' ? { t: x.tid, k: item.k, v: item.ver, f: ct[4] } : { t: x.tid, room: item.room, id: item.id, v: item.ver, f: ct[4] };
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ct.subarray(10, 22), additionalData: utf8(canon(aad)) }, await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['decrypt']), ct.subarray(22)));
  let end = plain.length - 1; while (end >= 0 && plain[end] === 0) end--;
  return JSON.parse(new TextDecoder().decode(plain.subarray(0, end)));
}
// A version that verified. If an edit of this device waits on the record, the two are merged (§8.6).
async function accept(x, rec, inner) {
  const rid = inner.rid, was = x.rows.get(rec.k), kind = kindOf(rid);
  const row = { s: rec.s, k: rec.k, rid, ver: rec.ver, e: rec.e, f: rec.f, hn: inner.hn, at: inner.at, by: inner.by, ct: rec.ct, ok: true, body: has(inner, 'body') ? inner.body : null };
  if (was && was.bad && was.bad.ver > rec.ver) row.bad = was.bad;
  x.rows.set(rec.k, row); x.ridKey.set(rid, rec.k);
  delete x.texts[rid];
  const loc = x.local.get(rid);
  if (loc) await merge(x, rid, kind, loc, row);
  await saveRow(x, row);
  return rid;
}
// The three-way merge: `base` is what this device's edit started from, `mine` the edit, `theirs` what the server
// holds now. Mine is kept where both changed the same thing, and the field is noted with their value.
async function merge(x, rid, kind, loc, row) {
  const theirs = row.body, theirText = textOf(kind, theirs), fail = async why => { loc.base = { ver: row.ver, body: theirs }; await x.out.fail(rid, why); };
  if (loc.over || loc.text === theirText) { x.local.delete(rid); await x.out.done(rid); return; }   // the same as mine, or mine was only a put-right
  let m;
  try { m = merge3(kind, loc.base ? loc.base.body : null, loc.body, theirs); } catch (e) { if (!(e instanceof MergeError)) throw e; return fail('merge'); }
  if (m.gone === 'theirs') return fail('deleted');                 // deleted while this device was editing: asked, never dropped
  loc.base = { ver: row.ver, body: theirs };
  if (m.gone === 'mine') { notice(x, { id: 'kept-deleted:' + rid + ':' + row.ver, kind: 'deleted-over', rid }); return; } // edited by them, deleted here: the deletion wins, and it is said
  const text = textOf(kind, m.merged);
  if (m.merged !== null && text.startsWith('bad:')) return fail('merge');
  if (text === theirText) { x.local.delete(rid); await x.out.done(rid); }
  else { loc.body = m.merged === null ? null : check(kind, m.merged).body; loc.text = text; }
  if (m.conflicts.length) await keepConflict(x, rid, m.conflicts, row);
}
// The fields of a record to settle (§8.6), kept under its blind key: what is noted now is added to what was noted
// before and not yet settled, and a field noted again takes the newer note. Nothing noted is ever dropped here.
async function keepConflict(x, rid, fields, row = null) {
  const k = row ? row.k : x.ridKey.get(rid), held = row || (k ? x.rows.get(k) : null); if (!k) return;
  const same = (f, g) => JSON.stringify(f.path) === JSON.stringify(g.path), had = x.conflicts.get(k);
  const c = { rid, by: held ? held.by : undefined, at: Date.now(), fields: (had ? had.fields.filter(f => !fields.some(g => same(f, g))) : []).concat(fields.map(f => ({ path: f.path, ...(f.mine === undefined ? {} : { mine: f.mine }), ...(f.theirs === undefined ? {} : { theirs: f.theirs }) }))) };
  x.conflicts.set(k, c); await x.db.put('meta', 'conflict:' + k, c);
  x.emit('conflict', { rid, fields: clone(c.fields) });
}
// An edit that started from an older version than this device now holds (it was made in another tab): merged with
// the newer one, exactly as if that had arrived while the edit waited.
async function rebase(x, rid) {
  const loc = x.local.get(rid), k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null;
  if (loc && row && row.ok && row.ver > 0 && row.ver > (loc.base ? loc.base.ver : 0)) await merge(x, rid, kindOf(rid), loc, row);
}
// A push answered `conflict`: `cur` is what the server holds. It is opened like any record and merged; one that does
// not verify is refused like any other, and this device's edit then goes on top of it.
async function takeConflict(x, rid, cur) {
  const k = x.ridKey.get(rid) || (await blindOf(x.ring[scopeOfKind(kindOf(rid))].blind, rid));
  if (!cur || typeof cur !== 'object') return 'lost';                // the server holds nothing where it held something: tried again later
  const rec = { s: scopeOfKind(kindOf(rid)), k, ver: cur.ver, e: cur.e, f: cur.f, ct: cur.ct }, row = x.rows.get(k);
  if (row && row.ver === rec.ver && row.ct === rec.ct) return 'same';
  if (row && row.ver > rec.ver) return 'lost';                       // older than what this device holds
  await takeRec(x, rec);
  return 'taken';
}
// A push the server took: what was sent is now the confirmed copy.
async function confirm(x, rid, sent) {
  const row = { s: sent.s, k: sent.k, rid, ver: sent.ver, e: sent.e, f: sent.f, hn: x.head.n, at: sent.at, by: x.me.did, ct: sent.ct, ok: true, body: sent.body };
  x.rows.set(sent.k, row); x.ridKey.set(rid, sent.k); delete x.texts[rid];
  const loc = x.local.get(rid);
  if (loc && loc.text === sent.text) x.local.delete(rid); else if (loc) loc.base = { ver: sent.ver, body: sent.body }; // edited again meanwhile: sent again on top
  await saveRow(x, row);
  return !x.local.has(rid);
}
// Records that could not be opened for want of a key or of a log entry are tried again when either has come.
async function retryHeld(x) {
  const out = [], again = x.reblind;
  // The scope's blind key was put right: what is filed where is read again, and the versions refused for their place
  // are taken again. Until both are done the map is part-way, so an edit made on the page waits (space.js changed()),
  // as during a read of the cache, and is taken once it is whole, against what the device then holds.
  if (again) { x.reblind = false; x.loading = true; }
  try {
    if (again) { x.ridKey.clear(); x.texts = {}; await reopen(x); }
    // (A version refused as a kind an older build of this device did not know is taken again, once, by a build that reads more: B4a.
    // So is one refused for its shape, which a later build may know (an approval of a Team Budget `what`): one marked with
    // no level, or a lower one, is tried once more. The refusal is marked with the newest level this build reads, and
    // compared with it: raise both whenever a level rises.)
    for (const row of [...x.rows.values()]) {
      if (row.bad && (row.bad.why === 'epoch' || row.bad.why === 'ahead' || (again && row.bad.why === 'format') || ((row.bad.why === 'kind' || row.bad.why === 'shape') && !((Number(row.bad.reads) || 0) >= BUDGET_READS)))) { const bad = row.bad; row.bad = undefined; const rid = await takeRec(x, { s: row.s, k: row.k, ver: bad.ver, e: bad.e, f: bad.f, ct: bad.ct }, { served: true }); if (rid) out.push(rid); }
      else if (!row.ok && row.ver > 0 && row.ct) { if (await reopenRow(x, row)) out.push(row.rid); }
    }
    // A field to settle was kept under the place the record was filed at then: it goes with the record.
    if (again) for (const [k, c] of [...x.conflicts]) { const to = x.ridKey.get(c.rid); if (to && to !== k) { x.conflicts.delete(k); await x.db.del('meta', 'conflict:' + k); await keepConflict(x, c.rid, c.fields); } }
  } finally {
    if (again) { x.loading = false; if (x.typed) { x.typed = false; x.team.changed(); } }
  }
  return out;
}
// At a start: every record this device holds is opened again from its own cache. The floor handed to the envelope
// is one below the held version, or each would read as a replay of itself (§22.5).
async function reopenRow(x, row) {
  try {
    const inner = await openRecord({ s: row.s, k: row.k, ver: row.ver, e: row.e, f: row.f, ct: row.ct }, ctxFor(x, { floor: () => row.ver - 1, held: () => null }));
    Object.assign(row, { rid: inner.rid, hn: inner.hn, at: inner.at, by: inner.by, ok: true, body: has(inner, 'body') ? inner.body : null });
    x.ridKey.set(inner.rid, row.k);
    return true;
  } catch (e) { if (!(e instanceof EnvelopeError)) throw e; row.ok = false; row.body = undefined; return false; }
}
// In the order of the log entries they name, so the states they are judged against are worked out once, going up.
// all false: only what is not open already from the same sealed bytes (a tab reading the cache again, space.js load()).
async function reopen(x, all = true) {
  const rows = [...x.rows.values()].filter(r => r.ver > 0 && r.ct && (all || !r.ok)).sort((a, b) => (a.hn || 0) - (b.hn || 0));
  for (let i = 0; i < rows.length; i += 24) await Promise.all(rows.slice(i, i + 24).map(r => reopenRow(x, r)));
}

/* ----------------------------------------------------- the pull ----------------------------------------------------- */
// pull(team, { why }) → { recs: [rid], rooms: [room], log: n }. One at a time, in step with the outbox.
// A frame's pull that has not begun stands for the frames that come until it does (an import is many pushes, a frame each).
export function pull(team, { why = '' } = {}) {
  const x = wire(team);
  if (why !== 'frame') return x.run(() => doPull(x, why));
  return x.waits || (x.waits = x.run(() => { x.waits = null; return doPull(x, why); }));
}
async function doPull(x, why) {
  const out = { recs: [], rooms: [], log: x.head.n };
  if (x.gone || x.locked || !x.leader || x.shut) return out;   // (x.shut: closed on this device by the device lock rule, B5d review)
  const quiet = why === 'poll' || why === 'timer', got = new Set(); let whole = false;
  x.supplied.clear();
  try {
    for (let page = 0; page < 100; page++) {
      const since = x.cursor || '', a = await x.req('sync', { query: { since }, quiet });
      let behind = await takeLog(x, a.log, a.head);
      for (let i = 0; behind && i < 200; i++) {                                       // a long log comes in pages
        const r = await x.req('log', { query: { from: x.head.n + 1 }, quiet });
        if (!Array.isArray(r.entries) || !r.entries.length) break;
        behind = await takeLog(x, r.entries, r.head);
      }
      if (x.gone) break;
      if (behind) break;                                                               // the server kept part of the log back: nothing more is taken until it shows it
      await takeWraps(x, a.wraps);
      if (since && !x.cursor) continue;                                                // a page was given back by this answer's log: asked again from the start
      if (x.out) { await supply(x, a.needs); await takeJoins(x, a.joins); }
      // In one write, and always before the cursor moves past them, also when something in the page stops the pull.
      // Should that write fail, they wait for the next page's: this device holds them by then and would not take them again.
      const keys = x.saves = x.unsaved || (x.unsaved = new Set());
      try { for (const rec of Array.isArray(a.recs) ? a.recs : []) { const rid = await takeRec(x, rec); if (rid) got.add(rid); } } finally {
        x.saves = null; out.recs = [...got];
        if (keys.size) await x.db.tx(['recs'], t => { for (const k of keys) { const row = x.rows.get(k); if (row) saveRow(x, row, t); } });
        x.unsaved = null;
      }
      const done = !a.more;
      if (done) for (const s of scopesOf(x.state, x.me.did)) x.full[s] = x.state.scopes[s].e;
      x.cursor = typeof a.cursor === 'string' ? a.cursor : x.cursor;
      await x.db.put('meta', 'cursor', { c: x.cursor, full: x.full });
      await takeBilling(x, a);
      if (Array.isArray(a.rooms)) for (const room of await takeRooms(x, a.rooms)) if (!out.rooms.includes(room)) out.rooms.push(room);
      if (x.role() === 'admin') adminNotes(x, a);
      if (done) { whole = true; break; }
    }
    for (const rid of await retryHeld(x)) if (!out.recs.includes(rid)) out.recs.push(rid);
    if (!x.gone) for (const room of await retrySealed(x)) if (!out.rooms.includes(room)) out.rooms.push(room);
    if (whole && x.out && !x.gone) await lostKeys(x);
    // An admin's device looks after the activity key (js/org/activity.js, loaded only here and only then): when the log
    // moved, and every few hours.
    if (whole && x.out && !x.gone && x.role() === 'admin' && (x.actHead !== x.head.n || Date.now() - (x.actAt || 0) > ACT.upkeepMs)) { x.actHead = x.head.n; x.actAt = Date.now(); import('./activity.js').then(a => a.upkeep(x.team)).catch(e => console.warn('org: activity key', e)); }
  } catch (e) { if (!(e instanceof Stop)) { if (out.recs.length) { doAssemble(x); x.emit('change', { rids: out.recs }); } throw e; } }
  out.log = x.head.n;
  if (out.recs.length) { doAssemble(x); await tidyMoney(x); if (!x.gone) await dropArchived(x); x.emit('change', { rids: out.recs }); x.tell({ t: 'in', recs: out.recs }); }
  x.emit('sync', { why, ...out }); x.tell({ t: 'sync', why });                // (a tab that follows hears of each pull too: its threads ask for their newest page as the leader's do)
  if (x.out && x.local.size) x.out.kick();                               // (something to send came of it: a good version put back on top of a bad one)
  return out;
}
// A key this device was not given (§6.4). A whole pull is in, and this admin's device holds no key of a scope's
// newest epoch although it held the scope when that key was made: the server takes a new key only with a wrap for
// every holder, so the wrap that came for this device was refused as bad (or was one its sender may not give it).
// Whoever made that key may have given it to nobody, and every member's writes in that scope wait on it. So the
// admin's device makes the next key itself, with a wrap for every holder, and a notice names the device that made the
// one it could not open. Once for an epoch: after it the scope's newest key is this device's own. (A device let in
// after the key was made is given it as a need, by any holder: that is not this.)
async function lostKeys(x) {
  if (x.role() !== 'admin') return;
  for (const s of scopesOf(x.state, x.me.did)) {
    const e = x.state.scopes[s].e, held = x.ring[s];
    if (!held || held.keys[e] || e < 2 || x.state.scopes[s].due) continue;   // (a due scope gets its new key the ordinary way)
    let made = null;
    for (const { value } of await x.db.all('log')) if (value.e.op === 'rotate' && value.e.body.s === s && value.e.body.e === e) made = value.e;
    const then = made ? await stateAt(x, made.n) : null;
    if (!then || !holders(then, s).includes(x.me.did)) continue;
    notice(x, { id: 'lost-key:' + s + ':' + e, kind: 'lost-key', s, e, did: made.by, mid: memberOf(x.state, made.by) || (x.admits.get(made.by) || {}).mid || '' });
    try { await x.out.rekey(s, e); } catch (err) { if (err instanceof Stop) throw err; if (!(err instanceof ApiError) && !(err instanceof OrgLogError)) throw err; }   // refused, or not reached: tried again after the next whole pull
  }
}
async function takeBilling(x, a) {
  if (a.usage && typeof a.usage === 'object') x.usage = { text: Number(a.usage.text) || 0, files: Number(a.usage.files) || 0 };
  x.floor = Number(a.floor) || 0;   // the level the server holds writers to while the team needs approvals (§15.15)
  x.lockSaid = a.lock && typeof a.lock === 'object' ? a.lock : null;   // the device lock rule as the server keeps it (B5d: what a guest or a freelancer outside the team's chat goes by)
  await keepBilling(x, a.billing);
}
// Billing as the server made it for this device (§12.5, §12.9): from a pull, `hello`, a `bill` frame or GET billing,
// kept whole, `sell` with the rest, so that every road leaves the same thing on the device. A `bill` frame (`frame`)
// also lifts what a refusal had closed, as a change does.
async function keepBilling(x, b, { frame = false } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
  if (JSON.stringify(b) === JSON.stringify(x.billing) && !(frame && x.closed)) return false;
  x.billing = b; x.closed = '';
  await x.db.put('meta', 'billing', { billing: x.billing, usage: x.usage });
  x.emit('billing', x.billing); x.tell({ t: 'in', billing: true }); if (x.out) x.out.kick();
  return true;
}
// What the server tells the admin beside the data: an email it could not send, and whose Vdex refused whose keys.
function adminNotes(x, a) {
  for (const n of Array.isArray(a.notes) ? a.notes : []) if (n && n.kind) notice(x, { id: 'note:' + n.kind + ':' + (n.mid || '') + ':' + n.at, kind: n.kind, what: n.what, mid: n.mid || '', at: n.at });
  for (const r of Array.isArray(a.refusals) ? a.refusals : []) if (r && r.n > 0) notice(x, { id: 'refusals:' + r.bymid + ':' + r.tomid + ':' + r.n, kind: 'wrap-refusals', by: r.bymid, to: r.tomid, n: r.n });
}
// A client alone: their client part is there, says so, and is not deleted (Contacts, 1.8.0).
const liveClient = (x, id) => { const rid = CLIENT_INTO + ':' + id, l = x.local.get(rid), k = x.ridKey.get(rid), r = k && x.rows.get(k), b = l ? l.body : r && r.ok ? r.body : null; return !!b && CLIENT_SPLIT.crew.whole.includes(b.kind); };
// The admin's device tidies money parts whose booking or person is gone (§8.2).
async function tidyMoney(x) {
  if (!x.out || x.role() !== 'admin') return;
  const gone = [];
  for (const row of x.rows.values()) {
    if (!row.ok || !row.rid || row.body === null || !Object.values(MONEY_OF).includes(kindOf(row.rid)) || x.local.has(row.rid)) continue;
    const core = Object.keys(MONEY_OF).find(k => MONEY_OF[k] === kindOf(row.rid)) + ':' + idOf(row.rid), ck = x.ridKey.get(core), c = ck && x.rows.get(ck);
    if (kindOf(row.rid) === MONEY_OF.crew && liveClient(x, idOf(row.rid))) continue;   // (a client alone keeps their money with no crew card: Contacts)
    if (c && c.ok && c.body === null && !x.local.has(core)) { x.local.set(row.rid, { body: null, text: 'gone', base: { ver: row.ver, body: row.body } }); gone.push(row.rid); continue; }
    // A client alone has no crew card: theirs is gone when their client part is (deleted by a device without Money,
    // which cannot delete the money part itself: space.js changed()). Contacts, 1.8.0.
    if (kindOf(row.rid) === MONEY_OF.crew && !c) { const lk = x.ridKey.get(CLIENT_INTO + ':' + idOf(row.rid)), l = lk && x.rows.get(lk); if (l && l.ok && l.body === null && !x.local.has(CLIENT_INTO + ':' + idOf(row.rid))) { x.local.set(row.rid, { body: null, text: 'gone', base: { ver: row.ver, body: row.body } }); gone.push(row.rid); } }
  }
  // …and the client parts of people whose crew card is deleted and who were not a client alone (Contacts, 1.8.0).
  for (const row of x.rows.values()) {
    if (!row.ok || !row.rid || row.body === null || kindOf(row.rid) !== CLIENT_INTO || x.local.has(row.rid) || liveClient(x, idOf(row.rid))) continue;
    const core = 'crew:' + idOf(row.rid), ck = x.ridKey.get(core), c = ck && x.rows.get(ck);
    if (c && c.ok && c.body === null && !x.local.has(core)) { x.local.set(row.rid, { body: null, text: 'gone', base: { ver: row.ver, body: row.body } }); gone.push(row.rid); }
  }
  if (gone.length) await x.queue(gone);
}

/* ---------------------------------------------------- assemble ---------------------------------------------------- */
const BLANK = () => (store.blankDb ? store.blankDb() : { version: 1, updatedAt: 0, profile: { name: '', business: '', title: '', phone: '', email: '', website: '', location: '', currency: '$', bio: '' }, bookings: [], crew: [], gear: [], insurance: [], kits: [], venues: [], logs: [], shifts: [], deleted: {}, calSync: { provider: null, calendarId: null, events: {}, feed: false, updatedAt: 0 }, templates: {}, projectTemplates: [], billing: { updatedAt: 0 }, priceList: { list: null, region: '', updatedAt: 0 }, myRoles: [] });
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
// A booking's last day, edit days included; and the day from which it is due for the archive (§14.1).
const lastDay = b => [b.date, b.endDate, ...(Array.isArray(b.editDays) ? b.editDays.map(d => d && d.date) : [])].filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
const dueDay = (months = BILLING.archiveMonths) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth() - months, d.getDate())); }; // (months: the team's archive rule, idea 23)
// assemble(team): rebuilds the team's database from the records that verified and the edits of this device that
// wait. The database object itself stays (the store's `db` and every page hold it): its contents are replaced. No
// gate, no stamping, no outbox: what came from another device keeps its times (§8.10).
export function assemble(team) { return doAssemble(wire(team)); }
function doAssemble(x) {
  const scopes = x.gone === 'removed' && x.lastScopes ? x.lastScopes : scopesOf(x.state, x.me.did), money = scopes.includes('money'), clients = scopes.includes(CLIENTS) && !!x.ring[CLIENTS], fresh = BLANK(), dead = {}, due = [], legacy = [], legacyV = [];
  // Records deleted, by kind (`<kind>:<id>`): a booking's client and stakeholder links go only with the client contact or
  // company they name (cli:, comp:), never with a crew card alone (a person who became a client alone loses theirs).
  const goneRids = new Set();
  // A client's billing details only with Money (proto.js BILLING_FIELDS): what a device without it holds is not drawn.
  const unbilled = (kind, rec) => { if (!money && rec && has(BILLING_FIELDS, kind)) for (const f of BILLING_FIELDS[kind]) delete rec[f]; return rec; };
  for (const list of Object.keys(LIST_KIND)) if (!Array.isArray(fresh[list])) fresh[list] = [];   // (lists only a team has: projects and templates, B4a; availability and approvals, B4b; rate cards, B4c)
  if (scopes.length) x.lastScopes = scopes;
  const eff = rid => { const l = x.local.get(rid); if (l) return l.body; const k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null; return r && r.ok && r.body ? r.body : null; };
  x.rule = archiveRule(eff('team:main')); const limit = dueDay(x.rule.months); // the team's archive rule (idea 23): when a booking leaves the lists
  x.send = sendDefaults(eff('team:main'));
  x.vals = !!(eff('team:main') || {}).gearVals;   // every item's value and price is in its money part (an owner's decision: VALUE_READS)   // the team's sending defaults (team:main `send`): what a new call sheet includes, below
  const raw = new Map(), drawn = new Map(); let newest = 0;
  x.dir = new Map(); x.devs = new Map(); x.arch = new Map(); x.name = ''; x.depts = [];
  for (const rid of new Set([...x.ridKey.keys(), ...x.local.keys()])) {
    const kind = kindOf(rid), id = idOf(rid), scope = scopeOfKind(kind);
    if (!scope || !scopes.includes(scope) || Object.values(MONEY_OF).includes(kind)) continue;
    if (kind === LIST_KIND.crewTeams && !clients) continue;   // (crew teams are kept where client contacts are: space.js changed() GROUP_LISTS)
    // What makes a person a client (cli:, the clients scope; Contacts, 1.8.0) goes onto their crew card, below; a client
    // alone has no crew card and is their client part (split.js join), with their money. What is left of someone whose
    // crew card was deleted (a client part that is not one of a client alone) is no one.
    if (kind === CLIENT_INTO) {
      const cb = eff(rid), core = 'crew:' + id;
      if (!cb) { const l = x.local.get(rid), k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null; if (l || (r && r.ok && r.body === null)) goneRids.add(rid); }
      if (eff(core)) continue;
      if (!cb) { if (x.ridKey.has(core) || x.local.has(core)) continue; const l = x.local.get(rid), k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null; if (l || (r && r.ok && r.body === null)) dead[id] = l ? l.at || Date.now() : r.at; continue; }
      const mp = money ? eff(MONEY_OF.crew + ':' + id) : null, rec = unbilled('crew', join('crew', null, clone(mp), clone(cb)).record);
      if (!rec) continue;
      drawn.set(rid, cb); if (money) drawn.set(MONEY_OF.crew + ':' + id, mp);
      fresh.crew.push(rec); if (Number(rec.updatedAt) > newest) newest = Number(rec.updatedAt);
      continue;
    }
    const body = eff(rid), list = LISTS[kind];
    if (body && (list || SINGLES[rid])) { drawn.set(rid, body); if (MONEY_OF[kind] && money) drawn.set(MONEY_OF[kind] + ':' + id, eff(MONEY_OF[kind] + ':' + id)); if (kind === 'crew' && clients) drawn.set(CLIENT_INTO + ':' + id, eff(CLIENT_INTO + ':' + id)); }
    if (!body) { if (list) { const l = x.local.get(rid), k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null; if (l || (r && r.ok && r.body === null)) { dead[id] = l ? l.at || Date.now() : r.at; goneRids.add(rid); } } continue; }
    if (list) {
      let rec = clone(body);
      if (MONEY_OF[kind]) { const mp = money ? eff(MONEY_OF[kind] + ':' + id) : null, j = join(kind, rec, mp, kind === 'crew' && clients ? clone(eff(CLIENT_INTO + ':' + id)) : undefined); rec = j.record;
        if (kind === 'gear' && !x.vals) { const vs = VALS.filter(f => has(body, f)); if (vs.length) { j.dropped = j.dropped.filter(f => !VALS.includes(f)); if (money) for (const f of vs) if (!(mp && has(mp, f))) rec[f] = body[f]; legacyV.push(rid); } } /* (a value or price an older Vdex kept in the item's record: shown with Money only, until moved) */ if (kind === 'gear' && j.dropped.includes('log.cost') && !x.ridKey.has('gmoney:' + id) && !x.local.has('gmoney:' + id)) { j.dropped = j.dropped.filter(f => f !== 'log.cost'); if (money) rec = keepRows(kind, rec, body); legacy.push(rid); } if (j.dropped.length && !x.planted.has(rid)) { x.planted.add(rid); x.emit('refused', { rid, why: 'shape', detail: j.dropped.join(', ') }); } } // money found in a core record: dropped, and said
      unbilled(kind, rec);
      if (kind === 'booking' && lastDay(rec) && lastDay(rec) <= limit) { due.push(rec); continue; }    // 12 months back: on no list (§14.1)
      fresh[list].push(rec);
      if (Number(rec.updatedAt) > newest) newest = Number(rec.updatedAt);
    } else if (SINGLES[rid]) {
      const field = SINGLES[rid]; fresh[field] = field === 'profile' ? { ...fresh.profile, ...clone(body) } : clone(body);
    } else if (rid === 'team:main') { x.name = typeof body.name === 'string' ? body.name : ''; x.smaller = SMALLER_LEVELS.includes(body.smaller) ? body.smaller : ''; x.depts = Array.isArray(body.depts) ? clone(body.depts) : []; } // (departments: B2, idea 8)
    else if (kind === 'dir') x.dir.set(id, dirOf(body));
    else if (kind === 'dev') x.devs.set(id, { label: body.label || '', kind: body.kind || '', reads: Number(body.reads) || 0, ...(body.lock && typeof body.lock === 'object' ? { lock: body.lock } : {}), ...(body.favs && typeof body.favs === 'object' ? { favs: body.favs } : {}) });
    else if (kind === 'arch') x.arch.set(id, clone(body));
  }
  // What mergeDb() does for a personal copy: a person, an item, a kit or a venue that was deleted is taken off the
  // bookings and kits that named it, and a deleted booking off its logs. Only for tombstones this device can see.
  { const deadIds = goneRids, gone = list => { const ids = new Set(fresh[list].map(r => r.id)); return id => !!dead[id] && !ids.has(id); };
    const noGear = gone('gear'), noCrew = gone('crew'), noKit = gone('kits'), noVenue = gone('venues'), noBooking = gone('bookings');
    const less = (o, k, test) => { if (Array.isArray(o[k]) && o[k].some(test)) o[k] = o[k].filter(id => !test(id)); };
    const lessQty = o => { if (o.gearQty && typeof o.gearQty === 'object') for (const id of Object.keys(o.gearQty)) if (noGear(id)) delete o.gearQty[id]; };
    for (const b of fresh.bookings) { less(b, 'gear', noGear); less(b, 'crew', noCrew); less(b, 'kits', noKit); lessQty(b); if (b.venueId != null && noVenue(b.venueId)) delete b.venueId; }
    for (const k of fresh.kits) { less(k, 'gear', noGear); lessQty(k); }
    for (const l of fresh.logs) if (l.bookingId != null && noBooking(l.bookingId)) delete l.bookingId;
    // (Contacts, 1.8.0: a deleted crew team or company off the people in it; a deleted company or client contact off the
    // bookings and stakeholder rows linked to it. The client text stays: the booking still says who it was.)
    // Only where this device holds the clients scope's newest key, and only for a deletion of the client contact (cli:)
    // or the company (comp:) itself: what it cannot open, or a crew card deleted as its person became a client alone,
    // is no sign the link is gone.
    const noTeam = gone('crewTeams'), crewIds = new Set(fresh.crew.map(r => r.id)), coIds = new Set(fresh.companies.map(r => r.id));
    const ck = x.ring[CLIENTS], cs = x.state && x.state.scopes && x.state.scopes[CLIENTS], sure = clients && !!ck && !!cs && !!ck.keys[cs.e];
    const noCo = id => sure && deadIds.has('comp:' + id) && !coIds.has(id), noCli = id => sure && deadIds.has(CLIENT_INTO + ':' + id) && !crewIds.has(id);
    for (const p of fresh.crew) { less(p, 'crewTeams', noTeam); less(p, 'companies', noCo); }
    for (const b of fresh.bookings) {
      if (b.clientId != null && (noCo(b.clientId) || noCli(b.clientId))) { delete b.clientId; delete b.clientLinkedAs; }
      if (Array.isArray(b.stakeholders) && b.stakeholders.some(r => r && r.contactId != null && noCli(r.contactId))) b.stakeholders = b.stakeholders.map(r => { if (!r || r.contactId == null || !noCli(r.contactId)) return r; const c = { ...r }; delete c.contactId; delete c.linkedAs; return c; });
    } }
  // A call sheet whose parts were never chosen (no `include`) and that has not been sent starts from the team's sending
  // defaults: they are put in its booking as it is drawn, so the sheet, its print and its PDF show them; a save of the
  // call sheet itself keeps them as its own (any other edit leaves them out: space.js unsent()). A sheet with choices of its own, or one already sent, is left as
  // it is, whatever the defaults say later. (Before the raw texts below: drawing them in is no edit to send.)
  if (Object.keys(x.send.sheet).length) for (const b of fresh.bookings) { const cs = b.callSheet && typeof b.callSheet === 'object' ? b.callSheet : null; if (!cs || (cs.include === undefined && !cs.sentAt)) b.callSheet = { ...(cs || {}), include: { ...x.send.sheet } }; }
  for (const list of Object.keys(LIST_KIND)) for (const rec of fresh[list]) raw.set(LIST_KIND[list] + ':' + rec.id, JSON.stringify(rec));
  for (const [field, rid] of Object.entries(SINGLE_KIND)) raw.set(rid, JSON.stringify(fresh[field]));
  // Costs an older Vdex kept in an item's own record (gear.log[].cost, before its money part: B3) are not planted while
  // the item has no money part: shown with Money only (above), kept there by every edit (space.js changed()), and moved
  // into the money part by the first device with Money that may write Equipment once every device reads it: changed()
  // looks at the record again and splits them out.
  if (legacy.length && money && !x.gone && x.team.gearReady && x.team.can('gear') && x.team.can('edit') && mayWriteKind(x.role(), 'gear')) { for (const rid of legacy) raw.set(rid, ''); setTimeout(() => x.team.changed(), 0); }
  // …and so are an item's value and price (an owner's decision: VALUE_READS), once every device reads them in the money
  // part; when none is left in an item's record, an admin's device marks the team (team:main gearVals), after which one
  // found there is planted. (Marked only once each has said so itself: Vdex 1.8.3 keeps a new item's value in its record
  // before the mark, and after it drops one while a device has said nothing.)
  if (!x.vals && money && !x.gone && x.team.valuesReady && x.team.can('gear') && x.team.can('edit') && mayWriteKind(x.role(), 'gear')) {
    if (legacyV.length) { for (const rid of legacyV) raw.set(rid, ''); setTimeout(() => x.team.changed(), 0); }
    else if (x.role() === 'admin' && !x.valsSaid) { x.valsSaid = allRead(x, VALUE_READS, true); if (x.valsSaid) setTimeout(() => x.team.admin.gearVals().catch(e => { x.valsSaid = false; console.warn('org:', e); }), 0); }
  }
  for (const p of fresh.crew) delete dead[p.id];   // (a crew card deleted as its person became a client alone is no deletion of them: Contacts)
  fresh.deleted = dead;
  const db = x.team.db;
  fresh.updatedAt = Math.max(Number(db.updatedAt) || 0, newest);
  for (const k of Object.keys(fresh)) db[k] = fresh[k];
  x.raw = raw; x.due = due; x.drawn = drawn;
}

/* ------------------------------------------------------ chat ------------------------------------------------------ */
// A room as this device keeps it: its read mark, the server's count of unread, the part of it that is held ([lo, hi]),
// the highest version seen of every message (floors: never dropped while the room is held, §9.5), and, in memory, the
// messages that were opened.
const chatOf = (x, room) => { let c = x.chats.get(room); if (!c) { c = { read: 0, n: 0, seq: 0, lo: 0, hi: 0, floors: {}, mention: false, anchor: null, msgs: new Map(), ids: new Map(), bad: new Map(), sealed: new Map(), loaded: false }; x.chats.set(room, c); } return c; };
const chatOut = c => ({ read: c.read, n: c.n, seq: c.seq, lo: c.lo, hi: c.hi, floors: c.floors, mention: c.mention, ...(c.anchor ? { anchor: c.anchor } : {}) });
const saveChat = (x, room, t = null) => (t ? t.put('meta', 'chat:' + room, chatOut(chatOf(x, room))) : x.db.put('meta', 'chat:' + room, chatOut(chatOf(x, room))));
const shown = (x, room, row, inner) => ({ room, seq: row.seq, id: row.id, ver: row.ver, mid: row.mid, at: inner.at, text: inner.text === undefined ? '' : inner.text, mentions: inner.mentions || [], files: inner.files || [], reply: inner.reply || null, edited: inner.edited || null, gone: !has(inner, 'text') && !has(inner, 'files'), sys: inner.sys || null, mine: row.mid === x.mid(), pending: false, failed: false, after: inner.after, by: inner.by });
// (roomKey: a booking room's own key, given to a freelancer or guest it is shared with: shares.js, B2)
const roomKeyOf = (x, room, e) => { const r = x.roomKeys && x.roomKeys.get(room); return r && r.keys[e] ? r.keys[e] : null; };
const msgCtx = (x, room, over = {}) => { const c = chatOf(x, room); return { tid: x.tid, ring: x.ring, roomKey: (r, e) => roomKeyOf(x, r, e), stateAt: n => stateAt(x, n), floor: () => 0, held: () => null,
  // null: this device has that part of the room and nothing is there. undefined: it has not fetched that part, or what
  // it holds there waits sealed for a key it does not hold yet (nothing can be judged against a place it cannot open).
  heldAt: (r, seq) => { const m = c.msgs.get(seq) || c.bad.get(seq) || (c.anchor && c.anchor.seq === seq ? c.anchor : null); return m ? { id: m.id, mid: m.mid } : c.sealed && c.sealed.has(seq) ? undefined : (c.lo > 0 && seq >= c.lo && seq <= c.hi) || (c.span && seq >= c.span[0] && seq <= c.span[1]) ? null : undefined; },
  heldMsg: id => { const seq = c.ids.get(id), m = seq ? c.msgs.get(seq) : null; return m ? { ver: m.ver, mid: m.mid, after: m.after } : null; },
  floorMsg: id => c.floors[id] || 0, ...over }; };
// The messages this device keeps of a room, opened again from its own cache (once a visit).
async function loadRoom(x, room) {
  const c = chatOf(x, room); if (c.loaded) return c; c.loaded = true; if (!c.sealed) c.sealed = new Map();
  const was = c.was; c.was = null; c.from = new Map();                              // a tab that read the cache again: what it had opened from these same bytes stays open
  for (const { value: row } of await x.db.all('msgs', { from: [room, 0], to: [room, Number.MAX_SAFE_INTEGER] })) {
    if (!row.ok) { if (row.why === 'epoch') c.sealed.set(row.seq, row.e); else if (row.why) c.bad.set(row.seq, { id: row.id, mid: row.mid, ver: row.ver, why: row.why }); continue; }   // waiting for its key, or refused: its place remembered either way
    if (!x.leader) c.from.set(row.seq, row);
    const had = was && was.from.get(row.seq), kept = had && ['id', 'ver', 'mid', 'e', 'f', 'ct'].every(k => had[k] === row[k]) && was.msgs.get(row.seq);
    if (kept) { c.msgs.set(row.seq, kept); c.ids.set(row.id, row.seq); continue; }
    try { const inner = await openMessage({ room, ...row }, msgCtx(x, room, { heldAt: () => undefined, heldMsg: () => null, floorMsg: () => row.ver - 1 })); c.msgs.set(row.seq, shown(x, room, row, inner)); c.ids.set(row.id, row.seq); } catch (e) { if (!(e instanceof EnvelopeError)) throw e; }
  }
  return c;
}
const unreadOf = (x, room) => { const c = chatOf(x, room); if (c.read >= Math.max(c.seq, c.hi)) return 0; if (!c.loaded || c.hi < c.seq || c.lo > c.read + 1) return c.n; let n = 0; for (const m of c.msgs.values()) if (m.seq > c.read && !m.mine && !m.gone) n++; return n; };
const tellUnread = (x, room) => { const c = chatOf(x, room); x.emit('unread', { room, n: unreadOf(x, room), mention: c.mention, seq: Math.max(c.seq, c.hi), read: c.read }); };
// What was let go to keep the device small may come back when an earlier page is asked for, and only as it was: of each
// message a note stays ([room, 'l', id]: its place, version, author and signature), and the version last seen is taken
// again only where all four are the same. The floors stay as they are, so whatever else is at or under them is refused.
const letGo = (room, id) => [room, 'l', id];
async function mayReturn(x, room, m) {
  const c = chatOf(x, room); if (c.floors[m.id] !== m.ver || c.ids.has(m.id)) return null;
  const n = await x.db.get('msgs', letGo(room, m.id));
  return n && n.seq === m.seq && n.ver === m.ver && n.mid === m.mid ? n : null;
}
// A newer version came that could not be taken: the one before it is the newest no more, and does not come back.
async function noReturn(x, room, id) {
  const seq = chatOf(x, room).ids.get(id), row = seq ? await x.db.get('msgs', [room, seq]) : null;
  await x.db.tx(['msgs'], t => { t.del('msgs', letGo(room, id)); if (row && row.sig) { const { sig, ...rest } = row; t.put('msgs', [room, seq], rest); } });
}
// One message from the server (a frame, or a row of a room's page). → the message as it is shown, or null.
// `older`: it is of an earlier page that was asked for, where what this device let go may come back.
async function takeMsg(x, room, m, again = false, older = false) {
  const c = await loadRoom(x, room);
  if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.seq) || m.seq < 1 || typeof m.id !== 'string') return null;
  const row = { seq: m.seq, id: m.id, ver: m.ver, mid: m.mid, e: m.e, f: m.f, at: m.at, ct: m.ct, ok: true };
  const held = c.msgs.get(m.seq), bad = c.bad.get(m.seq);
  if (held && held.id === m.id && held.ver === m.ver) { spanned(c, m.seq); return null; }   // held already (a page taken as syncing stopped can leave messages past the part held: they count again)
  const known = !!bad && bad.id === m.id && bad.ver === m.ver;
  if (known && bad.why !== 'hole') { spanned(c, m.seq); return null; }            // refused before, and said once; its place counts as held (one that only lacked the message before it is tried again)
  // Another message where this device holds one: the server reordered or swapped (§3.4).
  if (held && held.id !== m.id) raise(x, 'chain', 'another message at a place this device holds');
  if (!held && c.anchor && c.anchor.seq === m.seq && c.anchor.id !== m.id) raise(x, 'chain', 'another message at a place this device held');   // the anchor of what was let go
  const back = older && !held ? await mayReturn(x, room, m) : null;
  let inner;
  try {
    inner = await openMessage({ room, ...row }, msgCtx(x, room, back ? { floorMsg: () => m.ver - 1 } : {}));
    if (back && inner.sig !== back.sig) throw new EnvelopeError('replay', 'not the message this device let go');
  } catch (e) {
    if (!(e instanceof EnvelopeError)) throw e;
    if (c.floors[m.id] && m.ver > c.floors[m.id]) await noReturn(x, room, m.id);
    if (e.code === 'hole' && !again && !known) { await fetchPage(x, room, m.seq, true); return takeMsg(x, room, m, true, older); }   // fetch that part again, then open again
    if (e.code === 'ahead') { if (!again) { await aheadLog(x); return takeMsg(x, room, m, true, older); } await aheadNotice(x, { ...row, room }, 'msg'); return null; }
    if (e.code === 'epoch') {                                                     // no key for it yet: it waits sealed in its place, and opens when the key comes (retrySealed)
      if (!held) { c.sealed.set(m.seq, m.e); spanned(c, m.seq); await x.db.tx(['msgs', 'meta'], t => { t.put('msgs', [room, m.seq], { ...row, ok: false, why: 'epoch' }); saveChat(x, room, t); }); }
      return null;
    }
    c.sealed.delete(m.seq);
    if (known && e.code === bad.why) return null;
    x.emit('refused', { room, id: m.id, why: e.code, ...(e.by ? { by: e.by } : {}) });
    // Its signer names another history than this device holds (§3.4), or it names a message this device was not shown
    // (a hole: the server numbers the messages, so that is nobody's word, and it is tried again when the message comes):
    // it is not shown, and its place is kept so that the room goes on past it (what follows may name it). A notice names
    // the signer, for what is the signer's own word only.
    if (e.by || e.code === 'hole') {
      c.bad.set(m.seq, { id: m.id, mid: m.mid, ver: m.ver, why: e.code });
      if (!held) { spanned(c, m.seq); await x.db.tx(['msgs', 'meta'], t => { t.put('msgs', [room, m.seq], { ...row, ok: false, why: e.code }); saveChat(x, room, t); }); }
      if (e.by) await differs(x, e.by, e.code === 'writer');
    }
    return null;
  }
  c.sealed.delete(m.seq); row.sig = inner.sig;                       // (kept for the note, if it is let go)
  const msg = shown(x, room, row, inner);
  c.msgs.set(m.seq, msg); c.ids.set(m.id, m.seq); c.floors[m.id] = Math.max(c.floors[m.id] || 0, m.ver);
  if (bad) c.bad.delete(m.seq);
  spanned(c, m.seq);
  if (!msg.mine && !msg.gone && m.seq > c.read && msg.mentions.includes(x.mid())) c.mention = true;
  await x.db.tx(['msgs', 'meta'], t => { t.put('msgs', [room, m.seq], row); saveChat(x, room, t); });
  return msg;
}
// Messages that waited sealed for a key this device did not hold yet (a device let in is given the newest keys first,
// and older ones later, as needs) are opened in their places once their key has come, oldest first, and so are the
// messages that were refused only for naming one of them. No new message in the room is needed. → the rooms that moved.
async function retrySealed(x) {
  const fresh = x.newKeys, moved = []; x.newKeys = null;
  if (!fresh) return moved;
  for (const room of [...x.chats.keys()]) {
    const scope = scopeOfRoom(room); if (!fresh.has(scope) && !fresh.has(room)) continue;
    const c = await loadRoom(x, room), ring = x.ring[scope] || (x.roomKeys && x.roomKeys.has(room) ? { keys: x.roomKeys.get(room).keys } : null);
    const waiting = [...new Set([...c.sealed.keys(), ...[...c.bad.entries()].filter(([, b]) => b.why === 'hole').map(([seq]) => seq)])].sort((p, q) => p - q);
    let shownNow = false;
    for (const seq of waiting) {
      if (x.gone) return moved;
      const e = c.sealed.get(seq);
      if (e !== undefined && !(ring && ring.keys[e])) continue;                      // its key has not come yet
      const row = await x.db.get('msgs', [room, seq]);
      if (!row || row.ok) { c.sealed.delete(seq); continue; }
      c.sealed.delete(seq);
      if (await takeMsg(x, room, { seq, id: row.id, ver: row.ver, mid: row.mid, e: row.e, f: row.f, at: row.at, ct: row.ct }, false, true)) shownNow = true;
    }
    if (shownNow) { tellUnread(x, room); x.emit('change', { rids: [], rooms: [room] }); x.tell({ t: 'in', rooms: [room] }); moved.push(room); }
  }
  return moved;
}
// A freelancer's or guest's device (B2): the shares brought keys for these rooms. What it kept of them is opened again
// from its cache (it could not be before), what waited sealed for the keys is opened, and what was sealed with the
// Bookings key, which this device never holds, is fetched again: the admin's device seals such messages again under
// the room's key (shares.js roomWork). → the rooms that moved.
async function retryShared(x, rooms) {
  for (const room of rooms) {
    const c = x.chats.get(room);
    if (c) { c.loaded = false; c.was = null; c.msgs.clear(); c.ids.clear(); c.bad.clear(); if (c.sealed) c.sealed.clear(); }
  }
  let moved = [];
  if (rooms.length) { x.newKeys = new Set([...(x.newKeys || []), ...rooms]); moved = await retrySealed(x); }
  // (every room shared, at most every 5 minutes each: the admin's device seals such messages again after a while)
  for (const room of x.roomKeys ? x.roomKeys.keys() : []) {
    if (x.ring.bookings || !x.chats.has(room)) continue;
    const at = (x.refetchAt || (x.refetchAt = new Map())).get(room) || 0; if (!rooms.includes(room) && Date.now() - at < 300e3) continue;
    x.refetchAt.set(room, Date.now());
    const c = await loadRoom(x, room), old = [];
    for (const seq of c.sealed.keys()) { const row = await x.db.get('msgs', [room, seq]); if (row && !(row.f & 2)) old.push(seq); }
    let below = Infinity;
    for (const seq of old.sort((p, q) => q - p)) { if (seq >= below) continue; c.sealed.delete(seq); await x.db.del('msgs', [room, seq]); const got = await fetchPage(x, room, seq + 1, true); below = got.length ? Math.min(...got.map(m => m.seq)) : seq; }
    if (old.length) { tellUnread(x, room); x.emit('change', { rids: [], rooms: [room] }); if (!moved.includes(room)) moved.push(room); }
  }
  if (moved.length) x.tell({ t: 'in', rooms: moved });
  return moved;
}
// The part of the room this device holds, [lo, hi], with one more place in it.
function spanned(c, seq) {
  if (!c.lo) c.lo = c.hi = seq;
  else { if (seq > c.hi) c.hi = seq; if (seq === c.lo - 1) c.lo = seq; }
  if (seq > c.seq) c.seq = seq;
}
// Something names a head above this device's: the log is asked for once more before it is refused (§7.6).
async function aheadLog(x) { try { const r = await x.req('log', { query: { from: x.head.n + 1 }, quiet: true }); await takeLog(x, r.entries, r.head); } catch (e) { if (e instanceof Stop) throw e; if (!(e instanceof ApiError)) throw e; } }
// A page of a room from the server, newest first below `before`, taken in from the oldest up. `gap`: how many pages
// down from a newest page that did not join what is held (below).
const GAP_PAGES = 20;
async function fetchPage(x, room, before, again = false, gap = 0) {
  if (!again && !gap && room.startsWith('b.') && (await archRooms(x)).has(room)) return [];   // an archived booking's room: nothing is asked of it again, whoever asks (a thread's newest page too)
  let r;
  try { r = await x.req('room', { params: { room }, query: { ...(before ? { before } : {}), limit: LIMITS.roomPage }, quiet: true }); } catch (e) { if (e instanceof ApiError && e.code === 'not-found') return []; throw e; }
  const c = await loadRoom(x, room), list = (Array.isArray(r.msgs) ? r.msgs : []).filter(m => m && Number.isSafeInteger(m.seq)).sort((a, b) => a.seq - b.seq), out = [];
  // A newest page that does not join what is held: the room went on by more than a page (§9.9). The numbers are the
  // server's word, so what is held stays until the page has shown itself. Its messages are taken as a part of their
  // own, and only when one of them has opened and verified (signed by a member's device under the room's key, and
  // new to this device: nothing a server can make or play again) is what was held before it let go. The last message held is kept as an anchor (its number, id and
  // writer): another message at that place, or one that names another there, is still caught. A page of which nothing
  // verifies changes nothing: what is held stays, and the page is asked for again at the next sync.
  const apart = (!before || gap > 0) && list.length > 0 && c.hi > 0 && list[0].seq > c.hi + 1, was = apart ? { lo: c.lo, hi: c.hi } : null;
  let down = false;
  if (apart) c.lo = c.hi = 0;
  const joins = list.length && c.lo > 0 && list[list.length - 1].seq >= c.lo - 1;
  const outer = c.span;
  if (list.length) c.span = [Math.min(list[0].seq, outer ? outer[0] : Infinity), Math.max(list[list.length - 1].seq, outer ? outer[1] : 0)];   // within the pages in hand, a number they do not hold is a hole
  try { for (const m of list) { if (again && c.msgs.has(m.seq)) continue; const msg = await takeMsg(x, room, m, again, before > 0); if (msg) out.push(msg); } } finally {
    c.span = outer || null;
    if (apart && (x.gone || !list.some(m => { const h = c.msgs.get(m.seq); return !!h && h.id === m.id; }))) { c.lo = was.lo; c.hi = was.hi; await saveChat(x, room); down = !x.gone && gap < GAP_PAGES; }   // nothing of it verified (or syncing stopped: then nothing is deleted)
    else if (apart) {
      const last = c.msgs.get(was.hi) || c.bad.get(was.hi);
      if (last) c.anchor = { seq: was.hi, id: last.id, mid: last.mid };
      await forgetBelow(x, room, list[0].seq); await saveChat(x, room);
    }
  }
  if (joins && list[0].seq < c.lo) { c.lo = list[0].seq; await saveChat(x, room); }
  // Nothing of a page above what is held verified (one member's refused messages on top of the room, say): what lies
  // between is fetched, a page at a time and downward, until a page joins what is held or one of its messages
  // verifies. So what is refused never hides the honest messages below it from a device that was away.
  if (down) return out.concat(await fetchPage(x, room, list[0].seq, false, gap + 1));
  return out;
}
async function forgetBelow(x, room, seq) {
  const c = chatOf(x, room), dels = [...c.msgs.keys()].filter(s => s < seq);
  for (const s of dels) { const m = c.msgs.get(s); c.msgs.delete(s); if (m) c.ids.delete(m.id); }
  for (const s of [...c.bad.keys()]) if (s < seq) c.bad.delete(s);
  if (c.sealed) for (const s of [...c.sealed.keys()]) if (s < seq) c.sealed.delete(s);
  const rows = await x.db.all('msgs', { from: [room, 0], to: [room, seq - 1] });
  if (rows.length) await x.db.tx(['msgs'], t => { for (const { key, value: r } of rows) { t.del('msgs', key); if (r.ok && r.sig) t.put('msgs', letGo(room, r.id), { seq: r.seq, ver: r.ver, mid: r.mid, sig: r.sig }); } });
}
// The newest 200 messages of a room are kept on the device (§9.9); older ones are let go, their floors and a note kept.
async function prune(x, room) {
  const c = chatOf(x, room), below = c.hi - LIMITS.roomKept + 1;
  if (c.lo && below > c.lo) { await forgetBelow(x, room, below); c.lo = below; await saveChat(x, room); }
}
async function dropRoom(x, room) {
  x.chats.delete(room);
  const keys = (await x.db.all('msgs', { from: [room], to: [room, []], keys: true })).map(k => k.key);
  await x.db.tx(['msgs', 'meta'], t => { for (const k of keys) t.del('msgs', k); t.del('meta', 'chat:' + room); });
}
// The rooms of a sync answer: each room's last number, this member's read mark, the server's count. The tail of every
// room that moved is fetched and opened (which is how a mention is found after time away, §9.7).
async function takeRooms(x, rooms) {
  const moved = [], arch = await dropArchived(x);                    // (records come first in a pull: a note of archive that came with them counts at once)
  for (const r of rooms) {
    if (!r || typeof r.room !== 'string' || !scopeOfRoom(r.room) || !(scopesOf(x.state, x.me.did).includes(scopeOfRoom(r.room)) || (r.room.startsWith('b.') && ['freelancer', 'guest'].includes(roleOf(x.state, x.me.did))))) continue;   // (a booking's room shared with this freelancer or guest: the server lists only those, B2)
    if (arch.has(r.room)) continue;                                  // an archived booking's room: nothing is asked of it again
    const c = chatOf(x, r.room), was = JSON.stringify(chatOut(c));
    c.read = Math.max(c.read, Number(r.read) || 0); c.n = Number(r.n) || 0;
    if (Number.isSafeInteger(r.v)) c.v = r.v;                       // (the room's change counter, kept in memory: an edit moves no number; shares.js roomWork, B2)
    if ((Number(r.seq) || 0) > c.hi) { c.seq = Math.max(c.seq, Number(r.seq) || 0); try { await fetchPage(x, r.room, 0); await prune(x, r.room); } catch (e) { if (e instanceof Stop) throw e; if (!(e instanceof ApiError)) throw e; } moved.push(r.room); }
    if (c.read >= Math.max(c.seq, c.hi)) c.mention = false;
    if (JSON.stringify(chatOut(c)) !== was) { await saveChat(x, r.room); tellUnread(x, r.room); if (!moved.includes(r.room)) moved.push(r.room); }
  }
  if (moved.length) x.tell({ t: 'in', rooms: moved });
  return moved;
}
// An archived booking leaves a note only the admin's device can sign (arch:<id>). Where this device has verified
// one, the booking's chat leaves its cache: the server has deleted it, with the admin's signed request (§14.2). Nothing
// is fetched or taken in that room again, whatever a server lists. → the set of those rooms.
async function archRooms(x) {
  const out = new Set();
  for (const rid of new Set([...x.ridKey.keys(), ...x.local.keys()])) {
    if (!rid.startsWith('arch:')) continue;
    const l = x.local.get(rid), k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null;
    if (!(l ? l.body : r && r.ok && r.body)) continue;
    const id = idOf(rid), bk = x.ridKey.get('booking:' + id) || (x.ring.bookings ? await blindOf(x.ring.bookings.blind, 'booking:' + id) : '');
    if (bk) out.add(roomOfBooking(bk));
  }
  for (const room of x.chats.keys()) { const d = dayOfRoom(room); if (d && out.has(d.booking)) out.add(room); }   // (its shoot days' rooms go with it: B5b)
  return out;
}
async function dropArchived(x) {
  const arch = await archRooms(x), gone = [];
  for (const room of arch) if (x.chats.has(room)) { await dropRoom(x, room); gone.push(room); }
  if (gone.length) { x.emit('change', { rids: [], rooms: gone }); x.tell({ t: 'in', rooms: gone }); }
  return arch;
}
// A frame from the socket (§9.8): a message, or a read mark from another of this member's devices.
async function frame(x, f) {
  if (!f || x.gone) return;
  try {
    if (f.t === 'msg' && typeof f.room === 'string' && scopeOfRoom(f.room) && !(f.room.startsWith('b.') && (await archRooms(x)).has(f.room))) {
      const c = await loadRoom(x, f.room);
      if (f.seq > c.hi + 1) { c.seq = Math.max(c.seq, f.seq); await fetchPage(x, f.room, 0); await prune(x, f.room); }   // some were missed: the tail, in order
      else await takeMsg(x, f.room, f);
      tellUnread(x, f.room); x.emit('change', { rids: [], rooms: [f.room] }); x.tell({ t: 'in', rooms: [f.room] });
    } else if (f.t === 'read' && typeof f.room === 'string' && Number.isSafeInteger(f.seq)) {
      const c = chatOf(x, f.room); if (f.seq > c.read) { c.read = f.seq; if (c.read >= Math.max(c.seq, c.hi)) c.mention = false; await saveChat(x, f.room); tellUnread(x, f.room); }
    }
  } catch (e) { if (!(e instanceof Stop) && !(e instanceof ApiError)) throw e; }
}
// room(team, room, { before, limit }) → [ message ], oldest first: the newest `limit` below `before` (or the newest of
// all), from this device's cache where it holds them, else from the server; then this device's own unsent messages.
export function room(team, name, { before = 0, limit = LIMITS.roomPage } = {}) {
  const x = wire(team);
  return x.run(async () => {
    if (name.startsWith('b.') && (await archRooms(x)).has(name)) return [];   // an archived booking's room: nothing of it is held or asked for again
    const c = await loadRoom(x, name), n = Math.min(Math.max(1, limit), LIMITS.roomPage);
    const top = before || Infinity, have = () => [...c.msgs.values()].filter(m => m.seq < top).sort((a, b) => a.seq - b.seq).slice(-n);
    let list = have();
    // A message below the part held stands alone (an old one changed since, say): what lies between is asked for.
    const alone = c.lo > 0 && list.length > 0 && list[0].seq < c.lo;
    const short = alone || (list.length < n && (list.length ? list[0].seq : Math.min(top, c.seq + 1)) > 1 && (!c.lo || !list.length || list[0].seq <= c.lo));
    if (short && x.leader && !x.gone && !x.locked) { try { await fetchPage(x, name, alone ? Math.min(top, c.lo) : list.length ? list[0].seq : before || 0); if (!before) await prune(x, name); list = have(); } catch (e) { if (!(e instanceof ApiError) && !(e instanceof Stop)) throw e; } }
    const out = list.map(m => ({ ...m }));
    if (!before) for (const { value: p } of (await x.db.all('msgs', { from: [name, 'p'], to: [name, 'p', '\uffff'] })).sort((a, b) => (a.value.q || 0) - (b.value.q || 0))) out.push({ room: name, seq: 0, id: p.id, ver: p.ver, mid: p.mid, at: p.at, text: p.gone ? '' : p.text || '', mentions: p.mentions || [], files: p.files || [], reply: p.reply || null, edited: p.edited || null, gone: !!p.gone, sys: null, mine: true, pending: true, failed: !!p.failed });
    return out;
  });
}
// exportPages(team, onPage(page)): everything this member holds on the server, page by page, opened and verified
// (Download everything, §14.3). page: { recs: [{ rid, ver, at, by, body | null }], msgs: [message], rooms, files, refused }.
export async function exportPages(team, onPage) {
  const x = wire(team); let cursor = '';
  for (let i = 0; i < 100000; i++) {
    const a = await x.req('exportAll', { query: { cursor } }), page = { recs: [], msgs: [], rooms: a.rooms || [], files: a.files || [], refused: 0 };
    const ctx = { tid: x.tid, ring: x.ring, roomKey: (r, e) => roomKeyOf(x, r, e), stateAt: n => stateAt(x, n), floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0 };
    for (const rec of a.recs || []) { try { const inner = await openRecord(rec, ctx); page.recs.push({ rid: inner.rid, ver: inner.ver, at: inner.at, by: inner.by, body: has(inner, 'body') ? inner.body : null }); } catch (e) { if (!(e instanceof EnvelopeError)) throw e; page.refused++; } }
    for (const m of a.msgs || []) { try { const inner = await openMessage(m, ctx); page.msgs.push(shown(x, m.room, m, inner)); } catch (e) { if (!(e instanceof EnvelopeError)) throw e; page.refused++; } }
    await onPage(page);
    if (!a.more) return;
    cursor = a.cursor;
  }
}
