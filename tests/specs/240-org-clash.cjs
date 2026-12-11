// Vdex for Organisations, double-booking warnings (B3, idea 14; js/org/clash.js). A booking whose dates overlap another
// that needs the same item (more of it than the team owns on one day) or the same crew card (whoever put it there: one
// by one, a whole department, a freelancer's card) says so on its page, and the booking editor asks before it saves a
// change that brings a clash, with Save anyway. Equipment in repair or retired is said too. Cancelled and archived
// bookings do not count. Worked out on the device: nothing is asked of the server. Real devices against the
// organisation Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.clash@example.com');
    await B.joinTeam(org, a, b, 'bea.clash@example.com', ['bookings', 'crew', 'gear']);
    await B.joinTeam(org, a, c, 'cy.clash@example.com', ['bookings']);
    const D = { d1: day(10), d2: day(11), d3: day(12), d4: day(13), d9: day(20), past: day(-30) };
    await a.page.evaluate(async D => {
      const T = Date.now(), up = O.store.upsert;
      up('gear', { id: 'g1', name: 'TEAM-SECRET Light', qty: 3, updatedAt: T }); up('gear', { id: 'g2', name: 'TEAM-SECRET Camera', qty: 1, condition: 'repair', updatedAt: T });
      up('gear', { id: 'g3', name: 'Old tripod', qty: 1, condition: 'retired', updatedAt: T });
      up('crew', { id: 'c1', name: 'Jo Grip', updatedAt: T }); up('crew', { id: 'c2', name: 'Sam Sound', updatedAt: T });
      const bk = (id, o) => up('bookings', { id, title: 'Shoot ' + id, status: 'Confirmed', gear: [], crew: [], updatedAt: T, ...o });
      bk('bk1', { date: D.d1, endDate: D.d3, gear: ['g1'], gearQty: { g1: 2 }, crew: ['c1'] });
      bk('bk2', { date: D.d2, gear: ['g1'], gearQty: { g1: 1 }, crew: ['c1'] });
      bk('bk3', { date: D.d3, endDate: D.d4, gear: ['g1'], gearQty: { g1: 2 } });
      bk('bk4', { date: D.d1, endDate: D.d4, status: 'Cancelled', gear: ['g1'], gearQty: { g1: 3 }, crew: ['c1', 'c2'] });
      bk('bk5', { date: D.d1, endDate: D.d4, status: 'Archived', gear: ['g1'], gearQty: { g1: 3 }, crew: ['c2'] });
      bk('bk6', { date: D.d9, start: '09:00', end: '12:00', crew: ['c2'] });
      bk('bk7', { date: D.d9, start: '13:00', end: '17:00', crew: ['c2'] });
      bk('bk8', { date: D.d9, start: '11:00', end: '14:00', crew: ['c2'], gear: ['g2', 'g3'] });
      bk('bk9', { date: D.past, gear: ['g2'] });
      await O.settle();
    }, D);

    /* ---- the rule, worked out on the device ---- */
    const r = await b.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.store.db.bookings.length === 9 && O.store.db.gear.length === 3 && O.store.db.crew.length === 2; });
      const C = O.C = await import('./js/org/clash.js'), d = C.dataOf(O.store.db), f = id => C.find(O.store.db.bookings.find(x => x.id === id), d);
      const s = x => ({ gear: x.gear.map(g => g.id + ' ' + g.need + '/' + g.have + ' ' + g.with.map(w => w.id).join('+')), crew: x.crew.map(k => k.id + ' ' + k.with.map(w => w.id).join('+')), cond: x.cond.map(g => g.id + ' ' + g.condition) });
      return { bk1: s(f('bk1')), bk2: s(f('bk2')), bk3: s(f('bk3')), bk6: s(f('bk6')), bk8: s(f('bk8')), bk9: s(f('bk9')), bk4: s(f('bk4')) };
    });
    ok('an item owned 3 times is double-booked only on a day 4 are needed: bk1 (2) with bk3 (2) on their shared day, not with bk2 (2 + 1 = 3)', r.bk1.gear.join() === 'g1 4/3 bk3' && r.bk2.gear.length === 0 && r.bk3.gear.join() === 'g1 4/3 bk1', r);
    ok('the same crew card on two overlapping bookings is double-booked (bk1 and bk2 both have Jo)', r.bk1.crew.join() === 'c1 bk2' && r.bk2.crew.join() === 'c1 bk1', r);
    ok('cancelled and archived bookings count for nothing, and are never warned about themselves', !JSON.stringify([r.bk1, r.bk2, r.bk3]).includes('bk4') && !JSON.stringify(r).includes('bk5') && r.bk4.gear.length + r.bk4.crew.length === 0, r);
    ok('on one day, bookings whose times do not meet do not clash (9–12 and 13–17); one across both clashes with each', r.bk6.crew.join() === 'c2 bk8' && r.bk8.crew.join() === 'c2 bk6+bk7', r);
    ok('equipment in repair or retired on a booking not yet over is said; on a past booking it is not', r.bk8.cond.join() === 'g2 repair,g3 retired' && r.bk9.cond.length === 0, r);

    // Two others on the same day that do not meet each other are never out at once: the peak is over the times.
    const peak = await b.page.evaluate(() => {
      const C = O.C, g = [{ id: 'q', name: 'Panel', qty: 2 }], bk = (id, o) => ({ id, title: id, status: 'Confirmed', date: '2031-05-05', gear: ['q'], ...o });
      const all = [bk('A'), bk('B', { start: '09:00', end: '12:00' }), bk('C', { start: '13:00', end: '17:00' })], f = (id, list) => C.find(list.find(x => x.id === id), { bookings: list, gear: g }).gear.map(x => x.need + '/' + x.have + ' ' + x.with.map(w => w.id).join('+'));
      const more = [...all, bk('D', { start: '11:00', end: '14:00' })], multi = [bk('M', { endDate: '2031-05-06' }), bk('N', { start: '09:00', end: '10:00' }), bk('P', { date: '2031-05-06', start: '09:00', end: '10:00' })];
      return { A: f('A', all), B: f('B', all), Dm: f('A', more), D: f('D', more), M: f('M', multi) };
    });
    ok('an item owned twice, on one day all day and on two others 9–12 and 13–17: never 3 out at once, so no clash', peak.A.length === 0 && peak.B.length === 0, peak);
    ok('…one more at 11–14 meets the morning one and the afternoon one: 3 needed (at 11:00 or 13:00), never 4', ['3/2 B+D', '3/2 C+D'].includes(peak.Dm.join()) && peak.D.join() === '3/2 A+B', peak);
    ok('…over two days, the others on different days each count only on their own day', peak.M.length === 0, peak);

    /* ---- a whole department, and what a device cannot see ---- */
    const dept = await a.page.evaluate(async () => {
      const Dm = await import('./js/org/depts.js'); const d = await Dm.save(O.team, { name: 'Lighting', crew: ['c1'] }); await O.settle();
      const n = Dm.addToBooking(O.team, 'bk3', d.id); await O.settle();
      const C = await import('./js/org/clash.js'); return { n, crew: C.find(O.store.db.bookings.find(x => x.id === 'bk3'), C.dataOf(O.store.db)).crew.map(k => k.id + ' ' + k.with.map(w => w.id).join('+')) };
    });
    ok('a crew card a whole department put on a booking is double-booked too (Lighting onto bk3: Jo is on bk1)', dept.n === 1 && dept.crew.join() === 'c1 bk1', dept);
    const blind = await c.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); const x = O.store.db.bookings.find(y => y.id === 'bk3'); return x && x.crew.includes('c1'); });
      const C = await import('./js/org/clash.js'), d = C.dataOf(O.store.db), b1 = O.store.db.bookings.find(x => x.id === 'bk1');
      const r = C.find(b1, d), hid = C.find(b1, { ...d, seen: x => x.id !== 'bk2' });
      return { gear: r.gear.length, crew: C.lines(r, d.bookings), hid: C.lines(hid, d.bookings), crewHeld: d.crew.length };
    });
    ok('a member without Crew or Equipment: a crew clash is still said, without the name they cannot see; equipment they cannot open is not judged', blind.crewHeld === 0 && blind.gear === 0 && blind.crew.some(t => /^Someone on the crew is also on “Shoot bk2”/.test(t)), blind);
    ok('a booking this device may not show by name is "another booking"', blind.hid.some(t => /also on another booking/.test(t)) && !blind.hid.join().includes('Shoot bk2'), blind);

    /* ---- on the booking's page, and in the editor ---- */
    await b.page.evaluate(async () => { const sh = await import('./js/org/shell.js'); await sh.open(O.team, { front: true }); });
    const page = await b.page.evaluate(async () => {
      await window.logiGo('bookings'); const bk = await import('./js/pages/bookings.js');
      bk.openBooking('bk1'); await O.wait(() => document.querySelector('.bk-detail .org-clash'));
      const box = document.querySelector('.bk-detail .org-clash');
      return { text: box ? box.textContent : '', afterHero: !!(box && box.previousElementSibling && box.previousElementSibling.classList.contains('hero')), open: box ? [...box.querySelectorAll('button')].map(x => x.textContent) : [] };
    });
    ok('the booking\'s page says what is double-booked, under its summary, naming the other bookings', page.afterHero && /Double-booked/.test(page.text) && /TEAM-SECRET Light: 4 needed, 3 owned\. Also on “Shoot bk3”/.test(page.text) && /Jo Grip is also on “Shoot bk2”/.test(page.text) && page.open.includes('Open “Shoot bk3”'), page);
    const quiet = await b.page.evaluate(async () => { const bk = await import('./js/pages/bookings.js'); bk.openBooking('bk9'); await new Promise(r => setTimeout(r, 300)); return !!document.querySelector('.bk-detail .org-clash'); });
    ok('a booking with no clash (and only a past one with equipment in repair) says nothing', quiet === false);
    const edit = async (id, set, press = null) => b.page.evaluate(async ([id, set, press]) => {
      const bk = await import('./js/pages/bookings.js'); bk.openBooking(id); await O.wait(() => document.querySelector('.bk-detail'));
      [...document.querySelectorAll('.bk-detail .page-head button')].find(x => x.textContent === 'Edit').click();
      await O.wait(() => document.querySelector('.sheet form'));
      for (const [k, v] of Object.entries(set)) { const el = document.querySelector(`.sheet form [data-key="${k}"]`) || document.querySelector(`.sheet form [name="${k}"]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
      document.querySelector('.sheet form [type=submit]').click();
      await new Promise(r => setTimeout(r, 300));
      const asked = document.querySelector('.org-clash-sheet'), words = asked ? asked.textContent : '', saved = () => O.store.db.bookings.find(x => x.id === id);
      const before = JSON.stringify(saved());
      if (asked && press) { asked.querySelector(`[data-clash="${press}"]`).click(); await new Promise(r => setTimeout(r, 300)); }
      return { words, before, after: JSON.stringify(saved()), form: !!document.querySelector('.sheet form'), asked: !!asked };
    }, [id, set, press]);
    let e = await edit('bk9', { title: 'Shoot bk9 renamed' });
    ok('an edit that brings no clash saves at once, as before', !e.asked && /Shoot bk9 renamed/.test(e.after), e);
    e = await edit('bk1', { title: 'Shoot bk1 renamed' });
    ok('…and so does one to a booking whose clashes were there already (they are on its page)', !e.asked && /Shoot bk1 renamed/.test(e.after), e);
    e = await edit('bk7', { start: '10:00' }, 'back');
    ok('moving a booking onto a crew member\'s other booking asks first, before anything is saved, naming it', e.asked && /Sam Sound is also on/.test(e.words) && /“Shoot bk6”/.test(e.words) && /"start":"13:00"/.test(e.before), e);
    ok('…Change it opens the form again with what was typed, and nothing is saved', e.form && /"start":"13:00"/.test(e.after), e);
    await b.page.evaluate(() => { const f = document.querySelector('.sheet form'); if (f) f.closest('.sheet-back').remove(); });
    e = await edit('bk7', { start: '10:00' }, 'save');
    ok('…Save anyway saves it', e.asked && /"start":"10:00"/.test(e.after), e);
    const heard = await a.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); const x = O.store.db.bookings.find(y => y.id === 'bk7'); return x && x.start === '10:00'; }));
    ok('…and the team has it', heard === true);
    // Change it, then Save again: the form is the booking as saved, with what was typed. A dated call sheet moves with
    // the start date (2 days), as when nothing was asked.
    const D2 = { from: day(18), to: day(19), at: day(20), end: day(21) };
    const again = await b.page.evaluate(async D2 => {
      O.store.upsert('bookings', { id: 'bk10', title: 'Shoot bk10', status: 'Confirmed', date: D2.from, endDate: D2.to, crew: ['c2'], gear: [], callSheet: { schedule: [{ date: D2.from, time: '08:00', what: 'Load in' }, { date: D2.to, time: '08:00', what: 'Day two' }] }, updatedAt: Date.now() });
      await O.settle();
      const bk = await import('./js/pages/bookings.js'); bk.openBooking('bk10'); await O.wait(() => document.querySelector('.bk-detail'));
      [...document.querySelectorAll('.bk-detail .page-head button')].find(x => x.textContent === 'Edit').click();
      await O.wait(() => document.querySelector('.sheet form'));
      const set = (k, v) => { const el = document.querySelector(`.sheet form [data-key="${k}"]`) || document.querySelector(`.sheet form [name="${k}"]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
      set('date', D2.at); set('endDate', D2.end);
      const submit = async () => { document.querySelector('.sheet form [type=submit]').click(); await O.wait(() => document.querySelector('.org-clash-sheet')); };
      await submit(); document.querySelector('.org-clash-sheet [data-clash="back"]').click();
      await O.wait(() => document.querySelector('.sheet form') && !document.querySelector('.org-clash-sheet'));
      const shown = (document.querySelector('.sheet form [name="date"]') || document.querySelector('.sheet form [data-key="date"]')).value;
      await submit(); document.querySelector('.org-clash-sheet [data-clash="save"]').click();
      await O.wait(() => O.store.byId('bookings', 'bk10').date === D2.at);
      const x = O.store.byId('bookings', 'bk10'); return { shown, date: x.date, schedule: x.callSheet.schedule.map(r => r.date) };
    }, D2);
    ok('…Change it, then Save anyway: the form showed what was typed, and a dated call sheet moves with the start date as if nothing was asked', again.shown === D2.at && again.date === D2.at && again.schedule.join() === [D2.at, D2.end].join(), { again, D2 });
    const own = await b.page.evaluate(async () => { const r = window.logiHook && (await import('./js/org/space.js')); window.vdexTeam.show(false); await new Promise(x => setTimeout(x, 200)); const v = window.logiHook ? window.logiHook('booking-save', { id: 'x', date: '2030-01-01', crew: ['c2'] }, {}, () => {}, () => {}) : undefined; window.vdexTeam.show(true); return { r: !!r, v: v || false }; });
    ok('in the person\'s own space the editor saves as it always has (the shell answers nothing)', own.v === false, own);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
