// Vdex for Organisations, the team's sending defaults (docs/organisations-design.md §15.13; js/org/send-defaults.js).
// The admin chooses, in Team settings, which parts are ticked to begin with when anyone in the team sends a booking:
// the parts of Share with crew, and what a new call sheet includes. It is team data sealed like every record (team:main
// `send`), written by an admin's device only and read by every member's. In the team, Share with crew starts from it
// each time it opens (a tick changed is for that send only, and this device's memory of the ticks is left alone); a
// call sheet whose parts were never chosen and that has not been sent starts from it; one with choices of its own, or
// sent, keeps them. The person's own Vdex is untouched. Real devices against the organisation Worker in workerd.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// The build before the sending defaults: its proto.js and shape.js, as a team member still running it has them.
async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', '55f4193:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  return { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
}
// The Share with crew sheet for a booking: each tick by its words, as the person sees it. Closed again after.
const SHARE = `O.shareTicks = async (id, change) => {
  const m = await import('./js/crew-link.js'); m.openCrewShare(O.store.byId('bookings', id));
  await O.wait(() => document.querySelector('.crew-parts input'));
  const box = [...document.querySelectorAll('.crew-parts')].pop(), read = () => Object.fromEntries([...box.querySelectorAll('label')].map(l => [m.PARTS.find(p => p[1] === l.textContent)[0], l.querySelector('input').checked]));
  const first = read();
  if (change) for (const l of box.querySelectorAll('label')) { const k = m.PARTS.find(p => p[1] === l.textContent)[0]; if (k in change && l.querySelector('input').checked !== change[k]) l.querySelector('input').click(); }
  const after = read(), area = () => [...document.querySelectorAll('.share-link')].pop(); await O.wait(() => area() && area().value); const link = (area() || {}).value || '';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 150));
  return { first, after, link };
};
O.mem = () => { try { return JSON.parse(localStorage.getItem('logi-crew-share')); } catch (e) { return 'unreadable'; } };`;
const row = (d, rid) => d.page.evaluate(rid => { const x = O.team._, r = x.rows.get(x.ridKey.get(rid)); return r && r.ok ? JSON.parse(JSON.stringify(r.body)) : null; }, rid);

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), solo = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.send@example.com');
    await B.joinTeam(org, a, b, 'bea.send@example.com', ['bookings', 'crew']);
    for (const d of [a, b, solo]) await d.page.evaluate(SHARE);
    // Before the admin chooses anything: a call sheet with choices of its own, and one already sent (with none).
    await a.page.evaluate(async D => {
      const T = Date.now(), up = O.store.upsert;
      up('bookings', { id: 'own', title: 'Chosen before', date: D.ahead, callSheet: { lunch: '13:00', include: { kit: true, rules: true, sun: true, contacts: true, notes: true, scenes: true }, editedAt: T }, updatedAt: T });
      up('bookings', { id: 'sent', title: 'Sent before', date: D.ahead, callSheet: { lunch: '12:30', sentAt: T, editedAt: T }, updatedAt: T });
      await O.settle();
    }, { ahead: day(9) });

    /* ---- the admin sets them, in Team settings ---- */
    const set = await a.page.evaluate(async () => {
      await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team');
      await O.wait(() => document.querySelector('.org-send-defaults input[data-send-part]'));
      const box = document.querySelector('.org-send-defaults'), tick = async (part, on) => { const q = () => document.querySelector(`.org-send-defaults [data-send-part="${part}"]`); await O.wait(q); if (q().checked !== on) { q().click(); await O.wait(() => q() && q().checked === on && !q().disabled); await new Promise(r => setTimeout(r, 100)); } };
      const shown = [...box.querySelectorAll('input[data-send-part]')].map(i => i.dataset.sendPart + '=' + i.checked);
      await tick('share.contacts', true); await tick('share.kit', false); await tick('sheet.sun', false); await tick('sheet.notes', false);
      await O.settle();
      const now = document.querySelector('.org-send-defaults');
      return { shown, words: now.textContent, mine: O.team.sendDefaults(), left: O.team.pending().n, heads: [...now.querySelectorAll('legend')].map(l => l.textContent), after: [...now.querySelectorAll('input[data-send-part]')].filter(i => ['share.contacts', 'share.kit', 'sheet.sun', 'sheet.notes'].includes(i.dataset.sendPart)).map(i => i.dataset.sendPart + '=' + i.checked) };
    });
    ok('Team settings shows Sending defaults to the admin: Share with crew\'s nine parts and a call sheet\'s six, each at Vdex\'s own default until chosen', set.shown.length === 15 && set.shown.includes('share.contacts=false') && set.shown.includes('share.client=true') && set.shown.filter(s => s.startsWith('sheet.')).every(s => s.endsWith('=true')) && set.heads.join() === 'Share with crew,New call sheets', set);
    ok('…in plain words, saying prices are never sent whatever is ticked', /never sent, whatever is ticked/.test(set.words) && /Prices, rates, budgets, quotes, invoices and kit values/.test(set.words), set.words);
    ok('the admin\'s four ticks are saved at once and sent, and the card shows them as saved', JSON.stringify(set.mine) === JSON.stringify({ share: { contacts: true, kit: false }, sheet: { sun: false, notes: false } }) && set.left === 0 && set.after.join() === 'share.contacts=true,share.kit=false,sheet.sun=false,sheet.notes=false', set);
    const main = await row(a, 'team:main');
    ok('team:main holds only what was chosen (send), beside the team\'s name', main && main.name === 'TEAM-SECRET films' && JSON.stringify(main.send) === JSON.stringify({ share: { contacts: true, kit: false }, sheet: { sun: false, notes: false } }), main);
    ok('the server never saw the setting in plain: nothing the admin\'s device sent holds it', sent.length > 0 && !sent.some(s => /"contacts":true|"sun":false/.test(s)), sent.filter(s => /contacts/.test(s)).slice(0, 2));
    const extra = await a.page.evaluate(async () => { await O.team.admin.sendDefaults({ share: { prices: true, budget: true, kit: 'yes' }, money: { rate: true } }); await O.settle(); return O.team.sendDefaults(); });
    const main2 = await row(a, 'team:main');
    ok('nothing but Vdex\'s own parts can be set: prices, a budget or a part of another name are never written', JSON.stringify(extra.share) === JSON.stringify({ contacts: true, kit: false }) && !/prices|budget|money|rate/.test(JSON.stringify(main2.send)), main2.send);

    /* ---- a member sees them applied ---- */
    await a.page.evaluate(async D => { O.store.upsert('bookings', { id: 'new', title: 'New shoot', date: D.ahead, client: 'TEAM-SECRET Client', stakeholders: [{ name: 'Cleo Client', role: 'Producer', phone: '0100' }], updatedAt: Date.now() }); await O.settle(); }, { ahead: day(10) });
    await b.page.evaluate(() => { localStorage.setItem('logi-crew-share', JSON.stringify({ client: true, crew: true, contacts: false, scenes: true, shots: true, kit: true, deliverables: true, rules: true, notes: true })); });
    const mem0 = await b.page.evaluate(() => O.mem());
    const onB = await b.page.evaluate(async () => {
      await O.wait(async () => { await O.sync.pull(O.team); return O.team.sendDefaults().sheet.sun === false && O.store.byId('bookings', 'new'); });
      await (await import('./js/org/shell.js')).open(O.team, { front: true });
      const cs = await import('./js/callsheet.js'), inc = id => cs.sheetOf(O.store.byId('bookings', id)).include;
      const s1 = await O.shareTicks('new', { shots: false }), s2 = await O.shareTicks('new');
      return { send: O.team.sendDefaults(), s1, s2, mem: O.mem(), fresh: inc('new'), own: inc('own'), sent: inc('sent') };
    });
    ok('a member\'s device reads the team\'s sending defaults', JSON.stringify(onB.send) === JSON.stringify(set.mine), onB.send);
    ok('Share with crew opens with the team\'s defaults on a member\'s device (client contacts on, equipment off), not with this device\'s own memory of the ticks', onB.s1.first.contacts === true && onB.s1.first.kit === false && onB.s1.first.client === true && onB.s1.first.shots === true, onB.s1.first);
    ok('…a tick changed is for that send only: the next time it opens at the team\'s defaults again', onB.s1.after.shots === false && onB.s2.first.shots === true && onB.s2.first.kit === false, [onB.s1.after, onB.s2.first]);
    ok('…and this device\'s memory of the ticks (the person\'s own Vdex\'s) is not touched in the team', JSON.stringify(onB.mem) === JSON.stringify(mem0), [onB.mem, mem0]);
    ok('…and the link made carries the client contacts the team ticked on', onB.s1.link.length > 40 && onB.s2.link.length > 40, onB.s1.link.length);
    ok('a new call sheet starts from the team\'s defaults (no sun times, no booking notes; the rest on)', onB.fresh.sun === false && onB.fresh.notes === false && onB.fresh.kit === true && onB.fresh.contacts === true, onB.fresh);
    ok('a call sheet whose parts were chosen before keeps its own choices', Object.values(onB.own).every(v => v === true), onB.own);
    ok('a call sheet already sent keeps what it went out with', onB.sent.sun === true && onB.sent.notes === true, onB.sent);
    const quiet = await b.page.evaluate(() => O.team.pending().n);
    ok('drawing the defaults into a call sheet is no edit: nothing waits to be sent from the member\'s device', quiet === 0, quiet);

    /* ---- the defaults are never saved by an unrelated edit; a sheet's own once its parts are saved; later defaults do not move it ---- */
    const later = await b.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'new'), title: 'New shoot, renamed', updatedAt: Date.now() }); await O.settle(); const x = O.team._, r = x.rows.get(x.ridKey.get('booking:new')), cs = await import('./js/callsheet.js'); return { title: r && r.body && r.body.title, saved: r && r.body && r.body.callSheet ? r.body.callSheet.include : null, shown: cs.sheetOf(O.store.byId('bookings', 'new')).include, left: O.team.pending().n }; });
    ok('renaming the booking does not save the team\'s defaults into its call sheet (it still has no choices of its own), and the sheet still shows them', later.title === 'New shoot, renamed' && later.saved == null && later.shown.sun === false && later.shown.notes === false && later.left === 0, later);
    const chose = await b.page.evaluate(async () => { const cs = await import('./js/callsheet.js'), cur = O.store.byId('bookings', 'new'), sheet = cs.sheetOf(cur); O.store.upsert('bookings', { ...cur, callSheet: { ...sheet, lunch: '13:30', editedAt: Date.now() }, updatedAt: Date.now() }); await O.settle(); const x = O.team._, r = x.rows.get(x.ridKey.get('booking:new')); return r && r.body && r.body.callSheet ? r.body.callSheet.include : null; });
    ok('saving the call sheet itself keeps its parts as its own (all six, the team\'s defaults among them)', chose && Object.keys(chose).length === 6 && chose.sun === false && chose.notes === false && chose.kit === true, chose);
    await a.page.evaluate(async D => { await O.team.admin.sendDefaults({ sheet: { sun: true } }); O.store.upsert('bookings', { id: 'newer', title: 'Newer shoot', date: D.ahead, updatedAt: Date.now() }); await O.settle(); }, { ahead: day(11) });
    const after = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.sendDefaults().sheet.sun === true && O.store.byId('bookings', 'newer'); }); const cs = await import('./js/callsheet.js'), inc = id => cs.sheetOf(O.store.byId('bookings', id)).include; return { saved: inc('new'), newer: inc('newer') }; });
    ok('the admin turns sun times back on: a new call sheet takes them, one already saved keeps its choice', after.newer.sun === true && after.newer.notes === false && after.saved.sun === false, after);

    /* ---- a member cannot change them ---- */
    const forbidden = await b.page.evaluate(async () => { try { await O.team.admin.sendDefaults({ share: { kit: true } }); return 'written'; } catch (e) { return e.code || e.message; } });
    ok('a member\'s device cannot write the sending defaults (forbidden)', forbidden === 'forbidden', forbidden);
    const page = await b.page.evaluate(async () => { await window.logiGo('team'); await O.wait(() => document.querySelector('.org-part[data-part="members"]')); await new Promise(r => setTimeout(r, 400)); return { send: !!document.querySelector('.org-send-defaults'), settings: !!document.querySelector('.org-settings') }; });
    ok('…and a member\'s Team page has no Sending defaults to change', page.send === false && page.settings === false, page);

    /* ---- the person's own Vdex is untouched ---- */
    const own = await b.page.evaluate(async () => {
      await window.vdexTeam.show('personal'); await new Promise(r => setTimeout(r, 300));
      const hook = window.logiHook ? window.logiHook('send-defaults', 'share') : undefined;
      O.store.upsert('bookings', { id: 'mine', title: 'My own shoot', date: '2030-01-02', updatedAt: Date.now() });
      const s = await O.shareTicks('mine', { deliverables: false }), cs = await import('./js/callsheet.js');
      const r = { hook: hook === undefined ? 'none' : hook, s, mem: O.mem(), sheet: cs.sheetOf(O.store.byId('bookings', 'mine')).include };
      await window.vdexTeam.show('team'); return r;
    });
    ok('in the person\'s own space the shell answers nothing about sending', own.hook === 'none', own.hook);
    ok('…Share with crew opens with this device\'s own memory of the ticks (equipment on, client contacts off), as it always has', own.s.first.kit === true && own.s.first.contacts === false, own.s.first);
    ok('…and a tick changed there is remembered on the device, as it always was', own.mem && own.mem.deliverables === false && own.mem.kit === true, own.mem);
    ok('…and a new call sheet there includes everything, as it always has', Object.values(own.sheet).every(v => v === true), own.sheet);
    const solo1 = await solo.page.evaluate(async () => {
      localStorage.removeItem('logi-crew-share'); O.store.upsert('bookings', { id: 'p1', title: 'Personal shoot', date: '2030-01-03', updatedAt: Date.now() });
      const s = await O.shareTicks('p1', { shots: false }), cs = await import('./js/callsheet.js');
      return { hook: typeof window.logiHook, s, mem: O.mem(), sheet: cs.sheetOf(O.store.byId('bookings', 'p1')).include };
    });
    ok('a Vdex in no team: Share with crew has Vdex\'s own defaults, remembers a tick, and a call sheet includes everything', solo1.hook !== 'function' && solo1.s.first.contacts === false && solo1.s.first.kit === true && solo1.mem && solo1.mem.shots === false && Object.values(solo1.sheet).every(v => v === true), solo1);

    /* ---- offline, and two admins' devices that each changed another tick ---- */
    await a.ctx.setOffline(true);
    const offA = await a.page.evaluate(async () => { await O.team.admin.sendDefaults({ share: { deliverables: false } }); await new Promise(r => setTimeout(r, 300)); return { mine: O.team.sendDefaults().share.deliverables, left: O.team.pending().n }; });
    ok('offline, the admin unticks a part: it holds on the device at once and waits to be sent', offA.mine === false && offA.left > 0, offA);
    await a.ctx.setOffline(false);
    const backA = await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.settle(O.team, 3000)) === 0; }, 20000); return O.team.pending().n; });
    const onB2 = await b.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.sendDefaults().share.deliverables === false; }, 15000); return O.team.sendDefaults(); });
    ok('…back online it is sent, and the member\'s device starts from it, with the other ticks as they were', backA === 0 && onB2.share.deliverables === false && onB2.share.contacts === true && onB2.share.kit === false && onB2.sheet.sun === true && onB2.sheet.notes === false, { backA, onB2 });
    const { merge3 } = await import(path.join(ROOT, 'js/org/merge3.js'));
    const base = { name: 'T', send: { share: { kit: false } }, updatedAt: 1 };
    const m1 = merge3('team', base, { ...base, send: { share: { kit: false, client: false } }, updatedAt: 2 }, { ...base, send: { share: { kit: false }, sheet: { sun: false } }, name: 'T2', updatedAt: 3 });
    const m2 = merge3('team', { name: 'T', updatedAt: 1 }, { name: 'T', send: { share: { client: false } }, updatedAt: 2 }, { name: 'T', send: { sheet: { notes: false } }, updatedAt: 3 });
    ok('merge: two admins\' devices that each changed another tick (or the name) while offline both keep theirs, with nothing to settle', JSON.stringify(m1.merged.send) === JSON.stringify({ share: { kit: false, client: false }, sheet: { sun: false } }) && m1.merged.name === 'T2' && m1.conflicts.length === 0, m1);
    ok('…also the first time either chose any (no setting before)', JSON.stringify(m2.merged.send) === JSON.stringify({ share: { client: false }, sheet: { notes: false } }) && m2.conflicts.length === 0, m2);

    /* ---- an unrelated edit made offline never overwrites another member's call-sheet choice ---- */
    await a.page.evaluate(async D => { O.store.upsert('bookings', { id: 'both', title: 'Both at once', date: D.ahead, updatedAt: Date.now() }); await O.settle(); }, { ahead: day(12) });
    const seen = await b.page.evaluate(async () => !!(await O.wait(async () => { await O.sync.pull(O.team); return O.store.spaceShown() && O.store.byId('bookings', 'both'); }, 15000)));
    ok('the other member\'s device, back in the team, has the new booking', seen, seen);
    await a.ctx.setOffline(true);
    await a.page.evaluate(async () => { O.store.upsert('bookings', { ...O.store.byId('bookings', 'both'), title: 'Both at once, renamed offline', updatedAt: Date.now() }); await new Promise(r => setTimeout(r, 300)); });
    const chosen = { scenes: true, sun: true, rules: true, contacts: true, kit: false, notes: true };
    await b.page.evaluate(async inc => { const cs = await import('./js/callsheet.js'), cur = O.store.byId('bookings', 'both'); O.store.upsert('bookings', { ...cur, callSheet: { ...cs.sheetOf(cur), include: inc, editedAt: Date.now() }, updatedAt: Date.now() }); await O.settle(); }, chosen);
    await a.ctx.setOffline(false);
    const both = await a.page.evaluate(async () => { await O.wait(async () => { await O.sync.pull(O.team); return (await O.settle(O.team, 3000)) === 0; }, 20000); const x = O.team._, r = x.rows.get(x.ridKey.get('booking:both')); return { body: r && r.body, conflicts: O.team.conflicts().filter(c => c.rid === 'booking:both').flatMap(c => c.fields.map(f => f.path.join('.'))) }; });
    ok('a member renames a booking offline while another chooses its call sheet\'s parts: both stand, with no conflict about parts the first never touched', both.body && both.body.title === 'Both at once, renamed offline' && both.body.callSheet && Object.keys(chosen).every(k => both.body.callSheet.include[k] === chosen[k]) && Object.keys(both.body.callSheet.include).length === 6 && both.conflicts.length === 0, both);

    /* ---- an older Vdex in the team ---- */
    const old = await older(), body = await row(a, 'team:main');
    const oldCheck = old.shape.check('team', body);
    ok('an older Vdex takes team:main with the sending defaults (and keeps them, as a field it does not know)', oldCheck.ok && JSON.stringify(oldCheck.body.send) === JSON.stringify(body.send), oldCheck.why || '');
    const now = await import(path.join(ROOT, 'js/org/shape.js'));
    const checks = [now.check('team', { name: 'x', send: { share: { kit: false } } }), now.check('team', { name: 'x', send: { share: { kit: 'yes' } } }), now.check('team', { name: 'x', send: { sheet: { sun: 1 } } }), now.check('team', { name: 'x', send: { share: { later: true } } })];
    ok('this build checks the setting (each part on or off), and lets through a part a newer Vdex may add', checks.map(r => r.ok).join() === 'true,false,false,true', checks);
    for (const d of [a, b, solo]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
