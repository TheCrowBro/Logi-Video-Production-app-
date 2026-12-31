// Vdex for Organisations, the weekly licence check made fair (docs/organisations-design.md §10.13), after its review:
//   a  the count of weeks that leads to a case for the owner is each member's own: a case opens only when that member was
//      found at each of four weekly checks in a row; a paid-status mismatch counts for nobody, and its warning says
//      nothing of a ban
//   b  the owner's weekly summary, when it cannot be sent, is tried again an hour later, not every second, and takes
//      none of the day's notices until it is sent
//   c  a banned person can still delete their organisation sign-in (privacy notice §8), and that sign-in opens nothing else
//   d  travel and always-on VPNs are not a shared sign-in: a phone roaming on its home network while the laptop is on
//      local Wi-Fi, a work laptop on a VPN that leaves from another country while the phone is on local data
// ORG155=<letters> runs some groups only.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG155 || process.env.ORG155.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 500, codesPerAddressHour: 500, openPerMinute: 5000, openPerDay: 50000, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, invitePerTeamDay: 500 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  try {
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const ownerFile = await codes.createKeyFile({ kid: 1, passphrase: 'a passphrase made up for spec 155', label: 'owner', iterations: 2000 }), owner = await codes.openKeyFile(ownerFile, 'a passphrase made up for spec 155');
    const admin = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', owner.privateKey, 1, { at: org.now(), ...v }) });
    // One day of clashes a week is enough here (checkClashDays, 3 for real), so four weeks take four days of use.
    const org = await open({ vars: VARS, limits: { ...ROOMY, checkFirstMs: WEEK - HOUR, checkClashDays: 1 }, keys: { 1: ownerFile.publicKey } }), T = org.K.proto.ORG_TERMS_VERSION;
    const cases = async tid => ((await org.peek({ meter: 1 })).chk.cases || []).filter(k => k.tid === tid);
    let n = 0;
    const adminOf = async () => { const a = await org.person('admin@fair' + (++n) + '.example'); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
    const signIn = async (p, { purpose = 'join' } = {}) => {
      const after = Date.now(), s = await org.fetch('/org/auth/start', { method: 'POST', ip: p.ip, body: { email: p.email, purpose, terms: T } });
      if (s.status !== 200) return s;
      const code = await org.codeFor(p.email, { after }), at = org.now(), proof = await p.dev.sign('auth', { email: p.email, purpose, did: p.did, at });
      const r = await org.fetch('/org/auth/verify', { method: 'POST', ip: p.ip, body: { email: p.email, code, purpose, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: p.kind }, at, proof } });
      if (r.status === 200) { p.token = r.body.token; p.ah = r.body.ah; }
      r.code = code; return r;
    };
    const admitted = async (a, p, mid) => { await p.join(a.tid, mid); await a.sync(); const r = await a.admit(p.req); if (r.status !== 200) throw new Error('not admitted: ' + J(r.body)); await p.joined(); p.cursor = ''; return p; };
    const memberOf = async (a, email, o = {}) => { const inv = await a.invite(email, undefined, { mail: false }); const p = await org.person(email, o); const s = await signIn(p); if (s.status !== 200) throw new Error('sign-in: ' + J(s.body)); return admitted(a, p, inv.mid); };
    const deviceOf = async (a, m, o = {}) => { const p = await org.person(m.email, o); const s = await signIn(p); if (s.status !== 200) throw new Error('sign-in: ' + J(s.body)); return admitted(a, p, m.mid); };
    const from = (p, place) => p.api('GET', '/t/' + p.tid + '/sync?since=', undefined, { headers: { 'X-Test-Place': place } });
    // As the app does, a device whose sign-in has run out over the weeks signs in again.
    const fresh = async (p, place) => { if ((await from(p, place)).status === 401) { await signIn(p); await from(p, place); } };
    const peek = tid => org.peek({ team: tid });
    let skew = 0;
    const at = async ms => { skew = ms; await org.flush(); await org.skew(ms); };
    const check = async t => { const c = (await peek(t.tid)).chk; if (!c || !c.next) await org.alarm({ team: t.tid }); const next = (await peek(t.tid)).chk.next; await at(Math.max(skew, next - Date.now() + 1000)); await org.alarm({ team: t.tid }); await org.flush(); await org.settle(); return (await peek(t.tid)).chk; };
    const last = c => (c && c.weeks.length ? c.weeks[c.weeks.length - 1] : { flags: [] });
    const bans = async () => (await org.peek({ meter: 1 })).chk.bans;
    const mails = (a, re) => org.mail.filter(m => m.to === a.email && re.test(m.subject));
    const clash = async (p, q) => { await at(skew + DAY); await fresh(p, 'GB-ENG'); await fresh(q, 'ES-CT'); };

    /* ---------------------------------------- a ---------------------------------------- */
    if (want('a')) {
      // A paid-status mismatch three weeks running (a lost Stripe event), then one member found once.
      const a = await adminOf(), x = await memberOf(a, 'x@fair.example'), x2 = await deviceOf(a, x), y = await memberOf(a, 'y@fair.example'), y2 = await deviceOf(a, y);
      await org.alarm({ team: a.tid }); await org.hooks({ seats: 1 });
      const weeks = []; for (let w = 1; w <= 3; w++) { await at(skew + DAY); weeks.push(await check(a)); }
      const paidMail = mails(a, /weekly licence check found something/);
      ok('a paid-status mismatch alone is warned of without a word of a ban, and counts no member\'s weeks', weeks.every(c => last(c).flags.every(f => f.kind === 'paid')) && paidMail.length === 3 && paidMail.every(m => !/sign in to any team|week \d of 4/.test(m.text) && /never stops anyone/.test(m.text)), J([weeks.map(c => last(c).flags), paidMail.map(m => m.text)]));
      await a.sync(); const pn = (a.last.notes || []).filter(x => x.kind === 'check').slice(-1)[0];
      ok('…and its note on the Team page says no week of four', !!pn && !pn.week, J(pn));
      await clash(x, x2); const c4 = await check(a); await org.hooks({ reset: true });
      const w4 = mails(a, /weekly licence check found something/).slice(-1)[0];
      ok('a member found for the first time at the fourth check is warned of (week 1 of 4), not banned', !Object.keys(c4.banned).length && !(await bans()).some(b => b.tid === a.tid) && /week 1 of 4/.test(w4.text) && !mails(a, /stopped a sign-in/).length, J([c4, w4 && w4.text]));
      // Member x found at weeks 1-3 (counting the one above), then member y alone: y is not banned, and x's count ends.
      await clash(x, x2); await check(a); await clash(x, x2); await check(a);
      await clash(y, y2); const c7 = await check(a);
      ok('one member found three weeks running, then another member found once: no case and nobody banned (each member\'s own four weeks)', !Object.keys(c7.banned).length && !(await bans()).some(b => b.tid === a.tid) && !(await cases(a.tid)).length, J(c7));
      await clash(y, y2); await check(a); await clash(y, y2); await check(a); await clash(y, y2); const c10 = await check(a), k = await cases(a.tid);
      ok('…the member found at each of four checks in a row gets a case, and only that member; nobody is banned by the check', k.length === 1 && k[0].mid === y.mid && J(Object.keys(c10.cases)) === J([y.mid]) && !Object.keys(c10.banned).length && !(await bans()).some(b => b.tid === a.tid), J([c10, k]));
    }

    /* ---------------------------------------- b ---------------------------------------- */
    if (want('b')) {
      const sum = async () => JSON.parse(((await org.peek({ meter: 1 })).chk.meta.find(r => r.k === 'sum') || { v: '{}' }).v);
      const notices = async () => (await org.peek({ meter: 1 })).mail.filter(r => r.cls === 'notice' && r.day === new Date(org.now()).toISOString().slice(0, 10)).reduce((x, r) => x + r.n, 0); // today's (older days are cleared)
      const summaries = () => org.mail.filter(x => /^Vdex weekly licence check: /.test(x.subject));
      await org.alarm({ meter: 1 });
      const s0 = await sum(), before = summaries().length, n0 = await notices();
      await at(Math.max(skew, s0.next - Date.now() + 1000));
      org.mailStatus = 500; // Resend fails
      const n0b = await notices(), r1 = await org.alarm({ meter: 1 }), s1 = await sum(), r2 = await org.alarm({ meter: 1 }), n1 = await notices();
      ok('a summary Resend refuses takes none of the day\'s notices, and is tried again an hour later, not every second', summaries().length === before && n1 === n0b && s1.retry >= org.now() + 50 * 60e3 && r1.next - Date.now() > 4 * 60e3 && r2.next - Date.now() > 4 * 60e3, J([s0, s1, n0, n1, r1.next - Date.now(), r2.next - Date.now()]));
      org.mailStatus = 200;
      await at(skew + HOUR + 60e3); const n0c = await notices(); await org.alarm({ meter: 1 }); await org.settle();
      const s2 = await sum();
      ok('…and is sent when it is tried again, counting one notice, its week kept (the next a week after the first moment)', summaries().length === before + 1 && (await notices()) === n0c + 1 && s2.next === s0.next + WEEK && !s2.retry, J([s2, s0.next, summaries().length - before]));
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '1' } }); // no notice is left for the day
      await at(Math.max(skew, s2.next - Date.now() + 1000));
      const r3 = await org.alarm({ meter: 1 }), s3 = await sum();
      await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' } });
      ok('with no notice left for the day it is tried again the next day (UTC), and the alarm is never set less than minutes ahead', summaries().length === before + 1 && s3.retry > org.now() && new Date(s3.retry).getUTCDate() !== new Date(org.now()).getUTCDate() && r3.next - Date.now() > 4 * 60e3, J([s3, org.now(), r3.next - Date.now()]));
    }

    /* ---------------------------------------- c ---------------------------------------- */
    if (want('c')) {
      const a = await adminOf(), m = await memberOf(a, 'gone@fair.example'), m2 = await deviceOf(a, m);
      await org.alarm({ team: a.tid });
      for (let w = 1; w <= 4; w++) { await clash(m, m2); await check(a); }
      await admin({ op: 'decide', case: 'm:' + a.tid + ':' + m.mid, do: 'ban' });
      const banned = (await bans()).filter(b => b.tid === a.tid && b.mid === m.mid).length > 0;
      await a.sync(); const out = await a.post('remove', { mid: m.mid });
      const p = await org.person(m.email), v = await signIn(p, { purpose: 'forget' });
      const join = await p.api('POST', '/join', { tid: a.tid, mid: m.mid, req: 'x' }), start = await p.api('POST', '/teams', {}), sync = await p.api('GET', '/t/' + a.tid + '/sync?since='), me = await p.api('GET', '/me');
      const no = r => r.status === 403 && r.body.error === 'banned';
      ok('a banned person gets a sign-in for deleting it, which opens nothing else: no team, no join, no start (`banned`)', banned && v.status === 200 && no(join) && no(start) && no(sync) && no(me), J([banned, v.status, v.body, join, start, sync, me]));
      const del = v.status === 200 ? await p.api('POST', '/auth/forget', { code: v.code }) : null;
      ok('…and, once out of the team, can delete their organisation sign-in with it (privacy notice §8)', out.status === 200 && !!del && del.status === 200 && del.body.ok === true, J([out.status, del]));
    }

    /* ---------------------------------------- d ---------------------------------------- */
    if (want('d')) {
      const a = await adminOf(), r = await memberOf(a, 'roams@fair.example', { kind: 'play' }), rl = await deviceOf(a, r, { kind: 'web' });
      const v = await memberOf(a, 'vpn@fair.example', { kind: 'desktop' }), vp = await deviceOf(a, v, { kind: 'ios' });
      const s = await memberOf(a, 'shares@fair.example', { kind: 'play' }), sl = await deviceOf(a, s, { kind: 'desktop' });
      await org.alarm({ team: a.tid });
      for (let d = 0; d < 6; d++) {
        await at(skew + DAY);
        if (d < 3) { await fresh(r, 'GB-ENG'); await fresh(rl, 'ES-MD'); }       // a three-day shoot in Spain: the phone roams home
        if (d < 5) { await fresh(v, 'US-VA'); await fresh(vp, 'GB-ENG'); }       // a work laptop on a VPN that leaves from the US
        await fresh(s, 'GB-ENG'); await fresh(sl, 'FR-IDF');                     // the same sign-in in two countries, every day
      }
      const c = await check(a), found = last(c).flags.filter(f => f.kind === 'shared').map(f => f.mid);
      ok('a phone roaming on its home network while the laptop is on Wi-Fi abroad (3 days) is not a shared sign-in, even where one day of clashes is enough', !found.includes(r.mid), J(last(c)));
      ok('…nor a work laptop on a VPN that leaves from another country while the phone is on local data, every working day', !found.includes(v.mid), J(last(c)));
      ok('…while a phone and a computer in two countries on 6 days of a week still is', J(found) === J([s.mid]), J(last(c)));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
