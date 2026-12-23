// Vdex for Organisations, billing and time on the server (cloudflare/org/billing.mjs, notices.mjs, alarms.mjs, admin.mjs;
// docs/organisations-design.md §12, §10.11, §10.12): the real Worker in workerd (tests/org-harness.cjs) against a
// stand-in for Stripe's API that lives in this file. The stand-in keeps subscriptions, invoices and Checkout Sessions
// as Stripe's current API shows them, answers the reads the Worker makes, and makes the events Stripe would send; the
// spec delivers those events in many orders, twice, late or not at all, and each time compares the team with what the
// stand-in's own subscription shows. Then the clock is moved through every deadline. No key, webhook secret or Payment
// Link address is in this file: each run makes up its own. Needs `npm ci --prefix cloudflare`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
// VDEX_138_STOP=1 ends the run at the first failure (for runs that take one rule out of the code and want to know
// only whether some case notices).
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); if (!cond && process.env.VDEX_138_STOP) throw new Error('stopped at the first failure'); };
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep, SITE } = require(path.join(REPO, 'tests/org-harness.cjs'));
const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
const J = v => String(JSON.stringify(v)).slice(0, 400);
const DAY = 86400e3, HOUR = 3600e3, MIN = 60e3, YEAR = 365 * DAY;
const whole = ms => Math.floor(ms / 1000) * 1000, sec = ms => Math.floor(ms / 1000);
// A deadline an email names as a date takes effect at 12:00 UTC on the day after that date: for a time worked out, the
// moment that is. `lands(end, from, days)`: `end` is that moment for the day `days` days after about `from`.
const noon = x => Math.floor(x / DAY) * DAY + 36 * HOUR;
const lands = (end, from, days) => [0, MIN, -MIN].some(d => end === noon(from + d + days * DAY));
const rnd = n => crypto.randomBytes(n).toString('hex');
// A small seeded generator, so the orders are the same on every run and a failure can be found again.
const seeded = seed => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffled = (list, rng) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const perms = list => (list.length < 2 ? [list] : list.flatMap((x, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map(p => [x, ...p])));

/* ------------------------------------------- the stand-in for Stripe ------------------------------------------- */
// Only what the Worker may do with its restricted key: read Checkout Sessions, Subscriptions and Invoices (and the
// invoice payments that belong to them), and cancel a subscription (DELETE, kept in `cancelled`; `noCancel` has
// Stripe refuse it, as it does a key without "Subscriptions: Write"; `failCancel` has it fail as a server does, and
// `failCancelFor` for those subscriptions only; `slowCancel` has it take that many milliseconds). Any other write is counted and refused.
function standIn(key) {
  const S = { key, subs: new Map(), sessions: [], invs: new Map(), pis: new Map(), meta: new Map(), calls: [], down: 0, downFor: null, wrote: 0, cancelled: [], noCancel: false, failCancel: 0, failCancelFor: null, slowCancel: 0, slow: 0, clock: () => Date.now() };
  let n = 0;
  const id = p => p + '_' + (++n).toString(36).padStart(4, '0') + rnd(8);
  const list = (data, more = false) => ({ object: 'list', has_more: more, data });
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const missing = () => res(404, { error: { type: 'invalid_request_error', code: 'resource_missing' } });
  const subOut = (s, expand = false) => ({ id: s.id, object: 'subscription', status: s.status, customer: s.customer, cancel_at: s.cancelAt ? sec(s.cancelAt) : null, cancel_at_period_end: !!s.atEnd, canceled_at: s.ended ? sec(s.ended) : null, ended_at: s.ended ? sec(s.ended) : null, latest_invoice: (expand ? invOut(S.invs.get(s.invoices[s.invoices.length - 1])) : s.invoices[s.invoices.length - 1]) || null, start_date: sec(s.start),
    items: list([{ id: 'si_' + s.id.slice(4), object: 'subscription_item', current_period_start: sec(s.from), current_period_end: sec(s.until), quantity: s.qty, price: { id: 'price_' + s.kind, object: 'price' }, subscription: s.id }]) });
  const invOut = i => i && ({ id: i.id, object: 'invoice', status: i.status, customer: i.customer, created: sec(i.made), amount_due: i.amount, amount_paid: i.status === 'paid' ? i.amount : 0, currency: 'usd', status_transitions: { paid_at: i.status === 'paid' ? sec(i.paidAt || i.made) : null }, billing_reason: i.first ? 'subscription_create' : 'subscription_cycle', parent: { type: 'subscription_details', quote_details: null, subscription_details: { subscription: i.sub, metadata: {} } }, lines: list([{ id: 'il_' + i.id.slice(3), object: 'line_item', period: { start: sec(i.from), end: sec(i.end) } }]) });
  const csOut = c => ({ id: c.id, object: 'checkout.session', mode: c.mode, status: c.status, payment_status: c.paid, payment_link: c.link, client_reference_id: c.ref, subscription: c.sub, customer: c.customer, created: sec(c.created), customer_details: { email: 'payer@buyer.example' } });
  const chargeOut = (i, full, part) => ({ id: i.ch, object: 'charge', payment_intent: i.pi, customer: i.customer, amount: 100000, amount_refunded: full ? 100000 : part ? 2500 : 0, refunded: !!full, paid: true, status: 'succeeded' });
  S.out = { subOut, invOut, csOut };
  S.handle = async request => {
    const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
    const p = u.pathname.replace(/^\/v1\//, ''), q = u.searchParams;
    S.calls.push({ method: request.method, path: p, query: u.search, auth: request.headers.get('authorization'), version: request.headers.get('stripe-version') });
    let m; const one = /^subscriptions\/([^/]+)$/.exec(p);
    if (request.method !== 'GET' && !(request.method === 'DELETE' && one)) { S.wrote++; return res(405, { error: { message: 'no writes' } }); }
    if (S.slow) await sleep(S.slow);
    if (S.down && (!S.downFor || S.downFor.test(p))) return res(S.down, { error: { message: 'down' } });
    if (request.headers.get('authorization') !== 'Bearer ' + S.key) return res(401, { error: { message: 'bad key' } });
    if (request.method === 'DELETE') { // cancel now: nothing refunded, nothing more charged
      if (S.slowCancel) await sleep(S.slowCancel);
      if (S.failCancel || (S.failCancelFor && S.failCancelFor.has(one[1]))) return res(S.failCancel || 500, { error: { message: 'down' } });
      if (S.noCancel) return res(403, { error: { type: 'invalid_request_error', message: 'The provided key does not have the required permissions for this endpoint.' } });
      const s = S.subs.get(one[1]); if (!s || s.erased || s.status === 'canceled') return missing();
      s.status = 'canceled'; s.ended = whole(S.clock()); S.cancelled.push(s.id);
      return res(200, subOut(s));
    }
    if ((m = /^checkout\/sessions\/([^/]+)$/.exec(p))) { const c = S.sessions.find(x => x.id === m[1]); return c ? res(200, csOut(c)) : missing(); }
    if (p === 'checkout/sessions') { // newest first, as Stripe lists; `limit` at most 100; `starting_after` pages on
      let all = [...S.sessions].reverse();
      if (q.get('subscription')) all = all.filter(c => c.sub === q.get('subscription'));
      if (q.get('payment_link')) all = all.filter(c => c.link === q.get('payment_link'));
      if (q.get('status')) all = all.filter(c => c.status === q.get('status'));
      if (q.get('created[gte]')) all = all.filter(c => sec(c.created) >= Number(q.get('created[gte]')));
      if (q.get('starting_after')) all = all.slice(all.findIndex(c => c.id === q.get('starting_after')) + 1);
      const limit = Math.min(100, Number(q.get('limit')) || 10);
      return res(200, list(all.slice(0, limit).map(csOut), all.length > limit));
    }
    if (one) { const s = S.subs.get(one[1]); return s && !s.erased ? res(200, subOut(s, q.getAll('expand[]').includes('latest_invoice'))) : missing(); }
    if ((m = /^invoices\/([^/]+)$/.exec(p))) { const i = S.invs.get(m[1]); return i ? res(200, invOut(i)) : missing(); }
    if (p === 'invoices') { // newest first, as Stripe lists
      let all = [...S.invs.values()].reverse();
      if (q.get('subscription')) all = all.filter(i => i.sub === q.get('subscription'));
      if (q.get('status')) all = all.filter(i => i.status === q.get('status'));
      const limit = Math.min(100, Number(q.get('limit')) || 10);
      return res(200, list(all.slice(0, limit).map(invOut), all.length > limit));
    }
    if (p === 'invoice_payments') {
      if (q.get('payment[type]') !== 'payment_intent') return res(400, { error: { message: 'payment[type] is required' } });
      const pi = q.get('payment[payment_intent]'), inv = S.pis.get(pi);
      return res(200, list(inv ? [{ id: id('inpay'), object: 'invoice_payment', invoice: inv, is_default: true, status: 'paid', payment: { type: 'payment_intent', payment_intent: pi } }] : []));
    }
    return res(404, { error: { message: 'the stand-in has no such address: ' + p } });
  };
  // An event as Stripe sends it: a snapshot of the thing at that moment, which may be stale by the time it arrives.
  const ev = (type, object, sub, undo = null) => { const e = { id: id('evt'), object: 'event', api_version: '2025-03-31.basil', created: sec(Date.now()), livemode: false, pending_webhooks: 1, type, data: { object: JSON.parse(JSON.stringify(object)) } }; S.meta.set(e.id, { sub, undo, type }); return e; };
  S.ev = ev;
  const invoice = (s, paid = true, amount = s.kind === 'base' ? 100000 : 10000 * s.qty) => { const i = { id: id('in'), sub: s.id, customer: s.customer, status: paid ? 'paid' : 'open', amount, made: S.clock(), first: !s.invoices.length, from: s.from, end: s.until, pi: id('pi'), ch: id('ch'), mark: { refund: false, open: new Set(), won: new Set(), lost: new Set() } }; S.invs.set(i.id, i); S.pis.set(i.pi, i.id); s.invoices.push(i.id); return i; };
  // Someone pays through a Payment Link. `counted`: whether a team may count it (it came with a ticket of that team's).
  // `status: 'trialing'`: a link that (wrongly) gives a trial at Stripe's end: as Stripe does it, the first period is
  // the trial's (30 days here), and its first invoice is paid at 0; the first real payment comes at the trial's end.
  S.pay = ({ ref, link, kind, tid, at, qty = 1, counted = true, status = 'active', paid = 'paid', mode = 'subscription', complete = 'complete' }) => {
    const s = { id: id('sub'), kind, tid, counted, status, customer: id('cus'), qty, start: whole(at), from: whole(at), until: whole(at) + (status === 'trialing' ? 30 * DAY : YEAR), invoices: [] }; S.subs.set(s.id, s);
    const i = status === 'trialing' ? invoice(s, true, 0) : invoice(s, status === 'active');
    const c = { id: 'cs_test_' + rnd(20), mode, status: complete, paid, link, ref, sub: s.id, customer: s.customer, created: whole(at) }; S.sessions.push(c);
    return { s, i, c, events: [ev('checkout.session.completed', csOut(c), s.id), ev('customer.subscription.created', subOut(s), s.id), ev('invoice.paid', invOut(i), s.id)] };
  };
  S.renew = s => { s.from = s.until; s.until += YEAR; s.status = 'active'; const i = invoice(s); return { i, events: [ev('customer.subscription.updated', subOut(s), s.id), ev('invoice.paid', invOut(i), s.id)] }; };
  S.fail = s => { s.from = s.until; s.until += YEAR; s.status = 'past_due'; const i = invoice(s, false); return { i, events: [ev('invoice.payment_failed', invOut(i), s.id), ev('customer.subscription.updated', subOut(s), s.id)] }; };
  S.recover = s => { s.status = 'active'; const i = S.invs.get(s.invoices[s.invoices.length - 1]); i.status = 'paid'; i.paidAt = S.clock(); return { i, events: [ev('invoice.paid', invOut(i), s.id), ev('customer.subscription.updated', subOut(s), s.id)] }; };
  S.end = (s, status, at) => { s.status = status; if (status === 'canceled') s.ended = whole(at); return { events: [ev(status === 'canceled' ? 'customer.subscription.deleted' : 'customer.subscription.updated', subOut(s), s.id)] }; };
  S.atEnd = s => { s.atEnd = true; return { events: [ev('customer.subscription.updated', subOut(s), s.id)] }; };
  S.setQty = (s, q) => { s.qty = q; return { events: [ev('customer.subscription.updated', subOut(s), s.id)] }; };
  S.refund = (i, { part = false } = {}) => ({ events: [ev('charge.refunded', chargeOut(i, !part, part), part ? '' : i.sub, part ? null : { inv: i.id, refund: true })] }); // a part refund leads a team to nothing
  // A dispute's event carries the dispute as it is then. An inquiry (a status that begins `warning_`) is the bank asking:
  // no money moves, and it leads a team to nothing. It may become a dispute: the same id, then `needs_response`.
  const HOW = { needs_response: 'open', under_review: 'open', lost: 'lost', won: 'won' };
  const disputeEv = (type, i, d, status) => { const how = HOW[status]; return ev(type, { id: d, object: 'dispute', charge: i.ch, payment_intent: i.pi, status, amount: 100000 }, how ? i.sub : '', how ? { inv: i.id, dispute: d, how } : null); };
  S.disputeEv = disputeEv;
  S.dispute = (i, status = 'needs_response') => { const d = id('du'); return { d, events: [disputeEv('charge.dispute.created', i, d, status)] }; };
  S.close = (i, d, status) => ({ events: [disputeEv('charge.dispute.closed', i, d, status)] });
  return S;
}
// What a team must be, worked out from the stand-in alone: Stripe's own subscriptions (those the team has been led
// to by any event, or by asking), the refunds and disputes it was told of, and its trial. Written apart from the
// Worker's code, from §12.5.
function mark(i, u) {
  if (u.refund) { i.mark.refund = true; return; }
  const m = i.mark, d = u.dispute; // a dispute only moves on: open, lost, won
  if (m.won.has(d)) return;
  if (u.how === 'won') { m.open.delete(d); m.lost.delete(d); m.won.add(d); } else if (m.lost.has(d)) return;
  else if (u.how === 'lost') { m.open.delete(d); m.lost.add(d); } else m.open.add(d);
}
// A team knows a subscription as Stripe showed it when the team last asked (`t.read`, noted at each delivery); with
// `live`, as Stripe shows it now (after the team has asked about everything again). A subscription Stripe shows as
// running counts for the whole of a period that was paid for; for one that was not, 30 days past the last one that
// was (past its start, when none ever was). `paidUntil` is the end of the last period that was paid for.
// Only money paid counts: an invoice paid at 0 (a trial at Stripe's end, a 100% code) pays for nothing, and a
// subscription whose paid invoices are all at 0 (`free`) counts for nothing, whatever Stripe calls it.
const paidOf = (S, s) => Math.max(0, ...s.invoices.map(x => S.invs.get(x)).filter(i => i.status === 'paid' && i.amount > 0).map(i => i.end));
const freeOf = (S, s) => { const paid = s.invoices.map(x => S.invs.get(x)).filter(i => i.status === 'paid'); return paid.length > 0 && !paid.some(i => i.amount > 0); };
function expected(S, t, now, { live = false, base = 10 } = {}) {
  const mine = [...S.subs.values()].filter(s => s.tid === t.tid && s.counted && t.known.has(s.id)).map(s => (live ? { ...s, paid: paidOf(S, s), free: freeOf(S, s) } : { ...s, ...t.read.get(s.id) }));
  const undone = s => [...S.invs.values()].some(i => i.sub === s.id && i.end >= s.until && (i.mark.refund || i.mark.open.size > 0 || i.mark.lost.size > 0));
  // A subscription in a trial at Stripe's end is money not yet paid: it counts once its first invoice is (and is then active).
  const alive = s => ['active', 'past_due'].includes(s.status) && !s.free && (s.paid >= s.until || now < (s.paid || s.start) + 30 * DAY) && !undone(s);
  const paying = mine.filter(s => s.kind === 'base' && alive(s)), good = paying.filter(s => s.status !== 'past_due');
  const state = good.length ? 'paid' : paying.length ? 'late' : t.trialEnds && now < t.trialEnds ? 'trial' : !t.trialEnds && !mine.some(s => s.kind === 'base' && !['incomplete', 'incomplete_expired'].includes(s.status)) ? 'unpaid' : 'readonly';
  return { state, seats: base + mine.filter(s => s.kind === 'seats' && alive(s)).reduce((n, s) => n + s.qty, 0), paidUntil: paying.length ? [...(good.length ? good : paying)].sort((a, b) => b.until - a.until)[0].paid || null : null };
}
const same = (b, e) => !!b && b.state === e.state && b.seats === e.seats && b.paidUntil === e.paidUntil;

(async () => {
  const stops = [], secrets = new Set();
  let browser = null;
  try {
    // This run's own made-up settings: a signing secret, a key, two Payment Links.
    const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'key_' + rnd(24), keysUsed = new Set([apiKey]);
    const links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12), other: 'plink_' + rnd(12) };
    const urls = { base: 'https://buy.stripe.example/b/' + rnd(8), seats: 'https://buy.stripe.example/s/' + rnd(8) + '?locale=en' };
    [whsec, apiKey].forEach(s => secrets.add(s));
    const SHOP = { ORG_BUY_URL: urls.base, ORG_SEATS_URL: urls.seats, ORG_PAYMENT_LINKS: `base=${links.base}, seats=${links.seats}`, ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec };
    // The owner's key, made here: the Worker is bundled with its public half in place of desktop/licence-keys.json.
    const pass = 'a passphrase made up for spec 138', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), spareFile = await codes.createKeyFile({ kid: 9, passphrase: pass, label: 'spare', iterations: 2000 }), shopPair = await codes.newKeyPair(), strangerPair = await codes.newKeyPair();
    const KEYS = { 1: ownerFile.publicKey, 2: shopPair.publicKey, 9: spareFile.publicKey };
    const owner = await codes.openKeyFile(ownerFile, pass), shopKey = await codes.importPrivate(codes.b64u.enc(shopPair.pkcs8)), strangerKey = await codes.importPrivate(codes.b64u.enc(strangerPair.pkcs8));
    // The weekly licence check (check.mjs, specs 150-156) first runs at a random moment of a team's first week, and
    // then every 7 days at that moment; it is one more thing a team's alarm comes back for. Left random here it would
    // now and then fall just before a billing deadline this spec reads off the team's alarm (an hour after a failed
    // look at Stripe, a day and a minute after a ticket's use), and the alarm would rightly be set for the check
    // instead. Here it is first due a century on, past every day this spec moves the clock to, so the team's alarm is
    // billing's alone and each such deadline is measured exactly.
    const ROOMY = { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100, checkFirstMs: 100 * YEAR };
    const S = standIn(apiKey);
    const open = async (o = {}) => { const h = await startOrg({ root: ROOT, keys: KEYS, outbound: S.handle, ...o }); stops.push(h); return h; };
    const sign = (raw, secret, t) => 't=' + t + ',v1=' + crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex');
    const post = (org, raw, header) => org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header } });
    // The same on a connection of its own, which the server may cut: for a body it refuses before it has read it.
    const postAlone = (org, raw, header) => new Promise(done => {
      const u = new URL(org.url + '/org/stripe-webhook');
      const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header, 'Content-Length': Buffer.byteLength(raw), Connection: 'close' } }, res => {
        let text = ''; res.on('data', d => { text += d; }); res.on('error', () => done({ cut: true }));
        res.on('end', () => { let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } done({ status: res.statusCode, body }); });
      });
      req.on('error', () => done({ cut: true })); req.end(raw);
    });
    // An event, signed as Stripe signs it (a sandbox adds a `v0` entry, which is not a signature).
    const send = (org, event, { secret = whsec, at } = {}) => { const raw = JSON.stringify(event); return post(org, raw, sign(raw, secret, sec(at || org.now())) + ',v0=' + 'f'.repeat(64)); };

    /* ============================== dark while ORG is unset; nothing to buy while Stripe is not set ============================== */
    {
      // ORG unset, and every Stripe setting present: the routes this track fills answer exactly as they did before it.
      const off = await open({ vars: { ...SHOP } }), fill = 't_' + 'A'.repeat(22), bad = [];
      for (const [method, p, body] of [['GET', '/org/price'], ['GET', '/org/buy?p=v1.x.y'], ['POST', '/org/t/' + fill + '/buy', { kind: 'base' }], ['GET', '/org/t/' + fill + '/billing'], ['POST', '/org/admin', { op: 'totals' }], ['OPTIONS', '/org/admin']]) {
        const r = await off.fetch(p, { method, body, raw: true });
        if (r.status !== 503 || r.body.toString() !== '{"error":"not-ready"}' || r.headers.get('cache-control') !== 'no-store' || r.headers.get('access-control-allow-origin')) bad.push(method + ' ' + p + ' ' + r.status);
      }
      ok('with ORG unset, the price, both buy routes, a team\'s billing and the owner\'s tools answer byte for byte 503 {"error":"not-ready"}, with no cross-origin header', bad.length === 0, bad.join(', '));
      const lic = await off.fetch('/licence/web/status', { raw: true }), price = await off.mf.dispatchFetch(off.url + '/licence/price', { cf: { country: 'FI' } });
      ok('…the licence\'s status answer has no `org` member, and its price answer is what it was (20 US dollars; 25.10 in Finland)', lic.body.toString() === '{"on":false}' && (await price.text()) === '{"price":"20.00","currency":"USD","country":"FI","taxed":{"place":"Finland","tax":"VAT","rate":25.5,"total":"25.10"}}');
      ok('…and nothing was logged, and Stripe was asked nothing', off.logs.length === 0 && S.calls.length === 0, J(off.logs));

      // ORG on, Stripe not set at all: teams work, on their trial, and there is nothing to buy.
      const org = await open({ vars: { ORG: 'on' }, limits: ROOMY });
      const ada = await org.person('ada@noshop.example'); await ada.signIn('start'); const made = await ada.startTeam();
      const T = '/t/' + ada.tid, bill = await ada.api('GET', T + '/billing'), buy = await ada.api('POST', T + '/buy', { kind: 'base' }), price2 = await org.fetch('/org/price'), go = await org.fetch('/org/buy?p=v1.x.y');
      const raw = JSON.stringify({ id: 'evt_' + rnd(8), type: 'checkout.session.completed', data: { object: {} } }), hook = await post(org, raw, sign(raw, whsec, sec(Date.now())));
      ok('with no Stripe setting a team starts on its 14-day trial (which ends at 12:00 UTC the day after its 14th day) and its billing answer says nothing is for sale', made.status === 201 && made.body.billing.state === 'trial' && bill.status === 200 && bill.body.state === 'trial' && bill.body.sell === false && lands(bill.body.trialEnds, Date.now(), 14), J(bill.body));
      ok('…the price, a ticket and /org/buy answer 503 not-ready, and so does the webhook, whatever is sent to it', [buy, price2, go, hook].every(r => r.status === 503 && r.body.error === 'not-ready'), J([buy.status, price2.status, go.status, hook.status]));
      // Each setting by itself is not enough: with any one missing nothing is sold.
      const partial = [];
      for (const leave of Object.keys(SHOP).filter(k => k !== 'ORG_SEATS_URL')) { await org.set({ vars: { ...SHOP, [leave]: '' } }); partial.push((await org.fetch('/org/price', { ip: '10.77.0.' + partial.length })).status, (await ada.api('POST', T + '/buy', { kind: 'base' })).status); }
      await org.set({ vars: { ...SHOP, ORG_BUY_URL: 'http://buy.stripe.example/x' } }); partial.push((await org.fetch('/org/price', { ip: '10.77.1.1' })).status); // not https: not an address to send anyone to
      await org.set({ vars: { ...SHOP, ORG_PAYMENT_LINKS: 'base=' + links.base } }); const seatless = [(await org.fetch('/org/price', { ip: '10.77.1.2' })).status, (await ada.api('POST', T + '/buy', { kind: 'base' })).status];
      ok('with any one of the link\'s address, the links\' ids, the key or the webhook\'s secret missing, nothing is sold', partial.every(s => s === 503) && seatless[0] === 200 && seatless[1] === 200, J([partial, seatless]));
    }

    /* ============================================ the main server ============================================ */
    const org = await open({ vars: { ORG: 'on', ORG_PLAN: 'paid', ORG_TRIALS_MAX: '100000', ORG_EMAILS_PER_DAY: '300000', ...SHOP }, limits: ROOMY });
    const { proto } = org.K;
    S.clock = () => org.now(); // the stand-in's days are the server's
    let skew = 0, teams = 0;
    // The clock is moved only once every alarm a change has just set (a second or two ahead) has run, as it would have
    // on Cloudflare long before the days the spec skips had passed; else it goes off later, by the moved clock, in the
    // middle of what is measured next (rulings-7, 15).
    const go = async ms => { await org.flush(); skew += ms; await org.skew(skew); };
    const to = async at => { await org.flush(); skew = at - Date.now(); await org.skew(skew); };
    const note = v => { if (v && v.token) secrets.add(v.token); return v; };
    // A team with its admin signed in on one device. `trial: false`: every trial place is taken, so it starts unpaid.
    const newTeam = async ({ trial = true, kind = 'web', email } = {}) => {
      const i = ++teams, admin = await org.person(email || `admin${i}@team${i}.example`, { kind });
      if (!trial) await org.set({ vars: { ORG_TRIALS_MAX: '0' } });
      note((await admin.signIn('start')).body); const made = await admin.startTeam({ email: admin.email });
      if (!trial) await org.set({ vars: { ORG_TRIALS_MAX: '100000' } });
      if (made.status !== 201) throw new Error('no team: ' + J(made.body));
      const b = made.body.billing;
      return { admin, tid: admin.tid, T: '/t/' + admin.tid, made: b, trialEnds: b.trialEnds, known: new Set(), read: new Map(), at: org.now() };
    };
    // A sign-in lasts 30 days, and this spec moves the clock by months: a device whose token has run out signs in again.
    const again = async (p, fn) => { let r = await fn(); if (r && r.status === 401) { note((await p.signIn('join')).body); r = await fn(); } return r; };
    const bill = async t => (await again(t.admin, () => t.admin.api('GET', t.T + '/billing'))).body; // the admin's look: it also asks Stripe for a payment whose event has not come
    const seen = async t => (await again(t.admin, () => t.admin.sync())).body.billing;               // what every sync carries: no asking
    const learn = (t, s) => { t.known.add(s.id); t.read.set(s.id, { status: s.status, until: s.until, qty: s.qty, paid: paidOf(S, s), free: freeOf(S, s) }); }; // the team has just asked Stripe about this one
    // The admin taps Buy: a ticket, then /org/buy, which sends the browser on to the Payment Link.
    const ticket = async (t, kind = 'base', who = t.admin) => {
      const res = await again(who, () => who.api('POST', t.T + '/buy', { kind })); if (res.status !== 200) return { res };
      const hop = await org.fetch(res.body.url, { ip: who.ip }), loc = hop.headers.get('location'), u = loc ? new URL(loc) : null;
      return { res, hop, url: u, ref: u ? u.searchParams.get('client_reference_id') : null, email: u ? u.searchParams.get('prefilled_email') : null, p: res.body.url };
    };
    // …and pays at Stripe: what the stand-in then holds, and the events Stripe would send.
    const pays = async (t, kind = 'base', o = {}) => { const k = await ticket(t, kind); if (!k.ref) throw new Error('no ticket: ' + J(k.res.body)); return { k, ...S.pay({ ref: k.ref, link: links[kind], kind, tid: t.tid, at: org.now(), ...o }) }; };
    // One event delivered; what the team has now been led to is noted for expected().
    const deliver = async (t, event) => {
      const r = await send(org, event), meta = S.meta.get(event.id), s = S.subs.get(meta.sub);
      if (r.status === 200 && s && s.counted && s.tid === t.tid) { learn(t, s); if (meta.undo) mark(S.invs.get(meta.undo.inv), meta.undo); }
      return r;
    };
    const all = async (t, events) => { const out = []; for (const e of events) out.push(await deliver(t, e)); return out; };
    const tick = async t => { await org.alarm({ team: t.tid }); await org.alarm({ team: t.tid }); await org.settle(); };
    const mailTo = (t, re) => org.mail.filter(m => m.to === t.admin.email && re.test(m.subject));
    const push = async (p, rid = 'booking:b' + rnd(3)) => { await again(p, () => p.sync()); return (await p.push(rid, { id: rid.split(':')[1], title: 'A shoot', date: '2027-01-10' })).result; };
    // The owner's tools: a request signed with the owner's key, as the owner's page signs it.
    const adminPost = note => org.fetch('/org/admin', { method: 'POST', body: note });
    const signed = (value, key = owner.privateKey, kid = 1, kind = 'org-admin') => codes.signNote(kind, key, kid, { at: org.now(), ...value });
    const owedList = async () => (await adminPost(await signed({ op: 'owed' }))).body.owed || []; // the owner's list: what was cancelled with money to give back, and what could not be cancelled
    const adminLook = async t => (await adminPost(await signed({ op: 'look', email: t.admin.email }))).body;
    const kinds = async () => Object.fromEntries(((await adminPost(await signed({ op: 'totals' }))).body.teams || []).map(r => [r.kind, r.n])); // the Meter's count of teams by state

    /* ===================================== the webhook's signature (§12.5) ===================================== */
    {
      // (each time is read off the server's clock at the moment it is used, and stands 4 seconds clear of the 5 minutes, so a slow machine changes no answer)
      const t = await newTeam(), p = await pays(t), raw = JSON.stringify(p.events[0]), now = () => sec(org.now()), calls0 = (await org.peek({ team: t.tid })).calls, stripe0 = S.calls.length;
      const wrong = [
        ['no header', await org.fetch('/org/stripe-webhook', { method: 'POST', body: raw })],
        ['another secret', await post(org, raw, sign(raw, 'whsec_' + rnd(16), now()))],
        ['a body changed after signing', await post(org, raw.replace(t.tid, 't_' + 'B'.repeat(22)), sign(raw, whsec, now()))],
        ['a signature 5 minutes and 4 seconds old', await post(org, raw, sign(raw, whsec, now() - 304))],
        ['a signature 5 minutes and 4 seconds ahead', await post(org, raw, sign(raw, whsec, now() + 304))],
        ['a v0 entry only', await post(org, raw, sign(raw, whsec, now()).replace(',v1=', ',v0='))],
        ['a time that is not the one signed', await post(org, raw, sign(raw, whsec, now()).replace(/^t=(\d+)/, (m, x) => 't=' + (Number(x) - 1)))],
        ['no time', await post(org, raw, sign(raw, whsec, now()).replace(/^t=\d+,/, ''))],
        ['a signature cut short', await post(org, raw, sign(raw, whsec, now()).slice(0, -2))],
        ['a signature over the object without its time', await post(org, raw, 't=' + now() + ',v1=' + crypto.createHmac('sha256', whsec).update(raw).digest('hex'))],
      ];
      const after = await org.peek({ team: t.tid });
      ok('an event is refused (401 unauthorised) without Stripe\'s signature, with another secret\'s, with a changed body, a changed or missing time, a `v0` entry, or a time more than 5 minutes from this clock', wrong.every(([, r]) => r.status === 401 && r.body.error === 'unauthorised'), wrong.filter(([, r]) => r.status !== 401).map(([n, r]) => n + ' ' + r.status).join(', '));
      ok('…before the team\'s object is called at all, before Stripe is asked anything, and the team is as it was', after.calls === calls0 && S.calls.length === stripe0 && (await seen(t)).state === 'trial');
      const edge = await post(org, raw, sign(raw, whsec, now() - 296)), st1 = await seen(t);
      ok('one signed 4 minutes 56 seconds ago is taken, and the team is paid', edge.status === 200 && edge.body.ok === true && st1.state === 'paid', J([edge.body, st1]));
      // While a secret is being changed Stripe signs with both: any one good `v1` is enough, wherever it stands.
      const r2 = JSON.stringify(p.events[1]), at2 = now(), old = sign(r2, 'whsec_' + rnd(16), at2), good = sign(r2, whsec, at2).split(',')[1];
      const rolled = await post(org, r2, old + ',' + good + ',v0=' + 'e'.repeat(64) + ',secret=whsec_****abcd,destination=we_' + rnd(6) + ',payload=a25aefc6');
      ok('with two `v1` signatures (a secret being changed) one good one is enough, and entries Stripe may add are ignored', rolled.status === 200 && rolled.body.ok === true, J(rolled.body));
      // (the server answers a body that is too long before it has read it, which can break the connection under the sender: that is a refusal too)
      const big = JSON.stringify({ ...p.events[2], pad: 'x'.repeat(1024 * 1024) }), events0 = (await org.peek({ team: t.tid })).count.events, tooBig = await postAlone(org, big, sign(big, whsec, now()));
      ok('a body over 1 MiB is refused before it is checked (413), and nothing of it is taken', (tooBig.cut || (tooBig.status === 413 && tooBig.body && tooBig.body.error === 'too-large')) && (await org.peek({ team: t.tid })).count.events === events0, J(tooBig));
      const thin = JSON.stringify({ id: 'evt_' + rnd(10), object: 'v2.core.event', type: 'v1.invoice.paid', related_object: { id: p.i.id } }), thinRes = await post(org, thin, sign(thin, whsec, now()));
      const other = JSON.stringify(S.ev('customer.created', { id: 'cus_' + rnd(8), object: 'customer' }, '')), otherRes = await post(org, other, sign(other, whsec, now()));
      ok('a signed event of a kind that is not listened for, or a "thin" one with no object, is answered 200 and left alone', thinRes.status === 200 && thinRes.body.ignored === 'shape' && otherRes.status === 200 && otherRes.body.ignored === 'type', J([thinRes.body, otherRes.body]));
    }

    /* =================================== buying: tickets and SEC-09 (§12.3) =================================== */
    let paidTeam;
    {
      const t = paidTeam = await newTeam(), start = await bill(t);
      ok('a new team is on its trial: 14 days from the server\'s clock, to 12:00 UTC on the day after the last of them, 10 seats, and its admin on the website may be shown a price', start.state === 'trial' && lands(start.trialEnds, org.now(), 14) && start.seats === 10 && start.members === 0 && start.invitations === 0 && start.sell === true && start.paidUntil === null && start.deleteOn === null, J(start));
      const k = await ticket(t), tk = (await org.peek({ team: t.tid })).count.tickets;
      const idPart = k.ref ? k.ref.slice(24) : '';
      ok('Buy gives the admin a ticket: /org/buy?p=<signed>, and /org/buy answers 302 to the base Payment Link', k.res.status === 200 && /^\/org\/buy\?p=v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(k.p) && k.hop.status === 302 && (k.url.origin + k.url.pathname) === urls.base && k.hop.headers.get('cache-control') === 'no-store', J([k.res.body, k.hop.status]));
      ok('…with client_reference_id = the team\'s id and the ticket\'s id, in characters Stripe keeps (letters, digits, - and _, at most 200), and the admin\'s address prefilled', k.ref.startsWith(t.tid) && /^[A-Za-z0-9_-]{16}$/.test(idPart) && /^[A-Za-z0-9_-]{1,200}$/.test(k.ref) && k.email === t.admin.email && tk >= 1, J([k.ref, k.email]));
      const ks = await ticket(t, 'seats');
      ok('Add seats is refused until the team is paid for (400, `base-first`), and a kind that is neither is a bad request', ks.res.status === 400 && ks.res.body.why === 'base-first' && (await t.admin.api('POST', t.T + '/buy', { kind: 'gold' })).status === 400 && (await t.admin.api('POST', t.T + '/buy', {})).status === 400, J(ks.res.body));
      // Who may not: a member, a stranger, a store app, nobody at all.
      const inv = await t.admin.invite('mel@member.example'), mel = await org.person('mel@member.example'); note((await mel.signIn('join')).body); await mel.join(t.tid, inv.mid, { email: mel.email }); await t.admin.admit(mel.req); await mel.joined();
      const stranger = await org.person('sly@stranger.example'); note((await stranger.signIn('start')).body);
      const byMember = await mel.api('POST', t.T + '/buy', { kind: 'base' }), byStranger = await stranger.api('POST', t.T + '/buy', { kind: 'base' }), byNobody = await org.fetch('/org' + t.T + '/buy', { method: 'POST', body: { kind: 'base' } });
      ok('a member, a stranger with the team\'s id and someone not signed in get no ticket (403, 403, 401)', byMember.status === 403 && byStranger.status === 403 && byNobody.status === 401, J([byMember.status, byStranger.status, byNobody.status]));
      const memberBill = await mel.api('GET', t.T + '/billing'), strangerBill = await stranger.api('GET', t.T + '/billing');
      ok('a member is told the state without Stripe\'s ids and is never shown a price; a stranger is told nothing', memberBill.status === 200 && memberBill.body.state === 'trial' && memberBill.body.sell === false && !('base' in memberBill.body) && !('seatSubs' in memberBill.body) && memberBill.body.members === 1 && strangerBill.status === 403, J([memberBill.body, strangerBill.status]));
      // A ticket is for one team, 10 minutes, and cannot be made up.
      const forged = k.p.replace(/\.[A-Za-z0-9_-]{43}$/, '.' + 'A'.repeat(43)), noP = await org.fetch('/org/buy'), bad = await org.fetch(forged), liveK = await t.admin.api('POST', t.T + '/buy', { kind: 'base' });
      const asLive = await org.fetch('/org/buy?p=' + (await mel.ticket()));
      ok('/org/buy with no ticket, one with a changed signature, or a socket ticket shows a plain page (404) and sends nobody anywhere', [noP, bad, asLive].every(r => r.status === 404 && /does not work/.test(String(r.body)) && !r.headers.get('location')), J([noP.status, bad.status, asLive.status]));
      await go(10 * MIN + 1e3); const late = await org.fetch(liveK.body.url), again = await org.fetch(k.p);
      ok('a ticket not used within 10 minutes has run out (410, a page that says nothing was charged), and so has one used before, as a way in', late.status === 410 && /Nothing was charged/.test(String(late.body)) && again.status === 410, J([late.status, again.status]));

      // SEC-09: a payment counts only with a ticket this team issued and saw used.
      const before = await seen(t);
      const noTicket = S.pay({ ref: t.tid + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false });
      const unused = (await t.admin.api('POST', t.T + '/buy', { kind: 'base' })).body.url, unusedId = JSON.parse(Buffer.from(unused.split('.')[1], 'base64url').toString()).id;
      const neverUsed = S.pay({ ref: t.tid + unusedId, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false });
      const noRef = S.pay({ ref: null, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false }), dotted = S.pay({ ref: t.tid + '.' + idPart, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false });
      const k2 = await ticket(t), otherLink = S.pay({ ref: k2.ref, link: links.other, kind: 'base', tid: t.tid, at: org.now(), counted: false });
      const wrongKind = S.pay({ ref: k2.ref, link: links.seats, kind: 'seats', tid: t.tid, at: org.now(), counted: false });
      const oneOff = S.pay({ ref: k2.ref, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false, mode: 'payment' }), open = S.pay({ ref: k2.ref, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false, complete: 'open' });
      const other = await newTeam(), ko = await ticket(other), crossed = S.pay({ ref: t.tid + ko.ref.slice(24), link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false });
      const foreign = S.pay({ ref: other.tid + k2.ref.slice(24), link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false }); // names the other team, with this team's ticket id
      const tries = [noTicket, neverUsed, noRef, dotted, otherLink, wrongKind, oneOff, open, crossed, foreign], res = [];
      for (const x of tries) res.push(...(await all(t, x.events)));
      const still = await bill(t), index = (await org.peek({ meter: 1 })).subs.map(r => r.id);
      ok('a payment with a made-up ticket, a ticket never taken to /org/buy, no reference, another team\'s ticket or another team\'s name, through another link or the wrong link, one that is no subscription, or a session not complete, counts for nothing, for this team or the other (SEC-09)', res.every(r => r.status === 200 && r.body.ok) && same(still, expected(S, t, org.now())) && still.state === 'trial' && (await bill(other)).state === 'trial' && !tries.some(x => index.includes(x.s.id)), J([res.filter(r => r.status !== 200).map(r => r.body), still.state]));
      ok('…each answered 200 so Stripe does not send it again, and the refusal is in the log by the team\'s id and no more', org.logs.some(l => l.message === 'org webhook no-ticket ' + t.tid) && same(before, still));

      // The 10 minutes bound only the step to /org/buy: someone slow at Stripe's page still pays for something.
      const k3 = await ticket(t); await go(11 * MIN);
      const slow = S.pay({ ref: k3.ref, link: links.base, kind: 'base', tid: t.tid, at: org.now() }), r1 = await deliver(t, slow.events[0]), paid = await bill(t);
      ok('a payment made 11 minutes after its ticket still counts: the team is paid until a year on, the day of payment', r1.status === 200 && r1.body.sub === 'base' && paid.state === 'paid' && paid.paidUntil === slow.s.until && paid.trialEnds === null && paid.base.sub === slow.s.id && paid.base.cancelAtEnd === false, J([r1.body, paid]));
      const second = S.pay({ ref: k3.ref, link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false }); await all(t, second.events);
      const afterSecond = await bill(t), ticketsLeft = (await org.peek({ team: t.tid })).count.tickets;
      const owedSecond = (await owedList()).find(r => r.sub === second.s.id);
      ok('…and a ticket pays for one thing: a second payment under it is not counted; it pays for nothing, so its subscription is cancelled at once and what it took is on the owner\'s list to refund (review C17)', afterSecond.paidUntil === slow.s.until && afterSecond.base.sub === slow.s.id && !(await org.peek({ meter: 1 })).subs.some(r => r.id === second.s.id) && ticketsLeft >= 1 && second.s.status === 'canceled' && slow.s.status === 'active' && !!owedSecond && owedSecond.tid === t.tid && owedSecond.why === 'no-ticket' && owedSecond.amount === 100000 && owedSecond.currency === 'usd', J([second.s.status, owedSecond]));
      const meterRow = (await org.peek({ meter: 1 })).subs.find(r => r.id === slow.s.id), trialRow = (await org.peek({ meter: 1 })).trials.find(r => r.tid === t.tid);
      ok('the Meter notes which team the subscription belongs to, and the trial\'s place is freed the day the team pays (decision 21)', !!meterRow && meterRow.tid === t.tid && meterRow.kind === 'base' && !!trialRow && trialRow.ends <= org.now() + 1e3, J([meterRow, trialRow && trialRow.ends - org.now()]));
      const twice = await t.admin.api('POST', t.T + '/buy', { kind: 'base' });
      ok('a team that is paid for is given no second base ticket (400, `paid`)', twice.status === 400 && twice.body.why === 'paid', J(twice.body));
      // A subscription set to stop with its period is paid until then, and the next one may be bought meanwhile.
      const tc = await newTeam(), pc = await pays(tc); await all(tc, pc.events);
      await deliver(tc, S.atEnd(pc.s).events[0]); const ending = await bill(tc), next = await ticket(tc);
      { // the admin activity log (B2, idea 9; spec 220): the server notes payments as events of its own, with no content
        const evs = ((await tc.admin.api('GET', tc.T + '/activity')).body.entries || []).map(e => e.ev).filter(Boolean);
        ok('the activity log notes the payment (trial → paid, paid until) and the subscription set to end with its period, as the server\'s own events', evs.some(e => e.k === 'bill' && e.state && e.state[0] === 'trial' && e.state[1] === 'paid' && e.paid > org.now()) && evs.some(e => e.k === 'bill' && e.cancel === true), J(evs));
      }
      pc.s.atEnd = false; pc.s.cancelAt = pc.s.until; await deliver(tc, S.ev('customer.subscription.updated', S.out.subOut(pc.s), pc.s.id)); const dated = await bill(tc);
      pc.s.cancelAt = pc.s.until + 60 * DAY; await deliver(tc, S.ev('customer.subscription.updated', S.out.subOut(pc.s), pc.s.id)); const far = await bill(tc), farBuy = await tc.admin.api('POST', tc.T + '/buy', { kind: 'base' });
      ok('a `cancel_at` day later than the period\'s end is not an end with the period: the subscription renews once more first, so no second base is sold beside it (400, `paid`) (review C12)', far.state === 'paid' && !!far.base && far.base.cancelAtEnd === false && farBuy.status === 400 && farBuy.body.why === 'paid', J([far.base, farBuy.body]));
      pc.s.cancelAt = null; await deliver(tc, S.ev('customer.subscription.updated', S.out.subOut(pc.s), pc.s.id)); const kept = await bill(tc), notNow = await tc.admin.api('POST', tc.T + '/buy', { kind: 'base' });
      ok('a subscription set to end with its period (Stripe\'s `cancel_at_period_end`, or a `cancel_at` day) stays paid until then; the admin is told so and may buy the next one; when it runs on again, that is told too, and there is no second ticket', ending.state === 'paid' && ending.base.cancelAtEnd === true && next.res.status === 200 && !!next.ref && dated.base.cancelAtEnd === true && kept.base.cancelAtEnd === false && kept.state === 'paid' && notNow.status === 400 && notNow.body.why === 'paid', J([ending.base, next.res.body, dated.base, kept.base, notNow.body]));
      // The Meter's brakes are for teams that have not paid, so it is told a team's state the moment it changes, also
      // when no device has asked anything since the team last reported (here: a cancellation Stripe tells of).
      await tick(tc); const kinds0 = await kinds(); await deliver(tc, S.end(pc.s, 'canceled', org.now()).events[0]);
      let kinds1 = await kinds(); for (let i = 0; i < 30 && kinds1.paid !== kinds0.paid - 1; i++) { await sleep(100); kinds1 = await kinds(); }
      ok('the Meter is told a team\'s new state when it changes: one paid team fewer, one more on its trial', kinds1.paid === kinds0.paid - 1 && kinds1.trial === (kinds0.trial || 0) + 1, J([kinds0, kinds1]));
      // 48 hours after a ticket's use it counts for nothing.
      const t2 = await newTeam(), k4 = await ticket(t2); await go(48 * HOUR + MIN);
      const tooLate = S.pay({ ref: k4.ref, link: links.base, kind: 'base', tid: t2.tid, at: org.now(), counted: false }); await all(t2, tooLate.events);
      ok('a session made more than 48 hours after its ticket was used is not counted', (await bill(t2)).state === 'trial');
      const t5 = await newTeam(), k5 = await ticket(t5), reload = await org.fetch(k5.p), sameRef = reload.headers.get('location') ? new URL(reload.headers.get('location')).searchParams.get('client_reference_id') : null;
      const p5 = S.pay({ ref: k5.ref, link: links.base, kind: 'base', tid: t5.tid, at: org.now() }); await deliver(t5, p5.events[0]); const reuse = await org.fetch(k5.p);
      ok('/org/buy opened twice within the 10 minutes leads to the same payment; once a payment under that ticket has been taken it sends nobody on to Stripe again (a page: "This payment is done."), so nobody pays twice under it', reload.status === 302 && sameRef === k5.ref && reuse.status === 409 && !reuse.headers.get('location') && /<h1>This payment is done\.<\/h1>/.test(String(reuse.body)) && (await bill(t5)).state === 'paid', J([reload.status, sameRef === k5.ref, reuse.status, String(reuse.body).slice(0, 300)]));
      // The admin's own device syncs all day, and those syncs are never refused; nor are its billing look and its Buy,
      // however much of its share of the day the syncs have used: paying is how a team is put right.
      { const t6 = await newTeam(); await org.set({ limits: { requestsDay: 40 } });
        const syncs = []; for (let i = 0; i < 14; i++) syncs.push((await t6.admin.sync()).status);
        const look = await t6.admin.api('GET', t6.T + '/billing'), buy = await t6.admin.api('POST', t6.T + '/buy', { kind: 'base' }), other = await t6.admin.api('GET', t6.T + '/joins');
        await org.set({ limits: { requestsDay: null } });
        ok('an admin whose syncs have used its share of the day (here 10 of 40) may still look at billing and buy; its other requests wait for tomorrow (`busy-day`)', syncs.every(s => s === 200) && look.status === 200 && buy.status === 200 && !!buy.body.url && other.status === 429 && other.body.error === 'busy-day', J([syncs, look.status, look.body.error, buy.status, buy.body.error, other.status])); }
      paidTeam.sub = slow.s; paidTeam.mel = mel;
    }

    /* ============================ store apps: nothing to buy, nothing about buying (§12.9) ============================ */
    {
      await org.set({ vars: { ORG_APPS: 'on' } }); // so a Play device can be an admin at all
      const out = [];
      for (const kind of ['play', 'ios']) {
        const t = await newTeam({ kind }), b = await bill(t), buy = await t.admin.api('POST', t.T + '/buy', { kind: 'base' }), seats = await t.admin.api('POST', t.T + '/buy', { kind: 'seats' });
        out.push(buy.status === 403 && buy.body.error === 'apps' && seats.status === 403 && seats.body.error === 'apps' && b.sell === false && b.state === 'trial' && !('base' in b) && !('seatSubs' in b) && (await org.peek({ team: t.tid })).count.tickets === 0);
        const pulled = (await t.admin.sync()).body.billing; // (rulings-7, 1 and 2) the start's answer and a pull say the same
        out.push(t.made.sell === false && !('seatSubs' in t.made) && pulled.sell === false && !('seatSubs' in pulled));
      }
      // The same admin with a second device in a store app, on a paid team: every road billing reaches that device by
      // (a pull, GET billing, `hello`, a `bill` frame) gives it the same, with no Stripe id and nothing for sale; on the
      // website the admin's pull alone says what is for sale, and the `bill` frame too (rulings-7, 1 and 2).
      const sp = await newTeam(), spPay = await pays(sp); await all(sp, spPay.events);
      const ap = await org.person(sp.admin.email, { kind: 'play' }); note((await ap.signIn('join')).body); await ap.join(sp.tid, sp.admin.mid);
      await sp.admin.post('admit', { mid: sp.admin.mid, device: { did: ap.did, sign: ap.dev.pub.sign, dh: ap.dev.pub.dh }, via: 'admin', req: ap.req }); await sp.admin.supply(); await ap.joined();
      const apSock = await ap.live(), apHello = await apSock.wait('hello'), webSock = await sp.admin.live(), webHello = await webSock.wait('hello'), a0 = apSock.frames.length, w0 = webSock.frames.length;
      const apPull = (await ap.sync()).body.billing, apLook = (await ap.api('GET', sp.T + '/billing')).body, webPull = (await sp.admin.sync()).body.billing;
      await all(sp, S.atEnd(spPay.s).events); const apBill = await apSock.wait('bill', 3000, a0), webBill = await webSock.wait('bill', 3000, w0); apSock.close(); webSock.close();
      const onApp = [apPull, apLook, apHello && apHello.billing, apBill && apBill.billing], ids = /sub_|cus_|in_|pi_|ch_|cs_|price_/;
      out.push(onApp.every(b => !!b && b.state === 'paid' && b.sell === false && !('base' in b) && !('seatSubs' in b)) && !ids.test(JSON.stringify(onApp)));
      out.push(webPull.sell === true && webPull.base.sub === spPay.s.id && webHello.billing.sell === true && !!webBill && webBill.billing.sell === true && webBill.billing.base.cancelAtEnd === true);
      // The same device, admitted on the website, signs in again from the Play app (its keys are kept, §12.9: Chrome on a
      // phone that once opened the Play app counts as it): every road now gives it the store app's view, its socket too.
      sp.admin.kind = 'play'; note((await sp.admin.signIn('join')).body);
      const reSock = await sp.admin.live(), reHello = await reSock.wait('hello'), r0 = reSock.frames.length;
      const rePull = (await sp.admin.sync()).body.billing, reLook = (await sp.admin.api('GET', sp.T + '/billing')).body;
      spPay.s.atEnd = false; await deliver(sp, S.ev('customer.subscription.updated', S.out.subOut(spPay.s), spPay.s.id)); const reBill = await reSock.wait('bill', 3000, r0); reSock.close();
      const onRe = [rePull, reLook, reHello && reHello.billing, reBill && reBill.billing];
      const reOk = onRe.every(b => !!b && b.state === 'paid' && b.sell === false && !('base' in b) && !('seatSubs' in b)) && !ids.test(JSON.stringify(onRe));
      // …and back on the website, the same device's socket is the website's again: `sell` and the ids come back.
      sp.admin.kind = 'web'; note((await sp.admin.signIn('join')).body);
      const backSock = await sp.admin.live(), backHello = await backSock.wait('hello'), k0 = backSock.frames.length;
      await all(sp, S.atEnd(spPay.s).events); const backBill = await backSock.wait('bill', 3000, k0); backSock.close();
      const backOk = !!backHello && backHello.billing.sell === true && backHello.billing.base.sub === spPay.s.id && !!backBill && backBill.billing.sell === true && backBill.billing.base.cancelAtEnd === true;
      ok('a device admitted on the website that signs in again from a store app gets the store app\'s view on every road, `hello` and the `bill` frame too: no Stripe id, nothing for sale; back on the website, the website\'s again (review of X2)', reOk && backOk, J([onRe, backHello && backHello.billing, backBill && backBill.billing]));
      await org.set({ vars: { ORG_APPS: 'join' } });
      ok('an admin in the Google Play or iPhone app gets no ticket (403 `apps`), and their billing answer says nothing is for sale there and carries no Stripe id', out[0] && out[2], J(out));
      ok('…and so does every other road billing reaches a store-app admin\'s device by: the start\'s answer, a pull, `hello` and the `bill` frame, also on a paid team; on the website the admin\'s pull alone, `hello` and the `bill` frame say what is for sale (rulings-7, 1 and 2)', out.every(Boolean), J(out));
      // A paid team's admin on a store-app device: the state, and still no id and nothing to buy.
      const t = paidTeam, inv = await t.admin.invite('pho@member.example'), pho = await org.person('pho@member.example', { kind: 'ios' }); note((await pho.signIn('join')).body); await pho.join(t.tid, inv.mid, { email: pho.email }); await t.admin.admit(pho.req); await pho.joined();
      const b = (await pho.api('GET', t.T + '/billing')).body;
      ok('a member of a paid team in a store app is told it is paid, and nothing else about buying', b.state === 'paid' && b.sell === false && !('base' in b) && b.members === 2, J(b));
    }

    /* ======================================== extra seats (§12.4) ======================================== */
    {
      // Seats: a seat payment undone removes those seats, and no more.
      const t3 = paidTeam, q = await pays(t3, 'seats', { qty: 4 }); await all(t3, q.events); const s1 = await bill(t3);
      const q2 = await pays(t3, 'seats', { qty: 2 }); await all(t3, q2.events); const s2 = await bill(t3);
      ok('extra seats are added the moment the webhook says so: each purchase a subscription of its own, the admin told each one\'s seats and day', s1.seats === 14 && s2.seats === 16 && s2.seatSubs.length === 2 && s2.seatSubs.some(x => x.sub === q.s.id && x.qty === 4 && x.until === q.s.until) && s2.state === 'paid', J(s2));
      await deliver(t3, S.refund(q.i).events[0]); const s3 = await bill(t3);
      ok('a seat payment refunded in full removes those seats and leaves the team paid', s3.seats === 12 && s3.state === 'paid' && s3.seatSubs.length === 1, J(s3));
      await deliver(t3, S.setQty(q2.s, 500).events[0]); const capped = (await bill(t3)).seats; await deliver(t3, S.setQty(q2.s, 2).events[0]);
      ok('a seat subscription\'s number is Stripe\'s, read back when it changes, and extra seats stop at 200', capped === 210 && (await bill(t3)).seats === 12, String(capped));
      const quota = (await adminLook(t3)).team.quota;
      ok('a paid team\'s quotas are the paid ones: 25 GiB of files and 2 GiB more for each extra seat, 500 MiB of text, 100,000 requests a day', quota.files === proto.QUOTA.paid.files + 2 * proto.QUOTA.paid.filesPerExtraSeat && quota.text === proto.QUOTA.paid.text && quota.requestsDay === 100000, J(quota));
    }
    {
      // Seats past the most a team counts (200; here 5) are never sold to it: Add seats is refused at the cap, and a
      // purchase that would take it past (the Payment Link lets the buyer choose how many) pays for nothing, whether its
      // event comes or the admin's look finds it: cancelled at once, and what it took on the owner's list.
      const t = await newTeam(), p = await pays(t); await all(t, p.events); await org.set({ limits: { extraSeatsMax: 5 } });
      const q1 = await pays(t, 'seats', { qty: 3 }); await all(t, q1.events); const b1 = await bill(t);
      const q2 = await pays(t, 'seats', { qty: 3, counted: false }), r2 = await all(t, q2.events), b2 = await bill(t), e2 = same(b2, expected(S, t, org.now()));
      const q3 = await pays(t, 'seats', { qty: 4, counted: false }); await go(6 * MIN); const b3 = await bill(t); await org.settle(); // its events lost: the admin's look asks Stripe
      const owedQ = (await owedList()).filter(r => r.tid === t.tid);
      const q4 = await pays(t, 'seats', { qty: 2 }); await all(t, q4.events); const b4 = await bill(t), full = await t.admin.api('POST', t.T + '/buy', { kind: 'seats' });
      await org.set({ limits: { extraSeatsMax: null } }); const more = await t.admin.api('POST', t.T + '/buy', { kind: 'seats' });
      ok('a seat purchase that would take a team past the extra seats it counts (200; here 5) pays for nothing: its event is answered 200 `seats-max`, its subscription cancelled at once and what it took on the owner\'s list; the team\'s seats are as they were', b1.seats === 13 && r2.every(r => r.status === 200) && r2[0].body.ignored === 'seats-max' && q2.s.status === 'canceled' && b2.seats === 13 && e2 && owedQ.some(r => r.sub === q2.s.id && r.why === 'seats-max' && r.amount === 30000) && org.logs.some(l => l.message === 'org webhook seats-max ' + t.tid), J([b1.seats, r2.map(r => r.body), q2.s.status, b2.seats, e2, owedQ.map(r => [r.sub === q2.s.id, r.why, r.amount])]));
      ok('…and so does one whose events were lost, found by the admin\'s look', q3.s.status === 'canceled' && b3.seats === 13 && owedQ.some(r => r.sub === q3.s.id && r.why === 'seats-max' && r.amount === 40000), J([q3.s.status, b3.seats]));
      ok('…a purchase that fits is counted, and once the team counts all it may, Add seats is refused (400, `seats-max`) until it has room again', b4.seats === 15 && q4.s.status === 'active' && full.status === 400 && full.body.why === 'seats-max' && more.status === 200, J([b4.seats, full.status, full.body, more.status]));
    }

    /* ================= what an event says is never believed: Stripe is asked (§12.5) ================= */
    {
      const t = await newTeam({ trial: false }), p = await pays(t); await all(t, p.events);
      const lie = S.ev('customer.subscription.deleted', { ...S.out.subOut(p.s), status: 'canceled', ended_at: sec(org.now()) }, p.s.id), r = await deliver(t, lie), b1 = await seen(t);
      ok('an event that says a subscription is cancelled while Stripe shows it active leaves the team paid', r.status === 200 && b1.state === 'paid' && b1.paidUntil === p.s.until, J(b1));
      S.end(p.s, 'canceled', org.now() - 3 * DAY); const truth = S.ev('invoice.paid', S.out.invOut(p.i), p.s.id); await deliver(t, truth); const b2 = await bill(t);
      ok('…and one that says an invoice was paid, when Stripe shows the subscription ended 3 days ago, turns the team read-only from that day, to be deleted 183 days after it', b2.state === 'readonly' && b2.readonlySince === p.s.ended && b2.deleteOn === noon(p.s.ended + 183 * DAY) && b2.paidUntil === null && !('base' in b2), J(b2));
      const again = await pays(t), rr = await all(t, again.events), b3 = await bill(t);
      ok('paying again at any time before deletion makes a read-only team editable again (decision 3)', rr.every(x => x.status === 200) && b3.state === 'paid' && b3.readonlySince === null && b3.deleteOn === null && b3.base.sub === again.s.id && (await push(t.admin)).ok === true, J(b3));
      // Stripe cannot be asked: nothing is stored, the answer is an error, and Stripe's next try does the work.
      const t2 = await newTeam(), p2 = await pays(t2); S.down = 500;
      const failed = await deliver(t2, p2.events[0]), failed2 = await deliver(t2, p2.events[2]), mid = await seen(t2), kept = (await org.peek({ team: t2.tid })).count.events;
      S.down = 0; const retried = await deliver(t2, p2.events[0]), done = await seen(t2);
      ok('while Stripe does not answer an event is answered 500 and not stored, so Stripe sends it again; the next try is taken', failed.status === 500 && failed2.status === 500 && mid.state === 'trial' && kept === 0 && retried.status === 200 && done.state === 'paid' && (await org.peek({ team: t2.tid })).count.events === 1, J([failed.status, failed2.status, mid.state, kept, retried.body]));
      // Stripe answers for the session and then not for the subscription: nothing of the half is kept, the ticket is
      // still good for the event's next coming, and after that it is spent like any other.
      const t3 = await newTeam(), p3 = await pays(t3); S.down = 500; S.downFor = /^subscriptions/;
      const half = await deliver(t3, p3.events[0]), halfState = await seen(t3), halfIndex = (await org.peek({ team: t3.tid })).count.events; S.down = 0; S.downFor = null;
      const whole = await deliver(t3, p3.events[0]), wholeState = await seen(t3);
      const extra = S.pay({ ref: p3.k.ref, link: links.base, kind: 'base', tid: t3.tid, at: org.now(), counted: false }); await all(t3, extra.events);
      ok('if Stripe answers for the Checkout Session and not for its subscription, nothing is kept and the ticket is still good when the event comes again; then it is spent, once', half.status === 500 && halfState.state === 'trial' && halfIndex === 0 && whole.status === 200 && whole.body.sub === 'base' && wholeState.state === 'paid' && wholeState.paidUntil === p3.s.until && same(await bill(t3), expected(S, t3, org.now())) && !(await org.peek({ meter: 1 })).subs.some(r => r.id === extra.s.id), J([half.status, halfState.state, whole.body, wholeState.state]));
      const t4 = await newTeam(), p4 = await pays(t4); p4.s.erased = true; const unseen = await deliver(t4, p4.events[0]), unseenState = await seen(t4); p4.s.erased = false;
      const shown4 = await deliver(t4, p4.events[0]), shownState = await seen(t4);
      ok('…and the same when Stripe shows the session and nothing yet of its subscription (404): nothing is kept, and when the event comes again its ticket is still good', unseen.status === 500 && unseenState.state === 'trial' && shown4.status === 200 && shown4.body.sub === 'base' && shownState.state === 'paid', J([unseen.status, unseen.body, shown4.body, shownState.state]));
      S.key = 'another'; const refusedKey = await deliver(t2, p2.events[1]); S.key = apiKey;
      ok('…the same when Stripe refuses the key (500), and what was logged names neither the key nor a subscription', refusedKey.status === 500 && org.logs.some(l => l.message === 'org stripe 401 subscriptions') && org.logs.some(l => l.message === 'org stripe 500 checkout'), J(org.logs.filter(l => /stripe/.test(l.message)).slice(-3)));
      // A subscription Stripe shows nothing of (a 404) is not thereby over: that is also what a key of another account or mode is shown.
      p2.s.erased = true; const logs404 = org.logs.length; await deliver(t2, S.ev('customer.subscription.updated', S.out.subOut(p2.s), p2.s.id)); const erased = await seen(t2), look404 = (await adminLook(t2)).team.subs[0];
      p2.s.erased = false; await deliver(t2, S.ev('customer.subscription.updated', S.out.subOut(p2.s), p2.s.id)); const shown = (await adminLook(t2)).team.subs[0];
      ok('a subscription that Stripe shows nothing of (404) is not thereby over: the team stays as Stripe last showed it, the log says so and the owner\'s look says since when; once Stripe shows it again that is forgotten', erased.state === 'paid' && erased.paidUntil === p2.s.until && Math.abs(look404.missing - org.now()) < MIN && look404.status === 'active' && org.logs.slice(logs404).some(l => l.message === 'org stripe 404 subscriptions') && !('missing' in shown) && shown.status === 'active', J([erased, look404, shown]));
    }

    /* ============================ events that never come: Stripe is asked anyway ============================ */
    {
      // No event at all after a payment: the admin's look, or the alarm five minutes after the ticket's use.
      const t = await newTeam(), p = await pays(t), unseen = await seen(t), looked = await bill(t);
      ok('with every event of a payment lost, the admin\'s next look at billing asks Stripe and finds it', unseen.state === 'trial' && looked.state === 'paid' && looked.paidUntil === p.s.until, J([unseen.state, looked]));
      const t2 = await newTeam(), p2 = await pays(t2), set = (await org.peek({ team: t2.tid })).alarm - Date.now(); await go(5 * MIN + 2e3); await org.alarm({ team: t2.tid }); const byAlarm = await seen(t2);
      ok('…and if nobody looks, the team\'s own alarm (set for it when the ticket was used) asks five minutes later', set > 4 * MIN && set <= 5 * MIN + 2e3 && byAlarm.state === 'paid' && byAlarm.paidUntil === p2.s.until, J([set, byAlarm]));
      // More than a hundred other sales through the same link since: the lookup reads on (Stripe lists 100 at a time).
      const t3 = await newTeam(), p3 = await pays(t3); for (let i = 0; i < 130; i++) S.pay({ ref: 't_' + crypto.randomBytes(18).toString('base64url').slice(0, 22) + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: 'none', at: org.now(), counted: false });
      const far = await bill(t3);
      ok('…also when 130 other sales came through the link after it', far.state === 'paid' && far.paidUntil === p3.s.until, J(far.state));
      // A cancellation whose event is lost: found a day later; a renewal whose event is lost: found an hour after the period's end.
      const sock = await t.admin.live(), sock2 = await t2.admin.live(); await sock.wait('hello'); await sock2.wait('hello');
      S.end(p.s, 'canceled', org.now()); await go(23 * HOUR); await org.alarm({ team: t.tid }); const notYet = await seen(t);
      const asked0 = S.calls.length, f0 = sock.frames.length, g0 = sock2.frames.length; await go(HOUR + 2 * MIN); await org.alarm({ team: t.tid }); await org.alarm({ team: t2.tid });
      const frame = await sock.wait('bill', 3000, f0), quiet = await sock2.wait('bill', 800, g0), found = await seen(t), askedFor = S.calls.slice(asked0).map(c => c.path);
      ok('a cancellation whose event never comes is found within a day: the alarm asks Stripe about every subscription once a day', notYet.state === 'paid' && found.state === 'trial' && found.paidUntil === null && askedFor.includes('subscriptions/' + p.s.id) && askedFor.includes('subscriptions/' + p2.s.id), J([notYet.state, found, askedFor]));
      ok('…the team\'s open devices are told at once (a `bill` frame, each as its own device is shown billing: here the admin\'s on the website, so with `sell`); a daily look that finds nothing new tells nobody', !!frame && frame.billing.state === 'trial' && !('base' in frame.billing) && frame.billing.sell === true && quiet === null && (await seen(t2)).state === 'paid', J([frame, quiet]));
      sock.close(); sock2.close();
      const te = await newTeam(), pe = await pays(te); await all(te, pe.events); const kept0 = (await org.peek({ team: te.tid })).count.events;
      await go(29 * DAY); await org.alarm({ team: te.tid }); const kept29 = (await org.peek({ team: te.tid })).count.events, heard = await deliver(te, pe.events[0]);
      await go(2 * DAY); await org.alarm({ team: te.tid }); const kept31 = (await org.peek({ team: te.tid })).count.events, fresh = await deliver(te, pe.events[0]);
      ok('Stripe\'s event ids are kept 30 days, and no longer', kept0 === 3 && kept29 === 3 && heard.body.again === true && kept31 === 0 && fresh.status === 200 && !fresh.body.again && (await seen(te)).state === 'paid', J([kept0, kept29, kept31, heard.body, fresh.body]));
      const alarmAt = (await org.peek({ team: t2.tid })).alarm, wait = alarmAt - Date.now();
      ok('a paid team\'s alarm is set for the next time Stripe is to be asked, within a day', wait > 0 && wait <= DAY + 2 * MIN, String(wait));
      // Stripe cannot be asked at the daily look: an hour later, not sooner, and the team is as it was meanwhile.
      await go(DAY + 2 * MIN); S.down = 503; await org.alarm({ team: t2.tid }); const retry = (await org.peek({ team: t2.tid })).alarm - Date.now(), c1 = S.calls.length;
      await go(30 * MIN); await org.alarm({ team: t2.tid }); const early = S.calls.length - c1, meanwhile = (await seen(t2)).state; S.down = 0;
      await go(33 * MIN); await org.alarm({ team: t2.tid }); const later = S.calls.slice(c1).map(c => c.path);
      ok('when Stripe does not answer the daily look, the team stays as it is and the alarm asks again an hour later, not before', retry > 55 * MIN && retry <= HOUR + 2 * MIN && early === 0 && meanwhile === 'paid' && later.includes('subscriptions/' + p2.s.id), J([retry, early, meanwhile, later]));
    }

    /* =========================== refunds and disputes, by the day (§12.5) =========================== */
    {
      // A trial team: paid on day 2, refunded on day 5 → its trial runs on to its own end; then read-only.
      const t = await newTeam(), ends = t.trialEnds; await go(2 * DAY); const p = await pays(t); await all(t, p.events);
      await go(3 * DAY); const part = await deliver(t, S.refund(p.i, { part: true }).events[0]), b0 = await bill(t);
      ok('a part refund changes nothing', part.status === 200 && part.body.ignored === 'part-refund' && b0.state === 'paid', J([part.body, b0.state]));
      await deliver(t, S.refund(p.i).events[0]); const b1 = await bill(t);
      ok('a base payment refunded in full inside the trial\'s 14 days puts the team back on its trial, which runs on to its own end', b1.state === 'trial' && b1.trialEnds === ends && b1.paidUntil === null && (await push(t.admin)).ok === true, J(b1));
      await to(ends + MIN); await tick(t); const b2 = await bill(t);
      ok('…and at that end the team is read-only, though Stripe still shows the refunded subscription as active', b2.state === 'readonly' && b2.readonlySince === ends && b2.deleteOn === noon(ends + 183 * DAY) && p.s.status === 'active', J(b2));
      // After the trial: a dispute undoes the payment, winning it puts it back, a second dispute lost keeps it undone.
      const t2 = await newTeam(); await go(15 * DAY); const p2 = await pays(t2); await all(t2, p2.events);
      const d = S.dispute(p2.i); await deliver(t2, d.events[0]); const b3 = await bill(t2), stopped = org.now();
      ok('a dispute on the base payment after the trial turns the team read-only from that day; writes are refused', b3.state === 'readonly' && Math.abs(b3.readonlySince - stopped) < MIN && b3.deleteOn === noon(b3.readonlySince + 183 * DAY) && (await push(t2.admin)).error === 'read-only', J(b3));
      await deliver(t2, S.close(p2.i, d.d, 'won').events[0]); const b4 = await bill(t2);
      ok('the dispute closed as won puts back what it undid: paid until the same day, editable, no deletion day', b4.state === 'paid' && b4.paidUntil === p2.s.until && b4.deleteOn === null && (await push(t2.admin)).ok === true, J(b4));
      const late = { ...d.events[0], id: 'evt_again' + rnd(8) }; S.meta.set(late.id, S.meta.get(d.events[0].id)); const lateRes = await deliver(t2, late), b5 = await bill(t2);
      ok('…and that dispute\'s "created" arriving again after it closed, as a new event, undoes nothing', lateRes.status === 200 && !lateRes.body.again && b5.state === 'paid', J([lateRes.body, b5.state]));
      // An inquiry is not a dispute: the bank asks, no money moves, and the team is not touched, on any day of it.
      const mails0 = org.mail.filter(m => m.to === t2.admin.email).length, marks0 = (await adminLook(t2)).team.undone, q = S.dispute(p2.i, 'warning_needs_response'), days = [];
      for (const e of [q.events[0], S.disputeEv('charge.dispute.updated', p2.i, q.d, 'warning_under_review'), S.disputeEv('charge.dispute.updated', p2.i, q.d, 'warning_under_review'), S.close(p2.i, q.d, 'warning_closed').events[0]]) {
        const calls0 = S.calls.length, r = await deliver(t2, e), asked = S.calls.length - calls0; await go(DAY); await tick(t2); const b = await seen(t2);
        days.push(r.status === 200 && r.body.ok === true && r.body.ignored === 'no-dispute' && asked === 0 && b.state === 'paid' && b.deleteOn === null && b.paidUntil === p2.s.until && (await push(t2.admin)).ok === true);
      }
      ok('an inquiry opened, answered and closed (Stripe\'s `warning_` statuses) changes nothing on any day of it: the team stays paid and editable, no mark is kept, Stripe is asked nothing, no email goes', days.length === 4 && days.every(Boolean) && (await adminLook(t2)).team.undone === marks0 && org.mail.filter(m => m.to === t2.admin.email).length === mails0, J([days, marks0]));
      // An inquiry that becomes a dispute: the same dispute comes again, no longer a warning, when the money is taken back.
      const e1 = S.dispute(p2.i, 'warning_needs_response'); await deliver(t2, e1.events[0]); const asking = (await seen(t2)).state;
      await deliver(t2, S.disputeEv('charge.dispute.funds_withdrawn', p2.i, e1.d, 'needs_response')); const taken = await bill(t2), takenAt = org.now();
      await deliver(t2, S.close(p2.i, e1.d, 'won').events[0]); const back = (await bill(t2)).state;
      const e2 = S.dispute(p2.i, 'warning_needs_response'); await deliver(t2, e2.events[0]); await deliver(t2, S.disputeEv('charge.dispute.updated', p2.i, e2.d, 'needs_response')); const taken2 = (await seen(t2)).state;
      await deliver(t2, e2.events[0]); await deliver(t2, S.close(p2.i, e2.d, 'won').events[0]); await deliver(t2, S.disputeEv('charge.dispute.updated', p2.i, e2.d, 'under_review')); const back2 = (await bill(t2)).state;
      const e3 = S.dispute(p2.i); await deliver(t2, S.disputeEv('charge.dispute.updated', p2.i, e3.d, 'under_review')); const taken3 = (await seen(t2)).state; await deliver(t2, S.close(p2.i, e3.d, 'won').events[0]); const back3 = (await bill(t2)).state;
      ok('a dispute first heard of when it is already under review (its earlier events lost) is a dispute all the same', taken3 === 'readonly' && back3 === 'paid', J([taken3, back3]));
      ok('an inquiry that becomes a dispute turns the team as a dispute does, by whichever event says so first (`charge.dispute.funds_withdrawn` or `charge.dispute.updated`, no longer a warning); won, it is paid again, and its older events arriving late change nothing', asking === 'paid' && taken.state === 'readonly' && Math.abs(taken.readonlySince - takenAt) < MIN && taken.deleteOn === noon(taken.readonlySince + 183 * DAY) && back === 'paid' && taken2 === 'readonly' && back2 === 'paid', J([asking, taken, back, taken2, back2]));
      const d2 = S.dispute(p2.i); await deliver(t2, S.close(p2.i, d2.d, 'lost').events[0]); const b6a = (await seen(t2)).state; await deliver(t2, d2.events[0]); const b6 = await bill(t2);
      ok('a dispute lost undoes the payment by its "closed" alone (its "created" never came), and keeps it undone when that comes after', b6a === 'readonly' && b6.state === 'readonly', J([b6a, b6.state]));
      // A late win: the bank gives the money back after all. The payment counts again from that event, for good.
      await go(3 * DAY); await deliver(t2, S.disputeEv('charge.dispute.funds_reinstated', p2.i, d2.d, 'won')); const b7 = await bill(t2);
      const stale = [S.close(p2.i, d2.d, 'lost').events[0], S.disputeEv('charge.dispute.updated', p2.i, d2.d, 'needs_response'), S.disputeEv('charge.dispute.funds_withdrawn', p2.i, d2.d, 'under_review')], heard = await all(t2, stale), b8 = await bill(t2);
      ok('a dispute that was lost and is won after all (a late win) makes the team paid again from that event: editable, until the same day, no deletion day', b7.state === 'paid' && b7.paidUntil === p2.s.until && b7.readonlySince === null && b7.deleteOn === null && (await push(t2.admin)).ok === true, J(b7));
      ok('…and it stays won: its "lost" and the events of its open days arriving again, as new events, change nothing', heard.every(r => r.status === 200 && r.body.ok === true && !r.body.again) && b8.state === 'paid' && b8.deleteOn === null, J([heard.map(r => r.body), b8.state]));
      const d3 = S.dispute(p2.i); await deliver(t2, S.close(p2.i, d3.d, 'won').events[0]); await deliver(t2, S.close(p2.i, d3.d, 'lost').events[0]); await deliver(t2, d3.events[0]); const b8w = (await bill(t2)).state;
      const d4 = S.dispute(p2.i); await deliver(t2, S.close(p2.i, d4.d, 'lost').events[0]); const b9 = (await seen(t2)).state; await deliver(t2, S.close(p2.i, d4.d, 'won').events[0]); const b10 = (await bill(t2)).state;
      ok('a won dispute is never lost again, whatever comes after it; and a late win may also come as a second "closed"', b8w === 'paid' && b9 === 'readonly' && b10 === 'paid', J([b8w, b9, b10]));
    }

    /* ================= the trial, read-only, six months, the last week, deletion (§12.2, §12.7) ================= */
    let share = null;
    {
      const t = await newTeam(), ends = t.trialEnds, del = noon(ends + 183 * DAY), m0 = org.mail.length; // (an email names the day before each of these moments, as the last day)
      const quotaT = (await adminLook(t)).team.quota;
      ok('a trial team has the trial\'s quotas: 500 MiB of files, 50 MiB of text, 5,000 requests a day', quotaT.files === 500 * 1024 * 1024 && quotaT.text === 50 * 1024 * 1024 && quotaT.requestsDay === 5000, J(quotaT));
      await to(ends - 3 * DAY - HOUR); await tick(t); const early = mailTo(t, /trial/).length;
      await to(ends - 3 * DAY + MIN); await tick(t); await tick(t); const warn = mailTo(t, /free trial on Vdex ends on/);
      ok('3 days before a trial\'s end the admin gets one email, and only one, that names the day', early === 0 && warn.length === 1 && warn[0].subject.includes(dateWords(ends - DAY)) && warn[0].text.includes('Buy') && warn[0].text.includes(dateWords(del - DAY)), J(warn.map(m => m.subject)));
      await to(ends - MIN); const lastMinute = await bill(t), okPush = await push(t.admin);
      await to(ends + MIN); const over = await bill(t), noPush = await push(t.admin), prep = await t.admin.api('POST', t.T + '/invite/prepare', { email: 'new@person.example' }), sync = await t.admin.sync(), exp = await t.admin.api('GET', t.T + '/export');
      ok('a trial that ends unpaid turns the team read-only that day: writes and invitations are refused (402 read-only), reading and Download everything still work', lastMinute.state === 'trial' && okPush.ok === true && over.state === 'readonly' && over.readonlySince === ends && over.deleteOn === del && noPush.error === 'read-only' && prep.status === 402 && prep.body.error === 'read-only' && sync.status === 200 && exp.status === 200, J([over, noPush, prep.body]));
      const kPay = await ticket(t);
      ok('…and its admin can still get a ticket to pay', kPay.res.status === 200 && !!kPay.ref);
      await tick(t); await tick(t); const ended = mailTo(t, /free trial on Vdex has ended/), ro = mailTo(t, /is now read-only/), place = (await org.peek({ meter: 1 })).trials.find(r => r.tid === t.tid);
      ok('the admin gets one email that day, with the day of deletion, and the trial\'s place among the trials is free', ended.length === 1 && ro.length === 0 && ended[0].text.includes(dateWords(del - DAY)) && place.ends <= org.now(), J([ended.length, ro.length]));
      const q = (await adminLook(t)).team.quota;
      ok('a read-only team has 1,000 requests a day', q.requestsDay === 1000, J(q));
      // Six months of nothing, then the last week: an email on each of its 7 days.
      await to(del - 7 * DAY - HOUR); await tick(t); const quiet = mailTo(t, /will be deleted/).length;
      const counts = [];
      for (let k = 0; k < 7; k++) { await to(del - (7 - k) * DAY + MIN); await tick(t); await tick(t); counts.push(mailTo(t, /will be deleted after/).length); }
      const lw = mailTo(t, /will be deleted after/), week = await bill(t);
      ok('in the six months nothing is sent; then on each of the last 7 days before deletion the admin gets one email, 7 in all, each naming the day and how long is left', quiet === 0 && J(counts) === J([1, 2, 3, 4, 5, 6, 7]) && lw.every(m => m.subject.includes(dateWords(del - DAY))) && lw[0].text.includes('that is in 6 days') && lw[5].text.includes('that is tomorrow') && lw[6].text.includes('that is today') && week.state === 'readonly' && week.deleteOn === del, J(counts));
      share = { lw, warn, ended };
      const stillThere = await org.peek({ team: t.tid });
      await to(del - MIN); await tick(t); const before = await org.peek({ team: t.tid });
      await to(del + MIN); await tick(t); await sleep(300); await org.settle();
      const gone = await org.peek({ team: t.tid }), after = await t.admin.api('GET', t.T + '/sync'), bye = mailTo(t, /has been deleted/), me = await t.admin.api('GET', '/me');
      ok('on the deletion day, and not a minute before, the team is deleted from the server: its devices are answered `ended` with nothing to prove it, and the admin gets one last email', stillThere.exists && before.head !== null && gone.head === null && !!gone.gone && after.status === 410 && after.body.error === 'ended' && !after.body.log && bye.length === 1, J([before.head, gone.gone, after.body, bye.length]));
      ok('…the admin\'s address is free to start again (with no second trial)', me.status === 200 && !me.body.in && me.body.trial === 'used', J(me.body));
      const mine = org.mail.slice(m0).filter(m => m.to === t.admin.email && !/is your Vdex code/.test(m.subject));
      ok('every notice went to the admin\'s own address from the teams sender, in fixed words: one link, to vdex.crowmade.app, no price, and nothing sealed or typed by anyone', mine.length === 10 && mine.every(m => plain(m, t)), J(mine.filter(m => !plain(m, t)).map(m => m.subject)));
    }

    /* ================================ a team that got no trial (§12.2) ================================ */
    {
      const t = await newTeam({ trial: false }), b = await bill(t);
      ok('a team whose trial place was not free starts `unpaid`: read-only at once, with 14 days to pay, and Buy offered', b.state === 'unpaid' && lands(b.deleteOn, t.at, 14) && b.trialEnds === null && b.sell === true && (await push(t.admin)).error === 'read-only' && (await ticket(t)).res.status === 200, J(b));
      await to(b.deleteOn - 3 * DAY - HOUR); await tick(t); const none = mailTo(t, /will be deleted/).length;
      await to(b.deleteOn - 3 * DAY + MIN); await tick(t); await tick(t); const one = mailTo(t, /will be deleted after/);
      await to(b.deleteOn - MIN); await tick(t); const alive = (await org.peek({ team: t.tid })).head !== null;
      await to(b.deleteOn + MIN); await tick(t); await sleep(300); await org.settle(); const gone = await org.peek({ team: t.tid });
      ok('…it gets one email 3 days before, and is deleted after its 14 days, with one email more', none === 0 && one.length === 1 && /started without a free trial/.test(one[0].text) && alive && gone.head === null && mailTo(t, /has been deleted/).length === 1, J([none, one.length, alive, gone.head]));
      const t2 = await newTeam({ trial: false }); await go(2 * DAY); const p = await pays(t2); await all(t2, p.events); const paid = await bill(t2);
      await to(t2.at + 15 * DAY); await tick(t2);
      ok('…unless it is paid for: then it is editable, and its 14 days are forgotten', paid.state === 'paid' && paid.deleteOn === null && (await push(t2.admin)).ok === true && (await org.peek({ team: t2.tid })).head !== null && (await bill(t2)).state === 'paid');
    }

    /* ======================= a failing card, then read-only, then paying again (§12.7) ======================= */
    {
      const t = await newTeam(); await go(15 * DAY); const p = await pays(t); await all(t, p.events);
      const f = S.fail(p.s); await deliver(t, f.events[0]); const late = await bill(t);
      await tick(t); await tick(t); await deliver(t, S.ev('invoice.payment_failed', S.out.invOut(f.i), p.s.id)); await tick(t); await tick(t);
      const mails = mailTo(t, /did not go through/);
      ok('a failed payment makes the team `late`: still fully usable, shown as paid until the end of the period that was paid for (not of the one Stripe has moved on to), and the admin is told at once by one email, however often Stripe tries again', late.state === 'late' && Math.abs(late.lateSince - org.now()) < 5 * MIN && late.paidUntil === p.i.end && late.paidUntil < p.s.until && (await push(t.admin)).ok === true && mails.length === 1 && /Stripe will try again/.test(mails[0].text), J([late, mails.length]));
      await all(t, S.recover(p.s).events); const fine = await bill(t);
      const f2 = S.fail(p.s); await all(t, f2.events); await tick(t); await tick(t);
      ok('when the payment goes through `late` clears; a new failure a year on is a new email', fine.state === 'paid' && fine.lateSince === null && mailTo(t, /did not go through/).length === 2, J(fine));
      await all(t, S.end(p.s, 'unpaid').events); const ro = await bill(t), at = org.now(); await tick(t); await tick(t);
      const told = mailTo(t, /is now read-only/);
      ok('when Stripe gives up (the subscription is `unpaid`) the team is read-only from that day and deleted 183 days on; the admin gets one email with that day', ro.state === 'readonly' && Math.abs(ro.readonlySince - at) < MIN && ro.deleteOn === noon(ro.readonlySince + 183 * DAY) && told.length === 1 && told[0].text.includes(dateWords(ro.deleteOn - DAY)) && mailTo(t, /free trial on Vdex has ended/).length === 0, J([ro, told.length]));
      // The subscription is still there, and its payment can still be made at Link: no second one is sold beside it.
      const noBuy = await again(t.admin, () => t.admin.api('POST', t.T + '/buy', { kind: 'base' }));
      ok('…the email says the payment could not be taken and can still be completed at Link (not that the subscription has ended), and no second base is sold meanwhile (400, `link`)', noBuy.status === 400 && noBuy.body.why === 'link' && /could not be taken, so the team is read-only/.test(told[0].text) && told[0].text.includes('Your payment can still be completed at Link, where you paid. Do that instead of paying again.') && !/has ended|choose Pay to carry on/.test(told[0].text), J([noBuy.body, told[0].text.slice(0, 500)]));
      // In its last week it pays: no more warnings, nothing deleted.
      // The last week's first warning on a day with no email left at all: it waits, and the next day's takes its place.
      await bill(t); await to(ro.deleteOn - 7 * DAY + MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await tick(t); await tick(t); const none = mailTo(t, /will be deleted after/).length, queued = (await org.peek({ team: t.tid })).mailq.filter(q => q.kind === 'last-week').length;
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } }); await to(ro.deleteOn - 6 * DAY + MIN); await tick(t); await tick(t); const warned = mailTo(t, /will be deleted after/);
      ok('a day\'s last-week warning that could not be sent waits in the queue and goes the next day as that day\'s, saying what is true then: one email, never two in a day', none === 0 && queued === 1 && warned.length === 1 && warned[0].text.includes('that is in 5 days') && (await org.peek({ team: t.tid })).mailq.length === 0, J([none, queued, warned.map(m => m.text.slice(0, 160))]));
      // One more that waits, and then the team pays: what waited is not sent.
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await to(ro.deleteOn - 5 * DAY + MIN); await tick(t); await tick(t); const queued2 = (await org.peek({ team: t.tid })).mailq.filter(q => q.kind === 'last-week').length; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      await all(t, S.recover(p.s).events); const emptied = (await org.peek({ team: t.tid })).mailq.length; await to(ro.deleteOn + DAY); await tick(t); await tick(t);
      const b = await bill(t);
      ok('paying in the last week (here: the payment is completed at Link) stops the warnings (also one that was waiting to be sent) and the deletion', queued2 === 1 && emptied === 0 && b.state === 'paid' && b.deleteOn === null && mailTo(t, /will be deleted after/).length === 1 && (await org.peek({ team: t.tid })).head !== null && (await push(t.admin)).ok === true, J([queued2, emptied, b]));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await all(t, S.fail(p.s).events); await tick(t); await tick(t); const cardQueued = (await org.peek({ team: t.tid })).mailq.filter(q => q.kind === 'card-failing').length;
      await all(t, S.recover(p.s).events); await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } }); await go(DAY); await tick(t); await tick(t);
      ok('…and a "payment did not go through" email still waiting when the payment goes through is not sent either', cardQueued === 1 && mailTo(t, /did not go through/).length === 2 && (await org.peek({ team: t.tid })).mailq.length === 0, J([cardQueued, mailTo(t, /did not go through/).length]));
    }

    /* ========================= the deletion day asks Stripe first (§10.11) ========================= */
    {
      // A team read-only since Stripe gave up on its card. On its deletion day Stripe cannot be asked: deleting waits.
      const t = await newTeam(); await go(15 * DAY); const p = await pays(t); await all(t, p.events); await all(t, S.fail(p.s).events); await all(t, S.end(p.s, 'unpaid').events);
      const ro = await bill(t); await to(ro.deleteOn + MIN); S.down = 503; await tick(t); const waits = await org.peek({ team: t.tid }), retry = waits.alarm - Date.now();
      ok('on the deletion day, while Stripe does not answer, the team is not deleted: its alarm comes back in an hour', ro.state === 'readonly' && waits.head !== null && !waits.gone && retry > 50 * MIN && retry <= HOUR + 5e3 && mailTo(t, /has been deleted/).length === 0, J([ro.state, waits.head, retry]));
      // Meanwhile the invoice was paid after all, and the event for it was lost.
      S.recover(p.s); S.down = 0; await go(HOUR + MIN); await tick(t); const saved = await bill(t);
      ok('…and when Stripe answers that the subscription is paid after all (no event ever said so), the team is not deleted but paid: a team is never deleted on old news', saved.state === 'paid' && saved.deleteOn === null && saved.paidUntil === p.s.until && (await org.peek({ team: t.tid })).head !== null && (await push(t.admin)).ok === true, J(saved));
      // A team whose payment was refunded in full, with the subscription left running in Stripe: on its day the
      // server cancels the subscription first, so nothing is charged for a team that is gone; then the team is deleted
      // and the Meter forgets its subscriptions. Nothing is owed: the payment was refunded already.
      const t2 = await newTeam(); await go(15 * DAY); const p2 = await pays(t2); await all(t2, p2.events); await deliver(t2, S.refund(p2.i).events[0]);
      const ro2 = await bill(t2), had = (await org.peek({ meter: 1 })).subs.some(r => r.tid === t2.tid); await to(ro2.deleteOn + MIN); await tick(t2); await sleep(300); await org.settle();
      const gone = await org.peek({ team: t2.tid }), meter = await org.peek({ meter: 1 }), bye2 = mailTo(t2, /has been deleted/), owed2 = await owedList();
      ok('a team deleted while Stripe still runs a subscription for it: the server cancels the subscription first, then deletes the team; the Meter forgets which subscriptions were its, and nothing is owed for a payment that was refunded', ro2.state === 'readonly' && had && gone.head === null && p2.s.status === 'canceled' && S.cancelled.includes(p2.s.id) && !meter.subs.some(r => r.tid === t2.tid) && !meter.teams.some(r => r.tid === t2.tid) && !owed2.some(r => r.tid === t2.tid) && !org.logs.some(l => l.message.includes('outlives-team ' + t2.tid) || l.message === 'org owed ' + t2.tid) && bye2.length === 1 && !/still being charged/.test(bye2[0].text), J([ro2.state, had, gone.head, p2.s.status, owed2]));
    }

    /* ============================ more members than seats (§12.8, PPL-11) ============================ */
    {
      await org.set({ limits: { baseSeats: 1 } }); // a base of one seat here, so two members are one too many
      const t = await newTeam(), p = await pays(t); await all(t, p.events);
      const join = async email => { const inv = await t.admin.invite(email), m = await org.person(email); note((await m.signIn('join')).body); await m.join(t.tid, inv.mid, { email }); await t.admin.admit(m.req); await m.joined(); return Object.assign(m, { inv }); };
      const amy = await join('amy@crew.example'), full = await t.admin.api('POST', t.T + '/invite/prepare', { email: 'ben@crew.example' });
      ok('with every seat taken no invitation can be made (402 `seats`)', full.status === 402 && full.body.error === 'seats' && (await bill(t)).seats === 1, J(full.body));
      const q = await pays(t, 'seats', { qty: 2 }); await all(t, q.events); const ben = await join('ben@crew.example'), cat = await t.admin.invite('cat@crew.example'), fits = await bill(t);
      const held3 = await t.admin.api('POST', t.T + '/invite/prepare', { email: 'dan@crew.example' });
      ok('seats bought make room: 2 members and 1 invitation for 3 seats, nothing over; and the open invitation holds the third seat (402 `seats` for a fourth person)', fits.seats === 3 && fits.members === 2 && fits.invitations === 1 && !fits.over && cat.res.status === 200 && held3.status === 402 && held3.body.error === 'seats', J([fits, held3.body]));
      await all(t, S.end(q.s, 'canceled', org.now()).events); const over = await bill(t), since = org.now();
      const noInvite = await t.admin.api('POST', t.T + '/invite/prepare', { email: 'dan@crew.example' }), benWrites = await push(ben);
      ok('when a seat subscription ends its seats go that day: members and invitations are counted apart, invitations stop at once (402 `over-seats`), and members have 14 days\' notice', over.seats === 1 && over.members === 2 && over.invitations === 1 && !!over.over && Math.abs(over.over.since - since) < MIN && over.over.readonlyOn === noon(over.over.since + 14 * DAY) && over.state === 'paid' && noInvite.status === 402 && noInvite.body.error === 'over-seats' && benWrites.ok === true, J([over, noInvite.body]));
      const waiting = await org.person('cat@crew.example'); note((await waiting.signIn('join')).body); const held = await waiting.join(t.tid, cat.mid, { email: waiting.email });
      ok('an invitation that no seat is left for waits: joining under it is refused with `seats`', held.status === 402 && held.body.error === 'seats', J(held.body));
      const memberView = (await ben.api('GET', t.T + '/billing')).body;
      ok('…a member is told the same days', !!memberView.over && memberView.over.readonlyOn === over.over.readonlyOn && memberView.sell === false);
      await tick(t); await tick(t); const first = mailTo(t, /more members than seats/);
      ok('the admin gets an email on day 0 that words them apart: "2 members and 1 invitation for 1 seat", and the day', first.length === 1 && first[0].text.includes('2 members and 1 invitation for 1 seat') && first[0].text.includes(dateWords(over.over.readonlyOn - DAY)) && /Nobody is removed and nothing is deleted/.test(first[0].text), J(first.map(m => m.text.slice(0, 120))));
      { // A batch the log refuses changes nothing: one that would bring the members within the seats (a removal, then a
        // key change without its wraps) neither ends the 14 days nor starts them again, and sends no new email.
        await go(2 * DAY); await t.admin.sync();
        const e1 = await t.admin.entry('remove', { mid: ben.mid }), st1 = await org.K.log.reduce(t.admin.state, e1), s = proto.SCOPES.find(x => st1.scopes[x].due) || proto.SCOPES[0];
        const e2 = await org.K.log.append(st1, t.admin.dev, 'rotate', { s, e: st1.scopes[s].e + 1, kc: await org.K.keys.kcOf(org.K.keys.newScope().key, t.admin.ring[s].blind) }, org.now());
        const refused = await t.admin.api('POST', t.T + '/log', { prev: t.admin.state.head, entries: [e1, e2] }), still = await bill(t); await tick(t); await tick(t);
        ok('a batch the log refuses leaves the over-seats days as they were and sends no second email (it would have brought the members within the seats)', refused.status === 422 && refused.body.error === 'bad-wrap' && still.members === 2 && !!still.over && still.over.since === over.over.since && still.over.readonlyOn === over.over.readonlyOn && mailTo(t, /more members than seats/).length === 1, J([refused.status, refused.body.error, still.over, mailTo(t, /more members than seats/).length]));
        // …while the entries of a batch are still judged by what the ones before them would make: after a removal the
        // team is within its members, so an invitation behind it is refused for want of a seat (`seats`), not `over-seats`.
        const mid = 'm_' + 'D'.repeat(16), e3 = await org.K.log.append(st1, t.admin.dev, 'invite', { mid, ah: 'D'.repeat(22), pages: ['bookings'], exp: org.now() + 14 * DAY }, org.now());
        const seatless = await t.admin.api('POST', t.T + '/log', { prev: t.admin.state.head, entries: [e1, e3] }), still2 = await bill(t);
        ok('…and an invitation behind a removal in the same batch is judged by the members the removal leaves (402 `seats`, the open invitation holds the one seat); nothing changes', seatless.status === 402 && seatless.body.error === 'seats' && still2.members === 2 && still2.over.since === over.over.since, J([seatless.status, seatless.body, still2.over]));
      }
      await to(over.over.since + 11 * DAY - HOUR); await tick(t); const ten = mailTo(t, /more members than seats/).length;
      await to(over.over.since + 11 * DAY + MIN); await tick(t); await tick(t); const second = mailTo(t, /more members than seats/);
      ok('…and one more on day 11, three days before', ten === 1 && second.length === 2 && second[1].text.includes('3 days from now'), J([ten, second.length]));
      await to(over.over.readonlyOn - MIN); const lastDay = await push(amy), amySock = await amy.live(); await amySock.wait('hello'); await org.alarm({ team: t.tid });
      await to(over.over.readonlyOn + MIN); const a0 = amySock.frames.length; await org.alarm({ team: t.tid }); const dayCame = await amySock.wait('bill', 3000, a0); amySock.close();
      ok('on that day the team\'s open devices are told (a `bill` frame), so a member\'s page turns read-only without being asked', !!dayCame && !!dayCame.billing.over && dayCame.billing.over.readonlyOn === over.over.readonlyOn, J(dayCame));
      const amyNo = await push(amy), adminYes = await push(t.admin), say = await amy.say('g', 'still here?'), sync = await amy.sync();
      ok('after the 14 days members are read-only (402 `over-seats`) and the admin still edits; nobody is removed, nothing is deleted', lastDay.ok === true && amyNo.error === 'over-seats' && say.status === 402 && say.body.error === 'over-seats' && adminYes.ok === true && sync.status === 200 && sync.body.billing.members === 2, J([lastDay, amyNo, say.body, adminYes]));
      await t.admin.sync(); const out = await t.admin.post('remove', { mid: ben.mid }), lifted = await bill(t);
      for (const sc of proto.SCOPES.filter(x => t.admin.state.scopes[x].due)) await t.admin.rotate(sc); // a removal makes the keys due: the admin's device changes them
      const amyYes = await push(amy), room = await t.admin.api('POST', t.T + '/invite/prepare', { email: 'eve@crew.example' });
      ok('the moment members fit the seats again it lifts: the member writes again, and nothing more is said of it', out.status === 200 && !lifted.over && lifted.members === 1 && amyYes.ok === true && room.status === 402 && room.body.error === 'seats', J([out.status, lifted, amyYes, room.body]));
      await org.set({ limits: { baseSeats: null } });
    }

    /* ==================== the notices' share: last-week first, then new-device, then the rest ==================== */
    {
      // The real share: 8 notices a day for everyone. Two teams are in their last week (their warning falls at noon);
      // at three in the morning seven other teams are due their trial warning, and new devices join an eighth team.
      const midnight = t => t - (t % DAY); await to(midnight(whole(org.now())) + 3 * DAY + 12 * HOUR);
      const lastWeek = [await newTeam(), await newTeam()];
      await to(lastWeek[1].trialEnds + HOUR); for (const t of lastWeek) { await tick(t); await tick(t); }      // each has had its "trial has ended"
      const opens = noon(lastWeek[1].trialEnds + 183 * DAY) - 7 * DAY, morning = midnight(opens) + DAY + 3 * HOUR; // the week opens at noon, like every deadline; the first morning after is day 2
      await to(morning - 13 * DAY); const warned = []; for (let i = 0; i < 7; i++) warned.push(await newTeam());   // their trial warning has been due since noon on day 1, and is first looked for on the morning of day 2
      await to(morning - 11 * DAY); const three = []; for (let i = 0; i < 3; i++) three.push(await newTeam());    // theirs falls due at noon on day 3, and is looked for at one in the afternoon
      await to(morning - DAY); const dev = await newTeam(), people = [];
      for (const name of ['new', 'two', 'three', 'four']) { const email = name + '@device.example', inv = await dev.admin.invite(email), p = await org.person(email); note((await p.signIn('join')).body); people.push({ email, mid: inv.mid, p }); }
      const joins = async (who, team = dev) => { await who.p.join(team.tid, who.mid, { email: who.email }); await team.admin.admit(who.p.req); await tick(team); };
      await to(opens + 2 * MIN); for (const t of lastWeek) { await tick(t); await tick(t); }                     // the week's first warning, and the Meter knows the two teams
      const firsts = lastWeek.map(t => mailTo(t, /will be deleted after/).length);
      await to(Math.max(morning, warned[6].trialEnds - 3 * DAY) + 2 * MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '30' } });
      const m0 = org.mail.length, sent = re => org.mail.slice(m0).filter(m => re.test(m.subject)).length, today = () => new Date(org.now()).toISOString().slice(0, 10);
      const used = async cls => ((await org.peek({ meter: 1 })).mail.find(r => r.day === today() && r.cls === cls) || { n: 0 }).n;
      for (const t of warned) { await tick(t); await tick(t); }                                                  // seven other notices ask for a place
      const others = sent(/free trial on Vdex ends on/);
      await joins(people[0]); const device1 = sent(/new device joined/);
      await joins(people[1]); const device2 = sent(/new device joined/);
      await to(midnight(org.now()) + 12 * HOUR + 3 * MIN); for (const t of lastWeek) { await tick(t); await tick(t); } // noon: today's last-week warnings
      const weeks = sent(/will be deleted after/), n2 = [await used('notice'), await used('notice:lw')];
      ok('of the day\'s 8 notices one is held back for each team in its last week that has not had today\'s: with 2 held, 5 of 7 other notices go, and the last free place is kept for a new-device email', J(firsts) === '[1,1]' && others === 5 && device1 === 1, J([firsts, others, device1]));
      ok('…a second new-device email finds no place and is dropped; both last-week warnings go at their hour: 8 in all, and no more', device2 === 1 && weeks === 2 && J(n2) === '[8,2]' && sent(/ends on|new device joined|will be deleted after/) === 8, J([device2, weeks, n2]));
      // Day 3: the two that waited go in the morning; at noon the last-week warnings; after that nothing is held back.
      await go(18 * HOUR); for (const t of warned) { await tick(t); await tick(t); } const waited = sent(/free trial on Vdex ends on/);
      for (const t of lastWeek) await bill(t); // (their sign-ins are months old: renewed here, on a day with codes to spare)
      await to(midnight(org.now()) + 12 * HOUR + 3 * MIN); for (const t of lastWeek) { await tick(t); await tick(t); }
      await to(Math.max(midnight(org.now()) + 13 * HOUR, three[2].trialEnds - 3 * DAY) + 2 * MIN); for (const t of three) { await tick(t); await tick(t); }
      ok('the two warnings that found no place waited for the next day, and went then; once a day\'s last-week warnings have gone nothing is held back for them: three more notices go that afternoon', waited === 7 && sent(/will be deleted after/) === 4 && sent(/free trial on Vdex ends on/) === 10 && (await used('notice')) === 7, J([waited, sent(/will be deleted after/), sent(/free trial on Vdex ends on/), await used('notice')]));
      // Day 4, with a share of 2: at most 7 of 8 are ever held back, so of 2 one is, though two teams are due; and a team
      // that pays is no longer in its last week.
      await to(midnight(org.now()) + DAY + 6 * HOUR); await org.set({ vars: { ORG_EMAILS_PER_DAY: '8' } });
      await joins(people[2]); const device3 = sent(/new device joined/);
      for (const t of lastWeek) { const p = await pays(t); await all(t, p.events); await tick(t); }
      await joins(people[3]); const device4 = sent(/new device joined/);
      ok('what is held back is at most 7 parts in 8 of the share (of a share of 2, one), and a team that pays is held nothing: a new-device email goes with two teams due, and another once both have paid', device3 === 2 && device4 === 3 && (await used('notice')) === 2 && (await bill(lastWeek[0])).state === 'paid', J([device3, device4, await used('notice')]));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      // With nobody in a last week the whole share is free, but for the one place a new-device email can always have.
      await go(DAY); const nine = []; for (let i = 0; i < 9; i++) nine.push(await newTeam());
      await to(nine[8].trialEnds - 3 * DAY + 2 * MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '30' } }); const m1 = org.mail.length; for (const t of nine) { await tick(t); await tick(t); }
      const free = org.mail.slice(m1).filter(m => /free trial on Vdex ends on/.test(m.subject)).length;
      ok('with no team in its last week 7 of the 8 are free for other notices in a day', free === 7, String(free));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      // The deletion day: the seventh warning went the day before, and one place is held for the email that says the
      // team has been deleted. It takes that place before the team's data goes, whatever else was sent that morning.
      await to(midnight(org.now()) + DAY + 12 * HOUR); const lw = await newTeam(); await to(lw.trialEnds + HOUR); await tick(lw); await tick(lw);
      const lwDel = (await bill(lw)).deleteOn, dawn = midnight(lwDel) + 3 * HOUR;
      await to(dawn - 13 * DAY); const dueThen = await newTeam();                                                // its trial warning is first looked for at three in the morning of that day
      await to(lwDel - 7 * DAY + 2 * MIN); await tick(lw); await tick(lw);
      await to(lwDel - 2 * DAY); const dev2 = await newTeam(), late = { email: 'late@device.example' }, lateInv = await dev2.admin.invite(late.email); Object.assign(late, { mid: lateInv.mid, p: await org.person(late.email) }); note((await late.p.signIn('join')).body);
      await to(lwDel - DAY + 2 * MIN); await tick(lw); await tick(lw); const lastOnes = mailTo(lw, /will be deleted after/).length;
      await to(dawn + 2 * MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '12' } }); const m2 = org.mail.length, sent2 = re => org.mail.slice(m2).filter(m => re.test(m.subject)).length;
      await joins(late, dev2); await tick(dueThen); await tick(dueThen); const morningOf = [sent2(/new device joined/), sent2(/free trial on Vdex ends on/), (await org.peek({ team: dueThen.tid })).mailq.filter(q => q.kind === 'trial-ending').length];
      await to(lwDel + MIN); await tick(lw); await sleep(300); await org.settle();
      const lwGone = await org.peek({ team: lw.tid }), day = new Date(org.now()).toISOString().slice(0, 10), counts = (await org.peek({ meter: 1 })).mail.filter(r => r.day === day);
      ok('on the deletion day one place of the day\'s notices is held for the email that says the team has been deleted: with a share of 3, a new-device email takes one, another team\'s notice waits for tomorrow, and at its hour the last email goes and the team with it', lastOnes === 2 && J(morningOf) === '[1,0,1]' && lwGone.head === null && !!lwGone.gone && mailTo(lw, /has been deleted/).length === 1 && (counts.find(r => r.cls === 'notice') || {}).n === 2 && (counts.find(r => r.cls === 'notice:lw') || {}).n === 1, J([lastOnes, morningOf, lwGone.head, mailTo(lw, /has been deleted/).length, counts]));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
    }

    /* ====== the read-only day and the deletion day are never early (§12.5, §12.7; review C1, C2, C10, C20) ====== */
    {
      // A team whose first base ended long ago pays again, and later that payment is disputed: read-only from the day
      // of the dispute, never from the old base's end (which would put its deletion day in the past).
      const t = await newTeam({ trial: false }), a = await pays(t); await all(t, a.events);
      await go(10 * DAY); await all(t, S.end(a.s, 'canceled', org.now()).events); await tick(t); await tick(t); const firstStop = await bill(t);
      await go(150 * DAY); const b = await pays(t); await all(t, b.events); const paidAgain = await bill(t);
      await go(60 * DAY); await deliver(t, S.dispute(b.i).events[0]); const at1 = org.now(), ro = await bill(t); await tick(t); await tick(t);
      const there = await org.peek({ team: t.tid });
      ok('read-only is dated from the base that was paying until now, never from an older one: a dispute 210 days after the first base ended makes the team read-only that day, with its 183 days from then, and nothing is deleted (review C1)', firstStop.state === 'readonly' && firstStop.readonlySince === a.s.ended && paidAgain.state === 'paid' && ro.state === 'readonly' && Math.abs(ro.readonlySince - at1) < MIN && ro.deleteOn === noon(ro.readonlySince + 183 * DAY) && there.head !== null && !there.gone && mailTo(t, /has been deleted/).length === 0 && mailTo(t, /is now read-only/).length === 2, J([firstStop.readonlySince, ro, there.head]));
      // Stripe's word that a subscription ended 180 days ago comes only now: read-only from that day, and the
      // deletion day is still at least 8 days off, so the whole last week of warnings goes first.
      const t2 = await newTeam({ trial: false }), p2 = await pays(t2); await all(t2, p2.events);
      await go(200 * DAY); S.end(p2.s, 'canceled', org.now() - 180 * DAY); await deliver(t2, S.ev('customer.subscription.deleted', S.out.subOut(p2.s), p2.s.id));
      const ro2 = await bill(t2), at2 = org.now(), counts = [];
      for (let k = 0; k < 7; k++) { await to(ro2.deleteOn - (7 - k) * DAY + MIN); await tick(t2); await tick(t2); counts.push(mailTo(t2, /will be deleted after/).length); }
      await to(ro2.deleteOn + MIN); await tick(t2); await sleep(300); await org.settle();
      ok('…and whenever a team turns read-only its deletion day is at least 8 days off, so all 7 of the last week\'s warnings go before it (here Stripe\'s word that the subscription ended 180 days ago came only now) (review C1)', ro2.state === 'readonly' && ro2.readonlySince === p2.s.ended && ro2.deleteOn === noon(at2 + 8 * DAY) && J(counts) === '[1,2,3,4,5,6,7]' && (await org.peek({ team: t2.tid })).head === null && mailTo(t2, /has been deleted/).length === 1, J([ro2, at2, counts]));

      // A payment begun minutes before the deletion moment is still on Stripe's page when that moment comes: the
      // deletion waits for it (Stripe keeps a checkout page open a day), and the payment, when it comes, keeps the team.
      const u = await newTeam({ trial: false }), u0 = await bill(u), first = (await org.peek({ team: u.tid })).alarm - Date.now(); await tick(u); const wake = (await org.peek({ team: u.tid })).alarm - Date.now();
      ok('a team with a deadline running wakes at least once a day, whatever falls due next, so that a stop of the server is noticed within a day (review C7)', first > 0 && first <= DAY + MIN && wake > 0 && wake <= DAY + MIN && u0.deleteOn - org.now() > 13 * DAY, J([first, wake, u0.deleteOn - org.now()]));
      await to(u0.deleteOn - 5 * MIN); const k = await ticket(u), used = org.now();
      await to(u0.deleteOn + MIN); await tick(u); const held = await org.peek({ team: u.tid }), heldFor = held.alarm - Date.now() + org.now();
      await go(3 * MIN); const pay = S.pay({ ref: k.ref, link: links.base, kind: 'base', tid: u.tid, at: org.now() }), r = await deliver(u, pay.events[0]), saved = await bill(u);
      ok('a purchase begun before the deletion moment holds the deletion until a day and a minute after its ticket was used, and the payment that then comes makes the team paid, not deleted (review C2)', !!k.ref && held.head !== null && !held.gone && Math.abs(heldFor - (used + DAY + MIN)) < 10e3 && r.status === 200 && r.body.sub === 'base' && saved.state === 'paid' && saved.deleteOn === null && mailTo(u, /has been deleted/).length === 0, J([held.head, heldFor - used, r.body, saved.state]));
      const w = await newTeam({ trial: false }), w0 = await bill(w);
      await to(w0.deleteOn - 10 * MIN); await ticket(w); const used1 = org.now();
      await to(w0.deleteOn + 2 * HOUR); const late = await ticket(w); await tick(w); const waiting = (await org.peek({ team: w.tid })).head !== null;
      await to(used1 + DAY + 2 * MIN); await tick(w); await sleep(300); await org.settle(); const goneW = await org.peek({ team: w.tid });
      ok('…a ticket used after the deletion moment holds nothing more: with no payment the team goes a day and a minute after the earlier ticket\'s use, with its last email', !!late.ref && waiting && goneW.head === null && !!goneW.gone && mailTo(w, /has been deleted/).length === 1, J([waiting, goneW.head]));

      // When Stripe cannot be asked for the payments made through the link, the deletion waits; a payment it then finds keeps the team.
      const y = await newTeam({ trial: false }), y0 = await bill(y);
      await to(y0.deleteOn - 5 * MIN); const ky = await ticket(y), usedY = org.now(); await to(y0.deleteOn + 10 * MIN); S.pay({ ref: ky.ref, link: links.base, kind: 'base', tid: y.tid, at: org.now() }); // its event never comes
      await to(usedY + DAY + 2 * MIN); S.down = 500; S.downFor = /^checkout/; await tick(y); const stillY = await org.peek({ team: y.tid }); S.down = 0; S.downFor = null;
      await go(HOUR + MIN); await tick(y); const keptY = await bill(y);
      ok('…and when Stripe cannot be asked for the payments made through the link, the deletion waits for it; the payment it then finds keeps the team', !!ky.ref && stillY.head !== null && !stillY.gone && keptY.state === 'paid' && mailTo(y, /has been deleted/).length === 0, J([stillY.head, keptY.state]));
      // The last email takes its place before the team goes; on a day with no place left the team waits for the next.
      const z = await newTeam({ trial: false }), z0 = await bill(z);
      await to(z0.deleteOn + MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await tick(z); await sleep(300); await org.settle(); const waitsZ = await org.peek({ team: z.tid }), untold = mailTo(z, /has been deleted/).length;
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } }); await go(DAY); await tick(z); await sleep(300); await org.settle(); const goneZ = await org.peek({ team: z.tid });
      ok('the email that says a team has been deleted takes its place among the day\'s notices before the team goes: on a day with no place left the team waits for the next day, and then goes with its email (review C20)', waitsZ.head !== null && !waitsZ.gone && untold === 0 && goneZ.head === null && mailTo(z, /has been deleted/).length === 1, J([waitsZ.head, untold, goneZ.head, mailTo(z, /has been deleted/).length]));

      // A refunded team with its subscription left running at Stripe: its emails say a subscription is still being
      // charged; on its deletion day Stripe will not let the server cancel it, and the team goes all the same.
      const v = await newTeam({ trial: false }), pv = await pays(v); await all(v, pv.events); await deliver(v, S.refund(pv.i).events[0]); await tick(v); await tick(v);
      const rov = await bill(v), toldV = mailTo(v, /is now read-only/);
      await to(rov.deleteOn + MIN); S.noCancel = true; await tick(v); await sleep(300); await org.settle(); S.noCancel = false;
      const byeV = mailTo(v, /has been deleted/), owedV = (await owedList()).filter(x => x.tid === v.tid), CHARGED = 'A subscription for this team is still being charged: to stop it, sign in at Link with the address you paid with and cancel it.';
      ok('while a read-only team\'s subscription is still being charged its emails say so, and how to stop it; on the deletion day, if Stripe will not let the server cancel it, the team goes as its emails said, its last email says what still runs, and the owner\'s list and the log say so too (review C10, ruling A)', rov.state === 'readonly' && toldV.length === 1 && toldV[0].text.includes(CHARGED) && /was undone/.test(toldV[0].text) && (await org.peek({ team: v.tid })).head === null && byeV.length === 1 && byeV[0].text.includes(CHARGED) && plain(byeV[0], v) && pv.s.status === 'active' && owedV.some(x => x.sub === pv.s.id && x.why === 'uncancelled') && org.logs.some(l => l.message === 'org subscription-outlives-team ' + v.tid), J([toldV.length, byeV.length, owedV]));
    }

    /* ========== `late` is bounded: 30 days past the end of the last period that was paid (review C6, C15, C19) ========== */
    {
      const t = await newTeam({ trial: false }), p = await pays(t); await all(t, p.events);
      await to(p.s.until + HOUR); const f = S.fail(p.s); await all(t, f.events); const late = await bill(t);
      // (The 30 days end, like every deadline, at 12:00 UTC on the day after the date they fall on: the noon rule, X3a 1.)
      const L = noon(p.i.end + 30 * DAY);
      await to(p.i.end + 30 * DAY + MIN); await tick(t); const day30 = await bill(t), w30 = await push(t.admin);
      await to(L - HOUR); await tick(t); const next29 = (await org.peek({ team: t.tid })).alarm - Date.now() + org.now(), day29 = await bill(t), w29 = await push(t.admin);
      await to(L + MIN); await tick(t); await tick(t); const after = await bill(t), told = mailTo(t, /is now read-only/), refused = await push(t.admin);
      ok('a base whose payment keeps failing counts as paid for 30 days after the end of the last period that was paid, to 12:00 UTC on the day after (the noon rule), and no longer, however long Stripe leaves it past due: `lateEnds` is that moment, the alarm comes at it, and the team is read-only from it, with its 183 days from then', late.state === 'late' && late.paidUntil === p.i.end && late.lateEnds === L && L > p.i.end + 30 * DAY && day30.state === 'late' && w30.ok === true && day29.state === 'late' && w29.ok === true && Math.abs(next29 - L) < 5e3 && after.state === 'readonly' && after.readonlySince === L && after.deleteOn === noon(after.readonlySince + 183 * DAY) && refused.error === 'read-only' && p.s.status === 'past_due', J([late, day30.state, day29.state, next29 - p.i.end, after]));
      ok('…and its admin is told the payment could not be taken and can still be completed at Link', told.length === 1 && /could not be taken/.test(told[0].text) && told[0].text.includes('Your payment can still be completed at Link'), J(told.map(m => m.text.slice(0, 200))));
      // A first payment that never clears: shown late (never paid until a day), frees no trial's place, and stops counting 30 days after it began.
      const t2 = await newTeam(), trialRow = async () => ((await org.peek({ meter: 1 })).trials.find(x => x.tid === t2.tid) || {}).ends;
      const ends0 = await trialRow(), p2 = await pays(t2, 'base', { status: 'past_due', paid: 'unpaid' }); await all(t2, p2.events); const l2 = await bill(t2), ends1 = await trialRow();
      await go(32 * DAY); await tick(t2); await tick(t2); const l3 = await bill(t2);
      ok('a first payment that never clears is `late` with no day paid until, frees no trial\'s place, and 30 days after it began (to the noon after) counts for nothing (review C6)', l2.state === 'late' && l2.paidUntil === null && l2.lateEnds === noon(p2.s.start + 30 * DAY) && ends1 === ends0 && ends0 > org.now() - 32 * DAY && l3.state === 'readonly' && l3.readonlySince === noon(p2.s.start + 30 * DAY), J([l2, ends0, ends1, l3]));
    }

    /* ======= no second base beside one that runs on, or can still be paid for (review C9, C12, C16, C17, ruling A) ======= */
    {
      // Two tickets taken before paying (the website and the desktop app): once the team is paid the second sends nobody to Stripe.
      const t = await newTeam(), k1 = await ticket(t), k2 = (await t.admin.api('POST', t.T + '/buy', { kind: 'base' })).body.url;
      const p = S.pay({ ref: k1.ref, link: links.base, kind: 'base', tid: t.tid, at: org.now() }); await all(t, p.events); const late2 = await org.fetch(k2);
      ok('a second ticket taken before the team was paid for sends nobody to Stripe once it is: a page says the team is paid for and nothing was charged (review C16)', (await bill(t)).state === 'paid' && late2.status === 409 && !late2.headers.get('location') && /<h1>This team is paid for<\/h1>/.test(String(late2.body)) && /Nothing was charged/.test(String(late2.body)), J([late2.status, String(late2.body).slice(0, 200)]));
      // Two Buy pages open at once, both paid: the second base pays for nothing.
      const t2 = await newTeam(), a = await ticket(t2), b = await ticket(t2);
      const pa = S.pay({ ref: a.ref, link: links.base, kind: 'base', tid: t2.tid, at: org.now() }), pb = S.pay({ ref: b.ref, link: links.base, kind: 'base', tid: t2.tid, at: org.now(), counted: false });
      await all(t2, pa.events); const rb = await all(t2, pb.events), owedB = (await owedList()).find(x => x.sub === pb.s.id), b2 = await bill(t2);
      ok('a second base paid beside one that runs on (two Buy pages open at once) pays for nothing: its subscription is cancelled at once, what it took is on the owner\'s list, and the log says so by the team\'s id (ruling A)', rb.every(x => x.status === 200) && rb[0].body.ignored === 'second-base' && pb.s.status === 'canceled' && pa.s.status === 'active' && !!owedB && owedB.tid === t2.tid && owedB.why === 'second-base' && owedB.amount === 100000 && org.logs.some(l => l.message === 'org webhook second-base ' + t2.tid) && b2.state === 'paid' && b2.base.sub === pa.s.id, J([rb.map(x => x.body), pb.s.status, owedB]));
      // A base in dispute can still come back: no second one is sold meanwhile, and the email says the payment was undone.
      const t3 = await newTeam({ trial: false }), p3 = await pays(t3); await all(t3, p3.events); const d = S.dispute(p3.i); await deliver(t3, d.events[0]); await tick(t3); await tick(t3);
      const noBuy = await again(t3.admin, () => t3.admin.api('POST', t3.T + '/buy', { kind: 'base' })), told3 = mailTo(t3, /is now read-only/);
      ok('while a base payment is in dispute no second base is sold (400 `link`: it can still be completed at Link), and the read-only email says the payment was undone, not that the subscription ended (review C9)', noBuy.status === 400 && noBuy.body.why === 'link' && told3.length === 1 && /payment for your team's Vdex subscription was undone/.test(told3[0].text) && !/has ended/.test(told3[0].text) && told3[0].text.includes('it can still be completed at Link'), J([noBuy.body, told3.map(m => m.text.slice(0, 300))]));
      // Lost: the money is the buyer's again, and the team may buy anew; the old subscription is cancelled then, with nothing owed.
      await deliver(t3, S.close(p3.i, d.d, 'lost').events[0]); const k3 = await ticket(t3), p4 = k3.ref ? S.pay({ ref: k3.ref, link: links.base, kind: 'base', tid: t3.tid, at: org.now() }) : null; if (p4) await all(t3, p4.events);
      ok('…once the dispute is lost the team may buy anew, and the old subscription (Stripe would charge it again at its next period) is cancelled when the new one is taken, with nothing owed for it', k3.res.status === 200 && !!p4 && (await bill(t3)).state === 'paid' && p3.s.status === 'canceled' && !(await owedList()).some(x => x.sub === p3.s.id), J([k3.res.body, p3.s.status]));
      // A refunded base that Stripe still runs is cancelled when a new one is taken. While Stripe does not answer that
      // cancellation the new payment is taken all the same: the cancellation waits in the team's queue of cancellations,
      // and the alarm makes it (review 24; before, nothing of the new payment was kept until Stripe answered).
      const t5 = await newTeam({ trial: false }), p5 = await pays(t5); await all(t5, p5.events); await deliver(t5, S.refund(p5.i).events[0]);
      const k5 = await ticket(t5), p6 = S.pay({ ref: k5.ref, link: links.base, kind: 'base', tid: t5.tid, at: org.now() }); S.failCancel = 500;
      const r5 = await deliver(t5, p6.events[0]), mid5 = await seen(t5), q5 = (await org.peek({ team: t5.tid })).count.cancelq, old5 = p5.s.status; S.failCancel = 0;
      const r6 = await deliver(t5, p6.events[0]); await go(3 * MIN); await tick(t5); const end5 = await bill(t5), page5 = await org.fetch(k5.p), q5b = (await org.peek({ team: t5.tid })).count.cancelq;
      ok('a refunded base that Stripe still runs is cancelled when the team buys a new one, with nothing owed for it; while Stripe does not answer that cancellation the new payment is taken all the same, once, and the cancellation waits in the team\'s queue until the alarm makes it (review 24)', r5.status === 200 && r5.body.sub === 'base' && mid5.state === 'paid' && q5 === 1 && old5 === 'active' && r6.status === 200 && r6.body.again === true && end5.state === 'paid' && end5.base.sub === p6.s.id && p5.s.status === 'canceled' && q5b === 0 && !(await owedList()).some(x => x.sub === p5.s.id) && page5.status === 409 && /This payment is done/.test(String(page5.body)), J([r5.status, r5.body, mid5.state, q5, r6.body, end5.state, p5.s.status, q5b, page5.status]));
      // In that moment a refund of the new payment comes: the team has taken the payment, so it holds the refund at once
      // (review C14: before, the payment was not yet taken, and the refund was refused so that Stripe sent it again).
      const t7 = await newTeam({ trial: false }), p7 = await pays(t7); await all(t7, p7.events); await deliver(t7, S.refund(p7.i).events[0]);
      const k7 = await ticket(t7), p8 = S.pay({ ref: k7.ref, link: links.base, kind: 'base', tid: t7.tid, at: org.now() }), back = S.refund(p8.i).events[0]; S.failCancel = 500;
      const c7 = await deliver(t7, p8.events[0]), mid7 = await seen(t7), f7 = await deliver(t7, back); S.failCancel = 0;
      const end7 = await bill(t7);
      ok('…and a refund of the new payment that comes in that moment is held at once: the team is read-only again', c7.status === 200 && mid7.state === 'paid' && f7.status === 200 && !f7.body.again && end7.state === 'readonly', J([c7.status, mid7.state, f7.status, f7.body, end7.state]));
    }

    /* ======== Stripe slow, Stripe showing nothing, a key of the other mode, a gap (review C8, C14, C18) ======== */
    {
      // Stripe takes 6 seconds: after 5 the read is given up (500, and Stripe sends the event again), and nobody waits meanwhile.
      const t = await newTeam(), p = await pays(t); await all(t, p.events); await t.admin.sync();
      S.slow = 6000; const t0 = Date.now(), hook = deliver(t, S.ev('customer.subscription.updated', S.out.subOut(p.s), p.s.id)); await sleep(800);
      const t1 = Date.now(), inv = await t.admin.invite('slow@crew.example'), tookInvite = Date.now() - t1, r = await hook, tookHook = Date.now() - t0; S.slow = 0;
      ok('Stripe is given 5 seconds to answer: a slower answer is a refusal (500, so Stripe sends the event again), and while the team waits for Stripe nobody else waits: an invitation (a log entry) goes through at once (review C18)', r.status === 500 && tookHook >= 4500 && tookHook < 5900 && !!inv.mid && tookInvite < 2000 && (await seen(t)).state === 'paid', J([r.status, tookHook, tookInvite]));
      // A cancellation is Stripe's slowest write, and the team's queue does not wait for it either (review 24): the team
      // decides in its queue what is to be cancelled, and the cancellation is made after it, before the event is answered.
      const q = await newTeam(), pq = await pays(q); await all(q, pq.events); await q.admin.sync();
      const strayQ = S.pay({ ref: q.tid + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: q.tid, at: org.now(), counted: false });
      S.slowCancel = 3000; const hookQ = deliver(q, strayQ.events[0]); await sleep(800);
      const q1 = Date.now(), invQ = await q.admin.invite('queue@crew.example'), tookQ = Date.now() - q1, rq = await hookQ; S.slowCancel = 0;
      ok('while Stripe takes 3 seconds to cancel a payment that pays for nothing, nobody\'s write waits for it: an invitation (a log entry) goes through at once, and the subscription is cancelled before the event is answered (review 24)', rq.status === 200 && rq.body.ignored === 'no-ticket' && strayQ.s.status === 'canceled' && invQ.res.status === 200 && tookQ < 1500, J([rq.status, rq.body, strayQ.s.status, invQ.res.status, tookQ]));
      // Stripe fails the cancellation: the event is taken all the same, and the cancellation waits in the team's own
      // queue of cancellations, which its alarm tries again, later each time, until Stripe answers.
      const rt = await newTeam(), prt = await pays(rt); await all(rt, prt.events);
      const strayR = S.pay({ ref: rt.tid + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: rt.tid, at: org.now(), counted: false });
      S.failCancel = 500; const rr = await deliver(rt, strayR.events[0]), waitR = await org.peek({ team: rt.tid }); await org.alarm({ team: rt.tid }); const stillR = (await org.peek({ team: rt.tid })).count.cancelq; S.failCancel = 0;
      await go(3 * MIN); await tick(rt); const doneR = await org.peek({ team: rt.tid }), owedR = (await owedList()).filter(x => x.sub === strayR.s.id);
      ok('…when Stripe fails the cancellation the event is still taken (200); the cancellation waits in the team\'s queue of cancellations, is not tried again before its time, and the alarm makes it once Stripe answers: once on the owner\'s list, nothing more', rr.status === 200 && rr.body.ignored === 'no-ticket' && waitR.count.cancelq === 1 && stillR === 1 && doneR.count.cancelq === 0 && strayR.s.status === 'canceled' && owedR.length === 1 && owedR[0].why === 'no-ticket' && prt.s.status === 'active', J([rr.status, rr.body, waitR.count, stillR, doneR.count, strayR.s.status, owedR]));
      // A refund that comes while the checkout's own read of Stripe has not got through is refused, never dropped.
      const g = await newTeam(), pg = await pays(g), rf = S.refund(pg.i).events[0]; S.down = 500; S.downFor = /^subscriptions/;
      const c1 = await deliver(g, pg.events[0]), f1 = await deliver(g, rf); S.down = 0; S.downFor = null;
      const c2 = await deliver(g, pg.events[0]), mid = await seen(g), f2 = await deliver(g, rf), endG = await bill(g);
      ok('a refund that comes while the checkout\'s own read of Stripe has not got through is refused (500) so that Stripe sends it again, never answered and dropped: when it comes again the team holds it (review C14)', c1.status === 500 && f1.status === 500 && c2.status === 200 && c2.body.sub === 'base' && mid.state === 'paid' && f2.status === 200 && endG.state === 'trial' && endG.paidUntil === null && same(endG, expected(S, g, org.now())), J([c1.status, f1.status, f1.body, c2.body, mid.state, f2.body, endG.state]));
      // A key of the other mode (a sandbox key beside live events, or the other way round) is refused, never read as so many cancellations.
      const calls0 = S.calls.length, logs0 = org.logs.length, liveKey = 'rk_live_' + rnd(12), testKey = 'rk_test_' + rnd(12); secrets.add(liveKey); secrets.add(testKey); keysUsed.add(testKey);
      await org.set({ vars: { ORG_STRIPE_SECRET_KEY: liveKey } }); const m1 = await send(org, S.ev('customer.subscription.updated', S.out.subOut(p.s), p.s.id));
      await org.set({ vars: { ORG_STRIPE_SECRET_KEY: testKey } }); S.key = testKey; const liveEv = { ...S.ev('customer.subscription.updated', S.out.subOut(p.s), p.s.id), livemode: true }, m2 = await send(org, liveEv), calls1 = S.calls.length;
      const m3 = await send(org, S.ev('customer.subscription.updated', S.out.subOut(p.s), p.s.id)); await org.set({ vars: { ORG_STRIPE_SECRET_KEY: apiKey } }); S.key = apiKey;
      ok('an event whose mode is not the key\'s (a live key and a test event, or a test key and a live event) is refused as not-ready (503) before Stripe is asked anything, and the log says so; with the key of its own mode it is taken (review C8)', m1.status === 503 && m1.body.error === 'not-ready' && m2.status === 503 && m2.body.error === 'not-ready' && calls1 === calls0 && org.logs.slice(logs0).filter(l => l.message === 'org webhook mode').length === 2 && m3.status === 200 && m3.body.ok === true && (await seen(t)).state === 'paid', J([m1.body, m2.body, calls1 - calls0, m3.body]));
      // Stripe shows nothing of a subscription for days: nothing changes for 7 days; then, past the period it paid for, it is taken as ended.
      const e2 = await newTeam({ trial: false }), pe2 = await pays(e2); await all(e2, pe2.events); pe2.s.erased = true; const early = [];
      for (let i = 0; i < 8; i++) { await go(DAY + MIN); await org.alarm({ team: e2.tid }); early.push((await seen(e2)).state); }
      pe2.s.erased = false;
      ok('a subscription Stripe shows nothing of is not taken as ended while the period it paid for runs on, however many days that lasts (review C8)', early.length === 8 && early.every(x => x === 'paid'), J(early));
      const e = await newTeam({ trial: false }), pe = await pays(e); await all(e, pe.events);
      const e3 = await newTeam({ trial: false }), pe3 = await pays(e3); await all(e3, pe3.events);
      await to(pe.s.until - DAY); pe.s.erased = true; pe3.s.erased = true; const states = [];
      for (let i = 0; i < 9; i++) { await go(DAY + MIN); await org.alarm({ team: e.tid }); await org.alarm({ team: e3.tid }); states.push((await seen(e)).state); }
      const roE = await bill(e), roE3 = await bill(e3), lookE = (await adminLook(e)).team.subs[0];
      ok('a subscription Stripe shows nothing of is kept as Stripe last showed it, and asked about each day; only when it is still missing 7 days on, and its paid period is over, is it taken as ended (review C8): the owner\'s look shows it cancelled', J(states) === J(['paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'readonly', 'readonly']) && roE.state === 'readonly' && roE3.state === 'readonly' && lookE.status === 'canceled' && org.logs.some(l => l.message === 'org stripe 404 subscriptions'), J([states, roE, lookE]));
      ok('…and the owner\'s look flags it as taken as ended from Stripe showing nothing (`gone`: since when), not only while it is in doubt (`missing`) (X3a, 9)', Number.isFinite(lookE.gone) && lookE.gone > 0 && lookE.gone <= org.now() - 7 * DAY && !('missing' in lookE), J(lookE));
      // On the deletion day each is asked about once more. One Stripe shows again (here the key is put right, and it
      // has renewed) is taken as Stripe shows it: the team is paid, never deleted on old news. One Stripe still shows
      // nothing of was taken as ended by the rule above, and holds the deletion back no longer: the team goes on its day
      // and says what may still be charged (rulings-7, 6: it used to hold it a day at a time for ever).
      pe3.s.erased = false; S.renew(pe3.s);
      await to(Math.max(roE.deleteOn, roE3.deleteOn) - DAY + MIN); await tick(e); await tick(e3); const asked0 = S.calls.length;
      await to(Math.max(roE.deleteOn, roE3.deleteOn) + MIN); await tick(e); await tick(e3);
      const askedE = S.calls.slice(asked0).some(c => c.path === 'subscriptions/' + pe.s.id), goneE = await org.peek({ team: e.tid }), byeE = mailTo(e, /has been deleted/), owedE = (await owedList()).filter(r => r.sub === pe.s.id).map(r => r.why), backE3 = await bill(e3);
      ok('…on the deletion day one taken as ended is asked about once more: shown again (the key put right, renewed), its team is paid and not deleted; still shown nothing of, it holds nothing back and its team goes on its day, its last email and the owner\'s list saying it may still be charged (rulings-7, 6)', askedE && goneE.head === null && byeE.length === 1 && byeE[0].text.includes('A subscription for this team is still being charged') && J(owedE) === J(['uncancelled']) && !org.logs.some(l => l.message === 'org alarm subscription-missing ' + e.tid) && backE3.state === 'paid' && backE3.deleteOn === null && (await org.peek({ team: e3.tid })).head !== null && mailTo(e3, /has been deleted/).length === 0, J([askedE, goneE.head, byeE.length, owedE, backE3]));
      // A subscription still in doubt on the deletion day holds it back, a day at a time, and the log says so; but only
      // until the same rule takes it as ended: one that never paid, 7 days after Stripe first showed nothing of it (and
      // past its start). Here a team whose trial ran out with a first payment that never came (rulings-7, 6).
      const u = await newTeam(), pu = await pays(u, 'base', { status: 'incomplete' }); await all(u, pu.events); const onTrial = (await seen(u)).state;
      await to(u.trialEnds + MIN); await tick(u); const roU = await bill(u);
      await to(roU.deleteOn - 4 * DAY); pu.s.erased = true; const mU = org.now(); await tick(u);
      await to(roU.deleteOn + MIN); await tick(u); const waitsU = await org.peek({ team: u.tid }), saidU = org.logs.some(l => l.message === 'org alarm subscription-missing ' + u.tid);
      const f = await newTeam(), pf = await pays(f); await all(f, pf.events); await go(DAY); await org.set({ vars: { ORG_EMAILS_PER_DAY: '8' } }); await all(f, S.fail(pf.s).events); await tick(f); const failedSent = mailTo(f, /did not go through/).length; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      ok('…a team whose deletion waits past its deletion day holds none of the day\'s notices back after it: with a share of 2 another team\'s notice goes', failedSent === 1, J([failedSent]));
      await to(mU + 6 * DAY); await tick(u); const stillU = await org.peek({ team: u.tid });
      await to(mU + 7 * DAY + 2 * MIN); await tick(u); const goneU = await org.peek({ team: u.tid });
      ok('…a subscription still in doubt on the deletion day holds it back (a day at a time; the log says so), and only until it is taken as ended: for one that never paid, 7 days after Stripe first showed nothing of it; then the team goes (rulings-7, 6)', onTrial === 'trial' && roU.state === 'readonly' && waitsU.head !== null && !waitsU.gone && saidU && stillU.head !== null && goneU.head === null && mailTo(u, /has been deleted/).length === 1, J([onTrial, roU.state, waitsU.head, saidU, stillU.head, goneU.head]));
      // A second guard (X3a, 9): a subscription already over (Stripe showed it cancelled, or the server cancelled it)
      // holds no deletion, whatever mark of doubt it still carries. No route leaves such a mark since X2's fix of the
      // refunded older base (billing.mjs takeSession); an older server could have, so it is planted here.
      const o = await newTeam({ trial: false }), po = await pays(o, 'base', { status: 'incomplete' }); await all(o, po.events); await tick(o);
      const roO = await bill(o), planted = await org.bill(o.tid, po.s.id, { status: 'canceled', missing: org.now() });
      await to(roO.deleteOn + MIN); await tick(o); await sleep(300); await org.settle(); const goneO = await org.peek({ team: o.tid });
      ok('…a subscription already over holds no deletion, even one that still carries a mark of doubt (`missing`): the team goes on its day with its last email, and the log says nothing is held (X3a, 9)', roO.state === 'unpaid' && !!roO.deleteOn && planted.ok && goneO.head === null && !!goneO.gone && !org.logs.some(l => l.message === 'org alarm subscription-missing ' + o.tid) && mailTo(o, /has been deleted/).length === 1, J([roO.state, planted, goneO.head, goneO.gone]));
    }

    /* =========== notices: a team with no address, a warning that is no longer true (review C3, C21) =========== */
    {
      // A team started without its admin's address (allowed: the address comes with a later sign-in). In its last
      // week nothing can be sent: the alarm does not come straight back for it, and the Meter holds it no place.
      const i = ++teams, admin = await org.person(`admin${i}@team${i}.example`); note((await admin.signIn('start')).body); const made = await admin.startTeam({ email: '' });
      const nobody = { admin, tid: admin.tid, T: '/t/' + admin.tid }, ends = made.body.billing.trialEnds, del = noon(ends + 183 * DAY), X = del - 7 * DAY + MIN;
      await to(ends + MIN); await org.alarm({ team: nobody.tid }); await org.alarm({ team: nobody.tid });
      await to(X - 13 * DAY); const other = await newTeam();
      await to(X); await org.set({ vars: { ORG_EMAILS_PER_DAY: '8' } }); const nexts = [];
      for (let k = 0; k < 5; k++) { const a = await org.alarm({ team: nobody.tid }); nexts.push(a.next - Date.now()); }
      const m0 = org.mail.length; await tick(other); await tick(other); const otherSent = org.mail.slice(m0).filter(m => m.to === other.admin.email && /free trial on Vdex ends on/.test(m.subject)).length; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      ok('a team with no admin\'s address in its last week does not run its alarm again and again: each run comes back no sooner than an hour (review C3)', (await org.peek({ team: nobody.tid })).admin === false && nexts.every(n => n > HOUR), J(nexts));
      ok('…and the Meter holds back no place for it: with a share of 2 another team\'s notice goes that day', otherSent === 1, J([otherSent, org.mail.slice(m0).map(m => m.subject)]));
      const qq = await newTeam(); await to(qq.trialEnds - 3 * DAY + MIN); const a1 = await org.alarm({ team: qq.tid }), queuedQ = (await org.peek({ team: qq.tid })).mailq.length, sentQ0 = mailTo(qq, /ends on/).length;
      await org.alarm({ team: qq.tid }); await org.settle(); const sentQ1 = mailTo(qq, /ends on/).length;
      ok('a notice the alarm has just queued is sent by the alarm\'s next run, which comes within seconds, not with the next day\'s', queuedQ === 1 && sentQ0 === 0 && a1.next - Date.now() < 10e3 && sentQ1 === 1, J([queuedQ, sentQ0, a1.next - Date.now(), sentQ1]));
      // A warning that waited for a day with room is not sent once the moment it warns of has gone: S1's queue sends what waits before the alarm looks at the team again.
      const ww = await newTeam(); await to(ww.trialEnds - 3 * DAY + MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await tick(ww);
      const waitingW = (await org.peek({ team: ww.tid })).mailq.filter(q => q.kind === 'trial-ending').length; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      await to(ww.trialEnds + MIN); await org.alarm({ team: ww.tid }); await org.settle(); const endingW = mailTo(ww, /ends on/).length;
      const notesW = (await org.peek({ team: ww.tid })).notes || [], leftW = (await org.peek({ team: ww.tid })).mailq.filter(q => q.kind === 'trial-ending').length;
      ok('a warning that waited past the moment it warns of is not sent when its turn comes: "your free trial ends on" a day that has gone (review C21)', waitingW === 1 && endingW === 0, J([waitingW, endingW]));
      ok('…and it leaves the queue without a word: the queue, which comes to it before the alarm looks at the team again, drops it and notes no email that failed for the team\'s devices', leftW === 0 && !notesW.some(n => n.kind === 'mail-failed'), J([leftW, notesW]));
      // A warning that waited for a day with room is not sent once it is no longer true: the owner gave the trial more days.
      const t = await newTeam(); await to(t.trialEnds + MIN); await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); await tick(t); await tick(t);
      const queued = (await org.peek({ team: t.tid })).mailq.filter(q => q.kind === 'trial-ended').length, more = await adminPost(await signed({ op: 'trial-days', email: t.admin.email, days: 10 }));
      const after = (await org.peek({ team: t.tid })).mailq.length; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } }); await go(DAY); await tick(t); await tick(t); await org.settle();
      ok('a warning still waiting for a day with room is not sent once it is no longer true: the owner gave the trial more days, and "your free trial has ended" never goes, nor is it noted as an email that failed (review C21)', queued === 1 && more.status === 200 && more.body.team.billing.state === 'trial' && after === 0 && mailTo(t, /has ended/).length === 0 && !((await org.peek({ team: t.tid })).notes || []).some(n => n.kind === 'mail-failed'), J([queued, more.status, after, mailTo(t, /has ended/).length]));
    }

    /* ================================== the owner's tools (§10.12) ================================== */
    {
      const t = await newTeam(), look = await adminPost(await signed({ op: 'look', email: '  ' + t.admin.email.toUpperCase() + ' ' }));
      const g = look.body.team;
      ok('the owner looks a team up by its admin\'s address: its state, dates, seats, usage, quota and Stripe ids, and nothing a team wrote', look.status === 200 && look.body.ok === true && g.tid === t.tid && g.billing.state === 'trial' && g.billing.trialEnds === t.trialEnds && g.billing.seats === 10 && g.usage.text > 0 && g.usage.files === 0 && g.made.trial === true && Array.isArray(g.subs) && look.body.trial === 'used' && look.headers.get('access-control-allow-origin') === '*', J(look.body));
      const refusals = [
        ['not signed', await adminPost({ op: 'look', email: t.admin.email, at: org.now() })],
        ['signed by a key that is not the owner\'s', await adminPost(await signed({ op: 'look', email: t.admin.email }, strangerKey, 1))],
        ['signed by the shop\'s key', await adminPost(await signed({ op: 'look', email: t.admin.email }, shopKey, 2))],
        ['signed as a licence request', await adminPost(await signed({ op: 'look', email: t.admin.email }, owner.privateKey, 1, 'admin'))],
        ['11 minutes old', await adminPost(await signed({ op: 'look', email: t.admin.email, at: org.now() - 11 * MIN }))],
        ['11 minutes ahead', await adminPost(await signed({ op: 'look', email: t.admin.email, at: org.now() + 11 * MIN }))],
        ['with no time', await adminPost(await codes.signNote('org-admin', owner.privateKey, 1, { op: 'look', email: t.admin.email }))],
        ['changed after signing', await adminPost({ ...(await signed({ op: 'look', email: 'x@y.example' })), data: JSON.stringify({ op: 'look', email: t.admin.email, at: org.now() }) })],
        ['not JSON', await adminPost('look ' + t.admin.email)],
        ['empty', await adminPost({})],
      ];
      const bodies = new Set(refusals.map(([, r]) => r.status + ' ' + JSON.stringify(r.body)));
      ok('every request the owner did not sign just now is refused in one and the same way, which tells nothing: 401 {"error":"unauthorised"}', bodies.size === 1 && [...bodies][0] === '401 {"error":"unauthorised"}', refusals.filter(([, r]) => r.status !== 401).map(([n, r]) => n + ' ' + r.status + ' ' + J(r.body)).join(', ') || [...bodies].join(' | '));
      const spare = await codes.openKeyFile(spareFile, pass), bySpare = await adminPost(await signed({ op: 'totals' }, spare.privateKey, 9)), pre = await org.fetch('/org/admin', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
      const tot = bySpare.body;
      ok('the spare key signs too; the totals are counts only: trials, the day\'s emails by share, teams by state, the brakes, what is on sale', bySpare.status === 200 && tot.trials.running >= 1 && tot.mail.notice.share === 80000 && tot.teams.some(x => x.kind === 'paid' && x.n >= 1) && tot.teams.some(x => x.kind === 'trial') && tot.sells.base === true && tot.sells.seats === true && tot.plan === 'paid' && !/@|t_[A-Za-z0-9_-]{22}/.test(JSON.stringify(tot)), J(tot));
      ok('the owner\'s page is a local file: its preflight is answered, and only this address under /org sends a cross-origin header', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*' && /POST/.test(pre.headers.get('access-control-allow-methods')) && !(await org.fetch('/org/status')).headers.get('access-control-allow-origin') && !(await org.fetch('/org/price')).headers.get('access-control-allow-origin'));
      // Give a trial more days: once for a note, however often it is sent.
      const note1 = await signed({ op: 'trial-days', email: t.admin.email, days: 7 }), more = await adminPost(note1), same1 = await adminPost(note1), b = await bill(t);
      ok('"Give the trial more days" moves the trial\'s end on, once for one signed request however often it is sent', more.status === 200 && more.body.team.billing.trialEnds === t.trialEnds + 7 * DAY && same1.body.team.billing.trialEnds === t.trialEnds + 7 * DAY && b.trialEnds === t.trialEnds + 7 * DAY && (await org.peek({ meter: 1 })).trials.find(r => r.tid === t.tid).ends === t.trialEnds + 7 * DAY, J([more.body, b.trialEnds - t.trialEnds]));
      const badDays = [await adminPost(await signed({ op: 'trial-days', email: t.admin.email, days: 0 })), await adminPost(await signed({ op: 'trial-days', email: t.admin.email, days: 91 })), await adminPost(await signed({ op: 'trial-days', email: t.admin.email, days: 1.5 })), await adminPost(await signed({ op: 'trial-days', email: paidTeam.admin.email, days: 5 })), await adminPost(await signed({ op: 'nothing', email: t.admin.email })), await adminPost(await signed({ op: 'look' }))];
      const nobody = await adminPost(await signed({ op: 'trial-days', email: 'nobody@nowhere.example', days: 5 })), lookNobody = await adminPost(await signed({ op: 'look', email: 'nobody@nowhere.example' })), lookMember = await adminPost(await signed({ op: 'look', email: paidTeam.mel.email }));
      ok('…1 to 90 whole days, for a team that is not paid for; an address that is no team\'s admin is said to be none (a member is said to be a member, and no more)', badDays.every(r => r.status === 400) && badDays[3].body.why === 'paid' && nobody.status === 404 && lookNobody.status === 200 && lookNobody.body.team === null && lookNobody.body.member === false && lookNobody.body.trial === 'free' && lookMember.body.team === null && lookMember.body.member === true, J([badDays.map(r => r.status), nobody.status, lookNobody.body, lookMember.body]));
      // A trial that has ended, read-only: more days start it again from today.
      const t2 = await newTeam(); await to(t2.trialEnds + 2 * DAY); await tick(t2); const ro = await bill(t2), at = org.now();
      const back = (await adminPost(await signed({ op: 'trial-days', email: t2.admin.email, days: 10 }))).body.team.billing;
      ok('more days for a trial that has ended start it again from today: editable, and no deletion day', ro.state === 'readonly' && back.state === 'trial' && lands(back.trialEnds, at, 10) && back.deleteOn === null && (await push(t2.admin)).ok === true, J(back));
      // Allow one more start: the address's trial mark is cleared.
      await go(DAY);
      const t3 = await newTeam(); await t3.admin.sync();
      const entry = await t3.admin.entry('end', {}), asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: t3.admin.ip, body: { email: t3.admin.email, purpose: 'forget' } });
      const endRes = await t3.admin.api('POST', t3.T + '/end', { entry, code: await org.codeFor(t3.admin.email, { after: asked - 50 }) }), used = (await t3.admin.api('POST', '/teams/check')).body;
      const allow = await adminPost(await signed({ op: 'allow-start', email: t3.admin.email })), free = (await t3.admin.api('POST', '/teams/check')).body;
      ok('"Allow one more start" clears an address\'s trial mark: after deleting its team it may start one more with a free trial', endRes.status === 200 && used.trial === 'used' && allow.status === 200 && allow.body.trial === 'free' && free.trial === 'free', J([endRes.body, used, allow.body, free]));
    }

    /* ============ a team its admin deletes: its subscriptions are cancelled before its data goes ============ */
    {
      // POST /t/:t/end with a fresh code and the signed `end` entry, as the admin's Vdex sends it.
      const endTeam = async (t, entry) => { const asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: t.admin.ip, body: { email: t.admin.email, purpose: 'forget' } }); return t.admin.api('POST', t.T + '/end', { entry, code: await org.codeFor(t.admin.email, { after: asked - 50 }) }); };
      const t = await newTeam(), p = await pays(t), seats = await (async () => { await all(t, p.events); const q = await pays(t, 'seats', { qty: 2 }); await all(t, q.events); return q; })(); await t.admin.sync();
      // Each Add seats is a subscription of its own, and deleting a team cancels each one: a team holds at most so many.
      await org.set({ limits: { seatSubsMax: 1 } }); const capped = await t.admin.api('POST', t.T + '/buy', { kind: 'seats' }); await org.set({ limits: { seatSubsMax: null } }); const uncapped = await t.admin.api('POST', t.T + '/buy', { kind: 'seats' });
      ok('a team holds at most so many seat subscriptions (20; here 1): Add seats is then refused (400, `seat-subs`), so deleting a team makes a bounded number of cancellations (review 24)', capped.status === 400 && capped.body.why === 'seat-subs' && uncapped.status === 200, J([capped.status, capped.body, uncapped.status]));
      const ended = await endTeam(t, await t.admin.entry('end', {})), owed = (await owedList()).filter(r => r.tid === t.tid);
      ok('when its admin deletes a team the server first cancels every subscription the team has at Stripe, at once: nobody is charged for a team that is gone', ended.status === 200 && p.s.status === 'canceled' && seats.s.status === 'canceled' && S.cancelled.includes(p.s.id) && S.cancelled.includes(seats.s.id) && !(await org.peek({ meter: 1 })).subs.some(r => r.tid === t.tid), J([ended.body, p.s.status, seats.s.status]));
      ok('…the server refunds nothing: what was paid for the time not used is on the owner\'s list (team, subscription, the amount and the day as Stripe gives them), and the log names the team and no more', owed.length === 2 && owed.every(r => r.why === 'ended' && r.currency === 'usd' && Math.abs(r.paid - t.at) < HOUR) && owed.find(r => r.sub === p.s.id).amount === 100000 && owed.find(r => r.sub === seats.s.id).amount === 20000 && org.logs.filter(l => l.message === 'org owed ' + t.tid).length === 2 && !org.logs.some(l => l.message.includes(p.s.id) || l.message.includes(seats.s.id)), J(owed));
      // What Stripe then sends about the cancelled subscription, and a payment that still names the team (a ticket of
      // its last minutes, or a checkout page left open): the first changes nothing; the second pays for nothing.
      const r1 = await send(org, S.ev('customer.subscription.deleted', S.out.subOut(p.s), p.s.id)), cancels0 = S.cancelled.length;
      const stray = S.pay({ ref: t.tid + 'A'.repeat(16), link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false }), r2 = await send(org, stray.events[0]), r2b = await send(org, stray.events[0]);
      await go(8 * DAY); await org.alarm({ team: t.tid }); const left = await org.peek({ team: t.tid });
      const stray2 = S.pay({ ref: t.tid + 'B'.repeat(16), link: links.seats, kind: 'seats', tid: t.tid, at: org.now(), qty: 3, counted: false }), r3 = await send(org, stray2.events[2]), owedGone = (await owedList()).filter(r => r.why === 'gone');
      ok('an event for a team its admin has deleted is answered 200 and changes nothing, in the week its log is kept and after', r1.status === 200 && r2.status === 200 && r2.body.ignored === 'no-team' && r2b.status === 200 && r3.status === 200 && left.head === null && org.logs.some(l => l.message === 'org webhook team-ended ' + t.tid), J([r1.body, r2.body, r3.body]));
      ok('a payment that names a team that is gone pays for nothing: its subscription is cancelled at once (found by its checkout\'s event, or by any later event of the subscription), once, and what was paid is on the owner\'s list', stray.s.status === 'canceled' && stray2.s.status === 'canceled' && S.cancelled.length === cancels0 + 2 && owedGone.some(r => r.sub === stray.s.id && r.tid === t.tid && r.amount === 100000) && owedGone.some(r => r.sub === stray2.s.id && r.amount === 30000), J([stray.s.status, stray2.s.status, S.cancelled.length - cancels0, owedGone]));
      // Stripe cannot be reached: the team is not deleted, and nothing is half done. The admin tries again later.
      const t2 = await newTeam(), p2 = await pays(t2); await all(t2, p2.events); await t2.admin.sync(); const entry2 = await t2.admin.entry('end', {});
      S.down = 503; const wait = await endTeam(t2, entry2), there = await org.peek({ team: t2.tid }), still = await t2.admin.sync(); S.down = 0;
      const stale = await newTeam(), ps = await pays(stale); await all(stale, ps.events); await stale.admin.sync(); const old = await stale.admin.entry('end', {}); await stale.admin.invite('one@more.example');
      const refusedOld = await endTeam(stale, old);
      ok('while Stripe cannot be asked the team is not deleted (500, and the admin tries again): no team goes while its subscription may run on; an `end` that is refused for its place in the log cancels nothing either', wait.status === 500 && there.head !== null && !there.going && still.status === 200 && p2.s.status === 'active' && refusedOld.status !== 200 && ps.s.status === 'active' && (await bill(stale)).state === 'paid', J([wait.status, there.head, still.status, p2.s.status, refusedOld.status, ps.s.status]));
      const done2 = await endTeam(t2, entry2);
      // Stripe refuses the cancellation (403: the key has no "Subscriptions: Write", or the account may not cancel by
      // the API): the team is deleted as its admin asked, and both the owner and the admin are told what still runs.
      const t3 = await newTeam(), p3 = await pays(t3); await all(t3, p3.events); await t3.admin.sync();
      S.noCancel = true; const done3 = await endTeam(t3, await t3.admin.entry('end', {})); S.noCancel = false;
      const told3 = org.mail.filter(m => m.to === t3.admin.email && /still being charged/.test(m.subject)), owed3 = (await owedList()).filter(r => r.tid === t3.tid);
      ok('…then it is deleted, and its subscription cancelled first', done2.status === 200 && p2.s.status === 'canceled' && (await org.peek({ team: t2.tid })).going !== undefined, J([done2.status, p2.s.status]));
      ok('if Stripe refuses the cancellation (403) the team is deleted all the same; the log and the owner\'s list say that a subscription is still being charged, and the admin gets one email that says how to stop it', done3.status === 200 && p3.s.status === 'active' && org.logs.some(l => l.message === 'org subscription-outlives-team ' + t3.tid) && org.logs.some(l => l.message === 'org stripe 403 cancel') && owed3.length === 1 && owed3[0].sub === p3.s.id && owed3[0].why === 'uncancelled' && owed3[0].amount === 100000 && told3.length === 1 && told3[0].text.includes('A subscription for this team is still being charged: to stop it, sign in at Link with the address you paid with and cancel it.') && plain(told3[0], t3), J([done3.status, p3.s.status, owed3, told3.length]));
      // …and when no notice has a place that day (the team cannot wait for one), the email does not go, and the log
      // says so with the line the deletion day writes (X3a, 12).
      const t4 = await newTeam(), p4 = await pays(t4); await all(t4, p4.events); await t4.admin.sync(); const entry4 = await t4.admin.entry('end', {});
      const asked4 = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: t4.admin.ip, body: { email: t4.admin.email, purpose: 'forget' } }); const code4 = await org.codeFor(t4.admin.email, { after: asked4 - 50 });
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '0' } }); S.noCancel = true; const done4 = await t4.admin.api('POST', t4.T + '/end', { entry: entry4, code: code4 }); S.noCancel = false; await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' } });
      await org.settle(); const told4 = org.mail.filter(m => m.to === t4.admin.email && /still being charged/.test(m.subject)).length;
      ok('…and if that day has no place left for the email, the team is still deleted, no email goes, and the log says the admin was not told (`org alarm deleted-untold`), as on the deletion day (X3a, 12)', done4.status === 200 && p4.s.status === 'active' && told4 === 0 && org.logs.some(l => l.message === 'org alarm deleted-untold ' + t4.tid) && org.logs.some(l => l.message === 'org subscription-outlives-team ' + t4.tid), J([done4.status, p4.s.status, told4]));
      // The owner has refunded by hand: the entry is taken off the list.
      const gone3 = (owed3[0] || {}).sub, offList = await adminPost(await signed({ op: 'owed-done', sub: gone3 })), badSub = await adminPost(await signed({ op: 'owed-done', sub: 'x' }));
      ok('the owner takes a subscription off the list once it has been seen to (`owed-done`)', offList.status === 200 && !(offList.body.owed || []).some(r => r.sub === gone3) && (offList.body.owed || []).some(r => r.tid === t.tid) && badSub.status === 400, J([offList.status, badSub.status]));
    }

    /* ==== the second review: a cancellation Stripe refuses, an `end` the log refuses, a claim half done (review 2) ==== */
    {
      const endTeam = async (t, entry) => { const asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: t.admin.ip, body: { email: t.admin.email, purpose: 'forget' } }); return t.admin.api('POST', t.T + '/end', { entry, code: await org.codeFor(t.admin.email, { after: asked - 50 }) }); };
      const CHARGED = 'A subscription for this team is still being charged: to stop it, sign in at Link with the address you paid with and cancel it.';
      // Stripe answers a cancellation with 400 (an account that may not cancel by the API may be told so that way, not
      // only with 403): a refusal like any other. The admin's delete goes through, the deletion day goes through, and a
      // payment for nothing is answered and listed as still being charged; none of them waits for ever.
      const a = await newTeam(), pa = await pays(a); await all(a, pa.events); await a.admin.sync();
      S.failCancel = 429; const busyA = await endTeam(a, await a.admin.entry('end', {})), keptA = await org.peek({ team: a.tid }); S.failCancel = 0;
      ok('a cancellation Stripe answers "too many requests" (429) is not a refusal but a wait: the admin\'s delete is refused (500), and the team and its subscription stay, for the admin to try again', busyA.status === 500 && keptA.head !== null && !keptA.going && pa.s.status === 'active', J([busyA.status, keptA.head, pa.s.status]));
      // Stripe fails part way through the cancellations (review 24): the team stays and takes writes again, and the admin
      // is told which of its subscriptions were cancelled already; the next try cancels the rest and deletes the team.
      const eh = await newTeam(), peh = await pays(eh); await all(eh, peh.events); const qeh = await pays(eh, 'seats', { qty: 2 }); await all(eh, qeh.events); await eh.admin.sync();
      S.failCancelFor = new Set([qeh.s.id]); const half = await endTeam(eh, await eh.admin.entry('end', {})); S.failCancelFor = null;
      const keptEh = await org.peek({ team: eh.tid }), afterEh = await eh.admin.invite('after@crew.example'), doneEh = await endTeam(eh, await eh.admin.entry('end', {}));
      ok('if Stripe fails part way through an admin\'s delete, the team stays (500), its writes are taken again, and the admin is told which subscriptions were cancelled already; the next try cancels the rest and deletes it', half.status === 500 && J(half.body.cancelled) === J([peh.s.id]) && peh.s.status === 'canceled' && keptEh.head !== null && !keptEh.going && afterEh.res.status === 200 && doneEh.status === 200 && qeh.s.status === 'canceled', J([half.status, half.body, peh.s.status, keptEh.going, afterEh.res.status, doneEh.status, qeh.s.status]));
      // While the delete waits for Stripe, the team's writes are refused at once, never held in its queue.
      const w = await newTeam(), pw = await pays(w); await all(w, pw.events); await w.admin.sync(); const entryW = await w.admin.entry('end', {});
      const askedW = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: w.admin.ip, body: { email: w.admin.email, purpose: 'forget' } }); const codeW = await org.codeFor(w.admin.email, { after: askedW - 50 });
      S.slowCancel = 4000; const endW = w.admin.api('POST', w.T + '/end', { entry: entryW, code: codeW }); await sleep(1200);
      const w1 = Date.now(), invW = await w.admin.invite('during@crew.example'), buyW = await w.admin.api('POST', w.T + '/buy', { kind: 'seats' }), pushW = await w.admin.push('booking:bend', { id: 'bend', title: 'A shoot', date: '2027-01-10' }), tookW = Date.now() - w1, rw = await endW; S.slowCancel = 0;
      const pushRefused = (pushW.status === 429 && pushW.body.why === 'ending') || (!!pushW.result && pushW.result.error === 'busy' && pushW.result.why === 'ending');
      ok('while an admin\'s delete waits for Stripe to cancel, the team\'s writes (a log entry, a record, a Buy) are refused at once (429 `busy`, why `ending`, with a time to try again), never held in its queue; then the delete goes through (review 24)', rw.status === 200 && invW.res.status === 429 && invW.res.body.why === 'ending' && invW.res.body.retry > 0 && buyW.status === 429 && buyW.body.why === 'ending' && pushRefused && tookW < 2000 && pw.s.status === 'canceled', J([rw.status, invW.res.status, invW.res.body, buyW.status, pushW.status, pushW.result, tookW, pw.s.status]));
      S.failCancel = 400; const endA = await endTeam(a, await a.admin.entry('end', {})); S.failCancel = 0;
      const owedA = (await owedList()).filter(r => r.tid === a.tid), toldA = org.mail.filter(m => m.to === a.admin.email && /still being charged/.test(m.subject));
      ok('if Stripe refuses a cancellation with any refusal of its own (here 400, not 403) the admin\'s delete goes through all the same: the owner\'s list says the subscription is still being charged, and the admin gets the email that says how to stop it', endA.status === 200 && (await org.peek({ team: a.tid })).going !== undefined && pa.s.status === 'active' && owedA.length === 1 && owedA[0].why === 'uncancelled' && toldA.length === 1 && org.logs.some(l => l.message === 'org stripe 400 cancel') && org.logs.some(l => l.message === 'org subscription-outlives-team ' + a.tid), J([endA.status, endA.body, owedA, toldA.length]));
      const b = await newTeam({ trial: false }), pb = await pays(b); await all(b, pb.events); await deliver(b, S.refund(pb.i).events[0]); await tick(b); await tick(b);
      const rob = await bill(b); await to(rob.deleteOn + MIN); S.failCancel = 400; await tick(b); await sleep(300); await org.settle(); S.failCancel = 0;
      const goneB = await org.peek({ team: b.tid }), byeB = mailTo(b, /has been deleted/), owedB = (await owedList()).filter(r => r.tid === b.tid);
      ok('…the deletion day goes through too: the team is deleted on its day, its last email says what still runs, and the owner\'s list has it, instead of the alarm coming back every hour for ever', rob.state === 'readonly' && goneB.head === null && byeB.length === 1 && byeB[0].text.includes(CHARGED) && owedB.some(r => r.sub === pb.s.id && r.why === 'uncancelled') && pb.s.status === 'active', J([rob.state, goneB.head, byeB.length, owedB]));
      const c = await newTeam(), stray = S.pay({ ref: c.tid + 'C'.repeat(16), link: links.base, kind: 'base', tid: c.tid, at: org.now(), counted: false });
      S.failCancel = 400; const rc = await send(org, stray.events[0]); S.failCancel = 0; const owedC = (await owedList()).find(r => r.sub === stray.s.id);
      ok('…and a payment that pays for nothing is answered (200), not refused until Stripe gives up: the owner\'s list says it is still being charged, not that it was cancelled', rc.status === 200 && rc.body.ignored === 'no-ticket' && stray.s.status === 'active' && !!owedC && owedC.why === 'uncancelled' && owedC.amount === 100000, J([rc.status, rc.body, owedC]));

      // An `end` the log then refuses (the admin's clock 20 minutes ahead; a signature that does not hold; a time not
      // after the last entry's) cancels nothing: the team stays, paid, with its subscription running.
      const e = await newTeam(), pe = await pays(e); await all(e, pe.events); await e.admin.sync(); const calls0 = S.cancelled.length, logs0 = org.logs.length;
      const ahead = await org.K.log.append(e.admin.state, e.admin.dev, 'end', {}, org.now() + 20 * MIN), good = await e.admin.entry('end', {});
      const flip = s => s.slice(0, 20) + (s[20] === 'A' ? 'B' : 'A') + s.slice(21), badSig = { ...good, sig: flip(good.sig) };
      const early = { ...good, at: e.admin.state.at }; delete early.sig; early.sig = await e.admin.dev.sign('log', early);
      const refusedE = [await endTeam(e, ahead), await endTeam(e, badSig), await endTeam(e, early)], stillE = await bill(e), mapped = (await org.peek({ meter: 1 })).subs.some(r => r.tid === e.tid);
      ok('an `end` that the log refuses (an entry 20 minutes ahead of the server\'s clock, a signature that does not hold, a time not after the last entry\'s) cancels nothing: the team stays paid, its subscription runs on at Stripe and in the Meter, and nothing goes on the owner\'s list', refusedE.every(r => r.status === 422) && refusedE[0].body.why === 'time' && pe.s.status === 'active' && S.cancelled.length === calls0 && mapped && stillE.state === 'paid' && !org.logs.slice(logs0).some(l => l.message === 'org owed ' + e.tid), J([refusedE.map(r => r.status + ' ' + J(r.body)), pe.s.status, mapped, stillE.state]));
      const endE = await endTeam(e, await e.admin.entry('end', {}));
      ok('…and the same team\'s `end`, sent right, is taken: its subscription is cancelled and the team goes', endE.status === 200 && pe.s.status === 'canceled', J([endE.status, pe.s.status]));
      // An admin whose share of the team's day is used up (a day of 4 requests here, so a quarter is one, and its sync
      // has taken it) is refused an ordinary request, and still deletes the team: the subscription is cancelled before
      // the log takes the `end`, so the log must not then refuse it for the day and leave the team without it.
      const hd = await newTeam(), phd = await pays(hd); await all(hd, phd.events); await hd.admin.sync();
      const entryD = await hd.admin.entry('end', {}); await org.set({ limits: { requestsDay: 4 } });
      const joinsD = await hd.admin.api('GET', hd.T + '/joins'), lookD = await hd.admin.api('GET', hd.T + '/billing'), endD = await endTeam(hd, entryD); await org.set({ limits: { requestsDay: null } });
      ok('an admin whose share of the team\'s day is used up is refused what does not put the team right (`busy-day`), still has the billing look, and still deletes the team: the `end` is not refused for the day once its subscription has been cancelled', joinsD.status === 429 && joinsD.body.error === 'busy-day' && lookD.status === 200 && endD.status === 200 && phd.s.status === 'canceled' && (await org.peek({ team: hd.tid })).going !== undefined, J([joinsD.status, lookD.status, lookD.body.error, endD.status, endD.body, phd.s.status]));

      // The alarm finds a payment whose event is late, and Stripe fails the cancellation of the older base that was
      // refunded: the payment is taken, and the cancellation waits in the team's queue of cancellations (review 24); when
      // the payment's event comes the cancellation is tried again at once. Never half: the new base counted and the old
      // one forgotten, to be charged again next year.
      const f = await newTeam({ trial: false }), pf = await pays(f); await all(f, pf.events); await deliver(f, S.refund(pf.i).events[0]); await org.flush(); // (the alarm the refund set runs before anyone can buy again)
      const kf = await ticket(f), pg = S.pay({ ref: kf.ref, link: links.base, kind: 'base', tid: f.tid, at: org.now() });
      await go(6 * MIN); S.failCancel = 503; await tick(f); S.failCancel = 0; const midF = await seen(f), qF = (await org.peek({ team: f.tid })).count.cancelq, oldF = pf.s.status;
      const rf = await deliver(f, pg.events[0]), endF = await bill(f), pageF = await org.fetch(kf.p);
      ok('when the alarm takes a payment whose event is late and Stripe fails to cancel the refunded older base, the payment is taken and the cancellation waits in the team\'s queue; when its event comes the cancellation is made: the old base cancelled, the new one the team\'s, the ticket spent (review 24)', midF.state === 'paid' && qF === 1 && oldF === 'active' && rf.status === 200 && rf.body.sub === 'base' && pf.s.status === 'canceled' && endF.state === 'paid' && endF.base.sub === pg.s.id && pageF.status === 409 && /This payment is done/.test(String(pageF.body)), J([midF.state, rf.body, pf.s.status, endF.state, pageF.status]));
      // Stripe refused to cancel the refunded base when the new one was taken; a later event of the new payment (here
      // the checkout's "payment succeeded") tries again.
      const g = await newTeam({ trial: false }), pgg = await pays(g); await all(g, pgg.events); await deliver(g, S.refund(pgg.i).events[0]);
      const kg = await ticket(g), ph = S.pay({ ref: kg.ref, link: links.base, kind: 'base', tid: g.tid, at: org.now() }); S.noCancel = true; await all(g, ph.events); S.noCancel = false; const keptOld = pgg.s.status;
      const listedG = async () => (await owedList()).filter(r => r.sub === pgg.s.id).map(r => r.why), beforeG = await listedG();
      const rg = await deliver(g, S.ev('checkout.session.async_payment_succeeded', S.out.csOut(ph.c), ph.s.id)), endG = await bill(g), afterG = await listedG();
      ok('…and a refunded older base Stripe would not let the server cancel when the new one was taken is cancelled at the new payment\'s next event', keptOld === 'active' && rg.status === 200 && pgg.s.status === 'canceled' && endG.state === 'paid' && endG.base.sub === ph.s.id, J([keptOld, rg.body, pgg.s.status, endG.state]));
      ok('…and the owner\'s list, which said it was still being charged, no longer does once that later cancellation went through (rulings-7, 5)', J(beforeG) === J(['uncancelled']) && afterG.length === 0, J([beforeG, afterG]));
      // One with money on the list that Stripe would not cancel at first: once it is cancelled, the money stays on the
      // list, under the reason it was cancelled, and no longer as still being charged.
      const hm = await newTeam(), stray2 = S.pay({ ref: hm.tid + 'D'.repeat(16), link: links.base, kind: 'base', tid: hm.tid, at: org.now(), counted: false });
      S.noCancel = true; await send(org, stray2.events[0]); S.noCancel = false; const listedS = async () => (await owedList()).filter(r => r.sub === stray2.s.id).map(r => [r.why, r.amount]), beforeS = await listedS();
      const peekM = await org.peek({ meter: 1 });
      ok('the Meter\'s look for the specs shows the owner\'s list and the last weeks (rulings-7, 10)', Array.isArray(peekM.owed) && peekM.owed.some(r => r.sub === stray2.s.id && r.why === 'uncancelled') && Array.isArray(peekM.lastweek), J([peekM.owed && peekM.owed.length, peekM.lastweek]));
      const rs = await send(org, S.ev('customer.subscription.updated', S.out.subOut(stray2.s), stray2.s.id)), afterS = await listedS();
      ok('…one with money on it that Stripe would not cancel at first: once a later try cancels it, the money stays on the list under the reason it was cancelled, no longer as still being charged (rulings-7, 5)', J(beforeS) === J([['uncancelled', 100000]]) && stray2.s.status === 'canceled' && J(afterS) === J([['no-ticket', 100000]]), J([beforeS, rs.status, rs.body, stray2.s.status, afterS]));

      // The admin pays twice under one ticket, and opens Team before the events come, while Stripe fails the
      // cancellation of the other payment: the one taken is kept at once, and the events that follow cancel the other only.
      const h = await newTeam(), kh = await ticket(h), h1 = S.pay({ ref: kh.ref, link: links.base, kind: 'base', tid: h.tid, at: org.now() }), h2 = S.pay({ ref: kh.ref, link: links.base, kind: 'base', tid: h.tid, at: org.now() + 1e3, counted: false });
      S.failCancel = 500; const lookH = await bill(h); S.failCancel = 0;
      const rh = await all(h, [...h1.events, ...h2.events]), endH = await bill(h), owedH = (await owedList()).filter(r => r.tid === h.tid);
      const kept = [h1.s, h2.s].filter(s => s.status === 'active'), dropped = [h1.s, h2.s].filter(s => s.status === 'canceled');
      ok('two payments under one ticket, the admin\'s look between them and their events, Stripe failing the other\'s cancellation: one is the team\'s at once, and its own event never cancels it; the other alone is cancelled and listed', lookH.state === 'paid' && rh.every(r => r.status === 200) && kept.length === 1 && dropped.length === 1 && endH.state === 'paid' && endH.base.sub === kept[0].id && owedH.length === 1 && owedH[0].sub === dropped[0].id && owedH[0].why === 'no-ticket', J([lookH.state, rh.map(r => r.body), kept.length, dropped.length, endH.state, owedH]));

      // A subscription Stripe showed as cancelled, and then (for one event) as nothing at all: Stripe cannot bring a
      // cancelled one back, so that casts no doubt on it, and the team is deleted on its day.
      const m = await newTeam({ trial: false }), pm = await pays(m); await all(m, pm.events); await all(m, S.end(pm.s, 'canceled', org.now()).events);
      pm.s.erased = true; const rm = await send(org, S.ev('customer.subscription.updated', S.out.subOut(pm.s), pm.s.id)); pm.s.erased = false;
      const lookM = ((await adminLook(m)).team.subs || []).find(s => s.sub === pm.s.id) || {}, rom = await bill(m);
      await to(rom.deleteOn + MIN); await tick(m); await sleep(300); await org.settle(); const goneM = await org.peek({ team: m.tid });
      ok('a cancelled subscription that Stripe once showed nothing of is not thereby in doubt: the team is deleted on its day, with its last email, not kept a day at a time for ever', rm.status === 200 && lookM.status === 'canceled' && !lookM.missing && rom.state === 'readonly' && goneM.head === null && mailTo(m, /has been deleted/).length === 1 && !org.logs.some(l => l.message === 'org alarm subscription-missing ' + m.tid), J([rm.body, lookM, rom.state, goneM.head]));

      // An over-seats warning waits for a day with room (here none for days) past the day it names. Taken out of the
      // queue at that moment, it is neither sent nor noted to the team's devices as an email that failed.
      await org.set({ limits: { baseSeats: 1 } });
      const o = await newTeam(), po = await pays(o); await all(o, po.events); const qo = await pays(o, 'seats', { qty: 1 }); await all(o, qo.events);
      const join = async email => { const inv = await o.admin.invite(email), p = await org.person(email); note((await p.signIn('join')).body); await p.join(o.tid, inv.mid, { email }); await o.admin.admit(p.req); await p.joined(); return p; };
      await join('kim@crew.example'); await join('lou@crew.example'); await all(o, S.end(qo.s, 'canceled', org.now()).events); const overO = await bill(o);
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '3' } }); const queuedO = [];
      for (let k = 0; k < 400; k++) { // each alarm when it falls due, as Cloudflare runs them
        const r = await org.alarm({ team: o.tid }); queuedO.push(((await org.peek({ team: o.tid })).mailq || []).filter(q => q.kind === 'over-seats').length);
        const next = r && r.next ? r.next - Date.now() + org.now() : null; if (!next || next > overO.over.readonlyOn + 2 * DAY) break; await to(next);
      }
      await to(overO.over.readonlyOn + 2 * DAY); await org.alarm({ team: o.tid }); await org.settle(); await org.set({ vars: { ORG_EMAILS_PER_DAY: '300000' }, limits: { baseSeats: null } });
      const notesO = (await org.peek({ team: o.tid })).notes || [], leftO = ((await org.peek({ team: o.tid })).mailq || []).filter(q => q.kind === 'over-seats').length;
      ok('an over-seats warning that waited for room past the day it names is taken out of the queue at that moment: it is not sent, and the team\'s devices are not told an email failed (review 2, C21)', !!overO.over && Math.max(...queuedO) >= 1 && leftO === 0 && mailTo(o, /more members than seats/).length === 0 && !notesO.some(n => n.kind === 'mail-failed'), J([Math.max(...queuedO), leftO, notesO]));
    }

    /* ====== a cancellation that waited for Stripe is looked at again before it is made (the final review of X4) ====== */
    {
      const endTeam = async (t, entry) => { const asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: t.admin.ip, body: { email: t.admin.email, purpose: 'forget' } }); return t.admin.api('POST', t.T + '/end', { entry, code: await org.codeFor(t.admin.email, { after: asked - 50 }) }); };
      const queued = async t => (await org.peek({ team: t.tid })).count.cancelq;
      // The deletion day decides to cancel a base Stripe still shows as unpaid; Stripe does not answer. Before the try
      // that would make it, the buyer pays the open invoice at Link, and its events come: the team is paid, and the
      // cancellation is no longer made.
      const d = await newTeam(); await go(15 * DAY); const pd = await pays(d); await all(d, pd.events); await all(d, S.fail(pd.s).events); await all(d, S.end(pd.s, 'unpaid').events);
      const rod = await bill(d); await to(rod.deleteOn + MIN); S.failCancel = 503; await tick(d); S.failCancel = 0; const waitD = await org.peek({ team: d.tid }), qD = waitD.count.cancelq;
      await go(10 * MIN); const rd = await all(d, S.recover(pd.s).events); await go(10 * MIN); await tick(d); await tick(d);
      const endD = await bill(d), owedD = (await owedList()).filter(r => r.sub === pd.s.id);
      ok('a deletion-day cancellation Stripe did not answer is not made once the team has paid meanwhile (the open invoice paid at Link): the subscription runs on, the team is paid and kept, nothing waits in its queue of cancellations, and nothing is on the owner\'s list', rod.state === 'readonly' && waitD.head !== null && qD === 1 && rd.every(r => r.status === 200) && pd.s.status === 'active' && endD.state === 'paid' && endD.deleteOn === null && (await org.peek({ team: d.tid })).head !== null && (await queued(d)) === 0 && owedD.length === 0, J([rod.state, qD, rd.map(r => r.status), pd.s.status, endD.state, owedD]));
      // …and the same when the payment's event is lost: the alarm asks Stripe on the deletion day before any try.
      const dl = await newTeam(); await go(15 * DAY); const pdl = await pays(dl); await all(dl, pdl.events); await all(dl, S.fail(pdl.s).events); await all(dl, S.end(pdl.s, 'unpaid').events);
      const rodl = await bill(dl); await to(rodl.deleteOn + MIN); S.failCancel = 503; await tick(dl); S.failCancel = 0; const qDl = await queued(dl);
      S.recover(pdl.s); await go(10 * MIN); await tick(dl); await tick(dl); const endDl = await bill(dl);
      ok('…and when the payment\'s event never comes, the alarm that would try again asks Stripe first: the team is paid and kept, its subscription runs on', qDl === 1 && pdl.s.status === 'active' && endDl.state === 'paid' && (await org.peek({ team: dl.tid })).head !== null && (await queued(dl)) === 0, J([qDl, pdl.s.status, endDl.state]));
      // The admin's delete fails because Stripe does not answer: the admin is told nothing has ended, and nothing then
      // does: no later alarm or event cancels the team's subscription, and the owner's list owes nothing for it.
      const e = await newTeam(), pe = await pays(e); await all(e, pe.events); await e.admin.sync();
      S.failCancel = 503; const failE = await endTeam(e, await e.admin.entry('end', {})); S.failCancel = 0; const qE = await queued(e);
      await go(30 * MIN); await tick(e); await deliver(e, S.ev('customer.subscription.updated', S.out.subOut(pe.s), pe.s.id)); await go(7 * HOUR); await tick(e);
      const endE = await bill(e), owedE = (await owedList()).filter(r => r.sub === pe.s.id);
      ok('an admin\'s delete that fails because Stripe does not answer ("nothing has ended") leaves nothing to be cancelled later: the subscription runs on through the team\'s alarms and Stripe\'s events, the team stays paid, and the owner\'s list owes nothing for it', failE.status === 500 && J(failE.body.cancelled) === '[]' && qE === 0 && pe.s.status === 'active' && endE.state === 'paid' && owedE.length === 0 && (await queued(e)) === 0, J([failE.status, failE.body, qE, pe.s.status, endE.state, owedE]));
      // A delete that fails part way: what was cancelled stays cancelled (the admin is told which), the rest runs on.
      const h = await newTeam(), ph = await pays(h); await all(h, ph.events); const qh = await pays(h, 'seats', { qty: 2 }); await all(h, qh.events); await h.admin.sync();
      S.failCancelFor = new Set([qh.s.id]); const half = await endTeam(h, await h.admin.entry('end', {})); S.failCancelFor = null;
      await go(7 * HOUR); await tick(h); const owedH = (await owedList()).filter(r => r.sub === qh.s.id);
      ok('…and one that fails part way leaves the subscriptions it did not cancel running, through later alarms, with nothing on the owner\'s list for them', half.status === 500 && J(half.body.cancelled) === J([ph.s.id]) && ph.s.status === 'canceled' && qh.s.status === 'active' && owedH.length === 0 && (await queued(h)) === 0, J([half.status, half.body, qh.s.status, owedH]));
      // A refunded older base whose cancellation still waits for Stripe when the admin's delete fails: the delete takes
      // back only what it decided itself; the older base is still cancelled once Stripe answers.
      const rb = await newTeam({ trial: false }), prb = await pays(rb); await all(rb, prb.events); await deliver(rb, S.refund(prb.i).events[0]); await org.flush();
      const krb = await ticket(rb), pnb = S.pay({ ref: krb.ref, link: links.base, kind: 'base', tid: rb.tid, at: org.now() });
      S.failCancelFor = new Set([prb.s.id]); await all(rb, pnb.events); S.failCancelFor = null; const qRb = await queued(rb);
      S.failCancel = 503; const failRb = await endTeam(rb, await rb.admin.entry('end', {})); S.failCancel = 0;
      await go(7 * HOUR); await tick(rb); const endRb = await bill(rb);
      ok('…and a cancellation decided for another reason before a delete that failed (a refunded older base) is still made: the delete takes back only its own', qRb === 1 && failRb.status === 500 && prb.s.status === 'canceled' && pnb.s.status === 'active' && endRb.state === 'paid' && (await queued(rb)) === 0, J([qRb, failRb.status, prb.s.status, pnb.s.status, endRb.state]));
      // A cancellation Stripe did not answer, and then nothing is on sale (the owner unset the Buy address): no billing
      // deadline runs meanwhile, but the cancellation already decided is still made by the team's alarm.
      const fz = await newTeam(), pfz = await pays(fz); await all(fz, pfz.events);
      const strayZ = S.pay({ ref: fz.tid + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: fz.tid, at: org.now(), counted: false });
      S.failCancel = 500; const rz = await deliver(fz, strayZ.events[0]); S.failCancel = 0; const qz = await queued(fz);
      await org.set({ vars: { ...SHOP, ORG_BUY_URL: '' } }); await go(3 * MIN); await tick(fz); const doneZ = await org.peek({ team: fz.tid }); await org.set({ vars: SHOP });
      ok('while nothing is on sale (no billing deadline runs) a cancellation Stripe did not answer is still made by the team\'s alarm, not left to be charged again', rz.status === 200 && qz === 1 && !!doneZ.unsoldAt && doneZ.count.cancelq === 0 && strayZ.s.status === 'canceled' && pfz.s.status === 'active', J([rz.status, qz, doneZ.unsoldAt, doneZ.count.cancelq, strayZ.s.status]));
      // A team made before the cancellation queue came (a beta team), that no device opens: its alarm alone makes what
      // it lacks, and the team is still deleted on its day.
      const o = await newTeam({ trial: false }), roo = await bill(o); const made = await org.fetch('/_test/old?team=' + o.tid, { method: 'POST' });
      await to(roo.deleteOn + MIN); const errs0 = org.logs.filter(l => l.message === 'org alarm server ' + o.tid).length; await tick(o); await sleep(300); await org.settle();
      const goneO = await org.peek({ team: o.tid }), errsO = org.logs.filter(l => l.message === 'org alarm server ' + o.tid).length - errs0;
      ok('a team made before the cancellation queue, woken only by its alarm, makes the queue itself: its alarm does not fail, and the team is deleted on its day with its last email', made.status === 200 && !made.body.tables.includes('cancelq') && roo.state === 'unpaid' && errsO === 0 && goneO.head === null && mailTo(o, /has been deleted/).length === 1, J([made.body.tables, roo.state, errsO, goneO.head]));
    }

    /* ================================ prices with tax (§12.6) ================================ */
    {
      const at = async country => { const r = await org.mf.dispatchFetch(org.url + '/org/price', { cf: { country } }); return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() }; };
      const gb = await at('GB'), fi = await at('FI'), au = await at('AU'), us = await at('US'), none = await at('T1'); // T1: what Cloudflare gives when it knows no country
      ok('GET /org/price: 1,000 and 100 US dollars a year; in the UK 1,200.00 and 120.00 with 20% VAT; in Finland 1,255.00 and 125.50; in Australia 1,100.00 and 110.00 with 10% GST', gb.status === 200 && gb.body.currency === 'USD' && gb.body.country === 'GB' && gb.body.base.price === '1000.00' && gb.body.seat.price === '100.00' && gb.body.base.taxed.total === '1200.00' && gb.body.seat.taxed.total === '120.00' && gb.body.base.taxed.rate === 20 && gb.body.base.taxed.tax === 'VAT' && fi.body.base.taxed.total === '1255.00' && fi.body.seat.taxed.total === '125.50' && au.body.base.taxed.total === '1100.00' && au.body.seat.taxed.tax === 'GST', J([gb.body, fi.body.base, au.body.base]));
      ok('…elsewhere the price before tax and no total ("plus any tax where you live"); the answer differs by country, so no shared cache may keep it', us.body.base.price === '1000.00' && us.body.base.taxed === null && us.body.seat.taxed === null && none.body.country === '' && none.body.base.taxed === null && gb.cache === 'private, max-age=300', J([us.body, none.body, gb.cache]));
      const tax = await import(require('url').pathToFileURL(path.join(ROOT, 'js/tax.js')).href);
      ok('the totals are js/tax.js\'s, at the licence\'s own rates: withTax(country) is the licence\'s 20 dollars as before, withTax(country, amount) any other price', tax.withTax('GB').total === '24.00' && tax.withTax('GB', 1000).total === gb.body.base.taxed.total && tax.withTax('FI', 100).total === '125.50' && tax.withTax('US', 1000) === null && tax.withTax('GB', 0) === null && tax.withTax('GB', NaN) === null && Object.keys(tax.RATES).every(c => tax.withTax(c, tax.PRICE).total === tax.withTax(c).total));
    }

    /* ============ `closed`, and unset after it was set: nothing deleted, nothing sent, time added back (§10.11, DOC-6) ============ */
    {
      // Three teams the day before something falls due: a trial's warning, a trial's end, a deletion.
      const warn = await newTeam(), end = await newTeam({ email: 'end@closing.example' }), del = await newTeam({ trial: false });
      const cut = await newTeam({ trial: false }), cutPay = await pays(cut); await all(cut, cutPay.events);   // paid for; Stripe will stop its subscription while the server is closed
      await to(warn.trialEnds - 3 * DAY - HOUR); const delOn = (await bill(del)).deleteOn; await to(delOn - HOUR); // 13 days 23 hours in: the trials end in an hour, the unpaid team goes in an hour
      const paidHere = await newTeam(), buyer = await pays(paidHere);
      for (const t of [warn, end, del, paidHere, cut]) await tick(t);
      const m0 = org.mail.length, sock = await warn.admin.live();
      await org.set({ vars: { ORG: 'closed' } });
      const shut = await warn.admin.api('GET', warn.T + '/billing'), shutBuy = await org.fetch('/org/price'), shutAdmin = await adminPost(await signed({ op: 'totals' }));
      ok('ORG=closed: billing and the price answer `closed` (503) like every other route; the owner\'s tools still answer (the wind-down needs them: spec 142 j)', [shut, shutBuy].every(r => r.status === 503 && r.body.error === 'closed') && shutAdmin.status === 200 && shutAdmin.body.ok === true, J([shut.body, shutBuy.body, shutAdmin.status, shutAdmin.body]));
      for (const t of [warn, end, del, cut]) await org.alarm({ team: t.tid }); const stopAt = org.now(), bye = await sock.wait('bye');
      await go(10 * DAY); S.end(cutPay.s, 'unpaid'); for (const t of [warn, end, del, paidHere]) { await org.alarm({ team: t.tid }); await org.alarm({ team: t.tid }); } await org.settle();
      const held = await Promise.all([warn, end, del].map(t => org.peek({ team: t.tid })));
      ok('for 10 days closed, past a trial\'s end and a deletion day, alarms delete nothing and send nothing; each notes once when the stop began', !!bye && bye.code === 'closed' && held.every(p => p.head !== null && !p.gone && Math.abs(p.pausedAt - stopAt) < MIN) && org.mail.length === m0, J([held.map(p => [p.head && p.head.n, p.pausedAt - stopAt]), org.mail.length - m0]));
      // The webhook is still taken while closed, and after ORG is unset altogether.
      const r1 = await deliver(paidHere, buyer.events[0]); await org.set({ vars: { ORG: '' } }); const r2 = await deliver(paidHere, buyer.events[2]), unsetRoute = await org.fetch('/org/price');
      const fail = S.fail(buyer.s), r3 = await deliver(paidHere, fail.events[1]); for (const t of [paidHere, del]) { await org.alarm({ team: t.tid }); await org.alarm({ team: t.tid }); } await org.settle();
      ok('Stripe\'s events are still taken in and acted on while closed and while ORG is unset (a payment, then a failed renewal), and no email goes out for them yet', r1.status === 200 && r1.body.sub === 'base' && r2.status === 200 && r3.status === 200 && unsetRoute.status === 503 && unsetRoute.body.error === 'not-ready' && org.mail.length === m0 && (await org.peek({ team: del.tid })).head !== null, J([r1.body, r2.body, r3.body, org.mail.length - m0]));
      // Open again. Until its alarm has added the time, a team is seen as it was when the stop began.
      await org.set({ vars: { ORG: 'on' } });
      const frozen = await bill(end), frozenDel = await bill(del), nowPaid = await bill(paidHere);
      ok('open again, before a team\'s alarm has run: it is shown as it was when the stop began (still on its trial; still not deleted), not as the clock alone would have it', frozen.state === 'trial' && frozen.trialEnds === end.trialEnds && frozenDel.state === 'unpaid' && (await push(end.admin)).ok === true && nowPaid.state === 'late', J([frozen, frozenDel.state, nowPaid.state]));
      const closedFor = org.now() - stopAt;
      for (const t of [warn, end, del, paidHere]) await tick(t);
      const w = await bill(warn), e = await bill(end), d = await bill(del), back = await Promise.all([warn, end, del].map(t => org.peek({ team: t.tid })));
      // (a stop is first noticed by a team's alarm, up to a day after it began: a day more than was measured is given back; and a deadline stays at 12:00 UTC, the first one that gives back all of it)
      const givenBack = (is, was) => [0, 2 * MIN, -2 * MIN].some(x => is === noon(was - 12 * HOUR - 1 + closedFor + x + DAY)) && is - was >= closedFor + DAY && is - was < closedFor + 2 * DAY;
      ok('the first alarm that runs open gives the time closed back to the trial\'s end and the deletion day, and a day more (to within a day, in the team\'s favour), and nothing is deleted (DOC-6)', w.state === 'trial' && givenBack(w.trialEnds, warn.trialEnds) && givenBack(e.trialEnds, end.trialEnds) && d.state === 'unpaid' && givenBack(d.deleteOn, delOn) && back.every(p => p.head !== null && p.pausedAt === null), J([w.trialEnds - warn.trialEnds - closedFor, e.trialEnds - end.trialEnds - closedFor, d.deleteOn - delOn - closedFor]));
      const cutWas = await bill(cut); await tick(cut); const cutAt = org.now(), cutIs = await bill(cut);
      ok('a subscription that Stripe stopped while the server was closed is found by the team\'s first open alarm: read-only from that moment, by a clock that runs again, with its 183 days from then', cutWas.state === 'paid' && cutIs.state === 'readonly' && Math.abs(cutIs.readonlySince - cutAt) < 2 * MIN && cutIs.deleteOn === noon(cutIs.readonlySince + 183 * DAY), J([cutWas.state, cutIs, cutAt]));
      const trialRow = (await org.peek({ meter: 1 })).trials.find(r => r.tid === warn.tid);
      ok('…the Meter keeps the trial\'s place until its new end, and the email that waited (the failed payment) goes now', Math.abs(trialRow.ends - w.trialEnds) < 1e3 && mailTo(paidHere, /did not go through/).length === 1 && mailTo(del, /has been deleted/).length === 0, J([trialRow.ends - w.trialEnds, org.mail.slice(m0).map(m => m.subject)]));
      ok('…and a warning already sent for a deadline is not sent again because the deadline moved: one "trial ends on" each, still', mailTo(warn, /free trial on Vdex ends on/).length === 1 && mailTo(end, /free trial on Vdex ends on/).length === 1 && mailTo(warn, /has ended/).length === 0, J([mailTo(warn, /ends on/).length, mailTo(end, /ends on/).length]));
      // And then the deadlines do fall, each at its new time.
      await to(d.deleteOn - 3 * DAY + MIN); await tick(del); await tick(del); const warnedDel = mailTo(del, /will be deleted after/).length;
      await to(d.deleteOn - MIN); await tick(del); const stillDel = (await org.peek({ team: del.tid })).head !== null;
      await to(d.deleteOn + MIN); await tick(del); await sleep(300);
      ok('…and each deadline then falls at its new time: the warning 3 days before, the deletion on the day', warnedDel === 1 && stillDel && (await org.peek({ team: del.tid })).head === null && (await bill(end)).state === 'readonly', J([warnedDel, stillDel]));
    }

    /* ================================= deadlines survive a restart ================================= */
    {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-org-138-')), fixed = { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64') };
      [fixed.ORG_SECRET, fixed.ORG_TOKEN_SECRET].forEach(s => secrets.add(s));
      const vars = { ORG: 'on', ORG_PLAN: 'paid', ...SHOP, ...fixed };
      let one = await startOrg({ root: ROOT, keys: KEYS, outbound: S.handle, persist: dir, vars, limits: ROOMY });
      const ann = await one.person('ann@restart.example'); await ann.signIn('start'); const made = await ann.startTeam({ email: ann.email }), tid = ann.tid, ends = made.body.billing.trialEnds;
      const before = await one.peek({ team: tid }); await one.stop();
      const two = await startOrg({ root: ROOT, keys: KEYS, outbound: S.handle, persist: dir, vars, limits: ROOMY }); stops.push(two);
      const after = await two.peek({ team: tid }), b = (await two.fetch('/org/t/' + tid + '/billing', { token: ann.token })).body;
      ok('a team\'s trial and its alarm are in the object\'s own storage: after the server is stopped and started again the trial ends on the same day and the alarm is still set', before.alarm > 0 && after.exists && after.alarm === before.alarm && b.state === 'trial' && b.trialEnds === ends, J([before.alarm, after.alarm, b]));
      await two.skew(ends - 3 * DAY + MIN - Date.now()); await two.alarm({ team: tid }); await two.alarm({ team: tid }); await two.settle();
      await two.skew(ends + MIN - Date.now()); await two.alarm({ team: tid }); await two.alarm({ team: tid }); await two.settle();
      const b2 = (await two.fetch('/org/t/' + tid + '/billing', { token: ann.token })).body, subjects = two.mail.filter(m => m.to === ann.email).map(m => m.subject);
      ok('…and the deadlines fall as they would have: the warning 3 days before, read-only at the end', b2.state === 'readonly' && b2.readonlySince === ends && subjects.some(s => /free trial on Vdex ends on/.test(s)) && subjects.some(s => /free trial on Vdex has ended/.test(s)), J([b2, subjects]));
      fs.rmSync(dir, { recursive: true, force: true });
    }

    /* ======================== every event, in any order, twice, or missing (§12.5) ======================== */
    {
      // Each story is told to the stand-in first (so Stripe's own state is final), then its events are delivered to a
      // fresh team in one order after another. After every single event the team must show exactly what Stripe's
      // subscriptions show for everything it has been led to so far.
      const stories = {
        'a team is bought': async t => (await pays(t)).events,
        'bought, the renewal fails, then goes through': async t => { const p = await pays(t); return [...p.events, ...S.fail(p.s).events, ...S.recover(p.s).events]; },
        'bought, the renewal fails': async t => { const p = await pays(t); return [...p.events, ...S.fail(p.s).events]; },
        'bought, the renewal fails, Stripe gives up': async t => { const p = await pays(t); return [...p.events, ...S.fail(p.s).events, ...S.end(p.s, 'unpaid').events]; },
        'bought, set to end, ended': async t => { const p = await pays(t); return [...p.events, ...S.atEnd(p.s).events, ...S.end(p.s, 'canceled', org.now()).events]; },
        'bought, a part refund, then refunded in full': async t => { const p = await pays(t); return [...p.events, ...S.refund(p.i, { part: true }).events, ...S.refund(p.i).events]; },
        'bought, disputed, the dispute won': async t => { const p = await pays(t), d = S.dispute(p.i); return [...p.events, ...d.events, ...S.close(p.i, d.d, 'won').events]; },
        'bought, two disputes: one won, one lost': async t => { const p = await pays(t), d1 = S.dispute(p.i), d2 = S.dispute(p.i); return [...p.events, ...d1.events, ...d2.events, ...S.close(p.i, d1.d, 'won').events, ...S.close(p.i, d2.d, 'lost').events]; },
        'bought, disputed, lost, then won after all': async t => { const p = await pays(t), d = S.dispute(p.i); return [...p.events, ...d.events, ...S.close(p.i, d.d, 'lost').events, S.disputeEv('charge.dispute.funds_reinstated', p.i, d.d, 'won')]; },
        'bought, an inquiry that closes by itself': async t => { const p = await pays(t), q = S.dispute(p.i, 'warning_needs_response'); return [...p.events, ...q.events, S.disputeEv('charge.dispute.updated', p.i, q.d, 'warning_under_review'), ...S.close(p.i, q.d, 'warning_closed').events]; },
        'bought, an inquiry that becomes a dispute, lost': async t => { const p = await pays(t), q = S.dispute(p.i, 'warning_needs_response'); return [...p.events, ...q.events, S.disputeEv('charge.dispute.funds_withdrawn', p.i, q.d, 'needs_response'), S.disputeEv('charge.dispute.updated', p.i, q.d, 'under_review'), ...S.close(p.i, q.d, 'lost').events]; },
        'bought, an inquiry that becomes a dispute, won': async t => { const p = await pays(t), q = S.dispute(p.i, 'warning_needs_response'); return [...p.events, ...q.events, S.disputeEv('charge.dispute.updated', p.i, q.d, 'needs_response'), ...S.close(p.i, q.d, 'won').events]; },
        'bought, renewed, last year\'s payment refunded': async t => { const p = await pays(t), r = S.renew(p.s); return [...p.events, ...r.events, ...S.refund(p.i).events]; },
        'bought, renewed, this year\'s payment disputed': async t => { const p = await pays(t), r = S.renew(p.s); return [...p.events, ...r.events, ...S.dispute(r.i).events]; },
        'seats added, their number changed, the base set to end': async t => { const p = await pays(t); await deliver(t, p.events[0]); const q = await pays(t, 'seats', { qty: 3 }); return [...p.events.slice(1), ...q.events, ...S.setQty(q.s, 5).events, ...S.atEnd(p.s).events]; },
        'two lots of seats, one refunded in full': async t => { const p = await pays(t); await deliver(t, p.events[0]); const q = await pays(t, 'seats', { qty: 2 }), q2 = await pays(t, 'seats', { qty: 4 }); return [...q.events, ...q2.events, ...S.refund(q.i).events]; },
        'seats that end while the base renews': async t => { const p = await pays(t); await deliver(t, p.events[0]); const q = await pays(t, 'seats', { qty: 3 }); return [...q.events, ...S.end(q.s, 'canceled', org.now()).events, ...S.renew(p.s).events]; },
        'a payment with no ticket beside a real one': async t => { const p = await pays(t), x = S.pay({ ref: t.tid + crypto.randomBytes(12).toString('base64url'), link: links.base, kind: 'base', tid: t.tid, at: org.now(), counted: false }); return [...p.events, ...x.events, ...S.refund(x.i).events]; },
        'a base on a trial at Stripe\'s end (paid at 0): not paid for': async t => (await pays(t, 'base', { status: 'trialing' })).events,
        'a base on a trial at Stripe\'s end (paid at 0), then its first payment': async t => { const p = await pays(t, 'base', { status: 'trialing' }); return [...p.events, ...S.renew(p.s).events]; },
        'a first payment that never arrives': async t => { const p = await pays(t, 'base', { status: 'incomplete', paid: 'unpaid' }); return [...p.events.slice(0, 2), ...S.end(p.s, 'incomplete_expired').events]; },
      };
      const rng = seeded(138), stale = [];
      let orders = 0, checks = 0, repeats = 0, dropped = 0, wrong = [], states = new Set(), badAnswer = 0;
      for (const [name, story] of Object.entries(stories)) {
        const probe = await newTeam(), natural = await story(probe), count = natural.length; // one told once, to know how many events it has
        const list = count <= 3 ? perms([...Array(count).keys()]) : [[...Array(count).keys()], [...Array(count).keys()].reverse(), ...Array.from({ length: 6 }, () => shuffled([...Array(count).keys()], rng))];
        for (const [o, order] of list.entries()) {
          const t = o === 0 ? probe : await newTeam({ trial: o % 2 === 0 }), events = o === 0 ? natural : await story(t);
          // Some orders lose an event for good, and some hear one twice.
          const lost = o > 1 && rng() < 0.5 ? order[Math.floor(rng() * count)] : -1, plan = order.filter(i => i !== lost);
          if (o > 0 && rng() < 0.7) plan.splice(Math.floor(rng() * (plan.length + 1)), 0, plan[Math.floor(rng() * plan.length)]);
          const first = new Map();
          for (const i of plan) {
            const r = await deliver(t, events[i]), twice = first.has(i);
            // A repeat of an event a team stored says so; one that was nobody's is simply left alone again.
            if (r.status !== 200 || r.body.ok !== true || (twice && !first.get(i).ignored && r.body.again !== true) || (!twice && r.body.again)) { badAnswer++; wrong.push(`${name}: ${S.meta.get(events[i].id).type} answered ${r.status} ${J(r.body)}`); }
            if (twice) repeats++; else first.set(i, r.body);
            const got = await seen(t), want = expected(S, t, org.now()); checks++; states.add(got.state);
            if (!same(got, want)) wrong.push(`${name} [${plan.join(' ')}] after ${S.meta.get(events[i].id).type}: ${J(got)} want ${J(want)}`);
          }
          if (lost >= 0) dropped++;
          // What an event that never came would have said is found by asking. The admin's own look asks Stripe for a
          // payment under a ticket that has seen none (a lost checkout event); and once a day the team's alarm asks
          // about every subscription it has (any other lost event). After both, the team is where Stripe is.
          await bill(t); await go(25 * HOUR); await org.alarm({ team: t.tid });
          for (const s of S.subs.values()) if (s.tid === t.tid && s.counted) learn(t, s);
          const end = await seen(t), full = expected(S, t, org.now(), { live: true }); checks++; states.add(end.state);
          if (!same(end, full)) wrong.push(`${name} [${plan.join(' ')}] at the end: ${J(end)} want ${J(full)}`);
          orders++; stale.push({ t, events, full, heardAll: lost < 0 });
        }
      }
      ok(`${Object.keys(stories).length} stories of Stripe's events, each in up to 8 orders (${orders} teams, ${repeats} events heard twice, ${dropped} lost for good): after every one of ${checks} deliveries the team shows what Stripe's own subscriptions show`, wrong.length === 0 && orders >= 90 && checks > 500, wrong.slice(0, 4).join(' || '));
      ok('…every event answered 200 { ok: true }, a repeat marked as heard before, through every state: trial, paid, late, read-only, unpaid', badAnswer === 0 && ['trial', 'paid', 'late', 'readonly', 'unpaid'].every(s => states.has(s)), J([badAnswer, [...states]]));
      // Late: the whole story again weeks later, every event under a new id, in yet another order. A team that had
      // heard everything is not moved by it; one that had lost a refund or a dispute hears of it now, and no more.
      let moved = 0, off = [];
      for (const { t, events, full, heardAll } of stale.filter((x, i) => i % 4 === 0)) {
        for (const e of shuffled(events, rng)) { const copy = { ...e, id: 'evt_late' + rnd(10) }; S.meta.set(copy.id, S.meta.get(e.id)); await deliver(t, copy); }
        const got = await seen(t), want = expected(S, t, org.now(), { live: true });
        if (!same(got, want)) off.push(J(got) + ' want ' + J(want));
        if (heardAll && !(got.seats === full.seats && got.paidUntil === full.paidUntil)) moved++;
      }
      ok('…and old events that arrive again weeks later, as new events in yet another order, leave every team where Stripe is, and move none that had heard them all', off.length === 0 && moved === 0, J([moved, off.slice(0, 2)]));
      const reads = /^(checkout\/sessions|subscriptions|invoices|invoice_payments)(\/|$)/, cancels = S.calls.filter(c => c.method === 'DELETE');
      ok('Stripe is only read (sessions, subscriptions, invoices and invoice payments), with this run\'s key and a fixed API version; the one thing ever written is the cancellation of a subscription, with nothing else in the request (so: at once, nothing refunded, nothing more charged)', S.wrote === 0 && S.calls.every(c => keysUsed.has(String(c.auth).slice(7)) && c.version === '2025-03-31.basil' && (c.method === 'GET' ? reads.test(c.path) : c.method === 'DELETE' && /^subscriptions\/sub_[A-Za-z0-9]+$/.test(c.path) && c.query === '')) && cancels.length > 5, J(S.calls.find(c => !(c.method === 'GET' && reads.test(c.path)) && c.method !== 'DELETE')));
      ok('a refund found its invoice through /v1/invoice_payments by its payment intent, and the invoice named its subscription', S.calls.some(c => c.path === 'invoice_payments' && /^\?payment\[type\]=payment_intent&payment\[payment_intent\]=pi_[a-z0-9]+&limit=10$/.test(decodeURIComponent(c.query))) && S.calls.some(c => /^invoices\/in_/.test(c.path)), J(S.calls.find(c => c.path === 'invoice_payments')));
    }

    /* ============================= the owner's page (tools/licence-generator.html) ============================= */
    {
      const { chromium } = require('playwright');
      browser = await chromium.launch();
      const page = await (await browser.newContext({ acceptDownloads: true })).newPage(), errors = [], asked = [], sent = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('dialog', d => { asked.push(d.message()); d.accept(); });
      // The page only ever talks to vdex.crowmade.app: here that address is this run's Worker.
      await page.route('https://vdex.crowmade.app/**', async r => {
        const q = r.request(), u = new URL(q.url()); sent.push({ method: q.method(), path: u.pathname, body: q.postData() });
        const res = await org.fetch(u.pathname, { method: q.method(), body: q.postData() || undefined, headers: q.method() === 'OPTIONS' ? { Origin: 'null', 'Access-Control-Request-Method': 'POST' } : { 'Content-Type': 'application/json' }, raw: true });
        if (!res.headers.get('access-control-allow-origin')) return r.abort('failed'); // what a browser does with an answer a local file may not read
        await r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: res.body });
      });
      const file = path.join(os.tmpdir(), 'vdex-generator-138-' + process.pid + '.html'), keyFile = path.join(os.tmpdir(), 'vdex-key-138-' + process.pid + '.json');
      fs.writeFileSync(file, fs.readFileSync(path.join(ROOT, 'tools/licence-generator.html'))); fs.writeFileSync(keyFile, JSON.stringify(ownerFile));
      await page.goto('file://' + file);
      const hiddenFirst = await page.locator('#teams').isHidden();
      await page.setInputFiles('#keyfile', keyFile); await page.fill('#pass', pass); await page.click('#open');
      await page.waitForFunction(() => /unlocked/.test(document.getElementById('keystate').textContent), null, { timeout: 15000 });
      ok('the owner\'s page shows its Teams section once the owner\'s key is unlocked, and not before', hiddenFirst && (await page.locator('#teams').isVisible()) && !errors.length, errors.join(' | '));
      const t = paidTeam, out = () => page.textContent('#teamout'), said = () => page.textContent('#msg');
      const press = async id => { await page.evaluate(() => { document.getElementById('msg').textContent = ''; }); await page.click(id); await page.waitForFunction(() => document.getElementById('msg').textContent !== '', null, { timeout: 15000 }).catch(() => {}); return said(); };
      await to(Date.now()); // the page signs with this computer's clock, and the server reads its own: from here the two agree
      await page.fill('#teamemail', t.admin.email); const m1 = await press('#teamlook'), o1 = await out();
      ok('"Look up the team" by the admin\'s address says what the team is, in words: paid until a day, members and seats, what it holds, its Stripe subscriptions', /Looked up/.test(m1) && o1.includes(t.admin.email) && /paid until \d{4}-\d\d-\d\d/.test(o1) && /2 members and \d+ invitations? for 12 seats/.test(o1) && o1.includes(t.sub.id) && /MB of text/.test(o1) && o1.includes(t.tid), o1);
      const note = JSON.parse(sent[sent.length - 1].body), value = JSON.parse(note.data);
      ok('…by one request to /org/admin, signed with the owner\'s key as an organisation request, carrying the address and the time and no secret', sent.every(x => x.path === '/org/admin') && note.kid === 1 && value.op === 'look' && value.email === t.admin.email && Math.abs(value.at - Date.now()) < MIN && (await codes.readNote('org-admin', note, { keys: KEYS, signers: [1] })) !== null && (await codes.readNote('admin', note, { keys: KEYS })) === null && Object.keys(value).sort().join() === 'at,email,op', J(value));
      const tr = await newTeam(); await page.fill('#teamemail', tr.admin.email); await page.fill('#teamdays', '9'); const m2 = await press('#teamtrial'), o2 = await out();
      ok('"Give the trial more days" adds them and shows the new end', /9 days added/.test(m2) && o2.includes('on its free trial until ' + new Date(tr.trialEnds + 9 * DAY).toISOString().slice(0, 10)) && (await bill(tr)).trialEnds === tr.trialEnds + 9 * DAY, m2 + ' | ' + o2);
      const n0 = sent.length; await page.fill('#teamdays', '0'); const m3 = await press('#teamtrial');
      await page.fill('#teamemail', 'not an address'); const m4 = await press('#teamlook');
      ok('…a number of days that is not 1 to 90, or something that is not an address, is not sent anywhere', /1 to 90/.test(m3) && /does not look right/.test(m4) && sent.length === n0, m3 + ' | ' + m4);
      await page.fill('#teamemail', 'nobody@nowhere.example'); await press('#teamlook'); const o5 = await out();
      const m6 = await press('#teamstart');
      ok('an address with no team is said to have none; "Allow one more start" asks first, then says it can', /no team has this address as its admin/.test(o5) && /not used/.test(o5) && asked.some(a => /nobody@nowhere\.example/.test(a)) && /can start one more team with a free trial/.test(m6), o5 + ' | ' + m6);
      const m7 = await press('#teamtotals'), o7 = await out();
      ok('"Totals for all teams" shows counts: trials, the day\'s emails, teams by state, what is on sale', /Totals fetched/.test(m7) && /free trials? running/.test(o7) && /notice \d+ of \d+/.test(o7) && /On sale: the team licence yes, extra seats yes/.test(o7), o7);
      { // SAML company sign-in, through Auth0 (B6): how many places are taken, what is stuck there, and the one address the owner registers.
        const saml = { ORG_AUTH0_DOMAIN: 'vdex-test.eu.auth0.com', ORG_AUTH0_CLIENT_ID: 'c1', ORG_AUTH0_CLIENT_SECRET: 's-one', ORG_AUTH0_MGMT_CLIENT_ID: 'm1', ORG_AUTH0_MGMT_CLIENT_SECRET: 's-two', ORG_AUTH0_MAX: '3' }, ask = (op, body) => org.fetch('/_test/ask', { method: 'POST', body: { meter: true, op, body } }), name = 'vdex-0123456789abcdef';
        await org.set({ vars: saml }); await ask('auth0-take', { tid: t.tid, name, max: 3 }); await press('#teamtotals'); const o8 = await out();
        const { newCfg } = await import(require('url').pathToFileURL(path.join(ROOT, 'cloudflare/org/oidc.mjs')).href), at = 'https://vdex.crowmade.app/org/sso/callback/' + (await newCfg('auth0', 'c1'));
        ok('…and once SAML sign-in is set up at Auth0, the places taken there, and the one callback address to register, whole; before that nothing of it', !/SAML/.test(o7) && o8.includes('SAML company sign-in (Auth0): 1 of 3 places taken, 0 being deleted.') && o8.includes(at) && !/s-one|s-two/.test(o8), o8);
        await ask('auth0-keep', { tid: t.tid, names: [] }); await org.set({ vars: Object.fromEntries(Object.keys(saml).map(k => [k, null])) }); }
      // The owner's list: what pays for nothing, cancelled, with its money to give back; taken off once seen to.
      const mineOwed = (await owedList()).find(x => x.tid === t.tid && x.why === 'no-ticket') || { sub: 'sub_notonthelist', none: true };
      await page.fill('#teamemail', t.admin.email); await press('#teamlook'); const o10 = await out();
      const m11 = await press('#teamowed'), o11 = await out();
      ok('the team\'s look names what is on the owner\'s list for it, and "Money to give back" shows the whole list in words: the subscription, its team, why it was cancelled, the amount and the day (ruling A)', !mineOwed.none && o10.includes('On your list for this team: ' + mineOwed.sub) && /The list is fetched/.test(m11) && o11.includes(mineOwed.sub + ' (team ' + t.tid + '): cancelled ') && o11.includes('1000.00 USD paid') && /refund it in Stripe if you choose/.test(o11), o10.slice(-400) + ' | ' + o11.slice(0, 300));
      const n1 = sent.length; await page.fill('#teamsub', 'not a subscription'); const m12 = await press('#teamowedone');
      await page.fill('#teamsub', mineOwed.sub); const m13 = await press('#teamowedone'), o13 = await out(), doneNote = JSON.parse(JSON.parse(sent[sent.length - 1].body).data);
      ok('…"Taken care of" takes one subscription off the list by a signed request naming it (and something that is not a subscription is not sent); the list then no longer has it, and nothing was asked of Stripe', /begins sub_/.test(m12) && sent.length === n1 + 1 && /is off the list/.test(m13) && doneNote.op === 'owed-done' && doneNote.sub === mineOwed.sub && !o13.includes(mineOwed.sub) && !(await owedList()).some(x => x.sub === mineOwed.sub), m12 + ' | ' + m13 + ' | ' + o13.slice(0, 200));
      // "Email every admin": a fixed kind and a date, signed, and nothing else; a last day under 60 days ahead is refused
      // (nobody is emailed here: the emails themselves are spec 142 k's).
      const n2 = sent.length, m0 = org.mail.length; await page.fill('#teamnoticedate', ''); const m14 = await press('#teamnotice');
      await page.selectOption('#teamnoticekind', 'service-notice'); await page.fill('#teamnoticedate', new Date(Date.now() + 50 * DAY).toISOString().slice(0, 10)); const m15 = await press('#teamnotice'), allNote = sent.length > n2 ? JSON.parse(JSON.parse(sent[sent.length - 1].body).data) : {};
      ok('"Email every admin" sends nothing without a date; with one it asks first, then sends a signed request with the kind, the date and the words, and nothing else; a last day under 60 days ahead is refused in words, and nobody is emailed',
        /last day/.test(m14) && sent.length === n2 + 1 && asked.some(a => /closes after/.test(a)) && allNote.op === 'notice-all' && allNote.kind === 'service-notice' && allNote.confirm === 'email every admin' && Object.keys(allNote).sort().join() === 'at,confirm,date,kind,op' && /at least 60 days/.test(m15) && org.mail.length === m0, m14 + ' | ' + m15 + ' | ' + J(allNote));
      { const n3 = sent.length; await page.selectOption('#teamnoticekind', 'subprocessor'); await page.fill('#teamnoticedate', new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10)); const early = await press('#teamnotice'), kept = sent.length;
        await page.fill('#teamnoticedate', new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10)); await press('#teamnotice'); const note = sent.length > kept ? JSON.parse(JSON.parse(sent[sent.length - 1].body).data) : {};
        ok('…so is a change of the companies that handle teams\' information, at least 30 days ahead', kept - n3 <= 1 && /30 days|31 days/.test(early) && note.op === 'notice-all' && note.kind === 'subprocessor', J([early, note])); }
      // A key the server does not know, and teams switched off: words, not a code.
      await org.set({ vars: { ORG: '' } }); const m8 = await press('#teamtotals'); // (while closed the owner's tools still answer: unset, they do not)
      await org.set({ vars: { ORG: 'on' } }); await go(11 * MIN); const m9 = await press('#teamtotals'); await to(Date.now());
      ok('with teams switched off the page says so; a request the server does not accept (this computer\'s clock 11 minutes out) gets words about the key and the clock', /switched off/.test(m8) && /did not accept the request/.test(m9) && /clock/.test(m9), m8 + ' | ' + m9);
      ok('no page errors', errors.filter(e => !/Failed to load resource|net::ERR/.test(e)).length === 0, errors.join(' | '));
      fs.rmSync(file, { force: true }); fs.rmSync(keyFile, { force: true });
    }

    /* ======================================= every notice, and the logs ======================================= */
    {
      // Every email of this run that is not a sign-in code, an invitation, a new-device notice or the owner's own (142 k) is one of this track's.
      const notices = org.mail.filter(m => !/is your Vdex code|You are invited|new device joined|^The companies that handle/.test(m.subject)), kinds = ['ends on', 'has ended', 'will be deleted after', 'did not go through', 'is now read-only', 'more members than seats', 'has been deleted', 'still being charged'].filter(k => notices.some(m => m.subject.includes(k)));
      const { NOTICES, noticeMail } = await import(require('url').pathToFileURL(path.join(ROOT, 'cloudflare/org/notices.mjs')).href);
      const odd = notices.filter(m => !plain(m, { admin: { email: m.to }, tid: 't_' })), others = notices.filter(m => !/^admin\d+@team\d+\.example$|^end@closing\.example$/.test(m.to));
      ok(`all ${notices.length} notices of this run, of every kind, are plain: fixed words, the one link to vdex.crowmade.app, no price, nothing sealed; and each went to a team's own admin`, notices.length > 60 && kinds.length === 8 && odd.length === 0 && others.length === 0, J([kinds, odd.map(m => m.subject).slice(0, 3), others.map(m => m.to).slice(0, 3)]));
      { // (a team as notices.mjs sees it: its record, its counts and its clock; 12 members for 10 seats, the 14 days ending at D2 + 2 days)
        const { mail: noticeOf } = await import(require('url').pathToFileURL(path.join(ROOT, 'cloudflare/org/notices.mjs')).href), D2 = 2e12;
        const record = { v: 1, trial: false, trialEnds: null, deleteOn: null, readonlySince: null, lateSince: null, subs: { sub_fake0001: { kind: 'base', status: 'active', until: D2 + YEAR, paid: D2 + YEAR, start: D2 - DAY } }, undone: {}, told: {}, over: { since: D2 - 12 * DAY, readonlyOn: D2 + 2 * DAY } };
        const asSeen = at => ({ object: { kv: () => 0, state: { waitUntil() {} } }, kv: { get: () => JSON.parse(JSON.stringify(record)), put() {} }, now: () => at, counts: () => ({ members: 12, invitations: 0 }), made: {}, state: {}, env: {} });
        const before = noticeOf(asSeen(D2), 'over-seats', { last: true }), after = noticeOf(asSeen(D2 + 2 * DAY + MIN), 'over-seats', { last: true });
        ok('an over-seats warning that waited past the day it names is not sent ("remove someone by" a day that has gone is not true); one sent before that day names it', !!before && before.text.includes('12 members and 0 invitations for 10 seats') && after === null, J([before && before.subject, after]));
      }
      const { noticesDue } = await import(require('url').pathToFileURL(path.join(ROOT, 'cloudflare/org/notices.mjs')).href), D = 1e12, kindsAt = (bill, v, t) => noticesDue({ told: {}, ...bill }, v, t).map(x => x.kind + (x.lw ? ':' + x.lw.n : '')).join();
      const ro = { state: 'readonly', readonlySince: D - 183 * DAY, deleteOn: D }, over = { state: 'paid', members: 3, invitations: 0, seats: 2, over: { since: D, readonlyOn: D + 14 * DAY } };
      ok('the days of each notice: the last week is 7 slots a day apart and none after; a slot is not sent twice; a deadline that moved starts its week again; the day-11 reminder is not sent once its day has gone, and takes the place of a first notice that waited until then for an address', kindsAt({ told: { stopped: D - 183 * DAY } }, ro, D - 7 * DAY - 1) === '' && kindsAt({ told: { stopped: D - 183 * DAY } }, ro, D - 7 * DAY) === 'last-week:1' && kindsAt({ told: { stopped: D - 183 * DAY }, lw: { on: D, n: 3 } }, ro, D - 4.5 * DAY) === '' && kindsAt({ told: { stopped: D - 183 * DAY }, lw: { on: D, n: 3 } }, ro, D - 3.9 * DAY) === 'last-week:4' && kindsAt({ told: { stopped: D - 183 * DAY }, lw: { on: D - DAY, n: 7 } }, ro, D - 1) === 'last-week:7' && kindsAt({ told: { stopped: D - 183 * DAY }, lw: { on: D, n: 7 } }, ro, D + 1) === ''
        && kindsAt({ told: { over0: D } }, over, D + 11 * DAY - 1) === '' && kindsAt({ told: { over0: D } }, over, D + 11 * DAY) === 'over-seats' && kindsAt({ told: { over0: D } }, over, D + 14 * DAY) === '' && kindsAt({ told: { over0: D, over11: D } }, over, D + 12 * DAY) === '' && kindsAt({}, over, D) === 'over-seats' && kindsAt({}, over, D + 12 * DAY) === 'over-seats'
        && kindsAt({ told: { trialEnding: D } }, { state: 'trial', trialEnds: D }, D - DAY) === '' && kindsAt({ told: { trialEnding: D } }, { state: 'trial', trialEnds: D + 7 * DAY }, D + 5 * DAY) === 'trial-ending' && kindsAt({}, { state: 'trial', trialEnds: D }, D - 3 * DAY - 1) === '' && kindsAt({}, { state: 'paid' }, D) === '');
      ok('the kinds of notice are the 12 the protocol lists (with the sign-in code, the invitation and the new-device email, 15 in all), and anything else is no email', NOTICES.length === 12 && NOTICES.every(k => proto.EMAILS.kinds.includes(k) && noticeMail(k, { ends: 0, deleteOn: 0, days: 2, members: 1, invitations: 0, seats: 1, readonlyOn: 0, last: 0, found: 0, from: 0 }).subject.length > 10) && proto.EMAILS.kinds.length === 15 && noticeMail('nothing') === null && noticeMail('constructor') === null);
    }
    {
      const lines = stops.flatMap(h => h.logs.map(l => l.message)), text = lines.join('\n');
      const leaks = [...secrets].filter(s => text.includes(s));
      ok('nothing this run logged holds an email address, a token, Stripe\'s key, the webhook\'s secret, or an id of anything in Stripe', leaks.length === 0 && !/@[a-z0-9-]+\.example/i.test(text) && !/\b(sub|cus|cs_test|in|pi|ch|du|evt|plink)_[A-Za-z0-9]{8,}/.test(text) && !/whsec_|Bearer /.test(text), J(lines.filter(l => /@|sub_|cus_|evt_|whsec_/.test(l)).slice(0, 3)));
      const mine = lines.filter(l => /^org (webhook|stripe|alarm|owed|subscription-outlives-team|buy|buyTicket|billing|price|admin) /.test(l)), TID = 't_[A-Za-z0-9_-]{22}';
      const known = new RegExp(`^org webhook (no-ticket ${TID}|second-base ${TID}|seats-max ${TID}|team-ended ${TID}|shape|mode|unauthorised|too-large|server|not-ready)$|^org stripe (\\d{3}|unreachable) (checkout|subscriptions|invoices|invoice_payments|cancel)$|^org alarm (subscription-missing|deleted-untold) ${TID}$|^org (owed|subscription-outlives-team) ${TID}$|^org (buyTicket|billing) (forbidden|apps|bad-request|not-ready|closed|removed|ended|unauthorised|busy|busy-day)( ${TID})?$|^org (buy|price|admin) (not-ready|closed|busy|unauthorised|bad-request|not-found)$`);
      ok('…and every line billing wrote is a refusal or an error by its name and, at most, a team\'s id: never a line for an event that was simply taken', mine.length > 5 && mine.every(l => known.test(l)), J([...new Set(mine.filter(l => !known.test(l)))].slice(0, 8)));
    }
    {
      // A refunded older base that Stripe shows nothing of (marked in doubt) is cancelled when a new base is taken, and
      // Stripe's 404 to the cancellation counts as done: it is over, so it holds no deletion; it is asked about once more
      // on the deletion day instead, like any other taken as ended (rulings-7, 6: never a deletion held for ever).
      const pt = await newTeam({ trial: false }), p5 = await pays(pt); await all(pt, p5.events); await deliver(pt, S.refund(p5.i).events[0]);
      p5.s.erased = true; await deliver(pt, S.ev('customer.subscription.updated', S.out.subOut(p5.s), p5.s.id));
      const look0 = ((await adminLook(pt)).team.subs || []).find(x => x.sub === p5.s.id) || {};
      const k6 = await ticket(pt), p6 = S.pay({ ref: k6.ref, link: links.base, kind: 'base', tid: pt.tid, at: org.now() }); await all(pt, p6.events);
      const look1 = ((await adminLook(pt)).team.subs || []).find(x => x.sub === p5.s.id) || {};
      await all(pt, S.end(p6.s, 'canceled', org.now()).events); const ro = await bill(pt), logs0 = org.logs.length, calls0 = S.calls.length;
      await to(ro.deleteOn + MIN); await tick(pt); await sleep(300); await org.settle(); const gone = await org.peek({ team: pt.tid });
      const held = org.logs.slice(logs0).filter(l => l.message === 'org alarm subscription-missing ' + pt.tid).length, askedAgain = S.calls.slice(calls0).some(c => c.path === 'subscriptions/' + p5.s.id);
      ok('a refunded older base in doubt (Stripe shows nothing of it) that is cancelled when a new base is taken holds no deletion: the team goes on its deletion day, the old base asked about once more first (rulings-7, 6; review of X2)', !!look0.missing && look1.status === 'canceled' && !look1.missing && ro.state === 'readonly' && gone.head === null && held === 0 && askedAgain, J([look0, look1, ro.state, gone.head, held, askedAgain]));
    }

    function dateWords(t) { const d = new Date(t); return d.getUTCDate() + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
    // A notice as §10.9 wants it: to the admin, from the teams sender, the same words in text and HTML, the one link,
    // no amount of money, and nothing that could be a key, an id, sealed text, or something a person typed.
    function plain(m, t) {
      const linksIn = s => s.match(/https?:\/\/[^\s"<)]+/g) || [];
      return m.to === t.admin.email && m.from === 'Vdex <teams@vdex.crowmade.app>' && [...linksIn(m.text), ...linksIn(m.html)].every(l => l === SITE + '/index.html') && !/[$€£]|\bUSD\b|\d+\s*(dollars|US dollars)/i.test(m.text + m.subject) && !/[A-Za-z0-9_-]{22,}/.test(m.text.replace(/https:\/\/vdex\.crowmade\.app\/index\.html/g, '')) && !m.text.includes(t.tid) && !/<script|<img|<form/i.test(m.html) && m.html.replace(/<[^>]+>/g, '').replace(/&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, '') === m.text.replace(/\s+/g, '');
    }
  } catch (e) {
    console.log('FAIL the spec ran to its end — ' + (e && e.stack || e));
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const h of stops) await h.stop().catch(() => {});
  }
})();
