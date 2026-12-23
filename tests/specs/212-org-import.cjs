// Vdex for Organisations, spreadsheet import (B2, idea 21; docs/organisations-design.md §15.8). People (name, email,
// role, departments) and bookings from a CSV or an .xlsx file, read on the device (nothing of the file is sent), a step
// that says which column is which, a preview with each row's problem marked, then each invitation or booking made by
// the same signed writes as by hand, within the team's seats, open invitations and room for text: what is left out is
// said. Real devices against the Worker in workerd.
const path = require('path'), zlib = require('zlib');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

/* ---- an .xlsx made by hand (as spec 117 makes one) ---- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8'), body = zlib.deflateRawSync(data), nm = Buffer.from(name), crc = crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nm.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(off, 42);
    parts.push(local, nm, body); central.push(cd, nm); off += 30 + nm.length + body.length;
  }
  const cdBuf = Buffer.concat(central), end = Buffer.alloc(22), n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const cell = (ref, v) => (typeof v === 'number' ? `<c r="${ref}" s="1"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`);
const sheet = rows => rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(String.fromCharCode(65 + j) + (i + 1), v)).join('')}</row>`).join('');
const xlsx = rows => zip({
  '[Content_Types].xml': XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  'xl/workbook.xml': XML + `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Jobs" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="styles.xml"/></Relationships>',
  'xl/styles.xml': XML + `<styleSheet ${NS}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': XML + `<worksheet ${NS}><sheetData>${sheet(rows)}</sheetData></worksheet>`,
});

const click = (d, text) => d.page.evaluate(t => { const b = [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim().startsWith(t)); if (!b) return false; b.click(); return true; }, text);
const sheetText = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.innerText : ''; });
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (r.url().includes('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.imp@example.com');
    await B.joinTeam(org, a, b, 'bea.imp@example.com', ['bookings']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.I = await import('./js/org/import.js'); O.M = await import('./js/org/members.js'); O.D = await import('./js/org/depts.js'); });

    /* ---- the pure parts ---- */
    const pure = await a.page.evaluate(() => ({
      guess: O.I.guess('people', ['E-mail', 'Full name', 'Dept', 'Role']), guessB: O.I.guess('bookings', ['Job', 'Shoot date', 'Customer', 'Stage', 'Location']),
      days: ['2026-03-14', '14/03/2026', '14.3.26', '2026/3/14', '31/02/2026', 'soon'].map(O.I.dayOf),
    }));
    // What fits, counted as the server counts (team.mjs counts() and the invite op): the admin needs no seat, a guest
    // (invited or in) takes none but a team has at most LIMITS.guestsFree, and only non-guest invitations are open ones.
    const fits = await a.page.evaluate(() => {
      const fake = (ms, seats = 10) => ({ billing: { seats }, members: () => ms });
      const p = (role, n) => ({ n, v: { role, email: `r${n}@example.com` } }), lim = rows => rows.map(r => r.limit || '');
      const admin = { role: 'admin', state: 'member' }, mem = n => Array.from({ length: n }, () => ({ role: 'member', state: 'member' }));
      const g = (n, state = 'member') => Array.from({ length: n }, () => ({ role: 'guest', state }));
      return {
        nine: lim(O.I.fit(fake([admin, ...mem(1)]), 'people', Array.from({ length: 10 }, (_, i) => p('member', i)))),
        guestsNoSeat: lim(O.I.fit(fake([admin, ...mem(10)]), 'people', [p('guest', 1), p('member', 2)])),
        guestCap: lim(O.I.fit(fake([admin, ...g(8), ...g(1, 'invited')]), 'people', [p('guest', 1), p('guest', 2), p('member', 3)])),
        guestsNotOpen: lim(O.I.fit(fake([admin, ...g(1, 'invited'), ...Array.from({ length: 49 }, () => ({ role: 'member', state: 'invited' }))], 100), 'people', [p('member', 1), p('member', 2), p('guest', 3)])),
        said: O.M.say(Object.assign(new Error('seats'), { name: 'ApiError', code: 'seats', body: { error: 'seats', why: 'guests' } }), { team: O.team, admin: true }),
        saidSeats: O.M.say(Object.assign(new Error('seats'), { name: 'ApiError', code: 'seats', body: { error: 'seats' } }), { team: O.team, admin: true, seats: 10 }),
      };
    });
    ok('what fits: the admin takes no seat (10 seats, one member: 9 invitations, the tenth left out)', fits.nine.slice(0, 9).every(x => !x) && /No seat left/.test(fits.nine[9]), fits.nine);
    ok('…a guest takes no seat: with every seat taken, a guest still fits and a member does not', !fits.guestsNoSeat[0] && /No seat left/.test(fits.guestsNoSeat[1]), fits.guestsNoSeat);
    ok('…but a team has at most 10 guests, invited ones counted (9 there): the second guest is left out with its own words, a member still fits', !fits.guestCap[0] && /another guest/.test(fits.guestCap[1]) && !/seat left/.test(fits.guestCap[1]) && !fits.guestCap[2], fits.guestCap);
    ok('…and the open invitations are the non-guest ones (49 and a guest\'s: one more fits), which a guest also needs room among', !fits.guestsNotOpen[0] && /invitations can wait at once/.test(fits.guestsNotOpen[1]) && /invitations can wait at once/.test(fits.guestsNotOpen[2]), fits.guestsNotOpen);
    ok('the server\'s refusal for guests is said as such, with how many (10), not as seats taken', /all the guests it can have \(10;/.test(fits.said) && !/seats are taken/.test(fits.said) && /All 10 seats are taken/.test(fits.saidSeats), fits);

    ok('the columns are matched from their headings (People: E-mail, Full name, Dept, Role)', JSON.stringify(pure.guess) === JSON.stringify({ name: 1, email: 0, role: 3, depts: 2 }), pure.guess);
    ok('…and for bookings (Job, Shoot date, Customer, Stage, Location)', JSON.stringify(pure.guessB) === JSON.stringify({ title: 0, date: 1, client: 2, status: 3, address: 4 }), pure.guessB);
    ok('dates as people type them are read, and one that is no day is not', pure.days.join() === '2026-03-14,2026-03-14,2026-03-14,2026-03-14,,', pure.days);

    /* ---- people from a CSV, by the admin's screen ---- */
    const csv = 'Name,Email,Role,Departments\nCara Cam,cara.imp@example.com,member,TEAM-SECRET Camera\nSam Sound,SAM.imp@example.com,editor,TEAM-SECRET Sound; TEAM-SECRET Camera\nNo Mail,,member,\nBad Mail,not-an-address,member,\nBea again,bea.imp@example.com,member,\nCara twice,cara.imp@example.com,member,\nBoss,boss.imp@example.com,admin,\n'
      + Array.from({ length: 9 }, (_, i) => `Extra ${i},extra${i}.imp@example.com,member,`).join('\n') + '\n';
    await a.page.evaluate(async () => { const box = document.createElement('div'); box.id = 'mc'; document.body.append(box); const draw = () => box.replaceChildren(O.M.membersCard(O.team, draw)); draw(); });
    await a.page.click('#mc [data-import-people]');
    await until(() => a.page.evaluate(() => !!document.querySelector('#org-imp-file')));
    await a.page.setInputFiles('#org-imp-file', { name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-imp-rows')));
    const pv = await a.page.evaluate(() => ({ count: document.querySelector('.org-imp-count').textContent, rows: [...document.querySelectorAll('.org-imp-rows li')].map(li => [li.dataset.row, li.className, li.textContent]), map: [...document.querySelectorAll('select[data-field]')].map(s => s.dataset.field + '=' + s.value) }));
    const row = n => (pv.rows.find(r => r[0] === String(n)) || [])[2] || '', bad = n => ((pv.rows.find(r => r[0] === String(n)) || [])[1] || '') === 'org-imp-bad';
    ok('the file is read on the device and its columns matched (name, email, role, departments)', pv.map.join() === 'name=0,email=1,role=2,depts=3', pv.map);
    ok('the preview marks each problem: no address, not an address, already in the team, twice in the file, a second admin', bad(4) && /No email address/.test(row(4)) && bad(5) && /not an email address/.test(row(5)) && bad(6) && /In the team already/.test(row(6)) && bad(7) && /earlier row/.test(row(7)) && bad(8) && /Nobody is invited as an admin/.test(row(8)) && !/one admin/.test(row(8)), pv.rows);
    ok('…and notes what it will do: a role this team does not have becomes member, new departments are made', !bad(3) && /not a role here/.test(row(3)) && /New departments: TEAM-SECRET Sound, TEAM-SECRET Camera/.test(row(3)), row(3));
    ok('…and the seats: a team of 10 seats with its admin (who needs none) and one member has room for 9 invitations; the tenth and later are left out, saying why', /9 invitations to make/.test(pv.count) && bad(16) && /No seat left/.test(row(16)) && !bad(15), [pv.count, row(15), row(16)]);
    ok('nothing of the file was sent (not a name, not an address in plain)', !sent.some(s => /Cara Cam|cara\.imp|TEAM-SECRET Camera/.test(s)));
    await click(a, 'Next');
    let t = await until(async () => { const s = await sheetText(a); return /Invite 9 people/.test(s) && s; });
    ok('one confirmation: invite 9 people, with the pages new members get', !!t, await sheetText(a));
    await click(a, 'Do it');
    t = await until(async () => { const s = await sheetText(a); return /9 done/.test(s) && s; }, 60000);
    ok('…then the summary: 9 done, and the rows left out listed with why', !!t && /Left out/i.test(t) && /No seat left/.test(t) && /No email address/.test(t), await sheetText(a));
    const team = await a.page.evaluate(async () => { await O.settle(); const ms = O.team.members(); const cara = ms.find(m => m.email === 'cara.imp@example.com'), sam = ms.find(m => m.email === 'sam.imp@example.com'); return { invited: ms.filter(m => m.state === 'invited').length, cara: cara && O.D.namesOf(O.team, cara), sam: sam && O.D.namesOf(O.team, sam).sort(), samName: sam && sam.name, depts: O.team.depts().map(d => d.name).sort(), left: O.team.pending().n }; });
    ok('the invitations are made (9), with names and addresses, and their departments (made once each)', team.invited === 9 && team.cara.join() === 'TEAM-SECRET Camera' && team.sam.join() === 'TEAM-SECRET Camera,TEAM-SECRET Sound' && team.samName === 'Sam Sound' && team.depts.join() === 'TEAM-SECRET Camera,TEAM-SECRET Sound' && team.left === 0, team);
    const onB = await b.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); return O.team.members().filter(m => m.state === 'invited').length === 9; }));
    ok('…and a member\'s device sees them', onB === true);
    await click(a, 'Close');
    const full = await a.page.evaluate(async () => { const rows = O.I.fit(O.team, 'people', O.I.plan(O.team, 'people', [{ n: 2, cells: ['Late', 'late.imp@example.com'] }], { name: 0, email: 1 })); return rows[0].limit || ''; });
    ok('with every seat taken, a further import leaves everyone out, saying so', /No seat left/.test(full), full);

    /* ---- bookings from an .xlsx, a member's ---- */
    const book = xlsx([['Job', 'Shoot date', 'Customer', 'Stage', 'Location', 'Call'], ['TEAM-SECRET Alpha', 46100, 'Acme', 'Confirmed', 'Studio 1', '07:30'], ['TEAM-SECRET Bravo', '15/03/2026', 'Bolt', 'Wrapped', '', ''], ['', '16/03/2026', 'Nobody', '', '', ''], ['TEAM-SECRET Delta', 'next week', '', '', '', '']]);
    await b.page.evaluate(async () => { const m = await import('./js/org/import.js'); m.sheet(O.team, 'bookings'); });
    await until(() => b.page.evaluate(() => !!document.querySelector('#org-imp-file')));
    await b.page.setInputFiles('#org-imp-file', { name: 'jobs.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: book });
    await until(() => b.page.evaluate(() => !!document.querySelector('.org-imp-rows')));
    const bp = await b.page.evaluate(() => ({ count: document.querySelector('.org-imp-count').textContent, rows: [...document.querySelectorAll('.org-imp-rows li')].map(li => li.className + '|' + li.textContent) }));
    ok('an .xlsx of bookings: a date cell and a typed date both read; no title, and a date Vdex cannot read, are marked; a status not known is noted', /2 bookings to make/.test(bp.count) && /org-imp-ok\|Row 2: TEAM-SECRET Alpha · 2026-03-19/.test(bp.rows[0]) && /org-imp-ok\|Row 3: TEAM-SECRET Bravo · 2026-03-15.*not a status here/.test(bp.rows[1]) && /org-imp-bad.*No title/.test(bp.rows[2]) && /org-imp-bad.*not a date Vdex can read/.test(bp.rows[3]), bp);
    await click(b, 'Next'); await until(async () => /Make 2 bookings/.test(await sheetText(b)));
    await click(b, 'Do it');
    t = await until(async () => { const s = await sheetText(b); return /2 done/.test(s) && s; }, 30000);
    ok('…then the bookings are made, the rest listed with why', !!t && /2 left out/.test(t), await sheetText(b));
    const got = await a.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); const bs = O.store.db.bookings.filter(x => /TEAM-SECRET/.test(x.title)); return bs.length === 2 && bs.map(x => [x.title, x.date, x.client, x.status, x.address || '', x.start || ''].join('/')).sort(); }));
    ok('…and the admin\'s device has them, as the file said (status Enquiry where it was not known)', Array.isArray(got) && got[0] === 'TEAM-SECRET Alpha/2026-03-19/Acme/Confirmed/Studio 1/07:30' && got[1] === 'TEAM-SECRET Bravo/2026-03-15/Bolt/Enquiry//', got);
    const quota = await b.page.evaluate(() => { const u = O.team.usage; O.team.usage = () => ({ text: 50 * 1024 * 1024 - 1000, files: 0, quota: { text: 50 * 1024 * 1024, files: 1 } }); try { return O.I.fit(O.team, 'bookings', O.I.plan(O.team, 'bookings', [{ n: 2, cells: ['X', '2026-01-01'] }], { title: 0, date: 1 }))[0].limit || ''; } finally { O.team.usage = u; } });
    ok('bookings are kept within the team\'s room for text: past it, a row is left out, saying so', /room for text is full/.test(quota), quota);
    const memberPeople = await b.page.evaluate(() => O.I.sheet(O.team, 'people'));
    ok('a member cannot import people', memberPeople === null);
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
