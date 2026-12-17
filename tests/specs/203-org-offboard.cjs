// Vdex for Organisations, Remove and hand over (B2, idea 10; design §11.8): one action for the admin that hands a
// person's place on every open booking (their crew card, with its call time and status) to a member chosen (gear has
// no holder in Vdex yet: nothing of it is handed over or promised), removes them with every device, and changes the keys they held, with a short summary. Safe to run
// again when interrupted. Real devices (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(150); } };

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.offb@example.com');
    const bmid = await B.joinTeam(org, a, b, 'sam.offb@example.com', ['bookings', 'crew', 'gear']);
    const cmid = await B.joinTeam(org, a, c, 'cleo.offb@example.com', ['bookings', 'crew', 'gear']);
    const day = off => { const d = new Date(); d.setDate(d.getDate() + off); return d.toISOString().slice(0, 10); };
    await a.page.evaluate(async ([bm, d1, d2, d0]) => {
      O.store.upsert('crew', { id: 'cs', name: 'Sam Leaving', role: 'Sound', email: 'Sam.Offb@example.com' }); O.store.upsert('crew', { id: 'cc', name: 'Cleo Staying', role: 'Sound', email: 'cleo.offb@example.com' });
      O.store.upsert('bookings', { id: 'f1', title: 'TEAM-SECRET next week', date: d1, status: 'Confirmed', crew: ['cs', 'cx'], crewCall: { cs: '08:00' }, crewStatus: { cs: 'Confirmed' }, gear: [], kits: [] });
      O.store.upsert('bookings', { id: 'f2', title: 'TEAM-SECRET next month', date: d2, status: 'Enquiry', crew: ['cs', 'cc'], gear: [], kits: [] });
      O.store.upsert('bookings', { id: 'p1', title: 'TEAM-SECRET last month', date: d0, status: 'Confirmed', crew: ['cs'], gear: [], kits: [] });
      O.store.upsert('bookings', { id: 'f3', title: 'TEAM-SECRET without Sam', date: d1, status: 'Confirmed', crew: ['cx'], gear: [], kits: [] });
      O.store.upsert('gear', { id: 'g1', name: 'TEAM-SECRET recorder', qty: 1, heldBy: bm }); O.store.upsert('gear', { id: 'g2', name: 'TEAM-SECRET boom', qty: 1 });
      await O.settle();
    }, [bmid, day(7), day(30), day(-30), day(0)]);

    // ---- the plan, and the sheet
    let r = await a.page.evaluate(async bm => { const OB = await import('./js/org/offboard.js'); return OB.plan(O.store.db, { mid: bm, from: 'cs' }); }, bmid);
    ok('what would be handed over: the open bookings their crew card is on (not a past one), and no gear (it has no holder)', JSON.stringify(r) === JSON.stringify({ bookings: ['f1', 'f2'] }), r);
    r = await a.page.evaluate(async bm => { const M = await import('./js/org/members.js'); M.memberSheet(O.team, bm); await new Promise(res => setTimeout(res, 50)); return [...document.querySelectorAll('.sheet button')].map(x => x.textContent); }, bmid);
    ok('a member\'s sheet offers the admin Remove and hand over', r.includes('Remove and hand over'), r);
    await a.page.click('.sheet button:has-text("Remove and hand over")');
    r = await until(() => a.page.evaluate(() => { const s = document.querySelector('#org-ho-to'); return s ? { to: [...s.options].map(o => o.textContent), count: document.querySelector('.sheet [role=status]').textContent, from: document.querySelector('#org-ho-from').value } : null; }));
    ok('…which asks who takes over (members, not the person) and says what will move, their crew card found by their address', r && r.to.some(t => /TEAM-SECRET cleo/.test(t)) && !r.to.some(t => /sam/.test(t)) && /2 open bookings/.test(r.count) && r.from === 'cs', r);
    r = await a.page.evaluate(cm => { const s = document.querySelector('#org-ho-to'); s.value = cm; s.dispatchEvent(new Event('change')); return document.querySelector('#org-ho-card').value; }, cmid);
    ok('…and choosing Cleo chooses her crew card to take the place (by her address)', r === 'cc', r);
    r = await a.page.evaluate(() => { const s = document.querySelector('#org-ho-card'); s.value = ''; s.dispatchEvent(new Event('change')); const t = document.querySelector('.sheet [role=status]').textContent; s.value = 'cc'; s.dispatchEvent(new Event('change')); return t; });
    ok('…with no card to take the place, the sheet says Sam is only taken off the crew', /only taken off the crew/.test(r), r);
    await a.page.selectOption('#org-ho-from', 'cs');
    r = await a.page.evaluate(() => document.querySelector('.sheet').textContent);
    ok('…with their crew card chosen: 2 open bookings, and no word of gear anywhere on the sheet', /2 open bookings/.test(r) && !/gear/i.test(r), r);
    await a.page.keyboard.press('Escape'); await sleep(200);

    // ---- interrupted: the records go, then the removal fails; run again
    r = await a.page.evaluate(async ([bm, cm]) => {
      const OB = await import('./js/org/offboard.js'), was = O.team.admin.remove; let err = null;
      O.team.admin.remove = async () => { throw Object.assign(new Error('the connection dropped'), { code: 'offline' }); };
      try { await OB.handOver(O.team, { mid: bm, to: cm, from: 'cs', toCard: 'cc' }); } catch (e) { err = e.code; }
      O.team.admin.remove = was; await O.settle();
      return { err, f1: O.team.db.bookings.find(x => x.id === 'f1'), in: O.team.member(bm).state };
    }, [bmid, cmid]);
    ok('interrupted after the records: the bookings are already handed over, the person still in', r.err === 'offline' && r.f1.crew.join() === 'cc,cx' && r.in === 'member', r);
    r = await a.page.evaluate(async ([bm, cm]) => {
      const OB = await import('./js/org/offboard.js'), F = (await import('./js/org/members.js')).flow('test');
      let after = []; const sum = await OB.handOver(O.team, { mid: bm, to: cm, from: 'cs', toCard: 'cc' }, { F, removed: async () => { after.push(O.team.member(bm).state); } }); F.close(); await O.settle();
      const db = O.team.db, bk = id => db.bookings.find(x => x.id === id);
      return { sum, words: OB.summary(sum, 'Sam', 'Cleo'), f1: bk('f1'), f2: bk('f2'), p1: bk('p1'), f3: bk('f3'), g1: db.gear.find(x => x.id === 'g1'), g2: db.gear.find(x => x.id === 'g2'), bm, after, gone: O.team.member(bm).state, due: Object.values(O.team.state.scopes).filter(s => s.due).length };
    }, [bmid, cmid]);
    ok('run again, it finishes: Sam is removed with their device, and the keys they held are changed', r.sum.removed === true && r.sum.devices === 1 && r.sum.keys === 'done' && r.gone === 'gone' && r.due === 0, r.sum);
    ok('…and once they are removed (not before), the sheet\'s own after-step runs once (the client links they made, revoked when the admin ticked it: §15.18)', JSON.stringify(r.after) === '["gone"]', r.after);
    ok('…nothing is handed over twice: the second run found the bookings done', r.sum.bookings === 0 && r.f1.crew.join() === 'cc,cx' && r.f1.crewCall.cc === '08:00' && r.f1.crewStatus.cc === 'Confirmed' && !('cs' in r.f1.crewCall), r.f1);
    ok('…a booking Cleo was already on keeps her once; the past booking and one without Sam are untouched', r.f2.crew.join() === 'cc' && r.p1.crew.join() === 'cs' && r.f3.crew.join() === 'cx', { f2: r.f2.crew, p1: r.p1.crew, f3: r.f3.crew });
    ok('…the gear is as it was (no holder in Vdex: nothing promised)', r.g1.heldBy === r.bm && r.g2.heldBy === undefined && r.sum.gear === undefined, { g1: r.g1, g2: r.g2 });
    r = await a.page.evaluate(async ([bm, cm]) => { const OB = await import('./js/org/offboard.js'); const sum = await OB.handOver(O.team, { mid: bm, to: cm, from: 'cs', toCard: 'cc' }); return OB.summary(sum, 'Sam', 'Cleo'); }, [bmid, cmid]);
    ok('…and a third run changes nothing and says so', r.join(' ') === 'Nothing to hand over. Sam was already out of the team.', r);
    ok('the summary of a whole run says what moved and who went', OB_SUMMARY_OK(await a.page.evaluate(async () => (await import('./js/org/offboard.js')).summary({ bookings: 2, devices: 1, removed: true }, 'Sam', 'Cleo'))));

    // ---- what the others see
    r = await until(async () => { await c.page.evaluate(() => O.sync.pull(O.team, { why: 'test' })); const v = await c.page.evaluate(() => O.team.db.bookings.find(x => x.id === 'f1')); return v && v.crew.join() === 'cc,cx' ? v : null; });
    ok('Cleo\'s device has the booking with her on it', !!r, r);
    r = await until(async () => { await b.page.evaluate(() => O.sync.pull(O.team, { why: 'test' }).catch(() => {})); return b.page.evaluate(() => O.team._.gone || null); });
    ok('Sam\'s device is told it was removed', r === 'removed', r);
    // ---- no crew card takes the place (none chosen, or the same card): taken off the crew, never 'moved to'
    r = await a.page.evaluate(async cm => { const OB = await import('./js/org/offboard.js'); const sum = await OB.handOver(O.team, { mid: 'm_nobodyAAAAAAAAAA', to: cm, from: 'cx', toCard: 'cx' }); await O.settle(); return { sum, words: OB.summary(sum, 'Sam', 'Cleo'), f3: O.team.db.bookings.find(x => x.id === 'f3') }; }, cmid);
    ok('a crew card taking its own place: the person is taken off the crew, and nothing is said to have moved', r.sum.bookings === 0 && r.sum.off === 2 && r.f3.crew.length === 0 && r.words[0] === 'Sam was taken off the crew of 2 open bookings: no crew card took their place.', r);
    for (const d of [a, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
function OB_SUMMARY_OK(words) { return Array.isArray(words) && words[0] === '2 open bookings moved to Cleo.' && words[1] === 'Sam is no longer in the team, and their 1 device stopped syncing.'; }
