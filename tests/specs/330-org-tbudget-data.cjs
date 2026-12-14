// Vdex for Organisations, Team Budget as data (docs/organisations-design.md §15.17): the people costs an admin types
// in (salaries, retainers, payroll extras and running costs) are a record kind of their own (`tpay:<id>`) under the
// Money key, written only by an admin's device; an older Vdex refuses a kind it does not know, so none is written until
// every admin's and member's device of the team says it reads them (BUDGET_READS). The team's finance settings (its
// region, the buffer, the admins' own rates for a region, exchange rates) are in the billing settings (billing:main
// `tfin`, under the Money key), and a shoot's budget keeps its region, contingency, department and currency in the
// booking's money part: an older Vdex lets both through. The Budget section is on the team's drum. Real devices
// against the Worker.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', '8a67544:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
}
const pay = (o = {}) => ({ id: 'p1', type: 'salary', name: 'Sam Lee', crewId: 'c1', amount: 3000, every: 'month', from: '2026-01-01', to: '', currency: 'GBP', region: 'GB', dept: '', note: '', updatedAt: 9, ...o });

async function pure() {
  const proto = await import(path.join(ROOT, 'js/org/proto.js')), shape = await import(path.join(ROOT, 'js/org/shape.js'));
  ok('people costs are a kind of their own under the Money key, listed as the team\'s pay, written by admins only', proto.KINDS.tpay === 'money' && proto.LIST_KIND.teamPay === 'tpay' && proto.ADMIN_KINDS.includes('tpay') && proto.mayWriteKind('admin', 'tpay') && !proto.mayWriteKind('member', 'tpay') && !proto.mayWriteKind('freelancer', 'tpay') && !proto.mayWriteKind('guest', 'tpay'));
  ok('…written only once every device reads them: BUDGET_READS comes after VALUE_READS; the approvals floor stays where it was', proto.BUDGET_READS === proto.VALUE_READS + 1 && proto.APPR_READS === 5);
  ok('the team\'s drum has a Budget section, after Bookings as on the personal drum (both alphabetical since 1.7.14)', proto.TEAM_TABS.indexOf('budget') === proto.TEAM_TABS.indexOf('bookings') + 1 && !proto.TAB_PAGE.budget);
  const LAB = { bookings: 'Bookings', budget: 'Budget', crew: 'Crew', gear: 'Equipment', field: 'Field', insurance: 'Insurance', settings: 'Settings', tcnotes: 'TC Notes', team: 'Team', venues: 'Venues' }, shown = proto.TEAM_TABS.map(id => LAB[id]);
  ok('every one of the team\'s sections is on its drum in alphabetical order of the name shown', shown.every(Boolean) && shown.join() === [...shown].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).join(), shown);
  ok('the buffer is 2 percentage points by default, at most 20; a rate is old after exactly 12 months', proto.TBUDGET.buffer === 2 && proto.TBUDGET.bufferMax === 20 && proto.TBUDGET.staleMonths === 12);
  ok('what a pay record can be: a salary, a retainer, a payroll extra or a running cost; by the week, month, year or once', proto.TBUDGET.pay.join() === 'salary,retainer,extra,overhead' && proto.TBUDGET.every.join() === 'week,month,year,once');
  const good = pay(), r = shape.check('tpay', good);
  ok('a good pay record passes its shape, unchanged', r.ok && JSON.stringify(r.body) === JSON.stringify(good), r);
  ok('…and a running cost with no person', shape.check('tpay', pay({ type: 'overhead', name: 'Editing software', crewId: '', cat: 'Software', every: 'year', amount: '599' })).ok);
  const bad = { 'no id': { type: 'salary', name: 'x' }, 'a kind it cannot be': pay({ type: 'bonus-ish' }), 'how often it is unknown': pay({ every: 'fortnight' }), 'an amount that is a list': pay({ amount: [1] }), 'a start that is no date': pay({ from: '1 Jan' }), 'a name too long': pay({ name: 'x'.repeat(81) }), 'no name': { id: 'p', type: 'salary' } };
  const let_ = Object.keys(bad).filter(k => shape.check('tpay', bad[k]).ok);
  ok('a pay record that would break a page is refused', !let_.length, let_);
  const tfin = { region: 'US-CA', buffer: 2, fed: true, over: { 'US-CA': { income: { rate: 8, effective: '2026-01-01', note: 'our accountant' } } }, fx: { EUR: 1.08 }, updatedAt: 3 };
  ok('the team\'s finance settings pass in the billing settings', shape.check('billing', { approveOver: 500, tfin, updatedAt: 3 }).ok);
  const badFin = { 'a buffer that is a list': { ...tfin, buffer: [2] }, 'overrides that are a list': { ...tfin, over: [] }, 'an exchange rate that is text': { ...tfin, fx: { EUR: 'lots' } }, 'a region that is a number': { ...tfin, region: 5 } };
  const letF = Object.keys(badFin).filter(k => shape.check('billing', { tfin: badFin[k], updatedAt: 1 }).ok);
  ok('…and settings that would break the page are refused', !letF.length, letF);
  const budget = { lines: [{ id: 'l1', cat: 'Crew', desc: 'Gaffer', qty: 2, unit: 'day', rate: 400, actual: 820 }], contingency: 10, region: 'GB', dept: 'd1', currency: 'GBP', updatedAt: 4 };
  ok('a shoot\'s budget keeps its region, contingency, department and currency in the booking\'s money part', shape.check('bmoney', { budget, updatedAt: 4 }).ok);
  ok('…and refuses a contingency that is no number', !shape.check('bmoney', { budget: { ...budget, contingency: { a: 1 } }, updatedAt: 4 }).ok);
  const old = await older();
  ok('an older Vdex refuses a pay record (a kind it does not know): so none may be written before every device reads them', old.shape.check('tpay', good).ok === false && old.shape.check('tpay', good).why === 'kind');
  ok('…and lets the finance settings and a shoot budget\'s new fields through', old.shape.check('billing', { tfin, updatedAt: 3 }).ok && old.shape.check('bmoney', { budget, updatedAt: 4 }).ok);
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const names = d => d.page.evaluate(() => (O.store.db.teamPay || []).map(p => p.name + ':' + p.amount).sort().join());

(async () => {
  try { await pure(); } catch (err) { console.log('FAIL the data checks crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.tb@example.com');
    await B.joinTeam(org, a, b, 'bea.tb@example.com', ['bookings', 'money']);
    await B.joinTeam(org, a, c, 'cy.tb@example.com', ['bookings', 'crew']);
    const ready = await a.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team.budgetReady && [...O.team._.devs.values()].map(d => d.reads); }, 15000));
    ok('every device says it reads people costs (BUDGET_READS, 7): the team is ready for them', Array.isArray(ready) && ready.length === 3 && ready.every(r => r >= 7), ready);

    await a.page.evaluate(async () => { O.store.update(d => { d.teamPay.push({ id: 'p1', type: 'salary', name: 'TEAM-SECRET Sam', amount: 4321, every: 'month', from: '2026-01-01', currency: 'GBP', updatedAt: Date.now() }); }); await O.settle(); });
    const onA = await a.page.evaluate(() => { const x = O.team._, r = x.rows.get(x.ridKey.get('tpay:p1')); return { left: O.team.pending().n, row: r && r.ok ? r.body.name : null, scope: r && r.s }; });
    ok('the admin types a salary in: it goes to the team as a record of the Money key', onA.left === 0 && onA.row === 'TEAM-SECRET Sam' && onA.scope === 'money', onA);
    ok('…sealed: the server never saw the name or the amount', sent.length > 0 && !sent.some(s => /TEAM-SECRET|4321/.test(s)));
    const onB = await until(async () => { await pull(b); const n = await names(b); return n ? n : null; });
    ok('a member with Money reads it', onB === 'TEAM-SECRET Sam:4321', onB);
    await pull(c);
    ok('a member without Money holds none of it (no key)', (await c.page.evaluate(() => (O.store.db.teamPay || []).length)) === 0);
    const tried = await b.page.evaluate(async () => { O.store.update(d => { d.teamPay[0].amount = 1; d.teamPay.push({ id: 'p8', type: 'retainer', name: 'member pay', updatedAt: Date.now() }); }); await O.settle(); await new Promise(r => setTimeout(r, 300)); return { left: O.team.pending().n, names: O.store.db.teamPay.map(p => p.name + ':' + p.amount).sort().join(), rows: [...O.team._.ridKey.keys()].filter(k => k.startsWith('tpay:')).join() }; });
    ok('a member with Money cannot change or add pay: the list is put back as the team holds it, and nothing is sent', tried.left === 0 && tried.names === 'TEAM-SECRET Sam:4321' && tried.rows === 'tpay:p1', tried);

    /* ---- the finance settings and a shoot's budget ---- */
    await a.page.evaluate(async () => { O.store.update(d => { d.billing = { ...(d.billing || {}), tfin: { region: 'GB-SCT', buffer: 3, over: {}, fx: { EUR: 0.85 }, updatedAt: Date.now() }, updatedAt: Date.now() }; d.bookings.push({ id: 'bk1', title: 'Shoot', date: '2026-12-20', status: 'Confirmed', budget: { lines: [{ id: 'l1', cat: 'Crew', desc: 'Gaffer', qty: 1, unit: 'day', rate: 400, actual: '' }], contingency: 10, region: 'GB', updatedAt: Date.now() }, updatedAt: Date.now() }); }); await O.settle(); });
    const fin = await until(async () => { await pull(b); return b.page.evaluate(() => { const t = O.store.db.billing && O.store.db.billing.tfin, bk = O.store.db.bookings.find(x => x.id === 'bk1'); return t && bk && bk.budget ? { region: t.region, buffer: t.buffer, fx: t.fx.EUR, cont: bk.budget.contingency, reg: bk.budget.region } : null; }); });
    ok('the team\'s region, buffer and exchange rates, and a shoot\'s contingency and region, reach a member with Money', !!fin && fin.region === 'GB-SCT' && fin.buffer === 3 && fin.fx === 0.85 && fin.cont === 10 && fin.reg === 'GB', fin);
    await pull(c);
    const onC = await c.page.evaluate(() => { const bk = O.store.db.bookings.find(x => x.id === 'bk1'); return { billing: !!(O.store.db.billing && O.store.db.billing.tfin), budget: !!(bk && bk.budget) }; });
    ok('…and none of it to a member without Money', !onC.billing && !onC.budget, onC);

    /* ---- not before every device reads them ---- */
    const held = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 6;
      const ready = O.team.budgetReady;
      O.store.update(db => { db.teamPay.push({ id: 'p3', type: 'extra', name: 'Too early', updatedAt: Date.now() }); db.teamPay[0].note = 'too early'; });
      await O.settle(); await new Promise(r => setTimeout(r, 300));
      const out = { ready, left: O.team.pending().n, rows: [...x.ridKey.keys()].filter(k => k.startsWith('tpay:')).sort().join(), shown: O.store.db.teamPay.map(p => p.id).sort().join(), note: O.store.db.teamPay[0].note || '' };
      d.reads = was; return out;
    });
    ok('while one device of the team is on an older Vdex, the team is not ready for people costs, and nothing of one is written', held.ready === false && held.left === 0 && held.rows === 'tpay:p1' && held.shown === 'p1' && held.note === '', held);
    // A pay record the build before refused as a kind it did not know (it marked the refusal with what it read then,
    // 5, though it read 6) is opened by this build at its next pull, and every refusal says what this build reads.
    const later = await b.page.evaluate(async () => {
      const x = O.team._, k = x.ridKey.get('tpay:p1'), r = x.rows.get(k);
      x.rows.set(k, { s: r.s, k, rid: '', ver: 0, ct: '', ok: false, bad: { ver: r.ver, e: r.e, f: r.f, ct: r.ct, why: 'kind', at: Date.now(), reads: 5 } }); x.ridKey.delete('tpay:p1');
      await O.sync.pull(O.team); await O.settle();
      const n = x.rows.get(k); return { ok: !!(n && n.ok && n.rid === 'tpay:p1' && !n.bad), shown: (O.store.db.teamPay || []).some(p => p.id === 'p1') };
    });
    ok('…and a pay record the build before refused (a kind it did not know) is opened by the updated Vdex at its next pull, and shown', later.ok && later.shown, later);
    const syncJs = fs.readFileSync(path.join(ROOT, 'js/org/sync.js'), 'utf8');
    ok('…a refusal is marked with the level this build reads (the newest), and taken again by a build that reads more', /reads: BUDGET_READS \}/.test(syncJs) && /\(Number\(row\.bad\.reads\) \|\| 0\) >= BUDGET_READS/.test(syncJs) && !/>= PLAN_READS/.test(syncJs));
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
