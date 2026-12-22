// Vdex for Organisations, Frame.io links on screen (B6; docs/organisations-design.md §15.22): the booking's page has
// them in its Delivery part, with the button to change them only while the team is on Enterprise (its grace included)
// and only for whoever may change the booking; each opens in a new tab that learns nothing of Vdex; after a lapse they
// can be opened, not changed; a freelancer or guest the booking is shared with sees them too. Neither Vdex nor its
// server asks Frame.io for anything, and nothing Vdex sends names a link. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const DAY = 86400e3;

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const open = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b1'); });
const at = d => d.page.evaluate(() => { const s = document.querySelector('#page section.org-frameio'); if (!s) return null; const btn = s.querySelector('[data-frameio-edit]'), ro = s.querySelector('[data-frameio-ro]');
  return { hidden: s.hidden || !s.getClientRects().length, delivery: !!s.closest('.bk-group-delivery'), links: [...s.querySelectorAll('a')].map(a => ({ text: a.textContent, href: a.getAttribute('href'), target: a.target, rel: a.rel, h: a.getBoundingClientRect().height })), btn: btn && btn.textContent, btnH: btn && btn.getBoundingClientRect().height, ro: ro && ro.textContent }; });
const sheet = d => d.page.locator('.sheet').last();
const said = d => until(() => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet .org-say')].pop(); return s && s.textContent; }), 4000);
const tap = (d, name) => sheet(d).getByRole('button', { name, exact: true }).click();
const shut = d => until(() => d.page.evaluate(() => !document.querySelector('.sheet')), 5000);
async function joinAs(org, a, d, email, pages, more) {
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    // Every request to Frame.io is noted (and answered here); every body and address sent anywhere is searched.
    const asked = [], leaked = [];
    for (const d of [a, b, f, g]) {
      await d.ctx.route(/^https?:\/\/([^/]*\.)?(frame|f)\.io(\/|$)/, r => { asked.push({ url: r.request().url(), ref: r.request().headers().referer || '' }); return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Frame</title>' }); });
      d.ctx.on('request', r => { const t = r.url() + (r.postData() || ''); if (/CUT-SECRET|SECRET-CUT/.test(t) && !/^https:\/\/([^/]*\.)?(frame|f)\.io\//.test(r.url())) leaked.push(r.url()); });
    }
    await B.startTeam(org, a, 'ada.frames@example.com');
    await B.joinTeam(org, a, b, 'bea.frames@example.com', ['bookings', 'crew']);
    const fred = await joinAs(org, a, f, 'fred.frames@example.com', [], { role: 'freelancer' });
    await joinAs(org, a, g, 'gus.frames@example.com', ['bookings'], { role: 'guest', days: 30 });
    await a.page.evaluate(async fm => {
      const T0 = Date.now();
      O.store.update(d => { d.crew.push({ id: 'c1', name: 'Fred Free', role: 'Gaffer', updatedAt: T0 }); d.bookings.push({ id: 'b1', title: 'Harbour film', date: '2030-02-01', status: 'Confirmed', crew: ['c1'], notes: 'Bring lights', updatedAt: T0 }); });
      await O.settle(); await O.team.admin.link(fm, { crew: 'c1' }); await O.settle();
    }, fred);

    /* ---- without Enterprise ---- */
    await open(a);
    let s = await until(() => at(a), 8000);
    ok('without Enterprise a booking with no links shows nothing of Frame.io', !!s && s.hidden && !s.btn && !s.links.length, s);

    /* ---- on Enterprise ---- */
    await org.hooks({ ent: true }); await pull(a);
    s = await until(async () => { const x = await at(a); return x && x.btn ? x : null; }, 8000) || await at(a);
    ok('on Enterprise the Delivery part of its page offers Add Frame.io links, as soon as the team\'s plan says so', !!s && s.btn === 'Add Frame.io links' && !s.hidden && s.delivery && !s.ro, s);
    await a.page.click('[data-frameio-edit]');
    await a.page.waitForSelector('.sheet input[type=url]');
    const names = await a.page.evaluate(() => [...document.querySelectorAll('.sheet input, .sheet .org-frameio-row button')].map(x => x.getAttribute('aria-label')));
    ok('it opens a sheet with one empty row, each box and button named', names.join('|') === 'Link 1: its Frame.io address|Link 1: its name|Remove link 1' && await a.page.evaluate(() => document.activeElement.type === 'url'), names);
    const url = i => sheet(a).locator('input[type=url]').nth(i), label = i => sheet(a).locator('.org-frameio-row input[type=text]').nth(i);
    for (const [u, why] of [['http://f.io/x', 'http'], ['https://frame.io.evil.com/x', 'a look-alike'], ['javascript:alert(1)', 'a script']]) {
      await url(0).fill(u); await tap(a, 'Save'); const t = await said(a);
      ok(`${why} is not saved, and the sheet says what an address looks like`, /Link 1 is not a Frame\.io address/.test(t || '') && await a.page.evaluate(() => !O.store.byId('bookings', 'b1').frameio), t);
      await a.page.evaluate(() => { [...document.querySelectorAll('.sheet .org-say')].pop().textContent = ''; });
    }
    await url(0).fill('  f.io/CUT-SECRET '); await label(0).fill('First cut');
    await tap(a, 'Add another link'); await url(1).fill('https://app.frame.io/reviews/SECRET-CUT?a=1');
    await tap(a, 'Save'); await shut(a);
    s = await until(async () => { const x = await at(a); return x && x.links.length === 2 ? x : null; }, 8000) || await at(a);
    ok('saved, they are links by their name (or "Frame.io review"), to the address given', !!s && s.links.map(l => l.text).join('|') === 'First cut|Frame.io review' && s.links[0].href === 'https://f.io/CUT-SECRET' && s.links[1].href === 'https://app.frame.io/reviews/SECRET-CUT?a=1', s);
    ok('…each opening in a new tab, with noopener and noreferrer, 44px high at least, as the button is', !!s && s.links.every(l => l.target === '_blank' && l.rel === 'noopener noreferrer' && l.h >= 44) && s.btnH >= 44 && s.btn === 'Change Frame.io links', s);

    /* ---- a member, and links that arrive while the sheet is open ---- */
    await a.page.evaluate(() => O.settle()); await pull(b); await open(b);
    s = await until(async () => { const x = await at(b); return x && x.btn ? x : null; }, 8000) || await at(b);
    ok('a member with Bookings sees them and may change them too', !!s && s.links.length === 2 && s.btn === 'Change Frame.io links', s);
    await b.page.click('[data-frameio-edit]'); await b.page.waitForSelector('.sheet input[type=url]');
    await a.page.evaluate(async () => { const x = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...x, frameio: [...x.frameio, { id: 'late', label: 'Late cut', url: 'https://f.io/late' }] }); await O.settle(); });
    await pull(b);
    await sheet(b).locator('.org-frameio-row input[type=text]').nth(0).fill('Second cut'); await tap(b, 'Remove link 2'); await tap(b, 'Save'); await shut(b);
    await b.page.evaluate(() => O.settle()); await pull(a);
    const both = await until(() => a.page.evaluate(() => { const l = O.store.byId('bookings', 'b1').frameio; return l.length === 2 && l[0].label === 'Second cut' && l; }), 8000);
    ok('a link another device added while the sheet was open stays; the one renamed and the one removed are as the sheet left them', !!both && both.map(r => r.label).join('|') === 'Second cut|Late cut', both || await a.page.evaluate(() => O.store.byId('bookings', 'b1').frameio));

    /* ---- at most ten ---- */
    await open(a); await a.page.waitForSelector('[data-frameio-edit]'); await a.page.click('[data-frameio-edit]'); await a.page.waitForSelector('.sheet input[type=url]');
    for (let i = 2; i < 10; i++) await tap(a, 'Add another link');
    const full = await a.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return { n: s.querySelectorAll('input[type=url]').length, off: [...s.querySelectorAll('button')].find(b => b.textContent === 'Add another link').disabled, text: s.innerText, wide: s.scrollWidth <= s.clientWidth }; });
    ok('ten links are the most: then no more can be added, and it says so; empty rows are not saved', full.n === 10 && full.off && /A booking can have 10 links/.test(full.text) && full.wide, full);
    await tap(a, 'Save'); await shut(a);
    ok('…the two with an address stay as they were', await a.page.evaluate(() => O.store.byId('bookings', 'b1').frameio.length) === 2);

    /* ---- a freelancer and a guest ---- */
    await a.page.evaluate(() => O.settle());
    const fl = await until(async () => { await pull(a); await pull(f); return f.page.evaluate(async () => { const x = O.team.shared()[0]; if (!x || !x.frameio) return null; const R = await import('./js/org/roles-ui.js'); let el = document.getElementById('sh'); if (!el) { el = document.createElement('div'); el.id = 'sh'; document.body.append(el); R.sharedCard(el, O.team); } await O.wait(() => el.querySelector('.org-frameio a')); return { links: [...el.querySelectorAll('.org-frameio a')].map(a => [a.textContent, a.getAttribute('href'), a.target, a.rel]), btn: !!el.querySelector('[data-frameio-edit]') }; }); }, 60000);
    ok('a freelancer on the booking sees its links on their Shared with you card, to open only', !!fl && JSON.stringify(fl.links) === JSON.stringify([['Second cut', 'https://f.io/CUT-SECRET', '_blank', 'noopener noreferrer'], ['Late cut', 'https://f.io/late', '_blank', 'noopener noreferrer']]) && !fl.btn, fl);
    await pull(g); await open(g);
    s = await until(async () => { const x = await at(g); return x && x.links.length ? x : null; }, 10000) || await at(g);
    ok('a guest with Bookings sees them on its page, with no button and no word about Enterprise', !!s && s.links.length === 2 && !s.btn && !s.ro, s);

    /* ---- nothing fetched, and the tab a link opens ---- */
    ok('through all of it Frame.io was asked for nothing (no preview, no icon), and nothing sent named a link', asked.length === 0 && leaked.length === 0, [asked, leaked]);
    const [tab] = await Promise.all([a.ctx.waitForEvent('page'), a.page.locator('#page .org-frameio-list a').first().click()]);
    await tab.waitForLoadState();
    const seen = await tab.evaluate(() => ({ opener: window.opener === null, ref: document.referrer, url: location.href }));
    ok('a tap opens Frame.io in a tab of its own, which is given no way back to Vdex and not told where it came from', seen.opener && seen.ref === '' && seen.url === 'https://f.io/CUT-SECRET' && asked.filter(x => /CUT-SECRET/.test(x.url)).every(x => !x.ref), [seen, asked]);
    await tab.close();

    /* ---- Enterprise ends ---- */
    await org.hooks({ ent: false, entGrace: Date.now() + 20 * DAY }); await pull(a);
    await until(() => a.page.evaluate(() => O.team.billing.ent === false), 8000);
    s = await at(a);
    ok('in the 30 days\' grace they can still be changed', !!s && s.btn === 'Change Frame.io links' && !s.ro, [s, await a.page.evaluate(() => O.team.billing)]);
    await a.page.click('[data-frameio-edit]'); await a.page.waitForSelector('.sheet input[type=url]'); await label(0).fill('Too late');
    await org.hooks({ ent: false, entEnded: Date.now() - DAY }); await pull(a);
    s = await until(async () => { const x = await at(a); return x && !x.btn ? x : null; }, 8000) || await at(a);
    ok('after it they are shown to open, not to change, and it says why', !!s && s.links.length === 2 && !s.btn && /needs Enterprise/.test(s.ro || ''), [s, await a.page.evaluate(() => O.team.billing)]);
    await tap(a, 'Save'); const late = await said(a);
    ok('…a sheet left open from before saves nothing', /needs Enterprise/.test(late || '') && await a.page.evaluate(() => O.store.byId('bookings', 'b1').frameio[0].label) === 'Second cut', late);
    await tap(a, 'Cancel'); await shut(a);
    await a.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'b1'), notes: 'Bring more lights' }); await O.settle(); }); await pull(b);
    ok('…the rest of the booking changes as ever, and its links stay', await b.page.evaluate(() => { const x = O.store.byId('bookings', 'b1'); return x.notes === 'Bring more lights' && x.frameio.length === 2; }));

    /* ---- the person's own Vdex ---- */
    const own = await a.page.evaluate(async () => { await window.vdexTeam.show('personal'); O.store.upsert('bookings', { id: 'p1', title: 'My own', date: '2030-02-01', crew: [], gear: [] }); await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('p1'); await new Promise(r => setTimeout(r, 500)); return { drawn: !!document.querySelector('#page .bk-detail'), frame: /frame\.io/i.test(document.getElementById('page').innerText) || !!document.querySelector('#page .org-frameio') }; });
    ok('the person\'s own Vdex has none of it', own.drawn && !own.frame, own);
    for (const d of [a, b, f, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
