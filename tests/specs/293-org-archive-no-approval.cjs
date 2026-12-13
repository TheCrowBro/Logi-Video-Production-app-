// Vdex for Organisations, approvals (B4b, idea 3; docs/organisations-design.md §15.15), an owner's decision: moving a
// booking to Archived never needs approval, as Cancelled never does, from the editor, the stage tabs (a write the gate
// sees), a bulk change or a project's archive sheet. Every other stage asks as before, and a booking archived without
// approval cannot be brought back past Confirmed without it (the way round the rule stays shut). Only once every device
// runs this build: one on the build before would let an archived booking out past Confirmed, so until then it asks.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser);
    await B.startTeam(org, a, 'ada.archappr@example.com');
    const r = await a.page.evaluate(async () => {
      const P = await import('./js/org/approvals.js'), Bk = await import('./js/org/bulk.js');
      const T0 = Date.now(), T = O.team, s = id => O.store.byId('bookings', id).status;
      const mk = (id, status) => ({ id, title: 'Booking ' + id, date: '2031-04-01', status, updatedAt: T0 });
      O.store.update(d => { d.bookings.push(mk('c0', 'Delivered')); });   // (past Confirmed before the rule: kept)
      await O.settle();
      await T.admin.approve({ who: 'admin', what: ['confirm', 'costs'] }); P.keepAll(); await O.settle();
      O.store.update(d => { d.bookings.push(mk('q1', 'Quoted'), mk('q2', 'Enquiry'), mk('q3', 'Quoted'), mk('q4', 'Quoted'), mk('q5', 'Quoted')); });
      await O.settle(); await P.refresh(T); await O.settle();
      // the editor's Save: no "needs approval" sheet for Archived; still one for Confirmed
      const was = O.store.byId('bookings', 'q1');
      const edArch = P.beforeSave(T, { ...was, status: 'Archived' }, was, () => {}, () => {});
      document.querySelectorAll('.sheet').forEach(x => x.remove());
      const edConf = P.beforeSave(T, { ...was, status: 'Confirmed' }, was, () => {}, () => {});
      document.querySelectorAll('.sheet').forEach(x => x.remove());
      // a write (the stage tabs, the editor once saved): Archived stays; Confirmed is put back
      O.store.update(d => { d.bookings.find(b => b.id === 'q1').status = 'Archived'; d.bookings.find(b => b.id === 'q1').updatedAt = Date.now(); }); await O.settle();
      O.store.update(d => { d.bookings.find(b => b.id === 'q5').status = 'Confirmed'; d.bookings.find(b => b.id === 'q5').updatedAt = Date.now(); }); await O.settle();
      // a bulk Archive and a bulk Change status to Archived: done, not skipped
      const arch = await Bk.run(T, [O.store.byId('bookings', 'q2')], Bk.BOOKINGS.archive.step(T, {}), { settleMs: 5000 });
      const stat = await Bk.run(T, [O.store.byId('bookings', 'q3')], Bk.BOOKINGS.status.step(T, { status: 'Archived' }), { settleMs: 5000 });
      const conf = await Bk.run(T, [O.store.byId('bookings', 'q4')], Bk.BOOKINGS.status.step(T, { status: 'Confirmed' }), { settleMs: 5000 });
      await O.settle();
      const flagged = ['q1', 'q2', 'q3'].filter(id => P.unapproved(T, O.store.byId('bookings', id)));
      // brought back from Archived: past Confirmed needs approval when it was archived without it; one kept may go back
      O.store.update(d => { d.bookings.find(b => b.id === 'c0').status = 'Archived'; d.bookings.find(b => b.id === 'c0').updatedAt = Date.now(); }); await O.settle();
      O.store.update(d => { const b = d.bookings.find(x => x.id === 'c0'); b.status = 'Delivered'; b.updatedAt = Date.now(); }); await O.settle();
      O.store.update(d => { const b = d.bookings.find(x => x.id === 'q1'); b.status = 'Confirmed'; b.updatedAt = Date.now(); }); await O.settle();
      const back = { held: T._.apprHeld({ ...O.store.byId('bookings', 'q2'), status: 'Delivered' }, O.store.byId('bookings', 'q2')), ed: P.beforeSave(T, { ...O.store.byId('bookings', 'q2'), status: 'Confirmed' }, O.store.byId('bookings', 'q2'), () => {}, () => {}) };
      document.querySelectorAll('.sheet').forEach(x => x.remove());
      // asked from Archived and approved: it moves to Confirmed; archived again later, it stays Archived
      const q = await P.ask(T, { what: 'confirm', ref: 'q2', want: 'Confirmed', from: 'Archived' });
      O.store.update(d => { const b = d.bookings.find(x => x.id === 'q2'); b.approval = q.id; b.updatedAt = Date.now(); }); await O.settle();
      await P.decide(T, P.byId(q.id), 'yes'); await O.settle(); await P.refresh(T); await O.settle();
      const approvedTo = s('q2');
      O.store.update(d => { const b = d.bookings.find(x => x.id === 'q2'); b.status = 'Archived'; b.updatedAt = Date.now(); }); await O.settle();
      await P.refresh(T); await O.settle(); await P.refresh(T); await O.settle();
      back.approvedTo = approvedTo; back.rearchived = s('q2');
      return { edArch, edConf, arch: arch.map(x => [x.state, x.why || '']), stat: stat.map(x => [x.state, x.why || '']), conf: conf.map(x => [x.state, x.why || '']), flagged, back,
        now: { q1: s('q1'), q2: s('q2'), q3: s('q3'), q4: s('q4'), q5: s('q5'), c0: s('c0') } };
    });
    ok('the editor\'s Save asks for no approval to move a booking to Archived, and still does to Confirmed', r.edArch === false && r.edConf === true, r);
    ok('a write moving a Quoted booking to Archived (a stage tab) stays Archived; one to Confirmed is still put back', r.now.q5 === 'Quoted', r.now);
    ok('a bulk Archive and a bulk Change status to Archived are done, not skipped as needing approval', r.arch[0][0] === 'done' && r.stat[0][0] === 'done' && r.now.q2 === 'Archived' && r.now.q3 === 'Archived', r);
    ok('…a bulk Change status to Confirmed is still left alone, "needs approval"', r.conf[0][0] === 'skipped' && /approval/i.test(r.conf[0][1]) && r.now.q4 === 'Quoted', r);
    ok('a booking archived without approval is not flagged as set without approval', r.flagged.length === 0, r.flagged);
    ok('a booking kept past Confirmed, archived, goes back to Delivered freely', r.now.c0 === 'Delivered', r.now);
    ok('one archived from Quoted cannot be brought back to Confirmed or past it without approval (put back to Archived; bulk holds it; the editor asks)', r.now.q1 === 'Archived' && r.back.held === true && r.back.ed === true, [r.now, r.back]);
    ok('asked from Archived and approved, it moves to Confirmed; archived again, it stays Archived (the approval is not carried out twice)', r.back.approvedTo === 'Confirmed' && r.back.rearchived === 'Archived', r.back);

    /* ---- only once every device runs this build: one still on the build before lets a booking out of Archived freely ---- */
    const b = await B.device(browser);
    await B.joinTeam(org, a, b, 'bea.archappr@example.com', ['bookings']);
    await b.page.evaluate(async () => { const x = O.team._, rid = 'dev:' + x.me.did, row = x.rows.get(x.ridKey.get(rid)), body = { ...row.body, reads: 5, updatedAt: Date.now() };
      x.local.set(rid, { body, text: x.sync.text('dev', body), base: { ver: row.ver, body: row.body }, at: Date.now() }); (await import('./js/org/outbox.js')).record(O.team, rid); await O.settle(); });
    const old = await a.page.evaluate(async () => {
      const P = await import('./js/org/approvals.js'), Bk = await import('./js/org/bulk.js'), T = O.team, s = id => O.store.byId('bookings', id).status;
      await O.wait(async () => { await O.sync.pull(T); return [...T._.devs.values()].some(d => d.reads === 5) && !T.valuesReady; }, 15000);
      O.store.update(d => { d.bookings.push({ id: 'o1', title: 'Booking o1', date: '2031-05-01', status: 'Quoted', updatedAt: Date.now() }, { id: 'o2', title: 'Booking o2', date: '2031-05-02', status: 'Quoted', updatedAt: Date.now() }); });
      await O.settle(); await P.refresh(T); await O.settle();
      const was = O.store.byId('bookings', 'o1'), ed = P.beforeSave(T, { ...was, status: 'Archived' }, was, () => {}, () => {});
      document.querySelectorAll('.sheet').forEach(x => x.remove());
      O.store.update(d => { const x = d.bookings.find(y => y.id === 'o1'); x.status = 'Archived'; x.updatedAt = Date.now(); }); await O.settle();
      const arch = await Bk.run(T, [O.store.byId('bookings', 'o2')], Bk.BOOKINGS.archive.step(T, {}), { settleMs: 5000 });
      await O.settle();
      return { ready: T.valuesReady, ed, arch: arch.map(x => [x.state, x.why || '']), o1: s('o1'), o2: s('o2') };
    });
    ok('while a device of the team is on the build before, moving a booking to Archived asks for approval (that build would let it out of Archived past Confirmed): the editor asks, a write is put back, a bulk Archive leaves it alone',
      old.ready === false && old.ed === true && old.o1 === 'Quoted' && old.arch[0][0] === 'skipped' && /approval/i.test(old.arch[0][1]) && old.o2 === 'Quoted', old);
  } catch (e) { ok('ran without crashing: ' + (e && e.stack || e), false); }
  finally { await browser.close().catch(() => {}); if (org) await org.stop(); }
})();
