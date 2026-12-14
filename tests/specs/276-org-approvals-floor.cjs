// Vdex for Organisations, the approvals floor (the owner's decision of 13 December; docs/organisations-design.md §15.15):
// once the admin turns approvals on, the admin's device tells the server the level a writer needs, and a device on an
// older Vdex (one whose pushes declare less, or nothing) changes nothing in the team until it updates. Its change stays
// on it, in Not saved, saying to update; it is not sent again by itself; it still reads; updated, it is let in at once
// (a move past Confirmed it made goes through the approval gate as it is sent);
// turning approvals off lifts the floor. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.floor@example.com');
    await B.joinTeam(org, a, b, 'bea.floor@example.com', ['bookings', 'crew']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.P = await import('./js/org/approvals.js'); O.M = await import('./js/org/members.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { for (const id of ['k1', 'k2']) d.bookings.push({ id, title: 'TEAM-SECRET ' + id, date: '2030-05-1' + id.slice(1), status: 'Quoted', crew: [], gear: [], kits: [], updatedAt: T0 }); }); await O.settle(); });
    await pull(b);
    // A device on an older Vdex: its pushes declare nothing (as every build before the floor), counted.
    await b.page.evaluate(() => { const x = O.team._, req = x.req; O.older = { req, pushes: 0 }; x.req = (name, o) => { if (name === 'push') { O.older.pushes++; const { reads: _r, ...body } = o.body; return req(name, { ...o, body }); } return req(name, o); }; });
    const edit = (d, id, patch) => d.page.evaluate(async ([id, patch]) => { await O.sync.pull(O.team); await O.settle(); const x = O.team._, rid = 'booking:' + id, row = x.rows.get(x.ridKey.get(rid)); const body = { ...row.body, ...patch, updatedAt: Date.now() }; x.local.set(rid, { body, text: x.sync.text('booking', body), base: { ver: row.ver, body: row.body }, at: Date.now() }); await O.outbox.record(O.team, rid); await O.settle(); }, [id, patch]);
    const onA = async id => { await pull(a); return a.page.evaluate(id => { const k = O.store.db.bookings.find(x => x.id === id); return { title: k.title, status: k.status }; }, id); };

    await edit(b, 'k1', { title: 'TEAM-SECRET k1, before the rule' });
    ok('before approvals are on, a device on an older Vdex writes as before', (await until(async () => (await onA('k1')).title === 'TEAM-SECRET k1, before the rule')) === true && (await b.page.evaluate(() => O.team.floor)) === 0);

    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: ['confirm'] }); O.P.keepAll(); await O.settle(); });
    const floors = await until(async () => { await pull(a); await pull(b); const f = [await a.page.evaluate(() => O.team.floor), await b.page.evaluate(() => O.team.floor)]; return f.every(n => n === 5) && f; });
    ok('turning approvals on, the admin\'s device names the floor to the server, and every device\'s pull says it', !!floors, floors);

    await edit(b, 'k2', { title: 'TEAM-SECRET k2, older', status: 'Confirmed' });
    const refused = await until(() => b.page.evaluate(() => { const i = O.team.notSaved().find(n => n.rid === 'booking:k2'); return i && { error: i.error, words: O.M.say(i.error, { team: O.team }), local: (O.team._.local.get('booking:k2') || {}).body, pushes: O.older.pushes }; }));
    ok('…then the older device\'s change is refused by the server, and moves to Not saved saying Vdex is out of date and to update it', !!refused && refused.error === 'proto' && /out of date/.test(refused.words) && /update/.test(refused.words), refused);
    ok('…kept on that device as it was made, to send once updated', !!refused && refused.local && refused.local.status === 'Confirmed' && refused.local.title === 'TEAM-SECRET k2, older', refused && refused.local);
    await sleep(4000);
    const loops = await b.page.evaluate(n => O.older.pushes - n, refused ? refused.pushes : 0);
    ok('…and not sent again by itself (no loop)', loops === 0, loops);
    const k2a = await onA('k2'), flagged = await a.page.evaluate(() => O.P.unapproved(O.team, O.store.db.bookings.find(x => x.id === 'k2')));
    ok('…so nothing of it reaches the team: the booking stays Quoted everywhere else, with nothing to flag', k2a.status === 'Quoted' && k2a.title === 'TEAM-SECRET k2' && !flagged, { k2a, flagged });
    await a.page.evaluate(async () => { O.store.update(d => { const k = d.bookings.find(x => x.id === 'k1'); k.title = 'TEAM-SECRET k1, by the admin'; k.updatedAt = Date.now(); }); await O.settle(); });
    const reads = await until(async () => { await pull(b); return b.page.evaluate(() => O.store.db.bookings.find(x => x.id === 'k1').title === 'TEAM-SECRET k1, by the admin'); });
    ok('…while it still reads what the team changes', reads === true);

    await edit(b, 'k1', { title: 'TEAM-SECRET k1, older again' });
    await until(() => b.page.evaluate(() => (O.team.notSaved().find(n => n.rid === 'booking:k1') || {}).error === 'proto'));
    await b.page.evaluate(async () => { O.team._.req = O.older.req; const i = O.team.notSaved().find(n => n.rid === 'booking:k1'); await O.team.retry(i.id); await O.settle(); });   // updated
    ok('a device that updates is let in at once: Try again sends what waited', (await until(async () => (await onA('k1')).title === 'TEAM-SECRET k1, older again')) === true);
    // …but what its older Vdex set to Confirmed without approval goes through the gate as it is sent: put back, not let in
    await b.page.evaluate(async () => { await O.P.refresh(O.team); const i = O.team.notSaved().find(n => n.rid === 'booking:k2'); await O.team.retry(i.id); await O.settle(); });
    const k2sent = await until(async () => { const k = await onA('k2'); return k.title === 'TEAM-SECRET k2, older' && k; });
    const k2b = await b.page.evaluate(() => ({ status: O.store.db.bookings.find(x => x.id === 'k2').status, left: O.team.notSaved().length }));
    const k2flag = await a.page.evaluate(() => O.P.unapproved(O.team, O.store.db.bookings.find(x => x.id === 'k2')));
    ok('…and a booking its older Vdex moved to Confirmed is sent at its stage before, as the editor would have put it back, never past approval', !!k2sent && k2sent.status === 'Quoted' && k2b.status === 'Quoted' && k2b.left === 0 && !k2flag, { k2sent, k2b, k2flag });

    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [] }); await O.settle(); });
    await b.page.evaluate(() => { const x = O.team._, req = O.older.req; x.req = (name, o) => { if (name === 'push') { const { reads: _r, ...body } = o.body; return req(name, { ...o, body }); } return req(name, o); }; });
    const lifted = await until(async () => { await pull(b); return b.page.evaluate(() => O.team.floor === 0); });
    await edit(b, 'k1', { title: 'TEAM-SECRET k1, approvals off' });
    ok('turning approvals off lifts the floor: an older Vdex writes again', lifted === true && (await until(async () => (await onA('k1')).title === 'TEAM-SECRET k1, approvals off')) === true);
    // Team Budget's approvals (approve.more) are kept only by a Vdex that reads them: the build before rewrites the rule
    // without them. So with any of them on, the floor is the level that reads them, and the build before (which reads 6
    // and declares 5 in its pushes) changes nothing in the team until it updates.
    await b.page.evaluate(() => { const x = O.team._, req = O.older.req; x.req = (name, o) => (name === 'push' ? req(name, { ...o, body: { ...o.body, reads: 5 } }) : req(name, o)); });
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [], more: ['claim'] }); await O.settle(); });
    const tbFloors = await until(async () => { await pull(a); await pull(b); const f = [await a.page.evaluate(() => O.team.floor), await b.page.evaluate(() => O.team.floor)]; return f.every(n => n === 7) && f; });
    ok('with a Team Budget approval on (and nothing else), the admin\'s device names the floor that reads it (BUDGET_READS, 7)', !!tbFloors, tbFloors);
    await edit(b, 'k1', { title: 'TEAM-SECRET k1, the build before' });
    const tbRefused = await until(() => b.page.evaluate(() => (O.team.notSaved().find(n => n.rid === 'booking:k1') || {}).error === 'proto'));
    ok('…then the build before, declaring less, is refused as out of date', tbRefused === true);
    await b.page.evaluate(async () => { O.team._.req = O.older.req; const i = O.team.notSaved().find(n => n.rid === 'booking:k1'); await O.team.retry(i.id); await O.settle(); });
    ok('…and this build, which declares what it reads, is let in', (await until(async () => (await onA('k1')).title === 'TEAM-SECRET k1, the build before')) === true);
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [], more: [] }); await O.settle(); });
    ok('…turning it off lifts the floor', (await until(async () => { await pull(b); return b.page.evaluate(() => O.team.floor === 0); })) === true);
    const settings = await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: ['confirm'] }); await O.settle(); await O.P.refresh(O.team); const el = document.createElement('div'); document.body.append(el); O.P.card(el, O.team); await new Promise(r => setTimeout(r, 300)); const btn = el.querySelector('[data-appr-settings]'); if (btn) btn.click(); await new Promise(r => setTimeout(r, 300)); const t = el.textContent; el.remove(); return t; });
    ok('the admin\'s What needs approval says older devices cannot change anything until they update', /older Vdex/.test(settings) && /update/.test(settings), settings.slice(0, 400));
    const leaks = org.logs.map(l => l.message).join('\n');
    ok('nothing of the team in the server\'s logs', !/TEAM-SECRET|@example/.test(leaks));
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    if (org) await org.stop().catch(() => {});
    await browser.close();
  }
})();
