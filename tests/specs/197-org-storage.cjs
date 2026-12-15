// Vdex for Organisations, extra storage and what takes the room (idea 24): an admin buys extra storage as seats are
// bought (a Payment Link for each size, a ticket, the payment read back from Stripe), each purchase adds its size to
// the team's room for files up to LIMITS.storageAddGiB, and a purchase past that pays for nothing (cancelled at once);
// every member's billing answer carries the extra storage, the admin's alone the purchases; the admin's Storage card
// shows what each kind of thing takes (GET …/space: sizes the server already holds, summed). Through the real routes of
// the real Worker in workerd (tests/org-harness.cjs), against a small stand-in for Stripe's API in this file (spec 138
// has the whole one). No key, secret or Payment Link address is in this file: each run makes up its own.
const path = require('path');
const crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const DAY = 86400e3, YEAR = 365 * DAY;
const rnd = n => crypto.randomBytes(n).toString('hex');
const sec = ms => Math.floor(ms / 1000);

// Stripe, as much as the Worker reads of it: Checkout Sessions, subscriptions (with their latest invoice), invoices,
// and the one write, a cancellation.
function standIn(key) {
  const S = { subs: new Map(), sessions: [], invs: new Map(), cancelled: [], clock: () => Date.now() };
  let n = 0; const id = p => p + '_' + (++n).toString(36).padStart(4, '0') + rnd(8);
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const list = (data, more = false) => ({ object: 'list', has_more: more, data });
  const missing = () => res(404, { error: { type: 'invalid_request_error', code: 'resource_missing' } });
  const invOut = i => ({ id: i.id, object: 'invoice', status: 'paid', amount_paid: i.amount, amount_due: i.amount, currency: 'usd', created: sec(i.made), status_transitions: { paid_at: sec(i.made) }, lines: { data: [{ period: { start: sec(i.made), end: sec(i.end) } }] }, parent: { subscription_details: { subscription: i.sub } } });
  const subOut = (s, expand) => ({ id: s.id, object: 'subscription', status: s.status, start_date: sec(s.start), created: sec(s.start), cancel_at_period_end: false, ended_at: s.ended ? sec(s.ended) : null, latest_invoice: expand ? invOut(S.invs.get(s.inv)) : s.inv, items: list([{ id: 'si_' + s.id.slice(4), current_period_end: sec(s.until), quantity: s.qty }]) });
  const csOut = c => ({ id: c.id, object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', payment_link: c.link, client_reference_id: c.ref, subscription: c.sub, created: sec(c.created) });
  S.handle = async request => {
    const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
    if (request.headers.get('authorization') !== 'Bearer ' + key) return res(401, {});
    const p = u.pathname.replace(/^\/v1\//, ''), q = u.searchParams, one = /^subscriptions\/([^/]+)$/.exec(p); let m;
    if (request.method === 'DELETE' && one) { const s = S.subs.get(one[1]); if (!s || s.status === 'canceled') return missing(); s.status = 'canceled'; s.ended = S.clock(); S.cancelled.push(s.id); return res(200, subOut(s)); }
    if (request.method !== 'GET') return res(405, {});
    if ((m = /^checkout\/sessions\/([^/]+)$/.exec(p))) { const c = S.sessions.find(x => x.id === m[1]); return c ? res(200, csOut(c)) : missing(); }
    if (p === 'checkout/sessions') { let all = [...S.sessions].reverse(); if (q.get('payment_link')) all = all.filter(c => c.link === q.get('payment_link')); if (q.get('subscription')) all = all.filter(c => c.sub === q.get('subscription')); return res(200, list(all.slice(0, 100).map(csOut))); }
    if (one) { const s = S.subs.get(one[1]); return s ? res(200, subOut(s, q.getAll('expand[]').includes('latest_invoice'))) : missing(); }
    if (p === 'invoices') return res(200, list([...S.invs.values()].filter(i => i.sub === q.get('subscription')).map(invOut)));
    return res(404, {});
  };
  const ev = (type, object) => ({ id: id('evt'), object: 'event', type, livemode: false, created: sec(Date.now()), data: { object } });
  S.pay = ({ ref, link, kind, qty = 1, at }) => {
    const s = { id: id('sub'), kind, qty, status: 'active', start: at, until: at + YEAR }, i = { id: id('in'), sub: s.id, amount: 4000 * qty, made: at, end: at + YEAR };
    s.inv = i.id; S.subs.set(s.id, s); S.invs.set(i.id, i);
    const c = { id: 'cs_test_' + rnd(16), link, ref, sub: s.id, created: at }; S.sessions.push(c);
    return { s, event: ev('checkout.session.completed', csOut(c)) };
  };
  S.end = s => { s.status = 'canceled'; s.ended = S.clock(); return ev('customer.subscription.deleted', subOut(s)); };
  return S;
}

(async () => {
  let org = null;
  try {
    const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'rk_test_' + rnd(24);
    const links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12), store50: 'plink_' + rnd(12), store200: 'plink_' + rnd(12) };
    const SHOP = { ORG_BUY_URL: 'https://buy.stripe.example/b/' + rnd(6), ORG_SEATS_URL: 'https://buy.stripe.example/s/' + rnd(6), ORG_STORAGE_URLS: `store50=https://buy.stripe.example/50/${rnd(6)}, store200=https://buy.stripe.example/200/${rnd(6)}`,
      ORG_PAYMENT_LINKS: Object.entries(links).map(([k, v]) => k + '=' + v).join(','), ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec };
    const S = standIn(apiKey);
    org = await startOrg({ root: ROOT, outbound: S.handle, vars: { ORG: 'on', ORG_PLAN: 'paid', ORG_TRIALS_MAX: '1000', ORG_EMAILS_PER_DAY: '30000', ...SHOP }, limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 } });
    S.clock = () => org.now();
    const { proto } = org.K;
    const sign = (raw, t) => 't=' + t + ',v1=' + crypto.createHmac('sha256', whsec).update(t + '.' + raw).digest('hex');
    const send = event => { const raw = JSON.stringify(event); return org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign(raw, sec(org.now())) } }); };
    const ada = await org.person('ada.store@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const ticket = async kind => { const res = await ada.api('POST', T + '/buy', { kind }); if (res.status !== 200) return { res }; const hop = await org.fetch(res.body.url, { ip: ada.ip }), loc = hop.headers.get('location'), u = loc ? new URL(loc) : null; return { res, hop, url: u, ref: u ? u.searchParams.get('client_reference_id') : null }; };
    const pays = async (kind, qty = 1) => { const k = await ticket(kind); if (!k.ref) throw new Error('no ticket for ' + kind + ' ' + J(k.res.body)); const p = S.pay({ ref: k.ref, link: links[kind], kind, qty, at: org.now() }); return { k, ...p, hook: await send(p.event) }; };
    const bill = async () => (await ada.api('GET', T + '/billing')).body;

    ok('the sizes on sale are 50, 200 and 1,000 GiB, at most 2,000 GiB in all and 10 purchases', J(proto.ADDON.sizes) === J({ store50: 50, store200: 200, store1000: 1000 }) && proto.LIMITS.storageAddGiB === 2000 && proto.LIMITS.storageSubsMax === 10, J(proto.ADDON));
    const early = await ticket('store50');
    ok('a team on its trial cannot add storage (base-first): it is added to a team that is paid for', early.res.status === 400 && early.res.body.why === 'base-first', J(early.res.body));
    const price = await org.fetch('/org/price');
    ok('the price answer names each size on sale with its yearly price (store1000 has no link here, so it is not on sale)', price.status === 200 && J(Object.keys(price.body.storage)) === J(['store50', 'store200']) && price.body.storage.store50.price === '50.00' && price.body.storage.store200.price === '200.00', J(price.body));

    const base = await pays('base');
    let b = await bill();
    ok('once the base is paid the team counts no extra storage, and its admin is offered the sizes on sale', base.hook.status === 200 && b.state === 'paid' && b.storage === 0 && J(b.sellStorage) === J(['store50', 'store200']) && J(b.storageSubs) === '[]', J(b));
    const not = await ticket('store1000');
    ok('…a size with no link is not on sale (not-ready)', not.res.status === 503 && not.res.body.error === 'not-ready', J(not.res.body));

    // a member, Bea
    const inv = await ada.invite('bea.store@example.com', ['bookings']), bea = await org.person('bea.store@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();

    // the room for files, made small here (the limit quotaFilesSeats: the room the base and seats give)
    await org.set({ limits: { quotaFilesSeats: 20000 } });
    const big = { room: 'g', size: 30000, n: 1 };
    r = await ada.api('POST', T + '/files', big);
    ok('a file past the team\'s room is refused (quota-files)', r.status === 402 && r.body.error === 'quota-files', J(r));
    const k50 = await ticket('store50');
    ok('the admin\'s Add 50 GiB goes to that size\'s own Payment Link, with the team\'s reference', k50.res.status === 200 && k50.url && SHOP.ORG_STORAGE_URLS.includes(k50.url.origin + k50.url.pathname) && /^t_[A-Za-z0-9_-]{22}[A-Za-z0-9_-]{16}$/.test(k50.ref), J([k50.res.body, String(k50.url)]));
    const p50 = S.pay({ ref: k50.ref, link: links.store50, kind: 'store50', qty: 1, at: org.now() }), h50 = await send(p50.event);
    b = await bill();
    ok('paid: the team counts 50 GiB of extra storage, and the admin sees the purchase with its year', h50.status === 200 && b.storage === 50 && b.storageSubs.length === 1 && b.storageSubs[0].kind === 'store50' && b.storageSubs[0].sub === p50.s.id && b.storageSubs[0].until === sec(p50.s.until) * 1000, J([h50.body, b]));
    r = await ada.api('POST', T + '/files', big);
    ok('…and the room for files grows by it: the same file is taken now', r.status === 200 && typeof r.body.fid === 'string', J(r));
    const bb = (await bea.sync()).body.billing;
    ok('a member\'s billing answer carries the extra storage (for the meter on the Team page), and not the purchases or what is on sale', bb.storage === 50 && bb.storageSubs === undefined && bb.sellStorage === undefined, J(bb));

    // the most a team counts
    await org.set({ limits: { storageAddGiB: 100 } });
    const k200 = await ticket('store200');
    ok('Add storage is not sold past the most a team counts (storage-max)', k200.res.status === 400 && k200.res.body.why === 'storage-max', J(k200.res.body));
    const kx = await ticket('store50'); await org.set({ limits: { storageAddGiB: 60 } });
    const px = S.pay({ ref: kx.ref, link: links.store50, kind: 'store50', qty: 1, at: org.now() }), hx = await send(px.event);
    await sleep(300); b = await bill();
    ok('a purchase that would take the team past it pays for nothing: it is cancelled at Stripe at once, and the team still counts 50 GiB', hx.status === 200 && hx.body.ignored === 'storage-max' && S.cancelled.includes(px.s.id) && b.storage === 50 && b.storageSubs.length === 1, J([hx.body, S.cancelled, b.storage]));
    await org.set({ limits: { storageAddGiB: null, storageSubsMax: 1 } });
    const k3 = await ticket('store50');
    ok('…and a team holds so many storage purchases at most (storage-subs)', k3.res.status === 400 && k3.res.body.why === 'storage-subs', J(k3.res.body));
    await org.set({ limits: { storageSubsMax: null } });
    const byBea = await bea.api('POST', T + '/buy', { kind: 'store50' });
    ok('only the admin buys storage', byBea.status === 403, J(byBea));

    // what takes the room
    await ada.push('booking:s1', { id: 's1', title: 'TEAM-SECRET shoot', date: '2027-01-01' });
    const said = await bea.say('g', 'TEAM-SECRET hello');
    const up = await ada.upload('g', new Uint8Array(3000).fill(1)); await ada.say('g', 'TEAM-SECRET a photo', { files: [up.meta], after: ada.rooms.g || [said.body.seq, said.id, bea.mid] });
    const sp = await ada.api('GET', T + '/space'), notAdmin = await bea.api('GET', T + '/space');
    const s = sp.body.space || {};
    ok('the admin sees what each kind takes: each page\'s records, the team chat and the bookings\' chats, their files, and the totals', sp.status === 200 && s.pages.bookings && s.pages.bookings.count >= 1 && s.pages.bookings.bytes > 0 && s.chat.general.count === 2 && s.files.general.count >= 1 && s.files.general.bytes >= 3000 && s.total.files > 0 && s.total.text > 0, J(sp.body));
    ok('…a member does not (forbidden)', notAdmin.status === 403, J(notAdmin));

    // a purchase that ends
    await org.set({ limits: { quotaFilesSeats: 20000 + 30000 + 3100 } });
    const end = await send(S.end(p50.s)); b = await bill();
    const after = await ada.api('POST', T + '/files', { room: 'g', size: 30000, n: 1 }), peek = await org.peek({ team: ada.tid });
    ok('when a storage purchase ends its room goes: new files past the room are refused, and nothing already there is deleted', end.status === 200 && b.storage === 0 && b.storageSubs.length === 0 && after.status === 402 && after.body.error === 'quota-files' && peek.count.files >= 2, J([b.storage, after.body, peek.count]));
    const logs = org.logs.filter(l => /TEAM-SECRET|store\.example|whsec_|rk_test_/.test(l.message));
    ok('nothing it did wrote a word of content, an address or a secret to the log', logs.length === 0, J(logs));
    await ui(org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();

// The Team page's Storage card (js/org/storage.js), on an admin's and a member's screen (a team on its trial: nothing to buy).
async function ui() {
  const { chromium } = require('playwright'), B = require(path.join(REPO, 'tests/org-browser.cjs'));
  const org2 = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
  const browser = await chromium.launch();
  try {
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org2, a, 'ada.storeui@example.com');
    await B.joinTeam(org2, a, b, 'bea.storeui@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(() => O.stub('storage'));
    const read = d => d.page.evaluate(() => { const c = document.querySelector('#org-stub .org-storage'); return c ? { room: (c.querySelector('.org-storage-room') || {}).textContent || '', kinds: [...c.querySelectorAll('.org-storage-kinds li')].map(x => x.textContent), add: c.querySelectorAll('[data-store]').length } : null; });
    const until = async (d, fn) => { for (let i = 0; i < 100; i++) { const x = await read(d); if (x && fn(x)) return x; await sleep(100); } return read(d); };
    const ra = await until(a, x => x.kinds.length > 0);
    ok('the Storage card shows the admin the room for files and what each kind takes (Team settings, Bookings, the chats and their files)', ra && /^Files: .* of 500\.0 MiB used\.$/.test(ra.room) && ra.kinds.some(k => /^Team settings and people: /.test(k)) && ra.kinds.some(k => /^Team chat: /.test(k)) && ra.kinds.some(k => /^Files in bookings’ chats: /.test(k)) && ra.add === 0, J(ra));
    await sleep(500); const rb = await read(b);
    ok('…a member sees the room for files, and nothing of the kinds', rb && /^Files: .* of 500\.0 MiB used\.$/.test(rb.room) && rb.kinds.length === 0 && rb.add === 0, J(rb));
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, J(d.errors));
  } finally { await browser.close(); await org2.stop(); }
}
