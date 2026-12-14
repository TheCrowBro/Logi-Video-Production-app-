// Vdex for Organisations, Team Budget: the team's gear wish list, rent or buy and replacement reminders (track tb2;
// docs/organisations-design.md §15.17). A member with Equipment adds a wish; its price is money (gwmoney:, under the
// Money key), set and seen only by Money holders; buying may need approval (approve.more 'gear-buy', decided with
// Money); "Bought it" puts it into Equipment with its cost under Money; rent or buy sets hire spend against the price;
// items older than the team's replacement age are listed. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 25000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), m = await B.device(browser);
    await B.startTeam(org, a, 'ada.wish@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.wish@example.com', ['bookings', 'gear']);
    await B.joinTeam(org, a, m, 'mo.wish@example.com', ['bookings', 'gear', 'money']);
    for (const d of [a, b, m]) await d.page.evaluate(async () => { O.W = await import('./js/org/wishes.js'); O.P = await import('./js/org/approvals.js'); });
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady && O.team.valuesReady; }));
    for (const d of [b, m]) await until(() => d.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady; }));

    /* ---- a wish, and its price under Money ---- */
    const w1 = await b.page.evaluate(async () => { const r = await O.W.add(O.team, { name: 'Aputure 600d', why: 'TEAM-SECRET we hire one every month', cat: 'Lighting', prio: 'high', price: 999 }); await O.settle(); return { id: r.id, price: 'price' in r, left: O.team.pending().n }; });
    ok('a member with Equipment adds a wish: sent; one without Money cannot give it a price', !!w1.id && w1.price === false && w1.left === 0, w1);
    await pull(m);
    await m.page.evaluate(async id => { O.W.setMoney(O.team, id, { price: 1400, saved: 200, hire: 90 }); await O.settle(); }, w1.id);
    const onA = await until(async () => { await pull(a); return a.page.evaluate(id => { const w = O.W.list().find(x => x.id === id); return w && w.price === 1400 ? w : null; }, w1.id); });
    ok('a member with Money sets its price, what is set aside and a day\'s hire: the admin reads them', !!onA && onA.saved === 200 && onA.hire === 90 && /every month/.test(onA.why), onA);
    const onB = await until(async () => { await pull(b); return b.page.evaluate(id => { const w = O.W.list().find(x => x.id === id), x = O.team._; return w ? { keys: Object.keys(w), money: x.ridKey.has('gwmoney:' + id) } : null; }, w1.id); });
    ok('…the member without Money sees the wish, never its price (it is in the money part, under the Money key)', !!onB && !onB.keys.includes('price') && !onB.keys.includes('saved') && onB.money === false, onB);
    const tried = await b.page.evaluate(id => { try { O.W.setMoney(O.team, id, { price: 1 }); return 'set'; } catch (e) { return e.message; } }, w1.id);
    ok('…and cannot set one', /Money page/.test(tried), tried);

    /* ---- rent or buy ---- */
    await a.page.evaluate(async () => {
      const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
      O.store.update(d => {
        d.bookings.push({ id: 'h1', title: 'Hire one', date: day(20), status: 'Delivered', crew: [], gear: [], kits: [], rentals: [{ id: 'r1', item: 'Aputure 600d', from: 'Hire shop', cost: 120 }], updatedAt: Date.now() });
        d.bookings.push({ id: 'h2', title: 'Hire two', date: day(80), endDate: day(78), status: 'Delivered', crew: [], gear: [], kits: [], rentals: [{ id: 'r2', item: 'aputure 600D light', cost: 360 }], updatedAt: Date.now() });
        d.bookings.push({ id: 'h3', title: 'Hire three', date: day(120), status: 'Shot', crew: [], gear: [], kits: [], budget: { lines: [{ id: 'l1', cat: 'Equipment hire', desc: 'Aputure 600d', qty: 1, rate: 100, actual: 140 }] }, updatedAt: Date.now() });
        d.bookings.push({ id: 'h4', title: 'Too long ago', date: day(500), status: 'Delivered', crew: [], gear: [], kits: [], rentals: [{ id: 'r4', item: 'Aputure 600d', cost: 900 }], updatedAt: Date.now() });
        d.bookings.push({ id: 'h5', title: 'Cancelled', date: day(10), status: 'Cancelled', crew: [], gear: [], kits: [], rentals: [{ id: 'r5', item: 'Aputure 600d', cost: 900 }], updatedAt: Date.now() });
        d.gear.push({ id: 'g-old', name: 'TEAM-SECRET old tripod', category: 'Support', purchased: day(365 * 6), qty: 1, updatedAt: Date.now() });
        d.gear.push({ id: 'g-new', name: 'New monitor', category: 'Monitoring', purchased: day(200), qty: 1, updatedAt: Date.now() });
        d.gear.push({ id: 'g-ret', name: 'Retired light', category: 'Lighting', condition: 'retired', qty: 1, updatedAt: Date.now() });
      });
      await O.settle();
    });
    const rob = await a.page.evaluate(id => O.W.rentOrBuy(O.store.db, O.W.list().find(x => x.id === id)), w1.id);
    ok('rent or buy: hire of such an item over its shoots in the last 12 months (not cancelled ones, nor older), set against its price', rob.spent === 620 && rob.shoots === 3 && rob.price === 1400 && rob.buy === false && rob.payback === 16 && /620/.test(rob.text) && /44%/.test(rob.text) && /16 hire days/.test(rob.text), rob);
    const filled = await a.page.evaluate(() => { const db = JSON.parse(JSON.stringify(O.store.db)), b = db.bookings.find(x => x.id === 'h1'); b.budget = { lines: [{ id: 'f1', cat: 'Equipment hire', desc: 'Aputure 600d — Hire shop', qty: 1, unit: 'item', rate: 120, src: 'hire:r1' }] }; return O.W.hireSpend(db, 'Aputure 600d'); });
    ok('…a budget filled from the booking (its hire already a line) counts that hire once', filled.spent === 620 && filled.shoots === 3, filled);
    const rob2 = await a.page.evaluate(() => O.W.rentOrBuy(O.store.db, { name: 'Aputure 600d', price: 500 }));
    ok('…when hiring has cost more than buying, it says so', rob2.buy === true && /already cost more than buying/.test(rob2.text), rob2.text);
    const rep = await a.page.evaluate(() => { const one = O.W.toReplace(O.store.db).map(r => r.g.id).sort().join(); O.store.db.billing = { ...(O.store.db.billing || {}), replaceYears: 10 }; const two = O.W.toReplace(O.store.db).map(r => r.g.id).join(); O.store.db.billing.replaceYears = ''; return { one, two }; });
    ok('replacement reminders: items older than the team\'s replacement age (5 years unless changed) and retired ones', rep.one === 'g-old,g-ret' && rep.two === 'g-ret', rep);

    /* ---- buying needs approval ---- */
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [], more: ['gear-buy'] }); await O.settle(); });
    for (const d of [b, m]) await pull(d);
    const w2 = await b.page.evaluate(async () => { const r = await O.W.add(O.team, { name: 'Second FX6', why: 'B camera', cat: 'Camera' }); await O.settle(); await O.P.refresh(O.team); const ap = O.store.db.approvals.find(x => x.ref === r.id); return { id: r.id, appr: r.appr, ap: ap && ap.what, st: ap && O.P.stateNow(ap.id), text: JSON.stringify(ap) }; });
    ok('with buying needing approval, a wish asks for it (naming the item, never its price)', w2.ap === 'gear-buy' && w2.st === 'waiting' && !!w2.appr && !/FX6/.test(w2.text), w2);
    const early = await b.page.evaluate(async id => { try { await O.W.bought(O.team, id); return 'bought'; } catch (e) { return e.message; } }, w2.id);
    ok('…Bought it before approval is refused, and says why', /needs approval/.test(early), early);
    const decideB = await b.page.evaluate(id => O.P.mayDecide(O.team, O.P.byId(id), O.team.me.mid, O.team.me.role).ok, w2.appr);
    ok('…a member without Money may not decide it', decideB === false);
    await pull(a);
    const words = await a.page.evaluate(id => O.P.aboutWords(O.team, O.P.byId(id)), w2.appr);
    ok('…the approver\'s card says what it is', /buying “Second FX6”/.test(words), words);
    await a.page.evaluate(async id => { await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, w2.appr);
    await until(async () => { await pull(m); return m.page.evaluate(async id => { await O.P.refresh(O.team); return O.P.stateNow(id) === 'approved'; }, w2.appr); });
    const borrowed = await m.page.evaluate(async appr => { const r = await O.W.add(O.team, { name: 'TEAM-SECRET drone', cat: 'Drone' }); await O.settle(); O.store.update(d => { d.gearWishes.find(x => x.id === r.id).appr = appr; }); let got; try { await O.W.bought(O.team, r.id); got = 'bought'; } catch (e) { got = e.message; } const st = await O.W.stateOf(O.team, O.W.list().find(x => x.id === r.id)); O.store.update(d => { d.gearWishes.find(x => x.id === r.id).state = 'dropped'; }); await O.settle(); return { got, st, gear: O.store.db.gear.some(g => g.name === 'TEAM-SECRET drone') }; }, w2.appr);
    ok('…a wish that names another item\'s approved request is not approved: Bought it is refused', /needs approval/.test(borrowed.got) && borrowed.st === 'unasked' && !borrowed.gear, borrowed);
    const gid = await m.page.evaluate(async id => { O.W.setMoney(O.team, id, { price: 5200 }); await O.settle(); const g = await O.W.bought(O.team, id, { price: 5100, on: '2030-01-15' }); await O.settle(); return g; }, w2.id);
    const inA = await until(async () => { await pull(a); return a.page.evaluate(([gid, id]) => { const g = O.store.db.gear.find(x => x.id === gid), w = O.W.list().find(x => x.id === id); return g && w && w.state === 'bought' ? { name: g.name, value: g.value, price: g.price, purchased: g.purchased, wgear: w.gear } : null; }, [gid, w2.id]); });
    ok('approved, a member with Money marks it bought: it is in Equipment with the day and what it cost', !!inA && inA.name === 'Second FX6' && inA.value === 5100 && inA.price === 5100 && inA.purchased === '2030-01-15' && inA.wgear === gid, inA);
    const inB = await until(async () => { await pull(b); return b.page.evaluate(gid => { const g = O.store.db.gear.find(x => x.id === gid); return g ? { value: 'value' in g, price: 'price' in g } : null; }, gid); });
    ok('…its value and price are not seen without Money', !!inB && !inB.value && !inB.price, inB);

    /* ---- older devices, and the card ---- */
    const older = await b.page.evaluate(async aDid => { const x = O.team._, d = x.devs.get(aDid); x.devs.set(aDid, { ...d, reads: 6 }); let r; try { await O.W.add(O.team, { name: 'x' }); r = 'added'; } catch (e) { r = e.message; } x.devs.set(aDid, d); return r; }, await a.page.evaluate(() => O.team.me.did));
    ok('with a device on an older Vdex in the team, nothing is added to the wish list, and it says why', /newest Vdex/.test(older), older);
    const cardA = await a.page.evaluate(async () => { const el = document.createElement('div'); document.body.append(el); O.W.card(el, O.team); await O.wait(() => el.querySelector('[data-wish]')); await new Promise(r => setTimeout(r, 300)); return { text: el.textContent, replace: [...el.querySelectorAll('[data-replace]')].map(x => x.dataset.replace).sort().join(), small: [...el.querySelectorAll('button')].filter(x => x.getBoundingClientRect().height < 44 && x.offsetParent).length }; });
    ok('the admin\'s card lists the wishes with price, rent or buy and what is due to be replaced', /Aputure 600d/.test(cardA.text) && /1,400/.test(cardA.text) && /Hiring one has cost/.test(cardA.text) && cardA.replace === 'g-old,g-ret', cardA);
    ok('…every button is 44px tall at least', cardA.small === 0, cardA.small);
    const cardB = await b.page.evaluate(async () => { const el = document.createElement('div'); document.body.append(el); O.W.card(el, O.team); await O.wait(() => el.querySelector('[data-wish]')); await new Promise(r => setTimeout(r, 300)); return el.textContent; });
    ok('…a member without Money sees the wishes and why, but no price, hire or replacement list', /Aputure 600d/.test(cardB) && !/1,400|Hiring one has cost|Due to be replaced/.test(cardB), cardB.slice(0, 400));
    for (const d of [a, b, m]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { ok('ran without throwing', false, e.stack || String(e)); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
