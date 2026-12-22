// Vdex for Organisations: the team log (js/org/log.js, docs/organisations-design.md §7). The same cases run three
// ways, because the reducer is one file for every device and the server: in Node, in Chromium (through the test page)
// and bundled into workerd (Cloudflare's runtime, through Miniflare). Each engine also verifies a whole log made by
// another and must reach the same state, letter for letter.
//
// The cases: an honest life of a team from its genesis to its end; then, for every rule 1 to 10 of §7.3 and every
// sub-rule of rule 5, a forged entry built so that only that rule stands between it and acceptance: the forged entry is
// refused with the rule's code, and its twin, the same entry without the one fault, is taken. Then the helpers:
// needs(), holders(), scopesOf(), roleOf(), memberOf(), recipient(), dueFor(), stateAt(), checkWrap(), the join
// request and the link's proof; forks and rollbacks; and that nothing on Vdex's start-up path imports js/org/.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { acceptTerms } = require('../helpers.cjs');
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const MODULES = ['proto', 'keys', 'log', 'shape', 'split', 'merge3', 'envelope'];

// Everything below runs inside one function with no outside names, so that it can be handed as it is to a page and
// to a Worker. arg: { base } (where to import js/org/ from) or { mods } (the modules, already imported); `life`: a
// whole log made by another engine, to verify here. It answers { results: [[name, passed, extra]…], life, state }.
async function cases(arg) {
  const M = arg.mods || Object.fromEntries(await Promise.all(['proto', 'keys', 'log'].map(async n => [n, await import(arg.base + n + '.js')])));
  const { proto, keys, log } = M, { SCOPES, PAGES, LIMITS, TIMES } = proto;
  const R = [], t = (name, cond, extra = '') => R.push([name, !!cond, extra === '' ? '' : String(extra)]);
  const rnd = n => keys.b64u.enc(crypto.getRandomValues(new Uint8Array(n)));
  const newMid = () => 'm_' + rnd(12), newAh = () => rnd(18).slice(0, 22);
  const dev = async () => { const d = await keys.newDevice(); return keys.openDevice(d.jwk, d.pub); };
  const pub = d => ({ did: d.did, sign: d.pub.sign, dh: d.pub.dh });
  const code = async fn => { try { await fn(); return 'ok'; } catch (e) { return e && e.name === 'OrgLogError' ? e.code : 'threw ' + (e && e.message); } };
  const DAY = TIMES.day, T0 = 1796212345678, TERMS = proto.ORG_TERMS_VERSION;
  const dueOf = state => SCOPES.filter(s => state.scopes[s].due).join(' ');
  const same = (a, b) => keys.canon(a) === keys.canon(b);
  // A forged entry and its honest twin: the first must be refused with exactly `want`, the second taken.
  const twin = async (name, want, forged, honest) => { const f = await forged, h = honest === undefined ? 'ok' : await honest; t(name, f === want && h === 'ok', `forged: ${f} (want ${want}); its honest twin: ${h}`); };

  // A team in memory: its admin's device, its recovery key, a key for every scope, its log and the state so far.
  async function team() {
    const admin = await dev(), rec = await keys.newRecovery(), ring = {}, kcs = {};
    for (const s of SCOPES) { const k = keys.newScope(); ring[s] = { blind: k.blind, keys: { 1: k.key } }; kcs[s] = await keys.kcOf(k.key, k.blind); }
    const adminMid = newMid();
    const g = await log.genesis({ me: admin, admin: { mid: adminMid, ah: newAh() }, recovery: { ...rec.pub, kc: rec.kc }, kcs, terms: TERMS, at: T0 });
    const w = { tid: g.tid, admin, adminMid, rec, ring, kcs, genesis: g.entry, entries: [g.entry], state: await log.reduce(null, g.entry) };
    // make: the next entry, signed by `me`. change: alters it before it is signed. sign: another signer's key.
    w.make = async (me, op, body, { at, change, sign } = {}) => {
      let e = await log.append(w.state, me, op, body, at === undefined ? w.state.at + 1000 : at);
      if (change || sign) { e = { ...e }; delete e.sig; if (change) e = change(e) || e; e.sig = await (sign || me).sign('log', e); }
      return e;
    };
    w.take = async e => { w.state = await log.reduce(w.state, e); w.entries.push(e); return e; };
    w.add = async (me, op, body, opts) => w.take(await w.make(me, op, body, opts));
    w.says = async (me, op, body, opts) => { const e = await w.make(me, op, body, opts); return code(() => log.reduce(w.state, e)); }; // the world stays as it was
    w.invite = async (pages = proto.DEFAULT_PAGES, { link = false, exp } = {}) => {
      const mid = newMid(), l = link ? await keys.newLink({ tid: w.tid, mid }) : null;
      await w.add(admin, 'invite', { mid, ah: newAh(), pages, exp: exp === undefined ? w.state.at + 1000 + 7 * DAY : exp, ...(l ? { link: l.pub } : {}) });
      return { mid, link: l };
    };
    w.asks = async (mid, via = 'auto', d) => { d = d || await dev(); return { d, body: { mid, device: pub(d), via, req: await log.joinRequest(d, { tid: w.tid, mid, terms: TERMS, at: w.state.at + 500 }) } }; };
    w.join = async (mid, via = 'auto', by = admin) => { const { d, body } = await w.asks(mid, via); await w.add(by, 'admit', body); return d; };
    w.member = async pages => { const { mid } = await w.invite(pages); return { mid, d: await w.join(mid) }; };
    w.linkBody = async (mid, link, d, { did = d.did, prev = w.state.head, by = link.device } = {}) => ({ mid, device: { ...pub(d), did }, via: 'link', proof: await log.linkProof(by, { tid: w.tid, mid, did, prev }) });
    w.recoveryDevice = () => keys.openRecovery(rec.secret, rec.bundle, rec.pub);
    w.rotate = async (me, s) => { const k = keys.newScope(), e = w.state.scopes[s].e + 1; await w.add(me, 'rotate', { s, e, kc: await keys.kcOf(k.key, ring[s].blind) }); return k; };
    return w;
  }

  t('proto.js loads here as it is, frozen, with the log\'s operations and error codes', proto.PROTO_V === 1 && proto.LOG_V === 1 && Object.isFrozen(proto.LIMITS) && Object.isFrozen(proto.LOG_OPS) && Object.keys(proto.LOG_OPS).length === 15 && proto.LOG_ERRORS.includes('known-device') && typeof proto.pagesOk === 'function');
  // a whole log made by another engine (`only`: that and nothing else)
  let theirs = '';
  if (arg.life) {
    const res = await code(async () => { theirs = keys.canon(await log.verify(arg.life.entries, arg.life.tid)); });
    t(`a whole log made in ${arg.life.from} verifies here and gives the same state, letter for letter`, res === 'ok' && theirs === arg.life.state, res);
    if (arg.only) return { results: R, state: theirs };
  }

  /* ------------------------------------------- an honest life of a team ------------------------------------------- */
  let life;
  {
    const w = await team(), snaps = [w.state], snap = () => snaps.push(w.state), g = w.state;
    t('genesis: the team id is t_ and the first 22 characters of the hash of the first entry without its signature', w.tid === 't_' + (await keys.hashOf(w.genesis)).slice(0, 22) && g.tid === w.tid && g.head === await keys.hashOf(w.genesis) && g.head.length === 43 && g.n === 0 && g.at === T0);
    t('genesis: one admin with every page, one device, every scope at epoch 1 and none due, the recovery key unused, admission automatic', g.admin === w.adminMid && g.members[w.adminMid].role === 'admin' && same(g.members[w.adminMid].pages, PAGES) && same(Object.keys(g.members[w.adminMid].devices), [w.admin.did]) && g.seen[w.admin.did] === true
      && SCOPES.every(s => g.scopes[s].e === 1 && g.scopes[s].due === false && g.scopes[s].kc === w.kcs[s] && g.kcs[s][1] === w.kcs[s]) && g.recovery.used === false && g.admit === 'auto' && g.terms === TERMS && g.ended === false);
    // an invitation, and three ways in: automatic, by the admin, by a join link
    const sam = await w.invite(['bookings', 'crew']); snap();
    t('a state is frozen all the way down, the first and every later one, and reduce() gives a new one', [g, w.state].every(x => Object.isFrozen(x) && Object.isFrozen(x.members[w.adminMid].devices) && Object.isFrozen(x.scopes.team) && Object.isFrozen(x.seen))
      && (() => { try { w.state.members.x = 1; } catch { /* strict code throws */ } return w.state.members.x === undefined; })() && g.n === 0 && w.state !== g);
    t('invite: the member waits as invited, with their pages and the time the invitation ends', w.state.members[sam.mid].state === 'invited' && same(w.state.members[sam.mid].pages, ['bookings', 'crew']) && w.state.members[sam.mid].exp > w.state.at && w.state.members[sam.mid].role === 'member');
    const samPhone = await w.join(sam.mid, 'auto', w.admin); snap();
    t('admit, automatic: the first admission turns invited into member; the device holds the team scope and its pages', w.state.members[sam.mid].state === 'member' && w.state.members[sam.mid].exp === undefined && same(log.scopesOf(w.state, samPhone.did), ['team', 'bookings', 'crew', 'clients']) && log.roleOf(w.state, samPhone.did) === 'member' && log.memberOf(w.state, samPhone.did) === sam.mid && dueOf(w.state) === '');
    const samLaptop = await w.join(sam.mid, 'auto', samPhone); snap(); // any member's device may sign an automatic admission
    t('admit, automatic: signed by any member\'s device, here the member\'s own first one', Object.keys(w.state.members[sam.mid].devices).length === 2);
    const adminLaptop = await w.join(w.adminMid, 'admin', w.admin); snap();
    t('admit, by the admin: the admin\'s second device, an admin device like the first', log.roleOf(w.state, adminLaptop.did) === 'admin' && same(log.scopesOf(w.state, adminLaptop.did), SCOPES));
    const kim = await w.invite(['bookings', 'money'], { link: true }); snap();
    t('invite with a join link: the link\'s public keys are in the log, and the link is a holder of the invitation\'s scopes', w.state.members[kim.mid].link.sign === kim.link.pub.sign && w.state.members[kim.mid].link.used === false && log.holders(w.state, 'money').includes('link:' + kim.mid) && !log.holders(w.state, 'crew').includes('link:' + kim.mid));
    const kimPhone = await dev(); await w.add(kimPhone, 'admit', await w.linkBody(kim.mid, kim.link, kimPhone)); snap();
    t('admit, by link: signed by the new device itself with the link\'s proof; the link is used up and its scopes fall due', w.state.members[kim.mid].state === 'member' && w.state.members[kim.mid].link.used === true && dueOf(w.state) === 'team bookings money' && !log.holders(w.state, 'money').includes('link:' + kim.mid) && log.recipient(w.state, 'link:' + kim.mid) === null);
    await w.rotate(kimPhone, 'money'); await w.rotate(samPhone, 'bookings'); await w.rotate(w.admin, 'team'); snap();
    t('rotate: any device that holds a due scope makes its next epoch; the log keeps every epoch\'s key check', dueOf(w.state) === '' && w.state.scopes.money.e === 2 && w.state.scopes.team.e === 2 && Object.keys(w.state.kcs.money).join() === '1,2' && w.state.kcs.money[1] === w.kcs.money && w.state.scopes.crew.e === 1);
    await w.add(w.admin, 'pages', { mid: sam.mid, pages: ['bookings', 'crew', 'gear', 'tcnotes'] }); snap();
    t('pages, more of them: nothing falls due', dueOf(w.state) === '' && same(log.scopesOf(w.state, samPhone.did), ['team', 'bookings', 'crew', 'gear', 'tcnotes', 'clients'])); // (the clients scope comes with Contacts: Contacts 1.8.0)
    await w.add(w.admin, 'pages', { mid: sam.mid, pages: ['tcnotes', 'bookings'] }); snap();
    t('pages, two taken away: exactly those two scopes fall due, and the pages are kept in the protocol\'s order', dueOf(w.state) === 'crew gear clients' && same(w.state.members[sam.mid].pages, ['bookings', 'tcnotes']));
    await w.rotate(w.admin, 'crew'); await w.rotate(adminLaptop, 'gear'); await w.rotate(w.admin, 'clients');
    await w.add(samPhone, 'drop', { did: samLaptop.did }); snap();
    t('drop, by the member\'s other device: the device is gone, every scope it held falls due, its id stays seen', !log.memberOf(w.state, samLaptop.did) && dueOf(w.state) === 'team bookings tcnotes' && w.state.seen[samLaptop.did] === true && w.state.members[sam.mid].state === 'member');
    for (const s of ['team', 'bookings', 'tcnotes']) await w.rotate(samPhone, s);
    await w.add(w.admin, 'remove', { mid: sam.mid }); snap();
    t('remove: the member is gone with every device, and their scopes fall due', w.state.members[sam.mid].state === 'gone' && Object.keys(w.state.members[sam.mid].devices).length === 0 && dueOf(w.state) === 'team bookings tcnotes' && log.scopesOf(w.state, samPhone.did).length === 0 && !log.holders(w.state, 'team').includes(samPhone.did) && log.recipient(w.state, samPhone.did) === null);
    for (const s of ['team', 'bookings', 'tcnotes']) await w.rotate(w.admin, s);
    await w.add(kimPhone, 'leave', {}); snap();
    t('leave: signed by the leaving member\'s own device; their scopes fall due', w.state.members[kim.mid].state === 'gone' && dueOf(w.state) === 'team bookings money');
    for (const s of ['team', 'bookings', 'money']) await w.rotate(w.admin, s);
    await w.add(w.admin, 'settings', { admit: 'strict' }); snap();
    t('settings: admission by the admin only', w.state.admit === 'strict');
    const lee = await w.invite(['bookings'], { link: true, exp: w.state.at + 1000 + DAY }), pat = await w.invite(['venues']), ada = await w.invite(['gear']); snap();
    const adaPhone = await w.join(ada.mid, 'admin', adminLaptop); snap();
    await w.add(adaPhone, 'lapse', { mid: lee.mid }, { at: w.state.members[lee.mid].exp + 1 }); snap();
    t('lapse: any member\'s device ends an invitation whose time has passed; its link\'s scopes fall due', w.state.members[lee.mid].state === 'gone' && dueOf(w.state) === 'team bookings');
    await w.add(w.admin, 'uninvite', { mid: pat.mid }); snap();
    t('uninvite: the invitation is cancelled; with no link, nothing falls due', w.state.members[pat.mid].state === 'gone' && dueOf(w.state) === 'team bookings');
    await w.rotate(w.admin, 'team'); await w.rotate(w.admin, 'bookings');
    const paper2 = await keys.newRecovery();
    await w.add(w.admin, 'recovery', { ...paper2.pub, kc: paper2.kc }); snap();
    t('recovery, a new key: it replaces the old one, and every scope falls due', w.state.recovery.sign === paper2.pub.sign && w.state.recovery.used === false && dueOf(w.state) === SCOPES.join(' '));
    for (const s of SCOPES) await w.rotate(w.admin, s);
    await w.add(w.admin, 'terms', { v: 'draft-2027-01-01' }); snap();
    t('terms: the version the admin agreed to', w.state.terms === 'draft-2027-01-01');
    // every admin device lost: the recovery key lets a new one in
    const rescue = await dev(), paper = await keys.openRecovery(paper2.secret, paper2.bundle, paper2.pub);
    await w.add(paper, 'admit', { mid: w.adminMid, device: pub(rescue), via: 'recovery' }); snap();
    t('admit, by recovery: signed by the recovery key; the admin\'s other devices are gone; the key is used and every scope is due', same(Object.keys(w.state.members[w.adminMid].devices), [rescue.did]) && w.state.recovery.used === true && w.state.recovery.did === rescue.did && dueOf(w.state) === SCOPES.join(' ') && !log.memberOf(w.state, w.admin.did));
    const paper3 = await keys.newRecovery();
    await w.add(rescue, 'recovery', { ...paper3.pub, kc: paper3.kc }); snap();
    for (const s of SCOPES) await w.rotate(rescue, s);
    snap();
    t('…then the recovered device makes a new recovery key and changes every key, and the team goes on', w.state.recovery.used === false && w.state.recovery.did === undefined && dueOf(w.state) === '' && (await w.says(rescue, 'settings', { admit: 'auto' })) === 'ok');
    await w.add(rescue, 'end', {}); snap();
    t('end: the team is deleted', w.state.ended === true);
    // the whole chain again, from nothing
    const again = await log.verify(w.entries, w.tid);
    t('verify() reaches the same state from the genesis as the device did entry by entry', same(again, w.state) && again.n === w.entries.length - 1, w.entries.length + ' entries');
    t('verify() refuses the log for any other team\'s id', (await code(() => log.verify(w.entries, 't_' + rnd(18).slice(0, 22)))) === 'chain');
    let at = true; for (const s of [snaps[1], snaps[5], snaps[snaps.length - 2]]) at = at && same(await log.stateAt(w.entries, s.n), s);
    t('stateAt(entries, n) is the state as it was once entry n was in', at && (await code(() => log.stateAt(w.entries, w.entries.length))) === 'chain' && (await code(() => log.stateAt(w.entries, -1))) === 'chain');
    t('every state\'s head is the hash of its last entry: a device can check any served log against the head it keeps', (await Promise.all(snaps.map(async s => s.head === await keys.hashOf(w.entries[s.n])))).every(Boolean));
    t('every entry is under the 8 KiB an entry may be', w.entries.every(e => keys.utf8(keys.canon(e)).length <= LIMITS.logEntry), Math.max(...w.entries.map(e => keys.utf8(keys.canon(e)).length)) + ' bytes at most');
    life = { tid: w.tid, entries: w.entries, state: keys.canon(w.state) };
  }

  /* ------------------------------------------------ rule 1: the chain ------------------------------------------------ */
  {
    const w = await team(), body = { admit: 'strict' };
    await twin('rule 1, n: an entry that skips a place is refused', 'chain', w.says(w.admin, 'settings', body, { change: e => { e.n += 1; } }), w.says(w.admin, 'settings', body));
    await twin('rule 1, n: an entry at the place already taken is refused', 'chain', w.says(w.admin, 'settings', body, { change: e => { e.n -= 1; } }));
    await twin('rule 1, prev: an entry that does not name the hash before it is refused', 'chain', w.says(w.admin, 'settings', body, { change: e => { e.prev = e.prev.slice(1) + (e.prev[0] === 'A' ? 'B' : 'A'); } }));
    const other = await team();
    await twin('rule 1, t: an entry made for another team is refused', 'chain', w.says(w.admin, 'settings', body, { change: e => { e.t = other.tid; } }));
    await twin('rule 1, at: an entry at the same time as the one before is refused', 'time', w.says(w.admin, 'settings', body, { change: e => { e.at = w.state.at; } }), w.says(w.admin, 'settings', body, { change: e => { e.at = w.state.at + 1; } }));
    await twin('rule 1, at: an entry earlier than the one before is refused', 'time', w.says(w.admin, 'settings', body, { change: e => { e.at = w.state.at - 5000; } }));
    t('rule 1: a log starts with its genesis and has one', (await code(() => log.reduce(null, w.entries[0]))) === 'ok' && (await code(async () => log.reduce(null, await w.make(w.admin, 'settings', body)))) === 'chain' && (await code(() => log.reduce(w.state, w.entries[0]))) === 'chain'
      && (await w.says(w.admin, 'settings', body, { change: e => { e.op = 'genesis'; e.body = w.genesis.body; } })) === 'chain');
    // the time rule (§7.1)
    const slow = await w.make(w.admin, 'settings', body, { at: T0 - 9 * DAY });
    t('a slow clock can always append: the entry takes one past the time before it', slow.at === w.state.at + 1 && (await code(() => log.reduce(w.state, slow))) === 'ok');
    await w.add(w.admin, 'settings', body, { at: T0 + 400 * DAY });
    const next = await w.make(w.admin, 'settings', { admit: 'auto' }, { at: T0 + 2000 });
    t('a fast clock cannot stall the others: after an entry far ahead, the next signer still appends, one past it', next.at === T0 + 400 * DAY + 1 && (await code(() => log.reduce(w.state, next))) === 'ok');
    // a signature has two valid forms; neither a hash nor an id covers it
    const N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551n, raw = keys.b64u.dec(w.genesis.sig);
    let sNum = 0n; for (const b of raw.subarray(32)) sNum = (sNum << 8n) | BigInt(b);
    let flipped = N - sNum; const other2 = new Uint8Array(raw); for (let i = 63; i >= 32; i--) { other2[i] = Number(flipped & 255n); flipped >>= 8n; }
    const twinGenesis = { ...w.genesis, sig: keys.b64u.enc(other2) }, st2 = await log.reduce(null, twinGenesis).catch(() => null);
    t('a signature written in its other valid form still checks, and changes no hash, no head and no team id', twinGenesis.sig !== w.genesis.sig && !!st2 && st2.tid === w.tid && st2.head === (await keys.hashOf(w.genesis)) && (await keys.hashOf(twinGenesis)) === (await keys.hashOf(w.genesis)));
  }

  /* ----------------------------------------- rule 2: the signer and its signature ----------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), stranger = await dev();
    const inv = await w.invite(['bookings'], { exp: w.state.at + 2000 }), late = { at: w.state.members[inv.mid].exp + 1 }, lapse = { mid: inv.mid };
    await twin('rule 2, signer: an entry signed by a device that is not in the team is refused', 'signer', w.says(stranger, 'lapse', lapse, late), w.says(sam.d, 'lapse', lapse, late));
    await twin('rule 2, sig: an entry under a member device\'s name, signed with another key, is refused', 'sig', w.says(sam.d, 'lapse', lapse, { ...late, sign: stranger }));
    const good = await w.make(sam.d, 'lapse', lapse, late);
    t('rule 2, sig: an entry changed after it was signed is refused', (await code(() => log.reduce(w.state, { ...good, at: good.at + 1 }))) === 'sig' && (await code(() => log.reduce(w.state, { ...good, body: { mid: sam.mid } }))) === 'sig' && (await code(() => log.reduce(w.state, good))) === 'ok');
    const { sig: _s, ...bare } = good;
    t('rule 2, sig: a signature made for another purpose does not count (the purpose line is part of what is signed)', (await code(async () => log.reduce(w.state, { ...bare, sig: await sam.d.sign('rec', bare) }))) === 'sig' && (await code(async () => log.reduce(w.state, { ...bare, sig: await sam.d.sign('log', bare) }))) === 'ok');
    // the three exceptions
    const g2 = await log.genesis({ me: stranger, admin: { mid: newMid(), ah: newAh() }, recovery: { ...w.rec.pub, kc: w.rec.kc }, kcs: w.kcs, terms: TERMS, at: T0 });
    const { sig: _g, ...gBare } = g2.entry, other = await dev();
    t('rule 2, the genesis: signed by the device it names, and by no other', (await code(() => log.reduce(null, g2.entry))) === 'ok' && (await code(async () => log.reduce(null, { ...gBare, sig: await other.sign('log', gBare) }))) === 'sig'
      && (await code(async () => { const e = { ...gBare, by: other.did }; return log.reduce(null, { ...e, sig: await other.sign('log', e) }); })) === 'signer');
    const kim = await w.invite(['bookings'], { link: true }), kd = await dev(), linkBody = await w.linkBody(kim.mid, kim.link, kd);
    await twin('rule 2, a link admission: signed by the device it admits; a member\'s device cannot sign one', 'signer', w.says(sam.d, 'admit', linkBody), w.says(kd, 'admit', linkBody));
    await twin('rule 2, a link admission: under the new device\'s name but signed with another key, refused', 'sig', w.says(kd, 'admit', linkBody, { sign: stranger }));
    const paper = await w.recoveryDevice(), rd = await dev(), recBody = { mid: w.adminMid, device: pub(rd), via: 'recovery' };
    await twin('rule 2, a recovery admission: signed by the recovery key; an admin device cannot sign one', 'signer', w.says(w.admin, 'admit', recBody), w.says(paper, 'admit', recBody));
    await twin('rule 2, a recovery admission: named "recovery" but signed with a device\'s key, refused', 'sig', w.says(paper, 'admit', recBody, { sign: w.admin }));
    t('rule 2: the recovery key and a link sign nothing but their own admission', (await w.says(paper, 'settings', { admit: 'strict' })) === 'signer' && (await w.says(kim.link.device, 'lapse', lapse, late)) === 'signer');
  }

  /* -------------------------------------------- rule 3: what only the admin signs -------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), pat = await w.member(['bookings']), inv = await w.invite(['crew']), paper = await keys.newRecovery();
    const adminOnly = { invite: { mid: newMid(), ah: newAh(), pages: ['crew'], exp: w.state.at + DAY }, uninvite: { mid: inv.mid }, remove: { mid: pat.mid }, pages: { mid: pat.mid, pages: ['crew'] }, settings: { admit: 'strict' }, recovery: { ...paper.pub, kc: paper.kc }, terms: { v: 'next' }, end: {} };
    for (const op of Object.keys(adminOnly)) await twin(`rule 3: ${op} signed by a member's device is refused`, 'admin', w.says(sam.d, op, adminOnly[op]), w.says(w.admin, op, adminOnly[op]));
    const ask = await w.asks(pat.mid, 'admin');
    await twin('rule 3 (and 5, admin): an admission "by the admin" signed by a member\'s device is refused', 'admin', w.says(sam.d, 'admit', ask.body), w.says(w.admin, 'admit', ask.body));
    await twin('rule 3: the admin cannot be removed', 'admin', w.says(w.admin, 'remove', { mid: w.adminMid }), w.says(w.admin, 'remove', { mid: sam.mid }));
    await twin('rule 3: the admin cannot leave', 'admin', w.says(w.admin, 'leave', {}), w.says(sam.d, 'leave', {}));
    await twin('rule 3: the admin\'s pages cannot be changed', 'admin', w.says(w.admin, 'pages', { mid: w.adminMid, pages: ['crew'] }), w.says(w.admin, 'pages', { mid: sam.mid, pages: ['crew'] }));
    const sam2 = await w.join(sam.mid);
    await twin('rule 3: a member\'s device cannot drop another member\'s device', 'admin', w.says(pat.d, 'drop', { did: sam2.did }), w.says(sam.d, 'drop', { did: sam2.did }));
    t('…a device may drop itself, and the admin may drop any', (await w.says(sam2, 'drop', { did: sam2.did })) === 'ok' && (await w.says(w.admin, 'drop', { did: sam2.did })) === 'ok');
  }

  /* --------------------------------------------------- rule 4: invite --------------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), fresh = () => ({ mid: newMid(), ah: newAh(), pages: ['bookings'], exp: w.state.at + 1000 + DAY });
    await twin('rule 4: an invitation under a member id already in the log is refused', 'member', w.says(w.admin, 'invite', { ...fresh(), mid: sam.mid }), w.says(w.admin, 'invite', fresh()));
    await w.add(w.admin, 'remove', { mid: sam.mid });
    t('…also the id of a member who is gone', (await w.says(w.admin, 'invite', { ...fresh(), mid: sam.mid })) === 'member');
    await twin('rule 4: pages that do not go together are refused (Money needs Bookings)', 'pages', w.says(w.admin, 'invite', { ...fresh(), pages: ['money'] }), w.says(w.admin, 'invite', { ...fresh(), pages: ['money', 'bookings'] }));
    t('…and a page that does not exist, or the same page twice', (await w.says(w.admin, 'invite', { ...fresh(), pages: ['bookings', 'team'] })) === 'pages' && (await w.says(w.admin, 'invite', { ...fresh(), pages: ['crew', 'crew'] })) === 'pages');
    const at = w.state.at + 1000;
    await twin('rule 4: an invitation for more than 14 days is refused', 'expired', w.says(w.admin, 'invite', { ...fresh(), exp: at + LIMITS.invitationDays * DAY + 1 }, { at }), w.says(w.admin, 'invite', { ...fresh(), exp: at + LIMITS.invitationDays * DAY }, { at }));
    const badLink = { sign: w.admin.pub.sign, dh: keys.b64u.enc(new Uint8Array(65).fill(4)) };
    await twin('rule 4: a join link whose key is not a point on the curve is refused', 'format', w.says(w.admin, 'invite', { ...fresh(), link: badLink }), w.says(w.admin, 'invite', { ...fresh(), link: { sign: w.admin.pub.sign, dh: w.admin.pub.dh } }));
  }

  /* ------------------------------------------- rule 5: admit, sub-rule by sub-rule ------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), pat = await w.member(['bookings']);
    // the member is invited or a member
    const gone = await w.member(['crew']); await w.add(w.admin, 'remove', { mid: gone.mid });
    const askGone = await w.asks(gone.mid), askSam = await w.asks(sam.mid);
    await twin('rule 5, the member: a device for a member who is gone is refused', 'member', w.says(w.admin, 'admit', askGone.body), w.says(w.admin, 'admit', askSam.body));
    const nobody = newMid(), askNobody = await w.asks(nobody);
    t('rule 5, the member: a device for a member id the log does not know is refused', (await w.says(w.admin, 'admit', askNobody.body)) === 'member');
    // the device's own request
    const ask = await w.asks(sam.mid), noReq = { mid: sam.mid, device: ask.body.device, via: 'auto' };
    await twin('rule 5, the request: an admission with no join request is refused', 'req', w.says(pat.d, 'admit', noReq), w.says(pat.d, 'admit', ask.body));
    const askAsPat = await w.asks(pat.mid, 'auto', ask.d);
    await twin('rule 5, the request: a device that asked to join as one member cannot be let in as another', 'req', w.says(pat.d, 'admit', { ...ask.body, req: askAsPat.body.req }));
    const evil = await dev(), askEvil = await w.asks(sam.mid, 'auto', evil);
    await twin('rule 5, the request: nobody can sign in a device of their own choosing with someone else\'s request', 'req', w.says(pat.d, 'admit', { ...ask.body, device: pub(evil) }), w.says(pat.d, 'admit', askEvil.body));
    const forgedReq = { ...ask.body.req, sig: await evil.sign('join', ask.body.req) };
    await twin('rule 5, the request: a request the device itself did not sign is refused', 'req', w.says(pat.d, 'admit', { ...ask.body, req: forgedReq }));
    const elsewhere = await team(), askElse = await log.joinRequest(ask.d, { tid: elsewhere.tid, mid: sam.mid, terms: TERMS, at: w.state.at });
    await twin('rule 5, the request: a request made for another team is refused', 'req', w.says(pat.d, 'admit', { ...ask.body, req: askElse }));
    t('…and the keys in the request are the keys admitted (a request with another dh key is refused)', (await w.says(pat.d, 'admit', { ...ask.body, device: { ...ask.body.device, dh: evil.pub.dh } })) !== 'ok');
    t('checkJoin(): true for a whole request signed by its own keys, false for one altered or signed by another', (await log.checkJoin(ask.body.req)) === true && (await log.checkJoin({ ...ask.body.req, mid: pat.mid })) === false && (await log.checkJoin(forgedReq)) === false && (await log.checkJoin({ ...ask.body.req, extra: 1 })) === false && (await log.checkJoin(null)) === false);
    const { sig: _q, ...bareReq } = ask.body.req, wrongId = { ...bareReq, did: 'd_' + rnd(18).slice(0, 22) }, rightAgain = { ...bareReq };
    t('checkJoin(): false for a request whose device id is not the id of its keys, though those keys signed it', (await log.checkJoin({ ...wrongId, sig: await ask.d.sign('join', wrongId) })) === false && (await log.checkJoin({ ...rightAgain, sig: await ask.d.sign('join', rightAgain) })) === true);
    // automatic admission: only while the team allows it, and never for the admin
    const askAdmin = await w.asks(w.adminMid, 'auto');
    await twin('rule 5, automatic: an admin device is never let in automatically, even by the admin\'s own device', 'via', w.says(w.admin, 'admit', askAdmin.body), w.says(w.admin, 'admit', { ...askAdmin.body, via: 'admin' }));
    t('…nor by a member\'s device', (await w.says(sam.d, 'admit', askAdmin.body)) === 'via' && (await w.says(sam.d, 'admit', { ...askAdmin.body, via: 'admin' })) === 'admin');
    await w.add(w.admin, 'settings', { admit: 'strict' });
    await twin('rule 5, automatic: refused while the team lets devices in by its admin only', 'via', w.says(pat.d, 'admit', ask.body), w.says(w.admin, 'admit', { ...ask.body, via: 'admin' }));
    await w.add(w.admin, 'settings', { admit: 'auto' });
    // the device id is the id of its keys
    const kim = await w.invite(['bookings'], { link: true }), kd = await dev(), fake = 'd_' + rnd(18).slice(0, 22);
    await twin('rule 5, the id: a device id that is not the hash of the device\'s keys is refused', 'format',
      (async () => w.says(kd, 'admit', await w.linkBody(kim.mid, kim.link, kd, { did: fake }), { change: e => { e.by = fake; } }))(), (async () => w.says(kd, 'admit', await w.linkBody(kim.mid, kim.link, kd)))());
    // a device id is never admitted twice
    const sam2 = await w.join(sam.mid); await w.add(sam.d, 'drop', { did: sam2.did });
    const again = await w.asks(sam.mid, 'auto', sam2), fresh = await w.asks(sam.mid);
    await twin('rule 5, seen: a dropped device cannot come back under its old keys, though it asks properly', 'known-device', w.says(w.admin, 'admit', again.body), w.says(w.admin, 'admit', fresh.body));
    const twice = await w.asks(sam.mid, 'auto', sam.d), first = await w.asks(w.adminMid, 'admin', w.admin);
    t('…nor a device that is already in, nor the genesis\'s device', (await w.says(w.admin, 'admit', twice.body)) === 'known-device' && (await w.says(w.admin, 'admit', first.body)) === 'known-device');
    // five devices
    const five = await w.member(['bookings']); for (let i = 0; i < 3; i++) await w.join(five.mid);
    const fifth = await w.asks(five.mid);
    t('rule 5, devices: a member\'s fifth device is taken', (await w.says(w.admin, 'admit', fifth.body)) === 'ok');
    await w.add(w.admin, 'admit', fifth.body);
    const sixth = await w.asks(five.mid), samNext = await w.asks(sam.mid);
    await twin('rule 5, devices: a sixth is refused, with the code of its own', 'devices', w.says(w.admin, 'admit', sixth.body), w.says(w.admin, 'admit', samNext.body));
    // the invitation's time
    const inv = await w.invite(['bookings'], { exp: w.state.at + 1000 + DAY }), exp = w.state.members[inv.mid].exp, askInv = await w.asks(inv.mid);
    await twin('rule 5, time: a first device after the invitation ran out is refused', 'expired', w.says(w.admin, 'admit', askInv.body, { at: exp + 1 }), w.says(w.admin, 'admit', askInv.body, { at: exp }));
    await w.add(w.admin, 'admit', askInv.body, { at: exp });
    const later = await w.asks(inv.mid);
    t('…a member\'s next device is not held to the invitation\'s time', (await w.says(w.admin, 'admit', later.body, { at: exp + 30 * DAY })) === 'ok');
  }
  { // by link
    const w = await team(), sam = await w.member(['bookings']);
    const plain = await w.invite(['bookings']), kim = await w.invite(['bookings', 'crew'], { link: true, exp: w.state.at + 1000 + DAY }), exp = w.state.members[kim.mid].exp;
    const d = await dev(), stranger = await dev(), other = await keys.newLink({ tid: w.tid, mid: plain.mid });
    await twin('rule 5, link: an admission by link for an invitation that has no link is refused', 'via', (async () => w.says(d, 'admit', await w.linkBody(plain.mid, other, d)))(), (async () => w.says(d, 'admit', await w.linkBody(kim.mid, kim.link, d)))());
    await twin('rule 5, link: a proof made with another key than the link\'s is refused', 'proof', (async () => w.says(d, 'admit', await w.linkBody(kim.mid, kim.link, d, { by: other.device })))());
    await twin('rule 5, link: a proof made for another device is refused', 'proof', (async () => w.says(stranger, 'admit', { ...(await w.linkBody(kim.mid, kim.link, d)), device: pub(stranger) }))(), (async () => w.says(stranger, 'admit', await w.linkBody(kim.mid, kim.link, stranger)))());
    const early = await w.linkBody(kim.mid, kim.link, d);
    await w.add(w.admin, 'terms', { v: 'another' });
    await twin('rule 5, link: a proof names its place in the log, so one made earlier is refused later', 'proof', w.says(d, 'admit', early), (async () => w.says(d, 'admit', await w.linkBody(kim.mid, kim.link, d)))());
    await twin('rule 5, link: after the invitation\'s time the link lets nobody in', 'expired', (async () => w.says(d, 'admit', await w.linkBody(kim.mid, kim.link, d), { at: exp + 1 }))(), (async () => w.says(d, 'admit', await w.linkBody(kim.mid, kim.link, d), { at: exp }))());
    await w.add(d, 'admit', await w.linkBody(kim.mid, kim.link, d));
    t('rule 5, link: the link\'s scopes fall due when it is used (SEC-07)', dueOf(w.state) === 'team bookings crew clients');
    const d2 = await dev();
    t('rule 5, link: a link is used once', (await w.says(d2, 'admit', await w.linkBody(kim.mid, kim.link, d2))) === 'via');
    // a member who came in another way closes the link too
    const lee = await w.invite(['venues'], { link: true });
    await w.join(lee.mid, 'auto', sam.d);
    const d3 = await dev();
    t('a member with a link who is let in another way: the link is closed and its scopes fall due all the same', w.state.members[lee.mid].link.used === true && w.state.scopes.venues.due === true && !log.holders(w.state, 'venues').includes('link:' + lee.mid) && (await w.says(d3, 'admit', await w.linkBody(lee.mid, lee.link, d3))) === 'via');
  }
  { // by recovery
    const w = await team(), sam = await w.member(['bookings']), paper = await w.recoveryDevice();
    for (let i = 0; i < 4; i++) await w.join(w.adminMid, 'admin');
    const d = await dev(), body = { mid: w.adminMid, device: pub(d), via: 'recovery' };
    await twin('rule 5, recovery: the recovery key lets in a device for the admin and for nobody else', 'via', w.says(paper, 'admit', { ...body, mid: sam.mid }), w.says(paper, 'admit', body));
    t('rule 5, recovery: it is not held to five devices (the admin has five here)', Object.keys(w.state.members[w.adminMid].devices).length === 5 && (await w.says(paper, 'admit', body)) === 'ok');
    const fakeDid = 'd_' + rnd(18).slice(0, 22);
    await twin('rule 5, the id, by recovery too: an id that is not the hash of the keys is refused', 'format', w.says(paper, 'admit', { ...body, device: { ...body.device, did: fakeDid } }));
    await twin('rule 5, seen, by recovery too: a device that was in the log before is refused', 'known-device', w.says(paper, 'admit', { ...body, device: pub(w.admin) }));
    await w.add(paper, 'admit', body);
    t('rule 5, recovery: every other device of the admin is removed, the key is marked used, the member\'s devices stay', same(Object.keys(w.state.members[w.adminMid].devices), [d.did]) && w.state.recovery.used && !!log.memberOf(w.state, sam.d.did) && log.roleOf(w.state, d.did) === 'admin');
    const d2 = await dev();
    t('rule 5, recovery: a used recovery key lets nobody else in', (await w.says(paper, 'admit', { ...body, device: pub(d2) })) === 'recovering');
  }

  /* ------------------------------------- rules 6 and 7: what makes a scope due ------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings', 'crew', 'money']), sam2 = await w.join(sam.mid);
    const after = async (me, op, body, opts) => { const e = await w.make(me, op, body, opts); return dueOf(await log.reduce(w.state, e)); };
    t('rule 6: a device dropped: every scope it held is due, and no other', (await after(sam.d, 'drop', { did: sam2.did })) === 'team bookings crew money clients');
    t('rule 6: a member removed, or leaving: the same', (await after(w.admin, 'remove', { mid: sam.mid })) === 'team bookings crew money clients' && (await after(sam.d, 'leave', {})) === 'team bookings crew money clients');
    t('rule 6: pages taken away: those scopes; pages added: none', (await after(w.admin, 'pages', { mid: sam.mid, pages: ['bookings', 'venues'] })) === 'crew money clients' && (await after(w.admin, 'pages', { mid: sam.mid, pages: ['bookings', 'crew', 'money', 'gear'] })) === '');
    t('rule 6: pages that keep Money and drop Bookings are refused', (await w.says(w.admin, 'pages', { mid: sam.mid, pages: ['money', 'crew'] })) === 'pages');
    const plain = await w.invite(['bookings', 'gear']), linked = await w.invite(['bookings', 'gear'], { link: true, exp: w.state.at + 1000 + DAY });
    t('rule 6: a page taken from an invitation: nothing is due without a link (nobody holds a key yet); with a link, that scope is', (await after(w.admin, 'pages', { mid: plain.mid, pages: ['bookings'] })) === '' && (await after(w.admin, 'pages', { mid: linked.mid, pages: ['bookings'] })) === 'gear');
    t('rule 7: an invitation with a link cancelled: the link\'s scopes are due (SEC-07); without a link, nothing', (await after(w.admin, 'uninvite', { mid: linked.mid })) === 'team bookings gear' && (await after(w.admin, 'uninvite', { mid: plain.mid })) === '');
    const exp = w.state.members[linked.mid].exp;
    await twin('rule 7: lapse is refused until the entry\'s time is past the invitation\'s', 'time', w.says(sam.d, 'lapse', { mid: linked.mid }, { at: exp }), w.says(sam.d, 'lapse', { mid: linked.mid }, { at: exp + 1 }));
    t('rule 7: an invitation with a link run out: the link\'s scopes are due; any member\'s device may sign it', (await after(sam.d, 'lapse', { mid: linked.mid }, { at: exp + 1 })) === 'team bookings gear');
    t('rules 6 and 7: only what is there can be taken out', (await w.says(w.admin, 'uninvite', { mid: sam.mid })) === 'member' && (await w.says(sam.d, 'lapse', { mid: sam.mid }, { at: exp + 9 * DAY })) === 'member' && (await w.says(w.admin, 'remove', { mid: plain.mid })) === 'member'
      && (await w.says(w.admin, 'drop', { did: 'd_' + rnd(18).slice(0, 22) })) === 'member' && (await w.says(w.admin, 'pages', { mid: newMid(), pages: [] })) === 'member');
    // dueFor(): the device's own clock decides when to sign a lapse, never the log's times
    const now = w.state.at;
    t('dueFor(): nothing while no scope is due and no invitation has run out by the device\'s clock', same(log.dueFor(w.state, sam.d.did, now), []));
    t('dueFor(): invitations past their time by `now` are to be lapsed, by any member\'s device', same(log.dueFor(w.state, sam.d.did, exp + 1), [{ do: 'lapse', mid: linked.mid }]) && same(log.dueFor(w.state, sam.d.did, exp), []) && log.dueFor(w.state, w.admin.did, exp + 8 * DAY).filter(x => x.do === 'lapse').length === 2);
    await w.add(sam.d, 'lapse', { mid: linked.mid }, { at: exp + 1 });
    t('dueFor(): then the due scopes this device holds are to be rotated, and only those', same(log.dueFor(w.state, sam.d.did, now), [{ do: 'rotate', s: 'team' }, { do: 'rotate', s: 'bookings' }]) && same(log.dueFor(w.state, w.admin.did, now), [{ do: 'rotate', s: 'team' }, { do: 'rotate', s: 'bookings' }, { do: 'rotate', s: 'gear' }]));
    t('dueFor(): nothing for a device that is not in the team', same(log.dueFor(w.state, (await dev()).did, exp + 99 * DAY), []));

    /* ---------------------------------------------------- rule 8: rotate ---------------------------------------------------- */
    const kc = await keys.kcOf(keys.newScope().key, keys.newScope().blind), e = s => w.state.scopes[s].e + 1;
    await twin('rule 8: a member\'s device cannot rotate a scope that is not due', 'not-due', w.says(sam.d, 'rotate', { s: 'crew', e: e('crew'), kc }), w.says(sam.d, 'rotate', { s: 'bookings', e: e('bookings'), kc }));
    t('rule 8: an admin device may rotate any scope at any time', (await w.says(w.admin, 'rotate', { s: 'crew', e: e('crew'), kc })) === 'ok');
    await twin('rule 8: the epoch is the one before plus one, not two', 'epoch', w.says(sam.d, 'rotate', { s: 'bookings', e: e('bookings') + 1, kc }));
    await twin('rule 8: …and not the epoch the scope has already', 'epoch', w.says(sam.d, 'rotate', { s: 'bookings', e: e('bookings') - 1, kc }));
    await twin('rule 8: a device that does not hold the scope cannot rotate it, due or not', 'signer', w.says(sam.d, 'rotate', { s: 'gear', e: e('gear'), kc }), w.says(w.admin, 'rotate', { s: 'gear', e: e('gear'), kc }));
    await w.add(sam.d, 'rotate', { s: 'bookings', e: e('bookings'), kc });
    t('rule 8: a rotation clears due and records the new key check', w.state.scopes.bookings.due === false && w.state.scopes.bookings.kc === kc && w.state.kcs.bookings[2] === kc && (await w.says(sam.d, 'rotate', { s: 'bookings', e: 3, kc })) === 'not-due');
  }

  /* -------------------------------------------------- rule 9: recovering -------------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), paper = await w.recoveryDevice(), d = await dev();
    await w.add(sam.d, 'drop', { did: (await w.join(sam.mid)).did }); // bookings and team are due before the recovery: a member's device could rotate them
    const kc = await keys.kcOf(keys.newScope().key, keys.newScope().blind), rot = { s: 'bookings', e: 2, kc }, fresh = await keys.newRecovery(), newKey = { ...fresh.pub, kc: fresh.kc };
    t('before a recovery, a member\'s device rotates a due scope it holds', (await w.says(sam.d, 'rotate', rot)) === 'ok');
    await w.add(paper, 'admit', { mid: w.adminMid, device: pub(d), via: 'recovery' });
    t('rule 9: after a recovery admission every scope is due', dueOf(w.state) === SCOPES.join(' '));
    await twin('rule 9: …and a rotation is taken from the recovered device only', 'recovering', w.says(sam.d, 'rotate', rot), w.says(d, 'rotate', rot));
    const inv = { mid: newMid(), ah: newAh(), pages: ['crew'], exp: w.state.at + DAY };
    t('rule 9: nothing but rotate and recovery is taken, not even from the recovered device', (await w.says(d, 'invite', inv)) === 'recovering' && (await w.says(d, 'settings', { admit: 'strict' })) === 'recovering' && (await w.says(d, 'remove', { mid: sam.mid })) === 'recovering' && (await w.says(d, 'end', {})) === 'recovering' && (await w.says(sam.d, 'leave', {})) === 'recovering');
    t('rule 9: dueFor() asks nothing of any device while the new recovery key is awaited (the recovered device makes it first)', same(log.dueFor(w.state, d.did, w.state.at + 99 * DAY), []) && same(log.dueFor(w.state, sam.d.did, w.state.at), []));
    t('rule 9: the used recovery key is no holder: nothing is wrapped for it', !log.holders(w.state, 'team').includes('recovery') && log.recipient(w.state, 'recovery') === null);
    await twin('rule 9: the key that replaces the used one is a new key', 'format', w.says(d, 'recovery', { ...w.rec.pub, kc: w.rec.kc }), w.says(d, 'recovery', newKey));
    await twin('rule 9: …and its halves are points on the curve', 'format', w.says(d, 'recovery', { ...newKey, dh: keys.b64u.enc(new Uint8Array(65).fill(4)) }));
    await w.add(d, 'recovery', newKey);
    t('rule 9: a recovery entry ends it: every scope is due, the new key is a holder, and the other operations are taken again', dueOf(w.state) === SCOPES.join(' ') && w.state.recovery.used === false && log.holders(w.state, 'team').includes('recovery') && (await w.says(d, 'invite', inv)) === 'ok' && (await w.says(sam.d, 'rotate', rot)) === 'ok');
  }

  /* ----------------------------------------------- rule 10: after the end ----------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']);
    const before = await w.says(w.admin, 'terms', { v: 'next' });
    await w.add(w.admin, 'end', {});
    const after = [await w.says(w.admin, 'terms', { v: 'next' }), await w.says(w.admin, 'end', {}), await w.says(sam.d, 'leave', {}), await w.says(w.admin, 'rotate', { s: 'team', e: 2, kc: w.kcs.team })];
    t('rule 10: after end, nothing: not from the admin, not from a member', before === 'ok' && after.every(c => c === 'ended'), after.join(' '));
    t('…and an ended team needs nothing, holds nothing and asks nothing', same(log.needs(w.state, []), []) && same(log.holders(w.state, 'team'), []) && same(log.dueFor(w.state, w.admin.did, w.state.at + 99 * DAY), []));
  }

  /* ---------------------------------------------- anything malformed: format ---------------------------------------------- */
  {
    const w = await team(), good = await w.make(w.admin, 'settings', { admit: 'strict' });
    const says = async change => w.says(w.admin, 'settings', { admit: 'strict' }, { change });
    const bad = [
      ['an operation that does not exist', await says(e => { e.op = 'promote'; })], ['an operation written as a list (which would read as its text)', await says(e => { e.op = ['settings']; })],
      ['a key too many', await says(e => { e.extra = 1; })], ['a key too few', await says(e => { delete e.by; })], ['another version', await says(e => { e.v = 2; })],
      ['a time that is not a whole number', await says(e => { e.at += 0.5; })], ['a body that is not an object', await says(e => { e.body = ['strict']; })], ['a body with a key too many', await says(e => { e.body = { admit: 'strict', also: 1 }; })],
      ['a value outside the protocol', await says(e => { e.body = { admit: 'open' }; })], ['a signature of another length', await code(() => log.reduce(w.state, { ...good, sig: good.sig.slice(2) }))],
      ['something that is not plain data', await code(() => log.reduce(w.state, { ...good, body: { admit: 'strict', when: new Date(0) } }))], ['no entry at all', await code(() => log.reduce(w.state, null))],
    ];
    t('anything malformed is refused as format, before anything else is looked at', bad.every(([, c]) => c === 'format') && (await code(() => log.reduce(w.state, good))) === 'ok', bad.filter(([, c]) => c !== 'format').map(([n, c]) => n + ': ' + c).join('; '));
    const g = w.genesis, re = async change => { const e = JSON.parse(JSON.stringify(g)); delete e.sig; change(e); e.sig = await w.admin.sign('log', e); return code(() => log.reduce(null, e)); };
    const off = keys.b64u.enc(new Uint8Array(65).fill(4));
    const gBad = [await re(e => { delete e.body.scopes.money; }), await re(e => { e.body.scopes.extra = { kc: w.kcs.team }; }), await re(e => { e.body.admit = 'strict'; }), await re(e => { e.body.recovery.dh = off; }), await re(e => { e.body.device.dh = off; }), await re(e => { e.body.admin.mid = 'sam'; }), await re(e => { e.body.device.did = 'd_' + rnd(18).slice(0, 22); e.by = e.body.device.did; })];
    t('a genesis names all nine scopes and no other, starts automatic, and its keys are points on the curve and hash to its device id', gBad.every(c => c === 'format') && (await re(() => {})) === 'ok', gBad.join(' '));
    t('reduce() changes nothing it is given and answers the same for the same', keys.canon(w.state) === keys.canon(await log.verify(w.entries, w.tid)) && keys.canon(await log.reduce(w.state, good)) === keys.canon(await log.reduce(w.state, good)));
  }

  /* --------------------------------------------- forks and rollbacks --------------------------------------------- */
  {
    const w = await team(), sam = await w.member(['bookings']), base = w.state, common = [...w.entries];
    const a1 = await w.make(w.admin, 'settings', { admit: 'strict' }), b1 = await w.make(w.admin, 'terms', { v: 'fork' });
    const A = await log.reduce(base, a1), B = await log.reduce(base, b1);
    const b2 = await log.append(B, sam.d, 'leave', {}, B.at + 10);
    t('a fork: two histories from one place have different heads at the same number', A.n === B.n && A.head !== B.head);
    t('a fork: an entry from the other history does not fit on this device\'s head', (await code(() => log.reduce(A, b2))) === 'chain' && (await code(() => log.reduce(B, b2))) === 'ok');
    t('a fork: both histories verify by themselves, so a device must hold on to the head it saw', (await code(() => log.verify([...common, a1], w.tid))) === 'ok' && (await code(() => log.verify([...common, b1, b2], w.tid))) === 'ok' && (await keys.hashOf([...common, b1, b2][A.n])) !== A.head);
    const rolled = await log.verify(common, w.tid);
    t('a rollback: a shorter log verifies, but ends below the device\'s number, and its head at that number is not there', rolled.n < A.n && common[A.n] === undefined);
    t('an entry cannot be left out of the middle, nor two swapped', (await code(() => log.verify([common[0], ...common.slice(2), a1], w.tid))) === 'chain' && (await code(() => log.verify([common[0], common[2], common[1]], w.tid))) === 'chain' && (await code(() => log.verify([], w.tid))) === 'chain');
  }

  /* ----------------------------------- needs(), holders(), recipient(), checkWrap() ----------------------------------- */
  {
    const w = await team(), key = s => s + '|' + 1;
    const all = log.needs(w.state, []);
    t('needs(): at the genesis, every scope for the admin\'s device and for the recovery key', all.length === 2 * SCOPES.length && SCOPES.every(s => all.some(n => n.s === s && n.e === 1 && n.to === w.admin.did) && all.some(n => n.s === s && n.e === 1 && n.to === 'recovery')));
    t('needs(): what is there already is not asked for again', log.needs(w.state, all.filter(n => n.to === 'recovery')).every(n => n.to === w.admin.did) && log.needs(w.state, all).length === 0);
    const sam = await w.member(['bookings', 'crew']), kim = await w.invite(['gear'], { link: true });
    const have = all, n2 = log.needs(w.state, have);
    t('needs(): a new member\'s device needs the team scope and its pages; an open link needs its invitation\'s scopes', same(n2.filter(n => n.to === sam.d.did).map(n => n.s), ['team', 'bookings', 'crew', 'clients']) && same(n2.filter(n => n.to === 'link:' + kim.mid).map(n => n.s), ['team', 'gear']) && n2.length === 6);
    t('holders(): the devices of members who hold the scope, the recovery key, and open links that carry it', same(log.holders(w.state, 'crew'), [w.admin.did, sam.d.did].sort().concat('recovery')) && same(log.holders(w.state, 'gear'), [w.admin.did, 'recovery', 'link:' + kim.mid]) && same(log.holders(w.state, 'money'), [w.admin.did, 'recovery']) && same(log.holders(w.state, 'nope'), []));
    t('recipient(): the dh key to wrap for: a device, the recovery key, an open link; null for anything else', log.recipient(w.state, sam.d.did).dh === sam.d.pub.dh && log.recipient(w.state, 'recovery').dh === w.rec.pub.dh && log.recipient(w.state, 'link:' + kim.mid).dh === kim.link.pub.dh
      && log.recipient(w.state, 'link:' + sam.mid) === null && log.recipient(w.state, 'd_' + rnd(18).slice(0, 22)) === null && log.recipient(w.state, 'link:__proto__') === null);
    t('scopesOf(), roleOf(), memberOf(): nothing for a device the log does not hold', same(log.scopesOf(w.state, 'd_x'), []) && log.roleOf(w.state, 'd_x') === null && log.memberOf(w.state, 'd_x') === null && log.memberOf(w.state, 'recovery') === null);
    await w.add(w.admin, 'pages', { mid: sam.mid, pages: ['bookings'] });
    const k2 = await w.rotate(w.admin, 'crew'); w.ring.crew.keys[2] = k2.key;
    await w.add(w.admin, 'pages', { mid: sam.mid, pages: ['bookings', 'crew'] });
    const n3 = log.needs(w.state, []).filter(n => n.to === sam.d.did && n.s === 'crew');
    t('needs(): a device new to a scope needs its older epochs too, to read what is already there', same(n3.map(n => n.e), [1, 2]));
    // wraps, as the server and a receiving device judge them unopened
    const mk = (s, e, to, by = w.admin, tid = w.tid) => keys.wrap({ tid, s, e, key: w.ring[s].keys[e], blind: w.ring[s].blind, to, toDh: log.recipient(w.state, to) ? log.recipient(w.state, to).dh : sam.d.pub.dh, by });
    const cw = async wrap => { try { return (await log.checkWrap(w.state, wrap)) === true ? 'ok' : 'not true'; } catch (e) { return e && e.name === 'OrgLogError' ? e.code + '/' + e.why : 'threw ' + (e && e.message); } };
    const good = await mk('crew', 2, sam.d.did);
    t('checkWrap(): a wrap by a holder, for a holder, of an epoch the scope has had, signed by its sender', (await cw(good)) === 'ok' && (await cw(await mk('crew', 1, sam.d.did))) === 'ok' && (await cw(await mk('team', 1, 'recovery'))) === 'ok' && (await cw(await mk('gear', 1, 'link:' + kim.mid))) === 'ok');
    t('checkWrap(): refused when its recipient does not hold the scope', (await cw(await mk('money', 1, sam.d.did))) === 'bad-wrap/writer' && (await cw(await mk('crew', 1, 'link:' + kim.mid))) === 'bad-wrap/writer');
    t('checkWrap(): refused when its sender does not hold the scope, or is no device of the team (a signature by a non-holder)', (await cw(await mk('gear', 1, w.admin.did, sam.d))) === 'bad-wrap/writer' && (await cw(await mk('crew', 2, sam.d.did, await dev()))) === 'bad-wrap/writer');
    w.ring.crew.keys[3] = keys.newScope().key;
    t('checkWrap(): refused for an epoch the scope has not had', (await cw(await mk('crew', 3, sam.d.did))) === 'bad-wrap/writer' && (await cw({ ...good, e: 0 })) === 'bad-wrap/writer');
    const stranger = await dev(), bytes = keys.b64u.dec(good.ct); bytes[100] ^= 1;
    const resign = async (wrap, by) => ({ ...wrap, sig: await by.sign('wrap', { t: w.tid, s: wrap.s, e: wrap.e, to: wrap.to, by: wrap.by, h: keys.b64u.enc(await keys.sha256(keys.b64u.dec(wrap.ct))) }) });
    t('checkWrap(): refused when its bytes were altered, or another key signed it under the sender\'s name', (await cw({ ...good, ct: keys.b64u.enc(bytes) })) === 'bad-wrap/sig' && (await cw(await resign(good, stranger))) === 'bad-wrap/sig' && (await cw(await resign(good, w.admin))) === 'ok');
    t('checkWrap(): refused when it was made for another team, scope, epoch or recipient than it says', (await cw(await mk('crew', 2, sam.d.did, w.admin, 't_' + rnd(18).slice(0, 22)))) === 'bad-wrap/sig' && (await cw({ ...good, s: 'bookings' })) !== 'ok' && (await cw({ ...good, e: 1 })) !== 'ok' && (await cw({ ...good, to: w.admin.did })) === 'bad-wrap/sig');
    t('checkWrap(): refused when its header names another scope or epoch than its row, though the sender signed it so', (await cw(await resign({ ...good, e: 1 }, w.admin))) === 'bad-wrap/writer' && (await cw(await resign({ ...good, s: 'bookings' }, w.admin))) === 'bad-wrap/writer' && (await cw(await resign({ ...good, ct: keys.b64u.enc(keys.b64u.dec(good.ct).subarray(3)) }, w.admin))) === 'bad-wrap/writer' && (await cw({ s: 'crew' })) === 'bad-wrap/writer');
    await w.add(w.admin, 'pages', { mid: sam.mid, pages: ['bookings', 'crew', 'venues'] });
    const crew1 = await mk('crew', 1, sam.d.did), venues1 = await mk('venues', 1, sam.d.did);
    t('checkWrap(): a wrap of one scope\'s key relabelled as another scope the recipient holds, and signed so by its sender, is refused by its header alone', (await cw(await resign({ ...crew1, s: 'venues' }, w.admin))) === 'bad-wrap/writer' && (await cw(venues1)) === 'ok' && (await cw(await resign(crew1, w.admin))) === 'ok');
    t('a link\'s proof checks with the link\'s key, for its team, member, device and place, and nothing else', await keys.verify(kim.link.pub.sign, 'link', { t: w.tid, mid: kim.mid, did: sam.d.did, prev: w.state.head }, await log.linkProof(kim.link.device, { tid: w.tid, mid: kim.mid, did: sam.d.did, prev: w.state.head })));
  }

  /* ------------------- how long a guest is in (B2: the owner's decision of 10 December 2026) ------------------- */
  // At most 45 days from the entry that gives or moves the end; an entry signed before the change could name 90, and
  // stands (a log is never rewritten), and a later change that keeps such an end as it is is taken too.
  {
    const w = await team(), cut = LIMITS.guestDaysCut || Date.UTC(2026, 11, 10); // (the fallback: so a build before the change fails these as FAIL lines)
    const body = (at, days, mid = newMid()) => ({ mid, ah: newAh(), pages: ['gear'], exp: at + 7 * DAY, role: 'guest', until: at + days * DAY });
    t('a guest is in for at most 45 days now, 90 for an entry signed before the change, and a team has up to 10 guests at once', LIMITS.guestDays === 45 && LIMITS.guestDaysWas === 90 && LIMITS.guestsFree === 10 && Number.isSafeInteger(LIMITS.guestDaysCut) && w.state.at < cut);
    const at0 = w.state.at + 1000;
    await twin('a guest\'s invitation signed before the change may name up to 90 days, as it could then', 'expired', w.says(w.admin, 'invite', body(at0, 91), { at: at0 }), w.says(w.admin, 'invite', body(at0, 60), { at: at0 }));
    const old = body(at0, 60); await w.add(w.admin, 'invite', old, { at: at0 });
    const atC = cut + 1000;
    await twin('after the change a guest\'s invitation names at most 45 days (expired)', 'expired', w.says(w.admin, 'invite', body(atC, 46), { at: atC }), w.says(w.admin, 'invite', body(atC, 45), { at: atC }));
    const keep = until => ({ mid: old.mid, pages: ['gear', 'crew'], role: 'guest', until });
    await twin('…a change that keeps an older guest\'s end as it was is taken though it is more than 45 days away; moving that end is held to 45 days', 'expired', w.says(w.admin, 'pages', keep(old.until + 1), { at: atC }), w.says(w.admin, 'pages', keep(old.until), { at: atC }));
    await twin('…and an extension is at most 45 days from the entry that gives it', 'expired', w.says(w.admin, 'pages', keep(atC + 45 * DAY + 1), { at: atC }), w.says(w.admin, 'pages', keep(atC + 45 * DAY), { at: atC }));
  }
  return { results: R, life, state: theirs };
}
module.exports = { cases, MODULES };

/* ------------------------------------------------------ the run ------------------------------------------------------ */
// js/org/ as Node reads it: a copy beside a package.json that says its files are modules.
function nodeCopy(root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-org-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const f of fs.readdirSync(path.join(root, 'js/org'))) if (f.endsWith('.js')) fs.copyFileSync(path.join(root, 'js/org', f), path.join(dir, f));
  return dir;
}
// The same cases bundled as Wrangler bundles the Worker, and run in workerd.
async function inWorkerd(root, fn, mods, arg) {
  const NM = path.join(REPO, 'cloudflare/node_modules');
  if (!fs.existsSync(path.join(NM, 'miniflare'))) return null;
  const esbuild = require(path.join(NM, 'esbuild')), { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  const entry = `${mods.map(m => `import * as ${m} from ${JSON.stringify(path.join(root, 'js/org', m + '.js'))};`).join('\n')}
const cases = ${fn.toString()};
export default { async fetch(request) { try { return Response.json(await cases({ ...(await request.json()), mods: { ${mods.join(', ')} } })); } catch (e) { return Response.json({ crashed: String(e && e.stack || e) }); } } };`;
  const out = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: 'js' }, bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent' });
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: out.outputFiles[0].text, compatibilityDate: '2026-10-01' }));
  try { return await (await mf.dispatchFetch('http://x/', { method: 'POST', body: JSON.stringify(arg) })).json(); } finally { await mf.dispose(); }
}
module.exports.nodeCopy = nodeCopy; module.exports.inWorkerd = inWorkerd;

if (require.main === module) (async () => {
  const report = (where, res) => { if (!res || res.crashed) return ok(`[${where}] the cases ran`, false, res ? res.crashed : 'no answer'); for (const [name, passed, extra] of res.results) ok(`[${where}] ${name}`, passed, extra); };
  // nothing on the start-up path reaches js/org/, and K's files import only proto.js and each other
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const imports = src => [...src.matchAll(/(?:^|[\s;])import\s*(?:[\w*{}\s,$]+from\s*)?['"]([^'"]+)['"]/g), ...src.matchAll(/(?:^|[\s;])export\s*[\w*{}\s,$]+from\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
  const outside = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f).concat(fs.readdirSync(path.join(ROOT, 'js/pages')).filter(f => f.endsWith('.js')).map(f => 'js/pages/' + f), ['sw.js']);
  // js/pages/team.js is an organisation module that lives beside the pages (the Team page): it may import js/org/,
  // and nothing outside js/org/ may import it statically (js/org/shell.js reaches it by import() only).
  const ORG_PAGES = ['js/pages/team.js'];
  const reach = outside.filter(f => !ORG_PAGES.includes(f) && imports(read(f)).some(i => /(^|\/)org\//.test(i)));
  ok('no module outside js/org/ imports one inside it statically (organisation code is reached by import() only)', reach.length === 0, reach.join(', '));
  const teamPage = outside.filter(f => !ORG_PAGES.includes(f) && imports(read(f)).some(i => /(^|\/)pages\/team\.js$|^\.\/team\.js$/.test(i)));
  ok('…and no module outside js/org/ imports the Team page statically', teamPage.length === 0, teamPage.join(', '));
  const html = read('index.html');
  ok('index.html preloads and loads nothing from js/org/', !/js\/org\//.test(html));
  const mine = ['keys', 'log', 'envelope', 'merge3', 'split', 'shape'], allowed = ['proto', 'frameio', ...mine].map(m => './' + m + '.js');
  const strays = mine.flatMap(m => imports(read(`js/org/${m}.js`)).filter(i => !allowed.includes(i)).map(i => m + ' → ' + i));
  ok('keys, log, envelope, merge3, split and shape import proto.js, frameio.js (what a Frame.io link is) and each other, and nothing else', strays.length === 0, strays.join(', '));
  ok('…and frameio.js imports nothing at all', imports(read('js/org/frameio.js')).length === 0, imports(read('js/org/frameio.js')).join(', '));
  const nodeOnly = mine.filter(m => /\bBuffer\b|\brequire\(|node:|\bprocess\.|\bwindow\b|\bdocument\b|localStorage|indexedDB|Date\.now\(|Math\.random\(/.test(read(`js/org/${m}.js`).replace(/\/\/.*$/gm, '')));
  ok('…and use no Node-only name, no DOM, no storage, no clock and no Math.random', nodeOnly.length === 0, nodeOnly.join(', '));
  ok('log.js is pure: no randomness and no crypto of its own (it signs and checks through keys.js)', !/getRandomValues|crypto\.subtle|subtle\(\)/.test(read('js/org/log.js')));

  // Node
  const dir = nodeCopy(ROOT), base = pathToFileURL(dir).href + '/';
  let node;
  try { node = await cases({ base }); report('node', node); } catch (e) { ok('[node] the cases ran', false, e && e.stack); }
  // Chromium, through the test page (the page's own Content-Security-Policy applies to the modules it imports)
  const { chromium } = require('playwright');
  const browser = await chromium.launch(), errors = [];
  let chrome;
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    chrome = await page.evaluate(cases, { base: BASE + 'js/org/', life: node && { ...node.life, from: 'Node' } });
    report('chromium', chrome);
  } catch (e) { ok('[chromium] the cases ran', false, e && e.stack); }
  await browser.close();
  ok('no script errors in the page', errors.length === 0, errors.join(' | '));
  // workerd
  try {
    const worker = await inWorkerd(ROOT, cases, ['proto', 'keys', 'log'], { life: chrome && { ...chrome.life, from: 'Chromium' } });
    if (worker === null) ok('[workerd] the cases ran', false, 'needs Wrangler\'s runtime: npm ci --prefix cloudflare');
    else {
      report('workerd', worker);
      // …and round the circle: Node verifies the log workerd made
      if (worker.life) report('node', await cases({ base, only: true, life: { ...worker.life, from: 'workerd' } }));
    }
  } catch (e) { ok('[workerd] the cases ran', false, e && e.stack); }
  fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.log('FAIL the spec crashed — ' + (e && e.stack)); process.exit(1); });
