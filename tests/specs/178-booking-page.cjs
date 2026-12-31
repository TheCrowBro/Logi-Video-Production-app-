// One booking's own page, tidied (what the owner asked for on 6 December 2026):
//  1. the head is the back button (the day), ⋯ More and Edit; More holds the booking's tools, each with a line on what it
//     does, under the conditions they had as buttons, and each still works from there; no row of buttons floats on the
//     page any more (the hero's, .bk-tools, .bk-tools-more, the Equipment section's, the Hours box's 📊);
//  2. every section under the summary is a fold-down (details.twirl), closed to begin with, whose line gives its facts;
//     which ones are open is remembered per section on this device (logi-bk-open), across a redraw and a reload;
//     a jump to a section opens it; a running clock shows, and ticks, on the closed Hours fold;
//  3. the day's weather is one thin line right above the summary, one line at 360 px, opening onto the full forecast;
//  4. (1.7.5) the folds in five groups, in order, each under a quiet heading that names its section for a screen reader:
//     Production (call sheet, stripboard, shot list, notes), People & places (people, venue), Gear & media (equipment,
//     media), Delivery (deliverables, licences), Business (hours, the workflow box); a group with nothing in it has no heading.
// Screenshots at 360 and 1200 px, dark and light, when SHOTS is set.
const { chromium } = require('playwright');
const { acceptTerms, moreTool, openCallSheet, openBoard } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const WX = JSON.stringify({ daily: { time: ['x'], weather_code: [61], temperature_2m_max: [9], temperature_2m_min: [4], precipitation_probability_max: [30], wind_speed_10m_max: [20], wind_gusts_10m_max: [30] } });

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ width = 360, height = 800, scheme = 'dark', ctx = null } = {}) => {
    ctx = ctx || await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, colorScheme: scheme });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: WX }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); if (!localStorage.getItem('logi-loc')) localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5074, lon: -0.1278 })); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };
  const toBooking = async (page, id) => {
    await page.evaluate(() => window.logiGo('bookings'));
    await page.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), id); await page.waitForSelector('.bk-detail'); await sleep(300);
  };
  const shot = async (page, name) => { if (SHOTS) await sleep(400), await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
  const sub = (page, id) => page.locator(`#${id} > summary .twirl-sub`).innerText();

  const { ctx, page } = await open();
  const id = await page.evaluate(d3 => import('./js/store.js').then(s => {
    s.loadSample();
    const b = s.db.bookings.find(x => /Harbour/.test(x.title));
    s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.date = d3; delete x.endDate; delete x.venueId; x.notes = 'Park on Quay Street\nBring the long lens'; x.media = [{ id: 'm1', label: 'A001', d1: true, d2: true }, { id: 'm2', label: 'A002', d1: true }]; x.deliverables = [{ id: 'd1', name: 'Main film', due: d3, status: 'Planned' }]; x.licences = [{ id: 'l1', kind: 'Music', title: 'Tide', licence: '' }]; x.crewStatus = { [x.crew[0]]: 'confirmed' }; x.updatedAt = Date.now(); });
    return b.id;
  }), iso(3));
  await toBooking(page, id);

  // 1. the head and More
  const head = await page.evaluate(() => { const ph = document.querySelector('.bk-detail .page-head'); return [ph.children[0].classList.contains('back-btn') ? 'Back' : '?', ...[...ph.querySelectorAll('.actions > *')].map(b => (b.classList.contains('more-btn') ? 'More' : b.textContent.trim()))]; });
  ok('1. the head is the back button, then More and Edit', head.join('|') === 'Back|More|Edit', head.join('|'));
  ok('1. …on one line at 360 px', await page.evaluate(() => (t => Math.max(...t) - Math.min(...t) < 20)([...document.querySelectorAll('.bk-detail .page-head .btn')].map(b => b.getBoundingClientRect().top))));
  const more = page.locator('.bk-detail .page-head .more-btn');
  ok('1. More is named for a screen reader and keeps its place across a redraw', (await more.getAttribute('aria-label')) === 'More booking tools' && (await more.getAttribute('data-fk')) === 'bk-detail-more');
  await more.click(); await page.waitForSelector('.more-menu');
  const items = await page.locator('.more-menu .more-name').allInnerTexts(), subs = await page.locator('.more-menu .more-item').evaluateAll(l => l.map(b => b.querySelector('.more-sub')?.textContent || ''));
  ok('1. More holds the booking’s tools, in order', items.join('|') === 'Share with crew|Add to calendar|Share calendar event|Copy dates & times|Email|Hours & statistics|Gear list|Save as kit|Save as template|Equipment page', items.join('|'));
  ok('1. every item says what it does', subs.every(Boolean) && !items.some(n => /Call sheet|Stripboard|Shot list/.test(n)) && subs[2] === 'The dates and times as a calendar file, not the project', JSON.stringify(subs));
  await shot(page, 'booking-more-360-dark');
  await page.keyboard.press('Escape');
  const floating = await page.evaluate(() => ({ tools: document.querySelectorAll('.bk-tools, .bk-tools-more, .bk-detail .hero .actions, #bk-kit .actions:not(.fold-more), .bk-detail .card-clock .icon-btn').length, buttons: [...document.querySelectorAll('.bk-detail button, .bk-detail a.btn')].map(b => b.textContent.trim()).filter(t => /Call sheet|Share with crew|Add to calendar|Share calendar event|Save as template|Apply template|Hours & statistics|Open equipment list|Save as kit|Gear list|^✉ Email|📊/.test(t)) }));
  ok('1. no floating rows of tools left on the page', floating.tools === 0 && floating.buttons.length === 0, JSON.stringify(floating));

  // each tool still works from More
  await openCallSheet(page); await page.waitForSelector('.cs-page');
  ok('1. the Call sheet fold opens the call sheet', (await page.locator('.cs-page').count()) === 1);
  await page.locator('.cs-page .page-head .back-btn').click(); await page.waitForSelector('.bk-detail');
  await openBoard(page); await page.waitForSelector('.sb-page');
  ok('1. the Stripboard fold opens the board', (await page.locator('.sb-page').count()) === 1);
  await page.locator('.sb-page .page-head .back-btn').first().click(); await page.waitForSelector('.bk-detail');
  const sheetOf = async (name, sel = '.sheet') => { await moreTool(page, name, '.bk-detail'); const got = await page.waitForSelector(sel, { timeout: 4000 }).then(() => true, () => false); const label = got ? await page.locator('.sheet').last().getAttribute('aria-label') : ''; await page.keyboard.press('Escape'); await sleep(300); return label || (got ? 'sheet' : ''); };
  ok('1. Share with crew opens its sheet', /Share with crew/.test(await sheetOf('Share with crew')));
  ok('1. Add to calendar opens its sheet', /Add to calendar/.test(await sheetOf('Add to calendar')));
  ok('1. Hours & statistics opens the booking’s hours', /Hours/.test(await sheetOf('Hours & statistics')));
  ok('1. Gear list opens the list', !!(await sheetOf('Gear list')));
  ok('1. Save as kit opens the kit form', !!(await sheetOf('Save as kit', '.sheet form')));
  ok('1. Save as template opens the template form', !!(await sheetOf('Save as template', '.sheet form')));
  ok('…and the focus is back on More', await page.evaluate(() => document.activeElement?.dataset.fk === 'bk-detail-more'));
  const dl = page.waitForEvent('download', { timeout: 4000 }).catch(() => null);
  await page.evaluate(() => { window.__share = null; if (navigator.share) navigator.share = d => { window.__share = d; return Promise.resolve(); }; });
  await moreTool(page, 'Share calendar event', '.bk-detail'); const file = await dl;
  ok('1. Share calendar event hands on the .ics file', !!file || !!(await page.evaluate(() => window.__share)), file ? file.suggestedFilename() : '');
  await page.evaluate(() => { window.__mail = ''; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.href.startsWith('mailto:')) window.__mail = this.href; else c.call(this); }; });
  await moreTool(page, 'Email', '.bk-detail'); await sleep(100);
  ok('1. Email starts a message with the booking’s details', /^mailto:/.test(await page.evaluate(() => window.__mail)), await page.evaluate(() => window.__mail.slice(0, 60)));
  await moreTool(page, 'Equipment page', '.bk-detail'); await sleep(400);
  ok('1. Equipment page opens Equipment', await page.evaluate(() => !document.querySelector('.bk-detail') && /Equipment/.test(document.querySelector('#page h1')?.textContent || '')));
  // Apply template items only with the job type's template; Save as template only for the owner (can('admin'))
  const conds = await page.evaluate(x => import('./js/store.js').then(async s => { const w = await import('./js/workflow.js'); const b = s.byId('bookings', x); return { tpl: !!w.templateById(b.type), admin: s.can('admin') }; }), id);
  ok('1. the conditions as before: Save as template with admin rights, Apply template items only with a template of the job type', conds.admin && !conds.tpl, JSON.stringify(conds));
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.gear = []; b.rentals = []; b.hires = []; b.updatedAt = Date.now(); })), id);
  await toBooking(page, id);
  await more.click(); await page.waitForSelector('.more-menu');
  const bare = await page.locator('.more-menu .more-name').allInnerTexts(); await page.keyboard.press('Escape');
  ok('1. with no equipment, Gear list and Save as kit leave More', !bare.includes('Gear list') && !bare.includes('Save as kit') && bare.includes('Equipment page'), bare.join('|'));
  await page.evaluate(x => import('./js/store.js').then(s => { const g = s.db.gear.slice(0, 3).map(z => z.id); s.update(D => { const b = D.bookings.find(z => z.id === x); b.gear = g; b.updatedAt = Date.now(); }); }), id); await sleep(300);

  // 2. the sections as fold-downs
  for (const k of ['callsheet', 'strip']) await page.locator(`#bk-${k} > summary`).click(); // opened above on the way to their pages; closed again, as at the start
  const tw = await page.evaluate(() => [...document.querySelectorAll('.bk-detail > *')].map(e => (e.classList.contains('bk-group') ? e.classList[1] : e.className.split(' ')[0])));
  ok('2. under the head: the weather line, the summary, then the groups', tw.join(' > ') === 'page-head > wx-bar > card > bk-group-production > bk-group-people > bk-group-gear > bk-group-delivery > bk-group-business', tw.join(' > '));
  const folds = await page.evaluate(() => [...document.querySelectorAll('.bk-detail details.twirl.bk-tw')].map(d => `${d.id}:${d.open ? 'open' : 'closed'}`));
  ok('2. every section a closed fold', folds.join(' > ') === 'bk-callsheet:closed > bk-strip:closed > bk-shots:closed > bk-palettes:closed > bk-notes:closed > bk-people:closed > bk-kit:closed > bk-media:closed > bk-deliverables:closed > bk-licences:closed > bk-hours:closed > bk-work:closed', folds.join(' > '));
  ok('2. each fold is a real summary with a name and a line', await page.evaluate(() => [...document.querySelectorAll('.bk-detail details.twirl.bk-tw')].every(d => d.firstElementChild.tagName === 'SUMMARY' && d.querySelector(':scope > summary .twirl-name').textContent && d.querySelector(':scope > summary .twirl-sub').textContent)));

  // 4. the groups
  const groups = await page.evaluate(() => [...document.querySelectorAll('.bk-detail > section.bk-group')].map(g => { const h = g.firstElementChild, st = getComputedStyle(h); return { k: g.classList[1], head: h.tagName + ':' + h.textContent, named: g.getAttribute('aria-labelledby') === h.id && !!h.id && document.getElementById(h.id) === h, folds: [...g.children].slice(1).map(d => (d.tagName === 'DETAILS' ? d.id : '?' + d.tagName)), upper: st.textTransform === 'uppercase', small: parseFloat(st.fontSize) < parseFloat(getComputedStyle(g.querySelector('.twirl-name')).fontSize), notFold: g.tagName === 'SECTION' && !g.closest('details') }; }));
  const want = [['production', 'Production', 'bk-callsheet,bk-strip,bk-shots,bk-palettes,bk-notes'], ['people', 'People & places', 'bk-people,bk-venue'], ['gear', 'Gear & media', 'bk-kit,bk-media'], ['delivery', 'Delivery', 'bk-deliverables,bk-licences'], ['business', 'Business', 'bk-hours,bk-work']];
  ok('4. five group headings, in order', groups.map(g => g.head).join('|') === want.map(w => 'H3:' + w[1]).join('|'), groups.map(g => g.head).join('|'));
  // the Harbour shoot's venue was taken off above (delivery as it is: People & places holds People alone)
  ok('4. each group holds its folds, in order, and nothing else', groups.every((g, i) => g.k === 'bk-group-' + want[i][0] && g.folds.join(',') === want[i][2].split(',').filter(x => x !== 'bk-venue').join(',')), JSON.stringify(groups.map(g => g.folds)));
  ok('4. each group is a section named by its heading, not a fold itself', groups.every(g => g.named && g.notFold), JSON.stringify(groups.map(g => [g.named, g.notFold])));
  ok('4. the headings are the quiet section label: small capitals, smaller than a fold’s name', groups.every(g => g.upper && g.small));
  const space = await page.evaluate(() => { const r = e => e.getBoundingClientRect(); const h2 = document.querySelector('.bk-group-people > h3'), prev = document.querySelector('#bk-notes'), a = document.querySelector('#bk-callsheet'), b = document.querySelector('#bk-strip'); return { above: Math.round(r(h2).top - r(prev).bottom), between: Math.round(r(b).top - r(a).bottom) }; });
  ok('4. a bit more room above a group’s heading than between two folds', space.above > space.between && space.between >= 6, JSON.stringify(space));
  const empty = await page.evaluate(() => import('./js/pages/bookings.js').then(m => { const none = m.foldGroup('x', 'Empty', null, false, [], undefined), one = m.foldGroup('y', 'One', null, document.createElement('details')); return { none, one: one && one.querySelectorAll('h3').length === 1 && one.children.length === 2 }; }));
  ok('4. a group with nothing in it gets no heading (and one with a fold does)', empty.none === false && empty.one, JSON.stringify(empty));
  // with a venue (People & places: People, then Venue) and without notes (Production loses Notes, keeps its heading)
  await page.evaluate(x => import('./js/store.js').then(s => { const v = s.db.venues[0]; s.update(D => { const b = D.bookings.find(z => z.id === x); b.venueId = v && v.id; b.__notes = b.notes; b.notes = ''; b.updatedAt = Date.now(); }); }), id); await sleep(300);
  const g2 = await page.evaluate(() => [...document.querySelectorAll('.bk-detail > section.bk-group')].map(g => g.querySelector('h3').textContent + ':' + [...g.querySelectorAll(':scope > details')].map(d => d.id).join(',')));
  ok('4. with a venue: People, then Venue; without notes: Production keeps the rest', g2[0] === 'Production:bk-callsheet,bk-strip,bk-shots,bk-palettes' && g2[1] === 'People & places:bk-people,bk-venue', g2.join(' | '));
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.notes = b.__notes; delete b.__notes; delete b.venueId; b.updatedAt = Date.now(); })), id); await sleep(300);
  await shot(page, 'booking-groups-360-dark');
  const lines = { hours: await sub(page, 'bk-hours'), people: await sub(page, 'bk-people'), kit: await sub(page, 'bk-kit'), media: await sub(page, 'bk-media'), dl: await sub(page, 'bk-deliverables'), lic: await sub(page, 'bk-licences'), notes: await sub(page, 'bk-notes'), shots: await sub(page, 'bk-shots'), cs: await sub(page, 'bk-callsheet'), strip: await sub(page, 'bk-strip') };
  ok('2. Hours: not started', lines.hours === 'Not started', lines.hours);
  ok('2. People: crew, confirmed, hires and stakeholders', /^\d+ crew · 1 confirmed · 0 hires · \d+ stakeholders?$/.test(lines.people), lines.people);
  ok('2. Equipment: units and the kit value', /^3 units · \D*[\d,]+$/.test(lines.kit), lines.kit);
  ok('2. Media: cards and the one not on two drives yet', lines.media === '2 cards · ⚠ 1 not on two drives yet', lines.media);
  ok('2. Deliverables: the count and the next due date', /^1 deliverable · next due /.test(lines.dl), lines.dl);
  ok('2. Licences: the count and the one without a number', lines.lic === '1 licence · 1 without a number', lines.lic);
  ok('2. Notes: the first line', lines.notes === 'Park on Quay Street', lines.notes);
  ok('2. Call sheet: its state', lines.cs === 'Not started', lines.cs);
  ok('2. Stripboard: scenes, pages and shooting days', /^(No scenes yet|\d+ scenes? · .* · \d+ shooting days?)/.test(lines.strip), lines.strip);
  ok('2. Shot list: shots and how many are done', /^(No shots yet|\d+ shots? · \d+ done)$/.test(lines.shots), lines.shots);
  await shot(page, 'booking-360-dark');

  // open, redraw, reload
  await page.locator('#bk-people > summary').click(); await sleep(200);
  ok('2. a fold opens on its summary', await page.locator('#bk-people').evaluate(d => d.open) && await page.locator('#bk-crew').isVisible());
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.notes += '\nTouched'; b.updatedAt = Date.now(); })), id); await sleep(300);
  ok('2. a redraw after a change keeps it open, and the focus on its summary', await page.locator('#bk-people').evaluate(d => d.open) && await page.evaluate(() => document.activeElement?.closest('summary')?.parentElement?.id === 'bk-people'));
  ok('2. the open folds are kept per section on this device', await page.evaluate(() => JSON.parse(localStorage.getItem('logi-bk-open') || '[]').includes('people')));
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await toBooking(page, id);
  ok('2. …and survive a reload', await page.locator('#bk-people').evaluate(d => d.open) && !(await page.locator('#bk-kit').evaluate(d => d.open)));
  const other = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.find(b => !/Harbour/.test(b.title)).id));
  await toBooking(page, other);
  ok('2. …on every booking: per section, not per booking', await page.locator('#bk-people').evaluate(d => d.open));
  await toBooking(page, id);
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.jumpTo('bk-licences'))); await sleep(300);
  ok('2. a jump to a section opens its fold', await page.locator('#bk-licences').evaluate(d => d.open));
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.jumpTo('bk-budget'))); await sleep(300);
  ok('4. …in its group too: a jump to the budget opens the workflow fold under Business, and shows it', await page.locator('#bk-work').evaluate(d => d.open && d.parentElement.classList.contains('bk-group-business')) && await page.locator('#bk-budget').isVisible());
  await page.emulateMedia({ forcedColors: 'active' }); await sleep(100);
  ok('4. in forced colours the headings still show, in the system’s text colour', await page.evaluate(() => [...document.querySelectorAll('.bk-group-head')].every(e => { const r = e.getBoundingClientRect(); return r.height > 8 && getComputedStyle(e).color !== getComputedStyle(document.body).backgroundColor; })));
  await page.emulateMedia({ forcedColors: 'none' });
  for (const k of ['licences', 'people', 'work']) await page.evaluate(x => { document.getElementById('bk-' + x).open = false; }, k);
  await sleep(200);

  // the running clock on the closed Hours fold
  await page.evaluate(x => import('./js/hours.js').then(m => m.startShift(x, 'shoot')), id); await sleep(400);
  const run1 = await sub(page, 'bk-hours'); await sleep(2200); const run2 = await sub(page, 'bk-hours');
  ok('2. a running clock shows on the closed Hours fold, and ticks', /^ ?Working · 0:00:0\d/.test(run1) && run1 !== run2 && await page.locator('#bk-hours .clock-live').evaluate(e => getComputedStyle(e).fontWeight === '700'), `${run1} → ${run2}`);
  await page.evaluate(() => import('./js/hours.js').then(m => m.stopShift())); await sleep(300);
  ok('…and stopped, the fold says what was logged', /logged/.test(await sub(page, 'bk-hours')), await sub(page, 'bk-hours'));

  // 3. the weather line
  await page.waitForFunction(() => /Light rain/.test(document.querySelector('.wx-bar summary')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
  const bar = await page.evaluate(() => { const d = document.querySelector('.bk-detail .wx-bar'), s = d.querySelector('summary'), t = s.querySelector('.wx-bar-text'), r = s.getBoundingClientRect(); return { next: d.nextElementSibling.classList.contains('hero'), text: t.textContent.trim(), label: s.getAttribute('aria-label'), h: r.height, one: t.getBoundingClientRect().height < parseFloat(getComputedStyle(t).lineHeight || 20) * 1.6 || t.getBoundingClientRect().height < 26, nowrap: getComputedStyle(t).whiteSpace === 'nowrap' && getComputedStyle(t).textOverflow === 'ellipsis', open: d.open, wide: document.documentElement.scrollWidth <= innerWidth }; });
  ok('3. the weather line sits right above the summary', bar.next, JSON.stringify(bar));
  ok('3. it reads sky · range · rain · sunrise · sunset', /^Light rain · 4–9°C · 30% rain · Sunrise \d.* · Sunset \d.*$/.test(bar.text), bar.text);
  ok('3. one thin line at 360 px, cut short rather than wrapped, and the page no wider', bar.one && bar.nowrap && bar.h <= 50 && bar.wide, JSON.stringify(bar));
  ok('3. its summary says the whole line to a screen reader', bar.label === 'Weather: ' + bar.text);
  ok('3. closed to begin with', !bar.open);
  await page.locator('.wx-bar > summary').click(); await sleep(200);
  const card = await page.locator('.wx-bar .wx-card').innerText().catch(() => '');
  ok('3. open, it shows the full forecast: sky, range, rain, wind and the sun', await page.locator('.wx-bar .wx-card').isVisible() && /Light rain/.test(card) && /30% chance of rain/.test(card) && /wind to 20/.test(card) && /Rise .* Set .* Golden hour/.test(card), card.replace(/\n/g, ' | '));
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.updatedAt = Date.now(); b.client = b.client + ' '; })), id); await sleep(300);
  ok('3. it stays open across a redraw, with the forecast already there', await page.locator('.wx-bar').evaluate(d => d.open) && /Light rain/.test(await page.locator('.wx-bar summary').innerText()));
  await shot(page, 'booking-wx-open-360-dark');
  await page.locator('.wx-bar > summary').click(); await sleep(100);
  // a day beyond the forecast's reach: the sun times and when the forecast comes
  const far = await page.evaluate(d => import('./js/weather.js').then(w => { const el = w.forecastBar({ lat: 51.5, lon: -0.12 }, d, { rise: 'Sunrise 08:00 · Sunset 16:00' }); return el.querySelector('summary').textContent; }), iso(40));
  ok('3. beyond the forecast’s reach: the sun times and when the forecast comes', /^ ?Sunrise 08:00 · Sunset 16:00 · forecast from /.test(far), far);
  const past = await page.evaluate(d => import('./js/weather.js').then(w => w.forecastBar({ lat: 51.5, lon: -0.12 }, d, { rise: 'Sunrise 08:00 · Sunset 16:00' }).querySelector('summary').textContent), iso(-10));
  ok('3. a past day: its sun times, and no forecast promised', past.trim() === 'Sunrise 08:00 · Sunset 16:00', past);
  ok('3. with no location, no weather line', await page.evaluate(() => import('./js/weather.js').then(w => w.forecastBar(null, '2027-01-01') === null)));
  await ctx.close();

  // Light, and the wide screen
  for (const [w, scheme] of [[360, 'light'], [1200, 'dark'], [1200, 'light']]) {
    const o = await open({ width: w, height: 900, scheme });
    const id2 = await o.page.evaluate(d3 => import('./js/store.js').then(s => { s.loadSample(); const b = s.db.bookings.find(x => /Harbour/.test(x.title)); s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.date = d3; delete x.endDate; x.updatedAt = Date.now(); }); return b.id; }), iso(3));
    await toBooking(o.page, id2);
    const lay = await o.page.evaluate(() => { const t = [...document.querySelectorAll('.bk-detail details.twirl.bk-tw')].map(d => Math.round(d.getBoundingClientRect().left)); return { cols: new Set(t).size, wide: document.documentElement.scrollWidth <= innerWidth, bar: document.querySelector('.wx-bar summary').getBoundingClientRect().height, heads: [...document.querySelectorAll('.bk-group-head')].map(e => Math.round(e.getBoundingClientRect().left)) }; });
    ok(`${w} px ${scheme}: the groups’ headings and folds one under another at the page’s width, nothing wider than the screen, the weather one line`, lay.cols === 1 && lay.heads.length === 5 && new Set(lay.heads).size === 1 && lay.wide && lay.bar <= 50, JSON.stringify(lay));
    await shot(o.page, `booking-${w}-${scheme}`);
    await o.page.locator('#bk-kit > summary').click(); await o.page.locator('.wx-bar > summary').click(); await sleep(300);
    await shot(o.page, `booking-open-${w}-${scheme}`);
    await o.ctx.close();
  }

  ok('no script errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed: ' + (e.stack || e)); process.exit(1); });
