// The Budget section on the drum (js/pages/budget.js): where it sits and that its code loads only when it is opened;
// adding a cost (the category remembered for its supplier, a receipt photo shrunk and kept on this device only),
// a journey, a regular cost paid at a higher price (a gentle warning, dismissed), gear to save for bought into
// Equipment, the tax rate from its settings; the search finds what it holds; and the licence: during the trial it
// works, after it the section explains itself and offers the licence (never a blank page).
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async ({ desktop = null, width = 420 } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: 'block' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    if (desktop) await ctx.addInitScript(st => { window.vdexDesktop = { platform: 'linux', updateState: async () => ({ status: 'current' }), checkForUpdates: async () => ({}), onStatus: () => () => {}, licence: { state: async () => window.__lic || st, onChange: () => () => {}, code: async () => '', buy: async () => true, recheck: async () => window.__lic || st, enter: async () => ({}), release: async () => st } }; }, desktop);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    const reqs = []; page.on('request', q => reqs.push(q.url()));
    await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
    if (desktop) { await page.evaluate(() => import('./js/licence.js').then(m => m.initLicence())); await sleep(500); }
    return { ctx, page, reqs };
  };
  const form = (page, key) => page.locator(`.sheet form [data-key="${key}"]`);
  const save = async page => { await page.locator('.sheet form [type=submit]').click(); await sleep(250); };

  let { ctx, page, reqs } = await open();
  let r = await page.evaluate(() => [...document.querySelectorAll('#rolodex .tab')].map(t => t.getAttribute('aria-label')).join('|'));
  ok('Budget is on the drum, after Bookings, as section 2 of 10', /^Bookings, section 1 of 10\|Budget, section 2 of 10\|Contacts, section 3 of 10/.test(r), r);
  r = await page.evaluate(() => [...document.querySelectorAll('#rolodex .tab')].map(t => t.getAttribute('aria-label').replace(/, section \d+ of \d+$/, '')));
  ok('the drum holds its ten sections in alphabetical order of their names', r.join() === 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Me,Settings,TC Notes,Venues' && r.join() === [...r].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).join(), r);
  ok('its code and its stylesheet are not loaded at the start', !reqs.some(u => /budget(-calc)?\.(js|css)/.test(u)), reqs.filter(u => /budget/.test(u)));
  await page.evaluate(() => window.logiGo('budget'));
  await page.waitForSelector('.bu-page');
  ok('…and load when it is opened, drawn with its figures and the planning-estimate words', reqs.some(u => /pages\/budget\.js/.test(u)) && reqs.some(u => /budget-calc\.js/.test(u)) && reqs.some(u => /budget\.css/.test(u)) && /A planning estimate, not tax advice\./.test(await page.locator('#page').innerText()));
  r = await page.evaluate(() => localStorage.getItem('logi-tab'));
  ok('the section is remembered by its name', r === 'budget', r);
  // A section remembered by 1.7.12 or earlier is a number: where it stood on the drum then, before Budget and before the
  // sections were put in alphabetical order. It still opens that section.
  const startsOn = async v => { await page.evaluate(x => localStorage.setItem('logi-tab', x), v); await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(400); return page.evaluate(() => window.logiShell.current()); };
  r = [await startsOn('0'), await startsOn('3'), await startsOn('4'), await startsOn('5'), await startsOn('8'), await startsOn('venues'), await startsOn('budget')];
  ok('…and a number saved by 1.7.12 or earlier still opens the section that stood there then (Bookings, Venues, Insurance, Me, Settings)', r.join() === 'bookings,venues,insurance,me,settings,venues,budget', r);
  await page.waitForSelector('.bu-page');

  // A cost, its supplier's category remembered.
  await page.locator('#page .page-head .btn.primary').click();
  await form(page, 'amount').fill('85'); await form(page, 'supplier').fill('EditCo'); await form(page, 'cat').selectOption('Software & subscriptions'); await form(page, 'note').fill('Editing software');
  await save(page);
  r = await page.evaluate(async () => { const s = await import('./js/store.js'); return { costs: s.db.costs.map(c => [c.amount, c.cat, c.kind]), sup: s.db.finance.suppliers }; });
  ok('+ Cost adds a business cost, and the category is remembered for its supplier', JSON.stringify(r.costs) === '[[85,"Software & subscriptions","cost"]]' && r.sup.editco === 'Software & subscriptions', r);
  await page.locator('#page .page-head .btn.primary').click();
  await form(page, 'supplier').fill('editco '); await form(page, 'supplier').dispatchEvent('change');
  r = await form(page, 'cat').inputValue();
  ok('…and chosen by itself the next time that supplier is typed', r === 'Software & subscriptions', r);
  // A receipt photo, shrunk and kept on the device.
  const big = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 3200; c.height = 2400; const g = c.getContext('2d'); for (let i = 0; i < 200; i++) { g.fillStyle = `hsl(${i * 7},60%,50%)`; g.fillRect((i * 97) % 3200, (i * 53) % 2400, 300, 200); } return c.toDataURL('image/png').split(',')[1]; });
  await form(page, 'amount').fill('20');
  await page.locator('.sheet .bu-file').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(big, 'base64') });
  await page.waitForFunction(() => /Photo ready/.test(document.querySelector('.bu-photo-note').textContent));
  await save(page); await sleep(300);
  r = await page.evaluate(async () => {
    const s = await import('./js/store.js'), b = await import('./js/pages/budget.js'), c = s.db.costs.find(x => x.amount === 20), blob = await b.getReceipt(c.id), bmp = await createImageBitmap(blob);
    return { flag: c.receipt === true, type: blob.type, kb: Math.round(blob.size / 1024), w: bmp.width, h: bmp.height, inBackup: /data:image|receipt\.png/.test(s.exportJSON()), inLocal: /data:image/.test(localStorage.getItem('logi-db-v1')) };
  });
  ok('a receipt photo is shrunk (3200 → 1600 pixels wide, a JPEG) and kept on this device', r.flag && r.type === 'image/jpeg' && r.w === 1600 && r.h === 1200 && r.kb < 1500, r);
  ok('…never in the database, its backup or the cloud copy', !r.inBackup && !r.inLocal, r);
  await page.evaluate(() => { document.getElementById('bu-costs').open = true; });
  await page.locator('#bu-costs [aria-label="Show the receipt photo"]').click();
  r = await page.locator('.sheet img.bu-receipt').getAttribute('alt').catch(() => '');
  ok('the receipt button shows the photo, described in words', /^Receipt: editco, \$20\.00/.test(r || ''), r);
  await page.keyboard.press('Escape'); await sleep(200);

  r = await page.evaluate(async () => {
    const s = await import('./js/store.js'), b = await import('./js/pages/budget.js'), c = s.db.costs.find(x => x.receipt);
    const idb = () => new Promise(res => { const q = indexedDB.open('logi', 1); q.onsuccess = () => res(q.result); });
    const d = await idb(); await new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(new Blob(['x']), 'receipt:gone1'); t.oncomplete = res; }); d.close();
    s.update(x => { x.deleted.gone1 = Date.now(); });
    await b.sweepReceipts(true);
    return { gone: !(await b.getReceipt('gone1')), kept: !!(await b.getReceipt(c.id)) };
  });
  ok('the photo of a cost deleted on another device is removed here too; the others stay', r.gone && r.kept, r);

  // A journey.
  await page.locator('#page .more-btn').click(); await page.getByRole('menuitem', { name: /Log a journey/ }).click();
  await form(page, 'from').fill('Home'); await form(page, 'to').fill('Venue'); await form(page, 'distance').fill('10'); await form(page, 'rate').fill('0.5');
  await save(page);
  await page.evaluate(() => { document.getElementById('bu-miles').open = true; });
  r = await page.locator('#bu-miles .bu-mile').innerText();
  ok('a journey is logged at the rate typed, and counts as a cost', /Home → Venue, 10 miles/.test(r) && /\$5\.00/.test(r), r);

  // A regular cost, paid at a higher price.
  await page.locator('#page .more-btn').click(); await page.getByRole('menuitem', { name: /Add a regular cost/ }).click();
  await form(page, 'name').fill('Cloud drive'); await form(page, 'amount').fill('20'); await form(page, 'next').fill('2026-12-20');
  await save(page);
  await page.evaluate(() => { document.getElementById('bu-regular').open = true; });
  await page.locator('#bu-regular .bu-regular', { hasText: 'Cloud drive' }).getByRole('button', { name: 'Paid it' }).click();
  await form(page, 'amount').fill('25'); await save(page);
  r = await page.evaluate(async () => { const s = await import('./js/store.js'), g = s.db.regulars[0]; return { next: g.next, amount: g.amount, was: g.was, cost: s.db.costs.some(c => c.regularId === g.id && c.amount === 25), warn: [...document.querySelectorAll('.bu-warn')].map(w => w.textContent).join('|') }; });
  ok('Paid it adds the payment to the costs and starts the next round', r.next === '2027-01-20' && r.cost, r);
  ok('…and a higher price is remembered, with a gentle warning that it went up', r.amount === 25 && r.was === 20 && /Cloud drive went up from \$20\.00 to \$25\.00/.test(r.warn), r);
  await page.locator('.bu-warn', { hasText: 'Cloud drive' }).getByRole('button', { name: 'OK' }).click(); await sleep(200);
  ok('…which OK dismisses', (await page.locator('.bu-warn', { hasText: 'Cloud drive' }).count()) === 0);

  // Gear to save for, then bought.
  await page.locator('#page .more-btn').click(); await page.getByRole('menuitem', { name: /Gear to save for/ }).click();
  await form(page, 'name').fill('Drone'); await form(page, 'price').fill('1200'); await form(page, 'monthly').fill('100'); await save(page);
  await page.evaluate(() => { document.getElementById('bu-gear').open = true; });
  await page.locator('#bu-gear .bu-plan').getByRole('button', { name: 'Add savings' }).click(); await form(page, 'amount').fill('300'); await save(page);
  r = await page.locator('#bu-gear .bu-plan').innerText();
  ok('a gear plan shows what is saved and what to put aside each month', /\$300\.00 saved of \$1,200\.00/.test(r) && /\$100\.00 a month/.test(r), r);
  await page.locator('#bu-gear .bu-plan').getByRole('button', { name: 'Bought it' }).click(); await form(page, 'price').fill('1150'); await save(page);
  r = await page.evaluate(async () => { const s = await import('./js/store.js'), g = s.db.gear.find(x => x.name === 'Drone'), p = s.db.gearPlans[0]; return { g: g && [g.value, g.purchased === new Date().toISOString().slice(0, 10) || !!g.purchased, g.qty], bought: !!p.boughtAt && p.gearId === (g && g.id), cost: s.db.costs.some(c => c.cat === 'Gear' && c.amount === 1150) }; });
  ok('Bought it puts the item in Equipment with its price and date, and counts it as a cost', JSON.stringify(r.g) === '[1150,true,1]' && r.bought && r.cost, r);

  // The tax rate.
  await page.locator('#page .more-btn').click(); await page.getByRole('menuitem', { name: /Budget settings/ }).click();
  await form(page, 'taxRate').fill('20'); await form(page, 'taxRate2').fill('5'); await save(page);
  r = await page.locator('.bu-stats').innerText();
  ok('the tax rates typed in Budget settings set aside a share of the profit', /set aside for tax \(25%\)/.test(r), r);

  // Search.
  await page.evaluate(() => window.logiGo('bookings')); await sleep(300);
  await page.evaluate(() => window.logiSearch.open()); await page.locator('.search-panel input, #searchBox, .search-sheet input').first().fill('cloud drive').catch(() => {});
  await sleep(400);
  r = await page.evaluate(() => [...document.querySelectorAll('[class*=search] button, [class*=search] [role=option]')].map(b => b.textContent).filter(t => /Cloud drive/.test(t)).length);
  ok('the search finds a regular cost under Budget', r > 0, r);
  if (r) { await page.locator('[class*=search] button, [class*=search] [role=option]', { hasText: 'Cloud drive' }).first().click(); await sleep(800); }
  r = await page.evaluate(() => ({ page: window.logiPage(), open: document.getElementById('bu-regular')?.open, found: !!document.querySelector('#bu-regular .found') }));
  ok('…and opens it in its place', r.page === 'budget' && r.open && r.found, r);

  // Keyboard: a fold opens with Enter.
  await page.evaluate(() => { const d = document.getElementById('bu-jobs'); d.open = false; d.querySelector('summary').focus(); });
  await page.keyboard.press('Enter'); await sleep(100);
  ok('a fold opens from the keyboard', await page.evaluate(() => document.getElementById('bu-jobs').open));
  await ctx.close();

  // Phone width, larger text and the dark theme.
  for (const [text, scheme] of [['normal', 'light'], ['large', 'dark'], ['xlarge', 'dark']]) {
    ({ ctx, page } = await open({ width: 320 }));
    await page.evaluate(([t, s]) => { localStorage.setItem('logi-prefs', JSON.stringify({ text: t, scheme: s })); }, [text, scheme]);
    await page.evaluate(async () => { const s = await import('./js/store.js'); s.loadSample(); s.update(d => { d.costs.push({ id: 'x1', kind: 'cost', date: new Date().toISOString().slice(0, 10), amount: 123456.78, cat: 'Media & storage', supplier: 'A supplier with a long, long name that has to wrap', updatedAt: Date.now() }); d.regulars.push({ id: 'q1', name: 'Subscription with a long name', amount: 30, every: 'month', updatedAt: Date.now() }); d.gearPlans.push({ id: 'p1', name: 'Cinema camera', price: 9000, updatedAt: Date.now() }); d.finance = { taxRate: 20, limits: { 'Media & storage': 100 }, updatedAt: Date.now() }; }); });
    await page.reload(); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => window.logiGo('budget')); await page.waitForSelector('.bu-page');
    await page.evaluate(() => document.querySelectorAll('#page details').forEach(d => { d.open = true; }));
    await sleep(300);
    r = await page.evaluate(() => {
      const small = [...document.querySelectorAll('#page button, #page select, #page summary')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent.trim().slice(0, 30) + ':' + Math.round(b.getBoundingClientRect().height));
      const lum = c => { const srgb = /^color\(srgb/.test(c); const [r, g, b] = c.match(/\d*\.?\d+(e-?\d+)?/g).slice(0, 3).map(Number).map(v => { v = srgb ? v : v / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return 'rgb(255,255,255)'; };
      const ratio = el => { const a = lum(getComputedStyle(el).color), b = lum(bgOf(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
      const texts = [...document.querySelectorAll('#page .bu-page p, #page .bu-page li, #page .bu-page strong, #page .bu-page .stat span, #page .bu-page .stat b, #page .twirl-sub')].filter(e => e.offsetParent && !e.closest('.warn'));
      const low = texts.map(e => [e.textContent.slice(0, 25), Math.round(ratio(e) * 10) / 10]).filter(([, v]) => v < 4.5);
      return { wide: document.documentElement.scrollWidth, small, low, scheme: document.documentElement.dataset.scheme, warn: !!document.querySelector('.bu-warn') };
    });
    ok(`320 pixels wide, ${text} text, ${scheme}: nothing wider than the screen`, r.wide <= 320, r.wide);
    ok(`…every button, choice and fold at least 44 pixels tall`, r.small.length === 0, r.small);
    ok(`…and the text readable against its background (4.5:1 or more)`, r.low.length === 0 && r.scheme === scheme, r.low);
    if (text === 'normal') ok('a category at 80% of its limit shows a warning', r.warn);
    if (text === 'normal') {
      const all = await page.evaluate(async () => {
        const lum = c => { const srgb = /^color\(srgb/.test(c); const [a, b, d] = c.match(/\d*\.?\d+(e-?\d+)?/g).slice(0, 3).map(Number).map(v => { v = srgb ? v : v / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
        const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return 'rgb(255,255,255)'; };
        const ratio = el => { const a = lum(getComputedStyle(el).color), b = lum(bgOf(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
        const out = [], R = document.documentElement;
        for (const p of (await import('./js/a11y.js')).PALETTES.map(x => x.id)) for (const sc of ['light', 'dark']) { R.dataset.palette = p; R.dataset.scheme = sc; for (const e of document.querySelectorAll('#page .bu-page p, #page .bu-page li, #page .bu-page strong, #page .bu-page .stat span, #page .bu-page .stat b, #page .twirl-sub')) if (e.offsetParent && !e.closest('.warn') && ratio(e) < 4.5) out.push(`${p}/${sc}: ${e.textContent.slice(0, 20)}`); }
        return out;
      });
      ok('…and in every colour palette, light and dark', all.length === 0, all.slice(0, 5));
    }
    await ctx.close();
  }

  // The licence. During the trial: the section works.
  ({ ctx, page } = await open({ desktop: { enabled: true, mode: 'trial', canEdit: true, trialLeft: 20, seats: 3 } }));
  await page.evaluate(() => window.logiGo('budget')); await sleep(600);
  ok('during the free trial the Budget section works', (await page.locator('.bu-page').count()) === 1 && (await page.locator('.bu-locked').count()) === 0);
  await ctx.close();
  // After it, without a licence: what it does, and the way to a licence.
  ({ ctx, page } = await open({ desktop: { enabled: true, mode: 'ended', canEdit: false, trialLeft: 0, seats: 3 } }));
  await page.evaluate(() => window.logiGo('budget')); await sleep(600);
  r = await page.locator('#page').innerText();
  ok('after the trial, without a licence, the section says what it does and that it comes with a licence (no figures)', (await page.locator('.bu-locked').count()) === 1 && /Budget comes with a Vdex licence/.test(r) && /year in review/.test(r) && (await page.locator('.bu-page').count()) === 0, r);
  await page.getByRole('button', { name: 'Get a licence' }).click(); await sleep(400);
  r = await page.locator('.licence-needed').innerText().catch(() => '');
  ok('…Get a licence offers Buy and Enter licence code', /The Budget section comes with a Vdex licence/.test(r) && (await page.locator('.licence-needed').getByRole('button', { name: /Buy/ }).count()) > 0 && (await page.locator('.licence-needed').getByRole('button', { name: /licence code/i }).count()) > 0, r);
  await page.keyboard.press('Escape'); await sleep(200);
  // A licence arrives: the page shows the section without being left.
  await page.evaluate(() => { window.__lic = { enabled: true, mode: 'licensed', canEdit: true, trialLeft: 0, seats: 3, licence: { name: 'Jo', email: 'jo@example.com', seats: 3 } }; return import('./js/licence.js').then(m => m.initLicence && m.licencePanel && null); });
  await page.evaluate(async () => { const m = await import('./js/store.js'); m.setPaid(true, null, { links: true }); });
  await sleep(400);
  ok('…and once there is a licence the section appears in place', (await page.locator('.bu-page').count()) === 1 && (await page.locator('.bu-locked').count()) === 0);
  await ctx.close();

  ok('no errors on the pages', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
