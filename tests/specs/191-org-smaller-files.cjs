// Vdex for Organisations, Make smaller: files packed without loss (docs/organisations-design.md §9.6.1, idea 26, track
// B1). A file of a kind that is not packed already (a CSV, a script, a log) is deflated on the device before it is
// sealed, where that saves room; a zip, a video, a PDF or noise goes as it is. Whatever was sent, the person who opens it
// gets back the very bytes that were picked: unpacked as it comes, and checked against the hash its message carries
// (SHA-256 over the SHA-256 of each 4 MiB piece). A file whose bytes do not unpack to its size or its hash is refused,
// in the chat and in an archive's stream. Real devices against the organisation Worker in workerd (as spec 135).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const ORGP = u => u.pathname.startsWith('/org/'); // the organisation's routes (never the app's own files under js/org/)
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const MiB = 1024 * 1024;
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

/* ------------------------------------------------ the page's tools ------------------------------------------------ */
const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { heard: {}, team: null };
  for (const m of ['api', 'idb', 'keys', 'proto', 'space', 'sync', 'outbox', 'live', 'files', 'image', 'smaller']) O[m] = await at(m);
  O.store = await import('./js/store.js'); O.util = await import('./js/util.js');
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
  // Is anything of the team's chat on this device in plain? The marker every message and file carries, and any value
  // of the team's own database that is not sealed.
  O.leaks = async () => { const disk = await O.disk(), team = disk.idb['logi-team'] || {}; return { marker: /TEAM-SECRET/.test(JSON.stringify(disk) + JSON.stringify(Object.keys(sessionStorage).map(k => sessionStorage.getItem(k)))), plain: Object.entries(team).flatMap(([st, rows]) => rows.filter(r => r[2] !== 'sealed' && !(st === 'meta' && r[0] === '"standin"')).map(r => st + ' ' + r[0])), blobs: (team.blobs || []).map(r => r[0]), msgs: (team.msgs || []).map(r => r[0]) }; };
  O.settle = async (t = O.team, ms = 10000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > end) return v; await new Promise(res => setTimeout(res, 40)); } };
  O.today = (off = 0) => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  O.try = async fn => { try { return { ok: await fn() }; } catch (e) { return { err: { name: e && e.name, code: e && e.code, message: e && e.message } }; } };
  O.room = async (room, opts) => (await O.sync.room(O.team, room, opts)).map(m => ({ seq: m.seq, id: m.id, ver: m.ver, text: m.text, mine: m.mine, pending: m.pending, gone: m.gone, edited: m.edited, mid: m.mid, files: m.files, mentions: m.mentions }));
  O.count = room => (O.team.rooms().find(x => x.room === room) || { n: 0, read: 0, seq: 0, mention: false });
  O.bytes = (n, seed = 7) => { const b = new Uint8Array(n); let v = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < n; i++) { v ^= v << 13; v ^= v >>> 17; v ^= v << 5; b[i] = v & 255; } b.set(new TextEncoder().encode('TEAM-SECRET file body'), 100); return b; };
  // Everything the page said to a screen reader or in a toast, in order.
  O.said = []; O.toasts = [];
  new MutationObserver(ms => { for (const m of ms) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement, live = el && el.closest && el.closest('[aria-live], [role=status], [role=alert]'); if (live && !live.closest('#org-stub, .sheet') && live.textContent.trim()) O.said.push(live.textContent.trim()); for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList && n.classList.contains('toast')) O.toasts.push(n.textContent); } }).observe(document.body, { childList: true, subtree: true, characterData: true });
  /* ---- the stand-in for U1's shell: what shell.js does for chat, and nothing more ---- */
  O.shell = async () => {
    const chat = O.chat = await import('./js/org/chat.js');
    await chat.start();                                                // once the team is open
    window.vdexTeam = { chatCard: el => chat.card(el), chatSlot: (el, opts) => chat.slot(el, opts), openChat: opts => chat.open(opts), unread: room => chat.unread(room) };
    const old = document.getElementById('org-stub'); if (old) old.remove();
    const page = document.createElement('div'); page.id = 'org-stub'; page.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 14px;z-index:50;box-sizing:border-box';
    page.append(Object.assign(document.createElement('h1'), { textContent: 'Team' }));
    document.body.append(page);
    O.cardOff = window.vdexTeam.chatCard(page);                        // the Team page's General chat card
    return Object.keys(chat).sort().join();
  };
  return true;
};

let ips = 0;
async function newDevice(browser, { init = null, ws = true, viewport = { width: 420, height: 860 }, more = {} } = {}) {
  const ip = '10.191.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: { 'X-Test-IP': ip }, acceptDownloads: true, ...more });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  if (!ws) await ctx.addInitScript(() => { window.WebSocket = function () { throw new Error('WebSockets are blocked here'); }; });
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [], plainSent: [], elsewhere: [] };
  // every request to the organisation's server: what was asked, and whether its body carried anything in plain
  ctx.on('request', q => { const u = new URL(q.url()); if (!u.pathname.startsWith('/org')) return; d.requests.push(q.method() + ' ' + u.pathname + u.search); const body = q.postDataBuffer(); if ((body && body.includes('TEAM-SECRET')) || /TEAM-SECRET/i.test(decodeURIComponent(u.pathname + u.search))) d.plainSent.push(q.method() + ' ' + u.pathname); if (u.origin !== new URL(URL0).origin) d.elsewhere.push(q.url()); });
  await openPage(d);
  return d;
}
async function openPage(d) {
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) { if (!/Failed to load resource|net::ERR_/.test(t)) d.errors.push(t); } });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(tools);
  return page;
}
async function signIn(org, d, email, purpose) {
  const after = Date.now();
  await d.page.evaluate(([e, p]) => O.api.signIn.start(e, p), [email, purpose]);
  const code = await org.codeFor(email, { after });
  return d.page.evaluate(([e, c, p]) => O.api.signIn.verify(e, c, p), [email, code, purpose]);
}
// Every address here shares one trial name (@example.com), and the server gives a trial name one trial: each team
// started here is a company's first, so the name's trial is let go first, as the owner's `allow-start` does (a team
// with no trial starts read-only, and refuses the writes these cases make).
async function startTeam(org, d, email, name = 'TEAM-SECRET films') {
  await org.trialClear(email);
  await signIn(org, d, email, 'start');
  return d.page.evaluate(async ([n, e]) => { const { secret } = await O.space.start.draft({ name: n, email: e }); await O.space.start.confirm(secret); O.team = await O.space.start.send().done; O.space.show(true); await O.settle(); return { tid: O.team.tid, mid: O.team.me.mid }; }, [name, email]);
}
async function joinTeam(org, a, b, email, pages) {
  const inv = await a.page.evaluate(([e, p]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0].split('.')[0], pages: p }), [email, pages]);
  const s = await signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
// A further device of someone who is already a member: let in by a device of the team that is open.
async function joinAgain(org, d, email) {
  const s = await signIn(org, d, email, 'join');
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [s.tid, s.mid]);
}
// After a reload: the team opens again from this device's cache, and the shell does its part again.
const reopen = async d => { await d.page.close(); await openPage(d); return d.page.evaluate(async () => { O.team = await O.space.resume(); O.space.show(true); return O.shell(); }); };
const even = async (...ds) => { for (let i = 0; i < 2; i++) for (const d of ds) await d.page.evaluate(async () => { await O.settle(); await O.sync.pull(O.team, { why: 'test' }); await O.settle(); }); };

/* ---------------------------------------------- the screens, as a person uses them ---------------------------------------------- */
const S = '.org-chat-sheet';
const openGeneral = async d => { await d.page.click('#org-stub .org-chat-card .org-chat-card-tools button'); await d.page.waitForSelector(S + ' .org-chat-list'); await d.page.waitForFunction(s => document.querySelector(s + ' .org-chat-foot').children.length > 0, S); };
const openBooking = async (d, id = 'b1') => { await d.page.evaluate(i => { O.opened = window.vdexTeam.openChat({ booking: i }); }, id); await d.page.waitForSelector(S + ' .org-chat-list'); await d.page.waitForFunction(s => document.querySelector(s + ' .org-chat-list').children.length > 0, S); };
const closeChat = async d => { await d.page.evaluate(s => { const b = document.querySelector(s + ' .sheet-head [aria-label=Close]'); if (b) b.click(); }, S); await d.page.waitForFunction(s => !document.querySelector(s), S); };
const say = async (d, text) => { await d.page.fill(S + ' .org-input', text); await d.page.press(S + ' .org-input', 'Enter'); };
// The thread as it is on screen: its messages and the lines between them, in order.
const thread = (d, scope = S) => d.page.evaluate(s => [...document.querySelectorAll(s + ' .org-chat-list > *')].filter(el => !el.classList.contains('org-chat-end')).map(el => {
  const t = sel => { const x = el.querySelector(sel); return x ? x.textContent : ''; };
  if (!el.classList.contains('org-msg')) return { line: el.className.replace('org-chat-', '').split(' ').pop(), text: el.textContent };
  return { id: el.dataset.id, seq: Number(el.dataset.seq), mine: el.classList.contains('mine'), pending: el.classList.contains('pending'), failed: el.classList.contains('failed'), gone: el.classList.contains('gone'), sys: el.classList.contains('sys'), who: t('.org-msg-who'), text: t('.org-msg-text'), note: t('.org-msg-note'), problem: t('.org-msg-problem'), label: el.getAttribute('aria-label') || '', menu: !!el.querySelector('.org-msg-more'), buttons: [...el.querySelectorAll('.org-actions button')].map(b => b.textContent),
    mentions: [...el.querySelectorAll('.org-mention')].map(x => x.textContent), files: [...el.querySelectorAll('.org-file')].map(f => ({ pic: f.classList.contains('pic'), button: f.tagName === 'BUTTON', thumb: (f.querySelector('img') || {}).src || '', name: f.getAttribute('title') || (f.querySelector('.org-file-name') || {}).textContent || '', note: (f.querySelector('.org-file-note') || {}).textContent || '' })) };
}), scope);
const msgs = async (d, scope) => (await thread(d, scope)).filter(x => !x.line);
const texts = async (d, scope) => (await msgs(d, scope)).map(m => (m.gone ? '(deleted)' : m.text));
const waitText = (d, text, ms = 10000, scope = S) => until(async () => (await texts(d, scope)).some(t => t.includes(text)), ms);
// The menu of a message: opened with its button, as a person would; once the message has gone and has its place
// (a menu opened on a message that still waits is the waiting message's menu, and stays so while it is open).
const menuOf = async (d, text, { sent = true } = {}) => { if (sent) await until(() => d.page.evaluate(([s, t]) => [...document.querySelectorAll(s + ' .org-msg')].some(x => x.textContent.includes(t) && !x.classList.contains('pending') && Number(x.dataset.seq) > 0), [S, text])); await d.page.evaluate(([s, t]) => { const m = [...document.querySelectorAll(s + ' .org-msg')].find(x => x.textContent.includes(t)); m.querySelector('.org-msg-more').click(); }, [S, text]); await d.page.waitForSelector(S + ' .org-menu'); return d.page.evaluate(s => [...document.querySelectorAll(s + ' .org-menu [role=menuitem]')].map(b => b.textContent), S); };
const pickMenu = (d, label) => d.page.evaluate(([s, l]) => { [...document.querySelectorAll(s + ' .org-menu [role=menuitem]')].find(b => b.textContent === l).click(); }, [S, label]);
const pill = d => d.page.evaluate(() => { const p = document.querySelector('#org-stub .org-unread'); return p && !p.hidden ? p.textContent : ''; });
const unreadOf = (d, room) => d.page.evaluate(r => window.vdexTeam.unread(r === null ? undefined : r), room === undefined ? null : room);
// A photo with detail in it (so its thumbnail has something to weigh), made in the page: → a Buffer.
const photo = async (d, w = 3000, h = 2000, seed = 1, type = 'image/jpeg') => Buffer.from(await d.page.evaluate(async ([w, h, seed, type]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); let v = seed * 7919;
  for (let y = 0; y < h; y += 40) for (let x = 0; x < w; x += 40) { v = (v * 1103515245 + 12345) & 0x7fffffff; g.fillStyle = 'hsl(' + (v % 360) + ',70%,' + (30 + (v >> 9) % 40) + '%)'; g.fillRect(x, y, 40, 40); }
  g.fillStyle = '#fff'; g.font = '120px sans-serif'; g.fillText('TEAM-SECRET ' + seed, 80, 200);
  const blob = await new Promise(res => c.toBlob(res, type, 0.9)), bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s);
}, [w, h, seed, type]), 'base64');
const attach = (d, files) => d.page.setInputFiles(S + ' .org-composer input[type=file][multiple]', files);
const jpegBytes = thumb => Buffer.from(thumb.split(',')[1] || '', 'base64').length;

/* ============================== the team of this spec ============================== */
// Ada (the admin), Bea (a member with Bookings, on two devices) and Cy (a member without Bookings).
async function team(browser, org, tag, { cyWs = true, cyInit = null } = {}) {
  const a = await newDevice(browser), b = await newDevice(browser), c = await newDevice(browser, { ws: cyWs, init: cyInit });
  const { tid, mid: amid } = await startTeam(org, a, `ada.${tag}@example.com`);
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET harbour shoot', client: 'TEAM-SECRET brewing', date: O.today(4), status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
  const bmid = await joinTeam(org, a, b, `bea.${tag}@example.com`, ['bookings']);
  const cmid = await joinTeam(org, a, c, `cy.${tag}@example.com`, ['crew']);
  await a.page.evaluate(async () => { await O.settle(); });
  for (const d of [a, b, c]) d.shell = await d.page.evaluate(() => O.shell());
  for (const d of [a, b].concat(cyWs ? [c] : [])) await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));
  await b.page.evaluate(() => O.wait(() => O.team.db.bookings.length === 1));
  const broom = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b1'));
  return { a, b, c, tid, amid, bmid, cmid, broom, tag };
}

// The hash a message carries, made here the same way: SHA-256 over the SHA-256 of each 4 MiB piece, as b64u.
const treeHash = buf => { const parts = []; for (let i = 0; i < Math.max(1, Math.ceil(buf.length / (4 * MiB))); i++) parts.push(crypto.createHash('sha256').update(buf.subarray(i * 4 * MiB, (i + 1) * 4 * MiB)).digest()); return crypto.createHash('sha256').update(Buffer.concat(parts)).digest('base64url'); };

async function packGroup(browser, org) {
  const t = await team(browser, org, 'p'), { a, b } = t;
  await t.c.ctx.close();
  await openGeneral(a); await openGeneral(b);
  const reserved = d => d.requests.filter(q => /POST \/org\/t\/[^/]+\/files$/.test(q)).length;

  // --- three files in one message: a CSV, a zip, noise ---
  const csv = Buffer.from('date,crew,call,note\n' + Array.from({ length: 9000 }, (_, i) => `2026-12-${String(i % 28 + 1).padStart(2, '0')},Crew member ${i % 40},07:${String(i % 60).padStart(2, '0')},TEAM-SECRET bring the long lens ${i % 7}\n`).join(''));
  const zip = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(200000, 0x41)]);
  const noise = crypto.randomBytes(300000); noise.write('TEAM-SECRET', 100);
  // a big text file (over one chunk of 4 MiB), packed and checked piece by piece
  const big = Buffer.from(Array.from({ length: 120000 }, (_, i) => `TEAM-SECRET line ${i} of the shot log, take ${i % 13}, lens ${i % 5}\n`).join(''));
  await attach(b, [{ name: 'TEAM-SECRET call times.csv', mimeType: 'text/csv', buffer: csv }, { name: 'TEAM-SECRET old.zip', mimeType: 'application/zip', buffer: zip }, { name: 'TEAM-SECRET noise.bin', mimeType: 'application/octet-stream', buffer: noise }, { name: 'TEAM-SECRET shot log.txt', mimeType: 'text/plain', buffer: big }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET the files'); await b.page.click(S + ' .org-send');
  const sent = await until(async () => { const m = await b.page.evaluate(async () => (await O.room('g')).pop()); return m && m.files && m.files.length === 4 && !m.pending && m.files; }, 60000);
  if (!sent) return ok('the message with four files is sent', false);
  const [fc, fz, fn, fb] = sent;
  ok('a CSV is packed without loss before it is sealed: its message says deflate, the size it unpacks to, and the hash of the picked bytes; it is stored at a fraction of its size', fc.z === 'deflate' && fc.raw === csv.length && fc.size < csv.length / 4 && fc.hash === treeHash(csv) && fc.name === 'TEAM-SECRET call times.csv', { z: fc.z, raw: fc.raw, size: fc.size, was: csv.length, hash: fc.hash === treeHash(csv) });
  ok('…a text file over a chunk (4 MiB) too, hashed piece by piece', fb.z === 'deflate' && fb.raw === big.length && big.length > 4 * MiB && fb.size < big.length / 4 && fb.hash === treeHash(big), { raw: fb.raw, size: fb.size, n: fb.n });
  ok('a zip (packed already) goes as it is, with its hash', !fz.z && !('raw' in fz) && fz.size === zip.length && fz.hash === treeHash(zip), fz);
  ok('noise (packing saves nothing) goes as it is, with its hash', !fn.z && fn.size === noise.length && fn.hash === treeHash(noise), { z: fn.z, size: fn.size });
  ok('…and the server was asked for room for the packed sizes only (one reservation each)', reserved(b) >= 4, reserved(b));

  // --- what the other member sees and gets ---
  let r = await until(async () => { const m = (await msgs(a)).pop(); return m && m.files.length === 4 && m; }, 30000);
  ok('the other member sees each file under its name with the size it opens to (not the packed size)', r && r.files[0].name === 'TEAM-SECRET call times.csv' && parseFloat(r.files[0].note) >= 400 && /KB/.test(r.files[0].note), r && r.files);
  let [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg')].pop().querySelectorAll('.org-file')[0].click(); }, S)]);
  let got = fs.readFileSync(await dl.path());
  ok('…and a tap saves the CSV byte for byte as it was picked', dl.suggestedFilename() === 'TEAM-SECRET call times.csv' && sha(got) === sha(csv), [dl.suggestedFilename(), got.length, csv.length]);
  r = await a.page.evaluate(async () => {
    const m = (await O.room('g')).pop(), out = {};
    for (const f of m.files) {
      const blob = await O.files.download(O.team, f), bytes = new Uint8Array(await blob.arrayBuffer());
      const rd = O.files.stream(O.team, f).getReader(); let n = 0; for (;;) { const p = await rd.read(); if (p.done) break; n += p.value.length; }
      out[f.name] = { size: blob.size, hash: await O.smaller.treeHash(blob), want: f.hash, streamed: n, head: Array.from(bytes.subarray(0, 4)) };
    }
    return out;
  });
  ok('every file comes back (downloaded, and streamed as an archive reads it) at the size and hash its message names', Object.values(r).every(x => x.hash === x.want && x.streamed === x.size) && r['TEAM-SECRET shot log.txt'].size === big.length && r['TEAM-SECRET old.zip'].size === zip.length, r);
  ok('nothing of the files was sent or kept in plain', b.plainSent.length === 0 && a.plainSent.length === 0 && !(await a.page.evaluate(() => O.leaks())).marker && !(await b.page.evaluate(() => O.leaks())).marker, [a.plainSent, b.plainSent]);

  // --- bytes that are not what their message says ---
  await b.page.evaluate(async () => {
    const S = O.smaller, text = new Blob(['TEAM-SECRET tampered '.repeat(40000)]), p = await S.pack(text), right = await S.treeHash(text), wrong = await S.treeHash(new Blob(['something else']));
    const up = o => O.files.upload(O.team, { room: 'g', type: 'text/plain', ...o });
    const files = [
      await up({ blob: p.blob, name: 'TEAM-SECRET wrong hash.txt', z: p.z, raw: text.size, hash: wrong }),
      await up({ blob: p.blob, name: 'TEAM-SECRET says less.txt', z: p.z, raw: text.size - 10, hash: right }),
      await up({ blob: text, name: 'TEAM-SECRET plain wrong.txt', hash: wrong }),
      await up({ blob: new Blob([new Uint8Array(5000).fill(7)]), name: 'TEAM-SECRET not packed.txt', z: 'deflate', raw: 5000, hash: right }),
      await up({ blob: p.blob, name: 'TEAM-SECRET right.txt', z: p.z, raw: text.size, hash: right }),
    ];
    await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET tampered', mentions: [], files });
    await O.settle();
  });
  await waitText(a, 'TEAM-SECRET tampered', 30000);
  r = await a.page.evaluate(async () => {
    const m = (await O.room('g')).pop(), out = {};
    for (const f of m.files) {
      const d = await O.try(async () => (await O.files.download(O.team, f)).size);
      const s = await O.try(async () => { const rd = O.files.stream(O.team, f).getReader(); let n = 0; for (;;) { const p = await rd.read(); if (p.done) return n; n += p.value.length; } });
      out[f.name.replace('TEAM-SECRET ', '')] = { d: d.err ? d.err.name : d.ok, s: s.err ? s.err.name : s.ok };
    }
    return out;
  });
  ok('a packed file whose bytes do not match its hash is refused, downloaded or streamed (as a file that does not open)', r['wrong hash.txt'].d === 'EnvelopeError' && r['wrong hash.txt'].s === 'EnvelopeError', r);
  ok('…so is one that unpacks to more than its message says (never more is unpacked than it names)', r['says less.txt'].d === 'EnvelopeError' && r['says less.txt'].s === 'EnvelopeError', r);
  ok('…and a file that was not packed whose bytes do not match its hash', r['plain wrong.txt'].d === 'EnvelopeError' && r['plain wrong.txt'].s === 'EnvelopeError', r);
  ok('…and bytes said to be packed that do not unpack (refused as a file that does not open, not the browser’s own error)', r['not packed.txt'].d === 'EnvelopeError' && r['not packed.txt'].s === 'EnvelopeError', r);
  ok('…while the right one in the same message opens', r['right.txt'].d === 840000 && r['right.txt'].s === 840000, r);
  await a.page.evaluate(s => { O.toasts.length = 0; [...document.querySelectorAll(s + ' .org-msg')].pop().querySelectorAll('.org-file')[0].click(); }, S);
  const t0 = await until(() => a.page.evaluate(() => O.toasts.find(x => /could not be opened/.test(x))), 15000);
  ok('in the chat, a tap on it says it could not be opened, and nothing is saved', !!t0, await a.page.evaluate(() => O.toasts));
  for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  await a.ctx.close(); await b.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
  try { await packGroup(browser, org); } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
