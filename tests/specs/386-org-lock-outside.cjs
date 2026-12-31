// Vdex for Organisations, a freelancer's and a guest's word on their own lock (B5d as the owner changed it; docs/organisations-design.md §15.21):
// they hold no team key and write no dev: record, so while the team has a lock rule their devices give the server their
// word sealed for every admin's device and their own (GET/POST /t/:t/lockword, cloudflare/org/lockword.mjs), never the
// PIN, and signed inside the box by the device, so the server, which stores it, can neither forge one nor pass an older
// one off as new to a device that has seen newer. The server keeps it against their member and device: a freelancer or
// guest writes only their own device's word, sealed only for admins' devices and their own, within LOCK.wordChars a box
// and LOCK.wordsDay writes a day (then the device waits until the server says), counted in the team's text quota; an
// admin reads every word, the person their own, a member none. It goes with the device (removal, dropping one of two,
// leaving, a guest's lapse, written or not), when they become a member, and when the rule is off. The admin's Device
// lock card lists their devices in words, asks the server once and then at most every 15 seconds, and says when it could
// not ask.
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const raw = (d, body) => d.page.evaluate(async b => { try { return await O.team._.req('lockword', b ? { body: b, quiet: true } : { quiet: true }); } catch (e) { return { code: e.code, why: e.extra && e.extra.why }; } }, body);
const words = d => d.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); return Object.fromEntries(await m.outsideWords(O.team, true)); });
const report = d => d.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const r = await m.report(O.team); await O.settle(); return r; });
async function joinAs(org, b, email, mid) {
  const s = await B.signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === mid) || {};
  await b.page.evaluate(async ([tid, m]) => { const r = await O.space.join({ tid, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}

(async () => {
  // The table is never made inside a caller's transaction (dropDevice's in the log's, the rule's end in the push's): a
  // rollback would undo it and leave the object believing it there. Taking words away where there is no table does nothing.
  {
    const { lockwordForget } = await import(pathToFileURL(path.join(ROOT, 'cloudflare/org/lockword.mjs')).href);
    const fake = there => { const t = { said: [], use: 0, sql: { exec: (q, ...a) => { t.said.push(q); return /sqlite_master/.test(q) ? (there ? [{ name: 'lockword' }] : []) : /SUM\(LENGTH\(box\)\)/.test(q) ? [{ n: 40 }] : []; } }, addUsage: n => { t.use += n; } }; t.all = (q, ...a) => [...t.sql.exec(q, ...a)]; t.lockwordTable = () => { if (!t.lwMade) t.sql.exec('CREATE TABLE IF NOT EXISTS lockword (…)'); t.lwMade = true; }; t.one = (q, ...a) => t.all(q, ...a)[0] || null; return t; };
    const none = fake(false), some = fake(true);
    for (const t of [none, some]) { try { lockwordForget(t, { did: 'd_x' }); } catch (e) { t.said.push('threw ' + e.message); } }
    ok('taking a word away makes no table (inside a caller\'s transaction a rollback would undo it), and with none there deletes nothing', !none.said.some(q => /CREATE/.test(q)) && !none.said.some(q => /DELETE/.test(q)) && !none.lwMade, none.said);
    ok('…with the table there, it deletes and gives back what the words held to the team\'s text quota', !some.said.some(q => /CREATE/.test(q)) && some.said.some(q => /DELETE FROM lockword WHERE did = \?/.test(q)) && some.use === -40, some);
  }

  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, lockWordsDay: 12 } });
    const a = await B.device(browser), c = await B.device(browser), f = await B.device(browser), f2 = await B.device(browser), g = await B.device(browser), k = await B.device(browser), l = await B.device(browser);
    const { tid } = await B.startTeam(org, a, 'ada.lockout@example.com');
    await B.joinTeam(org, a, c, 'cy.lockout@example.com', ['bookings']);
    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.lockout@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.lockout@example.com', fi.mid);
    // Fred's second device: it asks, the admin lets it in
    const s2 = await B.signIn(org, f2, 'fred.lockout@example.com', 'join');
    await f2.page.evaluate(async ([t, m]) => { await O.space.join({ tid: t, mid: m }); }, [s2.tid || tid, s2.mid || fi.mid]);
    await a.page.evaluate(async m => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.notices().some(n => n.kind === 'join') || Object.keys(O.team._.state.members[m].devices).length === 2; }, 15000); const n = O.team.notices().find(x => x.kind === 'join'); if (n) await O.team.admin.admit(n.req); await O.settle(); }, fi.mid);
    await f2.page.evaluate(async () => { O.team = await O.space.join.wait(); O.space.show(true); await O.settle(); });
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gus.lockout@example.com', name: 'Gus', pages: ['bookings'], role: 'guest', days: 5 }));
    await joinAs(org, g, 'gus.lockout@example.com', gi.mid);
    const ki = await a.page.evaluate(() => O.team.admin.invite({ email: 'kit.lockout@example.com', name: 'Kit', pages: ['bookings'], role: 'guest', days: 2 }));
    await joinAs(org, k, 'kit.lockout@example.com', ki.mid);
    const li = await a.page.evaluate(() => O.team.admin.invite({ email: 'lou.lockout@example.com', name: 'Lou', pages: ['bookings'], role: 'guest', days: 4 }));
    await joinAs(org, l, 'lou.lockout@example.com', li.mid);
    const did = {}; for (const [n, d] of Object.entries({ a, c, f, f2, g, k, l })) { await pull(d); did[n] = await d.page.evaluate(() => O.team._.me.did); }
    const peek = async () => (await org.peek({ team: tid })) || {};
    const rowsNow = async () => ((await peek()).count || {}).lockword || 0, textNow = async () => ((await peek()).usage || {}).text || 0;

    ok('with no rule, a freelancer\'s device gives no word, and the server takes none', (await report(f)) === false && (await raw(f, { box: { [did.a]: 'AAAA' } })).code === 'bad-request');

    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off' }); await O.settle(); O.lock = await import('./js/lock.js'); await O.lock.setPin('13572468'); O.lock.setOption({ autoLock: 5 }); });
    // Fred's devices keep to it: a PIN of 8 digits, locking after 5 minutes. Gus's has no PIN.
    for (const d of [f, f2]) await d.page.evaluate(async () => { O.lock = await import('./js/lock.js'); await O.lock.setPin('24681357'); O.lock.setOption({ autoLock: 5 }); await O.sync.pull(O.team); const s = await import('./js/org/shell.js'); await s.open(O.team); await O.settle(); });
    await g.page.evaluate(async () => { await O.sync.pull(O.team); const s = await import('./js/org/shell.js'); await s.open(O.team); await O.settle(); });
    const mine = await until(async () => { const r = await raw(f); return r && Array.isArray(r.words) && r.words.length === 2 ? r : false; });
    const w = mine && mine.words.find(x => x.did === did.f);
    ok('a freelancer\'s device, while the team has a rule, gives the server its word, sealed for the admin\'s device and its own, and no PIN in it', !!w && w.mid === fi.mid && typeof w.box === 'string' && !/after|pin|2468/i.test(w.box) && JSON.stringify(w.to) === JSON.stringify([did.a, did.f, did.f2].sort()), mine);
    ok('…and the freelancer\'s second device, and the guest\'s', !!mine && mine.words.some(x => x.did === did.f2) && !!(await until(async () => { const r = await raw(g); return r && r.words && r.words.length === 1 && r.words[0].did === did.g; })));

    await pull(a);
    const seen = await until(async () => { const m = await words(a); return m[did.f] && m[did.g] && m[did.f2] ? m : false; });
    ok('the admin reads the freelancer\'s word: lock on, after 5 minutes, the PIN long enough, the PIN only, keeping to the rule', !!seen && seen[did.f].on === true && seen[did.f].after === 5 && seen[did.f].pin === true && seen[did.f].bio === 'off' && seen[did.f].ok === true && !/2468/.test(JSON.stringify(seen)), seen);
    ok('…and the guest\'s: no PIN, not keeping to it', !!seen && seen[did.g].on === false && seen[did.g].ok === false, seen);
    ok('the freelancer reads their own word back; a member reads none and gets no row', (await words(f))[did.f] && (await raw(c)).words.length === 0 && Object.keys(await words(c)).length === 0);
    ok('the admin\'s answer carries only its own box of each word, not who else may read it', (await raw(a)).words.every(x => typeof x.box === 'string' && x.to === undefined), await raw(a));

    // A server that has been taken over stores the box: it can seal a box for the admin's device, but not sign as the device.
    const forged = await a.page.evaluate(async ([fd, rule]) => {
      const K = await import('./js/org/keys.js'), m = await import('./js/org/devlock-admin.js'), x = O.team._, at = Date.now() + 9e6;
      const word = { did: fd, tid: x.tid, on: true, after: 1, pin: true, bio: 'off', ok: true, rule, at };
      const seal = async o => K.sealFor({ toDh: x.me.pub.dh, bytes: new TextEncoder().encode(JSON.stringify(o)), aad: 'vdex-org devlock\n' + x.tid + '\n' + fd + '\n' + x.me.did });
      const boxes = [await seal(word), await seal({ ...word, sig: await x.me.sign((await import('./js/org/proto.js')).SIGN.lockword ? 'lockword' : 'rec', word) })], out = [];
      const req = x.req; let i = 0;
      x.req = async (n, o) => { if (n !== 'lockword') return req(n, o); const got = await req(n, o); return { words: got.words.map(v => (v.did === fd ? { ...v, box: boxes[i] } : v)) }; };
      try { for (i = 0; i < boxes.length; i++) { const got = await m.outsideWords(O.team, true); const s = got.get(fd); out.push(s ? s.at === at : false); } } finally { x.req = req; }
      return out;
    }, [did.f, await a.page.evaluate(() => O.team.lock.at)]);
    ok('a box the server made itself (unsigned, or signed by another device) is not shown as the device\'s word', JSON.stringify(forged) === '[false,false]', forged);

    // The server's checks.
    ok('a member\'s device may not write a word here (theirs is in its own record)', (await raw(c, { box: { [did.a]: 'AAAA' } })).code === 'forbidden');
    const before = (await raw(a)).words.find(x => x.did === did.f);
    const bad = [{ box: { [did.c]: 'AAAA' } }, { box: { [did.g]: 'AAAA' } }, { box: { d_nothere00000000000000: 'AAAA' } }, { box: { [did.a]: 'x'.repeat(5000) } }, { box: { [did.a]: 'not base64!' } }, { box: {} }, { box: 'AAAA' }, { box: { [did.a]: 'AAAA' }, mid: gi.mid }];
    const said = []; for (const b of bad) said.push((await raw(f, b)).code);
    ok('a freelancer may seal it only for admins\' devices and their own, within the size, and names no one else (another member\'s or guest\'s device, a device not in the team, an over-long or ill-formed box, an empty one, one more field)', said.every(s => s === 'bad-request'), said);
    const after = (await raw(a)).words.find(x => x.did === did.f);
    ok('what is refused changes nothing: the word stays as written, box for box', !!before && !!after && before.box === after.box && before.at === after.at, [before, after]);
    ok('a guest may always take their word back', (await raw(g, { box: null })).ok === true && (await raw(g)).words.length === 0);

    // An older word served again (the person has since loosened their lock) is not taken over the newer one already seen.
    const w1 = (await raw(a)).words.find(x => x.did === did.f).box;
    await f.page.evaluate(async () => { O.lock.setOption({ autoLock: 60 }); await O.settle(); });
    const loose = await until(async () => { await report(f); const m = await words(a); return m[did.f] && m[did.f].after === 60 ? m[did.f] : false; });
    const replayed = await a.page.evaluate(async ([fd, box]) => {
      const m = await import('./js/org/devlock-admin.js'), x = O.team._, req = x.req;
      x.req = async (n, o) => { if (n !== 'lockword') return req(n, o); const got = await req(n, o); return { words: got.words.map(v => (v.did === fd ? { ...v, box } : v)) }; };
      try { const s = (await m.outsideWords(O.team, true)).get(fd); return s ? { after: s.after, ok: s.ok } : null; } finally { x.req = req; }
    }, [did.f, w1]);
    ok('(the freelancer loosens their lock: the admin reads the new word, not keeping to the rule)', !!loose && loose.ok === false, loose);
    ok('an older word served again is not taken over the newer one this device has seen', !!replayed && replayed.after === 60 && replayed.ok === false, replayed);
    await f.page.evaluate(async () => { O.lock.setOption({ autoLock: 5 }); await O.settle(); });
    await until(async () => { await report(f); const m = await words(a); return m[did.f] && m[did.f].after === 5; });

    // The admin's card on the Team page.
    await a.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const el = document.createElement('div'); el.id = 'lock-card'; document.getElementById('app').append(el); O.asked = 0; const x = O.team._, req = x.req; O.unReq = () => { x.req = req; }; x.req = async (n, o) => { if (n === 'lockword' && !(o && o.body)) O.asked++; return req(n, o); }; O.offCard = m.card(el, O.team); });
    const listed = await until(async () => { const t = await a.page.evaluate(() => document.getElementById('lock-card').innerText); return /\(Fred\)[\s\S]*locks after 5 minutes[\s\S]*Keeps to the rule/.test(t) ? t : false; });
    ok('the admin\'s card lists the freelancer\'s device in words, as a member\'s', !!listed && !/Does not say/.test(listed), listed || await a.page.evaluate(() => document.getElementById('lock-card').innerText));
    ok('…the guest\'s without a word as one with none yet, and the honest words say guests\' and freelancers\' devices are seen too', /\(Gus\)[\s\S]*No word yet/.test(listed || '') && await a.page.evaluate(() => /guests’ and freelancers’ devices too/.test(document.getElementById('org-lock-honest').textContent)));
    const syncs = await a.page.evaluate(async () => { const was = O.asked; for (let i = 0; i < 6; i++) { O.team._.emit('sync', { why: 'test', recs: [], rooms: [] }); await new Promise(r => setTimeout(r, 120)); } await new Promise(r => setTimeout(r, 600)); return O.asked - was; });
    ok('the open card does not ask the server again at each pull of a busy team (at most every 15 seconds)', syncs === 0, syncs);
    await a.page.evaluate(() => { O.offCard(); O.unReq(); });
    const failed = await a.page.evaluate(async () => {
      const m = await import('./js/org/devlock-admin.js'), x = O.team._, req = x.req, el = document.getElementById('lock-card');
      x.req = async (n, o) => { if (n === 'lockword') { const e = new Error('server'); e.code = 'server'; throw e; } return req(n, o); };
      el.replaceChildren(); const off = m.card(el, O.team);
      try { return await O.wait(() => (/\(Fred\)/.test(el.innerText) ? el.innerText : false), 8000); } finally { off(); x.req = req; }
    });
    ok('when the card could not ask the server, it says so for freelancers\' and guests\' devices (not "no word yet")', /\(Fred\)[^\n]*\n+[^\n]*Could not ask the server/.test(failed || '') && !/\(Fred\)[^\n]*\n+[^\n]*No word yet/.test(failed || ''), failed);

    // A device the rule closes sends nothing.
    const shutSent = await g.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const was = O.team._.shut; O.team._.shut = true; O.team._.lockWord = undefined; let sent = false; const req = O.team._.req; O.team._.req = async (...a) => { if (a[0] === 'lockword') sent = true; return req(...a); }; const r = await m.report(O.team); O.team._.req = req; O.team._.shut = was; return { r, sent }; });
    ok('a device the rule has closed gives no word (nothing goes from it)', shutSent.r === false && shutSent.sent === false, shutSent);

    // It goes with them.
    await g.page.evaluate(async () => { O.team._.lockWord = undefined; await O.sync.pull(O.team); });
    ok('(the guest gives their word again)', !!(await until(async () => (await report(g)) === true || (await raw(g)).words.length === 1)) && (await raw(a)).words.some(x => x.did === did.g));
    await a.page.evaluate(async mid => { await O.team.admin.remove(mid); await O.settle(); }, gi.mid);
    ok('a guest removed from the team: their word goes with them', !!(await until(async () => !(await raw(a)).words.some(x => x.did === did.g))));
    await a.page.evaluate(async d => { await O.team.admin.drop(d); await O.settle(); }, did.f2);
    ok('one of a freelancer\'s two devices removed: its word goes, the other\'s stays', !!(await until(async () => { const ws = (await raw(a)).words; return !ws.some(x => x.did === did.f2) && ws.some(x => x.did === did.f); })));
    await pull(f); await until(async () => { await report(f); const r = await raw(f); return r.words.length === 1 && JSON.stringify(r.words[0].to) === JSON.stringify([did.a, did.f].sort()); });
    await a.page.evaluate(async mid => { await O.team.admin.role(mid, { role: 'member', pages: ['bookings'] }); await O.settle(); }, fi.mid);
    ok('a freelancer made a member: their word here goes (they write it in their own record now)', !!(await until(async () => !(await raw(a)).words.some(x => x.did === did.f))));
    await until(async () => { await pull(f); await pull(a); return a.page.evaluate(() => O.team.rolesReady); }, 30000);
    await f.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); await m.report(O.team).catch(() => {}); await O.settle(); });
    await a.page.evaluate(async mid => { await O.team.admin.role(mid, { role: 'freelancer', pages: [] }); await O.settle(); }, fi.mid);
    await f.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
    ok('made a freelancer again, the device gives its word again (what it last gave, as it remembers it, is not taken for what the server has)', !!(await until(async () => { await report(f); return (await raw(a)).words.some(x => x.did === did.f); })));

    // The server let the word go without this device seeing it happen: it asks again within the hour.
    ok('(the freelancer takes their word back by hand; the device, remembering what it gave, does not write)', (await raw(f, { box: null })).ok === true && (await report(f)) === false && !(await raw(a)).words.some(x => x.did === did.f));
    await f.page.evaluate(() => { O.team._.lockWordAt -= 2 * 3600e3; });
    ok('what a device remembers giving is asked of the server again after an hour, and the word given again', (await report(f)) === true && (await raw(a)).words.some(x => x.did === did.f));

    // The day's cap: exactly LOCK.wordsDay words a person a day; then the device waits until the server says.
    const t0 = await textNow(), kbox = { [did.a]: 'AAAA', [did.k]: 'AAAA' }, klen = JSON.stringify(kbox).length;
    const n = []; for (let i = 0; i < 14; i++) { n.push((await raw(k, { box: kbox })).code || 'ok'); if (i === 0) n.push(await textNow()); }
    const t1 = n.splice(1, 1)[0];
    ok('a person writes exactly LOCK.wordsDay words a day (all their devices together), then busy-day until tomorrow', JSON.stringify(n) === JSON.stringify([...Array(12).fill('ok'), 'busy-day', 'busy-day']), n);
    ok('a word is counted in the team\'s text quota as it is written, once however often it is written again', t1 === t0 + klen && (await textNow()) === t0 + klen, [t0, t1, klen, await textNow()]);
    const capped = await k.page.evaluate(async () => {
      const m = await import('./js/org/devlock-admin.js'), x = O.team._, req = x.req; let sent = 0;
      await O.sync.pull(O.team);
      x.req = async (n, o) => { if (n === 'lockword') sent++; return req(n, o); };
      try { const r1 = await m.report(O.team).catch(e => 'threw ' + e.code), s1 = sent; const r2 = await m.report(O.team).catch(e => 'threw ' + e.code); return { r1, r2, first: s1, second: sent - s1 }; } finally { x.req = req; }
    });
    ok('a device told busy-day does not ask again until the server said: the next report sends nothing', capped.r1 === false && capped.second === 0 && capped.r2 === false, capped);
    ok('(the freelancer\'s word is still there)', (await raw(a)).words.some(x => x.did === did.f));

    // A guest's time ends: their word goes, whether or not a device has yet written the lapse.
    ok('(the second guest gives a word too)', (await raw(l, { box: { [did.a]: 'AAAA', [did.l]: 'AAAA' } })).ok === true);
    const r0 = await rowsNow(), tl = await textNow();
    await org.skew(3 * 86400e3);   // (past Kit's end, not Lou's; no device has written Kit's lapse: every device's clock is behind)
    ok('(past a guest\'s end, before the lapse is written, their row is still kept)', r0 >= 3 && (await rowsNow()) === r0, [r0, await rowsNow()]);
    const afterEnd = await raw(a);
    ok('past a guest\'s end, before any device writes the lapse: the admins are not given their word, and the server lets it go', Array.isArray(afterEnd.words) && !afterEnd.words.some(x => x.did === did.k) && (await rowsNow()) === r0 - 1, [afterEnd, r0, await rowsNow()]);
    const t2 = await textNow();
    ok('…and what it held leaves the team\'s text quota', t2 === tl - klen, [tl, klen, t2]);
    await org.skew(5 * 86400e3);   // (past Lou's end too)
    await a.page.evaluate(async () => { const real = Date.now.bind(Date); Date.now = () => real() + 5 * 86400e3; await O.sync.pull(O.team); await O.settle(); });
    const lapsed = await until(async () => a.page.evaluate(async m => { await O.sync.pull(O.team); await O.outbox.drain(O.team); await O.settle(); return O.team._.state.members[m].state === 'gone'; }, li.mid));
    ok('a guest whose lapse a device wrote: their word goes with it, before any admin asks', !!lapsed && (await rowsNow()) === r0 - 2, [lapsed, r0, await rowsNow()]);

    // With calendar links stopped too (B5d, the calendar-links choice): the freelancer's device, a current Vdex, still
    // gives its word past the stricter version check, and the card shows the rule, the choice, then each device's word.
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off', feeds: 'stop' }); await O.settle(); });
    const stopCard = await until(async () => {
      await report(f);
      return a.page.evaluate(async () => {
        const m = await import('./js/org/devlock-admin.js'), el = document.getElementById('lock-card'); el.replaceChildren(); const off = m.card(el, O.team);
        try { return await O.wait(() => (/\(Fred\)[\s\S]*Keeps to the rule/.test(el.innerText) ? { t: el.innerText, feeds: (document.getElementById('org-lock-feeds') || {}).value } : false), 4000).catch(() => false); } finally { off(); }
      });
    });
    const at = (s, re) => { const i = s.search(re); return i < 0 ? Infinity : i; }, st = stopCard ? stopCard.t : '';
    ok('with calendar links stopped too, the card says so with the rule, then the choice (set to Stop), then the freelancer\'s word, still keeping to the rule', !!stopCard && stopCard.feeds === 'stop' && at(st, /Calendar links stop while it is on/) < at(st, /Calendar links while the lock is required/) && at(st, /Calendar links while the lock is required/) < at(st, /\(Fred\)/) && at(st, /\(Fred\)/) < Infinity, stopCard);

    // The freelancer leaves (while calendar links are stopped).
    await f.page.evaluate(async () => { await O.space.leave().done; });
    ok('a freelancer who leaves: their word goes with them', !!(await until(async () => !(await raw(a)).words.some(x => x.did === did.f) && (await rowsNow()) === 0)));
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    ok('with the rule off, every word goes from the server', !!(await until(async () => (await raw(a)).words.length === 0 && (await rowsNow()) === 0)));
    for (const d of [a, c, f, f2, g, k, l]) if (d.errors.filter(e => !/removed|expired|guest/i.test(e)).length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
