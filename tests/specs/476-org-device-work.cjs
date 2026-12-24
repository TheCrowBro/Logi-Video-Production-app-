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
  for (const m of ['idb', 'keys', 'log', 'envelope', 'proto', 'space', 'sync', 'outbox', 'live']) O[m] = await import('./js/org/' + m + '.js');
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
    ok('no script error on any page', errors.length === 0, errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
})();
