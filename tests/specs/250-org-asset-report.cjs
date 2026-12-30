// Vdex for Organisations, the insurance and asset report (B3, idea 22; docs/organisations-design.md §15.12). The admin,
// on a device holding Equipment and Insurance, sees every item with its serial, the day bought, what was paid, its
// replacement value, its condition (track B3b's field, read defensively), who has it (track B3a's), and the policy that
// covers it (an item's or a kit's link to one of the team's policies), with totals by category and by policy and the
// items no live policy covers; filtered by the day bought and by condition; saved as CSV and printed. Figures only with
// Money. Worked out on the device: the links are ordinary sealed writes, and an older Vdex takes them. Real devices
// against the organisation Worker in workerd.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

// The build before the report (the base of track B3): its proto.js and shape.js, as a member still running it has them.
async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', '3568ccc:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { shape: await import(at('shape.js')) };
}

// The team's records for the pure cases: three policies (one expired), a kit linked to one, items of every sort.
const DB = {
  profile: { currency: '£' },
  insurance: [
    { id: 'p-eq', type: 'Equipment', provider: 'Acme Cover', policy: 'EQ-1', cover: 5000, renewal: '2099-01-01' },
    { id: 'p-dr', type: 'Drone', provider: 'Sky Ins', cover: 100, renewal: '2099-01-01' },
    { id: 'p-old', type: 'Equipment', provider: 'Gone Ltd', cover: 9999, renewal: '2020-01-01' },
  ],
  kits: [{ id: 'k1', name: 'Interview kit', gear: ['g-mic', 'g-cam'], gearQty: { 'g-mic': 2 }, policy: 'p-eq' }],
  gear: [
    { id: 'g-cam', name: 'FX6', category: 'cameras', serial: 'S1', purchased: '2024-03-01', price: 4000, value: 3500, policy: 'p-eq', condition: 'ok', out: { id: 'o1', to: 'm-bea', at: 1, due: '2030-01-02' } },
    { id: 'g-mic', name: 'Lav', category: 'Audio', serial: '=HYPERLINK("x")', purchased: '2025-06-01', price: 200, value: 150, qty: 2, condition: 'repair' },
    { id: 'g-dr', name: 'Mavic', category: 'Drone', purchased: '2023-01-01', price: 1500, value: 1200, policy: 'p-dr', condition: 'retired' },
    { id: 'g-light', name: 'Panel', category: 'Lighting', value: 300, policy: 'p-old', condition: 'weird', out: { to: 7 } },
    { id: 'g-stand', name: 'Stand', category: 'Grip', value: '', policy: 'p-nowhere' },
  ],
};

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    const loaded = []; a.page.on('request', r => loaded.push(new URL(r.url()).pathname));
    await B.startTeam(org, a, 'ada.assets@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.assets@example.com', ['bookings', 'gear', 'insurance']);

    /* ---- the report, worked out ---- */
    const R = await b.page.evaluate(async db => { // (on the member's device: the admin's has fetched nothing of the reports yet)
      const A = await import('./js/org/asset-report.js');
      const all = A.assets(db, { today: '2026-12-11', money: true, nameOf: m => (m === 'm-bea' ? 'Bea' : '') });
      const no = A.assets(db, { today: '2026-12-11', money: false });
      return {
        rows: all.rows.map(r => [r.id, r.category, r.condition, r.holder, r.covered, r.via, r.expired, r.total, r.paid]),
        byCategory: all.byCategory, byPolicy: all.byPolicy, uncovered: all.uncovered, total: all.total,
        bought: A.assets(db, { from: '2024-01-01', to: '2024-12-31', today: '2026-12-11' }).rows.map(r => r.id),
        since: A.assets(db, { from: '2025-01-01', today: '2026-12-11' }).rows.map(r => r.id),
        repair: A.assets(db, { condition: 'repair', today: '2026-12-11' }).rows.map(r => r.id),
        ok: A.assets(db, { condition: 'ok', today: '2026-12-11' }).rows.map(r => r.id).sort(),
        noRows: no.rows.map(r => ['price', 'value', 'total', 'paid'].filter(k => k in r)).flat(), noTot: Object.keys(no.total), noPol: no.byPolicy.map(p => Object.keys(p)).flat(),
        csv: A.assetCsv(all, '£'), csvNo: A.assetCsv(no, ''),
        part: (() => { // a kit covers only the units it holds: 2 of 4 lights; a kit that names no quantity holds 1
          const d = { insurance: [{ id: 'p', type: 'Equipment', cover: 1000, renewal: '2099-01-01' }], kits: [{ id: 'k', name: 'Two', gear: ['l'], gearQty: { l: 2 }, policy: 'p' }, { id: 'k2', name: 'Old', gear: ['m'], policy: 'p' }, { id: 'k3', name: 'Too many', gear: ['c'], gearQty: { c: 9 }, policy: 'p' }],
            gear: [{ id: 'l', name: 'Light', qty: 4, value: 100 }, { id: 'm', name: 'Mic', qty: 3, value: 10 }, { id: 'c', name: 'Cable', qty: 2, value: 5 }] };
          const r = A.assets(d, { today: '2026-12-11', money: true });
          return { rows: r.rows.map(x => [x.id, x.units, x.covered, x.total]), pol: r.byPolicy.map(x => [x.id, x.items, x.value]), un: [r.uncovered.items, r.uncovered.value, r.uncovered.ids.sort().join()], tot: [r.total.items, r.total.value], csv: A.assetCsv(r, '') };
        })(),
      };
    }, DB);
    const row = id => R.rows.find(r => r[0] === id) || [];
    ok('every item is listed, filed by the Equipment page\'s categories (a plural or other capitals read as the page\'s own)', R.rows.length === 5 && row('g-cam')[1] === 'Camera', R.rows);
    ok('an item linked to a live policy is covered by it; one in a linked kit is covered with the kit', row('g-cam')[4] === true && row('g-cam')[5] === 'item' && row('g-mic')[4] === true && row('g-mic')[5] === 'kit', R.rows);
    ok('an item whose policy has expired is not covered, and says so; a link to a policy that is gone is no cover', row('g-light')[4] === false && row('g-light')[6] === true && row('g-stand')[4] === false && row('g-stand')[5] === '', R.rows);
    ok('the condition is the maintenance log\'s field, read defensively (absent or unknown: OK)', row('g-mic')[2] === 'repair' && row('g-dr')[2] === 'retired' && row('g-light')[2] === 'ok' && row('g-stand')[2] === 'ok', R.rows);
    ok('who has it is the check-out\'s field, by the member\'s name; a broken one reads as nobody', row('g-cam')[3] === 'Bea' && row('g-light')[3] === '' && row('g-mic')[3] === '', R.rows);
    ok('values count each unit: 2 lavs at 150 are 300 to replace, 400 paid', row('g-mic')[7] === 300 && row('g-mic')[8] === 400, R.rows);
    const pol = id => R.byPolicy.find(p => p.id === id) || {};
    ok('totals by policy: the equipment policy holds the camera and the kit\'s lavs (3 items, 3,800); its cover is enough', pol('p-eq').items === 3 && pol('p-eq').value === 3800 && pol('p-eq').short === false && !R.byPolicy.some(p => p.id === 'p-old'), R.byPolicy);
    ok('…a policy whose sum insured is below its items\' value is marked short', pol('p-dr').value === 1200 && pol('p-dr').cover === 100 && pol('p-dr').short === true, R.byPolicy);
    ok('the items no live policy covers are counted with their value', R.uncovered.items === 2 && R.uncovered.value === 300 && R.uncovered.ids.sort().join() === 'g-light,g-stand' && R.total.items === 6 && R.total.value === 5300, R.uncovered);
    ok('a kit covers only the units it holds: 2 of 4 lights, 1 of 3 mics (no quantity named), both cables (never more than owned)', JSON.stringify(R.part.rows) === JSON.stringify([['c', 2, true, 10], ['l', 2, false, 400], ['m', 1, false, 30]]) && JSON.stringify(R.part.pol) === JSON.stringify([['p', 5, 220]]), R.part);
    ok('…the units outside the kit are counted as not covered, and the CSV says partly', R.part.un.join('|') === '4|220|l,m' && R.part.tot.join() === '9,440' && /,Partly: 2 of 4$/m.test(R.part.csv.replace(/\r/g, '')), [R.part.un, R.part.tot, R.part.csv]);
    ok('totals by category', JSON.stringify(R.byCategory.find(c => c.category === 'Audio')) === JSON.stringify({ category: 'Audio', items: 2, value: 300, paid: 400 }) && R.byCategory.length === 5, R.byCategory);
    ok('filtered by the day bought (an item with no day is left out while a date is set)', R.bought.join() === 'g-cam' && R.since.join() === 'g-mic', [R.bought, R.since]);
    ok('filtered by condition', R.repair.join() === 'g-mic' && R.ok.join() === 'g-cam,g-light,g-stand', [R.repair, R.ok]);
    ok('without Money there is no figure at all: no price, value or total in a row, a total or a policy', R.noRows.length === 0 && R.noTot.join() === 'items' && !R.noPol.some(k => /value|cover|short|paid/.test(k)), [R.noRows, R.noTot, R.noPol]);
    const lines = R.csv.replace(/^﻿/, '').split('\r\n');
    ok('the CSV: a heading, one line per item, then the totals by category and by policy', /^Item,Category,Serial number,Bought,Quantity,Paid each \(£\),Replacement value each \(£\),Replacement value \(£\),Condition,Who has it,Due back,Insurance policy,Covered$/.test(lines[0]) && lines.includes('By category,Items,Paid (£),Replacement value (£)') && lines.some(l => /^Not covered,2,300,$/.test(l)) && lines.some(l => /^Total,6,5300,$/.test(l)), lines.slice(0, 3).concat(lines.slice(-6)));
    ok('…a serial that a spreadsheet would run as a formula is saved as text', lines.some(l => l.includes('"\'=HYPERLINK(""x"")"')), lines.filter(l => /HYPER/.test(l)));
    ok('…and without Money it has no money column', !/Paid|value|Sum insured/i.test(R.csvNo.split('\r\n')[0]) && R.csvNo.includes('Not covered,2'), R.csvNo.split('\r\n')[0]);

    /* ---- the day is the device's own: 7 pm in Los Angeles on a policy's renewal day is already tomorrow in UTC ---- */
    {
      const ctx = await browser.newContext({ timezoneId: 'America/Los_Angeles' }), page = await ctx.newPage();
      await page.clock.setFixedTime(new Date('2026-12-11T19:00:00-08:00'));
      await page.goto(process.env.VDEX_URL || 'http://localhost:8123/');
      const Z = await page.evaluate(async () => {
        const A = await import('./js/org/asset-report.js'), store = await import('./js/store.js');
        const db = { insurance: [{ id: 'p', type: 'Equipment', renewal: '2026-12-11' }], kits: [], gear: [{ id: 'g', name: 'Cam', policy: 'p' }] };
        const pure = A.assets(db).rows[0];
        store.db.insurance.push(...db.insurance); store.db.gear.push(...db.gear);
        A.open({ can: () => true, members: () => [], name: 'T', gate: () => true });
        const tr = document.querySelector('.org-rep tr[data-id="g"]');
        return { pure: [pure.covered, pure.expired], sheet: tr ? tr.className : 'none' };
      });
      await ctx.close();
      ok('on a policy\'s renewal day it still covers, by the device\'s own date (not UTC\'s, a day ahead in the evening in the Americas)', Z.pure.join() === 'true,false' && Z.sheet === '', Z);
    }

    /* ---- who may see it ---- */
    const who = await b.page.evaluate(async () => {
      const r = await import('./js/org/reports.js');
      const T = (role, pages) => ({ me: { role }, can: w => (w === 'admin' ? role === 'admin' : pages.includes(w)) });
      return [T('admin', ['gear', 'insurance', 'money']), T('admin', ['gear']), T('member', ['gear', 'insurance', 'money']), T('freelancer', ['gear', 'insurance']), T('guest', ['gear', 'insurance'])].map(r.mayAssets);
    });
    ok('only the admin, on a device holding Equipment and Insurance; never a member, freelancer or guest', who.join() === 'true,false,false,false,false', who);

    /* ---- on the Team page, lazy ---- */
    ok('nothing of the reports is fetched before the Team page opens', !loaded.some(p => /\/js\/org\/(reports|asset-report)\.js$/.test(p)), loaded.filter(p => /report/.test(p)));
    await a.page.evaluate(async () => {
      O.store.update(d => {
        d.insurance.push({ id: 'p1', type: 'Equipment', provider: 'TEAM-SECRET Insurer', cover: 1000, renewal: '2099-01-01' });
        d.gear.push({ id: 'ga', name: 'TEAM-SECRET Camera', category: 'Camera', serial: 'SER-1', value: 2500, price: 3100, purchased: '2025-01-05' }, { id: 'gb', name: 'Tripod', category: 'Support', value: 200 });
        d.kits.push({ id: 'kk', name: 'Tripod kit', gear: ['gb'] });
      });
      await O.settle(); await O.stub('reports'); // (the card as the Team page draws it: js/pages/team.js reportSlot)
    });
    await a.page.waitForSelector('[data-report="assets"]', { timeout: 15000 });
    const TP = fs.readFileSync(path.join(ROOT, 'js/pages/team.js'), 'utf8');
    ok('the Team page fetches the Reports card by import(), not for a freelancer or guest, and not the report until it is opened', /\['reports', 'Reports', \(\) => inside\(\) && [^\n]*\(\) => reportSlot\(T, offs\)\]/.test(TP) && /import\('\.\.\/org\/reports\.js'\)\.then\(r => \{ offs\.push\(r\.card\(el, T\)\); \}\)/.test(TP) && !/^import .*reports/m.test(TP) && !loaded.some(p => /asset-report\.js$/.test(p)) && loaded.some(p => /\/js\/org\/reports\.js$/.test(p)), loaded.filter(p => /report/.test(p)));
    await a.page.click('[data-report="assets"]');
    await a.page.waitForSelector('.org-rep tr[data-id="ga"]', { timeout: 15000 });
    const shown = await a.page.evaluate(() => ({ text: document.querySelector('.org-rep').innerText, flagged: [...document.querySelectorAll('.org-rep-uncovered[data-id]')].map(r => r.dataset.id).sort(), warn: (document.querySelector('[data-uncovered]') || {}).textContent || '', paid: (document.querySelector('input[data-paid="ga"]') || {}).value }));
    ok('the admin\'s sheet lists the items with serial and figures, and marks both uncovered ones', /SER-1/.test(shown.text) && shown.paid === '3100' && /2,?500/.test(shown.text) && shown.flagged.join() === 'ga,gb' && /2 items are not covered/.test(shown.warn), shown);

    // links: an item, and a kit
    await a.page.selectOption('select[data-link="gear:ga"]', 'p1');
    await a.page.selectOption('select[data-link="kits:kk"]', 'p1');
    const linked = await a.page.evaluate(async () => { await O.settle(); await new Promise(r => setTimeout(r, 200)); return { ga: O.store.db.gear.find(g => g.id === 'ga').policy, kk: O.store.db.kits.find(k => k.id === 'kk').policy, flagged: [...document.querySelectorAll('.org-rep-uncovered[data-id]')].length, left: O.team.pending().n }; });
    ok('linking an item and a kit to a policy writes their records and the sheet shows both covered', linked.ga === 'p1' && linked.kk === 'p1' && linked.flagged === 0 && linked.left === 0, linked);
    ok('the server never saw a policy, a name or a price in plain', sent.length > 0 && !sent.some(s => /TEAM-SECRET|"price"|"policy":"p1"|SER-1/.test(s)), sent.filter(s => /SECRET|price/.test(s)).slice(0, 1));

    // print
    const printed = await a.page.evaluate(async () => { let n = 0; const was = window.print; window.print = () => { n++; }; document.querySelector('[data-rep="print"]').click(); await new Promise(r => setTimeout(r, 400)); const root = document.getElementById('print-root'); const out = { n, text: root ? root.innerText : '' }; window.print = was; window.dispatchEvent(new Event('afterprint')); return out; });
    ok('Print opens the print dialog with the report as paper', printed.n === 1 && /Insurance and assets/.test(printed.text) && /TEAM-SECRET Camera/.test(printed.text) && /TEAM-SECRET Insurer/.test(printed.text), printed);

    // what was paid is typed in the report's Paid column (the admin's, on a device holding Money)
    const sentBefore = sent.length;
    await a.page.fill('input[data-paid="gb"]', '180.5'); await a.page.dispatchEvent('input[data-paid="gb"]', 'change');
    const paid = await a.page.evaluate(async () => {
      await O.settle(); await new Promise(r => setTimeout(r, 200));
      const A = await import('./js/org/asset-report.js'), T = O.team, noMoney = { ...T, can: w => w !== 'money' && T.can(w), gate: () => T.gate() };
      return { gb: O.store.db.gear.find(g => g.id === 'gb').price, noMoney: A.setPrice(noMoney, 'gb', '1'), bad: A.setPrice(T, 'gb', '-5'), after: O.store.db.gear.find(g => g.id === 'gb').price, shown: document.querySelector('input[data-paid="gb"]').value, left: O.team.pending().n };
    });
    ok('the admin types what one was paid in the report\'s Paid column and the item keeps it; never without Money, nor a negative', paid.gb === 180.5 && paid.noMoney === false && paid.bad === false && paid.after === 180.5 && paid.shown === '180.5' && paid.left === 0, paid);
    ok('…sealed: the server never saw it in plain', sent.length > sentBefore && !sent.slice(sentBefore).some(s => /"price"|180\.5|Tripod/.test(s)), sent.slice(sentBefore).filter(s => /price|180/.test(s)).slice(0, 1));
    const imp = await a.page.evaluate(async () => {
      const C = await import('./js/gear-columns.js'), I = await import('./js/gear-import.js');
      const head = ['Item', 'Replacement value', 'Purchase price'], body = [{ n: 2, cells: ['TEAM-SECRET Mixer', '£3,500', '£4,000'] }];
      const cols = C.guessColumns({ head, body, width: 3 }), lone = C.guessColumns({ head: ['Item', 'Purchase price'], body: [{ n: 2, cells: ['X', '£10'] }], width: 2 });
      const built = C.buildItems({ head, body, width: 3 }, cols);
      I.applyGearImport(I.planGearImport(built.items)); await O.settle();
      const g = O.store.db.gear.find(x => x.name === 'TEAM-SECRET Mixer') || {};
      return { cols, lone, item: built.items[0], stored: [g.value, g.price], target: C.TARGETS.some(([k]) => k === 'price') };
    });
    ok('an imported list\'s purchase-price column beside a replacement value fills what was paid (alone it is still the value)', imp.cols.join() === 'name,value,price' && imp.lone.join() === 'name,value' && imp.item.price === 4000 && imp.stored.join() === '3500,4000' && imp.target, imp);

    // the member's device: reads the links; no report offered
    const mem = await b.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); const g = O.store.db.gear.find(x => x.id === 'ga'); return g && g.policy === 'p1'; }, 15000);
      const box = document.createElement('div'); document.body.append(box); const r = await import('./js/org/reports.js'); r.card(box, O.team);
      const out = { policy: (O.store.db.gear.find(x => x.id === 'ga') || {}).policy, kit: (O.store.db.kits.find(x => x.id === 'kk') || {}).policy, buttons: [...box.querySelectorAll('[data-report]')].map(x => x.dataset.report), refused: O.team.refusals ? O.team.refusals().length : 0 };
      box.remove(); const A = await import('./js/org/asset-report.js'); out.opened = A.open(O.team); out.link = A.link(O.team, 'gear', 'gb', 'p1'); return out;
    });
    ok('a member\'s device reads the linked item and kit, and is offered no asset report (opening it is refused, as is a link)', mem.policy === 'p1' && mem.kit === 'p1' && !mem.buttons.includes('assets') && mem.opened === null && mem.link === false, mem);

    /* ---- an older Vdex, and the shape ---- */
    const old = await older();
    const gearNew = { id: 'g1', name: 'Cam', price: 3100, policy: 'p1', value: 2500 }, kitNew = { id: 'k1', name: 'Kit', gear: ['g1'], policy: 'p1' };
    ok('an older Vdex takes an item with its price and policy, and a kit with its policy, as they are', old.shape.check('gear', gearNew).ok && old.shape.check('kit', kitNew).ok && old.shape.check('gear', gearNew).body.policy === 'p1', [old.shape.check('gear', gearNew), old.shape.check('kit', kitNew)]);
    const now = await a.page.evaluate(async () => { const S = await import('./js/org/shape.js'); return [S.check('gear', { id: 'g', price: 10, policy: 'p1' }).ok, S.check('gear', { id: 'g', policy: 5 }).ok, S.check('gear', { id: 'g', price: {} }).ok, S.check('kit', { id: 'k', policy: ['x'] }).ok, S.check('gear', { id: 'g', policy: null }).ok]; });
    ok('this build checks them: a price is a number, a policy an id', now.join() === 'true,false,false,false,true', now);
    ok('no page error on either device', !a.errors.length && !b.errors.length, [a.errors, b.errors]);
    void bmid;
  } catch (e) {
    ok('the spec ran to its end', false, e.stack || String(e));
  } finally { await browser.close(); if (org) await org.stop(); }
})();
