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
  const O = window.O = { api: await at('api'), idb: await at('idb'), keys: await at('keys'), log: await at('log'), envelope: await at('envelope'), proto: await at('proto'), split: await at('split'), store: await import('./js/store.js'), lock: await import('./js/lock.js'), heard: {}, team: null };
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
async function newDevice(browser, { pin = false, init = null, ws = true, setup = null } = {}) {
  const ip = '10.77.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  if (!ws) await ctx.addInitScript(() => { window.WebSocket = function () { throw new Error('WebSockets are blocked here'); }; });
  if (init) await ctx.addInitScript(init);
  if (setup) await setup(ctx);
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
      room: (await db.all('msgs', { from: ['g', 0], to: ['g', Number.MAX_SAFE_INTEGER] })).map(x => x.key[1]), pending: (await db.all('msgs', { from: ['g', 'p'], to: ['g', 'p', '\uffff'] })).map(x => x.value.t),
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

/* ============================== c: two and three devices ============================== */
// Invites an address from the admin's device and joins with another device: the admin's open Vdex lets it in.
async function joinTeam(org, a, b, email, pages = ['bookings', 'crew', 'gear', 'venues'], more = {}) {
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  const st = await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.listen(); O.space.show(true); await O.settle(); return { first: typeof r === 'string' ? r : 'team', tid: O.team.tid, mid: O.team.me.mid }; }, [i.tid, i.mid]);
  return { inv, s, st, mid: inv.mid };
}
// The page's helpers for records: change one, read one, and the team's whole database as one text that two devices
// can be compared by (lists by id, keys in order; the times a device stamps itself are left in: they travel).
const recTools = () => {
  O.set = (list, id, patch) => O.store.update(db => { const r = db[list].find(x => x.id === id); Object.assign(r, patch); r.updatedAt = Date.now(); });
  O.get = (list, id) => { const r = O.team.db[list].find(x => x.id === id); return r ? JSON.parse(JSON.stringify(r)) : null; };
  O.text = (lists = ['bookings', 'crew', 'gear', 'kits', 'venues', 'insurance', 'logs', 'projectTemplates', 'myRoles']) => { const d = O.team.db, o = {}; for (const l of lists) o[l] = [...d[l]].sort((x, y) => (x.id < y.id ? -1 : 1)); o.deleted = Object.keys(d.deleted).sort(); return JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v)); };
  O.canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x));
  O.pullNow = () => O.sync.pull(O.team, { why: 'test' });
  // Everything sent and everything fetched: nothing waits here, and a pull has brought what the others sent.
  O.even = async () => { await O.settle(); await O.pullNow(); await O.settle(); };
};
const even = async (...ds) => { for (let i = 0; i < 2; i++) for (const d of ds) await d.page.evaluate(() => O.even()); };
const same = async (ds, lists) => { const texts = []; for (const d of ds) texts.push(await d.page.evaluate(l => O.text(l), lists)); return texts.every(t => t === texts[0]) ? true : texts; };

async function manyGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.c@example.com');
  await a.page.evaluate(recTools); await b.page.evaluate(recTools);
  await a.page.evaluate(async () => {
    O.space.show(true); const day = O.today(5);
    O.store.update(db => {
      db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', client: 'TEAM-SECRET client', date: day, start: '09:00', end: '17:00', status: 'Confirmed', notes: 'first notes', crew: ['c1'], gear: ['g1'], kits: [], venueId: 'v1', budget: { lines: [{ id: 'l1', desc: 'TEAM-SECRET line', qty: 1, rate: 100 }], updatedAt: 5 }, hires: [{ id: 'h1', name: 'TEAM-SECRET hire', role: 'Gaffer', rate: 350, rateUnit: 'day', days: 2 }], shots: [{ id: 's1', text: 'wide', done: false }, { id: 's2', text: 'close', done: false }], updatedAt: Date.now() });
      db.crew.push({ id: 'c1', name: 'TEAM-SECRET person', role: 'Gaffer', rate: 400, rateUnit: 'day', updatedAt: Date.now() });
      db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, value: 10, updatedAt: Date.now() }, { id: 'g2', name: 'TEAM-SECRET lens', category: 'Lens', qty: 1, updatedAt: Date.now() });
      db.venues.push({ id: 'v1', name: 'TEAM-SECRET hall', address: 'TEAM-SECRET street', updatedAt: Date.now() });
      db.insurance.push({ id: 'p1', provider: 'TEAM-SECRET insurer', updatedAt: Date.now() });
      db.billing = { ...db.billing, prefix: 'TS', updatedAt: Date.now() };
    });
    await O.settle();
  });
  const mailBefore = org.mail.length;

  // --- joining: let in by the admin's open Vdex, keys and all ---
  const j = await joinTeam(org, a, b, 'bea.c@example.com');
  ok('a device that asks to join waits, and is let in by a team device that is open: no tap anywhere', j.st.first === 'waiting' && j.st.tid === tid && j.st.mid === j.mid, j.st);
  let r = await a.page.evaluate(async mid => { await O.settle(); const t = O.team, m = t.member(mid), n = t.notices().filter(x => x.kind === 'gave-keys'); return { m, n, head: t.head().n, admit: t.state.members[mid].state }; }, j.mid);
  ok('the admitting device says so itself, at once: a notice with the new device\'s safety code', r.n.length === 1 && r.n[0].mid === j.mid && /^(\d{5} ){4}\d{5}$/.test(r.n[0].safety) && r.n[0].safety === r.m.devices[0].safety && r.n[0].seen === false, r.n);
  ok('the admin\'s list has the member with the name and address typed at the invitation (from the sealed directory), and their device', r.m.name === 'TEAM-SECRET bea.c' && r.m.email === 'bea.c@example.com' && r.m.state === 'member' && r.m.pages.join() === 'bookings,crew,gear,venues' && r.m.devices.length === 1, r.m);
  await org.settle(400); await org.alarm({ team: tid }); await org.settle(300);
  const mails = org.mail.slice(mailBefore).map(m => m.to + ' | ' + m.subject);
  ok('the member is emailed once about the new device (the join carried their own address, as api.js always sends it), and was emailed the invitation', mails.filter(m => m === 'bea.c@example.com | A new device joined your team on Vdex').length === 1 && mails.some(m => m === 'bea.c@example.com | You are invited to a team on Vdex'), mails);
  r = await b.page.evaluate(async () => {
    await O.wait(() => O.team.db.bookings.length === 1 && O.team.db.crew.length === 1);
    const t = O.team, bk = O.get('bookings', 'b1') || {}, c = O.get('crew', 'c1') || {}, disk = JSON.stringify(await O.disk());
    return { name: t.name, me: t.me, bk, c, n: [t.db.bookings.length, t.db.crew.length, t.db.gear.length, t.db.venues.length, t.db.insurance.length], billing: t.db.billing, can: ['bookings', 'crew', 'money', 'insurance', 'tcnotes', 'admin', 'edit'].map(w => O.store.can(w)), ring: Object.keys(t._.ring).sort().join(), rows: [...t._.rows.values()].map(x => x.rid.split(':')[0]), leak: /TEAM-SECRET|@example/.test(disk), members: t.members().map(m => m.name + '/' + m.email + '/' + m.role) };
  });
  ok('the new member\'s device has the team: its name, the pages it was given, and the records of those pages', r.name === 'TEAM-SECRET films' && r.me.role === 'member' && r.me.pages.join() === 'bookings,crew,gear,venues' && r.n.join() === '1,1,2,1,0' && r.bk.title === 'TEAM-SECRET shoot', r);
  ok('…with no money in them at all: no budget, no rate on a hired person or a crew member, no billing settings, no insurance', r.bk.budget === undefined && r.bk.hires[0].rate === undefined && r.bk.hires[0].name === 'TEAM-SECRET hire' && r.c.rate === undefined && r.billing.prefix === undefined && !r.rows.some(k => ['bmoney', 'cmoney', 'billing', 'policy'].includes(k)), [r.bk, r.c, r.billing, r.rows]);
  ok('…it holds only the keys of its pages, and the store answers for the member (no Money, no Insurance, not the admin)', r.ring === 'bookings,crew,gear,team,venues' && r.can.join() === 'true,true,false,false,false,false,true', [r.ring, r.can]);
  ok('…it sees who is in the team, and nothing of that is on its disk in plain', r.members.length === 2 && r.members[0] === '/ada.c@example.com/admin' && r.members[1] === 'TEAM-SECRET bea.c/bea.c@example.com/member' && !r.leak, r.members);

  // --- an edit on one device shows on the other, both ways, by itself ---
  await b.page.evaluate(() => O.set('bookings', 'b1', { notes: 'TEAM-SECRET notes from bea' }));
  r = await a.page.evaluate(async () => { const got = await O.wait(() => (O.get('bookings', 'b1') || {}).notes === 'TEAM-SECRET notes from bea', 8000); const bk = O.get('bookings', 'b1'); return { got, budget: bk.budget && bk.budget.lines.length, rate: bk.hires[0].rate, crew: bk.crew.join(), ev: O.heard.ev.filter(e => e[0] === 'change' && (e[1].rids || []).includes('booking:b1')).length }; });
  ok('a member\'s edit reaches the admin\'s device by itself (the socket says sync), and the booking keeps its money, which the member never held', r.got && r.budget === 1 && r.rate === 350 && r.crew === 'c1' && r.ev >= 1, r);
  await a.page.evaluate(() => O.set('gear', 'g2', { name: 'TEAM-SECRET lens 50mm' }));
  r = await b.page.evaluate(() => O.wait(() => (O.get('gear', 'g2') || {}).name === 'TEAM-SECRET lens 50mm', 8000));
  ok('…and the admin\'s edit reaches the member\'s', r === true);

  // --- both change one record before either hears of the other: merged, nothing lost ---
  await a.page.evaluate(() => O.outbox.pause()); await b.page.evaluate(() => O.outbox.pause());
  await a.page.evaluate(() => O.store.update(db => { const x = db.bookings.find(k => k.id === 'b1'); x.client = 'TEAM-SECRET client (ada)'; x.start = '08:00'; x.shots.push({ id: 's3', text: 'ada\'s shot', done: false }); x.shots = x.shots.filter(s => s.id !== 's1'); x.updatedAt = Date.now(); }));
  await b.page.evaluate(() => O.store.update(db => { const x = db.bookings.find(k => k.id === 'b1'); x.title = 'TEAM-SECRET shoot (bea)'; x.start = '07:00'; x.shots.push({ id: 's4', text: 'bea\'s shot', done: false }); x.shots.find(s => s.id === 's2').done = true; x.updatedAt = Date.now(); }));
  await a.page.evaluate(async () => { O.outbox.resume(); await O.settle(); });
  await b.page.evaluate(async () => { O.outbox.resume(); await O.settle(); });
  await even(a, b);
  r = { a: await a.page.evaluate(() => ({ bk: O.get('bookings', 'b1'), conflicts: O.team.conflicts() })), b: await b.page.evaluate(() => ({ bk: O.get('bookings', 'b1'), conflicts: O.team.conflicts(), ev: O.heard.ev.filter(e => e[0] === 'conflict').map(e => e[1]), ver: [...O.team._.rows.values()].find(x => x.rid === 'booking:b1').ver })) };
  ok('two devices changed one booking at once: each one\'s own fields are on both (the client from one, the title from the other)', r.a.bk.client === 'TEAM-SECRET client (ada)' && r.b.bk.client === 'TEAM-SECRET client (ada)' && r.a.bk.title === 'TEAM-SECRET shoot (bea)' && r.b.bk.title === 'TEAM-SECRET shoot (bea)', [r.a.bk.title, r.a.bk.client, r.b.bk.title, r.b.bk.client]);
  ok('…rows merge by id: a row added on each side stays, a row one deleted and the other left alone goes, a row one changed is changed', r.a.bk.shots.map(s => s.id + (s.done ? '!' : '')).sort().join() === 's2!,s3,s4' && JSON.stringify(r.a.bk.shots.map(s => s.id).sort()) === JSON.stringify(r.b.bk.shots.map(s => s.id).sort()), [r.a.bk.shots, r.b.bk.shots]);
  ok('…the one field both changed to different values keeps the later sender\'s own, on both devices, and that device notes theirs', r.b.bk.start === '07:00' && r.a.bk.start === '07:00' && r.b.conflicts.length === 1 && r.b.conflicts[0].rid === 'booking:b1' && r.b.conflicts[0].fields.length === 1 && r.b.conflicts[0].fields[0].path.join() === 'start' && r.b.conflicts[0].fields[0].theirs === '08:00' && r.b.conflicts[0].fields[0].mine === '07:00' && r.a.conflicts.length === 0 && r.b.ev.length >= 1, [r.b.conflicts, r.a.bk.start, r.b.bk.start]);
  ok('…and the admin\'s copy still has its money: a merge by a device without Money never touched the money part', r.a.bk.budget.lines[0].desc === 'TEAM-SECRET line' && r.a.bk.hires[0].rate === 350, r.a.bk);
  r = await b.page.evaluate(async () => { const done = await O.team.useTheirs('booking:b1', ['start']); await O.settle(); return { done, start: O.get('bookings', 'b1').start, conflicts: O.team.conflicts().length }; });
  await even(a, b);
  const startA = await a.page.evaluate(() => O.get('bookings', 'b1').start);
  ok('Use theirs puts their value in, as an edit of this device: it is sent, the notice is gone, and both devices agree', r.done === true && r.start === '08:00' && r.conflicts === 0 && startA === '08:00', [r, startA]);
  r = await a.page.evaluate(() => { const bk = O.get('bookings', 'b1'); delete bk.budget; bk.hires = bk.hires.map(h => ({ id: h.id, name: h.name, role: h.role })); return O.canon(bk); });
  const r2 = await b.page.evaluate(() => { const bk = O.get('bookings', 'b1'); bk.hires = bk.hires.map(h => ({ id: h.id, name: h.name, role: h.role })); return O.canon(bk); });
  ok('…and, money aside, the two devices hold the same booking, field for field', r === r2, [r, r2]);

  // --- an edit made while another is on its way is never sent over it, and never lost ---
  let held = []; const slow = async route => { held.push(route); if (held.length === 1) { await sleep(900); } return route.continue(); };
  await b.ctx.route(u => u.pathname.endsWith('/push'), slow);
  r = await b.page.evaluate(async () => {
    const row = () => [...O.team._.rows.values()].find(x => x.rid === 'booking:b1'), v0 = row().ver;
    O.set('bookings', 'b1', { notes: 'TEAM-SECRET first, on its way' });
    await new Promise(res => setTimeout(res, 350));               // the first push is in flight now
    O.set('bookings', 'b1', { notes: 'TEAM-SECRET second, typed meanwhile' }); O.set('bookings', 'b1', { client: 'TEAM-SECRET client, typed meanwhile' });
    const mid = { pending: O.team.pending().n, shown: O.get('bookings', 'b1').notes };
    await O.settle();
    return { v0, v1: row().ver, mid, notes: O.get('bookings', 'b1').notes, conflicts: O.team.conflicts().length };
  });
  await b.ctx.unroute(u => u.pathname.endsWith('/push'), slow);
  await even(a, b);
  let seenA = await a.page.evaluate(() => { const k = O.get('bookings', 'b1'); return [k.notes, k.client]; });
  ok('an edit made while a push of the same record is on its way shows at once and waits', r.mid.pending === 1 && r.mid.shown === 'TEAM-SECRET second, typed meanwhile', r.mid);
  ok('…and when the answer comes it is sent again on top: two versions, the later text on both devices, no conflict', r.v1 === r.v0 + 2 && held.length === 2 && r.conflicts === 0 && seenA[0] === 'TEAM-SECRET second, typed meanwhile' && seenA[1] === 'TEAM-SECRET client, typed meanwhile', [r, held.length, seenA]);

  // --- what only the admin may write is put back, and never queued ---
  r = await b.page.evaluate(async () => {
    const t = O.team, before = O.text(), n0 = t.pending().n;
    const done = O.store.update(db => {
      db.billing = { ...db.billing, prefix: 'HACK', updatedAt: Date.now() }; db.profile.business = 'HACK'; db.priceList = { list: [{ id: 'x', desc: 'HACK' }], region: '', updatedAt: 1 };
      db.projectTemplates.push({ id: 't9', name: 'HACK' }); db.templates = { Wedding: { prep: ['HACK'] } };
      db.insurance.push({ id: 'p9', provider: 'HACK' }); db.logs.push({ id: 'l9', title: 'HACK', notes: [] }); db.shifts.push({ id: 's9', date: O.today(), start: 1, end: 2, breaks: [] });
    });
    const now = { done, billing: t.db.billing.prefix, business: t.db.profile.business, price: t.db.priceList.list, tpl: t.db.projectTemplates.length, chk: Object.keys(t.db.templates).length, ins: t.db.insurance.length, logs: t.db.logs.length, shifts: t.db.shifts.length, pending: t.pending().n - n0, same: O.text() === before, toast: document.body.textContent.includes('Only your admin can change that.') };
    await O.settle();
    return { ...now, list: O.outbox.list(t).length, hack: [...t._.local.keys()] };
  });
  ok('a member\'s write to the billing settings, the business details, the price list and the templates is put back at once, and the person is told once', r.billing === undefined && r.business !== 'HACK' && r.price === null && r.tpl === 0 && r.chk === 0 && r.toast, r);
  ok('…so is anything written to a page the member lacks, and to hours (which are never the team\'s); nothing of it is queued', r.ins === 0 && r.logs === 0 && r.shifts === 0 && r.pending === 0 && r.list === 0 && r.hack.length === 0 && r.same, r);
  await even(a, b);
  r = await a.page.evaluate(() => ({ billing: O.team.db.billing.prefix, tpl: O.team.db.projectTemplates.length, ins: O.team.db.insurance.map(p => p.id).join() }));
  ok('…and nothing of it reached the admin', r.billing === 'TS' && r.tpl === 0 && r.ins === 'p1', r);
  // the admin's own write to those kinds goes through, and the member reads it
  await a.page.evaluate(async () => { O.store.update(db => { db.projectTemplates.push({ id: 't1', name: 'TEAM-SECRET template', updatedAt: Date.now() }); db.templates = { Wedding: { prep: ['TEAM-SECRET step'] } }; }); await O.settle(); });
  r = await b.page.evaluate(async () => { await O.wait(() => O.team.db.projectTemplates.length === 1 && O.team.db.templates.Wedding); return { tpl: O.team.db.projectTemplates.map(x => x.name).join(), chk: JSON.stringify(O.team.db.templates) }; });
  ok('the admin\'s templates reach a member with Bookings, who can use them', r.tpl === 'TEAM-SECRET template' && r.chk === '{"Wedding":{"prep":["TEAM-SECRET step"]}}', r);

  // --- a third device, with Bookings alone: the ids a booking keeps of pages it lacks survive its Save ---
  const c = await newDevice(browser); await c.page.evaluate(recTools);
  const jc = await joinTeam(org, a, c, 'cam.c@example.com', ['bookings']);
  r = await c.page.evaluate(async () => {
    await O.wait(() => O.team.db.bookings.length === 1);
    const t = O.team, bk = O.get('bookings', 'b1');
    const seen = { crew: bk.crew, gear: bk.gear, venue: bk.venueId, lists: [t.db.crew.length, t.db.gear.length, t.db.venues.length], ring: Object.keys(t._.ring).sort().join(), can: ['bookings', 'crew', 'gear', 'venues'].map(w => O.store.can(w)).join() };
    // what the booking's form does when its crew, kit and venue boxes are not drawn: it writes them empty
    O.store.update(db => { const x = db.bookings.find(k => k.id === 'b1'); x.crew = []; x.gear = []; x.kits = []; delete x.venueId; x.gearQty = {}; x.notes = 'TEAM-SECRET saved by cam'; x.crewStatus = { h1: 'Confirmed', c1: 'Declined' }; x.crewCall = { h1: '06:30' }; x.updatedAt = Date.now(); });
    const now = O.get('bookings', 'b1');
    await O.settle();
    return { seen, now };
  });
  ok('a member with Bookings alone holds a booking with the ids of its crew, kit and venue, and none of those pages\' records or keys', r.seen.crew.join() === 'c1' && r.seen.gear.join() === 'g1' && r.seen.venue === 'v1' && r.seen.lists.join() === '0,0,0' && r.seen.ring === 'bookings,team' && r.seen.can === 'true,false,false,false', r.seen);
  ok('whatever a form wrote into those fields, they are as before the edit, on that device at once', r.now.crew.join() === 'c1' && r.now.gear.join() === 'g1' && r.now.venueId === 'v1' && r.now.notes === 'TEAM-SECRET saved by cam', r.now);
  await even(a, b, c);
  r = await a.page.evaluate(() => O.get('bookings', 'b1'));
  ok('…and for everyone else: the booking still has its crew, kit and venue, and the member\'s own change is there', r.crew.join() === 'c1' && r.gear.join() === 'g1' && r.venueId === 'v1' && r.notes === 'TEAM-SECRET saved by cam', r);
  ok('…a hired person is the booking\'s own row: the status and call time the member set for one stand; an entry under a crew id is not theirs to write', r.crewStatus && r.crewStatus.h1 === 'Confirmed' && r.crewStatus.c1 === undefined && r.crewCall.h1 === '06:30', [r.crewStatus, r.crewCall]);

  // --- three devices, edits in every order: they end the same ---
  for (const d of [a, b, c]) await d.page.evaluate(() => O.outbox.pause());
  await a.page.evaluate(() => { O.set('bookings', 'b1', { end: '18:30' }); O.store.upsert('bookings', { id: 'b2', title: 'TEAM-SECRET second job', date: O.today(9), status: 'Enquiry', crew: [], gear: [], kits: [] }); });
  await b.page.evaluate(() => { O.set('bookings', 'b1', { address: 'TEAM-SECRET address from bea' }); O.store.upsert('bookings', { id: 'b3', title: 'TEAM-SECRET third job', date: O.today(11), status: 'Enquiry', crew: [], gear: [], kits: [] }); });
  await c.page.evaluate(() => { O.set('bookings', 'b1', { type: 'Corporate' }); O.store.update(db => { const x = db.bookings.find(k => k.id === 'b1'); x.shots.push({ id: 's9', text: 'cam\'s shot', done: false }); x.updatedAt = Date.now(); }); });
  await c.page.evaluate(() => O.outbox.resume()); await b.page.evaluate(() => O.outbox.resume()); await a.page.evaluate(() => O.outbox.resume());
  await even(a, b, c); await even(a, b, c);
  const cores = [];
  for (const d of [a, b, c]) cores.push(await d.page.evaluate(() => O.canon([...O.team.db.bookings].sort((x, y) => (x.id < y.id ? -1 : 1)).map(k => O.split.split('booking', k).core))));
  r = await c.page.evaluate(() => ({ bk: O.get('bookings', 'b1'), n: O.team.db.bookings.length, conflicts: O.team.conflicts().length, pending: O.team.pending().n }));
  ok('three devices each changed the booking and two added one: all three end with the same three bookings, every change in', cores[0] === cores[1] && cores[1] === cores[2] && r.n === 3 && r.bk.end === '18:30' && r.bk.address === 'TEAM-SECRET address from bea' && r.bk.type === 'Corporate' && r.bk.shots.some(x => x.id === 's9') && r.pending === 0, [r, cores[0] === cores[1], cores[1] === cores[2]]);

  // --- deleting: a tombstone, and what named the deleted thing is tidied on every device ---
  await a.page.evaluate(async () => { O.store.remove('gear', 'g1'); await O.settle(); });
  await even(a, b, c);
  r = { a: await a.page.evaluate(() => ({ gear: O.team.db.gear.map(g => g.id).join(), bk: O.get('bookings', 'b1').gear, dead: !!O.team.db.deleted.g1 })), b: await b.page.evaluate(() => ({ gear: O.team.db.gear.map(g => g.id).join(), bk: O.get('bookings', 'b1').gear, dead: !!O.team.db.deleted.g1, row: (() => { const x = [...O.team._.rows.values()].find(k => k.rid === 'gear:g1'); return x && [x.f, x.body]; })() })), c: await c.page.evaluate(() => O.get('bookings', 'b1').gear) };
  ok('an item deleted on one device is gone on the others, as a tombstone they keep; the booking that named it no longer does', r.a.gear === 'g2' && r.b.gear === 'g2' && r.b.dead && r.b.row && r.b.row[0] === 1 && r.b.row[1] === null && r.a.bk.length === 0 && r.b.bk.length === 0 && r.c.length === 0, r);
  // deleted by them while I was editing: asked, never dropped
  await b.page.evaluate(() => { O.outbox.pause(); O.set('venues', 'v1', { name: 'TEAM-SECRET hall, renamed by bea' }); });
  await a.page.evaluate(async () => { O.store.remove('venues', 'v1'); await O.settle(); });
  r = await b.page.evaluate(async () => { O.outbox.resume(); await O.settle(); await O.pullNow(); await O.settle(); const ns = O.team.notSaved(); return { ns: ns.map(i => i.rid + ':' + i.error + ':' + i.what), shown: (O.get('venues', 'v1') || {}).name, pending: O.team.pending().n, id: ns[0] && ns[0].id, text: ns[0] && ns[0].text }; });
  ok('a record deleted by someone else while this device was editing it goes to Not saved (deleted), with what was typed; the edit is still shown and nothing is sent', r.ns.join() === 'venue:v1:deleted:TEAM-SECRET hall, renamed by bea' && r.shown === 'TEAM-SECRET hall, renamed by bea' && r.pending === 0 && /renamed by bea/.test(r.text), r);
  await b.page.evaluate(async id => { await O.team.retry(id); await O.settle(); }, r.id);
  await even(a, b);
  r = { a: await a.page.evaluate(() => ({ v: (O.get('venues', 'v1') || {}).name, dead: !!O.team.db.deleted.v1 })), b: await b.page.evaluate(() => O.team.notSaved().length) };
  ok('…Try again restores it for everyone, on top of the deletion', r.a.v === 'TEAM-SECRET hall, renamed by bea' && !r.a.dead && r.b === 0, r);
  // edited by them, deleted by me: the deletion wins, and a notice says so
  await b.page.evaluate(() => { O.outbox.pause(); O.store.remove('gear', 'g2'); });
  await a.page.evaluate(async () => { O.set('gear', 'g2', { name: 'TEAM-SECRET lens, renamed by ada' }); await O.settle(); });
  await b.page.evaluate(async () => { O.outbox.resume(); await O.settle(); });
  await even(a, b);
  r = { a: await a.page.evaluate(() => O.team.db.gear.map(g => g.id).join()), b: await b.page.evaluate(() => ({ gear: O.team.db.gear.length, notice: O.team.notices().filter(n => n.kind === 'deleted-over').map(n => n.rid).join(), ns: O.team.notSaved().length })) };
  ok('a record this device deleted while someone else edited it stays deleted, on both, and a notice says so', r.a === '' && r.b.gear === 0 && r.b.notice === 'gear:g2' && r.b.ns === 0, r);
  // discard: an edit the server will not take is dropped only on the person's word, and the record shows as the server holds it
  r = await b.page.evaluate(async () => {
    O.outbox.pause(); O.set('crew', 'c1', { notes: 'x'.repeat(600000) });   // over what a note may hold: a shape the server's readers would refuse
    O.outbox.resume(); await O.settle();
    const ns = O.team.notSaved(), shown = O.get('crew', 'c1').notes.length;
    await O.team.discard(ns[0].id);
    return { ns: ns.map(i => i.rid + ':' + i.error).join(), shown, after: O.get('crew', 'c1').notes, left: O.team.notSaved().length + O.team.pending().n };
  });
  ok('an edit that cannot be sealed (a shape no reader would take) is never sent: Not saved, with its reason; Discard shows the record as the server holds it', r.ns === 'crew:c1:shape' && r.shown === 600000 && r.after === undefined && r.left === 0, r);

  // --- quote and invoice numbers: the server's counter ---
  r = await a.page.evaluate(async () => { const n = O.team.numbers; return { q1: await n.next('quote'), q2: await n.next('quote'), set: await n.set('invoice', 100), i: await n.next('invoice'), back: await O.try(() => n.set('invoice', 5)) }; });
  ok('numbers.next() counts up on the server; numbers.set() puts a counter where the admin says, and never backwards', r.q1 === 1 && r.q2 === 2 && r.set === 100 && r.i === 101 && r.back.err && r.back.err.code === 'bad-request', r);
  r = await b.page.evaluate(async () => ({ next: await O.try(() => O.team.numbers.next('quote')), set: await O.try(() => O.team.numbers.set('quote', 50)) }));
  ok('…a member without Money gets none, and cannot move a counter', r.next.err && r.next.err.code === 'forbidden' && r.set.err && r.set.err.code === 'forbidden', r);
  await a.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await a.page.evaluate(async () => { await O.try(() => O.api.request('me')); return O.team.numbers.next('quote'); });
  await a.ctx.unroute(ORGP); await a.page.evaluate(async () => { window.dispatchEvent(new Event('online')); await O.api.request('me'); });
  ok('…and offline the answer is null: the document waits for its number', r === null, r);

  // --- a page taken away: its records and key leave the device, the key is changed, and it comes back whole ---
  r = await a.page.evaluate(async mid => { await O.team.admin.pages(mid, ['bookings', 'gear', 'venues']); await O.settle(); await O.pullNow(); await O.settle(); const sc = O.team.state.scopes.crew; O.store.upsert('crew', { id: 'c9', name: 'TEAM-SECRET new person', role: 'Sound' }); await O.settle(); return { e: sc.e, due: sc.due, key: Object.keys(O.team._.ring.crew.keys).join() }; }, j.mid);
  ok('taking a page from a member makes its key due, and the admin\'s device changes it before it writes anything there', r.e === 2 && r.due === false && r.key === '1,2', r);
  r = await b.page.evaluate(async () => { await O.wait(() => !O.team.me.pages.includes('crew')); await O.even(); const t = O.team, disk = await O.disk(); return { pages: t.me.pages.join(), crew: t.db.crew.length, ring: Object.keys(t._.ring).sort().join(), rows: [...t._.rows.values()].filter(x => x.s === 'crew').length, can: O.store.can('crew'), bk: O.get('bookings', 'b1').crew.join(), recs: disk.idb['logi-team'].recs.length }; });
  ok('the member\'s device drops the page at once: its list, its records, its key; a booking still names its crew by id', r.pages === 'bookings,gear,venues' && r.crew === 0 && r.ring === 'bookings,gear,team,venues' && r.rows === 0 && r.can === false && r.bk === 'c1', r);
  await a.page.evaluate(async mid => { await O.team.admin.pages(mid, ['bookings', 'crew', 'gear', 'venues']); await O.settle(); await O.pullNow(); }, j.mid);
  r = await b.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.team.db.crew.length === 2; }, 12000); const t = O.team; return { crew: t.db.crew.map(x => x.id).sort().join(), keys: t._.ring.crew ? Object.keys(t._.ring.crew.keys).join() : '', name: (O.get('crew', 'c9') || {}).name }; });
  ok('given the page back, it gets both keys from a device that holds them and the page whole, the record written under the new key too', r.crew === 'c1,c9' && r.keys === '1,2' && r.name === 'TEAM-SECRET new person', r);

  for (const d of [a, b, c]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  return { a, b, c, tid, mid: j.mid, cmid: jc.mid };
}

/* ============================== f: chat and files ============================== */
const chatTools = () => {
  O.say = async (room, text, more = {}) => { const r = await O.outbox.message(O.team, { room, text, ...more }); await O.settle(); return r.id; };
  O.room = async (room, opts) => (await O.sync.room(O.team, room, opts)).map(m => ({ seq: m.seq, id: m.id, ver: m.ver, text: m.text, mine: m.mine, pending: m.pending, failed: m.failed, gone: m.gone, edited: m.edited, mid: m.mid, files: m.files, mentions: m.mentions }));
  O.unread = room => (O.team.rooms().find(x => x.room === room) || {});
  O.lastUnread = room => { const e = O.heard.ev.filter(x => x[0] === 'unread' && x[1].room === room).pop(); return e ? e[1] : null; };
  O.bytes = (n, seed = 7) => { const b = new Uint8Array(n); let v = seed; for (let i = 0; i < n; i++) { v = (v * 1103515245 + 12345) & 0x7fffffff; b[i] = v >>> 16; } b.set(new TextEncoder().encode('TEAM-SECRET file body'), 100); return b; };
  O.sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
};
async function chatGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.f@example.com');
  for (const d of [a, b]) { await d.page.evaluate(recTools); await d.page.evaluate(chatTools); }
  await a.page.evaluate(async () => { O.space.show(true); O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET shoot', date: O.today(4), status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
  const j = await joinTeam(org, a, b, 'bea.f@example.com', ['bookings']);
  for (const d of [a, b]) await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));
  const amid = await a.page.evaluate(() => O.team.me.mid);

  // --- a message: written, sealed, sent, given its place; the other device hears at once ---
  let r = await a.page.evaluate(async mid => { const id = await O.say('g', 'TEAM-SECRET hello @bea', { mentions: [mid] }); return { id, room: await O.room('g'), rooms: O.team.rooms() }; }, j.mid);
  const m1 = r.id;
  ok('a message sent in the general room has its place (seq 1), is the sender\'s own, and is no longer pending', r.room.length === 1 && r.room[0].seq === 1 && r.room[0].id === m1 && r.room[0].mine && !r.room[0].pending && r.room[0].text === 'TEAM-SECRET hello @bea', r.room);
  r = await b.page.evaluate(async () => { await O.wait(() => O.unread('g').n === 1); return { room: await O.room('g'), un: O.unread('g'), ev: O.lastUnread('g'), leak: /TEAM-SECRET hello/.test(JSON.stringify(await O.disk())) }; });
  ok('the other device gets it over the socket, opens it, and counts it unread, with the mention found on the device', r.room.length === 1 && r.room[0].text === 'TEAM-SECRET hello @bea' && !r.room[0].mine && r.un.n === 1 && r.un.mention === true && r.ev && r.ev.n === 1 && r.ev.mention === true, r);
  ok('…and keeps it sealed: the text is nowhere on its disk', r.leak === false);
  let peek = await org.peek({ team: tid });
  ok('the server holds one sealed message and logged nothing of it', peek.count.msgs === 1 && !/TEAM-SECRET/.test(JSON.stringify(org.logs)), peek.count);

  // --- written offline: shown as sending, kept across a restart, sent in the order written ---
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); const i1 = (await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET offline one' })).id, i2 = (await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET offline two' })).id; await new Promise(res => setTimeout(res, 300)); return { ids: [i1, i2], room: await O.room('g'), pending: O.team.pending().n }; });
  ok('a message written offline shows under the rest as pending, in the order written', r.room.length === 3 && r.room[1].pending && r.room[1].seq === 0 && r.room[1].text === 'TEAM-SECRET offline one' && r.room[2].text === 'TEAM-SECRET offline two' && r.room[2].mine && r.pending === 2, r.room);
  await b.page.close(); await openPage(b); await b.page.evaluate(recTools); await b.page.evaluate(chatTools);
  r = await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await new Promise(res => setTimeout(res, 200)); const disk = JSON.stringify(await O.disk()); return { room: await O.room('g'), pending: O.team.pending().n, leak: /TEAM-SECRET/.test(disk) }; });
  ok('after a restart, still offline, they are still there to be sent, and still sealed on the disk', r.room.filter(m => m.pending).map(m => m.text).join('|') === 'TEAM-SECRET offline one|TEAM-SECRET offline two' && r.room[0].seq === 1 && r.pending === 2 && !r.leak, r);
  await b.ctx.unroute(ORGP);
  r = await b.page.evaluate(async () => { window.dispatchEvent(new Event('online')); const left = await O.settle(O.team, 15000); return { left, room: await O.room('g') }; });
  ok('back online they go by themselves and take their places in the order they were written', r.left === 0 && r.room.map(m => m.seq + ':' + m.text.slice(12)).join('|') === '1:hello @bea|2:offline one|3:offline two' && r.room.every(m => !m.pending), r);
  r = await a.page.evaluate(async () => { await O.wait(() => O.unread('g').n === 2); return { room: (await O.room('g')).map(m => m.seq + ':' + m.text.slice(12)).join('|'), un: O.unread('g') }; });
  ok('the other device has them in the same order, and counts two unread (its own message is not unread)', r.room === '1:hello @bea|2:offline one|3:offline two' && r.un.n === 2 && !r.un.mention, r);

  // --- read marks: only up, shared by the member's devices through the server ---
  r = await a.page.evaluate(async () => { const done = await O.outbox.read(O.team, 'g', 3), again = await O.outbox.read(O.team, 'g', 2); await O.settle(); return { done, again, un: O.unread('g'), ev: O.lastUnread('g') }; });
  ok('reading a room moves this member\'s mark up (never down) and the count to nothing', r.done === true && r.again === false && r.un.read === 3 && r.ev.n === 0, r);
  await a.page.close(); await openPage(a); await a.page.evaluate(recTools); await a.page.evaluate(chatTools);
  r = await a.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await O.pullNow(); return O.team.rooms().find(x => x.room === 'g'); });
  ok('the mark is on the server: after a restart and a pull the room is still read up to 3', r && r.read === 3 && r.n === 0 && r.seq === 3, r);
  await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));

  // --- edit and delete: one's own; the admin's hand on another's; a member cannot touch another's ---
  r = await a.page.evaluate(async id => { await O.outbox.message(O.team, { room: 'g', id, text: 'TEAM-SECRET hello, edited' }); await O.settle(); return (await O.room('g'))[0]; }, m1);
  ok('an edit is the same message at its place with the next version, marked edited by its signer', r.seq === 1 && r.ver === 2 && r.text === 'TEAM-SECRET hello, edited' && r.edited && r.edited.by === amid, r);
  r = await b.page.evaluate(async id => { await O.wait(async () => (await O.room('g'))[0].ver === 2); const before = (await O.room('g'))[0]; await O.outbox.message(O.team, { room: 'g', id, text: 'TEAM-SECRET bea was here' }); await O.settle(); const ns = O.team.notSaved(); if (ns[0]) await O.team.discard(ns[0].id); return { before, ns, after: (await O.room('g')).filter(m => m.id === id) }; }, m1);
  ok('the other device shows the edit', r.before.text === 'TEAM-SECRET hello, edited' && r.before.edited.by === amid, r.before);
  ok('a member cannot edit another\'s message: the server refuses it, it goes to Not saved, and nothing changes', r.ns.length === 1 && r.ns[0].kind === 'msg' && r.ns[0].error === 'forbidden' && r.after.length === 1 && r.after[0].text === 'TEAM-SECRET hello, edited', r);
  const ids = await b.page.evaluate(async () => (await O.room('g')).map(m => m.id));
  r = await a.page.evaluate(async id => { await O.outbox.message(O.team, { room: 'g', id, text: 'TEAM-SECRET put right by the admin' }); await O.settle(); return (await O.room('g'))[1]; }, ids[1]);
  ok('the admin can edit a member\'s message: it stays the member\'s, and says who edited it', r.text === 'TEAM-SECRET put right by the admin' && r.mid === j.mid && r.mine === false && r.edited.by === amid, r);
  // unread, then deleted: it stops counting at once (PPL-09)
  await b.page.evaluate(() => O.say('g', 'TEAM-SECRET to be deleted'));
  r = await a.page.evaluate(() => O.wait(() => O.unread('g').n === 1 && O.lastUnread('g').n === 1));
  const m4 = await b.page.evaluate(async () => (await O.room('g')).pop().id);
  await b.page.evaluate(async id => { await O.outbox.message(O.team, { room: 'g', id, gone: true }); await O.settle(); }, m4);
  const r3 = await a.page.evaluate(async () => { await O.wait(() => O.lastUnread('g').n === 0); const m = (await O.room('g')).pop(); return { ev: O.lastUnread('g'), m, leak: /to be deleted/.test(JSON.stringify(O.team._.chats.get('g').msgs.get(4))) }; });
  ok('a deleted message arrives as a deletion, shows as deleted with nothing of its text, and stops counting as unread at once', r === true && r3.ev.n === 0 && r3.m.gone === true && r3.m.text === '' && r3.m.seq === 4 && r3.m.ver === 2 && !r3.leak, r3);

  // --- a booking's chat: its room is the booking's scrambled id, sealed with the Bookings key ---
  r = await a.page.evaluate(async () => { const room = 'b.' + O.team._.ridKey.get('booking:b1'); const id = await O.say(room, 'TEAM-SECRET about the shoot'); return { room, id, scope: O.proto.scopeOfRoom(room) }; });
  const broom = r.room;
  r = await b.page.evaluate(async room => { await O.wait(() => O.unread(room).n === 1); return { same: room === 'b.' + O.team._.ridKey.get('booking:b1'), room: await O.room(room), rooms: O.team.rooms().map(x => x.room).sort() }; }, broom);
  ok('a booking\'s chat is a room named by the booking\'s scrambled id; a member with Bookings gets its messages', /^b\.[A-Za-z0-9_-]{22}$/.test(broom) && r.same && r.room.length === 1 && r.room[0].text === 'TEAM-SECRET about the shoot' && r.rooms.length === 2, r);

  // --- older messages are fetched a page at a time; the newest 200 are kept ---
  r = await a.page.evaluate(async () => { for (let i = 0; i < 12; i++) await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET line ' + i }); await O.settle(O.team, 20000); const top = await O.room('g', { limit: 5 }), older = await O.room('g', { before: top[0].seq, limit: 5 }); return { top: top.map(m => m.seq).join(), older: older.map(m => m.seq).join() }; });
  ok('room() answers the newest messages oldest first, and a page before a place', r.top === '12,13,14,15,16' && r.older === '7,8,9,10,11', r);

  // --- files: sealed in chunks, resumable with the same sealed bytes, downloaded and opened ---
  const puts = []; let block = 1;
  const watch = async route => { const q = route.request(), m = /\/files\/([A-Za-z0-9_-]+)\/(\d+)$/.exec(new URL(q.url()).pathname); if (q.method() !== 'PUT' || !m) return route.continue(); const body = q.postDataBuffer(); puts.push({ i: Number(m[2]), n: body.length, sha: require('crypto').createHash('sha256').update(body).digest('hex'), plain: body.includes('TEAM-SECRET') }); if (Number(m[2]) === block) return route.abort('internetdisconnected'); return route.continue(); };
  await a.ctx.route(u => /\/files\//.test(u.pathname), watch);
  r = await a.page.evaluate(async () => {
    const bytes = O.bytes(5 * 1024 * 1024 + 1234), blob = new Blob([bytes], { type: 'video/mp4' }); O.fileSha = await O.sha(bytes); O.prog = [];
    const tried = await O.try(() => O.files.upload(O.team, { room: 'g', blob, name: 'TEAM-SECRET clip.mp4', onProgress: p => O.prog.push(p.sealed + '/' + p.sent) }));
    const disk = await O.disk();
    return { tried, pending: await O.files.pending(O.team), blobs: disk.idb['logi-team'].blobs.map(x => x[0] + ':' + x[2]), leak: /TEAM-SECRET/.test(JSON.stringify(disk)), prog: O.prog };
  });
  ok('an upload whose connection breaks stays pending: every chunk was sealed once and kept, the one the server has is let go', r.tried.err && r.pending.length === 1 && r.pending[0].n === 2 && r.pending[0].whole === true && r.pending[0].sent === 1 && r.blobs.length === 1 && /,1\]:sealed$/.test(r.blobs[0]) && r.prog.includes('2/1'), r);
  ok('…sealed on the disk too (the chunk, the file\'s name and its key): nothing of the file is there in plain, and nothing plain went to the server', !r.leak && puts.length === 2 && puts.every(p => !p.plain) && puts[0].n === 4 * 1024 * 1024 + 16, [r.leak, puts]);
  const fid = r.pending[0].fid, firstSha = puts.find(p => p.i === 1).sha;
  await a.page.close(); await openPage(a); await a.page.evaluate(recTools); await a.page.evaluate(chatTools);
  block = -1; puts.length = 0;
  r = await a.page.evaluate(async id => { O.team = await O.space.resume(); O.listen(); const pend = await O.files.pending(O.team), file = await O.files.resume(O.team, id); O.file = file; return { pend, file, after: await O.files.pending(O.team), blobs: (await O.disk()).idb['logi-team'].blobs.length }; }, fid);
  ok('after a restart resume() asks which chunks the server has and sends only the rest, the very bytes sealed before (one file key seals one sequence only)', r.pend.length === 1 && puts.length === 1 && puts[0].i === 1 && puts[0].sha === firstSha && r.after.length === 0 && r.blobs === 0, [puts, firstSha, r]);
  ok('…and answers what the message carries: the file\'s id, name, type, size, chunk count, key and nonce', r.file.fid === fid && r.file.name === 'TEAM-SECRET clip.mp4' && r.file.type === 'video/mp4' && r.file.size === 5 * 1024 * 1024 + 1234 && r.file.n === 2 && r.file.key.length === 43 && r.file.nonce.length === 11, r.file);
  await a.ctx.unroute(u => /\/files\//.test(u.pathname), watch);
  await a.page.evaluate(async () => { await O.wait(() => O.live.state() === 'socket'); await O.say('g', 'TEAM-SECRET the clip', { files: [O.file] }); O.fileSha = await O.sha(O.bytes(5 * 1024 * 1024 + 1234)); });
  r = await b.page.evaluate(async () => {
    await O.wait(async () => (await O.room('g')).some(m => m.files.length));
    const m = (await O.room('g')).filter(x => x.files.length).pop(), f = m.files[0], got = [];
    const blob = await O.files.download(O.team, f, { onProgress: p => got.push(p.got) }), bytes = new Uint8Array(await blob.arrayBuffer());
    const parts = []; const rd = O.files.stream(O.team, f).getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); }
    const streamed = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { streamed.set(p, at); at += p.length; }
    const bent = await O.try(() => O.files.download(O.team, { ...f, key: f.key.slice(0, -2) + (f.key.endsWith('AA') ? 'BB' : 'AA') })), short = await O.try(() => O.files.download(O.team, { ...f, n: 1, size: 4 * 1024 * 1024 }));
    return { name: f.name, type: blob.type, size: bytes.length, sha: await O.sha(bytes), streamed: await O.sha(streamed), chunks: parts.length, got, bent, short };
  });
  const want2 = await a.page.evaluate(() => O.fileSha);
  ok('the other device reads the file\'s name from the message, downloads it chunk by chunk and has the same bytes; stream() gives them a chunk at a time', r.name === 'TEAM-SECRET clip.mp4' && r.type === 'video/mp4' && r.size === 5 * 1024 * 1024 + 1234 && r.sha === want2 && r.streamed === want2 && r.chunks === 2 && r.got.join() === '1,2', r);
  ok('…a chunk does not open under another key, nor as a chunk of a file cut short', r.bent.err && r.bent.err.name === 'EnvelopeError' && r.short.err && r.short.err.name === 'EnvelopeError', [r.bent, r.short]);
  r = await a.page.evaluate(async () => {
    const big = await O.try(() => O.files.upload(O.team, { room: 'g', blob: { size: 200 * 1024 * 1024 + 1, slice() { throw new Error('never read'); } }, name: 'big' }));
    const none = await O.try(() => O.files.upload(O.team, { room: 'nowhere', blob: new Blob(['x']) }));
    const ctl = new AbortController(); let fidNow = '';
    const going = O.files.upload(O.team, { room: 'g', blob: new Blob([O.bytes(300000)]), name: 'stopped', signal: ctl.signal, onProgress: p => { fidNow = p.fid; ctl.abort(); } }).catch(e => e.name);
    const how = await going, pend = await O.files.pending(O.team);
    await O.files.cancel(O.team, fidNow);
    return { big, none, how, pend: pend.map(p => p.name), after: (await O.files.pending(O.team)).length, blobs: (await O.disk()).idb['logi-team'].blobs.length, gone: await O.try(() => O.files.resume(O.team, fidNow)) };
  });
  ok('a file over 200 MiB is refused before a byte is read or sent (file-size), and a room that is none is not uploaded to', r.big.err && r.big.err.code === 'file-size' && r.none.err && r.none.err.code === 'bad-request', r);
  ok('an upload that is stopped stays pending until cancel() drops it, here and on the server', r.how === 'AbortError' && r.pend.join() === 'stopped' && r.after === 0 && r.blobs === 0 && r.gone.err && r.gone.err.code === 'not-found', r);
  peek = await org.peek({ team: tid });
  ok('the server holds one finished file, named by its message, and no trace of the cancelled one', peek.files.length === 1 && peek.files[0].done === 1 && peek.files[0].n === 2 && !!peek.files[0].msg, peek.files);

  // --- photos made smaller, thumbnails within their share, a video's poster ---
  r = await a.page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d');
    for (let i = 0; i < 400; i++) { g.fillStyle = 'hsl(' + (i * 37) % 360 + ',70%,' + (30 + (i * 13) % 50) + '%)'; g.fillRect((i * 97) % 4000, (i * 53) % 3000, 400, 300); }
    const jpg = new Uint8Array(await (await new Promise(res => c.toBlob(res, 'image/jpeg', 0.95))).arrayBuffer());
    // the same picture with a block of the kind a camera adds (where it was taken), right after the start of the file
    const note = new TextEncoder().encode('Exif\0\0TEAM-SECRET-GPS 51.5074N 0.1278W'), seg = new Uint8Array(4 + note.length); seg[0] = 0xff; seg[1] = 0xe1; seg[2] = (note.length + 2) >> 8; seg[3] = (note.length + 2) & 255; seg.set(note, 4);
    const withGps = new Uint8Array(jpg.length + seg.length); withGps.set(jpg.subarray(0, 2)); withGps.set(seg, 2); withGps.set(jpg.subarray(2), 2 + seg.length);
    const file = new File([withGps], 'photo.jpg', { type: 'image/jpeg' }), has = async b => new TextDecoder('latin1').decode(await b.arrayBuffer()).includes('TEAM-SECRET-GPS');
    const small = await O.image.prepare(file), orig = await O.image.prepare(file, { original: true }), tight = await O.image.prepare(file, { budget: 3000 }), tiny = await O.image.prepare(file, { budget: 10 });
    const size = d => Math.floor((d.length - d.indexOf(',') - 1) * 3 / 4);
    const dims = async d => { const i = new Image(); i.src = d; await i.decode(); return [i.naturalWidth, i.naturalHeight]; };
    const not = await O.image.prepare(new File(['not a picture'], 'notes.txt', { type: 'text/plain' }));
    return { in: file.size, small: { type: small.blob.type, w: small.w, h: small.h, size: small.blob.size, gps: await has(small.blob), thumb: size(small.thumb), tdims: await dims(small.thumb), data: small.thumb.slice(0, 23) }, orig: { same: orig.blob === file, w: orig.w, h: orig.h, gps: await has(orig.blob), thumb: !!orig.thumb }, tight: size(tight.thumb), tiny: size(tiny.thumb), not: { same: not.blob.size === 13, thumb: not.thumb, w: not.w } };
  });
  ok('a photo is made smaller before it is sealed: 2,560 pixels on its long side, a JPEG, and where it was taken is not in it', r.small.type === 'image/jpeg' && r.small.w === 2560 && r.small.h === 1920 && r.small.size < r.in && r.small.gps === false, r.small);
  ok('…its thumbnail is a small JPEG as text, 320 pixels on the long side, within a message\'s 30,000 bytes', r.small.data === 'data:image/jpeg;base64,' && r.small.tdims.join() === '320,240' && r.small.thumb <= 30000 && r.small.thumb > 500, r.small);
  ok('…a thumbnail shrinks to the share it is given (ten photos in one message), and never under 2,000 bytes\' worth', r.tight <= 3000 && r.tiny <= 2000 && r.tiny > 200, [r.tight, r.tiny]);
  ok('Original sends the file as it is, position data and all, with a thumbnail made beside it; what is not a picture goes as it is with none', r.orig.same && r.orig.w === 4000 && r.orig.h === 3000 && r.orig.gps === true && r.orig.thumb && r.not.same && r.not.thumb === null && r.not.w === 0, [r.orig, r.not]);
  r = await a.page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let n = 0;
    const paint = setInterval(() => { g.fillStyle = 'hsl(' + (n++ * 40) % 360 + ',80%,50%)'; g.fillRect(0, 0, 320, 180); }, 40);
    let video = null;
    try { const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm' }), parts = []; rec.ondataavailable = e => parts.push(e.data); const done = new Promise(res => { rec.onstop = res; }); rec.start(); await new Promise(res => setTimeout(res, 1300)); rec.stop(); await done; video = new File(parts, 'clip.webm', { type: 'video/webm' }); } catch (e) { video = null; }
    clearInterval(paint);
    const p = video ? await O.image.poster(video) : 'no recorder', none = await O.image.poster(new File(['not a video'], 'x.mp4', { type: 'video/mp4' }));
    return { made: !!video, p: p && p.thumb ? { w: p.w, h: p.h, secs: p.secs, data: p.thumb.slice(0, 23), len: p.thumb.length } : p, none };
  });
  ok('a video gets a poster frame where the browser can make one (its size, its length, a thumbnail), and null where it cannot', r.none === null && (!r.made || (r.p && r.p.w === 320 && r.p.h === 180 && r.p.data === 'data:image/jpeg;base64,' && r.p.len < 41000)), r);
  for (const d of [a, b]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  return { a, b, tid };
}

/* ============================== d: the outbox, the gate, the lock, leaving and being removed ============================== */
async function outboxGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser, { pin: true }), c = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.d@example.com');
  for (const d of [a, b, c]) await d.page.evaluate(recTools);
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, updatedAt: Date.now() }); db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', date: O.today(2), status: 'Confirmed', crew: [], gear: ['g1'], kits: [], updatedAt: Date.now() }); }); await O.settle(); });
  const jb = await joinTeam(org, a, b, 'bea.d@example.com', ['bookings', 'gear']), jc = await joinTeam(org, a, c, 'cam.d@example.com', ['bookings', 'gear']);
  for (const d of [a, b, c]) await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket' && O.team.db.gear.length === 1));

  // --- a device with a PIN: the team's cache is under the lock's key, and at the lock everything stops ---
  let r = await b.page.evaluate(async () => { const disk = (await O.disk()).idb['logi-team']; return { standin: disk.meta.some(x => x[0] === '"standin"'), sealed: Object.values(disk).flat().every(x => x[2] === 'sealed'), live: O.live.state() }; });
  ok('on a device with a PIN the team\'s cache is sealed under the lock\'s key: no stand-in key is kept', r.standin === false && r.sealed && r.live === 'socket', r);
  let n0 = b.requests.length;
  await b.page.evaluate(() => { O.heard.lock = []; O.lock.onLock(on => O.heard.lock.push(on)); O.lock.lockNow(); });
  await b.page.waitForSelector('.lock');
  await a.page.evaluate(async () => { O.set('gear', 'g1', { name: 'TEAM-SECRET camera, renamed while bea was locked' }); await O.settle(); });
  await sleep(1200);
  r = await b.page.evaluate(() => ({ live: O.live.state(), locked: O.team._.locked, name: O.get('gear', 'g1').name, heard: O.heard.lock.join() }));
  const quiet = b.requests.slice(n0);
  ok('at the lock the socket closes and nothing is pulled or sent: a change made elsewhere is not fetched while Vdex is locked', r.live === 'off' && r.locked === true && r.name === 'TEAM-SECRET camera' && r.heard === 'true' && quiet.length === 0, [r, quiet]);
  await b.page.keyboard.type(PIN); await b.page.waitForFunction(() => !document.querySelector('.lock'));
  r = await b.page.evaluate(async () => { const got = await O.wait(() => O.get('gear', 'g1').name === 'TEAM-SECRET camera, renamed while bea was locked', 8000), up = await O.wait(() => O.live.state() === 'socket', 8000); return { got, up }; });
  ok('at the unlock it carries on by itself: the socket is back and the change is there', r.got === true && r.up === true, r);
  await b.page.evaluate(async p => { await O.lock.setPin(p); }, '975310');
  await b.page.close(); await openPage(b, { locked: true });
  await b.page.keyboard.type('975310'); await b.page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await b.page.waitForFunction(() => !document.querySelector('.lock'));
  await b.page.evaluate(recTools);
  r = await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); return { name: O.team.name, gear: O.team.db.gear.length }; });
  ok('the cache survives a change of PIN: after a restart and the new PIN the team opens from it', r.name === 'TEAM-SECRET films' && r.gear === 1, r);
  await b.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));

  // --- read-only: no failure of an item; the team's gate closes and what was queued waits ---
  await org.hooks({ mayWrite: 'read-only' });
  r = await b.page.evaluate(async () => {
    const t = O.team, first = O.set('gear', 'g1', { notes: 'TEAM-SECRET written as the team turned read-only' });
    await O.wait(() => t._.closed === 'read-only', 8000);
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const second = O.store.update(db => { db.gear[0].notes = 'never written'; }), words = document.body.textContent.includes('TEAM-SECRET films is read-only: its subscription has ended. Ask your admin.');
    const quietly = O.store.canChangeQuietly();
    return { first, second, words, quietly, shown: O.get('gear', 'g1').notes, pending: t.pending().n, notSaved: t.notSaved().length, can: O.store.can('edit'), allows: t.allows('export'), cloud: t.allows('cloud'), gate: t.gate({ quiet: true }) };
  });
  ok('a push answered read-only is no refusal of the edit: it stays queued, and nothing goes to Not saved', r.first === true && r.pending === 1 && r.notSaved === 0 && r.shown === 'TEAM-SECRET written as the team turned read-only', r);
  ok('…the team\'s gate is closed: the next update() is refused with the team\'s own sentence, and the store answers read-only for the team', r.second === false && r.words && r.quietly === false && r.can === false && r.gate === false && /read-only/.test(r.allows), r);
  ok('…cloud storage and backups are always refused in a team, with words of their own', /team’s server/.test(r.cloud) && /Download everything/.test(r.cloud), r.cloud);
  await org.hooks({ mayWrite: 'read-only', state: 'readonly' });
  r = await b.page.evaluate(async () => { await O.pullNow(); const t = O.team; return { state: t.billing.state, gate: t.gate({ quiet: true }), ev: O.heard.ev.filter(e => e[0] === 'billing').length }; });
  ok('the billing state the server gives travels with every pull, and is told (billing)', r.state === 'readonly' && r.gate === false && r.ev >= 1, r);
  await org.hooks({ reset: true });
  r = await b.page.evaluate(async () => { await O.pullNow(); const left = await O.settle(O.team, 8000); return { left, state: O.team.billing.state, gate: O.team.gate({ quiet: true }), again: O.set('gear', 'g1', { notes: 'TEAM-SECRET written once it could be again' }) }; });
  await even(a, b);
  const seen = await a.page.evaluate(() => O.get('gear', 'g1').notes);
  ok('paid again, the gate opens, what waited is sent, and editing works', r.left === 0 && r.state === 'trial' && r.gate === true && r.again === true && seen === 'TEAM-SECRET written once it could be again', [r, seen]);

  // --- removed by the admin: believed from the log, said, and the copy stays until the person's own tap ---
  await c.page.evaluate(() => { O.outbox.pause(); O.set('bookings', 'b1', { notes: 'TEAM-SECRET typed just before being removed' }); });
  await a.page.evaluate(async mid => { await O.team.admin.remove(mid); await O.settle(); }, jc.mid);
  r = await c.page.evaluate(async () => {
    O.outbox.resume();
    await O.wait(() => O.heard.ev.some(e => e[0] === 'gone'), 10000);
    await new Promise(res => setTimeout(res, 400));
    const t = O.team, gone = O.heard.ev.filter(e => e[0] === 'gone').map(e => e[1].why);
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const upd = O.store.update(db => { db.gear[0].name = 'no'; });
    return { gone, alert: O.heard.ev.filter(e => e[0] === 'alert').length, live: O.live.state(), upd, words: document.body.textContent.includes('You are no longer in TEAM-SECRET films.'), there: await O.idb.exists(), space: !!localStorage.getItem('logi-space'), gear: t.db.gear.length, booking: (O.get('bookings', 'b1') || {}).notes, waiting: O.outbox.list(t).map(i => i.rid + '|' + /typed just before/.test(i.text)), role: t.me.role, head: t.head().n, member: t.state.members[t.me.mid].state };
  });
  ok('a removed device learns it from the log (the entries the refusal carries, verified): it says so once, and it is no history alert', r.gone.join() === 'removed' && r.alert === 0 && r.member === 'gone' && r.role === null, r);
  ok('…it stops syncing, and its gate refuses with words of its own', r.live === 'off' && r.upd === false && r.words, r);
  ok('…the team\'s copy stays on the device as it was, and what was still waiting to be sent is listed with its text, to be copied', r.there === true && r.space === true && r.gear === 1 && r.booking === 'TEAM-SECRET typed just before being removed' && r.waiting.join() === 'booking:b1|true', r);
  n0 = c.requests.length;
  await c.page.close(); await openPage(c); await c.page.evaluate(recTools);
  r = await c.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await new Promise(res => setTimeout(res, 800)); const t = O.team; return { gone: t._.gone, gear: t.db.gear.length, bookings: t.db.bookings.length, name: t.name, can: O.store.can('gear'), live: O.live.state(), waiting: O.outbox.list(t).length }; });
  ok('after a restart it is still there to be read, still says removed, and asks the server nothing', r.gone === 'removed' && r.gear === 1 && r.bookings === 1 && r.name === 'TEAM-SECRET films' && r.can === true && r.live === 'off' && r.waiting === 1 && c.requests.slice(n0).length === 0, [r, c.requests.slice(n0)]);
  r = await c.page.evaluate(async () => { const mine = localStorage.getItem('logi-db-v1'); await O.space.remove(); return { there: await O.idb.exists(), space: localStorage.getItem('logi-space'), cur: O.space.current(), mine: localStorage.getItem('logi-db-v1') === mine, again: await O.space.resume() }; });
  ok('Remove from this device deletes the copy on the person\'s tap, and touches nothing of their own Vdex', r.there === false && r.space === null && r.cur === null && r.mine === true && r.again === null, r);
  r = await a.page.evaluate(async () => { await O.pullNow(); await O.settle(); await O.wait(() => !O.team.state.scopes.bookings.due && !O.team.state.scopes.gear.due && !O.team.state.scopes.team.due, 8000); const s = O.team.state.scopes; return { e: [s.team.e, s.bookings.e, s.gear.e, s.crew.e], due: [s.team.due, s.bookings.due, s.gear.due], members: O.team.members().map(m => m.email).join() }; });
  ok('the keys of every page the removed member held are changed by the next device that holds them, before it writes there', r.e.join() === '2,2,2,1' && r.due.every(d => d === false) && r.members === 'ada.d@example.com,bea.d@example.com', r);
  await a.page.evaluate(async () => { O.set('gear', 'g1', { name: 'TEAM-SECRET camera, after the keys changed' }); await O.settle(); });
  r = await b.page.evaluate(async () => { const got = await O.wait(async () => { await O.pullNow(); return O.get('gear', 'g1').name === 'TEAM-SECRET camera, after the keys changed'; }, 10000); return { got, keys: Object.keys(O.team._.ring.gear.keys).join() }; });
  ok('…and the members who stay get the new keys and read on', r.got === true && r.keys === '1,2', r);

  // --- leaving: held when offline, then sent; the copy goes once the server has taken it ---
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); O.h = O.space.leave(); O.h.done.then(() => { O.heard.left = true; }, e => { O.heard.left = O.err(e); }); await new Promise(res => setTimeout(res, 500)); return { left: O.heard.left || null, names: await O.api.held.names(), there: await O.idb.exists(), cur: !!O.space.current() }; });
  ok('Leave team offline is held: nothing is deleted until the server has taken it', r.left === null && r.names.join() === 'leave' && r.there === true && r.cur === true, r);
  await b.ctx.unroute(ORGP);
  r = await b.page.evaluate(async () => { const mine = localStorage.getItem('logi-db-v1'); window.dispatchEvent(new Event('online')); await O.wait(() => O.heard.left, 10000); return { left: O.heard.left, there: await O.idb.exists(), space: localStorage.getItem('logi-space'), tab: localStorage.getItem('logi-team-tab'), mark: await caches.has('logi-org'), cur: O.space.current(), shown: O.store.spaceShown(), mine: localStorage.getItem('logi-db-v1') === mine }; });
  ok('back online the leave goes through, and then logi-team, logi-space and the offline mark are gone and nothing else is touched', r.left === true && r.there === false && r.space === null && r.mark === false && r.cur === null && r.shown === null && r.mine === true, r);
  r = await a.page.evaluate(async mid => { await O.wait(async () => { await O.pullNow(); return O.team.state.members[mid].state === 'gone'; }, 8000); return O.team.members().length; }, jb.mid);
  ok('…and the team\'s log shows the member gone', r === 1, r);
  for (const d of [a, b, c]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  for (const d of [a, b, c]) await d.ctx.close();
}

/* ============================== e: the socket, and the polling that stands in for it ============================== */
// The waits of the live connection, a hundred times shorter on the page under test: a poll every 0.6 s for every 60 s
// (0.15 s while a chat is on screen, 3 s while hidden), a socket tried again after 6 s for the 10 minutes after three
// failures. Nothing else is changed: the first retries (1 s, 2 s, 4 s) and every request run at their own pace.
const fastTimers = () => { const set = window.setTimeout, quick = new Set([60000, 15000, 300000, 600000]); window.setTimeout = (fn, ms, ...rest) => set(fn, quick.has(ms) ? ms / 100 : ms, ...rest); };
const hide = (page, hidden) => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
async function liveGroup(browser, org) {
  // every socket of device a goes through here, so it can be dropped, refused, or sent a frame the server never sent
  const socks = []; let refuse = false;
  const a = await newDevice(browser, { init: fastTimers, setup: ctx => ctx.routeWebSocket(/\/org\/t\/.*\/live/, ws => { const at = Date.now(); if (refuse) { socks.push({ at, refused: true }); ws.close({ code: 1011, reason: 'refused' }); return; } const server = ws.connectToServer(); const s = { at, ws, server, url: ws.url() }; socks.push(s); }) }), b = await newDevice(browser, { init: fastTimers, ws: false });
  const times = (d, re, from = 0) => d.log.filter(q => q.at >= from && re.test(q.what)).map(q => q.at);
  for (const d of [a, b]) { d.log = []; d.ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org')) d.log.push({ at: Date.now(), what: q.method() + ' ' + u.pathname }); }); }
  const { tid } = await startTeam(org, a, 'ada.e@example.com');
  for (const d of [a, b]) { await d.page.evaluate(recTools); await d.page.evaluate(chatTools); }
  await a.page.evaluate(async () => { O.space.show(true); O.store.upsert('gear', { id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1 }); await O.settle(); O.heard.live = []; O.live.on('state', s => O.heard.live.push(s)); });
  await joinTeam(org, a, b, 'bea.e@example.com', ['gear']);

  // --- the socket: a ticket of its own for each, counted as up only from hello ---
  let r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() === 'socket'); return O.live.state(); });
  const tickets = () => times(a, /live-ticket$/).length, opened = () => socks.filter(s => !s.refused).length;
  ok('the socket opens with a ticket asked for just before it (one ticket a socket), carried in its address', r === 'socket' && opened() === 1 && tickets() === 1 && /\/live\?k=[A-Za-z0-9_.-]{20,}/.test(socks[0].url), [r, opened(), tickets()]);
  let pollsBefore = times(a, /\/sync$/).length; await sleep(1500);
  ok('while a greeted socket is up nothing polls', times(a, /\/sync$/).length === pollsBefore, times(a, /\/sync$/).length - pollsBefore);
  // a frame the server never sent: "you are removed", "the team has ended". The device pulls and believes its log.
  let syncs = times(a, /\/sync$/).length;
  socks[0].ws.send(JSON.stringify({ t: 'bye', code: 'removed' }));
  r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() !== 'socket', 3000); await new Promise(res => setTimeout(res, 600)); const t = O.team; return { gone: t._.gone, ev: O.heard.ev.filter(e => e[0] === 'gone' || e[0] === 'alert').length, gear: t.db.gear.length, there: await O.idb.exists(), member: !!t.me.role, upd: O.set('gear', 'g1', { notes: 'still mine to edit' }) }; });
  ok('a bye frame that says removed makes the device pull, and no more: its own verified log says it is in the team, so it stays in', r.gone === '' && r.ev === 0 && r.gear === 1 && r.there && r.member && r.upd === true && times(a, /\/sync$/).length > syncs, r);
  r = await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket', 6000));
  ok('…and the socket comes back by itself', r === true && opened() === 2 && tickets() === 2, [r, opened(), tickets()]);
  socks[socks.length - 1].ws.send(JSON.stringify({ t: 'bye', code: 'ended' })); socks[socks.length - 1].ws.send('not a frame at all'); socks[socks.length - 1].ws.send(JSON.stringify({ t: 'msg', room: 'g', seq: 1, id: 'AAAAAAAAAAAAAAAAAAAAAA', ver: 1, mid: 'm_AAAAAAAAAAAAAAAA', e: 1, f: 0, at: 1, ct: 'AAAA' }));
  r = await a.page.evaluate(async () => { await new Promise(res => setTimeout(res, 800)); const t = O.team; return { gone: t._.gone, ev: O.heard.ev.filter(e => e[0] === 'gone' || e[0] === 'alert').length, room: (await O.room('g')).length, there: await O.idb.exists() }; });
  ok('the same for a frame that says the team has ended, and a forged message frame is refused: nothing is believed, shown or deleted', r.gone === '' && r.ev === 0 && r.room === 0 && r.there, r);
  await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket', 6000));

  // --- a dropped socket: polling at once, and the socket back by itself with a growing wait ---
  refuse = true; let t0 = Date.now(), n0 = socks.length, k0 = tickets();
  socks.filter(s => !s.refused).pop().ws.close({ code: 1006, reason: 'dropped' });
  r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() === 'poll', 3000); return O.live.state(); });
  ok('when the socket drops the device says so (poll) and polls at once', r === 'poll', r);
  await sleep(9500);
  let tries = socks.slice(n0).map(s => s.at - t0), polls = times(a, /\/sync$/, t0).map(x => x - t0);
  ok('the socket is tried again by itself after about 1 s, 2 s and 4 s (each with a fresh ticket)', tries.length === 3 && tries[0] > 600 && tries[0] < 1700 && tries[1] - tries[0] > 1300 && tries[1] - tries[0] < 2900 && tries[2] - tries[1] > 2700 && tries[2] - tries[1] < 5500 && tickets() - k0 === 3, [tries, tickets() - k0]);
  const gaps = polls.slice(1).map((x, i) => x - polls[i]);
  ok('…and all the while it polls at its own pace (every 60 s; here 0.6 s): a reconnect that fails never puts the poll off', polls.length >= 10 && Math.max(...gaps) < 1500, [polls.length, gaps]);
  // three failures in a row: the socket only every 10 minutes (here 6 s), polling carries on
  await sleep(5500);
  tries = socks.slice(n0).map(s => s.at - t0);
  ok('after three failures in a row the socket is tried only every 10 minutes (here: one more try, 6 s after the third)', tries.length === 4 && tries[3] - tries[2] > 5000 && tries[3] - tries[2] < 8000, tries);
  refuse = false; n0 = socks.length;
  r = await a.page.evaluate(async () => { const up = await O.wait(() => O.live.state() === 'socket', 9000); return { up, heard: O.heard.live.join() }; });
  pollsBefore = times(a, /\/sync$/).length; await sleep(1500);
  ok('once the server takes the socket again it is up, said so, and the polling stops', r.up === true && /poll,socket$/.test(r.heard) && times(a, /\/sync$/).length - pollsBefore <= 1, [r, times(a, /\/sync$/).length - pollsBefore]);

  // --- replaced: the same device's newer socket took over; this one stops and is not opened again by itself ---
  const k = await a.page.evaluate(async () => (await O.team._.req('ticket')).k);
  n0 = socks.length; t0 = Date.now();
  const other = org.socket(tid, k, { ip: a.ip }); await other.opened; await other.wait('hello');
  r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() === 'poll', 3000); await new Promise(res => setTimeout(res, 2500)); return O.live.state(); });
  ok('a socket that is replaced stops and is not opened again by itself; the device polls', r === 'poll' && socks.length === n0 && times(a, /\/sync$/, t0).length >= 3, [r, socks.length - n0]);
  other.close();
  await hide(a.page, true); await hide(a.page, false);
  r = await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket', 8000));
  ok('…until Vdex comes to the front again', r === true, r);

  // --- WebSockets blocked: the fallback really polls, with no chat open ---
  r = await b.page.evaluate(async () => { await O.wait(() => O.team.db.gear.length === 1); await new Promise(res => setTimeout(res, 300)); return { live: O.live.state(), gear: O.team.db.gear.length }; });
  ok('where WebSockets are blocked the device is polling from the moment the team opens', r.live === 'poll' && r.gear === 1, r);
  t0 = Date.now();
  await a.page.evaluate(async () => { O.set('gear', 'g1', { name: 'TEAM-SECRET camera, seen by a poll' }); await O.say('g', 'TEAM-SECRET heard by a poll'); });
  r = await b.page.evaluate(async () => { const got = await O.wait(() => O.get('gear', 'g1').name === 'TEAM-SECRET camera, seen by a poll', 5000), un = await O.wait(() => O.unread('g').n === 1, 5000); return { got, un, ev: O.lastUnread('g'), room: (await O.room('g')).map(m => m.text).join() }; });
  ok('a record changed on another device arrives by the poll (within one interval)', r.got === true && Date.now() - t0 < 6000, [r, Date.now() - t0]);
  ok('…and so does a message, with no chat open: it is fetched, opened and counted unread (SEC-06)', r.un === true && r.ev && r.ev.n === 1 && r.room === 'TEAM-SECRET heard by a poll', r);
  t0 = Date.now(); await sleep(4000);
  polls = times(b, /\/sync$/, t0); const blockedTries = times(b, /live-ticket$/, t0).length;
  ok('it polls every 60 s (here 0.6 s) whatever the socket does', polls.length >= 4 && polls.length <= 9, polls.length);
  await b.page.evaluate(() => O.live.watch('g')); t0 = Date.now(); await sleep(2000);
  const fast = times(b, /\/sync$/, t0).length;
  await b.page.evaluate(() => O.live.watch(null)); t0 = Date.now(); await sleep(2000);
  const slow = times(b, /\/sync$/, t0).length;
  ok('while a chat is on screen it polls every 15 s instead (here 0.15 s), and goes back when the chat is left', fast >= 6 && slow <= 5 && fast > slow + 2, [fast, slow]);
  await hide(b.page, true); await sleep(700); t0 = Date.now(); await sleep(2400);
  const hiddenPolls = times(b, /\/sync$/, t0).length;
  t0 = Date.now(); await hide(b.page, false); await sleep(500);
  const front = times(b, /\/sync$/, t0).length;
  ok('a hidden page polls less (every 5 minutes; here 3 s), and pulls at once when Vdex comes to the front', hiddenPolls <= 1 && front >= 1, [hiddenPolls, front]);
  ok('a blocked socket is not hammered: after three failures it is tried only every 10 minutes', blockedTries <= 1, blockedTries);
  for (const d of [a, b]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR|WebSocket/.test(e)).length === 0, d.errors);
  await a.ctx.close(); await b.ctx.close();
}

/* ============================== h: two tabs of one browser ============================== */
async function tabsGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.h@example.com');
  for (const d of [a, b]) await d.page.evaluate(recTools);
  await a.page.evaluate(async () => { O.space.show(true); O.store.upsert('gear', { id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1 }); await O.settle(); });
  await joinTeam(org, a, b, 'bea.h@example.com', ['gear']);
  const one = a.page, two = await a.ctx.newPage(); two.on('dialog', x => x.accept());
  const errors2 = []; two.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors2.push(m.text()); }); two.on('pageerror', e => errors2.push('pageerror: ' + e.message));
  await two.goto(URL0); await two.waitForSelector('#rolodex .drum-btn'); await two.evaluate(tools); await two.evaluate(recTools);
  await one.evaluate(() => O.wait(() => O.live.state() === 'socket'));
  const before = a.requests.length;
  let r = await two.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await new Promise(res => setTimeout(res, 500)); const t = O.team; return { leader: t._.leader, live: O.live.state(), gear: t.db.gear.map(g => g.name).join(), name: t.name, shown: O.store.spaceShown() === t.id }; });
  const during = a.requests.slice(before);
  ok('a second tab opens the same team from the cache and follows: it holds no socket and asks the server nothing', r.leader === false && r.live === 'off' && r.gear === 'TEAM-SECRET camera' && r.name === 'TEAM-SECRET films' && r.shown && during.length === 0, [r, during]);
  r = await one.evaluate(() => ({ leader: O.team._.leader, live: O.live.state() }));
  ok('the first tab leads: it holds the socket', r.leader === true && r.live === 'socket', r);
  // an edit in the follower is sent by the leader, and shows in both
  r = await two.evaluate(async () => { O.store.upsert('gear', { id: 'g2', name: 'TEAM-SECRET lens from tab two', category: 'Lens', qty: 1 }); const now = O.team.pending().n; const left = await O.settle(O.team, 10000); return { now, left, ver: ([...O.team._.rows.values()].find(x => x.rid === 'gear:g2') || {}).ver }; });
  ok('an edit made in the following tab waits there, is sent by the leading tab, and is then confirmed in both', r.now === 1 && r.left === 0 && r.ver === 1, r);
  r = await one.evaluate(async () => { await O.wait(() => O.team.db.gear.length === 2); return { gear: O.team.db.gear.map(g => g.id).sort().join(), pending: O.team.pending().n }; });
  ok('…and the leading tab shows it too', r.gear === 'g1,g2' && r.pending === 0, r);
  r = await b.page.evaluate(async () => { await O.wait(() => O.team.db.gear.length === 2); O.set('gear', 'g1', { name: 'TEAM-SECRET camera, renamed elsewhere' }); await O.settle(); return O.team.db.gear.length; });
  r = await two.evaluate(async () => { const got = await O.wait(() => (O.get('gear', 'g1') || {}).name === 'TEAM-SECRET camera, renamed elsewhere', 8000); return { got, ev: O.heard.ev.filter(e => e[0] === 'change').length }; });
  ok('what the leader takes in from another device reaches the following tab, which reads the cache again', r.got === true && r.ev >= 1, r);
  // what needs the server's answer in a follower is done by the leader
  r = await two.evaluate(async () => { const n = await O.team.numbers.next('quote'), n2 = await O.team.numbers.next('quote'); await O.team.admin.rename('TEAM-SECRET films, renamed in tab two'); await O.settle(); const bad = await O.try(() => O.team.numbers.set('quote', 0)); return { n, n2, bad }; });
  const reqs2 = a.requests.filter(q => /\/number/.test(q)).length;
  ok('a number asked for in the following tab is taken by the leading tab (one request each), and a refusal comes back as the server\'s own', r.n === 1 && r.n2 === 2 && reqs2 === 3 && r.bad.err && r.bad.err.name === 'ApiError' && r.bad.err.code === 'bad-request', [r, reqs2]);
  r = await b.page.evaluate(() => O.wait(() => O.team.name === 'TEAM-SECRET films, renamed in tab two', 8000));
  ok('…and a change of the team\'s name made there reaches another device', r === true);
  // the leader's tab closes: the follower takes over, socket and outbox
  await two.evaluate(() => { O.store.upsert('gear', { id: 'g3', name: 'TEAM-SECRET light, written as the leader closed', category: 'Lighting', qty: 1 }); });
  await one.close();
  r = await two.evaluate(async () => { const led = await O.wait(() => O.team._.leader === true && O.live.state() === 'socket', 10000); const left = await O.settle(O.team, 10000); return { led, left, live: O.live.state() }; });
  ok('when the leading tab closes the other takes over: it leads, opens the socket, and sends what waited', r.led === true && r.left === 0 && r.live === 'socket', r);
  r = await b.page.evaluate(() => O.wait(() => O.team.db.gear.some(g => g.id === 'g3'), 8000));
  ok('…nothing typed in either tab was lost: the other device has it', r === true);
  // leaving in one tab: every tab lets go at once
  const three = await a.ctx.newPage(); await three.goto(URL0); await three.waitForSelector('#rolodex .drum-btn'); await three.evaluate(tools);
  await three.evaluate(async () => { O.team = await O.space.resume(); O.listen(); O.heard.gone = []; O.team.on('gone', g => O.heard.gone.push(g.why)); });
  r = await two.evaluate(async () => { await O.space.remove(); return { cur: O.space.current(), there: await O.idb.exists(), space: localStorage.getItem('logi-space'), shown: O.store.spaceShown(), mark: await caches.has('logi-org') }; });
  ok('Remove from this device deletes this device\'s copy: the cache, logi-space, the offline mark; the store shows the person\'s own', r.cur === null && r.there === false && r.space === null && r.shown === null && r.mark === false, r);
  r = await three.evaluate(async () => { await O.wait(() => O.heard.gone.length > 0, 5000); return { gone: O.heard.gone, cur: O.space.current(), shown: O.store.spaceShown(), tried: await O.try(() => O.team._.db.get('meta', 'head')) }; });
  ok('…and the other tab lets go of the team at once and writes nothing more', r.gone.join() === 'left' && r.cur === null && r.shown === null && r.tried.err && r.tried.err.code === 'gone', r);
  ok('no script error in the second tab', errors2.length === 0, errors2);
  await b.ctx.close(); await a.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
  try {
    if (want('a')) await cacheGroup(browser, org);
    if (want('b')) { const b = await oneGroup(browser, org); await b.d.ctx.close(); }
    if (want('c')) { const c = await manyGroup(browser, org); await c.a.ctx.close(); await c.b.ctx.close(); await c.c.ctx.close(); }
    if (want('d')) await outboxGroup(browser, org);
    if (want('e')) await liveGroup(browser, org);
    if (want('h')) await tabsGroup(browser, org);
    if (want('f')) { const f = await chatGroup(browser, org); await f.a.ctx.close(); await f.b.ctx.close(); }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
