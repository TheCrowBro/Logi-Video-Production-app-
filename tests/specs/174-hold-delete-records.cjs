// On a phone, press and hold a crew member, an equipment item, a kit, a service log entry, a venue (in the list and on
// its own page) or an insurance policy for three seconds: a sheet asks "Are you sure?" before it is deleted (the
// owner, 5 December 2026). Keep it keeps it, the tap the hold ends in opens nothing, and on a computer a hold does nothing.
const { chromium } = require('playwright');
const { acceptTerms, holdPress } = require('../helpers.cjs');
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
      s.upsert('crew', { id: 'hd-crew', name: 'Hold Crewperson', role: 'Gaffer', phone: '+44 7700 900123', email: 'crew@example.com' });
      s.upsert('gear', { id: 'hd-gear', name: 'Hold Test Lens', category: 'Lens', qty: 1, value: 100, log: [{ id: 'hd-log', date: '2026-11-02', kind: 'repair', note: 'Hold note', cost: 40 }] });
      s.upsert('kits', { id: 'hd-kit', name: 'Hold Test Kit', description: 'Interviews', gear: ['hd-gear'] });
      s.upsert('venues', { id: 'hd-ven1', name: 'Hold Hall', type: 'Studio', address: '1 Hold Street' });
      s.upsert('venues', { id: 'hd-ven2', name: 'Hero House', type: 'Hotel', address: '2 Hero Road' });
      s.upsert('insurance', { id: 'hd-ins', type: 'Drone', provider: 'Hold Insure', policy: 'HD-1' });
    }));
    return { ctx, page };
  };
  const has = (page, list, id) => page.evaluate(([l, i]) => import('./js/store.js').then(s => s.db[l].some(x => x.id === i)), [list, id]);
  const sheets = page => page.locator('.sheet').count();

  // One kind: hold → the sheet; Keep it; hold → Delete. gone(): still in the store? opened(): did the tap open something?
  const kind = async (page, { label, what, name, loc, inStore, opened = async () => false, under = 0, after = async () => {} }) => {
    const title = `.sheet[aria-label="Delete this ${what}?"]`;
    await holdPress(page, loc()); await page.waitForSelector(title, { timeout: 3000 }).catch(() => {}); await sleep(300);
    const text = (await page.locator(title).count()) ? await page.locator(title).innerText() : '';
    ok(`${label}: held three seconds, "Delete this ${what}?" with its name and Are you sure`, text.includes(name) && /Are you sure\? This cannot be undone\./.test(text), text.replace(/\n/g, ' | ').slice(0, 140));
    ok(`${label}: the tap the hold ended in opened nothing`, (await sheets(page)) === under + 1 && !(await opened()), String(await sheets(page)));
    await page.locator(title).getByRole('button', { name: 'Keep it' }).click(); await sleep(300);
    ok(`${label}: Keep it keeps it`, (await inStore()) && (await loc().count()) === 1 && (await page.locator(title).count()) === 0);
    await holdPress(page, loc()); await page.waitForSelector(title, { timeout: 3000 }).catch(() => {}); await sleep(200);
    await page.locator(title).getByRole('button', { name: /^(🗑 )?Delete$/ }).click(); await sleep(500);
    const toast = what[0].toUpperCase() + what.slice(1) + ' deleted';
    ok(`${label}: Delete deletes it from the store and the page, with a toast`, !(await inStore()) && (await loc().count()) === 0 && (await page.locator('.toast', { hasText: toast }).count()) >= 1 && (await sheets(page)) === under, toast);
    await after();
  };

  const { ctx, page } = await open(true);
  ok('a phone has the coarse pointer the hold is for', await page.evaluate(() => matchMedia('(pointer: coarse)').matches));

  await page.evaluate(() => window.logiGo('crew')); await page.waitForSelector('.crew-card[data-id="hd-crew"]');
  await kind(page, { label: 'crew member', what: 'crew member', name: 'Hold Crewperson', loc: () => page.locator('.crew-card[data-id="hd-crew"]'), inStore: () => has(page, 'crew', 'hd-crew') });

  await page.evaluate(() => window.logiGo('gear')); await page.waitForSelector('.gear-card[data-id="hd-gear"]');
  await page.locator('.gear-card[data-id="hd-gear"] button[aria-label="Service log for Hold Test Lens"]').click(); await page.waitForSelector('.sheet[aria-label="Service log: Hold Test Lens"]');
  const logRow = () => page.locator('.sheet[aria-label="Service log: Hold Test Lens"] .card-row', { hasText: 'Repair' });
  const logged = () => page.evaluate(() => import('./js/store.js').then(s => (s.byId('gear', 'hd-gear').log || []).some(e => e.id === 'hd-log')));
  await kind(page, { label: 'service log entry', what: 'log entry', name: 'Repair', loc: logRow, inStore: logged, under: 1,
    after: async () => { ok('service log entry: the service log stays open, saying nothing is logged', /Nothing logged yet/.test(await page.locator('.sheet[aria-label="Service log: Hold Test Lens"]').innerText())); await page.keyboard.press('Escape'); await sleep(300); } });

  await kind(page, { label: 'equipment item', what: 'item', name: 'Hold Test Lens', loc: () => page.locator('.gear-card[data-id="hd-gear"]'), inStore: () => has(page, 'gear', 'hd-gear') });

  // A redraw keeps the page's height for a moment; a shorter view opened within it has its own at once, so nothing moves under the next press.
  const tall = await page.evaluate(async () => { const s = await import('./js/store.js'), pg = document.querySelector('#page'); s.upsert('gear', { id: 'hd-gear2', name: 'Held', category: 'Lens', qty: 1 }); await new Promise(r => setTimeout(r, 60)); const held = pg.style.minHeight; [...document.querySelectorAll('.seg button')].find(b => /Kits/.test(b.textContent)).click(); return { held, then: pg.style.minHeight, h: pg.offsetHeight }; });
  ok('Kits opened just after a change on the longer Items list has its own height at once', !!tall.held && !tall.then && tall.h < parseInt(tall.held), JSON.stringify(tall));
  await page.locator('.seg button', { hasText: 'Kits' }).click(); await page.waitForSelector('.kit-card[data-id="hd-kit"]');
  await kind(page, { label: 'kit', what: 'kit', name: 'Hold Test Kit', loc: () => page.locator('.kit-card[data-id="hd-kit"]'), inStore: () => has(page, 'kits', 'hd-kit') });

  await page.evaluate(() => window.logiGo('venues')); await page.waitForSelector('.venue-card .card-main');
  const detailOpen = async () => (await page.locator('#page .card.hero').count()) > 0;
  await kind(page, { label: 'venue in the list', what: 'venue', name: 'Hold Hall', loc: () => page.locator('.venue-card .card-main', { hasText: 'Hold Hall' }), inStore: () => has(page, 'venues', 'hd-ven1'), opened: detailOpen });
  await page.locator('.venue-card .card-main', { hasText: 'Hero House' }).click(); await page.waitForSelector('#page .card.hero');
  ok('a tap on a venue still opens it', /Hero House/.test(await page.locator('#page .card.hero').innerText()));
  const hero = () => page.locator('#page .card.hero', { hasText: 'Hero House' });
  await kind(page, { label: 'venue on its own page', what: 'venue', name: 'Hero House', loc: hero, inStore: () => has(page, 'venues', 'hd-ven2') });
  ok('…and after deleting it there the venue list is shown', (await page.locator('.venue-card').count()) > 0 && !(await detailOpen()));

  await page.evaluate(() => window.logiGo('insurance')); await page.waitForSelector('.policy-card[data-id="hd-ins"]');
  await kind(page, { label: 'insurance policy', what: 'policy', name: 'Drone · Hold Insure', loc: () => page.locator('.policy-card[data-id="hd-ins"]'), inStore: () => has(page, 'insurance', 'hd-ins') });
  await ctx.close();

  // A computer: the Delete buttons are the way; a hold does nothing.
  const pc = await open(false);
  await pc.page.evaluate(() => window.logiGo('crew')); await pc.page.waitForSelector('.crew-card[data-id="hd-crew"]');
  await holdPress(pc.page, pc.page.locator('.crew-card[data-id="hd-crew"]')); await sleep(400);
  ok('on a computer a hold opens no sheet and deletes nothing', (await sheets(pc.page)) === 0 && (await has(pc.page, 'crew', 'hd-crew')) && !(await pc.page.locator('.crew-card.hold-del').count()));
  await pc.ctx.close();

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + e.message); process.exit(1); });
