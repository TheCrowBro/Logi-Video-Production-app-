// A booking's gear list ticked off on screen (B3a, idea 16): Out as each item is packed, In as it comes back, kept on
// the booking so every device shows the same; in a team, Scan to tick ticks the item whose label it reads, as a tap
// does (Out first, then In), and an item not on the booking is said to be not on it. In one's own Vdex the taps work
// the same. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const ticks = (d, id = 'b1') => d.page.evaluate(i => { const b = O.store.byId('bookings', i); return b && b.gearTicks ? { out: Object.keys(b.gearTicks.out || {}).sort().join(), in: Object.keys(b.gearTicks.in || {}).sort().join() } : null; }, id);
const typeCode = async (d, code) => { await d.page.fill('#org-scan-code', code); await d.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click()); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), p = await B.device(browser), gd = await B.device(browser);
    await B.startTeam(org, a, 'ada.gtick@example.com');
    await B.joinTeam(org, a, b, 'bea.gtick@example.com', ['gear', 'bookings']);
    const codes = await a.page.evaluate(async () => {
      O.store.update(d => {
        for (const [id, n] of [['g1', 'FX6 body'], ['g2', 'Aputure 600d'], ['g3', 'Spare tripod']]) d.gear.push({ id, name: n, category: 'Camera', qty: 1, updatedAt: Date.now() });
        d.bookings.push({ id: 'b1', title: 'Harbour shoot', date: '2030-05-01', status: 'Confirmed', gear: ['g1', 'g2'], crew: [], updatedAt: Date.now() });
      });
      const C = await import('./js/org/checkout.js'); const its = C.ensureLabels(['g1', 'g2', 'g3']); await O.settle(); return its.map(C.labelOf);
    });
    await pull(b);
    await b.page.evaluate(async () => { (await import('./js/gear-list.js')).openBookingList('b1'); });
    await until(() => b.page.evaluate(() => !!document.querySelector('[data-tick="out:g1"]')));
    const head = await b.page.evaluate(() => document.querySelector('.gl-ticks').innerText);
    ok('a booking\'s gear list has Out and In to tap for each of its items, with how many are out and back', /0 of 2 out · 0 of 2 back/.test(head) && /FX6 body/.test(head) && /Aputure/.test(head), head);
    await b.page.click('[data-tick="out:g1"]');
    await until(() => b.page.evaluate(() => document.querySelector('[data-tick="out:g1"]').getAttribute('aria-pressed') === 'true'));
    ok('…tapping Out ticks it, kept on the booking', JSON.stringify(await ticks(b)) === JSON.stringify({ out: 'g1', in: '' }), await ticks(b));
    await b.page.evaluate(() => O.settle());
    let seen = await until(async () => { await pull(a); const t = await ticks(a); return t && t.out === 'g1' && t; });
    ok('…and the admin\'s device shows the same tick', !!seen, await ticks(a));

    // ---- Scan to tick: Out, then In; an item not on the list is said so
    await b.page.click('[data-tick-scan]');
    await until(() => b.page.evaluate(() => !!document.querySelector('#org-scan-code')));
    await typeCode(b, codes[1]);
    let t = await until(() => b.page.evaluate(() => { const r = document.querySelector('[data-scan-ticked]'); return r && r.innerText; }));
    ok('scanning an item\'s label while its booking\'s list is open ticks its Out, as a tap does', !!t && /Aputure/.test(t) && (await ticks(b)).out === 'g1,g2', { t, k: await ticks(b) });
    await typeCode(b, codes[0]);
    await until(async () => (await ticks(b)).in === 'g1');
    ok('…scanning one already out ticks its In', JSON.stringify(await ticks(b)) === JSON.stringify({ out: 'g1,g2', in: 'g1' }), await ticks(b));
    await typeCode(b, codes[2]);
    t = await until(() => b.page.evaluate(() => [...document.querySelectorAll('.toast, [role=status]')].map(x => x.innerText).join(' ').match(/not on this booking/)));
    ok('…an item not on the booking is said to be not on its list, and nothing is ticked', !!t && JSON.stringify(await ticks(b)) === JSON.stringify({ out: 'g1,g2', in: 'g1' }), await ticks(b));
    await b.page.keyboard.press('Escape');
    const card = await until(() => b.page.evaluate(() => { const c = document.querySelector('.gl-ticks'); return c && /2 of 2 out · 1 of 2 back/.test(c.innerText) && c.innerText; }));
    ok('…and the list\'s card counts them', !!card, await b.page.evaluate(() => document.querySelector('.gl-ticks') && document.querySelector('.gl-ticks').innerText));
    await b.page.evaluate(() => O.settle());
    seen = await until(async () => { await pull(a); const k = await ticks(a); return k && k.in === 'g1' && k.out === 'g1,g2' && k; });
    ok('…and so does the admin\'s device', !!seen, await ticks(a));

    // ---- a guest with Equipment and Bookings only looks: the ticks as status, no Scan, and nothing is written or said done
    const gid = await a.page.evaluate(async e => (await O.team.admin.invite({ email: e, name: 'TEAM-SECRET gus', pages: ['gear', 'bookings'], role: 'guest', days: 5 })).mid, 'gus.gtick@example.com');
    { const s = await B.signIn(org, gd, 'gus.gtick@example.com', 'join'), i = s.invitations.find(x => x.mid === gid) || {};
      await gd.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]); }
    await until(async () => { await pull(gd); const k = await ticks(gd); return k && k.in === 'g1'; });
    await gd.page.evaluate(async () => { (await import('./js/gear-list.js')).openBookingList('b1'); });
    await until(() => gd.page.evaluate(() => !!document.querySelector('[data-tick="out:g1"]')));
    const look = await gd.page.evaluate(async () => {
      const chips = [...document.querySelectorAll('[data-tick]')], m = await import('./js/gear-ticks.js');
      chips.forEach(c => c.click()); await new Promise(r => setTimeout(r, 300));
      const scanned = m.tickNext('b1', 'g2'), tapped = m.setTick('b1', 'g2', 'out', false); await new Promise(r => setTimeout(r, 300));
      return { all: chips.length, disabled: chips.filter(c => c.disabled).length, scan: !!document.querySelector('[data-tick-scan]'), scanned, tapped, said: [...document.querySelectorAll('.toast, [role=status]')].map(x => x.innerText).join(' '), text: document.querySelector('.gl-ticks').innerText };
    });
    ok('a guest with Equipment and Bookings sees the ticks but cannot tap them, and is offered no Scan to tick', look.all === 4 && look.disabled === 4 && !look.scan && /2 of 2 out · 1 of 2 back/.test(look.text), look);
    ok('…a tick or a scan on a guest\'s device writes nothing and answers false (so Scan never says "ticked"), with no refusal to undo', look.scanned === false && look.tapped === false && JSON.stringify(await ticks(gd)) === JSON.stringify({ out: 'g1,g2', in: 'g1' }) && !/admin/i.test(look.said), look);

    // ---- a team that takes no changes (read-only: billing lapsed): the admin is told that, not that it is a role matter
    const shutLook = await a.page.evaluate(async () => {
      const x = O.team._, had = x.billing; x.billing = { ...(had || {}), state: 'readonly' };
      (await import('./js/gear-list.js')).openBookingList('b1');
      const end = Date.now() + 10000; let c = null;
      while (Date.now() < end) { c = document.querySelector('.gl-ticks'); if (c && c.querySelector('[data-tick]')) break; await new Promise(r => setTimeout(r, 100)); }
      await new Promise(r => setTimeout(r, 300));
      const chips = [...document.querySelectorAll('[data-tick]')], r = { all: chips.length, disabled: chips.filter(z => z.disabled).length, scan: !!document.querySelector('[data-tick-scan]'), text: c ? c.innerText : '' };
      x.billing = had; return r;
    });
    ok('an admin of a team that takes no changes sees the ticks disabled, told the team is not taking changes (not that admins tick them)', shutLook.all === 4 && shutLook.disabled === 4 && !shutLook.scan && /not taking changes/.test(shutLook.text) && !/admins and members with Bookings/.test(shutLook.text), shutLook);
    ok('…and a card without Scan to tick shows no stray word where the button would be (a guest\'s, a shut team\'s)', !/\b(false|null|undefined)\b/.test(shutLook.text) && !/\b(false|null|undefined)\b/.test(look.text), [shutLook.text, look.text]);
    await a.page.keyboard.press('Escape');

    // ---- one's own Vdex: taps, no Scan
    await p.page.evaluate(() => { O.store.update(d => { d.gear.push({ id: 'p1', name: 'My camera', category: 'Camera', qty: 1 }); d.bookings.push({ id: 'pb', title: 'My shoot', date: '2030-06-01', status: 'Confirmed', gear: ['p1'], crew: [] }); }); });
    await p.page.evaluate(async () => { (await import('./js/gear-list.js')).openBookingList('pb'); });
    await until(() => p.page.evaluate(() => !!document.querySelector('[data-tick="in:p1"]')));
    await p.page.click('[data-tick="in:p1"]');
    const own = await until(async () => { const k = await ticks(p, 'pb'); return k && k.in === 'p1' && k; });
    ok('in one\'s own Vdex the taps work the same, and there is no Scan (labels are a team\'s)', !!own && await p.page.evaluate(() => !document.querySelector('[data-tick-scan]')), own);
    for (const d of [a, b, p, gd]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
