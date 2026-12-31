// Vdex for Organisations: how much a device works for what it holds and is sent (docs/organisations-design.md §5.7, §8).
// Counted, never timed: signature checks, decryptions and write transactions. A team made in the page (its log, its
// records and its chat really signed and sealed), opened by the real modules; where a server is needed, the page
// answers in its place with exactly what each case says.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const J = v => String(JSON.stringify(v)).slice(0, 900);
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? ' — ' + (typeof extra === 'string' ? extra : J(extra)) : ''));
const ENTRIES = 660, RECS = 700, MSGS = 330;

const counters = () => {
  const N = window.N = { verify: 0, open: 0, writes: 0 }, S = SubtleCrypto.prototype, I = IDBDatabase.prototype;
  window.zero = () => { N.verify = N.open = N.writes = 0; }; window.count = () => ({ ...N });
  const { verify, decrypt } = S, { transaction } = I;
  S.verify = function (...a) { N.verify++; return verify.apply(this, a); };
  S.decrypt = function (...a) { N.open++; return decrypt.apply(this, a); };
  I.transaction = function (s, m, ...a) { if (m === 'readwrite') N.writes++; return transaction.call(this, s, m, ...a); };
};
const tools = async () => {
  const O = window.O = { heard: [] };
  for (const m of ['api', 'idb', 'keys', 'log', 'envelope', 'proto', 'space', 'sync', 'outbox', 'live']) O[m] = await import('./js/org/' + m + '.js');
  O.open = async tid => { localStorage.setItem('logi-space', JSON.stringify({ v: 1, tid })); const t = O.team = await O.space.resume(); O.live.close(); for (const e of ['change', 'refused', 'alert', 'sync']) t.on(e, d => O.heard.push([e, d])); await t._.run(() => {}); return t; };
  O.wait = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 30)); } };
  O.frame = m => O.team._.run(() => O.team._.sync.frame({ t: 'msg', ...m }));
};
// The team: its admin (this device) and four members, a log of ENTRIES, RECS records each naming a log entry of its own,
// and a chat of MSGS messages.
const seed = async ([L, R, C]) => {
  const { keys: K, log, envelope: E, proto: P } = O; let at = Date.now() - 400 * 864e5;
  const rid = p => p + K.b64u.enc(crypto.getRandomValues(new Uint8Array(p === 'm_' ? 12 : 16)));
  const mk = async () => { const d = await K.newDevice(); return { ...d, me: await K.openDevice(d.jwk, d.pub) }; };
  const rec = await K.newRecovery(), ring = {}, kcs = {};
  for (const s of P.SCOPES) { const k = K.newScope(); ring[s] = { blind: k.blind, keys: { 1: k.key } }; kcs[s] = await K.kcOf(k.key, k.blind); }
  const admin = await mk(), amid = rid('m_');
  const g = await log.genesis({ me: admin.me, admin: { mid: amid, ah: rid('') }, recovery: { ...rec.pub, kc: rec.kc }, kcs, terms: P.ORG_TERMS_VERSION, at });
  let st = await log.reduce(null, g.entry); const entries = [g.entry], states = [st];
  const add = async (op, body) => { at += 6e5; const e = await log.append(st, admin.me, op, body, at); st = await log.reduce(st, e); entries.push(e); states.push(st); };
  const mem = [{ mid: amid, d: admin }];
  for (let i = 1; i < 5; i++) {
    const mid = rid('m_'), d = await mk(); await add('invite', { mid, ah: rid(''), pages: ['bookings', 'gear', 'crew'], exp: at + 7 * 864e5 });
    await add('admit', { mid, device: { did: d.did, sign: d.pub.sign, dh: d.pub.dh }, via: 'auto', req: await log.joinRequest(d.me, { tid: g.tid, mid, terms: P.ORG_TERMS_VERSION, at }) }); mem.push({ mid, d });
  }
  const from = entries.length - 1; while (entries.length < L) await add('settings', { admit: 'auto' });
  const X = window.SEED = { tid: g.tid, dev: { did: admin.did, pub: admin.pub, jwk: admin.jwk }, mid: amid, entries, states, st, ring, mem, recs: [], hns: {}, msgs: [] };
  O.rec = (i, w, n, ver = 1, pv = '', name = 'Camera ' + i) => { const s = X.states[n]; return E.sealRecord({ tid: X.tid, me: w.d.me, head: { n: s.n, h: s.head }, ring, rid: 'gear:id' + i, ver, pv, body: { id: 'id' + i, name, category: 'Camera', serial: 'SN' + i, updatedAt: s.at }, at: s.at }); };
  for (let i = 0; i < R; i++) { const n = from + (i % (L - from)), r = await O.rec(i, mem[i % 5], n); X.recs.push(r); X.hns[r.k] = n; }
  // say(seq, …) → a message as the server would hold it, signed by one of the members.
  O.say = async (seq, w, over = {}) => { const id = over.id || rid(''), m = await E.sealMessage({ tid: X.tid, me: w.d.me, head: { n: st.n, h: st.head }, ring, room: 'g', id, ver: 1, after: [0, '', ''], mid: w.mid, text: 'Message ' + seq, at: at + seq * 1000, ...over }); return { ...m, seq, mid: w.mid, at: at + seq * 1000 }; };
  let prev = [0, '', '']; O.afters = [];
  for (let i = 1; i <= C; i++) { const w = mem[1 + (i % 4)], m = await O.say(i, w, { after: prev }); X.msgs.push(m); O.afters[i] = prev; prev = [i, m.id, w.mid]; }
  const text = r => ({ blind: K.b64u.enc(r.blind), keys: Object.fromEntries(Object.entries(r.keys).map(([e, k]) => [e, K.b64u.enc(k)])) });
  X.told = JSON.stringify({ tid: X.tid, recs: X.recs, msgs: X.msgs, head: { n: st.n, h: st.head } });   // (what the pages below are given of it)
  // The cache of a device that holds all of it (or, records: false, all but the records).
  O.plant = async ({ records = true } = {}) => {
    const db = await O.idb.open();
    for (const s of ['recs', 'msgs', 'out', 'meta']) for (const { key } of await db.all(s, { keys: true })) if (!(s === 'meta' && key === 'standin')) await db.del(s, key);
    await db.tx(['log'], t => { X.entries.forEach((e, n) => t.put('log', n, n % 32 === 0 ? { e, s: X.states[n] } : { e })); });
    await db.tx(['meta'], t => { t.put('meta', 'device', X.dev); t.put('meta', 'state', st); t.put('meta', 'head', { n: st.n, h: st.head }); t.put('meta', 'ring', Object.fromEntries(Object.entries(ring).map(([s, r]) => [s, text(r)]))); t.put('meta', 'settings', { mid: amid }); });
    if (records) await db.tx(['recs'], t => { for (const r of X.recs) t.put('recs', r.k, { s: r.s, rid: '', ver: 1, e: r.e, f: r.f, hn: X.hns[r.k], ct: r.ct, ok: true }); });
  };
};

(async () => {
  const browser = await chromium.launch(), errors = []; let home = null, told = null;
  try {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-lock-setup', 'skip'); } catch (e) { /* no storage */ } });
    await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(counters);
    await ctx.route(u => u.pathname.startsWith('/org/'), r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }));   // nothing here has a server: what is asked of one is answered in the page
    const open = async () => { await home?.evaluate(() => localStorage.removeItem('logi-space')); const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(URL0); await p.waitForSelector('#rolodex .drum-btn'); await p.evaluate(tools); if (told) await p.evaluate(s => { window.TOLD = JSON.parse(s); }, told); return p; };
    home = await open(); await home.evaluate(seed, [ENTRIES, RECS, MSGS]); told = await home.evaluate(() => SEED.told); const tid = JSON.parse(told).tid;

    /* ---- opening a team with a long history ---- */
    await home.evaluate(() => O.plant());
    {
      const p = await open();
      const r = await p.evaluate(async tid => { zero(); const t = await O.open(tid); return { ...count(), gear: t.db.gear.length, states: t._.states.size }; }, tid);
      ok(`a team of ${ENTRIES} log entries opens with ${RECS} records that each name another of them: every record is shown`, r.gear === RECS, r);
      ok('…and every log entry is checked at most once for all of them, and every record once', r.verify >= RECS && r.verify <= ENTRIES + RECS + 40, r);
      ok('…with no more than 64 states of the log held at a time, and the one in work', r.states <= 65, r);
      const s = await p.evaluate(async () => { const x = O.team._, at = []; for (const n of [650, 3, 400, 3, 659, 31, 32, 33]) { const st = await x.sync.stateAt(n); at.push(st && st.n === n); } const many = await Promise.all([5, 500, 77, 5, 300, 1].map(n => x.sync.stateAt(n))); return { at, many: many.map(st => st && st.n), over: await x.sync.stateAt(x.head.n + 1), head: x.states.has(x.head.n), size: x.states.size }; });
      ok('the state at any entry is still the one of that entry, asked one by one or together, and none above the head', s.at.every(Boolean) && s.many.join() === '5,500,77,5,300,1' && s.over === null && s.head && s.size <= 65, s);
      await p.close();
    }
    /* ---- a second tab ---- */
    await home.evaluate(() => O.plant());
    {
      const a = await open(), b = await open();
      const lead = [await a.evaluate(async t => (await O.open(t))._.leader, tid), await b.evaluate(async t => (await O.open(t))._.leader, tid)];
      for (let i = 0; i < 20; i++) await a.evaluate(i => O.frame(TOLD.msgs[i]), i);
      // Once the following tab has read what the leader said of its messages, and nothing more of it waits.
      const settled = async seq => b.evaluate(async seq => { const x = O.team._; const got = await O.wait(() => ((x.chats.get('g') || {}).hi || 0) >= seq && !x.toRead); await x.run(() => {}); return got; }, seq);
      await settled(20); await new Promise(r => setTimeout(r, 500)); await b.evaluate(() => O.team._.run(() => {}));
      await b.evaluate(() => zero());
      for (let i = 20; i < 25; i++) { await a.evaluate(i => O.frame(TOLD.msgs[i]), i); await settled(i + 1); }
      let r = await b.evaluate(() => ({ ...count(), hi: O.team._.chats.get('g').hi, gear: O.team.db.gear.length }));
      ok('five chat messages come to the first tab: the second, with the chat shut, opens nothing of the team again', lead.join() === 'true,false' && r.verify === 0 && r.hi === 25 && r.gear === RECS, [lead, r]);
      const seen = async () => b.evaluate(async () => { const m = await O.sync.room(O.team, 'g'); return m.map(x => x.text); });
      const first = await seen(); await b.evaluate(() => zero());
      for (let i = 25; i < 30; i++) { await a.evaluate(i => O.frame(TOLD.msgs[i]), i); await settled(i + 1); await seen(); }
      r = await b.evaluate(() => count()); const now = await seen();
      ok('…with the chat open there, one signature is checked for each new message', first.length === 25 && now.length === 30 && now[29] === 'Message 30' && r.verify === 5, [first.length, now.length, r]);
      // A message changed: the same number, another version. It is opened again, and only it.
      await b.evaluate(() => zero());
      const edit = await home.evaluate(() => O.say(10, SEED.mem[1 + (10 % 4)], { id: SEED.msgs[9].id, ver: 2, after: O.afters[10], text: 'Message 10, changed', edited: { by: SEED.mem[1 + (10 % 4)].mid, at: Date.now() } }));
      await a.evaluate(m => O.frame(m), edit);
      const changed = await b.evaluate(async () => O.wait(async () => { const m = (await O.sync.room(O.team, 'g')).find(x => x.seq === 10); return m && m.text === 'Message 10, changed' && m.ver === 2; }));
      r = await b.evaluate(() => count());
      ok('…and one for a message that was changed, which the second tab then shows as changed', changed === true && r.verify === 1, [changed, r]);
      // One record changed by another member: one check in the second tab, and it shows.
      const rec = await home.evaluate(async () => { const s = SEED.recs[7]; return { ...(await O.rec(7, SEED.mem[1], SEED.st.n, 2, await O.envelope.pvOf(s.ct), 'Camera 7, renamed')) }; });
      await b.evaluate(() => zero());
      await a.evaluate(async rec => { O.team._.req = async name => { if (name !== 'sync') throw new Error('no ' + name); return { log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs: [rec], more: false, cursor: '1', rooms: [] }; }; await O.sync.pull(O.team, { why: 't' }); }, rec);
      const renamed = await b.evaluate(async () => { const got = await O.wait(() => O.team.db.gear.some(g => g.id === 'id7' && g.name === 'Camera 7, renamed')); await O.team._.run(() => {}); return got; });
      r = await b.evaluate(() => count());
      ok('one changed record costs the second tab one check, and it shows there', renamed === true && r.verify === 1, [renamed, r]);
      // Words that come while the tab is busy are met by one read, and each is still passed on.
      r = await b.evaluate(async () => { const x = O.team._; let go; const held = x.run(() => new Promise(res => { go = res; })); O.heard.length = 0; const all = x.db.all; let reads = 0; x.db.all = (s, o) => { if (s === 'recs') reads++; return all(s, o); }; O.goOn = async () => { go(); await held; await x.run(() => {}); await O.wait(() => O.heard.filter(h => h[0] === 'change').length >= 4, 5000); x.db.all = all; return { reads, words: O.heard.filter(h => h[0] === 'change').map(h => [h[1].rids.length, h[1].rooms.length, !!h[1].log]) }; }; return true; });
      await a.evaluate(() => { const x = O.team._; x.tell({ t: 'in', rooms: ['g'] }); x.tell({ t: 'in', recs: ['gear:id1'] }); x.tell({ t: 'in', log: true }); x.tell({ t: 'in', rooms: ['g'] }); });
      await new Promise(res => setTimeout(res, 400));
      r = await b.evaluate(() => O.goOn());
      ok('four words from the first tab while the second is busy are met by one read of the records, and each is passed on', r.reads === 1 && JSON.stringify(r.words) === '[[0,1,false],[1,0,false],[0,0,true],[0,1,false]]', r);
      // What the first tab took in or let go of without a word of it is met at the next word, a chat message's too.
      const next = [await home.evaluate(async () => O.rec(8, SEED.mem[1], SEED.st.n, 2, await O.envelope.pvOf(SEED.recs[8].ct), 'Camera 8, renamed'))];
      await b.evaluate(() => O.team._.run(() => {}));
      await a.evaluate(async recs => { let n = 0; O.team._.req = async name => { if (name !== 'sync' || n++) throw new O.api.ApiError('offline'); return { log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs, more: true, cursor: '2', rooms: [] }; }; await O.sync.pull(O.team, { why: 't' }).catch(() => {}); }, next);
      const named = async (id, name) => b.evaluate(async ([id, name]) => { const got = await O.wait(() => O.team.db.gear.some(g => g.id === id && g.name === name), 4000); await O.team._.run(() => {}); return got; }, [id, name]);
      await a.evaluate(() => O.frame(TOLD.msgs[30])); r = [await named('id8', 'Camera 8, renamed')];
      await a.evaluate(async () => { const x = O.team._; O.space.show(true); (await import('./js/store.js')).upsert('gear', { ...O.team.db.gear.find(g => g.id === 'id9'), name: 'Not wanted' }); await x.run(() => {}); x.items.get(x.byRid.get('gear:id9')).error = 'shape'; });
      r.push(await named('id9', 'Not wanted'));
      await a.evaluate(async () => { await O.team.discard(O.team.notSaved()[0].id); await O.frame(TOLD.msgs[31]); }); r.push(await named('id9', 'Camera 9'));
      ok('a record from a pull that broke off, and an edit thrown away, reach the second tab with the next chat message', r.every(Boolean), r);
      // A read of the cache that failed half-way: the next word, of a chat message only, makes the tab whole again.
      r = await b.evaluate(async () => { const x = O.team._, all = x.db.all; let failed = false; x.db.all = (s, o) => { if (s === 'recs' && !failed) { failed = true; return Promise.reject(new O.api.ApiError('offline')); } return all(s, o); }; window.unbreak = () => { x.db.all = all; return failed; }; return true; });
      await a.evaluate(() => O.team._.tell({ t: 'in', recs: ['gear:id1'] })); await b.evaluate(async () => { await O.wait(() => O.team._.rows.size === 0, 4000); await O.team._.run(() => {}); });
      await a.evaluate(() => O.frame(TOLD.msgs[32])); await settled(33);
      r = await b.evaluate(() => ({ failed: unbreak(), gear: O.team.db.gear.length }));
      ok('…and a read of the cache that failed half-way leaves nothing missing after the next one', r.failed && r.gear === RECS, r);
      // The team's blind keys put right: nothing opened before stands.
      await b.evaluate(() => zero());
      await b.evaluate(async () => { const x = O.team._; x.ring = { ...x.ring, gear: { ...x.ring.gear, blind: x.ring.gear.blind.map(v => v ^ 1) } }; });
      await a.evaluate(() => O.team._.tell({ t: 'in', rooms: ['g'] }));
      r = await b.evaluate(async () => { await O.wait(() => N.verify >= 700); await O.team._.run(() => {}); return { ...count(), gear: O.team.db.gear.length }; });
      ok('…but where a scope\'s blind key is not the one this tab knew, every record is opened afresh', r.verify >= RECS && r.gear === RECS, r);
      await a.close(); await b.close();
    }
    /* ---- taking records in ---- */
    await home.evaluate(() => O.plant({ records: false }));
    {
      const p = await open(); await p.evaluate(tid => O.open(tid), tid);
      // The server: its records in pages of 200. While the second page is taken in, the person changes something.
      const r = await p.evaluate(async () => {
        const t = O.team, x = t._, R = TOLD.recs, at = []; let pages = 0, all = false;
        const store = await import('./js/store.js'); O.space.show(true);
        x.req = async (name, o = {}) => { if (name !== 'sync') throw new O.api.ApiError('offline'); pages++; const from = Number(o.query.since) || 0, recs = R.slice(from, from + 200), to = from + recs.length;
          at.push({ from, cursor: ((await x.db.get('meta', 'cursor')) || {}).c || '', held: (await x.db.all('recs', { keys: true })).length });
          if (all && pages === 2) setTimeout(() => { store.upsert('gear', { id: 'mine', name: 'Added meanwhile', category: 'Camera', qty: 1 }); store.upsert('gear', { ...t.db.gear.find(g => g.id === 'id3'), name: 'Changed meanwhile' }); }, 0);
          return { log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs, more: all && to < R.length, cursor: String(to), rooms: [] }; };
        await O.sync.pull(t, { why: 't' }); all = true; pages = 0; at.length = 0;   // (the first page, so there is something to change)
        zero(); await O.sync.pull(t, { why: 't' }); const n = { ...count(), pages };
        await O.wait(() => !x.out.busy());
        const disk = (await x.db.all('recs')).map(r => r.value);
        return { n, at, gear: t.db.gear.length, disk: disk.length, sealed: disk.filter(d => d.ver === 1 && d.ok).length, mine: disk.filter(d => d.local && d.rid.startsWith('gear:')).map(d => d.local.body.name).sort(), shown: ['mine', 'id3'].map(id => (t.db.gear.find(g => g.id === id) || {}).name) };
      });
      ok(`${RECS} records come in pages of 200 and all are shown and kept, with at most two writes for each page beside what the person changes meanwhile`, r.gear === RECS + 1 && r.sealed === RECS && r.n.pages === 3 && r.n.writes <= 2 * r.n.pages + 4, r);
      ok('…a page is on the disk before the cursor stands past it', r.at.every((a, i) => a.cursor === String(a.from) && a.held >= a.from), r.at);
      ok('…and what the person added and changed while a page was coming in is on the disk with it, and shown', r.mine.join() === 'Added meanwhile,Changed meanwhile' && r.shown.join() === 'Added meanwhile,Changed meanwhile', r);
      await p.close();
    }
    // A pull that is stopped in the middle of a page keeps what it had taken, and does not move the cursor.
    await home.evaluate(() => O.plant({ records: false }));
    {
      const p = await open(); await p.evaluate(tid => O.open(tid), tid);
      const twice = await home.evaluate(() => O.rec(5, SEED.mem[1], SEED.st.n, 1, '', 'Another first version'));
      const r = await p.evaluate(async twice => {
        const x = O.team._; x.req = async () => ({ log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs: [...TOLD.recs.slice(0, 20), twice, ...TOLD.recs.slice(20, 40)], more: false, cursor: '40', rooms: [] });
        await O.sync.pull(O.team, { why: 't' });
        const disk = (await x.db.all('recs')).map(r => r.value), five = disk.find(d => d.rid === 'gear:id5');
        return { gone: x.gone, disk: disk.length, five: five && [five.ok, five.bad && five.bad.why], cursor: ((await x.db.get('meta', 'cursor')) || {}).c || '' };
      }, twice);
      ok('two versions under one number in the middle of a page stop syncing: what came before is kept, the refusal with it, and the cursor has not moved', r.gone === 'alert' && r.disk === 20 && J(r.five) === '[true,"chain"]' && r.cursor === '', r);
      await p.close();
    }
    // A page that could not be written (the storage failed for a moment) is written with the next pull, before the cursor moves.
    await home.evaluate(() => O.plant({ records: false }));
    {
      const p = await open(); await p.evaluate(tid => O.open(tid), tid);
      const r = await p.evaluate(async () => {
        const x = O.team._, { tx, put } = x.db; let broken = true;
        x.db.tx = (s, fn) => (broken && s.includes('recs') ? Promise.reject(new Error('storage')) : tx(s, fn)); x.db.put = (s, k, v) => (broken && s === 'recs' ? Promise.reject(new Error('storage')) : put(s, k, v));
        x.req = async () => ({ log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs: TOLD.recs.slice(0, 20), more: false, cursor: '20', rooms: [] });
        const said = await O.sync.pull(O.team, { why: 't' }).then(() => '', e => e.message), cursor = ((await x.db.get('meta', 'cursor')) || {}).c || ''; broken = false;
        await O.sync.pull(O.team, { why: 't' });
        return { said, cursor, disk: (await x.db.all('recs', { keys: true })).length, after: (await x.db.get('meta', 'cursor')).c };
      });
      ok('a page that could not be written is written with the next pull, and only then does the cursor stand past it', r.said === 'storage' && r.cursor === '' && r.disk === 20 && r.after === '20', r);
      await p.close();
    }
    /* ---- a burst of changes ---- */
    await home.evaluate(() => O.plant({ records: false }));
    {
      const p = await open(); await p.evaluate(tid => O.open(tid), tid);
      const r = await p.evaluate(async () => {
        const t = O.team, x = t._, R = TOLD.recs; let on = 1, asked = 0, let1; const first = new Promise(res => { let1 = res; });
        x.req = async (name, o = {}) => { if (name !== 'sync') throw new O.api.ApiError('offline'); asked++; const from = Number(o.query.since) || 0, recs = R.slice(from, on), to = String(on); if (asked === 1) await first; return { log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs, more: false, cursor: to, rooms: [] }; };
        const all = [O.sync.pull(t, { why: 'frame' })]; await O.wait(() => asked === 1);
        for (let i = 0; i < 9; i++) { on++; all.push(O.sync.pull(t, { why: 'frame' })); }          // nine more frames while the first is on its way
        const at = asked; let1(); await Promise.all(all); const burst = { at, asked, gear: t.db.gear.length };
        on++; await O.sync.pull(t, { why: 'frame' }); const one = { asked, gear: t.db.gear.length };
        const two = [O.sync.pull(t, { why: 'a' }), O.sync.pull(t, { why: 'b' })]; await Promise.all(two);
        return { burst, one, other: asked };
      });
      ok('ten frames, nine of them while the first is being answered, make two syncs, and the last change shows', r.burst.at === 1 && r.burst.asked === 2 && r.burst.gear === 10, r);
      ok('…the next frame makes one of its own, and a sync asked for otherwise is never folded into another', r.one.asked === 3 && r.one.gear === 11 && r.other === 5, r);
      await p.close();
    }
    /* ---- earlier messages, once the device has let them go ---- */
    // The server's room is what S holds (one version of each message, as a server keeps them) and what S.twist makes of
    // an answer. Every message is really signed: only which of them is given, and where, is the server's to choose.
    await home.evaluate(() => O.plant({ records: false }));
    {
      const chat = async p => p.evaluate(async () => {
        const x = O.team._, S = window.S = { rooms: { g: new Map(TOLD.msgs.map(m => [m.seq, m])) }, twist: l => l, asked: 0 };
        S.sync = () => ({ log: [], head: TOLD.head, wraps: [], needs: [], joins: [], recs: [], more: false, cursor: '1', rooms: Object.entries(S.rooms).map(([room, l]) => ({ room, seq: Math.max(...l.keys()), read: 0, n: 0 })) });
        S.page = (room, before) => [...S.rooms[room].values()].filter(m => m.seq < (before || Infinity)).sort((a, b) => a.seq - b.seq).slice(-50);
        x.req = async (name, o = {}) => { if (name === 'sync') return S.sync(); if (name === 'room') { S.asked++; return { msgs: S.twist(S.page(o.params.room, o.query.before), o.query.before), more: true }; } throw new O.api.ApiError('offline'); };
        S.pull = () => O.sync.pull(O.team, { why: 't' });
        S.held = (room = 'g') => { const c = x.chats.get(room); return { lo: c.lo, hi: c.hi, n: c.msgs.size, floors: Object.keys(c.floors).length }; };
        S.why = () => O.heard.filter(h => h[0] === 'refused').map(h => h[1].why);
        // "Show earlier messages", from what is held down to `to`, as the thread asks for it.
        S.earlier = async (to = 1, room = 'g') => { const got = []; let from = x.chats.get(room).lo; for (let i = 0; i < 20 && from > to; i++) { const l = await O.sync.room(O.team, room, { before: from }); if (!l.length) break; got.unshift(...l); from = l[0].seq; } return got; };
        S.at = (list, seq) => { const m = list.find(z => z.seq === seq); return m ? [m.ver, m.gone ? 'deleted' : m.text] : null; };
        // Everything taken off again: a sync with something new in it lets go of all but the newest 200.
        S.shed = async () => { const c = x.chats.get('g'), next = window.NEW.shift(); S.rooms.g.set(next.seq, next); await S.pull(); return c.lo; };
      });
      // Two messages changed while the device holds them, one deleted, and what else the cases below need, all signed by their writers.
      const more = await home.evaluate(async C => {
        const w = i => SEED.mem[1 + (i % 4)], id = i => SEED.msgs[i - 1].id, ed = i => ({ id: id(i), ver: 2, after: O.afters[i], edited: { by: w(i).mid, at: Date.now() } }), out = {};
        out.edit = await O.say(40, w(40), { ...ed(40), text: 'Message 40, changed' });
        out.other = await O.say(40, w(40), { ...ed(40), text: 'Message 40, in other words' });
        out.gone = await O.say(41, w(41), { id: id(41), ver: 2, after: O.afters[41], text: undefined, gone: true });
        out.e42 = await O.say(42, w(42), { ...ed(42), text: 'Message 42, changed' }); out.e5 = await O.say(5, w(5), { ...ed(5), text: 'Message 5, changed' }); out.e300 = await O.say(300, w(300), { ...ed(300), text: 'Message 300, changed' });
        out.fresh = []; let prev = [C, id(C), w(C).mid]; for (let i = C + 1; i <= C + 75; i++) { const m = await O.say(i, w(i), { after: prev }); out.fresh.push(m); prev = [i, m.id, w(i).mid]; }
        return out;
      }, MSGS);
      const setUp = p => p.evaluate(m => { window.M = m; window.NEW = m.fresh.slice(); }, more);
      const p = await open(); await p.evaluate(tid => O.open(tid), tid); await chat(p); await setUp(p);
      let r = await p.evaluate(async () => {
        for (const m of TOLD.msgs.slice(0, 100)) await O.frame(m);
        for (const m of [M.edit, M.gone]) { S.rooms.g.set(m.seq, m); await O.frame(m); }
        for (const m of TOLD.msgs.slice(100)) await O.frame(m);
        const before = S.held(); await S.shed(); return { before, after: S.held(), why: S.why() };
      });
      ok('a busy chat: the device lets go of all but its newest 200 messages, and keeps the mark of every one', r.before.n === MSGS && r.after.n === 200 && r.after.lo === MSGS + 1 - 199 && r.after.floors === MSGS + 1 && r.why.length === 0, r);
      r = await p.evaluate(async () => { const got = await S.earlier(); return { seqs: got.map(m => m.seq), words: got.every(m => m.seq === 40 || m.seq === 41 || m.text === 'Message ' + m.seq), edit: S.at(got, 40), gone: S.at(got, 41), why: S.why(), held: S.held() }; });
      ok('"Show earlier messages" brings every one of them back, down to the first, in its place and in its words, and nothing is refused', r.seqs.length === MSGS + 1 - 200 && r.seqs.every((s, i) => s === i + 1) && r.words && r.why.length === 0 && r.held.lo === 1 && r.held.floors === MSGS + 1, r);
      ok('…the changed one as it was last changed, the deleted one as deleted', J(r.edit) === '[2,"Message 40, changed"]' && J(r.gone) === '[2,"deleted"]', r);
      r = await p.evaluate(async () => { const lo = await S.shed(); const again = await S.earlier(); return { lo, n: again.length, first: again[0].text, why: S.why().length }; });
      ok('…and let go once more, they come back once more', r.lo === MSGS + 2 - 199 && r.n === MSGS + 2 - 200 && r.first === 'Message 1' && r.why === 0, r);

      // What a server could try with messages the device has seen and let go. `serve` gives one list in answer to every page.
      const tries = async (q, tag) => {
        let t = await q.evaluate(async () => {
          await S.shed(); O.heard.length = 0; const x = O.team._, c = x.chats.get('g'), hi = c.hi, old = TOLD.msgs[49];
          await O.frame({ ...old, seq: hi + 1 }); const frame = c.msgs.has(hi + 1);
          S.twist = (l, before) => (before ? l : [...l, { ...old, seq: hi + 1 }]); S.rooms.g.set(hi + 1, { ...old, seq: hi + 1 }); await S.pull(); const page = c.msgs.has(hi + 1), newest = (await O.sync.room(O.team, 'g')).map(m => m.text);
          S.rooms.g.delete(hi + 1); S.twist = l => l;
          // …far above, as a whole newest page of old messages
          const kept = S.held().lo; S.twist = (l, before) => (before ? l : TOLD.msgs.slice(20, 70).map((m, i) => ({ ...m, seq: hi + 100 + i }))); S.rooms.g.set(hi + 149, { ...old, seq: hi + 149 }); await S.pull(); const far = [...c.msgs.keys()].some(s => s > hi), lo = S.held().lo === kept;
          S.rooms.g.delete(hi + 149); S.twist = l => l; return { frame, page, far, lo, newest: newest.includes('Message 50'), last: newest[newest.length - 1], why: [...new Set(S.why())], gone: x.gone };
        });
        ok(tag + 'an old message given again under a new number is never shown: not by itself, not at the end of the newest page, not as a whole newest page', !t.frame && !t.page && !t.far && t.lo && !t.newest && /^Message \d{3}$/.test(t.last) && t.why.join() === 'replay' && !t.gone, t);
        t = await q.evaluate(async () => {
          // The older versions, at their own places.
          const put = f => { S.twist = l => l.map(m => f(m) || m); }, one = TOLD.msgs;
          put(m => (m.seq === 40 ? one[39] : m.seq === 41 ? one[40] : null)); let got = await S.earlier(31); const older = [S.at(got, 40), S.at(got, 41), S.at(got, 39)];
          await S.shed();
          put(m => (m.seq === 40 ? M.other : m.seq === 45 ? { ...one[46], seq: 45 } : m.seq === 47 ? { ...one[44], seq: 47 } : null)); got = await S.earlier(31); const other = [S.at(got, 40), S.at(got, 45), S.at(got, 47), S.at(got, 44)];
          await S.shed(); S.twist = l => l; got = await S.earlier(31); return { older, other, honest: [40, 41, 45, 47].map(s => S.at(got, s)), gone: O.team._.gone, why: [...new Set(S.why())] };
        });
        ok(tag + 'a changed message\'s older version, and a deleted message as it was before, are never shown, though they are given at their own places', t.older[0] === null && t.older[1] === null && J(t.older[2]) === '[1,"Message 39"]', t);
        ok(tag + '…nor the same version in other words by the same writer, nor two messages with their places exchanged', t.other[0] === null && t.other[1] === null && t.other[2] === null && J(t.other[3]) === '[1,"Message 44"]', t);
        ok(tag + '…and what was refused comes back when it is given as it was', J(t.honest) === '[[2,"Message 40, changed"],[2,"deleted"],[1,"Message 45"],[1,"Message 47"]]' && !t.gone && !t.why.includes('chain'), t);
      };
      await tries(p, '');
      // The marks and the notes are on the disk: the same device started again refuses the same.
      const given = await p.evaluate(() => [[...S.rooms.g.values()], NEW]); await p.close();
      const q = await open(); await q.evaluate(tid => O.open(tid), tid); await chat(q); await setUp(q); await q.evaluate(([g, left]) => { S.rooms.g = new Map(g.map(m => [m.seq, m])); window.NEW = left; }, given);
      await tries(q, 'started again: ');
      // An old message changed after it was let go comes by itself, far below what is held.
      r = await q.evaluate(async () => { await S.shed(); S.rooms.g.set(5, M.e5); await O.frame(M.e5); const lo = S.held().lo, got = await S.earlier(); return { lo, five: S.at(got, 5), n: got.length, whole: got.every((m, i) => m.seq === i + 1) }; });
      ok('an old message changed since it was let go does not hide those between: "Show earlier messages" brings them all, and it as changed', r.lo > 100 && r.n === r.lo - 1 && r.whole && J(r.five) === '[2,"Message 5, changed"]', r);
      // A newer version that could not be taken: the one before it is not the newest any more.
      r = await q.evaluate(async () => {
        await S.shed(); const bend = m => ({ ...m, ct: m.ct.slice(0, -8) + (m.ct.endsWith('AAAAAAAA') ? 'BBBBBBBB' : 'AAAAAAAA') }), c = O.team._.chats.get('g');
        await O.frame(bend(M.e42)); await O.frame(bend(M.e300)); const still = c.msgs.get(300).text;       // 42 is let go, 300 is held
        const lone = S.at(await S.earlier(31), 42); S.rooms.g.set(42, M.e42);
        // The room goes on by more than a page while the device is away: what it held is let go, 300 with it.
        for (const m of window.NEW.splice(0, 55)) S.rooms.g.set(m.seq, m);
        await S.pull(); const lo = S.held().lo, got = await S.earlier(31), gone300 = S.at(got, 300), near = [S.at(got, 299)], now = S.at(got, 42);
        S.rooms.g.set(300, M.e300); await O.frame(M.e300);
        return { still, lone, now, lo, gone300, near, then: S.at(await O.sync.room(O.team, 'g', { before: 310 }), 300), alone: got.every((m, i) => i === 0 || m.seq > got[i - 1].seq) };
      });
      ok('a message of which a newer version came that could not be opened does not come back as it was before; the newer one does, once it opens', r.still === 'Message 300' && r.lone === null && J(r.now) === '[2,"Message 42, changed"]' && r.lo > 301 && r.gone300 === null && J(r.near[0]) === '[1,"Message 299"]' && J(r.then) === '[2,"Message 300, changed"]' && r.alone, r);

      // A booking's chat whose messages were sealed again under the room's own key meanwhile (js/org/shares.js): the same
      // messages, signed as they were, in other bytes.
      const room = await home.evaluate(async () => {
        const X = SEED, room = 'b.' + O.keys.b64u.enc(crypto.getRandomValues(new Uint8Array(16))), old = [], again = []; let prev = [0, '', ''];
        for (let i = 1; i <= 70; i++) { const w = X.mem[1 + (i % 4)], m = await O.say(i, w, { room, after: prev }); old.push(m); prev = [i, m.id, w.mid]; }
        const ctx = { tid: X.tid, ring: X.ring, stateAt: n => X.states[n], floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0 };
        for (const m of old.slice(0, 15)) again.push({ ...m, ...(await O.envelope.resealMessage({ room, ...m }, ctx)) });
        return { room, old, again };
      });
      r = await q.evaluate(async ({ room, old, again }) => {
        O.heard.length = 0; S.rooms = { [room]: new Map(old.slice(0, 15).map(m => [m.seq, m])) }; await S.pull(); const first = S.held(room);
        for (const m of old) S.rooms[room].set(m.seq, m); for (const m of again) S.rooms[room].set(m.seq, m);
        await S.pull(); const lo = S.held(room).lo, got = await S.earlier(1, room);
        return { first, lo, same: again.every((m, i) => m.ct !== old[i].ct && m.f === 2), seqs: got.map(m => m.seq).join(), words: got.every(m => m.text === 'Message ' + m.seq), why: S.why() };
      }, room);
      ok('a booking\'s messages sealed again under the room\'s own key after the device let them go come back too: the same messages, signed as they were', r.first.n === 15 && r.lo === 21 && r.same && r.seqs === Array.from({ length: 20 }, (_, i) => i + 1).join() && r.words && r.why.length === 0, r);
      await q.close();
    }
    ok('no script error on any page', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
})();
