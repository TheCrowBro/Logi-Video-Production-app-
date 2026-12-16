// Vdex for Organisations, a booking's shoot days (B5b, idea 12; design §15.19: js/org/unit.js). Each day has a stable id
// (`d1`, `d2`…), never its date, so a day that moves keeps its chat room: a booking moved by a week keeps Day 1 as d1; a
// day whose date stays keeps its id when others change; a new date gets a new id; a day left over is deleted (its room
// read-only) and comes back if its date does. The booking keeps the list (`unitDays`, shape.js), lined up by the
// booking editor's Save (the shell's 'booking-save' hook), and a device that reads a booking whose list no longer
// matches its dates lines it up the same way. Real devices against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(200); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); });
const ids = list => list.map(d => d.id + (d.gone ? '-' : '') + '@' + d.date.slice(5)).join(' ');

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.days@example.com');
    await B.joinTeam(org, a, b, 'bea.days@example.com', ['bookings', 'crew']);
    await pull(b); await pull(a);

    // ---- the days themselves (js/org/unit.js)
    let r = await a.page.evaluate(async () => {
      const U = await import('./js/org/unit.js'), bk = { id: 'x', date: '2027-01-11', endDate: '2027-01-13' };
      const one = U.days({ id: 'y', date: '2027-01-11' }), proj = U.days({ id: 'z', date: '2027-01-11', projectId: 'p1' });
      const first = U.days(bk);
      return { first: first.map(d => d.id + ':' + d.n + ':' + d.date).join(' '), one: one.length, proj: proj.map(d => d.id).join(), label: U.label(first[1]), room: U.roomOf('b.' + 'A'.repeat(22), first[1]) };
    });
    ok('a booking over three days has three shoot days, d1 to d3, by their place while it keeps no list', r.first === 'd1:1:2027-01-11 d2:2:2027-01-12 d3:3:2027-01-13', r);
    ok('…a one-day booking has none, and a one-day booking in a project has one', r.one === 0 && r.proj === 'd1', r);
    ok('…a day is named "Day 2, <its date>", and its room is the booking\'s room and its id', /^Day 2, /.test(r.label) && /12/.test(r.label) && r.room === 'b.' + 'A'.repeat(22) + '.d2', r);
    r = await a.page.evaluate(async () => {
      const U = await import('./js/org/unit.js'), ids = l => l.map(d => d.id + (d.gone ? '-' : '') + '@' + d.date.slice(5)).join(' ');
      const start = [{ id: 'd1', date: '2027-01-11' }, { id: 'd2', date: '2027-01-12' }, { id: 'd3', date: '2027-01-13', crew: ['c1'] }];
      const moved = U.align(start, ['2027-01-18', '2027-01-19', '2027-01-20']);
      const later = U.align(start, ['2027-01-12', '2027-01-13']);
      const longer = U.align(start, ['2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13']);
      const back = U.align(later, ['2027-01-11', '2027-01-12', '2027-01-13']);
      const many = U.days({ id: 'm', date: '2027-01-01', endDate: '2028-02-01' });
      const shift = U.align(start, ['2027-01-12', '2027-01-13', '2027-01-14']);
      const offA = ids(U.align(start, ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'])), offB = ids(U.align(start, ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-15'])), offA2 = ids(U.align(start, ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14']));
      return { offA, offB, offA2, taken: U.idOfDate('2027-01-14', new Set(['d232'])), shift: ids(shift), moved: ids(moved), crew: moved[2].crew, later: ids(later), longer: ids(longer), back: ids(back), many: many.length, again: ids(U.align(moved, ['2027-01-18', '2027-01-19', '2027-01-20'])) };
    });
    ok('a booking moved by a week keeps each day\'s id: Day 1 is still d1 (its room follows the day)', r.moved === 'd1@01-18 d2@01-19 d3@01-20' && r.crew && r.crew[0] === 'c1', r);
    ok('…moved by one day (two dates the same as before), still each day by its place', r.shift === 'd1@01-12 d2@01-13 d3@01-14', r);
    ok('…lined up again with the same dates, nothing changes', r.again === r.moved, r);
    ok('…a first day taken off is deleted (d1, its room kept read-only); the others keep theirs', r.later === 'd2@01-12 d3@01-13 d1-@01-11', r);
    ok('…a day put before the first gets a new id, from its date; the others keep theirs', r.longer === 'd228@01-10 d1@01-11 d2@01-12 d3@01-13', r);
    ok('…two devices offline that each add a different day give them two ids (never one room for two days), and the same day the same id', r.offA === 'd1@01-11 d2@01-12 d3@01-13 d232@01-14' && r.offB === 'd1@01-11 d2@01-12 d3@01-13 d233@01-15' && r.offA2 === r.offA, r);
    ok('…an id taken already is passed over', r.taken === 'd233', r);
    ok('…a deleted day whose date comes back has its room again', r.back === 'd1@01-11 d2@01-12 d3@01-13', r);
    ok('…a long booking has at most UNIT.rooms shoot days', r.many === 60, r);
    r = await a.page.evaluate(async () => { const S = await import('./js/org/shape.js'), base = { id: 'b9', date: '2027-01-11' }; return [S.check('booking', { ...base, unitDays: [{ id: 'd1', date: '2027-01-11', crew: ['c1'] }, { id: 'd2', date: '2027-01-12', gone: 1 }] }).ok, S.check('booking', { ...base, unitDays: [{ id: 'x1', date: '2027-01-11' }] }).ok, S.check('booking', { ...base, unitDays: [{ id: 'd1', date: '2027-01-11' }, { id: 'd1', date: '2027-01-12' }] }).ok, S.check('booking', { ...base, unitDays: [{ id: 'd1', date: 'soon' }] }).ok]; });
    ok('a booking\'s list of days is checked as it is read (shape.js): ids, dates, no id twice', r.join() === 'true,false,false,false', r);

    // ---- the booking editor's Save lines the list up (the shell's hook)
    await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2027-01-11', endDate: '2027-01-13', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
    await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); });
    r = await a.page.evaluate(async () => {
      const b = O.store.byId('bookings', 'b1');
      if (typeof window.logiHook !== 'function') return { hook: false };
      window.logiHook('booking-fields', b);
      await O.wait(async () => { const v = { ...b }; window.logiHook('booking-save', v, b, () => {}, () => {}); return !!v.unitDays; }, 5000);
      const v = { ...b, endDate: '2027-01-14' };
      window.logiHook('booking-save', v, b, () => {}, () => {});
      O.store.upsert('bookings', v); await O.settle();
      return { hook: true, kept: O.store.byId('bookings', 'b1').unitDays };
    });
    ok('the booking editor\'s Save keeps the days\' list, lined up: its end a day later, d1 to d3 keep their dates and the new one has its date\'s id', r.hook && r.kept && ids(r.kept) === 'd1@01-11 d2@01-12 d3@01-13 d232@01-14', r);
    r = await until(async () => { await pull(b); return b.page.evaluate(async () => { const U = await import('./js/org/unit.js'), bk = O.store.byId('bookings', 'b1'); return bk && bk.unitDays ? U.days(bk).map(d => d.id + '@' + d.date.slice(5)).join(' ') : null; }); });
    ok('…and another device reads the same days', r === 'd1@01-11 d2@01-12 d3@01-13 d232@01-14', r);
    // a change of dates that did not go through the editor (an older Vdex): read lined up all the same
    r = await b.page.evaluate(async () => { const U = await import('./js/org/unit.js'), bk = O.store.byId('bookings', 'b1'), moved = { ...bk, date: '2027-01-18', endDate: '2027-01-21' }, cut = { ...bk, date: '2027-01-12' }; return [U.days(moved), U.days(cut)].map(l => l.map(d => d.id + (d.gone ? '-' : '') + '@' + d.date.slice(5)).join(' ')); });
    ok('a booking whose dates changed without its list (an older Vdex) is lined up as it is read, the same way: moved whole, each day by its place', r[0] === 'd1@01-18 d2@01-19 d3@01-20 d232@01-21', r);
    ok('…its first day taken off, that day deleted', r[1] === 'd2@01-12 d3@01-13 d232@01-14 d1-@01-11', r);

    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
