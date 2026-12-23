// Vdex for Organisations, when Enterprise lapses (B6, A4): what Enterprise adds carries on for 30 days after its
// subscription stops counting, and then pauses. In the grace an admin can still make someone an admin; after it the
// promotion is refused `enterprise`, while stepping an admin down still works. "Company sign-in only", as an admin
// signed it, is never rewritten: its stored value and signature stay exactly as they were, and only what applies
// (`effective`, and what policyFor tells a sign-in) turns it off, so email codes work again; the session length is
// every team's and does not change. Extra admins take a seat throughout (only the primary admin takes none). A late
// renewal is the same 30 days, not 30 more; a team whose base stopped has no grace. Through the real routes of the
// real Worker in workerd (tests/org-harness.cjs), against a small stand-in for Stripe's API (spec 420 has more).
const path = require('path');
const crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const DAY = 86400e3, YEAR = 365 * DAY, MONTH = 30 * DAY;
const rnd = n => crypto.randomBytes(n).toString('hex');
const sec = ms => Math.floor(ms / 1000);
const dayAfter = x => Math.floor(x / DAY) * DAY + 36 * 3600e3; // (billing.mjs: a deadline is 12:00 UTC on the day after)

function standIn(key) {
  const S = { subs: new Map(), sessions: [], invs: new Map(), cancelled: [], clock: () => Date.now() };
  let n = 0; const id = p => p + '_' + (++n).toString(36).padStart(4, '0') + rnd(8);
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const list = data => ({ object: 'list', has_more: false, data });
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
    if (p === 'checkout/sessions') { let all = [...S.sessions].reverse(); if (q.get('payment_link')) all = all.filter(c => c.link === q.get('payment_link')); return res(200, list(all.slice(0, 100).map(csOut))); }
    if (one) { const s = S.subs.get(one[1]); return s ? res(200, subOut(s, q.getAll('expand[]').includes('latest_invoice'))) : missing(); }
    if (p === 'invoices') return res(200, list([...S.invs.values()].filter(i => i.sub === q.get('subscription')).map(invOut)));
    return res(404, {});
  };
  const ev = (type, object) => ({ id: id('evt'), object: 'event', type, livemode: false, created: sec(Date.now()), data: { object } });
  S.pay = ({ ref, link, kind, at }) => {
    const long = kind === 'ent' ? MONTH : YEAR, amount = kind === 'ent' ? 20000 : 100000;
    const s = { id: id('sub'), kind, qty: 1, status: 'active', start: at, until: at + long }, i = { id: id('in'), sub: s.id, amount, made: at, end: at + long };
    s.inv = i.id; S.subs.set(s.id, s); S.invs.set(i.id, i);
    const c = { id: 'cs_test_' + rnd(16), link, ref, sub: s.id, created: at }; S.sessions.push(c);
    return { s, event: ev('checkout.session.completed', csOut(c)) };
  };
  S.end = s => { s.status = 'canceled'; s.ended = S.clock(); return ev('customer.subscription.deleted', subOut(s)); };
  // A renewal whose payment fails: a new period, unpaid (a month for Enterprise), and Stripe retries.
  S.lapse = s => { s.status = 'past_due'; s.until += s.kind === 'ent' ? MONTH : YEAR; return ev('customer.subscription.updated', subOut(s)); };
  return S;
}

(async () => {
  let org = null;
  try {
    const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'rk_test_' + rnd(24);
    const links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12), ent: 'plink_' + rnd(12) };
    const SHOP = { ORG_BUY_URL: 'https://buy.stripe.example/b/' + rnd(6), ORG_SEATS_URL: 'https://buy.stripe.example/s/' + rnd(6), ORG_ENT_URL: 'https://buy.stripe.example/e/' + rnd(6),
      ORG_PAYMENT_LINKS: Object.entries(links).map(([k, v]) => k + '=' + v).join(','), ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec };
    const S = standIn(apiKey);
    org = await startOrg({ root: ROOT, outbound: S.handle, vars: { ORG: 'on', ORG_PLAN: 'paid', ORG_TRIALS_MAX: '1000', ORG_EMAILS_PER_DAY: '30000', ...SHOP },
      limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, checkFirstMs: 100 * YEAR } });
    S.clock = () => org.now();
    const { proto, log, keys } = org.K, READS = proto.ADMINS_READS;
    let skew = 0;
    const go = async ms => { await org.flush(); skew += ms; await org.skew(skew); };
    const signHook = (raw, t) => 't=' + t + ',v1=' + crypto.createHmac('sha256', whsec).update(t + '.' + raw).digest('hex');
    const send = event => { const raw = JSON.stringify(event); return org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signHook(raw, sec(org.now())) } }); };
    const person = async email => { const p = await org.person(email); p.reads = READS; return p; };
    const fresh = async p => { const r = await p.api('GET', '/t/' + p.tid + '/billing'); if (r.status === 401) await p.signIn('join'); }; // (a token past its days, once the clock has moved on)
    const bill = async p => { await fresh(p); return (await p.api('GET', '/t/' + p.tid + '/billing')).body; };
    const ticket = async (p, kind) => { const res = await p.api('POST', '/t/' + p.tid + '/buy', { kind }); const hop = await org.fetch(res.body.url, { ip: p.ip }), u = new URL(hop.headers.get('location')); return u.searchParams.get('client_reference_id'); };
    const pays = async (p, kind) => { const ref = await ticket(p, kind), x = S.pay({ ref, link: links[kind], kind, at: org.now() }); const hook = await send(x.event); if (hook.status !== 200) throw new Error('payment not taken ' + J(hook.body)); await sleep(200); return x.s; };
    const newTeam = async n => { const p = await person(`admin${n}@lapse${n}.example`); await p.signIn('start'); const r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body)); return p; };
    const joinAs = async (ada, email) => { const p = await person(email), inv = await ada.invite(email, ['bookings', 'crew']); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'auto'); await p.joined(); await p.sync(); return p; };
    // An admin's device makes `mid` an admin, with the wraps of every key its devices lacked.
    const promote = async (by, mid) => {
      await fresh(by); await by.sync();
      const e = await by.entry('admins', { mid, admin: true }), next = await log.reduce(by.state, e).catch(() => by.state), m = by.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
      for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const res = await by.api('POST', '/t/' + by.tid + '/log', { prev: by.state.head, entries: [e], wraps: await by.wraps(list, next) });
      if (res.status === 200) await by.take([e]); return res;
    };
    const demote = async (by, mid) => { await fresh(by); await by.sync(); return by.post('admins', { mid, admin: false, pages: ['bookings'] }); };
    const policyFor = (tid, put) => org.fetch('/_test/policy?team=' + encodeURIComponent(tid), { method: 'POST', body: put === undefined ? {} : { put, stand: 'nobody.example' } }).then(r => r.body);
    const getPolicy = async p => { await fresh(p); return (await p.api('GET', '/t/' + p.tid + '/policy')).body; };

    /* ---------------------------------- a team on Enterprise, with a second admin ---------------------------------- */
    const ada = await newTeam(1), T = '/t/' + ada.tid;
    await pays(ada, 'base'); const ent = await pays(ada, 'ent');
    const bea = await joinAs(ada, 'bea@lapse1.example'), cal = await joinAs(ada, 'cal@lapse1.example'), dot = await joinAs(ada, 'dot@lapse1.example');
    let b = await bill(ada);
    ok('(the team is paid for and on Enterprise, with no grace while it is on)', b.state === 'paid' && b.ent === true && b.entGrace === undefined && b.entEnded === undefined, J(b));
    const seats0 = b.members;
    let r = await promote(ada, bea.mid);
    ok('(on Enterprise Ada makes Bea an admin)', r.status === 200, J(r));
    b = await bill(ada);
    ok('a second admin takes a seat: the members counted are the same (only the primary admin takes none)', b.members === seats0 && b.members === 3, J([seats0, b.members]));

    // "Company sign-in only", signed by Ada's device and stored with its signature, beside a live company sign-in and a
    // proven domain that nobody here has an address at: it holds, and covers nobody (435 has whom it covers).
    const at = org.now(), value = { session: 30, ssoOnly: true }, sig = await ada.dev.sign('policy', { t: ada.tid, policy: value, at });
    const stored = { ...value, at, by: ada.did, sig };
    let pf = await policyFor(ada.tid, stored);
    let pol = await getPolicy(bea);
    ok('on Enterprise, "company sign-in only" applies: effective ssoOnly true, and policyFor tells a sign-in so', J(pol.policy) === J(stored) && J(pol.effective) === J({ session: 30, ssoOnly: true }) && pf.policyFor.ssoOnly === true && pf.policyFor.session === 30, J([pol, pf]));

    /* ---------------------------------- Enterprise cancelled: the 30 days' grace ---------------------------------- */
    const endedAt = org.now(), gone = await send(S.end(S.subs.get(ent.id))); await sleep(300);
    b = await bill(ada);
    const graceEnd = dayAfter(sec(endedAt) * 1000 + MONTH);
    ok('Enterprise cancelled: `ent` reads false at once, and `entGrace` says when its 30 days\' grace ends', gone.status === 200 && b.state === 'paid' && b.ent === false && Math.abs(b.entGrace - graceEnd) <= DAY && b.entGrace > org.now() + 29 * DAY && b.entGrace <= org.now() + 32 * DAY && b.entEnded === undefined, J([gone.body, b, graceEnd]));
    const bb = await bill(bea);
    ok('…a member\'s billing says the same (the grace is no secret of the admin\'s)', bb.ent === false && bb.entGrace === b.entGrace, J(bb));
    r = await promote(ada, cal.mid);
    ok('in the grace an admin can still make someone an admin (isEnterprise is true through it)', r.status === 200 && ada.state.members[cal.mid].role === 'admin', J(r));
    b = await bill(ada);
    ok('…and that admin takes a seat too', b.members === seats0, J(b.members));
    pol = await getPolicy(bea); pf = await policyFor(ada.tid);
    ok('in the grace "company sign-in only" still applies', J(pol.policy) === J(stored) && pol.effective.ssoOnly === true && pol.effective.paused === undefined && pf.policyFor.ssoOnly === true, J([pol, pf]));

    await go(20 * DAY);
    b = await bill(ada);
    ok('20 days on, still in the grace', b.ent === false && b.entGrace > org.now(), J(b));

    /* ---------------------------------- after the grace: paused ---------------------------------- */
    await go(12 * DAY);
    b = await bill(ada);
    ok('after the 30 days: no grace any more; `entEnded` says when it ended', b.state === 'paid' && b.ent === false && b.entGrace === undefined && Math.abs(b.entEnded - graceEnd) <= DAY && b.entEnded <= org.now(), J(b));
    r = await demote(ada, cal.mid);
    ok('after the grace an extra admin can still be made a member again (stepping down to one is never refused)', r.status === 200 && ada.state.members[cal.mid].role === 'member', J(r));
    b = await bill(ada);
    ok('…and seats are counted as before (Cal took one as an admin and takes one as a member)', b.members === seats0, J(b.members));
    r = await promote(ada, dot.mid);
    ok('after the grace a promotion is refused `enterprise`', r.status === 402 && r.body.error === 'enterprise', J(r));
    b = await bill(ada);
    ok('extra admins stay, and still count as seats: the same members as before', b.members === seats0 && ada.state.members[bea.mid].role === 'admin', J([b.members, seats0]));
    pol = await getPolicy(bea); pf = await policyFor(ada.tid);
    const sigOk = await keys.verify(ada.dev.pub.sign, 'policy', { t: ada.tid, policy: value, at: pol.policy.at }, pol.policy.sig);
    ok('the stored "company sign-in only" and its signature are untouched, and still check out against Ada\'s device', J(pol.policy) === J(stored) && sigOk === true, J(pol.policy));
    ok('…but it is paused: effective ssoOnly false, paused `enterprise`; the session length is unchanged', J(pol.effective) === J({ session: 30, ssoOnly: false, paused: 'enterprise' }) && pol.session === 30, J(pol.effective));
    ok('…and policyFor tells a sign-in it does not apply, so email codes work again', pf.policyFor.ssoOnly === false && pf.policyFor.session === 30 && J(pf.stored) === J(stored), J(pf));
    const eve = await person('dot@lapse1.example'); const signed = await eve.signIn('join');
    ok('…a member signs in with an email code', !!eve.token && (!signed || signed.status === undefined || signed.status === 200), J(signed));

    // Enterprise bought again: on again at once, with no grace or end shown.
    await pays(ada, 'ent'); b = await bill(ada);
    ok('Enterprise bought again: on at once, `entGrace` and `entEnded` gone, and the promotion is taken', b.ent === true && b.entGrace === undefined && b.entEnded === undefined && (await promote(ada, cal.mid)).status === 200, J(b));
    pol = await getPolicy(bea);
    ok('…and "company sign-in only" applies again, from the same signed value', pol.effective.ssoOnly === true && pol.policy.sig === sig, J(pol));

    /* ---------------------------------- a late renewal: the same 30 days, not 30 more ---------------------------------- */
    const fay = await newTeam(2); await pays(fay, 'base'); const fe = await pays(fay, 'ent');
    await go(MONTH - DAY);
    const paidEnd = fe.until; // (S.lapse moves `until` on)
    const late = await send(S.lapse(S.subs.get(fe.id))); await sleep(200);
    b = await bill(fay);
    ok('Enterprise\'s renewal fails: it counts while Stripe retries (no grace yet)', late.status === 200 && b.ent === true && b.entGrace === undefined, J([late.body, b]));
    await go(29 * DAY); b = await bill(fay);
    const lateEnds = dayAfter(sec(paidEnd) * 1000 + MONTH);
    ok('…until 30 days past what was paid for', (org.now() < lateEnds) === (b.ent === true), J([b, lateEnds, org.now()]));
    await go(4 * DAY); b = await bill(fay);
    ok('…and then it is over: no 30 days more of grace (`entEnded` at the same moment)', b.ent === false && b.entGrace === undefined && Math.abs(b.entEnded - lateEnds) <= DAY, J([b, lateEnds]));
    // The session length is every team's: an admin still sets it after Enterprise has ended.
    const at2 = org.now(), set7 = await fay.api('POST', '/t/' + fay.tid + '/policy', { policy: { session: 7 }, at: at2, sig: await fay.dev.sign('policy', { t: fay.tid, policy: { session: 7 }, at: at2 }) });
    ok('after Enterprise has ended an admin still sets the session length (every team\'s, not Enterprise\'s)', set7.status === 200 && set7.body.session === 7 && J(set7.body.effective) === J({ session: 7 }), J(set7));

    /* ---------------------------------- no grace once the base has stopped ---------------------------------- */
    const gus = await newTeam(3); const gb = await pays(gus, 'base'); const ge = await pays(gus, 'ent');
    const stop = await send(S.end(S.subs.get(gb.id))); await sleep(400);
    b = await bill(gus);
    ok('the base cancelled: the team is read-only, Enterprise is cancelled at Stripe, and there is no grace', stop.status === 200 && b.state !== 'paid' && b.state !== 'late' && b.ent === false && b.entGrace === undefined && b.entEnded === undefined && S.cancelled.includes(ge.id), J([b, S.cancelled]));

    const logs = org.logs.filter(l => /lapse\d\.example|whsec_|rk_test_/.test(l.message));
    ok('nothing it did wrote an address or a secret to the log', logs.length === 0, J(logs));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
  await screens();
})();

// On real devices (js/org/space.js) against the Worker, the team's billing set by the test hooks: Make admin is offered
// in the grace and not after it; the Subscription card says when the grace ends and when Enterprise ended; the Notices
// card asks the admins to step down to one after the grace, the extra admin with Stop being admin; and the Sign-in card
// shows "company sign-in only" as "On, paused: Enterprise ended" while the signed value stays as it is.
async function screens() {
  const { chromium } = require('playwright');
  const B = require(path.join(REPO, 'tests/org-browser.cjs'));
  const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(150); } };
  const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
  const closeAll = d => d.page.evaluate(() => { for (const b of document.querySelectorAll('.sheet button')) if (/^(Close|Done|Cancel|Not now)$/.test(b.innerText.trim())) b.click(); });
  const sheetBtns = async (d, mid) => { await d.page.evaluate(async m => { const M = await import('./js/org/members.js'); M.memberSheet(O.team, m); }, mid); await sleep(200); const t = await d.page.locator('.sheet').last().locator('button').allInnerTexts(); await closeAll(d); await sleep(150); return t; };
  const lapse = d => d.page.evaluate(async () => { const M = await import('./js/org/members.js'); return M.lapseRows(O.team).map(li => ({ stage: li.dataset.stage, text: li.innerText, btns: [...li.querySelectorAll('button')].map(b => b.innerText) })); });
  // (the card drawn for a copy of the team: it reads the billing the device was sent by the hooks, not an admin's look,
  // which the route answers from the real billing)
  const card = d => d.page.evaluate(async () => { const Bi = await import('./js/org/billing.js'); const el = Bi.subscriptionCard({ ...O.team }, () => {}); return [...el.querySelectorAll('.org-ent')].map(p => p.dataset.ent + ': ' + p.textContent).join(' | '); });
  // The two cards of the one signed value: how often everyone signs in (js/org/session-ui.js), and "company sign-in only" (js/org/sso.js).
  const ssoLine = d => d.page.evaluate(async () => {
    const S = await import('./js/org/session-ui.js'), C = await import('./js/org/sso.js'), a = document.createElement('div'), b = document.createElement('div'); document.body.append(a, b);
    const offs = [S.card(a, O.team), C.card(b, O.team)]; await O.wait(() => /changed by|Set by|could not check|default/.test(a.textContent) && b.querySelector('[data-sso-only]')); const x = b.querySelector('[data-sso-only]');
    const out = { said: (a.querySelector('[data-session-said]') || {}).textContent || '', sso: x ? x.dataset.ssoOnly + ': ' + x.textContent : '' }; for (const f of offs) f(); a.remove(); b.remove(); return out; });
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0 } });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.lapseui@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.lapseui@example.com', ['bookings', 'crew']);
    const cmid = await B.joinTeam(org, a, c, 'cal.lapseui@example.com', ['bookings']);
    for (const d of [b, c, a]) await pull(d);
    await org.hooks({ ent: true }); await pull(a);
    await a.page.evaluate(async m => { await O.team.admin.makeAdmin(m); await O.settle(); }, bmid);
    for (const d of [a, b]) await pull(d);
    let r = await b.page.evaluate(() => O.team.admins().length);
    ok('(on Enterprise Ada made Bea an admin: two admins)', r === 2, r);
    ok('on Enterprise no lapse notice', (await lapse(a)).length === 0 && (await lapse(b)).length === 0);

    // In the grace.
    const graceEnd = Date.now() + 12 * DAY;
    await org.hooks({ ent: false, entGrace: graceEnd }); for (const d of [a, b]) await pull(d);
    let btns = await sheetBtns(a, cmid);
    ok('in the grace Make admin is still offered', btns.includes('Make admin'), btns);
    r = await card(a);
    ok('in the grace the Subscription card says Enterprise has ended and when what it adds pauses', /^grace: Enterprise has ended\. What it adds carries on until /.test(r) && /your staff list/.test(r) && /company sign-in only/.test(r) && /Frame\.io links/.test(r) && /asked to step down/.test(r), r);
    r = await lapse(b);
    ok('in the grace each admin\'s Notices card says when it pauses, with nothing to press yet', r.length === 1 && r[0].stage === 'grace' && /carries on until/.test(r[0].text) && r[0].btns.length === 0 && (await lapse(a)).length === 1, r);
    ok('…and a member\'s card has no such notice', (await (async () => { await pull(c); return lapse(c); })()).length === 0);

    // The signed "company sign-in only", as Part B's route will store it.
    const tid = await a.page.evaluate(() => O.team.tid), at = Date.now();
    const stored = await a.page.evaluate(async ({ at }) => { const x = O.team._, policy = { session: 30, ssoOnly: true }; return { ...policy, at, by: x.me.did, sig: await x.me.sign('policy', { t: x.tid, policy, at }) }; }, { at });
    await org.fetch('/_test/policy?team=' + encodeURIComponent(tid), { method: 'POST', body: { put: stored, stand: 'nobody.example' } });
    r = await ssoLine(b);
    ok('in the grace "company sign-in only" shows as on, set by Ada (the signature checks out)', /^on: On\. The sign-in settings were last changed by /.test(r.sso) && !/by you/.test(r.sso) && /^The sign-in settings were last changed by /.test(r.said), r);

    // After the grace.
    await org.hooks({ ent: false, entEnded: Date.now() - DAY }); for (const d of [a, b]) await pull(d);
    btns = await sheetBtns(a, cmid);
    ok('after the grace Make admin is not offered', !btns.includes('Make admin'), btns);
    r = await card(a);
    ok('after the grace the Subscription card says when Enterprise ended', /^ended: Enterprise ended on /.test(r), r || '(no Enterprise line)');
    r = await ssoLine(b);
    ok('after the grace the Company sign-in card shows "On, paused: Enterprise ended", still last changed by Ada', /^enterprise: On, paused: Enterprise ended\./.test(r.sso) && /last changed by/.test(r.said), r);
    const kept = (await org.fetch('/_test/policy?team=' + encodeURIComponent(tid), { method: 'POST', body: {} })).body;
    ok('…while the server keeps the signed value exactly as Ada signed it, and tells a sign-in it does not apply', JSON.stringify(kept.stored) === JSON.stringify(stored) && kept.policyFor.ssoOnly === false, kept);
    const ra = await lapse(a), rb = await lapse(b);
    ok('after the grace the primary admin is told the other admins are asked to step down (each after the first takes a seat)', ra.length === 1 && ra[0].stage === 'ended' && /asks the other admins/.test(ra[0].text) && /takes a seat/.test(ra[0].text) && ra[0].btns.length === 0, ra);
    ok('…and the other admin is asked to stop being one, with Stop being admin', rb.length === 1 && rb[0].stage === 'ended' && /Please stop being an admin/.test(rb[0].text) && rb[0].btns.includes('Stop being admin'), rb);
    await b.page.evaluate(async () => { const M = await import('./js/org/members.js'); const li = M.lapseRows(O.team, () => {})[0]; document.body.append(li); li.querySelector('button').click(); });
    await until(() => b.page.evaluate(() => /Stop being an admin\?/.test(([...document.querySelectorAll('.sheet')].pop() || {}).innerText || '')));
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Stop being admin' }).first().click();
    r = await until(() => b.page.evaluate(() => O.team.me.role === 'member'), 20000);
    ok('Stop being admin from the notice makes Bea a member again', r === true);
    await closeAll(b); await pull(a); await pull(b);
    ok('…and with one admin left, no lapse notice for anyone', (await lapse(a)).length === 0 && (await lapse(b)).length === 0);
    // One admin and a staff list: the 30 days are still said, and what stops after them.
    await org.hooks({ ent: false, entGrace: graceEnd }); await pull(a);
    ok('one admin and nothing that stops: nothing is said', (await lapse(a)).length === 0);
    await a.page.evaluate(() => { O.team._.staffList = true; });   // (as the Staff list card reads it)
    r = await lapse(a);
    ok('one admin and a staff list: the grace is said, with what stops after it', r.length === 1 && r[0].stage === 'grace' && /takes no more changes from your staff list/.test(r[0].text) && /company sign-in only is paused/.test(r[0].text) && !/other admins/.test(r[0].text), r);
  } catch (e) { console.log('FAIL the screens crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
}
