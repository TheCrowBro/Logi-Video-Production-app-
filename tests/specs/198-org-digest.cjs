// Vdex for Organisations, the digest (idea 19): a member who turns it on is emailed once a day or once a week with
// counts only (new messages by others, changes in Bookings, files added by others, in what they can see) since the last
// one, never a word of content; off unless the member turns it on, with their own signed-in address; one click in the
// email turns it off; it goes through the team's mail queue and a daily share of its own (ORG_DIGESTS_PER_DAY, none
// unless set), and waits a day when there is no room. While that share is 0 (unset) it is switched off: the app hides
// it, the server refuses to turn it on (`digest-off`), and rows already there stay, not sent. Through the real routes of the real Worker in workerd
// (tests/org-harness.cjs); the clock is moved a day at a time.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const DAY = 86400e3, HOUR = 3600e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const ada = await org.person('ada.digest@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const member = async (email, pages) => { const inv = await ada.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p; };
    const bea = await member('bea.digest@example.com', ['bookings']), cara = await member('cara.digest@example.com', ['crew']);
    let skew = 0;
    const later = async ms => { await org.flush(); skew += ms; await org.skew(skew); for (const p of [ada, bea, cara]) await p.signIn('join'); };
    const run = async () => { await org.alarm({ team: ada.tid }); await org.alarm({ team: ada.tid }); await org.settle(); }; // (the first queues, the second sends)
    const to = p => org.mail.filter(m => m.to === p.email && /What is new in your team/.test(m.subject));

    r = await bea.api('GET', T + '/digest');
    ok('the digest is off unless the member turns it on (and the service sends none until its share is set: `open` false)', r.status === 200 && r.body.digest.how === 'off' && r.body.digest.open === false, J(r));
    const shut = await bea.api('POST', T + '/digest', { how: 'daily', email: bea.email }), shutW = await cara.api('POST', T + '/digest', { how: 'weekly', email: cara.email });
    ok('while ORG_DIGESTS_PER_DAY is unset (0) nobody can turn it on: `digest-off` (409), and nothing is kept', shut.status === 409 && shut.body.error === 'digest-off' && shutW.status === 409 && (await bea.api('GET', T + '/digest')).body.digest.how === 'off' && (await org.peek({ team: ada.tid })).count.digest === 0, J([shut, shutW]));
    const offAnyway = await bea.api('POST', T + '/digest', { how: 'off' });
    ok('…turning it off is never refused', offAnyway.status === 200 && offAnyway.body.digest.how === 'off', J(offAnyway));
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '10' } }); // the owner turns it on (a team asked for it)
    r = await bea.api('GET', T + '/digest');
    ok('once ORG_DIGESTS_PER_DAY is above 0 the server says it is offered (`open` true)', r.status === 200 && r.body.digest.open === true, J(r));
    const other = await bea.api('POST', T + '/digest', { how: 'daily', email: 'someone.else@example.com' }), odd = await bea.api('POST', T + '/digest', { how: 'hourly', email: bea.email });
    ok('it goes only to the address the member signed in with, and only daily or weekly (bad-request)', other.status === 400 && odd.status === 400, J([other, odd]));
    r = await bea.api('POST', T + '/digest', { how: 'daily', email: bea.email });
    const rc = await cara.api('POST', T + '/digest', { how: 'weekly', email: cara.email });
    ok('a member turns it on, daily or weekly', r.status === 200 && r.body.digest.how === 'daily' && rc.status === 200 && rc.body.digest.how === 'weekly', J([r.body, rc.body]));
    ok('…and nobody else\'s is on: the admin\'s is still off', (await ada.api('GET', T + '/digest')).body.digest.how === 'off');

    // a day in the team: words, a booking, a file, in the team chat and a booking's chat
    const room = 'b.' + (await org.K.keys.blindOf(ada.ring.bookings.blind, 'booking:d1'));
    await ada.push('booking:d1', { id: 'd1', title: 'TEAM-SECRET shoot', date: '2027-02-02' });
    await ada.push('tpl:t1', { id: 't1', name: 'TEAM-SECRET template' }); // (a template: in the Bookings page, not a booking)
    await ada.say('g', 'TEAM-SECRET one'); await ada.say('g', 'TEAM-SECRET two', { after: ada.rooms.g });
    const up = await ada.upload('g', new Uint8Array(2000).fill(4)); await ada.say('g', 'TEAM-SECRET a photo', { files: [up.meta], after: ada.rooms.g });
    await ada.say(room, 'TEAM-SECRET about the shoot');
    await bea.say('g', 'TEAM-SECRET bea\'s own', { after: ada.rooms.g });
    await later(DAY + HOUR); await run();
    let got = to(bea);
    ok('a day on, the member gets one email with counts only: 4 new messages by others (the booking\'s chat included), 2 changes in Bookings (a booking and a template: the server cannot tell them apart, so it does not call them bookings), 1 file added', got.length === 1 && /: 4 new messages, 2 changes in Bookings, 1 file added\./.test(got[0].text), J(got.map(m => m.text)));
    const all = org.mail.map(m => m.subject + m.text + m.html).join(' ');
    ok('…not a word of the team\'s: no message, no title, no team name, no person\'s name or address but the recipient\'s own', got.length === 1 && !/TEAM-SECRET|ada\.digest|cara\.digest/.test(all), J(got));
    ok('…with a link that turns it off, also as the mail apps\' one-click unsubscribe', got.length === 1 && /Turn it off: https:\/\/vdex\.crowmade\.app\/org\/digest-off\?k=v1\./.test(got[0].text) && got[0].headers && got[0].headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click' && /^<https:\/\/vdex\.crowmade\.app\/org\/digest-off\?k=/.test(got[0].headers['List-Unsubscribe']), J(got[0] && got[0].headers));
    ok('…and a member who chose weekly gets nothing yet; the admin, who did not ask, nothing at all', to(cara).length === 0 && to(ada).length === 0, J([to(cara).length, to(ada).length]));

    await later(DAY + HOUR); await run();
    ok('a day with nothing new sends nothing', to(bea).length === 1, J(to(bea).length));

    // the alarm that queues a digest sends it in seconds, not at the team's next alarm (about a day on)
    await ada.say('g', 'TEAM-SECRET soon', { after: ada.rooms.g });
    await later(DAY + HOUR); await org.alarm({ team: ada.tid }); await org.flush(); await org.settle();
    got = to(bea);
    ok('the digest the alarm queues goes out seconds later, not a day later at the next alarm', got.length === 2 && /: 1 new message\./.test(got[1].text), J(got.map(m => m.text)));

    // no room today: it waits, and the next counts everything since the last one sent
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '0' } });
    await ada.say('g', 'TEAM-SECRET three', { after: ada.rooms.g });
    await later(DAY + HOUR); await run();
    ok('with no room in the day\'s share of digests nothing is sent…', to(bea).length === 2, J(to(bea).length));
    const kept = await bea.api('GET', T + '/digest'), change = await cara.api('POST', T + '/digest', { how: 'daily', email: cara.email }), caraNow = await cara.api('GET', T + '/digest');
    ok('…switched off (share 0), the rows already there are left alone: still on, simply not sent; a change to daily or weekly is refused (`digest-off`)', kept.body.digest.how === 'daily' && kept.body.digest.open === false && change.status === 409 && change.body.error === 'digest-off' && caraNow.body.digest.how === 'weekly' && (await org.peek({ team: ada.tid })).count.digest === 2, J([kept.body, change, caraNow.body]));
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '10' } });
    await ada.say('g', 'TEAM-SECRET four', { after: ada.rooms.g });
    await later(DAY + HOUR); await run();
    got = to(bea);
    ok('…and the next day\'s says everything since the last one that went (2 new messages)', got.length === 3 && /: 2 new messages\./.test(got[2].text), J(got.map(m => m.text)));

    // weekly, and only what the member can see
    await later(5 * DAY); await run();
    got = to(cara);
    ok('the weekly one comes a week on, counting only what that member can see (no bookings page: neither the booking nor its chat)', got.length === 1 && /: 7 new messages, 1 file added\./.test(got[0].text) && !/booking/.test(got[0].text), J(got.map(m => m.text)));

    // one click off
    const link = /Turn it off: (\S+)/.exec(to(bea)[2].text)[1], u = new URL(link);
    const page = await org.fetch(u.pathname + u.search, { raw: true }), still = (await bea.api('GET', T + '/digest')).body.digest.how;
    ok('the link\'s page shows one button and changes nothing by itself (mail scanners open links)', page.status === 200 && /Turn off the summary/.test(page.body.toString()) && still === 'daily', J([page.status, still]));
    const bad = await org.fetch('/org/digest-off?k=v1.AAAA.' + 'A'.repeat(43), { method: 'POST', body: '' });
    ok('…a link that is not the server\'s does nothing (not-found)', bad.status === 404, J(bad));
    const off = await org.fetch(u.pathname + u.search, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, raw: true });
    r = await bea.api('GET', T + '/digest');
    ok('one click (the button, or the mail app\'s one-click post) turns it off', off.status === 200 && /The summary is off/.test(off.body.toString()) && r.body.digest.how === 'off', J([off.status, r.body]));
    await ada.say('g', 'TEAM-SECRET five', { after: ada.rooms.g });
    await later(DAY + HOUR); await run();
    ok('…and nothing more is sent', to(bea).length === 3, J(to(bea).length));
    // a digest already queued when the member turns it off is not sent
    await bea.api('POST', T + '/digest', { how: 'daily', email: bea.email });
    await ada.say('g', 'TEAM-SECRET six', { after: ada.rooms.g });
    await later(DAY + HOUR);
    const q = await org.alarm({ team: ada.tid }), qd = (await org.peek({ team: ada.tid })).count.mailq;
    r = await bea.api('POST', T + '/digest', { how: 'off' });
    await org.flush(); await org.settle();
    ok('a digest queued when the member turns it off is dropped, not sent', qd === 1 && r.status === 200 && to(bea).length === 3 && (await org.peek({ team: ada.tid })).count.mailq === 0, J([q, qd, r.status, to(bea).length]));
    const peek = await org.peek({ team: ada.tid });
    ok('the server keeps an address only for a member whose digest is on (sealed)', peek.count.digest === 1, J(peek.count));
    const logs = org.logs.filter(l => /TEAM-SECRET|digest@example/.test(l.message));
    ok('nothing it did wrote a word of content or an address to the log', logs.length === 0, J(logs));
    await ui(org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();

// The Team page's Email summary card (js/org/digest.js).
async function ui(org) {
  const { chromium } = require('playwright'), B = require(path.join(REPO, 'tests/org-browser.cjs'));
  await org.set({ skew: 0, reset: true, vars: VARS, limits: ROOMY });
  const browser = await chromium.launch();
  try {
    const a = await B.device(browser);
    await B.startTeam(org, a, 'ada.digestui@example.com');
    await a.page.evaluate(() => O.stub('digest'));
    const read = () => a.page.evaluate(() => { const c = document.querySelector('#org-stub .org-digest'); const s = c && c.querySelector('select[data-digest]'); return c ? { hidden: c.hidden, value: s ? s.value : null, options: s ? [...s.options].map(o => o.value) : [], closed: !!c.querySelector('.org-digest-closed') } : null; });
    const asked = () => a.page.evaluate(() => O.team._.req('digest').then(r => r.digest));
    // Switched off (ORG_DIGESTS_PER_DAY unset): the card is not offered.
    for (let i = 0; i < 30; i++) await sleep(100);
    let x = await read(), d0 = await asked();
    ok('while the service sends no summaries (ORG_DIGESTS_PER_DAY unset) the Team page does not offer it: the card is hidden', !!x && x.hidden === true && d0.open === false, J([x, d0]));
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '10' } });
    await a.page.evaluate(() => O.stub('digest'));
    x = null; for (let i = 0; i < 100 && !(x && x.value); i++) { x = await read(); await sleep(100); }
    ok('once it is on, the Email summary card shows the member\'s choice: off at first, with every choice', x && !x.hidden && x.value === 'off' && J(x.options) === J(['off', 'daily', 'weekly']), J(x));
    await a.page.selectOption('#org-stub select[data-digest]', 'weekly');
    for (let i = 0; i < 100; i++) { x = await read(); if (x && x.value === 'weekly') break; await sleep(100); }
    const server = await asked();
    ok('choosing Once a week sends it with the device\'s own address, and the card says nothing of summaries not being sent', server.how === 'weekly' && x.value === 'weekly' && !x.closed, J([server, x]));
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: null } });
    await a.page.evaluate(() => O.stub('digest'));
    x = null; for (let i = 0; i < 100 && !(x && x.value); i++) { x = await read(); await sleep(100); }
    ok('switched off again, a member who had it on sees it, that Vdex is not sending summaries just now, and only how to turn it off', x && !x.hidden && x.value === 'weekly' && x.closed && J(x.options) === J(['off', 'weekly']), J(x));
    ok('no page error', a.errors.length === 0, J(a.errors));
  } finally { await browser.close(); }
}
