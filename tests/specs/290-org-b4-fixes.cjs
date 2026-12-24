// Vdex for Organisations, batch B4 after its joint review (docs/organisations-design.md §15.14 to §15.16): a calendar
// feed counts time off once it is approved (and a span marked busy either way); freelancers and guests have their own
// feed card; a bulk change reports bookings the approval rule holds back as left alone (archiving needs no approval); a template
// made without names carries none in its money lines; a project's invoiced total leaves void invoices out. Each part a
// check that failed before its fix.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
async function joinAs(org, a, d, email, more) {
  if (more && more.role) await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: [], ...m }), [email, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser);

    /* ---- the calendar feed: approved time off is busy, and so is a span marked busy: 1 ---- */
    const feed = await a.page.evaluate(async () => {
      const m = await import('./js/org/feed.js');
      const db = { availability: [{ id: 'm_a', days: [
        { id: 'off1', from: '2031-06-01', to: '2031-06-02', part: '', busy: false, ask: 'ap1' },   // time off, approved
        { id: 'one', from: '2031-06-05', to: '2031-06-05', part: '', busy: 1 },                    // busy, as an older write says it
        { id: 'off2', from: '2031-06-08', to: '2031-06-08', part: '', busy: false, ask: 'ap2' },   // time off, waiting
        { id: 'free', from: '2031-06-10', to: '2031-06-10', part: '', busy: false }] }] };
      const st = { ap1: 'approved', ap2: 'waiting' }, state = id => st[id] || '';
      const holds = m.holdsOf(db, 'm_a', state).map(x => x.uid);
      const T = { db, me: { mid: 'm_a', role: 'member' }, member: () => ({ mid: 'm_a', name: 'Ada', email: 'ada@x.test' }), _: { apprState: state }, name: 'Team' };
      const fields = { ...m.blankFields(), holds: true }, before = m.textFor(T, fields);
      st.ap2 = 'approved'; const after = m.textFor(T, fields);
      st.ap1 = 'withdrawn'; const back = m.textFor(T, fields);
      return { holds, before, after, back };
    });
    const has = (t, id) => t.includes('UID:vdex-feed-hold-' + id + '@vdex.app');
    ok('the feed counts time off once its request is approved, and a span marked busy: 1, not time off waiting or a free day', feed.holds.length === 2 && feed.holds.some(u => /off1/.test(u)) && feed.holds.some(u => /-one@/.test(u)), feed.holds);
    ok('…on the device, from the approvals\' state the team keeps (T._.apprState): approved time off is in the text', has(feed.before, 'off1') && has(feed.before, 'one') && !has(feed.before, 'off2'), feed.before);
    ok('…an approval changes the text, so the watcher writes it again; a withdrawal takes it out', feed.after !== feed.before && has(feed.after, 'off2') && !has(feed.back, 'off1'), [feed.after, feed.back]);

    /* ---- a freelancer and a guest: their own calendar feed card, which they can turn on ---- */
    const f = await B.device(browser), g = await B.device(browser), devs = [a, f, g];
    for (const d of devs) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.b4fix@example.com');
    await joinAs(org, a, f, 'fay.b4fix@example.com', { role: 'freelancer' });
    await joinAs(org, a, g, 'gus.b4fix@example.com', { role: 'guest', pages: ['bookings'], days: 7 });
    for (const [d, who] of [[f, 'freelancer'], [g, 'guest']]) {
      await d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
      const card = await until(() => d.page.evaluate(() => { const x = document.querySelector('.org-feed [data-feed-on]'); return x && !x.disabled ? document.querySelector('.org-feed h2').textContent : null; }), 10000);
      ok(`a ${who}'s Team page has My calendar feed, ready to turn on`, card === 'My calendar feed', card);
      if (!card) continue;
      await d.page.click('[data-feed-on]'); await d.page.waitForSelector('#org-feed-sure'); await d.page.check('#org-feed-sure'); await tap(d, 'Turn on');
      const addr = await until(() => d.page.evaluate(() => { const i = document.querySelector('[data-feed-addr]'); return i ? i.value : null; }), 10000);
      const tid = await d.page.evaluate(() => O.team.tid), r = addr ? await org.fetch('/org/cal/' + tid + '/' + addr.split('/').pop(), { raw: true, ip: '10.92.0.' + (who === 'guest' ? 2 : 1) }) : null;
      ok(`…turned on, the ${who}'s feed is served at its private address`, !!r && r.status === 200 && /BEGIN:VCALENDAR/.test(String(r.body || '')), [addr, r && r.status]);
    }

    /* ---- a bulk change or a project's archive: a booking the approval rule holds back is reported left alone, not done ---- */
    const bulk = await a.page.evaluate(async () => {
      O.P = await import('./js/org/approvals.js'); const Bk = await import('./js/org/bulk.js');
      const T0 = Date.now();   // (made before the rule: the one at Confirmed is kept, as keepAll marks it)
      O.store.update(d => { d.bookings.push({ id: 'q1', title: 'Quoted one', date: '2031-04-01', status: 'Quoted', updatedAt: T0 }, { id: 'q2', title: 'Quoted two', date: '2031-04-02', status: 'Quoted', updatedAt: T0 }, { id: 'c1', title: 'Confirmed one', date: '2031-04-03', status: 'Confirmed', updatedAt: T0 }); });
      await O.settle();
      await O.team.admin.approve({ who: 'admin', what: ['confirm'] }); O.P.keepAll(); await O.settle(); await O.P.refresh(O.team); await O.settle();
      const items = ['q1', 'c1'].map(id => O.store.byId('bookings', id));
      const arch = await Bk.run(O.team, items, Bk.BOOKINGS.archive.step(O.team, {}), { settleMs: 5000 });
      const stat = await Bk.run(O.team, [O.store.byId('bookings', 'q2')], Bk.BOOKINGS.status.step(O.team, { status: 'Confirmed' }), { settleMs: 5000 });
      await O.settle();
      const s = id => O.store.byId('bookings', id).status;
      return { arch: arch.map(r => [r.item.id, r.state, r.why || '']), stat: stat.map(r => [r.item.id, r.state, r.why || '']), now: { q1: s('q1'), q2: s('q2'), c1: s('c1') } };
    });
    const st = (l, id) => (l.find(r => r[0] === id) || [])[1], why = (l, id) => (l.find(r => r[0] === id) || [])[2];
    ok('archiving a Quoted booking where moving past Confirmed needs approval: archived, and reported done (Archived never needs approval: an owner\'s decision, spec 293)', st(bulk.arch, 'q1') === 'done' && bulk.now.q1 === 'Archived', bulk);
    ok('…one already past Confirmed is archived, and reported done', st(bulk.arch, 'c1') === 'done' && bulk.now.c1 === 'Archived', bulk);
    ok('a bulk Change status to Confirmed is reported left alone too, never done', st(bulk.stat, 'q2') === 'skipped' && /approval/i.test(why(bulk.stat, 'q2')) && bulk.now.q2 === 'Quoted', bulk);

    /* ---- a template made without names: its quote and budget lines name roles, not people, and carry no marks of them ---- */
    const tpl = await a.page.evaluate(async () => {
      const m = await import('./js/org/templates.js');
      const T = { can: () => true, me: { mid: 'm_a' }, db: { crew: [{ id: 'c1', name: 'Bea Secretname', role: 'Camera' }] } };
      const b = { id: 'b1', title: 'Shoot', client: 'Acme', date: '2031-05-01', crew: ['c1'], hires: [{ id: 'h1', name: 'Hal Hiddenname', role: 'Sound', rate: 300, rateUnit: 'day' }],
        quote: { taxRate: 20, lines: [{ id: 'l1', desc: 'Crew: Bea Secretname (Camera)', qty: 2, unit: 'day', price: 500, src: 'crew:c1', sq: 2, rc: 'card-acme' },
          { id: 'l2', desc: 'Crew: Hal Hiddenname (Sound)', qty: 2, unit: 'day', price: 300, src: 'person:h1', sq: 2 },
          { id: 'l3', desc: 'Equipment: Camera body', qty: 2, unit: 'day', price: 80, src: 'rg:g1', sq: 2, rc: 'card-acme' }] },
        budget: { lines: [{ id: 'k1', cat: 'Crew', desc: 'Bea Secretname (Camera)', qty: 2, unit: 'day', rate: 400, src: 'crew:c1' }, { id: 'k2', cat: 'Crew', desc: 'Hal Hiddenname (Sound) — hired', qty: 2, unit: 'day', rate: 250, src: 'person:h1', actual: 500 }] } };
      const without = m.make(T, b, 'booking', { name: 'Day shoot', people: false, money: true }), withNames = m.make(T, b, 'booking', { name: 'Day shoot', people: true, money: true });
      return { without: { quote: without.quote, budget: without.budget }, withNames: { quote: withNames.quote, budget: withNames.budget } };
    });
    const tj = JSON.stringify(tpl.without), lines = [...tpl.without.quote.lines, ...tpl.without.budget.lines];
    ok('a template made without names: no crew member\'s or hired person\'s name in its quote or budget lines', !/Secretname|Hiddenname/.test(tj), tj);
    ok('…their lines name the role instead, with no crew:/person: source or suggested quantity left to match them by', tpl.without.quote.lines[0].desc === 'Crew: Camera' && tpl.without.quote.lines[1].desc === 'Crew: Sound' && tpl.without.budget.lines[0].desc === 'Camera' && tpl.without.budget.lines[1].desc === 'Sound' && !lines.some(l => /^(crew|person):/.test(String(l.src || '')) || (/^(crew|person):/.test(String(l.src || '')) && l.sq != null)) && lines.filter(l => l.sq != null).length === 1, lines);
    ok('…and no mark of the client\'s rate card on any line (a template is used for other clients)', !lines.some(l => 'rc' in l) && ![...tpl.withNames.quote.lines].some(l => 'rc' in l), [lines, tpl.withNames.quote.lines]);
    ok('…prices, quantities and other sources stay; made with names, the names stay', tpl.without.quote.lines[2].src === 'rg:g1' && tpl.without.quote.lines[0].price === 500 && tpl.without.quote.lines[0].qty === 2 && /Bea Secretname/.test(JSON.stringify(tpl.withNames)), [tpl.without.quote.lines, tpl.withNames]);

    /* ---- a project's totals: a void invoice is not invoiced ---- */
    const tot = await a.page.evaluate(async () => {
      const P = await import('./js/org/projects.js');
      const inv = (n, status) => ({ number: n, status, taxRate: 0, lines: [{ id: 'i' + n, desc: 'Day', qty: 1, unit: 'day', price: 1000 }] });
      const bs = [{ id: 'p1', date: '2031-05-01', status: 'Delivered', invoice: inv('INV-1', 'Sent') }, { id: 'p2', date: '2031-05-02', status: 'Delivered', invoice: inv('INV-2', 'Void') }];
      const t = await P.totals(null, bs, { money: true });
      return { invoice: t.invoice, bookings: t.bookings };
    });
    ok('a project\'s Invoiced total leaves a void invoice out (it keeps its number, not its money)', tot.invoice === 1000 && tot.bookings === 2, tot);

    for (const d of devs) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
    await browser.close();
  }
})();
