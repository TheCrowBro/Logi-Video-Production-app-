// Vdex for Organisations: the team's rate cards, as data (B4c, idea 7; docs/organisations-design.md §15.16). A rate card
// is a record of its own kind, `rcard:<id>`, under the Money key: only those with Money hold it, and only an admin's
// device writes it (ADMIN_KINDS). Its rows price a crew role (by the role's name), an equipment item (by its id) or a
// category of equipment (by its name), by the day, half day, hour, overtime hour and kit fee, in the card's currency and
// with its tax rate. One card is the team's default; others name the clients they are for, and a booking for one of
// them is priced by that card. What is offered from a card is only a starting figure: every line stays editable.
// Worked out on the device: no request of its own, nothing new on the server. Pure: no DOM, no storage. Loaded with
// import() only (js/org/shell.js, when a team that has rate cards opens; js/org/rates-ui.js).
import { RATES } from './proto.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const norm = s => String(s == null ? '' : s).trim().toLowerCase();
export const UNIT_WORDS = { day: 'Day', half: 'Half day', hour: 'Hour', ot: 'Overtime hour', kit: 'Kit fee' };
export const WHAT_WORDS = { role: 'Crew role', gear: 'Equipment item', cat: 'Equipment category' };
// A rate as typed ('', a number, or a short text such as "900"): a number, or null for none.
export const amount = v => (v === '' || v == null || typeof v === 'boolean' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

// The cards a database holds (none outside a team, or without Money), each one that a page can draw.
export const cards = db => (db && Array.isArray(db.rateCards) ? db.rateCards.filter(c => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string') : []);
// The team's default card: of those marked default, the one marked last (two admins offline may each have marked one:
// the later mark stands, whichever device synced last; the same time: the first by id).
export function defaultCard(db) {
  const marked = cards(db).filter(c => c.isDefault === true || c.isDefault === 1);
  return marked.sort((a, b) => (Number(b.defAt) || 0) - (Number(a.defAt) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] || null;
}
// The card a booking is priced by: the one that names its client, else the default, else none. With the booking (`b`,
// Contacts 1.8.0): a card that names the company its client was picked from counts too, so a card for "Harbour Brewing
// Co." prices a booking whose client is Ana Ruiz, a client contact there (js/contacts.js: the link counts only while the
// client text is the text it was made with; a client contact's company is their first).
export function cardFor(db, client, b = null) {
  const all = cards(db), names = [norm(client), ...companyNames(db, b)].filter(Boolean);
  const named = names.map(c => all.find(k => Array.isArray(k.clients) && k.clients.some(n => norm(n) === c))).find(Boolean) || null;
  return named || defaultCard(db);
}
function companyNames(db, b) {
  if (!db || !isObj(b) || !b.clientId || b.client !== b.clientLinkedAs) return [];
  const cos = Array.isArray(db.companies) ? db.companies.filter(isObj) : [], co = cos.find(c => c.id === b.clientId);
  if (co) return [norm(co.name)];
  const p = (Array.isArray(db.crew) ? db.crew : []).find(x => isObj(x) && x.id === b.clientId && (x.kind === 'client' || x.kind === 'both'));   // (kindOf() in js/contacts.js)
  const first = p && Array.isArray(p.companies) ? p.companies.map(id => cos.find(c => c.id === id)).find(Boolean) : null;
  return first ? [norm(first.name)] : [];
}
const rowsOf = card => (card && Array.isArray(card.rows) ? card.rows.filter(r => isObj(r) && RATES.what.includes(r.what)) : []);
// The row a thing is priced by: an item by its own id first, then its category; a person by their role.
export function rowFor(card, { role, gearId, category } = {}) {
  const rows = rowsOf(card);
  if (gearId) { const r = rows.find(x => x.what === 'gear' && x.ref === gearId); if (r) return r; }
  if (category) { const r = rows.find(x => x.what === 'cat' && norm(x.ref) === norm(category)); if (r) return r; }
  if (role) { const r = rows.find(x => x.what === 'role' && norm(x.ref) === norm(role)); if (r) return r; }
  return null;
}
// → { amount, unit, card, row } for one unit of a thing on a booking's card, or null where the card has no such rate.
// `b`: the booking, so a card that names the company its client was linked from is found (cardFor), as on its quote.
export function rateFor(db, client, thing, unit = 'day', b = null) {
  const card = cardFor(db, client, b), row = card && rowFor(card, thing), n = row ? amount(row[unit]) : null;
  return n == null ? null : { amount: n, unit, card, row };
}
// The line a person's role is offered at: the card's day rate (or, with none, its hour rate for a standard day).
export function personRate(db, client, role, b = null) {
  const day = rateFor(db, client, { role }, 'day', b); if (day) return { amount: day.amount, hourly: false, card: day.card };
  const hour = rateFor(db, client, { role }, 'hour', b); return hour ? { amount: hour.amount, hourly: true, card: hour.card } : null;
}

/* --------------------------------------- lines on a quote or an invoice --------------------------------------- */
// The suggested lines of a booking (js/money.js suggestLines), priced from its rate card where the card has a rate:
// a crew member's line takes their role's rate (`crew:<id>` and a hired person's `person:<id>`); the gear on the booking
// is priced item by item (by its id, else its category: the day rate for each shoot day, and the kit fee once), and the
// "Equipment package" line then gives way to those, unless no item of it has a rate. Lines the card says nothing about
// stay as they were. Pure: `db` is the team's database as the device holds it; `days` the booking's shoot days.
export function priceLines(db, b, lines, days = 1) {
  if (!db || !b || !Array.isArray(lines)) return lines;
  const card = cardFor(db, b.client, b); if (!card) return lines;
  const byId = (list, id) => (Array.isArray(db[list]) ? db[list].find(x => x && x.id === id) : null);
  const hires = Array.isArray(b.hires) ? b.hires : [];
  let out = lines.map(l => {
    const src = String(l.src || ''), role = src.startsWith('crew:') ? (byId('crew', src.slice(5)) || {}).role : src.startsWith('person:') ? (hires.find(h => h && h.id === src.slice(7)) || {}).role : '';
    if (!role) return l;
    const r = personRateOn(card, role); if (!r) return l;
    return { ...l, price: r.amount, ...(r.hourly && l.unit === 'day' ? { unit: 'hour', qty: Number(l.qty) || 1 } : {}), rc: card.id };
  });
  const gear = (Array.isArray(b.gear) ? b.gear : []).map(id => byId('gear', id)).filter(Boolean), qty = isObj(b.gearQty) ? b.gearQty : {}, add = [];
  for (const g of gear) {
    const row = rowFor(card, { gearId: g.id, category: g.category }); if (!row) continue;
    const n = Math.max(1, Number(qty[g.id]) || 1), day = amount(row.day), kit = amount(row.kit);
    if (day != null) add.push({ desc: `Equipment: ${g.name}${n > 1 ? ' × ' + n : ''}`, qty: days * n, unit: 'day', price: day, src: 'rg:' + g.id, sq: days * n, rc: card.id });
    if (kit != null) add.push({ desc: `Kit fee: ${g.name}`, qty: n, unit: 'each', price: kit, src: 'rk:' + g.id, sq: n, rc: card.id });
  }
  if (add.length) { const at = out.findIndex(l => l.src === 'kit'); out = out.filter(l => l.src !== 'kit'); out.splice(at < 0 ? out.length : at, 0, ...add.map(l => ({ id: newId(), ...l }))); }
  return out;
}
const personRateOn = (card, role) => { const row = rowFor(card, { role }); if (!row) return null; const d = amount(row.day); if (d != null) return { amount: d, hourly: false }; const h = amount(row.hour); return h != null ? { amount: h, hourly: true } : null; };
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), b => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[b & 63]).join('');

// A new quote or invoice for a booking with a rate card (B4c, after review): the card's tax rate and its name, where the
// card has one, as the document's own (still editable); and the card's currency, when it is not the one the team's
// documents are written in (`other`: the card's prices are offered as they are, never converted, so the device says so).
// → { values: { taxRate, taxLabel }, card, other } or null.
export function docTerms(db, b, sym = '') {
  const card = cardFor(db, b && b.client, b); if (!card) return null;
  const tax = amount(card.tax), values = tax == null ? {} : { taxRate: tax, ...(String(card.taxLabel || '').trim() ? { taxLabel: String(card.taxLabel).trim() } : {}) };
  const cur = String(card.currency || '').trim(), mine = String(sym || '').trim(), same = (x, y) => x.toUpperCase() === y.toUpperCase() || (CODES[x] || x.toUpperCase()) === (CODES[y] || y.toUpperCase());
  return { values, card, other: !!cur && !!mine && !same(cur, mine) };
}
const CODES = { '$': 'USD', '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', 'A$': 'AUD', 'C$': 'CAD', 'NZ$': 'NZD', 'CHF': 'CHF', 'kr': 'SEK' };
// What a hired person's row on a booking is offered at, from the booking's card: { rate, rateUnit } or null.
export function hireRate(db, b, role) {
  const card = cardFor(db, b && b.client, b); if (!card) return null;
  const r = personRateOn(card, role); return r ? { rate: r.amount, rateUnit: r.hourly ? 'hour' : 'day' } : null;
}

/* ----------------------------------------------- rates from a spreadsheet ----------------------------------------------- */
// Rows pasted or read from a spreadsheet (js/table-read.js: lists of cells, or { cells }) → a card's rows. Each row: what it prices (a crew role, or an
// equipment item or category of the team's by its name), then the day, half day, hour, overtime hour and kit fee, as
// many as the row has ("£650", "1,200.50"). A first row of headings, and a row with no rate, are left out. `gear`: the
// team's equipment, so an item's or category's name is known as one.
const cell = v => String(v == null ? '' : v).trim();
const money = v => { const s = cell(v).replace(/[^\d.,-]/g, ''); if (!s) return null; const n = Number(/,\d{1,2}$/.test(s) && !/\.\d/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')); return Number.isFinite(n) && n >= 0 ? n : null; };
export function rowsFromTable(table, gear = []) {
  const out = [], items = new Map(gear.filter(g => g && g.id && g.name).map(g => [norm(g.name), g.id])), cats = new Set(gear.map(g => norm(g && g.category)).filter(Boolean));
  for (const r of Array.isArray(table) ? table : []) {
    const cells = Array.isArray(r) ? r : r && Array.isArray(r.cells) ? r.cells : [], ref = cell(cells[0]);   // (a row as js/table-read.js gives it: { n, cells })
    if (!ref || ref.length > 128) continue;
    const rates = Object.fromEntries(RATES.units.map((u, i) => [u, money(cells[i + 1])]).filter(([, n]) => n != null));
    if (!Object.keys(rates).length) continue;
    const key = norm(ref), row = items.has(key) ? { what: 'gear', ref: items.get(key) } : cats.has(key) ? { what: 'cat', ref } : { what: 'role', ref };
    out.push({ id: newId(), ...row, ...rates });
    if (out.length >= RATES.rows) break;
  }
  return out;
}
