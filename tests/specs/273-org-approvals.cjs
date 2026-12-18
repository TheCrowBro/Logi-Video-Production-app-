// Vdex for Organisations, approvals (B4b, idea 3; docs/organisations-design.md §15.15): the admin chooses what needs
// approval; a booking moved to Confirmed asks for it and stays at its stage before until approved; every step is a signed
// write kept as history (a changed step no longer counts); only an approver decides, never their own request unless they
// are the only admin; a requester may withdraw; a department's lead approves for it when the rule says so; time off is
// busy only once approved; a booking set to Confirmed by a Vdex that does not know approvals is shown, never silent.
// Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await O.P.refresh(O.team); await O.settle(); });
const st = (d, id) => d.page.evaluate(async id => { await O.P.refresh(O.team); return O.P.stateNow(id); }, id);
const bk = (d, id) => d.page.evaluate(id => { const b = O.store.db.bookings.find(x => x.id === id); return b ? { status: b.status, approval: b.approval || '' } : null; }, id);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.appr@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.appr@example.com', ['bookings', 'crew']);
    const cm = await B.joinTeam(org, a, c, 'cy.appr@example.com', ['bookings', 'crew']);
    for (const d of [a, b, c]) await d.page.evaluate(async () => { O.P = await import('./js/org/approvals.js'); O.A = await import('./js/org/avail.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    await a.page.evaluate(async () => {
      const T0 = Date.now();
      O.store.update(d => { for (const [id, s] of [['k1', 'Quoted'], ['k2', 'Enquiry'], ['k3', 'Quoted'], ['k0', 'Confirmed']]) d.bookings.push({ id, title: 'TEAM-SECRET ' + id, date: '2030-04-1' + id.slice(1), status: s, crew: [], gear: [], kits: [], updatedAt: T0 }); });
      await O.settle();
      await O.team.admin.approve({ who: 'admin', what: ['confirm', 'timeoff'] }); O.P.keepAll(); await O.settle(); await O.P.refresh(O.team); await O.settle();
    });
    for (const d of [b, c]) await pull(d);
    const r0 = await b.page.evaluate(() => ({ rule: O.P.rule(O.team), k0: O.store.db.bookings.find(x => x.id === 'k0').approval }));
    ok('the admin sets what needs approval: every device reads the rule', r0.rule.what.join() === 'confirm,timeoff' && r0.rule.who === 'admin', r0);
    ok('…a booking already Confirmed then is kept as it is (marked kept)', r0.k0 === 'kept', r0);

    /* ---- a member moves a booking to Confirmed in the editor ---- */
    const asked = await b.page.evaluate(async () => {
      await (await import('./js/org/shell.js')).open(O.team, { front: true });
      await window.logiGo('bookings'); const bkp = await import('./js/pages/bookings.js');
      bkp.openBooking('k1'); await O.wait(() => document.querySelector('.bk-detail'));
      [...document.querySelectorAll('.bk-detail .page-head button')].find(x => x.textContent === 'Edit').click();
      await O.wait(() => document.querySelector('.sheet form'));
      const s = document.querySelector('.sheet form [data-key="status"]'); s.value = 'Confirmed'; s.dispatchEvent(new Event('change', { bubbles: true }));
      const t = document.querySelector('.sheet form [data-key="title"]'); t.value = 'TEAM-SECRET k1 renamed'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.sheet form [type=submit]').click();
      await O.wait(() => document.querySelector('.org-appr-ask'));
      const words = document.querySelector('.org-appr-ask').textContent;
      document.querySelector('.org-appr-ask [data-appr="ask"]').click();
      await O.wait(() => O.store.db.approvals.length === 1); await O.settle();
      const k = O.store.db.bookings.find(x => x.id === 'k1');
      return { words, status: k.status, title: k.title, approval: k.approval, req: O.store.db.approvals[0], left: O.team.pending().n };
    });
    ok('moving a booking to Confirmed asks first, and says it stays at its stage until approved', /needs approval/.test(asked.words) && /stays at Quoted/.test(asked.words), asked);
    ok('…asked: the booking is saved with the other changes, still Quoted, naming the request', asked.status === 'Quoted' && asked.title === 'TEAM-SECRET k1 renamed' && asked.approval === asked.req.id, asked);
    ok('…the request is a record of its own, its first step signed by the asker', asked.req.what === 'confirm' && asked.req.ref === 'k1' && asked.req.want === 'Confirmed' && asked.req.steps.length === 1 && asked.req.steps[0].op === 'ask' && asked.req.steps[0].mid === bm && typeof asked.req.steps[0].sig === 'string', asked.req);
    const AID = asked.req.id;
    ok('…and it is waiting', (await st(b, AID)) === 'waiting');
    const direct = await b.page.evaluate(async () => { O.store.update(d => { d.bookings.find(x => x.id === 'k3').status = 'Confirmed'; }); await O.settle(); return O.store.db.bookings.find(x => x.id === 'k3').status; });
    ok('a stage changed any other way (not the editor) without approval is put back', direct === 'Quoted', direct);

    /* ---- the approver ---- */
    await pull(a);
    const onA = await until(() => a.page.evaluate(id => { const n = O.team.notices().find(x => x.id === 'appr:' + id); return n ? { text: n.text, mine: O.P.forMe(O.team).map(x => x.id) } : null; }, AID));
    ok('the admin\'s device has a notice of the request, and it waits for them', !!onA && /asks for approval/.test(onA.text) && /TEAM-SECRET k1 renamed/.test(onA.text) && onA.mine.includes(AID), onA);
    await pull(c);
    const onC = await c.page.evaluate(id => ({ may: O.P.mayDecide(O.team, O.P.byId(id), O.team.me.mid, O.team.me.role).ok, mine: O.P.forMe(O.team).length }), AID);
    ok('a member who is not an approver may not decide it, and nothing waits for them', onC.may === false && onC.mine === 0, onC);
    await c.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes', 'TEAM-SECRET forged'); await O.settle(); }, AID);
    await pull(a); await pull(b);
    ok('…a member\'s "yes" anyway does not approve it, on any device', (await st(a, AID)) === 'waiting' && (await st(b, AID)) === 'waiting' && (await bk(a, 'k1')).status === 'Quoted');
    await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes', 'TEAM-SECRET go ahead'); await O.settle(); await O.P.refresh(O.team); await O.settle(); }, AID);
    const done = await until(async () => { await pull(b); const x = await bk(b, 'k1'); return x && x.status === 'Confirmed' ? x : null; });
    ok('the admin approves: the booking moves to Confirmed, on every device', !!done && (await st(b, AID)) === 'approved', done);
    const hist = await b.page.evaluate(async id => (await O.P.stateOf(O.team, O.P.byId(id))).steps.map(s => s.op + ':' + (s.ok ? 'ok' : 'no') + ':' + s.note), AID);
    ok('…each step is kept as history: asked, the member\'s yes (not counted), approved with its note', hist.length === 3 && hist[0] === 'ask:ok:' && hist[2] === 'yes:ok:TEAM-SECRET go ahead', hist);
    // a step changed afterwards no longer checks
    const tampered = await b.page.evaluate(async id => { const a = O.P.byId(id), steps = a.steps.map(s => (s.op === 'yes' && s.note === 'TEAM-SECRET go ahead' ? { ...s, note: 'changed' } : s)); return (await O.P.stateOf(O.team, { ...a, steps })).state; }, AID);
    ok('a decision changed after it was signed does not count (the request is waiting again on that copy)', tampered === 'waiting', tampered);

    /* ---- declined, withdrawn ---- */
    const D2 = await b.page.evaluate(async () => { const r = await O.P.ask(O.team, { what: 'confirm', ref: 'k2', want: 'Confirmed', from: 'Enquiry' }); O.store.update(d => { d.bookings.find(x => x.id === 'k2').approval = r.id; }); await O.settle(); return r.id; });
    await pull(a);
    await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'no', 'TEAM-SECRET not this week'); await O.settle(); }, D2);
    await pull(b);
    const dec = await b.page.evaluate(async id => { await O.P.refresh(O.team); const b = O.store.db.bookings.find(x => x.id === 'k2'); const l = O.P.line(O.team, b); return { st: O.P.stateNow(id), status: b.status, line: l ? l.textContent : '' }; }, D2);
    ok('declined: the booking stays where it was, and says it was not approved', dec.st === 'declined' && dec.status === 'Enquiry' && /Not approved/.test(dec.line), dec);
    const off = await b.page.evaluate(async () => {
      const spans = await O.P.offAsks(O.team, O.team.me.mid, [{ id: 's1', from: '2030-06-01', to: '2030-06-02', kind: 'off', note: 'TEAM-SECRET holiday' }]);
      await O.A.save(O.team, O.team.me.mid, spans); await O.settle(); await O.P.refresh(O.team);
      const rec = O.A.recordOf(O.team, O.team.me.mid); return { ask: spans[0].ask, day: O.A.dayOf(rec, '2030-06-01', O.P.stateNow), busy: rec.days[0].busy };
    });
    ok('time off asked for: a request of its own, and the days are not busy while it waits', !!off.ask && off.day === 'asked' && off.busy === false, off);
    await b.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'withdraw'); await O.settle(); }, off.ask);
    const wd = await b.page.evaluate(async id => { await O.P.refresh(O.team); const rec = O.A.recordOf(O.team, O.team.me.mid); return { st: O.P.stateNow(id), day: O.A.dayOf(rec, '2030-06-01', O.P.stateNow) }; }, off.ask);
    ok('the asker withdraws it: withdrawn, and the days say nothing', wd.st === 'withdrawn' && wd.day === '', wd);
    await pull(a);
    ok('…and an approver\'s "yes" after it does not bring it back', await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.P.refresh(O.team); return O.P.stateNow(id) === 'withdrawn'; }, off.ask));
    const off2 = await b.page.evaluate(async () => { const spans = await O.P.offAsks(O.team, O.team.me.mid, [{ id: 's2', from: '2030-07-01', to: '2030-07-01', kind: 'off' }]); await O.A.save(O.team, O.team.me.mid, spans); await O.settle(); return spans[0].ask; });
    await pull(a); await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, off2);
    const busyOnC = await until(async () => { await pull(c); return c.page.evaluate(([bm, id]) => (O.P.stateNow(id) === 'approved' ? O.A.dayOf(O.A.recordOf(O.team, bm), '2030-07-01', O.P.stateNow) : null), [bm, off2]); });
    ok('time off approved: busy for everyone', busyOnC === 'busy', busyOnC);

    /* ---- costs above the amount (money scope): the request itself holds no sign of money ---- */
    const costs = await a.page.evaluate(async () => {
      O.store.update(d => { d.bookings.push({ id: 'k4', title: 'TEAM-SECRET k4', date: '2030-04-20', status: 'Quoted', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l', desc: 'Hire', qty: 1, rate: 2000 }] }, updatedAt: Date.now() }); d.billing = { ...(d.billing || {}), approveOver: 1000, updatedAt: Date.now() }; });
      await O.team.admin.approve({ who: 'admin', what: ['timeoff', 'costs'] }); await O.settle();
      const was = O.store.db.bookings.find(x => x.id === 'k4'), v = { ...was, status: 'Confirmed' };
      let saved = null; const asked = O.P.beforeSave(O.team, v, was, () => { saved = { ...v }; }, () => {});
      document.querySelector('.org-appr-ask [data-appr="ask"]').click();
      await O.wait(() => saved); await O.settle();
      const r = O.P.byId(saved.approval);
      return { asked, status: saved.status, rec: { what: r.what, about: r.about }, words: O.P.aboutWords(O.team, r), id: r.id };
    });
    ok('costs above the admin\'s amount ask for approval on a device with Money, and the booking stays at its stage', costs.asked === true && costs.status === 'Quoted', costs);
    ok('…the request names no money (no costs in its record, which everyone with the team\'s key reads); a device with Money says why', costs.rec.what === 'confirm' && !costs.rec.about && /costs above the amount/.test(costs.words), costs);
    await pull(b);
    const costsB = await b.page.evaluate(id => O.P.aboutWords(O.team, O.P.byId(id)), costs.id);
    ok('…and a device without Money does not', !/costs/.test(costsB), costsB);
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: ['confirm', 'timeoff'] }); await O.settle(); });

    /* ---- one's own request ---- */
    const own = await a.page.evaluate(async () => {
      const r = await O.P.ask(O.team, { what: 'confirm', ref: 'k3', want: 'Confirmed', from: 'Quoted' }); await O.settle(); await O.P.refresh(O.team);
      const self = O.P.mayDecide(O.team, r, O.team.me.mid, 'admin');
      const two = Object.create(O.team, { members: { value: () => [...O.team.members(), { mid: 'm_other', role: 'admin', state: 'member' }] } });
      return { self, two: O.P.mayDecide(two, r, O.team.me.mid, 'admin') };
    });
    ok('the only admin may approve their own request, and is told so', own.self.ok === true && own.self.self === true, own);
    ok('…with another admin in the team, an admin may not approve their own', own.two.ok === false && own.two.own === true, own);

    /* ---- a department's lead ---- */
    await a.page.evaluate(async ([bm, cm]) => { const Dm = await import('./js/org/depts.js'); const d = await Dm.save(O.team, { name: 'Camera' }); await Dm.move(O.team, bm, { add: [d.id] }); await O.settle(); await O.team.admin.depts(O.team.depts().map(x => ({ ...x, lead: cm }))); await O.team.admin.approve({ who: 'lead', what: ['confirm', 'timeoff'] }); await O.settle(); }, [bm, cm]);
    await pull(b);
    const L = await b.page.evaluate(async () => { const r = await O.P.ask(O.team, { what: 'timeoff', ref: 'zz' }); await O.settle(); return { id: r.id, dept: r.dept }; });
    await pull(c);
    const lead = await c.page.evaluate(id => ({ may: O.P.mayDecide(O.team, O.P.byId(id), O.team.me.mid, O.team.me.role).ok, waits: O.P.forMe(O.team).map(x => x.id) }), L.id);
    ok('with "the department\'s lead", the lead of the asker\'s department decides (and it waits for them)', !!L.dept && lead.may && lead.waits.includes(L.id), [L, lead]);
    await c.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, L.id);
    await pull(a);
    ok('…and the lead\'s approval counts on the admin\'s device', (await st(a, L.id)) === 'approved');

    /* ---- an older Vdex sets a booking to Confirmed ---- */
    // (an older Vdex has no approval gate, neither on the page nor as it sends: the outbox's is taken away for the edit)
    await c.page.evaluate(async () => { const x = O.team._, rid = 'booking:k3', row = x.rows.get(x.ridKey.get(rid)); const body = { ...row.body, status: 'Confirmed', updatedAt: Date.now() }; delete body.approval; Object.defineProperty(x, 'apprGate', { configurable: true, get: () => null, set: () => {} }); x.local.set(rid, { body, text: x.sync.text('booking', body), base: { ver: row.ver, body: row.body }, at: Date.now() }); await O.outbox.record(O.team, rid); await O.settle(); delete x.apprGate; await O.P.refresh(O.team); });
    const older = await until(async () => { await pull(a); return a.page.evaluate(() => { const b = O.store.db.bookings.find(x => x.id === 'k3'); return b.status === 'Confirmed' ? { flagged: O.P.unapproved(O.team, b), line: (O.P.line(O.team, b) || {}).textContent || '' } : null; }); });
    ok('a booking set to Confirmed by a Vdex that does not know approvals is shown on every newer device, never silent', !!older && older.flagged && /without approval/.test(older.line), older);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
