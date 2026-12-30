// Vdex for Organisations in the store apps (docs/organisations-design.md §12.9, §15.4: track U2): in the Google Play
// app and the iPhone app there is no price, no Buy, no control for seats and no link to a way of paying, in any state
// of the team's billing, on every screen of the Team page, for the admin and for a member. The apps are the spec's
// stand-ins (as in spec 134-org-shell): the Play app by `?src=play` in its address, the iPhone app by a Capacitor that
// says it is native on iOS. The server is the real organisation Worker in workerd, with ORG_APPS on so a store app may
// start a team; every billing state is also given to the device itself, each with `sell: true` as if the server would
// sell (the store app must still not), and the real server is made read-only too.
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_APPS: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 864e5;
const IOS = () => { const plug = new Proxy({}, { get: (t, k) => (k === 'addListener' ? async () => ({ remove() {} }) : k === 'then' ? undefined : async () => ({})) }); window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: new Proxy({}, { get: () => plug }) }; };

let ips = 0;
async function newDevice(browser, { width = 420, height = 860, init = null, at = '', wait = '#rolodex .drum-btn' } = {}) {
  const ip = '10.81.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip }, hasTouch: true });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname + u.search); });
  const page = d.page = await ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { if (m.type() === 'error') d.errors.push(m.text()); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait);
  return d;
}
const real = d => d.errors.filter(e => !/Failed to load resource|net::ERR_|org: ApiError|404|503|402|409|403/.test(e));
const sheetIs = (page, name, ms = 15000) => page.waitForFunction(n => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === n; }, name, { timeout: ms });
const noSheet = (page, ms = 15000) => page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: ms });
const tap = (page, label) => page.locator('.sheet').last().locator('.sheet-body button, .sheet-body a.btn', { hasText: label }).first().click();
const tryFor = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await sleep(80); } };
async function signIn(org, d, email) {
  const page = d.page, after = Date.now();
  await page.fill('#org-email', email); await page.check('#org-agree');
  await tap(page, /^(Email me a code|Continue)$/); await sheetIs(page, 'Check your email');
  await page.fill('#org-code', (await org.codeFor(email, { after })) || '');
  await tap(page, 'Continue');
}
async function startTeam(browser, org, email, name, opts = {}) {
  await org.trialClear(email);
  const d = await newDevice(browser, { ...opts, at: (opts.at || 'index.html') + '#team=start' });
  await sheetIs(d.page, 'Start a team');
  await signIn(org, d, email);
  await sheetIs(d.page, 'Name your team'); await d.page.fill('#org-name', name); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key');
  const secret = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  await d.page.fill('#org-key-back', secret); await tap(d.page, 'Check it');
  await d.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await noSheet(d.page);
  d.email = email; d.team = name;
  return d;
}
const invite = (admin, email, opts = {}) => admin.page.evaluate(a => window.vdexTeam.team.admin.invite(a), { email, name: opts.name || '', pages: ['bookings', 'crew', 'gear', 'venues'], link: !!opts.link, mail: true });
async function memberDevice(browser, org, admin, email, opts = {}) {
  await invite(admin, email, opts);
  const d = await newDevice(browser, { ...opts, at: (opts.at || 'index.html') + '#team=join' });
  await sheetIs(d.page, 'Join a team');
  await signIn(org, d, email);
  await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(d.page);
  return d;
}
// The billing view held on the device (a getter, so a sync does not put the server's back while a state is looked at).
const holdBilling = (page, b) => page.evaluate(b => { const x = window.vdexTeam.team._; Object.defineProperty(x, 'billing', { configurable: true, get: () => b, set: () => {} }); x.closed = ''; x.emit('billing', b); }, b);
const letBilling = page => page.evaluate(() => { const x = window.vdexTeam.team._; delete x.billing; x.billing = null; });
const openTeam = async page => { await page.evaluate(() => window.logiGo('team')); await page.waitForSelector('[data-part="members"] .org-card', { timeout: 15000 }); await sleep(250); };

// What may never be in a store app: a currency amount, Buy, a control about seats, a link to a way of paying.
const look = page => page.evaluate(() => {
  const vis = el => !!(el.offsetParent || el.getClientRects().length);
  const controls = [...document.querySelectorAll('button, a, input, select, [role=button], [role=link], summary')].filter(vis).map(el => ({ tag: el.tagName, text: (el.innerText || el.value || '').trim(), label: el.getAttribute('aria-label') || '', id: el.id || '', name: el.getAttribute('name') || '', href: el.getAttribute('href') || '' }));
  const links = [...document.querySelectorAll('a[href], form[action], area[href]')].map(el => el.getAttribute('href') || el.getAttribute('action'));
  return { text: document.body.innerText, controls, links, sheet: (() => { const all = document.querySelectorAll('.sheet'), t = all[all.length - 1]; return t ? t.getAttribute('aria-label') : ''; })() };
});
const MONEY = /[£$€¥₹]\s?\d|\d[\d.,]*\s?(?:£|€|\$|GBP|USD|EUR|AUD|CAD|NZD|JPY)\b|\b(?:GBP|USD|EUR|AUD|CAD|NZD|JPY)\s?\d|\bper (?:month|year)\b|\/(?:mo|yr)\b/i;
const PAYLINK = /(?:^|\/)org\/buy(?:[/?#]|$)|(?:^|\/)buy(?:[/?#.]|$)|download\.html|stripe\.com|link\.com|checkout/i;
function judge(s) {
  const bad = [];
  const m = s.text.match(MONEY); if (m) bad.push('a currency amount: ' + m[0]);
  if (/\bBuy\b/.test(s.text)) bad.push('Buy in the text');
  const way = s.text.match(/\b(?:at Link|Stripe|update the card|the card for)\b/i); if (way) bad.push('a way of paying named: ' + way[0]);
  for (const c of s.controls) {
    const all = [c.text, c.label, c.id, c.name].join(' ');
    if (/\bbuy\b|\bpay\b|\bpurchase\b|\bupgrade\b|\bsubscribe\b/i.test(all)) bad.push('a control to pay: ' + all.trim());
    if (/seat/i.test(all)) bad.push('a control about seats: ' + all.trim());
    if (c.href && PAYLINK.test(c.href)) bad.push('a link to a way of paying: ' + c.href);
  }
  for (const l of s.links) if (l && PAYLINK.test(l)) bad.push('a link to a way of paying: ' + l);
  return [...new Set(bad)];
}
let checked = 0;
async function check(d, where, notes) {
  const s = await look(d.page), bad = judge(s);
  checked++;
  if (bad.length) notes.push(`${d.label}, ${where}${s.sheet ? ' (' + s.sheet + ')' : ''}: ${bad.join('; ')}`);
  return s;
}
const esc = async page => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.sheet')); i++) { await page.keyboard.press('Escape'); await sleep(120); } };

// Every screen of the Team page this device can open, each one judged.
async function walk(d, where, notes) {
  const page = d.page;
  await esc(page);
  await openTeam(page);
  await sleep(200);
  await check(d, where + ', the Team page' + (await page.evaluate(() => !!document.querySelector('.sheet')) ? ' with its sheet' : ''), notes);
  await esc(page);
  await check(d, where + ', the Team page', notes);
  const admin = await page.evaluate(() => window.vdexTeam.can('admin'));
  const people = await page.locator('[data-part="members"] .org-person').count();
  for (let i = 0; i < people; i++) {
    await page.locator('[data-part="members"] .org-person').nth(i).click(); await page.waitForSelector('.sheet'); await sleep(100);
    await check(d, `${where}, a person’s sheet (${i + 1})`, notes);
    const buttons = await page.evaluate(() => [...document.querySelectorAll('.sheet:last-of-type .sheet-body button')].map(b => b.innerText.trim()));
    if (buttons.includes('Change pages')) { await tap(page, 'Change pages'); await sleep(150); await check(d, `${where}, Change pages`, notes); await page.keyboard.press('Escape'); await sleep(120); }
    if (buttons.includes('Remove from the team')) { await tap(page, 'Remove from the team'); await sleep(150); await check(d, `${where}, Remove a member`, notes); }
    await esc(page);
  }
  if (admin) {
    await page.locator('[data-part="members"] button', { hasText: 'Invite' }).first().click(); await sheetIs(page, 'Invite someone');
    await check(d, where + ', Invite someone', notes);
    await esc(page);
    for (const label of ['Business details', 'Make a new recovery key', 'Delete this team']) {
      await page.locator('[data-part="settings"] button', { hasText: label }).first().click(); await page.waitForSelector('.sheet'); await sleep(150);
      await check(d, `${where}, ${label}`, notes);
      await esc(page);
    }
  }
  const rename = page.locator('[data-part="devices"] button', { hasText: 'Rename' });
  if (await rename.count()) { await rename.first().click(); await page.waitForSelector('.sheet'); await check(d, where + ', Rename this device', notes); await esc(page); }
  // the notices a store-app admin can be given about email and seats
  await page.evaluate(() => { const x = window.vdexTeam.team._, me = window.vdexTeam.me.mid; for (const [i, k] of ['over-seats', 'readonly', 'last-week', 'card-failing', 'trial-ending'].entries()) x.sync.notice({ id: 'store-note-' + k, kind: 'mail-failed', what: k, mid: me, at: i + 1 }); });
  await sleep(250);
  await check(d, where + ', the Team page with notices', notes);
}

const STATES = now => [
  ['a trial', { state: 'trial', trialEnds: now + 20 * DAY }],
  ['a trial ending in two days', { state: 'trial', trialEnds: now + 2 * DAY }],
  ['paid', { state: 'paid', paidUntil: now + 200 * DAY, base: { sub: 'sub_test_base', cancelAtEnd: false }, seatSubs: [{ sub: 'sub_test_seats', qty: 5, until: now + 200 * DAY }], seats: 15 }],
  ['paid, cancelled at the end of its year', { state: 'paid', paidUntil: now + 30 * DAY, base: { sub: 'sub_test_base', cancelAtEnd: true } }],
  ['late (the card failing)', { state: 'late', paidUntil: now - 2 * DAY, lateSince: now - 2 * DAY, lateEnds: now + 5 * DAY }],
  ['more members than seats, within the 14 days', { state: 'paid', paidUntil: now + 200 * DAY, seats: 1, over: { since: now - 2 * DAY, readonlyOn: now + 12 * DAY } }],
  ['more members than seats, read-only for members', { state: 'paid', paidUntil: now + 200 * DAY, seats: 1, over: { since: now - 20 * DAY, readonlyOn: now - DAY } }],
  ['read-only', { state: 'readonly', readonlySince: now - 10 * DAY, deleteOn: now + 80 * DAY }],
  ['unpaid, in its last week', { state: 'unpaid', readonlySince: now - 85 * DAY, deleteOn: now + 3 * DAY }],
  // (the server never answers a state 'ended': the device keeps the last view it held, whose deletion day has passed)
  ['deleted from the server', { state: 'readonly', readonlySince: now - 95 * DAY, deleteOn: now - 2 * DAY }],
].map(([n, b]) => [n, { seats: 10, members: 2, invitations: 1, sell: true, ...b }]);

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS });
  const notes = [];
  try {
    // The Play app starts a team (ORG_APPS on), with a member in the iPhone app and an invitation waiting.
    const play = await startTeam(browser, org, 'pat@example.com', 'Store Shots', { at: 'index.html?src=play' });
    play.label = 'the Play app (admin)';
    const ios = await memberDevice(browser, org, play, 'ike@example.com', { name: 'Ike', init: IOS });
    ios.label = 'the iPhone app (member)';
    await invite(play, 'una@example.com', { name: 'Una' });
    ok('(the two stand-ins are the store apps they stand for)', await play.page.evaluate(async () => { const w = await import('./js/org/where.js'); return w.app() === 'play' && !w.maySell() && !window.vdexTeam.sell(); }) && await ios.page.evaluate(async () => { const w = await import('./js/org/where.js'); return w.app() === 'ios' && !w.maySell(); }));
    // The admin's second device: the iPhone app, let in from the Play app's Team page.
    const two = await newDevice(browser, { init: IOS, at: 'index.html#team=join' });
    await sheetIs(two.page, 'Join a team'); await signIn(org, two, 'pat@example.com');
    await sheetIs(two.page, 'Approve this device', 30000);
    await openTeam(play.page);
    await tryFor(async () => (await play.page.locator('[data-part="devices"] button', { hasText: 'Let in or refuse' }).count()) > 0, 30000);
    await play.page.locator('[data-part="devices"] button', { hasText: 'Let in or refuse' }).first().click();
    await sheetIs(play.page, 'Let your new device in?'); await tap(play.page, 'Let in');
    await two.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(two.page);
    two.label = 'the iPhone app (admin)';
    const devices = [play, two, ios];
    // As the server has it: a new trial.
    for (const d of devices) await walk(d, 'the server’s own view (a trial)', notes);
    // Each billing state, given to the device, with sell: true.
    const now = Date.now();
    for (const [name, b] of STATES(now)) {
      for (const d of devices) { await holdBilling(d.page, b); await walk(d, name, notes); }
    }
    for (const d of devices) await letBilling(d.page);
    // The real server read-only (its refusals of a change), and over its seats.
    await org.hooks({ mayWrite: 'read-only' });
    try {
      await ios.page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.bookings.push({ id: 'st' + Date.now(), title: 'Typed while read-only', date: '2027-04-01' }); }); });
      await play.page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.bookings.push({ id: 'sp' + Date.now(), title: 'Typed while read-only', date: '2027-04-02' }); }); });
      await tryFor(() => ios.page.evaluate(() => !!window.vdexTeam.team._.closed), 15000);
      for (const d of devices) await walk(d, 'the server refusing changes (read-only)', notes);
    } finally { await org.hooks({ reset: true }); }
    await org.hooks({ state: 'readonly', seats: 1 });
    try {
      for (const d of devices) await d.page.evaluate(() => window.vdexTeam.team._.run(() => window.vdexTeam.team._.sync.pull('test')).catch(() => null));
      for (const d of devices) await walk(d, 'the server’s view: read-only and one seat', notes);
    } finally { await org.hooks({ reset: true }); }
    ok(`no price, no Buy, no control about seats and no link to a way of paying on any of the ${checked} screens looked at (3 devices, ${STATES(0).length + 3} billing states)`, notes.length === 0 && checked > 300, notes.slice(0, 30));
    const asked = devices.flatMap(d => d.requests.filter(q => /\/org\/price|\/org\/t\/[^/]+\/buy\b|\/org\/buy|\/buy(\?|$)/.test(q)).map(q => d.label + ': ' + q));
    ok('…and none of the store apps asked Vdex’s server for a price or a payment page', asked.length === 0, asked);
    // The store sentence is where the web would offer to pay.
    await holdBilling(play.page, STATES(Date.now()).find(([n]) => n === 'read-only')[1]);
    await openTeam(play.page);
    const sub = await play.page.evaluate(() => document.querySelector('[data-part="settings"] .org-subscription').innerText);
    ok('in the Play app the admin’s Subscription says the one store sentence instead', /This team’s subscription is managed by its admin\. It can’t be bought or changed in this app\./.test(sub) && !/Buy|Pay/.test(sub), sub);
    const ban = await play.page.evaluate(() => (document.querySelector('[data-part="banner"]') || {}).innerText || '');
    ok('…and the read-only banner has no Pay, and the store sentence', /Store Shots is read-only\./.test(ban) && /can’t be bought or changed in this app/.test(ban) && !/\bPay\b/.test(ban), ban);
    await letBilling(play.page);
    ok('no script error in the store apps', devices.every(d => real(d).length === 0), devices.flatMap(d => real(d)));
    for (const d of devices) await d.ctx.close();
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
