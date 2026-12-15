// Vdex for Organisations, a booking's chat on a freelancer's and a guest's devices (B2, the owner's decision of 10
// December: "Let freelancers see the full set of messages"; design §9.1, §13.7). Once every admin's and member's device
// reads it (ROOM_READS), the admin's device puts the booking's room and its keys in the share, seals what was written
// before again under the room's key, and names who wrote there; the freelancer's device reads the whole chat, earlier
// messages included, and writes in it; the guest's reads and writes nothing; taken off the booking, the freelancer is
// out of the chat and the Bookings key changes, so what is written next is sealed with keys they never held. Real
// devices (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(200); } };

async function joinAs(org, b, email, mid) {
  const s = await B.signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === mid) || {};
  await b.page.evaluate(async ([tid, m]) => { const r = await O.space.join({ tid, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const roomText = (d, room) => d.page.evaluate(async r => (await O.sync.room(O.team, r)).map(m => m.text), room);
const say = (d, room, text) => d.page.evaluate(async ([r, t]) => { await O.outbox.message(O.team, { room: r, text: t }); return O.settle(); }, [room, text]);

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.fchat@example.com');
    await B.joinTeam(org, a, b, 'bea.fchat@example.com', ['bookings', 'crew']);
    await pull(b); await pull(a);
    let r = await until(() => a.page.evaluate(() => O.team.rolesReady && O.team.roomsReady), 15000);
    ok('every admin\'s and member\'s device says it reads booking rooms\' own keys (ROOM_READS): the team is ready', r === true);
    await a.page.evaluate(async () => {
      O.store.upsert('crew', { id: 'c1', name: 'Fred Free', role: 'Gaffer' });
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET crewed job', date: '2027-02-01', status: 'Confirmed', crew: ['c1'], gear: [], kits: [] });
      O.store.upsert('bookings', { id: 'b2', title: 'TEAM-SECRET other job', date: '2027-02-03', status: 'Confirmed', crew: [], gear: [], kits: [] });
      await O.settle();
    });
    await pull(b);
    const R = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b1')), R2 = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b2'));

    // ---- a message written while one device was on an older Vdex: sealed with the Bookings key
    r = await b.page.evaluate(async room => {
      const x = O.team._, keep = new Map([...x.devs].map(([d, v]) => [d, v.reads])); for (const v of x.devs.values()) v.reads = 2; // (as an older Vdex says)
      const ready = O.team.roomsReady; await O.outbox.message(O.team, { room, text: 'TEAM-SECRET before the switch' }); await O.settle();
      for (const [d, v] of x.devs) v.reads = keep.get(d); return ready;
    }, R);
    await say(a, R, 'TEAM-SECRET from the admin');
    await say(b, R2, 'TEAM-SECRET in another booking');
    ok('with a device on an older Vdex, a booking\'s message is sealed with the Bookings key as before', r === false, r);

    // ---- the freelancer, crewed on b1, and the guest, given b1
    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.fchat@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.fchat@example.com', fi.mid);
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gus.fchat@example.com', name: 'Gus', pages: [], role: 'guest', days: 5 }));
    await joinAs(org, g, 'gus.fchat@example.com', gi.mid);
    await a.page.evaluate(async ([fm, gm]) => { await O.team.admin.link(fm, { crew: 'c1' }); await O.team.admin.link(gm, { shares: ['b1'] }); await O.settle(); }, [fi.mid, gi.mid]);
    r = await until(async () => { await pull(a); await pull(f); const t = await roomText(f, R); return t.length >= 2 && t.includes('TEAM-SECRET before the switch') ? t : null; }, 40000);
    ok('the freelancer\'s device reads the whole chat of the booking they are crewed on, what was written before included', r && r.join('|') === 'TEAM-SECRET before the switch|TEAM-SECRET from the admin', r);
    r = await f.page.evaluate(async room => ({ ring: Object.keys(O.team._.ring), chats: O.team.sharedChats().map(c => c.room), names: O.team.sharedChats().map(c => Object.values(c.who).sort().join()) }), R);
    r.n = await f.page.evaluate(async () => { const C = await import('./js/org/chat.js'); await C.start(); return C.unread().bookings; });
    ok('…holding no Bookings key, only the room\'s, for that booking alone, with the names of those who wrote there', r.ring.length === 0 && r.chats.length === 1 && r.chats[0] === R && /TEAM-SECRET bea/.test(r.names[0]), r);
    ok('…and counts it unread on their Bookings count', r.n === 2, r);
    r = await f.page.evaluate(async room => { const R2x = room; let code = null; try { await O.sync.room(O.team, R2x); } catch (e) { code = e.code; } return (await O.sync.room(O.team, R2x)).length; }, R2);
    ok('…and nothing of another booking\'s chat', r === 0, r);

    await say(f, R, 'TEAM-SECRET from the freelancer');
    r = await until(async () => { await pull(b); const t = await roomText(b, R); return t.includes('TEAM-SECRET from the freelancer') ? t : null; });
    ok('the freelancer writes in it, and the member reads it', !!r, r);
    r = await b.page.evaluate(async room => (await O.sync.room(O.team, room)).find(m => m.text === 'TEAM-SECRET from the freelancer').mid, R);
    ok('…as the freelancer\'s own message', r === fi.mid, r);
    await say(b, R, 'TEAM-SECRET reply from bea');
    r = await until(async () => { await pull(f); const t = await roomText(f, R); return t.includes('TEAM-SECRET reply from bea') ? t : null; });
    ok('…and reads the replies', !!r, r);
    // a device on an older Vdex again for a while: what is written then is sealed with the Bookings key, and the
    // freelancer's device fetches it again once the admin's device has sealed it under the room's key
    await b.page.evaluate(async room => {
      const x = O.team._, keep = new Map([...x.devs].map(([d, v]) => [d, v.reads])); for (const v of x.devs.values()) v.reads = 2;
      await O.outbox.message(O.team, { room, text: 'TEAM-SECRET while one was older' }); await O.settle();
      for (const [d, v] of x.devs) v.reads = keep.get(d);
    }, R);
    await pull(f);
    r = await roomText(f, R);
    ok('…a message sealed with the Bookings key waits unread on the freelancer\'s device', !r.includes('TEAM-SECRET while one was older'), r);
    r = await until(async () => { await pull(a); await f.page.evaluate(() => { O.team._.refetchAt = null; }); await pull(f); const t = await roomText(f, R); return t.includes('TEAM-SECRET while one was older') ? t : null; }, 30000);
    ok('…until the admin\'s device has sealed it again under the room\'s key: then it is fetched again and read', !!r, r);

    // ---- the guest reads, and writes nothing
    r = await until(async () => { await pull(a); await pull(g); const t = await roomText(g, R); return t.length >= 4 ? t : null; }, 30000);
    ok('the guest given the booking reads its chat', r && r.includes('TEAM-SECRET from the freelancer') && r.includes('TEAM-SECRET before the switch'), r);
    r = await g.page.evaluate(async room => { const C = await import('./js/org/chat.js'); await C.start(); const el = document.createElement('div'); document.body.append(el); const off = C.slot(el, { room, title: 'x' }); await new Promise(res => setTimeout(res, 400)); const out = { text: el.textContent, box: !!el.querySelector('textarea') }; off(); el.remove(); return out; }, R);
    ok('…where the composer says a guest reads and does not write', /read this chat, not write/.test(r.text) && !r.box, r);
    await say(g, R, 'TEAM-SECRET from the guest');
    r = await g.page.evaluate(() => O.team.notSaved().map(i => i.error));
    ok('…and a message the guest tries is never taken (forbidden)', r.includes('forbidden'), r);

    // ---- Download everything on the freelancer's device: the chat shared with them, opened
    r = await f.page.evaluate(async room => { let n = 0, refused = 0; await O.sync.exportPages(O.team, p => { n += p.msgs.filter(m => m.room === room).length; refused += p.refused; }); return { n, refused }; }, R);
    ok('the freelancer\'s Download everything opens that chat\'s messages, refusing none', r.n >= 5 && r.refused === 0, r);
    // ---- the Shared with you card offers each booking's chat
    r = await f.page.evaluate(async () => { const R = await import('./js/org/roles-ui.js'); const el = document.createElement('div'); document.body.append(el); R.sharedCard(el, O.team); return { text: el.textContent, btn: !!el.querySelector('.org-chat-btn') }; });
    ok('the freelancer\'s Shared with you card has the booking\'s Chat button', r.btn && /TEAM-SECRET crewed job/.test(r.text), r);

    // ---- taken off the booking: out of the chat, and the Bookings key changes
    const e0 = await a.page.evaluate(() => O.team.state.scopes.bookings.e);
    await a.page.evaluate(async () => { const b1 = O.team.db.bookings.find(x => x.id === 'b1'); O.store.upsert('bookings', { ...b1, crew: [] }); await O.settle(); });
    r = await until(async () => { await pull(a); await pull(f); const v = await f.page.evaluate(() => O.team.sharedChats().length); return v === 0 ? 'gone' : null; }, 40000);
    ok('taken off the booking\'s crew, the freelancer\'s device leaves its chat', r === 'gone', r);
    r = await until(async () => { await pull(a); const e = await a.page.evaluate(() => O.team.state.scopes.bookings.e); return e > e0 ? e : null; }, 30000);
    ok('…and the admin\'s device changes the Bookings key, so what comes next is sealed with keys they never held', r > e0, [e0, r]);
    await pull(b); await say(b, R, 'TEAM-SECRET after they left');
    r = await f.page.evaluate(async room => { const x = O.team._; let code = null; try { await x.req('room', { params: { room } }); } catch (e) { code = e.code; } return code; }, R);
    ok('…and the server gives them none of it (not-found)', r === 'not-found', r);
    r = await until(async () => { await pull(a); await pull(g); const t = await roomText(g, R); return t.includes('TEAM-SECRET after they left') ? t : null; }, 40000);
    ok('the guest it is still shared with reads what comes after the new key (given it again)', !!r, r);

    // ---- the guest's end passes: a member's device takes them out by itself (its outbox's due work signs `lapse`),
    // the server drops what was shared with them, and the admin's device changes the Bookings key
    const gUntil = await a.page.evaluate(m => O.team.state.members[m].until, gi.mid), e1 = await a.page.evaluate(() => O.team.state.scopes.bookings.e);
    const sharesBefore = (await org.peek({ team: await a.page.evaluate(() => O.team.tid) })).count.shares;
    const FAR = gUntil - Date.now() + 3600e3;
    await org.skew(FAR);
    r = await b.page.evaluate(async ([far, mid]) => {
      const real = Date.now.bind(Date); O.realNow = real; Date.now = () => real() + far;
      await O.sync.pull(O.team, { why: 'test' }); await O.outbox.drain(O.team); await O.settle();
      const t = O.team, last = (await t._.db.all('log', { reverse: true, limit: 4 })).map(x => x.value.e.op + ':' + (x.value.e.by === t.me.did ? 'me' : 'other'));
      return { state: t.state.members[mid].state, last };
    }, [FAR, gi.mid]);
    const sharesAfter = (await org.peek({ team: await a.page.evaluate(() => O.team.tid) })).count.shares;
    ok('a guest whose end has passed is taken out by a member\'s device by itself (lapse, signed by its own due work)', r.state === 'gone' && r.last.includes('lapse:me'), r);
    ok('…and the server drops what was shared with them', sharesAfter < sharesBefore, [sharesBefore, sharesAfter]);
    r = await until(async () => { await pull(a); const e = await a.page.evaluate(() => O.team.state.scopes.bookings.e); return e > e1 ? e : null; }, 30000);
    ok('…and the admin\'s device changes the Bookings key, so what comes next is sealed with keys the guest never held', r > e1, [e1, r]);
    await b.page.evaluate(() => { Date.now = O.realNow; }); await org.skew(0);

    for (const d of [a, b, f, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
