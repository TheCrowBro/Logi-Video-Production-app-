// Favourites in a team (js/favs.js): a list of the team's own beside the person's, each shown with its own Vdex; the
// sections of the Team page, for those who may see them; and none of it in what the team shares,
// or left behind on leaving. (The same list on the person's other devices: spec 489.)
const { chromium } = require('playwright');
const path = require('path'), REPO = path.resolve(__dirname, '../..');
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const S = process.env.S || '/tmp', ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + JSON.stringify(extra) : ''));
(async () => {
  const org = await startOrg({ root: process.env.VDEX_ROOT || REPO, vars: B.VARS, limits: B.LIMITS, publish: true }), browser = await chromium.launch();
  try {
    const a = await B.device(browser, '4'), p = a.page; await p.setViewportSize({ width: 1280, height: 860 }); await p.emulateMedia({ colorScheme: 'dark' }); await B.startTeam(org, a, 'fav.admin@example.com');
    // as the app itself starts in a team, with its shell (js/org/shell.js); the spec's own tools again after it
    const again = async q => { await q.reload(); await q.waitForFunction(() => window.vdexTeam && window.vdexTeam.team && window.logiShell && window.logiShell.tabs().some(t => t.id === 'team'), null, { timeout: 30000 }); await q.evaluate(async () => { const O = window.O = {}; for (const m of ['api', 'proto', 'space', 'sync', 'outbox']) O[m] = await import('./js/org/' + m + '.js'); O.team = window.vdexTeam.team; O.settle = () => new Promise(r => setTimeout(r, 1500)); }); await sleep(500); };
    await again(p);
    const kept = () => p.evaluate(() => [localStorage.getItem('logi-favs'), localStorage.getItem('logi-team-favs')]);
    // the list as if it had been made so, tap by tap: what is in it, in this order, and all else taken out
    const put = (q, ids) => q.evaluate(ids => { let v; try { v = JSON.parse(localStorage.getItem('logi-team-favs-at')); } catch { v = null; } const now = Date.now(), m = (v && v.m) || {}; for (const k of Object.keys(m)) m[k] = [Math.max(now, m[k][0] + 1), m[k][1], 0]; ids.forEach((id, i) => { m[id] = [Math.max(now, ((m[id] || [0])[0]) + 1), (i + 1) * 1024, 1]; }); localStorage.setItem('logi-team-favs-at', JSON.stringify({ v: 1, tid: window.vdexTeam.team.tid, m })); localStorage.setItem('logi-team-favs', JSON.stringify(ids)); dispatchEvent(new StorageEvent('storage', { key: 'logi-team-favs' })); }, ids);
    const names = q => q.locator('#favs .fav-name').allInnerTexts();
    const openSheet = async q => { await q.evaluate(() => { document.querySelectorAll('.sheet .sheet-tools button:last-child').forEach(b => b.click()); }); await q.locator('#menuBtn').click(); await q.locator('#favBtn').click(); await q.waitForSelector('.fav-sheet'); };
    const ids = q => q.evaluate(() => [...document.querySelectorAll('.fav-sheet [data-at^="t:"]')].map(b => b.dataset.at.slice(2)));
    const add = (q, id) => q.evaluate(x => document.querySelector(`.fav-sheet .fav-add[data-at="${x}"]`).click(), id);
    await openSheet(p); const all = await ids(p);
    ok('in a team the sheet offers the sections of the Team page, and says the list is the person\'s own, on all their devices', all.includes('members') && all.includes('settings') && !all.includes('shared') && /your team’s Vdex, on all your devices\. Only you can see it/.test(await p.locator('.fav-sheet').innerText()), all);
    for (const id of ['p:team', 'p:bookings', 't:members', 't:usage', 's:Security']) await add(p, id);
    await p.keyboard.press('Escape');
    ok('the team\'s list is kept apart from the person\'s own', JSON.stringify(await kept()) === JSON.stringify([null, '["p:team","p:bookings","t:members","t:usage","s:Security"]']), await kept());
    // each section goes to its own heading, clear of the bars
    const land = async (q, id, title) => { await q.evaluate(() => window.logiGo('bookings')); await q.locator(`#favs [data-fav="t:${id}"]`).click(); return q.waitForFunction(t => { const h = [...document.querySelectorAll('#page h2')].find(x => x.offsetParent && x.firstChild && x.firstChild.textContent.trim() === t), top = Math.max(...['favs', 'rolodex'].map(i => document.getElementById(i).getBoundingClientRect().bottom)); if (!h) return false; const r = h.getBoundingClientRect(); return window.logiPage() === 'team' && r.top >= top - 1 && r.bottom <= innerHeight; }, title, { timeout: 8000 }).then(() => true, () => false); };
    ok('Members opens the Team page at its members', await land(p, 'members', 'Members'));
    await sleep(1200); await p.screenshot({ path: S + '/favourites-team-desktop-dark.png' });
    ok('…and Usage, near its end, at that', await land(p, 'usage', 'Usage'));
    // the page drawn again (a colleague's change) as its parts are still arriving: the section stays on screen, until the person moves on
    const late = async (key) => {
      await put(p, ['t:everything']); await p.evaluate(() => window.logiGo('bookings')); await p.locator('#favs [data-fav="t:everything"]').click(); await sleep(600);
      if (key) await p.keyboard.press('Shift');
      return p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), top = () => Math.round(document.querySelector('#page [data-section="everything"]').getBoundingClientRect().top), root = document.documentElement;
        root.style.overflowAnchor = 'none'; (await import('./js/store.js')).redraw(); await wait(450); const was = top(), part = document.createElement('div'); part.style.height = '900px'; document.querySelector('#page .org-group').before(part); await wait(700); const now = top(); part.remove(); root.style.overflowAnchor = ''; return { was, now }; });
    };
    let moved = await late(false); ok('a part of the page that arrives late, after a colleague’s change, does not push the section away', Math.abs(moved.now - moved.was) < 3, moved);
    moved = await late(true); ok('…and once a key is pressed the page is left where the person has it', moved.now - moved.was > 800, moved);
    // every section an admin is offered is there, under the name it is offered by (one renamed there is renamed here)
    const gone = []; for (const [id, title] of await p.evaluate(async () => { const src = await (await fetch('js/favs.js')).text(), part = src.slice(src.indexOf('const SECTIONS'), src.indexOf('const ok =')); return [...part.matchAll(/\['(\w+)', '([^']+)'/g)].map(m => [m[1], m[2]]); })) {
      if (!all.includes(id)) continue;
      await put(p, ['t:' + id]);
      if (!await land(p, id, title === 'General chat' ? 'General' : title)) gone.push(id);
    }
    ok(`each of the ${all.length} sections offered to an admin opens`, all.length > 20 && !gone.length, gone);
    await put(p, ['p:team', 't:members']);
    // the other Vdex
    await p.evaluate(() => O.space.show(false)); await p.waitForFunction(() => window.logiShell.tabs().some(t => t.id === 'me'));
    ok('in My Vdex the team\'s bar is not shown', (await p.locator('#favs').count()) === 0);
    await openSheet(p); await add(p, 'p:me'); await p.keyboard.press('Escape');
    ok('…which has its own', (await names(p)).join() === 'Me');
    await p.evaluate(() => O.space.show(true)); await p.waitForFunction(() => window.logiShell.tabs().some(t => t.id === 'team'));
    ok('back in the team, the team\'s is back', (await names(p)).join() === 'Team,Members', await names(p));
    ok('nothing of it is in the team\'s records', !(await p.evaluate(() => JSON.stringify(O.team.db))).includes('t:members'));
    // a member who is not an admin and has Bookings alone
    const b = await B.device(browser, '5'), q = b.page; await B.joinTeam(org, a, b, 'fav.member@example.com', ['bookings']); await sleep(500);
    await q.evaluate(() => { localStorage.setItem('logi-team-favs', '["t:settings","p:gear","n:item","t:projects","p:team"]'); }); await again(q); await q.waitForSelector('#favs');
    ok('at the next start in a team the bar is the team\'s, without what the person may not see', (await names(q)).join() === 'Projects,Team', await names(q));
    await openSheet(q); const his = await ids(q);
    ok('…who is offered neither the admins\' sections nor those of pages they lack', his.includes('members') && !['settings', 'sso', 'activity', 'rates', 'wishes'].some(x => his.includes(x)), his);
    // Approvals is there for him once an admin has said what needs it; the page learns that a moment after it is drawn
    await q.keyboard.press('Escape');
    await p.evaluate(() => { localStorage.setItem('logi-team-open', '["planning","team","people","money"]'); window.logiGo('team'); }); await p.waitForSelector('[data-appr-settings]', { state: 'attached' }); await p.evaluate(() => document.querySelector('[data-appr-settings]').click()); await p.waitForSelector('.org-appr-settings');
    await p.check('[data-appr-what="confirm"]'); await p.selectOption('#org-appr-who', 'admin'); await p.click('[data-appr-save]'); await sleep(1500);
    await q.evaluate(async () => { await O.sync.pull(O.team); localStorage.setItem('logi-team-open', '[]'); }); await put(q, ['t:approvals']);
    const seen = []; for (let i = 0; i < 2; i++) {
      await q.evaluate(() => window.logiGo('bookings')); await sleep(400); await q.locator('#favs [data-fav="t:approvals"]').click(); await sleep(1500);
      seen.push(await q.evaluate(() => { const s = document.querySelector('[data-section=approvals]'); return { shown: !!s && s.getClientRects().length > 0, open: !!s && !!s.closest('details').open, said: /not on the Team page/.test(document.body.innerText) }; }));
    }
    ok('a member\'s Approvals favourite opens it from another page', seen.every(x => x.shown && x.open && !x.said), seen);
    await openSheet(q);
    // the sheet open as the team gives way to My Vdex: it is that list from then on, and nothing of the team's goes in it
    await q.evaluate(() => O.space.show(false)); await q.waitForFunction(() => window.logiShell.tabs().some(t => t.id === 'me'));
    ok('the sheet left open across a change of Vdex becomes the other one\'s', (await ids(q)).length === 0 && /every page of My Vdex, on this device/.test(await q.locator('.fav-sheet').innerText()) && (await q.locator('.fav-row').count()) === 0);
    await q.evaluate(() => O.space.show(true)); await q.waitForFunction(() => window.logiShell.tabs().some(t => t.id === 'team'));
    await q.keyboard.press('Escape');
    await q.evaluate(() => import('./js/org/space.js').then(s => s.remove())); await q.waitForFunction(() => localStorage.getItem('logi-team-favs') === null, null, { timeout: 15000 });
    ok('with the team off the device its list is gone too', await q.evaluate(() => ['logi-space', 'logi-team-favs-at'].every(k => localStorage.getItem(k) === null)));
    ok('no script errors', !a.errors.length && !b.errors.length, [a.errors, b.errors]);
  } finally { await browser.close(); await org.stop(); }
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
