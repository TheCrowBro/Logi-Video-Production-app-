// Vdex for Organisations: the three-way merge of one record (docs/organisations-design.md §8.6, §25.4). A push
// answered `conflict` means another device changed the record first: `base` is what this device's edit started from,
// `mine` its edit, `theirs` what the server holds now. Each is a body, or null for deleted.
//
//  - Objects merge key by key. A list whose every entry has an id of its own merges by id: a row added on either side
//    stays, a row deleted on one side and untouched on the other goes. Every other list, and every plain value, is
//    taken whole.
//  - Changed on one side only: that side's. Changed on both to the same: that. Changed on both to different values:
//    mine is kept, and the place is noted with theirs ({ path, mine, theirs }; path: the keys and row ids down to it).
//  - The times of a last change (updatedAt, editedAt, upd) are never a conflict: the later one.
//  - A timecode log merges as js/store.js's mergeLog() does: its notes are the union by id, each by its own time; its
//    script goes by its time; note deletions travel in the log's own marks. A booking's list of strips that a shared
//    link made is the union, as mergeBooking() has it.
//  - A gear item's holder (`out`, B3a: js/org/checkout.js) is never merged field by field: it is the newest entry of
//    its merged history (`outLog`, by its time, then its id), whole, or none when that entry is a check-in. Two devices
//    that checked it out or in while offline so agree on one holder, the later one, whichever synced last.
//  - Its condition (B3b: js/org/upkeep.js setCondition) is one signed set too: condition, conditionNote, conditionAt,
//    conditionBy and conditionSigned. Set on both sides to the same condition, the earlier set stands (whoever reported
//    it first); to different conditions, the later one (by conditionAt; the same time: mine). Either stands whole and
//    nothing about it is left to settle, so the writer named is always the one whose signature it carries.
//  - A project's status (B4a: js/org/projects.js) is one set the same way: status, statusAt and statusBy.
//  - Deleted by them and edited by me: merged is mine, gone is 'theirs' (the caller asks: restore it?). Edited by
//    them and deleted by me: merged is null, gone is 'mine' (the deletion wins, and the caller says so). Deleted on
//    one side and untouched on the other, or on both: merged is null, gone is null.
// Pure and total: it throws MergeError('depth' | 'shape') for what it will not merge, and nothing else.

export class MergeError extends Error {
  constructor(code, message) { super(message || code); this.name = 'MergeError'; this.code = code; }
}
const DEPTH = 32, INERT = ['__proto__', 'constructor', 'prototype'], STAMPS = ['updatedAt', 'editedAt', 'upd'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A deep copy of plain JSON data without inert keys; anything else is refused. Every value a merge touches has been
// through here first, so the merge itself meets no surprise.
function plain(v, depth) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new MergeError('shape', 'a number that is not finite'); return v; }
  if (typeof v !== 'object') throw new MergeError('shape', 'not data: ' + typeof v);
  if (depth >= DEPTH) throw new MergeError('depth', 'nested too deep');
  if (Array.isArray(v)) { const out = []; for (let i = 0; i < v.length; i++) out.push(plain(v[i], depth + 1)); return out; }
  const proto = Object.getPrototypeOf(v);
  if (Object.prototype.toString.call(v) !== '[object Object]' || !(proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null)) throw new MergeError('shape', 'not plain data');
  const out = {};
  for (const k of Object.keys(v)) if (!INERT.includes(k) && v[k] !== undefined) out[k] = plain(v[k], depth + 1);
  return out;
}
// One text for one value, whatever order its keys were written in (as js/store.js's canon()).
const text = v => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x));
const same = (a, b) => (a === undefined || b === undefined ? a === b : text(a) === text(b));
const idOf = r => (isObj(r) && typeof r.id === 'string' && r.id !== '' && !INERT.includes(r.id) ? r.id : null);
const isRows = v => Array.isArray(v) && v.every(r => idOf(r) !== null) && new Set(v.map(r => r.id)).size === v.length;

function value(b, m, t, path, notes, ctx) {
  if (same(m, t)) return m;
  if (STAMPS.includes(path[path.length - 1]) && typeof m === 'number' && typeof t === 'number') return Math.max(m, t);
  if (same(b, m)) return t;
  if (same(b, t)) return m;
  if (isObj(m) && isObj(t) && (b === undefined || isObj(b))) return object(b || {}, m, t, path, notes, ctx);
  if (isRows(m) && isRows(t) && (b === undefined || isRows(b))) return rows(b || [], m, t, path, notes, ctx);
  if (ctx.kind === 'booking' && path.join('.') === 'shared.rows.strips' && [m, t].every(l => Array.isArray(l) && l.every(x => typeof x === 'string'))) return [...m, ...t.filter(x => !m.includes(x))];
  notes.push({ path, mine: m, theirs: t });
  return m;
}
function object(b, m, t, path, notes, ctx) {
  const out = {};
  for (const k of new Set([...Object.keys(m), ...Object.keys(t), ...Object.keys(b)])) {
    const v = value(has(b, k) ? b[k] : undefined, has(m, k) ? m[k] : undefined, has(t, k) ? t[k] : undefined, [...path, k], notes, ctx);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
function rows(b, m, t, path, notes, ctx) {
  const by = list => new Map(list.map(r => [r.id, r])), B = by(b), M = by(m), T = by(t), out = [];
  // The order is mine where I changed which rows there are or their order, else theirs.
  const order = m.length === b.length && m.every((r, i) => r.id === b[i].id) ? [...t, ...m] : [...m, ...t], seen = new Set();
  for (const { id } of order) {
    if (seen.has(id)) continue; seen.add(id);
    const br = B.get(id), mr = M.get(id), tr = T.get(id), at = [...path, id];
    if (mr && tr) out.push(value(br, mr, tr, at, notes, ctx));
    else if (mr) { if (br === undefined) out.push(mr); else if (!same(br, mr)) { notes.push({ path: at, mine: mr, theirs: undefined }); out.push(mr); } } // they deleted it: it goes, unless I changed it
    else if (br === undefined) out.push(tr); // they added it
    else if (!same(br, tr)) notes.push({ path: at, mine: undefined, theirs: tr }); // I deleted it and they changed it: mine is kept
  }
  return out;
}

// js/store.js: nts(), later() and mergeNote(), mergeList() and mergeLog(), for one log and no marks but its own.
const noteTime = n => Number(n && n.upd) || Date.parse(n && n.at) || 0;
const laterNote = (x, y) => { const tx = noteTime(x), ty = noteTime(y); if (tx !== ty) return ty > tx; return JSON.stringify(x) !== JSON.stringify(y) && text(y) > text(x); };
function log(b, m, t, notes, ctx) {
  const own = ({ notes: n, script, scriptAt, dead, ...rest }) => rest;
  const merged = object(own(b), own(m), own(t), [], notes, ctx);
  const dead = {};
  for (const src of [m.dead, t.dead]) for (const [id, at] of Object.entries(isObj(src) ? src : {})) dead[id] = Math.max(dead[id] || 0, Number(at) || 0);
  const listOf = l => { if (l.notes === undefined || l.notes === null) return []; if (!isRows(l.notes)) throw new MergeError('shape', 'a log\'s notes are things with ids'); return l.notes; };
  const all = new Map(); for (const n of listOf(m)) all.set(n.id, n);
  for (const n of listOf(t)) { const x = all.get(n.id); all.set(n.id, x && !laterNote(x, n) ? x : n); }
  const sa = Number(m.scriptAt) || 0, sb = Number(t.scriptAt) || 0, win = sb > sa ? t : m, lose = win === m ? t : m;
  const script = win.script !== undefined ? win.script : lose.script;
  return { ...merged, notes: [...all.values()].filter(n => !(dead[n.id] > noteTime(n))), script: script === undefined ? null : script, scriptAt: Math.max(sa, sb), dead };
}

// A gear item checked out or in on both sides: its holder is the newest entry of the merged history, and nothing about
// it is left to settle. Where both sides agree on the holder and the history, the record is left as it merged.
function holder(merged, m, t, conflicts) {
  if (same(m.out, t.out) && same(m.outLog, t.outLog)) return conflicts;
  const log = Array.isArray(merged.outLog) ? merged.outLog.filter(e => isObj(e) && (e.a === 'out' || e.a === 'in')) : [];
  if (!log.length) return conflicts;
  const e = log.reduce((x, y) => { const tx = Number(x.at) || 0, ty = Number(y.at) || 0; return ty > tx || (ty === tx && String(y.id) > String(x.id)) ? y : x; });
  merged.out = e.a === 'out' ? { id: e.id, to: e.to, at: e.at, due: e.due || '', bk: e.bk || '', by: e.by } : null;
  return conflicts.filter(c => c.path[0] !== 'out');
}

// A gear item's condition set on both sides: the same condition keeps the earlier set (the first to report it), a
// different one takes the later set; either whole (each side's damage entries are in the log).
const COND = ['condition', 'conditionNote', 'conditionAt', 'conditionBy', 'conditionSigned'];
function condition(merged, b, m, t, conflicts) {
  const pick = o => Object.fromEntries(COND.filter(k => has(o, k)).map(k => [k, o[k]])), B = pick(b || {}), M = pick(m), T = pick(t);
  if (same(M, T) || same(B, M) || same(B, T)) return conflicts;
  const tAt = Number(T.conditionAt) || 0, mAt = Number(M.conditionAt) || 0;
  const win = (T.condition === M.condition ? tAt < mAt : tAt > mAt) ? T : M;
  for (const k of COND) { if (has(win, k)) merged[k] = win[k]; else delete merged[k]; }
  return conflicts.filter(c => !COND.includes(c.path[0]));
}

// A project's status (B4a, idea 5: js/org/projects.js) is one set as a gear item's condition is: status, statusAt and
// statusBy. Set on both sides to the same status, the earlier set stands; to different ones, the later (by statusAt; the
// same time: mine). Whole, and nothing about it left to settle.
const STATUS = ['status', 'statusAt', 'statusBy'];
function projectStatus(merged, b, m, t, conflicts) {
  const pick = o => Object.fromEntries(STATUS.filter(k => has(o, k)).map(k => [k, o[k]])), B = pick(b || {}), M = pick(m), T = pick(t);
  if (same(M, T) || same(B, M) || same(B, T)) return conflicts;
  const tAt = Number(T.statusAt) || 0, mAt = Number(M.statusAt) || 0;
  const win = (T.status === M.status ? tAt < mAt : tAt > mAt) ? T : M;
  for (const k of STATUS) { if (has(win, k)) merged[k] = win[k]; else delete merged[k]; }
  return conflicts.filter(c => !STATUS.includes(c.path[0]));
}

// A person's days (B4b, idea 2: js/org/avail.js): their spans merge as rows; the sealed boxes of kinds and notes are
// one set, sealed together: the later side's (by updatedAt; the same time: mine) stands whole, with no notice. A span
// whose kind that box does not hold shows as busy or free until the person saves again.
function availBox(merged, m, t, conflicts) {
  const win = (Number(t.updatedAt) || 0) > (Number(m.updatedAt) || 0) ? t : m;
  if (has(win, 'box')) merged.box = win.box; else delete merged.box;
  if (has(win, 'by')) merged.by = win.by;
  return conflicts.filter(c => c.path[0] !== 'box' && c.path[0] !== 'updatedAt' && c.path[0] !== 'by');
}

export function merge3(kind, base, mine, theirs) {
  const take = v => { if (v === null || v === undefined) return null; if (!isObj(v)) throw new MergeError('shape', 'a body is an object, or null for deleted'); return plain(v, 0); };
  let b, m, t;
  try { b = take(base); m = take(mine); t = take(theirs); } catch (e) { if (e instanceof MergeError) throw e; throw new MergeError(e instanceof RangeError ? 'depth' : 'shape', String(e && e.message)); }
  if (m === null && t === null) return { merged: null, conflicts: [], gone: null };
  if (t === null) return b !== null && same(b, m) ? { merged: null, conflicts: [], gone: null } : { merged: m, conflicts: [], gone: 'theirs' };
  if (m === null) return b !== null && same(b, t) ? { merged: null, conflicts: [], gone: null } : { merged: null, conflicts: [], gone: 'mine' };
  const conflicts = [], ctx = { kind };
  try {
    const merged = kind === 'log' ? log(b || {}, m, t, conflicts, ctx) : object(b || {}, m, t, [], conflicts, ctx);
    if (kind === 'gear') return { merged, conflicts: condition(merged, b, m, t, holder(merged, m, t, conflicts)), gone: null };
    if (kind === 'project') return { merged, conflicts: projectStatus(merged, b, m, t, conflicts), gone: null };   // (B4a)
    if (kind === 'avail') return { merged, conflicts: availBox(merged, m, t, conflicts), gone: null };   // (B4b)
    return { merged, conflicts, gone: null };
  } catch (e) { if (e instanceof MergeError) throw e; throw new MergeError(e instanceof RangeError ? 'depth' : 'shape', String(e && e.message)); }
}
