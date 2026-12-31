// A crew member's emergency contact (Vdex 1.7.6, what the owner asked for on 7 December 2026): who to call if
// something happens to someone on a job. It is the producer's and that person's alone:
//  1. the Crew form has Emergency contact and Emergency phone (a tel box) after Email; both save, and stay after a reload;
//  2. the card shows "Emergency: <name>" as a button of its own, a full row under Call, Text and Email, that calls the
//     emergency phone (named for a screen reader); a phone alone is "Emergency contact"; a name with no phone is a line;
//     a card with neither shows nothing of it;
//  3. on a booking's People, a crew row with an emergency phone has a small emergency call link, named for a screen reader;
//     a row without one has none;
//  4. it is NOT on the call sheet (its text, its print document, the data the PDF is drawn from), NOT in the crew
//     link (the snapshot, the cleaned booking share, the crew page it opens), NOT in a contact card or its vCard,
//     NOT in a calendar event, and NOT in what a team is sent (js/org/split.js leaves it out of what is sealed and
//     drops it from what is read); it IS in the app's own backup (exportJSON), which is the user's own data;
//  5. a contact card added to Crew invents no emergency contact, and updating a person from one keeps theirs;
//  6. the search finds a person by their emergency contact's name, on this device;
//  7. an edit of another box keeps it, and a backup restored (replaceAll) brings it back.
const { chromium } = require('playwright');
const { acceptTerms, openTwirl } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const SECRET = 'Robin Quill, sister', PHONE = '+1 555 0911', DIGITS = '5550911';
const leaks = t => { const s = String(t); return s.includes('Robin Quill') || s.replace(/\D/g, '').includes(DIGITS) || /emergencyName|emergencyPhone/.test(s); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample()));
  const card = name => page.locator('.crew-card', { hasText: name });

  // ---------------------------------- 1. the form ----------------------------------
  await page.evaluate(() => window.logiGo('crew')); await sleep(400);
  await page.getByRole('button', { name: '+ Add' }).click(); await page.waitForSelector('.sheet form');
  // The fields shown for crew: a client's billing boxes sit between them, hidden until the form is for a client.
  const keys = await page.locator('.sheet form [data-key]').evaluateAll(l => l.filter(e => e.closest('[hidden]') === null && e.offsetParent !== null).map(e => e.dataset.key));
  const iEmail = keys.indexOf('email');
  ok('1. the crew form has Emergency contact and Emergency phone, straight after Email', keys[iEmail + 1] === 'emergencyName' && keys[iEmail + 2] === 'emergencyPhone', keys.join(','));
  const nameBox = page.locator('.sheet form [data-key="emergencyName"]'), phoneBox = page.locator('.sheet form [data-key="emergencyPhone"]');
  ok('1. …labelled, with a placeholder that shows what goes in, and the phone is a tel box', await page.getByLabel('Emergency contact').count() === 1 && /Name and relationship/.test(await nameBox.getAttribute('placeholder')) && (await phoneBox.getAttribute('type')) === 'tel');
  await page.locator('.sheet form input[data-key="name"]').fill('Avery Stone');
  await nameBox.fill(SECRET); await phoneBox.fill(PHONE);
  await page.locator('.sheet form button[type=submit]').click(); await sleep(400);
  await page.getByRole('button', { name: '+ Add' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form input[data-key="name"]').fill('Blake Plain'); await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  await page.getByRole('button', { name: '+ Add' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form input[data-key="name"]').fill('Casey Phoneonly'); await page.locator('.sheet form [data-key="emergencyPhone"]').fill('+1 555 0922'); await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn');
  const saved = await page.evaluate(() => import('./js/store.js').then(s => s.db.crew.find(c => c.name === 'Avery Stone')));
  ok('1. both are saved, and are there after a reload', saved && saved.emergencyName === 'Robin Quill, sister' && saved.emergencyPhone === '+1 555 0911', JSON.stringify(saved && { n: saved.emergencyName, p: saved.emergencyPhone }));
  await page.evaluate(() => window.logiGo('crew')); await sleep(400);
  await card('Avery Stone').getByRole('button', { name: 'Edit Avery Stone' }).click(); await page.waitForSelector('.sheet form');
  ok('1. …and the form shows them again when the card is edited', (await page.locator('.sheet form [data-key="emergencyName"]').inputValue()) === SECRET && (await page.locator('.sheet form [data-key="emergencyPhone"]').inputValue()) === PHONE);
  await page.keyboard.press('Escape'); await sleep(300);

  // ---------------------------------- 2. the card ----------------------------------
  const sos = card('Avery Stone').locator('.crew-emergency');
  ok('2. the card shows the emergency contact as a button of its own: Emergency: <name>', (await sos.count()) === 1 && (await sos.evaluate(e => e.tagName)) === 'A' && (await sos.innerText()).includes('Emergency: Robin Quill, sister'), await sos.innerText().catch(() => ''));
  ok('2. …which calls the emergency phone, named for a screen reader', /^tel:\+15550911$/.test(await sos.getAttribute('href')) && (await sos.getAttribute('aria-label')) === 'Call Avery Stone’s emergency contact, Robin Quill, sister', `${await sos.getAttribute('href')} / ${await sos.getAttribute('aria-label')}`);
  // On a card with Call, Text and Email (as on a phone), the emergency button is a full row under them, as tall as they are.
  await page.evaluate(() => import('./js/store.js').then(s => { const c = s.db.crew.find(x => x.name === 'Avery Stone'); s.upsert('crew', { ...c, phone: '+1 555 0100', email: 'avery@example.com' }); }));
  await sleep(400);
  const fit = await card('Avery Stone').evaluate(el => { const row = el.querySelector('.actions'), e = row.querySelector('.crew-emergency'), call = [...row.querySelectorAll('a')].find(a => a.textContent.includes('Call')); const r = e.getBoundingClientRect(), rr = row.getBoundingClientRect(), c = call.getBoundingClientRect(); return { full: Math.abs(r.width - rr.width) < 2, below: r.top >= c.bottom - 1, same: Math.abs(r.height - c.height) < 2 }; });
  ok('2. …a full row under Call, Text and Email, the same height as they are', fit.full && fit.below && fit.same, JSON.stringify(fit));
  const only = card('Casey Phoneonly').locator('.crew-emergency');
  ok('2. a phone alone shows a "Emergency contact" button that calls it', (await only.count()) === 1 && (await only.innerText()).includes('Emergency contact') && (await only.getAttribute('href')) === 'tel:+15550922');
  await page.evaluate(() => import('./js/store.js').then(s => s.upsert('crew', { name: 'Dana Nameonly', emergencyName: 'Lee Nameonly, father' })));
  await sleep(400);
  const nameOnly = card('Dana Nameonly').locator('.crew-emergency');
  ok('2. a name with no phone is a line, not a button: "Emergency contact: <name> (no phone)"', (await nameOnly.count()) === 1 && (await nameOnly.evaluate(e => e.tagName)) === 'DIV' && (await nameOnly.innerText()).includes('Emergency contact: Lee Nameonly, father (no phone)'), await nameOnly.innerText().catch(() => ''));
  ok('2. a card with no emergency contact shows nothing of it', (await card('Blake Plain').locator('.crew-emergency').count()) === 0 && !(await card('Blake Plain').innerText()).includes('Emergency'));
  ok('2. the card\'s own Call button still calls the person, not the emergency contact', (await card('Avery Stone').locator('.actions a', { hasText: 'Call' }).getAttribute('href')) === 'tel:+15550100');

  // ---------------------------------- 3. a booking's People ----------------------------------
  const ids = await page.evaluate(() => import('./js/store.js').then(s => {
    const a = s.db.crew.find(c => c.name === 'Avery Stone'), bl = s.db.crew.find(c => c.name === 'Blake Plain'), b = s.db.bookings.find(x => /Harbour/.test(x.title));
    s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.crew = [...x.crew, a.id, bl.id]; x.callSheet = { include: { contacts: true } }; x.updatedAt = Date.now(); });
    return { b: b.id, a: a.id };
  }));
  await page.evaluate(() => window.logiGo('bookings')); await page.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), ids.b); await page.waitForSelector('.bk-detail'); await sleep(300);
  await openTwirl(page, 'bk-crew'); await sleep(200);
  const row = page.locator('#bk-crew .crew-line', { hasText: 'Avery Stone' });
  const sosLink = row.locator('a:has(.vi[data-i="emergency"])');
  ok('3. on a booking\'s People, the crew row has an emergency link that calls the emergency phone', (await sosLink.count()) === 1 && (await sosLink.getAttribute('href')) === 'tel:+15550911');
  ok('3. …named for a screen reader with the person and the contact', (await sosLink.getAttribute('aria-label')) === 'Call Avery Stone’s emergency contact, Robin Quill, sister');
  ok('3. a row without an emergency phone has no emergency link', (await page.locator('#bk-crew .crew-line', { hasText: 'Blake Plain' }).locator('a:has(.vi[data-i="emergency"])').count()) === 0);

  // ---------------------------------- 4. never shared ----------------------------------
  const out = await page.evaluate(async x => {
    const [s, cs, cl, sd, so, cal, sp, sh] = await Promise.all(['./js/store.js', './js/callsheet.js', './js/crew-link.js', './js/share-data.js', './js/share-out.js', './js/calendar.js', './js/org/split.js', './js/org/shape.js'].map(m => import(m)));
    const b = s.byId('bookings', x.b), person = s.byId('crew', x.a), all = { client: true, crew: true, contacts: true, rules: true, scenes: true, shots: true, kit: true, deliverables: true };
    const data = cs.callSheetData(b), snap = cl.crewSnapshot(b, all), link = await cl.crewLink(b, all);
    const parts = sp.split('crew', person), back = sp.join('crew', { ...parts.core, emergencyName: 'Planted', emergencyPhone: '+1 555 0000' }, parts.money);
    return {
      onSheet: data.crew.some(c => c.name === 'Avery Stone'),
      text: cs.callSheetText(b), html: cs.callSheetHtml(b), data: JSON.stringify(data.crew),
      snap: JSON.stringify(snap), snapHasHer: (snap.crew || []).some(c => c.name === 'Avery Stone'), clean: JSON.stringify(sd.cleanShared(JSON.parse(JSON.stringify(snap)))), hash: link.split('#')[1],
      contact: JSON.stringify(so.contactSnapshot(person)), vcard: sd.vcard(so.contactSnapshot(person)),
      event: JSON.stringify(cal.eventOf(b)), ics: cal.icsFor([b]),
      core: JSON.stringify(parts.core), money: JSON.stringify(parts.money), coreName: parts.core.name, joined: JSON.stringify(back.record), dropped: back.dropped, shapeOk: sh.check('crew', parts.core).ok,
      backup: (JSON.parse(s.exportJSON()).crew || []).find(c => c.id === x.a) || null,
    };
  }, ids);
  ok('4. she is on the call sheet (so the check below means something)', out.onSheet && out.text.includes('Avery Stone') && out.html.includes('Avery Stone'));
  ok('4. the call sheet\'s text has no emergency contact', !leaks(out.text));
  ok('4. …nor its print document (also the web page)', !leaks(out.html));
  ok('4. …nor the rows its PDF is drawn from', !leaks(out.data));
  ok('4. the crew link carries the person but not the emergency contact', out.snapHasHer && !leaks(out.snap) && !leaks(out.clean));
  await page.goto(BASE + 'crew.html#' + out.hash); await page.waitForSelector('body'); await sleep(800);
  const crewPage = await page.locator('body').innerText();
  ok('4. …nor the crew page it opens', crewPage.includes('Avery Stone') && !leaks(crewPage), crewPage.slice(0, 80));
  ok('4. a contact card and its vCard carry no emergency contact', !leaks(out.contact) && !leaks(out.vcard) && out.vcard.includes('Avery Stone'));
  ok('4. a calendar event carries no emergency contact', !leaks(out.event) && !leaks(out.ics));
  ok('4. a team is never sent it: split() leaves it out of the sealed record and the money part', out.coreName === 'Avery Stone' && !leaks(out.core) && !leaks(out.money) && out.shapeOk);
  ok('4. …and join() drops one another device planted, without calling it money', !/Planted|emergency/.test(out.joined) && out.dropped.length === 0, out.joined);
  ok('4. it IS in the app\'s own backup (the user\'s own data)', !!out.backup && out.backup.emergencyName === SECRET && out.backup.emergencyPhone === PHONE, JSON.stringify(out.backup));
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');

  // ---------------------------------- 5. a contact card added ----------------------------------
  const added = await page.evaluate(() => Promise.all([import('./js/store.js'), import('./js/share-import.js')]).then(([s, si]) => {
    const fresh = si.applyContact({ kind: 'contact', name: 'Drew Newcard', phone: '+1 555 0333', email: 'drew@example.com' }, 'new');
    const again = si.applyContact({ kind: 'contact', name: 'Avery Stone', phone: '+1 555 0444', email: 'avery@example.com' }, 'update');
    const a = s.db.crew.find(c => c.name === 'Avery Stone');
    return { fresh: fresh && fresh.person, a: a && { n: a.emergencyName, p: a.emergencyPhone }, again: !!again };
  }));
  ok('5. a contact card added to Crew invents no emergency contact', added.fresh && !('emergencyName' in added.fresh) && !('emergencyPhone' in added.fresh), JSON.stringify(added.fresh));
  ok('5. …and updating someone from a card keeps theirs', added.a && added.a.n === SECRET && added.a.p === PHONE, JSON.stringify(added.a));

  // ---------------------------------- 6. the search ----------------------------------
  const found = await page.evaluate(() => import('./js/search.js').then(m => (m.search || m.find || m.query) ? (m.search || m.find || m.query)('Robin Quill') : null));
  const hit = JSON.stringify(found || '');
  ok('6. the search finds the person by their emergency contact\'s name, on this device', hit.includes('Avery Stone'), hit.slice(0, 200));

  // ------------------------- 7. kept through an edit, and through a backup and its restore -------------------------
  await page.evaluate(() => window.logiGo('crew')); await sleep(400);
  await card('Avery Stone').getByRole('button', { name: 'Edit Avery Stone' }).click(); await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="notes"]').fill('Prefers early calls'); await page.locator('.sheet form button[type=submit]').click(); await sleep(400);
  const edited = await page.evaluate(() => import('./js/store.js').then(s => { const a = s.db.crew.find(c => c.name === 'Avery Stone'); return a && { n: a.emergencyName, p: a.emergencyPhone, notes: a.notes }; }));
  ok('7. an edit of another box keeps the emergency contact', edited && edited.notes === 'Prefers early calls' && edited.n === SECRET && edited.p === PHONE, JSON.stringify(edited));
  await page.evaluate(() => import('./js/store.js').then(s => { const file = s.exportJSON(); s.replaceAll({ ...JSON.parse(file), crew: [] }); s.replaceAll(JSON.parse(file)); }));
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn');
  const restored = await page.evaluate(() => import('./js/store.js').then(s => { const a = s.db.crew.find(c => c.name === 'Avery Stone'); return a && { n: a.emergencyName, p: a.emergencyPhone }; }));
  ok('7. a backup restored brings it back, and it is there after a reload', restored && restored.n === SECRET && restored.p === PHONE, JSON.stringify(restored));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed: ' + e.message); process.exit(1); });
