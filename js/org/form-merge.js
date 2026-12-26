// Vdex for Organisations: a booking saved from its form while the team changes it elsewhere (docs/organisations-design.md
// §8.6, §15.22). The form starts from the booking as it was when it opened, and writes every field, those it does not show
// too. In a team the booking may have moved on by then, and the engine, which merges against what the page shows, would
// take the older fields for this person's own edit. So the form's answer is first put on top of the booking as it is now.
import * as store from '../store.js';
import { merge3, MergeError } from './merge3.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// takeIn(was, form, v): `was`, the booking the form started from; `v`, its answer, changed here in place; `form`: {
// vals, what the form was filled with; opened, what it would have answered untouched (js/form.js onOpen); notes, the
// places where both changed the same thing (mine stands), added to here and kept by note() once the booking is saved }.
// → the booking as it is now, which `v` starts from from here on; null when there is nothing to merge with.
export function takeIn(was, form, v) {
  const now = was && was.id ? store.byId('bookings', was.id) : null; if (!now) return null;
  const mine = { ...v };
  // A field left as the form drew it is not this person's change, however the form writes it (an empty box for no value,
  // the crew in the order of the list): it is as the form was given it.
  if (form.opened) for (const k of Object.keys(mine)) if (has(form.opened, k) && same(mine[k], form.opened[k])) { if (has(form.vals, k) && form.vals[k] !== undefined) mine[k] = form.vals[k]; else delete mine[k]; }
  // An id this device cannot name (§8.8) had no box to untick: it stays.
  for (const k of ['crew', 'gear', 'kits']) {
    const kept = (Array.isArray(was[k]) ? was[k] : []).filter(id => !store.byId(k, id) && !(mine[k] || []).includes(id)); if (!kept.length) continue;
    mine[k] = [...(mine[k] || []), ...kept];
    if (k === 'gear') for (const id of kept) if (was.gearQty && was.gearQty[id]) mine.gearQty = { ...mine.gearQty, [id]: was.gearQty[id] };
  }
  let m; try { m = merge3('booking', was, mine, now); } catch (e) { if (!(e instanceof MergeError)) console.warn('org:', e); return null; }   // (saved as the form has it, never lost)
  const blank = Object.fromEntries(Object.keys(v).filter(k => !has(mine, k) && !has(m.merged, k)).map(k => [k, v[k]]));   // (what the form writes for a field nobody has filled in)
  for (const k of Object.keys(v)) delete v[k];
  Object.assign(v, blank, m.merged);
  form.opened = null; form.notes.push(...m.conflicts);
  return structuredClone(now);
}

// bookingForm(T, b, vals, notes): what the booking editor holds while its form is open (js/pages/bookings.js). `vals`: what
// it is filled with (the booking, or what was typed when it opens again after a question), `notes`: what met so far.
export function bookingForm(T, b, vals, notes) {
  const was = structuredClone(b), f = {
    was, vals: vals === b ? was : vals, opened: null, notes,
    open: v => { f.opened = structuredClone(v); },
    take: v => (f.was = takeIn(f.was, f, v) || f.was),
    saved: () => note(T, was.id, notes),
  };
  return f;
}

// note(T, id, notes): the places where someone else's change met this one, kept under "Changes that met" once this one
// is saved: the saved list or booking is on top of theirs, so the engine cannot tell any more.
export function note(T, id, notes) { if (notes.length) T._.sync.keepConflict('booking:' + id, notes).catch(e => console.warn('org:', e)); }
