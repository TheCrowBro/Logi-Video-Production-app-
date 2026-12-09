// Vdex for Organisations, the weekly licence check in the owner's tools (docs/organisations-design.md §10.13, §10.12):
//   a  `checks` (a note signed with the owner's key, as every tool's): each team it found something in, with what it
//      found (kinds and counts), the week of four, its banned members and its admin's address; and the ban list
//   b  `lift`: one member's ban, or every one of a team's: they sign in and work again, and the team's count of weeks
//      starts again; anything else is refused, and a note not signed with the owner's key does nothing
//   c  the weekly summary email to the owner: at support@crowmade.app unless ORG_CHECK_EMAIL names another address;
//      the week's counts and the teams on the list by id, no address
//   d  the owner's page (tools/licence-generator.html) has the list and Lift ban, signed like its other requests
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
      ok('`checks` lists each team the check found something in: its admin\'s address, the week of four, and what was found (kinds, counts, countries), for each member by id', l1.status === 200 && !!row && row.admin === a.email && row.streak === 1 && row.flags.length === 1 && row.flags[0].kind === 'shared' && row.flags[0].mid === m.mid && row.flags[0].days === 1 && J(row.flags[0].countries) === J(['ES', 'GB']) && J(row.banned) === '[]', J(l1));
      for (let w = 2; w <= 4; w++) { await shared(m, desk); await check(a); }
      const l2 = await admin({ op: 'checks' }), row2 = (l2.body.teams || []).find(t => t.tid === a.tid);
      ok('…after the fourth week, its banned member, and the ban list with what is banned (address, devices) and for which team and member, no address', !!row2 && J(row2.banned) === J([m.mid]) && J(l2.body.bans.filter(b => b.mid === m.mid).map(b => b.kind).sort()) === J(['a', 'd', 'd']) && !J(l2.body.bans).includes('@'), J(l2.body));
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
      ok('once a week the owner is emailed a summary, at support@crowmade.app: the week\'s counts and the teams on the list by id, and where the evidence is; no address', s.length === 1 && s[0].to === 'support@crowmade.app' && /\d+ teams? checked, \d+ with something found/.test(s[0].text) && s[0].text.includes('- team ' + a.tid + ': shared') && /Licence checks/.test(s[0].text) && !s[0].text.includes(a.email) && !/@(?!crowmade)/.test(s[0].text), J(s.map(x => [x.to, x.text])));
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
      ok('the owner\'s page has Licence checks and Lift ban, each a note signed with the unlocked key as the page\'s other requests, with a team, a member or a code', /id="teamchecks"[^>]*>Licence checks</.test(page) && /id="checklift"[^>]*>Lift ban</.test(page) && /signNote\('org-admin', key\.privateKey, key\.kid, \{ op, at: Date\.now\(\), \.\.\.extra \}\)/.test(page) && /extra\.tid = tid/.test(page) && /extra\.mid = mid/.test(page) && /extra\.ref = ref/.test(page) && /checks\('checks'\)/.test(page) && /checks\('lift'\)/.test(page));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
