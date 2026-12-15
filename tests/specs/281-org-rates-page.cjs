// Vdex for Organisations, the Rate cards card and the rates a team booking is offered (B4c, idea 7;
// docs/organisations-design.md §15.16): the admin makes a card on the Team page (name, currency, tax, its rows; rows can
// be pasted from a spreadsheet); a member with Money reads it; a member without Money sees no card. A team booking's
// suggested quote lines take the card's rates, and a person hired onto it with no rate typed is offered their role's
// rate; every figure stays editable. The person's own Vdex is as it was. Real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const top = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? { title: (s.querySelector('.sheet-head h2') || {}).textContent, text: s.innerText } : null; });
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });
const teamPage = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.ratep@example.com');
    await B.joinTeam(org, a, b, 'bea.ratep@example.com', ['bookings', 'crew', 'gear', 'money']);
    await B.joinTeam(org, a, c, 'cy.ratep@example.com', ['bookings', 'crew']);
    await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Sam', role: 'Camera operator', updatedAt: T0 });
        d.gear.push({ id: 'g1', name: 'FX6 body', category: 'Cameras', qty: 1, updatedAt: T0 }, { id: 'g2', name: 'Panel', category: 'Lighting', qty: 2, updatedAt: T0 });
        d.bookings.push({ id: 'b1', title: 'Harbour day', date: '2030-05-01', endDate: '2030-05-02', status: 'Confirmed', client: 'Someone', crew: ['c1'], gear: ['g1', 'g2'], gearQty: { g2: 2 }, updatedAt: T0 });
      });
      await O.settle();
    });

    /* ---- the admin makes a card ---- */
    await teamPage(a);
    const empty = await until(() => a.page.evaluate(() => { const c = document.querySelector('.org-rates'); return c ? c.innerText : null; }), 10000);
    ok('the Team page has a Rate cards card, with New rate card for the admin', !!empty && /Rate cards/.test(empty) && await a.page.evaluate(() => !!document.querySelector('[data-rate-new]')), empty);
    await a.page.click('[data-rate-new]');
    await a.page.waitForSelector('#org-rate-name');
    await a.page.fill('#org-rate-name', 'TEAM-SECRET Standard'); await a.page.fill('#org-rate-cur', 'GBP'); await a.page.fill('#org-rate-tax', '20'); await a.page.fill('#org-rate-taxl', 'VAT');
    await a.page.click('[data-rate-add]');
    await a.page.fill('#org-rate-r1-ref', 'Camera operator'); await a.page.fill('#org-rate-r1-day', '650'); await a.page.fill('#org-rate-r1-half', '375');
    const labels = await a.page.evaluate(() => [...document.querySelectorAll('.sheet label[for]')].filter(l => document.getElementById(l.htmlFor)).map(l => l.textContent));
    ok('…a form whose every box is labelled (name, currency, tax, clients, default, each rate)', ['Its name', 'Currency', 'Tax rate (%)', 'Tax name', 'For these clients', 'Prices', 'Role', 'Day', 'Half day', 'Hour', 'Overtime hour', 'Kit fee'].every(t => labels.includes(t)) && labels.some(l => /default card/.test(l)), labels);
    // rows pasted from a spreadsheet: a category of the team's and a role (headings left out)
    await a.page.evaluate(() => { const d = document.querySelector('.org-rate-paste'); d.open = true; d.querySelector('textarea').value = 'What\tDay\tHalf day\nLighting\t£120\t\t\t\t40\nSound recordist\t550\t300\n'; });
    await a.page.click('[data-rate-paste]');
    const pasted = await until(() => a.page.evaluate(() => document.querySelectorAll('.org-rate-row').length === 3 ? [...document.querySelectorAll('.org-rate-row')].map(f => [f.querySelector('select').value, f.querySelector('[id$="-ref"]').value, f.querySelector('[id$="-day"]').value, f.querySelector('[id$="-kit"]').value].join('|')) : null), 5000);
    ok('rates pasted from a spreadsheet are added as rows (a category of the team\'s known as one; the headings row left out)', !!pasted && pasted[1] === 'cat|Lighting|120|40' && pasted[2] === 'role|Sound recordist|550|', pasted);
    await tap(a, 'Save');
    const made = await until(() => a.page.evaluate(() => { const r = document.querySelector('.org-rates [data-rate]'); return r && !document.querySelector('.sheet') ? r.innerText : null; }), 8000);
    ok('Save makes it: the card lists it as the default, with its rates, currency and tax', !!made && /TEAM-SECRET Standard/.test(made) && /Default/.test(made) && /3 rates/.test(made) && /GBP/.test(made) && /VAT 20%/.test(made), made);
    const stored = await a.page.evaluate(async () => { await O.settle(); const c = O.store.db.rateCards[0]; return { def: c.isDefault, tax: c.tax, rows: c.rows.map(r => r.what + ':' + r.ref + ':' + (r.day ?? '') + ':' + (r.half ?? '')).join() }; });
    ok('…as the team\'s record, its rows as typed', stored.def === true && stored.tax === 20 && stored.rows === 'role:Camera operator:650:375,cat:Lighting:120:,role:Sound recordist:550:300', stored);

    /* ---- a team booking is offered the rates ---- */
    const lines = await a.page.evaluate(async () => { await O.wait(() => O.store.db.rateCards.length, 3000); await new Promise(r => setTimeout(r, 400)); const m = await import('./js/money.js'); return m.suggestLines(O.store.byId('bookings', 'b1'), 'quote', 'booking').map(l => [l.src, l.qty, l.price].join(':')); });
    ok('a team booking\'s suggested quote lines take the card\'s rates: Sam as a camera operator, the panels by their category, kit fee once', lines.includes('crew:c1:2:650') && lines.includes('rg:g2:4:120') && lines.includes('rk:g2:2:40') && !lines.some(l => l.startsWith('rg:g1')) && !lines.some(l => l.startsWith('kit:')), lines);
    await a.page.evaluate(async () => { const bk = await import('./js/pages/bookings.js'); await window.logiGo('bookings'); bk.openBooking('b1'); });
    await a.page.evaluate(async () => { await O.wait(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '+ Hire someone'), 5000); [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '+ Hire someone').click(); });
    await a.page.waitForSelector('.sheet form');
    await a.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(), i = s.querySelector('[data-key="name"]'); i.value = 'Jo'; i.dispatchEvent(new Event('input', { bubbles: true })); s.querySelector('[data-key="role"]').click(); });
    await a.page.waitForSelector('#role-own'); await a.page.fill('#role-own', 'Sound recordist'); await a.page.press('#role-own', 'Enter');
    await until(() => a.page.evaluate(() => !document.querySelector('#role-own') && /Sound recordist/.test(document.querySelector('[data-key="role"]').textContent)), 5000);
    await tap(a, 'Save');
    const hire = await until(() => a.page.evaluate(() => { const h = (O.store.byId('bookings', 'b1').hires || [])[0]; return h ? { rate: h.rate, unit: h.rateUnit } : null; }), 5000);
    ok('a person hired onto a team booking with no rate typed is offered their role\'s rate from the card', !!hire && hire.rate === 550 && hire.unit === 'day', hire);
    const edited = await a.page.evaluate(async () => { const m = await import('./js/money.js'); const ls = m.suggestLines(O.store.byId('bookings', 'b1'), 'quote', 'booking'); ls.find(l => l.src === 'crew:c1').price = 700; return ls.find(l => l.src === 'crew:c1').price; });
    ok('…and what is offered stays editable (a line is plain data until saved)', edited === 700);
    await closeAll(a);

    /* ---- a member with Money reads; one without sees nothing ---- */
    await until(async () => { await pull(b); return b.page.evaluate(() => (O.store.db.rateCards || []).length === 1); });
    await teamPage(b);
    const onB = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-rates'); return c ? { text: c.innerText, add: !!document.querySelector('[data-rate-new]'), open: [...c.querySelectorAll('button')].map(x => x.textContent) } : null; }), 10000);
    ok('a member with Money sees the card, to open, not to change', !!onB && /TEAM-SECRET Standard/.test(onB.text) && !onB.add && onB.open.join() === 'Open', onB);
    await b.page.click('[data-rate-open]');
    const view = await until(async () => { const t = await top(b); return t && /Camera operator/.test(t.text) ? t : null; }, 5000);
    ok('…which shows its rates', !!view && /Day GBP 650/.test(view.text) && /Kit fee GBP 40/.test(view.text), view);
    await closeAll(b);
    await pull(c); await teamPage(c);
    await c.page.waitForSelector('.org-head', { timeout: 10000 });
    await new Promise(r => setTimeout(r, 800));
    ok('a member without Money sees no Rate cards card at all', await c.page.evaluate(() => !document.querySelector('.org-rates') && !/Rate cards/.test(document.body.innerText)));

    /* ---- the person's own Vdex ---- */
    const own = await a.page.evaluate(async () => { O.space.show(false); await new Promise(r => setTimeout(r, 300)); const s = O.store; s.update(d => { d.crew.push({ id: 'p1', name: 'Pat', role: 'Camera operator', rate: 300, rateUnit: 'day' }); d.bookings.push({ id: 'pb', title: 'Own job', date: '2030-06-01', crew: ['p1'] }); }); const m = await import('./js/money.js'); const l = m.suggestLines(s.byId('bookings', 'pb'), 'quote', 'booking'); return { price: (l.find(x => x.src === 'crew:p1') || {}).price, cards: s.db.rateCards }; });
    ok('in the person\'s own Vdex nothing is priced from a team\'s card (their own rate stands), and there are no rate cards', own.price === 300 && (own.cards === undefined || own.cards.length === 0), own);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
