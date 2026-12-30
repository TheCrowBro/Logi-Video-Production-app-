// A two-person team for Make smaller's sending specs (B5c: 372, 376): Ada (the admin) and Bea (a member with
// Bookings), real devices against the organisation Worker in workerd, as spec 191 does it, with the stand-in for the
// shell's chat. Only what those specs use.
const path = require('path');
const { acceptTerms } = require('./helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };

const tools = async () => {
  const at = name => import('./js/org/' + name + '.js');
  const O = window.O = { team: null };
  for (const m of ['api', 'idb', 'proto', 'space', 'sync', 'outbox', 'live', 'files', 'smaller']) O[m] = await at(m);
  O.store = await import('./js/store.js');
  O.settle = async (t = O.team, ms = 10000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > end) return v; await new Promise(res => setTimeout(res, 40)); } };
  O.room = async (room, opts) => (await O.sync.room(O.team, room, opts)).map(m => ({ seq: m.seq, id: m.id, text: m.text, mine: m.mine, pending: m.pending, files: m.files }));
  O.toasts = [];
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList && n.classList.contains('toast')) O.toasts.push(n.textContent); }).observe(document.body, { childList: true, subtree: true });
  O.b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  O.shell = async () => {
    const chat = O.chat = await import('./js/org/chat.js');
    await chat.start();
    window.vdexTeam = { chatCard: el => chat.card(el), chatSlot: (el, opts) => chat.slot(el, opts), openChat: opts => chat.open(opts), unread: room => chat.unread(room) };
    const old = document.getElementById('org-stub'); if (old) old.remove();
    const page = document.createElement('div'); page.id = 'org-stub'; page.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 14px;z-index:50;box-sizing:border-box';
    page.append(Object.assign(document.createElement('h1'), { textContent: 'Team' }));
    document.body.append(page);
    O.cardOff = window.vdexTeam.chatCard(page);
    return true;
  };
  return true;
};
let ips = 0;
async function newDevice(browser, { viewport = { width: 420, height: 860 } } = {}) {
  const ip = '10.' + (180 + (process.pid % 40)) + '.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: { 'X-Test-IP': ip }, acceptDownloads: true });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('./helpers.cjs').teamGroupsOpen());
  const d = { ctx, errors: [], plainSent: [] };
  ctx.on('request', q => { const u = new URL(q.url()); if (!u.pathname.startsWith('/org')) return; const body = q.postDataBuffer(); if (body && body.includes('TEAM-SECRET')) d.plainSent.push(q.method() + ' ' + u.pathname); });
  const page = d.page = await ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(t)) d.errors.push(t); });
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
  return d.page.evaluate(async e => { const { secret } = await O.space.start.draft({ name: 'TEAM-SECRET films', email: e }); await O.space.start.confirm(secret); O.team = await O.space.start.send().done; O.space.show(true); await O.settle(); return O.team.tid; }, email);
}
async function joinTeam(org, a, b, email, pages) {
  const inv = await a.page.evaluate(([e, p]) => O.team.admin.invite({ email: e, name: 'Bea', pages: p }), [email, pages]);
  const s = await signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
const S = '.org-chat-sheet';
const openGeneral = async d => { await d.page.click('#org-stub .org-chat-card .org-chat-card-tools button'); await d.page.waitForSelector(S + ' .org-chat-list'); await d.page.waitForFunction(s => document.querySelector(s + ' .org-chat-foot').children.length > 0, S); };
const attach = (d, files) => d.page.setInputFiles(S + ' .org-composer input[type=file][multiple]', files);
// The two of them, chat open on both. tag: a word of the spec's own (each team needs its own addresses).
async function pair(browser, tag) {
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' }, limits: LIMITS });
  const a = await newDevice(browser), b = await newDevice(browser);
  await startTeam(org, a, `ada.${tag}@example.com`);
  await joinTeam(org, a, b, `bea.${tag}@example.com`, ['bookings']);
  for (const d of [a, b]) { await d.page.evaluate(() => O.shell()); await d.page.evaluate(() => O.wait(() => O.live.state() === 'socket')); await openGeneral(d); }
  return { org, a, b };
}
// The newest message in General once it has gone with `n` files (on the device that sent it).
const sentFiles = (d, n, ms = 90000) => until(async () => { const m = await d.page.evaluate(async () => (await O.room('g')).pop()); return m && m.files && m.files.length === n && !m.pending && m; }, ms);
// A file of the newest message, as the other device gets it back: → Buffer.
const fetchBack = async (d, i) => Buffer.from(await d.page.evaluate(async i => { await O.wait(async () => { const m = (await O.room('g')).pop(); return m && m.files && m.files.length > i; }, 30000); const m = (await O.room('g')).pop(); return O.b64(new Uint8Array(await (await O.files.download(O.team, m.files[i])).arrayBuffer())); }, i), 'base64');
module.exports = { pair, S, attach, sentFiles, fetchBack, until, newDevice };
