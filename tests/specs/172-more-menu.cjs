// More (js/util.js moreButton): the less-used tools of Bookings, Equipment and Crew in one menu beside the page's main
// button, so the top of each page is its heading, More and + New / + Add. What it must keep:
//  1. every tool that was a button is in the menu, with the same conditions (Money only with Money; Hours & statistics
//     and Calendar & email only in one's own Vdex; Gear list… and Share… only with equipment), and each still works;
//  2. a menu for a screen reader: a button with aria-haspopup and aria-expanded, a menu of menu items, each named;
//  3. by keyboard: Enter or ↓ opens it on the first item, ↓ ↑ Home End move round it, Escape closes it and gives the
//     focus back to More, Tab closes it; a tool chosen closes it, and the sheet it opens gives the focus back to More;
//  4. a tap anywhere else closes it, and so does a second tap on More; it is never off the side of a 360 px screen;
//  5. the old rows of buttons are gone from the three pages.
// Screenshots at 360 and 1200 px, dark and light.
const { chromium } = require('playwright');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const S = process.env.S || '/tmp';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ width = 412, height = 900, scheme = 'dark' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, colorScheme: scheme });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => s.loadSample()));
    await page.evaluate(() => window.logiGo('bookings')); await page.waitForSelector('#page .bk-home .more-btn');
    return { ctx, page };
  };
  const names = page => page.locator('.more-menu [role=menuitem] .more-name').allInnerTexts();
  const active = page => page.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute('role') || a.tagName) + ':' + (a.querySelector('.more-name')?.textContent || a.dataset.fk || a.textContent.trim().slice(0, 30)) : ''; });
  const shot = async (page, name) => { if (SHOTS) await sleep(500), await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

  const { ctx, page } = await open();
  // 5 and the head of each page
  const head = await page.evaluate(() => ({ tiles: document.querySelectorAll('#page .bk-tiles, #page .bk-add-link, #page .subactions').length, btns: [...document.querySelectorAll('#page .bk-home .page-head button')].map(b => b.textContent.trim()) }));
  ok('5. Bookings: the tiles and Add from a link are gone; the head is More and + New', head.tiles === 0 && head.btns.join('|') === '⋯More|+ New', JSON.stringify(head));
  // 2
  const btn = page.locator('#page .more-btn');
  ok('2. More is a menu button, closed, named for what it holds', (await btn.getAttribute('aria-haspopup')) === 'menu' && (await btn.getAttribute('aria-expanded')) === 'false' && /^More/.test(await btn.getAttribute('aria-label')));
  await shot(page, 'bookings-412-dark');
  await btn.click(); await page.waitForSelector('.more-menu');
  const bk = await names(page);
  ok('1. Bookings: From template, Paste a date, Pipeline, Call sheets, Money, Hours & statistics, Calendar & email, Outside calendars, Add from a link', bk.join('|') === 'From template|Paste a date|Pipeline|Call sheets|Money|Hours & statistics|Calendar & email|Outside calendars|Add from a link', bk.join('|'));
  ok('2. an open menu: aria-expanded true, role menu with a name, the focus on its first item', (await btn.getAttribute('aria-expanded')) === 'true' && (await page.getByRole('menu', { name: 'More booking tools' }).count()) === 1 && (await active(page)) === 'menuitem:From template');
  await shot(page, 'bookings-menu-412-dark');
  // 3
  await page.keyboard.press('ArrowDown'); const a1 = await active(page);
  await page.keyboard.press('End'); const a2 = await active(page);
  await page.keyboard.press('ArrowDown'); const a3 = await active(page);
  await page.keyboard.press('ArrowUp'); const a4 = await active(page);
  await page.keyboard.press('Home'); const a5 = await active(page);
  ok('3. ↓ End ↓ ↑ Home move round the menu', [a1, a2, a3, a4, a5].join('|') === 'menuitem:Paste a date|menuitem:Add from a link|menuitem:From template|menuitem:Add from a link|menuitem:From template', [a1, a2, a3, a4, a5].join('|'));
  await page.keyboard.press('Escape');
  ok('3. Escape closes it and the focus is on More again', (await page.locator('.more-menu').count()) === 0 && (await active(page)) === 'BUTTON:bk-more' && (await btn.getAttribute('aria-expanded')) === 'false', await active(page));
  await page.keyboard.press('ArrowDown'); await sleep(100);
  ok('3. ↓ on More opens it', (await page.locator('.more-menu').count()) === 1 && (await active(page)) === 'menuitem:From template');
  await page.keyboard.press('Tab'); await sleep(100);
  ok('3. Tab closes it', (await page.locator('.more-menu').count()) === 0);
  await btn.focus(); await page.keyboard.press('Enter'); await sleep(100);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); // (Paste a date second since 1.7.8)
  await page.waitForSelector('.sheet'); const sheetName = await page.locator('.sheet').getAttribute('aria-label');
  ok('1. Call sheets chosen by keyboard opens its sheet, and the menu is gone', sheetName === 'Call sheets' && (await page.locator('.more-menu').count()) === 0, sheetName);
  await page.keyboard.press('Escape'); await sleep(150);
  ok('3. closing the sheet gives the focus back to More', (await active(page)) === 'BUTTON:bk-more', await active(page));
  // each booking tool opens what it did
  for (const [name, title] of [['From template', null], ['Pipeline', null], ['Money', 'Money'], ['Hours & statistics', 'Hours & statistics'], ['Calendar & email', 'Calendar & email'], ['Outside calendars', 'Outside calendars'], ['Add from a link', 'Add from a link']]) {
    await moreTool(page, name);
    const got = await page.waitForFunction(t => { const s = document.querySelector('.sheet'); return s && (!t || s.getAttribute('aria-label') === t) && s.getAttribute('aria-label'); }, title, { timeout: 5000 }).then(h => h.jsonValue(), () => null);
    ok(`1. Bookings → More → ${name} opens its sheet`, !!got, String(got));
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 5000 }).catch(() => {});
  }
  // 4
  await btn.click(); await page.waitForSelector('.more-menu');
  await btn.click(); await sleep(100);
  ok('4. a second tap on More closes it', (await page.locator('.more-menu').count()) === 0);
  await btn.click(); await page.waitForSelector('.more-menu');
  { const hb = await page.locator('#page .bk-home h1').boundingBox(); await page.mouse.click(hb.x + 5, hb.y + 5); } await sleep(150);
  ok('4. a tap elsewhere closes it', (await page.locator('.more-menu').count()) === 0);

  // What the review found: ← → stay in the menu; a page change, the search and a redraw close it; a scroll that ended
  // just before the tap does not; an item's name is its name, the line under it its description.
  await btn.click(); await page.waitForSelector('.more-menu');
  await page.keyboard.press('ArrowRight'); await sleep(300);
  ok('review: → in the menu does not turn the drum to another page', (await page.evaluate(() => !!document.querySelector('#page .bk-home'))) && (await page.locator('.more-menu').count()) === 1);
  const nm = await page.evaluate(() => { const i = document.querySelector('.more-menu [role=menuitem]'); const d = document.getElementById(i.getAttribute('aria-describedby')); return { label: i.querySelector('.more-name').textContent, desc: d && d.textContent }; });
  const acc = await page.getByRole('menuitem', { name: 'From template', exact: true }).count();
  ok('review: a menu item is named by its name alone, and described by the line under it', acc === 1 && nm.desc === 'A new booking filled in from a project template', JSON.stringify(nm));
  await page.keyboard.press('Escape');
  await btn.click(); await page.waitForSelector('.more-menu');
  await page.evaluate(() => window.logiGo('crew')); await sleep(400);
  ok('review: going to another page closes the menu', (await page.locator('.more-menu').count()) === 0);
  await page.evaluate(() => window.logiGo('bookings')); await page.waitForSelector('#page .bk-home .more-btn');
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  await page.evaluate(() => import('./js/search.js').then(m => m.openSearch())); await sleep(300);
  ok('review: opening the search closes the menu', (await page.locator('.more-menu').count()) === 0);
  await page.keyboard.press('Escape'); await sleep(300);
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  await page.evaluate(() => import('./js/store.js').then(s => s.upsert('crew', { name: 'Redraw Person', role: 'Gaffer' }))); await sleep(400);
  ok('review: a redraw of the page (a change in the store) closes the menu and keeps the focus on More', (await page.locator('.more-menu').count()) === 0 && (await active(page)) === 'BUTTON:bk-more', await active(page));
  // a page left scrolled down: More brought into view by the tap's own scroll, the menu stays open
  await page.evaluate(() => window.logiGo('settings')); await sleep(300); await page.evaluate(() => scrollTo(0, 3000)); await sleep(100);
  await page.evaluate(() => window.logiGo('bookings')); await page.waitForSelector('#page .bk-home .more-btn');
  await page.locator('#page .more-btn').click(); await sleep(300);
  ok('review: tapped just after the page scrolled to it, the menu stays open', (await page.locator('.more-menu').count()) === 1);
  await page.mouse.wheel(0, 400); await sleep(300);
  ok('review: scrolling the page closes it', (await page.locator('.more-menu').count()) === 0);
  await page.evaluate(() => scrollTo(0, 0)); await sleep(100);

  // Equipment
  await page.evaluate(() => window.logiGo('gear')); await page.waitForSelector('#page .more-btn');
  const gh = await page.evaluate(() => ({ rows: document.querySelectorAll('#page .subactions').length, btns: [...document.querySelectorAll('#page .page-head button')].map(b => b.textContent.trim()) }));
  ok('5. Equipment: the row of buttons is gone; the head is More and + Add', gh.rows === 0 && gh.btns.join('|') === '⋯More|+ Add', JSON.stringify(gh));
  await shot(page, 'gear-412-dark');
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  const gn = await names(page);
  ok('1. Equipment: Gear list…, Import…, Share…, Add from a link, Asset register (CSV)', gn.join('|') === 'Gear list…|Import…|Share…|Add from a link|Asset register (CSV)', gn.join('|'));
  await shot(page, 'gear-menu-412-dark');
  await page.keyboard.press('Escape');
  for (const [name, sel] of [['Gear list…', '.gl-builder'], ['Import…', '.sheet .gi-choose'], ['Share…', '.sheet'], ['Add from a link', '.sheet textarea']]) {
    await moreTool(page, name); const got = await page.waitForSelector(sel, { timeout: 5000 }).then(() => true, () => false);
    ok(`1. Equipment → More → ${name} opens it`, got);
    await sleep(150); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 5000 }).catch(() => {});
    if (name === 'Import…') ok('3. …and the focus is back on More', (await active(page)) === 'BUTTON:gear-more', await active(page));
  }
  const [dl] = await Promise.all([page.waitForEvent('download'), moreTool(page, 'Asset register (CSV)')]);
  ok('1. Equipment → More → Asset register (CSV) saves the register', /asset-register/.test(dl.suggestedFilename()), dl.suggestedFilename());
  // no equipment: no Gear list…, no Share…
  await page.evaluate(() => import('./js/store.js').then(s => { for (const g of [...s.db.gear]) s.remove('gear', g.id); }));
  await page.evaluate(() => window.logiGo('bookings')); await sleep(200); await page.evaluate(() => window.logiGo('gear')); await page.waitForSelector('#page .more-btn');
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  const empty = await names(page); await page.keyboard.press('Escape');
  ok('1. with no equipment: no Gear list… and no Share…', empty.join('|') === 'Import…|Add from a link|Asset register (CSV)', empty.join('|'));

  // Contacts
  await page.evaluate(() => window.logiGo('crew')); await page.waitForSelector('#page .more-btn');
  const ch = await page.evaluate(() => ({ rows: document.querySelectorAll('#page .subactions').length, btns: [...document.querySelectorAll('#page .page-head button')].map(b => b.textContent.trim()) }));
  ok('5. Contacts: Add from a link moved into More; the head is More and + Add', ch.rows === 0 && ch.btns.join('|') === '⋯More|+ Add', JSON.stringify(ch));
  await moreTool(page, 'Add from a link'); const crewAdd = await page.waitForSelector('.sheet textarea', { timeout: 5000 }).then(() => true, () => false);
  ok('1. Contacts → More → Add from a link opens it', crewAdd); await page.keyboard.press('Escape');
  await ctx.close();

  // 4: a 360 px screen, light; and 1200 px
  for (const [w, scheme] of [[360, 'light'], [1200, 'dark'], [1200, 'light']]) {
    const o = await open({ width: w, scheme });
    await o.page.locator('#page .more-btn').click(); await o.page.waitForSelector('.more-menu');
    const box = await o.page.locator('.more-menu').boundingBox(), b = await o.page.locator('#page .more-btn').boundingBox();
    ok(`4. at ${w} px (${scheme}) the menu is on the screen, under More`, box.x >= 0 && box.x + box.width <= w && box.y >= b.y + b.height - 1, JSON.stringify(box));
    await shot(o.page, `bookings-menu-${w}-${scheme}`);
    await o.page.keyboard.press('Escape');
    await o.page.evaluate(() => window.logiGo('gear')); await o.page.waitForSelector('#page .more-btn');
    await o.page.locator('#page .more-btn').click(); await o.page.waitForSelector('.more-menu');
    await shot(o.page, `gear-menu-${w}-${scheme}`);
    await o.ctx.close();
  }
  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed: ' + (e && e.stack || e)); process.exit(1); });
