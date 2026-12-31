// A person's own favourites (js/favs.js, js/store.js `favs`) on all their devices, through the cloud storage their data
// goes through anyway: one device's list reaches another and its bar comes without a restart; two changed while apart end
// with one list, and then both rest; what one took out the other does not bring back; an entry one device does not know
// stays; a copy written by a Vdex from before favourites loses nothing; and with a PIN the list is in the encrypted copy.
const { chromium } = require('playwright');
const { acceptTerms, openMenu, menuClick } = require('../helpers.cjs');
const URL = process.env.VDEX_URL || 'http://localhost:8123/', S = process.env.S || '/tmp';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));

(async () => {
  const browser = await chromium.launch(), errors = [], cloud = { text: null, writes: 0 };
  const device = async (favs = null) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(acceptTerms());
    await ctx.addInitScript(f => { localStorage.setItem('logi-tour', 'done'); if (f && !localStorage.getItem('spec-seeded')) { localStorage.setItem('spec-seeded', '1'); localStorage.setItem('logi-favs', JSON.stringify(f)); } }, favs);
    await ctx.exposeFunction('cloudRead', () => cloud.text); await ctx.exposeFunction('cloudWrite', t => { cloud.text = t; cloud.writes++; });
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    const start = async () => { await page.waitForSelector('#rolodex .drum-btn'); await page.evaluate(async () => { window.V = await import('./js/store.js'); }); };
    await page.goto(URL); await start();
    const d = { ctx, page, start };
    d.link = () => page.evaluate(() => { V.cloud.adapter = { id: 'fake', label: 'Fake', ready: async () => true, read: async () => { const t = await window.cloudRead(); return t ? JSON.parse(t) : null; }, write: t => window.cloudWrite(t) }; return V.sync(); });
    d.sync = () => page.evaluate(() => V.sync()); d.unlink = () => page.evaluate(() => { V.cloud.adapter = null; });
    d.list = () => page.evaluate(() => [...V.personalDb().favs].sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1)).map(f => f.id).join());
    d.words = () => page.evaluate(() => (JSON.parse(localStorage.getItem('logi-favs')) || []).join());
    d.names = async () => (await page.locator('#favs .fav-name').allInnerTexts()).join();
    d.fetched = () => page.evaluate(() => performance.getEntriesByType('resource').some(r => /js\/favs\.js/.test(r.name)));
    d.sheet = async () => { if (await page.locator('.fav-sheet').count()) return; if (await page.locator('.fav-edit').count()) await page.locator('.fav-edit').click(); else { await openMenu(page); await menuClick(page, '#favBtn'); } await page.waitForSelector('.fav-sheet'); };
    d.tap = async id => { await d.sheet(); await page.evaluate(x => document.querySelector(`.fav-sheet .fav-add[data-at="${x}"]`).click(), id); };
    d.press = async at => { await d.sheet(); await page.locator(`[data-at="${at}"]`).click(); };
    d.says = async () => { await d.sheet(); return page.locator('.fav-sheet > p').first().innerText(); };
    d.close = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.sheet')); };
    return d;
  };
  const a = await device(['p:gear', 'p:bookings']), b = await device();

  /* one device's list reaches the other */
  ok('with no cloud storage linked the sheet says the list is on this device, and what would change that', /on every page of My Vdex, on this device\. Link cloud storage to have it on your others\./.test(await a.says()), await a.says());
  await a.link();
  ok('…and once it is linked, that it is on all of them, in the sheet still open', /on every page of My Vdex, on all your devices\./.test(await a.says()), await a.says());
  await a.page.evaluate(() => V.setPaid(false, null, { links: false }));
  ok('…and while it is paused, that it goes to no other', /on this device\. Your cloud storage is paused/.test(await a.says()), await a.says());
  await a.page.evaluate(() => V.setPaid(true)); await a.close();
  ok('a device with no list has fetched nothing for one', (await b.page.locator('#favs').count()) === 0 && !(await b.fetched()));
  await b.link(); await b.page.waitForSelector('#favs', { timeout: 5000 }).catch(() => {});
  ok('the list this device kept by itself reaches another as they sync, and its bar comes without a restart', (await b.names()) === 'Equipment,Bookings' && (await b.words()) === 'p:gear,p:bookings', await b.names());
  await b.page.reload(); await b.start(); await b.page.waitForSelector('#favs');
  ok('…and is there at that one\'s next start', (await b.names()) === 'Equipment,Bookings'); await b.link();

  /* both changed while apart */
  await a.unlink(); await b.unlink();
  await a.tap('p:crew'); await b.tap('p:venues'); await a.press('offp:gear'); await b.press('upp:bookings'); await b.tap('p:me'); await b.press('offp:me');
  await a.link(); await b.link(); await a.sync(); await b.sync();
  const la = await a.list(), lb = await b.list();
  ok('two devices changed while apart end with one list: what each added is in it, what one took out is not, and the order is the same', la === lb && la === 'p:bookings,p:crew,p:venues' && (await a.words()) === la && (await b.words()) === la, [la, lb]);
  await sleep(1200); const quiet = cloud.writes; for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); }
  ok('…and then neither has anything more to send', cloud.writes === quiet, [quiet, cloud.writes]);
  ok('the sheet open on one follows what the other did', (await b.page.locator('.fav-row .grow').allInnerTexts()).length === 3 && (await a.names()) === (await b.names()));
  // moved on one, taken out later on the other: the later stands
  await a.unlink(); await b.unlink(); await a.press('downp:bookings'); await sleep(20); await b.press('offp:bookings'); await b.link(); await a.link(); await b.sync();
  ok('one moved on a device and taken out on the other later is out', (await a.list()) === 'p:crew,p:venues' && (await b.list()) === 'p:crew,p:venues', [await a.list(), await b.list()]);

  /* a third, with a list of its own that knows nothing of any of this */
  const c = await device(['p:gear', 'p:me', 'p:crew', 's:Security']); await c.link(); await a.sync();
  ok('a device that comes with an older list adds what is new in it, and brings back nothing that was taken out', (await c.list()) === (await a.list()) && (await c.list()).split(',').sort().join() === 'p:crew,p:venues,s:Security', await c.list());

  /* what a device does not know, and what an older Vdex does not carry */
  await a.page.evaluate(() => V.updatePersonal(d => { d.favs.push({ id: 'p:not-made-yet', pos: 1, updatedAt: Date.now(), hue: 3 }); }, { pref: true })); await a.sync(); await b.sync(); await b.tap('p:field'); await b.sync(); await a.sync();
  ok('an entry a device does not know goes through it whole', (await a.page.evaluate(() => V.personalDb().favs.find(f => f.id === 'p:not-made-yet').hue)) === 3 && (await b.names()).split(',').length === 4 && (await b.list()).startsWith('p:not-made-yet,'), await b.list());
  const full = await a.list(); { const old = JSON.parse(cloud.text); delete old.favs; cloud.text = JSON.stringify(old); }   // (what 1.8.3 writes: it knows no `favs`, and keeps the marks)
  await b.sync();
  ok('a copy an older Vdex wrote without the list takes it from no device, and the list goes back into it', (await b.list()) === full && JSON.parse(cloud.text).favs.length === full.split(',').length, await b.list());

  /* with a PIN */
  await b.close(); await b.page.evaluate(async () => { const l = await import('./js/lock.js'); await l.setPin('246813'); });
  await b.tap('p:insurance'); await b.close(); await sleep(1500); await b.page.reload(); await b.page.waitForSelector('.lock');
  ok('with a PIN nothing of the list is drawn before it is given', (await b.page.locator('#favs').count()) === 0);
  await b.page.evaluate(() => localStorage.removeItem('logi-favs')); // (so that it can only come from the encrypted copy)
  await b.page.keyboard.type('246813'); await b.page.keyboard.press('Enter'); await b.page.waitForFunction(() => !document.querySelector('.lock')); await b.page.evaluate(async () => { window.V = await import('./js/store.js'); V.touch(); });
  await b.page.waitForSelector('#favs', { timeout: 5000 }).catch(() => {});
  ok('…and it is in the encrypted copy, which brings the bar back', (await b.list()).split(',').includes('p:insurance') && (await b.names()).includes('Insurance'), [await b.list(), await b.names()]);
  ok('no script errors', !errors.length, errors);
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
