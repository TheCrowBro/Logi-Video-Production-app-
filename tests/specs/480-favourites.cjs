// Favourites (js/favs.js): each person's own bar of shortcuts on every page. Nothing of it shows, and its code is not
// fetched, until it is opened from the menu; the first choice brings the bar. Under the top bar on a wide screen, along the
// bottom edge on a phone, and there it covers nothing: what floats at the bottom stands above it, and the page ends
// above it. Pages, sections of Settings and new things can be kept, put in order and taken out, by touch and by
// keyboard. The list is part of the person's own data (js/store.js `favs`): in backups, kept by an erase as the display
// settings are, and changed with a tap also where Vdex is read-only. One this device had before that is taken in. (How it
// goes between devices: spec 488.)
const { chromium } = require('playwright');
const { acceptTerms, openMenu, menuClick } = require('../helpers.cjs');
const URL = process.env.VDEX_URL || 'http://localhost:8123/', S = process.env.S || '/tmp';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));

(async () => {
  const browser = await chromium.launch(), errors = [];
  const open = async ({ w, h, favs = null, scheme = 'dark', touch = false, still = true }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: touch, isMobile: touch, reducedMotion: still ? 'reduce' : 'no-preference' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(acceptTerms());
    await ctx.addInitScript(f => { localStorage.setItem('logi-tour', 'done'); if (f && !localStorage.getItem('spec-seeded')) { localStorage.setItem('spec-seeded', '1'); localStorage.setItem('logi-favs', JSON.stringify(f)); } }, favs);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
    page.on('dialog', d => d.accept());
    await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };
  const fetched = page => page.evaluate(() => performance.getEntriesByType('resource').some(r => /js\/favs\.js/.test(r.name)));
  const kept = page => page.evaluate(() => JSON.parse(localStorage.getItem('logi-favs')));
  const names = page => page.locator('#favs .fav-name').allInnerTexts();
  const inData = page => page.evaluate(() => import('./js/store.js').then(s => [...s.personalDb().favs].sort((a, b) => a.pos - b.pos).map(f => f.id)));
  const put = (l, page) => page.evaluate(x => import('./js/store.js').then(s => s.updatePersonal(d => { const now = Date.now(); for (const f of d.favs) if (!x.includes(f.id)) d.deleted[f.id] = Math.max(now, f.updatedAt + 1); d.favs = x.map((id, i) => ({ id, pos: (i + 1) * 1024, updatedAt: Math.max(now, (d.deleted[id] || 0) + 1) })); }, { pref: true })), l);
  const rect = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height), w: Math.round(r.width) }; }, sel);
  const at = page => page.evaluate(() => window.logiPage());
  const tapAdd = (page, text) => page.locator('.fav-sheet .fav-add', { hasText: text }).first().click();
  const closeSheet = async page => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.sheet')); };

  /* ------------------------------ a wide screen, from nothing ------------------------------ */
  let { ctx, page } = await open({ w: 1280, h: 860 });
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  ok('until a first favourite is chosen nothing of it is on the page, and its code is not fetched', (await page.locator('#favs').count()) === 0 && !(await fetched(page)));
  await openMenu(page);
  ok('the way to start is a row of the menu', (await page.locator('#favBtn .menu-name').innerText()) === 'Favourites');
  await page.keyboard.press('Escape');
  await menuClick(page, '#favBtn'); await page.waitForSelector('.sheet[aria-label="Favourites"]');
  ok('it opens the sheet, which says there are none yet and who the list is for', /None yet/.test(await page.locator('.fav-sheet').innerText()) && /every page of My Vdex, on this device\. Link cloud storage/.test(await page.locator('.fav-sheet').innerText()));
  const offered = await page.evaluate(() => ({ pages: [...document.querySelectorAll('.fav-sheet [data-at^="p:"]')].map(b => b.dataset.at.slice(2)), tabs: window.logiShell.tabs().map(t => t.id), team: document.querySelectorAll('.fav-sheet [data-at^="t:"]').length, pressed: [...document.querySelectorAll('.fav-add')].every(b => b.getAttribute('aria-pressed') === 'false') }));
  ok('every page of the Rolodex can be chosen, and nothing of a team outside one', offered.pages.join() === offered.tabs.join() && offered.team === 0 && offered.pressed, offered);
  await tapAdd(page, 'Equipment');
  ok('a tap adds it: the button is pressed, keeps the focus, and the bar comes at once', (await page.evaluate(() => document.activeElement.dataset.at + document.activeElement.getAttribute('aria-pressed'))) === 'p:geartrue' && (await names(page)).join() === 'Equipment');
  await tapAdd(page, 'Bookings'); await tapAdd(page, 'New booking'); await tapAdd(page, 'New equipment item');
  await page.locator('.fav-fold > summary', { hasText: 'Sections of Settings' }).click(); await tapAdd(page, 'Security'); await tapAdd(page, 'Quotes & invoices');
  ok('…and a fold stays open while things in it are chosen', await page.locator('.fav-fold', { hasText: 'Security' }).evaluate(d => d.open));
  ok('the list is kept in the order it was made, in the person\'s data and as this device\'s words', (await kept(page)).join() === 'p:gear,p:bookings,n:booking,n:item,s:Security,s:Quotes & invoices' && (await inData(page)).join() === (await kept(page)).join(), await kept(page));
  await page.locator('[data-at="upp:bookings"]').click();
  ok('▲ moves one up, and with nowhere further to go the focus is on its ▼', (await kept(page)).slice(0, 2).join() === 'p:bookings,p:gear' && (await page.evaluate(() => document.activeElement.dataset.at)) === 'downp:bookings');
  await page.locator('[data-at="offn:item"]').focus(); await page.keyboard.press('Enter');
  ok('✕ takes one out from the keyboard, and the focus goes to the next one\'s', !(await kept(page)).includes('n:item') && (await page.evaluate(() => document.activeElement.dataset.at)) === 'offs:Security');
  await page.locator('.fav-sheet').evaluate(e => { e.closest('.sheet-body').scrollTop = 0; }); await sleep(150);
  await page.screenshot({ path: S + '/favourites-edit-desktop-dark.png' });
  await closeSheet(page);

  const place = async () => ({ bar: await rect(page, '#favs'), nav: await rect(page, '#rolodex'), top: await rect(page, '.top'), order: await names(page) });
  const p0 = await place();
  ok('on a wide screen the bar is between the top bar and the Rolodex, in the order chosen', p0.bar.top >= p0.top.bottom - 1 && p0.nav.top >= p0.bar.bottom - 1 && p0.order.join() === 'Bookings,Equipment,New booking,Security,Quotes & invoices', p0);
  ok('the page on show is marked in it, and the star says what it would do', (await page.locator('#favs [aria-current=page]').innerText()).includes('Bookings') && (await page.locator('.fav-star').getAttribute('aria-label')) === 'Take Bookings out of your favourites');
  await page.evaluate(() => document.activeElement.blur()); await page.screenshot({ path: S + '/favourites-desktop-dark.png' });
  await page.locator('#favs .fav', { hasText: 'Equipment' }).click(); await page.waitForSelector('.page-card[aria-label=Equipment]');
  ok('a page opens with a tap, and the mark moves with it', (await at(page)) === 'gear' && (await page.locator('#favs [aria-current=page]').getAttribute('data-fav')) === 'p:gear' && (await page.evaluate(() => document.activeElement.dataset.fav)) === 'p:gear');
  await page.mouse.move(600, 600); await page.mouse.wheel(0, 700); await sleep(500);
  const p1 = await place();
  ok('scrolled down, the bar stays at the top while the Rolodex slides away behind it', p1.bar.top === 0 && p1.nav.bottom <= 1 && (await page.evaluate(() => scrollY)) > 200, p1);
  await page.mouse.wheel(0, -120); await sleep(500);
  const p2 = await place();
  ok('…and scrolled up, the Rolodex is back under it, not behind it', p2.bar.top === 0 && Math.abs(p2.nav.top - p2.bar.bottom) <= 1, p2);
  await page.locator('#favs .fav', { hasText: 'Security' }).click();
  await page.waitForFunction(() => document.querySelector('details[data-s="Security"]')?.open); await sleep(500);
  const sec = await rect(page, 'details[data-s="Security"] > summary'), p3 = await place();
  ok('a section of Settings opens, on screen and clear of both bars, with the focus on it', (await at(page)) === 'settings' && sec.top >= Math.max(p3.nav.bottom, p3.bar.bottom) - 1 && sec.bottom <= 860 && (await page.evaluate(() => document.activeElement.closest('details')?.dataset.s)) === 'Security', { sec, p3 });
  await page.locator('#favs .fav', { hasText: 'Quotes & invoices' }).click(); await page.waitForFunction(() => document.querySelector('details[data-s="Quotes & invoices"]')?.open);
  ok('…inside its group too', await page.locator('details[data-s="Work & billing"]').evaluate(d => d.open));
  // every section offered is one Settings has: a section renamed there must be renamed in js/favs.js
  const miss = await page.evaluate(async () => { const src = await (await fetch('js/favs.js')).text(), names = [...src.slice(src.indexOf('const SETTINGS'), src.indexOf('const admin')).matchAll(/\['([^']+)'/g)].map(m => m[1]); return { n: names.length, gone: names.filter(t => t !== 'Account' && !document.querySelector(`#page details[data-s="${t}"]`)) }; });
  ok('every section of Settings that is offered is there', miss.n >= 12 && miss.gone.length === 0, miss);
  await page.locator('#favs .fav', { hasText: 'New booking' }).click(); await page.waitForSelector('.sheet[aria-label="New booking"]');
  ok('New booking opens the form, on Bookings, and the bar behind it is out of reach', (await at(page)) === 'bookings' && await page.evaluate(() => document.getElementById('app').inert && document.getElementById('app').contains(document.getElementById('favs'))));
  await closeSheet(page);
  for (const [id, title, tab] of [['contact', 'New contact', 'crew'], ['cost', '', 'budget'], ['item', '', 'gear'], ['policy', '', 'insurance'], ['log', 'New timecode log', 'tcnotes'], ['venue', '', 'venues']]) {
    await put(['n:' + id, 'p:field'], page);
    await page.locator(`#favs [data-fav="n:${id}"]`).click(); await page.waitForSelector('.sheet .form-actions');
    ok(`${await page.locator('.fav-name').first().innerText()} opens its form`, (await at(page)) === tab, await at(page)); await closeSheet(page);
  }
  // the star
  await page.evaluate(() => window.logiGo('venues')); await sleep(200);
  await page.locator('.fav-star').click();
  ok('the star adds the page on show', (await kept(page)).join() === 'n:venue,p:field,p:venues' && (await page.locator('.fav-star.on').count()) === 1);
  await page.locator('.fav-star').click();
  ok('…and takes it out again', (await kept(page)).join() === 'n:venue,p:field' && (await page.locator('.fav-star.on').count()) === 0);
  // an entry of a newer Vdex, or of a page that is not here
  await put(['z:later', 'p:nowhere', 'p:me'], page);
  ok('one that is not here now is left out of the bar and kept in the list', (await names(page)).join() === 'Me');
  await page.locator('.fav-edit').click(); await page.waitForSelector('.fav-sheet');
  ok('…where the sheet shows it can be taken out', (await page.locator('.fav-row').count()) === 3 && (await page.locator('.fav-row', { hasText: 'Something not here now' }).count()) === 2);
  await page.locator('.sheet-help').click(); await page.waitForSelector('.tour-card'); await sleep(300); const said = await page.locator('.tour-card').innerText();
  ok('its ? explains the sheet', /favourites/i.test(said) && /in its order/.test(said), said); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.tour'));
  await closeSheet(page);
  ok('the sheet gives the focus back to the pencil', await page.evaluate(() => document.activeElement.classList.contains('fav-edit')));
  // another window changes the list while the sheet is open here: what is pressed next acts on the list as it is now
  await put(['p:me', 'p:gear', 'p:field'], page); await page.locator('.fav-edit').click(); await page.waitForSelector('.fav-sheet'); await page.locator('[data-at="downp:gear"]').focus();
  const other = await ctx.newPage(); await other.goto(URL); await other.waitForSelector('#favs'); await put(['p:gear', 'p:field', 'p:me'], other); await page.waitForFunction(() => document.querySelector('.fav-row').textContent.includes('Equipment'), null, { timeout: 3000 }).catch(() => {}); await other.close(); await page.bringToFront();
  ok('the sheet follows a change made in another window, the focus where it was', (await page.locator('.fav-row .grow').allInnerTexts()).join() === 'Equipment,Field,Me' && (await page.evaluate(() => document.activeElement.dataset.at)) === 'downp:gear', await page.locator('.fav-row .grow').allInnerTexts());
  await page.locator('[data-at="downp:gear"]').click();
  ok('…and ▼ moves the one it stands by', (await kept(page)).join() === 'p:field,p:gear,p:me', await kept(page)); await closeSheet(page);
  // Budget comes with a licence, and its form does not get round that
  await put(['n:cost', 'p:me'], page); await page.evaluate(async () => { const s = await import('./js/store.js'); s.setPaid(false, null, { links: false }); });
  await page.locator('#favs [data-fav="n:cost"]').click(); await page.waitForSelector('.bu-locked'); await sleep(400);
  ok('New cost without a licence shows the page that says so, and no form', (await page.locator('.sheet').count()) === 0); await page.evaluate(() => { document.querySelectorAll('.sheet .sheet-tools button:last-child').forEach(b => b.click()); });
  // a browser with no room left
  await page.evaluate(() => window.logiGo('venues')); await page.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'logi-favs') throw new DOMException('full', 'QuotaExceededError'); return window.realSet.call(this, k, v); }; });
  await page.locator('.fav-star').click();
  ok('with no room to keep the list, a change still holds while Vdex is open', (await names(page)).includes('Venues'), await names(page)); await page.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  // backups and an erase
  await put(['p:gear', 'z:later', 'p:me'], page);
  const back = await page.evaluate(async () => {
    const s = await import('./js/store.js'), file = JSON.parse(s.exportJSON()), list = () => s.personalDb().favs.slice().sort((a, b) => a.pos - b.pos).map(f => f.id).join(), out = { carried: file.favs.map(f => f.id).join() };
    document.querySelector('#favs .fav-star').click(); out.changed = list();                                                 // (Venues is on show: added)
    const old = JSON.parse(s.exportJSON()); delete old.favs; s.replaceAll(old); out.older = list();                          // a backup from before favourites
    s.replaceAll(file); out.restored = list(); out.bar = [...document.querySelectorAll('#favs .fav')].map(b => b.dataset.fav).join(); out.marked = !!s.personalDb().deleted['p:venues'];
    s.loadSample(); out.sample = list(); return out;
  });
  ok('a backup carries the list', back.carried === 'p:gear,z:later,p:me', back);
  ok('restoring one from before favourites leaves the list, and one that has it puts it back, on every device', back.changed === 'p:gear,z:later,p:me,p:venues' && back.older === back.changed && back.restored === 'p:gear,z:later,p:me' && back.bar === 'p:gear,p:me' && back.marked, back);
  ok('the example data leaves it too', back.sample === back.restored, back);
  await page.evaluate(() => { localStorage.setItem('logi-team-favs', '["p:gear"]'); localStorage.setItem('logi-team-favs-at', '{"v":1,"tid":"t","m":{}}'); });
  await Promise.all([page.waitForNavigation(), page.evaluate(() => import('./js/store.js').then(s => s.eraseAll()))]); await page.waitForSelector('#favs'); await sleep(300);
  ok('Erase leaves the person\'s own list, as it does the display settings, and takes a team\'s', (await kept(page)).join() === 'p:gear,z:later,p:me' && (await inData(page)).join() === 'p:gear,z:later,p:me' && await page.evaluate(() => localStorage.getItem('logi-team-favs') === null && localStorage.getItem('logi-team-favs-at') === null), [await kept(page), await inData(page)]);
  await put([], page); await page.evaluate(() => localStorage.setItem('logi-favs', '{broken')); await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(300);
  ok('a list that cannot be read is no list', (await page.locator('#favs').count()) === 0 && (await inData(page)).length === 0);
  await ctx.close();

  /* ------------------------------ a list from before it was part of the data; read-only ------------------------------ */
  ({ ctx, page } = await open({ w: 1280, h: 860, favs: ['z:later', 'p:venues', 7, 'p:me', 'p:me', 'p:gear'] })); await page.waitForSelector('#favs');
  const took = await page.evaluate(() => import('./js/store.js').then(s => s.personalDb().favs.map(f => [f.id, f.updatedAt])));
  ok('a list this device kept by itself becomes the person\'s, in its order, stamped older than anything done elsewhere', took.map(x => x[0]).join() === 'z:later,p:venues,p:me,p:gear' && took.every(x => x[1] === 1) && (await names(page)).join() === 'Venues,Me,Equipment', took);
  await page.evaluate(async () => { const s = await import('./js/store.js'); s.setGate(o => { if (!(o && o.quiet)) window.asked = 1; return false; }); await window.logiGo('bookings'); document.querySelector('#page > section').dataset.same = '1'; });
  await page.locator('.fav-star').click(); await sleep(200);
  ok('a tap on the star works while Vdex is read-only, asks for no licence, and does not draw the page again', (await inData(page)).join() === 'z:later,p:venues,p:me,p:gear,p:bookings' && await page.evaluate(() => !window.asked && document.querySelector('#page > section').dataset.same === '1'));
  // moved between two that stand on the same place (two devices' lists come together): the order is the one asked for
  await page.evaluate(() => import('./js/store.js').then(s => s.updatePersonal(d => { d.favs.forEach(f => { f.pos = 5; f.updatedAt = Date.now(); }); }, { pref: true })));
  await page.locator('.fav-edit').click(); await page.waitForSelector('.fav-sheet'); await page.locator('[data-at="downp:gear"]').click();
  ok('one moves where it is told to, also where several had the same place', (await inData(page)).join() === 'p:bookings,p:me,p:gear,p:venues,z:later', await inData(page)); await closeSheet(page);
  await ctx.close();

  /* ------------------------------ a phone ------------------------------ */
  const many = ['p:bookings', 'n:booking', 'p:gear', 'p:crew', 's:Security', 'p:tcnotes'];
  ({ ctx, page } = await open({ w: 375, h: 740, favs: many, touch: true }));
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  const vh = 740, b = await rect(page, '#favs');
  ok('at the next start the bar is there; on a phone it is along the bottom edge, one row, and nothing scrolls sideways', b.bottom === vh && b.left === 0 && b.right === 375 && b.h < 64 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), b);
  const hits = await page.evaluate(() => [...document.querySelectorAll('#favs button')].map(x => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  ok('its buttons are large enough to tap', hits.every(([w, h]) => w >= 44 && h >= 44), hits);
  await sleep(2800); await page.screenshot({ path: S + '/favourites-phone-dark.png' });
  await page.locator('#favs .fav').last().scrollIntoViewIfNeeded(); await page.locator('#favs .fav').last().tap(); await page.waitForSelector('.page-card[aria-label="TC Notes"]');
  ok('one off the end of the row is a swipe away', (await at(page)) === 'tcnotes');
  // the page's end, and what floats at the bottom
  await page.evaluate(() => window.logiGo('settings')); await sleep(300); await page.evaluate(() => scrollTo(0, 1e6)); await sleep(300);
  const last = await page.evaluate(() => Math.round(document.querySelector('#page > section').getBoundingClientRect().bottom));
  ok('the page scrolls until its last button is clear of the bar', last <= b.top, { last, top: b.top });
  const over = await page.evaluate(async () => {
    const U = await import('./js/util.js'); U.toast('A word'); const top = document.getElementById('favs').getBoundingClientRect().top, out = {};
    const u = document.createElement('div'); u.className = 'update-bar'; u.textContent = 'A new version'; const l = document.createElement('div'); l.className = 'update-bar licence-bar'; l.textContent = 'Licence'; document.body.append(u, l); document.body.classList.add('has-update-bar', 'has-licence-bar');
    for (const [k, e] of [['toast', document.querySelector('.toast')], ['update', u], ['licence', l]]) out[k] = top - e.getBoundingClientRect().bottom;
    u.remove(); l.remove(); document.body.classList.remove('has-update-bar', 'has-licence-bar'); return out;
  });
  ok('messages, the new-version bar and the licence bar stand above it', Object.values(over).every(x => x >= 0), over);
  const mark = await page.evaluate(async () => { const s = await import('./js/store.js'), m = await import('./js/pages/tcnotes.js'); s.upsert('logs', { id: 'fav-log', title: 'A log', created: '2026-01-01', rate: '25', mode: 'free', notes: [], take: 0, script: { name: 'S', paras: [...Array(40)].map((_, i) => ({ id: 'x' + i, text: 'A line to read ' + i })) } }); await m.openLog('fav-log', 'script'); await new Promise(r => setTimeout(r, 400)); document.querySelector('.sc-bar').parentElement.scrollIntoView({ block: 'start' }); await new Promise(r => setTimeout(r, 200)); const x = document.querySelector('.sc-bar'); return x && [x.getBoundingClientRect().bottom, document.getElementById('favs').getBoundingClientRect().top]; });
  ok('the script\'s Mark stands above it', mark && mark[0] <= mark[1] + 1, mark);
  const covers = () => page.evaluate(() => { const r = document.getElementById('favs').getBoundingClientRect(); return !document.elementFromPoint(r.left + 30, r.top + r.height / 2)?.closest('#favs'); });
  await page.evaluate(() => import('./js/prompter.js').then(m => m.openPrompter('fav-log'))); await page.waitForSelector('.prompter'); await sleep(200);
  ok('the prompter covers it', await covers());
  await page.reload(); await page.waitForSelector('#favs');
  await page.locator('.fav-edit').tap(); await page.waitForSelector('.fav-sheet'); await sleep(300);
  ok('a sheet covers it, and fits the phone', (await covers()) && await page.evaluate(() => { const s = document.querySelector('.sheet-body'); return s.scrollWidth <= s.clientWidth; }));
  await page.screenshot({ path: S + '/favourites-edit-phone-dark.png' });
  await closeSheet(page);
  await page.emulateMedia({ media: 'print' });
  ok('it is on no printed page', (await page.locator('#favs').isVisible()) === false);
  await page.emulateMedia({ media: null });
  // the last one taken out with the star
  await put(['p:gear'], page); await page.evaluate(() => window.logiGo('gear'));
  await page.locator('.fav-star').tap();
  ok('with the last one gone the bar goes, nothing is kept, and the focus is on the menu', (await page.locator('#favs').count()) === 0 && (await kept(page)) === null && (await page.evaluate(() => document.activeElement.id)) === 'menuBtn');
  await ctx.close();

  // more than fits on a wide screen, where the bar is part of the page
  ({ ctx, page } = await open({ w: 760, h: 700, favs: [...many, 'p:me', 'p:venues', 'n:policy', 's:Quotes & invoices', 'p:field'] })); await page.waitForSelector('#favs');
  ok('a long list on a wide screen does not widen the page', await page.evaluate(() => { const l = document.querySelector('.fav-list'); return l.scrollWidth > l.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]));
  await page.locator('.fav-list').hover(); await page.mouse.wheel(0, 3000); await sleep(300);
  ok('…and a mouse gets to its end with the wheel, the page staying where it is', await page.evaluate(() => { const l = document.querySelector('.fav-list'), e = l.lastElementChild.getBoundingClientRect(); return e.right <= l.getBoundingClientRect().right + 1 && scrollY === 0; }));
  await ctx.close();

  /* ------------------------------ light, and the lock ------------------------------ */
  ({ ctx, page } = await open({ w: 375, h: 740, favs: many, scheme: 'light', touch: true })); await sleep(300);
  await page.screenshot({ path: S + '/favourites-phone-light.png' });
  // with a PIN set, Lock covers it, and a start stops at the lock screen before any of it is drawn
  await page.evaluate(async () => { const l = await import('./js/lock.js'); await l.setPin('246813'); });
  await page.waitForSelector('#lockBtn:not([hidden])'); await page.locator('#lockBtn').tap(); await page.waitForSelector('.lock');
  ok('the lock screen covers the bar', await page.evaluate(() => { const r = document.getElementById('favs')?.getBoundingClientRect(); return !r || !document.elementFromPoint(40, r.top + 20).closest('#favs'); }));
  await page.reload(); await page.waitForSelector('.lock');
  ok('a start at the lock screen has no bar, until the PIN is given', (await page.locator('#favs').count()) === 0);
  await page.keyboard.type('246813'); await page.waitForSelector('#favs');
  await ctx.close();
  ok('no script errors', errors.length === 0, errors.slice(0, 5));
  /* ------------------------------ the Rolodex is drawn whole beside the bar ------------------------------ */
  // (The places are right either way: it is the browser that leaves out part of a card next to a wholly solid bar, so
  // the drum is photographed with the bar and without, and the two pictures compared.)
  for (const [w, scheme] of [[1280, 'dark'], [1280, 'light'], [760, 'dark'], [390, 'dark']]) {
    const shot = []; let withBar = null;
    for (const favs of [null, ['p:gear', 'n:booking']]) {
      const o = await open({ w, h: 800, favs, scheme, still: false }); /* (with motion on: the drum is drawn in layers only then) */ await o.page.waitForSelector('#rolodex .drum-btn'); if (favs) await o.page.waitForSelector('#favs .fav');
      await o.page.waitForFunction(() => document.fonts.status === 'loaded'); await sleep(700);
      const b = await o.page.evaluate(() => { const r = document.querySelector('.drum').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; });
      shot.push({ b, png: (await o.page.screenshot()).toString('base64') }); // (the whole window: with the bar outside the picture the fault does not show)
      if (favs) withBar = o; else await o.ctx.close();
    }
    const off = await withBar.page.evaluate(async two => {
      const px = []; for (const { b, png } of two) { const im = new Image(); im.src = 'data:image/png;base64,' + png; await im.decode(); const c = document.createElement('canvas'); c.width = b.width * 2; c.height = b.height * 2; const g = c.getContext('2d'); g.drawImage(im, -b.x * 2, -b.y * 2); px.push(g.getImageData(0, 0, c.width, c.height).data); }
      let n = px[0].length === px[1].length ? 0 : 1e9; for (let i = 0; i < px[0].length; i += 4) if (Math.max(Math.abs(px[0][i] - px[1][i]), Math.abs(px[0][i + 1] - px[1][i + 1]), Math.abs(px[0][i + 2] - px[1][i + 2])) > 12) n++; return n;
    }, shot);
    ok(`the Rolodex looks the same with the bar as without it (${w} px, ${scheme})`, off < 200, off); await withBar.ctx.close();
  }

  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
