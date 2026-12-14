// The Budget section's data (js/store.js): business costs and mileage (costs), gear to save for (gearPlans), regular
// costs (regulars) and its settings (finance). Each is kept, merged between devices record by record (the settings by
// their newer copy), carried by a backup and put back by a restore; a backup or a copy made by an older Vdex, which
// has none of them, leaves this device's own as they are; and damaged entries are left out, as for the other lists.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');

  let r = await page.evaluate(async () => {
    const s = await import('./js/store.js'), b = s.blankDb();
    return { lists: ['costs', 'gearPlans', 'regulars'].every(k => Array.isArray(b[k]) && Array.isArray(s.db[k])), fin: !!b.finance && b.finance.updatedAt === 0 && !!s.db.finance };
  });
  ok('a database has the Budget lists (costs, gear plans, regular costs) and its settings', r.lists && r.fin, r);

  // Damaged entries are left out on load; a cost needs a date.
  r = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    localStorage.setItem('logi-db-v1', JSON.stringify({ ...s.blankDb(), costs: [null, 'x', { id: 'c1', date: '2026-12-01', amount: 5 }, { id: 'c2', amount: 9 }, { id: '', date: '2026-12-01' }], gearPlans: [{ id: 'p1', name: 'Lens' }, 7], regulars: [{ id: 'r1', name: 'Cloud' }, []], finance: ['bad'] }));
    s.reload();
    return { costs: s.db.costs.map(c => c.id).join(), plans: s.db.gearPlans.map(c => c.id).join(), regs: s.db.regulars.map(c => c.id).join(), fin: !Array.isArray(s.db.finance) && typeof s.db.finance === 'object' };
  });
  ok('damaged Budget entries are left out on load (a cost needs an id and a date; settings must be an object)', r.costs === 'c1' && r.plans === 'p1' && r.regs === 'r1' && r.fin, r);

  // Merging two devices' copies.
  r = await page.evaluate(async () => {
    const s = await import('./js/store.js'), b = s.blankDb;
    const a = { ...b(), costs: [{ id: 'c1', date: '2026-12-01', amount: 5, updatedAt: 10 }, { id: 'c2', date: '2026-12-02', amount: 7, updatedAt: 10 }], gearPlans: [{ id: 'p1', name: 'Lens', saved: 100, updatedAt: 30 }], finance: { taxRate: 20, updatedAt: 50 } };
    const c = { ...b(), costs: [{ id: 'c1', date: '2026-12-01', amount: 6, updatedAt: 20 }, { id: 'c3', date: '2026-12-03', amount: 1, updatedAt: 5 }], gearPlans: [{ id: 'p1', name: 'Lens', saved: 50, updatedAt: 20 }], regulars: [{ id: 'r1', name: 'Cloud', updatedAt: 3 }], finance: { taxRate: 25, updatedAt: 40 }, deleted: { c2: 15 } };
    const m = s.mergeDb(a, c), m2 = s.mergeDb(c, a);
    const old = { ...b() }; delete old.costs; delete old.gearPlans; delete old.regulars; delete old.finance; // a copy from an older Vdex
    const m3 = s.mergeDb(s.blankDb(), old);
    return { costs: m.costs.map(x => x.id + ':' + x.amount).sort().join(), plan: m.gearPlans[0].saved, regs: m.regulars.length, tax: m.finance.taxRate, same: JSON.stringify(m.costs.map(x => x.id).sort()) === JSON.stringify(m2.costs.map(x => x.id).sort()) && m2.finance.taxRate === 20, old: Array.isArray(m3.costs) && !!m3.finance };
  });
  ok('two copies merge record by record: the newer cost wins, a deleted one stays deleted, new ones from either side are kept', r.costs === 'c1:6,c3:1' && r.plan === 100 && r.regs === 1, r);
  ok('the Budget settings follow the newer copy, on either device', r.tax === 20 && r.same, r);
  ok('a copy from an older Vdex (no Budget data) merges without losing or breaking anything', r.old, r);

  // A backup carries them; a restore puts them back; an older backup leaves them alone.
  r = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    s.update(d => { d.costs = [{ id: 'k1', date: '2026-11-02', amount: 12, updatedAt: Date.now() }]; d.gearPlans = [{ id: 'g1', name: 'Gimbal', price: 400, updatedAt: Date.now() }]; d.regulars = [{ id: 'q1', name: 'Editing', amount: 20, every: 'month', updatedAt: Date.now() }]; d.finance = { taxRate: 21, updatedAt: Date.now() }; });
    const file = JSON.parse(s.exportJSON());
    const carried = file.costs.length === 1 && file.gearPlans.length === 1 && file.regulars.length === 1 && file.finance.taxRate === 21 && s.carries(file, 'finance') && s.carries(file, 'costs');
    s.update(d => { d.costs = []; d.finance = { taxRate: 1, updatedAt: Date.now() }; });
    s.replaceAll(file);
    const back = s.db.costs.map(c => c.id).join() === 'k1' && s.db.finance.taxRate === 21;
    const older = { version: 1, bookings: [], crew: [], gear: [] }; // a backup made before the Budget section
    s.replaceAll(older);
    const kept = s.db.costs.map(c => c.id).join() === 'k1' && s.db.gearPlans.length === 1 && s.db.regulars.length === 1 && s.db.finance.taxRate === 21 && !s.db.deleted.k1;
    const emptied = { ...older, costs: [] }; s.replaceAll(emptied);
    return { carried, back, kept, emptied: s.db.costs.length === 0 && !!s.db.deleted.k1 };
  });
  ok('a backup carries the costs, gear plans, regular costs and Budget settings', r.carried, r);
  ok('…and a restore puts them back', r.back, r);
  ok('a backup from an older Vdex, without them, leaves this device’s own as they are', r.kept, r);
  ok('a backup that carries an empty list of costs replaces the costs here (and marks them deleted for the other devices)', r.emptied, r);

  // A change to the settings is stamped, so a sync passes it on.
  r = await page.evaluate(async () => { const s = await import('./js/store.js'); const before = Number(s.db.finance.updatedAt) || 0; s.update(d => { d.finance = { ...d.finance, taxRate: 30, updatedAt: Date.now() }; }); return s.db.finance.updatedAt >= before && s.db.updatedAt >= s.db.finance.updatedAt; });
  ok('a change to the Budget settings is stamped like any other change', r);

  // Restore's warning counts what would be lost.
  r = await page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.costs = [{ id: 'k9', date: '2026-11-02', amount: 3, updatedAt: Date.now() }]; }); const src = await (await fetch('./js/backup.js')).text(); return /\['costs', 'cost or journey', 'costs and journeys'\]/.test(src) && /\['gearPlans', 'gear plan', 'gear plans'\]/.test(src) && /\['regulars', 'regular cost', 'regular costs'\]/.test(src); });
  ok('Import backup… counts the costs, gear plans and regular costs it would replace, as it does bookings', r);

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
