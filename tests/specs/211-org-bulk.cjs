// Vdex for Organisations, bulk actions (B2, idea 20; docs/organisations-design.md §15.7). On People (the admin's) and
// Bookings: tick several, choose what to do, confirm once, see the progress and a list of what was not done and why.
// Each item is its own signed write, so one that fails leaves the others done and is not half done itself; a record
// that cannot reach the server now waits on the device and says so. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const click = (d, text, sel = '.sheet button') => d.page.evaluate(([t, s]) => { const b = [...document.querySelectorAll(s)].find(x => x.textContent.trim() === t || x.textContent.trim().startsWith(t)); if (!b) return false; b.click(); return true; }, [text, sel]);
const sheetText = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.innerText : ''; });
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser), e = await B.device(browser);
    await B.startTeam(org, a, 'ada.bulk@example.com');
    await B.joinTeam(org, a, b, 'bea.bulk@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cy.bulk@example.com', ['bookings']);
    await B.joinTeam(org, a, e, 'eve.bulk@example.com', ['bookings']);
    await a.page.evaluate(async () => { await O.team.admin.invite({ email: 'ivy.bulk@example.com', name: 'Ivy', pages: ['bookings'], mail: false }); await O.settle(); });
    for (const d of [a, b, c, e]) await d.page.evaluate(async () => { O.D = await import('./js/org/depts.js'); O.K = await import('./js/org/bulk.js'); O.M = await import('./js/org/members.js'); });
    await a.page.evaluate(async () => { await O.D.save(O.team, { name: 'Camera' }); await O.settle(); });

    /* ---- the run: each its own, and one failing leaves the rest ---- */
    const r0 = await a.page.evaluate(async () => {
      const seen = [], res = await O.K.run(O.team, [1, 2, 3, 4], async n => { if (n === 2) throw Object.assign(new Error('x'), { code: 'forbidden' }); if (n === 3) return { skip: 'Nothing to do.' }; return []; }, { onProgress: (i, n) => seen.push(i + '/' + n) });
      return { states: res.map(r => r.state), why: res[1].why, seen };
    });
    ok('a run does each item on its own: one that fails is said in words, the rest go on; progress is told item by item', r0.states.join() === 'done,failed,skipped,done' && r0.why && !/forbidden/.test(r0.why) && r0.seen.join() === '0/4,1/4,2/4,3/4,4/4', r0);

    /* ---- People: the admin's sheet, by taps ---- */
    await a.page.evaluate(async () => { const box = document.createElement('div'); box.id = 'mc'; document.body.append(box); const draw = () => box.replaceChildren(O.M.membersCard(O.team, draw)); draw(); });
    await a.page.click('#mc [data-bulk-people]');
    await until(() => a.page.evaluate(() => document.querySelectorAll('.sheet .org-bulk-pick input').length >= 4));
    const ppl = await a.page.evaluate(() => [...document.querySelectorAll('.sheet .org-bulk-pick li')].map(x => x.textContent));
    ok('Select several on Members lists everyone but the admin, invitations too', ppl.length === 4 && ppl.some(t => /Ivy/.test(t) && /invited/.test(t)), ppl);
    await a.page.click('.sheet [data-bulk-all]');
    await a.page.selectOption('#org-bulk-what', 'addDept');
    await click(a, 'Next');
    let t = await until(async () => { const s = await sheetText(a); return /Put 4 people in Camera/.test(s) && s; });
    ok('…one confirmation says what will be done to how many, and names them', !!t && /Do it \(4\)/.test(t), t);
    await click(a, 'Do it');
    t = await until(async () => { const s = await sheetText(a); return /4 done/.test(s) && s; });
    ok('…then a summary: all 4 put in Camera, each its own write of their member record', !!t, await sheetText(a));
    const inCam = await b.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); const cam = O.team.depts()[0]; return cam && O.team.members().filter(m => m.depts.includes(cam.id)).length === 4; }));
    ok('…and a member\'s device sees the four in Camera', inCam === true);
    await click(a, 'Close');

    /* ---- People: a removal that fails for one, done for the other ---- */
    const rm = await a.page.evaluate(async () => {
      const ms = O.team.members(), cy = ms.find(m => /cy\./.test(m.email)), eve = ms.find(m => /eve\./.test(m.email));
      await O.team.admin.remove(cy.mid); await O.settle();               // Cy is gone before the bulk action reaches him
      const step = O.K.PEOPLE.remove.step(O.team, {});
      const res = await O.K.run(O.team, [cy, eve], step);
      await O.settle();
      return { states: res.map(r => r.state), why: res[0].why, eve: !!O.team.members().find(m => m.mid === eve.mid) };
    });
    ok('removing two where one is already gone: that one is not done, with why; the other is removed', rm.states.join() === 'failed,done' && !!rm.why && !rm.eve, rm);

    /* ---- Bookings: a member's sheet ---- */
    await b.page.evaluate(async () => {
      O.store.update(d => { for (const [id, t] of [['k1', 'Alpha shoot'], ['k2', 'Bravo shoot'], ['k3', 'Charlie shoot']]) d.bookings.push({ id, title: t, date: '2030-03-0' + id.slice(1), status: 'Confirmed', crew: [], updatedAt: Date.now() }); d.crew.push({ id: 'cr1', name: 'Gaffer Gus', updatedAt: Date.now() }); });
      await O.settle();
    });
    await b.page.evaluate(async () => { await window.logiGo('bookings'); });
    const opened = await b.page.evaluate(async () => { const K = await import('./js/org/bulk.js'); K.bookingsSheet(O.team); return true; });
    await until(() => b.page.evaluate(() => document.querySelectorAll('.sheet .org-bulk-pick input').length === 3));
    await b.page.fill('#org-bulk-find', 'bravo');
    const shown = await b.page.evaluate(() => [...document.querySelectorAll('.sheet .org-bulk-pick li')].map(x => x.textContent));
    ok('Bookings has Select several: every booking, with a Find that narrows the list', opened && shown.length === 1 && /Bravo/.test(shown[0]), shown);
    await b.page.fill('#org-bulk-find', '');
    await b.page.click('.sheet [data-bulk-all]');
    await b.page.selectOption('#org-bulk-what', 'status');
    await b.page.selectOption('#org-bulk-s', 'Shot');
    await click(b, 'Next'); await until(async () => /Set 3 bookings to Shot/.test(await sheetText(b)));
    // another device deletes Charlie meanwhile: its write is refused, the other two stand
    await b.page.evaluate(() => { O.store.update(d => { d.bookings = d.bookings.filter(x => x.id !== 'k3'); }); });
    await click(b, 'Do it');
    t = await until(async () => { const s = await sheetText(b); return /2 done/.test(s) && /1 not done/.test(s) && s; });
    ok('…change status for three, one of which was deleted meanwhile: two done, one not done with why', !!t && /Charlie shoot: This booking is not there any more/.test(t), await sheetText(b));
    const st = await a.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); const bs = O.store.db.bookings; return ['k1', 'k2'].every(id => (bs.find(x => x.id === id) || {}).status === 'Shot') && bs.map(x => x.id + ':' + x.status).sort().join(); }));
    ok('…and the admin\'s device has both as Shot', !!st && /k1:Shot/.test(st) && /k2:Shot/.test(st), st);
    await click(b, 'Close');

    /* ---- Bookings: offline, the writes wait and say so ---- */
    await b.ctx.setOffline(true);
    const off = await b.page.evaluate(async () => {
      const step = O.K.BOOKINGS.crew.step(O.team, { crew: { id: 'cr1', name: 'Gaffer Gus' } });
      const res = await O.K.run(O.team, O.store.db.bookings.filter(x => ['k1', 'k2'].includes(x.id)), step, { settleMs: 1500 });
      return { states: res.map(r => r.state), why: res[0].why };
    });
    ok('offline, the writes are kept on the device and said to be waiting, not done and not failed', off.states.join() === 'waiting,waiting' && /connection/.test(off.why), off);
    await b.ctx.setOffline(false);
    const after = await a.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); return ['k1', 'k2'].every(id => ((O.store.db.bookings.find(x => x.id === id) || {}).crew || []).includes('cr1')); }, 20000));
    ok('…and they go once the connection is back', after === true);
    const archive = await b.page.evaluate(async () => { const res = await O.K.run(O.team, O.store.db.bookings.filter(x => ['k1', 'k2'].includes(x.id)), O.K.BOOKINGS.archive.step(O.team, {})); return { states: res.map(r => r.state), st: O.store.db.bookings.filter(x => ['k1', 'k2'].includes(x.id)).map(x => x.status) }; });
    ok('Archive marks each booking Archived (the pipeline\'s last stage)', archive.states.join() === 'done,done' && archive.st.join() === 'Archived,Archived', archive);
    const again = await b.page.evaluate(async () => (await O.K.run(O.team, O.store.db.bookings.filter(x => x.id === 'k1'), O.K.BOOKINGS.archive.step(O.team, {}))).map(r => r.state + ':' + (r.why || '')));
    ok('…and one already Archived is left as it was, and said so', /^skipped:It is Archived already/.test(again[0]), again);
    const dept = await b.page.evaluate(async () => { const cam = O.team.depts()[0]; const bea = O.team.members().find(m => /bea/.test(m.email)); O.store.update(d => { d.crew.push({ id: 'cr-bea', name: 'Bea', email: bea.email, updatedAt: Date.now() }); }); const res = await O.K.run(O.team, O.store.db.bookings.filter(x => x.id === 'k2'), O.K.BOOKINGS.dept.step(O.team, { dept: cam })); return { states: res.map(r => r.state), crew: O.store.db.bookings.find(x => x.id === 'k2').crew }; });
    ok('Add a department puts its people on each booking', dept.states.join() === 'done' && dept.crew.includes('cr-bea'), dept);
    const big = await b.page.evaluate(async () => {
      const step = async bk => { O.store.update(d => { const x = d.bookings.find(y => y.id === bk.id); x.notes = bk.id === 'k1' ? 'x'.repeat(1100000) : 'fine'; x.updatedAt = Date.now(); }); return ['booking:' + bk.id]; };
      const res = await O.K.run(O.team, O.store.db.bookings.filter(x => ['k1', 'k2'].includes(x.id)), step, { settleMs: 8000 });
      for (const i of O.team.notSaved()) await O.team.discard(i.id);
      return res.map(r => r.state + ':' + (r.why || ''));
    });
    ok('a write the team refuses (a booking larger than a record may be) is not done, with why; the other is done', /^failed:./.test(big[0]) && big[1] === 'done:', big);
    const member = await b.page.evaluate(async () => { try { return O.K.peopleSheet(O.team); } catch (er) { return 'threw'; } });
    ok('a member has no Select several on People', member === null, member);
    for (const d of [a, b, e]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
