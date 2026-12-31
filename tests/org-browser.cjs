// A device in a browser for the organisation specs of track B1 (specs 196 to 198): a page of Vdex with js/org's modules
// at hand (window.O), signed in and in a team, against the harness's Worker (tests/org-harness.cjs, publish: true).
const { acceptTerms } = require('./helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
let ips = 0;
const tools = async () => {
  const O = window.O = { team: null };
  for (const m of ['api', 'proto', 'space', 'sync', 'outbox']) O[m] = await import('./js/org/' + m + '.js');
  O.store = await import('./js/store.js');
  O.settle = async (t = O.team, ms = 15000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } };
  O.wait = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > end) return v; await new Promise(res => setTimeout(res, 40)); } };
  // a stand-in page: one card of a js/org module, drawn as the Team page draws it
  O.stub = async (mod, ...args) => { const m = await import('./js/org/' + mod + '.js'); const old = document.getElementById('org-stub'); if (old) old.remove(); const page = document.createElement('div'); page.id = 'org-stub'; page.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 14px;z-index:50'; document.body.append(page); O.off = m.card(page, O.team, ...args); return true; };
  return true;
};
async function device(browser, tag = '1') {
  const ip = '10.19' + tag + '.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('./helpers.cjs').teamGroupsOpen());
  const d = { ctx, ip, errors: [] };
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
  return d.page.evaluate(async e => { const { secret } = await O.space.start.draft({ name: 'TEAM-SECRET films', email: e }); await O.space.start.confirm(secret); O.team = await O.space.start.send().done; O.space.show(true); await O.settle(); return { tid: O.team.tid, mid: O.team.me.mid }; }, email);
}
async function joinTeam(org, a, b, email, pages) {
  const inv = await a.page.evaluate(([e, p]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p }), [email, pages]);
  const s = await signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
// Waits, on the admin's device `a`, until every device of the team has said that it reads freelancers and guests: only
// then may one be invited. Past `ms` it goes on, and the invitation is refused as it would be for a person.
async function rolesReady(a, ms = 30000) {
  for (const end = Date.now() + ms; ;) {
    const ready = await a.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); return O.team.rolesReady; }).catch(() => false);
    if (ready || Date.now() > end) return ready; await new Promise(r => setTimeout(r, 100));
  }
}
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
module.exports = { device, signIn, startTeam, joinTeam, rolesReady, LIMITS, VARS };
