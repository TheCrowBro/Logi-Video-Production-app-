// Team Budget's sums (js/org/tbudget.js; docs/organisations-design.md §15.17), on a made-up production company
// (tests/fixtures/tbudget-db.cjs): a region's tax from the built-in table with the team's buffer on a line of its own
// (never on a client's bill), a state with its federal rate, an admin's own rate, the 12-month warning; a shoot's budget
// against its actuals with its margin after tax and buffer; the cost of the team (day rates times booked days, a
// salaried person not costed twice, pay and running costs, the team's own plan, seats and storage); project and client
// totals; the forecast from confirmed bookings; what-if; the accountant's reports and spreadsheet; several currencies
// kept apart unless an exchange rate is typed in.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
const fixture = require('../fixtures/tbudget-db.cjs');

(async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    const sent = []; page.on('request', r => { if (!r.url().startsWith(URL)) sent.push(r.url()); });
    await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
    const R = await page.evaluate(async (db) => {
      const T = await import('./js/org/tbudget.js'), TR = await import('./js/org/tax-regions.js');
      const o = { now: '2026-12-14', billing: db.teamBilling, depts: db.depts }, nov = { from: '2026-11-01', to: '2026-11-30' };
      const with_ = tfin => ({ ...db, billing: { ...db.billing, tfin: { ...db.billing.tfin, ...tfin } } });
      const strip = s => { const { booking, ...x } = s; return x; };
      const out = {};
      out.inc = T.taxFor(db, '', 'income', o); out.sales = T.taxFor(db, '', 'sales', o); out.table = { gb: TR.rate('GB', 'income'), ca: TR.rate('US-CA', 'income'), us: TR.rate('US', 'income'), de: TR.rate('DE', 'sales') };
      out.ca = T.taxFor(db, 'US-CA', 'income', o); out.caNoFed = T.taxFor(with_({ fed: false }), 'US-CA', 'income', o); out.caSales = T.taxFor(db, 'US-CA', 'sales', o);
      out.buf5 = T.taxFor(with_({ buffer: 5 }), '', 'income', o); out.bufBad = T.taxFor(with_({ buffer: 99 }), '', 'income', o); out.buf0 = T.taxFor(with_({ buffer: 0 }), '', 'income', o); out.bufNone = T.taxFor({ ...db, billing: {} }, 'GB', 'income', o);
      out.over = T.taxFor(with_({ over: { GB: { income: { rate: 25, note: 'Our accountant' }, sales: { rate: 0 } } } }), '', 'income', o); out.overS = T.taxFor(with_({ over: { GB: { sales: { rate: 0 } } } }), '', 'sales', o);
      out.stale = ['2027-04-06', '2027-04-07'].map(now => T.taxFor(db, 'GB', 'income', { now }).stale); out.overStale = T.taxFor(with_({ over: { GB: { income: { rate: 25 } } } }), '', 'income', { now: '2030-01-01' }).stale;
      out.noRegion = T.taxFor({ ...db, billing: {} }, '', 'income', o); out.unknown = T.taxFor(db, 'XX', 'income', o);
      out.s1 = strip(T.shootBudget(db, db.bookings[0], o)); out.s2 = strip(T.shootBudget(db, db.bookings[1], o)); out.s2noFx = strip(T.shootBudget(with_({ fx: {} }), db.bookings[1], o));
      out.doc = [T.docTax(db, db.bookings[0]), T.docTax(db, db.bookings[1]), T.docTax(with_({ buffer: 7 }), db.bookings[0]), T.docTax({ ...db, billing: {} }, { budget: {} })];
      const tc = T.teamCost(db, nov, o); out.tc = { ...tc, shoots: tc.shoots.map(s => ({ id: s.booking.id, days: s.days, cost: s.cost })) };
      out.tcFx = T.teamCost(with_({ fx: { EUR: 0.85, USD: 0.8 } }), nov, o).running;
      out.plan = [T.planCosts(db.teamBilling).map(p => p.name + ':' + p.amount + p.currency).join('|'), T.planCosts({ state: 'trial' }).length, T.planCosts(null).length];
      out.over_ = T.overheads(db, db.teamBilling).map(p => p.name + ':' + p.yearly);
      out.tot = T.totals(db, nov, '', o);
      for (const by of ['month', 'project', 'client', 'dept', 'shoot']) out['g_' + by] = T.totals(db, { from: '2026-01-01', to: '2026-12-31' }, by, o);
      out.year = T.totals(db, { from: '2026-01-01', to: '2026-12-31' }, '', o);
      out.fc = T.forecast(db, { ...o, months: 3 });
      out.wi = T.whatIf(db, nov, { prices: 10, rates: -50, shoots: 2, shootIncome: 1000, shootCost: 300, buffer: 4 }, o);
      out.wi0 = T.whatIf(db, nov, {}, o);
      const csvCell = v => { const s = String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }, csvText = v => csvCell(/^[=+\-@\t\r]/.test(String(v)) ? "'" + v : v);
      out.reps = Object.fromEntries(T.REPORTS.map(([k]) => [k, T.report(db, k, { from: '2026-01-01', to: '2026-12-31' }, o)]));
      out.csv = T.reportCsv(out.reps.gear, { cell: csvCell, text: csvText }, T.settingsOf(db));
      out.taxCsv = T.reportCsv(out.reps.tax, { cell: csvCell, text: csvText }, T.settingsOf(db));
      out.cur = ['£', 'GBP', ' gbp', 'A$', '€'].map(T.curCode);
      out.days = [T.daysOf({ date: '2026-11-10', endDate: '2026-11-11' }), T.daysOf({ date: '2026-11-10' }), T.daysOf({ date: '2026-11-10', endDate: '2026-11-09' })];
      out.pay = [T.payIn({ amount: 1200, every: 'year', from: '2026-01-01' }, { from: '2026-01-01', to: '2026-12-31' }), T.payIn({ amount: 500, every: 'once', from: '2026-11-03' }, nov), T.payIn({ amount: 500, every: 'once', from: '2026-10-03' }, nov), T.payIn({ amount: 100, every: 'month', from: '2026-12-01' }, nov), T.payIn({ amount: 100, every: 'month', to: '2026-10-31' }, nov)];
      const dbA = { ...db, teamPay: [{ id: 'pa', type: 'salary', name: 'Old hand', amount: 1200, every: 'month', from: '2024-01-01', currency: 'GBP' }] };
      const tA = T.totals(dbA, null, 'month', o); out.all = { pay: T.teamCost(dbA, null, o).pay.v, tot: tA.pay.v, jan24: (tA.groups.find(g => g.key === '2024-01') || {}).costs, months: tA.groups.length, fix: T.teamCost(db, null, o).pay.v, fixYear: T.teamCost(db, { from: '2026-01-01', to: '2026-12-14' }, o).pay.v };
      out.qc = T.taxFor({ ...db, billing: { ...db.billing, tfin: { ...db.billing.tfin, region: 'CA-QC', fed: true } } }, '', 'income', o);
      return JSON.parse(JSON.stringify(out));
    }, fixture());
    const near = (a, b) => Math.abs(a - b) < 0.011;

    /* ---- region tax ---- */
    ok('the team\'s region gives its income planning rate from the built-in table, with the buffer on a line of its own (20% + 2 = 22%)', R.inc.code === 'GB' && R.inc.rate === R.table.gb && R.inc.buffer === 2 && R.inc.total === R.table.gb + 2 && R.inc.effective && R.inc.source.startsWith('https://www.gov.uk/'), R.inc);
    ok('what a client is charged is the real rate, VAT 20%, never with the buffer', R.sales.label === 'VAT' && R.sales.rate === 20 && R.sales.buffer === 0 && R.sales.total === 20, R.sales);
    ok('a US state adds the federal rate to its own (California 9.3% + federal), unless the admin turns that off', R.ca.rate === Math.round((R.table.ca + R.table.us) * 1e4) / 1e4 && R.ca.parent && R.ca.parent.code === 'US' && R.caNoFed.rate === R.table.ca && !R.caNoFed.parent, [R.ca.rate, R.caNoFed.rate]);
    ok('…and a state\'s sales tax is its own, with no buffer', R.caSales.rate === 7.25 && R.caSales.label === 'Sales tax' && R.caSales.total === 7.25);
    ok('an admin changes the buffer (5 points; 0 too); one out of reach, or none set, is the default 2', R.buf5.buffer === 5 && R.buf5.total === R.table.gb + 5 && R.buf0.buffer === 0 && R.bufBad.buffer === 2 && R.bufNone.buffer === 2);
    ok('an admin\'s own rate for a region stands in for the table\'s, said to be the team\'s, and is never old', R.over.rate === 25 && R.over.overridden && R.over.total === 27 && R.overS.rate === 0 && R.overS.overridden && R.overStale === false, [R.over, R.overS]);
    ok('a rate is old exactly 12 months after the date it is right for: on the day, not yet; the day after, yes', R.stale[0] === false && R.stale[1] === true, R.stale);
    ok('no region chosen, or one the table does not know: no rate (never a guess)', R.noRegion === null && R.unknown === null);

    /* ---- a shoot ---- */
    const s1 = R.s1;
    ok('a shoot\'s budget lines: planned (quantity × cost each) against actual, a line over its plan marked', s1.lines.length === 2 && s1.lines[0].planned === 800 && s1.lines[0].actual === 900 && s1.lines[0].over && !s1.lines[1].over, s1.lines);
    ok('…the crew booked with no line of their own are costed at their day rate × the days booked (a hired gaffer from the rate card: 300 × 2)', s1.crew.length === 2 && s1.crew.find(p => p.name === 'Lee').cost === 600 && s1.crewCost === 600, s1.crew);
    ok('…a person on a salary is not costed by the day as well', s1.crew.find(p => p.name === 'Kim').salaried && s1.crew.find(p => p.name === 'Kim').cost === 0);
    ok('…planned 2,400, with 10% contingency 240: budgeted 2,640; actual 1,900; forecast 2,500 (actuals where known)', s1.planned === 2400 && s1.contingency === 240 && s1.budgeted === 2640 && s1.actual === 1900 && s1.forecast === 2500 && s1.used === 95 && !s1.over, s1);
    ok('…income is the invoice before tax (5,000): margin 2,500, then tax at the region\'s rate and the buffer, each on its own', s1.income === 5000 && s1.margin === 2500 && near(s1.tax, 2500 * R.table.gb / 100) && near(s1.buffer, 50) && near(s1.after, 2500 - s1.tax - 50) && s1.pct === Math.round(s1.after / 5000 * 100), s1);
    ok('a shoot in euros is compared with its quote in pounds through the typed exchange rate (3,000 ÷ 0.85), in Germany at Germany\'s rate', R.s2.currency === 'EUR' && near(R.s2.incomeHere, 3529.41) && R.s2.region.code === 'DE' && near(R.s2.margin, 2529.41), R.s2);
    ok('…and with no exchange rate typed, no margin is made up', R.s2noFx.incomeHere === null && R.s2noFx.margin === null && R.s2noFx.after === null && R.s2noFx.pct === null, R.s2noFx);
    ok('a quote or invoice is offered the shoot\'s region\'s real VAT (Germany 19%), else the team\'s (UK 20%), never with the buffer', R.doc[0].values.taxRate === 20 && R.doc[0].values.taxLabel === 'VAT' && R.doc[1].values.taxRate === 19 && R.doc[2].values.taxRate === 20 && R.doc[3] === null, R.doc);

    /* ---- the cost of the team ---- */
    const tc = R.tc;
    ok('the cost of the team in November: the crew\'s days (Sam\'s line 1,000, Lee 600, Kim nothing more) = 1,600 over 6 days booked', tc.crew.v === 1600 && tc.days === 6 && tc.shoots.length === 1 && tc.shoots[0].id === 'b1', tc);
    ok('…a cancelled shoot costs nothing', !tc.shoots.some(s => s.id === 'b5'));
    ok('…pay: the salary and the payroll extra, pro rata for the 30 days (3,090 a month)', near(tc.pay.v, 3090 * 12 / 365 * 30) && near(tc.total.v, 1600 + tc.pay.v), tc.pay);
    ok('…by person: Kim\'s pay, Sam\'s and Lee\'s days', tc.people.map(p => p.name).join() === 'Kim,Sam,Lee' && tc.people[0].days === 2 && tc.people[0].dayCost.v === 0 && tc.people[1].dayCost.v === 1000 && tc.people[2].dayCost.v === 600, tc.people.map(p => [p.name, p.days, p.dayCost.v, p.pay.v]));
    ok('…by month', tc.months.length === 1 && tc.months[0].month === '2026-11' && tc.months[0].crew.v === 1600);
    ok('…running costs alongside, not in the total: the software in pounds; the plan and backup in dollars kept apart (no rate typed)', near(tc.running.v, 600 / 365 * 30) && near(tc.running.apart.USD, (1350 + 120) / 365 * 30) && !tc.total.apart.USD, tc.running);
    ok('…and counted in once a dollar rate is typed', near(R.tcFx.v, 600 / 365 * 30 + (1350 + 120) / 365 * 30 * 0.8) && !R.tcFx.apart.USD, R.tcFx);
    ok('the team\'s own subscription: the plan, its extra seats and storage, at their list prices, only while paid for', R.plan[0] === 'Vdex plan (admin and 10 seats):1000USD|3 extra seats:300USD|50 GB extra storage:50USD' && R.plan[1] === 0 && R.plan[2] === 0, R.plan);
    ok('team overheads: the plan, seats and storage with the typed running costs, a year each', R.over_.join('|') === 'Vdex plan (admin and 10 seats):1000|3 extra seats:300|50 GB extra storage:50|Editing software:600|Cloud backup:120', R.over_);

    /* ---- totals ---- */
    const t = R.tot;
    ok('November: money in is what clients paid, before the VAT (5,000; 1,000 of VAT left out)', t.income.v === 5000 && t.clientTax === 1000, t);
    ok('…costs: the shoot\'s own actuals (900, the crew\'s line counted once, with the crew), crew 1,600, pay and running costs', t.jobs.v === 900 && near(t.costs.v, 900 + 1600 + tc.pay.v + tc.running.v) && t.costs.apart.USD > 0, t.costs);
    ok('…a loss: nothing to set aside', t.profit < 0 && t.tax === 0 && t.buffer === 0 && near(t.after, t.profit));
    const y = R.year;
    ok('the year: tax and the buffer set aside from a profit, each on its line', y.income.v === 5000 && (y.profit <= 0 ? y.tax === 0 : near(y.tax, y.profit * R.table.gb / 100) && near(y.buffer, y.profit * 0.02)));
    const sumOf = g => Math.round(g.reduce((s, x) => s + x.costs, 0) * 100) / 100;
    for (const by of ['month', 'project', 'dept']) ok(`by ${by}: the groups add up to the year's costs and money in (to the penny each month)`, Math.abs(sumOf(R['g_' + by].groups) - y.costs.v) <= 0.06 && near(R['g_' + by].groups.reduce((s, x) => s + x.income, 0), y.income.v), [sumOf(R['g_' + by].groups), y.costs.v]);
    const pr = R.g_project.groups.find(g => g.key === 'pr1');
    ok('project totals: budgeted, spent, forecast and margin for the Harbour series (its payroll extra named for it)', pr && pr.name === 'Harbour series' && pr.income === 5000 && pr.budgeted === 2640 && pr.forecast === 2500 && pr.quoted === 5000 && pr.margin === 2500 && pr.shoots === 1 && near(pr.costs, 900 + 1600 + 90 * 12), pr);
    const cl = R.g_client.groups;
    ok('client totals: Ann Media\'s shoot with its money in; pay and running costs belong to no client', cl.find(g => g.key === 'Ann Media').income === 5000 && cl.find(g => g.key === 'Ann Media').costs === 2500 && !cl.some(g => g.key === ''), cl);
    ok('department totals: the documentary\'s shoot and its salary; the rest under no department', R.g_dept.groups.find(g => g.key === 'd1').name === 'Documentary' && R.g_dept.groups.some(g => g.key === ''), R.g_dept.groups.map(g => g.name));
    ok('shoot totals: each shoot by its title', R.g_shoot.groups.some(g => g.name === 'Harbour day one') && R.g_shoot.groups.some(g => g.name === 'Berlin interview'));
    ok('…a shoot in euros is converted for the totals at the typed rate', R.g_shoot.groups.find(g => g.name === 'Berlin interview').budgeted === 850);
    ok('the year by month: twelve months', R.g_month.groups.length === 12 && R.g_month.groups[10].key === '2026-11' && R.g_month.groups[10].income === 5000);

    /* ---- forecast ---- */
    ok('the forecast takes the confirmed bookings ahead: December\'s shoot (3,000 quoted; its 1,000 euros at 0.85) and February\'s (1,500; Jo 40 an hour for a 10-hour day)', R.fc.shoots === 2 && R.fc.months.length === 3 && R.fc.months[0].income === 3000 && R.fc.months[0].shoots === 850 && R.fc.months[2].income === 1500 && R.fc.months[2].shoots === 400, R.fc.months);
    ok('…not an enquiry, not a cancelled one; with pay and running costs month by month (from today), and what is left', R.fc.months[1].income === 0 && R.fc.months.every(m => m.pay > 0 && m.running > 0 && near(m.left, m.income - m.costs)) && near(R.fc.left, R.fc.income - R.fc.costs), R.fc);

    /* ---- what if ---- */
    ok('what if nothing changes: the same figures', near(R.wi0.then.after, R.wi0.now.after) && R.wi0.change === 0, R.wi0);
    ok('what if prices rise 10%, day rates halve and two more shoots come in: worked out, with the buffer an admin is trying', near(R.wi.then.income, 5000 * 1.1 + 2000) && near(R.wi.then.costs, 900 + 800 + tc.pay.v + tc.running.v + 600) && R.wi.then.region.buffer === 4 && near(R.wi.change, R.wi.then.after - R.wi.now.after), R.wi.then);

    /* ---- reports ---- */
    ok('every accountant\'s report is a table: P&L by month, project, client and department, tax reserve, cost of the team, equipment value', Object.values(R.reps).every(r => r && r.title && r.head.length && Array.isArray(r.rows)) && Object.keys(R.reps).join() === 'month,project,client,dept,tax,team,gear', Object.keys(R.reps));
    ok('…the tax reserve says it is a planning estimate, not tax advice, with the rate\'s date', R.reps.tax.notes.includes('A planning estimate, not tax advice.') && /Rate dated 2026-04-06/.test(R.reps.tax.notes.join(' ')) && R.reps.tax.rows.some(r => /Buffer: 2 percentage points/.test(r[0])), R.reps.tax);
    ok('…and says what it could not count (dollars with no rate)', /Not counted, with no exchange rate typed in: [\d.]+ USD/.test(R.reps.tax.notes.join(' ')));
    ok('…the equipment\'s value: each item\'s value times its quantity', R.reps.gear.foot[0][5] === 6100 && R.reps.gear.rows[0][5] === 6000);
    ok('the spreadsheet: a text cell that looks like a formula is written so a spreadsheet never runs it', R.csv.includes("'=HYPERLINK") && !/(^|,)=HYPERLINK/m.test(R.csv) && R.csv.startsWith('﻿'), R.csv.slice(0, 300));
    ok('…and names the currency', /Amounts in GBP/.test(R.taxCsv));
    ok('currencies by their sign or code alike', R.cur.join() === 'GBP,GBP,GBP,AUD,EUR', R.cur);
    ok('a shoot\'s days: from its date to its end date', R.days.join() === '2,1,1');
    ok('pay in a span: a year\'s salary over the year, a one-off on its date only, none before it starts or after it ends', near(R.pay[0], 1200) && R.pay[1] === 500 && R.pay[2] === 0 && R.pay[3] === 0 && R.pay[4] === 0, R.pay);
    ok('all time: a salary from January 2024 counts from its own start, not from this January (1,200 a month to 14 December 2026)', near(R.all.pay, 14400 / 365 * 1079) && near(R.all.tot, R.all.pay) && near(R.all.jan24, 14400 / 365 * 31) && R.all.months >= 36, R.all);
    ok('…and pay that starts this year is the same for all time as for the year so far', near(R.all.fix, R.all.fixYear), R.all);
    ok('Quebec: its own 19% with the federal rate after the abatement (20.5% x 0.835 = 17.12%), the federal part given as counted', R.qc.parent && R.qc.parent.share === 0.835 && near(R.qc.parent.part, 17.12) && near(R.qc.rate, 36.12) && near(R.qc.rate - R.qc.parent.part, 19), R.qc);
    ok('nothing went online: the rates are the built-in table\'s', sent.filter(u => !/open-meteo/.test(u)).length === 0, sent);
    ok('no page error', errors.length === 0, errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally { await browser.close(); }
})();
