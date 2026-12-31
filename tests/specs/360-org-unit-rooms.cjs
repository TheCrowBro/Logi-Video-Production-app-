// Vdex for Organisations, a chat room for each shoot day of a booking, the "unit" (B5b, idea 12; design §15.19): the
// rooms themselves. A day's room is the booking's room and the day's stable id (`b.<key>.d2`, proto.js dayOfRoom): a
// member with Bookings writes and reads there, sealed always with the room's own key (FLAGS.room); one without Bookings
// gets nothing of it; the sync answer lists it with its unread count; a booking has at most UNIT.rooms day rooms; every
// change there moves the booking room's change counter (a copy made before it is refused), and the booking's archive
// takes its days' messages with it. Real devices (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(200); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); });
const say = (d, room, text) => d.page.evaluate(async ([r, t]) => { await O.outbox.message(O.team, { room: r, text: t }); return O.settle(); }, [room, text]);
const texts = (d, room) => d.page.evaluate(async r => (await O.sync.room(O.team, r)).filter(m => !m.pending).map(m => m.text), room);
const raw = (d, room) => d.page.evaluate(async r => { try { return await O.team._.req('room', { params: { room: r }, quiet: true }); } catch (e) { return { code: e.code }; } }, room);

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const { tid } = await B.startTeam(org, a, 'ada.unit@example.com');
    await B.joinTeam(org, a, b, 'bea.unit@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cal.unit@example.com', ['crew']);
    await pull(b); await pull(c); await pull(a);
    await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET three days', date: '2027-03-01', endDate: '2027-03-03', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
    await pull(b);
    const R = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b1')), D2 = R + '.d2';

    let r = await a.page.evaluate(([room, d2]) => ({ scope: O.proto.scopeOfRoom(d2), day: O.proto.dayOfRoom(d2), name: O.proto.roomOfDay(room, 'd2'), bad: [room + '.d0', room + '.2', room + '.d1000', room + '.d2.d3'].map(O.proto.scopeOfRoom) }), [R, D2]);
    ok('a shoot day\'s room is named by its booking\'s room and the day\'s id, and is of the Bookings scope', r.scope === 'bookings' && r.day && r.day.booking === R && r.day.day === 'd2' && r.name === D2 && r.bad.every(x => x === null), r);

    await say(b, D2, 'TEAM-SECRET day two call moved');
    r = await until(async () => { await pull(a); const t = await texts(a, D2); return t.includes('TEAM-SECRET day two call moved') ? t : null; });
    ok('a member with Bookings writes in a day\'s room, and the admin reads it', !!r, r);
    r = await raw(a, D2);
    ok('…sealed with the room\'s own key (FLAGS.room), whatever the team\'s other devices read', r.msgs && r.msgs.length === 1 && (r.msgs[0].f & 2) === 2, r);
    r = await a.page.evaluate(d2 => (O.team.rooms().find(x => x.room === d2) || null), D2);
    ok('…and the sync answer lists the day\'s room with its unread count', r && r.n === 1 && r.seq === 1, r);
    r = await b.page.evaluate(() => O.team.notSaved().length);
    ok('…and nothing was refused', r === 0, r);

    await pull(c);
    r = await raw(c, D2);
    ok('a member without Bookings gets nothing of a day\'s room (not-found)', r.code === 'not-found', r);
    r = await c.page.evaluate(d2 => O.team.rooms().some(x => x.room === d2), D2);
    ok('…and their sync answer does not list it', r === false, r);

    // ---- at most UNIT.rooms day rooms a booking (here 3)
    await org.set({ limits: { unitRooms: 3 } });
    await say(b, R + '.d3', 'TEAM-SECRET day three');
    await say(b, R + '.d1', 'TEAM-SECRET day one');
    r = await b.page.evaluate(() => O.team.notSaved().map(i => i.error));
    ok('…a booking\'s day rooms up to its limit are taken', r.length === 0, r);
    await say(b, R + '.d4', 'TEAM-SECRET one day too many');
    r = await b.page.evaluate(() => O.team.notSaved().map(i => i.error));
    ok('…one more day room is refused (forbidden)', r.includes('forbidden'), r);
    await b.page.evaluate(async () => { for (const i of O.team.notSaved()) await O.team.discard(i.id); await O.settle(); });
    await say(b, R + '.d3', 'TEAM-SECRET a room that is there still takes messages');
    r = await b.page.evaluate(() => O.team.notSaved().length);
    ok('…while a room that is there still takes messages', r === 0, r);
    await org.set({ limits: { unitRooms: null } });

    // ---- the booking room's change counter moves with its days'
    const v0 = (await raw(a, R)).v;
    await say(b, D2, 'TEAM-SECRET later on day two');
    const v1 = (await raw(a, R)).v;
    ok('a message in a day\'s room moves its booking room\'s change counter (a copy made before it is refused)', v1 > v0, [v0, v1]);
    r = await a.page.evaluate(async v => { try { await O.team.admin.archive('b1', { how: 'device', size: 10, v }); return 'taken'; } catch (e) { return e.code + ':' + (e.body && e.body.why); } }, v0);
    ok('…so a copy of the booking made before it is refused (conflict, moved)', r === 'conflict:moved', r);

    // ---- an older Vdex (before B5b) copies the booking's own chat only, and says nothing of days: refused, nothing deleted
    const before = (await org.peek({ team: tid })).count.msgs;
    const old = (v, days) => a.page.evaluate(async ([v, days]) => {
      const x = O.team._, k = x.ridKey.get('booking:b1'), at = Date.now(), how = 'device', size = 10, keys = [k], dn = days === null ? {} : { days };
      try { return await x.req('archive', { body: { k, how, size, at, v, keys, ...dn, sig: await x.me.sign('archive', { t: x.tid, k, how, size, at, v, keys, ...dn }) }, quiet: true }); } catch (e) { return e.code + ':' + (e.body && e.body.why); }
    }, [v, days]);
    r = await old(v1, null);
    ok('an older Vdex\'s archive of a booking with day rooms (no `days`) is refused (proto, days)', r === 'proto:days', r);
    r = await old(v1, 2);
    ok('…and so is a copy that holds fewer day rooms than the server has (conflict, moved)', r === 'conflict:moved', r);
    ok('…and nothing was deleted', (await org.peek({ team: tid })).count.msgs === before, before);
    r = await texts(a, D2);
    ok('…the day\'s chat is still there', r.includes('TEAM-SECRET later on day two'), r);

    // ---- archived: its days' messages go with it
    r = await a.page.evaluate(async v => { try { return await O.team.admin.archive('b1', { how: 'device', size: 10, v, days: 3 }); } catch (e) { return { code: e.code }; } }, v1);
    const after = (await org.peek({ team: tid })).count.msgs;
    ok('archived, the booking takes its days\' messages with it', r.ok === true && before - after === 5, { r, before, after });
    await pull(b);
    r = await raw(b, D2);
    ok('…and a day\'s room of an archived booking is not-found', r.code === 'not-found', r);
    r = await b.page.evaluate(d2 => O.team.rooms().some(x => x.room === d2), D2);
    ok('…and leaves the sync answer', r === false, r);

    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
