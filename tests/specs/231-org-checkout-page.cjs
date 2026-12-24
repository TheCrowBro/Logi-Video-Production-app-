// Vdex for Organisations, check-out on the team's Equipment page (B3a, idea 1; docs/organisations-design.md §15.9): each
// item's card says who has it, since when and when it is due back, with Check out… / Check in; a kit, or a booking's
// whole gear list, goes out at once; Who has what lists everything out, overdue first; the history says who did what.
// A member checks in what the admin checked out; a guest with Equipment sees it all and can change none of it. By taps,
// on real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function joinAs(org, a, d, email, pages, more) {
  await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
const cardText = (d, id) => d.page.evaluate(i => { const c = document.querySelector(`.gear-card[data-id="${i}"] .org-gout`); return c ? c.innerText : ''; }, id);
const sheetText = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.innerText : ''; });
const clickText = (d, text) => d.page.evaluate(t => { const b = [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent.trim().startsWith(t)); if (b) b.click(); return !!b; }, text);
// (the team's shell is opened as the app opens it, so the Equipment page reaches js/org/gear-ops.js through window.logiHook)
const gearPage = async d => { await d.page.evaluate(async () => { if (!window.logiHook) await (await import('./js/org/shell.js')).open(O.team); await window.logiGo('gear'); }); await until(() => d.page.evaluate(() => !!document.querySelector('.org-gear-ops'))); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.gpage@example.com');
    const bea = await B.joinTeam(org, a, b, 'bea.gpage@example.com', ['gear', 'bookings']);
    await joinAs(org, a, g, 'gus.gpage@example.com', ['gear'], { role: 'guest', days: 30 } /* (far from its end: no reminder sheet) */);
    await a.page.evaluate(async () => {
      O.store.update(d => {
        for (const [id, n] of [['g1', 'FX6 body'], ['g2', 'Aputure 600d'], ['g3', 'Sennheiser MKH 416'], ['g4', 'Sachtler tripod']]) d.gear.push({ id, name: n, category: 'Camera', qty: 1, value: 4000, updatedAt: Date.now() });
        d.kits.push({ id: 'k1', name: 'Interview kit', gear: ['g3', 'g4'], updatedAt: Date.now() });
        d.bookings.push({ id: 'b1', title: 'Harbour shoot', date: '2030-05-01', endDate: '2030-05-03', status: 'Confirmed', gear: ['g1', 'g2'], crew: [], updatedAt: Date.now() });
      }); await O.settle();
    });
    for (const d of [b, g]) await pull(d);

    // ---- the admin checks one item out to Bea, by taps
    await gearPage(a);
    let t = await until(async () => { const s = await cardText(a, 'g1'); return /^In/.test(s) && s; });
    ok('each item\'s card on the team\'s Equipment page says it is in, with Check out…', !!t && /Check out…/.test(t), t);
    await a.page.click('[data-gear-out="g1"]');
    await until(() => a.page.evaluate(() => !!document.querySelector('#org-out-to option')));
    const opts = await a.page.evaluate(() => [...document.querySelectorAll('#org-out-to option')].map(o => o.textContent));
    ok('…Check out… offers the admin and the member, not the guest', opts.length === 2 && opts.some(o => /\(you\)/.test(o)) && opts.some(o => /bea/.test(o)) && !opts.some(o => /gus/.test(o)), opts);
    await a.page.selectOption('#org-out-to', bea);
    await a.page.fill('#org-out-due', '2020-02-03');
    await clickText(a, 'Check out');
    t = await until(async () => { const s = await cardText(a, 'g1'); return /With TEAM-SECRET bea/.test(s) && s; });
    ok('…then the card says who has it, since when, and that it is overdue (due back on a day gone by), with Check in', !!t && /since/.test(t) && /overdue/.test(t) && /Check in/.test(t) && /History/.test(t), t || await cardText(a, 'g1'));
    await a.page.evaluate(() => O.settle());
    const late = await until(() => a.page.evaluate(() => { const l = document.querySelector('.org-gear-late'); return l && l.innerText; }));
    ok('…and above the list: 1 overdue, the item and who has it', !!late && /1 overdue/.test(late) && /FX6 body/.test(late), late);

    // ---- a booking's whole gear list at once
    await a.page.click('[data-gear-booking]');
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-bk-out="b1"]')));
    await a.page.click('[data-bk-out="b1"]');
    await until(() => a.page.evaluate(() => !!document.querySelector('#org-out-bk')));
    const pre = await a.page.evaluate(() => ({ bk: document.querySelector('#org-out-bk').value, due: document.querySelector('#org-out-due').value }));
    ok('Check out a booking\'s gear… names the booking and offers its last day as the day due back', pre.bk === 'b1' && pre.due === '2030-05-03', pre);
    await clickText(a, 'Check out 2 items');
    const bk = await until(() => a.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); const s = ['g1', 'g2'].map(id => C.stateOf(O.store.byId('gear', id))); return s.every(x => x && x.bk === 'b1' && x.to === O.team.me.mid) && s; }));
    ok('…and both of its items go out to the one who took them, for that booking (FX6 body, out to Bea, is checked out again to the admin)', !!bk, bk);
    t = await until(async () => { const s = await cardText(a, 'g2'); return /for Harbour shoot/.test(s) && s; });
    ok('…the card names the booking', !!t, await cardText(a, 'g2'));

    // ---- a kit at once
    await a.page.evaluate(() => { [...document.querySelectorAll('.seg button')].find(x => /^Kits/.test(x.textContent)).click(); });
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-kit-out="k1"]')));
    await a.page.click('[data-kit-out="k1"]');
    await until(() => a.page.evaluate(() => !!document.querySelector('#org-out-to option')));
    await a.page.selectOption('#org-out-to', bea);
    await clickText(a, 'Check out 2 items');
    const kit = await until(() => a.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); return ['g3', 'g4'].every(id => (C.stateOf(O.store.byId('gear', id)) || {}).to !== O.team.me.mid && C.stateOf(O.store.byId('gear', id))); }));
    ok('a kit\'s card has Check out the kit…, which checks out every item in it', !!kit);
    await a.page.evaluate(async () => { await O.settle(); [...document.querySelectorAll('.seg button')].find(x => /^Items/.test(x.textContent)).click(); });

    // ---- Who has what
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-gear-who]')));
    await a.page.click('[data-gear-who]');
    t = await until(async () => { const s = await sheetText(a); return /Sachtler/.test(s) && s; });
    ok('Who has what lists the four items out, with who has each', !!t && ['FX6 body', 'Aputure 600d', 'Sennheiser MKH 416', 'Sachtler tripod'].every(n => t.includes(n)), t);
    await a.page.keyboard.press('Escape');

    // ---- the member sees it, and checks one in; the history says who did what
    await pull(b); await gearPage(b);
    t = await until(async () => { const s = await cardText(b, 'g3'); return /With TEAM-SECRET bea/.test(s) && s; });
    ok('the member\'s device sees the same: the kit\'s items are with them', !!t, t);
    await b.page.click('[data-gear-in="g3"]');
    t = await until(async () => { const s = await cardText(b, 'g3'); return /^In/.test(s) && s; });
    ok('…and checks one in with a tap', !!t, await cardText(b, 'g3'));
    await b.page.evaluate(() => O.settle()); await pull(a);
    await b.page.click('[data-gear-history="g3"]');
    t = await until(async () => { const s = await sheetText(b); return /In from/.test(s) && s; });
    ok('…its History lists the check-in and the check-out, newest first, with who did each, and none says not confirmed', !!t && t.indexOf('In from') < t.indexOf('Out to') && /by TEAM-SECRET bea/.test(t) && /by ada\.gpage/.test(t) && !/not confirmed/.test(t), t);
    await b.page.keyboard.press('Escape');

    // ---- the guest looks only
    await pull(g); await gearPage(g);
    t = await until(async () => { const s = await cardText(g, 'g1'); return /With a team member since/.test(s) && s; });
    const btns = await g.page.evaluate(() => document.querySelectorAll('[data-gear-out],[data-gear-in],[data-gear-booking],[data-kit-out]').length);
    ok('a guest with Equipment sees what is out (with a team member: a guest is not given the team\'s people) and since when, and is offered no Check out, Check in or booking button', !!t && btns === 0 && !/Check/.test(t), { t, btns });
    const vals = await g.page.evaluate(() => [...document.querySelectorAll('.org-gout, .org-gear-ops')].map(e => e.innerText).join(' '));
    ok('…and what this track adds to the page names no value', !/\$|4,?000/.test(vals), vals);
    for (const d of [a, b, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
