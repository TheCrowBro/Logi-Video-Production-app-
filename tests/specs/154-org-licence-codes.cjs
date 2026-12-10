// Vdex for Organisations, the weekly licence check of desktop licence codes (docs/organisations-design.md §10.13):
//   a  what a code's normal life does is never found: its first computers, one computer replaced in a week; nothing is
//      noted while organisations are off
//   b  computers changed over and over: the buyer is warned (week 1 of 4, how to contest), the owner's list shows the
//      code; at the fourth week in a row nothing is stopped: a case is opened for the owner; the owner's Ban takes the
//      computers that came on off the code (they cannot come back), and the code takes no new computer, while its other
//      computers keep working, until the owner lifts it
//   c  copies of one installation, week after week: a case; the owner's Ban stops the code itself, until lifted
//   d  the desktop app, refused, says why and how to contest it
//   e  a code's case dismissed, or left 7 days, stops nothing: the count starts again, the buyer is told; one case per code
// ORG154=<letters> runs some groups only.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG154 || process.env.ORG154.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_CODE_CHECK: 'on' };

(async () => {
  const stops = [];
  try {
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const pass = 'a passphrase made up for spec 154', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), shopPair = await codes.newKeyPair();
    const owner = await codes.openKeyFile(ownerFile, pass);
    const org = await startOrg({ root: ROOT, vars: { ...VARS, LICENCE_SHOP_KEY: codes.b64u.enc(shopPair.pkcs8) }, limits: { checkFirstMs: WEEK - HOUR }, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey } }); stops.push(org);
    const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
    let serial = 9000, skew = 0;
    const codeFor = async (email, seats = 3) => codes.signCode(owner.privateKey, 1, { name: 'Dee Desk', email, seats, issued: '2026-11-02', serial: ++serial });
    const refOf = () => '1:' + serial;
    const id = n => 'install-check-' + String(n).padStart(8, '0');
    const act = (code, n, extra = {}) => org.fetch('/licence/activate', { method: 'POST', body: { code, install: id(n), os: 'Mac', ...extra } });
    const rel = (code, n) => org.fetch('/licence/release', { method: 'POST', body: { code, install: id(n) } });
    const at = async ms => { skew = ms; await org.flush(); await org.skew(ms); };
    const meterPeek = async () => (await org.peek({ meter: 1 })).chk;
    const row = async ref => ((await meterPeek()).codes || []).find(r => r.ref === ref) || null;
    // The code's weekly check: the Meter's alarm at the code's moment.
    const check = async ref => { const r = await row(ref); if (r) await at(Math.max(skew, r.next - Date.now() + 1000)); await org.alarm({ meter: 1 }); await org.settle(); return row(ref); };
    // One computer replaced: the old one let go, a new one on.
    const replace = async (code, gone, fresh) => { await rel(code, gone); return act(code, fresh); };
    const mails = to => org.mail.filter(m => m.to === to);
    const caseOf = async ref => ((await meterPeek()).cases || []).find(k => k.id === 'c:' + ref) || null;

    /* ---------------------------------------- a ---------------------------------------- */
    if (want('a')) {
      const email = 'normal@buyer.example', code = await codeFor(email), ref = refOf();
      const first = await Promise.all([1, 2, 3].map(n => act(code, n)));
      ok('a new code\'s first computers come on, and nothing is noted about them', first.every(r => r.status === 200) && !(await row(ref)), J([first.map(r => r.status), await row(ref)]));
      await at(skew + 8 * DAY);
      const one = await replace(code, 1, 4);
      const noted = await row(ref);
      ok('past its first week, a computer that comes on is noted for the week (a short tag, no name), with the buyer\'s address sealed', one.status === 200 && !!noted && noted.adds === 1 && JSON.parse(noted.tags).length === 1 && !!noted.mail && !noted.mail.includes('@'), J(noted));
      const c1 = await check(ref);
      ok('one computer replaced in a week is normal: the check finds nothing, emails nobody, and keeps nothing', !c1 && !mails(email).length, J([c1, mails(email).map(m => m.subject)]));
      await at(skew + DAY); await replace(code, 2, 5); await at(skew + 2 * DAY); await replace(code, 3, 6);
      const c2 = await check(ref);
      ok('…nor two in a week (the threshold is three)', !c2 && !mails(email).length, J(c2));
      await org.set({ vars: { ORG: 'off' } });
      await at(skew + DAY); await replace(code, 4, 7); await replace(code, 5, 8); await replace(code, 6, 9);
      ok('while organisations are off nothing is noted at all', !(await row(ref)), J(await row(ref)));
      await org.set({ vars: { ORG: 'on' } });
    }

    /* ---------------------------------------- b ---------------------------------------- */
    if (want('b')) {
      await at(0); // the computers' days are the real ones
      const email = 'sharing@buyer.example', code = await codeFor(email, 5), ref = refOf();
      for (const n of [11, 12, 13, 14, 15]) await act(code, n); // one at a time: the list is one record, and computers that come on at once can overwrite each other
      await at(skew + 8 * DAY);
      // A week of three computers coming on, each in place of one let go (11 and 12 stay all along).
      let next = 16; const turning = [13, 14, 15];
      const week = async () => { for (let i = 0; i < 3; i++) { await rel(code, turning.shift()); await act(code, next); turning.push(next++); } };
      await week();
      const n1 = await row(ref), c1 = await check(ref), m1 = mails(email);
      ok('three computers coming onto a code in a week is found: the buyer is warned, week 1 of 4, with what was found and how to contest', n1 && n1.adds + n1.swaps === 3 && c1 && c1.streak === 1 && m1.length === 1 && /week 1 of 4/.test(m1[0].text) && /3 computers came onto your licence code/.test(m1[0].text) && /reply to support@crowmade\.app/.test(m1[0].text), J([n1, c1, m1.map(m => m.text)]));
      const list = await admin({ op: 'checks' });
      ok('the owner\'s list shows the code, its week and what was found, no address', list.status === 200 && list.body.codes.some(c => c.ref === ref && c.streak === 1 && c.flags[0].kind === 'code' && c.flags[0].n === 3) && !J(list.body.codes).includes('@'), J(list.body));
      for (let w = 2; w <= 3; w++) { await at(skew + DAY); await week(); await check(ref); }
      ok('…the next weeks, week 2 and 3 of 4, warned each time', mails(email).length === 3 && /week 3 of 4/.test(mails(email)[2].text), J(mails(email).map(m => m.text.slice(0, 200))));
      await at(skew + DAY); await week();
      const tags = JSON.parse((await row(ref)).tags);
      const c4 = await check(ref), k = await caseOf(ref), last = mails(email).slice(-1)[0];
      ok('at the fourth week in a row nothing is stopped: no ban, and computers still come on', c4 && !c4.banned && !(await meterPeek()).bans.some(b => b.ref === ref), J(c4));
      ok('…a case is opened for the owner, with the four weeks\' evidence; the buyer is told a person will review it, and how to contest', !!k && JSON.parse(k.weeks).length === 4 && JSON.parse(k.weeks).every(w => w.flags[0].kind === 'code') && /a person at Vdex will review it/.test(last.text) && /reply to support@crowmade\.app/.test(last.text), J([k, last && last.text]));
      const listed = await admin({ op: 'checks' });
      ok('…the owner\'s list shows the case, no address', listed.body.cases.some(x => x.id === 'c:' + ref && x.ref === ref && x.weeks.length === 4) && !J(listed.body.cases).includes('@'), J(listed.body.cases));
      const ban = await admin({ op: 'decide', case: 'c:' + ref, do: 'ban' });
      const after4 = await row(ref), bans = (await meterPeek()).bans.filter(b => b.ref === ref); const lastB = mails(email).slice(-1)[0];
      ok('the owner\'s Ban: the computers that came on in those weeks are banned by their tags, and the code takes no new computer; the buyer is told how to contest', ban.status === 200 && after4 && after4.banned === 1 && after4.streak === 0 && J(bans.map(b => b.k).sort()) === J(['n:' + ref, ...tags.map(t => 'i:' + t)].sort()) && /four weeks in a row, and after a person at Vdex reviewed it/.test(lastB.subject + lastB.text) && /reply to support@crowmade\.app/.test(lastB.text) && !(await caseOf(ref)), J([after4, bans, tags, lastB && lastB.text]));
      const back = await act(code, next - 1), fresh = await act(code, 900), kept = await act(code, 11);
      ok('…a banned computer is off the list and cannot come back (`banned`, with the address to contest), no new one can come on, and a computer that was there before keeps working', back.status === 403 && back.body.error === 'banned' && back.body.contact === 'support@crowmade.app' && fresh.status === 403 && kept.status === 200, J([back.status, back.body, fresh.status, kept.status, kept.body]));
      const lift = await admin({ op: 'lift', ref }), gone = !(await meterPeek()).bans.some(b => b.ref === ref) && !(await row(ref)), after = await act(code, 900);
      ok('the owner lifts the code\'s ban (Lift ban with the code): the code is off the lists, and computers come on again', lift.status === 200 && gone && after.status === 200, J([lift.status, lift.body, gone, after.status, after.body]));
    }

    /* ---------------------------------------- c ---------------------------------------- */
    if (want('c')) {
      await at(0);
      const email = 'copies@buyer.example', code = await codeFor(email), ref = refOf();
      await act(code, 30, { turn: '' }); await act(code, 31);
      await at(skew + 8 * DAY);
      // A copy: the installation's licence file on two computers, each checking with the turn it holds.
      let n = 40;
      const copy = async () => { const a = await act(code, n, { turn: '' }); const t1 = a.body.turn; await act(code, n, { turn: t1 }); const s = await act(code, n, { turn: t1 }); n++; return s; };
      const s1 = await copy(), s2 = await copy();
      const c1 = await check(ref);
      ok('copies of an installation found twice in a week are found (copies), week 1 of 4', s1.status === 409 && s2.status === 409 && c1 && c1.streak === 1 && c1.flags && JSON.parse(c1.flags).some(f => f.kind === 'copies'), J([s1.body, c1]));
      for (let w = 2; w <= 4; w++) { await at(skew + DAY); await copy(); await copy(); await check(ref); }
      ok('…the fourth week opens a case and stops nothing', !!(await caseOf(ref)) && !(await meterPeek()).bans.some(b => b.ref === ref) && (await act(code, 31)).status === 200);
      await admin({ op: 'decide', case: 'c:' + ref, do: 'ban' });
      const bans = (await meterPeek()).bans.filter(b => b.ref === ref), last = mails(email).slice(-1)[0];
      const was = await act(code, 31), other = await act(code, 999);
      ok('the owner\'s Ban stops the code itself: every computer is off it and none can come on, until the owner lifts it', J(bans.map(b => b.k)) === J(['c:' + ref]) && was.status === 403 && other.status === 403 && /your licence code can no longer use it/.test(last.text), J([bans, was.status, other.status, last && last.text]));
      const lift = await admin({ op: 'lift', ref }), again = await act(code, 31);
      ok('…and works again once lifted', lift.status === 200 && again.status === 200, J([lift.status, again.status]));
    }

    /* ---------------------------------------- d ---------------------------------------- */
    if (want('d')) {
      const { createLicence } = require(path.join(ROOT, 'desktop/licence.js')), fs = require('fs'), os = require('os');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-154-'));
      const lic = createLicence({ dir, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey }, post: async () => ({ status: 403, body: { error: 'banned', contact: 'support@crowmade.app' } }), site: 'http://licence.test' });
      const r = await lic.enter(await codeFor('desk@buyer.example'));
      fs.rmSync(dir, { recursive: true, force: true });
      ok('the desktop app, refused by the check, says so and how to contest it (reply to support@crowmade.app)', r && /weekly licence check/.test(r.error) && /reply to support@crowmade\.app/.test(r.error), J(r));
    }

    /* ---------------------------------------- e ---------------------------------------- */
    if (want('e')) {
      // A code found four weeks in a row: its case.
      const fourWeeks = async (email, base) => {
        await at(0);
        const code = await codeFor(email, 5), ref = refOf();
        for (let n = base; n < base + 5; n++) await act(code, n);
        await at(skew + 8 * DAY);
        let next = base + 5; const turning = [base + 2, base + 3, base + 4];
        const week = async () => { await at(skew + DAY); for (let i = 0; i < 3; i++) { await rel(code, turning.shift()); await act(code, next); turning.push(next++); } };
        for (let w = 1; w <= 4; w++) { await week(); await check(ref); }
        return { code, ref, week, next: () => next };
      };
      const closedMail = e => mails(e).filter(m => /nothing to act on/.test(m.subject));
      const d = await fourWeeks('dismissed@buyer.example', 500);
      const dis = await admin({ op: 'decide', case: 'c:' + d.ref, do: 'dismiss' }), r = await row(d.ref), l = await admin({ op: 'checks' });
      ok('the owner\'s Dismiss stops nothing: no ban, computers come on, the count starts again from zero, the buyer is told there is nothing to act on, and it is logged', dis.status === 200 && !(await meterPeek()).bans.some(b => b.ref === d.ref) && (await act(d.code, d.next() - 1)).status === 200 && r && r.streak === 0 && !r.banned && J(JSON.parse(r.weeks)) === '[]' && !(await caseOf(d.ref)) && closedMail('dismissed@buyer.example').length === 1 && l.body.decided.some(x => x.id === 'c:' + d.ref && x.how === 'dismissed'), J([dis, r, closedMail('dismissed@buyer.example')]));
      await d.week(); const again = await check(d.ref);
      ok('…found again, it is week 1 of 4 and no case', again && again.streak === 1 && !(await caseOf(d.ref)) && /week 1 of 4/.test(mails('dismissed@buyer.example').slice(-1)[0].text), J(again));
      // (The fifth weekly check falls on the day the case closes by itself: for this one, a case is left open 10 days.)
      await org.set({ limits: { checkCaseDays: 10 } });
      const g = await fourWeeks('lapsed@buyer.example', 600), k = await caseOf(g.ref);
      await g.week(); await check(g.ref);
      const k5 = await caseOf(g.ref), cases = ((await meterPeek()).cases || []).filter(x => x.ref === g.ref);
      await org.set({ limits: { checkCaseDays: null } });
      ok('one case per code: found again at week 5 while it is open, the same case gains the week\'s evidence; nothing is banned', cases.length === 1 && k5.at === k.at && JSON.parse(k5.weeks).length === 5 && !(await meterPeek()).bans.some(b => b.ref === g.ref), J(cases));
      await at(Math.max(skew, k.at + 7 * DAY - Date.now() + 60e3)); await org.alarm({ meter: 1 }); await org.settle();
      const r2 = await row(g.ref), l2 = await admin({ op: 'checks' });
      ok('a code\'s case nobody decides closes by itself after 7 days, as dismissed: no ban, the count from zero, the buyer told, logged', !(await caseOf(g.ref)) && !(await meterPeek()).bans.some(b => b.ref === g.ref) && (!r2 || (r2.streak === 0 && !r2.banned)) && closedMail('lapsed@buyer.example').length === 1 && l2.body.decided.some(x => x.id === 'c:' + g.ref && x.how === 'lapsed'), J([r2, l2.body.decided]));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
