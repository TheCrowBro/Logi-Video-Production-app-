// The Budget section's sums (js/pages/budget.js draws them). Everything here reads a copy of the database and works
// out figures; nothing is changed, stored or sent. Loaded with the section, never at start-up.
//
// Earnings are money RECEIVED: the payments recorded on invoices on their dates, a deposit on the invoice's date, and
// the rest of an invoice marked paid in full on the day it was marked (as the Money overview counts "paid in" a year).
// The VAT or sales tax charged to clients is in what they paid but is not yours: each receipt is counted before that
// tax (its share of the invoice's total), and the tax is shown apart. Spending is every job's actual costs (the
// booking's budget lines with an actual cost, on the booking's date) plus the business costs and mileage typed in the
// Budget section. The tax to set aside is the person's own rate (and an optional second one) applied to profit: a
// planning estimate, never worked out for them, and separate from the tax charged on quotes and invoices.
import { calc } from './money-doc.js';

export const CATS = ['Gear', 'Software & subscriptions', 'Travel & mileage', 'Insurance', 'Crew', 'Media & storage', 'Marketing', 'Fees', 'Other'];
export const EVERY = [['month', 'Every month', 1], ['quarter', 'Every 3 months', 3], ['year', 'Every year', 12]];
export const PRIORITY = ['High', 'Medium', 'Low'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const NOT_ADVICE = 'A planning estimate, not tax advice.';

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = n => Math.round(n * 100) / 100;
const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const pad = n => String(n).padStart(2, '0');
const ymdOf = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const today = () => ymdOf(Date.now());

// The settings, with their defaults. limits: { category: amount a month }; suppliers: { lower-case name: category }.
export const DEF = { taxRate: '', taxRate2: '', taxName2: '', yearStart: 1, mileRate: '', mileUnit: 'mile', limits: {}, suppliers: {}, warnLimits: true, warnRises: true };
export const settingsOf = d => { const f = { ...DEF, ...((d && d.finance) || {}) }; f.yearStart = Math.min(12, Math.max(1, Math.floor(num(f.yearStart)) || 1)); f.limits = f.limits && typeof f.limits === 'object' ? f.limits : {}; f.suppliers = f.suppliers && typeof f.suppliers === 'object' ? f.suppliers : {}; return f; };
export const taxPct = f => Math.max(0, num(f.taxRate)) + Math.max(0, num(f.taxRate2));
export const setAside = (profit, f) => r2(Math.max(0, profit) * taxPct(f) / 100);
// The rate in words: "25%", or with a second rate that has a name, each by its name ("Income tax 16% + National
// Insurance 9%").
export function taxWords(f) {
  const a = Math.max(0, num(f.taxRate)), b = Math.max(0, num(f.taxRate2)), name = String(f.taxName2 || '').trim();
  return b > 0 && name ? [a > 0 && `Income tax ${a}%`, `${name} ${b}%`].filter(Boolean).join(' + ') : `${taxPct(f)}%`;
}

/* ------------------------------------------------ periods ------------------------------------------------ */
// A tax year is named by the calendar year it starts in. With January as its start it is the calendar year ("2026");
// otherwise it runs across two ("2026–27": April 2026 to March 2027 for the UK, July for Australia).
export const taxYearOf = (iso, f) => { const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)); return m >= f.yearStart ? y : y - 1; };
export const yearSpan = (y, f) => ({ from: `${y}-${pad(f.yearStart)}-01`, to: f.yearStart === 1 ? `${y}-12-31` : ymdOf(new Date(y + 1, f.yearStart - 1, 0)) });
export const yearName = (y, f) => (f.yearStart === 1 ? String(y) : `${y}–${String(y + 1).slice(2)}`);
export const monthSpan = iso => ({ from: iso.slice(0, 7) + '-01', to: ymdOf(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)) });
const inSpan = (iso, s) => isDay(iso) && (!s || (iso >= s.from && iso <= s.to));
// The months of a tax year, as 'YYYY-MM'.
export const monthsOf = (y, f) => Array.from({ length: 12 }, (_, i) => { const d = new Date(y, f.yearStart - 1 + i, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; });
// n months on from a day, on the same day of the month (or `day`, when given), or the month's last day when it has
// fewer: 31 January + 1 is 28 February, and with day 31, 28 February + 1 is 31 March.
const addMonths = (iso, n, day = 0) => { const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + n, 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(Math.min(day || Number(iso.slice(8, 10)) || 1, last))}`; };
export { addMonths };

/* ------------------------------------------------ earnings ------------------------------------------------ */
const real = d => (d.bookings || []).filter(b => b && !b.practice); // the walkthrough's practice job is never counted
export const clientOf = b => String((b && b.client) || '').trim() || 'No client named';
// Every amount received: { date, amount, net, tax, bookingId, client, title }.
export function receipts(d) {
  const out = [];
  for (const b of real(d)) {
    const inv = b.invoice; if (!inv || typeof inv !== 'object' || inv.status === 'Void') continue;
    const t = calc({ ...inv, kind: 'invoice' }), share = t.total > 0 ? t.subtotal / t.total : 1;
    const add = (date, amount) => { if (!isDay(date) || !(amount > 0)) return; const net = r2(amount * share); out.push({ date, amount: r2(amount), net, tax: r2(amount - net), bookingId: b.id, client: clientOf(b), title: b.title || '' }); };
    for (const p of Array.isArray(inv.payments) ? inv.payments : []) if (p) add(p.date, num(p.amount));
    if (t.deposit > 0) add(inv.date, t.deposit);
    const rest = r2(t.total - t.deposit - t.received);
    if (inv.status === 'Paid' && rest > 0.005) add(inv.paidAt ? ymdOf(inv.paidAt) : inv.date, rest);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
// Invoiced and unpaid, overdue, and quoted and awaiting an answer, as the Money overview counts them.
export function owed(d, now = today()) {
  let unpaid = 0, overdue = 0, quoted = 0;
  for (const b of real(d)) {
    const inv = b.invoice;
    if (inv && inv.status === 'Sent') { const bal = calc({ ...inv, kind: 'invoice' }).balance; unpaid += bal; if (inv.due && inv.due < now && bal > 0) overdue += bal; }
    if (b.quote && b.quote.status === 'Sent') quoted += calc({ ...b.quote, kind: 'quote' }).total;
  }
  return { unpaid: r2(unpaid), overdue: r2(overdue), quoted: r2(quoted) };
}

/* ------------------------------------------------ spending ------------------------------------------------ */
const hasActual = l => l && l.actual !== '' && l.actual != null && Number.isFinite(Number(l.actual));
// Every cost: { date, amount, cat, what, who, kind: 'job' | 'cost' | 'mile', id, bookingId }.
export function spending(d) {
  const out = [];
  for (const b of real(d)) for (const l of (b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : [])) {
    if (hasActual(l) && isDay(b.date)) out.push({ date: b.date, amount: r2(num(l.actual)), cat: l.cat || 'Other', what: l.desc || '', who: l.supplier || '', kind: 'job', id: l.id, bookingId: b.id, title: b.title || '' });
  }
  for (const c of d.costs || []) if (isDay(c.date)) out.push({ date: c.date, amount: r2(costAmount(c)), cat: c.kind === 'mile' ? 'Travel & mileage' : CATS.includes(c.cat) ? c.cat : 'Other', what: c.note || (c.kind === 'mile' ? mileText(c) : ''), who: c.supplier || '', kind: c.kind === 'mile' ? 'mile' : 'cost', id: c.id });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export const costAmount = c => (c.kind === 'mile' ? num(c.distance) * num(c.rate) : num(c.amount));
export const mileText = c => [c.from && c.to ? `${c.from} → ${c.to}` : c.from || c.to, `${num(c.distance)} ${c.unit === 'km' ? 'km' : num(c.distance) === 1 ? 'mile' : 'miles'}`].filter(Boolean).join(', ');

/* ------------------------------------------------ the sums ------------------------------------------------ */
// The figures for a span ({ from, to }, or null for all time).
export function totals(d, span, f = settingsOf(d)) {
  const got = receipts(d).filter(r => inSpan(r.date, span)), spent = spending(d).filter(c => inSpan(c.date, span));
  const earned = r2(got.reduce((s, r) => s + r.net, 0)), clientTax = r2(got.reduce((s, r) => s + r.tax, 0)), costs = r2(spent.reduce((s, c) => s + c.amount, 0));
  const profit = r2(earned - costs), tax = setAside(profit, f);
  return { earned, clientTax, costs, profit, tax, takeHome: r2(profit - tax), receipts: got, costsList: spent };
}
// What each gear plan needs a month: the amount typed, else what is left to save spread over the months to its
// buy-by date (at least one), else nothing. A plan bought, or saved in full, needs nothing.
export const planLeft = p => Math.max(0, r2(num(p.price) - num(p.saved)));
export function planMonthly(p, now = today()) {
  if (p.boughtAt || planLeft(p) <= 0) return 0;
  if (num(p.monthly) > 0) return r2(num(p.monthly));
  if (isDay(p.by)) { const months = Math.max(1, (Number(p.by.slice(0, 4)) - Number(now.slice(0, 4))) * 12 + Number(p.by.slice(5, 7)) - Number(now.slice(5, 7))); return r2(planLeft(p) / months); }
  return 0;
}
export const gearSaving = (d, now = today()) => r2((d.gearPlans || []).reduce((s, p) => s + planMonthly(p, now), 0));
// Left over this month: earnings − costs − tax set aside − what goes to the gear plans.
export function leftOver(d, now = today(), f = settingsOf(d)) {
  const t = totals(d, monthSpan(now), f), gear = gearSaving(d, now);
  return { ...t, gear, left: r2(t.profit - t.tax - gear) };
}
// The average left over (earnings − costs − tax) of the last three full months.
export function average3(d, now = today(), f = settingsOf(d)) {
  let sum = 0; for (let i = 1; i <= 3; i++) { const t = totals(d, monthSpan(addMonths(now.slice(0, 8) + '01', -i)), f); sum += t.profit - t.tax; }
  return r2(sum / 3);
}
// Whether each plan fits: plans in order of priority (then buy-by date), each taking its monthly amount from the
// three-month average; what is left after the ones before it decides. → [{ plan, monthly, fits, now }]
export function affordable(d, now = today(), f = settingsOf(d)) {
  const avg = average3(d, now, f); let room = avg;
  const open = (d.gearPlans || []).filter(p => !p.boughtAt).sort((a, b) => PRIORITY.indexOf(a.priority || 'Medium') - PRIORITY.indexOf(b.priority || 'Medium') || String(a.by || '9999').localeCompare(String(b.by || '9999')));
  return { avg, plans: open.map(p => { const m = planMonthly(p, now), ready = planLeft(p) <= 0; room -= m; return { plan: p, monthly: m, ready, fits: ready || (room >= 0 && (m > 0 || avg > 0)) }; }) };
}
// Each month of a tax year: [{ month: 'YYYY-MM', earned, costs, tax, takeHome }].
export const byMonth = (d, y, f = settingsOf(d)) => monthsOf(y, f).map(m => { const t = totals(d, monthSpan(m + '-01'), f); return { month: m, earned: t.earned, costs: t.costs, profit: t.profit, tax: t.tax, takeHome: t.takeHome }; });
// The tax years that hold anything, newest first, always with the current one.
export function yearsWithData(d, f = settingsOf(d), now = today()) {
  const ys = new Set([taxYearOf(now, f)]);
  for (const r of receipts(d)) ys.add(taxYearOf(r.date, f));
  for (const c of spending(d)) ys.add(taxYearOf(c.date, f));
  return [...ys].sort((a, b) => b - a);
}

/* ------------------------------------------------ jobs ------------------------------------------------ */
// Jobs with a quote, the quote (before tax) against what they cost: the actual costs where known, the estimate for
// the rest. → [{ booking, quoted, cost, margin, pct }], most profitable first.
export function jobProfits(d, span) {
  const out = [];
  for (const b of real(d)) {
    if (!b.quote || b.status === 'Cancelled' || !inSpan(b.date, span)) continue;
    const quoted = calc({ ...b.quote, kind: 'quote' }).subtotal, lines = (b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : []);
    const cost = r2(lines.reduce((s, l) => s + (hasActual(l) ? num(l.actual) : num(l.qty) * num(l.rate)), 0)), margin = r2(quoted - cost);
    out.push({ booking: b, quoted, cost, margin, pct: quoted > 0 ? Math.round(margin / quoted * 100) : null });
  }
  return out.sort((a, b) => b.margin - a.margin);
}

/* ------------------------------------------------ categories ------------------------------------------------ */
// This month's business costs per category against its monthly limit. → [{ cat, spent, limit, pct }]
export function categories(d, now = today(), f = settingsOf(d)) {
  const m = monthSpan(now), spent = {}; for (const c of spending(d)) if (c.kind !== 'job' && inSpan(c.date, m)) spent[c.cat] = (spent[c.cat] || 0) + c.amount;
  return CATS.map(cat => { const limit = num(f.limits[cat]); return { cat, spent: r2(spent[cat] || 0), limit, pct: limit > 0 ? Math.round((spent[cat] || 0) / limit * 100) : null }; });
}
export const supplierCat = (f, who) => { const k = String(who || '').trim().toLowerCase(); return (k && f.suppliers[k]) || ''; };

/* ------------------------------------------------ regular costs ------------------------------------------------ */
export const everyOf = e => EVERY.find(x => x[0] === e) || EVERY[0]; // one this version does not know: monthly
export const everyMonths = e => everyOf(e)[2];
// The next round of a regular cost after a payment: its due date moved on, kept on the day of the month it was first
// due (r.day), so a cost due on the 31st is due on the last day of each shorter month and back on the 31st after.
export function nextRound(r, months, paidOn) {
  const from = isDay(r.next) ? r.next : paidOn, day = Number.isInteger(r.day) && r.day >= 1 && r.day <= 31 ? r.day : Number(from.slice(8, 10));
  return { next: addMonths(from, months, day), day };
}
// Regular costs typed in, and each insurance policy with a premium (its renewal is when it is next paid).
export function regularsOf(d) {
  const own = (d.regulars || []).map(r => ({ id: r.id, name: r.name || 'Regular cost', cat: CATS.includes(r.cat) ? r.cat : 'Other', amount: num(r.amount), every: everyOf(r.every)[0], next: isDay(r.next) ? r.next : '', supplier: r.supplier || '', was: num(r.was), record: r }));
  const ins = (d.insurance || []).filter(p => num(p.premium) > 0).map(p => ({ id: 'ins:' + p.id, name: [p.type || 'Insurance', p.provider].filter(Boolean).join(' · '), cat: 'Insurance', amount: num(p.premium), every: 'year', next: isDay(p.renewal) ? p.renewal : '', supplier: p.provider || '', was: 0, policy: p }));
  return [...own, ...ins].map(r => ({ ...r, monthly: r2(r.amount / everyMonths(r.every)) })).sort((a, b) => (a.next || '9999').localeCompare(b.next || '9999'));
}
export const regularMonthly = d => r2(regularsOf(d).reduce((s, r) => s + r.monthly, 0));

/* ------------------------------------------------ warnings ------------------------------------------------ */
// Gentle warnings, each switchable off in the settings: a category at 80% of its monthly limit or over it (put away
// for the rest of the month, until it goes over), and a regular cost whose price went up (its amount above the one
// before; dismissed until it changes again).
// finance.seenLimits: { category: 'YYYY-MM' (put away near the limit) or 'YYYY-MM+' (put away over it) }.
export const limitMark = (now, over) => now.slice(0, 7) + (over ? '+' : '');
const limitSeen = (f, cat, now, over) => { const v = f.seenLimits && typeof f.seenLimits === 'object' ? f.seenLimits[cat] : ''; return v === limitMark(now, true) || v === limitMark(now, over); };
export function warnings(d, now = today(), f = settingsOf(d)) {
  const out = [];
  if (f.warnLimits !== false) for (const c of categories(d, now, f)) if (c.limit > 0 && c.spent >= c.limit * 0.8 && !limitSeen(f, c.cat, now, c.spent > c.limit)) out.push({ kind: 'limit', id: 'limit:' + c.cat, over: c.spent > c.limit, cat: c.cat, spent: c.spent, limit: c.limit, pct: c.pct });
  if (f.warnRises !== false) for (const r of d.regulars || []) if (num(r.was) > 0 && num(r.amount) > num(r.was) && num(r.seenRise) !== num(r.amount)) out.push({ kind: 'rise', id: 'rise:' + r.id, name: r.name || 'Regular cost', was: num(r.was), now: num(r.amount), regular: r });
  return out;
}

/* ------------------------------------------------ the year ------------------------------------------------ */
const top = (rows, key, n = 5) => { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + (r.net ?? r.amount)); return [...m].map(([name, amount]) => ({ name, amount: r2(amount) })).sort((a, b) => b.amount - a.amount).slice(0, n); };
export function yearReview(d, y, f = settingsOf(d)) {
  const t = totals(d, yearSpan(y, f), f), last = totals(d, yearSpan(y - 1, f), f);
  return { year: y, name: yearName(y, f), ...t, clients: top(t.receipts, 'client'), cats: top(t.costsList, 'cat'), last: { earned: last.earned, costs: last.costs, profit: last.profit, any: last.receipts.length + last.costsList.length > 0, name: yearName(y - 1, f) } };
}
// The accountant's spreadsheet: every amount received and spent in the tax year, then the totals and the comparison
// with the year before. cell/text: js/backup.js csvCell and csvText (text is written so a spreadsheet never runs it).
export function yearCsv(d, y, { cell, text }, f = settingsOf(d)) {
  const r = yearReview(d, y, f), row = a => a.join(','), money = n => cell(r2(n).toFixed(2));
  const rows = [row(['Section', 'Date', 'Description', 'Category', 'Client or supplier', 'Amount', 'Tax charged to the client'].map(cell))];
  for (const x of r.receipts) rows.push(row([cell('Income'), cell(x.date), text(x.title), cell(''), text(x.client), money(x.net), money(x.tax)]));
  for (const x of r.costsList) rows.push(row([cell(x.kind === 'job' ? 'Job cost' : x.kind === 'mile' ? 'Mileage' : 'Cost'), cell(x.date), text([x.title, x.what].filter(Boolean).join(': ')), text(x.cat), text(x.who), money(-x.amount), cell('')]));
  rows.push('');
  const sum = (label, v, was) => rows.push(row([text(label), cell(''), cell(''), cell(''), cell(''), money(v), was == null ? cell('') : money(was)]));
  rows.push(row(['Totals', '', '', '', '', `Tax year ${r.name}`, `Tax year ${r.last.name}`].map(cell)));
  sum('Income', r.earned, r.last.earned); sum('Costs', r.costs, r.last.costs); sum('Profit', r.profit, r.last.profit);
  sum(`Set aside for tax at ${taxPct(f)}% (${taxWords(f) !== `${taxPct(f)}%` ? taxWords(f) + '; ' : ''}${NOT_ADVICE.toLowerCase().replace(/\.$/, '')})`, r.tax);
  rows.push('');
  for (const c of r.clients) rows.push(row([cell('Top client'), cell(''), text(c.name), cell(''), cell(''), money(c.amount), cell('')]));
  for (const c of r.cats) rows.push(row([cell('Top cost category'), cell(''), text(c.name), cell(''), cell(''), money(c.amount), cell('')]));
  return '﻿' + rows.join('\r\n');
}
