// Vdex for Organisations: a booking's shoot days' chats, the "unit" (B5b, idea 12; docs/organisations-design.md §15.19).
// Fetched by import() where a booking with shoot days is shown in a team: under its Chat button on the booking's page
// (the shell's 'booking' hook), on its call sheet ('callsheet-days'), and on a freelancer's or guest's Shared with you
// card (js/org/roles-ui.js). What a day is, and which room is whose, is js/org/unit.js's.
//
// dayList(team, booking) → an element: a button for each day's chat ("Chat for Day 2, Tue 12 Jan") with its unread count,
// the days taken off the booking after them (their chats kept to read), and, for one who may change the booking, Who is
// on each day. A day's chat opens as the booking's does (js/org/chat.js open), with that day's call time, place and
// weather pinned at its top, read from the booking on this device (never sent anywhere: the server holds the booking
// sealed, and no message carries them).
import { h, sheet, toast, announce } from '../util.js';
import * as unit from './unit.js';
import * as store from '../store.js';
import { roomOfBooking } from './proto.js';

let cssReady = null;
const css = () => cssReady || (cssReady = new Promise(res => {
  if (document.querySelector('link[data-org-css="unit"]')) return res();
  const l = h('link', { rel: 'stylesheet', href: new URL('./unit.css', import.meta.url).href, 'data-org-css': 'unit' });
  l.onload = l.onerror = () => res(); document.head.append(l);
}));
const chat = () => import('./chat.js');
const isShared = b => Array.isArray(b && b.days) && !(b && b.unitDays);   // a freelancer's or guest's: the share's own list
// The booking's room on this device ('' while it cannot be named: a booking not yet sent, or one not held).
const roomOfB = (T, b) => { const k = T && T._ && T._.ridKey ? T._.ridKey.get('booking:' + b.id) : ''; return k ? roomOfBooking(k) : ''; };
// The days shown: [{ id, date, n, gone, room }]. A member's from the booking; a freelancer's or guest's from their share,
// only the days whose rooms they were given.
export function daysFor(T, b) {
  if (!T || !b) return [];
  if (isShared(b)) { const have = new Set((T.sharedChats ? T.sharedChats() : []).map(c => c.room)); return b.days.filter(d => d && typeof d.room === 'string' && have.has(d.room)).map(d => ({ id: d.id, date: d.date, n: d.n || 0, gone: !!d.gone, room: d.room })); }
  const room = roomOfB(T, b); if (!room || !T.can('bookings')) return [];
  return unit.days(b).map(d => ({ ...d, room: unit.roomOf(room, d) }));
}
const unreadOf = (C, room) => { try { return C && C.unread ? C.unread(room) : { n: 0 }; } catch { return { n: 0 }; } };
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const GONE = 'This day was taken off the booking, so its chat is kept to read, not to write in.';

// What is pinned at the top of a day's chat: that day's call time, place and weather, as the booking holds them.
export function pinOf(b, day) {
  // The day's own first call: its schedule's earliest time (lines with no date are the first day's, as callsheet.js
  // callSheetData reads them); the general call is the first day's, and stands for a day with no time of its own.
  const cs = (b && b.callSheet) || {}, first = day.date === b.date, ISO = /^\d{4}-\d{2}-\d{2}$/;
  const sched = (Array.isArray(cs.schedule) ? cs.schedule : []).filter(r => r && r.time && (ISO.test(r.date || '') ? r.date === day.date : first)).map(r => String(r.time)).sort();
  const call = (first ? cs.generalCall || sched[0] : sched[0] || cs.generalCall) || b.start || '';
  // (a freelancer's or guest's share holds the venue itself; a member's booking names it by id, as callsheet.js reads it)
  const v = !(b.venue && b.venue.name) && b.venueId ? store.byId('venues', b.venueId) : null, line = s => String(s || '').split('\n')[0];
  const place = b.venue && b.venue.name ? b.venue.name + (b.venue.address ? ', ' + b.venue.address : '') : v ? [v.name, line(b.address || v.address)].filter(Boolean).join(', ') : line(b.address);
  const rows = [call && ['Call', String(call)], place && ['Where', place], cs.weather && ['Weather', String(cs.weather)]].filter(Boolean);
  if (!rows.length) return null;
  return h('div', { class: 'org-unit-pin', role: 'note', 'aria-label': 'About ' + unit.label(day, { long: true }) },
    h('p', { class: 'org-unit-pin-day' }, unit.label(day, { long: true })),
    h('dl', null, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
}
// A day's chat, in a sheet (as a booking's chat opens).
export async function openDay(T, b, day) {
  await css();
  const title = unit.label(day) + ' · ' + (b.title || 'Booking'), go = { room: day.room, title, pin: pinOf(b, day), ...(day.gone ? { shut: GONE } : {}) };
  const V = window.vdexTeam;
  return V && V.openChat ? V.openChat(go) : chat().then(m => m.open(go));
}

// A booking with shoot days but no list of them (made before B5b, on an older Vdex, by a template or an import) names
// its days by their place, so a change of its dates that skips the editor's Save would move each room to another day.
// The first time its days are shown to one who may change it, the list is saved as it reads now: from then on each room
// follows its day (unit.js align), whatever changes the dates (review of B5b).
function keepDays(T, b) {
  if (isShared(b) || !T || !T.can('bookings') || !T.can('edit') || !(T.me.role === 'admin' || T.me.role === 'member')) return;
  const now = store.byId('bookings', b.id); if (!now || Array.isArray(now.unitDays) || !unit.hasDays(now)) return;
  const list = unit.days(now).map(d => ({ id: d.id, date: d.date, ...(d.gone ? { gone: 1 } : {}), ...(d.crew ? { crew: d.crew } : {}) }));
  if (list.length) store.upsert('bookings', { ...now, unitDays: list, updatedAt: Date.now() });
}

export function dayList(T, b) {
  css();
  try { keepDays(T, b); } catch (e) { console.warn('org:', e); }
  const el = h('section', { class: 'org-unit', 'aria-label': 'Shoot days' });
  let C = null, gone = false;
  chat().then(m => { C = m; draw(); }, () => {});
  const draw = () => {
    if (gone) return;
    const days = daysFor(T, b), live = days.filter(d => !d.gone), dead = days.filter(d => d.gone);
    if (!days.length) { el.replaceChildren(); el.hidden = true; return; }
    el.hidden = false;
    const btn = d => {
      const u = unreadOf(C, d.room), name = 'Chat for ' + unit.label(d);
      return h('li', null, h('button', { class: 'btn ghost org-unit-day' + (d.gone ? ' gone' : ''), type: 'button', 'data-room': d.room, 'aria-label': name + (u.n ? ', ' + plural(u.n, 'unread message', 'unread messages') + (u.mention ? ', you were mentioned' : '') : '') + (d.gone ? ', read only' : ''), onclick: () => openDay(T, b, d) },
        h('span', { class: 'org-unit-day-name' }, name), u.n ? h('span', { class: 'chip-n', 'aria-hidden': 'true' }, (u.mention ? '@ ' : '') + String(u.n)) : null));
    };
    el.replaceChildren(...[
      h('h3', { class: 'org-unit-h' }, 'Each day’s chat'),
      h('p', { class: 'muted small' }, isShared(b) ? 'The days you are on, each with a chat of its own.' : 'Everyone on that day talks there; the booking’s chat stays for the whole shoot.'),
      live.length ? h('ul', { class: 'org-unit-days' }, live.map(btn)) : null,
      dead.length ? h('details', { class: 'org-unit-gone' }, h('summary', null, 'Days taken off the booking (' + dead.length + ')'), h('ul', { class: 'org-unit-days' }, dead.map(btn))) : null,
      mayPlace(T, b) ? h('button', { class: 'btn ghost small org-unit-who', type: 'button', onclick: () => whoSheet(T, b) }, 'Who is on each day…') : null].filter(Boolean));
  };
  const off = T && T.on ? T.on('unread', () => { if (!el.isConnected && drawn) { gone = true; off(); return; } draw(); }) : () => {};
  let drawn = false; draw(); drawn = true;
  return el;
}

/* ---------------------------------------------- who is on each day ---------------------------------------------- */
// Who may say who is on each day: one who may change the booking (the admin, a member with Bookings and Crew, while the
// team takes changes), for a booking with crew.
const mayPlace = (T, b) => !isShared(b) && !!T && T.can('bookings') && T.can('crew') && T.can('edit') && (T.me.role === 'admin' || T.me.role === 'member') && Array.isArray(b.crew) && b.crew.length > 0;
const crewName = (T, id) => { const c = ((T.db && T.db.crew) || []).find(x => x.id === id); return c ? c.name || 'Someone' : 'Someone on the crew'; };
// A sheet with each day and a box for each person on the booking's crew; Save writes the booking's days' list (a day
// whose boxes are all ticked names nobody: everyone on the crew is on it, and stays so as the crew changes).
export function whoSheet(T, b) {
  css();
  const cur = store.byId('bookings', b.id) || b, days = unit.days(cur).filter(d => !d.gone), crew = cur.crew.slice();
  const boxes = new Map();
  const body = h('form', { class: 'org-unit-whoform stack' },
    h('p', { class: 'small muted' }, 'Only the people on a day read and write its chat (with the admins and members who have Bookings). A freelancer taken off a day is let into its chat no more.'),
    ...days.map(d => {
      const on = new Set(unit.crewOf(cur, d));
      return h('fieldset', { class: 'org-unit-whoday' }, h('legend', null, unit.label(d)),
        ...crew.map(id => { const box = h('input', { type: 'checkbox', checked: on.has(id), value: id }); boxes.set(d.id + '|' + id, box); return h('label', { class: 'org-unit-whobox' }, box, h('span', null, crewName(T, id))); }));
    }),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'), h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Cancel')));
  const s = sheet('Who is on each day', body);
  body.addEventListener('submit', e => {
    e.preventDefault();
    const now = store.byId('bookings', b.id); if (!now) { s.close(); return; }
    const list = unit.days(now), out = list.map(d => {
      const base = { id: d.id, date: d.date, ...(d.gone ? { gone: 1 } : {}) };
      if (d.gone) return { ...base, ...(d.crew ? { crew: d.crew } : {}) };
      const picked = crew.filter(id => { const x = boxes.get(d.id + '|' + id); return x ? x.checked : unit.crewOf(now, d).includes(id); });
      return picked.length === crew.length ? base : { ...base, crew: picked };
    });
    store.upsert('bookings', { ...now, unitDays: out, updatedAt: Date.now() });
    s.close(); toast('Saved who is on each day'); announce('Saved who is on each day');
  });
}
