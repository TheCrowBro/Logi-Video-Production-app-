// Vdex for Organisations, Team Budget: the managers' cards (track tb2; docs/organisations-design.md §15.17): a quote
// from a shoot's budget and rate cards with markup and deposit, and never the team's tax buffer on it; a shoot going
// over budget asks for approval (approve.more 'overbudget', no amount in the request) and asks again past what was
// approved; department budgets approved by the department's lead (with Money); alerts at 80% and over as notices on the
// managers' devices; the week's card; none of it on a device without Money. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 25000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const TODAY = new Date().toISOString().slice(0, 10);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), m = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.tbm@example.com');
    const mm = await B.joinTeam(org, a, m, 'mo.tbm@example.com', ['bookings', 'money']);
    const bm = await B.joinTeam(org, a, b, 'bea.tbm@example.com', ['bookings']);
    for (const d of [a, m, b]) await d.page.evaluate(async () => { O.K = await import('./js/org/tb-cards.js'); O.P = await import('./js/org/approvals.js'); O.C = await import('./js/org/claims.js'); O.R = await import('./js/org/rates.js'); });
    for (const d of [a, m, b]) await until(() => d.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady; }));

    /* ---- a quote from a shoot's budget ---- */
    await a.page.evaluate(async today => {
      O.store.update(d => {
        d.bookings.push({ id: 'q1', title: 'TEAM-SECRET launch film', client: 'Harbour Co', date: today, status: 'Quoted', crew: [], gear: [], kits: [],
          budget: { lines: [{ id: 'l1', cat: 'Travel', desc: 'Van', qty: 2, rate: 100 }, { id: 'l2', cat: 'Venue', desc: 'Studio', planned: 300 }] },
          hires: [{ id: 'h1', role: 'Sound', name: 'Sam', rate: 400, rateUnit: 'day', days: 2 }, { id: 'h2', role: 'Camera operator', name: 'Kit' }], updatedAt: Date.now() });
        d.bookings.push({ id: 'q2', title: 'No card client', client: 'Nobody', date: today, status: 'Quoted', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', desc: 'Lights', qty: 1, rate: 1000 }] }, updatedAt: Date.now() });
        d.rateCards.push({ id: 'rc1', name: 'Harbour', currency: '', tax: 20, taxLabel: 'VAT', clients: ['Harbour Co'], rows: [{ id: 'r1', what: 'role', ref: 'Camera operator', day: 650 }], updatedAt: Date.now() });
      });
      await O.settle();
    }, TODAY);
    const q = await a.page.evaluate(async () => { const r = await O.K.makeQuote(O.team, 'q1', { markup: 20, deposit: 50 }); await O.settle(); const doc = O.store.db.bookings.find(x => x.id === 'q1').quote; return { r, doc }; });
    const L = q.doc.lines.map(l => `${l.desc}|${l.qty}|${l.price}`);
    ok('a quote from a shoot\'s budget: each planned line and each hired person, with the markup; a missing rate from the client\'s rate card', L.join() === 'Van|2|120,Studio|1|360,Sound: Sam|2|480,Camera operator: Kit|1|780', L);
    ok('…the client\'s card\'s tax, the deposit asked for as words and a figure, and its total', q.doc.taxRate === 20 && q.doc.taxLabel === 'VAT' && q.r.subtotal === 2340 && q.r.total === 2808 && q.doc.depositAsk === 1404 && /deposit of 50%/.test(q.doc.notes) && q.doc.status === 'Draft', { doc: q.doc, r: q.r });
    const filled = await a.page.evaluate(async () => { const b = JSON.parse(JSON.stringify(O.store.db.bookings.find(x => x.id === 'q1'))); b.budget.lines.push({ id: 'l3', cat: 'Crew', desc: 'Sam (Sound) — hired', qty: 2, unit: 'day', rate: 400, src: 'person:h1' }); const r = await O.K.quoteFrom(O.store.db, b, { markup: 20 }); return r.lines.map(l => `${l.desc}|${l.qty}|${l.price}`); });
    ok('…a budget filled from the booking (its hired people already budget lines) bills each of them once', filled.filter(t => /Sam/.test(t)).length === 1 && filled.some(t => /Kit/.test(t)) && filled.length === 4, filled);
    const buf = await a.page.evaluate(async () => { O.K.useCalcs({ docTax: () => ({ values: { taxRate: 8.875, taxLabel: 'Sales tax' }, region: 'New York' }), taxFor: (T, region, kind) => (kind === 'sales' ? { rate: 8.875, buffer: 2, label: 'Sales tax' } : { rate: 22, buffer: 2 }) }); const r = await O.K.quoteFrom(O.store.db, O.store.db.bookings.find(x => x.id === 'q2'), { markup: 0, T: O.team }); O.K.useCalcs(null); return r; });
    ok('…without a rate card, the region\'s real sales tax: the team\'s buffer is never on the client\'s bill', buf.taxRate === 8.875 && buf.taxLabel === 'Sales tax' && buf._sum.total === 1088.75 && !/buffer/i.test(JSON.stringify(buf)), buf);
    const back = await a.page.evaluate(async () => { const M = await O.K.calcs(); return { shootBudget: typeof M.shootBudget, docTax: typeof M.docTax, totals: typeof M.totals }; });
    ok('…and with the stand-ins taken away (useCalcs(null)), Team Budget\'s own calculations are loaded again', back.shootBudget === 'function' && back.docTax === 'function' && back.totals === 'function', back);
    const de = await a.page.evaluate(async () => { const b = JSON.parse(JSON.stringify(O.store.db.bookings.find(x => x.id === 'q2'))); b.budget.region = 'DE'; const r = await O.K.quoteFrom(O.store.db, b, { markup: 0, T: O.team }); return { taxRate: r.taxRate, taxLabel: r.taxLabel, total: r._sum.total }; });
    ok('…a shoot with a tax region of its own (Germany) is quoted that region\'s real VAT, 19%', de.taxRate === 19 && de.taxLabel === 'VAT' && de.total === 1190, de);
    const qB = await until(async () => { await pull(b); return b.page.evaluate(() => { const x = O.store.db.bookings.find(y => y.id === 'q1'); return x ? { quote: 'quote' in x } : null; }); });
    ok('…a member without Money sees the booking, never its quote', !!qB && qB.quote === false, qB);
    const qBmake = await b.page.evaluate(async () => { try { await O.K.makeQuote(O.team, 'q1', {}); return 'made'; } catch (e) { return e.message; } });
    ok('…nor makes one', /Money/.test(qBmake), qBmake);

    /* ---- where a shoot stands: Team Budget's own figures ---- */
    const tb1 = await a.page.evaluate(async today => {
      O.K.useCalcs(await import('./js/org/tbudget.js'));
      O.store.update(d => {
        d.crew.push({ id: 'cc1', name: 'Cat', role: 'Camera', rate: 1000, rateUnit: 'day', updatedAt: Date.now() });
        d.bookings.push({ id: 'c1', title: 'Contingency shoot', client: 'Nobody', date: today, status: 'Confirmed', crew: [], gear: [], kits: [], budget: { contingency: 10, lines: [{ id: 'l1', desc: 'Lights', qty: 1, rate: 1000, actual: 1050 }] }, updatedAt: Date.now() });
        d.bookings.push({ id: 'c2', title: 'Crew shoot', client: 'Nobody', date: today, status: 'Confirmed', crew: ['cc1'], gear: [], kits: [], budget: { lines: [{ id: 'l1', cat: 'Gear', desc: 'Lens', qty: 1, rate: 500, actual: 900 }] }, updatedAt: Date.now() });
      });
      const r = await O.K.shoots(O.team), one = id => { const x = r.find(y => y.b.id === id); return x ? { level: x.level, used: Math.round(x.share * 100), budgeted: x.budgeted, forecast: x.forecast } : null; };
      const out = { c1: one('c1'), c2: one('c2') };
      O.store.update(d => { for (const b of d.bookings) if (b.id === 'c1' || b.id === 'c2') { b.status = 'Cancelled'; b.updatedAt = Date.now(); } });
      await O.settle(); O.K.useCalcs(null); return out;
    }, TODAY);
    ok('a shoot is judged as Team Budget judges it: its forecast against its budget with contingency (1,050 of 1,000 + 10% is near, not over)', !!tb1.c1 && tb1.c1.level === 'near' && tb1.c1.budgeted === 1100 && tb1.c1.forecast === 1050, tb1);
    ok('…and with the cost of its crew booked without a line (1,000 + 900 against 1,500 is over)', !!tb1.c2 && tb1.c2.level === 'over' && tb1.c2.budgeted === 1500 && tb1.c2.forecast === 1900, tb1);

    /* ---- over budget asks for approval ---- */
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [], more: ['overbudget', 'dept'] }); await O.settle(); });
    for (const d of [m, b]) await pull(d);
    // While a device of the team is on an older Vdex the form shows no Team Budget boxes: saving it (who approves, or
    // what of the older kinds) keeps the Team Budget rule and when each part of it began.
    const kept = await a.page.evaluate(async () => {
      const x = O.team._, T = O.team, rule = () => JSON.stringify(((x.local.get('team:main') || {}).body || x.rows.get(x.ridKey.get('team:main')).body).approve || {});
      const before = JSON.parse(rule()), d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 6;
      const el = document.createElement('div'); document.body.append(el); await O.P.refresh(T); O.P.card(el, T); await new Promise(r => setTimeout(r, 300));
      const btn = el.querySelector('[data-appr-settings]'); if (btn) btn.click(); await new Promise(r => setTimeout(r, 300));
      const form = document.querySelector('form.org-appr-settings'), boxes = form ? form.querySelectorAll('[data-appr-more]').length : -1;
      if (form) { form.querySelector('#org-appr-who').value = 'lead'; form.requestSubmit(); }
      await new Promise(r => setTimeout(r, 600)); await O.settle();
      const after = JSON.parse(rule()); d.reads = was; el.remove(); document.querySelectorAll('.sheet, dialog').forEach(s => { try { s.close ? s.close() : s.remove(); } catch {} });
      await T.admin.approve({ who: 'admin', what: [], more: ['overbudget', 'dept'] }); await O.settle();
      return { ready: false, form: !!form, boxes, before, after };
    });
    ok('saving the approvals form while a device is on an older Vdex (no Team Budget boxes shown) keeps the Team Budget rule and when it began', kept.form && kept.boxes === 0 && kept.after.who === 'lead' && JSON.stringify(kept.after.more) === JSON.stringify(kept.before.more) && JSON.stringify(kept.after.moreAt) === JSON.stringify(kept.before.moreAt) && (kept.before.more || []).length === 2, kept);
    // The same when that device updates while the form is open: the form decides from the boxes it showed.
    const late = await a.page.evaluate(async () => {
      const x = O.team._, T = O.team, rule = () => JSON.stringify(((x.local.get('team:main') || {}).body || x.rows.get(x.ridKey.get('team:main')).body).approve || {});
      const before = JSON.parse(rule()), d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 6;
      const el = document.createElement('div'); document.body.append(el); await O.P.refresh(T); O.P.card(el, T); await new Promise(r => setTimeout(r, 300));
      const btn = el.querySelector('[data-appr-settings]'); if (btn) btn.click(); await new Promise(r => setTimeout(r, 300));
      const form = document.querySelector('form.org-appr-settings'), boxes = form ? form.querySelectorAll('[data-appr-more]').length : -1;
      d.reads = was; const ready = T.budgetReady;
      if (form) { form.querySelector('#org-appr-who').value = 'lead'; form.requestSubmit(); }
      await new Promise(r => setTimeout(r, 600)); await O.settle();
      const after = JSON.parse(rule()); el.remove(); document.querySelectorAll('.sheet, dialog').forEach(s => { try { s.close ? s.close() : s.remove(); } catch {} });
      await T.admin.approve({ who: 'admin', what: [], more: ['overbudget', 'dept'] }); await O.settle();
      return { ready, form: !!form, boxes, before, after };
    });
    ok('a device updating while the approvals form (shown without Team Budget boxes) is open: saving still keeps the Team Budget rule and when it began', late.ready && late.form && late.boxes === 0 && late.after.who === 'lead' && JSON.stringify(late.after.more) === JSON.stringify(late.before.more) && JSON.stringify(late.after.moreAt) === JSON.stringify(late.before.moreAt) && (late.before.more || []).length === 2, late);
    for (const d of [m, b]) await pull(d);
    await m.page.evaluate(async () => {
      O.store.update(d => { const x = d.bookings.find(y => y.id === 'q1'); x.budget = { ...x.budget, lines: x.budget.lines.map((l, i) => ({ ...l, actual: i ? 290 : 260 })) }; });   // 550 of 500 planned
      await O.settle(); return true; });
    await pull(a);
    const other = await a.page.evaluate(async () => { const r = (await O.K.shoots(O.team)).find(s => s.b.id === 'q1'); return { level: r.level, n: await O.K.autoAsk(O.team) }; });
    ok('a device that only sees a shoot over budget (another made the change) asks nothing', other.level === 'over' && other.n === 0, other);
    const asked = await m.page.evaluate(async () => {
      const n = await O.K.autoAsk(O.team); await O.settle(); const again = await O.K.autoAsk(O.team);
      const r = (await O.K.shoots(O.team)).find(s => s.b.id === 'q1'), ap = O.store.db.approvals.filter(x => x.what === 'overbudget');
      return { n, again, level: r.level, state: r.state, actual: r.actual, planned: r.planned, budgeted: r.budgeted, forecast: r.forecast, cover: r.cover, upTo: r.b.budget.overOk && r.b.budget.overOk.upTo, aps: ap.length, text: JSON.stringify(ap[0] || {}) };
    });
    ok('a shoot whose costs go over its budget asks for approval by itself, on the device whose change took it over, once', asked.n === 1 && asked.again === 0 && asked.aps === 1 && asked.level === 'over' && asked.state === 'waiting' && asked.actual === 550 && asked.cover === 550 && asked.upTo === 550 && asked.forecast > asked.budgeted, asked);
    ok('…the request names the shoot, never an amount', !/(^|[^\w-])(550|500)(?![\w-])|TEAM-SECRET/.test(asked.text), asked.text);
    await pull(a);
    const onA = await a.page.evaluate(async () => { const n = await O.K.autoAsk(O.team); const ap = O.store.db.approvals.find(x => x.what === 'overbudget'); await O.P.refresh(O.team); return { n, words: O.P.aboutWords(O.team, ap), mine: O.P.forMe(O.team).some(x => x.id === ap.id) }; });
    ok('…the admin is asked, in words', onA.n === 0 && onA.mine && /TEAM-SECRET launch film/.test(onA.words) && /over its budget/.test(onA.words), onA);
    await a.page.evaluate(async () => { const ap = O.store.db.approvals.find(x => x.what === 'overbudget'); await O.P.decide(O.team, ap, 'yes'); await O.settle(); });
    const approved = await until(async () => { await pull(m); return m.page.evaluate(async () => { const r = (await O.K.shoots(O.team)).find(s => s.b.id === 'q1'); return r.state === 'approved' ? r.state : null; }); });
    ok('approved: the shoot shows its overspend approved', approved === 'approved');
    const raised = await m.page.evaluate(async () => {
      // (on copies of the bookings, so the shell's own watch never sees, and asks about, these made-up states)
      const st = async (id, fix) => { const db = { ...O.store.db, bookings: O.store.db.bookings.map(x => (x.id === id ? fix(JSON.parse(JSON.stringify(x))) : x)) }; return (await O.K.shoots(O.team, db)).find(s => s.b.id === id).state; };
      const appr = O.store.db.bookings.find(y => y.id === 'q1').budget.overOk.appr;
      const up = await st('q1', x => { x.budget.lines = x.budget.lines.map((l, i) => (i ? { ...l, actual: 400 } : l)); x.budget.overOk = { ...x.budget.overOk, upTo: 660 }; return x; });
      const back = await st('q1', x => x);
      const other = await st('q2', x => { x.budget.lines = x.budget.lines.map(l => ({ ...l, actual: 1200 })); x.budget.overOk = { appr, upTo: 5000 }; return x; });
      // (a device that sees more of the crew, such as one with the Crew page or a rate card synced in later, works out a larger forecast)
      const more = { ...O.store.db, crew: [...(O.store.db.crew || []), { id: 'ccx', name: 'Xan', role: 'Grip', rate: 700, rateUnit: 'day', updatedAt: Date.now() }], bookings: O.store.db.bookings.map(x => (x.id === 'q1' ? { ...JSON.parse(JSON.stringify(x)), crew: [...(x.crew || []), 'ccx'] } : x)) };
      const wide = (await O.K.shoots(O.team, more)).find(s => s.b.id === 'q1'), here = (await O.K.shoots(O.team)).find(s => s.b.id === 'q1');
      const crew = { state: wide.state, level: wide.level, grew: wide.forecast > here.forecast, cover: wide.cover };
      return { up, back, other, crew };
    });
    ok('…an approval covers what every device with Money works out alike: a device that sees more crew booked still shows it approved', raised.crew.grew && raised.crew.level === 'over' && raised.crew.state === 'approved' && raised.crew.cover === 550, raised.crew);
    ok('…the approved amount cannot be raised after the decision: one raised shows the overspend not approved', raised.up === 'unasked' && raised.back === 'approved', raised);
    ok('…nor does an approval of another shoot\'s overspend count for this one', raised.other === 'unasked', raised);
    const more = await m.page.evaluate(async () => { O.store.update(d => { const x = d.bookings.find(y => y.id === 'q1'); x.budget = { ...x.budget, lines: x.budget.lines.map((l, i) => (i ? { ...l, actual: 400 } : l)) }; }); await O.settle(); const r1 = (await O.K.shoots(O.team)).find(s => s.b.id === 'q1').state; const n = await O.K.autoAsk(O.team); await O.settle(); return { r1, n, aps: O.store.db.approvals.filter(x => x.what === 'overbudget').length }; });
    ok('…costs that grow past what was approved ask again', more.r1 === 'unasked' && more.n === 1 && more.aps === 2, more);
    const race = await m.page.evaluate(async () => {
      const aps = () => O.store.db.approvals.filter(x => x.what === 'overbudget').length, was = aps();
      O.store.update(d => { const x = d.bookings.find(y => y.id === 'q1'); x.budget = { ...x.budget, lines: x.budget.lines.map((l, i) => (i ? { ...l, actual: 520 } : l)) }; });
      // (the cards' draws and the shell's own run, all at once)
      const ns = await Promise.all([O.K.autoAsk(O.team), O.K.autoAsk(O.team), O.K.autoAsk(O.team)]); await O.settle();
      const seen = O.store.db.bookings.find(y => y.id === 'q1').budget.overOk.appr;
      O.store.update(d => { const x = d.bookings.find(y => y.id === 'q1'); x.budget = { ...x.budget, lines: x.budget.lines.map((l, i) => (i ? { ...l, actual: 600 } : l)) }; });
      const stale = await O.K.askOver(O.team, 'q1', { seen: 'an-older-request' });
      const n = await O.K.autoAsk(O.team); await O.settle();
      return { ns, asked: aps() - was, stale, fresh: O.store.db.bookings.find(y => y.id === 'q1').budget.overOk.appr !== seen, n };
    });
    ok('…runs that overlap (the cards drawn again, the shell\'s own run) ask once between them', race.ns.reduce((a, b) => a + b, 0) === 1 && race.asked === 2 && race.n === 1 && race.fresh, race);
    ok('…and a request made from what was seen before another was filed asks nothing more', race.stale === null, race);

    /* ---- department budgets, approved by the lead ---- */
    await a.page.evaluate(async ([mm, bm]) => { await O.team.admin.depts([{ id: 'dcam', name: 'Camera', crew: [], lead: mm }]); await O.team.admin.inDepts(bm, ['dcam']); await O.team.admin.inDepts(mm, ['dcam']); await O.settle(); }, [mm, bm]);
    await pull(m);
    const set = await a.page.evaluate(async () => { const id = await O.K.setDept(O.team, 'dcam', { amount: 100, per: 'month' }); await O.settle(); await O.P.refresh(O.team); return { id, mayA: O.P.mayDecide(O.team, O.P.byId(id), O.team.me.mid, O.team.me.role).ok, st: O.P.stateNow(id), saved: O.store.db.billing.deptBudgets.dcam }; });
    ok('an admin sets a department\'s budget: it asks its lead, and the admin (not its lead) may not decide it', !!set.id && set.st === 'waiting' && set.mayA === false && set.saved.amount === 100 && set.saved.per === 'month', set);
    const mayM = await until(async () => { await pull(m); return m.page.evaluate(id => { const ap = O.P.byId(id); return ap && O.P.mayDecide(O.team, ap, O.team.me.mid, O.team.me.role).ok; }, set.id); });
    ok('…its lead, who holds Money, may', mayM === true);
    const twoAdmins = await a.page.evaluate(([mm, bm]) => { const T = O.team, me = T.me.mid, q = mid => ({ id: 'x', what: 'dept', ref: 'dcam', mid, dept: null, steps: [] });
      return { leadAsked: O.P.mayDecide(T, q(mm), me, 'admin', 2).ok, leadSelf: O.P.mayDecide(T, q(mm), mm, 'admin', 2).ok, otherAsked: O.P.mayDecide(T, q(me), bm, 'admin', 2).ok, leadDecides: O.P.mayDecide(T, q(me), mm, 'admin', 2).ok }; }, [mm, bm]);
    ok('…with two admins, a budget the department\'s lead set themselves is decided by another admin (never the lead)', twoAdmins.leadAsked === true && twoAdmins.leadSelf === false, twoAdmins);
    ok('…one someone else set is still the lead\'s to decide', twoAdmins.otherAsked === false && twoAdmins.leadDecides === true, twoAdmins);
    await m.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, set.id);
    await pull(b);
    await b.page.evaluate(async today => { await O.C.make(O.team, { what: 'TEAM-SECRET lens cloths', amount: 85, date: today }); await O.settle(); }, TODAY);
    const near = await until(async () => { await pull(a); return a.page.evaluate(async () => { const r = (await O.K.depts(O.team)).find(x => x.d.id === 'dcam'); return r && r.level === 'near' ? { level: r.level, state: r.state, spent: r.spent, from: r.span.from } : null; }); });
    ok('the department\'s spend in the month counts its people\'s expense claims: at 85% it is near its budget, and approved', !!near && near.spent.claims === 85 && near.state === 'approved', near);
    const notA = await a.page.evaluate(async () => { await O.K.alerts(O.team); return O.team.notices().filter(n => /^tb:/.test(n.id)).map(n => n.id + ' ' + n.text); });
    ok('…the admin is told on their device: 85% used, and the shoot over its budget', notA.some(t => /^tb:dept:dcam:.*:near .*85%/.test(t)) && notA.some(t => /^tb:shoot:q1:over .*over its budget/.test(t)), notA);
    await b.page.evaluate(async today => { await O.C.make(O.team, { what: 'TEAM-SECRET tape', amount: 20, date: today }); await O.settle(); }, TODAY);
    const notM = await until(async () => { await pull(m); return m.page.evaluate(async () => { await O.K.alerts(O.team); const n = O.team.notices().filter(x => /^tb:/.test(x.id)).map(x => x.id); return n.some(i => /^tb:dept:dcam:.*:over$/.test(i)) ? n : null; }); });
    ok('…over it, its lead is told too, and as a member (not an admin) not about every shoot', !!notM && !notM.some(i => /^tb:shoot:/.test(i)), notM);
    const aMid = await a.page.evaluate(() => O.team.me.mid);
    await a.page.evaluate(async ([mm, aMid, today]) => { await O.team.admin.depts([{ id: 'dcam', name: 'Camera', crew: [], lead: mm }, { id: 'dlight', name: 'Lighting', crew: [] }]); await O.team.admin.inDepts(aMid, ['dlight']); await O.K.setDept(O.team, 'dlight', { amount: 100, per: 'month' }); await O.settle(); const ap = O.store.db.approvals.filter(x => x.what === 'dept' && x.ref === 'dlight').pop(); await O.P.refresh(O.team); await O.P.decide(O.team, ap, 'yes'); await O.C.make(O.team, { what: 'TEAM-SECRET gels', amount: 90, date: today }); await O.settle(); }, [mm, aMid, TODAY]);
    const notL = await until(async () => { await pull(a); return a.page.evaluate(async () => { await O.K.alerts(O.team); const n = O.team.notices().map(x => x.id); return n.some(i => /^tb:dept:dlight:.*:near$/.test(i)) ? n : null; }); });
    const notM2 = await until(async () => { await pull(m); return m.page.evaluate(async () => { const r = (await O.K.depts(O.team)).find(x => x.d.id === 'dlight'); if (!r || r.level !== 'near') return null; await O.K.alerts(O.team); return O.team.notices().filter(x => /^tb:dept:dlight/.test(x.id)).length + 1; }); });
    ok('…another department near its budget: the admin is told, a lead of another department is not', !!notL && notM2 === 1, { notL, notM2 });
    const notB = await b.page.evaluate(async () => { await O.K.alerts(O.team); return O.team.notices().filter(n => /^tb:/.test(n.id)).length; });
    ok('…a member without Money hears nothing of budgets', notB === 0, notB);

    /* ---- the week ---- */
    const wk = await a.page.evaluate(async today => O.K.week(O.team, today), TODAY);
    ok('the week\'s card: new costs (this week\'s shoots and claims), shoots over budget', wk.claims === 195 && wk.claimsN === 3 && wk.shoot >= 660 && wk.costs === Math.round((wk.shoot + wk.claims) * 100) / 100 && wk.over.length === 1, wk);
    const setAside = await a.page.evaluate(async today => {
      const real = await import('./js/org/tbudget.js'), got = [];
      O.K.useCalcs({ ...real, totals: (db, span, by, opts) => { got.push({ by, billing: !!(opts && 'billing' in opts), depts: !!(opts && Array.isArray(opts.depts)) }); return { tax: 100, buffer: 12.5 }; } });
      const w = await O.K.week(O.team, today); O.K.useCalcs(null); return { tax: w.tax, got };
    }, TODAY);
    ok('…its tax to set aside is Team Budget\'s: the tax and the buffer, with the team\'s plan and departments counted', setAside.tax === 112.5 && setAside.got.length === 1 && setAside.got[0].by === '' && setAside.got[0].billing && setAside.got[0].depts, setAside);
    const shown = await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); const el = document.createElement('div'); document.body.append(el); const r = window.logiHook('tb-cards', el); await O.wait(() => el.querySelector('.org-tb-week') && el.querySelector('[data-dept]')); await new Promise(r => setTimeout(r, 300)); return { r, text: el.textContent, small: [...el.querySelectorAll('button')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 44).length, bars: [...el.querySelectorAll('.org-tb-bar')].map(x => x.getAttribute('aria-label')) }; });
    ok('Team Budget\'s place for these cards fills them in (the tb-cards hook): the week, shoots over budget, departments, owed back, quotes', shown.r === true && /This week/.test(shown.text) && /Over budget|Overspend|Not approved yet|Waiting/.test(shown.text) && /Camera/.test(shown.text) && /Owed back/.test(shown.text) && /A planning estimate, not tax advice/.test(shown.text), shown.text.slice(0, 600));
    ok('…each bar says its share in words, and every button is 44px tall', shown.bars.length >= 2 && shown.bars.every(t => /% used$/.test(t)) && shown.small === 0, shown);
    const none = await b.page.evaluate(async () => { const el = document.createElement('div'); document.body.append(el); O.K.cards(el, O.team); await new Promise(r => setTimeout(r, 800)); return el.textContent; });
    ok('…and nothing of them on a device without Money', none === '', none);

    /* ---- a department's share of the team's cost ---- */
    const dsp = await a.page.evaluate(async ([mm, today]) => {
      await O.team.admin.link(mm, { crew: 'cc1' }); await O.settle();
      const from = today.slice(0, 8) + '01', pay = [{ id: 'tp1', type: 'salary', crewId: 'cc1', name: 'Cat', amount: 3000, every: 'month', from, updatedAt: Date.now() }, { id: 'tp2', type: 'overhead', name: 'Camera insurance', dept: 'dcam', amount: 300, every: 'month', from, updatedAt: Date.now() }];
      O.store.update(d => { d.teamPay = [...(d.teamPay || []), ...pay]; }); await O.settle();
      const r = (await O.K.depts(O.team)).find(x => x.d.id === 'dcam'), T1 = await import('./js/org/tbudget.js');
      const person = T1.teamCost(O.store.db, r.span).people.find(p => p.key === 'crew:cc1'), want = Math.round(((person ? person.total.v : 0) + T1.payIn(pay[1], r.span)) * 100) / 100;
      O.store.update(d => { d.teamPay = d.teamPay.filter(p => p.id !== 'tp1' && p.id !== 'tp2'); }); await O.team.admin.link(mm, { crew: '' }); await O.settle();
      return { crew: r.spent.crew, want, person: !!person };
    }, [mm, TODAY]);
    ok('a department\'s spend counts its people\'s share of the team\'s cost (a member\'s crew card\'s pay) and the pay and running costs typed in for it', dsp.person && dsp.want > 3000 && dsp.crew === dsp.want, dsp);

    /* ---- a shoot budgeted in another currency ---- */
    const fxq = await a.page.evaluate(async () => {
      const b = JSON.parse(JSON.stringify(O.store.db.bookings.find(x => x.id === 'q2'))); b.budget.currency = 'EUR';
      const none = await O.K.quoteFrom(O.store.db, b, { markup: 0 }).then(q => 'quoted ' + q.lines.map(l => l.price).join(), e => e.message);
      const db = { ...O.store.db, billing: { ...(O.store.db.billing || {}), tfin: { ...((O.store.db.billing || {}).tfin || {}), fx: { EUR: 1.1 } } } };
      const q = await O.K.quoteFrom(db, b, { markup: 0 }); return { none, price: q.lines.map(l => l.price).join() };
    });
    ok('a quote from a shoot budgeted in euros is priced in the team\'s currency through its exchange rate (1,000 EUR at 1.1 is 1,100), and refused without one', fxq.price === '1100' && /exchange rate/.test(fxq.none), fxq);
    await a.page.evaluate(async today => { O.store.update(d => { d.bookings.push({ id: 'e1', title: 'Euro shoot', client: 'Nobody', date: today, status: 'Confirmed', crew: [], gear: [], kits: [], budget: { currency: 'EUR', lines: [{ id: 'l1', desc: 'Lights', qty: 1, rate: 1000, actual: 900 }] }, updatedAt: Date.now() }); }); await O.settle(); }, TODAY);
    await b.page.evaluate(async today => { await O.C.make(O.team, { what: 'TEAM-SECRET ferry', amount: 50, currency: 'EUR', date: today }); await O.settle(); }, TODAY);
    const fxw = await until(async () => { await pull(a); return a.page.evaluate(async today => {
      const sh = (await O.K.shoots(O.team)).find(r => r.b.id === 'e1'), w = await O.K.week(O.team, today), dp = (await O.K.depts(O.team)).find(x => x.d.id === 'dcam');
      if (!dp || !dp.spent.apart || !dp.spent.apart.EUR) return null;
      const el = document.createElement('div'); document.body.append(el); const stop = O.K.cards(el, O.team); await O.wait(() => el.querySelector('[data-over="e1"]') && el.querySelector('.org-tb-week'));
      const row = el.querySelector('[data-over="e1"]').textContent, wk = el.querySelector('.org-tb-week').textContent; stop(); el.remove();
      return { cur: sh && sh.currency, row, wk, wApart: w.apart, wShoot: w.shoot, dApart: dp.spent.apart, dClaims: dp.spent.claims };
    }, TODAY); });
    ok('…its figures are shown in euros, never as the team\'s currency', !!fxw && fxw.cur === 'EUR' && /900\.00 EUR/.test(fxw.row) && /1,000\.00 EUR/.test(fxw.row) && !/\$900/.test(fxw.row), fxw);
    ok('…and with no exchange rate, the week and a department keep euros apart instead of adding them to dollars', !!fxw && fxw.wApart && fxw.wApart.EUR === 950 && /950\.00 EUR/.test(fxw.wk) && fxw.dApart.EUR === 50 && fxw.dClaims === 105, fxw);
    await a.page.evaluate(async () => { O.store.update(d => { const x = d.bookings.find(y => y.id === 'e1'); x.status = 'Cancelled'; x.updatedAt = Date.now(); }); await O.settle(); });

    /* ---- without Team Budget open ---- */
    await a.page.evaluate(() => { for (const el of document.querySelectorAll('.org-tb-card')) { const box = el.parentElement; if (box && box !== document.body) box.remove(); } });
    await m.page.evaluate(async today => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); O.store.update(d => { d.bookings.push({ id: 'q3', title: 'TEAM-SECRET unwatched', client: 'Nobody', date: today, status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', desc: 'Lights', qty: 1, rate: 100, actual: 150 }] }, updatedAt: Date.now() }); }); await O.settle(); }, TODAY);
    const selfAsked = await until(() => m.page.evaluate(() => O.store.db.approvals.some(x => x.what === 'overbudget' && x.ref === 'q3')), 20000);
    ok('a shoot that goes over budget asks for approval by itself with Team Budget not open (the device that took it over)', selfAsked === true, selfAsked);
    const told = await until(async () => { await pull(a); return a.page.evaluate(() => O.team.notices().some(n => n.id === 'tb:shoot:q3:over')); }, 20000);
    ok('…and an admin is told it went over without opening Team Budget', told === true, told);
    for (const d of [a, m, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { ok('ran without throwing', false, e.stack || String(e)); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
