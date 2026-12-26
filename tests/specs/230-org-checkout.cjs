// Vdex for Organisations, checking gear out to a person and back in (B3a, idea 1; docs/organisations-design.md §15.9):
// the item's record says who has it, since when and when it is due back; each check-out and check-in is a signed write
// kept as the item's history, and every device checks each entry's own signature against its verified log, so one
// written by hand (unsigned, or signed in another's name) shows as not confirmed. Who may write it and who may hold it:
// a guest only looks. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

// A guest or freelancer joins (the invitation as joinTeam's, with a role).
async function joinAs(org, a, d, email, pages, more) {
  if (more && more.role) await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.gout@example.com');
    const bea = await B.joinTeam(org, a, b, 'bea.gout@example.com', ['gear']);
    const gus = await joinAs(org, a, g, 'gus.gout@example.com', ['gear'], { role: 'guest', days: 5 });
    for (const d of [a, b, g]) await d.page.evaluate(async () => { O.C = await import('./js/org/checkout.js'); });
    await a.page.evaluate(async () => { O.store.update(d => { for (const [id, n] of [['g1', 'FX6 body'], ['g2', 'Aputure 600d'], ['g3', 'Sennheiser MKH 416']]) d.gear.push({ id, name: n, category: 'Camera', qty: 1, value: 4000, updatedAt: Date.now() }); }); await O.settle(); });
    for (const d of [b, g]) await pull(d);

    // ---- out to Bea, due back on a day, from the admin's device
    const out = await a.page.evaluate(async mid => { const ids = await O.C.checkOut(O.team, ['g1', 'g2'], { to: mid, due: '2030-01-10' }); await O.settle(); return { ids, s: O.C.stateOf(O.store.byId('gear', 'g1')) }; }, bea);
    ok('the admin checks two items out to a member, due back on a day: the item says who has it, since when, until when', out.ids.join() === 'g1,g2' && out.s.to === bea && out.s.due === '2030-01-10' && out.s.at > 0 && out.s.by, out);
    let seen = null;
    for (const d of [b, g]) { await pull(d); seen = await d.page.evaluate(async () => { const it = O.store.byId('gear', 'g1'); const c = await O.C.checked(O.team, it); return { s: O.C.stateOf(it), n: c.list.length, ok: c.list.every(x => x.ok), current: c.current }; }); ok(`…every device with Equipment sees it (${d === b ? 'the member' : 'the guest'}), and its history entry checks`, seen.s && seen.s.to === bea && seen.n === 1 && seen.ok && seen.current, seen); }
    const sealed = await a.page.evaluate(() => { const rows = [...O.team._.rows.values()].filter(r => r.rid === 'gear:g1'); return rows.length === 1 && rows[0].by === O.team.me.did; });
    ok('…as a new version of the item\'s record, signed by the device that checked it out', sealed);

    // ---- in again, from the member's device; the history keeps both
    const back = await b.page.evaluate(async () => { const ids = await O.C.checkIn(O.team, ['g1']); await O.settle(); const it = O.store.byId('gear', 'g1'); const c = await O.C.checked(O.team, it); return { ids, s: O.C.stateOf(it), h: c.list.map(x => x.e.a + ':' + x.ok + ':' + x.e.by) }; });
    ok('the member checks it back in: it is in, and its history holds the check-out and the check-in, each signed by whoever did it', back.ids.join() === 'g1' && back.s === null && back.h.length === 2 && /^out:true:m_/.test(back.h[0]) && back.h[1] === 'in:true:' + bea, back);
    await pull(a);
    const late = await a.page.evaluate(async () => { const ids = await O.C.checkOut(O.team, ['g3'], { to: O.team.me.mid, due: '2020-01-01' }); await O.settle(); return { ids, list: O.C.outList(O.store.db.gear).map(x => x.g.id + ':' + x.late) }; });
    ok('an item past its day is overdue, and the list of what is out puts it first', late.list.join() === 'g3:true,g2:false', late);

    // ---- a guest looks only; nobody can hold for a guest
    const gw = await g.page.evaluate(async () => { const ids = await O.C.checkOut(O.team, ['g2'], { to: O.team.me.mid }); return { ids, may: O.C.mayWrite(O.team) }; });
    ok('a guest cannot check anything out or in', gw.ids.length === 0 && gw.may === false, gw);
    const hs = await a.page.evaluate(() => O.C.holders(O.team).map(h => h.role));
    ok('…and is not offered as someone to hold gear (admins and members are)', hs.length === 2 && !hs.includes('guest'), hs);

    // ---- an entry written by hand, without a signature, or signed in someone else's name, does not check
    await b.page.evaluate(async ada => {
      O.store.update(d => { const it = d.gear.find(x => x.id === 'g2'); const e = { ...it.outLog[0], id: 'forged1', at: Date.now(), to: ada, sig: it.outLog[0].sig }; it.outLog = [...it.outLog, e]; it.out = { id: 'forged1', to: ada, at: e.at, due: '', bk: '', by: e.by }; it.updatedAt = Date.now(); });
      await O.settle();
    }, await a.page.evaluate(() => O.team.me.mid));
    await pull(a);
    const forged = await a.page.evaluate(async () => { const it = O.store.byId('gear', 'g2'); const c = await O.C.checked(O.team, it); return { list: c.list.map(x => x.e.id === 'forged1' ? 'forged:' + x.ok : 'real:' + x.ok), current: c.current }; });
    ok('a history entry copied with another\'s signature onto new words does not check, and the item\'s holder shows as not confirmed', forged.list.includes('forged:false') && forged.list.includes('real:true') && forged.current === false, forged);

    // ---- label codes: opaque, readable however they are typed
    const codes = await a.page.evaluate(() => { const its = O.C.ensureLabels(['g1', 'g2']); const c = O.C.labelOf(its[0]); return { c, two: its.map(O.C.labelOf), read: O.C.readCode(' vxg:' + c.slice(0, 4).toLowerCase() + '-' + c.slice(4)), found: O.C.findByCode(O.C.showCode(c)).map(x => x.id), bad: O.C.readCode('hello') }; });
    ok('each item gets a label code of its own, read back however it is typed, which finds the item', /^[0-9A-Z]{8}$/.test(codes.c) && codes.two[0] !== codes.two[1] && codes.read === codes.c && codes.found.join() === 'g1' && codes.bad === '', codes);
    for (const d of [a, b, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
