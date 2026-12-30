// What the owner asked for on 5 December 2026: on a phone every item is deleted with a press and hold, after an
// "Are you sure?". Here, the booking's own lists: custom checklist items, hires (not the booking's own crew), rented
// items, shots, card/drive rows, deliverables, licences, and your project templates (not the call sheet's schedule lines: they are inputs edge to edge).
// Each: hold → the sheet with its name; Keep it keeps it; hold → Delete removes it, with a toast; and the tap the hold
// ended in opens nothing. On a computer a hold does nothing.
const { chromium } = require('playwright');
const { acceptTerms, holdPress } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const PHONE = { viewport: { width: 412, height: 900 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block' };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async opts => {
    const ctx = await browser.newContext(opts);
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    // One booking with one of everything.
    const id = await page.evaluate(() => import('./js/store.js').then(s => {
      s.loadSample();
      const b = s.db.bookings.find(x => (s.db.crew || []).length && x.status !== 'Cancelled');
      s.update(d => { const x = d.bookings.find(y => y.id === b.id);
        Object.assign(x, { status: 'Enquiry', crew: [d.crew[0].id], extraChecks: [{ id: 'x:hd1', stage: 'Enquiry', text: 'Ring the florist' }],
          hires: [{ id: 'hd-hire', name: 'Hana Hirewell', role: 'Gaffer' }], rentals: [{ id: 'hd-rent', item: 'Aputure 600d', from: 'Rent-a-lamp', booked: 'no' }],
          shots: [{ id: 'hd-shot', text: 'Wide of the hall', done: false }], media: [{ id: 'hd-card', label: 'A001' }],
          deliverables: [{ id: 'hd-del', name: 'Main film 16:9', status: 'Planned' }], licences: [{ id: 'hd-lic', kind: 'Music', title: 'Morning Light' }],
          callSheet: { schedule: [{ id: 'hd-line', date: '', time: '09:00', item: 'Crew call' }] }, updatedAt: Date.now() });
        d.projectTemplates = [...(d.projectTemplates || []), { id: 'tpl-hd', name: 'Hold test job', icon: '📐', base: 'wedding' }]; });
      return b.id; }));
    return { ctx, page, id };
  };
  const rec = (page, id) => page.evaluate(i => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.byId('bookings', i)))), id);
  const sheetFor = (page, what) => page.locator(`.sheet[aria-label="Delete this ${what}?"]`);

  // hold → sheet → Keep it → hold → Delete. opened(): whether the tap the hold ended in opened anything.
  const check = async (page, { kind, what, name, loc, there, opened = async () => false, at = {} }) => {
    await holdPress(page, loc(), at); await sleep(300);
    const sh = sheetFor(page, what);
    const shown = (await sh.count()) === 1, text = shown ? await sh.innerText() : '';
    ok(`${kind}: a hold opens "Delete this ${what}?" with its name and "Are you sure"`, shown && text.includes(name) && /Are you sure/.test(text), text.replace(/\n/g, ' | ').slice(0, 120));
    ok(`${kind}: …and the tap the hold ended in opened nothing`, (await page.locator('.sheet').count()) === 1 && !(await opened()));
    if (!shown) return;
    await sh.getByRole('button', { name: 'Keep it' }).click(); await sleep(300);
    ok(`${kind}: Keep it keeps it`, (await there()) && (await loc().count()) === 1 && (await page.locator('.sheet').count()) === 0);
    await holdPress(page, loc(), at); await sleep(300);
    await sheetFor(page, what).getByRole('button', { name: /^(🗑 )?Delete$/ }).click(); await sleep(500);
    const toastText = what[0].toUpperCase() + what.slice(1) + ' deleted';
    ok(`${kind}: Delete removes it from the data and the page, with a toast`, !(await there()) && (await loc().count()) === 0 && (await page.locator('.toast', { hasText: toastText }).count()) >= 1 && (await page.locator('.sheet').count()) === 0);
  };

  const { ctx, page, id } = await open(PHONE);
  const toBooking = async () => { await page.evaluate(i => import('./js/pages/bookings.js').then(m => m.openBooking(i)), id); await page.waitForSelector('.bk-detail'); await page.evaluate(() => document.querySelectorAll('.bk-detail details.twirl').forEach(d => { d.open = true; })); await sleep(300); }; // every section is a fold since 1.7.4 (spec 178): open them
  await toBooking();

  // The booking's own crew get no hold; the hired person does.
  ok('the booking\'s own crew row has no hold, the hire has', await page.evaluate(() => { const rows = [...document.querySelectorAll('.crew-line')]; const hire = rows.find(r => /Hana Hirewell/.test(r.textContent)); return !!hire && hire.classList.contains('hold-del') && rows.filter(r => r !== hire).length > 0 && rows.filter(r => r !== hire).every(r => !r.classList.contains('hold-del')); }));

  // Custom checklist item: the hold must not tick it.
  await page.locator('#bk-work').evaluate(d => { d.open = true; }); await sleep(300); // open already: the folds are opened in toBooking (spec 178)
  const item = () => page.locator('#bk-work .check-item', { hasText: 'Ring the florist' });
  ok('a template checklist item has no hold', await page.evaluate(() => { const rows = [...document.querySelectorAll('#bk-work .checklist .check-item:not(.check-all)')]; return rows.length > 1 && rows.filter(r => !/Ring the florist/.test(r.textContent)).every(r => !r.classList.contains('hold-del')); }));
  await check(page, { kind: 'checklist item', what: 'checklist item', name: 'Ring the florist', loc: item,
    there: async () => (await rec(page, id)).extraChecks.some(x => x.id === 'x:hd1'),
    opened: async () => !!((await rec(page, id)).checks || {})['x:hd1'] || (await item().locator('input').isChecked()) });

  await check(page, { kind: 'hire', what: 'hired person', name: 'Hana Hirewell', loc: () => page.locator('.crew-line', { hasText: 'Hana Hirewell' }),
    there: async () => (await rec(page, id)).hires.some(x => x.id === 'hd-hire') });
  await check(page, { kind: 'rental', what: 'rented item', name: 'Aputure 600d', loc: () => page.locator('#bk-rentals .card.tap', { hasText: 'Aputure 600d' }),
    there: async () => (await rec(page, id)).rentals.some(x => x.id === 'hd-rent') });
  const shot = () => page.locator('#bk-shots .check-item', { hasText: 'Wide of the hall' });
  await check(page, { kind: 'shot', what: 'shot', name: 'Wide of the hall', loc: shot,
    there: async () => (await rec(page, id)).shots.some(x => x.id === 'hd-shot'),
    opened: async () => !!((await rec(page, id)).shots.find(x => x.id === 'hd-shot') || {}).done });
  await check(page, { kind: 'card/drive row', what: 'card', name: 'A001', loc: () => page.locator('#bk-media .media-row', { hasText: 'A001' }), at: { x: 12 },
    there: async () => (await rec(page, id)).media.some(x => x.id === 'hd-card') });
  await check(page, { kind: 'deliverable', what: 'deliverable', name: 'Main film 16:9', loc: () => page.locator('#bk-deliverables .card.tap', { hasText: 'Main film 16:9' }),
    there: async () => (await rec(page, id)).deliverables.some(x => x.id === 'hd-del') });
  await check(page, { kind: 'licence', what: 'licence', name: 'Morning Light', loc: () => page.locator('#bk-licences .card.tap', { hasText: 'Morning Light' }),
    there: async () => (await rec(page, id)).licences.some(x => x.id === 'hd-lic') });
  ok('the booking page is still open', (await page.locator('.bk-detail').count()) === 1);

  // Call sheet schedule lines are inputs edge to edge (a press there is typing), so they keep their ✕ and get no hold.
  await page.evaluate(i => import('./js/pages/bookings.js').then(m => m.openBooking(i, { view: 'callsheet' })), id); await page.waitForSelector('.cs-page .cs-doc');
  await page.getByRole('button', { name: 'Edit sheet' }).click(); await page.waitForSelector('.cs-paper.editing');
  ok('schedule line: no hold (its ✕ stays)', (await page.locator('.cs-sched-edit .row-edit.hold-del').count()) === 0 && (await page.locator('.cs-sched-edit button[aria-label="Remove line"]').count()) >= 1);
  await page.getByRole('button', { name: '✓ Done' }).click(); await sleep(400);

  // Project templates, in Settings
  await page.evaluate(() => window.logiGo('settings')); await sleep(400);
  await page.evaluate(() => { const s = [...document.querySelectorAll('#page details > summary')].find(x => /Project templates/.test(x.textContent)); for (let d = s.parentElement; d; d = d.parentElement.closest('details')) d.open = true; }); await sleep(300);
  const tpl = () => page.locator('#page .card.card-row', { hasText: 'Hold test job' });
  await check(page, { kind: 'project template', what: 'template', name: 'Hold test job', loc: tpl, at: { x: 20 },
    there: () => page.evaluate(() => import('./js/store.js').then(s => (s.db.projectTemplates || []).some(t => t.id === 'tpl-hd'))),
    opened: async () => (await page.locator('.sheet').count()) > 1 });
  await ctx.close();

  // A computer: a hold is not a delete.
  const pc = await open({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  await pc.page.evaluate(i => import('./js/pages/bookings.js').then(m => m.openBooking(i)), pc.id); await pc.page.waitForSelector('.bk-detail'); await pc.page.evaluate(() => document.querySelectorAll('.bk-detail details.twirl').forEach(d => { d.open = true; })); await sleep(300);
  await holdPress(pc.page, pc.page.locator('#bk-deliverables .card.tap', { hasText: 'Main film 16:9' })); await sleep(400);
  ok('on a computer a hold does nothing: no delete sheet, nothing gone', (await pc.page.locator('.sheet[aria-label^="Delete this"]').count()) === 0 && (await rec(pc.page, pc.id)).deliverables.some(x => x.id === 'hd-del') && (await pc.page.locator('.hold-del').count()) === 0);
  await pc.ctx.close();

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
