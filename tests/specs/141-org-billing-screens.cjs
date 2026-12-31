// Vdex for Organisations, the billing screens (docs/organisations-design.md §12.3 to §12.8, §11.7, §15.4: track U2):
// the admin's Subscription in Team settings, Buy and Add seats (a ticket, then the payment page in a tab of its own),
// the thanks when the payment is seen, the words of every state (trial, paid, late, read-only, its last week, more
// members than seats), the refusals of Buy, an admin's billing and Buy on a busy day, and deleting the team (the
// team's name, a fresh code, the PIN; its subscriptions cancelled at Stripe first). Real pages against the real
// organisation Worker in workerd, and a stand-in for Stripe's API kept in this file (as spec 138 keeps one), with its
// own made-up key, webhook secret and Payment Links each run.
// THE SELL STAND-IN: until X2 merges, window.vdexTeam.sell() is true only when team.billing carries `sell: true`, which
// the server's GET billing does but a sync does not yet. This spec stands in for X2 by a getter on the team's billing
// that adds `sell: true` (holdSell below); everything else is real.
const { chromium } = require('playwright');
const path = require('path');
const crypto = require('crypto');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const DAY = 864e5, YEAR = 365 * DAY, sec = ms => Math.floor(ms / 1000), whole = ms => Math.floor(ms / 1000) * 1000;
const rnd = n => crypto.randomBytes(n).toString('hex');
const PIN = '246813';
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100 };

/* ------------------------------------------- a stand-in for Stripe (after spec 138's) ------------------------------------------- */
// Reads of Checkout Sessions, Subscriptions and Invoices, and cancelling a subscription (DELETE). `noCancel`: Stripe
// refuses to cancel (a key without the right), as it would.
function standIn(key) {
  const S = { key, subs: new Map(), sessions: [], invs: new Map(), cancelled: [], noCancel: false, clock: () => Date.now() };
  let n = 0;
  const id = p => p + '_' + (++n).toString(36).padStart(4, '0') + rnd(8);
  const list = (data, more = false) => ({ object: 'list', has_more: more, data });
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const missing = () => res(404, { error: { type: 'invalid_request_error', code: 'resource_missing' } });
  const subOut = s => ({ id: s.id, object: 'subscription', status: s.status, customer: s.customer, cancel_at: null, cancel_at_period_end: !!s.atEnd, canceled_at: s.ended ? sec(s.ended) : null, ended_at: s.ended ? sec(s.ended) : null, latest_invoice: s.invoices[s.invoices.length - 1] || null, start_date: sec(s.start), quantity: s.qty, metadata: {},
    items: list([{ id: 'si_' + s.id.slice(4), object: 'subscription_item', current_period_start: sec(s.from), current_period_end: sec(s.until), quantity: s.qty, price: { id: 'price_' + s.kind, object: 'price' }, subscription: s.id }]) });
  const invOut = i => ({ id: i.id, object: 'invoice', status: i.status, customer: i.customer, created: sec(i.made), amount_due: i.amount, amount_paid: i.status === 'paid' ? i.amount : 0, currency: 'usd', status_transitions: { paid_at: i.status === 'paid' ? sec(i.made) : null }, billing_reason: i.first ? 'subscription_create' : 'subscription_cycle', subscription: i.sub, parent: { type: 'subscription_details', subscription_details: { subscription: i.sub } }, period_start: sec(i.from), period_end: sec(i.end), lines: list([{ id: 'il_' + i.id.slice(3), object: 'line_item', period: { start: sec(i.from), end: sec(i.end) }, subscription: i.sub, parent: { type: 'subscription_item_details', subscription_item_details: { subscription: i.sub } } }]), payment_intent: i.pi, charge: i.ch, payments: list([{ id: 'inpay_' + i.id.slice(3), object: 'invoice_payment', is_default: true, status: 'paid', payment: { type: 'payment_intent', payment_intent: i.pi } }]) });
  const csOut = c => ({ id: c.id, object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', payment_link: c.link, client_reference_id: c.ref, subscription: c.sub, customer: c.customer, created: sec(c.created), customer_details: { email: 'payer@buyer.example' } });
  S.handle = async request => {
    const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
    const p = u.pathname.replace(/^\/v1\//, ''), q = u.searchParams;
    let m; const one = /^subscriptions\/([^/]+)$/.exec(p);
    if (request.headers.get('authorization') !== 'Bearer ' + S.key) return res(401, { error: { message: 'bad key' } });
    if (request.method === 'DELETE' && one) {
      if (S.noCancel) return res(403, { error: { type: 'invalid_request_error', message: 'The provided key does not have the required permissions for this endpoint.' } });
      const s = S.subs.get(one[1]); if (!s || s.status === 'canceled') return missing();
      s.status = 'canceled'; s.ended = whole(S.clock()); S.cancelled.push(s.id);
      return res(200, subOut(s));
    }
    if (request.method !== 'GET') return res(405, { error: { message: 'no writes' } });
    if ((m = /^checkout\/sessions\/([^/]+)$/.exec(p))) { const c = S.sessions.find(x => x.id === m[1]); return c ? res(200, csOut(c)) : missing(); }
    if (p === 'checkout/sessions') {
      let all = [...S.sessions].reverse();
      if (q.get('subscription')) all = all.filter(c => c.sub === q.get('subscription'));
      if (q.get('payment_link')) all = all.filter(c => c.link === q.get('payment_link'));
      if (q.get('created[gte]')) all = all.filter(c => sec(c.created) >= Number(q.get('created[gte]')));
      return res(200, list(all.slice(0, Math.min(100, Number(q.get('limit')) || 10)).map(csOut)));
    }
    if (one) { const s = S.subs.get(one[1]); return s ? res(200, subOut(s)) : missing(); }
    if ((m = /^invoices\/([^/]+)$/.exec(p))) { const i = S.invs.get(m[1]); return i ? res(200, invOut(i)) : missing(); }
    if (p === 'invoices') { let all = [...S.invs.values()].reverse(); if (q.get('subscription')) all = all.filter(i => i.sub === q.get('subscription')); return res(200, list(all.slice(0, 10).map(invOut))); }
    if (p === 'invoice_payments') { const pi = q.get('payment[payment_intent]'), inv = [...S.invs.values()].find(i => i.pi === pi); return res(200, list(inv ? [{ id: id('inpay'), object: 'invoice_payment', invoice: inv.id, is_default: true, status: 'paid', payment: { type: 'payment_intent', payment_intent: pi } }] : [])); }
    return res(404, { error: { message: 'no such address: ' + p } });
  };
  const ev = (type, object) => ({ id: id('evt'), object: 'event', api_version: '2025-03-31.basil', created: sec(Date.now()), livemode: false, pending_webhooks: 1, type, data: { object: JSON.parse(JSON.stringify(object)) } });
  // Someone pays through a Payment Link, with the reference the ticket's redirect carried.
  S.pay = ({ ref, link, kind, at, qty = 1 }) => {
    const s = { id: id('sub'), kind, status: 'active', customer: id('cus'), qty, start: whole(at), from: whole(at), until: whole(at) + YEAR, invoices: [] }; S.subs.set(s.id, s);
    const i = { id: id('in'), sub: s.id, customer: s.customer, status: 'paid', amount: kind === 'base' ? 100000 : 10000 * qty, made: S.clock(), first: true, from: s.from, end: s.until, pi: id('pi'), ch: id('ch') };
    S.invs.set(i.id, i); s.invoices.push(i.id);
    const c = { id: 'cs_test_' + rnd(20), link, ref, sub: s.id, customer: s.customer, created: whole(at) }; S.sessions.push(c);
    return { s, i, c, events: [ev('checkout.session.completed', csOut(c)), ev('customer.subscription.created', subOut(s)), ev('invoice.paid', invOut(i))] };
  };
  return S;
}

/* ------------------------------------------------ devices ------------------------------------------------ */
let ips = 0;
async function newDevice(browser, { width = 420, height = 860, init = null, at = '', wait = '#rolodex .drum-btn' } = {}) {
  const ip = '10.83.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [], opened: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname + u.search); });
  // The payment page's tab: what it was sent to is kept, and it goes no further (the spec follows the address itself).
  await ctx.route('**/org/buy?*', r => { d.opened.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Payment</title>' }); });
  const page = d.page = await ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { if (m.type() === 'error') d.errors.push(m.text()); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait);
  return d;
}
const real = d => d.errors.filter(e => !/Failed to load resource|net::ERR_|org: ApiError|404|503|402|409|403|400/.test(e));
const sheetIs = (page, name, ms = 15000) => page.waitForFunction(n => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === n; }, name, { timeout: ms });
const noSheet = (page, ms = 15000) => page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: ms });
const tap = (page, label) => page.locator('.sheet').last().locator('.sheet-body button, .sheet-body a.btn', { hasText: label }).first().click();
const tryFor = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await sleep(80); } };
const top = page => page.evaluate(() => { const all = document.querySelectorAll('.sheet'), t = all[all.length - 1]; return t ? { name: t.getAttribute('aria-label'), text: t.querySelector('.sheet-body').innerText, said: (t.querySelector('.org-say') || {}).textContent || '', buttons: [...t.querySelectorAll('.sheet-body button, .sheet-body a.btn')].filter(b => b.offsetParent).map(b => b.innerText.trim()) } : null; });
async function signIn(org, d, email) {
  const page = d.page, after = Date.now();
  await page.fill('#org-email', email); await page.check('#org-agree');
  await tap(page, /^(Email me a code|Continue)$/); await sheetIs(page, 'Check your email');
  await page.fill('#org-code', (await org.codeFor(email, { after })) || '');
  await tap(page, 'Continue');
}
async function adminDevice(browser, org, email, name, opts = {}) {
  await org.trialClear(email);
  const d = await newDevice(browser, { at: 'index.html#team=start', ...opts });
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
async function memberDevice(browser, org, admin, email, name) {
  await admin.page.evaluate(a => window.vdexTeam.team.admin.invite(a), { email, name, pages: ['bookings', 'crew', 'gear', 'venues'], link: false, mail: true });
  const d = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(d.page, 'Join a team'); await signIn(org, d, email);
  await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(d.page);
  return d;
}
// The sell stand-in (see the top of this file): the team's billing as the server sent it, with `sell: true` added.
const holdSell = page => page.evaluate(() => { const x = window.vdexTeam.team._; let raw = x.billing; Object.defineProperty(x, 'billing', { configurable: true, get: () => (raw ? { ...raw, sell: true } : raw), set: v => { raw = v; } }); x.emit('billing', x.billing); });
// A state given to the device (a getter, so a sync does not put the server's back while it is looked at); letGo: back to the server's, with sell.
const holdState = async (page, b) => { await page.unroute('**/org/t/*/billing').catch(() => {}); await page.route('**/org/t/*/billing', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) })); return holdState0(page, b); };
const holdState0 = (page, b) => page.evaluate(b => { const x = window.vdexTeam.team._; Object.defineProperty(x, 'billing', { configurable: true, get: () => b, set: () => {} }); x.emit('billing', b); }, b);
const openTeam = async page => { await page.evaluate(() => window.logiGo('team')); await page.waitForSelector('[data-part="members"] .org-card', { timeout: 15000 }); await sleep(250); };
const partText = (page, key) => page.evaluate(k => { const el = document.querySelector(`[data-part="${k}"]`); return el ? el.innerText.replace(/\s+/g, ' ').trim() : ''; }, key);
const sub = page => page.evaluate(() => { const el = document.querySelector('[data-part="settings"] .org-subscription'); return el ? { text: el.innerText.replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('button')].map(b => b.innerText.trim()) } : null; });
const toasts = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
const press = (page, sel, label) => page.locator(sel + ' button', { hasText: label }).first().click();
const lastDayOf = t => new Date(t - DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateOf = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

(async () => {
  const browser = await chromium.launch();
  const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'key_' + rnd(24);
  const links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12) };
  const urls = { base: 'https://buy.stripe.example/b/' + rnd(8), seats: 'https://buy.stripe.example/s/' + rnd(8) };
  const SHOP = { ORG_BUY_URL: urls.base, ORG_SEATS_URL: urls.seats, ORG_PAYMENT_LINKS: `base=${links.base}, seats=${links.seats}`, ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec };
  const VARS = { ORG: 'on', ORG_PLAN: 'paid', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000', ...SHOP };
  const S = standIn(apiKey);
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS, outbound: S.handle });
  S.clock = () => org.now();
  const sign = (raw, t) => 't=' + t + ',v1=' + crypto.createHmac('sha256', whsec).update(t + '.' + raw).digest('hex');
  const send = event => { const raw = JSON.stringify(event); return org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign(raw, sec(org.now())) } }); };
  // The admin's tab at the payment page: the ticket's address followed as a browser would, to the Payment Link.
  const follow = async (d, url) => { const hop = await org.fetch(new URL(url).pathname + new URL(url).search, { ip: d.ip }), loc = hop.headers.get('location'); return loc ? new URL(loc) : null; };
  try {
    const ad = await adminDevice(browser, org, 'vic@example.com', 'Copper Lens');
    const wen = await memberDevice(browser, org, ad, 'wen@example.com', 'Wen');
    const page = ad.page;
    await holdSell(page);
    ok('(the sell stand-in: vdexTeam.sell() is true on the web admin’s device)', await page.evaluate(() => window.vdexTeam.sell() === true));
    await openTeam(page);
    // ---- the subscription in a trial, with the price and Buy ----
    await tryFor(async () => /a year/.test((await sub(page) || {}).text || '') && /USD/.test((await sub(page)).text), 10000);
    let s = await sub(page);
    const trialEnds = await page.evaluate(() => window.vdexTeam.team.billing.trialEnds);
    ok('Team settings → Subscription: the trial, its days left and its last day, the members and seats, the price, and Buy', new RegExp(`Free trial: \\d+ days left\\. It ends after ${lastDayOf(trialEnds)}\\.`).test(s.text) && /1 member and 0 invitations waiting, for 10 seats\./.test(s.text) && /Vdex for Organisations: [\d,.]+ USD a year .*for the admin and \d+ seats\. Each extra seat: [\d,.]+ USD a year/.test(s.text) && s.buttons.join() === 'Buy', s);
    ok('…the price was asked of Vdex’s server (GET /org/price)', ad.requests.some(q => q === 'GET /org/price'));
    // a member sees no subscription, no price, no Buy
    const wt = await (async () => { await openTeam(wen.page); return wen.page.evaluate(() => document.getElementById('page').innerText); })();
    ok('a member’s Team page has no Subscription, no price and no Buy', !/Subscription|USD|\bBuy\b|Add seats/.test(wt) && !wen.requests.some(q => /\/org\/price|\/buy\b/.test(q)), wt.slice(0, 300));
    // ---- Buy: a ticket, then the payment page in a tab of its own ----
    await press(page, '[data-part="settings"] .org-subscription', 'Buy');
    await sheetIs(page, 'Pay at Stripe');
    s = await top(page);
    const a = await page.evaluate(() => { const l = document.querySelector('.sheet a.btn'); return { href: l.href, target: l.target, rel: l.rel }; });
    ok('Buy: "Pay at Stripe", the link opens in a new tab, works for 10 minutes, and Vdex checks the payment after', /The payment page opens in a new tab\./.test(s.text) && /The link works for 10 minutes\. When you have paid, come back to Vdex: it checks the payment\./.test(s.text) && /\/org\/buy\?p=/.test(a.href) && a.target === '_blank' && /noopener/.test(a.rel), [s, a]);
    ok('…the ticket was asked for by the admin’s tap (POST buy)', ad.requests.some(q => /^POST \/org\/t\/[^/]+\/buy$/.test(q)));
    const [tab] = await Promise.all([ad.ctx.waitForEvent('page'), page.locator('.sheet a.btn', { hasText: 'Go to the payment page' }).click()]);
    await noSheet(page);
    await tab.close();
    const to = await follow(ad, a.href);
    ok('…the address goes on to the Payment Link, with the team’s reference and the admin’s address', !!to && to.href.startsWith(urls.base) && /^t_/.test(to.searchParams.get('client_reference_id') || '') && to.searchParams.get('prefilled_email') === 'vic@example.com', to && to.href);
    // paid at Stripe; the events come; the admin comes back to Vdex
    const paid = S.pay({ ref: to.searchParams.get('client_reference_id'), link: links.base, kind: 'base', at: org.now() });
    for (const e of paid.events) { const r = await send(e); if (r.status !== 200) console.log('(webhook answered ' + r.status + ')'); }
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await tryFor(async () => /Thank you\. Copper Lens is paid until/.test(await toasts(page)), 20000);
    ok('back in Vdex: "Thank you. Copper Lens is paid until <date>."', new RegExp(`Thank you\\. Copper Lens is paid until ${dateOf(paid.s.until)}\\.`).test(await toasts(page)), await toasts(page));
    await tryFor(async () => /Paid until/.test((await sub(page)).text), 10000);
    s = await sub(page);
    ok('…the Subscription says paid until that day, offers Add seats (no Buy), and how fewer seats are had', new RegExp(`Paid until ${dateOf(paid.s.until)}\\.`).test(s.text) && s.buttons.join() === 'Add seats' && /Each purchase of seats is a yearly subscription of its own\. To have fewer, cancel one at Link/.test(s.text), s);
    // ---- Add seats ----
    await press(page, '[data-part="settings"] .org-subscription', 'Add seats');
    await sheetIs(page, 'Pay at Stripe');
    ok('Add seats: the number of seats is chosen on the payment page', /Choose how many seats to add there\./.test((await top(page)).text));
    const href2 = await page.evaluate(() => document.querySelector('.sheet a.btn').href);
    const [tab2] = await Promise.all([ad.ctx.waitForEvent('page'), page.locator('.sheet a.btn', { hasText: 'Go to the payment page' }).click()]);
    await tab2.close(); await noSheet(page);
    const to2 = await follow(ad, href2);
    const seats = S.pay({ ref: to2.searchParams.get('client_reference_id'), link: links.seats, kind: 'seats', qty: 5, at: org.now() });
    for (const e of seats.events) await send(e);
    await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    await tryFor(async () => /Copper Lens has 15 seats now/.test(await toasts(page)), 20000);
    ok('…paid for 5 more: "Thank you. Copper Lens has 15 seats now."', /Thank you\. Copper Lens has 15 seats now\./.test(await toasts(page)), await toasts(page));
    await tryFor(async () => /for 15 seats/.test((await sub(page)).text) && /5 extra seats, paid until/.test((await sub(page)).text), 30000);
    s = await sub(page);
    ok('…and the Subscription lists the purchase of seats with its own year', /for 15 seats\./.test(s.text) && new RegExp(`5 extra seats, paid until ${dateOf(seats.s.until)}`).test(s.text), s);
    // ---- in the desktop app the payment page is the site's own address, which the app opens in the web browser ----
    // (the app's page is served from its local address, which passes /org/ on but never a redirect: §9.8)
    const desk = await page.evaluate(async () => {
      const B = await import('./js/org/billing.js'), T = window.vdexTeam.team;
      window.vdexDesktop = { platform: 'linux', org: true };
      try { const F = await B.buy(T, 'seats'); const a = document.querySelector('.sheet a.btn'), href = a ? a.href : ''; if (F) F.close(); return { href, here: location.origin }; } finally { delete window.vdexDesktop; }
    });
    await noSheet(page).catch(() => {});
    ok('in the desktop app, Add seats links to https://vdex.crowmade.app/org/buy?p=…, never to the app’s own address', /^https:\/\/vdex\.crowmade\.app\/org\/buy\?p=/.test(desk.href) && !desk.href.startsWith(desk.here), desk);
    const web = await page.evaluate(async () => { const B = await import('./js/org/billing.js'); const F = await B.buy(window.vdexTeam.team, 'seats'); const a = document.querySelector('.sheet a.btn'), href = a ? a.href : ''; if (F) F.close(); return { href, here: location.origin }; });
    await noSheet(page).catch(() => {});
    ok('…while on the website it stays the site the page came from', web.href.startsWith(web.here + '/org/buy?p='), web);
    // ---- the refusals of Buy, in words ----
    await holdState(page, { state: 'readonly', readonlySince: Date.now() - 10 * DAY, deleteOn: Date.now() + 80 * DAY, seats: 10, members: 2, invitations: 0, sell: true });
    await page.evaluate(async () => { (await import('./js/org/billing.js')); });
    for (const [why, words] of [['link', 'Your payment can still be completed at Link, where you paid. Do that instead of paying again.'], ['paid', 'The team is paid for already: its subscription runs on. Nothing was charged.'], ['base-first', 'Seats are added to a team that is paid for. Buy the subscription first.'], ['seat-subs', 'This team has bought seats as many times as it can. To change its seats, write to support.'], ['seats-max', 'This team has all the extra seats a team can have (200). Nothing was charged.']]) {
      await page.route('**/org/t/*/buy', r => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'bad-request', why }) }));
      await openTeam(page);
      await press(page, '[data-part="banner"]', 'Pay to carry on');
      await tryFor(async () => ((await top(page)) || {}).text && (await top(page)).text.length > 30 && !/Getting the payment page ready/.test((await top(page)).text), 8000);
      s = await top(page);
      ok(`Buy refused (${why}): words of its own, and Try again`, s.text.includes(words) && s.buttons.includes('Try again'), s);
      await page.unroute('**/org/t/*/buy');
      await page.keyboard.press('Escape'); await noSheet(page);
    }
    // ---- the words of each state ----
    const now = Date.now(), base = { seats: 10, members: 2, invitations: 1, sell: true };
    const states = [
      ['a trial ending in 2 days', { state: 'trial', trialEnds: now + 2 * DAY }, { sub: new RegExp(`Free trial: 2 days left\\. It ends after ${lastDayOf(now + 2 * DAY)}\\.`), buttons: 'Buy' }],
      ['paid, not renewing', { state: 'paid', paidUntil: now + 30 * DAY, base: { sub: 'sub_x', cancelAtEnd: true } }, { sub: new RegExp(`Paid until ${dateOf(now + 30 * DAY)}\\. It will not renew: it ends then\\.`), buttons: 'Add seats' }],
      ['late', { state: 'late', paidUntil: now - 2 * DAY, lateSince: now - 2 * DAY, lateEnds: now + 5 * DAY }, { sub: new RegExp(`Paid until ${dateOf(now - 2 * DAY)}\\. The last payment did not go through, and Stripe will try again\\. The team stays editable through ${lastDayOf(now + 5 * DAY)}\\.`), banner: new RegExp(`The card for Copper Lens was declined\\. Stripe will try again\\. Update the card to keep the team editable\\. Update it at Link, where you paid\\. The team stays editable through ${lastDayOf(now + 5 * DAY)}\\.`), not: /Stripe will try again until|editable until/, buttons: 'Add seats' }],
      ['late, its first payment not through yet', { state: 'late', paidUntil: null, lateSince: now - 2 * DAY, lateEnds: now + 28 * DAY }, { sub: new RegExp(`The first payment has not gone through yet, and Stripe will try again\\. The team stays editable through ${lastDayOf(now + 28 * DAY)}\\.`), not: /1970|Paid until/, buttons: 'Add seats' }],
      ['read-only', { state: 'readonly', readonlySince: now - 10 * DAY, deleteOn: now + 80 * DAY }, { sub: new RegExp(`Read-only since ${dateOf(now - 10 * DAY)}\\. Copper Lens will be deleted from Vdex’s server after ${lastDayOf(now + 80 * DAY)}, unless it is paid for before then\\.`), banner: /Copper Lens is read-only\. Nothing can be changed, and everything can still be read\. It will be deleted from Vdex’s server after .*, unless it is paid for before then\. Pay to carry on/, buttons: 'Pay to carry on' }],
      ['unpaid, its last week', { state: 'unpaid', deleteOn: now + 3 * DAY }, { sub: /Not paid for yet, so Copper Lens is read-only\./, banner: new RegExp(`Copper Lens will be deleted from Vdex’s server after ${lastDayOf(now + 3 * DAY)}\\. Download everything now\\. After that day it cannot be brought back, unless it is paid for before then\\. Pay`), sheet: 'Copper Lens will be deleted', buttons: 'Pay to carry on' }],
      ['more members than seats, within the 14 days', { state: 'paid', paidUntil: now + 99 * DAY, seats: 1, members: 2, invitations: 0, over: { since: now - 2 * DAY, readonlyOn: now + 12 * DAY } }, { banner: new RegExp(`2 members and 0 invitations for 1 seat\\. Remove someone or add seats by ${lastDayOf(now + 12 * DAY)}, or members become read-only on the day after\\. Add seats`), sub: /That is more than the seats\./, buttons: 'Add seats' }],
      ['more members than seats, past the 14 days', { state: 'paid', paidUntil: now + 99 * DAY, seats: 1, members: 2, invitations: 0, over: { since: now - 20 * DAY, readonlyOn: now - DAY } }, { banner: /Members are read-only until they fit the seats again\. Remove someone or add seats: you can still edit, remove members and cancel invitations\. Add seats/, buttons: 'Add seats' }],
    ];
    for (const [name, b, want] of states) {
      await holdState(page, { ...base, ...b });
      await openTeam(page);
      if (want.sheet) { await sheetIs(page, want.sheet, 5000).catch(() => {}); s = await top(page); ok(`${name}: the sheet "${want.sheet}" opens, with Pay and Download everything`, !!s && s.name === want.sheet && s.buttons.includes('Pay') && s.buttons.includes('Download everything'), [s, await page.evaluate(() => window.vdexTeam.team.billing)]); await page.keyboard.press('Escape'); await noSheet(page).catch(() => {}); }
      const banner = await partText(page, 'banner'), su = await page.evaluate(async () => { const B = await import('./js/org/billing.js'); return B.stateLine(window.vdexTeam.team, window.vdexTeam.team.billing); });
      const btns = await page.evaluate(async () => { const B = await import('./js/org/billing.js'), box = document.createElement('div'); box.append(B.subscriptionCard(window.vdexTeam.team, () => {})); return [...box.querySelectorAll('button')].map(b => b.textContent).join(); });
      ok(`${name}: the words of the subscription${want.banner ? ' and of the banner' : ''}, and its button`, (!want.sub || want.sub.test(su + ' ' + (await sub(page) || {}).text)) && (!want.banner || want.banner.test(banner)) && (!want.not || !want.not.test(su + ' ' + banner)) && btns === want.buttons, [su, banner, btns]);
    }
    // ---- the trial's days counted to the last day named (it ends at 12:00 UTC on the day after it) ----
    const trial = await page.evaluate(async () => {
      const B = await import('./js/org/billing.js'), T = window.vdexTeam.team, real = Date.now, out = {}, ends = Date.UTC(2026, 11, 4, 12);
      try {
        for (const [k, at] of [['2 Dec 11:00', Date.UTC(2026, 11, 2, 11)], ['3 Dec 11:00', Date.UTC(2026, 11, 3, 11)], ['3 Dec 23:00', Date.UTC(2026, 11, 3, 23)], ['4 Dec 11:00', Date.UTC(2026, 11, 4, 11)]]) { Date.now = () => at; out[k] = B.stateLine(T, { state: 'trial', trialEnds: ends, seats: 10, members: 1, invitations: 0 }); }
      } finally { Date.now = real; }
      return out;
    });
    ok('a trial that ends after 3 December: 2 days left on the 2nd, its last day on the 3rd (morning or night), and at noon UTC on the 4th', trial['2 Dec 11:00'] === 'Free trial: 2 days left. It ends after 3 December 2026.' && trial['3 Dec 11:00'] === 'Free trial: its last day is today. It ends after 3 December 2026.' && trial['3 Dec 23:00'] === trial['3 Dec 11:00'] && trial['4 Dec 11:00'] === 'Free trial: it ends today at 12:00 UTC.', trial);
    // the member is told the right words for more members than seats past the 14 days
    await holdState(wen.page, { ...base, state: 'paid', paidUntil: now + 99 * DAY, seats: 1, members: 2, invitations: 0, over: { since: now - 20 * DAY, readonlyOn: now - DAY } });
    await openTeam(wen.page);
    ok('…a member, past the 14 days: "<team> has more members than seats, so it is read-only for members until your admin sorts it out."', /Copper Lens has more members than seats, so it is read-only for members until your admin sorts it out\./.test(await partText(wen.page, 'banner')));
    // back to the server's own billing, with sell
    await page.unroute('**/org/t/*/billing');
    await page.evaluate(() => { const x = window.vdexTeam.team._; delete x.billing; x.billing = null; });
    await holdSell(page);
    await page.evaluate(() => window.vdexTeam.team._.run(() => window.vdexTeam.team._.sync.pull('test')).catch(() => null));
    // ---- a busy day: the admin's billing and Buy still answer ----
    await org.set({ limits: { ...LIMITS, requestsDay: 1 } });
    try {
      await page.evaluate(() => window.vdexTeam.team._.run(() => window.vdexTeam.team._.sync.pull('test')).catch(() => null));
      const look = await page.evaluate(async () => { try { const B = await import('./js/org/billing.js'); const r = await B.look(window.vdexTeam.team); return r ? r.state : 'none'; } catch (e) { return 'refused ' + (e.code || e.message); } });
      await openTeam(page);
      await press(page, '[data-part="settings"] .org-subscription', 'Add seats');
      await sheetIs(page, 'Pay at Stripe');
      const busy = await page.evaluate(async () => { try { await window.vdexTeam.team._.req('members'); return 'answered'; } catch (e) { return e.code; } }).catch(() => 'x');
      ok('on a busy day (the team’s requests used up) the admin can still look at billing and get a payment page', look === 'paid' && /Go to the payment page/.test((await top(page)).buttons.join()), [look, busy, await top(page)]);
      await page.keyboard.press('Escape'); await noSheet(page);
      await press(page, '[data-part="settings"]', 'Delete this team'); await sheetIs(page, 'Delete Copper Lens?');
      ok('…and open Delete this team', true);
      await page.keyboard.press('Escape'); await noSheet(page);
    } finally { await org.set({ limits: LIMITS }); }
    // ---- deleting the team: the name, a code, the PIN; the subscriptions cancelled at Stripe first ----
    await page.evaluate(async p => { const l = await import('./js/lock.js'); await l.setPin(p); }, PIN);
    await press(page, '[data-part="settings"]', 'Delete this team'); await sheetIs(page, 'Delete Copper Lens?');
    s = await top(page);
    ok('Delete this team: everything goes for everyone, the subscriptions are cancelled at Stripe first, nothing is refunded by itself, no free trial again, and Download everything', /Everything of Copper Lens is deleted from Vdex’s server, for everyone in it/.test(s.text) && /Its subscriptions are cancelled at Stripe first, at once\. Nothing is refunded automatically: if you think you are owed a refund, write to support@crowmade\.app\. If Stripe refuses to cancel one, Vdex emails you how to stop it at Link/.test(s.text) && /This address cannot have another free trial\./.test(s.text) && s.buttons.includes('Download everything'), s);
    ok('…the address for the code is filled in with the admin’s', await page.inputValue('#org-end-email') === 'vic@example.com');
    await page.fill('#org-end-name', 'Copper'); await tap(page, 'Email me a code');
    await tryFor(async () => /Type the team’s name exactly as it is: Copper Lens\./.test((await top(page)).said), 5000);
    ok('…a name not typed exactly sends no code, and says so', /Type the team’s name exactly as it is: Copper Lens\./.test((await top(page)).said));
    let after = Date.now();
    await page.fill('#org-end-name', 'Copper Lens'); await tap(page, 'Email me a code');
    await sheetIs(page, 'Check your email');
    const code = await org.codeFor('vic@example.com', { after });
    ok('…a code is emailed for this (a fresh one, purpose forget)', /^\d{6}$/.test(code || '') && ad.requests.some(q => /^POST \/org\/auth\/start/.test(q)), code);
    await page.fill('#org-end-code', '000000'); await tap(page, 'Delete Copper Lens');
    await sheetIs(page, 'Your PIN'); await page.locator('.sheet').last().locator('input').first().fill(PIN); await page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    await tryFor(async () => /code|Code/.test((await top(page) || {}).said || ''), 10000);
    s = await top(page);
    ok('…a wrong code (after the PIN) deletes nothing, in words', s && s.name === 'Check your email' && s.said.length > 10 && !/^[a-z-]+$/.test(s.said) && S.cancelled.length === 0, s);
    await page.fill('#org-end-code', code); await tap(page, 'Delete Copper Lens');
    await sheetIs(page, 'Your PIN'); await page.locator('.sheet').last().locator('input').first().fill('111111'); await page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    await sleep(800);
    ok('…a wrong PIN deletes nothing', S.cancelled.length === 0 && await page.evaluate(() => !window.vdexTeam.team._.gone));
    // Stripe failed part way (review 24): the server names what it cancelled all the same, and the team stays.
    await page.route('**/org/t/*/end', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'server', cancelled: ['sub_test0000a', 'sub_test0000b'] }) }));
    await tap(page, 'Delete Copper Lens');
    await sheetIs(page, 'Your PIN'); await page.locator('.sheet').last().locator('input').first().fill(PIN); await page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    await tryFor(async () => /could not reach Stripe/.test((await top(page) || {}).said || ''), 10000);
    s = await top(page); await page.unroute('**/org/t/*/end');
    ok('…when Stripe fails part way the admin is told how many subscriptions were cancelled all the same, and that the team was not deleted', s && s.said === 'Vdex cancelled 2 of the team’s subscriptions at Stripe, then could not reach Stripe for the rest, so Copper Lens has not been deleted. Try again in a few minutes.' && await page.evaluate(() => !window.vdexTeam.team._.gone), s);
    await tap(page, 'Delete Copper Lens');
    await sheetIs(page, 'Your PIN'); await page.locator('.sheet').last().locator('input').first().fill(PIN); await page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    await tryFor(async () => /Copper Lens was deleted\./.test(await toasts(page)), 30000);
    ok('…with the code and the PIN the team is deleted, and both subscriptions were cancelled at Stripe', /Copper Lens was deleted\./.test(await toasts(page)) && S.cancelled.includes(paid.s.id) && S.cancelled.includes(seats.s.id), [await toasts(page), S.cancelled]);
    await tryFor(() => wen.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team._.gone)), 30000);
    ok('…and a member’s device hears it', await wen.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team._.gone)));
    ok('no script error (billing screens)', real(ad).length === 0 && real(wen).length === 0, real(ad).concat(real(wen)));
    await ad.ctx.close(); await wen.ctx.close();

    // ---- Stripe refuses to cancel: the team is still deleted, and the admin is emailed how to stop it at Link ----
    const ad2 = await adminDevice(browser, org, 'xan@example.com', 'Glass Eye');
    await holdSell(ad2.page);
    await openTeam(ad2.page);
    await tryFor(async () => ((await sub(ad2.page)) || { buttons: [] }).buttons.includes('Buy'), 10000);
    await press(ad2.page, '[data-part="settings"] .org-subscription', 'Buy'); await sheetIs(ad2.page, 'Pay at Stripe');
    const href3 = await ad2.page.evaluate(() => document.querySelector('.sheet a.btn').href);
    await ad2.page.keyboard.press('Escape');
    const to3 = await follow(ad2, href3), p3 = S.pay({ ref: to3.searchParams.get('client_reference_id'), link: links.base, kind: 'base', at: org.now() });
    for (const e of p3.events) await send(e);
    S.noCancel = true;
    after = Date.now();
    await press(ad2.page, '[data-part="settings"]', 'Delete this team'); await sheetIs(ad2.page, 'Delete Glass Eye?');
    await ad2.page.fill('#org-end-name', 'Glass Eye'); await tap(ad2.page, 'Email me a code'); await sheetIs(ad2.page, 'Check your email');
    await ad2.page.fill('#org-end-code', (await org.codeFor('xan@example.com', { after })) || ''); await tap(ad2.page, 'Delete Glass Eye');
    await tryFor(async () => /Glass Eye was deleted\./.test(await toasts(ad2.page)), 30000);
    await org.settle();
    const told = await tryFor(() => org.mail.find(m => m.to === 'xan@example.com' && m.at >= after && /Link/.test(m.text || m.body || '')), 10000);
    ok('when Stripe refuses to cancel, the team is still deleted and the admin is emailed how to stop it at Link', /Glass Eye was deleted\./.test(await toasts(ad2.page)) && !!told, [await toasts(ad2.page), org.mail.filter(m => m.to === 'xan@example.com').map(m => m.subject)]);
    S.noCancel = false;
    await ad2.ctx.close();
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
