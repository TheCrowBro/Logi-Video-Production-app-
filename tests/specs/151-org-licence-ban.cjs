// Vdex for Organisations, the weekly licence check's ban (docs/organisations-design.md §10.13): when the same member is
// found again at the next three weekly checks after the warning (four in a row), nothing is banned: a case is opened for
// the owner. Only the owner's Ban (a signed note) bans: the member can no longer sign in to any team: their email
// address, their devices' keys and their desktop computers' install tags (the desktop app names its computer's tag when
// it signs in), until the owner lifts it. The rest of the team keeps working.
//   a  four weeks: three warnings (week 1, 2, 3 of 4), then a case and a warning that a person will review it, and no
//      ban; the owner's Ban bans, with its email (how to contest it)
//   b  the banned member's devices are refused by the team (`banned`, with the address to write to); their socket closes;
//      everyone else in the team carries on
//   c  the address, each device and the desktop's install tag sign in to no team (a new code, a renewal, a join, a
//      start), whichever of them is used; anyone else signs in as before
//   d  a paid-status mismatch, however long, bans nobody
// ORG151=<letters> runs some groups only (a and b go together).
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG151 || process.env.ORG151.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 500, codesPerAddressHour: 500, openPerMinute: 5000, openPerDay: 50000, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, invitePerTeamDay: 500 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const TAG = 'DeskTopTag_1', TAG2 = 'OtherTag_123';

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  try {
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const ownerFile = await codes.createKeyFile({ kid: 1, passphrase: 'a passphrase made up for spec 151', label: 'owner', iterations: 2000 }), owner = await codes.openKeyFile(ownerFile, 'a passphrase made up for spec 151');
    // One day of clashes a week is enough here (checkClashDays, 3 for real), so four weeks take four days of use.
    const org = await open({ vars: VARS, limits: { ...ROOMY, checkFirstMs: WEEK - HOUR, checkClashDays: 1 }, keys: { 1: ownerFile.publicKey } }), T = org.K.proto.ORG_TERMS_VERSION;
    const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
    const cases = async () => (await org.peek({ meter: 1 })).chk.cases || [];
    let n = 0;
    const adminOf = async () => { const a = await org.person('admin@ban' + (++n) + '.example'); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
    // A sign-in as the app makes it; the desktop app's carries its computer's install tag.
    const signIn = async (p, { tag, purpose = 'join' } = {}) => {
      const after = Date.now(), s = await org.fetch('/org/auth/start', { method: 'POST', ip: p.ip, body: { email: p.email, purpose, terms: T } });
      if (s.status !== 200) return s;
      const code = await org.codeFor(p.email, { after }), at = org.now(), proof = await p.dev.sign('auth', { email: p.email, purpose, did: p.did, at });
      const r = await org.fetch('/org/auth/verify', { method: 'POST', ip: p.ip, headers: tag ? { 'X-Vdex-Install': tag } : {}, body: { email: p.email, code, purpose, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: p.kind }, at, proof } });
      if (r.status === 200) { p.token = r.body.token; p.ah = r.body.ah; }
      return r;
    };
    const admitted = async (a, p, mid) => { await p.join(a.tid, mid); await a.sync(); const r = await a.admit(p.req); if (r.status !== 200) throw new Error('not admitted: ' + J(r.body)); await p.joined(); p.cursor = ''; return p; };
    const memberOf = async (a, email, o = {}) => { const inv = await a.invite(email, undefined, { mail: false }); const p = await org.person(email, o); const s = await signIn(p, o); if (s.status !== 200) throw new Error('sign-in: ' + J(s.body)); return admitted(a, p, inv.mid); };
    const deviceOf = async (a, m, o = {}) => { const p = await org.person(m.email, o); const s = await signIn(p, o); if (s.status !== 200) throw new Error('sign-in: ' + J(s.body)); return admitted(a, p, m.mid); };
    const from = (p, place) => p.api('GET', '/t/' + p.tid + '/sync?since=', undefined, { headers: { 'X-Test-Place': place } });
    const peek = tid => org.peek({ team: tid });
    let skew = 0;
    const at = async ms => { skew = ms; await org.flush(); await org.skew(ms); };
    const check = async t => { const next = (await peek(t.tid)).chk.next; await at(Math.max(skew, next - Date.now() + 1000)); await org.alarm({ team: t.tid }); await org.flush(); await org.settle(); return (await peek(t.tid)).chk; };
    const bans = async () => (await org.peek({ meter: 1 })).chk.bans;
    const mails = (a, re) => org.mail.filter(m => m.to === a.email && re.test(m.subject));

    if (want('a') || want('b') || want('c')) {
      const a = await adminOf(), m = await memberOf(a, 'shared@member.example'), desk = await deviceOf(a, m, { kind: 'desktop', tag: TAG }), o = await memberOf(a, 'other@member.example');
      await org.alarm({ team: a.tid });
      const weeks = [];
      for (let w = 1; w <= 4; w++) {
        await at(skew + DAY); await from(m, 'GB-ENG'); await from(desk, 'ES-CT'); await from(o, 'GB-ENG');
        if (w === 4) m.socket = await m.live();
        weeks.push(await check(a));
      }
      /* ---------------------------------------- a ---------------------------------------- */
      const warns = mails(a, /weekly licence check found something/);
      ok('weeks 1, 2 and 3 each warn the admin (week 1, 2, 3 of 4), and nobody is banned yet', J(weeks.slice(0, 3).map(c => c.streak)) === '[1,2,3]' && weeks.slice(0, 3).every(c => !Object.keys(c.banned).length) && J(warns.slice(0, 3).map(x => /week (\d) of 4/.exec(x.text)[1])) === '["1","2","3"]', J([weeks.map(c => c.streak), warns.map(x => x.subject)]));
      const c4 = weeks[3], k = (await cases()).filter(x => x.tid === a.tid), kw = k[0] && JSON.parse(k[0].weeks), keys = k[0] && JSON.parse(k[0].keys);
      ok('the fourth week in a row bans nobody: the ban list is empty, the member\'s devices still work and the socket stays open', !Object.keys(c4.banned).length && !(await bans()).length && (await from(m, 'GB-ENG')).status === 200 && !m.socket.closed && !mails(a, /stopped a sign-in/).length, J([c4.banned, await bans(), m.socket.closed]));
      ok('…it opens one case for the owner: the team, the member, when it opened, what a ban would cover (the address\'s hash, both devices, the desktop\'s install tag) and the four weeks\' evidence, no address', k.length === 1 && k[0].mid === m.mid && k[0].id === 'm:' + a.tid + ':' + m.mid && k[0].at > 0 && J(keys.map(x => x[0]).sort()) === J(['a', 'd', 'd', 'i']) && kw.length === 4 && kw.every(w => w.flags.length === 1 && w.flags[0].kind === 'shared') && !J(k).includes('@'), J(k));
      ok('…and the admin\'s fourth warning says a person at Vdex will review it and may suspend that member\'s sign-in, never that a ban follows by itself', warns.length === 4 && /a person at Vdex will review it and may then suspend that member's sign-in/.test(warns[3].text) && /Nothing changes unless they decide so/.test(warns[3].text) && !/will not be able to sign in/.test(warns.map(x => x.text).join()), J(warns[3] && warns[3].text));
      const decided = await admin({ op: 'decide', case: k[0].id, do: 'ban' }); await org.flush(); await org.settle();
      const cb = (await peek(a.tid)).chk;
      const b = await bans(), mine = b.filter(x => x.mid === m.mid), banMail = mails(a, /stopped a sign-in in your team after four weekly checks/);
      ok('the owner\'s Ban (a signed note naming the case) bans the member it found, only them, and closes the case', decided.status === 200 && decided.body.how === 'banned' && J(Object.keys(cb.banned)) === J([m.mid]) && J(cb.banned[m.mid].kinds) === J(['shared']) && !(await cases()).length, J([decided, cb.banned]));
      ok('…on the ban list: the address\'s hash, both devices, and the desktop\'s install tag', J(mine.map(x => x.k[0]).sort()) === J(['a', 'd', 'd', 'i']) && !b.some(x => x.mid === o.mid || x.mid === a.mid), J(b));
      ok('…the admin is emailed the ban, that a person reviewed it, what was found, that the rest of the team works on, and how to contest it (reply to support@crowmade.app)', banMail.length === 1 && /after a person at Vdex reviewed it, 1 member of your team can no longer sign in to any team on Vdex/.test(banMail[0].text) && /rest of your team keeps working/.test(banMail[0].text) && /To contest it, reply to support@crowmade\.app/.test(banMail[0].text) && !banMail[0].text.includes(m.mid), J(banMail.map(x => x.text)));
      const row = ((await org.peek({ meter: 1 })).chk.teams || []).find(r => r.tid === a.tid);
      ok('…and the owner\'s list says the team has a banned member', !!row && JSON.parse(row.banned).includes(m.mid), J(row));
      const again = await admin({ op: 'decide', case: k[0].id, do: 'ban' });
      ok('a case decided already cannot be decided again (`not-found`)', again.status === 404, J(again));

      /* ---------------------------------------- b ---------------------------------------- */
      const [r1, r2] = [await from(m, 'GB-ENG'), await desk.api('POST', '/t/' + a.tid + '/live-ticket')];
      ok('the banned member\'s devices are refused by the team: `banned` (403), with the address to write to', [r1, r2].every(r => r.status === 403 && r.body.error === 'banned' && r.body.contact === 'support@crowmade.app'), J([r1, r2]));
      ok('…and their open socket was closed', !!m.socket.closed, J(m.socket.closed));
      const [sa, so, push] = [await a.sync(), await o.sync(), await o.push('booking:bk' + (n++), { id: 'bk' + (n - 1), title: 'A shoot', date: '2027-01-10' })];
      ok('the rest of the team keeps working: the admin and another member sync, and write', sa.status === 200 && so.status === 200 && push.result && push.result.ok, J([sa.status, so.status, push.result]));

      /* ---------------------------------------- c ---------------------------------------- */
      if (want('c')) {
        const again = await signIn(m), newDev = await org.person(m.email), withAddr = await signIn(newDev);
        const sameKeys = await org.person('someone@else.example'); sameKeys.dev = desk.dev; sameKeys.did = desk.did; sameKeys.kind = 'desktop'; const withKeys = await signIn(sameKeys, { purpose: 'start' }); // (anyone may be sent a code to start a team)
        const sameDesk = await org.person('third@else.example', { kind: 'desktop' }), withTag = await signIn(sameDesk, { tag: TAG, purpose: 'start' });
        const other = await org.person('fourth@else.example', { kind: 'desktop' }), fine = await signIn(other, { tag: TAG2, purpose: 'start' });
        const banned = r => r.status === 403 && r.body.error === 'banned' && r.body.contact === 'support@crowmade.app';
        ok('the banned address signs in nowhere, on its old device or a new one', banned(again) && banned(withAddr), J([again, withAddr]));
        ok('…nor does its device with another address, nor its desktop computer (by its install tag) with a new device and another address', banned(withKeys) && banned(withTag), J([withKeys, withTag]));
        ok('…and someone else signs in as before (another desktop, another address)', fine.status === 200 && !!fine.body.token, J(fine));
        const t0 = org.now(), sig = await m.dev.sign('auth', { token: m.token, at: t0 });
        const renew = await org.fetch('/org/auth/refresh', { method: 'POST', body: { token: m.token, at: t0, sig } });
        const join = await m.api('POST', '/join', { tid: a.tid, mid: m.mid, req: m.req }), start = await m.api('POST', '/teams', {});
        ok('a sign-in made before the ban renews nothing, joins no team and starts none', banned(renew) && banned(join) && banned(start), J([renew, join, start]));
      }
    }

    /* ---------------------------------------- d ---------------------------------------- */
    if (want('d')) {
      const a = await adminOf(); await memberOf(a, 'one@over.example'); await memberOf(a, 'two@over.example');
      await org.alarm({ team: a.tid }); await org.hooks({ seats: 1 });
      const weeks = []; for (let w = 1; w <= 5; w++) weeks.push(await check(a));
      await org.hooks({ reset: true });
      ok('a paid-status mismatch found five weeks in a row is warned of each week and bans nobody', J(weeks.map(c => c.streak)) === '[1,2,3,4,5]' && weeks.every(c => !Object.keys(c.banned).length) && !(await bans()).some(x => x.tid === a.tid), J(weeks.map(c => [c.streak, c.banned])));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
