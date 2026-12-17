// Vdex for Organisations, a freelancer's and a guest's word on their own lock (B5d as the owner changed it; docs/organisations-design.md §15.21):
// they hold no team key and write no dev: record, so while the team has a lock rule their devices give the server their
// word sealed for every admin's device and their own (GET/POST /t/:t/lockword, cloudflare/org/lockword.mjs), never the
// PIN. The server keeps it against their member and device: a freelancer or guest writes only their own device's word,
// sealed only for admins' devices and their own, within LOCK.wordChars a box and LOCK.wordsDay writes a day; an admin
// reads every word, the person their own, a member none. It goes with the device (removal, leaving, a guest's lapse),
// when they become a member, and when the rule is off. The admin's Device lock card lists their devices in words.
const path = require('path');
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
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, lockWordsDay: 8 } });
    const a = await B.device(browser), c = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.lockout@example.com');
    await B.joinTeam(org, a, c, 'cy.lockout@example.com', ['bookings']);
    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.lockout@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.lockout@example.com', fi.mid);
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gus.lockout@example.com', name: 'Gus', pages: ['bookings'], role: 'guest', days: 5 }));
    await joinAs(org, g, 'gus.lockout@example.com', gi.mid);
    const did = {}; for (const [k, d] of Object.entries({ a, c, f, g })) { await pull(d); did[k] = await d.page.evaluate(() => O.team._.me.did); }

    ok('with no rule, a freelancer\'s device gives no word, and the server takes none', (await report(f)) === false && (await raw(f, { box: { [did.a]: 'AAAA' } })).code === 'bad-request');

    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off' }); await O.settle(); });
    // Fred's device keeps to it: a PIN of 8 digits, locking after 5 minutes. Gus's has no PIN.
    await f.page.evaluate(async () => { O.lock = await import('./js/lock.js'); await O.lock.setPin('24681357'); O.lock.setOption({ autoLock: 5 }); await O.sync.pull(O.team); const s = await import('./js/org/shell.js'); await s.open(O.team); await O.settle(); });
    await g.page.evaluate(async () => { await O.sync.pull(O.team); const s = await import('./js/org/shell.js'); await s.open(O.team); await O.settle(); });
    const mine = await until(async () => { const r = await raw(f); return r && Array.isArray(r.words) && r.words.length ? r : false; });
    const w = mine && mine.words[0];
    ok('a freelancer\'s device, while the team has a rule, gives the server its word, sealed for the admin\'s device and its own, and no PIN in it', !!w && w.did === did.f && w.mid === fi.mid && typeof w.box === 'string' && !/after|pin|2468/i.test(w.box) && JSON.stringify(w.to) === JSON.stringify([did.a, did.f].sort()), mine);
    ok('…and the guest\'s device too', !!(await until(async () => { const r = await raw(g); return r && r.words && r.words.length === 1 && r.words[0].did === did.g; })));

    await pull(a);
    const seen = await until(async () => { const m = await words(a); return m[did.f] && m[did.g] ? m : false; });
    ok('the admin reads the freelancer\'s word: lock on, after 5 minutes, the PIN long enough, the PIN only, keeping to the rule', !!seen && seen[did.f].on === true && seen[did.f].after === 5 && seen[did.f].pin === true && seen[did.f].bio === 'off' && seen[did.f].ok === true && !/2468/.test(JSON.stringify(seen)), seen);
    ok('…and the guest\'s: no PIN, not keeping to it', !!seen && seen[did.g].on === false && seen[did.g].ok === false, seen);
    ok('the freelancer reads their own word back; a member reads none and gets no row', (await words(f))[did.f] && (await raw(c)).words.length === 0 && Object.keys(await words(c)).length === 0);
    ok('the admin\'s answer carries only its own box of each word, not who else may read it', (await raw(a)).words.every(x => typeof x.box === 'string' && x.to === undefined), await raw(a));

    // The server's checks.
    ok('a member\'s device may not write a word here (theirs is in its own record)', (await raw(c, { box: { [did.a]: 'AAAA' } })).code === 'forbidden');
    const bad = [{ box: { [did.c]: 'AAAA' } }, { box: { [did.g]: 'AAAA' } }, { box: { d_nothere00000000000000: 'AAAA' } }, { box: { [did.a]: 'x'.repeat(5000) } }, { box: { [did.a]: 'not base64!' } }, { box: {} }, { box: 'AAAA' }, { box: { [did.a]: 'AAAA' }, mid: gi.mid }];
    const said = []; for (const b of bad) said.push((await raw(f, b)).code);
    ok('a freelancer may seal it only for admins\' devices and their own, within the size, and names no one else (another member\'s or guest\'s device, a device not in the team, an over-long or ill-formed box, an empty one, one more field)', said.every(s => s === 'bad-request'), said);
    const before = (await raw(a)).words.find(x => x.did === did.f);
    ok('what is refused changes nothing: the word stays as written', before && seen && typeof before.box === 'string');
    ok('a guest may always take their word back', (await raw(g, { box: null })).ok === true && (await raw(g)).words.length === 0);

    // The admin's card on the Team page.
    await a.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const el = document.createElement('div'); el.id = 'lock-card'; document.getElementById('app').append(el); O.offCard = m.card(el, O.team); });
    const listed = await until(async () => { const t = await a.page.evaluate(() => document.getElementById('lock-card').innerText); return /\(Fred\)[\s\S]*locks after 5 minutes[\s\S]*Keeps to the rule/.test(t) ? t : false; });
    ok('the admin\'s card lists the freelancer\'s device in words, as a member\'s', !!listed && !/Does not say/.test(listed), listed || await a.page.evaluate(() => document.getElementById('lock-card').innerText));
    ok('…the guest\'s without a word as one with none yet, and the honest words say guests\' and freelancers\' devices are seen too', /\(Gus\)[\s\S]*No word yet/.test(listed || '') && await a.page.evaluate(() => /guests’ and freelancers’ devices too/.test(document.getElementById('org-lock-honest').textContent)));
    await a.page.evaluate(() => O.offCard());

    // A device the rule closes sends nothing.
    const shutSent = await g.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const was = O.team._.shut; O.team._.shut = true; O.team._.lockWord = undefined; let sent = false; const req = O.team._.req; O.team._.req = async (...a) => { if (a[0] === 'lockword') sent = true; return req(...a); }; const r = await m.report(O.team); O.team._.req = req; O.team._.shut = was; return { r, sent }; });
    ok('a device the rule has closed gives no word (nothing goes from it)', shutSent.r === false && shutSent.sent === false, shutSent);

    // It goes with them.
    await g.page.evaluate(async () => { O.team._.lockWord = undefined; await O.sync.pull(O.team); });
    ok('(the guest gives their word again)', !!(await until(async () => (await report(g)) === true || (await raw(g)).words.length === 1)) && (await raw(a)).words.some(x => x.did === did.g));
    await a.page.evaluate(async mid => { await O.team.admin.remove(mid); await O.settle(); }, gi.mid);
    ok('a guest removed from the team: their word goes with them', !!(await until(async () => !(await raw(a)).words.some(x => x.did === did.g))));
    await a.page.evaluate(async mid => { await O.team.admin.role(mid, { role: 'member', pages: ['bookings'] }); await O.settle(); }, fi.mid);
    ok('a freelancer made a member: their word here goes (they write it in their own record now)', !!(await until(async () => !(await raw(a)).words.some(x => x.did === did.f))));
    await until(async () => { await pull(f); await pull(a); return a.page.evaluate(() => O.team.rolesReady); }, 30000);
    await a.page.evaluate(async mid => { await O.team.admin.role(mid, { role: 'freelancer', pages: [] }); await O.settle(); }, fi.mid);
    await f.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); O.team._.lockWord = undefined; });
    ok('made a freelancer again, the device gives its word again', !!(await until(async () => { await report(f); return (await raw(a)).words.some(x => x.did === did.f); })));
    const n = []; for (let i = 0; i < 9; i++) n.push((await raw(f, { box: { [did.a]: 'AAAA', [did.f]: 'AAAA' } })).code || 'ok');
    ok('a person writes at most LOCK.wordsDay words a day (all their devices together), then busy-day until tomorrow', n.slice(0, 4).every(s => s === 'ok') && n[8] === 'busy-day' && n[8 - 1] === 'busy-day', n);
    ok('(the freelancer\'s word is still there)', (await raw(a)).words.some(x => x.did === did.f));
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    ok('with the rule off, every word goes from the server', !!(await until(async () => (await raw(a)).words.length === 0 && (await raw(f)).words.length === 0)));
    await f.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
    ok('…and the freelancer\'s device gives none, and taking it back is never refused', (await report(f)) === false && (await raw(f)).words.length === 0 && (await raw(f, { box: null })).ok === true);
    for (const d of [a, c, f, g]) if (d.errors.filter(e => !/removed/i.test(e)).length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
