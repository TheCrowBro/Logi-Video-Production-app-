// Vdex for Organisations, the staff list from a provider (B6, Part C): somebody the provider switches off, a plain member
// at a proven domain, is locked out at once, through the real Worker in workerd (tests/org-scim-early.cjs). Every door of
// the team says so, for each device, socket, ticket, waiting device, join link and calendar feed of theirs, whatever their
// sign-in; at the end of signing in they are told, and nobody else is told anything; nobody lets them in, invites them
// again or makes them an admin meanwhile; and once an admin lets them back in it is all as it was.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1400) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const S = require(path.join(REPO, 'tests/org-scim-early.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs')), { ssoOn } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const DAY = 86400e3, MIN = 60e3, J = JSON.stringify, nap = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await nap(50); } };
const who = address => ({ userName: address, givenName: 'Given', familyName: 'Family', externalId: 'x-' + address });
const said = a => (a.status === 200 ? 'in' : [a.status, a.body.error, a.body.why].join(' ')), HELD = '401 unauthorised held', FORBID = '403 forbidden held', GONE = '403 removed held';

(async () => {
  let org = null; const D = S.resolver();
  try {
    org = await S.startOrg({ root: ROOT, vars: { ...S.VARS, ORG_DIGESTS_PER_DAY: '1000' }, limits: { ...S.ROOMY, refusedPerSignInDay: 5000, ssoStartMs: 0, invitePerTeamDay: 200, trialPeekMs: 0, policyCacheMs: 0 }, outbound: D.handle });
    const x = tools(org);
    await doors(org, D, x); await signing(org, D, x); await company(org, D, x); await sent(org, D, x); await between(org, D, x);
    ok('no address, name or token in anything the server logged, and no fault', !/@|Family|vsc1\./.test(org.logs.map(l => l.message).join('\n')) && !org.logs.some(l => l.level === 'error' && l.message !== 'org mail resend-500'), org.logs.filter(l => l.level === 'error').map(l => l.message)); // (that one is this spec's)
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();

function tools(org) {
  const { proto } = org.K, x = { skew: 0 };
  x.go = async ms => { await org.flush(); x.skew += ms; await org.skew(x.skew); };
  x.start = (email, purpose, ip) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email, purpose, terms: proto.ORG_TERMS_VERSION } });
  x.asks = async (p, purpose) => { const from = org.mail.length, a = await x.start(p.email, purpose, p.ip), m = await until(() => org.mail.slice(from).find(y => y.to === p.email && /your Vdex code|access to your team|with your company/.test(y.subject)), 3000); return { a, m, code: m && /^\d{6}/.test(m.subject) ? m.subject.slice(0, 6) : '', kind: !m ? '' : /^\d{6}/.test(m.subject) ? 'code' : m.subject }; };
  x.verify = async (p, code, purpose) => { const at = org.now(), a = await org.fetch('/org/auth/verify', { method: 'POST', ip: p.ip, body: { email: p.email, code, purpose, at, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: p.kind }, proof: await p.dev.sign('auth', { email: p.email, purpose, did: p.did, at }) } }); if (a.status === 200) p.token = a.body.token; return a; };
  x.person = async email => { const p = await org.person(email); p.reads = proto.ADMINS_READS; return p; };
  x.team = async (D, admin) => {
    const T = await S.team(org, D, admin), okta = M.okta(T.send), rows = new Map(); await T.setup(); await T.make();
    T.okta = okta; T.pull = p => p.api('GET', '/t/' + T.tid + '/sync?since=');
    T.off = async p => { if (!rows.has(p.email)) rows.set(p.email, (await okta.assign(who(p.email))).id); else await okta.reassign(rows.get(p.email)); await okta.unassign(rows.get(p.email)); const h = ((await T.inside()).kv.held || {})[p.mid]; if (!h) throw new Error('not locked out ' + p.email); return h.id; };
    T.back = async p => { const h = ((await T.inside()).kv.held || {})[p.mid], r = await T.lift(p.mid, h.id); if (r.status !== 200) throw new Error('not let back in ' + J(r.body)); };
    T.also = async p => { const q = await x.person(p.email); q.mid = p.mid; await q.signIn('join'); return q; }; // another device of theirs, signed in
    T.asked = async email => { const p = await x.person(email), inv = await T.admin.invite(email, ['bookings']); p.mid = inv.mid; p.tid = T.tid; return p; }; // invited, and not in yet
    return T;
  };
  return x;
}

/* ------------------------------------------------------ every door ------------------------------------------------------ */
async function doors(org, D, x) {
  const { proto, log, keys } = org.K, { TABLE } = await import(path.join(ROOT, 'cloudflare/org/router.mjs')), T = await x.team(D, 'ada@acme.example'), ada = T.admin, P = '/t/' + T.tid; let r;
  const bea = await T.member('bea@acme.example'), dan = await T.member('dan@acme.example'), F = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
  // Devices half-way in: one that waits for an admin, one let in that has not looked yet, one that has not asked; and someone with a join link.
  const waits = await T.also(bea), inNow = await T.also(bea), late = await T.also(bea); await waits.join(T.tid, bea.mid); await inNow.join(T.tid, bea.mid); await ada.sync(); r = await ada.admit(inNow.req, 'admin'); if (r.status !== 200) throw new Error('not let in ' + J(r.body));
  const inv = await ada.invite('ivy@acme.example', ['bookings'], { link: true }), ivy = await x.person('ivy@acme.example'); ivy.mid = inv.mid; ivy.tid = T.tid; await ivy.signIn('join');
  ivy.pack = (await ivy.api('GET', P + '/pack/' + inv.mid)).body; await ivy.take(ivy.pack.log); const linkDev = await keys.openLink(keys.readLink(new URL(inv.link.url).hash).secret, ivy.pack.pack, ivy.state.members[inv.mid].link, inv.mid);
  const byLink = async () => { const e = await ivy.entry('admit', { mid: inv.mid, device: { did: ivy.did, sign: ivy.dev.pub.sign, dh: ivy.dev.pub.dh }, via: 'link', proof: await log.linkProof(linkDev, { tid: T.tid, mid: inv.mid, did: ivy.did, prev: ivy.state.head }) }); return ivy.api('POST', P + '/log', { prev: ivy.state.head, entries: [e] }); };
  const file = await ada.upload('g', Buffer.from('a film')), cal = await bea.api('POST', P + '/feed', { do: 'on' }), feed = () => org.fetch('/org/cal/' + T.tid + '/' + cal.body.k); await bea.api('POST', P + '/feed', { do: 'put', text: F });
  const pass = await bea.ticket(), sock = await bea.live(), his = await dan.live(); await sock.wait('hello'); await his.wait('hello');
  r = [said(await T.pull(bea)), said(await waits.api('GET', '/join')), (await feed()).status]; ok('(before it, every one of these is open)', J(r) === J(['in', 'in', 200]) && !!ivy.pack.pack, r);

  const id = await T.off(bea), id2 = await T.off(ivy);
  r = await sock.wait('bye'); ok('switched off by their provider: the open socket is closed at once, and nobody else\'s', r && r.code === 'removed' && !his.frames.some(f => f.t === 'bye'), [r, his.frames]);
  const fill = { t: T.tid, mid: bea.mid, fid: file.fid, i: 0, room: 'g', cid: 'c'.repeat(proto.CLINK.id) }, other = [], known = { 'GET recovery': '403 forbidden ' }; let asked = 0; // (that one is the primary admin's)
  for (const [name, route] of Object.entries(TABLE)) for (const method of route.needs === 'team' ? route.methods : []) { const a = said(await org.fetch(proto.route(name, fill), { method, token: bea.token, ip: bea.ip, headers: { 'X-Org-Reads': String(proto.ADMINS_READS), ...(method === 'PUT' ? { 'Content-Type': 'application/octet-stream' } : {}) }, ...(method === 'GET' ? {} : { body: method === 'PUT' ? new Uint8Array(32) : {} }) })); asked++; if (a !== HELD && a !== known[method + ' ' + name]) other.push(method + ' ' + name + ' ' + a); }
  ok('every route a team has refuses them, and says why: `unauthorised`, why `held`, and never `removed`, which their log does not bear out', other.length === 0 && asked >= 45, [asked, other]);
  r = [await T.pull(waits), org.socket(T.tid, pass, { ip: bea.ip })]; ok('…and a ticket given before opens no socket', (await r[1].opened) === false);
  r = { 'let in': await inNow.api('GET', '/join'), asks: await late.join(T.tid, bea.mid), 'asks again': await waits.join(T.tid, bea.mid), 'a link\'s package': await ivy.api('GET', P + '/pack/' + inv.mid), 'a link used': await byLink() };
  ok('so are a device just let in, one that asks to join, and an invited person\'s join link, to read or to use', J(Object.values(r).map(said)) === J(Array(5).fill(HELD)) && !r['let in'].body.wraps && !r['a link\'s package'].body.pack, r);
  r = [await waits.api('GET', '/join'), await waits.api('GET', '/join?tid=' + T.tid), (await org.peek({ team: T.tid })).joins]; ok('a device that waits, whose request went with it, is told the same, and not that it was not let in', said(r[0]) === HELD && said(r[1]) === HELD && r[2].length === 0, r);
  ok('their calendar feed is not served', (await feed()).status === 404);
  r = await dan.api('GET', '/join'); ok('(someone else in the team is as before)', said(r) === 'in' && said(await T.pull(dan)) === 'in', r);

  // What an admin may not do to them meanwhile.
  await ada.sync(); const admit = async (q, m) => ada.api('POST', P + '/log', { prev: ada.state.head, entries: [await ada.entry('admit', { mid: m, device: { did: q.did, sign: q.dev.pub.sign, dh: q.dev.pub.dh }, via: 'admin', req: q.req })] });
  r = [said(await admit(waits, bea.mid)), said(await ada.api('POST', P + '/log', { prev: ada.state.head, entries: [await ada.entry('admins', { mid: bea.mid, admin: true })] })), said(await ada.api('POST', P + '/invite/resend', { mid: inv.mid, email: ivy.email }))];
  ok('an admin who lets their device in, makes them an admin or sends their invitation again is told that they are locked out', J(r) === J([FORBID, FORBID, FORBID]), r);
  const m = await org.peek({ mailbox: ivy.ah }); ok('…and the address of the invitation has heard nothing of it', m.m.invitations.length === 1, m);

  // A sign-in renewed opens nothing; and asking again and again uses up nothing.
  const renew = async p => { const at = org.now(), a = await org.fetch('/org/auth/refresh', { method: 'POST', ip: p.ip, body: { token: p.token, at, sig: await p.dev.sign('auth', { token: p.token, at }) } }); if (a.status === 200) p.token = a.body.token; return a; };
  r = [await renew(bea), await T.pull(bea)]; ok('a sign-in renewed meanwhile is refused as well', r[0].status === 200 && said(r[1]) === HELD, r);
  await org.set({ limits: { refusedPerSignInDay: proto.LIMITS.refusedPerSignInDay } }); r = []; for (let i = 0; i < proto.LIMITS.refusedPerSignInDay + 5; i++) r.push(said(await T.pull(bea)));
  await T.back(bea); await T.back(ivy); r = [new Set(r).size, said(await T.pull(bea))]; ok('let back in the same day: a device left open that asked more than twenty times meanwhile is in at once, with no new sign-in', J(r) === J([1, 'in']), r); await org.set({ limits: { refusedPerSignInDay: 5000 } });
  r = [(await feed()).body, await inNow.api('GET', '/join'), await waits.join(T.tid, bea.mid), await waits.api('GET', '/join')]; ok('…their calendar\'s address serves it again, a device let in before is in, and one that waited may ask anew', String(r[0]).startsWith('BEGIN:VCALENDAR') && r[1].body.state === 'admitted' && r[1].body.wraps.length > 0 && r[2].status === 200 && r[3].body.state === 'strict', r);
  r = await byLink(); ok('…and the join link lets its own device in', r.status === 200, r);
  // Away the whole time.
  await T.off(dan); await T.back(dan); ok('a device that was offline as they were locked out and let back in goes on as if nothing had been', said(await T.pull(dan)) === 'in'); his.close();
  ok('each time is one of its own', id !== id2 && (await T.off(bea)) !== id); await T.back(bea);
}

/* ------------------------------------------------------ signing in ------------------------------------------------------ */
async function signing(org, D, x) {
  const T = await x.team(D, 'sal@sign.example'), sal = T.admin, FIXED = 'Your access to your team on Vdex'; let r;
  const bea = await T.member('bea@sign.example'), dan = await T.member('dan@sign.example'), nobody = await x.person('nobody@sign.example');
  const before = await x.asks(bea, 'join'); await T.off(bea);
  const wrong = String((Number(before.code) + 1) % 900000 + 100000); r = [await x.verify(bea, wrong, 'join'), await x.verify(bea, before.code, 'join')];
  ok('a code from before: wrong digits are a wrong code, and the right ones are told that the company has stopped it (`removed`, why `held`), with no sign-in and no name of a team', r[0].body.error === 'code' && r[0].body.why === undefined && said(r[1]) === GONE && J(Object.keys(r[1].body).sort()) === J(['error', 'why']), r);
  const again = [await x.asks(bea, 'join'), await x.asks(bea, 'recover'), await x.asks(bea, 'start')];
  ok('no code is sent to them: a short email says that their company has stopped it and whom to ask, with no code, no link, no team', again.every(a => a.kind === FIXED && a.m.text === again[0].m.text && /Ask an admin of your team/.test(a.m.text) && !/\d{6}|https?:|sign\.example/.test(a.m.text + a.m.html)), again.map(a => a.m));
  r = [await x.asks(dan, 'join'), await x.asks(sal, 'join')]; ok('…while everybody else is sent theirs', r.every(a => a.kind === 'code'), r);
  await org.set({ slow: { op: 'policyFor', ms: 1500 } }); r = []; for (const p of [bea, dan, nobody]) { const t = Date.now(), a = await x.start(p.email, 'join', '10.92.0.' + r.length); r.push([Date.now() - t < 1000, a.status, J(a.body)]); } await org.set({ slow: null });
  ok('…and asking is answered alike, and as quickly, for them, for anyone and for an address nobody has', r.every(a => J(a) === J([true, 200, r[1][2]])), r); await nap(1600);
  await org.set({ fail: ['team:policyFor'] }); const blind = await x.asks(bea, 'join'); r = [await x.verify(bea, blind.code, 'join')]; await org.set({ fail: [] }); r.push(await T.pull(bea));
  ok('a team that cannot be asked stops nobody\'s sign-in, and refuses that one itself', blind.kind === 'code' && r[0].status === 200 && said(r[1]) === HELD, [blind, r]);
  // To delete their sign-in.
  const f = await x.asks(bea, 'forget'), fin = await x.verify(bea, f.code, 'forget'); r = [await bea.api('GET', '/me'), await T.pull(bea), await bea.api('POST', '/teams/check', {})];
  const at = org.now(), renew = await org.fetch('/org/auth/refresh', { method: 'POST', ip: bea.ip, body: { token: bea.token, at, sig: await bea.dev.sign('auth', { token: bea.token, at }) } }), del = await bea.api('POST', '/auth/forget', { code: f.code });
  ok('a code to delete their sign-in is sent all the same; anywhere else that sign-in is told what is so, and not that it is banned; nor is it renewed', f.kind === 'code' && fin.status === 200 && fin.body.only === 'forget' && r.every(a => said(a) === GONE) && renew.status === 401 && del.body.error === 'in-team', [fin, r, renew, del]);
  await T.back(bea); const back = await x.asks(bea, 'join'); r = [await x.verify(bea, back.code, 'join'), await T.pull(bea)]; ok('let back in the same day, they are sent a code and are in', back.kind === 'code' && r[0].status === 200 && said(r[1]) === 'in', [back, r]);

  // In no team, and invited: by this one alone, and by another as well.
  const U = await x.team(D, 'uma@union.example'), ed = await T.asked('ed@sign.example'); await T.off(ed); const alone = await x.asks(ed, 'join'), start = await x.asks(ed, 'start');
  r = await x.verify(ed, start.code, 'start'); ok('somebody only invited is locked out too, and is told so when they ask to join; to start a team of their own they are sent a code', alone.kind === FIXED && start.kind === 'code' && r.status === 200, [alone, start, r]);
  await U.admin.sync(); const inv = await U.admin.invite(ed.email, ['bookings']), both = await x.asks(ed, 'join'); r = [await x.verify(ed, both.code, 'join'), await ed.join(U.tid, inv.mid), await ed.api('GET', '/join')];
  ok('another team has invited them as well: that is not this company\'s to stop, so a code is sent, they ask to join there, and are told how that stands', both.kind === 'code' && r[0].status === 200 && r[1].status === 200 && r[2].status === 200 && r[2].body.tid === U.tid, [both, r]);
}

/* --------------------------------------------- with the company's sign-in --------------------------------------------- */
async function company(org, D, x) {
  const { log, keys } = org.K, T = await x.team(D, 'cal@co.example'), O = await ssoOn(org), idp = await O.turnOn(T.admin, 'okta'), ada = T.admin, P = '/t/' + T.tid; let r;
  const as = p => Object.assign(idp.person, { email: p.email, sub: 'sub-' + p.email, authTime: org.now(), claims: {} });
  const bea = await T.member('bea@co.example'), mia = await T.member('mia@co.example'), code = bea.token; as(bea); r = await O.link(bea); if (r.status !== 200) throw new Error('not signed in ' + J(r.body)); const sso = bea.token;
  as(mia); const first = await O.arrive(mia); await T.off(mia); const from = org.mail.length; r = [await O.finish(mia, first.h), await O.finish(mia, first.h, { send: true })]; await nap(300);
  ok('signing in with the company for the first time: they are told (`removed`, why `held`, and at which address) before anything is mailed', r.every(a => said(a) === GONE && a.body.email === mia.email) && !org.mail.slice(from).some(m => m.to === mia.email), r);
  await T.off(bea); as(bea); r = [await T.pull(bea), await O.trip(bea)]; ok('…so is someone who has signed in with it before, and the sign-in they have opens nothing', said(r[0]) === HELD && said(r[1]) === GONE && r[1].body.email === bea.email, r);
  await T.back(bea); as(bea); const mid2 = await O.arrive(bea); await T.off(bea); r = await O.finish(bea, mid2.h); ok('…also when it comes while they are on their way back from the company', said(r) === GONE, r);
  // Where the team takes the company's sign-in alone, being locked out comes first: they are not sent to a sign-in that refuses them.
  const inv = await ada.invite('ivy@co.example', ['bookings'], { link: true }), ivy = await x.person('ivy@co.example'); ivy.mid = inv.mid; ivy.tid = T.tid; await ivy.signIn('join'); const pack = (await ivy.api('GET', P + '/pack/' + inv.mid)).body; await ivy.take(pack.log);
  const dev = await keys.openLink(keys.readLink(new URL(inv.link.url).hash).secret, pack.pack, ivy.state.members[inv.mid].link, inv.mid), byLink = async () => { const e = await ivy.entry('admit', { mid: inv.mid, device: { did: ivy.did, sign: ivy.dev.pub.sign, dh: ivy.dev.pub.dh }, via: 'link', proof: await log.linkProof(dev, { tid: T.tid, mid: inv.mid, did: ivy.did, prev: ivy.state.head }) }); return ivy.api('POST', P + '/log', { prev: ivy.state.head, entries: [e] }); };
  await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: { put: { session: 30, ssoOnly: true, at: 1, by: 'test', sig: 'test' } } }); bea.token = code;
  r = [said(await byLink()), said(await ivy.api('GET', P + '/pack/' + inv.mid))]; await T.off(ivy); r.push(said(await byLink()), said(await ivy.api('GET', P + '/pack/' + inv.mid)), said(await T.pull(bea)), said(await bea.join(T.tid, bea.mid)), said(await bea.api('GET', '/join')));
  ok('with company sign-in only on: told that they are locked out, and not to sign in with the company', J(r) === J(['401 unauthorised sso', '401 unauthorised sso', HELD, HELD, HELD, HELD, HELD]), r);
  r = await x.asks(bea, 'join'); ok('…also in the email', r.kind === 'Your access to your team on Vdex', r);
  await T.back(bea); r = await x.asks(bea, 'join'); ok('…and let back in, to sign in with the company again', said(await T.pull(bea)) === '401 unauthorised sso' && r.kind === 'Sign in to Vdex with your company', r); bea.token = sso; ok('…which then opens the team', said(await T.pull(bea)) === 'in');
  const ed = await T.asked('ed@co.example'), U = await x.team(D, 'una@other.example'); await U.admin.invite(ed.email, ['bookings']); await T.off(ed); r = await x.asks(ed, 'join'); ok('invited by a team that has locked them out and by one that has not: a code', r.kind === 'code', r);
}

/* --------------------------------------------------- what is sent --------------------------------------------------- */
async function sent(org, D, x) {
  const T = await x.team(D, 'sid@mail.example'), sid = T.admin, P = '/t/' + T.tid; let r; const to = (p, from) => org.mail.slice(from).filter(m => m.to === p.email).map(m => m.subject);
  const bea = await T.member('bea@mail.example'), dan = await T.member('dan@mail.example'), eve = await T.member('eve@mail.example'), all = [bea, dan, eve]; await sid.sync(); await sid.rotate('team');
  for (const p of all) { r = await p.api('POST', P + '/digest', { how: 'daily', email: p.email }); if (r.status !== 200) throw new Error('no digest ' + J(r.body)); }
  await sid.say('g', 'hello'); await T.off(bea); let from = org.mail.length; await x.go(DAY + MIN); await org.alarm({ team: T.tid }); await T.off(dan); await org.alarm({ team: T.tid }); await org.settle();
  r = all.map(p => to(p, from)); ok('the daily summary is not sent to someone locked out, nor one that waited to be sent as they were; everybody else has theirs', J(r) === J([[], [], ['What is new in your team on Vdex']]), r);
  await sid.signIn('join'); await T.back(bea); await T.back(dan); await sid.say('g', 'and again'); from = org.mail.length; await x.go(DAY + MIN); await org.alarm({ team: T.tid }); await org.alarm({ team: T.tid }); await org.settle(); r = all.map(p => to(p, from).length); ok('…and let back in it goes on, their choice kept', J(r) === J([1, 1, 1]), r);
  await sid.signIn('join'); await sid.sync(); from = org.mail.length; org.mailStatus = 500; const ivy = await T.asked('ivy@mail.example'), oz = await T.asked('oz@mail.example'); await org.alarm({ team: T.tid }); await nap(200); await T.off(ivy); org.mailStatus = 200; await x.go(21 * MIN); await org.alarm({ team: T.tid }); await org.settle();
  r = [to(ivy, from), to(oz, from)]; ok('an invitation\'s email that waited to be sent as they were locked out goes to nobody; another\'s goes', J(r) === J([[], ['You are invited to a team on Vdex']]) && !((await org.peek({ team: T.tid })).notes || []).some(n => n.kind === 'mail-failed'), r);
}

/* ------------------------------------------------ while something waits ------------------------------------------------ */
async function between(org, D, x) {
  const T = await x.team(D, 'wes@wait.example'), wes = T.admin; let r;
  // Their admission has been tested, and waits on their address's own object as the provider switches them off.
  const jo = await T.asked('jo@wait.example'), row = await T.okta.assign(who(jo.email)); await jo.signIn('join'); await jo.join(T.tid, jo.mid); await wes.sync();
  await org.set({ slowMail: { op: 'claim', ms: 900 } }); const going = wes.admit(jo.req, 'admin'); await nap(300); const off = T.okta.unassign(row.id); r = [(await going).status]; await off; await org.set({ slowMail: null });
  const k = await T.inside(); r.push(!!(k.kv.held || {})[jo.mid], k.rows[0].active, said(await T.pull(jo)), said(await jo.api('GET', '/join')));
  ok('switched off while an admin\'s admission of them is on its way: they are locked out all the same, on the device just let in', J(r) === J([200, true, 0, HELD, HELD]), r);
  // Invited at that moment, by an entry that is on its way.
  const kay = 'kay@wait.example', kr = await T.okta.assign(who(kay)); await wes.sync(); await org.set({ slowMail: { op: 'invite', ms: 900 } }); const inviting = T.asked(kay); await nap(400); const off2 = T.okta.unassign(kr.id), p = await inviting; await off2; await org.set({ slowMail: null });
  r = (await T.inside()).kv; ok('…and so is someone switched off while their invitation is', !!(r.held || {})[p.mid], r);
}
