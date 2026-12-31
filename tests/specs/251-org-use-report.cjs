// Vdex for Organisations, how things are used (B3, idea 6; docs/organisations-design.md §15.12). For a chosen period,
// worked out on the device from the records it holds: gear days booked and checked out per item and category (most
// and least used, idle items), crew days per person and per department, bookings per month and by status; tables, small
// bar charts drawn in SVG, and a CSV. The admin sees everything; a member only the parts their pages give; a freelancer
// or guest never gets it. Real devices against the organisation Worker in workerd.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

// Noon on a day, local time (the check-out history keeps times; the report counts the days they touch).
const NOON = d => new Date(d + 'T12:00:00').getTime(); // (node and the browser share the machine's time zone)
const DB = {
  gear: [
    { id: 'cam', name: 'FX6', category: 'Camera', qty: 1 },
    { id: 'lite', name: '=Panel', category: 'lighting', qty: 4 },
    { id: 'mic', name: 'Lav', category: 'Audio', qty: 1, outLog: [{ id: 'e1', a: 'out', at: NOON('2026-03-30') }, { id: 'e2', a: 'in', at: NOON('2026-04-02') }, { id: 'e3', a: 'in', at: 'bad' }] },
    { id: 'drone', name: 'Mavic', category: 'Drone', qty: 1, out: { to: 'm1', at: NOON('2026-04-28') } },
    { id: 'stand', name: 'Stand', category: 'Grip', qty: 2, outLog: 'nonsense', out: 7 },
  ],
  crew: [{ id: 'c1', name: 'Ann', role: 'DoP' }, { id: 'c2', name: 'Ben', role: 'Sound' }, { id: 'c3', name: 'Cy', role: 'Grip' }],
  bookings: [
    { id: 'b1', title: 'A', date: '2026-03-28', endDate: '2026-04-03', status: 'Confirmed', gear: ['cam', 'lite'], gearQty: { lite: 2 }, crew: ['c1', 'c2'] },
    { id: 'b2', title: 'B', date: '2026-04-10', status: 'Wrapped', gear: ['cam'], crew: ['c1'] },
    { id: 'b3', title: 'C', date: '2026-04-15', endDate: '2026-04-16', status: 'Cancelled', gear: ['cam', 'drone'], crew: ['c3'] },
    { id: 'b4', title: 'D', date: '2026-05-02', status: 'Enquiry', gear: ['cam'], crew: ['c2'] },
    { id: 'b5', title: 'E', date: '2026-04-20' },
  ],
};

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const loaded = []; a.page.on('request', r => loaded.push(new URL(r.url()).pathname));
    await B.startTeam(org, a, 'ada.use@example.com');
    await B.joinTeam(org, a, b, 'bea.use@example.com', ['bookings']);

    /* ---- the figures, worked out (on the member's device: the admin's fetches nothing of it yet) ---- */
    const U = await b.page.evaluate(async src => {
      const M = await import('./js/org/use-report.js'), db = src, now = new Date('2026-04-30T12:00:00').getTime();
      const all = M.usage(db, { from: '2026-04-01', to: '2026-04-30', now, gear: true, crew: true, depts: [{ id: 'd1', name: 'Camera dept', crew: ['c1', 'c3'] }, { id: 'd2', name: 'Sound dept', crew: ['c2'] }] });
      const bare = M.usage(db, { from: '2026-04-01', to: '2026-04-30', now });
      const box = document.createElement('div'); box.append(M.bars([{ label: 'A very long name for a bar', value: 4 }, { label: 'B', value: 0 }], 'chart')); const svg = box.firstChild;
      return { all, bare: { gear: bare.gear, crew: bare.crew, n: bare.bookings }, csv: M.useCsv(all), span: [M.span('2026-04-01', '2026-04-30'), M.span('2026-04-02', '2026-04-01')], chart: { bars: svg.querySelectorAll('rect.bar').length, titles: [...svg.querySelectorAll('rect.bar title')].map(t => t.textContent), label: svg.getAttribute('aria-label'), widths: [...svg.querySelectorAll('rect.bar')].map(r => +r.getAttribute('width')) } };
    }, DB);
    const item = id => U.all.gear.items.find(i => i.id === id) || {};
    ok('days booked are clipped to the period, count each unit a booking takes, and leave a cancelled booking out', item('cam').booked === 4 && item('lite').booked === 6 && item('drone').booked === 0, U.all.gear.items);
    ok('…and use is days booked against the period\'s days for every unit owned (4 lights, 2 of them for 3 of 30 days: 5%)', item('lite').use === 5 && item('cam').use === 13, U.all.gear.items);
    ok('days checked out come from the check-out history (out until in; still out: until now), read defensively', item('mic').out === 2 && item('drone').out === 3 && item('stand').out === 0, U.all.gear.items.map(i => [i.id, i.out]));
    ok('idle items are those neither booked nor checked out', U.all.gear.idle.map(i => i.id).join() === 'stand', U.all.gear.idle);
    ok('most used first by days booked; least used among those used', U.all.gear.most.map(i => i.id).join() === 'lite,cam,drone,mic' && U.all.gear.least.map(i => i.id).join() === 'mic,drone,lite,cam', [U.all.gear.most, U.all.gear.least]);
    const cat = c => U.all.gear.categories.find(x => x.category === c) || {};
    ok('by category, filed as the Equipment page files them', cat('Lighting').booked === 6 && cat('Lighting').items === 4 && cat('Camera').booked === 4 && U.all.gear.categories.length === 5, U.all.gear.categories);
    const who = n => U.all.crew.people.find(p => p.name === n) || {};
    ok('crew days per person, clipped to the period, a cancelled booking left out', who('Ann').days === 4 && who('Ann').bookings === 2 && who('Ben').days === 3 && who('Cy').days === 0, U.all.crew.people);
    ok('person-days per department', U.all.crew.depts.map(d => d.name + ':' + d.days).join() === 'Camera dept:4,Sound dept:3', U.all.crew.depts);
    ok('bookings by month (one running into the period counts in its first month) and by status (cancelled ones too)', JSON.stringify(U.all.months) === '[{"month":"2026-04","n":4}]' && U.all.bookings === 4 && U.all.statuses.map(s => s.status + ':' + s.n).sort().join() === 'Cancelled:1,Confirmed:1,Enquiry:1,Wrapped:1', [U.all.months, U.all.statuses]);
    ok('without Equipment or Crew among the pages, those parts are not worked out at all', U.bare.gear === null && U.bare.crew === null && U.bare.n === 4, U.bare);
    ok('a period counts both its days', U.span.join() === '30,0', U.span);
    const lines = U.csv.replace(/^﻿/, '').split('\r\n');
    ok('the CSV holds the months, statuses, items, categories, people and departments', lines[0].startsWith('How things are used,2026-04-01 to 2026-04-30,30 days') && lines.includes('2026-04,4') && lines.includes('Item,Category,Quantity,Days booked,Days checked out,Use %,Days checked out counted from') && lines.includes('Ann,DoP,4,2') && lines.includes('Camera dept,2,4'), lines);
    ok('…an item name a spreadsheet would run as a formula is saved as text', lines.includes("'=Panel,Lighting,4,6,0,5,"), lines.filter(l => /Panel/.test(l)));
    ok('the chart: a bar for each row, each with its own tooltip, scaled to the largest; a long name shortened on the bar only', U.chart.bars === 2 && U.chart.titles[0] === 'A very long name for a bar: 4' && U.chart.widths[1] === 0 && U.chart.widths[0] > 100 && U.chart.label === 'chart', U.chart);

    /* ---- days checked out are counted the same in every time zone, east of UTC+12 too ---- */
    const zones = {};
    for (const tz of ['Pacific/Auckland', 'Pacific/Kiritimati', 'Europe/London', 'America/Los_Angeles', 'Pacific/Pago_Pago']) {
      const ctx = await browser.newContext({ timezoneId: tz }), page = await ctx.newPage();
      await page.goto(process.env.VDEX_URL || 'http://localhost:8123/');
      zones[tz] = await page.evaluate(async () => {
        const M = await import('./js/org/use-report.js'), at = (d, h = 12) => new Date(d + 'T' + String(h).padStart(2, '0') + ':00:00').getTime();
        return [M.outDays({ outLog: [{ a: 'out', at: at('2026-12-01') }, { a: 'in', at: at('2026-12-10') }] }, '2026-12-01', '2026-12-31'),
          M.outDays({ outLog: [{ a: 'out', at: at('2026-03-27', 23) }, { a: 'in', at: at('2026-04-06', 1) }] }, '2026-01-01', '2026-12-31')].join();
      });
      await ctx.close();
    }
    ok('an item out from 1 to 10 December counts 10 days wherever the device is (and 11 across a change of clocks)', Object.values(zones).every(v => v === '10,11'), zones);

    /* ---- an item's check-out history keeps its newest 50 entries (B3a): days out before them are not known ---- */
    const busy = await b.page.evaluate(async () => {
      const M = await import('./js/org/use-report.js'), at = (d, h) => new Date(d + 'T' + String(h).padStart(2, '0') + ':00:00').getTime();
      const day = k => { const d = new Date(Date.UTC(2026, 2, 3 + k)); return d.toISOString().slice(0, 10); };
      // its oldest kept entry is a check-in whose check-out was trimmed; then 24 days out and back; then out since 27 March
      const log = [{ id: 'i0', a: 'in', at: at('2026-03-02', 12) }];
      for (let k = 0; k < 24; k++) log.push({ id: 'o' + k, a: 'out', at: at(day(k), 9) }, { id: 'n' + k, a: 'in', at: at(day(k), 17) });
      log.push({ id: 'last', a: 'out', at: at('2026-03-27', 9) });
      const db = { gear: [{ id: 'busy', name: 'Busy cam', category: 'Camera', qty: 1, outLog: log, out: { id: 'last', to: 'm1', at: at('2026-03-27', 9) } }, { id: 'calm', name: 'Calm cam', category: 'Camera', qty: 1, outLog: [{ id: 'x', a: 'out', at: at('2026-02-02', 9) }, { id: 'y', a: 'in', at: at('2026-02-04', 9) }] }], bookings: [], crew: [] };
      const U = M.usage(db, { from: '2026-01-01', to: '2026-03-31', now: at('2026-03-28', 12), gear: true });
      const later = M.usage(db, { from: '2026-03-05', to: '2026-03-31', now: at('2026-03-28', 12), gear: true });
      const it = (u, id) => u.gear.items.find(i => i.id === id);
      return { n: log.length, busy: it(U, 'busy'), calm: it(U, 'calm'), later: it(later, 'busy'), csv: M.useCsv(U).replace(/^\ufeff/, '').split('\r\n') };
    });
    ok('an item whose kept history starts with a check-in counts that day out too (its check-out was trimmed, not undone)', busy.n === 50 && busy.busy.out === 27, busy.busy);
    ok('…and says its days out are counted from its oldest kept entry when the period starts before it; an item with all its history, or a period within it, says nothing', busy.busy.outFrom === '2026-03-02' && busy.calm.outFrom === '' && busy.later.outFrom === '', [busy.busy, busy.calm, busy.later]);
    ok('…the CSV says so for that item', busy.csv.includes('Item,Category,Quantity,Days booked,Days checked out,Use %,Days checked out counted from') && busy.csv.includes('Busy cam,Camera,1,0,27,0,2026-03-02') && busy.csv.includes('Calm cam,Camera,1,0,3,0,'), busy.csv.filter(l => /cam|Item/.test(l)));

    /* ---- who gets it ---- */
    const may = await b.page.evaluate(async () => {
      const r = await import('./js/org/reports.js'), M = await import('./js/org/use-report.js');
      const T = (role, pages) => ({ me: { role }, can: w => (w === 'admin' ? role === 'admin' : pages.includes(w)) });
      const all = [T('admin', ['bookings', 'gear', 'crew']), T('member', ['bookings']), T('member', ['gear', 'crew']), T('freelancer', ['bookings']), T('guest', ['bookings', 'gear'])];
      return [all.map(r.mayUse), all.map(M.may)];
    });
    ok('the admin and members with Bookings get it; a member without Bookings, a freelancer or a guest does not', may[0].join() === 'true,true,false,false,false' && may[1].join() === may[0].join(), may);

    /* ---- on real devices ---- */
    ok('nothing of it is fetched before it is opened', !loaded.some(p => /use-report\.js$/.test(p)), loaded.filter(p => /report/.test(p)));
    await a.page.evaluate(async src => {
      const db = src, today = new Date(), iso = d => d.toISOString().slice(0, 10), back = n => iso(new Date(today.getTime() - n * 864e5));
      const busy = [{ id: 'i0', a: 'in', at: Date.parse(back(50) + 'T12:00:00') }]; for (let k = 49; k > 24; k--) busy.push({ id: 'o' + k, a: 'out', at: Date.parse(back(k) + 'T09:00:00') }, { id: 'n' + k, a: 'in', at: Date.parse(back(k) + 'T17:00:00') });
      O.store.update(d => {
        d.gear.push(...db.gear.map(g => ({ id: g.id, name: 'TEAM-SECRET ' + g.name, category: g.category, qty: g.qty })), { id: 'busy', name: 'TEAM-SECRET Busy cam', category: 'Camera', qty: 1, outLog: busy });
        d.crew.push(...db.crew.map(c => ({ ...c })));
        d.bookings.push({ id: 'r1', title: 'TEAM-SECRET recent', date: back(10), endDate: back(8), status: 'Confirmed', gear: ['cam'], crew: ['c1'] }, { id: 'r2', title: 'TEAM-SECRET recent 2', date: back(3), status: 'Enquiry', crew: ['c2'] });
      });
      await O.settle(); await O.stub('reports');
    }, DB);
    await a.page.waitForSelector('[data-report="use"]', { timeout: 15000 });
    const cards = await a.page.evaluate(() => [...document.querySelectorAll('[data-report]')].map(x => x.dataset.report));
    ok('the admin\'s Reports card offers both reports', cards.join() === 'assets,use', cards);
    await a.page.click('[data-report="use"]');
    await a.page.waitForSelector('.org-rep svg.org-rep-chart', { timeout: 15000 });
    const adminSees = await a.page.evaluate(() => ({ heads: [...document.querySelectorAll('.org-rep h3')].map(x => x.textContent), text: document.querySelector('.org-rep').innerText, missing: !!document.querySelector('[data-missing]') }));
    ok('…and is told whose days out are counted from a later day than the period\'s first, and from when', /Days out are counted from the oldest check-out history an item keeps/.test(adminSees.text) && /TEAM-SECRET Busy cam from /.test(adminSees.text), adminSees.text.slice(0, 1500));
    ok('the admin sees bookings, equipment and crew for the last three months', adminSees.heads.join('|') === 'Bookings (2)|Equipment|Crew' && /TEAM-SECRET FX6/.test(adminSees.text) && /Ann/.test(adminSees.text) && !adminSees.missing, adminSees);
    // a period chosen
    await a.page.fill('input[data-period="from"]', '2001-01-01'); await a.page.dispatchEvent('input[data-period="from"]', 'change'); await a.page.fill('input[data-period="to"]', '2001-12-31');
    await a.page.dispatchEvent('input[data-period="to"]', 'change');
    const empty = await a.page.evaluate(() => document.querySelector('.org-rep').innerText);
    ok('…and a chosen period changes it (none in 2001)', /Bookings \(0\)/i.test(empty) && /No booking in this period/.test(empty), [empty.length, empty.slice(0, 600), a.errors]);
    await a.page.keyboard.press('Escape');

    const mem = await b.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.store.db.bookings.some(x => x.id === 'r1'); }, 15000);
      const M = await import('./js/org/use-report.js'); M.open(O.team); await new Promise(r => setTimeout(r, 200));
      const rep = document.querySelector('.org-rep');
      const out = { heads: [...rep.querySelectorAll('h3')].map(x => x.textContent), missing: (rep.querySelector('[data-missing]') || {}).dataset?.missing, text: rep.innerText, gear: O.store.db.gear.length, crew: O.store.db.crew.length };
      document.querySelector('.sheet [aria-label="Close"], .sheet .close') ? 0 : 0; return out;
    });
    ok('a member with Bookings alone sees the bookings and is told Equipment and Crew are not among their pages', mem.heads.join('|') === 'Bookings (2)' && mem.missing === 'Equipment,Crew' && !/TEAM-SECRET FX6|Ann/.test(mem.text) && mem.gear === 0 && mem.crew === 0, mem);
    ok('no page error on either device', !a.errors.length && !b.errors.length, [a.errors, b.errors]);
  } catch (e) {
    ok('the spec ran to its end', false, e.stack || String(e));
  } finally { await browser.close(); if (org) await org.stop(); }
})();
