// Vdex for Organisations, the device's data (docs/organisations-design.md §5 to §9, §11.3, §20.2, §22.2: track D2).
// Real devices (browser contexts, each with its own IndexedDB and its own internet address) in one team, against the
// real organisation Worker in workerd (tests/org-harness.cjs). The screens are not built yet (track U1 builds the
// shell), so each case drives the modules from the page with import(), and store.showSpace() is the stand-in shell.
// What must hold: two devices never lose an edit; nothing of a team is ever written in plain; a device deletes its
// copy only on the person's tap; a hostile server is caught or refused; the polling fallback works with WebSockets
// blocked. Every record of the test team carries the word TEAM-SECRET, so a leak shows wherever it lands.
// ORG133S=<letters> runs some groups only (a: the cache and the request helper, b: one device, c: two and three
// devices, d: the outbox, e: the socket and polling, f: chat and files, g: a hostile server, h: two tabs).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const want = g => !process.env.ORG133S || process.env.ORG133S.includes(g);
const PIN = '246813';
const ORGP = u => u.pathname.startsWith('/org/'); // the organisation's routes (never the app's own files under js/org/)
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };

/* ------------------------------------------------ the page's tools ------------------------------------------------ */
// What every page of this spec has at hand: the modules under test, and the app's own store and lock.
const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { api: await at('api'), idb: await at('idb'), keys: await at('keys'), log: await at('log'), envelope: await at('envelope'), proto: await at('proto'), store: await import('./js/store.js'), lock: await import('./js/lock.js'), heard: {}, team: null };
  for (const m of ['space', 'sync', 'outbox', 'live', 'files', 'image']) { try { O[m] = await at(m); } catch (e) { O[m] = null; O.missing = (O.missing || '') + m + ': ' + e.message + '; '; } }
  // Everything this origin has written, as text: every localStorage key and value, and every store of every IndexedDB
  // database, with bytes shown as the text they would be read as.
  O.disk = async () => {
    const out = { local: {}, idb: {} };
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out.local[k] = localStorage.getItem(k); }
    const text = v => { if (v instanceof ArrayBuffer) v = new Uint8Array(v); if (v instanceof Uint8Array) return new TextDecoder('latin1').decode(v); if (v && typeof v === 'object' && !(v instanceof CryptoKey)) return '{' + Object.keys(v).map(k => k + ':' + text(v[k])).join(',') + '}'; return String(v); };
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      out.idb[name] = {};
      for (const s of db.objectStoreNames) {
        const os = db.transaction(s, 'readonly').objectStore(s);
        const [ks, vs] = await Promise.all([new Promise(res => { const r = os.getAllKeys(); r.onsuccess = () => res(r.result); }), new Promise(res => { const r = os.getAll(); r.onsuccess = () => res(r.result); })]);
        out.idb[name][s] = ks.map((k, i) => [JSON.stringify(k), text(vs[i]), vs[i] && vs[i].iv instanceof Uint8Array && vs[i].ct instanceof ArrayBuffer ? 'sealed' : vs[i] && vs[i].key instanceof CryptoKey ? 'key:' + vs[i].key.extractable : 'plain']);
      }
      db.close();
    }
    return out;
  };
  O.raw = (store, key, value) => new Promise((res, rej) => { // the database underneath, as another program would touch it
    const r = indexedDB.open('logi-team');
    r.onsuccess = () => { const db = r.result, tr = db.transaction(store, value === undefined ? 'readonly' : 'readwrite'), os = tr.objectStore(store), q = value === undefined ? os.get(key) : os.put(value, key); let v; q.onsuccess = () => { v = q.result; }; tr.oncomplete = () => { db.close(); res(v); }; tr.onerror = tr.onabort = () => { db.close(); rej(tr.error); }; };
    r.onerror = () => rej(r.error);
  });
  // Until nothing waits to be written or sent (or the time is up): → what still waits.
  O.settle = async (t = O.team, ms = 10000) => { const until = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > until) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await new Promise(res => setTimeout(res, 40)); } };
  O.listen = (t = O.team) => { O.heard.ev = []; for (const e of ['change', 'unread', 'billing', 'refused', 'conflict', 'notice', 'gone', 'alert', 'sync']) t.on(e, d => O.heard.ev.push([e, d])); };
  O.today = (off = 0) => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  O.err = e => ({ name: e && e.name, code: e && e.code, message: e && e.message, status: e && e.status, retry: e && e.retry, detail: e && e.detail });
  O.try = async fn => { try { return { ok: await fn() }; } catch (e) { return { err: O.err(e) }; } };
  return O.missing || true;
};

let ips = 0;
async function newDevice(browser, { pin = false, init = null, ws = true } = {}) {
  const ip = '10.77.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  if (!ws) await ctx.addInitScript(() => { window.WebSocket = function () { throw new Error('WebSockets are blocked here'); }; });
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [] };
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org')) d.requests.push(q.method() + ' ' + u.pathname + u.search); });
  await openPage(d);
  if (pin) await d.page.evaluate(async p => { await O.lock.setPin(p); }, PIN);
  return d;
}
// locked: the device has a PIN, so the page starts behind the lock screen (the modules can be imported there all the same).
const unlock = async page => { await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await page.waitForFunction(() => !document.querySelector('.lock')); };
async function openPage(d, { locked = false } = {}) {
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) d.errors.push(t); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0); await page.waitForSelector(locked ? '.lock' : '#rolodex .drum-btn');
  d.tools = await page.evaluate(tools);
  return page;
}
// Signs a device in with the code the harness "emailed".
async function signIn(org, d, email, purpose) {
  const after = Date.now();
  await d.page.evaluate(([e, p]) => O.api.signIn.start(e, p), [email, purpose]);
  const code = await org.codeFor(email, { after });
  d.email = email;
  return d.page.evaluate(([e, c, p]) => O.api.signIn.verify(e, c, p), [email, code, purpose]);
}

/* ============================== a: the cache and the request helper ============================== */
async function cacheGroup(browser, org) {
  // --- with ORG unset: one answer, and nothing kept ---
  await org.set({ vars: { ORG: '' } });
  let d = await newDevice(browser);
  let r = await d.page.evaluate(async () => {
    const before = await O.disk(), st = await O.api.status({ fresh: true }), s = await O.api.session(), names = await O.api.held.names(), there = await O.idb.exists();
    const tried = await O.try(() => O.api.request('me'));
    const after = await O.disk();
    return { st, s, names, there, tried, same: JSON.stringify(before) === JSON.stringify(after), dbs: Object.keys(after.idb) };
  });
  ok('with organisations off the status answer is { mode: "off" } and nothing else', JSON.stringify(r.st) === '{"mode":"off"}', r.st);
  ok('…asking for the session, the held requests and whether a cache exists makes no database and writes nothing', r.s === null && r.names.length === 0 && r.there === false && r.same && !r.dbs.includes('logi-team'), r);
  ok('…and a signed-in route is not even sent without a sign-in (unauthorised, from the device itself)', r.tried.err && r.tried.err.code === 'unauthorised' && !d.requests.some(q => q.includes('/org/me')), [r.tried, d.requests]);
  await org.set({ vars: { ORG: 'on' } });
  r = await d.page.evaluate(async () => ({ kept: await O.api.status(), fresh: await O.api.status({ fresh: true }) }));
  ok('the status answer is kept for an hour, and asked again when a fresh one is wanted', r.kept.mode === 'off' && r.fresh.mode === 'on' && r.fresh.apps === 'join' && r.fresh.v === 1 && typeof r.fresh.terms === 'string', r);

  // --- the cache: every value sealed, each under its own store and key ---
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open(), same = (await O.idb.open()) === db;
    await db.put('meta', 'settings', { note: 'TEAM-SECRET setting' });
    await db.put('recs', 'k1', { rid: 'booking:1', ct: 'TEAM-SECRET sealed elsewhere' });
    await db.put('log', 0, { e: 'TEAM-SECRET entry' }); await db.put('log', 1, { e: 'one' }); await db.put('log', 2, { e: 'two' });
    await db.put('msgs', ['g', 1], { t: 'TEAM-SECRET message' }); await db.put('msgs', ['g', 2], { t: 'second' }); await db.put('msgs', ['g', 'p', 'x'], { t: 'pending' }); await db.put('msgs', ['b.other', 1], { t: 'other room' });
    await db.put('blobs', ['f1', 0], new Uint8Array([1, 2, 3, 255]));
    const got = { meta: await db.get('meta', 'settings'), none: await db.get('meta', 'nothing'), bytes: [...(await db.get('blobs', ['f1', 0]))], isBytes: (await db.get('blobs', ['f1', 0])) instanceof Uint8Array };
    const all = { log: (await db.all('log')).map(x => x.key), rev: (await db.all('log', { reverse: true, limit: 2 })).map(x => x.key), range: (await db.all('log', { from: 1, to: 1 })).map(x => x.value.e),
      room: (await db.all('msgs', { from: ['g', 0], to: ['g', Number.MAX_SAFE_INTEGER] })).map(x => x.key[1]), pending: (await db.all('msgs', { from: ['g', 'p'], to: ['g', 'p', '￿'] })).map(x => x.value.t),
      keys: await db.all('blobs', { keys: true }) };
    const disk = await O.disk();
    return { same, got, all, disk: disk.idb['logi-team'], leak: /TEAM-SECRET/.test(JSON.stringify(disk)) };
  });
  ok('open() gives one connection; a value comes back as it went in, bytes as bytes, and a key that holds nothing answers undefined', r.same && r.got.meta.note === 'TEAM-SECRET setting' && r.got.none === undefined && r.got.isBytes && r.got.bytes.join() === '1,2,3,255', r.got);
  ok('all() answers in key order, backwards, within a range, and a room\'s numbered messages apart from its pending ones', r.all.log.join() === '0,1,2' && r.all.rev.join() === '2,1' && r.all.range.join() === 'one' && r.all.room.join() === '1,2' && r.all.pending.join() === 'pending', r.all);
  ok('all({ keys: true }) gives sizes and times and opens nothing', r.all.keys.length === 1 && r.all.keys[0].size > 4 && r.all.keys[0].at > 0 && r.all.keys[0].value === undefined, r.all.keys);
  const stores = Object.keys(r.disk || {}), rows = stores.flatMap(s => r.disk[s].map(x => [s, ...x]));
  ok('IndexedDB logi-team has the six stores, and every value in them is sealed: nothing typed is on the disk', stores.sort().join() === 'blobs,log,meta,msgs,out,recs' && !r.leak && rows.every(x => x[3] === 'sealed' || (x[0] === 'meta' && x[1] === '"standin"')), rows.map(x => x[0] + ' ' + x[1] + ' ' + x[3]));
  ok('with no PIN the key is a stand-in kept in the database, and it cannot be taken out', rows.some(x => x[0] === 'meta' && x[1] === '"standin"' && x[3] === 'key:false'), rows.filter(x => x[0] === 'meta'));
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open(), a = await O.raw('meta', 'settings'), b = await O.raw('recs', 'k1');
    await O.raw('meta', 'cursor', a);          // a sealed value moved to another key of its store
    await O.raw('recs', 'settings', a);        // …and to the same key of another store
    const moved = await O.try(() => db.get('meta', 'cursor')), crossed = await O.try(() => db.get('recs', 'settings'));
    const flipped = new Uint8Array(b.ct.slice(0)); flipped[flipped.length - 1] ^= 1; await O.raw('recs', 'k2', { iv: b.iv, ct: flipped.buffer });
    const bent = await O.try(() => db.get('recs', 'k2'));
    await db.del('meta', 'cursor'); await db.del('recs', 'settings'); await db.del('recs', 'k2');
    return { moved, crossed, bent, gone: await db.get('meta', 'cursor') };
  });
  ok('a sealed value moved to another key, or to another store, does not open', r.moved.err && r.moved.err.name === 'CacheError' && r.moved.err.code === 'gone' && r.crossed.err && r.crossed.err.code === 'gone', r);
  ok('…nor does one with a bit changed; del() takes a value away', r.bent.err && r.bent.err.code === 'gone' && r.gone === undefined, r);
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open();
    const res = await db.tx(['meta', 'out'], async t => { t.put('meta', 'cursor', 'c1'); t.put('out', 5, { kind: 'rec' }); const mine = await t.get('meta', 'cursor'), old = await t.get('meta', 'settings'); t.del('meta', 'settings'); return { mine, old: old.note, after: await t.get('meta', 'settings') }; });
    const after = { cursor: await db.get('meta', 'cursor'), out: await db.get('out', 5), settings: await db.get('meta', 'settings') };
    const failed = await O.try(() => db.tx(['meta'], async t => { t.put('meta', 'cursor', 'c2'); throw new Error('stop'); }));
    return { res, after, failed, kept: await db.get('meta', 'cursor') };
  });
  ok('tx(): its reads see its own writes, and what it writes lands together', r.res.mine === 'c1' && r.res.old === 'TEAM-SECRET setting' && r.res.after === undefined && r.after.cursor === 'c1' && r.after.out.kind === 'rec' && r.after.settings === undefined, r);
  ok('…and a tx() that fails writes nothing at all', r.failed.err && r.failed.err.message === 'stop' && r.kept === 'c1', r);

  // --- a PIN set later: sealed again under the lock's key, the stand-in gone; and locked means locked ---
  await d.page.evaluate(async p => { await O.lock.setPin(p); }, PIN);
  await d.page.close(); await openPage(d, { locked: true });
  r = await d.page.evaluate(async () => ({ locked: O.lock.isLocked(), enabled: O.lock.enabled(), tried: await O.try(() => O.idb.open()), sess: await O.api.session(), there: await O.idb.exists() }));
  ok('with a PIN and Vdex not unlocked, the cache does not open (CacheError locked), and the session reads as none', r.enabled && r.tried.err && r.tried.err.name === 'CacheError' && r.tried.err.code === 'locked' && r.sess === null && r.there === true, r);
  await unlock(d.page);
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open(), v = await db.get('log', 0), bytes = [...(await db.get('blobs', ['f1', 0]))], disk = (await O.disk()).idb['logi-team'];
    return { v, bytes, standin: disk.meta.some(x => x[0] === '"standin"'), sealed: Object.values(disk).flat().every(x => x[2] === 'sealed'), n: Object.values(disk).flat().length };
  });
  ok('once a PIN exists, the next open seals everything again under the lock\'s key and deletes the stand-in', r.v.e === 'TEAM-SECRET entry' && r.bytes.join() === '1,2,3,255' && !r.standin && r.sealed && r.n >= 8, r);
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open();
    const other = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), iv = crypto.getRandomValues(new Uint8Array(12));
    await O.raw('meta', 'billing', { iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('meta\n"billing"') }, other, new TextEncoder().encode('\0{"state":"paid"}')) });
    return O.try(() => db.get('meta', 'billing'));
  });
  ok('a value sealed under any other key does not open', r.err && r.err.code === 'gone', r);

  // --- destroy(): gone here and in the other tab, which is not held up; exists() says so and makes nothing ---
  const second = await d.ctx.newPage(); await second.goto(URL0); await unlock(second); await second.evaluate(tools);
  await second.evaluate(async () => { window.db2 = await O.idb.open(); return window.db2.get('log', 1); });
  r = await d.page.evaluate(async () => { const db = await O.idb.open(), t0 = Date.now(); await O.idb.destroy(); const ms = Date.now() - t0, tried = await O.try(() => db.get('log', 0)); return { ms, tried, there: await O.idb.exists(), dbs: (await indexedDB.databases()).map(x => x.name) }; });
  ok('destroy() deletes logi-team at once though another tab had it open, and exists() then says no without making it', r.ms < 2500 && r.there === false && !r.dbs.includes('logi-team') && r.tried.err && r.tried.err.code === 'gone', r);
  r = await second.evaluate(async () => O.try(() => window.db2.get('log', 1)));
  ok('…and the other tab\'s Db is closed: it answers CacheError gone, never a value', r.err && r.err.name === 'CacheError' && r.err.code === 'gone', r);
  await second.close();
  ok('no script error on the page through all of that', d.errors.length === 0, d.errors);
  await d.ctx.close();

  // --- the request helper: sign-in, the token, busy, offline, held ---
  d = await newDevice(browser);
  r = await signIn(org, d, 'ada@example.com', 'start');
  ok('a sign-in answers the session: a token, its end, the address\'s hash, no team yet, and its invitations', typeof r.token === 'string' && r.exp > Date.now() && /^[A-Za-z0-9_-]{22}$/.test(r.ah) && r.tid === null && r.mid === null && Array.isArray(r.invitations), r);
  r = await d.page.evaluate(async () => { const s = await O.api.session(), me = await O.api.request('me'), disk = await O.disk(); return { s, me, keys: Object.keys(s).sort().join(), leak: JSON.stringify(disk).includes(s.token) || /ada@example/.test(JSON.stringify(disk)), device: disk.idb['logi-team'].meta.map(x => x[0]).sort().join() }; });
  ok('session() gives exactly { token, exp, ah, mid, tid }, and a signed-in route answers', r.keys === 'ah,exp,mid,tid,token' && r.me.ah === r.s.ah && r.me.trial === 'free', r);
  ok('the token, the address and the device\'s keys rest sealed (meta.session, meta.device): none of them is on the disk in plain', !r.leak && r.device === '"device","session","standin"', r.device);
  // a code that is wrong: the server's own code comes through
  r = await d.page.evaluate(async () => { await O.api.signIn.start('ada@example.com', 'start'); return O.try(() => O.api.signIn.verify('ada@example.com', '000000', 'start')); });
  ok('a refusal is an ApiError with the server\'s code and status (a wrong code: code, 403)', r.err && r.err.name === 'ApiError' && r.err.code === 'code' && r.err.status === 403, r);
  // busy: waited out and asked again, up to half a minute in all
  let busy = 2; const seen = [];
  await d.ctx.route('**/org/me', async route => { seen.push(Date.now()); if (busy-- > 0) return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'busy', retry: 300 }) }); return route.continue(); });
  r = await d.page.evaluate(async () => { const t0 = Date.now(), me = await O.api.request('me'); return { ms: Date.now() - t0, ah: me.ah }; });
  ok('busy is waited out as long as the server says and the request asked again', !!r.ah && seen.length === 3 && seen[1] - seen[0] >= 290 && r.ms >= 600, [r, seen.length]);
  busy = 1e9; seen.length = 0;
  await d.ctx.unroute('**/org/me');
  await d.ctx.route('**/org/me', route => { seen.push(1); return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'busy', retry: 31000 }) }); });
  r = await d.page.evaluate(async () => { const t0 = Date.now(), tried = await O.try(() => O.api.request('me')); return { ms: Date.now() - t0, tried }; });
  ok('…but never for longer than half a minute: a longer wait is handed to the caller, with the time to wait', r.tried.err && r.tried.err.code === 'busy' && r.tried.err.retry === 31000 && r.ms < 2000 && seen.length === 1, r);
  await d.ctx.unroute('**/org/me');
  // offline and back
  r = await d.page.evaluate(async () => { O.heard.net = []; O.api.on('offline', () => O.heard.net.push('offline')); O.api.on('online', () => O.heard.net.push('online')); return O.api.online(); });
  await d.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await d.page.evaluate(async () => { const tried = await O.try(() => O.api.request('me')), quiet = await O.try(() => O.api.request('me', { quiet: true })); return { tried, quiet, online: O.api.online(), heard: [...O.heard.net] }; });
  ok('a request that cannot be sent is ApiError offline; the device counts as offline and says so once', r.tried.err && r.tried.err.code === 'offline' && r.quiet.err.code === 'offline' && r.online === false && r.heard.join() === 'offline', r);
  // held: tried again by itself, the name kept until it is through
  r = await d.page.evaluate(async () => { O.h = O.api.held('probe', () => O.api.request('me')); O.h.done.then(v => { O.heard.held = v; }, e => { O.heard.heldErr = O.err(e); }); await new Promise(res => setTimeout(res, 300)); return { names: await O.api.held.names(), done: O.heard.held || null }; });
  ok('a held request that cannot be sent stays held, and its name is kept in the cache (sealed)', r.names.join() === 'probe' && r.done === null, r);
  await d.ctx.unroute(ORGP);
  await d.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await d.page.waitForFunction(() => O.heard.held, null, { timeout: 5000 }).catch(() => {});
  r = await d.page.evaluate(async () => ({ done: O.heard.held, names: await O.api.held.names(), online: O.api.online(), heard: [...O.heard.net] }));
  ok('…and goes through by itself when the connection returns; then the name is forgotten', r.done && !!r.done.ah && r.names.length === 0 && r.online === true && r.heard.join() === 'offline,online', r);
  r = await d.page.evaluate(async () => {
    const refused = O.api.held('bad', () => O.api.request('authForget', { body: { code: '000000' } })); const a = await O.try(() => refused.done);
    let n = 0; const h = O.api.held('never', async () => { n++; throw new O.api.ApiError('offline'); }); await new Promise(res => setTimeout(res, 100)); const mid = await O.api.held.names(); await h.cancel(); const b = await O.try(() => h.done);
    return { a, b, n, mid, names: await O.api.held.names() };
  });
  ok('a held request the server refuses is over (the refusal is handed on), and cancel() stops one that waits', r.a.err && r.a.err.code === 'code' && r.b.err && r.b.err.code === 'cancelled' && r.n === 1 && r.mid.join() === 'never' && r.names.length === 0, r);
  // the token near its end is renewed by a signed challenge; one the server no longer takes signs the device out
  r = await d.page.evaluate(async () => {
    const db = await O.idb.open(), s = await db.get('meta', 'session'), before = s.token;
    await db.put('meta', 'session', { ...s, exp: Date.now() + 3 * 86400e3 });
    return { before };
  });
  await d.page.close(); await openPage(d);
  const tokenBefore = r.before;
  r = await d.page.evaluate(async () => { const me = await O.api.request('me'), s = await O.api.session(); return { ah: me.ah, token: s.token, exp: s.exp }; });
  ok('a token in its last week is renewed before the request goes (a challenge the device signs)', !!r.ah && r.token !== tokenBefore && r.exp - Date.now() > 20 * 86400e3 && d.requests.some(q => q.includes('/org/auth/refresh')), [r.exp - Date.now(), d.requests.slice(-3)]);
  r = await d.page.evaluate(async () => {
    O.heard.out = 0; O.api.on('signed-out', () => O.heard.out++);
    const db = await O.idb.open(), s = await db.get('meta', 'session'); await db.put('meta', 'session', { ...s, token: s.token.slice(0, -4) + 'AAAA' });
    return true;
  });
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { O.heard.out = 0; O.api.on('signed-out', () => O.heard.out++); const tried = await O.try(() => O.api.request('me')); return { tried, s: await O.api.session(), out: O.heard.out, device: !!(await (await O.idb.open()).get('meta', 'device')) }; });
  ok('a token the server does not take signs the device out (said once); its keys and its cache stay', r.tried.err && r.tried.err.code === 'unauthorised' && r.s === null && r.out === 1 && r.device, r);
  ok('no script error on the page', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  await d.ctx.close();
}

/* ============================== b: one device ============================== */
// Starts a team on a device: sign-in, the draft, the recovery key typed back, the start sent.
async function startTeam(org, d, email, name = 'TEAM-SECRET films') {
  await signIn(org, d, email, 'start');
  return d.page.evaluate(async ([n, e]) => {
    const { secret } = await O.space.start.draft({ name: n, email: e });
    await O.space.start.confirm(secret);
    O.team = await O.space.start.send().done; O.listen(); O.secret = secret;
    await O.settle();
    return { tid: O.team.tid, secret };
  }, [name, email]);
}
async function oneGroup(browser, org) {
  const d = await newDevice(browser);
  await signIn(org, d, 'ada@example.com', 'start');
  let r = await d.page.evaluate(async () => {
    const first = await O.space.resume(), pend0 = await O.space.start.pending();
    const { secret } = await O.space.start.draft({ name: 'TEAM-SECRET films', email: 'ada@example.com' });
    const disk1 = JSON.stringify(await O.disk()), pend1 = await O.space.start.pending();
    const groups = secret.split(' '), wrong = [...groups]; wrong[4] = wrong[4] === 'AAAA' ? 'BBBB' : 'AAAA';
    const bad = await O.space.start.confirm(wrong.join(' ')), junk = await O.space.start.confirm('nothing like it');
    const pend2 = await O.space.start.pending();
    const good = await O.space.start.confirm(secret.toLowerCase().replace(/ /g, '-').replace(/0/g, 'o'));
    const pend3 = await O.space.start.pending(), disk3 = JSON.stringify(await O.disk());
    O.secret = secret;
    return { first, pend0, pend1, pend2, pend3, bad, junk, good, shape: /^([0-9A-Z]{4} ){7}[0-9A-Z]{4}$/.test(secret), requests: null, leak1: disk1.includes(secret) || /TEAM-SECRET/.test(disk1), leak3: disk3.includes(secret) || disk3.includes(secret.replace(/ /g, '')) || /TEAM-SECRET/.test(disk3), space: localStorage.getItem('logi-space') };
  });
  ok('before a team: resume() answers null, and nothing is pending', r.first === null && r.pend0 === false, r);
  ok('start.draft() makes the recovery key (8 groups of 4) and keeps nothing: no draft in the cache, nothing sent', r.shape && r.pend1 === false && !r.leak1 && !d.requests.some(q => q.includes('/org/teams')), [r, d.requests]);
  ok('start.confirm() with a wrong group says which one (5), and with something else the first; still nothing is kept', r.bad.ok === false && r.bad.group === 5 && r.junk.ok === false && r.junk.group === 1 && r.pend2 === false, r);
  ok('…and typed back in any case and spacing, with o for 0, it is taken: the start is sealed into the cache, without the recovery key', r.good.ok === true && r.pend3 === true && !r.leak3 && r.space === null, r);
  // a reload before the send: the draft is still there, and is sent; the same start twice is one team
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => {
    const pend = await O.space.start.pending(), resumed = await O.space.resume();
    const h = O.space.start.send(); O.team = await h.done; O.listen();
    await O.settle();
    const t = O.team, m = t.members();
    return { pend, resumed, tid: t.tid, id: t.id, name: t.name, me: t.me, head: t.head(), members: m, space: JSON.parse(localStorage.getItem('logi-space')), pendAfter: await O.space.start.pending(), cur: O.space.current() === t, billing: t.billing && t.billing.state, usage: t.usage(), held: await O.api.held.names(), mark: await caches.has('logi-org') };
  });
  ok('after a reload the confirmed start is still pending, and start.send() opens the team', r.pend === true && r.resumed === null && /^t_[A-Za-z0-9_-]{22}$/.test(r.tid) && r.id === r.tid && r.cur && r.pendAfter === false && r.held.length === 0, r);
  ok('logi-space names the team and nothing else; the offline mark is made', r.space && r.space.v === 1 && r.space.tid === r.tid && r.space.show === 'team' && Object.keys(r.space).sort().join() === 'show,tid,v' && r.mark === true, r.space);
  ok('the team has its name, this device as its admin with every page, its safety code, and a head at entry 0', r.name === 'TEAM-SECRET films' && r.me.role === 'admin' && r.me.pages.length === 7 && /^(\d{5} ){4}\d{5}$/.test(r.me.safety) && r.head.n === 0 && r.head.h.length === 43, [r.name, r.me, r.head]);
  ok('members() lists the admin with the address typed, and this device with its kind', r.members.length === 1 && r.members[0].email === 'ada@example.com' && r.members[0].role === 'admin' && r.members[0].devices.length === 1 && r.members[0].devices[0].me === true && r.members[0].devices[0].kind === 'web', r.members);
  ok('the billing state and the quotas are those of a trial', r.billing === 'trial' && r.usage.quota.text === 50 * 1024 * 1024 && r.usage.quota.files === 500 * 1024 * 1024 && r.usage.text > 0, [r.billing, r.usage]);
  const tid = r.tid;
  let peek = await org.peek({ team: tid });
  ok('the server holds the team, with the admin\'s address sealed for its notices (sent with the start)', peek && peek.exists && peek.head.n === 0 && peek.admin === true && peek.devs.length === 1 && peek.devs[0].kind === 'web' && !/ada@example/.test(JSON.stringify(peek)), peek);

  // --- the store works on the team's database; what changes is sealed, queued and sent ---
  r = await d.page.evaluate(async () => {
    const t = O.team, { store } = O, mine = store.db;
    O.space.show(true);
    const shown = { id: store.spaceShown(), bound: store.db === t.db, can: [store.can('money'), store.can('admin'), store.can('bookings'), store.can('edit')] };
    const day = O.today(3);
    store.update(db => {
      db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', client: 'TEAM-SECRET client', date: day, start: '09:00', end: '17:00', status: 'Confirmed', crew: ['c1'], gear: ['g1'], kits: [], venueId: 'v1', budget: { lines: [{ id: 'l1', desc: 'TEAM-SECRET line', qty: 1, rate: 100 }], updatedAt: 5 }, hires: [{ id: 'h1', name: 'TEAM-SECRET hire', role: 'Gaffer', rate: 350, rateUnit: 'day', days: 2 }], updatedAt: Date.now() });
      db.crew.push({ id: 'c1', name: 'TEAM-SECRET person', role: 'Gaffer', rate: 400, rateUnit: 'day', updatedAt: Date.now() });
      db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, value: 10, updatedAt: Date.now() });
      db.venues.push({ id: 'v1', name: 'TEAM-SECRET hall', address: 'TEAM-SECRET street', updatedAt: Date.now() });
      db.profile = { ...db.profile, business: 'TEAM-SECRET business', currency: '€' };
      db.myRoles.push({ id: 'r-teamsecretrole', name: 'TEAM-SECRET role', updatedAt: Date.now() });
    });
    const now = { pending: t.pending().n, busy: t._.out.busy(), inDb: t.db.bookings.length, personal: JSON.stringify(store.personalDb()).includes('TEAM-SECRET') };
    const left = await O.settle();
    return { shown, now, left, mineSame: store.personalDb() === mine, list: O.outbox.list(t).length, rows: [...t._.rows.values()].map(x => x.rid + '@' + x.ver).sort() };
  });
  ok('show(true) binds the store to the team\'s database, and the store asks the team what the member may do', r.shown.id === tid && r.shown.bound && r.shown.can.every(Boolean), r.shown);
  ok('an update() on the team is in its database at once, waits to be sent, and never touches the person\'s own copy', r.now.inDb === 1 && r.now.pending >= 6 && !r.now.personal && r.mineSame, r.now);
  ok('…and is then sent: nothing waits, and each record is a first version; money went out as records of its own (bmoney, cmoney)', r.left === 0 && r.list === 0 && ['bmoney:b1@1', 'booking:b1@1', 'cmoney:c1@1', 'crew:c1@1', 'gear:g1@1', 'role:r-teamsecretrole@1', 'team:profile@1', 'venue:v1@1'].every(x => r.rows.includes(x)), r.rows);
  peek = await org.peek({ team: tid });
  ok('the server holds them (eleven records), and nothing typed is in anything it logged', peek.count.recs === 11 && !/TEAM-SECRET|ada@example/.test(JSON.stringify(peek)) && !/TEAM-SECRET|ada@example/.test(JSON.stringify(org.logs)), peek.count);
  r = await d.page.evaluate(async () => { const disk = await O.disk(), text = JSON.stringify(disk); return { leak: /TEAM-SECRET|ada@example/.test(text), secret: text.includes(O.secret), plain: Object.entries(disk.idb['logi-team']).flatMap(([s, rows]) => rows.filter(x => x[2] !== 'sealed' && !(s === 'meta' && x[0] === '"standin"')).map(x => s + x[0])), local: Object.keys(disk.local).filter(k => /team|org|space/.test(k)), mineLeak: /TEAM-SECRET/.test(disk.local['logi-db-v1'] || '') }; });
  ok('nothing of the team is on this device in plain: every store of logi-team is sealed, and localStorage holds only logi-space', !r.leak && !r.secret && r.plain.length === 0 && !r.mineLeak && r.local.join() === 'logi-space', r);

  // --- a restart: the team opens from the cache alone, with no network ---
  await d.page.close();
  await d.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  await openPage(d);
  const before = d.requests.length;
  r = await d.page.evaluate(async () => {
    const t0 = Date.now(); O.team = await O.space.resume(); O.listen(); const t = O.team, ms = Date.now() - t0;
    const b = t.db.bookings[0] || {}, c = t.db.crew[0] || {};
    return { ms, shown: O.store.spaceShown(), name: t.name, n: [t.db.bookings.length, t.db.crew.length, t.db.gear.length, t.db.venues.length, t.db.myRoles.length], title: b.title, budget: b.budget && b.budget.lines[0].desc, hire: b.hires && b.hires[0].rate, rate: c.rate, business: t.db.profile.business, currency: t.db.profile.currency, members: t.members()[0].email, pending: t.pending().n, state: O.live.state() };
  });
  ok('after a restart resume() opens the team from the cache with no connection, and shows it again as it was shown', r.shown === tid && r.name === 'TEAM-SECRET films' && r.n.join() === '1,1,1,1,1' && r.title === 'TEAM-SECRET shoot' && r.business === 'TEAM-SECRET business' && r.currency === '€' && r.members === 'ada@example.com', r);
  ok('…with its money joined back into the booking and the person', r.budget === 'TEAM-SECRET line' && r.hire === 350 && r.rate === 400, r);
  // offline: an edit waits, across another restart, and goes when the connection is back
  r = await d.page.evaluate(async () => {
    const t = O.team;
    O.store.update(db => { const b = db.bookings.find(x => x.id === 'b1'); b.notes = 'TEAM-SECRET written offline'; b.updatedAt = Date.now(); });
    O.store.upsert('gear', { id: 'g2', name: 'TEAM-SECRET lens', category: 'Lens', qty: 2 });
    await new Promise(res => setTimeout(res, 600)); await t._.run(() => {});
    return { pending: t.pending().n, notSaved: t.notSaved().length, list: O.outbox.list(t).map(i => i.rid + ':' + i.error).sort(), online: O.api.online() };
  });
  ok('offline, edits show at once and wait: one item a record, none of them refused', r.pending === 2 && r.notSaved === 0 && r.list.join() === 'booking:b1:,gear:g2:', r);
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); const t = O.team; await new Promise(res => setTimeout(res, 300)); return { pending: t.pending().n, notes: (t.db.bookings[0] || {}).notes, gear: t.db.gear.map(g => g.id).sort().join(), leak: /TEAM-SECRET/.test(JSON.stringify(await O.disk())) }; });
  ok('after a restart, still offline, the edits are there, still waiting, and still sealed on the disk', r.pending === 2 && r.notes === 'TEAM-SECRET written offline' && r.gear === 'g1,g2' && !r.leak, r);
  await d.ctx.unroute(ORGP);
  await d.page.evaluate(() => window.dispatchEvent(new Event('online')));
  r = await d.page.evaluate(async () => { const left = await O.settle(O.team, 15000); return { left, vers: [...O.team._.rows.values()].filter(x => /^(booking:b1|gear:g2)$/.test(x.rid)).map(x => x.rid + '@' + x.ver).sort().join() }; });
  ok('back online they are sent by themselves, in order: the booking is at version 2, the new item at 1', r.left === 0 && r.vers === 'booking:b1@2,gear:g2@1', r);
  ok('no script error on the page', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  return { d, tid };
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on' }, limits: LIMITS });
  try {
    if (want('a')) await cacheGroup(browser, org);
    if (want('b')) { const b = await oneGroup(browser, org); await b.d.ctx.close(); }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
