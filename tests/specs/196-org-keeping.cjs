// Vdex for Organisations, how long a team's things are kept (idea 25): the admin chooses how long the server keeps chat
// messages, files sent in chats, and archived bookings' notes, each within the privacy notice's longest (while the team
// exists, the default). The team's alarm deletes what is older, by the times the server already holds: it opens nothing.
// Through the real routes of the real Worker in workerd (tests/org-harness.cjs). A "day" of keeping is made one second
// long here (the limit keepDayMs), so the cases need no months of clock and nothing else of the team's clock moves.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const SEC = 1000;

// The Team page's Keeping card (js/org/keeping.js), on an admin's and a member's screen.
async function ui(org) {
  const { chromium } = require('playwright'), B = require(path.join(REPO, 'tests/org-browser.cjs'));
  const browser = await chromium.launch();
  try {
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.keepui@example.com');
    await B.joinTeam(org, a, b, 'bea.keepui@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(() => O.stub('keeping'));
    const read = d => d.page.evaluate(() => { const c = document.querySelector('#org-stub .org-keep'); return c ? { lines: [...c.querySelectorAll('.org-keep-line')].map(x => x.textContent), selects: c.querySelectorAll('select').length, save: !!c.querySelector('[data-keep-save]') } : null; });
    let r = await (async () => { for (let i = 0; i < 100; i++) { const x = await read(a); if (x && x.lines.length) return x; await sleep(100); } return read(a); })();
    ok('the Keeping card says, for each kind, that the team keeps it while it exists (the admins\' activity log a year: spec 221); the admin has a choice for each, and Save', r && r.lines.join('|') === 'Chat messages: kept while the team exists.|Photos and files in chats: kept while the team exists.|Notes of archived bookings: kept while the team exists.|The activity log (admins only): deleted 1 year after they were written.' && r.selects === 4 && r.save, J(r));
    r = await (async () => { for (let i = 0; i < 100; i++) { const x = await read(b); if (x && x.lines.length) return x; await sleep(100); } return read(b); })();
    ok('…a member sees the same lines and no choice', r && r.lines.length === 4 && r.selects === 0 && !r.save, J(r));
    await a.page.selectOption('#org-stub select[data-keep="chat"]', '90'); await a.page.selectOption('#org-stub select[data-keep="arch"]', '1825');
    await a.page.click('#org-stub [data-keep-save]');
    const got = await (async () => { for (let i = 0; i < 100; i++) { const x = await read(a); if (x && /90 days/.test(x.lines[0])) return x; await sleep(100); } return read(a); })();
    ok('the admin\'s Save is sent signed and taken: chat deleted 90 days after it was last written, archived notes after 5 years', got && got.lines[0] === 'Chat messages: deleted 90 days after they were last written.' && got.lines[2] === 'Notes of archived bookings: deleted 5 years after the booking was archived.', J(got));
    await b.page.evaluate(() => O.stub('keeping')); r = await (async () => { for (let i = 0; i < 100; i++) { const x = await read(b); if (x && /90 days/.test(x.lines.join())) return x; await sleep(100); } return read(b); })();
    ok('…and a member\'s card says so', r && r.lines[0] === 'Chat messages: deleted 90 days after they were last written.', J(r));
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, J(d.errors));
  } finally { await browser.close(); }
}

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: { ...ROOMY, keepDayMs: SEC } });
    const { proto, keys } = org.K;
    const ada = await org.person('ada.keep@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    // a member, Bea, with Bookings
    const inv = await ada.invite('bea.keep@example.com', ['bookings']), bea = await org.person('bea.keep@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();
    const peek = () => org.peek({ team: ada.tid });
    const keep = (who, body) => who.api('POST', T + '/keep', body);
    const signed = async (who, set) => { const at = org.now(); return { set, at, sig: await who.dev.sign('keep', { t: ada.tid, set, at }) }; };

    ok('the choices are the privacy notice\'s: chat and files 30 days to 3 years, archived notes 1 to 7 years, 0 meaning while the team exists', proto.KEEP && J(proto.KEEP.chatDays) === '[0,30,90,180,365,730,1095]' && J(proto.KEEP.filesDays) === '[0,30,90,180,365,730,1095]' && J(proto.KEEP.archDays) === '[0,365,730,1095,1825,2555]', J(proto.KEEP));
    r = await bea.api('GET', T + '/keep');
    ok('every member can see how long the team keeps things: at first, everything while the team exists (and the admins\' activity log a year: spec 220)', r.status === 200 && J(r.body.keep) === J({ chat: 0, files: 0, arch: 0, act: 365 }), J(r));

    // what the team holds: old words in the general chat, a file in a booking's chat, a booking archived
    const room = 'b.' + (await keys.blindOf(ada.ring.bookings.blind, 'booking:b1'));
    await ada.push('booking:b1', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2020-01-01' });
    const old1 = await bea.say('g', 'TEAM-SECRET old words'), up = await ada.upload(room, new Uint8Array(5000).fill(3)), withFile = await ada.say(room, 'TEAM-SECRET the file', { files: [up.meta] });
    const arch = await ada.push('booking:b2', { id: 'b2', title: 'TEAM-SECRET archived', date: '2020-02-02' }), noteK = await keys.blindOf(ada.ring.bookings.blind, 'arch:b2'), note = await ada.push('arch:b2', { id: 'b2', title: 'TEAM-SECRET archived', at: 1 });
    const b2 = arch.item.k, at = org.now(), v = 0, body = { k: b2, how: 'drive', size: 100, at, v, keys: [noteK] };
    const archived = await ada.api('POST', T + '/archive', { ...body, sig: await ada.dev.sign('archive', { t: ada.tid, ...body }) });
    await ada.push('booking:b2', null, { gone: true });
    ok('a booking\'s archive names its note\'s key with it, signed (so the note can go when the team\'s rule says)', old1.status === 200 && withFile.status === 200 && note.result && note.result.ok && archived.status === 200 && noteK === note.item.k, J([old1.status, withFile.status, archived.body]));
    const unsignedKeys = await ada.api('POST', T + '/archive', { k: b2, how: 'drive', size: 100, at, v, keys: ['Q'.repeat(22)], sig: (await ada.dev.sign('archive', { t: ada.tid, k: b2, how: 'drive', size: 100, at, v })).sig });
    ok('…keys not under the signature are refused (forbidden)', unsignedKeys.status === 403, J(unsignedKeys));
    const noKeysBody = { k: b2, how: 'drive', size: 100, at, v }, noKeys = await ada.api('POST', T + '/archive', { ...noKeysBody, sig: await ada.dev.sign('archive', { t: ada.tid, ...noKeysBody }) });
    ok('…and an archive that names no note keys (a build from before the keeping rule) is refused (bad-request), so no archived note outlives the rule', noKeys.status === 400 && noKeys.body.error === 'bad-request', J(noKeys));

    // nothing is deleted while the team keeps everything
    await sleep(3 * SEC); await org.alarm({ team: ada.tid });
    let p0 = await peek();
    ok('while the team keeps everything, the alarm deletes nothing however old it is', p0.count.msgs === 2 && p0.count.files === 1 && p0.count.recs === 3, J(p0.count));

    // who may set it, and how
    const s1 = await signed(ada, { chat: 30, files: 0, arch: 0 });
    const byMember = await keep(bea, await signed(bea, { chat: 30, files: 0, arch: 0 })), unsigned = await keep(ada, { ...s1, sig: (await signed(ada, { chat: 90, files: 0, arch: 0 })).sig }), odd = await keep(ada, await signed(ada, { chat: 31, files: 0, arch: 0 })), short = await keep(ada, await signed(ada, { chat: 0, files: 7, arch: 0 }));
    ok('only the admin sets it, signed by the admin\'s device: a member is forbidden, a signature over other values is forbidden, a value not offered is bad-request', byMember.status === 403 && unsigned.status === 403 && odd.status === 400 && short.status === 400, J([byMember.status, unsigned.status, odd.status, short.status]));

    // chat: 30 days
    const set = await keep(ada, await signed(ada, { chat: 30, files: 0, arch: 0 }));
    ok('the admin sets chat messages to 30 days', set.status === 200 && J(set.body.keep) === J({ chat: 30, files: 0, arch: 0, act: 365 }), J(set));
    await sleep(31 * SEC);
    const fresh = await bea.say('g', 'TEAM-SECRET new words', { after: bea.rooms.g });
    const u0 = (await peek()).usage, v0 = (await ada.api('GET', T + '/room/g')).body.v;
    await org.alarm({ team: ada.tid });
    let p1 = await peek();
    const g = await bea.api('GET', T + '/room/g'), b = await ada.api('GET', T + '/room/' + room), chunk = await ada.api('GET', T + '/files/' + up.fid + '/0');
    ok('after 30 days the alarm deletes the messages last written before then, and keeps the newer ones', fresh.status === 200 && g.status === 200 && g.body.msgs.map(m => m.id).join() === fresh.id && b.status === 200 && b.body.msgs.length === 0, J([g.body.msgs.map(m => m.id), b.body]));
    ok('…a deleted message\'s files go with it: out of the bucket, and their room given back', p1.count.files === 0 && chunk.status === 404 && p1.usage.files === 0 && p1.usage.text < u0.text, J([p1.count, p1.usage, u0]));
    ok('…and each room\'s change counter moves, so an archive copy made before is not taken as the room as it is', g.body.v > v0, J([v0, g.body.v]));
    const st = await bea.sync(), gRoom = st.body.rooms.find(x => x.room === 'g');
    ok('…the unread counts are made afresh for what is left (1 new message by another member for Ada, none for Bea)', (await ada.sync()).body.rooms.find(x => x.room === 'g').n === 1 && gRoom && gRoom.n === 0, J(st.body.rooms));

    // files: 30 days, chat kept
    await keep(ada, await signed(ada, { chat: 0, files: 30, arch: 0 }));
    const up2 = await ada.upload('g', new Uint8Array(7000).fill(5)), m2 = await ada.say('g', 'TEAM-SECRET a photo', { files: [up2.meta], after: ada.rooms.g || [0, '', ''] });
    await sleep(31 * SEC);
    const up3 = await ada.upload('g', new Uint8Array(3000).fill(6)), m3 = await ada.say('g', 'TEAM-SECRET another photo', { files: [up3.meta], after: ada.rooms.g });
    await org.alarm({ team: ada.tid });
    const p2 = await peek(), c2 = await ada.api('GET', T + '/files/' + up2.fid + '/0'), c3 = await ada.api('GET', T + '/files/' + up3.fid + '/0'), g2 = await ada.api('GET', T + '/room/g');
    ok('files kept 30 days: an older file is deleted (its chunks 404) and its message stays; a newer one stays', m2.status === 200 && m3.status === 200 && c2.status === 404 && c3.status === 200 && p2.files.length === 1 && p2.files[0].fid === up3.fid && g2.body.msgs.some(m => m.id === m2.id), J([c2.status, c3.status, p2.files]));

    // archived notes: 365 days
    await keep(ada, await signed(ada, { chat: 0, files: 0, arch: 365 }));
    await sleep(366 * SEC / 100); // (not yet)
    await org.alarm({ team: ada.tid });
    let fromScratch = await bea.api('GET', T + '/sync?since=');
    ok('an archived booking\'s note stays until its days are up', fromScratch.body.recs.some(x => x.k === noteK), J(fromScratch.body.recs.map(x => x.k)));
    await org.set({ limits: { keepDayMs: 10 } });
    await org.alarm({ team: ada.tid });
    fromScratch = await bea.api('GET', T + '/sync?since=');
    const p3 = await peek();
    const b1k = await keys.blindOf(ada.ring.bookings.blind, 'booking:b1');
    ok('…then the alarm deletes the note and the booking\'s tombstone from the server: a device that syncs from the start no longer gets them (and still gets the rest)', !fromScratch.body.recs.some(x => x.k === noteK || x.k === b2) && fromScratch.body.recs.some(x => x.k === b1k), J([fromScratch.body.recs.map(x => x.k), p3.count]));
    ok('the room of the archived booking stays closed (its archive row is kept)', (await ada.api('GET', T + '/room/b.' + b2)).status === 404);
    const logs = org.logs.filter(l => /TEAM-SECRET|keep\.example/.test(l.message));
    ok('nothing it did wrote a word of content or an address to the log', logs.length === 0, J(logs));
    await ui(org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();
