// Vdex for Organisations, the device's data (docs/organisations-design.md §5 to §9, §11.3, §20.2, §22.2: track D2).
// Real devices (browser contexts, each with its own IndexedDB and its own internet address) in one team, against the
// real organisation Worker in workerd (tests/org-harness.cjs). The screens are not built yet (track U1 builds the
// shell), so each case drives the modules from the page with import(), and store.showSpace() is the stand-in shell.
// What must hold: two devices never lose an edit; nothing of a team is ever written in plain; a device deletes its
// copy only on the person's tap; a hostile server is caught or refused; the polling fallback works with WebSockets
// blocked. Every record of the test team carries the word TEAM-SECRET, so a leak shows wherever it lands.
// ORG133S=<letters> runs some groups only (a: the cache and the request helper, b: one device, c: two and three
// devices, d: the outbox, the gate and the lock, e: the socket and polling, f: chat and files, g: a hostile server,
// h: two tabs, i: ways in and the recovery key, j: what a member's device cannot do to the others, k: a room's cache
// and a page nothing verifies, and a new key that nobody was given, l: an archived booking's room, refused messages on
// top of a room, and messages under a key that has not come yet).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
// A failing check prints what it was given; what came back from the page can hold a cycle (a member points to its
// team), which is shown as [cycle] rather than crashing the spec.
const show = v => { const seen = new WeakSet(); return JSON.stringify(v, (k, x) => { if (x && typeof x === 'object') { if (seen.has(x)) return '[cycle]'; seen.add(x); } return x; }); };
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : show(extra)) : ''));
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
  // After a busy session: is anything of the team on this device in plain? Looks for the test's marker, and for the real
  // secrets as this device holds them in memory: the token, the address, the device's two private numbers, every scope
  // key and blind key (as text and as raw bytes), every member's name and address, the team's name.
  O.leaks = async (extra = []) => {
    const t = O.team, x = t._, disk = await O.disk(), all = JSON.stringify(disk) + '\n' + JSON.stringify(Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)]))) + '\n' + location.href;
    const dev = await x.db.get('meta', 'device'), sess = await x.db.get('meta', 'session'), raw = k => JSON.stringify(new TextDecoder('latin1').decode(k)).slice(1, -1);
    const keys = Object.values(x.ring).flatMap(r => [r.blind, ...Object.values(r.keys)]);
    const secrets = [sess && sess.token, sess && sess.email, dev.jwk.sign.d, dev.jwk.dh.d, ...keys.map(k => O.keys.b64u.enc(k)), ...keys.map(raw), ...t.members().flatMap(m => [m.name, m.email]), t.name, ...extra].filter(v => typeof v === 'string' && v.length > 3);
    const team = disk.idb['logi-team'] || {};
    return { found: secrets.filter(v => all.includes(v)).length, looked: secrets.length, marker: /TEAM-SECRET/.test(all), plain: Object.entries(team).flatMap(([st, rows]) => rows.filter(r => r[2] !== 'sealed' && !(st === 'meta' && r[0] === '"standin"')).map(r => st + ' ' + r[0])), stores: Object.fromEntries(Object.entries(team).map(([st, rows]) => [st, rows.length])), local: Object.keys(disk.local).filter(k => /team|org|space/i.test(k)).sort().join() };
  };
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
  const d = { ctx, ip, errors: [], requests: [], said: [], elsewhere: [], heads: 0 };
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org')) { d.requests.push(q.method() + ' ' + u.pathname + u.search); if (u.origin !== new URL(URL0).origin) d.elsewhere.push(q.url()); if (q.headers()['x-org-head'] !== undefined) d.heads++; } });
  await openPage(d);
  if (pin) await d.page.evaluate(async p => { await O.lock.setPin(p); }, PIN);
  return d;
}
// locked: the device has a PIN, so the page starts behind the lock screen (the modules can be imported there all the same).
const unlock = async page => { await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await page.waitForFunction(() => !document.querySelector('.lock')); };
async function openPage(d, { locked = false } = {}) {
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); d.said.push(t); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) d.errors.push(t); });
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
    const before = await O.disk(), st = await O.api.status({ fresh: true }), s = await O.api.session(), names = await O.api.held.names(), there = await O.idb.exists(), team = await O.space.resume(), pend = [await O.space.start.pending(), await O.space.join.pending()];
    const tried = await O.try(() => O.api.request('me'));
    const after = await O.disk();
    const mods = Object.fromEntries(await Promise.all(['api', 'idb', 'space', 'sync', 'outbox', 'live', 'files', 'image'].map(async m => [m, Object.keys(await import('./js/org/' + m + '.js')).sort().join()])));
    return { st, s, names, there, tried, team, pend, mods, same: JSON.stringify(before) === JSON.stringify(after), dbs: Object.keys(after.idb) };
  });
  ok('each module exports exactly what the design names for it (§25.7 to §25.13), and its error class', r.mods.api === 'ApiError,followDays,held,on,online,renewWindow,request,session,sessionEnd,signIn,signOut,signedOutWhy,status,stopped' /* (followDays, renewWindow, sessionEnd, signedOutWhy, stopped: the team's session length, and a stopped access, B6) */ && r.mods.idb === 'CacheError,destroy,exists,open' && r.mods.space === 'current,join,leave,recover,remove,resume,show,start' && r.mods.sync === 'assemble,exportPages,pull,room' && r.mods.outbox === 'discard,drain,list,log,message,pause,read,record,resume,retry' && r.mods.live === 'close,connect,mark,on,state,watch' && r.mods.files === 'cancel,download,pending,resume,stream,upload' && r.mods.image === 'poster,prepare', r.mods);
  ok('with organisations off the status answer is { mode: "off" } and nothing else', JSON.stringify(r.st) === '{"mode":"off"}', r.st);
  ok('…asking for the session, the held requests and whether a cache exists makes no database and writes nothing', r.s === null && r.names.length === 0 && r.there === false && r.team === null && r.pend[0] === false && r.pend[1] === null && r.same && !r.dbs.includes('logi-team'), r);
  ok('…and the one request that was made went to the page\'s own origin (every address is relative: the desktop app\'s local server passes them on)', d.requests.length === 1 && d.requests[0] === 'GET /org/status' && d.elsewhere.length === 0, [d.requests, d.elsewhere]);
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
  ok('session() gives exactly { token, exp, ah, mid, tid, aat, days }, and a signed-in route answers', r.keys === 'aat,ah,days,exp,mid,tid,token' /* (aat, days: the last real sign-in and the team's session length, B6 A3) */ && r.me.ah === r.s.ah && r.me.trial === 'free', r);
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
  const noRenew = route => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorised"}' });
  const isRenew = u => u.pathname === '/org/auth/refresh';
  await d.ctx.route(isRenew, noRenew);
  await d.page.evaluate(async () => { const db = await O.idb.open(), s = await db.get('meta', 'session'); await db.put('meta', 'session', { ...s, exp: Date.now() + 3 * 86400e3 }); });
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { O.heard.out = 0; O.api.on('signed-out', () => O.heard.out++); const me = await O.try(() => O.api.request('me')); return { me, s: !!(await O.api.session()), out: O.heard.out }; });
  await d.ctx.unroute(isRenew, noRenew);
  ok('a renewal the server refuses (another tab renewed a moment ago) does not sign the device out: the token in hand is still good, and is used', r.me.ok && !!r.me.ok.ah && r.s === true && r.out === 0, r);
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
// Starts a team on a device: sign-in, the draft, the recovery key typed back, the start sent. Each starts on a free
// trial, as a team of its own company would: the addresses here share one trial name (@example.com), so the trial
// that name has had is let go first, as the owner's `allow-start` does (a team with none would start read-only).
async function startTeam(org, d, email, name = 'TEAM-SECRET films') {
  await org.trialClear(email);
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
    const pend3 = await O.space.start.pending(), disk3 = JSON.stringify(await O.disk()), kept = JSON.stringify(await (await O.idb.open()).get('meta', 'draft'));
    O.secret = secret;
    return { first, pend0, pend1, pend2, pend3, bad, junk, good, keptSecret: kept.includes(secret) || kept.includes(secret.replace(/ /g, '')) || /"secret"/.test(kept), keptName: /TEAM-SECRET films/.test(kept), shape: /^([0-9A-Z]{4} ){7}[0-9A-Z]{4}$/.test(secret), requests: null, leak1: disk1.includes(secret) || /TEAM-SECRET/.test(disk1), leak3: disk3.includes(secret) || disk3.includes(secret.replace(/ /g, '')) || /TEAM-SECRET/.test(disk3), space: localStorage.getItem('logi-space') };
  });
  ok('before a team: resume() answers null, and nothing is pending', r.first === null && r.pend0 === false, r);
  ok('start.draft() makes the recovery key (8 groups of 4) and keeps nothing: no draft in the cache, nothing sent', r.shape && r.pend1 === false && !r.leak1 && !d.requests.some(q => q.includes('/org/teams')), [r, d.requests]);
  ok('start.confirm() with a wrong group says which one (5), and with something else the first; still nothing is kept', r.bad.ok === false && r.bad.group === 5 && r.junk.ok === false && r.junk.group === 1 && r.pend2 === false, r);
  ok('…and typed back in any case and spacing, with o for 0, it is taken: the start is sealed into the cache, without the recovery key', r.good.ok === true && r.pend3 === true && !r.leak3 && r.space === null && r.keptSecret === false && r.keptName === true, r);
  // a reload before the send: the draft is still there, and is sent; the same start twice is one team.
  // (The app's own start carries a sealed start on by itself, js/org/first-use.js carryOn(), and may get there before
  // this spec has looked: the start's request is held at the server's door until the spec has, then let through.)
  let letIn; const door = new Promise(res => { letIn = res; });
  const teams = u => u.pathname === '/org/teams', held = async route => { await door; await route.continue().catch(() => {}); };
  await d.ctx.route(teams, held);
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => {
    const pend = await O.space.start.pending(), resumed = await O.space.resume();
    O.h = O.space.start.send();
    return { pend, resumed };
  });
  letIn(); await d.ctx.unroute(teams, held);
  const looked = r;
  r = await d.page.evaluate(async () => {
    // resume() asked over and over while the answer is taken in gives no Team but the start's (never a second one built
    // from the cache being written, nor the cache deleted as an orphan between its head and its mark)
    const seen = new Set(); let over = false; O.h.done.finally(() => { over = true; });
    while (!over) { try { const x = await O.space.resume(); if (x) seen.add(x); } catch (e) { seen.add(String(e)); } await new Promise(res => setTimeout(res, 0)); }   // (each round lets the page's other work run)
    O.team = await O.h.done; O.listen();
    await O.settle();
    const t = O.team, m = t.members();
    return { tid: t.tid, id: t.id, name: t.name, me: t.me, head: t.head(), members: m, space: JSON.parse(localStorage.getItem('logi-space')), pendAfter: await O.space.start.pending(), cur: O.space.current() === t, billing: t.billing && t.billing.state, usage: t.usage(), held: await O.api.held.names(), mark: await caches.has('logi-org'), others: [...seen].filter(x => x !== t).map(String) };
  });
  Object.assign(r, looked);
  ok('after a reload the confirmed start is still pending, and start.send() opens the team (resume() asked meanwhile answers that team or none)', r.pend === true && r.resumed === null && /^t_[A-Za-z0-9_-]{22}$/.test(r.tid) && r.id === r.tid && r.cur && r.pendAfter === false && r.held.length === 0 && r.others.length === 0, r);
  const kept = await d.page.evaluate(async () => ({ gone: await O.space.start.discard(), cur: !!O.space.current(), head: !!(await (await O.idb.open()).get('meta', 'head')) }));
  ok('start.discard() once the team is open throws nothing away: it answers false, and the team and its cache stay', kept.gone === false && kept.cur === true && kept.head === true, kept);
  ok('logi-space names the team and nothing else; the offline mark is made', r.space && r.space.v === 1 && r.space.tid === r.tid && r.space.show === 'team' && Object.keys(r.space).sort().join() === 'show,tid,v' && r.mark === true, r.space);
  ok('the team has its name, this device as its admin with every page, its safety code, and a head at entry 0', r.name === 'TEAM-SECRET films' && r.me.role === 'admin' && r.me.pages.length === 7 && /^(\d{5} ){4}\d{5}$/.test(r.me.safety) && r.head.n === 0 && r.head.h.length === 43, [r.name, r.me, r.head]);
  ok('members() lists the admin with the address typed, and this device with its kind', r.members.length === 1 && r.members[0].email === 'ada@example.com' && r.members[0].role === 'admin' && r.members[0].devices.length === 1 && r.members[0].devices[0].me === true && r.members[0].devices[0].kind === 'web', r.members);
  ok('the billing state and the quotas are those of a trial', r.billing === 'trial' && r.usage.quota.text === 50 * 1024 * 1024 && r.usage.quota.files === 500 * 1024 * 1024 && r.usage.text > 0, [r.billing, r.usage]);
  const tid = r.tid;
  let peek = await org.peek({ team: tid });
  ok('the server holds the team, with the admin\'s address sealed for its notices (sent with the start)', peek && peek.exists && peek.head.n === 0 && peek.admin === true && peek.devs.length === 1 && peek.devs[0].kind === 'web' && !/ada@example/.test(JSON.stringify(peek)), peek);

  // --- the store works on the team's database; what changes is sealed, queued and sent ---
  r = await d.page.evaluate(async () => {
    const t = O.team, { store } = O, mine = store.personalDb();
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
  ok('…and is then sent: nothing waits, and each record is a first version; money went out as records of its own (bmoney, cmoney; an item\'s value, gmoney: an owner\'s decision)', r.left === 0 && r.list === 0 && ['bmoney:b1@1', 'booking:b1@1', 'cmoney:c1@1', 'crew:c1@1', 'gear:g1@1', 'gmoney:g1@1', 'role:r-teamsecretrole@1', 'team:profile@1', 'venue:v1@1'].every(x => r.rows.includes(x)), r.rows);
  peek = await org.peek({ team: tid });
  ok('the server holds them (twelve records: an item\'s value is in its money part), and nothing typed is in anything it logged', peek.count.recs === 12 && !/TEAM-SECRET|ada@example/.test(JSON.stringify(peek)) && !/TEAM-SECRET|ada@example/.test(JSON.stringify(org.logs)), peek.count);
  r = await d.page.evaluate(async () => { const disk = await O.disk(), text = JSON.stringify(disk); return { leak: /TEAM-SECRET|ada@example/.test(text), secret: text.includes(O.secret), plain: Object.entries(disk.idb['logi-team']).flatMap(([s, rows]) => rows.filter(x => x[2] !== 'sealed' && !(s === 'meta' && x[0] === '"standin"')).map(x => s + x[0])), local: Object.keys(disk.local).filter(k => /team|org|space/.test(k)), mineLeak: /TEAM-SECRET/.test(disk.local['logi-db-v1'] || '') }; });
  ok('nothing of the team is on this device in plain: every store of logi-team is sealed, and localStorage holds only logi-space', !r.leak && !r.secret && r.plain.length === 0 && !r.mineLeak && r.local.every(k => ['logi-space', 'logi-team-tab', 'vdex-org-asked', 'vdex-org-status'].includes(k)) && r.local.includes('logi-space'), r);
  r = await d.page.evaluate(async () => {
    const t = O.team, vers = () => [...t._.rows.values()].map(x => x.rid + '@' + x.ver).sort().join(), before = vers();
    O.store.update(db => { Object.defineProperty(db.gear[0], 'constructor', { value: 'TEAM-SECRET nothing', enumerable: true, writable: true, configurable: true }); });
    const now = t.pending().n, local = t._.local.size; await O.settle(); await O.sync.pull(t, { why: 'test' });
    return { now, local, same: vers() === before };
  });
  ok('an edit that changes nothing of what would be sealed (a key every reader drops) is no edit: nothing waits, and no new version is made', r.now === 0 && r.local === 0 && r.same, r);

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
  await d.page.evaluate(() => { O.space.show(false); });
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); const t = O.team; await new Promise(res => setTimeout(res, 300)); const shown = O.store.spaceShown(), mark = JSON.parse(localStorage.getItem('logi-space')).show; O.space.show(true); return { shown, mark, again: O.store.spaceShown(), pending: t.pending().n, notes: (t.db.bookings[0] || {}).notes, gear: t.db.gear.map(g => g.id).sort().join(), leak: /TEAM-SECRET/.test(JSON.stringify(await O.disk())) }; });
  ok('after a restart, still offline, the edits are there, still waiting, and still sealed on the disk', r.pending === 2 && r.notes === 'TEAM-SECRET written offline' && r.gear === 'g1,g2' && !r.leak, r);
  ok('…and a team that was put away (the person\'s own Vdex shown) is still put away after the restart, until it is shown again', r.shown === null && r.mark === 'personal' && !!r.again, [r.shown, r.mark, r.again]);
  await d.ctx.unroute(ORGP);
  await d.page.evaluate(() => window.dispatchEvent(new Event('online')));
  r = await d.page.evaluate(async () => { const left = await O.settle(O.team, 15000); return { left, vers: [...O.team._.rows.values()].filter(x => /^(booking:b1|gear:g2)$/.test(x.rid)).map(x => x.rid + '@' + x.ver).sort().join() }; });
  ok('back online they are sent by themselves, in order: the booking is at version 2, the new item at 1', r.left === 0 && r.vers === 'booking:b1@2,gear:g2@1', r);
  r = await d.page.evaluate(async () => {
    const t = O.team, half = 'TEAM-SECRET quote cut in half: \ud83d';                 // (a shortened quote can end in half an emoji)
    O.store.update(db => { const b = db.bookings.find(x => x.id === 'b1'); b.notes = half; b.updatedAt = Date.now(); });
    const left = await O.settle(), v1 = [...t._.rows.values()].find(x => x.rid === 'booking:b1').ver;
    O.store.update(db => { db.gear[0].qty = 3; db.gear[0].updatedAt = Date.now(); });  // another update: the booking, unchanged, must not be queued again
    const again = [...t._.local.keys()].join(); await O.settle();
    O.sync.assemble(t);
    return { left, v1, v2: [...t._.rows.values()].find(x => x.rid === 'booking:b1').ver, again, shown: t.db.bookings[0].notes.endsWith('\ufffd') };
  });
  ok('text that cannot be sealed as it is (half a character pair) is sealed with the mark an encoder would write, and the record is not queued again and again for the difference', r.left === 0 && r.v2 === r.v1 && /^gear:g\d$/.test(r.again) && r.shown === true, r);
  r = await d.page.evaluate(async () => {
    const fire = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    const idle = fire(); O.store.upsert('gear', { id: 'g3', name: 'TEAM-SECRET filter', category: 'Lens', qty: 1 }); const during = fire(); await O.settle(); return { idle, during, after: fire() };
  });
  ok('a page closed in the instant a change is still on its way into the cache is asked to wait (beforeunload), and only then', r.idle === false && r.during === true && r.after === false, r);
  ok('every request of the session went to the page\'s own origin, and the team\'s requests carried this device\'s log head', d.elsewhere.length === 0 && d.heads > 5, [d.elsewhere, d.heads]);
  // --- this device's copy is gone (the browser cleared it) while logi-space is still there: said, not guessed ---
  const mark = await d.page.evaluate(() => localStorage.getItem('logi-space'));
  await d.page.evaluate(async () => { localStorage.removeItem('logi-space'); });
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { const there0 = await O.idb.exists(), team = await O.space.resume(); return { there0, team, there: await O.idb.exists(), mark: await caches.has('logi-org'), mine: !!localStorage.getItem('logi-db-v1') || true }; });
  // (the shell, js/org/first-use.js carryOn(), asks for the same at the start by itself, so it may be gone already: there0)
  ok('an orphan (a team\'s cache on a device whose logi-space an older Vdex erased) is deleted at the next start, with its offline mark', r.team === null && r.there === false && r.mark === false, r);
  await d.page.evaluate(m => localStorage.setItem('logi-space', m), mark);
  await d.page.close(); await openPage(d);
  r = await d.page.evaluate(async () => { const tried = await O.try(() => O.space.resume()); return { tried, there: await O.idb.exists() }; });
  ok('logi-space with no cache behind it: resume() says the copy is gone (CacheError gone) and makes nothing', r.tried.err && r.tried.err.name === 'CacheError' && r.tried.err.code === 'gone' && r.there === false, r);
  // --- a start that waits for the server, thrown away (Account's "Discard this team"): start.discard() ---
  const d2 = await newDevice(browser);
  await signIn(org, d2, 'dora@example.com', 'start');
  await d2.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await d2.page.evaluate(async () => {
    const { secret } = await O.space.start.draft({ name: 'TEAM-SECRET never sent', email: 'dora@example.com' });
    await O.space.start.confirm(secret);
    const h = O.space.start.send(); let end = null; h.done.then(() => { end = 'opened'; }, e => { end = e.code; });
    await new Promise(res => setTimeout(res, 400));
    const names0 = await O.api.held.names(), pend0 = await O.space.start.pending(), same = O.space.start.send() === h;
    const gone = await O.space.start.discard(); await new Promise(res => setTimeout(res, 50));
    return { names0, pend0, same, gone, end, pend: await O.space.start.pending(), names: await O.api.held.names(), there: await O.idb.exists(), team: await O.space.resume() };
  });
  ok('start.discard() stops a start that waits for the server, deletes its draft, and a cache with no team and no join in it goes too', r.names0.join() === 'start' && r.pend0 === true && r.same === true && r.gone === true && r.end === 'cancelled' && r.pend === false && r.names.length === 0 && r.there === false && r.team === null, r);
  const n2 = d2.requests.length; await d2.ctx.unroute(ORGP); await d2.page.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(1500);
  ok('…and once the connection is back nothing of it is sent', !d2.requests.slice(n2).some(q => /\/org\/teams/.test(q)), d2.requests.slice(n2));
  ok('no script error on the page', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0 && d2.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, [d.errors, d2.errors]);
  await d2.ctx.close();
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
  // A booking's room's change counter on the server, as the archive reads it before it makes the copy (rulings-7, 9).
  O.vOf = async id => { const room = 'b.' + O.team._.ridKey.get('booking:' + id); try { return Number((await O.team._.req('room', { params: { room }, query: { limit: 1 }, quiet: true })).v) || 0; } catch { return 0; } };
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
  ok('…it holds only the keys of its pages, and the store answers for the member (no Money, no Insurance, not the admin)', r.ring === 'bookings,clients,crew,gear,team,venues' && r.can.join() === 'true,true,false,false,false,false,true', [r.ring, r.can]);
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
  const isPush = u => u.pathname.endsWith('/push');
  await b.ctx.route(isPush, slow);
  r = await b.page.evaluate(async () => {
    const row = () => [...O.team._.rows.values()].find(x => x.rid === 'booking:b1'), v0 = row().ver;
    O.set('bookings', 'b1', { notes: 'TEAM-SECRET first, on its way' });
    await new Promise(res => setTimeout(res, 350));               // the first push is in flight now
    O.set('bookings', 'b1', { notes: 'TEAM-SECRET second, typed meanwhile' }); O.set('bookings', 'b1', { client: 'TEAM-SECRET client, typed meanwhile' });
    const mid = { pending: O.team.pending().n, shown: O.get('bookings', 'b1').notes };
    await O.settle();
    return { v0, v1: row().ver, mid, notes: O.get('bookings', 'b1').notes, conflicts: O.team.conflicts().length };
  });
  await b.ctx.unroute(isPush, slow);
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
  r = await b.page.evaluate(async () => {
    const t = O.team, out = {};
    O.store.update(db => { db.insurance.push({ id: 'p8', provider: 'HACK' }); }); out.ins = t.db.insurance.length;
    O.store.update(db => { db.logs.push({ id: 'l8', title: 'HACK', notes: [] }); }); out.logs = t.db.logs.length;
    O.store.update(db => { db.shifts.push({ id: 's8', date: O.today(), start: 1, end: 2, breaks: [] }); }); out.shifts = t.db.shifts.length;
    O.store.update(db => { db.projectTemplates.push({ id: 't8', name: 'HACK' }); }); out.tpl = t.db.projectTemplates.length;
    O.store.update(db => { db.profile.business = 'HACK'; }); out.business = t.db.profile.business;
    await O.settle();
    return { ...out, pending: t.pending().n, hack: [...t._.local.keys()] };
  });
  ok('…and each of those alone is put back just the same: a page the member lacks, hours, a template, the business details', r.ins === 0 && r.logs === 0 && r.shifts === 0 && r.tpl === 0 && r.business !== 'HACK' && r.pending === 0 && r.hack.length === 0, r);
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

  // --- many rounds in an order drawn from a seed: edits, outboxes paused and let go, three devices. Nobody's edit is lost ---
  { let seed = 20261202; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const devs = [a, b, c], own = ['client', 'address', 'type'], last = {}, shared = [], held = [false, false, false]; let edits = 0;
    for (let round = 0; round < 18; round++) {
      const i = rnd(3), what = rnd(5);
      if (what === 0) { held[i] = !held[i]; await devs[i].page.evaluate(p => (p ? O.outbox.pause() : O.outbox.resume()), held[i]); continue; }
      const field = what === 4 ? 'breakNote' : own[i], value = 'TEAM-SECRET round ' + round + ' by ' + i;
      await devs[i].page.evaluate(([f, v]) => O.set('bookings', 'b2', { [f]: v }), [field, value]); edits++;
      if (field === 'breakNote') shared.push(value); else last[field] = value;
      if (rnd(3) === 0) await sleep(120);
    }
    for (let i = 0; i < 3; i++) if (held[i]) await devs[i].page.evaluate(() => O.outbox.resume());
    await even(a, b, c); await even(a, b, c);
    const ends = []; for (const d of devs) ends.push(await d.page.evaluate(() => ({ core: O.canon(O.split.split('booking', O.get('bookings', 'b2')).core), bk: O.get('bookings', 'b2'), pending: O.team.pending().n, notSaved: O.team.notSaved().length })));
    const bk = ends[0].bk;
    ok('18 rounds on three devices, edits and paused outboxes in a drawn order: all three end with the same booking', ends.every(e => e.core === ends[0].core) && ends.every(e => e.pending === 0 && e.notSaved === 0) && edits >= 8, ends.map(e => e.core === ends[0].core));
    ok('…each device\'s own field holds the last thing it wrote there, and the one field they all wrote holds one of the values written', Object.keys(last).every(f => bk[f] === last[f]) && Object.keys(last).length >= 2 && (!shared.length || shared.includes(bk.breakNote)), [last, bk.client, bk.address, bk.type, bk.breakNote, shared]);
  }

  // --- an edit made in the instant between a pull taking in another device's version and the page being drawn again
  //     from it: the person changed one field of what they saw, and only that field is their edit ---
  // (held there on purpose: the pull is stopped just after the record is taken in, until the edit has been made)
  const gap = async (d, armed, edit) => {
    await d.page.evaluate(([rid, f, v]) => {
      const x = O.team._, db = x.db, put0 = db.put; let open; O.gapHold = new Promise(res => { open = res; }); O.gapOpen = open; O.gapAt = null;
      db.put = async (s, k, val) => { const row = [...x.rows.values()].find(r => r.rid === rid); if (!O.gapAt && s === 'meta' && k === 'cursor' && row && row.body && row.body[f] === v) { O.gapAt = { shown: (O.get('bookings', rid.slice(8)) || {})[f] }; await O.gapHold; } return put0.call(db, s, k, val); };
      O.gapDone = () => { db.put = put0; };
    }, armed);
    await edit();
    return d.page.evaluate(async ([f0, f, v]) => {
      const reached = await O.wait(() => O.gapAt, 15000);
      if (reached) { O.set('bookings', 'b2', { [f]: v }); reached.drawn = O.get('bookings', 'b2')[f0]; }   // the person types into the booking as the page shows it
      O.gapOpen(); await O.team._.run(() => {}); O.gapDone(); return reached;   // the pull is through, and the edit queued
    }, [armed[1], ...armed.slice(3)]);
  };
  const asked = async () => { const n = []; for (const d of [a, b, c]) n.push(await d.page.evaluate(() => O.canon(O.team.conflicts().filter(x => x.rid === 'booking:b2')))); return n.join('|'); };   // (the drawn rounds above may have left some)
  const asked0 = await asked();
  r = await gap(b, ['booking:b2', 'type', 'TEAM-SECRET type from ada, in the gap', 'client', 'TEAM-SECRET client from bea, in the gap'], () => a.page.evaluate(async () => { O.set('bookings', 'b2', { type: 'TEAM-SECRET type from ada, in the gap' }); await O.settle(); }));
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => { const k = O.get('bookings', 'b2'); return [k.type, k.client]; }));
    const asked1 = await asked();
    ok('an edit made while the page still showed the version before another device\'s (taken in, not yet drawn) changes only what the person changed: the other device\'s field stays, on every device (on the page at once), and nobody is asked', r && r.shown !== 'TEAM-SECRET type from ada, in the gap' && r.drawn === 'TEAM-SECRET type from ada, in the gap' && ends.every(e => e[0] === 'TEAM-SECRET type from ada, in the gap' && e[1] === 'TEAM-SECRET client from bea, in the gap') && asked1 === asked0, [r, ends, asked0, asked1]); }
  // the same with an edit of this device still waiting on the record (the merge happened underneath it)
  await b.page.evaluate(() => O.outbox.pause()); await b.page.evaluate(() => O.set('bookings', 'b2', { address: 'TEAM-SECRET address from bea, waiting' }));
  r = await gap(b, ['booking:b2', 'type', 'TEAM-SECRET type from ada, again', 'notes', 'TEAM-SECRET notes from bea, in the gap'], () => a.page.evaluate(async () => { O.set('bookings', 'b2', { type: 'TEAM-SECRET type from ada, again' }); await O.settle(); }));
  await b.page.evaluate(() => O.outbox.resume());
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => { const k = O.get('bookings', 'b2'); return [k.type, k.address, k.notes, O.team.pending().n]; }));
    ok('…and with this device\'s own edit waiting on the record: its edit, the other device\'s and the one typed in the instant are all kept', r && ends.every(e => e[0] === 'TEAM-SECRET type from ada, again' && e[1] === 'TEAM-SECRET address from bea, waiting' && e[2] === 'TEAM-SECRET notes from bea, in the gap' && e[3] === 0), [r, ends]); }
  // the one field typed over without having seen the other device's value: the person's stands, and theirs is offered
  r = await gap(b, ['booking:b2', 'type', 'TEAM-SECRET type from ada, unseen', 'type', 'TEAM-SECRET type from bea, typed over'], () => a.page.evaluate(async () => { O.set('bookings', 'b2', { type: 'TEAM-SECRET type from ada, unseen' }); await O.settle(); }));
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => O.get('bookings', 'b2').type));
    const cf = await b.page.evaluate(() => O.team.conflicts().filter(x => x.rid === 'booking:b2').map(x => x.fields.filter(f => f.path.join() === 'type').map(f => f.path.join() + '=' + f.theirs + '/' + f.mine).join()).join());   // (the drawn rounds may have left one on another field)
    ok('…and a field the person typed over while the other device\'s value was not yet shown keeps what they typed, on every device, and theirs is offered to use instead', r && r.drawn === 'TEAM-SECRET type from bea, typed over' && ends.every(e => e === 'TEAM-SECRET type from bea, typed over') && cf === 'type=TEAM-SECRET type from ada, unseen/TEAM-SECRET type from bea, typed over', [r, ends, cf]); }
  await b.page.evaluate(async () => { await O.team.useTheirs('booking:b2', ['type']); await O.settle(); });
  await even(a, b, c);
  // the same instant while a pull reads every record again because a scope's blind key was put right (the engine's
  // record map is emptied and filled again): an edit made then waits until the map is whole, and starts from the
  // version this device holds, never from nothing
  r = await b.page.evaluate(async () => {
    const x = O.team._, s = crypto.subtle, dec0 = s.decrypt; let seen = null;
    s.decrypt = function (...args) {
      if (!seen && x.ridKey.size === 0) { O.set('bookings', 'b2', { notes: 'TEAM-SECRET notes from bea, while read again' }); const l = x.local.get('booking:b2'); seen = { waited: !l, base: l ? l.base : undefined }; }
      return dec0.apply(this, args);
    };
    O.outbox.pause();                                                                   // (so the edit is still waiting when it is looked at)
    try { x.reblind = true; await O.pullNow(); } finally { s.decrypt = dec0; }
    const l = x.local.get('booking:b2'), k = x.ridKey.get('booking:b2'), row = k ? x.rows.get(k) : null;
    const after = { base: l && l.base ? l.base.ver : null, held: row ? row.ver : null };
    O.outbox.resume(); await O.settle(); return { seen, after };
  });
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => { const k = O.get('bookings', 'b2'); return [k.notes, k.type, O.team.pending().n, O.team.notSaved().length]; }));
    ok('…and an edit made while a pull reads every record again (a blind key put right) waits until they are read, then starts from the version held: it reaches every device, and nothing else of the booking changes', r.seen && r.seen.waited && r.after.base !== null && r.after.base === r.after.held && ends.every(e => e[0] === 'TEAM-SECRET notes from bea, while read again' && e[1] === ends[0][1] && e[2] === 0 && e[3] === 0), [r, ends]); }
  // The same, as it really comes about: this device was given the scope's blind key wrong, so its own older version of
  // the booking was filed (and opened) under another place, and the other devices' newer version, filed where it
  // belongs, was refused as not the record it is filed as. A field noted to settle was kept under the wrong place too.
  // With the right blind key its own version opens no more, and the other one is taken again; an edit made meanwhile
  // waits for both, so it changes only what the person typed and never brings back the older fields; the field to
  // settle moves to the booking's right place, where "Use theirs" finds it.
  // (A field to settle that the drawn rounds above happened to leave on this booking, by timing, is settled first with
  // Keep mine, which changes nothing: this case asks for exactly one, the one it notes itself. X3a, 10.)
  await b.page.evaluate(async () => { for (const c of O.team.conflicts().filter(x => x.rid === 'booking:b2')) for (const f of c.fields) await O.team.keepMine(c.rid, f.path); });
  r = await b.page.evaluate(async () => {
    const x = O.team._, s = crypto.subtle, dec0 = s.decrypt, rid = 'booking:b2', k = x.ridKey.get(rid), row0 = x.rows.get(k), cur = row0.body;
    const old = { ...cur, title: 'TEAM-SECRET second job, as bea had it', client: 'TEAM-SECRET client, as bea had it' };
    const wrong = { ...x.ring, bookings: { blind: O.keys.newScope().blind, keys: x.ring.bookings.keys } };
    const mine = await O.envelope.sealRecord({ tid: x.tid, me: x.me, head: { n: x.head.n, h: x.head.h }, ring: wrong, rid, ver: 1, pv: '', body: old, at: Date.now() });
    x.rows.set(mine.k, { s: mine.s, k: mine.k, rid, ver: 1, e: mine.e, f: mine.f, hn: x.head.n, at: Date.now(), by: x.me.did, ct: mine.ct, ok: true, body: old });
    x.rows.set(k, { s: row0.s, k, rid: '', ver: 0, ct: '', ok: false, bad: { ver: row0.ver, e: row0.e, f: row0.f, ct: row0.ct, why: 'format', at: Date.now() } });
    x.ridKey.set(rid, mine.k); delete x.texts[rid]; x.texts['booking:bx'] = 'bad:held under the wrong place';   // (a text kept of a record that opens no more)
    const noted = { rid, at: Date.now(), fields: [{ path: ['address'], mine: 'TEAM-SECRET address, mine', theirs: cur.address }] };
    x.conflicts.set(mine.k, noted); await x.db.put('meta', 'conflict:' + mine.k, noted);
    O.sync.assemble(O.team);                                                            // the page shows this device's older version
    const shown = O.get('bookings', 'b2').title; let seen = null;
    s.decrypt = function (...args) {
      if (!seen && x.ridKey.size === 0) { O.set('bookings', 'b2', { notes: 'TEAM-SECRET notes from bea, after the blind key' }); seen = { waited: !x.local.get(rid) }; }
      return dec0.apply(this, args);
    };
    O.outbox.pause();
    try { x.reblind = true; await O.pullNow(); } finally { s.decrypt = dec0; }
    const l = x.local.get(rid), held = x.rows.get(x.ridKey.get(rid));
    const out = { shown, seen, at: x.ridKey.get(rid) === k, base: l && l.base ? l.base.ver : null, held: held ? held.ver : null, body: l ? { title: l.body.title, client: l.body.client, notes: l.body.notes } : null, cur: { title: cur.title, client: cur.client },
      moved: !x.conflicts.has(mine.k) && !(await x.db.get('meta', 'conflict:' + mine.k)) && x.conflicts.has(k) && JSON.stringify(x.conflicts.get(k).fields.map(f => f.path)) === '[["address"]]' };
    out.stale = 'booking:bx' in x.texts;
    out.used = await O.team.useTheirs(rid, ['address']);
    x.rows.delete(mine.k);                                                              // (what the wrong place held is not looked at again here)
    O.outbox.resume(); await O.settle(); return out;
  });
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => { const k = O.get('bookings', 'b2'); return [k.notes, k.title, k.client, O.team.pending().n, O.team.notSaved().length, O.team.conflicts().filter(c => c.rid === 'booking:b2').length]; }));
    ok('…and when this device\'s blind key was wrong and is put right, an edit made while the records are read again waits until the version refused for its place is taken again: it changes only what was typed, never brings back this device\'s older fields, and a field to settle moves to the record\'s right place', r.shown === 'TEAM-SECRET second job, as bea had it' && r.seen && r.seen.waited && r.at && r.base !== null && r.base === r.held && r.body && r.body.notes === 'TEAM-SECRET notes from bea, after the blind key' && r.body.title === r.cur.title && r.body.client === r.cur.client && r.moved && r.used === true && r.stale === false
      && ends.every(e => e[0] === 'TEAM-SECRET notes from bea, after the blind key' && e[1] === r.cur.title && e[2] === r.cur.client && e[3] === 0 && e[4] === 0) && ends[1][5] === 0, [r, ends]); }

  // --- deleting: a tombstone, and what named the deleted thing is tidied on every device ---
  // (deleted as a device without Bookings would: the item goes, and the booking that names it is not touched)
  await a.page.evaluate(async () => { O.store.update(db => { db.gear = db.gear.filter(g => g.id !== 'g1'); db.deleted.g1 = Date.now(); }); await O.settle(); O.sync.assemble(O.team); });
  await even(a, b, c);
  r = { a: await a.page.evaluate(() => ({ gear: O.team.db.gear.map(g => g.id).join(), bk: O.get('bookings', 'b1').gear, dead: !!O.team.db.deleted.g1 })), b: await b.page.evaluate(() => ({ gear: O.team.db.gear.map(g => g.id).join(), bk: O.get('bookings', 'b1').gear, dead: !!O.team.db.deleted.g1, row: (() => { const x = [...O.team._.rows.values()].find(k => k.rid === 'gear:g1'); return x && [x.f, x.body]; })() })), c: await c.page.evaluate(() => O.get('bookings', 'b1').gear) };
  ok('an item deleted on one device is gone on the others, as a tombstone they keep', r.a.gear === 'g2' && r.b.gear === 'g2' && r.b.dead && r.b.row && r.b.row[0] === 1 && r.b.row[1] === null, r);
  ok('…and wherever the tombstone is seen, the booking that named the item no longer does (the booking\'s own record was not changed: a device without Equipment still reads the id)', r.a.bk.length === 0 && r.b.bk.length === 0 && r.c.join() === 'g1', r);
  // deleted by them while I was editing: asked, never dropped
  await b.page.evaluate(() => { O.outbox.pause(); O.set('venues', 'v1', { name: 'TEAM-SECRET hall, renamed by bea' }); });
  await a.page.evaluate(async () => { O.store.remove('venues', 'v1'); await O.settle(); });
  r = await b.page.evaluate(async () => { O.outbox.resume(); await O.settle(); await O.pullNow(); await O.settle(); const ns = O.team.notSaved(); return { ns: ns.map(i => i.rid + ':' + i.error + ':' + i.what), shown: (O.get('venues', 'v1') || {}).name, pending: O.team.pending().n, id: ns[0] && ns[0].id, text: ns[0] && ns[0].text }; });
  ok('a record deleted by someone else while this device was editing it goes to Not saved (deleted), named by its name and kind (X3a, 7), with what was typed; the edit is still shown and nothing is sent', r.ns.join() === 'venue:v1:deleted:“TEAM-SECRET hall, renamed by bea” (venue)' && r.shown === 'TEAM-SECRET hall, renamed by bea' && r.pending === 0 && /renamed by bea/.test(r.text), r);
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

  // --- deletions in the instant between a pull taking a version in and the page being drawn again from it: the same
  //     rules as when an edit waits (held there on purpose, as gap() above does) ---
  // (b4 and b5 are made for these cases and end deleted, so the later cases see the bookings they expect)
  await a.page.evaluate(async () => { for (const id of ['b4', 'b5']) O.store.upsert('bookings', { id, title: 'TEAM-SECRET job ' + id, date: O.today(13), status: 'Enquiry', crew: [], gear: [], kits: [] }); await O.settle(); });
  await even(a, b, c);
  const holdAt = (d, rid, address) => d.page.evaluate(([id, v]) => {   // (address undefined: until the record is a tombstone)
    const x = O.team._, db = x.db, put0 = db.put, test1 = row => (v === undefined ? row.body === null : !!row.body && row.body.address === v); let open; O.gHold = new Promise(res => { open = res; }); O.gOpen = open; O.gAt = null;
    db.put = async (s, k, val) => { const row = [...x.rows.values()].find(q => q.rid === id); if (!O.gAt && s === 'meta' && k === 'cursor' && row && row.ok && test1(row)) { O.gAt = { shown: O.get('bookings', id.slice(8)), drawn: !!(x.drawn && x.drawn.get(id)) }; await O.gHold; } return put0.call(db, s, k, val); };
    O.gDone = () => { db.put = put0; };
  }, [rid, address]);
  // deleted by another device, edited here while the page still showed it: Not saved (deleted), never a silent restore
  await holdAt(b, 'booking:b4');
  await a.page.evaluate(async () => { O.store.remove('bookings', 'b4'); await O.settle(); });
  r = await b.page.evaluate(async () => {
    const reached = await O.wait(() => O.gAt, 15000);
    if (reached) O.set('bookings', 'b4', { notes: 'TEAM-SECRET notes typed over a deletion' });
    O.gOpen(); await O.team._.run(() => {}); O.gDone(); await O.settle();
    const ns = O.team.notSaved().filter(i => i.rid === 'booking:b4');
    return { reached, ns: ns.map(i => i.rid + ':' + i.error), id: ns[0] && ns[0].id, text: ns[0] && ns[0].text, pending: O.team.pending().n, shown: (O.get('bookings', 'b4') || {}).notes };
  });
  await even(a, b, c);
  { const ends = []; for (const d of [a, c]) ends.push(await d.page.evaluate(() => ({ b4: !!O.get('bookings', 'b4'), dead: !!O.team.db.deleted.b4 })));
    ok('a record another device deleted, edited here while the page still showed it (the deletion taken in, not yet drawn), goes to Not saved (deleted) with what was typed; nothing is sent and it stays deleted for the others', r.reached && r.reached.shown && r.reached.drawn && r.ns.join() === 'booking:b4:deleted' && /typed over a deletion/.test(r.text) && r.pending === 0 && r.shown === 'TEAM-SECRET notes typed over a deletion' && ends.every(e => !e.b4 && e.dead), [r, ends]); }
  await b.page.evaluate(async id => { await O.team.retry(id); await O.settle(); }, r.id);
  await even(a, b, c);
  r = await a.page.evaluate(() => (O.get('bookings', 'b4') || {}).notes);
  ok('…and Try again restores it for everyone, on top of the deletion', r === 'TEAM-SECRET notes typed over a deletion', r);
  // edited by another device, deleted here while the page still showed the version before: the deletion wins, and it is said
  const PV = 'TEAM-SECRET address from ada, not yet shown to bea';
  await holdAt(b, 'booking:b5', PV);
  await a.page.evaluate(async v => { O.set('bookings', 'b5', { address: v }); await O.settle(); }, PV);
  r = await b.page.evaluate(async () => {
    const reached = await O.wait(() => O.gAt, 15000);
    if (reached) O.store.remove('bookings', 'b5');
    O.gOpen(); await O.team._.run(() => {}); O.gDone(); await O.settle(); return reached;
  });
  await even(a, b, c);
  { const ends = []; for (const d of [a, b, c]) ends.push(await d.page.evaluate(() => ({ b5: !!O.get('bookings', 'b5'), over: O.team.notices().filter(n => n.kind === 'deleted-over' && n.rid === 'booking:b5').length, ns: O.team.notSaved().length })));
    ok('a record deleted here while the page still showed the version before another device\'s edit stays deleted on every device, and a notice says their edit went with it', r && r.shown && r.shown.address !== PV && r.drawn && ends.every(e => !e.b5 && e.ns === 0) && ends[1].over === 1, [r && { shown: r.shown && r.shown.address || '(none)', drawn: r.drawn }, ends]); }
  await a.page.evaluate(async () => { O.store.remove('bookings', 'b4'); await O.settle(); });
  // --- two conflicts on one record, one after the other, neither settled: both are offered ---
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b6', title: 'TEAM-SECRET job b6', date: O.today(14), status: 'Enquiry', crew: [], gear: [], kits: [] }); await O.settle(); });
  await even(a, b);
  const both = async (f, va, vb) => {
    await a.page.evaluate(() => O.outbox.pause()); await b.page.evaluate(() => O.outbox.pause());
    await b.page.evaluate(([k, v]) => O.set('bookings', 'b6', { [k]: v }), [f, vb]);
    await a.page.evaluate(([k, v]) => O.set('bookings', 'b6', { [k]: v }), [f, va]);
    await a.page.evaluate(async () => { O.outbox.resume(); await O.settle(); });
    await b.page.evaluate(async () => { O.outbox.resume(); await O.settle(); });
    await even(a, b);
    return b.page.evaluate(async () => ({ list: O.team.conflicts().filter(x => x.rid === 'booking:b6').flatMap(x => x.fields.map(g => g.path.join() + '=' + g.mine + '/' + g.theirs)).sort().join('|'), kept: (await O.team._.db.all('meta', { from: 'conflict:', to: 'conflict:￿' })).filter(e => e.value.rid === 'booking:b6').flatMap(e => e.value.fields.map(g => g.path.join())).sort().join() }));
  };
  const c1 = await both('client', 'TEAM-SECRET client from ada', 'TEAM-SECRET client from bea');
  const c2 = await both('address', 'TEAM-SECRET address from ada', 'TEAM-SECRET address from bea');
  ok('a second conflict on another field of the same record keeps the first: both are offered, in memory and in the cache', c1.list === 'client=TEAM-SECRET client from bea/TEAM-SECRET client from ada' && c1.kept === 'client' && c2.list === 'address=TEAM-SECRET address from bea/TEAM-SECRET address from ada|client=TEAM-SECRET client from bea/TEAM-SECRET client from ada' && c2.kept === 'address,client', [c1, c2]);
  r = await b.page.evaluate(async () => { const first = await O.team.useTheirs('booking:b6', ['client']), second = await O.team.useTheirs('booking:b6', ['address']); await O.settle(); const k = O.get('bookings', 'b6'); return { first, second, k: [k.client, k.address], left: O.team.conflicts().filter(x => x.rid === 'booking:b6').length }; });
  await even(a, b);
  const b6a = await a.page.evaluate(() => { const k = O.get('bookings', 'b6'); return [k.client, k.address]; });
  ok('…and Use theirs works on each of them', r.first === true && r.second === true && r.left === 0 && r.k.join() === 'TEAM-SECRET client from ada,TEAM-SECRET address from ada' && b6a.join() === r.k.join(), [r, b6a]);
  await a.page.evaluate(async () => { O.store.remove('bookings', 'b6'); await O.settle(); });
  await even(a, b, c);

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
  // The same when the device learns of both outside a pull (X3a, 8): its pulls fail meanwhile, and a message it reads
  // (the room's newest page) names a newer head, so it reads the log itself and drops the page; then the page is given
  // back the same way.
  // The server's cursor still stands where this device last read the page: the pull starts again from the first page.
  const SYNCP = u => /\/org\/t\/[^/]+\/sync$/.test(u.pathname);
  const markBefore = await b.page.evaluate(() => O.team._.full.crew || 0);
  await b.ctx.route(SYNCP, route => route.abort('connectionrefused'));
  const say = (d, text) => d.page.evaluate(async t => { await O.outbox.message(O.team, { room: 'g', text: t }); await O.settle(); }, text);
  await a.page.evaluate(async mid => { await O.team.admin.pages(mid, ['bookings', 'gear', 'venues']); await O.settle(); }, j.mid);
  await say(a, 'TEAM-SECRET crew is away for now');
  const lostOut = await b.page.evaluate(async () => ({ gone: await O.wait(async () => { await O.team._.tail('g').catch(() => null); return !O.team.me.pages.includes('crew'); }, 12000), crew: O.team.db.crew.length, cursor: !!O.team._.cursor }));
  // Vdex on b is closed and opened again before the page comes back (its pulls still fail). The page's mark ("read
  // whole up to this key") goes with the page, on the disk too, or the records older than it would be refused for good
  // once the page is back (X3a review, 2). A cache written by an older Vdex can still carry such a mark: it is planted
  // here, and the page given back must still come whole.
  const lostMark = await b.page.evaluate(async () => { const cur = (await O.team._.db.get('meta', 'cursor')) || {}; return { mem: 'crew' in O.team._.full, disk: 'crew' in (cur.full || {}) }; });
  await b.page.evaluate(async mark => { const db = O.team._.db, cur = (await db.get('meta', 'cursor')) || {}; await db.put('meta', 'cursor', { c: cur.c || '', full: { ...(cur.full || {}), crew: mark } }); }, markBefore);
  await b.page.close(); await openPage(b); await b.page.evaluate(recTools);
  await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); });
  await a.page.evaluate(async mid => { await O.team.admin.pages(mid, ['bookings', 'crew', 'gear', 'venues']); await O.settle(); }, j.mid);
  await say(a, 'TEAM-SECRET crew is back');
  const backOut = await b.page.evaluate(async () => ({ back: await O.wait(async () => { await O.team._.tail('g').catch(() => null); return O.team.me.pages.includes('crew'); }, 12000), crew: O.team.db.crew.length }));
  await b.ctx.unroute(SYNCP);
  r = await b.page.evaluate(async () => { await O.wait(async () => { await O.pullNow().catch(() => null); return O.team.db.crew.length === 2; }, 15000); const t = O.team; return { crew: t.db.crew.map(x => x.id).sort().join(), name: (O.get('crew', 'c9') || {}).name, keys: t._.ring.crew ? Object.keys(t._.ring.crew.keys).length : 0 }; });
  ok('a page taken away and given back while the device learned both outside a pull (a message naming a newer head) comes back whole: the pull starts again from the first page (X3a, 8)', lostOut.gone && lostOut.crew === 0 && lostOut.cursor && backOut.back && r.crew === 'c1,c9' && r.name === 'TEAM-SECRET new person' && r.keys >= 2, [lostOut, backOut, r]);
  ok('…and the lost page\'s mark leaves the disk with it, and a mark left there (by an older Vdex) is dropped when the page comes back, even after Vdex was closed and opened again in between: no record of the page is refused as too old', markBefore >= 2 && !lostMark.mem && !lostMark.disk && r.crew === 'c1,c9', [markBefore, lostMark, r]);

  // --- a booking whose last day is 12 months back leaves every list; nothing is deleted ---
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old1', title: 'TEAM-SECRET long ago', date: O.today(-400), endDate: O.today(-399), status: 'Completed', crew: [], gear: [], kits: [] }); O.store.upsert('bookings', { id: 'old2', title: 'TEAM-SECRET edited last month', date: O.today(-500), editDays: [{ id: 'e1', date: O.today(-30) }], status: 'Completed', crew: [], gear: [], kits: [] }); await O.settle(); O.sync.assemble(O.team); });
  await even(a, b);
  r = { a: await a.page.evaluate(async () => { const t = O.team, ids = t.db.bookings.map(k => k.id).sort().join(); O.set('bookings', 'b2', { notes: 'TEAM-SECRET an edit after' }); await O.settle(); const row = [...t._.rows.values()].find(x => x.rid === 'booking:old1'); return { ids, due: t.archiveDue().map(k => k.id).join(), live: row.f === 0 && !!row.body, ver: row.ver }; }), b: await b.page.evaluate(() => ({ ids: O.team.db.bookings.map(k => k.id).sort().join(), due: O.team.archiveDue().length, row: !!([...O.team._.rows.values()].find(x => x.rid === 'booking:old1') || {}).body })) };
  ok('a booking whose last day (edit days included) is 12 months back is on no list on any device; one edited last month stays', r.a.ids === 'b1,b2,b3,old2' && r.b.ids === 'b1,b2,b3,old2', r);
  ok('…nothing is deleted: the admin\'s device lists it as due for the archive (a member\'s does not), the record stays as it was, and leaving it off the list is not taken for a deletion', r.a.due === 'old1' && r.b.due === 0 && r.a.live === true && r.a.ver === 1 && r.b.row === true, r);

  // --- after all of that: nothing of the team in plain, anywhere on any of the three devices ---
  for (const [name, d] of [['the admin\'s', a], ['a member\'s', b], ['the Bookings-only member\'s', c]]) {
    r = await d.page.evaluate(() => O.leaks());
    ok('after a busy session, ' + name + ' device: every value of every store of logi-team is sealed, and no record, message, name, address, token or key is in IndexedDB, localStorage, sessionStorage or the address', r.found === 0 && r.looked >= 12 && r.marker === false && r.plain.length === 0 && r.stores.recs > 5 && r.stores.log > 3 && r.stores.meta > 6 && /^logi-space(,logi-team-tab)?(,vdex-org-asked)?(,vdex-org-status)?$/.test(r.local), r);
    ok('…nor in anything it wrote to the console', !d.said.some(t => /TEAM-SECRET|@example\.com/.test(t)), d.said.filter(t => /TEAM-SECRET|@example\.com/.test(t)).slice(0, 3));
  }
  ok('the server\'s own log holds nothing of it either', !/TEAM-SECRET|@example\.com/.test(JSON.stringify(org.logs)), org.logs.filter(l => /TEAM-SECRET|@example/.test(l.message)).slice(0, 3));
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
  const isFile = u => /\/files\//.test(u.pathname);
  await a.ctx.route(isFile, watch);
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
  await a.ctx.unroute(isFile, watch);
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
  const nBig = a.requests.length;
  const early = await a.page.evaluate(async () => ({
    big: await O.try(() => O.files.upload(O.team, { room: 'g', blob: { size: 200 * 1024 * 1024 + 1, slice() { throw new Error('never read'); } }, name: 'big' })),
    none: await O.try(() => O.files.upload(O.team, { room: 'nowhere', blob: new Blob(['x']) })) }));
  const askedFiles = a.requests.slice(nBig).filter(q => /\/files/.test(q));
  r = await a.page.evaluate(async ({ big, none }) => {
    const ctl = new AbortController(); let fidNow = '';
    const going = O.files.upload(O.team, { room: 'g', blob: new Blob([O.bytes(300000)]), name: 'stopped', signal: ctl.signal, onProgress: p => { fidNow = p.fid; ctl.abort(); } }).catch(e => e.name);
    const how = await going, pend = await O.files.pending(O.team);
    await O.files.cancel(O.team, fidNow);
    return { big, none, how, pend: pend.map(p => p.name), after: (await O.files.pending(O.team)).length, blobs: (await O.disk()).idb['logi-team'].blobs.length, gone: await O.try(() => O.files.resume(O.team, fidNow)) };
  }, early);
  ok('a file over 200 MiB is refused before a byte is read or sent (file-size), and a room that is none is not uploaded to', r.big.err && r.big.err.code === 'file-size' && r.none.err && r.none.err.code === 'bad-request' && askedFiles.length === 0, [r, askedFiles]);
  ok('an upload that is stopped stays pending until cancel() drops it, here and on the server', r.how === 'AbortError' && r.pend.join() === 'stopped' && r.after === 0 && r.blobs === 0 && r.gone.err && r.gone.err.code === 'not-found', r);
  peek = await org.peek({ team: tid });
  ok('the server holds one finished file, named by its message, and no trace of the cancelled one', peek.files.length === 1 && peek.files[0].done === 1 && peek.files[0].n === 2 && !!peek.files[0].msg, peek.files);
  // A message that waited here longer than the server keeps a file no message names (7 days): the server refuses it
  // (`not-found`, why `file`), and the message goes to Not saved as `file-gone`, naming the file, never lost without
  // a word (X3a, 11).
  const isMsg = u => /\/org\/t\/[^/]+\/msg$/.test(u.pathname);
  r = await a.page.evaluate(async () => { O.lostFile = await O.files.upload(O.team, { room: 'g', blob: new Blob([O.bytes(2000)]), name: 'TEAM-SECRET call sheet.pdf', type: 'application/pdf' }); return O.lostFile.fid; });
  const lostFid = r;
  await a.ctx.route(isMsg, route => route.abort('connectionrefused'));
  await a.page.evaluate(async () => { O.lostMsg = (await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET the call sheet', files: [O.lostFile] })).id; });
  await org.skew(7 * 86400e3 + 3600e3); await org.alarm({ team: tid }); const swept = await org.peek({ team: tid }); await org.skew(0);
  await a.ctx.unroute(isMsg);
  r = await a.page.evaluate(async () => {
    window.dispatchEvent(new Event('online'));
    const got = await O.wait(() => O.team.notSaved().some(i => i.kind === 'msg' && i.error === 'file-gone'), 20000), i = O.team.notSaved().find(x => x.kind === 'msg');
    const shown = (await O.room('g')).find(m => m.id === O.lostMsg);
    return { got: !!got, i, shown: shown && { failed: shown.failed, pending: shown.pending } };
  });
  const bSees = await b.page.evaluate(async () => (await O.room('g')).some(m => /the call sheet/.test(m.text || '')));
  ok('a message naming a file the server no longer keeps (7 days with no message naming it) goes to Not saved as `file-gone`, with the file\'s name, so the person can send it again; nothing reaches the others (X3a, 11)', !swept.files.some(f => f.fid === lostFid) && r.got && r.i.what === 'a message' && JSON.stringify(r.i.files) === JSON.stringify(['TEAM-SECRET call sheet.pdf']) && r.shown && r.shown.failed === true && !bSees, [swept.files.length, r, bSees]);
  // Try again cannot bring a file back (the server never has that file again: a new upload is a new file), so it is
  // refused for such a message, and the item stays as it was, naming the file (X3a review, 4).
  r = await a.page.evaluate(async () => { const i = O.team.notSaved().find(x => x.kind === 'msg' && x.error === 'file-gone'); const again = i ? await O.team.retry(i.id) : null; await new Promise(res => setTimeout(res, 300)); const j = O.team.notSaved().find(x => x.kind === 'msg'); return { again, j }; });
  ok('…Try again is refused for it (false) and changes nothing: the item still says which file to send again', r.again === false && r.j && r.j.error === 'file-gone' && JSON.stringify(r.j.files) === JSON.stringify(['TEAM-SECRET call sheet.pdf']), r);
  await a.page.evaluate(async () => { const i = O.team.notSaved().find(x => x.kind === 'msg' && x.error === 'file-gone'); if (i) await O.team.discard(i.id); await O.settle(); });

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
  ok('a photo is made smaller before it is sealed: 2,560 pixels on its long side, a JPEG or a WebP (spec 190), and where it was taken is not in it', /^image\/(jpeg|webp)$/.test(r.small.type) && r.small.w === 2560 && r.small.h === 1920 && r.small.size < r.in && r.small.gps === false, r.small);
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
  // --- Download everything's pages: all this member holds on the server, opened and verified ---
  r = await b.page.evaluate(async () => { const pages = []; await O.sync.exportPages(O.team, p => pages.push(p)); const recs = pages.flatMap(p => p.recs), msgs = pages.flatMap(p => p.msgs); return { pages: pages.length, kinds: [...new Set(recs.map(x => x.rid.split(':')[0]))].sort().join(), booking: (recs.find(x => x.rid === 'booking:b1') || { body: {} }).body.title, msgs: msgs.length, rooms: [...new Set(msgs.map(m => m.room))].length, text: msgs.some(m => m.text === 'TEAM-SECRET about the shoot'), gone: msgs.filter(m => m.gone).length, files: pages.flatMap(p => p.files).length, listed: pages[pages.length - 1].rooms.length, refused: pages.reduce((n, p) => n + p.refused, 0) }; });
  ok('exportPages() hands over everything the member holds, page by page, opened: its records (none of a page it lacks), every message of every room, the files\' list', r.kinds === 'booking,dev,dir,team' && r.booking === 'TEAM-SECRET shoot' && r.msgs >= 17 && r.rooms === 2 && r.text && r.gone === 1 && r.files === 1 && r.listed === 2 && r.refused === 0, r);
  for (const [name, d] of [['the admin\'s', a], ['the member\'s', b]]) {
    r = await d.page.evaluate(() => O.leaks());
    ok('after chat, files and photos, ' + name + ' device holds nothing of them in plain: messages, file names, file keys and chunks are all sealed', r.found === 0 && r.marker === false && r.plain.length === 0 && r.stores.msgs >= 17 && /^logi-space(,logi-team-tab)?(,vdex-org-asked)?(,vdex-org-status)?$/.test(r.local), r);
    ok('…and wrote none of it to the console', !d.said.some(t => /TEAM-SECRET|@example\.com/.test(t)), d.said.filter(t => /TEAM-SECRET|@example\.com/.test(t)).slice(0, 3));
  }
  // --- a booking archived (the admin's tap, after its copy is confirmed): the chat goes, a note stays ---
  r = await b.page.evaluate(async room => { const tried = await O.try(() => O.team.admin.archive('b1', { how: 'device', size: 10 })); return { tried, rooms: O.team.rooms().length, held: (await O.team._.db.all('msgs', { from: [room], to: [room, []], keys: true })).length }; }, broom);
  ok('a member cannot archive: the server refuses, and nothing leaves the member\'s device', r.tried.err && r.tried.err.code === 'forbidden' && r.rooms === 2 && r.held >= 1, r);
  peek = await org.peek({ team: tid }); const msgsBefore = peek.count.msgs;
  r = await a.page.evaluate(async room => { const none = await O.try(() => O.team.admin.archive('nothing', { how: 'device', size: 1 })); const done = await O.team.admin.archive('b1', { how: 'device', size: 4321, where: 'TEAM-SECRET folder on this computer', v: await O.vOf('b1') }); await O.settle(); const t = O.team; return { none, done, bookings: t.db.bookings.length, note: t.archived(), rooms: t.rooms().map(x => x.room).join(), held: (await t._.db.all('msgs', { from: [room], to: [room, []], keys: true })).length, row: [...t._.rows.values()].find(x => x.rid === 'booking:b1').f }; }, broom);
  peek = await org.peek({ team: tid });
  ok('the admin\'s archive() tells the server (signed by the device), which deletes the booking\'s chat and frees its bytes', r.done.ok === true && r.done.freed > 0 && peek.count.msgs < msgsBefore && r.none.err && r.none.err.code === 'not-found', [r.done, peek.count.msgs, msgsBefore]);
  ok('…the booking gets its tombstone, a note stays (what it was, when, where the copy went), and the chat leaves the admin\'s cache', r.bookings === 0 && r.row === 1 && r.note.length === 1 && r.note[0].title === 'TEAM-SECRET shoot' && r.note[0].where === 'TEAM-SECRET folder on this computer' && r.note[0].size === 4321 && r.rooms === 'g' && r.held === 0, r);
  r = await b.page.evaluate(async room => { await O.wait(async () => { await O.pullNow(); return O.team.archived().length === 1; }, 8000); const t = O.team; return { bookings: t.db.bookings.length, note: t.archived().map(n => n.title).join(), rooms: t.rooms().map(x => x.room).join(), held: (await t._.db.all('msgs', { from: [room], to: [room, []], keys: true })).length, general: (await O.room('g')).length }; }, broom);
  ok('…and on a member\'s device, once it has verified the admin\'s note: the booking is off the list and its chat is out of the cache; the general chat is untouched', r.bookings === 0 && r.note === 'TEAM-SECRET shoot' && r.rooms === 'g' && r.held === 0 && r.general >= 10, r);
  for (const d of [a, b]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
  return { a, b, tid };
}

/* ============================== d: the outbox, the gate, the lock, leaving and being removed ============================== */
async function outboxGroup(browser, org) {
  // Device c is behind something that passes on only the headers it knows, as the desktop app's local server does
  // today: the server never hears this device's log head. Everything must work all the same.
  let passed = 0;
  const a = await newDevice(browser), b = await newDevice(browser, { pin: true }), c = await newDevice(browser, { setup: ctx => ctx.route(ORGP, route => { const h = { ...route.request().headers() }; if (h['x-org-head'] !== undefined) passed++; delete h['x-org-head']; return route.continue({ headers: h }); }) });
  const { tid } = await startTeam(org, a, 'ada.d@example.com');
  for (const d of [a, b, c]) await d.page.evaluate(recTools);
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, updatedAt: Date.now() }); db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', date: O.today(2), status: 'Confirmed', crew: [], gear: ['g1'], kits: [], updatedAt: Date.now() }); }); await O.settle(); });
  const pushAnswers = []; a.ctx.on('response', async res => { if (/\/push$/.test(new URL(res.url()).pathname)) { try { for (const x of (await res.json()).results || []) pushAnswers.push(x.error || 'ok'); } catch (e) { /* gone */ } } });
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
    const second = O.store.update(db => { db.gear[0].notes = 'never written'; }), words = document.body.textContent.includes('TEAM-SECRET films is read-only. Ask your admin.') && !/subscription has ended/.test(document.body.textContent);
    const quietly = O.store.canChangeQuietly();
    return { first, second, words, quietly, shown: O.get('gear', 'g1').notes, pending: t.pending().n, notSaved: t.notSaved().length, can: O.store.can('edit'), allows: t.allows('export'), cloud: t.allows('cloud'), gate: t.gate({ quiet: true }) };
  });
  ok('a push answered read-only is no refusal of the edit: it stays queued, and nothing goes to Not saved', r.first === true && r.pending === 1 && r.notSaved === 0 && r.shown === 'TEAM-SECRET written as the team turned read-only', r);
  ok('…the team\'s gate is closed: the next update() is refused with the team\'s own sentence, and the store answers read-only for the team', r.second === false && r.words && r.quietly === false && r.can === false && r.gate === false && /read-only/.test(r.allows), r);
  ok('…cloud storage and backups are always refused in a team, with words of their own', /team’s server/.test(r.cloud) && /Download everything/.test(r.cloud), r.cloud);
  await org.hooks({ mayWrite: 'read-only', state: 'readonly' });
  r = await b.page.evaluate(async () => { await O.pullNow(); const t = O.team; return { state: t.billing.state, gate: t.gate({ quiet: true }), ev: O.heard.ev.filter(e => e[0] === 'billing').length }; });
  ok('the billing state the server gives travels with every pull, and is told (billing)', r.state === 'readonly' && r.gate === false && r.ev >= 1, r);
  // §12.7's words, which fit every cause of read-only (unpaid, a trial over, a payment undone): never "its subscription
  // has ended"; the admin is not told to ask the admin (X3a, 6).
  const roA = await a.page.evaluate(async () => { await O.pullNow(); return { state: O.team.billing.state, allows: O.team.allows('export') }; }), roB = await b.page.evaluate(() => O.team.allows('export'));
  ok('…the team\'s gate says so in the same words for every cause: "<team> is read-only. Ask your admin." to a member, "<team> is read-only." to the admin (X3a, 6)', roA.state === 'readonly' && roA.allows === 'TEAM-SECRET films is read-only.' && roB === 'TEAM-SECRET films is read-only. Ask your admin.', [roA, roB]);
  await org.hooks({ reset: true });
  r = await b.page.evaluate(async () => { await O.pullNow(); const left = await O.settle(O.team, 8000); return { left, state: O.team.billing.state, gate: O.team.gate({ quiet: true }), again: O.set('gear', 'g1', { notes: 'TEAM-SECRET written once it could be again' }) }; });
  await even(a, b);
  const seen = await a.page.evaluate(() => O.get('gear', 'g1').notes);
  ok('paid again, the gate opens, what waited is sent, and editing works', r.left === 0 && r.state === 'trial' && r.gate === true && r.again === true && seen === 'TEAM-SECRET written once it could be again', [r, seen]);
  // `sell` (rulings-7, 1): with something on sale (these settings are stand-ins that open nothing), the admin's device
  // on the website is told so by a pull alone and keeps it with the rest of billing; a member's device never is.
  const fake = n => require('crypto').randomBytes(n).toString('hex');
  await org.set({ vars: { ORG_PAYMENT_LINKS: 'base=plink_' + fake(8), ORG_BUY_URL: 'https://buy.example/base', ORG_STRIPE_SECRET_KEY: 'rk_test_' + fake(12), ORG_STRIPE_WEBHOOK_SECRET: 'whsec_' + fake(12) } });
  const sold = async d => d.page.evaluate(async () => { await O.pullNow(); const t = O.team, kept = await t._.db.get('meta', 'billing'); return { sell: t.billing.sell, kept: kept && kept.billing ? kept.billing.sell : null, ids: 'base' in t.billing }; });
  const soldA = await sold(a), soldB = await sold(b);
  await org.set({ vars: { ORG_PAYMENT_LINKS: null, ORG_BUY_URL: null, ORG_STRIPE_SECRET_KEY: null, ORG_STRIPE_WEBHOOK_SECRET: null } });
  const unsold = await a.page.evaluate(async () => { const got = await O.team.lookBilling(); const kept = await O.team._.db.get('meta', 'billing'); return { sell: got.sell, now: O.team.billing.sell, kept: kept.billing.sell }; });
  ok('an admin on the website is told by a pull alone that something is for sale (`sell`), and keeps it with the rest of billing; a member\'s device is told it is not; GET billing (lookBilling) is kept the same way', soldA.sell === true && soldA.kept === true && soldB.sell === false && soldB.kept === false && !soldB.ids && unsold.sell === false && unsold.now === false && unsold.kept === false, [soldA, soldB, unsold]);

  // --- the server cannot be reached though the browser has a network: tried again by itself, with a growing wait ---
  const tries = []; const down = route => { const u = new URL(route.request().url()); if (/\/(push|log)$/.test(u.pathname)) tries.push(Date.now()); return route.abort('connectionrefused'); };
  await b.ctx.route(ORGP, down);
  r = await b.page.evaluate(async () => { O.heard.net = []; O.api.on('offline', () => O.heard.net.push('offline')); O.api.on('online', () => O.heard.net.push('online')); O.set('gear', 'g1', { notes: 'TEAM-SECRET written while the server was away' }); await new Promise(res => setTimeout(res, 8200)); return { pending: O.team.pending().n, notSaved: O.team.notSaved().length, online: O.api.online(), browser: navigator.onLine, heard: O.heard.net.join() }; });
  const gaps = tries.slice(1).map((x, i) => x - tries[i]);
  ok('with the server out of reach an edit waits (it is no failure of the edit), and the device says it is offline though the browser has a network', r.pending === 1 && r.notSaved === 0 && r.online === false && r.browser === true && r.heard === 'offline', r);
  ok('…the outbox tries again by itself after about 2 s and then 5 s', tries.length === 3 && gaps[0] > 1700 && gaps[0] < 3200 && gaps[1] > 4500 && gaps[1] < 6500, [tries.length, gaps]);
  await b.ctx.unroute(ORGP, down);
  r = await b.page.evaluate(async () => { const left = await O.settle(O.team, 20000); return { left, online: O.api.online(), heard: O.heard.net.join() }; });
  ok('…and when the server answers again everything goes, with no event from the browser: the first answer is how the device learns it is back', r.left === 0 && r.online === true && r.heard === 'offline,online', r);

  // --- removed by the admin: believed from the log, said, and the copy stays until the person's own tap ---
  await c.page.evaluate(() => { O.outbox.pause(); O.set('bookings', 'b1', { notes: 'TEAM-SECRET typed just before being removed' }); });
  const nRot = a.requests.length;
  await a.page.evaluate(async mid => { await O.team.admin.remove(mid); await O.settle(); }, jc.mid);
  r = await c.page.evaluate(async () => {
    O.outbox.resume();
    await O.wait(() => O.heard.ev.some(e => e[0] === 'gone'), 10000);
    await new Promise(res => setTimeout(res, 400));
    const t = O.team, gone = O.heard.ev.filter(e => e[0] === 'gone').map(e => e[1].why);
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const upd = O.store.update(db => { db.gear[0].name = 'no'; });
    return { gone, alert: O.heard.ev.filter(e => e[0] === 'alert').length, live: O.live.state(), upd, words: document.body.textContent.includes('You are no longer in TEAM-SECRET films.'), there: await O.idb.exists(), space: !!localStorage.getItem('logi-space'), gear: t.db.gear.length, booking: (O.get('bookings', 'b1') || {}).notes, waiting: O.outbox.list(t).map(i => i.rid + '|' + /typed just before/.test(i.text) + '|' + i.error), role: t.me.role, head: t.head().n, member: t.state.members[t.me.mid].state };
  });
  ok('a removed device learns it from the log (the entries the refusal carries, verified): it says so once, and it is no history alert', r.gone.join() === 'removed' && r.alert === 0 && r.member === 'gone' && r.role === null, r);
  ok('…also where the server never heard this device\'s head (it is then given the log from its first entry, and the device checks it against its own)', passed > 5, passed);
  ok('…it stops syncing, and its gate refuses with words of its own', r.live === 'off' && r.upd === false && r.words, r);
  ok('…the team\'s copy stays on the device as it was, and what was still waiting to be sent is listed with its text, to be copied', r.there === true && r.space === true && r.gear === 1 && r.booking === 'TEAM-SECRET typed just before being removed' && r.waiting.join() === 'booking:b1|true|', r);
  n0 = c.requests.length;
  await c.page.close(); await openPage(c); await c.page.evaluate(recTools);
  r = await c.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await new Promise(res => setTimeout(res, 800)); const t = O.team; return { gone: t._.gone, gear: t.db.gear.length, bookings: t.db.bookings.length, name: t.name, can: O.store.can('gear'), live: O.live.state(), waiting: O.outbox.list(t).length }; });
  ok('after a restart it is still there to be read, still says removed, and asks the server nothing', r.gone === 'removed' && r.gear === 1 && r.bookings === 1 && r.name === 'TEAM-SECRET films' && r.can === true && r.live === 'off' && r.waiting === 1 && c.requests.slice(n0).length === 0, [r, c.requests.slice(n0)]);
  r = await c.page.evaluate(async () => { const mine = localStorage.getItem('logi-db-v1'); await O.space.remove(); return { there: await O.idb.exists(), space: localStorage.getItem('logi-space'), cur: O.space.current() && 'still open', mine: localStorage.getItem('logi-db-v1') === mine, again: await O.space.resume() }; });
  ok('Remove from this device deletes the copy on the person\'s tap, and touches nothing of their own Vdex', r.there === false && r.space === null && r.cur === null && r.mine === true && r.again === null, r);
  r = await a.page.evaluate(async () => { await O.pullNow(); await O.settle(); await O.wait(() => !O.team.state.scopes.bookings.due && !O.team.state.scopes.gear.due && !O.team.state.scopes.team.due, 8000); const s = O.team.state.scopes; return { e: [s.team.e, s.bookings.e, s.gear.e, s.crew.e], due: [s.team.due, s.bookings.due, s.gear.due], members: O.team.members().map(m => m.email).join() }; });
  ok('the keys of every page the removed member held are changed by the next device that holds them, before it writes there', r.e.join() === '2,2,2,1' && r.due.every(d => d === false) && r.members === 'ada.d@example.com,bea.d@example.com', r);
  ok('…and the new keys go out with the entries that change them, for everyone who stays: nobody has to be given one afterwards', !a.requests.slice(nRot).some(q => /^POST .*\/wraps$/.test(q)) && a.requests.slice(nRot).some(q => /^POST .*\/log$/.test(q)), a.requests.slice(nRot));
  await a.page.evaluate(async () => { O.set('gear', 'g1', { name: 'TEAM-SECRET camera, after the keys changed' }); await O.settle(); });
  r = await b.page.evaluate(async () => { const got = await O.wait(async () => { await O.pullNow(); return O.get('gear', 'g1').name === 'TEAM-SECRET camera, after the keys changed'; }, 10000); return { got, keys: Object.keys(O.team._.ring.gear.keys).join() }; });
  ok('…and the members who stay get the new keys and read on', r.got === true && r.keys === '1,2', r);
  ok('…nothing was sent under a key that was due: the server refused none of the admin\'s pushes for its key', pushAnswers.length > 3 && !pushAnswers.includes('epoch'), pushAnswers);

  // --- leaving: held when offline, then sent; the copy goes once the server has taken it ---
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  r = await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); O.h = O.space.leave(); O.h.done.then(() => { O.heard.left = true; }, e => { O.heard.left = O.err(e); }); await new Promise(res => setTimeout(res, 500)); return { left: O.heard.left || null, names: await O.api.held.names(), there: await O.idb.exists(), cur: !!O.space.current() }; });
  ok('Leave team offline is held: nothing is deleted until the server has taken it', r.left === null && r.names.join() === 'leave' && r.there === true && r.cur === true, r);
  await b.page.close(); await openPage(b, { locked: true });
  await b.page.keyboard.type('975310'); await b.page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await b.page.waitForFunction(() => !document.querySelector('.lock'));
  await b.page.evaluate(recTools);
  r = await b.page.evaluate(async () => { O.team = await O.space.resume(); O.heard.why = []; O.team.on('gone', g => O.heard.why.push(g.why)); await new Promise(res => setTimeout(res, 500)); return { names: await O.api.held.names(), there: await O.idb.exists(), gear: O.team.db.gear.length, why: O.heard.why.join() }; });
  ok('…also across a restart: the team opens from its cache, and the leave is still held and taken up again', r.names.join() === 'leave' && r.there === true && r.gear === 1 && r.why === '', r);
  // "Stay in the team" for a leave held from an earlier start: the engine's own leave.cancel()
  r = await b.page.evaluate(async () => { const p0 = await O.space.leave.pending(), stopped = await O.space.leave.cancel(); return { p0, stopped, p1: await O.space.leave.pending(), names: await O.api.held.names(), leaving: O.team._.leaving, cur: !!O.space.current() }; });
  ok('a leave held from an earlier start can be stopped: leave.pending() says it waits, leave.cancel() stops it, and nothing of it stays held', r.p0 === true && r.stopped === true && r.p1 === false && r.names.length === 0 && r.leaving === false && r.cur === true, r);
  await b.ctx.unroute(ORGP);
  r = await b.page.evaluate(async () => { window.dispatchEvent(new Event('online')); await new Promise(res => setTimeout(res, 1500)); await O.pullNow(); return { why: O.heard.why.join(), there: await O.idb.exists(), me: O.team.state.members[O.team.me.mid].state, cur: !!O.space.current() }; });
  ok('…and once the connection is back it is not sent: the member is still in the team, on the server and on this device', r.why === '' && r.there === true && r.me === 'member' && r.cur === true, r);
  // (then left again, offline, as before)
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); O.space.leave(); await new Promise(res => setTimeout(res, 300)); });
  await b.ctx.unroute(ORGP);
  r = await b.page.evaluate(async () => { const mine = localStorage.getItem('logi-db-v1'); window.dispatchEvent(new Event('online')); await O.wait(() => O.heard.why.length > 0, 10000); await O.wait(async () => !(await O.idb.exists()), 5000); return { left: O.heard.why.join(), there: await O.idb.exists(), space: localStorage.getItem('logi-space'), mark: await caches.has('logi-org'), cur: O.space.current() && 'still open', shown: O.store.spaceShown(), mine: localStorage.getItem('logi-db-v1') === mine, names: (await O.api.held.names()).length }; });
  ok('back online the leave goes through by itself, and then logi-team, logi-space and the offline mark are gone and nothing else is touched', r.left === 'left' && r.there === false && r.space === null && r.mark === false && r.cur === null && r.shown === null && r.mine === true && r.names === 0, r);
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
  const socks = []; let refuse = false, mute = false;
  const a = await newDevice(browser, { init: fastTimers, setup: ctx => ctx.routeWebSocket(/\/org\/t\/.*\/live/, ws => { const at = Date.now(); if (refuse) { socks.push({ at, refused: true }); ws.close({ code: 1011, reason: 'refused' }); return; } if (mute) { socks.push({ at, muted: true, ws }); ws.onMessage(() => {}); return; } const server = ws.connectToServer(); const s = { at, ws, server, url: ws.url() }; socks.push(s); }) }), b = await newDevice(browser, { init: fastTimers, ws: false });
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
  let syncs = times(a, /\/sync$/).length; const tBye = Date.now();
  socks[0].ws.send(JSON.stringify({ t: 'bye', code: 'removed' }));
  r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() !== 'socket', 3000); await new Promise(res => setTimeout(res, 600)); const t = O.team; return { gone: t._.gone, ev: O.heard.ev.filter(e => e[0] === 'gone' || e[0] === 'alert').length, gear: t.db.gear.length, there: await O.idb.exists(), member: !!t.me.role, upd: O.set('gear', 'g1', { notes: 'still mine to edit' }) }; });
  ok('a bye frame that says removed makes the device pull, and no more: its own verified log says it is in the team, so it stays in', r.gone === '' && r.ev === 0 && r.gear === 1 && r.there && r.member && r.upd === true && times(a, /\/sync$/).length > syncs, r);
  ok('…and it pulls at once, on the frame, not at the next poll', times(a, /\/sync$/, tBye)[0] - tBye < 450, times(a, /\/sync$/, tBye).map(x => x - tBye));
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

  // --- a socket that opens and is never greeted does not count as up ---
  mute = true; t0 = Date.now(); n0 = socks.length;
  await a.page.evaluate(() => { O.heard.live.length = 0; });
  socks.filter(s => !s.refused && !s.muted).pop().ws.close({ code: 1006, reason: 'dropped' });
  await sleep(9500);
  r = await a.page.evaluate(() => ({ now: O.live.state(), heard: O.heard.live.join() }));
  const muted = socks.slice(n0).filter(s => s.muted).map(s => s.at - t0), pollsMeanwhile = times(a, /\/sync$/, t0).length;
  ok('a socket that connects but is never greeted (no hello) is not counted as up: the device goes on polling, lets go of it after 5 s, and tries another', r.now === 'poll' && !/socket/.test(r.heard) && muted.length >= 2 && muted[1] - muted[0] > 5000 && pollsMeanwhile >= 8, [r, muted, pollsMeanwhile]);
  mute = false;
  r = await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket', 12000));
  ok('…and is up again once a socket is greeted', r === true, r);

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

  // --- hidden, and every reconnect failing: the slow poll is not put off by them ---
  refuse = true; await hide(a.page, true); await sleep(300);
  n0 = socks.length; t0 = Date.now(); socks.filter(s => !s.refused && !s.muted).pop().ws.close({ code: 1006, reason: 'dropped' });
  await sleep(8600);
  const hTries = socks.slice(n0).length, hPolls = times(a, /\/sync$/, t0).map(x => x - t0);
  ok('hidden, with every reconnect failing (after about 1 s, 3 s and 7 s), the slow poll still comes at its own time (every 5 minutes; here 3 s)', hTries === 3 && hPolls.length >= 2 && hPolls.length <= 4 && hPolls[0] > 2200 && hPolls[0] < 4500, [hTries, hPolls]);
  refuse = false; await hide(a.page, false);
  r = await a.page.evaluate(() => O.wait(() => O.live.state() === 'socket', 9000));
  ok('…and in front again, the socket is back', r === true, r);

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

/* ============================== i: ways in, and the recovery key ============================== */
async function waysGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid, secret } = await startTeam(org, a, 'ada.i@example.com');
  for (const d of [a, b]) await d.page.evaluate(recTools);
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', date: O.today(2), status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', desc: 'TEAM-SECRET line', qty: 1, rate: 5 }], updatedAt: 1 }, updatedAt: Date.now() }); db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, updatedAt: Date.now() }); }); await O.settle(); });
  const jb = await joinTeam(org, a, b, 'bea.i@example.com', ['bookings', 'gear']);

  // --- the join link: no team device has to be open, and the server is trusted for nothing ---
  let r = await a.page.evaluate(async () => { const inv = await O.team.admin.invite({ email: 'dan.i@example.com', name: 'TEAM-SECRET dan', pages: ['bookings'], link: true }); await O.settle(); const m = O.team.member(inv.mid); return { inv, m, hash: new URL(inv.link).hash }; });
  const linkMid = r.inv.mid, hash = r.hash;
  ok('an invitation with a join link answers the link (its secret in the fragment, which is never sent) and shows as invited with a link open', /^https:\/\/vdex\.crowmade\.app\/index\.html#team=[A-Za-z0-9_-]{70,}$/.test(r.inv.link) && r.m.state === 'invited' && r.m.link === true && r.m.name === 'TEAM-SECRET dan', r);
  await a.page.close(); await b.page.close();                            // nobody of the team has Vdex open
  const d = await newDevice(browser); await d.page.evaluate(recTools);
  await signIn(org, d, 'dan.i@example.com', 'join');
  r = await d.page.evaluate(async h => { const l = O.keys.readLink(h), bent = new Uint8Array(l.secret); bent[0] ^= 1; const wrong = await O.try(() => O.space.join({ link: { ...l, secret: bent } })); return { wrong, cur: O.space.current() && 'still open', there: !!localStorage.getItem('logi-space') }; }, hash);
  ok('a link whose secret is not the invitation\'s opens nothing: no team, nothing kept', r.wrong.err && r.wrong.err.name === 'KeyError' && r.wrong.err.code === 'open' && r.cur === null && r.there === false, r);
  r = await d.page.evaluate(async h => { O.team = await O.space.join({ link: h }); O.listen(); O.space.show(true); const t = O.team; await O.wait(() => t.db.bookings.length === 1); const first = { role: t.me.role, pages: t.me.pages.join(), title: (O.get('bookings', 'b1') || {}).title, budget: (O.get('bookings', 'b1') || {}).budget, gear: t.db.gear.length, name: t.name, member: t.state.members[t.me.mid].state };
    await O.wait(() => !t.state.scopes.bookings.due && !t.state.scopes.team.due, 8000);
    O.store.upsert('bookings', { id: 'b2', title: 'TEAM-SECRET written by dan', date: O.today(8), status: 'Enquiry', crew: [], gear: [], kits: [] }); const left = await O.settle();
    const s = t.state.scopes; return { first, left, e: [s.team.e, s.bookings.e, s.gear.e], due: [s.team.due, s.bookings.due], keys: Object.keys(t._.ring.bookings.keys).join(), row: [...t._.rows.values()].find(x => x.rid === 'booking:b2').e }; }, hash);
  ok('with the right link the device lets itself in with nobody else open, and has the pages of its invitation at once (no money, no other page)', r.first.role === 'member' && r.first.pages === 'bookings' && r.first.title === 'TEAM-SECRET shoot' && r.first.budget === undefined && r.first.gear === 0 && r.first.name === 'TEAM-SECRET films' && r.first.member === 'member', r.first);
  ok('…a used link\'s keys are changed before the device writes anything: its first record is sealed under the new key', r.left === 0 && r.e.join() === '2,2,1' && r.due.every(x => x === false) && r.keys === '1,2' && r.row === 2, r);
  const e2 = await newDevice(browser);
  await signIn(org, e2, 'dan.i@example.com', 'join');
  r = await e2.page.evaluate(h => O.try(() => O.space.join({ link: h })), hash);
  ok('a link is used once: a second device gets nothing with it', r.err && r.err.name === 'ApiError' && r.err.code === 'not-found', r);
  await e2.ctx.close();
  await openPage(a); await a.page.evaluate(recTools);
  r = await a.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await O.wait(async () => { await O.pullNow(); return O.team.db.bookings.length === 2; }, 10000); const t = O.team; return { n: t.db.bookings.length, title: (O.get('bookings', 'b2') || {}).title, keys: Object.keys(t._.ring.bookings.keys).join(), notice: t.notices().filter(n => n.kind === 'device').map(n => n.via).join() }; });
  ok('a device that was away gets the new key (wrapped for it by the device that changed it), reads what was written, and is told a device joined', r.n === 2 && r.title === 'TEAM-SECRET written by dan' && r.keys === '1,2' && r.notice.split(',').includes('link'), r);

  // --- the admin's own second device is never let in by itself; strict mode; a refusal ---
  const a2 = await newDevice(browser); await a2.page.evaluate(recTools);
  let s2 = await signIn(org, a2, 'ada.i@example.com', 'join');
  r = await a2.page.evaluate(async ([t, m]) => { const first = await O.space.join({ tid: t, mid: m }); return { first, pending: await O.space.join.pending() }; }, [s2.tid, s2.mid]);
  ok('the admin\'s second device signs in to the same team and waits for the admin\'s own tap (strict), kept across a restart as a join that waits', s2.tid === tid && s2.role === 'admin' && r.first === 'strict' && r.pending && r.pending.tid === tid, [s2, r]);
  r = await a.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.team.notices().some(n => n.kind === 'join'); }, 8000); const n = O.team.notices().find(x => x.kind === 'join'), devs = O.team.members()[0].devices.length; await O.team.admin.admit(n.req); return { safety: n.safety, mine: n.mid === O.team.me.mid, devs, after: O.team.members()[0].devices.length, seen: O.team.notices().find(x => x.kind === 'join').seen }; });
  ok('the admin\'s open device shows the request with the new device\'s safety code and does not let it in until admit()', /^(\d{5} ){4}\d{5}$/.test(r.safety) && r.mine && r.devs === 1 && r.after === 2 && r.seen === true, r);
  r = await a2.page.evaluate(async () => { O.team = await O.space.join.wait(); O.listen(); const t = O.team; await O.wait(() => t.db.bookings.length === 2 && (O.get('bookings', 'b1') || {}).budget); return { role: t.me.role, ring: Object.keys(t._.ring).length, budget: ((O.get('bookings', 'b1') || {}).budget || { lines: [{}] }).lines[0].desc, safety: t.me.safety }; });
  ok('…then it opens the team as an admin device, with every key and the money', r.role === 'admin' && r.ring === 9 && r.budget === 'TEAM-SECRET line', r);
  await openPage(b); await b.page.evaluate(recTools); await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await O.wait(() => O.live.state() === 'socket'); });
  await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); });
  const b2 = await newDevice(browser);
  s2 = await signIn(org, b2, 'bea.i@example.com', 'join');
  r = await b2.page.evaluate(async ([t, m]) => { const first = await O.space.join({ tid: t, mid: m }); O.space.join.wait().then(() => { O.heard.in = true; }, e => { O.heard.in = O.err(e); }); return first; }, [s2.tid, s2.mid]);
  await sleep(1500);
  const bSaw = await b.page.evaluate(async () => { await O.pullNow(); return { admit: O.team.state.admit, devs: O.team.members().find(m => m.mid === O.team.me.mid).devices.length, notices: O.team.notices().filter(n => n.kind === 'join' || n.kind === 'gave-keys').length }; });
  ok('in strict mode a member\'s new device waits for the admin: the member\'s own open device does not let it in, and is not asked', r === 'strict' && bSaw.admit === 'strict' && bSaw.devs === 1 && bSaw.notices === 0, [r, bSaw]);
  r = await a.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.team.notices().some(n => n.kind === 'join' && !n.seen); }, 8000); const n = O.team.notices().find(x => x.kind === 'join' && !x.seen); await O.team.admin.refuse(n.did); await O.team.admin.settings({ admit: 'auto' }); return { did: n.did, admit: O.team.state.admit }; });
  const refused = await b2.page.evaluate(async () => { await O.wait(() => O.heard.in, 20000); return { in: O.heard.in, pending: await O.space.join.pending(), cur: O.space.current() && 'still open' }; });
  ok('the admin\'s Refuse ends the wait on the refused device (not invited); it is in no team', r.admit === 'auto' && refused.in && refused.in.code === 'not-invited' && refused.pending === null && refused.cur === null, [r, refused]);
  await b2.ctx.close();
  // A request the log closes (another admin device let it in) is marked seen on every admin device, and leaves what
  // waits there (X3a, 5).
  const refusedDid = r.did;   // (refused through the server only: no entry of the log closes that one)
  await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); });
  const b3 = await newDevice(browser), s3 = await signIn(org, b3, 'bea.i@example.com', 'join');
  await b3.page.evaluate(async ([t, m]) => { O.space.join({ tid: t, mid: m }).catch(() => {}); }, [s3.tid, s3.mid]);
  const a2Had = await a2.page.evaluate(async old => { const it = x => x.kind === 'join' && !x.seen && x.did !== old; const got = await O.wait(async () => { await O.pullNow(); return O.team.notices().some(it); }, 10000); const n = O.team.notices().find(it); return { got: !!got, did: n && n.did, waits: !!n && O.team._.waiting.has(n.did) }; }, refusedDid);
  r = await a.page.evaluate(async did => { await O.wait(async () => { await O.pullNow(); return O.team.notices().some(n => n.kind === 'join' && n.did === did); }, 10000); const n = O.team.notices().find(x => x.kind === 'join' && x.did === did); await O.team.admin.admit(n.req); await O.team.admin.settings({ admit: 'auto' }); return { head: O.team.head().n }; }, a2Had.did);
  const a2After = await a2.page.evaluate(async ([did, head]) => { await O.wait(async () => { await O.pullNow(); return O.team.head().n >= head; }, 10000); const n = O.team.notices().find(x => x.kind === 'join' && x.did === did); const kept = (await O.team._.db.get('meta', 'notices')).find(x => x.id === 'join:' + did); return { seen: n && n.seen, kept: kept && kept.seen, waits: O.team._.waiting.has(did) }; }, [a2Had.did, r.head]);
  ok('a join request let in by another admin device is marked seen here once the log shows it (in the cache too), and no longer waits here (X3a, 5)', a2Had.got && a2Had.waits && a2After.seen === true && a2After.kept === true && a2After.waits === false, [a2Had, a2After]);
  await b3.ctx.close();
  // A request made with a company sign-in is an admin's to answer, though the team lets devices in by itself (B6): the
  // server marks it, and the admin's open Vdex shows it in place of letting it in. (A device of the same address, driven from here.)
  {
    const co = await org.person('bea.i@example.com'); await co.signIn('join');
    const was = (await org.fetch('/_test/token', { method: 'POST', body: { token: co.token } })).body.payload; co.token = (await org.fetch('/_test/token', { method: 'POST', body: { payload: { ...was, via: 'sso', tid, jti: 'company' } } })).body.token;
    const asked = await co.join(tid, s3.mid);
    const saw = await a.page.evaluate(async did => { const it = x => x.kind === 'join' && x.did === did && !x.seen; await O.wait(async () => { await O.pullNow(); return O.team.notices().some(it); }, 8000); return { admit: O.team.state.admit, shown: O.team.notices().some(it), waits: O.team._.waiting.has(did), let: !!O.team.state.seen[did] }; }, co.did);
    ok('a request made with a company sign-in is shown to the admin and let in by no device, in a team that lets devices in by itself', asked.status === 200 && asked.body.state === 'strict' && saw.admit === 'auto' && saw.shown && saw.waits && !saw.let, [asked, saw]);
    await a.page.evaluate(async did => { await O.team.admin.refuse(did); }, co.did);
  }

  // --- an invitation that runs out: any member's device signs lapse, and a link's keys are changed (SEC-07) ---
  r = await a.page.evaluate(async () => { const inv = await O.team.admin.invite({ email: 'eve.i@example.com', pages: ['gear'], link: true }); await O.settle(); return { mid: inv.mid, e: O.team.state.scopes.gear.e }; });
  // Far enough for the invitation (14 days less a minute) to run out, and never so far that the team's trial ends with
  // it: the trial ends at noon UTC on the 15th day after the start (dayAfter), at least 14 days 12 hours on, so a jump
  // of 15 days ran past it whenever the run was in the afternoon (UTC), and the server rightly said read-only.
  const eveMid = r.mid, gearE = r.e, FAR = 14 * 86400e3 + 3600e3;
  await org.skew(FAR);
  await b.page.evaluate(async far => { const real = Date.now.bind(Date); O.realNow = real; Date.now = () => real() + far; await O.pullNow(); await O.outbox.drain(O.team); await O.settle(); }, FAR);
  r = await b.page.evaluate(async mid => { const t = O.team; await O.wait(() => t.state.members[mid].state === 'gone' && !t.state.scopes.gear.due, 10000); const last = (await t._.db.all('log', { reverse: true, limit: 4 })).map(x => x.value.e.op + ':' + (x.value.e.by === t.me.did ? 'me' : 'other')); return { state: t.state.members[mid].state, gear: t.state.scopes.gear.e, due: t.state.scopes.gear.due, last }; }, eveMid);
  ok('once an invitation has run out, a member\'s device (not only the admin\'s) signs lapse by its own clock, and the server\'s clock agrees', r.state === 'gone' && r.last.includes('lapse:me'), r);
  // (whichever device holding the page sees it due first changes the key: this one, or the admin's when its page is quicker)
  ok('…and because the invitation carried a link, the keys of its pages are changed at once', r.gear === gearE + 1 && r.due === false && r.last.some(x => x.startsWith('rotate:')), r);
  await org.skew(0); await b.page.evaluate(() => { Date.now = O.realNow; });
  r = await b.page.evaluate(async () => { O.store.upsert('gear', { id: 'g7', name: 'TEAM-SECRET written after the clocks went back', category: 'Audio', qty: 1 }); return { left: await O.settle(), mine: O.team.db.gear.some(g => g.id === 'g7'), billing: (O.team.billing || {}).state }; });
  await a.page.evaluate(() => O.wait(async () => { await O.pullNow(); return O.team.db.gear.some(g => g.id === 'g7'); }, 10000));
  const got7 = await a.page.evaluate(() => O.team.db.gear.some(g => g.id === 'g7'));
  // …and an entry by a device whose clock is right, now behind the entries before it, is signed one past them and taken
  const ent = await a.page.evaluate(() => O.try(async () => { const x = O.team._, n0 = x.head.n; await O.team.admin.settings({ admit: 'strict' }); await O.team.admin.settings({ admit: 'auto' }); return { n: x.head.n - n0, admit: O.team.state.admit }; }));
  ok('a device whose clock ran ahead does not stall the others: entries and records made after it are still taken', r.left === 0 && r.mine === true && got7 === true && ent.ok && ent.ok.n === 2 && ent.ok.admit === 'auto', [r, got7, ent]);

  // --- the recovery key: a new admin device, every other admin device out, a new key at once ---
  const rdev = await newDevice(browser); await rdev.page.evaluate(recTools);
  s2 = await signIn(org, rdev, 'ada.i@example.com', 'recover');
  r = await rdev.page.evaluate(async ([t, good]) => { const wrong = good.replace(/.$/, good.endsWith('A') ? 'B' : 'A'), bad = await O.try(() => O.space.recover({ tid: t }, wrong)); return { bad, cur: O.space.current() && 'still open', space: localStorage.getItem('logi-space') }; }, [tid, secret]);
  ok('a wrong recovery key opens nothing and admits nothing', r.bad.err && r.bad.err.name === 'KeyError' && r.bad.err.code === 'open' && r.cur === null && r.space === null, r);
  r = await rdev.page.evaluate(async ([t, good]) => {
    O.team = await O.space.recover({ tid: t }, good.toLowerCase()); O.listen(); O.space.show(true); const tm = O.team;
    await O.wait(() => tm.db.bookings.length === 2);
    const first = { role: tm.me.role, devs: tm.members()[0].devices.length, ring: Object.keys(tm._.ring).length, used: tm.state.recovery.used, budget: ((O.get('bookings', 'b1') || {}).budget || { lines: [{}] }).lines[0].desc, bookings: tm.db.bookings.length };
    const blocked = await O.try(() => tm.admin.settings({ admit: 'strict' }));          // nothing but the new recovery key is taken first
    const { secret: fresh } = await tm.admin.newRecovery.draft(), typo = await tm.admin.newRecovery.confirm(fresh.replace(/^..../, 'ZZZZ')), done = await tm.admin.newRecovery.confirm(fresh);
    await O.wait(() => Object.values(tm.state.scopes).every(sc => !sc.due), 15000);
    O.store.upsert('gear', { id: 'g9', name: 'TEAM-SECRET written after the recovery', category: 'Camera', qty: 1 }); const left = await O.settle();
    return { first, blocked, typo, done, fresh: fresh !== good, left, used: tm.state.recovery.used, due: Object.values(tm.state.scopes).filter(sc => sc.due).length, e: tm.state.scopes.gear.e };
  }, [tid, secret]);
  ok('the recovery key, typed in any case, lets a new device in as the admin, with every key and all the data, and every other admin device is out', r.first.role === 'admin' && r.first.devs === 1 && r.first.ring === 9 && r.first.used === true && r.first.budget === 'TEAM-SECRET line' && r.first.bookings === 2, r.first);
  ok('…until a new recovery key is in, nothing else is taken (refused by the device\'s own reducer, never sent)', r.blocked.err && r.blocked.err.name === 'OrgLogError' && r.blocked.err.code === 'recovering', r.blocked);
  ok('…the new key is shown, typed back (a wrong group is named), and only then sent; every page\'s key is then changed', r.typo.ok === false && r.typo.group === 1 && r.done.ok === true && r.fresh && r.used === false && r.due === 0 && r.left === 0, r);
  r = await a.page.evaluate(async () => { await O.wait(() => O.heard.ev.some(e => e[0] === 'gone'), 10000); return { gone: O.heard.ev.filter(e => e[0] === 'gone').map(e => e[1].why).join(), there: await O.idb.exists(), bookings: O.team.db.bookings.length }; });
  const r2 = await a2.page.evaluate(async () => { await O.wait(() => O.heard.ev.some(e => e[0] === 'gone'), 10000); return O.heard.ev.filter(e => e[0] === 'gone').map(e => e[1].why).join(); });
  ok('the admin\'s older devices learn from the log that they are out, and keep their copies until the person removes them', r.gone === 'removed' && r.there === true && r.bookings === 2 && r2 === 'removed', [r, r2]);
  r = await b.page.evaluate(async () => { const got = await O.wait(async () => { await O.pullNow(); return O.team.db.gear.some(g => g.id === 'g9'); }, 12000); return { got, keys: Object.keys(O.team._.ring.gear.keys).length, e: O.team.state.scopes.gear.e }; });
  ok('a member who stays is given the new keys by the recovered device and reads what it writes', r.got === true && r.keys === r.e, r);
  for (const x of [a, b, d, a2, rdev]) ok('no script error on a device', x.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, x.errors);
  for (const x of [a, b, d, a2, rdev]) await x.ctx.close();
}

/* ============================== g: a hostile server ============================== */
// The server's answers to one device, rewritten on their way: fn(body, url) → the body to hand on (or nothing, for as it was).
async function rewrite(d, test, fn) {
  const match = u => u.pathname.startsWith('/org/') && test(u.pathname);
  const h = async route => { let res, body; try { res = await route.fetch(); body = await res.json(); } catch { return route.continue().catch(() => {}); } const out = await fn(body, new URL(route.request().url()), route.request()); const o = out || body; return route.fulfill({ status: o.__status || res.status(), contentType: 'application/json', body: JSON.stringify(o.__status ? o.body : o) }).catch(() => {}); };
  await d.ctx.route(match, h);
  return () => d.ctx.unroute(match, h);
}
async function hostileGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.g@example.com');
  for (const d of [a, b]) { await d.page.evaluate(recTools); await d.page.evaluate(chatTools); }
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, updatedAt: Date.now() }, { id: 'g2', name: 'TEAM-SECRET lens', category: 'Lens', qty: 1, updatedAt: Date.now() }); db.bookings.push({ id: 'b1', title: 'TEAM-SECRET shoot', date: O.today(2), status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', desc: 'TEAM-SECRET real budget', qty: 1, rate: 5 }], updatedAt: 1 }, updatedAt: Date.now() }); db.projectTemplates.push({ id: 't1', name: 'TEAM-SECRET template', updatedAt: Date.now() }); }); await O.settle(); });
  // everything the server ever sends device b is noted here, so that it can be sent again later, or kept back
  const seenRecs = [], keptBack = new Set(), heldRecs = [];
  await rewrite(b, p => p.endsWith('/sync'), body => { for (const r of body.recs || []) seenRecs.push(r); const out = (body.recs || []).filter(r => !keptBack.has(r.k)); for (const r of body.recs || []) if (keptBack.has(r.k)) heldRecs.push(r); return { ...body, recs: out }; });
  const jb = await joinTeam(org, a, b, 'bea.g@example.com', ['bookings', 'gear']);
  for (const d of [a, b]) await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));
  await b.page.evaluate(() => { O.wait(() => O.team.db.gear.length === 2); O.clearAlert = async () => { const x = O.team._; x.gone = ''; x.alert = null; x.stopped = false; x.settings = { ...x.settings }; delete x.settings.alert; await x.db.put('meta', 'settings', x.settings); O.heard.ev.length = 0; O.live.connect(O.team); }; O.alerts = () => O.heard.ev.filter(e => e[0] === 'alert').map(e => e[1].why); O.refusals = () => O.heard.ev.filter(e => e[0] === 'refused').map(e => e[1].why); });
  await b.page.evaluate(() => O.wait(() => O.team.db.gear.length === 2 && O.team.db.projectTemplates.length === 1));
  const intact = () => b.page.evaluate(async () => ({ there: await O.idb.exists(), gear: O.team.db.gear.length, space: !!localStorage.getItem('logi-space') }));

  // --- a record that names team history the server has not shown this device: held, a notice names its signer ---
  let hold = true, undo = await rewrite(b, p => p.endsWith('/sync') || p.endsWith('/log'), (body, u) => (hold ? (u.pathname.endsWith('/sync') ? { ...body, log: [], head: null } : { ...body, entries: [], head: null }) : null));
  const headB = await b.page.evaluate(() => O.team.head().n);
  await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'auto' }); O.set('gear', 'g1', { name: 'TEAM-SECRET camera, named ahead' }); await O.settle(); O.set('gear', 'g2', { name: 'TEAM-SECRET lens, named ahead' }); await O.settle(); });
  let r = await b.page.evaluate(async () => { await O.wait(() => O.refusals().filter(w => w === 'ahead').length >= 2, 8000); const t = O.team, n = t.notices().filter(x => x.kind === 'ahead'); return { head: t.head().n, names: [O.get('gear', 'g1').name, O.get('gear', 'g2').name], notices: n.map(x => x.mid + '|' + x.did), admin: t.state.admin, adminDid: Object.keys(t.state.members[t.state.admin].devices)[0], alerts: O.alerts(), live: O.live.state(), gone: t._.gone }; });
  ok('a record that names a log head above this device\'s, which the server will not show, is never shown', r.head === headB && r.names.join('|') === 'TEAM-SECRET camera|TEAM-SECRET lens', r);
  ok('…it raises a notice that names the signing device and its member, once for that signer though two such records came; never the history alert, and syncing goes on', r.notices.length === 1 && r.notices[0] === r.admin + '|' + r.adminDid && r.alerts.length === 0 && r.gone === '' && r.live !== 'off', r);
  hold = false; await undo();
  r = await b.page.evaluate(async () => { await O.pullNow(); return { head: O.team.head().n, names: [O.get('gear', 'g1').name, O.get('gear', 'g2').name] }; });
  ok('once the server shows the log, the held records are opened like any other', r.head === headB + 1 && r.names.join('|') === 'TEAM-SECRET camera, named ahead|TEAM-SECRET lens, named ahead', r);

  // --- a wrap that was tampered with is refused and reported; a wrap kept back means waiting, never garbage ---
  let bend = 1, refusedPosts = 0; b.ctx.on('request', q => { if (/wraps\/refuse$/.test(new URL(q.url()).pathname)) refusedPosts++; });
  undo = await rewrite(b, p => p.endsWith('/sync'), body => (bend > 0 && (body.wraps || []).length && bend-- ? { ...body, wraps: body.wraps.map(w => ({ ...w, ct: w.ct.slice(0, 60) + (w.ct[60] === 'A' ? 'B' : 'A') + w.ct.slice(61) })) } : null));
  // (the admin's device changes the key: b's outbox waits meanwhile, or b, which holds the page too, may change it first and
  // hold the new key without any wrap, which is what these cases take away: by every sign that is how one run after the shell's merge held it)
  const rotate = async () => { await b.page.evaluate(() => O.outbox.pause()); return rotateNow(); };
  const rotateNow = () => a.page.evaluate(async () => { const e = O.team.state.scopes.gear.e, inv = await O.team.admin.invite({ email: 'tmp' + e + '.g@example.com', pages: ['gear'], link: true, mail: false }); await O.team.admin.uninvite(inv.mid); await O.settle(); await O.wait(() => O.team.state.scopes.gear.e === e + 1 && !O.team.state.scopes.gear.due, 8000); return O.team.state.scopes.gear.e; });
  await b.page.evaluate(() => { O.heard.atRefusal = []; O.team.on('refused', d => { if (d.wrap) O.heard.atRefusal.push(!!(O.team._.ring[d.wrap.s] && O.team._.ring[d.wrap.s].keys[d.wrap.e])); }); });
  const e2 = await rotate();
  await a.page.evaluate(async () => { O.store.upsert('gear', { id: 'g3', name: 'TEAM-SECRET under the second key', category: 'Audio', qty: 1 }); await O.settle(); });
  r = await b.page.evaluate(async e => { await O.wait(() => O.heard.ev.some(x => x[0] === 'refused' && x[1].wrap), 8000); await new Promise(res => setTimeout(res, 300)); return { key: O.heard.atRefusal.some(Boolean), wraps: O.heard.ev.filter(x => x[0] === 'refused' && x[1].wrap).map(x => x[1].why), alerts: O.alerts() }; }, e2);
  ok('a wrap whose bytes were changed is not taken (its signature fails): no key, and the device reports it to the server, signed', r.key === false && r.wraps.length >= 1 && r.wraps.every(w => w === 'sig') && refusedPosts >= 1 && r.alerts.length === 0, [r, refusedPosts]);
  bend = 0; await undo();
  r = await b.page.evaluate(async e => { const got = await O.wait(async () => { await O.pullNow(); return !!O.team._.ring.gear.keys[e] && !!O.get('gear', 'g3'); }, 12000); return { got, name: (O.get('gear', 'g3') || {}).name }; }, e2);
  ok('…the server lists the need again, a device that holds the key wraps it afresh, and the record written under it opens', r.got === true && r.name === 'TEAM-SECRET under the second key', r);
  let keep = true; const kept = [];
  undo = await rewrite(b, p => p.endsWith('/sync'), body => { if (keep) { kept.push(...(body.wraps || [])); return { ...body, wraps: [] }; } return { ...body, wraps: [...kept.splice(0), ...(body.wraps || [])] }; });
  const e3 = await rotate();
  await a.page.evaluate(async () => { O.store.upsert('gear', { id: 'g4', name: 'TEAM-SECRET under the third key', category: 'Audio', qty: 1 }); await O.settle(); });
  r = await b.page.evaluate(async e => { await O.wait(() => O.team.state.scopes.gear.e === e, 8000); await O.pullNow(); const t = O.team, row = [...t._.rows.values()].find(x => x.bad && x.bad.why === 'epoch'); return { key: !!t._.ring.gear.keys[e], g4: !!O.get('gear', 'g4'), waiting: !!row, alerts: O.alerts(), gone: t._.gone, n: t.db.gear.length }; }, e3);
  ok('a key the server keeps back: what is sealed under it waits, sealed and unseen; no alarm, no garbage, and syncing goes on', r.key === false && r.g4 === false && r.waiting === true && r.alerts.length === 0 && r.gone === '' && r.n === 3 && kept.length >= 1, r);
  keep = false;
  r = await b.page.evaluate(async e => { await O.pullNow(); return { key: !!O.team._.ring.gear.keys[e], name: (O.get('gear', 'g4') || {}).name }; }, e3);
  await undo(); await b.page.evaluate(() => O.outbox.resume());
  ok('…and the moment the wrap comes, it opens', r.key === true && r.name === 'TEAM-SECRET under the third key', r);

  // --- a need the server made up: keys are wrapped only for what this device's own log shows ---
  const bDid = await b.page.evaluate(() => O.team.me.did); let wrapPosts = [];
  const seeWraps = q => { if (/\/wraps$/.test(new URL(q.url()).pathname) && q.method() === 'POST') wrapPosts.push(...JSON.parse(q.postData()).wraps.map(w => w.s + '>' + w.to)); }; a.ctx.on('request', seeWraps);
  undo = await rewrite(a, p => p.endsWith('/sync'), body => ({ ...body, needs: [...(body.needs || []), { s: 'money', e: 1, to: bDid }, { s: 'insurance', e: 1, to: bDid }, { s: 'gear', e: 1, to: 'd_' + 'A'.repeat(22) }, { s: 'gear', e: 99, to: bDid }] }));
  r = await a.page.evaluate(async () => { await O.pullNow(); await O.pullNow(); return O.team.notices().filter(n => n.kind === 'gave-keys').length; });
  await undo(); a.ctx.off('request', seeWraps);
  ok('the server lists needs that the log does not show (Money for a member without it, a device nobody admitted, a key that never was): nothing is wrapped for any of them', wrapPosts.length === 0 && r === 1, [wrapPosts, r]);

  // --- an old version served again, and a deleted record brought back: refused ---
  const kOf = rid => b.page.evaluate(x => O.team._.ridKey.get(x), rid);
  const k1 = await kOf('gear:g1'), k2 = await kOf('gear:g2'), old1 = seenRecs.find(x => x.k === k1 && x.ver === 1), old2 = seenRecs.filter(x => x.k === k2).pop();
  await a.page.evaluate(async () => { O.set('gear', 'g1', { name: 'TEAM-SECRET camera, the newest' }); O.store.remove('gear', 'g2'); await O.settle(); });
  await b.page.evaluate(() => O.wait(() => O.get('gear', 'g1').name === 'TEAM-SECRET camera, the newest' && !O.get('gear', 'g2')));
  let replay = [old1, old2]; await b.page.evaluate(() => { O.heard.ev.length = 0; });
  undo = await rewrite(b, p => p.endsWith('/sync'), body => ({ ...body, recs: [...replay.splice(0), ...(body.recs || [])] }));
  r = await b.page.evaluate(async () => { await O.pullNow(); const t = O.team; return { g1: O.get('gear', 'g1').name, g2: O.get('gear', 'g2'), dead: !!t.db.deleted.g2, refusals: O.refusals(), alerts: O.alerts(), ver: [...t._.rows.values()].find(x => x.rid === 'gear:g1').ver }; });
  await undo();
  ok('an older version of a record this device has seen replaced is refused (replay): the newest stays', !!old1 && r.g1 === 'TEAM-SECRET camera, the newest' && r.ver > 1 && r.refusals.filter(w => w === 'replay').length === 2, r);
  ok('…and a record this device saw deleted cannot be brought back by the server', !!old2 && r.g2 === null && r.dead === true && r.alerts.length === 0, r);

  // --- a version this device had never seen, sealed under a key that was replaced before it last had everything ---
  const kx = await a.page.evaluate(async () => O.keys.blindOf(O.team._.ring.gear.blind, 'gear:gx'));
  keptBack.add(kx);
  await a.page.evaluate(async () => { O.store.upsert('gear', { id: 'gx', name: 'TEAM-SECRET delivered late, under an old key', category: 'Grip', qty: 1 }); await O.settle(); });
  const e4 = await rotateNow();
  await b.page.evaluate(async e => { await O.wait(async () => { await O.pullNow(); return !!O.team._.ring.gear.keys[e]; }, 10000); await O.pullNow(); O.heard.ev.length = 0; }, e4);
  keptBack.delete(kx);
  const late = heldRecs.find(x => x.k === kx);
  undo = await rewrite(b, p => p.endsWith('/sync'), body => ({ ...body, recs: [late, ...(body.recs || [])] }));
  r = await b.page.evaluate(async () => { await O.pullNow(); return { gx: O.get('gear', 'gx'), refusals: O.refusals(), alerts: O.alerts(), full: O.team._.full.gear }; });
  await undo();
  ok('once a device has had everything past a change of key, a version it never saw that is sealed under the older key is refused, not shown', !!late && late.e < e4 && r.gx === null && r.refusals.includes('epoch-old') && r.alerts.length === 0 && r.full === e4, r);

  // --- what a member's own device could write and no reader takes ---
  await a.page.evaluate(() => { O.heard.ev.length = 0; });
  r = await b.page.evaluate(async () => {
    const x = O.team._, t = O.team, row = rid => [...x.rows.values()].find(q => q.rid === rid);
    // money in a core record, queued behind the device's own check of what changed
    const bk = O.get('bookings', 'b1'), body = { ...bk, notes: 'TEAM-SECRET a member\'s honest note', budget: { lines: [{ id: 'l9', desc: 'PLANTED budget', qty: 1, rate: 999999 }], updatedAt: 9 } };
    x.local.set('booking:b1', { body, text: x.sync.text('booking', body), base: { ver: row('booking:b1').ver, body: row('booking:b1').body }, at: Date.now() }); await x.run(() => x.out.queue(['booking:b1'])); await O.outbox.drain(t); await O.settle();
    // a kind only the admin may write. The device's own outbox will not send one…
    const tpl = { id: 't1', name: 'PLANTED template', updatedAt: Date.now() };
    x.local.set('tpl:t1', { body: tpl, text: x.sync.text('tpl', tpl), base: { ver: 1, body: row('tpl:t1').body }, at: Date.now() }); await x.run(() => x.out.queue(['tpl:t1'])); await O.outbox.drain(t); await O.settle();
    const own = t.notSaved().map(i => i.rid + ':' + i.error).join(); await t.discard(t.notSaved()[0].id);
    // …so it is sealed and pushed by hand, as a changed Vdex would
    const cur = row('tpl:t1'), sealed = await O.envelope.sealRecord({ tid: t.tid, me: x.me, head: x.head, ring: x.ring, rid: 'tpl:t1', ver: cur.ver + 1, pv: await O.envelope.pvOf(cur.ct), body: tpl, at: Date.now() });
    const pushed = await x.req('push', { body: { items: [{ ...sealed, base: cur.ver }] } });
    return { own, pushed: pushed.results[0].ok === true, vers: [row('booking:b1').ver, cur.ver + 1] };
  });
  ok('a member\'s own Vdex will not send a kind only the admin may write: it goes to Not saved (forbidden)', r.own === 'tpl:t1:forbidden' && r.pushed === true, r);
  const ra = await a.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.get('bookings', 'b1').notes === 'TEAM-SECRET a member\'s honest note'; }, 8000); await O.settle(); const bk = O.get('bookings', 'b1'); return { notes: bk.notes, budget: bk.budget.lines.map(l => l.desc).join(), tpl: O.team.db.projectTemplates.map(t => t.name).join(), refused: O.heard.ev.filter(e => e[0] === 'refused').map(e => (e[1].rid || '') + ':' + e[1].why + ':' + (e[1].detail || '')), ver: [...O.team._.rows.values()].find(q => q.rid === 'tpl:t1').ver }; });
  ok('money a member without the Money key wrote into a booking is dropped by every reader and reported; the booking\'s real budget stands, and so does the member\'s honest change', ra.notes === 'TEAM-SECRET a member\'s honest note' && ra.budget === 'TEAM-SECRET real budget' && ra.refused.includes('booking:b1:shape:budget'), ra);
  ok('a template written by a member is refused by the admin\'s device (the writer may not write that kind), which writes its good version on top', ra.tpl === 'TEAM-SECRET template' && ra.refused.some(x => /^tpl:t1:writer/.test(x)) && ra.ver === r.vers[1] + 1, [ra, r.vers]);
  r = await b.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.team.db.projectTemplates[0].name === 'TEAM-SECRET template'; }, 8000); return O.team.db.projectTemplates.map(t => t.name).join(); });
  ok('…so one bad write does not stand: every device has the good one again', r === 'TEAM-SECRET template', r);

  // --- chat: a deleted message brought back, a message swapped, a message left out ---
  await a.page.evaluate(async () => { O.ids = []; for (const t of ['one', 'two', 'three']) O.ids.push(await O.say('g', 'TEAM-SECRET ' + t)); });
  await b.page.evaluate(() => O.wait(async () => (await O.room('g')).length === 3));
  let first = null; undo = await rewrite(b, p => p.endsWith('/room/g'), body => { first = first || body; return null; });
  await b.page.evaluate(async () => { await O.team._.run(() => O.team._.sync.tail('g')); });
  await undo();
  await a.page.evaluate(async () => { await O.outbox.message(O.team, { room: 'g', id: O.ids[1], gone: true }); await O.settle(); });
  await b.page.evaluate(async () => { await O.wait(async () => (await O.room('g'))[1].gone === true); O.heard.ev.length = 0; });
  undo = await rewrite(b, p => p.endsWith('/room/g'), () => first);                    // the room as it was before the deletion
  r = await b.page.evaluate(async () => { await O.team._.run(() => O.team._.sync.tail('g')); const room = await O.room('g'); return { two: room[1], alerts: O.alerts(), leak: /TEAM-SECRET two/.test(JSON.stringify(room)) }; });
  await undo();
  ok('a deleted message cannot be shown again: the older version is refused, and it stays deleted (SEC-10)', !!first && r.two.gone === true && r.two.text === '' && !r.leak && r.alerts.length === 0, r);
  const swapped = { ...first, msgs: first.msgs.map(m => (m.seq === 1 ? { ...first.msgs.find(q => q.seq === 3), seq: 1 } : m)) };
  undo = await rewrite(b, p => p.endsWith('/room/g'), () => swapped);
  r = await b.page.evaluate(async () => { await O.team._.run(() => O.team._.sync.tail('g')).catch(() => {}); const t = O.team; return { alerts: O.alerts(), gone: t._.gone, live: O.live.state(), room: (await O.room('g')).map(m => m.seq + (m.gone ? 'x' : m.text.slice(12))).join() }; });
  await undo();
  ok('another message served at a place this device holds: the history alert (chain); syncing stops, and what it held is untouched', r.alerts.join() === 'chain' && r.gone === 'alert' && r.live === 'off' && r.room === '1one,2x,3three', r);
  await b.page.evaluate(() => O.clearAlert());
  await a.page.evaluate(async () => { O.ids.push(await O.say('g', 'TEAM-SECRET four')); O.ids.push(await O.say('g', 'TEAM-SECRET five')); });
  // a fresh device of the member sees the room with message 4 left out, though message 5 names it
  const b3 = await newDevice(browser, { ws: false }); await b3.page.evaluate(recTools); await b3.page.evaluate(chatTools);
  const undo3 = await rewrite(b3, p => p.endsWith('/room/g'), body => ({ ...body, msgs: (body.msgs || []).filter(m => m.seq !== 4) }));
  const s3 = await signIn(org, b3, 'bea.g@example.com', 'join'), adaMid = await a.page.evaluate(() => O.team.me.mid);
  r = await b3.page.evaluate(async ([t, m]) => { const j = await O.space.join({ tid: t, mid: m }); O.team = typeof j === 'string' ? await O.space.join.wait() : j; O.listen(); const holes = () => { const c = O.team._.chats.get('g'); return c ? [...c.bad.entries()].filter(([, v]) => v.why === 'hole').map(([k]) => k) : []; }; await O.wait(() => holes().length > 0, 12000); await O.pullNow(); const room = await O.room('g'); return { alerts: O.heard.ev.filter(e => e[0] === 'alert').map(e => e[1].why), gone: O.team._.gone, there: await O.idb.exists(), room: room.map(x => x.seq).join(), holes: holes(), hist: O.team.notices().filter(n => n.kind === 'history').map(n => n.mid), by: O.heard.ev.filter(e => e[0] === 'refused' && e[1].by).length, leak: /TEAM-SECRET five/.test(JSON.stringify(room)) }; }, [s3.tid, s3.mid]);
  ok('a message left out where a later message names it: fetched again, still missing, so the later message is not shown and its place is kept; never the history alert, and the device goes on syncing', r.alerts.length === 0 && r.gone === '' && r.there === true && r.room === '1,2,3' && !r.leak && r.holes.join() === '5', [r, adaMid]);
  ok('…and nobody is named for it: the server numbers the messages, so a place left out is never its next writer\'s doing (no notice, no signer on the refusal)', r.hist.length === 0 && r.by === 0, r);
  await undo3();
  r = await b3.page.evaluate(async () => { await O.team._.run(() => O.team._.sync.tail('g')); const room = await O.room('g'); return { room: room.map(x => x.seq + (x.gone ? 'x' : x.text.slice(12))).join(), alerts: O.heard.ev.filter(e => e[0] === 'alert').length, hist: O.team.notices().filter(n => n.kind === 'history').length }; });
  ok('…and once the server shows the message that was left out, the one that names it opens too', r.room === '1one,2x,3three,4four,5five' && r.alerts === 0 && r.hist === 0, r);
  await b3.ctx.close();

  // --- what only a server can do to records and the log: the history alert, and never a deletion ---
  // two different versions under one number: the next version names the bytes it replaced (pv)
  let fake = true;
  const fakePush = async route => { if (!fake) return route.continue(); const items = JSON.parse(route.request().postData()).items; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: items.map(() => ({ ok: true, c: 1 })) }) }); };
  const isPush = u => u.pathname.endsWith('/push');
  await b.ctx.route(isPush, fakePush);
  // (what is kept back is handed over later, the newest version of each record only, as a server holds them)
  const newest = list => { const by = new Map(); for (const x of list) if (!by.has(x.k) || by.get(x.k).ver < x.ver) by.set(x.k, x); return [...by.values()]; };
  let stall = true; const stalled = []; undo = await rewrite(b, p => p.endsWith('/sync'), body => { if (stall) { stalled.push(...(body.recs || [])); return { ...body, recs: [] }; } return { ...body, recs: newest([...stalled.splice(0), ...(body.recs || [])]) }; });
  await b.page.evaluate(async () => { O.set('gear', 'g3', { notes: 'TEAM-SECRET a version only this device was told is in' }); await O.settle(); });
  fake = false; await b.ctx.unroute(isPush, fakePush);
  await a.page.evaluate(async () => { O.set('gear', 'g3', { notes: 'TEAM-SECRET the version the server really took' }); await O.settle(); });
  stall = false;
  r = await b.page.evaluate(async () => { O.heard.ev.length = 0; await O.pullNow().catch(() => {}); return { alerts: O.alerts(), gone: O.team._.gone, live: O.live.state(), notes: O.get('gear', 'g3').notes, upd: O.store.update(db => { db.gear[0].qty = 5; }), words: document.body.textContent.includes('its history on the server does not match what this device saw') }; });
  ok('the server shows this device another version under the number of the one it holds: the history alert, and the device keeps showing what it held', r.alerts.join() === 'chain' && r.gone === 'alert' && r.notes === 'TEAM-SECRET a version only this device was told is in', r);
  ok('…it stops syncing, and its gate refuses with the alert\'s own sentence', r.live === 'off' && r.upd === false && r.words, r);
  ok('…and deletes nothing', (await intact()).there === true);
  r = await b.page.evaluate(async () => { const res = await O.team.recheck(); O.heard.ev.length = 0; await O.pullNow(); return { res, gone: O.team._.gone, alerts: O.alerts(), notes: O.get('gear', 'g3').notes }; });
  ok('…Check again clears it (the log itself is whole), and the same answer from the server does not raise it a second time: that version is remembered as refused', r.res === true && r.gone === '' && r.alerts.length === 0 && r.notes === 'TEAM-SECRET a version only this device was told is in', r);
  stall = true;
  await a.page.evaluate(async () => { O.set('gear', 'g3', { notes: 'TEAM-SECRET and the one after it' }); await O.settle(); });
  stall = false;
  r = await b.page.evaluate(async () => { O.heard.ev.length = 0; const before = O.team.notices().filter(n => n.kind === 'history').length; await O.pullNow().catch(() => {}); const t = O.team; return { alerts: O.alerts(), gone: t._.gone, live: O.live.state(), notes: O.get('gear', 'g3').notes, why: O.refusals(), hist: t.notices().filter(n => n.kind === 'history').map(n => n.mid).slice(before), admin: t.state.admin }; });
  ok('…and when it is sent only the version after, which names the bytes it replaced (pv) and those are not the bytes this device holds: that is its writer\'s word, so it is refused (chain) with a notice naming the writer, never the alert; the device keeps what it held and goes on syncing', r.alerts.length === 0 && r.gone === '' && r.live !== 'off' && r.why.join() === 'chain' && r.hist.join() === r.admin && r.notes === 'TEAM-SECRET a version only this device was told is in', r);
  await undo();
  // (that record is put right for the rest of this group: the device takes the server's copy afresh)
  await b.page.evaluate(async () => { const x = O.team._, k = x.ridKey.get('gear:g3'); x.rows.delete(k); x.ridKey.delete('gear:g3'); await x.db.del('recs', k); x.cursor = ''; await O.clearAlert(); await O.pullNow(); });
  // a record whose named head is not this device's own entry at that number
  r = await b.page.evaluate(async () => { const x = O.team._, n = x.head.n, real = x.states.get(n); x.states.set(n, Object.freeze({ ...real, head: 'A'.repeat(43) })); O.heard.ev.length = 0; return n; });
  await a.page.evaluate(async () => { O.set('gear', 'g4', { notes: 'TEAM-SECRET names the head' }); await O.settle(); });
  r = await b.page.evaluate(async () => { await O.wait(() => O.refusals().includes('writer'), 8000); const t = O.team, ev = O.heard.ev.filter(e => e[0] === 'refused').map(e => e[1]); return { alerts: O.alerts(), gone: t._.gone, notes: O.get('gear', 'g4').notes, why: O.refusals(), by: ev.map(e => e.by), hist: t.notices().filter(n => n.kind === 'history').map(n => n.mid), admin: t.state.admin, adminDid: Object.keys(t.state.members[t.state.admin].devices)[0], differ: Object.keys(t._.settings.differ || {}) }; });
  ok('a record that names, at a number this device holds, another head than its own entry there: refused (writer), with the signing device named, and not shown; from one member it is a notice and never the history alert', r.alerts.length === 0 && r.gone === '' && r.notes === undefined && r.why.join() === 'writer' && r.by.join() === r.adminDid && r.hist.includes(r.admin) && r.differ.join() === r.admin, r);
  await b.page.evaluate(async () => { const x = O.team._; x.states.clear(); x.states.set(x.state.n, x.state); x.local.clear(); await O.pullNow(); });
  // removed, or ended, with nothing that proves it
  undo = await rewrite(b, p => /\/t\//.test(p), () => ({ __status: 403, body: { error: 'removed' } }));
  r = await b.page.evaluate(async () => { await O.pullNow().catch(() => {}); return { alerts: O.alerts(), gone: O.team._.gone, events: O.heard.ev.filter(e => e[0] === 'gone').length }; });
  await undo();
  ok('"removed" with no entries that show it is not believed: the history alert, never "you are no longer in the team"', r.alerts.join() === 'removed-unproven' && r.gone === 'alert' && r.events === 0, r);
  ok('…and nothing is deleted', (await intact()).there === true && (await intact()).space === true);
  await b.page.evaluate(() => O.clearAlert());
  undo = await rewrite(b, p => /\/t\//.test(p), () => ({ __status: 410, body: { error: 'ended', head: { n: 0, h: 'x' }, log: [], more: false } }));
  r = await b.page.evaluate(async () => { await O.pullNow().catch(() => {}); return { alerts: O.alerts(), events: O.heard.ev.filter(e => e[0] === 'gone').length, gear: O.team.db.gear.length }; });
  await undo();
  ok('"ended" with no entry that ends the team is not believed either: the device keeps its copy (the team may have been deleted for non-payment, which no entry proves)', r.alerts.join() === 'ended-unproven' && r.events === 0 && r.gear >= 3, r);
  await b.page.evaluate(() => O.clearAlert());
  // an entry that does not verify
  undo = await rewrite(b, p => p.endsWith('/sync') || p.endsWith('/log'), (body, u) => { const k = u.pathname.endsWith('/sync') ? 'log' : 'entries'; return (body[k] || []).length ? { ...body, [k]: body[k].map(e => ({ ...e, at: e.at + 1 })) } : null; });
  const headBefore = await b.page.evaluate(() => O.team.head().n);
  await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'auto' }); });
  r = await b.page.evaluate(async n => { await O.pullNow().catch(() => {}); await O.wait(() => O.alerts().length > 0, 5000); const al = O.heard.ev.filter(e => e[0] === 'alert')[0]; return { alerts: O.alerts(), same: O.team.head().n === n, detail: al && al[1].detail }; }, headBefore);
  await undo();
  ok('a log entry that was changed on its way does not verify: it is not taken, and the history alert goes up', r.alerts.join() === 'log' && r.same && r.detail === 'sig', r);
  await b.page.evaluate(async () => { await O.clearAlert(); await O.pullNow(); });
  // another history at this device's own head, and a head that goes down
  undo = await rewrite(b, p => p.endsWith('/sync'), body => ({ ...body, log: [], head: { n: body.head.n, h: 'B'.repeat(43) } }));
  r = await b.page.evaluate(async () => { await O.pullNow().catch(() => {}); return O.alerts(); });
  await undo();
  ok('a server whose head has this device\'s number and another hash shows another history: the history alert (fork)', r.join() === 'fork', r);
  await b.page.evaluate(() => O.clearAlert());
  undo = await rewrite(b, p => p.endsWith('/sync'), body => ({ ...body, log: [], head: { n: body.head.n - 1, h: body.head.h } }));
  r = await b.page.evaluate(async () => { await O.pullNow().catch(() => {}); return { alerts: O.alerts(), head: O.team.head().n }; });
  await undo();
  ok('a server whose head is below this device\'s: its head never goes down, and the history alert goes up (rollback)', r.alerts.join() === 'rollback' && r.head > 0, r);
  // the alert is kept: a restart shows it again, asks the server nothing, and the copy is all there
  const n0 = b.requests.length;
  await b.page.close(); await openPage(b); await b.page.evaluate(recTools);
  r = await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await new Promise(res => setTimeout(res, 700)); const t = O.team; return { gone: t._.gone, why: t._.alert && t._.alert.why, gear: t.db.gear.length, bookings: t.db.bookings.length, live: O.live.state(), gate: t.gate({ quiet: true }), there: await O.idb.exists() }; });
  ok('after a restart the alert still stands: nothing is asked of the server, nothing can be changed, and everything the device held is still there to read', r.gone === 'alert' && r.why === 'rollback' && r.live === 'off' && r.gate === false && r.gear >= 3 && r.bookings === 1 && r.there && b.requests.slice(n0).length === 0, [r, b.requests.slice(n0)]);
  // Nothing is signed for a team this device is out of: under the history alert the engine itself refuses a log
  // operation, with the reason (X3a, 3); the server, which would take it, is never asked.
  const n1 = b.requests.length;
  r = await b.page.evaluate(async () => { const t = O.team, head = t.head().n; const drop = await O.try(() => t.my.drop(t._.me.did)); return { drop, head, after: t.head().n, kept: (await t._.db.all('out')).length }; });
  ok('…and under it the engine refuses a log operation (`alert`) before anything is signed: no request, no entry, the head as it was (X3a, 3)', r.drop.err && r.drop.err.code === 'alert' && r.after === r.head && b.requests.slice(n1).filter(u => /\/log$/.test(String(u))).length === 0, [r, b.requests.slice(n1)]);
  for (const d of [a, b]) ok('no script error on a device', d.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, d.errors);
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
  const twoAsked = []; two.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org/')) twoAsked.push(q.method() + ' ' + u.pathname); });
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
  // A change of the log alone (no record with it) reaches the following tab too: the leader tells it, and it needs no
  // channel of its own to ask (X3a, 2).
  r = await one.evaluate(async () => { const inv = await O.team.admin.invite({ email: 'cy.h@example.com', name: 'TEAM-SECRET cy', pages: ['gear'], mail: false }); return { mid: inv.mid, n: O.team.head().n }; });
  const inv2 = r;
  r = await two.evaluate(async ({ mid, n }) => { const got = await O.wait(() => O.team.head().n === n && !!O.team.members().find(m => m.mid === mid && m.state === 'invited'), 8000); return { got, n: O.team.head().n, logEv: await O.wait(() => O.heard.ev.filter(e => e[0] === 'change' && e[1] && e[1].log).length, 4000) }; }, inv2);
  ok('a change of the log made in the leading tab (an invitation) reaches the following tab by itself: its head and its members follow, and it hears `change` with `log` (X3a, 2)', r.got === true && r.logEv >= 1, [inv2, r]);
  await two.evaluate(() => { O.heard.ev = []; });
  r = await one.evaluate(async mid => { await O.team.admin.uninvite(mid); return O.team.head().n; }, inv2.mid);
  const n2 = r; r = await two.evaluate(async ({ mid, n }) => ({ got: await O.wait(() => O.team.head().n === n && !O.team.members().some(m => m.mid === mid && m.state === 'invited'), 8000), logEv: await O.wait(() => O.heard.ev.filter(e => e[0] === 'change' && e[1] && e[1].log).length, 3000) }), { mid: inv2.mid, n: n2 });
  ok('…and so does taking the invitation back, an entry of the log and nothing else: the following tab is told it is the log that changed (`change` with `log`)', r.got === true && r.logEv >= 1, [n2, r]);
  // --- an edit made in the following tab before it has read what the leading tab holds: only what the person changed
  //     of what they saw is taken over, merged into what the leading tab holds (held there on purpose) ---
  const g1 = async () => { const o = { one: await one.evaluate(() => ({ g1: O.get('gear', 'g1'), cf: O.team.conflicts().filter(x => x.rid === 'gear:g1') })), two: await two.evaluate(() => ({ g1: O.get('gear', 'g1'), cf: O.team.conflicts().filter(x => x.rid === 'gear:g1') })), b: await b.page.evaluate(() => ({ g1: O.get('gear', 'g1'), cf: O.team.conflicts().filter(x => x.rid === 'gear:g1') })) }; return o; };
  const holdTwo = () => two.evaluate(() => { const x = O.team._; O.hHeld = []; O.hOrig = x.bc.onmessage; x.bc.onmessage = e => O.hHeld.push(e); });
  const freeTwo = () => two.evaluate(() => { const x = O.team._; x.bc.onmessage = O.hOrig; for (const e of O.hHeld) O.hOrig(e); });
  const through = async () => { await one.evaluate(async () => { O.outbox.resume(); await O.settle(); }); await b.page.evaluate(async () => { await O.even(); }); await one.evaluate(async () => { await O.even(); }); await two.evaluate(() => new Promise(res => setTimeout(res, 1200))); };
  // 1. the leading tab's own edit waits on the record; the following tab changes another field
  await one.evaluate(() => O.outbox.pause()); await holdTwo();
  await one.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET notes from tab one' }); await O.team._.run(() => {}); });
  await two.evaluate(async () => { O.set('gear', 'g1', { qty: 7 }); O.set('gear', 'g1', { serial: 'TEAM-SECRET serial from tab two' }); await O.team._.run(() => {}); });   // (two edits, handed over as one)
  r = await one.evaluate(async () => { await O.wait(() => { const l = O.team._.local.get('gear:g1'); return l && l.body.serial === 'TEAM-SECRET serial from tab two'; }, 8000); const l = O.team._.local.get('gear:g1'); return l && l.body; });
  await freeTwo(); await through();
  { const e = await g1();
    ok('the leading tab\'s own waiting edit survives the following tab\'s edit of another field, made before it had read it: both are kept, in both tabs and on the other device, and nobody is asked', r && r.notes === 'TEAM-SECRET notes from tab one' && r.qty === 7 && [e.one, e.two, e.b].every(d => d.g1.notes === 'TEAM-SECRET notes from tab one' && d.g1.qty === 7 && d.g1.serial === 'TEAM-SECRET serial from tab two' && d.cf.length === 0), [r, e]); }
  // 2. the leading tab's waiting edit has another device's version merged in, mid-pull, when the following tab edits
  await one.evaluate(() => O.outbox.pause());
  await one.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET notes from tab one, again' }); await O.team._.run(() => {}); });
  await two.evaluate(() => O.wait(() => (O.get('gear', 'g1') || {}).notes === 'TEAM-SECRET notes from tab one, again', 8000));
  await one.evaluate(() => {
    const x = O.team._, db = x.db, put0 = db.put; let open; O.gHold = new Promise(res => { open = res; }); O.gOpen = open; O.gAt = null;
    db.put = async (s, k, val) => { const row = [...x.rows.values()].find(q => q.rid === 'gear:g1'); if (!O.gAt && s === 'meta' && k === 'cursor' && row && row.body && row.body.category === 'TEAM-SECRET category from bea') { const l = x.local.get('gear:g1'); O.gAt = { merged: l && l.body.category }; await O.gHold; } return put0.call(db, s, k, val); };
    O.gDone = () => { db.put = put0; };
  });
  await b.page.evaluate(async () => { O.set('gear', 'g1', { category: 'TEAM-SECRET category from bea' }); await O.settle(); });
  const held = await one.evaluate(() => O.wait(() => O.gAt, 15000));
  await two.evaluate(async () => { O.set('gear', 'g1', { qty: 9 }); await O.team._.run(() => {}); await new Promise(res => setTimeout(res, 300)); });
  await one.evaluate(async () => { O.gOpen(); await O.team._.run(() => {}); O.gDone(); await O.wait(async () => { await O.team._.run(() => {}); const l = O.team._.local.get('gear:g1'); return l && l.body.qty === 9; }, 8000); });
  await through();
  { const e = await g1();
    ok('…and when the leading tab had just merged another device\'s version into its waiting edit: that device\'s change, the leading tab\'s and the following tab\'s are all kept everywhere, and nobody is asked', held && held.merged === 'TEAM-SECRET category from bea' && [e.one, e.two, e.b].every(d => d.g1.category === 'TEAM-SECRET category from bea' && d.g1.notes === 'TEAM-SECRET notes from tab one, again' && d.g1.qty === 9 && d.cf.length === 0), [held, e]); }
  // 3. the same field in both tabs: the later one stands, and the other is offered
  await one.evaluate(() => O.outbox.pause()); await holdTwo();
  await one.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET notes typed in tab one' }); await O.team._.run(() => {}); });
  await two.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET notes typed in tab two' }); await O.team._.run(() => {}); });
  await one.evaluate(() => O.wait(() => { const l = O.team._.local.get('gear:g1'); return l && l.body.notes === 'TEAM-SECRET notes typed in tab two'; }, 8000));
  await freeTwo(); await through();
  { const e = await g1(), cf = e.one.cf.map(x => x.fields.map(f => f.path.join() + '=' + f.mine + '/' + f.theirs).join()).join();
    ok('…the same field typed in both tabs: the later stands everywhere, and the other tab\'s value is offered to use instead', [e.one, e.two, e.b].every(d => d.g1.notes === 'TEAM-SECRET notes typed in tab two') && cf === 'notes=TEAM-SECRET notes typed in tab two/TEAM-SECRET notes typed in tab one', [cf, e]); }
  await one.evaluate(async () => { await O.team.useTheirs('gear:g1', ['notes']); await O.settle(); });
  await through();
  r = await g1();
  ok('…and Use theirs on it works', [r.one, r.two, r.b].every(d => d.g1.notes === 'TEAM-SECRET notes typed in tab one' && d.cf.length === 0), r);
  // 4. the following tab is part-way through reading the cache again (its rows not yet read) when the person edits
  await two.evaluate(() => {
    const x = O.team._, all0 = x.db.all; O.lHold = new Promise(res => { O.lOpen = res; }); O.lAt = null; O.lArmed = true;
    x.db.all = async function (s, o) { if (O.lArmed && s === 'recs') { O.lArmed = false; O.lAt = { shown: O.get('gear', 'g1').category }; await O.lHold; } return all0.call(this, s, o); };
    O.lDone = () => { x.db.all = all0; };
  });
  await b.page.evaluate(async () => { O.set('gear', 'g1', { category: 'TEAM-SECRET category from bea, while tab two reads' }); await O.settle(); });
  const lat = await two.evaluate(async () => {
    const at = await O.wait(() => O.lAt, 15000); if (at) O.set('gear', 'g1', { qty: 11 }); O.lOpen(); await O.team._.run(() => {}); O.lDone();
    const x = O.team._, l = x.local.get('gear:g1'), k = [...x.rows.values()].find(q => q.rid === 'gear:g1');   // (the read is through; nothing handed over yet)
    if (at) Object.assign(at, { page: O.get('gear', 'g1'), base: l && l.base ? l.base.ver : null, held: k && k.ver });
    await O.team._.run(() => {}); return at;
  });
  await through();
  { const e = await g1();
    ok('an edit made in the following tab while it reads the cache again changes only what the person changed: on that tab\'s page at once, on top of the version it now holds; the other device\'s change stays, in both tabs and on that device, and nobody is asked', lat && lat.shown !== 'TEAM-SECRET category from bea, while tab two reads' && lat.page.category === 'TEAM-SECRET category from bea, while tab two reads' && lat.page.qty === 11 && lat.base === lat.held && [e.one, e.two, e.b].every(d => d.g1.category === 'TEAM-SECRET category from bea, while tab two reads' && d.g1.qty === 11 && d.cf.length === 0), [lat, e]); }
  // 5. the following tab edits a record another device has just deleted, before it has read that: asked, as on one device
  await holdTwo();
  await b.page.evaluate(async () => { O.store.remove('gear', 'g2'); await O.settle(); });
  await one.evaluate(() => O.wait(() => { const k = [...O.team._.rows.values()].find(q => q.rid === 'gear:g2'); return k && k.ok && k.body === null; }, 8000));
  await two.evaluate(async () => { O.set('gear', 'g2', { name: 'TEAM-SECRET lens, renamed in tab two' }); await O.team._.run(() => {}); });
  r = await one.evaluate(async () => { await O.wait(() => O.team.notSaved().some(i => i.rid === 'gear:g2'), 8000); await O.settle(); const ns = O.team.notSaved().filter(i => i.rid === 'gear:g2'); return { ns: ns.map(i => i.rid + ':' + i.error), id: ns[0] && ns[0].id, text: ns[0] && ns[0].text, pending: O.team.pending().n }; });
  await freeTwo(); await through();
  { const gone = await b.page.evaluate(() => !O.get('gear', 'g2'));
    ok('…an edit in the following tab of a record another device deleted (taken in by the leading tab, not yet read there) goes to Not saved (deleted) with what was typed, and is not sent', r.ns.join() === 'gear:g2:deleted' && /renamed in tab two/.test(r.text) && r.pending === 0 && gone, [r, gone]); }
  await one.evaluate(async id => { await O.team.discard(id); await O.settle(); }, r.id);
  await through();
  // 6. the following tab deletes a record another device has just changed, before it has read that: deleted, and said
  await one.evaluate(async () => { O.store.upsert('gear', { id: 'g4', name: 'TEAM-SECRET stand', category: 'Grip', qty: 1 }); await O.settle(); });
  await b.page.evaluate(() => O.wait(() => !!O.get('gear', 'g4'), 8000)); await two.evaluate(() => O.wait(() => !!O.get('gear', 'g4'), 8000));
  await holdTwo();
  await b.page.evaluate(async () => { O.set('gear', 'g4', { name: 'TEAM-SECRET stand, renamed by bea' }); await O.settle(); });
  await one.evaluate(() => O.wait(() => (O.get('gear', 'g4') || {}).name === 'TEAM-SECRET stand, renamed by bea', 8000));
  await two.evaluate(async () => { O.store.remove('gear', 'g4'); await O.team._.run(() => {}); });
  await one.evaluate(() => O.wait(() => !O.get('gear', 'g4'), 8000));
  await freeTwo(); await through();
  { const e = { one: await one.evaluate(() => ({ g4: !!O.get('gear', 'g4'), over: O.team.notices().filter(n => n.kind === 'deleted-over' && n.rid === 'gear:g4').length })), two: await two.evaluate(() => !!O.get('gear', 'g4')), b: await b.page.evaluate(() => !!O.get('gear', 'g4')) };
    ok('…a record deleted in the following tab after another device changed it (not yet read there) stays deleted everywhere, and a notice says that device\'s change went with it', !e.one.g4 && !e.two && !e.b && e.one.over === 1, e); }
  // what needs the server's answer in a follower is done by the leader
  r = await two.evaluate(async () => { const n = await O.team.numbers.next('quote'), n2 = await O.team.numbers.next('quote'); await O.team.admin.rename('TEAM-SECRET films, renamed in tab two'); await O.settle(); const bad = await O.try(() => O.team.numbers.set('quote', 0)); return { n, n2, bad }; });
  const reqs2 = a.requests.filter(q => /\/number/.test(q)).length;
  ok('…the following tab itself sent nothing', twoAsked.length === 0, twoAsked);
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
  // (Each tab asks at once whether a start or a join waits in the cache, as the screens do when the team goes: an ask
  // that opened the cache while it was being deleted made it again, empty, and the copy seemed to be still there.
  // X3a, 10.)
  await three.evaluate(async () => { O.team = await O.space.resume(); O.listen(); O.heard.gone = []; O.team.on('gone', g => { O.heard.gone.push(g.why); O.space.join.pending(); O.space.start.pending(); }); });
  r = await two.evaluate(async () => { O.team.on('gone', () => { O.space.join.pending(); O.space.start.pending(); }); await O.space.remove(); await new Promise(res => setTimeout(res, 1500)); return { cur: O.space.current() && 'still open', there: await O.idb.exists(), space: localStorage.getItem('logi-space'), shown: O.store.spaceShown(), mark: await caches.has('logi-org') }; });
  ok('Remove from this device deletes this device\'s copy: the cache, logi-space, the offline mark; the store shows the person\'s own', r.cur === null && r.there === false && r.space === null && r.shown === null && r.mark === false, r);
  r = await three.evaluate(async () => { await O.wait(() => O.heard.gone.length > 0, 5000); return { gone: O.heard.gone, cur: O.space.current() && 'still open', shown: O.store.spaceShown(), tried: await O.try(() => O.team._.db.get('meta', 'head')) }; });
  ok('…and the other tab lets go of the team at once and writes nothing more', r.gone.join() === 'left' && r.cur === null && r.shown === null && r.tried.err && r.tried.err.code === 'gone', r);
  ok('no script error in the second tab', errors2.length === 0, errors2);
  await b.ctx.close(); await a.ctx.close();
}

/* ============================== j: what a member's device cannot do to the others ============================== */
// A device that misbehaves, with the app's own modules: it seals what an honest Vdex never would, with its own keys.
const badTools = () => {
  const id22 = () => O.keys.b64u.enc(crypto.getRandomValues(new Uint8Array(16))).slice(0, 22), WRONG = 'A'.repeat(43);
  // A record: a new one, or the next version of one this device holds. hh: the log's real number with another hash.
  // pv: it names another version before it than the one everyone holds.
  O.badRec = async (list, id, patch, { hh = false, pv = false } = {}) => {
    const x = O.team._, rid = O.proto.LIST_KIND[list] + ':' + id, k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null;
    const item = await O.envelope.sealRecord({ tid: x.tid, me: x.me, head: hh ? { n: x.head.n, h: WRONG } : x.head, ring: x.ring, rid, ver: row ? row.ver + 1 : 1, pv: row ? (pv ? 'A'.repeat(16) : await O.envelope.pvOf(row.ct)) : '', body: { ...(row ? row.body : { id }), ...patch, updatedAt: Date.now() }, at: Date.now() });
    return (await x.req('push', { body: { items: [{ ...item, base: row ? row.ver : 0 }] } })).results[0];
  };
  // A message. hh: as above. after: the message it says it follows.
  O.badMsg = async (room, text, { hh = false, after = null } = {}) => {
    const x = O.team._, c = await x.sync.chat(room), top = Math.max(0, ...c.msgs.keys()), last = top ? c.msgs.get(top) : null, id = id22();
    const m = await O.envelope.sealMessage({ tid: x.tid, me: x.me, head: hh ? { n: x.head.n, h: WRONG } : x.head, ring: x.ring, room, id, ver: 1, after: after || (last ? [last.seq, last.id, last.mid] : [0, '', '']), mid: O.team.me.mid, text, at: Date.now() });
    return { id, seq: (await x.req('msg', { body: { room, id, ver: 1, e: m.e, f: m.f, ct: m.ct, files: [] } })).seq };
  };
  O.alerts = () => O.heard.ev.filter(e => e[0] === 'alert').map(e => e[1].why);
  O.refusals = () => O.heard.ev.filter(e => e[0] === 'refused').map(e => e[1]);
  O.hist = () => O.team.notices().filter(n => n.kind === 'history').map(n => ({ mid: n.mid, did: n.did }));
  // how this device stands: whether it syncs, what it was told, and whether anything forged is shown
  O.stands = async () => { const t = O.team, room = await O.room('g'); return { gone: t._.gone, alerts: O.alerts(), live: O.live.state(), hist: O.hist(), why: [...new Set(O.refusals().map(r => r.why))].sort().join(), by: [...new Set(O.refusals().map(r => r.by).filter(Boolean))], forged: /TEAM-SECRET forged/.test(JSON.stringify(t.db) + JSON.stringify(room)), gear: t.db.gear.map(g => g.id).sort().join(), room: room.map(m => m.text.slice(12)).join('|'), gate: t.gate({ quiet: true }) }; };
};
async function memberGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser), c = await newDevice(browser), c2 = await newDevice(browser), d = await newDevice(browser), all = [a, b, c, c2, d];
  const { tid } = await startTeam(org, a, 'ada.j@example.com');
  for (const p of all) { await p.page.evaluate(recTools); await p.page.evaluate(chatTools); await p.page.evaluate(badTools); }
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { for (const [id, name] of [['g1', 'camera'], ['g2', 'lens'], ['g3', 'tripod']]) db.gear.push({ id, name: 'TEAM-SECRET ' + name, category: 'Camera', qty: 1, updatedAt: Date.now() }); }); await O.settle(); await O.say('g', 'TEAM-SECRET one'); });
  const jb = await joinTeam(org, a, b, 'bea.j@example.com', ['gear']), jc = await joinTeam(org, a, c, 'cal.j@example.com', ['gear']), jd = await joinTeam(org, a, d, 'dee.j@example.com', ['gear']);
  const s2 = await signIn(org, c2, 'cal.j@example.com', 'join');   // the same member's second device
  await c2.page.evaluate(async ([t, m]) => { const j = await O.space.join({ tid: t, mid: m }); O.team = typeof j === 'string' ? await O.space.join.wait() : j; O.listen(); O.space.show(true); await O.settle(); }, [s2.tid, s2.mid]);
  for (const p of all) await p.page.evaluate(() => O.wait(async () => O.live.state() === 'socket' && O.team.db.gear.length === 3 && (await O.room('g')).length === 1));
  await even(...all);
  const dids = {}; for (const [n, p] of [['a', a], ['b', b], ['c', c], ['c2', c2], ['d', d]]) dids[n] = await p.page.evaluate(() => O.team.me.did);
  const honest = [a, b, d], stand = async ps => { const out = []; for (const p of ps) out.push(await p.page.evaluate(() => O.stands())); return out; };

  // --- one member, two devices: everything a signed item can say wrong about history ---
  const adaMid = await a.page.evaluate(() => O.team.me.mid);
  let r = { rec: await c.page.evaluate(() => O.badRec('gear', 'gx1', { name: 'TEAM-SECRET forged item', category: 'Camera', qty: 1 }, { hh: true })), edit: await c.page.evaluate(() => O.badRec('gear', 'g1', { notes: 'TEAM-SECRET forged edit' }, { hh: true })),
    msg: await c2.page.evaluate(() => O.badMsg('g', 'TEAM-SECRET forged message', { hh: true })), pv: await c2.page.evaluate(() => O.badRec('gear', 'g2', { notes: 'TEAM-SECRET forged version' }, { pv: true })) };
  r.after = await c.page.evaluate(m => O.badMsg('g', 'TEAM-SECRET forged place', { after: [1, 'B'.repeat(22), m] }), adaMid);
  ok('(the server takes all of it: it cannot read what a sealed record or message says about history)', r.rec.ok && r.edit.ok && r.pv.ok && r.msg.seq === 2 && r.after.seq === 3, r);
  await even(...honest); await even(...honest);
  let st = await stand(honest);
  ok('one member\'s two devices send a record and a message naming another hash for the log, a record naming another version before it, and a message naming another message before it: no other device raises the history alert, and each goes on syncing', st.every(x => x.gone === '' && x.alerts.length === 0 && x.live === 'socket' && x.gate === true), st);
  ok('…each refuses every one of them (`writer` for the hash, `chain` for the version and the place) and shows none: not the new item, not the edits, not the messages', st.every(x => x.why === 'chain,writer' && !x.forged && x.gear === 'g1,g2,g3' && x.room === 'one'), st);
  ok('…and each raises one notice for it, naming the member and one of that member\'s devices: one a day for a member, however many devices and items', st.every(x => x.hist.length === 1 && x.hist[0].mid === jc.mid && [dids.c, dids.c2].includes(x.hist[0].did) && x.by.length === 2 && x.by.every(id => [dids.c, dids.c2].includes(id))), [st.map(x => [x.hist, x.by]), jc.mid, dids]);
  // what the honest devices do after it is not held up by it: the same records, the same room
  await a.page.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET honest one' }); O.set('gear', 'g2', { notes: 'TEAM-SECRET honest two' }); await O.settle(); await O.say('g', 'TEAM-SECRET two'); });
  await even(...honest);
  await b.page.evaluate(async () => { O.set('gear', 'g2', { location: 'TEAM-SECRET shelf' }); await O.settle(); await O.say('g', 'TEAM-SECRET three'); });
  await even(...honest); await even(...honest);
  st = await stand(honest);
  const g = []; for (const p of honest) g.push(await p.page.evaluate(() => [O.get('gear', 'g1').notes, O.get('gear', 'g2').notes, O.get('gear', 'g2').location, O.team.pending().n, O.team.notSaved().length].join('|')));
  ok('a refused record does not hold its record up: the edits honest devices make after it, on the same records, reach every honest device', g.every(x => x === 'TEAM-SECRET honest one|TEAM-SECRET honest two|TEAM-SECRET shelf|0|0') && (await same(honest, ['gear'])) === true, g);
  ok('…and a refused message does not hold its room up: the messages after it are shown in order on every honest device, with nothing forged among them', st.every(x => x.room === 'one|two|three' && !x.forged && x.alerts.length === 0 && x.hist.length === 1), st);
  r = await b.page.evaluate(async () => { const before = O.refusals().length, n = O.team.notices().length; await O.team._.run(() => O.team._.sync.tail('g')); await O.pullNow(); const c = O.team._.chats.get('g'); return { again: O.refusals().length - before, notices: O.team.notices().length - n, hi: c.hi, seq: c.seq, unread: O.team.rooms().find(x => x.room === 'g').n }; });
  ok('…a refused message is remembered at its place: served again it is not judged or said again, and the room is not fetched over and over for it', r.again === 0 && r.notices === 0 && r.hi === 5 && r.seq === 5, r);
  // the member's own devices run an honest Vdex underneath: they refuse what the other one forged, too
  await even(c, c2); st = await stand([c, c2]);
  ok('(the member\'s own devices, which hold the same log, refuse those items as every device does)', st.every(x => x.gone === '' && !x.forged && x.hist.length === 1), st);

  // another member's item that disagrees about a place in a room, not about the log: its notice, and no step toward the alert
  r = await d.page.evaluate(m => O.badMsg('g', 'TEAM-SECRET forged place by another member', { after: [1, 'B'.repeat(22), m] }), adaMid);
  await even(a, b); await even(a, b);
  st = await stand([a, b]);
  const counted = []; for (const p of [a, b]) counted.push(await p.page.evaluate(() => Object.keys(O.team._.settings.differ || {})));
  ok('a second member whose message names another message before it, and no other hash for the log: refused, with a notice for that member too, and not counted toward the history alert, which is for the log', r.seq === 6 && st.every(x => x.gone === '' && x.alerts.length === 0 && x.live === 'socket' && !x.forged && x.room === 'one|two|three' && x.hist.length === 2 && x.hist.some(h => h.mid === jd.mid)) && counted.every(c => c.join() === jc.mid), [r, st, counted, jc.mid, jd.mid]);

  // --- two members: that is how a split history shown by the server would look, so it is the alert ---
  r = await d.page.evaluate(() => O.badRec('gear', 'gx2', { name: 'TEAM-SECRET forged by another member', category: 'Camera', qty: 1 }, { hh: true }));
  for (const p of [a, b]) await p.page.evaluate(async () => { await O.pullNow().catch(() => {}); await O.wait(() => O.alerts().length > 0, 8000); });
  st = await stand([a, b]);
  ok('when a second member\'s device also names another hash for the log, every device that sees both raises the history alert (fork): it stops syncing, deletes nothing, and its gate refuses', r.ok && st.every(x => x.alerts.join() === 'fork' && x.gone === 'alert' && x.live === 'off' && x.gate === false && x.gear === 'g1,g2,g3' && x.room === 'one|two|three' && !x.forged), st);
  ok('…with a notice for each of the two members', st.every(x => x.hist.length === 2 && x.hist.map(h => h.mid).sort().join() === [jc.mid, jd.mid].sort().join()), st.map(x => x.hist));

  // (deleting the team is no log operation of the outbox, and is refused the same way, before it is signed: X3a, 3)
  const nEnd = a.requests.length;
  r = await a.page.evaluate(async () => ({ end: await O.try(() => O.team.admin.end('123456')), head: O.team.head().n }));
  ok('…and under the alert the admin\'s device signs nothing, not even the deletion of the team: refused (`alert`), and the server is not asked (X3a, 3)', r.end.err && r.end.err.code === 'alert' && !a.requests.slice(nEnd).some(q => /\/end$/.test(q)), [r, a.requests.slice(nEnd)]);
  // --- "Check again": the alert is not for ever ---
  // (asked from a second tab of the admin's browser: the tab that leads does it, paused as it is)
  const two = await a.ctx.newPage(); await two.goto(URL0); await two.waitForSelector('#rolodex .drum-btn'); await two.evaluate(tools);
  r = await two.evaluate(async () => { O.team = await O.space.resume(); const was = { gone: O.team._.gone, leader: O.team._.leader }; const res = await O.try(() => O.team.recheck()); await O.wait(() => O.team._.gone === '', 5000); return { was, res, gone: O.team._.gone, gate: O.team.gate({ quiet: true }) }; });
  await two.close();
  ok('recheck() asks for the whole log again and verifies it against what this device holds: it does, so the alert is cleared, in the tab that asked and in the tab that leads', r.was.gone === 'alert' && r.was.leader === false && r.res.ok === true && r.gone === '' && r.gate === true, r);
  r = await a.page.evaluate(async () => { await O.wait(() => O.live.state() === 'socket', 8000); const x = O.team._; O.heard.ev.length = 0; O.set('gear', 'g3', { notes: 'TEAM-SECRET after the check' }); await O.settle(); return { gone: x.gone, alert: x.alert, kept: (await x.db.get('meta', 'settings')).alert, live: O.live.state(), pending: O.team.pending().n, gear: O.team.db.gear.map(g => g.id).sort().join(), forged: /TEAM-SECRET forged/.test(JSON.stringify(O.team.db)), differ: Object.keys(x.settings.differ).length }; });
  ok('…syncing goes on (the socket is up, an edit is sent), nothing of the alert is kept, and what was refused stays refused', r.gone === '' && r.alert === null && r.kept === undefined && r.live === 'socket' && r.pending === 0 && r.gear === 'g1,g2,g3' && !r.forged && r.differ === 2, r);
  r = await b.page.evaluate(async () => { const res = await O.team.recheck(); await O.wait(() => O.live.state() === 'socket', 8000); O.heard.ev.length = 0; await O.even(); return { res, notes: O.get('gear', 'g3').notes, gone: O.team._.gone }; });
  ok('…on the other member\'s device too: it takes what the admin wrote after the check', r.res === true && r.gone === '' && r.notes === 'TEAM-SECRET after the check', r);
  // the two members who caused it are remembered: more of the same from them does not raise it again
  await c.page.evaluate(() => O.badRec('gear', 'gx3', { name: 'TEAM-SECRET forged again', category: 'Camera', qty: 1 }, { hh: true }));
  await d.page.evaluate(() => O.badMsg('g', 'TEAM-SECRET forged again', { hh: true }));
  await even(a, b); st = await stand([a, b]);
  ok('…the members who caused it are remembered: more such items from them are refused and raise no alert again', st.every(x => x.gone === '' && x.alerts.length === 0 && !x.forged && x.gear === 'g1,g2,g3' && x.hist.length === 2), st);
  // …a further member does. (b's own device runs an honest Vdex underneath: it sees its member's forged item as the admin's does.)
  await b.page.evaluate(() => O.badRec('gear', 'gx4', { name: 'TEAM-SECRET forged by a third member', category: 'Camera', qty: 1 }, { hh: true }));
  for (const p of [a, b]) await p.page.evaluate(async () => { await O.pullNow().catch(() => {}); await O.wait(() => O.alerts().length > 0, 8000); });
  st = await stand([a, b]);
  ok('…a further member\'s device naming another hash raises it again', st.every(x => x.alerts.join() === 'fork' && x.gone === 'alert' && x.hist.length === 3), st);
  // recheck() against a server whose log is not the one this device holds: the alert stays
  let how = 'entry', undo = await rewrite(b, p => p.endsWith('/log'), body => (how === 'entry' ? { ...body, entries: (body.entries || []).map((e, i) => (i === 1 ? { ...e, at: e.at + 1 } : e)) } : how === 'head' ? { ...body, head: { n: body.head.n, h: 'B'.repeat(43) } } : how === 'short' ? { ...body, entries: (body.entries || []).slice(0, 2), more: false } : how === 'extra' && (body.entries || []).length ? { ...body, entries: [...body.entries, { ...body.entries[body.entries.length - 1], n: body.entries[body.entries.length - 1].n + 1, at: body.entries[body.entries.length - 1].at + 1 }], more: false } : null));
  r = { entry: await b.page.evaluate(() => O.team.recheck()) }; how = 'head'; r.head = await b.page.evaluate(() => O.team.recheck()); how = 'short'; r.short = await b.page.evaluate(() => O.team.recheck()); how = 'extra'; r.extra = await b.page.evaluate(() => O.team.recheck());
  r.after = await b.page.evaluate(async () => ({ gone: O.team._.gone, why: O.team._.alert && O.team._.alert.why, live: O.live.state(), there: await O.idb.exists(), gear: O.team.db.gear.length }));
  ok('recheck() with a log that does not verify, a head that is not the end of the log shown, a log that stops below this device\'s head, or one with an entry after the head it names that does not verify: false each time, and the alert stays with everything kept', r.entry === false && r.head === false && r.short === false && r.extra === false && r.after.gone === 'alert' && r.after.why === 'fork' && r.after.live === 'off' && r.after.there && r.after.gear === 3, r);
  how = ''; await undo();
  // (the head this device holds, set to another for the length of one check: the server's log verifies, and does not hold it)
  r = await b.page.evaluate(async () => { const x = O.team._, was = x.head.h; x.head.h = 'B'.repeat(43); try { return { res: await O.team.recheck(), gone: x.gone, why: x.alert && x.alert.why }; } finally { x.head.h = was; } });
  ok('recheck() with a log that verifies from its first entry and does not hold this device\'s own head at its number: false, and the alert stays', r.res === false && r.gone === 'alert' && r.why === 'fork', r);
  r = await b.page.evaluate(async () => { const res = await O.team.recheck(); return { res, gone: O.team._.gone }; });
  await b.page.close(); await openPage(b); for (const tl of [recTools, chatTools, badTools]) await b.page.evaluate(tl);
  r.restart = await b.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await O.wait(() => O.live.state() === 'socket', 8000); return { gone: O.team._.gone, live: O.live.state(), hist: O.hist().length, differ: Object.keys(O.team._.settings.differ || {}).length }; });
  ok('…and with the server\'s own log again it clears; after a restart the device syncs, with its notices and who was counted still there', r.res === true && r.gone === '' && r.restart.gone === '' && r.restart.live === 'socket' && r.restart.hist === 3 && r.restart.differ === 3, r);
  await a.page.evaluate(() => O.team.recheck());
  // Who was counted and has left the team counts no more. With the three members who were counted taken out, a
  // further member naming another hash for the log is that member's notice, not the alert: one member never raises it alone.
  for (const m of [jb.mid, jc.mid, jd.mid]) await a.page.evaluate(mid => O.team.admin.remove(mid), m);
  const e = await newDevice(browser), je = await joinTeam(org, a, e, 'eve.j@example.com', ['gear']);
  for (const tl of [recTools, chatTools, badTools]) await e.page.evaluate(tl);
  await e.page.evaluate(() => O.wait(() => O.team.db.gear.length === 3));
  r = { rec: await e.page.evaluate(() => O.badRec('gear', 'gx5', { name: 'TEAM-SECRET forged by a new member', category: 'Camera', qty: 1 }, { hh: true })) };
  r.a = await a.page.evaluate(async m => { await O.pullNow().catch(() => {}); await O.wait(() => O.hist().some(h => h.mid === m), 8000); const x = O.team._; return { gone: x.gone, live: O.live.state(), seen: O.hist().some(h => h.mid === m), counted: Object.keys(x.settings.differ || {}).length, gear: O.team.db.gear.map(g => g.id).sort().join() }; }, je.mid);
  ok('a member who was counted toward the alert and has left counts no more: with those members taken out, one further member naming another hash for the log is refused with its notice and raises no alert', r.rec.ok && r.a.gone === '' && r.a.live === 'socket' && r.a.seen && r.a.counted === 4 && r.a.gear === 'g1,g2,g3', r);
  return { a, b, c, c2, d, e, jb, jc, jd, dids, tid, stand };
}

/* ===== k: a room's cache and a page nothing verifies; a new key that nobody was given ===== */
async function keysGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser);
  const { tid } = await startTeam(org, a, 'ada.k@example.com');
  for (const p of [a, b]) { await p.page.evaluate(recTools); await p.page.evaluate(chatTools); await p.page.evaluate(badTools); }
  await a.page.evaluate(async () => { O.space.show(true); O.store.update(db => { db.gear.push({ id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, updatedAt: Date.now() }); }); await O.settle(); for (let i = 1; i <= 5; i++) await O.say('g', 'TEAM-SECRET m' + i); });
  await joinTeam(org, a, b, 'bea.k@example.com', ['gear']);
  for (const p of [a, b]) await p.page.evaluate(() => O.wait(async () => O.live.state() === 'socket' && O.team.db.gear.length === 1 && (await O.room('g')).length >= 5));
  await even(a, b);
  const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };

  // --- the cache of a room, and a newest page that does not join it ---
  // What b holds of the general chat: the messages shown, the rows kept, the part it holds, the anchor.
  const heldB = () => b.page.evaluate(async () => { const x = O.team._, c = x.chats.get('g'), rows = (await x.db.all('msgs', { from: ['g', 0], to: ['g', Number.MAX_SAFE_INTEGER] })).filter(r => r.value.ok).length; return { room: (await O.room('g')).map(m => [m.seq, m.id, m.text.slice(12)]), rows, lo: c.lo, hi: c.hi, anchor: c.anchor || null, alerts: O.alerts(), gone: x.gone }; });
  const was = await heldB(), top = was.hi, topId = was.room[was.room.length - 1][1];
  // The server says the room went on by a hundred, and shows a newest page far above what b holds: b's own messages
  // again under other numbers, and one that is nobody's. Nothing in it verifies.
  let shown = 0;
  let undo1 = await rewrite(b, p => p.endsWith('/sync'), body => { for (const r of body.rooms || []) if (r.room === 'g') r.seq += 100; return body; });
  let undo2 = await rewrite(b, p => p.endsWith('/room/g'), (body, url) => { if (url.searchParams.get('before') || !(body.msgs || []).length) return body; shown++; return { ...body, msgs: [...body.msgs.map(m => ({ ...m, seq: m.seq + 100 })), { ...body.msgs[0], seq: top + 150, id: 'Z'.repeat(22) }] }; });
  await b.page.evaluate(async () => { await O.pullNow(); await O.settle(); });
  const kept = await heldB();
  await undo1(); await undo2();
  ok('a newest page far above what a device holds, of which nothing verifies, changes nothing: every message it held is still held and shown, and it goes on syncing', was.room.length >= 5 && was.rows === was.room.length && shown >= 1 && JSON.stringify(kept.room) === JSON.stringify(was.room) && kept.rows === was.rows && kept.lo === was.lo && kept.hi === was.hi && !kept.anchor && !kept.gone && !kept.alerts.length, JSON.stringify([shown, was.rows, kept.rows, kept.lo, kept.hi, kept.room.length, kept.alerts]).slice(0, 300));
  // The room really goes on by more than a page while b is away: 60 messages. Back, b is shown the newest 50, which
  // do not join what it holds. They verify: what it held before them is let go, and the last of it is kept as an anchor.
  await b.page.evaluate(() => O.live.close());
  await a.page.evaluate(async () => { for (let i = 1; i <= 60; i++) await O.say('g', 'TEAM-SECRET n' + i); });
  // First the server shows that newest page with another message beside its last, at the same number. The messages
  // before it verify, and then the history alert is raised: syncing stops, and what was held is not let go (§7.6).
  undo1 = await rewrite(b, p => p.endsWith('/room/g'), (body, url) => { if (url.searchParams.get('before') || !(body.msgs || []).length) return body; const last = body.msgs.reduce((m, n) => (n.seq > m.seq ? n : m)); return { ...body, msgs: [...body.msgs, { ...last, id: 'Y'.repeat(22) }] }; });
  const stopped = await b.page.evaluate(async () => { await O.pullNow().catch(() => {}); const x = O.team._, c = x.chats.get('g'), rows = (await x.db.all('msgs', { from: ['g', 0], to: ['g', Number.MAX_SAFE_INTEGER] })).filter(r => r.value.ok).map(r => [r.value.seq, r.value.id]); return { rows, msgs: [...c.msgs.values()].map(m => [m.seq, m.id]), lo: c.lo, hi: c.hi, anchor: c.anchor || null, alerts: O.alerts(), gone: x.gone }; });
  await undo1();
  const keptAll = was.room.every(([seq, id]) => stopped.rows.some(r => r[0] === seq && r[1] === id) && stopped.msgs.some(m => m[0] === seq && m[1] === id));
  ok('a newest page whose messages verify and then show another message at a place it holds raises the history alert, and lets go of nothing that was held: every message and row is still there, its part of the room as it was, no anchor', stopped.gone === 'alert' && stopped.alerts.join() === 'chain' && keptAll && stopped.rows.length > was.rows && stopped.lo === was.lo && stopped.hi === was.hi && !stopped.anchor, JSON.stringify([stopped.gone, stopped.alerts, keptAll, stopped.rows.length, stopped.lo, stopped.hi, stopped.anchor]));
  const cleared = await b.page.evaluate(async () => { const ok = await O.team.recheck(); O.live.close(); O.heard.ev.length = 0; return ok; });
  ok('…and once the log is checked again, syncing goes on', cleared === true, cleared);
  await b.page.evaluate(async () => { await O.pullNow(); await O.settle(); O.live.connect(O.team); await O.wait(() => O.live.state() === 'socket'); });
  const moved = await heldB();
  ok('when the room has really gone on by more than a page, the newest page verifies: what was held before it is let go, and the last message held is kept as an anchor (its number and id)', moved.room.length === 50 && moved.rows === 50 && moved.lo === top + 11 && moved.hi === top + 60 && moved.room[0][2] === 'n11' && moved.room[49][2] === 'n60' && !!moved.anchor && moved.anchor.seq === top && moved.anchor.id === topId && !moved.gone && !moved.alerts.length, JSON.stringify([moved.room.length, moved.rows, moved.lo, moved.hi, moved.anchor, top, topId]));
  // Going back, the server shows another message where the anchor is: the two at and below that place, swapped.
  undo1 = await rewrite(b, p => p.endsWith('/room/g'), (body, url) => { if (!url.searchParams.get('before')) return body; const at = n => (body.msgs || []).find(m => m.seq === n); const x = at(top), y = at(top - 1); if (!x || !y) return body; return { ...body, msgs: body.msgs.map(m => (m.seq === top ? { ...y, seq: top } : m.seq === top - 1 ? { ...x, seq: top - 1 } : m)) }; });
  const swapped = await b.page.evaluate(async before => { const room = await O.room('g', { before }); return { at: room.map(m => m.seq), alerts: O.alerts(), gone: O.team._.gone }; }, top + 11);
  await undo1();
  ok('…another message at the anchor\'s place, in a page fetched later, is the history alert: what was let go cannot be swapped behind the device\'s back', swapped.alerts.join() === 'chain' && swapped.gone === 'alert' && !swapped.at.includes(top), JSON.stringify(swapped));
  const back = await b.page.evaluate(async before => { const ok = await O.team.recheck(); const room = await O.room('g', { before }); return { ok, room: room.map(m => [m.seq, m.id, m.text.slice(12)]), gone: O.team._.gone, live: await O.wait(() => O.live.state() === 'socket'), chain: O.refusals().filter(r => r.room === 'g' && (r.why === 'chain' || r.why === 'hole')).length }; }, top + 11);
  ok('…and with the server\'s own page (after the log was checked again) the messages before join what is held, the first of them naming the anchor as the message before it: nothing is refused for its place and no alert is raised', back.ok === true && !back.gone && back.live === true && back.room.some(m => m[0] === top + 1 && m[2] === 'n1') && back.room[back.room.length - 1][0] === top + 10 && back.room[back.room.length - 1][2] === 'n10' && back.chain === 0, JSON.stringify(back).slice(0, 300));
  await even(a, b);

  // --- a new key that nobody was given ---
  // mal: a member with two devices (neither is a browser: they are driven by hand).
  const inv = await a.page.evaluate(() => O.team.admin.invite({ email: 'mal.k@example.com', name: 'TEAM-SECRET mal', pages: ['gear'] }));
  const { keys, log } = org.K, devs = [];
  for (let i = 0; i < 2; i++) { const p = await org.person('mal.k@example.com'); await p.signIn('join'); await p.join(tid, inv.mid); await until(async () => (await p.joined()).body.state === 'admitted'); await until(async () => { await p.sync(); return !!p.ring.gear && !!p.ring.gear.keys[p.state.scopes.gear.e] && !!p.ring.team; }); devs.push(p); }
  const [mal, mal2] = devs;
  await even(a, b); await mal.sync();
  const e0 = mal.state.scopes.gear.e, dids = { a: await a.page.evaluate(() => O.team.me.did), b: await b.page.evaluate(() => O.team.me.did) };
  // what each device tells the server about a wrap it would not take
  const told = { a: [], b: [] };
  for (const [n, p] of [['a', a], ['b', b]]) await p.ctx.route(u => u.pathname.endsWith('/wraps/refuse'), route => { try { const r = route.request().postDataJSON(); told[n].push({ s: r.s, e: r.e, by: r.by, why: r.why }); } catch (e) { /* not JSON */ } return route.continue(); });
  // mal takes its own second device out, which makes its scopes due, and in the same request changes Equipment's key:
  // a wrap for every holder, as the server asks, but only its own holds the key. The admin's device is given another
  // key, the member's the right key with another blind key, the recovery key another key.
  const drop = await log.append(mal.state, mal.dev, 'drop', { did: mal2.did }, org.now()), st1 = await log.reduce(mal.state, drop);
  const fresh = keys.newScope().key, rot = await log.append(st1, mal.dev, 'rotate', { s: 'gear', e: e0 + 1, kc: await keys.kcOf(fresh, mal.ring.gear.blind) }, org.now() + 1), st2 = await log.reduce(st1, rot);
  const holders = log.holders(st2, 'gear'), wraps = [];
  for (const to of holders) wraps.push(await keys.wrap({ tid, s: 'gear', e: e0 + 1, key: to === mal.did || to === dids.b ? fresh : keys.newScope().key, blind: to === dids.b ? keys.newScope().blind : mal.ring.gear.blind, to, toDh: log.recipient(st2, to).dh, by: mal.dev }));
  const posted = await mal.api('POST', '/t/' + tid + '/log', { prev: mal.state.head, entries: [drop, rot], wraps });
  await a.page.evaluate(async e => { await O.wait(async () => { await O.pullNow(); await O.settle(); return O.team.state.scopes.gear.e >= e + 2 && !O.team.state.scopes.gear.due; }, 15000); }, e0);
  await even(a, b); await even(a, b);
  const seenA = await a.page.evaluate(() => ({ e: O.team.state.scopes.gear.e, due: O.team.state.scopes.gear.due, has: Object.keys(O.team._.ring.gear.keys).map(Number), lost: O.team.notices().filter(n => n.kind === 'lost-key').map(n => ({ s: n.s, e: n.e, did: n.did, mid: n.mid })), gone: O.team._.gone }));
  ok('a member\'s device changes a key and gives it to nobody else (a wrap for every holder, none that opens to the key): the server cannot tell and takes it', posted.status === 200 && holders.includes(dids.a) && holders.includes(dids.b) && holders.includes('recovery') && !holders.includes(mal2.did), JSON.stringify([posted.status, posted.body.error, holders.length]));
  ok('…the admin\'s device, given no wrap that opens, makes the next key itself, once, with a wrap for every holder, and raises a notice naming the device that made the key it could not open', seenA.e === e0 + 2 && seenA.due === false && seenA.has.includes(e0 + 2) && !seenA.has.includes(e0 + 1) && JSON.stringify(seenA.lost) === JSON.stringify([{ s: 'gear', e: e0 + 1, did: mal.did, mid: inv.mid }]) && !seenA.gone, JSON.stringify(seenA));
  ok('…each device reported the wrap it was given, against the device that sent it: a wrong key and a right key with another blind key alike (`kc`)', told.a.some(r => r.s === 'gear' && r.e === e0 + 1 && r.by === mal.did && r.why === 'kc') && told.b.some(r => r.s === 'gear' && r.e === e0 + 1 && r.by === mal.did && r.why === 'kc') && [...told.a, ...told.b].every(r => r.by === mal.did), JSON.stringify(told));
  // everyone can write Equipment again: the member's edit reaches the admin, the admin's the member, and mal's device has the new key too
  await b.page.evaluate(async () => { O.set('gear', 'g1', { notes: 'TEAM-SECRET written with the next key' }); await O.settle(); });
  await even(a, b);
  await a.page.evaluate(async () => { O.set('gear', 'g1', { serial: 'TEAM-SECRET 77' }); await O.settle(); });
  await even(a, b); await mal.sync();
  const after = { a: await a.page.evaluate(() => ({ g: O.get('gear', 'g1'), e: O.team.state.scopes.gear.e, pending: O.team.pending().n })), b: await b.page.evaluate(() => ({ g: O.get('gear', 'g1'), has: Object.keys(O.team._.ring.gear.keys).map(Number), lost: O.team.notices().filter(n => n.kind === 'lost-key').length, pending: O.team.pending().n, gone: O.team._.gone })) };
  ok('…and everyone writes there again: the member\'s edit reaches the admin and the admin\'s the member, under the new key, which every holder has (the member\'s device raised nothing and changed no key)', after.a.g.notes === 'TEAM-SECRET written with the next key' && after.b.g.serial === 'TEAM-SECRET 77' && after.a.e === e0 + 2 && after.b.has.includes(e0 + 2) && !after.b.has.includes(e0 + 1) && after.b.lost === 0 && !after.a.pending && !after.b.pending && !after.b.gone && !!mal.ring.gear.keys[e0 + 2], JSON.stringify([after.a.g.notes, after.b.g.serial, after.a.e, after.b.has, after.b.lost, Object.keys(mal.ring.gear.keys)]));
  // A device of the admin's let in after that key was made does not hold it at first: it is given it as a need, by
  // any holder. Holding older keys of the scope and not yet the newest is not "a key nobody was given": it changes no
  // key and blames nobody. (Shown here by taking the newest key out of its memory before a whole pull.)
  const a2 = await newDevice(browser); await a2.page.evaluate(recTools);
  const s2 = await signIn(org, a2, 'ada.k@example.com', 'join');
  await a2.page.evaluate(([t, m]) => O.space.join({ tid: t, mid: m }), [s2.tid, s2.mid]);
  await a.page.evaluate(async () => { await O.wait(async () => { await O.pullNow(); return O.team.notices().some(n => n.kind === 'join' && !n.seen); }, 8000); await O.team.admin.admit(O.team.notices().find(n => n.kind === 'join' && !n.seen).req); await O.settle(); });
  const late = await a2.page.evaluate(async e => {
    O.team = await O.space.join.wait(); O.listen(); const t = O.team, x = t._;
    await O.wait(async () => { await O.pullNow(); return !!x.ring.gear && !!x.ring.gear.keys[e] && !!x.ring.gear.keys[e - 2]; }, 10000);
    const had = Object.keys(x.ring.gear.keys).map(Number), key = x.ring.gear.keys[e];
    delete x.ring.gear.keys[e];
    await O.pullNow(); await O.settle();
    const out = { role: t.me.role, had, e: t.state.scopes.gear.e, lost: t.notices().filter(n => n.kind === 'lost-key').length, gone: x.gone };
    x.ring.gear.keys[e] = key;
    return out;
  }, e0 + 2);
  await even(a, b);
  const still = await a.page.evaluate(() => ({ e: O.team.state.scopes.gear.e, lost: O.team.notices().filter(n => n.kind === 'lost-key').length }));
  ok('a device of the admin\'s that was let in after a key was made, and does not hold it yet, changes no key and blames nobody: it is given the key as a need', late.role === 'admin' && late.had.includes(e0 + 2) && late.had.includes(e0) && late.e === e0 + 2 && late.lost === 0 && !late.gone && still.e === e0 + 2 && still.lost === 1, JSON.stringify([late, still]));
  // A new key the server will not take from this device does not hold up what else it has to send: taking mal out
  // makes Equipment and the team's own page due, the admin's device is refused each new key it makes, and its
  // booking (another page) still goes. (The other devices wait meanwhile, so that only this one changes the keys.)
  for (const p of [b, a2]) await p.page.evaluate(() => O.outbox.pause());
  let refusedKeys = 0;
  const noKey = route => { const body = route.request().postData() || ''; if (route.request().method() !== 'POST' || !/"op":"rotate"/.test(body)) return route.continue(); refusedKeys++; return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'bad-wrap', why: 'missing' }) }); };
  const isLog = u => u.pathname.startsWith('/org/') && u.pathname.endsWith('/log');
  await a.ctx.route(isLog, noKey);
  const held = await a.page.evaluate(async m => {
    await O.team.admin.remove(m);
    O.store.update(db => { db.bookings.push({ id: 'kb1', title: 'TEAM-SECRET shoot while a key waits', date: O.today(2), status: 'Confirmed', crew: [], gear: [], kits: [], updatedAt: Date.now() }); });
    const left = await O.settle(O.team, 8000), t = O.team;
    return { left, notSaved: t.notSaved().length, due: ['gear', 'team'].filter(s => t.state.scopes[s].due), sent: (t._.rows.get(t._.ridKey.get('booking:kb1')) || {}).ver || 0 };
  }, inv.mid);
  await a.ctx.unroute(isLog, noKey);
  ok('a new key the server refuses does not hold up the rest: the scopes stay due, and a record of another page is sent all the same', refusedKeys >= 1 && held.due.join() === 'gear,team' && held.left === 0 && held.notSaved === 0 && held.sent === 1, JSON.stringify([refusedKeys, held]));
  await a.page.evaluate(async () => { await O.outbox.drain(O.team); await O.settle(); });
  for (const p of [b, a2]) await p.page.evaluate(() => O.outbox.resume());
  await even(a, a2);
  // --- a page drawn before another device's change to a booking's money part, edited in that instant (admin only:
  //     the money part has a key of its own, and only an admin's devices hold it) (rulings-7, 13) ---
  // The other admin device's pull is held just after it took in the new money part, before its page is drawn again;
  // the person then changes another money field of what the page shows. Only that field is their edit. Twice: when
  // the page showed no money part at all, and when it showed an older one.
  await a2.page.evaluate(() => O.space.show(true));                                  // (the team's database is the one the page edits)
  const moneyGap = async (budget, quote) => {
    await a2.page.evaluate(want => {
      const x = O.team._, db = x.db, put0 = db.put; let open; O.gapHold = new Promise(res => { open = res; }); O.gapOpen = open; O.gapAt = null;
      db.put = async (s, k, val) => { const row = [...x.rows.values()].find(r => r.rid === 'bmoney:kb1'); if (!O.gapAt && s === 'meta' && k === 'cursor' && row && row.body && JSON.stringify(row.body.budget || null).includes(want)) { O.gapAt = { shown: ((O.get('bookings', 'kb1') || {}).budget || { lines: [{}] }).lines[0].desc || null }; await O.gapHold; } return put0.call(db, s, k, val); };
      O.gapDone = () => { db.put = put0; };
    }, budget);
    await a.page.evaluate(async v => { O.set('bookings', 'kb1', { budget: { lines: [{ desc: v, qty: 1, rate: 1200 }], updatedAt: Date.now() } }); await O.settle(); }, budget);
    const r = await a2.page.evaluate(async q => {
      const reached = await O.wait(() => O.gapAt, 15000);
      try { if (reached) { O.set('bookings', 'kb1', { quote: { number: 'Q-7', notes: q } }); reached.drawn = (O.get('bookings', 'kb1').budget || { lines: [{}] }).lines[0].desc || null; } }   // the person types into the booking as the page shows it
      finally { O.gapOpen(); }
      await O.team._.run(() => {}); O.gapDone(); await O.settle(); return reached;
    }, quote);
    await even(a, a2); await even(a, a2);
    const ends = []; for (const d of [a, a2]) ends.push(await d.page.evaluate(() => { const k = O.get('bookings', 'kb1'); return [((k.budget || { lines: [{}] }).lines[0] || {}).desc || null, (k.quote || {}).notes || null, O.team.conflicts().filter(c => /kb1/.test(c.rid)).length, O.team.pending().n]; }));
    return { r, ends, kept: ends.every(e => e[0] === budget && e[1] === quote && e[2] === 0 && e[3] === 0) };
  };
  let mg = await moneyGap('TEAM-SECRET budget from ada', 'TEAM-SECRET quote from the other admin device, in the gap');
  const bSees = await b.page.evaluate(() => (O.team.db.bookings || []).length);
  ok('an edit to a booking\'s money made while an admin device\'s page did not yet show the money part the other admin device had just given it keeps both: the other device\'s budget stays, on both devices (on the page at once), and nobody is asked; a member holds none of it (rulings-7, 13)', mg.r && mg.r.shown === null && mg.r.drawn === 'TEAM-SECRET budget from ada' && mg.kept && bSees === 0, JSON.stringify([mg, bSees]));
  mg = await moneyGap('TEAM-SECRET budget from ada, changed', 'TEAM-SECRET quote from the other admin device, in the gap again');
  ok('…and the same when the page showed an older money part: the newer budget stays, with the quote typed in the instant', mg.r && mg.r.shown === 'TEAM-SECRET budget from ada' && mg.r.drawn === 'TEAM-SECRET budget from ada, changed' && mg.kept, JSON.stringify(mg));
  // --- a version served while this device did not yet hold the older key it was sealed with, and taken once that key
  //     came: the whole pull in between marked the scope as had in full, and a version it had NOT seen under an older
  //     key is refused after that (`epoch-old`); one it was served before is not (rulings-7, 12) ---
  const old = await b.page.evaluate(() => {
    const x = O.team._, k = [...x.rows.keys()].find(k => { const w = x.rows.get(k); return w.ok && w.s === 'gear' && w.rid && w.rid.startsWith('gear:') && w.e < x.state.scopes.gear.e && x.ring.gear.keys[w.e]; });
    if (!k) return null;
    const row = x.rows.get(k); O.oldRec = { k, rid: row.rid, e: row.e, key: x.ring.gear.keys[row.e], refused: [] }; O.team.on('refused', f => O.oldRec.refused.push(f.why));
    // (as on a device let in after that key was made, before it was given it: it has had no whole pull yet)
    delete x.ring.gear.keys[row.e]; x.rows.delete(k); x.ridKey.delete(row.rid); delete x.floors[k]; delete x.full.gear; x.cursor = '';
    return row.e;
  });
  const keepWrap = await rewrite(b, p => p.endsWith('/sync'), body => { body.wraps = (body.wraps || []).filter(w => !(w.s === 'gear' && w.e === old)); return body; });
  const held12 = old === null ? null : await b.page.evaluate(async () => { const x = O.team._; await O.pullNow(); const w = x.rows.get(O.oldRec.k) || {}; return { why: w.bad ? w.bad.why : null, ok: !!w.ok, full: x.full.gear, e1: O.oldRec.e, has: !!x.ring.gear.keys[O.oldRec.e] }; });
  await keepWrap();
  r = old === null ? { none: true } : await b.page.evaluate(async () => {
    const x = O.team._; x.ring.gear.keys[O.oldRec.e] = O.oldRec.key;                    // the older key comes (as a wrap that opens puts it)
    await O.pullNow(); await O.settle();
    const after = x.rows.get(O.oldRec.k) || {};
    return { has: !!x.ring.gear.keys[O.oldRec.e], ok: !!after.ok, bad: after.bad ? after.bad.why : null, refused: O.oldRec.refused, shown: !!O.get('gear', O.oldRec.rid.slice(5)), pending: O.team.pending().n, notSaved: O.team.notSaved().length };
  });
  r.held = held12;
  ok('a version this device was served before it held the older key it is sealed with is opened when that key comes, although a whole pull came in between: never refused as an old key\'s (rulings-7, 12)', !r.none && r.held.why === 'epoch' && !r.held.ok && !r.held.has && r.held.full > r.held.e1 && r.has && r.ok && r.bad === null && !r.refused.length && r.shown && r.pending === 0 && r.notSaved === 0, JSON.stringify(r));
  return { a, b, a2 };
}

/* ===== l: an archived booking's room; one member's refused messages on top of a room; a key that has not come yet ===== */
async function laterGroup(browser, org) {
  const a = await newDevice(browser), b = await newDevice(browser), c = await newDevice(browser);
  await startTeam(org, a, 'ada.l@example.com');
  for (const p of [a, b, c]) { await p.page.evaluate(recTools); await p.page.evaluate(chatTools); await p.page.evaluate(badTools); }
  await a.page.evaluate(async () => { O.space.show(true); for (const id of ['b1', 'b2', 'b3']) O.store.upsert('bookings', { id, title: 'TEAM-SECRET old shoot ' + id, date: O.today(-400), status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); await O.say('g', 'TEAM-SECRET first'); });
  const jb = await joinTeam(org, a, b, 'mal.l@example.com', ['bookings']);
  await joinTeam(org, a, c, 'cy.l@example.com', ['bookings']);
  const rooms = await a.page.evaluate(async () => { const out = []; for (const id of ['b1', 'b2', 'b3']) { const room = 'b.' + O.team._.ridKey.get('booking:' + id); for (const t of ['one', 'two', 'three']) await O.say(room, 'TEAM-SECRET ' + t); out.push(room); } return out; });
  for (const p of [a, b, c]) await p.page.evaluate(async rs => { await O.wait(async () => O.live.state() === 'socket' && (await O.room('g')).length === 1 && (await O.room(rs[0])).length === 3 && (await O.room(rs[1])).length === 3 && (await O.room(rs[2])).length === 3, 15000); }, rooms);
  await even(a, b, c);
  const OFF = u => u.pathname.startsWith('/org/'), off = r => r.abort('internetdisconnected');
  const away = async () => { await c.page.evaluate(() => O.live.close()); await c.ctx.route(OFF, off); }, home = () => c.ctx.unroute(OFF, off);

  // --- an archived booking's room: nothing more is written there, and a device that was away drops it ---
  await away();
  await a.page.evaluate(async () => { await O.team.admin.archive('b1', { how: 'device', size: 10, where: 'TEAM-SECRET here', v: await O.vOf('b1') }); await O.settle(); });
  let r = await b.page.evaluate(async room => { await O.wait(async () => { await O.pullNow(); return O.team.archived().length === 1; }, 8000); const shown = O.team.rooms().map(z => z.room), sent = []; for (let i = 0; i < 4; i++) sent.push(await O.try(() => O.badMsg(room, 'TEAM-SECRET late ' + i))); return { sent, rooms: shown }; }, rooms[0]);
  ok('a member writes into an archived booking\'s room, as a screen that has not caught up would: the server takes nothing there (404), so the room is never numbered again from 1', r.sent.every(x => x.err && x.err.code === 'not-found') && !r.rooms.includes(rooms[0]), r);
  await home();
  r = await c.page.evaluate(async room => { for (let i = 0; i < 3; i++) await O.pullNow().catch(() => {}); const x = O.team._; return { gone: x.gone, alerts: O.alerts(), archived: O.team.archived().length, held: x.chats.has(room), rows: (await x.db.all('msgs', { from: [room], to: [room, []], keys: true })).length, rooms: O.team.rooms().map(z => z.room), general: (await O.room('g')).length }; }, rooms[0]);
  ok('…a device that was away while the booking was archived comes back syncing, with no alert, and the booking\'s chat gone from it', r.gone === '' && r.alerts.length === 0 && r.archived === 1 && !r.held && r.rows === 0 && !r.rooms.includes(rooms[0]) && r.general === 1, r);
  // A server that still shows an archived booking's room, with other messages at the places this device held: the
  // device asks it nothing about that room, by a pull or by a frame, and holds nothing of it again.
  await away();
  await a.page.evaluate(async () => { await O.team.admin.archive('b2', { how: 'device', size: 10, where: 'TEAM-SECRET here', v: await O.vOf('b2') }); await O.settle(); });
  await home();
  let asked = 0;
  const fake = { msgs: [3, 2, 1].map(seq => ({ seq, id: 'Z'.repeat(21) + seq, ver: 1, mid: jb.mid, e: 1, f: 0, at: 1, ct: 'AAAA' })), more: false };
  const undo1 = await rewrite(c, p => p.endsWith('/sync'), body => ({ ...body, rooms: [...(body.rooms || []).filter(z => z.room !== rooms[1]), { room: rooms[1], seq: 9, read: 0, n: 9 }] }));
  const undo2 = await rewrite(c, p => p.endsWith('/room/' + rooms[1]), () => { asked++; return { __status: 200, body: fake }; });
  r = await c.page.evaluate(async room => { await O.pullNow().catch(() => {}); await O.pullNow().catch(() => {}); const x = O.team._; return { gone: x.gone, alerts: O.alerts(), archived: O.team.archived().length, held: x.chats.has(room), rows: (await x.db.all('msgs', { from: [room], to: [room, []], keys: true })).length }; }, rooms[1]);
  ok('a server that still lists an archived booking\'s room after the device has the note of its archive: the device does not fetch it, drops what it held of it, and raises nothing', asked === 0 && r.gone === '' && r.alerts.length === 0 && r.archived === 2 && !r.held && r.rows === 0, [asked, r]);
  r = await c.page.evaluate(async ([room, mid]) => { const x = O.team._; await x.sync.frame({ t: 'msg', room, seq: 10, id: 'Z'.repeat(22), ver: 1, mid, e: 1, f: 0, at: 1, ct: 'AAAA' }); await x.sync.frame({ t: 'msg', room, seq: 1, id: 'Y'.repeat(22), ver: 1, mid, e: 1, f: 0, at: 1, ct: 'AAAA' }); return { gone: x.gone, alerts: O.alerts(), held: x.chats.has(room) }; }, [rooms[1], jb.mid]);
  ok('…nor for a frame of a message in that room', asked === 0 && r.gone === '' && r.alerts.length === 0 && !r.held, [asked, r]);
  r = await c.page.evaluate(async room => { const x = O.team._; let tail; try { tail = (await x.run(() => x.sync.tail(room))).length; } catch (e) { tail = 'error ' + (e.code || e.message); } const list = (await O.room(room)).length; return { tail, list, gone: x.gone, alerts: O.alerts(), held: x.chats.has(room), rows: (await x.db.all('msgs', { from: [room], to: [room, []], keys: true })).length, rooms: O.team.rooms().map(z => z.room) }; }, rooms[1]);
  ok('…nor when a thread open on it asks for its newest page (as chat does when it opens, or after a poll) or reads it: nothing is asked, held or listed', asked === 0 && r.tail === 0 && r.list === 0 && r.gone === '' && r.alerts.length === 0 && !r.held && r.rows === 0 && !r.rooms.includes(rooms[1]), [asked, r]);
  await undo1(); await undo2();
  // The pull that brings the note of an archive is cut short by the history alert (here the server shows another message
  // at a place this device holds in the general chat). Once the log is checked again, the next pull brings no new
  // record: the archived booking's room goes all the same, and nothing of it is asked for.
  await away();
  await a.page.evaluate(async () => { await O.team.admin.archive('b3', { how: 'device', size: 10, where: 'TEAM-SECRET here', v: await O.vOf('b3') }); await O.settle(); });
  await home();
  asked = 0;
  const undo3 = await rewrite(c, p => p.endsWith('/sync'), body => ({ ...body, rooms: (body.rooms || []).map(z => (z.room === 'g' ? { ...z, seq: z.seq + 1 } : z)) }));
  const undo4 = await rewrite(c, p => p.endsWith('/room/g'), body => ({ ...body, msgs: (body.msgs || []).map(m => (m.seq === 1 ? { ...m, id: 'Y'.repeat(22) } : m)) }));
  const undo5 = await rewrite(c, p => p.endsWith('/room/' + rooms[2]), body => { asked++; return body; });
  r = { cut: await c.page.evaluate(async () => { await O.pullNow().catch(() => {}); return { gone: O.team._.gone, alerts: O.alerts(), archived: O.team.archived().length }; }) };
  await undo3(); await undo4();
  r.after = await c.page.evaluate(async room => { const ok = await O.team.recheck(); await O.pullNow(); const x = O.team._; return { ok, gone: x.gone, held: x.chats.has(room), rows: (await x.db.all('msgs', { from: [room], to: [room, []], keys: true })).length, rooms: O.team.rooms().map(z => z.room) }; }, rooms[2]);
  await undo5();
  ok('a pull that took the note of an archive and was then cut short by the history alert: once the log is checked again, the booking\'s room goes at the next pull, though it brings no new record, and nothing of it is asked for', r.cut.gone === 'alert' && r.cut.alerts.join() === 'chain' && r.after.ok === true && r.after.gone === '' && !r.after.held && r.after.rows === 0 && !r.after.rooms.includes(rooms[2]) && asked === 0, [asked, r]);
  await c.page.evaluate(() => { O.heard.ev.length = 0; O.live.connect(O.team); return O.wait(() => O.live.state() === 'socket'); });

  // --- one member's refused messages on top of a room hide nothing honest from a device that was away ---
  await away();
  await a.page.evaluate(async () => { await O.say('g', 'TEAM-SECRET honest while c was away'); });
  await b.page.evaluate(async () => { await O.pullNow(); for (let i = 0; i < 50; i++) await O.badMsg('g', 'TEAM-SECRET forged ' + i, { hh: true }); });
  await home();
  let fetched = 0; const count = route => { if (new URL(route.request().url()).pathname.endsWith('/room/g')) fetched++; return route.continue(); };
  await c.ctx.route(u => u.pathname.endsWith('/room/g'), count);
  r = await c.page.evaluate(async () => { await O.pullNow().catch(() => {}); const ch = O.team._.chats.get('g'); return { room: (await O.room('g')).map(m => m.text.slice(12)), lo: ch.lo, hi: ch.hi, seq: ch.seq, gone: O.team._.gone, alerts: O.alerts(), hist: O.hist() }; });
  await c.page.evaluate(() => O.pullNow().catch(() => {}));   // (the next pull takes the refused page again, joined now, and counts their places)
  const first = fetched;
  const later = await c.page.evaluate(async () => { for (let i = 0; i < 2; i++) await O.pullNow().catch(() => {}); const ch = O.team._.chats.get('g'); return { room: (await O.room('g')).map(m => m.text.slice(12)), hi: ch.hi, seq: ch.seq }; });
  await c.ctx.unroute(u => u.pathname.endsWith('/room/g'), count);
  ok('a device away while the admin wrote once and one member then wrote 50 messages that are refused: back, it shows the admin\'s message (the part below the refused page is fetched), with one notice naming that member and no alert', r.room.join('|') === 'first|honest while c was away' && r.gone === '' && r.alerts.length === 0 && r.hist.length === 1 && r.hist[0].mid === jb.mid, r);
  ok('…and the refused messages are remembered in their places, so the room is not fetched again at every pull', later.room.join('|') === 'first|honest while c was away' && later.hi === later.seq && later.seq === r.seq && fetched === first, [first, fetched, later]);
  // More than a page of honest messages below the refused ones: the page below them does not join what is held either.
  // It verifies, so it is taken as the newest part held (what was held before it is let go, as for any newest page
  // that verifies), and the honest messages below it are there when the room is read back.
  await away();
  await a.page.evaluate(async () => { for (let i = 1; i <= 60; i++) await O.say('g', 'TEAM-SECRET n' + i); });
  await b.page.evaluate(async () => { await O.pullNow(); for (let i = 0; i < 50; i++) await O.badMsg('g', 'TEAM-SECRET forged again ' + i, { hh: true }); });
  await home();
  r = await c.page.evaluate(async () => { await O.pullNow().catch(() => {}); const top = await O.room('g'), older = top.length ? await O.room('g', { before: top[0].seq }) : []; return { top: top.map(m => m.text.slice(12)), older: older.map(m => m.text.slice(12)), alerts: O.alerts(), gone: O.team._.gone }; });
  const nn = (from, to) => Array.from({ length: to - from + 1 }, (v, i) => 'n' + (from + i)).join('|');
  ok('…and with more than a page of honest messages below the refused ones, the newest of them are shown, and the ones before them are there when the room is read back', r.top.join('|') === nn(11, 60) && r.older.join('|').endsWith(nn(1, 10)) && r.alerts.length === 0 && r.gone === '', JSON.stringify(r).slice(0, 400));
  for (const p of [a, b, c]) { ok('no script error on a device', p.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, p.errors); await p.ctx.close(); }

  // --- a device that has the newer keys of a page and not yet the oldest ---
  // Admitted, a device is given the newest 50 keys at once and the rest as needs, later. Messages under a key it does
  // not hold yet wait sealed in their places; the message after them is not judged against a place it cannot open.
  const p = await newDevice(browser), q = await newDevice(browser);
  await startTeam(org, p, 'ada.l2@example.com');
  for (const d of [p, q]) { await d.page.evaluate(recTools); await d.page.evaluate(chatTools); await d.page.evaluate(badTools); }
  // (50 changes of key that are not due, in one day: the limit is set to just that here, LIMITS.rotatesPerDay, so the
  // spec does not lean on the real one, and the next change below is past it at once)
  await org.set({ limits: { rotatesPerDay: 50 } });
  const made = await p.page.evaluate(async () => {
    O.space.show(true); const x = O.team._;
    const turn = async () => { const e = O.team.state.scopes.team.e; await x.run(() => x.out.rekey('team', e)); await O.settle(); };
    await O.say('g', 'TEAM-SECRET m1'); await O.say('g', 'TEAM-SECRET m2'); await turn();
    await O.say('g', 'TEAM-SECRET m3'); await O.say('g', 'TEAM-SECRET m4');
    for (let i = 0; i < 49; i++) await turn();
    return { e: O.team.state.scopes.team.e };
  });
  await p.page.evaluate(() => O.live.close());
  const inv = await p.page.evaluate(() => O.team.admin.invite({ email: 'bea.l2@example.com', name: 'TEAM-SECRET bea', pages: ['gear'] }));
  const s = await signIn(org, q, 'bea.l2@example.com', 'join'), i2 = s.invitations.find(z => z.mid === inv.mid) || {};
  await q.page.evaluate(async ([tid, mid]) => { O.joinP = (async () => { const j = await O.space.join({ tid, mid }); O.team = typeof j === 'string' ? await O.space.join.wait() : j; O.listen(); O.space.show(true); return true; })(); O.joinP.catch(e => { O.joinErr = String(e); }); }, [i2.tid, i2.mid]);
  await p.page.evaluate(async mid => { await O.wait(async () => { await O.pullNow(); const m = O.team.state.members[mid]; return !!m && Object.keys(m.devices).length > 0; }, 15000); await O.settle(); }, inv.mid);   // the admin's device lets it in on a pull, and pulls no more for now
  r = await q.page.evaluate(async () => {
    await O.joinP; await O.settle(); await O.pullNow(); const x = O.team._;
    const room = (await O.room('g')).map(m => m.text.slice(12)), c = x.chats.get('g');
    return { err: O.joinErr || '', keys: Object.keys(x.ring.team.keys).map(Number), room, lo: c.lo, hi: c.hi, hist: O.hist(), by: O.refusals().filter(e => e.by).length, alerts: O.alerts(), gone: x.gone };
  });
  ok('(the device was given the newest 50 keys of the team\'s page and not the oldest)', made.e === 51 && !r.keys.includes(1) && r.keys.includes(2) && r.keys.includes(51), [made, r.keys.length, r.err]);
  ok('a device that does not hold the key of the messages before a change of key yet: the message after the change, which names one of them, is shown, and nobody is named for anything; the places of those it cannot open yet count as held', r.room.join('|') === 'm3|m4' && r.hist.length === 0 && r.by === 0 && r.alerts.length === 0 && r.gone === '' && r.lo === 1 && r.hi === 4, r);
  // (the device restarts meanwhile: what waits for a key is remembered in the cache)
  await q.page.evaluate(() => localStorage.setItem('logi-team-open', '["chat"]'));   // (the General card's group on the Team page is open, so its thread is drawn: see below)
  await q.page.close(); await openPage(q); for (const tl of [recTools, chatTools, badTools]) await q.page.evaluate(tl);
  await q.page.evaluate(async () => { O.team = await O.space.resume(); O.listen(); await O.room('g'); });
  await p.page.evaluate(async () => { await O.pullNow(); await O.pullNow(); });
  r = await q.page.evaluate(async () => { await O.pullNow(); await O.pullNow(); const x = O.team._; return { has1: !!x.ring.team.keys[1], room: (await O.room('g')).map(m => m.text.slice(12)), hist: O.hist(), alerts: O.alerts() }; });
  ok('…and once the missing key comes, the messages that waited for it open in their places, with no new message in the room', r.has1 && r.room.join('|') === 'm1|m2|m3|m4' && r.hist.length === 0 && r.alerts.length === 0, r);
  // A message that waits sealed at the top of the room counts as held in its place: the room is not fetched at every pull for it.
  // (The Team page's General card is a thread: a count above the newest message it can show is checked once against the
  // room's newest page, chat.js fresh(). It hears of m5 by the socket's frame or by the pull, whichever comes first, and
  // asks then, on its own time: that one check is not a pull's, so it is waited for, through the device's x.tail, before
  // the pulls are counted.)
  let roomAsks = 0; const countRoom = route => { roomAsks++; return route.continue(); }, isRoom = u => u.pathname.endsWith('/room/g');
  const e51 = await q.page.evaluate(() => { const x = O.team._, e = O.team.state.scopes.team.e; O.held51 = x.ring.team.keys[e]; delete x.ring.team.keys[e]; const t0 = x.tail; O.tails = { t0, asked: [], busy: 0 }; x.tail = async room => { O.tails.asked.push(room); O.tails.busy++; try { return await t0(room); } finally { O.tails.busy--; } }; return e; });
  await p.page.evaluate(() => O.say('g', 'TEAM-SECRET m5'));
  const checked = await q.page.evaluate(async () => { await O.pullNow(); const c = O.team._.chats.get('g'); return O.wait(() => c.hi === 5 && c.sealed.has(5) && O.tails.asked.includes('g') && !O.tails.busy, 8000); });
  await q.ctx.route(isRoom, countRoom);
  r = await q.page.evaluate(async () => { await O.pullNow(); await O.pullNow(); await O.pullNow(); const c = O.team._.chats.get('g'); return { hi: c.hi, seq: c.seq, sealed: [...c.sealed.keys()], thread: O.tails.asked.filter(z => z === 'g').length }; });
  await q.ctx.unroute(isRoom, countRoom);
  await q.page.evaluate(e => { O.team._.tail = O.tails.t0; O.team._.ring.team.keys[e] = O.held51; }, e51);
  ok('…and a message that waits for its key at the top of the room counts as held in its place: the room is not fetched again at every pull for it', checked && roomAsks === 0 && r.hi === 5 && r.seq === 5 && r.sealed.join() === '5' && r.thread === 1, [roomAsks, checked, r]);
  // A change of key that is not due is the admin's own choice, and a team makes so many a day: the 50 above used the
  // day's limit, so the next is refused `busy` until tomorrow. The admin's device is told how long to wait, keeps the key it
  // had (no key of its own that no holder was given), and nothing is shown as wrong.
  r = await p.page.evaluate(async () => {
    const x = O.team._, e0 = O.team.state.scopes.team.e, keys0 = Object.keys(x.ring.team.keys).join(); let err = null;
    try { await x.run(() => x.out.rekey('team', e0)); } catch (e) { err = { code: e.code, retry: e.retry }; }
    await O.settle(); await O.pullNow();
    return { err, e0, e: O.team.state.scopes.team.e, same: Object.keys(x.ring.team.keys).join() === keys0, alerts: O.alerts(), gone: x.gone };
  });
  await org.set({ limits: { rotatesPerDay: null } });
  ok('past the day\'s changes of key that are not due (LIMITS.rotatesPerDay; here 50, all used above) the next is refused `busy` until tomorrow: the admin\'s device is told how long to wait, keeps the key it had, and shows nothing wrong', !!r.err && r.err.code === 'busy' && r.err.retry > 60e3 && r.e === r.e0 && r.same && r.alerts.length === 0 && r.gone === '', r);
  return { p, q };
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
    if (want('i')) await waysGroup(browser, org);
    if (want('g')) await hostileGroup(browser, org);
    if (want('h')) await tabsGroup(browser, org);
    if (want('f')) { const f = await chatGroup(browser, org); await f.a.ctx.close(); await f.b.ctx.close(); }
    if (want('j')) { const j = await memberGroup(browser, org); for (const p of [j.a, j.b, j.c, j.c2, j.d, j.e]) { ok('no script error on a device', p.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, p.errors); await p.ctx.close(); } }
    if (want('k')) { const k = await keysGroup(browser, org); for (const p of [k.a, k.b, k.a2]) { ok('no script error on a device', p.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, p.errors); await p.ctx.close(); } }
    if (want('l')) { const l = await laterGroup(browser, org); for (const p of [l.p, l.q]) { ok('no script error on a device', p.errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, p.errors); await p.ctx.close(); } }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
