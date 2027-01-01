// Vdex for Organisations, the team's Budget section (docs/organisations-design.md §15.17), on real devices: on the
// team's drum after Insurance for those with Money (not for a member without it); the team's region chosen in Finance
// settings, with the buffer on a line of its own and an admin's own rate; a figure more than 12 months old warned of;
// the company overview, shoots against their budgets, the cost of the team, project and client totals, the forecast,
// overheads (the team's own plan with the rest), pay typed in by an admin, what-if, and the accountant's reports on
// screen, printed and as a spreadsheet; a member with Money reads it all and changes none of it; a booking's Shoot
// budget with its margin after tax and buffer and its own region, whose real VAT a new quote is offered (never the
// buffer); other parts' cards in the section's slot. Then: 320 and 360px in Large and Extra large text, 44px targets,
// labels, the keyboard, and contrast in light and dark.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(150); } };
const tabs = d => d.page.evaluate(() => [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent).join());
const text = d => d.page.evaluate(() => document.getElementById('page').innerText);
const goBudget = d => d.page.evaluate(async () => { await window.logiGo('budget'); await new Promise(r => setTimeout(r, 400)); });
const openAll = d => d.page.evaluate(async () => { document.querySelectorAll('#page details.bu-twirl').forEach(x => { x.open = true; }); await new Promise(r => setTimeout(r, 150)); });
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });
const sheetEl = 'document.querySelectorAll(".sheet")[document.querySelectorAll(".sheet").length - 1]';
const sideways = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return Math.max(document.documentElement.scrollWidth - innerWidth, s ? s.scrollWidth - s.clientWidth : 0); });
// The deepest elements that reach past the screen's right edge, by tag and class (to say what to fix).
const culprit = d => d.page.evaluate(() => [...document.querySelectorAll('#page *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && ![...e.children].some(c => c.getBoundingClientRect().right > innerWidth + 1) && !e.closest('.tb-table-wrap')).slice(0, 4).map(e => e.tagName + '.' + e.className + ' ' + (e.textContent || '').slice(0, 30)));
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, a.btn, select, input:not([type=radio]):not([type=checkbox]), summary')])
  .filter(e => e.offsetParent !== null).map(e => ({ t: (e.textContent || e.id || e.tagName).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height) })).filter(x => x.h < 44), sel);
const contrast = (d, sel) => d.page.evaluate(sel => {
  const e = document.querySelector(sel); if (!e) return 0;
  // (a colour mixed by color-mix() comes back as color(srgb r g b) with each part 0..1)
  const rgb = s => { const v = (s.match(/\d*\.?\d+(e-?\d+)?/g) || []).map(Number); return /^color\(srgb/.test(s) ? [...v.slice(0, 3).map(x => x * 255), ...v.slice(3)] : v; };
  let bg = null; for (let n = e; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) bg = c; }
  bg = bg || rgb(getComputedStyle(document.body).backgroundColor);
  const L = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const a = L(rgb(getComputedStyle(e).color)), b = L(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}, sel);
// Fill a form sheet's box by its key and save.
const fill = (d, values) => d.page.evaluate(async ({ values, sheetEl }) => {
  const s = eval(sheetEl);
  for (const [k, v] of Object.entries(values)) { const e = s.querySelector(`[data-key="${k}"]`); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
  s.querySelector('[type=submit]').click(); await new Promise(r => setTimeout(r, 300));
}, { values, sheetEl });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    for (const d of [a, b, c]) d.page.on('dialog', x => x.accept());
    const sent = []; a.page.on('request', r => { const u = new URL(r.url()); if (u.origin !== new URL(a.page.url()).origin) sent.push(r.url()); });
    await B.startTeam(org, a, 'ada.tbp@example.com');
    await B.joinTeam(org, a, b, 'bea.tbp@example.com', ['bookings', 'money']);
    await B.joinTeam(org, a, c, 'cy.tbp@example.com', ['bookings', 'crew']);
    await a.page.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team.budgetReady; }, 15000));
    const Y = new Date().getFullYear(), d = (mo, day) => `${Y}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`, now = new Date(), thisMonth = now.getMonth() + 1;
    await a.page.evaluate(async ({ Y, inMonth, next }) => {
      const T0 = Date.now();
      O.store.update(db => {
        db.profile = { ...(db.profile || {}), currency: '£', updatedAt: T0 };
        db.crew.push({ id: 'c1', name: 'Sam Rivers', role: 'Camera operator', rate: 500, rateUnit: 'day', updatedAt: T0 }, { id: 'c3', name: 'Kim Producer', role: 'Producer', rate: 450, rateUnit: 'day', updatedAt: T0 });
        db.projects.push({ id: 'pr1', name: 'Harbour series', status: 'Active', updatedAt: T0 });
        db.bookings.push({ id: 'b1', title: 'Harbour day one', client: 'Ann Media', date: inMonth, status: 'Delivered', projectId: 'pr1', crew: ['c1', 'c3'],
          quote: { calc: 2, status: 'Accepted', taxRate: 20, lines: [{ desc: 'Shoot', qty: 1, price: 5000 }] },
          invoice: { calc: 2, number: 'INV-1', date: inMonth, status: 'Paid', paidAt: T0, taxRate: 20, lines: [{ desc: 'Shoot', qty: 1, price: 5000 }], payments: [] },
          budget: { lines: [{ id: 'l1', cat: 'Equipment hire', desc: 'Lens hire', qty: 1, rate: 800, actual: 2900 }], updatedAt: T0 }, updatedAt: T0 },
        { id: 'b2', title: 'Berlin interview', client: 'Bob GmbH', date: next, status: 'Confirmed', crew: ['c1'], quote: { calc: 2, status: 'Sent', taxRate: 0, lines: [{ desc: 'Interview', qty: 1, price: 3000 }] }, updatedAt: T0 });
        db.teamPay.push({ id: 'p1', type: 'salary', name: 'Kim Producer', crewId: 'c3', amount: 3000, every: 'month', from: Y + '-01-01', updatedAt: T0 });
      });
      await O.settle();
      await (await import('./js/org/shell.js')).open(O.team, { front: true });
    }, { Y, inMonth: d(thisMonth, 1), next: d(thisMonth, 28) > new Date().toISOString().slice(0, 10) ? d(thisMonth, 28) : `${thisMonth === 12 ? Y + 1 : Y}-${String(thisMonth === 12 ? 1 : thisMonth + 1).padStart(2, '0')}-10` });

    /* ---- the drum ---- */
    const tA = await until(async () => { const t = await tabs(a); return t.includes('Budget') ? t : null; }, 10000);
    ok('the admin\'s team drum has Budget, after Bookings', !!tA && /^Bookings,Budget,Contacts/.test(tA), tA);
    for (const x of [b, c]) await x.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); await (await import('./js/org/shell.js')).open(O.team, { front: true }); });
    const tB = await until(async () => { const t = await tabs(b); return t.includes('Budget') ? t : null; }, 10000), tC = await tabs(c);
    ok('…so has a member with Money; a member without it has no Budget', !!tB && !/Budget/.test(tC), [tB, tC]);
    const toastC = await c.page.evaluate(async () => { await window.logiGo('budget'); await new Promise(r => setTimeout(r, 300)); return (document.querySelector('.toast') || {}).textContent || ''; });
    ok('…and is told so if a link takes them there', /Budget isn.t part of/.test(toastC), toastC);

    /* ---- no region yet ---- */
    await goBudget(a);
    let t = await text(a);
    ok('with no region chosen, the section asks for one and says the rates are built in and go nowhere', /Choose the team’s tax region/.test(t) && /Nothing about it goes online/.test(t), t.slice(0, 600));
    await a.page.click('#page [data-tb="settings"]'); await a.page.waitForSelector('.sheet [data-key="region"]');
    await fill(a, { region: 'GB-SCT', buffer: '3' });
    await until(async () => /Scotland/.test(await text(a)), 8000);
    t = await text(a);
    ok('the admin picks Scotland and a 3-point buffer: income 21% + 3% buffer = 24% to set aside, VAT 20% on quotes and invoices', /Scotland: income 21% \+ 3% buffer = 24% to set aside\. VAT 20% on quotes and invoices\./.test(t), t.slice(0, 800));
    ok('…the buffer said to be the team’s own, never on a client’s bill; a planning estimate, not tax advice', /never added to a client’s bill/.test(t) && /A planning estimate, not tax advice/.test(t));
    const tf = await a.page.evaluate(() => O.store.db.billing.tfin);
    ok('…kept in the billing settings under Money', tf && tf.region === 'GB-SCT' && tf.buffer === 3 && tf.fed === true, tf);

    /* ---- the figures ---- */
    await openAll(a); t = await text(a);
    ok('the overview: money in (5,000 before the VAT), costs, profit, tax, buffer and what is left', /£5,000\.00\s*money in/.test(t) && /tax set aside \(21%\)/.test(t) && /buffer \(3%\)/.test(t) && /after tax and buffer/.test(t) && /£1,000\.00 of VAT or sales tax/.test(t), t.slice(0, 1500));
    ok('shoots against their budgets: the Harbour day over its budget, with its margin after tax and buffer', /Harbour day one/.test(t) && /Over budget by/.test(t) && /after tax/.test(t), t);
    ok('the cost of the team: Sam by the day, Kim on a salary (not by the day as well)', /Sam Rivers/.test(t) && /Kim Producer/.test(t) && /not costed by the day as well/.test(t));
    ok('projects: the Harbour series with its money in', /Harbour series/.test(t));
    // (the month's other shoot is on its first day: on that day it is still to come, too)
    ok('the forecast takes the confirmed Berlin interview', (new Date().getDate() === 1 ? /2 confirmed shoots · £3,000\.00 in/ : /1 confirmed shoot/).test(t), t.slice(t.indexOf('Forecast'), t.indexOf('Forecast') + 600));
    ok('overheads say the plan, seats and storage prices', /\$1,000 a year for the admin and 10 seats/.test(t) && /200 GB \$200/.test(t));
    ok('reports for the accountant: profit and loss by month, as a table', !!(await a.page.$('#tb-reports table')) && /Profit and loss by month/.test(t));

    /* ---- pay typed in ---- */
    await a.page.click('#page [data-tb="add-pay"]'); await a.page.waitForSelector('.sheet [data-key="name"]');
    await fill(a, { type: 'overhead', name: 'Editing software', amount: '600', every: 'year', cat: 'Software' });
    const pay = await until(() => a.page.evaluate(() => { const p = (O.store.db.teamPay || []).find(x => x.name === 'Editing software'); return p ? { type: p.type, amount: p.amount, every: p.every } : null; }), 8000);
    ok('the admin types a running cost in: it is kept with the team\'s pay', pay && pay.type === 'overhead' && pay.amount === 600 && pay.every === 'year', pay);
    await a.page.evaluate(() => O.settle());

    /* ---- what if ---- */
    await openAll(a);
    await a.page.fill('#tb-wi-prices', '10'); await sleep(200);
    const wi = await a.page.evaluate(() => document.querySelector('.tb-whatif-out').innerText);
    ok('what if clients paid 10% more: money in £5,000.00 → £5,500.00, nothing saved', /£5,000\.00 → £5,500\.00/.test(wi), wi);

    /* ---- the reports ---- */
    await a.page.selectOption('[data-tb="report"]', 'tax'); await sleep(300); await openAll(a);
    t = await text(a);
    ok('the tax reserve report: the rate, the buffer on its own line, not tax advice', /Set aside for tax: Scotland, 21%/.test(t) && /Buffer: 3 percentage points/.test(t), t.slice(t.indexOf('Reports for the accountant'), t.indexOf('Reports for the accountant') + 800));
    const [dl] = await Promise.all([a.page.waitForEvent('download', { timeout: 10000 }).catch(() => null), a.page.click('[data-tb="csv"]')]);
    const csv = dl ? fs.readFileSync(await dl.path(), 'utf8') : '';
    ok('…saved as a spreadsheet, with its period and currency', /Tax reserve/.test(csv) && /Amounts in GBP/.test(csv) && /A planning estimate, not tax advice/.test(csv), csv.slice(0, 400));
    await a.page.evaluate(() => { window.print = () => { window.__printed = (document.getElementById('print-root') || {}).innerText || ''; }; });
    await a.page.click('[data-tb="print"]'); await sleep(500);
    const printed = await a.page.evaluate(() => window.__printed || '');
    ok('…and printed', /Tax reserve/.test(printed) && /Amounts in GBP/.test(printed), printed.slice(0, 300));
    await a.page.evaluate(() => { const p = document.getElementById('print-root'); if (p) p.remove(); });

    /* ---- an old rate ---- */
    await a.page.evaluate(async () => { O.store.update(db => { db.billing = { ...db.billing, tfin: { ...db.billing.tfin, over: { 'GB-SCT': { income: { rate: 22, effective: '2020-01-01', note: 'An old figure' } } } }, updatedAt: Date.now() }; }); await O.settle(); });
    await goBudget(a); t = await text(a);
    ok('a rate more than 12 months old is warned of, with what to do', /dated 2020-01-01, more than 12 months ago\. Check it/.test(t) && /the team’s own rate/.test(t), t.slice(0, 900));
    await a.page.click('#page [data-tb="settings"]'); await a.page.waitForSelector('.sheet [data-key="buffer"]');
    await fill(a, { buffer: '4' });
    await until(async () => /4% buffer/.test(await text(a)), 8000); t = await text(a);
    let ov = await a.page.evaluate(() => O.store.db.billing.tfin.over['GB-SCT']);
    ok('saving the finance settings with only the buffer changed keeps the old rate’s date and note: still warned of', /4% buffer/.test(t) && /dated 2020-01-01, more than 12 months ago/.test(t) && ov && ov.income.effective === '2020-01-01' && ov.income.note === 'An old figure', { ov, t: t.slice(0, 900) });
    await a.page.click('#page [data-tb="settings"]'); await a.page.waitForSelector('.sheet [data-key="buffer"]');
    await a.page.evaluate(() => { const i = [...document.querySelectorAll('.sheet input')].find(x => x.value === '22'); i.value = '23'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
    await fill(a, { buffer: '3' });
    await until(async () => /3% buffer/.test(await text(a)), 8000); t = await text(a);
    ov = await a.page.evaluate(() => O.store.db.billing.tfin.over['GB-SCT']);
    ok('…a rate an admin changes is dated today, and the warning goes', ov && ov.income.rate === 23 && ov.income.effective !== '2020-01-01' && /^\d{4}-\d{2}-\d{2}$/.test(ov.income.effective) && !/more than 12 months ago/.test(t), { ov, t: t.slice(0, 900) });
    const qc = await a.page.evaluate(async () => { const T = await import('./js/org/tbudget.js'), U = await import('./js/org/tbudget-ui.js'); return U.rateWords(T.taxFor({ billing: { tfin: { region: 'CA-QC', fed: true, buffer: 2 } } }, '', 'income', { now: '2026-12-14' })); });
    ok('Quebec’s rate line gives its own 19% and the federal part after the abatement (17.12%)', /income 36\.12% \(19% here \+ Canada \(federal\) 17\.12%\)/.test(qc), qc);
    await a.page.evaluate(async () => { O.store.update(db => { db.billing = { ...db.billing, tfin: { ...db.billing.tfin, over: {} }, updatedAt: Date.now() }; }); await O.settle(); });

    /* ---- a member with Money ---- */
    const onB = await until(async () => { await b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); }); await goBudget(b); const x = await b.page.evaluate(() => document.getElementById('page').textContent); return /Scotland/.test(x) && /Editing software|Harbour/.test(x) ? x : null; }, 15000);
    ok('a member with Money reads the section', !!onB, onB || (await b.page.evaluate(() => document.getElementById('page').innerHTML)).slice(0, 1500) + ' ERR ' + JSON.stringify(b.errors));
    const bButtons = await b.page.evaluate(() => ['add-pay', 'settings'].filter(k => document.querySelector(`#page [data-tb="${k}"]`)));
    ok('…with no way to type pay in or change the finance settings', bButtons.length === 0, bButtons);

    /* ---- a booking's Shoot budget ---- */
    await a.page.evaluate(async () => { await window.logiGo('bookings'); await new Promise(r => setTimeout(r, 200)); (await import('./js/pages/bookings.js')).openBooking('b1'); });
    // (found, opened and read in one go: the page may be drawn again between two, and the card comes a moment after it)
    t = await until(() => a.page.evaluate(() => { const c = document.querySelector('#bk-tbudget'); if (!c) return ''; const x = c.closest('details'); if (x) x.open = true; return c.innerText; }), 10000) || '';
    ok('a booking shows its Shoot budget: budgeted, forecast, margin, tax at the team\'s region, buffer, after', /Budgeted/.test(t) && /Forecast cost/.test(t) && /Tax set aside \(Scotland, 21%\)/.test(t) && /Buffer \(3%\)/.test(t) && /After tax and buffer/.test(t), t);
    await a.page.click('[data-tb="shoot"]'); await a.page.waitForSelector('.sheet [data-key="region"]');
    await fill(a, { region: 'DE', contingency: '10' });
    const bud = await until(() => a.page.evaluate(() => { const x = O.store.db.bookings.find(y => y.id === 'b1').budget; return x && x.region === 'DE' ? x : null; }), 8000);
    ok('the shoot gets a region and contingency of its own, kept with its budget (its lines kept)', bud && bud.contingency === 10 && bud.lines.length === 1, bud);
    await until(() => a.page.evaluate(() => /Germany/.test((document.querySelector('#bk-tbudget') || {}).innerText || '')), 8000);
    t = await a.page.evaluate(() => (document.querySelector('#bk-tbudget') || {}).innerText || '');
    ok('…its tax is Germany\'s, and its suggested VAT Germany\'s real 19%', /Germany/.test(t) && /VAT 19%/.test(t) && /never on a client’s bill/.test(t), t);
    const doc = await a.page.evaluate(async () => { for (let i = 0; i < 20 && !(window.logiHook && window.logiHook('rate-doc', O.store.db.bookings.find(y => y.id === 'b1'), 'quote')); i++) await new Promise(r => setTimeout(r, 100)); return window.logiHook('rate-doc', O.store.db.bookings.find(y => y.id === 'b1'), 'quote'); });
    ok('a new quote on it is offered 19% VAT (the real rate, not the 3-point buffer)', doc && doc.taxRate === 19 && doc.taxLabel === 'VAT', doc);
    const doc2 = await a.page.evaluate(() => window.logiHook('rate-doc', O.store.db.bookings.find(y => y.id === 'b2'), 'quote'));
    ok('…and a shoot with no region of its own the team\'s (Scotland: VAT 20%)', doc2 && doc2.taxRate === 20, doc2);

    /* ---- other parts' cards ---- */
    await a.page.evaluate(async () => { const M = await import('./js/org/tbudget-ui.js'); M.addCards((t, el, ctx) => el.append(Object.assign(document.createElement('p'), { className: 'tb2-test', textContent: 'A card from another part, money ' + ctx.money }))); window.addEventListener('tb-cards', e => { e.detail.el.dataset.seen = '1'; }); });
    await goBudget(a);
    const cards = await a.page.evaluate(() => ({ card: (document.querySelector('.tb2-test') || {}).textContent, ev: (document.querySelector('[data-tb-cards]') || {}).dataset }));
    ok('another part of Team Budget adds its cards to the section (addCards, and the tb-cards event)', cards.card === 'A card from another part, money true' && cards.ev && cards.ev.seen === '1', cards);
    const week = await until(() => a.page.evaluate(() => !!document.querySelector('#page [data-tb-cards] .org-tb-week')), 15000);
    ok('the managers\' cards (the week, shoots over budget, departments, quotes) are drawn in the real Budget section for an admin with Money', week === true, week);
    const redrawn = await a.page.evaluate(async () => {
      const n = () => O.team._.listeners.change.size + O.team._.listeners.sync.size, settle = () => new Promise(r => setTimeout(r, 700));
      await settle(); const before = n();
      for (let i = 0; i < 4; i++) { await window.logiGo('budget'); await settle(); }
      O.store.update(d => { d.billing = { ...(d.billing || {}), updatedAt: Date.now() }; }); await settle();
      return { before, after: n(), weeks: document.querySelectorAll('.org-tb-week').length };
    });
    ok('…drawn once for each redraw of the section, each redraw letting the last one\'s listeners go', redrawn.weeks === 1 && redrawn.after <= redrawn.before, redrawn);
    const noMoney = await c.page.evaluate(async () => { const M = await import('./js/org/tbudget-ui.js'), el = document.createElement('div'); document.body.append(el); M.page.render(el); await new Promise(r => setTimeout(r, 1200)); const n = el.querySelectorAll('.org-tb-card').length; el.remove(); return n; });
    ok('…and none of them for a member without Money', noMoney === 0, noMoney);

    /* ---- narrow screens, larger text, 44px ---- */
    const wide = {}, tiny = {};
    for (const [tx, width] of [['normal', 320], ['large', 320], ['large', 360], ['xlarge', 320], ['xlarge', 360]]) {
      await a.page.setViewportSize({ width, height: 700 }); await a.page.evaluate(x => { document.documentElement.dataset.text = x; }, tx);
      await goBudget(a); await openAll(a); await sleep(200);
      const k = `${tx} ${width}`, o = await sideways(a); if (o > 0) wide[k] = [o, await culprit(a)];
      const s = await small(a, '.tb-page'); if (s.length) tiny[k] = s;
      for (const [name, sel] of [['settings', '#page [data-tb="settings"]'], ['pay', '#page [data-tb="add-pay"]']]) { await a.page.click(sel); await sleep(300); const o2 = await sideways(a); if (o2 > 0) wide[k + ' ' + name] = o2; const s2 = await small(a, '.sheet'); if (s2.length) tiny[k + ' ' + name] = s2; await closeAll(a); }
    }
    await a.page.evaluate(async () => { await window.logiGo('bookings'); await new Promise(r => setTimeout(r, 200)); (await import('./js/pages/bookings.js')).openBooking('b1'); await new Promise(r => setTimeout(r, 600)); });
    const ob = await sideways(a); if (ob > 0) wide['xlarge 360 booking'] = ob; const sb = await small(a, '#bk-tbudget'); if (sb.length) tiny['booking'] = sb;
    await a.page.setViewportSize({ width: 420, height: 860 }); await a.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
    ok('at 320 and 360px, in Large and Extra large text, the Budget section, its sheets and a booking\'s Shoot budget never scroll sideways (tables scroll in their own box)', Object.keys(wide).length === 0, wide);
    ok('…and every button, choice and fold there is at least 44px high', Object.keys(tiny).length === 0, tiny);

    /* ---- labels and the keyboard ---- */
    await goBudget(a); await openAll(a);
    const unl = [];
    for (const sel of ['#page [data-tb="settings"]', '#page [data-tb="add-pay"]']) { await a.page.click(sel); await sleep(300); unl.push(...await a.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('input:not([type=hidden]), select, textarea')].filter(e => e.offsetParent !== null && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.getAttribute('aria-label') && !e.closest('label')).map(e => e.outerHTML.slice(0, 120)))); await closeAll(a); }
    unl.push(...await a.page.evaluate(() => [...document.querySelectorAll('.tb-page input, .tb-page select')].filter(e => e.offsetParent !== null && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.getAttribute('aria-label') && !e.closest('label')).map(e => e.outerHTML.slice(0, 120))));
    ok('every field in the section and its sheets has a label', unl.length === 0, unl);
    await a.page.evaluate(() => { const x = document.querySelector('#tb-forecast'); x.open = false; x.querySelector('summary').focus(); });
    await a.page.keyboard.press('Enter'); await sleep(150);
    const kb = await a.page.evaluate(() => ({ open: document.querySelector('#tb-forecast').open, focus: document.activeElement === document.querySelector('#tb-forecast summary') }));
    await a.page.focus('#page [data-tb="settings"]'); await a.page.keyboard.press('Enter');
    const kbSheet = await until(() => a.page.evaluate(() => !!document.querySelector('.sheet [data-key="region"]')), 5000); await closeAll(a);
    ok('the folds open from the keyboard (Enter), and Finance settings opens with Enter', kb.open && kb.focus && !!kbSheet, { kb, kbSheet });

    /* ---- both schemes ---- */
    const seen = {};
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      seen[scheme] = { rate: +(await contrast(a, '.tb-rate')).toFixed(2), note: +(await contrast(a, '.tb-region .muted')).toFixed(2), stat: +(await contrast(a, '.tb-stats .stat span')).toFixed(2), th: +(await contrast(a, '.tb-table thead th')).toFixed(2), sub: +(await contrast(a, '#tb-overview .twirl-sub')).toFixed(2), bad: +(await contrast(a, '.tb-shoot.bad .bu-bad')).toFixed(2) };
    }
    await a.page.evaluate(() => { delete document.documentElement.dataset.scheme; });
    ok('in the light and the dark scheme the section\'s words read clearly (contrast 4.5:1 or more)', ['light', 'dark'].every(s => Object.values(seen[s]).every(v => v >= 4.5)), seen);

    ok('nothing went to another address: the rates are the built-in table\'s', sent.filter(u => !/open-meteo|fonts\.g/.test(u)).length === 0, sent);
    for (const x of [a, b, c]) ok('no page error on ' + x.ip, x.errors.length === 0, x.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
