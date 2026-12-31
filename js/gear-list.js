// Gear lists: a printable list of equipment with an Out box on the left of each line and an In box on the right, to
// tick as the kit leaves and as it comes back. Made from a booking (its equipment and quantities, with the project,
// client, dates and venue at the top), from a kit, or from a builder on the Equipment page (whole kits, single items
// and how many, the whole inventory, an optional title and date). Grouped by category in the Equipment page's order,
// a few blank lines for what is added on the day, and "Packed by" and "Checked in by" to sign. Serial numbers only
// when asked for; money never. As a PDF (the boxes drawn, on the paper usual where the device is set: US Letter or
// A4), printed from the page, or as a spreadsheet (CSV) with Out and In columns either side.
// Loaded on first use, from the booking's page and the Equipment page.
import { h, sheet, toast, fmtLong, todayISO, groupBy } from './util.js';
import { icon } from './icons.js';
import * as util from './util.js';
import { db, byId, endOf, qtyOf, usedQty, subscribe, requirePaid } from './store.js';
import * as store from './store.js';
import { CATEGORIES, tidyCategory } from './pages/gear.js';
import { saveOrShare, csvText, csvCell } from './backup.js';
import { printElement } from './callsheet.js';
import { rentalsOf } from './workflow.js';
import { makePdf, paperFor, paperName, deviceRegion, printable } from './pdf.js';

export const BLANK_LINES = 5;
// Newer than the start-up modules of a page still running the build before (tools/compat-any.mjs): taken behind a test.
const unpressed = draw => (util.unpressed ? util.unpressed(draw) : draw());
const can = what => (store.can ? store.can(what) : true);
const ADDED = 'Added on the day', SIGN = ['Packed by', 'Checked in by'], RENTED = 'Rented';

/* ------------------------------------ the list ------------------------------------ */
// Categories in the order the Equipment page offers them, then one's own, A to Z, then Other (a rented item last of all).
const catOf = g => tidyCategory(g.category) || 'Other';
const rank = c => (c === RENTED ? 1e4 : c === 'Other' ? CATEGORIES.length + 1 : CATEGORIES.includes(c) ? CATEGORIES.indexOf(c) : CATEGORIES.length);
// Names in the order one counts them: "card 2" before "card 10".
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
export const byCategory = (a, b) => rank(a) - rank(b) || natural(a, b);
const qtyText = n => (n > 1 ? ` ×${n}` : '');
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'list';

// lines: [{ g, qty }] (an item and how many); rented: [{ item, from }]. → what every format draws from.
export function makeList({ title, meta = [], lines = [], rented = [], serials = false, file = '' }) {
  const merged = new Map(); // one line per item, however it was chosen twice
  for (const { g, qty } of lines) if (g) merged.set(g.id, { g, qty: Math.max(merged.get(g.id)?.qty || 0, Math.max(1, Math.floor(Number(qty)) || 1)) });
  // owned: set when more are asked for than are owned now (a booking made before the count went down), said on the line.
  const rows = [...merged.values()].map(({ g, qty }) => ({ cat: catOf(g), name: String(g.name || '').trim() || 'Unnamed item', qty, owned: qty > qtyOf(g) ? qtyOf(g) : 0, serial: serials ? String(g.serial || '').trim() : '' }));
  for (const r of rented) if (r && String(r.item || '').trim()) rows.push({ cat: RENTED, name: String(r.item).trim(), qty: 1, serial: '', from: String(r.from || '').trim() });
  const groups = [...groupBy(rows, r => r.cat)].sort((a, b) => byCategory(a[0], b[0])).map(([cat, list]) => [cat, list.sort((a, b) => natural(a.name, b.name))]);
  return { title: String(title || '').trim() || 'Gear list', meta: meta.filter(([, v]) => v), groups, serials, business: String(db.profile.business || '').trim(), made: new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), file: file || slug(title), count: rows.reduce((s, r) => s + r.qty, 0) };
}
const noteOf = r => [r.owned && `only ${r.owned} owned`, r.serial && 'S/N ' + r.serial, r.from && 'from ' + r.from].filter(Boolean).join(' · ');
const footerOf = L => [L.business, `Gear list made with Vdex on ${L.made}`].filter(Boolean).join(' · ');
const countText = L => `${L.count} item${L.count === 1 ? '' : 's'}`;

// The booking's equipment, how many of each (as its page says, also when fewer are owned now: the line says so), and
// what is rented for it: with the project, client, dates and venue.
export function bookingList(b, { serials = false } = {}) {
  const v = b.venueId ? byId('venues', b.venueId) : null, address = String(b.address || (v && v.address) || '').replace(/\s*\n\s*/g, ', ').trim();
  const dates = endOf(b) > b.date ? `${fmtLong(b.date)} → ${fmtLong(endOf(b))}` : fmtLong(b.date);
  return makeList({ title: b.title, serials, file: `${slug(b.title)}-${b.date}`,
    meta: [['Client', b.client], [endOf(b) > b.date ? 'Dates' : 'Date', dates], ['Venue', [v && v.name, address].filter(Boolean).join(', ')]],
    lines: (b.gear || []).map(id => ({ g: byId('gear', id), qty: usedQty(b, id) })),
    rented: rentalsOf(b) });
}
// A kit: what it holds, never more of an item than is owned now (as its card counts). Its notes stay off the list.
export function kitList(k, { serials = false } = {}) {
  return makeList({ title: k.name, serials, meta: [['Type of shoot', k.description]],
    lines: (k.gear || []).map(id => byId('gear', id)).filter(Boolean).map(g => ({ g, qty: Math.min(usedQty(k, g.id), qtyOf(g)) })) });
}

/* ------------------------------------ on screen and on paper ------------------------------------ */
const box = () => h('td', { class: 'gl-box' }, h('span', { class: 'gl-tick', 'aria-hidden': 'true' }));
// One table on screen. On paper (paged), a table for each category whose head holds its heading (the first one's the
// column names too): the browser prints a table's head again at the top of each page it runs onto, so a category
// carried onto the next page keeps its heading there.
export function renderList(L, { paged = false } = {}) {
  const cols = () => h('tr', null, h('th', { class: 'gl-out', scope: 'col' }, 'Out'), h('th', { scope: 'col' }, 'Item'), h('th', { class: 'gl-in', scope: 'col' }, 'In'));
  const catRow = cat => h('tr', { class: 'gl-cat' }, h('th', { colspan: 3, scope: 'colgroup' }, cat));
  const itemRows = rows => rows.map(r => h('tr', null, box(), h('td', { class: 'gl-item' }, r.name, r.qty > 1 && h('b', { class: 'gl-qty' }, qtyText(r.qty)), noteOf(r) && h('span', { class: 'gl-note' }, noteOf(r))), box()));
  // the same column widths in every table, whatever its first row holds
  const colgroup = () => h('colgroup', null, h('col', { class: 'gl-c-box' }), h('col'), h('col', { class: 'gl-c-box' }));
  const blankRows = () => Array.from({ length: BLANK_LINES }, () => h('tr', { class: 'gl-blank' }, box(), h('td', { class: 'gl-item' }), box()));
  const tables = paged
    ? [...L.groups.map(([cat, rows], i) => h('table', { class: 'gl-table', 'aria-label': cat }, colgroup(), h('thead', null, i === 0 && cols(), catRow(cat)), h('tbody', null, itemRows(rows)))),
      h('table', { class: 'gl-table gl-keep', 'aria-label': ADDED }, colgroup(), h('thead', null, !L.groups.length && cols(), catRow(ADDED)), h('tbody', { class: 'gl-extra' }, blankRows()))]
    : h('table', { class: 'gl-table', 'aria-label': 'Gear list: ' + L.title }, colgroup(),
      h('thead', null, cols()),
      L.groups.map(([cat, rows]) => h('tbody', null, catRow(cat), itemRows(rows))),
      h('tbody', { class: 'gl-extra' }, catRow(ADDED), blankRows()));
  return h('div', { class: 'gl-doc' },
    h('div', { class: 'gl-head' },
      h('div', { class: 'gl-kicker' }, ['Gear list', L.business].filter(Boolean).join(' · ')),
      h('h2', null, L.title),
      L.meta.length > 0 && h('dl', { class: 'gl-meta' }, L.meta.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      h('div', { class: 'gl-count' }, countText(L))),
    tables,
    h('div', { class: 'gl-sign' }, SIGN.map(label => h('div', { class: 'gl-sign-row' }, h('b', null, label), h('span', null, 'Name'), h('span', { class: 'gl-line' }), h('span', null, 'Date'), h('span', { class: 'gl-line' })))),
    h('div', { class: 'gl-foot' }, footerOf(L)));
}
// The list's own styles, the same on screen (the preview, on the paper colours) and on paper (under #print-root, where
// the printed documents' own rules would otherwise win).
const RULES = [
  ['.gl-head', 'border-bottom:2px solid currentColor;padding-bottom:6px'],
  ['.gl-kicker', 'font-size:.68em;letter-spacing:.2em;text-transform:uppercase;opacity:.75'],
  ['.gl-doc h2', 'margin:4px 0;font-size:1.35em;line-height:1.2'],
  ['.gl-meta', 'display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:4px 0 0'], ['.gl-meta dt', 'opacity:.75'], ['.gl-meta dd', 'margin:0;overflow-wrap:anywhere'],
  ['.gl-count', 'margin-top:4px;font-size:.85em;opacity:.75'],
  ['.gl-table', 'width:100%;border-collapse:collapse;margin:6px 0 0;table-layout:fixed'], ['.gl-table .gl-c-box', 'width:2.6em'],
  ['.gl-table th,.gl-table td', 'padding:6px 4px;border-bottom:1px solid rgba(128,128,128,.4);text-align:left;vertical-align:middle;font-size:1em;color:inherit;text-transform:none;letter-spacing:normal'],
  ['.gl-table thead th', 'font-size:.68em;letter-spacing:.12em;text-transform:uppercase;opacity:.8;border-bottom:1.5px solid currentColor'],
['.gl-table .gl-in,.gl-table td.gl-box:last-child', 'text-align:right'],
  ['.gl-table .gl-cat th', 'padding-top:14px;font-size:.74em;font-weight:700;letter-spacing:.14em;text-transform:uppercase;border-bottom:1.5px solid currentColor'],
  ['.gl-tick', 'display:inline-block;width:15px;height:15px;border:1.5px solid currentColor;border-radius:2px;box-sizing:border-box;vertical-align:middle'],
  ['.gl-item', 'overflow-wrap:anywhere'], ['.gl-qty', 'white-space:nowrap'], ['.gl-note', 'display:block;font-size:.8em;opacity:.75'],
  ['.gl-blank td', 'height:30px'], ['.gl-table tr', 'break-inside:avoid'], ['.gl-table thead', 'display:table-header-group'], ['.gl-keep', 'break-inside:avoid'], // the blank lines together on one page
  ['.gl-sign', 'margin-top:18px;display:grid;gap:16px;break-inside:avoid'],
  ['.gl-sign-row', 'display:grid;grid-template-columns:auto 1fr auto minmax(6em,.6fr);gap:4px 8px;align-items:end'], ['.gl-sign-row b', 'grid-column:1/-1'],
  ['.gl-sign-row span', 'font-size:.85em;opacity:.8'], ['.gl-sign-row .gl-line', 'border-bottom:1px solid currentColor;height:1.3em;opacity:1'],
  ['.gl-foot', 'margin-top:16px;font-size:.74em;opacity:.75'],
];
const css = prefix => RULES.map(([sel, decl]) => `${sel.split(',').map(s => prefix + s.trim()).join(',')}{${decl}}`).join('\n');
function ensureCss() {
  if (document.getElementById('gl-css')) return;
  document.head.append(h('style', { id: 'gl-css' }, css('') + `\n.gl-label{font-size:.8rem;color:var(--muted);font-weight:600}.gl-paper{max-height:none}.gl-preview>summary{cursor:pointer;font-weight:600;padding:6px 0}@media (min-width:560px){.stack .gl-acts .btn{width:auto}}` + `\n@media print{${css('#print-root ')}#print-root .gl-doc{font-size:12.5px}}`));
}

// Printed from the page, as call sheets are; the paper is set while it prints and let go after, so a call sheet
// printed next keeps the printer's own size.
function printList(L, paper) {
  ensureCss();
  // The page's number at its foot, as the PDF has it (a browser that cannot draw in the margin leaves it out).
  const page = h('style', { id: 'gl-page-css' }, `@media print{@page{size:${paper === 'letter' ? 'letter' : 'A4'};margin:12mm;@bottom-right{content:counter(page) " / " counter(pages);font:9px sans-serif;color:#555}}}`);
  document.getElementById('gl-page-css')?.remove(); document.head.append(page);
  printElement(renderList(L, { paged: true }));
  // printElement takes its #print-root away when printing ends (or gives up): the paper size goes with it.
  const root = document.getElementById('print-root');
  if (!root) return page.remove();
  const watch = new MutationObserver(() => { if (!root.isConnected) { watch.disconnect(); page.remove(); } });
  watch.observe(document.body, { childList: true });
}

// The PDF's fonts have Latin letters only: a name in emoji alone, or in another script, would print as nothing or as
// '???', so it says so instead, and lost (the number of such names) tells the one saving it that Print shows them.
const UNSHOWN = 'name the PDF can’t show: Print shows it';
export function listPdf(L, paper = paperFor()) {
  let lost = 0;
  const say = (str, stand) => { if (printable(str)) return str; lost++; return stand; };
  const groups = L.groups.map(([cat, rows]) => ({ heading: say(cat, 'Category the PDF can’t show'), rows: rows.map(r => ({ text: say(r.name, `(${UNSHOWN})`) + qtyText(r.qty), note: noteOf(r) })) }));
  const title = say(L.title, 'Gear list');
  const bytes = makePdf({ title: 'Gear list — ' + title, paper, footer: footerOf(L), blocks: [
    { type: 'subtitle', text: ['GEAR LIST', L.business].filter(Boolean).join('  ·  ') },
    { type: 'title', text: title },
    { type: 'space', h: 5 },
    ...L.meta.map(([k, v]) => ({ type: 'kv', k, v: String(v).replace(/ → /g, ' – ') })), // the PDF's fonts have no arrow: '>' would stand in
    { type: 'kv', k: 'Items', v: String(L.count) },
    { type: 'checklist', head: ['Out', 'Item', 'In'], groups, blank: BLANK_LINES, blankHeading: ADDED },
    { type: 'sign', items: SIGN },
  ] });
  return Object.assign(bytes, { lost });
}

// A spreadsheet of the same list: Out first and In last, as on paper, an empty cell in each to tick (an x, or a
// date); the item, how many, its category (and serial number when asked for) between them.
export function listCsv(L) {
  const q = csvText, row = cells => cells.map(c => (typeof c === 'number' ? csvCell(c) : q(c))).join(',');
  const head = ['Out', 'Item', 'Qty', 'Category', ...(L.serials ? ['Serial number'] : []), 'In'], blank = head.map(() => '');
  const lines = [row(['Gear list', L.title]), ...L.meta.map(([k, v]) => row([k, v])), row(['Items', L.count]), row([]), row(head)];
  for (const [cat, rows] of L.groups) for (const r of rows) lines.push(row(['', r.name + [r.owned && `only ${r.owned} owned`, r.from && `from ${r.from}`].filter(Boolean).map(x => ` (${x})`).join(''), r.qty, cat, ...(L.serials ? [r.serial] : []), '']));
  for (let i = 0; i < BLANK_LINES; i++) lines.push(row(blank.map((c, j) => (j === 3 ? ADDED : c))));
  lines.push(row([]), ...SIGN.map(s => row([s, '', 'Date', ''])), row([]), row([footerOf(L)]));
  return '﻿' + lines.join('\r\n');
}

/* ------------------------------------ the sheets ------------------------------------ */
const regionText = r => { try { return r ? new Intl.DisplayNames(undefined, { type: 'region' }).of(r) : ''; } catch { return r; } };
// Show serial numbers, the three ways out, which paper, and a preview of the list. make({ serials }) → the list, or
// null: then the buttons say `empty` (nothing picked yet) and the preview what to do. folded: the preview is behind a
// Preview fold (the builder, whose picking comes first).
function outputPanel(make, { empty = '', folded = false } = {}) {
  ensureCss();
  const paper = paperFor(), region = deviceRegion();
  const serials = h('input', { type: 'checkbox', 'data-serials': '' });
  const get = (say = true) => { const L = make({ serials: serials.checked }); if (!L && say && empty) toast(empty); return L; };
  const paperView = h('div', { class: 'cs-paper gl-paper', role: 'region', 'aria-label': 'Preview of the gear list' });
  const draw = () => { const L = get(false); paperView.replaceChildren(L ? renderList(L) : h('p', { class: 'muted' }, 'Tick kits or items above to see the list here.')); };
  serials.addEventListener('change', draw);
  const pdf = async () => {
    const L = get(); if (!L) return;
    try {
      const bytes = listPdf(L, paper);
      if (await saveOrShare(bytes, `gear-list-${L.file}.pdf`, 'application/pdf')) toast(bytes.lost ? `PDF saved. ${bytes.lost === 1 ? 'One name is' : bytes.lost + ' names are'} in letters the PDF can’t show: Print shows ${bytes.lost === 1 ? 'it' : 'them'} as typed.` : 'PDF saved');
    } catch (e) { toast('Could not make the PDF: ' + (e.message || e)); }
  };
  const csv = async () => { const L = get(); if (!L || !requirePaid('export')) return; if (await saveOrShare(listCsv(L), `gear-list-${L.file}.csv`, 'text/csv')) toast('Spreadsheet saved'); };
  const el = h('div', { class: 'stack gl-out-panel' },
    h('label', { class: 'check' }, serials, h('span', null, 'Show serial numbers')),
    h('div', { class: 'actions gl-acts' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { const L = get(); if (L) printList(L, paper); } }, icon('print'), ' Print'),
      h('button', { class: 'btn ghost', type: 'button', onclick: pdf }, icon('file'), ' Save PDF'),
      h('button', { class: 'btn ghost', type: 'button', onclick: csv }, icon('table'), ' Spreadsheet (CSV)')),
    h('p', { class: 'small muted gl-paper-note' }, `Paper: ${paperName(paper)}, for this device’s region${region ? ` (${regionText(region)})` : ''}. Values never appear on the list.`),
    folded ? h('details', { class: 'gl-preview' }, h('summary', null, 'Preview'), paperView) : paperView);
  draw();
  return { el, draw };
}
// Redraws the preview when the data changes elsewhere (a sync, another tab): never under a press (js/util.js).
function live(draw) { const off = subscribe(r => { if (r !== 'status') unpressed(draw); }); return off; }
const allowed = () => { if (can('gear')) return true; toast('Gear lists come with the Equipment page, which this team has not given you.'); return false; };

export function openBookingList(id) {
  if (!allowed()) return;
  const b0 = byId('bookings', id); if (!b0) return;
  let close = () => {};
  const { el, draw } = outputPanel(({ serials }) => { const b = byId('bookings', id); if (!b) { toast('That booking has been deleted'); close(); return null; } return bookingList(b, { serials }); });
  const off = live(draw);
  ({ close } = sheet('Gear list: ' + b0.title, el, { onClose: off }));
  // Out and In to tap (and, in a team, to scan) on screen, kept on the booking (js/gear-ticks.js, B3a)
  import('./gear-ticks.js').then(m => { if (el.isConnected) el.prepend(m.ticksCard(id)); }).catch(() => {});
}
export function openKitList(id) {
  if (!allowed()) return;
  const k0 = byId('kits', id); if (!k0) return;
  let close = () => {};
  const { el, draw } = outputPanel(({ serials }) => { const k = byId('kits', id); if (!k) { toast('That kit has been deleted'); close(); return null; } return kitList(k, { serials }); });
  const off = live(draw);
  ({ close } = sheet('Gear list: ' + k0.name, el, { onClose: off }));
}

// The builder: whole kits, single items and how many of each, or the whole inventory; a title and a date if wanted.
export function openGearListBuilder() {
  if (!allowed()) return;
  const gear = [...db.gear].sort((a, b) => byCategory(catOf(a), catOf(b)) || natural(a.name, b.name));
  const items = new Map(); // id → { cb, qty (input or null), max }
  const stepper = (g, cb) => {
    const max = qtyOf(g);
    if (max < 2) return { input: null, set: () => {} };
    const input = h('input', { type: 'number', min: 1, max, value: 1, inputMode: 'numeric', 'aria-label': `How many ${g.name} (you own ${max})` });
    const set = n => { input.value = Math.min(max, Math.max(1, Math.floor(n) || 1)); };
    input.addEventListener('change', () => { set(Number(input.value)); cb.checked = true; });
    const el = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `One fewer ${g.name}`, onclick: () => { set(Number(input.value) - 1); changed(); } }, icon('minus')),
      input,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `One more ${g.name}`, onclick: () => { set(Number(input.value) + 1); cb.checked = true; changed(); } }, icon('plus')));
    return { input, set, el };
  };
  const itemChecks = gear.length
    ? h('div', { class: 'checks gl-items' }, [...groupBy(gear, catOf)].map(([cat, list]) => h('fieldset', null, h('legend', null, cat), list.map(g => {
      const cb = h('input', { type: 'checkbox', 'data-id': g.id }), st = stepper(g, cb);
      items.set(g.id, { cb, ...st, max: qtyOf(g) });
      const label = h('label', { class: 'check' }, cb, h('span', null, g.name, qtyOf(g) > 1 && h('em', null, ` (${qtyOf(g)} owned)`)));
      return st.el ? h('div', { class: 'check-row' }, label, st.el) : label;
    }))))
    : h('p', { class: 'muted' }, 'Add equipment first, then make lists from it.');
  const pick = (id, n) => { const it = items.get(id); if (!it) return; it.cb.checked = true; it.set(Math.max(it.input ? Number(it.input.value) : 1, n)); };
  const units = db.gear.reduce((s, g) => s + qtyOf(g), 0);
  // Whole inventory is ticked while every item is, at the number owned; unticked, it clears the list, kits and all.
  const whole = h('input', { type: 'checkbox', 'data-whole': '' });
  const kitChecks = [];
  whole.addEventListener('change', () => {
    for (const [id, it] of items) { if (whole.checked) pick(id, it.max); else { it.cb.checked = false; it.set(1); } }
    if (!whole.checked) for (const cb of kitChecks) cb.checked = false;
  });
  const wholeNow = () => { whole.checked = items.size > 0 && [...items.values()].every(it => it.cb.checked && (!it.input || Number(it.input.value) >= it.max)); };
  const kitBoxes = db.kits.map(k => {
    const cb = h('input', { type: 'checkbox', 'data-kit': k.id }); kitChecks.push(cb);
    cb.addEventListener('change', () => { if (cb.checked) for (const id of k.gear || []) { const g = byId('gear', id); if (g) pick(id, Math.min(usedQty(k, id), qtyOf(g))); } });
    // counted as the kit's card counts it: each item as many times as the kit holds it (never more than is owned)
    const n = (k.gear || []).map(id => byId('gear', id)).filter(Boolean).reduce((s, g) => s + Math.min(usedQty(k, g.id), qtyOf(g)), 0);
    return h('label', { class: 'check' }, cb, h('span', null, k.name, h('em', null, ` ${n} item${n === 1 ? '' : 's'}`)));
  });
  const title = h('input', { type: 'text', id: 'gl-title', placeholder: 'e.g. Van load, Saturday wedding', autocomplete: 'off' });
  const date = h('input', { type: 'date', id: 'gl-date' });
  const chosen = () => [...items].filter(([, it]) => it.cb.checked).map(([id, it]) => ({ g: byId('gear', id), qty: it.input ? Number(it.input.value) : 1 })).filter(l => l.g);
  const make = ({ serials }) => {
    const lines = chosen();
    if (!lines.length) return null;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(date.value) ? date.value : '';
    return makeList({ title: title.value || 'Gear list', serials, meta: [['Date', day && fmtLong(day)]], lines, file: `${slug(title.value || 'gear')}-${day || todayISO()}` });
  };
  const out = outputPanel(make, { empty: 'Tick a kit or some items first', folded: true });
  let frame = 0;
  // (not on Whole inventory's own events: a tick box's input comes before its change, before the items are ticked)
  function changed(e) { if (!e || e.target !== whole) wholeNow(); cancelAnimationFrame(frame); frame = requestAnimationFrame(() => out.draw()); }
  const body = h('div', { class: 'stack gl-builder' },
    h('p', { class: 'small muted' }, 'Pick whole kits, single items and how many of each, or the whole inventory. The list prints with an Out box and an In box on every line.'),
    h('div', { class: 'form' },
      h('div', { class: 'field' }, h('label', { for: 'gl-title' }, 'Title (optional)'), title),
      h('div', { class: 'field' }, h('label', { for: 'gl-date' }, 'Date (optional)'), date)),
    h('div', { class: 'field wide' }, h('span', { class: 'gl-label', id: 'gl-kits-l' }, 'Kits'),
      h('div', { class: 'checks gl-kits', role: 'group', 'aria-labelledby': 'gl-kits-l' },
        h('label', { class: 'check' }, whole, h('span', null, 'Whole inventory', h('em', null, ` ${units} item${units === 1 ? '' : 's'}`))),
        kitBoxes),
      h('small', { class: 'muted' }, 'Ticking a kit ticks its equipment below, with its quantities. You can still change them.')),
    h('div', { class: 'field wide' }, h('span', { class: 'gl-label', id: 'gl-items-l' }, 'Equipment'), itemChecks),
    out.el);
  if (gear.length) { itemChecks.setAttribute('role', 'group'); itemChecks.setAttribute('aria-labelledby', 'gl-items-l'); }
  body.addEventListener('change', changed);
  body.addEventListener('input', changed);
  const off = live(changed);
  sheet('Gear list', body, { onClose: () => { off(); cancelAnimationFrame(frame); }, dismissOnBackdrop: false });
}
