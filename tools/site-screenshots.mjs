#!/usr/bin/env node
// Remakes the pictures beside the feature points on crowmade.app/vdex/ (store/site/vdex), one phone screenshot for each
// point, from the app itself filled with its sample data (and the fictional fill of tools/store-screenshots.mjs): a phone
// held upright (420 × 900 CSS px at 2×), the light theme, as the installed app shows it (no Install button, no prices or
// Buy). It also writes alt.txt there: each file's name, then one sentence of alt text for the site's <img>.
// SET=loc makes the second set instead, for the Vdex page of laurenceofcinema.com (store/site/loc): the same app and
// data, dark, on a smaller phone (360 × 640 CSS px at 2×), one picture for each of that page's cards, with alt.txt.
//   node tools/site-screenshots.mjs                       (all twelve)
//   ONLY=03,07 node tools/site-screenshots.mjs            (some of them)
//   SET=loc node tools/site-screenshots.mjs               (all of the second set)
//   SET=loc ONLY=vdex-contacts node tools/site-screenshots.mjs
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../tests/lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SET = process.env.SET === 'loc' ? 'loc' : 'vdex';
const LOOK = { vdex: { viewport: { width: 420, height: 900 }, colorScheme: 'light' }, loc: { viewport: { width: 360, height: 640 }, colorScheme: 'dark' } }[SET];
const out = path.join(root, 'store', 'site', SET);
mkdirSync(out, { recursive: true });
const { TERMS_RECORD, VERSION } = createRequire(import.meta.url)('../tests/helpers.cjs');
const server = await serve(root);
const LOCAL = `http://localhost:${server.address().port}`;
// Served under the app's own address, so a QR code or link in a picture leads to Vdex and not to this machine; every
// request to it is answered from this checkout. ?src=play: as the installed app opens it (no Install, no Buy).
const URL = 'https://vdex.crowmade.app/index.html?src=play';
const UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLY = (process.env.ONLY || '').split(',').map(s => s.trim()).filter(Boolean);

const browser = await chromium.launch();
async function open() {
  const ctx = await browser.newContext({ ...LOOK, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-US', userAgent: UA, serviceWorkers: 'block' });
  // AT=<ISO time> starts the page's clock then (it runs on from there): the field pictures in daylight, whenever they are taken.
  if (process.env.AT) await ctx.clock.install({ time: new Date(process.env.AT) });
  await ctx.route('https://vdex.crowmade.app/**', async r => { const u = new globalThis.URL(r.request().url());
    r.fulfill({ response: await r.fetch({ url: LOCAL + u.pathname + u.search }) }); });
  // A fixed forecast, so the pictures never say it could not be fetched: partly cloudy, 9 to 14 degrees, light wind.
  await ctx.route('https://api.open-meteo.com/**', r => { const day = new globalThis.URL(r.request().url()).searchParams.get('start_date');
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ daily: { time: [day], weather_code: [2], temperature_2m_max: [14.2], temperature_2m_min: [8.6], precipitation_probability_max: [10], wind_speed_10m_max: [12.4], wind_gusts_10m_max: [24.1] } }) }); });
  await ctx.addInitScript(([rec, ver]) => {
    localStorage.setItem('logi-terms', rec); localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-lock-setup', 'skip');
    if (!localStorage.getItem('vdex-seen-version')) localStorage.setItem('vdex-seen-version', ver);
    if (!localStorage.getItem('logi-loc')) localStorage.setItem('logi-loc', JSON.stringify({ lat: 51.5033, lon: -0.1195 })); // the sample venue, for the sun times
    Object.defineProperty(navigator, 'standalone', { get: () => true }); // installed: no Install button
  }, [TERMS_RECORD, VERSION]);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('page error:', e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample()));
  await fill(page);
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(800);
  return { ctx, page };
}

// The stripboard of the Harbour Brewing film, in shooting order: [scene, INT or EXT, set, time of day, what happens,
// eighths of a page, cast]; 0 ends a shooting day. Two colour palettes, given to some of its scenes.
const BOARD = [['1', 'INT', 'TAPROOM', 'MORNING', 'Early light through the dock windows.', 8, ['ANA']], ['2', 'EXT', 'LOADING BAY', 'DAY', 'Tom rolls a keg to the van.', 4, ['TOM']], ['3', 'INT', "TOM'S VAN", 'DAY', 'Tom drives along the coast road.', 6, ['TOM']], ['10', 'EXT', 'FISH MARKET', 'DAWN', 'Crates of ice by the quay.', 2, []], 0,
  ['4', 'EXT', 'HARBOUR WALL', 'NIGHT', 'The lighthouse sweeps the water.', 11, ['ANA', 'TOM']], ['5', 'INT', 'TAPROOM OFFICE', 'NIGHT', 'Ana alone with the order book.', 3, ['ANA']], ['7', 'INT', 'TAPROOM', 'NIGHT', 'The taproom is full.', 16, ['ANA', 'TOM']], 0,
  ['8', 'EXT', 'HARBOUR WALL', 'DAY', 'Morning after. Gulls.', 1, []], ['9', 'EXT', 'HARBOUR WALL', 'NIGHT', 'The lamp goes out.', 5, ['TOM']]];
const PALETTES = [
  { id: 'pA', name: 'Harbour at night', scheme: 'analogous', hue: 4, sat: 'muted', cols: [{ k: 0, r: 1 }, { k: 1, r: 0 }, { k: 2, r: 3 }, { k: 0, r: 4 }], note: 'Cold blue water under the harbour lamps.', updatedAt: 1 },
  { id: 'pB', name: 'Golden hour', scheme: 'analogous', hue: 11, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 3 }, { k: 2, r: 0 }], note: 'Warm, low sun through the windows.', updatedAt: 1 },
];
const LINKS = { s1: 'pB', s2: 'pB', s3: 'pB', s4: 'pA', s5: 'pA', s7: 'pA', s9: 'pA', s10: 'pB' };

// What the sample data leaves empty but the pictures should show: who the call sheet and invoices are from, quotes and
// invoices at each stage (paid, overdue, accepted, awaiting an answer), priced the way the quote button suggests them,
// and (beyond tools/store-screenshots.mjs) a budget, a stripboard with colour palettes and a call sheet's schedule.
const fill = page => page.evaluate(async ([rows, pals, links]) => {
  const store = await import('./js/store.js'), m = await import('./js/money.js');
  const day = off => { const x = new Date(); x.setDate(x.getDate() + off); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const id = () => Math.random().toString(36).slice(2, 10), bl = m.billing();
  const lines = b => m.suggestLines(b, 'quote', 'booking').map(l => ({ ...l, id: id(), price: l.price === '' || l.price == null ? (/day/i.test(l.desc) ? 650 : 180) : l.price }));
  const doc = (b, kind, n, status, at) => ({ number: n, date: day(at), ...(kind === 'quote' ? { until: day(at + 30) } : { due: day(at + 14) }), lines: lines(b), taxRate: Number(bl.taxRate) || 0, taxLabel: bl.taxLabel || 'Tax', notes: '', status, deposit: '', ...(kind === 'invoice' ? { payments: [] } : {}) });
  store.update(d => {
    d.profile = { ...d.profile, name: 'Alex Morgan', business: 'Morgan Films', phone: '+1 555 0100', email: 'alex@example.com', website: 'https://example.com' };
    const by = t => d.bookings.find(b => b.title.includes(t));
    const paid = by('Corporate headshots'), late = by('Festival highlights'), harbour = by('Harbour Brewing'), wedding = by('Wedding weekend');
    if (paid) { paid.quote = doc(paid, 'quote', 'Q-0101', 'Accepted', -30); const inv = doc(paid, 'invoice', 'INV-0101', 'Sent', -11); inv.payments = [{ id: id(), date: day(-4), amount: m.totals(inv).total, method: 'Bank transfer', note: '' }]; inv.status = 'Paid'; inv.paidAt = Date.now() - 4 * 864e5; paid.invoice = inv; }
    if (late) { late.quote = doc(late, 'quote', 'Q-0102', 'Accepted', -40); late.invoice = doc(late, 'invoice', 'INV-0102', 'Sent', -19); late.invoice.due = day(-5); }
    if (harbour) {
      harbour.quote = doc(harbour, 'quote', 'Q-0103', 'Accepted', -6);
      harbour.endDate = day(3); let n = 0;
      harbour.board = { list: rows.map(r => (r ? { id: 's' + r[0], type: 'scene', scene: r[0], ie: r[1], set: r[2], tod: r[3], dn: '', desc: r[4], cast: r[6], eighths: r[5], notes: '' } : { id: 'day-' + ++n, type: 'break' })), cast: ['ANA', 'TOM'], updatedAt: Date.now() };
      harbour.look = { palettes: pals, scenes: links, updatedAt: Date.now() };
    }
    if (wedding) wedding.quote = doc(wedding, 'quote', 'Q-0104', 'Sent', -2);
    // Contacts (1.8.0), as js/pages/crew.js and js/contacts.js save them: more clients (kind 'client', a job title, their
    // companies by id), a third company and a second crew team (who is in a group is kept on the person).
    const now = Date.now(), co = name => d.companies.find(c => c.name === name), harbourCo = co('Harbour Brewing Co.');
    const kiln = { id: 'co-kiln', name: 'Kiln & Co', phone: '+1 555 0160', email: 'studio@example.com', website: 'https://example.com/kiln', billingAddress: 'Unit 3, Foundry Lane\nPortside PS2 7KL', taxNumber: '', notes: '', updatedAt: now };
    if (!co('Kiln & Co')) d.companies.push(kiln);
    const client = (cid, name, jobTitle, phone, email, cos) => { if (!d.crew.some(p => p.id === cid)) d.crew.push({ id: cid, kind: 'client', name, jobTitle, phone, email, ...(cos.length ? { companies: cos } : {}), notes: '', updatedAt: now }); };
    if (harbourCo) { client('cl-tom', 'Tom Hale', 'Head brewer', '+1 555 0191', 'tom@example.com', [harbourCo.id]); client('cl-rosa', 'Rosa Lind', 'Finance manager', '+1 555 0192', 'rosa@example.com', [harbourCo.id]); }
    client('cl-iris', 'Iris Kent', 'Founder', '+1 555 0161', 'iris@example.com', ['co-kiln']);
    client('cl-lee', 'Lee Park', 'Groom', '+1 555 0177', 'lee@example.com', []);
    if (!d.crewTeams.some(t => t.id === 'tm-wedding')) {
      d.crewTeams.push({ id: 'tm-wedding', name: 'Wedding crew', notes: 'Camera, lights and the same-day edit for weddings.', updatedAt: now });
      for (const p of d.crew.filter(x => ['Jo Chen', 'Mika Dahl', 'Priya Nair'].includes(x.name))) { p.crewTeams = [...(p.crewTeams || []), 'tm-wedding']; p.updatedAt = now; }
    }
  });
  await new Promise(r => setTimeout(r, 400)); // the store saves in a moment
}, [BOARD, PALETTES, LINKS]);

const tidy = page => page.addStyleTag({ content: '.toast { display: none !important; }' }); // a nudge that pops up (an overdue invoice…) is not the point of any picture
const top = page => page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('.sheet-body').forEach(s => { s.scrollTop = 0; }); });
// Scrolls the first element matching the selector (or containing the text) to the top, leaving the given room above it.
const scrollTo = (page, sel, room = 12) => page.evaluate(([q, r]) => { const el = document.querySelector(q) || [...document.querySelectorAll('body *')].find(e => e.children.length === 0 && e.textContent.trim() === q); if (el) window.scrollBy(0, el.getBoundingClientRect().top - r); }, [sel, room]);
const shot = async (page, name) => { await tidy(page); await page.evaluate(() => document.activeElement && document.activeElement.blur()); await sleep(700); await page.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 82 }); console.log('wrote', name); };
const go = async (page, id) => { await page.evaluate(i => window.logiGo(i), id); await sleep(900); await top(page); };
// The favourites bar (js/favs.js), with a few of one's pages; it is there from the next start.
const favourites = async page => { await page.evaluate(() => localStorage.setItem('logi-favs', JSON.stringify(['p:bookings', 'p:gear', 'p:budget', 'p:field']))); await page.reload(); await page.waitForSelector('#favs'); await sleep(900); };
const harbour = page => page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.find(b => /Harbour Brewing/.test(b.title)).id));
const openBooking = async page => { const id = await harbour(page); await go(page, 'bookings'); await page.evaluate(i => import('./js/pages/bookings.js').then(m => m.openBooking(i)), id); await sleep(900); };

// [file, alt text, how to show it]
const SHOTS = [
  ['01-bookings.jpg', 'Vdex’s Bookings page on a phone: a month calendar with the shoots marked on their days, the next shoot coming up below it, and a bar of favourite pages along the bottom.', async page => {
    await favourites(page); await go(page, 'bookings'); await scrollTo(page, '.bk-home .page-head', 8);
  }],
  ['02-crew-equipment-venues-insurance.jpg', 'Vdex’s Equipment page on a phone, under the section dial that also turns to Contacts and Field: the kit’s count and value, search by kit, serial or place, each item with where it is kept, and the bar of favourite pages along the bottom.', async page => {
    await favourites(page); await go(page, 'gear');
  }],
  ['03-search.jpg', 'Vdex’s search on a phone: “harbour” found in two bookings, a client company and three of its people on Contacts, a venue, a stripboard and a quote, each group with its count.', async page => {
    await page.evaluate(() => import('./js/search.js').then(m => m.openSearch({ show: true, query: 'harbour' }))); await sleep(900);
  }],
  ['04-pass-it-on.jpg', 'Vdex’s Me page on a phone: a sample contact card with a QR code to scan, and buttons to share it as a contact file or a link.', async page => {
    await go(page, 'me');
  }],
  ['05-shoot-day-clock.jpg', 'The Hours box of a booking in Vdex on a phone: the clock running on a shoot day, with Stop work and Break, and the day’s breaks against the approved 30 minutes.', async page => {
    await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { const b = d.bookings.find(x => /recce/.test(x.title)), now = Date.now(), st = now - (2 * 60 + 47) * 6e4;
      const x = new Date(); const ymd = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
      if (!d.shifts.some(z => !z.end)) d.shifts.push({ id: 'clockshot', bookingId: b.id, kind: 'shoot', date: ymd, start: st, end: null, breaks: [{ start: st + 95 * 6e4, end: st + 115 * 6e4, planned: 30 }], updatedAt: now }); })));
    const id = await page.evaluate(() => import('./js/store.js').then(s => s.db.bookings.find(x => /recce/.test(x.title)).id));
    await go(page, 'bookings'); await page.evaluate(i => import('./js/pages/bookings.js').then(m => m.openBooking(i)), id); await sleep(900);
    await page.evaluate(() => { const d = document.getElementById('bk-hours'); for (let x = d; x; x = x.parentElement && x.parentElement.closest('details')) x.open = true; }); await sleep(400);
    await scrollTo(page, '#bk-hours', 150);
  }],
  ['06-call-sheets-crew-link.jpg', 'A call sheet in Vdex on a phone, filled in from the booking: call and wrap times, sunrise and sunset, the location’s access, parking and rules, and the day’s scenes.', async page => {
    await openBooking(page); await top(page);
    await page.locator('[data-fk="bk-tw-callsheet"]').click(); await sleep(400); await page.getByRole('button', { name: /Open the call sheet/ }).click(); await sleep(1500);
    await page.waitForFunction(() => !/Checking the forecast/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
    await scrollTo(page, 'CALL SHEET', 40);
  }],
  ['07-stripboard-colour-palettes.jpg', 'A stripboard in Vdex on a phone: scenes as colour-coded strips with their page counts and cast, split into shooting days, each with its colour palette as a band along the bottom.', async page => {
    await openBooking(page); await top(page);
    await page.evaluate(() => { const d = document.getElementById('bk-strip'); for (let x = d; x; x = x.parentElement && x.parentElement.closest('details')) x.open = true; });
    await page.locator('#bk-strip .sb-open2').click(); await sleep(1200); await scrollTo(page, 'Stripboard & shot list', 12);
  }],
  ['08-budget-quotes-invoices.jpg', 'Vdex’s Money sheet on a phone: totals invoiced, overdue, quoted and paid, and each booking’s quote and invoice with its status.', async page => {
    await go(page, 'bookings'); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await sleep(600);
    await page.locator('[data-fk="bk-more"]').first().click(); await page.getByRole('menuitem', { name: 'Money' }).click(); await sleep(1200);
  }],
  ['09-field-tools.jpg', 'Vdex’s Field tools on a phone: the sun’s path through the day with golden hour and blue hour marked, and the sun’s position now.', async page => {
    await page.evaluate(() => localStorage.setItem('logi-sun-marks', JSON.stringify(['sunrise', 'golden', 'sunset', 'blue'])));
    await go(page, 'field'); await sleep(800); await page.evaluate(() => document.querySelector('.sun-now')?.scrollIntoView({ block: 'start' })); await sleep(400);
  }],
  ['10-timecode-teleprompter.jpg', 'Timecode notes in Vdex on a phone: the camera’s running timecode, a box for the next note, and notes stamped with their timecode, beside the Script and Prompter tabs.', async page => {
    await go(page, 'tcnotes');
    // A second line marked from the script (so its tab counts more than one mark), and a note being typed, so "Next note
    // at" shows the timecode the note took when typing began.
    await page.evaluate(async () => { const t = await import('./js/pages/tcnotes.js'), s = await import('./js/store.js'); await t.openPracticeLog(); s.update(d => { const l = d.logs.find(x => x.practice); if (!l) return; l.title = 'Harbour Brewing · A cam'; l.camera = 'FX6 · A cam';
      const p = l.script && l.script.paras && l.script.paras[Math.min(4, l.script.paras.length - 1)], fps = 24000 / 1001;
      if (p && !l.notes.some(n => n.id === 'mark2')) l.notes.push({ id: 'mark2', frames: l.sync.frames + Math.round(510 * fps), text: 'Ana stumbles on the last line', at: new Date(Date.now() - 90e3).toISOString(), para: p.id, quote: t.quoteOf(p) }); }); });
    await sleep(900); await top(page);
    await page.locator('.tc-compose').pressSequentially('Gulls over the dock', { delay: 20 }); await sleep(300);
  }],
  ['11-safe-and-in-sync.jpg', 'Vdex’s storage, sync and backups settings on a phone: connected to a Nextcloud storage and up to date, the last off-device copy made today, and buttons to export a backup, plain or encrypted.', async page => {
    // A licence held, set the way js/licence.js sets one (store.setPaid), and a stand-in Nextcloud at a fictional address
    // that keeps what Vdex writes to it, so the panel shows a connected, synced storage and not the offer of one.
    const files = new Map(), CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    await page.context().route('https://cloud.example.com/**', r => { const q = r.request(), m = q.method(), f = decodeURIComponent(new globalThis.URL(q.url()).pathname);
      if (m === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
      if (m === 'MKCOL') return r.fulfill({ status: 201, headers: CORS });
      if (m === 'PUT') { files.set(f, q.postData() || ''); return r.fulfill({ status: 201, headers: CORS }); }
      if (m === 'GET' && files.has(f)) return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: files.get(f) });
      return r.fulfill({ status: 404, headers: CORS }); });
    await page.evaluate(async () => { const s = await import('./js/store.js'), p = await import('./js/providers.js'); await s.licenceKnown(); s.setPaid(true);
      p.settings.setWebdav({ kind: 'nextcloud', url: 'cloud.example.com', user: 'alex', pass: 'app-password' }); await s.connectWebdav(); });
    await page.waitForFunction(() => document.getElementById('cloudBtn')?.dataset.state === 'synced', null, { timeout: 15000 }).catch(() => console.log('11: the stand-in Nextcloud did not report synced'));
    await go(page, 'settings');
    await page.evaluate(() => import('./js/store.js').then(s => s.setPaid(true))); // should the licence check have answered since
    await page.evaluate(() => import('./js/pages/settings.js').then(m => m.openSettingsSection('Storage, sync & backups'))); await sleep(900);
    await page.evaluate(() => { const d = [...document.querySelectorAll('details.settings-section')].find(x => /Storage, sync/.test(x.querySelector(':scope > summary')?.textContent || '')); if (d) window.scrollBy(0, d.getBoundingClientRect().top - 12); });
  }],
  ['12-budget.jpg', 'Vdex’s Budget page on a phone: what clients paid this month, its costs, profit and the tax set aside at the user’s own rate, what is invoiced, overdue and quoted, and what is left over after saving for gear.', async page => {
    // A month of the business the sample data leaves out: a tax rate, costs with their categories, a regular cost and two
    // pieces of gear to save for (the paid invoice above is this month's earnings).
    await page.evaluate(async () => {
      const s = await import('./js/store.js'); const day = off => { const x = new Date(); x.setDate(Math.max(1, x.getDate() + off)); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
      const ahead = m => { const x = new Date(); x.setMonth(x.getMonth() + m, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`; };
      const n = Date.now();
      s.update(d => {
        d.finance = { ...(d.finance || {}), taxRate: 25, updatedAt: n };
        d.costs = [
          { id: 'sc1', kind: 'cost', date: day(-3), amount: 54.99, cat: 'Software & subscriptions', supplier: 'Editing software', note: 'Monthly plan', updatedAt: n },
          { id: 'sc2', kind: 'cost', date: day(-2), amount: 129, cat: 'Media & storage', supplier: 'Camera store', note: 'Two 256 GB cards', updatedAt: n },
          { id: 'sc3', kind: 'mile', date: day(-1), distance: 42, rate: 0.7, unit: 'mile', from: 'Studio', to: 'Harbour Brewing', cat: 'Travel & mileage', updatedAt: n },
        ];
        d.regulars = [{ id: 'sr1', name: 'Kit insurance', amount: 480, every: 'year', cat: 'Insurance', next: ahead(5), updatedAt: n }];
        d.gearPlans = [
          { id: 'sg1', name: 'A second camera body', price: 2400, saved: 600, priority: 'High', by: ahead(9), updatedAt: n },
          { id: 'sg2', name: 'Wireless video transmitter', price: 900, saved: 150, priority: 'Medium', by: ahead(12), updatedAt: n },
        ];
      });
      await new Promise(r => setTimeout(r, 400));
    });
    await go(page, 'budget'); await sleep(600); await top(page);
  }],
];

// The second set (SET=loc): one picture for each card of the Vdex page on laurenceofcinema.com. Where a card shows what
// a picture above already shows, it is taken the same way.
const as = n => SHOTS.find(s => s[0].startsWith(n))[2];
const twirl = (page, key) => page.evaluate(k => { const d = document.querySelector(`[data-fk="bk-tw-${k}"]`)?.closest('details'); if (d) d.open = true; }, key);
// Two outside calendars, made up, as Vdex's server would pass them on (POST /ical): a work calendar and a family one,
// with events on the days around the sample shoots. Nobody's real calendar is read.
const ics = (name, evs) => { const d = off => { const x = new Date(); x.setDate(x.getDate() + off); return `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//Calendar//EN', `X-WR-CALNAME:${name}`, ...evs.flatMap(([off, s, e, title], i) => ['BEGIN:VEVENT', `UID:${name}-${i}@example.com`, `DTSTART:${d(off)}T${s}00`, `DTEND:${d(off)}T${e}00`, `SUMMARY:${title}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n'); };
const OUTSIDE = {
  'https://calendar.example.com/work.ics': ics('Studio', [[0, '0830', '0930', 'Edit review call'], [1, '1000', '1200', 'Colour grade: Northline'], [1, '1500', '1600', 'Pitch meeting'], [2, '1830', '1930', 'Client dinner']]),
  'https://calendar.example.com/family.ics': ics('Family', [[0, '0700', '0800', 'School run'], [0, '1600', '1700', 'School pick-up'], [1, '0800', '0830', 'Dentist'], [2, '0700', '0730', 'Gym']]),
};

const LOC = [
  ['vdex-bookings.jpg', 'Vdex’s Bookings page on a phone: a month calendar with the shoots marked on their days.', as('01')],
  ['vdex-booking.jpg', 'A booking open in Vdex on a phone: the Harbour Brewing brand film with its day’s weather, client, address and the Production list below.', async page => {
    await openBooking(page); await top(page);
  }],
  ['vdex-call-sheet.jpg', 'A call sheet in Vdex on a phone, filled in from the booking with the day’s forecast, and the paper page it prints and emails to the crew: call and wrap times, sunrise and sunset.', async page => {
    // The sheet's own dark frame and buttons above the page, so the picture reads as the dark app showing a paper call sheet.
    await as('06')(page); await page.evaluate(() => window.scrollTo(0, 0)); await scrollTo(page, 'Call sheet', 12); await sleep(400);
  }],
  ['vdex-equipment.jpg', 'Vdex’s Equipment page on a phone: the kit’s count and value, search by kit, serial or place, filters by kind and by where it is kept, and the first item with where it is kept and when it is booked.', async page => {
    await go(page, 'gear'); await scrollTo(page, '#page .page-head', 8); // the small phone: past the dial, so the items show
  }],
  ['vdex-contacts.jpg', 'Vdex’s Contacts page on a phone: crew and clients in one place, with groups for crew teams and companies: an editor with her rate and her crew team, then clients with their job title and company, each with buttons to call, text or email them.', async page => {
    // Where the crew end and the clients begin, under the dial: the last crew member, in a crew team, then clients at a company.
    await go(page, 'crew'); await sleep(500);
    // Past it and back up, as a thumb does: the dial, which tucks away on the way down, comes back on the way up.
    const y = await page.evaluate(() => { const c = [...document.querySelectorAll('.crew-card')].find(x => /Priya Nair/.test(x.textContent));
      return c ? window.scrollY + c.getBoundingClientRect().top - document.getElementById('rolodex').offsetHeight - 14 : 0; });
    await page.evaluate(v => window.scrollTo(0, v + 300), y); await sleep(400);
    await page.evaluate(v => window.scrollTo(0, v), y); await sleep(600);
  }],
  ['vdex-field.jpg', 'Vdex’s Field tools on a phone: the sun’s path through the day with golden hour and blue hour marked, and the sun’s position now.', as('09')],
  ['vdex-timecode.jpg', 'Timecode notes in Vdex on a phone: the camera’s running timecode, a box for the next note, and notes stamped with their timecode.', async page => {
    await as('10')(page); await scrollTo(page, '.tc-log-head', -116); // the log's clock at the top, its notes below
  }],
  ['vdex-money.jpg', 'Vdex’s Money sheet on a phone: totals invoiced, overdue, quoted and paid, and each booking’s quote and invoice with its status.', as('08')],
  ['vdex-paste-a-date.jpg', 'Paste a date in Vdex on a phone: a client’s message pasted in, and the day and times Vdex reads from it, ready to become a booking.', async page => {
    await go(page, 'bookings'); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await sleep(600);
    await page.locator('[data-fk="bk-more"]').first().click(); await page.getByRole('menuitem', { name: /Paste a date/ }).click(); await sleep(900);
    // Next Saturday, by its date alone, as a client would write it.
    const n = (() => { const x = new Date(); x.setDate(x.getDate() + ((6 - x.getDay() + 7) % 7 || 7)); return x.getDate(); })();
    const th = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
    await page.locator('.pd-text').fill(`Hi Alex! Are you free Saturday the ${n}${th}, 2pm till 10pm? It’s for the taproom’s launch party.`); await sleep(500);
  }],
  ['vdex-outside-calendars.jpg', 'Vdex’s calendar on a phone showing one day: a shoot, and around it the events of two outside calendars, each in its own color.', async page => {
    await page.context().route('https://vdex.crowmade.app/ical', r => { const url = JSON.parse(r.request().postData() || '{}').url;
      r.fulfill(OUTSIDE[url] ? { status: 200, contentType: 'text/calendar', body: OUTSIDE[url] } : { status: 404, contentType: 'application/json', body: '{"error":"not-found"}' }); });
    await page.evaluate(async urls => { const x = await import('./js/outside-cal.js'); for (const u of urls) await x.addLink(u); }, Object.keys(OUTSIDE));
    await go(page, 'bookings'); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await sleep(600);
    // Each outside calendar in a colour no shoot has, and the Day view, where every event's name has room.
    await page.evaluate(async () => { const x = await import('./js/outside-cal.js'); x.calendars().forEach(c => x.setCalendar(c.id, { colour: c.name === 'Studio' ? '#d9822b' : '#c2549d' })); });
    await page.getByRole('button', { name: 'Day', exact: true }).click(); await sleep(900);
    await scrollTo(page, '.bk-home .page-head', 8);
  }],
  ['vdex-stripboard.jpg', 'A stripboard in Vdex on a phone: scenes as color-coded strips with their page counts and cast, split into shooting days.', as('07')],
  ['vdex-color-palettes.jpg', 'A color palette open in Vdex on a phone: the color wheel with the palette’s colors picked on it.', async page => {
    await openBooking(page); await top(page); await twirl(page, 'palettes'); await sleep(900);
    await page.locator('[data-fk="pal-pA"]').click(); await sleep(1200);
    // The wheel near the top, and the sheet's edge below any row of buttons rather than through one.
    await page.evaluate(() => { const w = document.querySelector('.sheet .pal-wheel'), b = w && w.closest('.sheet-body'); if (!b) return;
      b.scrollTop += w.getBoundingClientRect().top - b.getBoundingClientRect().top - 60;
      const edge = b.getBoundingClientRect().top, cut = [...b.querySelectorAll('button, input, select, .seg')].map(e => e.getBoundingClientRect()).filter(r => r.height && r.top < edge && r.bottom > edge);
      if (cut.length) b.scrollTop += Math.max(...cut.map(r => r.bottom)) - edge + 6; }); await sleep(400);
  }],
  ['vdex-shoot-day-clock.jpg', 'The Hours box of a booking in Vdex on a phone: the clock running on a shoot day, with Stop work and Break.', as('05')],
  ['vdex-shoot-budgets.jpg', 'A booking’s own budget in Vdex on a phone: its estimate, what is spent so far and still to pay, what is left from the quote after costs, and the crew lines with their planned and actual cost.', async page => {
    // The Harbour Brewing film's costs, planned, with the actual cost where it is known.
    await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { const b = d.bookings.find(x => /Harbour Brewing/.test(x.title));
      b.budget = { lines: [
        { id: 'bl1', cat: 'Crew', desc: 'Gaffer', qty: 2, unit: 'day', rate: 350, actual: 700, supplier: '' },
        { id: 'bl2', cat: 'Crew', desc: 'Sound recordist', qty: 1, unit: 'day', rate: 320, actual: '', supplier: '' },
        { id: 'bl3', cat: 'Equipment hire', desc: 'Lighting kit', qty: 2, unit: 'day', rate: 120, actual: 230, supplier: 'Camera store' },
        { id: 'bl4', cat: 'Travel & transport', desc: 'Van hire', qty: 2, unit: 'day', rate: 75, actual: '', supplier: '' },
      ], updatedAt: Date.now() }; b.updatedAt = Date.now(); })));
    await sleep(400); await openBooking(page); await twirl(page, 'work'); await sleep(600);
    await page.evaluate(() => { const d = [...document.querySelectorAll('#bk-budget details.budget-cat')].find(x => /Crew/.test(x.querySelector('summary').textContent)); if (d) d.open = true; }); await sleep(500); // its lines, planned and actual
    await scrollTo(page, '#bk-budget', 16);
  }],
  ['vdex-business-budget.jpg', 'Vdex’s Budget page on a phone: what clients paid this month, its costs, profit and the tax set aside at the user’s own rate.', as('12')],
  ['vdex-venues.jpg', 'Vdex’s Venues page on a phone: a place you film, with its address and what it allows, from tripods and lighting to drones and haze.', async page => {
    await go(page, 'venues');
  }],
  ['vdex-insurance.jpg', 'Vdex’s Insurance page on a phone: the policies with their cover, premium and days left, and a warning that the equipment cover is below the value of the kit.', async page => {
    await go(page, 'insurance');
  }],
  ['vdex-me.jpg', 'Vdex’s Me page on a phone: a sample contact card with a QR code to scan.', as('04')],
  ['vdex-sync.jpg', 'Vdex’s storage, sync and backups settings on a phone: connected to Google Drive and up to date.', async page => {
    // A licence held, and a stand-in for Google Drive's own server, answering as Drive does: Vdex's private app-data area,
    // a made-up account and an hour's sign-in already given, so the panel shows Drive connected and synced.
    const files = new Map(); let n = 0;
    await page.context().route('https://www.googleapis.com/**', r => { const q = r.request(), u = new globalThis.URL(q.url()), m = q.method(), json = b => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
      if (u.pathname === '/drive/v3/about') return json({ user: { displayName: 'Alex Morgan', emailAddress: 'alex@example.com' } });
      if (u.pathname === '/drive/v3/files' && m === 'GET') { const name = (/name='([^']+)'/.exec(u.searchParams.get('q') || '') || [])[1]; const hit = [...files].find(([, f]) => f.name === name); return json({ files: hit ? [{ id: hit[0] }] : [] }); }
      if (u.pathname === '/upload/drive/v3/files' && m === 'POST') { const body = q.postData() || '', name = (/"name":"([^"]+)"/.exec(body) || [])[1], id = 'f' + ++n, parts = body.split(/\r\n--[^\r\n]+/); files.set(id, { name, body: (parts[1] || '').split('\r\n\r\n').slice(1).join('\r\n\r\n') }); return json({ id }); }
      const id = (/\/files\/([^/?]+)/.exec(u.pathname) || [])[1];
      if (id && m === 'PATCH') { files.set(id, { ...(files.get(id) || {}), body: q.postData() || '' }); return json({ id }); }
      if (id && m === 'GET' && files.has(id)) return r.fulfill({ status: 200, contentType: 'application/json', body: files.get(id).body });
      return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }); });
    await page.evaluate(async () => {
      const scope = 'https://www.googleapis.com/auth/drive.appdata', t = { value: 'stand-in', exp: Date.now() + 36e5 };
      localStorage.setItem('logi-google-tokens', JSON.stringify({ [scope]: t })); localStorage.setItem('logi-google-scopes', scope); localStorage.setItem('logi-gdrive-on', '1'); localStorage.setItem('logi-google-email', 'alex@example.com');
    });
    await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(800);
    await page.evaluate(async () => { const s = await import('./js/store.js'); await s.licenceKnown(); s.setPaid(true); await s.connectGdrive(); });
    await page.waitForFunction(() => document.getElementById('cloudBtn')?.dataset.state === 'synced', null, { timeout: 15000 }).catch(() => console.log('vdex-sync: the stand-in Drive did not report synced'));
    await go(page, 'settings');
    await page.evaluate(() => import('./js/store.js').then(s => s.setPaid(true)));
    await page.evaluate(() => import('./js/pages/settings.js').then(m => m.openSettingsSection('Storage, sync & backups'))); await sleep(900);
    await page.evaluate(() => { const d = [...document.querySelectorAll('details.settings-section')].find(x => /Storage, sync/.test(x.querySelector(':scope > summary')?.textContent || '')); if (d) window.scrollBy(0, d.getBoundingClientRect().top - 12); });
  }],
  ['vdex-search.jpg', 'Vdex’s search on a phone: “harbour” found in bookings and on Contacts (a client company and its people), each group with its count.', as('03')],
  ['vdex-walkthroughs.jpg', 'A page tutorial in Vdex on a phone: a step of the Bookings walkthrough over the calendar it explains.', async page => {
    await go(page, 'bookings'); await page.evaluate(() => import('./js/pages/bookings.js').then(m => m.showMonth())); await sleep(600);
    await page.locator('#menuBtn').click(); await sleep(500); await page.locator('#helpBtn').click(); await sleep(1500);
  }],
  ['vdex-teleprompter.jpg', 'Vdex’s teleprompter on a phone: a script in large type for the talent to read, with Roll, Play and speed controls.', async page => {
    await go(page, 'tcnotes');
    await page.evaluate(async () => { const t = await import('./js/pages/tcnotes.js'); await t.openPracticeLog(); }); await sleep(900);
    await page.getByRole('tab', { name: 'Prompter' }).click(); await sleep(700);
    await page.locator('.pr-open').click(); await sleep(1500);
    await page.locator('.pr-panel-close').click(); await sleep(800); // the controls step aside, as Play does
  }],
  ['vdex-themes.jpg', 'Vdex’s display settings on a phone: the color themes, including themes in the colors of camera brands.', async page => {
    await page.locator('#menuBtn').click(); await sleep(500); await page.locator('#displayBtn').click(); await sleep(1200);
    await page.locator('.sheet summary', { hasText: 'Colour theme' }).click(); await sleep(600);
    await page.evaluate(() => { const g = [...document.querySelectorAll('.sheet .theme-group')].find(x => /Camera brands/.test(x.textContent)), b = g && g.closest('.sheet-body'); if (b) b.scrollTop += g.getBoundingClientRect().top - b.getBoundingClientRect().top - 240; }); await sleep(400);
  }],
];

try {
  const alt = [];
  for (const [file, text, show] of SET === 'loc' ? LOC : SHOTS) {
    alt.push(`${file} ${text}`);
    if (ONLY.length && !ONLY.some(o => file.startsWith(o))) continue;
    const { ctx, page } = await open(); // each picture from a fresh start: no clock, search or sheet left from the one before
    await show(page); await shot(page, file);
    await ctx.close();
  }
  if (!ONLY.length) writeFileSync(path.join(out, 'alt.txt'), alt.join('\n') + '\n');
} finally {
  await browser.close(); server.close();
}
