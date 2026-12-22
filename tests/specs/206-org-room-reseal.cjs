// Vdex for Organisations, a booking's chat for freelancers and guests: what the admin's device does in the background
// (B2, the owner's decision of 10 December; design §13.7). Every message written in a shared booking's room with the
// Bookings key is in the end sealed again under the room's own key, an edit at an old number and one that could not be
// opened yet included; an empty chat costs no request; a device that has not said what it reads yet takes nobody's chat
// away; a share taken away once it carried a room's key always leads to a new Bookings key. Through the real routes of
// the real Worker in workerd, with js/org/shares.js as the admin's device runs it (its engine kept small here).
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, sharesAllEvery: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;
const rid22 = () => require('crypto').randomBytes(16).toString('base64url').slice(0, 22);

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const S = await import(path.join(ROOT, 'js/org/shares.js'));
    const { keys, envelope, proto, log } = org.K;
    await org.trialClear('ada.rs@example.com');
    const ada = await org.person('ada.rs@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const join = async (email, pages, more = {}) => {
      const prep = await ada.api('POST', T + '/invite/prepare', { email }), mid = 'm_' + rid22().slice(0, 16);
      const inv = await ada.post('invite', { mid, ah: prep.body.ah, pages: [...pages], exp: org.now() + 14 * DAY, ...more }); if (inv.status !== 200) throw new Error('invite ' + J(inv));
      const p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p;
    };
    const bea = await join('bea.rs@example.com', ['bookings']), fred = await join('fred.rs@example.com', [], { role: 'freelancer' });
    for (const p of [ada, bea, fred]) await p.sync();

    // ---- the admin's device as shares.js sees it: its records, its rooms (from its pulls), what each device says it reads
    const meta = new Map(), calls = [];
    const x = {
      tid: ada.tid, me: ada.dev, gone: false, local: new Map(), rows: new Map(), ridKey: new Map(), arch: new Set(), chats: new Map(), devs: new Map(),
      get state() { return ada.state; }, get ring() { return ada.ring; }, get head() { return { n: ada.state.n }; },
      db: { get: async (s, k) => meta.get(k), put: async (s, k, v) => { meta.set(k, JSON.parse(JSON.stringify(v))); }, del: async (s, k) => { meta.delete(k); }, all: async s => (s === 'log' ? ada.entries.map(e => ({ value: { e } })) : []) },
      sync: { stateAt: n => log.stateAt(ada.entries, n) },
      out: { async rekey(s) { const q = await ada.rotate(s); if (q.status !== 200) { const e = new Error('rekey'); e.code = (q.body && q.body.error) || 'server'; throw e; } } },
      async req(name, o = {}) {
        const qs = new URLSearchParams(Object.entries(o.query || {}).map(([k, v]) => [k, String(v)])).toString();
        const p = proto.ROUTES[name].replace(/:([a-z]+)/g, (m, k) => (k === 't' ? ada.tid : encodeURIComponent(o.params[k]))) + (qs ? '?' + qs : '');
        calls.push(name); const q = await ada.api(o.body ? 'POST' : 'GET', p, o.body);
        if (q.status !== 200) { const e = new Error(name + ' ' + q.status); e.code = q.body && q.body.error; e.body = q.body; throw e; }
        return q.body;
      },
    };
    const said = (p, reads) => x.devs.set(p.did, { reads });
    said(ada, proto.ROOM_READS); said(bea, proto.ROOM_READS);
    const pullRooms = async () => { await ada.sync(); for (const rm of ada.last.rooms || []) { const c = x.chats.get(rm.room) || {}; x.chats.set(rm.room, { ...c, seq: rm.seq, hi: rm.seq, ...(rm.v !== undefined ? { v: rm.v } : {}) }); } };
    const book = async (id, body) => { const k = await keys.blindOf(ada.ring.bookings.blind, 'booking:' + id); x.ridKey.set('booking:' + id, k); x.local.set('booking:' + id, { body: { id, ...body } }); await ada.push('booking:' + id, { id, ...body }); return 'b.' + k; };
    x.local.set('team:main', { body: { name: 'Reseal team' } });
    x.local.set('crew:c1', { body: { id: 'c1', name: 'Fred Free', role: 'Gaffer' } });
    x.local.set('dir:' + fred.mid, { body: { name: 'Fred', crew: 'c1' } });
    x.local.set('dir:' + bea.mid, { body: { name: 'Bea' } });
    const R1 = await book('b1', { title: 'TEAM-SECRET one', date: '2027-03-01', crew: ['c1'] });
    const R2 = await book('b2', { title: 'TEAM-SECRET two', date: '2027-03-02', crew: ['c1'] });
    const room = async R => (await ada.api('GET', T + '/room/' + R)).body.msgs || [];

    // ---- 1. an empty shared chat costs no request (the admin's reconcile runs once a minute)
    await pullRooms(); calls.length = 0;
    r = await S.reconcile(x);
    ok('shared bookings whose chats are empty: the shares are put, and no room is asked for', r.put === 2 && !calls.includes('room'), J({ r, calls }));
    calls.length = 0; await S.reconcile(x); await S.reconcile(x);
    ok('…nor on the runs after (an empty chat is not asked for once a minute)', !calls.includes('room'), J(calls));
    const first = await bea.say(R1, 'TEAM-SECRET first in b1');
    await pullRooms(); calls.length = 0; await S.reconcile(x);
    ok('once a message is there, the room is asked for and what was sealed with the Bookings key is sealed under the room\'s', calls.filter(c => c === 'room').length >= 1 && (await room(R1)).every(m => m.f & 2), J({ calls, msgs: (await room(R1)).map(m => m.f) }));
    const keyedAll = async R => (await room(R)).every(m => m.f & 2);
    const flags = async R => J((await room(R)).map(m => [m.seq, m.ver, m.f]));

    // ---- 2. an edit keeps its number: one sealed with the Bookings key at an old number is sealed again too
    // (from a member's device that had not yet seen the last device record, or an outbox retry of bytes made before)
    r = await bea.say(R1, 'TEAM-SECRET first, edited', { id: first.id, ver: 2, after: first.after, edited: { by: bea.mid, at: org.now() } });
    ok('(a member\'s device edits the first message, sealed with the Bookings key, at its old number)', r.status === 200 && r.msg.f === 0 && r.body.seq === first.body.seq, J(r.body));
    await pullRooms(); await S.reconcile(x);
    ok('an edit at an old number sealed with the Bookings key is sealed again under the room\'s key', await keyedAll(R1), await flags(R1));

    // ---- 3. one the admin's device cannot open yet (its log is behind the writer's: `ahead`) is tried again later
    const second = await bea.say(R1, 'TEAM-SECRET second in b1');
    const stateAt = x.sync.stateAt; x.sync.stateAt = () => null;               // (as a device whose log has not come yet)
    await pullRooms(); await S.reconcile(x); x.sync.stateAt = stateAt;
    ok('(a message the admin\'s device cannot open yet stays as it is)', !(await keyedAll(R1)), await flags(R1));
    await pullRooms(); await S.reconcile(x);
    ok('…and is sealed again under the room\'s key on a later run, once it opens', await keyedAll(R1), await flags(R1));

    // ---- 4. one its writer changed between the admin's fetch and its reseal (the server skips it) is sealed again later
    const third = await bea.say(R1, 'TEAM-SECRET third in b1'); let edited = null;
    const req = x.req; x.req = async (name, o) => { if (name === 'reseal' && !edited) edited = await bea.say(R1, 'TEAM-SECRET third, edited meanwhile', { id: third.id, ver: 2, after: third.after, edited: { by: bea.mid, at: org.now() } }); return req(name, o); };
    await pullRooms(); await S.reconcile(x); x.req = req;
    ok('(its writer edits it while the admin\'s device seals it again: the server skips that one)', edited && edited.status === 200 && !(await keyedAll(R1)), await flags(R1));
    await pullRooms(); await S.reconcile(x);
    ok('…and the edited version is sealed again under the room\'s key on the next run', await keyedAll(R1), await flags(R1));
    const opened = await Promise.all((await room(R1)).map(m => envelope.openMessage({ room: R1, ...m }, { ...fred.ctx(), roomKey: (rm, e) => envelope.roomKeyOf(ada.ring.bookings.keys[e], rm) })));
    ok('…each opening with the room\'s key alone, as its writer wrote it', opened.map(o => o.text).sort().join('|') === 'TEAM-SECRET first, edited|TEAM-SECRET second in b1|TEAM-SECRET third, edited meanwhile', J(opened.map(o => o.text)));
    calls.length = 0; await pullRooms(); await S.reconcile(x); await S.reconcile(x);
    ok('once everything there is sealed under the room\'s key and nothing changed, the room is not asked for again', calls.filter(c => c === 'room').length <= 1, J({ calls, meta: meta.get('rk:' + R1), c: x.chats.get(R1) }));
    r = await ada.api('GET', T + '/room/' + R1 + '?unkeyed=1&after=0');
    ok('the server lists an admin\'s device only the messages not yet sealed with the room\'s key, and names who wrote after the number it gives', r.status === 200 && r.body.msgs.length === 0 && r.body.seq === 3 && r.body.who.join() === bea.mid && Number.isSafeInteger(r.body.v), J(r.body));
    r = await bea.api('GET', T + '/room/' + R1 + '?unkeyed=1');
    ok('…and to no one else (a member: forbidden)', r.status === 403 && r.body.error === 'forbidden', J(r));
    r = await ada.api('GET', T + '/room/g?unkeyed=1');
    ok('…and only of a booking\'s room (forbidden for the team\'s chat)', r.status === 403 || r.status === 404, J(r));

    // ---- 5. a device that has not said what it reads yet (a member's new device) takes nobody's chat away
    const fs = require('fs'), spaceJs = fs.readFileSync(path.join(ROOT, 'js/org/space.js'), 'utf8');
    ok('a new device\'s first record already says it reads booking rooms\' own keys (settle: ROOM_READS)', /put\('dev:' \+ x\.me\.did, \{ label: '', kind, reads: (ROOM_READS|GEAR_READS|PLAN_READS|VALUE_READS|BUDGET_READS|ADMINS_READS),/.test(spaceJs), (/put\('dev:' \+ x\.me\.did, \{[^}]*\}/.exec(spaceJs) || [''])[0]);
    const inR1 = async () => (await fred.api('GET', T + '/room/' + R1)).status;
    ok('(the freelancer is in the chat of the booking shared with them)', (await inR1()) === 200);
    x.devs.delete(bea.did);                                                     // (as if bea's newest device had written no record yet)
    r = await S.reconcile(x);
    ok('while a device has not said what it reads, the shares that carry a chat are not put again without it', r.put === 0, J(r));
    ok('…and the freelancer stays in the chat', (await inR1()) === 200);
    const during = await bea.say(R1, 'TEAM-SECRET while not every device had said');
    await pullRooms(); await S.reconcile(x);
    ok('…where what is written meanwhile with the Bookings key is left as it is (a device that may be older reads it)', !(await keyedAll(R1)), await flags(R1));
    said(bea, proto.ROOM_READS); await pullRooms(); await S.reconcile(x);
    ok('…and sealed again under the room\'s key once every device has said it reads them', await keyedAll(R1), await flags(R1));
    // the server keeps a share's room when a put names none (an admin's device on an older Vdex puts shares without it)
    const bid1 = 'b1', fdevs = Object.fromEntries(Object.entries(ada.state.members[fred.mid].devices).map(([d, v]) => [d, v.dh]));
    const plain = await S.seal({ tid: ada.tid, me: ada.dev, mid: fred.mid, devices: fdevs, content: { kind: 'booking', id: bid1, title: 'TEAM-SECRET one (put by an older Vdex)' }, blind: ada.ring.bookings.blind, bid: bid1, at: org.now() });
    r = await ada.api('POST', T + '/shares', { put: [plain] });
    ok('(a share put again without naming its room, as an older Vdex does)', r.status === 200 && r.body.taken === 1, J(r.body));
    ok('…keeps its room on the server: the freelancer stays in the chat', (await inR1()) === 200);
    x.shareHave = null; await S.reconcile(x);

    // ---- 6. a share taken away once it carried a room's key always leads to a new Bookings key, ready or not
    await bea.say(R2, 'TEAM-SECRET in b2'); await pullRooms(); await S.reconcile(x);
    ok('(the freelancer is in b2\'s chat too)', (await fred.api('GET', T + '/room/' + R2)).status === 200);
    const e0 = ada.state.scopes.bookings.e;
    x.devs.delete(bea.did);                                                     // (a device has not said what it reads)
    x.local.set('booking:b2', { body: { ...x.local.get('booking:b2').body, crew: [] } });   // (fred taken off b2's crew)
    await pullRooms(); r = await S.reconcile(x);
    ok('a share that carried a room\'s key, taken away while a device has not said what it reads, changes the Bookings key at once', r.del === 1 && ada.state.scopes.bookings.e > e0, J({ r, e0, e: ada.state.scopes.bookings.e }));
    said(bea, proto.ROOM_READS); await pullRooms(); await S.reconcile(x);
    ok('…(and once every device has said it, nothing more is owed)', ada.state.scopes.bookings.e === e0 + 1, J({ e0, e: ada.state.scopes.bookings.e }));
    r = await fred.api('GET', T + '/room/' + R2);
    ok('…and the server lets the freelancer into that chat no more', r.status === 404, J(r));

    // ---- 7. a change of a freelancer's or guest's role owes a new Bookings key only when it takes something away
    const gus = await join('gus.rs@example.com', [], { role: 'guest', until: org.now() + 10 * DAY });
    await pullRooms(); await S.reconcile(x);
    const keyAfter = async (body, label) => { const was = ada.state.scopes.bookings.e, q = await ada.post('pages', body); if (q.status !== 200) throw new Error(label + ' ' + J(q)); await pullRooms(); await S.reconcile(x); return ada.state.scopes.bookings.e - was; };
    r = await keyAfter({ mid: gus.mid, role: 'guest', pages: [], until: org.now() + 40 * DAY }, 'extend');
    ok('a guest\'s end moved later (Extend 45 days) owes no new Bookings key', r === 0, r);
    r = await keyAfter({ mid: gus.mid, role: 'guest', pages: ['gear'], until: ada.state.members[gus.mid].until }, 'more');
    ok('…nor a page more for a guest', r === 0, r);
    r = await keyAfter({ mid: fred.mid, role: 'freelancer', pages: [], chat: true }, 'chat');
    ok('…nor the team\'s chat given to a freelancer', r === 0, r);
    r = await keyAfter({ mid: gus.mid, role: 'guest', pages: ['gear'], until: org.now() + 5 * DAY }, 'earlier');
    ok('a guest\'s end moved earlier changes the Bookings key', r === 1, r);
    r = await keyAfter({ mid: gus.mid, role: 'guest', pages: [], until: ada.state.members[gus.mid].until }, 'page lost');
    ok('…and so does a page taken away from a guest', r === 1, r);
    r = await keyAfter({ mid: fred.mid, role: 'freelancer', pages: [] }, 'chat lost');
    ok('…and the team\'s chat taken away from a freelancer', r === 1, r);
    r = await keyAfter({ mid: gus.mid, role: 'freelancer', pages: [] }, 'role');
    ok('…and a change of role', r === 1, r);
    void during; void second;
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (org) await org.stop(); }
})();
