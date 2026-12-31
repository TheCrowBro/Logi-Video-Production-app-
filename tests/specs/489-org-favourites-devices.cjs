// A person's favourites in a team on all their devices (js/org/favs-sync.js; docs/organisations-design.md §15.23): sealed
// in each device's own record for that person's devices alone. A second device gets the list, two changed while apart end
// with one, and the writes are few; nobody else, an admin included, has a box or can open one; the word on the lock and a
// rename keep the list, and the list keeps the word; a freelancer's and a guest's stay on their device; leaving takes it
// all; and a page of the build before, or a device on it, is not troubled. Real devices against the Worker.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), REPO = path.resolve(__dirname, '../..');
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + JSON.stringify(extra).slice(0, 1500) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(150); } };
(async () => {
  const org = await startOrg({ root: process.env.VDEX_ROOT || REPO, vars: B.VARS, limits: B.LIMITS, publish: true }), browser = await chromium.launch();
  try {
    const [a, b, b2, f, g] = [await B.device(browser), await B.device(browser), await B.device(browser), await B.device(browser), await B.device(browser)];
    for (const d of [a, b, b2, f, g]) await d.page.setViewportSize({ width: 1280, height: 860 });
    const { tid } = await B.startTeam(org, a, 'ada.favs@example.com'), bea = await B.joinTeam(org, a, b, 'bea.favs@example.com', ['bookings', 'gear']);
    const shell = d => d.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); O.did = O.team._.me.did; window.writes = 0; const real = O.team.my.favs; O.team.my.favs = v => { window.writes++; return real(v); }; return O.did; });
    const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
    const list = d => d.page.evaluate(() => (JSON.parse(localStorage.getItem('logi-team-favs')) || []).join());
    const bar = async d => (await d.page.locator('#favs .fav-name').allInnerTexts()).join();
    const rec = (d, did) => d.page.evaluate(did => { const r = O.team._.devs.get(did); return r ? JSON.parse(JSON.stringify(r)) : {}; }, did);
    const writes = d => d.page.evaluate(() => window.writes), fetched = d => d.page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(n => /js\/(favs|org\/favs-sync)\.js/.test(n)).length);
    const sheet = async d => { if (await d.page.locator('.fav-sheet').count()) return; await d.page.evaluate(() => document.querySelectorAll('.sheet .sheet-tools button:last-child').forEach(b => b.click())); await d.page.locator('#menuBtn').click(); await d.page.locator('#favBtn').click(); await d.page.waitForSelector('.fav-sheet'); };
    const press = async (d, at) => { await sheet(d); await d.page.evaluate(x => document.querySelector(`.fav-sheet [data-at="${x}"]:not([disabled])`).click(), at); };
    const says = async d => { await sheet(d); return d.page.locator('.fav-sheet > p').first().innerText(); };
    const ada = await shell(a), did = await shell(b);

    ok('where nobody chose anything, nothing is fetched for it', (await fetched(a)) === 0 && (await fetched(b)) === 0);
    ok('the sheet says the list is on all of the person\'s devices, and theirs alone', /your team’s Vdex, on all your devices\. Only you can see it\. My Vdex has a list of its own\./.test(await says(b)), await says(b));
    // a list made before it followed them is where it starts; five more taps are one write
    for (const id of ['p:gear', 'p:bookings', 't:members', 'p:team', 'p:field']) await press(b, id);
    await press(b, 'offp:field'); await press(b, 'upt:members');
    const first = await until(async () => { const r = await rec(b, did); return r.favs && r.favs.box; }); await pull(b);
    ok('what was chosen is written into the device\'s own record, once, a moment after the last tap', !!first && Object.keys(first).join() === did && (await writes(b)) === 1, [Object.keys(first || {}), await writes(b)]);
    ok('…sealed: nothing of it can be read there, and its size is that of any short list', !!first && /^[\w-]+$/.test(first[did]) && !/gear|members/.test(Buffer.from(first[did], 'base64url').toString('latin1')) && Buffer.from(first[did], 'base64url').length === 65 + 12 + 2048 + 16, first && first[did].length);
    ok('…and nothing of it is in the team\'s data', !(await b.page.evaluate(() => JSON.stringify(O.team.db))).includes('t:members'));

    /* a second device of hers */
    const s2 = await B.signIn(org, b2, 'bea.favs@example.com', 'join'); await b2.page.evaluate(async ([t, m]) => { await O.space.join({ tid: t, mid: m }); }, [s2.tid || tid, s2.mid || bea]);
    await a.page.evaluate(async m => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.notices().some(n => n.kind === 'join') || Object.keys(O.team._.state.members[m].devices).length === 2; }, 15000); const n = O.team.notices().find(x => x.kind === 'join'); if (n) await O.team.admin.admit(n.req); await O.settle(); }, bea);
    await b2.page.evaluate(async () => { O.team = await O.space.join.wait(); O.space.show(true); await O.settle(); }); const did2 = await shell(b2);
    const got = await until(async () => { await pull(b); await pull(b2); return (await list(b2)) === (await list(b)); });
    ok('a second device has the list once the first has seen it join, and the bar comes by itself', got && (await until(async () => (await bar(b2)) === 'Equipment,Members,Bookings,Team')) && (await rec(b, did)).favs.box[did2] !== undefined, [await list(b), await list(b2), await bar(b2)]);
    await sleep(4000); await pull(b); await pull(b2);
    ok('…which cost one write more, and none from the second', (await writes(b)) === 2 && (await writes(b2)) === 0, [await writes(b), await writes(b2)]);

    /* both changed while apart */
    await sheet(b); await sheet(b2); await b.ctx.setOffline(true); await b2.ctx.setOffline(true);
    await press(b, 'offp:gear'); await press(b, 'n:booking'); await press(b2, 's:Security'); await press(b2, 'upp:team'); await sleep(30); await press(b2, 'offp:bookings'); await sleep(3500);
    await b.ctx.setOffline(false); await b2.ctx.setOffline(false);
    const one = await until(async () => { await pull(b); await pull(b2); return (await list(b)) === (await list(b2)) && (await list(b)).includes('n:booking') && (await list(b)).includes('s:Security'); }, 25000);
    ok('two changed while apart end with one list, in one order: both\'s new ones in it, and what either took out not', one && !(await list(b)).includes('p:gear') && !(await list(b)).includes('p:bookings') && (await list(b)).includes('t:members'), [await list(b), await list(b2)]);
    await sleep(4000); await pull(b); await pull(b2); await sleep(3500); const w = [await writes(b), await writes(b2)]; await pull(b); await pull(b2); await sleep(3500);
    ok('…after a write or two each, and then they rest', w[0] <= 5 && w[1] <= 3 && w.join() === [await writes(b), await writes(b2)].join(), [w, await writes(b), await writes(b2)]);

    /* nobody else */
    await pull(a); const seen = await rec(a, did), all = { ...(seen.favs || {}).box, ...((await rec(a, did2)).favs || {}).box };
    const opens = await a.page.evaluate(async ([boxes, tid, mid, froms, me]) => { const K = await import('./js/org/keys.js'); let n = 0; for (const box of boxes) for (const from of froms) for (const to of [me, ...froms]) try { await K.openFor(O.team._.me, box, ['vdex-org favs', tid, mid, from, to].join('\n')); n++; } catch { /* as it should */ } return n; }, [Object.values(all), tid, bea, [did, did2], ada]);
    ok('an admin has no box in it and can open none', Object.keys(all).sort().join() === [did, did2].sort().join() && opens === 0, [Object.keys(all), opens]);
    ok('…nor is anything of it told on the admin\'s device: not fetched, no bar', (await a.page.locator('#favs').count()) === 0 && (await fetched(a)) === 0);

    /* beside the word on the lock, and a new name */
    await b.page.keyboard.press('Escape'); await b.page.waitForFunction(() => !document.querySelector('.sheet')); const before = await list(b);   // (the word waits until nothing is open over the app)
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 60, pin: 4, bio: 'any' }); await O.settle(); });
    const both = await until(async () => { await pull(b); const r = await rec(b, did); return r.lock && r.favs ? r : false; });
    ok('the device\'s word on its lock leaves the list in the record', !!both && !!both.favs.box[did2], both && Object.keys(both));
    await b.page.evaluate(async () => { await O.team.my.label('Bea’s laptop'); await O.settle(); }); const named = await rec(b, did);
    ok('…so does a new name', named.label === 'Bea’s laptop' && !!named.lock && !!named.favs, Object.keys(named));
    await press(b, 't:usage'); const after = await until(async () => { await pull(b2); return (await list(b2)).includes('t:usage'); });
    const now = await rec(b, did); ok('…and the list written again keeps both', after && now.label === 'Bea’s laptop' && !!now.lock && !!now.favs && (await list(b2)) === before + ',t:usage', [Object.keys(now), await list(b2)]);
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });

    /* a device on 1.8.3 lets such a record through (its own check of what it is given) */
    const body = await b.page.evaluate(did => { const x = O.team._, l = x.local.get('dev:' + did); return l ? l.body : x.rows.get(x.ridKey.get('dev:' + did)).body; }, did);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')); let had = false;
    try { execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['-C', REPO, 'archive', 'd53b2b6', 'js'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }) }); fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}'); had = true; } catch { /* no git history here */ }
    if (had) { const r = (await import('file://' + path.join(dir, 'js/org/shape.js'))).check('dev', body); ok('Vdex 1.8.3 takes a device\'s record with a list in it', r.ok === true && !!body.favs, r); }
    fs.rmSync(dir, { recursive: true, force: true });
    // a page that began before this build has no way to write it: the list stays on the device, and nothing breaks
    await b.page.evaluate(() => { window.kept = O.team.my.favs; delete O.team.my.favs; }); await press(b, 's:About & Licence'); await sleep(3500);
    ok('a page of the build before keeps the list on the device and says so', (await list(b)).includes('s:About & Licence') && /on this device\. Only you can see it/.test(await says(b)), await says(b));
    await b.page.evaluate(() => { O.team.my.favs = window.kept; }); await pull(b); await b.page.evaluate(() => window.vdexTeam.team._.emit('sync', { recs: [], rooms: [] }));
    ok('…and sends it when it can', await until(async () => { await pull(b2); return (await list(b2)).includes('s:About & Licence'); }));

    // whether it may be sent is the team's to say, whichever Vdex the person has gone to meanwhile
    const away = (d, billing, id) => d.page.evaluate(async ([billing, id]) => { const V = await import('./js/store.js'), x = O.team._, was = x.billing, n = window.writes; V.setGate(() => !!billing); if (billing) x.billing = { ...(was || {}), state: billing }; document.querySelector(`.fav-sheet .fav-add[data-at="${id}"]`).click(); await new Promise(r => setTimeout(r, 50)); const says = document.querySelector('.fav-sheet > p').innerText; O.space.show(false); const mine = V.spaceShown() === null; await new Promise(r => setTimeout(r, 4500)); x.billing = was; V.setGate(null); O.space.show(true); return [mine, window.writes - n, /wait here while the team is read-only/.test(says)]; }, [billing, id]);
    await sheet(b); const went = await away(b, '', 'p:settings'), held = await (await sheet(b), away(b, 'readonly', 'n:item'));
    ok('gone to a read-only My Vdex, what was chosen in the team is still sent; from a read-only team nothing is, and the sheet says so', went.join() === 'true,1,false' && held.join() === 'true,0,true', [went, held]);
    // a second window on the same device: the one that leads writes for it
    await b.page.keyboard.press('Escape'); const two = await b.ctx.newPage(); two.on('pageerror', e => b.errors.push(e.message)); await two.goto(process.env.VDEX_URL || 'http://localhost:8123/');
    await two.waitForFunction(() => window.vdexTeam && window.vdexTeam.team && document.querySelector('#favs .fav-star'), null, { timeout: 30000 }); await two.evaluate(() => window.logiGo('field')); await two.locator('#favs .fav-star:not(.on)').click();
    const led = await two.evaluate(() => window.vdexTeam.team._.leader), told = await until(async () => { await pull(b2); return (await list(b2)).includes('p:field'); });
    ok('a change in a second window of the device goes through the one that leads, and shows in both', !led && told && await until(async () => (await bar(b)).includes('Field')), [led, told, await list(b2), await bar(b)]); await two.close(); await b.page.bringToFront();

    /* a freelancer and a guest */
    await B.rolesReady(a); const invite = (email, x) => a.page.evaluate(([e, x]) => O.team.admin.invite({ email: e, name: e.split('.')[0], ...x }), [email, x]);
    for (const [d, email, x] of [[f, 'fred.favs@example.com', { pages: [], role: 'freelancer' }], [g, 'gus.favs@example.com', { pages: ['bookings'], role: 'guest', days: 5 }]]) {
      const inv = await invite(email, x), s = await B.signIn(org, d, email, 'join'), i = (s.invitations || []).find(v => v.mid === inv.mid) || { tid, mid: inv.mid };
      await d.page.evaluate(async ([t, m]) => { const r = await O.space.join({ tid: t, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]); await shell(d);
      const words = await says(d); await press(d, 'p:team'); await sleep(3500);
      ok(`a ${x.role} keeps theirs on the device, which the sheet says, and nothing of it is sent`, /on this device\. Only you can see it/.test(words) && (await list(d)) === 'p:team' && (await writes(d)) === 0 && (await d.page.evaluate(() => O.team.pending().n)) === 0 && (await bar(d)) === 'Team', [words, await list(d), await writes(d)]);
    }

    /* leaving */
    await b2.page.keyboard.press('Escape'); await b2.page.evaluate(() => import('./js/org/space.js').then(s => s.remove())); await sleep(3500);
    ok('with the team off a device nothing of the list is left there', await b2.page.evaluate(() => ['logi-space', 'logi-team-favs', 'logi-team-favs-at'].every(k => localStorage.getItem(k) === null)));
    ok('no script errors', [a, b, b2, f, g].every(d => !d.errors.length), [a, b, b2, f, g].map(d => d.errors));
  } finally { await browser.close(); await org.stop(); }
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
