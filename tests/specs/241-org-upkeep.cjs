// Vdex for Organisations, the maintenance and damage log (B3, idea 15; js/org/upkeep.js). Each item of a team's
// equipment keeps a log of services, repairs and damage (who, when, on which booking, a photo), a condition (in use, in
// repair, retired) that anyone who may write Equipment sets, and service reminders (a date, every N days, every N
// uses), shown on the Equipment page and to the admins. Report damage, from the item or from a booking's gear list,
// puts it in repair with a note and a photo (made smaller, sealed, sent in a chat). An entry's cost is money: it goes
// to the item's money part under the Money key (gmoney:), only once every device reads it. Real devices against the
// organisation Worker in workerd.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// The build before the log: its proto.js and shape.js, as a team member still running it has them.
async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', '3568ccc:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
}
// A photo the page makes (a canvas), put into a file box.
const photoInto = sel => new Promise(res => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#fff'; g.fillRect(100, 100, 200, 120); c.toBlob(b => { const dt = new DataTransfer(); dt.items.add(new File([b], 'crack.png', { type: 'image/png' })); const el = document.querySelector(sel); el.files = dt.files; res(el.files.length); }, 'image/png'); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.upkeep@example.com');
    const bMid = await B.joinTeam(org, a, b, 'bea.upkeep@example.com', ['bookings', 'gear']);
    const cMid = await B.joinTeam(org, a, c, 'cy.upkeep@example.com', ['bookings', 'gear', 'money']);
    for (const d of [a, b, c]) await d.page.evaluate(async () => { O.U = await import('./js/org/upkeep.js'); await O.settle(); });
    const D = { past1: day(-20), past2: day(-10), past3: day(-5), soon: day(5), ahead: day(10) };
    await a.page.evaluate(async D => {
      const T = Date.now(), up = O.store.upsert;
      up('gear', { id: 'g1', name: 'TEAM-SECRET Lens', qty: 1, value: 2000, updatedAt: T });
      up('gear', { id: 'g2', name: 'Gimbal', qty: 1, serviceUses: 2, log: [{ id: 'l0', date: D.past1, kind: 'service', note: 'clean' }], updatedAt: T });
      up('gear', { id: 'g3', name: 'Monitor', qty: 1, serviceDays: 30, serviceEvery: 6, purchased: '2020-01-01', updatedAt: T });
      up('gear', { id: 'g4', name: 'Slider', qty: 1, serviceDue: D.soon, updatedAt: T });
      up('bookings', { id: 'b1', title: 'Past shoot one', date: D.past2, gear: ['g2'], updatedAt: T });
      up('bookings', { id: 'b2', title: 'Past shoot two', date: D.past3, gear: ['g2', 'g1'], updatedAt: T });
      up('bookings', { id: 'b3', title: 'Cancelled', date: D.past3, status: 'Cancelled', gear: ['g2'], updatedAt: T });
      up('bookings', { id: 'b4', title: 'Next shoot', date: D.ahead, gear: ['g1'], updatedAt: T });
      await O.settle();
    }, D);
    const pulled = d => d.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.store.db.gear.length === 4 && O.store.db.bookings.length === 4; }));
    await pulled(b); await pulled(c);

    /* ---- every device reads an item's money part: costs may be kept ---- */
    const ready = await a.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); return O.team.gearReady && [...O.team._.devs.values()].map(d => d.reads); }, 15000));
    ok('every device says it reads an item\'s money part (reads 4, GEAR_READS; or more: 5 since B4\'s planning kinds): the team is ready for costs', Array.isArray(ready) && ready.length === 3 && ready.every(r => r >= 4), ready);

    /* ---- a cost is money ---- */
    const e1 = await c.page.evaluate(async () => { const e = await O.U.addEntry(O.team, O.store.byId('gear', 'g1'), { kind: 'repair', note: 'TEAM-SECRET new mount', cost: 120 }); await O.settle(); return { id: e.id, cost: e.cost, money: O.U.mayCost(O.team), by: e.by === O.team.me.mid }; });
    ok('a member with Money logs a repair with its cost, as theirs', e1.cost === 120 && e1.money && e1.by, e1);
    const onA = await a.page.evaluate(async id => { await O.wait(async () => { await O.sync.pull(O.team); const g = O.store.byId('gear', 'g1'); return g && (g.log || []).some(e => e.id === id); });
      const x = O.team._, row = k => { const r = x.rows.get(x.ridKey.get(k)); return r && r.body; };
      return { core: JSON.stringify(row('gear:g1')), money: row('gmoney:g1'), shown: O.store.byId('gear', 'g1').log.find(e => e.id === id) };
    }, e1.id);
    ok('the item\'s record holds the entry without its cost; its money part (gmoney:) holds the cost', /new mount/.test(onA.core) && !/"cost"/.test(onA.core) && onA.money && onA.money.rows.log[e1.id].cost === 120, onA);
    ok('…and an admin sees the entry whole', onA.shown && onA.shown.cost === 120 && onA.shown.kind === 'repair', onA.shown);
    const onB = await b.page.evaluate(async id => { await O.wait(async () => { await O.sync.pull(O.team); const g = O.store.byId('gear', 'g1'); return g && (g.log || []).some(e => e.id === id); });
      const x = O.team._, e = O.store.byId('gear', 'g1').log.find(z => z.id === id), held = [...x.ridKey.keys()].filter(k => /^gmoney:/.test(k));
      const m = O.team._, rk = [...m.rows.values()].filter(r => r.s === 'money').length;
      return { e, held, money: O.U.mayCost(O.team), moneyRows: rk };
    }, e1.id);
    ok('a member without Money gets the entry with no cost, holds no money part, and is asked no cost', onB.e && onB.e.cost === undefined && onB.held.length === 0 && onB.money === false, onB);

    /* ---- the condition ---- */
    await b.page.evaluate(async () => { O.U.setCondition(O.team, O.store.byId('gear', 'g3'), 'retired', 'TEAM-SECRET screen dead'); await O.settle(); });
    const cond = await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.store.byId('gear', 'g3').condition === 'retired'; }); const g = O.store.byId('gear', 'g3'); return { c: g.condition, note: g.conditionNote, by: g.conditionBy, at: g.conditionAt > 0 }; });
    ok('a member who may write Equipment sets an item\'s condition (retired), with why and as who', cond.c === 'retired' && /screen dead/.test(cond.note) && cond.by === bMid && cond.at, cond);
    const noWrite = await b.page.evaluate(() => { const f = Object.create(O.team); Object.defineProperty(f, 'me', { value: { ...O.team.me, role: 'guest' } }); return { guest: O.U.mayWrite(f), member: O.U.mayWrite(O.team) }; });
    ok('…a guest may not (view only); a member with Equipment may', noWrite.guest === false && noWrite.member === true, noWrite);

    /* ---- reminders ---- */
    const rem = await a.page.evaluate(() => { const r = id => O.U.reminders(O.store.byId('gear', id), O.store.db.bookings).map(x => x.level + ': ' + x.text); return { g2: r('g2'), g3: r('g3'), g4: r('g4'), g1: r('g1'), uses: O.U.uses(O.store.byId('gear', 'g2'), O.store.db.bookings) }; });
    ok('every N uses: bookings with the item that are over since its last service, cancelled ones not counted (2 of every 2: due)', rem.uses === 2 && rem.g2.some(t => /^due: Service due: used 2 times/.test(t)), rem);
    const archived = await a.page.evaluate(D => { const g = O.store.byId('gear', 'g2'), bx = { id: 'bx', title: 'Archived shoot', date: D.past3, status: 'Archived', gear: ['g2'] }; return { uses: O.U.uses(g, [...O.store.db.bookings, bx]), due: O.U.reminders({ ...g, serviceUses: 3 }, [...O.store.db.bookings, bx]).map(x => x.text) }; }, D);
    ok('…a booking moved to Archived (the last stage of a finished job) is still a use, as the utilisation report counts it', archived.uses === 3 && archived.due.some(t => /used 3 times/.test(t)), archived);
    ok('a date set: due soon is said ahead of it', rem.g4.some(t => /^soon: Service due .*date set/.test(t)), rem);
    ok('a retired item says so, and nothing else is reminded of it', rem.g3.length === 1 && /^retired: Retired: TEAM-SECRET screen dead/.test(rem.g3[0]), rem);
    const words = await a.page.evaluate(() => O.U.nudge(O.team, { force: true }));
    const quiet = await b.page.evaluate(() => O.U.nudge(O.team, { force: true }));
    const retiredDue = await a.page.evaluate(() => { const g = O.store.byId('gear', 'g3'); return { due: O.U.dueOf(g, O.store.db.bookings).length, months: (O.store.byId('gear', 'g3').serviceEvery) }; });
    ok('a retired item is due for nothing, not even by the months gear.js counts', retiredDue.due === 0 && retiredDue.months === 6, retiredDue);
    ok('an admin is told what of the team\'s equipment is due for service (a member is not)', /1 item is due for service/.test(words || '') && quiet === null, [words, quiet]);

    /* ---- on the Equipment page, and Report damage ---- */
    await b.page.evaluate(async () => { const sh = await import('./js/org/shell.js'); await sh.open(O.team, { front: true }); await window.logiGo('gear'); });
    const page = await b.page.evaluate(async () => { await O.wait(() => document.querySelector('.org-upkeep-notice') && document.querySelector('.gear-card[data-id="g1"] .org-damage-btn')); return { due: [...document.querySelectorAll('.warn')].map(x => x.textContent).filter(t => /^🔧 Due:/.test(t)).join(' '), notice: (document.querySelector('.org-upkeep-notice') || {}).textContent, card: (document.querySelector('.gear-card[data-id="g3"]') || {}).textContent, btn3: !!document.querySelector('.gear-card[data-id="g3"] .org-damage-btn') }; });
    ok('the Equipment page says what is due for service by the team\'s reminders', /Service due: Gimbal/.test(page.notice || ''), page);
    ok('a retired item\'s card says so, with no Report damage', /Retired: TEAM-SECRET screen dead/.test(page.card || '') && !page.btn3, page);
    ok('…and neither its card nor the page\'s 🔧 Due line calls it overdue for service', !/Service overdue/.test(page.card || '') && !/Monitor/.test(page.due), page);
    await b.page.evaluate(() => document.querySelector('.gear-card[data-id="g1"] .org-damage-btn').click());
    await b.page.waitForSelector('#org-damage-note');
    await b.page.fill('#org-damage-note', 'TEAM-SECRET front element cracked');
    await b.page.evaluate(photoInto, '#org-damage-photo');
    await b.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent === 'Report damage').click());
    const dmg = await b.page.evaluate(async () => { await O.wait(() => { const g = O.store.byId('gear', 'g1'); return g.log.some(e => e.kind === 'damage' && e.photo && e.photo.msg); }, 30000); await O.settle(); const g = O.store.byId('gear', 'g1'), e = g.log.find(x => x.kind === 'damage'); return { cond: g.condition, note: g.conditionNote, e: { ...e, photo: { ...e.photo, thumb: e.photo.thumb.slice(0, 30), size: e.photo.thumb.length } }, me: O.team.me.mid }; });
    ok('Report damage on the item: in repair, with the note, an entry of damage by the reporter', dmg.cond === 'repair' && /cracked/.test(dmg.note) && dmg.e.kind === 'damage' && dmg.e.by === dmg.me && /cracked/.test(dmg.e.note), dmg);
    ok('…its photo made smaller and sent in the team\'s general chat; the entry keeps a thumbnail and where the message is', dmg.e.photo.room === 'g' && /^data:image\/(jpeg|webp|png);base64,/.test(dmg.e.photo.thumb) && dmg.e.photo.size < 16000 && dmg.e.photo.msg.length >= 10, dmg.e.photo);
    const chat = await a.page.evaluate(async id => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.sync.room(O.team, 'g')).some(m => m.id === id); }, 15000); const m = (await O.sync.room(O.team, 'g')).find(x => x.id === id); return m && { text: m.text, files: m.files.length, fid: !!(m.files[0] && m.files[0].fid), key: !!(m.files[0] && m.files[0].key) }; }, dmg.e.photo.msg);
    ok('…the admin reads that message, with the photo as a sealed file of the team', chat && /Damage reported: TEAM-SECRET Lens\. TEAM-SECRET front element cracked/.test(chat.text) && chat.files === 1 && chat.fid && chat.key, chat);
    const sheetB = await b.page.evaluate(async () => { document.querySelector('.gear-card[data-id="g1"] [aria-label^="Service log"]').click(); await O.wait(() => /cy\.upkeep/.test((document.querySelector('.org-upkeep') || {}).textContent || '')); const t = document.querySelector('.org-upkeep').textContent, img = !!document.querySelector('.org-upkeep .org-upkeep-thumb[src^="data:image/"]'); document.querySelector('.org-upkeep').closest('.sheet-back').remove(); return { t, img }; });
    ok('the item\'s log in a team (🔧) lists damage and repair, who wrote each, the photo; no cost for a member without Money', /Damage/.test(sheetB.t) && /Repair/.test(sheetB.t) && /TEAM-SECRET cy\.upkeep/.test(sheetB.t) && sheetB.img && !/120/.test(sheetB.t), sheetB);
    const sheetC = await c.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.store.byId('gear', 'g1').condition === 'repair'; }); const sh = await import('./js/org/shell.js'); await sh.open(O.team, { front: true }); await window.logiGo('gear'); await O.wait(() => document.querySelector('.gear-card[data-id="g1"]')); document.querySelector('.gear-card[data-id="g1"] [aria-label^="Service log"]').click(); await O.wait(() => document.querySelector('.org-upkeep .org-upkeep-entry')); return document.querySelector('.org-upkeep').textContent; });
    ok('…a member with Money sees the cost', /120/.test(sheetC), sheetC.slice(0, 400));

    /* ---- from a booking's gear list ---- */
    const fromBk = await b.page.evaluate(async () => {
      await window.logiGo('bookings'); const bk = await import('./js/pages/bookings.js'); bk.openBooking('b4');
      document.querySelectorAll('.bk-detail details').forEach(d => { d.open = true; });
      await O.wait(() => document.querySelector('.bk-detail .gear-line .org-damage-btn'));
      document.querySelector('.bk-detail .gear-line .org-damage-btn').click();
      await O.wait(() => document.querySelector('#org-damage-note'));
      document.querySelector('#org-damage-note').value = 'Dropped on set';
      [...document.querySelectorAll('.sheet button')].find(x => x.textContent === 'Report damage').click();
      await O.wait(() => O.store.byId('gear', 'g1').log.some(e => e.note === 'Dropped on set')); await O.settle();
      return O.store.byId('gear', 'g1').log.find(e => e.note === 'Dropped on set');
    });
    ok('Report damage from a booking\'s gear list names the booking in the entry', fromBk && fromBk.kind === 'damage' && fromBk.bookingId === 'b4', fromBk);

    /* ---- who wrote an entry, or set the condition, is the signing device's member ---- */
    const forged = await b.page.evaluate(async cMid => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.store.byId('gear', 'g1').log.some(e => e.kind === 'repair'); });
      const g = O.store.byId('gear', 'g1'), theirs = g.log.find(e => e.kind === 'repair');
      O.store.upsert('gear', { ...g, conditionBy: cMid, log: [...g.log.map(e => (e.id === theirs.id ? { ...e, note: e.note + ' (mine)' } : e)), { id: 'fx1', date: '2026-01-03', kind: 'damage', note: 'FORGED dropped it', by: cMid }] });
      await O.settle();
      // a device that signs, as itself, an entry that names another member (a changed Vdex)
      const as = Object.create(O.team); Object.defineProperty(as, 'me', { value: { ...O.team.me, mid: cMid } });
      await O.U.addEntry(as, O.store.byId('gear', 'g1'), { kind: 'damage', note: 'SIGNED-AS-CY' }); await O.settle();
      return theirs.id;
    }, cMid);
    const seenA = await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); const l = O.store.byId('gear', 'g1').log; return l.some(e => e.id === 'fx1') && l.some(e => e.note === 'SIGNED-AS-CY'); });
      O.U.logSheet(O.team, O.store.byId('gear', 'g1'));
      const box = () => document.querySelector('.org-upkeep'), line = re => [...box().querySelectorAll('.org-upkeep-entry')].map(x => x.textContent).find(t => re.test(t)) || '';
      await O.wait(() => box() && /bea\.upkeep/.test(line(/cracked/)), 8000).catch(() => {});
      await new Promise(r => setTimeout(r, 500));
      const out = { signedAs: line(/SIGNED-AS-CY/), forged: line(/FORGED/), changed: line(/\(mine\)/), real: line(/cracked/), cond: box().querySelector('p').textContent };
      box().closest('.sheet-back').remove(); return out;
    });
    ok('an entry whose writer is another member than the device that signed it does not name them: "writer not confirmed"', /writer not confirmed/i.test(seenA.forged) && !/cy\.upkeep/.test(seenA.forged), seenA);
    ok('…nor one that a device signed as itself but that names another member', /writer not confirmed/i.test(seenA.signedAs) && !/cy\.upkeep|bea\.upkeep/.test(seenA.signedAs), seenA);
    ok('…nor does an entry whose note another device changed afterwards (entries are as written, or removed)', /writer not confirmed/i.test(seenA.changed) && !/bea\.upkeep|cy\.upkeep/.test(seenA.changed), seenA);
    ok('…nor the condition set by someone else than the device that signed it', /not confirmed/i.test(seenA.cond) && !/cy\.upkeep/.test(seenA.cond), seenA);
    ok('…an entry as its writer\'s device signed it names them', /bea\.upkeep/.test(seenA.real) && !/not confirmed/i.test(seenA.real), seenA);

    /* ---- until every device reads it, no cost is written ---- */
    const gate = await c.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()][0], was = d.reads; d.reads = 3;   // as if one device were on the build before
      const ready = O.team.gearReady, ask = O.U.mayCost(O.team);
      const g = O.store.byId('gear', 'g2'); O.store.upsert('gear', { ...g, log: [...g.log, { id: 'lx', date: '2026-01-02', kind: 'service', note: 'x', cost: 55 }] });
      await O.settle(); const held = x.local.has('gmoney:g2') || x.ridKey.has('gmoney:g2'), kept = (O.store.byId('gear', 'g2').log.find(e => e.id === 'lx') || {}).cost;
      d.reads = was; return { ready, ask, held, kept };
    });
    ok('while a device of the team is on an older build: not ready, no Cost box, and a cost given is not written', gate.ready === false && gate.ask === false && gate.held === false && gate.kept === undefined, gate);

    /* ---- costs an older Vdex kept in the item's record ---- */
    // Every Vdex before the money part wrote an entry's cost into the item's record. b plays such a device: it says it
    // reads 3, and writes a cost into the record as that Vdex did.
    const RAW = `O.rawPut = async (rid, body) => { const x = O.team._, k = x.ridKey.get(rid), row = k && x.rows.get(k);
      x.local.set(rid, { body, text: x.sync.text(rid.split(':')[0], body), base: row && row.ok ? { ver: row.ver, body: row.body } : null, at: Date.now() });
      (await import('./js/org/outbox.js')).record(O.team, rid); await O.settle(); };`;
    for (const d of [a, b, c]) await d.page.evaluate(RAW);
    const rowOf = (d, rid) => d.page.evaluate(rid => { const x = O.team._, r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? JSON.parse(JSON.stringify(r.body)) : null; }, rid);
    await b.page.evaluate(async () => { const x = O.team._, rid = 'dev:' + x.me.did, r = x.rows.get(x.ridKey.get(rid)); await O.rawPut(rid, { ...r.body, reads: 3, updatedAt: Date.now() });
      await O.rawPut('gear:g5', { id: 'g5', name: 'Old camera', qty: 1, log: [{ id: 'o1', date: '2026-01-01', kind: 'repair', note: 'OLD-BUILD sensor', cost: 77 }], updatedAt: Date.now() }); });
    const legacy = await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return !!O.store.byId('gear', 'g5') && O.team.gearReady === false; });
      const e = O.store.byId('gear', 'g5').log[0]; return { cost: e.cost, planted: O.team._.planted.has('gear:g5') };
    });
    ok('a cost an older Vdex kept in the item\'s record: an admin (Money) sees it, and it is not taken for one planted', legacy.cost === 77 && legacy.planted === false, legacy);
    const onB2 = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return !!O.store.byId('gear', 'g5'); }); return O.store.byId('gear', 'g5').log[0].cost; });
    ok('…a member without Money is not shown it', onB2 === undefined, onB2);
    await a.page.evaluate(async () => { await O.U.setCondition(O.team, O.store.byId('gear', 'g5'), 'repair', 'checking'); await O.settle(); });
    const keptA = await rowOf(a, 'gear:g5');
    ok('…an edit by a device with Money while a device of the team is older keeps the cost where it was (nothing else may hold it yet)', keptA && keptA.condition === 'repair' && keptA.log[0].cost === 77, keptA);
    await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.store.byId('gear', 'g5').condition === 'repair'; }); const g = O.store.byId('gear', 'g5'); O.store.upsert('gear', { ...g, name: 'Old camera B' }); await O.settle(); });
    const keptB = await rowOf(b, 'gear:g5');
    ok('…and so does an edit by a member without Money, who never saw it', keptB && keptB.name === 'Old camera B' && keptB.log[0].cost === 77, keptB);
    // b's device is brought up to date: every device reads the money part, and the first Money holder's moves the cost.
    await b.page.evaluate(async () => { const x = O.team._, rid = 'dev:' + x.me.did, r = x.rows.get(x.ridKey.get(rid)); await O.rawPut(rid, { ...r.body, reads: 4, updatedAt: Date.now() }); });
    const moved = await a.page.evaluate(async () => {
      const x = O.team._, body = rid => { const r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? r.body : null; };
      const done = await O.wait(async () => { await O.sync.pull(O.team); const m = body('gmoney:g5'), g = body('gear:g5'); return O.team.gearReady && m && g && g.name === 'Old camera B' && !JSON.stringify(g).includes('"cost"') && m.rows.log.o1.cost === 77; }, 15000).catch(() => false);
      return { done, core: JSON.stringify(body('gear:g5')), money: body('gmoney:g5'), shown: O.store.byId('gear', 'g5').log[0].cost, planted: x.planted.has('gear:g5') };
    });
    ok('…once every device reads the money part, an admin\'s device moves the cost out of the record into it', moved.done === true && moved.shown === 77 && moved.planted === false, moved);
    const onC2 = await c.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); const g = O.store.byId('gear', 'g5'); return g && g.log[0].cost === 77 && O.team._.ridKey.has('gmoney:g5'); }, 15000).catch(() => false); return O.store.byId('gear', 'g5').log[0].cost; });
    ok('…and a member with Money sees it from there', onC2 === 77, onC2);
    await b.page.evaluate(async () => { const x = O.team._, r = x.rows.get(x.ridKey.get('gear:g5')); await O.rawPut('gear:g5', { ...r.body, log: r.body.log.map(e => ({ ...e, cost: 5 })), updatedAt: Date.now() }); });
    const planted = await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.team._.planted.has('gear:g5'); }, 15000).catch(() => false); return { planted: O.team._.planted.has('gear:g5'), shown: O.store.byId('gear', 'g5').log[0].cost }; });
    ok('…after that, a cost put into the item\'s record is one planted: dropped and said, the money part\'s stands', planted.planted === true && planted.shown === 77, planted);

    /* ---- an older Vdex in the team ---- */
    const old = await older();
    const recs = await a.page.evaluate(() => JSON.parse(JSON.stringify(O.team._.rows.get(O.team._.ridKey.get('gear:g1')).body)));
    const oldGear = old.shape.check('gear', recs);
    ok('an older Vdex takes the item\'s record with its condition, reminders and log entries (who, booking, photo) as it takes any', oldGear.ok && /cracked/.test(JSON.stringify(oldGear.body)), oldGear.why || '');
    ok('…and knows no gmoney kind: which is why it is written only once every device reads it', !old.proto.KINDS.gmoney && old.shape.check('gmoney', { rows: { log: {} } }).ok === false);
    const now = await import(path.join(ROOT, 'js/org/shape.js'));
    const checks = [now.check('gmoney', { rows: { log: { a: { cost: 5 } } } }), now.check('gmoney', { rows: { log: { a: { note: 'x' } } } }), now.check('gmoney', { cost: 5 }), now.check('gear', { id: 'g', log: [{ id: 'e', photo: 'x' }] })];
    ok('this build checks the money part (costs only) and an entry\'s photo', checks.map(r => r.ok).join() === 'true,false,false,false', checks);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
