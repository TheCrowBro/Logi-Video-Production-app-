// Vdex for Organisations, up to three admins on the server (B6, A2), through the real routes of the real Worker in
// workerd: a promotion needs Enterprise (`enterprise`), at most three admins (`admins-max`), and the new admin's devices
// given every key they lacked (bad-wrap `missing`); only the primary admin ends the team (`primary-only`); the primary's
// step-down waits in the handover slot (7 days, for any admin to read, the heir told by a `handover` frame) and is taken
// only in one batch with the heir's new recovery key (`handover`); the Mailbox's role follows promote, demote and
// step-down, and the primary's sealed address is dropped for the one the heir's device sends with the acceptance (or, sent
// none, kept again from the heir's next sign-in); seats are taken by
// every admin but the primary (team.mjs, billing.mjs and check.mjs count alike); and a new device of any admin waits for
// another admin (strict), its request shown only to admins' devices.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const { promote: makeAdmin, stepDown } = require(path.join(REPO, 'tests/org-step.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 800);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto, log, keys } = org.K, READS = proto.ADMINS_READS;
    const person = async email => { const p = await org.person(email); p.reads = READS; return p; };
    const ada = await person('ada.admins@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid, LOG = T + '/log';
    const joinAs = async (email, pages = ['bookings', 'crew']) => {
      const p = await person(email), inv = await ada.invite(email, pages); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync();
      await ada.admit(p.req, 'auto'); await p.joined(); await p.sync(); return p;
    };
    const bea = await joinAs('bea.admins@example.com'), cal = await joinAs('cal.admins@example.com'), dot = await joinAs('dot.admins@example.com'), eve = await joinAs('eve.admins@example.com');
    const all = [ada, bea, cal, dot, eve], syncAll = async () => { for (const p of all) await p.sync(); };
    // An admin's device makes `mid` an admin, with the wraps of every key its devices lacked (unless `wraps` is false).
    const promote = async (by, mid, { wraps = true } = {}) => {
      await by.sync();
      const e = await by.entry('admins', { mid, admin: true }), next = await log.reduce(by.state, e).catch(() => by.state), m = by.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
      for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const res = await by.api('POST', LOG, { prev: by.state.head, entries: [e], wraps: wraps ? await by.wraps(list, next) : [] });
      if (res.status === 200) await by.take([e]); return res;
    };
    const demote = async (by, mid, pages = ['bookings']) => { await by.sync(); return by.post('admins', { mid, admin: false, pages }); };
    const role = async p => ((await org.peek({ mailbox: p.ah })).m || {}).in;
    const billing = async () => (await ada.api('GET', T + '/billing')).body;

    // The Enterprise gate.
    await org.hooks({ ent: false });
    r = await promote(ada, bea.mid);
    ok('without Enterprise a promotion is refused `enterprise` (402)', r.status === 402 && r.body.error === 'enterprise', J(r));
    await org.hooks({ ent: true });
    r = await promote(ada, bea.mid, { wraps: false });
    ok('a promotion without the new admin\'s keys is refused bad-wrap `missing`', r.status === 422 && r.body.error === 'bad-wrap' && r.body.why === 'missing', J(r));
    const seats0 = await billing();
    r = await promote(ada, bea.mid);
    ok('on Enterprise, with the keys, a member is made an admin', r.status === 200 && ada.state.members[bea.mid].role === 'admin', J(r));
    await bea.sync();
    ok('…and their device holds every scope\'s key now', proto.SCOPES.every(s => bea.ring[s] && bea.ring[s].keys[bea.state.scopes[s].e]), J(Object.keys(bea.ring)));
    ok('the Mailbox says their role is admin', (await role(bea)).role === 'admin', J(await role(bea)));
    const seats1 = await billing();
    ok('a second admin takes a seat: the members counted are the same before and after (only the primary takes none)', seats0.members === seats1.members && seats1.members === 4, J([seats0, seats1]));
    r = await promote(bea, cal.mid);
    ok('a second admin\'s device makes a third admin', r.status === 200, J(r));
    r = await promote(ada, dot.mid);
    ok('a fourth is refused `admins-max` (409)', r.status === 409 && r.body.error === 'admins-max', J(r));

    // Seats: every admin but the primary, alike in each count.
    const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), team = src('cloudflare/org/team.mjs'), bill = src('cloudflare/org/billing.mjs'), check = src('cloudflare/org/check.mjs');
    ok('team.mjs counts every member but the primary admin (state.admin), whatever their role', /if \(mid === st\.admin \|\| m\.state === 'gone'\) continue;/.test(team) && !/role === 'admin' \|\| m\.state === 'gone'/.test(team));
    ok('billing.mjs keeps only the primary admin writing past the seats, and check.mjs leaves out only the primary', /mid !== team\.state\.admin\) return 'over-seats'/.test(bill) && /mid !== st\.admin\)\.map/.test(check) && !/role === 'admin'/.test(check));

    // Only the primary ends the team.
    await bea.sync();
    const endE = await bea.entry('end', {});
    r = await bea.api('POST', T + '/end', { entry: endE, code: '000000' });
    ok('ending the team from a second admin\'s device is refused `primary-only` (403), before any code is asked', r.status === 403 && r.body.error === 'primary-only', J(r));
    r = await bea.post('terms', { v: proto.ORG_TERMS_VERSION });
    ok('…as is their `terms` entry (primary-only)', r.status === 403 && r.body.error === 'primary-only', J(r));

    // Demote.
    r = await demote(bea, cal.mid);
    ok('any admin makes another admin a member', r.status === 200, J(r));
    await cal.sync();
    ok('…the Mailbox says member again, and their devices lose the wraps of what they no longer hold', (await role(cal)).role === 'member' && J(cal.last.needs.filter(n => n.to === cal.did)) === '[]', J(await role(cal)));
    const wrapsLeft = (await org.peek({ team: ada.tid })).count.wraps;
    ok('(the team keeps its wraps table: ' + wrapsLeft + ' rows)', wrapsLeft > 0);

    // Strict admissions of an admin's new device.
    const bea2 = await person('bea.admins@example.com'); await bea2.signIn('join');
    const sAda = await ada.live(), sDot = await dot.live();
    r = await bea2.join(ada.tid, bea.mid);
    ok('a second admin\'s new device waits for an admin (strict), though the team lets devices in by itself', r.status === 200 && r.body.state === 'strict', J(r));
    const fAda = await sAda.wait('join', 3000), fDot = await sDot.wait('join', 800);
    ok('…its request goes to admins\' devices only', !!fAda && !fDot, J([fAda, fDot]));
    sAda.close(); sDot.close();
    const js = await bea2.api('GET', '/join?tid=' + ada.tid);
    ok('…and it is told it waits for an admin (joinState strict)', js.body.state === 'strict', J(js));
    await syncAll();
    ok('a member does not see it in the joins; an admin does', !(dot.last.joins || []).some(j => j.req.did === bea2.did) && (ada.last.joins || []).some(j => j.req.did === bea2.did), J([dot.last.joins, ada.last.joins]));
    r = await dot.admit(bea2.req, 'auto');
    ok('a member\'s device may not let it in `auto` (via)', r.status === 422 && r.body.why === 'via', J(r));
    await ada.sync(); r = await ada.admit(bea2.req, 'admin');
    ok('the primary admin lets the second admin\'s device in', r.status === 200, J(r));
    const ada2 = await person('ada.admins@example.com'); await ada2.signIn('join'); await ada2.join(ada.tid, ada.mid);
    await bea.sync(); r = await bea.admit(ada2.req, 'admin');
    ok('…and the second admin lets the primary\'s new device in (any admin admits an admin\'s device)', r.status === 200, J(r));

    // The step-down: the slot, the batch, the Mailbox and the sealed address.
    await syncAll();
    const down = async () => { await ada.sync(); return ada.entry('admins', { mid: ada.mid, admin: false, pages: ['bookings', 'crew'], heir: bea.mid }); };
    let stepE = await down();
    r = await bea.api('POST', T + '/handover', { entry: stepE });
    ok('only the primary admin\'s device leaves a step-down in the slot (primary-only)', r.status === 403 && r.body.error === 'primary-only', J(r));
    const sBea = await bea.live();
    r = await ada.api('POST', T + '/handover', { entry: stepE });
    ok('the primary\'s device leaves it, for 7 days', r.status === 200 && Math.abs(r.body.exp - org.now() - 7 * DAY) < 60e3, J(r));
    const fH = await sBea.wait('handover', 3000); sBea.close();
    ok('…the heir\'s device is told (a `handover` frame naming them)', !!fH && fH.mid === bea.mid, J(fH));
    let slot = (await bea.api('GET', T + '/handover')).body.handover;
    ok('…and any admin reads it: the entry, the heir, not stale', !!slot && slot.heir === bea.mid && slot.stale === false && J(slot.entry) === J(stepE), J(slot));
    ok('a member reads nothing there (forbidden)', (await dot.api('GET', T + '/handover')).status === 403);
    r = await bea.api('POST', LOG, { prev: bea.state.head, entries: [stepE] });
    ok('the step-down alone is refused `handover` (409): it is taken only with the heir\'s new recovery key', r.status === 409 && r.body.error === 'handover', J(r));
    r = await bea.api('POST', LOG, { prev: bea.state.head, entries: [stepE, await log.append(await log.reduce(bea.state, stepE), bea.dev, 'settings', { admit: 'strict' }, org.now() + 1)] });
    ok('…and with any other entry after it, too (handover)', r.status === 409 && r.body.error === 'handover', J(r));
    // The heir's batch.
    const fresh = await keys.newRecovery(), mid1 = await log.reduce(bea.state, stepE);
    const recE = await log.append(mid1, bea.dev, 'recovery', { ...fresh.pub, kc: fresh.kc }, org.now() + 2), mid2 = await log.reduce(mid1, recE), list = [];
    for (const s of proto.SCOPES) for (let e = 1; e <= mid2.scopes[s].e; e++) list.push({ s, e, to: 'recovery' });
    const recWraps = await bea.wraps(list, mid2);
    const peek0 = await org.peek({ team: ada.tid });
    r = await bea.api('POST', LOG, { prev: bea.state.head, entries: [stepE, recE], bundle: fresh.bundle, wraps: recWraps });
    ok('the step-down and the heir\'s new recovery key, in one batch, are taken', r.status === 200, J(r));
    await syncAll();
    const peek1 = await org.peek({ team: ada.tid });
    ok('the heir is the primary admin; the former primary is a member', bea.state.admin === bea.mid && bea.state.members[ada.mid].role === 'member' && !bea.state.handover);
    ok('the Mailbox: the former primary is a member, the heir an admin', (await role(ada)).role === 'member' && (await role(bea)).role === 'admin');
    ok('the former primary\'s sealed address is gone, and the slot with it', peek0.admin === true && peek1.admin === false && peek1.handover === null, J([peek0.admin, peek1.admin, peek1.handover]));
    const seats2 = await billing().catch(() => null), seatsBea = (await bea.api('GET', T + '/billing')).body;
    ok('seats after the step-down: the former primary takes one, the new primary none (the same count)', seatsBea.members === seats1.members, J([seats1.members, seatsBea.members, seats2 && seats2.error]));
    await bea.signIn('join');
    await org.settle(); await new Promise(res => setTimeout(res, 300));
    ok('the heir\'s next sign-in gives the team their address, sealed', (await org.peek({ team: ada.tid })).admin === true);
    await bea.sync();
    r = await bea.api('GET', T + '/recovery');
    ok('the recovery bundle is the new primary\'s to fetch now, and the former primary\'s no more', r.status === 200 && r.body.bundle === fresh.bundle && (await ada.api('GET', T + '/recovery')).status === 403, J(r.status));

    // The slot's life.
    await promote(bea, cal.mid); await syncAll();
    const stepB = await bea.entry('admins', { mid: bea.mid, admin: false, pages: ['bookings'], heir: cal.mid });
    r = await bea.api('POST', T + '/handover', { entry: stepB });
    await bea.post('settings', { admit: 'strict' });
    slot = (await cal.api('GET', T + '/handover')).body.handover;
    ok('once the log moves past it the slot says it is stale (the primary signs it again)', !!slot && slot.stale === true, J(slot));
    await org.skew(8 * DAY);
    slot = (await cal.api('GET', T + '/handover')).body.handover;
    ok('after 7 days the slot holds nothing', slot === null, J(slot));
    await org.skew(0);
    r = await bea.api('POST', T + '/handover', { entry: stepB });
    ok('a step-down signed at an older head is not taken into the slot (bad-request)', r.status === 400, J(r));

    // Left there and not answered, it is deleted by the team's own alarm once its 7 days are over.
    const stepC = await bea.entry('admins', { mid: bea.mid, admin: false, pages: ['bookings'], heir: cal.mid }), held = async () => (await org.peek({ team: ada.tid })).handover;
    r = await bea.api('POST', T + '/handover', { entry: stepC }); const lies = await held(); await org.skew(6 * DAY); await org.alarm({ team: ada.tid }); const sixth = await held();
    await org.skew(7 * DAY + 60e3); await org.alarm({ team: ada.tid }); const eighth = await held(); await org.skew(0);
    ok('a step-down nobody accepts is deleted from the server after its 7 days, and not before', r.status === 200 && !!lies && !!sixth && eighth === null, J([r.body, !!lies, !!sixth, eighth]));

    // The team's notices go to the new primary admin from the moment they accept: their device sends the address it signed in with.
    const pair = async n => { const a = await person(`a${n}@step${n}.example`); await a.signIn('start'); await a.startTeam(); const inv = await a.invite(`b${n}@step${n}.example`, ['bookings']); if (!inv.mid) throw new Error('no invitation ' + J(inv.res)); const b = await person(`b${n}@step${n}.example`); await b.signIn('join'); await b.join(a.tid, inv.mid); await a.sync(); await a.admit(b.req, 'auto'); await b.joined(); await makeAdmin(org, a, b); return [a, b]; };
    const has = async p => (await org.peek({ team: p.tid })).admin, [a1, b1] = await pair(1), [a2, b2] = await pair(2);
    r = [await stepDown(org, a1, b1, { email: b1.email }), await stepDown(org, a2, b2, { email: 'someone.else@step.example' })];
    ok('the address the heir\'s device sends with the acceptance is the team\'s for its notices at once, with no new sign-in', r[0].status === 200 && b1.state.admin === b1.mid && (await has(b1)) === true, J([r[0].body, await has(b1)]));
    ok('…and one that is not the heir\'s own is not taken: the step-down is, and the team waits for their sign-in', r[1].status === 200 && b2.state.admin === b2.mid && (await has(b2)) === false, J([r[1].body, await has(b2)]));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();
