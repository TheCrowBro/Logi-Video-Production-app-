// The calendar's five views (js/bookings-cal.js): Month, 2 weeks, Week, 3 days and Day, in that order; ‹ › and a
// swipe step by the view, Today comes back to today; the view picked with the buttons is kept on this device, a day
// opened from a square is the Day view for that visit only; 3 days and Day lay the bookings on the working day's hours,
// widened to fit, an overnight shoot running into the next morning (+1); the sun and golden hour shaded, said in words;
// the chips keep shoot days or edit days; edit days in their own colour everywhere; a booking over several days on each
// of its days; the Day view keeps its sun line, list, + New, press and hold and Back.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const S = process.env.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, timezoneId: 'Europe/London', locale: 'en-GB' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
  await page.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await page.waitForSelector('#rolodex .drum-btn');
  // A January far enough ahead that every booking is still to come, in London, where the sun is up 08:00 to 16:00.
  await page.evaluate(() => import('./js/store.js').then(s => s.update(d => {
    d.venues.push({ id: 'v-lon', name: 'Dockside studio', address: '1 Dock Road', geo: { lat: 51.5033, lon: -0.1195 } }, { id: 'v-syd', name: 'Harbour bridge', address: 'Sydney', geo: { lat: -33.85, lon: 151.21 } });
    const b = (id, title, date, extra) => d.bookings.push({ id, title, client: '', type: 'brand', date, status: 'Confirmed', crew: [], gear: [], stakeholders: [], ...extra });
    b('cv-a', 'Brand film', '2027-01-12', { start: '10:00', end: '14:00', venueId: 'v-lon', address: '1 Dock Road' });
    b('cv-b', 'Night shoot', '2027-01-13', { start: '18:00', end: '02:00', venueId: 'v-lon' });
    b('cv-c', 'Doc series', '2027-01-11', { endDate: '2027-01-13', status: 'Enquiry' });
    b('cv-d', 'Wedding', '2027-01-05', { start: '09:00', end: '17:00', status: 'Shot', editDays: [{ date: '2027-01-12', start: '15:00', end: '17:00' }, { date: '2027-01-14' }] });
    b('cv-e', 'Sydney promo', '2027-01-20', { start: '06:00', end: '08:00', venueId: 'v-syd' });
    b('cv-f', 'Studio pick-ups', '2027-01-15', { start: '11:00', end: '12:00' });
  })));
  await page.evaluate(() => window.logiGo('bookings')); await sleep(500);
  const views = () => page.evaluate(() => [...document.querySelectorAll('.bk-views .bk-view')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(','));
  const YR = new Date().getFullYear() === 2027 ? '' : ' 2027'; // (a range says its year only when it is not this one)
  const title = () => page.evaluate(() => document.querySelector('.cal-panel .cal-title').textContent.replace(/\s*–\s*/g, '–').replace(/\u00a0/g, ' '));
  const rawTitle = () => page.evaluate(() => document.querySelector('.cal-panel .cal-title').textContent);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const press = id => page.locator('#bk-view-' + id).click().then(() => sleep(250));
  const step = n => page.locator(`.cal-panel .cal-nav .icon-btn >> nth=${n < 0 ? 0 : 1}`).click().then(() => sleep(250));
  const editColour = () => page.evaluate(() => { const i = document.createElement('i'); i.style.color = 'var(--edit)'; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; });

  // ---- 1. the five views, in order; Month is where a device starts ----
  ok('five view buttons in the owner’s order, in a labelled group, Month pressed on a new device', (await views()) === 'Month*,2 weeks,Week,3 days,Day' && (await page.locator('.bk-views[role=group][aria-label="Calendar view"]').count()) === 1, await views());
  ok('the month is the page it always was: the frame, the squares, Next up', (await page.locator('.bk-month .cal-panel .cal .day').count()) >= 28 && (await page.locator('.bk-month > h3').innerText()).toUpperCase() === 'NEXT UP');

  // reach 12 January 2027 the way a person does: the booking, then its day
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-a'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  ok('Back from a booking opens its day: the Day view, Day pressed, for this visit only', /Tuesday,? 12 January 2027/.test(await title()) && (await views()).endsWith('Day*') && (await page.evaluate(() => localStorage.getItem('logi-cal-view'))) === null, await title());

  // ---- 7. the Day view keeps what the Day page had ----
  ok('the Day view keeps the sun line, the list of the day’s bookings and Back', /Rise .* Set .* Golden hour/.test(await page.locator('.bk-dayview .sunline').innerText()) && (await page.locator('.bk-dayview > .list .card.tap').count()) === 3 && (await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).count()) === 1);
  // ---- 3. the working day's hours ----
  const grid = () => page.evaluate(() => { const g = document.querySelector('.bk-grid-body'); return g && { from: +g.dataset.from, to: +g.dataset.to, hours: [...document.querySelectorAll('.bk-hour')].map(x => x.textContent), blocks: [...document.querySelectorAll('.bk-block')].map(x => x.querySelector('.bk-block-title').textContent.trim()), any: [...document.querySelectorAll('.bk-ev-any')].map(x => x.textContent) }; });
  let g = await grid();
  ok('the Day view adds the time grid: 07:00 to 19:00 when nothing asks for more', g && g.from === 420 && g.to === 1140 && g.hours[0] === '07:00' && g.hours[g.hours.length - 1] === '18:00', JSON.stringify(g));
  ok('…each timed booking a block at its time, the one with no time in the All day row', g.blocks.includes('Brand film') && g.blocks.includes('Wedding') && g.any.some(t => /Doc series/.test(t)), JSON.stringify(g));
  const brand = await page.evaluate(() => { const el = document.querySelector('#bk-ev-cv-a-2027-01-12'); return { top: parseFloat(el.style.top), height: parseFloat(el.style.height) }; });
  ok('a block sits at its start and is as tall as its hours (10:00 to 14:00 at 48 px an hour)', brand.top === 144 && brand.height === 192, JSON.stringify(brand));
  // ---- 4. the sun ----
  const sun = await page.evaluate(() => import('./js/suncalc.js').then(m => { const t = m.getTimes(new Date(2027, 0, 12, 12), 51.5033, -0.1195), at = d => (d - new Date(2027, 0, 12)) / 6e4; const bands = [...document.querySelectorAll('.bk-col .bk-sun')].map(x => [x.className.replace('bk-sun bk-sun-', ''), parseFloat(x.style.top), parseFloat(x.style.height)]); return { bands, rise: at(t.sunrise), gEnd: at(t.goldenHourEnd), gFrom: at(t.goldenHour), set: at(t.sunset), legend: document.querySelector('.bk-sun-legend').textContent }; }));
  const y = m => Math.round((m - 420) / 60 * 48 * 100) / 100;
  const has = (k, a, b) => sun.bands.some(([kind, top, hgt]) => kind === k && Math.abs(top - y(a)) < 0.6 && Math.abs(top + hgt - y(b)) < 0.6);
  ok('dark before sunrise and after sunset, golden hour from sunrise to 6° up and from 6° down to sunset, at the venue', has('dark', 420, sun.rise) && has('gold', sun.rise, sun.gEnd) && has('gold', sun.gFrom, sun.set) && has('dark', sun.set, 1140), JSON.stringify(sun));
  ok('…and the legend says what the shading is, and whose sun it is', /Golden hour/.test(sun.legend) && /Sun down/.test(sun.legend) && /Sun at Dockside studio/.test(sun.legend), sun.legend);
  const tints = async () => page.evaluate(() => ['gold', 'dark'].map(k => { const el = document.querySelector('.bk-sun-' + k); return el && getComputedStyle(el).backgroundColor; }));
  const was = await page.evaluate(() => document.documentElement.dataset.scheme);
  await page.evaluate(() => { document.documentElement.dataset.scheme = 'dark'; }); await sleep(100);
  const darkTints = await tints();
  await page.evaluate(() => { document.documentElement.dataset.scheme = 'light'; }); await sleep(100);
  const lightTints = await tints();
  await page.evaluate(w => { document.documentElement.dataset.scheme = w; }, was);
  ok('the tints are mixed for each scheme, and neither is see-through', darkTints.every(Boolean) && lightTints.every(Boolean) && darkTints[0] !== lightTints[0] && darkTints[1] !== lightTints[1] && [...darkTints, ...lightTints].every(c => !/, 0\)$/.test(c)), JSON.stringify({ darkTints, lightTints }));

  // ---- 1. ‹ › and a swipe step by the view; 3. an overnight shoot ----
  await step(1);
  ok('› steps one day in the Day view', /Wednesday,? 13 January 2027/.test(await title()));
  g = await grid();
  ok('an overnight shoot (18:00 to 02:00) widens the hours into the next morning, marked +1', g.to === 1560 && g.hours.includes('00:00+1') && g.hours.includes('01:00+1') && (await page.locator('.bk-block .bk-next').count()) === 1, JSON.stringify(g.hours));
  ok('…and a screen reader hears that it ends the next day', /18:00 to 02:00 the next day Night shoot/.test(await page.locator('#bk-ev-cv-b-2027-01-13 .sr-only').textContent()));
  const box = await page.locator('.bk-body').boundingBox();
  await page.mouse.move(box.x + 300, box.y + 200); await page.mouse.down(); await page.mouse.move(box.x + 180, box.y + 205, { steps: 4 }); await page.mouse.move(box.x + 60, box.y + 210, { steps: 4 }); await page.mouse.up(); await sleep(350);
  ok('a swipe to the left goes on a day', /Thursday,? 14 January 2027/.test(await title()), await title());
  await page.locator('.cal-nav').getByRole('button', { name: 'Today', exact: true }).click(); await sleep(250);
  ok('Today comes back to today, in the Day view', (await title()).startsWith(await page.evaluate(() => import('./js/util.js').then(u => u.fmtLong(u.todayISO())))));
  await step(-1); await step(1); // back at today
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-a'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);

  // ---- 2. the views remember; 6. a booking over several days on each of its days ----
  await press('three');
  ok('3 days pressed shows the day and the two after it, and is kept on this device', (await title()) === '12–14 Jan' + YR && (await views()).includes('3 days*') && (await page.evaluate(() => localStorage.getItem('logi-cal-view'))) === 'three', await title());
  const span = await page.evaluate(() => { const el = document.querySelector('#bk-ev-cv-c-any'); return el && { col: el.style.gridColumn, from: el.classList.contains('bk-any-from') }; });
  ok('a booking over several days with no time is one pill across its days, marked as begun before the first day shown', span && /1 \/ 3/.test(span.col) && span.from, JSON.stringify(span));
  ok('three days: each day shaded for its own venue, and the legend names a day it could not shade', (await page.locator('.bk-col[data-day="2027-01-12"] .bk-sun').count()) > 0 && (await page.locator('.bk-col[data-day="2027-01-14"] .bk-sun').count()) === 0 && /No sun shading on Thu,? 14 Jan/.test(await page.locator('.bk-sun-legend').innerText()), await page.locator('.bk-sun-legend').innerText());
  ok('every view stays inside a 360 px phone', await wide());
  await step(1);
  ok('› steps three days', (await title()) === '15–17 Jan' + YR);
  await step(-1);
  await press('week');
  ok('the week runs Monday to Sunday', (await title()) === '11–17 Jan' + YR && (await page.locator('.bk-cal-week .day.bk-day-tall').count()) === 7);
  const doc = await page.evaluate(() => ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'].map(d => /Doc series/.test(document.getElementById('bk-sq-' + d).textContent)));
  ok('…the booking over several days is on each day it covers, and not after', doc.join() === 'true,true,true,false', doc.join());
  const sq = await page.evaluate(() => { const el = document.getElementById('bk-sq-2027-01-12'); return { label: el.getAttribute('aria-label'), times: [...el.querySelectorAll('.bk-mini-time')].map(x => x.textContent) }; });
  ok('a square of the week shows each booking’s start time and says them all to a screen reader', sq.times.join() === '10:00,15:00' && /Tuesday,? 12 January 2027, 3 bookings, edit day: Doc series .*; 10:00 to 14:00 Brand film \(Confirmed\); 15:00 to 17:00 Wedding, edit day \(Shot\)/.test(sq.label), JSON.stringify(sq));
  await step(1);
  ok('› steps a week', (await title()) === '18–24 Jan' + YR);
  await press('two');
  ok('2 weeks from the Monday, › steps two weeks', (await title()) === '18–31 Jan' + YR && (await page.locator('.bk-cal-two .day.bk-day-tall').count()) === 14);
  await step(-1);
  ok('‹ steps two weeks back', (await title()) === '4–17 Jan' + YR, await title());
  await press('month');
  ok('the month of the day in view, › a month on', (await title()) === 'January 2027' && (await step(1), (await title()) === 'February 2027'));
  await step(-1);
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(() => window.logiGo('bookings')); await sleep(500);
  ok('the view picked last is the one Vdex opens on (Month here, after 3 days, 2 weeks, Week)', (await views()) === 'Month*,2 weeks,Week,3 days,Day');
  await press('three'); await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(() => window.logiGo('bookings')); await sleep(500);
  ok('…3 days, after a reload', (await views()).includes('3 days*') && (await page.locator('.bk-month .bk-grid').count()) === 1);
  await page.locator('.bk-grid-head').nth(1).click(); await sleep(300);
  ok('a day’s name opens that day, the Day view for this visit: the saved view stays 3 days, the heading has the focus', (await views()).endsWith('Day*') && (await page.evaluate(() => localStorage.getItem('logi-cal-view'))) === 'three' && (await page.evaluate(() => document.activeElement && document.activeElement.matches('[data-view-head]'))));
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);
  ok('…and Back goes back to 3 days', (await views()).includes('3 days*'));
  await press('day');
  // the tools and Add from a link are under the heading's More (js/util.js moreButton)
  const own = await page.evaluate(() => ({ h1: (document.querySelector('#page h1') || {}).textContent || null, more: !!document.querySelector('.bk-dayview .page-head .more-btn'), next: !!document.querySelector('.bk-dayview .bk-next-head'), back: !!document.querySelector('.bk-dayview .page-head .back-btn'), list: !!document.querySelector('.bk-dayview .bk-day-head') }));
  await page.locator('.bk-dayview .page-head .more-btn').click(); await page.waitForSelector('.more-menu');
  own.tools = await page.locator('.more-menu [role=menuitem] .more-name').allInnerTexts(); await page.keyboard.press('Escape'); await sleep(150);
  ok('Day as the chosen view is the Bookings page: its heading, More with the tools and Add from a link, the day’s list and Next up, no Back', own.h1 === 'Bookings' && own.more && own.tools.length >= 4 && ['Pipeline', 'Call sheets', 'Add from a link'].every(t => own.tools.includes(t)) && own.next && own.list && !own.back, JSON.stringify(own));
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(() => window.logiGo('bookings')); await sleep(500);
  ok('…and Vdex opens on it after a reload', (await views()).endsWith('Day*') && (await page.locator('.bk-dayview.bk-home h1').count()) === 1);
  // ---- 8. the Bookings calendar tutorial points at the calendar whatever the saved view (Day too) ----
  const tutorial = async name => {
    await page.evaluate(() => import('./js/tutorials.js').then(m => m.openChooser())); await page.waitForSelector('.sheet .card.tap');
    await page.locator('.sheet .card.tap', { hasText: new RegExp('^' + name + '$') }).click();
    const titles = [];
    await page.waitForSelector('.tour-card h2', { timeout: 10000 }).catch(() => {}); // reach() goes to the calendar first: on a busy machine, a few seconds
    for (let i = 0; i < 20; i++) {
      const h2 = page.locator('.tour-card h2');
      if (!(await h2.count())) { await sleep(1200); if (!(await h2.count())) break; }
      titles.push(await h2.innerText());
      const btn = page.locator('.tour-card .btn.primary'), label = await btn.innerText(), was = await page.locator('.tour-step').innerText();
      await btn.click(); if (label === 'Done') break;
      await page.waitForFunction(prev => !document.querySelector('.tour-card') || (document.querySelector('.tour-step') || {}).textContent !== prev, was, { timeout: 8000 }).catch(() => {}); await sleep(100);
    }
    await sleep(200);
    return titles;
  };
  let walked = await tutorial('Bookings calendar');
  ok('saved view Day: the Bookings calendar tutorial walks all seven steps', walked.length === 7 && walked[0] === 'Your calendar' && walked.includes('More') && walked.includes('Next up'), walked.join(' · '));
  walked = await tutorial('A day');
  ok('…and the A day tutorial shows the hours', walked.includes('The hours') && walked.includes('Views'), walked.join(' · '));
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-a'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  walked = await tutorial('Bookings calendar');
  ok('…from a day opened from the calendar too', walked.length === 7, walked.join(' · '));
  await press('month');

  // ---- keyboard ----
  await page.locator('#bk-view-month').focus(); await page.keyboard.press('ArrowRight');
  ok('← → move between the view buttons', await page.evaluate(() => document.activeElement.id === 'bk-view-two'));
  await page.keyboard.press('Enter'); await sleep(250);
  ok('…Enter picks one, and the focus stays on it', (await views()).includes('2 weeks*') && (await page.evaluate(() => document.activeElement.id === 'bk-view-two')));
  await press('month');
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-a'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);
  await page.locator('#bk-sq-2027-01-12').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown');
  ok('arrow keys move between the days of the month', await page.evaluate(() => document.activeElement.id === 'bk-sq-2027-01-20'));
  await page.keyboard.press('Enter'); await sleep(300);
  ok('…Enter opens the day, its heading taking the focus', /Wednesday,? 20 January 2027/.test(await title()) && (await page.evaluate(() => document.activeElement.matches('[data-view-head]'))));
  // ---- 4. a venue on another clock; 5. hours that widen to an early start ----
  g = await grid();
  ok('a 06:00 start widens the hours to begin at 06:00', g.from === 360 && g.hours[0] === '06:00', JSON.stringify(g.hours.slice(0, 2)));
  ok('a venue on another clock is not shaded, and the legend says why', (await page.locator('.bk-sun').count()) === 0 && /another clock/.test(await page.locator('.bk-sun-legend').innerText()));
  await page.locator('.cal-nav .icon-btn').nth(0).click(); await sleep(200); for (let i = 0; i < 4; i++) { await page.locator('.cal-nav .icon-btn').nth(0).click(); await sleep(120); }
  ok('no place for the sun at all: no shading, and the legend says how to give it one', /Friday,? 15 January 2027/.test(await title()) && (await page.locator('.bk-sun').count()) === 0 && /No sun shading/.test(await page.locator('.bk-sun-legend').innerText()) && (await page.locator('.bk-dayview .sunline').count()) === 0);
  await page.evaluate(() => localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5, lon: -0.12 }))); await page.locator('.cal-nav .icon-btn').nth(1).click(); await page.locator('.cal-nav .icon-btn').nth(0).click(); await sleep(250);
  ok('with a location saved on this device, the sun line and the shading fall back to it', (await page.locator('.bk-sun-gold').count()) >= 1 && /your saved location/.test(await page.locator('.bk-sun-legend').innerText()) && (await page.locator('.bk-dayview .sunline').count()) === 1);
  await page.evaluate(() => localStorage.removeItem('logi-loc'));

  // ---- 7. press and hold, + New, a tap ----
  const blk = page.locator('#bk-ev-cv-f-2027-01-15');
  const bb = await blk.boundingBox(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await sleep(3300);
  await page.waitForSelector('.sheet[aria-label="Delete this booking?"]', { timeout: 3000 }).catch(() => {}); await page.mouse.up(); await sleep(200);
  ok('press and hold a block for three seconds: the sheet that deletes the booking', /Studio pick-ups/.test(await page.locator('.sheet').innerText().catch(() => '')));
  await page.locator('.sheet button', { hasText: 'Keep it' }).click(); await sleep(200);
  ok('…and the hold does not open the booking', (await page.locator('.bk-detail').count()) === 0);
  await page.locator('.bk-dayview .page-head').getByRole('button', { name: '+ New' }).click(); await page.waitForSelector('.sheet form');
  ok('+ New on the Day view starts on that day', (await page.locator('.sheet form input[type=date]').first().inputValue()) === '2027-01-15');
  await page.keyboard.press('Escape'); await sleep(300);
  ok('…and Escape closes the form, nothing added', (await page.locator('.sheet').count()) === 0, await page.locator('.sheet').count().then(String));
  await sleep(1600); // a tap just after a hold is the hold's own (js/util.js hold), as on a card
  await blk.click(); await page.waitForSelector('.bk-detail');
  ok('a tap on a block opens the booking, and its Back names the day', (await page.locator('.bk-detail .page-head .back-btn').textContent()).trim() === (await page.evaluate(() => import('./js/util.js').then(u => u.fmtShort('2027-01-15')))));
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);

  // ---- 5. the chips; 6. edit days in their own colour in every view ----
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-a'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  ok('the chips: All, Shoot days, Edit days, All pressed', (await page.evaluate(() => [...document.querySelectorAll('.bk-filters .chip')].map(c => c.textContent.replace(/^[^A-Z]+/, '') + (c.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(','))) === 'All*,Shoot days,Edit days' && (await page.locator('.bk-filters[role=group][aria-label="Show"]').count()) === 1);
  const edit = await editColour();
  const editIn = sel => page.evaluate(([s, c]) => { const el = document.querySelector(s); return !!el && getComputedStyle(el).borderLeftColor === c; }, [sel, edit]);
  ok('Day: the edit day is a block in the edit colour', await editIn('#bk-ev-cv-d-2027-01-12.edit'));
  await page.locator('#bk-only-edit').click(); await sleep(250);
  g = await grid();
  ok('Edit days: only the edit day on the grid and in the day’s list', JSON.stringify(g.blocks) === '["Wedding"]' && g.any.length === 0 && (await page.locator('.bk-dayview > .list .card.tap').count()) === 1 && /Edit day/.test(await page.locator('.bk-dayview > .list').innerText()), JSON.stringify(g));
  ok('…the chip keeps the focus and says it is pressed', await page.evaluate(() => document.activeElement.id === 'bk-only-edit' && document.activeElement.getAttribute('aria-pressed') === 'true'));
  await page.locator('#bk-only-shoot').click(); await sleep(250);
  g = await grid();
  ok('Shoot days: the shoots, no edit day', JSON.stringify(g.blocks) === '["Brand film"]' && g.any.length === 1 && (await page.locator('.bk-dayview > .list .card.tap').count()) === 2, JSON.stringify(g));
  await page.locator('#bk-only-edit').click(); await sleep(200);
  for (const v of ['three', 'week', 'two', 'month']) {
    await press(v);
    const sel = v === 'three' ? '#bk-ev-cv-d-2027-01-12.edit' : '#bk-sq-2027-01-12 .mini.edit';
    const only = await page.evaluate(v => (v === 'three' ? [...document.querySelectorAll('.bk-block, .bk-ev-any')] : [...document.querySelectorAll('.cal .mini')]).every(x => x.classList.contains('edit')), v);
    ok(`${v}: the chip holds, only edit days show, in the edit colour`, only && (await editIn(sel)) && (await wide()));
  }
  ok('Next up keeps to the chip: the next edit day, said as one', /Next up \(edit days\)/i.test(await page.locator('.bk-month > h3').innerText()) && (await page.locator('.bk-month > .list .card.tap').count()) === 1 && /Edit day/.test(await page.locator('.bk-month > .list').innerText()));
  await page.locator('#bk-only-all').click(); await sleep(250);
  ok('All shows everything again (the month with the edit colour on the edit day’s line)', (await page.locator('#bk-sq-2027-01-12 .mini').count()) >= 2 && (await page.evaluate(() => getComputedStyle(document.querySelector('#bk-sq-2027-01-12 .dots i.edit') || document.body).backgroundColor)) !== '');
  await page.screenshot({ path: S + '/170-month-phone.png', fullPage: true });

  // ---- wide, and every view without sideways scroll ----
  await page.setViewportSize({ width: 1100, height: 900 }); await sleep(200);
  for (const v of ['month', 'two', 'week', 'three', 'day']) { await press(v); if (!(await wide())) ok(`wide: ${v} fits`, false); }
  ok('a wide screen: one day’s hours left, its bookings beside them', await page.evaluate(() => { const p = document.querySelector('.bk-dayview > .cal-panel'), l = document.querySelector('.bk-dayview > .list, .bk-dayview > .empty'); return !!p && !!l && l.getBoundingClientRect().left > p.getBoundingClientRect().right - 10; }));
  await page.screenshot({ path: S + '/170-day-wide.png', fullPage: true });
  await press('month');

  // ---- round 1 of review: free days, the clocks changing, an overnight shoot over two dates, the words ----
  await page.setViewportSize({ width: 360, height: 800 }); await sleep(200);
  // the sun by the clock on the two days a year the clocks change (London: 25 October 2026 and 28 March 2027)
  const dst = await page.evaluate(() => Promise.all([import('./js/bookings-cal.js'), import('./js/suncalc.js')]).then(([c, sc]) => ['2026-10-25', '2027-03-28', '2026-10-27'].map(iso => {
    const [y, m, d] = iso.split('-').map(Number), t = sc.getTimes(new Date(y, m - 1, d, 12), 51.5, -0.12), clk = x => x.getHours() * 60 + x.getMinutes() + x.getSeconds() / 60;
    const bands = c.sunBands(iso, { lat: 51.5, lon: -0.12 }, 2880), gold = bands.filter(b => b[0] === 'gold'), dark = bands.filter(b => b[0] === 'dark');
    const t2 = sc.getTimes(new Date(y, m - 1, d + 1, 12), 51.5, -0.12);
    return { iso, rise: Math.abs(gold[0][1] - clk(t.sunrise)), set: Math.abs(dark[1][1] - clk(t.sunset)), next: Math.abs(dark[2][2] - (1440 + clk(t2.sunrise))) };
  })));
  ok('the sun shading keeps to the clock on the days the clocks change, and the next morning too', dst.every(r => r.rise < 1 && r.set < 1 && r.next < 1), JSON.stringify(dst));

  // an overnight shoot entered over two dates is one night, not two
  await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.bookings.push({ id: 'cv-g', title: 'Night market', client: '', type: 'brand', date: '2027-02-13', endDate: '2027-02-14', start: '22:00', end: '02:00', status: 'Confirmed', crew: [], gear: [], stakeholders: [] }); })));
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-g'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  await press('three');
  const night = await page.evaluate(() => [...document.querySelectorAll('.bk-block[data-id="cv-g"]')].map(b => b.closest('.bk-col').dataset.day + ' ' + b.querySelector('.bk-block-sub').textContent));
  ok('3 days: an overnight shoot over two dates (22:00 to 02:00) is one block, on its first night', night.length === 1 && /^2027-02-13 22:00–02:00/.test(night[0]), JSON.stringify(night));
  await page.locator('#bk-gh-2027-02-14').click(); await sleep(300);
  const tail = await page.evaluate(() => { const b = document.querySelector('.bk-block[data-id="cv-g"]'); const g = document.querySelector('.bk-grid-body'); return b && { sub: b.querySelector('.bk-block-sub').textContent, top: parseFloat(b.style.top), from: +g.dataset.from, sr: b.querySelector('.sr-only').textContent }; });
  ok('…its last date, alone in the Day view, shows the morning it ends: from midnight to 02:00, said so', tail && tail.from === 0 && tail.top === 0 && /–02:00/.test(tail.sub) && !/22:00/.test(tail.sub) && /Until 02:00, from the night before/.test(tail.sr), JSON.stringify(tail));
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);

  // free days: the hours, the sun and the swipe all stay
  await page.evaluate(() => localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5, lon: -0.12 })));
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-g'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);
  for (let i = 0; i < 6; i++) await step(1); // 3 days from 13 Feb, six steps on: 3 to 5 March, nothing booked
  const free = await page.evaluate(() => ({ grid: !!document.querySelector('.bk-grid-body'), sun: document.querySelectorAll('.bk-sun').length, legend: /Golden hour/.test((document.querySelector('.bk-sun-legend') || {}).textContent || ''), note: (document.querySelector('.bk-none') || {}).textContent || '' }));
  ok('3 free days keep the working day’s hours, the sun and its legend, with a line that nothing is booked', free.grid && free.sun > 0 && free.legend && /Nothing booked/.test(free.note), JSON.stringify(free) + ' ' + (await title()));
  const swipeAt = async yAt => { await page.evaluate(() => window.scrollTo(0, document.querySelector('.bk-cal-panel').getBoundingClientRect().top + scrollY)); await sleep(80); const b = await page.locator('.bk-cal-panel').boundingBox(), y = b.y + yAt; await page.mouse.move(b.x + 300, y); await page.mouse.down(); await page.mouse.move(b.x + 180, y + 4, { steps: 4 }); await page.mouse.move(b.x + 50, y + 8, { steps: 4 }); await page.mouse.up(); await sleep(350); };
  const t0 = await title(); await swipeAt(400); const t1 = await title(); await swipeAt(400); const t2 = await title();
  ok('…and two swipes in the same place step on twice', t0 !== t1 && t1 !== t2 && t2 === '9–11 Mar' + YR, [t0, t1, t2].join(' → '));
  await page.locator('#bk-gh-2027-03-10').click(); await sleep(300);
  const freeDay = await page.evaluate(() => ({ grid: !!document.querySelector('.bk-grid-body'), sun: document.querySelectorAll('.bk-sun').length, body: document.querySelector('.bk-body').getBoundingClientRect().height }));
  ok('a free day in the Day view keeps its hours and sun', freeDay.grid && freeDay.sun > 0 && freeDay.body > 300, JSON.stringify(freeDay));
  await swipeAt(350); const d1 = await title(); await swipeAt(350); const d2 = await title();
  ok('…and the swipe goes on past it, day after free day', /11 March 2027/.test(d1) && /12 March 2027/.test(d2), d1 + ' → ' + d2);
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);
  await page.evaluate(() => localStorage.removeItem('logi-loc'));

  // the legend names every day it leaves unshaded: a venue on another clock, and days with no place at all
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('cv-e'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  await page.getByRole('button', { name: /^(‹ )?Calendar$/ }).click(); await sleep(300);
  const leg = await page.locator('.bk-sun-legend').innerText();
  ok('3 days with a far venue and two days with no place: both said, the days joined with “and”', /No sun shading on Wed,? 20 Jan: the venue is on another clock/.test(leg) && /No sun shading on Thu,? 21 Jan and Fri,? 22 Jan: no venue pinned/.test(leg), leg);

  // slim blocks never cut inside a number; every block has an edge in its tone
  await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { for (const [id, title, start, end, status] of [['cv-h', 'Harbour', '09:00', '13:00', 'Confirmed'], ['cv-i', 'Interview', '10:30', '11:30', 'Enquiry']]) d.bookings.push({ id, title, client: '', type: 'brand', date: '2027-01-21', start, end, status, crew: [], gear: [], stakeholders: [] }); })));
  await sleep(300);
  const slim = await page.evaluate(() => [...document.querySelectorAll('.bk-col[data-day="2027-01-21"] .bk-block')].map(b => { const sub = b.querySelector('.bk-block-sub'), end = b.querySelector('.bk-block-end'), cs = getComputedStyle(sub); return { id: b.dataset.id, fits: sub.scrollWidth <= sub.clientWidth + 0.5 || cs.textOverflow === 'ellipsis', endShown: !!end && getComputedStyle(end).display !== 'none', over: sub.scrollWidth > sub.clientWidth + 0.5, ellipsis: cs.textOverflow, edge: getComputedStyle(b).borderTopColor }; }));
  ok('two overlapping blocks on a phone: an ellipsis, never a clip; a slim one shows its start only', slim.length === 2 && slim.every(x => x.ellipsis === 'ellipsis' && (!x.over || !x.endShown)), JSON.stringify(slim));
  ok('…each block has an edge in its tone all round (an Enquiry reads on golden hour)', slim.every(x => !/rgba\(0, 0, 0, 0\)/.test(x.edge)), JSON.stringify(slim.map(x => x.edge)));

  // the titles: two weeks across months keep each date together; a phone's month says "+N" beside its dots
  await press('week'); await step(1); await press('two');
  ok('2 weeks across two months: each date kept on one line, a break only at the dash', /^25 Jan – 7 Feb( 2027)?$/.test(await rawTitle()), JSON.stringify(await rawTitle()));
  await press('month');
  const more = await page.evaluate(() => { const m = document.querySelector('#bk-sq-2027-01-12 .more'); return m && { text: m.innerText.trim(), word: getComputedStyle(m.querySelector('.bk-more-word')).display }; });
  ok('a phone’s month: “+1” beside the dots, without “more”', more && more.text === '+1' && more.word === 'none', JSON.stringify(more) + ' ' + (await title()));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})();
