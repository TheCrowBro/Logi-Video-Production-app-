import { h, ymd, todayISO, parseISO, fmtLong, fmtShort, fmtTime, groupBy, mapsUrl, telUrl, empty, uid, toast, backBtn, moreButton, sheet, hold, wasHeld, redrawKeeping, unpressed } from '../util.js';
import { haptic } from '../a11y.js';
import { db, byId, gearClash, upsert, remove, update, endOf, covers, onDay, editDaysOf, qtyOf, usedQty, subscribe, can, spaceShown } from '../store.js';
import { openForm } from '../form.js';
import { editKit } from './gear.js';
import { venueWarnings, openVenue, chips as venueChips } from './venues.js';
import { mapButtons } from '../map.js';
import { openAddToCalendar, shareBooking, mailtoLink } from '../calendar.js';
import { openHoursSheet, editShift, stats, fmtHm, defaultBreak, kindOf } from '../hours.js';
import { clockCard, clockLine } from '../clock.js';
import { STATUSES as WF_STATUSES, STAGES, typeOptions, templateById, applyTemplateDefaults, applyTemplateExtras, saveBookingAsTemplate, pickTemplate, typeLabel, slugStatus, workflowBlock, hiresBlock, rentalsBlock, rentalsOf, hiredPeople, shotsBlock, mediaBlock, deliverablesBlock, licencesBlock, crewRow, progress } from '../workflow.js';
import { callSheetPage, sheetState, sheetOf, commitDraft, lookOf } from '../callsheet.js';
import { moneyPage, moneyBlock, budgetBlock, budgetTotals, docOf, totals, isOverdue, fmtMoney } from '../money.js';
import { forecastBar, locationFor } from '../weather.js';
import { getTimes, sunClock } from '../suncalc.js';
import { boardPlan, fmtEighths } from '../board.js';

const STATUSES = WF_STATUSES;
// Contacts (js/contacts.js, 1.8.0): the client picked from Contacts or typed, stakeholders picked from the client
// contacts, crew teams added in one tap. Fetched as the page first draws, apart from the start-up modules: until it has
// arrived (or where it could not be), the booking's form and page are what they were in 1.7.
let CT = null, ctP = null;
const loadCT = () => ctP || (ctP = import('../contacts.js').then(m => { CT = m; return m; }, () => { ctP = null; }));
const ctClients = () => !!(CT && CT.clientsShown && CT.clientsShown());
const ctTeams = () => !!(CT && CT.groupsShown && CT.groupsShown() && can('crew') && CT.teams().length);
// The stripboard loads on first use; once loaded it draws straight away, so a redraw after each change does not flicker.
let stripMod = null;
const stripsView = (b, go) => {
  if (stripMod) return stripMod.stripboardPage(b, go);
  const host = h('div', { class: 'sb-page' }, h('p', { class: 'muted' }, 'Opening the stripboard…'));
  import('../stripboard.js').then(m => { stripMod = m; if (host.isConnected) { const pg = m.stripboardPage(byId('bookings', b.id) || b, go); host.replaceWith(pg); pg.querySelectorAll('.back-btn').forEach(el => el.classList.add('shine')); } }).catch(e => host.replaceChildren(h('p', { class: 'warn' }, 'The stripboard could not be loaded. Check the connection and try again. ' + (e.message || ''))));
  return host;
};
const S = { view: 'month', day: todayISO(), id: null }; // the calendar adds mode (its view) and only (its chips)
let GO = null; // the current render's navigation, so a walkthrough can open a booking by id
// Another space shown (the person's own, or a team): its bookings are other ones, so the page starts at the month.
subscribe(r => { if (r === 'space') { S.view = 'month'; S.id = null; } });
// Opens a booking's page (or, with a patch such as { view: 'money', kind: 'quote' }, one of its tools). The Bookings
// section must be the one on screen: window.logiGo('bookings') first.
export function openBooking(id, patch = {}) {
  const b = byId('bookings', id); if (!b || !GO) return false;
  GO({ view: 'booking', id, day: b.date, kind: 'quote', ...patch });
  return true;
}
export function showMonth() { if (GO) GO({ view: 'month', day: todayISO() }); } // the calendar, in its view, at today

const dateRange = (b, f) => endOf(b) > b.date ? `${f(b.date)} → ${f(endOf(b))}` : f(b.date);
const pill = s => h('span', { class: 'pill st-' + slugStatus(s) }, s);
const editDayText = d => fmtShort(d.date) + (d.start ? ` ${d.start}${d.end ? '–' + d.end : ''}` : '');

export const bookings = {
  id: 'bookings', label: 'Bookings', icon: '📅',
  render(root) {
    loadCT();
    // A page drawn again in place (after a form was saved, a line added) gives the focus back to the control that had
    // it, as the redraw after every change does: a keyboard or a screen reader is not sent back to the top of the page.
    // What was being typed stays only when the same booking and view are drawn again: opened from the search with a
    // half-typed shot in the box, another booking would otherwise show that text in its own box.
    const go = (patch, { top = true } = {}) => { if (patch.view && patch.view !== 'callsheet') commitDraft(); const same = (patch.id == null || patch.id === S.id) && (patch.view == null || patch.view === S.view); Object.assign(S, patch); redrawKeeping(root, draw, { typed: same }); if (top) window.scrollTo({ top: 0 }); };
    GO = go;
    const draw = () => {
      if ((S.view === 'booking' || S.view === 'callsheet' || S.view === 'money' || S.view === 'strips') && !byId('bookings', S.id)) S.view = 'day';
      root.replaceChildren(S.view === 'month' || S.view === 'day' ? calView(go) : S.view === 'callsheet' ? callSheetPage(byId('bookings', S.id), go) : S.view === 'money' ? moneyPage(byId('bookings', S.id), S.kind || 'quote', go) : S.view === 'strips' ? stripsView(byId('bookings', S.id), go) : detail(go));
      // The back button's shine runs when a page is arrived at, not on the redraw every change causes.
      const key = [S.view, S.id, S.day, S.kind].join('|');
      if (key !== S.drawn) root.querySelectorAll('.back-btn').forEach(el => el.classList.add('shine'));
      S.drawn = key;
    };
    draw();
    // Leaving the tab while a call sheet is being edited saves the draft (a re-render of this same tab does not).
    return () => { queueMicrotask(() => { if (!document.querySelector('.cs-page')) commitDraft(); }); };
  },
};

function editBooking(b, go) {
  const isNew = !b.id;
  // The client box: a name typed as ever, or picked from Contacts; a new name can be saved there as it is typed.
  const ct = ctClients() ? CT.clientState(b) : null, teamsOn = ctTeams();
  openForm({
    title: isNew ? 'New booking' : 'Edit booking',
    values: b,
    fields: [
      { key: 'title', label: 'Project', required: true, placeholder: 'e.g. Brand film for…' },
      ct ? { key: 'client', label: 'Client', list: CT.clientNames(), hint: 'Pick a company or client from your Contacts, or type a name.', tool: CT.clientTool(ct) } : { key: 'client', label: 'Client' },
      { key: 'type', label: 'Job type', type: 'select', options: typeOptions(), missing: 'Other (its template was deleted)', hint: 'Picks the pre- and post-production checklists. Your own templates (Settings → Work & billing → Project templates) are listed first.' },
      { key: 'date', label: 'Start date', type: 'date', required: true, tool: pasteTool(b) },
      { key: 'endDate', label: 'End date (multi-day)', type: 'date', hint: 'Leave blank for a single day.' },
      { key: 'editDays', label: 'Edit days', type: 'rows', columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'start', label: 'Start', type: 'time' }, { key: 'end', label: 'Finish', type: 'time' }], hint: 'Post-production days for this project. They show on the calendar in their own colour, go to your calendar feed, and hours clocked on them count as editing. Times are optional.' },
      { key: 'status', label: 'Stage', type: 'select', options: STATUSES },
      { key: 'start', label: 'Start', type: 'time' },
      { key: 'end', label: 'Finish', type: 'time' },
      // A page this member lacks in a team leaves its box out: the booking keeps what it had there (§13.2).
      ...(db.venues.length ? [{ key: 'venueId', label: 'Venue', type: 'select', options: [['', 'No saved venue'], ...db.venues.map(v => [v.id, v.name])], hint: 'Fills in the address and checks your equipment against the venue’s rules.' }] : []),
      { key: 'address', label: 'Location / address', type: 'textarea', rows: 2 },
      { key: 'stakeholders', label: 'Stakeholders & contacts', type: 'rows', columns: [{ key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'phone', label: 'Phone', type: 'tel' }, { key: 'email', label: 'Email', type: 'email' }], ...(ct ? { pick: { label: '📇 From Contacts', open: add => CT.pickStakeholder(ct, add) } } : {}) },
      // A crew team ticks its people under Crew, as a kit ticks its equipment; the booking keeps the people, not the team.
      ...(teamsOn ? [{ key: '_teams', label: 'Add a crew team', type: 'checks', hint: 'Ticking a team ticks its people under Crew. You can still untick anyone.', options: CT.bookingTeamOptions() }] : []),
      // Crew are the people on Contacts who are crew, or crew and client (kindOf() in js/contacts.js), and anyone already
      // on this booking: an id that is not among the boxes would be dropped at the save.
      ...(can('crew') ? [{ key: 'crew', label: 'Crew', type: 'checks', options: db.crew.filter(c => c.kind !== 'client' || (b.crew || []).includes(c.id)).map(c => ({ value: c.id, label: c.name, hint: c.role })), empty: 'Add crew on the Contacts page first.' }] : []),
      ...(can('gear') && db.kits.length ? [{ key: 'kits', label: 'Kits', type: 'checks', hint: 'Ticking a kit adds its equipment below. You can still adjust the list.', options: db.kits.map(k => ({ value: k.id, label: k.name, hint: `${(k.gear || []).length} items`, adds: { gear: k.gear || [] }, addsQty: k.gearQty || {} })) }] : []),
      ...(can('gear') ? [{ key: 'gear', qtyKey: 'gearQty', label: 'Equipment', type: 'checks', hint: db.kits.length ? 'Tick a kit above to load a whole set, then adjust here.' : 'Tip: save kits on the Equipment page to load a whole set in one tap.', options: db.gear.map(g => ({ value: g.id, label: g.name, group: g.category || 'Other', qtyMax: qtyOf(g), hint: qtyOf(g) > 1 ? `(${qtyOf(g)} owned)` : '' })).sort((a, b) => a.group.localeCompare(b.group)), empty: 'Add kit on the Equipment page first.' }] : []),
      { key: 'breakMinutes', label: 'Approved break per day (minutes)', type: 'number', min: 0, placeholder: String(defaultBreak()), hint: `The clock counts breaks against this and warns when it’s used up. Blank = your default (${defaultBreak()} min).` },
      { key: 'breakNote', label: 'Break terms', placeholder: 'e.g. 30 min lunch + 2 × 15 min' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    // An end date before the start date is a slip of the finger, and is said so on the box instead of being thrown away.
    validate: v => (v.endDate && v.date && v.endDate < v.date ? { key: 'endDate', message: 'The end date is before the start date' } : null),
    onSave: v => {
      const item = { ...v, id: v.id || uid() };
      delete item._teams;
      // A stakeholder picked from Contacts stays linked while it keeps the name it was picked with (kindOf() and the
      // rest in js/contacts.js; written here too, so a booking saved before that file arrives keeps the same rule).
      if (Array.isArray(item.stakeholders)) item.stakeholders = item.stakeholders.map(r => { if (!r || r.contactId == null || r.name === r.linkedAs) return r; const c = { ...r }; delete c.contactId; delete c.linkedAs; return c; });
      if (item.breakMinutes === '' || item.breakMinutes == null) delete item.breakMinutes;
      if (!item.endDate || item.endDate <= item.date) delete item.endDate;
      // The call sheet's schedule follows the shoot: its lines move by as many days as the start date did, and lose
      // their dates when the shoot becomes one day (a one-day sheet has no date box to put them right with).
      const lines = !isNew && item.callSheet && Array.isArray(item.callSheet.schedule) ? item.callSheet.schedule : [];
      const moved = isNew || !b.date ? 0 : Math.round((parseISO(item.date) - parseISO(b.date)) / 864e5), shiftDay = iso => { const d = parseISO(iso); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + moved)); };
      if (lines.some(r => r && r.date) && (moved || !item.endDate)) item.callSheet = { ...item.callSheet, schedule: lines.map(r => (r && r.date ? { ...r, date: item.endDate && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? shiftDay(r.date) : '' } : r)) };
      // Edit days: a date each, in order, with the times only when given; none at all leaves the booking as it was.
      const rows = (item.editDays || []).filter(r => r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || '')).map(r => ({ date: r.date, ...(r.start ? { start: r.start } : {}), ...(r.end ? { end: r.end } : {}) })).sort((a, b) => a.date.localeCompare(b.date));
      const byDate = new Map(); for (const r of rows) { const have = byDate.get(r.date); if (!have || (!have.start && r.start)) byDate.set(r.date, r); } // one row per date: the calendar keys its events by the date
      item.editDays = [...byDate.values()];
      if (!item.editDays.length) delete item.editDays;
      // The address follows the venue unless it was typed by hand: an empty box takes the venue's, and so does one that
      // still holds the address of the venue the booking had before.
      const was = !isNew && b.venueId && b.venueId !== item.venueId ? byId('venues', b.venueId) : null, typed = (item.address || '').trim();
      if (!item.venueId) delete item.venueId;
      else if (!typed || (was && typed === (was.address || '').trim())) item.address = byId('venues', item.venueId)?.address || '';
      // In a team a list may not hold every record yet: an id it does not show is kept, never dropped (§8.8).
      if (spaceShown()) for (const k of ['crew', 'gear', 'kits']) for (const id of (b[k] || []).filter(x => !byId(k, x))) if (!(item[k] || []).includes(id)) { item[k] = [...(item[k] || []), id]; if (k === 'gear' && b.gearQty && b.gearQty[id]) item.gearQty = { ...item.gearQty, [id]: b.gearQty[id] }; }
      item.gearQty = Object.fromEntries(Object.entries(item.gearQty || {}).filter(([id]) => (item.gear || []).includes(id)));
      // The booking, and the company or client its Client box offered to save, in one change.
      if (ct) update(d => { CT.applyClient(d, item, ct); const i = d.bookings.findIndex(x => x.id === item.id), stamped = { ...item, updatedAt: Date.now() }; if (i >= 0) d.bookings[i] = stamped; else d.bookings.push(stamped); });
      else upsert('bookings', item);
      if (ct && ct.made) toast(`${String(item.client).trim()} is in your ${ct.made === 'company' ? 'companies' : 'clients'}`);
      if (isNew) { const t = templateById(item.type); if (t) { const n = applyTemplateExtras(item.id, t); if (n) toast(`Template applied: ${n} item${n === 1 ? '' : 's'} added`); } }
      go({ view: 'booking', id: item.id, day: item.date });
    },
    onDelete: isNew ? null : () => { remove('bookings', b.id); go({ view: 'day' }); },
  });
  cal?.watchForm?.(); // the outside calendars the dates clash with
}

// Paste a date (paste-date.js); share-in.js uses the two exports.
const paste = (fn, w) => import('../paste-date.js').then(fn).catch(e => toast(`Could not open ${w}: ` + (e.message || e)));
const pasteTool = b => form => h('button', { type: 'button', class: 'btn ghost small pd-fill', onclick: () => paste(m => m.fillForm(form, b.id), 'Paste date & time') }, h('span', { 'aria-hidden': 'true' }, '📋 '), 'Paste date & time');
const manyIn = go => ({ blank: d => blankBooking(d), shown: d => go({ view: 'month', day: d }) });
const pasteNew = go => paste(m => m.openPasteDate({ onBooking: fromEvent(go), many: manyIn(go) }), 'Paste a date');
const goBk = p => { const to = () => GO && GO(p), r = window.logiPage && window.logiPage() !== 'bookings' && window.logiGo ? window.logiGo('bookings') : null; r && r.then ? r.then(to) : to(); };
export const newBookingFrom = (v = {}) => editBooking({ ...blankBooking(v.date || todayISO()), ...v }, goBk);
export const manyFrom = manyIn(goBk);

const blankBooking = date => ({ title: '', client: '', type: 'brand', date, endDate: '', status: 'Enquiry', start: '', end: '', address: '', stakeholders: [], crew: [], gear: [], notes: '' });

/* ------------------------------- the calendar ------------------------------- */
// Month, 2 weeks, Week, 3 days and Day (js/bookings-cal.js): fetched as this page loads, apart from the start-up modules.
let cal = null, calP = null;
// An outside calendar read anew (1.7.10) draws the calendar or booking on screen again.
const loadCal = () => calP || (calP = import('../bookings-cal.js').then(m => { cal = m; m.wireOutside?.(() => GO && document.querySelector('#page .bk-calview, #page .bk-detail') && GO({}, { top: false })); return m; }, e => { calP = null; throw e; }));
loadCal().catch(() => {});
const fromEvent = go => v => editBooking({ ...blankBooking(v.date), ...v }, go); // from an outside calendar's event, or a pasted date
const calCtx = go => ({ S, go, pasteDate: () => pasteNew(go), bookingCard, holdToDelete, sunText, can, spaceShown, newBooking: d => editBooking(blankBooking(d), go), newFrom: fromEvent(go), fromTemplate: d => pickTemplate(t => editBooking(applyTemplateDefaults(blankBooking(d), t), go)) });
function calView(go) {
  if (cal) return cal.calendarView(calCtx(go));
  // The page's heading stays put while the calendar arrives (a few milliseconds after start-up, longer on a slow first visit).
  const host = h('div', { class: 'bk-cal-wait' }, h('div', { class: 'page-head' }, h('h1', null, 'Bookings')), h('p', { class: 'muted' }, 'Opening the calendar…'));
  loadCal().then(() => unpressed(() => { if (host.isConnected) host.replaceWith(cal.calendarView(calCtx(go))); }), e => host.replaceChildren(h('p', { class: 'warn' }, 'The calendar could not be loaded. Check the connection and try again. ' + (e.message || ''))));
  return host;
}

// A booking in a list. On a day view the day is given, so an edit day says so and shows its own times.
// Press and hold a booking (its card in a list, or its header on its own page) for three seconds: a sheet offers to
// delete it. The ordinary way, Edit then Delete, stays for keyboards.
const HOLD_MS = 3000;
function deleteSheet(b) {
  const { close } = sheet('Delete this booking?', h('div', { class: 'stack' },
    h('p', null, h('strong', null, b.title), h('div', { class: 'muted small' }, [dateRange(b, fmtShort), b.client].filter(Boolean).join(' · '))),
    h('p', { class: 'small muted' }, spaceShown() ? 'It is deleted for everyone in the team, with its call sheet, stripboard, shot list and all else on it. This cannot be undone.' : 'Its call sheet, stripboard, shot list, budget, quote and invoice go with it, and it leaves your calendar and your cloud copy. Hours logged on it stay in your statistics, unassigned. This cannot be undone.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', onclick: () => { close(); if (remove('bookings', b.id) !== false) { toast('Booking deleted'); haptic(30); } } }, '🗑 Delete booking'),
      h('button', { class: 'btn ghost', onclick: () => close() }, 'Keep it'))));
}
const holdToDelete = (el, b) => { hold(el, HOLD_MS, () => { haptic(20); deleteSheet(byId('bookings', b.id) || b); }); return el; };
// Without the page in a team (its list is empty there) the ids are counted as they are.
const count = (b, k) => (b[k] || []).filter(id => !can(k) || byId(k, id)).length;
function bookingCard(b, onclick, showDate, day = null) {
  const ed = day && !covers(b, day) ? editDaysOf(b).find(d => d.date === day) : null;
  const card = h('button', { class: 'card tap', type: 'button', title: 'Tap to open; press and hold to delete', onclick: e => { if (!wasHeld(card)) onclick(e); } },
    h('div', { class: 'card-row' },
      h('div', null,
        h('strong', null, b.title),
        h('div', { class: 'muted' }, [ed ? `✂ Edit day${ed.start ? ' · ' + ed.start + (ed.end ? '–' + ed.end : '') : ''}` : [(showDate || endOf(b) > b.date) && dateRange(b, fmtShort), b.start && `${b.start}${b.end ? '–' + b.end : ''}`].filter(Boolean).join(' · '), b.client].filter(Boolean).join(' · '))),
      h('span', { class: 'pills' }, ed && h('span', { class: 'pill edit' }, 'Edit day'), pill(b.status))),
    b.address && h('div', { class: 'muted small' }, '📍 ' + b.address.split('\n')[0]),
    h('div', { class: 'muted small' }, `🎥 ${count(b, 'gear')} items · 👥 ${count(b, 'crew') + hiredPeople(b).length} crew`)); // what exists, as the booking's own page counts
  if (window.logiHook) window.logiHook('booking-row', card, b);
  return holdToDelete(card, b);
}

/* -------------------------------- day -------------------------------- */
// The sun at the venue (or the saved location) on a day; a venue on another clock: the times name their zone.
const sunAt = (iso, b) => { const loc = locationFor(b || null); if (!loc) return null; const noon = new Date(parseISO(iso).getTime() + 12 * 36e5), t = getTimes(noon, loc.lat, loc.lon), f = loc.venue ? sunClock(noon, loc.lon).fmt : fmtTime; return { rise: f(t.sunrise), set: f(t.sunset), gold: f(t.goldenHour) }; };
const sunText = (iso, b) => { const s = sunAt(iso, b); return s ? `☀ Rise ${s.rise} · Set ${s.set} · Golden hour ${s.gold}` : ''; };
// The day's weather and sun over a booking: one thin line that opens onto the full forecast (js/weather.js).
const dayBar = b => { const s = sunAt(b.date, b); return forecastBar(locationFor(b), b.date, { sun: sunText(b.date, b), when: fmtLong(b.date), rise: s ? `Sunrise ${s.rise} · Sunset ${s.set}` : '', open: OPEN.has('wx'), onToggle: on => keepOpen('wx', on) }); };

/* ------------------------------- detail ------------------------------- */
// Long lists fold after five: the rest shows on "Show all", and the choice survives the redraw every change causes.
const SHOW = new Set();
function fold(key, items, render, stay, limit = 5) {
  const open = SHOW.has(key) || items.length <= limit;
  return [render(open ? items : items.slice(0, limit)),
    items.length > limit && h('div', { class: 'actions fold-more' }, open
      ? h('button', { class: 'btn ghost small', 'data-fk': key, onclick: () => { SHOW.delete(key); stay(); } }, 'Show fewer')
      : h('button', { class: 'btn ghost small', 'data-fk': key, onclick: () => { SHOW.add(key); stay(); } }, `Show all (${items.length})`))];
}

// The hero's client line. A client found on Contacts is a button to their card there; a name that is nobody there
// can be saved to Contacts from here (inline, so the hero keeps no row of actions).
function clientLine(b, stay) {
  if (!ctClients()) return h('div', null, '🏢 ', b.client);
  const r = CT.resolveClient(b);
  if (r.company || r.person) return h('div', { class: 'ct-client-line' }, '🏢 ', h('button', { type: 'button', class: 'linklike ct-open-client', title: 'Open on Contacts', onclick: () => CT.openClient(r) }, b.client));
  return h('div', { class: 'ct-client-line' }, '🏢 ', b.client, ' ', h('button', { type: 'button', class: 'linklike small ct-save-client', onclick: () => CT.saveClientSheet(b.client.trim(), stay) }, '＋ Save to Contacts'));
}

function detail(go) {
  const b = byId('bookings', S.id);
  const crew = (b.crew || []).map(id => byId('crew', id)).filter(Boolean);
  const gear = (b.gear || []).map(id => byId('gear', id)).filter(Boolean);
  const gearGroups = groupBy(gear, g => g.category || 'Other');
  const total = gear.reduce((s, g) => s + (Number(g.value) || 0) * usedQty(b, g.id), 0);
  const units = gear.reduce((s, g) => s + usedQty(b, g.id), 0);
  const clashes = gear.filter(g => gearClash(b, g.id).length);
  const stay = () => { const y = window.scrollY; go({}); window.scrollTo(0, y); }; // redraw without jumping to the top
  const here = onDay(b, S.day) ? S.day : b.date, ed = editDaysOf(b);
  const to = id => () => jumpTo(id);
  const actions = {
    crew: to('bk-crew'), venue: can('venues') && (() => (b.venueId ? openVenue(b.venueId) : window.logiGo('venues'))), insurance: can('insurance') && (() => window.logiGo('insurance')),
    hires: to('bk-hires'), shots: to('bk-shots'), tcnotes: can('tcnotes') && (() => window.logiGo('tcnotes')),
    callsheet: () => go({ view: 'callsheet', id: b.id }), quote: can('money') && (() => go({ view: 'money', id: b.id, kind: 'quote' })), invoice: can('money') && (() => go({ view: 'money', id: b.id, kind: 'invoice' })), kit: to('bk-kit'), field: () => window.logiGo('field'), media: to('bk-media'),
    hours: !spaceShown() && (() => openHoursSheet(b.id)), licences: to('bk-licences'), deliverables: to('bk-deliverables'),
  };
  const rentals = rentalsOf(b), gearOn = can('gear');
  // The booking's tools, under ⋯ More beside Edit: each says what it does, so nothing floats on the page unexplained.
  const more = moreButton([
    { ico: '👥', label: 'Share with crew', sub: 'A read-only page for cast and crew, never any prices', onclick: () => import('../crew-link.js').then(m => m.openCrewShare(b)).catch(e => toast('Could not open sharing: ' + (e.message || e))) },
    { ico: '📆', label: 'Add to calendar', sub: 'Google, Outlook, Apple or this device', onclick: () => openAddToCalendar(b) },
    { ico: '📤', label: 'Share calendar event', sub: 'The dates and times as a calendar file, not the project', onclick: () => shareBooking(b) },
    { ico: '📋', label: 'Copy dates & times', sub: 'The days and times as text, to send to someone', onclick: () => paste(m => m.copyDates(byId('bookings', b.id) || b), 'Copy dates & times') },
    { ico: '✉', label: 'Email', sub: 'A new email with the booking’s details', onclick: () => h('a', { href: mailtoLink(b) }).click() },
    !spaceShown() && { ico: '📊', label: 'Hours & statistics', sub: 'The hours on this job, breaks and overtime', onclick: actions.hours }, // a team's hours are not kept (§5.3)
    gearOn && (gear.length > 0 || rentals.length > 0) && { ico: '🖨', label: 'Gear list', sub: 'Print or export it with Out and In boxes', fk: 'bk-gear-list', onclick: () => import('../gear-list.js').then(m => m.openBookingList(b.id)).catch(e => toast('Could not open the gear list: ' + (e.message || e))) },
    gearOn && gear.length > 0 && { ico: '＋', label: 'Save as kit', sub: 'This equipment as a kit for next time', onclick: () => editKit({ name: b.title, description: '', gear: b.gear, gearQty: b.gearQty || {}, notes: '' }) },
    can('admin') && { ico: '📐', label: 'Save as template', sub: 'Start future jobs from this one', onclick: () => saveBookingAsTemplate(b, t => t && toast(`Saved as the “${t.name}” template`)) },
    templateById(b.type) && { ico: '↻', label: 'Apply template items', sub: 'Add what the job type’s template still has', onclick: () => { const n = applyTemplateExtras(b.id, templateById(b.type)); toast(n ? `${n} item${n === 1 ? '' : 's'} added from the template` : 'Nothing missing from the template'); } },
    gearOn && { ico: '📦', label: 'Equipment page', sub: 'All your equipment and kits', onclick: () => window.logiGo('gear') },
  ], { name: 'More booking tools', fk: 'bk-detail-more' });

  const stake = b.stakeholders || [], hires = hiredPeople(b), crewN = can('crew') ? crew.length : count(b, 'crew');
  const yes = [...crew, ...hires].filter(c => (b.crewStatus || {})[c.id] === 'confirmed').length;
  const plan = boardPlan(b), shots = b.shots || [], media = b.media || [], dl = b.deliverables || [], lic = b.licences || [], today = todayISO();
  const open = dl.filter(d => d.status !== 'Delivered'), late = open.filter(d => d.due && d.due < today).length, next = open.map(d => d.due).filter(d => d && d >= today).sort()[0];
  const loose = media.filter(r => !(r.d1 && r.d2)).length, noNum = lic.filter(l => !l.licence).length;
  const page = h('div', { class: 'bk-detail' },
    h('div', { class: 'page-head' },
      backBtn(fmtShort(here), () => go({ view: 'day', day: here })),
      h('div', { class: 'actions' }, more, h('button', { class: 'btn ghost', onclick: () => editBooking(b, go) }, 'Edit'))),
    dayBar(b),
    holdToDelete(h('div', { class: 'card hero', title: 'Press and hold to delete this booking' },
      h('div', { class: 'card-row' }, h('h2', null, b.title), pill(b.status)),
      h('div', { class: 'muted' }, [dateRange(b, fmtLong), b.start && `${b.start}${b.end ? ' – ' + b.end : ''}`, typeLabel(b.type)].filter(Boolean).join(' · ')),
      ed.length > 0 && h('div', { class: 'small edit-days' }, '✂ Edit days: ' + ed.map(editDayText).join(', ')),
      cal?.clashNote?.(b, { make: fromEvent(go) }), // the outside calendars it clashes with
      b.shared && b.shared.at && h('div', { class: 'muted small shared-by' }, `🔗 ${b.shared.by ? 'Shared by ' + b.shared.by : 'Added from a shared link'} · ${b.shared.updated ? 'updated ' + new Date(b.shared.updated).toLocaleDateString() : 'added ' + new Date(b.shared.at).toLocaleDateString()}`), // js/share-import.js
      stake.some(s => s.email) && h('div', { class: 'muted small' }, '✉ ' + stake.filter(s => s.email).map(s => s.email).join(', ')),
      b.client && clientLine(b, stay),
      b.address && h('div', null, '📍 ', h('a', { href: mapsUrl(b.address.replace(/\n/g, ', ')), target: '_blank', rel: 'noopener' }, b.address))), b),
    foldGroup('production', 'Production',
      callTwirl(b, actions.callsheet), stripTwirl(b, go, plan),
      palFolds(b, plan, stay, twirl('shots', '🎞', 'Shot list', shots.length ? `${shots.length} shot${shots.length === 1 ? '' : 's'} · ${shots.filter(x => x.done).length} done` : 'No shots yet', shotsBlock(b, palMod && palMod.lookup(b).dots))),
      b.notes && twirl('notes', '📝', 'Notes', b.notes.trim().split('\n')[0], h('p', { class: 'prewrap' }, b.notes))),
    foldGroup('people', 'People & places',
      twirl('people', '👥', 'People', [`${crewN} crew`, `${yes} confirmed`, `${hires.length} hire${hires.length === 1 ? '' : 's'}`, `${stake.length} stakeholder${stake.length === 1 ? '' : 's'}`].join(' · '),
        h('div', { class: 'sub', id: 'bk-stakeholders' }, h('h4', null, `Stakeholders (${stake.length})`),
          stake.length
            ? h('div', { class: 'list' }, stake.map((s, i) => h('div', { class: 'card-row card' },
              h('div', null, h('strong', null, ctClients() && CT.rowContact(s) && h('span', { class: 'ct-linked', role: 'img', title: 'In your Contacts', 'aria-label': 'In your Contacts' }, '📇 '), s.name || '—'), h('div', { class: 'muted' }, s.role || '')),
              s.phone && h('a', { class: 'btn ghost small', href: telUrl(s.phone) }, '📞 ' + s.phone),
              ctClients() && CT.rowSavable(s) && h('button', { class: 'btn ghost small ct-save-row', type: 'button', 'aria-label': `Save ${s.name} as a client contact`, onclick: () => CT.saveRow(b.id, i) }, '＋ Save as contact'))))
            : h('p', { class: 'muted small' }, 'No stakeholders added: Edit the booking to add the client’s contacts.')),
        h('div', { class: 'sub', id: 'bk-crew' }, h('div', { class: 'card-row' }, h('h4', null, `Crew (${crewN})`), ctTeams() && h('button', { class: 'btn ghost small ct-add-team', type: 'button', onclick: () => CT.addTeamSheet(b) }, '＋ Crew team')),
          !can('crew') ? null : crew.length ? fold(`${b.id}:crew`, crew, list => h('div', { class: 'list' }, list.map(c => crewRow(b, c))), stay) : h('p', { class: 'muted small' }, 'No crew assigned: Edit the booking to add people from your Contacts.')),
        hiresBlock(b)),
      venueBlock(b, gear)),
    foldGroup('gear', 'Gear & media',
      twirl('kit', '🎥', 'Equipment', [gearOn ? `${units} unit${units === 1 ? '' : 's'}` : `${count(b, 'gear')} items`, gearOn && gear.length > 0 && `${db.profile.currency || '$'}${total.toLocaleString()}`, rentals.length > 0 && `${rentals.length} rented`, clashes.length > 0 && `⚠ ${clashes.length} clash${clashes.length === 1 ? '' : 'es'}`].filter(Boolean).join(' · '), !gearOn ? rentalsBlock(b) : [
        (b.kits || []).length > 0 && h('div', { class: 'muted small' }, 'Kits: ' + b.kits.map(id => byId('kits', id)?.name).filter(Boolean).join(', ')),
        clashes.length > 0 && h('div', { class: 'warn' }, `⚠ ${clashes.length} item${clashes.length > 1 ? 's are' : ' is'} also booked on another job that overlaps these dates.`),
        gear.length
          ? fold(`${b.id}:gear`, [...gearGroups].flatMap(([cat, items]) => items.map(g => [cat, g])), shown => [...groupBy(shown, x => x[0])].map(([cat, items]) => h('div', { class: 'gear-group' }, h('h4', null, cat),
            items.map(([, g]) => {
              const c = gearClash(b, g.id);
              return h('div', { class: 'card-row gear-line' + (c.length ? ' clash' : '') },
                h('span', null, g.name, usedQty(b, g.id) > 1 && h('b', { class: 'qty' }, ` ×${usedQty(b, g.id)}`), c.length > 0 && h('em', { class: 'clash-note' }, ' ⚠ also on: ' + c.map(x => x.title).join(', '))),
                h('span', { class: 'muted' }, [g.location && '📍 ' + g.location, g.serial].filter(Boolean).join(' · ')));
            }))), stay)
          : h('p', { class: 'muted' }, 'No equipment selected.'),
        gear.length > 0 && h('div', { class: 'muted small' }, `Kit value on this shoot: ${(db.profile.currency || '$')}${total.toLocaleString()}`),
        rentalsBlock(b),
      ]),
      twirl('media', '💾', 'Media & backups', media.length ? `${media.length} card${media.length === 1 ? '' : 's'} · ${loose ? `⚠ ${loose} not on two drives yet` : 'all on two drives'}` : 'No cards logged', mediaBlock(b))),
    foldGroup('delivery', 'Delivery',
      twirl('deliverables', '📦', 'Deliverables', dl.length ? [`${dl.length} deliverable${dl.length === 1 ? '' : 's'}`, late && `⚠ ${late} overdue`, next && `next due ${fmtShort(next)}`, !open.length && 'all delivered'].filter(Boolean).join(' · ') : 'None yet', deliverablesBlock(b)),
      twirl('licences', '🎵', 'Music & stock licences', lic.length ? `${lic.length} licence${lic.length === 1 ? '' : 's'}${noNum ? ` · ${noNum} without a number` : ''}` : 'None yet', licencesBlock(b))),
    foldGroup('business', 'Business',
      !spaceShown() && hoursBlock(b), // a team's hours are not kept (§5.3)
      workFold(b, go, actions)));
  if (window.logiHook) window.logiHook('booking', page, b, go); // in a team: its chat and when it is archived
  return page;
}

// Every section under the booking's summary folds down, closed to begin with; its line says what is in it. Which ones
// are open is remembered on this device per section, not per booking (logi-bk-open), and survives the redraw every change
// and tick causes. The summary is known by its data-fk across a redraw, so the focus stays on it as its line changes.
const OPEN = (() => { try { return new Set(JSON.parse(localStorage.getItem('logi-bk-open')) || []); } catch { return new Set(); } })();
const keepOpen = (k, on) => { if (on === OPEN.has(k)) return; if (on) OPEN.add(k); else OPEN.delete(k); try { localStorage.setItem('logi-bk-open', JSON.stringify([...OPEN])); } catch { /* storage blocked */ } };
function twirl(k, ico, name, sub, ...body) {
  const el = h('details', { class: 'twirl bk-tw bk-' + k, id: 'bk-' + k, open: OPEN.has(k) },
    h('summary', { 'data-fk': 'bk-tw-' + k }, h('span', { class: 'twirl-ico', 'aria-hidden': 'true' }, ico), h('span', null, h('span', { class: 'twirl-name' }, name), h('span', { class: 'twirl-sub' }, sub))),
    h('div', { class: 'twirl-body' }, ...body));
  el.addEventListener('toggle', () => keepOpen(k, el.open));
  return el;
}
// The folds in groups (1.7.5): a section under a quiet heading that names it for a screen reader.
// Groups do not fold; a group with none of its parts gets no heading (left out: false).
export function foldGroup(k, name, ...folds) {
  folds = folds.flat().filter(Boolean); if (!folds.length) return false;
  return h('section', { class: 'bk-group bk-group-' + k, 'aria-labelledby': 'bk-g-' + k }, h('h3', { class: 'bk-group-head', id: 'bk-g-' + k }, name), ...folds);
}
// A jump to a section (or a part of one) opens its fold first.
export function jumpTo(id) {
  const el = document.getElementById(id); if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
  el.scrollIntoView({ block: 'start' });
}

// Workflow, budget, quote and invoice in one fold-down. Closed, its line says where the money and the project stand.
function workFold(b, go, actions) {
  const q = docOf(b, 'quote'), inv = docOf(b, 'invoice'), est = budgetTotals(b).est;
  const cur = STAGES.some(s => s[0] === b.status) ? b.status : 'Enquiry', pr = progress(b, cur), m = can('money');
  const parts = [
    ...(!m ? [] : [`Budget ${est ? fmtMoney(est) : 'none yet'}`,
    q ? `Quote ${fmtMoney(totals(q, 'quote').total)} ${(q.status || 'Draft').toLowerCase()}` : 'No quote',
    inv ? `Invoice ${fmtMoney(totals(inv).total)} ${isOverdue(b) ? 'overdue' : inv.status === 'Sent' ? 'unpaid' : (inv.status || 'Draft').toLowerCase()}` : 'No invoice']),
    b.status === 'Cancelled' ? 'Cancelled' : `${cur} ${pr.done}/${pr.total}`,
  ];
  return twirl('work', '📋', m ? 'Workflow, budget, quote & invoice' : 'Workflow', parts.join(' · '), workflowBlock(b, actions), budgetBlock(b), moneyBlock(b, go)); // not .stack: that would stretch every button inside to the full width
}

// The call sheet's state; it opens as a page of its own.
function callTwirl(b, open) {
  const st = sheetState(b), cs = sheetOf(b), at = cs.sentAt ? new Date(cs.sentAt).toLocaleDateString() : '';
  return twirl('callsheet', '🗒', 'Call sheet', { none: 'Not started', draft: 'Draft', sent: `Sent ✅ ${at}`, changed: 'Changed since sent ⚠' }[st],
    h('div', { class: 'card card-row wraps' }, h('div', { class: 'muted small' }, 'One page for the shoot day, built from this booking: call times, venue, crew, kit, the sun and the weather.',
      cs.sentAt ? ` Sent ${at}${cs.version ? ', version ' + cs.version : ''}${st === 'changed' ? ': it has changed since, so send it again.' : '.'}` : ''),
    h('button', { class: 'btn ghost small', onclick: open }, 'Open the call sheet →')));
}
// Where the stripboard stands. After a shot-list import the board asks to be checked.
function stripTwirl(b, go, plan) {
  const n = plan.scenes.length, r = b.shotImportReview, d = plan.days.length;
  return twirl('strip', '🎬', 'Stripboard', [n ? `${n} scene${n === 1 ? '' : 's'} · ${fmtPages(plan.eighths)} · ${d} shooting day${d === 1 ? '' : 's'}` : 'No scenes yet', plan.unscheduled && `${plan.unscheduled} not scheduled`, r && '⚠ check the import'].filter(Boolean).join(' · '),
    h('div', { class: 'card stack' },
      h('div', { class: 'card-row wraps' }, h('div', { class: 'muted small' }, n ? 'The scenes in shooting order, day by day.' : 'No scenes yet: import a shot list or the script, or add scenes on the board.'), h('button', { class: 'btn ghost small sb-open2', onclick: () => go({ view: 'strips', id: b.id }) }, 'Open the board →')),
      r && h('div', { class: 'warn small review-note' }, `⚠ ${r.scenes} scene${r.scenes === 1 ? '' : 's'} came from the shot list imported on ${new Date(r.at).toLocaleDateString()}: check the scene numbers, interior or exterior and time of day (guessed where the heading left them out) and the page counts (set to 1/8: a shot list has no pages). `,
        h('button', { class: 'btn ghost small', onclick: () => update(d => { const x = d.bookings.find(y => y.id === b.id); if (x) { delete x.shotImportReview; x.updatedAt = Date.now(); } }) }, 'Checked'))));
}
const fmtPages = e => (e > 0 ? `${fmtEighths(e)} ${e === 8 ? 'page' : 'pages'}` : '0 pages');
// Colour palettes (js/palette.js), fetched when their fold, or a shot list that shows a scene's beside its heading, is
// first open; from then on they are drawn at once, in an open fold only.
// One that could not be fetched is asked for again under another address: a browser may remember a module that failed.
let palMod = null, palP = null, palTries = 0;
const loadPal = () => palP || (palP = import(new URL('../palette.js', import.meta.url).href + (palTries ? `?try=${palTries}` : '')).then(m => (palMod = m), e => { palP = null; palTries++; throw e; }));
function palFolds(b, plan, stay, shots) {
  const L = lookOf(b), np = L.ps.length, n = plan.scenes.filter(s => L.of(s.id)).length, host = h('div'), had = palMod;
  const el = twirl('palettes', '🎨', 'Colour palettes', np ? `${np} palette${np === 1 ? '' : 's'}${n ? ` · ${n} scene${n === 1 ? '' : 's'}` : ''}` : 'No palettes yet', host);
  let asked = false; // (a fold drawn open is heard twice: here, and in the toggle event its open attribute queued)
  const show = () => {
    if (asked || !el.open) return; asked = true;
    if (palMod) return host.replaceChildren(palMod.palettesBlock(b));
    host.replaceChildren(h('p', { class: 'muted small' }, 'Opening the palettes…'));
    loadPal().then(m => { if (el.isConnected) host.replaceChildren(m.palettesBlock(b)); }, e => { asked = false; host.replaceChildren(h('p', { class: 'warn' }, 'The palettes could not be loaded. Check the connection and try again. ' + (e.message || ''))); });
  };
  // The shot list's are decoration: one drawn without them (had) is drawn again when they can be shown, and nothing is said if not.
  const dots = () => { if (n && shots.open && !had) loadPal().then(() => unpressed(() => shots.isConnected && stay()), () => {}); };
  el.addEventListener('toggle', show); show(); shots.addEventListener('toggle', dots); dots();
  return [shots, el];
}

function hoursBlock(b) {
  const shifts = db.shifts.filter(s => s.bookingId === b.id);
  const st = stats(shifts), edit = shifts.filter(s => kindOf(s) === 'edit'), shoot = shifts.filter(s => kindOf(s) !== 'edit');
  const split = edit.length && shoot.length ? ` · ${fmtHm(stats(shoot).worked)} on shoot days, ${fmtHm(stats(edit).worked)} editing` : edit.length ? ' · all editing' : '';
  // The clock itself (Start work, Stop work, breaks) sits here; while it runs a strip under the Rolodex repeats it on
  // every page, and the line on the closed fold ticks with it (js/clock.js).
  const live = clockLine(b), rest = [shifts.length ? `${fmtHm(st.worked)} logged` : !live && 'Not started', st.breaks > 0 && `${fmtHm(st.breaks)} break${st.breaks >= 12e4 ? 's' : ''}`].filter(Boolean).join(' · ');
  return twirl('hours', '⏱', 'Hours', [h('span', { class: 'clock-live' }, live), live && rest ? ' · ' : '', rest],
    h('div', { class: 'card box-dark' },
      clockCard(b),
      shifts.length
        ? h('div', { class: 'card-row' }, h('div', null, h('strong', null, fmtHm(st.worked)), h('div', { class: 'muted small' }, `${st.days} day${st.days === 1 ? '' : 's'} · breaks ${fmtHm(st.breaks)}${st.overtime ? ' · overtime ' + fmtHm(st.overtime) : ''}${split}`)))
        : h('p', { class: 'muted small' }, 'Nothing clocked yet. Start work here on the day; on an edit day, or any day that is not a shoot day, the hours count as editing.'),
      h('div', { class: 'muted small' }, `Approved break: ${b.breakMinutes != null && b.breakMinutes !== '' ? b.breakMinutes + ' min' : defaultBreak() + ' min (default)'}${b.breakNote ? ' · ' + b.breakNote : ''}`),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', onclick: () => editShift(null, b.id) }, '+ Add hours'))));
}

function venueBlock(b, gear) {
  const v = b.venueId && byId('venues', b.venueId);
  if (!v) return null;
  const warns = venueWarnings(v, gear);
  return twirl('venue', '📍', 'Venue', [v.name, warns.length > 0 && `⚠ ${warns.length} warning${warns.length === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
    h('div', { class: 'card' },
      h('div', { class: 'card-row wraps' }, h('strong', null, v.name), h('button', { class: 'btn ghost small', onclick: () => openVenue(v.id) }, 'Rules & details →')),
      warns.map(w => h('div', { class: 'warn' }, '⚠ ' + w.text)),
      venueChips(v),
      (v.rules || '').trim() && h('div', { class: 'muted small prewrap' }, v.rules.split('\n').slice(0, 3).join('\n')),
      v.access && h('div', { class: 'small prewrap' }, h('span', { class: 'muted' }, 'Access: '), v.access), // prewrap: a map link typed there wraps inside the card
      mapButtons(v)));
}
