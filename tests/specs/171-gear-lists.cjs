// Gear lists (Equipment and a booking's page): a list to print, save as a PDF or export as a spreadsheet, with an Out
// box on the left of each line and an In box on the right. Each of the owner's choices, in order:
//  1. one line per item, the quantity as ×4, one pair of boxes, Out left and In right;
//  2. from a booking (its equipment and quantities; the project, client, dates and venue at the top) and from the
//     builder on the Equipment page (whole kits, single items and how many, an optional title and date);
//  3. each kit's own Print / export, and the whole inventory (the list and a spreadsheet);
//  4. serial numbers only when ticked (off at first);
//  5. grouped by category in the Equipment page's order, then any other category, with headings;
//  6. blank lines with boxes at the end; 7. "Packed by" and "Checked in by", each with a name and a date;
//  8. a kit's notes never printed; 9. PDF, Print and CSV (Out first and In last), the asset register unchanged;
// 10. the paper of the device's region (US Letter in the Letter countries, else A4; call sheets keep A4);
// 11. the boxes drawn in the PDF and bordered on paper; 12. a team member without the Equipment page sees no gear list,
//     and money is never on it; 13. files saved as other files are (a download on the web).
// And the layout at 360 px and 1200 px, light and dark, by keyboard, with roles and names for a screen reader.
// Then what the first review found: a booking's own quantities (also when fewer are owned now), names the PDF's fonts
// cannot write, a category carried onto the next page, the builder's Whole inventory and kit boxes, numbered names,
// a booking with only rented kit, the region from the first language, and the open list redrawn (never under a press).
const { chromium } = require('playwright');
const fs = require('fs');
const { acceptTerms, moreTool } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const S = process.env.S || '/tmp';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const MONEY = /\$|€|£|6,?000|2,?300|13,?750|1,?900|\bValue\b|\bCost\b/; // the sample's values and the kit's total

// What a PDF holds: its page size, its words and the boxes drawn on it.
const readPdf = buf => {
  const t = buf.toString('latin1');
  const box = [...t.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => [Number(m[1]), Number(m[2])]);
  const words = [...t.matchAll(/\((.*?)\) Tj/g)].map(m => m[1].replace(/\\([()\\])/g, '$1'));
  const squares = [...t.matchAll(/([\d.]+) ([\d.]+) 11 11 re S/g)].map(m => [Number(m[1]), Number(m[2])]);
  const perPage = [...t.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map(m => [...m[1].matchAll(/\((.*?)\) Tj/g)].map(w => w[1].replace(/\\([()\\])/g, '$1')));
  return { t, box, words, perPage, text: words.join('\n'), squares, pages: box.length, wellFormed: /^%PDF-1\.4/.test(t) && /%%EOF\n$/.test(t) };
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ width = 420, height = 900, locale = 'en-GB', scheme = 'dark' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, locale, colorScheme: scheme });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms().content);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
    page.on('dialog', d => d.accept());
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => import('./js/store.js').then(s => {
      s.loadSample();
      // A category of one's own and one called Other, and an item whose name looks like a formula, for the order and the CSV.
      s.upsert('gear', { name: 'Ford Transit van', category: 'Vehicles', qty: 1, value: 30000, serial: 'VAN-1' });
      s.upsert('gear', { name: 'Gaffer tape', category: 'Other', qty: 6, value: 12 });
      s.upsert('gear', { name: '=SUM(A1)', category: 'Accessories', qty: 1, value: 1 });
    }));
    return { ctx, page };
  };
  const download = async (page, click) => { const [dl] = await Promise.all([page.waitForEvent('download'), click()]); const p = `${S}/gl-${Date.now()}-${dl.suggestedFilename()}`; await dl.saveAs(p); return { name: dl.suggestedFilename(), buf: fs.readFileSync(p) }; };
  const stubPrint = page => page.evaluate(() => { window.__printed = null; window.print = () => { const root = document.getElementById('print-root'); window.__printed = { only: document.body.classList.contains('print-cs'), docs: root ? root.querySelectorAll('.gl-doc').length : 0, text: root ? root.innerText : '', page: document.getElementById('gl-page-css')?.textContent || '', boxes: root ? [...root.querySelectorAll('.gl-tick')].map(b => { const st = getComputedStyle(b); return st.borderTopStyle + ' ' + st.borderTopWidth; }) : [] }; window.dispatchEvent(new Event('afterprint')); }; });
  const openBooking = async (page, title) => {
    const id = await page.evaluate(t => import('./js/store.js').then(s => s.db.bookings.find(b => b.title === t).id), title);
    await page.evaluate(i => import('./js/search.js').then(m => m.openRecord('booking', i)), id);
    await page.waitForSelector('.bk-detail'); await sleep(300); return id;
  };
  const shots = `${S}/gear-lists`; fs.mkdirSync(shots, { recursive: true });

  /* ------------------------------ a booking's gear list (en-GB: A4) ------------------------------ */
  {
    const { ctx, page } = await open();
    await openBooking(page, 'Harbour Brewing brand film');
    const btn = page.locator('#bk-kit').getByRole('button', { name: 'Gear list' });
    ok('2a. the booking’s Equipment has a Gear list button', await btn.count() === 1);
    await btn.click(); await page.waitForSelector('.sheet .gl-doc');
    const doc = page.locator('.sheet .gl-doc');
    const text = await doc.innerText();
    ok('2a. the project, client, dates and venue are at the top', /Harbour Brewing brand film/.test(text) && /Client\s*Harbour Brewing Co\./.test(text) && /Date/.test(text) && /Venue\s*[^\n]*12 Dock Road, Portside/.test(text), text.split('\n').slice(0, 9).join(' | '));
    const rows = await doc.locator('tbody:not(.gl-extra) tr:not(.gl-cat)').evaluateAll(trs => trs.map(tr => ({ cells: [...tr.children].map(td => td.className), text: tr.innerText.trim() })));
    ok('1. one line per item, an Out box first and an In box last, the item between', rows.length >= 6 && rows.every(r => r.cells.length === 3 && r.cells[0] === 'gl-box' && r.cells[2] === 'gl-box' && r.cells[1] === 'gl-item'), JSON.stringify(rows.slice(0, 2)));
    ok('1. the booking’s quantity is shown as ×2 on the item’s own line', rows.some(r => /^Aputure MC \(RGB pocket light\) ×2$/.test(r.text)) && !rows.some(r => /×1\b/.test(r.text)), rows.map(r => r.text).join(' / '));
    ok('2a. the booking’s rented item is on the list, under Rented, last', /RENTED\s*\n?\s*Easyrig Vario 5/i.test(text) && (await doc.locator('.gl-cat th').last().innerText()) !== 'Rented' && (await doc.locator('tbody:not(.gl-extra) .gl-cat th').last().innerText()).toLowerCase() === 'rented');
    const heads = await doc.locator('.gl-cat th').allInnerTexts();
    ok('5. grouped by category, in the Equipment page’s order, with headings', heads.map(x => x.toLowerCase()).join(',') === 'camera,lens,lighting,audio,rented,added on the day', heads.join(','));
    ok('4. serial numbers are off at first', !(await page.locator('[data-serials]').isChecked()) && !/FX6-120934/.test(text));
    await page.locator('[data-serials]').check(); await sleep(100);
    ok('4. ticked, each serial number shows under its item', /Sony FX6 body\s*\n?\s*S\/N FX6-120934/.test(await doc.innerText()));
    await page.locator('[data-serials]').uncheck();
    ok('6. five blank lines with boxes at the end', await doc.locator('.gl-extra .gl-blank').count() === 5 && await doc.locator('.gl-extra .gl-blank .gl-tick').count() === 10);
    const sign = await doc.locator('.gl-sign-row').allInnerTexts();
    ok('7. “Packed by” and “Checked in by”, each with a name and a date to write', sign.length === 2 && /^Packed by\s+Name\s+Date$/.test(sign[0].replace(/\s+/g, ' ').trim()) && /^Checked in by\s+Name\s+Date$/.test(sign[1].replace(/\s+/g, ' ').trim()) && await doc.locator('.gl-sign .gl-line').count() === 4, sign.join(' | '));
    ok('12. no money on the list', !MONEY.test(await doc.innerText()), (await doc.innerText()).match(MONEY)?.[0]);
    ok('screen reader: the list is a table with Out, Item and In column headers and a name', await page.getByRole('table', { name: /Gear list: Harbour/ }).count() === 1 && (await doc.locator('thead th').allTextContents()).join() === 'Out,Item,In' && await doc.locator('.gl-tick[aria-hidden="true"]').count() === await doc.locator('.gl-tick').count());

    // 9 + 10 + 11: the PDF on A4, with its boxes drawn at both margins
    const pdf = await download(page, () => page.getByRole('button', { name: 'Save PDF' }).click());
    const P = readPdf(pdf.buf);
    ok('9/13. Save PDF downloads a well-formed PDF named after the booking', P.wellFormed && /^gear-list-harbour-brewing-brand-film-\d{4}-\d{2}-\d{2}\.pdf$/.test(pdf.name), pdf.name);
    ok('10. on a device set to the United Kingdom the paper is A4', P.box.every(([w, hh]) => w === 595.28 && hh === 841.89), JSON.stringify(P.box[0]));
    const lines = rows.length + 5, left = P.squares.filter(([x]) => x === 42.5), right = P.squares.filter(([x]) => Math.abs(x - (595.28 - 42 - 11 - 0.5)) < 0.01);
    ok('11. the boxes are drawn: one at the left margin and one at the right on every line, blank lines too', P.squares.length === 2 * lines && left.length === lines && right.length === lines, `${P.squares.length} squares for ${lines} lines`);
    ok('11. no ballot-box character is relied on', !/[☐☑□]/.test(pdf.buf.toString('utf8')));
    ok('2a/7. the PDF says the project, client, venue, the headings, Packed by and Checked in by', ['Harbour Brewing brand film', 'Harbour Brewing Co.', 'CAMERA', 'LIGHTING', 'ADDED ON THE DAY', 'Packed by', 'Checked in by', 'Aputure MC (RGB pocket light) \xd72'].every(w => P.words.some(x => x.includes(w))) && P.words.some(x => /12 Dock Road/.test(x)), P.words.slice(0, 12).join(' | '));
    ok('12. no money in the PDF', !MONEY.test(P.text), P.text.match(MONEY)?.[0]);

    // 9: Print, from the page itself, with the paper set while it prints
    await stubPrint(page);
    await page.getByRole('button', { name: 'Print' }).click(); await sleep(400);
    const pr = await page.evaluate(() => ({ p: window.__printed, after: !document.getElementById('print-root') && !document.getElementById('gl-page-css') && !document.body.classList.contains('print-cs') }));
    ok('9. Print prints the list alone, from the page, and tidies up after', pr.p && pr.p.only && pr.p.docs === 1 && /Packed by/.test(pr.p.text) && pr.after, JSON.stringify({ ...pr.p, text: undefined, boxes: undefined }));
    ok('10. printing asks for A4 here', /size:A4/.test(pr.p.page), pr.p.page);
    ok('11. on paper each box is a real border', pr.p.boxes.length >= 2 * lines && pr.p.boxes.every(b => /^solid [12](\.5)?px$/.test(b)), pr.p.boxes[0]);

    // 9: the spreadsheet
    const csv = await download(page, () => page.getByRole('button', { name: 'Spreadsheet (CSV)' }).click());
    const c = csv.buf.toString('utf8').replace(/^﻿/, '');
    const crow = c.split('\r\n');
    const head = crow.find(l => l.startsWith('"Out"'));
    ok('9. the spreadsheet has Out first and In last, as on paper', head === '"Out","Item","Qty","Category","In"', head);
    ok('9. each item has a row with its quantity and empty Out and In cells to tick', crow.includes('"","Aputure MC (RGB pocket light)","2","Lighting",""') && crow.includes('"","Sony FX6 body","1","Camera",""'), crow.slice(6, 9).join(' / '));
    ok('9. the top says the project, client and venue; the end has blank lines, Packed by and Checked in by', /^"Gear list","Harbour Brewing brand film"/.test(c) && crow.includes('"Client","Harbour Brewing Co."') && crow.filter(l => l === '"","","","Added on the day",""').length === 5 && crow.includes('"Packed by","","Date",""') && crow.includes('"Checked in by","","Date",""'));
    ok('12. no money in the spreadsheet', !MONEY.test(c), c.match(MONEY)?.[0]);
    ok('13. the spreadsheet is named after the booking', /^gear-list-harbour-brewing-brand-film-.*\.csv$/.test(csv.name), csv.name);

    // the call sheet keeps its A4 (choice 10 changes only the gear lists)
    await page.keyboard.press('Escape');
    const cs = await page.evaluate(() => import('./js/store.js').then(s => import('./js/callsheet.js').then(m => m.callSheetPdf(s.db.bookings.find(b => b.title === 'Harbour Brewing brand film')))).then(b => new TextDecoder('latin1').decode(b).match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).slice(1).join('x')));
    ok('10. the call sheet’s PDF is A4 as before', cs === '595.28x841.89', cs);
    await ctx.close();
  }

  /* ------------------------------ the builder, kits and the whole inventory (en-US: Letter) ------------------------------ */
  {
    const { ctx, page } = await open({ locale: 'en-US', scheme: 'light' });
    await page.evaluate(() => window.logiGo('gear')); await sleep(400);
    const before = await download(page, () => moreTool(page, 'Asset register (CSV)'));
    ok('9. the asset register is still there, as it was (values and all)', /^﻿?"Item","Category","Serial number","Where","Quantity","Value each/.test(before.buf.toString('utf8').replace(/^﻿/, '')) && /vdex-asset-register-/.test(before.name));
    await moreTool(page, 'Gear list…'); await page.waitForSelector('.gl-builder');
    ok('2b. the Equipment page’s Gear list… opens the builder', await page.getByRole('dialog', { name: 'Gear list' }).count() === 1);
    ok('screen reader: the kits and the equipment are named groups', await page.getByRole('group', { name: 'Kits' }).count() === 1 && await page.getByRole('group', { name: 'Equipment' }).count() === 1);
    await page.getByRole('button', { name: 'Print' }).click(); await sleep(200);
    ok('2b. with nothing picked, the buttons say so', await page.locator('.toast').filter({ hasText: 'Tick a kit or some items first' }).count() >= 1);
    await page.getByRole('group', { name: 'Kits' }).getByLabel(/Car photography/).check(); await sleep(150);
    const ticked = await page.locator('.gl-items input[type=checkbox]:checked').count();
    ok('2b. ticking a kit ticks its equipment', ticked === 4, String(ticked));
    // a single item, by keyboard, and its quantity with the + button
    const tape = page.locator('.gl-items .check-row').filter({ hasText: 'Gaffer tape' });
    await tape.locator('input[type=checkbox]').focus(); await page.keyboard.press('Space');
    await tape.getByRole('button', { name: 'One more Gaffer tape' }).focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    ok('2b. a single item is ticked and its quantity set by keyboard', await tape.locator('input[type=checkbox]').isChecked() && (await tape.locator('input[type=number]').inputValue()) === '4');
    await page.locator('#gl-title').fill('Van load'); await page.locator('#gl-date').fill('2026-12-12');
    await page.locator('.gl-preview summary').click(); await sleep(200);
    const pv = await page.locator('.gl-preview .gl-doc').innerText();
    ok('2b. the title and date go at the top', /Van load/.test(pv) && /Date\s*Saturday,? 12 December 2026|Date\s*Saturday, December 12, 2026/.test(pv), pv.split('\n').slice(0, 5).join(' | '));
    ok('1. the builder’s quantity shows as ×4', /Gaffer tape ×4/.test(pv));
    const heads = (await page.locator('.gl-preview .gl-cat th').allInnerTexts()).map(x => x.toLowerCase());
    ok('5. categories in the Equipment page’s order (Other last)', heads.join(',') === 'camera,lens,drone,monitoring,other,added on the day', heads.join(','));
    await page.screenshot({ path: `${shots}/builder-light-420.png` });
    const pdf = readPdf((await download(page, () => page.getByRole('button', { name: 'Save PDF' }).click())).buf);
    ok('10. on a device set to the United States the gear list’s paper is US Letter', pdf.box.length >= 1 && pdf.box.every(([w, hh]) => w === 612 && hh === 792), JSON.stringify(pdf.box[0]));
    ok('11. the right-hand boxes sit at the Letter page’s right margin', pdf.squares.filter(([x]) => x === 558.5).length === pdf.squares.length / 2);
    await stubPrint(page);
    await page.getByRole('button', { name: 'Print' }).click(); await sleep(300);
    ok('10. printing asks for US Letter here', /size:letter/.test(await page.evaluate(() => window.__printed && window.__printed.page)));
    await page.keyboard.press('Escape'); await sleep(200);

    // the whole inventory: every item at the quantity owned; and the spreadsheet with serial numbers
    await moreTool(page, 'Gear list…'); await page.waitForSelector('.gl-builder');
    await page.getByLabel(/Whole inventory/).check(); await sleep(150);
    const all = await page.evaluate(() => import('./js/store.js').then(s => s.db.gear.length));
    ok('3. Whole inventory ticks every item', await page.locator('.gl-items input[type=checkbox]:checked').count() === all);
    ok('3. …each at the quantity owned', (await page.locator('.gl-items .check-row').filter({ hasText: 'Gaffer tape' }).locator('input[type=number]').inputValue()) === '6');
    await page.locator('[data-serials]').check();
    const csv = (await download(page, () => page.getByRole('button', { name: 'Spreadsheet (CSV)' }).click())).buf.toString('utf8').replace(/^﻿/, '');
    const rows = csv.split('\r\n'), at = rows.findIndex(l => l.startsWith('"Out"'));
    ok('3/4. the whole inventory as a spreadsheet, serial numbers in their own column before In', rows[at] === '"Out","Item","Qty","Category","Serial number","In"' && rows.includes('"","Sony FX6 body","1","Camera","FX6-120934",""') && rows.includes('"","Gaffer tape","6","Other","",""'), rows[at]);
    ok('5. the spreadsheet keeps the order too: a category of one’s own after the Equipment page’s, then Other', rows.findIndex(l => /"Other"/.test(l)) > rows.findIndex(l => /"Vehicles"/.test(l)) && rows.findIndex(l => /"Vehicles"/.test(l)) > rows.findIndex(l => /"Monitoring"/.test(l)) && rows.findIndex(l => /"Camera"/.test(l)) < rows.findIndex(l => /"Lens"/.test(l)));
    ok('9. a name that looks like a formula stays text', rows.includes('"","\'=SUM(A1)","1","Accessories","",""'));
    ok('12. no values in the whole inventory’s list', !MONEY.test(csv) && !/30000/.test(csv));
    await page.keyboard.press('Escape'); await sleep(200);

    // each kit's own Print / export, without the kit's notes
    await page.getByRole('tab', { name: /Kits/ }).click(); await sleep(200);
    const kitBtn = page.getByRole('button', { name: 'Print or export a gear list of Interview set' });
    ok('3. each kit has its own Print / export', await page.locator('.kit-card button[aria-label^="Print or export a gear list"]').count() === 2);
    await kitBtn.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.sheet .gl-doc');
    const kt = await page.locator('.sheet .gl-doc').innerText();
    ok('3. the kit’s list: its items and quantities, its type of shoot at the top', /Interview set/.test(kt) && /Type of shoot\s*Two-light sit-down interview/.test(kt) && /Aputure MC \(RGB pocket light\) ×2/.test(kt) && !/Mavic/.test(kt));
    ok('8. the kit’s notes are not on the list', !/reflector|grey card/i.test(kt));
    const kp = readPdf((await download(page, () => page.getByRole('button', { name: 'Save PDF' }).click())).buf);
    ok('8. …nor in its PDF', !/reflector|grey card/i.test(kp.text) && kp.words.some(w => w === 'Interview set'));
    await page.screenshot({ path: `${shots}/kit-light-420.png` });
    await page.keyboard.press('Escape'); await sleep(200);
    ok('keyboard: closing the sheet gives the focus back to the kit’s button', await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')) === 'Print or export a gear list of Interview set');
    await ctx.close();
  }

  /* ------------------------------ the paper by region ------------------------------ */
  {
    const { ctx, page } = await open({ locale: 'de-DE' });
    const r = await page.evaluate(() => import('./js/pdf.js').then(m => ({
      here: m.paperFor(),
      tags: [['en-US'], ['en-CA'], ['fr-CA'], ['es-MX'], ['fil-PH'], ['en-PH'], ['es-CL'], ['en-GB'], ['de-DE'], ['en-AU'], ['fr'], ['en'], ['es']].map(t => [t[0], m.paperFor(m.deviceRegion(t))]),
      first: m.deviceRegion(['en', 'de-DE']), latam: m.deviceRegion(['es-419']), latamThen: m.deviceRegion(['es-419', 'es-MX']),
    })));
    ok('10. the first language decides (en, then de-DE: the United States), and a region by number (es-419) names no country', r.first === 'US' && r.latam === '' && r.latamThen === 'MX', JSON.stringify([r.first, r.latam, r.latamThen]));
    const want = { 'en-US': 'letter', 'en-CA': 'letter', 'fr-CA': 'letter', 'es-MX': 'letter', 'fil-PH': 'letter', 'en-PH': 'letter', 'es-CL': 'letter', 'en-GB': 'a4', 'de-DE': 'a4', 'en-AU': 'a4', fr: 'a4', en: 'letter', es: 'a4' };
    ok('10. Letter in the United States, Canada, Mexico, the Philippines and the other Letter countries; A4 elsewhere', r.here === 'a4' && r.tags.every(([t, p]) => want[t] === p), JSON.stringify(r));
    await ctx.close();
  }

  /* ------------------------------ a team member, with and without the Equipment page ------------------------------ */
  {
    const { ctx, page } = await open();
    const team = cans => page.evaluate(c => import('./js/store.js').then(s => {
      const db = s.blankDb();
      db.gear.push({ id: 'tg1', name: 'Team camera', category: 'Camera', qty: 2, value: 9999, serial: 'TC-1', updatedAt: 5 });
      db.bookings.push({ id: 'tb1', title: 'Team shoot', client: 'Team client', date: new Date().toISOString().slice(0, 10), status: 'Confirmed', crew: [], gear: ['tg1'], gearQty: { tg1: 2 }, updatedAt: 5 });
      s.showSpace({ id: 'team-1', db, open: true, gate: () => true, can: w => c[w] !== false, allows: () => true, changed() {} });
    }), cans);
    await team({ gear: true });
    await openBooking(page, 'Team shoot');
    ok('12. a member with the Equipment page gets the team’s gear list', await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).count() === 1);
    await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).click(); await page.waitForSelector('.sheet .gl-doc');
    ok('12. …of the team’s equipment, with no money', /Team camera ×2/.test(await page.locator('.sheet .gl-doc').innerText()) && !/9999|9,999/.test(await page.locator('.sheet .gl-doc').innerText()));
    await page.keyboard.press('Escape');
    await team({ gear: false });
    await openBooking(page, 'Team shoot');
    ok('12. a member without the Equipment page sees no Gear list button', await page.getByRole('button', { name: 'Gear list' }).count() === 0);
    await page.evaluate(() => import('./js/gear-list.js').then(m => { m.openBookingList('tb1'); m.openGearListBuilder(); m.openKitList('x'); }));
    await sleep(200);
    ok('12. …and no gear list opens for them, whatever asks', await page.locator('.gl-doc, .gl-builder').count() === 0);
    await page.evaluate(() => import('./js/store.js').then(s => s.showSpace(null)));
    await ctx.close();
  }

  /* ------------------------------ what the first review found ------------------------------ */
  {
    const { ctx, page } = await open({ locale: 'en-GB', scheme: 'light' });
    // A booking for six batteries, made when six were owned; two are owned now. Its page says six: so does its list.
    await page.evaluate(() => import('./js/store.js').then(s => {
      s.upsert('gear', { id: 'bat1', name: 'NP-F970 battery', category: 'Power', qty: 2, value: 80 });
      s.upsert('bookings', { title: 'Battery shoot', client: 'Volt Co.', date: '2026-12-14', endDate: '2026-12-16', status: 'Confirmed', crew: [], gear: ['bat1'], gearQty: { bat1: 6 } });
      s.upsert('bookings', { title: 'Rentals only', client: 'Hire Co.', date: '2026-12-20', status: 'Confirmed', crew: [], gear: [], rentals: [{ item: 'Hired crane', from: 'Crane Hire' }] });
    }));
    await openBooking(page, 'Battery shoot');
    const shown = await page.locator('#bk-kit').innerText();
    await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).click(); await page.waitForSelector('.sheet .gl-doc');
    const bt = await page.locator('.sheet .gl-doc').innerText();
    ok('1/2a. the booking’s quantity as its page shows it (×6), and the line says only two are owned now', /NP-F970 battery ×6/.test(shown) && /NP-F970 battery ×6/.test(bt) && /only 2 owned/.test(bt) && /6 items/.test(bt), bt.split('\n').filter(l => /battery|owned|items/.test(l)).join(' | '));
    ok('the preview is not a stop for Tab of its own (nothing in it to use)', await page.locator('.sheet .gl-paper').getAttribute('tabindex') === null && await page.getByRole('region', { name: 'Preview of the gear list' }).count() === 1);
    const bp = readPdf((await download(page, () => page.getByRole('button', { name: 'Save PDF' }).click())).buf);
    ok('the PDF’s dates read “Monday, 14 December 2026 – Wednesday, 16 December 2026” (an en dash, not “>”)', bp.words.some(w => /14 December 2026 \x96 .*16 December 2026/.test(w)) && !bp.words.some(w => /2026 > /.test(w)), bp.words.find(w => /December/.test(w)));
    ok('…and its line says ×6, only 2 owned', bp.words.includes('NP-F970 battery \xd76') && bp.words.includes('only 2 owned'));

    // the list redraws as the booking changes elsewhere (a sync, another tab)…
    await page.evaluate(() => import('./js/store.js').then(s => { const b = s.db.bookings.find(x => x.title === 'Battery shoot'); s.upsert('bookings', { ...b, title: 'Battery shoot moved', gearQty: { [b.gear[0]]: 4 } }); }));
    await sleep(200);
    const moved = await page.locator('.sheet .gl-doc').innerText();
    ok('the open list redraws when the booking changes elsewhere', /Battery shoot moved/.test(moved) && /NP-F970 battery ×4/.test(moved), moved.split('\n').slice(0, 3).join(' | '));
    // …but not under a press: the redraw waits for it to end
    const at = await page.locator('.sheet .gl-paper').boundingBox();
    await page.mouse.move(at.x + 20, at.y + 20); await page.mouse.down();
    await page.evaluate(() => import('./js/store.js').then(s => { const b = s.db.bookings.find(x => x.title === 'Battery shoot moved'); s.upsert('bookings', { ...b, title: 'Battery shoot again' }); }));
    await sleep(150);
    const during = await page.locator('.sheet .gl-doc h2').innerText();
    await page.mouse.up(); await sleep(400);
    const after = await page.locator('.sheet .gl-doc h2').innerText();
    ok('…not while a press is held: it redraws once the press ends', during === 'Battery shoot moved' && after === 'Battery shoot again', `${during} → ${after}`);
    await page.keyboard.press('Escape'); await sleep(200);

    // a booking whose equipment is all rented still has its list
    await openBooking(page, 'Rentals only');
    ok('a booking with only rented equipment has a Gear list button too', await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).count() === 1);
    await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).click(); await page.waitForSelector('.sheet .gl-doc');
    ok('…listing the rented item', /Hired crane\s*\n?\s*from Crane Hire/.test(await page.locator('.sheet .gl-doc').innerText()));
    await page.keyboard.press('Escape'); await sleep(200);

    // names the PDF's fonts cannot write; numbered names in counting order; a category carried onto the next page
    const r = await page.evaluate(() => import('./js/gear-list.js').then(m => {
      const g = (id, name, category, qty = 1) => ({ g: { id, name, category, qty }, qty });
      const odd = m.listPdf(m.makeList({ title: 'Свадьба 🎉', lines: [g('a', '🎤', 'Audio'), g('b', 'Микрофон петличный', 'Audio'), g('c', '三脚架', 'Grip'), g('d', 'Rode NTG 🎙', 'Audio')] }), 'a4');
      const cards = m.makeList({ title: 'Cards', lines: Array.from({ length: 12 }, (_, i) => g('k' + i, `Card ${12 - i}`, 'Media')) });
      const lens = m.listPdf(m.makeList({ title: 'Lenses', lines: Array.from({ length: 80 }, (_, i) => g('l' + i, `Lens number ${i + 1}`, 'Lens')) }), 'a4');
      const dec = b => Array.from(b, c => String.fromCharCode(c)).join(''); // byte for byte (TextDecoder's latin1 is windows-1252)
      return { odd: dec(odd), lost: odd.lost, cards: cards.groups[0][1].map(x => x.name), lens: dec(lens) };
    }));
    const odd = readPdf(Buffer.from(r.odd, 'latin1'));
    const items = odd.words.slice(odd.words.indexOf('AUDIO'));
    ok('a name in emoji alone or in another script prints as a note to use Print, never as a blank line or as ???', !odd.words.some(w => /\?\?/.test(w)) && items.filter(w => /name the PDF can\x92t show: Print shows it/.test(w)).length === 3 && odd.words.includes('Rode NTG') && r.lost === 4, odd.words.join(' | '));
    ok('…and its title, the same way', odd.words.includes('Gear list') && !odd.words.some(w => /^\?+$/.test(w.trim())));
    ok('numbered names in counting order (Card 2 before Card 10)', r.cards.join(',') === Array.from({ length: 12 }, (_, i) => `Card ${i + 1}`).join(','), r.cards.join(','));
    const lens = readPdf(Buffer.from(r.lens, 'latin1'));
    ok('a category carried onto the next page has its heading again there', lens.pages >= 3 && lens.perPage.slice(1).filter(p => p.some(w => /^Lens number/.test(w))).every(p => p[3] === 'LENS (CONT.)') && lens.perPage[1].some(w => /^Lens number/.test(w)) && lens.perPage[0].includes('LENS'), lens.perPage.map(p => p.slice(0, 5).join(' / ')).join(' || '));

    // the builder: kits counted as their cards count them; Whole inventory follows the items, and unticking it clears the kits too
    await page.evaluate(() => window.logiGo('gear')); await sleep(400);
    await page.locator('#page .more-btn').scrollIntoViewIfNeeded(); await sleep(150); // the page is still scrolled down from the booking; More is reached on screen, as a person would
    await moreTool(page, 'Gear list…'); await page.waitForSelector('.gl-builder');
    const kits = page.getByRole('group', { name: 'Kits' });
    ok('the builder counts a kit as its card does (Interview set: 8 items, the light ×2)', /Interview set\s*8 items/.test(await kits.innerText()), (await kits.innerText()).replace(/\n/g, ' | '));
    await kits.getByLabel(/Interview set/).check(); await sleep(100);
    await page.getByLabel(/Whole inventory/).check(); await sleep(100);
    await page.locator('.gl-items label').filter({ hasText: 'Sony FX6 body' }).locator('input').uncheck(); await sleep(100);
    ok('Whole inventory unticks itself when an item is unticked', !(await page.getByLabel(/Whole inventory/).isChecked()));
    await page.getByLabel(/Whole inventory/).check(); await sleep(100);
    ok('…and ticks itself again when every item is ticked at the number owned', await page.getByLabel(/Whole inventory/).isChecked());
    await page.getByLabel(/Whole inventory/).uncheck(); await sleep(150);
    ok('unticking Whole inventory clears the items and the kits with them', await page.locator('.gl-items input[type=checkbox]:checked').count() === 0 && !(await kits.getByLabel(/Interview set/).isChecked()));
    await kits.getByLabel(/Interview set/).check(); await sleep(100);
    ok('…so ticking a kit afterwards loads it again', await page.locator('.gl-items input[type=checkbox]:checked').count() === 7);
    await page.keyboard.press('Escape'); await sleep(200);
    await ctx.close();
  }

  /* ------------------------------ Print: a category carried onto the next page (Chromium's own print) ------------------------------ */
  {
    const { ctx, page } = await open({ locale: 'en-GB', scheme: 'dark' });
    await page.evaluate(() => import('./js/store.js').then(s => { for (let i = 1; i <= 40; i++) s.upsert('gear', { name: `Memory card ${i}`, category: 'Media', qty: 1 }); }));
    await page.evaluate(() => window.logiGo('gear')); await sleep(400);
    await moreTool(page, 'Gear list…'); await page.waitForSelector('.gl-builder');
    await page.getByLabel(/Whole inventory/).check(); await sleep(150);
    // printing is held open (no afterprint) while Chromium lays the pages out
    await page.evaluate(() => { window.print = () => {}; });
    await page.getByRole('button', { name: 'Print' }).click(); await sleep(300);
    const tables = await page.evaluate(() => [...document.querySelectorAll('#print-root .gl-table')].map(t => ({ head: t.tHead && [...t.tHead.rows].map(r => [...r.cells].map(c => c.textContent).join(' ')).join(' '), rows: t.tBodies[0].rows.length })));
    ok('on paper each category is a table whose head (printed again on every page it runs onto) carries its heading (the first, the column names too)', tables.length >= 3 && /^Out Item In Camera$/i.test(tables[0].head) && tables.slice(1).every(t => /^\S[^]*$/.test(t.head) && !/^Out Item In/.test(t.head)) && tables.some(t => /Media/i.test(t.head) && t.rows === 40), JSON.stringify(tables.slice(0, 3)));
    await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
    fs.writeFileSync(`${shots}/print-dark.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true })); // to look at
    await ctx.close();
  }

  /* ------------------------------ how it looks: 360 and 1200 px, light and dark ------------------------------ */
  for (const [width, height, scheme] of [[360, 760, 'dark'], [360, 760, 'light'], [1200, 900, 'dark'], [1200, 900, 'light']]) {
    const { ctx, page } = await open({ width, height, scheme });
    await openBooking(page, 'Harbour Brewing brand film');
    await page.locator('#bk-kit').scrollIntoViewIfNeeded(); await sleep(300);
    await page.screenshot({ path: `${shots}/booking-${width}-${scheme}.png` });
    await page.locator('#bk-kit').getByRole('button', { name: 'Gear list' }).click(); await page.waitForSelector('.sheet .gl-doc'); await sleep(500);
    const fit = await page.evaluate(() => ({ page: document.documentElement.scrollWidth <= innerWidth, sheet: [...document.querySelectorAll('.sheet .gl-doc *')].every(el => el.getBoundingClientRect().right <= document.querySelector('.sheet .gl-paper').getBoundingClientRect().right + 1) }));
    ok(`layout at ${width} px (${scheme}): nothing wider than the screen or the paper`, fit.page && fit.sheet, JSON.stringify(fit));
    const box = await page.locator('.sheet .gl-tick').first().evaluate(el => { const r = el.getBoundingClientRect(), st = getComputedStyle(el); return { w: Math.round(r.width), border: st.borderTopColor, paper: getComputedStyle(el.closest('.gl-paper')).backgroundColor }; });
    ok(`the boxes show on the paper at ${width} px (${scheme})`, box.w === 15 && box.border !== box.paper, JSON.stringify(box));
    await page.screenshot({ path: `${shots}/sheet-${width}-${scheme}.png` });
    await page.locator('.sheet .gl-paper').evaluate(el => el.scrollIntoView({ block: 'end' })); await page.locator('.sheet .gl-sign').scrollIntoViewIfNeeded(); await sleep(200);
    await page.screenshot({ path: `${shots}/sheet-end-${width}-${scheme}.png` });
    await ctx.close();
  }

  ok('no errors on any page', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + (e.stack || e)); process.exit(1); });
