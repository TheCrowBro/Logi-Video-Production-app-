// Vdex for Organisations, the server under abuse (docs/organisations-design.md §0.2 SEC-01 to SEC-06 and SEC-11,
// §10.8, §16.2): each attack the design names, made through the real routes of the real Worker in workerd
// (tests/org-harness.cjs), and shown refused. A stranger's address cannot be claimed; join requests cost a team nothing;
// a removed member or a stranger with the team's id costs it nothing either; one device cannot use a team's day; one
// member cannot fill the log; +tags, dots and one's own mail domain win no second trial; code emails are bounded for a
// requester, an address, a trial team and each class of the day's emails; a socket without a ticket never reaches the
// team's object; an invitation email carries nothing anyone supplied; everything oversized is refused; and both
// brakes on teams that have not paid hold. Needs `npm ci --prefix cloudflare`. The honest life is spec 132.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 300);
const DAY = 86400e3, HOUR = 3600e3, MIN = 60e3, KiB = 1024, MiB = 1024 * KiB;

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  // The honest path, as in spec 132: an admin with a team, and a member invited, signed in, let in and given keys.
  const adminOf = async (org, email, opts) => { const a = await org.person(email, opts); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
  const memberOf = async (org, admin, email, pages, opts) => { const inv = await admin.invite(email, pages, { mail: false }), p = await org.person(email, opts); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync(); await admin.admit(p.req); await p.joined(); p.cursor = ''; return Object.assign(p, { inv }); };
  // The Worker counts a requester with no sign-in by the minute of its clock (30 in each): a minute that turned among a
  // case's tries would rightly count the rest afresh. So such a case makes its tries from the start of a minute of the
  // Worker's clock, and makes them again from another address (k = 2, 3) should one turn all the same; the clock is put
  // back after. → { v, tries, turned }
  const inOneMinute = async (org, run) => {
    const skew0 = org.now() - Date.now(); let v, tries = 0, turned = true;
    while (turned && tries < 3) {
      await org.skew(org.now() - Date.now() + MIN - (org.now() % MIN) + 300);
      const minute = Math.floor(org.now() / MIN); v = await run(++tries); turned = Math.floor(org.now() / MIN) !== minute;
    }
    await org.skew(skew0); return { v, tries, turned };
  };
  try {
    /* ============ code emails: the requester, the address, a trial team, the day's shares (SEC-04) ============ */
    {
      // Six requesters ask at one moment, before any email is counted: the share still holds when the emails are sent.
      const org = await open({ vars: { ORG: 'on' }, limits: { authStartMs: 0 } }), T = org.K.proto.ORG_TERMS_VERSION;
      const all = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => org.fetch('/org/auth/start', { method: 'POST', ip: '10.49.0.' + i, body: { email: `race${i}@race${i}.example`, purpose: 'start', terms: T } })));
      await org.settle(300);
      const answered = all.filter(r => r.status === 200).length;
      ok('the day\'s share of emails holds when asks arrive together: of ten at one moment more than four may be answered before any email is counted, and four emails are sent, never more', all.every(r => r.status === 200 || r.body.error === 'mail-cap') && answered >= 4 && org.mail.length === 4, J([answered, org.mail.length]));
      // An IPv6 requester is counted by its /56: one home or server cannot be 256 requesters by changing its /64.
      const ask = (ip, i) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email: `v6-${i}@nowhere.example`, purpose: 'join', terms: T } }), v6 = [];
      for (let i = 0; i < 3; i++) v6.push((await ask('2001:db8:1:aa01::1', i)).status);
      for (let i = 3; i < 6; i++) v6.push((await ask('2001:db8:1:aa' + i + 'f:5::9', i)).status);
      const next56 = await ask('2001:db8:1:ab00::1', 9), mapped = [await ask('::ffff:10.48.0.1', 10), await ask('10.48.0.1', 11)], tags = (await org.peek({ meter: 1 })).req.length;
      ok('an IPv6 requester counts by its first 56 bits (addresses in one /56 share the day\'s 5 code asks; the next /56 has its own), and an IPv4 address written the IPv6 way is that IPv4 address', J(v6) === J([200, 200, 200, 200, 200, 429]) && next56.status === 200 && mapped.every(r => r.status === 200) && tags === 10 + 3 /* one tag each: the /56, the next /56, the IPv4 address */, J([v6, next56.status, tags]));
    }
    {
      // Every limit as it is live. The only thing hurried is the half second of auth/start.
      const org = await open({ vars: { ORG: 'on' }, limits: { authStartMs: 0 } }), T = org.K.proto.ORG_TERMS_VERSION;
      const start = (email, purpose, ip) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email, purpose, terms: T } });
      const sentTo = email => org.mail.filter(m => m.to === email && / is your Vdex code$/.test(m.subject)).length;
      // One requester asks for codes to start a team for address after address: 3 a day.
      const r1 = []; for (let i = 1; i <= 4; i++) { r1.push(await start(`a${i}@flood${i}.example`, 'start', '10.50.0.1')); await org.settle(); }
      ok('one requester gets 3 codes to start a team in a day; the 4th ask is `busy`, with when to try again', J(r1.map(r => r.status)) === J([200, 200, 200, 429]) && r1[3].body.error === 'busy' && r1[3].body.retry > 0 && sentTo('a4@flood4.example') === 0 && J(r1.slice(0, 3).map(r => r.body.left)) === J([2, 1, 0]), J(r1.map(r => r.body)));
      // The day's start codes are 4 in all, for everyone: then `mail-cap`, the same for any address.
      const fourth = await start('a4@flood4.example', 'start', '10.50.0.2'); await org.settle();
      const fifth = await start('a5@flood5.example', 'start', '10.50.0.3'), fifthKnown = await start('a1@flood1.example', 'start', '10.50.0.4');
      ok('the day has 4 start-code emails for everyone together: the 5th ask is `mail-cap` whoever the address is, known or not', fourth.status === 200 && sentTo('a4@flood4.example') === 1 && fifth.status === 429 && fifth.body.error === 'mail-cap' && J(fifthKnown.body.error) === J(fifth.body.error) && (await org.peek({ meter: 1 })).mail.find(m => m.cls === 'start').n === 4, J([fourth.body, fifth.body, fifthKnown.body]));
      // Strangers asking for start codes cannot stop a member signing in: that is another share of the day.
      const a1 = await org.person('a1@flood1.example', { ip: '10.50.1.1' }), code1 = org.mail.find(m => m.to === a1.email).subject.slice(0, 6);
      const sign = async (p, purpose, code) => { const at = org.now(), proof = await p.dev.sign('auth', { email: p.email, purpose, did: p.did, at }); const r = await org.fetch('/org/auth/verify', { method: 'POST', ip: p.ip, body: { email: p.email, code, purpose, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: 'web' }, at, proof } }); if (r.status === 200) { p.token = r.body.token; p.ah = r.body.ah; } return r; };
      await sign(a1, 'start', code1); await a1.startTeam();
      const invs = []; for (let i = 1; i <= 6; i++) invs.push(await a1.invite(`i${i}@guest${i}.example`)); await org.settle();
      const invMails = org.mail.filter(m => /invited/.test(m.subject)).length;
      ok('a trial team has 5 invitation emails a day: the 6th invitation is made all the same, without its email (`cap`)', J(invs.map(i => i.res.body.mail)) === J(['sent', 'sent', 'sent', 'sent', 'sent', 'cap']) && invMails === 5 && invs[5].prep.body.mail === false && a1.state.members[invs[5].mid].state === 'invited', J(invs.map(i => i.res.body.mail)));
      // Codes to the addresses of one team that has not paid: 3 a day. The 4th address of that team is answered the
      // same and sent nothing; an address of another team still gets its code.
      const joins = []; for (let i = 1; i <= 4; i++) { joins.push(await start(`i${i}@guest${i}.example`, 'join', '10.50.2.' + i)); await org.settle(); }
      const a4 = await org.person('a4@flood4.example', { ip: '10.50.1.4' }); await sign(a4, 'start', org.mail.find(m => m.to === a4.email).subject.slice(0, 6)); await a4.startTeam();
      await a4.invite('j1@other.example'); await org.settle();
      const otherTeam = await start('j1@other.example', 'join', '10.50.2.9'); await org.settle();
      ok('codes for the addresses of one trial team are 3 a day (SEC-04): the 4th is answered the same and gets no email; a member of another team is not touched by it', joins.every(r => r.status === 200 && r.body.sent === true) && J([1, 2, 3, 4].map(i => sentTo(`i${i}@guest${i}.example`))) === J([1, 1, 1, 0]) && otherTeam.status === 200 && sentTo('j1@other.example') === 1, J([1, 2, 3, 4].map(i => sentTo(`i${i}@guest${i}.example`))));
      // The team's three are used. An address of it that holds a code asks again: answered the same and sent nothing.
      // That ask spends nothing of the address's: the code it holds stays the code, with its tries, and nothing is
      // counted against what the address may be sent in an hour and a day. (Whoever knows an address can ask for it.)
      const ahOf = k => a1.state.members[invs[k].mid].ah, boxOf = async k => (await org.peek({ mailbox: ahOf(k) })).m;
      const code1st = org.mail.find(m => m.to === 'i1@guest1.example' && / is your Vdex code$/.test(m.subject)).subject.slice(0, 6), held = await boxOf(0);
      const reasks = []; for (let i = 0; i < 3; i++) { reasks.push(await start('i1@guest1.example', 'join', '10.50.2.2' + i)); await org.settle(); }
      const kept = await boxOf(0), i1 = await org.person('i1@guest1.example', { ip: '10.50.3.1' }), in1 = await sign(i1, 'join', code1st);
      ok('an ask that is sent nothing for want of room in the day\'s emails spends nothing of the address\'s: the code it was sent is still its code (it signs in with it), and nothing is counted against what it may be sent', reasks.every(r => r.status === 200 && r.body.sent === true) && sentTo('i1@guest1.example') === 1 && !!held.code.h && kept.code.h === held.code.h && kept.code.salt === held.code.salt && kept.code.exp === held.code.exp && held.sent.length === 1 && kept.sent.length === 1 && in1.status === 200, J([reasks.map(r => r.status), sentTo('i1@guest1.example'), kept.code.h === held.code.h, kept.sent.length, in1.status]));
      // The address that was sent none holds a code nothing matches, as an address that is never sent any does: typing
      // codes at it is answered the same, and nothing was counted against what it may be sent either.
      const none = await boxOf(3), i4 = await org.person('i4@guest4.example', { ip: '10.50.3.4' }), typed = []; for (let i = 0; i < 6; i++) typed.push((await sign(i4, 'join', '12345' + i)).body.error);
      ok('…and an address that was sent none for want of room: nothing counted against it, and typing codes at it is `code` five times and then `tries`, as for any address', !!none.code && none.code.h === '' && !(none.sent || []).length && J(typed) === J(['code', 'code', 'code', 'code', 'code', 'tries']), J([none.code && none.code.h, none.sent, typed]));
      // One requester: 5 code asks a day in all, whatever the addresses, known or not.
      const r9 = []; for (let i = 1; i <= 6; i++) r9.push(await start(`nobody${i}@nowhere.example`, 'join', '10.50.3.1'));
      ok('one requester may ask for 5 codes a day in all; the 6th is `busy` (so one requester cannot use up the day)', J(r9.map(r => r.status)) === J([200, 200, 200, 200, 200, 429]) && r9[5].body.error === 'busy', J(r9.map(r => r.status)));
      const meter = await org.peek({ meter: 1 });
      ok('…and what was counted is a tag of the requester and the day, never an address', meter.req.length >= 9 && meter.req.every(r => /^[A-Za-z0-9_-]{16}$/.test(r.tag)) && !/10\.50|example/.test(JSON.stringify(meter)), J(meter.req.slice(0, 2)));
    }
    {
      // A whole office is one requester: where the owner has raised the day's email, so is what it may ask for, up to 30.
      const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000' }, limits: { authStartMs: 0, openPerMinute: 5000 } }), T = org.K.proto.ORG_TERMS_VERSION, out = [];
      const ask = (i, purpose, ip) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email: `w${i}@office${i}.example`, purpose, terms: T } });
      for (let i = 0; i < 31; i++) out.push(await ask(i, 'join', '10.57.0.1')); const starts = []; for (let i = 40; i < 44; i++) starts.push(await ask(i, 'start', '10.57.0.2'));
      ok('with more email in the day an office behind one internet address may ask for 30 codes; the next is `busy`, why `codes`; codes to start a team are still 3', out.slice(0, 30).every(r => r.status === 200) && out[30].status === 429 && out[30].body.error === 'busy' && out[30].body.why === 'codes' && out[30].body.retry > 0 && J(starts.map(r => r.status)) === J([200, 200, 200, 429]), J([out.map(r => r.status), out[30].body, starts.map(r => r.status)]));
      await org.stop();
    }

    {
      // Teams that have not paid cannot use up the day's codes for everyone (final review): trial teams made to be
      // thrown away, each spending its 3 codes a day on addresses it invited, together take at most 6 of the 10 codes
      // to join, recover or delete; the rest is kept for the members of paid teams, who must always be able to sign in on a
      // new device, recover, or ask a code to delete their sign-in.
      const org = await open({ vars: { ORG: 'on' }, limits: { authStartMs: 0 } });
      const sentTo = email => org.mail.filter(m => m.to === email && / is your Vdex code$/.test(m.subject)).length;
      let n = 0; const ip = () => '10.61.' + Math.floor(++n / 200) + '.' + (1 + (n % 200));
      await org.hooks({ state: 'paid' }); const payer = await adminOf(org, 'pay@paying.example', { ip: ip() }), mem = await memberOf(org, payer, 'mem@paying.example', ['bookings'], { ip: ip() }); await org.hooks({ reset: true });
      const trials = []; for (let i = 0; i < 3; i++) trials.push(await adminOf(org, `owner${i}@throwaway${i}.example`, { ip: ip() }));
      const asked = [];
      for (const [i, t] of trials.entries()) for (let k = 0; k < 4; k++) { const email = `x${i}-${k}@throwaway${i}.example`; await t.invite(email, ['bookings'], { mail: false }); asked.push(email); }
      for (const email of asked) { await org.fetch('/org/auth/start', { method: 'POST', ip: ip(), body: { email, purpose: 'join', terms: org.K.proto.ORG_TERMS_VERSION } }); await org.settle(); }
      const thrown = asked.reduce((s, e) => s + sentTo(e), 0), before = sentTo(mem.email);
      const rec = await org.fetch('/org/auth/start', { method: 'POST', ip: ip(), body: { email: mem.email, purpose: 'recover' } }); await org.settle();
      const meter = await org.peek({ meter: 1 }), kinds = meter.teams.map(r => r.kind);
      ok('teams that have not paid, together, take at most 6 of the day\'s 10 codes to join, recover or delete (here 3 trial teams asking 12): a member of a paid team still gets a code to recover', kinds.includes('paid') && thrown === 6 && rec.status === 200 && sentTo(mem.email) === before + 1, J([kinds, thrown, rec.status, rec.body, before, sentTo(mem.email), meter.mail]));
    }
    /* ==================================== trials: +tags, dots, places (SEC-03) ==================================== */
    {
      // (The Worker keeps the Meter's answer to a team check for a minute, spec 139-org-cost; here the cases change the
      // trial settings between checks from one requester, so it is asked each time: trialPeekMs 0.)
      const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '3' }, limits: { authStartMs: 0, startCodesPerRequesterDay: 50, codesPerRequesterDay: 50, trialPeekMs: 0 } });
      // An address is sent 4 codes a day, whoever asks: the 5th asker is answered the same and nothing is sent.
      const T0 = org.K.proto.ORG_TERMS_VERSION, asks = [];
      for (let i = 1; i <= 5; i++) { asks.push(await org.fetch('/org/auth/start', { method: 'POST', ip: '10.61.0.' + i, body: { email: 'many@asks.example', purpose: 'start', terms: T0 } })); await org.settle(); }
      ok('one address is sent 4 codes a day, from however many requesters: the 5th is answered exactly as the others and sent nothing (so nobody can flood an inbox)', asks.every(r => r.status === 200 && J(r.body) === J({ sent: true, left: 3 })) && org.mail.filter(m => m.to === 'many@asks.example').length === 4, J([asks.map(r => r.body.left), org.mail.length]));
      const pat = await adminOf(org, 'pat@studio.example'), made = async p => (await org.peek({ team: p.tid })).made;
      const tag = await org.person('pat+second@studio.example'), sam = await org.person('sam@studio.example');
      await tag.signIn('start'); await sam.signIn('start');
      const c1 = await tag.api('POST', '/teams/check'), c2 = await sam.api('POST', '/teams/check'), t2 = await tag.startTeam(), m2 = await made(tag);
      ok('a +tag, or another name at a mail domain of one\'s own, is the same trial name: the free trial is `used`, and the team that is started all the same takes no trial place', (await made(pat)).trial === true && c1.body.trial === 'used' && c2.body.trial === 'used' && t2.status === 201 && m2.trial === false && m2.why === 'used', J([c1.body, c2.body, m2]));
      // Gmail's dots and +tags, and its two domains. (Addresses no mailbox can have: Gmail names are 6 characters or more.)
      const g = ['gmail', 'com'].join('.'), n1 = await org.peek({ name: 'a.b+x@google' + 'mail.com' }), n2 = await org.peek({ name: 'ab@' + g }), n3 = await org.peek({ name: 'a.c@' + g }), n4 = await org.peek({ name: 'A.B+y@' + g });
      ok('at a public mail service the trial name is the address with its +tag off, and for Gmail its dots out and its two domains as one; the plain address hash still tells them apart', n1.name === 'ab@' + g && n1.th === n2.th && n4.th === n2.th && n3.th !== n2.th && n1.ah !== n2.ah && (await org.peek({ name: 'x+1@studio.example' })).name === '@studio.example', J([n1.name, n3.name]));
      // One free trial from one internet address in 30 days, while the account is on Workers Free.
      const same = await org.person('quinn@another.example', { ip: pat.ip }); await same.signIn('start');
      const c3 = await same.api('POST', '/teams/check'), t3 = await same.startTeam(), m3 = await made(same);
      await org.set({ vars: { ORG_PLAN: 'paid' } }); const paidPlan = await (await org.person('ruth@third.example', { ip: pat.ip }).then(async p => { await p.signIn('start'); return p; })).api('POST', '/teams/check'); await org.set({ vars: { ORG_PLAN: null } });
      ok('a second trial from the same internet address within 30 days is `full` (the team starts unpaid); that limit holds only while ORG_PLAN is free', c3.body.trial === 'full' && t3.status === 201 && m3.trial === false && m3.why === 'full' && paidPlan.body.trial === 'free', J([c3.body, m3, paidPlan.body]));
      const trialBox = await org.peek({ trial: (await org.peek({ name: 'quinn@another.example' })).th });
      ok('…and a trial that could not start leaves no mark on the address: it had none', !trialBox.m || !trialBox.m.trial, J(trialBox));
      // 3 running at once here (ORG_TRIALS_MAX): the 4th is full; a place is freed the day a trial ends.
      const more = []; for (const d of ['u1', 'u2', 'u3']) { const p = await adminOf(org, `ann@${d}.example`); more.push((await made(p)).why); }
      const full = await org.person('late@u9.example'); await full.signIn('start'); const c4 = await full.api('POST', '/teams/check');
      // (A trial ends at 12:00 UTC on the day after its 14th, up to 15.5 days after it began: 16 days on, every one of them has.)
      await org.skew(16 * DAY); await full.signIn('start'); const c5 = await full.api('POST', '/teams/check'); await org.skew(0);
      ok('trial places are limited at once (here 3): past them a start is `full`; a place is free again once a trial\'s 14 days are over', J(more) === J(['free', 'free', 'full']) && c4.body.trial === 'full' && c5.body.trial === 'free', J([more, c4.body, c5.body]));
      // 20 trial starts in any 30 days for everyone while on Workers Free (here the count so far is the limit).
      const so = (await org.peek({ meter: 1 })).trials.length; await org.set({ vars: { ORG_TRIALS_PER_30_DAYS: String(so), ORG_TRIALS_MAX: '50' } });
      const many = await org.person('many@u6.example'); await many.signIn('start'); const c7 = await many.api('POST', '/teams/check');
      await org.set({ vars: { ORG_TRIALS_PER_30_DAYS: null } }); const c8 = await many.api('POST', '/teams/check');
      ok('trial starts in any 30 days are limited for everyone while the account is on Workers Free', so >= 3 && c7.body.trial === 'full' && c8.body.trial === 'free', J([so, c7.body, c8.body]));
      await org.set({ vars: { ORG_TRIALS_MAX: '0' } }); const none = await org.person('zero@u8.example'); await none.signIn('start'); const c6 = await none.api('POST', '/teams/check'), t6 = await none.startTeam();
      ok('ORG_TRIALS_MAX=0 stops new trials; a team can still be started, and waits for payment', c6.body.trial === 'full' && t6.status === 201 && (await made(none)).trial === false, J([c6.body, t6.status]));
      // ORG=beta: only the listed addresses start a team; an address a beta team invited signs in to join.
      await org.set({ vars: { ORG: 'beta', ORG_BETA_EMAILS: 'Owner@beta.example, second@beta.example', ORG_TRIALS_MAX: '10' } });
      const T = org.K.proto.ORG_TERMS_VERSION, out = await org.fetch('/org/auth/start', { method: 'POST', ip: '10.60.0.1', body: { email: 'stranger@beta2.example', purpose: 'start', terms: T } });
      const sneaked = await pat.api('POST', '/teams/check'), late = await org.person('late2@u7.example'); late.token = full.token; late.ah = full.ah; late.dev = full.dev; late.did = full.did;
      const sneakStart = await late.api('POST', '/teams', await late.makeTeam()), owner = await org.person('owner@beta.example'); const sv = await owner.signIn('start'), sc = await owner.api('POST', '/teams/check'), st = await owner.startTeam();
      const guest = await owner.invite('guest@beta3.example'), gp = await org.person('guest@beta3.example'), gv = await gp.signIn('join'), status = await org.fetch('/org/status');
      ok('ORG=beta: an address that is not on the owner\'s list cannot ask for a code to start a team, nor start one with a sign-in it already had (`beta`); a listed one can; an address a beta team invited signs in to join', out.status === 403 && out.body.error === 'beta' && sneaked.status === 403 && sneaked.body.error === 'beta' && sneakStart.status === 403 && sneakStart.body.error === 'beta' && sv.status === 200 && sc.body.trial === 'free' && st.status === 201 && guest.res.status === 200 && gv.status === 200 && gv.body.invitations.length === 1 && status.body.mode === 'beta', J([out.body, sneaked.body, sc.body, gv.status]));
    }

    /* ===================================== teams under attack ===================================== */
    // (The code limits were shown above; this run signs in more devices than they allow in a day. It also starts more
    // teams than the 10 trials that may run at once, and a team past them starts unpaid, which is read-only: here every
    // one gets its trial, so each takes the writes its case sends. Here the Worker does not hold back a device told
    // `busy-day` (busyKeptMs 0): the cases lift the day's limits and go on with the same devices. Spec 139-org-cost shows it.)
    const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '50' }, limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, startCodesPerRequesterDay: 50, codesPerRequesterDay: 50, codesPerAddressDay: 100, codesPerAddressHour: 100, busyKeptMs: 0 } });
    const { keys, log, proto } = org.K, TERMS = proto.ORG_TERMS_VERSION, LIM = proto.LIMITS;
    const ada = await adminOf(org, 'ada@one.example'), T = '/t/' + ada.tid, tid = ada.tid;
    const bob = await memberOf(org, ada, 'bob@two.example'), cy = await memberOf(org, ada, 'cy@three.example', ['bookings', 'crew', 'gear', 'venues', 'money']);
    const peek = () => org.peek({ team: tid });

    /* ------------------------------ a stranger's address cannot be claimed (SEC-01) ------------------------------ */
    {
      // Six trial admins each invite the same stranger. None of it claims the address or blocks it from anything.
      const admins = [ada]; for (let i = 1; i <= 5; i++) admins.push(await adminOf(org, `boss@claim${i}.example`));
      const invs = []; for (const a of admins) invs.push(await a.invite('victim@far.example')); await org.settle();
      const victim = await org.person('victim@far.example'), v = await victim.signIn('start'), me = await victim.api('GET', '/me'), check = await victim.api('POST', '/teams/check');
      const own = await victim.startTeam(), box = await org.peek({ mailbox: victim.ah });
      ok('an address others invite is in no team and blocked from nothing: it still has its own free trial and starts its own team', invs.every(i => i.res.status === 200) && v.status === 200 && !v.body.in && !me.body.in && check.body.trial === 'free' && own.status === 201 && box.m.in.tid === victim.tid && box.m.in.role === 'admin', J([me.body.in, check.body, own.status]));
      const sixthMails = () => org.mail.filter(m => m.to === 'victim@far.example' && /invited/.test(m.subject)).length;
      ok('…and holds 5 open invitations at most: the 6th is not shown to them and its email is not sent, and that inviter is told so (`mail: "full"`), since their invitation is not where the person will look', v.body.invitations.length === 5 && !v.body.invitations.some(i => i.tid === admins[5].tid) && J(invs.map(i => i.res.body.mail)) === J(['sent', 'sent', 'sent', 'sent', 'sent', 'full']) && sixthMails() === 5 && admins[5].state.members[invs[5].mid].state === 'invited', J([v.body.invitations.length, invs.map(i => i.res.body.mail)]));
      // Asked for without an email, it is told the same; sending it again says so and sends nothing, without using up a send.
      const seventh = await adminOf(org, 'boss@claim6.example'), quiet6 = await seventh.invite('victim@far.example', undefined, { mail: false }), again6 = await admins[5].api('POST', '/t/' + admins[5].tid + '/invite/resend', { mid: invs[5].mid, email: 'victim@far.example' }); await org.settle();
      ok('…an invitation without an email is told the same, and sending the 6th again says `full` and sends nothing', quiet6.res.status === 200 && quiet6.res.body.mail === 'full' && again6.status === 200 && again6.body.sent === false && again6.body.mail === 'full' && again6.body.left === 3 && sixthMails() === 5, J([quiet6.res.body, again6.body]));
      // One of the five is taken back: there is room, and sending the 6th again lists it and emails it.
      const back = await admins[1].post('uninvite', { mid: invs[1].mid }); await org.settle(); await org.skew(11 * MIN);
      const now6 = await admins[5].api('POST', '/t/' + admins[5].tid + '/invite/resend', { mid: invs[5].mid, email: 'victim@far.example' }); await org.settle(); await org.skew(0);
      const listed6 = (await org.peek({ mailbox: victim.ah })).m.invitations;
      ok('…once one of the five is taken back there is room: sent again, the 6th is listed and emailed', back.status === 200 && now6.status === 200 && now6.body.sent === true && sixthMails() === 6 && listed6.length === 5 && listed6.some(i => i.tid === admins[5].tid && i.mid === invs[5].mid) && !listed6.some(i => i.tid === admins[1].tid), J([back.status, now6.body, sixthMails(), listed6.length]));
      // Now in a team of its own, it cannot be pulled into another: a join it never made cannot be forged for it.
      const forged = await ada.post('admit', { mid: invs[0].mid, device: { did: victim.did, sign: victim.dev.pub.sign, dh: victim.dev.pub.dh }, via: 'auto', req: await victim.request(tid, invs[0].mid) });
      ok('…and only its own join could put it in a team: an admission no join request of its own stands behind is 403', forged.status === 403 && (await org.peek({ mailbox: victim.ah })).m.in.tid === victim.tid, J(forged.body));
      await ada.post('uninvite', { mid: invs[0].mid });
    }

    /* --------------------------- forged admissions (§7.5 step 4, and the reducer's `req`) --------------------------- */
    {
      const inv = await ada.invite('dora@four.example', undefined, { mail: false });
      // bob wants a device of his own in the team under dora's name. The device signs the request itself, so the
      // reducer's check passes; but only a sign-in with dora's address can store a join request for her.
      const mine = await org.person('bob@two.example'); await mine.signIn('join');
      const asDora = await mine.api('POST', '/join', { tid, mid: inv.mid, req: await mine.request(tid, inv.mid) });
      await bob.sync(); const sneak = await bob.post('admit', { mid: inv.mid, device: { did: mine.did, sign: mine.dev.pub.sign, dh: mine.dev.pub.dh }, via: 'auto', req: await mine.request(tid, inv.mid) });
      ok('a member cannot let a device of their own in under an invited person\'s name: that device cannot store a join request for her (403 not-invited), and the admission without one is 403', asDora.status === 403 && asDora.body.error === 'not-invited' && sneak.status === 403 && sneak.body.error === 'forbidden' && bob.state.members[inv.mid].state === 'invited', J([asDora.body, sneak.body]));
      // A stored request for one member cannot admit under another's name, and nobody can sign in a device with keys of
      // their own choosing: the request is the device's own, and must say exactly what the entry says.
      const dora = await org.person('dora@four.example'); await dora.signIn('join'); await dora.join(tid, inv.mid);
      await bob.sync();
      const otherName = await bob.post('admit', { mid: bob.mid, device: { did: dora.did, sign: dora.dev.pub.sign, dh: dora.dev.pub.dh }, via: 'auto', req: dora.req });
      const otherKeys = await bob.post('admit', { mid: inv.mid, device: { did: mine.did, sign: mine.dev.pub.sign, dh: mine.dev.pub.dh }, via: 'auto', req: dora.req });
      const noReq = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [await bob.entry('admit', { mid: inv.mid, device: { did: dora.did, sign: dora.dev.pub.sign, dh: dora.dev.pub.dh }, via: 'auto' })] });
      const good = await bob.admit(dora.req); await dora.joined();
      const twice = await bob.sync().then(async () => bob.post('admit', { mid: inv.mid, device: { did: dora.did, sign: dora.dev.pub.sign, dh: dora.dev.pub.dh }, via: 'auto', req: dora.req }));
      ok('an admission under another name than the request\'s, with other keys than the request\'s, or with no request is refused by the same reducer the devices run (422 req); the honest one is taken, once (422 known-device after)', otherName.status === 422 && otherName.body.why === 'req' && otherKeys.status === 422 && otherKeys.body.why === 'req' && noReq.status === 422 && noReq.body.why === 'req' && good.status === 200 && twice.status === 422 && twice.body.why === 'known-device', J([otherName.body, otherKeys.body, noReq.body, twice.body]));
      // An entry signed by someone who is not in the team, or re-signed after a change, never gets in.
      const eve = await org.person('eve@five.example'); await eve.signIn('start');
      const e = await bob.entry('drop', { did: bob.did }), tampered = { ...e, body: { did: cy.did } }, foreign = await log.append(bob.state, eve.dev, 'drop', { did: bob.did }, org.now());
      const r1 = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [tampered] }), r2 = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [foreign] }), r3 = await eve.api('POST', T + '/log', { prev: bob.state.head, entries: [foreign] });
      const big = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [{ ...e, body: { did: bob.did, pad: 'x'.repeat(9000) } }] });
      ok('an entry changed after it was signed (422 sig), signed by a device that is not in the team (422 signer; and 403 when that device posts it), or over 8 KiB (422 format) is refused', r1.status === 422 && r1.body.why === 'sig' && r2.status === 422 && r2.body.why === 'signer' && r3.status === 403 && big.status === 422 && big.body.why === 'format', J([r1.body, r2.body, r3.status, big.body]));
      await ada.sync(); await ada.supply();
    }

    /* ------------------------- join requests cost the team nothing (SEC-02), strict mode ------------------------- */
    {
      await ada.sync(); await ada.post('settings', { admit: 'strict' });
      const inv = await ada.invite('flo@six.example', undefined, { mail: false }), sock = await ada.live(); await sock.wait('hello');
      const flo = await org.person('flo@six.example'); await flo.signIn('join');
      const before = await peek(), req = await flo.request(tid, inv.mid), answers = [];
      for (let i = 0; i < 40; i++) answers.push((await flo.api('POST', '/join', { tid, mid: inv.mid, req })).body.state);
      await sleep(300); const after = await peek();
      ok('in strict mode an invited stranger repeats the join request 40 times: it is one request, one `join` frame, and not one request counted against the team', answers.every(s => s === 'strict') && sock.frames.filter(f => f.t === 'join').length === 1 && after.counted === before.counted && after.joins.length === before.joins.length + 1, J([sock.frames.filter(f => f.t === 'join').length, before.counted, after.counted]));
      // New requests (new devices, each needing its own sign-in) are limited for the requester: 3 an hour.
      const devs = [], called = []; for (let i = 0; i < 3; i++) { const d = await org.person('flo@six.example', { ip: flo.ip }); await d.signIn('join'); const was = (await peek()).calls; devs.push(await d.api('POST', '/join', { tid, mid: inv.mid, req: await d.request(tid, inv.mid) })); called.push((await peek()).calls - was); } // (around the request alone: a sign-in asks an inviting team whether it takes its company's sign-in alone)
      ok('new join requests are counted against the requester: 3 an hour, then `busy` with when to try again, from the Worker alone (the team\'s object is not asked)', J(devs.map(r => r.status)) === J([200, 200, 429]) && devs[2].body.error === 'busy' && devs[2].body.retry > 50 * MIN && J(called) === '[1,1,0]', J([devs.map(r => r.body), called]));
      // …and for the member: 3 waiting at most, whoever asks from wherever.
      const far = await org.person('flo@six.example'); await far.signIn('join'); const fourth = await far.api('POST', '/join', { tid, mid: inv.mid, req: await far.request(tid, inv.mid) });
      ok('…and a member has 3 waiting requests at most, from wherever they come', fourth.status === 429 && fourth.body.error === 'busy' && (await peek()).joins.length === 3 && (await peek()).counted === before.counted, J(fourth.body));
      // Refusals too are the requester's: an address that was never invited asks 25 times.
      const pest = await org.person('pest@seven.example'); await pest.signIn('start'); const pr = await pest.request(tid, inv.mid), c0 = (await peek()).calls, rs = [];
      for (let i = 0; i < 25; i++) rs.push((await pest.api('POST', '/join', { tid, mid: inv.mid, req: pr })).body.error);
      ok('an address that was never invited is `not-invited` 20 times, and after that the Worker answers alone (`busy-day`) without calling the team\'s object', J([...new Set(rs.slice(0, 20))]) === J(['not-invited']) && J([...new Set(rs.slice(20))]) === J(['busy-day']) && (await peek()).calls === c0 + 20 && (await peek()).counted === before.counted, J([rs[0], rs[24], (await peek()).calls - c0]));
      sock.close(); await ada.post('uninvite', { mid: inv.mid }); await ada.post('settings', { admit: 'auto' });
    }

    /* ------------- a removed member, or a stranger with the team's id, costs the team nothing (build 1) ------------- */
    {
      const lee = await memberOf(org, ada, 'lee@eight.example'); await lee.sync();
      await ada.sync(); await ada.post('remove', { mid: lee.mid });
      const before = await peek(), codes = [];
      for (let i = 0; i < 25; i++) codes.push((await lee.api(i % 2 ? 'GET' : 'POST', T + (i % 2 ? '/sync' : '/push'), i % 2 ? undefined : { items: [] })).body.error);
      const mid = await peek(), ticket = await lee.api('POST', T + '/live-ticket'), file = await lee.api('GET', T + '/files/abc/0');
      ok('a removed member hammers the team\'s routes: `removed` 20 times, each counted against that sign-in and none against the team; then the Worker answers `busy-day` and the team\'s object is not called at all', J([...new Set(codes.slice(0, 20))]) === J(['removed']) && J([...new Set(codes.slice(20))]) === J(['busy-day']) && mid.calls === before.calls + 20 && mid.counted === before.counted && ticket.status === 429 && file.status === 429 && (await peek()).calls === mid.calls, J([codes[0], codes[24], mid.calls - before.calls, mid.counted - before.counted]));
      const zed = await org.person('zed@nine.example'); await zed.signIn('start'); const zs = [];
      for (let i = 0; i < 22; i++) zs.push((await zed.api('GET', T + '/sync')).body.error);
      const fresh = '/t/t_' + 'N'.repeat(22), ghost = await zed.api('GET', fresh + '/sync');
      ok('a signed-in stranger who has only the team\'s id is `forbidden` 20 times, then answered by the Worker alone, for that team and any other; nothing was counted against the team', J([...new Set(zs.slice(0, 20))]) === J(['forbidden']) && zs[21] === 'busy-day' && ghost.status === 429 && (await peek()).counted === before.counted && (await org.peek({ team: 't_' + 'N'.repeat(22) })).calls === 0, J([zs[0], zs[21], ghost.status]));
      const { v: anon, tries: anonTries, turned: anonTurned } = await inOneMinute(org, async k => { const st = []; for (let i = 0; i < 35; i++) st.push((await org.fetch('/org' + T + '/sync', { ip: '10.70.0.' + k, token: 'v1.AAAA.' + 'B'.repeat(43) })).status); return st; });
      ok('with no sign-in at all a requester is answered 401 by the Worker, 30 times a minute, then `busy`', !anonTurned && anon.slice(0, 30).every(s => s === 401) && anon.slice(30).every(s => s === 429) && (await peek()).calls === mid.calls + 20, J([anon[0], anon[34], anonTries]));
      // The log is posted to by the team's devices only. A device that was removed, posting an admission of itself by
      // the recovery key or a link (nothing about it is checked before the head, so it once drew the whole log since):
      // it is told `removed` with exactly what sync tells it, the entries up to its own removal and none after.
      const moe = await memberOf(org, ada, 'moe@eight.example'); await moe.sync();
      const moeHead = moe.state.head, moeN = moe.state.n;
      await ada.sync(); await ada.post('remove', { mid: moe.mid }); const outAt = ada.state.n;
      const later = await memberOf(org, ada, 'later@eight.example'); await later.sync(); await ada.sync();   // the team goes on
      const mSync = await moe.api('GET', T + '/sync'), posts = [];
      for (const body of [{ via: 'recovery', device: { did: moe.did } }, { via: 'link', mid: moe.mid, device: { did: moe.did } }, { via: 'link', mid: later.mid, device: { did: moe.did } }]) for (const prev of [moeHead, 'x', ada.state.head]) posts.push(await moe.api('POST', T + '/log', { prev, entries: [{ op: 'admit', body }] }));
      posts.push(await moe.api('POST', T + '/log', { prev: moeHead, entries: 'junk' }));
      const shown = r => (r.body.log || []).map(e => e.n);
      ok('a removed device that posts to the log is told `removed` with exactly what sync tells it (the entries up to its removal), never the head or an entry after it, whatever it sends', ada.state.n > outAt + 1 && mSync.status === 403 && mSync.body.error === 'removed' && mSync.body.head.n === outAt && J(shown(mSync)) === J([outAt].filter(n => n > moeN)) && shown(mSync).length === 1
        && posts.length === 10 && posts.every(r => r.status === 403 && JSON.stringify(r.body) === JSON.stringify(mSync.body)), J([outAt, ada.state.n, mSync.body.head, shown(mSync), posts.map(r => [r.status, r.body.error, r.body.head && r.body.head.n, shown(r)])]));
      // …and so is a device of the admin's own address that was taken out: its address is the one a recovery admission
      // is for, but a device the log has seen is never let in again, so it is answered as any removed device is.
      const ada2 = await org.person(ada.email); await ada2.signIn('join'); await ada2.join(tid, ada.mid); await ada.sync(); const let2 = await ada.admit(ada2.req, 'admin'); await ada2.joined(); await ada2.sync();
      const drop2 = await ada.post('drop', { did: ada2.did }), sync2 = await ada2.api('GET', T + '/sync'), posts2 = [];
      for (const prev of [ada2.state.head, 'x', ada.state.head]) posts2.push(await ada2.api('POST', T + '/log', { prev, entries: [{ op: 'admit', body: { via: 'recovery', mid: ada.mid, device: { did: ada2.did } } }] }));
      ok('…a device of the admin\'s own address that was taken out is answered the same way when it posts a recovery admission of itself', let2.status === 200 && drop2.status === 200 && sync2.status === 403 && sync2.body.error === 'removed' && posts2.every(r => r.status === 403 && JSON.stringify(r.body) === JSON.stringify(sync2.body)), J([let2.status, drop2.status, sync2.body.error, posts2.map(r => [r.status, r.body.error])]));
      // A stranger with a sign-in and the team's id: the same refusal for this team as for an id that is no team, for
      // whatever is sent, and each one counts against that sign-in: 20 a day, then the Worker answers alone.
      const yan = await org.person('yan@nine.example'); await yan.signIn('start');
      const own = { op: 'admit', body: { via: 'link', mid: later.mid, device: { did: yan.did } } }, byKey = { op: 'admit', body: { via: 'recovery', device: { did: yan.did } } }, noTeam = '/t/t_' + 'M'.repeat(22);
      const c1 = (await peek()).calls, k1 = (await peek()).counted, ys = [], ns = [];
      for (const entries of [[own], [byKey], [own, byKey], 'junk', [{ op: 'invite', body: {} }]]) for (const prev of ['x', ada.state.head]) { ys.push(await yan.api('POST', T + '/log', { prev, entries })); }
      for (const entries of [[own], [byKey], 'junk']) ns.push(await yan.api('POST', noTeam + '/log', { prev: 'x', entries }));
      const more = []; for (let i = 0; i < 10; i++) more.push(await yan.api('POST', T + '/log', { prev: 'x', entries: [own] }));
      const plain = r => r.status === 403 && JSON.stringify(r.body) === JSON.stringify({ error: 'forbidden' });
      ok('a signed-in stranger who posts to the log is `forbidden` and nothing more (no head, no entry), exactly as for an id that is no team, whatever it sends', ys.length === 10 && ys.every(plain) && ns.every(plain), J([ys.map(r => [r.status, r.body]), ns.map(r => [r.status, r.body])]));
      ok('…each of those counts against that sign-in: 20 a day, then the Worker answers alone (`busy-day`) and the team\'s object is not called', more.slice(0, 7).every(plain) && more.slice(7).every(r => r.status === 429 && r.body.error === 'busy-day') && (await peek()).calls === c1 + 10 + 7 && (await peek()).counted === k1, J([more.map(r => r.body.error), (await peek()).calls - c1]));
      // The one caller the log answers that is none of its devices: the address an open invitation is for, admitting
      // its own device by the invitation's link (or the admin's address, by the recovery key). With another head than
      // the log's it is told `head` and nothing with it, and that counts against its sign-in too.
      const invL = await ada.invite('ned@ten.example', undefined, { mail: false, link: true }), ned = await org.person('ned@ten.example'); await ned.signIn('join');
      const k2 = (await peek()).counted, nedOwn = { op: 'admit', body: { via: 'link', mid: invL.mid, device: { did: ned.did } } }, heads = [];
      for (let i = 0; i < 22; i++) heads.push(await ned.api('POST', T + '/log', { prev: i % 2 ? 'x' : moeHead, entries: [nedOwn] }));
      const nedOther = await ned.api('POST', T + '/log', { prev: 'x', entries: [nedOwn] });
      ok('the address an invitation is for, admitting its own device by the link with another head than the log\'s: `head` and nothing with it (no head, no entry), 20 times; then the Worker answers alone', heads.slice(0, 20).every(r => r.status === 409 && JSON.stringify(r.body) === JSON.stringify({ error: 'head' })) && heads.slice(20).every(r => r.status === 429 && r.body.error === 'busy-day') && nedOther.status === 429 && (await peek()).counted === k2, J(heads.map(r => [r.status, r.body])));
      // …an entry of that kind that does not hold (here: nothing the link's key signed) is `bad-entry`, counted the same.
      const una = await org.person('una@ten.example'), invU = await ada.invite('una@ten.example', undefined, { mail: false, link: true }); await una.signIn('join'); await ada.sync(); const k3 = (await peek()).counted;
      const bads = []; for (let i = 0; i < 22; i++) bads.push(await una.api('POST', T + '/log', { prev: ada.state.head, entries: [{ op: 'admit', body: { via: 'link', mid: invU.mid, device: { did: una.did } } }] }));
      ok('…and with the log\'s head, an admission that does not hold is `bad-entry` without the head or an entry, counted the same: 20, then the Worker alone', bads.slice(0, 20).every(r => r.status === 422 && r.body.error === 'bad-entry' && !('head' in r.body) && !('log' in r.body) && !('stranger' in r.body)) && bads.slice(20).every(r => r.status === 429 && r.body.error === 'busy-day') && (await peek()).counted === k3, J(bads.slice(0, 2).concat(bads.slice(20)).map(r => [r.status, r.body])));
      for (const i of [invL, invU]) await ada.post('uninvite', { mid: i.mid });
      await ada.post('remove', { mid: later.mid });
    }

    /* ---------------------------- sockets without a ticket never reach the object (SEC-05) ---------------------------- */
    let outsiderTries = 0; // (from how many addresses the outsider's sockets came: one, unless a minute turned among them)
    {
      const live = await bob.live(); await live.wait('hello');
      // (in one minute of the Worker's clock: had one turned among them, the 41st would rightly be `unauthorised`)
      let before, after, last, later, socks;
      const { tries, turned } = await inOneMinute(org, async k => {
        const ip = '10.71.0.' + k; socks = []; before = await peek();
        for (let i = 0; i < 40; i++) socks.push(org.socket(tid, i % 2 ? '' : 'v1.' + 'A'.repeat(30 + i) + '.' + 'B'.repeat(43), { ip }));
        await Promise.all(socks.map(s => s.opened)); await sleep(400);
        after = await peek(); last = await org.fetch('/org' + T + '/live?k=x', { ip });
        await org.skew(org.now() - Date.now() + 20e3); later = await org.fetch('/org' + T + '/live?k=x', { ip }); // (20 s on: the same minute)
      });
      outsiderTries = tries;
      ok('an outsider with the team\'s id opens 40 sockets: none opens, the team\'s object is never called, no member is pushed off the live connection, and past 30 in a minute the Worker says `busy`', !turned && socks.every(s => s.ws.readyState !== 1 && !s.frames.length) && after.calls === before.calls && after.sockets === 1 && live.ws.readyState === 1 && last.status === 429 && last.body.error === 'busy' && later.status === 429 && later.body.error === 'busy', J([after.calls - before.calls, after.sockets, last.body, later.body, outsiderTries, turned]));
      // A member's own sockets: a new one replaces only that device's older one, so their number is bounded by devices.
      const more = []; for (let i = 0; i < 5; i++) more.push(await bob.live()); await sleep(300);
      ok('…and a signed-in device that opens socket after socket has one: each new one closes its own older one', (await peek()).sockets === 1 && more[4].ws.readyState === 1 && more.slice(0, 4).every(s => !!s.closed) && !!live.closed);
      // …while sockets that do have a ticket are not counted against the requester at all: an office behind one
      // internet address can open all its sockets again in the same minute (35 here, where 30 ticketless tries are the limit).
      const office = []; for (let i = 0; i < 35; i++) { const s = org.socket(tid, await cy.ticket(), { ip: '10.72.0.1' }); await s.opened; office.push(s.ws.readyState === 1 && !!(await s.wait('hello', 2000))); }
      ok('…and a socket with a ticket never counts against the requester: 35 from one internet address in a minute all open', office.every(Boolean), J(office.filter(x => !x).length));
      more[4].send('x'.repeat(300)); await sleep(300);
      ok('…and a frame too large to be a frame closes the socket', !!more[4].closed && (await peek()).sockets === 1 /* cy's last */, J(more[4].closed));
    }

    /* ------------------------------ one member cannot fill the log (§7.1) ------------------------------ */
    {
      // dan's devices come and go: each admission of a device of his counts for him, whichever member's device signs
      // it. Five a day. (His first was let in by the admin, whose own entries are never counted.)
      await org.set({ limits: { joinsPerRequesterHour: 100, joinsPerRequesterDay: 100 } });
      const dan = await memberOf(org, ada, 'dan@ten.example'), n0 = (await ada.sync(), ada.state.n), res = [];
      for (let i = 0; i < 6; i++) {
        const d = await org.person('dan@ten.example'); await d.signIn('join'); await d.join(tid, dan.mid); await bob.sync();
        const a = await bob.post('admit', { mid: dan.mid, device: { did: d.did, sign: d.dev.pub.sign, dh: d.dev.pub.dh }, via: 'auto', req: d.req }); res.push(a.status);
        if (a.status === 200) { await d.joined(); await d.post('drop', { did: d.did }); } else dan.last6 = { d, a };
      }
      await ada.sync();
      ok('a member\'s devices can be admitted 5 times in a day, whoever signs the admission; then it is `busy` until tomorrow, so one member (or a helper) cannot fill the log with devices coming and going', J(res) === J([200, 200, 200, 200, 200, 429]) && dan.last6.a.body.error === 'busy' && dan.last6.a.body.retry > 0 && ada.state.n === n0 + 10 /* five came, five went */, J([res, ada.state.n - n0]));
      await ada.sync(); const byAdmin = await ada.post('admit', { mid: dan.mid, device: { did: dan.last6.d.did, sign: dan.last6.d.dev.pub.sign, dh: dan.last6.d.dev.pub.dh }, via: 'admin', req: dan.last6.d.req });
      await org.skew(DAY + HOUR); const d7 = await org.person('dan@ten.example'); await d7.signIn('join'); await d7.join(tid, dan.mid); await bob.sync(); const tomorrow = await bob.post('admit', { mid: dan.mid, device: { did: d7.did, sign: d7.dev.pub.sign, dh: d7.dev.pub.dh }, via: 'auto', req: d7.req }); await org.skew(0);
      ok('…an admin device\'s own entries are not limited by day, and tomorrow the count starts again', byAdmin.status === 200 && tomorrow.status === 200, J([byAdmin.body, tomorrow.body]));
      await org.set({ limits: { joinsPerRequesterHour: null, joinsPerRequesterDay: null } });
      await ada.sync(); for (const s of proto.SCOPES.filter(x => ada.state.scopes[x].due)) await ada.rotate(s);
      await ada.supply(); await bob.sync(); await cy.sync();
    }

    /* --------------------------------------- oversized, everything (§10.8) --------------------------------------- */
    {
      const big = 'x'.repeat(70 * KiB);
      // A body over its limit is refused from its length, before it is read: the server may answer and close while the
      // body is still on its way. So each goes on a connection of its own (`alone`), and the refusal is the 413 or a
      // connection the server closed without reading on.
      const tooLarge = r => r.cut === true ? r.status === 0 || r.status === 413 : r.status === 413;
      const j1 = await org.fetch('/org/auth/verify', { method: 'POST', ip: '10.80.0.1', body: { email: 'a@b.example', pad: big }, alone: true });
      // no Content-Length: the body is read through a counter that stops at the limit. (On a connection of its own too:
      // sent on the shared pool, the connection the server closed at the limit was handed to the next request, which
      // then failed as "fetch failed": X3a, 10.)
      const j2 = await org.fetch('/org/auth/verify', { method: 'POST', ip: '10.80.0.2', headers: { 'Content-Type': 'application/json' }, parts: Array.from({ length: 20 }, () => '{"pad":"' + 'y'.repeat(8 * KiB)) });
      const j3 = await bob.api('POST', T + '/read', { marks: { g: 1 }, pad: big }, { alone: true }), notJson = await bob.api('POST', T + '/read', 'not json', { headers: { 'Content-Type': 'application/json' } }), list = await bob.api('POST', T + '/read', '[1,2]', { headers: { 'Content-Type': 'application/json' } });
      ok('a JSON body over 64 KiB is refused from its length before it is read (413), and one with no length is cut off at the limit (413); what is not a JSON object is 400', tooLarge(j1) && tooLarge(j2) && tooLarge(j3) && notJson.status === 400 && list.status === 400, J([j1.status, j2.status, j3.status, notJson.status, list.status]));
      await bob.sync(); await cy.sync();
      const first = await bob.push('booking:x1', { id: 'x1', title: 'x', date: '2026-12-10' }), rawCt = Buffer.from(first.item.ct, 'base64url');
      const sized = n => Buffer.concat([rawCt, Buffer.alloc(n - rawCt.length)]).toString('base64url'), res = async it => (await bob.api('POST', T + '/push', { items: [it] })).body.results[0];
      const rec = await res({ ...first.item, base: 1, ver: 2, ct: sized(LIM.recordSealed + 64 * KiB) }), atLimit = await res({ ...first.item, base: 1, ver: 2, ct: sized(LIM.recordSealed) });
      const m = await bob.say('g', 'hello'), mRaw = Buffer.from(m.msg.ct, 'base64url'), bigMsg = await bob.api('POST', T + '/msg', { ...m.msg, id: 'M'.repeat(22), ct: Buffer.concat([mRaw, Buffer.alloc(LIM.messageSealed + 64 * KiB - mRaw.length)]).toString('base64url'), files: [] }, { alone: true });
      const tooManyFiles = await bob.api('POST', T + '/msg', { ...m.msg, id: 'N'.repeat(22), files: Array(11).fill('f') });
      ok('a sealed record over 1 MiB is `too-large` (one of exactly 1 MiB is a size class and is taken); a message over 64 KiB is `too-large` (413); 11 files in a message are 400', rec.error === 'too-large' && atLimit.ok === true && tooLarge(bigMsg) && (bigMsg.cut || bigMsg.body.error === 'too-large') && tooManyFiles.status === 400, J([rec, atLimit, bigMsg.status, tooManyFiles.status]));
      const wrap1 = (await bob.wraps([{ s: 'team', e: bob.state.scopes.team.e, to: cy.did }]))[0], wraps = await bob.api('POST', T + '/wraps', { wraps: Array(LIM.wrapsBatch + 1).fill(wrap1) }), fat = await bob.api('POST', T + '/wraps', { wraps: [{ ...wrap1, ct: wrap1.ct + 'A'.repeat(400) }] });
      const made = await (await org.person('gil@eleven.example').then(async p => { await p.signIn('start'); return p; })), t = await made.makeTeam();
      const fatBundle = await made.api('POST', '/teams', { ...t, bundle: Buffer.concat([Buffer.from('VXB1'), Buffer.alloc(LIM.bundleSealed)]).toString('base64url') }), fatStart = await made.api('POST', '/teams', { ...t, pad: 'x'.repeat(300 * KiB) }, { alone: true });
      await ada.sync(); const invE = await ada.entry('invite', { mid: 'm_' + 'P'.repeat(16), ah: 'P'.repeat(22), pages: ['bookings'], exp: ada.state.at + DAY, link: (await keys.newLink({ tid, mid: 'm_' + 'P'.repeat(16) })).pub });
      const fatPack = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [invE], pack: Buffer.concat([Buffer.from('VXP1'), Buffer.alloc(LIM.packSealed)]).toString('base64url') }), noPack = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [invE] });
      ok('more than 50 wraps in a request (400), a wrap that is not 166 bytes (422), a bundle or a link\'s package over 4 KiB (400), a link invitation without its package (400), and a start over 256 KiB (413) are refused', wraps.status === 400 && fat.status === 422 && fat.body.error === 'bad-wrap' && fatBundle.status === 400 && tooLarge(fatStart) && fatPack.status === 400 && noPack.status === 400, J([wraps.status, fat.body, fatBundle.status, fatStart.status, fatPack.status, noPack.status]));
      const chunk = await bob.api('PUT', T + '/files/abc/0', Buffer.alloc(LIM.chunkSealed + 1), { headers: { 'Content-Type': 'application/octet-stream' }, alone: true }), fileBig = await bob.api('POST', T + '/files', { room: 'g', size: LIM.fileBytes + 1, n: 51 }), chunks = await bob.api('POST', T + '/files', { room: 'g', size: 100, n: 60 });
      ok('a chunk over 4 MiB + 16 is 413 from its length alone, a file over 200 MiB `file-size`, a chunk count that is not the size\'s 400', tooLarge(chunk) && fileBig.status === 413 && fileBig.body.error === 'file-size' && chunks.status === 400, J([chunk.status, fileBig.body, chunks.status]));
    }

    /* ----------------------------- the invitation email carries no supplied text (SEC-11) ----------------------------- */
    {
      await ada.sync(); const n0 = org.mail.length;
      const prep = await ada.api('POST', T + '/invite/prepare', { email: 'mark@twelve.example', name: 'FREE MONEY', note: 'visit evil.example now' });
      const mid = 'm_' + 'Q'.repeat(16), entry = await ada.entry('invite', { mid, ah: prep.body.ah, pages: ['bookings'], exp: org.now() + 14 * DAY });
      const res = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [entry], mail: { mid, email: 'mark@twelve.example', name: 'FREE MONEY', subject: 'You won', text: 'visit https://evil.example now', team: 'Evil Team' } });
      await ada.take([entry]); await org.settle();
      const m = org.mail.slice(n0).find(x => x.to === 'mark@twelve.example'), links = (m.html.match(/href="([^"]+)"/g) || []).map(h => h.slice(6, -1));
      ok('an invitation email is fixed words: whatever the admin\'s device sends beside the address is in neither its subject nor its text, and its only links are to vdex.crowmade.app', res.status === 200 && m.subject === 'You are invited to a team on Vdex' && !/FREE MONEY|evil|You won|Evil Team/i.test(m.text + m.html + m.subject) && links.length === 2 && links.every(l => l.startsWith('https://vdex.crowmade.app/')) && (m.text.match(/https?:\/\/\S+/g) || []).every(l => l.startsWith('https://vdex.crowmade.app/')), J([m.subject, links]));
      ok('…it names the admin\'s own verified sign-in address and nobody else, and is sent to the one address the entry\'s hash is of', m.text.startsWith('ada@one.example invited you to their team on Vdex.') && m.from === 'Vdex <teams@vdex.crowmade.app>' && org.mail.slice(n0).length === 1, m.text.slice(0, 50));
      const named = await ada.api('POST', T + '/invite/prepare', { email: 'Evil Corp <mark@twelve.example>' }), two = await ada.api('POST', T + '/invite/prepare', { email: 'a@b.example, c@d.example' });
      ok('…and an "address" that carries a name or a second address is no address (400)', named.status === 400 && two.status === 400, J([named.status, two.status]));
      // An admin whose own address has markup in it: the email shows it as text.
      const odd = await adminOf(org, 'a<b>x&y@markup.example'); await odd.invite('target@thirteen.example'); await org.settle();
      const om = org.mail.filter(x => x.to === 'target@thirteen.example').pop();
      ok('…and an admin address with markup in it is written as text, never as markup', !!om && om.html.includes('a&lt;b&gt;x&amp;y@markup.example invited you') && !om.html.includes('<b>x'), om && om.html.slice(0, 80));
    }

    /* ------------------------ one device and one team's day; a device's bucket (§10.8) ------------------------ */
    {
      // A team of its own, so the day's count starts near nothing: an admin and two members who have asked for nothing yet.
      const quin = await adminOf(org, 'quin@sixteen.example'), m1 = await memberOf(org, quin, 'm1@sixteen1.example'), m2 = await memberOf(org, quin, 'm2@sixteen2.example'), Q = '/t/' + quin.tid, qpeek = () => org.peek({ team: quin.tid });
      // m1 has four devices. The quarter of the day is a member's, for all its devices together: more devices are not more of the day.
      const again = async first => { const d = await org.person(first.email); await d.signIn('join'); await d.join(quin.tid, first.mid); await quin.sync(); await quin.admit(d.req); await d.joined(); d.cursor = ''; return d; };
      const devs = [m1, await again(m1), await again(m1), await again(m1)], waiting = await quin.invite('late@sixteen3.example', undefined, { mail: false });
      await quin.sync(); await m2.sync();
      await org.set({ limits: { requestsDay: 60 } });
      const c0 = (await qpeek()).counted, mine = []; for (let i = 0; i < 24; i++) mine.push((await devs[i % 4].api('GET', Q + '/joins')).status);
      const other = await m2.api('GET', Q + '/joins');
      ok('one member may use a quarter of its team\'s requests for the day (here 15 of 60), all its devices together: with four devices it is `busy-day` after 15 all the same, on each of them, and the others carry on', c0 < 40 && new Set(devs.map(d => d.did)).size === 4 && mine.slice(0, 15).every(s => s === 200) && mine.slice(15).every(s => s === 429) && other.status === 200 && (await qpeek()).counted === c0 + 16, J([c0, mine, other.status]));
      await org.set({ limits: { requestsDay: (await qpeek()).counted + 2 } });
      const last = [await m2.api('GET', Q + '/joins'), await m2.api('GET', Q + '/joins'), await m2.api('GET', Q + '/joins')];
      ok('…and the team\'s own day is bounded: past it every device is `busy-day` with when to try again', J(last.map(r => r.status)) === J([200, 200, 429]) && last[2].body.error === 'busy-day' && last[2].body.retry > 0 && last[2].body.retry <= DAY, J(last.map(r => r.body.error)));
      // The day is used up (and m1's quarter with it). The admin's device can still put the team right: what takes a
      // device or a member out or changes a key, and the reading it needs for that, are counted and never refused.
      const c1 = (await qpeek()).counted, n1 = quin.state.n;
      const aSync = await quin.api('GET', Q + '/sync'), aLog = await quin.api('GET', Q + '/log?from=' + n1);
      const aDrop = await quin.post('drop', { did: devs[1].did }), aPages = await quin.post('pages', { mid: m2.mid, pages: ['bookings'] }), aUninvite = await quin.post('uninvite', { mid: waiting.mid }), aRemove = await quin.post('remove', { mid: m1.mid }), aRotate = await quin.rotate('gear');
      const needed = [aSync, aLog, aDrop, aPages, aUninvite, aRemove, aRotate];
      ok('with the team\'s day used up, an admin device still syncs, reads the log, takes out a device, changes a member\'s pages, takes back an invitation, removes a member and changes a key: each is counted and none is refused', needed.every(r => r.status === 200) && quin.state.n === n1 + 5 && (await qpeek()).counted === c1 + needed.length && quin.state.members[m1.mid].state === 'gone' && !quin.state.members[m2.mid].devices[devs[1].did], J([needed.map(r => [r.status, r.body.error]), quin.state.n - n1, (await qpeek()).counted - c1]));
      // …and nothing else: the admin's other requests and entries, and every request of a member, are still `busy-day`.
      const c2 = (await qpeek()).counted, inviteE = await quin.entry('invite', { mid: 'm_' + 'Q'.repeat(16), ah: 'Q'.repeat(22), pages: ['bookings'], exp: quin.state.at + DAY }), mixed = [await quin.entry('settings', { admit: 'admin' })];
      const still = [await quin.api('GET', Q + '/joins'), await quin.api('POST', Q + '/push', { items: [] }), await quin.api('POST', Q + '/log', { prev: quin.state.head, entries: [inviteE] }), await quin.api('POST', Q + '/log', { prev: quin.state.head, entries: mixed }), await quin.api('POST', Q + '/wraps', { wraps: [] }), await m2.api('GET', Q + '/sync'), await m2.api('GET', Q + '/log'), await m2.api('POST', Q + '/log', { prev: quin.state.head, entries: [await m2.entry('leave', {})] })];
      ok('…while everything else stays refused: the admin\'s other requests and other entries, and a member\'s sync, log and entries (`busy-day`, uncounted)', still.every(r => r.status === 429 && r.body.error === 'busy-day') && (await qpeek()).counted === c2, J(still.map(r => [r.status, r.body.error])));
      await org.set({ limits: { requestsDay: null, deviceBurst: 12, bulkPerMinute: 3 } });
      const fresh = await memberOf(org, ada, 'hank@fourteen.example'), burst = []; for (let i = 0; i < 16; i++) burst.push(await fresh.api('GET', T + '/joins'));
      const firstBusy = burst.find(r => r.status === 429), bulk = []; for (let i = 0; i < 5; i++) bulk.push((await bob.api('GET', T + '/export')).status);
      const normal = await bob.api('GET', T + '/joins');
      ok('a device has a bucket of requests that refills (here 12): past it `busy` says how many ms to wait; chunk and export requests have a bucket of their own, so a big transfer cannot starve the rest', burst.filter(r => r.status === 200).length >= 8 && !!firstBusy && firstBusy.body.error === 'busy' && firstBusy.body.retry > 0 && firstBusy.body.retry < 1000 && J(bulk) === J([200, 200, 200, 429, 429]) && normal.status === 200, J([burst.map(r => r.status), bulk]));
      await org.set({ limits: { deviceBurst: null, bulkPerMinute: null } });
    }

    /* -------------------- both brakes on teams that have not paid, and the request brake (§16.2) -------------------- */
    {
      const other = await adminOf(org, 'omar@fifteen.example'), OT = '/t/' + other.tid;
      await bob.sync();
      const text0 = (await peek()).usage.text;
      // All teams that have not paid may hold so much text together. Each team tells the Meter what it holds (here: at
      // its alarm), and is told when the brake is on.
      const tell = async () => { await bob.sync(); await other.sync(); await org.alarm({ team: tid }); await org.alarm({ team: other.tid }); };
      await org.set({ limits: { freeAllText: text0 } }); await tell();
      const braked = await other.push('booking:o1', { id: 'o1', title: 'o', date: '2026-12-10' }), files = await other.api('POST', OT + '/files', { room: 'g', size: 100, n: 1 });
      ok('the text brake: once every unpaid team together holds the allowance, another unpaid team\'s writes are `quota-free`; files are not touched by it', braked.result.error === 'quota-free' && files.status === 200, J([braked.result, files.status]));
      await org.set({ limits: { freeAllText: null, freeAllFiles: 50 } }); await tell(); await tell(); // each team hears of it at its next report
      const fBraked = await bob.api('POST', T + '/files', { room: 'g', size: 100, n: 1 }), textOk = await other.push('booking:o1', { id: 'o1', title: 'o', date: '2026-12-10' });
      ok('the files brake: photos and files are paused for every unpaid team (`quota-free`), and text still works', fBraked.status === 402 && fBraked.body.error === 'quota-free' && textOk.result.ok === true, J([fBraked.body, textOk.result]));
      await org.set({ limits: { freeAllFiles: null, freeAllRequests: 5 } }); await tell();
      const rBraked = await other.api('GET', OT + '/joins');
      await org.set({ vars: { ORG_PLAN: 'paid' } }); const lifted = await other.api('GET', OT + '/joins'), paidFiles = await bob.api('POST', T + '/files', { room: 'g', size: 100, n: 1 });
      await org.set({ vars: { ORG_PLAN: null }, limits: { freeAllRequests: null } });
      ok('the request brake: all unpaid teams together have so many requests a day, then `busy-day`; none of the three holds once the account is on Workers Paid (ORG_PLAN=paid)', rBraked.status === 429 && rBraked.body.error === 'busy-day' && lifted.status === 200 && paidFiles.status === 200, J([rBraked.body, lifted.status, paidFiles.status]));
      // An admin's device is never refused its sync, even past its team's day; but the Meter is told no more than the
      // team's own day, so one team's admin syncing all day cannot brake every other team that has not paid (nor stop
      // them paying).
      {
        const free = rows => rows.filter(r => r.kind !== 'paid' && r.kind !== 'late'), today = new Date(org.now()).toISOString().slice(0, 10);
        const sum0 = free((await org.peek({ meter: 1 })).teams).filter(r => r.day === today).reduce((n, r) => n + r.reqs, 0);
        const syncer = await adminOf(org, 'sam@seventeen.example');
        await org.set({ limits: { requestsDay: 20, freeAllRequests: sum0 + 40 } });
        const syncs = []; for (let i = 0; i < 60; i++) syncs.push((await syncer.api('GET', '/t/' + syncer.tid + '/sync')).status);
        await org.alarm({ team: syncer.tid }); await other.sync(); await org.alarm({ team: other.tid });
        await org.set({ limits: { requestsDay: null } }); // (so the other team's own admin has its share of the day again)
        const told = (await org.peek({ meter: 1 })).teams.find(r => r.tid === syncer.tid), brake = (await org.peek({ team: other.tid })).brake, still = await other.api('GET', OT + '/joins');
        await org.set({ limits: { freeAllRequests: null } });
        ok('an admin\'s syncs past its own team\'s day are let through, and the Meter is told no more than that day (here 20): another team that has not paid is not braked by them', syncs.every(s => s === 200) && !!told && told.reqs <= 20 && !!brake && brake.requests === false && still.status === 200, J([syncs.filter(s => s !== 200).length, told && told.reqs, brake, still.status, still.body.error]));
      }
      const totals = (await org.peek({ meter: 1 })).teams;
      ok('…and what the Meter keeps for it is counts for each team id, nothing else', totals.length >= 2 && totals.every(t => J(Object.keys(t).sort()) === J(['codes', 'day', 'files', 'kind', 'reqs', 'tid', 'txt'])), J(totals[0]));
    }

    /* ------------------------------------------------- the logs ------------------------------------------------- */
    {
      // (workerd itself notes a connection the other side dropped, as when a body is refused unread; those are not the Worker's lines.)
      const every = stops.flatMap(h => h.logs.map(l => l.message)), lines = every.filter(l => l.startsWith('org ')), all = lines.join('\n');
      ok('through all of it the Worker logged refusals and nothing else: the route, the code, the team id; no address, no token, and no server error', lines.length > 50 && lines.every(l => /^org [A-Za-z]+ [a-z0-9-]+( t_[A-Za-z0-9_-]{22})?$/.test(l)) && !/@|example|v1\.|10\.\d+\.\d+/.test(all) && !/ server/.test(all) && every.every(l => l.startsWith('org ') || /disconnected|Broken pipe|kj::/.test(l)), J(lines.filter(l => !/^org [A-Za-z]+ [a-z0-9-]+( t_[A-Za-z0-9_-]{22})?$/.test(l) || / server/.test(l)).slice(0, 5)));
      // (one line for the outsider's address; were its sockets made again from another, up to two for each before it)
      const liveBusy = lines.filter(l => l === 'org live busy ' + tid).length;
      ok('…and a flood of requests that are refused for being too many is one line a minute for a requester, not one each', liveBusy >= 1 && liveBusy <= 2 * outsiderTries - 1 && lines.filter(l => /^org sync busy-day/.test(l)).length <= 4, J([lines.filter(l => l === 'org live busy ' + tid).length, lines.filter(l => /busy-day/.test(l)).length]));
    }
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const h of stops) await h.stop().catch(() => {});
  }
})();
