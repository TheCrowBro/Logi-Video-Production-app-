// Vdex for Organisations, a person's calendar feed on their device (B4c, idea 17; docs/organisations-design.md §15.16):
// the Team page's "My calendar feed" card is off until the person turns it on after a warning they tick; their device
// writes only their own work (bookings with their crew card or their address on a hire row, a freelancer's shared
// bookings, their holds), with only the fields they tick ("Booked" and the times by default); the private address it
// shows is served by the team's server; Renew stops the old address and Off deletes the feed. Real routes, real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const say = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); const p = s && s.querySelector('.org-say'); return p ? p.textContent : ''; });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });

    /* ---- what a feed says (the device's own work, with the chosen fields) ---- */
    const a = await B.device(browser), b = await B.device(browser);
    const unit = await a.page.evaluate(async () => {
      const m = await import('./js/org/feed.js');
      const db = { crew: [{ id: 'c1', name: 'Bea', email: 'bea@x.test' }, { id: 'c2', name: 'Cy', email: 'cy@x.test' }], venues: [{ id: 'v1', name: 'Hall', address: '1 Long Road\nTown' }],
        bookings: [{ id: 'b1', title: 'Secret launch', client: 'Acme', date: '2031-05-02', start: '09:00', end: '17:00', crew: ['c1'], crewCall: { c1: '07:30' }, venueId: 'v1', notes: 'Back door', status: 'Confirmed' },
          { id: 'b2', title: 'Not hers', date: '2031-05-03', crew: ['c2'], status: 'Confirmed' },
          { id: 'b3', title: 'Hired day', date: '2031-05-04', endDate: '2031-05-05', hires: [{ id: 'h1', name: 'Bea', email: 'BEA@x.test' }], crewCall: { h1: '06:00' }, status: 'Enquiry' }],
        availability: [{ id: 'm_bea', days: [{ id: 'd1', from: '2031-06-01', to: '2031-06-03', busy: true, part: '' }, { id: 'd2', from: '2031-06-09', to: '2031-06-09', busy: false }] }, { id: 'm_cy', days: [{ id: 'd3', from: '2031-07-01', to: '2031-07-01', busy: true }] }] };
      const me = { mid: 'm_bea', name: 'Bea', email: 'bea@x.test' };
      const items = m.itemsOf(db, me), holds = m.holdsOf(db, 'm_bea');
      const plain = m.icsOf({ items, holds }, m.blankFields(), { today: '2031-01-01' });
      const all = m.icsOf({ items, holds }, { title: true, place: true, call: true, notes: true, holds: true }, { today: '2031-01-01' });
      const none = m.itemsOf({}, me), noAvail = m.holdsOf({ bookings: [] }, 'm_bea');
      const shared = m.itemsOf({}, { mid: 'm_f', name: 'Fay' }, { shared: [{ id: 's1', title: 'Shared job', date: '2031-08-01', crew: [{ name: 'Fay', call: '08:15' }], venue: { name: 'Pier' } }] });
      const big = m.icsOf({ items: Array.from({ length: 3000 }, (_, i) => ({ uid: 'u' + i + '@vdex.app', day: '2031-09-01', end: '2031-09-01', start: '', finish: '', title: 'x'.repeat(200) })) }, { title: true }, { today: '2031-01-01' });
      return { ids: items.map(i => i.uid), holds: holds.length, plain, all, none: none.length, noAvail: noAvail.length, shared, bigN: (big.match(/BEGIN:VEVENT/g) || []).length, bigBytes: new TextEncoder().encode(big).length, bigEnds: big.endsWith('END:VCALENDAR\r\n'), FEED: (await import('./js/org/proto.js')).FEED };
    });
    ok('only their own work: the booking with their crew card and the one hiring their address, not another\'s', unit.ids.length === 2 && unit.ids.some(u => /b1/.test(u)) && unit.ids.some(u => /b3/.test(u)) && !unit.ids.some(u => /b2/.test(u)), unit.ids);
    ok('by default an event says just "Booked" with its times: no title, client, place, call or notes, and no holds', /SUMMARY:Booked/.test(unit.plain) && !/Secret|Acme|Hall|Long Road|07:30|Back door|Not available/.test(unit.plain) && /DTSTART:2031050\dT/.test(unit.plain) && /DTSTART;VALUE=DATE:20310504/.test(unit.plain) && /DTEND;VALUE=DATE:20310506/.test(unit.plain), unit.plain);
    ok('each field ticked adds only itself: title, place, call time, notes, and their unavailable days (B4b\'s, where present)', /SUMMARY:Secret launch/.test(unit.all) && /LOCATION:1 Long Road\\, Town/.test(unit.all) && /Call 07:30/.test(unit.all) && /Back door/.test(unit.all) && /Call 06:00/.test(unit.all) && /SUMMARY:Not available/.test(unit.all) && /DTEND;VALUE=DATE:20310604/.test(unit.all) && unit.holds === 1 && !/Acme/.test(unit.all), unit.all);
    ok('an enquiry is tentative; nothing breaks without crew, bookings or availability (another track\'s absent fields)', /STATUS:TENTATIVE/.test(unit.all) && unit.none === 0 && unit.noAvail === 0);
    ok('a freelancer\'s feed is the bookings shared with them, with their own call time', unit.shared.length === 1 && unit.shared[0].call === '08:15' && unit.shared[0].place === 'Pier', unit.shared);
    ok('a feed stays within its size and number of events, and is still a whole calendar', unit.bigBytes <= unit.FEED.bytes && unit.bigN <= unit.FEED.events && unit.bigN > 100 && unit.bigEnds, [unit.bigBytes, unit.bigN]);

    /* ---- the card ---- */
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.feedd@example.com');
    await B.joinTeam(org, a, b, 'bea.feedd@example.com', ['bookings', 'crew']);
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.crew.push({ id: 'cb', name: 'Bea', email: 'bea.feedd@example.com', updatedAt: T0 }); d.bookings.push({ id: 'fb1', title: 'Moonbase shoot', date: '2031-03-02', start: '09:00', end: '18:00', crew: ['cb'], crewCall: { cb: '07:45' }, address: 'Dock 9', status: 'Confirmed', updatedAt: T0 }, { id: 'fb2', title: 'Ada only', date: '2031-03-03', crew: [], status: 'Confirmed', updatedAt: T0 }); }); await O.settle(); });
    await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); return !!O.store.byId('bookings', 'fb1'); }), 15000);
    await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const offText = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-feed'); const btn = c && c.querySelector('[data-feed-on]'); return btn && !btn.disabled ? c.innerText : null; }), 10000);
    ok('the Team page has "My calendar feed", off, with Turn on', !!offText && /My calendar feed/.test(offText) && /Off\./.test(offText), offText);
    await b.page.click('[data-feed-on]'); await b.page.waitForSelector('#org-feed-sure');
    const warn = await b.page.evaluate(() => document.querySelector('.org-feed-warn').textContent);
    ok('turning on warns that the feed is plain text the server and the calendar app can read', /plain text/.test(warn) && /server/.test(warn) && /Anyone who has the address/.test(warn), warn);
    const ticks = await b.page.evaluate(() => [...document.querySelectorAll('.org-feed-fields input[type=checkbox]')].map(i => i.checked + ':' + !!document.querySelector(`label[for="${i.id}"]`)));
    ok('every field is a labelled choice, none ticked to start', ticks.length === 5 && ticks.every(t => t === 'false:true'), ticks);
    await tap(b, 'Turn on');
    ok('…and it is not turned on until they tick that they understand', /Tick that you understand/.test(await until(() => say(b), 3000)));
    await b.page.check('#org-feed-sure'); await tap(b, 'Turn on');
    const addr = await until(() => b.page.evaluate(() => { const i = document.querySelector('[data-feed-addr]'); return i ? i.value : null; }), 10000);
    const tid = await b.page.evaluate(() => O.team.tid);
    const m = /\/org\/cal\/([^/]+)\/([A-Za-z0-9_-]{43})$/.exec(addr || '');
    ok('on: the card shows the private address (https, with a long random secret) and a webcal Subscribe link', !!m && m[1] === tid && /^https:/.test(addr) && await b.page.evaluate(() => /^webcal:/.test(document.querySelector('[data-feed-sub]').href)), addr);
    const k = m ? m[2] : '', fetchFeed = async (key = k) => { const r = await org.fetch('/org/cal/' + tid + '/' + key, { raw: true, ip: '10.90.0.' + (1 + Math.floor(Math.random() * 200)) }); return { status: r.status, text: String(r.body || '') }; };
    let f = await fetchFeed();
    const text = f.text;
    ok('the address serves their own booking as "Booked" with its times, nothing else (not even the team\'s name)', f.status === 200 && /SUMMARY:Booked/.test(text) && !/Moonbase|Dock 9|07:45|Ada only|TEAM-SECRET/.test(text) && (text.match(/BEGIN:VEVENT/g) || []).length === 1, J(f));
    const keptK = await b.page.evaluate(id => JSON.parse(localStorage.getItem('vdex-org-feed:' + id)).k, tid);
    ok('the secret is kept on this device (the server keeps only its hash)', keptK === k);

    await b.page.click('[data-feed-change]'); await b.page.waitForSelector('#org-feed-f-title');
    await b.page.check('#org-feed-f-title'); await b.page.check('#org-feed-f-place'); await tap(b, 'Save');
    f = await until(async () => { const x = await fetchFeed(); return /Moonbase/.test(x.text) ? x : null; }, 8000);
    const t2 = f ? f.text : '';
    ok('ticking the title and place writes them, and only them', /SUMMARY:Moonbase shoot/.test(t2) && /LOCATION:Dock 9/.test(t2) && !/07:45/.test(t2), t2);
    ok('the address does not change when what it shows does', await b.page.evaluate(() => document.querySelector('[data-feed-addr]').value) === addr);

    const again = await b.page.evaluate(async () => { const m = await import('./js/org/feed.js'); const same = await m.put(O.team); O.store.update(d => { const x = d.bookings.find(z => z.id === 'fb1'); x.title = 'Moonbase shoot 2'; x.updatedAt = Date.now(); }); await O.settle(); const changed = await m.put(O.team); return [same, changed]; });
    ok('the device writes the feed again only when what it says changes', again[0] === false && again[1] === true, again);
    const watched = await b.page.evaluate(() => (typeof localStorage.getItem('vdex-org-feed:' + O.team.tid) === 'string'));
    ok('…and keeps it, for the shell to update while the team is open', watched);

    await b.page.click('[data-feed-renew]'); await b.page.waitForSelector('.sheet .btn.primary'); await tap(b, 'Renew');
    const addr2 = await until(() => b.page.evaluate(a0 => { const i = document.querySelector('[data-feed-addr]'); return i && i.value !== a0 ? i.value : null; }, addr), 10000);
    const oldF = await fetchFeed(), newF = await fetchFeed(addr2 ? addr2.split('/').pop() : '');
    ok('Renew: a new address, and the old one stops at once', !!addr2 && oldF.status === 404 && newF.status === 200 && /Moonbase shoot 2/.test(newF.text), J([oldF.status, newF.status]));
    await b.page.click('[data-feed-off]');
    await until(() => b.page.evaluate(() => !!document.querySelector('.org-feed [data-feed-on]')), 8000);
    const gone = await fetchFeed(addr2.split('/').pop()), left = await b.page.evaluate(id => localStorage.getItem('vdex-org-feed:' + id), tid);
    ok('Turn off deletes it: the address answers not-found and this device forgets the secret', gone.status === 404 && left === null, J([gone.status, left]));
    const count = (await org.peek({ team: tid })).count.feeds;
    ok('…and the server keeps nothing of it', !count, count);
  } catch (e) { ok('ran without crashing: ' + (e && e.stack || e), false); }
  finally { await browser.close().catch(() => {}); if (org) await org.stop(); }
})();
