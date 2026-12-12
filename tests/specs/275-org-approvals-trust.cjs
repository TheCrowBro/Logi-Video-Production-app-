// Vdex for Organisations, approvals that hold (B4b review; docs/organisations-design.md §15.15): a decision is signed
// with what the request is about, so it cannot be pointed at another booking; only who may approve now and could then
// decides, a decision once made stays made when the team changes later; a booking moved past Confirmed by a Vdex that
// does not know approvals stays shown until an approver keeps it; costs above the amount are kept to on every device
// that can tell; a device on an older Vdex joining later does not stall the team's approvals. Real devices against the
// Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await O.P.refresh(O.team); await O.settle(); });
const st = (d, id) => d.page.evaluate(async id => { await O.P.refresh(O.team); return O.P.stateNow(id); }, id);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.trust@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.trust@example.com', ['bookings', 'crew']);
    const cm = await B.joinTeam(org, a, c, 'cy.trust@example.com', ['bookings', 'crew']);
    for (const d of [a, b, c]) await d.page.evaluate(async () => { O.P = await import('./js/org/approvals.js'); O.A = await import('./js/org/avail.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    await a.page.evaluate(async () => {
      const T0 = Date.now();
      O.store.update(d => { for (const [id, s] of [['k1', 'Quoted'], ['k2', 'Quoted'], ['k3', 'Quoted'], ['k9', 'Confirmed']]) d.bookings.push({ id, title: 'TEAM-SECRET ' + id, date: '2030-04-1' + id.slice(1), status: s, crew: [], gear: [], kits: [], updatedAt: T0 }); });
      await O.settle();
      await O.team.admin.approve({ who: 'admin', what: ['confirm', 'timeoff'] }); O.P.keepAll(); await O.settle(); await O.P.refresh(O.team); await O.settle();
    });
    for (const d of [b, c]) await pull(d);

    /* ---- 1. what a decision is about is signed with it ---- */
    const A1 = await b.page.evaluate(async () => { const r = await O.P.ask(O.team, { what: 'confirm', ref: 'k1', want: 'Confirmed', from: 'Quoted' }); O.store.update(d => { d.bookings.find(x => x.id === 'k1').approval = r.id; }); await O.settle(); return r.id; });
    await pull(a);
    await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, A1);
    ok('an approval approved stays approved as it was asked', (await st(a, A1)) === 'approved');
    const moved = await a.page.evaluate(async id => { const r = O.P.byId(id), out = {}; for (const [k, v] of [['ref', 'k2'], ['want', 'Delivered'], ['what', 'timeoff'], ['dept', 'dX'], ['mid', 'm_someone']]) out[k] = (await O.P.stateOf(O.team, { ...r, [k]: v })).state; return out; }, A1);
    ok('…pointed at another booking (or another stage, kind, department or asker) afterwards, it is not approved', Object.values(moved).every(s => s !== 'approved'), moved);
    await c.page.evaluate(async id => { await O.sync.pull(O.team); await O.settle(); O.store.update(d => { const r = d.approvals.find(x => x.id === id); r.ref = 'k2'; d.bookings.find(x => x.id === 'k2').approval = id; d.bookings.find(x => x.id === 'k2').status = 'Confirmed'; }); await O.settle(); }, A1);
    await pull(a);
    const k2 = await a.page.evaluate(id => { const b = O.store.db.bookings.find(x => x.id === 'k2'); return { st: O.P.stateNow(id), status: b.status, flag: O.P.unapproved(O.team, b) }; }, A1);
    ok('…a member who rewrites the request to name another booking gets nothing approved by it, and that booking is not moved by it', k2.st !== 'approved' && (k2.status === 'Quoted' || k2.flag), k2);

    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
