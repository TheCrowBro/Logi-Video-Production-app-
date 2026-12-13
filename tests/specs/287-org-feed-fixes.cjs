// Vdex for Organisations, a person's calendar feed after review (B4c, idea 17; docs/organisations-design.md §15.16):
// its times are the booking's own wall-clock times whatever zone the writing device is in; a freelancer's or guest's
// feed holds only the shared bookings they are on the crew of; the feed is kept up to date from the moment it is turned
// on; "What it shows…" never renews an address silently; and every device of the person writes the same fields.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    /* ---- what a feed says, written in two time zones ---- */
    const unitIn = async timezoneId => {
      const ctx = await browser.newContext({ timezoneId }), page = await ctx.newPage();
      await page.goto(URL + 'js/org/proto.js');   // (an address of the app's own, for import())
      const r = await page.evaluate(async () => {
        const m = await import('/js/org/feed.js');
        const items = [{ uid: 'u1@vdex.app', day: '2031-05-02', end: '2031-05-02', start: '09:00', finish: '17:30', title: 'Shoot' }];
        const text = m.icsOf({ items }, m.blankFields(), { today: '2031-01-01', now: new Date(Date.UTC(2031, 0, 1)) });
        const shared = [{ id: 's1', title: 'On it', date: '2031-08-01', crew: [{ name: 'Fay', role: 'Sound', call: '08:15' }] }, { id: 's2', title: 'For information', date: '2031-08-02', crew: [{ name: 'Gil', role: 'Camera' }] }, { id: 's3', title: 'No crew', date: '2031-08-03' }];
        const mine = m.itemsOf({}, { mid: 'm_f', name: 'fay ' }, { shared }).map(i => i.uid);
        return { text, mine };
      });
      await ctx.close();
      return r;
    };
    const ln = await unitIn('Europe/London'), tk = await unitIn('Asia/Tokyo');
    const times = t => (t.match(/^DT(START|END)[:;].*$/gm) || []).join(' ');
    ok('a timed event is written at its own wall-clock times, floating (no Z), as the app shows them', /DTSTART:20310502T090000\r?$/m.test(ln.text) && /DTEND:20310502T173000\r?$/m.test(ln.text), times(ln.text));
    ok('…the same from a device in another time zone', times(ln.text) === times(tk.text), [times(ln.text), times(tk.text)]);
    ok('a freelancer\'s feed holds only the shared bookings they are on the crew of, not those shared for information', ln.mine.length === 1 && /s1/.test(ln.mine[0]), ln.mine);

    /* ---- a real device: kept up to date from turning on; one choice of fields for all their devices; no silent renew ---- */
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.feedfix@example.com');
    await B.joinTeam(org, a, b, 'bea.feedfix@example.com', ['bookings', 'crew']);
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.crew.push({ id: 'cb', name: 'Bea', email: 'bea.feedfix@example.com', updatedAt: T0 }); d.bookings.push({ id: 'fb1', title: 'Moonbase shoot', date: '2031-03-02', start: '09:00', end: '18:00', crew: ['cb'], status: 'Confirmed', updatedAt: T0 }); }); await O.settle(); });
    await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); return !!O.store.byId('bookings', 'fb1'); }), 15000);
    await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    await until(() => b.page.evaluate(() => { const x = document.querySelector('.org-feed [data-feed-on]'); return x && !x.disabled; }), 10000);
    await b.page.click('[data-feed-on]'); await b.page.waitForSelector('#org-feed-sure');
    await b.page.check('#org-feed-f-title'); await b.page.check('#org-feed-sure'); await tap(b, 'Turn on');
    const addr = await until(() => b.page.evaluate(() => { const i = document.querySelector('[data-feed-addr]'); return i ? i.value : null; }), 10000);
    const tid = await b.page.evaluate(() => O.team.tid), k = String(addr || '').split('/').pop();
    let ipn = 0; const fetchFeed = async (key = k) => { const r = await org.fetch('/org/cal/' + tid + '/' + key, { raw: true, ip: '10.91.0.' + (++ipn) }); return { status: r.status, text: String(r.body || '') }; };
    // the watcher, started when the feed was turned on (not only when the team is next opened)
    const watched = await until(() => b.page.evaluate(async () => (await import('./js/org/feed.js')).watching(O.team)), 5000);
    ok('turned on, the feed is kept up to date from then on: its watcher runs without the team being opened again', watched);
    await b.page.evaluate(async () => { O.store.update(d => { const x = d.bookings.find(z => z.id === 'fb1'); x.title = 'Moonbase shoot 2'; x.updatedAt = Date.now(); }); await O.settle(); await (await import('./js/org/feed.js')).put(O.team); });

    // another device of theirs with an older choice (no title) writes the feed's own choice, never its own
    const server = await b.page.evaluate(() => O.team._.req('feed').then(r => r.feed));
    ok('the feed\'s choice of fields is kept with it on the server, for every device of theirs', Array.isArray(server.fields) && server.fields.join() === 'title', server);
    const stale = await b.page.evaluate(async id => {
      const m = await import('./js/org/feed.js'), v = JSON.parse(localStorage.getItem('vdex-org-feed:' + id));
      localStorage.setItem('vdex-org-feed:' + id, JSON.stringify({ ...v, fields: m.blankFields(), hash: '' }));   // (as a device that last saw no field ticked)
      const wrote = await m.put(O.team, { force: true });
      return { wrote, fields: m.kept(id).fields };
    }, tid);
    const f2 = await fetchFeed();
    ok('a device with an older choice of fields writes the feed with the latest choice (its own is refused, and it takes the latest)', stale.wrote === true && stale.fields.title === true && /SUMMARY:Moonbase shoot 2/.test(f2.text), [stale, f2.text.slice(0, 400)]);

    // on a device without the address: no "What it shows…", only Renew; and asked anyway, nothing is renewed
    await b.page.evaluate(id => localStorage.removeItem('vdex-org-feed:' + id), tid);
    await b.page.evaluate(async () => { await window.logiGo('bookings'); await window.logiGo('team'); });
    const card = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-feed'); return c && c.querySelector('[data-feed-renew]') ? { change: !!c.querySelector('[data-feed-change]'), text: c.innerText } : null; }), 10000);
    ok('on a device that does not have the address, the card offers Renew and not "What it shows…"', !!card && !card.change, card);
    const silent = await b.page.evaluate(async () => { const m = await import('./js/org/feed.js'); return m.setup(O.team, 'change') === null; });
    await new Promise(r => setTimeout(r, 500));
    const still = await fetchFeed();
    ok('…and "change" asked there renews nothing: the subscribed address still works', silent && still.status === 200, [silent, still.status]);
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
