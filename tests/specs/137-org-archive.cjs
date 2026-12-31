// Vdex for Organisations, the archive of a finished booking and Download everything (docs/organisations-design.md §14,
// §22.5: track C), and the zip writer under both (js/zip-write.js). Real devices (browser contexts) in one team,
// against the real organisation Worker in workerd (tests/org-harness.cjs), through the screens of js/org/archive.js.
//
// The shell (track U1) is not in this worktree, so this spec stands in for it: `O.shell` below does what shell.js does
// for the archive and nothing more. It opens the team, calls archive.start() once, and fills window.vdexTeam's slots
// (archiveCard, everythingButton, offers) with archive.js's card(), everythingButton() and offers(), in a stand-in
// Team page. Every case goes through those, so the real shell can take the stand-in's place unchanged.
//
// Google is stood in for here (no test talks to Google): its sign-in library and its Drive answer from this file, at
// their real addresses, so the page's own rules for what it may load and reach (its Content-Security-Policy) apply as
// they do in the wild. The stand-in keeps every byte it is sent; the zips it ends up holding are opened with the
// system's unzip and with Python's zipfile, and every file in them is compared with what was sent in the chat.
//
// What must hold: nothing is archived or deleted without a person's tap; the copy is confirmed before the server is
// asked to drop the booking's chat and files; the zip opens in an ordinary unzip tool; parts where no stream to disk
// exists, and the screen says how many; the Google account is named before an upload; Download everything gives a
// member every record, message and file they can read, with a README that says what importing team.json replaces.
// ORG137=<letters> runs some groups only (z: the zip writer; a: Archive now; b: Save to this device; c: Download
// everything; d: what must not happen, and what goes wrong; e: 320 px at Extra large, and desktop width; f: a file
// that does not open; u: a booking's shoot days' chats go into its copy, B5b).
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1800) : ''));
const want = g => !process.env.ORG137 || process.env.ORG137.includes(g);
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const MiB = 1024 * 1024;
const CHUNK = /\/org\/t\/[^/]+\/files\/[^/]+\/\d+$/;   // GET …/files/<file>/<n>: one sealed chunk of a file
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-137-'));
// The bytes of a test file, the same in the page (O.bytes) and here: so a file that comes out of a zip can be compared.
const bytesOf = (n, seed = 7) => { const b = Buffer.alloc(n); let v = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < n; i++) { v ^= v << 13; v ^= v >>> 17; v ^= v << 5; b[i] = v & 255; } b.write('TEAM-SECRET file body', 100); return b; };

/* ------------------------------------------------ opening a zip, as anyone would ------------------------------------------------ */
// unzip and Python read a zip from the list of contents at its end. Other readers (the ones that read a zip as it
// arrives) go by what stands in front of and behind each file. strict() reads it that way too: every file's own
// header and, for a streamed file, the sizes and check that follow its bytes must say what the list at the end says,
// each file must begin where the one before ended, and every field must be as long as it says. → what is wrong.
function strict(buf) {
  try {
    const bad = [], u16 = o => buf.readUInt16LE(o), u32 = o => buf.readUInt32LE(o), u64 = o => Number(buf.readBigUInt64LE(o)), FOUR = 0xFFFFFFFF;
    const eocd = buf.length - 22; if (u32(eocd) !== 0x06054b50) return ['no end record at the end'];
    let count = u16(eocd + 10), size = u32(eocd + 12), start = u32(eocd + 16);
    if (count === 0xFFFF || size === FOUR || start === FOUR) {
      const loc = eocd - 20; if (u32(loc) !== 0x07064b50) return ['no Zip64 locator before the end record'];
      const at = u64(loc + 8); if (u32(at) !== 0x06064b50 || u64(at + 4) !== 44) return ['no Zip64 end record where the locator points'];
      count = u64(at + 32); size = u64(at + 40); start = u64(at + 48);
      if (u64(at + 24) !== count || at !== start + size || loc !== at + 56) bad.push('the Zip64 end records do not follow the list of contents');
    } else if (eocd !== start + size) bad.push('the end record does not follow the list of contents');
    let c = start, next = 0;
    for (let i = 0; i < count; i++) {
      if (u32(c) !== 0x02014b50) { bad.push('file ' + i + ': not in the list of contents'); break; }
      const flags = u16(c + 8), method = u16(c + 10), crc = u32(c + 16), nlen = u16(c + 28), xlen = u16(c + 30), clen = u16(c + 32); let csize = u32(c + 20), usize = u32(c + 24), at = u32(c + 42);
      const name = buf.subarray(c + 46, c + 46 + nlen).toString(), xend = c + 46 + nlen + xlen; let x = c + 46 + nlen;
      while (x + 4 <= xend) { const id = u16(x), len = u16(x + 2); if (id === 1) { let p = x + 4; if (usize === FOUR) { usize = u64(p); p += 8; } if (csize === FOUR) { csize = u64(p); p += 8; } if (at === FOUR) { at = u64(p); p += 8; } if (p !== x + 4 + len) bad.push(name + ': the Zip64 field in the list of contents is not as long as it says'); } x += 4 + len; }
      if (x !== xend) bad.push(name + ': the extra fields in the list of contents do not fill their length');
      if (method !== 0 || csize !== usize || !(flags & 0x0800)) bad.push(name + ': not stored as it is, with a UTF-8 name');
      if (at !== next) bad.push(name + ': does not begin where the file before it ended');
      if (u32(at) !== 0x04034b50) { bad.push(name + ': no header of its own'); break; }
      const lcrc = u32(at + 14), lnlen = u16(at + 26), lxlen = u16(at + 28), lxend = at + 30 + lnlen + lxlen; let lcs = u32(at + 18), lus = u32(at + 22), big = false, lx = at + 30 + lnlen;
      if (u16(at + 6) !== flags || u16(at + 8) !== method || buf.subarray(at + 30, at + 30 + lnlen).toString() !== name) bad.push(name + ': its own header and the list of contents differ');
      while (lx + 4 <= lxend) { const id = u16(lx), len = u16(lx + 2); if (id === 1) { big = true; if (len !== 16) bad.push(name + ': the Zip64 field in its own header is not 16 bytes'); else { lus = u64(lx + 4); lcs = u64(lx + 12); } } lx += 4 + len; }
      if (lx !== lxend) bad.push(name + ': the extra fields in its own header do not fill their length');
      let end = lxend + csize;
      if (flags & 8) {
        if (lcrc !== 0 || lus !== 0 || lcs !== 0) bad.push(name + ': a streamed file must not say its size in front');
        if (u32(end) !== 0x08074b50) bad.push(name + ': nothing follows its bytes to say its size and check');
        else if (u32(end + 4) !== crc || (big ? u64(end + 8) : u32(end + 8)) !== csize || (big ? u64(end + 16) : u32(end + 12)) !== usize) bad.push(name + ': what follows its bytes does not say what the list of contents says');
        end += big ? 24 : 16;
      } else if (lcrc !== crc || lus !== usize || lcs !== csize) bad.push(name + ': its own header does not say what the list of contents says');
      next = end; c = xend + clen;
    }
    if (next !== start) bad.push('the list of contents does not follow the last file');
    if (c !== start + size) bad.push('the list of contents is not as long as the end record says');
    return bad;
  } catch (e) { return ['cannot be read: ' + e.message]; }
}
// → { ok: unzip -t found no error, py: what Python's zipfile says, files: { name: Buffer } as unzip wrote them out }
function unzipAll(buf) {
  const dir = fs.mkdtempSync(path.join(TMP, 'z-')), file = path.join(dir, 'a.zip'), out = path.join(dir, 'out'); fs.writeFileSync(file, buf); fs.mkdirSync(out);
  let test = '', py = {};
  try { test = execFileSync('unzip', ['-t', file], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }); execFileSync('unzip', ['-q', '-o', file, '-d', out], { maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { test = 'FAILED: ' + (e.stdout || '') + (e.stderr || e.message); }
  try { py = JSON.parse(execFileSync('python3', ['-I', '-c', 'import zipfile,sys,json\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({"bad": z.testzip(), "names": z.namelist(), "sizes": [i.file_size for i in z.infolist()]}))', file], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] })); } catch (e) { py = { bad: 'python: ' + String(e.stderr || e.message).slice(-300) }; }
  const files = {}, walk = (d, rel) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), r = rel ? rel + '/' + n : n; if (fs.statSync(p).isDirectory()) walk(p, r); else files[r] = fs.readFileSync(p); } };
  walk(out, '');
  return { ok: /No errors detected/.test(test), test: test.slice(-400), py, files, names: Object.keys(files).sort(), strict: strict(buf) };
}
// It opens: unzip found no error, Python found none, both found the same files, and it is well formed read from the front.
const opens = z => z.ok && z.py.bad === null && z.py.names.length === z.names.length && z.strict.length === 0;

/* ------------------------------------------------ the page's tools ------------------------------------------------ */
const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { team: null, opts: undefined };
  for (const m of ['api', 'keys', 'proto', 'space', 'sync', 'outbox', 'live', 'files']) O[m] = await at(m);
  O.store = await import('./js/store.js'); O.util = await import('./js/util.js');
  O.settle = async (t = O.team, ms = 15000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > end) return v; await new Promise(res => setTimeout(res, 40)); } };
  O.day = (off = 0, months = 0) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setMonth(d.getMonth() + months); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  O.try = async fn => { try { return { ok: await fn() }; } catch (e) { return { err: { name: e && e.name, code: e && e.code, message: e && e.message } }; } };
  O.bytes = (n, seed = 7) => { const b = new Uint8Array(n); let v = (seed * 2654435761) >>> 0 || 1; for (let i = 0; i < n; i++) { v ^= v << 13; v ^= v >>> 17; v ^= v << 5; b[i] = v & 255; } b.set(new TextEncoder().encode('TEAM-SECRET file body'), 100); return b; };
  O.set = (list, id, patch) => O.store.update(db => { const r = db[list].find(x => x.id === id); Object.assign(r, patch); r.updatedAt = Date.now(); });
  O.pullNow = () => O.sync.pull(O.team, { why: 'test' });
  O.roomOf = id => 'b.' + O.team._.ridKey.get('booking:' + id);
  O.say = async (room, text, more = {}) => { const r = await O.outbox.message(O.team, { room, text, ...more }); await O.settle(); return r.id; };
  // A message with files: each { name, type, n, seed } is made of O.bytes(n, seed), sealed and sent in chunks.
  O.send = async (room, text, specs) => { const files = []; for (const s of specs) files.push(await O.files.upload(O.team, { room, blob: new Blob([O.bytes(s.n, s.seed)], { type: s.type }), name: s.name, type: s.type })); return O.say(room, text, { files }); };
  O.b64 = async blob => { const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  // A file the stand-in pickers wrote (in the browser's own private folder), as base64.
  O.picked = async (...names) => { let d = await navigator.storage.getDirectory(); for (const n of names.slice(0, -1)) d = await d.getDirectoryHandle(n); return O.b64(await (await d.getFileHandle(names[names.length - 1])).getFile()); };
  O.pickedNames = async dir => { let d = await navigator.storage.getDirectory(); if (dir) d = await d.getDirectoryHandle(dir); const out = []; for await (const [n] of d.entries()) out.push(n); return out.sort(); };
  O.said = [];
  new MutationObserver(ms => { for (const m of ms) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement, live = el && el.closest && el.closest('#sr-live'); if (live && live.textContent.trim()) O.said.push(live.textContent.trim()); } }).observe(document.body, { childList: true, subtree: true, characterData: true });
  /* ---- the stand-in for U1's shell: what shell.js does for the archive, and nothing more ---- */
  O.shell = async () => {
    const archive = O.archive = await import('./js/org/archive.js');
    await archive.start();                                             // once the team is open
    // (the real shell passes nothing more; O.opts is how a case makes parts small enough to test)
    window.vdexTeam = { archiveCard: el => archive.card(el, O.opts), everythingButton: () => archive.everythingButton(O.opts), offers: el => archive.offers(el, O.opts), archiveWaiting: () => archive.waiting(), bannerText: b => archive.bannerText(b) };
    if (O.cardOff) { O.cardOff(); O.offersOff(); }                     // a page drawn again lets go of what it drew before
    const old = document.getElementById('org-stub'); if (old) old.remove();
    const page = document.createElement('div'); page.id = 'org-stub'; page.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 14px;z-index:50;box-sizing:border-box';
    page.append(Object.assign(document.createElement('h1'), { textContent: 'Team' }));
    document.body.append(page);
    O.cardOff = window.vdexTeam.archiveCard(page);                     // the Team page's Archive card
    const row = document.createElement('div'); row.id = 'org-stub-all'; row.append(window.vdexTeam.everythingButton()); page.append(row);
    const off = document.createElement('div'); off.id = 'org-stub-offers'; page.append(off);
    O.offersOff = window.vdexTeam.offers(off);                         // what the last week's banner offers
    return Object.keys(archive).sort().join();
  };
  return true;
};
// Pickers a browser may have, stood in for: 'none' takes them away (Firefox, Safari and the phones have none), 'opfs'
// answers them from the browser's own private folder, so a "picked" file can be read back.
const PICKERS = {
  none: () => { window.showDirectoryPicker = undefined; window.showSaveFilePicker = undefined; },
  opfs: () => {
    window.__picked = [];
    window.showDirectoryPicker = async o => {
      window.__picked.push(['folder', o && o.mode, !!(navigator.userActivation && navigator.userActivation.isActive)]); if (window.__pickRefuse) { const e = new Error('closed'); e.name = 'AbortError'; throw e; }
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Archive folder', { create: true });
      // __pickShort: a disk that keeps less of a file than was written to it
      return window.__pickShort ? { name: dir.name, getFileHandle: async (n, opt) => { const fh = await dir.getFileHandle(n, opt); return { name: n, createWritable: () => fh.createWritable(), getFile: async () => { const f = await fh.getFile(); return new File([f.slice(0, f.size - 5)], n); } }; } } : dir;
    };
    window.showSaveFilePicker = async o => { window.__picked.push(['file', o && o.suggestedName, !!(navigator.userActivation && navigator.userActivation.isActive)]); if (window.__pickRefuse) { const e = new Error('closed'); e.name = 'AbortError'; throw e; } return (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }); };
  },
};

let ips = 0, dls = 0;
async function newDevice(browser, { pickers = 'none', viewport = { width: 420, height: 860 }, more = {} } = {}) {
  const ip = '10.137.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: { 'X-Test-IP': ip }, acceptDownloads: true, ...more });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  await ctx.addInitScript(PICKERS[pickers]);
  const d = { ctx, ip, errors: [], requests: [], plainSent: [], timeline: [], downloads: [], dialogs: [] };
  // every request to the organisation's server: what was asked, and whether its body carried anything in plain
  ctx.on('request', q => { const u = new URL(q.url()); if (!u.pathname.startsWith('/org')) return; const line = q.method() + ' ' + u.pathname; d.requests.push(line); if (/\/archive$/.test(u.pathname)) d.timeline.push('archive'); const body = q.postDataBuffer(); if ((body && body.includes('TEAM-SECRET')) || /TEAM-SECRET/i.test(decodeURIComponent(u.pathname + u.search))) d.plainSent.push(line); });
  await openPage(d);
  return d;
}
async function openPage(d) {
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => { d.dialogs.push(x.message()); x.accept(); });
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) { if (!/Failed to load resource|net::ERR_/.test(t)) d.errors.push(t); } });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  page.on('download', dl => { const p = path.join(TMP, 'dl-' + (++dls)), entry = { name: dl.suggestedFilename(), path: p, done: false }; d.downloads.push(entry); dl.saveAs(p).then(() => { entry.done = true; }, e => { entry.failed = String(e); }); });
  await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(tools);
  return page;
}
const saved = async (d, n) => { await until(() => d.downloads.length >= n && d.downloads.every(x => x.done || x.failed), 30000); return d.downloads.map(x => ({ name: x.name, bytes: x.done ? fs.readFileSync(x.path) : Buffer.alloc(0) })); };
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
const even = async (...ds) => { for (let i = 0; i < 2; i++) for (const d of ds) await d.page.evaluate(async () => { await O.settle(); await O.pullNow(); await O.settle(); }); };

/* ------------------------------------------------ Google, stood in for ------------------------------------------------ */
// The sign-in library: it answers a request for a sign-in the way Google's does, and keeps what it was asked.
const GIS = `window.__gis = window.__gis || { inits: [], asks: [] };
window.google = { accounts: { oauth2: { initTokenClient(cfg) { __gis.inits.push({ client_id: cfg.client_id, scope: cfg.scope });
  return { requestAccessToken(o) { __gis.asks.push({ ...(o || {}), tapped: !!(navigator.userActivation && navigator.userActivation.isActive) });
    setTimeout(() => { const no = window.__gisError; if (no) return cfg.error_callback({ type: no });
      cfg.callback({ access_token: o && o.prompt === 'select_account' ? 'TEST-ONLY-sign-in-other' : 'TEST-ONLY-sign-in-one', expires_in: 3600, scope: cfg.scope }); }, 30); } }; } } } };`;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Location, Range', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
// The Drive: whose it is by the sign-in it is shown, its folders, its upload sessions, and the files it ends up with.
// g.fail: { short (it keeps less than it was sent), dropAt (the n-th piece is cut off half way, once), about (a status
// the account question answers with), full (the upload is refused: no room) }; g.slow: ms each piece takes;
// g.beforeLast: run before the last piece is answered.
async function fakeGoogle(d, accounts = { 'TEST-ONLY-sign-in-one': 'ada.drive@example.com', 'TEST-ONLY-sign-in-other': 'studio.drive@example.com', 'TEST-ONLY-personal': 'ada.personal@example.com' }) {
  const g = d.google = { calls: [], lib: 0, folders: [], files: [], sessions: new Map(), pieces: [], fail: {}, slow: 0, beforeLast: null, unsigned: [] };
  await d.ctx.route('https://accounts.google.com/gsi/client*', route => { g.lib++; route.fulfill({ status: 200, contentType: 'text/javascript', body: GIS }); });
  await d.ctx.route('https://www.googleapis.com/**', async route => {
    const q = route.request(), u = new URL(q.url()), m = q.method(), who = accounts[String(q.headers().authorization || '').replace(/^Bearer /, '')] || '';
    const json = (status, body, headers = {}) => route.fulfill({ status, headers: { ...CORS, 'Content-Type': 'application/json; charset=UTF-8', ...headers }, body: JSON.stringify(body) });
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    g.calls.push(m + ' ' + u.pathname + (u.searchParams.get('upload_id') ? ' ' + (q.headers()['content-range'] || '') : ''));
    const session = u.searchParams.get('upload_id');
    if (!session && !who) { g.unsigned.push(m + ' ' + u.pathname); return json(401, { error: { code: 401 } }); }
    if (u.pathname === '/drive/v3/about') { d.timeline.push('who'); return g.fail.about ? json(g.fail.about, { error: { code: g.fail.about } }) : json(200, { user: { displayName: 'A person', emailAddress: who } }); }
    if (u.pathname === '/drive/v3/files' && m === 'GET') { const name = (/name='([^']*)'/.exec(u.searchParams.get('q') || '') || [])[1]; return json(200, { files: g.folders.filter(f => f.owner === who && f.name === name).map(f => ({ id: f.id, name: f.name })) }); }
    if (u.pathname === '/drive/v3/files' && m === 'POST') { const b = JSON.parse(q.postData() || '{}'), f = { id: 'folder-' + (g.folders.length + 1), name: b.name, type: b.mimeType, owner: who }; g.folders.push(f); return json(200, { id: f.id }); }
    if (u.pathname === '/upload/drive/v3/files' && m === 'POST') {
      if (g.fail.full) return json(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } });
      const id = 'up-' + (g.sessions.size + 1); g.sessions.set(id, { meta: JSON.parse(q.postData() || '{}'), owner: who, parts: [], size: 0, n: 0 }); d.timeline.push('upload');
      return route.fulfill({ status: 200, headers: { ...CORS, Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=' + id }, body: '' });
    }
    if (u.pathname === '/upload/drive/v3/files' && m === 'PUT' && g.sessions.has(session)) {
      const s = g.sessions.get(session), range = q.headers()['content-range'] || '', body = q.postDataBuffer() || Buffer.alloc(0);
      const held = () => route.fulfill({ status: 308, headers: { ...CORS, ...(s.size ? { Range: 'bytes=0-' + (s.size - 1) } : {}) }, body: '' });
      const ask = /^bytes \*\/(\*|\d+)$/.exec(range), put = /^bytes (\d+)-(\d+)\/(\*|\d+)$/.exec(range);
      if (!ask && !put) return json(400, { error: 'range' });
      const total = (ask || put)[ask ? 1 : 3];
      if (put) {
        if (Number(put[1]) !== s.size || Number(put[2]) - Number(put[1]) + 1 !== body.length) return json(400, { error: 'not where the upload stands: ' + range + ' at ' + s.size });
        if (total === '*' && body.length % (256 * 1024)) return json(400, { error: 'a piece that is not the last must be a multiple of 256 KiB' });
        g.pieces.push(body.length);
        if (g.slow) await sleep(g.slow);
        if (g.fail.dropAt === ++s.n) { g.fail.dropAt = 0; const half = Math.floor(body.length / 2 / (256 * 1024)) * 256 * 1024; s.parts.push(body.subarray(0, half)); s.size += half; g.dropped = half; return route.abort('connectionreset'); }
        s.parts.push(body); s.size += body.length;
      }
      if (total !== '*' && s.size === Number(total)) {
        if (g.beforeLast) { const fn = g.beforeLast; g.beforeLast = null; await fn(); }
        const bytes = Buffer.concat(s.parts), f = { id: 'file-' + (g.files.length + 1), name: s.meta.name, parents: s.meta.parents, type: s.meta.mimeType, owner: s.owner, bytes, size: g.fail.short ? bytes.length - 7 : bytes.length };
        g.files.push(f); d.timeline.push('copy:' + f.name);
        return json(200, { id: f.id, name: f.name, size: String(f.size) });                    // Drive gives a size as text
      }
      return held();
    }
    return json(404, { error: 'not a thing this stand-in knows: ' + m + ' ' + u.pathname });
  });
  return g;
}

/* ============================== the team of this spec ============================== */
// Ada (the admin), Bea (a member with Bookings) and, where asked, Cy (a member with Crew only). One booking that ended
// over 12 months ago with a chat (words, an edit, a deletion, photos and files), one that ended long ago with no chat.
const FILES = [
  { name: 'TEAM-SECRET harbour.jpg', type: 'image/jpeg', n: 300 * 1024 + 11, seed: 3 },
  { name: 'TEAM-SECRET rushes.mov', type: 'video/quicktime', n: 9 * MiB + 123, seed: 4 },           // three sealed chunks, two Drive pieces
  { name: 'TEAM-SECRET call/sheet?.pdf', type: 'application/pdf', n: 2 * MiB + 5, seed: 5 },         // a name no disk takes as it is
  { name: 'TEAM-SECRET harbour.jpg', type: 'image/jpeg', n: 3 * MiB + 77, seed: 6 },                // the same name again
];
const IN_ZIP = ['files/1-TEAM-SECRET harbour.jpg', 'files/2-TEAM-SECRET rushes.mov', 'files/3-TEAM-SECRET call-sheet_.pdf', 'files/4-TEAM-SECRET harbour.jpg'];
const sameFiles = (z, names = IN_ZIP, files = FILES, pre = '') => names.every((n, i) => z.files[pre + n] && z.files[pre + n].length === files[i].n && sha(z.files[pre + n]) === sha(bytesOf(files[i].n, files[i].seed)));
async function team(browser, org, tag, { cy = false, aPickers = 'none', aMore = {}, bMore = {} } = {}) {
  const a = await newDevice(browser, { pickers: aPickers, ...aMore }), b = await newDevice(browser, bMore), c = cy ? await newDevice(browser) : null;
  const { tid, mid: amid } = await startTeam(org, a, `ada.${tag}@example.com`);
  await a.page.evaluate(async () => {
    O.store.upsert('bookings', { id: 'old1', title: 'TEAM-SECRET harbour shoot', client: 'TEAM-SECRET brewing', date: O.day(-3), endDate: O.day(-2), status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', desc: 'TEAM-SECRET camera day', qty: 1, rate: 900 }], updatedAt: 5 }, hires: [{ id: 'h1', name: 'TEAM-SECRET gaffer', role: 'Gaffer', rate: 350, rateUnit: 'day', days: 1 }] });
    O.store.upsert('bookings', { id: 'old2', title: 'TEAM-SECRET wedding film', client: '', date: O.day(-500), endDate: O.day(-499), status: 'Done', crew: [], gear: [], kits: [] });
    O.store.upsert('bookings', { id: 'now1', title: 'TEAM-SECRET next week', date: O.day(5), status: 'Confirmed', crew: [], gear: [], kits: [] });
    await O.settle();
  });
  const bmid = await joinTeam(org, a, b, `bea.${tag}@example.com`, ['bookings']);
  const cmid = cy ? await joinTeam(org, a, c, `cy.${tag}@example.com`, ['crew']) : '';
  await a.page.evaluate(() => O.settle());
  const all = [a, b].concat(c ? [c] : []);
  for (const d of all) await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket'));
  await b.page.evaluate(() => O.wait(() => O.team.db.bookings.length === 2));
  // The chat of the first booking, while it is still on the lists: both of them write, with files.
  const room = await a.page.evaluate(() => O.roomOf('old1'));
  const ids = {};
  ids.m1 = await a.page.evaluate(r => O.say(r, 'TEAM-SECRET call time is 7'), room);
  ids.m2 = await b.page.evaluate(async ([r, f]) => { await O.wait(async () => (await O.sync.room(O.team, r)).length === 1); return O.send(r, 'TEAM-SECRET the first rushes', f); }, [room, FILES.slice(0, 2)]);
  ids.m3 = await a.page.evaluate(async r => { await O.wait(async () => (await O.sync.room(O.team, r)).length === 2); return O.say(r, 'TEAM-SECRET a mistake'); }, room);
  ids.m4 = await b.page.evaluate(async ([r, f]) => { await O.wait(async () => (await O.sync.room(O.team, r)).length === 3); return O.send(r, 'TEAM-SECRET the call sheet, and the harbour again', f); }, [room, FILES.slice(2)]);
  await a.page.evaluate(async ([r, m1, m3]) => { await O.wait(async () => (await O.sync.room(O.team, r)).length === 4); await O.outbox.message(O.team, { room: r, id: m1, text: 'TEAM-SECRET call time is 6:30' }); await O.outbox.message(O.team, { room: r, id: m3, gone: true }); await O.settle(); }, [room, ids.m1, ids.m3]);
  await a.page.evaluate(r => O.say(r, 'TEAM-SECRET that is a wrap'), room);
  // …then its last day moves over 12 months back (as time would do): it is due.
  await a.page.evaluate(async () => { O.set('bookings', 'old1', { date: O.day(-400), endDate: O.day(-399) }); await O.settle(); });
  await even(a, b); await even(...all);
  for (const d of all) d.shell = await d.page.evaluate(() => O.shell());
  return { a, b, c, tid, amid, bmid, cmid, room, ids, tag };
}
// The Archive card, as it reads on screen.
const card = d => d.page.evaluate(() => { const c = document.querySelector('#org-stub .org-arch'); if (!c) return null; const t = sel => [...c.querySelectorAll(sel)].map(x => x.textContent); return { hidden: c.hidden, count: t('.org-arch-count').join(), list: t('.org-arch-list:not(.org-arch-old *) > li b'), frees: t('.org-arch-frees').join(), where: t('.org-arch-where').join(), buttons: t('button'), status: t('.org-arch-run [role=status]').join(' | '), done: t('.org-arch-done').join(), kept: t('.org-arch-kept').join(), bad: t('.org-arch-bad').join(' | '), ask: t('.org-arch-ask').join(), asked: t('.org-arch-run .org-arch-list li'), parts: t('.org-arch-parts').join(), old: t('.org-arch-old summary').join(), olds: [...c.querySelectorAll('.org-arch-old li')].map(li => li.textContent), text: c.textContent, bar: !!c.querySelector('[role=progressbar]'), clean: !/null|undefined|\[object|NaN/.test(document.getElementById('org-stub').textContent) }; });
const tap = (d, label, scope = '#org-stub .org-arch') => d.page.evaluate(([l, s]) => { const b = [...document.querySelectorAll(s + ' button')].find(x => x.textContent === l); if (!b) throw new Error('no button ' + l); b.click(); }, [label, scope]);
// A real tap (the browser counts it as the person's own): what a sign-in window and a folder picker need.
const press = (d, label, scope = '#org-stub .org-arch') => d.page.locator(scope + ' button', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first().click();
const archives = d => d.requests.filter(r => /^POST .*\/archive$/.test(r)).length;

/* ============================== z: the zip writer ============================== */
async function zipGroup() {
  // (the file is a module of the app, with no imports of its own: read as it is, so Node needs no package setting)
  const Z = await import('data:text/javascript;base64,' + fs.readFileSync(path.join(ROOT, 'js/zip-write.js')).toString('base64'));
  ok('js/zip-write.js exports exactly crc32, planParts, safeName, zipSize and zipWriter', Object.keys(Z).sort().join() === 'crc32,planParts,safeName,zipSize,zipWriter', Object.keys(Z).sort().join());
  ok('crc32 is the zip\'s own check (the standard test value), and carries on from piece to piece', Z.crc32(Buffer.from('123456789')) === 0xCBF43926 && Z.crc32(Buffer.from('6789'), Z.crc32(Buffer.from('12345'))) === 0xCBF43926 && Z.crc32(new Uint8Array(0)) === 0);
  const make = async (entries, opts) => { const parts = []; const zip = Z.zipWriter(b => { parts.push(Buffer.from(b)); }, opts); const added = []; for (const [name, data, o] of entries) added.push(await zip.add(name, data, o)); const end = await zip.close(); return { buf: Buffer.concat(parts), added, end }; };
  const big = bytesOf(3 * MiB + 17, 9), stream = buf => new ReadableStream({ start(c) { for (let i = 0; i < buf.length; i += 700000) c.enqueue(new Uint8Array(buf.subarray(i, i + 700000))); c.close(); } });
  async function* gen(buf) { for (let i = 0; i < buf.length; i += 1e6) yield buf.subarray(i, i + 1e6); }
  const entries = () => [['README.txt', 'Hello, zip. Ünïcödé – ok.\r\n'], ['data/a.bin', new Uint8Array(big.subarray(0, 5000))], ['files/1-clip.mov', stream(big), { size: big.length }], ['files/2-iter.bin', gen(big)], ['files/3-blob.bin', new Blob([big.subarray(0, 100000)])], ['empty.txt', ''], ['files/4-none.bin', stream(Buffer.alloc(0))]];
  let m = await make(entries()), z = unzipAll(m.buf);
  ok('a zip of texts, bytes, a stream, an async iterable, a Blob and two empty files opens in the system\'s unzip and in Python\'s zipfile with no error', z.ok && z.py.bad === null && z.py.names.length === 7, [z.test, z.py]);
  ok('…and it is well formed for a reader that takes a zip as it arrives: every file\'s own header, and the size and check that follow a streamed file, say what the list at the end says', z.strict.length === 0, z.strict);
  ok('…and every file comes out byte for byte: names in folders, non-English letters in a text, 3 MiB through a stream', z.names.join() === 'README.txt,data/a.bin,empty.txt,files/1-clip.mov,files/2-iter.bin,files/3-blob.bin,files/4-none.bin' && z.files['README.txt'].toString() === 'Hello, zip. Ünïcödé – ok.\r\n' && sha(z.files['files/1-clip.mov']) === sha(big) && sha(z.files['files/2-iter.bin']) === sha(big) && z.files['files/3-blob.bin'].equals(big.subarray(0, 100000)) && z.files['empty.txt'].length === 0 && z.files['files/4-none.bin'].length === 0 && z.files['data/a.bin'].equals(big.subarray(0, 5000)), z.names);
  ok('close() says how large the zip is and what is in it (name, size, check), and zipSize() works that size out beforehand, exactly', m.end.size === m.buf.length && m.end.entries.length === 7 && m.end.entries[2].size === big.length && m.end.entries[2].crc === Z.crc32(big) && Z.zipSize(entries().map(([name, data], i) => ({ name, size: m.end.entries[i].size, streamed: typeof data !== 'string' && !(data instanceof Uint8Array) }))) === m.buf.length, [m.end.size, m.buf.length]);
  // Zip64, forced: the fields a zip of 4 GiB or of 65,535 files needs, on a small one, so an ordinary tool can be asked.
  m = await make(entries(), { zip64: true }); z = unzipAll(m.buf);
  ok('a zip written with the Zip64 fields throughout (what a download over 4 GiB needs) opens in both tools too, every file the same', z.ok && z.py.bad === null && z.names.length === 7 && sha(z.files['files/1-clip.mov']) === sha(big) && sha(z.files['files/2-iter.bin']) === sha(big), [z.test, z.py]);
  ok('…and is well formed read from the front as well', z.strict.length === 0, z.strict);
  ok('…and zipSize({ zip64: true }) is its exact size; it holds the Zip64 end records', Z.zipSize(entries().map(([name, data], i) => ({ name, size: m.end.entries[i].size, streamed: typeof data !== 'string' && !(data instanceof Uint8Array) })), { zip64: true }) === m.buf.length && m.buf.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])) && m.buf.includes(Buffer.from([0x50, 0x4b, 0x06, 0x07])), m.buf.length);
  // what a reader is protected from
  m = await make(entries()); let cut = unzipAll(m.buf.subarray(0, m.buf.length - 60));
  ok('a zip that was cut short does not open (the list of contents is at its end)', !cut.ok && cut.py.bad !== null && cut.strict.length > 0, [cut.test, cut.py]);
  const flipped = Buffer.from(m.buf); flipped[m.buf.indexOf(big.subarray(6000, 6040)) + 5] ^= 0xff; cut = unzipAll(flipped);
  ok('…and a file whose bytes changed fails its check in both tools', !cut.ok && cut.py.bad === 'files/1-clip.mov', [cut.test, cut.py]);
  // names
  const names = { '../../etc/passwd': 'etc/passwd', '/abs/olute.txt': 'abs/olute.txt', 'a\\b:c*d?.txt': 'a_b_c_d_.txt', '.hidden': '_hidden', 'trailing. ': 'trailing', 'dir/./x/../y.txt': 'dir/x/y.txt', '': 'file', 'ok/Ünï cödé (1).jpg': 'ok/Ünï cödé (1).jpg', 'a\u0000b\u001fc.txt': 'a_b_c.txt', '<script>.html': '_script_.html' };
  ok('safeName() makes a name that stays inside the folder it is unzipped into and that every disk takes', Object.entries(names).every(([from, to]) => Z.safeName(from) === to) && Buffer.byteLength(Z.safeName('é'.repeat(400) + '.jpg')) <= 180, Object.entries(names).filter(([from, to]) => Z.safeName(from) !== to).map(([from]) => from + ' → ' + Z.safeName(from)));
  m = await make([['clip.mov', 'one'], ['clip.mov', 'two'], ['CLIP.MOV', 'three'], ['dir/clip', 'a'], ['dir/clip', 'b'], ['../clip.mov', 'four']]); z = unzipAll(m.buf);
  ok('two files of one name (whatever the case) both stay: the later one is "name (2).ext"', opens(z) && m.added.map(e => e.name).join() === 'clip.mov,clip (2).mov,CLIP (3).MOV,dir/clip,dir/clip (2),clip (4).mov' && z.files['clip (2).mov'].toString() === 'two' && z.files['clip (4).mov'].toString() === 'four', m.added.map(e => e.name));
  let r = await Promise.all([(async () => { const zip = Z.zipWriter(() => {}); const slow = zip.add('a', gen(big)); try { await zip.add('b', 'x'); return 'took two at once'; } catch (e) { await slow; return e.message; } })(), (async () => { const zip = Z.zipWriter(() => {}); await zip.close(); try { await zip.add('b', 'x'); return 'added after close'; } catch (e) { return e.message; } })(), (async () => { const zip = Z.zipWriter(() => {}); try { await zip.add('b', 42); return 'took a number'; } catch (e) { return e.name; } })()]);
  ok('the writer takes one file at a time, nothing after it is closed, and only text, bytes, a Blob or a stream', /one file at a time/.test(r[0]) && /closed/.test(r[1]) && r[2] === 'TypeError', r);
  let order = []; const zip = Z.zipWriter(async b => { order.push('in'); await sleep(5); order.push('out'); }); await zip.add('a.txt', 'abc'); await zip.close();
  ok('a slow place to write to is waited for: one piece is out before the next goes in', order.join('').replace(/inout/g, '') === '' && order.length >= 4, order);
  // parts
  const list = [{ name: 'a', size: 400, streamed: true }, { name: 'b', size: 500, streamed: true }, { name: 'c', size: 5000, streamed: true }, { name: 'd', size: 100, streamed: true }, { name: 'e', size: 100, streamed: true }];
  let parts = Z.planParts(list, 1500);
  ok('planParts() cuts a list of files into zips of at most the size asked, in order; a file larger than a part gets one of its own', parts.map(p => p.map(e => e.name).join('')).join() === 'ab,c,de' && parts.filter((p, i) => i !== 1).every(p => Z.zipSize(p) <= 1500), parts.map(p => p.map(e => e.name).join('') + ':' + Z.zipSize(p)));
  parts = Z.planParts(list, 1500, 600);
  ok('…what every part carries besides (its README) is counted, and nothing gives one empty part', parts.map(p => p.map(e => e.name).join('')).join() === 'a,b,c,de' && Z.planParts([], 1000).length === 1 && Z.planParts([], 1000)[0].length === 0, parts.map(p => p.map(e => e.name).join('')));
}

/* ============================== a: Archive now (the admin's Google Drive) ============================== */
async function driveGroup(browser, org) {
  const t = await team(browser, org, 'a'), { a, b, tid, room } = t, g = await fakeGoogle(a);
  ok('archive.js exports exactly bannerText, card, everythingButton, offers, silentPick, start and waiting (§25.14; silentPick: the automatic run\'s pure token choice, spec 195)', a.shell === 'bannerText,card,everythingButton,offers,silentPick,start,waiting', a.shell);
  let r = await until(async () => { const c = await card(a); return c && /frees/.test(c.frees) && c; });
  ok('the admin\'s Team page has the Archive card: "2 bookings are ready to archive", each named (the longest-finished first), with Archive now and Save to this device', r && r.count === '2 bookings are ready to archive.' && r.list.join('|') === 'TEAM-SECRET wedding film|TEAM-SECRET harbour shoot' && r.buttons.join('|') === 'Archive now|Save to this device' && r.clean, r);
  ok('…it says where Archive now saves, that Google asks which account (none was used here before), and that nothing happens before a tap', r && /saves to your Google Drive, in a folder called “Vdex archive”: Google asks which account/.test(r.where) && /Nothing is archived until you tap, and nothing is deleted before its copy is confirmed\./.test(r.text), r && r.where);
  const freesMB = r && Number((/frees about ([\d.]+) MB/.exec(r.frees) || [])[1]);
  ok('…and how much room archiving would free: about the size of the chat\'s files (14.6 MB)', freesMB >= 14 && freesMB <= 16, r && r.frees);
  r = { a: await a.page.evaluate(() => window.vdexTeam.archiveWaiting()), b: await b.page.evaluate(() => window.vdexTeam.archiveWaiting()), card: await card(b), lists: await b.page.evaluate(() => O.team.db.bookings.map(x => x.id).join()) };
  ok('a member sees no Archive card while nothing was archived, and no dot: waiting() is 2 for the admin, 0 for a member; the due bookings are off the member\'s lists', r.a === 2 && r.b === 0 && r.card && r.card.hidden === true && r.lists === 'now1', r);
  await sleep(1200);
  ok('before a tap: nothing was asked of Google, its sign-in library was not even fetched, and the server was not asked to archive', g.calls.length === 0 && g.lib === 0 && archives(a) === 0, [g.calls, g.lib]);
  let peek0 = await org.peek({ team: tid });

  // --- the tap ---
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 60000);
  const asked = await a.page.evaluate(() => window.__gis);
  ok('Archive now opens Google\'s sign-in from the tap, asking only for the files Vdex itself makes (drive.file)', g.lib === 1 && asked.inits.length === 1 && asked.inits[0].scope === 'https://www.googleapis.com/auth/drive.file' && asked.asks.length === 1 && asked.asks[0].tapped === true && asked.asks[0].prompt === '', asked);
  ok('the run archives every booking that waits, one after another, and says so: both, to the account\'s Drive, and the room freed', r && /^2 bookings archived to ada\.drive@example\.com’s Google Drive: [\d.]+ MB of the team’s storage freed\.$/.test(r.done) && r.count === 'No booking is ready to archive.' && r.bad === '' && r.clean, r && [r.done, r.bad, r.text]);
  ok('the Google account was asked for, and named, before a byte was uploaded', a.timeline.indexOf('who') === 0 && a.timeline.indexOf('who') < a.timeline.indexOf('upload') && g.calls[0] === 'GET /drive/v3/about' && g.unsigned.length === 0, [a.timeline, g.calls.slice(0, 4)]);
  ok('each copy was confirmed by Google before the server was asked to drop that booking\'s chat and files: copy, archive, copy, archive', a.timeline.filter(x => x !== 'who' && x !== 'upload').map(x => x.split(':')[0]).join() === 'copy,archive,copy,archive' && archives(a) === 2, a.timeline);
  ok('the folder "Vdex archive" was made once, and both zips went into it', g.folders.length === 1 && g.folders[0].name === 'Vdex archive' && g.folders[0].type === 'application/vnd.google-apps.folder' && g.files.length === 2 && g.files.every(f => f.parents.join() === g.folders[0].id && f.type === 'application/zip' && f.owner === 'ada.drive@example.com'), [g.folders, g.files.map(f => [f.name, f.parents])]);
  const f1 = g.files.find(f => /harbour shoot/.test(f.name)), f2 = g.files.find(f => /wedding film/.test(f.name)), puts = g.calls.filter(c => /^PUT .* bytes \d/.test(c)), at8 = g.pieces.indexOf(8 * MiB);
  ok('the upload went in pieces of 8 MiB, never the whole zip at once (Google\'s resumable upload)', f1.bytes.length > 14 * MiB && g.pieces.length === 3 && at8 === 1 && g.pieces[2] === f1.bytes.length - 8 * MiB && / bytes 0-8388607\/\*$/.test(puts[1]) && new RegExp(' bytes 8388608-' + (f1.bytes.length - 1) + '/' + f1.bytes.length + '$').test(puts[2]) && new RegExp(' bytes 0-' + (f2.bytes.length - 1) + '/' + f2.bytes.length + '$').test(puts[0]), [g.pieces, puts]);
  ok('the zips are named for what they hold: the booking\'s last day and its name', f1.name === `Vdex archive ${await a.page.evaluate(() => O.day(-399))} TEAM-SECRET harbour shoot.zip` && /^Vdex archive \d{4}-\d\d-\d\d TEAM-SECRET wedding film\.zip$/.test(f2.name), [f1.name, f2.name]);

  // --- the zip, opened as anyone would ---
  const z = unzipAll(f1.bytes);
  ok('the first zip opens in the system\'s unzip and in Python\'s zipfile, with no error', opens(z), [z.test, z.py]);
  ok('…it holds README.txt, booking.json, chat.json and the chat\'s four files under names of their own that any disk takes', z.names.join('|') === ['README.txt', 'booking.json', 'chat.json', ...IN_ZIP].sort().join('|'), z.names);
  ok('…every file is byte for byte what was sent in the chat (a photo, a 9 MB video through three sealed chunks, a PDF, a second photo of the same name)', sameFiles(z), IN_ZIP.map((n, i) => [n, z.files[n] && z.files[n].length, FILES[i].n]));
  const bk = JSON.parse(z.files['booking.json'] || '{}'), chat = JSON.parse(z.files['chat.json'] || '{}'), readme = String(z.files['README.txt'] || '');
  ok('…booking.json is the booking with its money part: its budget lines and what its hired people cost', bk.id === 'old1' && bk.title === 'TEAM-SECRET harbour shoot' && bk.client === 'TEAM-SECRET brewing' && bk.budget && bk.budget.lines[0].desc === 'TEAM-SECRET camera day' && bk.budget.lines[0].rate === 900 && bk.hires[0].rate === 350 && bk.hires[0].name === 'TEAM-SECRET gaffer', bk);
  const cm = chat.messages || [];
  ok('…chat.json has every message in order: who wrote it, when, the words', chat.chat === 'TEAM-SECRET harbour shoot' && cm.length === 5 && cm.map(m => m.n).join() === '1,2,3,4,5' && cm.map(m => m.from).join('|') === 'ada.a|TEAM-SECRET bea|ada.a|TEAM-SECRET bea|ada.a' && cm[1].text === 'TEAM-SECRET the first rushes' && cm[4].text === 'TEAM-SECRET that is a wrap' && cm.every(m => !isNaN(Date.parse(m.at))), cm);
  ok('…an edited message has its last words and says who edited it; a deleted one says only that it was deleted', cm[0] && cm[0].text === 'TEAM-SECRET call time is 6:30' && cm[0].edited && cm[0].edited.by === 'ada.a' && cm[2].deleted === true && !('text' in cm[2]) && !/a mistake/.test(JSON.stringify(chat)), [cm[0], cm[2]]);
  ok('…and each message names its files as they are called in the zip', cm[1].files.join('|') === IN_ZIP.slice(0, 2).join('|') && cm[3].files.join('|') === IN_ZIP.slice(2).join('|') && !/"key"|"nonce"|"fid"/.test(JSON.stringify(chat)), [cm[1].files, cm[3].files]);
  ok('…README.txt says what this is, whose, who archived it and when, and that any unzip tool opens it', /the archive of one booking/.test(readme) && /Booking: TEAM-SECRET harbour shoot \(\d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d\)/.test(readme) && /Team: TEAM-SECRET films/.test(readme) && /Archived: .*, by ada\.a/.test(readme) && /any unzip tool opens it/.test(readme) && !/part \d of/.test(readme), readme);
  ok('…and it claims no deletion as done before it happens: it says the chat and files are deleted from the server when this copy is confirmed', /When this copy is confirmed/.test(readme) && !/were deleted from the team/.test(readme), readme);
  const z2 = unzipAll(f2.bytes), chat2 = JSON.parse(z2.files['chat.json'] || '{}');
  ok('the second zip (a booking nobody chatted about) opens too: its booking, an empty chat, no files', opens(z2) && z2.names.join() === 'README.txt,booking.json,chat.json' && JSON.parse(z2.files['booking.json']).id === 'old2' && chat2.messages.length === 0, [z2.names, z2.test]);

  // --- what the server and the team are left with ---
  const peek = await org.peek({ team: tid });
  ok('the server deleted the booking\'s chat and files, and freed their room', peek.count.msgs === peek0.count.msgs - 5 && peek.count.files === 0 && peek0.count.files === 4 && peek.usage.files === 0 && peek0.usage.files > 14 * MiB && peek.usage.text < peek0.usage.text, [peek0.count, peek.count, peek0.usage, peek.usage]);
  r = await until(async () => { const c = await card(a); return c && c.olds.length === 2 && c; });
  ok('the card lists Archived bookings: each with its dates, when it was archived, its size and where the copy went (the folder and the file)', r && r.old === 'Archived bookings (2)' && r.olds.some(x => /TEAM-SECRET harbour shoot/.test(x) && /archived /.test(x) && /MB/.test(x) && x.includes('Google Drive, folder “Vdex archive”, file “' + f1.name + '”')) && r.buttons.join() === '', r && r.olds);
  r = await a.page.evaluate(() => ({ notes: O.team.archived(), due: O.team.archiveDue().length, waiting: window.vdexTeam.archiveWaiting(), rooms: O.team.rooms().map(x => x.room).join(), ids: O.team.db.bookings.map(x => x.id).join() }));
  ok('…the note names no account and no address: what the whole team may read says only "Google Drive", the folder and the file', r.notes.length === 2 && r.notes.every(n => !/@/.test(JSON.stringify(n)) && n.size > 0 && /^Google Drive, folder “Vdex archive”, file “/.test(n.where)) && r.notes.find(n => n.id === 'old1').size === f1.bytes.length && r.due === 0 && r.waiting === 0 && r.rooms === '' && r.ids === 'now1', r);
  r = await until(async () => { await b.page.evaluate(() => O.pullNow()); const c = await card(b); return c && c.olds.length === 2 && c; });
  ok('a member\'s Team page lists the archived bookings too, with no button to archive anything', r && r.hidden === false && r.old === 'Archived bookings (2)' && r.buttons.join() === '' && r.count === '', r);
  r = await a.page.evaluate(() => ({ on: localStorage.getItem('logi-gdrive-on'), tokens: localStorage.getItem('logi-google-tokens'), scopes: localStorage.getItem('logi-google-scopes'), provider: localStorage.getItem('logi-provider'), said: O.said.filter(s => /archived/.test(s)) }));
  ok('archiving did not turn Google storage on in the person\'s own Vdex, and kept no sign-in on the device', r.on === null && r.tokens === null && r.scopes === null && r.provider === null, r);
  ok('…a screen reader heard how it ended', r.said.some(s => /^2 bookings archived\./.test(s)), r.said);
  ok('nothing of it went to the organisation\'s server in plain, and the page broke none of its own rules for what it may load and reach', a.plainSent.length === 0 && a.errors.length === 0, [a.plainSent, a.errors]);

  // --- Use another account ---
  await a.page.evaluate(async () => { localStorage.setItem('logi-google-email', 'ada.personal@example.com'); O.set('bookings', 'now1', { date: O.day(-380) }); await O.settle(); });
  r = await until(async () => { const c = await card(a); return c && c.buttons.includes('Use another account') && c; });
  ok('where the person\'s own Vdex has used a Google account, the card names it before anything is sent, and offers Use another account', r && /^Archive now saves to ada\.personal@example\.com’s Google Drive, in a folder called “Vdex archive”\.$/.test(r.where) && r.buttons.join('|') === 'Archive now|Save to this device|Use another account', r && [r.where, r.buttons]);
  await press(a, 'Use another account');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 30000);
  const asked2 = await a.page.evaluate(() => window.__gis.asks);
  ok('Use another account has Google ask which account (not the one used before), and the archive goes to the one chosen', asked2.length === 2 && asked2[1].prompt === 'select_account' && !asked2[1].login_hint && r && /^1 booking archived to studio\.drive@example\.com’s Google Drive/.test(r.done) && g.files.length === 3 && g.files[2].owner === 'studio.drive@example.com' && g.folders.length === 2 && g.folders[1].owner === 'studio.drive@example.com', [asked2, r && r.done]);
  r = await a.page.evaluate(() => localStorage.getItem('logi-google-email'));
  ok('…and the person\'s own Vdex still names its own account', r === 'ada.personal@example.com', r);
  for (const d of [a, b]) await d.ctx.close();
}

/* ============================== b: Save to this device ============================== */
async function deviceGroup(browser, org) {
  const t = await team(browser, org, 'b'), { a, b, tid, room } = t, g = await fakeGoogle(a);
  // Parts small enough to test: 6 MiB (in a browser they are 500 MB). The 9 MB video is larger than a part.
  await a.page.evaluate(() => { O.opts = { partBytes: 6 * 1024 * 1024 }; return O.shell(); });
  await a.ctx.route(CHUNK, async route => { await sleep(120); route.continue(); });
  let r = await until(async () => { const c = await card(a); return c && c.count && c; });
  ok('a browser with no way to write straight to a folder says a large archive is saved in parts', r && /On this device a large archive is saved in parts of 6\.3 MB\./.test(r.text), r && r.text);
  const peek0 = await org.peek({ team: tid });
  await press(a, 'Save to this device');
  let partsSeen = '';
  r = await until(async () => { const c = await card(a); if (c && c.parts) partsSeen = c.parts; return c && c.ask && c; }, 60000);
  ok('Save to this device makes the zips and hands them to the browser\'s downloads; while it does, the screen says how many parts there are', partsSeen === 'This archive is saved in 3 parts.', partsSeen);
  let got = await saved(a, 4);
  const day = await a.page.evaluate(() => O.day(-399)), base = `Vdex archive ${day} TEAM-SECRET harbour shoot`;
  ok('four files were saved: the booking with no chat in one, the one with the large chat in three parts', got.map(x => x.name).join('|') === got[0].name + '|' + [base + '-1.zip', base + '-2.zip', base + '-3.zip'].join('|') && /TEAM-SECRET wedding film\.zip$/.test(got[0].name), got.map(x => x.name));
  ok('then it asks, once, whether they are saved where the person can find them, and names each file', r && r.ask === 'Are these 4 files saved where you can find them?' && r.asked.join('|') === got.map(x => x.name).join('|') && r.buttons.join('|') === 'Yes, delete them from the team|Not yet' && /This cannot be undone/.test(r.text) && r.clean, r && [r.ask, r.asked, r.buttons, r.text]);
  r = await a.page.evaluate(() => document.activeElement && document.activeElement.textContent);
  ok('…with the keyboard on "Not yet", the answer that deletes nothing', r === 'Not yet', r);
  let peek = await org.peek({ team: tid });
  ok('until the person answers, the server has not been asked for anything: the chat and its files are all there', archives(a) === 0 && peek.count.msgs === peek0.count.msgs && peek.count.files === 4, [archives(a), peek.count]);
  const zs = [...got.slice(1), got[0]].map(x => unzipAll(x.bytes));               // the three parts, then the other booking's zip
  ok('every part is a zip of its own that opens in the system\'s unzip and in Python\'s zipfile', zs.every(opens), zs.map(z => [z.test, z.py.bad]));
  ok('…each carries the booking, the whole chat and a README that says which part it is', zs.slice(0, 3).every((z, i) => z.files['booking.json'] && JSON.parse(z.files['chat.json']).messages.length === 5 && new RegExp('This is part ' + (i + 1) + ' of 3\\.').test(String(z.files['README.txt']))) && !/part \d of/.test(String(zs[3].files['README.txt'])), zs.map(z => z.names));
  const merged = { files: Object.assign({}, ...zs.slice(0, 3).map(z => z.files)) }, per = zs.slice(0, 3).map(z => z.names.filter(n => n.startsWith('files/')).length);
  ok('…the chat\'s files are spread over the parts in order (a file too large for a part has one to itself), and together they are every file, byte for byte', per.join() === '1,1,2' && sameFiles(merged) && got.slice(1).filter((x, i) => i !== 1).every(x => x.bytes.length <= 6 * MiB), [per, got.map(x => x.bytes.length)]);

  // --- Not yet ---
  await tap(a, 'Not yet');
  r = await until(async () => { const c = await card(a); return c && c.kept && c; });
  await sleep(500); peek = await org.peek({ team: tid });
  ok('"Not yet" deletes nothing: the card says so, both bookings still wait, and the server was asked nothing', r && r.kept === 'Nothing was deleted. The bookings wait here until their copy is confirmed.' && r.count === '2 bookings are ready to archive.' && archives(a) === 0 && peek.count.msgs === peek0.count.msgs && peek.count.files === 4, [r && r.kept, archives(a), peek.count]);
  r = await b.page.evaluate(async rm => { await O.pullNow(); const f = (await O.sync.room(O.team, rm)).find(m => m.files.length); return { n: (await O.sync.room(O.team, rm)).length, size: (await O.files.download(O.team, f.files[0])).size }; }, room);
  ok('…and a member can still read the chat and open its files', r.n === 5 && r.size === FILES[0].n, r);

  // --- Yes ---
  a.downloads.length = 0;
  await press(a, 'Save to this device');
  await until(async () => (await card(a)).ask, 60000); got = await saved(a, 4);
  await tap(a, 'Yes, delete them from the team');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 30000);
  peek = await org.peek({ team: tid });
  ok('"Yes, delete them from the team" archives both: only then is the server asked, and the chat and files go', r && /^2 bookings archived: [\d.]+ MB of the team’s storage freed\.$/.test(r.done) && archives(a) === 2 && peek.count.files === 0 && peek.count.msgs === peek0.count.msgs - 5, [r && r.done, archives(a), peek.count]);
  r = await a.page.evaluate(() => O.team.archived());
  const total = got.slice(1).reduce((n, x) => n + x.bytes.length, 0);
  ok('…the note says where the copy went (this device, and the files\' names) and its size (all parts together)', r.length === 2 && r.find(n => n.id === 'old1').where === `This device, 3 files “${base}-1.zip” to “${base}-3.zip”` && r.find(n => n.id === 'old1').size === total && /^This device, file “Vdex archive .* TEAM-SECRET wedding film\.zip”$/.test(r.find(n => n.id === 'old2').where), r);
  ok('Google was never asked for anything by Save to this device', g.calls.length === 0 && g.lib === 0, g.calls);

  // --- a browser that can write straight into a folder the person picks: one zip, written as it is made ---
  await a.page.evaluate(PICKERS.opfs);
  await a.page.evaluate(async rm => { O.opts = undefined; O.store.upsert('bookings', { id: 'old3', title: 'TEAM-SECRET folder job', date: O.day(-3), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); }, room);
  const room3 = await a.page.evaluate(() => O.roomOf('old3'));
  await a.page.evaluate(async ([rm, f]) => { await O.send(rm, 'TEAM-SECRET into a folder', f); O.set('bookings', 'old3', { date: O.day(-420) }); await O.settle(); return O.shell(); }, [room3, [FILES[1], FILES[0]]]);
  r = await until(async () => { const c = await card(a); return c && c.count === '1 booking is ready to archive.' && c; });
  ok('where the browser can write to a folder, the card does not speak of parts', r && !/in parts/.test(r.text) && r.count === '1 booking is ready to archive.', r && r.text);
  a.downloads.length = 0;
  await press(a, 'Save to this device');
  r = await until(async () => { const c = await card(a); return c && c.ask && c; }, 60000);
  const picked = await a.page.evaluate(() => window.__picked), name3 = `Vdex archive ${await a.page.evaluate(() => O.day(-420))} TEAM-SECRET folder job.zip`;
  ok('Save to this device asks for a folder, from the tap, to write in; then asks about the one file by its name', picked.length === 1 && picked[0][0] === 'folder' && picked[0][1] === 'readwrite' && picked[0][2] === true && r && r.ask === `Is “${name3}” saved where you can find it?` && r.buttons.join('|') === 'Yes, delete it from the team|Not yet' && a.downloads.length === 0 && r.clean, [picked, r && r.ask, r && r.text]);
  const z3 = unzipAll(Buffer.from(await a.page.evaluate(n => O.picked('Archive folder', n), name3), 'base64'));
  ok('…the zip in the folder is whole (one file, however large: no parts), opens in both tools, and holds the chat\'s files byte for byte', opens(z3) && sameFiles(z3, ['files/1-TEAM-SECRET rushes.mov', 'files/2-TEAM-SECRET harbour.jpg'], [FILES[1], FILES[0]]) && JSON.parse(z3.files['chat.json']).messages[0].text === 'TEAM-SECRET into a folder', [z3.test, z3.names]);
  await tap(a, 'Yes, delete it from the team');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 30000);
  const note = await a.page.evaluate(() => O.team.archived().find(n => n.id === 'old3'));
  ok('…and once the person says yes, it is archived, and the note names the folder and the file', r && /^1 booking archived/.test(r.done) && note && note.where === `This device, folder “Archive folder”, file “${name3}”` && note.size === z3.py.sizes.length * 0 + Buffer.from(await a.page.evaluate(n => O.picked('Archive folder', n), name3), 'base64').length, [r && r.done, note]);
  // closing the folder picker archives nothing
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old4', title: 'TEAM-SECRET closed picker', date: O.day(-600), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); window.__pickRefuse = true; });
  await until(async () => (await card(a)).count === '1 booking is ready to archive.');
  await press(a, 'Save to this device');
  r = await until(async () => { const c = await card(a); return c && c.bad && c; });
  ok('closing the folder picker stops there: nothing is made, nothing is asked, nothing is deleted', r && /^Stopped\./.test(r.bad) && r.ask === '' && r.count === '1 booking is ready to archive.' && archives(a) === 3, r && [r.bad, r.count]);
  // a file that is not all there on the disk is no copy
  await a.page.evaluate(() => { window.__pickRefuse = false; window.__pickShort = true; });
  await press(a, 'Save to this device');
  r = await until(async () => { const c = await card(a); return c && /size/.test(c.bad) && c; }, 30000);
  ok('a file that is smaller on the disk than what was written is not offered as a copy: no question, nothing deleted', r && r.bad === 'The file on this device is not the size that was written. Nothing was deleted.' && r.ask === '' && r.count === '1 booking is ready to archive.' && archives(a) === 3, r && [r.bad, r.ask]);
  ok('nothing went to the organisation\'s server in plain, and no error was written', a.plainSent.length === 0 && a.errors.length === 0, [a.plainSent, a.errors]);
  for (const d of [a, b]) await d.ctx.close();
}

/* ============================== c: Download everything ============================== */
async function everythingGroup(browser, org) {
  const t = await team(browser, org, 'c', { cy: true, aPickers: 'opfs' }), { a, b, c, tid, room } = t;
  // More of a team: people, equipment, a venue, the general chat, and one booking already archived.
  await a.page.evaluate(async () => {
    O.store.upsert('crew', { id: 'c1', name: 'TEAM-SECRET gaffer greta', role: 'Gaffer', rate: 400, rateUnit: 'day' });
    O.store.upsert('gear', { id: 'g1', name: 'TEAM-SECRET camera', category: 'Camera' });
    O.store.upsert('venues', { id: 'v1', name: 'TEAM-SECRET harbour hall' });
    O.store.update(db => { db.profile.business = 'TEAM-SECRET films ltd'; });
    await O.settle();
    await O.send('g', 'TEAM-SECRET welcome, everyone', [{ name: 'TEAM-SECRET team photo.jpg', type: 'image/jpeg', n: 200000, seed: 8 }]);
    await O.team.admin.archive('old2', { how: 'device', size: 4321, where: 'This device, file “the shelf.zip”' }); await O.settle();
  });
  await b.page.evaluate(() => O.say('g', 'TEAM-SECRET hello from bea'));
  await even(a, b, c); await even(a, b, c);
  const SH = '.sheet:has(.org-everything)';
  const sheetOf = d => d.page.evaluate(s => { const el = document.querySelector(s); if (!el) return null; const t = sel => [...el.querySelectorAll(sel)].map(x => x.textContent); return { title: t('.sheet-head h2, .sheet-head h3, .sheet-title').join(), step: t('.org-everything-step').join(), parts: t('.org-everything-parts').join(), files: t('.org-arch-list li b'), notes: t('.org-arch-list li span'), done: t('.org-everything-done').join(), bad: t('.org-arch-bad').join(), buttons: t('.org-everything button'), text: el.textContent, clean: !/null|undefined|\[object|NaN/.test(el.textContent) }; }, SH);
  const closeSheet = async d => { await tap(d, 'Close', SH); await d.page.waitForFunction(s => !document.querySelector(s), SH); };
  const peek0 = await org.peek({ team: tid });

  // --- the admin, in a browser that can write a file as it is made ---
  let r = await a.page.evaluate(() => ({ label: document.querySelector('#org-stub-all button').textContent, sheet: !!document.querySelector('.org-everything') }));
  ok('the Team page has one button, Download everything, and nothing is made before it is tapped', r.label === 'Download everything' && r.sheet === false && !a.requests.some(x => /\/export/.test(x)), r);
  await press(a, 'Download everything', '#org-stub-all');
  r = await until(async () => { const s = await sheetOf(a); return s && (s.done || s.bad) && s; }, 60000);
  const today = await a.page.evaluate(() => O.day(0)), zipName = `vdex-team-secret-films-${today}.zip`, picked = await a.page.evaluate(() => window.__picked);
  ok('the tap asks where to save vdex-<team>-<date>.zip (from the tap, as the browser needs), then shows what it did', picked.length === 1 && picked[0][0] === 'file' && picked[0][1] === zipName && picked[0][2] === true && r && /^Done: \d+ records, 7 messages in 2 chats and 5 files\. Open README\.txt in the zip before importing team\.json anywhere\.$/.test(r.done) && r.files.join() === zipName && r.buttons.join() === 'Close' && r.clean, [picked, r]);
  const za = unzipAll(Buffer.from(await a.page.evaluate(n => O.picked(n), zipName), 'base64'));
  ok('the zip opens in the system\'s unzip and in Python\'s zipfile, with no error', opens(za), [za.test, za.py.bad]);
  const chatName = `${await a.page.evaluate(() => O.day(-399))} TEAM-SECRET harbour shoot`;
  ok('…it holds team.json, profile.json, members.json, archived.json, README.txt, a file for each chat and a folder of files for each chat', za.names.join('|') === ['README.txt', 'archived.json', `chats/${chatName}.json`, 'chats/General.json', 'files/General/1-TEAM-SECRET team photo.jpg', ...IN_ZIP.map(n => `files/${chatName}/` + n.slice(6)), 'members.json', 'profile.json', 'team.json'].sort().join('|'), za.names);
  ok('…every file of every chat is in it, byte for byte', sameFiles(za, IN_ZIP.map(n => n.slice(6)), FILES, `files/${chatName}/`) && sha(za.files['files/General/1-TEAM-SECRET team photo.jpg']) === sha(bytesOf(200000, 8)));
  let tj = JSON.parse(za.files['team.json'] || '{}');
  ok('…the admin\'s team.json is in the shape of a Vdex backup and holds everything: bookings (a due one too) with their money, people with their rates, equipment, venues', tj.version === 1 && tj.updatedAt > 0 && tj.bookings.map(x => x.id).sort().join() === 'now1,old1' && (tj.bookings.find(x => x.id === 'old1').budget || { lines: [{}] }).lines[0].rate === 900 && tj.bookings.find(x => x.id === 'old1').hires[0].rate === 350 && tj.crew[0].rate === 400 && tj.gear[0].name === 'TEAM-SECRET camera' && tj.venues[0].id === 'v1' && ['kits', 'insurance', 'logs', 'projectTemplates', 'myRoles'].every(k => Array.isArray(tj[k])), Object.keys(tj));
  ok('…and leaves out what is each person\'s own, which an import would otherwise replace: hours, the calendar link, the business details, the list of deletions', !('shifts' in tj) && !('calSync' in tj) && !('profile' in tj) && !('deleted' in tj) && !/films ltd/.test(String(za.files['team.json'])), Object.keys(tj));
  ok('…the team\'s business details are in the zip all the same, in a file of their own that no import reads', JSON.parse(za.files['profile.json'] || '{}').business === 'TEAM-SECRET films ltd' && /profile\.json +The team’s business details/.test(String(za.files['README.txt'])), String(za.files['profile.json']).slice(0, 200));
  let gen = JSON.parse(za.files['chats/General.json'] || '{}'), bkChat = JSON.parse(za.files[`chats/${chatName}.json`] || '{}');
  ok('…a chat\'s file has every message in order, and names its files as they are in the zip', gen.chat === 'General' && gen.messages.map(m => m.text).join('|') === 'TEAM-SECRET welcome, everyone|TEAM-SECRET hello from bea' && gen.messages[0].files.join() === 'files/General/1-TEAM-SECRET team photo.jpg' && gen.messages[1].from === 'TEAM-SECRET bea' && bkChat.messages.length === 5 && bkChat.messages[1].files[1] === `files/${chatName}/2-TEAM-SECRET rushes.mov` && bkChat.messages[2].deleted === true, [gen, bkChat.messages && bkChat.messages[1]]);
  const members = JSON.parse(za.files['members.json'] || '[]'), arch = JSON.parse(za.files['archived.json'] || '[]');
  ok('…members.json lists the people of the team and their pages; archived.json the bookings that were archived and where their copies went', members.length === 3 && members.map(m => m.email).sort().join() === 'ada.c@example.com,bea.c@example.com,cy.c@example.com' && members.find(m => m.email === 'cy.c@example.com').pages.join() === 'crew' && arch.length === 1 && arch[0].id === 'old2' && arch[0].where === 'This device, file “the shelf.zip”', [members, arch]);
  let readme = String(za.files['README.txt'] || '');
  ok('…README.txt says what each file is, and what importing team.json into a personal Vdex REPLACES there and what it leaves alone', /everything ada\.c can read in TEAM-SECRET films/.test(readme) && /team\.json +The team’s records, in the shape of a Vdex backup: 2 bookings, 1 crew, 1 equipment/.test(readme) && /Settings > Import backup in a personal Vdex opens team\.json/.test(readme) && /importing REPLACES, in that Vdex,\s+every list the file carries: bookings, crew, equipment, kits, venues, insurance policies, timecode logs, job types, crew roles/.test(readme) && /Whatever is in that Vdex in those lists and not in this file is deleted from it\./.test(readme) && /It leaves alone what the file does not carry: hours, the calendar link, your own business details\./.test(readme) && /import it into an empty Vdex, or save a backup of your own Vdex first/.test(readme) && /any unzip tool opens it/.test(readme) && !/part \d+ of/.test(readme), readme);
  ok('…and names every list it counts, the team\'s projects and templates too (B4a), its pay and running costs (Team Budget): never "undefined"', !/undefined/.test(readme) && /\d+ projects, \d+ team templates/.test(readme) && /\d+ pay and running costs/.test(readme) && /crew roles, projects, team templates/.test(readme), readme);
  let peek = await org.peek({ team: tid });
  ok('Download everything changed nothing in the team: it only read (the export\'s pages and the files\' chunks)', JSON.stringify(peek.count) === JSON.stringify(peek0.count) && a.requests.some(x => /^GET .*\/export/.test(x)) && archives(a) === 1, [peek0.count, peek.count]);
  await closeSheet(a);

  // --- a member with Bookings, in a browser with no way to write to disk as it goes; her team is read-only meanwhile ---
  await org.hooks({ mayWrite: 'read-only', state: 'readonly' });
  await b.page.evaluate(async () => { await O.pullNow(); await O.wait(() => O.team.allows('edit') !== true, 5000); });
  r = await b.page.evaluate(() => ({ shut: O.team.allows('edit') !== true, state: O.team.billing && O.team.billing.state }));
  await press(b, 'Download everything', '#org-stub-all');
  let sb = await until(async () => { const s = await sheetOf(b); return s && (s.done || s.bad) && s; }, 60000), got = await saved(b, 1);
  ok('Download everything works while the team is read-only (it is offered in every billing state), and saves through the browser\'s downloads', r.shut && sb && /^Done: /.test(sb.done) && sb.bad === '' && got.length === 1 && got[0].name === zipName, [r, sb]);
  await org.hooks({ reset: true });
  const zb = unzipAll(got[0].bytes); tj = JSON.parse(zb.files['team.json'] || '{}'); readme = String(zb.files['README.txt'] || '');
  ok('a member\'s zip opens too and holds what she can read: the bookings without their money, both chats and their files', opens(zb) && tj.bookings.map(x => x.id).sort().join() === 'now1,old1' && !('budget' in tj.bookings.find(x => x.id === 'old1')) && !('rate' in tj.bookings.find(x => x.id === 'old1').hires[0]) && sameFiles(zb, IN_ZIP.map(n => n.slice(6)), FILES, `files/${chatName}/`) && !!zb.files['chats/General.json'], [zb.test, Object.keys(tj)]);
  ok('…and leaves out, altogether, the lists of pages she does not have (a list that is not in the file is left alone by an import)', !('crew' in tj) && !('gear' in tj) && !('venues' in tj) && !('kits' in tj) && !('insurance' in tj) && !('logs' in tj) && Array.isArray(tj.projectTemplates) && Array.isArray(tj.myRoles) && !/TEAM-SECRET (camera|gaffer greta|harbour hall)/.test(JSON.stringify(tj)), Object.keys(tj));
  ok('…her README names exactly the lists her file carries, and the ones it leaves alone because they are not among her pages', /every list the file carries: bookings, job types, crew roles/.test(readme) && /It leaves alone what the file does not carry: hours, the calendar link, your own business details, and crew, equipment, kits, venues, insurance policies, timecode logs, crew teams, companies \(not among your pages in this team\)\./.test(readme), readme);
  await closeSheet(b);
  // …and the README is true: her team.json, imported with Import backup into a personal Vdex that has data of its own.
  const p = await newDevice(browser);
  await p.page.evaluate(() => { O.store.upsert('bookings', { id: 'mine1', title: 'my own booking', date: O.day(2), status: 'Confirmed', crew: [], gear: [], kits: [] }); O.store.upsert('gear', { id: 'mygear', name: 'my own camera', category: 'Camera' }); O.store.upsert('crew', { id: 'mycrew', name: 'my own friend', role: 'Sound' }); O.store.update(db => { db.profile.business = 'My own business'; }); });
  r = await p.page.evaluate(async json => { const backup = await import('./js/backup.js'); await backup.importData(new File([json], 'team.json', { type: 'application/json' })); await new Promise(res => setTimeout(res, 300)); const db = O.store.getDb ? O.store.getDb() : O.store.db; return { bookings: db.bookings.map(x => x.id).sort().join(), gear: db.gear.map(x => x.id).join(), crew: db.crew.map(x => x.id).join(), business: db.profile.business, toast: (document.querySelector('.toast') || {}).textContent }; }, String(zb.files['team.json']));
  ok('importing her team.json with Import backup replaces the personal Vdex\'s bookings with the team\'s, and leaves its equipment, people and business details alone: as the README says', r.bookings === 'now1,old1' && r.gear === 'mygear' && r.crew === 'mycrew' && r.business === 'My own business' && p.dialogs.length === 1 && /Replace your current data with this file\? It holds 2 bookings/.test(p.dialogs[0]), [r, p.dialogs]);

  // --- a member with Crew only: in parts ---
  await c.page.evaluate(async () => { for (let i = 0; i < 3; i++) await O.send('g', 'TEAM-SECRET cy sends file ' + i, [{ name: 'TEAM-SECRET cy ' + i + '.bin', type: 'application/octet-stream', n: 1500000, seed: 20 + i }]); O.opts = { partBytes: 2 * 1000 * 1000 }; return O.shell(); });
  await press(c, 'Download everything', '#org-stub-all');
  let sc = await until(async () => { const s = await sheetOf(c); return s && (s.done || s.bad) && s; }, 60000);
  got = await saved(c, 3);
  const cname = i => `vdex-team-secret-films-${today}-${i}.zip`;
  ok('where no stream to disk exists a large download is made in parts, each saved as it is ready, and the screen says how many', sc && sc.parts === 'This download is in 3 parts of up to 2.0 MB each: 3 of 3 saved.' && sc.files.join() === [1, 2, 3].map(cname).join() && got.map(x => x.name).join() === [1, 2, 3].map(cname).join() && got.every(x => x.bytes.length <= 2000000) && sc.buttons.join('|') === `Save “${cname(3)}” again|Close`, [sc, got.map(x => [x.name, x.bytes.length])]);
  const zc = got.map(x => unzipAll(x.bytes)), all = Object.assign({}, ...zc.map(z => z.files));
  ok('…every part opens by itself in both tools, and carries a README that says which part it is and names them all', zc.every(opens) && zc.every((z, i) => new RegExp(`This is part ${i + 1} of 3 \\(${[1, 2, 3].map(cname).join(', ')}\\)`).test(String(z.files['README.txt']))), zc.map(z => [z.test, z.names]));
  ok('…the records and the chats are in part 1; the files are spread over the parts; together they are everything he can read', !!zc[0].files['team.json'] && !!zc[0].files['chats/General.json'] && zc.slice(1).every(z => !z.files['team.json']) && ['files/General/1-TEAM-SECRET team photo.jpg', 'files/General/2-TEAM-SECRET cy 0.bin', 'files/General/3-TEAM-SECRET cy 1.bin', 'files/General/4-TEAM-SECRET cy 2.bin'].every(n => all[n]) && sha(all['files/General/3-TEAM-SECRET cy 1.bin']) === sha(bytesOf(1500000, 21)), zc.map(z => z.names));
  tj = JSON.parse(zc[0].files['team.json'] || '{}'); readme = String(zc[0].files['README.txt'] || '');
  ok('a member without Bookings gets no booking, no booking\'s chat and none of its files; his people come without their rates (he has no Money)', !('bookings' in tj) && tj.crew.length === 1 && tj.crew[0].name === 'TEAM-SECRET gaffer greta' && !('rate' in tj.crew[0]) && Object.keys(all).filter(n => n.startsWith('chats/')).join() === 'chats/General.json' && !Object.keys(all).some(n => /harbour shoot/.test(n)) && !/harbour shoot|camera day/.test(JSON.stringify(tj)), [Object.keys(tj), Object.keys(all)]);
  ok('…and his README says plainly that his team.json cannot be opened with Import backup, and why', /team\.json cannot be opened with Import backup: Vdex opens a backup only if it holds a list of bookings or of\s+equipment, and neither Bookings nor Equipment is among your pages in this team\./.test(readme) && !/REPLACES/.test(readme), readme);
  r = await p.page.evaluate(async json => { const backup = await import('./js/backup.js'); const before = JSON.stringify(O.store.getDb ? O.store.getDb().crew : O.store.db.crew); await backup.importData(new File([json], 'team.json', { type: 'application/json' })); await new Promise(res => setTimeout(res, 300)); const db = O.store.getDb ? O.store.getDb() : O.store.db; return { same: JSON.stringify(db.crew) === before, toasts: [...document.querySelectorAll('.toast')].map(x => x.textContent) }; }, String(zc[0].files['team.json']));
  ok('…which is true: a personal Vdex refuses it and replaces nothing', r.same && r.toasts.some(x => /Import failed: this is not a Vdex backup file/.test(x)) && p.dialogs.length === 1, r);
  // the last part can be saved again
  c.downloads.length = 0; await tap(c, `Save “${cname(3)}” again`, SH); got = await saved(c, 1);
  ok('the last part can be saved again, should the browser not have kept it', got.length === 1 && got[0].name === cname(3) && opens(unzipAll(got[0].bytes)), got.map(x => x.name));
  await closeSheet(c);

  // --- Stop ---
  // The files' chunks are held here and let through one at a time, so the run's progress comes while Stop is pressed.
  const chunks = [];
  await c.ctx.route(CHUNK, route => { chunks.push(route); });
  c.downloads.length = 0;
  await press(c, 'Download everything', '#org-stub-all');
  r = await until(async () => { const s = await sheetOf(c); return s && s.buttons.includes('Stop') && /Making/.test(s.step) && chunks.length && s; }, 30000);
  const sheets = await c.page.evaluate(async s => { window.vdexTeam.everythingButton().click(); await new Promise(res => setTimeout(res, 100)); return document.querySelectorAll(s).length; }, SH);
  // Stop pressed with the mouse; two chunks arrive and the run moves on (part 1 is saved) while it is held down (a
  // press of under 0.7 s). Parts 2 and 3 are still to come.
  const at = await c.page.evaluate(s => { const b = [...document.querySelectorAll(s + ' button')].find(x => x.textContent === 'Stop'); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); window.__stop = b; window.__redrawn = 0; new MutationObserver(rs => { if (rs.some(x => x.removedNodes.length)) window.__redrawn++; }).observe(b.closest('.org-everything'), { childList: true }); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }, SH);
  await c.page.mouse.move(at.x, at.y); await c.page.mouse.down();
  let let_ = 0; for (const t0 = Date.now(); Date.now() - t0 < 400;) { if (chunks.length && let_ < 2) { chunks.shift().continue().catch(() => {}); let_++; } await sleep(25); }
  const underPress = await c.page.evaluate(() => ({ redrawn: window.__redrawn, kept: window.__stop.isConnected }));
  underPress.chunks = let_;
  await c.page.mouse.up();
  await c.ctx.unroute(CHUNK); for (const q of chunks.splice(0)) q.continue().catch(() => {});
  sc = await until(async () => { const s = await sheetOf(c); return s && (s.bad || s.done) && s; }, 30000);
  ok('Stop pressed as the download moves on (its progress draws the sheet again) still stops it: the sheet is not drawn under the press', underPress.redrawn === 0 && underPress.kept && sc && /^Stopped/.test(sc.bad), [underPress, sc && [sc.bad, sc.done]]);
  ok('a download shows its progress and can be stopped: it says it stopped and that what was saved is not the whole download', r && sc && sc.bad === 'Stopped. What was saved so far is not the whole download.' && sc.done === '' && c.downloads.length < 3, [r && r.step, sc]);
  ok('…and a second tap on a Download everything button while one runs starts no second download and opens no second sheet', sheets === 1 && c.requests.filter(x => /^GET .*\/export/.test(x)).length <= 4, sheets);
  for (const d of [a, b, c]) ok(`(${d === a ? 'the admin' : d === b ? 'a member' : 'another member'}) nothing went to the organisation\'s server in plain, and no error was written`, d.plainSent.length === 0 && d.errors.length === 0, [d.plainSent, d.errors]);
  for (const d of [a, b, c, p]) await d.ctx.close();
}

/* ============================== d: what must not happen, and what goes wrong ============================== */
async function rulesGroup(browser, org) {
  const t = await team(browser, org, 'd'), { a, b, tid, room } = t, g = await fakeGoogle(a);
  const peek0 = await org.peek({ team: tid });
  // --- the line a booking's page carries for its last 30 days on the lists ---
  let r = await a.page.evaluate(() => {
    const B = window.vdexTeam.bannerText, due = last => { const [y, m, d] = last.split('-').map(Number); return new Date(y, m - 1 + 12, d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); };
    const in10 = O.day(10, -12), in30 = O.day(30, -12), in31 = O.day(31, -12), in1 = O.day(1, -12), today = O.day(0, -12);
    return { in10: B({ date: O.day(8, -12), endDate: in10 }), want10: `This booking will be archived on ${due(in10)}. It leaves the lists that day.`, in30: B({ date: in30 }), in31: B({ date: in31 }), in1: B({ date: in1 }), want1: `This booking will be archived on ${due(in1)}. It leaves the lists that day.`, due: B({ date: today }), old: B({ date: O.day(-500) }), next: B({ date: O.day(5) }), edit: B({ date: O.day(-500), editDays: [{ date: in10 }] }), none: [B(null), B({}), B({ date: 'soon' })].join('') };
  });
  ok('bannerText(b) is the line a booking\'s page carries for its last 30 days: "This booking will be archived on <date>", by its last day (edit days count) plus 12 months', r.in10 === r.want10 && r.edit === r.want10 && r.in1 === r.want1 && r.in30 !== '' && r.in31 === '' && r.due === '' && r.old === '' && r.next === '' && r.none === '', r);

  // --- what the last week's banner offers ---
  r = { a: await a.page.evaluate(() => [...document.querySelectorAll('#org-stub-offers .org-offer')].map(o => o.textContent)), b: await b.page.evaluate(() => [...document.querySelectorAll('#org-stub-offers .org-offer')].map(o => o.textContent)), clean: (await card(a)).clean && (await card(b)).clean };
  ok('offers(el) gives the admin the archive of everything that is due, and everyone Download everything', r.a.length === 2 && /^2 bookings are ready to archive\.Archive now$/.test(r.a[0]) && /Download everything$/.test(r.a[1]) && r.b.length === 1 && /Download everything$/.test(r.b[0]) && r.clean, r);

  // --- a sign-in that does not finish ---
  await a.page.evaluate(() => { window.__gisError = 'popup_closed'; });
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.bad && c; });
  ok('closing Google\'s window archives nothing: the card says what happened and that nothing was deleted', r && r.bad === 'The Google window was closed before signing in. Nothing was deleted.' && r.count === '2 bookings are ready to archive.' && g.calls.length === 0 && archives(a) === 0, r && r.bad);
  await a.page.evaluate(() => { window.__gisError = ''; });

  // --- a Google sign-in that happens to be there is no reason to begin ---
  await a.page.evaluate(() => { localStorage.setItem('logi-google-tokens', JSON.stringify({ 'https://www.googleapis.com/auth/drive.file': { value: 'TEST-ONLY-personal', exp: Date.now() + 3000e3 } })); localStorage.setItem('logi-google-email', 'ada.personal@example.com'); });
  await a.page.close(); await openPage(a);
  await a.page.evaluate(async () => { O.team = await O.space.resume(); O.space.show(true); await O.shell(); await O.wait(() => O.live.state() === 'socket'); });
  r = await until(async () => { const c = await card(a); return c && /frees/.test(c.frees) && c; });
  await a.page.evaluate(async () => { await O.pullNow(); await O.settle(); }); await sleep(1500);
  ok('with a Google sign-in at hand and two bookings waiting, opening Vdex and the Team page archives nothing: no request to Google, none to archive, both still wait', r && r.count === '2 bookings are ready to archive.' && g.calls.length === 0 && archives(a) === 0 && (await org.peek({ team: tid })).count.msgs === peek0.count.msgs, [r && r.count, g.calls]);
  ok('…the card names the account that sign-in belongs to', r && /^Archive now saves to ada\.personal@example\.com’s Google Drive/.test(r.where), r && r.where);

  // --- Google keeps less than it was sent ---
  g.fail.short = true;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.bad && c; }, 60000);
  let peek = await org.peek({ team: tid });
  const sizes = r && /^Google Drive holds “Vdex archive .* TEAM-SECRET wedding film\.zip” at another size than was sent \(([\d,]+) bytes instead of ([\d,]+) bytes\)\. Nothing was deleted/.exec(r.bad);
  ok('a copy Google holds at another size than was sent is not a confirmed copy: nothing is deleted, the card says so, and the run stops there', sizes && Number(sizes[2].split(',').join('')) - Number(sizes[1].split(',').join('')) === 7 && r.done === '' && archives(a) === 0 && peek.count.msgs === peek0.count.msgs && peek.count.files === 4 && r.count === '2 bookings are ready to archive.' && g.files.length === 1, [r && r.bad, archives(a), peek.count]);
  ok('…the sign-in at hand was used (no window opened), and the account was still asked for first and named', g.lib === 1 && (await a.page.evaluate(() => (window.__gis || { asks: [] }).asks.length)) === 0 && g.calls[0] === 'GET /drive/v3/about' && a.timeline[0] === 'who', [g.lib, g.calls.slice(0, 3)]);
  g.fail.short = false;

  // --- the Drive is full ---
  g.fail.full = true; g.calls.length = 0;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && /full/.test(c.bad) && c; }, 30000);
  ok('a full Drive is said in words; nothing is deleted', r && r.bad === 'That Google Drive is full. Nothing was deleted.' && archives(a) === 0, r && r.bad);
  g.fail.full = false;

  // --- Google does not know the sign-in any more ---
  g.fail.about = 401; g.calls.length = 0;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && /sign in again/.test(c.bad) && c; }, 30000);
  ok('a sign-in Google no longer takes asks the person to sign in again; nothing was sent, nothing deleted', r && /^Google asks you to sign in again\./.test(r.bad) && archives(a) === 0 && !g.calls.some(c => /upload/.test(c)), r && [r.bad, g.calls]);
  g.fail.about = 0;

  // --- Stop ---
  g.slow = 1500; g.calls.length = 0;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.bar && /Sending “Vdex archive .*wedding film\.zip” to ada\.personal@example\.com’s Google Drive… \d+%/.test(c.status) && c; }, 30000);
  ok('while it runs the card says which booking of how many, what it is doing and to whose Drive, with a bar, and offers Stop', r && /^Booking 1 of 2: Sending/.test(r.status) && r.buttons.join() === 'Stop' && r.clean, r && [r.status, r.buttons, r.text]);
  await tap(a, 'Stop');
  r = await until(async () => { const c = await card(a); return c && c.bad && !c.bar && c; }, 30000);
  ok('Stop stops it: nothing was confirmed, so nothing was deleted', r && r.bad === 'Stopped. Nothing was deleted.' && archives(a) === 0 && r.count === '2 bookings are ready to archive.' && r.buttons.includes('Archive now'), r && [r.bad, r.buttons]);
  g.slow = 0;

  // --- a message that arrives while its booking is being archived ---
  // (the admin's device is not waited for: it may not have heard of the message when it asks to archive)
  g.beforeLast = async () => { await b.page.evaluate(rm => O.say(rm, 'TEAM-SECRET one more thing'), room); };
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.bad && c; }, 60000);
  peek = await org.peek({ team: tid });
  ok('a message that arrives in a chat while the run is on is not in the copy, so that booking is not archived: the card says to tap again (the other booking, whose copy is whole, is done)', r && /^A new message arrived in the chat of “TEAM-SECRET harbour shoot” while it was being archived\. Tap again to archive it with that message\./.test(r.bad) && /^1 booking archived/.test(r.done) && archives(a) === 1 && peek.count.msgs === peek0.count.msgs + 1 && peek.count.files === 4 && r.count === '1 booking is ready to archive.', [r && [r.bad, r.done, r.count], archives(a)]);

  // --- an older message of that chat edited while it is being archived (an edit keeps its number) ---
  g.beforeLast = async () => { await b.page.evaluate(async ([rm, id]) => { const m = (await O.sync.room(O.team, rm)).find(x => x.id === id); await O.outbox.message(O.team, { room: rm, id, text: 'TEAM-SECRET the first rushes, edited during the archive', files: m.files, mentions: m.mentions || [] }); await O.settle(); }, [room, t.ids.m2]); };
  await press(a, 'Archive now'); await sleep(300);
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  peek = await org.peek({ team: tid });
  ok('a message edited in a chat while the run is on (its number stays the same) is not as it was copied, so that booking is not archived: the card says so, and nothing is deleted', r && /^A message in the chat of “TEAM-SECRET harbour shoot” was changed while it was being archived/.test(r.bad) && /Tap again/.test(r.bad) && r.done === '' && archives(a) === 1 && peek.count.files === 4 && r.count === '1 booking is ready to archive.', [r && [r.bad, r.done, r.count], archives(a)]);

  // --- a connection that drops in the middle of a piece ---
  g.fail.dropAt = 1; g.calls.length = 0; const n0 = g.files.length;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && (c.done || c.bad) && c; }, 90000);
  const fz = g.files[n0], z = fz ? unzipAll(fz.bytes) : { names: [], py: {} };
  ok('a piece cut off half way is taken up where Google says it stands (not from the start, not twice): the run finishes and the booking is archived', r && /^1 booking archived to ada\.personal@example\.com’s Google Drive/.test(r.done) && r.bad === '' && g.dropped === 4 * MiB && g.calls.some(c => / bytes \*\/\*$/.test(c)) && g.calls.some(c => / bytes 4194304-8388607\/\*$/.test(c)) && archives(a) === 2, [r && [r.done, r.bad], g.calls.filter(c => /PUT/.test(c))]);
  ok('…and the zip Google ends up with is whole: it opens in both tools, every file byte for byte, with the message that came late in its chat', opens(z) && sameFiles(z) && JSON.parse(z.files['chat.json']).messages.length === 6 && JSON.parse(z.files['chat.json']).messages[5].text === 'TEAM-SECRET one more thing', [z.test, z.names]);
  ok('…and with the edit made during the run before', JSON.parse(z.files['chat.json'] || '{"messages":[]}').messages[1].text === 'TEAM-SECRET the first rushes, edited during the archive', String(z.files['chat.json']).slice(0, 600));
  r = await a.page.evaluate(() => ({ on: localStorage.getItem('logi-gdrive-on'), tokens: Object.keys(JSON.parse(localStorage.getItem('logi-google-tokens'))).join() }));
  ok('…the person\'s own Vdex is as it was: its sign-in untouched, Google storage not turned on by the archive', r.on === null && r.tokens === 'https://www.googleapis.com/auth/drive.file', r);

  // --- a file the server holds that no message names ---
  // (its second file's name is cut short to fit a disk, and the cut falls just after a dot)
  const DOTTED = { name: 'TEAM-SECRET ' + 'x'.repeat(77) + '.Delivery.mp4', type: 'video/mp4', n: 5000, seed: 12 };
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old5', title: 'TEAM-SECRET odd one', date: O.day(-3), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  const room5 = await a.page.evaluate(() => O.roomOf('old5'));
  await a.page.evaluate(async ([rm, f]) => { await O.send(rm, 'TEAM-SECRET with a file', f); O.set('bookings', 'old5', { date: O.day(-450) }); await O.settle(); }, [room5, [FILES[0], DOTTED]]);
  // …and a booking that finished after it, whose chat is whole
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old6', title: 'TEAM-SECRET later one', date: O.day(-420), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  await until(async () => (await card(a)).count === '2 bookings are ready to archive.');
  // (the stand-in hides the message from the export, as a message this device could not verify would be)
  await a.ctx.route(/\/org\/.*\/export/, async route => { const res = await route.fetch(), body = await res.json(); body.msgs = (body.msgs || []).filter(m => m.room !== room5); route.fulfill({ response: res, json: body }); });
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && c.bad && c; }, 60000);
  ok('a chat with a message this device could not read and check is not archived: its copy would not be whole, and nothing is deleted', r && /^1 message in the chat of “TEAM-SECRET odd one” could not be read and checked on this device, so a copy would not be whole\. Nothing was deleted\./.test(r.bad) && (await org.peek({ team: tid })).count.files === 2, r && r.bad);
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c; });
  ok('…and it does not stop the run: the booking after it, whose chat is whole, is archived, and the card names the one left waiting', r && /^1 booking archived/.test(r.done) && archives(a) === 3 && r.count === '1 booking is ready to archive.' && r.list.join() === 'TEAM-SECRET odd one' && /“TEAM-SECRET odd one”/.test(r.bad), r && [r.done, r.bad, r.count, archives(a)]);
  await a.ctx.unroute(/\/org\/.*\/export/);
  // (and here the server lists a file for that chat that none of its messages names; another booking waits after it)
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old7', title: 'TEAM-SECRET another later one', date: O.day(-415), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  await until(async () => (await card(a)).count === '2 bookings are ready to archive.');
  await a.ctx.route(/\/org\/.*\/export/, async route => { const res = await route.fetch(), body = await res.json(); if (!body.more) body.files = [...(body.files || []), { fid: 'AAAAAAAAAAAAAAAAAAAAAA', room: room5, msg: 'AAAAAAAAAAAAAAAAAAAAAA', size: 10, n: 1 }]; route.fulfill({ response: res, json: body }); });
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && /no message names/.test(c.bad) && c; }, 60000);
  ok('…nor is a chat for which the server holds a file that no message names: it would be deleted unseen', r && /^The server holds 1 file of the chat of “TEAM-SECRET odd one” that no message names, so a copy would not be whole\. Nothing was deleted\./.test(r.bad) && (await org.peek({ team: tid })).count.files === 2, r && r.bad);
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c; });
  ok('…and that does not stop the run either: the booking after it is archived', r && /^1 booking archived/.test(r.done) && archives(a) === 4 && r.count === '1 booking is ready to archive.', r && [r.done, r.bad, r.count, archives(a)]);

  // --- the final clearing (rulings-7, 8): a booking skipped for holes or missing files on two runs at least a day
  //     apart is offered to the admin to archive without them, naming exactly what is left out; asked once ---
  const FAKE = 'AAAAAAAAAAAAAAAAAAAAAA', files0 = (await org.peek({ team: tid })).count.files;
  ok('a booking skipped on two runs the same day is not yet offered to be archived without what is missing', r && !r.buttons.includes('Archive without them') && r.list.join() === 'TEAM-SECRET odd one', r && r.buttons);
  const skips = await a.page.evaluate(async () => { const x = O.team._, s = JSON.parse(JSON.stringify(x.settings.archSkips || {})); x.settings.archSkips.old5.first -= 864e5 + 1000; await x.db.put('meta', 'settings', x.settings); return s; });   // (as if the first run was a day ago)
  const nf8 = g.files.length;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  ok('skipped again a day or more after it was first, it is offered to be archived without what is missing; this run deleted and copied nothing', r && /no message names/.test(r.bad) && r.buttons.includes('Archive without them') && archives(a) === 4 && g.files.length === nf8 && (await org.peek({ team: tid })).count.files === files0 && skips.old5 && skips.old5.leftOut.files.map(f => f.id).join() === FAKE, r && [r.bad, r.buttons, archives(a), skips]);
  await press(a, 'Archive without them');
  r = await card(a);
  ok('…"Archive without them" asks once, naming exactly what would be left out (a file no message names, by its id and size), with Archive without them and Not now; nothing is sent before the answer', r && /^Archive “TEAM-SECRET odd one” without 1 file that no message names \(file A{22}, 10 bytes\)\? They are left out of the copy and deleted from the team’s server with the chat\. The copy’s README and chat\.json list them\.$/.test(r.ask) && r.buttons.filter(x => x === 'Archive without them').length === 1 && r.buttons.includes('Not now') && archives(a) === 4, r && [r.ask, r.buttons]);
  await press(a, 'Not now');
  r = await card(a);
  ok('…"Not now" archives nothing, and the offer stays', r && r.ask === '' && r.buttons.includes('Archive without them') && archives(a) === 4 && g.files.length === nf8, r && [r.ask, r.buttons]);
  // (rulings-7, 9) While it is being copied, a teammate's upload for that chat finishes and names no message: the
  // device sees no new message, but the room changed on the server, which refuses the confirmation. Nothing is deleted.
  let loose = null;
  g.beforeLast = async () => { loose = await b.page.evaluate(rm => O.files.upload(O.team, { room: rm, blob: new Blob([O.bytes(700, 3)], { type: 'image/jpeg' }), name: 'TEAM-SECRET never sent.jpg', type: 'image/jpeg' }).then(f => f.fid), room5); };
  await press(a, 'Archive without them'); await press(a, 'Archive without them');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  ok('a copy made at one change of the chat on the server is not confirmed at another: an upload for it that finished during the run (no message names it) has the server refuse, the card says so, and nothing is deleted (rulings-7, 9)', r && loose && /^The chat of “TEAM-SECRET odd one” changed on the team’s server while it was being archived/.test(r.bad) && /Nothing was deleted/.test(r.bad) && r.done === '' && archives(a) === 5 && (await org.peek({ team: tid })).count.files === files0 + 1 && r.count === '1 booking is ready to archive.', r && [r.bad, r.done, archives(a), loose]);
  // The next run sees that upload too (the server lists it, with no message), and the offer names both files.
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  await press(a, 'Archive without them');
  r = await card(a);
  ok('…the next run is skipped for both files no message names, and the offer, which still counts from the first skip, names them both', r && new RegExp('^Archive “TEAM-SECRET odd one” without 2 files that no message names \\(file ' + loose + ', \\d+ bytes; file A{22}, 10 bytes\\)\\?').test(r.ask), r && [r.ask, r.bad, loose]);
  // Between the question and the yes, another upload for that chat finishes with no message. The yes was to the two
  // files the question named, not to whatever the next run finds: nothing is archived, and the card asks again,
  // naming all three (rulings-7, 8: it names exactly what is left out; review of X2).
  const loose2 = await b.page.evaluate(rm => O.files.upload(O.team, { room: rm, blob: new Blob([O.bytes(900, 4)], { type: 'image/jpeg' }), name: 'TEAM-SECRET never sent either.jpg', type: 'image/jpeg' }).then(f => f.fid), room5);
  const nf10 = g.files.length, files10 = (await org.peek({ team: tid })).count.files;
  await press(a, 'Archive without them');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  ok('…a yes to the files the question named does not leave out one that came since: nothing is archived, copied or deleted, and the card says more was found and offers again', r && loose2 && r.done === '' && archives(a) === 5 && g.files.length === nf10 && (await org.peek({ team: tid })).count.files === files10 && /^More of the chat of “TEAM-SECRET odd one” could not be copied since you were asked/.test(r.bad) && /Nothing was deleted/.test(r.bad) && r.buttons.includes('Archive without them'), r && [r.bad, r.done, r.buttons, archives(a), g.files.length - nf10]);
  await press(a, 'Archive without them');
  r = await card(a);
  ok('…and the question now names all three', r && new RegExp('^Archive “TEAM-SECRET odd one” without 3 files that no message names \\(').test(r.ask) && r.ask.includes(loose) && r.ask.includes(loose2) && r.ask.includes(FAKE), r && [r.ask, loose, loose2]);
  const nf9 = g.files.length;
  await press(a, 'Archive without them');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  const z8 = g.files[nf9] ? unzipAll(g.files[nf9].bytes) : { files: {}, names: [] }, chat8 = JSON.parse(z8.files['chat.json'] || '{}'), readme8 = String(z8.files['README.txt'] || '');
  ok('"Archive without them" then archives it: the copy is confirmed and the chat, its files and the uploads no message named are gone from the server', r && /^1 booking archived/.test(r.done) && archives(a) === 6 && (await org.peek({ team: tid })).count.files === 0 && r.count === 'No booking is ready to archive.' && opens(z8), r && [r.done, r.bad, r.count, archives(a)]);
  ok('…its chat.json lists what was left out (the files by id and size; no message), and its README says so in words', chat8.leftOut && chat8.leftOut.messages.length === 0 && chat8.leftOut.files.map(f => f.id).sort().join() === [loose, loose2, FAKE].sort().join() && chat8.messages.length === 1 && /Left out, as you chose \(“Archive without them”\): 3 files that no message names \(file /.test(readme8) && readme8.includes(FAKE) && readme8.includes(loose) && readme8.includes(loose2), [chat8.leftOut, readme8.slice(0, 1500)]);
  ok('…and nothing is noted any more as skipped for it', await a.page.evaluate(() => !(O.team._.settings.archSkips || {}).old5), null);
  await a.ctx.unroute(/\/org\/.*\/export/);
  // A message this device could not read and check (a hole) can be left out too: the server still holds it, and the
  // check before anything is deleted takes it as the one left out, not as a message changed during the run (review of X2).
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old9', title: 'TEAM-SECRET unread one', date: O.day(-3), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  const room9 = await a.page.evaluate(() => O.roomOf('old9'));
  await a.page.evaluate(async rm => { await O.say(rm, 'TEAM-SECRET the one nobody can read'); await O.say(rm, 'TEAM-SECRET the one we can'); O.set('bookings', 'old9', { date: O.day(-460) }); await O.settle(); }, room9);
  await until(async () => (await card(a)).count === '1 booking is ready to archive.');
  const hide9 = new Set([1]);
  await a.ctx.route(/\/org\/.*\/export/, async route => { const res = await route.fetch(), body = await res.json(); body.msgs = (body.msgs || []).filter(m => !(m.room === room9 && hide9.has(m.seq))); route.fulfill({ response: res, json: body }); });
  const msgs9 = (await org.peek({ team: tid })).count.msgs;
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  await a.page.evaluate(async () => { const x = O.team._; x.settings.archSkips.old9.first -= 864e5 + 1000; await x.db.put('meta', 'settings', x.settings); });   // (as if the first run was a day ago)
  await press(a, 'Archive now');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  const offered9 = r && r.buttons.includes('Archive without them') && /^1 message in the chat of “TEAM-SECRET unread one” could not be read and checked/.test(r.bad);
  await press(a, 'Archive without them');
  r = await card(a);
  const asked9 = r && /^Archive “TEAM-SECRET unread one” without 1 message this device could not read and check \(number 1 of the chat\)\?/.test(r.ask);
  // (before the yes, another message comes that this device cannot read either: the yes was not to that one)
  await b.page.evaluate(rm => O.say(rm, 'TEAM-SECRET another nobody can read'), room9); hide9.add(3);
  await press(a, 'Archive without them');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  ok('…a yes to the message the question named does not leave out one that came since: nothing is archived, and the card says so and offers again', r && r.done === '' && archives(a) === 6 && /^More of the chat of “TEAM-SECRET unread one” could not be copied since you were asked: 2 messages this device could not read and check \(numbers 1, 3 of the chat\)\. Nothing was deleted\.$/.test(r.bad) && r.buttons.includes('Archive without them'), r && [r.bad, r.done, archives(a)]);
  await press(a, 'Archive without them');
  const nf11 = g.files.length;
  await press(a, 'Archive without them');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && (c.bad || c.done) && c; }, 60000);
  const z9 = g.files[nf11] ? unzipAll(g.files[nf11].bytes) : { files: {}, names: [] }, chat9 = JSON.parse(z9.files['chat.json'] || '{}'), peek9 = await org.peek({ team: tid });
  ok('a booking skipped for a message this device could not read, on two runs a day apart, is archived through "Archive without them": the copy is confirmed (the server\'s rows for those messages are the ones left out), chat.json lists it, and the chat is gone from the server', offered9 && asked9 && r && /^1 booking archived/.test(r.done) && r.bad === '' && archives(a) === 7 && opens(z9) && chat9.leftOut && JSON.stringify(chat9.leftOut.messages) === '[1,3]' && chat9.messages.length === 1 && chat9.messages[0].text === 'TEAM-SECRET the one we can' && peek9.count.msgs === msgs9 + 1 - 3 && r.count === 'No booking is ready to archive.', [offered9, asked9, r && [r.done, r.bad, r.count], archives(a), chat9.leftOut, peek9.count.msgs, msgs9]);
  await a.ctx.unroute(/\/org\/.*\/export/);
  // (one more booking, whose chat is whole, for the banner)
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'old8', title: 'TEAM-SECRET the last one', date: O.day(-405), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  await until(async () => (await card(a)).count === '1 booking is ready to archive.');

  // --- the banner's Archive now ---
  await press(a, 'Archive now', '#org-stub-offers');
  r = await until(async () => a.page.evaluate(() => { const s = document.querySelector('.sheet .org-arch'); return s && s.querySelector('.org-arch-done') && { done: s.querySelector('.org-arch-done').textContent, title: s.closest('.sheet').textContent.slice(0, 20) }; }), 60000);
  ok('the banner\'s Archive now starts the run from that tap and shows the Archive card in a sheet', r && /^1 booking archived to ada\.personal@example\.com’s Google Drive/.test(r.done) && archives(a) === 8, r);
  const z5 = z8, c5 = JSON.parse(z5.files['chat.json'] || '{"messages":[]}'), named = c5.messages.flatMap(m => m.files || []);
  ok('every file chat.json names is in the zip under that very name, also one whose name was cut short just after a dot', named.length === 2 && named.every(n => z5.files[n]) && sha(z5.files[named[1]] || '') === sha(bytesOf(DOTTED.n, DOTTED.seed)), [named, z5.names]);
  r = await until(async () => { const x = await a.page.evaluate(() => [...document.querySelectorAll('#org-stub-offers .org-offer')].map(o => o.textContent)); return x.length === 1 && x; });
  ok('…and once nothing waits, the banner offers only Download everything', r && /Download everything$/.test(r[0]), r);
  ok('nothing went to the organisation\'s server in plain, and no error was written', a.plainSent.length === 0 && a.errors.length === 0, [a.plainSent, a.errors]);
  for (const d of [a, b]) await d.ctx.close();
}

/* ============================== f: a file that does not open ============================== */
// A member's device can send a message whose file entry carries another key than the one its chunks were sealed with:
// the server cannot tell (it sees sealed bytes) and no other device can until it opens a chunk. Such a file must stop
// only itself: not Download everything for everyone who reads the chat, and not every archive of its booking.
async function unopenedGroup(browser, org) {
  const t = await team(browser, org, 'f'), { a, b, tid, room } = t;
  const sent = await b.page.evaluate(async r => {
    const env = await import('./js/org/envelope.js'), out = [];
    for (const rm of ['g', r]) { const f = await O.files.upload(O.team, { room: rm, blob: new Blob([O.bytes(40000, 9)], { type: 'image/jpeg' }), name: 'TEAM-SECRET does not open.jpg', type: 'image/jpeg' }); out.push(await O.try(() => O.say(rm, 'TEAM-SECRET look at this', { files: [{ ...f, key: env.newFile().key }] }))); }
    return out;
  }, room);
  await a.page.evaluate(() => O.send('g', 'TEAM-SECRET a photo that opens', [{ name: 'TEAM-SECRET opens.jpg', type: 'image/jpeg', n: 50000, seed: 8 }]));
  await even(a, b); await even(a, b);
  ok('(a member\'s device sent, in General and in a booking\'s chat, a message whose file does not open under the key it names; the server took both)', sent.every(x => x.ok), sent);
  const SH = '.sheet:has(.org-everything)', chatName = `${await a.page.evaluate(() => O.day(-399))} TEAM-SECRET harbour shoot`;
  const sheetOf = d => d.page.evaluate(s => { const el = document.querySelector(s); if (!el) return null; const t = sel => [...el.querySelectorAll(sel)].map(x => x.textContent).join(' | '); return { done: t('.org-everything-done'), bad: t('.org-arch-bad'), text: el.textContent }; }, SH);
  for (const [who, d] of [['the admin', a], ['a member', b]]) {
    d.downloads.length = 0;
    await press(d, 'Download everything', '#org-stub-all');
    const s = await until(async () => { const s = await sheetOf(d); return s && (s.done || s.bad) && s; }, 60000);
    const got = s && s.done ? await saved(d, 1) : [], z = got[0] ? unzipAll(got[0].bytes) : null, list = z ? String(z.files['Files that did not open.txt'] || '') : '';
    ok(`Download everything (${who}) finishes although a teammate's file does not open, and says so`, s && /^Done: /.test(s.done) && s.bad === '' && /2 files could not be opened on this device/.test(s.text) && !/format: the chunk/.test(s.text), s);
    ok('…its zip opens and holds everything else, byte for byte, with a file that says which files are missing, whose they were and in which chat; the README says what that file is', z && opens(z) && sameFiles(z, IN_ZIP.map(n => n.slice(6)), FILES, `files/${chatName}/`) && sha(z.files['files/General/2-TEAM-SECRET opens.jpg'] || '') === sha(bytesOf(50000, 8)) && !Object.keys(z.files).some(n => /does not open/.test(n)) && (list.match(/TEAM-SECRET bea’s file “TEAM-SECRET does not open\.jpg”/g) || []).length === 2 && /^General: /m.test(list) && new RegExp('^' + chatName + ': ', 'm').test(list) && /Files that did not open\.txt/.test(String(z.files['README.txt'])), z ? [z.names, list] : s);
    await tap(d, 'Close', SH); await d.page.waitForFunction(s => !document.querySelector(s), SH);
  }
  // The archive: the booking whose chat holds that file is not deleted; the other one is archived.
  a.downloads.length = 0;
  await press(a, 'Save to this device');
  let r = await until(async () => { const c = await card(a); return c && (c.ask || (!c.buttons.includes('Stop') && (c.bad || c.done))) && c; }, 60000);
  ok('Save to this device goes on past it: the booking with a whole chat is saved and asked about, the other is not offered for deletion', r && /^Is “Vdex archive .* TEAM-SECRET wedding film\.zip” saved where you can find it\?$/.test(r.ask), r && [r.ask, r.bad, r.done]);
  await tap(a, 'Yes, delete it from the team');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 30000);
  ok('…the card names the file that did not open, whose it was and in which chat; nothing of that booking was deleted, and its chat can be opened from there', r && /^1 booking archived/.test(r.done) && /“TEAM-SECRET does not open\.jpg”, sent by TEAM-SECRET bea on .+ in the chat of “TEAM-SECRET harbour shoot”, could not be opened on this device/.test(r.bad) && /Nothing was deleted/.test(r.bad) && r.buttons.includes('Open its chat') && archives(a) === 1 && r.count === '1 booking is ready to archive.' && !/format: the chunk|Something went wrong/.test(r.text) && (await org.peek({ team: tid })).count.files === 7, r && [r.done, r.bad, r.buttons, archives(a)]);
  // The admin opens that chat from the card, deletes the message, and taps again: now it is archived.
  await tap(a, 'Open its chat');
  const CS = '.org-chat-sheet';
  await until(() => a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-msg')].some(x => /look at this/.test(x.textContent) && x.querySelector('.org-msg-more')), CS), 20000);
  await a.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-msg')].find(x => /look at this/.test(x.textContent)).querySelector('.org-msg-more').click(); }, CS);
  await a.page.evaluate(s => { [...document.querySelectorAll(s + ' .org-menu [role=menuitem]')].find(x => /^Delete/.test(x.textContent)).click(); }, CS);
  await a.page.click('.org-ask .btn.danger'); await a.page.evaluate(() => O.settle());
  await a.page.evaluate(s => document.querySelector(s + ' .sheet-head [aria-label=Close]').click(), CS);
  await press(a, 'Save to this device');
  r = await until(async () => { const c = await card(a); return c && (c.ask || (!c.buttons.includes('Stop') && c.bad)) && c; }, 60000);
  if (r && r.ask) await tap(a, 'Yes, delete it from the team');
  r = await until(async () => { const c = await card(a); return c && c.done && !c.ask && c; }, 30000);
  ok('…the chat of that booking opens from the card; once the admin deleted that message there, the booking is archived at the next tap', r && /^1 booking archived/.test(r.done) && r.bad === '' && archives(a) === 2 && r.count === 'No booking is ready to archive.', r && [r.done, r.bad, archives(a)]);
  for (const d of [a, b]) ok('no error was written, and nothing went to the server in plain', d.errors.length === 0 && d.plainSent.length === 0, [d.errors, d.plainSent]);
  for (const d of [a, b]) await d.ctx.close();
}

/* ============================== e: 320 px at Extra large text, and desktop width ============================== */
async function layoutGroup(browser, org) {
  const phone = { viewport: { width: 320, height: 640 }, more: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
  const t = await team(browser, org, 'e', { aMore: phone, bMore: { viewport: { width: 1280, height: 800 } } }), { a, b } = t, g = await fakeGoogle(a);
  // (the desktop is the admin's too in this group: the team's second admin device would need a join; Bea's shows a member's card)
  await a.page.evaluate(async () => { document.documentElement.dataset.text = 'xlarge'; localStorage.setItem('logi-google-email', 'ada.with.a.long.address@studio.example.com'); O.store.upsert('bookings', { id: 'old9', title: 'TEAM-SECRET Averyveryverylongbookingnamethatcannotbreakanywhere for a client', client: 'TEAM-SECRET client', date: O.day(-700), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); O.opts = { partBytes: 6 * 1024 * 1024 }; return O.shell(); });
  const font = await a.page.evaluate(() => getComputedStyle(document.body).fontFamily + ' / ' + getComputedStyle(document.documentElement).fontSize);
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
      if (el.matches('button, summary') && !el.disabled && (r.height < 43.5 || r.width < 43.5)) bad.push(name + ' is too small to tap: ' + Math.round(r.width) + '×' + Math.round(r.height));
    }
    return bad;
  }, scope);
  const shot = (d, name) => (process.env.S ? d.page.screenshot({ path: path.join(process.env.S, name), fullPage: false }).catch(() => {}) : null);
  await until(async () => { const c = await card(a); return c && /frees/.test(c.frees) && c.list.length === 3; });
  let bad = await fits(a, '#org-stub'); await shot(a, '137-phone-card.png');
  ok(`320 px at Extra large text (${font}): the Archive card with three bookings waiting (a long name among them), a long account address, its three buttons and the offers fits`, bad.length === 0, bad);
  await a.ctx.route(CHUNK, async route => { await sleep(250); route.continue(); });
  await press(a, 'Save to this device');
  await until(async () => { const c = await card(a); return c && c.bar && c.parts; }, 30000);
  bad = await fits(a, '#org-stub'); await shot(a, '137-phone-run.png');
  ok('…the run, with its progress, the number of parts and Stop, fits', bad.length === 0, bad);
  await until(async () => (await card(a)).ask, 60000);
  await a.page.evaluate(() => document.querySelector('.org-arch-run').scrollIntoView());
  bad = await fits(a, '#org-stub'); await shot(a, '137-phone-ask.png');
  ok('…the question after saving, with five long file names and its two answers, fits', bad.length === 0, bad);
  await tap(a, 'Yes, delete them from the team');
  await until(async () => (await card(a)).done, 30000);
  await a.page.evaluate(() => { document.querySelector('.org-arch-old').open = true; document.querySelector('.org-arch-old').scrollIntoView(); });
  bad = await fits(a, '#org-stub'); await shot(a, '137-phone-archived.png');
  ok('…and so does the card afterwards, with the list of archived bookings open', bad.length === 0, bad);
  await press(a, 'Download everything', '#org-stub-all');
  const SH = '.sheet:has(.org-everything)';
  await until(async () => a.page.evaluate(s => !!document.querySelector(s + ' .org-everything-done'), SH), 60000);
  bad = await fits(a, SH); await shot(a, '137-phone-everything.png');
  ok('…and the Download everything sheet when it is done', bad.length === 0, bad);
  // desktop: a member's page (the archived list, the button), then the sheet
  await until(async () => { await b.page.evaluate(() => O.pullNow()); const c = await card(b); return c && c.olds.length === 3; });
  await b.page.evaluate(() => { document.querySelector('.org-arch-old').open = true; });
  bad = await fits(b, '#org-stub'); await shot(b, '137-desktop-card.png');
  ok('desktop width: a member\'s Team page with the archived bookings and Download everything fits', bad.length === 0, bad);
  await press(b, 'Download everything', '#org-stub-all');
  await until(async () => b.page.evaluate(s => !!document.querySelector(s + ' .org-everything-done'), SH), 60000);
  bad = await fits(b, SH); await shot(b, '137-desktop-everything.png');
  ok('…and the Download everything sheet fits', bad.length === 0, bad);
  ok('no error was written on either screen', a.errors.length === 0 && b.errors.length === 0 && g.calls.length === 0, [a.errors, b.errors]);
  for (const d of [a, b]) await d.ctx.close();
}

/* ============================== u: the shoot days' chats (B5b, idea 12; §15.19) ============================== */
// The server deletes a booking's shoot days' chats with its own (cloudflare/org/team.mjs op_archive), so the copy holds
// them: days/<day>.json and their files under files/days/<day>/, every byte; the README says so; Download everything
// names a day's chat by its booking and day.
async function unitGroup(browser, org) {
  const t = await team(browser, org, 'u'), { a, b, tid, room } = t, day2 = room + '.d2';
  const dates = await a.page.evaluate(() => [O.day(-400), O.day(-399)]);
  await b.page.evaluate(async ([r, f]) => { await O.send(r, 'TEAM-SECRET day two wrap', f); }, [day2, [FILES[0]]]);
  await even(a, b);
  await a.page.evaluate(() => { O.opts = undefined; return O.shell(); });
  await until(async () => { const c = await card(a); return c && c.count === '2 bookings are ready to archive.'; });
  const peek0 = await org.peek({ team: tid });
  a.downloads.length = 0;
  await press(a, 'Save to this device');
  await until(async () => (await card(a)).ask, 60000);
  const got = await saved(a, 2), zip = got.find(x => /harbour shoot\.zip$/.test(x.name)), z = zip ? unzipAll(zip.bytes) : null;
  const dayJson = z && z.files['days/Day 2 ' + dates[1] + '.json'] ? JSON.parse(z.files['days/Day 2 ' + dates[1] + '.json']) : null;
  ok('the copy of a booking holds its shoot days\' chats: days/Day 2 <date>.json with the day\'s messages', z && opens(z) && dayJson && dayJson.messages.length === 1 && dayJson.messages[0].text === 'TEAM-SECRET day two wrap', z && [z.names, dayJson]);
  ok('…and the day\'s files, byte for byte, under files/days/', z && sameFiles(z, ['files/days/Day 2 ' + dates[1] + '/1-TEAM-SECRET harbour.jpg'], [FILES[0]]) && dayJson.messages[0].files[0] === 'files/days/Day 2 ' + dates[1] + '/1-TEAM-SECRET harbour.jpg', z && [z.names, dayJson && dayJson.messages[0]]);
  ok('…while the booking\'s own chat stays as it was, and the README names days/', z && JSON.parse(z.files['chat.json']).messages.length === 5 && /days\/ +Each shoot day’s chat/.test(String(z.files['README.txt'])), z && String(z.files['README.txt']));
  await tap(a, 'Yes, delete them from the team');
  await until(async () => { const c = await card(a); return c && c.done; }, 30000);
  const peek = await org.peek({ team: tid });
  ok('confirmed, the day\'s chat goes from the server with the booking\'s (messages and files)', peek.count.files === 0 && peek.count.msgs === peek0.count.msgs - 6, [peek0.count, peek.count]);
  // Download everything names a day's chat by its booking and day (here, a booking still on the lists)
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'now2', title: 'TEAM-SECRET two day job', date: O.day(5), endDate: O.day(6), status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
  const d2 = await a.page.evaluate(() => O.roomOf('now2') + '.d2');
  await a.page.evaluate(r => O.say(r, 'TEAM-SECRET day two of the job'), d2);
  a.downloads.length = 0;
  await press(a, 'Download everything', '#org-stub-all');
  await until(async () => { const s = await sheetOf(a); return s && (s.done || s.bad); }, 60000);
  await until(async () => a.downloads.length > 0 && a.downloads.every(x => x.done), 30000);
  const all = a.downloads.map(x => unzipAll(fs.readFileSync(x.path))), names = all.flatMap(x => x.names).filter(n => n.startsWith('chats/'));
  ok('Download everything names a shoot day\'s chat by its booking and day', names.some(n => /^chats\/.*TEAM-SECRET two day job – Day 2, .*\.json$/.test(n)) && !names.some(n => /deleted/.test(n)), names);
  // A shoot day's chat that is not whole (here a message this device cannot read, as one the keeping rule deleted would
  // be) stops the booking; skipped again a day later, the card offers to archive it without what is missing, naming the
  // day's chat, as for the booking's own (rulings-7, 8; review of B5b).
  await a.page.evaluate(() => { const s = document.querySelector('.sheet:has(.org-everything)'); const c = s && [...s.querySelectorAll('button')].find(x => x.textContent === 'Close'); if (c) c.click(); });
  await a.page.waitForFunction(() => !document.querySelector('.sheet:has(.org-everything)'));
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'oldd', title: 'TEAM-SECRET gappy days', date: O.day(-3), endDate: O.day(-2), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  const dd2 = await a.page.evaluate(() => O.roomOf('oldd') + '.d2');
  await a.page.evaluate(async r => { await O.say(r, 'TEAM-SECRET day gap lost'); await O.say(r, 'TEAM-SECRET day gap kept'); O.set('bookings', 'oldd', { date: O.day(-460), endDate: O.day(-459) }); await O.settle(); }, dd2);
  await until(async () => (await card(a)).count === '1 booking is ready to archive.');
  await a.ctx.route(/\/org\/.*\/export/, async route => { const res = await route.fetch(), body = await res.json(); body.msgs = (body.msgs || []).filter(m => !(m.room === dd2 && m.seq === 1)); route.fulfill({ response: res, json: body }); });
  const msgsD = (await org.peek({ team: tid })).count.msgs;
  await press(a, 'Save to this device');
  let r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  ok('a booking whose shoot day\'s chat is not whole is skipped, naming the day\'s chat, and not yet offered to be archived without it', r && /The chat of “TEAM-SECRET gappy days – Day 2, [^”]+” could not all be read and checked/.test(r.bad) && !r.buttons.includes('Archive without them'), r && [r.bad, r.buttons]);
  await a.page.evaluate(async () => { const x = O.team._; x.settings.archSkips.oldd.first -= 864e5 + 1000; await x.db.put('meta', 'settings', x.settings); });   // (as if the first run was a day ago)
  await press(a, 'Save to this device');
  r = await until(async () => { const c = await card(a); return c && !c.buttons.includes('Stop') && c.bad && c; }, 60000);
  const offeredD = r && r.buttons.includes('Archive without them');
  await press(a, 'Archive without them');
  r = await card(a);
  ok('…skipped again a day later, it is offered to be archived without it, the question naming the day\'s chat and the message', offeredD && r && /^Archive “TEAM-SECRET gappy days” without in the chat of “TEAM-SECRET gappy days – Day 2, [^”]+”, 1 message this device could not read and check \(number 1 of the chat\)\?/.test(r.ask), r && [offeredD, r.ask, r.buttons]);
  a.downloads.length = 0;
  await press(a, 'Archive without them');
  await until(async () => { const c = await card(a); return c && /Yes, delete it/.test(c.buttons.join()); }, 60000);
  const gotD = await saved(a, 1), zD = gotD[0] ? unzipAll(gotD[0].bytes) : null, dName = zD ? zD.names.find(n => /^days\/Day 2 .*\.json$/.test(n)) : '', dayD = dName ? JSON.parse(zD.files[dName]) : null;
  await tap(a, 'Yes, delete it from the team');
  r = await until(async () => { const c = await card(a); return c && c.done && c; }, 30000);
  const peekD = await org.peek({ team: tid });
  ok('…and with the yes it is archived: the day\'s file lists what was left out, the README says so, and the day\'s chat is gone from the server', zD && opens(zD) && dayD && JSON.stringify(dayD.leftOut && dayD.leftOut.messages) === '[1]' && dayD.messages.length === 1 && dayD.messages[0].text === 'TEAM-SECRET day gap kept' && /Left out, as you chose/.test(String(zD.files['README.txt'])) && /^1 booking archived/.test(r.done) && peekD.count.msgs === msgsD - 2, [zD && zD.names, dayD, r && r.done, msgsD, peekD.count.msgs]);
  await a.ctx.unroute(/\/org\/.*\/export/);
  ok('no error was written on either screen (shoot days)', a.errors.length === 0 && b.errors.length === 0, [a.errors, b.errors]);
  for (const d of [a, b]) await d.ctx.close();
}

(async () => {
  let browser = null, org = null;
  try {
    if (want('z')) await zipGroup();
    if (['a', 'b', 'c', 'd', 'e', 'f', 'u'].some(want)) {
      browser = await chromium.launch();
      org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
      if (want('a')) await driveGroup(browser, org);
      if (want('b')) await deviceGroup(browser, org);
      if (want('c')) await everythingGroup(browser, org);
      if (want('d')) await rulesGroup(browser, org);
      if (want('e')) await layoutGroup(browser, org);
      if (want('f')) await unopenedGroup(browser, org);
      if (want('u')) await unitGroup(browser, org);
    }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop(); if (browser) await browser.close();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* the system clears it */ }
})();
