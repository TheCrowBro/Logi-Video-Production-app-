// The same answers, worked out with less: what the app reads and writes again and again.
//  1. A day in words and an amount of money read exactly as the browser's own one-off formatting gives them, in
//     several languages and time zones, also for dates and amounts that are not real ones.
//  2. Which bookings an item or a person is on, worked out once for a page's draw, is never an old answer: not after a
//     change, inside one or inside one within another, not when another copy or another list of bookings is shown,
//     and not when a booking's own list is damaged. One draw of Equipment reads the bookings as often for 10 items as
//     for 200.
//  3. A line of the calendar feed is folded where it was when each character was encoded to count its bytes.
//  4. The pipeline's counts are those of each booking's own checklist, also after a template or a tick is changed while
//     it is open.
//  5. With 600 contacts the cards out of sight are not laid out until they come near the screen, and the search still
//     lands on the last one, in sight and with the focus, at the smallest and the largest text size; a change made
//     while the list is scrolled down does not move it.
//  6. Settings lets go of its page when it is left, and its backup lines still follow a change while it is open.
//  7. The copies written to a linked storage are compact text that says the same as before; a backup file saved by hand
//     stays indented; and an indented copy an older Vdex left there is not written again for its spaces alone.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));

(async () => {
  const browser = await chromium.launch(), errors = [];
  const open = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch { /* none */ } });
    await ctx.addInitScript(acceptTerms()); await ctx.route(/open-meteo/, r => r.abort());
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    return page;
  };

  // --- 1. dates and amounts ---
  for (const [locale, timezoneId] of [['en-GB', 'Europe/London'], ['en-US', 'Pacific/Honolulu'], ['de-DE', 'Pacific/Kiritimati'], ['ar-EG', 'Africa/Cairo'], ['ja-JP', 'Asia/Tokyo']]) {
    const page = await open({ locale, timezoneId });
    const r = await page.evaluate(async () => {
      const U = await import('/js/util.js'), M = await import('/js/money.js'), bad = []; let n = 0;
      const eq = (a, b, what) => { n++; if (a !== b && bad.length < 5) bad.push([what, a, b]); }, or = f => { try { return f(); } catch (e) { return e.name; } };
      const day = o => s => U.parseISO(s).toLocaleDateString(undefined, o), long = day({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), short = day({ weekday: 'short', day: 'numeric', month: 'short' });
      const days = ['', 'x', '2026', '2026-02-31', '2026-13-01', '99-1-1', '2026-1-', '0001-01-01', '1999-12-31'];
      for (let t = Date.UTC(2025, 0, 1); t < Date.UTC(2028, 0, 1); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
      for (const s of [...days, null, undefined]) { eq(or(() => U.fmtLong(s)), or(() => long(s)), 'long ' + s); eq(or(() => U.fmtShort(s)), or(() => short(s)), 'short ' + s); }
      for (const v of [0, -0, 1, -1.5, 2.5, 1234.567, 1e6, 1e21, .004, NaN, '12', 'x', null, undefined, Infinity, -Infinity]) {
        const w = Number(v), c = Number(v) || 0;
        eq(U.money(v, '£'), isFinite(w) ? '£' + w.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—', 'money ' + v);
        eq(M.fmtMoney(v, '£'), (c < 0 ? '-' : '') + '£' + Math.abs(c).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'fmtMoney ' + v);
      }
      return { n, bad, say: U.fmtShort('2026-03-04') };
    });
    ok(`${locale}, ${timezoneId}: dates and amounts read as the browser writes them (${r.n} compared, e.g. ${r.say})`, r.bad.length === 0 && r.n > 2000, r.bad.length ? r.bad : '');
    await page.context().close();
  }

  // --- 2. who uses this item or person ---
  {
    const page = await open();
    const r = await page.evaluate(async () => {
      const S = await import('/js/store.js'), out = {}, tick = () => new Promise(r => setTimeout(r, 0));
      // the plain scan each answer has to equal
      const has = (b, k, id) => Array.isArray(b[k]) && b[k].includes(id), live = () => S.db.bookings.filter(b => b.status !== 'Cancelled'), on = (k, id) => live().filter(b => has(b, k, id));
      const ids = l => l.map(b => b.id).join(), sorted = l => ids([...l].sort((a, b) => a.date.localeCompare(b.date)));
      const clash = (bk, id) => { const o = on('gear', id).filter(b => b.id !== bk.id && S.overlaps(b, bk)); return S.usedQty(bk, id) + o.reduce((n, b) => n + S.usedQty(b, id), 0) > S.qtyOf(S.byId('gear', id)) ? ids(o) : ''; };
      const same = () => S.db.gear.every(g => ids(S.gearBookings(g.id)) === sorted(on('gear', g.id)) && live().every(b => ids(S.gearClash(b, g.id)) === clash(b, g.id))) && S.db.crew.every(c => ids(S.crewBookings(c.id)) === sorted(on('crew', c.id)));
      let seed = 5; const R = k => (seed = (seed * 48271) % 2147483647) % k, pick = (p, n) => Array.from({ length: R(5) }, () => p + R(n));
      const booking = i => ({ id: 'b' + i, title: 'Job ' + i, date: `2027-0${1 + R(9)}-1${R(9)}`, ...(R(3) ? {} : { endDate: '2027-09-28' }), status: R(6) ? 'Confirmed' : 'Cancelled', gear: pick('g', 30), crew: pick('c', 20), gearQty: { g1: 2 }, updatedAt: 1 });
      const fill = d => { d.bookings = Array.from({ length: 60 }, (_, i) => booking(i)); d.gear = Array.from({ length: 30 }, (_, i) => ({ id: 'g' + i, name: 'Item ' + i, qty: 1 + i % 3, updatedAt: 1 })); d.crew = Array.from({ length: 20 }, (_, i) => ({ id: 'c' + i, name: 'Person ' + i, updatedAt: 1 })); };
      S.update(fill);
      out.busiest = Math.max(...S.db.gear.map(g => S.gearBookings(g.id).length)); out.all = same(); await tick(); out.allLater = same();
      const own = S.gearBookings('g1'); own.length = 0; out.copy = same();
      // a read, a change and a read in one go
      const put = (id, gear, crew) => S.update(d => { const b = d.bookings.find(x => x.id === id); Object.assign(b, { gear, crew, status: 'Confirmed' }); });
      const n = () => [S.gearBookings('g7').length, S.crewBookings('c7').length], one = n(); put('b1', [], []); const two = n(); put('b1', ['g7'], ['c7']); const three = n();
      out.after = three[0] === two[0] + 1 && three[1] === two[1] + 1 && one[0] <= three[0] && same();
      // the same inside one change, and after a change inside another
      n(); S.update(d => {
        const b = d.bookings.find(x => x.id === 'b2'); Object.assign(b, { gear: [], crew: [], status: 'Confirmed' });
        const a = n(); b.gear = ['g7']; b.crew = ['c7']; const c = n(); out.inside = c[0] === a[0] + 1 && c[1] === a[1] + 1 && same();
        put('b3', ['g7'], ['c7']); const e = n(); b.gear = []; b.crew = []; const f = n(); out.nested = f[0] === e[0] - 1 && f[1] === e[1] - 1 && same();
      }); out.nestedAfter = same();
      // a change that fails half-way: what it did is seen, and what follows is kept again
      n(); try { S.update(d => { d.bookings.find(x => x.id === 'b2').gear = ['g7', 'g8']; n(); throw new Error('stop'); }); } catch { /* meant */ } out.failed = same();
      // another copy shown, and new lists put into that same copy (as a team's sync does), with a read before each
      n(); const team = JSON.parse(S.serialize()); fill(team); S.showSpace({ id: 'team', db: team, gate: () => true, changed() {} }); out.team = S.db === team && same();
      n(); team.bookings = team.bookings.slice(0, 20).map(b => ({ ...b, gear: ['g7'], crew: ['c7'], status: 'Confirmed' })); out.lists = same() && n().join() === '20,20';
      n(); S.showSpace(null); out.back = S.db !== team && same();
      // damaged lists count as empty
      await tick(); const B = S.db.bookings; B[4].gear = 'g7'; B[5].gear = { g7: 1 }; B[6].gear = null; B[7].crew = 7; delete B[8].crew; B[9].crew = ['c7', 'c7', null];
      try { out.damaged = same() && !S.gearBookings('g7').some(b => ['b4', 'b5', 'b6'].includes(b.id)); } catch (e) { out.damaged = e.message; }
      S.reload(); // (B was changed by hand: back to what is stored)
      return out;
    });
    ok('for every item and person, the bookings and the clashes are those a plain scan finds', r.all && r.allLater && r.busiest > 3, r);
    ok('…what a caller does to its list changes no other answer', r.copy);
    ok('…a read, a change and a read in one go: the second read has the change', r.after);
    ok('…also inside one change, and with one change inside another', r.inside && r.nested && r.nestedAfter, r);
    ok('…also after a change that failed half-way', r.failed);
    ok('…another copy shown: its own bookings; new lists put into it: those; back again: one’s own', r.team && r.lists && r.back, r);
    ok('…a gear or crew that is not a list counts as empty', r.damaged === true, r.damaged);

    const reads = await page.evaluate(async () => {
      const S = await import('/js/store.js'), tick = () => new Promise(r => setTimeout(r, 60)), out = [];
      for (const items of [10, 200]) {
        await window.logiGo('me'); S.update(d => { d.gear = Array.from({ length: items }, (_, i) => ({ id: 'g' + i, name: 'Item ' + i, updatedAt: 1 })); }); await tick();
        let n = 0; for (const b of S.db.bookings) { const gear = b.gear; Object.defineProperty(b, 'gear', { configurable: true, enumerable: true, get() { n++; return gear; } }); }
        await window.logiGo('gear'); await tick(); out.push([document.querySelectorAll('#page .gear-card').length, n]);
        S.reload();
      }
      return out;
    });
    ok(`one draw of Equipment reads the bookings as often for 10 items as for 200 (${reads.map(x => x.join(' cards: ')).join('; ')})`, reads[0][0] === 10 && reads[1][0] === 200 && reads[0][1] === reads[1][1] && reads[0][1] > 0, reads);
    await page.context().close();
  }

  // --- 3. the calendar feed's lines ---
  {
    const page = await open();
    const r = await page.evaluate(async () => {
      const { icsFold } = await import('/js/util.js'), te = new TextEncoder(), bad = [];
      const encoded = line => { const out = []; let cur = '', bytes = 0; for (const ch of line) { const n = te.encode(ch).length; if (bytes + n > 74) { out.push(cur); cur = ' '; bytes = 1; } cur += ch; bytes += n; } out.push(cur); return out.join('\r\n'); };
      const parts = ['a', 'b', ' ', ',', 'é', '\u07ff', '\u0800', '漢', '\uffff', '👍', '\ud83d', '\udc4d', '👨‍👩‍👧', 'Z'.repeat(9)]; let seed = 7, folded = 0; const R = k => (seed = (seed * 48271) % 2147483647) % k;
      for (let i = 0; i < 20000; i++) { let s = ''; for (let j = R(90); j > 0; j--) s += parts[R(parts.length)]; const a = icsFold(s); if (a !== encoded(s)) bad.push(s); if (a !== s) folded++; }
      for (const s of ['', '漢'.repeat(24), '漢'.repeat(25), 'a'.repeat(74), 'a'.repeat(75)]) if (icsFold(s) !== encoded(s)) bad.push(s);
      return { bad: bad.length, first: bad[0], folded };
    });
    ok(`20,000 made-up lines are folded as before, each at a whole character (${r.folded} of them folded)`, r.bad === 0 && r.folded > 5000, r.bad ? r : '');
    await page.context().close();
  }

  // --- 4. the pipeline ---
  {
    const page = await open();
    const r = await page.evaluate(async () => {
      const S = await import('/js/store.js'), W = await import('/js/workflow.js'), tick = () => new Promise(r => setTimeout(r, 60)), out = {};
      const types = ['wedding', 'corporate', 'music', 'nothing known', ''], stages = W.STAGES.map(s => s[0]);
      S.update(d => { d.bookings = Array.from({ length: 24 }, (_, i) => ({ id: 'p' + i, title: 'Job ' + i, date: `2027-02-${10 + i % 9}`, type: types[i % 5], status: stages[i % stages.length], checks: {}, ...(i % 4 ? {} : { extraChecks: [{ id: 'x:' + i, stage: stages[0], text: 'One more' }] }), updatedAt: 1 })); });
      const same = () => { const cards = [...document.querySelectorAll('.pipeline .card')]; return cards.length === 24 && cards.every(c => { const b = S.db.bookings.find(x => x.title === c.querySelector('strong').textContent), p = stages.map(s => W.progress(b, s)); return c.querySelector('.pill').textContent === `${p.reduce((n, x) => n + x.done, 0)}/${p.reduce((n, x) => n + x.total, 0)}`; }); };
      const text = () => document.querySelector('.pipeline').textContent;
      W.openPipeline(() => {}); await tick(); out.open = same(); let was = text();
      S.update(d => { d.templates = { ...d.templates, wedding: { [stages[1]]: ['Only this line', 'И эта', '???'] }, updatedAt: Date.now() }; out.fresh = W.itemsFor({ type: 'wedding' }, stages[1])[0].t; }); out.template = out.fresh === 'Only this line' && same() && text() !== was; was = text();
      const b = S.byId('bookings', 'p0'); W.setCheck(b, W.itemsFor(b, stages[1])[1].id, true); out.tick = same() && text() !== was;
      return out;
    });
    ok('the pipeline counts what each booking’s own checklist holds', r.open, r);
    ok('…also after a checklist template is changed while it is open, and after a tick', r.template && r.tick, r);
    await page.context().close();
  }

  // --- 5. a long Contacts list ---
  for (const size of ['normal', 'xlarge']) {
    const page = await open();
    const r = await page.evaluate(async size => {
      const S = await import('/js/store.js'), tick = n => new Promise(r => setTimeout(r, n)), out = {};
      document.documentElement.dataset.text = size; out.size = getComputedStyle(document.documentElement).fontSize;
      const person = i => ({ id: 'c' + i, name: 'Person ' + String(i).padStart(3, '0'), role: 'Camera operator', phone: '555 01' + i, email: `p${i}@x.example`, notes: 'A note that takes a few words. '.repeat(i % 5), updatedAt: 1 });
      S.update(d => { d.crew = Array.from({ length: 200 }, (_, i) => person(i)); }); await window.logiGo('crew'); await tick(60);
      const skipped = id => !document.querySelector(`#page [data-id="${id}"] .card-row`).checkVisibility({ contentVisibilityAuto: true });
      out.short = skipped('c199');
      S.update(d => { d.crew = Array.from({ length: 600 }, (_, i) => person(i)); }); await tick(120);
      out.cards = document.querySelectorAll('#page .crew-card').length; out.long = skipped('c599'); out.first = skipped('c0');
      await window.logiGo('me'); await (await import('/js/search.js')).openRecord('crew', 'c599'); await tick(400);
      const el = document.querySelector('#page [data-id="c599"]'), b = el.getBoundingClientRect();
      out.seen = b.top >= 0 && b.bottom <= innerHeight; out.focus = document.activeElement === el; out.drawn = !skipped('c599'); out.at = [Math.round(b.top), Math.round(b.bottom), innerHeight];
      window.scrollTo(0, 0); await tick(200); const mid = document.querySelector('#page [data-id="c300"]'); mid.scrollIntoView({ block: 'center' }); await tick(200); const m = mid.getBoundingClientRect(); out.middle = m.top >= 0 && m.bottom <= innerHeight;
      // a change made while the list is scrolled down (an edit, a sync) draws the page again: the same people stay where they were
      const at = () => { const c = [...document.querySelectorAll('#page .crew-card')].find(e => e.getBoundingClientRect().bottom > 120); return [c.dataset.id, Math.round(c.getBoundingClientRect().top)]; };
      const was = at(); S.update(d => { d.crew.find(c => c.id === 'c590').notes = 'Changed'; }); await tick(300); const is = at(); out.stays = was[0] === is[0] && Math.abs(was[1] - is[1]) <= 2; out.where = [was, is];
      return out;
    }, size);
    ok(`600 contacts, text ${size} (${r.size}): only the cards near the screen are laid out; a list of 200 is laid out whole`, r.cards === 600 && r.long && !r.first && !r.short, r);
    ok('…the search opens the last one in sight, drawn and with the focus, and one in the middle is reached too', r.seen && r.focus && r.drawn && r.middle, r);
    ok('…a change made while it is scrolled down leaves the same people in sight', r.stays, r.where);
    await page.context().close();
  }

  // --- 6. Settings, left again and again ---
  {
    const page = await open(), cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable'); await cdp.send('HeapProfiler.enable');
    const visit = () => page.evaluate(async () => { const w = n => new Promise(r => setTimeout(r, n)); await window.logiGo('settings'); await w(80); await window.logiGo('me'); await w(80); });
    const held = async () => { for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage'); const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value])); return [m.Nodes, m.JSEventListeners]; };
    await visit(); await visit(); const a = await held(); for (let i = 0; i < 10; i++) await visit(); const b = await held();
    ok('ten visits to Settings leave none of its pages behind', b[0] - a[0] < 500 && b[1] - a[1] < 50, `${b[0] - a[0]} nodes and ${b[1] - a[1]} listeners more`);
    const r = await page.evaluate(async () => {
      const S = await import('/js/store.js'), w = n => new Promise(r => setTimeout(r, n)), out = {}; await window.logiGo('settings'); await w(80);
      const line = () => document.querySelector('.health-line').textContent, slot = () => document.querySelector('.restore-slot'); out.before = line();
      localStorage.setItem('logi-backup-export', String(Date.now() - 1000)); S.cloud.adapter = { id: 'x', label: 'Test storage', readExtra: async () => null }; S.redraw(); await w(80);
      out.after = line(); out.restore = !slot().hidden && slot().children.length === 1; S.cloud.adapter = null; return out;
    });
    ok('…and while it is open the backup line and the Restore button follow a change', r.before !== r.after && r.restore, r);
    await page.context().close();
  }

  // --- 7. the copies in a linked storage ---
  {
    const page = await open();
    const r = await page.evaluate(async () => {
      const S = await import('/js/store.js'), out = {}, files = {}; let writes = 0;
      const dir = await navigator.storage.getDirectory(), handle = await dir.getFileHandle('vdex-production-db.json', { create: true }), inFile = async () => (await handle.getFile()).text();
      const flat = t => t === JSON.stringify(JSON.parse(t)) && !t.includes('\n');
      S.update(d => { d.bookings = [{ id: 'k1', title: 'Job', notes: 'two\nlines, "quoted" é 漢 👍', date: '2027-01-02', status: 'Confirmed', gear: [], crew: [], updatedAt: 1 }]; });
      // a database file made here starts as compact text
      window.showSaveFilePicker = async () => handle; await S.createCloudFile(); let t = await inFile(); out.made = flat(t) && JSON.parse(t).bookings[0].id === 'k1'; await S.unlinkCloud();
      // the database and the day's backups
      localStorage.removeItem('logi-backup-cloud');
      S.cloud.adapter = { id: 'x', label: 'Test', ready: async () => true, read: async () => (files.db ? JSON.parse(files.db) : null), write: async x => { writes++; files.db = x; }, writeExtra: async (n, x) => { files[n] = x; }, readExtra: async () => null };
      await S.sync(); const names = Object.keys(files); out.names = names.length;
      out.flat = names.length === 3 && names.every(n => flat(files[n])); out.sameData = names.every(n => files[n] === JSON.stringify(JSON.parse(S.exportJSON())));
      // an older Vdex's copy: the same, indented
      files.db = S.exportJSON(); out.indented = files.db.includes('\n  "bookings"'); const n = writes; await S.sync(); await S.sync({ quiet: true }); out.quiet = writes === n && S.cloud.status === 'synced';
      S.updatePersonal(d => { d.bookings[0].title = 'Job, changed'; d.bookings[0].updatedAt = Date.now(); }); await S.sync(); out.next = writes === n + 1 && flat(files.db) && JSON.parse(files.db).bookings[0].title === 'Job, changed';
      S.cloud.adapter = null; return out;
    });
    ok('the copy in a linked storage, its dated backups and a new database file are compact text', r.made && r.flat && r.names === 3, r);
    ok('…that says just what the backup file saved by hand says, which stays indented', r.sameData && r.indented, r);
    ok('…an indented copy from an older Vdex is not written again until something changes', r.quiet && r.next, r);
    await page.context().close();
  }

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec 305 crashed — ' + e.stack); process.exit(1); });
