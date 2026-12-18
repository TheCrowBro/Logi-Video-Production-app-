// Vdex for Organisations, the admin activity log's key when things go wrong (B2, idea 9; js/org/activity.js): two admin
// devices that make the key at the same moment (each boxes its own for every admin device, one of the two wins in
// team:main) both still read the log; a key whose boxes never reached the server is never published (the boxes go
// first), and a published key that no admin device holds (an older run that lost them) is replaced by the next admin
// device to look, so entries are never sealed for good to a key nobody has.
// Real devices (browser contexts) against the real organisation Worker in workerd (tests/org-harness.cjs).
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), a2 = await B.device(browser);
    const { tid } = await B.startTeam(org, a, 'ada.actkey@example.com');
    await B.joinTeam(org, a, b, 'bea.actkey@example.com', ['bookings']);
    // the admin's second device: it asks, the first lets it in
    const s2 = await B.signIn(org, a2, 'ada.actkey@example.com', 'join');
    await a2.page.evaluate(async ([t, m]) => { await O.space.join({ tid: t, mid: m }); }, [s2.tid, s2.mid]);
    await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.notices().some(n => n.kind === 'join'); }, 10000); await O.team.admin.admit(O.team.notices().find(n => n.kind === 'join').req); await O.settle(); });
    await a2.page.evaluate(async () => { O.team = await O.space.join.wait(); O.space.show(true); await O.settle(); });
    for (const d of [a, b, a2]) await d.page.evaluate(async () => { O.act = await import('./js/org/act.js'); O.ac = await import('./js/org/activity.js'); O.keys = await import('./js/org/keys.js'); O.proto = await import('./js/org/proto.js'); });
    const key = d => d.page.evaluate(() => O.act.keyOf(O.team._));
    const upkeep = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); const r = await O.ac.upkeep(O.team); await O.settle(); return r; });
    const write = async (id, title) => { await b.page.evaluate(() => O.sync.pull(O.team)); await b.page.evaluate(async ([i, t]) => { O.store.upsert('bookings', { id: i, title: t, date: '2027-04-01', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); }, [id, title]); };
    const read = d => d.page.evaluate(async () => { await O.sync.pull(O.team); const r = await O.ac.read(O.team); return { lines: r.rows.map(x => O.ac.line(x)), unread: r.unread }; });

    // the key, given to both admin devices
    await upkeep(a); await upkeep(a2); await upkeep(a);
    const k1 = await key(a), held1 = await a.page.evaluate(async () => (await O.team._.req('activity', { query: { limit: 0 } })).held);
    ok('both of the admin\'s devices are given the key (n 1)', k1 && k1.n === 1 && k1.to.length === 2 && held1.filter(h => h.kc === k1.kc).length >= 2, J([k1, held1]));

    // the race, as the device whose team:main lost it leaves things: its own key, also n 1, boxed for every admin device
    const lost = await a2.page.evaluate(async () => {
      const x = O.team._, K = O.keys, A = O.proto.ACT, made = await K.newActKey(), st = x.state, enc = new TextEncoder(), boxes = [];
      const admins = O.ac.adminDevices(st), dh = did => { for (const m of Object.keys(st.members)) if (st.members[m].devices[did]) return st.members[m].devices[did].dh; return null; };
      for (const to of admins) {
        const ct = await K.boxSeal({ magic: A.box, n: 1, to: dh(to), info: A.boxInfo, aad: 'vdex-org actkey\n' + x.tid + '\n' + to, plain: enc.encode(JSON.stringify({ keys: [{ n: 1, pub: made.pub, d: made.d, kc: made.kc }] })) });
        boxes.push({ to, n: 1, kc: made.kc, ct: K.b64u.enc(ct), sig: await x.me.sign('actkey', { t: x.tid, to, by: x.me.did, n: 1, kc: made.kc, h: K.b64u.enc(await K.sha256(ct)) }) });
      }
      await x.req('activity', { body: { keys: boxes } });
      return made.kc;
    });
    await upkeep(a2); await upkeep(a);
    await write('r1', 'TEAM-SECRET after the race');
    const ra = await read(a), ra2 = await read(a2);
    ok('two admin devices that made the key at the same moment: both still open what is sealed to the key team:main kept', lost !== k1.kc && (await key(a)).kc === k1.kc && ra.unread === 0 && ra2.unread === 0 && ra.lines.some(l => /created booking “TEAM-SECRET after the race”/.test(l)) && ra2.lines.some(l => /created booking “TEAM-SECRET after the race”/.test(l)), J([ra.unread, ra2.unread, ra2.lines.slice(0, 3)]));

    // a new key whose boxes do not reach the server is not published
    const bDid = await b.page.evaluate(() => O.team.me.did);
    await a.page.evaluate(async d => { const k0 = O.act.keyOf(O.team._); await O.team.admin.actKey({ ...k0, to: [...k0.to, d] }); await O.settle(); }, bDid); // (a device given the key that is not an admin's: a new key is due)
    const failed = await a.page.evaluate(async () => {
      const x = O.team._, req = x.req; x.req = (op, o) => (op === 'activity' && o && o.body && o.body.keys ? Promise.reject(new Error('offline')) : req.call(x, op, o));
      let r; try { r = await O.ac.upkeep(O.team); } catch (e) { r = 'threw'; } x.req = req; await O.settle(); return { r, k: O.act.keyOf(x) };
    });
    ok('a new key whose boxes could not be sent is not put in team:main (the key stays as it was, nothing is sealed to a key nobody holds)', failed.r === 'threw' && failed.k.n === 1 && failed.k.kc === k1.kc, J(failed));
    const again = await upkeep(a), k2 = await key(a);
    await write('r2', 'TEAM-SECRET after the retry');
    const rb = await read(a);
    ok('…the next look makes it again and gives it (n 2), and what is written then opens', again === 'rotated' && k2.n === 2 && !k2.to.includes(bDid) && rb.unread === 0 && rb.lines.some(l => /“TEAM-SECRET after the retry”/.test(l)), J([again, k2, rb.unread]));

    // a key in team:main that no admin device was given (its boxes lost by an older run): replaced
    await a.page.evaluate(async () => { const k0 = O.act.keyOf(O.team._), made = await O.keys.newActKey(); await O.team.admin.actKey({ n: k0.n + 1, pub: made.pub, kc: made.kc, to: k0.to }); await O.settle(); });
    const orphan = await key(a), fixed = await upkeep(a2), k4 = await key(a2);
    await write('r3', 'TEAM-SECRET after the orphan');
    const rc = await read(a), rc2 = await read(a2);
    ok('a key in team:main whose private half no admin device holds is replaced by the next admin device to look (n 4), and what is written then opens on both (only the entry of the write that put that key in, sealed to it, does not: its record is still named, from the server\'s note)', orphan.n === 3 && fixed === 'rotated' && k4.n === 4 && rc.unread === 1 && rc2.unread === 1 && rc.lines.some(l => /edited “Team settings”/.test(l)) && rc.lines.some(l => /“TEAM-SECRET after the orphan”/.test(l)), J([orphan.n, fixed, k4.n, rc.unread, rc2.unread, rc.lines.slice(0, 4)]));
    ok('nothing the log holds reached the server in a form it can read', !/TEAM-SECRET/.test(J(await org.peek({ team: tid }))));
    for (const d of [a, b, a2]) ok('no page error on ' + d.ip, d.errors.length === 0, J(d.errors));
  } catch (e) { console.log('FAIL the spec ran to its end — ' + (e && e.stack)); }
  finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
