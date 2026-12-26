// Vdex for Organisations, the weekly licence check of desktop licence codes made fair (docs/organisations-design.md
// §10.13), after its review:
//   a  computers put into seats the buyer paid for are not sharing: a studio filling a 20-seat code week after week is
//      never found; a computer counts only when it takes the place of another (a swap, or a seat let go that week), and
//      the threshold grows with the code's seats
//   b  a code found four weeks in a row and banned by the owner loses every computer that came on in those four weeks,
//      as its email says
//   c  a warning that cannot be sent (no notice left in the day, Resend failing) is owed and sent later, and no case
//      opens while it is owed
//   d  desktop codes are checked only once ORG_CODE_CHECK is on (privacy.html and terms.html describe it), not merely
//      because organisations are
// ORG156=<letters> runs some groups only.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG156 || process.env.ORG156.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_CODE_CHECK: 'on' };

(async () => {
  const stops = [];
  try {
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const pass = 'a passphrase made up for spec 156', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), shopPair = await codes.newKeyPair();
    const owner = await codes.openKeyFile(ownerFile, pass);
    const org = await startOrg({ root: ROOT, vars: { ...VARS, LICENCE_SHOP_KEY: codes.b64u.enc(shopPair.pkcs8) }, limits: { checkFirstMs: WEEK - HOUR }, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey } }); stops.push(org);
    const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
    let serial = 7000, skew = 0;
    const codeFor = async (email, seats = 3) => codes.signCode(owner.privateKey, 1, { name: 'Dee Desk', email, seats, issued: '2026-11-02', serial: ++serial });
    const refOf = () => '1:' + serial;
    const id = n => 'install-fair-' + String(n).padStart(8, '0');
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

    /* ---------------------------------------- a ---------------------------------------- */
    if (want('a')) {
      await at(0);
      const email = 'studio@buyer.example', code = await codeFor(email, 20), ref = refOf();
      for (const n of [1, 2, 3]) await act(code, n);
      await at(skew + 8 * DAY);
      let next = 4;
      const noted = [];
      for (let w = 0; w < 4; w++) { for (let i = 0; i < 4; i++) await act(code, next++); noted.push(await row(ref)); await at(skew + 7 * DAY); await org.alarm({ meter: 1 }); await org.settle(); }
      ok('a studio putting 4 computers a week into its 20-seat code, four weeks running, is never found: nothing noted, nobody warned, nothing banned', noted.every(r => !r) && !(await row(ref)) && !mails(email).length && !(await meterPeek()).bans.some(b => b.ref === ref), J([await row(ref), mails(email).map(m => m.subject)]));
      // Three replaced a week on the same 20-seat code: below 30% of its seats (6).
      const st = []; for (let i = 0; i < 3; i++) st.push((await rel(code, 4 + i)).status, (await act(code, next++)).status);
      const n1 = await row(ref), c1 = await check(ref);
      ok('…three computers replaced in a week on a 20-seat code is noted but not found (the threshold is 30% of its seats, 6)', !!n1 && n1.adds === 3 && n1.seats === 20 && !c1 && !mails(email).length, J([n1, c1, st]));
      for (let i = 0; i < 6; i++) { await rel(code, 7 + i); await act(code, next++); }
      const c2 = await check(ref);
      ok('…six replaced in a week is found', !!c2 && c2.streak === 1 && /6 computers came onto your licence code/.test((mails(email)[0] || {}).text || ''), J([c2, mails(email).map(m => m.text)]));
    }

    /* ---------------------------------------- b ---------------------------------------- */
    if (want('b')) {
      await at(0);
      const email = 'fourweeks@buyer.example', code = await codeFor(email, 5), ref = refOf();
      for (const n of [100, 101, 102, 103, 104]) await act(code, n);
      await at(skew + 8 * DAY);
      let next = 105; const turning = [102, 103, 104], came = [];
      for (let w = 1; w <= 4; w++) { await at(skew + DAY); for (let i = 0; i < 3; i++) { await rel(code, turning.shift()); await act(code, next); came.push(next); turning.push(next++); } await check(ref); }
      await admin({ op: 'decide', case: 'c:' + ref, do: 'ban' });
      const bans = (await meterPeek()).bans.filter(b => b.ref === ref).map(b => b.k), tags = bans.filter(k => k.startsWith('i:'));
      ok('a code banned by the owner after the fourth week bans every computer that came on in the four weeks (12 here), not only the last week\'s', tags.length === 12 && bans.includes('n:' + ref), J(bans));
      const last = mails(email).slice(-1)[0];
      ok('…as the email says', !!last && /computers that came onto your code in these weeks/.test(last.text), J(last && last.text));
      await admin({ op: 'lift', ref });
    }

    /* ---------------------------------------- c ---------------------------------------- */
    if (want('c')) {
      await at(0);
      const email = 'owed@buyer.example', code = await codeFor(email, 5), ref = refOf();
      for (const n of [200, 201, 202, 203, 204]) await act(code, n);
      await at(skew + 8 * DAY);
      let next = 205; const turning = [202, 203, 204];
      const week = async () => { await at(skew + DAY); for (let i = 0; i < 3; i++) { await rel(code, turning.shift()); await act(code, next); turning.push(next++); } };
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '1' } }); // no notice left for the day
      await week(); const c1 = await check(ref);
      ok('a code\'s warning with no notice left for the day is not sent, and is owed', !!c1 && c1.streak === 1 && !!c1.owe && !mails(email).length, J(c1));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' } });
      await at(skew + HOUR + 60e3); await org.alarm({ meter: 1 }); await org.settle();
      const r1 = await row(ref);
      ok('…and is sent at a later Meter alarm, once a notice is left (week 1 of 4)', mails(email).length === 1 && /week 1 of 4/.test(mails(email)[0].text) && !r1.owe, J([r1, mails(email).map(m => m.text.slice(0, 300))]));
      org.mailStatus = 500; // Resend fails from now on
      for (let w = 2; w <= 4; w++) { await week(); await check(ref); }
      const r4 = await row(ref), b4 = (await meterPeek()).bans.filter(b => b.ref === ref);
      const k4 = ((await meterPeek()).cases || []).filter(k => k.ref === ref);
      ok('while a warning is owed (Resend failing), the fourth week opens no case and bans nothing: the count waits at week 3', r4.streak === 3 && !r4.banned && !b4.length && !k4.length && !!r4.owe, J([r4, b4, k4]));
      org.mailStatus = 200;
      await at(skew + HOUR + 60e3); await org.alarm({ meter: 1 }); await org.settle();
      await week(); const r5 = await check(ref), k5 = ((await meterPeek()).cases || []).filter(k => k.ref === ref);
      ok('…once it is sent, the next week found opens the case as before (and bans nothing by itself)', mails(email).length >= 2 && !!r5 && !r5.banned && k5.length === 1, J([r5, k5, mails(email).length]));
      await admin({ op: 'lift', ref });
    }

    /* ---------------------------------------- d ---------------------------------------- */
    if (want('d')) {
      await org.set({ vars: { ORG_CODE_CHECK: '' } });
      await at(0);
      const email = 'undisclosed@buyer.example', code = await codeFor(email, 3), ref = refOf();
      for (const n of [300, 301, 302]) await act(code, n);
      await at(skew + 8 * DAY);
      let next = 303; for (let i = 0; i < 3; i++) { await rel(code, 300 + i); await act(code, next++); }
      const r = await row(ref);
      await org.set({ vars: { ORG_CODE_CHECK: 'on' } });
      ok('with organisations on but ORG_CODE_CHECK not set, no desktop code is noted at all (its buyers were not told of the check)', !r && !mails(email).length, J(r));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
