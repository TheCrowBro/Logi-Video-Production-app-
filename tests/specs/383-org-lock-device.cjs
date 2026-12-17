// Vdex for Organisations, the device lock rule on a device (B5d, idea 11; docs/organisations-design.md §15.21): a device
// whose lock lacks what the team's rule asks is told at once and keeps the team for a day of grace; after that the team
// is closed on it (never shown, not even for a moment; the switch refuses it) while the person's own Vdex opens, with a
// sheet that says why and puts it right on the spot (a PIN, long enough; locking sooner; biometrics off); once it keeps
// to the rule the team opens again. While in such a team, Settings → Security refuses, with a sentence, a change the
// rule does not allow. Real devices against the Worker; the devices start with no PIN ('logi-lock-setup' skip).
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const sheetTitle = d => d.page.evaluate(() => [...document.querySelectorAll('.sheet')].map(s => s.getAttribute('aria-label') || '').join(' | '));
const teamShown = d => d.page.evaluate(() => O.store.spaceShown() === O.team.id);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.lockdev@example.com');
    await B.joinTeam(org, a, b, 'bea.lockdev@example.com', ['bookings']);
    await a.page.evaluate(async () => { O.store.update(d => { d.bookings.push({ id: 'k1', title: 'TEAM-SECRET shoot', date: '2030-05-10', status: 'Quoted', crew: [], gear: [], kits: [], updatedAt: Date.now() }); }); await O.settle(); });
    await pull(b);
    const shell = await b.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); O.shell = s; O.lock = await import('./js/lock.js'); return O.lock.enabled(); });
    ok('(this device starts with no PIN, and the team shows)', shell === false && await teamShown(b));

    await a.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off' }); await O.settle(); });
    await pull(b);
    const told = await until(async () => /asks every device to use Vdex’s lock/.test(await sheetTitle(b)));
    const graceText = await b.page.evaluate(() => document.querySelector('.sheet .sheet-body, .sheet').innerText);
    ok('a device that lacks what the rule asks is told at once: the rule in words, the day of grace, and the fix', told === true && /at least 6 digits/.test(graceText) && /Only the PIN unlocks it/.test(graceText) && /Until .* the team stays open here/.test(graceText) && /Set a PIN/.test(graceText), graceText);
    ok('…and keeps the team while the day lasts', await teamShown(b));
    await b.page.evaluate(() => { const later = [...document.querySelectorAll('.sheet button')].find(x => x.textContent === 'Later'); later && later.click(); });

    // A day and an hour later on this device.
    await b.page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 25 * 3600e3; });
    let seen = []; await b.page.evaluate(() => { O.seen = []; O.store.subscribe(r => { if (r === 'space') O.seen.push(O.store.spaceShown() === O.team.id); }); });
    await pull(b); await b.page.evaluate(() => O.team._.emit('change', { log: true }));
    const closed = await until(async () => !(await teamShown(b)) && /is closed on this device/.test(await sheetTitle(b)));
    const closedText = await b.page.evaluate(() => [...document.querySelectorAll('.sheet')].pop().innerText);
    ok('once the day is over, the team is closed on this device: the person\'s own Vdex shows, with a sheet that says why and how to fix it', closed === true && /Vdex has no PIN on this device/.test(closedText) && /Your own Vdex opens as usual/.test(closedText) && /Set a PIN/.test(closedText), closedText);
    const leak = await b.page.evaluate(() => document.getElementById('app').innerText.includes('TEAM-SECRET'));
    ok('…nothing of the team is on the page', leak === false);
    const refused = await b.page.evaluate(async () => { const r = await O.shell.show('team'); return { r, shown: O.store.spaceShown() === O.team.id }; });
    ok('…and the switch does not open it', refused.r === false && refused.shown === false, refused);

    // Set a PIN on the spot: one too short is refused in words, then one long enough opens the team.
    const fixBtn = b.page.locator('.sheet .org-lock-fix button', { hasText: 'Set a PIN' });
    const big = await fixBtn.boundingBox();
    ok('the fix\'s buttons are a finger\'s size', !!big && big.height >= 44, big);
    const typePin = async pin => { await fixBtn.click(); await b.page.waitForSelector('.sheet input.pin-input'); const ins = b.page.locator('.sheet input.pin-input'); await ins.nth(0).fill(pin); await ins.nth(1).fill(pin); await ins.nth(1).press('Enter'); };
    await typePin('24680');
    const short = await until(() => b.page.evaluate(() => /5 digits: .* asks for at least 6/.test(document.querySelector('.org-lock-fix').innerText)));
    ok('a PIN shorter than the rule asks is refused with a sentence', short === true);
    await typePin('24681357');
    const reopened = await until(async () => (await teamShown(b)) && !(await b.page.evaluate(() => !!document.querySelector('.org-lock-fix'))), 30000);
    ok('a PIN long enough: the team opens again on this device', reopened === true && (await b.page.evaluate(() => O.lock.enabled() && O.lock.config().len === 8)));

    // Settings → Security, while in the team: what the rule does not allow is refused with a sentence.
    const sec = await b.page.evaluate(async () => {
      const p = O.lock.securityPanel(); document.body.append(p.el); await new Promise(r => setTimeout(r, 300));
      const sel = p.el.querySelector('select'), before = O.lock.config().autoLock; sel.value = '-1'; sel.dispatchEvent(new Event('change'));
      await new Promise(r => setTimeout(r, 200));
      const toastText = [...document.querySelectorAll('.toast')].map(x => x.textContent).join(' | '), note = p.el.innerText;
      const hook = { len: window.logiHook('lock-set', { len: 4 }), bio: window.logiHook('lock-set', { bio: true }), ok: window.logiHook('lock-set', { autoLock: 1 }) };
      p.destroy(); p.el.remove();
      return { before, after: O.lock.config().autoLock, toastText, note, hook };
    });
    ok('Settings → Security refuses a longer wait with a sentence, and keeps the setting as it was', sec.after === sec.before && /asks every device to lock Vdex after 5 minutes or sooner/.test(sec.toastText), sec);
    ok('…refuses a shorter PIN and biometrics the rule does not allow, lets through what it allows, and says the team\'s rule', /at least 6 digits/.test(sec.hook.len) && /PIN only/.test(sec.hook.bio) && sec.hook.ok === '' && /asks every device/.test(sec.note), sec);

    // A change made elsewhere (another tab, an older copy of the setting): the team closes at once, the fix reopens it.
    await b.page.evaluate(() => O.lock.setOption({ autoLock: 15 }));
    const shut2 = await until(async () => !(await teamShown(b)) && /is closed on this device/.test(await sheetTitle(b)));
    const wait2 = await b.page.evaluate(() => document.querySelector('.org-lock-fix').innerText);
    ok('locking later than the rule allows, made outside Settings, closes the team at once and says so', shut2 === true && /Vdex here locks after 15 minutes/.test(wait2), wait2);
    const opts = await b.page.evaluate(() => [...document.querySelectorAll('#org-lock-wait option:not([disabled])')].map(o => o.value));
    ok('…the fix offers only the waits the rule allows, each with a label', JSON.stringify(opts) === '["0","1","5"]' && await b.page.evaluate(() => !!document.querySelector('label[for="org-lock-wait"]')), opts);
    await b.page.selectOption('#org-lock-wait', '1');
    ok('…and choosing one opens the team again', (await until(() => teamShown(b))) === true && (await b.page.evaluate(() => O.lock.config().autoLock)) === 1);

    // Turned off by the admin: nothing is asked any more.
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    await pull(b);
    await b.page.evaluate(() => O.lock.setOption({ autoLock: -1 }));
    await new Promise(r => setTimeout(r, 500));
    ok('with the rule off, the device keeps the team whatever its lock, and the rule is not kept on it', (await teamShown(b)) && (await b.page.evaluate(() => localStorage.getItem('vdex-org-lock'))) === null);
    for (const d of [a, b]) if (d.errors.length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
