// Vdex for Organisations, printable QR labels for the team's gear (B3a, idea 1; docs/organisations-design.md §15.9): who
// may write the team's gear picks items and prints a sheet of labels (QR code, name, short code) from the browser's
// print dialog. The QR holds only `VXG:` and an opaque per-item code: decoded here, it names nothing of the item and no
// key of the team's. An item keeps its code; a guest has no Labels. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

async function joinAs(org, a, d, email, pages, more) {
  await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, p, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: p, ...m }), [email, pages, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
// (the team's shell is opened as the app opens it, so the Equipment page reaches js/org/gear-ops.js through window.logiHook)
const gearPage = async d => { await d.page.evaluate(async () => { if (!window.logiHook) await (await import('./js/org/shell.js')).open(O.team); await window.logiGo('gear'); }); await until(() => d.page.evaluate(() => !!document.querySelector('.org-gear-ops'))); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.glabel@example.com');
    await B.joinTeam(org, a, b, 'bea.glabel@example.com', ['gear']);
    await joinAs(org, a, g, 'gus.glabel@example.com', ['gear'], { role: 'guest', days: 30 } /* (far from its end: no reminder sheet) */);
    await b.page.evaluate(async () => { O.store.update(d => { for (const [id, n] of [['g1', 'FX6 body'], ['g2', 'Aputure 600d'], ['g3', 'Sennheiser MKH 416']]) d.gear.push({ id, name: n, category: 'Camera', qty: 1, value: 4321, serial: 'SN-77-SECRET', updatedAt: Date.now() }); }); await O.settle(); });
    await gearPage(b);
    await b.page.evaluate(() => { window.__printed = null; window.print = () => { const r = document.getElementById('print-root'); window.__printed = r ? r.innerHTML : ''; }; });
    await b.page.click('[data-gear-labels]');
    await until(() => b.page.evaluate(() => document.querySelectorAll('[data-label-pick]').length === 3));
    await b.page.click('[data-label-pick="g1"]'); await b.page.click('[data-label-pick="g3"]');
    await b.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent === 'Print labels').click());
    const printed = await until(() => b.page.evaluate(() => window.__printed));
    ok('a member with Equipment picks two items and prints their labels from the print dialog', !!printed && (printed.match(/class="org-label"/g) || []).length === 2 && /FX6 body/.test(printed) && /Sennheiser/.test(printed) && !/Aputure/.test(printed), (printed || '').slice(0, 400));
    const codes = await b.page.evaluate(async () => { const C = await import('./js/org/checkout.js'); return ['g1', 'g2', 'g3'].map(id => C.labelOf(O.store.byId('gear', id))); });
    ok('…each printed item has its own code now, and the one not printed has none', /^[0-9A-Z]{8}$/.test(codes[0]) && /^[0-9A-Z]{8}$/.test(codes[2]) && codes[0] !== codes[2] && codes[1] === '', codes);
    ok('…each label carries its item\'s short code under the QR', printed.includes(codes[0].slice(0, 4) + '-' + codes[0].slice(4)), codes);
    // the QR decoded: only VXG: and the code
    const decoded = await b.page.evaluate(async () => {
      const svg = document.querySelector('#print-root .org-label svg') || new DOMParser().parseFromString(window.__printed, 'text/html').querySelector('.org-label svg');
      const img = new Image(); const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 400); x.drawImage(img, 0, 0, 400, 400);
      const { loadJsQR } = await import('./js/qr.js'); const jsQR = await loadJsQR(); const d = x.getImageData(0, 0, 400, 400); const r = jsQR(d.data, 400, 400);
      return r ? r.data : null;
    });
    ok('the QR code holds only VXG: and the item\'s code: no name, serial number, value or anything of the team\'s', decoded === 'VXG:' + codes[0] || decoded === 'VXG:' + codes[2], decoded);
    const team = await b.page.evaluate(() => O.team.tid);
    ok('…and nothing of the team: not its id, not a key', !!decoded && !decoded.includes(team) && decoded.length === 12, decoded);
    // printed again: the same code
    await b.page.evaluate(() => { window.__printed = null; });
    await b.page.click('[data-gear-labels]');
    await until(() => b.page.evaluate(() => document.querySelectorAll('[data-label-pick]').length === 3));
    await b.page.click('[data-label-pick="g1"]');
    await b.page.evaluate(() => [...[...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')].find(x => x.textContent === 'Print labels').click());
    const again = await until(() => b.page.evaluate(() => window.__printed));
    ok('a label printed again for an item carries the code it had', !!again && again.includes(codes[0].slice(0, 4) + '-' + codes[0].slice(4)), (again || '').slice(0, 200));
    await b.page.evaluate(() => O.settle());
    await g.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
    await gearPage(g);
    const gl = await g.page.evaluate(async () => ({ btn: !!document.querySelector('[data-gear-labels]'), sheet: (await import('./js/org/labels.js')).labelSheet(O.team) }));
    ok('a guest has no Labels…, and the sheet does not open for them', gl.btn === false && gl.sheet === null, gl);
    for (const d of [a, b, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
