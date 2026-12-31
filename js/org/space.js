// Vdex for Organisations: the team's engine on this device (docs/organisations-design.md §5, §6, §8.8, §11, §13,
// §25.9). It opens the sealed cache, holds the team's database in memory, answers the store for the team space (the
// gate, what the member may see, what changed), and starts, joins, recovers and leaves a team. Nothing of a team is
// written anywhere but the sealed cache (js/org/idb.js); localStorage holds only `logi-space`, which names the team's
// id and nothing else.
//
// A device's copy of a team is deleted only by the person's own tap (remove(), and leave() once the server has taken
// it), by an erase or a wipe of the device (js/store.js, js/lock.js), and where it is an orphan: a team's cache on a
// device whose `logi-space` an older Vdex erased (§5.4).
//
// The engine, `team._`, is what the modules of this track share. Each hangs its own part on it (`_.sync`, `_.out`):
//   tid, db (the cache), me (this Device), api          state, head { n, h }, states (Map n → state), safety (did → code)
//   ring { scope: { blind, keys: { epoch: bytes } } }    rows (Map blind → the version this device holds, opened)
//   ridKey (Map rid → blind)                             local (Map rid → an edit that waits: { body, text, base, over, at, from })
//   raw (Map rid → the text of what assemble() last put in the database)   texts (rid → canonical text, kept)
//   cursor, full { scope: epoch }, floors { blind: ver } billing, usage, closed ('' | 'read-only' | 'over-seats')
//   gone ('' | 'removed' | 'ended' | 'alert')            notices [], conflicts (Map blind → { rid, fields })
//   chats (Map room → what is held of it)                dir, devs, arch, name, due (from records, by assemble())
//   leader (this tab runs the engine), locked            run(fn) (one thing at a time), req(name, opts), emit(event, data)
import * as store from '../store.js';
import * as lock from '../lock.js';
import { toast } from '../util.js';
import * as api from './api.js';
import * as idb from './idb.js';
import * as sync from './sync.js';
import * as outbox from './outbox.js';
import * as live from './live.js';
import { STORAGE, SCOPES, PAGES, KINDS, LIST_KIND, SINGLE_KIND, MONEY_SPLIT, FOREIGN, LIMITS, TIMES, ORG_TERMS_VERSION, scopeOfKind, scopesFor, cleanPages, mayWriteKind, textQuota, filesQuota, seatsOf, archiveRule, filesQuotaWith, SEND, sendDefaults } from './proto.js';
import { b64u, blindOf, newScope, kcOf, blindAt, ringWith, wrap, unwrap, readSecret, readLink, newRecovery, openRecovery, newLink, openLink, openDevice, safetyCode } from './keys.js';
import { SMALLER_LEVELS, FILE_READS, ROLE_READS, ROOM_READS, GEAR_READS } from './proto.js';   // Make smaller (§9.6.1)
import { PLAN_READS, VALUE_READS, BUDGET_READS, TB_READS, TB, ADMINS_READS } from './proto.js';   // projects and templates (B4a, ideas 5 and 13), availability and approvals (B4b, ideas 2 and 3), rate cards (B4c, idea 7)
import { genesis, append, reduce, verify, checkWrap, joinRequest, linkProof, scopesOf, roleOf, memberOf, admins as adminsOf, allRead } from './log.js';
import { split, foreign, keepRows } from './split.js';
import { merge3, MergeError } from './merge3.js';
import * as act from './act.js'; // the admin activity log's entries (B2, idea 9)
import { verify as verifySig } from './keys.js'; // a check-out's own signature (B3a)
import { LOCK, lockOf, lockRule, lockAt } from './proto.js'; // the enforced device lock (B5d, idea 11)
import { CLIENTS, CLIENT_SPLIT, BILLING_FIELDS } from './proto.js'; // client contacts and companies (Contacts, 1.8.0)
import { lockShut } from './proto.js'; // (closed on this device: nothing comes or goes, B5d review)
// What a device keeps sealed in its own record rides along when another part of it is written: its word on its lock (B5d)
// and its person's favourites (js/org/favs-sync.js).
const alsoKept = (x, ...names) => { const d = x.devs.get(x.me.did) || {}; return Object.fromEntries(names.filter(n => d[n] && typeof d[n] === 'object').map(n => [n, d[n]])); };

const { ApiError } = api, { CacheError } = idb;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = v => JSON.parse(JSON.stringify(v));
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked storage */ } }, del: k => { try { localStorage.removeItem(k); } catch { /* blocked storage */ } } };
const spaceMark = () => { try { const v = JSON.parse(ls.get(STORAGE.space)); return v && v.v === 1 && /^t_[A-Za-z0-9_-]{22}$/.test(v.tid) ? v : null; } catch { return null; } };
const random = n => crypto.getRandomValues(new Uint8Array(n));
const newMid = () => 'm_' + b64u.enc(random(12));
const b64s = (o, f) => Object.fromEntries(Object.entries(o).map(([e, k]) => [e, f(k)]));
const ringOut = ring => Object.fromEntries(Object.entries(ring).map(([s, r]) => [s, { blind: b64u.enc(r.blind), keys: b64s(r.keys, b64u.enc), ...(r.blinds ? { blinds: b64s(r.blinds, b64u.enc) } : {}) }]));
const ringIn = kept => Object.fromEntries(Object.entries(kept || {}).map(([s, r]) => [s, { blind: b64u.dec(r.blind), keys: b64s(r.keys, b64u.dec), ...(r.blinds ? { blinds: b64s(r.blinds, b64u.dec) } : {}) }]));
const MONEY_OF = Object.fromEntries(Object.entries(MONEY_SPLIT).map(([kind, r]) => [kind, r.into]));
// Contacts (1.8.0): a person's client part, and the lists kept only where the clients scope is (contacts design §6.3).
const CLIENT_INTO = CLIENT_SPLIT.crew.into, GROUP_LISTS = ['crewTeams', 'companies'];
// A client's billing details, as a device without Money writes them: exactly as the part it holds (`was`) has them,
// whatever a form wrote (proto.js BILLING_FIELDS). `part`: the part as written (null: none); `base`: what a part made
// only to keep them starts from.
const billed = (part, was, fields, base) => {
  const keep = fields.filter(f => !!was && has(was, f));
  if (!part && !keep.length) return part;
  const out = { ...(part || base) };
  for (const f of fields) delete out[f];
  for (const f of keep) out[f] = was[f];
  return out;
};
// Every admin's and member's device of the team reads an item's money part (GEAR_READS; B3, idea 15)?
const gearReady = x => allRead(x, GEAR_READS);
// …and an item's value and price in its money part (VALUE_READS; an owner's decision: equipment values for admins and Money only)?
const valuesReady = x => allRead(x, VALUE_READS);
const VALS = MONEY_SPLIT.gear.fields;
// …and the team's projects and templates (PLAN_READS; B4a, ideas 5 and 13; B4b: a person's days and approvals; B4c: rate cards)? Until then none is written: an older Vdex would refuse the kind.
const PLAN_KINDS = ['project', 'ttpl', 'avail', 'appr', 'rcard'];   // (ttpl: the team's templates, with their money part, B4a idea 13)
// When each of approve.more began to be needed (Team Budget: an expense claim made before claims needed approval is owed
// back without a request; one made after is not, claims.js readable): kept while it stays, the time now when it is new.
const moreAt = (was, more) => { const had = was && Array.isArray(was.more) ? was.more : [], at = was && was.moreAt && typeof was.moreAt === 'object' ? was.moreAt : {}; return Object.fromEntries(more.map(w => [w, had.includes(w) && Number(at[w]) > 0 ? Number(at[w]) : Date.now()])); };
// Once the team's approval rule is set (team:main `approve`), a person's days and approvals stay writable when a device on
// an older Vdex joins later (B4b review): it lists them as refused, as it would any kind it does not know, and the
// team's approvals go on instead of stalling for everyone until that device updates. (t.apprReady; avail and appr only.)
const plansKept = x => { const ap = (effOf(x, 'team:main') || {}).approve; return !!ap && Array.isArray(ap.what) && ap.what.length > 0; };
// A member made a freelancer (B4b review): the server keys of their days and of the requests they asked, so the server
// lets them go on writing those (cloudflare/org/fown.mjs), as records they made.
const ownKeys = (x, mid) => [...x.ridKey].filter(([rid]) => rid === 'avail:' + mid || (rid.startsWith('appr:') && (effOf(x, rid) || {}).mid === mid) || (rid.startsWith('claim:') && (effOf(x, rid) || {}).mid === mid)).map(([, k]) => k).slice(0, 200);
// …and Team Budget's kinds (TB_READS: a person's expense claims, the gear wish list and its money part, and the approvals of
// over-budget shoots, claims, gear to buy and department budgets)? Until then none is written: an older Vdex would refuse them.
const TB_KINDS = ['claim', 'gwish'];
const plansReady = x => allRead(x, PLAN_READS);
const kindOf = rid => rid.slice(0, rid.indexOf(':'));
// …and Team Budget's people costs (BUDGET_READS, §15.17)? Until then none is written: an older Vdex would refuse the kind.
const BUDGET_KINDS = ['tpay'];
const budgetReady = x => allRead(x, BUDGET_READS);
// The mark that keeps the team's files offline (sw.js): an empty cache whose presence says "this device is in a team".
async function mark(on) {
  try {
    if (!on) { await caches.delete(STORAGE.offline); return; }
    if (!(await caches.has(STORAGE.offline))) { await caches.open(STORAGE.offline); const sw = navigator.serviceWorker && navigator.serviceWorker.controller; if (sw) sw.postMessage('org'); }
  } catch { /* no cache storage here */ }
}

// What went wrong in the background and is nobody's to handle: said in the console, unless it is only the server's refusal or no connection.
const oops = e => { if (!(e instanceof ApiError)) console.error('org:', e); };
let team = null;      // the team this device is in, once its cache is open
let starting = null;  // a team being started: everything made locally, nothing sent (§11.5)
let sending = null;   // that start on its way to the server, from this tab: { stop, held }
let leaving = null;   // a leave on its way to the server, from this tab: { stop, held }
export const current = () => team;

/* ---------------------------------------------------- the engine ---------------------------------------------------- */
// What the team's gate says when it refuses a change. Read-only is said by the team, never by the personal licence,
// in §12.7's words, which fit every cause (unpaid, a trial over, a payment undone): the billing state names none.
const WORDS = {
  'read-only': (n, admin) => (admin ? `${n} is read-only.` : `${n} is read-only. Ask your admin.`),
  'over-seats': n => `${n} has more members than seats, so it is read-only for everyone but the primary admin until that is put right.`,
  removed: n => `You are no longer in ${n}.`,
  ended: n => `${n} has been deleted from Vdex’s server.`,
  alert: n => `${n} is paused on this device: its history on the server does not match what this device saw. Tell your admin.`,
  cloud: 'Your team’s copy is on the team’s server. Download everything saves a copy.',
  admin: 'Only your admin can change that.',
  late: 'Not saved: not every device in the team has the newest Vdex yet.',
};
const EVENTS = ['change', 'unread', 'billing', 'refused', 'conflict', 'notice', 'gone', 'alert', 'sync'];

// Everything the cache holds of the team, read into the engine. At a start; and again whenever another tab of this
// browser has written to the cache (§5.7). A record that is unchanged since it was last opened is not opened again;
// an edit of this tab that is still on its way into the cache is kept.
// While it reads, the engine's maps are part-way (emptied, then filled and opened again): an edit made on the page in
// that time is taken only once they are whole, against what the device then holds (changed() waits for it).
// recs false: only chat moved, so the records stay as this tab holds them.
async function load(x, recs = true) {
  x.loading = true;
  try { await loadNow(x, recs); x.torn = false; } catch (e) { x.torn = true; throw e; } finally { x.loading = false; }   // (torn: a read that failed half-way left the maps part-way, so the next one reads everything)
}
// The blind keys of a ring: when one was put right, what is filed where is read again, so nothing opened before stands.
const blinds = ring => SCOPES.map(s => (ring[s] ? b64u.enc(ring[s].blind) : '')).join();
async function loadNow(x, recs) {
  const db = x.db, state = await db.get('meta', 'state'), head = await db.get('meta', 'head');
  if (!state || !head) throw new CacheError('gone', 'this device\'s copy of the team is not there');
  const cur = (await db.get('meta', 'cursor')) || {}, bill = (await db.get('meta', 'billing')) || {}, settings = (await db.get('meta', 'settings')) || {};
  const ring = ringIn(await db.get('meta', 'ring')), afresh = x.torn || blinds(ring) !== blinds(x.ring);
  recs = recs || afresh;
  Object.assign(x, { state, head, ring, cursor: cur.c || '', full: cur.full || {}, floors: (await db.get('meta', 'floors')) || {}, billing: bill.billing || null, usage: bill.usage || { text: 0, files: 0 },
    settings, alert: settings.alert || null, lastScopes: settings.scopes || x.lastScopes || null, notices: (await db.get('meta', 'notices')) || [], texts: {} });
  x.states.set(state.n, state);
  const was = x.gone;
  x.gone = x.alert ? 'alert' : state.ended ? 'ended' : !memberOf(state, x.me.did) ? 'removed' : '';
  x.myMid = memberOf(state, x.me.did) || settings.mid || x.myMid || '';
  for (const mid of Object.keys(state.members)) for (const d of Object.keys(state.members[mid].devices)) if (!x.safety.has(d)) x.safety.set(d, await safetyCode(x.tid, d));
  if (!x.safety.has(x.me.did)) x.safety.set(x.me.did, await safetyCode(x.tid, x.me.did));
  const old = x.rows, mine = new Map([...x.local].filter(([rid]) => x.out && x.out.mine(rid)));
  if (recs) { x.rows = new Map(); x.ridKey = new Map(); x.local = new Map(); }
  for (const { key, value } of recs ? await db.all('recs') : []) {
    const had = old.get(key), row = had && had.ok && had.ver === value.ver && had.ct === value.ct ? { ...had, bad: value.bad } : { s: value.s, k: key, rid: value.rid, ver: value.ver, e: value.e, f: value.f, hn: value.hn, ct: value.ct, ok: false, bad: value.bad };
    x.rows.set(key, row); if (row.rid) x.ridKey.set(row.rid, key);
    if (value.local && value.rid) x.local.set(value.rid, { body: value.local.body, text: '', base: value.base || null, over: !!value.local.over, at: Date.now() });
  }
  for (const [rid, l] of mine) x.local.set(rid, l);
  x.conflicts = new Map(); for (const { key, value } of await db.all('meta', { from: 'conflict:', to: 'conflict:￿' })) x.conflicts.set(key.slice(9), value);
  const talks = x.chats; x.chats = new Map();
  for (const { key, value } of await db.all('meta', { from: 'chat:', to: 'chat:￿' })) {
    const room = key.slice(5), o = afresh ? null : talks.get(room);
    x.chats.set(room, { ...value, msgs: new Map(), ids: new Map(), bad: new Map(), loaded: false, was: !o ? null : o.loaded && o.from ? { msgs: o.msgs, from: o.from } : o.was || null });   // (was: what this tab had opened of it, for sync.js loadRoom)
  }
  if (!x.sync) sync.assemble(x.team);                 // (hangs `_.sync` on the engine)
  await x.sync.reopen(afresh);
  for (const [rid, l] of x.local) if (!l.text) l.text = x.sync.text(kindOf(rid), l.body);
  const first = !x.out;
  if (first) outbox.list(x.team);                     // (hangs `_.out`)
  await x.out.load(first);
  x.loading = false;
  if (x.typed) { x.typed = false; changed(x, x.team); }   // what was typed while the cache was read
  sync.assemble(x.team);
  if (x.gone && x.gone !== was) x.emit(x.gone === 'alert' ? 'alert' : 'gone', x.gone === 'alert' ? { ...x.alert } : { why: x.gone });
}
// Whether another tab of this browser leads just now (§5.7), asked before the cache is first read.
const ledElsewhere = async () => { try { return (await navigator.locks.query()).held.some(l => l.name === STORAGE.lock); } catch { return false; } };
async function build(db) {
  const dev = await db.get('meta', 'device'), state = await db.get('meta', 'state');
  if (!dev || !state) throw new CacheError('gone', 'this device\'s copy of the team is not there');
  const listeners = Object.fromEntries(EVENTS.map(e => [e, new Set()]));
  // How often the records in the cache were written by this tab (`wrote`): each word to the other tabs carries it, so one
  // that has read them all since can leave them alone. (Not from 0: another tab's count is never taken for this one's.)
  const noting = (on, p) => (on ? p.then(v => { x.wrote++; return v; }) : p);
  const own = { ...db, put: (s, k, v) => noting(s === 'recs', db.put(s, k, v)), del: (s, k) => noting(s === 'recs', db.del(s, k)), tx: (s, fn) => noting(s.includes('recs'), db.tx(s, fn)) };
  const x = {
    wrote: Math.random(), tid: state.tid, db: own, api, me: await openDevice(dev.jwk, dev.pub), state, head: { n: state.n, h: state.head }, states: new Map(), safety: new Map(), admits: new Map(),
    ring: {}, rows: new Map(), ridKey: new Map(), local: new Map(), raw: new Map(), texts: {}, cursor: '', full: {}, floors: {}, billing: null, usage: { text: 0, files: 0 }, closed: '',
    gone: '', alert: null, settings: {}, lastScopes: null, notices: [], conflicts: new Map(), chats: new Map(),
    dir: new Map(), devs: new Map(), arch: new Map(), name: '', due: [], planted: new Set(), supplied: new Set(), joinsSeen: new Set(), waiting: new Map(),
    leader: true, locked: false, stopped: false, told: false, q: Promise.resolve(), offs: [], listeners, calls: new Map(), direct: new Map(),
    emit(event, data) { for (const fn of [...listeners[event]]) { try { fn(data); } catch (e) { console.warn('org:', e); } } },
    on: 0,   // (how much is in the queue of turns: 0, it is free)
    run(fn) { x.on++; const p = x.q.then(fn, fn), end = () => { x.on--; }; x.q = p.then(end, end); return p; },
    async req(name, o = {}) {
      try { return await api.request(name, { ...o, params: { t: x.tid, ...(o.params || {}) }, head: x.head.n }); } catch (e) {
        if (e instanceof ApiError && (e.code === 'removed' || e.code === 'ended') && x.sync) { if (x.leader) await x.sync.out(e); else x.tell({ t: 'out' }); } // believed only from the entries it carries (§11.7)
        throw e;
      }
    },
    scopes: () => scopesOf(x.state, x.me.did), role: () => roleOf(x.state, x.me.did), mid: () => memberOf(x.state, x.me.did) || x.myMid || '',
    ringOut: () => ringOut(x.ring),
    stop() { x.stopped = true; live.close(); x.tell({ t: 'in', log: true }); },
    tell(msg) { if (x.bc) { try { x.bc.postMessage(msg.t === 'in' ? { ...msg, wrote: x.wrote } : msg); } catch { /* closed */ } } },
    queue: rids => x.out.queue(rids),
  };
  const t = makeTeam(x);
  x.team = t;
  x.leader = !(await ledElsewhere());                              // (what the tab that leads has in the queue is its own to take in)
  await load(x);
  return t;
}

function makeTeam(x) {
  const name = () => x.name || 'Your team';
  const admin = () => x.role() === 'admin';
  const writable = () => { const s = x.billing ? x.billing.state : 'trial'; if (s === 'readonly' || s === 'unpaid' || s === 'ended') return 'read-only'; if (!(x.state && x.state.admin === x.mid()) && x.billing && x.billing.over && Number(x.billing.over.readonlyOn) <= Date.now()) return 'over-seats'; return x.closed || ''; };
  const shut = () => (x.gone ? x.gone : writable());
  const mine = () => { const mid = memberOf(x.state, x.me.did); return mid ? x.state.members[mid] : null; };
  const logOp = build => x.run(() => x.out.log(build));
  // What an admin approved stands once they are one no more: this device signs it again first (js/org/approvals.js carry()).
  const kept = async mid => { const m = x.state && x.state.members[mid]; if (m && m.role === 'admin' && x.apprCarry) await x.apprCarry(mid).catch(oops); };
  const write = (rid, body) => { const kind = kindOf(rid); if (!mayWriteKind(x.role(), kind) || !x.scopes().includes(scopeOfKind(kind))) throw new ApiError('forbidden', { status: 403 }); x.local.set(rid, { body, text: x.sync.text(kind, body), base: baseOf(x, rid), at: Date.now() }); outbox.record(t, rid); sync.assemble(t); };
  const t = {
    tid: x.tid, id: x.tid, db: store.blankDb ? store.blankDb() : {}, _: x,
    get name() { return x.name; },
    get smaller() { return x.smaller || SMALLER_LEVELS[0]; },   // the team's level for photos and files (team:main; §9.6.1)
    // May a file be packed and carry its hash? Only once every device of the team has said it reads them (§9.6.1).
    // May a freelancer or guest be given? Only once every device of the team has said it reads them (B2, §13.6).
    get rolesReady() { return allRead(x, ROLE_READS); },
    // What is shared with this device's freelancer or guest (B2, §13.7): the bookings, opened, by date.
    // May a booking's messages be sealed with its room's own key, which a freelancer or guest it is shared with is given?
    // Only once every admin's and member's device of the team says it reads them (B2, December; shares.js).
    // May an item's maintenance costs be written (gmoney, B3 idea 15)? Only once every admin's and member's device says it reads them.
    get gearReady() { return gearReady(x); },
    get valuesReady() { return valuesReady(x); },   // (an item's value and price may go to its money part; Archived needs no approval: approvals.js free)
    get budgetReady() { return budgetReady(x); },   // (Team Budget's people costs, expense claims, the gear wish list and its approvals may be written: §15.17)
    get plansReady() { return plansReady(x); },   // (projects, templates, a person's days, approvals and rate cards may be written: B4)
    get apprReady() { return plansReady(x) || plansKept(x); },   // (a person's days and approvals once the rule is set: B4b review)
    get floor() { return x.floor || 0; },   // (the level the server holds writers to while anything needs approval, §15.15)
    // The device lock rule (B5d, §15.21): team:main's, signed by an admin's device, where this device reads it; else the
    // server's word from the last pull (a guest, a freelancer outside the team's chat), kept on the device between opens.
    // Its day of grace runs from the later of the admin's signed `at` and the server's, which is when the server first
    // took the rule by its own clock (B5d review: a rule set offline, or on a clock running behind, gets its full day).
    // A signed rule the server does not hold yet (the admin's own change, still to be sent) closes nothing: its day has
    // not begun, and a closed device sends nothing, so it would never reach the server.
    get lock() { const signed = lockOf((effOf(x, 'team:main') || {}).lock), said = lockRule(x.lockSaid); if (signed) return !signed.on ? null : x.lockSaid !== undefined && (!said || said.max !== signed.max || said.pin !== signed.pin || said.bio !== signed.bio) ? { ...signed, at: Math.max(signed.at, Date.now()) } : said && said.at > signed.at ? { ...signed, at: said.at } : signed; if (x.lockSaid !== undefined) return lockRule(x.lockSaid); let kept = null; try { kept = JSON.parse(localStorage.getItem(LOCK.key)); } catch { kept = null; } return kept && kept.tid === x.tid ? lockRule(kept.rule) : null; },
    get roomsReady() { return allRead(x, ROOM_READS); },
    // A freelancer's or guest's device: the booking chats shared with it → [{ room, id (the booking's), who: { mid: name } }].
    sharedChats: () => [...(x.roomKeys || new Map()).entries()].map(([room, r]) => ({ room, id: r.id, who: { ...r.who }, ...(r.day ? { day: r.day } : {}) })),   // (`day`: a shoot day's room, B5b)
    shared: () => [...(x.shared || new Map()).values()].map(v => { const c = clone(v.content); delete c.chat; if (Array.isArray(c.days)) c.days = c.days.map(d => ({ ...d, keys: undefined })); return c; })   /* (B5b: a shoot day's keys stay in the engine) */.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title))),
    get packs() { const st = x.state; return Object.values(st.members).every(m => m.state === 'gone' || Object.keys(m.devices).every(did => ((x.devs.get(did) || {}).reads || 0) >= FILE_READS)); },
    get me() { const m = mine(); return { mid: x.mid(), did: x.me.did, role: m ? m.role : null, pages: m ? (m.role === 'admin' ? [...PAGES] : [...m.pages]) : [], safety: x.safety.get(x.me.did) || '' }; },
    get state() { return x.state; },
    get billing() { return x.billing; },
    // GET billing (§12.5): the server's answer for this device, kept as a pull's is. → the billing. (The admin's look
    // also asks Stripe about a payment whose event has not come.)
    async lookBilling() { const b = await x.req('billing'); await x.run(() => x.sync.billing(b)); return x.billing; },
    // The store's contract (§25.9): gate() explains itself when it refuses, unless asked quietly.
    gate(opts) { const why = shut(); if (!why) return true; if (!(opts && opts.quiet)) toast(WORDS[why](name(), admin())); return false; },
    can(what) {
      if (what === 'edit') return !shut();
      if (what === 'admin') return admin();
      if (what === 'room') { const q = t.usage(); return q.text < q.quota.text; }
      if (PAGES.includes(what)) return x.gone === 'removed' ? (x.lastScopes || []).includes(what) : x.scopes().includes(what) && !!x.ring[what]; // a page whose key has not come yet is not shown
      // Contacts (1.8.0; contacts design §6.3). Client contacts and companies: an admin, or a member with the Contacts
      // page, once the keys of both it and the clients scope are here; never a freelancer or a guest (who hold no clients
      // key: scopesFor), nor anyone removed, nor anyone in a team made before the clients scope. Crew teams and companies
      // are kept where client contacts are (the clients scope holds the companies). Billing details: with Money.
      if (what === 'clients' || what === 'groups') { const r = x.role(); return x.gone !== 'removed' && (r === 'admin' || r === 'member') && ['crew', CLIENTS].every(sc => x.scopes().includes(sc) && !!x.ring[sc]); }
      // May this device change the team's records at all (a guest and a freelancer write none of the pages')?
      if (what === 'write') { const r = x.role(); return !shut() && (r === 'admin' || r === 'member'); }
      return what === 'team' || what === 'field' || what === 'settings';
    },
    allows(what) { if (what === 'cloud' || what === 'backup') return WORDS.cloud; const why = shut(); return why ? WORDS[why](name(), admin()) : true; },
    changed() { changed(x, t); },
    members() {
      const st = x.state, out = Object.keys(st.members).filter(mid => st.members[mid].state !== 'gone').map(mid => {
        const m = st.members[mid], d = x.dir.get(mid) || {};
        return { mid, name: d.name || '', email: d.email || '', depts: d.depts ? [...d.depts] : [], role: m.role, pages: m.role === 'admin' ? [...PAGES] : [...m.pages], state: m.state, ...(m.exp ? { exp: m.exp } : {}), ...(m.link ? { link: !m.link.used } : {}),
          ...(m.until ? { until: m.until } : {}), ...(m.chat ? { chat: true } : {}), ...(typeof d.crew === 'string' && d.crew ? { crew: d.crew } : {}), ...(Array.isArray(d.shares) ? { shares: [...d.shares] } : {}), // (B2)
          devices: Object.keys(m.devices).map(did => ({ did, label: (x.devs.get(did) || {}).label || '', kind: (x.devs.get(did) || {}).kind || '', safety: x.safety.get(did) || '', me: did === x.me.did })) };
      });
      return out.sort((a, b) => (a.role === 'admin' ? -1 : b.role === 'admin' ? 1 : 0));
    },
    member(mid) { return t.members().find(m => m.mid === mid) || (x.dir.has(mid) ? { mid, name: x.dir.get(mid).name, email: x.dir.get(mid).email, role: 'member', pages: [], state: 'gone', devices: [] } : null); },
    // The team's departments (B2, idea 8; team:main `depts`): [{ id, name, crew }], as this device last assembled them.
    depts: () => clone(x.depts || []),
    // A gear item's check-out or check-in (B3a, idea 1: js/org/checkout.js), signed by this device for the item `gid`, and
    // checked: signed by a device of the member it names, which held Equipment and could write it at the head it names.
    async gearSign(gid, e) { const body = { ...e, by: x.mid(), d: x.me.did, hn: x.head.n }; return { ...body, sig: await x.me.sign('gout', { t: x.tid, g: gid, ...body }) }; },
    async gearCheck(gid, e) {
      try {
        const { sig, ...body } = e, st = await x.sync.stateAt(body.hn), mid = st && memberOf(st, body.d);
        if (!mid || mid !== body.by || !scopesOf(st, body.d).includes('gear') || !mayWriteKind(roleOf(st, body.d), 'gear')) return false;
        return await verifySig(st.members[mid].devices[body.d].sign, 'gout', { t: x.tid, g: gid, ...body }, sig);
      } catch { return false; }
    },
    // A step of an approval (B4b, idea 3: js/org/approvals.js), signed by this device for the approval `aid`; and checked:
    // → { mid, role, admins } of the member whose device signed it: their role and the team's number of admins at the
    // head it names; or null where it does not check. `sub`:
    // what the request is about ({ what, ref, want, dept, mid }), signed with every step, so a step stops checking once
    // the request names another booking, stage or asker (B4b review).
    async apprSign(aid, s, sub) { const { sig: _s, ...rest } = s, body = { ...rest, mid: x.mid(), did: x.me.did, hn: x.head.n }; return { ...body, sig: await x.me.sign('appr', { t: x.tid, a: aid, sub, ...body }) }; },
    async apprCheck(aid, s, sub) {
      try {
        const { sig, ...body } = s, st = await x.sync.stateAt(body.hn), mid = st && memberOf(st, body.did);
        if (!mid || mid !== body.mid || !(await verifySig(st.members[mid].devices[body.did].sign, 'appr', { t: x.tid, a: aid, sub, ...body }, sig))) return null;
        return { mid, role: roleOf(st, body.did), admins: Object.values(st.members).filter(m => m.role === 'admin' && m.state !== 'gone').length };   // (with the number of admins then: B4b review)
      } catch { return null; }
    },
    head: () => ({ n: x.head.n, h: x.head.h }),
    on(event, fn) { if (!EVENTS.includes(event)) throw new Error('no such event: ' + event); x.listeners[event].add(fn); return () => x.listeners[event].delete(fn); },
    notices: () => x.notices.map(n => ({ ...n })),
    seen(id) { const n = x.notices.find(o => o.id === id); if (n && !n.seen) { n.seen = true; x.db.put('meta', 'notices', x.notices).catch(() => {}); } },
    // "Check again" on the history alert (§7.6). The whole log is asked for once more, from its first entry, and
    // verified against the team's id and against what this device holds. → true: it verifies and holds this device's
    // own head: the alert is cleared and syncing goes on. false: it does not (or a pull right after raised the alert
    // again), and the alert stays. ApiError when the server cannot be asked. Without an alert: whether the team syncs.
    recheck: () => x.run(() => recheck(x, t)),
    conflicts: () => [...x.conflicts.values()].map(c => ({ rid: c.rid, fields: clone(c.fields) })),
    useTheirs: (rid, path, shown) => x.run(() => useTheirs(x, t, rid, path, shown)),
    // "Keep mine" (§8.6): this device's value stays and the field is settled for good, in the cache; the record's
    // conflict no longer lists it. Theirs meeting this device's again later is a new conflict, noted afresh. → true,
    // or false when the field is not (or no longer) in conflict.
    keepMine: (rid, path, shown) => x.run(() => keepMine(x, rid, path, shown)),
    notSaved: () => outbox.list(t).filter(i => i.error),
    retry: id => outbox.retry(id), discard: id => outbox.discard(id),
    // What waits to be sent: edits (also those still on their way into the cache) and messages; not what was refused.
    pending: () => ({ n: [...x.local.keys()].filter(rid => { const key = x.byRid.get(rid); return key === undefined || !x.items.get(key).error; }).length + [...x.items.values()].filter(i => i.kind === 'msg' && !i.error).length }),
    usage() { const s = x.billing ? x.billing.state : 'trial', seats = x.billing && Number(x.billing.seats) ? x.billing.seats : seatsOf(0); return { text: x.usage.text, files: x.usage.files, quota: { text: textQuota(s), files: filesQuotaWith(s, seats - seatsOf(0), x.billing && x.billing.storage) } }; }, // (with extra storage: idea 24)
    // What each kind of thing takes on the server (idea 24), for the admin's Storage card. null: offline.
    async space() { try { return (await x.req('space', { quiet: true })).space; } catch (e) { if (e instanceof ApiError && ['offline', 'timeout', 'busy', 'busy-day', 'server', 'not-ready', 'closed'].includes(e.code)) return null; throw e; } },
    // Every room this device knows of: its last message's number, this member's read mark, and what is unread (counted
    // on the device where it holds the messages, else the server's count).
    rooms: () => [...x.chats.entries()].map(([room, c]) => ({ room, seq: Math.max(c.seq, c.hi), read: c.read, n: x.sync.unread(room), mention: !!c.mention })),
    // Quote and invoice numbers come from the server, so two members never take the same one (§8.7). null: offline,
    // and the document waits. set(): the admin says where a counter stands (never backwards).
    numbers: {
      async next(kind) { if (shut()) return null; try { return (await x.req('number', { body: { kind } })).n; } catch (e) { if (e instanceof ApiError && ['offline', 'timeout', 'busy', 'server', 'not-ready', 'closed', 'read-only'].includes(e.code)) return null; throw e; } },
      async set(kind, n) { return (await x.req('number', { body: { kind, set: n } })).n; },
    },
    archiveDue: () => (admin() ? x.due.map(clone) : []),
    // The team's admins (B6): the primary admin first, then the others. primary(): the primary admin's member id.
    admins: () => { const st = x.state, p = st.admin; return adminsOf(st).sort((a, b) => (a === p ? -1 : b === p ? 1 : 0)); },
    primary: () => x.state.admin,
    archived: () => [...x.arch.values()].map(clone),
    // The team's archive rule (idea 23): { auto, months }, from team:main as this device last assembled it.
    archiveRule: () => ({ ...(x.rule || archiveRule(null)) }),
    // The team's sending defaults ({ share, sheet }: the parts the admin chose to be ticked, or not, when a booking is sent;
    // team:main `send`, proto.js SEND), from team:main as this device last assembled it. Every member reads them.
    sendDefaults: () => clone(x.send || sendDefaults(null)),
    // How long the team's server keeps chat messages, files and archived notes (idea 25): { chat, files, arch } in days, 0
    // while the team exists. null: offline.
    async keeping() { try { return (await x.req('keep', { quiet: true })).keep; } catch (e) { if (e instanceof ApiError && ['offline', 'timeout', 'busy', 'server', 'not-ready', 'closed'].includes(e.code)) return null; throw e; } },
    admin: {
      // `role`, `chat`, `days` (B2): a freelancer (no page; the team's chat if `chat`) or a guest (the pages given, for
      // `days`); given only once every device of the team reads them (t.rolesReady).
      async invite({ email, name: person = '', pages = [], link = false, mail = true, role = 'member', chat = false, days = 0 }) {
        const grant = roleGrant({ role, pages, chat, days });
        if (grant.role && !t.rolesReady) throw new ApiError('roles', { status: 409 });
        const prep = await x.req('invitePrepare', { body: { email, ...(grant.role === 'guest' ? { role: 'guest' } : {}) } }), mid = newMid(), made = link ? await newLink({ tid: x.tid, mid }) : null;
        const r = await logOp(() => ({ op: 'invite', body: { mid, ah: prep.ah, ...grant, exp: Date.now() + LIMITS.invitationDays * TIMES.day - 60e3, ...(made ? { link: made.pub } : {}) },
          extra: { ...(made ? { pack: made.pack, wraps: next => x.sync.wrapsFor(next, scopesFor(grant.role || 'member', grant.pages, grant.chat).flatMap(s => Object.keys((x.ring[s] || { keys: {} }).keys).map(Number).sort((a, b) => b - a).map(e => ({ s, e, to: 'link:' + mid }))).slice(0, LIMITS.wrapsBatch)) } : {}), ...(mail && prep.mail ? { mail: { mid, email } } : {}) } }));
        write('dir:' + mid, { name: String(person).slice(0, LIMITS.nameChars), email: String(email).trim().toLowerCase(), updatedAt: Date.now() });
        // mail: 'sent', 'cap' (the day's emails are used up) or 'full' (the address holds too many invitations already:
        // this one is not shown to them when they sign in and no email went; the link is the way), '' when none was asked for.
        return { mid, ...(made ? { link: made.url } : {}), mailed: !!r && r.res.mail === 'sent', mail: (r && r.res.mail) || '' };
      },
      async resend(mid) { const d = x.dir.get(mid); if (!d || !d.email) throw new ApiError('not-found', { status: 404 }); const r = await x.req('inviteResend', { body: { mid, email: d.email } }); return { sent: r.sent !== false, left: r.left, mail: r.mail || 'sent' }; },
      uninvite: mid => logOp(() => ({ op: 'uninvite', body: { mid } })).then(() => true),
      // A member's pages, as they are in their role (a freelancer or guest keeps theirs: B2).
      pages: (mid, pages) => logOp(s => { const m = s.members[mid] || {}; return { op: 'pages', body: { mid, ...roleGrant({ role: m.role, pages, chat: m.chat, until: m.until }) } }; }).then(() => true),
      // A member's role, pages and the rest of it at once (B2): { role, pages, chat, days }, or a guest's `until` as it is.
      async role(mid, g) { const grant = roleGrant(g); if (grant.role && !t.rolesReady) throw new ApiError('roles', { status: 409 }); await logOp(s => ({ op: 'pages', body: { mid, ...grant }, ...(grant.role === 'freelancer' && s.members[mid] && s.members[mid].role !== 'freelancer' ? { extra: { own: ownKeys(x, mid) } } : {}) })); return true; },   // (own: B4b review)
      // Who a freelancer is on the crew list, and the bookings shared with a freelancer or guest (B2, §13.7): dir:<mid>.
      async link(mid, { crew, shares }) { const d = effOf(x, 'dir:' + mid) || {}; write('dir:' + mid, { ...d, ...(crew !== undefined ? { crew: crew || '' } : {}), ...(shares !== undefined ? { shares: [...new Set(shares)].slice(0, LIMITS.sharesPerMember) } : {}), updatedAt: Date.now() }); return true; },
      // A member's name (theirs or the admin's own), in dir:<mid> beside their address; the rest of it stays as it is.
      async named(mid, name) {
        const rid = 'dir:' + mid, m = has(x.state.members, mid) ? x.state.members[mid] : null, d = effOf(x, rid);
        if (!m || m.state === 'gone' || (!d && x.ridKey.has(rid))) throw new ApiError('not-found', { status: 404 });
        const to = personName(name); if (!to) throw new ApiError('bad-request', { status: 400 });
        if (d && d.name === to) return true;
        write(rid, { ...(d || {}), name: to, updatedAt: Date.now() });   // (no record here: no address is written, so one the server holds stays)
        x.emit('change', { rids: [rid] });
        return true;
      },
      remove: async mid => { await kept(mid); await logOp(() => ({ op: 'remove', body: { mid } })); return true; },
      drop: did => logOp(() => ({ op: 'drop', body: { did } })).then(() => true),
      // Letting a device in by the admin's own tap (strict mode, and the admin's own second device): `req` is the
      // device's signed request, as a `join` notice carries it.
      async admit(req) {
        await logOp(s => (has(s.seen, req.did) ? null : { op: 'admit', body: { mid: req.mid, device: { did: req.did, sign: req.sign, dh: req.dh }, via: 'admin', req }, extra: { wraps: next => x.sync.wrapsFor(next, scopesOf(next, req.did).flatMap(sc => Object.keys((x.ring[sc] || { keys: {} }).keys).map(Number).sort((a, b) => b - a).map(e => ({ s: sc, e, to: req.did }))).slice(0, LIMITS.wrapsBatch)) } }));
        x.waiting.delete(req.did); t.seen('join:' + req.did);
        return true;
      },
      // A booking's copy is confirmed (§14.2): the server is told, signed by this device, and deletes the booking's chat
      // and files; then the booking and its money part get their tombstones, and a note stays (arch:<id>): what it was,
      // when, and where the copy went. Never called by anything but the admin's own tap.
      // `v`: the room's change counter as the copy was made (archive.js): a room changed since is refused (409
      // `conflict`, why `moved`) and nothing is deleted.
      // `days` (B5b): how many of its shoot days' rooms the copy holds, signed with it (the server refuses a booking
      // with day rooms archived without it: an older Vdex's copy holds none of them).
      async archive(id, { how, size, where = '', v = 0, days }) {
        const rid = 'booking:' + id, k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null, b = row && row.ok ? row.body : null;
        if (!b) throw new ApiError('not-found', { status: 404 });
        // (keys: the note's and the money part's server keys, so the team's keeping rule can delete them later: idea 25)
        const keys = [await blindOf(x.ring.bookings.blind, 'arch:' + id), x.ridKey.get('bmoney:' + id)].filter(Boolean);
        const entry = await act.seal(x, [{ op: 'archive', k: 'booking', r: id, t: String(b.title || '').slice(0, 80), x: { how } }]); // (B2, idea 9)
        const at = Date.now(), dn = Number.isSafeInteger(days) && days >= 0 ? { days } : {}, r = await x.req('archive', { body: { k, how, size, at, v, keys, ...dn, sig: await x.me.sign('archive', { t: x.tid, k, how, size, at, v, keys, ...dn }), ...(entry ? { act: entry } : {}) } });
        write('arch:' + id, { id, title: b.title || '', client: b.client || '', date: b.date || '', endDate: b.endDate || '', where: String(where).slice(0, 200), at, size, updatedAt: at });
        for (const gone of [rid, 'bmoney:' + id]) { const gk = x.ridKey.get(gone), g = gk ? x.rows.get(gk) : null; if (g && g.ok && g.body) { x.local.set(gone, { body: null, text: 'gone', base: { ver: g.ver, body: g.body }, at }); outbox.record(t, gone); } }
        sync.assemble(t); await x.run(() => x.sync.archived());
        x.emit('change', { rids: [rid] });
        return { ok: true, freed: r.freed };
      },
      async refuse(did) { await x.req('joinRefuse', { body: { did } }); x.waiting.delete(did); t.seen('join:' + did); return true; },
      settings: ({ admit }) => logOp(() => ({ op: 'settings', body: { admit } })).then(() => true),
      // Departments (B2, idea 8): the list (in team:main, beside the team's name: a team record of another id would be
      // refused by an older Vdex), and the departments one member is in (in their dir record,
      // beside their name and address, so each member is a write of its own).
      // What needs approval and who approves (B4b, idea 3: js/org/approvals.js): team:main `approve`, set only once every
      // device reads approvals (an older Vdex would not ask for them).
      async approve({ who, what, more }) { if (Array.isArray(more) && !more.length && !budgetReady(x)) more = undefined; /* (Team Budget's part is left as it is until every device reads it: nothing to clear it with) */ if (Array.isArray(more) && more.length && !budgetReady(x)) throw new Error('Not every device in the team has the newest Vdex yet. These approvals can be set once they have.'); if (!plansReady(x) && !plansKept(x)) throw new Error('Not every device in the team has the newest Vdex yet. Approvals can be set once they have.'); const was = (effOf(x, 'team:main') || {}).approve; write('team:main', { ...(effOf(x, 'team:main') || {}), approve: { who, what: [...what], ...(Array.isArray(more) && more.length ? { more: [...more], moreAt: moreAt(was, more) } : was && Array.isArray(was.more) && more === undefined ? { more: [...was.more], ...(was.moreAt ? { moreAt: { ...was.moreAt } } : {}) } : {}), since: was && was.since ? was.since : Date.now() }, updatedAt: Date.now() }); return true; },
      // Every item's value and price is in its money part now (an owner's decision; sync.js assemble moves them first): from
      // here on a value in an item's own record is one planted. Only an admin's device marks it, in the team's own record.
      async gearVals() { write('team:main', { ...(effOf(x, 'team:main') || {}), gearVals: Date.now(), updatedAt: Date.now() }); return true; },
      async depts(list) { write('team:main', { ...(effOf(x, 'team:main') || {}), depts: clone(list), updatedAt: Date.now() }); return true; },
      async inDepts(mid, ids) { const d = effOf(x, 'dir:' + mid); if (!d) throw new ApiError('not-found', { status: 404 }); write('dir:' + mid, { ...d, depts: [...new Set(ids)], updatedAt: Date.now() }); return true; },
      // The archive rule (idea 23): months after a booking's last day, and whether an admin's device archives by itself.
      // How long the server keeps things (idea 25), signed by this device: { chat, files, arch }, each one of KEEP's choices.
      async keeping({ chat, files, arch, act: a }) { const set = { chat, files, arch, ...(a !== undefined ? { act: a } : {}) }, at = Date.now(), entry = await act.seal(x, [{ op: 'keep', k: 'team', r: 'keep', t: 'Keeping', x: set }]); return (await x.req('keep', { body: { set, at, sig: await x.me.sign('keep', { t: x.tid, set, at }), ...(entry ? { act: entry } : {}) } })).keep; }, // (act: the activity log's days, and its entry: B2, idea 9)
      // The sending defaults: set holds the parts to change ({ share: { kit: false } }), and only those are written, in
      // the same record as the team's name; a part not named keeps what it was. Only the parts proto.js SEND names. Two
      // admins' devices that each changed another tick while offline both keep theirs (merge3 merges key by key).
      async sendDefaults(set) {
        const body = { ...(effOf(x, 'team:main') || {}) }, send = { ...(body.send && typeof body.send === 'object' ? body.send : {}) };
        for (const part of Object.keys(SEND)) { const v = set && set[part]; if (v && typeof v === 'object') send[part] = { ...(send[part] && typeof send[part] === 'object' ? send[part] : {}), ...Object.fromEntries(SEND[part].filter(k => typeof v[k] === 'boolean').map(k => [k, v[k]])) }; }
        body.send = send; body.updatedAt = Date.now(); write('team:main', body); return true;
      },
      // Every device must use Vdex's lock (B5d, §15.21): { on, max, pin, bio, feeds } → team:main `lock`, with when it last
      // became stricter. feeds: 'stop' stops people's calendar feeds while it is on (B4c); 'keep' (the default) leaves them.
      async deviceLock({ on, max = LOCK.maxDefault, pin = LOCK.pinDefault, bio = LOCK.bioDefault, feeds = LOCK.feedsDefault }) {
        const body = { ...(effOf(x, 'team:main') || {}) }, was = lockRule(body.lock), next = on ? lockOf({ on: true, max, pin, bio, feeds, at: 0 }) : { on: false };
        if (!next) throw new Error('That lock rule is not one Vdex offers.');
        if (next.on) next.at = lockAt(was, next, Date.now());
        body.lock = next; body.updatedAt = Date.now(); write('team:main', body); return true;
      },
      async archiveRule({ auto, months }) { const body = { ...(effOf(x, 'team:main') || {}) }; body.archive = archiveRule({ archive: { auto: auto === true, months: Number(months) } }); body.updatedAt = Date.now(); write('team:main', body); return true; },
      // The team's activity key (B2, idea 9: js/org/activity.js), in the same record as its name.
      async actKey(a) { write('team:main', { ...(effOf(x, 'team:main') || {}), act: a, updatedAt: Date.now() }); return true; },
      async rename(text) { write('team:main', { ...(effOf(x, 'team:main') || {}), name: String(text).slice(0, 200), updatedAt: Date.now() }); return true; },   // on what waits to go, if anything does (its level)
      // The team's level for photos and files (Make smaller, §9.6.1), in the same record as its name.
      async smaller(level) { if (!SMALLER_LEVELS.includes(level)) throw new ApiError('bad-request', { status: 400 }); write('team:main', { ...(effOf(x, 'team:main') || {}), smaller: level, updatedAt: Date.now() }); x.smaller = level; return true; },
      // A new recovery key (§6.6): shown, typed back, and only then sent, with the new bundle and a wrap of every
      // scope at every epoch for it. Until it is in, the old paper still opens the team.
      newRecovery: Object.assign(() => {}, {
        async draft() { x.newRec = await newRecovery(); return { secret: x.newRec.secret }; },
        async confirm(typed) {
          const r = x.newRec; if (!r) throw new Error('no new recovery key was made');
          const got = typedBack(r.secret, typed); if (!got.ok) return got;
          await logOp(() => ({ op: 'recovery', body: { sign: r.pub.sign, dh: r.pub.dh, kc: r.kc },
            extra: { bundle: r.bundle, wraps: async next => { const out = []; for (const s of SCOPES) for (const e of Object.keys((x.ring[s] || { keys: {} }).keys).map(Number)) out.push(await wrap({ tid: x.tid, s, e, key: x.ring[s].keys[e], blind: blindAt(x.ring[s], e), to: 'recovery', toDh: next.recovery.dh, by: x.me })); return out; } } }));
          x.newRec = null; outbox.drain(t).catch(oops);      // every scope is due now: the new keys follow at once
          return { ok: true };
        },
      }),
      // Up to three admins (B6, A2: Enterprise). makeAdmin: a member made an admin, with every key their devices lacked
      // (the newest of each first; any older ones the server leaves out are given as needs). unmakeAdmin: an admin other
      // than the primary made a member, with the pages given (their lost scopes fall due).
      async makeAdmin(mid) {
        await logOp(s => {
          const m = s.members[mid]; if (!m || m.state !== 'member' || m.role !== 'member') return null;
          const had = scopesFor(m.role, m.pages, m.chat), dids = Object.keys(m.devices);
          return { op: 'admins', body: { mid, admin: true }, extra: { wraps: next => { const list = []; for (const sc of SCOPES) if (next.scopes[sc] && !had.includes(sc)) for (const e of Object.keys((x.ring[sc] || { keys: {} }).keys).map(Number).sort((a, b) => b - a)) for (const did of dids) list.push({ s: sc, e, to: did }); list.sort((a, b) => (b.e === next.scopes[b.s].e) - (a.e === next.scopes[a.s].e)); return x.sync.wrapsFor(next, list.slice(0, 500)); } } };
        });
        return true;
      },
      unmakeAdmin: async (mid, pages) => { await kept(mid); return logOp(s => { const m = s.members[mid]; return !m || m.role !== 'admin' || mid === s.admin ? null : { op: 'admins', body: { mid, admin: false, pages: cleanPages(pages) } }; }).then(() => true); },
      // The primary's step-down (B6): signed here at the current head and left on the server for the heir (7 days), who
      // accepts it with new recovery words (acceptHandover). `pages`: this member's pages once they are a member.
      async stepDown(heir, pages) {
        return x.run(async () => {
          const st = x.state; if (st.admin !== x.mid()) throw new ApiError('primary-only', { status: 403 });
          const entry = await append(st, x.me, 'admins', { mid: x.mid(), admin: false, pages: cleanPages(pages), heir }, Date.now()); await reduce(st, entry);
          x.stepping = { heir, pages: cleanPages(pages) };
          return (await x.req('handover', { body: { entry } })).exp;
        });
      },
      async cancelStepDown() { await x.req('handover', { body: { entry: null } }); x.stepping = null; return true; },
      // The step-down waiting on the server → { heir, exp, stale } or null. The primary's device signs it again where the
      // log has moved past it.
      async handover() {
        const got = (await x.req('handover', { quiet: true })).handover; if (!got) return null;
        if (got.stale && x.state.admin === x.mid() && x.state.members[got.heir]) { const b = got.entry.body; await t.admin.stepDown(b.heir, b.pages); return t.admin.handover(); }
        return { heir: got.heir, exp: got.exp, stale: !!got.stale, entry: got.entry };
      },
      // The heir's Accept: new recovery words (draft, shown), typed back (confirm), then the step-down and the new key in one
      // batch, with the address this device signed in with: the team's notices go there from now on.
      acceptHandover: {
        async draft() { x.heirRec = await newRecovery(); return { secret: x.heirRec.secret }; },
        async confirm(typed) {
          const r = x.heirRec; if (!r) throw new Error('no new recovery key was made');
          const got = typedBack(r.secret, typed); if (!got.ok) return got;
          const slot = (await x.req('handover', { quiet: true })).handover;
          if (!slot || slot.heir !== x.mid()) throw new ApiError('not-found', { status: 404 });
          if (slot.stale) throw new ApiError('conflict', { status: 409, body: { error: 'conflict', why: 'handover' } });
          await kept(x.state.admin);
          await logOp(async () => ({ first: slot.entry, op: 'recovery', body: { sign: r.pub.sign, dh: r.pub.dh, kc: r.kc },
            extra: { bundle: r.bundle, email: ((await x.db.get('meta', 'session')) || {}).email || (x.dir.get(x.mid()) || {}).email, wraps: async next => { const out = []; for (const s of SCOPES) for (const e of Object.keys((x.ring[s] || { keys: {} }).keys).map(Number)) out.push(await wrap({ tid: x.tid, s, e, key: x.ring[s].keys[e], blind: blindAt(x.ring[s], e), to: 'recovery', toDh: next.recovery.dh, by: x.me })); return out; } } }));
          x.heirRec = null; outbox.drain(t).catch(oops);      // every scope is due now: the new keys follow at once
          return { ok: true };
        },
      },
      // Delete this team: the `end` entry, with a fresh code asked for with the purpose `forget`.
      async end(code) {
        await x.run(async () => { if (x.gone) throw new ApiError(x.gone === 'ended' ? 'ended' : x.gone === 'removed' ? 'removed' : 'alert', { status: x.gone === 'ended' ? 410 : 403 }); const entry = await append(x.state, x.me, 'end', {}, Date.now()), next = await reduce(x.state, entry); await x.req('end', { body: { entry, code: String(code) } }); await x.sync.applyOwn(entry, next); });
        return true;
      },
    },
    my: {
      drop: did => logOp(() => ({ op: 'drop', body: { did } })).then(() => true),
      async label(text) { write('dev:' + x.me.did, { label: String(text).slice(0, LIMITS.labelChars), kind: api.signIn.kind || (x.devs.get(x.me.did) || {}).kind || 'web', reads: ADMINS_READS, updatedAt: Date.now(), ...alsoKept(x, 'lock', 'favs') }); return true; },
      // This device's sealed word on its own lock (B5d, js/org/devlock-admin.js), or null to take it away.
      async lockReport(box) { const d = x.devs.get(x.me.did) || {}; write('dev:' + x.me.did, { label: d.label || '', kind: api.signIn.kind || d.kind || 'web', reads: ADMINS_READS, updatedAt: Date.now(), ...(box ? { lock: box } : {}), ...alsoKept(x, 'favs') }); return true; },
      // This person's favourites, sealed for their own devices alone (js/org/favs-sync.js).
      async favs(box) { const d = x.devs.get(x.me.did) || {}; write('dev:' + x.me.did, { label: d.label || '', kind: api.signIn.kind || d.kind || 'web', reads: ADMINS_READS, updatedAt: Date.now(), ...alsoKept(x, 'lock'), favs: box }); return true; },
    },
  };
  // In a tab that follows another, whatever needs the server's answer is done by the tab that leads (§5.7).
  const through = (obj, prefix, names) => { for (const n of names) obj[n] = viaLeader(x, prefix + n, obj[n]); };
  // A room's newest page, asked again (chat.js, a thread or the General card): by the leading tab, which tells every tab
  // when it brought something (an edit or a deletion moves no number, so no pull would say so).
  x.tail = viaLeader(x, 'tail', async room => { const got = await x.run(() => x.sync.tail(String(room))); if (got && got.length) x.tell({ t: 'in', rooms: [String(room)] }); return true; });
  through(t, '', ['useTheirs', 'keepMine', 'retry', 'discard', 'seen', 'recheck']); through(t.numbers, 'numbers.', ['next', 'set']);
  through(t.admin, 'admin.', ['invite', 'resend', 'uninvite', 'pages', 'remove', 'drop', 'admit', 'archive', 'refuse', 'settings', 'rename', 'end', 'archiveRule', 'keeping', 'role', 'link', 'depts', 'inDepts', 'sendDefaults']);
  through(t.admin.newRecovery, 'admin.newRecovery.', ['draft', 'confirm']); through(t.my, 'my.', ['drop', 'label', 'lockReport', 'favs']);
  through(t.admin, 'admin.', ['deviceLock']);   // (B5d)
  through(t.admin, 'admin.', ['makeAdmin', 'unmakeAdmin', 'stepDown', 'cancelStepDown', 'handover']); through(t.admin.acceptHandover, 'admin.acceptHandover.', ['draft', 'confirm']);   // (B6)
  t.lockCheck = () => shutCheck(t); t.lockAsk = now => lockAsk(t, now === true);   // (closed on this device by the device lock rule: B5d review)
  return t;
}
async function recheck(x, t) {
  if (x.gone !== 'alert') return !x.gone;
  const entries = []; let head = null, state = null, mine = false;
  for (let i = 0; i < 5000; i++) {
    const r = await api.request('log', { params: { t: x.tid }, query: { from: entries.length }, quiet: true });
    if (!r || !Array.isArray(r.entries)) return false;
    entries.push(...r.entries); head = r.head;
    if (!r.more || !r.entries.length) break;
  }
  try {
    for (const e of entries) { state = await reduce(state, e); if (state.tid !== x.tid) return false; if (state.n === x.head.n) mine = state.head === x.head.h; }
  } catch { return false; }                                            // an entry that does not verify: the alert stays
  // The log as the server has it now: every entry verifies from the first, it is this team's, it holds this device's
  // own head at its number (so it is not below this device's), and the head the server names is the end of what it showed.
  if (!state || !mine || !head || head.n !== state.n || head.h !== state.head) return false;
  x.alert = null; x.gone = ''; x.stopped = false;
  x.settings = { ...(x.settings || {}) }; delete x.settings.alert;
  await x.db.put('meta', 'settings', x.settings);
  x.emit('change', { log: true, rids: [] }); x.tell({ t: 'in', log: true });
  // Syncing goes on from where it stopped. What was refused stays refused; a fault that is still there is found again.
  try { await x.sync.pull('recheck'); } catch (e) { if (!(e instanceof ApiError)) throw e; }
  if (!x.gone && x.leader && !x.locked && !x.shut) { live.connect(t); outbox.drain(t).catch(oops); }
  return !x.gone;
}
// What an edit of a record starts from: the version this device holds, or null for a record made here.
const baseOf = (x, rid) => { const had = x.local.get(rid); if (had) return had.base; const k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null; return row && row.ok && row.ver > 0 ? { ver: row.ver, body: row.body } : null; };
// What the device holds of a record now: the edit that waits, or the version the server confirmed.
// A person's name as it is kept: one line, no longer than the record takes, and never half a character at its end.
const personName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameChars).replace(/[\ud800-\udbff]$/, '').trim();
const effOf = (x, rid) => { const l = x.local.get(rid); if (l) return l.body; const k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null; return row && row.ok && row.body ? row.body : null; };
const rowOf = (x, rid) => { const k = x.ridKey.get(rid); return k ? x.rows.get(k) || null : null; };
const confirmedText = (x, rid) => { if (has(x.texts, rid)) return x.texts[rid]; const k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null; return (x.texts[rid] = row && row.ok && row.ver > 0 ? x.sync.text(kindOf(rid), row.body) : 'gone'); };

// A field the person typed over without having seen the value another device had just put there: theirs is kept as
// it would be by a merge (§8.6), beside whatever was noted of the record before, so that the person can still use it.
function unseen(x, rid, fields) { if (rowOf(x, rid)) x.sync.keepConflict(rid, fields).catch(oops); }
// The team's call-sheet defaults are drawn into a booking whose call sheet has no parts of its own (sync.js assemble);
// nobody chose them, so an edit of something else (its title, say) must not save them as the sheet's own: then they
// would be sent as an edit, and could undo another member's choice of the sheet's parts with a conflict about parts
// this person never touched. A booking whose copy before the edit had no `include`, and whose edit holds exactly the
// defaults drawn in, is kept without them. A save of the call sheet itself (js/callsheet.js sheetOf) names all six
// parts, so it is kept as the sheet's own.
function unsent(x, body, before) {
  const cs = body.callSheet, def = x.send && x.send.sheet, had = before && before.callSheet;
  if (!cs || typeof cs !== 'object' || !cs.include || typeof cs.include !== 'object' || !def || !Object.keys(def).length) return body;
  if (had && typeof had === 'object' && had.include !== undefined) return body;
  const keys = Object.keys(cs.include);
  if (keys.length !== Object.keys(def).length || !keys.every(k => cs.include[k] === def[k])) return body;
  const { include, ...rest } = cs, out = { ...body };
  if (Object.keys(rest).length || (had && typeof had === 'object')) out.callSheet = rest; else delete out.callSheet;
  return out;
}

/* ------------------------------------------- what changed (store.update) ------------------------------------------- */
// Runs after every update() on the team's database (§8.8). Each record that differs from what the server holds is
// kept as an edit that waits, and handed to the outbox. Before anything is queued, two things are put right: a kind
// the member may not write is put back as it was, and the fields a booking or a log keeps of a page this device
// lacks are taken from the copy before the edit, whatever a form wrote.
const BLANKS = (() => { const b = store.blankDb ? store.blankDb() : {}; return Object.fromEntries(Object.entries(SINGLE_KIND).map(([field, rid]) => [rid, b[field]])); })();
const costs = g => JSON.stringify((Array.isArray(g.log) ? g.log : []).filter(e => e && has(e, 'cost')).map(e => [e.id, e.cost]));   // an item's costs, as typed or as kept
function changed(x, t) {
  if (x.loading) { x.typed = true; return; }                                         // taken when the cache has been read (load())
  if (x.gone) return;
  const d = t.db, role = x.role(), scopes = x.scopes(), money = scopes.includes('money'), touched = []; let back = false, refused = false, late = false;   // (late: a device on an older Vdex keeps what was typed from being written)
  const note = (rid, kind, body) => {
    // The page may show a record as it was before a version taken in a moment ago (a pull, or a push's answer,
    // takes a version in before the database is drawn again from it). Then only what the person changed of what
    // they saw is their edit, put on top of what the device holds now: never the older fields they did not touch.
    // A tab that follows hands its edit over with what its page showed (`from`), and the tab that leads merges it the
    // same way (js/org/outbox.js); the two cases below that need the server's side are the leader's to say.
    // A booking's money part may have been drawn as none at all (null) and made since by another device: that too is
    // a version the page did not show, merged the same way (from nothing), never written over (rulings-7, 13).
    const drawn = x.drawn && x.drawn.get(rid), now = effOf(x, rid), shown = drawn || (drawn === null && x.drawn.has(rid)); let over = false, from = drawn !== undefined ? drawn : now;
    if (kind === 'booking' && body) body = unsent(x, body, drawn !== undefined ? drawn : now);
    if (shown && now && body !== null && drawn !== now) {
      try { const m = merge3(kind, drawn, body, now); if (!m.gone && m.merged !== null) { body = m.merged; from = now; over = back = true; if (m.conflicts.length) unseen(x, rid, m.conflicts); } } catch (e) { if (!(e instanceof MergeError)) throw e; }
    } else if (x.leader && drawn && now && body === null && drawn !== now) {
      // deleted from the page while the device held a newer version than it showed: the deletion wins, and it is said
      try { if (merge3(kind, drawn, null, now).gone === 'mine') { const row = rowOf(x, rid); x.sync.notice({ id: 'kept-deleted:' + rid + ':' + (row ? row.ver : 0), kind: 'deleted-over', rid }); } } catch (e) { if (!(e instanceof MergeError)) throw e; }
    } else if (x.leader && drawn && body !== null && now === null && !x.local.has(rid)) {
      // edited on the page while the device held another device's deletion of it: asked, never brought back silently
      const row = rowOf(x, rid);
      if (row && row.ok && row.ver > 0 && row.body === null) {
        x.local.set(rid, { body: clone(body), text: x.sync.text(kind, body), base: { ver: row.ver, body: null }, at: Date.now() });
        x.out.fail(rid, 'deleted').catch(oops);                                      // (marked at once: the outbox never sends it unasked)
        if (x.drawn) x.drawn.set(rid, x.local.get(rid).body);
        touched.push(rid); return;
      }
    }
    const text = x.sync.text(kind, body), cur = x.local.get(rid);
    if (text === confirmedText(x, rid) || (!cur && has(BLANKS, rid) && confirmedText(x, rid) === 'gone' && text === x.sync.text(kind, BLANKS[rid]))) { if (cur) { x.local.delete(rid); touched.push(rid); if (x.drawn && !over) x.drawn.set(rid, effOf(x, rid)); } return; } // as the server holds it: nothing waits
    if (cur && cur.text === text && !cur.over) return;
    x.local.set(rid, { body: body === null ? null : clone(body), text, base: baseOf(x, rid), at: Date.now(), ...(x.leader ? {} : { from: cur && has(cur, 'from') && x.dirty && x.dirty.has(rid) ? cur.from : from }) });   // (edits not yet handed over: from what the page showed before the first)
    if (x.drawn && !over) { if (body === null) x.drawn.delete(rid); else x.drawn.set(rid, x.local.get(rid).body); }   // what the page shows now
    touched.push(rid);
  };
  // A record that is not there, nor waits to be sent, is not deleted: nothing is (a client alone has no crew card).
  const put = (rid, kind, body) => { if (body === null && !x.ridKey.has(rid) && !x.local.has(rid)) return; note(rid, kind, body); };
  const clients = scopes.includes(CLIENTS) && !!x.ring[CLIENTS];   // (a person's client part, companies: Contacts, 1.8.0)
  // The scopes whose newest key is on this device: what it cannot open yet (a key that has not come), it cannot have
  // seen, so a booking's links into it are put back as they were (split.js foreign), not saved as the form had them.
  const keyed = scopes.filter(s => { const r = x.ring[s], at = x.state && x.state.scopes && x.state.scopes[s]; return !!r && !!at && !!r.keys[at.e]; });
  for (const [list, kind] of Object.entries(LIST_KIND)) {
    const scope = KINDS[kind], arr = Array.isArray(d[list]) ? d[list] : (d[list] = []), may = mayWriteKind(role, kind), into = MONEY_OF[kind], seen = new Set();
    if (!scopes.includes(scope) || !x.ring[scope]) { if (arr.length) back = true; continue; } // a page this member lacks (or has no key for yet) stays empty
    if (GROUP_LISTS.includes(list) && !clients) { if (arr.length) back = true; continue; } // (crew teams and companies: only where clients are kept, so a team made before them, and a guest, never has them)
    // Kinds an older Vdex refuses are not written while a device of the team is on one (B4, Team Budget; a person's days and
    // approvals stay writable once the rule is set): what was changed is put back, and said.
    if (TB_KINDS.includes(kind) || BUDGET_KINDS.includes(kind) ? !budgetReady(x) : PLAN_KINDS.includes(kind) && !plansReady(x) && !(plansKept(x) && (kind === 'avail' || kind === 'appr'))) {
      if (arr.some(r => r && typeof r.id === 'string' && x.raw.get(kind + ':' + r.id) !== JSON.stringify(r)) || [...x.raw.keys()].some(rid => kindOf(rid) === kind && !arr.some(r => r && kind + ':' + r.id === rid))) { back = true; late = late || may; }
      continue;
    }
    for (let i = 0; i < arr.length; i++) {
      let rec = arr[i]; if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id) continue;
      const rid = kind + ':' + rec.id; seen.add(rid);
      let raw; try { raw = JSON.stringify(rec); } catch { raw = ''; }
      if (x.raw.get(rid) === raw) continue;                                           // untouched since it was last looked at
      if (!may) { back = refused = true; continue; }
      if (kind === 'avail' && rec.id !== x.mid() && role !== 'admin') { back = refused = true; continue; }   // (a person's days are theirs, or an admin's to mark for them: B4b)
      if (kind === 'claim' && ((rec.mid !== x.mid() && role !== 'admin') || !rec.id.startsWith(rec.mid + '.'))) { back = refused = true; continue; }   // (a claim is its claimant's, or an admin's to mark paid: Team Budget)
      if (kind === 'appr' && TB.approve.includes(rec.what) && !budgetReady(x)) { back = late = true; continue; }   // (an approval an older Vdex would refuse: Team Budget)   // (a claim is its claimant's, or an admin's to mark paid: Team Budget)
      if (kind === 'booking' && x.apprGate) { const fixed = x.apprGate(rec, x.raw.has(rid) ? JSON.parse(x.raw.get(rid)) : null); if (fixed) { arr[i] = rec = fixed; raw = JSON.stringify(rec); back = true; } }   // (a stage that needs approval: B4b, js/org/approvals.js)
      if (has(FOREIGN, kind) && x.raw.has(rid)) { const fixed = foreign(kind, rec, JSON.parse(x.raw.get(rid)), keyed); if (JSON.stringify(fixed) !== raw) { arr[i] = rec = fixed; raw = JSON.stringify(rec); } }
      const parts = into ? split(kind, rec) : { core: rec, money: null };
      // An item's money part is written once every device reads it, where there is one, and always in a marked team for a
      // value or price typed: its record may not hold those any more, so they would be lost. (An older Vdex takes the part
      // in when it is updated.)
      const mrid = into + ':' + rec.id, there = !!into && (x.ridKey.has(mrid) || x.local.has(mrid)), open = into !== 'gmoney' || there || gearReady(x) || (x.vals && !!parts.money && VALS.some(f => has(parts.money, f)));
      if (into === 'gmoney' && !there && (!money || !open)) parts.core = keepRows(kind, parts.core, effOf(x, rid)); // (costs an older Vdex kept in the item's record stay there until they can be moved: sync.js assemble, B3)
      // An item's value and price stay in its own record until the team is marked (team:main gearVals) or this device,
      // with Money, may move them (every device reads them there): as typed with Money, as they were without it.
      if (into === 'gmoney' && !x.vals && !(money && valuesReady(x))) {
        const from = money ? rec : effOf(x, rid) || {}, core = { ...parts.core };
        for (const f of VALS) { if (has(from, f)) core[f] = from[f]; else delete core[f]; }
        parts.core = core;
        if (parts.money) { const m = { ...parts.money }; for (const f of VALS) delete m[f]; parts.money = Object.keys(m).length ? m : null; }
      }
      if (kind === 'crew') {
        // A person's client part (CLIENT_SPLIT): written only by a device that holds the clients key. Without it, a client
        // alone is not written at all (put back as it was), and client fields on anyone else are none of its to send.
        // Their billing details: as they were, on a device without Money (BILLING_FIELDS).
        const crid = CLIENT_INTO + ':' + rec.id;
        if (!clients) { if (parts.client) back = true; if (parts.core === null) { back = true; continue; } }
        else put(crid, CLIENT_INTO, money ? parts.client : billed(parts.client, effOf(x, crid), BILLING_FIELDS.crew, { id: rec.id }));
        put(rid, kind, parts.core);
      } else note(rid, kind, !money && has(BILLING_FIELDS, kind) ? billed(parts.core, effOf(x, rid), BILLING_FIELDS[kind], {}) : parts.core);   // (a company's billing details, likewise)
      if (into) { if (!money || !open) { if (parts.money) { back = true; late = late || (money && costs(rec) !== costs(parts.core)); } } else if (parts.money || there) note(mrid, into, parts.money || {}); }   // (an item's costs: only once every device reads them, B3)
      x.raw.set(rid, raw);
    }
    for (const rid of [...x.raw.keys()]) {                                             // what is on the list no more was deleted
      if (kindOf(rid) !== kind || seen.has(rid)) continue;
      if (!may || (kind === 'avail' && rid !== 'avail:' + x.mid() && role !== 'admin') || (kind === 'claim' && role !== 'admin' && !rid.startsWith('claim:' + x.mid() + '.'))) { back = refused = true; continue; }
      put(rid, kind, null); x.raw.delete(rid);
      if (kind === 'crew' && clients) put(CLIENT_INTO + ':' + rid.slice(kind.length + 1), CLIENT_INTO, null);   // (and their client part: Contacts)
      if (into && money) { const mrid = into + ':' + rid.slice(kind.length + 1); if (x.ridKey.has(mrid) || x.local.has(mrid)) note(mrid, into, null); }
    }
  }
  for (const [field, rid] of Object.entries(SINGLE_KIND)) {
    const kind = kindOf(rid); let raw; try { raw = JSON.stringify(d[field]); } catch { raw = ''; }
    if (x.raw.get(rid) === raw) continue;
    if (!scopes.includes(KINDS[kind]) || !x.ring[KINDS[kind]]) { back = true; continue; }
    if (!mayWriteKind(role, kind)) { back = refused = true; continue; }
    note(rid, kind, d[field]); x.raw.set(rid, raw);
  }
  if ((Array.isArray(d.shifts) && d.shifts.length) || !d.deleted) back = true;       // hours are the person's own: never in a team
  if ((refused || late) && !x.told) { x.told = true; toast(refused ? WORDS.admin : WORDS.late); setTimeout(() => { x.told = false; }, 4000); }
  for (const rid of touched) outbox.record(t, rid);
  if (back) sync.assemble(t);                                                        // the assembled copy, put back
}
// The field of a record's conflict at `path`. `shown` ({ theirs }, what the notice showed when it was tapped): the field
// only while it still holds that value. A field noted again takes the newer note, and a tap on a row drawn before it
// came (a pull ahead of it in the queue, a tab not drawn again yet) must not settle what the person has not seen.
function fieldAt(x, rid, path, shown) {
  const k = x.ridKey.get(rid), c = k ? x.conflicts.get(k) : null, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const at = c ? c.fields.findIndex(f => same(f.path, path) && (!shown || typeof shown !== 'object' || same(f.theirs, shown.theirs))) : -1;
  return { k, c, at };
}
// "Use theirs" on a merge notice (§8.6): their value goes where the path points, as an edit of this device.
async function useTheirs(x, t, rid, path, shown) {
  const { k, c, at } = fieldAt(x, rid, path, shown);
  if (at < 0) return false;
  const f = c.fields[at], kind = kindOf(rid), l = x.local.get(rid), row = x.rows.get(k), body = clone(l ? l.body : row.body);
  if (body) {
    let o = body;
    for (let i = 0; i < path.length; i++) {
      const key = path[i], last = i === path.length - 1;
      if (Array.isArray(o)) { const j = o.findIndex(r => r && r.id === key); if (last) { if (f.theirs === undefined) { if (j >= 0) o.splice(j, 1); } else if (j >= 0) o[j] = f.theirs; else o.push(f.theirs); } else if (j < 0) break; else o = o[j]; }
      else if (last) { if (f.theirs === undefined) delete o[key]; else o[key] = f.theirs; } else if (!o[key] || typeof o[key] !== 'object') break; else o = o[key];
    }
    const text = x.sync.text(kind, body);
    if (text === confirmedText(x, rid)) x.local.delete(rid); else x.local.set(rid, { body, text, base: baseOf(x, rid), at: Date.now() });
    await x.out.queue([rid]);
  }
  c.fields.splice(at, 1);
  if (c.fields.length) await x.db.put('meta', 'conflict:' + k, c); else { x.conflicts.delete(k); await x.db.del('meta', 'conflict:' + k); }
  sync.assemble(t); x.emit('change', { rids: [rid] }); x.emit('conflict', { rid, fields: clone(c.fields) });
  outbox.drain(t).catch(oops);
  return true;
}

// "Keep mine" on a merge notice (§8.6): nothing changes in the record; the field is taken out of its conflict in the
// cache, and every tab of this browser is told. false: that field is not in conflict, or no longer with what was shown.
async function keepMine(x, rid, path, shown) {
  const { k, c, at } = fieldAt(x, rid, path, shown);
  if (at < 0) return false;
  c.fields.splice(at, 1);
  if (c.fields.length) await x.db.put('meta', 'conflict:' + k, c); else { x.conflicts.delete(k); await x.db.del('meta', 'conflict:' + k); }
  x.emit('change', { rids: [rid] }); x.emit('conflict', { rid, fields: clone(c.fields) });
  x.tell({ t: 'in', recs: [rid] });
  return true;
}

/* ------------------------------------------------ opening and closing ------------------------------------------------ */
// Two tabs of Vdex at once (§5.7). One tab at a time runs the engine: it holds the Web Lock `vdex-team`, and owns the
// socket, the pulls and the outbox. The others follow: they read the cache, write their own changes into it (an edit
// and its place in the queue, in one transaction) and say so on the channel; the leader sends. What the leader takes
// in it says on the channel, and followers read the cache again. When the leader's tab closes the lock passes on.
// Whatever needs the server's answer in a follower (inviting, a number, Try again…) is asked of the leader.
const PLAIN = v => { try { return JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch { return null; } };
const errOut = e => ({ name: (e && e.name) || 'Error', code: e && e.code, message: String((e && e.message) || e), status: e && e.status, retry: e && e.retry, body: PLAIN(e && e.body) });
const errIn = o => { if (o.name === 'ApiError') return new ApiError(o.code, o); const e = new Error(o.message); e.name = o.name; e.code = o.code; return e; };
const pathOf = (t, path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), t);
function onTab(t, m) {
  const x = t._;
  if (!m || typeof m !== 'object' || (x.stopped && !(m.t === 'call' && m.path === 'recheck' && x.gone === 'alert' && team === t))) return;   // (a paused team still answers "Check again")
  if (m.t === 'gone') { wiping = goneFromDisk(); end(); x.emit('gone', { why: 'left' }); return; }                              // left, removed from this device, or erased: every tab lets go at once
  if (m.t === 'leave-cancel') { const w = leaving; leaving = null; x.leaving = false; if (w) { w.stop = true; w.held.cancel(); } x.emit('change', { rids: [] }); return; }   // "Stay in the team" in another tab
  if (m.t === 'in' && !x.leader) {
    // Words that come while a read waits its turn are met by that same read. One of chat alone leaves the records, where
    // none was written since this tab read them (wrote; an older Vdex does not say: read again).
    const chatOnly = Array.isArray(m.rooms) && m.rooms.length > 0 && !m.recs && !m.log && !m.billing && m.wrote !== undefined && m.wrote === x.readAt;
    if (x.toRead) { x.toRead.recs = x.toRead.recs || !chatOnly; x.toRead.words.push(m); return; }
    const r = x.toRead = { recs: !chatOnly, words: [m] };
    x.run(() => { x.toRead = null; x.readAt = r.words[r.words.length - 1].wrote; return load(x, r.recs); }).then(() => {
      for (const w of r.words) { x.emit('change', { rids: w.recs || [], rooms: w.rooms || [], log: !!w.log }); for (const room of w.rooms || []) x.emit('unread', { room, ...(t.rooms().find(o => o.room === room) || {}) }); if (w.billing) x.emit('billing', x.billing); }
    }).catch(oops);
  }
  else if (m.t === 'sync' && !x.leader) x.emit('sync', { why: String(m.why || ''), recs: [], rooms: [] });
  else if (m.t === 'out' && x.leader) x.run(async () => { await x.out.load(); sync.assemble(t); }).then(() => { x.emit('change', { rids: [] }); x.tell({ t: 'in' }); outbox.drain(t).catch(oops); }).catch(oops);
  else if (m.t === 'call' && x.leader) Promise.resolve().then(() => { const fn = x.direct.get(m.path); if (!fn) throw new Error('no such call: ' + m.path); return fn(...(m.args || [])); }).then(v => x.tell({ t: 'done', id: m.id, ok: true, value: PLAIN(v) }), e => x.tell({ t: 'done', id: m.id, ok: false, err: errOut(e) }));
  else if (m.t === 'done' && x.calls.has(m.id)) { const c = x.calls.get(m.id); x.calls.delete(m.id); clearTimeout(c.timer); if (m.ok) c.res(m.value); else c.rej(errIn(m.err)); }
}
// In the leader: the function itself. In a follower: the same call, made by the leader, and its answer.
function viaLeader(x, path, fn) {
  x.direct.set(path, fn);
  return (...args) => {
    if (x.leader) return fn(...args);
    return new Promise((res, rej) => { const id = b64u.enc(random(9)), timer = setTimeout(() => { x.calls.delete(id); rej(new ApiError('timeout')); }, 20e3); x.calls.set(id, { res, rej, timer }); x.tell({ t: 'call', id, path, args: PLAIN(args) }); });
  };
}
// This tab leads: it pulls, sends and holds the socket. At the lock everything pauses; at the unlock it carries on (§5.4).
function lead(t) {
  const x = t._; x.leader = true;
  const shut = shutCheck(t, true);   // (closed on this device by the device lock rule: nothing comes or goes, B5d review)
  if (!x.gone && !x.locked && !x.stopped && !shut) { live.connect(t); outbox.drain(t).catch(oops); }
}
// The device lock rule (B5d review, §15.21): while the team is closed on this device (it lacks what the rule asks and the
// day of grace is over), nothing comes from the team or goes to it: no socket, no pull (sync.js), the outbox held. Only
// a light ask (GET keep, which says the rule and nothing of the team's data), every hour and when the person asks for the
// team, learns that the rule changed; if it no longer closes the team, the connection is made again and pulls as usual.
function shutCheck(t, force = false) {
  const x = t._, on = lockShut(t.lock, lock.config(), Date.now()), was = !!x.shut;
  x.shut = on;
  if (!x.leader || x.stopped) return on;
  if (on && (!was || force)) { live.close(); outbox.pause(); clearInterval(x.shutTimer); x.shutTimer = setInterval(() => lockAsk(t, true), 3600e3); }   // (the light ask: hourly)
  else if (!on && was) { clearInterval(x.shutTimer); x.shutTimer = 0; if (!x.locked) { outbox.resume(); if (!x.gone) { live.connect(t); outbox.drain(t).catch(oops); } } }
  return on;
}
async function lockAsk(t, now = false) {   // now: not held back by the half minute between asks (the hourly timer)
  const x = t._;
  if (!x.shut || !x.leader || x.gone || x.stopped || x.locked || (!now && Date.now() - (x.shutAsked || 0) < 30e3)) return false;
  x.shutAsked = Date.now();
  let a = null; try { a = await x.req('keep', { quiet: true }); } catch { return false; }
  if (!a || typeof a !== 'object' || !x.shut || x.stopped) return false;
  x.lockSaid = lockRule(a.lock);   // (as a pull's `lock` would say it)
  if (shutCheck(t)) return false;   // still closed by the rule as the server holds it: nothing is fetched
  x.emit('sync', { why: 'lock', recs: [], rooms: [] });   // open again (the rule is off, looser, or new with a day of its own): the connection is made again and pulls; the shell looks again
  return true;
}
async function begin(t) {
  const x = t._;
  team = t;
  await mark(true);
  x.offs.push(live.on('msg', f => x.run(() => x.sync.frame(f)).catch(oops)), live.on('read', f => x.run(() => x.sync.frame(f)).catch(oops)),
    live.on('join', f => x.run(() => x.sync.joins([{ mid: f.mid, req: f.req, strict: f.strict }])).catch(oops)),
    live.on('handover', f => { if (f.mid === x.mid()) handoverCheck(t, true); }),   // (B6: the primary admin asks this member to take over: the notice, as handoverCheck makes it)
    live.on('hello', f => { if (f.billing) x.run(() => x.sync.billing(f.billing)).catch(oops); }),
    live.on('bill', f => { if (f.billing) x.run(() => x.sync.billing(f.billing, { frame: true })).then(() => outbox.drain(t)).catch(oops); }),
    api.on('online', () => { if (x.leader && !x.gone && !x.locked && !x.shut) outbox.drain(t).catch(oops); }));
  const onLock = lock.onLock ? lock.onLock(on => { x.locked = on; if (on) { live.close(); outbox.pause(); } else if (!x.shut) { outbox.resume(); if (x.leader && !x.gone && !x.stopped) { live.connect(t); outbox.drain(t).catch(oops); } } }) : () => {};
  x.offs.push(onLock, () => clearInterval(x.shutTimer));   // (the light ask of a team closed by the device lock rule: B5d review)
  x.offs.push(t.on('sync', () => reads(t)));   // this device says what it reads, once the team is in (Make smaller, §9.6.1)
  x.offs.push(t.on('sync', () => shared(t)));  // bookings shared with freelancers and guests (B2, §13.7)
  x.offs.push(t.on('sync', () => handoverCheck(t)));   // a step-down waiting for this admin, or to be signed again (B6, A2)
  const unload = e => { if (x.out && x.out.busy()) { e.preventDefault(); e.returnValue = ''; } };   // a change is still on its way into the cache
  addEventListener('beforeunload', unload); x.offs.push(() => removeEventListener('beforeunload', unload));
  x.locked = lock.isLocked();
  if (typeof BroadcastChannel === 'function') { x.bc = new BroadcastChannel(STORAGE.lock); x.bc.onmessage = e => onTab(t, e.data); x.offs.push(() => { try { x.bc.close(); } catch { /* closed */ } x.bc = null; }); }
  if (typeof navigator !== 'undefined' && navigator.locks) {
    // The lock is held for as long as this tab leads: by a promise that settles only when the team is let go here.
    const hold = () => new Promise(release => { x.offs.push(release); });
    const followed = !x.leader;
    x.leader = await new Promise(res => { navigator.locks.request(STORAGE.lock, { ifAvailable: true }, got => { res(!!got); return got ? hold() : undefined; }).catch(() => res(true)); });
    if (x.leader) { if (followed) await x.run(() => load(x)); lead(t); }   // (the tab that led has closed since the cache was read)
    else {
      const stop = new AbortController(); x.offs.push(() => stop.abort());
      navigator.locks.request(STORAGE.lock, { signal: stop.signal }, () => { if (x.stopped) return undefined; const held = hold(); x.leader = true; x.run(() => load(x)).then(() => { lead(t); x.emit('change', { rids: [] }); }).catch(oops); return held; }).catch(() => {});
    }
  } else {
    // No Web Locks (Safari before 15.4): one tab only. A heartbeat every 5 s tells a second tab the team is open elsewhere.
    const id = b64u.enc(random(6)), beat = () => ls.set(STORAGE.tabLock, JSON.stringify({ id, at: Date.now() }));
    let other = null; try { other = JSON.parse(ls.get(STORAGE.tabLock)); } catch { other = null; }
    if (other && other.id !== id && Date.now() - other.at < 3 * TIMES.tabBeatMs) { end(); throw new CacheError('tab', 'your team is open in another tab of this browser'); }
    beat(); const timer = setInterval(beat, TIMES.tabBeatMs), bye = () => ls.del(STORAGE.tabLock);
    addEventListener('pagehide', bye); x.offs.push(() => { clearInterval(timer); removeEventListener('pagehide', bye); bye(); });
    lead(t);
  }
  return t;
}
function end() {
  const t = team; team = null;
  if (!t) return;
  const x = t._; x.stopped = true;
  if (x.leader) live.close();
  for (const off of x.offs.splice(0)) { try { off(); } catch { /* gone */ } }
  for (const c of x.calls.values()) { clearTimeout(c.timer); c.rej(new ApiError('cancelled')); } x.calls.clear();
  if (store.spaceShown && store.spaceShown() === t.id) store.showSpace(null);
}
// An orphan (§5.4): a team's cache with no `logi-space`. A tab on an older Vdex that erased the device leaves one
// behind. A cache that only holds a sign-in, a start or a join that is still on its way is not one.
// While this device's copy is being deleted (in this tab, or in another that said so), whatever asks whether the cache
// is there waits until it is gone: an open in that time, queued behind the deletion, would make it again, empty (an
// open makes what is not there), and the copy would seem to be still on the device (X3a, 10).
let wiping = Promise.resolve();
const there = async () => { await wiping; return idb.exists(); };
const goneFromDisk = async () => { const until = Date.now() + 5000; try { while (Date.now() < until && (await idb.exists())) await new Promise(res => setTimeout(res, 100)); } catch { /* cannot be asked: go on */ } };
async function tidy() {
  while (adopting) await adopting;                                    // (a team being taken in has its head before its mark)
  if (spaceMark() || !(await there())) return;
  let orphan = false;
  try { const db = await idb.open(); orphan = !!(await db.get('meta', 'head')) && !(await db.get('meta', 'draft')) && !(await db.get('meta', 'joining')); } catch (e) { if (!(e instanceof CacheError)) throw e; orphan = e.code === 'gone'; }
  // (asked again now: a start or a join taken in since the look above has its head written and its mark not yet set)
  if (orphan && !adopting && !spaceMark()) { await idb.destroy(); await mark(false); }
}
// resume() → the Team this device is in, from `logi-space` and the cache; no network. null: in no team.
// CacheError('locked'): Vdex is locked. CacheError('gone'): this device's copy is not there any more (§18).
let resuming = null;
export function resume() {
  if (team) return Promise.resolve(team);
  return resuming || (resuming = (async () => {
    await tidy();                                                     // (which waits for a start or a join being taken in:
    if (team) return team;                                            // its Team is the one)
    const m = spaceMark(); if (!m) return null;
    if (!(await there())) throw new CacheError('gone', 'this device\'s copy of the team is gone');
    const db = await idb.open(), t = await build(db);
    if (t.tid !== m.tid) throw new CacheError('gone', 'this device\'s copy is of another team');
    await begin(t);
    if (m.show === 'team') show(true);
    if ((await api.held.names()).includes('leave')) leave();           // a leave that was held when Vdex was closed: it goes on
    return t;
  })().finally(() => { resuming = null; }));
}
// show(on): binds the store to the team's database, or back to the person's own. Called by the shell only.
export function show(on) {
  if (!team || !store.showSpace) return false;
  store.showSpace(on ? team : null);
  const m = spaceMark(); if (m) ls.set(STORAGE.space, JSON.stringify({ v: 1, tid: m.tid, show: on ? 'team' : 'personal' }));
  return true;
}
// A device updated from an older Vdex says in its own record what it reads (Make smaller, §9.6.1): once a whole pull is
// in (so its record, if it has one, is held), by the tab that leads, once each time the team is opened here.
// Bookings shared with freelancers and guests (B2, §13.7): shares.js is loaded only by a team that has one. The admin's
// device puts and takes away what each should have, at most once a minute; theirs opens what is shared with it.
let sharesJs = null;
// What a role's entry names (B2): a member's pages only; a freelancer no page (and `chat`); a guest pages and an end.
function roleGrant({ role = 'member', pages = [], chat = false, days = 0, until = 0 }) {
  if (role === 'freelancer') return { role, pages: [], ...(chat ? { chat: true } : {}) };
  if (role === 'guest') return { role, pages: cleanPages(pages).filter(p => p !== 'money'), until: until || Date.now() + Math.min(LIMITS.guestDays, Math.max(1, Math.floor(Number(days)) || 7)) * TIMES.day - 60e3 };
  return { pages: cleanPages(pages) };
}
function shared(t) {
  const x = t._;
  // (an admin's device runs it while any freelancer or guest is in the team, or ever was: a key may be owed for one who went, B2)
  if (!x.leader || x.gone || x.stopped || !Object.values(x.state.members).some(m => (m.state !== 'gone' || x.role() === 'admin') && (m.role === 'freelancer' || m.role === 'guest'))) return;
  if (x.role() === 'admin') { if (x.shareBusy || Date.now() - (x.shareAt || 0) < 60e3) return; x.shareAt = Date.now(); } // (a test sets shareAt to 0 to run it now)
  x.shareBusy = true;
  (sharesJs || (sharesJs = import('./shares.js'))).then(S => x.run(async () => { if (x.role() === 'admin') await S.reconcile(x); else if (await S.pull(x)) x.emit('change', { shared: true }); }))
    .catch(oops).finally(() => { x.shareBusy = false; });
}
// A step-down waiting on the server (B6, A2), looked for by an admin's device as the team opens, whenever the log moves
// and at least hourly, not only by the live `handover` frame (which reaches only a heir whose socket is open then): the
// heir's device raises the notice with Accept, and the primary's device signs again a step-down the log has moved past
// (t.admin.handover() does), so the heir's Accept is never left with one it cannot send. Only where the team has two or
// more admins; `force`: the frame, now.
function handoverCheck(t, force = false) {
  const x = t._, st = x.state;
  if (!x.leader || x.gone || x.stopped || x.shut || x.locked || x.hoBusy || !st || x.role() !== 'admin' || Object.values(st.members).filter(m => m.role === 'admin').length < 2) return;
  if (!force && x.hoN === st.n && Date.now() - (x.hoAt || 0) < 3600e3) return;
  x.hoN = st.n; x.hoAt = Date.now(); x.hoBusy = true;
  t.admin.handover().then(got => {
    if (x.stopped) return;
    if (!got || got.heir !== x.mid()) { for (const n of x.notices) if (n.kind === 'handover' && !n.seen) t.seen(n.id); return; }   // (taken back, or run out: nothing to accept)
    if (x.notices.some(n => n.kind === 'handover' && !n.seen && n.mid === x.state.admin)) return;   // (one notice for a primary's step-down, however often it is signed again)
    x.sync.notice({ id: 'handover:' + got.exp, kind: 'handover', mid: x.state.admin });
  }, () => {}).finally(() => { x.hoBusy = false; });
}
function reads(t) {
  const x = t._, rid = 'dev:' + x.me.did, body = effOf(x, rid);
  if (x.readsSaid || !x.leader || x.gone || !x.full.team || !x.scopes().includes('team') || !mayWriteKind(x.role(), 'dev')) return;
  x.readsSaid = true;
  if (body && (Number(body.reads) || 0) >= BUDGET_READS) return;
  t.my.label(body ? body.label || '' : '').catch(oops);
}
// The first things a device writes into a team it has just opened: its own label, and for the one who started it,
// the team's name and their own line in the directory.
async function settle(t, { name, email, person } = {}) {
  const x = t._, kind = api.signIn.kind || (window.vdexDesktop ? 'desktop' : 'web');
  const put = (rid, body) => { x.local.set(rid, { body, text: x.sync.text(kindOf(rid), body), base: null, at: Date.now() }); outbox.record(t, rid); };
  if (!x.ridKey.has('dev:' + x.me.did) && x.scopes().includes('team')) put('dev:' + x.me.did, { label: '', kind, reads: ADMINS_READS, updatedAt: Date.now() });   // (what this Vdex reads from its first record: a new device never counts as an older one, B2)
  if (name !== undefined) { put('team:main', { name: String(name).slice(0, 200), updatedAt: Date.now() }); put('dir:' + x.mid(), { name: personName(person), email: String(email || '').trim().toLowerCase(), updatedAt: Date.now() }); }
  sync.assemble(t);
}
// A team this device has just come into: the verified log, the keys it was given, and the mark that it is in one.
// resume() waits while one is under way (`adopting`) instead of building a second Team from the cache it is writing:
// two Teams of one cache would each lead, and the one current() names would not be the one the start or join gave.
let adopting = null;
function adopt(them) {
  const p = take(them), w = adopting = p.catch(() => {});
  w.then(() => { if (adopting === w) adopting = null; });   // (the first to hear it: whoever waits on `adopting` finds it cleared)
  return p;
}
async function take({ tid, entries, state, ring, mid, name, email, person }) {
  const db = await idb.open();
  await db.tx(['log', 'meta'], async t => {
    let st = null; for (const e of entries) { st = await reduce(st, e); t.put('log', e.n, e.n % 32 === 0 ? { e, s: st } : { e }); }
    t.put('meta', 'state', state); t.put('meta', 'head', { n: state.n, h: state.head }); t.put('meta', 'ring', ringOut(ring));
    t.put('meta', 'settings', { mid }); t.del('meta', 'draft'); t.del('meta', 'joining');
  });
  ls.set(STORAGE.space, JSON.stringify({ v: 1, tid, show: 'team' }));
  const t = await build(db);
  await begin(t);
  await settle(t, { name, email, person });
  return t;
}
// The typed-back recovery key against the one shown: the first group that is wrong, 1 to 8 (§19).
function typedBack(secret, typed) {
  const want = secret.split(' '), read = readSecret(String(typed));
  if (read === secret) return { ok: true };
  const got = read ? read.split(' ') : String(typed).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '').match(/.{1,4}/g) || [];
  for (let i = 0; i < 8; i++) if (got[i] !== want[i]) return { ok: false, group: i + 1 };
  return { ok: false, group: 8 };
}

/* ---------------------------------------------------- starting ---------------------------------------------------- */
// start.draft() makes everything locally: the scope keys, the recovery key and its bundle, the genesis. Nothing is
// sent and nothing is kept: a reload throws it away (PPL-02). start.confirm() takes the recovery key typed back, and
// only on a match seals the start, without the recovery key, into `meta.draft`. start.send() posts it and keeps
// posting it until the server has answered: the team's id is the hash of its first entry, so a second send is the
// same team (PPL-01).
async function sendDraft() {
  const db = await idb.open(), d = await db.get('meta', 'draft');
  if (!d) { if (team) return team; throw new Error('no team is being started'); }
  await api.request('teams', { body: { genesis: d.genesis, bundle: d.bundle, wraps: d.wraps, terms: d.terms } });   // (the request helper adds the address this device signed in with)
  const state = await verify([d.genesis], d.tid);
  return adopt({ tid: d.tid, entries: [d.genesis], state, ring: ringIn(d.ring), mid: d.mid, name: d.name, email: d.email, person: d.person });   // (a start an older Vdex sealed has no `person`)
}
export const start = {
  // person: the name of whoever starts it, as the team sees them ('' is none)
  async draft({ name, email, person }) {
    await tidy();
    const s = await api.session(); if (!s) throw new ApiError('unauthorised', { status: 401 });
    const db = await idb.open(), dev = await db.get('meta', 'device'), me = await openDevice(dev.jwk, dev.pub), mid = newMid(), rec = await newRecovery(), ring = {}, kcs = {}, wraps = [];
    const signedIn = ((await db.get('meta', 'session')) || {}).email;           // the address the code went to: the one the team's directory gets
    for (const sc of SCOPES) { const k = newScope(); ring[sc] = { blind: k.blind, keys: { 1: k.key } }; kcs[sc] = await kcOf(k.key, k.blind); }
    const g = await genesis({ me, admin: { mid, ah: s.ah }, recovery: { sign: rec.pub.sign, dh: rec.pub.dh, kc: rec.kc }, kcs, terms: ORG_TERMS_VERSION, at: Date.now() });
    for (const sc of SCOPES) for (const [to, toDh] of [[me.did, me.pub.dh], ['recovery', rec.pub.dh]]) wraps.push(await wrap({ tid: g.tid, s: sc, e: 1, key: ring[sc].keys[1], blind: ring[sc].blind, to, toDh, by: me }));
    starting = { secret: rec.secret, sealed: { genesis: g.entry, tid: g.tid, mid, bundle: rec.bundle, wraps, ring: ringOut(ring), name: String(name || ''), person: personName(person), email: signedIn || String(email || '').trim().toLowerCase(), terms: ORG_TERMS_VERSION } };
    return { secret: rec.secret };
  },
  async confirm(typed) {
    if (!starting) throw new Error('no team is being started');
    const got = typedBack(starting.secret, typed); if (!got.ok) return got;
    await (await idb.open()).put('meta', 'draft', starting.sealed);
    starting = null;
    return { ok: true };
  },
  send() {
    if (sending) return sending.held;
    const w = sending = { stop: false, held: null };
    // (thrown away in another tab, which takes away the mark every tab reads: this tab sends nothing, and says nothing)
    w.held = api.held('start', async () => { if (w.stop || !(await stillHeld('start'))) throw new ApiError('cancelled'); return sendDraft(); });
    w.held.done.catch(() => {}).finally(() => { if (sending === w) sending = null; });
    return w.held;
  },
  async pending() { try { return (await there()) && !!(await (await idb.open()).get('meta', 'draft')); } catch { return false; } },
  // discard() → true when the start was thrown away; false when it had reached the server first (the team is open).
  // The start on its way is stopped, the sealed draft deleted, and a cache that then holds no team and no join that
  // waits is deleted with it (and with it the sign-in it holds).
  async discard() {
    starting = null;
    const w = sending; sending = null;
    if (w) { w.stop = true; await w.held.cancel(); try { if (await w.held.done) return false; } catch { /* stopped, or refused */ } }
    if (team) return false;
    if (!(await there())) return true;
    const db = await idb.open();
    if (await db.get('meta', 'head')) return false;                     // another tab had it opened: the team is there
    await db.del('meta', 'draft');
    const held = (await db.get('meta', 'held')) || {}; if (held.start) { delete held.start; await db.put('meta', 'held', held); }
    if (!(await db.get('meta', 'head')) && !(await db.get('meta', 'joining'))) { await idb.destroy(); await mark(false); }
    return true;
  },
};

/* ----------------------------------------------------- joining ----------------------------------------------------- */
// Everything of a log the server hands over in pages, verified from its first entry against the team's id (§7.6).
async function wholeLog(tid, first, more) {
  const entries = [...(first.log || [])]; let page = first;
  for (let i = 0; page.more && i < 500; i++) { page = await more(entries.length); if (!Array.isArray(page.log) || !page.log.length) break; entries.push(...page.log); }
  return { entries, state: await verify(entries, tid) };
}
// The keys in wraps made for `as` (this device, a join link, or the recovery key), each checked against the log.
async function openWraps(tid, state, wraps, as, ring = {}) {
  for (const w of Array.isArray(wraps) ? wraps : []) {
    if (!w || w.to !== as.did || (ring[w.s] && ring[w.s].keys[w.e])) continue;
    try {
      await checkWrap(state, w);
      const m = memberOf(state, w.by), k = await unwrap(w, { tid, me: as, byPub: state.members[m].devices[w.by].sign, kc: (state.kcs[w.s] || {})[w.e] });
      ring[w.s] = ringWith(ring[w.s], w.e, k.key, k.blind);
    } catch { /* not a wrap this device takes: another holder's will do */ }
  }
  return ring;
}
async function myDevice() { const db = await idb.open(), dev = await db.get('meta', 'device'); if (!dev) throw new ApiError('unauthorised', { status: 401 }); return openDevice(dev.jwk, dev.pub); }
// Wraps of every key in `ring` for this device itself: how it gets them back after its cache is lost (§6.4).
async function wrapsToSelf(tid, state, ring, me) {
  const out = [];
  for (const s of scopesOf(state, me.did)) for (const e of Object.keys((ring[s] || { keys: {} }).keys).map(Number)) out.push(await wrap({ tid, s, e, key: ring[s].keys[e], blind: blindAt(ring[s], e), to: me.did, toDh: me.pub.dh, by: me }));
  return out;
}
async function postSelf(t, wraps) { for (let i = 0; i < wraps.length; i += LIMITS.wrapsBatch) { try { await t._.req('wraps', { body: { wraps: wraps.slice(i, i + LIMITS.wrapsBatch) } }); } catch (e) { if (!(e instanceof ApiError)) throw e; } } }

let waiter = null; // the join that waits: { tid, mid, done, stop() }
async function admitted(tid, first) {
  const me = await myDevice();
  const { entries, state } = await wholeLog(tid, first, from => api.request('join', { query: { tid, from } }));
  const mid = memberOf(state, me.did); if (!mid) throw new ApiError('not-invited', { status: 403 });
  return adopt({ tid, entries, state, ring: await openWraps(tid, state, first.wraps, me), mid });
}
// join({ tid, mid, link }) → 'waiting' | 'strict' | Team. Without a link: this device's signed request is posted (the
// same request again changes nothing), and while it waits the server is asked every few seconds, then more slowly;
// join.wait() resolves to the Team once a team device has let it in. With a link (what readLink() gives, or the
// fragment itself): the link's package is fetched and opened, and this device admits itself (§6.7).
export async function join({ tid, mid, link } = {}) {
  if (team) return team;
  await tidy();
  if (link) return joinByLink(typeof link === 'string' ? readLink(link) : link);
  const me = await myDevice(), db = await idb.open();
  const kept = await db.get('meta', 'joining'), req = kept && kept.tid === tid && kept.mid === mid && kept.req ? kept.req : await joinRequest(me, { tid, mid, terms: ORG_TERMS_VERSION, at: Date.now() });
  const r = await api.request('join', { body: { tid, mid, req } });
  if (r.state === 'admitted') return admitted(tid, await api.request('join', { query: { tid } }));
  await db.put('meta', 'joining', { tid, mid, req, at: (kept && kept.at) || Date.now() });
  if (!waiter || waiter.tid !== tid) {
    if (waiter) waiter.stop();
    let stopped = false, timer = 0, wake = () => {};
    const done = (async () => {
      for (let i = 0; !stopped; i++) {
        await new Promise(res => { wake = res; timer = setTimeout(res, i < 20 ? TIMES.joinPollMs : i < 60 ? 5 * TIMES.joinPollMs : 20 * TIMES.joinPollMs); });
        if (stopped || team) break;
        // (Stopped while the answer was on its way, by Cancel or because the recovery key let this device in: it is no longer asked for.)
        try { const a = await api.request('join', { query: { tid }, quiet: true }); if (stopped) break; if (a.state === 'admitted') return await admitted(tid, a); } catch (e) { if (stopped) break; if (e instanceof ApiError && e.code === 'not-invited') { await db.del('meta', 'joining').catch(() => {}); throw e; } if (!(e instanceof ApiError)) throw e; }
      }
      return stopped ? null : team;
    })();
    done.catch(() => {});
    waiter = { tid, mid, done, stop() { stopped = true; clearTimeout(timer); wake(); } };
  }
  return r.state === 'strict' ? 'strict' : 'waiting';
}
join.pending = async () => { try { if (!(await there())) return null; const j = await (await idb.open()).get('meta', 'joining'); return j ? { tid: j.tid, mid: j.mid } : null; } catch { return null; } };
join.wait = () => (waiter ? waiter.done : Promise.resolve(team));
join.cancel = async () => { if (waiter) waiter.stop(); waiter = null; try { if (await there()) await (await idb.open()).del('meta', 'joining'); } catch { /* locked: it stays until the next start */ } };
async function joinByLink(link) {
  if (!link || !link.tid) throw new ApiError('bad-request', { status: 400 });
  const { tid, mid, secret } = link, me = await myDevice();
  const first = await api.request('pack', { params: { t: tid, mid } });
  const { entries, state } = await wholeLog(tid, first, from => api.request('pack', { params: { t: tid, mid }, query: { from } }));
  const m = has(state.members, mid) ? state.members[mid] : null;
  if (!m || m.state !== 'invited' || !m.link || m.link.used) throw new ApiError('not-found', { status: 404 });
  const as = await openLink(secret, first.pack, { sign: m.link.sign, dh: m.link.dh }, mid);              // KeyError('open'): not this invitation's link
  const ring = await openWraps(tid, state, first.wraps, as);
  const entry = await append(state, me, 'admit', { mid, device: { did: me.did, sign: me.pub.sign, dh: me.pub.dh }, via: 'link', proof: await linkProof(as, { tid, mid, did: me.did, prev: state.head }) }, Date.now());
  const next = await reduce(state, entry);
  await api.request('log', { params: { t: tid }, body: { prev: state.head, entries: [entry] }, head: state.n });
  const kept = Object.fromEntries(Object.entries(ring).filter(([s]) => scopesOf(next, me.did).includes(s)));   // only the invitation's own pages
  const t = await adopt({ tid, entries: [...entries, entry], state: next, ring: kept, mid });
  await postSelf(t, await wrapsToSelf(tid, next, kept, me));
  outbox.drain(t).catch(oops);                       // the link's scopes are due now: this device changes their keys before it writes
  return t;
}
// recover({ tid }, typed) → Team: a new device for the admin, by the recovery key (§6.6). The admission is signed by
// the recovery key and removes every other device of the admin. team.admin.newRecovery must follow at once: until a
// new recovery key is in the log, nothing else is taken.
export async function recover({ tid }, typed) {
  if (team) return team;
  await tidy();
  const me = await myDevice();
  const first = await api.request('recovery', { params: { t: tid } });
  const { entries, state } = await wholeLog(tid, first, from => api.request('recovery', { params: { t: tid }, query: { from } }));
  const as = await openRecovery(typed, first.bundle, state.recovery);                                    // KeyError('open'): not this team's recovery key
  const ring = await openWraps(tid, state, first.wraps, as);
  await join.cancel();                                                                                  // (the key is right: the request to be let in is not what lets this device in now)
  const entry = await append(state, as, 'admit', { mid: state.admin, device: { did: me.did, sign: me.pub.sign, dh: me.pub.dh }, via: 'recovery' }, Date.now());
  const next = await reduce(state, entry);
  await api.request('log', { params: { t: tid }, body: { prev: state.head, entries: [entry] }, head: state.n });
  const t = await adopt({ tid, entries: [...entries, entry], state: next, ring, mid: state.admin });
  await postSelf(t, await wrapsToSelf(tid, next, ring, me));
  return t;
}

/* ------------------------------------------------ leaving, removing ------------------------------------------------ */
// This device's copy of the team, deleted: the cache, `logi-space`, the team's tab memory, the offline mark. Nothing
// else on the device is touched.
async function removeLocal() {
  let through; wiping = new Promise(res => { through = res; });
  try {
    const t = team; if (t && t._.bc) t._.tell({ t: 'gone' });
    end();
    if (t) t._.emit('gone', { why: 'left' });                              // this device's copy is going: whoever shows the team lets go of it
    ls.del('logi-team-favs'); ls.del('logi-team-favs-at');   // (js/favs.js: what they chose for the bar in this team)
    if (waiter) { waiter.stop(); waiter = null; }
    await idb.destroy();
    ls.del(STORAGE.space); ls.del(STORAGE.tab); ls.del(STORAGE.tabLock); ls.del('logi-team-open'); ls.del('logi-team-name');   // (js/pages/team.js OPEN_KEY; members.js NAME_KEY)
    await mark(false);
  } finally { through(); }
}
// remove(): on the person's tap ("Remove <team> from this device"; and the end of Leave team).
export const remove = () => removeLocal();
// leave() → held: the member leaves the team. The `leave` entry is signed and sent; once the server has taken it
// this device's copy is deleted. Offline, it is held and sent when the connection is back.
// One leave at a time: asking again while one waits gives the same. leave.pending() says whether one waits on this
// device (from this visit, or held when Vdex was last closed); leave.cancel() stops it ("Stay in the team").
export function leave() {
  if (leaving) return leaving.held;
  const w = leaving = { stop: false, held: null };
  w.held = api.held('leave', async () => {
    if (w.stop) throw new ApiError('cancelled');
    const t = team || (await resume()); if (!t) return true;
    const x = t._;
    x.leaving = true;
    // (stopped before it was signed: nothing is sent; once the server has taken it, this device is out whatever came after)
    // "Stay in the team" in another tab takes away the mark every tab reads (and tells them, below): it is looked at
    // once the leave is signed, just before it is sent, so a tab that was not told in time does not send it either.
    const still = async () => { if (!w.stop && !(await stillHeld('leave'))) w.stop = true; return !w.stop; };
    const took = x.gone ? null : await x.run(() => x.out.log(s => (w.stop ? null : memberOf(s, x.me.did) ? { op: 'leave', body: {}, extra: { still } } : null)));
    if (!took && w.stop) { if (leaving === w) leaving = null; x.leaving = false; throw new ApiError('cancelled'); }
    await removeLocal();
    return true;
  });
  w.held.done.catch(() => {}).finally(() => { if (leaving === w) leaving = null; });
  return w.held;
}
leave.pending = async () => !!leaving || (await api.held.names()).includes('leave');
// → true when the leave was stopped; false when the server had taken it first (this device is out of the team).
leave.cancel = async () => {
  const w = leaving; leaving = null;
  if (w) { w.stop = true; await w.held.cancel(); try { if (await w.held.done) return false; } catch { /* stopped */ } }
  else { try { if (await there()) { const db = await idb.open(), held = (await db.get('meta', 'held')) || {}; if (held.leave) { delete held.leave; await db.put('meta', 'held', held); } } } catch { /* locked: the next start asks again */ } }
  if (team) { team._.leaving = false; team._.tell({ t: 'leave-cancel' }); }   // every other tab stops the leave it holds too (resume() starts one in each)
  return true;
};
// Does `meta.held` still hold this name? (Another tab may have stopped it.) Not known (the cache cannot be read): yes.
async function stillHeld(name) {
  try { if (!(await there())) return false; return !!((await (await idb.open()).get('meta', 'held')) || {})[name]; } catch { return true; }
}
