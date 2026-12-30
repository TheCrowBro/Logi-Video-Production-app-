// Vdex for Organisations, each device's word on its own lock (B5d, idea 11; docs/organisations-design.md §15.21): while
// the team has a lock rule, an admin's or a member's device says how its lock stands in its own dev: record, sealed for
// every admin's device and the person's own devices (no PIN, nothing secret, only the settings); it says again when the
// setting changes, keeps it through a rename, and takes it back when the rule is turned off. The admin's Team page card
// sets the rule (labelled controls, a finger's size, the honest words about what it is not) and lists how each device
// stands with a way to remove it. Another member cannot read it. Real devices against the Worker.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const word = (d, did) => d.page.evaluate(async did => { const m = await import('./js/org/devlock-admin.js'); return m.statusIn(O.team, did); }, did);
const rec = (d, did) => d.page.evaluate(did => { const r = O.team._.devs.get(did); return r ? JSON.parse(JSON.stringify(r)) : null; }, did);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.lockword@example.com');
    await B.joinTeam(org, a, b, 'bea.lockword@example.com', ['bookings']);
    await B.joinTeam(org, a, c, 'cy.lockword@example.com', ['bookings']);
    const did = {}; for (const [k, d] of Object.entries({ a, b, c })) did[k] = await d.page.evaluate(() => O.team._.me.did);
    for (const d of [a, c]) await d.page.evaluate(async () => { const s = await import('./js/org/shell.js'); await s.open(O.team); });

    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off' }); await O.settle(); });
    // Bea's device keeps to it: a PIN of 8 digits, locking after 5 minutes.
    await b.page.evaluate(async () => { O.lock = await import('./js/lock.js'); await O.lock.setPin('24681357'); O.lock.setOption({ autoLock: 5 }); await O.sync.pull(O.team); const s = await import('./js/org/shell.js'); await s.open(O.team); await O.settle(); });
    const wrote = await until(async () => { const r = await rec(b, did.b); return r && r.lock && r.lock.box; });
    const boxes = wrote ? Object.keys(wrote).sort() : [];
    ok('a member\'s device, while the team has a rule, says how its lock stands in its own record, sealed for the admin\'s device and its own', !!wrote && boxes.join() === [did.a, did.b].sort().join() && Object.values(wrote).every(v => typeof v === 'string' && /^[\w-]{60,}$/.test(v) && !/after|bound|24681357/i.test(v) && !/after|"pin"|bound/.test(Buffer.from(v, 'base64url').toString('latin1'))), wrote);

    await pull(a);
    const seen = await until(() => word(a, did.b));
    ok('the admin reads it: lock on, after 5 minutes, the PIN long enough, the PIN only, keeping to the rule, and no PIN in it', !!seen && seen.on === true && seen.after === 5 && seen.pin === true && seen.bio === 'off' && seen.ok === true && !/2468/.test(JSON.stringify(seen)), seen);
    await pull(c);
    ok('another member cannot read it', (await word(c, did.b)) === null && (await rec(c, did.b) || {}).lock !== undefined);

    // The setting changes: it says again; a rename keeps it.
    await b.page.evaluate(async () => { O.lock.setOption({ autoLock: 15 }); await new Promise(r => setTimeout(r, 400)); await O.settle(); });
    await pull(a);
    const again = await until(async () => { await pull(a); const s = await word(a, did.b); return s && s.after === 15 ? s : false; });
    ok('locking later than the rule allows: the admin reads that it does not keep to the rule', !!again && again.ok === false, again);
    await b.page.evaluate(async () => { await O.team.my.label('Bea’s laptop'); await O.settle(); });
    await pull(a);
    const renamed = await rec(a, did.b);
    ok('a rename keeps the word', renamed && renamed.label === 'Bea’s laptop' && renamed.lock && renamed.lock.box && !!(await word(a, did.b)), renamed);
    await b.page.evaluate(async () => { O.lock.setOption({ autoLock: 1 }); await new Promise(r => setTimeout(r, 400)); await O.settle(); });

    // The admin's card on the Team page.
    await a.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const el = document.createElement('div'); el.id = 'lock-card'; document.getElementById('app').append(el); O.offCard = m.card(el, O.team); });
    const listed = await until(async () => { await pull(a); const t = await a.page.evaluate(() => document.getElementById('lock-card').innerText); return /Bea’s laptop[\s\S]*locks after 1 minute[\s\S]*Keeps to the rule/.test(t) ? t : false; });
    ok('the admin\'s card lists how each device stands, in words', !!listed && /No word yet|No PIN/.test(listed), listed || await a.page.evaluate(() => document.getElementById('lock-card').innerText));
    const ui = await a.page.evaluate(() => {
      const card = document.getElementById('lock-card'), ctl = [...card.querySelectorAll('input, select')];
      const labelled = ctl.every(x => x.labels && x.labels.length && x.labels[0].textContent.trim());
      const small = [...card.querySelectorAll('button, select, input[type=checkbox]')].map(x => { const r = (x.closest('label') || x).getBoundingClientRect(); return { t: x.textContent || x.id, h: r.height }; }).filter(x => x.h < 44);
      const removes = [...card.querySelectorAll('button')].filter(x => x.textContent === 'Remove this device').map(x => x.getAttribute('aria-label'));
      return { labelled, small, removes, honest: (document.getElementById('org-lock-honest') || {}).textContent || '', on: document.getElementById('org-lock-on').checked, max: document.getElementById('org-lock-max').value };
    });
    ok('…with labelled controls a finger\'s size, set as the rule is', ui.labelled && ui.small.length === 0 && ui.on && ui.max === '5', ui);
    ok('…the honest words: kept by every current Vdex, not proof against a changed copy, an older Vdex kept out', /not proof against a changed copy/.test(ui.honest) && /older Vdex is kept out/.test(ui.honest));
    ok('…and a way to remove each other device, named', ui.removes.length === 2 && ui.removes.every(l => /^Remove .* from the team$/.test(l)), ui.removes);
    await a.page.setViewportSize({ width: 320, height: 700 });
    const wide = await a.page.evaluate(() => document.documentElement.scrollWidth <= 320 && [...document.getElementById('lock-card').querySelectorAll('*')].every(e => e.getBoundingClientRect().right <= 320));
    ok('…which fits 320 pixels', wide, await a.page.evaluate(() => { const c = document.getElementById('lock-card'); return { sw: c.scrollWidth, cw: c.clientWidth, doc: document.documentElement.clientWidth, wide: [...c.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > c.getBoundingClientRect().right - 2).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right)).slice(0, 8) }; }));

    // A member sees the rule and how their own device stands, and no form.
    const cview = await c.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const el = document.createElement('div'); document.body.append(el); const off = m.card(el, O.team); await new Promise(r => setTimeout(r, 600)); const t = el.innerText, form = !!el.querySelector('#org-lock-on'); off(); el.remove(); return { t, form }; });
    ok('a member\'s card: the rule and their own device, no form and no list', /Every device must use Vdex’s lock/.test(cview.t) && /This device does not keep to it yet/.test(cview.t) && !cview.form && !/How each device stands/.test(cview.t), cview);

    // The Team page fetches the card only when it opens.
    const TP = fs.readFileSync(path.join(ROOT, 'js/pages/team.js'), 'utf8');
    ok('the Team page fetches the card by import() when its group opens', /import\('\.\.\/org\/devlock-admin\.js'\)\.then\(m => \{ offs\.push\(m\.card\(el, T\)\); \}\)/.test(TP) && !/^import .*devlock/m.test(TP));

    // The rule off: the word is taken back.
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); });
    await b.page.evaluate(async () => { await O.sync.pull(O.team); O.team._.emit('change', { log: true }); await new Promise(r => setTimeout(r, 600)); await O.settle(); });
    const gone = await until(async () => { const r = await rec(b, did.b); return r && !r.lock; });
    ok('with the rule off, the device takes its word back', gone === true);
    for (const d of [a, b, c]) if (d.errors.length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
