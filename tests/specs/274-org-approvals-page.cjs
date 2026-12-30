// Vdex for Organisations, approvals and availability on screen for everyone (B4b, ideas 2 and 3; docs/organisations-design.md
// §15.15): the admin sets what needs approval on the Team page by taps; an approver sees a count on the Approvals card and
// decides in a sheet with a note; the asker sees the answer and the signed history, and withdraws by a tap; a member never
// sees the settings. Then, at 320 and 360px wide in Large and Extra large text, the Availability and Approvals cards and their
// sheets never scroll sideways and every button and choice is at least 44px high; the grid's days are reached by Tab and
// open from the keyboard; in the light and the dark scheme the cards' words read clearly. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(150); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await O.P.refresh(O.team); await O.settle(); });
const teamPage = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-appr')); });
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });
const sideways = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return Math.max(document.documentElement.scrollWidth - innerWidth, s ? s.scrollWidth - s.clientWidth : 0); });
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, select, textarea, input:not([type=radio]):not([type=checkbox]), label:has(input[type=checkbox])')])
  .filter(e => e.offsetParent !== null).map(e => ({ t: (e.textContent || e.id || e.tagName).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height) })).filter(x => x.h < 44), sel);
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
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.apage@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.apage@example.com', ['bookings', 'crew']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.P = await import('./js/org/approvals.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    await a.page.evaluate(async () => {
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Bea Boom-with-a-long-surname-that-goes-on', email: 'bea.apage@example.com', updatedAt: T0 });
        for (const id of ['k1', 'k2']) d.bookings.push({ id, title: 'TEAM-SECRET Harbour-documentary-with-a-long-unbroken-name ' + id, date: '2030-04-1' + id.slice(1), status: 'Quoted', crew: ['c1'], gear: [], kits: [], updatedAt: T0 });
      });
      await O.settle();
    });

    /* ---- the admin sets the rule by taps ---- */
    await teamPage(a);
    await a.page.click('[data-appr-settings]');
    await a.page.waitForSelector('.org-appr-settings');
    const gearOff = await a.page.evaluate(() => document.querySelector('[data-appr-what="gear"]').disabled);
    await a.page.check('[data-appr-what="confirm"]'); await a.page.check('[data-appr-what="timeoff"]');
    await a.page.selectOption('#org-appr-who', 'admin');
    await a.page.click('[data-appr-save]');
    const set = await until(() => a.page.evaluate(() => { const r = O.P.rule(O.team); return r.what.join() === 'confirm,timeoff' && r.who === 'admin' ? r : false; }));
    ok('the admin ticks what needs approval and who approves, and Save writes the team\'s rule', !!set, await a.page.evaluate(() => O.P.rule(O.team)));
    ok('…equipment check-out is shown but not offered yet', gearOff === true);
    const labels = await a.page.evaluate(() => [...document.querySelectorAll('.org-appr-settings input, .org-appr-settings select')].every(e => e.closest('label') || document.querySelector(`label[for="${e.id}"]`)));
    ok('…every choice in the settings has its label', labels);

    /* ---- a member asks; the approver sees a count and decides with a note ---- */
    await pull(b);
    const ids = await b.page.evaluate(async () => {
      const out = [];
      for (const k of ['k1', 'k2']) { const r = await O.P.ask(O.team, { what: 'confirm', ref: k, want: 'Confirmed', from: 'Quoted' }); O.store.update(d => { d.bookings.find(x => x.id === k).approval = r.id; }); out.push(r.id); }
      await O.settle(); return out;
    });
    const noSettings = await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-appr')); return !document.querySelector('[data-appr-settings]'); });
    ok('a member sees the Approvals card but not its settings', noSettings);
    await pull(a); await a.page.evaluate(() => window.logiGo('team'));
    const badge = await until(() => a.page.evaluate(() => { const n = document.querySelector('.org-appr-n'); return n && n.textContent === '2' ? n.getAttribute('aria-label') : false; }));
    ok('the approver\'s Approvals card shows how many wait, with words for a screen reader', badge === '2 waiting for you', badge);
    const notice = await a.page.evaluate(() => O.team.notices().some(n => n.kind === 'approval' && /asks for approval/.test(n.text || '')));
    ok('…and a notice on the approver\'s device says someone asks', notice);
    await a.page.click(`[data-appr-yes="${ids[0]}"]`);
    await a.page.waitForSelector('#org-appr-note');
    const noteLabel = await a.page.evaluate(() => !!document.querySelector('label[for="org-appr-note"]'));
    await a.page.fill('#org-appr-note', 'TEAM-SECRET go ahead');
    await a.page.click('[data-appr-done]');
    const decided = await until(() => a.page.evaluate(id => { O.P.refresh(O.team); return O.P.stateNow(id) === 'approved'; }, ids[0]));
    ok('Approve opens a sheet with a labelled note; its Approve signs the step', noteLabel && !!decided);
    const one = await until(() => a.page.evaluate(() => { const n = document.querySelector('.org-appr-n'); return n && n.textContent === '1'; }));
    ok('…and the count goes down', !!one);

    /* ---- the asker sees it, its history, and withdraws the other by a tap ---- */
    await pull(b); await b.page.evaluate(() => window.logiGo('team'));
    const seen = await until(() => b.page.evaluate(() => /approved/.test((document.querySelector('.org-appr') || {}).textContent || '') && document.querySelectorAll('[data-appr-withdraw]').length === 1));
    ok('the asker\'s card lists their requests: the approved one, and Withdraw only on the one still waiting', !!seen, await b.page.evaluate(() => (document.querySelector('.org-appr') || {}).textContent));
    await b.page.evaluate(() => [...document.querySelectorAll('.org-appr li')].find(li => /approved/.test(li.textContent)).querySelector('button').click());
    const hist = await until(() => b.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s && /asked/.test(s.textContent) && /approved/.test(s.textContent) && /TEAM-SECRET go ahead/.test(s.textContent) ? s.textContent : false; }));
    ok('…History shows each step with who, when and the note', !!hist, await b.page.evaluate(() => [...document.querySelectorAll('.sheet')].map(s => s.textContent)));
    await closeAll(b);
    await b.page.click(`[data-appr-withdraw="${ids[1]}"]`);
    const gone = await until(() => b.page.evaluate(id => { O.P.refresh(O.team); return O.P.stateNow(id) === 'withdrawn'; }, ids[1]));
    ok('…Withdraw takes the request back', !!gone);
    await pull(a); await a.page.evaluate(() => window.logiGo('team'));
    const none = await until(() => a.page.evaluate(() => !document.querySelector('.org-appr-n') && /Nothing waits for you/.test(document.querySelector('.org-appr').textContent)));
    ok('…and the approver no longer sees it waiting', !!none);

    /* ---- a waiting request for the screens below ---- */
    await b.page.evaluate(async () => { const r = await O.P.ask(O.team, { what: 'confirm', ref: 'k2', want: 'Confirmed', from: 'Quoted' }); O.store.update(d => { d.bookings.find(x => x.id === 'k2').approval = r.id; }); await O.settle(); });
    await pull(a);
    await a.page.evaluate(() => window.logiGo('team'));
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-appr [data-appr-yes]') && !!document.querySelector('.org-avail [data-av-mine]')));

    /* ---- narrow screens, larger text ---- */
    const wide = {}, tiny = {};
    for (const text of ['large', 'xlarge']) for (const width of [320, 360]) {
      await a.page.setViewportSize({ width, height: 700 }); await a.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
      await a.page.evaluate(() => window.logiGo('team')); await sleep(400);
      await until(() => a.page.evaluate(() => !!document.querySelector('.org-appr [data-appr-yes]')), 5000);
      const k = `${text} ${width}`;
      let o = await sideways(a); if (o > 0) wide[k + ' team'] = o;
      let s = await small(a, '.org-appr, .org-avail'); if (s.length) tiny[k + ' cards'] = s;
      await a.page.click('[data-appr-settings]'); await a.page.waitForSelector('.org-appr-settings');
      o = await sideways(a); if (o > 0) wide[k + ' settings'] = o;
      s = await small(a, '.org-appr'); if (s.length) tiny[k + ' settings'] = s;
      await a.page.click('[data-appr-settings]');
      await a.page.click('.org-appr [data-appr-yes]'); await a.page.waitForSelector('#org-appr-note');
      o = await sideways(a); if (o > 0) wide[k + ' decide'] = o;
      s = await small(a, '.sheet'); if (s.length) tiny[k + ' decide'] = s;
      await closeAll(a);
      await a.page.click('[data-av-mine]'); await a.page.click('[data-av-add]'); await a.page.waitForSelector('#org-av-from');
      o = await sideways(a); if (o > 0) wide[k + ' my days'] = o;
      s = await small(a, '.sheet'); if (s.length) tiny[k + ' my days'] = s;
      await closeAll(a);
    }
    await a.page.setViewportSize({ width: 420, height: 860 }); await a.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
    ok('at 320 and 360px, in Large and Extra large text, the Team page, the approval settings, Approve and My days never scroll sideways', Object.keys(wide).length === 0, wide);
    ok('…and every button and choice there is at least 44px high', Object.keys(tiny).length === 0, tiny);

    /* ---- the keyboard ---- */
    await a.page.evaluate(() => window.logiGo('team')); await sleep(300);
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-avail button.org-av-btn')), 5000);
    const kb = await a.page.evaluate(() => { const c = document.querySelector('.org-avail button.org-av-btn[tabindex="0"]'); return !!c && /\d/.test(c.getAttribute('aria-label') || ''); });
    await a.page.focus('.org-avail button.org-av-btn[tabindex="0"]'); await a.page.keyboard.press('Enter');
    const opened = await until(() => a.page.evaluate(() => !!document.querySelector('.more-menu [role=menuitemradio]') && document.activeElement.closest('.more-menu') !== null), 5000);
    await a.page.keyboard.press('Escape');
    ok('a day in the grid is a button reached by Tab, named with the person and the day, and Enter opens the day\'s menu', kb && !!opened, { kb, opened });
    await closeAll(a);
    await a.page.focus('.org-appr [data-appr-yes]'); await a.page.keyboard.press('Enter');
    ok('…and Approve opens from the keyboard too', !!(await until(() => a.page.evaluate(() => !!document.querySelector('#org-appr-note')), 5000)));
    await closeAll(a);

    /* ---- both schemes ---- */
    const seen2 = {};
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      seen2[scheme] = { appr: +(await contrast(a, '.org-appr-list li strong')).toFixed(2), who: +(await contrast(a, '.org-avail .org-av-who')).toFixed(2), day: +(await contrast(a, '.org-avail .org-av-btn')).toFixed(2) };
    }
    ok('in the light and the dark scheme, the Approvals card\'s names and the grid\'s names and days read clearly (4.5:1 or more)', ['light', 'dark'].every(s => Object.values(seen2[s]).every(v => v >= 4.5)), seen2);
    void bm;
  } catch (e) { ok('the spec ran', false, e.stack); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
