// Vdex for Organisations: how things are used (B3, idea 6; docs/organisations-design.md §15.12). For a chosen period:
// the days each item of equipment was booked and checked out, by item and by category, with the most and least used
// and the items that stood idle; the days each person was crewed, by person and by department; and the bookings by
// month and by status. Simple tables and small bar charts drawn here (no library), and a spreadsheet (CSV).
//
// Worked out on this device from the team's records it already holds: nothing is asked of the server and nothing is
// stored there. So each person sees only what their pages give them: the admin everything; a member with Bookings the
// bookings, with Equipment the equipment and with Crew the people. Never a freelancer or a guest (js/org/reports.js).
// Fetched by import() from the Team page's Reports card only when it is opened.
//
// It reads track B3a's check-out history defensively (`outLog` entries { a: 'out' | 'in', at }, and `out` { at } for
// who has an item now; absent: never checked out). That history keeps an item's newest HISTORY entries, so for a busy
// item it may not reach back to the period's first day: its days out are then counted from its oldest kept entry, and
// the sheet and the CSV say so, item by item (`outFrom`). No money: nothing here has a price.
import { h, sheet, toast, ymd, todayISO, fmtShort } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { css } from './where.js';
import { categoryOf } from './asset-report.js';
import * as D from './depts.js';
import { HISTORY } from './checkout.js';

const DAY = 864e5;
const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const t = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
// Days from a to b, both counted (0 when b is before a).
export const span = (a, b) => (a && b && b >= a ? Math.round((t(b) - t(a)) / DAY) + 1 : 0);
const endOf = b => (isDay(b.endDate) && b.endDate > b.date ? b.endDate : b.date);
const qtyOf = g => Math.max(1, Math.floor(Number(g && g.qty)) || 1);
const usedQty = (b, id) => Math.max(1, Math.floor(Number(b.gearQty && b.gearQty[id])) || 1);
// A booking's days within the period (a cancelled booking used nothing).
const daysIn = (b, from, to) => (b && isDay(b.date) && b.status !== 'Cancelled' ? span(b.date > from ? b.date : from, endOf(b) < to ? endOf(b) : to) : 0);

const logOf = g => (Array.isArray(g && g.outLog) ? g.outLog : []).filter(e => e && (e.a === 'out' || e.a === 'in') && Number.isFinite(e.at)).sort((x, y) => x.at - y.at);
// outDays(g, from, to, now) → the days within the period that the item was out with someone, from its check-out history
// (each 'out' until the next 'in'; the last one, still out, until now). Read defensively: anything else is not out. A
// history that starts with an 'in' lost its 'out' to the trimming: the item was out on that day at least.
export function outDays(g, from, to, now = Date.now()) {
  const log = logOf(g);
  const spans = []; let open = null;
  log.forEach((e, i) => { if (e.a === 'out') { if (open == null) open = e.at; } else if (open != null) { spans.push([open, e.at]); open = null; } else if (!i) spans.push([e.at, e.at]); });
  const cur = g && g.out && typeof g.out === 'object' && g.out.to ? g.out : null;
  if (open == null && cur && Number.isFinite(cur.at)) open = cur.at;
  if (open != null && cur) spans.push([open, now]);
  const days = new Set();
  for (const [a, b] of spans) {
    // The first and last local days it touches, then each day between, stepped as whole days in UTC (the local date
    // of a UTC moment can be a day on, east of UTC+12, so a step must never pass through one).
    const first = ymd(new Date(a)), last = ymd(new Date(b)), end = t(last < to ? last : to);
    for (let n = 0, at = t(first < from ? from : first); at <= end && n < 4000; n++, at += DAY) days.add(new Date(at).toISOString().slice(0, 10));
  }
  return days.size;
}
// outFrom(g, from) → the day its days out are counted from, when its history is full (the oldest entries may have gone)
// and its oldest kept entry is after the period's first day; else ''.
export function outFrom(g, from) {
  const log = logOf(g); if (log.length < HISTORY) return '';
  const first = ymd(new Date(log[0].at)); return first > from ? first : '';
}

// usage(db, { from, to, now, gear, crew, depts }) → the report. gear / crew: whether this device may show those parts
// (its pages); depts: the team's departments as [{ id, name, crew: [crew ids] }] (with Crew only).
export function usage(db, { from, to, now = Date.now(), gear = false, crew = false, depts = [] } = {}) {
  const days = span(from, to), books = (db.bookings || []).filter(b => b && b.id && isDay(b.date));
  const inPeriod = books.filter(b => daysIn({ ...b, status: '' }, from, to) > 0);
  const months = new Map(); for (let m = from.slice(0, 7); m <= to.slice(0, 7) && months.size < 240;) { months.set(m, 0); const y = +m.slice(0, 4), mo = +m.slice(5, 7); m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
  const statuses = new Map();
  for (const b of inPeriod) {
    const m = (b.date < from ? from : b.date).slice(0, 7); months.set(m, (months.get(m) || 0) + 1);
    const s = b.status || 'Enquiry'; statuses.set(s, (statuses.get(s) || 0) + 1);
  }
  const out = { from, to, days, bookings: inPeriod.length, months: [...months].map(([month, n]) => ({ month, n })), statuses: [...statuses].map(([status, n]) => ({ status, n })).sort((a, b) => b.n - a.n), gear: null, crew: null };

  if (gear) {
    const items = (db.gear || []).filter(g => g && g.id).map(g => {
      const booked = books.reduce((s, b) => s + (Array.isArray(b.gear) && b.gear.includes(g.id) ? daysIn(b, from, to) * usedQty(b, g.id) : 0), 0);
      const qty = qtyOf(g), o = outDays(g, from, to, now);
      return { id: g.id, name: g.name || '', category: categoryOf(g), qty, booked, out: o, outFrom: outFrom(g, from), use: days ? Math.round(100 * booked / (days * qty)) : 0 };
    }).sort((a, b) => b.booked - a.booked || b.out - a.out || a.name.localeCompare(b.name));
    const cats = new Map();
    for (const i of items) { const c = cats.get(i.category) || { category: i.category, items: 0, booked: 0, out: 0 }; c.items += i.qty; c.booked += i.booked; c.out += i.out; cats.set(i.category, c); }
    const used = items.filter(i => i.booked > 0 || i.out > 0);
    out.gear = {
      items, categories: [...cats.values()].map(c => ({ ...c, use: days ? Math.round(100 * c.booked / (days * c.items)) : 0 })).sort((a, b) => b.booked - a.booked || a.category.localeCompare(b.category)),
      partial: items.filter(i => i.outFrom), most: used.slice(0, 5), least: [...used].sort((a, b) => a.use - b.use || a.booked - b.booked || a.name.localeCompare(b.name)).slice(0, 5), idle: items.filter(i => !i.booked && !i.out),
    };
  }
  if (crew) {
    const people = (db.crew || []).filter(c => c && c.id).map(c => ({ id: c.id, name: c.name || '', role: c.role || '', days: books.reduce((s, b) => s + (Array.isArray(b.crew) && b.crew.includes(c.id) ? daysIn(b, from, to) : 0), 0), bookings: books.filter(b => Array.isArray(b.crew) && b.crew.includes(c.id) && daysIn(b, from, to) > 0).length }))
      .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
    const byDept = (depts || []).map(d => { const ids = new Set(d.crew || []); return { id: d.id, name: d.name, people: ids.size, days: books.reduce((s, b) => s + (Array.isArray(b.crew) ? b.crew.filter(c => ids.has(c)).length * daysIn(b, from, to) : 0), 0) }; })
      .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
    out.crew = { people, depts: byDept };
  }
  return out;
}

/* --------------------------------------------------- the CSV --------------------------------------------------- */
const cell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const line = c => c.map(cell).join(',');
export function useCsv(U) {
  const out = [line(['How things are used', `${U.from} to ${U.to}`, `${U.days} days`]), '', line(['Month', 'Bookings']), ...U.months.map(m => line([m.month, m.n])), '', line(['Status', 'Bookings']), ...U.statuses.map(s => line([s.status, s.n]))];
  if (U.gear) {
    out.push('', line(['Item', 'Category', 'Quantity', 'Days booked', 'Days checked out', 'Use %', 'Days checked out counted from']), ...U.gear.items.map(i => line([i.name, i.category, i.qty, i.booked, i.out, i.use, i.outFrom || ''])));
    out.push('', line(['Category', 'Items', 'Days booked', 'Days checked out', 'Use %']), ...U.gear.categories.map(c => line([c.category, c.items, c.booked, c.out, c.use])));
  }
  if (U.crew) {
    out.push('', line(['Person', 'Role', 'Days crewed', 'Bookings']), ...U.crew.people.map(p => line([p.name, p.role, p.days, p.bookings])));
    if (U.crew.depts.length) out.push('', line(['Department', 'People', 'Person-days']), ...U.crew.depts.map(d => line([d.name, d.people, d.days])));
  }
  return '﻿' + out.join('\r\n');
}

/* --------------------------------------------------- the chart --------------------------------------------------- */
// bars(rows, label) → a small horizontal bar chart in SVG: one bar a row, its value written beside it, and each bar's
// own tooltip. One colour (the app's accent): a single measure needs no legend. The table beside it holds the numbers.
export function bars(rows, label) {
  const NS = 'http://www.w3.org/2000/svg', W = 320, L = 112, R = 40, RH = 22, max = Math.max(1, ...rows.map(r => r.value));
  const el = (n, a = {}, text) => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };
  const svg = el('svg', { class: 'org-rep-chart', viewBox: `0 0 ${W} ${rows.length * RH + 4}`, role: 'img', 'aria-label': label });
  rows.forEach((r, i) => {
    const y = i * RH + 2, w = Math.max(r.value ? 3 : 0, Math.round((W - L - R) * r.value / max));
    const name = r.label.length > 17 ? r.label.slice(0, 16) + '…' : r.label;
    svg.append(el('text', { x: L - 6, y: y + 14, 'text-anchor': 'end', class: 'lbl' }, name));
    const bar = el('rect', { x: L, y: y + 4, width: w, height: RH - 8, rx: 3, class: 'bar' }); bar.append(el('title', {}, `${r.label}: ${r.value}`)); svg.append(bar);
    svg.append(el('text', { x: L + w + 4, y: y + 14 }, String(r.value)));
  });
  return svg;
}

/* --------------------------------------------------- the sheet --------------------------------------------------- */
const outside = T => !!T && !!T.me && (T.me.role === 'freelancer' || T.me.role === 'guest');
export const may = T => !!T && !outside(T) && T.can('bookings');

const back = n => ymd(new Date(Date.now() - n * DAY));
const PRESETS = [['Last 30 days', () => [back(29), todayISO()]], ['Last 3 months', () => [back(90), todayISO()]], ['This year', () => [todayISO().slice(0, 4) + '-01-01', todayISO()]], ['Last 12 months', () => [back(364), todayISO()]]];
const S = { from: '', to: '' }; // the period, kept while Vdex is open

function report(T) {
  if (!isDay(S.from) || !isDay(S.to) || S.to < S.from) [S.from, S.to] = PRESETS[1][1]();
  const crew = T.can('crew');
  const depts = crew ? D.list(T).map(d => ({ id: d.id, name: d.name, crew: D.crewOf(T, d.id, store.db) })) : [];
  return usage(store.db, { from: S.from, to: S.to, gear: T.can('gear'), crew, depts });
}

function table(head, rows) {
  return h('div', { class: 'org-rep-scroll' }, h('table', { class: 'org-rep-table' }, h('thead', null, h('tr', null, head.map((x, i) => h('th', { scope: 'col', class: i ? 'num' : '' }, x)))),
    h('tbody', null, rows.map(r => h('tr', null, r.map((v, i) => (i ? h('td', { class: 'num' }, String(v)) : h('th', { scope: 'row' }, String(v)))))))));
}

function body(U, T, redraw) {
  const date = (key, label) => h('label', { class: 'org-rep-filter' }, label, h('input', { type: 'date', value: S[key], 'data-period': key, onchange: e => { S[key] = e.target.value; redraw(); } }));
  const missing = [!U.gear && 'Equipment', !U.crew && 'Crew'].filter(Boolean);
  const G = U.gear, C = U.crew;
  return [
    h('p', { class: 'muted small' }, 'Worked out on this device from the team’s bookings and equipment that you can see. Nothing is sent anywhere.'),
    h('div', { class: 'org-rep-presets' }, PRESETS.map(([label, f]) => h('button', { class: 'chip', type: 'button', onclick: () => { [S.from, S.to] = f(); redraw(); } }, label))),
    h('div', { class: 'org-rep-filters' }, date('from', 'From'), date('to', 'to')),
    missing.length > 0 && !T.can('admin') && h('p', { class: 'muted small', 'data-missing': missing.join(',') }, `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not among your pages, so ${missing.length > 1 ? 'they are' : 'it is'} not in this report.`),
    h('h3', null, `Bookings (${U.bookings})`),
    U.bookings ? [bars(U.months.map(m => ({ label: m.month, value: m.n })), 'Bookings per month'), table(['Status', 'Bookings'], U.statuses.map(s => [s.status, s.n]))] : h('p', { class: 'muted' }, 'No booking in this period.'),
    G && [h('h3', null, 'Equipment'),
      G.items.length ? [
        h('p', { class: 'muted small' }, 'Days booked count each unit a booking takes; use is days booked against the days in the period for every unit owned.'),
        G.partial.length > 0 && h('p', { class: 'muted small', 'data-out-from': G.partial.length }, `Days out are counted from the oldest check-out history an item keeps (its last ${HISTORY} check-outs and check-ins), so for these they start later than the period: ${G.partial.map(i => `${i.name} from ${fmtShort(i.outFrom)}`).join(', ')}.`),
        table(['Category', 'Items', 'Days booked', 'Days out', 'Use %'], G.categories.map(c => [c.category, c.items, c.booked, c.out, c.use])),
        h('h4', null, 'Most used'), G.most.length ? [bars(G.most.map(i => ({ label: i.name, value: i.booked })), 'Most used equipment, days booked'), table(['Item', 'Days booked', 'Days out', 'Use %'], G.most.map(i => [i.name, i.booked, i.out, i.use]))] : h('p', { class: 'muted small' }, 'Nothing was booked or checked out.'),
        G.least.length > 0 && [h('h4', null, 'Least used'), table(['Item', 'Days booked', 'Days out', 'Use %'], G.least.map(i => [i.name, i.booked, i.out, i.use]))],
        h('h4', null, `Idle (${G.idle.length})`), G.idle.length ? h('p', { class: 'small', 'data-idle': G.idle.length }, G.idle.map(i => i.name).join(', ')) : h('p', { class: 'muted small' }, 'Every item was used.'),
        h('details', null, h('summary', null, 'Every item'), table(['Item', 'Days booked', 'Days out', 'Use %'], G.items.map(i => [i.name, i.booked, i.out, i.use])))]
        : h('p', { class: 'muted' }, 'The team has no equipment yet.')],
    C && [h('h3', null, 'Crew'),
      C.people.some(p => p.days) ? [bars(C.people.filter(p => p.days).slice(0, 10).map(p => ({ label: p.name, value: p.days })), 'Days crewed, by person'), table(['Person', 'Days crewed', 'Bookings'], C.people.map(p => [p.name, p.days, p.bookings]))] : h('p', { class: 'muted' }, 'Nobody was crewed in this period.'),
      C.depts.length > 0 && [h('h4', null, 'By department'), table(['Department', 'People', 'Person-days'], C.depts.map(d => [d.name, d.people, d.days]))]],
  ];
}

export async function saveCsv(T) {
  if (!may(T) || !store.requirePaid('export')) return false;
  const { saveOrShare } = await import('../backup.js');
  const U = report(T), ok = await saveOrShare(useCsv(U), `vdex-use-${U.from}-to-${U.to}.csv`, 'text/csv');
  if (ok) toast('Spreadsheet saved');
  return ok;
}

// open(T): the report's sheet, drawn again when the period changes or the team's records do.
export function open(T) {
  if (!may(T)) { toast('This report is for the team’s admin and members with Bookings.'); return null; }
  css('reports');
  const box = h('div', { class: 'org-rep stack' });
  const draw = () => box.replaceChildren(...[body(report(T), T, draw)].flat(Infinity).filter(Boolean));
  draw();
  const off = store.subscribe(() => { if (box.isConnected) draw(); });
  return sheet('How things are used', h('div', { class: 'stack' }, box,
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-rep': 'use-csv', onclick: () => saveCsv(T) }, icon('download'), ' Spreadsheet (CSV)'))), { onClose: () => off() });
}
