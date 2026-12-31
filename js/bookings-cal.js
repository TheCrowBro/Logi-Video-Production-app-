// The calendar: what the Bookings page shows while no booking is open. Five views of the same bookings, picked with a
// row of buttons in the calendar's frame: Month, 2 weeks and Week as day squares; 3 days and Day as a time grid of the
// working day, with the sun and golden hour shaded. Adapted from Tourbook's calendar, which grew out of this page's
// month grid. It loads apart from the start-up modules (js/pages/bookings.js fetches it as that page loads).
// Everything it needs from the page arrives in ctx; it never imports the page:
//   ctx = { S, go, bookingCard, holdToDelete, sunText, newBooking(date), fromTemplate(date), pasteDate(), can, spaceShown }
//   (pasteDate is newer than the calendar: a page started on 1.7.7 hands over no pasteDate, and More then leaves it out)
//   S: the page's state. S.view is 'month' (the calendar in the view S.mode) or 'day' (one day, opened from a square,
//      a day's name, Back from a booking or the search: for that visit only); S.mode is the view of this visit
//      ('month' | 'two' | 'week' | 'three' | 'day'), S.day the one day every view is drawn around, S.only the filter
//      chips ('' all, 'shoot', 'edit'). Changed only through go(patch, { top }).
// Only the view buttons save the view on this device (logi-cal-view, a display preference like the last tab: not in
// backups, kept by Erase all data).
import { h, pad, ymd, todayISO, parseISO, fmtLong, fmtShort, empty, toast, backBtn, announce, wasHeld } from './util.js';
import * as U from './util.js';
import { db, covers, editDaysOf, endOf, bookingsOn } from './store.js';
import { slugStatus, openPipeline } from './workflow.js';
import { openCallSheets } from './callsheet.js';
import { openMoney } from './money.js';
import { openHoursSheet } from './hours.js';
import { openCalendarSheet } from './calendar.js';
import { forecastLine, locationFor } from './weather.js';
import { getTimes, getPosition, sunClock } from './suncalc.js';
// Outside calendars (1.7.10): the person's other calendars as grey, read-only blocks in every view (js/outside-cal.js).
import * as XC from './outside-cal.js';
const icon = U.icon || ((name, key) => { const at = h('span'); import('./icons.js').then(m => at.replaceWith(m.icon(name, key)), () => {}); return at; }); // the start's own, which keeps a drawing's place and fills it, so that the first page never waits for js/icons.js; in a page open since before it, a place that file fills. No await here: a file that waits as it starts holds up every other that needs it
export { clashNote, watchForm, clashesWithOutside } from './outside-cal.js';
// The page (js/pages/bookings.js) hands over how to draw itself again when an outside calendar has been read anew.
export const wireOutside = redraw => { XC.onOutside(redraw); XC.startOutside(); };
// More (moreButton) is newer than the start-up util.js of a page still running an older build, which can fetch this file
// after a deploy (tools/compat-any.mjs): there the tools come as the row of buttons they were.
const moreOr = (items, opts) => (U.moreButton ? U.moreButton(items, opts) : h('div', { class: 'subactions' }, items.filter(Boolean).map(it => h('button', { class: 'btn ghost small', type: 'button', onclick: it.onclick }, it.ico, ' ' + it.label))));

let X = null; // the page's side (ctx), handed over on every draw
let XO = new Map(); // the outside calendars' events on the days in view, by day (XC.outsideIndex)
const xOpen = ev => XC.openOutsideEvent(ev, { make: X.newFrom || (v => X.newBooking(v.date)) }); // newFrom: a page of 1.7.10 or later
const xSpoken = x => `${x.all ? 'All day' : `${clock(x.s)} to ${clock(x.f)}`} ${x.ev.title || 'Busy'}, ${x.ev.free ? 'free' : 'busy'} in ${XC.nameOf(x.ev)} (outside calendar)`;

/* ------------------------------- the view, kept on this device ------------------------------- */
const KEY = 'logi-cal-view';
export const MODES = ['month', 'two', 'week', 'three', 'day'];
let chosen = ''; // the view picked this visit, for a browser that blocks storage
export const savedMode = () => { try { const v = localStorage.getItem(KEY); if (MODES.includes(v)) return v; } catch { /* blocked storage */ } return chosen || 'month'; };
const saveMode = m => { if (!MODES.includes(m)) return; chosen = m; try { localStorage.setItem(KEY, m); } catch { /* this visit only */ } };

/* ------------------------------- dates, in the device's language ------------------------------- */
const VIEWS = [['month', 'Month'], ['two', '2 weeks'], ['week', 'Week'], ['three', '3 days'], ['day', 'Day']];
// For each view: how many days ‹ › step (the month steps by a month), and what ‹, › and Today are called. Today's
// spoken name starts with the word it shows, so a person who says or types “Today” finds it.
const NAV = {
  month: { prev: 'Previous month', next: 'Next month', today: 'Today, this month' },
  two: { days: 14, prev: 'Previous two weeks', next: 'Next two weeks', today: 'Today, these two weeks' },
  week: { days: 7, prev: 'Previous week', next: 'Next week', today: 'Today, this week' },
  three: { days: 3, prev: 'Previous three days', next: 'Next three days', today: 'Today and the next two days' },
  day: { days: 1, prev: 'Previous day', next: 'Next day', today: 'Today' },
};
const isoOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return ymd(d); };
const monthStart = iso => { const d = parseISO(iso); return new Date(d.getFullYear(), d.getMonth(), 1); };
const weekStart = iso => addDays(iso, -((parseISO(iso).getDay() + 6) % 7)); // weeks start on Monday, as the month does
// The days a view shows around the anchor day: its month; the two weeks, or the week, from the Monday of its week;
// the day and the two after it; the day alone.
function rangeOf(mode, day) {
  const first = mode === 'month' ? ymd(monthStart(day)) : mode === 'two' || mode === 'week' ? weekStart(day) : day;
  const n = mode === 'month' ? new Date(parseISO(first).getFullYear(), parseISO(first).getMonth() + 1, 0).getDate() : NAV[mode].days;
  const days = Array.from({ length: n }, (_, i) => addDays(first, i));
  return { first, last: days[n - 1], days };
}
const monthTitle = day => monthStart(day).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
// "9 – 22 Nov", "26 Oct – 8 Nov": a range as the device's language writes it. The year is added when the range leaves
// a year, or is in a year other than this one.
function rangeTitle(firstIso, lastIso) {
  const a = parseISO(firstIso), b = parseISO(lastIso), now = new Date().getFullYear();
  const f = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', ...(a.getFullYear() !== now || b.getFullYear() !== now ? { year: 'numeric' } : {}) });
  // Each date is kept on one line (no-break spaces inside it): a narrow title breaks only at the dash.
  const whole = s => s.replace(/[ \u2009\u202f]/g, '\u00a0');
  try { if (typeof f.formatRange === 'function') return whole(f.formatRange(a, b)).replace(/\u00a0–\u00a0/, ' – '); } catch { /* an older browser: the two dates below */ }
  return `${whole(f.format(a))} – ${whole(f.format(b))}`;
}
// "9 Nov" or "Nov 9" on the first square of two weeks or a week and on a 1st, the month's name in small letters.
const MONTH_DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const monthDay = d => (typeof MONTH_DAY.formatToParts === 'function' ? MONTH_DAY.formatToParts(d).map(p => (p.type === 'month' ? h('span', { class: 'bk-mon' }, p.value) : p.value)) : MONTH_DAY.format(d));
// A day's short name, "Thu 12": the weekday, then the number.
const dayShort = iso => { const d = parseISO(iso); return [d.toLocaleDateString(undefined, { weekday: 'short' }), ' ', h('b', { class: 'bk-daynum' }, d.getDate())]; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ------------------------------- what is on a day ------------------------------- */
// Each booking on a day as what it is that day: a shoot day (the booking covers the date: every day from its start date
// to its end date, with the booking's times) or an edit day (one of its edit days that is not also a shoot day, with
// that edit day's times, drawn in the edit colour, as the month always marked it). The chips keep one kind (all: '').
// A shoot over several dates whose finish is not after its start runs overnight: each night from its start, the last
// date being only the morning the last night ends (tail: the time grid draws it from midnight, or not at all where the
// night before is on screen and already runs into it), as its calendar event (eventOf in js/calendar.js) ends then.
function entriesOn(iso, only = X.S.only) {
  const out = [];
  for (const b of db.bookings) {
    if (!b || !isoOk(b.date)) continue; // a date that is no date (an old backup) is on no day
    if (covers(b, iso)) { if (only !== 'edit') out.push({ b, iso, edit: false, start: b.start || '', end: b.end || '', tail: iso > b.date && iso === endOf(b) && overnight(b) }); continue; }
    if (only === 'shoot') continue;
    const d = editDaysOf(b).find(x => x.date === iso);
    if (d) out.push({ b, iso, edit: true, start: d.start || '', end: d.end || '' });
  }
  return out.sort((p, q) => p.start.localeCompare(q.start)); // as the month and the day list always sorted: no time first
}
// A time as minutes from the day's midnight; null when there is none.
const mins = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const overnight = b => { const s = mins(b.start), f = mins(b.end); return s != null && f != null && f <= s; };
// The stretch of the day an entry takes, as a calendar event of it does (endAfter in js/calendar.js): from its start to
// its finish, past midnight into the next morning when the finish is not after the start (an overnight shoot), an hour
// with no finish. null with no start: it belongs in the "All day" row.
const span = e => { if (e.tail) return { s: 0, f: mins(e.end) }; const s = mins(e.start); if (s == null) return null; let f = mins(e.end); if (f == null) f = s + 60; else if (f <= s) f += 1440; return { s, f }; };
const clock = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const tone = e => 'st-' + slugStatus(e.b.status) + (e.edit ? ' edit' : '');
const nameOf = e => [e.edit && [icon('cut'), ' '], e.b.title || 'Untitled booking'];
// What a screen reader hears for an entry: its times (a finish after midnight says so), its name, an edit day says so,
// and its stage.
function spoken(e) {
  const s = span(e), when = e.tail ? `Until ${e.end}, from the night before: ` : s ? `${e.start}${mins(e.end) != null ? ` to ${e.end}${s.f > 1440 ? ' the next day' : ''}` : ''} ` : '';
  return `${when}${e.b.title || 'Untitled booking'}${e.edit ? ', edit day' : ''} (${e.b.status || 'Enquiry'})`;
}
const openEntry = e => X.go({ view: 'booking', id: e.b.id, day: e.iso });

/* ------------------------------- the page while no booking is open ------------------------------- */
export function calendarView(ctx) {
  X = ctx;
  const { S, go } = X;
  if (!MODES.includes(S.mode)) S.mode = savedMode();
  if (!isoOk(S.day)) S.day = todayISO();
  if (!['', 'shoot', 'edit'].includes(S.only || '')) S.only = '';
  const mode = S.view === 'day' ? 'day' : S.mode, nav = NAV[mode], isDay = mode === 'day', squared = mode === 'month' || mode === 'two' || mode === 'week';
  const today = todayISO(), R = rangeOf(mode, S.day);
  XC.touchOutside(); XO = XC.outsideIndex(R.first, R.last);
  const title = mode === 'month' ? monthTitle(S.day) : isDay ? fmtLong(S.day) : rangeTitle(R.first, R.last);
  // ‹ › step by the length of the view; 0 is Today. Another month: the day in view becomes today when that is this
  // month, else its 1st. The new title is said aloud: the page is drawn again at every step.
  const step = n => {
    let day = todayISO();
    if (n && mode === 'month') { const c = monthStart(S.day), first = ymd(new Date(c.getFullYear(), c.getMonth() + n, 1)); day = first.slice(0, 7) === day.slice(0, 7) ? day : first; }
    else if (n) day = addDays(S.day, n * nav.days);
    go({ day }, { top: false });
    const to = rangeOf(mode, day);
    announce(isDay ? fmtLong(day) + (day === todayISO() ? ', today' : '') : mode === 'month' ? monthTitle(day) : rangeTitle(to.first, to.last));
  };
  const body = h('div', { class: 'bk-body' }, squared ? squares(mode, R, today, title) : timeGrid(mode, R, today));

  const views = h('div', { class: 'bk-views', role: 'group', 'aria-label': 'Calendar view' }, VIEWS.map(([id, label]) => h('button', {
    type: 'button', id: 'bk-view-' + id, class: 'bk-view' + (id === mode ? ' on' : ''), 'aria-pressed': String(id === mode),
    onclick: () => { saveMode(id); go({ view: 'month', mode: id }, { top: false }); }, // the one place the view is saved
  }, label)));
  showPressed(views);
  // The five buttons are one control: ← → move the focus between them (round from the last to the first).
  views.addEventListener('keydown', e => {
    const btns = [...views.querySelectorAll('.bk-view')], k = btns.indexOf(e.target), d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (k < 0 || !d || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    btns[(k + d + btns.length) % btns.length].focus();
  });
  const navEl = h('div', { class: 'cal-nav' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': nav.prev, onclick: () => step(-1) }, icon('back')),
    // The title and Today between the arrows: Today goes under the title where the two do not fit side by side.
    h('div', { class: 'cal-mid' },
      isDay ? h('h2', { class: 'cal-title', tabindex: '-1', 'data-view-head': '' }, title, S.day === today && h('span', { class: 'muted small' }, ' · today')) : h('div', { class: 'cal-title' }, title),
      h('button', { type: 'button', class: 'btn ghost small', 'aria-label': nav.today, onclick: () => step(0) }, 'Today')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': nav.next, onclick: () => step(1) }, icon('next')));
  const gridBody = !squared && body.querySelector('.bk-grid-body'), legend = gridBody ? sunLegend(R, Number(gridBody.dataset.to) > 1440) : null;
  const panel = h('section', { class: 'cal-panel box-dark bk-cal-panel', 'aria-label': 'Calendar' }, views, navEl, isDay && sunRow(S.day), body, legend, filters());
  swipe(panel, step); // the whole frame, so an empty view (a free day, three free days) can be swiped past as well
  return isDay ? dayFrame(panel, today) : monthFrame(mode, R, today, panel);
}

// Month, 2 weeks, Week and 3 days: the heading and its buttons, the tools for every shoot, the calendar, Next up.
function monthFrame(mode, R, today, panel) {
  const { S } = X;
  // + New starts on the first day of three; else on today when today is on screen, else on the first day shown.
  const newDate = mode === 'three' ? S.day : today >= R.first && today <= R.last ? today : R.first;
  return h('div', { class: `bk-month bk-home bk-calview bk-mode-${mode}` }, pageTop(newDate), panel, nextUp(today));
}
// The top of the Bookings page: its heading, + New (starting on `date`), and More: From template, the tools for every
// shoot and Add from a link (js/util.js moreButton). Over the calendar in every view chosen with the view buttons, Day included.
function pageTop(date) {
  const { go, can, spaceShown } = X;
  return [
    h('div', { class: 'page-head' },
      h('h1', null, 'Bookings'),
      h('div', { class: 'actions' },
        moreOr([
          { ico: icon('template', 'key'), label: 'From template', sub: 'A new booking filled in from a project template', onclick: () => X.fromTemplate(date) },
          X.pasteDate && { ico: icon('clipboard', 'key'), label: 'Paste a date', sub: 'Turn a date someone sent into a booking', onclick: () => X.pasteDate() },
          { ico: icon('pipeline', 'key'), label: 'Pipeline', sub: 'Every project by stage', onclick: () => openPipeline(b => go({ view: 'booking', id: b.id, day: b.date })) },
          { ico: icon('callsheet', 'key'), label: 'Call sheets', sub: 'Each shoot’s call sheet', onclick: () => openCallSheets(b => go({ view: 'callsheet', id: b.id, day: b.date })) },
          can('money') && { ico: icon('money', 'key'), label: 'Money', sub: 'Quotes and invoices', onclick: () => openMoney(b => go({ view: 'money', id: b.id, kind: b.invoice && !b.quote ? 'invoice' : 'quote', day: b.date })) },
          !spaceShown() && { ico: icon('chart', 'key'), label: 'Hours & statistics', sub: 'Hours worked, breaks and totals', onclick: () => openHoursSheet() },
          !spaceShown() && { ico: icon('cal-sync', 'key'), label: 'Calendar & email', sub: 'Sync with Google, Outlook or this device’s calendar', onclick: openCalendarSheet },
          // In a team: several bookings at once (js/org/bulk.js, B2), and bookings from a spreadsheet (js/org/import.js)
          spaceShown() && window.vdexTeam && { ico: icon('select', 'key'), label: 'Select several', sub: 'Archive, change status or add crew to many at once', fk: 'bk-bulk', onclick: () => import('./org/bulk.js').then(m => m.bookingsSheet(window.vdexTeam.team)).catch(e => toast('Could not open that: ' + (e.message || e))) },
          spaceShown() && window.vdexTeam && { ico: icon('table', 'key'), label: 'Import from a spreadsheet', sub: 'Bookings from a CSV or Excel file', fk: 'bk-import', onclick: () => import('./org/import.js').then(m => m.sheet(window.vdexTeam.team, 'bookings')).catch(e => toast('Could not open that: ' + (e.message || e))) },
          spaceShown() && window.vdexTeam && { ico: icon('template', 'key'), label: 'From a team template', sub: 'A new booking from one of the team’s templates', fk: 'bk-ttpl', onclick: () => import('./org/templates.js').then(m => m.pickNew(window.vdexTeam.team, date)).catch(e => toast('Could not open that: ' + (e.message || e))) }, // (B4a, idea 13)
          { ico: icon('cal-in', 'key'), label: 'Outside calendars', sub: 'Show your Google, Outlook or iCloud calendars here', fk: 'bk-xc', onclick: () => XC.openOutsideCalendars() },
          // A booking someone shared (their "Share with crew" link), pasted or scanned: for the desktop and iPhone apps, which a link cannot open.
          { ico: icon('link', 'key'), label: 'Add from a link', sub: 'A booking someone shared with you from Vdex', onclick: () => import('./share-add.js').then(m => m.openAddFromLink()).catch(e => toast('Could not open that: ' + (e.message || e))) },
        ], { name: 'More booking tools', fk: 'bk-more' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => X.newBooking(date) }, '+ New'))),
  ];
}

// One day: the calendar's frame with the day's forecast and sun over its hours, then the day's bookings as cards. A day
// opened from a square (or a day's name, Back from a booking, the search) is headed by Back, to the view it came from;
// Day as the view chosen with the buttons is the Bookings page itself: its heading and tools on top, Next up below.
function dayFrame(panel, today) {
  const { S, go } = X, only = S.only, chosen = S.view !== 'day';
  const list = bookingsOn(S.day).filter(b => (only === 'shoot' ? covers(b, S.day) : only === 'edit' ? !covers(b, S.day) : true));
  const hidden = only && !list.length && bookingsOn(S.day).length;
  return h('div', { class: 'bk-dayview bk-calview bk-mode-day' + (chosen ? ' bk-home bk-day-chosen' : '') },
    chosen ? pageTop(S.day) : h('div', { class: 'page-head' },
      backBtn('Calendar', () => go({ view: 'month' })),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => X.fromTemplate(S.day) }, icon('template'), ' From template'), h('button', { class: 'btn primary', type: 'button', onclick: () => X.newBooking(S.day) }, '+ New'))),
    panel,
    h('h3', { class: 'bk-day-head' }, only ? `On this day (${only === 'edit' ? 'edit days' : 'shoot days'})` : 'On this day'),
    list.length
      ? h('div', { class: 'list' }, list.map(b => X.bookingCard(b, () => go({ view: 'booking', id: b.id }), false, S.day)))
      : hidden ? empty(only === 'edit' ? 'No edit days on this day.' : 'No shoot days on this day.', h('button', { class: 'btn ghost', type: 'button', id: 'bk-only-clear', onclick: () => go({ only: '' }, { top: false }) }, 'Show all'))
        : empty('No bookings on this day.', h('button', { class: 'btn primary', type: 'button', onclick: () => X.newBooking(S.day) }, 'Add one')),
    chosen && nextUp(today));
}

// The Day's sun line (rise, set, golden hour) and its forecast, for the place the grid's shading is drawn for.
function sunRow(iso) {
  const p = sunPlace(iso);
  if (!p.loc) return null;
  return [h('div', { class: 'sunline muted' }, X.sunText(iso, p.b)), forecastLine(p.loc, iso)];
}

// Next up, under the calendar: the next date that matters for each booking, soonest first. With a chip on, only that
// kind: the next shoot days, or the next edit days (each card then says it is an edit day, with its times).
function nextUp(today) {
  const { go } = X, only = X.S.only;
  const nextEdit = b => (editDaysOf(b).find(d => d.date >= today && !covers(b, d.date)) || {}).date;
  const nextOf = b => (only === 'edit' ? nextEdit(b) : only === 'shoot' || endOf(b) >= today ? b.date : nextEdit(b) || b.date);
  const upcoming = db.bookings.filter(b => b && isoOk(b.date) && b.status !== 'Cancelled' && (only === 'edit' ? !!nextEdit(b) : only === 'shoot' ? endOf(b) >= today : endOf(b) >= today || editDaysOf(b).some(d => d.date >= today)))
    .sort((a, b) => (nextOf(a) + (a.start || '')).localeCompare(nextOf(b) + (b.start || ''))).slice(0, 4);
  return [
    h('h3', { class: 'bk-next-head' }, only ? `Next up (${only === 'edit' ? 'edit days' : 'shoot days'})` : 'Next up'),
    upcoming.length
      ? h('div', { class: 'list' }, upcoming.map(b => X.bookingCard(b, () => go({ view: 'booking', id: b.id, day: nextOf(b) }), true, only === 'edit' || endOf(b) < today ? nextOf(b) : null)))
      : empty(only === 'edit' ? 'No edit days coming up. Add them to a booking with Edit → Edit days.' : only === 'shoot' ? 'No shoots coming up.' : 'Nothing upcoming. Tap a date or “+ New” to add a booking.'),
  ];
}

// The filter chips, at the foot of the calendar: everything, the shoot days only, or the edit days only. They apply to
// every view, the day's list and Next up. Each has an id, so the focus comes back to it after the redraw a tap causes,
// and the chip stays where it was on screen while the calendar above it grows or shrinks.
function filters() {
  const { S } = X;
  const chip = (v, ...label) => h('button', { type: 'button', class: 'chip' + ((S.only || '') === v ? ' on' : ''), id: 'bk-only-' + (v || 'all'), 'aria-pressed': String((S.only || '') === v), onclick: () => keepPlace('bk-only-' + (v || 'all'), () => X.go({ only: v }, { top: false })) }, label);
  return h('div', { class: 'chips bk-filters', role: 'group', 'aria-label': 'Show' }, chip('', 'All'), chip('shoot', icon('shoot'), ' Shoot days'), chip('edit', icon('cut'), ' Edit days'));
}
function keepPlace(id, fn) {
  const was = document.getElementById(id), y = was && was.getBoundingClientRect().top;
  fn();
  const now = document.getElementById(id);
  if (now && y != null) { const dy = now.getBoundingClientRect().top - y; if (Math.abs(dy) >= 1) window.scrollBy(0, dy); }
}

// The row of view buttons scrolls sideways inside itself on a narrow phone with large text. Once it is on the page, the
// pressed button is brought into sight by moving the row (scrollIntoView would move the page).
function showPressed(row) {
  queueMicrotask(() => {
    const on = row.isConnected && row.querySelector('.on');
    if (!on || row.scrollWidth <= row.clientWidth) return;
    const r = row.getBoundingClientRect(), b = on.getBoundingClientRect();
    if (b.left < r.left) row.scrollLeft -= r.left - b.left + 6;
    else if (b.right > r.right) row.scrollLeft += b.right - r.right + 6;
  });
}

// Swipe a view left or right for what comes next or came before (a scroll up or down is left alone). The rows of view
// buttons and chips are left alone too: the first scrolls sideways on a narrow phone.
function swipe(el, step) {
  let x = null, y = 0, at = 0;
  el.addEventListener('pointerdown', e => { if (e.button === 0 && !(e.target.closest && e.target.closest('.bk-views, .bk-filters'))) { x = e.clientX; y = e.clientY; } });
  el.addEventListener('pointerup', e => {
    if (x == null) return;
    const dx = e.clientX - x, dy = e.clientY - y; x = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) { at = Date.now(); setTimeout(() => step(dx < 0 ? 1 : -1), 0); }
  });
  el.addEventListener('pointercancel', () => { x = null; });
  el.addEventListener('click', e => { if (Date.now() - at < 500) { e.stopPropagation(); e.preventDefault(); } }, true); // the tap that ends a swipe opens nothing
}

// A day opened from a square or a day's name: its heading takes the focus, so a keyboard or a screen reader goes on
// from the day it chose (the square it pressed is gone).
function openDay(iso) {
  X.go({ view: 'day', day: iso });
  const head = document.querySelector('#page [data-view-head]'), at = document.activeElement;
  if (head && (!at || at === document.body)) head.focus({ preventScroll: true });
}

/* ------------------------------- month, two weeks and the week: day squares ------------------------------- */
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function squares(mode, R, today, title) {
  const tall = mode !== 'month', cells = [];
  const lead = tall ? 0 : (parseISO(R.first).getDay() + 6) % 7; // Monday first
  for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'day blank', 'aria-hidden': 'true' }));
  for (const iso of R.days) cells.push(dayCell(iso, today, { tall, lines: mode === 'week' ? 6 : tall ? 3 : 2, named: tall && iso === R.first }));
  const grid = h('div', { class: 'cal' + (mode === 'two' ? ' bk-cal-two' : mode === 'week' ? ' bk-cal-week' : ''), role: 'group', 'aria-label': title },
    WEEKDAYS.map(w => h('div', { class: 'wd', 'aria-hidden': 'true' }, w)), cells);
  arrowKeys(grid, mode, R);
  return grid;
}
// A day square: its number, a line for each booking (on a phone, the month has a dot each instead), "+N" for the rest.
// tall: a square of the two weeks or the week, with each booking's time and name on every screen; named: its number
// also says the month (the first square, and a 1st).
function dayCell(iso, today, { tall = false, lines = 2, named = false } = {}) {
  const list = entriesOn(iso), d = parseISO(iso), edit = list.some(e => e.edit), xs = XO.get(iso) || [];
  const mini = e => h('span', { class: 'mini ' + tone(e) }, tall ? [e.start && h('span', { class: 'bk-mini-time' }, e.tail ? `–${e.end}` : e.start), h('span', { class: 'bk-mini-name' }, nameOf(e))] : nameOf(e));
  // An outside event: a grey line with its calendar's colour at the side, after the bookings, in the room they leave.
  const xMini = x => h('span', { class: 'mini bk-xc' + (x.ev.free ? ' free' : ''), style: `--xc:${XC.colourOf(x.ev)}` }, tall ? [!x.all && x.s > 0 && h('span', { class: 'bk-mini-time' }, clock(x.s)), h('span', { class: 'bk-mini-name' }, x.ev.title || 'Busy')] : x.ev.title || 'Busy');
  const xRoom = Math.max(0, lines - list.length), all = list.length + xs.length, drawn = Math.min(list.length, lines) + Math.min(xs.length, xRoom);
  const label = `${fmtLong(iso)}${iso === today ? ', today' : ''}, ${plural(list.length, 'booking')}${edit ? ', edit day' : ''}${list.length ? ': ' + list.map(spoken).join('; ') : ''}${xs.length ? `; ${plural(xs.length, 'outside event')}: ${xs.map(xSpoken).join('; ')}` : ''}`;
  // The id is the square's name across a redraw (js/util.js redrawKeeping gives the focus back by id): a change from
  // elsewhere, or a chip, leaves the focus on the same day.
  return h('button', {
    type: 'button', id: 'bk-sq-' + iso, 'data-date': iso, 'aria-label': label, 'aria-current': iso === today ? 'date' : null,
    class: 'day' + (tall ? ' bk-day-tall' : '') + (iso === today ? ' today' : '') + (list.length ? ' has' : '') + (list.length && list.every(e => e.edit) ? ' edit-day' : ''),
    onclick: () => openDay(iso),
  },
    h('span', { class: 'num' }, tall && (named || d.getDate() === 1) ? monthDay(d) : d.getDate()),
    all > 0 && h('span', { class: 'bk-minis' }, list.slice(0, lines).map(mini), xs.slice(0, xRoom).map(xMini), all > drawn && h('span', { class: 'more' }, `+${all - drawn}`, h('span', { class: 'bk-more-word' }, ' more'))),
    !tall && all > 0 && h('span', { class: 'dots', 'aria-hidden': 'true' }, list.slice(0, 4).map(e => h('i', { class: tone(e) })), xs.slice(0, Math.max(0, 4 - list.length)).map(x => h('i', { class: 'bk-xc', style: `--xc:${XC.colourOf(x.ev)}` }))));
}
// Arrow keys move between days (up and down by a week). Past the edge of the month the month follows; past the edge of
// the two weeks or the week they step as ‹ › do, and the focus lands on the day headed for.
function arrowKeys(grid, mode, R) {
  grid.addEventListener('keydown', e => {
    const cell = e.target.closest && e.target.closest('[data-date]');
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!cell || !step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const iso = addDays(cell.dataset.date, step);
    if (mode !== 'month') { if (iso < R.first || iso > R.last) X.go({ day: addDays(X.S.day, (iso < R.first ? -1 : 1) * NAV[mode].days) }, { top: false }); }
    else if (iso.slice(0, 7) !== cell.dataset.date.slice(0, 7)) X.go({ day: iso }, { top: false });
    const next = document.querySelector(`#page [data-date="${iso}"]`);
    if (next) next.focus();
  });
}

/* ------------------------------- three days and one day: the time grid ------------------------------- */
const WORKDAY = [7 * 60, 19 * 60]; // the hours shown when nothing asks for more: 07:00 to 19:00
const MIN_BLOCK = 24;               // px: a block in three days is never shorter, so its name can be read and tapped
// px: a block in the Day view is never shorter than a button (var(--hit), which grows with Button size).
const hitPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hit')) || 44;
const px = n => Math.round(n * 100) / 100;

function timeGrid(mode, R, today) {
  const one = mode === 'day', hh = one ? 48 : 40; // px an hour
  // The morning an overnight shoot's last night ends is drawn on the night before where that is on screen (its +1 hours).
  const cols = R.days.map(iso => ({ iso, list: entriesOn(iso).filter(e => !(e.tail && R.days.includes(addDays(iso, -1)))) }));
  const timed = cols.flatMap(c => c.list.filter(e => span(e)));
  const loose = cols.flatMap(c => c.list.filter(e => !span(e)));
  // Outside events: a timed one on the hours of each of its days (cut at midnight), a whole-day one in the "All day" row.
  for (const c of cols) { const xs = XO.get(c.iso) || []; c.xt = xs.filter(x => !x.all); c.xa = xs.filter(x => x.all); }
  const xAny = [], xSeen = new Map();
  cols.forEach((c, at) => c.xa.forEach(x => { const it = xSeen.get(x.ev); if (it && it.c1 === at - 1) it.c1 = at; else { const n = { x, c0: at, c1: at }; xSeen.set(x.ev, n); xAny.push(n); } }));
  const heads = !one && h('div', { class: 'bk-grid-heads' }, h('span', { 'aria-hidden': 'true' }), R.days.map(iso => h('button', {
    type: 'button', class: 'bk-grid-head' + (iso === today ? ' today' : ''), id: 'bk-gh-' + iso, 'data-date': iso, 'aria-current': iso === today ? 'date' : null,
    'aria-label': `${fmtLong(iso)}${iso === today ? ', today' : ''}, ${plural(entriesOn(iso).length, 'booking')}${(XO.get(iso) || []).length ? `, ${plural(XO.get(iso).length, 'outside event')}` : ''}. Open the day`, onclick: () => openDay(iso),
  }, dayShort(iso))));
  const frame = (...rows) => h('div', { class: 'bk-grid', style: `--n:${R.days.length};--hh:${hh}px` }, heads, rows);
  const any = (loose.length > 0 || xAny.length > 0) && anyRow(loose, R, one, xAny);
  // With nothing booked, or nothing with a time yet, the working day's hours are drawn all the same, with the sun on
  // them: a free day is where a shoot is planned. Under three free days a line says so (a free Day's list says it).
  const note = !timed.length && !loose.length ? !one && h('p', { class: 'muted small bk-none' }, X.S.only ? `No ${X.S.only === 'edit' ? 'edit' : 'shoot'} days on these three days.` : 'Nothing booked on these three days.')
    : !timed.length && h('p', { class: 'muted small bk-grid-note' }, 'No times set yet: a booking shows on the hours once it has a start time.');

  // The hours fit what is on: the working day, widened to the hour the earliest booking starts in and to the first full
  // hour at or after the latest finish (the next morning, for an overnight shoot). Every day of the grid shares them.
  let [from, to] = WORKDAY;
  for (const e of timed) { const s = span(e); from = Math.min(from, Math.floor(s.s / 60) * 60); to = Math.max(to, Math.ceil(s.f / 60) * 60); }
  for (const c of cols) for (const x of c.xt) { from = Math.min(from, Math.floor(x.s / 60) * 60); to = Math.max(to, Math.min(1440, Math.ceil(x.f / 60) * 60)); }
  const height = (to - from) / 60 * hh;
  const hours = h('div', { class: 'bk-hours', 'aria-hidden': 'true' }, Array.from({ length: (to - from) / 60 }, (_, i) => {
    const m = from + i * 60;
    return h('span', { class: 'bk-hour', style: `top:${i * hh}px` }, clock(m), m >= 1440 && h('small', { class: 'bk-next', title: 'After midnight: the next morning' }, '+1'));
  }));
  const least = one ? Math.max(MIN_BLOCK, hitPx()) : MIN_BLOCK;
  const column = ({ iso, list, xt }) => {
    const place = (s, f) => { const tall = Math.max(least, (f - s) / 60 * hh); return { top: Math.min((s - from) / 60 * hh, height - tall), tall }; }; // a short block at the very end stays inside the grid
    const items = [...list.filter(e => span(e)).map(e => { const s = span(e); return { e, ...place(s.s, s.f) }; }), ...xt.map(x => ({ x, ...place(x.s, x.f) }))];
    lanes(items);
    return h('div', { class: 'bk-col' + (iso === today ? ' today' : ''), 'data-day': iso, role: 'group', 'aria-label': fmtLong(iso) + (iso === today ? ', today' : '') },
      sunShade(iso, from, to, hh), items.map(it => (it.x ? xBlock(it, iso) : block(it, one))));
  };
  return [frame(any, h('div', { class: 'bk-grid-body', style: `height:${height}px`, 'data-from': from, 'data-to': to }, hours, cols.map(column))), note];
}
// Blocks that overlap sit side by side: each takes the first free lane, and each run of overlapping blocks is as wide as
// its own number of lanes; then each block widens to the right over the lanes that hold nothing at its height.
function lanes(items) {
  let run = [], runEnd = 0;
  const meet = (p, q) => p.top < q.top + q.tall - 0.01 && q.top < p.top + p.tall - 0.01;
  const lay = () => {
    const ends = [];
    for (const it of run) { let k = ends.findIndex(end => end <= it.top + 0.01); if (k < 0) k = ends.length; ends[k] = it.top + it.tall; it.lane = k; }
    for (const it of run) { it.lanes = ends.length; it.span = 1; while (it.lane + it.span < ends.length && !run.some(o => o.lane === it.lane + it.span && meet(it, o))) it.span++; }
    run = [];
  };
  for (const it of [...items].sort((p, q) => p.top - q.top)) {
    if (run.length && it.top + 0.01 >= runEnd) lay();
    runEnd = run.length ? Math.max(runEnd, it.top + it.tall) : it.top + it.tall;
    run.push(it);
  }
  lay();
}
// A booking at its time: its name, then its times (and in the Day view where it is); an edit day in the edit colour.
function block({ e, top, tall, lane, lanes: n, span: w = 1 }, one) {
  const b = e.b, s = span(e), where = one && !e.edit && String(b.address || '').split('\n')[0].trim();
  const style = `top:${px(top)}px;height:${px(tall)}px;left:calc(${px(lane * 100 / n)}% + 1px);width:calc(${px(w * 100 / n)}% - 2px)`;
  const el = h('button', { type: 'button', class: `bk-block ${tone(e)}` + (n / w > (one ? 6 : 3) ? ' bk-block-slim' : ''), id: `bk-ev-${b.id}-${e.iso}`, 'data-id': b.id, style, title: 'Tap to open; press and hold to delete',
    onclick: () => { if (!wasHeld(el)) openEntry(e); } },
    h('span', { class: 'bk-block-in', 'aria-hidden': 'true' },
      h('strong', { class: 'bk-block-title' }, nameOf(e)),
      h('span', { class: 'bk-block-sub' }, e.tail ? `…–${e.end}` : [e.start, mins(e.end) != null && h('span', { class: 'bk-block-end' }, `–${e.end}`, s.f > 1440 && h('small', { class: 'bk-next' }, ' +1'))], where && h('span', { class: 'bk-block-where' }, ` · ${where}`))),
    h('span', { class: 'sr-only' }, spoken(e) + (where ? `, ${where}` : '')));
  return X.holdToDelete(el, b);
}
// An outside event at its time: grey, read-only, its calendar's colour at the side; a tap shows it.
function xBlock({ x, top, tall, lane, lanes: n, span: w = 1 }, iso) {
  const style = `--xc:${XC.colourOf(x.ev)};top:${px(top)}px;height:${px(tall)}px;left:calc(${px(lane * 100 / n)}% + 1px);width:calc(${px(w * 100 / n)}% - 2px)`;
  return h('button', { type: 'button', class: 'bk-block bk-xc' + (x.ev.free ? ' free' : '') + (n / w > 3 ? ' bk-block-slim' : ''), 'data-xc': x.ev.cal, 'data-day': iso, style, title: `${XC.nameOf(x.ev)}: tap to see it`, onclick: () => xOpen(x.ev) },
    h('span', { class: 'bk-block-in', 'aria-hidden': 'true' }, h('strong', { class: 'bk-block-title' }, x.ev.title || 'Busy'), h('span', { class: 'bk-block-sub' }, `${clock(x.s)}–${clock(x.f % 1440)}`)),
    h('span', { class: 'sr-only' }, xSpoken(x)));
}
// The "All day" row: a pill for each booking with no time on the days shown: one across all its days for a shoot over
// several days, one a day for an edit day.
function anyRow(loose, R, one, xAny = []) {
  const items = [], byKey = new Map();
  for (const e of loose) {
    const at = R.days.indexOf(e.iso), key = e.edit ? `${e.b.id}:${e.iso}` : e.b.id, it = byKey.get(key);
    if (it) { it.c1 = Math.max(it.c1, at); continue; }
    const n = { e, c0: at, c1: at, before: !e.edit && e.b.date < R.first, after: !e.edit && endOf(e.b) > R.last };
    byKey.set(key, n); items.push(n);
  }
  items.sort((p, q) => p.c0 - q.c0 || (q.c1 - q.c0) - (p.c1 - p.c0));
  const pill = ({ e, c0, c1, before, after }) => {
    const b = e.b, multi = !e.edit && endOf(b) > b.date, days = multi ? `${fmtLong(b.date)} to ${fmtLong(endOf(b))}` : one ? '' : fmtLong(e.iso);
    const el = h('button', { type: 'button', class: `bk-ev-any ${tone(e)}` + (before ? ' bk-any-from' : '') + (after ? ' bk-any-on' : ''), id: `bk-ev-${b.id}-${e.edit ? e.iso : 'any'}`, 'data-id': b.id,
      style: `grid-column:${c0 + 1} / ${c1 + 2}`, title: 'Tap to open; press and hold to delete', onclick: () => { if (!wasHeld(el)) openEntry(e); } },
      h('span', { class: 'bk-any-text', 'aria-hidden': 'true' }, nameOf(e), one && multi && ` · to ${fmtShort(endOf(b))}`),
      h('span', { class: 'sr-only' }, [spoken(e), days].filter(Boolean).join(', ')));
    return X.holdToDelete(el, b);
  };
  const xPill = ({ x, c0, c1 }) => h('button', { type: 'button', class: 'bk-ev-any bk-xc' + (x.ev.free ? ' free' : ''), 'data-xc': x.ev.cal, style: `--xc:${XC.colourOf(x.ev)};grid-column:${c0 + 1} / ${c1 + 2}`, title: `${XC.nameOf(x.ev)}: tap to see it`, onclick: () => xOpen(x.ev) },
    h('span', { class: 'bk-any-text', 'aria-hidden': 'true' }, x.ev.title || 'Busy'), h('span', { class: 'sr-only' }, xSpoken(x)));
  return h('div', { class: 'bk-any', role: 'group', 'aria-label': 'All day' }, h('span', { class: 'bk-any-label', 'aria-hidden': 'true' }, 'all day'), h('div', { class: 'bk-any-pills' }, items.map(pill), xAny.map(xPill)));
}

/* ------------------------------- the sun over the hours ------------------------------- */
// Where the sun is reckoned for a day: the venue of a shoot that day (its place on the map), else the place the sun
// line has always fallen back to (the location saved on this device, Settings → Field tool defaults); with neither,
// no shading. b: the booking whose venue it is, for the sun line's words.
function sunPlace(iso) {
  const b = bookingsOn(iso).find(x => covers(x, iso) && (locationFor(x) || {}).venue) || null;
  return { b, loc: locationFor(b) };
}
// A venue plainly on another clock than this device: the sun's times there do not line up with the bookings' times
// (as the sun line says, naming the zone), so its hours are not shaded.
const otherClock = (iso, loc) => !!(loc && loc.venue && sunClock(new Date(parseISO(iso).getTime() + 12 * 36e5), loc.lon).far);
// The day's light as stretches of minutes from its midnight, on into the next morning when the grid runs past
// midnight: dark (the sun under the horizon) and golden hour as Vdex has always named it (the Field page's Light, the
// sun line's times): from sunrise until the sun is 6° up, and from when it sinks under 6° until sunset. Minutes by the
// clock, as the grid's hours and the bookings' times are: on the two days a year the clocks change, time elapsed since
// midnight would put the sun an hour out.
export function sunBands(iso, loc, until = 1440) {
  const base = parseISO(iso).getTime(), out = [];
  const at = x => (x instanceof Date && !isNaN(x) ? Math.round((new Date(x.getFullYear(), x.getMonth(), x.getDate()) - base) / 864e5) * 1440 + x.getHours() * 60 + x.getMinutes() + x.getSeconds() / 60 : null);
  for (let k = 0; k * 1440 < until; k++) {
    const day = addDays(iso, k), d0 = k * 1440, d1 = (k + 1) * 1440, noon = new Date(parseISO(day).getTime() + 12 * 36e5);
    const t = getTimes(noon, loc.lat, loc.lon), rise = at(t.sunrise), set = at(t.sunset);
    if (rise == null || set == null) { if (getPosition(noon, loc.lat, loc.lon).altitude < 0) out.push(['dark', d0, d1]); continue; } // the polar night is dark all day; the midnight sun is never shaded
    out.push(['dark', d0, rise], ['dark', set, d1]);
    const gEnd = at(t.goldenHourEnd), gFrom = at(t.goldenHour);
    if (gEnd == null || gFrom == null || gEnd >= gFrom) out.push(['gold', rise, set]); // a winter's day the sun never climbs 6°: golden all day
    else out.push(['gold', rise, gEnd], ['gold', gFrom, set]);
  }
  return out;
}
function sunShade(iso, from, to, hh) {
  const { loc } = sunPlace(iso);
  if (!loc || otherClock(iso, loc)) return null;
  return sunBands(iso, loc, to).map(([kind, a, b]) => { const s = Math.max(a, from), f = Math.min(b, to); return f - s >= 1 && h('div', { class: 'bk-sun bk-sun-' + kind, 'aria-hidden': 'true', style: `top:${px((s - from) / 60 * hh)}px;height:${px((f - s) / 60 * hh)}px` }); });
}
// Days named in a sentence: "Fri, 4 Dec and Sat, 5 Dec"; three with semicolons, as a date can hold a comma.
const daysList = ps => { const n = ps.map(p => fmtShort(p.iso)); return n.length < 3 ? n.join(' and ') : `${n.slice(0, -1).join('; ')} and ${n[n.length - 1]}`; };
// The shading in words, under the grid: what each tint is, whose sun it is, and what "+1" on an hour means.
function sunLegend(R, past) {
  const places = R.days.map(iso => ({ iso, ...sunPlace(iso) })), shaded = places.filter(p => p.loc && !otherClock(p.iso, p.loc)), far = places.filter(p => otherClock(p.iso, p.loc)), none = places.filter(p => !p.loc);
  const venue = p => { const v = p.b && p.b.venueId && db.venues.find(x => x.id === p.b.venueId); return v ? v.name : 'the venue'; };
  const whose = shaded.length === 0 ? '' : R.days.length === 1 ? (shaded[0].loc.venue ? `Sun at ${venue(shaded[0])}.` : 'Sun at your saved location.')
    : shaded.every(p => !p.loc.venue) ? 'Sun at your saved location.' : 'Sun at each day’s venue, or your saved location.';
  return h('div', { class: 'bk-sun-legend muted small' },
    shaded.length > 0 && [h('span', null, h('i', { class: 'bk-swatch bk-sun-gold', 'aria-hidden': 'true' }), ' Golden hour'), h('span', null, h('i', { class: 'bk-swatch bk-sun-dark', 'aria-hidden': 'true' }), ' Sun down'), h('span', null, whose)],
    far.length > 0 && h('span', null, `No sun shading ${R.days.length === 1 ? 'here' : 'on ' + daysList(far)}: the venue is on another clock.`),
    !shaded.length && !far.length && h('span', null, 'No sun shading: no place to reckon it for. Pin the venue on its map, or set your location in Settings → Field tool defaults.'),
    none.length > 0 && (shaded.length > 0 || far.length > 0) && h('span', null, `No sun shading on ${daysList(none)}: no venue pinned on its map, and no location saved.`),
    past && h('span', null, h('b', null, '+1'), ' after midnight: the next morning.'));
}
