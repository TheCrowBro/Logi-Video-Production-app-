// Vdex for Organisations, Team Budget (track tb2; docs/organisations-design.md §15.17): the expense claims card, the gear
// wish list and the managers' cards (this week, shoots near or over budget, department budgets, owed back, a quote) at
// 320 and 360px in Large and Extra large text never scroll sideways, every button is 44px high or more, every field in
// their sheets has a label, the buttons are reached by the keyboard, and the light and dark schemes read clearly.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(150); } };
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });
const sideways = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return Math.max(document.documentElement.scrollWidth - innerWidth, s ? s.scrollWidth - s.clientWidth : 0); });
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, a.btn, select, input:not([type=radio]):not([type=checkbox]), label:has(input[type=checkbox]), summary')])
  .filter(e => e.offsetParent !== null).map(e => ({ t: (e.textContent || e.id || e.tagName).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height) })).filter(x => x.h < 44), sel);
const contrast = (d, sel) => d.page.evaluate(sel => {
  const e = document.querySelector(sel); if (!e) return 0;
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  let bg = null; for (let n = e; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) bg = c; }
  bg = bg || rgb(getComputedStyle(document.body).backgroundColor);
  const L = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const a = L(rgb(getComputedStyle(e).color)), b = L(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}, sel);
const TODAY = new Date().toISOString().slice(0, 10);
const LONG = 'TEAM-SECRET-a-very-long-unbroken-name-for-a-narrow-screen-' + 'x'.repeat(40);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser); a.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.tba11y@example.com');
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady; }));
    await a.page.evaluate(async ({ today, LONG }) => {
      O.C = await import('./js/org/claims.js'); O.W = await import('./js/org/wishes.js');
      await O.team.admin.approve({ who: 'admin', what: [], more: ['overbudget', 'claim', 'gear-buy'] }); await O.settle();
      O.store.update(d => {
        d.bookings.push({ id: 'o1', title: 'Over ' + LONG, client: 'Harbour Co', date: today, status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', cat: 'Travel', desc: LONG, qty: 1, rate: 100, actual: 140 }] }, updatedAt: Date.now() });
        d.bookings.push({ id: 'o2', title: 'Near ' + LONG, client: 'Harbour Co', date: today, status: 'Confirmed', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', cat: 'Venue', desc: 'Studio', qty: 1, rate: 100, actual: 85 }] }, updatedAt: Date.now() });
        d.gear.push({ id: 'g1', name: 'Old ' + LONG, category: 'Camera', qty: 1, purchased: '2015-01-01', value: 900, updatedAt: Date.now() });
      });
      await O.settle();
      await O.C.make(O.team, { what: LONG, cat: 'Gear', amount: 18, currency: '£' }).catch(e => { O.claimErr = e.message; });
      await O.W.add(O.team, { name: 'Wish ' + LONG, cat: 'Lens', prio: 'high', why: LONG, price: 2400 }).catch(e => { O.wishErr = e.message; });
      await O.settle();
      await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team');
    }, { today: TODAY, LONG });
    // the managers' cards go where Team Budget's section asks for them ('tb-cards'); here a place after the Team page's cards
    const mount = () => a.page.evaluate(() => { let el = document.getElementById('tb-a11y'); if (!el || !el.isConnected) { el = document.createElement('div'); el.id = 'tb-a11y'; (document.querySelector('.org-tb-claims') || document.body).closest('section').after(el); window.logiHook('tb-cards', el); } });
    const ready = () => until(async () => { await mount(); return a.page.evaluate(() => !!document.querySelector('.org-tb-claims [data-claim]') && !!document.querySelector('.org-tb-wishes [data-wish]') && !!document.querySelector('.org-tb-shoots [data-over]') && !!document.querySelector('.org-tb-week')); }, 15000);
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-tb-claims')), 15000); await mount();
    const seenAll = await ready();
    ok('the claims card, the wish list and the managers\' cards are on the Team page with their rows', !!seenAll, await a.page.evaluate(() => ({ c: !!document.querySelector('.org-tb-claims [data-claim]'), w: !!document.querySelector('.org-tb-wishes [data-wish]'), s: !!document.querySelector('.org-tb-shoots [data-over]'), e: [O.claimErr, O.wishErr] })));

    /* ---- narrow screens, larger text ---- */
    const wide = {}, tiny = {};
    const sheetOf = async (k, open, readySel) => { await open(); await a.page.waitForSelector(readySel); await sleep(250); const o = await sideways(a); if (o > 0) wide[k] = o; const t = await small(a, '.sheet'); if (t.length) tiny[k] = t; await closeAll(a); };
    const CARDS = '.org-tb-claims, .org-tb-wishes, .org-tb-card';
    for (const [text, width] of [['normal', 320], ['large', 320], ['large', 360], ['xlarge', 320], ['xlarge', 360]]) {
      await a.page.setViewportSize({ width, height: 700 }); await a.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
      await a.page.evaluate(() => window.logiGo('team')); await sleep(300); await until(() => a.page.evaluate(() => !!document.querySelector('.org-tb-claims')), 8000); await mount(); await ready(); await sleep(200);
      const k = `${text} ${width}`;
      const o = await sideways(a); if (o > 0) wide[k + ' team'] = o;
      const s = await small(a, CARDS); if (s.length) tiny[k + ' cards'] = s;
      await sheetOf(k + ' new claim', () => a.page.click('[data-claim-new]'), '#org-claim-what');
      await sheetOf(k + ' a claim', () => a.page.click('.org-tb-claims [data-claim] button'), '.sheet');
      await sheetOf(k + ' new wish', () => a.page.click('[data-wish-new]'), '#org-wish-name');
      await sheetOf(k + ' quote', () => a.page.click('[data-quote-new]'), '#org-tbq-b');
    }
    await a.page.setViewportSize({ width: 420, height: 860 }); await a.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
    ok('at 320 and 360px, in Large and Extra large text (and normal text at 320px), the Team Budget cards and their sheets never scroll sideways (long names wrap)', !!seenAll && Object.keys(wide).length === 0, wide);
    ok('…and every button and choice there is at least 44px high', Object.keys(tiny).length === 0, tiny);

    /* ---- labels and words ---- */
    const unlabelled = {};
    for (const [k, open, readySel] of [['claim', () => a.page.click('[data-claim-new]'), '#org-claim-what'], ['wish', () => a.page.click('[data-wish-new]'), '#org-wish-name'], ['quote', () => a.page.click('[data-quote-new]'), '#org-tbq-b']]) {
      await a.page.evaluate(() => window.logiGo('team')); await sleep(300); await mount(); await ready();
      await open(); await a.page.waitForSelector(readySel);
      const u = await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('input:not([type=hidden]), select, textarea')].filter(e => e.offsetParent !== null && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.getAttribute('aria-label') && !e.closest('label')).map(e => e.outerHTML.slice(0, 120)));
      if (u.length) unlabelled[k] = u; await closeAll(a);
    }
    ok('every field in the claim, wish and quote sheets has a label', Object.keys(unlabelled).length === 0, unlabelled);
    const words = await a.page.evaluate(() => ({ claim: (document.querySelector('.org-tb-claims .org-tb-state') || {}).textContent, over: [...document.querySelectorAll('.org-tb-shoots .org-tb-state')].map(e => e.textContent), bars: [...document.querySelectorAll('.org-tb-bar')].map(e => e.getAttribute('aria-label') || e.getAttribute('role')) }));
    ok('state is said in words, not by colour alone (a claim\'s state, a shoot\'s level, a bar\'s share)', !!words.claim && words.over.length >= 2 && words.over.every(Boolean) && words.bars.length >= 2 && words.bars.every(x => /%/.test(x || '')), words);

    /* ---- the keyboard ---- */
    const reach = await a.page.evaluate(() => ['[data-claim-new]', '[data-wish-new]', '[data-quote-new]', '.org-tb-claims [data-claim] button'].map(s => { const e = document.querySelector(s); return !!e && e.tagName === 'BUTTON' && e.tabIndex >= 0 && !e.disabled; }));
    await a.page.focus('[data-claim-new]'); await a.page.keyboard.press('Enter');
    const opened = await until(() => a.page.evaluate(() => !!document.querySelector('#org-claim-what')), 5000);
    await closeAll(a);
    ok('the cards\' buttons are reached by Tab and Enter opens a claim\'s sheet', reach.every(Boolean) && !!opened, { reach, opened });

    /* ---- both schemes ---- */
    const seen = {};
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      seen[scheme] = {};
      for (const [k, sel] of [['claims', '.org-tb-claims h2'], ['claim', '.org-tb-claims [data-claim] strong'], ['state', '.org-tb-claims .org-tb-state'], ['amount', '.org-tb-claims .org-tb-amt'], ['wish', '.org-tb-wishes [data-wish] strong'], ['week', '.org-tb-week h2'], ['over', '.org-tb-shoots .org-tb-state'], ['quote', '.org-tb-quote h2']]) seen[scheme][k] = +(await contrast(a, sel)).toFixed(2);
    }
    ok('in the light and the dark scheme, the cards\' headings, names, amounts and states read clearly (contrast 4.5:1 or more)', ['light', 'dark'].every(s => Object.values(seen[s]).every(v => v >= 4.5)), seen);
  } catch (e) { ok('the spec ran', false, e.stack); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
