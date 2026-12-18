// Crew teams and companies on Contacts (Vdex 1.8.0, the owner's decision 3): named groups of two kinds. Who is in one is
// kept on each person, so a person can be in several.
//  1. a new crew team with three crew gives each of them its id; unticking one takes it off them; a second team of the
//     same name (another case, & for "and") is refused with words that say so;
//  2. the team's People are crew and both, never a pure client; a company's are clients and both, never pure crew;
//  3. a new company keeps its billing address and tax number, and its people get its id; its card shows them;
//  4. deleting a team leaves its people (without its id); deleting a company leaves its people and the bookings' client
//     text, and takes the bookings' link to it away;
//  5. the folds: Crew teams open under Crew, Companies open under Clients, both closed under All, with counts;
//     "From your bookings" under Clients lists the client names that are nobody on Contacts, and ＋ Company makes one
//     (no booking is written: their updatedAt stays);
//  6. no groups where the store cannot keep them (an older store.js) or in a shown team that does not allow them;
//  7. a company renamed with linked bookings asks "Change the client on 2 bookings to …?": Change them rewrites the text
//     and the link; Keep the old name keeps the bookings finding the company.
const { chromium } = require('playwright');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  const db = () => S(() => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.db))));
  const go = async () => { await S(() => window.logiGo('crew')); await sleep(400); };
  const submit = async () => { await page.locator('.sheet form button[type=submit]').click(); await sleep(350); };
  const tick = name => page.locator('.sheet form label.check', { hasText: name }).locator('input');
  const options = () => page.locator('.sheet form label.check span').evaluateAll(l => l.map(e => e.firstChild.textContent));
  await S(() => import('./js/store.js').then(s => s.loadSample())); await sleep(400);
  // a crew member who is also a client
  await S(() => import('./js/store.js').then(s => s.upsert('crew', { name: 'Rae Both', kind: 'both', role: 'Director', jobTitle: 'Creative director' })));
  await go();

  // ---------------------------------- 1. a crew team ----------------------------------
  await moreTool(page, 'New crew team'); await page.waitForSelector('.sheet form');
  ok('1. the form is "New crew team"', (await page.locator('.sheet h2').innerText()) === 'New crew team');
  const teamOpts = await options();
  ok('2. its People are crew and both, never a client', ['Sam Rivera', 'Jo Chen', 'Rae Both'].every(n => teamOpts.includes(n)) && !teamOpts.includes('Ana Ruiz'), teamOpts.join());
  await page.locator('.sheet form [data-key="name"]').fill('Wedding & events');
  for (const n of ['Jo Chen', 'Mika Dahl', 'Rae Both']) await tick(n).check();
  await submit();
  let d = await db(), team = d.crewTeams.find(t => t.name === 'Wedding & events');
  const inTeam = id => d.crew.filter(p => (p.crewTeams || []).includes(id)).map(p => p.name).sort().join();
  ok('1. the team is saved, and each of the three has its id', team && inTeam(team.id) === 'Jo Chen,Mika Dahl,Rae Both', team && inTeam(team.id));
  ok('1. …Jo keeps the team she was in already', d.crew.find(p => p.name === 'Jo Chen').crewTeams.length === 2);
  await page.locator('#page details[data-fold="teams"] > summary').click(); await sleep(100); // closed under All
  await page.locator(`.team-card[data-id="${team.id}"]`).getByRole('button', { name: 'Edit Wedding & events' }).click(); await page.waitForSelector('.sheet form');
  await tick('Mika Dahl').uncheck(); await submit();
  d = await db();
  ok('1. unticking one takes the id off them', inTeam(team.id) === 'Jo Chen,Rae Both' && !('crewTeams' in d.crew.find(p => p.name === 'Mika Dahl')), inTeam(team.id));
  await moreTool(page, 'New crew team'); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="name"]').fill('wedding and Events'); await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  const msg = await page.locator('.sheet form [data-key="name"]').evaluate(e => e.validationMessage);
  ok('1. a second team of the same name is refused, saying so', msg === 'There is a crew team called Wedding & events already' && (await db()).crewTeams.length === 2, msg);
  await page.keyboard.press('Escape'); await sleep(200);

  // ---------------------------------- 3. a company ----------------------------------
  await moreTool(page, 'New company'); await page.waitForSelector('.sheet form');
  const coOpts = await options();
  ok('2. a company\'s People are clients and both, never pure crew', ['Ana Ruiz', 'Dee Okafor', 'Rae Both'].every(n => coOpts.includes(n)) && !coOpts.includes('Sam Rivera'), coOpts.join());
  await page.locator('.sheet form [data-key="name"]').fill('Lumen Pictures');
  await page.locator('.sheet form [data-key="billingAddress"]').fill('3 Reel Street\nFilmtown');
  await page.locator('.sheet form [data-key="taxNumber"]').fill('GB555');
  await tick('Rae Both').check(); await submit();
  d = await db(); const lumen = d.companies.find(c => c.name === 'Lumen Pictures');
  ok('3. the company keeps its billing address and tax number', lumen && lumen.billingAddress === '3 Reel Street\nFilmtown' && lumen.taxNumber === 'GB555');
  ok('3. …and Rae has its id', d.crew.find(p => p.name === 'Rae Both').companies.join() === lumen.id);
  await page.locator('[data-chip="k:client"]').click(); await sleep(250);
  const lc = page.locator(`.company-card[data-id="${lumen.id}"]`);
  ok('3. its card shows its people and billing details', /1 person: Rae Both/.test(await lc.innerText()) && /Billing: 3 Reel Street/.test(await lc.innerText()) && /VAT or tax number: GB555/.test(await lc.innerText()), await lc.innerText());

  // ---------------------------------- 5. folds ----------------------------------
  const fold = which => page.locator(`#page details.ct-groups[data-fold="${which}"]`);
  ok('5. under Clients: Companies open, with its count; no Crew teams', (await fold('companies').getAttribute('open')) !== null && (await fold('companies').locator('summary').innerText()) === 'Companies (3)' && await fold('teams').count() === 0);
  const from = page.locator('#page .ct-from-bookings');
  const fromText = await from.innerText();
  ok('5. "From your bookings" lists the names that are nobody yet, most bookings first', /From your bookings \(4\)/.test(fromText) && /Lee & Marcus · 2 bookings/.test(fromText) && /Kiln & Co · 1 booking/.test(fromText) && !/Harbour|Northline/.test(fromText), fromText);
  const before = (await db()).bookings.map(b => b.updatedAt).join();
  await from.getByRole('button', { name: 'Save Kiln & Co as a company' }).click(); await sleep(300);
  d = await db();
  ok('5. ＋ Company makes it, and its row goes', d.companies.some(c => c.name === 'Kiln & Co') && !/Kiln/.test(await from.innerText()));
  ok('5. …and no booking is written', d.bookings.map(b => b.updatedAt).join() === before);
  await page.locator('[data-chip="k:crew"]').click(); await sleep(250);
  ok('5. under Crew: Crew teams open; no Companies', (await fold('teams').getAttribute('open')) !== null && (await fold('teams').locator('summary').innerText()) === 'Crew teams (2)' && await fold('companies').count() === 0);
  await page.locator('[data-chip="k:all"]').click(); await sleep(250);
  ok('5. under All: both folds, closed', (await fold('teams').getAttribute('open')) === null && (await fold('companies').getAttribute('open')) === null);

  // ---------------------------------- 7. a rename ----------------------------------
  d = await db(); const harbour = d.companies.find(c => /Harbour/.test(c.name));
  await S(id => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(x => x.title === 'Corporate interviews'); b.client = 'Harbour Brewing Co.'; b.clientId = id; b.clientLinkedAs = 'Harbour Brewing Co.'; b.updatedAt = Date.now(); })), harbour.id);
  await fold('companies').locator('summary').click();
  await page.locator(`.company-card[data-id="${harbour.id}"]`).getByRole('button', { name: 'Edit Harbour Brewing Co.' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="name"]').fill('Harbour Brewing'); await submit();
  const ask = page.locator('.sheet[aria-label="Change the client on bookings?"]');
  ok('7. a rename with linked bookings asks first, with how many', (await ask.count()) === 1 && /Change the client on 2 bookings to “Harbour Brewing”\?/.test(await ask.innerText()), await ask.innerText().catch(() => ''));
  await ask.getByRole('button', { name: 'Change them' }).click(); await sleep(300);
  d = await db();
  const linked = d.bookings.filter(b => b.clientId === harbour.id);
  ok('7. Change them: the text and the link follow', linked.length === 2 && linked.every(b => b.client === 'Harbour Brewing' && b.clientLinkedAs === 'Harbour Brewing'), JSON.stringify(linked.map(b => [b.client, b.clientLinkedAs])));
  await page.locator(`.company-card[data-id="${harbour.id}"]`).getByRole('button', { name: 'Edit Harbour Brewing' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="name"]').fill('Harbour Brewing Ltd'); await submit();
  await page.locator('.sheet[aria-label="Change the client on bookings?"]').getByRole('button', { name: 'Keep the old name' }).click(); await sleep(300);
  const still = await S(id => Promise.all([import('./js/store.js'), import('./js/contacts.js')]).then(([s, ct]) => s.db.bookings.filter(b => b.clientId === id).map(b => [b.client, ct.resolveClient(b).company && ct.resolveClient(b).company.name])), harbour.id);
  ok('7. Keep the old name: the text stays and the bookings still find the company', still.length === 2 && still.every(([c, co]) => c === 'Harbour Brewing' && co === 'Harbour Brewing Ltd'), JSON.stringify(still));

  // ---------------------------------- 4. deleting ----------------------------------
  await S(id => import('./js/store.js').then(s => s.remove('crewTeams', id)), team.id);
  d = await db();
  ok('4. a team deleted: its people stay, without its id', d.crew.some(p => p.name === 'Rae Both') && !d.crew.some(p => (p.crewTeams || []).includes(team.id)) && d.deleted[team.id] > 0);
  await page.locator(`.company-card[data-id="${harbour.id}"]`).getByRole('button', { name: 'Edit Harbour Brewing Ltd' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form .btn.danger').click(); await sleep(400);
  d = await db();
  const hb = d.bookings.filter(b => b.client === 'Harbour Brewing');
  ok('4. a company deleted: its people stay, without its id', d.crew.some(p => p.name === 'Ana Ruiz') && !d.crew.some(p => (p.companies || []).includes(harbour.id)) && !d.companies.some(c => c.id === harbour.id));
  ok('4. …the bookings keep their client text, and lose the link', hb.length === 2 && hb.every(b => !('clientId' in b) && !('clientLinkedAs' in b)), JSON.stringify(hb.map(b => [b.client, b.clientId])));

  // ---------------------------------- 6. no groups where they cannot be kept ----------------------------------
  await S(() => import('./js/store.js').then(s => { const mine = s.personalDb(); s.showSpace({ id: 'stub', db: mine, can: w => w !== 'groups', gate: () => true, allows: () => true, changed() {} }); }));
  await go();
  ok('6. in a team that does not allow groups: no group folds, no New crew team', await page.locator('#page .ct-groups[data-fold]').count() === 0 && !(await page.locator('#page .more-btn').evaluate(() => true).then(async () => { await page.locator('#page .more-btn').click(); const n = await page.getByRole('menuitem', { name: 'New crew team' }).count(); await page.keyboard.press('Escape'); return n; })));
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));
  const old = await S(() => import('./js/contacts.js').then(ct => ({ kept: ct.groupsKept({ crew: [] }), now: ct.groupsKept() })));
  ok('6. groupsKept() is false for a copy without the lists (an older store), true here', old.kept === false && old.now === true);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
