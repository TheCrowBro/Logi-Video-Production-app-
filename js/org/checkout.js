// Vdex for Organisations: checking gear out to a person and back in (B3a, idea 1; docs/organisations-design.md §15.9).
// A gear item of the team's carries, beside what the Equipment page always kept:
//   out     who has it now: { id, to, at, due, bk, by } (the member it is with, since when, the day it is due back, the
//           booking it went out for, who checked it out), or null / absent when it is in;
//   outLog  its history, newest last: { id, a: 'out' | 'in', to, due, bk, at, by, d, hn, sig }, each signed by the
//           device that wrote it (`d`, of the member `by`, at its log head `hn`: purpose `gout`), at most HISTORY kept;
//   label   the opaque code its printed label carries (labels.js), never anything else about it.
// Each check-out and check-in is a new version of the item's record, signed and sealed as every record is (§8.3), and
// its history entry is signed once more by itself, so whoever writes the item next cannot change who did what, or when,
// without it showing: every device checks each entry (T.gearCheck) against its own verified log. Pages and the other
// gear tracks read these fields defensively: absent means not checked out. Loaded only in a team, only when used.
import * as store from '../store.js';

export const HISTORY = 50;                       // history entries kept on an item (the oldest go first)
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // a label's code: Crockford's letters, none that reads as another
export const CODE_LEN = 8;
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const rid = () => { const b = crypto.getRandomValues(new Uint8Array(12)); return [...b].map(n => n.toString(36).padStart(2, '0')).join('').slice(0, 16); };

// Who has it now, read defensively: null when it is in (or what is there is not a check-out).
export function stateOf(g) {
  const o = g && isObj(g.out) ? g.out : null;
  return o && typeof o.to === 'string' && o.to ? { id: String(o.id || ''), to: o.to, at: Number(o.at) || 0, due: typeof o.due === 'string' ? o.due : '', bk: typeof o.bk === 'string' ? o.bk : '', by: typeof o.by === 'string' ? o.by : '' } : null;
}
export const historyOf = g => (g && Array.isArray(g.outLog) ? g.outLog.filter(isObj).slice().sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0)) : []);
export const overdue = (g, day = today()) => { const s = stateOf(g); return !!s && !!s.due && s.due < day; };
// The items out now, overdue first, then by the day due, then by name.
export function outList(gear, day = today()) {
  return gear.filter(g => stateOf(g)).map(g => ({ g, s: stateOf(g), late: overdue(g, day) }))
    .sort((a, b) => (b.late - a.late) || String(a.s.due || '9999').localeCompare(String(b.s.due || '9999')) || String(a.g.name || '').localeCompare(String(b.g.name || '')));
}

// May this device check gear out and in? Members and admins who hold Equipment, while the team may be written.
export const mayWrite = T => !!T && T.can('gear') && (T.me.role === 'admin' || T.me.role === 'member');
// Who an item may go to: the team's admins and members; a freelancer only for a booking they are crewed on (their crew
// card on it, B2), which is then named; never a guest (a guest only looks). → [{ mid, name, role, bk? }]
export function holders(T, { bookings = [] } = {}) {
  const out = [];
  for (const m of T.members()) {
    if (m.state !== 'member') continue;
    const name = m.name || m.email || 'A member';
    if (m.role === 'admin' || m.role === 'member') out.push({ mid: m.mid, name, role: m.role });
    else if (m.role === 'freelancer' && m.crew) for (const b of bookings) if (Array.isArray(b.crew) && b.crew.includes(m.crew)) out.push({ mid: m.mid, name, role: 'freelancer', bk: b.id, title: b.title || '' });
  }
  return out;
}
// The bookings an item (or every one of several) is on, from today on: what a check-out may be for.
export function bookingsFor(ids, bookings, day = today()) {
  return bookings.filter(b => b.status !== 'Cancelled' && String(b.endDate || b.date || '') >= day && Array.isArray(b.gear) && ids.every(id => b.gear.includes(id)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// Writes one signed entry on each item, in one change of the team's database: each item is its own record, so its own
// signed write (§8.8). `make(g)` → the entry's own fields, or null to leave that item as it is. → the ids written.
async function write(T, ids, make) {
  const at = Date.now(), signed = new Map();
  for (const id of ids) {
    const g = store.byId('gear', id); if (!g) continue;
    const e = make(g); if (!e) continue;
    signed.set(id, await T.gearSign(id, { id: rid(), at, ...e }));
  }
  if (!signed.size) return [];
  store.update(d => {
    for (const [id, e] of signed) {
      const g = d.gear.find(x => x.id === id); if (!g) { signed.delete(id); continue; }
      g.outLog = [...historyOf(g), e].slice(-HISTORY);
      g.out = e.a === 'out' ? { id: e.id, to: e.to, at: e.at, due: e.due || '', bk: e.bk || '', by: e.by } : null;
      g.updatedAt = Date.now();
    }
  });
  return [...signed.keys()];
}
// Out to `to` (a member's id), due back on `due` ('' for no day), for the booking `bk` ('' for none). An item out with
// someone else is checked out again to the new holder: its history says so.
export function checkOut(T, ids, { to, due = '', bk = '' }) {
  if (!mayWrite(T) || !to) return Promise.resolve([]);
  return write(T, ids, g => { const s = stateOf(g); return s && s.to === to && s.due === due && s.bk === bk ? null : { a: 'out', to, due: due || '', bk: bk || '' }; });
}
export function checkIn(T, ids) {
  if (!mayWrite(T)) return Promise.resolve([]);
  return write(T, ids, g => (stateOf(g) ? { a: 'in', to: stateOf(g).to, due: '', bk: '' } : null));
}
// Each entry of an item's history, with whether its signature checks on this device. A current check-out that is not
// an entry that checks is `ok: false` too: someone wrote it without signing it.
export async function checked(T, g) {
  const list = await Promise.all(historyOf(g).map(async e => ({ e, ok: await T.gearCheck(g.id, e) })));
  const s = stateOf(g), cur = s ? list.find(x => x.e.id === s.id && x.e.a === 'out') : null;
  return { list, current: s ? !!(cur && cur.ok && cur.e.to === s.to && (cur.e.due || '') === s.due) : true };
}

/* ------------------------------------------------ label codes ------------------------------------------------ */
export function newCode() { const b = crypto.getRandomValues(new Uint8Array(CODE_LEN)); return [...b].map(n => ALPHABET[n & 31]).join(''); }
// What a person types or a scan reads, as a code: letters that look alike read as the alphabet's own, case and
// spaces and dashes do not count, and the code's own prefix (labels.js) is taken off.
export function readCode(text) {
  const t = String(text || '').trim().toUpperCase().replace(/^VXG:/, '').replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  return new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`).test(t) ? t : '';
}
export const showCode = c => (c ? c.slice(0, 4) + '-' + c.slice(4) : '');
export const labelOf = g => (g && typeof g.label === 'string' && readCode(g.label)) || '';
// Gives each item that has none a code of its own (one change; each item its own write). → the items, with codes.
export function ensureLabels(ids) {
  const need = ids.filter(id => { const g = store.byId('gear', id); return g && !labelOf(g); });
  if (need.length) store.update(d => { for (const id of need) { const g = d.gear.find(x => x.id === id); if (g && !labelOf(g)) { g.label = newCode(); g.updatedAt = Date.now(); } } });
  return ids.map(id => store.byId('gear', id)).filter(Boolean);
}
// The items whose label is this code, in the team this device shows.
export const findByCode = (code, gear = store.db.gear) => { const c = readCode(code); return c ? gear.filter(g => labelOf(g) === c) : []; };
