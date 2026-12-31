// Outside calendars (1.7.10): the person's other calendars (Google, Outlook, iCloud, any calendar with an .ics or
// webcal:// link, and on the iPhone the calendars already on the phone) shown on Vdex's calendar as grey, read-only
// "busy" blocks, each in a colour of its own, so a booking that clashes with them says so. Vdex never writes to them.
// Fetched with the calendar (js/bookings-cal.js), apart from the start-up modules; the calendar file reader
// (js/ical.js) is fetched only when a calendar is read.
//
// Where a calendar is fetched from:
//  - the desktop app: by the app itself (vdexDesktop.fetchCalendar, desktop/ical-fetch.js), from any https site;
//  - the iPhone app: by the phone itself (native.http: Capacitor's own HTTP, no plugin to add), from any https site;
//  - the website and the Android app (a page of the website): browsers cannot read Google's, Outlook's or iCloud's
//    calendar files (no CORS), so Vdex's own server fetches it and passes it straight back, keeping nothing
//    (POST /ical, cloudflare/ical.mjs): from the calendar services it lists only.
//
// What is kept, on this device only (never in the database, so never in a backup, the cloud copy, a team's sync, a
// shared link or a feedback email; Erase all data removes both):
//   logi-xcal     the list: [{ id, kind: 'link' | 'phone', name, url (the secret link: like a password to that
//                 calendar), phone (the phone calendar's id), colour, on, at, n, err, errAt }]; sealed in the app
//                 lock's encrypted vault with the other secret links (js/lock.js SEALED) whenever Vdex is locked or
//                 hidden, when nothing is written here (L() reads it again, and saves what waited, once it is back)
//   logi-xcal-ev  the events last read from each, for drawing them at once and offline: { [id]: { at, ev: [[uid,
//                 title, allDay, s, e, loc, desc, free], …] } }, kept under about 600 000 characters, descriptions cut to 500 (a
//                 work calendar of long meeting invitations must never crowd the bookings out of the browser's few MB;
//                 the full text is read again on opening), and taken off the disk when the browser refuses it.
//                 With a PIN it is taken off the disk whenever Vdex is locked or hidden (js/lock.js DROPPED: too big
//                 to keep in the vault, and read again in a moment); a window that still has them writes them back
//                 once it is unlocked, and a start reads again each calendar it has no events for
import { h, sheet, toast, parseISO, ymd, fmtLong, fmtShort, pad } from './util.js';
import * as native from './native.js';
import { endOf, isSealed } from './store.js';
import { phoneLink } from './calendar.js';
import * as U from './util.js';
const icon = U.icon || ((name, key) => { const at = h('span'); import('./icons.js').then(m => at.replaceWith(m.icon(name, key)), () => {}); return at; }); // as in js/bookings-cal.js, which needs this file for the first page

const KEY = 'logi-xcal', CACHE = 'logi-xcal-ev', CAP = 6e5, DESC = 500, DAY = 864e5;
const BACK = 60 * DAY, AHEAD = 400 * DAY;     // the window of events kept: 60 days back, 400 ahead
const OFTEN = 15 * 60e3, SOON = 2 * 60e3;      // read again every 15 minutes while open; on opening or coming back, after 2
// The colours: mid tones that read as a stripe and a tint on the dark and the light card alike (each block's words are
// the page's own text colour).
export const COLOURS = [['#4f8fe6', 'Blue'], ['#2fa37a', 'Green'], ['#d9822b', 'Orange'], ['#c2549d', 'Pink'], ['#8a6fd1', 'Purple'], ['#2aa3b8', 'Teal'], ['#a89a2c', 'Olive'], ['#8a8f98', 'Grey']];
const colourOk = c => COLOURS.some(x => x[0] === c);

/* ------------------------------- the list, kept on this device ------------------------------- */
const read = (k, fallback) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch { return fallback; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
// Only a colour of the list is ever drawn (it goes into a style), whatever the storage holds.
const listOf = raw => { let v = null; try { v = JSON.parse(raw); } catch { /* damaged */ } return Array.isArray(v) ? v.filter(c => c && typeof c.id === 'string' && (c.kind === 'phone' ? typeof c.phone === 'string' : typeof c.url === 'string')).map(c => (colourOk(c.colour) ? c : { ...c, colour: COLOURS[7][0] })) : []; };
const rawList = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
// The list as kept: listRaw is the text last read or written. While the lock has sealed it away (store.isSealed) the
// one in memory carries on and nothing is written in plain; once it is back, what waited is saved, and a list changed
// meanwhile in another tab is taken.
let list = [], listRaw, waiting = false, wasSealed = false;
const L = () => {
  if (isSealed()) { wasSealed = true; return list; }
  if (waiting) { waiting = false; wasSealed = false; saveList(); saveEvents(); return list; }
  const raw = rawList();
  if (raw !== listRaw) { listRaw = raw; list = listOf(raw); held = events || held; events = null; memo = null; version++; }
  if (wasSealed) { wasSealed = false; if (events && events.size) saveEvents(); } // the lock took the events off the disk: put back what this window has
  return list;
};
const sealedNow = () => (isSealed() ? (waiting = true) : false);
// The lock's vault follows (vdex-secrets): its copy then holds the list as it is, so closing Vdex seals at once.
function saveList() { if (sealedNow()) return; write(KEY, list.length ? list : null); listRaw = rawList(); try { dispatchEvent(new Event('vdex-secrets')); } catch { /* no page */ } } // what the disk took: a write it refused keeps the list in memory
export const calendars = () => L().map(c => ({ ...c }));
const byId = id => list.find(c => c.id === id);
const subs = new Set();
let version = 0;
const changed = () => { version++; memo = null; subs.forEach(fn => { try { fn(); } catch { /* a listener's own trouble */ } }); };
export const onOutside = fn => { subs.add(fn); return () => subs.delete(fn); };

// The events, by calendar: read from logi-xcal-ev the first time they are wanted.
let events = null; // Map id → [{ id, cal, uid, title, allDay, s, e, loc, desc, free }]
// What this window held when another window changed the list: a calendar the disk has no events for (over the size
// kept, or the other window's copy was smaller) keeps this window's, rather than being read again at once (and the
// other window then doing the same: a read a minute for as long as both are open).
let held = null;
const unpack = (cal, a) => ({ cal, uid: a[0], title: a[1], allDay: !!a[2], s: a[3], e: a[4], loc: a[5] || '', desc: a[6] || '', free: !!a[7] });
const pack = x => [x.uid, x.title, x.allDay ? 1 : 0, x.s, x.e, x.loc, x.desc, x.free ? 1 : 0];
function allEvents() {
  const cals = L(); // first: a list read again drops the events read for the old one
  if (events) return events;
  events = new Map();
  const c = read(CACHE, {});
  for (const cal of cals) { const got = c && c[cal.id]; if (got && Array.isArray(got.ev)) events.set(cal.id, got.ev.filter(Array.isArray).map(a => unpack(cal.id, a))); else if (held && held.has(cal.id)) events.set(cal.id, held.get(cal.id)); }
  held = null;
  return events;
}
// Kept under CAP: long descriptions are cut, then (rarely) a calendar's events are kept for this visit only.
function saveEvents() {
  if (sealedNow()) return;
  const out = {};
  for (const [id, evs] of allEvents()) if (byId(id)) out[id] = { at: byId(id).at || 0, ev: evs.map(pack) }; // only the calendars still on the list (one removed mid-read is not)
  for (const v of Object.values(out)) for (const a of v.ev) if (a[6] && a[6].length > DESC) a[6] = a[6].slice(0, DESC) + '…';
  let text = JSON.stringify(out);
  if (text.length > CAP) { for (const v of Object.values(out)) for (const a of v.ev) if (a[6]) a[6] = ''; text = JSON.stringify(out); }
  while (text.length > CAP) { const big = Object.keys(out).sort((a, b) => out[b].ev.length - out[a].ev.length)[0]; if (!big) break; delete out[big]; text = JSON.stringify(out); }
  try { if (Object.keys(out).length) localStorage.setItem(CACHE, text); else localStorage.removeItem(CACHE); } catch { try { localStorage.removeItem(CACHE); } catch { /* none to free */ } } // full: this visit only, and the old copy goes, leaving its room to the bookings
}

/* ------------------------------- days ------------------------------- */
const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return ymd(d); };
const midnight = iso => parseISO(iso).getTime();
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const mins = d => d.getHours() * 60 + d.getMinutes();
const shown = () => L().filter(c => c.on !== false);
export const nameOf = ev => (byId(ev.cal) || {}).name || 'Outside calendar';
export const colourOf = ev => (byId(ev.cal) || {}).colour || COLOURS[7][0];
// Whether an event is on a day, and how: { all: true } for a whole day (an all-day event, or a timed one that covers
// the day from midnight to midnight), or { s, f } in minutes from that day's midnight (f at most 1440).
export function onDayOf(ev, iso) {
  if (ev.allDay) return ev.s <= iso && iso < ev.e ? { all: true } : null;
  const a = midnight(iso), b = midnight(addDays(iso, 1));
  if (!(ev.s < b && (ev.e > a || (ev.e === ev.s && ev.s >= a)))) return null;
  if (ev.s <= a && ev.e >= b) return { all: true };
  const s = ev.s <= a ? 0 : mins(new Date(ev.s)), f = ev.e >= b ? 1440 : mins(new Date(ev.e));
  return { s, f: Math.max(f, s + 15) };
}
// The events of the calendars that are on, day by day, for the days a view shows (only those days are looked at).
let memo = null;
export function outsideIndex(first, last) {
  L(); const key = `${first}|${last}|${version}`;
  if (memo && memo.key === key) return memo.map;
  const map = new Map(), lo = midnight(first), hi = midnight(addDays(last, 1)), on = new Set(shown().map(c => c.id));
  for (const [id, evs] of allEvents()) {
    if (!on.has(id)) continue;
    for (const ev of evs) {
      if (ev.allDay ? !(ev.s <= last && ev.e > first) : !(ev.s < hi && ev.e >= lo)) continue;
      for (let iso = ev.allDay ? (ev.s > first ? ev.s : first) : ymd(new Date(Math.max(ev.s, lo))), n = 0; iso <= last && n < 400; iso = addDays(iso, 1), n++) {
        const at = onDayOf(ev, iso); if (!at) { if (iso > first && (ev.allDay ? iso >= ev.e : midnight(iso) >= ev.e)) break; continue; }
        if (!map.has(iso)) map.set(iso, []);
        map.get(iso).push({ ev, ...at });
      }
    }
  }
  for (const l of map.values()) l.sort((p, q) => (p.all ? -1 : p.s) - (q.all ? -1 : q.s));
  memo = { key, map };
  return map;
}
// "09:00–10:30", "All day", "Tue 12 Jan → Thu 14 Jan": an event's time, in words.
export function whenText(ev, long = false) {
  const f = long ? fmtLong : fmtShort;
  if (ev.allDay) { const last = addDays(ev.e, -1); return last > ev.s ? `${f(ev.s)} → ${f(last)}, all day` : `${f(ev.s)}, all day`; }
  const s = new Date(ev.s), e = new Date(ev.e), d1 = ymd(s), d2 = ymd(new Date(ev.e - 1));
  return d2 > d1 ? `${f(d1)} ${hm(s)} → ${f(ymd(e))} ${hm(e)}` : `${f(d1)}, ${hm(s)}–${hm(e)}`;
}

/* ------------------------------- clashes ------------------------------- */
// The stretches a booking (or a form's dates and times) takes: each of its days, from its start to its finish (into the
// next morning for an overnight shoot, an hour with no finish), or the whole day when it has no start time.
const local = (iso, t) => { const [hh, mm] = t.split(':').map(Number); const d = parseISO(iso); d.setHours(hh || 0, mm || 0, 0, 0); return d.getTime(); };
function spans({ date, endDate, start, end }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return [];
  const last = /^\d{4}-\d{2}-\d{2}$/.test(endDate || '') && endDate > date ? endDate : date, out = [], timed = /^\d{1,2}:\d{2}/.test(start || '');
  for (let iso = date, n = 0; iso <= last && n < 62; iso = addDays(iso, 1), n++) {
    if (!timed) { out.push([midnight(iso), midnight(addDays(iso, 1))]); continue; }
    const s = local(iso, start); let f = /^\d{1,2}:\d{2}/.test(end || '') ? local(iso, end) : s + 36e5;
    if (f <= s) f = local(addDays(iso, 1), end);
    out.push([s, f]);
  }
  return out;
}
// The outside events (busy, not free) of the calendars that are on that a stretch of dates and times overlaps, soonest
// first: [{ ev, name }]. For the booking page, the booking form and anything else that wants to know (the paste sheet).
// An event with the booking's own name that starts when it does is the event the booking was made from (＋ Make a
// booking from this), not a clash with it.
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
export function clashesWithOutside(range) {
  const sp = spans(range || {}); if (!sp.length || !shown().length) return [];
  const title = range.title || '';
  const lo = sp[0][0], hi = sp[sp.length - 1][1], on = new Set(shown().map(c => c.id)), out = [];
  for (const [id, evs] of allEvents()) {
    if (!on.has(id)) continue;
    for (const ev of evs) {
      if (ev.free) continue;
      const a = ev.allDay ? midnight(ev.s) : ev.s, b = ev.allDay ? midnight(ev.e) : Math.max(ev.e, ev.s + 1);
      if (b <= lo || a >= hi) continue;
      if (title && a === sp[0][0] && same(ev.title, title)) continue;
      if (sp.some(([s, f]) => a < f && s < b)) out.push({ ev, name: nameOf(ev), at: a });
    }
  }
  return out.sort((p, q) => p.at - q.at).slice(0, 50);
}
const rangeOf = b => ({ title: b.title || '', date: b.date, endDate: endOf(b), start: b.start || '', end: b.end || '' });
// "⚠ Clashes with: Dentist (Home), Team meeting (Work)" under a booking's dates; each opens the event.
export function clashNote(b, { make } = {}) {
  if (!b || b.status === 'Cancelled') return null;
  const found = clashesWithOutside(rangeOf(b)); if (!found.length) return null;
  const items = found.slice(0, 3).map(({ ev, name }, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'linklike xc-clash-ev', onclick: () => openOutsideEvent(ev, { make }) }, `${ev.title || 'Busy'} (${name})`)]);
  return h('div', { class: 'warn small xc-clash' }, icon('warn'), ' Clashes with: ', items, found.length > 3 ? ` and ${found.length - 3} more` : '');
}
// The booking form (new or edit): once its dates (and times) are chosen, a line under them says what they clash with.
export function watchForm() {
  const form = [...document.querySelectorAll('.sheet form.form')].pop();
  if (!form || !shown().length) return;
  const val = k => (form.querySelector(`[data-key="${k}"]`) || {}).value || '';
  const anchor = (form.querySelector('[data-key="end"]') || form.querySelector('[data-key="endDate"]') || form.querySelector('[data-key="date"]'));
  const field = anchor && anchor.closest('.field'); if (!field) return;
  const note = h('div', { class: 'warn small xc-form-clash', role: 'status', 'aria-live': 'polite', hidden: true });
  field.after(note);
  const look = () => {
    const found = clashesWithOutside({ title: val('title'), date: val('date'), endDate: val('endDate'), start: val('start'), end: val('end') });
    note.hidden = !found.length;
    note.replaceChildren(...(found.length ? [icon('warn'), ` Clashes with: ${found.slice(0, 3).map(x => `${x.ev.title || 'Busy'} (${x.name}, ${whenText(x.ev)})`).join('; ')}${found.length > 3 ? ` and ${found.length - 3} more` : ''}`] : []));
  };
  form.addEventListener('input', look); form.addEventListener('change', look);
  look();
}

/* ------------------------------- one event ------------------------------- */
// The booking an event would be: its title, date(s), times, place (the address) and description (the notes).
export function bookingFrom(ev) {
  const v = { title: (ev.title || '').slice(0, 200), address: ev.loc || '', notes: ev.desc || '' };
  if (ev.allDay) { v.date = ev.s; const last = addDays(ev.e, -1); v.endDate = last > ev.s ? last : ''; return v; }
  const s = new Date(ev.s), e = new Date(ev.e);
  v.date = ymd(s); v.start = hm(s); v.end = hm(e);
  const lastDay = ymd(new Date(ev.e - 1));
  v.endDate = ev.e - ev.s >= DAY && lastDay > v.date ? lastDay : ''; // overnight under a day: the finish before the start says so, as Vdex writes it
  return v;
}
// Tapped on the calendar (or in a clash note): what it is, read-only, and ＋ Make a booking from this. Text only: a
// description's markup is shown as the letters it is, never as a page.
export function openOutsideEvent(ev, { make } = {}) {
  const cal = byId(ev.cal) || {};
  const { close } = sheet(ev.title || 'Busy', h('div', { class: 'stack xc-event' },
    h('p', { class: 'muted' }, whenText(ev, true)),
    ev.free && h('p', { class: 'small muted' }, 'Shown as free in its calendar.'),
    ev.loc && h('p', null, icon('venues'), ' ', ev.loc),
    h('p', { class: 'small' }, h('i', { class: 'xc-swatch', style: `--xc:${colourOf(ev)}`, 'aria-hidden': 'true' }), ' ', cal.name || 'Outside calendar', h('span', { class: 'muted' }, ' · outside calendar')),
    ev.desc && h('p', { class: 'prewrap small xc-desc' }, ev.desc),
    h('p', { class: 'small muted' }, 'Vdex only shows this event. To change it, change it in its own calendar.'),
    h('div', { class: 'actions' },
      make && h('button', { type: 'button', class: 'btn primary', onclick: () => { close(); make(bookingFrom(ev)); } }, icon('plus'), ' Make a booking from this'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => close() }, 'Close'))));
}

/* ------------------------------- reading a calendar ------------------------------- */
const WORDS = {
  host: 'Vdex can’t fetch calendars from this site on the web. Use the Vdex desktop or iPhone app, which fetch from any site.',
  'redirect-host': 'The calendar sent Vdex on to another site, which Vdex can’t fetch from on the web. The desktop and iPhone apps can.',
  'not-https': 'That isn’t a calendar link. It should start with https:// or webcal://.',
  'bad-url': 'That isn’t a calendar link. It should start with https:// or webcal://.',
  'not-found': 'The calendar wasn’t found. Its link may have been reset: copy it again from your calendar.',
  refused: 'The calendar said no. Its link may have been reset or switched off: copy it again from your calendar.',
  'not-ical': 'That link doesn’t lead to a calendar file (.ics).',
  'too-big': 'The calendar is too big to read (over 5 MB).',
  timeout: 'The calendar took too long to answer.',
  unreachable: 'The calendar’s site couldn’t be reached.',
  offline: 'No connection. Vdex tries again when you’re online.',
  busy: 'Too many checks in a short time. Vdex tries again in a few minutes.',
  upstream: 'The calendar’s site had a problem and answered with an error.',
  redirect: 'The calendar’s site kept sending Vdex somewhere else.',
  vdex: 'That’s Vdex’s own “Vdex bookings” calendar: your bookings already show here, so it isn’t shown twice.',
  access: 'Vdex isn’t allowed to read this phone’s calendars. Allow it under Settings → Vdex → Calendars.',
  gone: 'That calendar is no longer on this phone.',
};
export const words = code => WORDS[code] || 'Vdex’s server refused to fetch it.';
const fail = code => Object.assign(new Error(words(code)), { code });
const httpsOf = url => String(url || '').trim().replace(/^webcals?:\/\//i, 'https://');
// The text of the calendar behind a link: by the desktop app, by the phone, or through Vdex's server (see the top).
async function fetchText(url) {
  const d = typeof window !== 'undefined' && window.vdexDesktop;
  if (d && typeof d.fetchCalendar === 'function') {
    const r = await d.fetchCalendar(url).catch(() => ({ error: 'unreachable' }));
    if (r && r.ok && typeof r.text === 'string') return r.text;
    const code = (r && r.error) || 'unreachable';
    throw fail(navigator.onLine === false && (code === 'unreachable' || code === 'timeout') ? 'offline' : code);
  }
  if (native.isApp && native.http && native.http.available()) {
    const u = httpsOf(url); if (!/^https:\/\//i.test(u)) throw fail('not-https');
    let r; try { r = await native.http.get(u); } catch { throw fail(navigator.onLine === false ? 'offline' : 'unreachable'); }
    if (r.status === 404 || r.status === 410) throw fail('not-found');
    if (r.status === 401 || r.status === 403) throw fail('refused');
    if (r.status < 200 || r.status >= 300) throw fail('upstream');
    if (r.text.length > 5 * 1024 * 1024) throw fail('too-big');
    if (!/^\s*BEGIN:VCALENDAR/i.test(r.text.replace(/^﻿/, ''))) throw fail('not-ical');
    return r.text;
  }
  // The link rides in the body of a POST, never in the address, so no log of requests holds it.
  const res = await fetch('/ical', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
  if (!res) throw fail(navigator.onLine === false ? 'offline' : 'unreachable');
  if (res.ok) return res.text();
  const j = await res.json().catch(() => ({}));
  throw fail(typeof j.error === 'string' ? j.error : 'upstream');
}
const window_ = () => ({ from: Date.now() - BACK, to: Date.now() + AHEAD });
async function readLink(url) {
  const text = await fetchText(url);
  const { readIcs } = await import('./ical.js');
  const r = readIcs(text, window_());
  if (r.vdex) throw fail('vdex');
  return r;
}
// The phone's own calendars (EventKit): the events of the ones chosen. Vdex's own calendar, and its own events, are left out.
const VDEX_EVENT = /vdex\.crowmade\.app\/\?event=/i;
// Vdex's own "Vdex bookings" calendar on this phone: by its name, or by its id (Calendar & email keeps it) once renamed.
const vdexOwn = pc => pc.title === 'Vdex bookings' || pc.id === ((phoneLink && phoneLink()) || {}).calendarId;
async function readPhone(calId) {
  if (!native.calendar.available()) throw fail('gone');
  if (vdexOwn({ id: calId })) throw fail('vdex');
  const { from, to } = window_();
  const evs = await native.calendar.events(from, to).catch(() => { throw fail('access'); });
  return evs.filter(e => e && e.calendarId === calId && !VDEX_EVENT.test(e.url || '')).map(e => {
    const allDay = !!e.isAllDay, s = new Date(Number(e.startDate)), en = new Date(Number(e.endDate) + (allDay ? 1000 : 0));
    const sIso = ymd(s); let eIso = ymd(en); if (allDay && eIso <= sIso) eIso = addDays(sIso, 1);
    return { uid: String(e.id || ''), title: String(e.title || '').slice(0, 300), allDay, s: allDay ? sIso : s.getTime(), e: allDay ? eIso : Math.max(s.getTime(), Number(e.endDate) || 0), loc: String(e.location || '').slice(0, 500), desc: String(e.description || e.notes || '').slice(0, 4000), free: e.availability === 'free' };
  });
}
// Reads one calendar now; its status and events are kept. → the number of events, or throws.
async function readOne(cal) {
  try {
    const evs = cal.kind === 'phone' ? await readPhone(cal.phone) : (await readLink(cal.url)).events;
    allEvents().set(cal.id, evs.map(x => ({ ...x, cal: cal.id })));
    Object.assign(cal, { at: Date.now(), n: evs.length, err: '', errAt: 0 });
    return evs.length;
  } catch (e) {
    Object.assign(cal, { err: (e && e.code) || 'unreachable', errAt: Date.now() });
    if (cal.err === 'vdex') allEvents().delete(cal.id);
    throw e;
  } finally { if (byId(cal.id)) { saveList(); saveEvents(); changed(); } }
}
let running = null;
// Reads again each calendar not read for `stale` ms (all of them with force).
// retry: also each one that failed for want of a connection (back online).
const NET = ['offline', 'unreachable', 'timeout'];
export function refreshOutside({ force = false, stale = OFTEN, only = null, retry = false } = {}) {
  if (running) return running;
  const have = allEvents(); // none kept for one (taken off the disk by the lock, or over the size kept): read it now
  const due = L().filter(c => c.on !== false && (!only || c.id === only) && (force || Date.now() - Math.max(c.at || 0, c.errAt || 0) >= stale || (!c.err && !have.has(c.id)) || (retry && NET.includes(c.err))));
  if (!due.length) return Promise.resolve(0);
  running = (async () => { let n = 0; for (const c of due) { try { await readOne(c); n++; } catch { /* its status says why */ } } return n; })()
    .finally(() => { running = null; });
  return running;
}
// Every 15 minutes while Vdex is open and in sight; on coming back to it after 2.
let started = false;
export function startOutside() {
  if (started || typeof window === 'undefined') return; started = true;
  const soon = () => { if (document.visibilityState !== 'hidden') refreshOutside({ stale: SOON }); };
  setInterval(() => { if (document.visibilityState !== 'hidden') refreshOutside({ stale: OFTEN }); }, 60e3);
  addEventListener('focus', soon); document.addEventListener('visibilitychange', soon);
  addEventListener('online', () => refreshOutside({ stale: SOON, retry: true })); // "Vdex tries again when you're online": at once
  setTimeout(soon, 1500); // after the start, never in its way
}
export const touchOutside = () => { if (L().length) refreshOutside({ stale: SOON }); }; // the calendar opened

/* ------------------------------- adding, changing, removing ------------------------------- */
const newId = () => 'xc' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const nextColour = () => (COLOURS.find(([c]) => !L().some(x => x.colour === c)) || COLOURS[L().length % COLOURS.length])[0];
const guessName = url => { const host = (/^https?:\/\/([^/]+)/i.exec(httpsOf(url)) || [])[1] || ''; return /google/.test(host) ? 'Google calendar' : /outlook|office|live/.test(host) ? 'Outlook calendar' : /icloud/.test(host) ? 'iCloud calendar' : 'Calendar'; };
export async function addLink(url) {
  const u = httpsOf(url);
  if (!/^https:\/\/[^\s/]+\.[^\s/]+/i.test(u)) throw fail('bad-url');
  if (L().some(c => c.kind === 'link' && httpsOf(c.url) === u)) throw Object.assign(new Error('That calendar is already here.'), { code: 'twice' });
  const r = await readLink(u); // nothing is kept until it reads
  const cal = { id: newId(), kind: 'link', name: (r.name || guessName(u)).slice(0, 80), url: u, colour: nextColour(), on: true, at: Date.now(), n: r.events.length, err: '', errAt: 0 };
  L().push(cal); allEvents().set(cal.id, r.events.map(x => ({ ...x, cal: cal.id })));
  saveList(); saveEvents(); changed();
  return cal;
}
export async function addPhone(pc) {
  if (L().some(c => c.kind === 'phone' && c.phone === pc.id)) return null;
  const cal = { id: newId(), kind: 'phone', name: String(pc.title || 'Phone calendar').slice(0, 80), phone: pc.id, colour: nextColour(), on: true, at: 0, n: 0, err: '', errAt: 0 };
  L().push(cal); saveList(); changed();
  await readOne(cal).catch(() => {});
  return cal;
}
export function setCalendar(id, patch) {
  const c = byId(id); if (!c) return;
  if ('name' in patch) c.name = String(patch.name || '').trim().slice(0, 80) || c.name;
  if ('colour' in patch && colourOk(patch.colour)) c.colour = patch.colour;
  if ('on' in patch) c.on = !!patch.on;
  saveList(); changed();
  if (patch.on && !c.at) refreshOutside({ only: id, force: true });
}
export function removeCalendar(id) {
  list = L().filter(c => c.id !== id); allEvents().delete(id);
  saveList(); saveEvents(); changed();
}

/* ------------------------------- the sheet: Bookings → More → Outside calendars ------------------------------- */
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
export const statusOf = c => (c.err ? `Couldn’t reach it: ${words(c.err)}${c.at ? ` Showing what Vdex read ${ago(c.at)}.` : ''}` : c.at ? `Updated ${ago(c.at)} · ${c.n} event${c.n === 1 ? '' : 's'}` : 'Not read yet');
const onWeb = () => !(typeof window !== 'undefined' && window.vdexDesktop && window.vdexDesktop.fetchCalendar) && !(native.isApp && native.http && native.http.available());
const HOW = [
  ['Google Calendar', 'On a computer, open calendar.google.com → Settings → under “Settings for my calendars” pick the calendar → Integrate calendar → copy the “Secret address in iCal format”. (The Google Calendar phone app doesn’t show it.)'],
  ['Outlook / Microsoft 365', 'outlook.com or Outlook on the web → Settings → Calendar → Shared calendars → Publish a calendar → pick the calendar and “Can view all details” → Publish → copy the ICS link.'],
  ['iCloud (Apple Calendar)', 'On a Mac: Calendar → right-click the calendar → Share Calendar → tick Public Calendar → copy the webcal:// link. On an iPhone: Calendar → Calendars → ⓘ next to the calendar → Public Calendar → Share Link.'],
  ['Anything else', 'Any calendar that gives a link ending in .ics, or starting with webcal://, works the same way.'],
];
export function openOutsideCalendars() {
  const body = h('div', { class: 'stack xc-manage' });
  let adding = false, phoneList = null, msg = '', bad = false, working = false;
  const opened = new Set(); // the cards whose “Name, colour, remove” is open: it stays open as the sheet is drawn again
  const draw = () => {
    const keep = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.xk;
    body.replaceChildren(
      h('p', { class: 'small muted' }, 'Your other calendars, shown on Vdex’s calendar as grey “busy” times, each in its own colour, so you see what a booking would clash with. Vdex only reads them: it never changes them.'),
      L().length ? h('div', { class: 'stack xc-list' }, L().map(calCard)) : h('p', { class: 'muted' }, 'No outside calendars yet.'),
      adding ? addForm() : h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', 'data-xk': 'add', onclick: () => { adding = true; msg = ''; draw(); body.querySelector('#xc-url')?.focus(); } }, icon('plus'), ' Add a calendar'),
        L().some(c => c.kind === 'link' || c.kind === 'phone') && h('button', { type: 'button', class: 'btn ghost', 'data-xk': 'refresh', disabled: working, onclick: async () => { working = true; draw(); await refreshOutside({ force: true }); working = false; draw(); } }, working ? 'Reading…' : [icon('refresh'), ' Refresh now'])),
      native.calendar.available() ? phoneSection() : '',
      h('p', { class: 'small muted' }, onWeb()
        ? 'On the website and the Android app, Vdex’s server fetches each calendar for you and passes it straight to this device, keeping nothing. A calendar’s secret link is like a password to it: Vdex keeps it on this device only, never in a team’s data or in a backup.'
        : 'This app fetches each calendar itself: nothing goes through Vdex’s server. A calendar’s secret link is like a password to it: Vdex keeps it on this device only, never in a team’s data or in a backup.'));
    if (keep) body.querySelector(`[data-xk="${keep}"]`)?.focus();
  };
  const calCard = c => h('div', { class: 'card xc-cal', 'data-id': c.id },
    h('div', { class: 'card-row' },
      h('div', { class: 'grow' },
        h('strong', null, h('i', { class: 'xc-swatch', style: `--xc:${c.colour}`, 'aria-hidden': 'true' }), ' ', c.name, c.kind === 'phone' && h('span', { class: 'muted small' }, ' · on this phone')),
        h('div', { class: 'small ' + (c.err ? 'warn' : 'muted') + ' xc-status' }, c.err ? [icon('warn'), ' '] : '', statusOf(c))),
      h('label', { class: 'check xc-on' }, h('input', { type: 'checkbox', checked: c.on !== false, 'data-xk': 'on-' + c.id, onchange: e => { setCalendar(c.id, { on: e.target.checked }); draw(); } }), h('span', null, 'Show'))),
    h('details', { class: 'xc-edit', open: opened.has(c.id), ontoggle: e => { if (e.target.open) opened.add(c.id); else opened.delete(c.id); } }, h('summary', { 'data-xk': 'edit-' + c.id }, 'Name, colour, remove'),
      h('div', { class: 'stack' },
        h('label', { class: 'field' }, h('span', null, 'Name'), h('input', { type: 'text', value: c.name, maxLength: 80, 'data-xk': 'name-' + c.id, onchange: e => { setCalendar(c.id, { name: e.target.value }); draw(); } })),
        h('div', { class: 'xc-colours', role: 'group', 'aria-label': 'Colour' }, COLOURS.map(([col, name]) => h('button', { type: 'button', class: 'xc-colour' + (c.colour === col ? ' on' : ''), style: `--xc:${col}`, 'aria-pressed': String(c.colour === col), 'aria-label': name, title: name, 'data-xk': `col-${c.id}-${name}`, onclick: () => { setCalendar(c.id, { colour: col }); draw(); } }))),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn ghost small', onclick: async () => { await refreshOutside({ only: c.id, force: true }); draw(); } }, icon('refresh'), ' Read it now'),
          h('button', { type: 'button', class: 'btn danger small', onclick: () => { removeCalendar(c.id); toast(`${c.name} removed`); draw(); } }, 'Remove')))));
  const addForm = () => {
    const input = h('input', { id: 'xc-url', type: 'text', inputMode: 'url', autocomplete: 'off', spellcheck: false, placeholder: 'https://… or webcal://…', 'aria-describedby': 'xc-url-hint' });
    const go = async () => {
      if (working) return;
      working = true; bad = false; msg = 'Reading the calendar…'; const was = input.value; draw();
      try { const cal = await addLink(was); adding = false; msg = ''; toast(`${cal.name} added: ${cal.n} event${cal.n === 1 ? '' : 's'}`); }
      catch (e) { msg = e.message || words('unreachable'); bad = true; }
      working = false; draw();
      const box = body.querySelector('#xc-url'); if (box) { box.value = was; box.focus(); }
    };
    return h('div', { class: 'card stack xc-add' },
      h('label', { for: 'xc-url' }, h('strong', null, 'The calendar’s link')), input,
      h('small', { class: 'muted', id: 'xc-url-hint' }, 'Paste the private (secret) link of a Google, Outlook or iCloud calendar, or any .ics or webcal:// link.'),
      msg && h('p', { class: 'small ' + (bad ? 'warn' : 'muted'), role: 'status' }, bad ? [icon('warn'), ' '] : '', msg),
      h('details', { class: 'help xc-how' }, h('summary', null, 'How do I find this link?'), h('div', { class: 'small' }, HOW.map(([k, v]) => h('p', null, h('strong', null, k + ': '), v)))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', disabled: working, onclick: go }, working ? 'Reading…' : 'Add'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { adding = false; msg = ''; draw(); } }, 'Cancel')));
  };
  const phoneSection = () => h('div', { class: 'card stack xc-phone' }, h('strong', null, 'Calendars on this phone'),
    h('p', { class: 'small muted' }, 'Show calendars already in the phone’s Calendar app: nothing to paste.'),
    phoneList == null
      ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
        try { if ((await native.calendar.access()) !== 'granted') throw fail('access'); phoneList = (await native.calendar.calendars()).filter(x => x && x.id && !vdexOwn(x)); }
        catch (e) { toast(e.message || words('access')); phoneList = null; }
        draw();
      } }, 'Choose calendars…'))
      : phoneList.length ? h('div', { class: 'stack' }, phoneList.map(pc => { const have = L().find(c => c.kind === 'phone' && c.phone === pc.id);
        return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!have, onchange: async e => { if (e.target.checked) await addPhone(pc); else if (have) removeCalendar(have.id); draw(); } }), h('span', null, pc.title || 'Calendar', pc.source && pc.source.title ? h('span', { class: 'muted small' }, ' · ' + pc.source.title) : '')); }))
        : h('p', { class: 'small muted' }, 'No other calendars on this phone.'));
  draw();
  const un = onOutside(() => { if (!body.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') draw(); });
  sheet('Outside calendars', body, { onClose: un });
}
