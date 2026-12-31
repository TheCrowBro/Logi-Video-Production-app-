// Vdex for Organisations: a device that joined and was closed before it said which Vdex it runs must not cost anybody
// what they type, nor take features from the whole team (js/org/log.js allRead, space.js changed()). An item's
// replacement value typed in the real Edit form is kept, in the money part and nowhere a member without Money can read
// it; also while a device says it is on an older Vdex. What such a device does keep from being written is said, never
// dropped in silence. Real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), q = await B.device(browser), p = a.page;
    await B.startTeam(org, a, 'ada.silent@example.com');
    await B.joinTeam(org, a, b, 'bea.silent@example.com', ['bookings', 'gear']);
    const RAW = `O.rawPut = async (rid, body) => { const x = O.team._, k = x.ridKey.get(rid), row = k && x.rows.get(k);
      x.local.set(rid, { body, text: x.sync.text(rid.split(':')[0], body), base: row && row.ok ? { ver: row.ver, body: row.body } : null, at: Date.now() });
      (await import('./js/org/outbox.js')).record(O.team, rid); await O.settle(); };
      O.row = rid => { const x = O.team._, r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? JSON.parse(JSON.stringify(r.body)) : null; };
      O.ready = () => { const T = O.team; return [T.gearReady, T.valuesReady, T.plansReady, T.budgetReady, T.rolesReady, T.roomsReady]; };
      O.look = async name => { await O.settle(); const g = O.store.db.gear.find(x => x.name === name) || {}, m = O.row('gmoney:' + g.id), c = O.row('gear:' + g.id); return { shown: g.value, money: m && m.value, inRecord: !!c && 'value' in c }; };`;
    for (const d of [a, b]) await d.page.evaluate(RAW);
    const marked = await p.evaluate(() => O.wait(async () => { await O.sync.pull(O.team); return O.team._.vals && O.team.valuesReady; }, 15000));
    ok('(the team is marked: values live in the money part)', !!marked);

    // q joins and is gone before anything it writes reaches the server
    await q.ctx.route(/\/push(\?|$)/, r => r.abort());
    const qm = await B.joinTeam(org, a, q, 'quin.silent@example.com', ['bookings']); await q.ctx.close();
    const said = await p.evaluate(async qm => { const x = O.team._, dids = () => Object.keys(x.state.members[qm].devices);
      await O.wait(async () => { await O.sync.pull(O.team); return dids().length; }); return { devices: dids().length, records: dids().filter(d => x.devs.has(d)).length, ready: O.ready() }; }, qm);
    ok('(a device joined and left no record of itself)', said.devices === 1 && said.records === 0, said);
    ok('it does not switch anything off for the team', said.ready.every(r => r === true), said.ready);

    await p.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('gear'); });
    const save = async () => { await p.locator('.sheet').getByRole('button', { name: 'Save', exact: true }).or(p.locator('.sheet button[type=submit]')).last().click(); await p.locator('.sheet').waitFor({ state: 'detached' }); };
    const add = async (name, value) => { await p.locator('.page-head .btn.primary').first().click(); await p.getByLabel(/^Item/).first().fill(name); if (value) await p.getByLabel(/Replacement value/).fill(value); await save(); };
    const edit = async (name, value) => { await p.getByRole('button', { name: 'Edit ' + name, exact: true }).click(); await p.getByLabel(/Replacement value/).fill(value); await save(); };
    const good = (r, v) => Number(r.shown) === v && Number(r.money) === v && r.inRecord === false;
    let r;
    await add('Camera one'); await edit('Camera one', '1700'); r = await p.evaluate(() => O.look('Camera one'));
    ok('an item just added, then edited: its replacement value is kept', good(r, 1700), r);
    await add('Camera two', '1800'); r = await p.evaluate(() => O.look('Camera two'));
    ok('…and one typed as the item is added', good(r, 1800), r);

    /* ---- a team not marked yet ---- */
    r = await p.evaluate(async () => { const x = O.team._; x.valsSaid = true; const { gearVals: _g, ...rest } = O.row('team:main'); await O.rawPut('team:main', { ...rest, updatedAt: Date.now() }); await O.wait(() => x.vals === false); x.valsSaid = false;
      O.store.upsert('gear', { id: 'um', name: 'Unmarked', qty: 1, value: 90, updatedAt: Date.now() }); const l = await O.look('Unmarked'); await O.sync.pull(O.team); await O.settle(); return { ...l, vals: x.vals }; });
    ok('a team not marked yet: the value goes to the money part, and the team is marked only once each device has said what it reads', good(r, 90) && r.vals === false, r);
    await p.evaluate(async () => { await O.rawPut('team:main', { ...O.row('team:main'), gearVals: Date.now(), updatedAt: Date.now() }); await O.wait(() => O.team._.vals); });

    /* ---- a device that says it is on an older Vdex ---- */
    await b.page.evaluate(async () => { const rid = 'dev:' + O.team._.me.did; await O.rawPut(rid, { ...O.row(rid), reads: 3, updatedAt: Date.now() }); });
    const old = await p.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return !O.team.gearReady; }, 15000); return O.ready(); });
    ok('a device that says it is on an older Vdex still counts as one', old.slice(0, 4).every(v => v === false), old);
    await add('Camera three', '1900'); r = await p.evaluate(() => O.look('Camera three'));
    ok('…and a value typed for a new item meanwhile is kept, in the money part', good(r, 1900), r);
    await add('Camera four'); await edit('Camera four', '2100'); r = await p.evaluate(() => O.look('Camera four'));
    ok('…so is one typed as an item just added is edited', good(r, 2100), r);
    await edit('Camera one', '1750'); r = await p.evaluate(() => O.look('Camera one'));
    ok('…and a new value for an item that had one', good(r, 1750), r);

    r = await p.evaluate(async () => { const S = O.store, log = [{ id: 'l1', date: '2026-01-02', kind: 'service', note: 'x', cost: 55 }];
      S.upsert('gear', { id: 'both', name: 'Camera five', qty: 1, value: 2300, updatedAt: Date.now() }); const sent = O.team._.ridKey.has('gmoney:both');
      S.upsert('gear', { ...S.byId('gear', 'both'), log }); const l = await O.look('Camera five'); return { ...l, sent, cost: ((S.byId('gear', 'both').log || [])[0] || {}).cost, plain: JSON.stringify(O.row('gear:both')).includes('"cost"') }; });
    ok('…and a cost typed while its money part still waits to be sent', !r.sent && good(r, 2300) && r.cost === 55 && !r.plain, r);

    const said1 = await p.evaluate(async () => {
      const x = O.team._, T = () => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' '), out = {};
      const tryIt = async (name, fn) => { x.told = false; document.querySelectorAll('.toast').forEach(t => t.remove()); fn(); out[name] = /not every device in the team has the newest Vdex/i.test(T()); await O.settle(); };
      await tryIt('nothing', () => O.store.upsert('gear', { ...O.store.db.gear.find(g => g.name === 'Camera one'), notes: 'fine' }));
      await tryIt('project', () => O.store.update(d => { d.projects.push({ id: 'p1', name: 'Series', status: 'Planning', updatedAt: Date.now() }); }));
      await tryIt('pay', () => O.store.update(d => { d.teamPay.push({ id: 't1', name: 'Pay', type: 'salary', amount: 10, every: 'month', updatedAt: Date.now() }); }));
      O.store.upsert('gear', { id: 'cost', name: 'No money part', qty: 1, updatedAt: Date.now() }); await O.settle();
      await tryIt('cost', () => O.store.upsert('gear', { ...O.store.byId('gear', 'cost'), log: [{ id: 'l1', date: '2026-01-02', kind: 'service', note: 'x', cost: 55 }] }));
      return out;
    });
    ok('what an older device does keep from being written is said; an ordinary edit says nothing', said1.nothing === false && said1.project && said1.pay && said1.cost, said1);

    /* ---- the member without Money ---- */
    // (an amount as a whole number: the same digits also turn up inside a time or an id. What is found is said.)
    const seen = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.store.db.gear.some(g => g.name === 'No money part'); }, 15000);
      const x = O.team._, all = JSON.stringify([...x.rows.values()].map(r => r.body)) + JSON.stringify(O.store.db.gear); return { hits: [...all.matchAll(/"value"|(?<![\w-])(?:1700|1750|1800|1900|2100|2300)(?![\w-])/g)].map(m => all.slice(Math.max(0, m.index - 40), m.index + 30)), n: O.store.db.gear.length, value: /"value"|(?<![\w-])(?:1700|1750|1800|1900|2100|2300)(?![\w-])/.test(all), parts: [...x.ridKey.keys()].filter(k => k.startsWith('gmoney:')).length }; });
    ok('a member without Money has the items and never a value', seen.n >= 5 && !seen.value && seen.parts === 0, seen);
    // A team open since Vdex 1.8.3 fetches js/org/shares.js only when its first freelancer or guest joins, perhaps after an
    // update: a name that its own js/org/log.js lacks, asked for in braces, would stop the file, and with it all sharing.
    const src = require('fs').readFileSync(path.join(ROOT, 'js/org/shares.js'), 'utf8'), asks = (src.match(/import \{([^}]*)\} from '\.\/log\.js'/) || [])[1] || '';
    ok('the sharing of bookings also loads in a team open since the version before', !/allRead/.test(asks) && /L\.allRead \?/.test(src), asks);
    ok('no page errors', !a.errors.length && !b.errors.length, [a.errors, b.errors]);
  } catch (e) { ok('ran without crashing: ' + (e && e.stack || e), false); }
  finally { await browser.close().catch(() => {}); if (org) await org.stop(); }
})();
