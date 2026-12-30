// The Contacts page (Vdex 1.8.0; the owner's decisions 1, 2 and 6): Crew is now Contacts, and each person is Crew, a
// Client, or both.
//  1. the drum and the page say Contacts, between Budget and Equipment; the tab kept on the device is still 'crew', and
//     a reload lands on Contacts;
//  2. the head: h1 Contacts, search "Search contacts…", More named "More contact tools" with its entries;
//  3. with crew only there is no kind row and the department chips are as before; with a client, the kind row All, Crew,
//     Clients (toggle buttons, the focus kept through a tap);
//  4. Crew shows crew and both, with the department row; Clients shows clients and both, no department row, and a
//     company row (All clients, each company, No company) with two companies or more;
//  5. under All, a department chip shows only crew in it; a client never makes a "No role" chip;
//  6. the form: Crew or client switches the fields (role, rate, emergency, link / job title, company, billing); fields
//     hidden keep what they hold (crew → client → crew brings the rate back); saving as crew writes no kind;
//  7. the Company box: a new name makes one company; the same name in another case reuses it; emptying it takes the
//     first company off and keeps the others;
//  8. card lines: crew → role · rate; client → job title · company with a Client badge; both → both lines and the
//     "Crew and client" badge; billing lines for a client; "Client on:" for a client with an upcoming booking;
//  9. the empty page says what to add, with Add a contact; chips are 44 px tall; no sideways scroll at 390 px;
// 10. without Money (a stubbed team space whose can() says no to money and yes to clients), no rate or billing boxes or
//     lines, and a save keeps what the record held.
const { chromium } = require('playwright');
const { acceptTerms, moreHas } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  const go = async () => { await page.evaluate(() => window.logiGo('crew')); await sleep(400); };
  const kindChips = () => page.locator('#page .chips.by-kind');
  const names = () => page.locator('#page .crew-card strong').allInnerTexts();
  const submit = async () => { await page.locator('.sheet form button[type=submit]').click(); await sleep(350); };

  // ---------------------------------- 1. the section ----------------------------------
  const labels = await page.locator('#rolodex .tab').evaluateAll(l => l.map(t => t.getAttribute('aria-label').replace(/, section \d+ of \d+$/, '')));
  const at = labels.findIndex(l => /Contacts/.test(l));
  ok('1. the drum has Contacts, between Budget and Equipment', at > 0 && labels[at - 1] === 'Budget' && labels[at + 1] === 'Equipment', labels.join(' | '));
  ok('1. …and no section called Crew any more', labels.length === 10 && !labels.includes('Crew'));
  await go();
  ok('1. the tab kept on the device is still crew', (await S(() => localStorage.getItem('logi-tab'))) === 'crew');
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(500);
  ok('1. a reload lands on Contacts', (await page.locator('#page h1').first().innerText()) === 'Contacts');

  // ---------------------------------- 9. empty ----------------------------------
  const emptyText = await page.locator('#page .empty').innerText();
  ok('9. the empty page says what to add, crew and clients', /crew you hire/.test(emptyText) && /clients who hire you/.test(emptyText), emptyText);
  ok('9. …with an Add a contact button', await page.locator('#page .empty button', { hasText: 'Add a contact' }).count() === 1);

  // ---------------------------------- 3. crew only ----------------------------------
  await S(() => import('./js/store.js').then(s => { s.upsert('crew', { name: 'Ada Sound', role: 'Sound Recordist' }); s.upsert('crew', { name: 'Ben Grip', role: 'Grip' }); }));
  await sleep(300);
  ok('3. with crew only there is no kind row', await kindChips().count() === 0);
  ok('3. …and the department chips are there as before', await page.locator('#page .chips.by-dept').count() === 1 && (await page.locator('#page .chips').first().getAttribute('aria-label')) === 'Show one kind of role');

  // ---------------------------------- 2. the head ----------------------------------
  await S(() => import('./js/store.js').then(s => s.loadSample())); await sleep(500); await go();
  ok('2. h1 Contacts', (await page.locator('#page h1').innerText()) === 'Contacts');
  const search = page.locator('#page input.search');
  ok('2. the search box: "Search contacts…", named for a screen reader', (await search.getAttribute('placeholder')) === 'Search contacts…' && (await search.getAttribute('aria-label')) === 'Search contacts');
  ok('2. More is named More contact tools', await page.locator('#page .more-btn[aria-label="More contact tools"]').count() === 1);
  for (const n of ['Add from a link', 'New crew team', 'New company', 'Clients from your bookings…']) ok(`2. …and holds ${n}`, await moreHas(page, n));

  // ---------------------------------- 3/4. kind chips ----------------------------------
  const all = await names();
  ok('3. with clients there is a kind row: All, Crew, Clients', (await kindChips().locator('.chip').allInnerTexts()).join() === 'All,Crew,Clients');
  ok('3. …everyone under All (4 crew, 2 clients)', all.length === 6 && all.includes('Ana Ruiz') && all.includes('Sam Rivera'), all.join());
  await kindChips().locator('[data-chip="k:crew"]').click(); await sleep(200);
  ok('3. the chips are toggle buttons and keep the focus', (await page.locator('[data-chip="k:crew"]').getAttribute('aria-pressed')) === 'true' && (await S(() => document.activeElement?.dataset.chip)) === 'k:crew');
  let shown = await names();
  ok('4. Crew shows the crew, not the clients', shown.length === 4 && !shown.includes('Ana Ruiz'), shown.join());
  ok('4. …with the department row', await page.locator('#page .chips.by-dept').count() === 1);
  await page.locator('[data-chip="k:client"]').click(); await sleep(200);
  shown = await names();
  ok('4. Clients shows the clients', shown.join() === 'Ana Ruiz,Dee Okafor', shown.join());
  ok('4. …no department row', await page.locator('#page .chips.by-dept').count() === 0);
  const coChips = await page.locator('#page .chips.by-company .chip').allInnerTexts();
  ok('4. …and a company row: All clients, each company, No company', coChips.join() === 'All clients,Harbour Brewing Co.,Northline Legal,No company', coChips.join());
  await page.locator('#page .chips.by-company .chip', { hasText: 'Northline Legal' }).click(); await sleep(200);
  ok('4. a company chip shows its people', (await names()).join() === 'Dee Okafor');
  await page.locator('[data-chip="c:none"]').click(); await sleep(200);
  ok('4. No company: nobody here', (await names()).length === 0);
  await page.locator('[data-chip="k:all"]').click(); await sleep(200);

  // ---------------------------------- 5. departments ----------------------------------
  await page.locator('#page .chips.by-dept .chip', { hasText: 'Camera' }).click(); await sleep(200);
  shown = await names();
  ok('5. under All, a department chip shows only crew in it', shown.join() === 'Jo Chen', shown.join());
  const depts = await page.locator('#page .chips.by-dept .chip').allInnerTexts();
  ok('5. a client never makes a "No role" chip', !depts.includes('No role'), depts.join());
  await page.locator('#page .chips.by-dept [data-chip="all"]').click(); await sleep(200);

  // ---------------------------------- 8. cards ----------------------------------
  const sam = page.locator('.crew-card', { hasText: 'Sam Rivera' }), ana = page.locator('.crew-card', { hasText: 'Ana Ruiz' });
  ok('8. a crew card: role · rate, no badge', /Sound Recordist · \$450\/day/.test(await sam.innerText()) && await sam.locator('.pill').count() === 0, await sam.innerText());
  ok('8. a client card: job title · company, with a Client badge', /Marketing lead · Harbour Brewing Co\./.test(await ana.innerText()) && (await ana.locator('.pill.kind-client').innerText()) === 'Client');
  ok('8. …the billing lines of their own (none here: the company holds them)', await ana.locator('.ct-billing').count() === 0);
  ok('8. …and "Client on:" with the Harbour booking', /Client on: .*Harbour Brewing brand film/.test(await ana.innerText()), await ana.innerText());
  ok('8. crew in a team: "Teams: Brand film team"', /Teams: Brand film team/.test(await sam.innerText()));

  // ---------------------------------- 6. the form ----------------------------------
  const visible = () => page.locator('.sheet form .field:not([hidden]) [data-key]').evaluateAll(l => l.map(e => e.dataset.key));
  await page.getByRole('button', { name: '+ Add' }).click(); await page.waitForSelector('.sheet form');
  ok('6. the form is "Add a contact"', (await page.locator('.sheet h2').innerText()) === 'Add a contact');
  let keys = await visible();
  ok('6. as Crew: role, rate, emergency, link; no job title, company or billing', ['role', 'rate', 'emergencyName', 'link'].every(k => keys.includes(k)) && !['jobTitle', 'company', 'billingAddress', 'taxNumber'].some(k => keys.includes(k)), keys.join());
  await page.locator('.sheet form [data-key="name"]').fill('Cleo Both');
  await page.locator('.sheet form [data-key="rate"]').fill('300');
  await page.locator('.sheet form select[data-key="kind"]').selectOption('client'); await sleep(100);
  keys = await visible();
  ok('6. as Client: job title, company, billing; no role, rate, emergency or link', ['jobTitle', 'company', 'billingAddress', 'taxNumber'].every(k => keys.includes(k)) && !['role', 'rate', 'emergencyName', 'link'].some(k => keys.includes(k)), keys.join());
  await page.locator('.sheet form select[data-key="kind"]').selectOption('crew'); await sleep(100);
  ok('6. back to Crew, the rate typed is still there', (await page.locator('.sheet form [data-key="rate"]').inputValue()) === '300');
  await submit();
  let cleo = await S(() => import('./js/store.js').then(s => s.db.crew.find(c => c.name === 'Cleo Both')));
  ok('6. saved as Crew: no kind key at all', cleo && !('kind' in cleo) && cleo.rate === 300, JSON.stringify(cleo));
  ok('6. …nor the client boxes it never showed, so a crew card is what 1.7 wrote', cleo && !['jobTitle', 'billingAddress', 'taxNumber', 'companies', 'crewTeams'].some(k => k in cleo), JSON.stringify(cleo));
  await page.locator('.crew-card', { hasText: 'Cleo Both' }).getByRole('button', { name: 'Edit Cleo Both' }).click(); await page.waitForSelector('.sheet form');
  ok('6. editing says "Edit contact"', (await page.locator('.sheet h2').innerText()) === 'Edit contact');
  await page.locator('.sheet form select[data-key="kind"]').selectOption('client'); await sleep(100);
  await page.locator('.sheet form [data-key="jobTitle"]').fill('Producer');
  await page.locator('.sheet form [data-key="company"]').fill('Kiln & Co');
  await page.locator('.sheet form [data-key="billingAddress"]').fill('1 Foundry Lane\nKilnton');
  await page.locator('.sheet form [data-key="taxNumber"]').fill('GB999');
  await submit();
  cleo = await S(() => import('./js/store.js').then(s => ({ p: s.db.crew.find(c => c.name === 'Cleo Both'), cos: s.db.companies.map(c => c.name) })));
  ok('6. made a client, the rate is kept (hidden, not deleted)', cleo.p.kind === 'client' && cleo.p.rate === 300 && cleo.p.jobTitle === 'Producer', JSON.stringify(cleo.p));

  // ---------------------------------- 7. the Company box ----------------------------------
  ok('7. a new company name makes one company', cleo.cos.filter(n => n === 'Kiln & Co').length === 1 && cleo.p.companies.length === 1, cleo.cos.join());
  await page.locator('.crew-card', { hasText: 'Cleo Both' }).getByRole('button', { name: 'Edit Cleo Both' }).click(); await page.waitForSelector('.sheet form');
  ok('7. the box shows their company', (await page.locator('.sheet form [data-key="company"]').inputValue()) === 'Kiln & Co');
  await page.locator('.sheet form select[data-key="kind"]').selectOption('both'); await sleep(100);
  await page.locator('.sheet form [data-key="company"]').fill('kiln and co'); await submit();
  let state = await S(() => import('./js/store.js').then(s => ({ p: s.db.crew.find(c => c.name === 'Cleo Both'), n: s.db.companies.length, kiln: s.db.companies.find(c => c.name === 'Kiln & Co').id, harbour: s.db.companies.find(c => /Harbour/.test(c.name)).id })));
  ok('7. the same name in another case reuses it', state.n === 3 && state.p.companies.join() === state.kiln, JSON.stringify(state));
  await S(x => import('./js/store.js').then(s => { const p = s.db.crew.find(c => c.name === 'Cleo Both'); s.upsert('crew', { ...p, companies: [x.kiln, x.harbour] }); }), state);
  await sleep(200);
  await page.locator('.crew-card', { hasText: 'Cleo Both' }).getByRole('button', { name: 'Edit Cleo Both' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="company"]').fill(''); await submit();
  state = await S(x => import('./js/store.js').then(s => s.db.crew.find(c => c.name === 'Cleo Both').companies), state);
  ok('7. emptying it takes the first company off and keeps the others', JSON.stringify(state) === JSON.stringify([(await S(() => import('./js/store.js').then(s => s.db.companies.find(c => /Harbour/.test(c.name)).id)))]), JSON.stringify(state));
  const both = page.locator('.crew-card', { hasText: 'Cleo Both' });
  ok('8. a both card: the crew line, a client line, the "Crew and client" badge', (await both.locator('.pill.kind-both').innerText()) === 'Crew and client' && /^\s*Client · Producer · Harbour Brewing Co\./m.test(await both.innerText()), await both.innerText());
  ok('8. …and their billing lines', /Billing: 1 Foundry Lane/.test(await both.innerText()) && /VAT or tax number: GB999/.test(await both.innerText()));

  // ---------------------------------- 9. sizes ----------------------------------
  await page.locator('[data-chip="k:client"]').click(); await sleep(200);
  const fit = await S(() => ({ chips: [...document.querySelectorAll('#page .chip')].map(c => c.getBoundingClientRect().height), wide: document.documentElement.scrollWidth - innerWidth }));
  ok('9. chips are at least 44 px tall', fit.chips.length > 0 && fit.chips.every(x => x >= 43.5), fit.chips.join());
  ok('9. nothing scrolls sideways at 390 px', fit.wide <= 0, String(fit.wide));
  await page.locator('[data-chip="k:all"]').click(); await sleep(200);

  // ---------------------------------- 10. without Money ----------------------------------
  await S(() => import('./js/store.js').then(s => { const mine = s.personalDb(); s.showSpace({ id: 'stub', db: mine, can: w => w !== 'money', gate: () => true, allows: () => true, changed() {} }); }));
  await go();
  ok('10. without Money, no rate on a crew card', !/\$450/.test(await sam.innerText()));
  ok('10. …and no billing lines', await page.locator('.crew-card .ct-billing, .company-card .ct-billing').count() === 0);
  await both.getByRole('button', { name: 'Edit Cleo Both' }).click(); await page.waitForSelector('.sheet form');
  keys = await page.locator('.sheet form [data-key]').evaluateAll(l => l.map(e => e.dataset.key));
  ok('10. …no rate, billing address or tax number boxes', !['rate', 'billingAddress', 'taxNumber'].some(k => keys.includes(k)), keys.join());
  await page.locator('.sheet form [data-key="name"]').fill('Cleo Both'); await submit();
  state = await S(() => import('./js/store.js').then(s => s.db.crew.find(c => c.name === 'Cleo Both')));
  ok('10. a save keeps the rate and the billing details the record held', state.rate === 300 && /Foundry/.test(state.billingAddress) && state.taxNumber === 'GB999', JSON.stringify(state));
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
