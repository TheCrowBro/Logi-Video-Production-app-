// Vdex for Organisations, the server's own costs (docs/organisations-design.md §10.8, §16): what a team's devices can
// make the server do, and pay for, beyond the requests counted against the team's day. Each case is a way the final
// security and cost review found to run up the bill, made through the real routes of the real Worker in workerd
// (tests/org-harness.cjs), and shown bounded: socket frames have a budget and marks count against the day; an admin's
// reads past the day have an allowance of their own, and a sync reads no table whole; Buy tickets are one at a time;
// no chunk is left in the bucket that no file row counts; a push counts its items; a sync loads no more than its page.
// Needs `npm ci --prefix cloudflare`. The attacks of SEC-01 to SEC-06 are spec 139-org-abuse.
const path = require('path'), http = require('http');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const WRITES = { message: 8, deletion: 6, changed: 104, marks: 58 }; // the most rows each may write (marks: one in each of 29 rooms)
const J = v => String(JSON.stringify(v)).slice(0, 400);

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  const adminOf = async (org, email, opts) => { const a = await org.person(email, opts); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
  const memberOf = async (org, admin, email, pages, opts) => { const inv = await admin.invite(email, pages, { mail: false }), p = await org.person(email, opts); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync(); await admin.admit(p.req); await p.joined(); p.cursor = ''; return Object.assign(p, { inv }); };
  try {
    /* ---------------- the design and the owner's guide say what bounds the cost (review 6, 11; §10.8, §16) ---------------- */
    {
      const fs = require('fs'), read = f => fs.readFileSync(path.join(REPO, f), 'utf8');
      const design = read('docs/organisations-design.md'), guide = read('docs/organisations.md'), proto = read('js/org/proto.js');
      const part = (from, to) => design.slice(design.indexOf(from), design.indexOf(to, design.indexOf(from)));
      const s108 = part('### 10.8 ', '### 10.9 '), s16 = part('## 16. ', '## 17. ');
      const KEYS = ['socketFramesBurst', 'socketFramesPerSecond', 'rotatesPerDay', 'unreadCounted', 'writesPerRequest', 'writeBytesPerRequest', 'adminReadsDay', 'buyTicketsDay', 'seatSubsMax'];
      const unnamed = KEYS.filter(k => !new RegExp('\\b' + k + ':').test(proto) || !s108.includes('`' + k + '`'));
      ok('§10.8 names every limit the cost review added, as it is in proto.js LIMITS', unnamed.length === 0, J(unnamed));
      // The cost table after X4G (unread counts kept, frames that are not marks closed): every team's worst case at its
      // caps costs less than it pays, an unpaid trial a few USD; the two terms that did not are named as bounded.
      const rowOf = name => { const r = s16.split('\n').find(l => l.startsWith('| ' + name + ' |')); return r ? r.split('|').map(c => c.trim()) : null; };
      const usd = c => { const m = /about ([\d,.]+)/.exec(c || ''); return m ? Number(m[1].replace(/,/g, '')) : NaN; };
      const worst = ['Paid, worst case its admin can make (10 seats)', 'Heavy, worst case a paying admin can make: reads', 'Heavy, worst case a paying admin can make: writes'].map(rowOf);
      const pays = r => { const m = /against about ([\d,]+) it pays/.exec(r[3]); return m ? Number(m[1].replace(/,/g, '')) : NaN; };
      const unpaidRow = rowOf('Unpaid, started by an outsider');
      ok('§16.3 is the monthly cost of a team with the limits as they are: each worst case at its caps costs less than it pays, an unpaid trial a few USD, and the two terms the review found (unread counts, socket frames) are bounded', /USD a month/.test(s16) && !/No\s+team can cost more than it pays/.test(s16) && worst.every(r => r && usd(r[3]) < pays(r)) && !!unpaidRow && usd(unpaidRow[3]) <= 5 && /\*\*A room's unread count\*\* is kept for each member and room/.test(s16) && /`1008 bad-frame`/.test(s16) && !/does not yet bound them/.test(s16), J([worst.map(r => r && [usd(r[3]), pays(r)]), unpaidRow && usd(unpaidRow[3])]));
      // The rows written that the figures count with are the most the cases below allow (WRITES), and the prices say whose page they are from and when they were read.
      const said = name => Number((/^\d+/.exec((rowOf(name) || [])[2] || '') || [])[0]);
      ok('§16.3 counts with the rows written this spec holds, names Cloudflare\'s pages and the day they were read, and the price of R2 storage from 2027; the kept counts\' index is named as it is made', said('A message') === WRITES.message && said('50 changed records in one push') === WRITES.changed && said('A read mark that moves') * 29 === WRITES.marks && said('A deletion') + 1 === WRITES.deletion && /all read on \d+ \w+ 20\d\d/.test(s16) && ['/workers/platform/pricing/', '/durable-objects/platform/pricing/', '/r2/pricing/', '/observability/pricing/'].every(u => s16.includes(u)) && s16.includes('0.0185 USD a GB-month') && !design.includes('`unread_room`') && design.includes('`unread_by_room`'), J([rowOf('A message'), rowOf('A deletion')]));
      // The ten-seat worst case counts what those rows can come to: a message deleted while a member has it unread, and then passed by their mark, costs that member both.
      const each = (WRITES.deletion - 5) + WRITES.marks / 29, rowsUsd = Number((/rows written \(about (\d+)\)/.exec(worst[0][4]) || [])[1]);
      ok('§16.3\'s ten-seat worst case counts every message deleted unread and then passed by each member\'s mark (one row and two), with the day\'s changed records', new RegExp('costs each member at most ' + each + ' rows').test(s16) && rowsUsd >= 30 * (200e3 * WRITES.changed / 50 + 34e3 * (WRITES.message + 5) + 340e3 * each) / 1e6, J([each, rowsUsd]));
      // B1's ideas: each names what it adds, and each worst case with it still costs less than the team pays.
      const b1 = (s16.split("What B1's ideas add")[1] || '').split('The two terms')[0], b1Pairs = [...b1.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      ok('§16.3 says what B1\'s ideas add (keeping, extra storage, the email summary), each still costing less than the team pays', /\*\*Keeping \(idea 25/.test(b1) && /\*\*Extra storage \(idea 24/.test(b1) && /\*\*The email summary \(idea 19/.test(b1) && b1Pairs.length >= 3 && b1Pairs.every(([c, p]) => c < p), J(b1Pairs));
      const b2 = (s16.split("What B2's roles add")[1] || '').split('The two terms')[0], b2Pairs = [...b2.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      ok('§16.3 says what B2\'s roles add (shared bookings, at most one full list a minute), still costing less than the team pays', /\*\*Shared bookings \(idea 4/.test(b2) && /sharesAllEvery/.test(b2) && b2Pairs.length >= 2 && b2Pairs.every(([c, p]) => c < p), J(b2Pairs));
      // The owner's decision of 10 December: booking chats for freelancers and guests, each key change within rotatesPerDay.
      const bc = (b2.split('**Booking chats for freelancers and guests')[1] || '').split('\n\n')[0], bcPairs = [...bc.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      const rotCap = /rotatesPerDay: (\d+)/.exec(proto), perMember = /sharesPerMember: (\d+)/.exec(proto);
      ok('§16.3 says what booking chats for freelancers and guests add (a lookup of their shared rooms, older messages sealed again once, a key change within rotatesPerDay putting their shares again), still costing less than the team pays', !!bc && !!rotCap && bc.includes('`rotatesPerDay` (' + rotCap[1] + ')') && !!perMember && bc.includes('at most ' + perMember[1] + ' a freelancer') && /reseal|sealed again once/.test(bc) && bcPairs.length >= 3 && bcPairs.every(([c, p]) => c < p), J(bcPairs));
      const teamJs = read('cloudflare/org/team.mjs');
      ok('…and that the admin\'s device asks a shared room only when its number or change counter moved, reading only the messages not yet sealed with the room\'s key, through an index of those alone (as team.mjs has it)', /change counter moved/.test(bc) && /an index of those alone/.test(bc) && /CREATE INDEX IF NOT EXISTS msgs_unkeyed ON msgs \(room, seq\) WHERE \(f & 2\) = 0/.test(teamJs) && /AND \(f & 2\) = 0/.test(teamJs), bc.slice(0, 300));
      const b2a = (s16.split("What B2's activity log adds")[1] || '').split('The two terms')[0], b2aPairs = [...b2a.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      const actCaps = /activityRows: (\d+), activityBytes: (\d+) \* MiB/.exec(proto), capsSaid = actCaps && b2a.includes(Number(actCaps[1]).toLocaleString('en-US') + ' entries') && b2a.includes(actCaps[2] + ' MiB');
      ok('§16.3 says what B2\'s activity log adds (idea 9: an entry with the request it records, within its caps in proto.js), still costing less than the team pays', /\*\*The activity log \(idea 9/.test(b2a) && !!capsSaid && b2aPairs.length >= 3 && b2aPairs.every(([c, p]) => c < p), J([b2aPairs, actCaps && actCaps.slice(1)]));
      const b3b = (s16.split('What B3b adds')[1] || '').split('The two terms')[0], b3bPairs = [...b3b.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      ok('§16.3 says what B3b adds (double-booking warnings on the device; a log entry\'s cost a record of its own, within the write budget), still costing less than the team pays', /\*\*Double-booking warnings \(idea 14/.test(b3b) && /\*\*The maintenance and damage log \(idea 15/.test(b3b) && /gmoney/.test(b3b) && /gmoney: 'money'/.test(proto) && b3bPairs.length >= 2 && b3bPairs.every(([c, p]) => c < p), J(b3bPairs));
      // B3c's reports (ideas 22 and 6): no server work of their own, so every figure stands.
      const b3c = (s16.split("What B3c's reports add")[1] || '').split('\n\n')[0], reportFiles = ['js/org/asset-report.js', 'js/org/use-report.js'];
      ok('§16.3 says B3c\'s reports add nothing (+0.00), and their code asks nothing of the server (no api.js, no fetch)', /\*\*The insurance and asset report/.test(b3c) && /\+0\.00/.test(b3c) && reportFiles.every(f => !/from '\.\/api\.js'|\bfetch\(|\.req\(/.test(read(f))), b3c.slice(0, 300));
      // B4a's projects and templates (ideas 5 and 13): records like any other, no server work of their own.
      const b4a = (s16.split("What B4a's projects and templates add")[1] || '').split('\n\n')[0], b4aFiles = ['js/org/projects.js', 'js/org/templates.js'];
      ok('§16.3 says B4a\'s projects and templates add nothing (+0.00), and their code asks nothing of the server (no api.js, no fetch)', /\*\*Projects and\s+shared templates/.test(b4a) && /\+0\.00/.test(b4a) && b4aFiles.every(f => !/from '\.\/api\.js'|\bfetch\(|\.req\(/.test(read(f))), b4a.slice(0, 300));
      // B4b's availability and approvals (ideas 2 and 3): records like any other; the server's only work is fown.mjs for a freelancer's items.
      const b4b = (s16.split("What B4b's availability and approvals add")[1] || '').split('\n\n')[0], b4bPairs = [...b4b.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, '')))), fown = read('cloudflare/org/fown.mjs'), fmax = /FOWN_MAX = (\d+)/.exec(fown);
      ok('§16.3 says what B4b adds (fown.mjs for a freelancer\'s items, at most FOWN_MAX rows a freelancer, its count by an index), still costing less than the team pays; its client code asks nothing of the server', /\*\*Crew availability and approvals/.test(b4b) && !!fmax && b4b.includes('`FOWN_MAX`, ' + fmax[1]) && /CREATE INDEX IF NOT EXISTS fown_mid ON fown \(mid\)/.test(fown) && b4bPairs.length >= 3 && b4bPairs.every(([c, p]) => c < p) && ['js/org/avail.js', 'js/org/avail-ui.js', 'js/org/approvals.js'].every(f => !/from '\.\/api\.js'|\bfetch\(|\.req\(/.test(read(f))), J([b4bPairs, b4b.slice(0, 200)]));
      // B4c (ideas 7 and 17): numbers a counted request each; calendar feeds bounded per feed, by the limits in proto.js.
      const b4c = (s16.split('What B4c adds')[1] || '').split('The two terms')[0], b4cPairs = [...b4c.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      const feedLim = /export const FEED = freeze\(\{ key: \d+, bytes: (\d+) \* 1024, putsDay: (\d+), getsHour: (\d+), getsDay: (\d+), missesHour: (\d+),/.exec(proto);
      const flat = b4c.replace(/\s+/g, ' '), feedSaid = !!feedLim && [['FEED.bytes', feedLim[1] + ' KiB'], ['FEED.putsDay', feedLim[2]], ['FEED.getsHour', feedLim[3]], ['FEED.getsDay', feedLim[4]], ['FEED.missesHour', feedLim[5]]].every(([k, v]) => flat.includes('`' + k + '` (' + v + ')'));
      ok('§16.3 says what B4c adds (rate cards ordinary records; a number a counted request; calendar feeds within FEED\'s limits in proto.js), still costing less than the team pays', /\*\*Rate cards \(idea 7/.test(b4c) && /\*\*Quote and invoice numbers \(idea 7/.test(b4c) && /\*\*Calendar feeds \(idea 17/.test(b4c) && feedSaid && b4cPairs.length >= 2 && b4cPairs.every(([c, p]) => c < p), J([b4cPairs, feedLim && feedLim.slice(1)]));
      ok('…and a feed\'s public address is limited per feed and per requester, and its writes count against the team\'s day', /reads\.get\(|getsHour/.test(read('cloudflare/org/feeds.mjs')) && /limit\('feedGetsDay', FEED\.getsDay\)/.test(read('cloudflare/org/feeds.mjs')) && /limit\('feedMissesHour', FEED\.missesHour\)/.test(read('cloudflare/org/feeds.mjs')) && /const me = this\.count\(this\.device\(x\)\); this\.feedTable\(\);/.test(read('cloudflare/org/feeds.mjs')));
      // B5a (idea 18): client links' public reads bounded per link and per requester, a team's links capped (fewer on a trial), within CLINK's limits in proto.js.
      const b5a = (s16.split("What B5a's client links add")[1] || '').split('\n\n')[0], b5aFlat = b5a.replace(/\s+/g, ' '), b5aPairs = [...b5a.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      const { CLINK } = await import(ROOT + '/js/org/proto.js'), CLF = read('cloudflare/org/clinks.mjs');
      const clinkSaid = [['CLINK.getsDay', CLINK.getsDay], ['CLINK.getsHour', CLINK.getsHour], ['CLINK.perTeam', CLINK.perTeam], ['CLINK.trialTeam', CLINK.trialTeam], ['CLINK.putsDay', CLINK.putsDay], ['CLINK.missesHour', CLINK.missesHour], ['CLINK.snapBytes', CLINK.snapBytes / 1024 + ' KiB']].every(([k, v]) => b5aFlat.includes('`' + k + '` (' + v + ')'));
      ok('§16.3 says what B5a\'s client links add (reads bounded per link, links capped per team and fewer on a trial, CLINK\'s limits in proto.js), still costing less than the team pays', /\*\*Client links \(idea 18/.test(b5a) && clinkSaid && b5aPairs.length >= 3 && b5aPairs.every(([c, p]) => c < p), J([b5aPairs, b5a.slice(0, 200)]));
      ok('…and a link kept after its maker has gone (frozen until it ends) still counts against the team\'s caps and quotas, so the figures stand: §16.3 says so, and the caps count every row and a departed maker\'s link gives back nothing until it goes but a file that never arrived', /kept after its maker has left/.test(b5aFlat) && /only a file of it that never arrived is given back/.test(b5aFlat) && /if \(this\.one\('SELECT COUNT\(\*\) AS n FROM clinks'\)\.n >= teamCap\(\)\)/.test(CLF) && /export function clinkDepart\(t, mid, st\) \{[^]*?t\.clinkDrop\(rows\.filter\(r => !keeps\(r\)\)\);[^]*?\(have\[i\] === n \? n : 0\)[^]*?if \(back\) t\.addUsage\(0, -back\);\n\}/.test(CLF), b5a.slice(-400));
      ok('…and the code holds those bounds: per link a day and an hour, per requester for proofs that open none, the trial cap, and a snapshot\'s and a link\'s files counted in the team\'s quotas', /limit\('clinkGetsDay', CLINK\.getsDay\)/.test(CLF) && /limit\('clinkGetsHour', CLINK\.getsHour\)/.test(CLF) && /limit\('clinkMissesHour', CLINK\.missesHour\)/.test(CLF) && /limit\('clinkTrialTeam', CLINK\.trialTeam\)/.test(CLF) && /this\.addUsage\(b\.ct\.length, heldOf\(b\.fsizes\)\)/.test(CLF) && /if \(this\.usage\(\)\.files \+ heldOf\(b\.fsizes\) > limit\('quotaFiles', quota\.files\)\) refuse\('quota-files'\);/.test(CLF), '');
      // B5b (idea 12): a chat for each shoot day; at most UNIT.rooms a booking, a share's days within the day's writes.
      const b5b = (s16.split("What B5b's shoot days' chats add")[1] || '').split('\n\n')[0], b5bPairs = [...b5b.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, '')))), unitLim = /export const UNIT = freeze\(\{ rooms: (\d+),/.exec(proto), unitSrv = read('cloudflare/org/unit.mjs');
      ok('§16.3 says what B5b adds (a day room a booking room, at most UNIT.rooms a booking, a share\'s days in the day\'s writes), still costing less than the team pays', /\*\*A chat for each shoot day \(idea 12\)/.test(b5b) && !!unitLim && b5b.replace(/\s+/g, ' ').includes('`UNIT.rooms`, ' + unitLim[1]) && /limit\('unitRooms', UNIT\.rooms\)/.test(unitSrv) && /limit\('writesDay', /.test(unitSrv) && b5bPairs.length >= 4 && b5bPairs.every(([c, p]) => c < p), J([b5bPairs, b5b.slice(0, 200)]));
      // B5d (idea 11): the device lock rule read once while the object is awake; each device's word an ordinary counted push, at most LOCK.boxes boxes.
      const b5d = (s16.split('What B5d adds')[1] || '').split('The two terms')[0], b5dPairs = [...b5d.matchAll(/about ([\d.]+(?:,\d{3})*)\)?,?\s+against\s+about ([\d,]+)/g)].map(m => [m[1], m[2]].map(x => Number(x.replace(/,/g, ''))));
      const boxes = /graceMs: 24 \* HOUR, key: 'vdex-org-lock', boxes: (\d+), wordChars: (\d+), wordsDay: (\d+) \}/.exec(proto), LWS = read('cloudflare/org/lockword.mjs');
      // (the owner's change after B5d: freelancers' and guests' words kept by the server, within LOCK.wordsDay a person a day and LOCK.boxes boxes of LOCK.wordChars)
      const b5dw = (b5d.split("**Freelancers' and guests' words")[1] || '').replace(/\s+/g, ' ');
      ok('§16.3 says what freelancers\' and guests\' words add (a row a device, within LOCK.wordsDay a person a day and LOCK.boxes boxes of LOCK.wordChars), and the server holds those caps', !!boxes && b5dw.includes('`LOCK.wordsDay`, ' + boxes[3]) && b5dw.includes('`LOCK.boxes` boxes of ' + Number(boxes[2]).toLocaleString('en-GB')) && /limit\('lockWordsDay', LOCK\.wordsDay\)/.test(LWS) && /to\.length > LOCK\.boxes\) refuse/.test(LWS) && /v\.length > LOCK\.wordChars/.test(LWS), J([boxes, b5dw.slice(0, 300)]));
      ok('§16.3 says freelancers\' and guests\' words are counted in the team\'s text quota and the Meter\'s figures, and the server counts what they hold as it writes and gives it back as it lets them go (B5d review)', /counted in the team's text quota \(`addUsage`\)/.test(b5dw) && /this\.addUsage\(text\.length - \(cur && cur\.len \? cur\.len : 0\), 0\)/.test(LWS) && /if \(freed\) t\.addUsage\(-freed, 0\)/.test(LWS) && /if \(had && had\.n\) this\.addUsage\(-had\.n, 0\)/.test(LWS), b5dw.slice(0, 900));
      ok('§16.3 says the open card asks for those words once and then at most every 15 seconds, however often the team pulls (B5d review)', /at most every 15 seconds, however often the team pulls/.test(b5dw) && /t\.on\('sync', \(\) => draw\(\)\)/.test(read('js/org/devlock-admin.js')), b5dw.slice(0, 900));
      ok('§16.3 says what B5d adds (the lock rule kept in memory while the object is awake; a device\'s word a counted push within LOCK.boxes), still costing less than the team pays', /\*\*The device lock rule \(idea 11/.test(b5d) && !!boxes && b5d.includes('`LOCK.boxes` (' + boxes[1] + ')') && b5dPairs.length >= 3 && b5dPairs.every(([c, p]) => c < p) && /lockNow\(\) \{ return this\.lk === undefined \? \(this\.lk = this\.kv\('lock'\) \|\| null\) : this\.lk; \}/.test(teamJs), J([b5dPairs, boxes && boxes[1]]));
      const FEEDJS = read('cloudflare/org/feeds.mjs'), calGet = (FEEDJS.split('op_calGet(b) {')[1] || '').split('\n  },')[0];
      ok('§16.3 says the lock rule\'s calendar-links choice costs nothing more: a stopped feed costs what a served one does (its row, the rule from memory), a read of that feed and no miss', /the calendar-links choice adds 15 when it says stop, and while it does, a calendar app's read of a feed costs what a served one does \(its row read; the rule is in memory\) and counts against that feed's `FEED\.getsHour` and `FEED\.getsDay`, not as a miss/.test(b5d.replace(/\s+/g, ' ')) && calGet.indexOf("SELECT mid, text FROM feeds") > 0 && calGet.indexOf("if (this.feedsLockStop()) refuse('not-found', { why: 'stopped' });") > calGet.indexOf("SELECT mid, text FROM feeds") && /if \(got\.status === 404 && got\.body && got\.body\.why === 'stopped'\) \{ r\.n\+\+; r\.h\+\+; return no\('not-found'\); \}/.test(FEEDJS), calGet.slice(0, 400));
      ok('the owner\'s guide sets the rate-limiting rule on /org/ (600 a minute from one address, blocked a minute) and a budget alert before ORG=beta', /Rate limiting rules\*\*/.test(guide) && /\*\*600 requests\*\* in \*\*1 minute\*\*; action \*\*Block\*\*, for \*\*1 minute\*\*/.test(guide) && /\*\*Create budget alert\*\*/.test(guide) && guide.indexOf('Create budget alert') < guide.indexOf('Then `ORG=beta`'), '');
    }
    const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '50' }, limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, startCodesPerRequesterDay: 50, codesPerRequesterDay: 50, codesPerAddressDay: 100, codesPerAddressHour: 100 } });
    const ada = await adminOf(org, 'ada@cost1.example'), tid = ada.tid, peek = () => org.peek({ team: tid });
    const bob = await memberOf(org, ada, 'bob@cost2.example');

    /* ------------------------------ socket frames: a budget, and marks count (review 1) ------------------------------ */
    {
      await ada.say('g', 'hello'); await ada.say('g', 'again'); await bob.sync();
      const s1 = await bob.live(); await s1.wait('hello');
      const c0 = (await peek()).counted;
      for (let i = 0; i < 3; i++) s1.send({ t: 'mark', room: 'g', seq: 1 + (i % 2) }); await sleep(300);
      const c1 = (await peek()).counted;
      ok('each `mark` frame counts against the team\'s day and the member\'s quarter, as POST read does', c1 === c0 + 3 && !s1.closed, J([c0, c1, s1.closed]));
      // A socket's frames have a budget (here 10 at once): past it the socket is closed with 1008, whatever the frames are.
      await org.set({ limits: { socketFramesBurst: 10 } });
      const s2 = await bob.live(); await s2.wait('hello'); await sleep(100);
      for (let i = 0; i < 9; i++) s2.send({ t: 'mark', room: 'g', seq: 1 }); await sleep(300);
      const within = !s2.closed;
      for (let i = 0; i < 30; i++) s2.send({ t: 'mark', room: 'g', seq: 1 }); await sleep(400);
      ok('a socket\'s frames have a budget: within it nothing happens; a flood of frames (marks too) closes the socket with 1008', within && !!s2.closed && s2.closed.code === 1008, J([within, s2.closed]));
      await org.set({ limits: { socketFramesBurst: null } });
      // A frame that is not a read mark (the one thing a device sends there; `ping` is answered by the runtime and never
      // reaches the object) closes the socket at once: each wakes the object and is billed, and would count for nothing.
      const bad = [];
      for (const f of ['x', { t: 'hello' }, { t: 'mark', room: 7, seq: 1 }, { t: 'mark', room: 'g', seq: 'a' }, { t: 'mark', room: 'g' + 'x'.repeat(30), seq: 1 }]) {
        const sb = await bob.live(); await sb.wait('hello'); const n0 = (await peek()).counted;
        sb.send(f); await sleep(250); bad.push([!!sb.closed && sb.closed.code, (await peek()).counted - n0]); sb.close();
      }
      ok('a frame that is not a valid read mark (not JSON, another type, a room or number of the wrong kind) closes the socket at once (1008) and counts nothing', bad.every(([code, n]) => code === 1008 && n === 0), J(bad));
      // With the team's day used up, a mark is refused like any request: the socket is closed, and nothing is counted.
      const s3 = await bob.live(); await s3.wait('hello'); const c2 = (await peek()).counted;
      await org.set({ limits: { requestsDay: c2 } });
      s3.send({ t: 'mark', room: 'g', seq: 2 }); await sleep(300);
      const c3 = (await peek()).counted; await org.set({ limits: { requestsDay: null } });
      ok('…and once the team\'s day is used up a mark frame is refused: the socket is closed (1008) and nothing more is counted', !!s3.closed && s3.closed.code === 1008 && c3 === c2, J([s3.closed, c2, c3]));
      for (const s of [s1, s2, s3]) s.close();
    }

    /* ------------- an admin's reads past the day have an allowance; a sync reads no table whole (review 2) ------------- */
    {
      const cal = await adminOf(org, 'cal@cost3.example'), C = '/t/' + cal.tid, cpeek = () => org.peek({ team: cal.tid }), dee = await memberOf(org, cal, 'dee@cost4.example');
      // The team's day is used up: the admin's syncs and log reads go on for an allowance of their own (here 3), then
      // they too are `busy-day`; the entries that put a team right are still taken.
      await org.set({ limits: { requestsDay: (await cpeek()).counted, adminReadsDay: 3 } });
      const reads = []; for (let i = 0; i < 3; i++) reads.push((await cal.api('GET', i % 2 ? C + '/log?from=0' : C + '/sync')).status);
      const past = [await cal.api('GET', C + '/sync'), await cal.api('GET', C + '/log?from=0')], fixes = await cal.rotate('gear');
      await org.set({ limits: { requestsDay: null, adminReadsDay: null } });
      ok('past the team\'s day an admin\'s syncs and log reads have an allowance of their own (here 3), then are `busy-day`; changing a key is still taken', J(reads) === J([200, 200, 200]) && past.every(r => r.status === 429 && r.body.error === 'busy-day') && fixes.status === 200, J([reads, past.map(r => r.body), fixes.status]));
      // Changing a key that is not due is the admin's choice, and has a day's limit of its own (here 2); a due key never does.
      await org.set({ limits: { rotatesPerDay: 3 } }); await cal.sync(); // (one was changed above, today)
      const rot = [(await cal.rotate('gear')).status, (await cal.rotate('crew')).status], third = await cal.rotate('venues');
      await cal.post('remove', { mid: dee.mid }); await cal.sync(); const dueS = org.K.proto.SCOPES.filter(s => cal.state.scopes[s].due), dueR = [];
      for (const s of dueS) dueR.push((await cal.rotate(s)).status);
      await org.set({ limits: { rotatesPerDay: null } });
      ok('an admin changes keys that are not due a limited number of times a day (here 3, then `busy`); keys made due by a removal are always changed', J(rot) === J([200, 200]) && third.status === 429 && third.body.error === 'busy' && dueS.length > 0 && dueR.every(s => s === 200), J([rot, third.body, dueS, dueR]));
      // What one sync reads does not grow with the team's history: 150 more messages, all read, and 12 more keys.
      const eve = await memberOf(org, cal, 'eve@cost5.example', ['bookings', 'crew', 'gear', 'venues', 'money']);
      await cal.say('g', 'first'); await eve.sync(); await eve.api('POST', C + '/read', { marks: { g: 1 } });
      const cost = async () => { await eve.sync(); const t0 = (await cpeek()).tally.rows; await eve.sync(); return (await cpeek()).tally.rows - t0; };
      const small = await cost();
      for (let i = 0; i < 150; i++) await cal.say('g', 'm' + i);
      await org.set({ limits: { rotatesPerDay: 100 } }); await cal.sync(); for (let i = 0; i < 12; i++) await cal.rotate(['gear', 'crew', 'team'][i % 3]); await org.set({ limits: { rotatesPerDay: null } }); await cal.supply();
      await eve.sync(); await eve.api('POST', C + '/read', { marks: { g: 1000 } });
      const big = await cost();
      ok('a sync reads no table whole: with 150 more messages (all read) and 12 more keys, a device\'s sync reads about as many rows as before', big - small < 15, J([small, big]));
    }

    /* ------------- unread counts: a sync's work does not grow with what a member has not read (X4G) ------------- */
    {
      const ivy = await adminOf(org, 'ivy@cost14.example'), I = '/t/' + ivy.tid, ipeek = () => org.peek({ team: ivy.tid });
      const jo = await memberOf(org, ivy, 'jo@cost15.example', ['bookings']), rooms = ['g', 'b.' + 'A'.repeat(22), 'b.' + 'B'.repeat(22)];
      const nOf = () => rooms.map(r => (jo.last.rooms.find(x => x.room === r) || { n: -1 }).n);
      const cost = async () => { await jo.sync(); const t0 = (await ipeek()).tally.rows; await jo.sync(); return (await ipeek()).tally.rows - t0; };
      const said = {}; for (const r of rooms) said[r] = [null, (await ivy.say(r, 'first')).id];
      said.g.push((await jo.say('g', 'mine')).id);
      const small = await cost();
      for (let i = 0; i < 150; i++) { const r = rooms[i % 3]; said[r].push((await ivy.say(r, 'm' + i)).id); }
      const big = await cost(), counted = nOf();
      ok('a sync does not count again what a member has not read: with 150 more unread messages in three rooms, a sync reads about as many rows as before, and each room still shows its unread count (the member\'s own messages not in it)', big - small < 15 && J(counted) === J([51, 51, 51]), J([small, big, counted]));
      // The count follows the read mark and deletions: a mark part of the way, a deleted message past it (one fewer) and
      // one before it (no change); a deleted message stays deleted. And a team made before the count was kept still counts.
      await jo.api('POST', I + '/read', { marks: { g: 20, [rooms[1]]: 51 } });
      const ed = () => ({ by: ivy.mid, at: org.now() }), d1 = await ivy.say('g', '', { id: said.g[30], ver: 2, gone: true, edited: ed() }), d2 = await ivy.say('g', '', { id: said.g[5], ver: 2, gone: true, edited: ed() });
      const back = await ivy.say('g', 'back', { id: said.g[30], ver: 3, edited: ed() }); await ivy.say(rooms[1], 'later');
      await jo.sync(); const after = nOf();
      await org.fetch('/_test/old?team=' + ivy.tid, { method: 'POST' }); await jo.sync(); const old = nOf();
      ok('…the count follows the read mark (to 20 in one room, to its end in another, then one more there) and deletions (one past the mark is one fewer, one before it changes nothing); a deleted message is not brought back (400); a team made before the count was kept counts the same', d1.status === 200 && d2.status === 200 && back.status === 400 && J(after) === J([31, 1, 51]) && J(old) === J(after), J([d1.status, d2.status, back.status, after, old]));
      // Deleting a message reads the counts of its room only (an index on the room), however many rooms and members the
      // team's counts hold; and a member who leaves the team, or is removed, takes their counts and read marks along (X4G).
      const ded = async id => { const t0 = (await ipeek()).tally.rows, r = await ivy.say('g', '', { id, ver: 2, gone: true, edited: ed() }); return [r.status, (await ipeek()).tally.rows - t0, r.status === 200 ? '' : J(r.body)]; };
      await org.set({ limits: { deviceBurst: 100000, devicePerSecond: 1e6 } }); const few = await ded(said.g[40]);
      for (let i = 0; i < 120; i++) await ivy.say('b.' + String(i).padStart(22, 'C'), 'x');
      await jo.sync(); const held = (await ipeek()).count.unread, many = await ded(said.g[41]);
      ok('deleting a message reads only its room\'s kept counts: with 120 more rooms counted, a deletion reads about as many rows as before', held > 120 && few[0] === 200 && many[0] === 200 && many[1] - few[1] < 10, J([held, few, many]));
      await ivy.sync(); const kim = await memberOf(org, ivy, 'kim@cost16.example', ['bookings']); await kim.sync(); await kim.api('POST', I + '/read', { marks: { g: 3 } });
      const had = (await ipeek()).kept;
      await ivy.sync(); const rm = await ivy.post('remove', { mid: jo.mid }), left = await kim.sync().then(() => kim.post('leave', {})), gone = (await ipeek()).kept;
      ok('…and a member removed, or one who leaves, takes their kept counts and read marks along: nobody else\'s go', rm.status === 200 && left.status === 200 && had.unread[jo.mid] > 60 && had.reads[jo.mid] > 0 && had.unread[kim.mid] > 60 && had.reads[kim.mid] > 0 && !gone.unread[jo.mid] && !gone.reads[jo.mid] && !gone.unread[kim.mid] && !gone.reads[kim.mid] && J(gone.unread[ivy.mid] || 0) === J(had.unread[ivy.mid] || 0), J([rm.status, left.status, had, gone]));
      await org.set({ limits: { deviceBurst: null, devicePerSecond: null } });
    }

    /* ----------------- rows written, as Cloudflare bills them (an index row counts too): the most each may be ----------------- */
    {
      const ann = await adminOf(org, 'ann@cost17.example'), A = '/t/' + ann.tid, apeek = () => org.peek({ team: ann.tid }), ben = await memberOf(org, ann, 'ben@cost18.example', ['bookings']);
      const wrote = async fn => { const t0 = (await apeek()).tally.written, r = await fn(); return [(await apeek()).tally.written - t0, r]; };
      const rooms = Array.from({ length: 29 }, (_, i) => (i ? 'b.' + String(i).padStart(22, 'R') : 'g')), said = {};
      for (const r of rooms) { await ann.say(r, 'one'); said[r] = await ann.say(r, 'two'); } await ben.sync(); await ben.api('POST', A + '/read', { marks: Object.fromEntries(rooms.map(r => [r, 1])) });
      const [message] = await wrote(() => ann.say('g', 'three')), [deletion, del] = await wrote(() => ann.say('g', '', { id: said.g.id, ver: 2, gone: true, edited: { by: ann.mid, at: org.now() } }));
      const batch = async title => { const items = []; for (let i = 0; i < 50; i++) items.push(await ann.seal('booking:w' + i, { id: 'w' + i, title, date: '2026-12-10' })); return ann.api('POST', A + '/push', { items }); };
      const first = await batch('first'); await ann.sync(); const [changed, second] = await wrote(() => batch('second')), okAll = r => r.status === 200 && r.body.results.every(x => x.ok);
      const [marks, read] = await wrote(() => ben.api('POST', A + '/read', { marks: Object.fromEntries(rooms.map(r => [r, 2])) }));
      ok(`a message writes at most ${WRITES.message} rows, a deletion ${WRITES.deletion} (with one member who had it unread), 50 changed records ${WRITES.changed}, and a read mark moved in 29 rooms ${WRITES.marks}`, del.status === 200 && okAll(first) && okAll(second) && read.status === 200 && message > 0 && message <= WRITES.message && deletion > 0 && deletion <= WRITES.deletion && changed >= 50 && changed <= WRITES.changed && marks >= 29 && marks <= WRITES.marks, J({ message, deletion, changed, marks, first: first.body.results && first.body.results[0], second: second.body.results && second.body.results[0] }));
      // A row changed in place takes every column of the second write: one a table gained later, and that a write forgot,
      // would keep what the first left there.
      await ann.api('POST', A + '/number', { kind: 'quote' });
      const puts = (await org.fetch('/_test/puts?team=' + ann.tid)).body, left = Object.entries(puts).flatMap(([t, { keys, was, now }]) => Object.keys(now).filter(c => (keys.includes(c) ? now[c] !== was[c] : now[c] === was[c] || now[c] === null || was[c] === null)).map(c => t + '.' + c));
      ok('a row changed in place takes every column its table has from the second write, in each table written so (kv, num, reads, recs, rooms, unread)', J(Object.keys(puts).sort()) === J(['kv', 'num', 'reads', 'recs', 'rooms', 'unread']) && left.length === 0, J([Object.keys(puts), left]));
      // A team from before the index on the room alone: its first request makes that one and takes the old one out.
      await ben.sync(); const nOf = () => J(ben.last.rooms.map(r => [r.room, r.n]).sort()), n0 = nOf();
      await org.fetch('/_test/old?index=1&team=' + ann.tid, { method: 'POST' }); const i0 = (await apeek()).indexes; await ben.sync(); const i1 = (await apeek()).indexes;
      ok('a team whose unread counts were found by the index they had first gets the one on the room alone in its place, and counts the same', i0.includes('unread_room') && !i0.includes('unread_by_room') && i1.includes('unread_by_room') && !i1.includes('unread_room') && nOf() === n0, J([i0, i1]));
    }

    /* ------------------------------ Buy tickets: one unused at a time, so many a day (review 4) ------------------------------ */
    {
      // A shop that sells (nothing here calls Stripe: a ticket is made by the team alone).
      const rnd = n => 'x'.repeat(n), SHOP = { ORG_BUY_URL: 'https://buy.stripe.example/b/' + rnd(8), ORG_SEATS_URL: 'https://buy.stripe.example/s/' + rnd(8), ORG_PAYMENT_LINKS: 'base=plink_' + 'B'.repeat(12) + ', seats=plink_' + 'S'.repeat(12), ORG_STRIPE_SECRET_KEY: 'key_' + rnd(24), ORG_STRIPE_WEBHOOK_SECRET: 'whsec_' + rnd(24) };
      await org.set({ vars: SHOP });
      const fay = await adminOf(org, 'fay@cost6.example'), F = '/t/' + fay.tid, fpeek = () => org.peek({ team: fay.tid });
      const buys = []; for (let i = 0; i < 6; i++) buys.push(await fay.api('POST', F + '/buy', { kind: 'base' }));
      const held = (await fpeek()).count.tickets;
      ok('each Buy replaces the admin\'s unused ticket of that kind: six taps leave one ticket, not six', buys.every(r => r.status === 200 && /^\/org\/buy\?p=/.test(r.body.url)) && held === 1, J([buys.map(r => r.status), held]));
      await org.set({ limits: { buyTicketsDay: 8 } });
      const more = []; for (let i = 0; i < 3; i++) more.push(await fay.api('POST', F + '/buy', { kind: 'base' }));
      await org.set({ limits: { buyTicketsDay: null }, vars: Object.fromEntries(Object.keys(SHOP).map(k => [k, null])) });
      ok('…and a team is given so many Buy tickets a day (here 8): then `busy`, with when to try again', J(more.map(r => r.status)) === J([200, 200, 429]) && more[2].body.error === 'busy' && more[2].body.retry > 0, J(more.map(r => r.body.error || r.status)));
    }

    /* ------------------------ no chunk is left in the bucket that no file row counts (review 5) ------------------------ */
    {
      const gil = await adminOf(org, 'gil@cost7.example'), G = '/t/' + gil.tid, bucket = async () => (await org.fetch('/_test/bucket?prefix=' + encodeURIComponent('t/' + gil.tid + '/'))).body.keys;
      // A chunk whose body is still on its way when its file is deleted: the team said yes before the delete, the bucket
      // takes it after the delete listed the file's chunks. The Worker asks the team again once it is in, and takes it out.
      const res = await gil.api('POST', G + '/files', { room: 'g', size: 100, n: 1 }), fid = res.body.fid, body = Buffer.alloc(116, 7);
      const put = new Promise(done => {
        const u = new URL(org.url + '/org' + G + '/files/' + fid + '/0');
        const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'PUT', agent: false, headers: { Authorization: 'Bearer ' + gil.token, 'X-Test-IP': gil.ip, 'Content-Type': 'application/octet-stream', 'Content-Length': body.length } }, r => { let t = ''; r.on('data', d => { t += d; }); r.on('end', () => done({ status: r.statusCode, body: t })); r.on('error', () => done({ cut: true })); });
        req.on('error', () => done({ cut: true })); req.write(body.subarray(0, 50));
        setTimeout(async () => { const del = await gil.api('DELETE', G + '/files/' + fid); put.del = del; setTimeout(() => req.end(body.subarray(50)), 300); }, 500);
      });
      const r = await put; await sleep(300); const left = await bucket();
      ok('a chunk that lands after its file was deleted is taken out of the bucket again (and answered 404): nothing is left there that no file row counts', res.status === 200 && r.status === 404 && put.del.status === 200 && !left.some(k => k.includes(fid)), J([res.status, r.status, left]));
      // What a deletion that failed leaves behind (or anything under the team's files with no file row) goes at the
      // team's alarm; a file that has a row stays.
      const kept = await gil.upload('g', Buffer.alloc(300, 1)), orphan = 't/' + gil.tid + '/f/' + 'Z'.repeat(22) + '/0';
      await org.fetch('/_test/bucket?key=' + encodeURIComponent(orphan), { method: 'POST' });
      const before = await bucket(); await org.alarm({ team: gil.tid }); const after = await bucket();
      ok('…and the team\'s alarm takes out of the bucket what no file row names (a deletion that failed), and nothing else', before.includes(orphan) && !after.includes(orphan) && kept.fin.status === 200 && after.some(k => k.includes(kept.fid)), J([before, after]));
    }

    /* -------------------------- a push counts its items and its bytes against the day (review 6) -------------------------- */
    {
      const hal = await adminOf(org, 'hal@cost8.example');
      const batch = async (tag, n, who = hal) => { const items = []; for (let i = 0; i < n; i++) items.push(await who.seal('booking:' + tag + i, { id: tag + i, title: 'x', date: '2026-12-10' })); return who.api('POST', '/t/' + who.tid + '/push', { items }); };
      // The day's writes are so many items (here 120): a push of 50 is 50 of them, not one request's worth.
      await org.set({ limits: { writesDay: 120 } });
      const w = [await batch('a', 50), await batch('b', 50), await batch('c', 50), await batch('d', 20)];
      const ivy = await adminOf(org, 'ivy@cost9.example'); // (a team whose day has written nothing yet)
      await org.set({ limits: { writesDay: null, writeBytesDay: 4000 } });
      const bytes = [await batch('e', 2, ivy), await batch('f', 20, ivy)];
      await org.set({ limits: { writeBytesDay: null } });
      ok('a push counts its items against the team\'s day of writes (here 120): two of 50 are taken, a third is `busy-day` (why `writes`), a smaller one that fits is taken', J(w.map(r => r.status)) === J([200, 200, 429, 200]) && w[2].body.error === 'busy-day' && w[2].body.why === 'writes' && w[2].body.retry > 0 && w[0].body.results.every(x => x.ok), J(w.map(r => r.body.error || r.status)));
      ok('…and its bytes against the day\'s bytes written (here 4,000)', J(bytes.map(r => r.status)) === J([200, 429]) && bytes[1].body.error === 'busy-day', J(bytes.map(r => r.body.error || r.status)));
    }

    /* ------------------- a sync or an export loads no more than its page into memory (review 7) ------------------- */
    {
      const jo = await adminOf(org, 'jo@cost10.example'), JT = '/t/' + jo.tid, jpeek = () => org.peek({ team: jo.tid }), KiB = 1024;
      // (Records of 256 KiB: the server judges a record by its header and its size class, never its sealed content.)
      const pad = ct => { const raw = Buffer.from(ct, 'base64url'); return Buffer.concat([raw, Buffer.alloc(256 * KiB - raw.length)]).toString('base64url'); };
      for (let i = 0; i < 12; i++) { const it = await jo.seal('booking:big' + i, { id: 'big' + i, title: 'x', date: '2026-12-10' }), r = await jo.api('POST', JT + '/push', { items: [{ ...it, ct: pad(it.ct) }] }); if (r.status !== 200 || !r.body.results[0].ok) throw new Error('push ' + J(r.body)); }
      await org.set({ limits: { syncBytes: 600 * KiB } });
      const loaded = async run => { const b0 = (await jpeek()).tally.bytes, r = await run(); return { r, bytes: (await jpeek()).tally.bytes - b0 }; };
      const sync = await loaded(() => jo.api('GET', JT + '/sync')), exp = await loaded(() => jo.api('GET', JT + '/export'));
      await org.set({ limits: { syncBytes: null } });
      const page = sync.r.body.recs || [];
      ok('a sync from the start loads into memory only the records its page holds (here 600 KiB of 12 records of 256 KiB), not every record it looks at', sync.r.status === 200 && page.length >= 1 && page.length <= 3 && sync.r.body.more === true && sync.bytes <= 3 * 256 * KiB, J([sync.r.status, page.length, sync.bytes]));
      ok('…and so does a page of the export', exp.r.status === 200 && exp.r.body.recs.length >= 1 && exp.r.body.recs.length <= 3 && exp.bytes <= 3 * 256 * KiB, J([exp.r.status, (exp.r.body.recs || []).length, exp.bytes]));
    }

    /* --------------------- a device past the day is answered by the Worker, not the object (review 11) --------------------- */
    {
      const kim = await adminOf(org, 'kim@cost11.example'), K = '/t/' + kim.tid, lou = await memberOf(org, kim, 'lou@cost12.example'), kpeek = () => org.peek({ team: kim.tid });
      await org.set({ limits: { requestsDay: (await kpeek()).counted, busyKeptMs: 2000 } });
      const c0 = (await kpeek()).calls, tries = []; for (let i = 0; i < 6; i++) tries.push(await lou.api('GET', K + '/joins'));
      const c1 = (await kpeek()).calls;
      // …for a while (here 2 s), then the object is asked again; and what the admin may still do is never held back.
      const fix = await kim.post('drop', { did: lou.did }); await sleep(2100);
      const later = await lou.api('GET', K + '/joins'), c2 = (await kpeek()).calls;
      await org.set({ limits: { requestsDay: null, busyKeptMs: null } });
      ok('a device told `busy-day` is answered `busy-day` by the Worker after that, without calling the team\'s object (each call is billed)', tries.every(r => r.status === 429 && r.body.error === 'busy-day' && r.body.retry > 0) && c1 === c0 + 1, J([tries.map(r => r.status), c1 - c0]));
      ok('…for a while only (then the object is asked again); and the admin\'s entries that put the team right are never held back by it', fix.status === 200 && later.status === 403 && c2 === c1 + 2, J([fix.status, later.status, later.body.error, c2 - c1]));
    }

    /* ------------------------- the team check does not reach the one Meter each time (review 12) ------------------------- */
    {
      const mo = await org.person('mo@cost13.example'); await mo.signIn('start');
      const m0 = (await org.peek({ meter: 1 })).calls, checks = []; for (let i = 0; i < 10; i++) checks.push(await mo.api('POST', '/teams/check'));
      const m1 = (await org.peek({ meter: 1 })).calls;
      ok('a signed-in device that asks again and again whether it may start a team reaches the one Meter at most once a minute, not each time', checks.every(r => r.status === 200 && r.body.trial === 'free') && m1 - m0 <= 1, J([checks.map(r => r.body.trial), m1 - m0]));
    }

    /* ------------------------------- the staff list's address, which anyone may write to (B6) ------------------------------- */
    {
      const calls = async () => (await org.fetch('/_test/calls')).body, spent = async fn => { await org.settle(); const a = await calls(); await fn(); await org.settle(); const b = await calls(); return [b.team - a.team, b.mailbox - a.mailbox]; };
      const cy = await adminOf(org, 'cy@cost14.example'), rid = 'ab'.repeat(16), scim = (id, ip, secret = 'A'.repeat(43)) => org.fetch('/org/scim/v2/' + id + '/Users', { ip, headers: { Authorization: 'Bearer vsc1.' + id + '.' + secret } }), none = await spent(() => scim(rid, '10.81.0.1'));
      ok('a request to a staff list that is nobody\'s calls one object, the number\'s own, and no team\'s', J(none) === J([0, 1]), J(none));
      await org.hooks({ ent: true }); const id = String((await cy.api('POST', '/t/' + cy.tid + '/people', { do: 'setup', provider: 'okta' })).body.base).split('/').pop(), bad = await spent(() => scim(id, '10.81.0.2')); ok('…one to a team\'s, with a token that is not its, that and one call of the team', /^[0-9a-f]{32}$/.test(id) && bad[0] === 1 && bad[1] === 1, J([id, bad])); await org.hooks({ reset: true });
      await org.set({ limits: { scimBadMin: 5, scimLostMin: 7 } }); for (let i = 0; i < 7; i++) await scim(rid, '10.81.0.3'); for (let i = 0; i < 5; i++) await scim(id, '10.81.0.5'); const past = await spent(async () => { for (let i = 0; i < 10; i++) { await scim(rid, '10.81.0.3'); await scim(i.toString(16).repeat(32), '10.81.0.3'); await scim(id, '10.81.0.5'); } }), junk = await spent(async () => { for (let i = 0; i < 3; i++) await org.fetch('/org/scim/v2/' + rid + '/Users', { ip: '10.81.0.4', headers: { Authorization: 'Bearer x' } }); }); await org.set({ limits: { scimBadMin: null, scimLostMin: null } });
      ok('…and past the minute\'s wrong tries at a team\'s, or at numbers that are nobody\'s whichever they are, or with no token at all, none', J([past, junk]) === J([[0, 0], [0, 0]]), J([past, junk]));
      const code = await spent(() => org.fetch('/org/auth/start', { method: 'POST', ip: '10.81.0.5', body: { email: cy.email, purpose: 'join', terms: org.K.proto.ORG_TERMS_VERSION } })); ok('a code asked for asks the person\'s own team once how they stand (company sign-in only, locked out by the staff list), and no other', code[0] === 1, J(code));
    }
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const h of stops) await h.stop().catch(() => {});
  }
})();
