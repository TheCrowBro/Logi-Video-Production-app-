// Contacts in the team version (Vdex for Organisations; the owner's decision 6), what this branch can do of it:
//  1. split('crew') moves a client's billing address and tax number into the client part with their kind (the clients
//     key, never the Money key: work/org, contacts design §16), the rate into the money part, and join() puts them back;
//     found in the core, they are dropped and named;
//  2. the shapes: cmoney takes the rate and nothing else (no billing details); crew takes kind, job title and the two id
//     lists; a booking takes its client link and a stakeholder row's contact link;
//  3. in a shown team whose can() does not answer 'clients': clientsShown() is false; Contacts lists no pure client, no
//     kind row, no client fields or badge, and someone who is crew and client shows as crew; their form has no kind,
//     job title, company or billing boxes, and saving it keeps what they hold;
//  4. can('clients') yes and can('money') no: clients are shown, their billing boxes and lines are not;
//  5. groupsShown() is false in a team unless can('groups') says yes; on one's own Vdex it is true.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);

  // ---------------------------------- 1, 2. split and shapes ----------------------------------
  const r = await S(async () => {
    const [sp, sh] = await Promise.all([import('./js/org/split.js'), import('./js/org/shape.js')]);
    const rec = { id: 'p1', name: 'Ana Ruiz', kind: 'both', jobTitle: 'Lead', companies: ['co1'], crewTeams: [], billingAddress: '12 Dock Road\nPortside', taxNumber: 'GB1', rate: 300, rateUnit: 'day', updatedAt: 5 };
    const p = sp.split('crew', rec), back = sp.join('crew', p.core, p.money, p.client), planted = sp.join('crew', { ...p.core, taxNumber: 'X' }, p.money);
    return {
      core: p.core, money: p.money, client: p.client, back: back.record, planted: planted.dropped,
      cm: sh.check('cmoney', p.money).ok, cmBad: sh.check('cmoney', { ...p.money, other: 1 }).ok, cmBill: sh.check('cmoney', { ...p.money, billingAddress: 'x' }).ok, cliOk: sh.check('cli', p.client).ok, crewOk: sh.check('crew', p.core).ok,
      crewBad: sh.check('crew', { ...p.core, companies: 'co1' }).ok,
      bk: sh.check('booking', { id: 'b', date: '2026-12-01', client: 'Harbour', clientId: 'co1', clientLinkedAs: 'Harbour', stakeholders: [{ name: 'Ana', contactId: 'p1', linkedAs: 'Ana' }] }).ok,
      bkNull: sh.check('booking', { id: 'b', date: '2026-12-01', clientId: null }).ok,
      bkBad: sh.check('booking', { id: 'b', date: '2026-12-01', clientId: 5 }).ok,
    };
  });
  ok('1. split: the billing address and tax number go to the client part with the kind (the clients key), the rate to the money part', r.client.billingAddress === '12 Dock Road\nPortside' && r.client.taxNumber === 'GB1' && r.client.kind === 'both' && r.money.rate === 300 && !('billingAddress' in r.money) && !('taxNumber' in r.money) && !('billingAddress' in r.core) && !('taxNumber' in r.core) && !('kind' in r.core), JSON.stringify([r.core, r.client, r.money]));
  ok('1. join puts them back', r.back.billingAddress === '12 Dock Road\nPortside' && r.back.taxNumber === 'GB1' && r.back.kind === 'both' && r.back.jobTitle === 'Lead');
  ok('1. a tax number planted in the core is dropped and named', r.planted.includes('taxNumber'), JSON.stringify(r.planted));
  ok('2. cmoney takes the rate and nothing unknown, never the billing details; the client part takes them', r.cm && !r.cmBad && !r.cmBill && r.cliOk);
  ok('2. crew takes kind, job title, companies and crew teams (as id lists)', r.crewOk && !r.crewBad);
  ok('2. a booking takes its client link and a row\'s contact link', r.bk && r.bkNull && !r.bkBad);

  // ---------------------------------- 3. a team that does not show clients ----------------------------------
  await S(() => import('./js/store.js').then(s => { s.loadSample(); s.upsert('crew', { name: 'Rae Both', kind: 'both', role: 'Director', jobTitle: 'Creative director', billingAddress: '9 Lane', taxNumber: 'GB9', rate: 500, rateUnit: 'day' }); }));
  const stub = can => S(c => import('./js/store.js').then(s => { const mine = s.personalDb(); s.showSpace({ id: 'stub', db: mine, can: w => !!c[w], gate: () => true, allows: () => true, changed() {} }); }), can);
  await stub({ crew: true, money: true });
  const shown = await S(() => import('./js/contacts.js').then(ct => ({ clients: ct.clientsShown(), groups: ct.groupsShown(), money: ct.moneyShown() })));
  ok('3. in a team that does not answer clients: clientsShown() and groupsShown() are false', !shown.clients && !shown.groups && shown.money, JSON.stringify(shown));
  await S(() => window.logiGo('crew')); await sleep(400);
  const names = await page.locator('#page .crew-card strong').allInnerTexts();
  ok('3. Contacts lists no pure client', !names.includes('Ana Ruiz') && !names.includes('Dee Okafor') && names.includes('Sam Rivera'), names.join());
  ok('3. …no kind row, no group folds, no badge', await page.locator('#page .chips.by-kind, #page .ct-groups, #page .crew-card .pill').count() === 0);
  const rae = page.locator('.crew-card', { hasText: 'Rae Both' });
  ok('3. someone who is crew and client shows as crew: role and rate, no client line', /Director · \$500\/day/.test(await rae.innerText()) && !/Creative director|9 Lane/.test(await rae.innerText()), await rae.innerText());
  await rae.getByRole('button', { name: 'Edit Rae Both' }).click(); await page.waitForSelector('.sheet form');
  let keys = await page.locator('.sheet form [data-key]').evaluateAll(l => l.map(e => e.dataset.key));
  ok('3. their form has no kind, job title, company or billing boxes', !['kind', 'jobTitle', 'company', 'billingAddress', 'taxNumber'].some(k => keys.includes(k)) && keys.includes('rate'), keys.join());
  await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  let rec = await S(() => import('./js/store.js').then(s => s.db.crew.find(p => p.name === 'Rae Both')));
  ok('3. saving keeps their kind, job title and billing details', rec.kind === 'both' && rec.jobTitle === 'Creative director' && rec.billingAddress === '9 Lane' && rec.taxNumber === 'GB9', JSON.stringify(rec));

  // ---------------------------------- 4. clients yes, money no ----------------------------------
  await stub({ crew: true, clients: true });
  await S(() => window.logiGo('crew')); await sleep(400);
  const n2 = await page.locator('#page .crew-card strong').allInnerTexts();
  ok('4. can(clients) without money: the clients are shown', n2.includes('Ana Ruiz'), n2.join());
  ok('4. …but no billing lines', await page.locator('#page .ct-billing, #page .ct-tax').count() === 0 && !/9 Lane/.test(await page.locator('#page').innerText()));
  await page.locator('.crew-card', { hasText: 'Rae Both' }).getByRole('button', { name: 'Edit Rae Both' }).click(); await page.waitForSelector('.sheet form');
  keys = await page.locator('.sheet form [data-key]').evaluateAll(l => l.map(e => e.dataset.key));
  ok('4. …and no billing or rate boxes, while kind and job title are there', !['billingAddress', 'taxNumber', 'rate'].some(k => keys.includes(k)) && keys.includes('kind') && keys.includes('jobTitle'), keys.join());
  await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  rec = await S(() => import('./js/store.js').then(s => s.db.crew.find(p => p.name === 'Rae Both')));
  ok('4. a save keeps the billing details and the rate', rec.billingAddress === '9 Lane' && rec.taxNumber === 'GB9' && rec.rate === 500, JSON.stringify(rec));

  // ---------------------------------- 5. groups ----------------------------------
  await stub({ crew: true, clients: true, groups: true });
  const g = await S(() => import('./js/contacts.js').then(ct => ct.groupsShown()));
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));
  const own = await S(() => import('./js/contacts.js').then(ct => ct.groupsShown() && ct.clientsShown()));
  ok('5. groupsShown() in a team only with can(groups); on one\'s own Vdex always', g === true && own === true);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
