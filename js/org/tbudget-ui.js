// Vdex for Organisations: the team's Budget section (docs/organisations-design.md §15.17). On the team's drum where the
// personal Budget stands, for those who hold the Money page: the company overview (money in, costs, profit, the tax to set
// aside at the team's region's rate with the buffer on a line of its own), each shoot's budget against its actuals with
// its margin after tax and buffer, the cost of the team (crew day rates times booked days, the pay and running costs an
// admin types in), project, client and department totals, the forecast from confirmed bookings, the team's overheads
// (its own plan, seats and storage, and the software and other running costs), what-if, and reports for the accountant
// (on screen, printed, or as a spreadsheet). Admins set the team's region, the buffer, their own rate for any region and
// the exchange rates (Finance settings), and type in the pay and running costs. The sums are js/org/tbudget.js; the rates
// come from the table built into the app. Nothing here goes online.
//
// Other parts of Team Budget add their cards to the section: a module calls addCards(fn), and fn(team, el, ctx) fills
// its own element (ctx: { span, period, money }); the section also sends the window a 'tb-cards' event with the same
// { team, el, ctx } as detail. They are drawn for whoever the section is drawn for (js/org/shell.js budgetFor). The
// managers' cards (js/org/tb-cards.js) come through the shell's 'tb-cards' hook, for those with Money only.
// Loaded with import() only, while a team shows; never at start-up.
import { h, sheet, toast, fmtShort, uid } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { openForm } from '../form.js';
import { fmtMoney } from '../money.js';
import { TBUDGET, PAGE_LABEL } from './proto.js';
import { css } from './where.js';
import * as TR from './tax-regions.js';
import * as T from './tbudget.js';

const teamOf = () => (window.vdexTeam && window.vdexTeam.team) || null;
const db = () => store.db;
const S = { period: 'year', year: null, by: 'project', open: new Set(['overview']), report: 'month', w: {}, root: null };
const CARDS = [];
export const addCards = fn => { if (typeof fn === 'function' && !CARDS.includes(fn)) CARDS.push(fn); redraw(); };
const m = (n, cur) => (cur && T.curCode(cur) !== T.settingsOf(db()).base ? `${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${T.curCode(cur)}` : fmtMoney(n));
const bagText = b => [m(b.v), ...Object.entries(b.apart || {}).map(([c, n]) => `+ ${m(n, c)}`)].join(' ');
const pct = n => `${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
const stat = (v, l, cls = '') => h('div', { class: 'stat ' + cls }, h('b', null, v), h('span', null, l));
const ICO = { overview: 'company', shoots: 'shoot', team: 'people', groups: 'folder', forecast: 'forecast', overheads: 'receipt', pay: 'money', whatif: 'whatif', reports: 'report' };
const twirl = (key, name, sub, body) => h('details', { class: 'twirl bu-twirl', id: 'tb-' + key, open: S.open.has(key), ontoggle: e => { if (!e.target.isConnected) return; if (e.target.open) S.open.add(key); else S.open.delete(key); } },
  h('summary', null, h('span', { class: 'twirl-ico', 'aria-hidden': 'true' }, icon(ICO[key], 'key')), h('span', null, h('span', { class: 'twirl-name' }, name), sub && h('span', { class: 'twirl-sub' }, sub))), h('div', { class: 'twirl-body stack' }, body));
const mayAdmin = t => !!t && t.can('admin') && t.can('money');
const pad = n => String(n).padStart(2, '0');
const spanOf = (period, year, now) => (period === 'month' ? { from: now.slice(0, 8) + '01', to: lastDay(now) } : period === 'year' ? { from: `${year}-01-01`, to: `${year}-12-31` } : null);
const lastDay = iso => { const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const monthName = ym => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const opts = t => ({ billing: t && t.billing, depts: t && t.depts ? t.depts() : [] });
const regionName = code => (TR.region(code) || {}).name || code;
// The regions for a select, by country, the team's own first.
const regionOptions = (blank = 'Not chosen') => [['', blank], ...TR.list().map(r => [r.code, `${r.name} (${r.code})`])];
// A refusal for openForm's validate: on its box, or, for a list of rows (which has no one box), said in a toast.
const no = (key, message) => { if (!key) toast(message); return { key: key || '-', message }; };
const openBooking = id => import('../pages/bookings.js').then(p => p.openBooking(id), () => {});
function redraw() { const r = S.root; if (!r || !r.isConnected) return; r.replaceChildren(); page.render(r); }

/* ------------------------------------------------ the rate line ------------------------------------------------ */
// The team's region in words: "United Kingdom: income 20% + 2% buffer = 22% to set aside. VAT 20% on quotes and invoices."
// with the rate's date, and a warning once it is more than 12 months old.
export function rateWords(tx, sales) {
  if (!tx) return 'No tax region chosen.';
  const part = tx.parent ? (tx.parent.part ?? tx.parent.rate) : 0, fed = tx.parent ? ` (${pct(Math.round((tx.rate - part) * 10000) / 10000)} here + ${tx.parent.name} ${pct(part)})` : '';
  return `${tx.name}: income ${pct(tx.rate)}${fed} + ${pct(tx.buffer)} buffer = ${pct(tx.total)} to set aside${tx.overridden ? ' (the team’s own rate)' : ''}.` + (sales ? ` ${sales.label === 'No sales tax' ? 'No sales tax' : sales.label + ' ' + pct(sales.rate)} on quotes and invoices${sales.overridden ? ' (the team’s own rate)' : ''}.` : '');
}
const staleWords = tx => [icon('warn'), ` The rate for ${tx.name} is dated ${tx.effective}, more than ${TBUDGET.staleMonths} months ago. Check it, and set the team’s own rate in Finance settings if it has changed.`];
function rateBlock(t, f) {
  const tx = T.taxFor(db(), '', 'income'), sales = T.taxFor(db(), '', 'sales'), admin = mayAdmin(t);
  if (!tx) return h('div', { class: 'card stack tb-region' }, h('p', null, h('strong', null, 'Choose the team’s tax region')),
    h('p', { class: 'small' }, 'Vdex fills in the income tax to set aside and the VAT, GST or sales tax for quotes and invoices from a dated table built into the app: US states and DC, the UK (Scotland apart), the EU’s 27 countries, Canada and Australia. Nothing about it goes online.'),
    admin ? h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-tb': 'settings', onclick: () => settingsSheet(t) }, 'Finance settings')) : h('p', { class: 'small muted' }, 'An admin of the team chooses it.'));
  return h('div', { class: 'card stack tb-region' },
    h('p', { class: 'tb-rate' }, rateWords(tx, sales)),
    h('p', { class: 'small muted' }, `The buffer is the team’s own extra set-aside: it is never added to a client’s bill. Rates dated ${[tx.effective, sales && sales.effective].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' and ') || 'by the team'}. ${T.NOT_ADVICE}`),
    ...[tx, sales].filter(x => x && x.stale).map(x => h('p', { class: 'warn tb-stale', role: 'note' }, staleWords(x))));
}

/* ------------------------------------------------ the page ------------------------------------------------ */
export const page = {
  id: 'budget', label: 'Budget', icon: 'budget',
  render(root) {
    css('reports'); css('tbudget'); budgetCss();
    S.root = root; const t = teamOf(), money = !!t && t.can('money');
    const slot = h('div', { class: 'tb-cards stack', 'data-tb-cards': '' });
    if (!money) {
      root.append(h('div', { class: 'bu-page tb-page' }, h('div', { class: 'page-head' }, h('h1', null, 'Budget')),
        h('p', { class: 'muted small tb-nomoney' }, `The team’s figures are for those with the ${PAGE_LABEL.money} page.`), slot));
      cardsInto(t, slot, { span: null, period: S.period, money });
      return;
    }
    const now = todayISO(), f = T.settingsOf(db()), o = opts(t);
    if (S.year == null) S.year = Number(now.slice(0, 4));
    const span = spanOf(S.period, S.year, now), tot = T.totals(db(), span, '', o), admin = mayAdmin(t), ready = t.budgetReady !== false;
    const periodName = S.period === 'month' ? 'this month' : S.period === 'year' ? String(S.year) : 'all time';
    const years = [...new Set([Number(now.slice(0, 4)), ...(db().bookings || []).map(b => Number(String(b && b.date).slice(0, 4))).filter(y => y > 1990 && y < 2200)])].sort((a, b) => b - a);
    const seg = h('div', { class: 'seg bu-period', role: 'group', 'aria-label': 'Period' }, [['month', 'This month'], ['year', 'Year'], ['all', 'All time']].map(([k, l]) => h('button', { type: 'button', class: S.period === k ? 'on' : '', 'aria-pressed': String(S.period === k), onclick: () => { S.period = k; redraw(); } }, l)));
    const yearPick = S.period === 'year' && h('label', { class: 'bu-year' }, h('span', null, 'Year '), h('select', { 'aria-label': 'Year', onchange: e => { S.year = Number(e.target.value); redraw(); } }, years.map(y => h('option', { value: y, selected: y === S.year }, String(y)))));
    const more = [
      admin && ready && h('button', { class: 'btn primary', type: 'button', 'data-tb': 'add-pay', onclick: () => editPay(t, null) }, '+ Pay or running cost'),
      admin && h('button', { class: 'btn ghost', type: 'button', 'data-tb': 'settings', onclick: () => settingsSheet(t) }, 'Finance settings'),
      h('button', { class: 'btn ghost', type: 'button', 'data-tb': 'reports', onclick: () => { S.open.add('reports'); redraw(); const el = document.getElementById('tb-reports'); if (el) el.scrollIntoView({ block: 'start' }); } }, 'Reports')].filter(Boolean);
    root.append(h('div', { class: 'bu-page tb-page' },
      h('div', { class: 'page-head' }, h('h1', null, 'Budget'), h('div', { class: 'actions' }, more)),
      rateBlock(t, f),
      !ready && admin ? h('p', { class: 'muted small tb-wait' }, 'Pay and running costs can be typed in once every device in the team has the newest Vdex.') : null,
      h('div', { class: 'bu-when' }, seg, yearPick),
      h('div', { class: 'stats bu-stats tb-stats' }, stat(bagText(tot.income), `money in, ${periodName}`), stat(bagText(tot.costs), 'costs'), stat(m(tot.profit), 'profit', tot.profit < 0 ? 'bad' : ''),
        stat(m(tot.tax), tot.region ? `tax set aside (${pct(tot.region.rate)})` : 'tax set aside'), stat(m(tot.buffer), tot.region ? `buffer (${pct(tot.region.buffer)})` : 'buffer'), stat(m(tot.after), 'after tax and buffer', tot.after < 0 ? 'bad' : '')),
      h('p', { class: 'small muted bu-note' }, `Money in is what clients paid, before the tax charged to them${tot.clientTax > 0 ? ` (${m(tot.clientTax)} of VAT or sales tax, which is not the team’s, is left out)` : ''}. ${T.NOT_ADVICE}`),
      Object.keys(tot.apart).length ? h('p', { class: 'small tb-apart', role: 'note' }, `Kept apart, with no exchange rate typed in: ${Object.entries(tot.apart).map(([c, n]) => m(n, c)).join(', ')}. ${admin ? 'Type a rate in Finance settings to count them.' : 'An admin can type a rate in to count them.'}`) : null,
      h('div', { class: 'stats bu-owed' }, stat(m(tot.owed.unpaid), 'invoiced, unpaid'), stat(m(tot.owed.overdue), 'overdue', tot.owed.overdue ? 'bad' : ''), stat(m(tot.owed.quoted), 'quoted, awaiting')),
      slot,
      twirl('overview', 'Company overview', periodName, overviewBlock(t, span, tot, o)),
      twirl('shoots', 'Shoots: budget against actual', periodName, shootsBlock(t, span, o)),
      twirl('team', 'Cost of the team', periodName, teamBlock(t, span, o)),
      twirl('groups', 'Projects, clients and departments', periodName, groupsBlock(t, span, o)),
      twirl('forecast', 'Forecast', 'From confirmed bookings', forecastBlock(t, o)),
      twirl('overheads', 'Team overheads', 'Plan, seats, storage and software', overheadsBlock(t, o)),
      twirl('pay', 'Pay', 'Salaries, retainers and payroll extras', payBlock(t)),
      twirl('whatif', 'What if…', 'Try a change', whatIfBlock(t, span, o)),
      twirl('reports', 'Reports for the accountant', periodName, reportsBlock(t, span, o))));
    cardsInto(t, slot, { span, period: S.period, money });
  },
};
function cardsInto(t, el, ctx) {
  for (const fn of CARDS) { const box = h('div'); el.append(box); try { fn(t, box, ctx); } catch (e) { console.warn('org:', e); } }
  try { window.dispatchEvent(new CustomEvent('tb-cards', { detail: { team: t, el, ctx } })); } catch { /* no events here */ }
  // The managers' cards (js/org/tb-cards.js), for those with Money, in a place of their own: the shell's 'tb-cards' hook
  // draws them once for each draw of the section and lets the last draw's go.
  if (ctx.money && typeof window.logiHook === 'function') { const box = h('div', { class: 'tb-mgr stack' }); el.append(box); try { window.logiHook('tb-cards', box); } catch (e) { console.warn('org:', e); } }
}
// The personal Budget's stylesheet, for the folds, figures and bars the two sections share.
function budgetCss() {
  if (document.querySelector('link[data-css="budget"]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('../pages/budget.css', import.meta.url).href, 'data-css': 'budget' }));
}
// Drawn again when the team's records or this member's pages change, while the section shows.
let watching = null;
function watch() {
  const t = teamOf(); if (!t || watching === t) return; watching = t;
  t.on('change', () => { if (S.root && S.root.isConnected && !S.root.closest('[hidden]')) redraw(); });
}
const render0 = page.render; page.render = root => { render0(root); watch(); };

/* ------------------------------------------------ overview ------------------------------------------------ */
function overviewBlock(t, span, tot, o) {
  const y = span && S.period === 'year' ? S.year : Number(todayISO().slice(0, 4)), g = T.totals(db(), { from: `${y}-01-01`, to: `${y}-12-31` }, 'month', o).groups;
  const top = Math.max(1, ...g.map(r => Math.max(r.income, r.costs)));
  const sum = (label, v, sign = '−', cls = '') => h('div', { class: 'bu-row ' + cls }, h('span', null, label), h('b', null, `${sign} ${v}`));
  return [h('div', { class: 'bu-sum' }, sum('Money in', bagText(tot.income), ''), sum('Shoot costs', bagText(tot.jobs)), sum('Crew days', bagText(tot.crew)), sum('Pay', bagText(tot.pay)), sum('Running costs', bagText(tot.running)),
    sum('Profit', m(tot.profit), '', 'bu-total' + (tot.profit < 0 ? ' bad' : '')), sum(tot.region ? `Tax set aside (${pct(tot.region.rate)})` : 'Tax set aside', m(tot.tax)), sum(tot.region ? `Buffer (${pct(tot.region.buffer)})` : 'Buffer', m(tot.buffer)),
    sum('After tax and buffer', m(tot.after), '', 'bu-total' + (tot.after < 0 ? ' bad' : ''))),
  h('h4', null, `Profit by month, ${y}`),
  h('ul', { class: 'bu-chart', 'aria-label': `Money in and costs by month, ${y}` }, g.map(r => h('li', { class: 'bu-month' }, h('span', { class: 'bu-mname' }, monthName(r.key)),
    h('span', { class: 'bu-bars', 'aria-hidden': 'true' }, h('span', { class: 'bu-bar in', style: `width:${Math.round(r.income / top * 100)}%` }), h('span', { class: 'bu-bar out', style: `width:${Math.round(r.costs / top * 100)}%` })),
    h('span', { class: 'bu-mfig small' }, `${m(r.income)} in · ${m(r.costs)} costs · ${m(r.profit)} profit`)))),
  h('p', { class: 'small bu-legend' }, h('span', { class: 'bu-key in', 'aria-hidden': 'true' }), ' money in ', h('span', { class: 'bu-key out', 'aria-hidden': 'true' }), ' costs')];
}

/* ------------------------------------------------ shoots ------------------------------------------------ */
function shootLine(s) {
  const b = s.booking, cur = s.currency;
  return h('li', { class: 'tb-shoot' + (s.over ? ' bad' : ''), 'data-booking': b.id },
    h('button', { class: 'bu-tap', type: 'button', onclick: () => openBooking(b.id), 'aria-label': `${b.title || 'A shoot'}: open the booking` },
      h('strong', null, b.title || 'A shoot', b.date ? h('span', { class: 'muted small' }, ' · ' + fmtShort(b.date)) : null),
      h('span', { class: 'small' }, `Budgeted ${m(s.budgeted, cur)}${s.contPct ? ` (with ${pct(s.contPct)} contingency)` : ''} · forecast ${m(s.forecast, cur)} · spent ${m(s.actual, cur)}${s.used != null ? ` · ${s.used}% of budget` : ''}`),
      s.over ? h('span', { class: 'small bu-bad' }, `Over budget by ${m(s.forecast - s.budgeted, cur)}.`) : null,
      h('span', { class: 'small' }, s.margin == null ? (s.income ? `Quoted in ${T.settingsOf(db()).base}; type an exchange rate for ${cur} to see the margin.` : 'No quote yet.') : `Margin ${m(s.margin, cur)}, after tax ${m(s.tax, cur)} and buffer ${m(s.buffer, cur)}: ${m(s.after, cur)}${s.pct != null ? ` (${s.pct}%)` : ''}`)));
}
function shootsBlock(t, span, o) {
  const list = (db().bookings || []).filter(b => b && !b.practice && b.status !== 'Cancelled' && (!span || (b.date >= span.from && b.date <= span.to)) && (b.quote || (b.budget && (b.budget.lines || []).length) || (b.crew || []).length)).map(b => T.shootBudget(db(), b, o)).sort((a, b) => String(b.booking.date).localeCompare(String(a.booking.date)));
  if (!list.length) return h('p', { class: 'muted small' }, 'Shoots with a quote, a budget or crew show here: what each was budgeted, what it is forecast to cost and has cost so far, and the margin left after tax and the buffer. Open a booking to plan its budget.');
  const over = list.filter(s => s.over).length;
  return [over ? h('p', { class: 'small bu-bad' }, `${over} shoot${over === 1 ? ' is' : 's are'} forecast over budget.`) : null, h('ul', { class: 'bu-jobs tb-shoots' }, list.map(shootLine))];
}

/* ------------------------------------------------ the cost of the team ------------------------------------------------ */
function teamBlock(t, span, o) {
  const c = T.teamCost(db(), span, o);
  if (!c.people.length && !c.running.v && !Object.keys(c.running.apart).length) return h('p', { class: 'muted small' }, 'Crew booked on shoots (their day rate, or the rate card’s for their role, times the days booked) and the pay an admin types in show here, with the running costs alongside.');
  const row = (a, b, cls = '') => h('div', { class: 'bu-row ' + cls }, h('span', null, a), h('b', null, b));
  return [h('div', { class: 'bu-sum' }, row(`Crew days (${c.days} booked)`, bagText(c.crew)), row('Pay', bagText(c.pay)), row('Cost of the team', bagText(c.total), 'bu-total'), row('Running costs, alongside', bagText(c.running))),
    h('h4', null, 'By person'), h('ul', { class: 'bu-review tb-people' }, c.people.map(p => h('li', null, h('strong', null, p.name), ' ', h('span', { class: 'small' }, `${p.days} day${p.days === 1 ? '' : 's'} booked · days ${bagText(p.dayCost)} · pay ${bagText(p.pay)} · ${bagText(p.total)}`)))),
    c.shoots.length ? [h('h4', null, 'By shoot'), h('ul', { class: 'bu-review' }, c.shoots.map(s => h('li', null, h('strong', null, s.booking.title || 'A shoot'), ' ', h('span', { class: 'small' }, `${s.days} crew day${s.days === 1 ? '' : 's'} · ${bagText(s.cost)}`))))] : null,
    c.months.length ? [h('h4', null, 'By month'), h('ul', { class: 'bu-review' }, c.months.map(x => h('li', null, h('strong', null, monthName(x.month)), ' ', h('span', { class: 'small' }, `crew ${bagText(x.crew)} · pay ${bagText(x.pay)} · running ${bagText(x.running)}`))))] : null,
    h('p', { class: 'small muted' }, 'Someone on a salary or retainer is not costed by the day as well. A person with a line on a shoot’s budget costs what that line says.')];
}

/* ------------------------------------------------ projects, clients, departments ------------------------------------------------ */
function groupsBlock(t, span, o) {
  const by = ['project', 'client', 'dept'].includes(S.by) ? S.by : 'project', tot = T.totals(db(), span, by, o);
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Totals by' }, [['project', 'Projects'], ['client', 'Clients'], ['dept', 'Departments']].map(([k, l]) => h('button', { type: 'button', class: by === k ? 'on' : '', 'aria-pressed': String(by === k), onclick: () => { S.by = k; S.open.add('groups'); redraw(); } }, l)));
  return [seg, tot.groups.length ? h('ul', { class: 'bu-review tb-groups' }, tot.groups.map(g => h('li', { 'data-group': g.key },
    h('strong', null, g.name), h('div', { class: 'small' }, `Money in ${m(g.income)} · costs ${m(g.costs)} · profit ${m(g.profit)}`),
    g.shoots ? h('div', { class: 'small muted' }, `${g.shoots} shoot${g.shoots === 1 ? '' : 's'}: budgeted ${m(g.budgeted)} · forecast ${m(g.forecast)} · quoted or invoiced ${m(g.quoted)} · margin ${m(g.margin)}`) : null)))
    : h('p', { class: 'muted small' }, 'Nothing in this period yet.'),
  by === 'client' ? h('p', { class: 'small muted' }, 'Pay and running costs belong to no client: they are in the company’s total.') : null];
}

/* ------------------------------------------------ forecast ------------------------------------------------ */
function forecastBlock(t, o) {
  const fc = T.forecast(db(), { ...o, months: 6 });
  return [h('ul', { class: 'bu-review tb-forecast' }, fc.months.map(r => h('li', null, h('strong', null, monthName(r.month)), ' ',
    h('span', { class: 'small' + (r.left < 0 ? ' bu-bad' : '') }, `${r.count} confirmed shoot${r.count === 1 ? '' : 's'} · ${m(r.income)} in · ${m(r.costs)} out (shoots ${m(r.shoots)}, pay ${m(r.pay)}, running ${m(r.running)}) · ${m(r.left)} left${Object.keys(r.apart).length ? ` · apart: ${Object.entries(r.apart).map(([c, n]) => m(n, c)).join(', ')}` : ''}`)))),
  h('p', { class: 'small' }, `The next six months: ${m(fc.income)} in, ${m(fc.costs)} out, ${m(fc.left)} left.`),
  h('p', { class: 'small muted' }, 'From bookings at Confirmed or later: the invoice before tax, else the quote; each shoot’s forecast cost still to pay; pay and running costs from today.')];
}

/* ------------------------------------------------ overheads and pay ------------------------------------------------ */
const EVERY_WORDS = { week: 'a week', month: 'a month', year: 'a year', once: 'once' };
const TYPE_WORDS = { salary: 'Salary', retainer: 'Retainer', extra: 'Payroll extra', overhead: 'Running cost' };
function payRow(t, p) {
  const admin = mayAdmin(t) && t.budgetReady !== false && !p.auto, region = p.region && TR.region(p.region) ? T.taxFor(db(), p.region, 'income') : null;
  const words = [`${m(p.amount, p.currency)} ${EVERY_WORDS[p.every] || ''}`, p.cat, p.from && `from ${fmtShort(p.from)}`, p.to && `until ${fmtShort(p.to)}`, region && `tax region ${region.name} (${pct(region.rate)})`, p.auto && 'from the team’s subscription, before any tax'].filter(Boolean).join(' · ');
  return h('li', { class: 'tb-pay', 'data-pay': p.id }, admin
    ? h('button', { class: 'bu-tap', type: 'button', onclick: () => editPay(t, p), 'aria-label': `Change ${TYPE_WORDS[p.type] || 'cost'}: ${p.name}` }, h('strong', null, p.name), h('span', { class: 'small' }, `${TYPE_WORDS[p.type] || ''} · ${words}`))
    : h('div', null, h('strong', null, p.name), h('div', { class: 'small' }, `${TYPE_WORDS[p.type] || ''} · ${words}`)));
}
function overheadsBlock(t, o) {
  const list = T.overheads(db(), o.billing), f = T.settingsOf(db()), yearly = T.bag(); for (const p of list) T.add(yearly, f, p.yearly, p.currency);
  return [list.length ? h('ul', { class: 'bu-review tb-overheads' }, list.map(p => payRow(t, p))) : h('p', { class: 'muted small' }, 'The team’s own Vdex plan, its extra seats and storage show here once paid for, with the software and other running costs an admin types in.'),
    list.length ? h('p', { class: 'small' }, `A year: ${bagText(yearly)}; a month: ${bagText({ v: Math.round(yearly.v / 12 * 100) / 100, apart: Object.fromEntries(Object.entries(yearly.apart).map(([c, n]) => [c, Math.round(n / 12 * 100) / 100])) })}.`) : null,
    h('p', { class: 'small muted' }, 'Vdex for Organisations: $1,000 a year for the admin and 10 seats, each extra seat $100 a year; extra storage 50 GB $50, 200 GB $200 or 1,000 GB $2,000 a year (US dollars, before any tax).'),
    mayAdmin(t) && t.budgetReady !== false ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editPay(t, null, 'overhead') }, '+ Running cost')) : null];
}
function payBlock(t) {
  const list = (db().teamPay || []).filter(p => p && p.type !== 'overhead').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return [list.length ? h('ul', { class: 'bu-review' }, list.map(p => payRow(t, p))) : h('p', { class: 'muted small' }, 'Salaries, retainers and payroll extras (employer’s pension or insurance, say) an admin types in. Someone on a salary or retainer is not costed by the day on shoots as well.'),
    mayAdmin(t) && t.budgetReady !== false ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editPay(t, null, 'salary') }, '+ Pay')) : null];
}
// Add or change a salary, retainer, payroll extra or running cost (an admin, with Money, once every device reads them).
export function editPay(t, p, type = 'salary') {
  if (!mayAdmin(t) || t.budgetReady === false) { toast('Only an admin of the team can type in pay and running costs.'); return; }
  const crew = (db().crew || []).filter(c => c && c.id).sort((a, b) => String(a.name).localeCompare(String(b.name))), depts = t.depts ? t.depts() : [], projects = (db().projects || []).filter(x => x && x.id);
  openForm({
    title: p ? `Change ${p.name}` : 'Pay or running cost',
    values: p || { type, name: '', amount: '', every: type === 'overhead' ? 'year' : 'month', from: todayISO(), to: '', currency: '', crewId: '', region: '', dept: '', projectId: '', cat: '', note: '' },
    fields: [
      { key: 'type', label: 'What it is', type: 'select', options: TBUDGET.pay.map(k => [k, TYPE_WORDS[k]]) },
      { key: 'name', label: 'Name', required: true, placeholder: 'A person, or the software or service' },
      { key: 'crewId', label: 'The person (for a salary, retainer or extra)', type: 'select', options: [['', 'Nobody in Crew'], ...crew.map(c => [c.id, c.name])], missing: 'Someone no longer in Crew' },
      { key: 'amount', label: 'Amount', type: 'number', required: true, hint: 'Before any tax.' },
      { key: 'every', label: 'How often', type: 'select', options: TBUDGET.every.map(k => [k, k === 'once' ? 'Once' : 'Every ' + k]) },
      { key: 'currency', label: 'Currency', placeholder: T.settingsOf(db()).base, hint: 'Leave blank for the team’s own. Another one counts only through an exchange rate in Finance settings.' },
      { key: 'from', label: 'From', type: 'date' },
      { key: 'to', label: 'Until', type: 'date', hint: 'Leave blank while it goes on.' },
      { key: 'region', label: 'Their tax region', type: 'select', options: regionOptions('Not chosen') },
      depts.length && { key: 'dept', label: 'Department', type: 'select', options: [['', 'None'], ...depts.map(d => [d.id, d.name])] },
      projects.length && { key: 'projectId', label: 'Project', type: 'select', options: [['', 'None'], ...projects.map(x => [x.id, x.name])] },
      { key: 'cat', label: 'Category', placeholder: 'e.g. Software, Rent, Payroll' },
      { key: 'note', label: 'Note', type: 'textarea' },
    ].filter(Boolean),
    validate: v => (v.amount === '' || !(Number(v.amount) >= 0) ? no('amount', 'Type an amount.') : v.to && v.from && v.to < v.from ? no('to', 'The end is before the start.') : null),
    onSave: v => store.update(d => { d.teamPay = Array.isArray(d.teamPay) ? d.teamPay : []; const rec = { ...(p || {}), ...v, id: (p && p.id) || uid(), name: String(v.name).trim().slice(0, TBUDGET.name), amount: Number(v.amount), updatedAt: Date.now() }; for (const k of ['crewId', 'dept', 'projectId']) if (!rec[k]) rec[k] = null; const i = d.teamPay.findIndex(x => x.id === rec.id); if (i >= 0) d.teamPay[i] = rec; else d.teamPay.push(rec); }),
    onDelete: p ? () => store.update(d => { d.teamPay = (d.teamPay || []).filter(x => x.id !== p.id); }) : null,
  });
}

/* ------------------------------------------------ finance settings ------------------------------------------------ */
// The team's region, the buffer, whether a state's federal rate is counted, the admins' own rates for any region, and
// the exchange rates: billing:main `tfin`, under the Money key, written by an admin.
export function settingsSheet(t) {
  if (!mayAdmin(t)) { toast('Only an admin of the team, with Money, changes the finance settings.'); return; }
  const tf = (db().billing && db().billing.tfin) || {}, f = T.settingsOf(db());
  const over = Object.entries(f.over).map(([code, o]) => ({ code, income: o && o.income ? o.income.rate : '', sales: o && o.sales ? o.sales.rate : '', note: (o && ((o.income && o.income.note) || (o.sales && o.sales.note))) || '' }));
  const fx = Object.entries(f.fx).map(([cur, rate]) => ({ cur, rate }));
  openForm({
    title: 'Finance settings',
    values: { region: f.region, buffer: f.buffer, fed: f.fed ? 'yes' : 'no', over, fx },
    fields: [
      { key: 'region', label: 'The team’s tax region', type: 'select', options: regionOptions('Not chosen'), hint: 'For the tax to set aside, and the VAT, GST or sales tax suggested on quotes and invoices. A shoot can have a region of its own.' },
      { key: 'buffer', label: 'Buffer (percentage points)', type: 'number', hint: `Added to the income rate on a line of its own, as the team’s own extra set-aside. Never added to a client’s bill. ${TBUDGET.buffer} unless you change it; 0 to ${TBUDGET.bufferMax}.` },
      { key: 'fed', label: 'For a US state or a Canadian province', type: 'select', options: [['yes', 'Add the federal rate to the state’s or province’s'], ['no', 'The state’s or province’s rate alone']] },
      { key: 'over', label: 'Our own rates (any region)', type: 'rows', columns: [{ key: 'code', label: 'Region code, e.g. GB, US-CA, DE' }, { key: 'income', label: 'Income %', type: 'number' }, { key: 'sales', label: 'VAT or sales tax %', type: 'number' }, { key: 'note', label: 'Why (e.g. our accountant’s rate)' }], hint: `A rate keeps the date it was set until it is changed: ${over.map(x => { const o = f.over[x.code] || {}; return [o.income && `${x.code} income ${o.income.effective || 'undated'}`, o.sales && `${x.code} sales ${o.sales.effective || 'undated'}`].filter(Boolean).join(', '); }).filter(Boolean).join('; ') || 'none set yet'}.` },
      { key: 'fx', label: 'Exchange rates', type: 'rows', columns: [{ key: 'cur', label: 'Currency, e.g. EUR' }, { key: 'rate', label: `Worth in ${f.base}`, type: 'number' }] },
    ],
    validate: v => {
      const b = v.buffer === '' ? TBUDGET.buffer : Number(v.buffer);
      if (!(b >= 0 && b <= TBUDGET.bufferMax)) return no('buffer', `The buffer is 0 to ${TBUDGET.bufferMax} points.`);
      const bad = (v.over || []).find(r => !TR.region(String(r.code || '').trim()));
      if (bad) return no('', `“${bad.code || ''}” is not a region Vdex knows. Use a code from the region list, e.g. GB, GB-SCT, US-CA, DE, CA-ON, AU.`);
      const badR = (v.over || []).find(r => [r.income, r.sales].some(x => x !== '' && x != null && !(Number(x) >= 0 && Number(x) <= 100)));
      if (badR) return no('', 'A rate is a percentage from 0 to 100.');
      const badF = (v.fx || []).find(r => !String(r.cur || '').trim() || !(Number(r.rate) > 0));
      if (badF) return no('', 'Each exchange rate needs a currency and an amount above 0.');
      return null;
    },
    onSave: v => {
      const now = Date.now(), overOut = {}, fxOut = {};
      // A rate that is not changed keeps its date (and its own note, unless the note is changed), so saving the buffer or an
      // exchange rate never makes an old rate look checked; a new or changed rate is dated today.
      for (const r of v.over || []) {
        const code = TR.region(String(r.code).trim()).code, was = f.over[code] || {}, shown = (over.find(x => x.code === code) || {}).note || '', note = String(r.note || '').slice(0, 500);
        const one = (x, k) => { if (x === '' || x == null) return null; const p = was[k]; if (p && p.rate === Number(x)) return { rate: p.rate, effective: p.effective || todayISO(), note: note === shown ? p.note || '' : note }; return { rate: Number(x), effective: todayISO(), note }; };
        overOut[code] = { income: one(r.income, 'income'), sales: one(r.sales, 'sales') };
      }
      for (const r of v.fx || []) fxOut[T.curCode(r.cur)] = Number(r.rate);
      store.update(d => { d.billing = { ...(d.billing || {}), tfin: { ...tf, region: v.region || '', buffer: v.buffer === '' ? TBUDGET.buffer : Number(v.buffer), fed: v.fed !== 'no', over: overOut, fx: fxOut, updatedAt: now }, updatedAt: now }; });
      toast('Finance settings saved');
    },
  });
}

/* ------------------------------------------------ what if ------------------------------------------------ */
function whatIfBlock(t, span, o) {
  const out = h('div', { class: 'bu-sum tb-whatif-out', role: 'status', 'aria-live': 'polite' });
  const fields = [['prices', 'What clients pay (% change)'], ['rates', 'Crew day rates (% change)'], ['pay', 'Pay (% change)'], ['shoots', 'More shoots'], ['shootIncome', 'Each one brings in'], ['shootCost', 'Each one costs'], ['running', 'More running costs a month'], ['buffer', 'Buffer (points)']];
  const show = () => {
    const r = T.whatIf(db(), span, S.w, o), row = (a, x, y) => h('div', { class: 'bu-row' }, h('span', null, a), h('b', null, `${x} → ${y}`));
    out.replaceChildren(row('Money in', m(r.now.income.v), m(r.then.income)), row('Costs', m(r.now.costs.v), m(r.then.costs)), row('Profit', m(r.now.profit), m(r.then.profit)), row('Tax and buffer', m(r.now.tax + r.now.buffer), m(r.then.tax + r.then.buffer)),
      h('div', { class: 'bu-row bu-total' + (r.change < 0 ? ' bad' : '') }, h('span', null, 'After tax and buffer'), h('b', null, `${m(r.now.after)} → ${m(r.then.after)} (${r.change >= 0 ? '+' : '−'}${m(Math.abs(r.change))})`)));
  };
  const inputs = fields.map(([k, label]) => { const id = 'tb-wi-' + k, i = h('input', { id, type: 'number', step: 'any', inputMode: 'decimal', value: S.w[k] ?? '', oninput: e => { S.w[k] = e.target.value; show(); } }); return h('div', { class: 'field' }, h('label', { for: id }, label), i); });
  show();
  return [h('p', { class: 'small' }, `The ${S.period === 'month' ? 'month' : S.period === 'year' ? 'year' : 'figures so far'} again with a change. Nothing is saved.`), h('div', { class: 'tb-whatif' }, inputs), out,
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { S.w = {}; S.open.add('whatif'); redraw(); } }, 'Start again')), h('p', { class: 'small muted' }, T.NOT_ADVICE)];
}

/* ------------------------------------------------ reports ------------------------------------------------ */
const cellText = v => (typeof v === 'number' ? m(v) : String(v ?? ''));
const isCount = (rep, i) => rep.head[i] === 'Days booked' || rep.head[i] === 'Quantity';
function table(rep) {
  const td = (v, i) => h('td', { class: typeof v === 'number' ? 'num' : '' }, typeof v === 'number' && isCount(rep, i) ? String(v) : cellText(v));
  return h('div', { class: 'tb-table-wrap', role: 'region', 'aria-label': rep.title, tabindex: '0' }, h('table', { class: 'org-rep-table tb-table' },
    h('thead', null, h('tr', null, rep.head.map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, rep.rows.map(r => h('tr', null, r.map((v, i) => (i === 0 ? h('th', { scope: 'row' }, String(v)) : td(v, i)))))),
    rep.foot.length ? h('tfoot', null, rep.foot.map(r => h('tr', null, r.map((v, i) => (i === 0 ? h('th', { scope: 'row' }, String(v)) : td(v, i)))))) : null));
}
function reportsBlock(t, span, o) {
  const kind = T.REPORTS.some(r => r[0] === S.report) ? S.report : 'month', rep = T.report(db(), kind, span, o);
  const pick = h('label', { class: 'bu-year' }, h('span', null, 'Report '), h('select', { 'aria-label': 'Report', 'data-tb': 'report', onchange: e => { S.report = e.target.value; S.open.add('reports'); redraw(); } }, T.REPORTS.map(([k, l]) => h('option', { value: k, selected: k === kind }, l))));
  return [pick, table(rep), ...rep.notes.map(n => h('p', { class: 'small muted' }, n)),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-tb': 'csv', onclick: () => saveCsv(t, kind, span, o) }, icon('download'), ' Spreadsheet (CSV)'), h('button', { class: 'btn ghost small', type: 'button', 'data-tb': 'print', onclick: () => print(t, kind, span, o) }, icon('print'), ' Print'))];
}
const spanWords = span => (span ? `${fmtShort(span.from)} to ${fmtShort(span.to)}` : 'All time');
export async function saveCsv(t, kind, span, o = opts(t)) {
  if (!t || !t.can('money')) return false;
  const { saveOrShare, csvCell, csvText } = await import('../backup.js');
  const rep = T.report(db(), kind, span, o), ok = await saveOrShare(T.reportCsv({ ...rep, title: `${rep.title}, ${spanWords(span)}` }, { cell: csvCell, text: csvText }, T.settingsOf(db())), `vdex-team-${kind}-${todayISO()}.csv`, 'text/csv');
  if (ok) toast('Spreadsheet saved');
  return ok;
}
export async function print(t, kind, span, o = opts(t)) {
  if (!t || !t.can('money')) return;
  const rep = T.report(db(), kind, span, o), { printElement } = await import('../callsheet.js');
  printElement(h('div', { class: 'org-rep-paper' }, h('h1', null, rep.title), h('p', null, [t.name, spanWords(span), `Amounts in ${T.settingsOf(db()).base}`].filter(Boolean).join(' · ')), table(rep), ...rep.notes.map(n => h('p', null, n))));
}

/* ------------------------------------------------ a shoot's budget on its booking ------------------------------------------------ */
// The booking page's Team Budget card (js/org/shell.js 'booking' hook), with Money: the shoot's region, contingency,
// department and currency, its budget against actuals and its margin after tax and buffer. → an element, or null.
export function bookingCard(t, b) {
  if (!t || !t.can('money') || !b) return null;
  css('tbudget'); budgetCss();
  const s = T.shootBudget(db(), b, opts(t)), cur = s.currency, edit = t.can('edit') !== false;
  const row = (a, x, cls = '') => h('div', { class: 'bu-row ' + cls }, h('span', null, a), h('b', null, x));
  return h('section', { class: 'block tb-booking', id: 'bk-tbudget', 'aria-labelledby': 'tb-bk-h' }, h('h3', { id: 'tb-bk-h' }, 'Shoot budget'),
    h('div', { class: 'card stack' },
      h('div', { class: 'bu-sum' }, row(`Budgeted${s.contPct ? ` (with ${pct(s.contPct)} contingency)` : ''}`, m(s.budgeted, cur)), row('Forecast cost', m(s.forecast, cur), s.over ? 'bad' : ''), row('Spent so far', m(s.actual, cur)),
        s.crew.some(p => p.cost) ? row('Of which crew with no line of their own', m(s.crewCost, cur)) : null,
        s.margin != null ? [row('Margin', m(s.margin, cur)), row(s.region ? `Tax set aside (${s.region.name}, ${pct(s.region.rate)})` : 'Tax set aside', m(s.tax, cur)), row(s.region ? `Buffer (${pct(s.region.buffer)})` : 'Buffer', m(s.buffer, cur)), row('After tax and buffer', m(s.after, cur), 'bu-total' + (s.after < 0 ? ' bad' : ''))] : h('p', { class: 'small muted' }, s.income ? `The quote is in ${T.settingsOf(db()).base}: type an exchange rate for ${cur} in Finance settings to see the margin.` : 'No quote yet: the margin shows once there is one.')),
      s.over ? h('p', { class: 'small bu-bad', role: 'note' }, `Forecast over budget by ${m(s.forecast - s.budgeted, cur)}.`) : null,
      s.region && s.region.stale ? h('p', { class: 'warn small', role: 'note' }, staleWords(s.region)) : null,
      s.sales ? h('p', { class: 'small muted' }, `Suggested on new quotes and invoices: ${s.sales.label === 'No sales tax' ? 'no sales tax' : `${s.sales.label} ${pct(s.sales.rate)}`} (${s.sales.name}), the real rate: the buffer is never on a client’s bill.`) : null,
      edit ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-tb': 'shoot', onclick: () => shootSheet(t, b) }, 'Region, contingency and currency')) : null));
}
export function shootSheet(t, b) {
  const bud = (b.budget && typeof b.budget === 'object') ? b.budget : {}, depts = t.depts ? t.depts() : [], f = T.settingsOf(db());
  openForm({
    title: 'Shoot budget',
    values: { region: bud.region || '', contingency: bud.contingency ?? '', dept: bud.dept || '', currency: bud.currency || '' },
    fields: [
      { key: 'region', label: 'Tax region of this shoot', type: 'select', options: regionOptions(f.region ? `The team’s (${regionName(f.region)})` : 'The team’s (not chosen yet)') },
      { key: 'contingency', label: 'Contingency (%)', type: 'number', hint: 'Added to the plan for what nobody saw coming.' },
      depts.length && { key: 'dept', label: 'Department', type: 'select', options: [['', 'None'], ...depts.map(d => [d.id, d.name])] },
      { key: 'currency', label: 'Currency of its budget', placeholder: f.base, hint: 'Leave blank for the team’s own.' },
    ].filter(Boolean),
    validate: v => (v.contingency !== '' && !(Number(v.contingency) >= 0 && Number(v.contingency) <= 100) ? no('contingency', 'Contingency is a percentage from 0 to 100.') : null),
    onSave: v => store.update(d => { const x = d.bookings.find(y => y.id === b.id); if (!x) return; const t0 = Date.now(); x.budget = { lines: [], ...(x.budget || {}), region: v.region || '', contingency: v.contingency === '' ? '' : Number(v.contingency), dept: v.dept || null, currency: v.currency ? T.curCode(v.currency) : '', updatedAt: t0 }; x.updatedAt = t0; }),
  });
}
