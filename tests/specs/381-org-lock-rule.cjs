// Vdex for Organisations, the device lock rule between real devices (B5d, idea 11; docs/organisations-design.md §15.21):
// an admin's Vdex sets "Every device must use Vdex's lock" in team:main and names it to the server with the same push;
// every request of this build says what it reads (X-Org-Reads), so it is let in while the rule is on, and a Vdex from
// before it is kept out; every device reads the rule (team.lock), a stricter one starts its day of grace again, a looser
// one does not, and turning it off ends it. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const said = []; await b.ctx.route('**/org/t/**', r => { said.push(r.request().headers()['x-org-reads'] || ''); return r.continue(); });
    await B.startTeam(org, a, 'ada.lockrule@example.com');
    await B.joinTeam(org, a, b, 'bea.lockrule@example.com', ['bookings']);
    await pull(b);
    ok('every request this build makes to a team says what it reads: ADMINS_READS now (B6), which is above LOCK_FEEDS_READS and LOCK_READS (B5d: a later build says its own level)', said.length > 2 && said.every(v => v === '10'), [...new Set(said)]);
    ok('before an admin sets it, there is no rule', (await b.page.evaluate(() => O.team.lock)) === null);

    const t0 = Date.now();
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'any' }); await O.settle(); });
    const ruleA = await a.page.evaluate(() => O.team.lock), ruleB = await until(async () => { await pull(b); return b.page.evaluate(() => O.team.lock); });
    ok('an admin turns it on: every device reads the rule from team:main, with when it began', !!ruleA && ruleA.on && ruleA.max === 5 && ruleA.pin === 6 && ruleA.bio === 'any' && ruleA.at >= t0 && JSON.stringify(ruleB) === JSON.stringify(ruleA), [ruleA, ruleB]);
    const srv = await b.page.evaluate(() => O.team._.lockSaid);
    ok('…and the same push named it to the server, which says it in every pull', JSON.stringify(srv) === JSON.stringify(ruleA), srv);

    // A Vdex from before the rule: its requests say nothing of what it reads.
    const c = await B.device(browser);
    await B.joinTeam(org, a, c, 'cy.lockrule@example.com', ['bookings']).catch(() => {});
    await c.ctx.route('**/org/t/**', r => { const h = { ...r.request().headers() }; delete h['x-org-reads']; return r.continue({ headers: h }); });
    const older = await c.page.evaluate(async () => { try { await O.sync.pull(O.team); return 'pulled'; } catch (e) { return e.code + ':' + ((e.body || {}).why || ''); } });
    ok('…a device whose Vdex does not say it (one from before the rule) is refused its pull, as out of date (proto, why lock)', older === 'proto:lock', older);
    await c.ctx.unroute('**/org/t/**');
    const current = await c.page.evaluate(async () => { try { await O.sync.pull(O.team); return 'pulled'; } catch (e) { return e.code; } });
    ok('…and let in once it does', current === 'pulled', current);

    // Looser keeps its day; stricter starts it again; off ends it.
    await new Promise(r => setTimeout(r, 30));
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 15, pin: 4, bio: 'any' }); await O.settle(); });
    const looser = await a.page.evaluate(() => O.team.lock);
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 15, pin: 4, bio: 'bound' }); await O.settle(); });
    const stricter = await a.page.evaluate(() => O.team.lock);
    ok('a looser rule keeps when the rule began; a stricter one (less biometrics, here) begins again now', looser.at === ruleA.at && looser.max === 15 && stricter.at > ruleA.at && stricter.bio === 'bound', [ruleA.at, looser, stricter]);
    const bad = await a.page.evaluate(() => O.team.admin.deviceLock({ on: true, max: 7 }).then(() => 'set', e => e.message));
    ok('a wait Vdex does not offer is refused in words', /not one Vdex offers/.test(bad), bad);
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    const off = await until(async () => { await pull(b); return (await b.page.evaluate(() => O.team.lock === null && O.team._.lockSaid === null)) || false; });
    ok('turning it off: no device has a rule, and the server says none', off === true);
    for (const d of [a, b, c]) if (d.errors.length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
