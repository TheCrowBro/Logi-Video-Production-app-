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
  O.say = async (seq, w, over = {}) => { const id = over.id || rid(''), m = await E.sealMessage({ tid: X.tid, me: (over.as || w).d.me, head: { n: st.n, h: st.head }, ring, room: 'g', id, ver: 1, after: [0, '', ''], mid: w.mid, text: 'Message ' + seq, at: at + seq * 1000, ...over }); return { ...m, seq, mid: w.mid, at: at + seq * 1000 }; };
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
    ok('no script error on any page', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
})();
