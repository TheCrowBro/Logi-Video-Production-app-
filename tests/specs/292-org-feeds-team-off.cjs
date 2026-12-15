// Vdex for Organisations, calendar links turned off for a whole team (an owner's decision after B4c, idea 17;
// docs/organisations-design.md §15.16): the team's admin may turn every person's calendar feed off. The choice is sent
// signed by an admin's device; the server then deletes every feed of the team, refuses to turn one on, renew or write
// one, and serves none; the card says the admin turned them off. Allowed again, people may opt in again, and nothing
// comes back by itself. Through the real routes of the real Worker, and on real devices.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const CAL = (s = 'Booked') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vdex//Team feed//EN\r\nBEGIN:VEVENT\r\nUID:x@vdex.app\r\nDTSTART:20300101T090000Z\r\nDTEND:20300101T170000Z\r\nSUMMARY:${s}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

(async () => {
  let org = null;
  /* ---------------- the server ---------------- */
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const ada = await org.person('ada.feedoff@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const member = async (email, pages) => { const inv = await ada.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p; };
    const bea = await member('bea.feedoff@example.com', ['bookings']), cy = await member('cy.feedoff@example.com', ['crew']);
    const get = (k, ip = '10.66.0.1') => org.fetch('/org/cal/' + ada.tid + '/' + k, { raw: true, ip });
    const signed = async (p, off, at = org.now()) => ({ do: 'team', off, at, sig: await p.dev.sign('feeds', { t: p.tid || ada.tid, off, at }) });

    const bOn = await bea.api('POST', T + '/feed', { do: 'on' }); await bea.api('POST', T + '/feed', { do: 'put', text: CAL('bea') });
    const cOn = await cy.api('POST', T + '/feed', { do: 'on' }); await cy.api('POST', T + '/feed', { do: 'put', text: CAL('cy') });
    ok('(two members\' feeds are on and served)', (await get(bOn.body.k, '10.66.0.2')).status === 200 && (await get(cOn.body.k, '10.66.0.3')).status === 200);
    const look0 = await bea.api('GET', T + '/feed');
    ok('while calendar links are allowed, a member\'s look says nothing of the team\'s choice', look0.status === 200 && look0.body.feed.teamOff === undefined, J(look0));

    const notAdmin = await bea.api('POST', T + '/feed', { ...(await signed(bea, true)) });
    ok('only an admin turns calendar links off for the team (a member: forbidden)', notAdmin.status === 403, J(notAdmin));
    const unsigned = await ada.api('POST', T + '/feed', { do: 'team', off: true, at: org.now(), sig: 'A'.repeat(86) });
    const shaky = await ada.api('POST', T + '/feed', { do: 'team', off: 'yes', at: org.now(), sig: 'A'.repeat(86) });
    ok('an admin\'s choice is taken only signed by their device (forbidden), and only as a yes or no (bad-request)', unsigned.status === 403 && shaky.status === 400, J([unsigned.status, shaky.status]));
    ok('(nothing was deleted by those)', (await org.peek({ team: ada.tid })).count.feeds === 2);

    const first = await signed(ada, true);
    const off = await ada.api('POST', T + '/feed', first);
    const left = (await org.peek({ team: ada.tid })).count.feeds;
    const g1 = await get(bOn.body.k, '10.66.0.4'), g2 = await get(cOn.body.k, '10.66.0.5');
    ok('turned off by the admin: every feed of the team is deleted on the server at once, and no address answers', off.status === 200 && off.body.feed.teamOff === true && !left && g1.status === 404 && g2.status === 404, J([off.status, off.body, left, g1.status, g2.status]));
    const look1 = await bea.api('GET', T + '/feed');
    ok('a member\'s look says their feed is off and the team\'s admin turned calendar links off', look1.status === 200 && look1.body.feed.on === false && look1.body.feed.teamOff === true, J(look1));
    const tries = await Promise.all([{ do: 'on' }, { do: 'renew' }, { do: 'put', text: CAL('again') }].map(b => bea.api('POST', T + '/feed', b)));
    ok('while off, no one can turn a feed on, renew or write one (feeds-off)', tries.every(x => x.status === 409 && x.body.error === 'feeds-off'), J(tries.map(x => [x.status, x.body.error])));
    const adaOwn = await ada.api('POST', T + '/feed', { do: 'on' });
    ok('…not even the admin\'s own', adaOwn.status === 409 && adaOwn.body.error === 'feeds-off', J(adaOwn));
    const stillOff = await bea.api('POST', T + '/feed', { do: 'off' });
    ok('…and Turn off still answers', stillOff.status === 200, J(stillOff));
    const replay = await ada.api('POST', T + '/feed', first);
    ok('a signed choice sent again is refused (replay)', replay.status === 409 && replay.body.error === 'replay', J(replay));

    const allow = await ada.api('POST', T + '/feed', await signed(ada, false, org.now() + 5));
    const look2 = await bea.api('GET', T + '/feed');
    ok('allowed again: nothing comes back by itself (each feed is still off)', allow.status === 200 && allow.body.feed.teamOff === undefined && look2.body.feed.on === false && look2.body.feed.teamOff === undefined && !(await org.peek({ team: ada.tid })).count.feeds, J([allow.status, allow.body, look2.body]));
    const again = await bea.api('POST', T + '/feed', { do: 'on' }), put = await bea.api('POST', T + '/feed', { do: 'put', text: CAL('bea again') });
    ok('…and each person may turn theirs on again', again.status === 200 && put.status === 200 && (await get(again.body.k, '10.66.0.6')).status === 200, J([again.status, put.status]));

    // The order is the server's, not each device's clock: an admin's device a few minutes fast does not block a change from
    // a device with the right time; one far off the server's clock is refused (clock), so it cannot block every later one.
    const fastB = await signed(ada, true, org.now() + 4 * 60e3), fast = await ada.api('POST', T + '/feed', fastB);
    const right = await ada.api('POST', T + '/feed', await signed(ada, false, org.now()));
    ok('a choice from a device a few minutes fast is taken, and one from a device with the right time right after it is too (not refused as replay)', fast.status === 200 && fast.body.feed.teamOff === true && right.status === 200 && right.body.feed.teamOff === undefined, J([fast.status, fast.body, right.status, right.body]));
    const ahead = await ada.api('POST', T + '/feed', await signed(ada, true, org.now() + 365 * 864e5)), behind = await ada.api('POST', T + '/feed', await signed(ada, true, org.now() - 20 * 60e3));
    const after = await ada.api('POST', T + '/feed', await signed(ada, true, org.now()));
    ok('a choice dated far from the server\'s clock (a year ahead, or twenty minutes old) is refused (clock), and does not block the next', ahead.status === 409 && ahead.body.error === 'clock' && behind.status === 409 && behind.body.error === 'clock' && after.status === 200 && after.body.feed.teamOff === true, J([ahead.status, ahead.body, behind.status, behind.body, after.status, after.body]));
    await ada.api('POST', T + '/feed', await signed(ada, false, org.now() + 1));
    const twice = await ada.api('POST', T + '/feed', fastB);
    ok('…and a signed choice sent again while still near the server\'s clock is still refused (replay)', twice.status === 409 && twice.body.error === 'replay' && (await bea.api('GET', T + '/feed')).body.feed.teamOff === undefined, J([twice.status, twice.body]));
  } catch (err) {
    ok('the server part ran without crashing — ' + ((err && err.stack) || err), false);
  } finally {
    if (org) await org.stop(); org = null;
  }

  /* ---------------- the card ---------------- */
  const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.feedoffd@example.com');
    await B.joinTeam(org, a, b, 'bea.feedoffd@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const memberSees = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-feed'); return c && c.querySelector('[data-feed-on]') ? { team: !!c.querySelector('[data-feed-team]') } : null; }), 10000);
    ok('a member\'s card has Turn on, and no choice for the whole team', !!memberSees && !memberSees.team, memberSees);
    // the member turns theirs on, from the card
    await b.page.click('[data-feed-on]'); await b.page.waitForSelector('#org-feed-sure'); await b.page.check('#org-feed-sure'); await tap(b, 'Turn on');
    const addr = await until(() => b.page.evaluate(() => { const i = document.querySelector('[data-feed-addr]'); return i ? i.value : null; }), 10000);
    const tid = await b.page.evaluate(() => O.team.tid), k = String(addr || '').split('/').pop();
    ok('(the member\'s feed is on and served)', (await org.fetch('/org/cal/' + tid + '/' + k, { raw: true, ip: '10.67.0.1' })).status === 200);

    const adminBtn = await until(() => a.page.evaluate(() => { const x = document.querySelector('.org-feed [data-feed-team="off"]'); return x && !x.disabled ? x.textContent : null; }), 10000);
    ok('an admin\'s card has "For the whole team" with Turn calendar links off', /Turn calendar links off/.test(adminBtn || ''), adminBtn);
    await a.page.click('.org-feed [data-feed-team="off"]'); await a.page.waitForSelector('.sheet .btn.primary');
    const warn = await a.page.evaluate(() => [...document.querySelectorAll('.sheet')].pop().textContent);
    ok('before it is done, the admin is told every feed is deleted and people can turn theirs on again later', /deleted/.test(warn) && /allow them again/.test(warn), warn);
    await tap(a, 'Turn off for everyone');
    const allowBtn = await until(() => a.page.evaluate(() => { const x = document.querySelector('.org-feed [data-feed-team="on"]'); return x ? x.textContent : null; }), 10000);
    const served = await org.fetch('/org/cal/' + tid + '/' + k, { raw: true, ip: '10.67.0.2' });
    ok('turned off: the member\'s address stops at once, and the admin\'s card offers to allow them again', served.status === 404 && /Allow calendar links again/.test(allowBtn || ''), J([served.status, allowBtn]));

    await b.page.evaluate(async () => { await window.logiGo('bookings'); await window.logiGo('team'); });
    const barred = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-feed'); const p = c && c.querySelector('[data-feed-barred]'); return p ? { text: p.textContent, on: !!c.querySelector('[data-feed-on]'), addr: !!c.querySelector('[data-feed-addr]'), kept: localStorage.getItem('vdex-org-feed:' + O.team.tid) } : null; }), 10000);
    ok('the member\'s card says the team\'s admin has turned calendar links off, with no Turn on, and the device forgets the address', !!barred && /team’s admin has turned calendar links off/.test(barred.text) && !barred.on && !barred.addr && barred.kept === null, barred);
    const sneaky = await b.page.evaluate(async () => { const m = await import('./js/org/feed.js'); try { await O.team._.req('feed', { body: { do: 'on' } }); return 'taken'; } catch (e) { return e.code; } });
    ok('…and a device that asks anyway is refused by the server', sneaky === 'feeds-off', sneaky);

    await a.page.click('.org-feed [data-feed-team="on"]'); await a.page.waitForSelector('.sheet .btn.primary'); await tap(a, 'Allow');
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-feed [data-feed-team="off"]')), 10000);
    await b.page.evaluate(async () => { await window.logiGo('bookings'); await window.logiGo('team'); });
    const back = await until(() => b.page.evaluate(() => { const c = document.querySelector('.org-feed'); const x = c && c.querySelector('[data-feed-on]'); return x && !x.disabled && !c.querySelector('[data-feed-barred]') ? c.innerText : null; }), 10000);
    ok('allowed again: the member\'s card is off, with Turn on (nothing came back by itself)', !!back && /Off\./.test(back), back);
  } catch (e) { ok('the card part ran without crashing: ' + (e && e.stack || e), false); }
  finally { await browser.close().catch(() => {}); if (org) await org.stop(); }
})();
