// Vdex for Organisations, calendar links while the device lock rule is on (B5d, §15.21; B4c, §15.16): an admin chooses,
// beside the rule, whether people's own calendar feeds keep working or stop while the lock is required. The choice is a
// field of the signed rule (`feeds: 'stop'`; a rule without it, as every older device wrote, means keep), so the server
// keeps it in kv `lock` with the rest. Set to stop while the rule is on, the public address answers as a feed that is not
// there (a calendar app shows nothing new) and nothing is deleted: set back to keep, or the rule off, and the same
// address is served again. The person's feed card says why. Real Worker in workerd, then real devices against it.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, feedGetsHour: 500, feedGetsDay: 5000, feedMissesHour: 500 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const CAL = (s = 'Booked') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vdex//Team feed//EN\r\nBEGIN:VEVENT\r\nUID:x@vdex.app\r\nDTSTART:20300101T090000Z\r\nDTEND:20300101T170000Z\r\nSUMMARY:${s}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

(async () => {
  let org = null;
  /* ---------------- the rule and the server ---------------- */
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto } = org.K, R = proto.LOCK_READS;
    const rule = { on: true, max: 5, pin: 6, bio: 'any', at: 1765000000000 }, stop = { ...rule, feeds: 'stop' };
    ok('the rule names calendar links: keep (the default, and what a rule without the field means) or stop; nothing else is a rule',
      proto.LOCK && J(proto.LOCK.feeds) === '["keep","stop"]' && proto.LOCK.feedsDefault === 'keep'
      && J(proto.lockOf(stop)) === J(stop) && J(proto.lockOf({ ...rule, feeds: 'keep' })) === J(rule) && J(proto.lockOf(rule)) === J(rule)
      && proto.lockOf({ ...rule, feeds: 'off' }) === null && proto.lockOf({ ...rule, feeds: true }) === null
      && proto.lockFeedsStop(stop) === true && proto.lockFeedsStop(rule) === false && proto.lockFeedsStop({ on: false, feeds: 'stop' }) === false && proto.lockFeedsStop(null) === false
      && proto.lockAt(rule, proto.lockOf(stop), rule.at + 5) === rule.at, J(proto.LOCK));

    const ada = await org.person('ada.lockfeed@example.com'); await ada.signIn('start');
    const r0 = await ada.startTeam(); if (r0.status !== 201) throw new Error('no team ' + J(r0.body));
    const T = '/t/' + ada.tid;
    const inv = await ada.invite('bea.lockfeed@example.com', ['bookings'], { mail: false }), bea = await org.person('bea.lockfeed@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();
    ada.reads = R; bea.reads = R;
    let ip = 0; const get = k => org.fetch('/org/cal/' + ada.tid + '/' + k, { raw: true, ip: '10.86.0.' + (++ip) });
    const bOn = await bea.api('POST', T + '/feed', { do: 'on' }); await bea.api('POST', T + '/feed', { do: 'put', text: CAL('bea') });
    const k = bOn.body.k;
    ok('(a member\'s feed is on and served)', (await get(k)).status === 200);

    await ada.push('team:main', { id: 'main', name: 'Lock feeds', lock: rule }, { lock: rule });
    const s1 = await bea.api('GET', T + '/sync'), g1 = await get(k), l1 = await bea.api('GET', T + '/feed');
    ok('the rule on as every earlier rule was written (no `feeds`): calendar links keep working, the pull names no choice, the look says nothing of it', s1.status === 200 && s1.body.lock && s1.body.lock.feeds === undefined && g1.status === 200 && l1.body.feed.on === true && l1.body.feed.lockStop === undefined, J([s1.body.lock, g1.status, l1.body]));
    const at1 = s1.body.lock.at;

    const stopped = await ada.push('team:main', { id: 'main', name: 'Lock feeds', lock: stop }, { lock: stop });
    const s2 = await bea.api('GET', T + '/sync'), g2 = await get(k), l2 = await bea.api('GET', T + '/feed');
    const body = g2.text !== undefined ? g2.text : g2.body;
    ok('set to stop: the server keeps it in the rule (the day of grace unchanged: it asks nothing more of a device) and every pull says it', stopped.result.ok === true && s2.body.lock.feeds === 'stop' && s2.body.lock.at === at1, J([stopped.result, s2.body.lock, at1]));
    ok('…the address answers as a feed that is not there (404), with nothing of the feed', g2.status === 404 && !/bea|VCALENDAR/.test(String(typeof body === 'string' ? body : J(body))), J([g2.status, body]));
    ok('…the person\'s look says their feed is on and why it is not served', l2.status === 200 && l2.body.feed.on === true && l2.body.feed.lockStop === true && l2.body.feed.teamOff === undefined, J(l2.body));
    const peek = await org.peek({ team: ada.tid });
    ok('…and nothing is deleted: the feed and its address stay on the server', peek.count.feeds === 1, J(peek.count));
    const put = await bea.api('POST', T + '/feed', { do: 'put', text: CAL('bea later') });
    ok('…and it may still be written, so it is up to date when it is served again', put.status === 200, J(put));

    await ada.push('team:main', { id: 'main', name: 'Lock feeds', lock: rule }, { lock: rule });
    const g3 = await get(k), l3 = await bea.api('GET', T + '/feed');
    ok('set back to keep: the same address is served again, as last written, and the look says nothing of a stop', g3.status === 200 && /bea later/.test(String(g3.text || g3.body)) && l3.body.feed.lockStop === undefined, J([g3.status, l3.body]));

    await ada.push('team:main', { id: 'main', name: 'Lock feeds', lock: stop }, { lock: stop });
    ok('(stopped again)', (await get(k)).status === 404);
    await ada.push('team:main', { id: 'main', name: 'Lock feeds' }, { lock: { on: false } });
    ok('the rule off: its choice goes with it, and the same address is served again', (await get(k)).status === 200 && (await bea.api('GET', T + '/feed')).body.feed.lockStop === undefined);
    const member = await bea.push('dev:' + bea.did, { label: 'Bea', kind: 'web' }, { lock: stop });
    ok('a member cannot stop calendar links: a record of theirs naming the rule sets none', member.result.ok === true && (await get(k)).status === 200, J(member.result));
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { if (org) await org.stop(); org = null; }

  /* ---------------- the admin's card and the person's feed card ---------------- */
  const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.lockfeedd@example.com');
    await B.joinTeam(org, a, b, 'bea.lockfeedd@example.com', ['bookings']);
    await a.page.evaluate(async () => { const m = await import('./js/org/devlock-admin.js'); const el = document.createElement('div'); el.id = 'lock-card'; document.getElementById('app').append(el); O.offCard = m.card(el, O.team); });
    const form = await until(() => a.page.evaluate(() => { const s = document.getElementById('org-lock-feeds'); return s ? { label: s.labels && s.labels[0] && s.labels[0].textContent, opts: [...s.options].map(o => [o.value, o.textContent]), v: s.value, h: s.getBoundingClientRect().height } : null; }), 10000);
    ok('the admin\'s Device lock card has the choice beside the rule, labelled, a finger\'s size, keep working by default', !!form && form.label === 'Calendar links while the lock is required' && J(form.opts) === J([['keep', 'Keep working'], ['stop', 'Stop']]) && form.v === 'keep' && form.h >= 44, form);
    await a.page.evaluate(() => { document.getElementById('org-lock-on').checked = true; document.getElementById('org-lock-feeds').value = 'stop'; });
    await a.page.evaluate(() => [...document.querySelectorAll('#lock-card button')].find(x => x.textContent === 'Save').click());
    const set = await until(() => a.page.evaluate(() => O.team.lock && O.team.lock.feeds === 'stop' ? O.team.lock : null), 10000);
    ok('saved: the team\'s rule says calendar links stop', !!set, set);
    const words = await until(() => a.page.evaluate(() => { const t = document.getElementById('lock-card').innerText; return /Calendar links stop while it is on/.test(t) ? t : null; }), 10000);
    ok('…and the card says so with the rule', !!words, await a.page.evaluate(() => document.getElementById('lock-card').innerText));
    await a.page.evaluate(async () => { await O.settle(); });
    await b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
    const told = await until(() => b.page.evaluate(() => O.team.lock && O.team.lock.feeds), 10000);
    ok('a member\'s device hears the choice with the rule', told === 'stop', told);
    await b.page.evaluate(async () => { O.lock = await import('./js/lock.js'); await O.lock.setPin('24681357'); O.lock.setOption({ autoLock: 5 }); });
    await b.page.evaluate(async () => { const m = await import('./js/org/feed.js'); const el = document.createElement('div'); el.id = 'feed-card'; document.getElementById('app').append(el); O.offFeed = m.card(el, O.team); });
    const why = await until(() => b.page.evaluate(() => { const p = document.querySelector('#feed-card [data-feed-lock]'); return p ? p.textContent : null; }), 10000);
    ok('the person\'s feed card says why: the admin stops calendar links while every device must use Vdex\'s lock', !!why && /lock/.test(why) && /calendar/i.test(why), why || await b.page.evaluate(() => document.getElementById('feed-card').innerText));
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'any', feeds: 'keep' }); await O.settle(); });
    const keep = await until(() => a.page.evaluate(() => O.team.lock && !('feeds' in O.team.lock) && document.getElementById('org-lock-feeds') && document.getElementById('org-lock-feeds').value === 'keep'), 10000);
    ok('set back to keep: the rule carries no choice (as an older rule), and the card shows keep working', !!keep);
    for (const d of [a, b]) if (d.errors.length) ok('no page errors', false, d.errors);
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { await browser.close(); if (org) await org.stop(); }
})();
