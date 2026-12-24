// Vdex for Organisations, the Enterprise tier in billing (B6, A1): a monthly Stripe subscription of its own, sold through
// a Payment Link of its own (ORG_ENT_URL, ent=plink_… in ORG_PAYMENT_LINKS), only on top of a base that is paid for, one
// at a time, and never outliving the base: when the base is cancelled, ends, the team is deleted or wound down, the
// Enterprise subscription is cancelled at Stripe too. Through the real routes of the real Worker in workerd
// (tests/org-harness.cjs), against a small stand-in for Stripe's API in this file (spec 138 has the whole one). No key,
// secret or Payment Link address is in this file: each run makes up its own.
const path = require('path');
const crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { promote, stepDown } = require(path.join(REPO, 'tests/org-step.cjs'));
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
const J = v => String(JSON.stringify(v)).slice(0, 800);
const DAY = 86400e3, HOUR = 3600e3, YEAR = 365 * DAY, MONTH = 30 * DAY;
const rnd = n => crypto.randomBytes(n).toString('hex');
const sec = ms => Math.floor(ms / 1000);

// Stripe, as much as the Worker reads of it: Checkout Sessions, subscriptions (with their latest invoice), invoices,
// and the one write, a cancellation. An Enterprise subscription runs a month, the others a year.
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
    const long = kind === 'ent' ? MONTH : YEAR, amount = kind === 'ent' ? 20000 : kind === 'base' ? 100000 : 4000 * qty;
    const s = { id: id('sub'), kind, qty, status: 'active', start: at, until: at + long }, i = { id: id('in'), sub: s.id, amount, made: at, end: at + long };
    s.inv = i.id; S.subs.set(s.id, s); S.invs.set(i.id, i);
    const c = { id: 'cs_test_' + rnd(16), link, ref, sub: s.id, created: at }; S.sessions.push(c);
    return { s, event: ev('checkout.session.completed', csOut(c)) };
  };
  // The buyer cancels at Link, at once.
  S.end = s => { s.status = 'canceled'; s.ended = S.clock(); return ev('customer.subscription.deleted', subOut(s)); };
  // The renewal's payment fails: a new period, unpaid, and Stripe retries.
  S.lapse = s => { s.status = 'past_due'; s.until += YEAR; return ev('customer.subscription.updated', subOut(s)); };
  return S;
}

(async () => {
  let org = null;
  try {
    const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'rk_test_' + rnd(24);
    const links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12), ent: 'plink_' + rnd(12) };
    const SHOP = { ORG_BUY_URL: 'https://buy.stripe.example/b/' + rnd(6), ORG_SEATS_URL: 'https://buy.stripe.example/s/' + rnd(6), ORG_ENT_URL: 'https://buy.stripe.example/e/' + rnd(6),
      ORG_PAYMENT_LINKS: Object.entries(links).map(([k, v]) => k + '=' + v).join(','), ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec };
    const pass = 'a passphrase made up for spec 420', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), shopPair = await codes.newKeyPair();
    const owner = await codes.openKeyFile(ownerFile, pass);
    const S = standIn(apiKey);
    org = await startOrg({ root: ROOT, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey }, outbound: S.handle, vars: { ORG: 'on', ORG_PLAN: 'paid', ORG_TRIALS_MAX: '1000', ORG_EMAILS_PER_DAY: '30000', ...SHOP },
      limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, checkFirstMs: 100 * YEAR } });
    S.clock = () => org.now();
    const { proto } = org.K;
    let skew = 0;
    const go = async ms => { await org.flush(); skew += ms; await org.skew(skew); };
    const sign = (raw, t) => 't=' + t + ',v1=' + crypto.createHmac('sha256', whsec).update(t + '.' + raw).digest('hex');
    const send = event => { const raw = JSON.stringify(event); return org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign(raw, sec(org.now())) } }); };
    const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
    const owedList = async () => (await admin({ op: 'owed' })).body.owed || [];
    const tick = async tid => { await org.alarm({ team: tid }); await org.alarm({ team: tid }); await org.settle(); };
    let teams = 0;
    const newTeam = async () => {
      const i = ++teams, p = await org.person(`admin${i}@ent${i}.example`); await p.signIn('start');
      const r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
      return p;
    };
    const ticket = async (p, kind) => { const res = await p.api('POST', '/t/' + p.tid + '/buy', { kind }); if (res.status !== 200) return { res }; const hop = await org.fetch(res.body.url, { ip: p.ip }), loc = hop.headers.get('location'), u = loc ? new URL(loc) : null; return { res, hop, url: u, ref: u ? u.searchParams.get('client_reference_id') : null }; };
    const pays = async (p, kind, k) => { k = k || await ticket(p, kind); if (!k.ref) throw new Error('no ticket for ' + kind + ' ' + J(k.res.body)); const x = S.pay({ ref: k.ref, link: links[kind], kind, at: org.now() }); return { k, ...x, hook: await send(x.event) }; };
    const again = async (p, fn) => { let r = await fn(); if (r && r.status === 401) { await p.signIn('join'); r = await fn(); } return r; }; // (a token past its days, once the clock has moved on)
    const bill = async p => (await again(p, () => p.api('GET', '/t/' + p.tid + '/billing'))).body;
    const endTeam = async (p, entry) => { const asked = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: p.ip, body: { email: p.email, purpose: 'forget' } }); return p.api('POST', '/t/' + p.tid + '/end', { entry, code: await org.codeFor(p.email, { after: asked - 50 }) }); };
    const acts = async p => ((await p.api('GET', '/t/' + p.tid + '/activity')).body.entries || []).map(e => e.ev).filter(Boolean);

    ok('proto: ENTERPRISE is the kind `ent`, 200 a month, 3 admins at most; isEnt names it', J(proto.ENTERPRISE) === J({ kind: 'ent', price: 200, every: 'month', admins: 3 }) && proto.isEnt('ent') && !proto.isEnt('base') && !proto.isAddon('ent'), J(proto.ENTERPRISE));

    /* ---------------------------------- not on sale without ORG_ENT_URL ---------------------------------- */
    const ada = await newTeam(), T = '/t/' + ada.tid;
    await org.set({ vars: { ...SHOP, ORG_ENT_URL: '' } });
    const noUrl = { price: await org.fetch('/org/price', { ip: '10.88.0.1' }) };
    await pays(ada, 'base'); noUrl.bill = await bill(ada); noUrl.ticket = await ticket(ada, 'ent');
    ok('with ORG_ENT_URL missing Enterprise is not on sale: /org/price names no `ent`, the admin is not offered it, and a ticket is refused not-ready',
      noUrl.price.status === 200 && noUrl.price.body.ent === undefined && noUrl.bill.sell === true && noUrl.bill.sellEnt === false && noUrl.ticket.res.status === 503 && noUrl.ticket.res.body.error === 'not-ready', J([noUrl.price.body, noUrl.bill, noUrl.ticket.res.body]));
    await org.set({ vars: { ...SHOP, ORG_PAYMENT_LINKS: `base=${links.base},seats=${links.seats}` } });
    const noLink = await org.fetch('/org/price', { ip: '10.88.0.2' });
    ok('…and so without an `ent` Payment Link', noLink.status === 200 && noLink.body.ent === undefined, J(noLink.body));
    await org.set({ vars: SHOP });
    const price = await org.fetch('/org/price', { ip: '10.88.0.3' });
    ok('/org/price gives Enterprise at 200.00 (a month) beside the base', price.status === 200 && price.body.ent && price.body.ent.price === '200.00' && price.body.base.price === '1000.00', J(price.body));

    /* ---------------------------------- only after the base ---------------------------------- */
    const early = await newTeam(), first = await ticket(early, 'ent');
    ok('a team on its trial cannot buy Enterprise (base-first): it is added to a team that is paid for', first.res.status === 400 && first.res.body.why === 'base-first', J(first.res.body));
    let b = await bill(ada);
    ok('a paid team is not on Enterprise until it buys it, and its admin is offered it (sellEnt)', b.state === 'paid' && b.ent === false && b.sellEnt === true && b.entSub === undefined, J(b));
    const k1 = await ticket(ada, 'ent'), k2 = await ticket(ada, 'ent');
    ok('the admin\'s Add Enterprise goes to Enterprise\'s own Payment Link, with the team\'s reference', k1.res.status === 200 && k1.url && k1.url.origin + k1.url.pathname === SHOP.ORG_ENT_URL && /^t_[A-Za-z0-9_-]{22}[A-Za-z0-9_-]{16}$/.test(k1.ref), J([k1.res.body, String(k1.url)]));
    const e1 = await pays(ada, 'ent', k1);
    b = await bill(ada);
    ok('paid: the team is on Enterprise, and the admin sees the subscription with its month', e1.hook.status === 200 && b.ent === true && b.entSub && b.entSub.sub === e1.s.id && b.entSub.until === sec(e1.s.until) * 1000 && b.entSub.cancelAtEnd === false, J([e1.hook.body, b]));
    const held = await ticket(ada, 'ent');
    ok('a second Enterprise is not sold beside one that counts (ent-held)', held.res.status === 400 && held.res.body.error === 'bad-request' && held.res.body.why === 'ent-held', J(held.res.body));
    // A second payment made on a page opened before the first was paid (both tickets taken to Stripe): it pays for nothing.
    const e2 = await pays(ada, 'ent', k2); await sleep(300);
    const owed2 = (await owedList()).find(r => r.sub === e2.s.id);
    b = await bill(ada);
    ok('…a second Enterprise that arrives all the same pays for nothing: cancelled at Stripe at once and put on the owner\'s list as owed', e2.hook.status === 200 && e2.hook.body.ignored === 'second-ent' && S.cancelled.includes(e2.s.id) && !!owed2 && owed2.why === 'second-ent' && owed2.amount === 20000 && b.entSub.sub === e1.s.id, J([e2.hook.body, S.cancelled, owed2]));
    const act1 = await acts(ada);
    ok('the activity log has a billing line for Enterprise starting', act1.some(e => e.k === 'bill' && e.ent === true), J(act1));

    // Stripe's ids reach only the admin; store apps are refused.
    const inv = await ada.invite('bea@ent1.example', ['bookings']), bea = await org.person('bea@ent1.example');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined();
    const bb = (await bea.sync()).body.billing, bg = await bill(bea);
    ok('a member\'s billing says the team is on Enterprise, without the subscription\'s Stripe id or anything for sale', bb.ent === true && bb.entSub === undefined && bb.sellEnt === undefined && bg.ent === true && bg.entSub === undefined && bg.sell === false, J([bb, bg]));
    const byBea = await bea.api('POST', T + '/buy', { kind: 'ent' });
    ok('…and a member cannot buy it (forbidden)', byBea.status === 403, J(byBea));
    const play = await org.person(ada.email, { kind: 'play' }); await play.signIn('join');
    const inPlay = await play.api('POST', T + '/buy', { kind: 'ent' });
    ok('in a store app Enterprise is refused like every purchase (apps)', inPlay.status === 403 && inPlay.body.error === 'apps', J(inPlay));
    const strange = await ada.api('POST', T + '/buy', { kind: 'enterprise' });
    ok('a kind that is not one is a bad request', strange.status === 400 && strange.body.why === undefined, J(strange));

    /* ---------------------------------- it never outlives the base ---------------------------------- */
    // 1. The base cancelled at Link, at once.
    const c0 = S.cancelled.length, gone = await send(S.end(S.subs.get((await bill(ada)).base.sub))); await sleep(300);
    b = await bill(ada); const owedE = (await owedList()).find(r => r.sub === e1.s.id);
    ok('the base cancelled: Enterprise reads false at once, and its subscription is cancelled at Stripe too',
      gone.status === 200 && b.state !== 'paid' && b.state !== 'late' && b.ent === false && b.entSub === undefined && S.cancelled.slice(c0).includes(e1.s.id), J([gone.body, b, S.cancelled.slice(c0)]));
    ok('…and what was paid for the rest of its month goes on the owner\'s list', !!owedE && owedE.why === 'base-ended' && owedE.amount === 20000, J(owedE));
    const act2 = await acts(ada);
    ok('…and the activity log has a billing line for Enterprise ending', act2.some(e => e.k === 'bill' && e.ent === false), J(act2));

    // 2. Team end: the admin deletes the team.
    const cara = await newTeam(); await pays(cara, 'base'); const ec = await pays(cara, 'ent');
    const ended = await endTeam(cara, await cara.entry('end', {}));
    ok('the team deleted by its admin: its Enterprise subscription is cancelled at Stripe with the base', ended.status === 200 && S.cancelled.includes(ec.s.id), J([ended.status, ended.body, S.cancelled]));

    // 3. The base ended: its renewal failed, and the 30 days a late payment counts ran out (no event: the alarm finds it).
    const dan = await newTeam(), bd = await pays(dan, 'base'), ed = await pays(dan, 'ent');
    await go(YEAR - 2 * DAY);
    const late = await send(S.lapse(bd.s)); b = await bill(dan);
    ok('…while the base is late (its payment failing, inside the 30 days) Enterprise still reads true', late.status === 200 && b.state === 'late' && b.ent === true && !S.cancelled.includes(ed.s.id), J([late.body, b]));
    await go(40 * DAY); await tick(dan.tid); await sleep(300); await tick(dan.tid);
    b = await bill(dan);
    ok('…and once the late base stops counting, Enterprise reads false and is cancelled at Stripe by the alarm', b.state === 'readonly' && b.ent === false && S.cancelled.includes(ed.s.id), J([b, S.cancelled]));

    // 4. Enterprise paid for once the base has ended (a page opened before): it is on top of nothing, so it buys nothing.
    const fay = await newTeam(), bf = await pays(fay, 'base'), kf = await ticket(fay, 'ent'); await send(S.end(S.subs.get(bf.s.id))); await sleep(200);
    const lone = await pays(fay, 'ent', kf); await sleep(300); const owedL = (await owedList()).find(r => r.sub === lone.s.id), twice = await pays(fay, 'ent', kf); b = await bill(fay);
    ok('Enterprise paid for after the base ended buys nothing: ignored as ent-alone, cancelled at Stripe at once and owed, and its reference is spent', lone.hook.status === 200 && lone.hook.body.ignored === 'ent-alone' && b.ent === false && S.cancelled.includes(lone.s.id) && !!owedL && owedL.why === 'ent-alone' && owedL.amount === 20000 && twice.hook.body.ignored !== 'ent-alone' && !!twice.hook.body.ignored, J([lone.hook.body, b, S.cancelled, owedL, twice.hook.body]));

    // 5. Two admins, more members than seats, and a new primary admin.
    const READS = org.K.proto.ADMINS_READS, withReads = p => { p.reads = READS; return p; }, joins = async (a, email) => { const v = await a.invite(email, ['bookings']), p = withReads(await org.person(email)); await p.signIn('join'); await p.join(a.tid, v.mid); await a.sync(); await a.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p; };
    const gil = withReads(await newTeam()); await gil.sync(); await pays(gil, 'base'); await pays(gil, 'ent'); const hal = await joins(gil, 'hal@ent-two.example'); const ida = await joins(gil, 'ida@ent-two.example'); await promote(org, gil, hal);
    await org.set({ limits: { baseSeats: 1 } }); await tick(gil.tid); const over = (await bill(gil)).over; await go(16 * DAY); await tick(gil.tid);
    const fresh = async p => { await p.signIn('join'); await p.sync(); };
    await fresh(gil); await fresh(hal); const byHal = await hal.post('settings', { admit: 'strict' }); await hal.sync(); const byGil = await gil.post('settings', { admit: 'strict' });
    await hal.sync(); const other = await hal.post('admins', { mid: ida.mid, admin: true }), stops = await hal.post('admins', { mid: hal.mid, admin: false, pages: ['bookings'] });
    ok('past the 14 days with more members than seats only the primary admin writes: the second admin is refused over-seats', !!over && byHal.status === 402 && byHal.body.error === 'over-seats' && byGil.status === 200, J([over, byHal.body, byGil.body]));
    ok('…who may still stop being an admin, and make nobody one', other.status === 402 && stops.status === 200, J([other.body, stops.body]));
    await org.set({ limits: { baseSeats: null } }); await tick(gil.tid);

    // The payment fails once the primary admin has stepped down: the email goes to the new one, or waits for their address.
    for (const [n, sends] of [['jan', true], ['kit', false]]) {
      const a = withReads(await newTeam()); await a.sync(); const base = await pays(a, 'base'); await pays(a, 'ent'); const heir = await joins(a, n + '@ent-three.example'); await promote(org, a, heir);
      const took = await stepDown(org, a, heir, sends ? { email: heir.email } : {}), n0 = org.mail.length, got = () => org.mail.slice(n0).filter(m => m.to === heir.email && /payment/i.test(m.subject)).length;
      await send(S.lapse(base.s)); await tick(a.tid); await go(HOUR); await tick(a.tid); const at0 = got(); await heir.signIn('join'); await org.settle(); await sleep(200); await go(DAY + HOUR); await tick(a.tid); await go(DAY + HOUR); await tick(a.tid); const at1 = got();
      ok(sends ? 'a payment that fails right after a step-down is said to the new primary admin at once, and once' : '…and with no address of theirs yet it is not lost: it goes, once, when they have signed in', took.status === 200 && at0 === (sends ? 1 : 0) && at1 === 1, J([took.body, at0, at1, org.mail.slice(n0).map(m => [m.to, m.subject])]));
    }

    // 6. The owner's wind-down: every team ends, Enterprise with the rest.
    const eve = await newTeam(); await pays(eve, 'base'); const ee = await pays(eve, 'ent');
    const marks = [];
    for (let i = 0, after = null; i < 10; i++) { const r = await admin({ op: 'wind-down', confirm: 'end every team', n: 10, ...(after ? { after } : {}) }); marks.push(r.status); if (r.status !== 200 || !r.body.next) break; after = r.body.next; }
    await go(2 * DAY);
    for (let k = 0; k < 6 && !S.cancelled.includes(ee.s.id); k++) { await tick(eve.tid); await sleep(200); }
    ok('the owner\'s wind-down cancels a team\'s Enterprise subscription at Stripe with the base', marks.every(s => s === 200) && S.cancelled.includes(ee.s.id), J([marks, S.cancelled]));

    const logs = org.logs.filter(l => /ent\d\.example|whsec_|rk_test_/.test(l.message));
    ok('nothing it did wrote an address or a secret to the log', logs.length === 0, J(logs));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();
