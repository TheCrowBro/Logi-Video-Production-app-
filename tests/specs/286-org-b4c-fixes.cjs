// Vdex for Organisations, B4c after review (docs/organisations-design.md §15.16): quote and invoice numbers stay unique
// when the team turns "Start again at 1 each year" on and off; a void invoice is never deleted; the next quote number
// can be set as the next invoice number can. Real routes and a real device.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const docOf = (d, id, kind = 'invoice') => d.page.evaluate(([i, k]) => { const b = O.store.byId('bookings', i); return b && b[k] ? { number: b[k].number || '', status: b[k].status } : null; }, [id, kind]);
const makeDoc = async (d, id, kind = 'invoice') => { await d.page.evaluate(async ([i, k]) => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', i), k, null, { lines: [{ desc: 'Day', qty: 1, price: 900 }] }); }, [id, kind]); await d.page.waitForSelector('.sheet form'); await tap(d, 'Save'); return until(async () => { const v = await docOf(d, id, kind); return v && v.number ? v : null; }, 8000); };
const setBilling = (d, v) => d.page.evaluate(async x => { O.store.update(db => { db.billing = { ...(db.billing || {}), ...x, updatedAt: Date.now() }; }); await O.settle(); }, v);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser); a.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.fix@example.com');
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.billing = { ...(d.billing || {}), invoicePrefix: 'INV-', quotePrefix: 'Q-' }; for (const i of [1, 2, 3, 4, 5, 6]) d.bookings.push({ id: 'b' + i, title: 'Shoot ' + i, date: '2031-0' + i + '-02', status: 'Confirmed', updatedAt: T0 }); }); await O.settle(); await (await import('./js/org/shell.js')).open(O.team, { front: true }); });

    /* ---- "Start again at 1 each year" on, then off, then on again: never a number twice ---- */
    const got = [];
    await setBilling(a, { numYear: true, numYearly: true });
    got.push(await makeDoc(a, 'b1'), await makeDoc(a, 'b2'));
    await setBilling(a, { numYear: true, numYearly: false });
    got.push(await makeDoc(a, 'b3'));
    await setBilling(a, { numYear: true, numYearly: true });
    got.push(await makeDoc(a, 'b4'));
    const nums = got.map(x => x && x.number);
    ok('turning "Start again at 1 each year" off and on again never hands out a number already in use', nums.every(Boolean) && new Set(nums).size === nums.length, nums);

    /* ---- a void invoice is never deleted ---- */
    await a.page.evaluate(async () => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', 'b1'), 'invoice', null); });
    await a.page.waitForSelector('.sheet form'); await tap(a, 'Delete');
    const v1 = await until(async () => { const v = await docOf(a, 'b1'); return v && v.status === 'Void' ? v : null; }, 5000);
    await a.page.evaluate(async () => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', 'b1'), 'invoice', null); });
    await a.page.waitForSelector('.sheet form'); await tap(a, 'Delete');
    await new Promise(r => setTimeout(r, 400));
    const v2 = await docOf(a, 'b1');
    ok('Delete on a void invoice leaves it, void, with its number', !!v1 && !!v2 && v2.status === 'Void' && v2.number === v1.number, [v1, v2]);

    /* ---- the next quote number ---- */
    await a.page.evaluate(async () => { await window.logiGo('team'); });
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-num-format]')), 10000);
    await a.page.click('[data-num-format]'); await a.page.waitForSelector('#org-num-year');
    const hasQ = await a.page.evaluate(() => !!document.querySelector('#org-num-qnext'));
    ok('the number format sheet has a Next quote number', hasQ);
    if (hasQ) {
      await a.page.uncheck('#org-num-year'); await a.page.fill('#org-num-qnext', '40');
      await tap(a, 'Save');
      await until(() => a.page.evaluate(() => !document.querySelector('#org-num-year')), 5000);
      const q = await makeDoc(a, 'b5', 'quote');
      ok('…and the next quote takes it', !!q && q.number === 'Q-0040', q);
    }

    /* ---- a rate card's tax rate and currency on the document it prices ---- */
    await a.page.evaluate(async () => { const R = await import('./js/org/rates-ui.js'); O.store.update(d => { d.profile = { ...(d.profile || {}), currency: '£' }; d.billing = { ...(d.billing || {}), taxRate: 20, taxLabel: 'VAT' }; }); R.save(O.team, { id: 'rcEU', name: 'Euro clients', currency: 'EUR', tax: 7, taxLabel: 'MwSt', clients: ['Bergfilm'], rows: [{ id: 'r1', what: 'role', ref: 'Camera', day: 800 }] }, false); O.store.update(d => { const x = d.bookings.find(z => z.id === 'b6'); x.client = 'Bergfilm'; x.updatedAt = Date.now(); }); await O.settle(); await window.logiGo('team'); await window.logiGo('bookings'); });
    await until(() => a.page.evaluate(() => !!(window.logiHook && window.logiHook('hire-rate', O.store.byId('bookings', 'b6'), { rate: '', role: 'Camera' }))), 8000);   // (the rate cards' module has come)
    await a.page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); });
    await a.page.evaluate(async () => { const m = await import('./js/money.js'); m.editMoney(O.store.byId('bookings', 'b6'), 'invoice', null, { lines: m.suggestLines(O.store.byId('bookings', 'b6'), 'invoice') }); });
    await a.page.waitForSelector('.sheet form');
    const form = await a.page.evaluate(() => { const f = [...document.querySelectorAll('.sheet form')].pop(), v = n => { const i = f.querySelector(`[data-key="${n}"]`); return i ? i.value : null; }; return { taxRate: v('taxRate'), taxLabel: v('taxLabel'), toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }; });
    ok('a document priced from a client\'s rate card takes that card\'s tax rate and name', form.taxRate === '7' && form.taxLabel === 'MwSt', form);
    ok('…and, the card being in another currency than the team\'s documents, says so', /EUR/.test(form.toasts) && /£/.test(form.toasts), form);
    const same = await a.page.evaluate(async () => { const R = await import('./js/org/rates.js'), db = { rateCards: [{ id: 'k', name: 'UK', currency: 'GBP', clients: ['Kent'], rows: [] }, { id: 'n', name: 'No tax', currency: '', clients: ['Nil'], rows: [] }] }; const a = R.docTerms(db, { client: 'Kent' }, '£'), n = R.docTerms(db, { client: 'Nil' }, '£'); return [a.other, n.other, JSON.stringify(n.values), R.docTerms(db, { client: 'Other' }, '£')]; });
    ok('…but not when the card is in the documents\' currency (GBP and £), or names none; a card with no tax leaves the team\'s', same[0] === false && same[1] === false && same[2] === '{}' && same[3] === null, same);
    await a.page.keyboard.press('Escape');
    ok('no page error', a.errors.length === 0, a.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
