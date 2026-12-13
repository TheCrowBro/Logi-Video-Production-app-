// Vdex for Organisations, crew availability as data (B4b, idea 2; docs/organisations-design.md §15.15): a person's days are
// one record of the team's key (`avail:<mid>`), written only by their own devices or an admin's for them; everyone with the
// team's key reads busy or free, and only the person's own devices and the admins' read what kind of day it is and its
// note (a box for each). An older Vdex refuses a kind it does not know, so none is written until every admin's and
// member's device says it reads them (PLAN_READS). Two devices offline: both sides' spans are kept. Real devices against
// the Worker.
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

async function pure() {
  const proto = await import(path.join(ROOT, 'js/org/proto.js')), shape = await import(path.join(ROOT, 'js/org/shape.js')), { merge3 } = await import(path.join(ROOT, 'js/org/merge3.js'));
  ok('a person\'s days are a kind of the team\'s key, listed as the team\'s availability', proto.KINDS.avail === 'team' && proto.LIST_KIND.availability === 'avail' && !proto.ADMIN_KINDS.includes('avail'));
  ok('a freelancer may write their days and approvals, and no other kind; a guest none', proto.mayWriteKind('freelancer', 'avail') && proto.mayWriteKind('freelancer', 'appr') && !proto.mayWriteKind('freelancer', 'booking') && !proto.mayWriteKind('freelancer', 'team') && !proto.mayWriteKind('guest', 'avail'));
  ok('written only once every device reads it: PLAN_READS comes after GEAR_READS', proto.PLAN_READS === proto.GEAR_READS + 1);
  const good = { id: 'm_x', days: [{ id: 's1', from: '2030-01-02', to: '2030-01-04', part: '', busy: true }, { id: 's2', from: '2030-01-09', to: '2030-01-09', part: 'pm', busy: false, ask: 'a1' }], box: { d_1: 'abc' }, by: 'm_x', updatedAt: 5 };
  const r = shape.check('avail', good);
  ok('a good record of days passes its shape', r.ok && JSON.stringify(r.body) === JSON.stringify(good), r);
  const bad = { 'a date that is not one': { id: 'm', days: [{ id: 's', from: '2030-02-30', to: '2030-03-01' }] }, 'a part of a day it does not know': { id: 'm', days: [{ id: 's', from: '2030-01-01', to: '2030-01-01', part: 'night' }] }, 'spans without ids': { id: 'm', days: [{ from: '2030-01-01', to: '2030-01-01' }] }, 'a box that is not text': { id: 'm', box: { d: 5 } }, 'too many spans': { id: 'm', days: Array.from({ length: 501 }, (_, i) => ({ id: 's' + i, from: '2030-01-01', to: '2030-01-01' })) } };
  const let_ = Object.keys(bad).filter(k => shape.check('avail', bad[k]).ok);
  ok('a record that would break a page is refused', !let_.length, let_);
  // (B4b review) a span of time off asked for names its request in the open, and the request says what it is about: so
  // everyone with the team's key can tell time off from other busy days. The privacy notice says so.
  const priv = fs.readFileSync(path.join(ROOT, 'org-privacy.html'), 'utf8'), para = (priv.match(/<p data-p="availability">([\s\S]*?)<\/p>/) || [])[1] || '';
  const open = /\.\.\.\(e\.ask \? \{ ask: e\.ask \} : \{\}\)/.test(fs.readFileSync(path.join(ROOT, 'js/org/avail.js'), 'utf8'));
  ok('the privacy notice says that time off asked for, and its dates, can be seen by everyone who holds the team\'s key', !open || /time off[^.]*(and when|its dates)[^.]*everyone who holds the team's key|everyone who holds the team's key[^.]*time off/.test(para.replace(/<[^>]+>/g, '')), para.slice(0, 600));
  const old = await older();
  ok('an older Vdex refuses a record of days (a kind it does not know): so none may be written before every device reads them', old.shape.check('avail', good).ok === false && old.shape.check('avail', good).why === 'kind');
  // two devices offline: spans of both kept; the boxes are the later side's, with no notice
  const base = { id: 'm', days: [{ id: 's1', from: '2030-01-02', to: '2030-01-02', part: '', busy: true }], box: { d: 'B0' }, updatedAt: 10 };
  const mine = { ...base, days: [...base.days, { id: 's2', from: '2030-01-05', to: '2030-01-05', part: 'am', busy: true }], box: { d: 'M' }, updatedAt: 30 };
  const theirs = { ...base, days: [...base.days, { id: 's3', from: '2030-01-07', to: '2030-01-07', part: '', busy: false }], box: { d: 'T' }, updatedAt: 20 };
  const x = merge3('avail', base, mine, theirs), y = merge3('avail', base, theirs, mine);
  ok('days marked on two devices offline: both sides\' spans are kept, whichever merges', x.merged.days.map(d => d.id).sort().join() === 's1,s2,s3' && y.merged.days.map(d => d.id).sort().join() === 's1,s2,s3', [x, y]);
  ok('…and the sealed kinds and notes are the later side\'s whole, with nothing left to settle', x.merged.box.d === 'M' && y.merged.box.d === 'M' && !x.conflicts.length && !y.conflicts.length, [x, y]);
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const load = d => d.page.evaluate(async () => { O.A = await import('./js/org/avail.js'); return true; });

(async () => {
  try { await pure(); } catch (err) { console.log('FAIL the data checks crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const sent = []; b.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.av@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.av@example.com', ['bookings', 'crew']);
    const cm = await B.joinTeam(org, a, c, 'cy.av@example.com', ['crew']);
    for (const d of [a, b, c]) await load(d);
    const ready = await a.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady && [...O.team._.devs.values()].map(d => d.reads); }, 15000));
    ok('every device says it reads the planning kinds (reads 5, PLAN_READS): the team is ready for them', Array.isArray(ready) && ready.length === 3 && ready.every(r => r >= 5), ready);   // (PLAN_READS; this build says VALUE_READS, 6, which is above it)

    // a member marks their own days, with a note
    await b.page.evaluate(async () => { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-05-04', to: '2030-05-06', kind: 'unavailable', note: 'TEAM-SECRET dentist' }, { from: '2030-05-10', part: 'pm', kind: 'hold', note: 'TEAM-SECRET maybe a wedding' }, { from: '2030-05-12', kind: 'available' }]); await O.settle(); });
    const onB = await b.page.evaluate(async () => { const x = O.team._, r = x.rows.get(x.ridKey.get('avail:' + O.team.me.mid)); return { left: O.team.pending().n, scope: r && r.s, ok: r && r.ok, spans: (await O.A.spansOf(O.team, O.A.recordOf(O.team, O.team.me.mid))).map(s => s.kind + ':' + s.note) }; });
    ok('a member marks their own days: one record of the team\'s key, sent', onB.left === 0 && onB.scope === 'team' && onB.ok, onB);
    ok('…and their own device reads back each day\'s kind and note', onB.spans.join('|') === 'unavailable:TEAM-SECRET dentist|hold:TEAM-SECRET maybe a wedding|available:', onB);
    ok('…sealed: the server never saw a note', sent.length > 0 && !sent.some(s => /dentist|wedding/.test(s)));
    const onA = await until(async () => { await pull(a); const r = await a.page.evaluate(async bm => { const rec = O.A.recordOf(O.team, bm); return rec ? (await O.A.spansOf(O.team, rec)).map(s => s.kind + ':' + s.note) : null; }, bm); return r && r.length === 3 ? r : null; });
    ok('an admin reads the kind and the note of each day', !!onA && onA.join('|') === 'unavailable:TEAM-SECRET dentist|hold:TEAM-SECRET maybe a wedding|available:', onA);
    const onC = await until(async () => { await pull(c); return c.page.evaluate(async bm => { const rec = O.A.recordOf(O.team, bm); if (!rec) return null; const s = await O.A.spansOf(O.team, rec); return { days: ['2030-05-05', '2030-05-10', '2030-05-12', '2030-05-20'].map(d => O.A.dayOf(rec, d)), known: s.some(x => x.known), json: JSON.stringify(rec) }; }, bm); });
    ok('another member sees only busy, part of the day busy, free, or nothing said', !!onC && onC.days.join() === 'busy,part,free,', onC);
    ok('…never what kind of day it is, nor its note', !!onC && !onC.known && !/dentist|wedding|hold/.test(onC.json), onC);

    // someone else's days cannot be written by a member
    const tried = await c.page.evaluate(async bm => { O.store.update(d => { const r = d.availability.find(x => x.id === bm); r.days = []; }); await O.settle(); return { left: O.team.pending().n, still: O.A.recordOf(O.team, bm).days.length }; }, bm);
    ok('a member who changes another\'s days on their device: it is put back, and nothing is sent', tried.left === 0 && tried.still === 3, tried);
    // …nor slipped past the page: a forged write is refused by every other device
    await a.page.evaluate(() => { O.refusedSeen = []; O.team.on('refused', e => O.refusedSeen.push(e.why)); });
    await c.page.evaluate(async bm => { const x = O.team._, rid = 'avail:' + bm, k = x.ridKey.get(rid), row = x.rows.get(k), body = { id: bm, days: [], updatedAt: Date.now() }; x.local.set(rid, { body, text: x.sync.text('avail', body), base: { ver: row.ver, body: row.body }, at: Date.now() }); await O.outbox.record(O.team, rid); await O.settle(); }, bm);
    const forged = await until(async () => { await pull(a); return a.page.evaluate(bm => (O.refusedSeen.includes('writer') ? { why: 'writer', kept: O.A.recordOf(O.team, bm).days.length } : null), bm); });
    ok('…a member\'s device that writes another\'s days anyway: the admin\'s device refuses it (writer) and keeps the days as they were', !!forged && forged.kept === 3, forged);
    const back = await until(async () => { await pull(c); return c.page.evaluate(bm => (O.A.recordOf(O.team, bm) || { days: [] }).days.length === 3, bm); });
    ok('…and puts the good version back on top, so the member\'s device has the days again', back === true);

    // an admin marks a member's days for them
    await a.page.evaluate(async cm => { await O.A.save(O.team, cm, [{ from: '2030-06-01', kind: 'unavailable', note: 'TEAM-SECRET training day' }]); await O.settle(); }, cm);
    const forC = await until(async () => { await pull(c); return c.page.evaluate(async cm => { const rec = O.A.recordOf(O.team, cm); if (!rec) return null; const s = await O.A.spansOf(O.team, rec); return { kind: s[0].kind, note: s[0].note, w: O.A.writerOf(O.team, rec), admin: O.team.members().find(m => m.role === 'admin').mid }; }, cm); });
    ok('an admin marks a member\'s days for them: the member reads them, kind and note too', !!forC && forC.kind === 'unavailable' && forC.note === 'TEAM-SECRET training day', forC);
    ok('…and it says the admin marked them (the record\'s signed writer)', !!forC && forC.w.self === false && forC.w.mid === forC.admin, forC);

    /* ---- not before every device reads them ---- */
    const held = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 4;
      const ready = O.team.plansReady; let said = '';
      try { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-07-01', kind: 'unavailable' }]); } catch (e) { said = e.message; }
      O.store.update(db => { db.availability.push({ id: O.team.me.mid, days: [{ id: 'z', from: '2030-07-02', to: '2030-07-02', part: '', busy: true }], updatedAt: Date.now() }); });
      await O.settle(); await new Promise(r => setTimeout(r, 300));
      const out = { ready, said, left: O.team.pending().n, mine: !!O.A.recordOf(O.team, O.team.me.mid) };
      d.reads = was; return out;
    });
    ok('while one device of the team is on an older Vdex, the team is not ready, and Save says why', held.ready === false && /newest Vdex/.test(held.said), held);
    ok('…and nothing of the kind is written then: the list is put back as the team holds it', held.left === 0 && held.mine === false, held);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
