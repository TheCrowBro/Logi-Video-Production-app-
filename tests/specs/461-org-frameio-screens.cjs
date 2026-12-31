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
const DAY = 86400e3, J = JSON.stringify;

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
  if (more && more.role) await B.rolesReady(a);   // (a role is given only then)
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
    await sheet(a).getByRole('button', { name: 'Save', exact: true }).focus(); await a.page.keyboard.press('Enter'); await shut(a);
    s = await until(() => a.page.evaluate(() => document.activeElement.matches('[data-frameio-edit]')), 4000);
    ok('saved by keyboard, the focus is on the booking\'s Frame.io button again', s === true, await a.page.evaluate(() => document.activeElement.outerHTML.slice(0, 120)));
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

    /* ---- the same link changed on two devices, one with its sheet open ---- */
    const met = d => d.page.evaluate(() => O.team.conflicts().flatMap(c => c.fields.map(f => [c.rid, f.path.join('.'), f.theirs && f.theirs.label || f.theirs])));
    const edit = d => d.page.evaluate(() => O.settle()).then(() => open(d)).then(() => d.page.click('[data-frameio-edit]')).then(() => d.page.waitForSelector('.sheet input[type=url]'));
    const link0 = await b.page.evaluate(() => O.store.byId('bookings', 'b1').frameio);
    const links = (d, l) => d.page.evaluate(async l => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'b1'), frameio: l }); await O.settle(); }, l);
    await edit(b);
    await links(a, [{ ...link0[0], url: 'https://f.io/THEIRS' }, link0[1]]); await pull(b);
    await sheet(b).locator('input[type=url]').nth(0).fill('https://f.io/MINE'); await tap(b, 'Save'); await shut(b); await b.page.evaluate(() => O.settle());
    let m = await until(async () => { const v = await met(b); return v.length ? v : null; }, 5000) || await met(b);
    ok('a link someone else changed while the sheet was open: mine stands, and theirs is noted under Changes that met', J(m) === J([['booking:b1', `frameio.${link0[0].id}.url`, 'https://f.io/THEIRS']]) && await b.page.evaluate(() => O.store.byId('bookings', 'b1').frameio[0].url) === 'https://f.io/MINE', m);
    await b.page.evaluate(async () => { const c = O.team.conflicts()[0]; if (c) await O.team.useTheirs(c.rid, c.fields[0].path, { theirs: c.fields[0].theirs }); await O.settle(); });
    ok('…and Use theirs puts it back', await b.page.evaluate(() => O.store.byId('bookings', 'b1').frameio[0].url === 'https://f.io/THEIRS' && !O.team.conflicts().length));
    await pull(a); await edit(b);
    await links(a, [{ ...link0[0], url: 'https://f.io/THEIRS' }, { ...link0[1], label: 'Renamed there' }]); await pull(b);
    await tap(b, 'Remove link 2'); await tap(b, 'Save'); await shut(b); await b.page.evaluate(() => O.settle());
    m = await until(async () => { const v = await met(b); return v.length ? v : null; }, 5000) || await met(b);
    ok('…so is one taken out here that someone else had just renamed', J(m) === J([['booking:b1', `frameio.${link0[1].id}`, 'Renamed there']]) && await b.page.evaluate(() => O.store.byId('bookings', 'b1').frameio.length) === 1, m);
    await b.page.evaluate(async () => { const c = O.team.conflicts()[0]; if (c) await O.team.keepMine(c.rid, c.fields[0].path, { theirs: c.fields[0].theirs }); });

    /* ---- the booking's own form open while the booking changes elsewhere ---- */
    const form = async d => { await open(d); await d.page.evaluate(() => [...document.querySelectorAll('#page .bk-detail button')].find(v => v.textContent.trim() === 'Edit').click()); await d.page.waitForSelector('.sheet form [data-key="notes"]'); };
    await b.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'b1'), deliverables: [{ id: 'dl1', name: 'Film' }] }); await O.settle(); }); await pull(a);
    await form(b);
    await a.page.evaluate(async () => { const x = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...x, client: 'Harbour Ltd', frameio: [{ ...x.frameio[0], label: 'Third cut' }, { id: 'l2', label: 'Added', url: 'https://f.io/added' }], deliverables: [...x.deliverables, { id: 'dl2', name: 'Trailer' }] }); await O.settle(); });
    await pull(b);
    ok('(the change is on the device before its form is saved)', await b.page.evaluate(() => O.store.byId('bookings', 'b1').frameio.length) === 2);
    await b.page.locator('.sheet form [data-key="notes"]').fill('Bring lights and flags'); await sheet(b).getByRole('button', { name: 'Save', exact: true }).click(); await shut(b);
    await b.page.evaluate(() => O.settle()); await pull(a);
    const held = d => d.page.evaluate(() => { const x = O.store.byId('bookings', 'b1'); return [x.notes, x.client, x.frameio.map(r => r.label).join(), x.deliverables.map(r => r.name).join(), (x.crew || []).join()]; });
    let hs = [await held(a), await held(b)];
    ok('the booking\'s form saved after links, a deliverable and the client changed elsewhere: all of it stands on both devices', hs.every(v => J(v) === J(['Bring lights and flags', 'Harbour Ltd', 'Third cut,Added', 'Film,Trailer', 'c1'])), hs);
    ok('…with nothing to settle and nothing unsaved', await b.page.evaluate(() => O.team.conflicts().length + O.team.notSaved().length) === 0, await met(b));
    await form(b);
    await a.page.evaluate(async () => { const x = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...x, notes: 'Theirs', frameio: x.frameio.slice(0, 1) }); await O.settle(); }); await pull(b);
    await b.page.locator('.sheet form [data-key="notes"]').fill('Bring lights'); await sheet(b).getByRole('button', { name: 'Save', exact: true }).click(); await shut(b);
    await b.page.evaluate(() => O.settle()); await pull(a); hs = [await held(a), await held(b)];
    m = await until(async () => { const v = await met(b); return v.length ? v : null; }, 5000) || await met(b);
    ok('…a link taken out elsewhere stays out, and a box both changed keeps mine with theirs noted', hs.every(v => v[0] === 'Bring lights' && v[2] === 'Third cut') && J(m) === J([['booking:b1', 'notes', 'Theirs']]), [hs, m]);
    await b.page.evaluate(async () => { const c = O.team.conflicts()[0]; if (c) await O.team.keepMine(c.rid, c.fields[0].path, { theirs: c.fields[0].theirs }); });
    await links(a, [{ ...link0[0], url: 'https://f.io/CUT-SECRET' }, link0[1]]); await pull(b);   // (as they were before)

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

    // An admin's device on an older Vdex puts the share again without the field (its list of fields had no such name).
    const oldPut = await a.page.evaluate(async fm => {
      const x = O.team._, S = await import('./js/org/shares.js'), m = x.state.members[fm], devices = Object.fromEntries(Object.entries(m.devices).map(([did, d]) => [did, d.dh]));
      const { frameio, ...older } = O.store.byId('bookings', 'b1'), content = S.shareOf(older, { mid: fm, team: 'T' });
      const item = await S.seal({ tid: x.tid, me: x.me, mid: fm, devices, content, blind: x.ring.bookings.blind, bid: 'b1', at: Date.now() });
      await x.req('shares', { body: { put: [item], del: [] }, quiet: true }); return !!frameio && !('frameio' in content);
    }, fred);
    await pull(f);
    const after = await f.page.evaluate(() => { const x = O.team.shared()[0]; return [x.team, (x.frameio || []).map(r => r.label).join()]; });
    ok('a share put again by an older Vdex, which says nothing of links, leaves the freelancer\'s device the ones it had', oldPut && J(after) === J(['T', 'Second cut,Late cut']), [oldPut, after]);
    await a.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'b1'), frameio: [] }); await O.settle(); });
    const none = await until(async () => { await pull(a); await pull(f); return f.page.evaluate(() => { const x = O.team.shared()[0]; return Array.isArray(x.frameio) && !x.frameio.length; }); }, 20000);
    ok('…and a list emptied by a newer one empties it there', none);
    await links(a, [{ ...link0[0], url: 'https://f.io/CUT-SECRET' }, link0[1]]); await pull(g); await open(a);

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
    // The team read-only while a sheet is open: Enterprise is not what is lacking, and the sheet does not say so.
    await edit(b); await sheet(b).locator('.org-frameio-row input[type=text]').nth(0).fill('Shut');
    const toasts = d => d.page.evaluate(() => { window.__toasts = []; new MutationObserver(l => l.forEach(r => r.addedNodes.forEach(n => window.__toasts.push(n.textContent)))).observe(document.body, { childList: true, subtree: true }); });
    await toasts(b);
    const stop = await b.page.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), say = () => [...document.querySelectorAll('.sheet .org-say')].pop().textContent, save = async () => { [...document.querySelectorAll('.sheet button')].filter(b => b.textContent === 'Save').pop().click(); await wait(200); return say(); };
      const x = O.team._, bill = x.billing, can = O.team.can, F = await import('./js/org/frameio-ui.js'), out = {};
      x.billing = { ...bill, state: 'readonly' }; out.ro = await save(); out.roTop = F.editSheet(O.team, 'b1') === null; x.billing = bill;
      O.team.can = w => (w === 'bookings' ? false : can.call(O.team, w)); out.page = await save(); out.pageTop = F.editSheet(O.team, 'b1') === null; O.team.can = can;
      x.billing = { ...bill, ent: false, entGrace: 0 }; out.ent = await save(); out.entTop = F.editSheet(O.team, 'b1') === null; x.billing = bill;
      out.label = O.store.byId('bookings', 'b1').frameio[0].label; out.toasts = window.__toasts.join(' | '); return out;
    });
    ok('a sheet open as the team became read-only says that on Save, not that it needs Enterprise', !/Enterprise/.test(stop.ro) && /read-only/.test(stop.toasts), stop);
    ok('…one whose person lost Bookings says they can no longer change the booking', /You can no longer change this booking/.test(stop.page), stop);
    ok('…and only without Enterprise that it needs it; nothing was saved', /needs Enterprise/.test(stop.ent) && stop.label === 'Second cut', stop);
    ok('…opening the sheet says the same in each case, never nothing', stop.roTop && stop.pageTop && stop.entTop && /You can no longer change this booking/.test(stop.toasts) && /needs Enterprise/.test(stop.toasts), stop);
    await tap(b, 'Cancel'); await shut(b);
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
