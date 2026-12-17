// Vdex for Organisations, a team closed on a device by the device lock rule (B5d, idea 11; docs/organisations-design.md
// §15.21), the review's points: the sheet that says why, once put aside, is not opened again by each pull, change or
// lock event (only by the switch, or a new rule), so the person's own Vdex is theirs to use. Real devices against the
// Worker; the devices start with no PIN ('logi-lock-setup' skip).
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const closedUp = d => d.page.evaluate(() => [...document.querySelectorAll('.sheet')].filter(s => /is closed on this device/.test(s.getAttribute('aria-label') || '')).length);
const teamShown = d => d.page.evaluate(() => O.store.spaceShown() === O.team.id);
// Each kind of event the shell hears: a pull, a change, and the lock's own (a setting it allows).
const stir = d => d.page.evaluate(async () => { for (let i = 0; i < 3; i++) { O.team._.emit('sync', {}); O.team._.emit('change', { log: true }); } O.lock.setOption({ autoLock: O.lock.config() ? 0 : 1 }); await new Promise(r => setTimeout(r, 50)); });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.lockclosed@example.com');
    await B.joinTeam(org, a, b, 'bea.lockclosed@example.com', ['bookings']);
    await pull(b);
    await b.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); O.shell = s; O.lock = await import('./js/lock.js'); O.util = await import('./js/util.js'); });
    // The admin sets the rule offline, say on a plane, and is online again 30 hours later: the day of grace starts when
    // the server takes it, not when the admin's device wrote it.
    await a.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); O.shell = s; const real = Date.now; Date.now = () => real.call(Date) - 30 * 3600e3; try { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'any' }); } finally { Date.now = real; } await O.settle(); });
    await pull(b);
    await until(async () => b.page.evaluate(() => !!document.querySelector('.sheet')));
    const grace = await b.page.evaluate(() => ({ shown: O.store.spaceShown() === O.team.id, sheets: [...document.querySelectorAll('.sheet-back')].map(s => s.textContent).join(' | '), at: O.team.lock.at, now: Date.now() }));
    ok('a rule an admin set offline a day and more before it reached the server: this device still has its day of grace, from the server\'s time', grace.shown && /the team stays open here/.test(grace.sheets) && !/films is closed on this device/.test(grace.sheets) && Math.abs(grace.at - grace.now) < 120e3, grace);
    await b.page.evaluate(() => { const later = [...document.querySelectorAll('.sheet button')].find(x => x.textContent === 'Later'); later && later.click(); });

    // A day and an hour later on this device: closed.
    await b.page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 25 * 3600e3; });
    await b.page.evaluate(() => O.team._.emit('change', { log: true }));
    const closed = await until(async () => !(await teamShown(b)) && (await closedUp(b)) === 1);
    ok('(the day is over: the team is closed on this device, with its sheet)', closed === true);
    const sheetText = () => b.page.evaluate(() => [...document.querySelectorAll('.sheet-back')].map(s => s.textContent).join(' | '));
    const noPin = await sheetText();
    ok('with no PIN on the device, the sheet does not say the team\'s copy stays sealed: it says only a PIN protects it', !/stays sealed/.test(noPin) && /protected only once Vdex has a PIN/.test(noPin) && /nothing comes to it from the team/.test(noPin), noPin);

    // Closed is more than hidden: nothing more comes from the team to this device (no socket, no pull) while it is.
    await a.page.evaluate(async () => { if (O.store.spaceShown() !== O.team.id) await O.shell.show('team'); O.store.update(d => { d.bookings.push({ id: 'late1', title: 'AFTER-CLOSE shoot', date: '2030-06-01', status: 'Quoted', crew: [], gear: [], kits: [], updatedAt: Date.now() }); }); await O.settle(); });
    const still = await b.page.evaluate(async () => { const live = await import('./js/org/live.js'); await O.sync.pull(O.team).catch(() => {}); await new Promise(r => setTimeout(r, 300)); return { live: live.state(), got: O.team._.ridKey.has('booking:late1') }; });
    ok('while the team is closed here, its live connection is off and a pull brings nothing new from the team', still.live === 'off' && still.got === false, still);
    // Nor does anything go from it (B5 joint review): the client links it keeps up to date (B5a's watcher) and its
    // calendar feed (B4c's) wait until the team opens again.
    const sent = [], onReq = r => { if (/\/org\/t\/[^/]+\/(clinks|feed)(\/|\?|$)/.test(r.url())) sent.push(r.method() + ' ' + r.url().replace(/^.*\/org\//, '')); };
    b.page.on('request', onReq);
    await b.page.evaluate(async () => {
      localStorage.setItem('vdex-org-clinks:' + O.team.tid, '1'); localStorage.setItem('vdex-org-feed:' + O.team.tid, JSON.stringify({ k: 'k'.repeat(43), fields: {}, hash: '', at: 0 }));
      const c = await import('./js/org/clinks.js'), f = await import('./js/org/feed.js');
      O.stopW = [c.watch(O.team, () => O.store.db), f.watch(O.team)]; O.team._.emit('change', { log: true }); O.team._.emit('sync', {});
    });
    await sleep(7000);
    b.page.off('request', onReq);
    await b.page.evaluate(() => { O.stopW.forEach(f => f()); localStorage.removeItem('vdex-org-clinks:' + O.team.tid); localStorage.removeItem('vdex-org-feed:' + O.team.tid); });
    ok('…and nothing goes from it: neither the client links it keeps up to date nor its calendar feed is asked for or written', sent.length === 0, sent);

    // While the sheet is open, pulls and changes do not stack more of it.
    await stir(b); await sleep(1200);
    ok('while the sheet is open, pulls, changes and the lock\'s own events open no second one', (await closedUp(b)) === 1, await closedUp(b));

    // Put aside: Escape. Pulls, changes and the lock's events do not bring it back.
    await b.page.keyboard.press('Escape'); await sleep(300);
    const gone = (await closedUp(b)) === 0;
    await stir(b); await sleep(1500);
    ok('put aside, the sheet is not opened again by a pull, a change or the lock: the person\'s own Vdex is theirs to use', gone && (await closedUp(b)) === 0, await closedUp(b));

    // A sheet of the person's own Vdex, open while the team stirs: closing it brings nothing back either.
    await b.page.evaluate(() => { O.mine = O.util.sheet('A booking of my own', O.util.h('p', null, 'Mine')); });
    await stir(b); await stir(b); await sleep(800);
    await b.page.evaluate(() => O.mine.close()); await sleep(1500);
    ok('…nor once a sheet of their own Vdex, open while the team stirred, is closed', (await closedUp(b)) === 0, await closedUp(b));

    // The switch: the person asks for the team, and is told again why not.
    const asked = await b.page.evaluate(async () => O.shell.show('team'));
    ok('asking for the team (the switch) opens the sheet again', asked === false && (await until(async () => (await closedUp(b)) === 1)) === true);
    await b.page.keyboard.press('Escape'); await sleep(300);

    // A PIN, but shorter than the rule asks: still closed, and now the team's copy is sealed under it.
    await b.page.evaluate(() => O.lock.setPin('1234'));
    await b.page.evaluate(async () => O.shell.show('team')); await until(async () => (await closedUp(b)) === 1);
    const shortPin = await sheetText();
    ok('with a PIN (too short for the rule), the sheet says the team\'s copy stays sealed', /stays sealed/.test(shortPin) && !/only once Vdex has a PIN/.test(shortPin), shortPin);
    await b.page.keyboard.press('Escape'); await sleep(300);

    // A new rule from the admin: told again.
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 1, pin: 6, bio: 'any' }); await O.settle(); });
    await b.page.evaluate(() => { const real = Date.now; Date.now = () => real() + 25 * 3600e3; });
    await b.page.evaluate(() => O.team.lockAsk && O.team.lockAsk(true));
    ok('a new rule from the admin opens it again', (await until(async () => (await closedUp(b)) === 1)) === true);
    const newRule = await b.page.evaluate(() => O.team.lock.max);
    ok('…learnt by the light ask a closed device makes (the rule alone), and the sheet names it', newRule === 1 && /lock after 1 minute or sooner/.test(await sheetText()), newRule);

    // The admin turns the rule off: the closed device learns it by its light ask and the team comes back, with what it missed.
    await b.page.keyboard.press('Escape'); await sleep(300);
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    await b.page.evaluate(() => O.team.lockAsk(true));
    const back = await until(async () => b.page.evaluate(async () => { const live = await import('./js/org/live.js'); return live.state() !== 'off' && O.team._.ridKey.has('booking:late1'); }));
    const switched = await b.page.evaluate(() => O.shell.show('team'));
    ok('the rule turned off: the closed device learns it by its light ask, syncs again, has what it missed, and the switch opens the team', back === true && switched === true, [back, switched]);
    for (const d of [a, b]) if (d.errors.length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
