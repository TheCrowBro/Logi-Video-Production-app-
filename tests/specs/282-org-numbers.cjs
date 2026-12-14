// Vdex for Organisations, quote and invoice numbers across a team (B4c, idea 7; docs/organisations-design.md §15.16,
// §8.7): the server hands out each number from a counter of the team's (one per kind, or per kind and year when the
// team starts again at 1 each year), never backwards, learning only a count; the admin sets the format (prefix, year,
// digits) and where the next number starts; a document made offline is a draft with no number that takes its number
// once the device is back online, without being opened; a numbered invoice is made void, never deleted, and keeps its
// number; the admins' list marks each gap with why there can be one. Real routes and real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const inv = (d, id) => d.page.evaluate(i => { const b = O.store.byId('bookings', i); return b && b.invoice ? { number: b.invoice.number || '', status: b.invoice.status } : null; }, id);
const makeInvoice = async (d, id) => { await d.page.evaluate(async i => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', i), 'invoice', null, { lines: [{ desc: 'Day', qty: 1, price: 900 }] }); }, id); await d.page.waitForSelector('.sheet form'); await tap(d, 'Save'); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });

    /* ---- the server's counters ---- */
    const ada = await org.person('ada.num@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid, num = (p, body) => p.api('POST', T + '/number', body);
    const n1 = await num(ada, { kind: 'invoice' }), n2 = await num(ada, { kind: 'invoice' }), y1 = await num(ada, { kind: 'invoice', y: 2031 }), y2 = await num(ada, { kind: 'invoice', y: 2032 });
    ok('each number is the counter plus one; a year has a counter of its own, starting at 1', n1.body.n === 1 && n2.body.n === 2 && y1.body.n === 1 && y2.body.n === 1, J([n1.body, n2.body, y1.body, y2.body]));
    const pk = await num(ada, { kind: 'invoice', peek: true }), pk2 = await num(ada, { kind: 'invoice' });
    ok('peek says where the counter stands and takes nothing', pk.body.n === 2 && pk2.body.n === 3, J([pk.body, pk2.body]));
    const back = await num(ada, { kind: 'invoice', set: 1 }), ahead = await num(ada, { kind: 'invoice', set: 99 }), after = await num(ada, { kind: 'invoice' });
    ok('the admin moves a counter on, never back', back.status === 400 && ahead.status === 200 && after.body.n === 100, J([back, ahead.body, after.body]));
    const badY = await Promise.all([{ y: 1999 }, { y: '2030' }, { y: 2030.5 }].map(x => num(ada, { kind: 'invoice', ...x })));
    ok('a year that is not one is refused', badY.every(x => x.status === 400), J(badY.map(x => x.status)));
    const rows = (await org.peek({ team: ada.tid })).count.num;
    ok('the server keeps one row per counter (a kind, or a kind and year): a count, nothing about a document', rows === 3, rows);

    /* ---- devices ---- */
    const a = await B.device(browser), b = await B.device(browser);
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.numd@example.com');
    await B.joinTeam(org, a, b, 'bea.numd@example.com', ['bookings', 'money']);
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.billing = { ...(d.billing || {}), invoicePrefix: 'INV-', quotePrefix: 'Q-' }; for (const i of [1, 2, 3, 4]) d.bookings.push({ id: 'b' + i, title: 'Shoot ' + i, date: '2031-0' + i + '-02', status: 'Confirmed', updatedAt: T0 }); }); await O.settle(); });
    await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const cardText = await until(() => a.page.evaluate(() => { const c = document.querySelector('.org-numbers'); return c && /Next invoice: INV-/.test(c.innerText) ? c.innerText : null; }), 10000);
    ok('the admin\'s Team page has Quote and invoice numbers, with the next number from the server', !!cardText && /Next invoice: INV-0001/.test(cardText), cardText);
    await a.page.click('[data-num-format]'); await a.page.waitForSelector('#org-num-year');
    await a.page.check('#org-num-year'); await a.page.check('#org-num-yearly'); await a.page.selectOption('#org-num-pad', '5'); await a.page.fill('#org-num-next', '7');
    const sample = await a.page.evaluate(() => [...document.querySelectorAll('.sheet p')].map(p => p.textContent).find(t => /look like/.test(t)));
    ok('the format sheet shows what the next invoice will look like', /INV-\d{4}-00007\./.test(sample || ''), sample);
    await tap(a, 'Save');
    await until(() => a.page.evaluate(() => !document.querySelector('#org-num-year')), 5000);
    const bl = await a.page.evaluate(async () => { await O.settle(); const b = O.store.db.billing; return [b.numYear, b.numYearly, b.numPad].join(); });
    ok('…and is saved in the team\'s billing settings', bl === 'true,true,5', bl);

    await makeInvoice(a, 'b1');
    const i1 = await until(async () => { const v = await inv(a, 'b1'); return v && v.number ? v : null; }, 8000);
    const yr = new Date().getFullYear();
    ok('an invoice takes its number from the server, in the team\'s format (its year, five digits, from 7 as set)', !!i1 && i1.number === `INV-${yr}-00007`, i1);
    await until(async () => { await pull(b); return !!(await inv(b, 'b1')); });
    await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); });
    await makeInvoice(b, 'b2');
    const i2 = await until(async () => { const v = await inv(b, 'b2'); return v && v.number ? v : null; }, 8000);
    ok('another member\'s next invoice takes the next number: never the same one', !!i2 && i2.number === `INV-${yr}-00008`, i2);

    /* ---- offline: a draft, which takes its number once back online ---- */
    await b.ctx.setOffline(true);
    await makeInvoice(b, 'b3');
    await new Promise(r => setTimeout(r, 500));
    const off = await inv(b, 'b3');
    ok('made offline, an invoice is a draft with no number', !!off && off.number === '' && off.status === 'Draft', off);
    await makeInvoice(a, 'b4');
    const i4 = await until(async () => { const v = await inv(a, 'b4'); return v && v.number ? v : null; }, 8000);
    await b.ctx.setOffline(false);
    await b.page.evaluate(async () => { await window.logiGo('team'); });
    const i3 = await until(async () => { await b.page.evaluate(async () => { await O.sync.pull(O.team); }); const v = await inv(b, 'b3'); return v && v.number ? v : null; }, 20000);
    ok('back online, the draft takes its number by itself (nobody opened it): the next one, after the one taken meanwhile', !!i3 && !!i4 && i4.number === `INV-${yr}-00009` && i3.number === `INV-${yr}-00010`, [i3, i4]);

    /* ---- a numbered invoice is made void, never deleted ---- */
    await a.page.evaluate(async () => { await O.settle(); });
    await until(async () => { await pull(a); const v = await inv(a, 'b3'), w = await inv(a, 'b2'); return v && v.number && w && w.number; }, 30000);   // (b's two numbers, sent when it is back online, may come in either order)
    await a.page.evaluate(async () => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', 'b2'), 'invoice', null); });
    await a.page.waitForSelector('.sheet form');
    const why = await a.page.evaluate(() => ({ hook: !!window.logiHook, inv: O.store.byId('bookings', 'b2').invoice }));
    await tap(a, 'Delete');
    const voided = await until(async () => { const v = await inv(a, 'b2'); return v && v.status === 'Void' ? v : null; }, 5000);
    ok('Delete on a numbered invoice makes it void: it stays, with its number', !!voided && voided.number === `INV-${yr}-00008`, [voided, why]);
    // a booking deleted with its invoice: a gap, explained on the admins' list
    await a.page.evaluate(async () => { O.store.update(d => { d.bookings = d.bookings.filter(b => b.id !== 'b4'); }); await O.settle(); await window.logiGo('team'); });
    const list = await until(() => a.page.evaluate(() => { const c = document.querySelector('.org-numbers'); if (!c || !c.querySelector('[data-num="9"]')) return null; return { gap: c.querySelector('[data-num="9"]').className, void: c.querySelector('[data-num="8"]').innerText, why: (c.querySelector('.org-num-why') || {}).textContent || '', first: (c.querySelector('[data-num="1"]') || {}).className }; }), 10000);
    ok('the admins\' list marks the void invoice, and the number of the deleted booking as a gap, with why there can be one', !!list && /org-num-gap/.test(list.gap) && /void/.test(list.void) && /Numbers never go back/.test(list.why) && /org-num-gap/.test(list.first), list);
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
