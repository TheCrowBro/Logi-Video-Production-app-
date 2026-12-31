// Contacts (Vdex 1.8.0), after the review:
//  1. saving a company or a crew team changes only the people its form offered: a client made crew keeps their company,
//     and a crew member made a client keeps their crew team, hidden, so made the other kind again they are back in it;
//  2. a stakeholder row the link brought, linked to a client contact here, stays linked when the link updates the
//     booking; a contact renamed on Contacts does not rename the row the link brought (the link would bring the old
//     name back beside it);
//  3. two client contacts of one name: neither "From your bookings" nor the booking's page offers to save a third;
//  4. the Contacts page draws quickly with a few hundred clients, companies and bookings (each booking is resolved once
//     a draw, not once per card), under Clients and at each letter typed in its search;
//  5. the focus stays on the page: after ＋ Save as contact (the row's name) and after ＋ Company under "From your
//     bookings" (the next row's button), on the page and in the sheet of them all;
//  6. on a phone, a "From your bookings" row keeps its name on one line, the buttons under it; the group folds show a
//     chevron; the Client box's offer is no live region (it changes with each letter typed);
//  7. the search counts a crew team's crew, as its card does.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (viewport = { width: 1280, height: 900 }) => {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
    return { ctx, page };
  };
  const { ctx, page } = await newPage();
  const S = (fn, arg) => page.evaluate(fn, arg);
  const db = () => S(() => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.db))));
  const go = async () => { await S(() => window.logiGo('crew')); await sleep(400); };
  const submit = async () => { await page.locator('.sheet form button[type=submit]').click(); await sleep(400); };
  // a new name asks about the bookings that name the contact as their client, if there are any, in the same breath as the save
  const keepOld = async () => { const b = page.locator('.sheet').getByRole('button', { name: 'Keep the old name' }); if (await b.count()) await b.click(); await sleep(200); };
  const who = (d, n) => d.crew.find(p => p.name === n);
  const active = () => S(() => { const a = document.activeElement; return a ? (a.getAttribute('aria-label') || a.textContent || a.tagName).trim().slice(0, 80) + '|' + a.tagName : ''; });

  // ---------------------------------- 1. groups keep their hidden members ----------------------------------
  let d = await db();
  const harbour = d.companies.find(c => /Harbour/.test(c.name)), team = d.crewTeams[0], ana = who(d, 'Ana Ruiz'), sam = d.crew.find(p => (p.crewTeams || []).includes(team.id));
  ok('1. the sample: Ana is at Harbour, and a crew member is in the team', (ana.companies || []).includes(harbour.id) && !!sam);
  await S(([a, s]) => import('./js/store.js').then(st => st.update(D => { D.crew.find(p => p.id === a).kind = 'crew'; const x = D.crew.find(p => p.id === s); x.kind = 'client'; })), [ana.id, sam.id]);
  await go();
  await S(() => import('./js/contacts.js').then(CT => CT.editCompany(CT.companies().find(c => /Harbour/.test(c.name)))));
  await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="phone"]').fill('+1 555 0177'); await submit();
  await S(t => import('./js/contacts.js').then(CT => CT.editTeam(CT.teams().find(x => x.id === t))), team.id);
  await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="notes"]').fill('Notes changed'); await submit();
  d = await db();
  ok('1. a client made crew keeps the company when the company is saved', (who(d, 'Ana Ruiz').companies || []).includes(harbour.id), JSON.stringify(who(d, 'Ana Ruiz')));
  ok('1. a crew member made a client keeps the crew team when the team is saved', (d.crew.find(p => p.id === sam.id).crewTeams || []).includes(team.id), JSON.stringify(d.crew.find(p => p.id === sam.id)));
  ok('1. …and the saves went through', d.companies.find(c => c.id === harbour.id).phone === '+1 555 0177' && d.crewTeams.find(t => t.id === team.id).notes === 'Notes changed');
  // ---------------------------------- 7. the search counts the team's crew ----------------------------------
  const sub = await S(t => import('./js/search.js').then(m => m.buildIndex().entries.find(e => e.kind === 'team' && e.id === t)), team.id);
  const crewIn = d.crew.filter(p => (p.crewTeams || []).includes(team.id) && p.kind !== 'client').length, held = d.crew.filter(p => (p.crewTeams || []).includes(team.id)).length;
  ok('7. the search counts the team’s crew, as its card does (not a client who keeps the team hidden)', held === crewIn + 1 && !!sub && JSON.stringify(sub).includes(`Crew team · ${crewIn === 1 ? '1 person' : crewIn + ' people'}`), `${held}/${crewIn} ` + JSON.stringify(sub).slice(0, 300));
  // put them back
  await S(([a, s]) => import('./js/store.js').then(st => st.update(D => { D.crew.find(p => p.id === a).kind = 'client'; delete D.crew.find(p => p.id === s).kind; })), [ana.id, sam.id]);

  // ---------------------------------- 2. rows a link brought ----------------------------------
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const pack = o => S(x => import('./js/link-pack.js').then(m => m.pack(x)), o);
  const snap = (made, contacts) => ({ v: 1, kind: 'crew', ref: 'REF-CT1', made, title: 'Link film', date: day(12), start: '09:00', end: '17:00', client: 'Northwind Ltd', by: { name: 'Pat Producer' }, contacts });
  const apply = l => S(async l => { const sd = await import('./js/share-data.js'), si = await import('./js/share-import.js'); return !!si.applyBooking(await sd.readShared('#' + l)); }, l);
  const linkRows = async () => (await db()).bookings.find(b => b.shared && b.shared.ref === 'REF-CT1').stakeholders;
  await apply(await pack(snap(Date.now(), [{ name: 'Ana Ruiz', role: 'Marketing', phone: '+1 555 0142', email: '' }, { name: 'Kit Moss', role: 'Producer’s PA', phone: '', email: '' }])));
  // linked here to Ana, as a pick from Contacts does
  await S(a => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(x => x.shared && x.shared.ref === 'REF-CT1'); b.stakeholders = b.stakeholders.map(r => (r.name === 'Ana Ruiz' ? { ...r, contactId: a, linkedAs: r.name } : r)); b.updatedAt = Date.now(); })), ana.id);
  await apply(await pack(snap(Date.now() + 1000, [{ name: 'Ana Ruiz', role: 'Marketing lead', phone: '+1 555 0143', email: '' }, { name: 'Kit Moss', role: 'Producer’s PA', phone: '', email: '' }])));
  let rows = await linkRows(), anaRow = rows.find(r => r.name === 'Ana Ruiz');
  ok('2. the link updates the row, and it stays linked to Ana', anaRow && anaRow.role === 'Marketing lead' && anaRow.contactId === ana.id && anaRow.linkedAs === 'Ana Ruiz', JSON.stringify(rows));
  ok('2. …a row that was not linked stays unlinked', !('contactId' in rows.find(r => r.name === 'Kit Moss')));
  // renamed on Contacts: the row the link brought keeps the link's name (and gets the new phone)
  await go();
  await page.locator(`.crew-card[data-id="${ana.id}"]`).getByRole('button', { name: 'Edit Ana Ruiz' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="name"]').fill('Ana Ruiz-Lopez');
  await page.locator('.sheet form [data-key="phone"]').fill('+1 555 0188');
  await submit();
  await keepOld();
  rows = await linkRows(); anaRow = rows.find(r => r.contactId === ana.id);
  ok('2. a contact renamed on Contacts does not rename the row a link brought; the phone still flows', anaRow && anaRow.name === 'Ana Ruiz' && anaRow.linkedAs === 'Ana Ruiz' && anaRow.phone === '+1 555 0188', JSON.stringify(rows));
  await apply(await pack(snap(Date.now() + 2000, [{ name: 'Ana Ruiz', role: 'Marketing lead', phone: '+1 555 0143', email: '' }])));
  rows = await linkRows();
  ok('2. …so the link\'s next update brings no second Ana, and the row stays linked', rows.filter(r => /Ana Ruiz/.test(r.name)).length === 1 && rows.find(r => /Ana Ruiz/.test(r.name)).contactId === ana.id, JSON.stringify(rows));
  // a row added by hand (no link) is still renamed
  const handId = await S(a => import('./js/store.js').then(s => { const id = 'hand-ana'; s.upsert('bookings', { id, title: 'Hand job', client: 'Someone', date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10), status: 'Confirmed', stakeholders: [{ name: 'Ana Ruiz-Lopez', role: '', phone: '', contactId: a, linkedAs: 'Ana Ruiz-Lopez' }], crew: [], gear: [] }); return id; }), ana.id);
  await page.locator(`.crew-card[data-id="${ana.id}"]`).getByRole('button', { name: 'Edit Ana Ruiz-Lopez' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="name"]').fill('Ana Ruiz'); await submit();
  await keepOld();
  d = await db();
  ok('2. a row added by hand still follows the rename', d.bookings.find(b => b.id === handId).stakeholders[0].name === 'Ana Ruiz', JSON.stringify(d.bookings.find(b => b.id === handId).stakeholders));

  // ---------------------------------- 3. two of one name ----------------------------------
  const twinsBooking = await S(() => import('./js/store.js').then(s => { s.update(D => { D.crew.push({ id: 'sam1', kind: 'client', name: 'Sam Lee', updatedAt: Date.now() }, { id: 'sam2', kind: 'client', name: 'sam lee', updatedAt: Date.now() }); D.bookings.push({ id: 'twin-b', title: 'Twin job', client: 'Sam Lee', date: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), status: 'Confirmed', crew: [], gear: [], updatedAt: Date.now() }); }); return 'twin-b'; }));
  const offered = await S(() => import('./js/contacts.js').then(CT => CT.unsavedClients().map(r => r.name)));
  ok('3. a name two client contacts share is not in "From your bookings"', !offered.includes('Sam Lee'), offered.join());
  await S(i => window.logiGo('bookings').then(() => import('./js/pages/bookings.js')).then(m => m.openBooking(i)), twinsBooking); await page.waitForSelector('.bk-detail'); await sleep(300);
  ok('3. …and the booking\'s page offers no ＋ Save to Contacts for it', await page.locator('.bk-detail .ct-save-client').count() === 0 && /Sam Lee/.test(await page.locator('.bk-detail .hero').innerText()));

  // ---------------------------------- 5. focus after ＋ Save as contact ----------------------------------
  d = await db();
  const brandFilm = d.bookings.find(b => b.title === 'Harbour Brewing brand film').id;
  await S(i => window.logiGo('bookings').then(() => import('./js/pages/bookings.js')).then(m => m.openBooking(i)), brandFilm); await page.waitForSelector('.bk-detail'); await sleep(250);
  await page.evaluate(() => { const f = document.getElementById('bk-people'); if (f && !f.open) f.querySelector('summary').click(); }); await sleep(150);
  const tom = page.getByRole('button', { name: 'Save Tom Hale as a client contact' });
  await tom.focus(); await page.keyboard.press('Enter'); await sleep(500);
  const afterSave = await S(() => { const a = document.activeElement; return { tag: a.tagName, text: a.textContent, row: !!a.closest('#bk-stakeholders') }; });
  ok('5. after ＋ Save as contact the focus is on that row\'s name, not the page', afterSave.tag !== 'BODY' && afterSave.row && /Tom Hale/.test(afterSave.text), JSON.stringify(afterSave));

  // ---------------------------------- 5. focus after ＋ Company ----------------------------------
  await S(() => import('./js/store.js').then(s => s.update(D => { for (const [i, n] of ['Acme Films', 'Birch & Co', 'Cobalt Media'].entries()) D.bookings.push({ id: 'ub' + i, title: 'Job ' + i, client: n, date: '2026-01-0' + (i + 1), status: 'Delivered', crew: [], gear: [], updatedAt: Date.now() }); })));
  await go();
  await page.locator('[data-chip="k:client"]').click(); await sleep(250);
  const firstRows = await page.locator('.ct-from-bookings .ct-unsaved').evaluateAll(l => l.map(e => e.dataset.name));
  const first = firstRows[0], second = firstRows[1];
  await page.getByRole('button', { name: `Save ${first} as a company` }).focus(); await page.keyboard.press('Enter'); await sleep(400);
  ok('5. after ＋ Company the focus is on the next row\'s first button', (await active()) === `Save ${second} as a company|BUTTON`, await active());
  // in the sheet of them all
  await S(() => import('./js/contacts.js').then(CT => CT.allUnsaved())); await page.waitForSelector('.ct-from-all'); await sleep(150);
  const sheetRows = await page.locator('.ct-from-all .ct-unsaved').evaluateAll(l => l.map(e => e.dataset.name));
  await page.locator('.ct-from-all').getByRole('button', { name: `Save ${sheetRows[0]} as a client` }).focus(); await page.keyboard.press('Enter'); await sleep(400);
  const inSheet = await active();
  ok('5. …and in the sheet of them all, on the next row\'s button', sheetRows.length > 1 ? inSheet === `Save ${sheetRows[1]} as a company|BUTTON` : /Close/.test(inSheet), inSheet);
  // save all the rest in the sheet: the focus ends on the sheet's Close
  for (let i = 0; i < 20 && await page.locator('.ct-from-all .ct-unsaved').count(); i++) { await page.keyboard.press('Enter'); await sleep(250); }
  ok('5. …the list emptied, the focus is on the sheet\'s Close', /^Close\|BUTTON$/.test(await active()), await active());
  await page.keyboard.press('Escape'); await sleep(200);

  // ---------------------------------- 6. the Client box's offer ----------------------------------
  await S(() => window.logiGo('bookings')); await sleep(300);
  await S(() => import('./js/pages/bookings.js').then(m => m.newBookingFrom({ date: '2027-03-04' }))); await page.waitForSelector('.sheet form [data-key="client"]');
  await page.locator('.sheet form [data-key="client"]').fill('Zephyr Pictures'); await sleep(150);
  const offer = await S(() => { const o = document.querySelector('.client-offer'); return o ? { shown: !o.hidden, role: o.getAttribute('role'), live: o.getAttribute('aria-live'), inLive: !!o.closest('[role=status],[aria-live]') } : null; });
  ok('6. the Client box\'s offer is shown, and is no live region', offer && offer.shown && !offer.role && !offer.live && !offer.inLive, JSON.stringify(offer));
  await page.keyboard.press('Escape'); await sleep(200);
  await page.locator('.sheet').getByRole('button', { name: /Discard|Leave|Close without saving/ }).click({ timeout: 1000 }).catch(() => {});

  // ---------------------------------- 4. a few hundred clients, companies and bookings ----------------------------------
  await S(() => import('./js/store.js').then(s => s.update(D => {
    const now = Date.now(), day = n => new Date(now + n * 864e5).toISOString().slice(0, 10);
    for (let i = 0; i < 40; i++) D.companies.push({ id: 'pc' + i, name: `Perf Company ${i} & Sons`, updatedAt: now });
    for (let i = 0; i < 200; i++) D.crew.push({ id: 'pp' + i, kind: i % 5 ? 'client' : 'both', name: `Perf Client Número ${i}`, jobTitle: 'Producer', companies: ['pc' + (i % 40)], updatedAt: now });
    for (let i = 0; i < 500; i++) D.bookings.push({ id: 'pb' + i, title: 'Perf job ' + i, client: i % 3 ? `Perf Client Número ${i % 200}` : `perf company ${i % 40} and sons`, date: day((i % 90) - 30), status: 'Confirmed', crew: [], gear: [], stakeholders: [{ name: 'Someone ' + i, role: '' }], updatedAt: now });
  })));
  await go();
  const timeIt = (fn, arg) => S(([f, a]) => { const t = performance.now(); new Function('a', f)(a); return performance.now() - t; }, [fn, arg]);
  await page.locator('[data-chip="k:all"]').click(); await sleep(200);
  const tClients = await timeIt('document.querySelector(\'[data-chip="k:client"]\').click()');
  const tAll = await timeIt('document.querySelector(\'[data-chip="k:all"]\').click()');
  const tKey = await timeIt('const i = document.querySelector(\'#page .search\'); i.value = "Perf"; i.dispatchEvent(new Event("input", { bubbles: true }))');
  ok('4. with 200 clients, 40 companies and 500 bookings, Contacts draws under Clients, All and at a search keystroke in well under a second each', tClients < 800 && tAll < 800 && tKey < 800, `${tClients.toFixed(0)} ms, ${tAll.toFixed(0)} ms, ${tKey.toFixed(0)} ms`);
  const onCard = await page.locator('.crew-card[data-id="pp7"] .ct-client-on').textContent().catch(() => '');
  ok('4. …and a client\'s card still lists the bookings they are client on', /Client on:/.test(onCard), onCard);
  const fromIdx = await S(() => import('./js/contacts.js').then(CT => { return ['pp7', 'pp0', 'pp123'].map(id => { const per = CT.clientBookings({ id, companies: ['pc' + (Number(id.slice(2)) % 40)] }); return per.length; }); }));
  ok('4. …each client\'s bookings counted once (their own and their company\'s)', fromIdx.every(n => n > 0), fromIdx.join());
  await ctx.close();

  // ---------------------------------- 6. at phone width ----------------------------------
  const P = await newPage({ width: 390, height: 844 });
  await P.page.evaluate(() => window.logiGo('crew')); await sleep(400);
  const chevron = await P.page.evaluate(() => [...document.querySelectorAll('.ct-groups > summary')].map(s => getComputedStyle(s, '::after').content));
  ok('6. the group folds show a chevron', chevron.length >= 2 && chevron.every(c => c === '"›"'), chevron.join());
  await P.page.locator('[data-chip="k:client"]').click(); await sleep(250);
  const shape = await P.page.evaluate(() => { const r = document.querySelector('.ct-from-bookings .ct-unsaved'); if (!r) return null; const name = r.querySelector('strong').getBoundingClientRect(), btn = r.querySelector('button').getBoundingClientRect(); return { nameH: name.height, line: parseFloat(getComputedStyle(r.querySelector('strong')).lineHeight) || 20, below: btn.top >= name.bottom - 1 }; });
  ok('6. on a phone a "From your bookings" row keeps its name on one line, the buttons under it', shape && shape.below && shape.nameH < shape.line * 1.6, JSON.stringify(shape));
  await P.ctx.close();

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + e.message); process.exit(1); });
