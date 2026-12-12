// Vdex for Organisations, the admin activity log held to what really happened (B2, idea 9; js/org/activity.js,
// cloudflare/org/activity.mjs): the server notes, for each push, the device that sent it and the records it took
// (scrambled id and version), entry or none. So a deletion from a device that writes no entry (an older Vdex, or one
// changed to leave it out) is still named, by the device that signed the deletion; an entry's action that names another
// record than the push took at its place is not believed, and the record really taken is shown instead; and a deletion
// an entry leaves out is shown all the same.
// Real devices (browser contexts) against the real organisation Worker in workerd (tests/org-harness.cjs).
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser);
    const { tid } = await B.startTeam(org, a, 'ada.claims@example.com');
    await B.joinTeam(org, a, b, 'bea.claims@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.act = await import('./js/org/act.js'); });
    await a.page.evaluate(() => O.sync.pull(O.team));
    await until(async () => { await a.page.evaluate(() => O.settle()); return a.page.evaluate(() => O.act.keyOf(O.team._)); });
    await b.page.evaluate(() => O.sync.pull(O.team)); await until(() => b.page.evaluate(() => O.act.keyOf(O.team._)));
    const book = (id, title) => b.page.evaluate(async ([i, t]) => { O.store.upsert('bookings', { id: i, title: t, date: '2027-05-01', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); }, [id, title]);
    const drop = id => b.page.evaluate(async i => { O.store.remove('bookings', i); await O.settle(); }, id);
    // How Bea's device sends its pushes for a while: `how` changes the request's `act` (null: none at all).
    const sending = how => b.page.evaluate(how => {
      const x = O.team._; if (!O.req0) O.req0 = x.req;
      x.req = !how ? O.req0 : async (op, o) => {
        if (op === 'push' && o && o.body) {
          const body = { ...o.body }; delete body.act;
          if (how === 'claim') body.act = await O.act.seal(x, [{ i: 0, op: 'gone', k: 'booking', r: 'v1', t: 'TEAM-SECRET victim' }], true);
          if (how === 'quiet') body.act = await O.act.seal(x, [], true);
          o = { ...o, body };
        }
        return O.req0.call(x, op, o);
      };
    }, how);
    const read = () => a.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); const ac = await import('./js/org/activity.js'); const r = await ac.read(O.team); return { lines: r.rows.map(x => ac.line(x) + (x.detail ? ' · ' + x.detail : '')), unread: r.unread }; });

    await book('k1', 'TEAM-SECRET kept'); await book('v1', 'TEAM-SECRET victim'); await book('q1', 'TEAM-SECRET quiet');
    // an older Vdex: no entry at all
    await sending('none'); await drop('k1'); await book('o1', 'TEAM-SECRET from an old build');
    // a claim about another record than the push took
    await sending('claim'); await book('r1', 'TEAM-SECRET real');
    // an entry that leaves a deletion out
    await sending('quiet'); await drop('q1');
    await sending(null);
    const r = await read(), has = re => r.lines.some(l => re.test(l));
    ok('a deletion from a device that sends no entry (an older Vdex) is still named: who deleted it (from the signed deletion) and its title (from the entry that created it)', has(/^TEAM-SECRET bea\.claims deleted booking “TEAM-SECRET kept” · the device sent no entry/), J(r.lines));
    ok('…and so is what it created', has(/^TEAM-SECRET bea\.claims created booking “TEAM-SECRET from an old build” · the device sent no entry/), J(r.lines));
    ok('an action that names another record than the push took at its place is not believed ("deleted the victim" is not shown); the record really taken is', !has(/deleted booking “TEAM-SECRET victim”/) && has(/^TEAM-SECRET bea\.claims created booking “TEAM-SECRET real” · the device’s entry named another record here$/), J(r.lines));
    ok('a deletion the device\'s entry leaves out is shown all the same', has(/^TEAM-SECRET bea\.claims deleted booking “TEAM-SECRET quiet” · not named in the device’s own entry$/) && r.unread === 0, J([r.unread, r.lines]));
    ok('nothing the log holds reached the server in a form it can read', !/TEAM-SECRET/.test(J(await org.peek({ team: tid }))));
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, J(d.errors));
  } catch (e) { console.log('FAIL the spec ran to its end — ' + (e && e.stack)); }
  finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
