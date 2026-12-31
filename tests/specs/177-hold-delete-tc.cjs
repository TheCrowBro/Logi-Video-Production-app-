// What the owner asked for on 5 December 2026: on a phone, deleting an item on any page is a press and hold, with an
// "Are you sure?" first (js/util.js holdDelete, as a booking card does). Here, Timecode notes: a log's card in the list of
// logs, and a note or a take in a log. Their Delete / ✕ buttons stay as they were. On a computer a hold does nothing.
const { chromium } = require('playwright');
const { acceptTerms, holdPress } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async phone => {
    const ctx = await browser.newContext(phone ? { viewport: { width: 412, height: 900 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block' } : { viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); localStorage.removeItem('logi-tclog'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => {
      const at = new Date().toISOString();
      s.upsert('logs', { id: 'log-a', title: 'A-cam day 1', rate: '25', created: '2026-12-01T09:00:00.000Z', notes: [
        { id: 'n-1', frames: 1000, text: 'Plane overhead', at },
        { id: 'n-2', frames: 2000, text: 'Great reaction', at, kind: 'roll', dur: '00:12' },
      ] });
      s.upsert('logs', { id: 'log-b', title: 'B-cam day 1', rate: '25', created: '2026-12-02T09:00:00.000Z', notes: [] });
    }));
    await page.evaluate(() => window.logiGo('tcnotes')); await page.waitForSelector('#page .list .card');
    return { ctx, page };
  };
  const store = (page, f, arg) => page.evaluate(f, arg);
  const sheetTitle = page => page.evaluate(() => { const s = document.querySelector('.sheet'); return s ? s.getAttribute('aria-label') : null; });
  const keep = async page => { await page.locator('.sheet button', { hasText: 'Keep it' }).click(); await sleep(400); };
  const del = async page => { await page.locator('.sheet button', { hasText: 'Delete' }).click(); await sleep(400); };

  const { ctx, page } = await open(true);
  const card = () => page.locator('#page .list .card', { hasText: 'B-cam day 1' });

  // A log's card
  await holdPress(page, card()); await sleep(300);
  ok('log: a hold opens "Delete this timecode log?"', (await page.locator('.sheet').count()) === 1 && (await sheetTitle(page)) === 'Delete this timecode log?', await sheetTitle(page));
  const logSheet = await page.locator('.sheet').innerText();
  ok('…naming the log and asking "Are you sure"', /B-cam day 1/.test(logSheet) && /Are you sure/.test(logSheet));
  await keep(page);
  ok('log: Keep it keeps it, and the hold did not open the log', (await card().count()) === 1 && (await page.locator('.sheet').count()) === 0 && (await page.locator('#page .tc-clock').count()) === 0
    && await store(page, () => import('./js/store.js').then(s => !!s.byId('logs', 'log-b'))));
  await holdPress(page, card()); await sleep(300); await del(page);
  ok('log: Delete takes it from the store and the page', (await card().count()) === 0 && await store(page, () => import('./js/store.js').then(s => !s.byId('logs', 'log-b'))));
  ok('…with a toast', /Timecode log deleted/.test(await page.locator('.toast').allInnerTexts().then(t => t.join(' '))));
  ok('…and the other log stays, its page not opened', (await page.locator('#page .list .card', { hasText: 'A-cam day 1' }).count()) === 1 && (await page.locator('#page .tc-clock').count()) === 0);

  // A note and a take inside a log
  await page.locator('#page .list .card', { hasText: 'A-cam day 1' }).click(); await page.waitForSelector('#page .tc-note');
  for (const [id, what, name] of [['n-1', 'note', 'Plane overhead'], ['n-2', 'take', 'Great reaction']]) {
    const row = () => page.locator(`#page .tc-note[data-id="${id}"]`);
    // the gap at the row's right, under the ✕: the timecode, the text and the ✕ are controls of their own
    const box = await row().boundingBox();
    const at = { x: box.width - 22, y: box.height - 6 };
    await holdPress(page, row(), at); await sleep(300);
    ok(`${what}: a hold opens "Delete this ${what}?"`, (await page.locator('.sheet').count()) === 1 && (await sheetTitle(page)) === `Delete this ${what}?`, await sheetTitle(page));
    const t = await page.locator('.sheet').innerText();
    ok(`…naming it and asking "Are you sure"`, t.includes(name) && /Are you sure/.test(t));
    await keep(page);
    ok(`${what}: Keep it keeps it, and nothing else opened`, (await row().count()) === 1 && (await page.locator('.sheet').count()) === 0
      && await store(page, i => import('./js/store.js').then(s => s.byId('logs', 'log-a').notes.some(n => n.id === i)), id),
      JSON.stringify([await row().count(), await page.locator('.sheet').count(), await sheetTitle(page)]));
    await holdPress(page, row(), at); await sleep(300); await del(page);
    ok(`${what}: Delete takes it from the store and the page`, (await row().count()) === 0 && (await page.locator('.sheet').count()) === 0
      && await store(page, i => import('./js/store.js').then(s => !s.byId('logs', 'log-a').notes.some(n => n.id === i)), id));
    ok('…with a toast', new RegExp(`${what[0].toUpperCase() + what.slice(1)} deleted`).test(await page.locator('.toast').allInnerTexts().then(x => x.join(' '))));
  }
  ok('the log is still open after its notes went', (await page.locator('#page .tc-clock').count()) === 1 && await store(page, () => import('./js/store.js').then(s => !!s.byId('logs', 'log-a'))));

  // While a note's text is being typed, a long press on it is the text's (selecting words), not the hold
  await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.logs.find(l => l.id === 'log-a').notes.push({ id: 'n-3', frames: 3000, text: 'Boom in shot', at: new Date().toISOString() }); })));
  await page.waitForSelector('#page .tc-note[data-id="n-3"]');
  await page.locator('#page .tc-note[data-id="n-3"] .tc-text').focus();
  await holdPress(page, page.locator('#page .tc-note[data-id="n-3"] .tc-text')); await sleep(300);
  ok('a long press in the text being typed does not ask to delete', (await page.locator('.sheet').count()) === 0);
  // A note redrawn under the finger (a linked device's note arriving) mid-press: the old row's timer must not fire later
  await page.locator('#page .tc-note[data-id="n-3"] .tc-text').blur(); await sleep(200);
  { const b = await page.locator('#page .tc-note[data-id="n-3"]').boundingBox();
    await page.mouse.move(b.x + b.width - 22, b.y + b.height - 6); await page.mouse.down(); await sleep(500);
    await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.logs.find(l => l.id === 'log-a').notes.push({ id: 'n-4', frames: 4000, text: 'From the other device', at: new Date().toISOString() }); })));
    await sleep(300); await page.mouse.up(); await sleep(3200);
    ok('a row redrawn while pressed does not ask to delete seconds after the finger lifted', (await page.locator('.sheet').count()) === 0 && (await page.locator('#page .tc-note[data-id="n-3"]').count()) === 1); }
  await ctx.close();

  // A computer: holding does nothing, the Delete buttons are the way
  const pc = await open(false);
  await holdPress(pc.page, pc.page.locator('#page .list .card', { hasText: 'B-cam day 1' })); await sleep(400);
  ok('computer: a hold on a log asks nothing, and the click opens the log as before', (await pc.page.locator('.sheet').count()) === 0 && (await pc.page.locator('#page .tc-clock').count()) === 1
    && await store(pc.page, () => import('./js/store.js').then(s => !!s.byId('logs', 'log-b'))));
  await pc.ctx.close();

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + e.message); process.exit(1); });
