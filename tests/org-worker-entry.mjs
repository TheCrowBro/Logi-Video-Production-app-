// The Worker as the organisation specs run it (tests/org-harness.cjs bundles this file with esbuild, as Wrangler
// bundles cloudflare/worker.mjs, and runs it in workerd through Miniflare). It is cloudflare/worker.mjs itself, plus a
// few things that exist only here and are never published:
//   X-Test-IP          a request's internet address, so each device, socket and browser context can have its own
//                      (live, Cloudflare sets CF-Connecting-IP and a visitor cannot)
//   X-Test-Place       a request's country and region, as Cloudflare gives them in request.cf ('GB-ENG')
//   POST /_test/set    { skew, vars, limits, reset, anyPlace, fail }: the server's clock, its ORG switches and other variables, and
//                      limits made small enough to reach (cloudflare/org/secrets.mjs `testing`: the one seam);
//                      { r2Wait: ms }: each list of the bucket a team's object makes waits that long first, so a spec
//                      can send a request while the object waits on R2 (as a slow bucket would let it);
//                      { slow: { op, ms } }: every team's object answers the Worker's operation of that name that much later;
//                      { slowMail: { op, ms } }: the same of every address's object;
//                      { slowSeal: ms }: a person the staff list's provider sends waits that long between being sealed and
//                      being written, so a spec can change something in that gap (B6: scim.mjs scimStore());
//                      { fail: ['mailbox:role'] }: an address's object fails at the operation of that name
//   GET  /_test/peek   ?team=<tid> | ?mailbox=<ah> | ?trial=<th> | ?domain=<name> (its lock) | ?meter=1: what an object holds, read without
//                      creating anything; ?name=<address>: an address's trial name
//   GET  /_test/calls  → { team, mailbox }: how often any team's object, and any address's or routing number's, was called
//   POST /_test/alarm  ?team=<tid> | ?mailbox=<ah> | ?meter=1: runs that object's alarm now
//   POST /_test/cpu    { entries, wraps }: reduce() over the entries and checkWrap() over the wraps, timed inside workerd
//   POST /_test/hooks  { mayWrite, maySeat, seats, state, quota, ent, alarmFails, reset }: stands in for S2 through the same `hooks`
//                      object S2 fills (cloudflare/org/index.mjs), so S1's read-only and seat rules can be met before
//                      billing exists
//   GET  /_test/bucket ?prefix=: the keys in the file bucket; POST ?key=: an object put there by hand
//   POST /_test/token  { token } → { payload }: a token as the server reads it; { payload } → { token }: one signed with that payload
//   POST /_test/sso    { tid, setup, meta, secret } → { rid, cfg }: a company sign-in setup put in place as the live one, as if
//                      an admin had saved, tested and turned it on (B6). peek of a team shows what it holds of it: `sso`,
//                      `ssoNext`, `ssoTest`, `ssoFail`, `jwks` (whose keys), `ssoMails`, `rid`, `ssoIds`, and `ssoback` without what is sealed
//   GET  /_test/rid    ?rid=: the team a routing number names, as the Worker looks it up; POST /_test/sso { tid, rid: true } makes a team its own,
//                      { tid, link: ah } links an address to a company account, { tid, back: [[h, exp], …] } leaves hand-backs waiting,
//                      { tid, used: true }: a team that may have something at Auth0 (peek's `samlUsed`); peek's `samlTold`: what the sign-in told the setup of since the object woke;
//                      { tid, nobody: true }: the primary admin's address is not known, as after a step-down until the heir signs in;
//                      { tid, clear: true } takes the live setup away, as an admin's Remove does; { tid, answer: { state, path, code, iss,
//                      error } } takes a provider's answer to its end for a test or the live setup, and lets nobody in: → { test, why,
//                      email }; { tid, freshen: true } reads the live setup's document again if it is a day old
//   POST /_test/setuphash  a setup → { v }: which setup it is (ssosetup.mjs setupHash())
//   POST /_test/ask    { tid | rid | ah | meter: true, op, body }: an operation of a team's object, a routing number's, an address's or the Meter, asked straight, as
//                      only the Worker can: for the checks an object makes again after the Worker's own
//   POST /_test/scim   { tid, late?: id, undone?: mid, demoted?: mid } → { rows, kv, counted }: what a team
//                      holds of the staff list (B6: scim.mjs), its rows and its values. `late`: a row read once and written,
//                      written again and deleted as it was read, and written once more with the token switched off meanwhile →
//                      `late`, the answers. `undone`: a batch of the log that makes this member a plain one, and fails before
//                      it is stored → `undone`: { failed, held }, whether they are held after it. `demoted`: scimDemoted()
//                      asked by itself. peek of a team shows the same `held`,
//                      `told`, `scim`, `scimOff`, `scimSet` and `scimMiss`, and `scimUsers`, the rows
//   POST /_test/trial-clear ?name=<address>: lets the address's trial name start a trial again, as the owner's
//                      `allow-start` does (cloudflare/org/admin.mjs), without the owner's signature
//   POST /_test/bill   ?team=<tid> { sub, set }: changes fields of one subscription in a team's billing record, as no
//                      route can (a state an older server could leave behind, to show a guard that stands against it)
//   POST /_test/old    ?team=<tid>: the team as one made before the cancellation queue, the staff list and the later
//                      indexes, woken afresh: they are dropped, and the object has not yet made them again; with
//                      &index=1 the team keeps its unread counts, found by the index they had first
//   GET  /_test/puts   ?team=<tid>: each table whose rows this team has changed in place → { keys, was, now }: a row of
//                      made-up values and the same row written a second time (nothing is kept)
//   POST /_test/flush  ?within=<ms>: runs now every team's alarm that is set to go off within that many milliseconds
//                      (the ones a change sets a second or two ahead), as Cloudflare would have run it by then; again
//                      for any that sets another, until none is left. A spec that moves the server's clock calls it
//                      first, so that no such alarm goes off later, by the moved clock, in the middle of what the
//                      spec measures next (rulings-7, 15).
//
// As on Cloudflare, a team's alarm never runs twice at once: /_alarm, /_test/flush and the runtime's own alarm take
// turns (one alarm at a time, in the order they came).
import worker, { Team as RealTeam, Mailbox as RealMailbox, Meter as RealMeter } from '../cloudflare/worker.mjs';
import { testing, stubOf, call, team, mailbox, trialName, thOf, ahOf, domOf, trialbox, meter, signToken, readToken, linkSet, subOf, appOf } from '../cloudflare/org/secrets.mjs';
import { hooks } from '../cloudflare/org/index.mjs';
import { load, save } from '../cloudflare/org/billing.mjs';
import { newCfg, sealSecret, startFlow, finishFlow } from '../cloudflare/org/oidc.mjs';
import { teamOfRid } from '../cloudflare/org/rid.mjs';
import { setupHash } from '../cloudflare/org/ssosetup.mjs';
import { mailDomain } from '../cloudflare/org/policy.mjs';
import { reduce, checkWrap } from '../js/org/log.js';
const standIn = { ...hooks };
testing.anyPlace = true; // the local runtime places no object in a jurisdiction: ORG_PLACE=auto is allowed here, and only here

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tables = o => [...o.state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'")].map(r => r.name);
const rows = (o, q, ...a) => [...o.state.storage.sql.exec(q, ...a)];

// When each team's alarm is set to go off (real time), as its object last set it: for /_test/flush.
const alarms = new Map();
// How long a team's object waits before each list of the bucket (/_test/set r2Wait); 0: not at all.
let r2Wait = 0;
// Calls to an object that fail, as a busy or broken object answers (/_test/set fail: ['check-report'] for the Meter's
// operation of that name, 'team:check' for every team's): answered 500, the object never reached.
let failing = new Set();
let slow = null; // (/_test/set slow)
const asked = { team: 0, mailbox: 0 }; // (/_test/calls)
let slowMail = null; // (/_test/set slowMail)
let slowSeal = 0; // (/_test/set slowSeal)
const SCIM_KV = ['scim', 'scimOff', 'scimAt', 'scimSet', 'scimMiss', 'scimSaid', 'held', 'told', 'rid'];
const fails = (o, request) => { const op = new URL(request.url).pathname.slice(1); return failing.has(o + op) ? json({ error: 'server' }, 500) : null; };
const slowBucket = b => new Proxy(b, { get(o, k) { const v = o[k]; if (k === 'list') return async (...a) => { if (r2Wait) await new Promise(r => setTimeout(r, r2Wait)); return v.apply(o, a); }; return typeof v === 'function' ? v.bind(o) : v; } });
// The objects, each with more addresses of its own: /_alarm runs its alarm, /_due runs it if it goes off soon,
// /_peek reads what it holds.
export class Team extends RealTeam {
  constructor(state, env) {
    super(state, env);
    if (env.ORG_FILES) this.env = new Proxy(env, { get: (o, k) => (k === 'ORG_FILES' ? slowBucket(o.ORG_FILES) : o[k]) });
    const st = state.storage, key = state.id.toString(), set = st.setAlarm.bind(st), del = st.deleteAlarm.bind(st);
    try { st.setAlarm = (at, o) => { alarms.set(key, Number(at)); return set(at, o); }; st.deleteAlarm = o => { alarms.delete(key); return del(o); }; } catch { /* then flush finds nothing */ }
  }
  // What this object's own queries read and write (peek's `tally`): rows read and written as Cloudflare bills them (an
  // index row counts too; its alarms, one more each, do not come this way), and the bytes of blobs loaded into memory. Every query the object makes goes through `sql`, and is read whole there, as the object reads it.
  get sql() {
    const real = this.state.storage.sql, t = this.tally || (this.tally = { rows: 0, bytes: 0, written: 0 }), put = this.puts || (this.puts = new Set());
    return this.sqlT || (this.sqlT = { exec: (q, ...a) => { const c = real.exec(q, ...a), out = [...c]; t.rows += c.rowsRead || 0; t.written += c.rowsWritten || 0; if (/ON CONFLICT .* excluded\./.test(q)) put.add(q); for (const r of out) for (const v of Object.values(r)) if (v instanceof ArrayBuffer) t.bytes += v.byteLength; return out; } });
  }
  // What the sign-in told the SAML setup of (peek's `samlTold`), beside what it does with it.
  samlSeen(rec, sub, test) { (this.samlTold || (this.samlTold = [])).push(['seen', sub, !!test]); return super.samlSeen(rec, sub, test); }
  samlLast(rec, why) { (this.samlTold || (this.samlTold = [])).push(['last', why]); return super.samlLast(rec, why); }
  // The staff list's store, with a wait (`slowSeal`) where a slow seal would leave a gap: before each write joins the queue.
  scimStore(cred) { return super.scimStore.call(slowSeal ? new Proxy(this, { get: (o, k) => (k === 'serial' ? async fn => { await new Promise(r => setTimeout(r, slowSeal)); return o.serial(fn); } : o[k]) }) : this, cred); }
  // One alarm at a time, whoever asks for it.
  alarm() { const run = () => super.alarm(); const p = (this.alarmQ || Promise.resolve()).then(run, run); this.alarmQ = p.catch(() => {}); return p; }
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (!p.startsWith('/_')) { this.calls = (this.calls || 0) + 1; asked.team++; } // how often the Worker called this object (it must not, for a socket without a ticket)
    const failed = fails('team:', request); if (failed) return failed;
    if (slow && p === '/' + slow.op) await new Promise(r => setTimeout(r, slow.ms));
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true, next: await this.state.storage.getAlarm() }); }
    if (p === '/_due') {
      // As the runtime does it: the alarm runs, and is then gone unless the run set another.
      const at = await this.state.storage.getAlarm(), within = Number(new URL(request.url).searchParams.get('within')) || 0;
      if (at === null || at > Date.now() + within) { if (at === null) alarms.delete(this.state.id.toString()); return json({ ran: false }); }
      await this.alarm(); if ((await this.state.storage.getAlarm()) === at) await this.state.storage.deleteAlarm();
      return json({ ran: true });
    }
    if (p === '/_bill') {
      const b = await request.json(), face = this.face(), bill = load(face), s = bill.subs[b.sub];
      if (!s && b.frames) { this.billFrames(); return json({ ok: true }); }
      if (!s) return json({ error: 'not-found' }, 404);
      for (const [k, v] of Object.entries(b.set || {})) { if (v === null) delete s[k]; else s[k] = v; }
      save(face, bill);
      if (b.frames) this.billFrames(); // (`frames`: the sockets told, as a real billing change does)
      return json({ ok: true, sub: s });
    }
    if (p === '/_policy') { // B6 A4: POST { put } stores a policy as the route will (one with `ssoOnly`); `stand`: a domain proven and a company sign-in live beside it, which company sign-in only needs to hold (one nobody there uses covers nobody); → what policyFor gives inside the Worker, and the stored value
      const b = await request.json().catch(() => ({}));
      if (b.put !== undefined) this.put('policy', b.put);
      if (b.stand) { this.put('domains', { [b.stand]: { tok: 'test', at: 0, how: 'dns', proven: 1, next: Date.now() + testing.skew + 3650 * 86400e3 } }); this.put('sso', { provider: 'okta', issuer: 'https://idp.' + b.stand, clientId: 'test', cfg: 'f'.repeat(32), at: 0 }); }
      return json({ policyFor: this.op_policyFor({ ah: b.ah }), stored: this.policy() });
    }
    if (p === '/_domains') { // B6 B1: what company sign-in asks inside the Worker of each (cleaned) address, which no route names
      const b = await request.json().catch(() => ({}));
      return json({ proven: this.provenDomains(), forEmail: (b.emails || []).map(e => this.ssoProven(mailDomain(e))) });
    }
    if (p === '/_sso') { // B6 B2: a live company sign-in put in place, or (`rid`) the team's routing number made
      const b = await request.json();
      if (b.link) { const live = this.kv('sso'); this.sql.exec('INSERT OR REPLACE INTO sso_ids VALUES (?, ?, ?, ?, ?, ?, ?)', 'k|' + b.link, live ? await linkSet(live) : 'ls', b.link, 0, 0, 'd', b.days || null); return json({ ok: true }); } // a person linked through the live setup (`days`: the length their company sent)
      if (b.keys) { this.ssoKeys().put('jwks:' + b.keys, { keys: [] }); return json({ ok: true }); }
      if (b.start) { const rec = this.ssoLive(); return json(await startFlow(this.env, { rid: await this.rid(true), setup: rec, meta: rec.meta, device: b.start, back: 'web', email: '', prompt: '', ...(await this.ssoAges(rec)) })); } // somebody's sign-in, no test → { url, … }
      if (b.back) { for (const [h, exp] of b.back) this.sql.exec('INSERT INTO ssoback VALUES (?, ?, ?, ?, ?, ?, ?)', h, exp, 'test', 0, 0, null, ''); return json({ ok: true }); }
      if (b.clear) { this.put('sso', null); return json({ ok: true }); }
      if (b.nobody) { this.put('admin', null); return json({ ok: true }); }
      if (b.used) { this.put('samlUsed', true); return json({ ok: true }); }
      if (b.freshen) { await this.ssoFreshen(); return json({ ok: true }); }
      if (b.answer) {
        const a = b.answer, { test, rec } = await this.ssoPick(a.state); let out = null, why = '';
        try { if (!rec) why = 'off'; else out = await finishFlow(this.env, { ...a, setup: rec, meta: rec.meta, secret: await this.ssoSecret(rec), once: () => true, cache: this.ssoKeys(), isProvenDomain: d => this.ssoProven(d) }); } catch (e) { if (!e.why) throw e; why = e.why; }
        if (test) why = await this.ssoTested(a.state, out ? { email: out.email, days: out.days, aat: out.aat, k: await subOf(this.env, out.iss, await appOf(rec), out.sub) } : { why }); else if (rec) await (why ? this.ssoBroken(rec, why) : this.ssoWorks(rec));
        return json({ test, why, email: out ? out.email : null });
      }
      const rid = await this.rid(true); if (b.rid) return json({ rid });
      const cfg = b.setup.cfg || (await newCfg(b.setup.provider, b.setup.clientId)), t = Date.now() + testing.skew;
      this.put('sso', { ...b.setup, cfg, secret: b.secret ? await sealSecret(this.env, this.tid || this.kv('tid'), b.secret) : null, meta: b.meta, metaAt: t, testedAt: t, testedBy: 'test', at: t - 1, by: 'test', sig: 'test' }); // (`at` just before: an admin's change in this same millisecond is later than it, not a replay)
      return json({ rid, cfg });
    }
    if (p === '/_scim') { // B6: the staff list, as /_test/scim says
      const b = await request.json(); this.tid = b.tid; const more = {};
      if (b.demoted) { const after = []; this.state.storage.transactionSync(() => this.scimDemoted(b.demoted, after)); for (const f of after) f(); }
      if (b.undone) {
        const st = this.log(); let failed = false;
        try { await this.commit({ x: {}, t: Date.now() + testing.skew, st0: st, st, entries: [], tx: [() => this.scimDemoted(b.undone), () => { if (!this.isHeld(b.undone)) throw new Error('not held in it'); throw new Error('undone'); }], after: [], claims: [], invites: [], wraps: [], bundle: null, d: this.daily(), added: 0 }); } catch (e) { failed = e.message; }
        more.undone = { failed, held: this.isHeld(b.undone) };
      }
      if (b.late) {
        const rec = this.kv('scim'), s = this.scimStore({ rid: this.kv('rid'), hash: rec.hash }), r = await s.get(b.late), f = { key: r.u.userName.toLowerCase(), address: '', was: '', change: '', moved: false }, u = externalId => ({ ...r.u, externalId });
        more.late = [await s.save(r, u('one'), f), await s.save(r, u('two'), f), await s.remove(r, f)]; const now = await s.get(b.late); this.put('scim', null);
        more.late.push(await s.save(now, u('three'), f).catch(e => ({ code: e.code }))); this.put('scim', rec);
      }
      return json({ rows: rows(this, 'SELECT * FROM scim_users ORDER BY at, id'), kv: Object.fromEntries(SCIM_KV.map(k => [k, this.kv(k)])), counted: this.daily().n, ...more });
    }
    if (p === '/_puts') { // each row changed in place that this object has written: every column its table has now, before and after a second write of the same key, in a transaction taken back
      const out = {}, sql = this.state.storage.sql, undo = new Error('undo');
      for (const q of this.puts || []) {
        const [, name, cols, key] = /INTO (\w+) \(([^)]*)\).*CONFLICT \(([^)]*)\)/.exec(q), named = cols.split(', '), keys = key.split(', '), args = n => named.map((c, i) => (keys.includes(c) ? '_' + c : n + i)), at = keys.map(k => k + ' = ?').join(' AND ');
        const read = () => rows(this, 'SELECT * FROM ' + name + ' WHERE ' + at, ...keys.map(k => '_' + k))[0];
        try { this.state.storage.transactionSync(() => { sql.exec(q, ...args(100)); const was = read(); sql.exec(q, ...args(200)); out[name] = { keys, was, now: read() }; throw undo; }); } catch (e) { if (e !== undo) throw e; }
      }
      return json(out);
    }
    if (p === '/_old' && new URL(request.url).searchParams.get('index')) { // as a team whose kept counts are found by the index they had first
      for (const q of ['DROP INDEX IF EXISTS unread_by_room', 'CREATE INDEX unread_room ON unread (room, lo)']) this.state.storage.sql.exec(q);
      this.indexed = false; return json({ ok: true });
    }
    if (p === '/_old') { // as a team made before the cancellation queue, the unread counts and the later indexes, woken afresh (nothing has run indexes())
      for (const q of ['DROP TABLE IF EXISTS cancelq', 'DROP TABLE IF EXISTS unread', 'DROP TABLE IF EXISTS scim_users', 'DROP INDEX IF EXISTS wraps_did', 'DROP INDEX IF EXISTS tickets_kind']) this.state.storage.sql.exec(q);
      try { this.state.storage.sql.exec('ALTER TABLE joins DROP COLUMN via'); } catch { /* it has none */ }
      this.indexed = false;
      return json({ ok: true, tables: tables(this) });
    }
    if (p === '/_peek') {
      const t = tables(this); if (!t.includes('kv')) return json({ exists: false, tables: t, calls: this.calls || 0 });
      const kv = k => { const r = rows(this, 'SELECT v FROM kv WHERE k = ?', k)[0]; return r ? JSON.parse(r.v) : null; }, st = kv('state');
      const count = Object.fromEntries(t.filter(n => n !== 'kv').map(n => [n, rows(this, 'SELECT COUNT(*) AS n FROM ' + n)[0].n]));
      return json({ exists: true, calls: this.calls || 0, chk: kv('chk'), counted: this.mem ? this.mem.n : (kv('daily') || { n: 0 }).n, writes: this.mem ? this.mem.w || 0 : 0, tables: t, count, made: kv('made'), usage: kv('usage'), counter: kv('counter'), daily: kv('daily'), gone: kv('gone'), going: kv('going'), pausedAt: kv('pausedAt'), unsoldAt: kv('unsoldAt'), admin: !!kv('admin'), notes: kv('notes'), brake: kv('brake'), tally: { ...(this.tally || { rows: 0, bytes: 0 }) },
        head: st ? { n: st.n, h: st.head } : null, ended: st ? st.ended : null, sockets: this.state.getWebSockets().length, alarm: await this.state.storage.getAlarm(),
        devs: t.includes('devs') ? rows(this, 'SELECT did, mid, kind, seen, since, out FROM devs') : [], rds: t.includes('devs') ? Object.fromEntries(rows(this, 'SELECT * FROM devs').map(r => [r.did, r.rd === undefined ? null : r.rd])) : {}, handover: kv('handover'), adminsAt: kv('adminsAt'), domains: kv('domains'), sso: kv('sso'), ssoNext: kv('ssoNext'), samlUsed: kv('samlUsed'), samlTold: this.samlTold || [], ssoTest: kv('ssoTest'), ssoFail: kv('ssoFail'), jwks: rows(this, "SELECT k FROM kv WHERE k LIKE 'jwks:%'").map(r => r.k), ssoMails: kv('ssoMails'), rid: kv('rid'), ...Object.fromEntries(SCIM_KV.map(k => [k, kv(k)])), scimUsers: t.includes('scim_users') ? rows(this, 'SELECT * FROM scim_users ORDER BY at, id') : [], ssoIds: t.includes('sso_ids') ? rows(this, 'SELECT * FROM sso_ids') : [], ssoback: t.includes('ssoback') ? rows(this, 'SELECT h, exp, stage, tries, sends, done FROM ssoback') : [], mailq: t.includes('mailq') ? rows(this, 'SELECT kind, tries, due FROM mailq') : [],
        indexes: rows(this, "SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").map(r => r.name),
        kept: Object.fromEntries(['unread', 'reads'].filter(n => t.includes(n)).map(n => [n, Object.fromEntries(rows(this, 'SELECT mid, COUNT(*) AS n FROM ' + n + ' GROUP BY mid').map(r => [r.mid, r.n]))])),
        files: t.includes('files') ? rows(this, 'SELECT fid, room, msg, mid, size, n, done FROM files') : [], joins: t.includes('joins') ? rows(this, 'SELECT * FROM joins').map(({ did, mid, kind, via }) => ({ did, mid, kind, ...(via ? { via } : {}) })) : [] });
    }
    return super.fetch(request);
  }
}
export class Mailbox extends RealMailbox {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (!p.startsWith('/_')) asked.mailbox++;
    const failed = fails('mailbox:', request); if (failed) return failed;
    if (slowMail && p === '/' + slowMail.op) await new Promise(r => setTimeout(r, slowMail.ms));
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true }); }
    if (p === '/_peek') { const t = tables(this), r = t.includes('kv') ? rows(this, "SELECT v FROM kv WHERE k = 'm'")[0] : null; return json({ exists: t.length > 0, m: r ? JSON.parse(r.v) : null }); }
    return super.fetch(request);
  }
}
export class Meter extends RealMeter {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (!p.startsWith('/_')) this.calls = (this.calls || 0) + 1; // how often anything called the one Meter
    const failed = fails('', request); if (failed) return failed;
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true, next: await this.state.storage.getAlarm() }); }
    if (p === '/_peek') return json({ calls: this.calls || 0, auth0: { rows: rows(this, 'SELECT * FROM auth0'), who: rows(this, 'SELECT * FROM auth0_who'), told: rows(this, 'SELECT * FROM auth0_told') }, chk: { bans: rows(this, 'SELECT * FROM chk_bans'), teams: rows(this, 'SELECT * FROM chk_teams'), meta: rows(this, 'SELECT * FROM chk_meta'), ...(tables(this).includes('chk_cases') ? { cases: rows(this, 'SELECT * FROM chk_cases') } : {}), ...(tables(this).includes('chk_codes') ? { codes: rows(this, 'SELECT * FROM chk_codes') } : {}) }, mail: rows(this, 'SELECT * FROM mail'), req: rows(this, 'SELECT * FROM req'), trials: rows(this, 'SELECT * FROM trials'), teams: rows(this, 'SELECT * FROM teams'), subs: rows(this, 'SELECT * FROM subs'), lastweek: rows(this, 'SELECT * FROM lastweek'), owed: rows(this, 'SELECT * FROM owed') });
    return super.fetch(request);
  }
}

async function test(url, request, env) {
  const p = url.pathname, q = url.searchParams;
  if (p === '/_test/set') {
    const b = await request.json();
    if (b.reset) { testing.skew = 0; testing.vars = {}; testing.limits = {}; r2Wait = 0; failing = new Set(); slow = null; slowMail = null; slowSeal = 0; }
    if (b.slow !== undefined) slow = b.slow;
    if (b.slowMail !== undefined) slowMail = b.slowMail;
    if (typeof b.slowSeal === 'number') slowSeal = b.slowSeal;
    if (Array.isArray(b.fail)) failing = new Set(b.fail);
    if (typeof b.r2Wait === 'number') r2Wait = b.r2Wait;
    if (typeof b.skew === 'number') testing.skew = b.skew;
    if (typeof b.anyPlace === 'boolean') testing.anyPlace = b.anyPlace;
    for (const [k, v] of Object.entries(b.vars || {})) { if (v === null) delete testing.vars[k]; else testing.vars[k] = v; }
    for (const [k, v] of Object.entries(b.limits || {})) { if (v === null) delete testing.limits[k]; else testing.limits[k] = v; }
    return json({ skew: testing.skew, vars: testing.vars, limits: testing.limits });
  }
  if (p === '/_test/bucket') { // GET ?prefix=: the keys in the bucket; POST ?key=: an object put there by hand (as a failed deletion leaves one)
    if (request.method === 'POST') { await env.ORG_FILES.put(q.get('key'), new Uint8Array(16)); return json({ ok: true }); }
    const keys = []; let cursor; do { const page = await env.ORG_FILES.list({ prefix: q.get('prefix') || '', cursor }); keys.push(...page.objects.map(o => o.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
    return json({ keys });
  }
  if (p === '/_test/token') { // POST { token } → its payload (as the server reads it); { payload } → a token signed with it (B6 A3: a token from before `aat`)
    const b = await request.json().catch(() => ({}));
    return json(typeof b.token === 'string' ? { payload: await readToken(env, b.token) } : { token: await signToken(env, b.payload || {}) });
  }
  if (p === '/_test/sso') { const b = await request.json(); return stubOf(env, 'TEAM', b.tid).fetch('https://object/_sso', { method: 'POST', body: JSON.stringify(b) }); }
  if (p === '/_test/setuphash') return json({ v: await setupHash(await request.json()) });
  if (p === '/_test/scim') { const b = await request.json(); return stubOf(env, 'TEAM', b.tid).fetch('https://object/_scim', { method: 'POST', body: JSON.stringify(b) }); }
  if (p === '/_test/calls') return Response.json(asked);
  if (p === '/_test/ask') { const b = await request.json(), r = b.tid ? await team(env, b.tid, b.op, b.body || {}) : b.rid ? await call(env, 'MAILBOX', 'r:' + b.rid, b.op, b.body || {}) : b.meter ? await meter(env, b.op, b.body || {}) : await mailbox(env, b.ah, b.op, b.body || {}); return json(r.body, r.status); }
  if (p === '/_test/rid') return json({ tid: await teamOfRid(env, q.get('rid') || '') }); // GET ?rid=: the team a routing number names, as the Worker looks it up (B6)
  if (p === '/_test/trial-clear') { const r = await trialbox(env, await thOf(env, q.get('name') || ''), 'trial-clear', {}); return json(r.body, r.status); }
  if (p === '/_test/hooks') {
    const b = await request.json();
    Object.assign(hooks, standIn);
    if (!b.reset) {
      // over-seats is read-only for members only; the admin can still edit (§12.8)
      if (b.mayWrite) hooks.mayWrite = (team, mid) => (b.mayWrite === 'over-seats' && mid === team.state.admin ? true : b.mayWrite);
      if (b.maySeat) hooks.maySeat = () => b.maySeat;
      if (b.seats || b.state) { const over = { ...(b.seats ? { seats: b.seats } : {}), ...(b.state ? { state: b.state } : {}) }; hooks.billing = (team, who) => ({ ...standIn.billing(team, who), ...over }); hooks.deviceBilling = (team, who) => ({ ...standIn.deviceBilling(team, who), ...over }); }
      if (b.seats && !b.maySeat) hooks.maySeat = team => { const c = team.counts(); return c.members + c.invitations < b.seats ? true : 'seats'; };
      if (b.quota) hooks.quota = team => ({ ...standIn.quota(team), ...b.quota });
      if (b.ent !== undefined) { hooks.isEnterprise = () => !!b.ent || Number(b.entGrace) > Date.now(); const as = was => (team, who) => { const o = { ...was(team, who), ent: !!b.ent }; delete o.entGrace; delete o.entEnded; return { ...o, ...(b.entGrace ? { entGrace: b.entGrace } : {}), ...(b.entEnded ? { entEnded: b.entEnded } : {}) }; }; hooks.deviceBilling = as(hooks.deviceBilling); } // (B6: a team on Enterprise, or not; A4: in its grace, `entGrace`, or after it, `entEnded`)
      if (b.alarmFails) hooks.onAlarm = () => { throw new Error('an alarm that fails (a test)'); };
    }
    return json({ ok: true });
  }
  if (p === '/_test/peek' || p === '/_test/alarm') {
    const path = p === '/_test/peek' ? '/_peek' : '/_alarm';
    if (q.get('name')) return json({ name: trialName(q.get('name')), th: await thOf(env, q.get('name')), ah: await ahOf(env, q.get('name')) });
    const [binding, name] = q.get('team') ? ['TEAM', q.get('team')] : q.get('mailbox') ? ['MAILBOX', 'a:' + q.get('mailbox')] : q.get('trial') ? ['MAILBOX', 'n:' + q.get('trial')] : q.get('domain') ? ['MAILBOX', 'd:' + (await domOf(env, q.get('domain')))] : ['METER', 'meter'];
    if (!env[binding]) return json({ exists: false, bound: false });
    return stubOf(env, binding, name).fetch('https://object' + path, { method: 'POST' });
  }
  if (p === '/_test/puts') return stubOf(env, 'TEAM', q.get('team') || '').fetch('https://object/_puts');
  if (p === '/_test/old') return stubOf(env, 'TEAM', q.get('team') || '').fetch('https://object/_old' + (q.get('index') ? '?index=1' : ''), { method: 'POST' });
  if (p === '/_test/policy') return stubOf(env, 'TEAM', q.get('team') || '').fetch('https://object/_policy', { method: 'POST', body: await request.text() });
  if (p === '/_test/domains') return stubOf(env, 'TEAM', q.get('team') || '').fetch('https://object/_domains', { method: 'POST', body: await request.text() });
  if (p === '/_test/bill') return stubOf(env, 'TEAM', q.get('team') || '').fetch('https://object/_bill', { method: 'POST', body: await request.text() });
  if (p === '/_test/flush') {
    const within = Number(q.get('within')) || 6000; let ran = 0;
    for (let round = 0; round < 10; round++) {
      const due = [...alarms].filter(([, at]) => at <= Date.now() + within).map(([key]) => key); let now = 0;
      for (const key of due) { const r = await (await env.TEAM.get(env.TEAM.idFromString(key)).fetch('https://object/_due?within=' + within, { method: 'POST' })).json(); if (r.ran) now++; }
      ran += now; if (!now) break;
    }
    return json({ ran });
  }
  if (p === '/_test/cpu') {
    // Processor time as workerd's own clock shows it: nothing here waits on the network or storage, so the time that
    // passes is time spent computing. One signature is checked for each entry and for each wrap.
    const b = await request.json(); let state = null;
    const t0 = performance.now();
    for (const e of b.entries || []) state = await reduce(state, e);
    const t1 = performance.now();
    for (const w of b.wraps || []) await checkWrap(state, w);
    const t2 = performance.now();
    return json({ entries: (b.entries || []).length, entriesMs: t1 - t0, wraps: (b.wraps || []).length, wrapsMs: t2 - t1 });
  }
  return json({ error: 'not-found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), ip = request.headers.get('X-Test-IP'), place = request.headers.get('X-Test-Place');
    if (ip) { const headers = new Headers(request.headers); headers.set('CF-Connecting-IP', ip); headers.delete('X-Test-IP'); request = new Request(request, { headers }); }
    // X-Test-Place: the country and region Cloudflare would give the request (request.cf), as 'GB-ENG'
    if (place) { const headers = new Headers(request.headers); headers.delete('X-Test-Place'); const [country, regionCode] = place.split('-'); request = new Request(request, { headers, cf: { country, ...(regionCode ? { regionCode } : {}) } }); }
    if (url.pathname.startsWith('/_test/')) return test(url, request, env);
    return worker.fetch(request, env, ctx);
  },
};
