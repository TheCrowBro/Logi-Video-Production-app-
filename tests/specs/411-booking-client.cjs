// A booking's client from Contacts (Vdex 1.8.0, the owner's decision 4): picked from a list or typed as before. The text
// is what every page and document prints; a link to the company or client contact is kept beside it.
//  1. the Client box offers the companies and client contacts as it is typed; a name typed exactly (any case) is linked;
//  2. 📇 From Contacts: a sheet with Companies then Clients, searchable; a tap fills the box; of two people with one
//     name, the one picked is the one linked;
//  3. typing over a picked name drops the link at the save;
//  4. a name that is nobody on Contacts shows the offer to save it as a company or a client: nothing is chosen, so a
//     booking saved as before adds nothing; "A company" makes the company and links it, in the same save;
//  5. the booking's page: a client found on Contacts is a button to their card; a name that is nobody there offers
//     ＋ Save to Contacts, which writes no booking;
//  6. old bookings (typed before 1.8.0) print, list and count exactly as before;
//  7. an older build that retyped a linked client: the new text wins, the old link is ignored;
//  8. in a team that does not show client contacts: the box is the plain box of 1.7.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  const db = () => S(() => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.db))));
  await S(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  await S(() => window.logiGo('bookings')); await sleep(400);
  await S(() => import('./js/contacts.js')); // as the Bookings page fetches it when it draws
  const idOf = title => S(t => import('./js/store.js').then(s => s.db.bookings.find(b => b.title === t).id), title);
  const open = async id => { await S(x => window.logiGo('bookings').then(() => import('./js/pages/bookings.js')).then(m => m.openBooking(x)), id); await page.waitForSelector('.bk-detail'); await sleep(250); };
  const newForm = async () => { await S(() => import('./js/pages/bookings.js').then(m => m.newBookingFrom({ date: '2027-03-04' }))); await page.waitForSelector('.sheet form [data-key="client"]'); };
  const editForm = async id => { await open(id); await page.locator('.bk-detail .page-head').getByRole('button', { name: 'Edit', exact: true }).click(); await page.waitForSelector('.sheet form [data-key="client"]'); };
  const client = () => page.locator('.sheet form [data-key="client"]');
  const save = async () => { await page.locator('.sheet form button[type=submit]').click(); await sleep(400); };
  const byTitle = async t => (await db()).bookings.find(b => b.title === t);
  let d = await db();
  const harbour = d.companies.find(c => c.name === 'Harbour Brewing Co.'), ana = d.crew.find(p => p.name === 'Ana Ruiz');

  // ---------------------------------- 1. the list, and a name typed ----------------------------------
  await newForm();
  const opts = await client().evaluate(el => [...(el.list ? el.list.options : [])].map(o => o.value));
  ok('1. the Client box offers the companies and the client contacts', ['Harbour Brewing Co.', 'Northline Legal', 'Ana Ruiz', 'Dee Okafor'].every(n => opts.includes(n)) && !opts.includes('Sam Rivera'), opts.join());
  ok('1. …and says so', /Pick a company or client from your Contacts, or type a name\./.test(await page.locator('.sheet form .field', { has: page.locator('[data-key="client"]') }).innerText()));
  await page.locator('.sheet form [data-key="title"]').fill('Typed client');
  await client().fill('harbour brewing co.');
  ok('1. a name that is on Contacts offers nothing', await page.locator('.sheet .client-offer').isHidden());
  await save();
  let b = await byTitle('Typed client');
  ok('1. a name typed exactly (another case) is linked, and kept as typed', b.client === 'harbour brewing co.' && b.clientId === harbour.id && b.clientLinkedAs === 'harbour brewing co.', JSON.stringify([b.client, b.clientId, b.clientLinkedAs]));

  // ---------------------------------- 2. 📇 From Contacts ----------------------------------
  const twin = await S(() => import('./js/store.js').then(s => { s.upsert('crew', { name: 'Ana Ruiz', kind: 'client', jobTitle: 'Producer' }); return s.db.crew.filter(p => p.name === 'Ana Ruiz').map(p => p.id); }));
  await newForm();
  await page.locator('.sheet form [data-key="title"]').fill('Picked client');
  await page.locator('.sheet .ct-pick-client').click();
  const pickSheet = page.locator('.sheet[aria-label="Choose the client"]'); await pickSheet.waitFor();
  const heads = await pickSheet.locator('h4').allInnerTexts();
  ok('2. the sheet lists Companies, then Clients', heads.join() === 'Companies,Clients', heads.join());
  await pickSheet.locator('input[type=search]').fill('dee');
  const found = (await pickSheet.locator('.ct-choice').allInnerTexts()).map(t => t.split(' · ')[0]).join();
  ok('2. …and is searched (a company by the people at it too)', found === 'Northline Legal,Dee Okafor', found);
  await pickSheet.locator('input[type=search]').fill('ana');
  await pickSheet.locator(`.ct-choice[data-id="${twin[1]}"]`).click(); await sleep(150);
  ok('2. a tap fills the box and closes the sheet', (await client().inputValue()) === 'Ana Ruiz' && await pickSheet.count() === 0);
  await save();
  b = await byTitle('Picked client');
  ok('2. of two people with one name, the one picked is linked', b.clientId === twin[1] && b.clientLinkedAs === 'Ana Ruiz', b.clientId);

  // ---------------------------------- 3. typed over ----------------------------------
  await editForm(b.id);
  await client().fill('Ana Ruiz Studio');
  ok('4. a name that is nobody shows the offer, with nothing chosen', await page.locator('.sheet .client-offer').isVisible() && /“Ana Ruiz Studio” is not in your Contacts\. Save it as:/.test(await page.locator('.sheet .client-offer').innerText()) && (await page.locator('.sheet .client-offer [aria-pressed=true]').count()) === 0);
  const people = (await db()).crew.length, cos = (await db()).companies.length;
  await save();
  b = await byTitle('Picked client'); d = await db();
  ok('3. typing over a picked name drops the link at the save', b.client === 'Ana Ruiz Studio' && !('clientId' in b) && !('clientLinkedAs' in b), JSON.stringify(b.clientId));
  ok('4. …and, nothing chosen, nothing is added and no sheet is left open', d.crew.length === people && d.companies.length === cos && await page.locator('.sheet').count() === 0);

  // ---------------------------------- 4. saved as a company as it is typed ----------------------------------
  await newForm();
  await page.locator('.sheet form [data-key="title"]').fill('Foundry job');
  await client().fill('Foundry Films');
  const asCo = page.locator('.sheet .client-offer button[data-as="company"]');
  await asCo.click();
  ok('4. "A company" is pressed', (await asCo.getAttribute('aria-pressed')) === 'true' && (await page.locator('.sheet .client-offer button[data-as="client"]').getAttribute('aria-pressed')) === 'false');
  await save();
  d = await db(); b = d.bookings.find(x => x.title === 'Foundry job');
  const foundry = d.companies.find(c => c.name === 'Foundry Films');
  ok('4. the company is made and the booking linked to it, in the same save', foundry && b.clientId === foundry.id && b.clientLinkedAs === 'Foundry Films' && Math.abs(foundry.updatedAt - b.updatedAt) < 50);

  // ---------------------------------- 5. the booking's page ----------------------------------
  await open(await idOf('Harbour Brewing brand film'));
  const openBtn = page.locator('.bk-detail .hero .ct-open-client');
  ok('5. a linked client is a button to their card on Contacts', (await openBtn.innerText()) === 'Harbour Brewing Co.');
  ok('5. …inline: the hero keeps no row of actions', await page.locator('.bk-detail .hero .actions').count() === 0);
  await openBtn.click(); await sleep(700);
  ok('5. …which opens Contacts on the company', (await S(() => window.logiPage())) === 'crew' && await page.locator(`#page .company-card[data-id="${harbour.id}"]`).isVisible());
  await open(await idOf('Corporate interviews'));
  ok('5. a client found by name (Northline) is a button too', (await page.locator('.bk-detail .hero .ct-open-client').innerText()) === 'Northline Legal');
  const kilnId = await idOf('Product shots'), kilnAt = (await byTitle('Product shots')).updatedAt;
  await open(kilnId);
  const saveBtn = page.locator('.bk-detail .hero .ct-save-client');
  ok('5. a name that is nobody offers ＋ Save to Contacts', (await saveBtn.innerText()).trim() === 'Save to Contacts' && await page.locator('.bk-detail .hero .ct-open-client').count() === 0);
  await saveBtn.click();
  const ss = page.locator('.sheet[aria-label="Save “Kiln & Co” to Contacts"]'); await ss.waitFor();
  await ss.getByRole('button', { name: 'As a client' }).click(); await sleep(300);
  d = await db();
  ok('5. As a client makes a client contact of that name', d.crew.some(p => p.name === 'Kiln & Co' && p.kind === 'client'));
  ok('5. …writes no booking, and the page now finds them', d.bookings.find(x => x.id === kilnId).updatedAt === kilnAt && (await page.locator('.bk-detail .hero .ct-open-client').innerText()) === 'Kiln & Co');

  // ---------------------------------- 6. old bookings ----------------------------------
  const same = await S(() => Promise.all([import('./js/store.js'), import('./js/money.js')]).then(([s, m]) => s.db.bookings.filter(b => !b.clientId && b.client).map(b => [b.client, m.billedName(b)])));
  ok('6. bookings typed before keep their client text wherever it is named', same.length > 0 && same.every(([c, n]) => c === n), JSON.stringify(same));
  const budget = await S(() => Promise.all([import('./js/store.js'), import('./js/budget-calc.js')]).then(([s, bc]) => s.db.bookings.map(b => bc.clientOf(b))));
  ok('6. …and the Budget page counts them by the same text', budget.includes('Lee & Marcus') && budget.includes('Portside Council'), budget.join());

  // ---------------------------------- 7. an older build retyped it ----------------------------------
  const retyped = await S(() => Promise.all([import('./js/store.js'), import('./js/contacts.js')]).then(([s, ct]) => { const b = s.db.bookings.find(x => x.title === 'Harbour Brewing brand film'); const r = ct.resolveClient({ ...b, client: 'Northline Legal' }); return r.company && r.company.name; }));
  ok('7. a linked client retyped by an older build: the new text wins', retyped === 'Northline Legal', retyped);

  // ---------------------------------- 8. a team without client contacts ----------------------------------
  await S(() => import('./js/store.js').then(s => { const mine = s.personalDb(); s.showSpace({ id: 'stub', db: mine, can: w => !['clients', 'groups'].includes(w), gate: () => true, allows: () => true, changed() {} }); }));
  await newForm();
  ok('8. in a team that does not show clients: the plain box, no list, no picker, no offer', !(await client().getAttribute('list')) && await page.locator('.sheet .ct-pick-client').count() === 0 && await page.locator('.sheet .client-offer').count() === 0);
  await page.keyboard.press('Escape'); await sleep(200);
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
