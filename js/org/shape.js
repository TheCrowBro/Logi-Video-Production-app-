// Vdex for Organisations: per-kind shape checks (docs/organisations-design.md §8.6, §25.6). A record written by
// another device is only data until it has passed here: a list is a list, a thing in a list has an id where the pages
// and the merges go by id, a date is a date, a count is within reason. So a bad record is refused whole and never
// breaks a page, and never reaches a merge. check() never throws and never changes what it is given.
//
// What it does not do: decide who may write a kind (envelope.js, from the log), or keep money out of a core record
// (split.js's join() drops it). A field no table below names is let through as plain data: a newer Vdex may have added
// it. A new field type in a form goes into the tables in the same commit.
import { KINDS, MONEY_SPLIT, DEVICE_KINDS, LIMITS, SMALLER_LEVELS, DEPTS, SEND, PROJECT, TEMPLATE_KINDS } from './proto.js';
import { AVAIL, APPROVE } from './proto.js';   // (B4b: availability and approvals)
import { RATES } from './proto.js';   // (B4c: rate cards)
import { TBUDGET, TB } from './proto.js';   // (Team Budget, §15.17: people costs; claims, the gear wish list, more approvals)
import { UNIT, DAY_ID } from './proto.js';   // (B5b: a booking's shoot days)

const INERT = ['__proto__', 'constructor', 'prototype']; // keys dropped by every reader before anything else (§8.3)
const DEPTH = 32, LIST = 20000, KEYS = 20000, STRING = 2000000;
class Bad extends Error {}
const no = why => { throw new Bad(why); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

// Text as it can be signed and sealed: half a character pair (an emoji cut in two by a shortened quote) becomes U+FFFD,
// as an encoder would write it. canon() refuses such text, so a body is put right here, before it is sealed.
const wellFormed = s => (/\p{Cs}/u.test(s) ? s.replace(/\p{Cs}/gu, '\uFFFD') : s);
// A deep copy that is plain JSON data and nothing else: no inert keys, no undefined (a key holding it is left out, as
// JSON leaves it out), no number that is not finite, no object that is not a plain one, nothing nested too deep.
function clean(v, path, depth) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : no(path);
  if (typeof v === 'string') return v.length <= STRING ? wellFormed(v) : no(path);
  if (typeof v !== 'object' || depth >= DEPTH) return no(path);
  if (Array.isArray(v)) {
    if (v.length > LIST) no(path);
    const out = []; for (let i = 0; i < v.length; i++) out.push(clean(v[i], path, depth + 1));
    return out;
  }
  const proto = Object.getPrototypeOf(v);
  if (Object.prototype.toString.call(v) !== '[object Object]' || !(proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null)) no(path);
  const keys = Object.keys(v); if (keys.length > KEYS) no(path);
  const out = {};
  for (const k of keys) { if (INERT.includes(k) || v[k] === undefined) continue; const key = wellFormed(k); if (!INERT.includes(key)) out[key] = clean(v[k], path ? path + '.' + key : key, depth + 1); }
  return out;
}

/* ---------------------------------------------------- types ---------------------------------------------------- */
// Each answers true for a value that may stand in that place. Text is text and a list is a list, because pages call
// text and list methods on them; a number may also be '' or a short text, as a form leaves it.
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayOf = v => { const m = DATE.exec(v); if (!m) return NaN; const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return new Date(t).getUTCDate() === +m[3] ? t : NaN; };
const str = (max = 5000) => v => typeof v === 'string' && v.length <= max;
const text = str(500000), line = str(5000);
const id = v => typeof v === 'string' && v.length >= 1 && v.length <= 128;
const num = v => v === null || v === '' || (typeof v === 'number' && Math.abs(v) <= 1e15) || (typeof v === 'string' && v.length <= 40);
const count = max => v => Number.isInteger(v) && v >= 0 && v <= max;
const flag = v => v === null || typeof v === 'boolean' || v === 0 || v === 1;
const stamp = v => v === null || (typeof v === 'number' && v >= 0 && v <= 1e14);
const date = v => v === '' || v === null || (typeof v === 'string' && !Number.isNaN(dayOf(v)));
const day = v => typeof v === 'string' && !Number.isNaN(dayOf(v)); // a date that must be there
const clock = v => v === '' || v === null || (typeof v === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(v));
const scalar = v => v === null || typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 5000);
const or = (...types) => v => types.some(t => t(v));
const nil = v => v === null;
const ids = (max = 5000) => v => Array.isArray(v) && v.length <= max && v.every(id);
const map = (type, max = 5000) => v => isObj(v) && Object.keys(v).length <= max && Object.values(v).every(type);
// A plain object: the fields named are checked, the rest are let through.
const obj = (fields = {}, need = []) => v => isObj(v) && need.every(k => v[k] !== undefined) && Object.keys(fields).every(k => v[k] === undefined || fields[k](v[k]));
// Only the fields named, and each as given.
const only = fields => v => isObj(v) && Object.keys(v).every(k => Object.prototype.hasOwnProperty.call(fields, k) && fields[k](v[k]));
// A list of things. Each is a plain object; an id, where one is there, is an id; `ided`: every one has an id, and no
// two the same (the pages, the merges and the money split go by it).
const rows = (fields = {}, { max = 5000, ided = false } = {}) => v => Array.isArray(v) && v.length <= max && v.every(obj({ id, ...fields }, ided ? ['id'] : []))
  && (!ided || new Set(v.map(r => r.id)).size === v.length);

/* ---------------------------------------------------- kinds ---------------------------------------------------- */
const shared = or(nil, obj({ rows: map(ids(20000)), by: line, at: stamp }));
const signed = or(nil, obj({ dev: str(128), hn: num, sig: str(128) }));   // (who wrote an equipment log entry, B3: js/org/upkeep.js)
const doc = or(nil, obj({ number: line, date, until: date, due: date, lines: rows({ desc: text, qty: num, price: num, unit: line }), taxRate: num, taxLabel: line, notes: text, status: line, deposit: num, payments: rows({ date, amount: num, method: line, note: text }), calc: num, updatedAt: stamp }));
const note = { frames: num, text, at: line, kind: line, take: num, upd: stamp, rate: scalar, quote: text, start: num, end: num, dur: num };
const profile = { name: line, business: line, title: line, phone: line, email: line, website: line, location: line, currency: str(20), bio: text, updatedAt: stamp };
// Departments (B2, idea 8): team:main's depts [{ id, name, crew }], and in a member's dir record the ids of theirs.
const sendParts = part => Object.fromEntries(SEND[part].map(k => [k, v => typeof v === 'boolean']));
const depts = rows({ name: v => str(DEPTS.name)(v) && v.trim() !== '', crew: ids() }, { max: DEPTS.max, ided: true });
const moneyRows = fields => map(only(Object.fromEntries(fields.map(f => [f, f === 'rateUnit' ? str(20) : num]))), 5000);
// For each kind: `fields` checked where they are there, `need` that must be there, and `only` where no other field may be.
const kind = (fields, need = [], only = false) => ({ fields, need, only });
const KIND = {
  booking: kind({
    id, title: line, client: line, type: line, status: line, date: day, endDate: date, start: clock, end: clock,
    editDays: rows({ date, start: clock, end: clock }, { max: 400 }), venueId: or(nil, str(128)), address: text,
    stakeholders: rows({ name: line, role: line, phone: line, email: line, contactId: line, linkedAs: line }, { max: 500 }),
    clientId: or(nil, str(128)), clientLinkedAs: line, // the client contact or company the client text was picked from (js/contacts.js)
    crew: ids(), kits: ids(), gear: ids(), gearQty: map(num), crewStatus: map(scalar), crewCall: map(scalar),
    breakMinutes: num, breakNote: line, notes: text, checks: map(scalar, 20000),
    shots: rows({ text, done: flag }), media: rows({ label: line }), deliverables: rows({ name: line, duration: line, due: date, status: line, link: line, delivered: date }),
    look: or(nil, obj({ palettes: rows({ name: line, wheel: line, scheme: line, hue: num, sat: line, cols: rows({ k: num, r: num, v: flag }, { max: 60 }), note: text, linked: flag, key: line, updatedAt: stamp }, { max: 500 }), scenes: map(scalar, 20000), updatedAt: stamp })), // the colour palettes (js/palette-core.js reads them with care: no closed list of schemes, no range of hues)
    licences: rows({ kind: line, title: line, licence: line, source: line }), rentals: rows({ item: line, from: line, pickup: date, return: date, booked: scalar }),
    hires: rows({ name: line, role: line, phone: line, email: line, notes: text }),
    callSheet: or(nil, obj({ schedule: rows({ time: scalar, date, text }), generalCall: clock, lunch: clock, wrap: clock, dress: text, emergency: text, notes: text, weather: text, editedAt: stamp, sentAt: stamp })),
    board: or(nil, obj({ list: or(nil, v => Array.isArray(v)), cast: or(nil, v => Array.isArray(v)), updatedAt: stamp, editedAt: stamp })),
    shared, practice: flag, ticksOwn: flag, updatedAt: stamp,
    gearTicks: or(nil, obj({ out: map(stamp), in: map(stamp) })), // its gear list's Out and In, tapped or scanned (B3a: js/gear-ticks.js)
  }, ['id', 'date']),
  tpl: kind({ id, name: line, base: line, icon: str(40), start: clock, end: clock, breakMinutes: num, breakNote: line, crew: ids(), kits: ids(), gear: ids(), gearQty: map(num),
    deliverables: rows({ name: line, duration: line, dueDays: num }), schedule: rows({ time: scalar, text }), shots: or(text, rows({ text })), notes: text, updatedAt: stamp }, ['id']),
  chk: kind({}),
  // A person's emergency contact (emergencyName, emergencyPhone) is PRIVATE (proto.js): split.js never sends it.
  // Contacts (1.8.0): kind is 'client' or 'both' (absent: crew); the groups a person is in are lists of ids.
  crew: kind({ id, name: line, role: line, phone: line, email: line, link: line, notes: text, shared, kind: str(20), jobTitle: line, companies: ids(), crewTeams: ids(), billingAddress: text, taxNumber: line, updatedAt: stamp }, ['id']),
  gear: kind({ id, name: line, category: line, value: num, serial: line, qty: num, notes: text, location: line, purchased: date, warranty: date, firmware: line, serviceEvery: num, description: text,
    log: rows({ date, kind: line, cost: num, note: text, by: line, bookingId: line, photo: or(nil, obj({ thumb: str(16000), room: line, msg: line })), signed }), shared, updatedAt: stamp,
    // Check-out (B3a, idea 1: js/org/checkout.js): the label's code, who has it now, and each check-out and check-in signed.
    label: str(40), out: or(nil, obj({ id, to: id, at: stamp, due: date, bk: line, by: line })), outLog: rows({ a: v => v === 'out' || v === 'in', to: line, due: date, bk: line, at: stamp, by: line, d: line, hn: num, sig: line }, { max: 200, ided: true }),
    // (B3, idea 15: its condition, who set it and why, and its service reminders; js/org/upkeep.js)
    condition: line, conditionNote: text, conditionAt: stamp, conditionBy: line, conditionSigned: signed, serviceDue: date, serviceDays: num, serviceUses: num }, ['id']),
  kit: kind({ id, name: line, description: text, gear: ids(), gearQty: map(num), notes: text, shared, updatedAt: stamp }, ['id']),
  venue: kind({ id, name: line, type: line, address: text, geo: or(nil, obj({ lat: num, lon: num })), contact: line, phone: line, email: line, perms: map(scalar, 200), rules: text, permit: line, permitNotes: text,
    access: text, parking: text, power: text, hospital: text, mapLink: line, checked: date, notes: text, shared, updatedAt: stamp }, ['id']),
  policy: kind({ id, type: line, provider: line, policy: line, cover: num, premium: num, renewal: date, phone: line, claims: line, link: line, notes: text, updatedAt: stamp }, ['id']),
  log: kind({ id, title: line, created: line, rate: scalar, mode: line, camera: line, bookingId: or(nil, str(128)), notes: rows(note, { max: LIST, ided: true }), sync: or(nil, obj({ frames: num, ms: num, how: line, at: line })),
    take: num, autoTakes: flag, script: or(nil, isObj), scriptAt: stamp, dead: map(stamp, LIST), practice: flag, updatedAt: stamp }, ['id']),
  role: kind({ id, name: v => line(v) && v.trim() !== '', updatedAt: stamp }, ['id', 'name']),
  // (send: the team's sending defaults, { share, sheet }: each part it names is on or off, proto.js SEND. A part this build
  // does not know is let through, as a field is, so a newer Vdex's part is never a reason to refuse the team's settings.)
  team: kind({ ...profile, notes: text, smaller: v => SMALLER_LEVELS.includes(v), depts, send: obj({ share: obj(sendParts('share')), sheet: obj(sendParts('sheet')) }) }),
  dir: kind({ name: str(LIMITS.nameChars), email: str(254), depts: ids(DEPTS.max), updatedAt: stamp }),
  dev: kind({ label: str(LIMITS.labelChars), kind: v => DEVICE_KINDS.includes(v), reads: num, updatedAt: stamp }),
  arch: kind({ id, title: line, client: line, date, endDate: date, where: line, at: stamp, size: num, updatedAt: stamp }),
  billing: kind({ updatedAt: stamp }),
  pricelist: kind({ list: or(nil, rows({ desc: text, cat: line, unit: line, price: num }, { max: LIST })), region: line, checked: line, updatedAt: stamp }),
  // The money parts hold the fields of MONEY_SPLIT and nothing else: what is not money has no place under the Money key.
  bmoney: kind({ quote: doc, invoice: doc, quoteGoneAt: stamp, invoiceGoneAt: stamp, budget: or(nil, obj({ lines: rows({ desc: text, cat: line, unit: line, qty: num, rate: num, actual: num, supplier: line, note: text }), updatedAt: stamp })),
    rows: only(Object.fromEntries(Object.entries(MONEY_SPLIT.booking.rows).map(([list, fields]) => [list, moneyRows(fields)]))), updatedAt: stamp }, [], true),
  cmoney: kind({ rate: num, rateUnit: str(20), updatedAt: stamp }, [], true),
  gmoney: kind({ value: num, price: num, rows: only({ log: moneyRows(['cost']) }), updatedAt: stamp }, [], true), // (B3, idea 15; value and price: VALUE_READS)
};
// Rules a table cannot say.
const MORE = {
  booking: b => (b.endDate && dayOf(b.endDate) - dayOf(b.date) > 5 * 366 * 864e5 ? 'endDate' : null), // not more than 5 years after the start
};

// The insurance and asset report's fields (B3, idea 22: js/org/asset-report.js): what one item was bought for, and the
// policy that covers an item or a kit (an insurance record's id). Kept apart from the tables above for a clean merge.
Object.assign(KIND.gear.fields, { price: num, policy: or(nil, str(128)) });
Object.assign(KIND.kit.fields, { policy: or(nil, str(128)) });

// Multi-shoot projects (B4a, idea 5: js/org/projects.js): a project of its own kind, and the project a booking is in. Its
// status is one set (status, statusAt, statusBy) that merge3() takes whole; its links are rows with ids. Kept apart for a clean merge.
const colour = v => v === '' || v === null || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
KIND.project = kind({ id, name: v => str(PROJECT.name)(v) && v.trim() !== '', client: line, status: line, statusAt: stamp, statusBy: line, notes: text, colour,
  links: rows({ label: line, url: str(2000) }, { max: 200, ided: true }), by: line, at: stamp, updatedAt: stamp }, ['id', 'name']);
Object.assign(KIND.booking.fields, { projectId: or(nil, str(128)) });
// The team's templates (B4a, idea 13: js/org/templates.js): what they keep of a booking is checked as a booking's
// fields are; their money part holds the booking money part's quote and budget, and hired people's rates, and nothing else.
const asBooking = keys => Object.fromEntries(keys.map(k => [k, KIND.booking.fields[k]]));
KIND.ttpl = kind({ id, name: v => str(80)(v) && v.trim() !== '', what: v => TEMPLATE_KINDS.includes(v), by: line, at: stamp, from: line, people: flag, days: num, updatedAt: stamp,
  ...asBooking(['title', 'client', 'type', 'status', 'start', 'end', 'breakMinutes', 'breakNote', 'notes', 'address', 'venueId', 'crew', 'kits', 'gear', 'gearQty', 'stakeholders', 'shots', 'hires', 'callSheet']),
  deliverables: rows({ name: line, duration: line }) }, ['id', 'name', 'what']);
KIND.tmoney = kind({ quote: KIND.bmoney.fields.quote, budget: KIND.bmoney.fields.budget, rows: only({ hires: moneyRows(MONEY_SPLIT.ttpl.rows.hires) }), updatedAt: stamp }, [], true);
// Availability and approvals (B4b, ideas 2 and 3: js/org/avail.js, js/org/approvals.js). A person's days: each a span of
// dates, part of a day or all of it, busy or free, and the time off it asks for (`ask`: an approval's id); what only admins
// and the person read (each day's kind and note) is a box for each device that may read it (`box`, by device id). An
// approval: what it is about, who asked, and its steps, each signed by its writer's device. Kept apart for a clean merge.
const box = map(str(64 * 1024), AVAIL.boxes);
KIND.avail = kind({ id, days: rows({ from: day, to: day, part: v => AVAIL.parts.includes(v), busy: flag, ask: or(nil, str(128)) }, { max: AVAIL.entries, ided: true }), box, by: line, updatedAt: stamp }, ['id']);
const step = { op: v => APPROVE.ops.includes(v), mid: str(128), did: str(128), at: stamp, note: str(APPROVE.note), hn: num, sig: str(128) };
KIND.appr = kind({ id, what: v => APPROVE.what.includes(v) || TB.approve.includes(v), ref: str(128), mid: str(128), dept: or(nil, str(128)), want: line, from: line, about: line,
  steps: rows(step, { max: APPROVE.steps, ided: true }), updatedAt: stamp }, ['id', 'what', 'ref', 'mid']);
Object.assign(KIND.team.fields, { approve: obj({ who: v => APPROVE.who.includes(v), what: v => Array.isArray(v) && v.length <= APPROVE.what.length && v.every(w => typeof w === 'string' && w.length <= 40) }) });
Object.assign(KIND.billing.fields, { approveOver: num });
Object.assign(KIND.booking.fields, { approval: or(nil, str(128)) });

// Rate cards (B4c, idea 7: js/org/rates.js), under the Money key. A card: its name, currency and tax, whether it is the
// team's default (the newest `defAt` wins where two were marked offline), the clients it is for, and its rows, each
// pricing a crew role (by name), an equipment item (by id) or a category (by name) by the day, half day, hour, overtime
// hour and kit fee. Kept apart for a clean merge.
const rateRow = { what: v => RATES.what.includes(v), ref: str(128), label: line, ...Object.fromEntries(RATES.units.map(u => [u, num])) };
KIND.rcard = kind({ id, name: v => str(RATES.name)(v) && v.trim() !== '', currency: str(20), tax: num, taxLabel: str(40), isDefault: flag, defAt: stamp,
  clients: v => Array.isArray(v) && v.length <= RATES.clients && v.every(c => typeof c === 'string' && c.length <= 200),
  rows: rows(rateRow, { max: RATES.rows, ided: true }), notes: text, by: str(128), updatedAt: stamp }, ['id', 'name']);

// Team Budget (§15.17: js/org/tbudget.js). The people costs an admin types in, under the Money key: a salary, retainer,
// payroll extra or running cost, its amount and how often, the dates it runs between, its currency, and the person
// (a crew card), tax region and department it is for. The team's finance settings in the billing settings (`tfin`): its
// region, the buffer, the federal rate counted with a state's, the admins' own rates for a region and the exchange rates
// typed in. A shoot's budget: its region, contingency (percent), department and currency. Kept apart for a clean merge.
const rateNum = v => v === '' || v === null || (typeof v === 'number' && v >= 0 && v <= 1e9) || (typeof v === 'string' && /^\d{1,9}([.,]\d{1,9})?$/.test(v));   // (an exchange rate: a number, or one as typed)
KIND.tpay = kind({ id, type: v => TBUDGET.pay.includes(v), name: v => str(TBUDGET.name)(v) && v.trim() !== '', crewId: or(nil, str(128)), cat: line, amount: num, every: v => TBUDGET.every.includes(v),
  from: date, to: date, currency: str(20), region: str(20), dept: or(nil, str(128)), projectId: or(nil, str(128)), note: text, by: str(128), updatedAt: stamp }, ['id', 'type', 'name']);
const ovRate = or(nil, obj({ rate: num, effective: date, note: str(500) }));
Object.assign(KIND.billing.fields, { tfin: obj({ region: str(20), buffer: num, fed: flag, over: map(obj({ income: ovRate, sales: ovRate }), TBUDGET.overrides), fx: map(rateNum, TBUDGET.currencies), updatedAt: stamp }) });
const bud = KIND.bmoney.fields.budget;
KIND.bmoney.fields.budget = or(nil, v => bud(v) && obj({ contingency: num, region: str(20), dept: or(nil, str(128)), currency: str(20) })(v));
KIND.tmoney.fields.budget = KIND.bmoney.fields.budget;
// Team Budget (track tb2: js/org/claims.js, js/org/wishes.js). An expense claim: whose it is (`mid`) and when it was made,
// for everyone with the team's key; what, how much and its receipts are one sealed text (`ct`, under a key of its own),
// and that key in a box for each device that may read it (`box`, by device id: the claimant's and the Money holders').
// Its receipts are sealed as their bytes (claims.js pack), so `ct` is the base64 of at most `photos` x `photoBytes` and
// the claim's words: with its boxes it stays inside LIMITS.recordSealed.
// An item on the gear wish list: its name, why, how much it matters, when it is wanted, who asked and its approval; its
// money (price, what is set aside, a day's hire) in its money part. More approvals: team:main approve.more. Kept apart
// for a clean merge.
KIND.claim = kind({ id, mid: str(128), at: stamp, ct: str(Math.ceil(TB.photos * TB.photoBytes * 4 / 3) + 64 * 1024), box: map(str(1024), TB.boxes), by: line, updatedAt: stamp }, ['id', 'mid', 'ct']);
KIND.gwish = kind({ id, name: v => str(200)(v) && v.trim() !== '', why: str(TB.note), cat: line, prio: v => v === null || v === '' || ['high', 'medium', 'low'].includes(v), by: line, mid: str(128), dept: or(nil, str(128)), want: date, appr: or(nil, str(128)), state: v => v === null || v === '' || ['wish', 'bought', 'dropped'].includes(v), gear: or(nil, str(128)), boughtAt: date, at: stamp, updatedAt: stamp }, ['id', 'name']);
KIND.gwmoney = kind({ price: num, saved: num, hire: num, updatedAt: stamp }, [], true);
Object.assign(KIND.team.fields, { approve: obj({ who: v => APPROVE.who.includes(v), what: v => Array.isArray(v) && v.length <= APPROVE.what.length && v.every(w => typeof w === 'string' && w.length <= 40), more: v => Array.isArray(v) && v.length <= TB.approve.length && v.every(w => TB.approve.includes(w)), moreAt: map(stamp, TB.approve.length) }) });
Object.assign(KIND.billing.fields, { deptBudgets: map(obj({ amount: num, per: v => ['month', 'quarter', 'year'].includes(v), from: date, appr: or(nil, str(128)), by: line, at: stamp }), 50), replaceYears: num });

// A booking's shoot days (B5b, idea 12: js/org/unit.js): each with its stable id, its date, whether it was deleted, and who
// is on it (crew card ids) where it names them. Kept apart for a clean merge.
Object.assign(KIND.booking.fields, { unitDays: rows({ id: v => typeof v === 'string' && DAY_ID.test(v), date, gone: flag, crew: ids(UNIT.crew) }, { max: UNIT.rooms, ided: true }) });

// check(kind, body) → { ok: true, body } with the body copied and cleaned of inert keys, or { ok: false, why } with
// the field that did not pass (for the Problems list; never shown as a reason to trust anything).
export function check(kind, body) {
  try {
    if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(KINDS, kind) || !Object.prototype.hasOwnProperty.call(KIND, kind)) return { ok: false, why: 'kind' };
    if (!isObj(body)) return { ok: false, why: kind };
    const copy = clean(body, kind, 0), k = KIND[kind];
    for (const f of k.need) if (copy[f] === undefined) return { ok: false, why: kind + '.' + f };
    for (const f of Object.keys(copy)) {
      const type = Object.prototype.hasOwnProperty.call(k.fields, f) ? k.fields[f] : null;
      if (type ? !type(copy[f]) : k.only) return { ok: false, why: kind + '.' + f };
    }
    const more = MORE[kind] && MORE[kind](copy);
    return more ? { ok: false, why: kind + '.' + more } : { ok: true, body: copy };
  } catch (e) {
    return { ok: false, why: e instanceof Bad && e.message ? e.message : String(kind) };
  }
}
// B5d (§15.21): team:main's device lock rule, and each device's sealed word on its own lock in its dev: record.
import { LOCK, lockOf } from './proto.js';
Object.assign(KIND.team.fields, { lock: v => lockOf(v) !== null });
Object.assign(KIND.dev.fields, { lock: or(nil, obj({ box: map(str(1024), LOCK.boxes) }, ['box'])) });
// §15.23: a person's favourites in their device's record, a sealed box for each of their own devices (js/org/favs-sync.js).
Object.assign(KIND.dev.fields, { favs: or(nil, obj({ box: map(str(16 * 1024), 40) }, ['box'])) });

// Contacts (1.8.0; contacts design §6.3): what makes a person a client (cli:<crew id>, the clients scope): their kind,
// job title, companies, billing address and tax number, and for a client alone everything of theirs a crew card holds but
// their rate; a crew team (cteam:, the Crew page's key); a client company with its billing details (comp:, the clients
// scope; proto.js BILLING_FIELDS). Kept apart for a clean merge.
KIND.cli = kind({ ...KIND.crew.fields }, ['id']);
KIND.cteam = kind({ id, name: line, notes: text, updatedAt: stamp }, ['id']);
KIND.comp = kind({ id, name: line, phone: line, email: line, website: line, billingAddress: text, taxNumber: line, notes: text, updatedAt: stamp }, ['id']);

// Frame.io links on a booking (B6: js/org/frameio.js, which says what such an address is): each with its id, as
// projects' links are, so two devices' links merge row by row. Kept apart for a clean merge.
import { FRAMEIO, ok as frameioOk } from './frameio.js';
const frameioRows = rows({ label: or(nil, str(FRAMEIO.label)), url: frameioOk }, { max: FRAMEIO.max, ided: true });
Object.assign(KIND.booking.fields, { frameio: or(nil, v => frameioRows(v) && v.every(r => r.url !== undefined)) });
