// Crew teams and stakeholders on a booking (Vdex 1.8.0, the owner's decisions 3 and 5).
//  1. the booking's form: "Add a crew team" ticks the team's people under Crew; unticking the team leaves them; the
//     team itself is not saved on the booking;
//  2. the booking's page: ＋ Crew team adds the people not on it yet, saying how many; a team all on it is disabled;
//  3. the Crew boxes list crew (and crew who are also clients), and a client already on the booking, who is not lost;
//  4. stakeholders 📇 From Contacts: the people at the booking's company first; the row comes linked, the job title as
//     its role;
//  5. a linked row retyped is a typed row at the save;
//  6. ＋ Save as contact on a typed row: a client contact at the booking's company, the row linked, said so; linked
//     rows and names already on Contacts have no button;
//  7. a contact's phone changed on Contacts reaches the linked row of a booking to come, not of a past one;
//  8. the crew link carries a stakeholder's name, role, phone and email only (no link ids, no client id).
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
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
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  const db = () => S(() => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.db))));
  await S(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  await S(() => window.logiGo('bookings')); await sleep(400);
  await S(() => import('./js/contacts.js'));
  let d = await db();
  const id = t => d.bookings.find(b => b.title === t).id, who = n => d.crew.find(p => p.name === n);
  const harbourId = id('Harbour Brewing brand film'), interviewsId = id('Corporate interviews');
  const brand = d.crewTeams[0], [sam, jo, mika, lee] = d.crew.slice(0, 4), ana = who('Ana Ruiz'), dee = who('Dee Okafor');
  // a second team of the two crew not on Brand film
  const docTeam = await S(([a, b]) => import('./js/store.js').then(s => { let t; s.update(D => { t = { id: 'team-doc', name: 'Doc team', notes: '', updatedAt: Date.now() }; D.crewTeams.push(t); for (const p of D.crew) if ([a, b].includes(p.id)) { p.crewTeams = [...(p.crewTeams || []), t.id]; p.updatedAt = Date.now(); } }); return t; }), [mika.id, lee.id]);
  // the booking's page, its People fold open
  const open = async x => { await S(i => window.logiGo('bookings').then(() => import('./js/pages/bookings.js')).then(m => m.openBooking(i)), x); await page.waitForSelector('.bk-detail'); await sleep(250); await page.evaluate(() => { const f = document.getElementById('bk-people'); if (f && !f.open) f.querySelector('summary').click(); }); await sleep(150); };
  const editForm = async x => { await open(x); await page.locator('.bk-detail .page-head').getByRole('button', { name: 'Edit', exact: true }).click(); await page.waitForSelector('.sheet form [data-key="client"]'); };
  const save = async () => { await page.locator('.sheet form button[type=submit]').click(); await sleep(400); };
  const field = label => page.locator('.sheet form .field', { has: page.locator(`label:text-is("${label}")`) });
  const box = (label, name) => field(label).locator('label.check', { hasText: name }).locator('input');

  // ---------------------------------- 1. the form ----------------------------------
  await editForm(interviewsId);
  ok('1. the form has "Add a crew team", with each team and how many people', /Brand film team 2 people/.test(await field('Add a crew team').innerText()) && /Doc team 2 people/.test(await field('Add a crew team').innerText()));
  await box('Add a crew team', 'Doc team').check();
  ok('1. ticking a team ticks its people under Crew', await box('Crew', mika.name).isChecked() && await box('Crew', lee.name).isChecked() && !(await box('Crew', sam.name).isChecked()));
  await box('Add a crew team', 'Doc team').uncheck();
  ok('1. unticking the team leaves them ticked', await box('Crew', mika.name).isChecked() && await box('Crew', lee.name).isChecked());
  // ---------------------------------- 3. the Crew boxes ----------------------------------
  const crewOpts = await field('Crew').locator('label.check span').evaluateAll(l => l.map(e => e.firstChild.textContent));
  ok('3. the Crew boxes are the crew, not the clients', crewOpts.includes(sam.name) && !crewOpts.includes('Ana Ruiz') && !crewOpts.includes('Dee Okafor'), crewOpts.join());
  await save();
  d = await db(); let b = d.bookings.find(x => x.id === interviewsId);
  ok('1. the people are saved, the team is not', b.crew.includes(mika.id) && b.crew.includes(lee.id) && !('_teams' in b) && !('crewTeams' in b), JSON.stringify(Object.keys(b)));

  // ---------------------------------- 2. the page ----------------------------------
  await open(interviewsId);
  await page.locator('.bk-detail .ct-add-team').click();
  const ts = page.locator('.sheet[aria-label="Add a crew team"]'); await ts.waitFor();
  ok('2. a team all on the booking is disabled, and says so', await ts.locator(`.ct-choice[data-id="${docTeam.id}"]`).isDisabled() && /all on this booking/.test(await ts.locator(`.ct-choice[data-id="${docTeam.id}"]`).innerText()));
  ok('2. …the other says how many it adds', /2 to add/.test(await ts.locator(`.ct-choice[data-id="${brand.id}"]`).innerText()));
  await ts.locator(`.ct-choice[data-id="${brand.id}"]`).click(); await sleep(300);
  d = await db(); b = d.bookings.find(x => x.id === interviewsId);
  ok('2. ＋ Crew team adds its people', b.crew.length === 4 && b.crew.includes(sam.id) && b.crew.includes(jo.id));
  ok('2. …and says how many', /2 people added from Brand film team/.test(await page.locator('.toast').last().innerText().catch(() => '')));

  // a client already on a booking's crew is listed and kept
  await S(([bid, aid]) => import('./js/store.js').then(s => s.update(D => { const x = D.bookings.find(y => y.id === bid); x.crew = [...x.crew, aid]; x.updatedAt = Date.now(); })), [interviewsId, ana.id]);
  await editForm(interviewsId);
  ok('3. a client already on the booking is listed under Crew', await box('Crew', 'Ana Ruiz').count() === 1 && await box('Crew', 'Ana Ruiz').isChecked() && await box('Crew', 'Dee Okafor').count() === 0);
  await save();
  ok('3. …and kept at the save', (await db()).bookings.find(x => x.id === interviewsId).crew.includes(ana.id));

  // ---------------------------------- 4. stakeholders from Contacts ----------------------------------
  await editForm(harbourId);
  await page.locator('.sheet form').getByRole('button', { name: '📇 From Contacts' }).last().click();
  const ps = page.locator('.sheet[aria-label="Add a client contact"]'); await ps.waitFor();
  const heads = await ps.locator('h4').allInnerTexts();
  ok('4. the people at the booking\'s company come first', heads.join() === 'At Harbour Brewing Co.,Other clients' && (await ps.locator('.ct-choose-group').first().innerText()).includes('Ana Ruiz'), heads.join());
  await ps.locator(`.ct-choice[data-id="${dee.id}"]`).click(); await sleep(200);
  const rows = page.locator('.sheet form .row-edit');
  ok('4. the row is filled in, the job title as its role', (await rows.last().locator('input').nth(0).inputValue()) === 'Dee Okafor' && (await rows.last().locator('input').nth(1).inputValue()) === 'Comms');
  await save();
  d = await db(); b = d.bookings.find(x => x.id === harbourId);
  let row = b.stakeholders.find(s => s.name === 'Dee Okafor');
  ok('4. …and saved linked to her', row && row.contactId === dee.id && row.linkedAs === 'Dee Okafor', JSON.stringify(row));

  // ---------------------------------- 5. retyped ----------------------------------
  await editForm(harbourId);
  await rows.nth(2).locator('input').nth(0).fill('Dee O.');
  await save();
  row = (await db()).bookings.find(x => x.id === harbourId).stakeholders[2];
  ok('5. a linked row retyped is a typed row', row.name === 'Dee O.' && !('contactId' in row) && !('linkedAs' in row), JSON.stringify(row));

  // ---------------------------------- 6. ＋ Save as contact ----------------------------------
  await open(harbourId);
  const st = page.locator('#bk-stakeholders');
  ok('6. a linked row shows 📇 and no button', (await st.locator('.card').nth(0).locator('.ct-linked').count()) === 1 && (await st.locator('.card').nth(0).locator('.ct-save-row').count()) === 0);
  const tomBtn = st.getByRole('button', { name: 'Save Tom Hale as a client contact' });
  ok('6. a typed row has ＋ Save as contact', (await tomBtn.innerText()) === '＋ Save as contact');
  await tomBtn.click(); await sleep(300);
  d = await db(); const tom = who('Tom Hale'); b = d.bookings.find(x => x.id === harbourId);
  ok('6. a client contact at the booking\'s company, the role as job title', tom && tom.kind === 'client' && tom.jobTitle === 'Head brewer' && tom.companies.join() === d.companies[0].id, JSON.stringify(tom));
  ok('6. …the row linked', b.stakeholders[1].contactId === tom.id && b.stakeholders[1].linkedAs === 'Tom Hale');
  ok('6. …and said so', /Tom Hale is in your Contacts, at Harbour Brewing Co\./.test(await page.locator('.toast').last().innerText().catch(() => '')));
  ok('6. no button once linked', await st.getByRole('button', { name: 'Save Tom Hale as a client contact' }).count() === 0);

  // ---------------------------------- 7. details flow into rows to come ----------------------------------
  const pastId = await S(aid => import('./js/store.js').then(s => { const id = 'past-ana'; s.upsert('bookings', { id, title: 'Old job', client: 'Harbour Brewing Co.', date: '2020-01-02', status: 'Delivered', stakeholders: [{ name: 'Ana Ruiz', role: 'Marketing lead', phone: '+1 555 0199', contactId: aid, linkedAs: 'Ana Ruiz' }], crew: [], gear: [] }); return id; }), ana.id);
  await S(() => window.logiGo('crew')); await sleep(400);
  await page.locator(`.crew-card[data-id="${ana.id}"]`).getByRole('button', { name: 'Edit Ana Ruiz' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="phone"]').fill('+1 555 0100');
  await page.locator('.sheet form [data-key="jobTitle"]').fill('Brand director');
  await save();
  d = await db();
  const up = d.bookings.find(x => x.id === harbourId).stakeholders[0], past = d.bookings.find(x => x.id === pastId).stakeholders[0];
  ok('7. the row on a booking to come follows her new phone and job title', up.phone === '+1 555 0100' && up.role === 'Brand director' && up.contactId === ana.id, JSON.stringify(up));
  ok('7. …the row on a past booking stays as it was', past.phone === '+1 555 0199' && past.role === 'Marketing lead');

  // ---------------------------------- 8. the crew link ----------------------------------
  const snap = await S(bid => Promise.all([import('./js/store.js'), import('./js/crew-link.js')]).then(([s, cl]) => cl.crewSnapshot(s.db.bookings.find(b => b.id === bid), { contacts: true, client: true, crew: true })), harbourId);
  const flat = JSON.stringify(snap);
  ok('8. the crew link carries no link ids', !/contactId|linkedAs|clientId|clientLinkedAs|billingAddress|taxNumber/.test(flat) && (snap.contacts || []).length >= 2, flat.slice(0, 200));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
