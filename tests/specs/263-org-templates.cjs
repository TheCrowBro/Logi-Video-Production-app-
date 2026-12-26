// Vdex for Organisations, the team's shared templates (B4a, idea 13; docs/organisations-design.md §15.14): made from a
// booking (whole, or its call sheet, gear list, shot list or schedule) by the admin or a member with Bookings, listed on
// the Team page with who made each and when, and started from by everyone who holds Bookings: New booking from it, or
// Use a template on a booking. A template is a sealed record of the team (ttpl:, Bookings key); its money (quote, budget,
// hired people's rates) is its money part (tmoney:, Money key), so a member without Money never holds it. People's names
// and contacts stay out unless ticked in (the crew become their roles). Renamed or deleted by its maker or an admin.
// Not written before every device reads it. Real devices against the Worker.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function pure() {
  const proto = await import(path.join(ROOT, 'js/org/proto.js')), shape = await import(path.join(ROOT, 'js/org/shape.js'));
  ok('a team template is a kind of the Bookings key, its money part one of the Money key, both written by admins and members', proto.KINDS.ttpl === 'bookings' && proto.KINDS.tmoney === 'money' && proto.LIST_KIND.teamTemplates === 'ttpl' && proto.MONEY_SPLIT.ttpl.into === 'tmoney' && proto.mayWriteKind('member', 'ttpl') && !proto.mayWriteKind('guest', 'ttpl') && !proto.mayWriteKind('freelancer', 'ttpl'));
  const good = { id: 't1', name: 'Interview day', what: 'booking', by: 'm_a', at: 1, people: false, days: 2, title: 'Interview', crew: [], gear: ['g1'], gearQty: { g1: 2 }, shots: [{ id: 's', text: 'Wide', done: false }], hires: [{ id: 'h', role: 'Sound', name: '' }], callSheet: { lunch: '13:00', schedule: [{ id: 'x', time: '08:00', text: 'Load in' }] }, deliverables: [{ id: 'd', name: 'Film', duration: '2m' }] };
  ok('a good template passes its shape', shape.check('ttpl', good).ok, shape.check('ttpl', good));
  ok('…one made of something that is not a booking\'s part, or with no name, is refused', !shape.check('ttpl', { ...good, what: 'invoice' }).ok && !shape.check('ttpl', { ...good, name: ' ' }).ok && !shape.check('ttpl', { ...good, gear: 'g1' }).ok);
  ok('its money part holds a quote, a budget and hire rates, and nothing else', shape.check('tmoney', { quote: { lines: [{ id: 'l', desc: 'Day', qty: 1, price: 900 }] }, rows: { hires: { h: { rate: 450, rateUnit: 'day' } } } }).ok && !shape.check('tmoney', { name: 'x' }).ok && !shape.check('tmoney', { rows: { hires: { h: { name: 'Hal' } } } }).ok);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')); for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(path.join(dir, f), execFileSync('git', ['-C', REPO, 'show', 'b32c0c0:js/org/' + f])); fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  const old = await import(path.join(dir, 'shape.js'));
  ok('an older Vdex refuses both kinds: so neither is written before every device reads them', old.check('ttpl', good).why === 'kind' && old.check('tmoney', {}).why === 'kind');
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const top = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? { title: (s.querySelector('.sheet-head h2') || {}).textContent, text: s.innerText } : null; });
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 120)); } });
const rowOf = (d, rid) => d.page.evaluate(rid => { const x = O.team._, r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? JSON.parse(JSON.stringify(r.body)) : null; }, rid);
const T1 = () => O.store.db.teamTemplates;

(async () => {
  try { await pure(); } catch (err) { console.log('FAIL the data checks crashed — ' + ((err && err.stack) || err)); }
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.tpl@example.com');
    await B.joinTeam(org, a, b, 'bea.tpl@example.com', ['bookings', 'crew', 'gear']);
    await a.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.plansReady; }, 15000);
      const T0 = Date.now();
      O.store.update(d => {
        d.crew.push({ id: 'c1', name: 'Sam SECRETNAME', role: 'Sound', phone: '0111 SECRETPHONE', updatedAt: T0 });
        d.gear.push({ id: 'g1', name: 'FX6 body', category: 'Camera', qty: 3, updatedAt: T0 });
        d.bookings.push({ id: 'src', title: 'TEAM-SECRET Interview day', client: 'Harbour Co', date: '2030-06-01', endDate: '2030-06-02', start: '08:00', end: '18:00', status: 'Confirmed', crew: ['c1'], gear: ['g1'], gearQty: { g1: 2 }, kits: [],
          stakeholders: [{ name: 'Cleo CLIENTNAME', role: 'Producer', phone: '0100 CLIENTPHONE' }], hires: [{ id: 'h1', name: 'Hal HIRENAME', role: 'Drone', phone: '0999 HIREPHONE', rate: 450, rateUnit: 'day', days: 2 }],
          shots: [{ id: 's1', text: 'Wide of the harbour', done: true }], deliverables: [{ id: 'd1', name: 'Main film', duration: '3m', due: '2030-07-01', status: 'Delivered' }],
          callSheet: { lunch: '13:00', schedule: [{ id: 'r1', time: '08:00', date: '2030-06-01', text: 'Load in' }], sentAt: T0 },
          quote: { number: 'Q-7', lines: [{ id: 'q', desc: 'Shoot day', qty: 2, price: 1234 }], taxRate: 0, status: 'Sent', calc: 2 }, budget: { lines: [{ id: 'bl', desc: 'Van', rate: 80, actual: 95 }], updatedAt: T0 }, updatedAt: T0 });
        d.bookings.push({ id: 'other', title: 'Other shoot', date: '2030-06-10', status: 'Enquiry', crew: [], gear: [], updatedAt: T0 });
      });
      await O.settle();
    });

    /* ---- the admin makes one from the booking's page ---- */
    await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('src'); });
    await until(() => a.page.evaluate(() => !!document.querySelector('[data-tpl-from]')), 8000);
    await a.page.click('[data-tpl-from]');
    await a.page.waitForSelector('#org-tpl-name');
    const form = await top(a);
    ok('the booking\'s page has Make a template…: a name, what it is made of, names and contacts (off) and money (off, with Money)', /Made of/.test(form.text) && await a.page.evaluate(() => !document.getElementById('org-tpl-people').checked && !!document.getElementById('org-tpl-money') && !document.getElementById('org-tpl-money').checked), form);
    await a.page.fill('#org-tpl-name', 'TEAM-SECRET Interview template'); await a.page.check('#org-tpl-money');
    await tap(a, 'Make it');
    const tid = await until(() => a.page.evaluate(async () => { await O.settle(); const t = (O.store.db.teamTemplates || [])[0]; return t && O.team.pending().n === 0 ? t.id : null; }), 10000);
    const core = await rowOf(a, 'ttpl:' + tid), money = await rowOf(a, 'tmoney:' + tid);
    ok('it is saved and sent: a template of the team (ttpl:), and its money part (tmoney:)', !!core && !!money && core.what === 'booking' && core.by === await a.page.evaluate(() => O.team.me.mid) && Number(core.at) > 0, [core, money]);
    ok('…its quote, budget and the hired person\'s rate are only in the money part', !!money && money.quote.lines[0].price === 1234 && !money.quote.number && money.budget.lines[0].actual === undefined && money.rows.hires && Object.values(money.rows.hires)[0].rate === 450 && !/1234|"rate"|"quote"|"budget"/.test(JSON.stringify(core)), [core, money]);
    ok('…no names or contact details: the crew card and the hired person become their roles, the client\'s contacts are left out', !/SECRETNAME|SECRETPHONE|CLIENTNAME|CLIENTPHONE|HIRENAME|HIREPHONE/.test(JSON.stringify(core)) && !core.crew && !core.stakeholders && core.hires.map(r => r.role).sort().join() === 'Drone,Sound', core);
    ok('…and no dates: two days long, its schedule\'s lines without their day, nothing sent, no deliverable due', core.days === 2 && core.callSheet.schedule[0].date === undefined && core.callSheet.sentAt === undefined && !JSON.stringify(core.deliverables).includes('2030') && !/2030-06/.test(JSON.stringify(core)), core);
    ok('…sealed: the server never saw its name', sent.length > 0 && !sent.some(s => /Interview template/.test(s)));
    await closeAll(a);

    /* ---- a member without Money ---- */
    await until(async () => { await pull(b); return b.page.evaluate(() => (O.store.db.teamTemplates || []).length === 1); });
    const onB = await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-templates [data-tpl]')); const t = O.store.db.teamTemplates[0]; return { card: document.querySelector('.org-templates').textContent, quote: t.quote, budget: t.budget, rates: (t.hires || []).map(r => r.rate).filter(x => x !== undefined), del: !!document.querySelector('.org-templates [data-tpl-del]') }; });
    ok('the Team page\'s Templates card lists it for a member, with who made it and when', /TEAM-SECRET Interview template/.test(onB.card) && /Made by ada\.tpl@example\.com on /.test(onB.card) && /Whole booking/.test(onB.card), onB.card);
    ok('…a member without Money holds none of its money: no quote, budget or rate', onB.quote === undefined && onB.budget === undefined && onB.rates.length === 0, onB);
    ok('…and cannot rename or delete another\'s template', onB.del === false && await b.page.evaluate(async id => { const M = await import('./js/org/templates.js'); try { M.drop(O.team, id); return 'deleted'; } catch (e) { return e.message; } }, tid) === 'Only whoever made this template, or an admin, can delete it.');
    await b.page.click(`[data-tpl-new="${tid}"]`);
    await b.page.waitForSelector('#org-tpl-date'); await b.page.fill('#org-tpl-date', '2030-08-10'); await tap(b, 'Next');
    await until(() => b.page.evaluate(() => [...document.querySelectorAll('.sheet .sheet-head h2')].some(x => x.textContent === 'New booking')), 8000);
    await b.page.evaluate(() => { const sv = [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent.trim() === 'Save'); sv.click(); });
    const made = await until(() => b.page.evaluate(async () => { await O.settle(); const x = O.store.db.bookings.find(x => x.date === '2030-08-10'); return x ? JSON.parse(JSON.stringify(x)) : null; }), 10000);
    ok('New booking from it fills in the booking editor: the member saves a booking on the day chosen, as long as the template', !!made && made.title === 'TEAM-SECRET Interview day' && made.endDate === '2030-08-11' && made.start === '08:00' && made.client === 'Harbour Co', made);
    ok('…with its gear, its shot list (not done), its crew roles to fill and its call sheet', !!made && made.gear.join() === 'g1' && made.gearQty.g1 === 2 && made.shots.length === 1 && made.shots[0].done === false && made.hires.map(r => r.role).sort().join() === 'Drone,Sound' && made.callSheet.lunch === '13:00', made);
    ok('…and no money: the member without Money never had any', !!made && !made.quote && !made.budget, made);
    await closeAll(b);

    /* ---- the admin, with Money, starts from it: the quote comes along (as a draft, unnumbered) ---- */
    const aMade = await a.page.evaluate(async id => { const M = await import('./js/org/templates.js'); const t = M.byId(O.team, id); return M.bookingFrom(O.team, t, '2030-09-01'); }, tid);
    ok('the admin\'s new booking from it carries the quote and budget (a draft, with no number)', aMade.quote && aMade.quote.lines[0].price === 1234 && aMade.quote.status === 'Draft' && !aMade.quote.number && aMade.budget.lines[0].rate === 80, aMade);

    /* ---- a call sheet template used on another booking; a member's own template ---- */
    await a.page.evaluate(async () => { const M = await import('./js/org/templates.js'); M.add(O.team, M.make(O.team, O.store.byId('bookings', 'src'), 'callsheet', { name: 'Harbour call sheet' })); await O.settle(); });
    await until(async () => { await pull(b); return b.page.evaluate(() => O.store.db.teamTemplates.length === 2); });
    await b.page.evaluate(async () => { await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('other'); });
    await until(() => b.page.evaluate(() => !!document.querySelector('[data-tpl-use]')), 8000);
    await b.page.click('[data-tpl-use]');
    await b.page.waitForSelector('#org-tpl-use');
    await b.page.selectOption('#org-tpl-use', { label: 'Harbour call sheet (Call sheet)' }); await tap(b, 'Use it');
    const used = await until(() => b.page.evaluate(async () => { await O.settle(); const x = O.store.byId('bookings', 'other'); return x.callSheet && x.callSheet.lunch ? JSON.parse(JSON.stringify(x)) : null; }), 8000);
    ok('Use a template… on another booking\'s page puts the call sheet on it (no dates), and only that', !!used && used.callSheet.lunch === '13:00' && used.callSheet.schedule[0].text === 'Load in' && !used.callSheet.schedule[0].date && !used.gear.length && !used.shots, used);
    await closeAll(b);
    const mine = await b.page.evaluate(async () => { const M = await import('./js/org/templates.js'); const id = M.add(O.team, M.make(O.team, O.store.byId('bookings', 'src'), 'shots', { name: 'Bea shots' })); await O.settle(); const r1 = M.rename(O.team, id, 'Bea\'s shot list'); await O.settle(); return { id, r1, name: M.byId(O.team, id).name, left: O.team.pending().n }; });
    ok('a member makes and renames a template of their own', mine.r1 === true && mine.name === 'Bea\'s shot list' && mine.left === 0, mine);
    const adminDel = await until(async () => { await pull(a); return a.page.evaluate(async id => { const M = await import('./js/org/templates.js'); if (!M.byId(O.team, id)) return null; const r = M.drop(O.team, id); await O.settle(); return r && !M.byId(O.team, id) && O.team.pending().n === 0; }, mine.id); });
    ok('…and an admin may delete anyone\'s', adminDel === true);

    /* ---- the maker's rule holds on every reader, not only in the page: a changed Vdex cannot get round it ---- */
    await a.page.evaluate(() => { window.__ref = []; O.team.on('refused', d => window.__ref.push(d)); });
    const amid = await a.page.evaluate(() => O.team.me.mid);
    await b.page.evaluate(async ([id, amid]) => {
      O.store.update(d => { const t = d.teamTemplates.find(x => x.id === id); t.name = 'FORGED rename'; t.updatedAt = Date.now(); });   // past mayChange, as a changed Vdex would
      O.store.update(d => { d.teamTemplates.push({ id: 'tForged', name: 'FORGED as the admin\'s', what: 'shots', by: amid, at: Date.now(), shots: [], updatedAt: Date.now() }); });
      await O.settle();
    }, [tid, amid]);
    const forged = await until(async () => { await pull(a); return a.page.evaluate(() => (window.__ref.filter(r => r.why === 'writer').length >= 2 ? window.__ref.map(r => r.rid + ':' + r.why) : null)); }, 10000);
    const aSees = await a.page.evaluate(() => O.store.db.teamTemplates.map(t => t.name).sort());
    ok('a member\'s edit of the admin\'s template, and a template that names the admin as its maker, are refused by the admin\'s device (writer)', !!forged && forged.includes('ttpl:' + tid + ':writer') && forged.filter(r => /:writer$/.test(r)).length >= 2, [forged, aSees]);
    ok('…which keeps the template as its maker left it, and never shows the forged one', aSees.includes('TEAM-SECRET Interview template') && !aSees.some(n => /FORGED/.test(n)) && await a.page.evaluate(() => !O.team._.ridKey.has('ttpl:tForged')), aSees);
    const putRight = await until(async () => { await pull(b); return b.page.evaluate(id => (O.store.db.teamTemplates.find(t => t.id === id) || {}).name === 'TEAM-SECRET Interview template', tid); }, 10000);
    ok('…and the admin\'s device writes the good version on top, so the member\'s Vdex has it back', putRight === true);
    await a.page.evaluate(() => { window.__ref.length = 0; });
    await b.page.evaluate(async id => { O.store.update(d => { d.teamTemplates = d.teamTemplates.filter(t => t.id !== id && t.id !== 'tForged'); }); await O.settle(); }, tid);
    const delRef = await until(async () => { await pull(a); return a.page.evaluate(() => (window.__ref.some(r => r.why === 'writer') ? window.__ref.map(r => r.rid + ':' + r.why) : null)); }, 10000);
    ok('…a member\'s deletion of another\'s template is refused too, and the template stays', !!delRef && delRef.includes('ttpl:' + tid + ':writer') && await a.page.evaluate(id => !!O.store.db.teamTemplates.find(t => t.id === id), tid), delRef);
    await until(async () => { await pull(b); return b.page.evaluate(id => !!O.store.db.teamTemplates.find(t => t.id === id), tid); }, 10000);

    /* ---- names and contacts, when ticked ---- */
    const withPeople = await a.page.evaluate(async () => { const M = await import('./js/org/templates.js'); return M.make(O.team, O.store.byId('bookings', 'src'), 'booking', { name: 'With people', people: true }); });
    ok('ticked in, names and contacts come along (the crew card, the client\'s contacts, the hired person by name)', withPeople.crew.join() === 'c1' && withPeople.stakeholders[0].name === 'Cleo CLIENTNAME' && withPeople.hires[0].name === 'Hal HIRENAME' && withPeople.people === true, withPeople);

    /* ---- not before every device reads them ---- */
    const held = await a.page.evaluate(async () => {
      const x = O.team._, d = [...x.devs.values()].find(v => v !== x.devs.get(x.me.did)), was = d.reads; d.reads = 4;
      const M = await import('./js/org/templates.js'), may = M.mayUse(O.team), r = M.add(O.team, M.make(O.team, O.store.byId('bookings', 'src'), 'gear', { name: 'Too early' }));
      O.store.update(db => { db.teamTemplates.push({ id: 'tX', name: 'Sneaked in', what: 'gear', updatedAt: Date.now() }); });
      await O.settle(); await new Promise(res => setTimeout(res, 300));
      const out = { may, r, left: O.team.pending().n, names: O.store.db.teamTemplates.map(t => t.name).sort() };
      d.reads = was; return out;
    });
    ok('while a device of the team is on an older Vdex, no template is made or written (the list is put back)', held.may === false && held.r === '' && held.left === 0 && held.names.join() === 'Harbour call sheet,TEAM-SECRET Interview template', held);
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
