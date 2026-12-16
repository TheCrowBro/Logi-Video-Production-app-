// Vdex for Organisations, the shoot days' rooms on a freelancer's and a guest's devices (B5b, idea 12; design §15.19).
// A day's room key is worked out from the Bookings key and the room's name (envelope.js roomKeyOf), so the admin's
// device gives a freelancer, in the share of a booking, only the keys of the days that name their crew card (a day that
// names nobody has the booking's whole crew) and a guest every day's; the server lets them into those rooms alone
// (cloudflare/org/unit.mjs). Put on a day, a freelancer reads all of its history (the key opens it); taken off it, the
// server lets them in no more and the Bookings key changes, so what is written next is sealed with keys they never held.
// Real devices (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(200); } };

async function joinAs(org, b, email, mid) {
  const s = await B.signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === mid) || {};
  await b.page.evaluate(async ([tid, m]) => { const r = await O.space.join({ tid, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const texts = (d, room) => d.page.evaluate(async r => (await O.sync.room(O.team, r)).filter(m => !m.pending).map(m => m.text), room);
const say = (d, room, text) => d.page.evaluate(async ([r, t]) => { await O.outbox.message(O.team, { room: r, text: t }); return O.settle(); }, [room, text]);
const raw = (d, room) => d.page.evaluate(async r => { try { return await O.team._.req('room', { params: { room: r }, quiet: true }); } catch (e) { return { code: e.code }; } }, room);
const chats = d => d.page.evaluate(() => O.team.sharedChats().map(c => c.room).sort());
const setDays = (a, list) => a.page.evaluate(async l => { const b1 = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...b1, unitDays: l }); await O.settle(); }, list);

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    const { tid } = await B.startTeam(org, a, 'ada.ushare@example.com');
    await B.joinTeam(org, a, b, 'bea.ushare@example.com', ['bookings', 'crew']);
    await pull(b); await pull(a);
    const DAYS = [{ id: 'd1', date: '2027-04-05' }, { id: 'd2', date: '2027-04-06', crew: ['c2'] }, { id: 'd3', date: '2027-04-07' }];
    await a.page.evaluate(async days => {
      O.store.upsert('crew', { id: 'c1', name: 'Fred Free', role: 'Grip' }); O.store.upsert('crew', { id: 'c2', name: 'Sue Staff', role: 'Camera' });
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET three day shoot', date: '2027-04-05', endDate: '2027-04-07', status: 'Confirmed', crew: ['c1', 'c2'], gear: [], kits: [], unitDays: days });
      await O.settle();
    }, DAYS);
    await pull(b);
    const R = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b1')), D1 = R + '.d1', D2 = R + '.d2', D3 = R + '.d3';
    await say(b, D2, 'TEAM-SECRET day two before Fred');
    await say(b, D1, 'TEAM-SECRET day one for Fred');

    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.ushare@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.ushare@example.com', fi.mid);
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gus.ushare@example.com', name: 'Gus', pages: [], role: 'guest', days: 5 }));
    await joinAs(org, g, 'gus.ushare@example.com', gi.mid);
    await a.page.evaluate(async ([fm, gm]) => { await O.team.admin.link(fm, { crew: 'c1' }); await O.team.admin.link(gm, { shares: ['b1'] }); await O.settle(); }, [fi.mid, gi.mid]);

    let r = await until(async () => { await pull(a); await pull(f); const c = await chats(f); return c.includes(D1) ? c : null; });
    ok('the freelancer\'s share of a booking carries the rooms of the shoot days that are theirs (days 1 and 3)', r && r.includes(D1) && r.includes(D3) && !r.includes(D2), r);
    r = await until(async () => { await pull(f); const t = await texts(f, D1); return t.length ? t : null; });
    ok('…and they read a day\'s chat, what was written before included', r && r[0] === 'TEAM-SECRET day one for Fred', r);
    r = await raw(f, D2);
    ok('…but the server gives them nothing of a day that is not theirs (not-found)', r.code === 'not-found', r);
    r = await f.page.evaluate(d2 => ({ ring: Object.keys(O.team._.ring), key: !!(O.team._.roomKeys && O.team._.roomKeys.get(d2)), days: (O.team.shared()[0] || {}).days }), D2);
    ok('…nor its key, and their device holds no Bookings key at all', r.ring.length === 0 && r.key === false, r);
    ok('…and the booking as shown to them lists their days, without the keys', Array.isArray(r.days) && r.days.map(d => d.id).join() === 'd1,d3' && r.days.every(d => !d.keys), r);
    await say(f, D1, 'TEAM-SECRET Fred on day one');
    r = await until(async () => { await pull(b); const t = await texts(b, D1); return t.includes('TEAM-SECRET Fred on day one') ? t : null; });
    ok('the freelancer writes in their day\'s chat, and the member reads it', !!r, r);
    r = await b.page.evaluate(async d1 => (await O.sync.room(O.team, d1)).find(m => m.text === 'TEAM-SECRET Fred on day one').mid, D1);
    ok('…as the freelancer\'s own message', r === fi.mid, r);

    // ---- the guest: every day, read only
    r = await until(async () => { await pull(a); await pull(g); const c = await chats(g); return c.includes(D2) ? c : null; });
    ok('the guest given the booking has every day\'s room', r && [D1, D2, D3].every(x => r.includes(x)), r);
    r = await until(async () => { await pull(g); const t = await texts(g, D2); return t.length ? t : null; });
    ok('…and reads them', r && r[0] === 'TEAM-SECRET day two before Fred', r);
    await say(g, D2, 'TEAM-SECRET from the guest');
    r = await g.page.evaluate(() => O.team.notSaved().map(i => i.error));
    ok('…and writes nothing there (forbidden)', r.includes('forbidden'), r);

    // ---- put on day two: its key, and all of its history
    await setDays(a, [DAYS[0], { ...DAYS[1], crew: ['c1', 'c2'] }, DAYS[2]]);
    r = await until(async () => { await pull(a); await pull(f); const t = await texts(f, D2); return t.length ? t : null; });
    ok('put on day two, the freelancer reads all of that day\'s chat, from before they were on it', r && r.includes('TEAM-SECRET day two before Fred'), r);

    // ---- taken off day one: out of its room, and the Bookings key changes
    const e0 = await a.page.evaluate(() => O.team.state.scopes.bookings.e);
    await setDays(a, [{ ...DAYS[0], crew: ['c2'] }, { ...DAYS[1], crew: ['c1', 'c2'] }, DAYS[2]]);
    r = await until(async () => { await pull(a); await pull(f); const c = await chats(f); return !c.includes(D1) ? c : null; });
    ok('taken off day one, the freelancer\'s device leaves its room (and keeps the others)', r && r.includes(D2) && r.includes(D3), r);
    r = await raw(f, D1);
    ok('…the server gives them nothing more of it (not-found)', r.code === 'not-found', r);
    r = await until(async () => { await pull(a); const e = await a.page.evaluate(() => O.team.state.scopes.bookings.e); return e > e0 ? e : null; });
    ok('…and the admin\'s device changes the Bookings key, so what comes next is sealed with keys they never held', r > e0, [e0, r]);
    r = await until(async () => { await pull(f); await pull(b); await say(b, D3, 'TEAM-SECRET day three after the change'); const t = await texts(f, D3); return t.includes('TEAM-SECRET day three after the change') ? t : null; });
    ok('…while the days still theirs carry on under the new key', !!r, r);

    // ---- a share's days count against the team's day of writes (a push's budget); put again unchanged, they cost nothing
    const peek = () => org.peek({ team: tid }), rest = async () => { for (let i = 0; i < 3; i++) { await pull(a); await sleep(300); } };
    await rest(); let p0 = await peek();
    await a.page.evaluate(async () => { const b1 = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...b1, notes: 'TEAM-SECRET a new note' }); await O.settle(); });
    await rest(); let p1 = await peek();
    ok('a booking changed but not its days: its shares are put again and their days cost nothing more than the booking\'s push', p1.writes - p0.writes <= 1 && p1.count.dayshares === p0.count.dayshares && p1.counter > p0.counter, [p0.writes, p1.writes, p0.count.dayshares, p1.count.dayshares]);
    await setDays(a, [{ ...DAYS[0], crew: ['c1', 'c2'] }, { ...DAYS[1], crew: ['c1', 'c2'] }, DAYS[2]]);
    await rest(); let p2 = await peek();
    ok('…a day put on a share counts as a write of the team\'s day', p2.count.dayshares === p1.count.dayshares + 1 && p2.writes - p1.writes >= 2, [p1.writes, p2.writes, p1.count.dayshares, p2.count.dayshares]);
    await org.set({ limits: { writesDay: p2.writes + 1 } });
    await setDays(a, [{ ...DAYS[0], crew: ['c2'] }, { ...DAYS[1], crew: ['c1', 'c2'] }, DAYS[2]]);
    await rest(); const p3 = await peek();
    ok('…and past the day\'s writes, a share whose days change is refused (busy-day): its days stay as they were', p3.count.dayshares === p2.count.dayshares, [p2.count.dayshares, p3.count.dayshares, p3.writes]);
    await org.set({ limits: { writesDay: null } });

    // ---- (review of B5b) an admin's device on an older Vdex puts the share again, without `days`: the server keeps the
    // share's day rows, and the freelancer's device keeps those days' rooms and what it holds of them
    r = await until(async () => { await pull(f); const c = await chats(f); return c.includes(D3) && (await texts(f, D3)).length ? c : null; });
    const before = r;
    r = await a.page.evaluate(async fm => {
      const x = O.team._, S = await import('./js/org/shares.js'), m = x.state.members[fm], devices = Object.fromEntries(Object.entries(m.devices).map(([did, d]) => [did, d.dh]));
      const b1 = O.store.byId('bookings', 'b1'), content = S.shareOf(b1, { mid: fm, team: 'T' }), blind = x.ring.bookings.blind;
      const item = await S.seal({ tid: x.tid, me: x.me, mid: fm, devices, content, blind, bid: 'b1', at: Date.now() });
      try { await x.req('shares', { body: { put: [item], del: [] }, quiet: true }); return 'put'; } catch (e) { return e.code; }
    }, fi.mid);
    await f.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); });
    const kept = await chats(f), keptText = await texts(f, D3);
    ok('a share put again by an older Vdex (no days) leaves the freelancer\'s device its days\' rooms and their history', r === 'put' && before && kept.includes(D3) && keptText.includes('TEAM-SECRET day three after the change'), [r, before, kept, keptText]);
    await until(async () => { await pull(a); await pull(f); return (await chats(f)).includes(D3); });

    // ---- the freelancer's email summary counts what is new in their days' rooms (review of B5b)
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '100' } });
    r = await f.page.evaluate(async () => { try { return (await O.team._.req('digest', { body: { how: 'daily' } })).digest; } catch (e) { return e.code; } });
    await sleep(50);
    await say(b, D3, 'TEAM-SECRET for the summary');
    await org.skew(864e5 + 36e5);
    await org.alarm({ team: tid }); await org.alarm({ team: tid }); await org.settle();
    const mails = org.mail.filter(m => m.to === 'fred.ushare@example.com' && /What is new in your team/.test(m.subject));
    ok('the freelancer\'s email summary counts the messages in their shoot days\' rooms', r && r.how === 'daily' && mails.length === 1 && /: 1 new message\./.test(mails[0].text) && !/TEAM-SECRET/.test(mails[0].text), [r, mails.map(m => m.text)]);
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: null }, skew: 0, reset: true });

    for (const d of [a, b, f, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
