// Vdex for Organisations, B4c's cards for everyone (ideas 7 and 17; docs/organisations-design.md §15.16): at 320 and 360px
// wide in Large and Extra large text nothing scrolls sideways (the Team page's Rate cards, Quote and invoice numbers and My
// calendar feed, a rate card's sheet, Number format, Turn on…); every button and choice there is at least 44px high and
// every field labelled; the cards work from the keyboard; in both schemes their words read clearly. Real devices.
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
// every button and choice in the given places that is shown and smaller than 44px high
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, a.btn, select, input:not([type=radio]):not([type=checkbox]), label:has(input[type=checkbox]), .field.org-feed-check')])
  .filter(e => e.offsetParent !== null).map(e => ({ t: (e.textContent || e.id || e.tagName).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height) })).filter(x => x.h < 44), sel);
// WCAG contrast of an element's text against the first background behind it that is not see-through
const contrast = (d, sel) => d.page.evaluate(sel => {
  const e = document.querySelector(sel); if (!e) return 0;
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  let bg = null; for (let n = e; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) bg = c; }
  bg = bg || rgb(getComputedStyle(document.body).backgroundColor);
  const L = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const a = L(rgb(getComputedStyle(e).color)), b = L(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}, sel);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser); a.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.b4ca11y@example.com');
    await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.gear.push({ id: 'g1', name: 'FX6 body', category: 'Camera', qty: 1, updatedAt: T0 });
        d.rateCards.push({ id: 'r1', name: 'TEAM-SECRET Standard-rates-with-a-very-long-unbroken-name-for-a-narrow-screen', currency: 'GBP', tax: 20, taxLabel: 'VAT', isDefault: true, defAt: T0, clients: ['Harbour-and-coastline-company-with-a-long-name'], rows: [{ id: 'x1', what: 'role', ref: 'Director-of-photography-and-camera-operator', day: 650, half: 400, hour: 90, ot: 120, kit: 0 }, { id: 'x2', what: 'gear', ref: 'g1', day: 150 }], updatedAt: T0 });
        d.billing = { ...(d.billing || {}), invoicePrefix: 'INV-', quotePrefix: 'Q-' };
        d.bookings.push({ id: 'b1', title: 'Harbour day ' + 'x'.repeat(60), date: '2031-05-01', status: 'Confirmed', invoice: { number: 'INV-0001', status: 'Sent', date: '2031-05-02', lines: [] }, updatedAt: T0 });
      });
      await O.settle();
      await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team');
    });
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-rates [data-rate]') && !!document.querySelector('.org-numbers [data-num-format]') && !!document.querySelector('.org-feed [data-feed-on]:not([disabled])')), 15000);

    /* ---- narrow screens, larger text ---- */
    const wide = {}, tiny = {}; let onSeen = false;
    const sheetOf = async (k, open, ready) => { await open(); await a.page.waitForSelector(ready); await sleep(250); const o = await sideways(a); if (o > 0) wide[k] = o; const t = await small(a, '.sheet'); if (t.length) tiny[k] = t; await closeAll(a); };
    for (const [text, width] of [['normal', 320], ['large', 320], ['large', 360], ['xlarge', 320], ['xlarge', 360]]) {
      await a.page.setViewportSize({ width, height: 700 }); await a.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
      await a.page.evaluate(() => window.logiGo('team')); await sleep(400);
      const k = `${text} ${width}`;
      let o = await sideways(a); if (o > 0) wide[k + ' team'] = o;
      let s = await small(a, '.org-rates, .org-numbers, .org-feed'); if (s.length) tiny[k + ' cards'] = s;
      if (!onSeen) {   // the feed's card once on: its address, Subscribe, Copy, Renew and Turn off
        await a.page.click('[data-feed-on]'); await a.page.waitForSelector('#org-feed-sure'); await a.page.check('#org-feed-sure');
        await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(b => b.textContent.trim() === 'Turn on').click());
        onSeen = await until(() => a.page.evaluate(() => !!document.querySelector('[data-feed-addr]')), 10000);
        await sleep(300); o = await sideways(a); if (o > 0) wide[k + ' feed on'] = o;
        s = await small(a, '.org-feed'); if (s.length) tiny[k + ' feed on'] = s;
        await sheetOf(k + ' feed fields', () => a.page.click('[data-feed-change]'), '#org-feed-f-title');
        await a.page.click('[data-feed-off]'); await until(() => a.page.evaluate(() => !!document.querySelector('.org-feed [data-feed-on]:not([disabled])')), 10000);
      }
      await sheetOf(k + ' rate card', () => a.page.click('.org-rates [data-rate-open]'), '#org-rate-name');
      await sheetOf(k + ' new rate card', () => a.page.click('.org-rates [data-rate-new]'), '#org-rate-name');
      await sheetOf(k + ' number format', () => a.page.click('[data-num-format]'), '#org-num-year');
      await sheetOf(k + ' feed', () => a.page.click('[data-feed-on]'), '#org-feed-sure');
    }
    await a.page.setViewportSize({ width: 420, height: 860 }); await a.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
    ok('at 320 and 360px, in Large and Extra large text (and normal text at 320px), the Team page\'s Rate cards, numbers and calendar feed cards (the feed\'s also when on, with its address) and their sheets never scroll sideways (long names wrap)', !!onSeen && Object.keys(wide).length === 0, { onSeen, wide });
    ok('…and every button and choice there is at least 44px high', Object.keys(tiny).length === 0, tiny);

    /* ---- labels ---- */
    const unlabelled = {};
    for (const [k, open, ready] of [['rate card', () => a.page.click('.org-rates [data-rate-open]'), '#org-rate-name'], ['number format', () => a.page.click('[data-num-format]'), '#org-num-year'], ['feed', () => a.page.click('[data-feed-on]'), '#org-feed-sure']]) {
      await open(); await a.page.waitForSelector(ready);
      const u = await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('input:not([type=hidden]), select, textarea')].filter(e => e.offsetParent !== null && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.getAttribute('aria-label') && !e.closest('label')).map(e => e.outerHTML.slice(0, 120)));
      if (u.length) unlabelled[k] = u; await closeAll(a);
    }
    ok('every field in the rate card, number format and feed sheets has a label', Object.keys(unlabelled).length === 0, unlabelled);

    /* ---- the keyboard ---- */
    await a.page.evaluate(() => window.logiGo('team')); await sleep(300);
    const reach = await a.page.evaluate(() => ['.org-rates [data-rate-open]', '[data-num-format]', '[data-feed-on]'].map(s => { const e = document.querySelector(s); return !!e && e.tagName === 'BUTTON' && e.tabIndex >= 0 && !e.disabled; }));
    await a.page.focus('[data-feed-on]'); await a.page.keyboard.press('Enter');
    const opened = await until(() => a.page.evaluate(() => !!document.querySelector('#org-feed-sure')), 5000);
    await a.page.focus('#org-feed-sure'); await a.page.keyboard.press('Space');
    const ticked = await a.page.evaluate(() => document.querySelector('#org-feed-sure').checked);
    await closeAll(a);
    ok('the cards\' buttons are reached by Tab, Enter opens the feed\'s sheet and Space ticks its choices', reach.every(Boolean) && !!opened && ticked, { reach, opened, ticked });

    /* ---- both schemes ---- */
    const seen = {};
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      seen[scheme] = { rate: +(await contrast(a, '.org-rates [data-rate] strong')).toFixed(2), num: +(await contrast(a, '.org-numbers [data-num] strong')).toFixed(2), feed: +(await contrast(a, '.org-feed h2')).toFixed(2) };
      await a.page.click('[data-feed-on]'); await a.page.waitForSelector('.org-feed-warn');
      seen[scheme].warn = +(await contrast(a, '.org-feed-warn')).toFixed(2); await closeAll(a);
    }
    ok('in the light and the dark scheme, a rate card\'s name, a number, the feed card and the feed\'s warning read clearly (contrast 4.5:1 or more)', ['light', 'dark'].every(s => Object.values(seen[s]).every(v => v >= 4.5)), seen);
  } catch (e) { ok('the spec ran', false, e.stack); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
