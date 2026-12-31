// Vdex for Organisations, projects for freelancers and guests (B4a, idea 5; docs/organisations-design.md §15.14, §13.7):
// a freelancer holds no Bookings key, so they see a project only through the bookings shared with them (they are crewed
// on): each share names its project (id, name, colour), never its money, its notes, its other bookings or its links.
// Their Team page's Projects card groups their shared bookings by project. A guest given Bookings sees the projects
// read-only: nothing to make, change or join. Real devices against the Worker.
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
    const a = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.projs@example.com');
    const fred = await joinAs(org, a, f, 'fred.projs@example.com', [], { role: 'freelancer' });
    await joinAs(org, a, g, 'gus.projs@example.com', ['bookings'], { role: 'guest', days: 30 });
    await a.page.evaluate(async fm => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Fred Free', role: 'Gaffer', updatedAt: T0 });
        d.projects.push({ id: 'p1', name: 'TEAM-SECRET Harbour series', client: 'Harbour Co', status: 'Active', statusAt: T0, colour: '#2e9d6a', notes: 'PROJECT-NOTE-SECRET', links: [{ id: 'l', label: 'Brief', url: 'https://example.com/LINK-SECRET' }], updatedAt: T0 });
        d.bookings.push({ id: 'b1', title: 'Harbour day 1', date: '2030-02-01', status: 'Confirmed', crew: ['c1'], projectId: 'p1', quote: { lines: [{ id: 'q', desc: 'Day', qty: 1, price: 4321 }], taxRate: 0, status: 'Draft', calc: 2 }, updatedAt: T0 });
        d.bookings.push({ id: 'b2', title: 'OTHER-DAY-SECRET', date: '2030-02-03', status: 'Confirmed', crew: [], projectId: 'p1', updatedAt: T0 });
        d.bookings.push({ id: 'b3', title: 'No project job', date: '2030-02-05', status: 'Confirmed', crew: ['c1'], updatedAt: T0 });
      });
      await O.settle(); await O.team.admin.link(fm, { crew: 'c1' }); await O.settle();
    }, fred);

    const shared = await until(async () => { await pull(a); await pull(f); return f.page.evaluate(() => { const s = O.team.shared(); return s.length === 2 && s.find(b => b.id === 'b1').project ? s : null; }); }, 60000);
    const b1 = shared && shared.find(b => b.id === 'b1'), b3 = shared && shared.find(b => b.id === 'b3');
    ok('a freelancer\'s share of a booking in a project names the project: its id, name and colour', !!b1 && !!b1.project && Object.keys(b1.project).sort().join() === 'colour,id,name' && b1.project.id === 'p1' && b1.project.name === 'TEAM-SECRET Harbour series' && b1.project.colour === '#2e9d6a', b1);
    ok('…a booking in no project carries none (a share is as before)', !!b3 && b3.project === undefined, b3);
    ok('…and nothing else of the project: not its notes, links, money or other bookings', !!shared && !/PROJECT-NOTE-SECRET|LINK-SECRET|OTHER-DAY-SECRET|4321/.test(JSON.stringify(shared)), shared);
    const card = await f.page.evaluate(async () => { const P = await import('./js/org/projects.js'); const el = document.createElement('div'); el.id = 'pj'; document.body.append(el); P.card(el, O.team); await new Promise(r => setTimeout(r, 100)); return { text: el.innerText, may: P.mayWrite(O.team), newBtn: !!el.querySelector('[data-proj-new]') }; });
    ok('the freelancer\'s Projects card shows the project with only their own booking in it', /TEAM-SECRET Harbour series/.test(card.text) && /Harbour day 1/.test(card.text) && /1 booking/.test(card.text) && !/OTHER-DAY-SECRET|No project job/.test(card.text), card);
    ok('…and they can make or change none', card.may === false && card.newBtn === false, card);

    // a guest given Bookings: the projects, read-only
    const guest = await until(async () => { await pull(g); return g.page.evaluate(async () => { if (!(O.store.db.projects || []).length) return null; const P = await import('./js/org/projects.js'); const el = document.createElement('div'); document.body.append(el); P.card(el, O.team); await new Promise(r => setTimeout(r, 100)); return { text: el.innerText, may: P.mayWrite(O.team), newBtn: !!el.querySelector('[data-proj-new]'), field: window.logiHook ? window.logiHook('booking-fields', O.store.byId('bookings', 'b3') || {}) : 'no hook' }; }); });
    ok('a guest given Bookings sees the team\'s projects', !!guest && /TEAM-SECRET Harbour series/.test(guest.text), guest);
    ok('…read-only: no New project, and no In project in the booking editor', !!guest && guest.may === false && guest.newBtn === false && (guest.field === 'no hook' || (Array.isArray(guest.field) && guest.field.length === 0) || guest.field === undefined), guest);
    for (const d of [a, f, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
