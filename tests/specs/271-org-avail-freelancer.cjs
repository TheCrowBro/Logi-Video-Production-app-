// Vdex for Organisations, a freelancer's own days (B4b, idea 2; docs/organisations-design.md §15.15): a freelancer who
// holds the team's key (the team's chat) marks their own days, and the admin reads kind and note; the server keeps a
// freelancer to the records they made (cloudflare/org/fown.mjs), so they cannot overwrite anyone else's, even by calling
// the server directly; a freelancer without the team's key is told their admin marks their days. Real devices against
// the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function joinAs(org, a, d, email, more) {
  if (more && more.role) await until(async () => { await pull(a); return a.page.evaluate(() => O.team.rolesReady); }, 30000);   // (a role is given only once every device has said it reads them)
  const inv = await a.page.evaluate(([e, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: [], ...m }), [email, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); });
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 200)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.avf@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.avf@example.com', ['bookings']);
    const fm = await joinAs(org, a, f, 'fred.avf@example.com', { role: 'freelancer', chat: true });
    const gm = await joinAs(org, a, g, 'finn.avf@example.com', { role: 'freelancer' });
    for (const d of [a, b, f, g]) await d.page.evaluate(async () => { O.A = await import('./js/org/avail.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    await b.page.evaluate(async () => { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-03-01', kind: 'unavailable', note: 'TEAM-SECRET bea away' }]); await O.settle(); });

    // the freelancer with the team's chat marks their own days
    await until(async () => { await pull(f); return f.page.evaluate(() => O.team.plansReady && !!O.team._.ring.team); });
    const said = await f.page.evaluate(async () => { try { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-03-02', to: '2030-03-03', kind: 'hold', note: 'TEAM-SECRET another client' }]); await O.settle(); return { left: O.team.pending().n, refused: O.team.problems ? O.team.problems().length : 0 }; } catch (e) { return { err: e.message }; } });
    ok('a freelancer in the team\'s chat marks their own days: sent, nothing left waiting', said && said.left === 0 && !said.err, said);
    const onA = await until(async () => { await pull(a); return a.page.evaluate(async fm => { const rec = O.A.recordOf(O.team, fm); return rec ? (await O.A.spansOf(O.team, rec)).map(s => s.kind + ':' + s.note).join() : null; }, fm); });
    ok('…and the admin reads them, kind and note', onA === 'hold:TEAM-SECRET another client', onA);
    const onB = await until(async () => { await pull(b); return b.page.evaluate(fm => { const rec = O.A.recordOf(O.team, fm); return rec ? O.A.dayOf(rec, '2030-03-02') : null; }, fm); });
    ok('…a member sees the freelancer busy on those days, no more', onB === 'busy', onB);

    // the server keeps a freelancer to the records they made
    const tryPush = (d, rid) => d.page.evaluate(async rid => {
      const x = O.team._, k = x.ridKey.get(rid), row = x.rows.get(k);
      const body = { id: rid.split(':')[1], days: [], updatedAt: Date.now() };
      x.local.set(rid, { body, text: x.sync.text('avail', body), base: { ver: row.ver, body: row.body }, at: Date.now() });
      await O.outbox.record(O.team, rid); await new Promise(r => setTimeout(r, 1500));
      const it = [...x.items.values()].find(i => i.rid === rid);
      return { ver: x.rows.get(k).ver, was: row.ver, error: it ? it.error : '', left: O.team.pending().n };
    }, rid);
    const over = await tryPush(f, 'avail:' + bm);
    ok('a freelancer\'s device that writes a member\'s days anyway: the server refuses it (forbidden), and the record stays as it was', over.ver === over.was && /forbidden/.test(over.error), over);
    const own = await f.page.evaluate(async () => { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-03-05', kind: 'unavailable' }]); await O.settle(); const x = O.team._; return { left: O.team.pending().n, ver: x.rows.get(x.ridKey.get('avail:' + O.team.me.mid)).ver }; }).catch(e => ({ err: e.message }));
    ok('…while the freelancer\'s own record may be written again (a new version)', own.ver >= 2, own);
    const teamMain = await f.page.evaluate(async () => { const x = O.team._, k = x.ridKey.get('team:main'), row = x.rows.get(k); const r = await x.req('push', { body: { items: [{ s: 'team', k, base: row.ver, ver: row.ver + 1, e: row.e, f: 0, ct: row.ct }] }, quiet: true }).catch(e => ({ err: String(e.code || e.message) })); return r; });
    ok('…and a raw push over the team\'s own settings by the freelancer is refused by the server', JSON.stringify(teamMain).includes('forbidden'), teamMain);

    // a freelancer without the team's key
    const noKey = await g.page.evaluate(async () => { try { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-03-02', kind: 'unavailable' }]); return 'saved'; } catch (e) { return e.message; } });
    ok('a freelancer not in the team\'s chat is told their admin marks their days', /admin marks your days/.test(noKey), noKey);
    await a.page.evaluate(async gm => { await O.A.save(O.team, gm, [{ from: '2030-03-09', kind: 'unavailable', note: 'TEAM-SECRET marked by the admin' }]); await O.settle(); }, gm);
    const gOnA = await a.page.evaluate(gm => O.A.dayOf(O.A.recordOf(O.team, gm), '2030-03-09'), gm);
    ok('…and the admin marks them for them', gOnA === 'busy', gOnA);
    // (B4b review) a freelancer who writes another freelancer's days first (their record's key, worked out from the team's
    // blind key) does not lock that person out for good: the admin's device writes it back for them, and it is theirs
    const h = await B.device(browser), hm = await joinAs(org, a, h, 'hal.avf@example.com', { role: 'freelancer', chat: true });
    await h.page.evaluate(async () => { O.A = await import('./js/org/avail.js'); });
    await until(async () => { await pull(h); return h.page.evaluate(() => O.team.plansReady && !!O.team._.ring.team); });
    const squat = await f.page.evaluate(async hm => {
      await O.sync.pull(O.team); await O.settle();
      const x = O.team._, rid = 'avail:' + hm, body = { id: hm, days: [], updatedAt: Date.now() };
      x.local.set(rid, { body, text: x.sync.text('avail', body), base: null, at: Date.now() });
      await O.outbox.record(O.team, rid); await new Promise(r => setTimeout(r, 1500));
      const it = [...x.items.values()].find(i => i.rid === rid), k = x.ridKey.get(rid);
      return { ver: k && x.rows.get(k) ? x.rows.get(k).ver : 0, error: it ? it.error : '' };
    }, hm);
    const saveH = () => h.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); try { await O.A.save(O.team, O.team.me.mid, [{ from: '2030-04-01', kind: 'unavailable', note: 'TEAM-SECRET hal away' }]); await O.settle(); await new Promise(r => setTimeout(r, 1200)); const x = O.team._, it = [...x.items.values()].find(i => i.rid === 'avail:' + O.team.me.mid); return { error: it ? it.error : '', left: O.team.pending().n }; } catch (e) { return { err: e.message }; } });
    const blocked = await saveH();
    ok('(the squat: the server took another freelancer\'s write of hal\'s days first, and hal\'s own is refused)', squat.ver >= 1 && /forbidden/.test(blocked.error || ''), [squat, blocked]);
    await a.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await O.A.repair(O.team); await O.settle(); await new Promise(r => setTimeout(r, 800)); });
    await h.page.evaluate(async () => { for (const i of O.team.notSaved()) if (i.rid === 'avail:' + O.team.me.mid) await O.team.discard(i.id); await O.settle(); });
    const freed = await saveH();
    ok('a freelancer\'s days written first by another freelancer: the admin\'s device writes them back for them, and they can mark their days again', !freed.err && !freed.error && freed.left === 0, freed);
    const again = await f.page.evaluate(async hm => { await O.sync.pull(O.team); await O.settle(); const x = O.team._, rid = 'avail:' + hm, row = x.rows.get(x.ridKey.get(rid)), on = row.bad && row.bad.ver > row.ver ? row.bad : row; const body = { id: hm, days: [], updatedAt: Date.now() }; x.local.set(rid, { body, text: x.sync.text('avail', body), base: { ver: on.ver, body: null }, at: Date.now() }); await O.outbox.record(O.team, rid); await new Promise(r => setTimeout(r, 1500)); const it = [...x.items.values()].find(i => i.rid === rid); return it ? it.error : ''; }, hm);
    ok('…and the squatter can no longer write them', /forbidden/.test(again), again);

    // the server's list of what the freelancer made goes when they leave (org-privacy.html: t-fown)
    const tid = await a.page.evaluate(() => O.team.tid);
    const before = ((await org.peek({ team: tid })).count || {}).fown || 0;
    await a.page.evaluate(async ms => { for (const m of ms) { await O.team.admin.remove(m); await O.settle(); } }, [fm, hm, gm]);   // (g's row: the admin marked g's days, which names g to the server)
    const after = await until(async () => { const n = ((await org.peek({ team: tid })).count || {}).fown; return n === 0 ? 'gone' : false; }, 10000);
    ok('the server\'s rows of what a freelancer made go when they are removed', before >= 1 && after === 'gone', { before, after });
    // (B4b review) a member made a freelancer keeps writing their own days, and their rows go when made a member again
    await a.page.evaluate(async bm => { await O.team.admin.role(bm, { role: 'freelancer', chat: true }); await O.settle(); }, bm);
    const asFree = await until(async () => b.page.evaluate(async () => { await O.sync.pull(O.team).catch(() => {}); await O.settle(); if (O.team.me.role !== 'freelancer' || !O.team._.ring.team) return null; await O.A.save(O.team, O.team.me.mid, [{ from: '2030-03-20', kind: 'unavailable' }]); await O.settle(); await new Promise(r => setTimeout(r, 1200)); const x = O.team._, it = [...x.items.values()].find(i => i.rid === 'avail:' + O.team.me.mid); return { error: it ? it.error : '', left: O.team.pending().n }; }).catch(() => null), 30000);
    ok('a member made a freelancer can still change their own days (written while a member)', !!asFree && !asFree.error && asFree.left === 0, asFree);
    const n0 = ((await org.peek({ team: tid })).count || {}).fown || 0;
    await a.page.evaluate(async bm => { await O.team.admin.role(bm, { role: 'member' }); await O.settle(); }, bm);
    const n1 = await until(async () => { const n = ((await org.peek({ team: tid })).count || {}).fown || 0; return n < n0 ? { n } : false; }, 10000);
    ok('…and the server\'s rows of what they made as a freelancer go when they are made a member again', n0 >= 1 && !!n1, { n0, n1 });
    for (const d of [a, b, f, g, h]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
