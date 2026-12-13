// Vdex for Organisations: the team's shared templates (B4a, idea 13; docs/organisations-design.md §15.14). The admin and
// members with Bookings make one from a booking: the whole booking, or only its call sheet, its gear list, its shot list
// or its schedule. Everyone in the team who holds Bookings sees them on the Team page, with who made each and when, and
// starts from one: New booking from a template, or Use a template on a booking (its call sheet, gear, shots, schedule).
//
// A template is a record of the team (`ttpl:<id>`, under the Bookings key, sealed like a booking). What it carries of
// money (a quote, a budget, hired people's rates) is split into its money part (`tmoney:<id>`, under the Money key), as a
// booking's is: a device without Money never holds it, so a template never carries a rate or a price to one, and money is
// put in only when its maker holds Money and ticks it. People's names and contact details stay out unless its maker
// ticks them in: by default the crew become their roles, and the client's contacts are left out. Renamed or deleted by
// its maker or an admin. Fetched by import() when used.
import { h, toast, uid, parseISO, ymd, todayISO } from '../util.js';
import * as store from '../store.js';
import { TEMPLATE_KINDS } from './proto.js';
import { flow, act, said, out, refusedOut } from './members.js';
import { css } from './where.js';
import { daysOf } from './projects.js';

export const WHAT = { booking: 'Whole booking', callsheet: 'Call sheet', gear: 'Gear list', shots: 'Shot list', schedule: 'Schedule' };
const outside = T => !!T && !!T.me && (T.me.role === 'freelancer' || T.me.role === 'guest');
export const mayRead = T => !!T && T.can('bookings');
// Making one, or using one (which writes a booking): the admin and members with Bookings, while the team takes changes,
// once every device reads templates (t.plansReady: an older Vdex refuses the kind).
export const mayUse = T => mayRead(T) && !outside(T) && T.can('edit') && !out(T) && T.plansReady !== false;
// Renaming or deleting one: its maker, or an admin.
export const mayChange = (T, t) => mayUse(T) && !!t && (T.can('admin') || t.by === T.me.mid);
const NOT_READY = 'Templates can be made once every device in the team runs this version of Vdex. Ask everyone to update.';
const gate = T => { if (refusedOut(T)) return false; if (!mayUse(T)) { if (T.plansReady === false) toast(NOT_READY); else T.gate(); return false; } return T.gate(); };

const dbOf = T => (T && T.db) || store.db;
const titleOf = b => b.title || b.client || 'A booking';
export const list = T => (dbOf(T).teamTemplates || []).filter(t => t && typeof t.id === 'string' && TEMPLATE_KINDS.includes(t.what)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
export const byId = (T, id) => list(T).find(t => t.id === id) || null;
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const nameOfCrew = (T, id) => (dbOf(T).crew || []).find(c => c && c.id === id) || null;

// The call sheet as a template keeps it: no dates (its lines' days, when it was sent or edited), the rest as it is.
function sheetPart(cs, only = null) {
  if (!cs || typeof cs !== 'object') return null;
  const s = { ...clone(cs) }; delete s.sentAt; delete s.editedAt;
  if (Array.isArray(s.schedule)) s.schedule = s.schedule.filter(r => r && typeof r === 'object').map(r => { const { date, ...rest } = r; return { ...rest, id: typeof r.id === 'string' ? r.id : uid() }; });
  if (only) return Object.fromEntries(only.filter(k => s[k] !== undefined).map(k => [k, s[k]]));
  return s;
}
// make(T, booking, what, { name, people, money }) → the template's body. `people`: crew by name and the client's
// contacts; else the crew become their roles (a row each, to fill) and the contacts stay out. `money`: the quote, the
// budget and hired people's rates, only where this device holds Money (the record's split puts them in tmoney:).
export function make(T, b, what, { name = '', people = false, money = false } = {}) {
  if (!TEMPLATE_KINDS.includes(what)) throw said('Choose what the template is made of.');
  const withMoney = !!money && T.can('money');
  const t = { id: 't' + uid(), name: String(name || titleOf(b)).trim().slice(0, 80), what, by: T.me.mid, at: Date.now(), from: titleOf(b).slice(0, 200), people: !!people, updatedAt: Date.now() };
  if (!t.name) throw said('Type a name for the template.');
  if (what === 'booking') {
    for (const k of ['title', 'client', 'type', 'status', 'start', 'end', 'breakMinutes', 'breakNote', 'notes', 'address', 'venueId']) if (b[k] !== undefined && b[k] !== '' && b[k] !== null) t[k] = clone(b[k]);
    t.days = Math.max(1, daysOf(b).length);
    if (Array.isArray(b.deliverables)) t.deliverables = b.deliverables.map(d => ({ id: uid(), name: d.name || '', duration: d.duration || '' }));
    const hires = (Array.isArray(b.hires) ? b.hires : []).map(r => ({ id: r.id || uid(), role: r.role || '', ...(people ? { name: r.name || '', phone: r.phone || '', email: r.email || '', notes: r.notes || '' } : { name: '' }), ...(withMoney ? Object.fromEntries(['rate', 'rateUnit', 'days'].filter(k => r[k] !== undefined).map(k => [k, r[k]])) : {}) }));
    if (people) { if (Array.isArray(b.crew)) t.crew = [...b.crew]; if (Array.isArray(b.stakeholders)) t.stakeholders = clone(b.stakeholders); }
    else for (const id of Array.isArray(b.crew) ? b.crew : []) { const c = nameOfCrew(T, id); hires.push({ id: uid(), role: (c && c.role) || 'Crew', name: '' }); }
    if (hires.length) t.hires = hires;
    if (withMoney) {
      // Each line without its rate-card mark (the client's card: a template is used for others). Made without names, a
      // crew member's or hired person's line names their role instead, without the source (`crew:`, `person:`) and the
      // suggested quantity that tied it to them (js/money.js).
      const roleOf = src => (src.startsWith('crew:') ? (nameOfCrew(T, src.slice(5)) || {}).role : ((Array.isArray(b.hires) ? b.hires : []).find(r => r && r.id === src.slice(7)) || {}).role) || 'Crew';
      const line = (l, quote) => {
        const { rc, ...rest } = clone(l), src = String(l.src || '');
        if (people || !/^(crew|person):/.test(src)) return rest;
        const { src: _s, sq: _q, ...bare } = rest; return { ...bare, desc: (quote ? 'Crew: ' : '') + roleOf(src) };
      };
      if (b.quote && Array.isArray(b.quote.lines)) t.quote = { lines: b.quote.lines.map(l => line(l, true)), ...Object.fromEntries(['taxRate', 'taxLabel', 'notes', 'calc'].filter(k => b.quote[k] !== undefined).map(k => [k, b.quote[k]])) };
      if (b.budget && Array.isArray(b.budget.lines)) t.budget = { lines: b.budget.lines.map(l => { const { actual, ...rest } = l; return line(rest, false); }) };
    }
  }
  if (what === 'booking' || what === 'gear') { if (Array.isArray(b.gear)) t.gear = [...b.gear]; if (b.gearQty && typeof b.gearQty === 'object') t.gearQty = clone(b.gearQty); if (Array.isArray(b.kits)) t.kits = [...b.kits]; }
  if (what === 'booking' || what === 'shots') { if (Array.isArray(b.shots)) t.shots = b.shots.filter(s => s && typeof s === 'object').map(s => ({ id: uid(), text: s.text || '', done: false })); }
  if (what === 'booking' || what === 'callsheet') { const cs = sheetPart(b.callSheet); if (cs) { if (!people) { delete cs.emergency; } t.callSheet = cs; } }
  if (what === 'schedule') { const cs = sheetPart(b.callSheet, ['schedule', 'generalCall', 'lunch', 'wrap']); if (cs) t.callSheet = cs; }
  return t;
}
// Save a template made with make(): into the team's list, sealed and sent as any record.
export function add(T, t) {
  if (!gate(T)) return '';
  if (store.update(d => { (d.teamTemplates || (d.teamTemplates = [])).push(t); }) === false) throw said('The team cannot be changed now: it is read-only on this device.');
  return t.id;
}
export function rename(T, id, name) {
  const t = byId(T, id), v = String(name || '').trim().slice(0, 80);
  if (!t || !mayChange(T, t)) throw said('Only whoever made this template, or an admin, can rename it.');
  if (!v) throw said('Type a name for the template.');
  if (!gate(T)) return false;
  store.update(d => { const x = (d.teamTemplates || []).find(r => r.id === id); if (x) { x.name = v; x.updatedAt = Date.now(); } });
  return true;
}
export function drop(T, id) {
  const t = byId(T, id);
  if (!t || !mayChange(T, t)) throw said('Only whoever made this template, or an admin, can delete it.');
  if (!gate(T)) return false;
  store.update(d => { d.teamTemplates = (d.teamTemplates || []).filter(r => r.id !== id); });
  return true;
}

// What a template gives a new booking on `date`: its fields, the end date from its days, fresh ids for its rows. Its
// money only where this device holds it (the template as assembled has none otherwise).
export function bookingFrom(T, t, date = todayISO()) {
  const v = { date, title: t.title || t.name || '' };
  for (const k of ['client', 'type', 'status', 'start', 'end', 'breakMinutes', 'breakNote', 'notes', 'address', 'venueId']) if (t[k] !== undefined) v[k] = clone(t[k]);
  if (Number(t.days) > 1) { const d = parseISO(date); d.setDate(d.getDate() + Math.min(366, Number(t.days)) - 1); v.endDate = ymd(d); }
  return { ...v, ...parts(T, t, {}) };
}
// The parts of a template put onto a booking `b` (a copy): gear added to its list, shots added, the call sheet's or the
// schedule's fields taken, crew and roles added, deliverables added once each by name, money where held.
export function parts(T, t, b) {
  const o = {};
  if (Array.isArray(t.gear)) { o.gear = [...new Set([...(b.gear || []), ...t.gear])]; o.gearQty = { ...(b.gearQty || {}) }; for (const [id, q] of Object.entries(t.gearQty || {})) o.gearQty[id] = Math.max(Number(o.gearQty[id]) || 0, Number(q) || 0); }
  if (Array.isArray(t.kits)) o.kits = [...new Set([...(b.kits || []), ...t.kits])];
  if (Array.isArray(t.shots)) o.shots = [...(b.shots || []), ...t.shots.map(s => ({ id: uid(), text: s.text || '', done: false }))];
  if (t.callSheet) {
    const cs = clone(t.callSheet); if (Array.isArray(cs.schedule)) cs.schedule = cs.schedule.map(r => ({ ...r, id: uid() }));
    o.callSheet = { ...(b.callSheet || {}), ...cs, editedAt: Date.now() }; delete o.callSheet.sentAt;
  }
  if (Array.isArray(t.crew)) o.crew = [...new Set([...(b.crew || []), ...t.crew])];
  if (Array.isArray(t.stakeholders) && t.stakeholders.length) o.stakeholders = [...(b.stakeholders || []), ...clone(t.stakeholders)];
  if (Array.isArray(t.hires) && t.hires.length) o.hires = [...(b.hires || []), ...t.hires.map(r => ({ ...clone(r), id: uid() }))];
  if (Array.isArray(t.deliverables) && t.deliverables.length) { const have = new Set((b.deliverables || []).map(x => String(x.name || '').toLowerCase())); o.deliverables = [...(b.deliverables || []), ...t.deliverables.filter(x => !have.has(String(x.name || '').toLowerCase())).map(x => ({ id: uid(), name: x.name, duration: x.duration || '', status: 'Planned' }))]; }
  if (T.can('money')) {
    if (t.quote && !b.quote) o.quote = { ...clone(t.quote), status: 'Draft' };
    if (t.budget && !b.budget) o.budget = { ...clone(t.budget), updatedAt: Date.now() };
  }
  return o;
}
// Use a template on a booking of the team: one edit of the booking.
export function apply(T, id, bookingId) {
  const t = byId(T, id); if (!t) throw said('That template is not there any more.');
  if (!gate(T)) return false;
  let found = false;
  const r = store.update(d => { const b = d.bookings.find(x => x.id === bookingId); if (!b) return; found = true; Object.assign(b, parts(T, t, b), { updatedAt: Date.now() }); });
  if (r === false) throw said('The team cannot be changed now: it is read-only on this device.');
  if (!found) throw said('That booking is not there any more.');
  return true;
}
const summary = t => [WHAT[t.what], t.people ? 'with names' : '', t.quote || t.budget ? 'with money' : ''].filter(Boolean).join(' · ');
const whoWhen = (T, t) => { const m = t.by && T.member ? T.member(t.by) : null; return `Made by ${(m && (m.name || m.email)) || 'a member'}${Number(t.at) ? ' on ' + new Date(Number(t.at)).toLocaleDateString() : ''}`; };

/* ------------------------------------------------------ sheets ------------------------------------------------------ */
// Make a template from a booking: its name, what it is made of, names and contacts (off), money (off; only with Money).
export function makeSheet(T, b) {
  if (!gate(T)) return null;
  css('projects');
  const F = flow('Make a template', { keeps: true });
  const name = h('input', { id: 'org-tpl-name', type: 'text', maxLength: 80, value: titleOf(b), autocomplete: 'off' });
  const what = h('select', { id: 'org-tpl-what' }, TEMPLATE_KINDS.map(k => h('option', { value: k }, WHAT[k])));
  const people = h('input', { type: 'checkbox', id: 'org-tpl-people' }), money = T.can('money') ? h('input', { type: 'checkbox', id: 'org-tpl-money' }) : null;
  F.step('Make a template',
    h('p', { class: 'muted small' }, `From “${titleOf(b)}”. Everyone in the team who can see bookings can start from it. Dates are left out.`),
    h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-name' }, 'Name'), name),
    h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-what' }, 'Made of'), what),
    h('label', { class: 'check', for: 'org-tpl-people' }, people, h('span', null, 'Include people’s names and contact details (otherwise the crew become their roles, to fill in)')),
    money ? h('label', { class: 'check', for: 'org-tpl-money' }, money, h('span', null, 'Include the quote, budget and rates (only people with the Money page ever see them)')) : null,
    h('div', { class: 'actions' },
      act(F, 'Make it', async () => { const id = add(T, make(T, b, what.value, { name: name.value, people: people.checked, money: !!money && money.checked })); if (id) { toast('The template is made. It is on the Team page, under Templates.'); F.close(); } }, 'btn primary', { team: T }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}
// Use a template on a booking: those that put something onto one (all of them; a whole booking adds what it has).
export function useSheet(T, b) {
  if (!gate(T)) return null;
  const F = flow('Use a template', { keeps: true }), all = list(T);
  if (!all.length) { F.step('Use a template', h('p', null, 'The team has no templates yet. Make one from a booking: Make a template….'), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close'))); return F; }
  const s = h('select', { id: 'org-tpl-use' }, all.map(t => h('option', { value: t.id }, `${t.name} (${WHAT[t.what]})`)));
  F.step('Use a template', h('p', { class: 'muted small' }, `On “${titleOf(b)}”: its gear, shots and crew are added; a call sheet or schedule replaces those parts of this one.`),
    h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-use' }, 'Template'), s),
    h('div', { class: 'actions' }, act(F, 'Use it', async () => { if (apply(T, s.value, b.id)) { toast('The template is used on this booking.'); F.close(); } }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}
// New booking from a template: the booking editor, filled in, on the day chosen.
export async function newBooking(T, id, date = todayISO()) {
  const t = byId(T, id); if (!t || !gate(T)) return false;
  const go = window.logiGo ? window.logiGo('bookings') : null; await Promise.resolve(go);
  const m = await import('../pages/bookings.js');
  m.newBookingFrom(bookingFrom(T, t, date));
  return true;
}
function newSheet(T, t) {
  const F = flow('New booking from a template', { keeps: true });
  const day = h('input', { id: 'org-tpl-date', type: 'date', value: todayISO() });
  F.step('New booking from a template', h('p', null, `From “${t.name}”.`), h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-date' }, 'Start date'), day),
    h('div', { class: 'actions' }, act(F, 'Next', async () => { if (!/^\d{4}-\d{2}-\d{2}$/.test(day.value)) throw said('Choose a start date.'); F.close(); await newBooking(T, t.id, day.value); }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
}
// New booking from a team template, from the Bookings page's More (in a team): which template, and the start date.
export function pickNew(T, date = todayISO()) {
  if (!gate(T)) return null;
  const F = flow('New booking from a template', { keeps: true }), all = list(T).filter(t => t.what === 'booking');
  if (!all.length) { F.step('New booking from a template', h('p', null, 'The team has no booking templates yet. Make one from a booking’s page: Make a template….'), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close'))); return F; }
  const s = h('select', { id: 'org-tpl-pick' }, all.map(t => h('option', { value: t.id }, t.name))), day = h('input', { id: 'org-tpl-date', type: 'date', value: date });
  F.step('New booking from a template', h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-pick' }, 'Template'), s), h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-date' }, 'Start date'), day),
    h('div', { class: 'actions' }, act(F, 'Next', async () => { if (!/^\d{4}-\d{2}-\d{2}$/.test(day.value)) throw said('Choose a start date.'); F.close(); await newBooking(T, s.value, day.value); }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}
// Pick a booking, for Make a template from the Team page.
function pickSheet(T) {
  const F = flow('Make a template', { keeps: true }), bs = (dbOf(T).bookings || []).filter(b => b && b.id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (!bs.length) { F.step('Make a template', h('p', null, 'Make a booking first: a template is made from one.'), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close'))); return; }
  const s = h('select', { id: 'org-tpl-from' }, bs.map(b => h('option', { value: b.id }, `${titleOf(b)} (${b.date || ''})`)));
  F.step('Make a template', h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-from' }, 'From the booking'), s),
    h('div', { class: 'actions' }, act(F, 'Next', async () => { const b = bs.find(x => x.id === s.value); F.close(); makeSheet(T, b); }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
}
function renameSheet(T, t) {
  const F = flow('Rename the template', { keeps: true }), box = h('input', { id: 'org-tpl-rename', type: 'text', maxLength: 80, value: t.name, autocomplete: 'off' });
  F.step('Rename the template', h('div', { class: 'field wide' }, h('label', { for: 'org-tpl-rename' }, 'Name'), box),
    h('div', { class: 'actions' }, act(F, 'Save', async () => { if (rename(T, t.id, box.value)) { toast('The template is renamed.'); F.close(); } }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
}

/* ------------------------------------------------------ the card ------------------------------------------------------ */
// card(el, T) → cleanup: the Team page's Templates card, for a device holding Bookings.
export function card(el, T) {
  css('projects');
  const draw = () => {
    if (!mayRead(T)) { el.replaceChildren(); return; }
    const all = list(T), use = mayUse(T);
    el.replaceChildren(h('section', { class: 'card org-card org-templates', 'aria-labelledby': 'org-templates-h' },
      h('h2', { id: 'org-templates-h' }, 'Templates'),
      h('p', { class: 'muted small' }, 'The team’s own templates, made from a booking: start a new booking from one, or use one on a booking’s call sheet, gear, shots or schedule.'),
      T.plansReady === false ? h('p', { class: 'muted small', role: 'note' }, NOT_READY) : null,
      all.length ? h('ul', { class: 'org-proj-list' }, all.map(t => h('li', { 'data-tpl': t.id, class: 'org-tpl-row' },
        h('div', null, h('strong', { class: 'org-proj-name' }, t.name), h('span', { class: 'muted small' }, ' ' + summary(t))),
        h('div', { class: 'muted small' }, whoWhen(T, t) + (t.from ? ` · from “${t.from}”` : '')),
        use ? h('div', { class: 'actions' },
          t.what === 'booking' ? h('button', { class: 'btn ghost small', type: 'button', 'data-tpl-new': t.id, onclick: () => newSheet(T, t) }, 'New booking from it') : null,
          mayChange(T, t) ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Rename ${t.name}`, onclick: () => renameSheet(T, t) }, 'Rename') : null,
          mayChange(T, t) ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Delete ${t.name}`, 'data-tpl-del': t.id, onclick: () => { if (!confirm(`Delete the template “${t.name}”? Bookings made from it are not touched.`)) return; try { if (drop(T, t.id)) toast('The template is deleted.'); } catch (e) { toast(e.message); } } }, 'Delete') : null) : null))) : h('p', { class: 'muted' }, 'No templates yet.'),
      use ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-tpl-make': '', onclick: () => pickSheet(T) }, 'Make a template…')) : null));
  };
  draw();
  const offs = [T.on('change', () => { if (el.isConnected) draw(); }), T.on('sync', () => { if (el.isConnected) draw(); })];
  return () => offs.forEach(o => { try { o(); } catch { /* gone */ } });
}
// The booking's page (the shell's 'booking' hook): Use a template…, Make a template….
export function bookingButtons(T, b) {
  if (!mayUse(T) || !b || !b.id) return null;
  return h('span', { class: 'org-tpl-btns' },
    list(T).length ? h('button', { class: 'btn ghost small', type: 'button', 'data-tpl-use': '', onclick: () => useSheet(T, b) }, 'Use a template…') : null,
    h('button', { class: 'btn ghost small', type: 'button', 'data-tpl-from': '', onclick: () => makeSheet(T, b) }, 'Make a template…'));
}
