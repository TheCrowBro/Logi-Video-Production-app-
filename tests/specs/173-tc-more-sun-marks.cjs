// What the owner asked for on 5 December 2026, after More came to Bookings, Equipment and Crew:
//  1. Timecode notes gets More too: Guide, Link device and Prompter go in it, + New log stays beside it, and a linked
//     device still shows as a pill on the page (it is a state, not a tool);
//  2. the sun graph in Field tools gets a chip for each of the day's times (first light, sunrise, golden hour, solar
//     noon, sunset, blue hour, last light): each one switches its line or band on the graph on and off, and the choice
//     is remembered on this device;
//  3. the Calendar & email sheet no longer ends in the word "false" where a phone has no calendar of its own;
//  4. Outlook / Microsoft 365 two-way sync is hidden from the app for now: its code stays (spec 95 drives it with the
//     test switch), and an account already connected keeps its status line, Sync now and Disconnect.
// Screenshots at 360 px, dark and light.
const { chromium } = require('playwright');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ width = 412, height = 900, scheme = 'dark', ctx = null } = {}) => {
    ctx = ctx || await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', colorScheme: scheme });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); try { if (!localStorage.getItem('logi-loc')) localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5074, lon: -0.1278 })); } catch (e) { /* ignore */ } });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };
  const shot = async (page, name) => { if (SHOTS) await sleep(400), await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

  // 1. Timecode notes
  const { ctx, page } = await open();
  await page.evaluate(() => window.logiGo('tcnotes')); await page.waitForSelector('#page .page-head .more-btn');
  const head = await page.evaluate(() => [...document.querySelectorAll('#page .page-head .actions > *')].map(b => b.className.includes('more-btn') ? 'More' : b.textContent.trim()));
  ok('the timecode page head is More and + New log, nothing else', JSON.stringify(head) === '["More","+ New log"]', JSON.stringify(head));
  ok('More is named for a screen reader', (await page.locator('#page .more-btn').getAttribute('aria-label')) === 'More timecode tools');
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  const items = await page.locator('.more-menu .more-name').allInnerTexts();
  ok('More holds the Guide, Link device and the Prompter', JSON.stringify(items) === '["Guide","Link device","Prompter"]', JSON.stringify(items));
  await shot(page, 'tc-more-360-dark');
  await page.getByRole('menuitem', { name: 'Guide' }).click(); await page.waitForSelector('.sheet .tc-guide-body');
  ok('Guide opens the timecode guide', (await page.locator('.sheet .tc-guide-body').count()) === 1);
  await page.keyboard.press('Escape'); await sleep(300);
  ok('…and gives the focus back to More', await page.evaluate(() => document.activeElement?.dataset.fk === 'tc-more'));
  await moreTool(page, 'Prompter'); await page.waitForSelector('.sheet[aria-label="Add script"]');
  ok('Prompter, with no script yet, asks for one', (await page.locator('.sheet[aria-label="Add script"]').count()) === 1);
  await page.keyboard.press('Escape'); await sleep(300);
  await moreTool(page, 'Link device'); await sleep(500);
  ok('Link device opens the pairing sheet', (await page.locator('.sheet').count()) === 1, await page.locator('.sheet').first().getAttribute('aria-label'));
  await page.keyboard.press('Escape'); await sleep(300);
  const linked = await page.evaluate(() => import('./js/link.js').then(async l => { l.link.status = 'connected'; l.link.peer = { name: 'Edit laptop' }; await import('./js/pages/tcnotes.js'); window.logiGo('crew'); await new Promise(r => setTimeout(r, 200)); window.logiGo('tcnotes'); await new Promise(r => setTimeout(r, 400));
    return { pill: document.querySelector('#page .page-head .linked-pill')?.textContent || '', more: !!document.querySelector('#page .page-head .more-btn') }; }));
  ok('linked: the pill shows the other device on the page, beside More', /Edit laptop/.test(linked.pill) && linked.more, JSON.stringify(linked));
  await page.locator('#page .more-btn').click(); await page.waitForSelector('.more-menu');
  const items2 = await page.locator('.more-menu .more-name').allInnerTexts();
  ok('…and Link device leaves the menu while the pill is there', JSON.stringify(items2) === '["Guide","Prompter"]', JSON.stringify(items2));
  await page.keyboard.press('Escape');
  await page.evaluate(() => import('./js/link.js').then(l => { l.link.status = 'off'; l.link.peer = null; }));

  // 2. The sun graph
  await page.evaluate(() => window.logiGo('field')); await page.waitForSelector('.sun-marks');
  const chips = () => page.evaluate(() => [...document.querySelectorAll('.sun-mark')].map(b => [b.textContent.trim(), b.getAttribute('aria-pressed')]));
  const c0 = await chips();
  ok('a chip for each of the day’s times', JSON.stringify(c0.map(c => c[0])) === '["First light","Sunrise","Golden hour","Solar noon","Sunset","Blue hour","Last light"]', JSON.stringify(c0));
  ok('sunrise and sunset are on to begin with, as the graph was', JSON.stringify(c0.filter(c => c[1] === 'true').map(c => c[0])) === '["Sunrise","Sunset"]');
  const svg = () => page.evaluate(() => ({ bands: [...document.querySelectorAll('.sun-svg .band')].map(b => b.getAttribute('class')), ticks: [...document.querySelectorAll('.sun-svg .tick')].map(b => b.getAttribute('class')), label: document.querySelector('.sun-svg').getAttribute('aria-label') }));
  const g0 = await svg();
  ok('…drawn as two lines and no bands', g0.ticks.length === 2 && g0.bands.length === 0 && /Sunrise, Sunset/.test(g0.label), JSON.stringify(g0));
  await page.locator('.sun-mark', { hasText: 'Golden hour' }).click(); await sleep(150);
  const g1 = await svg();
  ok('Golden hour shades the morning and the evening golden hour', g1.bands.filter(b => /mark-golden/.test(b)).length === 2 && /Golden hour/.test(g1.label), JSON.stringify(g1));
  ok('…and its chip says it is on', (await page.locator('.sun-mark', { hasText: 'Golden hour' }).getAttribute('aria-pressed')) === 'true');
  const order = await page.evaluate(() => { const svg = document.querySelector('.sun-svg'), kids = [...svg.children]; return kids.indexOf(svg.querySelector('.band')) < kids.indexOf(svg.querySelector('.curve')); });
  ok('…under the sun’s curve, which stays on top', order);
  await page.locator('.sun-mark', { hasText: 'Blue hour' }).click(); await page.locator('.sun-mark', { hasText: 'Solar noon' }).click(); await page.locator('.sun-mark', { hasText: 'First light' }).click(); await page.locator('.sun-mark', { hasText: 'Last light' }).click(); await sleep(150);
  const g2 = await svg();
  ok('Blue hour adds two bands, and noon, first and last light a line each', g2.bands.filter(b => /mark-blue/.test(b)).length === 2 && ['noon', 'dawn', 'dusk'].every(k => g2.ticks.some(c => c.includes('mark-' + k))), JSON.stringify(g2));
  const pos = await page.evaluate(() => { const x = c => Number(document.querySelector(`.sun-svg .${c}`).getAttribute('x1') ?? document.querySelector(`.sun-svg .${c}`).getAttribute('x')); return [x('mark-dawn'), x('mark-sunrise'), x('mark-noon'), x('mark-sunset'), x('mark-dusk')]; });
  ok('…in the order of the day', pos.every((v, i) => i === 0 || v > pos[i - 1]), JSON.stringify(pos));
  await page.locator('.sun-mark', { hasText: 'Sunrise' }).click(); await sleep(150);
  ok('a chip switches its time off again', !(await svg()).ticks.some(c => c.includes('mark-sunrise')) && (await page.locator('.sun-mark', { hasText: 'Sunrise' }).getAttribute('aria-pressed')) === 'false');
  await page.locator('input[type=range][aria-label="Scrub time of day"]').fill('600'); await sleep(150);
  ok('scrubbing the time keeps the chosen times on the graph', (await svg()).bands.length === 4);
  await shot(page, 'sun-marks-360-dark');
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(() => window.logiGo('field')); await page.waitForSelector('.sun-marks');
  const c1 = await chips();
  ok('the choice is remembered on this device', JSON.stringify(c1.filter(c => c[1] === 'true').map(c => c[0])) === '["First light","Golden hour","Solar noon","Sunset","Blue hour","Last light"]', JSON.stringify(c1));
  const keyb = await page.evaluate(() => { const b = document.querySelector('.sun-mark[data-mark="sunrise"]'); b.focus(); return document.activeElement === b && b.tagName === 'BUTTON'; });
  ok('each chip is a button reached by keyboard', keyb);
  await page.keyboard.press('Enter'); await sleep(150);
  ok('…and Enter switches it', (await page.locator('.sun-mark[data-mark="sunrise"]').getAttribute('aria-pressed')) === 'true');
  const polar = await page.evaluate(() => import('./js/pages/field.js').then(() => { localStorage.setItem('logi-loc', JSON.stringify({ lat: 78.2, lon: 15.6 })); return true; }));
  await page.evaluate(() => { const d = document.querySelector('#page input[type=date]'); d.value = '2026-12-21'; d.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(() => window.logiGo('field')); await page.waitForSelector('.sun-svg');
  await page.evaluate(() => { const d = document.querySelector('#page input[type=date]'); d.value = '2026-12-21'; d.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
  const g3 = await svg();
  ok('polar night: the times that never come draw nothing, and nothing breaks', polar && g3.ticks.every(c => !/mark-(sunrise|sunset)/.test(c)) && !/Golden hour|Sunset/.test(g3.label) && (await page.locator('.sun-svg').count()) === 1, JSON.stringify(g3));
  await ctx.close();

  // The sun graph's edge cases, with the device on London time: a time on another day is not drawn at the edge; a band
  // with one end missing runs to the edge; a day that never leaves blue hour gets one band, not the whole day.
  { const c2 = await browser.newContext({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', timezoneId: 'Europe/London' });
    await c2.addInitScript(() => { localStorage.setItem('logi-sun-marks', JSON.stringify(['dawn', 'sunrise', 'golden', 'noon', 'sunset', 'blue', 'dusk'])); });
    const p2 = (await open({ ctx: c2 })).page;
    const at = async (lat, lon, date) => {
      await p2.evaluate(([la, lo]) => localStorage.setItem('logi-loc', JSON.stringify({ lat: la, lon: lo })), [lat, lon]);
      await p2.reload(); await p2.waitForSelector('#rolodex .drum-btn'); await p2.evaluate(() => window.logiGo('field')); await p2.waitForSelector('.sun-svg');
      await p2.evaluate(d => { const i = document.querySelector('#page input[type=date]'); i.value = d; i.dispatchEvent(new Event('change', { bubbles: true })); }, date); await sleep(200);
      return p2.evaluate(() => ({ bands: [...document.querySelectorAll('.sun-svg .band')].map(b => [b.getAttribute('class').replace('band mark-', ''), Number(b.getAttribute('x')), Number(b.getAttribute('x')) + Number(b.getAttribute('width'))]),
        ticks: [...document.querySelectorAll('.sun-svg .tick')].map(b => [b.getAttribute('class').replace('tick mark-', ''), Number(b.getAttribute('x1'))]), label: document.querySelector('.sun-svg').getAttribute('aria-label') }));
    };
    const tokyo = await at(35.68, 139.69, '2026-12-21');
    ok('Tokyo seen on London time: its sunrise (the evening before) is not drawn at the start of the graph', !tokyo.ticks.some(([k, x]) => k === 'sunrise' || x === 0) && !/Sunrise/.test(tokyo.label), JSON.stringify(tokyo));
    const june = await at(61, 0, '2026-06-21');
    const blue = june.bands.filter(b => b[0] === 'blue');
    ok('midsummer at 61°N, where the sun never sinks to -8°: blue hour runs from the start of the night and to its end', blue.length === 2 && blue[0][1] === 0 && Math.round(blue[1][2]) === 320, JSON.stringify(june.bands));
    const north = await at(73, 0, '2026-12-21');
    const nb = north.bands.filter(b => b[0] === 'blue');
    ok('polar winter at 73°N, where the sun never climbs above -4°: one blue band round noon, not the whole day', nb.length === 1 && nb[0][1] > 0 && nb[0][2] < 320 && !north.bands.some(b => b[0] === 'golden'), JSON.stringify(north.bands));
    const hm = x => x / 320 * 1440; // graph x to minutes after midnight
    const far = await at(70, 150, '2026-06-21');
    const fg = far.bands.filter(b => b[0] === 'golden');
    ok('70°N 150°E on London time at midsummer: golden hour only where the sun is low (about 13:00 to 17:07), not to midnight', fg.length === 1 && Math.abs(hm(fg[0][1]) - 779) < 15 && Math.abs(hm(fg[0][2]) - 1027) < 15, JSON.stringify(far.bands.map(b => [b[0], Math.round(hm(b[1])), Math.round(hm(b[2]))])));
    const wrap = await at(73, 170, '2026-12-21');
    const wb = wrap.bands.filter(b => b[0] === 'blue');
    ok('73°N 170°E: a blue hour crossing London’s midnight shows at both ends of the graph', wb.length === 2 && wb[0][1] === 0 && Math.round(wb[1][2]) === 320, JSON.stringify(wb.map(b => [Math.round(hm(b[1])), Math.round(hm(b[2]))])));
    const pole = await at(88.5, 0, '2026-03-28');
    ok('near the pole at the equinox: golden hour all day is one band across the graph', pole.bands.filter(b => b[0] === 'golden').length === 1 && pole.bands.some(b => b[0] === 'golden' && b[1] === 0 && Math.round(b[2]) === 320), JSON.stringify(pole.bands));
    // The once-a-minute tick on today's date: a chip with the focus keeps it, and the time moves on.
    await p2.clock.install(); await p2.evaluate(() => localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5, lon: -0.13 })));
    await p2.reload(); await p2.waitForSelector('#rolodex .drum-btn'); await p2.evaluate(() => window.logiGo('field')); await p2.waitForSelector('.sun-marks');
    await p2.evaluate(() => { window.__chip = document.querySelector('.sun-mark[data-mark="noon"]'); window.__chip.focus(); window.__svg = document.querySelector('.sun-svg'); });
    await p2.clock.runFor(61000);
    const tick = await p2.evaluate(() => ({ kept: document.activeElement === window.__chip && window.__chip.isConnected, moved: !window.__svg.isConnected }));
    ok('a chip keeps the focus through the minute tick, which still moves the graph on', tick.kept && tick.moved, JSON.stringify(tick));
    await p2.evaluate(() => document.activeElement.blur()); await p2.clock.runFor(61000);
    ok('…and without a chip focused the tick rebuilds the page as before', await p2.evaluate(() => !window.__chip.isConnected));
    await c2.close(); }

  // 3 and 4. Calendar & email
  const o = await open({ width: 360, height: 800, scheme: 'light' });
  await o.page.evaluate(() => import('./js/calendar.js').then(m => m.openCalendarSheet())); await o.page.waitForSelector('.sheet .cloud-choices');
  const txt = await o.page.locator('.sheet').last().innerText();
  ok('the calendar sheet no longer ends in the word "false"', !/\bfalse\b/.test(txt), txt.slice(-80));
  const svcs = await o.page.evaluate(() => [...document.querySelectorAll('.sheet .cloud-choice')].map(c => c.dataset.svc));
  ok('Outlook / Microsoft 365 two-way sync is not offered for now', JSON.stringify(svcs) === '["google"]' && !/Outlook \/ Microsoft 365/.test(txt), JSON.stringify(svcs));
  await shot(o.page, 'calendar-360-light');
  await o.page.keyboard.press('Escape'); await sleep(300);
  const conn = await o.page.evaluate(() => Promise.all([import('./js/store.js'), import('./js/calendar.js')]).then(([s, c]) => { s.db.calSync = { ...(s.db.calSync || {}), provider: 'microsoft', calendarId: 'cal1' }; c.openCalendarSheet(); return new Promise(r => setTimeout(() => r(document.querySelector('.sheet').innerText), 300)); }));
  ok('an Outlook account already connected keeps its status, Sync now and Disconnect', /Microsoft 365 \/ Outlook/.test(conn) && /Sync now/.test(conn) && /Disconnect/.test(conn), conn.slice(0, 300));
  await o.page.evaluate(() => import('./js/store.js').then(s => { s.db.calSync = {}; }));
  await o.page.keyboard.press('Escape'); await sleep(200);
  await o.page.evaluate(() => import('./js/tutorials.js').then(m => m.openTutorial('setup')));
  const tut = await o.page.evaluate(() => import('./js/tutorials.js').then(() => true));
  ok('the set-up tutorial still loads', tut);
  await o.page.keyboard.press('Escape');
  await o.ctx.close();

  ok('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed: ' + (e && e.stack || e)); process.exit(1); });
