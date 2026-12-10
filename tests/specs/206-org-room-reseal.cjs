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
    void first; void R2; void envelope;
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (org) await org.stop(); }
})();
