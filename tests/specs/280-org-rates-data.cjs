// Vdex for Organisations, rate cards as data (B4c, idea 7; docs/organisations-design.md §15.16): a rate card is a record of
// its own kind (`rcard:<id>`) under the Money key, written only by an admin's device; an older Vdex refuses a kind it does
// not know, so no card is written until every admin's and member's device of the team says it reads them (PLAN_READS).
// One card is the default (the later mark stands where two admins marked one offline); a card that names a client prices
// that client's bookings. A booking's suggested quote lines take the card's rates. Real devices against the Worker.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', 'b32c0c0:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
}
const card = (o = {}) => ({ id: 'rc1', name: 'Standard', currency: 'GBP', tax: 20, taxLabel: 'VAT', isDefault: true, defAt: 5, clients: [], rows: [{ id: 'r1', what: 'role', ref: 'Camera operator', day: 650, half: 375, hour: 80, ot: 95 }, { id: 'r2', what: 'cat', ref: 'Lighting', day: 120, kit: 40 }, { id: 'r3', what: 'gear', ref: 'g1', day: 300 }], updatedAt: 9, ...o });

async function pure() {
  const proto = await import(path.join(ROOT, 'js/org/proto.js')), shape = await import(path.join(ROOT, 'js/org/shape.js')), R = await import(path.join(ROOT, 'js/org/rates.js'));
  ok('a rate card is a kind of its own under the Money key, listed as the team\'s rate cards, written by admins only', proto.KINDS.rcard === 'money' && proto.LIST_KIND.rateCards === 'rcard' && proto.ADMIN_KINDS.includes('rcard') && proto.mayWriteKind('admin', 'rcard') && !proto.mayWriteKind('member', 'rcard') && !proto.mayWriteKind('freelancer', 'rcard') && !proto.mayWriteKind('guest', 'rcard'));
  ok('…written only once every device reads it: PLAN_READS comes after GEAR_READS', proto.PLAN_READS === proto.GEAR_READS + 1);
  ok('…and nobody without Money holds its key: a freelancer and a guest never do', !proto.scopesFor('member', ['bookings']).includes('money') && !proto.scopesFor('freelancer', [], true).includes('money') && !proto.scopesFor('guest', ['bookings', 'money']).includes('money'));
  const good = card(), r = shape.check('rcard', good);
  ok('a good card passes its shape, unchanged', r.ok && JSON.stringify(r.body) === JSON.stringify(good), r);
  const bad = { 'no name': { id: 'c' }, 'a blank name': { id: 'c', name: ' ' }, 'a row that prices nothing known': { id: 'c', name: 'C', rows: [{ id: 'a', what: 'van' }] }, 'rows without ids': { id: 'c', name: 'C', rows: [{ what: 'role', ref: 'x' }] }, 'a rate that is a list': { id: 'c', name: 'C', rows: [{ id: 'a', what: 'role', ref: 'x', day: [1] }] }, 'clients that are not names': { id: 'c', name: 'C', clients: [{}] }, 'a name too long': { id: 'c', name: 'x'.repeat(81) } };
  const let_ = Object.keys(bad).filter(k => shape.check('rcard', bad[k]).ok);
  ok('a card that would break a page is refused', !let_.length, let_);
  const old = await older();
  ok('an older Vdex refuses a rate card (a kind it does not know): so none may be written before every device reads them', old.shape.check('rcard', good).ok === false && old.shape.check('rcard', good).why === 'kind');
  ok('…and lets the billing settings\' new numbering fields through (the billing record checks only its time)', old.shape.check('billing', { invoicePrefix: 'INV-', numYear: true, numPad: 5, updatedAt: 1 }).ok);

  // which card prices what
  const db = { rateCards: [card(), card({ id: 'rc2', name: 'Harbour Co', isDefault: false, clients: ['Harbour Co'], rows: [{ id: 'h', what: 'role', ref: 'camera operator', day: 500 }] }), card({ id: 'rc3', name: 'Older default', defAt: 2 })], crew: [{ id: 'c1', name: 'Sam', role: 'Camera operator' }], gear: [{ id: 'g1', name: 'FX6', category: 'Cameras' }, { id: 'g2', name: 'Panel', category: 'Lighting' }, { id: 'g3', name: 'Tripod', category: 'Grip' }] };
  ok('the default is the card marked default last (two marked offline: the later mark stands)', R.defaultCard(db).id === 'rc1' && R.defaultCard({ rateCards: [card({ defAt: 1 }), card({ id: 'rc9', defAt: 7 })] }).id === 'rc9');
  ok('a card that names the booking\'s client prices it (whatever its capitals and spaces); any other client gets the default', R.cardFor(db, ' harbour co').id === 'rc2' && R.cardFor(db, 'Someone else').id === 'rc1' && R.cardFor(db, '').id === 'rc1' && R.cardFor({}, 'x') === null);
  ok('an item is priced by its own row before its category\'s; a person by their role', R.rowFor(good, { gearId: 'g1', category: 'Lighting' }).id === 'r3' && R.rowFor(good, { gearId: 'g2', category: 'lighting' }).id === 'r2' && R.rowFor(good, { role: 'camera operator' }).id === 'r1' && R.rowFor(good, { role: 'Sound' }) === null);
  const b = { id: 'b1', client: 'Someone', crew: ['c1'], gear: ['g1', 'g2', 'g3'], gearQty: { g2: 2 }, hires: [{ id: 'h1', name: 'Jo', role: 'Camera operator' }] };
  const lines = [{ id: 'a', src: 'shoot', desc: 'Shoot days', qty: 2, unit: 'day', price: 900 }, { id: 'b', src: 'crew:c1', desc: 'Crew: Sam', qty: 2, unit: 'day', price: 400 }, { id: 'c', src: 'person:h1', desc: 'Crew: Jo', qty: 2, unit: 'day', price: '' }, { id: 'd', src: 'kit', desc: 'Equipment package', qty: 2, unit: 'day', price: 250 }];
  const out = R.priceLines(db, b, lines, 2), by = s => out.find(l => l.src === s);
  ok('a booking\'s suggested lines take the card\'s rates: the crew member\'s and the hired person\'s role', by('crew:c1').price === 650 && by('person:h1').price === 650 && by('shoot').price === 900, out);
  ok('…its gear priced item by item (own row, then category; the quantity counted; the kit fee once), in place of the package', by('rg:g1').price === 300 && by('rg:g1').qty === 2 && by('rg:g2').qty === 4 && by('rg:g2').price === 120 && by('rk:g2').price === 40 && by('rk:g2').qty === 2 && !by('rg:g3') && !by('kit'), out);
  ok('…and for the client a card names, that card\'s rates', R.priceLines(db, { ...b, client: 'Harbour Co', gear: [] }, lines, 2).find(l => l.src === 'crew:c1').price === 500);
  ok('with no card, the lines are as they were', R.priceLines({ rateCards: [] }, b, lines, 2) === lines);
  ok('a hired person\'s row is offered the card\'s rate for their role', JSON.stringify(R.hireRate(db, b, 'Camera operator')) === '{"rate":650,"rateUnit":"day"}' && R.hireRate(db, b, 'Grip') === null);
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const names = d => d.page.evaluate(() => (O.store.db.rateCards || []).map(c => c.name + ':' + (c.isDefault ? 'd' : '')).sort().join());

(async () => {
  try { await pure(); } catch (err) { console.log('FAIL the data checks crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.rates@example.com');
    await B.joinTeam(org, a, b, 'bea.rates@example.com', ['bookings', 'money']);
    await B.joinTeam(org, a, c, 'cy.rates@example.com', ['bookings', 'crew']);
    const ready = await a.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady && [...O.team._.devs.values()].map(d => d.reads); }, 15000));
    ok('every device says it reads rate cards (reads 5, PLAN_READS): the team is ready for them', Array.isArray(ready) && ready.length === 3 && ready.every(r => r >= 5), ready);   // (PLAN_READS; this build says VALUE_READS, 6, which is above it)

    await a.page.evaluate(async () => { O.store.update(d => { d.rateCards.push({ id: 'rc1', name: 'TEAM-SECRET Standard', currency: 'GBP', tax: 20, isDefault: true, defAt: Date.now(), clients: [], rows: [{ id: 'r1', what: 'role', ref: 'Camera operator', day: 650 }], updatedAt: Date.now() }); }); await O.settle(); });
    const onA = await a.page.evaluate(() => { const x = O.team._, r = x.rows.get(x.ridKey.get('rcard:rc1')); return { left: O.team.pending().n, row: r && r.ok ? r.body.name : null, scope: r && r.s }; });
    ok('the admin makes a rate card: it goes to the team as a record of the Money key', onA.left === 0 && onA.row === 'TEAM-SECRET Standard' && onA.scope === 'money', onA);
    ok('…sealed: the server never saw its name or rates', sent.length > 0 && !sent.some(s => /TEAM-SECRET|Camera operator/.test(s)));
    const onB = await until(async () => { await pull(b); const n = await names(b); return n ? n : null; });
    ok('a member with Money reads it', onB === 'TEAM-SECRET Standard:d', onB);
    await pull(c);
    ok('a member without Money holds none of it (no key)', (await c.page.evaluate(() => (O.store.db.rateCards || []).length)) === 0);
    const tried = await b.page.evaluate(async () => { O.store.update(d => { d.rateCards[0].name = 'changed by a member'; d.rateCards.push({ id: 'rc8', name: 'member card', updatedAt: Date.now() }); }); await O.settle(); await new Promise(r => setTimeout(r, 300)); return { left: O.team.pending().n, names: O.store.db.rateCards.map(c => c.name).sort().join(), rows: [...O.team._.ridKey.keys()].filter(k => k.startsWith('rcard:')).join() }; });
    ok('a member with Money cannot change or add a card: the list is put back as the team holds it, and nothing is sent', tried.left === 0 && tried.names === 'TEAM-SECRET Standard' && tried.rows === 'rcard:rc1', tried);

    /* ---- not before every device reads them ---- */
    const held = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 4;
      const ready = O.team.plansReady;
      O.store.update(db => { db.rateCards.push({ id: 'rc3', name: 'Too early', updatedAt: Date.now() }); db.rateCards[0].notes = 'too early'; });
      await O.settle(); await new Promise(r => setTimeout(r, 300));
      const out = { ready, left: O.team.pending().n, rows: [...x.ridKey.keys()].filter(k => k.startsWith('rcard:')).sort().join(), shown: O.store.db.rateCards.map(p => p.id).sort().join(), notes: O.store.db.rateCards[0].notes || '' };
      d.reads = was; return out;
    });
    ok('while one device of the team is on an older Vdex, the team is not ready for rate cards, and nothing of one is written', held.ready === false && held.left === 0 && held.rows === 'rcard:rc1' && held.shown === 'rc1' && held.notes === '', held);

    /* ---- the admin moves the default while offline ---- */
    await a.page.evaluate(async () => { O.store.update(d => { d.rateCards.push({ id: 'rc2', name: 'Weddings', isDefault: false, clients: ['Harbour Co'], rows: [], updatedAt: Date.now() }); }); await O.settle(); });
    await a.ctx.setOffline(true);
    await a.page.evaluate(() => O.store.update(d => { const t = Date.now(); for (const k of d.rateCards) { k.isDefault = k.id === 'rc2'; if (k.id === 'rc2') k.defAt = t; k.updatedAt = t; } }));
    await a.ctx.setOffline(false);
    await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.settle(O.team, 3000)) === 0; }, 20000); });
    const after = await until(async () => { await pull(b); const n = await names(b); return n === 'TEAM-SECRET Standard:,Weddings:d' ? n : null; });
    ok('the default moved offline reaches the others once the admin is back', !!after, after);
    const def = await b.page.evaluate(async () => { const R = await import('./js/org/rates.js'); return [R.defaultCard(O.store.db).name, R.cardFor(O.store.db, 'harbour co').name]; });
    ok('…and every device agrees which card is the default', def[0] === 'Weddings' && def[1] === 'Weddings', def);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
