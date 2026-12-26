// A lot of data, on the browser's real storage limit (nothing here pretends to be full but where it says so):
//  1. years of bookings with a PIN: the encrypted copy is kept, so hiding or locking Vdex takes the plain one off the disk,
//     and a new start with the PIN brings everything back;
//  2. a little data is kept as it always was, and what an older Vdex left opens;
//  3. a copy that an older Vdex in another window could not read, and put aside, is taken in at the next start or return: its records and its
//     sign-ins, with a window of the real older Vdex (its three modules, tests/fixtures/lock-1.8.1) open beside this one;
//  4. a browser that cannot squeeze says so as before, and nothing is lost;
//  5. whether an import fits is asked of the storage as it will really be filled;
//  6. Equipment with hundreds of items stays where it was when something changes.
const { chromium } = require('playwright');
const { TERMS_RECORD, acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/', PIN = '246810', sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
// Bookings as people write them, from a fixed run of numbers: words, times, kit, stages, a budget and an invoice.
const many = `window.__many = (n, from = 0) => { let x = 7 + from; const r = k => (x = (x * 1103515245 + 12345) % 2147483648) % k, W = 'harbour wedding kitchen interview sunset drone bride product launch studio roof garden speech band rain backup lens light audio client agency school race boat market night early call parking stairs power quiet window mirror colour grade edit delivery archive permit tide ferry coffee lunch crew van'.split(' '), say = k => Array.from({ length: k }, () => W[r(W.length)]).join(' '), id = () => Array.from({ length: 12 }, () => '0123456789abcdefghijklmnopqrstuvwxyz'[r(36)]).join('');
  return Array.from({ length: n }, (_, i) => { const y = 2018 + (i + from) % 9, date = y + '-' + String(1 + r(12)).padStart(2, '0') + '-' + String(1 + r(28)).padStart(2, '0'); return { id: 'b' + (i + from) + id(), title: say(4), client: say(2), type: 'Wedding', status: 'Confirmed', date, start: '08:' + (10 + r(49)), end: '18:' + (10 + r(49)), location: r(300) + ' ' + say(3), notes: say(40), fee: 400 + r(4000), gear: [id(), id(), id(), id()], crew: [id(), id()], checklist: { pre: Array.from({ length: 6 }, () => ({ id: id(), text: say(4), done: !!r(2) })) }, schedule: Array.from({ length: 5 }, () => ({ id: id(), at: (9 + r(9)) + ':' + (10 + r(49)), what: say(4) })), stakeholders: [{ id: id(), name: say(2), role: 'Client', phone: '555 0' + r(99999) }], invoice: { no: 'INV-' + (1000 + i + from), lines: Array.from({ length: 3 }, () => ({ id: id(), text: say(4), qty: 1 + r(3), price: r(900) })), updatedAt: 1700000000000 + r(1e9) }, updatedAt: 1700000000000 + r(1e9) }; }); };`;
(async () => {
  const browser = await chromium.launch(), errors = [];
  const setVis = (page, hidden) => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  const open = async ({ pin = true, before = null, sw = 'allow' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: sw });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(t => { if (localStorage.getItem('spec-seeded')) return; localStorage.setItem('spec-seeded', '1'); localStorage.setItem('logi-tour', 'done'); localStorage.setItem('vdex-seen-version', '9999'); localStorage.setItem('logi-terms', t); localStorage.setItem('logi-lock-setup', 'skip'); }, TERMS_RECORD);
    await ctx.addInitScript(many); if (before) await ctx.addInitScript(before);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    if (pin) await page.evaluate(p => import('./js/lock.js').then(l => l.setPin(p)), PIN);
    return page;
  };
  const fill = (page, n) => page.evaluate(n => import('./js/store.js').then(s => s.update(d => { d.bookings = window.__many(n); })), n);
  const disk = page => page.evaluate(() => { const v = localStorage.getItem('logi-vault'), p = localStorage.getItem('logi-db-v1'); let ver = 0; try { ver = JSON.parse(v).v; } catch { /* none */ } return { plain: p === null ? null : p.length, vault: v === null ? null : v.length, v: ver, aside: localStorage.getItem('logi-vault-broken') !== null }; });
  const sum = page => page.evaluate(() => import('./js/store.js').then(async s => ({ n: s.db.bookings.length, hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(s.db.bookings))))].slice(0, 8).join('.') })));
  const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v || Date.now() > end) return v; await sleep(50); } };
  const enter = async page => { await page.waitForSelector('.lock .key'); await page.keyboard.type(PIN); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await page.waitForFunction(() => !document.querySelector('.lock'), null, { timeout: 60000 }); };
  const toasts = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));

  /* --- 1. --- */
  { const page = await open(); await fill(page, 2000); const said = []; for (let i = 0; i < 12; i++) { await sleep(150); said.push(await toasts(page)); }
    const was = await sum(page), up = await disk(page);
    ok('2,000 bookings with a PIN: the encrypted copy is kept beside the plain one, and nobody is told that there is no room', up.vault > 0 && up.v === 2 && up.plain > 2.8e6 && !said.some(t => /Not enough storage/.test(t)), up);
    await setVis(page, true); const gone = await until(async () => (await disk(page)).plain === null), hidden = await disk(page);
    ok('…hidden, the plain one is off the disk', gone && hidden.vault > 0, hidden);
    const flat = await page.evaluate(() => { const c = atob(JSON.parse(localStorage.getItem('logi-vault')).ct); return /harbour|bookings/.test(c) || c.charCodeAt(0) === 0x1f && c.charCodeAt(1) === 0x8b; });
    ok('…and what is left there is not readable, nor a plain gzip file', flat === false);
    await setVis(page, false); await until(async () => (await disk(page)).plain !== null); ok('…back in sight, it is all there', (await disk(page)).plain === up.plain && (await sum(page)).hash === was.hash);
    await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.bookings[5].notes = 'The last word before it closed'; d.bookings[5].updatedAt = Date.now(); }))); await sleep(1500); const last = await sum(page);
    await setVis(page, true); await until(async () => (await disk(page)).plain === null);
    await page.evaluate(() => localStorage.removeItem('logi-lock-setup')); await page.reload(); await enter(page); const again = await sum(page);
    ok('…and a new start with the PIN brings it back, the last change too', again.n === 2000 && again.hash === last.hash && last.hash !== was.hash, again);
    await page.context().close(); }

  /* --- 2. --- */
  { const page = await open(); await fill(page, 40); await sleep(900); const few = await disk(page);
    ok('forty bookings are kept as they always were, for any Vdex to open', few.v === 1 && few.plain < 300000, few);
    // what an older Vdex wrote for more than that: the whole of it, unsqueezed
    await page.evaluate(async p => { const s = await import('./js/store.js'), C = await import('./js/crypto.js'), cfg = JSON.parse(localStorage.getItem('logi-lock')); s.update(d => { d.bookings = window.__many(400); }); await new Promise(r => setTimeout(r, 1200));
      const key = await C.importAesKey(await C.decrypt(await C.pbkdf2Key(p, C.fromB64(cfg.salt), cfg.iter), cfg.pin)), box = await C.encrypt(key, JSON.stringify({ db: s.serialize(), extras: {} }));
      window.__old = JSON.stringify({ v: 1, iv: box.iv, ct: box.ct }); }, PIN);
    const was = await sum(page); await page.evaluate(() => { localStorage.removeItem('logi-lock-setup'); const v = window.__old; addEventListener('pagehide', () => { localStorage.removeItem('logi-db-v1'); localStorage.setItem('logi-vault', v); }); }); await page.reload(); await page.waitForSelector('.lock .key'); const left = await disk(page); await enter(page);
    ok('an encrypted copy from an older Vdex opens', left.v === 1 && left.plain === null && (await sum(page)).hash === was.hash, left);
    await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.bookings[0].title = 'Changed'; }))); ok('…and is squeezed at the next change', await until(async () => (await disk(page)).v === 2), await disk(page));
    await page.context().close(); }

  /* --- 3. --- */
  { const page = await open(); await fill(page, 400); await sleep(1500);
    // The other window's Vdex is older: it set the squeezed copy aside, and wrote its own, without the last booking.
    await page.evaluate(async p => { const s = await import('./js/store.js'), C = await import('./js/crypto.js'), cfg = JSON.parse(localStorage.getItem('logi-lock')), theirs = s.serialize(); s.update(d => { d.bookings.push({ ...window.__many(1, 900)[0], id: 'only-here', updatedAt: Date.now() }); }); await new Promise(r => setTimeout(r, 1500));
      const key = await C.importAesKey(await C.decrypt(await C.pbkdf2Key(p, C.fromB64(cfg.salt), cfg.iter), cfg.pin)), box = await C.encrypt(key, JSON.stringify({ db: theirs, extras: {} })), aside = localStorage.getItem('logi-vault'); localStorage.removeItem('logi-lock-setup');
      addEventListener('pagehide', () => { localStorage.removeItem('logi-db-v1'); localStorage.setItem('logi-vault-broken', aside); localStorage.setItem('logi-vault', JSON.stringify({ v: 1, iv: box.iv, ct: box.ct })); }); }, PIN);
    await page.reload(); await page.waitForSelector('.lock .key'); const left = await disk(page); await enter(page); await until(async () => !(await disk(page)).aside);
    const got = await page.evaluate(() => import('./js/store.js').then(s => ({ n: s.db.bookings.length, it: !!s.byId('bookings', 'only-here'), saved: (localStorage.getItem('logi-db-v1') || '').includes('only-here') })));
    ok('a copy an older Vdex put aside because it could not read it: what only it held is back, and saved, at the next start', left.aside && got.n === 401 && got.it && got.saved && !(await disk(page)).aside, got);
    await sleep(900); await setVis(page, true); ok('…and Vdex still seals', await until(async () => (await disk(page)).plain === null));
    await page.context().close(); }
  { const page = await open(); await sleep(500); await page.evaluate(() => { localStorage.removeItem('logi-lock-setup'); localStorage.setItem('logi-vault-broken', '{"v":2,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'); }); await page.reload(); await enter(page); await sleep(500);
    ok('one that really is damaged stays aside, and Vdex starts', (await disk(page)).aside); await page.context().close(); }

  // Two windows: one left open on 1.8.1 through the update, one on this version.
  { const fs = require('fs'), path = require('path'), was = n => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'lock-1.8.1', n), 'utf8');
    const N = await open({ sw: 'block' }); await fill(N, 400); await sleep(1200); await N.evaluate(() => { localStorage.setItem('logi-webdav', '{"url":"https://dav.example/","user":"u","pass":"p"}'); localStorage.removeItem('logi-lock-setup'); });
    const O = await N.context().newPage(); O.on('pageerror', e => errors.push(e.message)); O.on('dialog', d => d.accept());
    for (const f of ['lock.js', 'store.js', 'crypto.js']) await O.route(u => u.pathname.endsWith('/js/' + f), r => r.fulfill({ status: 200, contentType: 'text/javascript', body: was(f) }));
    await setVis(N, true); await until(async () => (await disk(N)).plain === null);
    // (1.8.1 starts from a vault it can read, as it did before the update)
    await N.evaluate(async p => { const C = await import('./js/crypto.js'), s = await import('./js/store.js'), cfg = JSON.parse(localStorage.getItem('logi-lock')), key = await C.importAesKey(await C.decrypt(await C.pbkdf2Key(p, C.fromB64(cfg.salt), cfg.iter), cfg.pin)); const box = await C.encrypt(key, JSON.stringify({ db: s.serialize(), extras: { 'logi-webdav': '{"url":"https://dav.example/","user":"u","pass":"p"}' } })); localStorage.setItem('logi-vault', JSON.stringify({ v: 1, iv: box.iv, ct: box.ct })); }, PIN);
    await O.goto(BASE); await enter(O); await setVis(O, true); await until(async () => (await disk(O)).plain === null);
    const old = await O.evaluate(() => import('./js/crypto.js').then(c => !c.squeezes));
    const add = (p, id) => p.evaluate(id => import('./js/store.js').then(s => s.update(d => { d.bookings.push({ ...window.__many(1, 900)[0], id, updatedAt: Date.now() }); })), id);
    const has = (p, ...ids) => p.evaluate(ids => import('./js/store.js').then(s => ids.map(id => !!s.byId('bookings', id)).join()), ids), dav = p => p.evaluate(() => localStorage.getItem('logi-webdav') !== null);
    const away = async p => { await sleep(500); await setVis(p, true); await until(async () => (await disk(p)).plain === null); }, back = async p => { await setVis(p, false); await until(async () => (await disk(p)).plain !== null); await sleep(500); };
    await back(N); await add(N, 'A'); await away(N); const v2 = (await disk(N)).v;
    await back(O); const aside = (await disk(O)).aside; await add(O, 'B'); await away(O);
    await back(N); const now = await has(N, 'A', 'B'), signed = await dav(N), cleared = !(await disk(N)).aside; await add(N, 'C'); await away(N);
    await back(O); await away(O); await back(N); const later = await has(N, 'A', 'B', 'C'), still = await dav(N); await away(N); await back(O); await away(O);
    await O.close(); await N.reload(); await enter(N); await sleep(500);
    ok('a window left open on 1.8.1 beside this one, each used in turn: what was added in either is in this one as soon as it comes back', old && v2 === 2 && aside && now === 'true,true' && cleared && later === 'true,true,true', { old, v2, aside, now, cleared, later });
    ok('…the storage it is linked to stays linked', signed && still && await dav(N), { signed, still });
    ok('…and a new start has it all, with nothing left aside', await has(N, 'A', 'B', 'C') === 'true,true,true' && !(await disk(N)).aside); await N.context().close(); }
  { const page = await open(); await fill(page, 400); await sleep(1200); // the plain copy finds no room as the one put aside is taken in
    await page.evaluate(async p => { const s = await import('./js/store.js'), C = await import('./js/crypto.js'), cfg = JSON.parse(localStorage.getItem('logi-lock')), theirs = s.serialize(); s.update(d => { d.bookings.push({ ...window.__many(1, 900)[0], id: 'only-here', updatedAt: Date.now() }); }); await new Promise(r => setTimeout(r, 1000));
      const key = await C.importAesKey(await C.decrypt(await C.pbkdf2Key(p, C.fromB64(cfg.salt), cfg.iter), cfg.pin)), box = await C.encrypt(key, JSON.stringify({ db: theirs, extras: {} })), aside = localStorage.getItem('logi-vault'); localStorage.removeItem('logi-lock-setup');
      addEventListener('pagehide', () => { localStorage.setItem('logi-db-v1', theirs); localStorage.setItem('logi-vault-broken', aside); localStorage.setItem('logi-vault', JSON.stringify({ v: 1, iv: box.iv, ct: box.ct })); }); }, PIN);
    const full = "if (localStorage.getItem('logi-vault-broken') && !window.__set) { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'logi-db-v1') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); }; }";
    await page.context().addInitScript(full); await page.reload(); await enter(page); await sleep(1200); const d = await disk(page);
    ok('no room for the plain copy as it is taken in: the encrypted one holds it, and no older plain one is left to start from', d.plain === null && d.v === 2 && !d.aside, d);
    await page.reload(); await enter(page); ok('…so the next start has it', await page.evaluate(() => import('./js/store.js').then(s => !!s.byId('bookings', 'only-here')))); await page.context().close(); }

  /* --- 4. --- */
  { const page = await open({ before: 'delete window.CompressionStream;' }); await fill(page, 2000); let said = ''; for (let i = 0; i < 20 && !/kept in plain/.test(said); i++) { await sleep(100); said = await toasts(page); }
    await setVis(page, true); await sleep(1200); const d = await disk(page);
    ok('a browser that cannot squeeze: it is said that there is no room, and the plain copy stays', /kept in plain/.test(said) && d.plain > 2.8e6, d); await page.context().close(); }

  /* --- 5. --- */
  { const page = await open(); await fill(page, 1500); await sleep(1500);
    const r = await page.evaluate(async () => { const G = await import('./js/gear-import.js'), s = await import('./js/store.js'), out = []; for (const n of [100, 600, 3000]) { const more = window.__many(n, 5000); out.push(G.roomFor(d => { d.bookings.push(...more); })); } const more = window.__many(600, 5000); s.update(d => { d.bookings.push(...more); }); await new Promise(r => setTimeout(r, 2500)); return { out, probe: localStorage.getItem('logi-import-room'), saved: JSON.parse(localStorage.getItem('logi-db-v1')).bookings.length }; });
    const d = await disk(page); ok('beside 1,500 bookings there is room for 600 more, which then really fit, encrypted copy and all; and none for 3,000', r.out[0] && r.out[1] && r.out[2] === false && r.probe === null && r.saved === 2100 && d.v === 2, { ...r, ...d });
    await setVis(page, true); ok('…and they are sealed', await until(async () => (await disk(page)).plain === null)); await page.context().close(); }

  // The storage really full: the squeezed copy still finds room when the plain one does not. A start then runs on the
  // encrypted one, and never writes an empty Vdex over it.
  for (const older of [false, true]) { const page = await open(); await fill(page, 1950); await sleep(1200); await page.evaluate(() => { localStorage.removeItem('logi-lock-setup'); window.__before = localStorage.getItem('logi-db-v1'); });
    // room for the encrypted copy to grow, not for the plain one
    const n = await page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.bookings.push(...window.__many(60, 7000)); }); await new Promise(r => setTimeout(r, 1500));
      const plain = localStorage.getItem('logi-db-v1').length; let pad = 1 << 22, have = ''; for (; pad > 1000; pad >>= 1) { try { localStorage.setItem('spec-pad', have + 'x'.repeat(pad)); have += 'x'.repeat(pad); } catch { /* less */ } } localStorage.setItem('spec-pad', have.slice(0, -45000));
      s.update(d => { d.bookings.push(...window.__many(60, 9000)); d.profile = { ...d.profile, name: 'Kept Name', updatedAt: Date.now() }; }); await new Promise(r => setTimeout(r, 2000)); return { n: s.db.bookings.length, grew: localStorage.getItem('logi-db-v1').length - plain }; });
    const was = await sum(page), d = await disk(page);
    if (older) { await page.evaluate(() => { const v = localStorage.getItem('logi-vault'), b = window.__before; addEventListener('pagehide', () => { localStorage.setItem('logi-db-v1', b); localStorage.setItem('logi-vault', v); }); }); } // a crash left the older plain copy
    else { await setVis(page, true); await until(async () => (await disk(page)).plain === null); }
    await page.reload(); await enter(page); await sleep(1500); const got = await sum(page), after = await disk(page), name = await page.evaluate(() => import('./js/store.js').then(s => s.db.profile.name));
    ok(`the plain copy has no room and the encrypted one has${older ? ', and an older plain one was left by a crash' : ''}: a start brings it all back`, n.n === 2070 && n.grew === 0 && got.n === 2070 && got.hash === was.hash && name === 'Kept Name' && after.vault > d.vault * 0.9, { ...n, got: got.n, before: d, after, name });
    await setVis(page, true); await until(async () => (await disk(page)).plain === null); await page.reload(); await enter(page); ok('…and so does the next', (await sum(page)).hash === was.hash); await page.context().close(); }
  // the same storage, full, and the sign-in held only by the copy put aside; then an erase that lands while that is opened
  { const page = await open(); await fill(page, 400); await page.evaluate(() => localStorage.setItem('logi-webdav', '{"url":"https://dav.example/","user":"u","pass":"p"}')); await sleep(1200); await page.evaluate(() => import('./js/store.js').then(s => s.update(d => { d.bookings[0].title = 'again'; }))); await sleep(1200);
    await setVis(page, true); await until(async () => (await disk(page)).plain === null); const none = await page.evaluate(() => localStorage.getItem('logi-webdav') === null);
    await page.evaluate(async p => { const s = await import('./js/store.js'), C = await import('./js/crypto.js'), cfg = JSON.parse(localStorage.getItem('logi-lock')), aside = localStorage.getItem('logi-vault'); const key = await C.importAesKey(await C.decrypt(await C.pbkdf2Key(p, C.fromB64(cfg.salt), cfg.iter), cfg.pin)), db = s.serialize(), box = await C.encrypt(key, JSON.stringify({ db, extras: {} }));
      localStorage.setItem('logi-vault-broken', aside); localStorage.setItem('logi-vault', JSON.stringify({ v: 1, iv: box.iv, ct: box.ct })); localStorage.setItem('logi-db-v1', db);
      let have = ''; for (let pad = 1 << 22; pad > 0; pad >>= 1) { try { localStorage.setItem('spec-pad', have + 'x'.repeat(pad)); have += 'x'.repeat(pad); } catch { /* less */ } } }, PIN);
    await setVis(page, false); await until(async () => !(await disk(page)).aside); await sleep(800);
    ok('the storage full: a sign-in that only the copy put aside held is back once that is gone', none && await page.evaluate(() => localStorage.getItem('logi-webdav') !== null)); await page.context().close(); }
  { const page = await open(); await fill(page, 400); await sleep(1500); await setVis(page, true); await until(async () => (await disk(page)).plain === null);
    await page.evaluate(() => { localStorage.setItem('logi-vault-broken', localStorage.getItem('logi-vault')); const d = crypto.subtle.decrypt.bind(crypto.subtle); crypto.subtle.decrypt = async (...a) => { const r = await d(...a); for (const k of ['logi-lock', 'logi-vault', 'logi-vault-broken', 'logi-db-v1']) localStorage.removeItem(k); return r; }; });
    await setVis(page, false); await sleep(1500); const d = await disk(page); ok('the device erased from another window while a copy put aside is being opened: nothing is written back', d.plain === null && d.vault === null && !d.aside, d); await page.context().close(); }
  { const page = await open(); await sleep(400); // Japanese notes: three bytes a letter, and squeezed less
    const r = await page.evaluate(async () => { const G = await import('./js/gear-import.js'), s = await import('./js/store.js'), item = i => ({ id: 'j' + i, name: 'x' + i, category: 'Camera', updatedAt: 1, notes: Array.from(crypto.getRandomValues(new Uint16Array(450)), n => String.fromCharCode(0x3041 + n % 86)).join('') }), out = []; for (const n of [500, 7000]) { const more = Array.from({ length: n }, (_, i) => item(i)), room = G.roomFor(d => { d.gear.push(...more); }); out.push(room); if (room) { s.update(d => { d.gear.push(...more); }); await new Promise(r => setTimeout(r, 2500)); s.update(d => { d.gear = []; }); } } return out; });
    ok('a list in dense text is refused when its encrypted copy would not fit', r[0] === true && r[1] === false, r); await page.context().close(); }

  /* --- 6. --- */
  for (const [size, width] of [['normal', 420], ['xlarge', 420], ['normal', 1280]]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } }); await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); }); const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message)); await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    const r = await page.evaluate(async size => {
      const S = await import('./js/store.js'), tick = n => new Promise(r => setTimeout(r, n)), out = {}; document.documentElement.dataset.text = size;
      const item = i => ({ id: 'g' + i, name: 'Item ' + String(i).padStart(3, '0'), category: ['Camera', 'Lens', 'Audio'][i % 3], serial: 'SN' + i, location: 'Shelf ' + (i % 7), notes: 'A note that takes a few words. '.repeat(i % 6), value: 100 + i, qty: 1, updatedAt: 1 });
      S.update(d => { d.gear = Array.from({ length: 600 }, (_, i) => item(i)); }); await window.logiGo('gear'); await tick(100);
      const at = () => { const c = [...document.querySelectorAll('#page .gear-card')].find(e => e.getBoundingClientRect().bottom > 120); return [c.dataset.id, Math.round(c.getBoundingClientRect().top)]; };
      out.where = [];
      for (const id of ['g300', 'g100', 'g596']) { window.scrollTo(0, 0); await tick(150); document.querySelector(`#page [data-id="${id}"]`).scrollIntoView({ block: 'center' }); await tick(250); const was = at(); S.update(d => { d.gear.find(g => g.id === 'g599').notes = 'Changed ' + id; }); await tick(300); out.where.push([was, at()]); }
      out.lazy = !document.querySelector('#page [data-id="g1"] > *').checkVisibility({ contentVisibilityAuto: true });
      document.querySelectorAll('.seg button')[1].click(); await tick(60); S.redraw(); await tick(60); out.kits = !document.querySelector('#page .gear-card'); document.querySelectorAll('.seg button')[0].click(); await tick(100); out.back = document.querySelectorAll('#page .gear-card').length === 600;
      return out;
    }, size);
    ok(`600 items, text ${size}, ${width} wide: a change made while the list is scrolled down leaves the same items in sight`, r.where.every(([a, b]) => a[0] === b[0] && Math.abs(a[1] - b[1]) <= 2), r.where);
    ok('…cards far from the screen are still not laid out, and Kits and back again draws them all', r.lazy && r.kits && r.back, r); await ctx.close();
  }
  ok('no page errors', !errors.length, errors); await browser.close();
})().catch(e => { console.log('FAIL the spec crashed — ' + (e.stack || e)); process.exit(1); });
