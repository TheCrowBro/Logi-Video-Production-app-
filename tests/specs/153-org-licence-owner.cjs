// Vdex for Organisations, the weekly licence check in the owner's tools (docs/organisations-design.md §10.13, §10.12):
//   a  `checks` (a note signed with the owner's key, as every tool's): each team it found something in, with what it
//      found (kinds and counts), the week of four, its banned members and its admin's address; and the ban list
//      and the open cases (the team, the member, when it opened, what a ban would cover, each week's evidence); `decide`
//      with Ban bans (and is logged), and nothing else does
//   b  `lift`: one member's ban, or every one of a team's: they sign in and work again, and the team's count of weeks
//      starts again; anything else is refused, and a note not signed with the owner's key does nothing
//   c  the weekly summary email to the owner: at support@crowmade.app unless ORG_CHECK_EMAIL names another address;
//      the week's counts, the open cases and the teams on the list by id, no address
//   d  the owner's page (tools/licence-generator.html) has the list, Ban, Dismiss and Lift ban, signed like its other
//      requests
//   e  Dismiss bans nothing, starts the member's count again from zero, tells the admin there is nothing to act on, and
//      is logged
//   f  a case nobody decides closes by itself after 7 days, as dismissed: nothing banned, the count from zero, the
//      admin told; the next summary lists it among those closed undecided
//   g  one case per member: while it is open the weekly checks go on and add their evidence to it, no second case
//   h  a case due to close by itself whose team does not answer is tried again an hour on, not at every alarm (the
//      Meter's alarm is not set a second on), and closes once the team answers
//   i  a case the Meter did not take (its weekly report failed) is not kept by the team alone: the member is not stuck,
//      and four weeks found again open a case the owner sees
//   j  a case is logged as banned only when the team banned the member: the owner's Ban on a case the team no longer
//      holds (decided already, its closing in the Meter failed) is refused and logs nothing; and a Ban whose closing
//      failed, then closed by itself, is logged as banned, not as closed undecided
// ORG153=<letters> runs some groups only (a and b go together).
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG153 || process.env.ORG153.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 500, codesPerAddressHour: 500, openPerMinute: 5000, openPerDay: 50000, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, invitePerTeamDay: 500 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  try {
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const pass = 'a passphrase made up for spec 153', ownerFile = await codes.createKeyFile({ kid: 1, passphrase: pass, label: 'owner', iterations: 2000 }), stranger = await codes.newKeyPair(), shopPair = await codes.newKeyPair();
    const owner = await codes.openKeyFile(ownerFile, pass);
    const org = await open({ vars: VARS, limits: { ...ROOMY, checkFirstMs: WEEK - HOUR, checkClashDays: 1 }, keys: { 1: ownerFile.publicKey, 2: shopPair.publicKey } }), T = org.K.proto.ORG_TERMS_VERSION;
    const admin = async (v, key = owner.privateKey) => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', key, 1, { at: org.now(), ...v }) });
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

    // As the app does, a device whose sign-in has run out over the weeks signs in again.
    const fresh = async (p, place) => { if ((await from(p, place)).status === 401) { await signIn(p); await from(p, place); } };
    const shared = async (m, d) => { await at(skew + DAY); await fresh(m, 'GB-ENG'); await fresh(d, 'ES-CT'); };

    let a, m, desk;
    if (want('a') || want('b')) {
      a = await adminOf(); m = await memberOf(a, 'shared@member.example'); desk = await deviceOf(a, m);
      await org.alarm({ team: a.tid });
      await shared(m, desk); await check(a);
      /* ---------------------------------------- a ---------------------------------------- */
      const l1 = await admin({ op: 'checks' }), row = (l1.body.teams || []).find(t => t.tid === a.tid);
      ok('`checks` lists each team the check found something in: its admin\'s address, the week of four, and what was found (kinds, counts, countries), for each member by id', l1.status === 200 && !!row && row.admin === a.email && row.streak === 1 && row.flags.length === 1 && row.flags[0].kind === 'shared' && row.flags[0].mid === m.mid && row.flags[0].days === 1 && J(row.flags[0].countries) === J(['ES', 'GB']) && J(row.banned) === '[]' && J(l1.body.cases) === '[]', J(l1));
      for (let w = 2; w <= 4; w++) { await shared(m, desk); await check(a); }
      const l2 = await admin({ op: 'checks' }), row2 = (l2.body.teams || []).find(t => t.tid === a.tid), k = (l2.body.cases || []).find(x => x.tid === a.tid);
      ok('…after the fourth week, nobody banned: no banned member, an empty ban list', !!row2 && J(row2.banned) === '[]' && !l2.body.bans.length, J(l2.body));
      ok('…and an open case: the team, the member, when it opened and when it closes by itself (7 days on), what a ban would cover (address, devices), and the four weeks\' evidence, no address', !!k && k.id === 'm:' + a.tid + ':' + m.mid && k.mid === m.mid && k.due - k.at === 7 * DAY && J(k.keys.map(x => x[0]).sort()) === J(['a', 'd', 'd']) && k.weeks.length === 4 && k.weeks.every(w => w.flags[0].kind === 'shared' && J(w.flags[0].countries) === J(['ES', 'GB'])) && !J(k).includes('@'), J(l2.body.cases));
      const badCase = await admin({ op: 'decide', case: 'x', do: 'ban' }), badDo = await admin({ op: 'decide', case: k.id, do: 'suspend' }), stranger2 = await admin({ op: 'decide', case: k.id, do: 'ban' }, await codes.importPrivate(codes.b64u.enc(stranger.pkcs8)));
      ok('a decision that names no case, or neither Ban nor Dismiss, is `bad-request`; one not signed with the owner\'s key is `unauthorised`; none bans', badCase.status === 400 && badDo.status === 400 && stranger2.status === 401 && !(await bans()).length, J([badCase.status, badDo.status, stranger2.status]));
      const ban = await admin({ op: 'decide', case: k.id, do: 'ban' }), l2b = await admin({ op: 'checks' }), row2b = (l2b.body.teams || []).find(t => t.tid === a.tid);
      ok('the owner\'s Ban: its banned member, the ban list with what is banned (address, devices) and for which team and member, no address; the case closed, and logged', ban.status === 200 && !!row2b && J(row2b.banned) === J([m.mid]) && J(l2b.body.bans.filter(b => b.mid === m.mid).map(b => b.kind).sort()) === J(['a', 'd', 'd']) && !J(l2b.body.bans).includes('@') && !l2b.body.cases.length && l2b.body.decided[0].id === k.id && l2b.body.decided[0].how === 'banned', J(l2b.body));
      /* ---------------------------------------- b ---------------------------------------- */
      const unsigned = await org.fetch('/org/admin', { method: 'POST', body: { op: 'lift', tid: a.tid, mid: m.mid } }), other = await admin({ op: 'lift', tid: a.tid, mid: m.mid }, await codes.importPrivate(codes.b64u.enc(stranger.pkcs8)));
      const badTid = await admin({ op: 'lift', tid: 'not-a-team' }), badMid = await admin({ op: 'lift', tid: a.tid, mid: 'x' }), nothing = await admin({ op: 'lift' });
      const still = await from(m, 'GB-ENG');
      ok('a lift not signed with the owner\'s key is `unauthorised` and lifts nothing; one that names no team, member or code is `bad-request`', unsigned.status === 401 && other.status === 401 && [badTid, badMid, nothing].every(r => r.status === 400) && still.status === 403 && still.body.error === 'banned', J([unsigned.status, other.status, badTid.status, badMid.status, nothing.status, still.status]));
      const lift = await admin({ op: 'lift', tid: a.tid, mid: m.mid });
      const again = await signIn(m), works = await from(m, 'GB-ENG'), works2 = await from(desk, 'GB-ENG');
      const c = (await peek(a.tid)).chk, l3 = await admin({ op: 'checks' });
      ok('`lift` with the team and the member: they sign in again, and both their devices work', lift.status === 200 && again.status === 200 && works.status === 200 && works2.status === 200, J([lift, again.status, works.status, works2.status]));
      ok('…the ban list and the owner\'s list no longer hold them, and the team\'s count of weeks starts again', !l3.body.bans.some(b => b.mid === m.mid) && !(l3.body.teams || []).some(t => t.tid === a.tid) && c.streak === 0 && !Object.keys(c.banned).length, J([l3.body, c]));
      await shared(m, desk); const c2 = await check(a);
      ok('…so the same thing found again is week 1 of 4, with a warning, and no ban', c2.streak === 1 && !Object.keys(c2.banned).length, J(c2));
      await shared(m, desk); const c3 = await check(a);
      const clear = await admin({ op: 'lift', tid: a.tid }); await shared(m, desk); const c4 = await check(a);
      ok('`lift` with the team alone, on a team found two weeks running and banned nothing (the owner found it was normal use): its count starts again, week 1 of 4', c3.streak === 2 && clear.status === 200 && c4.streak === 1, J([c3, clear.status, c4.streak]));
    }

    /* ---------------------------------------- c ---------------------------------------- */
    if (want('c')) {
      if (!a) { a = await adminOf(); m = await memberOf(a, 'shared@member.example'); desk = await deviceOf(a, m); await org.alarm({ team: a.tid }); await shared(m, desk); await check(a); }
      await org.alarm({ meter: 1 });
      const meta = JSON.parse(((await org.peek({ meter: 1 })).chk.meta.find(r => r.k === 'sum') || { v: '{}' }).v);
      const summaries = () => org.mail.filter(x => /^Vdex weekly licence check: /.test(x.subject));
      const before = summaries().length;
      await at(Math.max(skew, meta.next - Date.now() + 1000)); await org.alarm({ meter: 1 }); await org.settle();
      const s = summaries().slice(before);
      ok('once a week the owner is emailed a summary, at support@crowmade.app: the week\'s counts and the teams on the list by id, and where the evidence is; no address', s.length === 1 && s[0].to === 'support@crowmade.app' && /\d+ teams? checked, \d+ with something found, \d+ cases? opened, \d+ bans? you decided/.test(s[0].text) && s[0].text.includes('- team ' + a.tid + ': shared') && /Licence checks/.test(s[0].text) && !s[0].text.includes(a.email) && !/@(?!crowmade)/.test(s[0].text), J(s.map(x => [x.to, x.text])));
      await org.alarm({ meter: 1 }); await org.settle();
      ok('…once: the Meter\'s alarm again the same week sends nothing more', summaries().length === before + 1, J(summaries().length - before));
      await org.set({ vars: { ORG_CHECK_EMAIL: 'checks@owner.example' } });
      const meta2 = JSON.parse((await org.peek({ meter: 1 })).chk.meta.find(r => r.k === 'sum').v);
      await at(Math.max(skew, meta2.next - Date.now() + 1000)); await org.alarm({ meter: 1 }); await org.settle();
      const s2 = summaries().slice(before + 1);
      ok('…at the address ORG_CHECK_EMAIL names, when it is set (a setting of the Worker\'s, in Cloudflare\'s dashboard)', s2.length === 1 && s2[0].to === 'checks@owner.example', J(s2.map(x => x.to)));
      await org.set({ vars: { ORG_CHECK_EMAIL: null } });
    }

    /* ---------------------------------------- d ---------------------------------------- */
    if (want('d')) {
      const page = fs.readFileSync(path.join(ROOT, 'tools/licence-generator.html'), 'utf8');
      ok('the owner\'s page has Licence checks, Ban, Dismiss and Lift ban, each a note signed with the unlocked key as the page\'s other requests, with a case, a team, a member or a code', /id="teamchecks"[^>]*>Licence checks</.test(page) && /id="checklift"[^>]*>Lift ban</.test(page) && /id="checkban"[^>]*>Ban</.test(page) && /id="checkdismiss"[^>]*>Dismiss</.test(page) && /extra\.case = id/.test(page) && /checks\('decide', 'ban'\)/.test(page) && /checks\('decide', 'dismiss'\)/.test(page) && /Open cases/.test(page) && /signNote\('org-admin', key\.privateKey, key\.kid, \{ op, at: Date\.now\(\), \.\.\.extra \}\)/.test(page) && /extra\.tid = tid/.test(page) && /extra\.mid = mid/.test(page) && /extra\.ref = ref/.test(page) && /checks\('checks'\)/.test(page) && /checks\('lift'\)/.test(page));
    }

    // A team with a member found four weeks in a row: its case.
    const caseOf = async () => {
      const t = await adminOf(), x = await memberOf(t, 'four@weeks' + n + '.example'), d = await deviceOf(t, x);
      await org.alarm({ team: t.tid });
      for (let w = 1; w <= 4; w++) { await shared(x, d); await check(t); }
      const k = ((await org.peek({ meter: 1 })).chk.cases || []).find(r => r.tid === t.tid);
      return { t, x, d, k };
    };
    const closed = t => mails(t, /nothing to act on/);

    /* ---------------------------------------- e ---------------------------------------- */
    if (want('e')) {
      const { t, x, d, k } = await caseOf();
      const r = await admin({ op: 'decide', case: k.id, do: 'dismiss' }); await org.flush(); await org.settle();
      const c = (await peek(t.tid)).chk, l = await admin({ op: 'checks' }), works = await from(x, 'GB-ENG');
      ok('Dismiss bans nothing: the member still works, nothing is on the ban list, and the case is closed', r.status === 200 && r.body.how === 'dismissed' && !Object.keys(c.banned).length && !(await bans()).some(b => b.tid === t.tid) && works.status === 200 && !l.body.cases.some(z => z.id === k.id), J([r, c.banned, works.status]));
      ok('…it is logged in the owner\'s tools, and the admin is told there is nothing to act on (and on the Team page)', l.body.decided[0].id === k.id && l.body.decided[0].how === 'dismissed' && closed(t).length === 1 && /there is nothing to act on/.test(closed(t)[0].text) && ((await peek(t.tid)).notes || []).some(z => z.kind === 'check-closed'), J([l.body.decided, closed(t).map(z => z.text)]));
      await shared(x, d); const c1 = await check(t);
      ok('…and the member\'s count starts again from zero: found again, it is week 1 of 4', c1.runs[x.mid] === 1 && /week 1 of 4/.test(mails(t, /found something/).slice(-1)[0].text), J([c1.runs]));
    }

    /* ---------------------------------------- f ---------------------------------------- */
    if (want('f')) {
      const { t, x, d, k } = await caseOf();
      await at(skew + 6 * DAY); await org.alarm({ meter: 1 }); await org.settle();
      ok('a case is still open six days on', ((await org.peek({ meter: 1 })).chk.cases || []).some(z => z.id === k.id) && !closed(t).length);
      await at(skew + DAY + HOUR); await org.alarm({ meter: 1 }); await org.flush(); await org.settle();
      let works = await from(x, 'GB-ENG'); if (works.status === 401) { await signIn(x); works = await from(x, 'GB-ENG'); } // (a sign-in run out over the weeks)
      const c = (await peek(t.tid)).chk, l = await admin({ op: 'checks' });
      ok('seven days on, undecided, it closes by itself as dismissed: nothing banned, the member works, the count is cleared, the admin told', !(l.body.cases || []).some(z => z.id === k.id) && !Object.keys(c.banned).length && !(await bans()).some(b => b.tid === t.tid) && works.status === 200 && !c.runs[x.mid] && !c.cases[x.mid] && closed(t).length === 1, J([l.body.cases, c, works.status]));
      ok('…logged in the owner\'s tools as closed undecided', l.body.decided.some(z => z.id === k.id && z.how === 'lapsed'), J(l.body.decided));
      const meta = JSON.parse((await org.peek({ meter: 1 })).chk.meta.find(r => r.k === 'sum').v), before = org.mail.length;
      await at(Math.max(skew, meta.next - Date.now() + 1000)); await org.alarm({ meter: 1 }); await org.settle();
      const s = org.mail.slice(before).filter(z => /^Vdex weekly licence check: /.test(z.subject));
      ok('…and the next summary lists it among those closed undecided', s.length === 1 && /Closed undecided this week, as dismissed/.test(s[0].text) && s[0].text.includes('- case ' + k.id), J(s.map(z => z.text)));
      await shared(x, d); const c1 = await check(t);
      ok('…found again, it is week 1 of 4: no case, no ban', c1.runs[x.mid] === 1 && !c1.cases[x.mid] && !Object.keys(c1.banned).length, J(c1.runs));
    }

    /* ---------------------------------------- g ---------------------------------------- */
    if (want('g')) {
      const { t, x, d, k } = await caseOf();
      for (let w = 5; w <= 6; w++) { await shared(x, d); await check(t); }
      const all = ((await org.peek({ meter: 1 })).chk.cases || []).filter(z => z.tid === t.tid), weeks = JSON.parse(all[0].weeks);
      ok('one case per member: found at weeks 5 and 6 while it is open, the same case (opened at week 4) gains their evidence, and nothing is banned', all.length === 1 && all[0].id === k.id && all[0].at === k.at && weeks.length === 6 && !(await bans()).some(b => b.tid === t.tid), J(all));
      const w6 = mails(t, /found something/).slice(-1)[0];
      ok('…the admin\'s warning at week 6 says it is under review, not that a ban follows', /6 weeks in a row/.test(w6.text) && /a person at Vdex will review it/.test(w6.text), J(w6.text));
      const meta = JSON.parse((await org.peek({ meter: 1 })).chk.meta.find(r => r.k === 'sum').v), before = org.mail.length;
      await at(Math.max(skew, meta.next - Date.now() + 1000)); await org.alarm({ meter: 1 }); await org.settle();
      const s = org.mail.slice(before).filter(z => /^Vdex weekly licence check: /.test(z.subject));
      ok('the owner\'s summary lists the open cases, waiting for Ban or Dismiss, with the day each closes by itself; no address', s.length === 1 && /cases? to decide/.test(s[0].subject) && /Open cases, waiting for your Ban or Dismiss/.test(s[0].text) && s[0].text.includes('- case ' + k.id + ': team ' + t.tid + ', member ' + x.mid) && /closes as dismissed on \d{4}-\d\d-\d\d/.test(s[0].text) && !s[0].text.includes(t.email), J(s.map(z => z.text)));
    }

    /* ---------------------------------------- h ---------------------------------------- */
    if (want('h')) {
      const { t, k } = await caseOf();
      await org.set({ fail: ['team:check'] });
      await at(skew + 7 * DAY + HOUR); const r1 = await org.alarm({ meter: 1 }); const in1 = r1.next - Date.now();
      const r2 = await org.alarm({ meter: 1 }); const in2 = r2.next - Date.now();
      const still = ((await org.peek({ meter: 1 })).chk.cases || []).some(z => z.id === k.id);
      ok('a case due to close by itself whose team does not answer stays open, and the Meter\'s alarm comes back later (an hour on), not a second on', still && in1 > 4 * 60e3 && in2 > 4 * 60e3, J([still, in1, in2]));
      await org.set({ fail: [] });
      await at(skew + HOUR + 60e3); await org.alarm({ meter: 1 }); await org.flush(); await org.settle();
      const l = await admin({ op: 'checks' });
      ok('…once the team answers, the case closes as dismissed and the admin is told', !(l.body.cases || []).some(z => z.id === k.id) && l.body.decided.some(z => z.id === k.id && z.how === 'lapsed') && closed(t).length === 1, J([l.body.cases, l.body.decided]));
    }

    /* ---------------------------------------- i ---------------------------------------- */
    if (want('i')) {
      const t = await adminOf(), x = await memberOf(t, 'missed@case' + n + '.example'), d = await deviceOf(t, x);
      await org.alarm({ team: t.tid });
      for (let w = 1; w <= 3; w++) { await shared(x, d); await check(t); }
      await org.set({ fail: ['check-report'] }); await shared(x, d); const c4 = await check(t); await org.set({ fail: [] });
      const inMeter = () => org.peek({ meter: 1 }).then(p => (p.chk.cases || []).filter(z => z.tid === t.tid));
      ok('a case the Meter did not take at week 4 (its report failed) is not kept by the team alone', !c4.cases[x.mid] && !(await inMeter()).length, J([c4.cases, await inMeter()]));
      await at(skew + DAY); const c5 = await check(t);
      ok('…so a week that does not find the member leaves no case stuck in the team', !c5.cases[x.mid], J(c5.cases));
      for (let w = 1; w <= 4; w++) { await shared(x, d); await check(t); }
      const k = await inMeter(), c9 = (await peek(t.tid)).chk;
      ok('…and four weeks found again open a case, in the team and for the owner', k.length === 1 && k[0].mid === x.mid && c9.cases[x.mid] === k[0].at, J([k, c9.cases]));
    }

    /* ---------------------------------------- j ---------------------------------------- */
    if (want('j')) {
      // A decision whose closing in the Meter fails on purpose: its answer 500 is logged as the server's error, which is
      // the one expected here.
      const failing = async v => { await org.set({ fail: ['case-close'] }); const n0 = org.logs.length, r = await admin(v); await org.set({ fail: [] }); for (let i = org.logs.length - 1; i >= n0; i--) if (org.logs[i].message === 'org admin server') org.logs.splice(i, 1); return r; };
      const one = await caseOf();
      const dis = await failing({ op: 'decide', case: one.k.id, do: 'dismiss' });
      const ban = await admin({ op: 'decide', case: one.k.id, do: 'ban' }); await org.flush(); await org.settle();
      const l = await admin({ op: 'checks' }), c = (await peek(one.t.tid)).chk, row = (l.body.teams || []).find(z => z.tid === one.t.tid);
      ok('the owner\'s Ban on a case its team no longer holds (dismissed there, its closing in the Meter failed) is refused: nothing banned, nothing logged as banned', dis.status === 500 && ban.status === 404 && !Object.keys(c.banned).length && !(await bans()).some(b => b.tid === one.t.tid) && !l.body.decided.some(z => z.id === one.k.id && z.how === 'banned') && !(row && row.banned.length), J([dis.status, ban, c.banned, l.body.decided, row]));
      const again = await admin({ op: 'decide', case: one.k.id, do: 'dismiss' }), l2 = await admin({ op: 'checks' });
      ok('…its Dismiss closes it, logged as dismissed', again.status === 200 && again.body.how === 'dismissed' && !l2.body.cases.some(z => z.id === one.k.id) && l2.body.decided[0].id === one.k.id && l2.body.decided[0].how === 'dismissed', J([again, l2.body.decided]));
      const two = await caseOf();
      const b2 = await failing({ op: 'decide', case: two.k.id, do: 'ban' });
      await at(skew + 7 * DAY + HOUR); await org.alarm({ meter: 1 }); await org.flush(); await org.settle();
      const l3 = await admin({ op: 'checks' }), row3 = (l3.body.teams || []).find(z => z.tid === two.t.tid);
      ok('a Ban whose closing in the Meter failed, then closed by itself, is logged as banned (the member is), not as closed undecided', b2.status === 500 && !l3.body.cases.some(z => z.id === two.k.id) && l3.body.decided.some(z => z.id === two.k.id && z.how === 'banned') && !l3.body.decided.some(z => z.id === two.k.id && z.how === 'lapsed') && !!row3 && J(row3.banned) === J([two.x.mid]), J([b2.status, l3.body.decided, row3]));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
