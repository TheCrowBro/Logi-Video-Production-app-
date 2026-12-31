// Vdex's own drawings outside the shell: the More menus, the call sheet, the board, the prompter, the role picker, the
// weather, the sheets, the tutorials, and the pages a link opens. No emoji is left where a drawing took its place; a key
// stands only for a row or a group; what a person typed stays as typed; and data saved with a symbol still reads.
const { chromium } = require('playwright');
const { acceptTerms, openCallSheet, openBoard } = require('../helpers.cjs');
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const EMOJI = '\\p{Extended_Pictographic}|[\\u2196-\\u21ff\\u2300-\\u23ff\\u25a0-\\u25bd\\u25c0-\\u27bf\\u2b00-\\u2bff\\u22ef\\uff0b\\u29c9]';
const WX = JSON.stringify({ daily: { time: ['x'], weather_code: [61], temperature_2m_max: [9], temperature_2m_min: [4], precipitation_probability_max: [30], wind_speed_10m_max: [20], wind_gusts_10m_max: [30] } });
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const browser = await chromium.launch(), errors = [];
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: WX }));
  await ctx.addInitScript(acceptTerms());
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5, lon: -0.12 })); });
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
  // the symbols left in a place, and whether each of its rows has a mark (on a key or plain)
  const left = (sel, p = page) => p.evaluate(([s, re]) => { const l = [...document.querySelectorAll(s)]; return l.length ? l.map(e => (e.textContent.match(new RegExp(re, 'gu')) || []).join('')).join('') : 'nothing at ' + s; }, [sel, EMOJI]);
  const marks = (sel, key, p = page) => p.evaluate(([s, k]) => { const l = [...document.querySelectorAll(s)]; return l.length > 0 && l.every(e => { const v = e.querySelector('svg.vi'), r = v && v.getBoundingClientRect(); return v && v.childNodes.length && v.classList.contains('vi-key') === k && r.width >= 12 && r.width <= 40 && v.getAttribute('aria-hidden') === 'true'; }); }, [sel, key]);

  const id = await page.evaluate(d => import('./js/store.js').then(s => { s.loadSample(); const b = s.db.bookings.find(x => /Harbour/.test(x.title)); s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.date = d; delete x.endDate; x.shots = [{ id: 's1', text: 'Wide' }, { id: 's2', text: 'Close', done: true }]; }); return b.id; }), iso(2));
  const open = async () => { await page.evaluate(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), id); await page.waitForSelector('.bk-detail'); };

  await open(); await page.waitForFunction(() => /Light rain/.test(document.querySelector('.wx-bar summary')?.textContent || ''));
  await page.locator('.wx-bar > summary').click();
  ok('the weather is drawn: the line and the card, rain and wind beside their words', (await left('.wx-bar .wx-bar-text, .wx-card .wx-ico, .wx-card .muted:not(.sunline)')) === '' && (await page.locator('.wx-card .wx-ico svg[data-i="rain"]').count()) === 1 && (await page.evaluate(() => { const v = document.querySelector('.wx-card svg[data-i="wind"]'), s = v && v.parentElement; return !!s && /^ wind to 20/.test(s.textContent); })), await left('.wx-bar'));

  await openCallSheet(page); await sleep(300);
  ok('the call sheet’s buttons and its line of state are drawn, plain', (await left('.cs-page .page-head, .cs-page .cs-send')) === '' && await marks('.cs-page .cs-send .btn', false));
  await page.locator('.cs-page .more-btn').click(); await page.waitForSelector('.more-menu');
  ok('each row of its More menu has its mark on a key', (await left('.more-menu')) === '' && await marks('.more-menu .more-ico', true), await left('.more-menu')); await page.keyboard.press('Escape');
  await page.locator('.cs-page .back-btn').click(); await sleep(200); await openBoard(page); await sleep(300);
  ok('the board: its buttons, and the arrow back named by its words alone', (await left('.sb-page .sb-tools, .sb-page .back-btn')) === '' && await marks('.sb-page .sb-tools .btn', false) && (await page.getByRole('button', { name: 'Booking', exact: true }).count()) === 1);

  await page.evaluate(() => import('./js/outside-cal.js').then(m => m.openOutsideCalendars())); await page.waitForSelector('.sheet');
  ok('Outside calendars says no stray “false”', !/\bfalse\b/.test(await page.locator('.sheet').innerText()) && (await left('.sheet')) === '', await page.locator('.sheet').innerText()); await page.keyboard.press('Escape'); await sleep(200);

  await page.evaluate(() => import('./js/role-picker.js').then(m => m.pickRole({ current: 'Gaffer', onPick() {} }))); await page.waitForSelector('.sheet .twirl-ico');
  ok('every group of roles has its key, the chosen role a plain tick', (await left('.sheet')) === '' && await marks('.sheet .twirl-ico', true) && await marks('.sheet .role-tick', false), await left('.sheet')); await page.keyboard.press('Escape'); await sleep(200);

  // the tutorials' prose: a symbol is a drawing there, with its own words where it stands alone
  await page.evaluate(() => import('./js/tutorials.js').then(m => m.openTcGuide())); await sleep(200);
  ok('the timecode guide draws the signs it speaks of', (await page.locator('.sheet p svg.vi').count()) > 10 && (await left('.sheet p')) === '', await left('.sheet p')); await page.keyboard.press('Escape'); await sleep(200);

  // what a person picked for a template stays; the default is a drawing
  const tpl = await page.evaluate(() => Promise.all([import('./js/store.js'), import('./js/workflow.js')]).then(([s, w]) => { s.update(d => { d.projectTemplates = [{ id: 't1', name: 'Dog show', icon: '🐶' }, { id: 't2', name: 'gear', icon: 'gear' }, { id: 't3', name: 'Plain', icon: '📐' }]; }); return w.typeOptions().filter(o => /^t\d$/.test(o[0])).map(o => o[1]); }));
  ok('a template’s own symbol is kept as typed, one called “gear” too; the default one is left out of the list of words', JSON.stringify(tpl) === '["🐶 Dog show","gear gear","Plain"]', tpl);

  // the prompter
  await page.evaluate(() => window.logiGo('tcnotes')); await sleep(400); await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  await page.evaluate(() => { [...document.querySelectorAll('#page [role=tab]')].find(b => b.textContent.trim() === 'Prompter').click(); }); await sleep(300);
  await page.locator('#page .btn', { hasText: 'Open the prompter' }).click(); await page.waitForSelector('.prompter .pr-roll', { state: 'attached' });
  ok('the prompter: Edit, Prompt, Controls, Roll, Play and the rest are drawn', (await left('.pr-modes button, .pr-roll, .pr-play, .pr-panel .btn:not(.pr-look)')) === '' && await marks('.pr-modes button', false) && (await page.locator('.pr-roll svg[data-i="roll"], .pr-play svg[data-i="play"]').count()) === 2, [await left('.pr-modes button'), await left('.pr-roll'), await left('.pr-play'), await left('.pr-panel .btn')]);
  const gap = await page.evaluate(() => { const o = []; for (const s of document.querySelectorAll('.pr-twirl > summary')) { const k = s.querySelector('.vi-key'), t = s.children[1]; if (k && k.getBoundingClientRect().width) o.push(t.getBoundingClientRect().left - k.getBoundingClientRect().right); } return o; });
  ok('a key in the Controls does not touch its title', gap.length > 3 && gap.every(g => g >= 5), gap);

  // a mark is only a picture: a press lands on the button it stands in, which may be drawn again while it is held down
  await page.evaluate(() => { const s = document.querySelector('.prompter'); s.querySelector('.pr-panel-close')?.click(); }); await sleep(200);
  const press = await page.evaluate(() => { const v = document.querySelector('.pr-play svg').getBoundingClientRect(), e = document.elementFromPoint(v.x + v.width / 2, v.y + v.height / 2); return { x: v.x + v.width / 2, y: v.y + v.height / 2, on: e && e.tagName + '.' + (e.getAttribute('class') || '') }; });
  await page.mouse.click(press.x, press.y); await page.waitForFunction(() => /Pause/.test(document.querySelector('.pr-play').textContent)); await page.waitForFunction(() => document.querySelector('.pr-stage')?.dataset.state !== 'count'); await sleep(3600);
  const held = await page.evaluate(() => { const v = document.querySelector('.pr-play svg').getBoundingClientRect(); return [v.x + v.width / 2, v.y + v.height / 2]; });
  await page.mouse.move(held[0] - 60, held[1] - 60); await page.mouse.move(held[0] - 30, held[1] - 20); await page.mouse.move(...held); await sleep(100); await page.mouse.down(); await sleep(700); await page.mouse.up(); await sleep(400);
  ok('Pause works when its mark is pressed and held while the script runs', /Play/.test(await page.locator('.pr-play').textContent()), [press.on, await page.locator('.pr-play').textContent()]);
  await page.locator('.pr-close').click(); await sleep(300);

  // the break's offer of a notification gives way to its answer, whichever part of the button was pressed
  const asked = await ctx.newPage(); asked.on('pageerror', e => errors.push(e.message));
  await asked.addInitScript(() => { let p = 'default'; window.Notification = class { static get permission() { return p; } static async requestPermission() { return (p = 'granted'); } }; });
  await asked.goto(URL); await asked.waitForSelector('#rolodex .drum-btn');
  await asked.evaluate(x => Promise.all([import('./js/store.js'), import('./js/clock.js')]).then(([s, c]) => { for (const what of ['Start', 'Break']) [...c.clockCard(s.byId('bookings', x)).querySelectorAll('button')].find(b => b.textContent.trim().startsWith(what)).click(); }), id);
  await asked.locator('.sheet button', { hasText: 'Notify me' }).waitFor(); const at = await asked.locator('.sheet button:has-text("Notify me") svg').boundingBox();
  await asked.mouse.click(at.x + at.width / 2, at.y + at.height / 2); await asked.waitForFunction(() => /get a notification/.test(document.querySelector('.sheet').textContent));
  ok('the offer of a notification gives way when its mark is the part pressed', (await asked.locator('.sheet button', { hasText: 'Notify me' }).count()) === 0 && (await asked.locator('.sheet button p').count()) === 0); await asked.close();

  // a page still open on a build from before util.js had icon() and the More menu: the calendar's tools are words and marks
  const old = await ctx.newPage(); old.on('pageerror', e => errors.push(e.message));
  await old.route('**/js/bookings-cal.js', async r => { const q = await r.fetch(); await r.fulfill({ response: q, body: (await q.text()).replace("import * as U from './util.js';", "import * as NOW from './util.js'; const { icon: _i, moreButton: _m, ...U } = NOW;") }); });
  await old.goto(URL); await old.waitForSelector('#rolodex .drum-btn'); await old.evaluate(() => window.logiGo('bookings')); await old.waitForSelector('.bk-filters .chip svg.vi path');
  ok('on an older page the calendar’s tools still read right, each with its mark', !/\[object/.test(await old.locator('#page').textContent()) && (await old.locator('#page .subactions .btn svg.vi-key').count()) > 5, (await old.locator('#page').textContent()).slice(0, 300)); await old.close();

  // the pages a link opens: they have no styles.css, so the drawings are sized there
  const links = await page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/crew-link.js'), import('./js/share-out.js')]).then(async ([s, c, o]) => { s.update(d => { d.profile.name = 'Pat Producer'; }); return [await c.crewLink(s.byId('bookings', x)), await o.contactLink()]; }), id);
  for (const [i, what] of ['shoot info', 'contact card'].entries()) {
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(URL + links[i].slice(links[i].lastIndexOf('/') + 1)); await p.waitForSelector('.btn.primary');
    const s = await p.evaluate(() => { const v = document.querySelector('.btn.primary svg.vi'), r = v.getBoundingClientRect(), g = document.createRange(); g.selectNode(v.nextSibling); return { w: r.width, gap: g.getBoundingClientRect().left - r.right, text: document.body.innerText }; });
    ok(`the ${what} page: its marks the size of the words, with room beside them, and no stray “false”`, s.w >= 14 && s.w <= 26 && s.gap >= 3 && !/^false$/m.test(s.text) && (await left('.btn', p)) === '', { w: s.w, gap: s.gap, left: await left('.btn', p) });
    await p.close();
  }
  ok('no errors', errors.length === 0, errors); await browser.close();
})();
