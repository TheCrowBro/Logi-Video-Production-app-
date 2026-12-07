// ⋯ More on the stripboard and the call sheet (Vdex 1.7.6, what the owner asked for on 7 December 2026): the rows of
// loose buttons go into one menu at the top right of each page.
//  1. the stripboard's head is ‹ Booking and ⋯ More ("More stripboard tools"), on one line at 360 px; More holds Add a
//     banner and Add a day always, and Spread over the days, Group unscheduled by location, Cast (n) and Print the
//     board once the board has scenes, each with a line on what it does, and each still works from there;
//     Scenes from a script and ＋ Scene stay on the page (Scenes from a script the main button while the board is
//     empty); the .sb-tools2 row and the Banner and Day buttons are gone; a board with no shooting days says so with
//     a ＋ Add a day button of its own, which works;
//  2. the call sheet's head is ‹ Booking, ⋯ More ("More call sheet tools") and ✏️ Edit sheet, on one line at 360 px;
//     More holds Save PDF, Share, Web page and Copy text, and Mark as sent while the sheet has content and is not sent;
//     each works; 🖨 Print (the main button) and ✉ Email crew stay on the page, and nothing else of the old row does;
//     while the sheet is being edited the head is Cancel and ✓ Done, with no More.
// Screenshots at 360 px when SHOTS is set.
const { chromium } = require('playwright');
const { acceptTerms, moreTool, moreHas, openBoard } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, colorScheme: 'dark' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms().content);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const shot = async name => { if (SHOTS) { await sleep(300); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); } };
  const id = await page.evaluate(([d0, d1]) => import('./js/store.js').then(s => {
    s.loadSample();
    const b = s.db.bookings.find(x => /Harbour/.test(x.title));
    s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.date = d0; x.endDate = d1; delete x.board; x.callSheet = {}; x.updatedAt = Date.now(); });
    return b.id;
  }), [iso(3), iso(4)]);
  const toBooking = async () => { await page.evaluate(() => window.logiGo('bookings')); await page.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), id); await page.waitForSelector('.bk-detail'); await sleep(300); };
  const menu = async scope => { await page.locator(`${scope} .page-head .more-btn`).click(); await page.waitForSelector('.more-menu');
    const out = await page.locator('.more-menu .more-item').evaluateAll(l => l.map(b => ({ name: b.querySelector('.more-name').textContent, sub: b.querySelector('.more-sub')?.textContent || '' })));
    await page.keyboard.press('Escape'); await sleep(100); return out; };
  const oneLine = scope => page.evaluate(sc => { const t = [...document.querySelectorAll(`${sc} .page-head .btn`)].map(b => b.getBoundingClientRect()); const ph = document.querySelector(`${sc} .page-head`).getBoundingClientRect();
    return { one: Math.max(...t.map(r => r.top)) - Math.min(...t.map(r => r.top)) < 20, inside: t.every(r => r.right <= ph.right + 1 && r.left >= ph.left - 1), wide: document.documentElement.scrollWidth <= innerWidth + 1, n: t.length }; }, scope);
  const plan = () => page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/board.js')]).then(([s, b]) => { const p = b.boardPlan(s.byId('bookings', x)); return { days: p.days.length, pool: p.pool.filter(i => i.type === 'scene').map(i => i.set), list: s.byId('bookings', x).board?.list || [] }; }), id);

  // ---------------------------------- 1. the stripboard ----------------------------------
  await toBooking(); await openBoard(page); await page.waitForSelector('.sb-page .sb-board');
  const sbHead = await page.evaluate(() => [...document.querySelector('.sb-page .page-head').children].map(e => (e.classList.contains('back-btn') ? 'Back' : e.classList.contains('more-btn') ? 'More' : e.textContent.trim())));
  ok('1. the stripboard\'s head is ‹ Booking, then ⋯ More', sbHead.join('|') === 'Back|More', sbHead.join('|'));
  let line = await oneLine('.sb-page');
  ok('1. …on one line at 360 px, inside the page', line.one && line.inside && line.wide && line.n === 2, JSON.stringify(line));
  const sbMore = page.locator('.sb-page .page-head .more-btn');
  ok('1. More is named for a screen reader and keeps its place across a redraw', (await sbMore.getAttribute('aria-label')) === 'More stripboard tools' && (await sbMore.getAttribute('data-fk')) === 'sb-more' && (await sbMore.getAttribute('aria-haspopup')) === 'menu');
  let items = await menu('.sb-page');
  ok('1. on an empty board More holds Add a banner and Add a day, each with a line on what it does', items.map(i => i.name).join('|') === 'Add a banner|Add a day' && items.every(i => i.sub), JSON.stringify(items));
  const tools = await page.locator('.sb-page .sb-tools button').evaluateAll(l => l.map(b => ({ t: b.textContent.trim(), primary: b.classList.contains('primary') })));
  ok('1. Scenes from a script (the main button while the board is empty) and ＋ Scene stay on the page', tools.map(t => t.t).join('|') === '📄 Scenes from a script|＋ Scene' && tools[0].primary, JSON.stringify(tools));
  const loose = async () => page.evaluate(() => [...document.querySelectorAll('.sb-page button')].filter(b => !b.closest('#sb-shots') && /Banner|Spread over|Group unscheduled|Cast \(|🖨 Print|＋ Day/.test(b.textContent)).map(b => b.textContent.trim()));
  ok('1. the row of tools is gone: no .sb-tools2, no Banner or Day button on the page', (await page.locator('.sb-tools2').count()) === 0 && (await loose()).length === 0, (await loose()).join('|'));
  ok('1. the legend, the first-time help and the shot list stay', (await page.locator('.sb-page .sb-legend').count()) === 1 && /Start from the script/.test(await page.locator('.sb-page').innerText()) && (await page.locator('#sb-shots').count()) === 1);
  await shot('board-more-empty-360');

  // Each item works from More
  await moreTool(page, 'Add a day'); await sleep(300);
  ok('1. Add a day adds a shooting day', (await plan()).days === 3);
  await page.locator('.sb-break-x').last().click(); await sleep(300);
  await moreTool(page, 'Add a banner'); await page.waitForSelector('.sheet form');
  ok('1. Add a banner opens the banner form', /banner/i.test(await page.locator('.sheet h2').last().innerText()));
  await page.locator('.sheet').last().locator('input').first().fill('Company move'); await page.locator('.sheet').last().locator('button[type=submit]').click(); await sleep(400);
  ok('1. …and the banner goes on the board', (await page.locator('.sb-banner', { hasText: 'Company move' }).count()) === 1);
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); // the test's scenes, as an import would leave them
    b.board.list.push(...[['1', 'YARD', 'EXT'], ['2', 'HALL', 'INT'], ['3', 'YARD', 'EXT'], ['4', 'HALL', 'INT']].map(([n, set, ie]) => ({ id: 'sc' + n, type: 'scene', scene: n, set, ie, tod: 'DAY', eighths: 8, cast: n === '2' ? ['ANN'] : ['TOM'] })));
    b.board.cast = ['TOM', 'ANN']; b.board.updatedAt = Date.now(); b.updatedAt = Date.now(); })), id);
  await sleep(400);
  items = await menu('.sb-page');
  ok('1. with scenes More holds every board tool, in order, each with its line', items.map(i => i.name).join('|') === 'Add a banner|Add a day|Spread over the days|Group unscheduled by location|Cast (2)|Print the board' && items.every(i => i.sub), JSON.stringify(items));
  ok('1. …and Scenes from a script is no longer the main button', !(await page.locator('.sb-page .sb-tools button').first().evaluate(b => b.classList.contains('primary'))));
  ok('1. …and still no loose row of tools', (await page.locator('.sb-tools2').count()) === 0 && (await loose()).length === 0, (await loose()).join('|'));
  await moreTool(page, 'Group unscheduled by location'); await sleep(300);
  let pl = await plan();
  ok('1. Group unscheduled by location puts the scenes at the same set together', pl.pool.join('|') === 'HALL|HALL|YARD|YARD', pl.pool.join('|'));
  ok('1. …and the focus is back on More after the redraw', await page.evaluate(() => document.activeElement && document.activeElement.dataset.fk === 'sb-more'));
  await moreTool(page, 'Spread over the days'); await sleep(400);
  pl = await plan();
  ok('1. Spread over the days shares every scene out over the days', pl.pool.length === 0 && pl.days === 2, JSON.stringify(pl.pool));
  await moreTool(page, /^Cast \(/); await page.waitForSelector('.sb-cast-list');
  ok('1. Cast (2) opens the cast list', (await page.locator('.sb-cast-list li').count()) === 2);
  await page.keyboard.press('Escape'); await sleep(200);
  ok('1. …and closing it gives the focus back to More', await page.evaluate(() => document.activeElement && document.activeElement.dataset.fk === 'sb-more'));
  await page.evaluate(() => { window.print = () => {}; });
  await moreTool(page, 'Print the board'); await sleep(250);
  const printed = await page.evaluate(() => { const r = document.getElementById('print-root'); const t = r ? r.innerText : ''; window.dispatchEvent(new Event('afterprint')); return t; });
  ok('1. Print the board prints the stripboard', /STRIPBOARD/.test(printed) && /YARD/.test(printed), printed.slice(0, 80));
  await shot('board-more-360');

  // A board with no shooting days
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.board.list = b.board.list.filter(i => i.type !== 'break'); b.board.updatedAt = Date.now(); b.updatedAt = Date.now(); })), id);
  await sleep(400);
  const warn = page.locator('.sb-page .warn', { hasText: 'no shooting days' });
  ok('1. a board with no shooting days says so, with a button that adds one', (await warn.count()) === 1 && (await warn.locator('button', { hasText: 'Add a day' }).count()) === 1);
  await warn.locator('button', { hasText: 'Add a day' }).click(); await sleep(400);
  ok('1. …which adds a shooting day, and the warning goes', (await plan()).days === 1 && (await page.locator('.sb-page .warn', { hasText: 'no shooting days' }).count()) === 0);
  ok('1. …and the focus lands on ＋ Scene, not lost', await page.evaluate(() => document.activeElement && document.activeElement.dataset.fk === 'add'));
  line = await oneLine('.sb-page');
  ok('1. the head is still on one line', line.one && line.inside && line.wide, JSON.stringify(line));

  // ---------------------------------- 2. the call sheet ----------------------------------
  await page.evaluate(x => import('./js/pages/bookings.js').then(m => m.openBooking(x, { view: 'callsheet' })), id); await page.waitForSelector('.cs-page .cs-doc'); await sleep(300);
  const csHead = await page.evaluate(() => { const ph = document.querySelector('.cs-page .page-head'); return [ph.children[0].classList.contains('back-btn') ? 'Back' : '?', ...[...ph.querySelectorAll('.actions > *')].map(b => (b.classList.contains('more-btn') ? 'More' : b.textContent.trim()))]; });
  ok('2. the call sheet\'s head is ‹ Booking, then ⋯ More and ✏️ Edit sheet', csHead.join('|') === 'Back|More|✏️ Edit sheet', csHead.join('|'));
  line = await oneLine('.cs-page');
  ok('2. …on one line at 360 px, inside the page', line.one && line.inside && line.wide && line.n === 3, JSON.stringify(line));
  const csMore = page.locator('.cs-page .page-head .more-btn');
  ok('2. More is named for a screen reader and keeps its place across a redraw', (await csMore.getAttribute('aria-label')) === 'More call sheet tools' && (await csMore.getAttribute('data-fk')) === 'cs-more');
  items = await menu('.cs-page');
  ok('2. on an empty sheet More holds Save PDF, Share, Web page and Copy text, each with a line (no Mark as sent: nothing to send)', items.map(i => i.name).join('|') === 'Save PDF|Share|Web page|Copy text' && items.every(i => i.sub), JSON.stringify(items));
  const kept = async () => page.evaluate(() => [...document.querySelectorAll('.cs-page button, .cs-page a.btn')].filter(b => !b.closest('.page-head') && !b.closest('.cs-paper')).map(b => b.textContent.trim()));
  let k = await kept();
  ok('2. Print (the main button) and Email stay on the page, and nothing else of the old row', k.includes('🖨 Print') && k.some(t => /^✉ Email/.test(t)) && !k.some(t => /Save PDF|Share|Web page|Copy text|Mark as sent/.test(t)) && (await page.locator('.cs-page .cs-send .btn.primary').innerText()) === '🖨 Print', k.join('|'));
  ok('2. the footnote says Save PDF and Web page are in ⋯ More', /In ⋯ More, Save PDF makes a file for the share sheet and Web page makes a file/.test(await page.locator('.cs-page > p.small.muted').last().innerText()));
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.callSheet = { generalCall: '08:00' }; b.updatedAt = Date.now(); })), id);
  await sleep(400);
  items = await menu('.cs-page');
  ok('2. with content and not sent, More also holds Mark as sent', items.map(i => i.name).join('|') === 'Save PDF|Share|Web page|Copy text|Mark as sent', items.map(i => i.name).join('|'));
  k = await kept();
  ok('2. …and the status line has no Mark as sent button of its own', !k.some(t => /Mark as sent/.test(t)), k.join('|'));
  await shot('callsheet-more-360');
  await moreTool(page, 'Mark as sent'); await sleep(400);
  ok('2. Mark as sent marks it sent', /Sent/.test(await page.locator('.cs-page .status-line').innerText()));
  ok('2. …the focus is back on More, and More no longer offers it', await page.evaluate(() => document.activeElement && document.activeElement.dataset.fk === 'cs-more') && !(await moreHas(page, 'Mark as sent', '.cs-page')));
  const [pdf] = await Promise.all([page.waitForEvent('download'), moreTool(page, 'Save PDF')]);
  ok('2. Save PDF saves a PDF', /\.pdf$/.test(pdf.suggestedFilename()), pdf.suggestedFilename());
  const [web] = await Promise.all([page.waitForEvent('download'), moreTool(page, 'Web page')]);
  ok('2. Web page saves a web page', /\.html$/.test(web.suggestedFilename()), web.suggestedFilename());
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await moreTool(page, 'Copy text'); await sleep(300);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  ok('2. Copy text copies the sheet', /Harbour/i.test(copied) && /08:00/.test(copied), copied.slice(0, 60));
  await page.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d; }; });
  await moreTool(page, 'Share'); await sleep(300);
  const shared = await page.evaluate(() => window.__shared);
  ok('2. Share hands the sheet to the share sheet', shared && /^Call sheet — /.test(shared.title) && /08:00/.test(shared.text), JSON.stringify(shared && shared.title));

  // Editing: Cancel and ✓ Done, no More
  await page.getByRole('button', { name: 'Edit sheet' }).click(); await page.waitForSelector('.cs-paper.editing');
  const editHead = await page.evaluate(() => [...document.querySelectorAll('.cs-page .page-head .actions > *')].map(b => b.textContent.trim()));
  ok('2. while editing the head is Cancel and ✓ Done, with no More', editHead.join('|') === 'Cancel|✓ Done' && (await page.locator('.cs-page .more-btn').count()) === 0, editHead.join('|'));
  line = await oneLine('.cs-page');
  ok('2. …on one line too', line.one && line.inside && line.wide, JSON.stringify(line));
  await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForFunction(() => !document.querySelector('.cs-paper.editing'));
  ok('2. Cancel brings More back', (await page.locator('.cs-page .page-head .more-btn').count()) === 1);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
