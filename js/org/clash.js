// Vdex for Organisations: double-booking warnings for gear and crew (B3, idea 14). Worked out on the device from what it
// already holds (the team's bookings, equipment and crew it can open): no request, nothing stored, nothing new on the
// server. A booking whose dates overlap another that uses the same item is double-booked only when together they need
// more than the team owns (an item owned 3 times is double-booked when 4 are needed on one day); a crew card on two
// overlapping bookings is double-booked whoever put it there (a whole department added at once, a freelancer's card).
// On one and the same day, two bookings whose times are both given and do not meet do not clash. Cancelled bookings,
// and those at the Archived stage, do not count; a booking taken out to the archive is on no list already (§14.1).
// Equipment that is in repair or retired (its condition, js/org/upkeep.js) is said too, on a booking not yet over.
// Another booking is named only when this device may see it; otherwise it is "another booking".
import { h, sheet, fmtShort, todayISO } from '../util.js';
import { icon } from '../icons.js';

const DEAD = ['Cancelled', 'Archived'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const endOf = b => (typeof b.endDate === 'string' && DAY.test(b.endDate) && b.endDate > b.date ? b.endDate : b.date);
const mins = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
// Do two bookings meet? Their days overlap, unless both are on one same day with times that do not meet.
export function meet(a, b) {
  if (!(a.date <= endOf(b) && b.date <= endOf(a))) return false;
  if (a.date !== endOf(a) || b.date !== endOf(b) || a.date !== b.date) return true;
  const [s1, e1, s2, e2] = [mins(a.start), mins(a.end), mins(b.start), mins(b.end)];
  if ([s1, e1, s2, e2].some(v => v === null) || e1 <= s1 || e2 <= s2) return true;
  return s1 < e2 && s2 < e1;
}
// The time a booking takes on day d, in minutes [from, to): its times when it is that one day with times that make
// sense (as meet() reads them), otherwise all of it.
const span = (b, d) => { const s = mins(b.start), e = mins(b.end); return b.date === d && endOf(b) === d && s !== null && e !== null && e > s ? [s, e] : [-Infinity, Infinity]; };
// Does a booking count at all? A date, and not cancelled or archived.
export const counts = b => isObj(b) && typeof b.id === 'string' && typeof b.date === 'string' && DAY.test(b.date) && !DEAD.includes(b.status);
const ids = (b, k) => (Array.isArray(b[k]) ? b[k].filter(x => typeof x === 'string') : []);
const qtyOf = g => Math.max(1, Math.floor(Number(g && g.qty)) || 1);
const usedOf = (b, id) => Math.max(1, Math.floor(Number(isObj(b.gearQty) && b.gearQty[id])) || 1);
export const CONDITIONS = { repair: 'in repair', retired: 'retired' };

// find(booking, { bookings, gear, crew, seen, today }) → { gear: [{ id, name, need, have, with }], crew: [{ id, name, with }],
// cond: [{ id, name, condition }] }. `with`: the other bookings, each { id, title } (title '' where it may not be seen).
// seen(b): may this device show that booking by name (by default: one it holds with a title). Equipment this device
// cannot open (no Equipment page) is not judged; a crew card it cannot open still clashes, unnamed.
export function find(booking, { bookings = [], gear = [], crew = [], seen = null, today = todayISO() } = {}) {
  const out = { gear: [], crew: [], cond: [] };
  if (!counts({ ...booking, id: booking && typeof booking.id === 'string' ? booking.id : '' })) return out;
  const may = typeof seen === 'function' ? seen : b => typeof b.title === 'string' && b.title.trim() !== '';
  const others = bookings.filter(o => counts(o) && o.id !== booking.id && meet(o, booking));
  const name = o => ({ id: o.id, title: may(o) ? String(o.title || '').trim() : '' });
  const byId = new Map(gear.filter(isObj).map(g => [g.id, g])), people = new Map(crew.filter(isObj).map(c => [c.id, c]));
  for (const id of new Set(ids(booking, 'gear'))) {
    const g = byId.get(id); if (!g) continue;
    const on = others.filter(o => ids(o, 'gear').includes(id)), have = qtyOf(g);
    // the most needed at any one time of this booking: on a day on which another one starts, or its own first day, at
    // a time at which one starts (two others on that day that do not meet each other are never out at once)
    let need = 0, worst = [];
    for (const d of new Set([booking.date, ...on.map(o => o.date).filter(d => d > booking.date && d <= endOf(booking))])) {
      const that = on.filter(o => o.date <= d && d <= endOf(o)), [s0, e0] = span(booking, d);
      for (const t of new Set([s0, ...that.map(o => span(o, d)[0]).filter(t => t > s0 && t < e0)])) {
        const at = that.filter(o => { const [s, e] = span(o, d); return s <= t && t < e; }), n = usedOf(booking, id) + at.reduce((s, o) => s + usedOf(o, id), 0);
        if (n > need) { need = n; worst = at; }
      }
    }
    if (need > have) out.gear.push({ id, name: String(g.name || 'An item'), need, have, with: worst.map(name) });
    if (CONDITIONS[g.condition] && endOf(booking) >= today) out.cond.push({ id, name: String(g.name || 'An item'), condition: g.condition });
  }
  for (const id of new Set(ids(booking, 'crew'))) {
    const on = others.filter(o => ids(o, 'crew').includes(id)); if (!on.length) continue;
    const c = people.get(id);
    out.crew.push({ id, name: c ? String(c.name || 'Someone') : '', with: on.map(name) });
  }
  return out;
}
export const any = r => !!(r && (r.gear.length || r.crew.length || r.cond.length));

/* ----------------------------------------------- words and screens ----------------------------------------------- */
const when = o => (o.date ? fmtShort(o.date) + (endOf(o) > o.date ? ' – ' + fmtShort(endOf(o)) : '') : '');
const listOf = (all, r) => r.with.map(w => (w.title ? '“' + w.title + '”' : 'another booking') + ((b => (b && w.title ? ' (' + when(b) + ')' : ''))(all.get(w.id)))).join(', ');
// lines(result, bookings) → the warnings as sentences, gear first.
export function lines(r, bookings = []) {
  const all = new Map(bookings.filter(isObj).map(b => [b.id, b]));
  return [
    ...r.gear.map(g => `${g.name}: ${g.need} needed, ${g.have} owned. Also on ${listOf(all, g)}.`),
    ...r.crew.map(c => `${c.name || 'Someone on the crew'} is also on ${listOf(all, c)}.`),
    ...r.cond.map(g => `${g.name} is ${CONDITIONS[g.condition]}.`),
  ];
}
// The team's data as this device holds it, for find().
export const dataOf = db => ({ bookings: db.bookings || [], gear: db.gear || [], crew: db.crew || [] });

// box(booking, db, open) → the warning shown on a booking's page, or null. open(id): goes to another booking.
export function box(b, db, open = null) {
  const r = find(b, dataOf(db)); if (!any(r)) return null;
  const all = new Map(db.bookings.map(x => [x.id, x])), named = [...new Set([...r.gear, ...r.crew].flatMap(x => x.with).filter(w => w.title).map(w => w.id))];
  return h('div', { class: 'warn org-clash', role: 'note' },
    h('strong', null, icon('warn'), r.gear.length || r.crew.length ? ' Double-booked' : ' Equipment not ready'),
    h('ul', null, lines(r, db.bookings).map(t => h('li', null, t))),
    open && named.length ? h('div', { class: 'actions' }, named.slice(0, 3).map(id => h('button', { class: 'btn ghost small', type: 'button', onclick: () => open(id) }, 'Open “' + all.get(id).title + '”'))) : null);
}
// The booking editor's Save (js/pages/bookings.js, through the shell's 'booking-save'): what the booking would be once
// saved is looked at first. Nothing in the way: → false, and the form saves as it always has. Otherwise a sheet says
// what clashes, with Save anyway and Change it (the form again, with what was typed): → true.
// Only what the change brings is asked about: a clash the booking had before (`was`, as saved) is on its page already.
const keys = r => new Set([...r.gear.map(g => 'g' + g.id + ':' + g.with.map(w => w.id).sort()), ...r.crew.map(c => 'c' + c.id + ':' + c.with.map(w => w.id).sort()), ...r.cond.map(g => 'k' + g.id + g.condition)]);
export function beforeSave(v, db, save, back, was = null) {
  const r = find(v, dataOf(db)); if (!any(r)) return false;
  const old = was && was.id ? keys(find(was, dataOf(db))) : new Set();
  if ([...keys(r)].every(k => old.has(k))) return false;
  let done = false;
  const go = fn => () => { if (done) return; done = true; s.close(); fn(); };
  const s = sheet(r.gear.length || r.crew.length ? 'Double-booked' : 'Equipment not ready', h('div', { class: 'stack org-clash-sheet' },
    h('p', null, r.gear.length || r.crew.length ? 'These dates overlap other bookings that need the same equipment or people:' : 'This booking has equipment that cannot go out:'),
    h('ul', { class: 'warn' }, lines(r, db.bookings).map(t => h('li', null, t))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', 'data-clash': 'back', onclick: go(back) }, 'Change it'),
      h('button', { class: 'btn ghost', type: 'button', 'data-clash': 'save', onclick: go(save) }, 'Save anyway'))));
  return true;
}
