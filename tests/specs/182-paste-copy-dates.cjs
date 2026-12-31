// Paste a date and Copy dates & times (Vdex 1.7.8; js/paste-date.js, js/when-parse.js). What the owner asked for on
// 7 December 2026: "a way to copy and paste times and dates, so someone can send a rough date to be put on the calendar".
//  1. Bookings → ⋯ More → 📋 Paste a date: the sheet takes the clipboard when the browser lets it (granted here), says
//     how it reads the text as it changes (a live region), warns of a clash, asks "Is this 3 April or 4 March?" with a
//     swap, and Make a booking opens the new-booking form with the date, end date, times, the title (when a first line
//     plainly is one) and the rest of the message in the notes. Nothing is saved before the form is.
//  2. The booking form's 📋 Paste date & time fills the date and time boxes only.
//  3. Text shared into Vdex with a date in it offers 📅 New booking from this date (js/share-in.js); text without one does not.
//  4. A booking's ⋯ More → 📋 Copy dates & times copies the title and the days and times as text (one day, several
//     days with an edit day, all day, overnight); with no clipboard, a sheet with the text selected.
//  6. A whole schedule pasted (what the owner pasted, below): a checklist of bookings under its headings, the shoots
//     ticked and meetings and events not, Dec 7 and 8 of one project as one booking (or kept apart), Select all shoots /
//     all / none, Already in Vdex, Add N bookings making exactly the ticked ones (dates, stage, type, notes), Undo.
//  5. A device that writes the month first (en-US) reads 3/4 as 4 March; 360 px without sideways scrolling, light and
//     dark, a desktop width; no script errors. Screenshots when SHOTS is set.
// Time is fixed at Monday 7 December 2026, 10:00, so the dates do not depend on the day the tests run.
const { chromium } = require('playwright');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const NOW = new Date(2026, 11, 7, 10, 0);
// What the owner pasted on 7 December 2026 as a real paste: a month's schedule, verbatim.
const SCHEDULE = `Video Shoots & Production Projects:
Dec 2: [SHOOT] 2261024_WE Mktg_Helping Customers Decide Video
Dec 7: [HOLD for SETUP] 261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt
Dec 8: [SHOOT] 261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt
Dec 9: [CREW CALL] and [SHOOT] 261112_CORP_Future of Work Podcast_San Francisco
Dec 11: [CREW CALL] and [SHOOT] 261004_CORP_Sustainability Video
Dec 14: [CREW CALL] and [SHOOT] 260912_WE Mktg_What Training to Sell - Intro
Dec 16: [CREW CALL] and [SHOOT] 260220R01_WE Mktg_Recertification Explainer
Team & Work Meetings:
Dec 1: Sustainability Location Scout: CX Center
Dec 3: Workday & Magnific
Dec 7 & Dec 14: WEMG Weekly Status Meeting & WEMG Weekly Team Meeting (Dec 7)
Dec 8: C1.ai Launch GCO Webinar
Dec 9: Prod/Post Bi-weekly Meeting & Touring TX Podcast Studio
Dec 16: FY27 Q4 Workday Town Hall
Holiday & Team Events:
Dec 7–12: Giving & Doing Week
Dec 8: WE White Elephant & Cookie Exchange
Dec 9: December Show and Tell
Dec 10: CX Holiday Breakfast & CX Giving & Doing Day in Pleasanton
Dec 14: LX Holiday Cheer
Dec 17: WEMG Winter Wonderland Holiday Party-UPDATED
`;
const MSG = 'Hi! Are you free Saturday 12th Dec for a wedding, 2pm till 10pm at the Grange? Thanks';

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ width = 360, height = 800, scheme = 'dark', locale = 'en-GB', clip = true } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', colorScheme: scheme, locale });
    if (clip) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    await page.clock.setFixedTime(NOW);
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|open-meteo/.test(m.text())) errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => {
      s.loadSample();
      s.update(D => { D.bookings.push({ id: 'wed1', title: 'Existing wedding', client: '', type: 'wedding', date: '2026-12-12', status: 'Booked', start: '12:00', end: '23:00', crew: [], gear: [], stakeholders: [], notes: '' }); });
    }));
    await page.evaluate(() => window.logiGo('bookings')); await page.waitForSelector('.bk-home .more-btn'); await sleep(300);
    return { ctx, page };
  };
  const shot = async (page, name) => { if (SHOTS) { await sleep(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const reads = page => page.locator('.sheet .pd-reads').innerText();
  const type = async (page, text) => { await page.locator('.sheet .pd-text').fill(text); await sleep(80); };
  const sheetTitle = page => page.evaluate(() => [...document.querySelectorAll('.sheet')].pop()?.getAttribute('aria-label') || '');
  const toastSaid = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
  const boxes = page => page.evaluate(() => Object.fromEntries(['title', 'date', 'endDate', 'start', 'end', 'notes'].map(k => [k, document.querySelector(`.sheet form [data-key="${k}"]`)?.value ?? null])));
  const wide = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.sheet')].every(s => s.scrollWidth <= s.clientWidth + 1));

  const { ctx, page } = await open();

  // ---- 1. Bookings → More → Paste a date ----
  await page.locator('.bk-home .more-btn').click(); await page.waitForSelector('.more-menu');
  const items = await page.locator('.more-menu .more-item').evaluateAll(l => l.map(b => ({ name: b.querySelector('.more-name').textContent, sub: b.querySelector('.more-sub')?.textContent, ico: b.querySelector('.more-ico .vi-key')?.dataset.i })));
  await page.keyboard.press('Escape');
  const paste = items.find(i => i.name === 'Paste a date');
  ok('1. Bookings → More has 📋 Paste a date, second, with its line', items[1] && items[1].name === 'Paste a date' && paste.sub === 'Turn a date someone sent into a booking' && paste.ico === 'clipboard', JSON.stringify(items.map(i => i.name)));
  await page.evaluate(t => navigator.clipboard.writeText(t), MSG);
  await moreTool(page, 'Paste a date'); await page.waitForSelector('.sheet .pd-text');
  await page.waitForFunction(() => document.querySelector('.sheet .pd-text').value.length > 0, null, { timeout: 4000 }).catch(() => {});
  const first = { title: await sheetTitle(page), text: await page.locator('.sheet .pd-text').inputValue(), reads: await reads(page), clash: await page.locator('.sheet .pd-clash').innerText().catch(() => ''), go: await page.locator('.sheet .pd-go').innerText() };
  ok('1. the sheet opens with the clipboard in its box (the browser allowed it)', first.title === 'Paste a date' && first.text === MSG, JSON.stringify(first.text));
  ok('1. …and reads the message as Sat 12 Dec 2026 · 14:00–22:00', /Vdex reads this as: Sat 12 Dec 2026 · 14:00–22:00/.test(first.reads), first.reads);
  ok('1. …warns of the booking already on that day', /Already booked then: Existing wedding \(Sat 12 Dec 2026\)/.test(first.clash), first.clash);
  const a11y = await page.evaluate(() => { const t = document.querySelector('.sheet .pd-text'), l = document.querySelector(`label[for="${t.id}"]`), r = document.querySelector('.sheet .pd-reads'); return { label: l && l.textContent, role: r.getAttribute('role'), live: r.getAttribute('aria-live') }; });
  ok('1. the box has a label and the reading line is a polite live region', a11y.label === 'The message or the date' && a11y.role === 'status' && a11y.live === 'polite', JSON.stringify(a11y));
  ok('1. fits 360 px', await wide(page));
  await shot(page, 'paste-date-360-dark');
  // as the text changes
  await type(page, 'asdf');
  ok('1. text with no date: “No date found yet”, and Make a booking cannot be pressed', /No date found yet/.test(await reads(page)) && await page.locator('.sheet .pd-go').isDisabled());
  await type(page, '15–17 Dec');
  ok('1. a range: “a 3-day shoot, Tue 15 – Thu 17 Dec 2026”', /a 3-day shoot, Tue 15 – Thu 17 Dec 2026/.test(await reads(page)) && !(await page.locator('.sheet .pd-go').isDisabled()), await reads(page));
  await type(page, 'Tue 16 Dec');
  ok('1. a weekday that does not go with the date is said, and the date is kept', /Wed 16 Dec 2026/.test(await reads(page)) && /is a Wednesday, not a Tuesday/.test(await page.locator('.sheet .pd-flag').innerText()));
  await type(page, '3/4 9am-5pm');
  const amb = await page.locator('.sheet .pd-ambiguous').innerText().catch(() => '');
  ok('1. 3/4 on a day-first device: 3 April, and the question “Is this 3 April or 4 March?”', /Sat 3 Apr 2027 · 09:00–17:00/.test(await reads(page)) && /Is this 3 April or 4 March\?/.test(amb), amb);
  await page.locator('.sheet .pd-swap').click(); await sleep(80);
  ok('1. Swap day and month reads it as 4 March, and asks the other way round', /Thu 4 Mar 2027 · 09:00–17:00/.test(await reads(page)) && /Is this 4 March or 3 April\?/.test(await page.locator('.sheet .pd-ambiguous').innerText()), await reads(page));
  ok('1. …and the focus stays on Swap day and month (it is drawn again, not lost)', await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('pd-swap')));
  await type(page, 'Friday morning');
  ok('1. rough times are said to be rough', /Fri 11 Dec 2026 · 09:00–12:00 \(rough\)/.test(await reads(page)) && /guess from “morning”/.test(await page.locator('.sheet .pd-notes').innerText()), await reads(page));
  // Make a booking
  const before = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.length));
  await type(page, 'Harbour promo\nSat 12th Dec, 2pm till 10pm\nAt the Grange, bring the drone');
  await page.locator('.sheet .pd-go').click(); await page.waitForSelector('.sheet form [data-key="date"]');
  const form1 = { sheet: await sheetTitle(page), ...(await boxes(page)) };
  ok('1. Make a booking opens the new booking form filled in: the date, the times, the title, the rest in the notes', form1.sheet === 'New booking' && form1.date === '2026-12-12' && form1.endDate === '' && form1.start === '14:00' && form1.end === '22:00' && form1.title === 'Harbour promo' && form1.notes === 'At the Grange, bring the drone', JSON.stringify(form1));
  ok('1. nothing is saved before the form is', (await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.length))) === before);
  await page.locator('.sheet form button[type=submit]').click(); await page.waitForSelector('.bk-detail');
  const saved = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.find(b => b.title === 'Harbour promo')));
  ok('1. saved, the booking is on the calendar on that day, at those times', !!saved && saved.date === '2026-12-12' && saved.start === '14:00' && saved.end === '22:00' && !saved.endDate && saved.notes === 'At the Grange, bring the drone', JSON.stringify(saved));
  // a range into the form
  await page.evaluate(() => window.logiGo('bookings')); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await page.waitForSelector('.bk-home .more-btn');
  await moreTool(page, 'Paste a date'); await page.waitForSelector('.sheet .pd-text');
  await type(page, 'Can you do Dec 15 - Jan 2, 8 to 6?');
  ok('1. a range over the new year', /a 19-day shoot, Tue 15 Dec 2026 – Sat 2 Jan 2027 · 08:00–18:00/.test(await reads(page)), await reads(page));
  await page.locator('.sheet .pd-go').click(); await page.waitForSelector('.sheet form [data-key="date"]');
  const form2 = await boxes(page);
  ok('1. …into the form as the start and end dates', form2.date === '2026-12-15' && form2.endDate === '2027-01-02' && form2.start === '08:00' && form2.end === '18:00' && form2.notes === 'Can you do?' && form2.title === '', JSON.stringify(form2));

  // ---- 2. the form's Paste date & time ----
  const tool = page.locator('.sheet form .pd-fill');
  ok('2. the booking form has 📋 Paste date & time under the start date', (await tool.count()) === 1 && /Paste date & time/.test(await tool.innerText()) && await tool.evaluate(b => !!b.closest('.field').querySelector('[data-key="date"]')));
  await page.locator('.sheet form [data-key="title"]').fill('Keep this title');
  await tool.click(); await page.waitForSelector('.sheet[aria-label="Paste date & time"] .pd-text');
  await type(page, 'Sat 19 Dec, call 7am wrap 6pm');
  ok('2. its sheet says Fill in the form', (await page.locator('.sheet .pd-go').innerText()) === 'Fill in the form' && /Sat 19 Dec 2026 · 07:00–18:00/.test(await reads(page)), await reads(page));
  await page.locator('.sheet .pd-go').click(); await sleep(200);
  const form3 = await boxes(page);
  ok('2. it fills the date and times only: the end date is cleared for one day, the title and notes stay', form3.date === '2026-12-19' && form3.endDate === '' && form3.start === '07:00' && form3.end === '18:00' && form3.title === 'Keep this title' && form3.notes === 'Can you do?' && (await sheetTitle(page)) === 'New booking', JSON.stringify(form3));
  ok('2. …and says so', /Date and times filled in/.test(await toastSaid(page)));
  // a date with no times in it leaves the times already in the form as they are (only what was read is filled)
  await tool.click(); await page.waitForSelector('.sheet[aria-label="Paste date & time"] .pd-text');
  await type(page, 'How about the 22nd of December instead?');
  await page.locator('.sheet .pd-go').click(); await sleep(200);
  const form3b = await boxes(page);
  ok('2. a date with no times keeps the start and finish already in the form', form3b.date === '2026-12-22' && form3b.start === '07:00' && form3b.end === '18:00' && form3b.title === 'Keep this title', JSON.stringify(form3b));
  ok('2. …and says only the date was filled', /Date filled in/.test(await toastSaid(page)), await toastSaid(page));
  await page.keyboard.press('Escape'); await sleep(200);
  ok('2. the form is cancelled: nothing saved', !(await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.some(b => b.title === 'Keep this title')))));
  // on a booking being edited, its own day is no clash
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('wed1'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .page-head .actions button', { hasText: 'Edit' }).click(); await page.waitForSelector('.sheet form .pd-fill');
  await page.locator('.sheet form .pd-fill').click(); await page.waitForSelector('.sheet .pd-text');
  await type(page, '12 Dec 2026');
  const own = await page.locator('.sheet .pd-clash').innerText().catch(() => '');
  ok('2. editing a booking, its own day is no clash (the other booking that day still is)', !/Existing wedding/.test(own) && /Harbour promo/.test(own), own);
  await page.keyboard.press('Escape'); await sleep(150); await page.keyboard.press('Escape'); await sleep(200);

  // ---- 3. text shared into Vdex ----
  await page.evaluate(() => window.logiGo('crew')); await sleep(400);
  await page.evaluate(t => import('./js/share-in.js').then(m => m.arrived(new File([t], 'Shared text.txt', { type: 'text/plain' }))), 'Wedding enquiry\nAre you free on 20th Dec, 11am to 7pm?');
  await page.waitForSelector('.sheet[aria-label="A file for Vdex"] .share-date');
  const shareBtn = page.locator('.sheet .share-date');
  ok('3. shared text with a date offers 📅 New booking from this date, first and primary', (await shareBtn.innerText()) === 'New booking from this date' && await shareBtn.evaluate(b => b.classList.contains('primary') && !b.parentElement.querySelector('.btn.primary:not(.share-date)')) && /Script for TC Notes/.test(await page.locator('.sheet').innerText()));
  await shareBtn.click(); await page.waitForSelector('.sheet[aria-label="Paste a date"] .pd-text');
  ok('3. …which opens Paste a date with the text in it', (await page.locator('.sheet .pd-text').inputValue()).startsWith('Wedding enquiry') && /Sun 20 Dec 2026 · 11:00–19:00/.test(await reads(page)), await reads(page));
  await page.locator('.sheet .pd-go').click(); await page.waitForSelector('.sheet form [data-key="date"]');
  const form4 = await boxes(page);
  ok('3. …and Make a booking the form, from another page', form4.date === '2026-12-20' && form4.start === '11:00' && form4.end === '19:00' && (await page.locator('.sheet form [data-key="title"]').inputValue()) === 'Wedding enquiry' && form4.notes === 'Are you free?', JSON.stringify(form4));
  await page.locator('.sheet form button[type=submit]').click(); await page.waitForSelector('.bk-detail', { timeout: 6000 }).catch(() => {});
  ok('3. saved, the booking opens on the Bookings page', await page.evaluate(() => window.logiPage() === 'bookings' && /Wedding enquiry/.test(document.querySelector('.bk-detail h2')?.textContent || '')));
  await page.evaluate(() => import('./js/share-in.js').then(m => m.arrived(new File(['INT. KITCHEN - DAY\nWide: the kettle\nClose: steam'], 'Shared text.txt', { type: 'text/plain' }))));
  await page.waitForSelector('.sheet[aria-label="A file for Vdex"]');
  ok('3. shared text with no date: no booking button, the script stays the first choice', (await page.locator('.sheet .share-date').count()) === 0 && (await page.locator('.sheet .btn.primary').innerText()) === 'Script for TC Notes');
  await page.keyboard.press('Escape'); await sleep(200);

  // ---- 4. Copy dates & times ----
  await page.evaluate(() => import('./js/store.js').then(s => s.update(D => {
    D.bookings.push({ id: 'one', title: 'Harbour Brewing promo', type: 'brand', date: '2026-12-09', start: '07:30', end: '17:00', status: 'Booked', crew: [], gear: [], stakeholders: [] });
    D.bookings.push({ id: 'multi', title: 'Documentary block', type: 'brand', date: '2026-12-14', endDate: '2026-12-16', start: '08:00', end: '18:00', editDays: [{ date: '2026-12-21' }, { date: '2026-12-18', start: '10:00', end: '14:00' }], status: 'Booked', crew: [], gear: [], stakeholders: [] });
    D.bookings.push({ id: 'all', title: 'Recce', type: 'brand', date: '2026-11-30', endDate: '2026-12-02', status: 'Booked', crew: [], gear: [], stakeholders: [] });
    D.bookings.push({ id: 'night', title: 'Night shoot', type: 'brand', date: '2026-12-31', endDate: '2027-01-01', start: '22:00', end: '04:00', status: 'Booked', crew: [], gear: [], stakeholders: [] });
  })));
  const copied = async id => {
    await page.evaluate(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), id); await page.waitForSelector('.bk-detail'); await sleep(150);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await moreTool(page, 'Copy dates & times', '.bk-detail'); await sleep(250);
    return page.evaluate(() => navigator.clipboard.readText());
  };
  await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.openBooking('one'))); await page.waitForSelector('.bk-detail');
  await page.locator('.bk-detail .more-btn').click(); await page.waitForSelector('.more-menu');
  const bkItems = await page.locator('.more-menu .more-item').evaluateAll(l => l.map(b => ({ name: b.querySelector('.more-name').textContent, sub: b.querySelector('.more-sub')?.textContent })));
  await page.keyboard.press('Escape');
  const ci = bkItems.findIndex(i => i.name === 'Copy dates & times');
  ok('4. a booking’s More has 📋 Copy dates & times after Share calendar event, with its line', ci > 0 && bkItems[ci - 1].name === 'Share calendar event' && bkItems[ci].sub === 'The days and times as text, to send to someone', JSON.stringify(bkItems.map(i => i.name)));
  const c1 = await copied('one');
  ok('4. one day: the title, then “Wed 9 Dec 2026, 07:30–17:00”', c1 === 'Harbour Brewing promo\nWed 9 Dec 2026, 07:30–17:00', JSON.stringify(c1));
  ok('4. …and “Copied”', /Copied/.test(await toastSaid(page)));
  const c2 = await copied('multi');
  ok('4. several days, with the edit days under them, in date order', c2 === 'Documentary block\nMon 14 – Wed 16 Dec 2026, 08:00–18:00\nEdit day: Fri 18 Dec 2026, 10:00–14:00\nEdit day: Mon 21 Dec 2026', JSON.stringify(c2));
  const c3 = await copied('all');
  ok('4. no times: all day, across two months', c3 === 'Recce\nMon 30 Nov – Wed 2 Dec 2026, all day', JSON.stringify(c3));
  const c4 = await copied('night');
  ok('4. overnight across the new year', c4 === 'Night shoot\nThu 31 Dec 2026 – Fri 1 Jan 2027, 22:00–04:00 (finishing the next day)', JSON.stringify(c4));
  // what is copied reads back the same way (round trip through Paste a date)
  const back = await page.evaluate(t => import('./js/when-parse.js').then(m => m.parseWhen(t, { dayFirst: true })), c2);
  ok('4. copied text pasted back gives the same days and times', back.date === '2026-12-14' && back.endDate === '2026-12-16' && back.start === '08:00' && back.end === '18:00', JSON.stringify(back));
  // no clipboard: the text in a sheet, selected
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
  await moreTool(page, 'Copy dates & times', '.bk-detail'); await page.waitForSelector('.sheet .pd-copy'); await sleep(200);
  const fb = await page.evaluate(() => { const a = document.querySelector('.sheet .pd-copy'); return { title: document.querySelector('.sheet').getAttribute('aria-label'), value: a.value, all: a.selectionStart === 0 && a.selectionEnd === a.value.length, focused: document.activeElement === a, ro: a.readOnly }; });
  ok('4. with no clipboard, a sheet with the text, selected', fb.title === 'Dates & times' && fb.value === c4 && fb.all && fb.focused && fb.ro, JSON.stringify(fb));
  await page.keyboard.press('Escape'); await sleep(150);
  ok('no script errors (day first, phone, dark)', errors.length === 0, errors.join(' | '));

  // ---- 6. a whole schedule ----
  await page.evaluate(() => window.logiGo('bookings')); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await page.waitForSelector('.bk-home .more-btn');
  const count0 = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.length));
  await moreTool(page, 'Paste a date'); await page.waitForSelector('.sheet .pd-text');
  await type(page, SCHEDULE); await page.waitForSelector('.sheet .pd-row');
  const rowsNow = () => page.evaluate(() => [...document.querySelectorAll('.sheet .pd-row')].map(r => ({ text: r.querySelector('.pd-what').textContent, on: r.querySelector('.pd-cb').checked, kind: r.dataset.kind, chips: [...r.querySelectorAll('.pd-chip')].map(c => c.textContent), split: !!r.querySelector('.pd-split'), have: r.classList.contains('pd-have') })));
  const goText = () => page.locator('.sheet .pd-go').innerText();
  let rows6 = await rowsNow();
  ok('6. the schedule is a checklist: 19 rows (Dec 7 and 8 of one project are one), the reading line counts them', rows6.length === 19 && /reads this as a schedule: 19 bookings, 6 ticked/.test(await reads(page)), `${rows6.length} ${await reads(page)}`);
  ok('6. the 6 shoots are ticked; the meetings and events are not', rows6.filter(r => r.on).length === 6 && rows6.filter(r => r.on).every(r => r.kind === 'shoot') && rows6.filter(r => r.kind !== 'shoot').every(r => !r.on) && rows6.filter(r => r.kind === 'shoot').length === 6, JSON.stringify(rows6.filter(r => r.on).map(r => r.text)));
  ok('6. the main button: Add 6 bookings', (await goText()) === 'Add 6 bookings');
  const groups6 = await page.evaluate(() => [...document.querySelectorAll('.sheet .pd-group[role=group]')].map(g => ({ label: document.getElementById(g.getAttribute('aria-labelledby'))?.textContent, rows: g.querySelectorAll('.pd-row').length, boxes: [...g.querySelectorAll('.pd-cb')].every(c => !!c.closest('label') && c.closest('label').textContent.trim().length > 5) })));
  ok('6. rows under their headings, each a labelled group of labelled checkboxes', JSON.stringify(groups6.map(g => [g.label, g.rows])) === '[["Video Shoots & Production Projects",6],["Team & Work Meetings",7],["Holiday & Team Events",6]]' && groups6.every(g => g.boxes), JSON.stringify(groups6));
  const joint = rows6.find(r => /261022_CORP/.test(r.text));
  ok('6. Dec 7 and 8 of 261022 are one row, Mon 7 – Tue 8 Dec, with both tags and Keep as separate days', joint && joint.text === 'Mon 7 – Tue 8 Dec · 261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt' && JSON.stringify(joint.chips) === '["HOLD for SETUP","SHOOT"]' && joint.split && joint.on, JSON.stringify(joint));
  ok('6. a row reads “Wed 9 Dec · title” with its tags as chips; a range and a colon in a title stay as they are', rows6.some(r => r.text === 'Wed 9 Dec · 261112_CORP_Future of Work Podcast_San Francisco' && JSON.stringify(r.chips) === '["CREW CALL","SHOOT"]') && rows6.some(r => r.text === 'Mon 7 – Sat 12 Dec · Giving & Doing Week' && !r.on) && rows6.some(r => r.text === 'Tue 1 Dec · Sustainability Location Scout: CX Center' && r.kind === 'meeting') && rows6.filter(r => /WEMG Weekly Status/.test(r.text)).length === 2);
  await page.locator('.sheet .pd-all').click(); await sleep(60);
  const allT = await goText();
  await page.locator('.sheet .pd-none').click(); await sleep(60);
  const noneT = await goText(), noneDis = await page.locator('.sheet .pd-go').isDisabled();
  await page.locator('.sheet .pd-shoots').click(); await sleep(60);
  ok('6. Select all → Add 19, Select none → Add 0 (and it cannot be pressed), Select all shoots → Add 6', allT === 'Add 19 bookings' && noneT === 'Add 0 bookings' && noneDis && (await goText()) === 'Add 6 bookings' && /6 ticked/.test(await reads(page)), `${allT} / ${noneT} / ${await goText()}`);
  await page.locator('.sheet .pd-split input').first().check(); await sleep(80);
  rows6 = await rowsNow();
  ok('6. Keep as separate days: two rows, Mon 7 Dec and Tue 8 Dec, both still ticked (Add 7)', rows6.length === 20 && rows6.filter(r => /261022_CORP/.test(r.text)).map(r => r.text.split(' · ')[0] + (r.on ? '+' : '-')).join(',') === 'Mon 7 Dec+,Tue 8 Dec+' && (await goText()) === 'Add 7 bookings', JSON.stringify(rows6.filter(r => /261022/.test(r.text))));
  await page.locator('.sheet .pd-split input').first().uncheck(); await sleep(80);
  ok('6. …and back to one row', (await rowsNow()).length === 19 && (await goText()) === 'Add 6 bookings');
  // tick one meeting as well
  await page.locator('.sheet .pd-row', { hasText: 'FY27 Q4 Workday Town Hall' }).locator('.pd-cb').check(); await sleep(60);
  ok('6. a meeting ticked by hand counts (Add 7 bookings)', (await goText()) === 'Add 7 bookings');
  ok('6. fits 360 px (rows wrap)', await wide(page));
  await shot(page, 'paste-schedule-360-dark');
  await page.locator('.sheet .pd-go').click(); await sleep(400);
  const made = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.filter(b => /^(2261024|261022|261112|261004|260912|260220R01)_|FY27 Q4/.test(b.title)).map(b => ({ title: b.title, date: b.date, endDate: b.endDate || '', status: b.status, type: b.type, start: b.start, end: b.end, notes: b.notes }))));
  const count1 = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.length));
  ok('6. Add 7 bookings makes exactly the 7 ticked ones', count1 === count0 + 7 && made.length === 7 && (await page.locator('.sheet .pd-text').count()) === 0, `${count1 - count0} ${JSON.stringify(made.map(m => m.title))}`);
  const fw = made.find(m => m.title.startsWith('261022_'));
  ok('6. Dec 7–8 is one booking: both days, Confirmed (the shoot), corporate (CORP), the day tags in its notes', fw && fw.date === '2026-12-07' && fw.endDate === '2026-12-08' && fw.status === 'Confirmed' && fw.type === 'corporate' && fw.notes === 'Mon 7 Dec: Hold for setup; Tue 8 Dec: Shoot' && !fw.start && !fw.end, JSON.stringify(fw));
  const mk = made.find(m => m.title.startsWith('2261024_')), th = made.find(m => /FY27/.test(m.title));
  ok('6. a Mktg shoot is brand, its tags in its notes; the meeting is Other at a new booking’s first stage; all day (no times in the schedule)', mk && mk.date === '2026-12-02' && mk.type === 'brand' && mk.status === 'Confirmed' && mk.notes === 'Wed 2 Dec: Shoot' && th && th.date === '2026-12-16' && th.type === 'other' && th.status === 'Enquiry' && !th.notes && made.every(m => !m.start && !m.end), JSON.stringify([mk, th]));
  const bar6 = await page.evaluate(() => ({ bar: document.querySelector('.undo-bar')?.textContent || '', toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), page: window.logiPage(), cal: !!document.querySelector('.bk-home') }));
  ok('6. “7 bookings added”, with Undo, and the calendar is on screen', /7 bookings added/.test(bar6.toast) && /7 bookings added/.test(bar6.bar) && /Undo/.test(bar6.bar) && bar6.page === 'bookings' && bar6.cal, JSON.stringify(bar6));
  await page.locator('.undo-bar .pd-undo').click(); await sleep(300);
  const after = await page.evaluate(() => import('./js/store.js').then(s => ({ n: s.db.bookings.length, wed: !!s.db.bookings.find(b => b.id === 'wed1'), left: s.db.bookings.filter(b => /^(2261024|261022|261112|261004|260912|260220R01)_|FY27 Q4/.test(b.title)).length })));
  ok('6. Undo removes exactly those (the rest stay)', after.n === count0 && after.left === 0 && after.wed && /Undone: 7 bookings removed/.test(await toastSaid(page)), JSON.stringify(after));
  // a booking Vdex already has: marked, and not ticked
  await page.evaluate(() => import('./js/store.js').then(s => s.update(D => { D.bookings.push({ id: 'sus', title: '261004 Sustainability film', type: 'corporate', date: '2026-12-11', status: 'Confirmed', crew: [], gear: [], stakeholders: [] }); })));
  await moreTool(page, 'Paste a date'); await page.waitForSelector('.sheet .pd-text');
  await type(page, SCHEDULE); await page.waitForSelector('.sheet .pd-row');
  rows6 = await rowsNow();
  const have = rows6.filter(r => r.have);
  ok('6. a shoot already in Vdex (same project code that day) is marked Already in Vdex and not ticked: Add 5 bookings', have.length === 1 && /261004_CORP_Sustainability Video/.test(have[0].text) && !have[0].on && have[0].chips.includes('Already in Vdex') && (await goText()) === 'Add 5 bookings', JSON.stringify(have));
  await page.locator('.sheet .pd-shoots').click(); await sleep(60);
  ok('6. …and Select all shoots leaves it out', (await goText()) === 'Add 5 bookings');
  await page.keyboard.press('Escape'); await sleep(200);
  // shared into Vdex: the same checklist
  await page.evaluate(t => import('./js/share-in.js').then(m => m.arrived(new File([t], 'Shared text.txt', { type: 'text/plain' }))), SCHEDULE);
  await page.waitForSelector('.sheet .share-date'); await page.locator('.sheet .share-date').click();
  await page.waitForSelector('.sheet .pd-row');
  ok('6. a schedule shared into Vdex opens the same checklist', (await page.locator('.sheet .pd-row').count()) === 19 && (await goText()) === 'Add 5 bookings');
  await page.keyboard.press('Escape'); await sleep(200);
  ok('no script errors (the schedule)', errors.length === 0, errors.join(' | '));

  await ctx.close();

  // ---- 5. a month-first device, no clipboard permission, a desktop width, light ----
  const U = await open({ width: 1200, height: 860, scheme: 'light', locale: 'en-US', clip: false });
  await moreTool(U.page, 'Paste a date'); await U.page.waitForSelector('.sheet .pd-text'); await sleep(300);
  ok('5. without the browser’s permission the box starts empty, with nothing said wrong', (await U.page.locator('.sheet .pd-text').inputValue()) === '' && /No date found yet/.test(await reads(U.page)));
  await type(U.page, '3/4 at 2');
  ok('5. a month-first device (en-US) reads 3/4 as 4 March, and asks', /Thu 4 Mar 2027 · from 14:00/.test(await reads(U.page)) && /Is this 4 March or 3 April\?/.test(await U.page.locator('.sheet .pd-ambiguous').innerText()), await reads(U.page));
  await type(U.page, '12/15 9-5');
  ok('5. …and 12/15 as 15 December without asking', /Tue 15 Dec 2026 · 09:00–17:00/.test(await reads(U.page)) && (await U.page.locator('.sheet .pd-ambiguous').count()) === 0, await reads(U.page));
  ok('5. the colours: the reading line and the warnings are readable in light', await U.page.evaluate(() => { const c = getComputedStyle(document.querySelector('.sheet .pd-reads strong')).color, b = getComputedStyle(document.querySelector('.sheet')).backgroundColor; return c !== b; }));
  await shot(U.page, 'paste-date-1200-light');
  ok('no script errors (month first, desktop, light)', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
