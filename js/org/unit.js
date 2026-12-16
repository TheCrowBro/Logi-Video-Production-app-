// Vdex for Organisations: a booking's shoot days, each with a chat room of its own, the "unit" (B5b, idea 12;
// docs/organisations-design.md §15.19). What a day is, and which day's room is which; the screens are unit-ui.js's.
//
// A booking has shoot days when it runs over more than one day, or is in a project (§15.14): its date to its end date
// (edit days are post-production, not shoot days), at most UNIT.rooms of them. Each day has a stable id (`d1`, `d2`…),
// never its date, so a day that moves keeps its room. The booking keeps the list (`unitDays`: [{ id, date, gone?,
// crew? }], a field an older Vdex lets through and keeps); while it has none, a day's id is its place (Day 2 is `d2`),
// so two devices that write it for the first time write the same. When the booking's dates change (its editor's Save,
// through the shell's 'booking-save' hook: onSave) the list is lined up again (align): a day whose date is still
// there keeps its id; the days that are left take the new dates in order; a booking moved whole (as many days, each by
// the same number of days) keeps each day by its place (moved by a week, Day 1 is still d1); a new date gets a new id,
// worked out from the date (idOfDate: two devices offline that each add a day never give two dates one id); a day left over is deleted (`gone`: its room is kept, read-only, until the
// booking is archived, §14). A device that reads a booking whose list no longer matches its dates (an older Vdex
// changed them) lines it up the same way, so every device names the same rooms.
//
// Who is on a day: `crew` (crew card ids), where the day names them; else everyone on the booking's crew.
import { UNIT, DAY_ID, roomOfDay } from './proto.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const num = id => Number(String(id).slice(1)) || 0;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

// The booking's shoot dates, in order: its date to its end date, at most UNIT.rooms.
export function datesOf(b) {
  if (!b || !ISO.test(b.date || '')) return [];
  const end = ISO.test(b.endDate || '') && b.endDate > b.date ? b.endDate : b.date, out = [];
  for (let d = parse(b.date); out.length < UNIT.rooms; d.setDate(d.getDate() + 1)) { const s = ymd(d); out.push(s); if (s >= end) break; }
  return out;
}
// Does a booking have shoot days with rooms of their own? (More than one day, or in a project; or a list kept already.)
export const hasDays = b => !!b && ISO.test(b.date || '') && ((ISO.test(b.endDate || '') && b.endDate > b.date) || (typeof b.projectId === 'string' && b.projectId !== '') || Array.isArray(b.unitDays) && b.unitDays.length > 0);
// The list as the booking keeps it, each entry checked (an entry that is not one is left out); null when it keeps none.
const kept = b => (Array.isArray(b.unitDays) ? b.unitDays.filter(d => isObj(d) && DAY_ID.test(d.id) && ISO.test(d.date || '') && num(d.id) <= UNIT.idMax) : null);
// A new day's id, from its date (d100 to d999: never one of the places' d1 to d60), so two devices that each add a day
// while offline give the same date the same id and two dates two ids; an id already in the list is passed over.
export function idOfDate(date, taken = new Set()) {
  const [y, m, d] = String(date).split('-').map(Number), n = Math.round(Date.UTC(y, m - 1, d) / 864e5);
  if (!Number.isFinite(n)) return '';
  for (let i = 0; i < UNIT.idMax - 99; i++) { const id = 'd' + (100 + ((((n + i) % 900) + 900) % 900)); if (!taken.has(id)) return id; }
  return '';
}
const implicit = dates => dates.map((date, i) => ({ id: 'd' + (i + 1), date }));
const carry = (d, date) => ({ id: d.id, date, ...(Array.isArray(d.crew) ? { crew: d.crew.slice(0, UNIT.crew) } : {}) });

// align(list, dates) → the list for these dates: the days in date order, then the deleted ones.
export function align(list, dates) {
  const old = (list || []).filter(d => isObj(d) && DAY_ID.test(d.id)), seen = new Set(), live = [], dead = [];
  for (const d of old) { if (seen.has(d.id)) continue; seen.add(d.id); (d.gone ? dead : live).push(d); }
  // The whole booking moved (as many days, each by the same number of days): each day follows by its place.
  const at = live.slice().sort((x, y) => String(x.date).localeCompare(String(y.date))), gap = (x, y) => Math.round((parse(y) - parse(x)) / 864e5);
  if (at.length && at.length === dates.length && at.every(d => ISO.test(d.date || '')) && gap(at[0].date, dates[0]) !== 0 && at.every((d, i) => gap(d.date, dates[i]) === gap(at[0].date, dates[0]))) return [...at.map((d, i) => carry(d, dates[i])), ...dead.map(d => ({ ...carry(d, ISO.test(d.date || '') ? d.date : ''), gone: 1 }))].slice(0, UNIT.rooms);
  const used = new Set(), out = dates.map(date => ({ date, id: '' }));
  const byDate = (pool, o) => pool.find(d => d.date === o.date && !used.has(d.id));
  for (const o of out) { const d = byDate(live, o); if (d) { used.add(d.id); Object.assign(o, carry(d, o.date)); } }
  for (const o of out) if (!o.id) { const d = byDate(dead, o); if (d) { used.add(d.id); Object.assign(o, carry(d, o.date)); } }   // (a deleted day whose date is back: its room again)
  const left = live.filter(d => !used.has(d.id));
  const taken = new Set([...old.map(d => d.id), ...out.map(o => o.id).filter(Boolean)]);
  for (const o of out) if (!o.id) { const d = left.shift(); if (d) { used.add(d.id); Object.assign(o, carry(d, o.date)); } else { const id = idOfDate(o.date, taken); if (id) { o.id = id; taken.add(id); } } }
  const gone = [...left.filter(d => !used.has(d.id)), ...dead.filter(d => !used.has(d.id))].map(d => ({ ...carry(d, ISO.test(d.date || '') ? d.date : ''), gone: 1 }));
  const days = out.filter(o => o.id);
  return [...days, ...gone.slice(0, Math.max(0, UNIT.rooms - days.length))];
}
// days(b) → [{ id, date, n, gone, crew }] for a booking: n is the day's place among the days that are there (1, 2…),
// 0 for a deleted one. [] for a booking with no shoot days.
export function days(b) {
  if (!hasDays(b)) return [];
  const dates = datesOf(b), list = align(kept(b) || implicit(dates), dates);
  let n = 0; return list.map(d => ({ id: d.id, date: d.date, n: d.gone ? 0 : ++n, gone: !!d.gone, crew: Array.isArray(d.crew) ? d.crew : null }));
}
// The room of a day of a booking whose room is `room` ('' while the booking's room cannot be named yet).
export const roomOf = (room, day) => (room && day ? roomOfDay(room, typeof day === 'object' ? day.id : day) : '');
// Who is on a day: its own crew where it names one (only people on the booking), else the booking's crew.
export const crewOf = (b, day) => { const all = Array.isArray(b && b.crew) ? b.crew : []; return day && Array.isArray(day.crew) ? day.crew.filter(id => all.includes(id)) : all.slice(); };
// The booking editor's Save (the shell's 'booking-save' hook, before it asks anything): `v`, the booking as it will be
// saved, gets its days' list lined up from `was`, the booking as it is saved now (none for a new one).
export function onSave(v, was) {
  if (!v || typeof v !== 'object') return;
  const end = ISO.test(v.endDate || '') && v.endDate > v.date ? v.endDate : '', next = { ...v, endDate: end };
  const before = was ? kept(was) || (hasDays(was) ? implicit(datesOf(was)) : []) : [];
  if (!hasDays(next) && !before.length) { delete v.unitDays; return; }
  const list = align(before.length ? before : implicit(datesOf(next)), datesOf(next));
  if (list.length) v.unitDays = list; else delete v.unitDays;
}
// "Day 2, Tue 12 Jan" (a deleted day: "A deleted day, Tue 12 Jan").
export function label(day, { long = false } = {}) {
  const d = ISO.test(day.date || '') ? parse(day.date) : null, when = d ? d.toLocaleDateString(undefined, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  return (day.gone ? 'A deleted day' : 'Day ' + day.n) + (when ? ', ' + when : '');
}
