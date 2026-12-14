// Vdex for Organisations, two devices that check the same item out (or in) while offline (B3a, idea 1;
// docs/organisations-design.md §15.9): when the second one syncs, the item's holder is the newest entry of the merged
// history, whole (who, until when, for which booking), whichever device synced last; never one holder with another's
// due day or booking, and nothing noted to settle about it. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const goOut = (d, id, to, due = '', bk = '') => d.page.evaluate(async ([i, t, du, b]) => (await O.C.checkOut(O.team, [i], { to: t, due: du, bk: b })).join(), [id, to, due, bk]);
const goIn = (d, id) => d.page.evaluate(async i => (await O.C.checkIn(O.team, [i])).join(), id);
const online = async d => { await d.ctx.setOffline(false); await d.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.settle(O.team, 3000)) === 0; }, 20000); }); };
const state = (d, id) => d.page.evaluate(async i => {
  const it = O.store.byId('gear', i), s = O.C.stateOf(it), c = await O.C.checked(O.team, it);
  return { s: s && { to: s.to, due: s.due, bk: s.bk }, current: c.current, n: c.list.length, notes: O.team.conflicts().filter(x => x.rid === 'gear:' + i).flatMap(x => x.fields.map(f => f.path.join('.'))) };
}, id);
const tick = () => new Promise(r => setTimeout(r, 30));

// B3b's condition (condition, conditionNote, conditionAt, conditionBy and conditionSigned) is one signed set, as `out`
// is: set on both sides while offline, the later one stands whole (who, why, when and its signature), never one set
// with another's writer or device, and nothing about it is noted to settle (its damage entries in the log stay both).
async function conditionMerge() {
  const { merge3 } = await import(path.join(ROOT, 'js/org/merge3.js'));
  const COND = ['condition', 'conditionNote', 'conditionAt', 'conditionBy', 'conditionSigned'];
  const set = (c, note, at, by, dev, hn, sig) => ({ condition: c, conditionNote: note, conditionAt: at, conditionBy: by, conditionSigned: { dev, hn, sig } });
  const pick = o => JSON.stringify(COND.map(k => o[k]));
  const base = { id: 'g1', name: 'Lens', ...set('ok', '', 100, 'M1', 'dA', 5, 'sig0'), log: [], updatedAt: 1 };
  const m1 = set('repair', 'cracked', 300, 'M1', 'dA', 5, 'sigA1'), m2 = set('retired', 'write off', 200, 'M2', 'dB', 7, 'sigB1');
  const mine = { ...base, ...m1, log: [{ id: 'e1', kind: 'damage', note: 'cracked' }], updatedAt: 3 }, theirs = { ...base, ...m2, log: [{ id: 'e2', kind: 'other', note: 'write off' }], updatedAt: 2 };
  const r1 = merge3('gear', base, mine, theirs), r2 = merge3('gear', base, theirs, mine);
  ok('merge3: a condition set on both sides while offline stands whole, the later one (who, why and its signature together), whichever device merges', pick(r1.merged) === pick(m1) && pick(r2.merged) === pick(m1), [r1.merged, r2.merged]);
  ok('…with nothing about it noted to settle, and both damage entries kept in the log', !r1.conflicts.concat(r2.conflicts).some(c => COND.includes(c.path[0])) && r1.merged.log.length === 2, [r1.conflicts, r2.conflicts]);
  const s1 = set('repair', 'cracked', 300, 'M1', 'dA', 5, 'sigA1'), s2 = set('repair', 'lens loose', 250, 'M2', 'dB', 7, 'sigB2');
  const sm = { ...base, ...s1, updatedAt: 3 }, st = { ...base, ...s2, updatedAt: 2 };
  const r4 = merge3('gear', base, sm, st), r5 = merge3('gear', base, st, sm);
  ok('…the same condition set on both sides keeps the earlier report whole (who reported it first), whichever device merges', pick(r4.merged) === pick(s2) && pick(r5.merged) === pick(s2) && !r4.conflicts.concat(r5.conflicts).some(c => COND.includes(c.path[0])), [r4, r5]);
  const r3 = merge3('gear', base, { ...base, name: 'Lens B' }, theirs);
  ok('…a condition set on one side only is taken whole from that side, beside the other side\'s change', pick(r3.merged) === pick(m2) && r3.merged.name === 'Lens B' && !r3.conflicts.length, r3);
}

(async () => {
  try { await conditionMerge(); } catch (err) { console.log('FAIL the condition merge crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.gmerge@example.com');
    await B.joinTeam(org, a, b, 'bea.gmerge@example.com', ['gear']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.C = await import('./js/org/checkout.js'); });
    await a.page.evaluate(async () => { O.store.update(d => { for (const id of ['g1', 'g2', 'g3']) d.gear.push({ id, name: 'Item ' + id, category: 'Camera', qty: 1, updatedAt: Date.now() }); }); await O.settle(); });
    await goOut(a, 'g1', 'm_bea'); await goOut(a, 'g3', 'm_bea');
    await a.page.evaluate(() => O.settle()); await pull(b);

    // Both offline: the first device checks it out to Cal, due on a day, for a booking; the second, a little later, to
    // Dan with neither. `first` syncs first.
    const both = async (id, first, second, write1, write2) => {
      await a.ctx.setOffline(true); await b.ctx.setOffline(true);
      const w1 = await write1(); await tick(); const w2 = await write2();
      await online(first); await online(second); await pull(first);
      return { w1, w2, first: await state(first, id), second: await state(second, id) };
    };
    const dan = s => s.s && s.s.to === 'm_dan' && s.s.due === '' && s.s.bk === '' && s.current && !s.notes.some(p => /^out/.test(p));

    let r = await both('g1', a, b, () => goOut(a, 'g1', 'm_cal', '2026-12-20', 'bk1'), () => goOut(b, 'g1', 'm_dan'));
    ok('out to Bea; offline, one device checks it out to Cal (due, for a booking), the other later to Dan: the earlier syncs first, and on both devices Dan has it, with no due day or booking of Cal\'s', r.w1 === 'g1' && r.w2 === 'g1' && dan(r.first) && dan(r.second) && r.first.n === 3, r);

    r = await both('g2', b, a, () => goOut(a, 'g2', 'm_cal', '2026-12-20', 'bk1'), () => goOut(b, 'g2', 'm_dan'));
    ok('in; the same, with the later check-out synced first: Dan has it all the same (time decides, not the order of syncing)', r.w1 === 'g2' && r.w2 === 'g2' && dan(r.first) && dan(r.second) && r.first.n === 2, r);

    r = await both('g3', b, a, () => goOut(a, 'g3', 'm_cal', '2026-12-20', 'bk1'), () => goIn(b, 'g3'));
    ok('out to Bea; offline, one device checks it out to Cal, the other later checks it in: it is in on both devices, whichever syncs last', r.w1 === 'g3' && r.w2 === 'g3' && [r.first, r.second].every(x => x.s === null && x.current && !x.notes.some(p => /^out/.test(p))) && r.first.n === 3, r);

    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
