// Vdex for Organisations, the client page of a client share link (B5a, idea 18; docs/organisations-design.md §15.18):
// someone outside the team opens client.html#<link> in a browser with no Vdex; it asks only this site, with the link's
// proof, opens the snapshot there and shows it, the team's text as text (a title of markup stays words); a passcode link
// asks for it, a wrong one is said plainly; photos of a few picture types are shown, anything else only saved; revoked,
// it says the link has ended; framed by another page, it shows nothing; strict CSP, no referrer, noindex; both themes,
// 320px wide. Real routes, real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const fs = require('fs');
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser); a.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.client@example.com');
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.crew.push({ id: 'cc1', name: 'Bea Gaffer', role: 'Gaffer', phone: '+44 7000 111222', email: 'bea@x.test', rate: 450, updatedAt: T0 }); d.bookings.push({ id: 'cb1', title: 'Launch <img src=x onerror="window.pwned=1"><script>window.pwned=2</script>', client: 'Acme', date: '2031-05-02', start: '09:00', end: '17:00', crew: ['cc1'], crewCall: { cc1: '07:30' }, address: '9 Dock Road', status: 'Confirmed', deliverables: [{ id: 'd1', name: 'Cutdown', due: '2031-06-01', status: 'In edit' }], callSheet: { schedule: [{ id: 's1', date: '2031-05-02', time: '08:00', item: 'Setup' }] }, updatedAt: T0 }); }); await O.settle(); });
    const made = await a.page.evaluate(async png => {
      const M = await import('./js/org/clinks.js'), b = O.store.byId('bookings', 'cb1');
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
      const files = [{ fid: 'f1', name: 'still.png', type: 'image/png' }, { fid: 'f2', name: 'evil.svg', type: 'image/svg+xml' }];
      const fetch = f => Promise.resolve(f.fid === 'f1' ? new Blob([bytes], { type: 'image/png' }) : new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwned=3"/>'], { type: 'image/svg+xml' }));
      const one = await M.make(O.team, O.store.db, b, { parts: ['schedule', 'location', 'crew', 'deliverables', 'files'], files, fetch });
      const two = await M.make(O.team, O.store.db, b, { parts: ['schedule'], passcode: 'garden-42' });
      const base = location.href.replace(/[^/]*$/, '');
      return { one: M.addressOf(base, one.meta, O.team.tid), two: M.addressOf(base, two.meta, O.team.tid), cid: one.meta.cid, pbkdf: (await import('./js/org/proto.js')).CLINK.pbkdf };
    }, PNG.toString('base64'));
    const limits = await a.page.evaluate(async () => {
      const M = await import('./js/org/clinks.js'), b = O.store.byId('bookings', 'cb1'), before = (await M.list(O.team)).links.length;
      let fetched = 0; const big = [1, 2, 3, 4, 5].map(i => ({ fid: 'g' + i, name: 'take' + i + '.mov', type: 'video/quicktime', size: 22 * 1048576 }));
      const tooMany = await M.make(O.team, O.store.db, b, { parts: ['schedule', 'files'], files: big, fetch: () => { fetched++; return Promise.resolve(new Blob([new Uint8Array(10)])); } }).then(() => 'made', e => (e && e.said ? e.message : 'unsaid: ' + (e && e.message)));
      const long = { ...b, callSheet: { schedule: Array.from({ length: 300 }, (_, i) => ({ time: '09:00', item: 'é'.repeat(1000) + i })) } };
      const tooLong = await M.make(O.team, O.store.db, long, { parts: ['schedule'] }).then(() => 'made', e => (e && e.said ? e.message : 'unsaid: ' + (e && e.message)));
      return { tooMany, fetched, tooLong, made: (await M.list(O.team)).links.length - before };
    });
    ok('files over a link\'s 100 MB in all are refused on the device, saying why, before any is fetched or sent', /100 MB/.test(limits.tooMany) && limits.fetched === 0 && limits.made === 0, limits);
    ok('a snapshot too long for a link is refused on the device, saying why, before it is sent', /too long/.test(limits.tooLong) && limits.made === 0, limits);
    ok('a member makes a link: client.html with the team, the link and its key after #', /client\.html#t_[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(made.one) && /\.p$/.test(made.two), made);
    const src = fs.readFileSync(path.join(ROOT, 'js/org/client-page.js'), 'utf8'), html = fs.readFileSync(path.join(ROOT, 'client.html'), 'utf8');
    ok('the page stretches a passcode as the devices do (CLINK.pbkdf)', new RegExp('const PBKDF = ' + made.pbkdf + ';').test(src));
    ok('the page: strict CSP (scripts, styles and requests of this site only), no referrer, noindex, no install prompt', /script-src 'self'/.test(html) && /default-src 'none'/.test(html) && !/unsafe-inline/.test(html) && /name="referrer" content="no-referrer"/.test(html) && /noindex/.test(html) && !/manifest/.test(html));

    /* ---- someone with no Vdex opens it ---- */
    const ctx = await browser.newContext({ viewport: { width: 320, height: 700 } }), c = await ctx.newPage(), seen = [], errs = [];
    c.on('request', r => seen.push(r.url())); c.on('pageerror', e => errs.push(e.message));
    await c.goto(made.one);
    const text = await until(() => c.evaluate(() => { const p = document.querySelector('.paper'); return p ? p.innerText : null; }));
    ok('it opens in the browser: title, dates, schedule, location, who is on, deliverables', !!text && /Launch/.test(text) && /Setup/.test(text) && /9 Dock Road/.test(text) && /Bea Gaffer/.test(text) && /07:30/.test(text) && /Cutdown/.test(text), text);
    ok('the team\'s text stays text: no markup or script from it runs', /<script>window\.pwned=2<\/script>/.test(text) && await c.evaluate(() => !window.pwned && !document.querySelector('.paper img, .paper script')), text);
    ok('crew contacts and rates were not ticked, so are not there', !/7000|bea@x|450/.test(text));
    ok('it asked only this site, and the key never went in an address', seen.every(u => u.startsWith(URL0.replace(/\/$/, ''))) && !seen.some(u => u.includes(made.one.split('.').slice(-1)[0])) && seen.some(u => /\/org\/c\/t_/.test(u)), seen);
    ok('320px wide: nothing scrolls sideways', await c.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await c.click('.files li:first-child button');
    const img = await until(() => c.evaluate(() => { const i = document.querySelector('.file-shown img'); return i && i.complete && i.naturalWidth === 1 ? i.getAttribute('src') : null; }));
    ok('a photo is opened here and shown, from memory (blob:)', !!img && img.startsWith('blob:'), img);
    const svgBtn = await c.evaluate(() => document.querySelector('.files li:nth-child(2) button').textContent);
    const [dl] = await Promise.all([c.waitForEvent('download', { timeout: 10000 }), c.click('.files li:nth-child(2) button')]);
    ok('an SVG (or any other type) is never shown, only saved as plain bytes', svgBtn === 'Save' && dl.suggestedFilename() === 'evil.svg' && await c.evaluate(() => !window.pwned), [svgBtn, dl.suggestedFilename()]);
    const theme = async scheme => { await c.emulateMedia({ colorScheme: scheme }); return c.evaluate(() => getComputedStyle(document.body).backgroundColor + '|' + getComputedStyle(document.body).color); };
    const light = await theme('light'), dark = await theme('dark');
    ok('both themes', light !== dark && light.split('|')[0] !== light.split('|')[1], [light, dark]);
    ok('nothing went wrong on the page', errs.length === 0, errs);

    /* ---- a passcode ---- */
    const p = await ctx.newPage(); await p.goto(made.two);
    await p.waitForSelector('#pass');
    ok('a passcode link asks for it, with a label, before anything is asked of the server', await p.evaluate(() => !!document.querySelector('label[for=pass]') && document.activeElement.id === 'pass'));
    await p.fill('#pass', 'wrong-one'); await p.click('form.pass button');
    const said = await until(() => p.evaluate(() => { const s = document.querySelector('.problem'); return s ? s.textContent : null; }));
    ok('a wrong passcode is said plainly, and it asks again', /did not open/.test(said || '') && await p.evaluate(() => !!document.querySelector('#pass')), said);
    await p.fill('#pass', 'garden-42'); await p.click('form.pass button');
    ok('the right one opens it', !!await until(() => p.evaluate(() => /Setup/.test((document.querySelector('.paper') || {}).innerText || ''))));

    /* ---- revoked; framed; a link cut short ---- */
    await a.page.evaluate(async cid => (await import('./js/org/clinks.js')).revoke(O.team, cid), made.cid);
    const r = await ctx.newPage(); await r.goto(made.one);
    ok('revoked: the page says the link has ended', !!await until(() => r.evaluate(() => /has ended/.test(document.body.innerText))));
    const cut = await ctx.newPage(); await cut.goto(made.one.replace(/\.[^.]+$/, ''));
    ok('a link cut short says so', !!await until(() => cut.evaluate(() => /not complete/.test(document.body.innerText))));
    await ctx.route(URL0 + 'frame-host.html', rt => rt.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>host</title><iframe id="fr"></iframe>' }));   // (a page that frames it: the real server also says frame-ancestors 'none')
    const f = await ctx.newPage(); await f.goto(URL0 + 'frame-host.html');
    await f.evaluate(u => new Promise(res => { const i = document.getElementById('fr'); i.onload = res; i.src = u; }), made.two);
    await new Promise(res => setTimeout(res, 800));
    const fr = await f.evaluate(() => { const d = document.getElementById('fr').contentDocument; return d ? { hidden: d.documentElement.hidden, form: !!d.querySelector('#pass') } : null; });
    ok('framed by another page, it shows nothing', !!fr && fr.hidden === true && !fr.form, fr);
    await ctx.close();
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
    await browser.close();
  }
})();
