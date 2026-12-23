// Vdex for Organisations, the Enterprise tier on the screens (B6, A1): the admin's Subscription card says Enterprise's
// price and offers Add Enterprise while it is on sale (sellEnt) on a team that is paid for, then the line "Enterprise:
// 200 USD a month, paid until …" once it is bought; the buy sheet is named Add Enterprise and asks the server for an
// `ent` ticket; Team Budget's plan costs carry Enterprise as a monthly running cost; and each new refusal has words of
// its own: `ent-held` (Buy's `why`, its body taken from the real Worker's answer), `enterprise`, `admins-max`,
// `primary-only` and `handover` (as the server sends them, through api.js's real request path, and as the log refuses
// them). The page is the real app; the team behind the card is a small stand-in (the card reads only its billing).
const { chromium } = require('playwright');
const path = require('path');
const crypto = require('crypto');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const DAY = 864e5, YEAR = 365 * DAY, sec = ms => Math.floor(ms / 1000);
const rnd = n => crypto.randomBytes(n).toString('hex');

// Just enough of Stripe for a paid base and a paid Enterprise (spec 420 has more).
function standIn(key) {
  const S = { subs: new Map(), sessions: [], invs: new Map() };
  let n = 0; const id = p => p + '_' + (++n).toString(36).padStart(4, '0') + rnd(8);
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const list = data => ({ object: 'list', has_more: false, data });
  const invOut = i => ({ id: i.id, object: 'invoice', status: 'paid', amount_paid: i.amount, currency: 'usd', created: sec(i.made), status_transitions: { paid_at: sec(i.made) }, lines: { data: [{ period: { start: sec(i.made), end: sec(i.end) } }] }, parent: { subscription_details: { subscription: i.sub } } });
  const subOut = s => ({ id: s.id, object: 'subscription', status: s.status, start_date: sec(s.start), cancel_at_period_end: false, latest_invoice: invOut(S.invs.get(s.inv)), items: list([{ current_period_end: sec(s.until), quantity: 1 }]) });
  const csOut = c => ({ id: c.id, object: 'checkout.session', mode: 'subscription', status: 'complete', payment_link: c.link, client_reference_id: c.ref, subscription: c.sub, created: sec(c.created) });
  S.handle = async request => {
    const u = new URL(request.url); if (u.hostname !== 'api.stripe.com') return undefined;
    if (request.headers.get('authorization') !== 'Bearer ' + key) return res(401, {});
    const p = u.pathname.replace(/^\/v1\//, ''); let m;
    if (request.method === 'DELETE') return res(404, {});
    if ((m = /^checkout\/sessions\/([^/]+)$/.exec(p))) { const c = S.sessions.find(x => x.id === m[1]); return c ? res(200, csOut(c)) : res(404, {}); }
    if (p === 'checkout/sessions') return res(200, list([]));
    if ((m = /^subscriptions\/([^/]+)$/.exec(p))) { const s = S.subs.get(m[1]); return s ? res(200, subOut(s)) : res(404, {}); }
    return res(404, {});
  };
  S.pay = ({ ref, link, kind, at }) => {
    const long = kind === 'ent' ? 30 * DAY : YEAR, s = { id: id('sub'), status: 'active', start: at, until: at + long }, i = { id: id('in'), sub: s.id, amount: kind === 'ent' ? 20000 : 100000, made: at, end: at + long };
    s.inv = i.id; S.subs.set(s.id, s); S.invs.set(i.id, i);
    const c = { id: 'cs_test_' + rnd(16), link, ref, sub: s.id, created: at }; S.sessions.push(c);
    return { id: id('evt'), object: 'event', type: 'checkout.session.completed', livemode: false, created: sec(Date.now()), data: { object: csOut(c) } };
  };
  return S;
}

// The real Worker's answer to a second Add Enterprise on a team already on it.
async function entHeld() {
  const whsec = 'whsec_' + crypto.randomBytes(24).toString('base64url'), apiKey = 'rk_test_' + rnd(24), links = { base: 'plink_' + rnd(12), seats: 'plink_' + rnd(12), ent: 'plink_' + rnd(12) };
  const S = standIn(apiKey);
  const org = await startOrg({ root: ROOT, outbound: S.handle, vars: { ORG: 'on', ORG_PLAN: 'paid', ORG_TRIALS_MAX: '1000', ORG_EMAILS_PER_DAY: '30000', ORG_BUY_URL: 'https://buy.stripe.example/b/' + rnd(4), ORG_SEATS_URL: 'https://buy.stripe.example/s/' + rnd(4), ORG_ENT_URL: 'https://buy.stripe.example/e/' + rnd(4), ORG_PAYMENT_LINKS: Object.entries(links).map(([k, v]) => k + '=' + v).join(','), ORG_STRIPE_SECRET_KEY: apiKey, ORG_STRIPE_WEBHOOK_SECRET: whsec },
    limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100, checkFirstMs: 100 * YEAR } });
  try {
    const send = event => { const raw = JSON.stringify(event), t = sec(org.now()); return org.fetch('/org/stripe-webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + t + ',v1=' + crypto.createHmac('sha256', whsec).update(t + '.' + raw).digest('hex') } }); };
    const ada = await org.person('ada@ent-screens.example'); await ada.signIn('start'); await ada.startTeam();
    const buy = async kind => { const r = await ada.api('POST', '/t/' + ada.tid + '/buy', { kind }); if (r.status !== 200) return r; const hop = await org.fetch(r.body.url, { ip: ada.ip }); await send(S.pay({ ref: new URL(hop.headers.get('location')).searchParams.get('client_reference_id'), link: links[kind], kind, at: org.now() })); return r; };
    await buy('base'); await buy('ent');
    const r = await ada.api('POST', '/t/' + ada.tid + '/buy', { kind: 'ent' });
    return { status: r.status, body: r.body, billing: (await ada.api('GET', '/t/' + ada.tid + '/billing')).body };
  } finally { await org.stop(); }
}

(async () => {
  const browser = await chromium.launch();
  try {
    const held = await entHeld();
    ok('the real Worker refuses a second Add Enterprise with bad-request, why ent-held', held.status === 400 && held.body.error === 'bad-request' && held.body.why === 'ent-held' && held.billing.ent === true, held);

    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
    await ctx.addInitScript(acceptTerms());
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');

    // The admin's Subscription card, for a team that is paid for and may buy Enterprise.
    const card = await page.evaluate(async () => {
      const B = await import('./js/org/billing.js');
      const asked = [];
      const until = Date.UTC(2027, 11, 1, 12);
      const billing = { state: 'paid', paidUntil: Date.UTC(2027, 11, 22, 12), members: 2, invitations: 0, seats: 10, storage: 0, ent: false, sell: true, sellEnt: true, sellStorage: [], seatSubs: [], storageSubs: [], base: { sub: 'sub_x', cancelAtEnd: false } };
      // (a team of its own for each look: the card keeps the admin's last look at billing for a minute, per team)
      const teamOf = b => { const t = { name: 'Northlight', billing: b, can: w => w === 'admin', on: () => () => {}, me: { mid: 'm' }, member: () => ({}), _: { req: async (name, o) => { asked.push([name, o && o.body]); if (name === 'buyTicket') return { url: '/org/buy?p=v1.test' }; return t.billing; } } }; return t; };
      let team = teamOf(billing);
      window.vdexTeam = { sell: () => true, enterprise: () => team.billing.ent === true };
      const host = document.createElement('div'); document.body.append(host);
      const draw = () => { host.textContent = ''; host.append(B.subscriptionCard(team, () => {})); return { text: host.innerText, ghost: !!host.querySelector('button.btn.ghost[data-buy="ent"]'), buttons: [...host.querySelectorAll('button')].map(b => b.innerText.trim()) }; };
      const before = draw();
      host.querySelector('button[data-buy="ent"]').click();
      await new Promise(r => setTimeout(r, 400));
      const sheet = document.querySelectorAll('.sheet'), top = sheet[sheet.length - 1];
      const flow = top ? { name: top.getAttribute('aria-label'), text: top.querySelector('.sheet-body').innerText } : null;
      if (top) [...top.querySelectorAll('button')].find(b => b.innerText.trim() === 'Close').click();
      team = teamOf({ ...billing, ent: true, sellEnt: true, entSub: { sub: 'sub_e', cancelAtEnd: false, until } });
      await new Promise(r => setTimeout(r, 100));
      const after = draw();
      team = teamOf({ ...billing, ent: true, entSub: { sub: 'sub_e', cancelAtEnd: true, until } });
      const ending = draw();
      team = teamOf({ ...billing, state: 'trial', paidUntil: null, trialEnds: Date.now() + 5 * 864e5, base: undefined, sellEnt: true });
      const trial = draw();
      window.vdexTeam.sell = () => false; const trialShut = draw(); window.vdexTeam.sell = () => true;
      team = teamOf({ ...billing, sellEnt: false });
      const notSold = draw();
      const where = [B.entWhere(teamOf({ ...billing, sellEnt: true })), B.entWhere(team)];
      host.remove();
      return { before, flow, asked, after, ending, trial, trialShut, notSold, where };
    });
    ok('a paid team that may buy it: the card says Enterprise\'s price a month and has Add Enterprise beside Add seats', /Enterprise: 200 USD a month, on top of the plan, renewing each month until it is cancelled/.test(card.before.text) && card.before.buttons.includes('Add Enterprise') && card.before.buttons.includes('Add seats'), card.before);
    ok('…Add Enterprise opens a sheet of that name, which asks the server for an `ent` ticket and offers the payment page', !!card.flow && /Add Enterprise|Pay at Stripe/.test(card.flow.name) && card.asked.some(([n, b]) => n === 'buyTicket' && b && b.kind === 'ent') && /payment page/.test(card.flow.text), card);
    ok('on Enterprise: the card says "Enterprise: 200 USD a month, paid until …" and offers no second Add Enterprise', /Enterprise: 200 USD a month, paid until 1 December 2027\./.test(card.after.text) && !card.after.buttons.includes('Add Enterprise'), card.after);
    ok('…and says when it will not renew', /paid until 1 December 2027\. It will not renew: it ends then\./.test(card.ending.text), card.ending);
    ok('…it names what Enterprise brings: company sign-in, the staff list, Frame.io links and up to 3 admins', ['Company sign-in', 'your staff list from Okta or Microsoft Entra', 'Frame.io links on bookings', 'up to 3 admins (each admin after the first takes a seat)'].every(w => card.before.text.includes(w)), card.before.text);
    ok('…and Add Enterprise has the colours of the app\'s other plain buttons', card.before.ghost, card.before);
    ok('a team on its trial has no Add Enterprise, and is told what it costs and that it comes once the team is paid for', !card.trial.buttons.includes('Add Enterprise') && /Enterprise, 200 USD a month on top of the plan, can be added once the team is paid for\./.test(card.trial.text), card.trial);
    ok('…but not while Enterprise cannot be bought', !/Enterprise/.test(card.trialShut.text), card.trialShut.text);
    ok('the cards that come with it send an admin to Subscription only while it is sold there', card.where.join('|') === 'It comes with Enterprise: see Team settings, Subscription.|It comes with Enterprise.', card.where);
    ok('while Enterprise is not on sale, nothing of it is drawn', !card.notSold.buttons.includes('Add Enterprise') && !/Enterprise/.test(card.notSold.text), card.notSold);

    // Team Budget: the plan's running costs.
    const plan = await page.evaluate(async () => {
      const T = await import('./js/org/tbudget.js');
      const on = T.planCosts({ state: 'paid', ent: true }), off = T.planCosts({ state: 'paid', ent: false }), stopped = T.planCosts({ state: 'readonly', ent: true });
      const over = T.overheads({ teamPay: [] }, { state: 'late', ent: true }).find(p => p.id === 'ent');
      return { on, off, stopped, over };
    });
    const ent = plan.on.find(p => p.id === 'ent');
    ok('Team Budget counts Enterprise as a running cost of 200 USD a month while the team is on it', !!ent && ent.amount === 200 && ent.every === 'month' && ent.currency === 'USD' && ent.type === 'overhead' && ent.auto === true, plan.on);
    ok('…(2,400 a year, 200 a month), and not when the team is not on it or not paid for', !!plan.over && plan.over.yearly === 2400 && plan.over.monthly === 200 && !plan.off.some(p => p.id === 'ent') && plan.stopped.length === 0, plan);

    // The refusals' words, each through its real path.
    await ctx.route('**/org/price', r => { return r.fulfill({ status: page.__status, contentType: 'application/json', body: JSON.stringify(page.__body) }); });
    const P = await page.evaluate(async () => (await import('./js/org/proto.js')).ERR);
    const said = {};
    for (const code of ['enterprise', 'admins-max', 'primary-only', 'handover']) {
      page.__status = P[code]; page.__body = { error: code };
      said[code] = await page.evaluate(async () => { const api = await import('./js/org/api.js'), M = await import('./js/org/members.js'); try { await api.request('price'); return 'no refusal'; } catch (e) { return { code: e.code, admin: M.say(e, { admin: true }), member: M.say(e, { admin: false }) }; } });
    }
    page.__status = held.status; page.__body = held.body;
    said['ent-held'] = await page.evaluate(async () => { const api = await import('./js/org/api.js'), M = await import('./js/org/members.js'); try { await api.request('price'); return 'no refusal'; } catch (e) { return { code: e.code, admin: M.say(e, { admin: true }) }; } });
    const log = await page.evaluate(async () => { const M = await import('./js/org/members.js'), L = await import('./js/org/log.js'); return Object.fromEntries(['admins-max', 'primary-only', 'handover'].map(c => [c, M.say(new L.OrgLogError(c))])); });
    const fall = await page.evaluate(async () => (await import('./js/org/members.js')).say(new Error('x')));
    ok('statuses: enterprise 402, admins-max 409, primary-only 403, handover 409', P.enterprise === 402 && P['admins-max'] === 409 && P['primary-only'] === 403 && P.handover === 409, P);
    ok('`enterprise`: "That needs Enterprise", with where to add it for the admin and "Ask your admin" for anyone else', said.enterprise.code === 'enterprise' && said.enterprise.admin === 'That needs Enterprise. Add it in Team → Team settings.' && said.enterprise.member === 'That needs Enterprise. Ask your admin.', said.enterprise);
    ok('`admins-max`: three admins at most', said['admins-max'].code === 'admins-max' && said['admins-max'].admin === 'A team can have 3 admins at most. Make one of them a member first.' && log['admins-max'] === said['admins-max'].admin, [said['admins-max'], log['admins-max']]);
    ok('`primary-only`: only the primary admin', said['primary-only'].admin === 'Only the team’s primary admin can do that.' && log['primary-only'] === said['primary-only'].admin, [said['primary-only'], log['primary-only']]);
    ok('`handover`: the new primary admin makes new recovery words first', said.handover.admin === 'The new primary admin has to make new recovery words first. Until then the team takes nothing.' && log.handover === said.handover.admin, [said.handover, log.handover]);
    ok('`ent-held` (the Worker\'s own answer): the team is on Enterprise already, nothing was charged', said['ent-held'].code === 'bad-request' && said['ent-held'].admin === 'This team is on Enterprise already: its subscription runs on. Nothing was charged.', said['ent-held']);
    const all = [...Object.values(said).flatMap(s => [s.admin, s.member].filter(Boolean)), ...Object.values(log)];
    ok('none of them is the fallback or names a code', all.every(w => w && w !== fall && !/\b(ent-held|admins-max|primary-only|bad-request)\b/.test(w)), all);

    // window.vdexTeam.enterprise() follows the billing the device was last given.
    const src = require('fs').readFileSync(path.join(ROOT, 'js/org/shell.js'), 'utf8');
    ok('the shell says whether the team is on Enterprise (window.vdexTeam.enterprise(), from the billing the server last sent, its 30 days\' grace included: B6 A4)', /enterprise: \(\) => !!\(team\.billing && \(team\.billing\.ent === true \|\| Number\(team\.billing\.entGrace\) > Date\.now\(\)\)\)/.test(src));
    ok('no script error on the page', errors.length === 0, errors);
    await ctx.close();
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
})();
