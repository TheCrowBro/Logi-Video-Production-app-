// Vdex for Organisations, multi-shoot projects as data (B4a, idea 5; docs/organisations-design.md §15.14): a project is a
// record of its own kind (`project:<id>`, under the Bookings key), and a booking names the project it is in
// (`projectId`). An older Vdex refuses a kind it does not know, so no project is written until every admin's and member's
// device of the team says it reads them (PLAN_READS); a booking's projectId is a field an older Vdex lets through. Two
// devices that change a project offline: its status is one set (the same status keeps the earlier, a different one the
// later, nothing left to settle), and changes of different fields are both kept. Real devices against the Worker.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

// The build before projects (work/org b32c0c0): its proto.js and shape.js, as a team member still running it has them.
async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', 'b32c0c0:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
}

async function pure() {
  const proto = await import(path.join(ROOT, 'js/org/proto.js')), shape = await import(path.join(ROOT, 'js/org/shape.js')), { merge3 } = await import(path.join(ROOT, 'js/org/merge3.js'));
  ok('a project is a kind of its own under the Bookings key, listed as the team\'s projects', proto.KINDS.project === 'bookings' && proto.LIST_KIND.projects === 'project' && !proto.ADMIN_KINDS.includes('project') && proto.mayWriteKind('member', 'project') && !proto.mayWriteKind('freelancer', 'project') && !proto.mayWriteKind('guest', 'project'));
  ok('…written only once every device reads it: PLAN_READS comes after GEAR_READS', proto.PLAN_READS === proto.GEAR_READS + 1);
  const good = { id: 'p1', name: 'Harbour series', client: 'Harbour Co', status: 'Active', statusAt: 5, statusBy: 'm_x', notes: 'Three days', colour: '#2e9d6a', links: [{ id: 'l1', label: 'Brief', url: 'https://example.com/brief' }], by: 'm_x', at: 1, updatedAt: 9 };
  const r = shape.check('project', good);
  ok('a good project passes its shape', r.ok && JSON.stringify(r.body) === JSON.stringify(good), r);
  const bad = { 'no name': { id: 'p' }, 'a blank name': { id: 'p', name: '  ' }, 'a name too long': { id: 'p', name: 'x'.repeat(81) }, 'a colour that is not one': { id: 'p', name: 'P', colour: 'red;background:url(x)' }, 'links without ids': { id: 'p', name: 'P', links: [{ label: 'x', url: 'https://x' }] }, 'a status time that is text': { id: 'p', name: 'P', statusAt: 'now' } };
  const let_ = Object.keys(bad).filter(k => shape.check('project', bad[k]).ok);
  ok('a project that would break a page is refused', !let_.length, let_);
  ok('a booking may name its project (projectId), or none', shape.check('booking', { id: 'b', date: '2030-01-02', projectId: 'p1' }).ok && shape.check('booking', { id: 'b', date: '2030-01-02', projectId: null }).ok && !shape.check('booking', { id: 'b', date: '2030-01-02', projectId: 7 }).ok);
  const old = await older();
  ok('an older Vdex refuses a project (a kind it does not know): so none may be written before every device reads them', old.shape.check('project', good).ok === false && old.shape.check('project', good).why === 'kind');
  ok('…but lets a booking\'s projectId through, and keeps it', old.shape.check('booking', { id: 'b', date: '2030-01-02', projectId: 'p1' }).ok && old.shape.check('booking', { id: 'b', date: '2030-01-02', projectId: 'p1' }).body.projectId === 'p1');

  // the merge, as two devices offline make it
  const set = (s, at, by) => ({ status: s, statusAt: at, statusBy: by });
  const base = { id: 'p1', name: 'Harbour', ...set('Planning', 10, 'm_a'), notes: '', updatedAt: 10 };
  const m1 = { ...base, ...set('Wrapped', 300, 'm_a'), updatedAt: 300 }, t1 = { ...base, ...set('On hold', 200, 'm_b'), updatedAt: 200 };
  const x1 = merge3('project', base, m1, t1), x2 = merge3('project', base, t1, m1), pick = o => [o.status, o.statusAt, o.statusBy].join();
  ok('two different statuses set offline: the later one stands whole, whichever device merges, with nothing left to settle', pick(x1.merged) === 'Wrapped,300,m_a' && pick(x2.merged) === 'Wrapped,300,m_a' && !x1.conflicts.length && !x2.conflicts.length, [x1, x2]);
  const m2 = { ...base, ...set('Active', 300, 'm_a') }, t2 = { ...base, ...set('Active', 200, 'm_b') };
  const y1 = merge3('project', base, m2, t2), y2 = merge3('project', base, t2, m2);
  ok('the same status set on both: the earlier set stands (who set it first), whichever device merges', pick(y1.merged) === 'Active,200,m_b' && pick(y2.merged) === 'Active,200,m_b' && !y1.conflicts.length && !y2.conflicts.length, [y1, y2]);
  const z = merge3('project', base, { ...base, name: 'Harbour series' }, { ...base, notes: 'Bring the drone', ...set('Active', 50, 'm_b') });
  ok('changes of different fields are all kept (name on one side; notes and status on the other)', z.merged.name === 'Harbour series' && z.merged.notes === 'Bring the drone' && pick(z.merged) === 'Active,50,m_b' && !z.conflicts.length, z);
  const w = merge3('project', base, { ...base, name: 'A' }, { ...base, name: 'B' });
  ok('the same field changed to two names is noted to settle, as any field (mine kept)', w.merged.name === 'A' && w.conflicts.length === 1 && w.conflicts[0].path.join() === 'name', w);
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const projects = d => d.page.evaluate(() => (O.store.db.projects || []).map(p => ({ id: p.id, name: p.name, status: p.status, statusAt: p.statusAt, notes: p.notes || '' })).sort((a, b) => a.id.localeCompare(b.id)));

(async () => {
  try { await pure(); } catch (err) { console.log('FAIL the data checks crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.proj@example.com');
    await B.joinTeam(org, a, b, 'bea.proj@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cy.proj@example.com', ['crew']);
    const ready = await a.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady && [...O.team._.devs.values()].map(d => d.reads); }, 15000));
    ok('every device says it reads projects (reads 5, PLAN_READS): the team is ready for them', Array.isArray(ready) && ready.length === 3 && ready.every(r => r >= 5), ready);   // (PLAN_READS; this build says VALUE_READS, 6, which is above it)

    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.projects.push({ id: 'p1', name: 'TEAM-SECRET Harbour series', client: 'Harbour Co', status: 'Planning', statusAt: T0, statusBy: O.team.me.mid, colour: '#2e9d6a', notes: '', by: O.team.me.mid, at: T0, updatedAt: T0 }); d.bookings.push({ id: 'b1', title: 'Harbour day 1', date: '2030-03-02', status: 'Confirmed', projectId: 'p1', updatedAt: T0 }); }); await O.settle(); });
    const onA = await a.page.evaluate(() => { const x = O.team._, r = x.rows.get(x.ridKey.get('project:p1')); return { left: O.team.pending().n, row: r && r.ok ? r.body.name : null, scope: r && r.s }; });
    ok('the admin makes a project: it goes to the team as a record of the Bookings key', onA.left === 0 && onA.row === 'TEAM-SECRET Harbour series' && onA.scope === 'bookings', onA);
    ok('…sealed: the server never saw its name', sent.length > 0 && !sent.some(s => /Harbour series/.test(s)));
    const onB = await until(async () => { await pull(b); const p = await projects(b); return p.length === 1 ? p : null; });
    ok('a member with Bookings reads it', !!onB && onB[0].name === 'TEAM-SECRET Harbour series' && onB[0].status === 'Planning', onB);
    const bk = await b.page.evaluate(() => (O.store.byId('bookings', 'b1') || {}).projectId);
    ok('…and the booking that names it', bk === 'p1', bk);
    await pull(c);
    const onC = await c.page.evaluate(() => ({ p: (O.store.db.projects || []).length, b: O.store.db.bookings.length }));
    ok('a member without Bookings holds none of it (no key)', onC.p === 0 && onC.b === 0, onC);
    // a member with Bookings makes one, and puts a booking in it
    await b.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.projects.push({ id: 'p2', name: 'Campaign', status: 'Active', statusAt: T0, statusBy: O.team.me.mid, by: O.team.me.mid, at: T0, updatedAt: T0 }); d.bookings.push({ id: 'b2', title: 'Campaign shoot', date: '2030-04-01', projectId: 'p2', updatedAt: T0 }); }); await O.settle(); });
    const twoOnA = await until(async () => { await pull(a); const p = await projects(a); return p.length === 2 ? p : null; });
    ok('a member with Bookings makes projects too (as bookings, not only the admin)', !!twoOnA && twoOnA[1].name === 'Campaign', twoOnA);

    /* ---- not before every device reads them ---- */
    const held = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 4;   // as if one device were on the build before
      const ready = O.team.plansReady;
      O.store.update(db => { db.projects.push({ id: 'p3', name: 'Too early', updatedAt: Date.now() }); const p = db.projects.find(q => q.id === 'p1'); p.notes = 'edited too early'; });
      await O.settle(); await new Promise(r => setTimeout(r, 300));
      const out = { ready, left: O.team.pending().n, rows: [...x.ridKey.keys()].filter(k => k.startsWith('project:')).sort(), shown: O.store.db.projects.map(p => p.id).sort(), notes: O.store.db.projects.find(p => p.id === 'p1').notes || '' };
      d.reads = was; return out;
    });
    ok('while one device of the team is on an older Vdex, the team is not ready for projects', held.ready === false, held);
    ok('…and nothing of a project is written then (a new one or a change): the list is put back as the team holds it', held.left === 0 && held.rows.join() === 'project:p1,project:p2' && held.shown.join() === 'p1,p2' && held.notes === '', held);

    // A guest's device writes no dev: record, so says nothing of what it reads: a guest does not hold the team back (or
    // a team with a guest given Bookings would never have projects). A guest given Bookings still on an older Vdex
    // refuses them as a kind it does not know; once that guest updates, the newer Vdex takes them up again (below).
    const guests = await a.page.evaluate(() => {
      const x = O.team._, st = x.state, me = x.me.did, other = Object.entries(st.members).filter(([, m]) => m.state !== 'gone' && !Object.keys(m.devices).includes(me));
      const withB = other.find(([, m]) => (m.pages || []).includes('bookings'));
      // (the log's state is frozen: it is put back as a copy with the one member a guest, then the state as it was)
      const as = ([mid, m], fn) => { const devs = Object.keys(m.devices).map(d => x.devs.get(d)), was = devs.map(d => d.reads); x.state = { ...st, members: { ...st.members, [mid]: { ...m, role: 'guest' } } }; devs.forEach(d => { d.reads = 0; }); try { return fn(); } finally { x.state = st; devs.forEach((d, i) => { d.reads = was[i]; }); } };
      return { withB: as(withB, () => O.team.plansReady), after: O.team.plansReady };
    });
    ok('a guest given Bookings (whose device says nothing of what it reads) does not hold the team back from projects', guests.withB === true && guests.after === true, guests);
    // What an older Vdex refused as a kind it did not know is taken up again by the newer one, at its next pull.
    const later = await b.page.evaluate(async () => {
      const x = O.team._, k = x.ridKey.get('project:p1'), r = x.rows.get(k);
      x.rows.set(k, { s: r.s, k, rid: '', ver: 0, ct: '', ok: false, bad: { ver: r.ver, e: r.e, f: r.f, ct: r.ct, why: 'kind', at: Date.now() } }); x.ridKey.delete('project:p1');
      await O.sync.pull(O.team); await O.settle();
      const n = x.rows.get(k); return { ok: !!(n && n.ok && n.rid === 'project:p1' && !n.bad), shown: (O.store.db.projects || []).some(p => p.id === 'p1') };
    });
    ok('…and a project an older Vdex refused (a kind it did not know) is opened by the updated Vdex at its next pull, and shown', later.ok && later.shown, later);

    /* ---- two devices offline ---- */
    await pull(b);
    for (const d of [a, b]) await d.ctx.setOffline(true);
    await a.page.evaluate(() => O.store.update(d => { const p = d.projects.find(q => q.id === 'p1'); Object.assign(p, { name: 'TEAM-SECRET Harbour, the series', status: 'Wrapped', statusAt: Date.now(), statusBy: O.team.me.mid, updatedAt: Date.now() }); }));
    await new Promise(r => setTimeout(r, 60));
    await b.page.evaluate(() => O.store.update(d => { const p = d.projects.find(q => q.id === 'p1'); Object.assign(p, { notes: 'Bring the drone', status: 'On hold', statusAt: Date.now(), statusBy: O.team.me.mid, updatedAt: Date.now() }); }));
    for (const d of [a, b]) { await d.ctx.setOffline(false); await d.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.settle(O.team, 3000)) === 0; }, 20000); }); }
    for (const d of [a, b]) await pull(d);
    const pa = (await projects(a)).find(p => p.id === 'p1'), pb = (await projects(b)).find(p => p.id === 'p1');
    const notes = await a.page.evaluate(() => O.team.conflicts().concat([]).filter(c => c.rid === 'project:p1').flatMap(c => c.fields.map(f => f.path.join('.'))));
    const notesB = await b.page.evaluate(() => O.team.conflicts().filter(c => c.rid === 'project:p1').flatMap(c => c.fields.map(f => f.path.join('.'))));
    ok('a project changed on two devices offline: both agree after syncing', JSON.stringify(pa) === JSON.stringify(pb), [pa, pb]);
    ok('…the later status stands (On hold, set second), with nothing about it left to settle', pa.status === 'On hold' && !notes.concat(notesB).some(p => /^status/.test(p)), [pa, notes, notesB]);
    ok('…and both devices\' changes of other fields are kept (the name from one, the notes from the other)', pa.name === 'TEAM-SECRET Harbour, the series' && pa.notes === 'Bring the drone', pa);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
