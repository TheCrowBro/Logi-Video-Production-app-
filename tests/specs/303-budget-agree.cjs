// The Budget section's figures agree with each other and with what it lists: the year line under Profit by month is
// the year's own set-aside (the one the Year in review, the stats and the spreadsheet use); the most and least
// profitable jobs never list one job twice; a regular cost with a "how often" this version does not know still
// draws (as monthly); a second tax rate is shown by its name; a cost due on the 31st stays on the last day of each
// month; the Costs fold counts the costs it lists; and a limit warning can be put away for the month.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
  const form = key => page.locator(`.sheet form [data-key="${key}"]`);
  const save = async () => { await page.locator('.sheet form [type=submit]').click(); await sleep(300); };

  // The tax year starts this month: this month earns 1000, next month costs 1000. The year's profit is 0.
  await page.evaluate(async () => {
    const s = await import('./js/store.js'), C = await import('./js/budget-calc.js'), now = C.today(), next = C.addMonths(now.slice(0, 8) + '01', 1);
    const quote = price => ({ calc: 2, status: 'Accepted', taxRate: 0, lines: [{ qty: 1, price }] });
    s.update(d => {
      d.bookings.push({ id: 'e1', title: 'Paid job', client: 'Ann', date: now, status: 'Confirmed', invoice: { calc: 2, number: 'INV-1', date: now, status: 'Sent', taxRate: 0, lines: [{ desc: 'Shoot', qty: 1, price: 1000 }], payments: [{ id: 'p1', date: now, amount: 1000 }] },
        budget: { lines: [{ id: 'jl', cat: 'Crew', desc: 'Helper', qty: 1, rate: 0, actual: 0.01 }] } });
      for (const [i, p] of [100, 200, 300, 400].entries()) d.bookings.push({ id: 'j' + (i + 1), title: 'J' + (i + 1), client: 'C', date: now, status: 'Confirmed', quote: quote(p) });
      d.costs.push({ id: 'k1', kind: 'cost', date: next, amount: 1000, cat: 'Gear', supplier: 'Shop', updatedAt: Date.now() });
      d.costs.push({ id: 'k2', kind: 'cost', date: now, amount: 90, cat: 'Software & subscriptions', supplier: 'EditCo', updatedAt: Date.now() });
      d.costs.push({ id: 'k3', kind: 'mile', date: now, distance: 0.02, rate: 0.5, unit: 'mile', updatedAt: Date.now() });
      d.regulars.push({ id: 'w1', name: 'Weekly thing', amount: 10, every: 'week', next: '2027-01-05', cat: 'Other', updatedAt: Date.now() });
      d.regulars.push({ id: 'm31', name: 'Month end', amount: 5, every: 'month', next: '2026-01-31', cat: 'Other', updatedAt: Date.now() });
      d.finance = { taxRate: 16, taxRate2: 9, taxName2: 'National Insurance', yearStart: Number(now.slice(5, 7)), limits: { 'Software & subscriptions': 100 }, updatedAt: Date.now() };
    });
  });
  await page.evaluate(() => window.logiGo('budget'));
  await page.waitForSelector('.bu-page');
  await page.evaluate(() => document.querySelectorAll('#page details').forEach(d => { d.open = true; }));

  // 1. The year line and the Year in review.
  let r = await page.evaluate(() => ({ months: document.querySelector('#bu-months').innerText, review: document.querySelector('#bu-review').innerText }));
  const yearTax = (/The year: .*?, (\S+) set aside for tax/.exec(r.months) || [])[1], reviewTax = (/Set aside for tax: (\S+)/.exec(r.review) || [])[1];
  ok('Profit by month: the year\'s set-aside is the one the Year in review shows', !!yearTax && yearTax === reviewTax && yearTax === '$0.00', { yearTax, reviewTax });
  ok('…and the months\' own figures are said to be month by month', /month by month/i.test(r.months), r.months);

  // 2. Most and least profitable, never one job in both.
  r = await page.evaluate(() => { const ul = document.querySelectorAll('#bu-jobs .bu-jobs'); return [...ul].map(u => [...u.querySelectorAll('strong')].map(s => s.textContent)); });
  const most = r[0] || [], least = r[1] || [];
  ok('most and least profitable list different jobs (4 jobs: 3 most, 1 least)', most.length === 3 && least.length >= 1 && !least.some(j => most.includes(j)), r);

  // 3. A regular cost with an unknown "how often".
  r = await page.evaluate(() => [...document.querySelectorAll('#bu-regular .bu-regular')].map(c => c.innerText).join('|'));
  ok('a regular cost with a "how often" this version does not know is still listed, as monthly', /Weekly thing/.test(r) && /\$10\.00 every month/i.test(r), r);
  r = await page.evaluate(async () => { const C = await import('./js/budget-calc.js'), s = await import('./js/store.js'); return C.regularsOf(s.db).find(x => x.id === 'w1').every; });
  ok('…its "how often" read as monthly', r === 'month', r);

  // 4. The second tax rate's name.
  r = await page.evaluate(() => ({ stats: document.querySelector('.bu-stats').innerText, left: document.querySelector('#bu-left').innerText, review: document.querySelector('#bu-review').innerText }));
  ok('the stats show the two rates by name', /Income tax 16% \+ National Insurance 9%/.test(r.stats), r.stats);
  ok('…and so do Left over and the Year in review', /Income tax 16% \+ National Insurance 9%/.test(r.left) && /Income tax 16% \+ National Insurance 9%/.test(r.review), r);
  r = await page.evaluate(async () => { const C = await import('./js/budget-calc.js'), s = await import('./js/store.js'), F = C.settingsOf(s.db); return C.yearCsv(s.db, C.taxYearOf(C.today(), F), { cell: x => String(x), text: x => String(x) }); });
  ok('…and the spreadsheet\'s set-aside row', /Set aside for tax at 25% \(Income tax 16% \+ National Insurance 9%/.test(r), r.split('\r\n').filter(l => /Set aside/.test(l)));

  // 5. A cost due on the 31st, paid twice: 31 January, 28 February, 31 March.
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => { document.getElementById('bu-regular').open = true; });
    await page.locator('#bu-regular .bu-regular', { hasText: 'Month end' }).getByRole('button', { name: 'Paid it' }).click();
    await save();
  }
  r = await page.evaluate(async () => (await import('./js/store.js')).db.regulars.find(x => x.id === 'm31').next);
  ok('a regular cost due on the 31st goes back to the 31st after February', r === '2026-03-31', r);

  // 6. The Costs fold counts what it lists.
  await page.evaluate(() => { document.getElementById('bu-costs').open = true; });
  r = await page.evaluate(() => ({ sub: document.querySelector('#bu-costs .twirl-sub').textContent, cards: document.querySelectorAll('#bu-costs .bu-cost').length }));
  ok('the Costs fold\'s count is the number of costs it lists', parseInt(r.sub, 10) === r.cards && r.cards > 0, r);

  // 7. A limit warning, put away for the month; it comes back once over the limit.
  r = await page.locator('.bu-warn', { hasText: 'Software & subscriptions' });
  ok('a limit warning at 80% has an OK button', (await r.getByRole('button', { name: 'OK' }).count()) === 1);
  if (await r.getByRole('button', { name: 'OK' }).count()) { await r.getByRole('button', { name: 'OK' }).click(); await sleep(300); }
  ok('…which puts it away', (await page.locator('.bu-warn', { hasText: 'Software & subscriptions' }).count()) === 0);
  await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/budget-calc.js'); s.update(d => { d.costs.push({ id: 'k4', kind: 'cost', date: C.today(), amount: 20, cat: 'Software & subscriptions', updatedAt: Date.now() }); }); });
  await sleep(300);
  r = await page.locator('.bu-warn', { hasText: 'Software & subscriptions' }).innerText().catch(() => '');
  ok('…until the category goes over its limit', /over the limit/.test(r), r);
  r = await page.evaluate(async () => { const s = await import('./js/store.js'), C = await import('./js/budget-calc.js'), F = C.settingsOf(s.db), now = C.today(), next = C.addMonths(now.slice(0, 8) + '01', 1);
    const d = { ...s.db, costs: [...s.db.costs.filter(c => c.id !== 'k4'), { id: 'k5', kind: 'cost', date: next, amount: 90, cat: 'Software & subscriptions' }] };
    return C.warnings(d, next, F).filter(w => w.kind === 'limit').length; });
  ok('…and a new month warns again', r === 1, r);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await ctx.close(); await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
