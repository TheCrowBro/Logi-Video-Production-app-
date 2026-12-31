// Vdex for Organisations, the Projects card and a project's sheet (B4a, idea 5; docs/organisations-design.md §15.14):
// the admin makes a project on the Team page, puts bookings in it from the project and from the booking editor; the
// project's sheet has its bookings in date order, who and what is on which day, its totals (money only on a device
// holding Money), and Take out; the booking's page names its project; archiving the project offers to archive its
// bookings. A member without Money sees no money in it. The person's own Vdex has none of it. Real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const top = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? { title: (s.querySelector('.sheet-head h2') || {}).textContent, text: s.innerText } : null; });
const tap = (d, text, scope = '.sheet') => d.page.evaluate(([t, sc]) => { const s = sc === '.sheet' ? [...document.querySelectorAll('.sheet')].pop() : document.querySelector(sc); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, [text, scope]);
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.projp@example.com');
    await B.joinTeam(org, a, b, 'bea.projp@example.com', ['bookings', 'crew', 'gear']);
    await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Sam Sound', role: 'Sound', updatedAt: T0 }, { id: 'c2', name: 'Cal Camera', role: 'Camera', updatedAt: T0 });
        d.gear.push({ id: 'g1', name: 'FX6 body', category: 'Camera', qty: 1, updatedAt: T0 });
        d.bookings.push({ id: 'b2', title: 'Harbour day 2', date: '2030-05-04', status: 'Confirmed', crew: ['c2'], gear: [], quote: { lines: [{ id: 'q', desc: 'Day', qty: 1, price: 500 }], taxRate: 0, status: 'Draft', calc: 2 }, updatedAt: T0 });
        d.bookings.push({ id: 'b1', title: 'Harbour day 1', date: '2030-05-01', endDate: '2030-05-02', status: 'Confirmed', crew: ['c1', 'c2'], gear: ['g1'], quote: { lines: [{ id: 'q', desc: 'Days', qty: 2, price: 1000 }], taxRate: 0, status: 'Draft', calc: 2 }, updatedAt: T0 });
        d.bookings.push({ id: 'b3', title: 'Pick-ups', date: '2030-05-09', status: 'Enquiry', crew: [], gear: [], updatedAt: T0 });
      });
      await O.settle();
    });

    /* ---- the admin makes a project on the Team page ---- */
    await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const card = await until(() => a.page.evaluate(() => { const c = document.querySelector('.org-projects'); return c ? c.innerText : null; }), 10000);
    ok('the Team page has a Projects card, with New project for the admin', !!card && /Projects/.test(card) && /No projects yet/.test(card) && await a.page.evaluate(() => !!document.querySelector('[data-proj-new]')), card);
    await a.page.click('[data-proj-new]');
    await a.page.waitForSelector('#org-proj-name');
    const labels = await a.page.evaluate(() => [...document.querySelectorAll('.sheet label[for]')].filter(l => document.getElementById(l.htmlFor)).map(l => l.textContent));
    ok('…a form whose boxes are labelled (name, client, status, notes)', ['Name', 'Client', 'Status', 'Notes'].every(t => labels.includes(t)), labels);
    await a.page.fill('#org-proj-name', 'TEAM-SECRET Harbour series'); await a.page.fill('#org-proj-client', 'Harbour Co');
    await a.page.check('input[name="org-proj-colour"][value="#2e9d6a"]');
    await tap(a, 'Save');
    const opened = await until(async () => { const t = await top(a); return t && t.title === 'TEAM-SECRET Harbour series' ? t : null; }, 8000);
    ok('Save makes it and opens its sheet: no bookings yet', !!opened && /No bookings in it yet/.test(opened.text) && /Planning/.test(opened.text), opened);
    const pid = await a.page.evaluate(() => (O.store.db.projects[0] || {}).id);
    await tap(a, 'Add bookings…');
    await a.page.waitForSelector('#org-proj-find');
    await a.page.check('#org-proj-pick-b1'); await a.page.check('#org-proj-pick-b2');
    await tap(a, 'Add');
    const sheetA = await until(async () => { const t = await top(a); return t && /Harbour day 2/.test(t.text) && /Day by day/.test(t.text) ? t : null; }, 8000) || await top(a);
    ok('Add bookings… puts the ticked bookings in it, listed in date order', !!sheetA && sheetA.text.indexOf('Harbour day 1') < sheetA.text.indexOf('Harbour day 2') && !/Pick-ups/.test(sheetA.text.split('Day by day')[0]), sheetA && sheetA.text);
    const tot = await a.page.evaluate(() => Object.fromEntries([...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('.org-proj-totals dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])));
    ok('…its totals: 2 bookings, 3 days, 5 crew days (two people for two days, one for one)', tot.Bookings === '2' && tot.Days === '3' && tot['Crew days'] === '5', tot);
    ok('…and, on the admin\'s device (Money), what was quoted', /2,500/.test(tot.Quoted || '') && 'Invoiced' in tot, tot);
    ok('…who and what is on which day (the second day of the two-day shoot too)', /Sam Sound/.test(sheetA.text) && /FX6 body/.test(sheetA.text) && (sheetA.text.match(/FX6 body/g) || []).length === 2, sheetA.text);
    const saved = await a.page.evaluate(async () => { await O.settle(); return O.store.db.bookings.filter(b => b.projectId).map(b => b.id).sort().join(); });
    ok('…each booking names the project (projectId), and is sent', saved === 'b1,b2', saved);
    await closeAll(a);
    const list = await until(() => a.page.evaluate(() => { const r = document.querySelector('.org-projects [data-proj]'); return r ? { text: r.innerText, h: r.getBoundingClientRect().height, label: r.textContent } : null; }), 5000);
    ok('the card lists it with its span, bookings, people and equipment, as a button at least 44px high', !!list && /Harbour Co/.test(list.text) && /2 bookings/.test(list.text) && /2 people/.test(list.text) && /1 item/.test(list.text) && list.h >= 44, list);

    /* ---- a member: the booking editor and the booking's page ---- */
    await until(async () => { await pull(b); return b.page.evaluate(() => (O.store.db.projects || []).length === 1); });
    const field = await b.page.evaluate(async () => {
      await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings');
      const m = await import('./js/pages/bookings.js'); m.openBooking('b3'); await new Promise(r => setTimeout(r, 300));
      const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Edit'); if (btn) btn.click();
      await O.wait(() => document.querySelector('select[id$="-projectId"]'), 5000);
      const s = document.querySelector('select[id$="-projectId"]'); if (!s) return null;
      const lab = document.querySelector(`label[for="${s.id}"]`);
      return { label: lab && lab.textContent, opts: [...s.options].map(o => o.textContent) };
    });
    ok('a member\'s booking editor has In project, listing the team\'s projects and No project', !!field && /In project/.test(field.label) && field.opts.join() === 'No project,TEAM-SECRET Harbour series', field);
    await b.page.evaluate(id => { const s = document.querySelector('select[id$="-projectId"]'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); const sv = [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent.trim() === 'Save'); sv.click(); }, pid);
    const joined = await until(() => b.page.evaluate(async () => { await O.settle(); return (O.store.byId('bookings', 'b3') || {}).projectId; }), 8000);
    ok('…choosing it puts the booking in the project', joined === pid, joined);
    const pageLine = await until(() => b.page.evaluate(() => { const l = document.querySelector('.org-proj-line'); return l ? l.innerText : null; }), 8000);
    ok('the booking\'s page names its project, with a button to open it', !!pageLine && /Project:/.test(pageLine) && /TEAM-SECRET Harbour series/.test(pageLine), pageLine);
    await b.page.click('[data-proj-open]');
    const onB = await until(async () => { const t = await top(b); return t && /Pick-ups/.test(t.text) ? t : null; }, 8000);
    const totB = await b.page.evaluate(() => [...document.querySelectorAll('.org-proj-totals dt')].map(x => x.textContent));
    ok('…on a member without Money: the project\'s sheet with no money at all', !!onB && !totB.includes('Quoted') && !totB.includes('Invoiced') && !/2,500|500\.00/.test(onB.text), [totB, onB && onB.text]);
    await b.page.evaluate(() => { const li = [...document.querySelectorAll('.org-proj-bookings li')].find(l => /Pick-ups/.test(l.textContent)); [...li.querySelectorAll('button')].find(x => x.textContent === 'Take out').click(); });
    const out = await until(() => b.page.evaluate(async () => { await O.settle(); return O.store.byId('bookings', 'b3').projectId === undefined; }), 8000);
    ok('Take out takes a booking out of the project (the booking stays)', out === true && await b.page.evaluate(() => !!O.store.byId('bookings', 'b3')));
    await closeAll(b);

    /* ---- archiving the project offers to archive its bookings ---- */
    await pull(a);
    await a.page.evaluate(id => import('./js/org/projects.js').then(P => P.openProject(O.team, id)), pid);
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-proj-archive]')), 5000);
    await a.page.click('[data-proj-archive]');
    const ask = await until(async () => { const t = await top(a); return t && t.title === 'Archive the project' ? t : null; }, 5000);
    ok('Archive the project… asks whether to archive its 2 bookings too', !!ask && /Archive its 2 bookings too/.test(ask.text) && /Only the project/.test(ask.text), ask);
    await tap(a, 'Archive it and its 2 bookings');
    await until(async () => { const t = await top(a); return t && t.title === 'Confirm'; }, 5000);
    await tap(a, 'Do it (2)');
    const done = await until(async () => { const t = await top(a); return t && t.title === 'Done' ? t : null; }, 30000);
    const st = await a.page.evaluate(() => ({ p: O.store.db.projects[0].status, b: O.store.db.bookings.filter(b => ['b1', 'b2'].includes(b.id)).map(b => b.status).join(), c: O.store.byId('bookings', 'b3').status }));
    ok('…both are marked Archived through the usual confirmation and summary, and the project is archived', !!done && /2 done/.test(done.text) && st.p === 'Archived' && st.b === 'Archived,Archived' && st.c === 'Enquiry', [done && done.text, st]);
    await closeAll(a);
    const hidden = await until(() => a.page.evaluate(() => { const c = document.querySelector('.org-projects'); return c && /Every project is archived/.test(c.innerText) ? c.innerText : null; }), 5000);
    ok('the card then hides it, with Show archived (1)', !!hidden && /Show archived \(1\)/.test(hidden), hidden);

    /* ---- the person's own Vdex ---- */
    const own = await b.page.evaluate(async () => { await window.vdexTeam.show('personal'); await new Promise(r => setTimeout(r, 300)); const r = window.logiHook ? window.logiHook('booking-fields', {}) : undefined; await window.vdexTeam.show('team'); return r === undefined ? 'none' : r; });
    ok('in the person\'s own Vdex the booking editor gets no project field', own === 'none', own);
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
