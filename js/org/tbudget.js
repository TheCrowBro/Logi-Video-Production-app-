// Vdex for Organisations: Team Budget's sums (docs/organisations-design.md §15.17). Everything here reads a copy of the
// team's database (as this device holds it, with the Money key) and works out figures; nothing is changed, stored or
// sent, and nothing goes online: a region's rates come from the table built into the app (js/org/tax-regions.js).
// Loaded with import() by the Team Budget section (js/org/tbudget-ui.js) and a team booking's page; never at start-up.
//
// Money in: what clients paid (js/budget-calc.js receipts: before the VAT or sales tax charged to them). Money out: each
// shoot's actual costs (its budget lines), the crew booked on it at their day rates times the days booked (the person's
// own rate, else the team's rate card for their role), the salaries, retainers and payroll extras an admin typed in,
// and the running costs (typed in, and the team's own Vdex plan, seats and storage). A person on a salary or retainer is
// not costed by the day as well. The tax to set aside is the region's income planning rate with the team's buffer on a
// line of its own: a planning estimate, not tax advice. What a client is charged is the region's real VAT, GST or sales
// tax rate, never with the buffer.
//
// Several currencies are kept apart: an amount in a currency other than the team's (its documents' currency) counts in
// a total only through an exchange rate an admin typed in (`tfin.fx`); otherwise it is listed apart, never guessed.
import * as TR from './tax-regions.js';
import { TBUDGET, BILLING, ADDON, ENTERPRISE } from './proto.js';
import { personRate as cardRate } from './rates.js';
import { calc } from '../money-doc.js';
import { receipts, owed, clientOf, monthSpan, today, NOT_ADVICE } from '../budget-calc.js';

export { NOT_ADVICE };
const num = v => { const n = Number(typeof v === 'string' ? v.replace(',', '.') : v); return Number.isFinite(n) ? n : 0; };
const r2 = n => Math.round(n * 100) / 100;
const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayN = iso => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 864e5;
const inSpan = (iso, s) => isDay(iso) && (!s || (iso >= s.from && iso <= s.to));
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

/* ------------------------------------------------ settings and money ------------------------------------------------ */
// A currency as a code: '£' and 'GBP' are the same. '' is the team's own.
const SYM = { '$': 'USD', 'US$': 'USD', '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', 'A$': 'AUD', 'C$': 'CAD', 'NZ$': 'NZD', 'kr': 'SEK', 'zł': 'PLN', 'Kč': 'CZK', 'Ft': 'HUF', 'lei': 'RON' };
export const curCode = c => { const s = String(c == null ? '' : c).trim(); return SYM[s] || s.toUpperCase(); };
// The team's finance settings (billing:main `tfin`, written by admins), with their defaults.
export function settingsOf(db) {
  const t = isObj(db && db.billing && db.billing.tfin) ? db.billing.tfin : {};
  const b = Number(t.buffer), buffer = t.buffer !== '' && t.buffer != null && Number.isFinite(b) && b >= 0 && b <= TBUDGET.bufferMax ? b : TBUDGET.buffer;
  const fx = {}; for (const [k, v] of Object.entries(isObj(t.fx) ? t.fx : {})) if (num(v) > 0) fx[curCode(k)] = num(v);
  return { region: typeof t.region === 'string' && TR.region(t.region) ? TR.region(t.region).code : '', buffer, fed: t.fed !== false, over: isObj(t.over) ? t.over : {}, fx, base: curCode((db && db.profile && db.profile.currency) || '$') || 'USD' };
}
// A running total in the team's currency, with what could not be converted kept apart by currency.
export const bag = () => ({ v: 0, apart: {} });
export function add(b, f, amount, cur) {
  const n = num(amount); if (!n) return b;
  const c = curCode(cur) || f.base;
  if (c === f.base) b.v = r2(b.v + n); else if (f.fx[c]) b.v = r2(b.v + n * f.fx[c]); else b.apart[c] = r2((b.apart[c] || 0) + n);
  return b;
}
const addBag = (to, from) => { to.v = r2(to.v + from.v); for (const [c, n] of Object.entries(from.apart)) to.apart[c] = r2((to.apart[c] || 0) + n); return to; };
// What one amount is worth in the team's currency, or null with no exchange rate for it.
export const inBase = (f, amount, cur) => { const c = curCode(cur) || f.base; return c === f.base ? num(amount) : f.fx[c] ? r2(num(amount) * f.fx[c]) : null; };

/* ------------------------------------------------ tax ------------------------------------------------ */
// A region's rate for the team: 'income' (the planning rate to set aside, with the team's buffer on its own line and the
// federal rate added for a state or province unless the admin turned that off) or 'sales' (what a client is charged: the
// real rate, never with the buffer). `team` is the team (or its database); `region` a code from the table (the team's
// own region when blank). → null for no region. `parent` (a state's or province's federal rate): its full `rate`, the
// `share` of it counted (Quebec's 0.835 after the abatement) and the `part` that is counted (rate × share).
// `stale`: the figure is more than 12 months past the date it is right for.
export function taxFor(team, region, kind = 'income', opts = {}) {
  const db = team && team.db && !team.bookings ? team.db : team, f = settingsOf(db), code = String(region || f.region || '').trim();
  const r = code && TR.region(code); if (!r || (kind !== 'income' && kind !== 'sales')) return null;
  const now = opts.now || today(), old = e => !!e && TR.older(e, now, TBUDGET.staleMonths);
  if (kind === 'sales') {
    const i = TR.info(r.code, 'sales', { overrides: f.over });
    return { code: r.code, name: r.name, kind, label: salesLabel(i.salesKind), rate: i.rate, buffer: 0, total: i.rate, effective: i.effective, source: i.source, sourceKind: i.sourceKind, overridden: i.overridden, means: i.means, stale: old(i.effective) };
  }
  const i = TR.info(r.code, 'income', { overrides: f.over, withParent: f.fed }), wb = TR.withBuffer(i.rate, f.buffer);
  return { code: r.code, name: r.name, kind, rate: wb.rate, buffer: wb.buffer, total: wb.total, basis: i.basis, means: i.means, effective: i.effective, source: i.source, sourceKind: i.sourceKind, overridden: i.overridden,
    parent: i.parent ? { code: i.parent.code, name: (TR.region(i.parent.code) || {}).name || i.parent.code, rate: i.parent.rate, share: i.parent.share, part: Math.round(i.parent.rate * i.parent.share * 10000) / 10000, effective: i.parent.effective } : null, stale: old(i.effective) || !!(i.parent && old(i.parent.effective)) };
}
const salesLabel = k => (k === 'none' ? 'No sales tax' : !k || k === 'sales' ? 'Sales tax' : String(k).replace(/\+/g, ' + '));
// What tax to suggest on a quote or invoice for a booking: its shoot's region, else the team's: the real rate, never the
// buffer. → { values: { taxRate, taxLabel }, region } or null with no region.
export function docTax(db, b) {
  const t = taxFor(db, (b && isObj(b.budget) && b.budget.region) || '', 'sales'); if (!t) return null;
  return { values: { taxRate: t.rate, ...(t.rate > 0 ? { taxLabel: t.label } : {}) }, region: t.name, stale: t.stale };
}

/* ------------------------------------------------ people and days ------------------------------------------------ */
const real = db => (db.bookings || []).filter(b => b && !b.practice && b.status !== 'Cancelled');
export const daysOf = b => (b && isDay(b.date) ? Math.max(1, (isDay(b.endDate) && b.endDate > b.date ? dayN(b.endDate) - dayN(b.date) : 0) + 1) : 1);
const hours = () => { try { const n = Number(localStorage.getItem('logi-stdday')); return n >= 1 && n <= 24 ? n : 10; } catch { return 10; } };
const ownRate = c => (c && c.rate !== '' && c.rate != null && Number.isFinite(Number(c.rate)) ? { amount: Number(c.rate), hourly: c.rateUnit === 'hour' } : null);
const pays = db => (Array.isArray(db.teamPay) ? db.teamPay.filter(p => isObj(p) && p.id && TBUDGET.pay.includes(p.type)) : []);
// Is this crew card paid by a salary or retainer running on that day? (Then their days are not costed again.)
const salaried = (db, crewId, iso) => !!crewId && pays(db).some(p => (p.type === 'salary' || p.type === 'retainer') && p.crewId === crewId && (!isDay(p.from) || p.from <= iso) && (!isDay(p.to) || p.to >= iso));
// The people booked on a shoot: its crew cards and the people hired onto it with a rate. Each { key ('crew:<id>' or
// 'person:<hire id>', as a budget line's `src` names them), crewId, name, role, days, rate, hourly, cost, salaried }.
export function crewOn(db, b) {
  const out = [], days = daysOf(b);
  const push = (key, crewId, who, rate, n) => {
    const r = rate || cardRate(db, b.client, who.role, b) || null, sal = salaried(db, crewId, b.date);
    const cost = !r || sal ? 0 : r2(r.amount * n * (r.hourly ? hours() : 1));
    out.push({ key, crewId, name: who.name || 'Someone', role: who.role || '', days: n, rate: r ? r.amount : null, hourly: !!(r && r.hourly), cost, salaried: sal, priced: !!r });
  };
  for (const id of Array.isArray(b.crew) ? b.crew : []) { const c = (db.crew || []).find(x => x && x.id === id); if (c) push('crew:' + id, id, c, ownRate(c), days); }
  for (const hr of Array.isArray(b.hires) ? b.hires : []) if (hr && hr.id && (ownRate(hr) || hr.role)) push('person:' + hr.id, '', hr, ownRate(hr), num(hr.days) || days);
  return out;
}

/* ------------------------------------------------ one shoot ------------------------------------------------ */
const hasActual = l => l && l.actual !== '' && l.actual != null && Number.isFinite(Number(l.actual));
const docTotal = (doc, kind) => (doc && typeof doc === 'object' && doc.status !== 'Void' ? calc({ ...doc, kind }).subtotal : null);
// A shoot's budget against its actuals: { lines, crew (booked, with no budget line of their own), planned, contingency,
// budgeted, actual, forecast, quoted, invoiced, income, margin, tax, buffer, after, pct, over, used, region, sales,
// currency }. Amounts are in the shoot's currency (its budget's, else the team's). The margin is the income (the invoice
// before tax, else the quote) less the forecast cost (actuals where known, the plan for the rest); the tax and the buffer
// are set aside from a margin above nothing, at the shoot's region's rate (else the team's).
export function shootBudget(db, b, opts = {}) {
  const f = settingsOf(db), bud = isObj(b && b.budget) ? b.budget : {}, cur = curCode(bud.currency) || f.base;
  const lines = (Array.isArray(bud.lines) ? bud.lines : []).filter(isObj).map(l => { const planned = r2(num(l.qty) * num(l.rate)), actual = hasActual(l) ? r2(num(l.actual)) : null; return { id: l.id, src: l.src || '', cat: l.cat || 'Other', desc: l.desc || '', supplier: l.supplier || '', planned, actual, over: actual != null && actual > planned + 0.005 }; });
  const booked = crewOn(db, b), keys = new Set(booked.map(p => p.key)), srcs = new Set(lines.map(l => l.src).filter(Boolean)), crew = booked.filter(p => !srcs.has(p.key)), crewCost = r2(crew.reduce((s, p) => s + p.cost, 0));
  const otherActual = r2(lines.filter(l => !keys.has(l.src)).reduce((s, l) => s + (l.actual ?? 0), 0));   // (actuals other than the booked people's: theirs are the crew's cost, teamCost)
  const planned = r2(lines.reduce((s, l) => s + l.planned, 0) + crewCost), contPct = Math.max(0, num(bud.contingency)), contingency = r2(planned * contPct / 100), budgeted = r2(planned + contingency);
  const actual = r2(lines.reduce((s, l) => s + (l.actual ?? 0), 0)), forecast = r2(lines.reduce((s, l) => s + (l.actual ?? l.planned), 0) + crewCost);
  const quoted = docTotal(b.quote, 'quote'), invoiced = docTotal(b.invoice, 'invoice'), income = r2(invoiced ?? quoted ?? 0);
  // (the quote and invoice are in the team's currency: a shoot budgeted in another one is compared through its exchange rate)
  const incomeHere = cur === f.base ? income : f.fx[cur] ? r2(income / f.fx[cur]) : null;
  const tx = taxFor(db, bud.region || '', 'income', opts), margin = incomeHere == null ? null : r2(incomeHere - forecast), base = Math.max(0, margin || 0);
  const tax = tx ? r2(base * tx.rate / 100) : 0, buffer = tx ? r2(base * tx.buffer / 100) : 0, after = margin == null ? null : r2(margin - tax - buffer);
  return { booking: b, currency: cur, lines, crew, crewCost, otherActual, planned, contPct, contingency, budgeted, actual, forecast, toPay: r2(forecast - actual), quoted, invoiced, income, incomeHere, margin, tax, buffer, after,
    pct: margin != null && incomeHere > 0 ? Math.round(after / incomeHere * 100) : null, over: budgeted > 0 && forecast > budgeted + 0.005, used: budgeted > 0 ? Math.round(forecast / budgeted * 100) : null,
    region: tx, sales: taxFor(db, bud.region || '', 'sales', opts), dept: bud.dept || '' };
}

/* ------------------------------------------------ pay and running costs ------------------------------------------------ */
const PER_YEAR = { week: 52, month: 12, year: 1 };
// What a pay record comes to within a span (pro rata by the day; a one-off on its date). Without a start date it runs
// from the start of the span; without an end, to the span's end. For all time (no span) it runs from its own start date
// to today, or, with none, from `start` (the team's first booking or payment received: allTime) or else this January.
export function payIn(p, span, now = today(), start = '') {
  const amount = num(p.amount); if (!amount) return 0;
  if (p.every === 'once') return isDay(p.from) && inSpan(p.from, span) ? r2(amount) : 0;
  const s = span || { from: isDay(start) ? start : now.slice(0, 4) + '-01-01', to: now };
  const from = isDay(p.from) && (p.from > s.from || !span) ? p.from : s.from, to = isDay(p.to) && p.to < s.to ? p.to : s.to;
  if (to < from) return 0;
  return r2(amount * (PER_YEAR[p.every] || 12) / 365 * (dayN(to) - dayN(from) + 1));
}
// The team's own Vdex subscription as running costs (list prices in US dollars, before any tax), from the billing the
// server sends: the plan with its ten seats, each extra seat, each storage add-on, Enterprise (a month). Only while it is paid for.
export function planCosts(billing) {
  const b = isObj(billing) ? billing : null; if (!b || (b.state !== 'paid' && b.state !== 'late')) return [];
  const out = [{ id: 'plan', type: 'overhead', cat: 'Vdex for Organisations', name: `Vdex plan (admin and ${BILLING.baseSeats} seats)`, amount: BILLING.basePrice, every: 'year', currency: BILLING.currency, auto: true }];
  const seats = (Array.isArray(b.seatSubs) ? b.seatSubs : []).reduce((s, x) => s + Math.max(0, Math.floor(num(x && x.qty))), 0);
  if (seats) out.push({ id: 'seats', type: 'overhead', cat: 'Vdex for Organisations', name: `${seats} extra seat${seats === 1 ? '' : 's'}`, amount: seats * BILLING.seatPrice, every: 'year', currency: BILLING.currency, auto: true });
  for (const [k, gb] of Object.entries(ADDON.sizes)) {
    const n = (Array.isArray(b.storageSubs) ? b.storageSubs : []).filter(x => x && x.kind === k).reduce((s, x) => s + Math.max(1, Math.floor(num(x.qty)) || 1), 0);
    if (n) out.push({ id: 'store:' + k, type: 'overhead', cat: 'Vdex for Organisations', name: `${n > 1 ? n + ' × ' : ''}${gb} GB extra storage`, amount: n * ADDON.prices[k], every: 'year', currency: BILLING.currency, auto: true });
  }
  if (b.ent === true) out.push({ id: 'ent', type: 'overhead', cat: 'Vdex for Organisations', name: 'Vdex Enterprise', amount: ENTERPRISE.price, every: ENTERPRISE.every, currency: BILLING.currency, auto: true }); // (B6)
  return out;
}
// Team overheads: the typed running costs and the plan's. → [{ ...record, yearly, monthly }]
export function overheads(db, billing) {
  return [...planCosts(billing), ...pays(db).filter(p => p.type === 'overhead')].map(p => { const y = p.every === 'once' ? 0 : num(p.amount) * (PER_YEAR[p.every] || 12); return { ...p, yearly: r2(y), monthly: r2(y / 12) }; });
}

// All time, for pay and running costs: the team's first booking or payment received (this January if there is none
// earlier), the `start` payIn takes. → the span one pay record runs over for all time (from its own start date, or that
// one, to today), for its months.
export function allTime(db, now = today()) {
  let start = now.slice(0, 4) + '-01-01';
  for (const d of [...real(db).map(b => b.date), ...receipts(db).map(r => r.date)]) if (isDay(d) && d < start) start = d;
  return { start, of: p => ({ from: isDay(p.from) && p.from < start ? p.from : start, to: now }) };
}

/* ------------------------------------------------ the cost of the team ------------------------------------------------ */
const monthsIn = span => { const out = []; if (!span) return out; let y = Number(span.from.slice(0, 4)), m = Number(span.from.slice(5, 7)); const ey = Number(span.to.slice(0, 4)), em = Number(span.to.slice(5, 7)); while ((y < ey || (y === ey && m <= em)) && out.length < 600) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } } return out; };
const clip = (m, span) => { const s = monthSpan(m + '-01'); return { from: s.from < span.from ? span.from : s.from, to: s.to > span.to ? span.to : s.to }; };
// The crew's cost on one shoot: a person with a line on its budget costs what the line says (the actual, else the
// plan); anyone else their day rate times the days booked; a person on a salary or retainer, nothing more.
function shootCrew(db, b) {
  const lines = (isObj(b.budget) && Array.isArray(b.budget.lines) ? b.budget.lines : []).filter(isObj);
  return crewOn(db, b).map(p => { const l = lines.find(x => x.src === p.key); return l && !p.salaried ? { ...p, cost: hasActual(l) ? r2(num(l.actual)) : r2(num(l.qty) * num(l.rate)), fromLine: true } : p; });
}
// The total cost of the team in a span ({ from, to }, or null for all time): the crew's days on the shoots in it, and the
// salaries, retainers and payroll extras; the running costs alongside (not in the total). By person, by shoot and by
// month. → { crew, pay, running, total, days, people, shoots, months } (each figure a bag: { v, apart }).
export function teamCost(db, span, opts = {}) {
  const f = settingsOf(db), now = opts.now || today(), people = new Map(), shoots = [], months = new Map();
  const crew = bag(), pay = bag(), running = bag(); let days = 0;
  const person = (key, name) => { if (!people.has(key)) people.set(key, { key, name, days: 0, dayCost: bag(), pay: bag(), total: bag() }); return people.get(key); };
  const month = m => { if (!months.has(m)) months.set(m, { month: m, crew: bag(), pay: bag(), running: bag() }); return months.get(m); };
  for (const b of real(db)) {
    if (!inSpan(b.date, span)) continue;
    const cur = (isObj(b.budget) && b.budget.currency) || f.base, cost = bag(); let n = 0;
    for (const p of shootCrew(db, b)) {
      const who = person(p.crewId ? 'crew:' + p.crewId : 'name:' + p.name.toLowerCase(), p.name); who.days += p.days; n += p.days;
      add(who.dayCost, f, p.cost, cur); add(who.total, f, p.cost, cur); add(cost, f, p.cost, cur);
    }
    days += n; addBag(crew, cost); addBag(month(b.date.slice(0, 7)).crew, cost);
    shoots.push({ booking: b, days: n, cost });
  }
  const all = allTime(db, now), st = span ? '' : all.start, sp = p => span || all.of(p);
  for (const p of pays(db)) {
    const amt = payIn(p, span, now, st); if (!amt) continue;
    if (p.type === 'overhead') add(running, f, amt, p.currency); else { add(pay, f, amt, p.currency); const who = person(p.crewId ? 'crew:' + p.crewId : 'name:' + String(p.name).toLowerCase(), p.name); add(who.pay, f, amt, p.currency); add(who.total, f, amt, p.currency); }
    for (const m of monthsIn(sp(p))) { const a = payIn(p, clip(m, sp(p)), now); if (a) add(p.type === 'overhead' ? month(m).running : month(m).pay, f, a, p.currency); }
  }
  for (const p of planCosts(opts.billing)) { add(running, f, payIn(p, span, now, st), p.currency); for (const m of monthsIn(sp(p))) add(month(m).running, f, payIn(p, clip(m, sp(p)), now), p.currency); }
  const total = addBag(addBag(bag(), crew), pay);
  return { crew, pay, running, total, days, people: [...people.values()].sort((a, b) => b.total.v - a.total.v), shoots: shoots.sort((a, b) => b.cost.v - a.cost.v), months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)) };
}

/* ------------------------------------------------ totals ------------------------------------------------ */
export const BY = ['month', 'project', 'client', 'dept', 'shoot'];
// The company's figures for a span: money in (received), the shoots' actual costs (other than the booked people's), the crew's days, pay and running costs,
// the profit, the tax to set aside at the team's region's rate with the buffer on its own line, and what is owed. With
// `by` ('month', 'project', 'client', 'dept', 'shoot'), the same broken down: each group { key, name, income, costs,
// profit, budgeted, forecast, quoted, margin } (pay and running costs go to the project or department they name, else
// to "The whole team").
export function totals(db, span, by = '', opts = {}) {
  const f = settingsOf(db), now = opts.now || today(), tc = teamCost(db, span, opts);
  const got = receipts(db).filter(r => inSpan(r.date, span)), income = bag(); for (const r of got) add(income, f, r.net, f.base);
  const jobs = bag(); for (const b of real(db)) if (inSpan(b.date, span)) { const s = shootBudget(db, b, opts); add(jobs, f, s.otherActual, s.currency); }
  const costs = addBag(addBag(addBag(addBag(bag(), jobs), tc.crew), tc.pay), tc.running), profit = r2(income.v - costs.v);
  const tx = taxFor(db, f.region, 'income', opts), base = Math.max(0, profit), tax = tx ? r2(base * tx.rate / 100) : 0, buffer = tx ? r2(base * tx.buffer / 100) : 0;
  const out = { span, income, clientTax: r2(got.reduce((s, r) => s + r.tax, 0)), jobs, crew: tc.crew, pay: tc.pay, running: tc.running, costs, profit, region: tx, tax, buffer, after: r2(profit - tax - buffer), owed: owed(db, now), apart: apartOf([income, costs]) };
  if (by) out.groups = groups(db, span, by, f, opts, got);
  return out;
}
const apartOf = bags => { const o = {}; for (const b of bags) for (const [c, n] of Object.entries(b.apart)) o[c] = r2((o[c] || 0) + n); return o; };
function groups(db, span, by, f, opts, got) {
  const now = opts.now || today(), map = new Map(), depts = Array.isArray(opts.depts) ? opts.depts : [];
  const name = (key) => { if (!key) return by === 'project' ? 'Not in a project' : by === 'dept' ? 'No department' : 'The whole team'; if (by === 'project') return ((db.projects || []).find(p => p && p.id === key) || {}).name || 'A project'; if (by === 'dept') return (depts.find(d => d && d.id === key) || {}).name || 'A department'; return key; };
  const g = key => { if (!map.has(key)) map.set(key, { key, name: name(key), income: 0, costs: 0, budgeted: 0, forecast: 0, quoted: 0, shoots: 0, apart: {} }); return map.get(key); };
  const keyOf = b => (by === 'project' ? b.projectId || '' : by === 'client' ? clientOf(b) : by === 'dept' ? (isObj(b.budget) && b.budget.dept) || '' : by === 'shoot' ? b.id : b.date.slice(0, 7));
  const conv = (x, n, cur) => { const v = inBase(f, n, cur); if (v == null) { const c = curCode(cur); x.apart[c] = r2((x.apart[c] || 0) + num(n)); return 0; } return v; };
  const byId = new Map((db.bookings || []).map(b => [b && b.id, b]));
  for (const r of got) { const b = byId.get(r.bookingId); if (!b) continue; const x = g(by === 'month' ? r.date.slice(0, 7) : keyOf(b)); x.income = r2(x.income + r.net); }
  for (const b of real(db)) {
    if (!inSpan(b.date, span)) continue;
    const s = shootBudget(db, b, opts), x = g(keyOf(b)), crew = shootCrew(db, b).reduce((t, p) => t + p.cost, 0);
    x.costs = r2(x.costs + conv(x, s.otherActual + crew, s.currency)); x.budgeted = r2(x.budgeted + conv(x, s.budgeted, s.currency)); x.forecast = r2(x.forecast + conv(x, s.forecast, s.currency)); x.quoted = r2(x.quoted + (s.invoiced ?? s.quoted ?? 0)); x.shoots++;
    if (by === 'shoot') x.name = b.title || 'A shoot';
  }
  if (by !== 'shoot' && by !== 'client') {
    const all = allTime(db, now), st = span ? '' : all.start, sp = p => span || all.of(p);
    for (const p of [...pays(db), ...planCosts(opts.billing)]) {
      if (by === 'month') { for (const m of monthsIn(sp(p))) { const a = payIn(p, clip(m, sp(p)), now); if (a) { const x = g(m); x.costs = r2(x.costs + conv(x, a, p.currency)); } } continue; }
      const a = payIn(p, span, now, st); if (!a) continue;
      const x = g(by === 'project' ? p.projectId || '' : p.dept || ''); x.costs = r2(x.costs + conv(x, a, p.currency));
    }
  }
  return [...map.values()].map(x => ({ ...x, profit: r2(x.income - x.costs), margin: r2(x.quoted - x.forecast) })).sort((a, b) => (by === 'month' ? a.key.localeCompare(b.key) : b.income - a.income || b.costs - a.costs));
}

/* ------------------------------------------------ forecast and what-if ------------------------------------------------ */
const CONFIRMED = ['Confirmed', 'Prepped', 'Shot', 'In post', 'Delivered'];
export const isConfirmed = b => CONFIRMED.includes(b && b.status);
// The months ahead, from the confirmed bookings: what they will bring in (the invoice, else the quote, before tax), what
// they will cost (each shoot's forecast), the pay and running costs, and what is left. → { months: [...], income, costs,
// left, shoots } over `months` months from this one.
export function forecast(db, opts = {}) {
  const f = settingsOf(db), now = opts.now || today(), n = Math.min(24, Math.max(1, Math.floor(num(opts.months)) || 6)), from = now.slice(0, 7) + '-01';
  const end = monthSpan(ymd(new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + n - 1, 1))).to, span = { from: now, to: end };
  const rows = monthsIn({ from, to: end }).map(m => ({ month: m, income: 0, shoots: 0, pay: 0, running: 0, apart: {}, count: 0 }));
  const row = iso => rows.find(r => r.month === iso.slice(0, 7));
  for (const b of real(db)) {
    if (!isConfirmed(b) || !inSpan(b.date, span)) continue;
    const s = shootBudget(db, b, opts), r = row(b.date); if (!r) continue;
    const inc = b.invoice && b.invoice.status === 'Paid' ? 0 : s.income; r.income = r2(r.income + inc); r.count++;
    const c = inBase(f, s.forecast - s.actual, s.currency); if (c == null) r.apart[s.currency] = r2((r.apart[s.currency] || 0) + s.forecast - s.actual); else r.shoots = r2(r.shoots + c);
  }
  for (const r of rows) {
    const ms = clip(r.month, span);
    for (const p of [...pays(db), ...planCosts(opts.billing)]) { const a = payIn(p, ms, now), v = inBase(f, a, p.currency); if (!a) continue; if (v == null) { const c = curCode(p.currency); r.apart[c] = r2((r.apart[c] || 0) + a); } else if (p.type === 'overhead') r.running = r2(r.running + v); else r.pay = r2(r.pay + v); }
    r.costs = r2(r.shoots + r.pay + r.running); r.left = r2(r.income - r.costs);
  }
  const sum = k => r2(rows.reduce((s, r) => s + r[k], 0));
  return { months: rows, income: sum('income'), costs: sum('costs'), left: sum('left'), shoots: rows.reduce((s, r) => s + r.count, 0) };
}
// What if: the year's figures again with changes, beside the figures as they are. `w`: { rates (percent change in the
// crew's day rates), pay (percent change in pay), prices (percent change in what clients pay), shoots (extra shoots),
// shootIncome and shootCost (each extra shoot's), running (extra running costs a month), buffer (points), region }.
export function whatIf(db, span, w = {}, opts = {}) {
  const now = totals(db, span, '', opts), f = settingsOf(db), pc = k => 1 + num(w[k]) / 100, extra = Math.max(0, Math.floor(num(w.shoots)));
  const months = span ? Math.max(1, monthsIn(span).length) : 12;
  const income = r2(now.income.v * pc('prices') + extra * num(w.shootIncome)), costs = r2(now.jobs.v + now.crew.v * pc('rates') + now.pay.v * pc('pay') + now.running.v + num(w.running) * months + extra * num(w.shootCost));
  const profit = r2(income - costs), region = w.region || f.region, tx = taxFor({ ...db, billing: { ...(db.billing || {}), tfin: { ...((db.billing && db.billing.tfin) || {}), ...(w.buffer !== '' && w.buffer != null ? { buffer: num(w.buffer) } : {}) } } }, region, 'income', opts);
  const base = Math.max(0, profit), tax = tx ? r2(base * tx.rate / 100) : 0, buffer = tx ? r2(base * tx.buffer / 100) : 0;
  return { now, then: { income, costs, profit, region: tx, tax, buffer, after: r2(profit - tax - buffer) }, change: r2(profit - tax - buffer - now.after) };
}

/* ------------------------------------------------ the accountant's reports ------------------------------------------------ */
export const REPORTS = [['month', 'Profit and loss by month'], ['project', 'Profit and loss by project'], ['client', 'Profit and loss by client'], ['dept', 'Profit and loss by department'], ['tax', 'Tax reserve'], ['team', 'Cost of the team'], ['gear', 'Equipment value']];
// A report as a table: { title, head: [...], rows: [[...]], foot: [[...]], notes: [...] }; amounts as numbers (in the
// team's currency), text as text. Money only: the page that calls this holds the Money key.
export function report(db, kind, span, opts = {}) {
  const f = settingsOf(db), t = totals(db, span, ['month', 'project', 'client', 'dept'].includes(kind) ? kind : '', opts), title = (REPORTS.find(r => r[0] === kind) || [kind, kind])[1];
  const apartNote = o => Object.keys(o).length ? [`Not counted, with no exchange rate typed in: ${Object.entries(o).map(([c, n]) => `${n.toFixed(2)} ${c}`).join(', ')}.`] : [];
  if (t.groups) {
    const head = [kind === 'month' ? 'Month' : kind === 'project' ? 'Project' : kind === 'client' ? 'Client' : 'Department', 'Money in', 'Costs', 'Profit', 'Budgeted', 'Forecast cost', 'Quoted or invoiced', 'Margin'];
    const rows = t.groups.map(g => [g.name, g.income, g.costs, g.profit, g.budgeted, g.forecast, g.quoted, g.margin]);
    return { title, head, rows, foot: [['Total', t.income.v, t.costs.v, t.profit, '', '', '', '']], notes: [...(kind === 'client' ? ['Pay and running costs belong to no client: they are in the total, not in a client\'s row.'] : []), ...apartNote(t.apart), ...t.groups.flatMap(g => apartNote(g.apart))] };
  }
  if (kind === 'tax') {
    const tx = t.region, rows = [['Money in (before the tax charged to clients)', t.income.v], ['Costs', t.costs.v], ['Profit', t.profit]];
    if (tx) rows.push([`Set aside for tax: ${tx.name}, ${tx.rate}%${tx.parent ? ` (with ${tx.parent.name})` : ''}${tx.overridden ? ', the team\'s own rate' : ''}`, t.tax], [`Buffer: ${tx.buffer} percentage points`, t.buffer], ['Total to set aside', r2(t.tax + t.buffer)], ['After tax and buffer', t.after]);
    rows.push(['VAT, GST or sales tax charged to clients (not the team\'s)', t.clientTax]);
    return { title, head: ['', 'Amount'], rows, foot: [], notes: [tx ? `Rate dated ${tx.effective || 'by the team'}${tx.stale ? ' (more than 12 months old: check it)' : ''}.` : 'No region chosen: set the team\'s region in the finance settings.', NOT_ADVICE, ...apartNote(t.apart)] };
  }
  if (kind === 'team') {
    const c = teamCost(db, span, opts);
    const rows = c.people.map(p => [p.name, p.days, p.dayCost.v, p.pay.v, p.total.v]);
    return { title, head: ['Person', 'Days booked', 'Day costs', 'Pay', 'Total'], rows, foot: [['Total', c.days, c.crew.v, c.pay.v, c.total.v], ['Running costs, alongside', '', '', '', c.running.v]], notes: apartNote(apartOf([c.crew, c.pay, c.running])) };
  }
  if (kind === 'gear') {
    const rows = (db.gear || []).filter(g => g && g.name).map(g => { const q = Math.max(1, num(g.qty) || 1); return [g.name, g.category || '', q, num(g.price), num(g.value), r2(num(g.value) * q)]; });
    return { title, head: ['Item', 'Category', 'Quantity', 'Bought for (each)', 'Value now (each)', 'Value now'], rows, foot: [['Total', '', rows.reduce((s, r) => s + r[2], 0), '', '', r2(rows.reduce((s, r) => s + r[5], 0))]], notes: ['As typed on each item (Equipment, with Money).'] };
  }
  return null;
}
// The report as a spreadsheet: cell/text are js/backup.js csvCell and csvText (text is written so a spreadsheet never runs it).
export function reportCsv(rep, { cell, text }, f = { base: '' }) {
  const v = x => (typeof x === 'number' ? cell(x.toFixed(Number.isInteger(x) && Math.abs(x) < 1e6 && !String(x).includes('.') ? 0 : 2)) : text(String(x ?? '')));
  const lines = [text(rep.title) + (f.base ? ',' + text('Amounts in ' + f.base) : ''), rep.head.map(h => text(h)).join(','), ...rep.rows.map(r => r.map(v).join(',')), ...rep.foot.map(r => r.map(v).join(',')), '', ...rep.notes.map(n => text(n))];
  return '﻿' + lines.join('\r\n');
}
