// On a phone, press and hold a stripboard scene or banner, a budget line, a payment recorded on an invoice, a way to get
// paid, a price list line or a logged shift for three seconds: a sheet asks "Are you sure?" before it is deleted (the
// owner, 5 December 2026). Keep it keeps it, the tap the hold ends in opens nothing, and on a computer a hold does nothing.
const { chromium } = require('playwright');
const { acceptTerms, holdPress, openSetting } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async phone => {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => {
      s.loadSample();
      s.upsert('bookings', { id: 'hm-b', title: 'Hold Money Shoot', client: 'Hold Client', date: '2026-12-01', status: 'Confirmed', crew: [], gear: [], stakeholders: [],
        board: { cast: ['ANA'], list: [{ id: 'hm-s1', type: 'scene', scene: '7', ie: 'INT', set: 'HOLD TAPROOM', tod: 'DAY', dn: 'day', desc: 'Ana pours', cast: ['ANA'], eighths: 8 },
          { id: 'hm-s2', type: 'scene', scene: '8', ie: 'EXT', set: 'KEEP QUAY', tod: 'NIGHT', dn: 'night', desc: '', cast: [], eighths: 4 },
          { id: 'hm-ban', type: 'banner', text: 'Hold company move' }, { id: 'day-1', type: 'break' }], updatedAt: Date.now() },
        budget: { lines: [{ id: 'hm-bl', cat: 'Crew', desc: 'Hold Gaffer', qty: 1, unit: 'day', rate: 300, actual: '', supplier: '', src: 'crew:gone' }, { id: 'hm-bl2', cat: 'Crew', desc: 'Keep Grip', qty: 1, unit: 'day', rate: 200, actual: '', supplier: '' }] },
        invoice: { number: 'INV-0177', date: '2026-12-01', due: '2026-12-15', status: 'Sent', taxRate: 0, lines: [{ id: 'a', desc: 'Filming day', qty: 1, unit: 'day', price: 1000 }],
          payments: [{ id: 'hm-p1', amount: 123, date: '2026-12-02', method: 'bank', note: 'hold deposit' }, { id: 'hm-p2', amount: 200, date: '2026-12-03', method: 'bank', note: 'kept' }] } });
      s.update(d => { d.billing = { ...(d.billing || {}), payMethods: [{ type: 'paypal', value: 'holdpaypal' }, { type: 'venmo', value: 'keepvenmo' }], updatedAt: Date.now() }; });
      s.updatePersonal(d => { d.shifts = [...(d.shifts || []), { id: 'hm-sh', bookingId: 'hm-b', kind: 'shoot', date: '2026-12-01', start: new Date(2026, 11, 1, 8).getTime(), end: new Date(2026, 11, 1, 17).getTime(), breaks: [], note: 'hold shift', updatedAt: Date.now() }]; });
    }));
    return { ctx, page };
  };
  const booking = page => page.evaluate(() => import('./js/store.js').then(s => s.byId('bookings', 'hm-b')));
  const sheets = page => page.locator('.sheet').count();

  // One kind: hold → the sheet; Keep it; hold → Delete. inStore(): still stored? opened(): did the tap open something?
  const kind = async (page, { label, what, name, loc, inStore, toast, opened = async () => false, under = 0, after = async () => {} }) => {
    const title = `.sheet[aria-label="Delete this ${what}?"]`;
    await holdPress(page, loc()); await page.waitForSelector(title, { timeout: 3000 }).catch(() => {}); await sleep(300);
    const text = (await page.locator(title).count()) ? await page.locator(title).innerText() : '';
    ok(`${label}: held three seconds, "Delete this ${what}?" with its name and Are you sure`, text.includes(name) && /Are you sure\? This cannot be undone\./.test(text), text.replace(/\n/g, ' | ').slice(0, 140));
    ok(`${label}: the tap the hold ended in opened nothing`, (await sheets(page)) === under + 1 && !(await opened()), String(await sheets(page)));
    await page.locator(title).getByRole('button', { name: 'Keep it' }).click(); await sleep(300);
    ok(`${label}: Keep it keeps it`, (await inStore()) && (await loc().count()) === 1 && (await page.locator(title).count()) === 0);
    await holdPress(page, loc()); await page.waitForSelector(title, { timeout: 3000 }).catch(() => {}); await sleep(200);
    await page.locator(title).getByRole('button', { name: /^(🗑 )?Delete$/ }).click(); await sleep(500);
    toast = toast || what[0].toUpperCase() + what.slice(1) + ' deleted';
    ok(`${label}: Delete deletes it from the store and the page, with a toast`, !(await inStore()) && (await loc().count()) === 0 && (await page.locator('.toast', { hasText: toast }).count()) >= 1 && (await sheets(page)) === under, toast);
    await after();
  };

  const { ctx, page } = await open(true);
  ok('a phone has the coarse pointer the hold is for', await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
  await page.evaluate(() => window.logiGo('bookings')); await sleep(300);

  // the stripboard
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('hm-b', { view: 'strips' }))); await page.waitForSelector('.sb-page .sb-strip');
  const onBoard = id => async () => (boardList => boardList.some(x => x.id === id))(((await booking(page)).board || {}).list || []);
  const strip = () => page.locator('.sb-strip[data-id="hm-s1"] .sb-body');
  await kind(page, { label: 'scene strip', what: 'scene', name: 'Scene 7 · HOLD TAPROOM', loc: strip, inStore: onBoard('hm-s1'),
    after: async () => ok('scene strip: the other scene stays, and the focus goes to its neighbour', (await onBoard('hm-s2')()) && await page.evaluate(() => /hm-s2|hm-ban|day-1/.test(document.activeElement?.closest('li')?.dataset.id || '')), await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))) });
  await kind(page, { label: 'banner', what: 'banner', name: 'Hold company move', loc: () => page.locator('.sb-banner[data-id="hm-ban"] .sb-body'), inStore: onBoard('hm-ban') });
  await page.locator('.sb-strip[data-id="hm-s2"] .sb-body').click(); await page.waitForSelector('.sheet form');
  ok('a tap on a strip still opens the scene', (await sheets(page)) === 1);
  await page.keyboard.press('Escape'); await sleep(300);

  // the budget, on the booking page
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('hm-b'))); await page.waitForSelector('#bk-budget', { state: 'attached' });
  await page.locator('#bk-work').evaluate(d => { d.open = true; }); await page.locator('#bk-budget details.budget-cat').first().evaluate(d => { d.open = true; }); await sleep(150);
  const bline = () => page.locator('#bk-budget button.budget-line', { hasText: 'Hold Gaffer' });
  const budgeted = id => async () => ((await booking(page)).budget.lines || []).some(l => l.id === id);
  await kind(page, { label: 'budget line', what: 'budget line', name: 'Hold Gaffer', loc: bline, inStore: budgeted('hm-bl'),
    after: async () => ok('budget line: Fill from booking leaves it out from now on, as the form\'s Delete does', ((await booking(page)).budget.skip || []).includes('crew:gone') && await budgeted('hm-bl2')()) });

  // payments recorded on the invoice
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('hm-b', { view: 'money', kind: 'invoice' }))); await page.waitForSelector('.money-page .pay-list');
  const amt = await page.evaluate(() => import('./js/money.js').then(m => m.fmtMoney(123)));
  const paid = id => async () => ((await booking(page)).invoice.payments || []).some(p => p.id === id);
  await kind(page, { label: 'payment', what: 'payment', name: amt, toast: 'Payment removed', loc: () => page.locator('.money-page .pay-list .card-row', { hasText: 'hold deposit' }), inStore: paid('hm-p1'),
    after: async () => ok('payment: the other payment is kept', await paid('hm-p2')()) });

  // ways to get paid and the price list, in Settings
  await page.evaluate(() => window.logiGo('settings')); await sleep(300);
  await openSetting(page, 'Quotes & invoices'); await sleep(200);
  const ways = () => page.evaluate(() => import('./js/money.js').then(m => m.payMethods().map(x => x.type)));
  await kind(page, { label: 'way to get paid', what: 'way to get paid', name: 'PayPal · ', loc: () => page.locator('.pay-methods .card-row', { hasText: 'holdpaypal' }), inStore: async () => (await ways()).includes('paypal'),
    after: async () => ok('way to get paid: the other way is kept', JSON.stringify(await ways()) === '["venmo"]', JSON.stringify(await ways())) });

  await page.getByRole('button', { name: /Edit the price list/ }).click(); await page.waitForSelector('.sheet .price-list');
  const first = await page.evaluate(() => import('./js/price-list.js').then(p => p.priceList().list[0]));
  await page.locator('.sheet details.budget-cat').first().evaluate(d => { d.open = true; }); await sleep(150);
  const listed = () => page.evaluate(id => import('./js/price-list.js').then(p => p.priceList().list.some(i => i.id === id)), first.id);
  await kind(page, { label: 'price list line', what: 'price list line', name: first.desc, under: 1, loc: () => page.locator(`.sheet .price-item[data-id="${first.id}"]`), inStore: listed,
    opened: async () => (await page.locator('.sheet form').count()) > 0 });
  await page.keyboard.press('Escape'); await sleep(300);

  // a logged shift, in Hours
  await page.evaluate(() => import('./js/hours.js').then(m => m.openHoursSheet('hm-b'))); await page.waitForSelector('.sheet .hrs-shift');
  const day = await page.evaluate(() => import('./js/util.js').then(u => u.fmtShort('2026-12-01')));
  const logged = () => page.evaluate(() => import('./js/store.js').then(s => (s.personalDb().shifts || []).some(x => x.id === 'hm-sh')));
  await kind(page, { label: 'shift', what: 'shift', name: day, under: 1, loc: () => page.locator('.sheet .hrs-shift', { hasText: 'hold shift' }), inStore: logged,
    opened: async () => (await page.locator('.sheet form').count()) > 0 });
  await page.keyboard.press('Escape'); await sleep(300);
  await ctx.close();

  // A computer: the Delete buttons are the way; a hold does nothing.
  const pc = await open(false);
  await pc.page.evaluate(() => window.logiGo('bookings')); await sleep(300);
  await pc.page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('hm-b', { view: 'money', kind: 'invoice' }))); await pc.page.waitForSelector('.money-page .pay-list');
  await holdPress(pc.page, pc.page.locator('.money-page .pay-list .card-row', { hasText: 'hold deposit' })); await sleep(400);
  ok('on a computer a hold opens no sheet and deletes nothing', (await sheets(pc.page)) === 0 && ((await booking(pc.page)).invoice.payments || []).length === 2 && !(await pc.page.locator('.hold-del').count()));
  await pc.ctx.close();

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + e.message); process.exit(1); });
