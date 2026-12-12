// Vdex for Organisations, the Projects and Templates cards for everyone (B4a, ideas 5 and 13; docs/organisations-design.md
// §15.14): at 320 and 360px wide in Large and Extra large text nothing scrolls sideways (the Team page, a project's sheet, its
// edit form, Make a template…); every button and choice there is at least 44px high; a project opens from the keyboard;
// in both the light and the dark scheme a project's and a template's name read clearly on their card. Real devices.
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
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, select, input:not([type=radio]):not([type=checkbox]), label.org-proj-swatch, label:has(input[type=checkbox])')])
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
    const a = await B.device(browser);
    await B.startTeam(org, a, 'ada.proja11y@example.com');
    const LONG = 'TEAM-SECRET Harbour-and-coastline-documentary-series-with-a-very-long-unbroken-name';
    await a.page.evaluate(async LONG => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Sam Sound-with-a-long-surname-that-goes-on', role: 'Sound', updatedAt: T0 });
        d.gear.push({ id: 'g1', name: 'FX6 body', category: 'Camera', qty: 1, updatedAt: T0 });
        d.projects.push({ id: 'p1', name: LONG, client: 'Harbour Co', status: 'Active', colour: '#2e9d6a', notes: 'Notes-without-any-spaces-'.repeat(6), links: [{ id: 'l1', label: 'Brief', url: 'https://example.com/' + 'a'.repeat(120) }], at: T0, updatedAt: T0 });
        d.bookings.push({ id: 'b1', title: 'Harbour day 1 ' + 'x'.repeat(60), date: '2030-05-01', endDate: '2030-05-02', status: 'Confirmed', crew: ['c1'], gear: ['g1'], projectId: 'p1', quote: { lines: [{ id: 'q', desc: 'Days', qty: 2, price: 1000 }], taxRate: 0, status: 'Draft', calc: 2 }, updatedAt: T0 });
        d.teamTemplates.push({ id: 't1', name: 'TEAM-SECRET Interview-template-with-a-long-unbroken-name-too', what: 'booking', by: O.team.me.mid, at: T0, days: 2, updatedAt: T0 });
      });
      await O.settle();
      await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team');
    }, LONG);
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-projects [data-proj]') && !!document.querySelector('.org-templates [data-tpl]')), 10000);

    /* ---- narrow screens, larger text ---- */
    const wide = {}, tiny = {};
    for (const text of ['large', 'xlarge']) for (const width of [320, 360]) {
      await a.page.setViewportSize({ width, height: 700 }); await a.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
      await a.page.evaluate(() => window.logiGo('team')); await sleep(400);
      const k = `${text} ${width}`;
      let o = await sideways(a); if (o > 0) wide[k + ' team'] = o;
      const s = await small(a, '.org-projects, .org-templates'); if (s.length) tiny[k + ' cards'] = s;
      await a.page.click('.org-projects [data-proj]');
      await until(() => a.page.evaluate(() => /Day by day/i.test(([...document.querySelectorAll('.sheet')].pop() || {}).innerText || '')), 5000);
      o = await sideways(a); if (o > 0) wide[k + ' project'] = o;
      let t = await small(a, '.sheet'); if (t.length) tiny[k + ' project'] = t;
      await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit').click());
      await a.page.waitForSelector('#org-proj-name');
      o = await sideways(a); if (o > 0) wide[k + ' edit'] = o;
      t = await small(a, '.sheet'); if (t.length) tiny[k + ' edit'] = t;
      await closeAll(a);
      await a.page.click('[data-tpl-make]'); await sleep(400);
      o = await sideways(a); if (o > 0) wide[k + ' make'] = o;
      t = await small(a, '.sheet'); if (t.length) tiny[k + ' make'] = t;
      await closeAll(a);
    }
    await a.page.setViewportSize({ width: 420, height: 860 }); await a.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
    ok('at 320 and 360px, in Large and Extra large text, the Team page, a project\'s sheet, its edit form and Make a template… never scroll sideways (long names wrap)', Object.keys(wide).length === 0, wide);
    ok('…and every button and choice there is at least 44px high', Object.keys(tiny).length === 0, tiny);

    /* ---- the keyboard ---- */
    await a.page.evaluate(() => window.logiGo('team')); await sleep(300);
    const kb = await a.page.evaluate(() => { const r = document.querySelector('.org-projects [data-proj]'); return r && r.tagName === 'BUTTON' && r.tabIndex >= 0; });
    await a.page.focus('.org-projects [data-proj]'); await a.page.keyboard.press('Enter');
    const opened = await until(() => a.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s && /Day by day/i.test(s.innerText); }), 5000);
    ok('a project in the card is a button reached by Tab, and Enter opens its sheet', kb && !!opened, { kb, opened, active: await a.page.evaluate(() => document.activeElement && document.activeElement.outerHTML.slice(0, 200)), sheets: await a.page.evaluate(() => [...document.querySelectorAll('.sheet')].map(s => s.innerText.slice(0, 400))) });
    await closeAll(a);
    const names = await a.page.evaluate(() => [...document.querySelectorAll('.org-projects [data-proj]')].every(r => (r.textContent || '').includes('TEAM-SECRET')));
    ok('the colour dot is never the only sign of a project: its name is in the row', names);

    /* ---- both schemes ---- */
    const seen = {};
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      seen[scheme] = { project: +(await contrast(a, '.org-projects [data-proj] .org-proj-name')).toFixed(2), template: +(await contrast(a, '.org-templates [data-tpl] .org-proj-name')).toFixed(2), facts: +(await contrast(a, '.org-projects [data-proj] .org-proj-facts')).toFixed(2) };
    }
    ok('in the light and the dark scheme, a project\'s and a template\'s name read clearly (contrast 4.5:1 or more), and so do a project\'s facts', ['light', 'dark'].every(s => seen[s].project >= 4.5 && seen[s].template >= 4.5 && seen[s].facts >= 4.5), seen);
  } catch (e) { ok('the spec ran', false, e.stack); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
