// Vdex's own icons on the pages (js/pages, the Team page apart: it has its own spec):
//  1. no page's code holds an emoji or a sign used as an icon any more: what is left is text (a take's note and its
//     rating in an exported file, an arrow inside a sentence);
//  2. every drawing a page asks for by name is one js/icons.js has;
//  3. what stands for a section or a menu row is on its key, what is in a button, a chip or a line of text is plain;
//  4. controls that are a drawing alone keep their names; the kinds in the service log's list are words alone;
//  5. every page fits a phone, the Mark bar under a script keeps its four buttons on two rows there, and nothing throws.
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const { acceptTerms, openTwirl } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const SIGN = /[\u{1F000}-\u{1FAFF}\u2190-\u21FF\u2300-\u23FF\u2460-\u27BF\u29C9\u2B00-\u2BFF\uFF0B]/gu;
(async () => {
  const dir = path.join(process.env.VDEX_ROOT, 'js', 'pages'), files = fs.readdirSync(dir).filter(f => f !== 'team.js'), left = [], asked = [];
  for (const f of files) fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, i) => {
    if (/^\s*\/[/*]/.test(l)) return;
    for (const m of l.matchAll(/\bicon\('([^']+)'/g)) asked.push(m[1]);
    for (const m of l.matchAll(/twirl\('[a-z]+', '([^']+)'/g)) if (f === 'bookings.js') asked.push(m[1]);
    const code = l.replace(/\s\/\/ .*$/, '').replace(/\S ?→ \S/g, '').replace(/▶ Take \$/g, '').replace(/' ★ Good'|' ✕ No good'/g, ''); // (kept: they are words of a sentence, or of a file)
    const found = code.match(SIGN); if (found) left.push(`${f}:${i + 1} ${found.join('')}`);
  });
  ok('1. no emoji or sign is used as an icon in the pages’ code', left.length === 0, left.join(', '));
  const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(() => localStorage.setItem('logi-tour', 'done'));
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.VDEX_URL); await page.waitForSelector('#rolodex .drum-btn');
  const names = await page.evaluate(() => import('./js/icons.js').then(m => m.NAMES)), unknown = [...new Set(asked)].filter(n => !names.includes(n));
  ok(`2. each of the ${new Set(asked).size} drawings asked for is in the set`, asked.length > 100 && unknown.length === 0, unknown.join(', '));
  const id = await page.evaluate(async () => { const s = await import('./js/store.js'); s.loadSample(); return s.db.bookings.find(x => /Harbour/.test(x.title)).id; });
  await page.evaluate(async i => (await import('./js/pages/bookings.js')).openBooking(i), id);
  await openTwirl(page, 'bk-callsheet'); await page.waitForFunction(() => [...document.querySelectorAll('.bk-detail .twirl-ico svg')].every(s => s.childNodes.length));
  const bk = await page.evaluate(() => ({ folds: document.querySelectorAll('.bk-tw > summary').length, keys: document.querySelectorAll('.bk-tw > summary .twirl-ico > svg.vi-key[aria-hidden=true]').length, hero: [...document.querySelectorAll('.bk-detail .hero svg.vi')].map(s => s.getAttribute('class') + ' ' + s.dataset.i), open: document.querySelector('#bk-callsheet .twirl-body button').textContent.trim(), openSvg: !!document.querySelector('#bk-callsheet .twirl-body button > svg.vi:not(.vi-key)') }));
  ok('3. every fold of a booking has its drawing on a key; its address line and its button have plain ones', bk.folds >= 11 && bk.keys === bk.folds && bk.hero.includes('vi venues') && !bk.hero.some(c => /vi-key/.test(c)) && bk.open === 'Open the call sheet' && bk.openSvg, JSON.stringify(bk));
  await page.locator('#page .more-btn').first().click();
  const menu = await page.evaluate(() => [...document.querySelectorAll('.more-menu .more-ico')].map(x => !!x.querySelector('svg.vi-key') && !x.textContent.trim()));
  ok('3. every row of its More menu has its drawing on a key', menu.length > 6 && menu.every(Boolean), JSON.stringify(menu)); await page.keyboard.press('Escape');
  await page.evaluate(() => window.logiGo('gear')); await page.waitForSelector('.gear-card');
  const gear = await page.evaluate(() => ({ chip: [...document.querySelectorAll('.loc-chip')].every(c => c.querySelector('svg.vi:not(.vi-key)[data-i=venues]')), acts: [...document.querySelectorAll('.gear-card .icon-btn')].every(b => b.getAttribute('aria-label') && b.querySelector('svg.vi:not(.vi-key)') && !b.textContent.trim()) }));
  ok('3, 4. Equipment: the place chips and the card’s buttons are plain, and the buttons keep their names', gear.chip && gear.acts, JSON.stringify(gear));
  await page.locator('.gear-card .icon-btn[title="Service log"]').first().click(); await page.getByRole('button', { name: '+ Log an entry' }).click();
  const kinds = await page.locator('.sheet select[data-key=kind] option').allTextContents();
  ok('4. the kinds of a service log entry are words alone', kinds.join('|') === 'Service|Sensor / lens clean|Calibration|Check / test|Repair|Firmware update|Other', kinds.join('|'));
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn');
  const wide = [], bare = [];
  for (const p of files.map(f => f.slice(0, -3))) {
    await page.evaluate(x => window.logiGo(x), p); await page.waitForSelector('#page h1, #page .page-head'); await page.waitForTimeout(250);
    const r = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, bare: [...document.querySelectorAll('#page button, #page a')].filter(b => b.querySelector('svg.vi') && !b.textContent.trim() && !b.getAttribute('aria-label')).length }));
    if (r.over > 0) wide.push(p + ' ' + r.over); if (r.bare) bare.push(p);
  }
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await page.locator('.tc-views button', { hasText: 'Script' }).click(); await page.waitForSelector('.sc-bar .sc-edit svg');
  const rows = await page.evaluate(() => [...new Set([...document.querySelectorAll('.sc-bar .btn')].map(b => Math.round(b.getBoundingClientRect().top)))].length);
  // (three where the machine's own font is a wide one, as in 1.8.3 there)
  const wideFont = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'), f = getComputedStyle(document.body); c.font = '600 16px ' + f.fontFamily; return c.measureText('Prompt from here').width > 136; });
  ok('5. the four buttons of a script’s Mark bar stand on two rows', rows === (wideFont ? 3 : 2), rows + ' rows, wide font ' + wideFont);
  // An item with no place: its chip is one row, as the others' are (it has the class of an empty page's box, too).
  const chip = await page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.gear.push({ id: 'g_noplace', name: 'No place yet', qty: 1, category: 'Camera', updatedAt: Date.now() }); }); await window.logiGo('gear'); await new Promise(r => setTimeout(r, 500)); const c = document.querySelector('.loc-chip.empty'), o = document.querySelector('.loc-chip:not(.empty)'); return [c, o].map(x => x && Math.round(x.getBoundingClientRect().height)); });
  ok('5. the place chip of an item with no place is no higher than the others', chip[0] > 0 && chip[0] <= chip[1] + 6, chip.join(' and '));
  // The work clock's three buttons on the narrowest phone with the largest text.
  await page.setViewportSize({ width: 320, height: 700 });
  const clock = await page.evaluate(async () => { document.documentElement.dataset.text = 'xlarge'; const s = await import('./js/store.js'), c = await import('./js/clock.js'); const b = s.db.bookings.find(x => /Harbour/.test(x.title)); [...c.clockCard(b).querySelectorAll('button')].find(x => /Start/.test(x.textContent)).click(); await window.logiGo('gear'); await new Promise(r => setTimeout(r, 600)); return { size: getComputedStyle(document.documentElement).fontSize, there: !!document.querySelector('.clock-btns')?.getClientRects().length, over: document.documentElement.scrollWidth - innerWidth }; });
  ok('5. with the work clock running a page still fits a 320 px phone at the largest text', clock.there && clock.over <= 0, JSON.stringify(clock));
  ok('4. no control that is a drawing alone is without a name', bare.length === 0, bare.join(', '));
  ok('5. every page fits a phone 375 px wide', wide.length === 0, wide.join(', ')); ok('5. nothing threw', errors.length === 0, errors.join(' / '));
  await browser.close();
})();
