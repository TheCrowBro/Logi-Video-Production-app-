// A client's billing address and tax number on quotes and invoices (Vdex 1.8.0, the owner's decision 2). They are
// printed under the name the document is headed to: the client contact's own, else their company's; a company's own.
//  1. a booking linked to a company with both: the To lines are the name, the address lines, "VAT number: …" (the
//     document's own tax name), then the contacts; the same in the email text, the PDF, the page drawn and the
//     client's link (invoice.html);
//  2. a client contact without an address takes their company's; with their own, theirs;
//  3. a client found by name (an old booking, typed) gets them too; a name that is nobody gets none: the document is
//     what 1.7 made;
//  4. a booking from someone's link, headed to the producer: none;
//  5. no Money (a team that hides it), or a team that does not show this member client contacts: none;
//  6. the name beside the document in lists (billedName) is unchanged.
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
  await S(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  // an invoice on every booking, so each can be drawn
  await S(() => import('./js/store.js').then(s => s.update(D => { for (const b of D.bookings) { b.invoice = { number: 'INV-' + b.id.slice(0, 4), date: '2026-12-01', due: '2026-12-15', lines: [{ desc: 'Shoot day', qty: 1, unit: 'day', price: 500 }], taxRate: 20, taxLabel: 'VAT', status: 'Draft' }; b.updatedAt = Date.now(); } })));
  const to = title => S(t => Promise.all([import('./js/store.js'), import('./js/money.js')]).then(([s, m]) => m.snapshot(s.db.bookings.find(b => b.title === t), 'invoice').to), title);

  // ---------------------------------- 1. a company ----------------------------------
  let lines = await to('Harbour Brewing brand film');
  ok('1. the name, the address lines, the tax number, then the contacts', lines.slice(0, 5).join('|') === 'Harbour Brewing Co.|12 Dock Road|Portside PS1 4AB|VAT number: GB123456789|Ana Ruiz · Marketing lead · +1 555 0199', lines.join('|'));
  const all = await S(() => Promise.all([import('./js/store.js'), import('./js/money.js'), import('./js/money-doc.js')]).then(([s, m, d]) => {
    const b = s.db.bookings.find(x => x.title === 'Harbour Brewing brand film'), snap = m.snapshot(b, 'invoice'), pdf = d.pdfBlocks(snap);
    return { text: m.moneyText(b, 'invoice'), pdf: pdf[pdf.findIndex(x => x.type === 'heading' && x.text === 'To') + 1].text, drawn: m.renderMoneyDoc(b, 'invoice', []).querySelector('.money-parties').innerText || m.renderMoneyDoc(b, 'invoice', []).querySelector('.money-parties').textContent };
  }));
  ok('1. …in the email text', /To: Harbour Brewing Co\., 12 Dock Road, Portside PS1 4AB, VAT number: GB123456789, Ana Ruiz/.test(all.text), all.text.split('\n')[2]);
  ok('1. …in the PDF', all.pdf.split('\n').slice(0, 4).join('|') === 'Harbour Brewing Co.|12 Dock Road|Portside PS1 4AB|VAT number: GB123456789', all.pdf.replace(/\n/g, '|'));
  ok('1. …on the document drawn', /12 Dock Road/.test(all.drawn) && /VAT number: GB123456789/.test(all.drawn));
  await S(() => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(x => x.title === 'Harbour Brewing brand film'); b.invoice.taxLabel = 'GST'; b.updatedAt = Date.now(); })));
  ok('1. the document\'s own tax name names the number', (await to('Harbour Brewing brand film'))[3] === 'GST number: GB123456789');
  const link = await S(() => Promise.all([import('./js/store.js'), import('./js/money.js')]).then(([s, m]) => m.shareLink(s.db.bookings.find(x => x.title === 'Harbour Brewing brand film'), 'invoice')));
  const inv = await ctx.newPage(); inv.on('pageerror', e => errors.push('invoice.html: ' + e.message));
  await inv.goto(link.replace(/^https?:\/\/[^/]+\//, BASE)); await sleep(1200);
  const invText = await inv.locator('body').innerText();
  ok('1. …and on the client\'s link', /12 Dock Road/.test(invText) && /GST number: GB123456789/.test(invText), invText.slice(0, 200).replace(/\n/g, '|'));
  await inv.close();

  // ---------------------------------- 2. a client contact ----------------------------------
  await S(() => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(x => x.title === 'Corporate interviews'); b.client = 'Ana Ruiz'; delete b.clientId; delete b.clientLinkedAs; b.updatedAt = Date.now(); })));
  lines = await to('Corporate interviews');
  ok('2. a client contact with no address of her own: her company\'s', lines.slice(0, 4).join('|') === 'Ana Ruiz|12 Dock Road|Portside PS1 4AB|VAT number: GB123456789', lines.join('|'));
  await S(() => import('./js/store.js').then(s => s.update(D => { const p = D.crew.find(x => x.name === 'Ana Ruiz'); p.billingAddress = '1 Own Street\nTown'; p.updatedAt = Date.now(); })));
  lines = await to('Corporate interviews');
  ok('2. …with her own: hers', lines.slice(0, 3).join('|') === 'Ana Ruiz|1 Own Street|Town', lines.join('|'));

  // ---------------------------------- 3. by name, and nobody ----------------------------------
  lines = await to('Corporate headshots');
  ok('3. an old booking that finds its company by name gets its lines', lines.slice(0, 3).join('|') === 'Northline Legal|88 King Street, Level 9|City CT2 9LL' && !lines.some(l => / number: /.test(l)), lines.join('|'));
  const kiln = await S(() => Promise.all([import('./js/store.js'), import('./js/money.js')]).then(([s, m]) => { const b = s.db.bookings.find(x => x.title === 'Product shots'), t = m.billTo(b); return { to: m.snapshot(b, 'invoice').to, head: t.head, n: t.contacts.filter(x => x.name).length }; }));
  ok('3. a name that is nobody: just the name and the contacts, as in 1.7', kiln.to.length === 1 + Math.min(3, kiln.n) && kiln.to[0] === 'Kiln & Co', kiln.to.join('|'));

  // ---------------------------------- 4. from someone's link ----------------------------------
  await S(() => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(x => x.title === 'Harbour Brewing brand film'); b.shared = { ref: 'r1', at: Date.now(), producer: { name: 'Pat Lee', business: 'Pat Productions' }, sent: { client: 'Harbour Brewing Co.' }, contacts: [] }; b.updatedAt = Date.now(); })));
  lines = await to('Harbour Brewing brand film');
  ok('4. a booking from someone\'s link, headed to the producer: no billing lines', lines[0] === 'Pat Productions' && !lines.some(l => /Dock Road|number:/.test(l)), lines.join('|'));

  // ---------------------------------- 5. teams ----------------------------------
  const inTeam = can => S(c => import('./js/store.js').then(s => { const mine = s.personalDb(); const allow = new Set(c); s.showSpace({ id: 'stub', db: mine, can: w => allow.has(w), gate: () => true, allows: () => true, changed() {} }); }), can);
  await inTeam(['clients', 'groups', 'crew']);
  lines = await to('Corporate headshots');
  ok('5. without Money: no billing lines', lines.length >= 1 && !lines.some(l => /King Street/.test(l)), lines.join('|'));
  await inTeam(['money', 'groups', 'crew']);
  lines = await to('Corporate headshots');
  ok('5. Money but no client contacts shown: none either', !lines.some(l => /King Street/.test(l)), lines.join('|'));
  await inTeam(['money', 'clients', 'groups', 'crew']);
  lines = await to('Corporate headshots');
  ok('5. Money and client contacts: the lines', lines.includes('88 King Street, Level 9'), lines.join('|'));
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));

  // ---------------------------------- 6. lists ----------------------------------
  const named = await S(() => Promise.all([import('./js/store.js'), import('./js/money.js')]).then(([s, m]) => s.db.bookings.filter(b => !b.shared).map(b => m.billedName(b) === b.client).every(Boolean)));
  ok('6. the name beside a document in lists is the client, as before', named);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
