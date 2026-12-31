// Vdex for Organisations, Make smaller: a team with a device on an older Vdex (docs/organisations-design.md §9.6.1,
// idea 26, track B1). An older Vdex refuses a file message whose files carry `z`, `raw` or `hash` (keys it does not
// know), and with it the whole message. So a device says in its own device record (`dev:`, `reads`) that it reads
// them, and a file is packed, and carries its hash, only when every device of the team has said so: until then it
// goes as an older Vdex sent it. Real devices against the organisation Worker in workerd (as spec 191).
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
  const ip = '10.193.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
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
// What an older Vdex takes in a message's file (envelope.js FILE_KEYS and FILE_MAY before Make smaller).
const OLD = ['fid', 'name', 'type', 'size', 'n', 'key', 'nonce', 'thumb', 'w', 'h', 'secs'];
const oldReads = f => Object.keys(f).every(k => OLD.includes(k));
const csvOf = tag => Buffer.from('date,crew,call\n' + Array.from({ length: 6000 }, (_, i) => `2026-12-${String(i % 28 + 1).padStart(2, '0')},Crew ${i % 40},07:${String(i % 60).padStart(2, '0')} TEAM-SECRET ${tag}\n`).join(''));
const myReads = d => d.page.evaluate(() => { const x = O.team._; return (x.devs.get(x.me.did) || {}).reads || 0; });
// The device record an older Vdex writes: a label and a kind, and nothing of what it reads.
const writeOld = d => d.page.evaluate(async () => {
  const x = O.team._, rid = 'dev:' + x.me.did, k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null, had = x.local.get(rid), body = { label: '', kind: 'web', updatedAt: Date.now() };
  x.local.set(rid, { body, text: x.sync.text('dev', body), base: had ? had.base : row && row.ok && row.ver > 0 ? { ver: row.ver, body: row.body } : null, at: Date.now() });
  O.outbox.record(O.team, rid); O.sync.assemble(O.team); await O.settle();
});
const lastFiles = async (d, n) => until(async () => { const m = await d.page.evaluate(async () => (await O.room('g')).pop()); return m && m.files && m.files.length === n && !m.pending && m.files; }, 60000);

async function olderGroup(browser, org) {
  const t = await team(browser, org, 'o'), { a, b, c } = t;
  // every device of this Vdex says what it reads, in its own record, once it has the team
  ok('a device of this Vdex says in its own device record that it reads packed files and hashes', await until(async () => (await myReads(a)) >= 1 && (await myReads(b)) >= 1 && (await myReads(c)) >= 1, 15000), [await myReads(a), await myReads(b), await myReads(c)]);
  // Cy's phone is on an older Vdex: its record says nothing of what it reads (and it is closed now)
  await writeOld(c); await c.page.close();
  await even(a, b);
  ok('the team sees that one of its devices has not said so', await b.page.evaluate(() => O.team.packs === false), await b.page.evaluate(() => O.team.packs));
  await openGeneral(a); await openGeneral(b);
  const csv = csvOf('one'), pic = await photo(b, 1200, 800, 3);
  await attach(b, [{ name: 'TEAM-SECRET call times.csv', mimeType: 'text/csv', buffer: csv }, { name: 'TEAM-SECRET still.jpg', mimeType: 'image/jpeg', buffer: pic }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET for everyone'); await b.page.click(S + ' .org-send');
  let sent = await lastFiles(b, 2);
  if (!sent) return ok('the message is sent', false);
  ok('while a device of the team runs an older Vdex, a file goes as an older Vdex sent it: not packed, and with no hash (nothing it would refuse)', sent.every(oldReads) && sent[0].size === csv.length, sent.map(f => Object.keys(f).join()));
  ok('…and a photo is still made smaller (an older Vdex reads its file as it reads any other)', sent[1].size < pic.length && oldReads(sent[1]), [sent[1].size, pic.length]);
  let r = await a.page.evaluate(async () => { const m = (await O.room('g')).pop(), blob = await O.files.download(O.team, m.files[0]); return blob.size; });
  ok('…and the others open it as before', r === csv.length, r);

  // Cy's phone updates: this Vdex, opened again, says what it reads
  await reopen(c);
  ok('the updated device says what it reads once it has the team again', await until(async () => (await myReads(c)) >= 1, 15000), await myReads(c));
  await c.page.evaluate(() => O.settle());
  await even(a, b, c);
  ok('…and the team sees every device reads them', await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); return O.team.packs === true; }), 15000));
  const csv2 = csvOf('two');
  await attach(b, [{ name: 'TEAM-SECRET call times 2.csv', mimeType: 'text/csv', buffer: csv2 }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET packed now'); await b.page.click(S + ' .org-send');
  sent = await until(async () => { const m = await b.page.evaluate(async () => (await O.room('g')).pop()); return m && m.text === 'TEAM-SECRET packed now' && !m.pending && m.files; }, 60000);
  ok('then a file is packed and carries its hash', sent && sent[0].z === 'deflate' && sent[0].raw === csv2.length && typeof sent[0].hash === 'string' && sent[0].size < csv2.length, sent);
  r = await c.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); const m = await O.wait(async () => { const x = (await O.room('g')).pop(); return x && x.text === 'TEAM-SECRET packed now' && x; }); const blob = await O.files.download(O.team, m.files[0]); return blob.size; });
  ok('…and the updated device opens it', r === csv2.length, r);
  for (const d of [a, b, c]) ok('no script error on a device', d.errors.length === 0, d.errors);
  for (const d of [a, b, c]) await d.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
  try { await olderGroup(browser, org); } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
