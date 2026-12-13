// Vdex for Organisations, a person's calendar feed after review (B4c, idea 17; docs/organisations-design.md §15.16):
// its times are the booking's own wall-clock times whatever zone the writing device is in; a freelancer's or guest's
// feed holds only the shared bookings they are on the crew of; the feed is kept up to date from the moment it is turned
// on; "What it shows…" never renews an address silently; and every device of the person writes the same fields.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const URL = process.env.VDEX_URL || 'http://localhost:8123/';

(async () => {
  const browser = await chromium.launch();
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
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
  }
})();
