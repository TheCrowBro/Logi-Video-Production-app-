// Vdex for Organisations, Scan to check gear in and out (B3a, idea 16; docs/organisations-design.md §15.9): Scan opens a
// sheet that asks for the camera only when Use the camera is tapped; it reads the label's QR with the browser's own
// BarcodeDetector where there is one (here a stand-in, with a stand-in camera), or the code is typed; the item is found
// by its label code within this team only, and offers Check in / Check out to me / Check out to…. Offline, the scan
// still finds it and the change waits in the outbox until the connection is back. A guest sees who has it and changes
// nothing. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function joinAs(org, a, d, email, pages, more) {
  if (more && more.role) await until(async () => { await pull(a); return a.page.evaluate(() => O.team.rolesReady); }, 30000);   // (a role is given only once every device has said it reads them)
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
// (the team's shell is opened as the app opens it, so the Equipment page reaches js/org/gear-ops.js through window.logiHook)
const gearPage = async d => { await d.page.evaluate(async () => { if (!window.logiHook) await (await import('./js/org/shell.js')).open(O.team); await window.logiGo('gear'); }); await until(() => d.page.evaluate(() => !!document.querySelector('.org-gear-ops'))); };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
// A stand-in camera and BarcodeDetector: what the "camera" sees is window.__seen; getUserMedia calls are counted.
const fakeCamera = () => {
  window.__cam = 0; window.__seen = '';
  navigator.mediaDevices.getUserMedia = async () => { window.__cam++; const c = document.createElement('canvas'); c.width = c.height = 64; c.getContext('2d').fillRect(0, 0, 8, 8); const s = c.captureStream(5); window.__stream = s; return s; };
  window.BarcodeDetector = class { constructor(o) { this.o = o; } static async getSupportedFormats() { return ['qr_code', 'ean_13']; } async detect() { return window.__seen ? [{ rawValue: window.__seen, format: 'qr_code' }] : []; } };
};

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), g = await B.device(browser), o = await B.device(browser);
    await B.startTeam(org, a, 'ada.gscan@example.com');
    const bea = await B.joinTeam(org, a, b, 'bea.gscan@example.com', ['gear']);
    await joinAs(org, a, g, 'gus.gscan@example.com', ['gear'], { role: 'guest', days: 30 } /* (far from its end: no reminder sheet) */);
    await B.startTeam(org, o, 'oz.gscan@example.com'); // another team
    const codes = await a.page.evaluate(async () => { O.store.update(d => { for (const [id, n] of [['g1', 'FX6 body'], ['g2', 'Aputure 600d']]) d.gear.push({ id, name: n, category: 'Camera', qty: 1, updatedAt: Date.now() }); }); const C = await import('./js/org/checkout.js'); const its = C.ensureLabels(['g1', 'g2']); await O.settle(); return its.map(C.labelOf); });
    const other = await o.page.evaluate(async () => { O.store.update(d => { d.gear.push({ id: 'x1', name: 'Their camera', category: 'Camera', qty: 1, updatedAt: Date.now() }); }); const C = await import('./js/org/checkout.js'); const c = C.labelOf(C.ensureLabels(['x1'])[0]); await O.settle(); return c; });
    for (const d of [b, g]) await pull(d);
    for (const d of [b, g]) await d.page.evaluate(fakeCamera);

    // ---- the camera only on a tap
    await gearPage(b);
    await b.page.click('[data-gear-scan]');
    await until(() => b.page.evaluate(() => !!document.querySelector('[data-scan-camera]')));
    ok('Scan opens a sheet and asks for no camera until Use the camera is tapped', await b.page.evaluate(() => window.__cam) === 0);
    await b.page.click('[data-scan-camera]');
    await until(() => b.page.evaluate(() => window.__cam === 1));
    await b.page.evaluate(c => { window.__seen = 'VXG:' + c; }, codes[0]);
    let t = await until(() => b.page.evaluate(() => { const r = document.querySelector('[data-scan-item]'); return r && r.innerText; }));
    ok('…then the camera reads the label (BarcodeDetector) and finds the item, in, with Check out to me and Check out to…', !!t && /FX6 body/.test(t) && /Check out to me/.test(t) && /Check out to…/.test(t) && !/Check in/.test(t), t);
    ok('…and the camera is stopped once the code is read', await b.page.evaluate(() => window.__stream.getTracks().every(x => x.readyState === 'ended')));
    await b.page.click('[data-scan-me]');
    t = await until(() => b.page.evaluate(() => { const r = document.querySelector('[data-scan-item]'); return r && /With/.test(r.innerText) && r.innerText; }));
    ok('Check out to me: it is with the one who scanned it, and the sheet now offers Check in', !!t && /With TEAM-SECRET bea/.test(t) && /Check in/.test(t), t);
    await b.page.evaluate(() => O.settle());
    // ---- typed, and another team's code finds nothing
    await b.page.fill('#org-scan-code', other.toLowerCase());
    await b.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click());
    t = await until(() => b.page.evaluate(() => { const r = document.querySelector('.org-scan-result'); return r && /No item/.test(r.innerText) && r.innerText; }));
    ok('a code typed by hand is looked up too; another team\'s label finds nothing here', !!t, t);
    await b.page.fill('#org-scan-code', 'hello');
    await b.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click());
    t = await until(() => b.page.evaluate(() => /not the code of a Vdex label/.test(document.querySelector('.org-scan-result').innerText)));
    ok('…and what is no code at all says so', !!t);

    // ---- offline: found, checked in, waits, and goes when the connection is back
    await b.ctx.setOffline(true);
    await b.page.fill('#org-scan-code', codes[0].slice(0, 4) + ' ' + codes[0].slice(4));
    await b.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click());
    await until(() => b.page.evaluate(() => !!document.querySelector('[data-scan-in]')));
    await b.page.click('[data-scan-in]');
    const waits = await until(() => b.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); return !C.stateOf(O.store.byId('gear', 'g1')) && O.team.pending().n > 0; }));
    ok('offline, a scan still finds the item and Check in is made on the device, waiting to be sent', !!waits);
    await b.ctx.setOffline(false);
    await b.page.evaluate(() => O.settle());
    const there = await until(async () => { await pull(a); return a.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); const it = O.store.byId('gear', 'g1'); return !C.stateOf(it) && (it.outLog || []).length === 2; }); });
    ok('…and once the connection is back the admin\'s device has it checked in, with both entries', !!there);
    await b.page.keyboard.press('Escape');

    // ---- a guest sees, and has no buttons
    await pull(g); await gearPage(g);
    await g.page.click('[data-gear-scan]');
    await until(() => g.page.evaluate(() => !!document.querySelector('#org-scan-code')));
    await g.page.fill('#org-scan-code', codes[1]);
    await g.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click());
    t = await until(() => g.page.evaluate(() => { const r = document.querySelector('[data-scan-item]'); return r && r.innerText; }));
    const gb = await g.page.evaluate(() => document.querySelectorAll('[data-scan-in],[data-scan-me],[data-scan-to]').length);
    ok('a guest\'s scan finds the item and says who has it, with no Check in or Check out', !!t && /Aputure/.test(t) && gb === 0, { t, gb });
    // ---- an item in repair or retired (B3b's condition): the scan says so, and a check-out asks first (it is not forbidden)
    await b.page.evaluate(async () => { O.store.update(d => { const x = id => d.gear.find(y => y.id === id); Object.assign(x('g2'), { condition: 'repair', conditionNote: 'Lens mount cracked\nsecond line', updatedAt: Date.now() }); Object.assign(x('g1'), { condition: 'retired', conditionNote: '', updatedAt: Date.now() }); }); await O.settle(); });
    await b.page.click('[data-gear-scan]');
    await until(() => b.page.evaluate(() => !!document.querySelector('#org-scan-code')));
    await b.page.fill('#org-scan-code', codes[1]);
    await b.page.evaluate(() => document.querySelector('.org-scan-type button[type=submit]').click());
    t = await until(() => b.page.evaluate(() => { const r = document.querySelector('[data-scan-item]'); return r && r.innerText; }));
    ok('a scan of an item in repair says so, with why', !!t && /In repair: Lens mount cracked/.test(t) && !/second line/.test(t), t);
    await b.page.click('[data-scan-me]');
    const asked = await until(() => b.page.evaluate(async () => { const r = document.querySelector('[data-scan-anyway]'); const C = await import('./js/org/checkout.js'); return r && { text: document.querySelector('.org-scan-result').innerText, out: !!C.stateOf(O.store.byId('gear', 'g2')) }; }));
    ok('…Check out to me asks first, and nothing is checked out until it is confirmed', !!asked && /in repair/i.test(asked.text) && /all the same/i.test(asked.text) && asked.out === false, asked);
    await b.page.click('[data-scan-anyway]');
    t = await until(() => b.page.evaluate(() => { const r = document.querySelector('[data-scan-item]'); return r && /With TEAM-SECRET bea/.test(r.innerText) && r.innerText; }));
    ok('…and once confirmed it is checked out, still said to be in repair', !!t && /In repair/.test(t), t);
    await b.page.keyboard.press('Escape');
    await b.page.evaluate(async () => { (await import('./js/org/gear-ops.js')).outSheet(O.team, ['g1'], 'FX6 body'); });
    await until(() => b.page.evaluate(() => !!document.querySelector('#org-out-to')));
    const sh = await b.page.evaluate(() => { const go = [...document.querySelectorAll('.org-gear-sheet button')].find(x => /^Check out/.test(x.textContent)); return { text: document.querySelector('.org-gear-sheet').innerText, disabled: go.disabled, box: !!document.querySelector('#org-out-anyway') }; });
    ok('the Check out… sheet of a retired item says so, and Check out waits for "Check out all the same" to be ticked', /Retired/.test(sh.text) && sh.box && sh.disabled === true, sh);
    await b.page.check('#org-out-anyway');
    await b.page.evaluate(() => [...document.querySelectorAll('.org-gear-sheet button')].find(x => /^Check out/.test(x.textContent)).click());
    const went = await until(() => b.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); return !!C.stateOf(O.store.byId('gear', 'g1')); }));
    ok('…then it is checked out', !!went);
    await b.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); await C.checkIn(O.team, ['g1', 'g2']); O.store.update(d => { for (const x of d.gear) { x.condition = 'ok'; x.conditionNote = ''; x.updatedAt = Date.now(); } }); await O.settle(); });
    const plain = await b.page.evaluate(async () => { (await import('./js/org/gear-ops.js')).outSheet(O.team, ['g1'], 'FX6 body'); await new Promise(r => setTimeout(r, 100)); const go = [...document.querySelectorAll('.org-gear-sheet button')].find(x => /^Check out/.test(x.textContent)); return { box: !!document.querySelector('#org-out-anyway'), disabled: go.disabled }; });
    await b.page.evaluate(() => [...document.querySelectorAll('.org-gear-sheet button')].find(x => x.textContent === 'Cancel').click());
    ok('…an item in use asks nothing', plain.box === false && plain.disabled === false, plain);

    // ---- the camera is slow to open (its decoder still loading): closing the sheet meanwhile, or tapping twice, leaves
    // no camera running
    await b.page.evaluate(() => {
      window.__streams = []; const get = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = async () => { const s = await get(); window.__streams.push(s); return s; };
      const was = window.BarcodeDetector.getSupportedFormats; window.BarcodeDetector.getSupportedFormats = async () => { await new Promise(r => { window.__open = r; }); return was(); };
    });
    const live = () => b.page.evaluate(() => window.__streams.filter(s => s.getTracks().some(x => x.readyState !== 'ended')).length);
    const slowTap = async () => { await b.page.click('[data-gear-scan]'); await until(() => b.page.evaluate(() => !!document.querySelector('[data-scan-camera]'))); await b.page.evaluate(() => { window.__seen = ''; window.__open = null; }); await b.page.click('[data-scan-camera]'); await until(() => b.page.evaluate(() => !!window.__open)); };
    await slowTap();
    await b.page.keyboard.press('Escape');
    await b.page.evaluate(() => window.__open());
    await new Promise(r => setTimeout(r, 600));
    ok('the sheet closed while the camera was still opening: no camera is left running behind it', await live() === 0, { live: await live(), n: await b.page.evaluate(() => window.__streams.length) });
    await slowTap();
    await b.page.evaluate(() => { const first = window.__open; document.querySelector('[data-scan-camera]').click(); setTimeout(() => { first(); if (window.__open !== first) window.__open(); }, 50); });
    await until(async () => (await b.page.evaluate(() => window.__streams.length)) >= 2, 3000);
    await new Promise(r => setTimeout(r, 400));
    await b.page.keyboard.press('Escape');
    await new Promise(r => setTimeout(r, 400));
    ok('…and Use the camera tapped twice while it opens: once the sheet closes, no camera is left running', await live() === 0, { live: await live(), n: await b.page.evaluate(() => window.__streams.length) });
    for (const d of [a, b, g, o]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
