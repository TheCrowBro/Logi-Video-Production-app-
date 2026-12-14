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
const O_settle = d => d.page.evaluate(() => O.settle());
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


    /* ---- 2. who decides: as they were when they signed and as they are now; the first decision stands ---- */
    await a.page.evaluate(async ([bm, cm]) => { const Dm = await import('./js/org/depts.js'); const d = await Dm.save(O.team, { name: 'Camera' }); await Dm.move(O.team, bm, { add: [d.id] }); await O.settle(); await O.team.admin.depts(O.team.depts().map(x => ({ ...x, lead: cm }))); await O.team.admin.approve({ who: 'lead', what: ['confirm', 'timeoff'] }); await O.settle(); }, [bm, cm]);
    await pull(b);
    const L1 = await b.page.evaluate(async () => (await O.P.ask(O.team, { what: 'timeoff', ref: 'span-L1' })).id);
    await O_settle(b); await pull(a);
    await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'no', 'first'); await O.settle(); }, L1);
    await pull(c);
    // the lead signs a "yes" dated before the admin's "no" (its own clock), sent after it
    await c.page.evaluate(async id => { const r = O.P.byId(id), x = O.team._, ask = r.steps[0]; const body = { id: 'backdated000000000000a', op: 'yes', at: Number(ask.at) + 1, note: '', mid: O.team.me.mid, did: x.me.did, hn: x.head.n }; const sig = await x.me.sign('appr', { t: x.tid, a: id, sub: O.P.subOf(r), ...body }); O.store.update(d => { const q = d.approvals.find(y => y.id === id); q.steps = [...q.steps, { ...body, sig }]; }); await O.settle(); }, L1);
    await pull(a);
    ok('a decision dated before the first one by its signer\'s clock does not overturn it (the first decision made stands)', (await st(a, L1)) === 'declined', await st(a, L1));
    const roles = await a.page.evaluate(async id => {
      const r = O.P.byId(id), base = { ...r, steps: r.steps.slice(0, 1).concat([{ ...r.steps[0], id: 'fakeyes000000000000000', op: 'yes', mid: 'm_x' }]) };
      const fake = (by, now) => Object.create(O.team, { apprCheck: { value: async (aid, s) => (s.op === 'ask' ? { mid: r.mid, role: 'member', admins: 1 } : by) }, members: { value: () => [...O.team.members().map(m => (m.mid === r.mid ? { ...m, role: now } : m)), { mid: 'm_x', role: now, state: 'member' }, { mid: 'm_y', role: 'admin', state: 'member' }] } });
      return {
        demoted: (await O.P.stateOf(fake({ mid: 'm_x', role: 'admin', admins: 1 }, 'member'), base)).state,
        still: (await O.P.stateOf(fake({ mid: 'm_x', role: 'admin', admins: 1 }, 'admin'), base)).state,
        early: (await O.P.stateOf(fake({ mid: 'm_x', role: 'admin', admins: 1 }, 'admin'), { ...base, steps: [base.steps[0], { ...base.steps[1], hn: Number(base.steps[0].hn) - 1 }] })).state,
        selfThen: (await O.P.stateOf(fake({ mid: r.mid, role: 'admin', admins: 1 }, 'admin'), { ...base, steps: [base.steps[0], { ...base.steps[1], mid: r.mid }] })).state,
      };
    }, L1);
    ok('…a step signed at a head where its signer was an approver, by one who no longer is, does not count', roles.demoted === 'waiting' && roles.still === 'approved', roles);
    ok('…nor one that names a head before the request was asked', roles.early === 'waiting', roles);
    ok('…an only admin\'s approval of their own request stays approved when another admin joins later', roles.selfThen === 'approved', roles);
    const L2 = await b.page.evaluate(async () => (await O.P.ask(O.team, { what: 'timeoff', ref: 'span-L2' })).id);
    await O_settle(b); await pull(c);
    await c.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, L2);
    await pull(a);
    await pull(b);
    ok('the department\'s lead approves', (await st(a, L2)) === 'approved' && (await st(b, L2)) === 'approved');
    await a.page.evaluate(async () => { await O.team.admin.depts(O.team.depts().map(x => ({ ...x, lead: null }))); await O.team.admin.approve({ who: 'admin', what: ['confirm', 'timeoff'] }); await O.settle(); });
    await pull(a); await pull(b);
    ok('…and it stays approved when the lead changes and the rule says any admin since', (await st(a, L2)) === 'approved' && (await st(b, L2)) === 'approved', [await st(a, L2), await st(b, L2)]);


    /* ---- 3. a booking an older Vdex moved past Confirmed stays shown until an approver keeps it ---- */
    const older = (d, id, patch, drop = []) => d.page.evaluate(async ([id, patch, drop]) => { await O.sync.pull(O.team); await O.settle(); const x = O.team._, rid = 'booking:' + id, row = x.rows.get(x.ridKey.get(rid)); const body = { ...row.body, ...patch, updatedAt: Date.now() }; for (const k of drop) delete body[k]; Object.defineProperty(x, 'apprGate', { configurable: true, get: () => null, set: () => {} }); x.local.set(rid, { body, text: x.sync.text('booking', body), base: { ver: row.ver, body: row.body }, at: Date.now() }); await O.outbox.record(O.team, rid); await O.settle(); delete x.apprGate; await O.P.refresh(O.team); }, [id, patch, drop]);   // (an older Vdex has no approval gate, as it sends either)
    const flagged = (d, id) => d.page.evaluate(async id => { await O.sync.pull(O.team); await O.settle(); await O.P.refresh(O.team); await O.settle(); const b = O.store.db.bookings.find(x => x.id === id); return { status: b.status, approval: b.approval || '', flag: O.P.unapproved(O.team, b) }; }, id);
    await older(c, 'k3', { status: 'Confirmed' }, ['approval']);
    ok('a booking an older Vdex moved to Confirmed is shown', (await flagged(a, 'k3')).flag);
    await b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); O.store.update(d => { const x = d.bookings.find(y => y.id === 'k3'); x.title = 'TEAM-SECRET k3 renamed'; x.updatedAt = Date.now(); }); await O.settle(); });
    const k3 = await flagged(a, 'k3');
    ok('…and stays shown when a newer device edits it after (it is not quietly marked kept)', k3.flag && k3.approval === '', k3);
    await older(c, 'k9', { status: 'Quoted' });
    const k9q = await flagged(b, 'k9');
    ok('a kept booking an older Vdex puts back before Confirmed loses its mark on the next newer device that sees it', k9q.status === 'Quoted' && k9q.approval === '', k9q);
    await O_settle(b);
    await older(c, 'k9', { status: 'Confirmed' });
    ok('…so moved to Confirmed again by the older Vdex, it is shown', (await flagged(a, 'k9')).flag);
    await older(c, 'k2', { status: 'Confirmed', approval: 'no-such-request000000' });
    ok('a booking past Confirmed naming a request there is not is shown', (await flagged(a, 'k2')).flag);


    /* ---- 4. costs above the amount: kept to on every way a device that can tell moves a booking; shown where one cannot ---- */
    await a.page.evaluate(async () => {
      O.store.update(d => { for (const id of ['k4', 'k5']) d.bookings.push({ id, title: 'TEAM-SECRET ' + id, date: '2030-05-01', status: 'Quoted', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l', desc: 'Hire', qty: 1, rate: 2000 }] }, updatedAt: Date.now() }); d.billing = { ...(d.billing || {}), approveOver: 1000, updatedAt: Date.now() }; });
      await O.team.admin.approve({ who: 'admin', what: ['timeoff', 'costs'] }); await O.settle(); await O.P.refresh(O.team); await O.settle();
    });
    const tab = await a.page.evaluate(async () => { O.store.update(d => { const x = d.bookings.find(y => y.id === 'k4'); x.status = 'Confirmed'; x.updatedAt = Date.now(); }); await O.settle(); return O.store.db.bookings.find(x => x.id === 'k4').status; });
    ok('with costs above the amount, a stage tab or bulk change on a device with Money is put back too (not only the editor)', tab === 'Quoted', tab);
    const noMoney = await b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await O.P.refresh(O.team); O.store.update(d => { const x = d.bookings.find(y => y.id === 'k5'); x.status = 'Confirmed'; x.updatedAt = Date.now(); }); await O.settle(); const x = O.store.db.bookings.find(y => y.id === 'k5'); return { status: x.status, can: O.team.can('money') }; });
    const k5 = await flagged(a, 'k5');
    ok('…moved on a device without Money (which cannot tell), it is shown as set without approval where Money is held', noMoney.can === false && noMoney.status === 'Confirmed' && k5.flag, [noMoney, k5]);
    const k5line = await a.page.evaluate(() => (O.P.line(O.team, O.store.db.bookings.find(x => x.id === 'k5')) || {}).textContent || '');
    ok('…saying why (its costs), not that an older Vdex set it', /costs/.test(k5line) && !/older|does not know/.test(k5line), k5line);
    const k5b = await b.page.evaluate(() => (O.P.line(O.team, O.store.db.bookings.find(x => x.id === 'k5')) || {}).textContent || '');
    ok('…and a device without Money says nothing about its costs', !/costs|without approval/.test(k5b), k5b);


    /* ---- 5. a device on an older Vdex joining after the rule is set does not stall approvals ---- */
    const late = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 4;
      const out = { ready: O.team.apprReady };
      try {
        await O.P.refresh(O.team);
        const r = await O.P.ask(O.team, { what: 'timeoff', ref: 'span-late' }); await O.settle();
        await O.team.admin.approve({ who: 'admin', what: ['confirm', 'timeoff', 'costs'] }); await O.settle();
        out.held = !!O.team._.ridKey.get('appr:' + r.id) && O.team.pending().n === 0 && !!O.P.byId(r.id);
      } catch (e) { out.said = e.message; }
      d.reads = was; return out;
    });
    ok('once the rule is set, requests and decisions are still written while a device on an older Vdex is in the team', late.ready === true && late.held === true, late);

    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
