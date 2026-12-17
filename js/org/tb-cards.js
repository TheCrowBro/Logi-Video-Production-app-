// Vdex for Organisations: Team Budget's cards for managers (track tb2; docs/organisations-design.md §15.17), drawn into
// the Team Budget section on the team's drum through its 'tb-cards' hook (js/org/shell.js answers it), on a device that
// holds Money: quotes from a shoot's budget and the team's rate cards (a markup and a deposit asked for; the buffer the
// team sets aside for tax never goes on a client's bill), shoots going over budget and their approval (approve.more
// 'overbudget'), department budgets that each department's lead approves (approve.more 'dept'), what is owed back on
// expense claims, and the week's card: new costs, shoots over budget and the tax to set aside. Managers (admins, and
// each department's lead with Money) are told on their own device when a budget reaches 80% and when it is exceeded:
// the device's own notices, never an email. Everything is worked out on the device from what it holds. The sums of
// a shoot's budget, the team's cost and its tax come from Team Budget's calculations (js/org/tbudget.js, track tb1):
// where that module is not there, the plain sums below stand in (stubs, named as such). Loaded with import() only.
import { h, toast, announce, sheet, fmtShort, todayISO } from '../util.js';
import * as store from '../store.js';
import { TB, TBUDGET } from './proto.js';
import { css } from './where.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const has = v => v !== '' && v != null && Number.isFinite(Number(v));
const r2 = n => Math.round(n * 100) / 100;
const cur = () => (store.db.profile || {}).currency || '$';
export const fmt = n => { const c = cur(); return (c.length <= 2 ? c : c + ' ') + r2(num(n)).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 }); };
const holdsMoney = T => T.can('money') && (T.me.role === 'admin' || T.me.role === 'member');
const mainOf = T => { const x = T._, l = x.local.get('team:main'); if (l && l.body) return l.body; const k = x.ridKey.get('team:main'), r = k ? x.rows.get(k) : null; return r && r.ok ? r.body : null; };
const more = T => { const a = (mainOf(T) || {}).approve; return isObj(a) && Array.isArray(a.more) ? a.more : []; };
const LIVE = b => !!b && b.status !== 'Cancelled' && b.status !== 'Archived';

/* ---------------------------------------- Team Budget's calculations (tb1) ---------------------------------------- */
// shootBudget(db, b) → { planned, budgeted, actual, forecast }, teamCost(db, span) → { total, people: [{ key, total }] }, totals(db, span, by), docTax(db,
// b) → { values: { taxRate, taxLabel } }: track tb1's js/org/tbudget.js. Until it is there (it is built alongside), these
// stand in: a shoot's planned and actual costs from its budget lines, no team cost, no tax.
// A shoot is judged as Team Budget judges it: its forecast (actuals where known, the plan for the rest, and the crew
// booked without a line of their own) against what it was budgeted (the plan with its contingency). An overspend's
// approval covers `cover`: the forecast of its budget lines alone, which every device with Money works out alike (the
// crew booked without a line is priced from the Crew page and the rate cards, which one device may see and another not,
// or not yet).
let tbm = null;
export async function calcs() {
  if (tbm) return tbm;
  try { tbm = await import('./tbudget.js'); } catch { tbm = {}; }
  return tbm;
}
// (for a test: the calculations to use in place of the module; useCalcs(null) loads the module again on the next calcs())
export const useCalcs = m => { tbm = m || null; };
// Currencies as Team Budget keeps them: an amount in a shoot's own budget currency (or a claim's) is worth its exchange
// rate in the team's currency (tb1 inBase), or, with none typed in, is kept apart by its currency and never added in.
const fxOf = db => (tbm && typeof tbm.settingsOf === 'function' && typeof tbm.inBase === 'function' ? tbm.settingsOf(db) : null);
const codeOf = c => (tbm && typeof tbm.curCode === 'function' ? tbm.curCode(c) : String(c || '').trim().toUpperCase());
// → the amount in the team's currency, or null with no exchange rate for it
const toBase = (db, n, c) => { const f = fxOf(db); return !f || !String(c || '').trim() ? num(n) : tbm.inBase(f, n, c); };
const isBase = (db, c) => { const f = fxOf(db); return !f || !String(c || '').trim() || codeOf(c) === f.base; };
const fmtIn = (n, c) => (isBase(store.db, c) ? fmt(n) : `${r2(num(n)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${codeOf(c)}`);
const apartText = apart => Object.entries(apart || {}).filter(([, n]) => n).map(([c, n]) => ` + ${fmtIn(n, c)}`).join('');
const addTo = (sum, apart, db, n, c) => { const v = toBase(db, n, c); if (v == null) { const k = codeOf(c); apart[k] = r2((apart[k] || 0) + num(n)); return sum; } return sum + v; };
const lineOf = l => ({ planned: has(l.planned) ? num(l.planned) : num(l.qty === '' || l.qty == null ? 1 : l.qty) * num(l.rate), actual: has(l.actual) ? num(l.actual) : 0 });
export function shootBudget(db, b) {
  if (tbm && typeof tbm.shootBudget === 'function') { try { const s = tbm.shootBudget(db, b); if (s && has(s.budgeted)) return { planned: num(s.planned), budgeted: num(s.budgeted), actual: num(s.actual), forecast: num(s.forecast), cover: Array.isArray(s.lines) ? r2(s.lines.reduce((t, l) => t + num(l && (l.actual ?? l.planned)), 0)) : r2(num(s.forecast) - num(s.crewCost)), currency: String(s.currency || '') }; } catch { /* the stand-in */ } }
  const lines = b && b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : [];
  const s = lines.reduce((s, l) => { const x = lineOf(l || {}); return { planned: r2(s.planned + x.planned), actual: r2(s.actual + x.actual), forecast: r2(s.forecast + (has((l || {}).actual) ? x.actual : x.planned)) }; }, { planned: 0, actual: 0, forecast: 0 });
  return { ...s, budgeted: s.planned, cover: s.forecast, currency: String((b && b.budget && b.budget.currency) || '') };
}
export function teamCost(db, span) {
  if (tbm && typeof tbm.teamCost === 'function') { try { const t = tbm.teamCost(db, span); if (t && Array.isArray(t.people)) return t; } catch { /* the stand-in */ } }
  return { total: { v: 0, apart: {} }, people: [] };
}
// The tax a quote for this shoot suggests: its own region's, else the team's (tb1 docTax) → { taxRate, taxLabel } or null.
export function docTax(db, b) {
  if (tbm && typeof tbm.docTax === 'function') { try { const t = tbm.docTax(db, b); if (t && t.values && has(t.values.taxRate)) return t.values; } catch { /* the stand-in */ } }
  return null;
}

/* ---------------------------------------------------- quotes ---------------------------------------------------- */
// A quote from a shoot's budget (item 7): each planned line at its cost plus the markup, each hired person not already a
// line of it at their rate (or the client's rate card's for their role) plus the markup; the deposit asked for as words and a figure on it. The
// tax on it is the client's real sales tax, VAT or GST: the rate card's, else the shoot's own region's, else the team's
// region's (tb1 docTax), else the team's own setting. The team's buffer is never added: it is the team's own set-aside, not the client's.
export async function quoteFrom(db, b, { markup = 0, deposit = 0, T = null } = {}) {
  await calcs();
  // (a quote is in the team's currency: a shoot budgeted in another one is priced through its exchange rate, and
  // refused while there is none, rather than quoting its euros as dollars)
  const bc = (b.budget && b.budget.currency) || '';
  if (toBase(db, 1, bc) == null) throw new Error(`Type an exchange rate for ${codeOf(bc)} in Finance settings to quote this shoot in ${(fxOf(db) || {}).base || 'the team’s currency'}.`);
  const own = n => toBase(db, n, bc);
  const k = 1 + Math.max(0, num(markup)) / 100, lines = [];
  for (const l of b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : []) {
    if (!l) continue; const x = lineOf(l); if (!(x.planned > 0)) continue;
    const qty = has(l.qty) && num(l.qty) > 0 && !has(l.planned) ? num(l.qty) : 1;
    lines.push({ id: 'q' + lines.length, desc: String(l.desc || l.cat || l.category || 'Cost'), qty, unit: qty === 1 ? (l.unit || 'item') : l.unit || 'each', price: r2(own(x.planned) / qty * k) });
  }
  let R = null; try { R = await import('./rates.js'); } catch { R = null; }
  const inBudget = new Set((b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : []).map(l => l && l.src).filter(Boolean));   // ("Fill from booking" puts each hired person in as a line: billed once, as that line)
  for (const p of Array.isArray(b.hires) ? b.hires : []) {
    if (!p || p.item || inBudget.has('person:' + p.id)) continue;
    let rate = has(p.rate) ? own(num(p.rate)) : null, unit = p.rateUnit || 'day';   // (a hired person's own rate is in the shoot's currency, as Team Budget counts it; a rate card's in the team's)
    if (rate == null && R && p.role) { const r = R.hireRate(db, b, p.role); if (r) { rate = r.rate; unit = r.rateUnit; } }
    if (rate == null) continue;
    const qty = unit === 'day' || !unit ? Math.max(1, num(p.days) || 1) : 1;
    lines.push({ id: 'q' + lines.length, desc: [p.role, p.name].filter(Boolean).join(': ') || 'Crew', qty, unit: unit === 'hour' ? 'hour' : unit === 'day' || !unit ? 'day' : unit, price: r2(rate * k) });
  }
  const terms = R ? R.docTerms(db, b, cur()) : null, region = docTax(db, b), bl = db.billing || {};
  const taxRate = terms && has(terms.values.taxRate) ? num(terms.values.taxRate) : region ? num(region.taxRate) : num(bl.taxRate);
  const taxLabel = (terms && terms.values.taxLabel) || (region && (region.taxLabel || (region.taxRate ? '' : 'No sales tax'))) || bl.taxLabel || 'Tax';
  const subtotal = r2(lines.reduce((s, l) => s + l.qty * l.price, 0)), total = r2(subtotal * (1 + taxRate / 100)), dep = Math.min(100, Math.max(0, num(deposit)));
  return { date: todayISO(), until: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), lines, taxRate, taxLabel, status: 'Draft', deposit: '', calc: 2,
    depositAsk: dep ? r2(total * dep / 100) : '', notes: dep ? `A deposit of ${dep}% (${fmt(total * dep / 100)}) secures the date.` : '', from: 'budget', updatedAt: Date.now(), _sum: { subtotal, total } };
}
// Puts the quote on the booking (its money part): only on a device with Money that may write Bookings.
export async function makeQuote(T, id, o) {
  if (!holdsMoney(T) || !T.can('bookings') || !T.can('edit')) throw new Error('Quotes are made with the Bookings and Money pages.');
  const b = (store.db.bookings || []).find(x => x && x.id === id); if (!b) throw new Error('That booking is not here.');
  const q = await quoteFrom(store.db, b, { ...o, T }), { _sum, ...doc } = q;
  if (!doc.lines.length) throw new Error('This shoot has no budget lines or rates to quote from.');
  store.update(d => { const x = d.bookings.find(y => y.id === id); if (x) { x.quote = { ...doc, number: (x.quote && x.quote.number) || '' }; x.updatedAt = Date.now(); } });
  return { ...doc, ..._sum };
}

/* ------------------------------------------------ over budget (item 8) ------------------------------------------------ */
// Each live shoot with a budget, and where it stands (in its own currency) → [{ b, planned, budgeted, actual, forecast, cover, currency, share, level: 'ok' |
// 'near' | 'over', state }] (share: forecast / budgeted, as Team Budget's own 'used').
// `state` (only for one over): 'approved' (an approved request for at least its lines' forecast, `cover`), 'waiting', 'declined',
// 'unasked'. The amount approved is kept in the booking's money part (budget.overOk: { appr, upTo, salt }), never in the
// request, which names it only by a salted hash (its `want`).
export async function shoots(T, db = store.db) {
  await calcs(); const A = await import('./approvals.js'); await A.refresh(T);
  const out = [];
  for (const b of Array.isArray(db.bookings) ? db.bookings : []) {
    if (!LIVE(b)) continue;
    const s = shootBudget(db, b); if (!(s.budgeted > 0)) continue;
    const share = s.forecast / s.budgeted, level = s.forecast > s.budgeted + 0.005 ? 'over' : share >= TB.warn ? 'near' : 'ok';
    let state = '';
    if (level === 'over') {
      // (the request must be this shoot's overspend, and the amount the one it was asked for: its `want`, which every step
      // signs, is a salted hash of it, so an amount raised after the decision, or a request of something else, counts for nothing)
      const ok = b.budget && isObj(b.budget.overOk) ? b.budget.overOk : null, a = ok && ok.appr ? A.byId(ok.appr) : null;
      const fits = !!a && a.what === 'overbudget' && a.ref === b.id && num(ok.upTo) >= s.cover && a.want === await capOf(b.id, ok), st = fits ? A.stateNow(a.id) : '';
      state = !ok || (a && !fits) ? 'unasked' : !a ? (num(ok.upTo) >= s.cover ? 'waiting' : 'unasked') : st === 'approved' ? 'approved' : st === 'declined' ? 'declined' : st === 'withdrawn' ? 'unasked' : 'waiting';
    }
    out.push({ b, ...s, share, level, state, asked: (b.budget && isObj(b.budget.overOk) && b.budget.overOk.appr) || '' });
  }
  return out;
}
// What a request for an overspend names in place of its amount: a hash of the shoot, the amount and a random salt kept
// with the amount in the booking's money part (so it says nothing of the amount to those without Money).
const capOf = async (id, ok) => 'cap:' + (await (await import('./keys.js')).hashOf({ ref: String(id), upTo: num(ok.upTo), salt: String(ok.salt || '') }));
// o.seen: the request the asker saw on the shoot (its `asked`, '' for none). One filed since (by another run, or another
// tap) means this one was decided on old news: nothing is asked, and it returns null.
export async function askOver(T, id, o = {}) {
  const b = (store.db.bookings || []).find(x => x && x.id === id); if (!b) throw new Error('That booking is not here.');
  const K = await import('./keys.js'), s = shootBudget(store.db, b), ok = { upTo: s.cover, salt: K.b64u.enc(crypto.getRandomValues(new Uint8Array(16))) };
  const A = await import('./approvals.js'), want = await capOf(id, ok);
  if ('seen' in o) { const x = (store.db.bookings || []).find(y => y && y.id === id), now = (x && x.budget && isObj(x.budget.overOk) && x.budget.overOk.appr) || ''; if (now !== (o.seen || '')) return null; }
  const a = await A.ask(T, { what: 'overbudget', ref: id, want });   // (no amount: the request is read by everyone with the team's key)
  store.update(d => { const x = d.bookings.find(y => y.id === id); if (x) { x.budget = { ...(x.budget || { lines: [] }), overOk: { appr: a.id, ...ok }, updatedAt: Date.now() }; x.updatedAt = Date.now(); } });
  return a;
}
// A shoot that goes over budget asks for approval by itself (where the rule says so), on the device whose change took it
// over (its money part waits to be sent from there, or was last written by it): one request, not one from every device that sees it.
// (this device's own change: waiting to be sent, or the version the server holds was written by this device)
const mine = (T, rid) => { const x = T._; if (x.local.has(rid)) return true; const k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null; return !!row && row.by === x.me.did; };
// One run at a time for each team (the shell's own run and each draw of the cards call it): a run that starts while
// another is going waits for it, and so sees the request it filed.
const asking = new WeakMap();
export function autoAsk(T) {
  const prev = asking.get(T) || Promise.resolve(0), p = prev.catch(() => 0).then(() => askRun(T));
  asking.set(T, p); p.finally(() => { if (asking.get(T) === p) asking.delete(T); }).catch(() => 0);
  return p;
}
async function askRun(T) {
  if (!T.budgetReady || !more(T).includes('overbudget') || !holdsMoney(T) || !T.can('bookings') || !T.can('edit')) return 0;
  let n = 0;
  for (const r of await shoots(T)) if (r.level === 'over' && r.state === 'unasked' && mine(T, 'bmoney:' + r.b.id) && await askOver(T, r.b.id, { seen: r.asked })) n++;
  return n;
}

/* ------------------------------------------- department budgets (item 10) ------------------------------------------- */
const PER = { month: 'a month', quarter: 'a quarter', year: 'a year' };
export const deptBudgets = (db = store.db) => (isObj((db.billing || {}).deptBudgets) ? db.billing.deptBudgets : {});
// The span a budget runs over now: { from, to } (inclusive days).
export function spanOf(per, today = todayISO()) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), d = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  if (per === 'year') return { from: d(y, 1, 1), to: d(y, 12, 31) };
  if (per === 'quarter') { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: d(y, q, 1), to: d(y, q + 3, 0) }; }
  return { from: d(y, m, 1), to: d(y, m + 1, 0) };
}
// An admin sets a department's budget; its lead approves it where the rule says so (the request names the department).
export async function setDept(T, deptId, { amount, per = 'month' }) {
  if (T.me.role !== 'admin') throw new Error('Only an admin sets a department’s budget.');
  if (!(num(amount) > 0)) throw new Error('Type the budget.');
  let appr = null;
  if (more(T).includes('dept')) { const A = await import('./approvals.js'); appr = (await A.ask(T, { what: 'dept', ref: deptId })).id; }
  store.update(d => { d.billing = { ...(d.billing || {}), deptBudgets: { ...deptBudgets(d), [deptId]: { amount: r2(num(amount)), per: PER[per] ? per : 'month', from: todayISO(), appr, by: T.me.mid, at: Date.now() } }, updatedAt: Date.now() }; });
  return appr;
}
// What a department has spent in its budget's span: its people's expense claims (approved or paid), the gear bought
// from the wish list that its people asked for, its people's share of the team's cost (tb1 teamCost by person: each
// member linked to a crew card, 'crew:<id>', their days and pay), and the pay and running costs typed in for the
// department itself (a pay record's `dept`, for someone not counted already). An amount in a currency with no exchange
// rate is kept apart (`apart`, by currency), as the section keeps it.
export async function deptSpend(T, deptId, span) {
  await calcs();
  const people = new Set(T.members().filter(m => Array.isArray(m.depts) && m.depts.includes(deptId)).map(m => m.mid));
  let claims = 0, gear = 0; const apart = {};
  try { const C = await import('./claims.js'); for (const r of await C.readable(T)) if (people.has(r.rec.mid) && r.ok && (r.state === 'owed' || r.state === 'paid') && r.c.date >= span.from && r.c.date <= span.to) claims = addTo(claims, apart, store.db, r.c.amount, r.c.currency); } catch { /* none */ }
  for (const w of Array.isArray(store.db.gearWishes) ? store.db.gearWishes : []) if (w && w.state === 'bought' && people.has(w.mid) && String(w.boughtAt || '') >= span.from && String(w.boughtAt || '') <= span.to) { const g = (store.db.gear || []).find(x => x && x.id === w.gear); gear += num(g && has(g.price) ? g.price : w.price); }
  const tc = teamCost(store.db, span), cards = new Set(T.members().filter(m => people.has(m.mid) && m.crew).map(m => 'crew:' + m.crew));
  const keep = (n, c) => { apart[c] = r2((apart[c] || 0) + num(n)); };
  let crew = 0;
  for (const p of tc.people) if (cards.has(p.key) && p.total) { crew += num(p.total.v); for (const [c, n] of Object.entries(p.total.apart || {})) keep(n, c); }
  if (tbm && typeof tbm.payIn === 'function' && typeof tbm.inBase === 'function' && typeof tbm.settingsOf === 'function') {
    const f = tbm.settingsOf(store.db);
    for (const p of Array.isArray(store.db.teamPay) ? store.db.teamPay : []) {
      if (!isObj(p) || !p.id || !TBUDGET.pay.includes(p.type) || p.dept !== deptId || (p.crewId && cards.has('crew:' + p.crewId))) continue;
      const a = tbm.payIn(p, span); if (!a) continue; const v = tbm.inBase(f, a, p.currency);
      if (v == null) keep(a, tbm.curCode ? tbm.curCode(p.currency) : String(p.currency)); else crew += v;
    }
  }
  return { claims: r2(claims), gear: r2(gear), crew: r2(crew), total: r2(claims + gear + crew), apart };
}
export async function depts(T, today = todayISO()) {
  const A = await import('./approvals.js'); await A.refresh(T);
  const all = deptBudgets(), out = [];
  for (const d of T.depts ? T.depts() : []) {
    const set = all[d.id]; if (!set || !(num(set.amount) > 0)) continue;
    const span = spanOf(set.per, today), spent = await deptSpend(T, d.id, span), share = spent.total / num(set.amount);
    out.push({ d, set, span, spent, share, level: share > 1 ? 'over' : share >= TB.warn ? 'near' : 'ok', state: !set.appr ? 'approved' : (a => (a && (a.what !== 'dept' || a.ref !== d.id) ? 'waiting' : (a && A.stateNow(a.id)) || 'waiting'))(A.byId(set.appr)) });   // (only a request for this department's budget counts)
  }
  return out;
}

/* -------------------------------------------- alerts and the week (item 9) -------------------------------------------- */
// The alerts this member is to hear (admins: every shoot and department; a department's lead with Money: their own
// department), as notices on this device, once for each budget and level.
export async function alerts(T) {
  if (!holdsMoney(T)) return [];
  const admin = T.me.role === 'admin', led = new Set((T.depts ? T.depts() : []).filter(d => d.lead === T.me.mid).map(d => d.id)), out = [];
  if (admin) for (const r of await shoots(T)) if (r.level !== 'ok') out.push({ id: `tb:shoot:${r.b.id}:${r.level}`, text: `“${r.b.title || 'A shoot'}” ${r.level === 'over' ? 'has gone over its budget' : 'is forecast to use ' + Math.round(r.share * 100) + '% of its budget'}: ${fmtIn(r.forecast, r.currency)} of ${fmtIn(r.budgeted, r.currency)}.` });
  for (const r of await depts(T)) if (r.level !== 'ok' && (admin || led.has(r.d.id))) out.push({ id: `tb:dept:${r.d.id}:${r.span.from}:${r.level}`, text: `${r.d.name} ${r.level === 'over' ? 'has gone over its budget' : 'has used ' + Math.round(r.share * 100) + '% of its budget'} this ${r.set.per}: ${fmt(r.spent.total)} of ${fmt(r.set.amount)}.` });
  const notice = T._.sync && T._.sync.notice;
  if (notice) for (const a of out) notice({ id: a.id, kind: 'budget', text: a.text + ' Open Team Budget to see it.' });
  return out;
}
// The week's card: new costs since Monday (shoots' actual costs dated this week and expense claims made this week),
// shoots over budget, and the tax to set aside (tb1's totals: its tax and its buffer, with the team's plan, seats and
// storage among the costs, as the section counts them; a planning estimate, not tax advice).
export async function week(T, today = todayISO()) {
  const t = new Date(today + 'T00:00:00Z'), back = (t.getUTCDay() + 6) % 7, from = new Date(t.getTime() - back * 864e5).toISOString().slice(0, 10), to = new Date(t.getTime() + (6 - back) * 864e5).toISOString().slice(0, 10);
  let shoot = 0, claims = 0, n = 0; const apart = {};
  await calcs();
  for (const b of store.db.bookings || []) if (LIVE(b) && b.date >= from && b.date <= to) { const s = shootBudget(store.db, b); shoot = addTo(shoot, apart, store.db, s.actual, s.currency); }
  try { const C = await import('./claims.js'); for (const r of await C.readable(T)) if (r.ok && r.state !== 'declined' && r.state !== 'withdrawn' && new Date(r.rec.at || 0).toISOString().slice(0, 10) >= from) { claims = addTo(claims, apart, store.db, r.c.amount, r.c.currency); n++; } } catch { /* none */ }
  const over = (await shoots(T)).filter(r => r.level === 'over');
  let tax = null;
  if (tbm && typeof tbm.totals === 'function') { try { const tt = tbm.totals(store.db, { from, to }, '', { billing: T.billing, depts: T.depts ? T.depts() : [] }); if (tt && has(tt.tax)) tax = r2(num(tt.tax) + num(tt.buffer)); } catch { tax = null; } }
  return { from, to, shoot: r2(shoot), claims: r2(claims), claimsN: n, costs: r2(shoot + claims), apart, over, tax };   // (apart: amounts with no exchange rate, by currency, not in the figures)
}

/* ---------------------------------------------------- on screen ---------------------------------------------------- */
const bar = (share, level) => h('span', { class: 'org-tb-bar org-tb-' + level, role: 'img', 'aria-label': Math.round(share * 100) + '% used' }, h('span', { style: `width:${Math.min(100, Math.round(share * 100))}%` }));
const LEVEL = { ok: 'Within budget', near: 'Near its budget', over: 'Over budget' };
const STATE = { approved: 'Overspend approved', waiting: 'Waiting for approval', declined: 'Overspend not approved', unasked: 'Not approved yet' };
// cards(el, team) → destroy(): the manager's cards, into the element Team Budget's section gives ('tb-cards').
export function cards(el, T) {
  css('tb');
  let gone = false;
  const draw = async () => {
    if (!holdsMoney(T)) { el.replaceChildren(); return; }
    await calcs();
    await autoAsk(T).catch(() => 0);
    const [sh, dp, wk] = await Promise.all([shoots(T), depts(T), week(T)]), admin = T.me.role === 'admin', rule = more(T);
    await alerts(T).catch(() => []);
    let owedEl = null; try { const C = await import('./claims.js'), due = C.owed(await C.readable(T)); owedEl = due.length ? h('ul', { class: 'org-tb-list' }, due.map(g => h('li', { class: 'org-tb-row' }, h('span', null, (T.member(g.mid) || {}).name || 'Someone'), h('span', { class: 'org-tb-amt' }, C.fmt(g.total, g.cur))))) : h('p', { class: 'muted small' }, 'Nothing is owed back on expense claims.'); } catch { owedEl = null; }
    if (gone) return;
    const watched = sh.filter(r => r.level !== 'ok');
    el.replaceChildren(
      h('section', { class: 'card org-card org-tb-card org-tb-week', 'aria-labelledby': 'org-tbw-h' }, h('h2', { id: 'org-tbw-h' }, 'This week'),
        h('p', { class: 'muted small' }, `${fmtShort(wk.from)} – ${fmtShort(wk.to)}. Worked out on this device; nothing is emailed.`),
        h('ul', { class: 'org-tb-list' },
          h('li', { class: 'org-tb-row' }, h('span', null, 'New costs'), h('span', { class: 'org-tb-amt' }, fmt(wk.costs) + apartText(wk.apart)), h('span', { class: 'muted small' }, `shoots ${fmt(wk.shoot)}, ${wk.claimsN} expense claim${wk.claimsN === 1 ? '' : 's'} ${fmt(wk.claims)}${Object.keys(wk.apart).length ? '; kept apart, with no exchange rate typed in:' + apartText(wk.apart).slice(2) : ''}`)),
          h('li', { class: 'org-tb-row' }, h('span', null, 'Shoots over budget'), h('span', { class: 'org-tb-amt' }, String(wk.over.length))),
          h('li', { class: 'org-tb-row' }, h('span', null, 'Tax to set aside'), h('span', { class: 'org-tb-amt' }, wk.tax == null ? 'See the team’s totals' : fmt(wk.tax)), h('span', { class: 'muted small' }, 'The tax and the team’s buffer. A planning estimate, not tax advice.')))),
      h('section', { class: 'card org-card org-tb-card org-tb-shoots', 'aria-labelledby': 'org-tbs-h' }, h('h2', { id: 'org-tbs-h' }, 'Shoots near or over budget'),
        watched.length ? h('ul', { class: 'org-tb-list' }, watched.map(r => h('li', { class: 'org-tb-row', 'data-over': r.b.id },
          h('span', null, h('strong', null, r.b.title || 'A shoot'), ' ', h('span', { class: 'muted small' }, fmtShort(r.b.date))),
          h('span', { class: 'org-tb-amt' }, `${fmtIn(r.forecast, r.currency)} forecast of ${fmtIn(r.budgeted, r.currency)}`),
          h('span', { class: 'org-tb-state org-tb-' + (r.level === 'over' ? 'over' : 'warn') }, r.level === 'over' && r.state ? STATE[r.state] : LEVEL[r.level]),
          bar(r.share, r.level),
          r.level === 'over' && rule.includes('overbudget') && (r.state === 'unasked' || r.state === 'declined') && T.can('bookings') && T.can('edit') ? h('button', { class: 'btn ghost small', type: 'button', 'data-over-ask': r.b.id, onclick: async () => { try { toast((await askOver(T, r.b.id, { seen: r.asked })) ? 'Asked for approval.' : 'Approval was asked for already.'); draw(); } catch (e) { toast(e.message); } } }, 'Ask for approval') : null))) : h('p', { class: 'muted small' }, 'Every shoot with a budget is under 80% of it.')),
      h('section', { class: 'card org-card org-tb-card org-tb-depts', 'aria-labelledby': 'org-tbd-h' }, h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-tbd-h' }, 'Department budgets'), admin && (T.depts ? T.depts() : []).length ? h('button', { class: 'btn ghost', type: 'button', 'data-dept-set': '', onclick: () => deptSheet(T, draw) }, 'Set a budget') : null),
        dp.length ? h('ul', { class: 'org-tb-list' }, dp.map(r => h('li', { class: 'org-tb-row', 'data-dept': r.d.id },
          h('span', null, h('strong', null, r.d.name), ' ', h('span', { class: 'muted small' }, `${fmt(r.set.amount)} ${PER[r.set.per]}`)),
          h('span', { class: 'org-tb-amt' }, `${fmt(r.spent.total)}${apartText(r.spent.apart)} spent`),
          h('span', { class: 'org-tb-state org-tb-' + (r.level === 'over' ? 'over' : r.level === 'near' ? 'warn' : 'ok') }, r.state === 'approved' ? LEVEL[r.level] : r.state === 'declined' ? 'Not approved by its lead' : 'Waiting for its lead'),
          bar(r.share, r.level)))) : h('p', { class: 'muted small' }, (T.depts ? T.depts() : []).length ? 'No department has a budget yet.' : 'Make departments on the Team page to give them budgets.')),
      h('section', { class: 'card org-card org-tb-card', 'aria-labelledby': 'org-tbo-h' }, h('h2', { id: 'org-tbo-h' }, 'Owed back on expense claims'), owedEl),
      h('section', { class: 'card org-card org-tb-card org-tb-quote', 'aria-labelledby': 'org-tbq-h' }, h('h2', { id: 'org-tbq-h' }, 'A quote from a shoot’s budget'),
        h('p', { class: 'muted small' }, 'Its budget lines and crew rates (the client’s rate card where a rate is missing) with your markup, and the deposit you ask for. The client’s tax is the real rate: the buffer your team sets aside is never on the bill.'),
        T.can('bookings') && T.can('edit') ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-quote-new': '', onclick: () => quoteSheet(T) }, 'Make a quote…')) : null));
  };
  draw();
  // (an element taken off the page lets its listeners go at the next change)
  let soon = 0; const again = () => { clearTimeout(soon); soon = setTimeout(() => { if (el.isConnected) draw(); else stop(); }, 200); };
  const offs = [T.on('change', again), T.on('sync', again)];
  const stop = () => { gone = true; clearTimeout(soon); offs.splice(0).forEach(o => { try { o(); } catch { /* gone */ } }); };
  return stop;
}
const field = (id, label, input) => h('div', { class: 'field' }, h('label', { for: id }, label), input);
function deptSheet(T, done) {
  const sel = h('select', { id: 'org-tbd-dept' }, (T.depts ? T.depts() : []).map(d => h('option', { value: d.id }, d.name)));
  const amt = h('input', { id: 'org-tbd-amt', type: 'number', min: 0, step: 'any', inputMode: 'decimal', required: true }), per = h('select', { id: 'org-tbd-per' }, Object.entries(PER).map(([v, w]) => h('option', { value: v }, w)));
  const s = sheet('Set a department’s budget', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    try { const a = await setDept(T, sel.value, { amount: amt.value, per: per.value }); s.close(); toast(a ? 'Set. It waits for the department’s lead to approve it.' : 'Set.'); announce('Budget set'); done(); } catch (err) { toast(err.message || 'Could not save.'); }
  } }, field('org-tbd-dept', 'Department', sel), h('div', { class: 'org-tb-pair' }, field('org-tbd-amt', 'Budget (' + cur() + ')', amt), field('org-tbd-per', 'For', per)),
    h('p', { class: 'muted small' }, 'It counts the department’s expense claims, the gear its people asked for and bought, and its people’s share of the team’s cost.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-dept-save': '' }, 'Set'))));
}
function quoteSheet(T) {
  const withBudget = (store.db.bookings || []).filter(b => LIVE(b) && shootBudget(store.db, b).planned > 0);
  if (!withBudget.length) { toast('No shoot has a budget to quote from yet.'); return; }
  const sel = h('select', { id: 'org-tbq-b' }, withBudget.map(b => h('option', { value: b.id }, (b.title || 'A shoot') + ' · ' + fmtShort(b.date))));
  const mk = h('input', { id: 'org-tbq-mk', type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: 20 }), dep = h('input', { id: 'org-tbq-dep', type: 'number', min: 0, max: 100, step: 'any', inputMode: 'decimal', value: 50 });
  const s = sheet('Make a quote', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    const b = (store.db.bookings || []).find(x => x.id === sel.value);
    if (b && b.quote && (b.quote.lines || []).length && !confirm('This booking has a quote already. Replace its lines with these?')) return;
    try { const q = await makeQuote(T, sel.value, { markup: mk.value, deposit: dep.value }); s.close(); toast(`Quote made: ${fmt(q.total)} with ${q.taxLabel}. Open the booking to check and send it.`); announce('Quote made'); } catch (err) { toast(err.message || 'Could not make the quote.'); }
  } }, field('org-tbq-b', 'Shoot', sel), h('div', { class: 'org-tb-pair' }, field('org-tbq-mk', 'Markup (%)', mk), field('org-tbq-dep', 'Deposit to ask for (%)', dep)),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-quote-make': '' }, 'Make the quote'))));
}
