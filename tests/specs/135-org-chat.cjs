// Vdex for Organisations, chat (docs/organisations-design.md §9, §5.6, §18, §19, §20.2: track C). Real devices
// (browser contexts, each with its own IndexedDB and its own internet address) in one team, against the real
// organisation Worker in workerd (tests/org-harness.cjs), talking through the screens of js/org/chat.js.
//
// The shell (track U1) is not in this worktree, so this spec stands in for it: `shell` below does what shell.js does
// for chat and nothing more. It opens the team, calls chat.start() once, and fills window.vdexTeam's chat slots
// (chatCard, chatSlot, openChat, unread) with chat.js's card(), slot(), open() and unread(), in a stand-in Team page.
// Every case goes through those four, so the real shell can take the stand-in's place unchanged.
//
// What must hold: two members talk in a booking's thread and in General, live over the socket and by polling; unread
// counts and read marks agree across a member's devices; an edit and a deletion reach everyone; a member without
// Bookings sees neither a booking's room nor its count; photos and files go sealed, in chunks, and go on after a
// dropped connection; a message written offline goes once; nothing of a message or a file is stored or sent in plain
// (every message and file here carries the word TEAM-SECRET, so a leak shows wherever it lands).
// ORG135=<letters> runs some groups only (a: threads, unread, edit, delete, mentions, keys; b: offline and the
// outbox; c: photos and files; d: polling, a gap, read-only; e: 320 px at Extra large, and desktop width).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const want = g => !process.env.ORG135 || process.env.ORG135.includes(g);
const ORGP = u => u.pathname.startsWith('/org/'); // the organisation's routes (never the app's own files under js/org/)
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const MiB = 1024 * 1024;
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

/* ------------------------------------------------ the page's tools ------------------------------------------------ */
const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { heard: {}, team: null };
  for (const m of ['api', 'idb', 'keys', 'proto', 'space', 'sync', 'outbox', 'live', 'files', 'image']) O[m] = await at(m);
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
  const ip = '10.135.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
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

/* ============================== a: threads, unread, edit, delete, mentions, keys ============================== */
async function threadsGroup(browser, org) {
  const t = await team(browser, org, 'a'), { a, b, c, tid, broom } = t;
  ok('chat.js exports exactly start, slot, open, card and unread (§5.6, §25.14)', a.shell === 'card,open,slot,start,unread', a.shell);
  const b2 = await newDevice(browser); await joinAgain(org, b2, 'bea.a@example.com'); await b2.page.evaluate(() => O.shell());
  let r = await b2.page.evaluate(() => ({ mid: O.team.me.mid, devices: O.team.members().find(m => m.mid === O.team.me.mid).devices.length }));
  ok('(Bea has two devices in the team)', r.mid === t.bmid && r.devices === 2, r);
  r = await a.page.evaluate(() => ({ card: !!document.querySelector('#org-stub .org-chat-card'), empty: document.querySelector('#org-stub .org-chat-empty') && document.querySelector('#org-stub .org-chat-empty').textContent, css: !!document.querySelector('link[data-org-css=chat]'), pill: document.querySelector('#org-stub .org-unread').hidden }));
  ok('the Team page\'s General card is drawn with its own stylesheet, says the room is empty, and shows no count', r.card && /No messages yet/.test(r.empty) && r.css && r.pill === true, r);

  // --- a message in General: written on one device, live on the others ---
  await openGeneral(a);
  await say(a, 'TEAM-SECRET hello team');
  r = await until(async () => { const m = await msgs(a); return m.length === 1 && !m[0].pending && m; });
  ok('a message typed and sent with Enter shows in the thread as the sender\'s own, and once the server has placed it, no longer as sending', r && r[0].mine && r[0].who === 'You' && r[0].text === 'TEAM-SECRET hello team' && r[0].seq === 1 && r[0].note === '', r);
  r = await until(async () => (await pill(b)) && { pill: await pill(b), card: await texts(b, '#org-stub .org-chat-card'), one: await unreadOf(b, 'g'), all: await unreadOf(b), who: (await msgs(b, '#org-stub .org-chat-card'))[0] });
  ok('the other member\'s Team page shows the line and counts it: "1 new message" on the card, unread("g") and the totals agree', r && r.pill === '1 new message' && r.card.join() === 'TEAM-SECRET hello team' && r.one.n === 1 && r.one.mention === false && r.all.n === 1 && r.all.general === 1 && r.all.bookings === 0, r);
  ok('…and names who wrote it, by the name the admin gave or, without one, the part of their address before the @', r && r.who.who === 'ada.a' && !r.who.mine, r && r.who);
  r = await until(async () => (await unreadOf(b2, 'g')).n === 1 && (await pill(b2)));
  ok('…and so does her other device', r === '1 new message', r);

  // --- opening the thread reads it, on every device of the member ---
  await openGeneral(b);
  r = await thread(b);
  ok('the thread opens with the day, then a "New messages" line above the first unread message', r.map(x => x.line || 'msg').join() === 'day,new,msg' && r[0].text === 'Today' && r[1].text === 'New messages', r);
  r = await until(async () => (await unreadOf(b, 'g')).n === 0 && (await pill(b)) === '' && (await b.page.evaluate(() => O.count('g').read)) === 1);
  ok('with the thread on screen and its newest message in view, the room is read: the mark moves up and the count goes', r === true, [await unreadOf(b, 'g'), await pill(b)]);
  r = await until(async () => (await unreadOf(b2, 'g')).n === 0 && (await pill(b2)) === '' && (await b2.page.evaluate(() => O.count('g').read)) === 1);
  ok('…on her other device too, which never opened the thread: one read mark a member, whatever the device', r === true, [await unreadOf(b2, 'g'), await pill(b2)]);
  ok('…and nobody else\'s count moved: Cy still has one unread', (await unreadOf(c, 'g')).n === 1);

  // --- both write: one order everywhere ---
  await say(b, 'TEAM-SECRET hello ada'); await say(a, 'TEAM-SECRET second from ada'); await say(b, 'TEAM-SECRET and again');
  await until(async () => (await msgs(a)).filter(m => !m.pending).length === 4 && (await msgs(b)).filter(m => !m.pending).length === 4);
  const ta = await msgs(a), tb = await msgs(b);
  // (the server gives the order: the cases below find each of the three by its id, wherever it was placed)
  const idOf = text => (ta.find(m => m.text === text) || {}).id, BEA = idOf('TEAM-SECRET hello ada'), ADA2 = idOf('TEAM-SECRET second from ada'), AGAIN = idOf('TEAM-SECRET and again');
  const at = async (d, id) => (await msgs(d)).find(m => m.id === id) || {};
  ok('messages written on two devices at once take one order, the same on both screens, each under its sender', ta.map(m => m.id).join() === tb.map(m => m.id).join() && ta.map(m => m.seq).join() === '1,2,3,4' && ta.filter(m => m.mine).length === 2 && tb.filter(m => m.mine).length === 2 && ta.every((m, i) => m.mine !== tb[i].mine), [ta.map(m => m.text), tb.map(m => m.text)]);
  ok('a message that arrives while its thread is open is read at once (no count is left behind), and announced politely', (await until(async () => (await unreadOf(a, 'g')).n === 0)) && (await until(() => a.page.evaluate(() => O.said.some(s => /^\d new messages? in General$/.test(s))))), await a.page.evaluate(() => O.said));
  r = await a.page.evaluate(s => { const l = document.querySelector(s + ' .org-chat-list'); return { role: l.getAttribute('role'), label: l.getAttribute('aria-label'), items: [...l.querySelectorAll('.org-msg')].every(m => m.getAttribute('role') === 'listitem' && /^(You|TEAM-SECRET bea), .+\. TEAM-SECRET/.test(m.getAttribute('aria-label'))), input: document.querySelector(s + ' .org-input').getAttribute('aria-label') }; }, S);
  ok('the thread is a list a screen reader can read: each message says who, when and what; the field says where it writes', r.role === 'list' && r.label === 'Messages in General' && r.items && r.input === 'Message to General', r);

  // --- a booking's thread, and who sees it ---
  await closeChat(a); await closeChat(b);
  await openBooking(a);
  r = await a.page.evaluate(s => ({ title: document.querySelector(s + ' .sheet-head h2').textContent, empty: document.querySelector(s + ' .org-chat-empty').textContent, room: document.querySelector(s + ' .org-chat').dataset.room }), S);
  ok('openChat({ booking }) opens the booking\'s own thread, titled with the booking, in the room named by its scrambled id', r.title === 'TEAM-SECRET harbour shoot' && /No messages about this booking yet/.test(r.empty) && r.room === broom && /^b\.[A-Za-z0-9_-]{22}$/.test(broom), r);
  r = await until(() => a.page.evaluate(s => document.activeElement === document.querySelector(s + ' .org-input'), S), 5000);
  ok('a thread opened in a sheet starts with the keyboard in the field to write in', !!r);
  await closeChat(a);
  r = await a.page.evaluate(async s => {
    const t0 = performance.now(); O.opened = window.vdexTeam.openChat({ booking: 'b1' });
    let l; while (!(l = document.querySelector(s + ' .org-chat-list'))) await new Promise(f => requestAnimationFrame(f));
    l.focus(); const took = Math.round(performance.now() - t0);
    await new Promise(f => setTimeout(f, 1000));
    return { took, stays: document.activeElement === l, on: (document.activeElement || {}).className };
  }, S);
  ok('…and a person who has already moved into the messages by then keeps the keyboard there (the field does not take it back)', r.took < 300 && r.stays, r);
  await say(a, 'TEAM-SECRET call time is 7');
  r = await until(async () => { const one = await unreadOf(b, { booking: 'b1' }), all = await unreadOf(b); return one.n === 1 && all.bookings === 1 && { one, all, byRoom: await unreadOf(b, broom), pill: await pill(b) }; });
  ok('a member with Bookings gets it and counts it under bookings: unread({ booking }), unread(room) and the totals agree; General\'s card does not count it', r && r.byRoom.n === 1 && r.all.n === 1 && r.all.general === 0 && r.pill === '', r);
  await even(c);
  r = await c.page.evaluate(async room => ({ all: window.vdexTeam.unread(), one: window.vdexTeam.unread(room), byId: window.vdexTeam.unread({ booking: 'b1' }), rooms: O.team.rooms().map(x => x.room).join(), kept: (await O.leaks()).msgs.filter(k => k.includes(room)).length }), broom);
  ok('a member without Bookings has neither the room nor its count: unread() counts General only, and nothing of the room is on the device', r.all.n === 4 && r.all.bookings === 0 && r.all.general === 4 && r.one.n === 0 && r.byId.n === 0 && r.rooms === 'g' && r.kept === 0, r);
  await c.page.evaluate(room => { O.opened = window.vdexTeam.openChat({ room, title: 'A booking' }); }, broom);
  await c.page.waitForSelector(S + ' .org-chat-empty');
  r = await c.page.evaluate(s => ({ text: document.querySelector(s + ' .org-chat-empty').textContent, composer: !!document.querySelector(s + ' .org-input'), msgs: document.querySelectorAll(s + ' .org-msg').length }), S);
  ok('…and if that room is opened for them all the same, the thread says Bookings is not one of their pages, with no message and no field to write in', /Bookings isn’t one of your pages/.test(r.text) && !r.composer && r.msgs === 0, r);
  ok('…and their device asked the server for nothing of that room', !c.requests.some(q => q.includes('/room/b.')), c.requests.filter(q => q.includes('/room/')));
  await closeChat(c);
  // chatSlot: the same thread, mounted in an element of the page, and taken away again
  r = await b.page.evaluate(async room => {
    const el = document.createElement('div'); el.id = 'slot-here'; document.getElementById('org-stub').append(el);
    const off = window.vdexTeam.chatSlot(el, { room, title: 'Harbour', compact: false });
    await O.wait(() => el.querySelector('.org-msg'));
    const had = { msgs: [...el.querySelectorAll('.org-msg-text')].map(x => x.textContent), label: el.querySelector('.org-chat-list').getAttribute('aria-label'), composer: !!el.querySelector('.org-input'), isFn: typeof off };
    await O.wait(() => window.vdexTeam.unread(room).n === 0);
    off(); const after = el.children.length; el.remove();
    return { ...had, after, read: window.vdexTeam.unread(room).n };
  }, broom);
  ok('chatSlot(el, { room, title }) mounts the thread in the element (and reading it there reads it); the function it answers takes it away', r.msgs.join() === 'TEAM-SECRET call time is 7' && r.label === 'Messages in Harbour' && r.composer && r.isFn === 'function' && r.after === 0 && r.read === 0, r);
  await closeChat(a);

  // --- edit: one's own; the admin's hand on another's; a member cannot touch another's ---
  await openGeneral(a); await openGeneral(b);
  r = await menuOf(a, 'TEAM-SECRET hello team');
  ok('the menu of one\'s own message offers Copy text, Edit and Delete', r.join() === 'Copy text,Edit,Delete', r);
  await pickMenu(a, 'Edit');
  r = await a.page.evaluate(s => ({ value: document.querySelector(s + ' .org-input').value, bar: document.querySelector(s + ' .org-editing').textContent, send: document.querySelector(s + ' .org-send').textContent, attach: document.querySelector(s + ' .org-attach').hidden }), S);
  ok('Edit puts the message in the composer, says what is being edited, and Send becomes Save (no files can be added)', r.value === 'TEAM-SECRET hello team' && /Editing your message/.test(r.bar) && r.send === 'Save' && r.attach === true, r);
  await a.page.fill(S + ' .org-input', 'TEAM-SECRET hello team, edited'); await a.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await msgs(b))[0]; return m.text === 'TEAM-SECRET hello team, edited' && m.note === 'Edited' && m; });
  const mine = await until(async () => { const m = (await msgs(a))[0]; return m.note === 'Edited' && m; }) || (await msgs(a))[0];
  ok('the edit reaches everyone: the same message at its place with the new words, marked Edited, on both screens', r && r.seq === 1 && mine.text === 'TEAM-SECRET hello team, edited' && mine.note === 'Edited' && mine.id === r.id, [r, mine]);
  r = await menuOf(b, 'TEAM-SECRET hello team, edited');
  ok('a member is offered nothing but Copy text on someone else\'s message', r.join() === 'Copy text', r);
  await b.page.keyboard.press('Escape');
  r = await menuOf(a, 'TEAM-SECRET hello ada');
  ok('the admin is offered Edit and Delete on a member\'s message, and each says whose it is', r.join() === 'Copy text,Edit TEAM-SECRET bea’s message,Delete TEAM-SECRET bea’s message', r);
  await pickMenu(a, 'Edit TEAM-SECRET bea’s message');
  await a.page.fill(S + ' .org-input', 'TEAM-SECRET put right by the admin'); await a.page.press(S + ' .org-input', 'Enter');
  r = await until(async () => { const m = await at(b, BEA); return /put right/.test(m.text) && m; });
  ok('…and the member sees their message changed, still theirs, with who edited it', r && r.mine && r.note === 'Edited by ada.a' && !!(await until(async () => (await at(a, BEA)).note === 'Edited by ada.a')), r);
  // a member forcing an edit of another's message (not offered on screen): refused, shown where it was written, nothing changes
  await b.page.evaluate(async id => { await O.outbox.message(O.team, { room: 'g', id, text: 'TEAM-SECRET bea was here' }); await O.settle(); }, mine.id);
  r = await until(async () => { const m = (await msgs(b))[0]; return m.failed && m; });
  ok('an edit the server refuses is shown on the message, in words, with Try again and Discard; the message itself is unchanged', r && /Your edit was not saved\. You can’t write in this chat any more\./.test(r.problem) && r.buttons.join() === 'Try again,Discard' && r.text === 'TEAM-SECRET hello team, edited' && (await msgs(a))[0].text === 'TEAM-SECRET hello team, edited', r);
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.failed .org-actions button')].find(x => x.textContent === 'Discard').click(); }, S);
  ok('…and Discard drops it', await until(async () => !(await msgs(b)).some(m => m.failed)) && (await b.page.evaluate(() => O.team.notSaved().length)) === 0);

  // --- delete ---
  await menuOf(b, 'TEAM-SECRET and again'); await pickMenu(b, 'Delete');
  await b.page.waitForSelector('.sheet .org-ask');
  r = await b.page.evaluate(() => ({ title: document.querySelector('.sheet:has(.org-ask) h2').textContent, text: document.querySelector('.org-ask p').textContent, buttons: [...document.querySelectorAll('.org-ask button')].map(x => x.textContent).join() }));
  ok('Delete asks first, and says it is for everyone and cannot be undone', r.title === 'Delete this message?' && /deleted for everyone/.test(r.text) && /cannot be undone/.test(r.text) && r.buttons === 'Delete message,Keep it', r);
  await b.page.click('.org-ask .btn.ghost');
  ok('Keep it changes nothing', (await at(b, AGAIN)).text === 'TEAM-SECRET and again' && !(await b.page.$('.org-ask')));
  await menuOf(b, 'TEAM-SECRET and again'); await pickMenu(b, 'Delete'); await b.page.click('.org-ask .btn.danger');
  r = await until(async () => { const m = await at(a, AGAIN); return m.gone && m; });
  const gb = await until(async () => { const m = await at(b, AGAIN); return m.gone && m; }) || (await at(b, AGAIN));
  ok('the deletion reaches everyone: "Message deleted" in its place on both screens, with nothing of its words and no menu', r && r.text === 'Message deleted' && !r.menu && gb.gone && gb.text === 'Message deleted' && !/and again/.test(JSON.stringify([r, gb])), [r, gb]);
  await menuOf(a, 'TEAM-SECRET second from ada'); await pickMenu(a, 'Delete'); await a.page.click('.org-ask .btn.danger');
  await menuOf(a, 'TEAM-SECRET put right by the admin'); await pickMenu(a, 'Delete TEAM-SECRET bea’s message');
  r = await a.page.evaluate(() => document.querySelector('.org-ask p').textContent);
  ok('deleting a member\'s message says whose it is, and that the chat will say who deleted it', /This is TEAM-SECRET bea’s message/.test(r) && /will say you deleted it/.test(r), r);
  await a.page.click('.org-ask .btn.danger');
  r = await until(async () => { const m = [await at(b, BEA), await at(b, ADA2), await at(b, AGAIN)]; return m[0].gone && m[1].gone && m; });
  ok('a message the admin deleted says so: "Deleted by <the admin>" on the member\'s; the admin\'s own deletion names nobody', r && r[0].note === 'Deleted by ada.a' && r[1].note === '' && r[2].note === '', r && r.map(m => m.note));
  r = await b.page.evaluate(async () => { const g = O.team._.chats.get('g'); return { kept: [...g.msgs.values()].filter(m => m.gone).length, leak: /second from ada|put right|and again/.test(JSON.stringify([...g.msgs.values()])) }; });
  ok('…and a deleted message cannot come back: the device holds the deletions, not the words', r.kept === 3 && !r.leak, r);
  // unread, then deleted: it stops counting at once
  await closeChat(b);
  await say(a, 'TEAM-SECRET to be deleted');
  ok('(a new message is counted while the thread is closed)', await until(async () => (await pill(b)) === '1 new message'));
  await menuOf(a, 'TEAM-SECRET to be deleted'); await pickMenu(a, 'Delete'); await a.page.click('.org-ask .btn.danger');
  r = await until(async () => (await pill(b)) === '' && (await unreadOf(b, 'g')).n === 0);
  ok('an unread message that is deleted stops counting at once, on the card and in unread()', r === true, [await pill(b), await unreadOf(b, 'g')]);

  // --- @mentions ---
  await a.page.fill(S + ' .org-input', ''); await a.page.focus(S + ' .org-input'); await a.page.keyboard.type('TEAM-SECRET look @');
  await a.page.waitForSelector(S + ' .org-mentions:not([hidden]) [role=option]');
  r = await a.page.evaluate(s => { const i = document.querySelector(s + ' .org-input'), l = document.querySelector(s + ' .org-mentions'); return { names: [...l.querySelectorAll('.org-mention-name')].map(x => x.textContent), role: l.getAttribute('role'), expanded: i.getAttribute('aria-expanded'), active: i.getAttribute('aria-activedescendant'), owns: i.getAttribute('aria-controls') === l.id, first: l.querySelector('[role=option]').id, selected: l.querySelector('[aria-selected=true]').id }; }, S);
  ok('typing @ opens a list of the people who can read this room (in General: everyone but oneself), as a listbox the field points at', r.names.join() === 'TEAM-SECRET bea,TEAM-SECRET cy' && r.role === 'listbox' && r.expanded === 'true' && r.owns && r.active === r.first && r.selected === r.first, r);
  await a.page.keyboard.press('ArrowDown');
  r = await a.page.evaluate(s => document.querySelector(s + ' .org-input').getAttribute('aria-activedescendant') === document.querySelectorAll(s + ' .org-mentions [role=option]')[1].id, S);
  await a.page.keyboard.press('ArrowUp'); await a.page.keyboard.type('be');
  const narrowed = await a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-mentions .org-mention-name')].map(x => x.textContent).join(), S);
  await a.page.keyboard.press('Enter');
  const typed = await a.page.evaluate(s => ({ v: document.querySelector(s + ' .org-input').value, open: !document.querySelector(s + ' .org-mentions').hidden, sent: document.querySelectorAll(s + ' .org-msg').length }), S);
  ok('the arrow keys move through it, typing narrows it, and Enter puts the name in the text (the message is not sent by that Enter)', r === true && narrowed === 'TEAM-SECRET bea' && typed.v === 'TEAM-SECRET look @TEAM-SECRET bea ' && typed.open === false && typed.sent === 5, [r, narrowed, typed]);
  await a.page.keyboard.type('at this'); await a.page.keyboard.press('Enter');
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.text === 'TEAM-SECRET look @TEAM-SECRET bea at this' && !m.pending && m; });
  ok('the sent message shows the mention as a mention', r && r.mentions.join() === '@TEAM-SECRET bea', r);
  r = await until(async () => { const p = await pill(b), u = await unreadOf(b, 'g'), toasts = await b.page.evaluate(() => O.toasts); return u.mention && toasts.length && { p, u, toasts, c: await unreadOf(c, 'g'), ct: await c.page.evaluate(() => O.toasts), all: await unreadOf(b) }; });
  ok('the mentioned member is told once, by name and room ("ada.a mentioned you in General"), and their count carries the mention', r && r.toasts.join('|') === 'ada.a mentioned you in General' && r.p === '@ 1 new message' && r.u.n === 1 && r.all.mention === true, r);
  ok('…and nobody else is: Cy\'s count has no mention and no toast', r && r.c.mention === false && r.ct.length === 0, r && [r.c, r.ct]);
  r = await a.page.evaluate(async () => (await O.room('g')).pop().mentions);
  ok('…the message names the mentioned member inside its sealed part only', r.length === 1 && r[0] === t.bmid && !a.plainSent.length, [r, a.plainSent]);
  await closeChat(a); await openBooking(a);
  await a.page.focus(S + ' .org-input'); await a.page.keyboard.type('@');
  await a.page.waitForSelector(S + ' .org-mentions:not([hidden]) [role=option]');
  r = await a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-mentions .org-mention-name')].map(x => x.textContent).join(), S);
  ok('in a booking\'s chat the list offers only those who can read it (not the member without Bookings)', r === 'TEAM-SECRET bea', r);
  await a.page.keyboard.press('Escape');
  ok('Escape closes the list and leaves the thread open', await a.page.evaluate(s => document.querySelector(s + ' .org-mentions').hidden && !!document.querySelector(s + ' .org-input'), S));
  await a.page.fill(S + ' .org-input', ''); await closeChat(a);

  // --- keys, the long press, the limit of a message ---
  await openGeneral(a);
  await a.page.focus(S + ' .org-chat-list'); await a.page.keyboard.press('ArrowUp');
  r = [await a.page.evaluate(() => document.activeElement.dataset.seq)];
  await a.page.keyboard.press('ArrowUp'); r.push(await a.page.evaluate(() => document.activeElement.dataset.seq));
  await a.page.keyboard.press('Home'); r.push(await a.page.evaluate(() => document.activeElement.dataset.seq));
  await a.page.keyboard.press('ArrowDown'); r.push(await a.page.evaluate(() => document.activeElement.dataset.seq));
  await a.page.keyboard.press('End'); r.push(await a.page.evaluate(() => document.activeElement.dataset.seq));
  ok('in the list the arrow keys move from message to message, Home to the first and End to the newest', r.join() === '6,5,1,2,6', r);
  await a.page.keyboard.press('Tab');
  const onMore = await a.page.evaluate(() => document.activeElement.classList.contains('org-msg-more') && document.activeElement.getAttribute('aria-haspopup') === 'menu' && document.activeElement.getAttribute('aria-label'));
  await a.page.keyboard.press('Enter');
  const inMenu = await a.page.evaluate(() => ({ role: document.activeElement.getAttribute('role'), text: document.activeElement.textContent, expanded: document.querySelector('.org-msg-more[aria-expanded=true]') !== null }));
  await a.page.keyboard.press('ArrowDown'); const second = await a.page.evaluate(() => document.activeElement.textContent);
  await a.page.keyboard.press('Escape');
  const back = await a.page.evaluate(s => ({ menu: !!document.querySelector(s + ' .org-menu'), on: document.activeElement.classList.contains('org-msg-more'), sheet: !!document.querySelector(s) }), S);
  ok('the menu of a message is reached and worked with the keyboard: Tab to its button, Enter opens it on its first item, arrows move, Escape closes it and gives the button the focus back (the thread stays open)', onMore === 'Actions for this message' && inMenu.role === 'menuitem' && inMenu.text === 'Copy text' && inMenu.expanded && second === 'Edit' && !back.menu && back.on && back.sheet, [onMore, inMenu, second, back]);
  const box = await a.page.evaluate(s => { const m = [...document.querySelectorAll(s + ' .org-msg')].pop().querySelector('.org-msg-text').getBoundingClientRect(); return { x: m.x + 10, y: m.y + m.height / 2 }; }, S);
  // (held until the menu is there, not for a fixed time: a page busy past the hold's 0.55 s runs its timer after a read
  // made at a set moment, and the release that follows the read would then cancel the hold before it ran)
  await a.page.mouse.move(box.x, box.y); await a.page.mouse.down(); await sleep(300);
  const early = await a.page.evaluate(s => !!document.querySelector(s + ' .org-menu'), S);
  await a.page.waitForSelector(S + ' .org-menu [role=menuitem]', { timeout: 5000 }).catch(() => {});
  r = await a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-menu [role=menuitem]')].map(x => x.textContent).join(), S);
  await a.page.mouse.up();
  ok('a long press on a message opens the same menu as its button (not at once: after the hold)', !early && r === 'Copy text,Edit,Delete', [early, r]);
  await pickMenu(a, 'Copy text');
  r = await until(() => a.page.evaluate(() => navigator.clipboard.readText().then(t => t === 'TEAM-SECRET look @TEAM-SECRET bea at this' && t, () => 'no clipboard here')));
  ok('Copy text copies the words of the message', r === 'TEAM-SECRET look @TEAM-SECRET bea at this' || r === 'no clipboard here', r);
  // a message's ⋯ pressed as the thread is drawn again (here the team's billing changed: chat.js T.on('billing')): the
  // thread waits for the release (js/util.js unpressed), so the pressed button is still there and its click comes
  const more = await a.page.evaluate(s => { const b = [...document.querySelectorAll(s + ' .org-msg-more')].pop(); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }, S);
  await a.page.mouse.move(more.x, more.y); await a.page.mouse.down();
  const keptMore = await a.page.evaluate(at => { const b = document.elementFromPoint(at.x, at.y).closest('button'); O.team._.emit('billing', O.team._.billing); return !!b && b.classList.contains('org-msg-more') && b.isConnected; }, more);
  await a.page.mouse.up(); await sleep(150);
  r = await a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-menu [role=menuitem]')].map(x => x.textContent).join(), S);
  ok('a message’s ⋯ pressed as the thread is drawn again (the team’s billing changed) opens its menu: the press is not lost', keptMore && r === 'Copy text,Edit,Delete', { keptMore, r });
  if (r) await a.page.keyboard.press('Escape');   // (the menu, not the thread)
  const long = 'TEAM-SECRET ' + 'é'.repeat(3988);
  await a.page.fill(S + ' .org-input', long + '!');
  r = await a.page.evaluate(s => ({ note: document.querySelector(s + ' .org-composer-note').textContent, off: document.querySelector(s + ' .org-send').disabled }), S);
  await a.page.press(S + ' .org-input', 'Enter'); await sleep(300);
  ok('a message over 4,000 characters is not sent: the composer counts them and says it is too long', /4,001 of 4,000 characters: too long/.test(r.note) && r.off === true && (await msgs(a)).length === 6, r);
  await a.page.fill(S + ' .org-input', long.slice(0, -1) + '😀');
  r = await a.page.evaluate(s => ({ note: document.querySelector(s + ' .org-composer-note').textContent, off: document.querySelector(s + ' .org-send').disabled }), S);
  await a.page.press(S + ' .org-input', 'Enter');
  ok('…4,000 characters go, and an emoji counts as one', /4,000 of 4,000 characters$/.test(r.note) && r.off === false && (await until(async () => { const m = (await msgs(a)).pop(); return m.seq === 7 && !m.pending && m.text.length === 4001; })), r);
  await a.page.fill(S + ' .org-input', 'TEAM-SECRET line one'); await a.page.press(S + ' .org-input', 'Shift+Enter'); await a.page.keyboard.type('line two'); await a.page.press(S + ' .org-input', 'Control+Enter');
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.seq === 8 && m; });
  ok('Shift+Enter is a new line, Ctrl+Enter sends; the lines stay lines', r && r.text === 'TEAM-SECRET line one\nline two', r);
  await a.page.fill(S + ' .org-input', '   '); await a.page.press(S + ' .org-input', 'Enter'); await sleep(200);
  ok('an empty message is not sent', (await msgs(a)).length === 8);
  await a.page.fill(S + ' .org-input', 'TEAM-SECRET a draft');
  await closeChat(a); await openGeneral(a);
  ok('what was typed and not sent is still in the composer when the thread is opened again', (await a.page.inputValue(S + ' .org-input')) === 'TEAM-SECRET a draft');
  await a.page.fill(S + ' .org-input', '');

  // --- earlier messages, a page at a time ---
  await a.page.evaluate(async () => { for (let i = 0; i < 70; i++) await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET line ' + i }); await O.settle(O.team, 60000); });
  await closeChat(a); await openGeneral(b);
  await until(async () => { const x = (await thread(b)).filter(m => !m.line); return x.length === 50 && x[49].seq === 78; });
  r = await thread(b);
  ok('a long room opens on its newest 50 messages, under a "Show earlier messages" button', r[0].line === 'older' && r.filter(x => !x.line).length === 50 && r.filter(x => !x.line)[0].seq === 29 && r.filter(x => !x.line).pop().seq === 78, [r[0], r.filter(x => !x.line).length]);
  r = await b.page.evaluate(s => { const l = document.querySelector(s + ' .org-chat-list'); return l.scrollHeight - l.scrollTop - l.clientHeight; }, S);
  ok('…scrolled to its end', r < 4, r);
  await b.page.click(S + ' .org-chat-older');
  r = await until(async () => { const m = await thread(b); return m.filter(x => !x.line).length === 78 && m; });
  ok('the button brings the page before, in place and in order, and goes when the first message is reached', r && r.filter(x => !x.line).map(m => m.seq).join() === Array.from({ length: 78 }, (_, i) => i + 1).join() && !r.some(x => x.line === 'older'), r && r.filter(x => !x.line).length);
  await closeChat(b);
  // The page before, brought by scrolling to the top while a pointer is down (the scrollbar dragged with a mouse, a
  // finger on the thread): the message that was at the top stays there, the reader is not thrown to the first one.
  await openGeneral(a);
  await until(async () => (await thread(a)).filter(m => !m.line).length === 50);
  r = await a.page.evaluate(s => { const l = document.querySelector(s + ' .org-chat-list'), q = l.getBoundingClientRect(); return { x: q.left + 6, y: q.top + q.height / 2 }; }, S);
  await a.page.mouse.move(r.x, r.y); await a.page.mouse.down();
  const firstSeen = s => { const l = document.querySelector(s + ' .org-chat-list'), top = l.getBoundingClientRect().top; const m = [...l.querySelectorAll('.org-msg')].find(x => x.getBoundingClientRect().bottom > top + 2); return m ? +m.dataset.seq : 0; };
  const before = await a.page.evaluate(([s, f]) => { const l = document.querySelector(s + ' .org-chat-list'); l.scrollTop = 0; return new Function('s', 'return (' + f + ')(s)')(s); }, [S, String(firstSeen)]);
  await sleep(450);
  await a.page.mouse.up();
  r = await until(async () => { const m = await thread(a); return m.filter(x => !x.line).length === 78 && m; });
  await sleep(300);
  const after = await a.page.evaluate(([s, f]) => new Function('s', 'return (' + f + ')(s)')(s), [S, String(firstSeen)]);
  ok('…and brought by scrolling to the top under a press (a scrollbar dragged), it keeps the message that was at the top in view', r && before === 29 && after >= 26 && after <= 29, { before, after });
  await closeChat(a);

  // --- the card: the latest lines, and writing from it ---
  r = await texts(a, '#org-stub .org-chat-card');
  ok('the Team page\'s card shows the latest three lines of General', r.join('|') === 'TEAM-SECRET line 67|TEAM-SECRET line 68|TEAM-SECRET line 69', r);
  await a.page.fill('#org-stub .org-chat-card .org-input', 'TEAM-SECRET from the card'); await a.page.click('#org-stub .org-chat-card .org-send');
  ok('…and a message can be written from the card itself', await until(async () => (await texts(a, '#org-stub .org-chat-card')).pop() === 'TEAM-SECRET from the card' && (await texts(b, '#org-stub .org-chat-card')).pop() === 'TEAM-SECRET from the card'));
  r = await b.page.evaluate(() => { const b = document.querySelector('#org-stub .org-chat-card .org-chat-card-tools button'); return b.getAttribute('aria-label'); });
  ok('the card\'s button says the count to a screen reader too', /^Open chat, \d+ unread messages?(, you were mentioned)?$/.test(r), r);

  // --- nothing in plain, anywhere ---
  await even(a, b, b2, c);
  for (const [name, d] of [['the admin', a], ['a member', b], ['a member\'s other device', b2], ['a member without Bookings', c]]) {
    r = await d.page.evaluate(() => O.leaks());
    ok(`nothing of a message is stored in plain on the device of ${name}: every value of the team's cache is sealed, and no text of the chat is anywhere on disk`, !r.marker && r.plain.length === 0 && r.msgs.length > 0, { marker: r.marker, plain: r.plain, msgs: r.msgs.length });
    ok('…or sent in plain: no request to the server carried a word of it, and none went anywhere else', d.plainSent.length === 0 && d.elsewhere.length === 0 && d.requests.some(q => /POST \/org\/t\/[^/]+\/msg/.test(q) || d === c || d === b2), [d.plainSent, d.elsewhere]);
  }
  const peek = await org.peek({ team: tid });
  ok('the server holds the messages sealed and logged nothing of them', peek.count.msgs >= 79 && !/TEAM-SECRET/.test(JSON.stringify(org.logs)) && !/TEAM-SECRET/.test(JSON.stringify(peek)), peek.count);
  for (const d of [a, b, b2, c]) ok('no script error on a device', d.errors.length === 0, d.errors);
  for (const d of [a, b, b2, c]) await d.ctx.close();
}

/* ============================== b: offline, and the outbox ============================== */
async function offlineGroup(browser, org) {
  const t = await team(browser, org, 'b'), { a, b, c, tid } = t;
  await c.ctx.close();
  await openGeneral(a); await say(a, 'TEAM-SECRET before');
  await openGeneral(b); await waitText(b, 'TEAM-SECRET before');
  const count = async () => (await org.peek({ team: tid })).count.msgs;
  const n0 = await count();

  // --- written offline: waits, says so, is kept across a restart, goes once ---
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); window.dispatchEvent(new Event('offline')); });
  await say(b, 'TEAM-SECRET written offline'); await say(b, 'TEAM-SECRET and a second');
  let r = await until(async () => { const m = await msgs(b); return m.length === 3 && m[2].note && m; });
  ok('a message written offline shows at once under the rest, as waiting ("Waiting for a connection"), in the order written', r && r[1].pending && r[1].mine && r[1].text === 'TEAM-SECRET written offline' && r[1].note === 'Waiting for a connection' && r[2].text === 'TEAM-SECRET and a second' && r[2].pending && /Waiting for a connection$/.test(r[1].label), r);
  r = await menuOf(b, 'TEAM-SECRET and a second', { sent: false });
  ok('…and can be taken back before it goes ("Don’t send")', r.join() === 'Copy text,Don’t send', r);
  await pickMenu(b, 'Don’t send');
  ok('…which drops it from the thread and from what waits', await until(async () => (await msgs(b)).length === 2) && (await b.page.evaluate(() => O.team.pending().n)) === 1);
  await reopen(b); await openGeneral(b);
  r = await until(async () => { const m = await msgs(b); return m.length === 2 && m; });
  ok('after a restart, still offline, it is still there and still waiting', r && r[1].pending && r[1].text === 'TEAM-SECRET written offline' && r[1].note === 'Waiting for a connection' && (await count()) === n0, r);
  r = await b.page.evaluate(() => O.leaks());
  ok('…sealed on the disk like everything else', !r.marker && r.plain.length === 0 && r.msgs.some(k => k.includes('"p"')), r);
  await b.ctx.unroute(ORGP);
  await b.page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  r = await until(async () => { const m = await msgs(b); return m.length === 2 && !m[1].pending && m; }, 20000);
  ok('back online it goes by itself and takes its place; the thread no longer says it waits', r && r[1].seq === 2 && r[1].note === '' && r[1].text === 'TEAM-SECRET written offline', r);
  await waitText(a, 'TEAM-SECRET written offline'); await sleep(1500); await even(a, b);
  ok('…once: the server holds one more message, and both threads show it once', (await count()) === n0 + 1 && (await texts(a)).filter(x => x === 'TEAM-SECRET written offline').length === 1 && (await texts(b)).filter(x => x === 'TEAM-SECRET written offline').length === 1, [await count(), n0, await texts(a)]);

  // --- the server took it, the answer was lost: sent again, placed once ---
  let lost = 0;
  const loseAnswer = async route => { if (route.request().method() !== 'POST' || lost) return route.continue(); lost++; try { await route.fetch(); } catch { /* the server may be gone */ } return route.abort('internetdisconnected'); };
  const isMsg = u => /^\/org\/t\/[^/]+\/msg$/.test(u.pathname);
  await b.ctx.route(isMsg, loseAnswer);
  await say(b, 'TEAM-SECRET answer lost');
  r = await until(async () => { const m = (await msgs(b)).pop(); return m.text === 'TEAM-SECRET answer lost' && !m.pending && m; }, 30000);
  await b.ctx.unroute(isMsg); await even(a, b);
  ok('a message whose answer was lost on the way back is sent again and still placed once (never twice), here and on the other device', r && lost === 1 && b.requests.filter(q => /POST \/org\/t\/[^/]+\/msg$/.test(q)).length >= 3 && (await count()) === n0 + 2 && (await texts(a)).filter(x => x === 'TEAM-SECRET answer lost').length === 1 && (await texts(b)).filter(x => x === 'TEAM-SECRET answer lost').length === 1, [lost, await count(), n0, await texts(a)]);

  // --- an edit and a deletion written offline wait where their message is ---
  await b.ctx.route(ORGP, route => route.abort('internetdisconnected'));
  await b.page.evaluate(async () => { await O.try(() => O.api.request('me')); window.dispatchEvent(new Event('offline')); });
  await menuOf(b, 'TEAM-SECRET written offline'); await pickMenu(b, 'Edit');
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET edited offline'); await b.page.press(S + ' .org-input', 'Enter');
  await menuOf(b, 'TEAM-SECRET answer lost'); await pickMenu(b, 'Delete'); await b.page.click('.org-ask .btn.danger');
  r = await until(async () => { const m = await msgs(b); return m[1].pending && m[2].pending && m; });
  ok('an edit and a deletion made offline show in place, as waiting ("Saving your edit…", "Deleting…"), with the new words already there', r && r.length === 3 && r[1].text === 'TEAM-SECRET edited offline' && r[1].note === 'Saving your edit…' && r[1].seq === 2 && r[2].note === 'Deleting…' && r[2].seq === 3, r);
  await b.ctx.unroute(ORGP);
  await b.page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  r = await until(async () => { const m = await msgs(a); return m[1].text === 'TEAM-SECRET edited offline' && m[2].gone && m; }, 20000);
  ok('…and reach everyone when the connection is back', r && r[1].note === 'Edited' && r[2].text === 'Message deleted', r);

  // --- a message the server refuses for good: said on the message, kept for the person to copy or discard ---
  await org.hooks({ mayWrite: 'read-only' });
  await say(a, 'TEAM-SECRET while read-only');
  r = await until(async () => { const f = await a.page.evaluate(s => document.querySelector(s + ' .org-chat-shut') && document.querySelector(s + ' .org-chat-shut').textContent, S); return f && { f, input: await a.page.$(S + ' .org-input'), msgs: await msgs(a), card: await a.page.evaluate(() => (document.querySelector('#org-stub .org-chat-card .org-chat-shut') || {}).textContent) }; }, 15000);
  ok('when the team turns read-only the composer is replaced by one line that says why, in the thread and on the card; messages stay readable', r && /read-only/i.test(r.f) && /You can still read messages and open files/.test(r.f) && !r.input && r.msgs.length >= 3 && /read-only/i.test(r.card || ''), r);
  ok('…and what was being sent waits (nothing is lost), with no Edit or Delete offered meanwhile', r && r.msgs.some(m => m.text === 'TEAM-SECRET while read-only' && m.pending) && (await a.page.evaluate(s => document.querySelectorAll(s + ' .org-msg-more').length, S)) <= r.msgs.length && !(await menuOf(a, 'TEAM-SECRET before')).includes('Edit'), r && r.msgs.map(m => [m.text, m.pending]));
  await a.page.keyboard.press('Escape');
  await org.hooks({ mayWrite: 'read-only', state: 'readonly' });
  await a.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); });
  await b.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); });
  r = await until(async () => b.page.evaluate(s => !document.querySelector(s + ' .org-input') && (document.querySelector(s + ' .org-chat-shut') || {}).textContent, S));
  ok('…a member who wrote nothing learns it from the team\'s billing state: their composer is replaced too', r && /read-only/i.test(r) && /Ask your admin/.test(r), r);
  await org.hooks({ reset: true });
  await a.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); });
  await b.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); });
  r = await until(async () => (await a.page.$(S + ' .org-input')) && (await b.page.$(S + ' .org-input')) && (await msgs(a)).some(m => m.text === 'TEAM-SECRET while read-only' && !m.pending), 30000);
  ok('…and when the team is writable again the composer is back and the message goes', !!r, await msgs(a));
  for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  await a.ctx.close(); await b.ctx.close();
}

/* ============================== c: photos and files ============================== */
async function filesGroup(browser, org) {
  const t = await team(browser, org, 'c'), { a, b, c, tid } = t;
  await c.ctx.close();
  await openGeneral(a); await openGeneral(b);
  const puts = d => d.requests.filter(q => /PUT \/org\/t\/[^/]+\/files\/[^/]+\/\d+$/.test(q));
  const gets = d => d.requests.filter(q => /GET \/org\/t\/[^/]+\/files\/[^/]+\/\d+$/.test(q));
  const reserves = d => d.requests.filter(q => /POST \/org\/t\/[^/]+\/files$/.test(q));

  // --- one photo ---
  const p1 = await photo(b, 3000, 2000, 1);
  await attach(b, [{ name: 'TEAM-SECRET harbour.jpg', mimeType: 'image/jpeg', buffer: p1 }]);
  let r = await b.page.evaluate(s => ({ chips: [...document.querySelectorAll(s + ' .org-chip-name')].map(x => x.textContent), tick: document.querySelector(s + ' .org-level').textContent, ticked: document.querySelector(s + ' .org-level select').value === 'original', remove: document.querySelector(s + ' .org-chip-x').getAttribute('aria-label') }), S);
  ok('a chosen photo waits in the composer under its name, with a way to remove it, and a choice of level (spec 192) that says Original keeps where it was taken', r.chips.join() === 'TEAM-SECRET harbour.jpg' && r.ticked === false && /Original/.test(r.tick) && /where it was taken/.test(r.tick) && r.remove === 'Remove TEAM-SECRET harbour.jpg', r);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET the harbour'); await b.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await msgs(a)).pop(); return m && m.files.length === 1 && m; }, 30000);
  const sent1 = (await b.page.evaluate(async () => (await O.room('g')).pop().files))[0];
  ok('the photo arrives as a picture in the message: a small JPEG thumbnail inside the sealed message, shown at once, the words beside it', r && r.text === 'TEAM-SECRET the harbour' && r.files[0].pic && r.files[0].button && /^data:image\/jpeg;base64,/.test(r.files[0].thumb) && /^TEAM-SECRET harbour\.(jpg|webp)$/.test(r.files[0].name), r);
  const sentName = 'TEAM-SECRET harbour.' + (sent1.type === 'image/webp' ? 'webp' : 'jpg'); // (made smaller as a JPEG or a WebP, whichever is smaller: spec 190)
  ok('…the photo (3,000 by 2,000) was made smaller before it was sealed (its longest edge 2,560), and its thumbnail fits the room a single photo has (30,000 bytes)', sent1.size !== p1.length && /^image\/(jpeg|webp)$/.test(sent1.type) && sent1.w === 2560 && sent1.h === 1707 && jpegBytes(sent1.thumb) <= 30000 && jpegBytes(sent1.thumb) > 3000, { size: sent1.size, was: p1.length, w: sent1.w, h: sent1.h, thumb: jpegBytes(sent1.thumb) });
  const g0 = gets(a).length;
  ok('…and nothing of the full photo is fetched until it is asked for', g0 === 0, gets(a));
  await a.page.click(S + ' .org-msg:last-of-type .org-file, ' + S + ' .org-file.pic');
  await a.page.waitForSelector('.sheet .org-view');
  r = await a.page.evaluate(async () => { const i = document.querySelector('.sheet .org-view'); await i.decode().catch(() => {}); return { tag: i.tagName, src: i.src.slice(0, 5), w: i.naturalWidth, h: i.naturalHeight, title: document.querySelector('.sheet:has(.org-view) h2').textContent, frames: document.querySelectorAll('iframe, object, embed').length }; });
  ok('a tap fetches the full photo, opens it and shows it in an <img> in a sheet (never as a page)', r.tag === 'IMG' && r.src === 'blob:' && r.w === sent1.w && r.h === sent1.h && r.title === sentName && r.frames === 0 && gets(a).length === g0 + sent1.n && a.ctx.pages().length === 1, [r, gets(a).length, sent1.n]);
  let [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.click('.sheet .org-viewer .btn')]);
  let saved = fs.readFileSync(await dl.path());
  ok('…and Save a copy saves the photo that was sent, under its name', dl.suggestedFilename() === sentName && saved.length === sent1.size && (sent1.type === 'image/webp' ? saved.subarray(8, 12).toString() === 'WEBP' : saved[0] === 0xFF && saved[1] === 0xD8), [dl.suggestedFilename(), saved.length, sent1.size]);
  await a.page.evaluate(() => { document.querySelector('.sheet:has(.org-view) .sheet-head [aria-label=Close]').click(); });
  const g1 = gets(a).length;
  await a.page.click(S + ' .org-file.pic'); await a.page.waitForSelector('.sheet .org-view');
  ok('a photo opened once is kept on the device (sealed), so it opens again without the server', gets(a).length === g1 && (await a.page.evaluate(() => O.leaks())).blobs.some(k => k.includes('"full"')), [gets(a).length, g1]);
  await a.page.evaluate(() => { document.querySelector('.sheet:has(.org-view) .sheet-head [aria-label=Close]').click(); });

  // --- full size, when asked ---
  await attach(b, [{ name: 'TEAM-SECRET full.jpg', mimeType: 'image/jpeg', buffer: p1 }]);
  await b.page.selectOption(S + ' .org-level select', 'original'); await b.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await b.page.evaluate(async () => (await O.room('g')).pop())); return m.files.length === 1 && m.files[0].name === 'TEAM-SECRET full.jpg' && !m.pending && m.files[0]; }, 30000);
  ok('with Original chosen the photo goes as it is (its bytes untouched), still with a thumbnail; a message can be photos alone', r && r.size === p1.length && /^data:image\/jpeg;base64,/.test(r.thumb), r && { size: r.size, was: p1.length });

  // --- ten photos in one message: the thumbnails share the room ---
  const ten = []; for (let i = 0; i < 11; i++) ten.push({ name: `TEAM-SECRET shot ${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: await photo(b, 1200, 800, i + 2) });
  await attach(b, ten);
  r = await b.page.evaluate(s => ({ chips: document.querySelectorAll(s + ' .org-chip').length, note: document.querySelector(s + ' .org-composer-note').textContent }), S);
  ok('a message carries at most 10 files: the eleventh is left out, and the composer says so', r.chips === 10 && /at most 10 files: 1 file was left out/.test(r.note), r);
  await b.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await b.page.evaluate(async () => (await O.room('g')).pop())); return m.files.length === 10 && !m.pending && m.files; }, 90000);
  const sizes = r ? r.map(f => jpegBytes(f.thumb)) : [];
  ok('ten photos go in one message, each with a thumbnail made smaller to share the room (3,000 bytes each, 30,000 together), and the message still fits', r && sizes.every(n => n > 200 && n <= 3000) && sizes.reduce((x, y) => x + y, 0) <= 30000 && Math.max(...sizes) < jpegBytes(sent1.thumb), sizes);
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.files.length === 10 && m; }, 20000);
  ok('…and the other device shows all ten, in the order they were chosen', r && r.files.every(f => f.pic) && r.files.map(f => f.name.replace(/\.webp$/, '.jpg')).join() === ten.slice(0, 10).map(f => f.name).join(), r && r.files.map(f => f.name)); // (each a JPEG or a WebP, whichever is smaller: spec 190)

  // --- a file of several chunks; the connection drops; it goes on with the same sealed bytes ---
  const big = Buffer.from(await b.page.evaluate(() => { const b = O.bytes(5 * 1024 * 1024 + 1234); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }), 'base64');
  const seen = []; let block = 1;
  const isChunk = u => /^\/org\/t\/[^/]+\/files\/[^/]+\/\d+$/.test(u.pathname);
  const watch = async route => { const q = route.request(), i = Number(new URL(q.url()).pathname.split('/').pop()); if (q.method() !== 'PUT') return route.continue(); const body = q.postDataBuffer(); seen.push({ i, n: body.length, sha: sha(body), plain: body.includes('TEAM-SECRET') }); if (i === block) return route.abort('internetdisconnected'); return route.continue(); };
  await b.ctx.route(isChunk, watch);
  const r0 = reserves(b).length;
  await attach(b, [{ name: 'TEAM-SECRET rushes.bin', mimeType: 'application/octet-stream', buffer: big }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET the rushes'); await b.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await msgs(b)).pop(); return seen.some(x => x.i === 1) && /Waiting/.test(m.note) && m; }, 30000);
  ok('when the connection drops in the middle of a file the message waits and says so, with a way to stop it; nothing is lost', r && r.pending && r.text === 'TEAM-SECRET the rushes' && /Waiting to send 1 file|Waiting for a connection to send 1 file/.test(r.note) && r.buttons.join() === 'Stop and discard' && r.files[0].name === 'TEAM-SECRET rushes.bin', r);
  ok('…the file left in two sealed chunks (4 MiB and the rest, each 16 bytes longer than its plain part), nothing of it in plain', seen.length === 2 && seen[0].i === 0 && seen[0].n === 4 * MiB + 16 && seen[1].n === MiB + 1234 + 16 && !seen.some(x => x.plain), seen);
  r = await b.page.evaluate(() => O.leaks());
  ok('…and what waits on the device (the message and the chunks still to go) is sealed', !r.marker && r.plain.length === 0 && r.msgs.some(k => k.includes('"j"')) && r.blobs.length >= 1, { marker: r.marker, plain: r.plain, msgs: r.msgs.filter(k => k.includes('"j"')), blobs: r.blobs.length });
  // the page is closed and opened again while it waits: the job is taken up from where it was
  block = -1;
  await reopen(b); await openGeneral(b);
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.text === 'TEAM-SECRET the rushes' && m.files.length === 1 && m; }, 40000);
  ok('after a restart the upload goes on by itself and the message is sent, with its words and its file', r && !r.files[0].pic && r.files[0].name === 'TEAM-SECRET rushes.bin' && /5\.0 MB/.test(r.files[0].note), r);
  const again = seen.filter(x => x.i === 1);
  ok('…with the same sealed bytes as the first try (the chunk that failed is sent again as it was; the one that arrived is not sent twice), and no second reservation', again.length === 2 && again[0].sha === again[1].sha && seen.filter(x => x.i === 0).length === 1 && reserves(b).length === r0 + 1, [seen.map(x => x.i + ':' + x.sha.slice(0, 8)), reserves(b).length - r0]);
  await b.ctx.unroute(isChunk);
  [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-file')].pop().click(); }, S)]);
  saved = fs.readFileSync(await dl.path());
  ok('a tap on a file that is not a picture fetches it, opens it and saves it: the same bytes that were sent, under its name', dl.suggestedFilename() === 'TEAM-SECRET rushes.bin' && sha(saved) === sha(big) && !(await a.page.$('.sheet .org-view')), [dl.suggestedFilename(), saved.length, big.length]);
  r = await b.page.evaluate(async () => ({ jobs: (await O.leaks()).msgs.filter(k => k.includes('"j"')).length, pending: (await O.files.pending(O.team)).length }));
  ok('…and nothing of the finished job is left waiting on the sender\'s device', r.jobs === 0 && r.pending === 0, r);

  // --- a second tab of the same browser opens while a file is on its way: the tab that began it sends it, once ---
  const putsAt = [];
  const slowPut = async route => { const q = route.request(); if (q.method() === 'PUT') { putsAt.push(Number(new URL(q.url()).pathname.split('/').pop())); await sleep(3000); } return route.continue(); };
  await b.ctx.route(isChunk, slowPut);
  const big13 = crypto.randomBytes(13 * MiB); big13.write('TEAM-SECRET', 50); // (noise: packing it saves nothing, so it goes in its four chunks: spec 191)
  await attach(b, [{ name: 'TEAM-SECRET two tabs.bin', mimeType: 'application/octet-stream', buffer: big13 }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET sent while a second tab opened'); await b.page.click(S + ' .org-send');
  await until(() => putsAt.length >= 1, 20000);
  const tab2 = { ctx: b.ctx, errors: [] };
  tab2.page = await b.ctx.newPage(); tab2.page.on('pageerror', e => tab2.errors.push(e.message));
  await tab2.page.goto(URL0); await tab2.page.waitForSelector('#rolodex .drum-btn'); await tab2.page.evaluate(tools);
  await tab2.page.evaluate(async () => { O.team = await O.space.resume(); O.space.show(true); await O.shell(); });
  await openGeneral(tab2);
  const seen2 = [], two = async () => { const l = (await msgs(tab2)).filter(m => /sent while a second tab/.test(m.text)); seen2.push(...l); return l; };
  r = await until(async () => { const m = (await two()).find(x => x.pending); return m && /another Vdex window/.test(m.note) && m; }, 15000);
  ok('a second tab shows a message whose file the first tab is sending as being sent in another Vdex window, with nothing to press', r && r.buttons.length === 0 && !r.problem, r || seen2.slice(-1));
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.text === 'TEAM-SECRET sent while a second tab opened' && m; }, 60000);
  const gone2 = await until(async () => !(await two()).some(m => m.pending), 15000);
  await sleep(1500); await even(a, b);
  const perChunk = {}; for (const i of putsAt) perChunk[i] = (perChunk[i] || 0) + 1;
  ok('…the first tab sends it: each sealed chunk once, and the others get the message once, with its file', r && r.files.length === 1 && Object.keys(perChunk).join() === '0,1,2,3' && Object.values(perChunk).every(n => n === 1) && (await msgs(a)).filter(m => m.text === 'TEAM-SECRET sent while a second tab opened').length === 1, [perChunk, r]);
  ok('…and the second tab never said the file was lost, nor offered to send the message without it; once it went, it shows it as sent', gone2 === true && !seen2.some(m => m.problem || m.buttons.some(x => /Send without|Discard/.test(x))) && tab2.errors.length === 0, [gone2, seen2.filter(m => m.problem || m.buttons.length).slice(0, 2), tab2.errors]);
  await tab2.page.close(); await b.ctx.unroute(isChunk, slowPut);

  // --- Vdex closed just after a message with files went to the outbox, before its job was let go (two writes) ---
  // (the job is put back as it was in that moment: every file up, the message already handed over)
  await b.page.evaluate(async () => {
    const m = (await O.room('g')).find(x => x.text === 'TEAM-SECRET sent while a second tab opened'), f = m.files[0], db = await O.idb.open();
    await db.put('msgs', ['g', 'j', 'crashed1'], { id: 'crashed1', room: 'g', text: m.text, mentions: [], original: false, at: Date.now() - 60000, items: [{ name: f.name, type: f.type, size: f.size, fid: f.fid, desc: { fid: f.fid, name: f.name, type: f.type, size: f.size, n: f.n, key: f.key, nonce: f.nonce }, thumb: '', w: 0, h: 0, secs: 0, state: 'done' }] });
  });
  await reopen(b); await openGeneral(b); await sleep(3000); await even(a, b); await sleep(1000);
  r = { a: (await msgs(a)).filter(m => m.text === 'TEAM-SECRET sent while a second tab opened').length, b: (await msgs(b)).filter(m => m.text === 'TEAM-SECRET sent while a second tab opened').length, jobs: await b.page.evaluate(async () => (await O.leaks()).msgs.filter(k => k.includes('"j"')).length) };
  ok('a message with files taken up again after Vdex closed between handing it to the outbox and letting its job go is not sent a second time', r.a === 1 && r.b === 1 && r.jobs === 0, r);

  // --- a restart before a file had begun: said plainly, and the rest can go without it ---
  block = 0; seen.length = 0;
  await b.ctx.route(isChunk, watch);
  await attach(b, [{ name: 'TEAM-SECRET one.bin', mimeType: 'application/octet-stream', buffer: big.subarray(0, 300000) }, { name: 'TEAM-SECRET two.bin', mimeType: 'application/octet-stream', buffer: big.subarray(0, 200000) }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET two files'); await b.page.click(S + ' .org-send');
  await until(async () => seen.length >= 1 && /Waiting/.test(((await msgs(b)).pop() || {}).note || ''), 20000);
  block = -1;
  await reopen(b); await openGeneral(b);
  r = await until(async () => { const m = (await msgs(b)).pop(); return m.problem && m; }, 30000);
  ok('a file that had not begun when Vdex was closed cannot go on (it is the person\'s own file): the message says which, and offers to send without it or discard', r && /TEAM-SECRET two\.bin was not kept while Vdex was closed/.test(r.problem) && r.buttons.join() === 'Send without,Discard' && r.files.map(f => f.note).join() === 'Sent,Not kept', r);
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.failed .org-actions button')].find(x => x.textContent === 'Send without').click(); }, S);
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.text === 'TEAM-SECRET two files' && m; }, 20000);
  ok('…Send without sends the words and the file that did arrive', r && r.files.length === 1 && r.files[0].name === 'TEAM-SECRET one.bin', r);
  await b.ctx.unroute(isChunk);

  // --- an upload the server no longer holds (it lets go of one nobody finished): never sent as if it were there ---
  block = 0; seen.length = 0;
  await b.ctx.route(isChunk, watch);
  await attach(b, [{ name: 'TEAM-SECRET three.bin', mimeType: 'application/octet-stream', buffer: big.subarray(0, 250000) }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET a file the server let go'); await b.page.click(S + ' .org-send');
  await until(async () => seen.length >= 1 && /Waiting/.test(((await msgs(b)).pop() || {}).note || ''), 20000);
  await b.ctx.unroute(isChunk);
  const isUpload = u => /^\/org\/t\/[^/]+\/files\/[^/]+$/.test(u.pathname);
  await b.ctx.route(isUpload, route => (route.request().method() === 'GET' ? route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not-found"}' }) : route.continue()));
  const had = (await msgs(a)).length;
  await reopen(b); await openGeneral(b);
  r = await until(async () => { const m = (await msgs(b)).pop(); return m.problem && m; }, 30000);
  ok('an upload the server no longer holds is not sent as if it were there: the message says the file was not kept, and offers to send without it or discard', r && /TEAM-SECRET three\.bin was not kept/.test(r.problem) && r.buttons.join() === 'Send without,Discard' && r.files.map(f => f.note).join() === 'Not kept' && (await msgs(a)).length === had, r);
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.failed .org-actions button')].find(x => x.textContent === 'Discard').click(); }, S);
  r = await until(async () => !(await msgs(b)).some(m => m.problem) && (await b.page.evaluate(async () => ({ jobs: (await O.leaks()).msgs.filter(k => k.includes('"j"')).length, pending: (await O.files.pending(O.team)).length }))), 10000);
  ok('…Discard drops the message, and nothing of it is left waiting on the device', r && r.jobs === 0 && r.pending === 0 && (await msgs(a)).length === had, r);
  await b.ctx.unroute(isUpload);

  // --- a message whose file the server no longer keeps (`file-gone`): named in the members' words, with no Try again ---
  const isMsgPost = u => /^\/org\/t\/[^/]+\/msg$/.test(u.pathname);
  await b.ctx.route(isMsgPost, route => { let fids = []; try { fids = JSON.parse(route.request().postData() || '{}').files || []; } catch (e) { /* none */ } return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not-found', why: 'file', fids }) }); });
  await attach(b, [{ name: 'TEAM-SECRET four.bin', mimeType: 'application/octet-stream', buffer: big.subarray(0, 120000) }]);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET a file kept too long'); await b.page.click(S + ' .org-send');
  r = await until(async () => { const m = (await msgs(b)).pop(); return m.problem && m; }, 30000);
  ok('a message whose file the server no longer keeps says which file, in the Team page’s words, and offers only Discard (Try again would never bring it back)', r && r.problem === 'Not sent. The file “TEAM-SECRET four.bin” was not kept on the server: send it again.' && r.buttons.join() === 'Discard', r);
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.failed .org-actions button')].find(x => x.textContent === 'Discard').click(); }, S);
  await until(async () => !(await msgs(b)).some(m => m.problem), 10000);
  await b.ctx.unroute(isMsgPost);

  // --- what is refused before anything is sent ---
  const before = reserves(b).length;
  r = await b.page.evaluate(s => {
    const big = new File([new Uint8Array(10)], 'TEAM-SECRET feature.mov', { type: 'video/quicktime' }); Object.defineProperty(big, 'size', { value: 200 * 1024 * 1024 + 1 });
    const most = new File([new Uint8Array(10)], 'TEAM-SECRET just fits.mov', { type: 'video/quicktime' }); Object.defineProperty(most, 'size', { value: 200 * 1024 * 1024 });
    const none = new File([], 'TEAM-SECRET empty.txt', { type: 'text/plain' });
    // (B5c: a video over 200 MB is taken where this device can make a review copy of it, and then only as one; spec 375)
    const huge = new File([new Uint8Array(10)], 'TEAM-SECRET archive.zip', { type: 'application/zip' }); Object.defineProperty(huge, 'size', { value: 200 * 1024 * 1024 + 1 });
    const drop = files => { const e = new Event('drop', { bubbles: true, cancelable: true }); e.dataTransfer = { files, types: ['Files'] }; document.querySelector(s + ' .org-chat').dispatchEvent(e); };
    drop([big, huge, none, most]);
    const out = { note: document.querySelector(s + ' .org-composer-note').textContent, bad: document.querySelector(s + ' .org-composer-note').classList.contains('bad'), chips: [...document.querySelectorAll(s + ' .org-chip-name')].map(x => x.textContent), review: typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof OffscreenCanvas === 'function' };
    while (document.querySelector(s + ' .org-chip-x')) document.querySelector(s + ' .org-chip-x').click();
    return { ...out, after: document.querySelectorAll(s + ' .org-chip').length };
  }, S);
  ok('a file over 200 MB is refused when it is chosen (also when dropped on the thread), in words, and so is an empty one; a file of exactly 200 MB is taken; the ✕ removes a file again', /TEAM-SECRET archive\.zip is larger than 200 MB, the most a file in chat can be\./.test(r.note) && /TEAM-SECRET empty\.txt is empty\./.test(r.note) && r.bad && (r.review ? /TEAM-SECRET feature\.mov is larger than 200 MB, so only a review copy can go\./.test(r.note) && r.chips.join() === 'TEAM-SECRET feature.mov,TEAM-SECRET just fits.mov' : /TEAM-SECRET feature\.mov is larger than 200 MB, the most a file in chat can be\./.test(r.note) && r.chips.join() === 'TEAM-SECRET just fits.mov') && r.after === 0 && reserves(b).length === before, r);

  // --- a file is what a teammate sent: only pictures and video of known kinds are shown; everything else is saved ---
  r = await b.page.evaluate(async () => {
    const page = '<!doctype html><title>TEAM-SECRET</title><script>window.opener ? 0 : 0; document.title = "ran in Vdex";<' + '/script><h1>TEAM-SECRET page</h1>';
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" onload="document.title=\'ran in Vdex\'"><script>document.title = "ran in Vdex"<' + '/script><text y="20">TEAM-SECRET</text></svg>';
    const thumb = (await O.room('g')).find(m => m.files.length === 10).files[0].thumb, list = [];   // (a small one: four of them fit a message)
    for (const [name, type, text] of [['TEAM-SECRET page.html', 'text/html', page], ['TEAM-SECRET drawing.svg', 'image/svg+xml', drawing], ['TEAM-SECRET shout.JPG', 'IMAGE/JPEG', null]]) {
      const blob = text === null ? new Blob([Uint8Array.from(atob(thumb.split(',')[1]), ch => ch.charCodeAt(0))], { type: 'image/jpeg' }) : new Blob([text], { type });
      list.push({ ...(await O.files.upload(O.team, { room: 'g', blob, name, type })), thumb, w: 320, h: 213 });
    }
    list[0].thumb = 'data:text/html;base64,PGgxPmhpPC9oMT4='; list.push({ ...list[2], name: 'TEAM-SECRET odd thumb.jpg', thumb: 'javascript:document.title="ran in Vdex"' });
    list.push({ ...list[2], name: 'TEAM-SECRET drawn thumb.jpg', thumb: 'data:image/svg+xml;base64,' + btoa(drawing) });
    list.push({ ...list[0], name: 'TEAM-SECRET ../../where:it*goes?.html', thumb: '' });
    await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET mixed files', files: list }); await O.settle();
    return list.map(f => f.type);
  });
  r = await until(async () => { const m = (await msgs(a)).pop(); return m.text === 'TEAM-SECRET mixed files' && m; }, 20000);
  ok('a file sent as a web page or as an SVG drawing is shown by name and size only, never as a picture, whatever thumbnail its message carries; a thumbnail that is not a JPEG data address is not used', r && r.files.length === 6 && !r.files[0].pic && r.files[0].thumb === '' && !r.files[1].pic && r.files[1].thumb === '' && r.files[2].pic && /^data:image\/jpeg/.test(r.files[2].thumb) && !r.files[3].pic && r.files[3].thumb === '' && r.files[0].name === 'TEAM-SECRET page.html', r && r.files);
  ok('…nor is a thumbnail that is a data address of another kind (an SVG drawing), even on a JPEG: no picture is drawn from it', r && r.files[4].name === 'TEAM-SECRET drawn thumb.jpg' && !r.files[4].pic && r.files[4].thumb === '' && (await a.page.evaluate(s => [...document.querySelectorAll(s + ' img')].every(i => /^(data:image\/jpeg;base64,|blob:)/.test(i.src)), S)), r && r.files[4]);
  await a.page.evaluate(() => { window.__made = []; window.__names = []; const make = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { window.__made.push(String(b && b.type)); return make(b); }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__names.push(this.hasAttribute('download') ? this.getAttribute('download') : null); return click.call(this); }; });
  for (const [i, name] of [[0, 'TEAM-SECRET page.html'], [1, 'TEAM-SECRET drawing.svg'], [5, 'TEAM-SECRET .._.._where_it_goes_.html']]) {
    const pagesBefore = a.ctx.pages().length;
    [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.evaluate(([s, i]) => { [...document.querySelectorAll(s + ' .org-msg')].pop().querySelectorAll('.org-file')[i].click(); }, [S, i])]);
    saved = fs.readFileSync(await dl.path()); await sleep(300);
    r = await a.page.evaluate(() => ({ view: !!document.querySelector('.org-view'), frames: document.querySelectorAll('iframe, object, embed').length, title: document.title, links: [...document.querySelectorAll('a[href^="blob:"]')].length, href: location.href }));
    ok(`a tap on ${name} offers it only as a file to save: no viewer, no frame, no new page, no navigation, and nothing in it runs in Vdex`, dl.suggestedFilename() === name && /TEAM-SECRET/.test(saved.toString()) && !r.view && r.frames === 0 && r.title !== 'ran in Vdex' && a.ctx.pages().length === pagesBefore && r.href === URL0, [dl.suggestedFilename(), r]);
  }
  r = await a.page.evaluate(() => window.__made);
  ok('…and what is handed to the browser to save is a plain file each time: it never carries "web page" or "SVG drawing" as its kind, whatever the sender said', r.length === 3 && r.every(t => t === 'application/octet-stream'), r);
  r = await a.page.evaluate(() => window.__names);
  ok('…through a link that only saves (it carries the download attribute), under the sent name cleaned of what would make it a path or a name a disk refuses', r.join('|') === 'TEAM-SECRET page.html|TEAM-SECRET drawing.svg|TEAM-SECRET .._.._where_it_goes_.html', r);
  await a.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg')].pop().querySelectorAll('.org-file')[2].click(); }, S);
  await a.page.waitForSelector('.sheet .org-view');
  ok('…while a JPEG, however its type is spelt, is shown in an <img>', await a.page.evaluate(() => document.querySelector('.sheet .org-view').tagName === 'IMG'));
  await a.page.evaluate(() => { document.querySelector('.sheet:has(.org-view) .sheet-head [aria-label=Close]').click(); });
  ok('closing the viewer gives the focus back to the file that was opened', await a.page.evaluate(s => document.activeElement === [...document.querySelectorAll(s + ' .org-msg')].pop().querySelectorAll('.org-file')[2], S));

  // --- a background tab ---
  const hide = (d, hidden) => d.page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await a.page.focus(S + ' .org-chat-list'); await a.page.keyboard.press('End');
  ok('(the reader is at the end of the thread, and has read it)', await until(async () => (await unreadOf(a, 'g')).n === 0));
  await hide(a, true);
  await say(b, 'TEAM-SECRET while you were away');
  r = await until(async () => (await unreadOf(a, 'g')).n === 1 && (await texts(a)).includes('TEAM-SECRET while you were away'));
  await sleep(800);
  ok('a thread left open in a background tab shows what arrives but does not read it: the count stays', r === true && (await unreadOf(a, 'g')).n === 1 && (await pill(a)) === '1 new message', [await unreadOf(a, 'g'), await pill(a)]);
  await hide(a, false);
  ok('…until Vdex is in front again', await until(async () => (await unreadOf(a, 'g')).n === 0 && (await pill(a)) === ''));

  // --- a deleted message's files are not offered ---
  await menuOf(b, 'TEAM-SECRET mixed files'); await pickMenu(b, 'Delete');
  r = await b.page.evaluate(() => document.querySelector('.org-ask p').textContent);
  await b.page.click('.org-ask .btn.danger');
  const gone = await until(async () => { const m = (await msgs(a)).find(x => x.gone); return m && m; });
  ok('deleting a message with files says its files go with it, and they are no longer offered to anyone', /and its files with it/.test(r) && gone && gone.files.length === 0, [r, gone]);

  // --- nothing in plain, anywhere ---
  await even(a, b);
  for (const [name, d] of [['the receiver', a], ['the sender', b]]) {
    r = await d.page.evaluate(() => O.leaks());
    ok(`nothing of a file or a message is stored in plain on the device of ${name}: every value is sealed, no name or byte of a file is on disk`, !r.marker && r.plain.length === 0 && r.msgs.length > 0, { marker: r.marker, plain: r.plain });
    ok('…or sent in plain: no request carried a name, a word or a byte of them', d.plainSent.length === 0 && d.elsewhere.length === 0 && (d === a || puts(d).length >= 14), [d.plainSent, d.elsewhere, puts(d).length]);
  }
  const peek = await org.peek({ team: tid });
  ok('the server holds the files as sealed chunks and logged nothing of them', peek.count.files >= 14 && !/TEAM-SECRET/.test(JSON.stringify(org.logs)) && !/TEAM-SECRET/.test(JSON.stringify(peek)), peek.count);
  for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  await a.ctx.close(); await b.ctx.close();
}

/* ============================== d: polling, a gap in the numbers ============================== */
// The waits of polling, a hundred times shorter on the page under test (as in spec 133): a poll every 0.6 s for every
// 60 s, 0.15 s for the 15 s while a chat is on screen.
const fastTimers = () => { const set = window.setTimeout, quick = new Set([60000, 15000, 300000, 600000]); window.setTimeout = (fn, ms, ...rest) => set(fn, quick.has(ms) ? ms / 100 : ms, ...rest); };
async function pollGroup(browser, org) {
  const t = await team(browser, org, 'd', { cyWs: false, cyInit: fastTimers }), { a, b, c, tid } = t;
  let r = await c.page.evaluate(() => O.live.state());
  ok('(the member\'s device has no WebSocket: it polls)', r === 'poll', r);
  await openGeneral(a);
  await say(a, 'TEAM-SECRET to a polling device');
  r = await until(async () => (await pill(c)) === '1 new message' && { card: await texts(c, '#org-stub .org-chat-card'), u: await unreadOf(c), sock: c.requests.filter(q => /live/.test(q) && !/ticket/.test(q)).length }, 15000);
  ok('with WebSockets blocked and no chat open, a new message still arrives by polling: the card shows it and the count rises', r && r.card.join() === 'TEAM-SECRET to a polling device' && r.u.n === 1 && r.u.general === 1, r);
  await openGeneral(c);
  ok('…opening the thread reads it, and the mark reaches the server over a request', await until(async () => (await unreadOf(c, 'g')).n === 0, 15000) && await until(() => c.requests.some(q => /POST \/org\/t\/[^/]+\/read$/.test(q)), 15000), c.requests.slice(-6));
  await say(c, 'TEAM-SECRET from the polling device');
  ok('a message from the polling device reaches the others at once', await waitText(a, 'TEAM-SECRET from the polling device'));
  await say(a, 'TEAM-SECRET an answer');
  ok('…and with the thread open the answer arrives by polling too, and is read', await waitText(c, 'TEAM-SECRET an answer', 15000) && await until(async () => (await unreadOf(c, 'g')).n === 0 && (await c.page.evaluate(() => O.count('g').read)) === 3, 15000), [await texts(c), await unreadOf(c, 'g')]);
  await menuOf(a, 'TEAM-SECRET an answer'); await pickMenu(a, 'Edit'); await a.page.fill(S + ' .org-input', 'TEAM-SECRET an answer, edited'); await a.page.press(S + ' .org-input', 'Enter');
  ok('an edit reaches the polling device', await waitText(c, 'TEAM-SECRET an answer, edited', 15000));
  await menuOf(a, 'TEAM-SECRET to a polling device'); await pickMenu(a, 'Delete'); await a.page.click('.org-ask .btn.danger');
  ok('…and so does a deletion', await until(async () => (await msgs(c))[0].gone, 15000), await texts(c));
  await closeChat(c);
  await menuOf(a, 'TEAM-SECRET from the polling device'); await pickMenu(a, 'Edit TEAM-SECRET cy’s message'); await a.page.fill(S + ' .org-input', 'TEAM-SECRET changed while the thread was shut'); await a.page.press(S + ' .org-input', 'Enter');
  await until(async () => (await msgs(a))[1].note === 'Edited by ada.d'); await sleep(1500);
  await openGeneral(c);
  r = await until(async () => { const m = (await msgs(c))[1]; return m.note && m; }, 15000);
  ok('an edit made while the thread was shut on a device with no socket is there when the thread is opened (the thread asks for its newest page again)', r && r.text === 'TEAM-SECRET changed while the thread was shut' && r.note === 'Edited by ada.d' && r.mine, r);
  await closeChat(c);

  // --- a number the server counts with no message behind it (a message this device refused): no count gets stuck on it ---
  const drop = new Set();
  const isRoom = u => /^\/org\/t\/[^/]+\/room\/g$/.test(u.pathname);
  await c.ctx.route(isRoom, async route => { let res, body; try { res = await route.fetch(); body = await res.json(); } catch { return route.continue().catch(() => {}); } if (drop.size && Array.isArray(body.msgs)) body.msgs = body.msgs.filter(m => !drop.has(m.seq)); return route.fulfill({ response: res, json: body }); });
  drop.add(4);
  await say(a, 'TEAM-SECRET never shown to cy');
  r = await until(async () => (await c.page.evaluate(() => O.count('g'))).seq === 4 && { count: await c.page.evaluate(() => O.count('g')), u: await unreadOf(c, 'g'), card: await texts(c, '#org-stub .org-chat-card') }, 15000);
  ok('(the device knows the room has a fourth message, counts it as the server does, and holds no such message)', r && r.u.n === 1 && !r.card.some(x => /never shown/.test(x)), r);
  await openGeneral(c);
  r = await until(async () => (await c.page.evaluate(() => O.count('g').read)) === 4, 15000);
  ok('opening the thread reads the room up to the number the server counts, though no message is there to see', r === true && !(await texts(c)).some(x => /never shown/.test(x)), [await c.page.evaluate(() => O.count('g')), await texts(c)]);
  ok('…so the count is not stuck: it goes at the next poll', await until(async () => (await unreadOf(c, 'g')).n === 0 && (await pill(c)) === '', 15000), [await unreadOf(c, 'g'), await pill(c)]);
  // …and while the thread is open: such a number arrives as the person reads, and is read with the rest.
  drop.add(5);
  await say(a, 'TEAM-SECRET also never shown to cy');
  r = await until(async () => { const n = await c.page.evaluate(() => O.count('g')); return n.seq === 5 && n.read === 5 && n; }, 15000);
  ok('…and with the thread open, a number that comes with nothing to show is read as it comes: the mark goes past it and no count is left on it', r && (await unreadOf(c, 'g')).n === 0 && (await until(async () => (await pill(c)) === '', 5000)) && !(await texts(c)).some(x => /never shown/.test(x)), [r || await c.page.evaluate(() => O.count('g')), await unreadOf(c, 'g'), await pill(c)]);
  await closeChat(c);
  // (What follows such a number is the modules' business, not the screen's: a message that names it as the one before
  // is taken or refused by sync, spec 133. Here the stand-in hides a message the sender itself holds.)
  await c.ctx.unroute(isRoom);

  // --- a message the device could not fetch yet (the room's page failed: a busy server, a dropped connection) ---
  // The pull says the room has one more; the page that would bring it fails. That number is a message that will come,
  // not one that never will: the thread must not read past it, or it arrives already read, its mention lost.
  let failRoom = true;
  const busy = route => (failRoom ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }) : route.continue());
  await c.ctx.route(isRoom, busy);
  await a.page.evaluate(async cm => { await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET @cy are you free', mentions: [cm] }); await O.settle(); }, t.cmid);
  const n6 = await a.page.evaluate(() => O.count('g').seq);
  await until(async () => (await c.page.evaluate(() => O.count('g'))).seq === n6, 15000);
  await openGeneral(c); await sleep(2500);
  r = { count: await c.page.evaluate(() => O.count('g')), shown: await texts(c) };
  ok('a thread whose newest message could not be fetched does not read past it: the mark stays below the number the server counts', r.count.seq === n6 && r.count.read === n6 - 1 && !r.shown.some(x => /are you free/.test(x)), r);
  await closeChat(c);
  failRoom = false;
  // (the pill is drawn again a moment after the count changes: it is waited for too)
  r = await until(async () => { const u = await unreadOf(c, 'g'), p = await pill(c); return u.n === 1 && u.mention && p === '@ 1 new message' && { u, pill: p, read: await c.page.evaluate(() => O.count('g').read) }; }, 15000);
  ok('…so once it arrives it is unread, and a mention, as it should be', r && r.pill === '@ 1 new message' && r.read === n6 - 1, r || [await unreadOf(c, 'g'), await pill(c)]);
  await c.ctx.unroute(isRoom, busy);
  await openGeneral(c);
  await until(async () => (await c.page.evaluate(() => O.count('g').read)) === n6, 15000);
  await closeChat(c);

  // --- a message held back until its key arrives: the thread does not read past it either ---
  const hold = new Set();
  const holding = async route => { let res, body; try { res = await route.fetch(); body = await res.json(); } catch { return route.continue().catch(() => {}); } if (Array.isArray(body.msgs)) body.msgs = body.msgs.filter(m => !hold.has(m.seq)); return route.fulfill({ response: res, json: body }); };
  await c.ctx.route(isRoom, holding);
  const n7 = n6 + 1; hold.add(n7);
  await say(a, 'TEAM-SECRET sealed with a key cy has not got yet');
  await until(async () => (await c.page.evaluate(() => O.count('g'))).seq === n7, 15000);
  // (kept as js/org/sync.js keeps a message whose key has not arrived: its row in the cache, marked as waiting for it)
  await c.page.evaluate(async n => { const db = await O.idb.open(); await db.put('msgs', ['g', n], { seq: n, id: 'AAAAAAAAAAAAAAAAAAAAAA', ver: 1, ok: false, why: 'epoch' }); }, n7);
  await openGeneral(c); await sleep(2500);
  r = await c.page.evaluate(() => O.count('g'));
  ok('…nor past a message this device holds back until its key arrives', r.seq === n7 && r.read === n6, r);
  await closeChat(c);
  await c.ctx.unroute(isRoom, holding);

  // --- the Team page's card on a device that polls: an edit and a deletion reach it too ---
  await say(a, 'TEAM-SECRET my home address is 1 Example Street');
  await say(a, 'TEAM-SECRET a card line');
  const card2 = async () => (await texts(c, '#org-stub .org-chat-card')).slice(-2).join('|');
  await until(async () => (await card2()) === 'TEAM-SECRET my home address is 1 Example Street|TEAM-SECRET a card line', 15000);
  await menuOf(a, 'TEAM-SECRET my home address'); await pickMenu(a, 'Delete'); await a.page.click('.org-ask .btn.danger');
  await menuOf(a, 'TEAM-SECRET a card line'); await pickMenu(a, 'Edit'); await a.page.fill(S + ' .org-input', 'TEAM-SECRET a card line, edited'); await a.page.press(S + ' .org-input', 'Enter');
  r = await until(async () => (await card2()) === '(deleted)|TEAM-SECRET a card line, edited', 15000);
  ok('with only the Team page open on a device that polls, a deletion and an edit reach its General card: the deleted words leave the screen', r === true, await card2());

  // --- a second tab of the polling device: it follows the first, which alone asks the server. The first shows no chat at
  // all here, so what the second shows comes of its own asking (its threads and card ask the leading tab, as a
  // "Check again" does) and of each pull the leading tab tells it of ---
  await c.page.evaluate(() => { O.cardOff(); });
  const c2 = { ctx: c.ctx, errors: [] };
  await openPage(c2);
  r = await c2.page.evaluate(async () => { O.team = await O.space.resume(); O.space.show(true); await O.shell(); return O.team._.leader; });
  ok('(a second tab of the polling device follows the first, which leads)', r === false && (await c.page.evaluate(() => O.team._.leader)) === true, r);
  const card3 = async () => (await texts(c2, '#org-stub .org-chat-card')).slice(-1).join('|');
  await say(a, 'TEAM-SECRET a line for the second tab');
  ok('(a new message reaches the second tab\'s General card)', await until(async () => (await card3()) === 'TEAM-SECRET a line for the second tab', 15000), await card3());
  await menuOf(a, 'TEAM-SECRET a line for the second tab'); await pickMenu(a, 'Edit'); await a.page.fill(S + ' .org-input', 'TEAM-SECRET a line for the second tab, edited'); await a.page.press(S + ' .org-input', 'Enter');
  r = await until(async () => (await card3()) === 'TEAM-SECRET a line for the second tab, edited', 15000);
  ok('in a tab that follows another, the General card asks for the room\'s newest page after each poll, as the leading tab\'s would: an edit reaches it', r === true, await card3());
  await openGeneral(c2);
  const n8 = await a.page.evaluate(() => O.count('g').seq);
  await say(a, 'TEAM-SECRET read in the second tab');
  const n9 = await until(async () => { const n = await a.page.evaluate(() => O.count('g').seq); return n > n8 && n; }, 15000);   // (the number the server gave it)
  r = await until(async () => { const n = await c2.page.evaluate(() => O.count('g')); return n.seq === n9 && n.read === n9 && n; }, 15000);
  ok('…and its open thread fetches the newest page through the leading tab, so it reads up to the number the server counts', !!n9 && !!r && (await texts(c2)).includes('TEAM-SECRET read in the second tab'), [n8, n9, r || await c2.page.evaluate(() => O.count('g'))]);
  await menuOf(a, 'TEAM-SECRET read in the second tab'); await pickMenu(a, 'Delete'); await a.page.click('.org-ask .btn.danger');
  ok('…and a deletion reaches that thread too', await until(async () => (await msgs(c2)).slice(-1)[0].gone, 15000), await texts(c2));
  ok('no script error in the second tab', c2.errors.length === 0, c2.errors);
  await c2.page.close();

  for (const d of [a, c]) ok('no script error on a device', d.errors.length === 0, d.errors);
  ok('nothing was sent in plain by the polling device either', c.plainSent.length === 0 && !(await c.page.evaluate(() => O.leaks())).marker, c.plainSent);
  await a.ctx.close(); await b.ctx.close(); await c.ctx.close();
}

/* ============================== e: 320 px at Extra large, and desktop width ============================== */
async function layoutGroup(browser, org) {
  const a = await newDevice(browser, { viewport: { width: 1280, height: 800 } });
  const b = await newDevice(browser, { viewport: { width: 320, height: 640 }, more: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
  await startTeam(org, a, 'ada.e@example.com');
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET a booking with a long name for a long day at the harbour', date: O.today(4), status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
  await joinTeam(org, a, b, 'bea.e@example.com', ['bookings']);
  for (const d of [a, b]) { await d.page.evaluate(() => O.shell()); await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket')); }
  await b.page.evaluate(() => { document.documentElement.dataset.text = 'xlarge'; });
  const font = await b.page.evaluate(() => getComputedStyle(document.body).fontFamily + ' / ' + getComputedStyle(document.documentElement).fontSize);
  // What must hold of a screen at any width: nothing wider than the screen, nothing sideways-scrolling, every control
  // big enough to tap and inside the screen, no text cut off.
  const fits = (d, scope) => d.page.evaluate(sc => {
    const root = document.querySelector(sc), W = document.documentElement.clientWidth, bad = [];
    if (!root) return ['no ' + sc];
    if (document.documentElement.scrollWidth > W + 1) bad.push('the page scrolls sideways: ' + document.documentElement.scrollWidth);
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.closest('[hidden]') || !el.getClientRects().length) continue;
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el), name = el.tagName.toLowerCase() + '.' + String(el.className && el.className.baseVal !== undefined ? '' : el.className).replace(/ /g, '.');
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden') continue;
      if (r.right > W + 1 || r.left < -1) bad.push(name + ' is off the screen: ' + Math.round(r.left) + '…' + Math.round(r.right));
      if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== 'visible' && !el.matches('textarea, input, svg, svg *')) bad.push(name + ' scrolls sideways: ' + el.scrollWidth + ' in ' + el.clientWidth);
      if (el.matches('button, [role=menuitem], [role=option], textarea, input[type=checkbox], summary') && !el.disabled) { const box = el.matches('input[type=checkbox]') ? el.closest('label').getBoundingClientRect() : r; if (box.height < 43.5 || (box.width < 43.5 && !el.matches('input[type=checkbox]'))) bad.push(name + ' is too small to tap: ' + Math.round(box.width) + '×' + Math.round(box.height)); }
    }
    return bad;
  }, scope);
  const shot = (d, name) => (process.env.S ? d.page.screenshot({ path: path.join(process.env.S, name) }).catch(() => {}) : null);

  await openGeneral(a); await say(a, 'TEAM-SECRET short'); await say(a, 'TEAM-SECRET a much longer message that has to wrap over several lines on a narrow phone, with Averyveryverylongwordthatcannotbreakanywherenaturally_and_a_link_https://example.com/a/very/long/path/that/goes/on/and/on in it');
  const p = await photo(a, 1600, 1200, 5);
  await attach(a, [{ name: 'TEAM-SECRET a photo with quite a long file name 2026-12-02 at 10.31.22.jpg', mimeType: 'image/jpeg', buffer: p }, { name: 'TEAM-SECRET call sheet final FINAL v3 (approved by client).pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 TEAM-SECRET') }]);
  await a.page.fill(S + ' .org-input', 'TEAM-SECRET with files @'); await a.page.waitForSelector(S + ' .org-mentions:not([hidden])');
  let bad = await fits(a, S); await shot(a, '135-desktop-compose.png');
  ok('desktop width: the thread with the composer, two chosen files and the mention list open fits', bad.length === 0, bad);
  await a.page.keyboard.press('Enter'); await a.page.click(S + ' .org-send');
  await until(async () => { const m = (await msgs(b, '#org-stub .org-chat-card')).pop(); return m && m.files.length === 2; }, 30000);

  bad = await fits(b, '#org-stub'); await shot(b, '135-phone-card.png');
  ok(`320 px at Extra large text (${font}): the Team page's General card, with its count, its latest lines (a photo and a file among them) and its composer, fits`, bad.length === 0, bad);
  await b.page.tap('#org-stub .org-chat-card .org-chat-card-tools button'); await b.page.waitForSelector(S + ' .org-chat-foot form');
  await until(async () => (await msgs(b)).length === 3);
  bad = await fits(b, S); await shot(b, '135-phone-thread.png');
  ok('…the thread fits: long words and long file names wrap, the photo stays inside its message', bad.length === 0, bad);
  let r = await b.page.evaluate(s => { const l = document.querySelector(s + ' .org-chat-list').getBoundingClientRect(), f = document.querySelector(s + ' .org-chat-foot').getBoundingClientRect(), sh = document.querySelector(s).getBoundingClientRect(); return { list: Math.round(l.height), foot: Math.round(f.height), footEnd: Math.round(f.bottom), sheetEnd: Math.round(sh.bottom), h: innerHeight }; }, S);
  ok('…the composer stays on screen under the messages, and the messages keep room to be read', r.footEnd <= r.h + 1 && r.list >= 120, r);
  await b.page.fill(S + ' .org-input', 'TEAM-SECRET typed on a phone'); await b.page.press(S + ' .org-input', 'Enter');
  r = await b.page.inputValue(S + ' .org-input');
  ok('on a touch screen Enter starts a new line (it does not send); the Send button sends', r === 'TEAM-SECRET typed on a phone\n' && (await msgs(b)).length === 3, r);
  await attach(b, [{ name: 'TEAM-SECRET another long file name from the phone camera roll IMG_20261202_103122_HDR.jpg', mimeType: 'image/jpeg', buffer: p }]);
  await b.page.focus(S + ' .org-input'); await b.page.keyboard.type('@');
  await b.page.waitForSelector(S + ' .org-mentions:not([hidden])');
  bad = await fits(b, S); await shot(b, '135-phone-compose.png');
  ok('…the composer with a chosen photo, the choice of level and the mention list open fits', bad.length === 0, bad);
  await b.page.keyboard.press('Escape'); await b.page.keyboard.press('Backspace');
  await b.page.tap(S + ' .org-send');
  await until(async () => (await msgs(b)).filter(m => !m.pending).length === 4, 30000);
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.mine .org-msg-more')].pop().click(); }, S); await b.page.waitForSelector(S + ' .org-menu');
  bad = await fits(b, S); await shot(b, '135-phone-menu.png');
  ok('…the menu of a message fits', bad.length === 0, bad);
  await pickMenu(b, 'Delete'); await b.page.waitForSelector('.org-ask');
  bad = await fits(b, '.sheet:has(.org-ask)');
  ok('…the question before a deletion fits', bad.length === 0, bad);
  await b.page.tap('.org-ask .btn.ghost');
  await b.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg.mine .org-msg-more')].pop().click(); }, S); await pickMenu(b, 'Edit');
  bad = await fits(b, S);
  ok('…the composer while a message is edited fits', bad.length === 0, bad);
  await b.page.tap(S + ' .org-editing button');
  await b.page.evaluate(s => { document.querySelector(s + ' .org-file.pic').click(); }, S); await b.page.waitForSelector('.sheet .org-view');
  await b.page.evaluate(() => document.querySelector('.sheet .org-view').decode().catch(() => {}));
  bad = await fits(b, '.sheet:has(.org-view)'); await shot(b, '135-phone-photo.png');
  ok('…an opened photo fits the screen', bad.length === 0, bad);
  await b.page.evaluate(() => { document.querySelector('.sheet:has(.org-view) .sheet-head [aria-label=Close]').click(); });
  await org.hooks({ mayWrite: 'read-only' });
  await b.page.evaluate(async () => { await O.outbox.message(O.team, { room: 'g', text: 'TEAM-SECRET shut' }); });
  await b.page.waitForSelector(S + ' .org-chat-shut', { timeout: 15000 });
  bad = await fits(b, S);
  ok('…the read-only line in place of the composer fits', bad.length === 0, bad);
  await org.hooks({ reset: true });
  await closeChat(b);
  await openBooking(b);
  bad = await fits(b, S);
  ok('…a booking\'s thread under a long title fits', bad.length === 0, bad);
  await closeChat(b);

  await until(async () => (await msgs(a)).length >= 4);
  bad = await fits(a, S); await shot(a, '135-desktop-thread.png');
  ok('desktop width: the thread fits, and a message is no wider than is good to read', bad.length === 0 && (await a.page.evaluate(s => Math.max(...[...document.querySelectorAll(s + ' .org-msg')].map(m => m.getBoundingClientRect().width)), S)) <= 34 * 16 + 1, bad);
  await closeChat(a);
  bad = await fits(a, '#org-stub');
  ok('desktop width: the Team page\'s card fits', bad.length === 0, bad);
  for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  await a.ctx.close(); await b.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
  try {
    if (want('a')) await threadsGroup(browser, org);
    if (want('b')) await offlineGroup(browser, org);
    if (want('c')) await filesGroup(browser, org);
    if (want('d')) await pollGroup(browser, org);
    if (want('e')) await layoutGroup(browser, org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
