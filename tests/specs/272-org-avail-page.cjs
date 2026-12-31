// Vdex for Organisations, crew availability on screen (B4b, idea 2; docs/organisations-design.md §15.15): the Team page's
// Availability card (people down, days across, a week or a month, filtered by department and role, with the days each
// is already on a team booking), My days (a person marks their own; an admin someone else's), and the booking editor's
// crew list, which says each person's days for the booking's dates and warns (Save anyway) when someone unavailable is
// added. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const iso = n => { const t = new Date(); t.setDate(t.getDate() + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const monday = () => { const t = new Date(); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return t; };
const wk = n => { const t = monday(); t.setDate(t.getDate() + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const teamPage = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-avail table, .org-avail')); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.avp@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.avp@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cy.avp@example.com', ['bookings', 'crew']);
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.plansReady; }));
    const D = { d2: wk(2), d3: wk(3), d4: wk(4) };
    await a.page.evaluate(async D => {
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Bea Boom', email: 'bea.avp@example.com', updatedAt: T0 }, { id: 'c2', name: 'Sam Free', email: 'sam@example.com', updatedAt: T0 });
        d.bookings.push({ id: 'k1', title: 'TEAM-SECRET Harbour', date: D.d4, status: 'Confirmed', crew: ['c1'], gear: [], kits: [], updatedAt: T0 });
      });
      await O.settle();
    }, D);

    /* ---- My days, by taps ---- */
    for (const d of [a, b, c]) await pull(d);
    await teamPage(b);
    const mineBtn = await until(() => b.page.evaluate(() => !!document.querySelector('[data-av-mine]')));
    ok('the Team page has an Availability card with My days', mineBtn === true);
    await b.page.click('[data-av-mine]');
    await b.page.click('[data-av-add]');
    await b.page.fill('#org-av-from', D.d2); await b.page.fill('#org-av-to', D.d3);
    await b.page.selectOption('#org-av-kind', 'unavailable');
    await b.page.fill('#org-av-note', 'TEAM-SECRET family visit');
    const labels = await b.page.evaluate(() => [...document.querySelectorAll('.org-av-edit label[for]')].filter(l => document.getElementById(l.htmlFor)).map(l => l.textContent));
    ok('every box of the form has its label', labels.length === 5, labels);
    await b.page.click('[data-av-done]');
    await b.page.click('[data-av-save]');
    const saved = await until(() => b.page.evaluate(async () => { await O.settle(); const A = await import('./js/org/avail.js'), r = A.recordOf(O.team, O.team.me.mid); return r && r.days.length === 1 && O.team.pending().n === 0 ? r.days[0] : null; }));
    ok('a member marks their own days on the sheet: saved and sent', !!saved && saved.from === D.d2 && saved.to === D.d3 && saved.busy === true, saved);

    /* ---- the grid ---- */
    await pull(a); await pull(c);
    await teamPage(a); await teamPage(c);
    const grid = d => d.page.evaluate(([bm, D]) => { const rows = [...document.querySelectorAll('.org-av-grid tbody tr')]; const row = rows.find(r => /bea\.avp/.test(r.querySelector('th').textContent)); if (!row) return null; const cells = [...row.querySelectorAll('td .org-av-btn')].map(x => x.getAttribute('aria-label')); return { n: rows.length, cells, head: [...document.querySelectorAll('.org-av-grid thead th')].length }; }, [bm, D]);
    const ga = await until(() => grid(a));
    ok('the grid has a row a person and a column a day (a week: 7)', !!ga && ga.head === 8 && ga.n === 3, ga);
    ok('…the admin\'s grid says the member is busy those days, with the kind and the note', !!ga && /Unavailable, “TEAM-SECRET family visit”/.test(ga.cells[2]) && /Unavailable/.test(ga.cells[3]), ga);
    const gc = await until(() => grid(c));
    ok('…another member\'s grid says only busy, never the note', !!gc && /Busy/.test(gc.cells[2]) && !/family|Unavailable/.test(gc.cells.join()), gc);
    // a day they are on a team booking (Friday of this week: D.d4), then the next week
    const heads = () => a.page.evaluate(() => [...document.querySelectorAll('.org-av-grid thead th')].map(x => x.textContent).join('|'));
    const onIt = await until(async () => { const g = await grid(a); return g && /on 1 booking \(TEAM-SECRET Harbour\)/.test(g.cells[4] || '') ? g : null; });
    ok('a day a person is on a team booking says so (by the crew card with their address)', !!onIt, { g: await grid(a), D });
    const thisWeek = await heads();
    await a.page.click('.org-avail [aria-label="Next week"]');
    const next = await until(async () => { const h = await heads(), g = await grid(a); return h !== thisWeek && g && g.cells.length === 7 && !g.cells.some(x => /Harbour/.test(x)) ? h : null; });
    ok('…Next week shows the seven days after, without that booking', !!next, { thisWeek, now: await heads() });
    await a.page.click('.org-avail [aria-pressed="false"]');   // Month
    const month = await until(() => a.page.evaluate(() => { const n = document.querySelectorAll('.org-av-grid thead th').length; return n >= 29 ? n : null; }));
    ok('Month shows every day of the month', month >= 29 && month <= 32, month);
    await a.page.selectOption('#org-av-role', 'member');
    const members = await until(() => a.page.evaluate(() => { const n = document.querySelectorAll('.org-av-grid tbody tr').length; return n === 2 ? n : null; }));
    ok('the role filter keeps only those of that role (members: 2)', members === 2, members);
    await a.page.selectOption('#org-av-role', '');

    /* ---- an admin marks a member's days for them ---- */
    // (found again as it is clicked: the grid may be drawn again meanwhile)
    const who = await a.page.evaluate(() => document.querySelector('.org-av-grid tbody tr:last-child th').textContent);
    await a.page.locator('.org-av-grid tbody tr:last-child .org-av-btn').first().click();
    await a.page.click('.more-item:has-text("More days, or a note")');
    const title = await until(() => a.page.evaluate(() => { const t = document.querySelector('.sheet h2, .sheet .sheet-title'); return t ? t.textContent : null; }));
    ok('an admin taps someone\'s day and chooses More days, or a note: the sheet is for marking their days for them', !!title && /^Days of /.test(title), [title, who]);
    await a.page.click('[data-av-add]'); await a.page.selectOption('#org-av-kind', 'hold'); await a.page.click('[data-av-done]'); await a.page.click('[data-av-save]');
    const forOther = await until(() => a.page.evaluate(async () => { await O.settle(); return O.store.db.availability.length === 2 && O.team.pending().n === 0; }));
    ok('…and saves them', forOther === true);

    /* ---- the booking editor ---- */
    await pull(c);
    const form = await c.page.evaluate(async D => {
      await window.logiGo('bookings'); const bk = await import('./js/pages/bookings.js');
      bk.openBooking('k1'); await O.wait(() => document.querySelector('.bk-detail'));
      [...document.querySelectorAll('.bk-detail .page-head button')].find(x => x.textContent === 'Edit').click();
      await O.wait(() => document.querySelector('.sheet form'));
      const dt = document.querySelector('.sheet form [data-key="date"]'); dt.value = D.d2; dt.dispatchEvent(new Event('input', { bubbles: true }));
      await O.wait(() => document.querySelector('.org-av-chip'));
      const chips = [...document.querySelectorAll('.sheet form .org-av-chip')].map(x => x.closest('label').textContent);
      return { chips };
    }, D);
    ok('the booking editor\'s crew list says who is unavailable on the booking\'s dates', form.chips.some(t => /Bea Boom/.test(t) && /Unavailable/.test(t)) && !form.chips.some(t => /Sam Free/.test(t)), form);
    const asked = await c.page.evaluate(async () => {
      document.querySelector('.sheet form [type=submit]').click(); await new Promise(r => setTimeout(r, 500));
      const s = document.querySelector('.org-av-warn'); const words = s ? s.textContent : '';
      if (s) s.querySelector('[data-av="back"]').click(); await new Promise(r => setTimeout(r, 300));
      return { words, date: O.store.db.bookings.find(x => x.id === 'k1').date, form: !!document.querySelector('.sheet form') };
    });
    ok('moving a booking onto days someone on it is unavailable asks first (Change it keeps it unsaved)', /Bea Boom: unavailable/.test(asked.words) && asked.date === D.d4 && asked.form, asked);
    const anyway = await c.page.evaluate(async D => {
      const dt = document.querySelector('.sheet form [data-key="date"]'); dt.value = D.d2; dt.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.sheet form [type=submit]').click(); await new Promise(r => setTimeout(r, 500));
      const s = document.querySelector('.org-av-warn'); if (s) s.querySelector('[data-av="save"]').click(); await new Promise(r => setTimeout(r, 600));
      return O.store.db.bookings.find(x => x.id === 'k1').date;
    }, D);
    ok('…Save anyway saves it', anyway === D.d2, anyway);
    const again = await c.page.evaluate(async () => {
      const bk = await import('./js/pages/bookings.js'); bk.openBooking('k1'); await O.wait(() => document.querySelector('.bk-detail'));
      [...document.querySelectorAll('.bk-detail .page-head button')].find(x => x.textContent === 'Edit').click(); await O.wait(() => document.querySelector('.sheet form'));
      const t = document.querySelector('.sheet form [data-key="title"]'); t.value = 'TEAM-SECRET Harbour renamed'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.sheet form [type=submit]').click(); await new Promise(r => setTimeout(r, 600));
      return { asked: !!document.querySelector('.org-av-warn'), title: O.store.db.bookings.find(x => x.id === 'k1').title };
    });
    ok('…and an edit that adds nobody unavailable (they were on it already, on those dates) saves at once', !again.asked && again.title === 'TEAM-SECRET Harbour renamed', again);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
