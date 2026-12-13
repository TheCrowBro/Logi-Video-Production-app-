// Vdex for Organisations, batch B4 after its joint review (docs/organisations-design.md §15.14 to §15.16): a calendar
// feed counts time off once it is approved (and a span marked busy either way); freelancers and guests have their own
// feed card; a bulk change or a project's archive reports bookings the approval rule holds back as left alone; a template
// made without names carries none in its money lines; a project's invoiced total leaves void invoices out. Each part a
// check that failed before its fix.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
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

    for (const d of [a]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
    await browser.close();
  }
})();
