// The Budget section's sums (js/budget-calc.js), on a made-up freelancer's year: earnings are payments received
// (before the VAT charged to clients), with invoiced-unpaid, overdue and quoted alongside; spending is each job's
// actual costs plus business costs and mileage; the tax set aside is the person's own rate(s) on the profit; left
// over this month; gear plans and whether they fit the three-month average; profit by month; the most and least
// profitable jobs; categories against their limits; regular costs (and insurance premiums) with their monthly
// set-aside; the warnings and their off switches; the tax year; the year in review and the accountant's spreadsheet.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');

  const r = await page.evaluate(async () => {
    const C = await import('./js/budget-calc.js'), s = await import('./js/store.js');
    const NOW = '2026-12-13';
    const inv = (o) => ({ calc: 2, number: 'INV-1', date: '2026-12-01', status: 'Sent', taxRate: 20, lines: [{ desc: 'Shoot', qty: 1, price: 1000 }], payments: [], ...o });
    const d = { ...s.blankDb(),
      bookings: [
        // paid in full in December: 1200 with 20% VAT → 1000 earned, 200 VAT
        { id: 'b1', title: 'Wedding', client: 'Ann', date: '2026-11-20', status: 'Confirmed', invoice: inv({ status: 'Paid', paidAt: Date.parse('2026-12-05T12:00:00'), payments: [] }), quote: { calc: 2, status: 'Accepted', lines: [{ qty: 1, price: 1000 }] }, budget: { lines: [{ id: 'l1', cat: 'Crew', desc: 'Second shooter', qty: 1, rate: 300, actual: 250 }] } },
        // part paid in October (600 of 1200), the rest overdue
        { id: 'b2', title: 'Corporate', client: 'Bob Ltd', date: '2026-10-10', status: 'Confirmed', invoice: inv({ number: 'INV-2', date: '2026-10-10', due: '2026-11-01', payments: [{ id: 'p', date: '2026-10-15', amount: 600 }] }), quote: { calc: 2, status: 'Accepted', lines: [{ qty: 1, price: 1000 }] }, budget: { lines: [{ id: 'l2', cat: 'Equipment hire', desc: 'Lens', qty: 1, rate: 900, actual: '' }] } },
        // a quote awaiting an answer
        { id: 'b3', title: 'Music video', client: 'Cat', date: '2027-01-10', status: 'Enquiry', quote: { calc: 2, status: 'Sent', taxRate: 0, lines: [{ qty: 2, price: 500 }] } },
        // the practice job is never counted
        { id: 'bp', title: 'Practice', client: 'X', date: '2026-12-02', practice: true, invoice: inv({ status: 'Paid' }) },
      ],
      costs: [
        { id: 'c1', kind: 'cost', date: '2026-12-03', amount: 85, cat: 'Software & subscriptions', supplier: 'EditCo' },
        { id: 'c2', kind: 'mile', date: '2026-12-04', distance: 100, rate: 0.45, unit: 'mile', from: 'Home', to: 'Venue' },
        { id: 'c3', kind: 'cost', date: '2026-09-03', amount: 100, cat: 'Gear', supplier: 'Shop' },
        { id: 'c4', kind: 'cost', date: '2025-12-03', amount: 50, cat: 'Marketing' },
      ],
      gearPlans: [
        { id: 'g1', name: 'Drone', price: 1200, saved: 200, priority: 'High', by: '2027-05-20' }, // 1000 over 5 months → 200
        { id: 'g2', name: 'Lights', price: 300, saved: 0, priority: 'Low', monthly: 50 },
        { id: 'g3', name: 'Bag', price: 80, saved: 80, priority: 'Medium' },
        { id: 'g4', name: 'Old', price: 10, boughtAt: '2026-01-01' },
      ],
      regulars: [
        { id: 'r1', name: 'Editing suite', amount: 60, every: 'month', next: '2026-12-20', cat: 'Software & subscriptions', was: 55 },
        { id: 'r2', name: 'Lens service', amount: 120, every: 'year', next: '2027-03-01', cat: 'Gear' },
      ],
      insurance: [{ id: 'i1', type: 'Equipment', provider: 'Cover Co', premium: 240, renewal: '2027-02-01' }],
      finance: { taxRate: 20, taxRate2: 9, taxName2: 'NI', yearStart: 1, limits: { 'Software & subscriptions': 100, Gear: 500 }, suppliers: { editco: 'Software & subscriptions' } },
    };
    const F = C.settingsOf(d);
    const month = C.totals(d, C.monthSpan(NOW), F), year = C.totals(d, C.yearSpan(2026, F), F), all = C.totals(d, null, F);
    const o = C.owed(d, NOW), left = C.leftOver(d, NOW, F), aff = C.affordable(d, NOW, F), months = C.byMonth(d, 2026, F);
    const jobs = C.jobProfits(d, null), cats = C.categories(d, NOW, F), regs = C.regularsOf(d), warns = C.warnings(d, NOW, F);
    const warnsOff = C.warnings({ ...d, finance: { ...d.finance, warnLimits: false, warnRises: false } }, NOW);
    const seen = C.warnings({ ...d, regulars: [{ ...d.regulars[0], seenRise: 60 }] }, NOW, F);
    const uk = C.settingsOf({ finance: { yearStart: 4 } });
    const review = C.yearReview(d, 2026, F);
    const csv = C.yearCsv(d, 2026, { cell: v => '"' + String(v ?? '').replace(/"/g, '""') + '"', text: v => '"' + (/^[=+\-@]/.test(String(v ?? '')) ? "'" : '') + String(v ?? '') + '"' }, F);
    return {
      month: [month.earned, month.clientTax, month.costs, month.profit, month.tax, month.takeHome], year: [year.earned, year.costs, year.profit], all: [all.earned, all.costs],
      owed: o, left: [left.gear, left.left], aff: { avg: aff.avg, plans: aff.plans.map(p => [p.plan.id, p.monthly, p.fits, p.ready]) },
      dec: months.find(x => x.month === '2026-12'), oct: months.find(x => x.month === '2026-10'), nMonths: months.length,
      jobs: jobs.map(j => [j.booking.id, j.quoted, j.cost, j.margin, j.pct]),
      cats: cats.filter(c => c.spent || c.limit).map(c => [c.cat, c.spent, c.limit, c.pct]),
      regs: regs.map(x => [x.id, x.monthly]), regMonthly: C.regularMonthly(d),
      warns: warns.map(w => w.id), warnsOff: warnsOff.length, seen: seen.map(w => w.id),
      uk: [C.taxYearOf('2026-03-31', uk), C.taxYearOf('2026-04-01', uk), C.yearName(2026, uk), JSON.stringify(C.yearSpan(2026, uk)), C.monthsOf(2026, uk)[0], C.monthsOf(2026, uk)[11]],
      sup: [C.supplierCat(F, ' EditCo '), C.supplierCat(F, 'nobody')],
      review: { earned: review.earned, clients: review.clients, cats: review.cats.map(c => c.name), last: review.last },
      csv: csv.split('\r\n'), years: C.yearsWithData(d, F, NOW), noRate: C.setAside(1000, C.settingsOf({})), neg: C.setAside(-500, F),
    };
  });
  ok('earned this month is what clients paid, before the VAT charged to them (1200 paid → 1000 earned, 200 VAT left out); the practice job is not counted', r.month[0] === 1000 && r.month[1] === 200, r.month);
  ok('costs this month: the job’s actual cost on its booking’s date is not in December, the software and the 100-mile journey at 0.45 are', r.month[2] === 130, r.month);
  ok('profit, tax at the two rates (20% + 9%) and take-home this month', r.month[3] === 870 && r.month[4] === 252.3 && r.month[5] === 617.7, r.month);
  ok('the year: payments received on their dates (500 net of the October part payment), job costs from actuals only (the lens has no actual yet)', r.year[0] === 1500 && r.year[1] === 100 + 250 + 85 + 45 && r.year[2] === 1500 - 480, r.year);
  ok('all time includes the cost of the year before', r.all[1] === 530, r.all);
  ok('invoiced unpaid, overdue and quoted are shown alongside, as the Money overview counts them', r.owed.unpaid === 600 && r.owed.overdue === 600 && r.owed.quoted === 1000, r.owed);
  ok('left over this month = earned − costs − tax − gear savings (200 for the drone over 5 months + 50 for the lights)', r.left[0] === 250 && r.left[1] === 367.7, r.left);
  ok('gear plans by priority; the bag is saved in full; a bought one is out; each says whether it fits the 3-month average', r.aff.plans.map(p => p[0]).join() === 'g1,g3,g2' && r.aff.plans[0][1] === 200 && r.aff.plans[1][3] === true && r.aff.plans[1][2] === true, r.aff);
  ok('the 3-month average left over is of the last three full months (Sep–Nov): ((−100) + 500×0.71 + (−250)×1) / 3', Math.abs(r.aff.avg - Math.round((-100 + 500 - 145 - 250) / 3 * 100) / 100) < 0.02, r.aff);
  ok('profit by month: twelve months, each with earned, costs, tax and take-home', r.nMonths === 12 && r.dec.earned === 1000 && r.dec.costs === 130 && r.oct.earned === 500 && r.oct.costs === 0, { dec: r.dec, oct: r.oct });
  ok('most and least profitable jobs: the quote before tax against the actual cost (the estimate where no actual yet)', JSON.stringify(r.jobs) === JSON.stringify([['b1', 1000, 250, 750, 75], ['b2', 1000, 900, 100, 10], ['b3', 1000, 0, 1000, 100]].sort((a, b) => b[3] - a[3])), r.jobs);
  ok('spending categories this month against their monthly limits; mileage counts as Travel & mileage', JSON.stringify(r.cats) === JSON.stringify([['Gear', 0, 500, 0], ['Software & subscriptions', 85, 100, 85], ['Travel & mileage', 45, 0, null]]), r.cats);
  ok('regular costs with a monthly set-aside, the insurance premium among them, next due first', JSON.stringify(r.regs) === JSON.stringify([['r1', 60], ['ins:i1', 20], ['r2', 10]]) && r.regMonthly === 90, r.regs);
  ok('warnings: a category at 80% of its limit, and a regular cost that went up', r.warns.join() === 'limit:Software & subscriptions,rise:r1', r.warns);
  ok('…each can be switched off, and a price rise once seen is not shown again', r.warnsOff === 0 && r.seen.join() === 'limit:Software & subscriptions', r);
  ok('a tax year starting in April runs April to March and is named 2026–27', r.uk[0] === 2025 && r.uk[1] === 2026 && r.uk[2] === '2026–27' && r.uk[3] === '{"from":"2026-04-01","to":"2027-03-31"}' && r.uk[4] === '2026-04' && r.uk[5] === '2027-03', r.uk);
  ok('the category of a supplier is remembered (whatever the case and spaces)', r.sup[0] === 'Software & subscriptions' && r.sup[1] === '', r.sup);
  ok('year in review: earned, top clients, top cost categories, and the year before', r.review.earned === 1500 && r.review.clients[0].name === 'Ann' && r.review.clients[0].amount === 1000 && r.review.cats[0] === 'Crew' && r.review.last.costs === 50 && r.review.last.any, r.review);
  ok('the accountant’s spreadsheet has a header, income and cost rows, totals against last year and the planning-estimate words', /^﻿"Section","Date"/.test(r.csv[0]) && r.csv.some(l => /^"Income","2026-12-05","Wedding","","Ann","1000.00","200.00"/.test(l)) && r.csv.some(l => /^"Mileage","2026-12-04"/.test(l)) && r.csv.some(l => /^"Profit",.*"1020.00","-50.00"/.test(l)) && r.csv.some(l => /not tax advice/.test(l)), r.csv.join('\n'));
  ok('years with anything received or spent in them, newest first (a quote alone is neither)', JSON.stringify(r.years) === '[2026,2025]', r.years);
  ok('no rate typed: nothing set aside (never a rate worked out for you); a loss sets nothing aside', r.noRate === 0 && r.neg === 0, r);
  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
