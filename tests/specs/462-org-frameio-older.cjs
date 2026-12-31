// Vdex for Organisations, Frame.io links and a Vdex from before them (B6; docs/organisations-design.md §15.22): the
// links are a new field of a booking, which an older build does not know, lets through and keeps. So no level of what a
// device reads is raised for them. One device of the team runs the older modules here (its shape, shell, shares and
// role screens as they were before): its pushes leave the links as they are, an edit in its booking form too, also when
// it was made offline while the links changed, and it shows nothing of them. Real devices against the Worker.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const BEFORE = 'daead5f', CHANGED = ['shape.js', 'shell.js', 'shares.js', 'roles-ui.js'];   // (the last commit before Frame.io links, and the modules they changed, each served as it was when it is asked for)
const was = f => execFileSync('git', ['-C', REPO, 'show', BEFORE + ':js/org/' + f], { encoding: 'utf8' });

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); });
const bk = d => d.page.evaluate(() => O.store.byId('bookings', 'b1'));
const open = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b1'); });
const J = JSON.stringify;

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    /* ---- the older shape by itself ---- */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-'));
    for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(path.join(dir, f), was(f));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    const old = await import(path.join(dir, 'shape.js')), links = [{ id: 'l1', label: 'First cut', url: 'https://f.io/one' }, { id: 'l2', url: 'https://next.frame.io/two' }];
    const r0 = old.check('booking', { id: 'b1', date: '2030-02-01', frameio: links });
    ok('an older Vdex\'s shape lets a booking\'s links through, whole', r0.ok && J(r0.body.frameio) === J(links), r0);

    /* ---- a device on the older build in the team ---- */
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const served = new Set(), aged = { newContext: async o => { const ctx = await browser.newContext({ ...o, serviceWorkers: 'block' }); await ctx.route('**/js/org/*.js', r => { const f = new URL(r.request().url()).pathname.split('/').pop(); if (!CHANGED.includes(f)) return r.fallback(); served.add(f); return r.fulfill({ status: 200, contentType: 'text/javascript', body: was(f) }); }); return ctx; } };
    const a = await B.device(browser), b = await B.device(aged), c = await B.device(browser);
    await org.hooks({ ent: true });
    await B.startTeam(org, a, 'ada.frameold@example.com');
    await B.joinTeam(org, a, b, 'old.frameold@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cy.frameold@example.com', ['bookings', 'crew']);
    await a.page.evaluate(async links => { O.store.update(d => { d.bookings.push({ id: 'b1', title: 'Harbour film', date: '2030-02-01', status: 'Confirmed', crew: [], gear: [], notes: 'Bring lights', frameio: links, updatedAt: Date.now() }); }); await O.settle(); }, links);
    await pull(b); await open(b);
    await until(() => b.page.evaluate(() => !!document.querySelector('#page .bk-detail .org-booking')), 8000); await b.page.waitForTimeout(500);
    ok('(one device runs the older modules: ' + ['shape.js', 'shell.js'].join(', ') + ')', ['shape.js', 'shell.js'].every(f => served.has(f)), [...served]);
    ok('the older device holds the booking with its links, shows nothing of them and refuses nothing', J((await bk(b)).frameio) === J(links) && await b.page.evaluate(() => !document.querySelector('.org-frameio') && !/frame\.io/i.test(document.getElementById('page').innerText) && ![...O.team._.rows.values()].some(r => r.bad)));

    /* ---- it pushes the booking ---- */
    await b.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'b1'), status: 'Prepped' }); await O.settle(); });
    await pull(a); await pull(c);
    let x = [await bk(a), await bk(c)];
    ok('its push of the booking leaves the links as they were, on every device', x.every(v => v.status === 'Prepped' && J(v.frameio) === J(links)), x);

    /* ---- its own booking form, offline, while the links change elsewhere ---- */
    await b.page.evaluate(() => { const btn = [...document.querySelectorAll('#page .bk-detail button')].find(v => v.textContent.trim() === 'Edit'); btn.click(); });
    await b.page.waitForSelector('.sheet form [data-key="notes"]');
    await b.ctx.setOffline(true);
    await a.page.evaluate(async () => { const v = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...v, frameio: [{ ...v.frameio[0], label: 'First cut, graded' }, { id: 'l3', label: 'Trailer', url: 'https://f.io/three' }] }); await O.settle(); });
    await b.page.locator('.sheet form [data-key="notes"]').fill('Edited on an older build');
    await b.page.locator('.sheet').last().getByRole('button', { name: 'Save', exact: true }).click();
    await until(() => b.page.evaluate(() => O.store.byId('bookings', 'b1').notes === 'Edited on an older build'), 5000);
    const wait = await b.page.evaluate(() => O.team.pending().n);
    await b.ctx.setOffline(false); await b.page.evaluate(() => O.settle()); await pull(b); await pull(a); await pull(c);
    const now = [{ id: 'l1', label: 'First cut, graded', url: 'https://f.io/one' }, { id: 'l3', label: 'Trailer', url: 'https://f.io/three' }], key = l => J([...(l || [])].sort((p, q) => p.id.localeCompare(q.id)).map(r => [r.id, r.label, r.url]));
    x = await until(async () => { for (const d of [b, a, c]) await pull(d); const v = [await bk(a), await bk(b), await bk(c)]; return v.every(v => v.notes === 'Edited on an older build') ? v : null; }, 15000) || [await bk(a), await bk(b), await bk(c)];
    ok('an edit of its notes in the older form, made offline while the links were changed elsewhere: both stand on every device', wait > 0 && x.every(v => v.notes === 'Edited on an older build' && v.status === 'Prepped' && key(v.frameio) === key(now)), [wait, x]);
    const left = await Promise.all([a, b, c].map(d => d.page.evaluate(() => [O.team.conflicts().length, O.team.notSaved().length, [...O.team._.rows.values()].filter(r => r.bad).length])));
    ok('…with nothing to settle, nothing unsaved and nothing refused', left.every(v => v.every(n => n === 0)), left);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
