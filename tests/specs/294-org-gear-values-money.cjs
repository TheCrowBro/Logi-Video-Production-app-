// Vdex for Organisations, equipment values only for admins and the Money page (an owner's decision; B3's asset fields,
// docs/organisations-design.md §8.2): an item's replacement value and what it was bought for are money. They live in the
// item's money part (gmoney:, under the Money key), so a member with Equipment but not Money holds the gear without
// them: enforced by the keys, not only hidden. Values an older Vdex kept in the item's own record stay there (shown with
// Money only) until every device of the team reads them in the money part; then a device with Money and Equipment moves
// them, and an admin's device marks the team (team:main gearVals) so a value put into an item's record after that is one planted. Real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

// What the privacy notice and the owner's guide say about who moves them matches the code: any device with Money and
// Equipment (and the right to edit) moves them, not only an admin's; an admin's device alone marks the team.
{ const fs = require('fs'), rd = f => fs.readFileSync(path.join(REPO, f), 'utf8');
  const sync = rd('js/org/sync.js'), move = (sync.match(/if \(!x\.vals && money[^\n]*/) || [''])[0];
  const pk = (rd('org-privacy.html').match(/<p data-p="pages-keys">[\s\S]*?<\/p>/) || [''])[0], guide = rd('docs/organisations.md');
  ok('(the code: the move needs Money and Equipment, not an admin; the mark needs an admin)', move && !/admin/.test(move) && /else if \(x\.role\(\) === 'admin' && !x\.valsSaid\)/.test(sync), move);
  ok('the privacy notice says a device with Money and Equipment moves them, and an admin\'s device marks the team', !/an admin's\) moves them/.test(pk) && /someone with Money and Equipment moves them/.test(pk) && /an admin's device then marks the team/.test(pk), pk);
  ok('the owner\'s guide says so too', !/then an admin's\s+device moves them/.test(guide) && /a device with\s+Money and Equipment\s+moves them, by itself, and an admin's device then marks the team/.test(guide)); }

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.gvals@example.com');
    await B.joinTeam(org, a, b, 'bea.gvals@example.com', ['bookings', 'gear']);
    await B.joinTeam(org, a, c, 'cy.gvals@example.com', ['bookings', 'gear', 'money']);
    const RAW = `O.rawPut = async (rid, body) => { const x = O.team._, k = x.ridKey.get(rid), row = k && x.rows.get(k);
      x.local.set(rid, { body, text: x.sync.text(rid.split(':')[0], body), base: row && row.ok ? { ver: row.ver, body: row.body } : null, at: Date.now() });
      (await import('./js/org/outbox.js')).record(O.team, rid); await O.settle(); };
      O.row = rid => { const x = O.team._, r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? JSON.parse(JSON.stringify(r.body)) : null; };
      O.reads = async n => { const x = O.team._, rid = 'dev:' + x.me.did, r = x.rows.get(x.ridKey.get(rid)); await O.rawPut(rid, { ...r.body, reads: n, updatedAt: Date.now() }); };`;
    for (const d of [a, b, c]) await d.page.evaluate(RAW);

    /* ---- a device of the team is on the build before: values stay in the item's record, shown only with Money ---- */
    // (a team from before: b's device says it reads 5, and the team is not marked yet)
    await b.page.evaluate(() => O.reads(5));
    await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return [...O.team._.devs.values()].some(d => d.reads === 5); }, 15000);
      const t = O.row('team:main'); if (t && 'gearVals' in t) { const { gearVals: _g, ...rest } = t; await O.rawPut('team:main', { ...rest, updatedAt: Date.now() }); } O.team._.valsSaid = false;
      await O.wait(async () => { await O.sync.pull(O.team); return O.team._.vals === false; }, 15000);
      O.store.upsert('gear', { id: 'g1', name: 'Camera A', qty: 2, value: 2000, price: 1500, serial: 'S1', updatedAt: Date.now() }); await O.settle(); });
    const core0 = await a.page.evaluate(() => O.row('gear:g1'));
    ok('(while a device is on the build before, an admin\'s value stays in the item\'s record, where that build reads it)', core0 && core0.value === 2000 && core0.price === 1500, core0);
    const onB0 = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return !!O.store.byId('gear', 'g1'); }, 15000); const g = O.store.byId('gear', 'g1'); return { value: g.value, price: g.price, serial: g.serial }; });
    ok('a member with Equipment but not Money is shown the item without its value or price', onB0.serial === 'S1' && onB0.value === undefined && onB0.price === undefined, onB0);
    await b.page.evaluate(async () => { O.store.upsert('gear', { ...O.store.byId('gear', 'g1'), name: 'Camera A2' }); await O.settle(); });
    const core1 = await b.page.evaluate(() => O.row('gear:g1'));
    ok('…and their edit keeps the values in the record as they were (they never saw them)', core1 && core1.name === 'Camera A2' && core1.value === 2000 && core1.price === 1500, core1);

    /* ---- every device reads them: an admin's device moves them into the money part ---- */
    await b.page.evaluate(() => O.reads(6));
    const moved = await a.page.evaluate(async () => {
      const done = await O.wait(async () => { await O.sync.pull(O.team); const m = O.row('gmoney:g1'), g = O.row('gear:g1'), t = O.row('team:main'); return m && g && g.name === 'Camera A2' && !('value' in g) && !('price' in g) && m.value === 2000 && m.price === 1500 && t && t.gearVals; }, 20000);
      const g = O.store.byId('gear', 'g1');
      return { done: !!done, core: O.row('gear:g1'), money: O.row('gmoney:g1'), shown: [g.value, g.price], planted: O.team._.planted.has('gear:g1') };
    });
    ok('once every device reads them, an admin\'s device moves the value and price out of the item\'s record into its money part (Money key), and marks the team', moved.done, moved);
    ok('…and the admin still sees them, not taken for planted', moved.shown[0] === 2000 && moved.shown[1] === 1500 && moved.planted === false, moved);
    const onB1 = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); const g = O.row('gear:g1'); return g && !('value' in g); }, 15000);
      const x = O.team._, all = JSON.stringify([...x.rows.values()].map(r => r.body)); return { has2000: /2000|1500/.test(all), gm: [...x.ridKey.keys()].filter(k => /^gmoney:/.test(k)).length, value: O.store.byId('gear', 'g1').value }; });
    ok('the member without Money now holds nothing of them: no money part, no value anywhere on their device', !onB1.has2000 && onB1.gm === 0 && onB1.value === undefined, onB1);
    const onC = await c.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); const g = O.store.byId('gear', 'g1'); return g && g.value === 2000; }, 15000); const g = O.store.byId('gear', 'g1'); return [g.value, g.price]; });
    ok('a member with Money sees them, from the money part', onC[0] === 2000 && onC[1] === 1500, onC);

    /* ---- after that, a value is only ever written to the money part, and one put in the record is planted ---- */
    await c.page.evaluate(async () => { O.store.upsert('gear', { ...O.store.byId('gear', 'g1'), value: 2500 }); O.store.upsert('gear', { id: 'g2', name: 'Light', qty: 1, value: 300, updatedAt: Date.now() }); await O.settle(); });
    const cw = await c.page.evaluate(() => ({ g1: O.row('gear:g1'), m1: O.row('gmoney:g1'), g2: O.row('gear:g2'), m2: O.row('gmoney:g2') }));
    ok('a member with Money changes a value, or adds an item with one: it goes to the money part, never the record', cw.m1 && cw.m1.value === 2500 && !('value' in cw.g1) && cw.g2 && !('value' in cw.g2) && cw.m2 && cw.m2.value === 300, cw);
    await b.page.evaluate(async () => { const r = O.row('gear:g1'); await O.rawPut('gear:g1', { ...r, value: 5, updatedAt: Date.now() }); });
    const planted = await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.team._.planted.has('gear:g1'); }, 15000); return { planted: O.team._.planted.has('gear:g1'), shown: O.store.byId('gear', 'g1').value }; });
    ok('a value put into an item\'s record after that is one planted: dropped and said, the money part\'s stands', planted.planted === true && planted.shown === 2500, planted);

    /* ---- the Equipment page ---- */
    const page = async d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('gear'); await new Promise(r => setTimeout(r, 300));
      const stats = [...document.querySelectorAll('.stats')].map(s => s.textContent).join(' ');
      document.querySelector('.page-head .btn.primary').click(); await new Promise(r => setTimeout(r, 300));
      const form = [...document.querySelectorAll('.sheet label')].map(l => l.textContent).join('|'); document.querySelectorAll('.sheet').forEach(s => s.remove());
      return { stats, valueField: /Replacement value/.test(form), form }; });
    const pa = await page(a), pb = await page(b);
    ok('the Equipment page of a member without Money has no total value and no value field', !/total value/.test(pb.stats) && !pb.valueField && /Item/.test(pb.form), pb);
    ok('…an admin\'s has both', /total value/.test(pa.stats) && pa.valueField, pa);
  } catch (e) { ok('ran without crashing: ' + (e && e.stack || e), false); }
  finally { await browser.close().catch(() => {}); if (org) await org.stop(); }
})();
