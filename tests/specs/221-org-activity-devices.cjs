// Vdex for Organisations, the admin activity log on devices (B2, idea 9; js/org/act.js, js/org/activity.js): an admin's
// device makes the team's activity key by itself and gives it to admin devices only; a member's device seals what it does
// (a booking created, edited, deleted) to that key, with the push; the admin's device opens it, checks who signed it, joins
// it to the signed membership log, and searches, filters and saves it as a spreadsheet; a member never sees the card or
// loads its code; a device that was given the key and is no longer an admin's makes the next admin device change it, and
// what was written before stays readable; an entry signed by one member in another's name is left out.
// Real devices (browser contexts) against the real organisation Worker in workerd (tests/org-harness.cjs).
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.actui@example.com');
    const beaMid = await B.joinTeam(org, a, b, 'bea.actui@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.act = await import('./js/org/act.js'); });
    const key = d => d.page.evaluate(() => O.act.keyOf(O.team._));

    // the key: made by the admin's device after a pull, by itself
    await a.page.evaluate(() => O.sync.pull(O.team));
    let k = await until(async () => { await a.page.evaluate(() => O.settle()); return key(a); });
    const held = await a.page.evaluate(async () => (await O.team._.req('activity', { query: { limit: 0 } })).held);
    ok('an admin\'s device makes the team\'s activity key by itself: its public half in team:main (n 1, given to its own device), its private half boxed for that device', k && k.n === 1 && k.to.length === 1 && held.length === 1 && held[0].kc === k.kc, J([k, held]));
    const loadedB = await b.page.evaluate(() => performance.getEntriesByType('resource').some(e => /org\/activity\.js/.test(e.name)));
    ok('a member\'s device never loads the activity log\'s code', !loadedB);

    // a member's work, sealed with its pushes
    await b.page.evaluate(() => O.sync.pull(O.team)); await until(() => key(b));
    await b.page.evaluate(async () => {
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2027-03-01', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle();
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET shoot (moved)', date: '2027-03-02', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle();
      O.store.upsert('bookings', { id: 'b2', title: '=HYPERLINK("x")', date: '2027-03-05', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle();
      O.store.remove('bookings', 'b1'); await O.settle();
    });
    const read = () => a.page.evaluate(async () => { O.ac = await import('./js/org/activity.js'); const r = await O.ac.read(O.team); O.rows = r.rows; return { lines: r.rows.map(x => O.ac.line(x) + (x.detail ? ' · ' + x.detail : '')), groups: r.rows.map(x => x.group), unread: r.unread, keep: r.keep }; });
    let r = await read();
    const has = re => r.lines.some(l => re.test(l));
    ok('the admin reads who did what: Bea created, edited (what changed) and deleted the booking, by its title', has(/^TEAM-SECRET bea\.actui created booking “TEAM-SECRET shoot”$/) && has(/^TEAM-SECRET bea\.actui edited booking “TEAM-SECRET shoot \(moved\)” · changed (title, date|date, title)$/) && has(/^TEAM-SECRET bea\.actui deleted booking “TEAM-SECRET shoot \(moved\)”$/) && r.unread === 0, J(r));
    ok('…beside the membership log every device holds: the team started, Bea invited and her device let in', has(/started the team$/) && has(/invited “TEAM-SECRET bea\.actui” · pages: bookings$/) && has(/let a device in for “TEAM-SECRET bea\.actui”/), J(r.lines));
    ok('…newest first, each action once', r.lines.length === new Set(r.lines.map((l, i) => l + i)).size && r.lines.indexOf(r.lines.find(l => /deleted booking/.test(l))) < r.lines.indexOf(r.lines.find(l => /created booking “TEAM-SECRET shoot”/.test(l))), J(r.lines));
    const found = await a.page.evaluate(() => ({ shoot: O.ac.search(O.rows, { text: 'moved' }).length, people: O.ac.search(O.rows, { group: 'people' }).every(x => x.group === 'people'), bookings: O.ac.search(O.rows, { group: 'bookings', text: 'bea' }).length }));
    ok('searched and filtered on the device: by words, by kind of thing', found.shoot === 2 && found.people && found.bookings === 4, J(found));
    const csv = await a.page.evaluate(() => O.ac.csv(O.rows));
    ok('saved as a spreadsheet: a header, a row each, a title that looks like a formula kept as text', /^﻿"When \(UTC\)","Who","What","Which","Details"\r\n/.test(csv) && csv.split('\r\n').length === r.lines.length + 1 && csv.includes(`"'=HYPERLINK(""x"")"`), csv.slice(0, 300));

    // keeping, with its entry
    const kept = await a.page.evaluate(() => O.team.admin.keeping({ chat: 0, files: 0, arch: 0, act: 180 }));
    r = await read();
    ok('the admin keeps entries 180 days: the server says so, and the log notes who changed it', kept && kept.act === 180 && r.keep === 180 && has(/changed how long the team keeps things · chat kept, files kept, archived notes kept, activity log 180 days$/), J([kept, r.lines.slice(0, 3)]));

    // the Team page's card: the admin's only
    for (const d of [a, b]) await d.page.evaluate(() => O.stub('activity'));
    await a.page.click('#org-stub [data-act-show]');
    const card = await until(() => a.page.evaluate(() => { const c = document.querySelector('#org-stub .org-activity'); const l = c && c.querySelector('[data-act-list]'); return l && l.children.length ? { n: l.children.length, count: c.querySelector('[data-act-count]').textContent } : null; }));
    await a.page.fill('#org-stub [data-act-search]', 'moved');
    const searched = await a.page.evaluate(() => document.querySelectorAll('#org-stub [data-act-list] li').length);
    await a.page.fill('#org-stub [data-act-search]', ''); await a.page.selectOption('#org-stub [data-act-group]', 'keeping');
    const grouped = await a.page.evaluate(() => [...document.querySelectorAll('#org-stub [data-act-list] li')].map(x => x.textContent));
    const memberCard = await b.page.evaluate(() => !!document.querySelector('#org-stub .org-activity'));
    ok('the Team page\'s card shows the log when the admin asks, with a search and a choice of kind', card && card.n === r.lines.length && searched === 2 && grouped.length === 1 && /how long the team keeps things/.test(grouped[0]), J([card, searched, grouped]));
    ok('…and a member has no such card', memberCard === false);

    // an entry signed by Bea's device in Ada's name is left out
    const adaMid = await a.page.evaluate(() => O.team.me.mid);
    await b.page.evaluate(async m => { const x = O.team._, was = x.mid; x.mid = () => m; O.store.upsert('bookings', { id: 'b3', title: 'TEAM-SECRET forged', date: '2027-03-09', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); x.mid = was; }, adaMid);
    r = await read();
    ok('an entry whose signer is not of the member it names is left out (counted as not opened); the record is named as Bea\'s, from her signed version', !r.lines.some(l => /^TEAM-SECRET ada|^ada/.test(l) && /forged/.test(l)) && has(/^TEAM-SECRET bea\.actui created booking “TEAM-SECRET forged” · the device’s entry could not be opened or checked$/) && r.unread === 1, J([r.unread, r.lines.slice(0, 3)]));

    // a device given the key that is no longer an admin's: the next admin device changes it; the history stays readable
    const bDid = await b.page.evaluate(() => O.team.me.did);
    await a.page.evaluate(async d => { const k0 = O.act.keyOf(O.team._); await O.team.admin.actKey({ ...k0, to: [...k0.to, d] }); await O.settle(); }, bDid);
    const did = await a.page.evaluate(async () => (await import('./js/org/activity.js')).upkeep(O.team));
    await a.page.evaluate(() => O.settle()); k = await key(a);
    await b.page.evaluate(() => O.sync.pull(O.team)); await until(async () => ((await key(b)) || {}).n === 2);
    await b.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b4', title: 'TEAM-SECRET after the change', date: '2027-03-10', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
    r = await read();
    ok('a device that was given the key and is no longer an admin\'s: the admin\'s device makes a new key (n 2, given to admin devices only)', did === 'rotated' && k.n === 2 && !k.to.includes(bDid), J([did, k]));
    ok('…what is written after is sealed to it, and what was written before still opens', has(/created booking “TEAM-SECRET after the change”/) && has(/created booking “TEAM-SECRET shoot”/) && r.unread === 1, J([r.unread, r.lines.slice(0, 4)]));
    // roles (B2): a role change and a guest's invitation are pages and invite entries naming role, chat or until
    let until3 = '', until45 = '';
    const until7 = await a.page.evaluate(async m => {
      await O.team.admin.pages(m, ['bookings', 'crew']); await O.settle();
      await O.team.admin.role(m, { role: 'freelancer', chat: true }); await O.settle();
      await O.team.admin.invite({ email: 'gil.actui@example.com', name: 'TEAM-SECRET gil', pages: ['bookings'], mail: false, role: 'guest', days: 7 }); await O.settle();
      await O.team.admin.role(m, { role: 'freelancer', chat: false }); await O.settle();
      const st = O.team._.state, [gMid, g] = Object.entries(st.members).find(([, x]) => x.role === 'guest');
      await O.team.admin.role(gMid, { role: 'guest', pages: ['bookings'], days: 3 }); await O.settle();
      const u3 = O.team._.state.members[gMid].until;
      await O.team.admin.role(gMid, { role: 'guest', pages: ['bookings'], days: 45 }); await O.settle(); // (Extend 45 days: js/org/guest-ends.js)
      return [new Date(g.until).toISOString().slice(0, 10), new Date(u3).toISOString().slice(0, 10), new Date(O.team._.state.members[gMid].until).toISOString().slice(0, 10)];
    }, beaMid).then(([u7, u3, u45]) => ((until3 = u3), (until45 = u45), u7));
    r = await read();
    ok('a role change reads as one: changed the role of Bea, role: freelancer, team chat (not as a change of pages)', has(/changed the role of “TEAM-SECRET bea\.actui” · role: freelancer, team chat$/) && !r.lines.some(l => /changed the pages of “TEAM-SECRET bea\.actui” · pages: none/.test(l)), J(r.lines.slice(0, 5)));
    ok('…a guest\'s invitation says so, with the day it ends', has(new RegExp('invited “TEAM-SECRET gil” · as a guest until ' + until7 + '; pages: bookings$')), J(r.lines.slice(0, 5)));
    ok('…taking a freelancer\'s team chat away is a change of role too, and says so (not pages: none)', has(/changed the role of “TEAM-SECRET bea\.actui” · role: freelancer \(no team chat\)$/) && !r.lines.some(l => /changed the pages of “TEAM-SECRET bea\.actui” · pages: none/.test(l)), J(r.lines.slice(0, 6)));
    ok('…and so is a guest\'s new end day, with the day', has(new RegExp('changed the role of “TEAM-SECRET gil” · role: guest until ' + until3 + '; pages: bookings$')) && !r.lines.some(l => /changed the pages of “TEAM-SECRET gil”/.test(l)), J([until3, r.lines.slice(0, 6)]));
    ok('…and a guest\'s later end reads as an extension: extended the access of Gil, guest until the new day', has(new RegExp('extended the access of “TEAM-SECRET gil” · guest until ' + until45 + '; pages: bookings$')) && !r.lines.some(l => new RegExp('changed the role of “TEAM-SECRET gil” · role: guest until ' + until45).test(l)), J([until45, r.lines.slice(0, 6)]));
    ok('…and a change of pages that keeps the role is still a change of pages', has(/changed the pages of “TEAM-SECRET bea\.actui” · pages: bookings, crew$/), J(r.lines.slice(0, 5)));
    // a department's chat (B2): its files' entries name the department, from team:main's depts
    const rt = await a.page.evaluate(async () => {
      const D = await import('./js/org/depts.js'), P = await import('./js/org/proto.js'), d = await D.save(O.team, { name: 'TEAM-SECRET Grips' }); await O.settle();
      const x = O.team._, acts = O.act.filesActs(x, P.roomOfDept(d.id), { id: 'm1', ver: 1, files: [{ fid: 'f1', name: 'plan.pdf' }] }, null);
      return { named: O.act.roomTitle(x, P.roomOfDept(d.id)), gone: O.act.roomTitle(x, 'd.' + 'Z'.repeat(22)), general: O.act.roomTitle(x, 'g'), t: acts[0] && acts[0].t };
    });
    ok('a department\'s room is named by the department (an unknown one: a department)', rt.named === 'TEAM-SECRET Grips' && rt.t === 'TEAM-SECRET Grips' && rt.gone === 'a department' && rt.general === 'General', J(rt));
    ok('nothing the log holds reached the server in a form it can read', !/TEAM-SECRET/.test(J(await org.peek({ team: await a.page.evaluate(() => O.team.tid) }))));
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, J(d.errors));
    void beaMid;
  } catch (e) { console.log('FAIL the spec ran to its end — ' + (e && e.stack)); }
  finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
