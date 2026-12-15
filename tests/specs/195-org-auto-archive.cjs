// Vdex for Organisations, automatic archive (idea 23): the admin chooses how many months after a booking's last day it
// is archived, and whether that happens by itself. The rule is the team's own, sealed in team:main (only an admin's
// device may write it; the server cannot read it). The archive itself is the one of js/org/archive.js: done on an
// admin's device, to that admin's Google Drive, the copy confirmed by Google before the server deletes the booking's
// chat and files. By itself only where Google is still signed in on that device (no window can open without a tap),
// at most once a day; otherwise the card says a tap is needed.
// Real devices (browser contexts) against the real organisation Worker in workerd (tests/org-harness.cjs); Google is
// stood in for at its real addresses, as spec 137 does.
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';

const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { team: null };
  for (const m of ['api', 'proto', 'space', 'sync', 'outbox', 'live']) O[m] = await at(m);
  O.store = await import('./js/store.js');
  O.settle = async (t = O.team, ms = 15000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > end) return v; await new Promise(res => setTimeout(res, 40)); } };
  O.day = (off = 0, months = 0) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setMonth(d.getMonth() + months); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  O.try = async fn => { try { return { ok: await fn() }; } catch (e) { return { err: { name: e && e.name, code: e && e.code, message: e && e.message } }; } };
  O.pullNow = () => O.sync.pull(O.team, { why: 'test' });
  O.roomOf = id => 'b.' + O.team._.ridKey.get('booking:' + id);
  O.say = async (room, text) => { const r = await O.outbox.message(O.team, { room, text }); await O.settle(); return r.id; };
  // the shell's part for the archive (as spec 137's stand-in): start() once the team is open, and the Archive card
  O.shell = async () => {
    const archive = O.archive = await import('./js/org/archive.js');
    await archive.start();
    const old = document.getElementById('org-stub'); if (old) old.remove();
    const page = document.createElement('div'); page.id = 'org-stub'; page.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 14px;z-index:50';
    document.body.append(page);
    if (O.cardOff) O.cardOff();
    O.cardOff = archive.card(page);
    return true;
  };
  return true;
};

let ips = 0;
async function newDevice(browser, { token = false } = {}) {
  const ip = '10.195.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  // A Google sign-in of the person's own Vdex that is still good for the files Vdex makes: what lets the archive run by itself.
  if (token) await ctx.addInitScript(s => { try { localStorage.setItem('logi-google-tokens', JSON.stringify({ [s]: { value: 'TEST-ONLY-sign-in-one', exp: Date.now() + 3600e3 } })); } catch (e) {} }, DRIVE_FILE);
  const d = { ctx, ip, errors: [], requests: [] };
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname.startsWith('/org')) d.requests.push(q.method() + ' ' + u.pathname); });
  const page = d.page = await ctx.newPage();
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(tools);
  return d;
}
async function signIn(org, d, email, purpose) {
  const after = Date.now();
  await d.page.evaluate(([e, p]) => O.api.signIn.start(e, p), [email, purpose]);
  const code = await org.codeFor(email, { after });
  return d.page.evaluate(([e, c, p]) => O.api.signIn.verify(e, c, p), [email, code, purpose]);
}
async function startTeam(org, d, email) {
  await org.trialClear(email);
  await signIn(org, d, email, 'start');
  return d.page.evaluate(async ([e]) => { const { secret } = await O.space.start.draft({ name: 'TEAM-SECRET films', email: e }); await O.space.start.confirm(secret); O.team = await O.space.start.send().done; O.space.show(true); await O.settle(); return { tid: O.team.tid }; }, [email]);
}
async function joinTeam(org, a, b, email, pages) {
  const inv = await a.page.evaluate(([e, p]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p }), [email, pages]);
  const s = await signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
// Google's Drive, stood in for: whose it is, its folders, and resumable uploads that finish in one piece.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Location, Range', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
async function fakeGoogle(d) {
  const g = d.google = { calls: [], lib: 0, folders: [], files: [], sessions: new Map() };
  await d.ctx.route('https://accounts.google.com/gsi/client*', route => { g.lib++; route.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google={accounts:{oauth2:{initTokenClient(){return{requestAccessToken(){window.__asked=(window.__asked||0)+1;}}}}}};' }); });
  await d.ctx.route('https://www.googleapis.com/**', async route => {
    const q = route.request(), u = new URL(q.url()), m = q.method(), who = String(q.headers().authorization || '') === 'Bearer TEST-ONLY-sign-in-one' ? 'ada.drive@example.com' : '';
    const json = (status, body, headers = {}) => route.fulfill({ status, headers: { ...CORS, 'Content-Type': 'application/json; charset=UTF-8', ...headers }, body: JSON.stringify(body) });
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    g.calls.push(m + ' ' + u.pathname);
    const session = u.searchParams.get('upload_id');
    if (!session && !who) return json(401, { error: { code: 401 } });
    if (u.pathname === '/drive/v3/about') return json(200, { user: { emailAddress: who } });
    if (u.pathname === '/drive/v3/files' && m === 'GET') return json(200, { files: g.folders.map(f => ({ id: f.id, name: f.name })) });
    if (u.pathname === '/drive/v3/files' && m === 'POST') { const f = { id: 'folder-' + (g.folders.length + 1), name: JSON.parse(q.postData() || '{}').name }; g.folders.push(f); return json(200, { id: f.id }); }
    if (u.pathname === '/upload/drive/v3/files' && m === 'POST') { const id = 'up-' + (g.sessions.size + 1); g.sessions.set(id, { meta: JSON.parse(q.postData() || '{}'), size: 0, parts: [] }); return route.fulfill({ status: 200, headers: { ...CORS, Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=' + id }, body: '' }); }
    if (u.pathname === '/upload/drive/v3/files' && m === 'PUT' && g.sessions.has(session)) {
      const s = g.sessions.get(session), range = q.headers()['content-range'] || '', body = q.postDataBuffer() || Buffer.alloc(0), put = /^bytes (\d+)-(\d+)\/(\*|\d+)$/.exec(range);
      if (put) { s.parts.push(body); s.size += body.length; }
      const total = put ? put[3] : (/\/(\d+)$/.exec(range) || [])[1];
      if (total && total !== '*' && s.size === Number(total)) { const f = { id: 'file-' + (g.files.length + 1), name: s.meta.name, size: s.size }; g.files.push(f); return json(200, { id: f.id, name: f.name, size: String(f.size) }); }
      return route.fulfill({ status: 308, headers: { ...CORS, ...(s.size ? { Range: 'bytes=0-' + (s.size - 1) } : {}) }, body: '' });
    }
    return json(404, { error: 'unknown' });
  });
  return g;
}
const card = d => d.page.evaluate(() => { const c = document.querySelector('#org-stub .org-arch'); if (!c) return null; const t = sel => [...c.querySelectorAll(sel)].map(x => x.textContent); return { count: t('.org-arch-count').join(), rule: t('.org-arch-rule').join(' | '), done: t('.org-arch-done').join(), bad: t('.org-arch-bad').join(' | '), olds: t('.org-arch-old li'), buttons: t('button'), text: c.textContent }; });
const archives = d => d.requests.filter(r => /^POST .*\/archive$/.test(r)).length;

async function main(browser, org) {
  const a = await newDevice(browser, { token: true }), b = await newDevice(browser), g = await fakeGoogle(a);
  const { tid } = await startTeam(org, a, 'ada.auto@example.com');
  // Three bookings: one ended 8 months ago (with a chat), one 20 months ago, one next week.
  await a.page.evaluate(async () => {
    for (const [id, title, off] of [['m8', 'TEAM-SECRET eight months', -8], ['m20', 'TEAM-SECRET twenty months', -20], ['now', 'TEAM-SECRET next week', 0]]) O.store.upsert('bookings', { id, title, date: O.day(off ? -2 : 7, off), endDate: O.day(off ? -1 : 8, off), status: 'Confirmed', crew: [], gear: [], kits: [] });
    await O.settle();
  });
  await joinTeam(org, a, b, 'bea.auto@example.com', ['bookings']);
  await a.page.evaluate(async () => { const r = O.roomOf('m8'); await O.say(r, 'TEAM-SECRET wrap at six'); });

  // --- the rule, as it is before anyone chooses ---
  let r = await a.page.evaluate(() => ({ rule: O.team.archiveRule ? O.team.archiveRule() : null, due: O.team.archiveDue().map(x => x.id).join(), lists: O.team.db.bookings.map(x => x.id).sort().join(), choices: O.proto.KEEP && O.proto.KEEP.archiveMonths }));
  ok('a team starts with the rule of decision 11: archived 12 months after a booking ends, and only from the admin\'s tap', r.rule && r.rule.auto === false && r.rule.months === 12 && r.due === 'm20' && r.lists === 'm8,now', r);
  ok('the months an admin may choose are 6, 12, 18, 24 and 36 (js/org/proto.js KEEP.archiveMonths)', JSON.stringify(r.choices) === '[6,12,18,24,36]', r.choices);

  // --- a member cannot set it ---
  r = await b.page.evaluate(async () => O.try(() => O.team.admin.archiveRule({ auto: true, months: 6 })));
  ok('a member\'s device cannot set the team\'s archive rule', !!r.err, r);

  // --- the admin chooses 6 months, by hand first ---
  await a.page.evaluate(async () => { await O.team.admin.archiveRule({ auto: false, months: 6 }); await O.settle(); });
  r = await a.page.evaluate(() => ({ rule: O.team.archiveRule(), due: O.team.archiveDue().map(x => x.id).sort().join(), lists: O.team.db.bookings.map(x => x.id).join() }));
  ok('with 6 months chosen, the booking that ended 8 months ago leaves the lists and waits for the archive', r.rule.months === 6 && r.rule.auto === false && r.due === 'm20,m8' && r.lists === 'now', r);
  r = await until(async () => { await b.page.evaluate(() => O.pullNow()); return b.page.evaluate(() => ({ rule: O.team.archiveRule(), lists: O.team.db.bookings.map(x => x.id).join() })); }, 15000);
  ok('…on every device: a member\'s lists follow the team\'s rule (it travels sealed, as team:main)', r && r.rule.months === 6 && r.lists === 'now', r);
  await a.page.evaluate(() => O.shell());
  r = await a.page.evaluate(() => [O.archive.bannerText({ date: O.day(10, -6), endDate: O.day(10, -6) }), O.archive.bannerText({ date: O.day(40, -6), endDate: O.day(40, -6) })]);
  ok('a booking\'s page says when it will be archived by the team\'s rule (10 days from now, at 6 months; nothing yet 40 days out)', /This booking will be archived on /.test(r[0]) && r[1] === '', r);
  await sleep(1500);
  r = await card(a);
  ok('with the rule by hand, nothing is archived by itself: the card waits for a tap, says the rule, and Google was not asked', archives(a) === 0 && g.calls.length === 0 && r && r.count === '2 bookings are ready to archive.' && /6 months after/.test(r.rule) && /when you tap/.test(r.rule), [r, g.calls]);

  // --- automatic ---
  await a.page.evaluate(async () => { await O.team.admin.archiveRule({ auto: true, months: 6 }); await O.settle(); });
  await a.page.evaluate(() => O.shell());
  r = await until(async () => { const c = await card(a); return c && c.olds.length === 2 && c; }, 60000);
  ok('automatic: once the admin\'s device has the team open, every booking that waits is archived to the admin\'s Google Drive with no tap', r && archives(a) === 2 && g.files.length === 2 && g.files.every(f => /\.zip$/.test(f.name)) && (await a.page.evaluate(() => window.__asked || 0)) === 0 && g.lib === 0, [r, g.calls.slice(0, 6)]);
  ok('…and the card says it was done by the team\'s rule, to which Drive', r && /archived automatically/i.test(r.done + ' ' + r.rule) && /ada\.drive@example\.com/.test(r.text), r);
  const peek = await org.peek({ team: tid });
  ok('…each copy confirmed before the server deleted that booking\'s chat: the chat of the booking 8 months old is gone from the server', peek.count.msgs === 0 && peek.count.arch === 2, peek.count);

  // --- once a day, and never without Google ---
  const before = g.calls.length;
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'm9', title: 'TEAM-SECRET nine months', date: O.day(-2, -9), endDate: O.day(-1, -9), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); });
  await a.page.evaluate(() => O.shell());
  await sleep(1500);
  ok('the automatic run comes at most once a day on a device: a booking that falls due later the same day waits for the next day or a tap', archives(a) === 2 && g.calls.length === before, [archives(a), g.calls.slice(before)]);

  // --- the silent sign-in keeps to the account the admin chose this visit (Use another account) ---
  r = await a.page.evaluate(() => { const pick = O.archive.silentPick, t = Date.now(), tok = { value: 'T', exp: t + 6e4, account: 'other@example.com' }; return pick ? [pick(tok, '', t), pick(tok, 'other@example.com', t), pick(tok, 'chosen@example.com', t), pick({ ...tok, exp: t - 1 }, 'other@example.com', t), pick(null, '', t)] : null; });
  ok('the automatic run\'s silent sign-in uses this visit\'s token only for the account chosen this visit, and with an account chosen never falls back to Vdex\'s own Google sign-in (another Drive)', JSON.stringify(r) === JSON.stringify(['T', 'T', '', '', null]), r);
  for (const d of [a, b]) { ok('no page error on ' + d.ip, d.errors.length === 0, d.errors); await d.ctx.close(); }
}
async function noGoogle(browser, org) {
  // auto on, but this admin's Vdex has no Google sign-in that is still good: nothing happens by itself, and the card says a tap is needed
  const a = await newDevice(browser), g = await fakeGoogle(a);
  await startTeam(org, a, 'ada.nogoogle@example.com');
  await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'm20', title: 'TEAM-SECRET old', date: O.day(-2, -20), endDate: O.day(-1, -20), status: 'Done', crew: [], gear: [], kits: [] }); await O.settle(); await O.team.admin.archiveRule({ auto: true, months: 12 }); await O.settle(); });
  await a.page.evaluate(() => O.shell());
  await sleep(2000);
  const r = await card(a);
  ok('automatic, but Google is not signed in on this device: nothing is archived, no Google window opens, and the card says to tap Archive now', archives(a) === 0 && g.lib === 0 && (await a.page.evaluate(() => window.__asked || 0)) === 0 && r && /sign in to Google/i.test(r.rule) && r.buttons.includes('Archive now'), [r, g.calls]);
  await a.ctx.close();
}

(async () => {
  let browser = null, org = null;
  try {
    browser = await chromium.launch();
    org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
    await main(browser, org);
    await noGoogle(browser, org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop(); if (browser) await browser.close();
})();
