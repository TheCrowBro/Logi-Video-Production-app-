// Vdex for Organisations: the Team page's groups (js/pages/team.js; the owner's note of 30 December 2026). Every section
// sits in a twirl-down with others like it, the groups A to Z and the sections in each A to Z; closed until opened, and
// remembered on the device; a closed group says what waits in it and fetches nothing it does not need; a link to a section
// opens its group first; a group with nothing for this person is not there. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, SHOTS = process.env.VDEX_SHOTS || '';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const teamPage = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-group')); });
const closeAll = d => d.page.evaluate(() => localStorage.setItem('logi-team-open', '[]'));
// What a person sees: each group's name, whether it is open, what waits, and its sections.
const look = d => d.page.evaluate(() => [...document.querySelectorAll('#page .org-group')].filter(g => !g.hidden).map(g => ({ id: g.dataset.group, name: g.querySelector('.twirl-name').textContent, open: g.open, need: g.querySelector('.org-need').textContent, chip: g.querySelector('.chip-n').textContent, secs: [...g.querySelectorAll('.org-sec')].filter(s => !s.hidden).map(s => s.dataset.section), titles: g.querySelector('.org-need + .twirl-sub').textContent.split(', '), cards: [...g.querySelectorAll('.org-sec')].filter(s => !s.hidden && s.querySelector('.card')).map(s => s.querySelector('h2') && s.querySelector('h2').textContent) })));
const group = async (d, id) => (await look(d)).find(g => g.id === id) || {};
const sorted = a => JSON.stringify(a) === JSON.stringify([...a].sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' })));
const shot = async (d, name, size) => { if (!SHOTS) return; await d.page.setViewportSize(size); await d.page.waitForTimeout(900); await d.page.screenshot({ path: path.join(SHOTS, name), fullPage: true }); };

const join = async (org, a, d, who) => {
  const inv = await a.page.evaluate(w => O.team.admin.invite(w), who), s = await B.signIn(org, d, who.email, 'join'), i = s.invitations.find(x => x.mid === inv.mid);
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
};

(async () => {
  let org = null; const browser = await chromium.launch(), sized = SHOTS ? { newContext: o => browser.newContext({ ...o, deviceScaleFactor: 2, colorScheme: 'dark' }) } : browser;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(sized), b = await B.device(sized), g = await B.device(sized);
    for (const d of [a, b, g]) await closeAll(d);
    await B.startTeam(org, a, 'ada.grp@example.com');
    if (SHOTS) await a.page.evaluate(async () => { await O.team.admin.rename('Harbour Films'); await O.settle(); });
    await join(org, a, b, { email: 'bea.grp@example.com', name: 'Bea Marsh', pages: ['bookings', 'crew'] });
    for (const d of [a, b]) await pull(d);

    /* ---- closed, A to Z, and only what is needed ---- */
    await teamPage(a); await a.page.waitForTimeout(800);
    let v = await look(a);
    ok('the Team page is seven groups, all closed the first time', v.length === 7 && v.every(x => !x.open), v.map(x => [x.name, x.open]));
    ok('…A to Z', sorted(v.map(x => x.name)), v.map(x => x.name));
    ok('…and the sections of each are A to Z, by the names on its line (no email summary: none is offered here)', v.every(x => sorted(x.titles) && x.titles.length === x.secs.filter(y => y !== 'digest').length), v.map(x => x.titles));
    ok('every section of the page is in a group', await a.page.evaluate(() => [...document.querySelectorAll('#page .org-card, #page .org-chat-card')].every(c => c.closest('.org-group, .org-out-card, [data-name-offer]'))));
    const cards = await a.page.evaluate(() => [...document.querySelectorAll('#page .org-sec')].filter(s => s.childElementCount).map(s => s.dataset.section));
    ok('a closed group draws none of its sections, but for company sign-in and the staff list, whose notices come from them, and the email summary, which may not be offered', JSON.stringify(cards) === '["digest","sso","scim"]', cards);
    const loaded = await a.page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(u => /\/js\/org\/(storage|keeping|devlock-admin|avail-ui)\.js/.test(u)));
    ok('…and does not fetch them', loaded.length === 0, loaded);
    if (SHOTS) { await shot(a, 'team-groups-desktop-dark-closed.png', { width: 1280, height: 860 }); await shot(a, 'team-groups-phone-dark-closed.png', { width: 375, height: 780 }); await a.page.setViewportSize({ width: 420, height: 860 }); }

    /* ---- opened by keyboard, remembered, and the titles as the line says ---- */
    await a.page.focus('#team-g-people > summary'); await a.page.keyboard.press('Enter');
    ok('Enter opens a group, and its cards are drawn', await until(async () => { const x = await group(a, 'people'); return x.open && x.cards.length === 3; }), await group(a, 'people'));
    await a.page.evaluate(async () => { window.logiGo('bookings'); }); await teamPage(a);
    v = await look(a);
    ok('…and it is open the next time on this device, the others closed', v.filter(x => x.open).map(x => x.id).join() === 'people', v.filter(x => x.open));
    if (SHOTS) { await shot(a, 'team-groups-desktop-dark-people-open.png', { width: 1280, height: 860 }); await shot(a, 'team-groups-phone-dark-people-open.png', { width: 375, height: 780 }); await a.page.setViewportSize({ width: 420, height: 860 }); }
    await a.page.click('#team-g-people > summary');
    ok('a tap closes it, for good', await until(() => a.page.evaluate(() => localStorage.getItem('logi-team-open') === '[]')));
    await a.page.evaluate(() => { for (const x of document.querySelectorAll('.org-group > summary')) x.click(); });
    v = await until(async () => { const x = await look(a); return x.every(y => y.cards.length === y.secs.length) ? x : null; });
    ok('with all open, every section named has its card, and the cards’ own titles are A to Z', !!v && v.every(x => sorted(x.cards.map(t => String(t).replace(/^General.*/, 'General').replace(/\s*\d+$/, '')))), v ? v.map(x => x.cards) : (await look(a)).map(x => [x.secs, x.cards]));
    ok('nothing of it is wider than a phone', await (async () => { await a.page.setViewportSize({ width: 320, height: 700 }); await a.page.waitForTimeout(200); const w = await a.page.evaluate(() => [...document.querySelectorAll('.org-group')].every(x => x.getBoundingClientRect().right <= innerWidth) && document.documentElement.scrollWidth <= innerWidth); await a.page.setViewportSize({ width: 420, height: 860 }); return w; })());

    /* ---- a member's groups ---- */
    await teamPage(b); v = await look(b);
    ok('a member sees no empty group, and none of the admin’s sections', v.every(x => x.secs.length) && !v.some(x => x.secs.some(s => ['settings', 'sso', 'scim', 'activity', 'numbers', 'rates'].includes(s))) && v.find(x => x.id === 'team').secs.join() === 'leave', v.map(x => [x.id, x.secs]));

    const named = d => d.page.evaluate(async () => { for (const x of document.querySelectorAll('.org-group:not([open]) > summary')) x.click(); await new Promise(r => setTimeout(r, 2500)); return [...document.querySelectorAll('#page .org-group')].flatMap(g => { const names = g.querySelector('.org-need + .twirl-sub').textContent, seen = [...g.querySelectorAll('.org-sec')].filter(s => s.offsetHeight > 0).length; return g.hidden || names.split(', ').length === seen ? [] : [[names, seen]]; }); });
    ok('…and each section named to a member is there to see', (await named(b)).length === 0, await named(b));

    /* ---- what waits shows on the closed line ---- */
    await closeAll(a); await teamPage(a);
    await b.page.evaluate(async () => { const C = await import('./js/org/chat.js'); C.open({ room: 'g' }); });
    await b.page.locator('.org-chat-sheet textarea').fill('Van leaves at seven'); await b.page.keyboard.press('Enter');
    await b.page.evaluate(() => O.settle());
    await b.page.keyboard.press('Escape'); await until(() => b.page.evaluate(() => !document.querySelector('.org-chat-sheet')));
    await until(async () => { await pull(a); return /unread/.test((await group(a, 'chat')).need); });
    v = await group(a, 'chat');
    ok('a message not read shows on the closed Chat group', !v.open && /1 unread message/.test(v.need) && v.chip !== '', v);
    await b.page.evaluate(async () => { const A = await import('./js/org/approvals.js'); await A.ask(O.team, { what: 'timeoff', ref: 'x', want: 'x', about: 'x' }); await O.settle(); });
    v = await until(async () => { await pull(a); const x = await group(a, 'planning'); return /1 waiting for your approval/.test(x.need) ? x : null; }) || await group(a, 'planning');
    ok('a request for approval shows on the closed Planning group', !v.open && v.chip === '1', v);
    await a.page.evaluate(() => { const x = O.team._, v = { ...x.billing, state: 'late' }; Object.defineProperty(x, 'billing', { configurable: true, get: () => v, set: () => {} }); x.emit('billing', v); });
    v = await until(async () => { const x = await group(a, 'team'); return /subscription needs attention/.test(x.need) ? x : null; }) || await group(a, 'team');
    ok('a payment that failed shows on the closed Your team group', !v.open && v.chip === '1', v);
    await a.page.evaluate(() => { const x = O.team._, was = x.billing; delete x.billing; x.billing = { ...was, state: 'trial' }; x.emit('billing', x.billing); });
    // a second device of the member's, to be let in where the team is strict, is the admin's to answer
    await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); await O.settle(); });
    const b2 = await B.device(sized), s2 = await B.signIn(org, b2, 'bea.grp@example.com', 'join');
    await b2.page.evaluate(async t => { O.space.join({ tid: t.tid, mid: t.mid }).catch(e => { window.joinErr = String(e && e.code || e); }); }, { tid: s2.tid, mid: s2.mid });
    const waits = await until(async () => { await pull(a); const x = await group(a, 'devices'); return /waiting to be let in/.test(x.need) ? x : null; }, 15000);
    ok('a device waiting to be let in shows on the closed Devices group', !!waits && waits.chip === '1' && !waits.open, waits || [await group(a, 'devices'), await b2.page.evaluate(() => window.joinErr)]);
    if (SHOTS) { await shot(a, 'team-groups-phone-dark-waiting.png', { width: 375, height: 780 }); await a.page.evaluate(() => { document.documentElement.dataset.scheme = 'light'; }); await shot(a, 'team-groups-phone-light-waiting.png', { width: 375, height: 780 }); await a.page.evaluate(() => { delete document.documentElement.dataset.scheme; }); await a.page.setViewportSize({ width: 420, height: 860 }); }

    /* ---- what a card did unseen as the page opened is still done with its group closed ---- */
    await b.page.evaluate(async () => { const A = await import('./js/org/avail.js'), C = await import('./js/org/claims.js'); await O.wait(() => O.team.apprReady && O.team.budgetReady); await A.save(O.team, O.team.me.mid, [{ from: '2027-03-01', kind: 'unavailable', note: 'x' }]); await C.make(O.team, { what: 'Parking', amount: 5, date: '2027-03-01', cat: 'Travel' }); await O.settle(); });
    await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'auto' }); await O.settle(); });
    const did2 = await until(async () => { await pull(a); await pull(b); return b.page.evaluate(() => { const d = O.team.member(O.team.me.mid).devices.find(x => !x.me); return d && d.did; }); });
    await closeAll(b); await teamPage(b);
    const boxed = () => b.page.evaluate(did => { const s = O.team.db, has = l => (l || []).filter(r => r.box).map(r => did in r.box); return [has(s.availability).join(), has(s.claims).join()]; }, did2);
    ok('a member’s days and claims are sealed again for a new device of theirs as the page opens, its groups closed', !!did2 && await until(async () => (await boxed()).join() === 'true,true') && (await look(b)).every(x => !x.open), [did2, await boxed()]);

    /* ---- a link to a section opens its group ---- */
    await a.page.evaluate(async () => { (await import('./js/pages/team.js')).reveal('devices'); });
    const at = () => a.page.evaluate(() => { const s = document.querySelector('[data-section="devices"]'), r = s.getBoundingClientRect(); return { open: s.closest('details').open, top: r.top, focus: document.activeElement === s, h: innerHeight }; });
    ok('reveal() opens the group and puts the section on screen with the focus', await until(async () => { const r = await at(); return r.open && r.focus && r.top >= 0 && r.top < r.h * 0.7; }), await at());
    await closeAll(a); await a.page.evaluate(() => window.logiGo('bookings'));
    await a.page.evaluate(async () => { (await import('./js/pages/team.js')).reveal('members'); });
    ok('…from another page too', await until(() => a.page.evaluate(() => { const s = document.querySelector('[data-section="members"]'); return !!s && s.closest('details').open && document.activeElement === s && !!s.querySelector('.org-person'); })));
    await closeAll(a); await teamPage(a);
    await a.page.evaluate(async () => { (await import('./js/org/scim.js')).show(); });
    ok('a notice’s Open for the staff list opens its group and goes there', await until(() => a.page.evaluate(() => { const s = document.querySelector('[data-section="scim"]'); return s.closest('details').open && s.contains(document.activeElement); })), await a.page.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));

    /* ---- a guest ---- */
    await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'auto' }); await O.settle(); });
    if (await B.rolesReady(a)) {
      await join(org, a, g, { email: 'gus.grp@example.com', name: 'Gus', role: 'guest', pages: [], until: Date.now() + 20 * 86400e3 });
      await teamPage(g); v = await look(g);
      ok('a guest has no Money or People group, and no empty one', v.length > 0 && !v.some(x => ['money', 'people'].includes(x.id)) && v.every(x => x.secs.length), v.map(x => [x.id, x.secs]));
      ok('…and each section named to a guest is there to see', (await named(g)).length === 0, await named(g));
    } else ok('the team reads guests', false);

    /* ---- Settings, My devices ---- */
    await closeAll(b); await b.page.evaluate(() => window.logiGo('settings'));
    await b.page.evaluate(async () => { await (await import('./js/pages/settings.js')).openSettingsSection('Account'); });
    ok('(Settings has My devices)', await until(() => b.page.evaluate(() => { const x = [...document.querySelectorAll('#page button')].find(e => e.textContent === 'My devices'); if (x) x.click(); return !!x; })));
    ok('My devices in Settings goes to Devices, its group open', await until(() => b.page.evaluate(() => { const s = document.querySelector('#page [data-section="devices"]'); return !!s && s.closest('details').open && document.activeElement === s && s.getBoundingClientRect().top < innerHeight; })), await b.page.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));

    /* ---- every tick box sits to the left of its words, on their first lines (the owner's note of 1 January 2027) ---- */
    const astray = () => a.page.evaluate(() => { const all = [...document.querySelectorAll('.sheet input[type=checkbox]')], list = (all.length ? all : [...document.querySelectorAll('#page input[type=checkbox]')]).filter(i => i.getClientRects().length); return { n: list.length, off: list.filter(i => {
      const l = i.labels[0], r = i.getBoundingClientRect(), g = document.createRange(), w = l && document.createTreeWalker(l, NodeFilter.SHOW_TEXT); let t = null;
      while (w && !t && w.nextNode()) if (w.currentNode.textContent.trim()) { g.selectNodeContents(w.currentNode); t = g.getClientRects()[0]; }
      return !(t && r.width < 40 && r.right <= t.left + 1 && r.bottom > t.top && r.top < t.bottom); }).map(i => (i.labels[0] || i).textContent.trim().slice(0, 60)) }; });
    for (const width of [390, 1280]) {
      await a.page.setViewportSize({ width, height: 900 }); await teamPage(a); await a.page.evaluate(() => { for (const d of document.querySelectorAll('#page .org-group, #page .org-group details')) d.open = true; });
      await until(() => a.page.evaluate(() => !!document.querySelector('.org-arch-rules input') && !!document.querySelector('.org-send-group input')));
      let x = await astray(); ok(`Team page, ${width} px: every tick box is to the left of its line`, x.n > 10 && !x.off.length, x);
      await a.page.evaluate(async () => { O.store.update(db => { if (!db.gear.some(y => y.id === 'g-tick')) db.gear.push({ id: 'g-tick', name: 'Sennheiser MKH 416', qty: 1, updatedAt: Date.now() }); }); (await import('./js/org/labels.js')).labelSheet(O.team); });
      await a.page.waitForSelector('.sheet [data-label-pick]'); x = await astray(); ok(`…and on the Print labels sheet, ${width} px`, x.n > 1 && !x.off.length, x);
      if (SHOTS) await a.page.screenshot({ path: path.join(SHOTS, `ticks-labels-${width}.png`) });
      await a.page.locator('.sheet .btn.ghost', { hasText: 'Cancel' }).click();
      if (SHOTS) await a.page.locator('.org-arch').screenshot({ path: path.join(SHOTS, `ticks-archive-${width}.png`) });
    }

    /* ---- the memory goes with the team ---- */
    await b.page.evaluate(async () => { localStorage.setItem('logi-team-open', '["people"]'); await O.space.remove(); });
    ok('taking the team off a device takes the memory of open groups with it', await b.page.evaluate(() => localStorage.getItem('logi-team-open') === null));
    ok('no script error', [a, b, g].every(d => !d.errors.length), [a, b, g].flatMap(d => d.errors));
  } catch (e) { ok('the spec ran to its end', false, String(e && e.stack || e)); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
