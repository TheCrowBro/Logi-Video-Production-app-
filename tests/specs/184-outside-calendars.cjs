// Outside calendars (js/outside-cal.js, 1.7.10): Bookings → More → Outside calendars; a calendar added by its link
// (read through Vdex's server on the website: POST /ical, faked here), named from the file, in a colour of its own;
// its events on every view (Month, 2 weeks, Week, 3 days, Day) as grey blocks; switched off and on, recoloured,
// renamed, refreshed, removed; a clash note on the booking's page and in the booking form; a tap shows the event (its
// description as text, never as a page) and makes a booking from it; Vdex's own feed is refused; errors in plain words;
// what was read stays after a reload and is read again on opening. The secret link stays on the device: never in the
// database, a backup, a team's sealed records or a feedback email, and never in the address of a request. The desktop
// app's bridge and its fetch (desktop/ical-fetch.js), and the iPhone app's own HTTP and its phone calendars.
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const S = process.env.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');

// A week far enough ahead to be in every window: the Monday at least three weeks from today.
const iso = d => d.toISOString().slice(0, 10);
const t0 = new Date(); t0.setUTCHours(12, 0, 0, 0); t0.setUTCDate(t0.getUTCDate() + 21 + ((8 - t0.getUTCDay()) % 7));
const day = n => { const d = new Date(t0); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const MON = day(0), TUE = day(1), WED = day(2), THU = day(3), FRI = day(4);
const C = s => s.replace(/-/g, '');
const ev = (uid, title, ...lines) => ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${title}`, ...lines, 'END:VEVENT'].join('\r\n') + '\r\n';
const cal = (name, body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\nX-WR-CALNAME:${name}\r\n${body}END:VCALENDAR\r\n`;
const WORK_URL = 'https://calendar.google.com/calendar/ical/me%40example.com/private-5ecre7work0001/basic.ics';
const HOME_URL = 'https://outlook.office365.com/owa/calendar/abc/def/calendar.ics';
const FEED_URL = 'https://calendar.google.com/calendar/ical/vdexfeed/private-feed/basic.ics';
const SECRET = 'private-5ecre7work0001';
let extra = '', workDown = false;
const WORK = () => cal('Work',
  ev('w1', 'Dentist', `DTSTART;TZID=Europe/London:${C(TUE)}T100000`, `DTEND;TZID=Europe/London:${C(TUE)}T110000`, 'LOCATION:Harley Street\\, London', 'DESCRIPTION:Bring the form\\n<b>bold</b><img src=x onerror="window.__xss=1">')
  + ev('w2', 'Conference', `DTSTART;VALUE=DATE:${C(WED)}`, `DTEND;VALUE=DATE:${C(FRI)}`)
  + ev('w3', 'Team lunch', `DTSTART;TZID=Europe/London:${C(MON)}T120000`, `DTEND;TZID=Europe/London:${C(MON)}T130000`, 'TRANSP:TRANSPARENT')
  + extra);
const HOME = () => cal('Home', ev('h1', 'Gym', `DTSTART;TZID=Europe/London:${C(TUE)}T180000`, `DTEND;TZID=Europe/London:${C(TUE)}T190000`));
const FEED = () => cal('Vdex bookings', ev('vdex-x@vdex.app', 'Shoot', `DTSTART:${C(TUE)}T100000Z`));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1, timezoneId: 'Europe/London', locale: 'en-GB' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  // Vdex's server, as cloudflare/ical.mjs answers (its own tests are spec 185).
  const asked = [];
  await ctx.route(u => new globalThis.URL(u).pathname === '/ical', r => {
    const q = r.request(); let url = ''; try { url = JSON.parse(q.postData() || '{}').url; } catch { /* none */ }
    asked.push({ method: q.method(), address: q.url(), url });
    const cal = t => r.fulfill({ status: 200, contentType: 'text/calendar; charset=utf-8', headers: { 'Cache-Control': 'no-store' }, body: t });
    const no = (status, error) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error }) });
    if (q.method() !== 'POST') return no(405, 'method');
    if (url === WORK_URL) return workDown ? no(404, 'not-found') : cal(WORK());
    if (url === HOME_URL) return cal(HOME());
    if (url === FEED_URL) return cal(FEED());
    if (/example\.com/.test(url)) return no(400, 'host');
    return no(404, 'not-found');
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if ((m.type() === 'error' && !/^Failed to load resource/.test(m.text())) || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); }); // the refusals faked above are logged by the browser as failed loads
  page.on('dialog', d => d.dismiss());
  await page.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(([TUE, FRI]) => import('./js/store.js').then(s => s.update(d => {
    d.bookings.push({ id: 'xb1', title: 'Brand film', client: '', type: 'brand', date: TUE, start: '10:30', end: '12:00', status: 'Confirmed', crew: [], gear: [], stakeholders: [] },
      { id: 'xb2', title: 'Quiet day', client: '', type: 'brand', date: FRI, status: 'Confirmed', crew: [], gear: [], stakeholders: [] });
  })), [TUE, FRI]);
  await page.evaluate(() => window.logiGo('bookings')); await sleep(400);
  const manage = async () => { if (!(await page.locator('.sheet .xc-manage').count())) { await moreTool(page, 'Outside calendars'); await page.locator('.sheet .xc-manage').waitFor(); } };
  const closeSheet = async () => { while (await page.locator('.sheet-back').count()) { await page.keyboard.press('Escape'); await sleep(120); } };
  const add = async url => {
    if (!(await page.locator('#xc-url').count())) await page.locator('.xc-manage button', { hasText: 'Add a calendar' }).click();
    await page.locator('#xc-url').fill(url);
    await page.locator('.xc-add button', { hasText: /^Add$/ }).click();
    await page.waitForFunction(() => !document.querySelector('.xc-add button.btn.primary')?.disabled); await sleep(150);
  };
  const cards = () => page.locator('.xc-manage .xc-cal').evaluateAll(els => els.map(e => ({ name: e.querySelector('strong').textContent.trim(), status: e.querySelector('.xc-status').textContent, colour: e.querySelector('.xc-swatch').style.getPropertyValue('--xc') })));

  /* ---------------------------- 1. adding by link ---------------------------- */
  ok('Bookings → More has “Outside calendars”, saying what it is for', await page.evaluate(() => { document.querySelector('#page .more-btn').click(); const it = [...document.querySelectorAll('.more-menu .more-item')].find(b => /Outside calendars/.test(b.textContent)); const t = it && it.textContent; window.logiMore.close(); return /Show your Google, Outlook or iCloud calendars here/.test(t || ''); }));
  await manage();
  ok('the sheet starts empty, with ＋ Add a calendar', /No outside calendars yet/.test(await page.locator('.xc-manage').innerText()) && (await page.locator('.xc-manage button', { hasText: 'Add a calendar' }).count()) === 1);
  await page.locator('.xc-manage button', { hasText: 'Add a calendar' }).click();
  const how = await page.locator('.xc-how').innerText().catch(() => '');
  await page.locator('.xc-how summary').click(); const howOpen = await page.locator('.xc-how').innerText();
  ok('“How do I find this link?” opens on short steps for Google, Outlook and iCloud', /How do I find this link/.test(how) && /Secret address in iCal format/.test(howOpen) && /Publish a calendar/.test(howOpen) && /Public Calendar/.test(howOpen), howOpen.slice(0, 120));
  await add(WORK_URL.replace('https://', 'webcal://'));
  let list = await cards();
  ok('a webcal:// link is added: named from the calendar (“Work”), with its events counted', list.length === 1 && list[0].name === 'Work' && /Updated just now · 3 events/.test(list[0].status), JSON.stringify(list));
  const first = asked[asked.length - 1];
  ok('…read through Vdex’s server with a POST whose body holds the link (as https), never the address', first && first.method === 'POST' && first.url === WORK_URL && !first.address.includes(SECRET) && !/[?#]/.test(first.address), JSON.stringify(first));
  await add(HOME_URL);
  list = await cards();
  ok('a second calendar gets a colour of its own', list.length === 2 && list[1].name === 'Home' && list[0].colour && list[1].colour && list[0].colour !== list[1].colour, JSON.stringify(list.map(c => c.colour)));
  await add(FEED_URL);
  ok('Vdex’s own “Vdex bookings” feed is refused, saying why (bookings are not shown twice)', (await cards()).length === 2 && /Vdex’s own “Vdex bookings” calendar/.test(await page.locator('.xc-add').innerText()));
  await add('https://example.com/my.ics');
  ok('a site Vdex’s server does not fetch from: plain words that point to the desktop and iPhone apps', /can’t fetch calendars from this site on the web.*desktop or iPhone app/.test(await page.locator('.xc-add').innerText()));
  await add('https://calendar.google.com/calendar/ical/nobody/private-x/basic.ics');
  ok('a link that leads nowhere: “The calendar wasn’t found…”', /The calendar wasn’t found/.test(await page.locator('.xc-add').innerText()) && (await cards()).length === 2);
  await add(WORK_URL);
  ok('the same calendar twice: “already here”', /already here/.test(await page.locator('.xc-add').innerText()) && (await cards()).length === 2);
  await add('not a link');
  ok('something that is not a link: says it should start with https:// or webcal://', /https:\/\/ or webcal:\/\//.test(await page.locator('.xc-add').innerText()));
  await closeSheet();

  /* ---------------------------- 2. every view ---------------------------- */
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('xb1'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  const press = id => page.locator('#bk-view-' + id).click().then(() => sleep(250));
  const xcIn = sel => page.locator(sel).evaluateAll(els => els.map(e => e.textContent.trim()));
  await press('month');
  const sq = await page.evaluate(t => { const d = document.querySelector(`.day[data-date="${t}"]`); return { minis: [...d.querySelectorAll('.mini')].map(m => (m.classList.contains('bk-xc') ? 'x:' : 'b:') + m.textContent.trim()), label: d.getAttribute('aria-label') }; }, TUE);
  ok('Month: the booking first, then the outside event in the room left, “+1 more”', JSON.stringify(sq.minis) === JSON.stringify(['b:Brand film', 'x:Dentist']) && /\+1/.test(await page.locator(`.day[data-date="${TUE}"] .more`).innerText()), JSON.stringify(sq.minis));
  ok('…and the square’s name says the outside events, with their calendars', /2 outside events: .*Dentist, busy in Work \(outside calendar\).*Gym, busy in Home/.test(sq.label), sq.label);
  await press('two');
  ok('2 weeks: the outside events on their days (Dentist and Gym on Tuesday, Conference Wednesday and Thursday)', JSON.stringify(await xcIn(`.day[data-date="${TUE}"] .mini.bk-xc`)) === JSON.stringify(['10:00Dentist', '18:00Gym']) && (await xcIn(`.day[data-date="${WED}"] .mini.bk-xc`)).includes('Conference') && (await xcIn(`.day[data-date="${THU}"] .mini.bk-xc`)).includes('Conference') && !(await xcIn(`.day[data-date="${FRI}"] .mini.bk-xc`)).length);
  await press('week');
  ok('Week: the same', (await page.locator(`.day[data-date="${TUE}"] .mini.bk-xc`).count()) === 2 && (await page.locator(`.day[data-date="${MON}"] .mini.bk-xc.free`).count()) === 1);
  await press('three');
  const blocks = await page.locator('.bk-col .bk-block.bk-xc').evaluateAll(els => els.map(e => ({ day: e.closest('.bk-col').dataset.day, t: e.querySelector('.bk-block-title').textContent, sub: e.querySelector('.bk-block-sub').textContent, xc: e.style.getPropertyValue('--xc') })));
  ok('3 days: Dentist and Gym as blocks at their hours on Tuesday', blocks.length === 2 && blocks.every(b => b.day === TUE) && blocks[0].t === 'Dentist' && blocks[0].sub === '10:00–11:00' && blocks[1].t === 'Gym', JSON.stringify(blocks));
  ok('…each in its calendar’s colour', blocks[0].xc === list[0].colour && blocks[1].xc === list[1].colour);
  const pill = await page.locator('.bk-ev-any.bk-xc').evaluateAll(els => els.map(e => ({ t: e.textContent, col: e.style.gridColumn })));
  ok('…and Conference in the “All day” row, one pill across Wednesday and Thursday', pill.length === 1 && /Conference/.test(pill[0].t) && pill[0].col.replace(/\s/g, '') === '2/4', JSON.stringify(pill));
  const lanes = await page.evaluate(t => { const col = document.querySelector(`.bk-col[data-day="${t}"]`); const b = col.querySelector('.bk-block:not(.bk-xc)').getBoundingClientRect(), x = col.querySelector('.bk-block.bk-xc').getBoundingClientRect(); return b.right <= x.left + 1 || x.right <= b.left + 1; }, TUE);
  ok('…the booking and the outside event that overlap it sit side by side', lanes);
  ok('…grey, not a booking’s colour: italic, hatched', await page.evaluate(() => { const e = document.querySelector('.bk-block.bk-xc'), cs = getComputedStyle(e.querySelector('.bk-block-title')); return cs.fontStyle === 'italic' && /repeating-linear-gradient/.test(getComputedStyle(e).backgroundImage); }));
  await press('day');
  ok('Day: the day’s outside events as blocks (Tuesday: Dentist, Gym)', JSON.stringify(await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')) === JSON.stringify(['Dentist', 'Gym']));

  /* ---------------------------- 3. tap: the event, and a booking from it ---------------------------- */
  await page.locator('.bk-block.bk-xc', { hasText: 'Dentist' }).click();
  await page.locator('.sheet .xc-event').waitFor();
  const sheetText = await page.locator('.sheet .xc-event').innerText();
  ok('a tap shows the event: its time, place and calendar', /10:00–11:00/.test(sheetText) && /Harley Street, London/.test(sheetText) && /Work · outside calendar/.test(sheetText) && (await page.locator('.sheet h2').last().innerText()) === 'Dentist', sheetText.slice(0, 160));
  const desc = await page.evaluate(() => { const d = document.querySelector('.sheet .xc-desc'); return { text: d.textContent, els: d.querySelectorAll('*').length, xss: window.__xss }; });
  ok('…its description as text only: the markup shows as letters, nothing of it is a page', desc.text.includes('<b>bold</b><img src=x') && desc.els === 0 && desc.xss === undefined, JSON.stringify(desc));
  ok('…and says Vdex only shows it', /Vdex only shows this event/.test(sheetText));
  await page.locator('.sheet button', { hasText: 'Make a booking from this' }).click();
  await page.locator('.sheet form [data-key="title"]').waitFor();
  const form = await page.evaluate(() => Object.fromEntries(['title', 'date', 'endDate', 'start', 'end', 'address', 'notes'].map(k => [k, document.querySelector(`.sheet form [data-key="${k}"]`)?.value])));
  ok('＋ Make a booking from this: the form filled with its title, date, times, place and notes', form.title === 'Dentist' && form.date === TUE && form.endDate === '' && form.start === '10:00' && form.end === '11:00' && form.address === 'Harley Street, London' && /^Bring the form/.test(form.notes), JSON.stringify(form));
  // The booking made from an event is that event, not a clash with it: no warning about the Dentist for the Dentist.
  ok('…and the form does not call the event it was made from a clash', !(await page.locator('.sheet .xc-form-clash').isVisible().catch(() => false)));
  const selfClash = await page.evaluate(t => import('./js/bookings-cal.js').then(m => [m.clashesWithOutside({ title: 'Dentist', date: t, start: '10:00', end: '11:00' }).length, m.clashesWithOutside({ title: 'Brand film', date: t, start: '10:00', end: '11:00' }).map(x => x.ev.title).join()]), TUE);
  ok('…while another booking at that time still clashes with it', selfClash[0] === 0 && selfClash[1] === 'Dentist', JSON.stringify(selfClash));
  await closeSheet();
  await page.locator('.bk-ev-any.bk-xc').click().catch(async () => { await press('three'); await page.locator('.bk-ev-any.bk-xc').click(); });
  await page.locator('.sheet .xc-event').waitFor().catch(() => {});
  const allDayText = await page.locator('.sheet .xc-event').innerText().catch(() => '');
  ok('an all-day event over two days says so', /→.*all day/.test(allDayText), allDayText);
  await page.locator('.sheet button', { hasText: 'Make a booking from this' }).click();
  await page.locator('.sheet form [data-key="title"]').waitFor();
  const form2 = await page.evaluate(() => Object.fromEntries(['title', 'date', 'endDate', 'start'].map(k => [k, document.querySelector(`.sheet form [data-key="${k}"]`)?.value])));
  ok('…its booking runs over both days, with no time', form2.title === 'Conference' && form2.date === WED && form2.endDate === THU && form2.start === '', JSON.stringify(form2));
  await closeSheet();

  /* ---------------------------- 4. clashes ---------------------------- */
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('xb1'))); await page.waitForSelector('.bk-detail');
  const note = await page.locator('.bk-detail .hero .xc-clash').innerText().catch(() => '');
  ok('the booking’s page: “⚠ Clashes with: Dentist (Work)” under its dates (Gym at 18:00 does not clash)', /^⚠ Clashes with: Dentist \(Work\)$/.test(note.trim()), note);
  await page.locator('.xc-clash button').click(); await page.locator('.sheet .xc-event').waitFor();
  ok('…tapping it shows the event', (await page.locator('.sheet h2').last().innerText()) === 'Dentist');
  await closeSheet();
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('xb2'))); await page.waitForSelector('.bk-detail');
  ok('a booking that clashes with nothing has no note (the Conference ended the day before)', (await page.locator('.bk-detail .xc-clash').count()) === 0);
  await page.locator('.bk-detail .page-head .btn', { hasText: 'Edit' }).click(); await page.locator('.sheet form [data-key="date"]').waitFor();
  ok('the form of a booking that clashes with nothing shows no line', !(await page.locator('.sheet .xc-form-clash').isVisible()));
  await page.locator('.sheet form [data-key="date"]').fill(TUE); await page.locator('.sheet form [data-key="start"]').fill('10:15'); await page.locator('.sheet form [data-key="end"]').fill('10:45'); await sleep(100);
  const fc = await page.locator('.sheet .xc-form-clash').innerText();
  ok('…once its dates and times meet an outside event, the form says so, at once', await page.locator('.sheet .xc-form-clash').isVisible() && /Clashes with: Dentist \(Work, .*10:00–11:00\)/.test(fc), fc);
  await page.locator('.sheet form [data-key="start"]').fill('11:15'); await page.locator('.sheet form [data-key="end"]').fill('12:00'); await sleep(100);
  ok('…and stops when they no longer do', !(await page.locator('.sheet .xc-form-clash').isVisible()));
  await page.locator('.sheet form [data-key="start"]').fill(''); await page.locator('.sheet form [data-key="end"]').fill(''); await page.locator('.sheet form [data-key="date"]').fill(MON); await sleep(100);
  ok('…a free event (Team lunch, shown as free) never clashes', !(await page.locator('.sheet .xc-form-clash').isVisible()));
  await closeSheet();
  const fn = await page.evaluate(([w]) => import('./js/bookings-cal.js').then(m => m.clashesWithOutside({ date: w, start: '', end: '' }).map(x => `${x.ev.title} (${x.name})`)), [WED]);
  ok('clashesWithOutside(range) answers for any dates (for the paste sheet)', JSON.stringify(fn) === JSON.stringify(['Conference (Work)']), JSON.stringify(fn));

  /* ---------------------------- 5. on and off, colour, name ---------------------------- */
  await page.evaluate(() => window.logiGo('bookings')); await sleep(200);
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('xb1'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(300);
  await press('day'); // Day as the chosen view: the page's own heading, with More
  await manage();
  await page.locator('.xc-cal', { hasText: 'Home' }).locator('.xc-on input').uncheck(); await sleep(150);
  await closeSheet(); await sleep(150);
  ok('a calendar switched off leaves the calendar (Gym gone, Dentist stays)', JSON.stringify(await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')) === JSON.stringify(['Dentist']));
  await manage();
  await page.locator('.xc-cal', { hasText: 'Home' }).locator('.xc-on input').check(); await sleep(150);
  const w = page.locator('.xc-cal', { hasText: 'Work' });
  await w.locator('.xc-edit summary').click();
  await w.locator('.xc-colour[aria-label="Pink"]').click(); await sleep(100);
  await page.locator('.xc-cal', { hasText: 'Work' }).locator('.xc-edit input[type=text]').fill('Office'); await page.locator('.xc-cal', { hasText: 'Work' }).locator('.xc-edit input[type=text]').press('Tab'); await sleep(150);
  list = await cards();
  ok('…switched on again; a colour chosen from the palette; renamed', list[0].name === 'Office' && list[0].colour === '#c2549d' && (await page.locator('.xc-cal').first().locator('.xc-colour.on[aria-pressed="true"]').getAttribute('aria-label')) === 'Pink', JSON.stringify(list));
  await closeSheet(); await sleep(150);
  const after = await page.locator('.bk-col .bk-block.bk-xc').evaluateAll(els => els.map(e => [e.querySelector('.bk-block-title').textContent, e.style.getPropertyValue('--xc')]));
  ok('…and the calendar follows: both back, Dentist in pink, its calendar named Office', JSON.stringify(after) === JSON.stringify([['Dentist', '#c2549d'], ['Gym', list[1].colour]]) && /in Office/.test(await page.locator('.bk-block.bk-xc .sr-only').first().innerText()), JSON.stringify(after));

  /* ---------------------------- 6. refresh, errors ---------------------------- */
  extra = ev('w4', 'Review call', `DTSTART;TZID=Europe/London:${C(TUE)}T140000`, `DTEND;TZID=Europe/London:${C(TUE)}T143000`);
  await manage();
  await page.locator('.xc-manage button', { hasText: 'Refresh now' }).click();
  await page.waitForFunction(() => /4 events/.test(document.querySelector('.xc-cal .xc-status')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  ok('↻ Refresh now reads them again: the new event is counted…', /Updated just now · 4 events/.test((await cards())[0].status), (await cards())[0].status);
  await closeSheet(); await sleep(150);
  ok('…and shown', (await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')).includes('Review call'));
  workDown = true;
  await manage();
  await page.locator('.xc-manage button', { hasText: 'Refresh now' }).click();
  await page.waitForFunction(() => /Couldn/.test(document.querySelector('.xc-cal .xc-status')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  const st = (await cards())[0].status;
  ok('a calendar that can no longer be read says why, in plain words, and that what was read before still shows', /^⚠ Couldn’t reach it: The calendar wasn’t found\. Its link may have been reset: copy it again from your calendar\. Showing what Vdex read just now\.$/.test(st), st);
  await closeSheet(); await sleep(150);
  ok('…and its events stay on the calendar meanwhile', (await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')).includes('Dentist'));
  workDown = false; extra = '';

  /* ---------------------------- 7. the link stays on this device ---------------------------- */
  const priv = await page.evaluate(async secret => {
    const s = await import('./js/store.js'), f = await import('./js/feedback.js'), sp = await import('./js/org/split.js');
    window.__vdexErrors = (window.__vdexErrors || []);
    const sealed = []; for (const [list, recs] of Object.entries(s.db)) { const kind = sp.kindOfList(list); if (kind && Array.isArray(recs)) for (const r of recs) sealed.push(JSON.stringify(sp.split(kind, r))); }
    const ls = Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(secret));
    return { db: JSON.stringify(s.db).includes(secret), backup: s.exportJSON().includes(secret), sealed: sealed.length > 0 && sealed.some(x => x.includes(secret)), sealedN: sealed.length, feedback: f.details().includes(secret) || f.mailtoFor('Help', 'Hi').includes(secret), ls, errors: JSON.stringify(window.__vdexErrors).includes(secret) };
  }, SECRET);
  ok('the secret link is kept only in logi-xcal on this device', JSON.stringify(priv.ls) === JSON.stringify(['logi-xcal']), JSON.stringify(priv.ls));
  ok('…never in the database or a backup of it', !priv.db && !priv.backup);
  ok('…never in what a team’s sync seals and sends (every record split as js/org/split.js does)', priv.sealedN > 0 && !priv.sealed, String(priv.sealedN));
  ok('…never in a feedback email’s details, nor in the errors kept for them', !priv.feedback && !priv.errors);
  ok('…and never in the address of a request: every one went to /ical as a POST', asked.length > 0 && asked.every(a => a.method === 'POST' && !a.address.includes(SECRET) && new URL(a.address).pathname === '/ical' && !new URL(a.address).search));

  /* ---------------------------- 7b. sealed by the app lock, as the other links are ---------------------------- */
  {
    const setVis = hidden => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    await page.evaluate(() => import('./js/lock.js').then(l => l.setPin('246810')));
    await page.waitForFunction(() => !!localStorage.getItem('logi-vault'), null, { timeout: 60000 });
    const names = () => page.evaluate(() => import('./js/outside-cal.js').then(m => m.calendars().map(c => c.name).join(',')));
    const was = await names();
    await setVis(true); await sleep(700);
    const hid = await page.evaluate(async secret => { const m = await import('./js/outside-cal.js'); await m.refreshOutside({ force: true }); const has = t => Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(t)); return { plain: has(secret), events: [...has('Dentist'), ...has('Harley Street')], vault: !!localStorage.getItem('logi-vault') }; }, SECRET);
    ok('with a PIN, while Vdex is hidden or locked no secret link is on the disk in plain, even after a refresh then (it is in the encrypted vault, as the feed’s link is)', hid.plain.length === 0 && hid.vault, JSON.stringify(hid));
    ok('…nor what the calendars hold: their events’ titles and places are not on the disk in plain either', hid.events.length === 0, JSON.stringify(hid.events));
    await setVis(false); await sleep(700);
    const back = await page.evaluate(secret => (localStorage.getItem('logi-xcal') || '').includes(secret), SECRET);
    ok('…back in sight, the links are back as they were, none lost', back && (await names()) === was && was.split(',').length === 2, `${back} ${was}`);
    await sleep(300);
    const evBack = await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('logi-xcal-ev') || '{}'); return Object.values(c).reduce((n, v) => n + v.ev.length, 0); });
    ok('…and so are the events read, kept on this device again for the next start', evBack === 4, String(evBack));
    // A calendar renamed (or added) and Vdex closed a moment later: the encrypted copy already holds the change, so
    // closing seals at once, as it must on the way out of a page, where nothing asynchronous gets to finish.
    await page.evaluate(() => import('./js/outside-cal.js').then(m => m.setCalendar(m.calendars()[0].id, { name: 'Office 2' })));
    await sleep(1500);
    const closed = await page.evaluate(secret => { dispatchEvent(new Event('pagehide')); const r = Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(secret)); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })); return r; }, SECRET);
    ok('a calendar changed and Vdex closed a moment later: its secret link is sealed at once, not left on the disk in plain', closed.length === 0, JSON.stringify(closed));
    await setVis(false); await sleep(700);
    await page.evaluate(() => import('./js/outside-cal.js').then(m => m.setCalendar(m.calendars()[0].id, { name: 'Office' })));
    await page.evaluate(() => import('./js/lock.js').then(l => l.removePin()));
    await page.waitForFunction(() => !localStorage.getItem('logi-lock'), null, { timeout: 30000 });
  }

  /* ---------------------------- 8. after a reload; read on opening ---------------------------- */
  workDown = true; // offline-like: what was read before must show
  await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('logi-xcal')); for (const c of l) { c.at = Date.now() - 20 * 60e3; c.err = ''; c.errAt = 0; } localStorage.setItem('logi-xcal', JSON.stringify(l)); });
  const before = asked.length;
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(() => window.logiGo('bookings')); await sleep(300);
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('xb1'))); await page.waitForSelector('.bk-detail');
  ok('after a reload the clash note is there at once, from what this device kept', /Clashes with: Dentist \(Office\)/.test(await page.locator('.bk-detail .xc-clash').innerText().catch(() => '')));
  await page.locator('.bk-detail .page-head .back-btn').click(); await sleep(2200);
  ok('…the calendar shows the kept events', (await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')).includes('Dentist'));
  ok('…and, as they were last read 20 minutes ago, Vdex reads each again on opening', asked.length - before >= 2, String(asked.length - before));
  workDown = false;

  /* ---------------------------- 9. remove ---------------------------- */
  await press('day');
  await manage();
  await page.locator('.xc-cal', { hasText: 'Home' }).locator('.xc-edit summary').click();
  await page.locator('.xc-cal', { hasText: 'Home' }).locator('button', { hasText: 'Remove' }).click(); await sleep(150);
  ok('Remove takes a calendar off the list…', JSON.stringify((await cards()).map(c => c.name)) === JSON.stringify(['Office']));
  await closeSheet(); await sleep(150);
  const kept = await page.evaluate(home => ({ list: localStorage.getItem('logi-xcal') || '', ev: localStorage.getItem('logi-xcal-ev') || '', home }), HOME_URL);
  ok('…off the calendar, and out of this device’s storage, link and events', !(await xcIn('.bk-col .bk-block.bk-xc .bk-block-title')).includes('Gym') && !kept.list.includes(HOME_URL) && !kept.ev.includes('Gym'));
  await manage();
  await page.locator('.xc-cal').first().locator('.xc-edit summary').click();
  await page.locator('.xc-cal').first().locator('button', { hasText: 'Remove' }).click(); await sleep(150);
  ok('removing the last leaves nothing behind in storage', await page.evaluate(() => localStorage.getItem('logi-xcal') === null && localStorage.getItem('logi-xcal-ev') === null));
  await closeSheet();

  /* ---------------------------- 10. the Calendar & email panel links here ---------------------------- */
  await moreTool(page, 'Calendar & email'); await sleep(200);
  await page.locator('.sheet .xc-link button', { hasText: 'Outside calendars' }).click();
  await page.waitForSelector('.sheet .xc-manage', { timeout: 5000 }).catch(() => {});
  ok('Calendar & email has a section that opens Outside calendars', (await page.locator('.sheet .xc-manage').count()) === 1);
  await closeSheet();

  /* ---------------------------- 11. the desktop app's bridge ---------------------------- */
  const n0 = asked.length;
  const viaBridge = await page.evaluate(async ([url, text]) => {
    window.vdexDesktop = { ...(window.vdexDesktop || {}), fetchCalendar: async u => { (window.__bridged = window.__bridged || []).push(u); return { ok: true, text }; } };
    const m = await import('./js/outside-cal.js'); const c = await m.addLink(url); const bad = (window.vdexDesktop.fetchCalendar = async () => ({ error: 'not-ical' }), await m.addLink('https://example.org/other.ics').catch(e => e.message));
    delete window.vdexDesktop; return { n: c.n, name: c.name, bridged: window.__bridged, bad };
  }, ['https://intranet.example.org/team.ics', WORK()]);
  ok('in the desktop app a calendar is fetched through its bridge, from any site, and not through Vdex’s server', viaBridge.n === 3 && JSON.stringify(viaBridge.bridged) === JSON.stringify(['https://intranet.example.org/team.ics']) && asked.length === n0, JSON.stringify(viaBridge));
  ok('…and the bridge’s refusals are said in the same plain words', viaBridge.bad === 'That link doesn’t lead to a calendar file (.ics).', viaBridge.bad);
  /* ---------------------------- 11b. on a real device: coming back online, removing mid-read, two windows, storage ---------------------------- */
  {
    const r = await page.evaluate(async ([TUE]) => {
      window.__tue = TUE;
      const C = d => d.replace(/-/g, ''), E = (uid, title, d, extra = '') => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART:${C(d)}T100000Z\r\nDTEND:${C(d)}T110000Z\r\n${extra}END:VEVENT\r\n`;
      const day = n => { const x = new Date(TUE + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const long = 'Join the meeting: https://teams.example.org/l/meetup-join/' + 'x'.repeat(2900);
      const ics = u => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + (/big/.test(u) ? Array.from({ length: 400 }, (_, i) => E('m' + i, 'Meeting ' + i, day(i % 300 - 20), `DESCRIPTION:${long}\r\n`)).join('') : E(u, /b\.example/.test(u) ? 'B-event' : 'A-event', TUE)) + 'END:VCALENDAR\r\n';
      const calls = []; let slow = null;
      window.vdexDesktop = { ...(window.vdexDesktop || {}), fetchCalendar: async u => { calls.push(u); if (slow && u.includes(slow.part)) await slow.wait; return { ok: true, text: ics(u) }; } };
      const m = await import('./js/outside-cal.js'); const out = {};
      for (const c of m.calendars()) m.removeCalendar(c.id);
      const a = await m.addLink('https://a.example.org/a.ics'), b = await m.addLink('https://b.example.org/b.ics');
      const sleep = ms => new Promise(res => setTimeout(res, ms));
      // Coming back online: a calendar that failed for want of a connection is read again at once, not 15 minutes later.
      const l = JSON.parse(localStorage.getItem('logi-xcal')); for (const c of l) Object.assign(c, { at: Date.now() - 5 * 60e3, err: 'offline', errAt: Date.now() - 30e3 }); localStorage.setItem('logi-xcal', JSON.stringify(l));
      let n = calls.length; dispatchEvent(new Event('online')); await sleep(400);
      out.online = calls.length - n; out.onlineErr = m.calendars().map(c => c.err).join();
      // Removed while it is being read: none of its events come back onto the disk.
      let go; slow = { part: 'b.example.org', wait: new Promise(res => { go = res; }) };
      const p = m.refreshOutside({ force: true }); await sleep(50);
      m.removeCalendar(b.id); go(); await p; slow = null;
      await m.refreshOutside({ force: true });
      out.removedKept = (localStorage.getItem('logi-xcal-ev') || '').includes('B-event');
      // Another window changed the list (and kept fewer events): what this window holds is not read again for it.
      const l2 = JSON.parse(localStorage.getItem('logi-xcal')); l2[0].name = 'A2'; localStorage.setItem('logi-xcal', JSON.stringify(l2)); localStorage.removeItem('logi-xcal-ev');
      n = calls.length; await m.refreshOutside(); out.twoWindows = calls.length - n; out.stillShown = m.clashesWithOutside({ date: window.__tue, start: '09:00', end: '18:00' }).length;
      // The desktop app offline: said as no connection, not as a site that could not be reached.
      window.vdexDesktop.fetchCalendar = async () => ({ error: 'unreachable' });
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      out.offlineWords = await m.addLink('https://c.example.org/c.ics').catch(e => e.message);
      delete navigator.onLine;
      // Storage: a work calendar of long meeting invitations is kept small, so it never crowds out the bookings.
      window.vdexDesktop.fetchCalendar = async u => ({ ok: true, text: ics(u) });
      for (const c of m.calendars()) m.removeCalendar(c.id);
      await m.addLink('https://big.example.org/big.ics');
      const kept = localStorage.getItem('logi-xcal-ev') || '';
      out.bigKept = kept.length; out.longestDesc = Math.max(0, ...Object.values(JSON.parse(kept || '{}')).flatMap(v => v.ev.map(e => (e[6] || '').length)));
      out.bigShown = m.calendars()[0].n;
      // …and when the storage is full, the old copy goes rather than stays in the way.
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === 'logi-xcal-ev') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
      try { await m.refreshOutside({ force: true }); } finally { Storage.prototype.setItem = set; }
      out.fullGone = localStorage.getItem('logi-xcal-ev') === null;
      for (const c of m.calendars()) m.removeCalendar(c.id);
      delete window.vdexDesktop;
      return out;
    }, [TUE]).catch(e => ({ crash: String(e) }));
    ok('back online, a calendar that failed for want of a connection is read again at once', r.online === 2 && r.onlineErr === ',', JSON.stringify(r));
    ok('a calendar removed while it was being read leaves none of its events on the disk', r.removedKept === false, JSON.stringify(r));
    ok('another window changing the list does not make this one read its calendars again (no request every minute)', r.twoWindows === 0 && r.stillShown > 0, JSON.stringify(r));
    ok('the desktop app offline says “No connection”', /^No connection/.test(r.offlineWords || ''), r.offlineWords);
    ok('a big calendar of long invitations is kept small on the disk (descriptions cut), all its events still shown', r.bigKept > 0 && r.bigKept <= 800e3 && r.longestDesc <= 501 && r.bigShown === 400, JSON.stringify({ kept: r.bigKept, longest: r.longestDesc, n: r.bigShown }));
    ok('…and when the storage is full the old copy is removed, leaving the room to the bookings', r.fullGone === true, JSON.stringify(r));
  }
  ok('no errors on the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();

  /* ---------------------------- 12. the desktop app's fetch (desktop/ical-fetch.js) ---------------------------- */
  {
    const { checkUrl, fetchCalendar, wireCalendars } = require(path.join(ROOT, 'desktop/ical-fetch.js'));
    const ICS = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', seen = [];
    const resp = (status, body = '', headers = {}) => new Response(body, { status, headers });
    const fake = async (url, init) => {
      seen.push({ url, init });
      if (url.endsWith('/ok.ics')) return resp(200, ICS);
      if (url.endsWith('/hop')) return resp(302, '', { location: 'https://other.example.org/ok.ics' });
      if (url.endsWith('/to-local')) return resp(302, '', { location: 'https://192.168.1.1/ok.ics' });
      if (url.endsWith('/to-http')) return resp(302, '', { location: 'http://other.example.org/ok.ics' });
      if (url.endsWith('/html')) return resp(200, '<html>');
      if (url.endsWith('/big')) return resp(200, ICS, { 'content-length': String(6 * 1024 * 1024) });
      if (url.endsWith('/gone')) return resp(404);
      return resp(500);
    };
    ok('desktop: https on any host passes; webcal:// is https', checkUrl('https://cal.example.org/x.ics').url === 'https://cal.example.org/x.ics' && checkUrl('webcal://cal.example.org/x.ics').url === 'https://cal.example.org/x.ics');
    ok('desktop: http, this computer, the local network and a user name are refused', ['http://cal.example.org/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://192.168.0.5/x', 'https://172.20.0.1/x', 'https://169.254.169.254/x', 'https://[::1]/x', 'https://me:pw@cal.example.org/x', 'https://printer.local/x', 'file:///etc/passwd'].every(u => checkUrl(u).error), ['http://cal.example.org/x', 'https://localhost/x', 'https://[::1]/x'].map(u => checkUrl(u).error).join(','));
    const r1 = await fetchCalendar(fake, 'webcal://cal.example.org/ok.ics');
    ok('desktop: a calendar comes back as text; no credentials, no cache, redirects by hand', r1.ok && r1.text === ICS && seen[0].init.credentials === 'omit' && seen[0].init.cache === 'no-store' && seen[0].init.redirect === 'manual');
    ok('desktop: a redirect to another https site is followed', (await fetchCalendar(fake, 'https://cal.example.org/hop')).ok === true);
    ok('desktop: …but not to the local network or to http', (await fetchCalendar(fake, 'https://cal.example.org/to-local')).error === 'redirect-host' && (await fetchCalendar(fake, 'https://cal.example.org/to-http')).error === 'redirect-host');
    ok('desktop: not a calendar, too big, not found, a server error: each a word the page explains', (await fetchCalendar(fake, 'https://cal.example.org/html')).error === 'not-ical' && (await fetchCalendar(fake, 'https://cal.example.org/big')).error === 'too-big' && (await fetchCalendar(fake, 'https://cal.example.org/gone')).error === 'not-found' && (await fetchCalendar(fake, 'https://cal.example.org/boom')).error === 'upstream');
    const slow = await fetchCalendar(() => new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('t'), { name: 'TimeoutError' })), 20)), 'https://cal.example.org/slow', { timeout: 10 });
    ok('desktop: a calendar that does not answer: timeout', slow.error === 'timeout');
    // The local network by name: a calendar (or a redirect from one) can name the router or a printer, which the
    // computer finds by its name. Names that are local by their form are refused outright; any other name is looked
    // up first, and one that leads to this computer or the local network is refused before anything is asked of it.
    ok('desktop: names of the local network by their form are refused (one word, .lan, .home.arpa, .internal, .localdomain)', ['https://router/x', 'https://nas.lan/x', 'https://box.home.arpa/x', 'https://svc.internal/x', 'https://pi.localdomain/x', 'https://cal.example.local./x'].every(u => checkUrl(u).error === 'host'), ['https://router/x', 'https://nas.lan/x'].map(u => JSON.stringify(checkUrl(u))).join(','));
    const DNS = { 'cal.example.org': ['93.184.216.34'], 'other.example.org': ['93.184.216.35'], 'printer.example.org': ['192.168.1.20'], 'v6.example.org': ['2606:2800:220:1::1', 'fd00::5'], 'mapped.example.org': ['::ffff:10.0.0.1'], 'cgnat.example.org': ['100.100.1.1'] };
    const lookup = async host => { if (!DNS[host]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }); return DNS[host].map(address => ({ address, family: address.includes(':') ? 6 : 4 })); };
    const n1 = seen.length;
    const viaName = await Promise.all(['printer.example.org', 'v6.example.org', 'mapped.example.org', 'cgnat.example.org'].map(hst => fetchCalendar(fake, `https://${hst}/ok.ics`, { lookup })));
    ok('desktop: a name that leads to the local network (IPv4, IPv6 or IPv4 written as IPv6) is refused, and nothing is fetched', viaName.every(r => r.error === 'host') && seen.length === n1, JSON.stringify(viaName));
    const fakeTo = async (url, init) => (url.endsWith('/to-printer') ? (seen.push({ url, init }), resp(302, '', { location: 'https://printer.example.org/ok.ics' })) : fake(url, init));
    ok('desktop: …and so is a redirect to one', (await fetchCalendar(fakeTo, 'https://cal.example.org/to-printer', { lookup })).error === 'redirect-host');
    ok('desktop: a name that leads elsewhere is fetched as before', (await fetchCalendar(fake, 'https://cal.example.org/hop', { lookup })).ok === true);
    ok('desktop: a name that cannot be found: unreachable', (await fetchCalendar(fake, 'https://nowhere.example.org/ok.ics', { lookup })).error === 'unreachable');
    let handler = null; wireCalendars({ ipcMain: { handle: (ch, fn) => { if (ch === 'ical:fetch') handler = fn; } }, fromApp: e => e.ours, fetch: fake, lookup });
    ok('desktop: the bridge answers only the app’s own page, with a string', handler && (await handler({ ours: false }, 'https://cal.example.org/ok.ics')).error === 'refused' && (await handler({ ours: true }, { url: 1 })).error === 'refused' && (await handler({ ours: true }, 'https://cal.example.org/ok.ics')).ok === true && (await handler({ ours: true }, 'https://printer.example.org/ok.ics')).error === 'host');
    ok('desktop: the bridge looks names up with the computer’s own resolver unless told otherwise', /lookup = (?:dnsLookup|\(host\) =>)/.test(require('fs').readFileSync(path.join(ROOT, 'desktop/ical-fetch.js'), 'utf8')));
    const fs = require('fs'), pre = fs.readFileSync(path.join(ROOT, 'desktop/preload.js'), 'utf8'), main = fs.readFileSync(path.join(ROOT, 'desktop/main.js'), 'utf8'), pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    ok('desktop: preload exposes fetchCalendar on ical:fetch, main.js wires it with Electron’s net.fetch, and the installer carries the file', /fetchCalendar: url => ipcRenderer\.invoke\('ical:fetch', String\(url \|\| ''\)\)/.test(pre) && /wireCalendars\(\{ ipcMain, fromApp, fetch: \(url, init\) => web\.fetch\(url, init\) \}\)/.test(main) && pkg.build.files.includes('desktop/ical-fetch.js'));
  }

  /* ---------------------------- 13. the iPhone app: its own HTTP, and the phone's calendars ---------------------------- */
  {
    const ictx = await browser.newContext({ viewport: { width: 420, height: 900 }, timezoneId: 'Europe/London', locale: 'en-GB', serviceWorkers: 'block' });
    await ictx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ictx.route(u => new globalThis.URL(u).pathname.startsWith('/licence/'), r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not-ready"}' }));
    const viaServer = []; await ictx.route(u => new globalThis.URL(u).pathname === '/ical', r => { viaServer.push(1); r.fulfill({ status: 500, body: '' }); });
    // Vdex's own calendar on this phone, renamed in the Calendar app ("Shoots"): known by its id, not only by its name.
    await ictx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-cal-phone', JSON.stringify({ calendarId: 'pc3', events: {} })); });
    await ictx.addInitScript(acceptTerms());
    const tue = new Date(TUE + 'T00:00:00'), at = (h, m = 0) => new Date(tue.getFullYear(), tue.getMonth(), tue.getDate(), h, m).getTime();
    await ictx.addInitScript(([ics, ev]) => {
      const cap = window.__cap = { calls: [] };
      const P = (name, methods) => { const o = { addListener: async () => ({ remove() {} }) }; for (const [m, fn] of Object.entries(methods)) o[m] = async (a = {}) => { cap.calls.push({ plugin: name, method: m, args: a }); return fn(a); }; return o; };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {
        CapacitorHttp: P('CapacitorHttp', { request: a => ({ status: 200, data: ics, headers: {}, url: a.url }) }),
        CapacitorCalendar: P('CapacitorCalendar', { checkAllPermissions: () => ({ result: { readCalendar: 'granted', writeCalendar: 'granted' } }), requestFullCalendarAccess: () => ({ result: 'granted' }),
          listCalendars: () => ({ result: [{ id: 'pc1', title: 'Family', source: { title: 'iCloud' } }, { id: 'pc2', title: 'Vdex bookings' }, { id: 'pc3', title: 'Shoots' }] }), listEventsInRange: () => ({ result: ev }) }),
        LocalNotifications: P('LocalNotifications', { checkPermissions: () => ({ display: 'granted' }), requestPermissions: () => ({ display: 'granted' }), registerActionTypes: () => {}, schedule: () => ({}), cancel: () => {}, getPending: () => ({ notifications: [] }) }),
        App: P('App', {}), Haptics: P('Haptics', { impact: () => {} }),
      } };
    }, [WORK(), [{ id: 'pe1', calendarId: 'pc1', title: 'School run', startDate: at(15), endDate: at(15, 30), isAllDay: false, location: 'School' }, { id: 'pe2', calendarId: 'pc2', title: 'Brand film', startDate: at(10, 30), endDate: at(12), url: 'https://vdex.crowmade.app/?event=xb1' }, { id: 'pe3', calendarId: 'pc1', title: 'Synced from Vdex', startDate: at(9), endDate: at(10), url: 'https://vdex.crowmade.app/?event=zz' }]]);
    const ip = await ictx.newPage();
    const ierr = []; ip.on('pageerror', e => ierr.push(e.message));
    await ip.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await ip.waitForSelector('#rolodex .drum-btn');
    const r = await ip.evaluate(async url => { const m = await import('./js/outside-cal.js'); const c = await m.addLink(url); return { n: c.n, http: window.__cap.calls.filter(x => x.plugin === 'CapacitorHttp').map(x => x.args.url) }; }, WORK_URL.replace('https://', 'webcal://'));
    ok('iPhone: a calendar is fetched by the phone itself (CapacitorHttp), as https, not through Vdex’s server', r.n === 3 && JSON.stringify(r.http) === JSON.stringify([WORK_URL]) && viaServer.length === 0, JSON.stringify(r));
    await ip.evaluate(() => window.logiGo('bookings')); await sleep(300);
    await moreTool(ip, 'Outside calendars'); await ip.locator('.sheet .xc-phone').waitFor();
    await ip.locator('.xc-phone button', { hasText: 'Choose calendars' }).click(); await sleep(200);
    const offered = await ip.locator('.xc-phone label').allInnerTexts();
    ok('iPhone: “Calendars on this phone” offers the phone’s calendars, but not Vdex’s own (by its name, or by its id when renamed)', offered.length === 1 && /Family · iCloud/.test(offered[0]), JSON.stringify(offered));
    await ip.locator('.xc-phone label', { hasText: 'Family' }).locator('input').check(); await sleep(300);
    const fam = await ip.evaluate(t => import('./js/outside-cal.js').then(m => ({ list: m.calendars().map(c => [c.kind, c.name, c.n]), on: (m.outsideIndex(t, t).get(t) || []).map(x => x.ev.title) })), TUE);
    ok('iPhone: ticking one shows its events (nothing to paste), leaving out the events Vdex put there', JSON.stringify(fam.list[1]) === JSON.stringify(['phone', 'Family', 1]) && fam.on.includes('School run') && !fam.on.includes('Synced from Vdex') && !fam.on.includes('Brand film'), JSON.stringify(fam));
    await ip.locator('.xc-phone label', { hasText: 'Family' }).locator('input').uncheck(); await sleep(150);
    ok('iPhone: unticking it takes it away', await ip.evaluate(() => import('./js/outside-cal.js').then(m => m.calendars().length === 1)));
    ok('iPhone: no errors', ierr.length === 0, ierr.slice(0, 3).join(' | '));
    await ictx.close();
  }
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
