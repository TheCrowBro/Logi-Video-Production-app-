// Vdex for Organisations, the staff list from a provider (B6, Part C): somebody the provider switches off, a plain member
// at a proven domain, is locked out at once, through the real Worker in workerd (tests/org-scim-early.cjs). Every door of
// the team says so, for each device, socket, ticket, waiting device, join link and calendar feed of theirs, whatever their
// sign-in; at the end of signing in they are told, and nobody else is told anything; nobody lets them in, invites them
// again or makes them an admin meanwhile; and once an admin lets them back in it is all as it was. Also: whoever cannot be
// locked out as they are (an admin, a freelancer) is as they become a plain member; and nothing is left of it when the log
// takes them out.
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
    await doors(org, D, x); await signing(org, D, x); await company(org, D, x); await sent(org, D, x); await between(org, D, x); await roles(org, D, x); await leaving(org, D, x); await rules(org, D, x); await telling(org, D, x); await mails(org, D, x);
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
  await sid.signIn('join'); await T.back(bea); await T.back(dan); await sid.say('g', 'and again'); from = org.mail.length; await x.go(DAY + MIN); await org.alarm({ team: T.tid }); await org.alarm({ team: T.tid }); await org.settle(); r = all.map(p => to(p, from).length); const text = p => (org.mail.slice(from).find(m => m.to === p.email) || {}).text; ok('…and let back in it goes on, their choice kept, with what was new before', J(r) === J([1, 1, 1]) && /: 2 new messages\./.test(text(bea)) && /: 1 new message\./.test(text(eve)), [r, text(bea), text(eve)]);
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

/* ------------------------------------------------ made a plain member ------------------------------------------------ */
async function roles(org, D, x) {
  const { log, keys, proto } = org.K, T = await x.team(D, 'rue@role.example'), rue = T.admin, P = '/t/' + T.tid; let r;
  const gone = async p => T.okta.unassign((await T.okta.assign(who(p.email))).id), kv = async () => (await T.inside()).kv, held = async p => !!((await kv()).held || {})[p.mid];
  // An admin made a member by another: off the team at once, though their address's own object fails just then.
  const bea = await T.member('bea@role.example'); await T.promote(bea.mid); await bea.sync(); await gone(bea); r = [await held(bea), !!(await kv()).told[bea.mid], said(await T.pull(bea))]; ok('an admin whom the provider has gone is not locked out, and is noted', J(r) === J([false, true, 'in']), r);
  const s = await bea.live(); await s.wait('hello'); await rue.sync(); await org.set({ fail: ['mailbox:role'] }); r = [(await rue.post('admins', { mid: bea.mid, admin: false, pages: ['bookings'] })).status]; const bye = await s.wait('bye', 2000); await org.set({ fail: [] });
  r.push(!!bye, await held(bea), said(await T.pull(bea))); ok('made a plain member they are locked out by that same entry, and their sockets closed, though the address\'s own object cannot be told', J(r.slice(1)) === J([true, true, HELD]), r);
  await rue.sync(); r = await T.admin.entry('pages', { mid: bea.mid, pages: ['bookings', 'crew'] }); r = await rue.api('POST', P + '/log', { prev: rue.state.head, entries: [r] }); ok('(a member already is not acted on again)', r.status === 200 && await held(bea), r); await rue.sync();
  // Made a member and an admin again in one batch: what the first of the two does to them stops the second, and so both.
  const cam = await T.member('cam@role.example'); await T.promote(cam.mid); await cam.sync(); await gone(cam); await rue.sync();
  { const e1 = await rue.entry('admins', { mid: cam.mid, admin: false, pages: ['bookings'] }), s1 = await log.reduce(rue.state, e1), e2 = await log.append(s1, rue.dev, 'admins', { mid: cam.mid, admin: true }, org.now() + 1), s2 = await log.reduce(s1, e2), list = []; const m1 = s1.members[cam.mid], had = proto.scopesFor(m1.role, m1.pages, m1.chat);
    for (const to of Object.keys(m1.devices)) for (const c of proto.SCOPES) if (s2.scopes[c] && !had.includes(c)) list.push({ s: c, e: s2.scopes[c].e, to }); const a = await rue.api('POST', P + '/log', { prev: rue.state.head, entries: [e1, e2], wraps: await rue.wraps(list, s2) }), role = await (async () => { await rue.sync(); return rue.state.members[cam.mid].role; })(), k = await kv();
    ok('an admin the provider has let go, made a member and an admin again in one batch: refused whole, and nobody is both an admin and locked out', said(a) === FORBID && role === 'admin' && !(k.held || {})[cam.mid] && !!k.told[cam.mid] && said(await T.pull(cam)) === 'in', [a, role, k.held, k.told]); }
  // A freelancer.
  const fin = await T.member('fin@role.example', [], { role: 'freelancer' }), gil = await T.member('gil@role.example', [], { role: 'freelancer' }), hal = await T.member('hal@role.example', [], { role: 'freelancer' }); await gone(fin); await gone(hal); r = [await held(fin), said(await T.pull(fin))];
  const now_ = async (p, pages, role) => { await rue.sync(); const a = await rue.post('pages', { mid: p.mid, pages, ...(role ? { role, chat: true } : {}) }); if (a.status !== 200) throw new Error('role not changed ' + J(a.body)); };
  await now_(hal, [], 'freelancer'); r.push(await held(hal)); await now_(fin, ['bookings']); await now_(gil, ['bookings']); r.push(await held(fin), said(await T.pull(fin)), await held(gil));
  ok('a freelancer is not locked out, nor by a change of what they see; made a member they are, and one the provider has never let go is not', J(r) === J([false, 'in', false, true, HELD, false]), r);
  // The primary steps down.
  const eve = await T.member('eve@role.example'); await T.promote(eve.mid); await gone(rue); r = [await held(rue), said(await T.pull(rue))]; await eve.supply(); await rue.supply(); await rue.sync(); await eve.sync();
  const step = await rue.entry('admins', { mid: rue.mid, admin: false, pages: ['bookings'], heir: eve.mid }); r.push((await rue.api('POST', P + '/handover', { entry: step })).status);
  const fresh = await keys.newRecovery(), a = await log.reduce(eve.state, step), e2 = await log.append(a, eve.dev, 'recovery', { ...fresh.pub, kc: fresh.kc }, org.now() + 2), b = await log.reduce(a, e2), list = []; for (const c of proto.SCOPES) for (let e = 1; e <= b.scopes[c].e; e++) list.push({ s: c, e, to: 'recovery' });
  const took = await eve.api('POST', P + '/log', { prev: eve.state.head, entries: [step, e2], bundle: fresh.bundle, wraps: await eve.wraps(list, b) }); r.push(took.status, await held(rue), said(await T.pull(rue)));
  ok('the primary admin the provider has let go stays in, until they have stepped down', J(r) === J([false, 'in', 200, 200, true, HELD]), [r, took.body]);
  ok('…and the token they made stopped with that', (await kv()).scim === null && (await kv()).scimOff.why === 'maker', await kv());
  // The new primary's address is not known here before they next sign in: the email about it waits for that.
  const from = org.mail.length, told = () => org.mail.slice(from).filter(m => /no longer reach Vdex/.test(m.subject)).map(m => m.to); await x.go(MIN); await org.alarm({ team: T.tid }); await org.settle(); r = [told()]; await eve.signIn('join'); await x.go(DAY); await org.alarm({ team: T.tid }); await org.alarm({ team: T.tid }); await org.settle(); await nap(80); r.push(told());
  ok('…of which the new primary admin is told by email, once Vdex has their address', J(r) === J([[], [eve.email]]), r);
}

/* --------------------------------------------------- they go, or come back --------------------------------------------------- */
async function leaving(org, D, x) {
  const { log } = org.K, T = await x.team(D, 'lea@left.example'), lea = T.admin, P = '/t/' + T.tid; let r;
  const inside = async p => { const k = await T.inside(); return [!!(k.kv.held || {})[p.mid], !!(k.kv.told || {})[p.mid], ...k.rows.filter(y => y.mid === p.mid).map(y => y.quiet)]; };
  const people = async () => (await T.people()).body;
  const bea = await T.member('bea@left.example'), dan = await T.member('dan@left.example'), inv = await T.asked('ivy@left.example'); await T.off(bea); await T.off(dan); await T.off(inv);
  r = [said(await dan.api('POST', P + '/log', { prev: dan.state.head, entries: [await dan.entry('leave', { mid: dan.mid })] }))]; await T.gone(bea, 'remove'); await T.gone(inv, 'uninvite'); r.push(await inside(bea), await inside(inv)); ok('removed, or their invitation cancelled, by an admin: nothing is left to finish', J(r) === J([HELD, [false, false, 1], [false, false, 1]]), r);
  // Both of a person's memberships, in one batch: a new address at the company, with the old membership there still.
  const jo = await T.member('jo@left.example'), old = await T.okta.assign(who(jo.email)); const jo2 = await T.member('jo.new@left.example'); await T.okta.change(old.id, { userName: jo2.email, emails: [{ primary: true, value: jo2.email, type: 'work' }] }); await T.okta.unassign(old.id); r = [await inside(jo), await inside(jo2)];
  await lea.sync(); const e1 = await lea.entry('remove', { mid: jo2.mid }), e2 = await log.append(await log.reduce(lea.state, e1), lea.dev, 'remove', { mid: jo.mid }, org.now() + 1); r.push((await lea.api('POST', P + '/log', { prev: lea.state.head, entries: [e1, e2] })).status);
  const k = await T.inside(); r.push(k.kv.held && [jo.mid, jo2.mid].some(m => k.kv.held[m]), k.rows.find(y => y.id === old.id).quiet); ok('two memberships of one person removed in one batch: neither is left locked out, and the row waits for nothing', r[2] === 200 && !r[3] && r[4] === 1, r);
  // A guest whose time is up.
  await lea.sync(); const gus = await T.member('gus@left.example', [], { role: 'guest' }), row = await T.okta.assign(who(gus.email)); await T.okta.unassign(row.id); r = [await inside(gus)]; await x.go(7 * DAY + MIN); await lea.signIn('join'); await lea.sync(); const lapse = await lea.post('lapse', { mid: gus.mid }); r.push(lapse.status, await inside(gus)); ok('a guest the provider has let go, whose time runs out: dealt with, as one who has left', J(r) === J([[false, true, 0], 200, [false, false, 1]]), [r, lapse.body]);
  await T.okta.reassign(row.id); r = (await people()).rows.find(y => y.id === row.id); ok('…and put back by the provider they wait to be invited', r && r.state === 'waiting', r);
  // Invited again while the provider still has them off.
  let n = (await people()).counts; const again = await T.asked(bea.email); r = (await people()).rows.find(y => y.mid === again.mid); ok('invited again while still switched off at the provider: not refused, and the admins are asked to look', n.told === 0 && r && r.state === 'told' && r.late === true, [n, r]);
  await T.hide({ mid: again.mid }); n = (await people()).counts; const cat = await T.asked('cat@left.example'); await T.gone(cat, 'uninvite'); ok('…once: looked at, it is not said again', n.told === 0 && (await people()).counts.told === 0, n);
  // Deleted there, and made again switched on: taken on again, as a provider that deletes does it.
  { await lea.sync(); const amy = await T.member('amy@left.example'), hol = await T.member('hol@left.example'), two = await T.member('two@left.example'); await T.promote(amy.mid); await T.promote(two.mid); await amy.sync(); const drop = async p => { const row = await T.okta.assign(who(p.email)); await T.okta.unassign(row.id); await T.send('DELETE', '/Users/' + row.id); }, notes = async p => (await T.pull(lea)).body.notes.filter(z => z.kind === 'scim' && z.mid === p.mid).map(z => z.what);
    await drop(amy); await drop(hol); const was = [await inside(amy), await inside(hol)]; await x.go(61 * MIN); await T.okta.assign(who(amy.email)); await T.okta.assign(who(hol.email)); r = [await inside(amy), await inside(hol), (await people()).rows.filter(y => y.mid === hol.mid).map(y => y.state), await notes(hol), (await people()).rows.some(y => y.mid === amy.mid && y.state === 'told')];
    ok('deleted at the provider and made again there: someone only told of is so no more, and someone locked out stays so, with the admins told that they are back', J(was) === J([[false, true], [true, false]]) && J(r) === J([[false, false, 0], [true, false, 0], ['back'], ['back'], false]), [was, r]);
    await T.demote(amy.mid); ok('…and made a member later they are not locked out', J(await inside(amy)) === J([false, false, 0]) && said(await T.pull(amy)) === 'in', await inside(amy));
    // (switched off by one row of theirs that stands, while another is made)
    const off = await T.okta.assign({ ...who(two.email), userName: 'two-1', email: two.email, externalId: 'two-1' }); await T.okta.unassign(off.id); await T.okta.assign({ ...who(two.email), userName: 'two-2', email: two.email, externalId: 'two-2' }); ok('…not while another row at the provider still has them switched off', (await inside(two))[1] === true, await inside(two)); }
  // A team without a staff list is sent nothing of one.
  const other = await S.team(org, D, 'nan@none.example', { strict: false, domain: '' }), nan = other.admin, s = await nan.live(); await s.wait('hello'); const oz = await nan.invite('oz@none.example', ['bookings']); await nan.sync(); await nan.post('uninvite', { mid: oz.mid }); await nap(400);
  ok('a team that has never had a staff list hears nothing of one', !s.frames.some(f => /^scim/.test(f.t)), s.frames); s.close();
}

/* ------------------------------------------------------ the rules ------------------------------------------------------ */
async function rules(org, D, x) {
  const { proto } = org.K, T = await S.team(org, D, 'ned@rule.example'), ned = T.admin, P = '/t/' + T.tid; let r; await T.setup();
  const auto = async () => { await ned.sync(); return ned.api('POST', P + '/log', { prev: ned.state.head, entries: [await ned.entry('settings', { admit: 'auto' })] }); };
  // Turning automatic admission on waits, tested, on another object, while a token is made: one of the two must see the other.
  await ned.sync(); const prep = await ned.api('POST', P + '/invite/prepare', { email: 'kim@rule.example' }), { log } = org.K, h = await ned.entry('invite', { mid: 'm_' + 'k'.repeat(16), ah: prep.body.ah, pages: ['bookings'], exp: org.now() + DAY }), both = [h, await log.append(await log.reduce(ned.state, h), ned.dev, 'settings', { admit: 'auto' }, org.now() + 1)];
  await org.set({ slowMail: { op: 'invite', ms: 700 } }); const going = ned.api('POST', P + '/log', { prev: ned.state.head, entries: both }); await nap(200); const made = await T.make(); r = [(await going).status, made.r.status, made.r.body.error]; await org.set({ slowMail: null });
  ok('a token asked for while automatic admission is being turned on is refused: there is never both', J(r) === J([200, 409, 'strict-needed']) && !(await T.inside()).kv.scim, [r, made.r.body]);
  await ned.sync(); await ned.post('settings', { admit: 'strict' }); await T.make(); r = await auto(); ok('automatic admission cannot be turned on while the token stands, and that is said to be why', r.status === 409 && r.body.error === 'sso-strict' && r.body.why === 'scim', r);
  await T.revoke(); r = await auto(); ok('…and can be once it is off', r.status === 200, r); await ned.sync(); await ned.post('settings', { admit: 'strict' });
  // Fifty invitations out.
  await org.hooks({ ent: true, seats: 200 });
  for (let i = 1; i < proto.LIMITS.invitationsOpen; i++) { const a = await ned.post('invite', { mid: 'm_' + String(i).padStart(16, '0'), ah: String(i).padStart(21, '0') + 'A', pages: ['bookings'], exp: org.now() + DAY }); if (a.status !== 200) throw new Error('not invited ' + i + J(a.body)); }
  const ah = 'A'.repeat(22);
  r = [await ned.api('POST', P + '/invite/prepare', { email: 'one@rule.example' })]; const e = await ned.entry('invite', { mid: 'm_' + 'a'.repeat(16), ah, pages: ['bookings'], exp: org.now() + DAY }); r.push(await ned.api('POST', P + '/log', { prev: ned.state.head, entries: [e] }));
  ok('as many invitations are out as may be: said to be that (`seats`, why `open`), before one is made and as one is taken', r.every(a => a.body.error === 'seats' && a.body.why === 'open'), r);
  // Enterprise is over: what protects the team goes on; the provider is told no, and counted.
  const U = await x.team(D, 'ola@over.example'), jim = await U.member('jim@over.example'), kay = await U.member('kay@over.example'); await U.off(jim); await U.off(kay); await org.hooks({ ent: false });
  const h2 = (await U.inside()).kv.held, no = await U.send('GET', '/Users'), no2 = await U.send('GET', '/Users'); r = [no.status, no2.status, (await U.people()).body.missed.n, said(await U.pull(jim)), (await U.lift(jim.mid, h2[jim.mid].id)).status, said(await U.pull(jim)), (await U.revoke()).status];
  await U.gone(kay, 'remove'); r.push((await U.inside()).kv.held === null); ok('without Enterprise the provider is refused and counted; whoever is locked out stays so, and can be let back in or removed, and the token switched off', J(r) === J([403, 403, 2, HELD, 200, 'in', 200, true]), r); await org.hooks({ ent: true });
}

/* ---------------------------------------------- how the admins hear of it ---------------------------------------------- */
async function telling(org, D, x) {
  const T = await x.team(D, 'tia@tell.example'), tia = T.admin, P = '/t/' + T.tid; let r;
  const notes = async (p = tia) => (await T.pull(p)).body.notes.filter(n => n.kind === 'scim'), log = async (p = tia) => (await p.api('GET', P + '/activity')).body.entries.map(e => e.ev).filter(e => e && e.k === 'scim');
  const row = {}, on = async p => { row[p.email] = (await T.okta.assign(who(p.email))).id; }, off = async p => { await T.okta.reassign(row[p.email]); return T.okta.unassign(row[p.email]); }, lift = p => T.back(p), says = l => l.map(n => [n.what, n.mid || '']), first = await log();
  const al = await T.member('al@tell.example'), bo = await T.member('bo@tell.example'), cy = await T.member('cy@tell.example'), di = await T.member('di@tell.example'), ed = await T.member('ed@tell.example'); await T.promote(ed.mid); await ed.sync(); for (const p of [al, bo, cy, di, ed]) await on(p);
  ok('making the token is a line of the activity log, with who made it; people already in the team ask nothing of an admin', J(first) === J([{ k: 'scim', w: 'token', by: tia.mid }]) && !(await notes()).length, [first, await notes()]);

  // Notes: the hour's first by name, the others together.
  const s = await tia.live(); await s.wait('hello'); await off(al); const f = await s.wait('sync', 3000); r = [says(await notes())]; ok('locked out: the admins\' open Vdex is told to pull, and finds a note of whom', !!f && J(r[0]) === J([['held', al.mid]]), [f, r]); s.close();
  await off(bo); const one = await notes(); await x.go(MIN); await off(cy); r = await notes(); ok('more of them in the same hour are one note with no name, raised once', J(says(r)) === J([['held', al.mid], ['held', '']]) && J(r) === J(one) && r.every(n => n.about === undefined), [one, r]);
  await lift(bo); r = [says(await notes())]; await lift(cy); r.push(says(await notes())); await lift(al); r.push(says(await notes())); ok('…and each goes as those it is of are let back in', J(r) === J([[['held', al.mid], ['held', '']], [['held', al.mid]], []]), r);
  await x.go(61 * MIN); await T.okta.reassign(row[di.email]); await off(di); r = says(await notes()); ok('an hour later the next is named again', J(r) === J([['held', di.mid]]), r);
  await T.okta.reassign(row[di.email]); r = [says(await notes())]; await off(di); r.push(says(await notes())); for (let i = 0; i < 3; i++) { await T.okta.reassign(row[di.email]); await off(di); } await T.okta.reassign(row[di.email]); r.push(says(await notes()).filter(n => n[0] === 'back')); ok('put back by the provider: said, once an hour at most', J(r[0]) === J([['back', di.mid]]) && !r[1].some(n => n[0] === 'back') && r[1].length === 1 && r[2].length === 0, r); await lift(di);

  // An admin whom it is about.
  await nap(150); await x.go(61 * MIN); const e = await ed.live(), t = await tia.live(); await e.wait('hello'); await t.wait('hello'); e.frames.length = t.frames.length = 0; await off(ed); await t.wait('sync', 3000); await nap(200);
  r = [says(await notes()), says(await notes(ed)), (await log()).filter(l => l.mid === ed.mid).map(l => l.w), (await log(ed)).filter(l => l.mid === ed.mid).length, (await log(ed)).length > 3, e.frames.filter(z => z.t !== 'hello').map(z => z.t), (await T.people('', ed)).body.counts.told]; e.close(); t.close();
  ok('an admin the provider has let go: the others are told; they are shown no note, no line of the activity log and no frame', J(r) === J([[['told', ed.mid]], [], ['told'], 0, true, [], 0]), r);
  const seqs = async p => { const out = []; let before = ''; for (;;) { const a = (await p.api('GET', P + '/activity?limit=2' + (before ? '&before=' + before : ''))).body; out.push(...a.entries.map(z => z.seq)); if (!a.more) return out; before = a.entries[a.entries.length - 1].seq; } }; r = [(await seqs(tia)).length, (await seqs(ed)).length]; ok('…and theirs, read a page at a time, misses nothing else', r[0] - r[1] === 1, r);
  await off(al); r = [says(await notes(ed)), (await T.pull(ed)).body.notes.length]; ok('…a note that is of someone else as well they are shown', J(r[0]) === J([['held', '']]), r); await lift(al);
  for (let i = 0; i < 4; i++) { await T.okta.reassign(row[ed.email]); await off(ed); } r = [says(await notes()), says(await notes(ed))]; ok('…nor is one with no name, that is of them alone', J(r) === J([[['told', '']], []]), r); r = (await log()).filter(l => l.mid === ed.mid).map(l => l.w); ok('switched off and on over and over: one line an hour', J(r) === J(['told']), r); await T.hide({ mid: ed.mid }); r = says(await notes()).filter(n => n[0] === 'told'); ok('…looked at by an admin: its note goes', !r.length, r);

  // New people.
  const n0 = (await log()).filter(l => l.w === 'added').length; await x.go(61 * MIN); for (let i = 0; i < 12; i++) await T.okta.assign(who(`new${i}@tell.example`)); r = [(await log()).filter(l => l.w === 'added'), says(await notes())]; await x.go(61 * MIN); await T.okta.assign(who('new12@tell.example')); r.push((await log()).filter(l => l.w === 'added').length, says(await notes()));
  ok('twelve new people are one line of the activity log, and one note that somebody waits; the next hour has a line of its own, and no other note that day', J(r[0][0]) === J({ k: 'scim', w: 'added', n: 12 }) && r[0].length === n0 + 1 && r[2] === n0 + 2 && [r[1], r[3]].every(l => l.filter(n => n[0] === 'waiting').length === 1), r);
  await x.go(DAY); await T.okta.assign(who('new13@tell.example')); r = says(await notes()).filter(n => n[0] === 'waiting').length; ok('…the day after has', r === 2, r);
  await tia.signIn('join'); await al.signIn('join'); await off(al); await lift(al); await T.revoke(); r = (await log()).slice(0, 3); ok('let back in, and the token switched off: with the admin who did it', J(r) === J([{ k: 'scim', w: 'off', by: tia.mid }, { k: 'scim', w: 'lift', mid: al.mid, by: tia.mid }, { k: 'scim', w: 'held', mid: al.mid }]), r);
  for (let i = 0; i < 14; i++) { await x.go(25 * 60 * MIN); if (i % 6 === 0) await tia.signIn('join'); if (!i) await T.make(); await T.okta.assign(who(`day${i}@tell.example`)); } await tia.signIn('join'); r = (await notes()).length; ok('ten notes of the staff list are kept, so the server\'s others keep their place', r === 10, r);
}

/* ------------------------------------------------ the email to the primary ------------------------------------------------ */
async function mails(org, D, x) {
  const T = await x.team(D, 'pam@post.example'), pam = T.admin, LEFT = 'Someone needs removing from your team on Vdex', TOKEN = 'Okta can no longer reach Vdex'; let r, from = org.mail.length;
  const got = () => { const l = org.mail.slice(from).filter(m => /@post\.example$/.test(m.to) && [LEFT, TOKEN].includes(m.subject)); from = org.mail.length; return l; }, step = async ms => { await x.go(ms); await org.alarm({ team: T.tid }); await org.alarm({ team: T.tid }); await org.settle(); await nap(80); return got(); }, subjects = l => l.map(m => m.to + ' ' + m.subject);
  const al = await T.member('al@post.example'), bo = await T.member('bo@post.example'), cy = await T.member('cy@post.example'), off = async p => { const w = await T.okta.assign(who(p.email)); await T.okta.unassign(w.id); return w.id; }; await T.promote(cy.mid); await cy.sync();
  await off(pam); r = [await step(2 * 60 * MIN), await step(DAY)]; ok('the primary admin is not told by email that their own provider has let them go', !r.flat().length, r); await pam.signIn('join');
  await off(al); r = [await step(50 * MIN)]; await off(bo); r.push(await step(12 * MIN)); ok('someone locked out whom no admin has dealt with for an hour: one email, to the primary admin alone, about all of them', !r[0].length && J(subjects(r[1])) === J([pam.email + ' ' + LEFT]) && /^2 people have left, Okta says, and Vdex has locked them out\./.test(r[1][0].text) && !/NOT locked out/.test(r[1][0].text) && /update Vdex first/.test(r[1][0].text), r);
  await off(cy); r = [await step(60 * MIN), await step(23 * 60 * MIN)]; const m = r[1][0] || {}; ok('…again a day later; whoever is not locked out comes first, on their own, and it names nobody', !r[0].length && r[1].length === 1 && /^1 person is NOT locked out and needs you: Okta says they have left\.\n\n2 people have left/.test(m.text) && !/@|\bal\b|Family|Given/.test(m.text + m.html), r);
  await pam.signIn('join'); r = [await step(DAY + MIN), await step(DAY + MIN), await step(5 * DAY)].map(l => l.length); ok('…three in all', J(r) === J([1, 0, 0]), r);
  await pam.signIn('join'); await T.back(al); await T.back(bo); await T.hide({ mid: cy.mid }); await off(al); r = [(await step(30 * MIN)).length]; await T.back(al); r.push((await step(DAY)).length); await off(al); r.push((await step(61 * MIN)).length); ok('all dealt with, the next is a first one again: an hour is left for it, and nothing goes if it is dealt with in that hour; an admin who has been looked at is not counted', J(r) === J([0, 0, 1]), r);
  // It waited to be sent, and is no longer so.
  await pam.signIn('join'); await T.back(al); await off(al); org.mailStatus = 500; await step(61 * MIN); await T.back(al); org.mailStatus = 200; r = await step(21 * MIN); ok('one that waited, with nobody left to deal with as its turn comes, is not sent', !r.length, r);
  // The day's emails are used up: the one that waits for tomorrow is not joined by tomorrow's.
  await pam.signIn('join'); await off(al); await org.set({ vars: { ...S.VARS, ORG_EMAILS_PER_DAY: '1' } }); r = [(await step(61 * MIN)).length, (await step(DAY - 30 * MIN)).length, (await step(60 * MIN)).length]; await org.set({ vars: { ...S.VARS, ORG_DIGESTS_PER_DAY: '1000' } }); r.push((await step(DAY)).length); ok('one that waits as the day\'s emails are used up is not joined by the next day\'s', J(r) === J([0, 0, 0, 1]), r); await pam.signIn('join'); await T.back(al);
  // Invited while switched off.
  await pam.sync(); await off({ email: 'late@post.example' }); r = [await step(61 * MIN)]; await pam.signIn('join'); await pam.sync(); await T.asked('late@post.example'); r.push(await step(61 * MIN)); ok('someone invited whom the provider has gone counts, as one who is not locked out', !r[0].length && r[1].length === 1 && /^1 person is NOT/.test(r[1][0].text), r);
  await T.hide({ mid: Object.keys(pam.state.members).find(k => pam.state.members[k].state === 'invited') });
  // The token's maker is an admin no more.
  await pam.signIn('join'); await cy.signIn('join'); await pam.sync(); await cy.sync(); await T.make({ by: cy }); await pam.sync(); await T.gone(cy, 'remove'); r = [await step(MIN), await step(DAY)]; const note = (await T.pull(pam)).body.notes.filter(n => n.what === 'token'), act = (await pam.api('GET', '/t/' + T.tid + '/activity')).body.entries.map(e => e.ev).find(e => e && e.w === 'off');
  ok('the token stopped with the admin who made it: one email to the primary admin, a note, and a line of the activity log that names no admin', J(subjects(r[0])) === J([pam.email + ' ' + TOKEN]) && /remove them yourself/.test(r[0][0].text) && !r[1].length && note.length === 1 && J(act) === J({ k: 'scim', w: 'off' }), [r, note, act]);
  await pam.signIn('join'); await pam.sync(); await T.promote(bo.mid); await bo.signIn('join'); await bo.sync(); T.was = 0; r = [(await T.make({ by: bo })).r.status]; await pam.sync(); await T.gone(bo, 'remove'); T.was = 0; r.push((await T.make()).r.status, (await step(MIN)).length); ok('…and none where there is a new one by then', J(r) === J([200, 200, 0]), r);
}
