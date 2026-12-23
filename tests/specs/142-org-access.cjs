// Vdex for Organisations, the server's doors: who may ask it for what, and what it does while it is not ready
// (docs/organisations-design.md §10.2, §10.3, §10.8, §10.11, §17). The cases of the final review's access and
// operations items, made through the real routes of the real Worker in workerd (tests/org-harness.cjs):
//   a  another website cannot make its visitors' browsers ask for codes (a JSON body, from Vdex's own page or none);
//      the check people pass before a code is sent, off until the owner sets its keys; an address's codes kept from one
//      requester alone
//   b  a sign-in acts only for its own address: a team refuses a token for another address on a device it knows, and
//      deleting a team takes a code from the admin's own mailbox
//   c  the EU place: off unless ORG_PLACE is exactly `eu`; Stripe's 403 never cancels a team
//   d  the alarms: not-ready is closed; a failed alarm comes back; nothing runs down while nothing is on sale
//   e  the archived-booking note is sealed for the bookings page
//   f  a removed device is shown nothing after its removal, also once the team has ended; Delete my organisation
//      sign-in voids old tokens for starting and joining too, and keeps "Don't invite this address again"
//   g  the admin's end cancels a payment whose Stripe event has not come; a $0 or trialing subscription is not paid;
//      a key that may not cancel sells nothing
//   h  a changed ORG_SECRET is noticed: the server stays off until the old value is back
//   i  ORG_TOKEN_SECRET changed gracefully: while ORG_TOKEN_SECRET_OLD holds the old value, tokens and tickets signed
//      with it are still taken; everything new is signed with the new one only; an unusable old value is ignored
//   j  while ORG=closed people can still delete their sign-in and admins their team; the owner's wind-down ends every
//      team in batches (its subscriptions cancelled, its admin emailed, the team deleted), also while closed
//   k  the owner's notice to every admin (review finding 35): the service's closing (at least 60 days ahead), a change of the companies that handle teams' information (at least 30) or a breach,
//      fixed words only, one email to each team's admin through the team's own queue, never twice for the same notice
// ORG142=<letters> runs some groups only. Needs `npm ci --prefix cloudflare`.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 400);
const want = g => !process.env.ORG142 || process.env.ORG142.includes(g);
const DAY = 86400e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, openPerMinute: 5000, openPerDay: 50000 };
// Stripe's settings, made up: with them something is on sale (the Payment Links, the key, the webhook's secret).
const SHOP = { ORG_BUY_URL: 'https://buy.stripe.example/b/1', ORG_SEATS_URL: 'https://buy.stripe.example/s/1', ORG_PAYMENT_LINKS: 'base=plink_basebase1, seats=plink_seatseat1', ORG_STRIPE_SECRET_KEY: 'rk_test_' + 'k'.repeat(20), ORG_STRIPE_WEBHOOK_SECRET: 'whsec_' + 'x'.repeat(32) };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  const adminOf = async (org, email, opts) => { const a = await org.person(email, opts); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
  try {
    /* ============ a: another site's page, the check before a code, an address's codes (review item 3) ============ */
    if (want('a')) {
      const org = await open({ vars: VARS, limits: ROOMY }), T = org.K.proto.ORG_TERMS_VERSION;
      const ask = (email, headers = {}, raw = false) => org.fetch('/org/auth/start', { method: 'POST', ip: '10.142.0.' + (1 + (ask.n = (ask.n || 0) + 1) % 200), headers, body: raw ? JSON.stringify({ email, purpose: 'start', terms: T }) : { email, purpose: 'start', terms: T } });
      const sentTo = email => org.mail.filter(m => m.to === email).length;
      // A page on another site can send a "simple" request with no question asked first (a text/plain body, a form):
      // the server takes a body only as JSON, which no other site's page can send without the browser asking first.
      const plain = await ask('plain@cross.example', { 'Content-Type': 'text/plain' }, true), form = await ask('form@cross.example', { 'Content-Type': 'application/x-www-form-urlencoded' }, true), none = await ask('none@cross.example', { 'Content-Type': '' }, true);
      await org.settle();
      ok('a code is asked for only with a JSON body: text/plain, a form\'s type or none is `bad-request`, and nothing is sent', [plain, form, none].every(r => r.status === 400 && r.body.error === 'bad-request') && !sentTo('plain@cross.example') && !sentTo('form@cross.example') && !sentTo('none@cross.example'), J([plain, form, none].map(r => [r.status, r.body])));
      // A browser names the page a request comes from (Origin, and Sec-Fetch-Site, which no page can set).
      const evil = await ask('evil@cross.example', { Origin: 'https://evil.example' }), cross = await ask('cross@cross.example', { 'Sec-Fetch-Site': 'cross-site' }), sameSite = await ask('sibling@cross.example', { 'Sec-Fetch-Site': 'same-site', Origin: 'https://crowmade.app' }), nul = await ask('null@cross.example', { Origin: 'null' });
      await org.settle();
      ok('a request from another site\'s page is refused (`forbidden`) before anything is counted or sent: another origin, a cross-site or same-site fetch, a page with no origin of its own', [evil, cross, sameSite, nul].every(r => r.status === 403 && r.body.error === 'forbidden') && !['evil', 'cross', 'sibling', 'null'].some(n => sentTo(n + '@cross.example')), J([evil, cross, sameSite, nul].map(r => [r.status, r.body])));
      const own = await ask('own@cross.example', { Origin: org.url, 'Sec-Fetch-Site': 'same-origin' }), typed = await ask('typed@cross.example', { 'Sec-Fetch-Site': 'none' }), bare = await ask('bare@cross.example');
      await org.settle();
      ok('…and from Vdex\'s own page, or from no page at all (the desktop app\'s way through, a script), it is taken as before', [own, typed, bare].every(r => r.status === 200 && r.body.sent === true) && sentTo('own@cross.example') === 1 && sentTo('bare@cross.example') === 1, J([own, typed, bare].map(r => [r.status, r.body])));
      // Signed-in routes too (a token in a header already needs the browser to ask first; the rule is the same).
      const pat = await adminOf(org, 'pat@cross.example'), tick = await pat.api('POST', '/t/' + pat.tid + '/live-ticket', undefined, { headers: { Origin: 'https://evil.example' } });
      const tickOwn = await pat.api('POST', '/t/' + pat.tid + '/live-ticket', undefined, { headers: { Origin: org.url } }), pushPlain = await pat.api('POST', '/t/' + pat.tid + '/live-ticket', '{}', { headers: { 'Content-Type': 'text/plain' } });
      ok('a signed-in request from another site\'s page is refused the same, and a body that is not JSON is `bad-request`; Vdex\'s own page asks as before', tick.status === 403 && tick.body.error === 'forbidden' && tickOwn.status === 200 && pushPlain.status === 400, J([tick.status, tick.body, tickOwn.status, pushPlain.status, pushPlain.body]));
      // GETs change nothing and stay open to a link (Buy's page, the status); the owner's signed tool keeps its CORS.
      const status = await org.fetch('/org/status', { headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } }), pre = await org.fetch('/org/admin', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' } });
      const adminPost = await org.fetch('/org/admin', { method: 'POST', headers: { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }, body: { op: 'totals' } });
      ok('…while a GET, the owner\'s tool (its own signature; a local file) and its preflight are not touched by the rule', status.status === 200 && pre.status === 204 && adminPost.status === 401 && adminPost.body.error === 'unauthorised', J([status.status, pre.status, adminPost.status, adminPost.body]));
    }
    if (want('a')) {
      // The check people pass before a code to start a team is sent (Cloudflare Turnstile), stood in for here at its
      // real address. Off until the owner sets both its keys; then a start code goes only with a check Cloudflare passed.
      const checks = [];
      const outbound = async request => {
        const u = new URL(request.url);
        if (u.hostname !== 'challenges.cloudflare.com') return undefined;
        const b = await request.json().catch(() => ({})); checks.push({ path: u.pathname, ...b });
        if (b.response === 'down') return new Response('{}', { status: 500 });
        return new Response(JSON.stringify({ success: b.secret === 'ts-secret' && /^good/.test(b.response || '') }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
      const org = await open({ vars: VARS, limits: ROOMY, outbound }), T = org.K.proto.ORG_TERMS_VERSION;
      const ask = (email, purpose, check, ip = '10.143.0.' + (1 + (ask.n = (ask.n || 0) + 1) % 200)) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email, purpose, terms: T, ...(check !== undefined ? { check } : {}) } });
      const sentTo = email => org.mail.filter(m => m.to === email).length;
      const off = await ask('off@check.example', 'start'), status0 = (await org.fetch('/org/status')).body;
      await org.set({ vars: { ORG_TURNSTILE_SECRET: 'ts-secret' } }); const half = await ask('half@check.example', 'start'), status1 = (await org.fetch('/org/status')).body;
      await org.settle();
      ok('the check is off while its keys are unset, or only one of them is: a start code goes as before, nothing asks Cloudflare, and the status answer names no check', off.status === 200 && half.status === 200 && sentTo('off@check.example') === 1 && sentTo('half@check.example') === 1 && !checks.length && status0.check === undefined && status1.check === undefined, J([off.body, half.body, checks, status0, status1]));
      await org.set({ vars: { ORG_TURNSTILE_SITE: '0x4AAAAAAAtestsite' } });
      const reqs0 = (await org.peek({ meter: 1 })).req.reduce((n, r) => n + r.codes, 0);
      const missing = await ask('missing@check.example', 'start'), bad = await ask('bad@check.example', 'start', 'forged'), long = await ask('long@check.example', 'start', 'good' + 'x'.repeat(3000)), down = await ask('down@check.example', 'start', 'down');
      await org.settle();
      const reqs1 = (await org.peek({ meter: 1 })).req.reduce((n, r) => n + r.codes, 0), status2 = (await org.fetch('/org/status')).body;
      ok('with both keys set, a start code needs a check Cloudflare passed: none, a forged one or one too long is `forbidden` (`check`), Cloudflare unreachable is `server`; nothing is sent and nothing counted against the day', [missing, bad, long].every(r => r.status === 403 && r.body.error === 'forbidden' && r.body.check === true) && down.status === 500 && ['missing', 'bad', 'long', 'down'].every(n => !sentTo(n + '@check.example')) && reqs1 === reqs0, J([missing, bad, long, down].map(r => [r.status, r.body]).concat([reqs0, reqs1])));
      ok('…and the status answer names the check\'s site key, so the app can show it', status2.check === '0x4AAAAAAAtestsite', J(status2));
      const good = await ask('good@check.example', 'start', 'good-token', '10.143.9.9'); await org.settle();
      const seen = checks.find(c => c.response === 'good-token');
      ok('a start with a check Cloudflare passed is sent its code; Cloudflare is asked with the secret, the check and the asker\'s internet address, and nothing else', good.status === 200 && sentTo('good@check.example') === 1 && !!seen && seen.path === '/turnstile/v0/siteverify' && seen.secret === 'ts-secret' && seen.remoteip === '10.143.9.9' && J(Object.keys(seen).sort()) === J(['path', 'remoteip', 'response', 'secret']), J([good.body, seen]));
      // Join, recover and delete codes go only to addresses that are in a team or invited: they need no check (the
      // desktop app's page cannot show one), and are bounded per address and requester below.
      const pat = await adminOf(org, 'pat@check.example').catch(e => e), joinAsk = await ask('pat@check.example', 'recover');
      ok('…while a code to join, recover or delete needs no check', joinAsk.status === 200, J(joinAsk.body));
      // One requester cannot spend all of an address's codes for the day: the last is kept for anyone else (the person
      // on another network), so whoever knows an admin's address cannot lock them out of recovery from one place.
      await org.set({ vars: { ORG_TURNSTILE_SECRET: null, ORG_TURNSTILE_SITE: null } });
      const victim = 'vic@check.example', before = sentTo(victim), asks = [];
      for (let i = 0; i < 4; i++) { asks.push(await ask(victim, 'start', undefined, '10.144.0.1')); await org.settle(); }
      const mine = sentTo(victim) - before, other = await ask(victim, 'start', undefined, '10.144.0.2'); await org.settle();
      ok('one requester is sent at most 3 of an address\'s 4 codes a day, answered the same each time; the 4th goes to an ask from elsewhere', asks.every(r => r.status === 200 && r.body.sent === true) && mine === 3 && other.status === 200 && sentTo(victim) - before === 4, J([asks.map(r => r.body), mine, sentTo(victim)]));
      void pat;
    }
    /* ============ b: a sign-in acts only for its own address (review item 8) ============ */
    if (want('b')) {
      const org = await open({ vars: VARS, limits: ROOMY });
      const pat = await adminOf(org, 'pat@shared.example'), T = '/t/' + pat.tid;
      const before = await pat.api('GET', T + '/sync');
      // Someone else at the admin's unlocked computer signs in there with their own address: the device's keys are
      // the admin's device's, the token is for another address.
      const sam = Object.assign(Object.create(Object.getPrototypeOf(pat)), pat, { email: 'sam@shared.example', token: null });
      const signed = await sam.signIn('start');
      const sync = await sam.api('GET', T + '/sync'), ticket = await sam.api('POST', T + '/live-ticket'), log = await sam.api('GET', T + '/log');
      ok('a team refuses a token for another address on a device it knows (`unauthorised`): it acts only for the address its member was let in with', signed.status === 200 && before.status === 200 && [sync, ticket, log].every(r => r.status === 401 && r.body.error === 'unauthorised'), J([signed.status, sync.status, sync.body, ticket.status, log.status]));
      // Deleting the team: the code must come from the admin's own mailbox, never from the address the token is for.
      await org.fetch('/org/auth/start', { method: 'POST', ip: sam.ip, body: { email: sam.email, purpose: 'forget' } }); await org.settle();
      const samCode = await org.codeFor(sam.email), entry = await sam.entry('end', {});
      const end = await sam.api('POST', T + '/end', { entry, code: samCode || '000000' }), still = await pat.api('GET', T + '/sync');
      const live = await pat.live(), hello = await live.wait('hello'); live.close();
      ok('…so the team cannot be deleted from it with a code sent to that other address; the admin\'s own sign-in still works, socket and all', end.status === 401 && still.status === 200 && !!hello, J([end.status, end.body, still.status, !!hello]));
    }
    /* ============ c: the EU place, and Stripe's 403 (review item 10) ============ */
    if (want('c')) {
      const org = await open({ vars: VARS, limits: ROOMY }), T = org.K.proto.ORG_TERMS_VERSION;
      const asks = async () => ({ status: (await org.fetch('/org/status')).body.mode, start: (await org.fetch('/org/auth/start', { method: 'POST', ip: '10.145.0.' + (++asks.n % 200 + 1), body: { email: 'p' + asks.n + '@place.example', purpose: 'start', terms: T } })).status });
      asks.n = 0;
      const seen = {};
      // (The local runtime cannot place objects in a jurisdiction, so the harness runs on `auto`, allowed only here.)
      for (const [name, v] of [['unset', ''], ['upper case', 'EU'], ['spaces', ' eu '], ['another', 'us'], ['auto', 'auto']]) { await org.set({ vars: { ORG_PLACE: v }, anyPlace: false }); seen[name] = await asks(); }
      await org.set({ vars: { ORG_PLACE: null }, anyPlace: true });
      ok('organisations stay off unless ORG_PLACE is exactly `eu`: unset, `EU`, ` eu `, another place or `auto` say `off` and answer not-ready, so no team is ever made outside the EU', Object.values(seen).every(s => s.status === 'off' && s.start === 503), J(seen));
      // A Stripe event for a team the server cannot find (403: an id that is no team, as after a changed place) is
      // never a reason to cancel: only a team that is gone (410) is.
      const whsec = SHOP.ORG_STRIPE_WEBHOOK_SECRET, calls = [], tid = 't_' + 'Q'.repeat(22), ref = tid + 'R'.repeat(16), sub = 'sub_' + 'S'.repeat(14);
      const stripe = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, outbound: async request => {
        const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
        calls.push(request.method + ' ' + u.pathname);
        const j = b => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (u.pathname.startsWith('/v1/checkout/sessions/')) return j({ id: 'cs_1', status: 'complete', mode: 'subscription', client_reference_id: ref, payment_link: 'plink_basebase1', subscription: sub });
        if (u.pathname === '/v1/subscriptions/' + sub && request.method === 'GET') return j({ id: sub, status: 'active', items: { data: [{ current_period_end: 2e9, quantity: 1 }] }, latest_invoice: { status: 'paid', amount_paid: 100000, currency: 'usd', lines: { data: [{ period: { end: 2e9 } }] } } });
        if (request.method === 'DELETE') return j({ id: sub, status: 'canceled' });
        return new Response('{}', { status: 404 });
      } });
      const raw = JSON.stringify({ id: 'evt_' + 'E'.repeat(14), type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_1', client_reference_id: ref } } }), at = Math.floor(stripe.now() / 1000);
      const sig = 't=' + at + ',v1=' + require('crypto').createHmac('sha256', whsec).update(at + '.' + raw).digest('hex');
      const hook = await stripe.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig } });
      ok('a payment for a team the server cannot find (403) cancels nothing at Stripe: it is answered, and logged for the owner', hook.status === 200 && !calls.some(c => c.startsWith('DELETE')) && stripe.logs.some(l => l.message === 'org webhook team-unknown ' + tid), J([hook.status, hook.body, calls, stripe.logs.map(l => l.message)]));
    }

    /* ============ d: the alarms (review items 13, 14, 15) ============ */
    if (want('d')) {
      const HOUR = 3600e3;
      const org = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, outbound: async request => (new URL(request.url).hostname === 'api.stripe.com' ? new Response('{}', { status: 404 }) : undefined) });
      const pat = await adminOf(org, 'pat@alarm.example'), T = '/t/' + pat.tid;
      const peek = () => org.peek({ team: pat.tid });
      // An upload never finished: the alarm deletes it 24 hours on (a deadline like any other).
      const up = await pat.api('POST', T + '/files', { room: 'g', size: 1000, n: 1 }); await org.flush();
      await org.skew(25 * HOUR);
      // 13. A secret that is broken (or a binding, or the place, missing): the Worker answers not-ready to everyone,
      // and the alarm must do as it does while closed: nothing deleted, nothing sent, the time noted.
      await org.set({ vars: { ORG_SECRET: 'too-short' } });
      const refused = await pat.api('GET', T + '/sync'), run = await org.alarm({ team: pat.tid }), p1 = await peek();
      ok('while the server is not ready (a broken secret) the alarm does what it does while closed: nothing is deleted, the time is noted, and it looks again in an hour', refused.status === 503 && up.status === 200 && p1.files.some(f => f.fid === up.body.fid) && Number.isFinite(p1.pausedAt) && p1.alarm > Date.now() + HOUR - 60e3, J([refused.status, up.body, p1.files, p1.pausedAt, p1.alarm, run]));
      await org.set({ vars: { ORG_SECRET: null } });
      await org.alarm({ team: pat.tid }); const p2 = await peek();
      ok('…and once it is ready again the alarm runs: the stale upload goes, and the stop is over', !p2.files.some(f => f.fid === up.body.fid) && !p2.pausedAt, J([p2.files, p2.pausedAt]));
      // 14. An alarm that fails is not the end of the team's clock: it is logged and comes back within the hour.
      await org.fetch('/_test/hooks', { method: 'POST', body: { alarmFails: true } });
      const failed = await org.alarm({ team: pat.tid }), p3 = await peek();
      await org.hooks({ reset: true });
      ok('an alarm that fails is logged (`org alarm server <tid>`) and set again for within the hour, so a team is never left without one', p3.alarm !== null && p3.alarm > Date.now() + 30 * 60e3 && p3.alarm <= Date.now() + HOUR + 60e3 && org.logs.some(l => l.message === 'org alarm server ' + pat.tid), J([failed, p3.alarm, org.logs.slice(-3)]));
      await org.skew(0);
    }
    if (want('d')) {
      // 15. Nothing on sale (a Stripe setting unset): no team can pay, so no trial runs out and nothing is deleted;
      // the time is added to the deadlines once something is on sale.
      const DAY_ = 86400e3, org = await open({ vars: VARS, limits: ROOMY, outbound: async request => (new URL(request.url).hostname === 'api.stripe.com' ? new Response('{}', { status: 404 }) : undefined) });
      const pat = await adminOf(org, 'pat@nosale.example'), T = '/t/' + pat.tid, ends0 = (await pat.api('GET', T + '/billing')).body.trialEnds;
      await org.flush(); await org.alarm({ team: pat.tid });
      await org.skew(20 * DAY_); await org.alarm({ team: pat.tid }); await org.alarm({ team: pat.tid });
      const b20 = (await pat.api('GET', T + '/billing')).body, p20 = await org.peek({ team: pat.tid });
      ok('while nothing is on sale a team\'s trial does not run out: 20 days on it is still on its trial, the time is noted, and nobody is warned', b20.state === 'trial' && Number.isFinite(p20.unsoldAt) && !p20.pausedAt && !org.mail.some(m => m.to === pat.email && /trial/i.test(m.subject)), J([ends0, b20, p20.unsoldAt, p20.pausedAt, org.mail.map(m => m.subject)]));
      await org.set({ vars: SHOP }); await org.alarm({ team: pat.tid });
      const on = (await pat.api('GET', T + '/billing')).body, p21 = await org.peek({ team: pat.tid });
      ok('…and once something is on sale the time that stood still is added: the trial ends about 20 days later than it would have (a stop is given back with a day more), and the clock runs again', on.state === 'trial' && on.trialEnds >= ends0 + 19 * DAY_ && on.trialEnds <= ends0 + 23 * DAY_ && !p21.unsoldAt && !p21.pausedAt, J([ends0, on, p21.unsoldAt]));
      await org.skew(0);
    }

    /* ============ f: the review's smaller points that must hold before switch-on ============ */
    if (want('f')) {
      const org = await open({ vars: VARS, limits: ROOMY });
      const pat = await adminOf(org, 'pat@lows.example'), T = '/t/' + pat.tid;
      const memberOf = async (email, pages = ['bookings']) => { const inv = await pat.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(pat.tid, inv.mid); await pat.sync(); await pat.admit(p.req); await p.joined(); p.cursor = ''; return p; };
      // "Don't invite this address again" outlasts Delete my organisation sign-in: it is the person's word, not their sign-in.
      const qi = await pat.invite('quin@lows.example', ['bookings']); await org.settle();
      const stop = org.mail.filter(m => m.to === 'quin@lows.example').pop().text.match(/\/org\/no-invites\?k=(\S+)/)[1];
      await org.fetch('/org/no-invites', { method: 'POST', body: 'k=' + encodeURIComponent(stop), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, raw: true });
      const quin = await org.person('quin@lows.example'); await quin.signIn('start');
      const after2 = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: quin.ip, body: { email: quin.email, purpose: 'forget' } }); await org.settle();
      const forgot = await quin.api('POST', '/auth/forget', { code: await org.codeFor(quin.email, { after: after2 }) }), kept = await org.peek({ mailbox: quin.ah });
      await org.skew(11 * 60e3); const n0 = org.mail.length, again = await pat.api('POST', T + '/invite/resend', { mid: qi.mid, email: 'quin@lows.example' }); await org.settle(); const quiet = org.mail.length === n0; await org.skew(0);
      ok('"Don\'t invite this address again" outlasts Delete my organisation sign-in: the next invitation is not emailed', forgot.status === 200 && !!kept.m && kept.m.noInvites === true && !(kept.m.floor > 0 && kept.m.sess) && again.status === 200 && quiet, J([forgot.status, kept.m, again.status, again.body, quiet]));
      // A removed member's device is shown the log up to the entry that took it out, and never what came after, also
      // once the team has ended (its token is good for up to 30 days, and the log is kept a week after the end).
      const mo = await memberOf('mo@lows.example'); await pat.sync(); const rm = await pat.post('remove', { mid: mo.mid }), out = pat.state.n;
      const nia = await memberOf('nia@lows.example'); await pat.sync();
      const before = await mo.api('GET', T + '/log?from=0', undefined, { head: 0 });
      await org.fetch('/org/auth/start', { method: 'POST', ip: pat.ip, body: { email: pat.email, purpose: 'forget' } }); await org.settle();
      const end = await pat.api('POST', T + '/end', { entry: await pat.entry('end', {}), code: await org.codeFor(pat.email) });
      const log = await mo.api('GET', T + '/log?from=0', undefined, { head: 0 }), sync = await mo.api('GET', T + '/sync', undefined, { head: 0 });
      const last = r => { const e = (r.body.entries || r.body.log || []); return e.length ? e[e.length - 1].n : -1; };
      ok('a removed member\'s device is shown the log only up to its removal, before and after the team has ended: nothing of who came after', rm.status === 200 && end.status === 200 && before.status === 200 && last(before) === out && log.status === 200 && last(log) === out && sync.status >= 400 && (sync.body.log || []).every(e => e.n <= out) && !J([log.body, sync.body]).includes(nia.did), J([rm.status, end.status, out, last(before), last(log), sync.status, sync.body.error, (sync.body.log || []).map(e => e.n)]));
      // Delete my organisation sign-in voids every token made before it: also for starting a team and asking to join one.
      const kit = await org.person('kit@lows.example'); await kit.signIn('start');
      const after = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: kit.ip, body: { email: kit.email, purpose: 'forget' } }); await org.settle();
      const gone = await kit.api('POST', '/auth/forget', { code: await org.codeFor(kit.email, { after }) });
      const started = await kit.startTeam();
      const joined = await kit.api('POST', '/join', { tid: 't_' + 'A'.repeat(22), mid: 'm_x', req: {} });
      ok('after Delete my organisation sign-in an old token starts no team and asks to join none (`unauthorised`)', gone.status === 200 && started.status === 401 && started.body.error === 'unauthorised' && joined.status === 401 && joined.body.error === 'unauthorised', J([gone.status, gone.body, started.status, started.body, joined.status, joined.body]));
    }

    /* ============ e: an archived booking's note is the Bookings page's (review item 9) ============ */
    if (want('e')) {
      const org = await open({ vars: VARS, limits: ROOMY }), { proto } = org.K;
      const pat = await adminOf(org, 'pat@arch.example');
      const memberOf = async (email, pages) => { const inv = await pat.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(pat.tid, inv.mid); await pat.sync(); await pat.admit(p.req); await p.joined(); p.cursor = ''; return p; };
      const bea = await memberOf('bea@arch.example', ['bookings']), cy = await memberOf('cy@arch.example', ['crew']);
      // The note an archived booking leaves (js/org/space.js archive()) is sealed under the scope its kind names.
      const put = await pat.push('arch:old1', { id: 'old1', title: 'TEAM-SECRET harbour shoot', client: 'TEAM-SECRET client', date: '2025-01-02', endDate: '2025-01-03', where: 'Google Drive', at: org.now(), size: 10, updatedAt: org.now() });
      await bea.sync(); await cy.sync();
      const seen = p => Object.values(p.recs).filter(r => r.s === put.item.s && r.k === put.item.k).length;
      ok('an archived booking\'s note (its title, client and dates) is sealed under the Bookings page\'s key: a member with Bookings gets it, a member with Crew only never does', proto.scopeOfRid('arch:old1') === 'bookings' && put.result && put.result.ok && seen(bea) === 1 && seen(cy) === 0 && !(cy.ring.bookings), J([proto.scopeOfRid('arch:old1'), put.result, seen(bea), seen(cy)]));
    }
    /* ============ g: the admin's end and Stripe ============ */
    if (want('g')) {
      // The admin pays, and Stripe's event has not come (it failed to be taken, or is late): deleting the team asks
      // Stripe for that payment too, and cancels it, so nobody is charged for a team that is gone.
      const st = { refs: [], calls: [] }, sub = 'sub_' + 'G'.repeat(14), made = () => Math.floor(Date.now() / 1000);
      const j = b => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      const session = () => ({ id: 'cs_g1', object: 'checkout.session', status: 'complete', mode: 'subscription', client_reference_id: st.refs[0], payment_link: 'plink_basebase1', subscription: sub, created: st.at });
      const org = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, outbound: async request => {
        const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
        st.calls.push(request.method + ' ' + u.pathname);
        if (u.pathname === '/v1/checkout/sessions') return j({ object: 'list', has_more: false, data: st.refs.length && u.searchParams.get('payment_link') === 'plink_basebase1' ? [session()] : [] });
        if (u.pathname === '/v1/checkout/sessions/cs_g1' && st.refs.length) return j(session());
        if (u.pathname === '/v1/subscriptions/' + sub && request.method === 'GET') return j({ id: sub, object: 'subscription', status: st.cancelled ? 'canceled' : 'active', start_date: st.at, items: { data: [{ current_period_start: st.at, current_period_end: st.at + 365 * 86400, quantity: 1 }] }, latest_invoice: { status: 'paid', amount_paid: 100000, currency: 'usd', created: st.at, status_transitions: { paid_at: st.at }, lines: { data: [{ period: { start: st.at, end: st.at + 365 * 86400 } }] } } });
        if (u.pathname === '/v1/subscriptions/' + sub && request.method === 'DELETE') { st.cancelled = true; return j({ id: sub, object: 'subscription', status: 'canceled' }); }
        return new Response(JSON.stringify({ error: { message: 'none' } }), { status: 404 });
      } });
      const gil = await adminOf(org, 'gil@end.example'), T = '/t/' + gil.tid;
      const buy = await gil.api('POST', T + '/buy', { kind: 'base' }), hop = buy.status === 200 ? await org.fetch(buy.body.url, { ip: gil.ip }) : null, loc = hop && hop.headers.get('location');
      if (!loc) throw new Error('no ticket: ' + J([buy.status, buy.body, hop && hop.status]));
      st.refs.push(new URL(loc).searchParams.get('client_reference_id')); st.at = made();
      await org.fetch('/org/auth/start', { method: 'POST', ip: gil.ip, body: { email: gil.email, purpose: 'forget' } }); await org.settle();
      const end = await gil.api('POST', T + '/end', { entry: await gil.entry('end', {}), code: await org.codeFor(gil.email) });
      ok('the admin\'s end finds a payment whose Stripe event has not come, and cancels it before the team goes', end.status === 200 && st.calls.includes('DELETE /v1/subscriptions/' + sub), J([end.status, end.body, st.calls]));
      // A subscription counts as paid only for money paid: a $0 invoice (a 100% promotion code) or a Stripe-side trial
      // pays for nothing: the team is not paid (one on its trial stays on it).
      const subs = {}, whsec = SHOP.ORG_STRIPE_WEBHOOK_SECRET;
      const shop = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, outbound: async request => {
        const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
        const cs = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(u.pathname), sb = /^\/v1\/subscriptions\/(sub_\w+)$/.exec(u.pathname);
        if (cs && subs[cs[1]]) { const x = subs[cs[1]]; return j({ id: cs[1], object: 'checkout.session', status: 'complete', mode: 'subscription', client_reference_id: x.ref, payment_link: 'plink_basebase1', subscription: x.sub, created: x.at }); }
        const x = sb && Object.values(subs).find(v => v.sub === sb[1]);
        if (x && request.method === 'GET') { const inv = x.amount === null ? null : { object: 'invoice', status: 'paid', amount_paid: x.amount, currency: 'usd', created: x.at, status_transitions: { paid_at: x.at }, lines: { data: [{ period: { start: x.at, end: x.at + 365 * 86400 } }] } };
          return j({ id: x.sub, object: 'subscription', status: x.status, start_date: x.at, items: { data: [{ current_period_start: x.at, current_period_end: x.at + (x.status === 'trialing' ? 30 : 365) * 86400, quantity: 1 }] }, latest_invoice: inv }); }
        if (u.pathname === '/v1/invoices') return j({ object: 'list', has_more: false, data: [] });
        if (x && request.method === 'DELETE') return j({ id: x.sub, object: 'subscription', status: 'canceled' });
        return new Response(JSON.stringify({ error: { message: 'none' } }), { status: 404 });
      } });
      const states = {};
      for (const [name, status, amount, ip] of [['zero', 'active', 0, '10.142.7.1'], ['trialing', 'trialing', null, '10.142.7.2']]) {
        const a = await adminOf(shop, name + '@paid.example', { ip }), TT = '/t/' + a.tid, was = (await a.api('GET', TT + '/billing')).body.state, tk = await a.api('POST', TT + '/buy', { kind: 'base' }), hp = await shop.fetch(tk.body.url, { ip });
        const csid = 'cs_' + name, at = Math.floor(Date.now() / 1000); subs[csid] = { ref: new URL(hp.headers.get('location')).searchParams.get('client_reference_id'), sub: 'sub_' + name.toUpperCase().padEnd(14, 'Z'), status, amount, at };
        const raw = JSON.stringify({ id: 'evt_' + name.padEnd(14, 'E'), type: 'checkout.session.completed', livemode: false, data: { object: { id: csid, client_reference_id: subs[csid].ref } } }), ts = Math.floor(shop.now() / 1000);
        const hook = await shop.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + ts + ',v1=' + require('crypto').createHmac('sha256', whsec).update(ts + '.' + raw).digest('hex') } });
        states[name] = { hook: hook.status, was, bill: (await a.api('GET', TT + '/billing')).body };
      }
      ok('a $0 invoice or a Stripe-side trial pays for nothing: the team is not paid, has no paid-until date, and a trial runs on', Object.values(states).every(x => x.hook === 200 && x.bill.state !== 'paid' && x.bill.state !== 'late' && !x.bill.paidUntil && (x.was !== 'trial' || x.bill.state === 'trial')), J(states));
      // A key that may not cancel (no "Subscriptions: Write") sells nothing: the server tries the one write it needs on a
      // subscription that does not exist (404: it may; 403: it may not) before sending anyone to pay.
      const tried = [];
      const ro = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, outbound: async request => {
        const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
        tried.push(request.method + ' ' + u.pathname);
        if (request.method === 'DELETE') return new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'The provided key does not have the required permissions for this endpoint.' } }), { status: 403 });
        return new Response(JSON.stringify({ error: { message: 'none' } }), { status: 404 });
      } });
      const ida = await adminOf(ro, 'ida@key.example', { ip: '10.142.8.1' }), tk = await ida.api('POST', '/t/' + ida.tid + '/buy', { kind: 'base' }), go = tk.status === 200 ? await ro.fetch(tk.body.url, { ip: ida.ip, raw: true }) : null;
      ok('a Stripe key that may not cancel sells nothing: /org/buy sends nobody to pay ("Not on sale just now"), and the log says why', !!go && go.status === 503 && !go.headers.get('location') && tried.some(c => /^DELETE \/v1\/subscriptions\/sub_\w+$/.test(c)) && ro.logs.some(l => l.message === 'org stripe key-cannot-cancel'), J([tk.status, go && go.status, tried, ro.logs.map(l => l.message)]));
    }
    /* ============ h: the secrets ============ */
    if (want('h')) {
      // ORG_SECRET is never changed: a server that finds another value than the one it started with is not ready (every
      // address's hash would differ, and who is in which team would be quietly lost), until the old value is back.
      const org = await open({ vars: VARS, limits: ROOMY }), T = org.K.proto.ORG_TERMS_VERSION; let n = 0;
      const asks = async () => ({ status: (await org.fetch('/org/status')).body.mode, start: (await org.fetch('/org/auth/start', { method: 'POST', ip: '10.146.0.' + (++n), body: { email: 's' + n + '@secret.example', purpose: 'start', terms: T } })).status });
      const first = await asks();
      await org.set({ vars: { ORG_SECRET: require('crypto').randomBytes(32).toString('base64') } }); const other = await asks();
      await org.set({ vars: { ORG_SECRET: null } }); const back = await asks();
      ok('a changed ORG_SECRET leaves the server off (not-ready, and the log says `org secret changed`) until the old value is back', first.status === 'on' && first.start === 200 && other.status === 'off' && other.start === 503 && org.logs.some(l => l.message === 'org secret changed') && back.status === 'on' && back.start === 200, J([first, other, back, org.logs.map(l => l.message)]));
    }
    if (want('i')) {
      // A graceful change of ORG_TOKEN_SECRET (docs/organisations.md): the old value goes to ORG_TOKEN_SECRET_OLD, the new
      // one to ORG_TOKEN_SECRET. Until the old one is removed, what was signed with it is still taken (devices refresh
      // onto the new key meanwhile); nothing is ever signed with it.
      const org = await open({ vars: VARS, limits: ROOMY }), rnd = () => require('crypto').randomBytes(32).toString('base64');
      const A = rnd(), B = rnd();
      const me = async t => (await org.fetch('/org/me', { token: t })).status;
      const refresh = async p => { const at = org.now(), r = await org.fetch('/org/auth/refresh', { method: 'POST', ip: p.ip, body: { token: p.token, at, sig: await p.dev.sign('auth', { token: p.token, at }) } }); return r.status === 200 ? r.body.token : null; };
      await org.set({ vars: { ORG_TOKEN_SECRET: A } });
      const a = await adminOf(org, 'rot-a@example.com'), b = await org.person('rot-b@example.com'); await b.signIn('start');
      const tA = a.token, tB = b.token, kA = await a.ticket();
      await org.set({ vars: { ORG_TOKEN_SECRET: B, ORG_TOKEN_SECRET_OLD: A } });
      const during = { me: await me(tA), status: (await org.fetch('/org/status')).body.mode };
      let ws = null; try { ws = org.socket(a.tid, kA, { ip: a.ip }); during.live = (await ws.opened) === true; } catch { during.live = false; } finally { try { ws && ws.close(); } catch { /* closed */ } }
      const tA2 = await refresh(a), c = await org.person('rot-c@example.com'); await c.signIn('start'); const tC = c.token;
      ok('with ORG_TOKEN_SECRET_OLD set to the old value, a token and a socket ticket signed with it are still taken, and a refresh gives a new token', during.status === 'on' && during.me === 200 && during.live === true && !!tA2 && (await me(tA2)) === 200, J(during));
      // Only the new key signs: with the old one alone, nothing made during the overlap is taken.
      await org.set({ vars: { ORG_TOKEN_SECRET: A, ORG_TOKEN_SECRET_OLD: null } });
      const onlyOld = { refreshed: await me(tA2), signedIn: await me(tC) };
      ok('…and nothing is signed with the old value: a refreshed token and a new sign-in are refused by a server that has only the old key', onlyOld.refreshed === 401 && onlyOld.signedIn === 401, J(onlyOld));
      // The old value removed: what was signed with it is refused, what was signed with the new one is taken.
      await org.set({ vars: { ORG_TOKEN_SECRET: B, ORG_TOKEN_SECRET_OLD: null } });
      const after = { old: await me(tB), refreshed: await me(tA2), signedIn: await me(tC) };
      ok('…and once ORG_TOKEN_SECRET_OLD is removed, a token signed with the old value is refused and the new ones are still taken', after.old === 401 && after.refreshed === 200 && after.signedIn === 200, J(after));
      // An unusable old value (too short, not base64) is ignored: the server stays on, the log says so, and only the new key counts.
      await org.set({ vars: { ORG_TOKEN_SECRET: B, ORG_TOKEN_SECRET_OLD: 'not a key' } });
      const bad = { status: (await org.fetch('/org/status')).body.mode, old: await me(tB), now: await me(tC) };
      ok('an unusable ORG_TOKEN_SECRET_OLD is ignored: the server stays on, takes only the new key, and the log says `org token secret old unusable`', bad.status === 'on' && bad.old === 401 && bad.now === 200 && org.logs.some(l => l.message === 'org token secret old unusable'), J([bad, org.logs.map(l => l.message).slice(-5)]));
    }
    /* ============ j: the service closed, and wound down (review finding 36) ============ */
    if (want('j')) {
      // The terms promise that people can always leave and delete what is kept about them: while ORG=closed, a code to
      // delete, Delete my organisation sign-in and an admin's delete of their team still work. And the owner can end
      // every team at once, for the wind-down: in batches, each team's subscriptions cancelled, its admin emailed, and
      // the team deleted, also while the service is closed.
      const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
      const pass = 'a passphrase made up for spec 142', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), shopPair = await codes.newKeyPair();
      const owner = await codes.openKeyFile(ownerFile, pass);
      const st = { refs: [], calls: [] }, sub = 'sub_' + 'W'.repeat(14), made = () => Math.floor(Date.now() / 1000);
      const j = b => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      const session = () => ({ id: 'cs_w1', object: 'checkout.session', status: 'complete', mode: 'subscription', client_reference_id: st.refs[0], payment_link: 'plink_basebase1', subscription: sub, created: st.at });
      const org = await open({ vars: { ...VARS, ...SHOP }, limits: ROOMY, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey }, outbound: async request => {
        const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
        st.calls.push(request.method + ' ' + u.pathname);
        if (u.pathname === '/v1/checkout/sessions') return j({ object: 'list', has_more: false, data: st.refs.length && u.searchParams.get('payment_link') === 'plink_basebase1' ? [session()] : [] });
        if (u.pathname === '/v1/checkout/sessions/cs_w1' && st.refs.length) return j(session());
        if (u.pathname === '/v1/subscriptions/' + sub && request.method === 'GET') return j({ id: sub, object: 'subscription', status: st.cancelled ? 'canceled' : 'active', start_date: st.at, items: { data: [{ current_period_start: st.at, current_period_end: st.at + 365 * 86400, quantity: 1 }] }, latest_invoice: { status: 'paid', amount_paid: 100000, currency: 'usd', created: st.at, status_transitions: { paid_at: st.at }, lines: { data: [{ period: { start: st.at, end: st.at + 365 * 86400 } }] } } });
        if (u.pathname === '/v1/subscriptions/' + sub && request.method === 'DELETE') { st.cancelled = true; return j({ id: sub, object: 'subscription', status: 'canceled' }); }
        return new Response(JSON.stringify({ error: { message: 'none' } }), { status: 404 });
      } });
      const T = org.K.proto.ORG_TERMS_VERSION;
      const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
      // (each on a domain of its own: a free trial is one a domain.) ana has paid (Stripe's event has not come: the wind-down asks Stripe, as the admin's own end does); ben has a member, dot.
      const ana = await adminOf(org, 'ana@ana.down.example'), TA = '/t/' + ana.tid;
      const buy = await ana.api('POST', TA + '/buy', { kind: 'base' }), hop = buy.status === 200 ? await org.fetch(buy.body.url, { ip: ana.ip }) : null, loc = hop && hop.headers.get('location');
      if (!loc) throw new Error('no ticket: ' + J([buy.status, buy.body, hop && hop.status]));
      st.refs.push(new URL(loc).searchParams.get('client_reference_id')); st.at = made();
      const ben = await adminOf(org, 'ben@ben.down.example'), cat = await adminOf(org, 'cat@cat.down.example'), eve = await adminOf(org, 'eve@eve.down.example'), TE = '/t/' + eve.tid;
      const inv = await ben.invite('dot@dot.down.example', ['bookings'], { mail: false }); if (!inv.mid) throw new Error('no invitation: ' + J(inv.res && inv.res.body)); const dot = await org.person('dot@dot.down.example'); await dot.signIn('join'); await dot.join(ben.tid, inv.mid); await ben.sync(); await ben.admit(dot.req); await dot.joined();
      const fay = await org.person('fay@fay.down.example'); await fay.signIn('start');
      const gus = await org.person('gus@gus.down.example'); await gus.signIn('start');
      const rec = await eve.push('booking:b1', { id: 'b1', title: 'A shoot', date: '2027-01-10' }), up = await eve.api('POST', TE + '/files', { room: 'g', size: 100, n: 1 });
      await org.settle();

      await org.set({ vars: { ORG: 'closed' } });
      const t0 = Date.now();
      const startAsk = await org.fetch('/org/auth/start', { method: 'POST', ip: fay.ip, body: { email: fay.email, purpose: 'start', terms: T } });
      const forgetAsk = await org.fetch('/org/auth/start', { method: 'POST', ip: fay.ip, body: { email: fay.email, purpose: 'forget' } }); await org.settle();
      const code = await org.codeFor(fay.email, { after: t0 }), forgot = await fay.api('POST', '/auth/forget', { code: code || '000000' }), box = await org.peek({ mailbox: fay.ah });
      const sync = await ben.api('GET', '/t/' + ben.tid + '/sync'), joinAsk = await gus.signIn('join'), verified = await gus.signIn('forget');
      ok('while ORG=closed a person can still delete their organisation sign-in: a code to delete is sent, checked and taken; a code for anything else, and every other route, still answer `closed`',
        startAsk.status === 503 && startAsk.body.error === 'closed' && forgetAsk.status === 200 && !!code && forgot.status === 200 && !!box.m && box.m.floor > 0 && !box.m.in && sync.status === 503 && sync.body.error === 'closed' && joinAsk.status === 503 && joinAsk.body.error === 'closed' && verified.status === 200,
        J([startAsk.status, startAsk.body, forgetAsk.status, forgetAsk.body, !!code, forgot.status, forgot.body, box.m, sync.status, joinAsk.status, joinAsk.body, verified.status, verified.body]));
      // Someone still in a team cannot (Delete my organisation sign-in works once a person is in no team, and leaving is
      // a change the stop refuses): the terms' maintenance clause says so, and what they can do instead.
      const tD = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: dot.ip, body: { email: dot.email, purpose: 'forget' } }); await org.settle();
      const dotForgot = await dot.api('POST', '/auth/forget', { code: (await org.codeFor(dot.email, { after: tD })) || '000000' });
      const clause = (/<li data-p="maintenance">([\s\S]*?)<\/li>/.exec(require('fs').readFileSync(path.join(ROOT, 'org-terms.html'), 'utf8')) || [])[1] || '';
      ok('…but someone still in a team cannot while closed (`in-team`: leaving is a change the stop refuses), and the terms\' maintenance clause says so: they ask their admin to delete the team, or wait until the server is back',
        dotForgot.status === 409 && dotForgot.body.error === 'in-team' && !/anyone can still delete their organisation sign-in/.test(clause) && /someone who is in no team can still delete their organisation sign-in/.test(clause) && /still in a team can ask their admin to delete the team, or wait/.test(clause), J([dotForgot.status, dotForgot.body, clause.slice(0, 300)]));
      const tE = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: eve.ip, body: { email: eve.email, purpose: 'forget' } }); await org.settle();
      const end = await eve.api('POST', TE + '/end', { entry: await eve.entry('end', {}), code: (await org.codeFor(eve.email, { after: tE })) || '000000' });
      await org.alarm({ team: eve.tid }); const pe = await org.peek({ team: eve.tid });
      ok('…and an admin can still delete their team: its content goes at once (records, files), its log stays its week for devices that were away',
        rec.result && rec.result.ok && up.status === 200 && end.status === 200 && !!pe.going && pe.count.recs === 0 && pe.files.length === 0 && pe.head !== null, J([rec.result, up.status, end.status, end.body, pe.going, pe.count, pe.files]));

      // The owner's wind-down: signed, said in so many words, in batches, while closed.
      const unsigned = await org.fetch('/org/admin', { method: 'POST', body: { op: 'wind-down', confirm: 'end every team' } }), unsaid = await admin({ op: 'wind-down' }), totals = await admin({ op: 'totals' });
      ok('the owner\'s tools answer while closed; ending every team needs the owner\'s signature (`unauthorised`) and the words "end every team" (`bad-request`)',
        unsigned.status === 401 && unsigned.body.error === 'unauthorised' && unsaid.status === 400 && unsaid.body.error === 'bad-request' && totals.status === 200 && totals.body.ok === true, J([unsigned.status, unsaid.status, unsaid.body, totals.status, totals.body.error]));
      const pages = []; let after = null;
      for (let i = 0; i < 10; i++) { const r = await admin({ op: 'wind-down', confirm: 'end every team', n: 2, ...(after ? { after } : {}) }); pages.push(r); if (r.status !== 200 || !r.body.next) break; after = r.body.next; }
      const sum = k => pages.reduce((n, r) => n + ((r.body && r.body[k]) || 0), 0);
      ok('…which walks the teams in batches (2 a request here, and where to go on from): the three teams that run are marked to end, the one its admin deleted is counted as gone',
        pages.length >= 2 && pages.every(r => r.status === 200 && r.body.ok === true && r.body.teams <= 2) && pages[0].body.teams === 2 && !!pages[0].body.next && pages[pages.length - 1].body.next === null && sum('marked') === 3 && sum('gone') === 1, J(pages.map(r => [r.status, r.body])));
      // Marked, a team takes no more writes (were the server open), and the same request again marks nothing twice.
      await org.set({ vars: { ORG: 'on' } });
      const write = await cat.api('POST', '/t/' + cat.tid + '/invite/prepare', { email: 'new@down.example' });
      await org.set({ vars: { ORG: 'closed' } });
      const again = await admin({ op: 'wind-down', confirm: 'end every team' });
      ok('…a marked team takes no more writes (`busy`, ending) and the request made again marks nothing twice',
        write.status === 429 && write.body.error === 'busy' && write.body.why === 'ending' && again.status === 200 && again.body.marked === 0 && again.body.next === null, J([write.status, write.body, again.status, again.body]));
      const m0 = org.mail.length;
      for (let k = 0; k < 6; k++) { for (const p of [ana, ben, cat]) await org.alarm({ team: p.tid }); await org.settle(); }
      // ana took a Buy ticket to Stripe's page just before the mark: that page stays open 24 hours, and a payment made on
      // it is an event the marked team refuses (`busy`). So ana's team waits until the page has closed, then asks Stripe
      // for it and cancels it with the rest; the other teams go on at once.
      const anaHeld = await org.peek({ team: ana.tid }), heldCalls = st.calls.filter(c => c === 'DELETE /v1/subscriptions/' + sub).length, H = 3600e3, othersGone = (await Promise.all([ben, cat].map(p => org.peek({ team: p.tid })))).every(p => !!p.gone);
      ok('a marked team whose Buy page may still be open (a ticket used in the last 24 hours) waits until it has closed before it cancels and goes; the others do not wait',
        anaHeld.head !== null && !anaHeld.gone && heldCalls === 0 && anaHeld.alarm > Date.now() + 23 * H && anaHeld.alarm <= Date.now() + 24 * H + 2 * 60e3 && othersGone, J([anaHeld.head, anaHeld.gone, heldCalls, anaHeld.alarm && anaHeld.alarm - Date.now()]));
      await org.skew(24 * H + 2 * 60e3);
      for (let k = 0; k < 6; k++) { for (const p of [ana, ben, cat]) await org.alarm({ team: p.tid }); await org.settle(); }
      const owed = (await admin({ op: 'owed' })).body.owed || [], peeks = {}; for (const p of [ana, ben, cat]) peeks[p.email] = await org.peek({ team: p.tid });
      const told = p => org.mail.slice(m0).filter(m => m.to === p.email && /Vdex for Organisations has closed/.test(m.subject));
      const dotBox = await org.peek({ mailbox: dot.ah }), meter = await org.peek({ meter: 1 });
      ok('each marked team\'s alarm, while the service is closed, cancels its subscriptions at Stripe (what was paid goes on the owner\'s list to refund) before it goes',
        st.calls.includes('DELETE /v1/subscriptions/' + sub) && owed.some(x => x.sub === sub && x.why === 'wind-down' && x.amount === 100000), J([st.calls, owed]));
      ok('…emails each admin once, through the team\'s own queue, that the service has closed and the team is deleted',
        [ana, ben, cat].every(p => told(p).length === 1) && !told(ana)[0].text.includes('still being charged'), J(org.mail.slice(m0).map(m => [m.to, m.subject])));
      ok('…and deletes the team: nothing but its mark is left, its member\'s sign-in is let go, and the Meter forgets it',
        Object.values(peeks).every(p => !!p.gone && p.head === null && !p.going) && !!dotBox.m && !dotBox.m.in && ![ana, ben, cat].some(p => meter.teams.some(r => r.tid === p.tid) || meter.subs.some(r => r.tid === p.tid)), J([peeks, dotBox.m, meter.teams, meter.subs]));
    }
    /* ============ k: the owner's notice to every admin (review finding 35) ============ */
    if (want('k')) {
      // The terms promise admins 60 days' notice before the service stops, and word of a breach without undue delay.
      // The server alone knows the admins' addresses (sealed in each team), so the owner's tool asks every team to
      // email its own admin: fixed kinds, fixed words, nothing typed by the owner but a date.
      const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
      const pass = 'a passphrase made up for spec 142 k', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 });
      const owner = await codes.openKeyFile(ownerFile, pass);
      const org = await open({ vars: { ...VARS }, limits: ROOMY, keys: { 1: ownerFile.publicKey } });
      const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
      const ymd = t => new Date(t).toISOString().slice(0, 10), MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      const named = s => { const d = new Date(s + 'T12:00:00Z'); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
      const ana = await adminOf(org, 'ana@ana.notice.example'), ben = await adminOf(org, 'ben@ben.notice.example'), cat = await adminOf(org, 'cat@cat.notice.example');
      const inv = await ben.invite('dot@dot.notice.example', ['bookings'], { mail: false }); if (!inv.mid) throw new Error('no invitation: ' + J(inv.res && inv.res.body)); const dot = await org.person('dot@dot.notice.example'); await dot.signIn('join'); await dot.join(ben.tid, inv.mid); await ben.sync(); await ben.admit(dot.req); await dot.joined();
      const tC = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: cat.ip, body: { email: cat.email, purpose: 'forget' } }); await org.settle();
      const end = await cat.api('POST', '/t/' + cat.tid + '/end', { entry: await cat.entry('end', {}), code: (await org.codeFor(cat.email, { after: tC })) || '000000' });
      await org.settle();
      const last = ymd(org.now() + 70 * DAY), early = ymd(org.now() + 50 * DAY), found = ymd(org.now());
      const say = { kind: 'service-notice', date: last, confirm: 'email every admin' };
      const unsigned = await org.fetch('/org/admin', { method: 'POST', body: { op: 'notice-all', ...say } });
      const bad = [await admin({ op: 'notice-all', ...say, confirm: undefined }), await admin({ op: 'notice-all', ...say, kind: 'hello' }), await admin({ op: 'notice-all', ...say, text: 'Anything the owner typed' }),
        await admin({ op: 'notice-all', ...say, date: early }), await admin({ op: 'notice-all', ...say, date: 'soon' }), await admin({ op: 'notice-all', kind: 'breach', date: ymd(org.now() + 3 * DAY), confirm: 'email every admin' })];
      ok('a notice to every admin needs the owner\'s signature, the words "email every admin", one of the fixed kinds, no words of the owner\'s, a last day at least 60 days ahead (a breach: a day found, not ahead)',
        end.status === 200 && unsigned.status === 401 && unsigned.body.error === 'unauthorised' && bad.every(r => r.status === 400 && r.body.error === 'bad-request'), J([end.status, unsigned.status, bad.map(r => [r.status, r.body])]));
      const m0 = org.mail.length, pages = []; let after = null;
      for (let i = 0; i < 10; i++) { const r = await admin({ op: 'notice-all', ...say, n: 2, ...(after ? { after } : {}) }); pages.push(r); if (r.status !== 200 || !r.body.next) break; after = r.body.next; }
      const sum = (ps, k) => ps.reduce((n, r) => n + ((r.body && r.body[k]) || 0), 0);
      for (let i = 0; i < 2; i++) { for (const p of [ana, ben, cat]) await org.alarm({ team: p.tid }); await org.settle(); }
      const sent = org.mail.slice(m0), closing = p => sent.filter(m => m.to === p.email && m.subject === 'Vdex for Organisations will close after ' + named(last));
      ok('…it walks the teams in batches and queues one email in each running team, to its admin; the team its admin deleted is counted as gone',
        pages.length >= 2 && pages.every(r => r.status === 200 && r.body.ok === true && r.body.teams <= 2) && pages[pages.length - 1].body.next === null && sum(pages, 'queued') === 2 && sum(pages, 'gone') === 1 && pages.every(r => r.body.busy.length === 0), J(pages.map(r => [r.status, r.body])));
      ok('…each admin gets one email, through their team\'s own queue: the service closes after the last day, how to keep a copy, the refund; nobody else is emailed',
        closing(ana).length === 1 && closing(ben).length === 1 && sent.length === 2 && /Download everything/.test(closing(ana)[0].text) && /refunded/.test(closing(ana)[0].text) && closing(ana)[0].text.includes(named(last)) && !/https?:\/\/(?!vdex\.crowmade\.app)/.test(closing(ana)[0].text + closing(ana)[0].html),
        J(sent.map(m => [m.to, m.subject])));
      const m1 = org.mail.length, again = await admin({ op: 'notice-all', ...say });
      for (const p of [ana, ben]) await org.alarm({ team: p.tid }); await org.settle();
      ok('…the same notice again queues nothing twice (`already`), and no second email goes',
        again.status === 200 && again.body.queued === 0 && again.body.already === 2 && org.mail.length === m1, J([again.status, again.body, org.mail.slice(m1).map(m => [m.to, m.subject])]));
      const m2 = org.mail.length, br = await admin({ op: 'notice-all', kind: 'breach', date: found, confirm: 'email every admin' });
      for (const p of [ana, ben]) await org.alarm({ team: p.tid }); await org.settle();
      const breach = org.mail.slice(m2), sync = await ben.api('GET', '/t/' + ben.tid + '/sync');
      ok('…a breach notice goes to each admin once too, with the day it was found and what the server can and cannot read; the teams carry on as before',
        br.status === 200 && br.body.queued === 2 && breach.length === 2 && [ana, ben].every(p => breach.filter(m => m.to === p.email && /security/i.test(m.subject)).length === 1) && breach[0].text.includes(named(found)) && /sealed/.test(breach[0].text) && sync.status === 200,
        J([br.status, br.body, breach.map(m => [m.to, m.subject]), sync.status]));
      // A sub-processor added or replaced: 30 days before, as the terms' annex promises.
      const change = { op: 'notice-all', kind: 'subprocessor', confirm: 'email every admin' }, from = ymd(org.now() + 32 * DAY), soon = await admin({ ...change, date: ymd(org.now() + 28 * DAY) }), m3 = org.mail.length, sp = await admin({ ...change, date: from });
      for (const p of [ana, ben]) await org.alarm({ team: p.tid }); await org.settle(); const subs = org.mail.slice(m3);
      ok('…and a change of the companies that handle teams\' information, at least 30 days ahead, goes to each admin once, with its day and where the list is', soon.status === 400 && sp.status === 200 && sp.body.queued === 2 && subs.length === 2 && [ana, ben].every(p => subs.some(m => m.to === p.email && m.subject.includes(named(from)))) && subs[0].text.includes('https://vdex.crowmade.app/org-subprocessors.html') && /object/.test(subs[0].text), J([soon, sp.body, subs.map(m => [m.to, m.subject])]));
    }
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const h of stops) await h.stop().catch(() => {});
  }
})();
