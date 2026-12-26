// Vdex for Organisations, gear checked out to a freelancer (B3a, idea 1; docs/organisations-design.md §15.9, §13.7): a
// freelancer holds no key of Equipment, so they can hold gear only for a booking they are crewed on, and see what they
// hold on that booking's share (Shared with you), by name and the day it is due back, never its value. Offered for a
// booking they are on and for no other; a booking they are not on shares nothing of the kind. Real devices against the
// Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function joinAs(org, a, d, email, pages, more) {
  if (more && more.role) await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 200)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), f = await B.device(browser);
    await B.startTeam(org, a, 'ada.gfree@example.com');
    const fred = await joinAs(org, a, f, 'fred.gfree@example.com', [], { role: 'freelancer' });
    await a.page.evaluate(async fm => {
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Fred Free', role: 'Gaffer', updatedAt: Date.now() });
        for (const [id, n] of [['g1', 'Aputure 600d'], ['g2', 'FX6 body']]) d.gear.push({ id, name: n, category: 'Lighting', qty: 1, value: 1999, serial: 'SN-SECRET', updatedAt: Date.now() });
        d.bookings.push({ id: 'b1', title: 'Crewed job', date: '2030-02-01', status: 'Confirmed', crew: ['c1'], gear: ['g1', 'g2'], kits: [], updatedAt: Date.now() });
        d.bookings.push({ id: 'b2', title: 'Other job', date: '2030-02-03', status: 'Confirmed', crew: [], gear: ['g1', 'g2'], kits: [], updatedAt: Date.now() });
      });
      await O.settle(); await O.team.admin.link(fm, { crew: 'c1' }); await O.settle();
      O.C = await import('./js/org/checkout.js');
    }, fred);
    const offered = await a.page.evaluate(() => { const bs = O.store.db.bookings; return { none: O.C.holders(O.team).map(h => h.role), b1: O.C.holders(O.team, { bookings: bs.filter(b => b.id === 'b1') }).filter(h => h.role === 'freelancer').map(h => h.bk), b2: O.C.holders(O.team, { bookings: bs.filter(b => b.id === 'b2') }).filter(h => h.role === 'freelancer').length }; });
    ok('a freelancer is offered to hold gear only for a booking they are crewed on', !offered.none.includes('freelancer') && offered.b1.join() === 'b1' && offered.b2 === 0, offered);
    // by taps: the booking's Check out… names the freelancer once the booking is chosen
    await a.page.evaluate(async () => { const G = await import('./js/org/gear-ops.js'); G.outSheet(O.team, ['g1'], 'Aputure 600d', { bk: 'b1' }); });
    const opts = await until(() => a.page.evaluate(() => { const o = [...document.querySelectorAll('#org-out-to option')].map(x => x.textContent); return o.length ? o : null; }), 5000);
    ok('…and Check out… for that booking lists them, said to be a freelancer on it', !!opts && opts.some(o => /fred/.test(o) && /freelancer on this booking/.test(o)), opts);
    await a.page.selectOption('#org-out-to', fred); await a.page.fill('#org-out-due', '2030-02-02');
    await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent === 'Check out').click());
    const st = await until(() => a.page.evaluate(async () => { await O.settle(); const s = O.C.stateOf(O.store.byId('gear', 'g1')); return s && s.to; }), 10000);
    ok('…it is checked out to the freelancer, for that booking', st === fred, st);

    const held = await until(async () => { await pull(a); await pull(f); return f.page.evaluate(() => { const b = O.team.shared().find(x => x.id === 'b1'); return b && b.held ? b : null; }); }, 60000);
    ok('the freelancer\'s share of the booking says what is checked out to them, by name and the day due back', !!held && held.held.length === 1 && held.held[0].name === 'Aputure 600d' && held.held[0].due === '2030-02-02', held);
    ok('…and nothing of its value or serial number', !!held && !/1999|SN-SECRET/.test(JSON.stringify(held)), held);
    await f.page.evaluate(async () => { const R = await import('./js/org/roles-ui.js'); const el = document.createElement('div'); el.id = 'sh'; document.body.append(el); R.sharedCard(el, O.team); });
    const card = await f.page.evaluate(() => document.querySelector('#sh').innerText);
    ok('…which their Shared with you card shows', /Checked out to you: Aputure 600d \(due back 2030-02-02\)/.test(card), card);
    const mayF = await f.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); return { may: C.mayWrite(O.team), ids: await C.checkIn(O.team, ['g1']) }; });
    ok('the freelancer cannot check anything in or out (they hold no key of Equipment)', mayF.may === false && mayF.ids.length === 0, mayF);
    const other = await f.page.evaluate(() => O.team.shared().map(b => b.id));
    ok('…and a booking they are not crewed on is not shared with them', !other.includes('b2'), other);
    for (const d of [a, f]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
