// Vdex for Organisations, the server: the Team object (docs/organisations-design.md §7.5, §8.4, §8.5, §9, §10.4,
// §10.8, §10.11, §11). One Durable Object per team, named by the team id, with SQLite storage. Everything a team wrote
// is sealed on its devices: the `ct` columns here are bytes this code cannot open, and it never tries. What it does:
// keep the membership log (every entry through the same reduce() the devices run, js/org/log.js), keep wraps, the
// newest version of each record and message, file bookkeeping, join requests and the mail queue, and refuse whatever
// the design says the server must refuse. It never signs an entry and cannot make one that verifies.
//
// The Worker has checked the token before it calls (cloudflare/org/index.mjs); whether the token's device is in the
// team is decided here, from the log's state, and a request counts against the team only after that (§10.8).
//
// Tables are §10.4's, with these additions: wraps.c (the change counter when the wrap was stored: what a device's
// cursor remembers, so a wrap that replaces a deleted one is never missed); devs.since (the server's time at the admission, for the 24-hour rule of
// §7.5 step 7) and devs.out (the entry that took the device out, so a removed device is shown its own removal and
// nothing after it); joins.kind and joins.mail (the asking device's kind; its address, sealed, for the one notice); joins.via (`sso` for
// a request made with a company sign-in, else null: B6, only an admin lets that device in);
// mailq.data. Nothing is created, not even a table, for an id that is not a team.
import { LIMITS, EMAILS, SCOPES, SCOPE_ID, MAGIC, ORG_TERMS_ACCEPTED, WRAP_REFUSALS, FRAMES, padSizes, scopeOfRoom, scopesFor, mayPost, mayRoom } from '../../js/org/proto.js';
import { b64u, verify as verifySig, hashOf } from '../../js/org/keys.js';
import { reduce, checkWrap, checkJoin, needs, holders, memberOf, roleOf, OrgLogError } from '../../js/org/log.js';
import { now, dayOf, DAY, untilTomorrow, limit, reply, no, Refusal, refuse, modeOf, ready, planOf, placeOf, mailbox, trialbox, meter, ahOf, sealText, openText, signTicket, randomId, same } from './secrets.mjs';
import { send, inviteMail, deviceMail, SITE, SSO_MAILS, ssoMail, SCIM_MAILS } from './mail.mjs';
import { removePrefix, removeFile, sweepFiles, chunkSize, chunksOf } from './files.mjs';
import { hooks } from './index.mjs';
import { seen, weekly, forget as forgetChecks, teamCall, checkMail, CHECK_MAILS } from './check.mjs'; // the weekly licence check (§10.13)
import { keepOps, noteKeysOk, keepNotes } from './keeping.mjs';
import { usageOps } from './usage.mjs';
import { shareOps } from './shares.mjs';
import { unitOps, parentOf } from './unit.mjs'; // a room for each shoot day (B5b, idea 12)
import { digestOps, digestMail, digestOffLink } from './digest.mjs';
import { actOps } from './activity.mjs'; // the admin activity log (B2, idea 9)
import { freelancerMay, fownForget, fownGive, FOWN_MAX } from './fown.mjs'; // what a freelancer may write (B4b)
import { feedOps, feedForget } from './feeds.mjs'; // a person's own calendar feed (B4c, idea 17)
import { clinkOps, clinkForget, clinkDepart } from './clinks.mjs'; // client share links (B5a, idea 18)
import { LOCK_READS, LOCK_FEEDS_READS, lockOf, lockRule, lockAt, lockFeedsStop } from '../../js/org/proto.js'; // the enforced device lock (B5d, idea 11)
import { ADMINS_READS } from '../../js/org/proto.js'; // up to three admins (B6, A2)
import { lockwordOps, lockwordForget } from './lockword.mjs'; // a freelancer's or guest's word on their lock (B5d)
import { policyOps, aatOf, madeBy, covered, mailDomain } from './policy.mjs'; // the team's server-held policy: the session length (B6, A3), and company sign-in only
import { domainOps, DOMAIN_MAILS, domainNoticeMail } from './domains.mjs'; // the company domains the team proved (B6, B1)
import { ssoSetupOps } from './ssosetup.mjs'; // company sign-in's setup (B6)
import { ssoOps } from './sso.mjs'; // company sign-in itself (B6)
import { samlOps } from './saml.mjs'; // …for providers that speak only SAML (B6, Part D)
import { ridOps } from './rid.mjs'; // the team's routing number (B6)
import { scimOps, SCIM_TABLES } from './scim.mjs'; // the staff list from the company's provider (B6)
import { scimTellOps } from './scimtell.mjs';

const HOUR = 3600e3, MIN = 60e3;
const UNNAMED_KEPT = 7 * DAY; // how long a finished upload no message names is kept: a message can wait that long in a device's outbox
const KEPT_AFTER_END = 7 * DAY; // how long an ended team's log stays, so its devices can verify the `end` entry (§7.6)
const ENDING_MS = 15 * MIN, ENDING_RETRY = 10e3; // the longest an `end` may wait for Stripe, and when a refused write tries again (ending())
// Each member's kept unread count of each room (roomsFor()), and how many new messages a sync counts before it keeps
// the count again.
const SHARES_TABLE = 'CREATE TABLE IF NOT EXISTS shares (mid TEXT, id TEXT, by TEXT, at INTEGER, size INTEGER, c INTEGER, gone INTEGER, tag TEXT, ct TEXT, sig TEXT, room TEXT, PRIMARY KEY (mid, id))'; // bookings sealed to a freelancer's or guest's devices (B2: shares.mjs); `room`: the booking's chat it lets them into
const SHARES_ROOM = 'CREATE INDEX IF NOT EXISTS shares_room ON shares (room, mid)';
const UNREAD_TABLE = 'CREATE TABLE IF NOT EXISTS unread (mid TEXT, room TEXT, mark INTEGER, lo INTEGER, upto INTEGER, n INTEGER, PRIMARY KEY (mid, room))', UNREAD_SAVE = 4;
// A deletion (op_msg) and an archived room (archived()) find a room's counts by this index, never by reading them all.
// (On the room alone, so a moving mark, which moves `lo`, writes no index row. The one before it was `unread_room`:
// indexes() takes it out.)
const UNREAD_ROOM = 'CREATE INDEX IF NOT EXISTS unread_by_room ON unread (room)', UNREAD_WAS = 'DROP INDEX IF EXISTS unread_room';
// The rows written again most often are changed in place: Cloudflare bills each row and index row written, and
// `INSERT OR REPLACE` writes the key's index again as well. Every column is named, so nothing of the old row stays.
const PUT_KV = 'INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v';
const PUT_REC = 'INSERT INTO recs (s, k, ver, e, f, size, c, at, ct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (s, k) DO UPDATE SET ver = excluded.ver, e = excluded.e, f = excluded.f, size = excluded.size, c = excluded.c, at = excluded.at, ct = excluded.ct';
const PUT_ROOM = 'INSERT INTO rooms (room, s, seq) VALUES (?, ?, ?) ON CONFLICT (room) DO UPDATE SET s = excluded.s, seq = excluded.seq';
const PUT_READ = 'INSERT INTO reads (mid, room, seq) VALUES (?, ?, ?) ON CONFLICT (mid, room) DO UPDATE SET seq = excluded.seq';
const PUT_NUM = 'INSERT INTO num (kind, n) VALUES (?, ?) ON CONFLICT (kind) DO UPDATE SET n = excluded.n';
const PUT_UNREAD = 'INSERT INTO unread (mid, room, mark, lo, upto, n) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (mid, room) DO UPDATE SET mark = excluded.mark, lo = excluded.lo, upto = excluded.upto, n = excluded.n';
// The messages not sealed with a room's own key (B2): what the admin's device seals again for a booking's chat shared
// with a freelancer or guest is found through it, reading only those rows (op_room `unkeyed`).
const MSGS_UNKEYED = 'CREATE INDEX IF NOT EXISTS msgs_unkeyed ON msgs (room, seq) WHERE (f & 2) = 0';
// Company sign-in (B6: sso.mjs): who is linked, one account an address and one address an account in a set of links; and
// the hand-backs waiting for their devices.
const SSO_TABLES = [
  'CREATE TABLE IF NOT EXISTS sso_ids (k TEXT PRIMARY KEY, ls TEXT, ah TEXT, at INTEGER, seen INTEGER, did TEXT, days INTEGER)',
  'CREATE UNIQUE INDEX IF NOT EXISTS sso_ids_ah ON sso_ids (ls, ah)',
  'CREATE TABLE IF NOT EXISTS ssoback (h TEXT PRIMARY KEY, exp INTEGER, stage TEXT, tries INTEGER, sends INTEGER, done INTEGER, data TEXT)',
];
// While a team is read-only, only these operations are taken (§7.5 step 3).
// The log's refusals the server sends as codes of their own (B6: words a device shows, members.js).
const LOG_OWN = ['devices', 'admins-max', 'primary-only', 'handover'];
const READONLY_OPS = ['drop', 'remove', 'leave', 'uninvite', 'lapse', 'rotate', 'recovery', 'end'];
// The membership changes an admin's device is never refused for the team's day of requests (count()); and the admin's
// `end`, whose subscriptions S2 has cancelled at Stripe before the log takes it (op_end), so it must not then be refused.
const DAY_FREE_OPS = ['drop', 'remove', 'lapse', 'uninvite', 'rotate', 'pages', 'end'];
// …and S2's calls an admin's device makes to pay: the billing look and the ticket for Buy (op_hook).
const BILL_FREE_HOOKS = ['billing', 'buyTicket'];
const B22 = /^[A-Za-z0-9_-]{22}$/, FID = /^[A-Za-z0-9_-]{1,64}$/, MID = /^m_[A-Za-z0-9_-]{16}$/, DID = /^d_[A-Za-z0-9_-]{22}$/;
const isInt = v => Number.isSafeInteger(v);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const EMAIL = v => { const e = String(v || '').trim().toLowerCase(); return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
const bytesOf = text => { try { return b64u.dec(text); } catch { return null; } };
const magicOf = bytes => String.fromCharCode(...bytes.subarray(0, 4));
const cursorOut = c => b64u.enc(new TextEncoder().encode(JSON.stringify(c)));
const cursorIn = text => { try { const v = JSON.parse(new TextDecoder().decode(b64u.dec(String(text || '')))); return isObj(v) ? v : {}; } catch { return {}; } };

export class Team {
  constructor(state, env) { this.state = state; this.env = env; this.queue = Promise.resolve(); this.st = undefined; this.mem = null; }
  get sql() { return this.state.storage.sql; }
  all(q, ...a) { return [...this.sql.exec(q, ...a)]; }
  one(q, ...a) { return this.all(q, ...a)[0] || null; }
  exists() { return this.has || (this.has = this.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'kv'").length > 0); }
  kv(k) { const r = this.one('SELECT v FROM kv WHERE k = ?', k); return r ? JSON.parse(r.v) : null; }
  put(k, v) { if (v === null || v === undefined) this.sql.exec('DELETE FROM kv WHERE k = ?', k); else this.sql.exec(PUT_KV, k, JSON.stringify(v)); }
  schema() {
    const s = this.sql;
    s.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
    s.exec('CREATE TABLE IF NOT EXISTS log (n INTEGER PRIMARY KEY, h TEXT, entry TEXT)');
    s.exec('CREATE INDEX IF NOT EXISTS log_h ON log (h)');
    s.exec('CREATE TABLE IF NOT EXISTS wraps (s TEXT, e INTEGER, did TEXT, by TEXT, ct TEXT, sig TEXT, at INTEGER, c INTEGER, PRIMARY KEY (s, e, did, by))');
    s.exec('CREATE TABLE IF NOT EXISTS refused (s TEXT, e INTEGER, did TEXT, by TEXT, bymid TEXT, tomid TEXT, why TEXT, at INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS devs (did TEXT PRIMARY KEY, mid TEXT, kind TEXT, seen TEXT, since INTEGER, out INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS recs (s TEXT, k TEXT, ver INTEGER, e INTEGER, f INTEGER, size INTEGER, c INTEGER, at INTEGER, ct BLOB, PRIMARY KEY (s, k))');
    s.exec('CREATE INDEX IF NOT EXISTS recs_c ON recs (c)');
    s.exec('CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, s TEXT, seq INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS msgs (room TEXT, seq INTEGER, id TEXT, ver INTEGER, mid TEXT, e INTEGER, f INTEGER, size INTEGER, at INTEGER, ct BLOB, PRIMARY KEY (room, seq), UNIQUE (room, id))');
    s.exec('CREATE TABLE IF NOT EXISTS reads (mid TEXT, room TEXT, seq INTEGER, PRIMARY KEY (mid, room))');
    s.exec('CREATE TABLE IF NOT EXISTS files (fid TEXT PRIMARY KEY, room TEXT, msg TEXT, mid TEXT, size INTEGER, n INTEGER, have BLOB, done INTEGER, at INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS joins (did TEXT PRIMARY KEY, mid TEXT, req TEXT, at INTEGER, kind TEXT, mail TEXT)');
    s.exec('CREATE TABLE IF NOT EXISTS mailq (id TEXT PRIMARY KEY, kind TEXT, to_sealed TEXT, due INTEGER, tries INTEGER, data TEXT)');
    s.exec('CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, kind TEXT, exp INTEGER, used INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, at INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS cancelq (sub TEXT PRIMARY KEY, why TEXT, money TEXT, owes INTEGER, tries INTEGER, due INTEGER, mark INTEGER)'); // S2's cancellations still to be made at Stripe (billing.mjs stop())
    s.exec('CREATE TABLE IF NOT EXISTS arch (k TEXT PRIMARY KEY, how TEXT, size INTEGER, at INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS num (kind TEXT PRIMARY KEY, n INTEGER)');
    s.exec('CREATE TABLE IF NOT EXISTS roomv (room TEXT PRIMARY KEY, v INTEGER)'); // each room's change counter (rulings-7, 9)
    s.exec('CREATE TABLE IF NOT EXISTS digest (mid TEXT PRIMARY KEY, how TEXT, to_sealed TEXT, since INTEGER, due INTEGER)'); // the members who asked for the digest, each address sealed (digest.mjs)
    s.exec('CREATE TABLE IF NOT EXISTS keepnote (k TEXT PRIMARY KEY, keys TEXT, at INTEGER)'); // an archived booking's other keys, for the keeping rule (keeping.mjs)
    s.exec(SHARES_TABLE);
    this.indexes();
    this.has = true;
  }
  // Indexes (and the cancellation queue, and the kept unread counts) added after the first teams were made: made by schema(), and once by any object
  // that finds them missing, whatever wakes it first (a request, its alarm, a socket's frame).
  // A device's wraps are found by the device (a sync, a join), and Buy tickets by their kind: never by reading them all.
  indexes() { this.sql.exec('CREATE INDEX IF NOT EXISTS wraps_did ON wraps (did, c)'); this.sql.exec('CREATE INDEX IF NOT EXISTS tickets_kind ON tickets (kind, used)'); this.sql.exec('CREATE TABLE IF NOT EXISTS cancelq (sub TEXT PRIMARY KEY, why TEXT, money TEXT, owes INTEGER, tries INTEGER, due INTEGER, mark INTEGER)'); this.sql.exec(UNREAD_TABLE); this.sql.exec(UNREAD_ROOM); this.sql.exec(UNREAD_WAS); this.sql.exec(SHARES_TABLE); try { this.sql.exec('ALTER TABLE shares ADD COLUMN room TEXT'); } catch { /* there already */ } try { this.sql.exec('ALTER TABLE devs ADD COLUMN rd INTEGER'); } catch { /* there already */ } try { this.sql.exec('ALTER TABLE joins ADD COLUMN via TEXT'); } catch { /* there already */ } this.sql.exec(SHARES_ROOM); this.sql.exec(MSGS_UNKEYED); for (const q of [...SSO_TABLES, ...SCIM_TABLES]) this.sql.exec(q); this.indexed = true; }
  // One at a time, for everything that checks signatures before it writes: an await between reading the state and
  // storing what followed from it must not let a second request in between.
  serial(fn) { const run = this.queue.then(fn); this.queue = run.catch(() => {}); return run; }
  // While the admin's `end` waits for Stripe to cancel the team's subscriptions, outside the queue (op_end), the team is
  // `ending`: every write is refused at once, `busy` with a time to try again (devices already wait and retry on it),
  // so nothing is held in the queue and nothing the end would then lose is taken. A mark older than ENDING_MS is one
  // that a restart of the object left behind: it stands for nothing.
  ending() { const e = this.kv('ending'); return !!e && now() - e.at < ENDING_MS; }
  notEnding() { if (this.ending() || this.down()) refuse('busy', { why: 'ending', retry: ENDING_RETRY }); }
  // The owner's wind-down (admin.mjs `wind-down`) marked this team to end: it takes no writes from then on, and its
  // alarm ends it (windingDown()), whatever ORG says.
  down() { return this.exists() ? this.kv('x:down') : null; }
  mayWrite(mid) { this.notEnding(); return hooks.mayWrite(this.face(), mid); }

  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1);
    if (op === 'live') return this.socket(request);
    let body; try { body = await request.json(); } catch { body = {}; }
    const x = isObj(body.x) ? body.x : {}, b = isObj(body.b) ? body.b : {}, p = isObj(body.p) ? body.p : {};
    if (x.tid) this.tid = x.tid;
    try {
      // A company sign-in is good for one team (B6). The Worker has refused it any other (index.mjs, router.mjs ownRoute);
      // this is the second lock, before any operation: `home` is the token's own team, as forTeam() gives it.
      if (x.home !== undefined ? x.home !== x.tid : x.via === 'sso') refuse('forbidden');
      const fn = this['op_' + op]; if (!fn) return no('not-found');
      const out = await fn.call(this, b, x, p);
      return out instanceof Response ? out : reply(out);
    } catch (e) {
      if (e instanceof Refusal) return no(e.code, e.extra);
      console.error('org team ' + op + ' server ' + (this.tid || '') + ' ' + String((e && e.stack) || '').split('\n').slice(1, 2).join('').trim()); // where, never what
      return no('server');
    }
  }

  /* ------------------------------------------------ state and who ------------------------------------------------ */
  log() { if (this.st === undefined) this.st = this.exists() ? this.kv('state') : null; return this.st; }
  // The team as a request finds it: there, and not deleted. An id that is no team answers as a team the asker is not
  // in, so the answer says nothing about which ids exist.
  alive() {
    if (!this.exists()) refuse('forbidden');
    const st = this.log(); if (!st) refuse('ended'); // deleted: only its mark is left, and nothing to prove it with (§10.11)
    // The place it was made in, as a check only (§10.1): ORG_PLACE decides where an object is looked for and is never
    // changed, so a team found under another place means the setting was touched. Logged, and refused.
    if (this.placed === undefined) { const made = this.kv('made'); this.placed = !made || made.place === placeOf(this.env); if (!this.placed) console.error('org team place ' + (this.tid || '')); }
    if (!this.placed) refuse('not-ready');
    if (!this.indexed) this.indexes();
    return st;
  }
  entries(from, to = Infinity, max = LIMITS.syncItems) {
    const rows = this.all('SELECT n, entry FROM log WHERE n >= ? AND n <= ? ORDER BY n LIMIT ?', Math.max(0, from), to === Infinity ? Number.MAX_SAFE_INTEGER : to, max + 1);
    const out = []; let size = 0;
    for (const r of rows.slice(0, max)) { size += r.entry.length; if (out.length && size > LIMITS.syncBytes) break; out.push(JSON.parse(r.entry)); }
    return { log: out, more: out.length < rows.length };
  }
  head(st = this.log()) { return { n: st.n, h: st.head }; }
  // What a device that is told `removed` or `ended` is given to believe it by: the entries since its head (§11.7).
  // A removed device is shown the log up to the entry that took it out, and nothing after it.
  proof(st, x) {
    const out = this.one('SELECT out FROM devs WHERE did = ?', String(x.did)), from = isInt(x.head) ? x.head + 1 : 0;
    const last = out && out.out !== null ? out.out : st.n, page = this.entries(from, last);
    return { head: last === st.n ? this.head(st) : { n: last, h: this.one('SELECT h FROM log WHERE n = ?', last).h }, log: page.log, more: page.more };
  }
  // The token's device, as the log has it now. Not in the team: `removed` for a device that once was (with the proof),
  // `forbidden` for anyone else; an ended team answers `ended` to its devices and `forbidden` to anyone else. A device
  // removed before the end is still answered `removed`, with the log up to its removal: it is not told of what came after.
  device(x, soft = false) {
    const st = this.alive(), mid = memberOf(st, x.did), known = Object.prototype.hasOwnProperty.call(st.seen, String(x.did));
    if (st.ended) refuse(!known ? 'forbidden' : mid ? 'ended' : 'removed', known ? this.proof(st, x) : {});
    if (!mid) { if (soft) return null; refuse(known ? 'removed' : 'forbidden', known ? this.proof(st, x) : {}); }
    const m = st.members[mid];
    // A sign-in acts only for its own address: someone who signs in on a member's device with an address of their own
    // (a shared or unlocked computer) is not that member, and signs in again with the member's address to be one.
    // (A socket's ticket was given to a request that passed this check: its device is all the ticket names.)
    if (!x.ticketed && m.ah !== x.ah) refuse('unauthorised');
    this.heldGate(mid); // locked out by the company's staff list (B6: scim.mjs): a socket's ticket too, given before they were
    if (m.until && m.until <= now()) refuse('expired', { why: 'guest' }); // a guest whose time ran out, before any device has written it (B2)
    if (!x.ticketed) { this.sessionGate(x); this.ssoGate(x, st, mid); } // a sign-in older than the team's session length, at once (B6, A3: policy.mjs), or not made with the company where it must be
    if (!x.ticketed) this.lockGate(x.reads); // a Vdex from before the team's device lock rule is kept out of its data (B5d, §15.21)
    if (!x.ticketed) { this.readsAre(x.did, x.reads); this.adminsGate(x.reads); } // what its Vdex reads, kept; and a Vdex from before admins kept out once the team has had one (B6)
    seen(this, x, mid); // a banned member is refused; the hour, country and region are noted for the weekly check
    return { did: x.did, mid, role: m.role, admin: m.role === 'admin', scopes: scopesFor(m.role, m.pages, m.chat).filter(sc => st.scopes[sc]), sign: m.devices[x.did].sign, st, kind: this.kindOf(x) };
  }
  // The device's kind ('web', 'play', 'ios', 'desktop'): its latest sign-in's, from its token (a socket's ticket carries
  // it on, so `hello` and the `bill` frames follow the same sign-in as a pull, §12.9), else the one it came in with.
  kindOf(x) { return String(x.kind || (this.one('SELECT kind FROM devs WHERE did = ?', String(x.did)) || {}).kind || 'web'); }
  admin(x) { const me = this.device(x); if (!me.admin) refuse('forbidden'); return me; }
  // A request by a device of the team: counted against the team's day, and against its member's quarter of it (all
  // of a member's devices together, so more devices are not more of the day). `needed`: what an admin's device needs
  // to take a device or a member out or to change a key (its `sync`, its reading of the log, and those entries
  // themselves): counted, and never refused for the day, so a team that has used its day can still be put right.
  // `needed` 'read' (its sync and its reading of the log): past the day these have an allowance of their own
  // (adminReadsDay), then are refused like any request; the entries themselves, and paying, never are.
  count(me, needed = false) {
    const d = this.daily(), max = limit('requestsDay', hooks.quota(this.face()).requestsDay);
    if (d.n >= max || (d.by[me.mid] || 0) >= Math.max(1, Math.floor(max * LIMITS.deviceShareOfDay)) || this.braked('requests')) {
      if (!(needed && me.admin) || (needed === 'read' && (d.adm || 0) >= limit('adminReadsDay'))) refuse('busy-day', { retry: untilTomorrow() });
      if (needed === 'read') d.adm = (d.adm || 0) + 1;
    }
    d.n++; d.by[me.mid] = (d.by[me.mid] || 0) + 1;
    if (d.n % 50 === 1) this.state.waitUntil(this.wake(Date.now() + HOUR).catch(() => {})); // the hourly report, only while there is something to report
    if (d.n % 50 === 0) { this.put('daily', d); this.state.waitUntil(this.report().catch(() => {})); } // written, and told to the Meter, every 50
    return me;
  }
  daily() {
    const day = dayOf();
    if (!this.mem || this.mem.day !== day) { const k = this.kv('daily'); this.mem = k && k.day === day ? k : { day, n: 0, by: {}, m: {}, inv: 0, rec: 0, dm: {} }; }
    return this.mem;
  }
  usage() { return this.use || (this.use = this.kv('usage') || { text: 0, files: 0 }); }
  addUsage(text, files) {
    const u = this.usage(); u.text = Math.max(0, u.text + text); u.files = Math.max(0, u.files + files); this.put('usage', u);
    const was = this.reported || (this.reported = this.kv('reported') || { text: 0, files: 0 });
    if (Math.abs(u.text - was.text) + Math.abs(u.files - was.files) >= 1024 * 1024) { this.reported = { text: u.text, files: u.files }; this.state.waitUntil(this.report().catch(() => {})); }
  }
  // The Meter is told what this team holds and has taken today, and answers with the brakes on every team that has not
  // paid (§16.2). They hold only while the account is on Workers Free, and never for a team that has paid.
  async report() {
    if (!this.log()) return;
    const u = this.usage(), reqs = this.reqs(), r = await meter(this.env, 'team-report', { tid: this.tid, kind: this.billing().state, text: u.text, files: u.files, reqs });
    if (r.status === 200) { this.brake = { ...r.body.brake, day: dayOf() }; this.put('brake', this.brake); this.put('reported', { text: u.text, files: u.files, reqs, day: dayOf() }); this.put('daily', this.daily()); }
  }
  // The requests the Meter is told of: never more than the team's own day. What an admin's device is let through past
  // it (count(), `needed`) is still counted here, but must not use up the day every unpaid team shares (§16.2).
  reqs() { return Math.min(this.daily().n, limit('requestsDay', hooks.quota(this.face()).requestsDay)); }
  braked(kind) {
    if (planOf(this.env) !== 'free') return false;
    const s = this.billing().state; if (s === 'paid' || s === 'late') return false;
    const b = this.brake === undefined ? (this.brake = this.kv('brake')) : this.brake;
    return !!b && !!b[kind] && (kind !== 'requests' || b.day === dayOf());
  }
  billing(admin = true) { return hooks.billing(this.face(), { admin }); }
  // What a device is told of billing, on every road it hears it by (a pull, `hello`, a `bill` frame, a start's answer,
  // GET billing): S2's one view of it for that device (§12.5, §12.9), `sell` and all. `me`: { admin, kind }.
  billingFor(me) { return hooks.deviceBilling(this.face(), { admin: !!me.admin, store: me.kind === 'play' || me.kind === 'ios' }); }
  // A `bill` frame to every socket, each with its own device's view of billing (made once for each kind of view).
  billFrames() {
    const made = new Map(), late = [], over = [], cut = this.cutter();
    this.each((ws, a) => {
      if (this.pastEnd(a)) { late.push(ws); return; } // (as broadcast(): a guest past their end, B2, and a sign-in past the session length, B6 A3, or not the company's where it must be, are sent nothing and closed)
      const why = cut(a); if (why) { over.push([ws, why]); return; }
      const me = { admin: !!a.admin, kind: a.kind || this.kindOf(a) }, key = (me.admin ? 'a:' : 'm:') + me.kind;
      if (!made.has(key)) made.set(key, { t: FRAMES.bill, billing: this.billingFor(me) });
      this.frame(ws, made.get(key));
    });
    for (const ws of late) this.closeLate(ws);
    for (const [ws, why] of over) this.closeSession(ws, why);
  }
  // Members and open invitations, counted apart (PPL-11). The admin needs no seat.
  counts(st = this.pending || this.log()) {
    let members = 0, invitations = 0, guests = 0;
    for (const mid of Object.keys(st.members)) { const m = st.members[mid]; if (mid === st.admin || m.state === 'gone') continue; if (m.role === 'guest') guests++; else if (m.state === 'member') members++; else if (m.state === 'invited') invitations++; }
    return { members, invitations, guests }; // a guest takes no seat; there are at most LIMITS.guestsFree of them (B2)
  }
  // What S2's hooks are handed as `team` (§25.16): the object's own state and a few things to do with it.
  face() {
    const self = this;
    return this.facade || (this.facade = {
      get tid() { return self.tid; }, env: this.env, now, object: this,
      get state() { return self.pending || self.log(); }, get made() { return self.kv('made'); },
      kv: { get: k => self.kv('x:' + k), put: (k, v) => self.put('x:' + k, v) }, // S2's own keys, apart from S1's
      counts: () => self.counts(), usage: () => ({ ...self.usage() }),
      broadcast: (frame, pred) => self.broadcast(frame, pred), billingChanged: () => self.billFrames(),
      setAlarm: t => self.wake(t), queueMail: (kind, data) => self.mailAdmin(kind, data), adminAddress: () => self.adminAddress(),
      destroy: opts => self.destroy(opts), ticket: (kind, id, exp) => self.sql.exec('INSERT OR REPLACE INTO tickets VALUES (?, ?, ?, 0)', id, kind, exp), sql: this.sql,
    });
  }
  seenToday(me) {
    const day = dayOf(); this.seenDay = this.seenDay || {};
    if (this.seenDay[me.did] === day) return;
    this.seenDay[me.did] = day; this.sql.exec('UPDATE devs SET seen = ? WHERE did = ? AND seen != ?', day, me.did, day);
  }

  /* --------------------------------------------------- sockets --------------------------------------------------- */
  frame(ws, frame) { try { ws.send(JSON.stringify(frame)); } catch { /* gone */ } }
  each(fn) { for (const ws of this.state.getWebSockets()) { let a; try { a = ws.deserializeAttachment(); } catch { a = null; } if (a) fn(ws, a); } }
  // A guest whose end has passed is sent no frame, whatever it is, before any device has written `lapse` (B2): their
  // socket is closed instead (`removed`: only a reason to pull, which the server then refuses). Looked at as a frame
  // goes, so a guest's socket costs nothing at their end.
  broadcast(frame, pred = () => true) { const late = [], over = [], cut = this.cutter(); this.each((ws, a) => { if (this.pastEnd(a)) { late.push(ws); return; } const why = cut(a); if (why) over.push([ws, why]); else if (pred(a)) this.frame(ws, frame); }); for (const ws of late) this.closeLate(ws); for (const [ws, why] of over) this.closeSession(ws, why); }   // (over: a socket past its sign-in's session length, B6 A3, or not the company's where it must be)
  pastEnd(a) { const st = this.log(), m = st && Object.prototype.hasOwnProperty.call(st.members, a.mid) ? st.members[a.mid] : null; return !!m && !!m.until && m.until <= now(); }
  closeLate(ws) { this.frame(ws, { t: FRAMES.bye, code: 'removed' }); try { ws.close(1000, 'removed'); } catch { /* gone */ } }
  bye(pred, code) { this.each((ws, a) => { if (pred(a)) { this.frame(ws, { t: FRAMES.bye, code }); try { ws.close(1000, code); } catch { /* gone */ } } }); }
  changed() { const c = (this.c = (this.c || this.kv('counter') || 0) + 1); this.put('counter', c); return c; }
  counter() { return this.c || (this.c = this.kv('counter') || 0); }
  // GET /t/:t/live?k=. The Worker has checked the ticket's signature, team and time before this object was called
  // (SEC-05). Here: the ticket was not used before, and its device is still in the log.
  async socket(request) {
    let x; try { x = JSON.parse(request.headers.get('x-org') || '{}'); } catch { x = {}; }
    this.tid = x.tid || this.tid;
    try {
      const me = this.device({ did: x.did, kind: x.kind, geo: x.geo, ticketed: true }), t = now();
      this.lockGate(x.rd); // (a ticket given to a Vdex from before the device lock rule: B5d)
      this.readsAre(me.did, x.rd); this.adminsGate(x.rd); // (…and from before admins: B6)
      const why = this.cutter()({ ...x, mid: me.mid }); if (why) refuse('unauthorised', { why }); // (a ticket whose sign-in's session has run out since, or that is no longer enough: B6, A3)
      if (this.one('SELECT id FROM tickets WHERE id = ?', String(x.id))) refuse('unauthorised');
      this.sql.exec('INSERT INTO tickets VALUES (?, ?, ?, 1)', String(x.id), 'live', t + 2 * LIMITS.ticketSeconds * 1e3);
      if (request.headers.get('Upgrade') !== 'websocket') refuse('unauthorised');
      this.bye(a => a.did === me.did, 'replaced'); // only this device's older socket: nobody else's is ever closed to make room
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1], [me.did, me.mid]);
      pair[1].serializeAttachment({ did: me.did, mid: me.mid, admin: me.admin, scopes: me.scopes, kind: me.kind, ...(isInt(x.rd) ? { rd: x.rd } : {}), ...(isInt(x.aat) ? { aat: x.aat } : {}), ...madeBy(x) });
      this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // pings never wake the object
      this.frame(pair[1], { t: FRAMES.hello, head: this.head(me.st), c: this.counter(), cursor: String(this.counter()), billing: this.billingFor(me) });
      return new Response(null, { status: 101, webSocket: pair[0] });
    } catch (e) {
      if (e instanceof Refusal) return no(e.code, e.code === 'removed' || e.code === 'ended' ? {} : e.extra);
      console.error('org team live server ' + (this.tid || '')); return no('server');
    }
  }
  // From a device: `mark` only (§9.8): `{ t: 'mark', room, seq }`, a room's name and a whole number. Every frame but
  // `ping` (answered by the runtime) wakes this object and is billed, so anything else closes the socket at once (1008
  // `bad-frame`: no device sends it, and it would count for nothing), as does a frame too large to be a mark; a socket
  // has a budget of frames (a bucket that refills), and is closed (1008) past it; and a mark counts against the team's
  // day and the member's quarter, as POST read does: once they are used, the mark is refused by closing the socket (the
  // device then polls, and its ticket waits too).
  webSocketMessage(ws, text) {
    if (modeOf(this.env) !== 'on' && modeOf(this.env) !== 'beta') { this.frame(ws, { t: FRAMES.bye, code: 'closed' }); try { ws.close(1000, 'closed'); } catch { /* gone */ } return; }
    if (!this.frameOk(ws)) { try { ws.close(1008, 'busy'); } catch { /* gone */ } return; }
    if (typeof text !== 'string' || text.length > 200) { try { ws.close(1009, 'too large'); } catch { /* gone */ } return; }
    let f, a; try { f = JSON.parse(text); a = ws.deserializeAttachment(); } catch { f = null; }
    if (!isObj(f) || f.t !== FRAMES.mark || typeof f.room !== 'string' || !scopeOfRoom(f.room) || !isInt(f.seq) || f.seq < 0 || !a) { try { ws.close(1008, 'bad-frame'); } catch { /* gone */ } return; }
    const st = this.log(); if (!st || st.ended || memberOf(st, a.did) !== a.mid) return;
    if (this.pastEnd(a)) { this.closeLate(ws); return; } // a guest whose end has passed (B2)
    const why = this.cutter()(a); if (why) { this.closeSession(ws, why); return; } // a sign-in past the team's session length (B6, A3), or not the company's where it must be
    if (!this.indexed) this.indexes();
    try { this.count({ mid: a.mid, admin: false }); } catch (e) { if (!(e instanceof Refusal)) throw e; try { ws.close(1008, 'busy-day'); } catch { /* gone */ } return; }
    this.marks(a, { [f.room]: f.seq });
  }
  // A socket's bucket of frames, in memory (an object kept awake by frames keeps it; one that slept starts afresh).
  frameOk(ws) {
    const t = now(), max = limit('socketFramesBurst'), all = this.frames || (this.frames = new WeakMap()), b = all.get(ws) || { n: max, at: t };
    b.n = Math.min(max, b.n + Math.max(0, t - b.at) / 1e3 * limit('socketFramesPerSecond')); b.at = t;
    if (b.n < 1) { all.set(ws, b); return false; }
    b.n -= 1; all.set(ws, b); return true;
  }
  webSocketClose(ws) { try { ws.close(); } catch { /* closed */ } }
  webSocketError() {}
  async op_ticket(b, x) {
    const me = this.count(this.device(x)), exp = now() + LIMITS.ticketSeconds * 1e3;
    return { k: await signTicket(this.env, 'live', { t: this.tid, did: me.did, kind: me.kind, id: randomId(12), exp, ...(isInt(x.reads) ? { rd: x.reads } : {}), ...(aatOf(x) !== null ? { aat: aatOf(x) } : {}), ...madeBy(x) }) };   // (rd: what its Vdex reads, held to the device lock rule: B5d; aat: when its sign-in was last real, for the session length: B6, A3; and how it was made)
  }

  /* -------------------------------------------------- starting -------------------------------------------------- */
  // POST /org/teams. The team's id is the hash of its first entry, so the same start sent again is the same team and
  // the same answer, and can never make a second team or use a second trial (PPL-01).
  op_start(b, x) { return this.serial(() => this.start(b, x)); }
  async start(b, x) {
    if (this.exists()) {
      const st = this.log(); if (!st || st.ended) refuse('ended');
      if (st.members[st.admin].ah !== x.ah) refuse('forbidden');
      return reply({ tid: this.tid, billing: this.billingFor({ admin: true, kind: String(x.kind || 'web') }) }, 200);
    }
    const t = now(), entry = b.genesis;
    let st; try { st = await reduce(null, entry); } catch (e) { if (e instanceof OrgLogError) refuse('bad-entry', { why: e.code }); throw e; }
    if (st.tid !== x.tid) refuse('bad-request');
    if (entry.at > t + limit('clockSkewMs', 10 * MIN)) refuse('bad-entry', { why: 'time' });
    if (entry.body.admin.ah !== x.ah || entry.body.device.did !== x.did) refuse('forbidden');
    if (!ORG_TERMS_ACCEPTED.includes(entry.body.terms) || b.terms !== entry.body.terms) refuse('terms');
    const bundle = typeof b.bundle === 'string' ? bytesOf(b.bundle) : null;
    if (!bundle || bundle.length > LIMITS.bundleSealed || bundle.length < 32 || magicOf(bundle) !== MAGIC.bundle) refuse('bad-request');
    // Every scope's first key comes wrapped for the device that made it and for the recovery key (§6.4, §6.6).
    const wraps = await this.wrapsOk(st, b.wraps, x, limit('wrapsBatch'), true);
    for (const s of SCOPES) if (st.scopes[s]) for (const to of [x.did, 'recovery']) if (!wraps.some(w => w.s === s && w.e === 1 && w.to === to)) refuse('bad-wrap', { why: 'missing', s, to }); // (every scope the genesis names: a team made before the clients scope has none)
    let admin = null;
    if (b.email !== undefined) { const email = EMAIL(b.email); if (!email || (await ahOf(this.env, email)) !== x.ah) refuse('bad-request'); admin = await sealText(this.env, email); }
    // One team a person: the address's own Mailbox says yes or no, in one step.
    const claim = await mailbox(this.env, x.ah, 'claim', { tid: x.tid, mid: st.admin, role: 'admin' });
    if (claim.status !== 200) refuse(claim.body.error === 'other-team' ? 'other-team' : 'server');
    // The free trial (§12.2): one for a trial name, 10 running at once, and the Workers Free limits. A team that gets
    // none is never refused: it starts and waits for payment (PPL-03).
    let trial = false, why = 'used';
    if (claim.body.th) {
      const mark = await trialbox(this.env, claim.body.th, 'trial-take', { tid: x.tid });
      if (mark.status === 200 && mark.body.trial === 'free') {
        const place = await meter(this.env, 'trial-start', { tid: x.tid, tags: x.tags });
        if (place.status === 200 && place.body.trial === 'free') { trial = true; why = 'free'; }
        else { why = 'full'; await trialbox(this.env, claim.body.th, 'trial-release', { tid: x.tid }); }
      }
    }
    const text = JSON.stringify(entry), day = dayOf(t);
    this.schema();
    this.state.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO log VALUES (0, ?, ?)', st.head, text);
      for (const w of wraps) this.sql.exec('INSERT OR REPLACE INTO wraps VALUES (?, ?, ?, ?, ?, ?, ?, 1)', w.s, w.e, w.to, w.by, w.ct, w.sig, t);
      this.sql.exec('INSERT INTO devs (did, mid, kind, seen, since, out) VALUES (?, ?, ?, ?, ?, NULL)', x.did, st.admin, String(x.kind || 'web'), day, t);
      this.put('tid', x.tid); this.put('made', { at: t, place: placeOf(this.env), trial, why }); this.put('bundle', b.bundle); this.put('state', st);
      this.put('counter', 1); this.put('usage', { text: text.length, files: 0 }); if (admin) this.put('admin', admin);
    });
    this.st = st; this.c = 1; this.use = undefined; this.wrapsMoved();
    await hooks.onStart(this.face(), { trial });
    this.state.waitUntil(this.report().catch(() => {}));
    return reply({ tid: x.tid, billing: this.billingFor({ admin: true, kind: String(x.kind || 'web') }) }, 201);
  }
  // The admin's address, for notices: given at the start and after each sign-in, kept sealed (§10.9).
  async op_adminMail(b, x) {
    const st = this.log(); if (!st || st.ended || st.members[st.admin].ah !== x.ah) return { ok: false };
    const email = EMAIL(b.email); if (!email || (await ahOf(this.env, email)) !== x.ah) return { ok: false };
    this.put('admin', await sealText(this.env, email));
    // Company sign-in only spares the primary admin (B6: policy.mjs); that they used an emailed code meanwhile is noted for
    // the other admins. (b.via: how they signed in, auth.mjs issue().)
    if (b.via !== undefined && b.via !== 'sso' && this.ssoNow()) this.actNote({ k: 'sso', w: 'primary-code' });
    return { ok: true };
  }
  async adminAddress() { const sealed = this.kv('admin'); return sealed ? openText(this.env, sealed) : null; }

  /* ---------------------------------------------------- wraps ---------------------------------------------------- */
  // Wraps as the server can judge them (§6.4): posted by their own sender, a sender and a recipient that hold the
  // scope, an epoch the scope has had, the layout, the signature. `all`: every one must be good (they came with log
  // entries). A wrap the receiver refused before, or from a sender the receiver's member refused three times, is left
  // out and counted (SEC-08); an admin device's wrap is always taken. Silencing is only of that sender's wraps for that
  // receiver: with log entries such a wrap is left out (`silenced`, neither stored nor delivered) and the request goes
  // on, so one member's refusals never stop another member's entries; the receiver is given the key as a need.
  async wrapsOk(st, list, x, max, all = false) {
    if (list === undefined && all) list = [];
    if (!Array.isArray(list) || list.length > max) refuse('bad-request');
    const out = [], silenced = []; let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!isObj(w) || w.by !== x.did) refuse('bad-wrap', { why: 'writer', i });
      try { await checkWrap(st, w); } catch (e) { if (e instanceof OrgLogError) refuse('bad-wrap', { why: e.why || 'writer', i }); throw e; }
      if (roleOf(st, w.by) !== 'admin' && this.exists()) {
        const bymid = memberOf(st, w.by), tomid = w.to.startsWith('link:') ? w.to.slice(5) : memberOf(st, w.to) || '';
        if (this.one('SELECT 1 AS x FROM refused WHERE s = ? AND e = ? AND did = ? AND by = ?', w.s, w.e, w.to, w.by) || (tomid && this.one('SELECT COUNT(*) AS n FROM refused WHERE bymid = ? AND tomid = ?', bymid, tomid).n >= LIMITS.wrapRefusals)) {
          if (all) silenced.push({ s: w.s, e: w.e, to: w.to }); skipped++; continue;
        }
      }
      out.push({ s: w.s, e: w.e, to: w.to, by: w.by, ct: w.ct, sig: w.sig });
    }
    out.skipped = skipped; out.silenced = silenced;
    return out;
  }
  op_wraps(b, x) {
    return this.serial(async () => {
      this.notEnding();
      const me = this.count(this.device(x)), wraps = await this.wrapsOk(me.st, b.wraps, x, limit('wrapsBatch'));
      if (!wraps.length && wraps.skipped) refuse('wrap-refused');
      const t = now();
      this.state.storage.transactionSync(() => this.putWraps(wraps, t));
      if (wraps.length) { const to = new Set(wraps.map(w => w.to)); this.broadcast({ t: FRAMES.sync, c: this.counter() }, a => to.has(a.did)); }
      return { taken: wraps.length, refused: wraps.skipped };
    });
  }
  // POST /t/:t/wraps/refuse (SEC-08): the device a wrap is for reports that it would not take it, signed. The wrap is
  // deleted, that sender's wrap for that key and device is not taken again, and the need shows for every other holder.
  // The admin clears a pair's count with { clear: { by: <mid>, to: <mid> } } once they have looked.
  op_wrapRefuse(b, x) {
    return this.serial(async () => {
      const me = this.count(this.device(x)), t = now();
      if (isObj(b.clear)) { if (!me.admin) refuse('forbidden'); this.sql.exec('DELETE FROM refused WHERE bymid = ? AND tomid = ?', String(b.clear.by), String(b.clear.to)); this.changed(); return { ok: true, left: LIMITS.wrapRefusals }; }
      if (!SCOPES.includes(b.s) || !isInt(b.e) || typeof b.by !== 'string' || !WRAP_REFUSALS.includes(b.why) || !isInt(b.at)) refuse('bad-request');
      if (!(await verifySig(me.sign, 'refuse', { t: this.tid, s: b.s, e: b.e, to: me.did, by: b.by, why: b.why, at: b.at }, b.sig))) refuse('forbidden');
      if (!this.one('SELECT 1 AS x FROM wraps WHERE s = ? AND e = ? AND did = ? AND by = ?', b.s, b.e, me.did, b.by)) refuse('not-found');
      const bymid = memberOf(me.st, b.by) || '';
      this.state.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM wraps WHERE s = ? AND e = ? AND did = ? AND by = ?', b.s, b.e, me.did, b.by); this.wrapsMoved();
        this.sql.exec('INSERT INTO refused VALUES (?, ?, ?, ?, ?, ?, ?, ?)', b.s, b.e, me.did, b.by, bymid, me.mid, b.why, t);
      });
      const c = this.changed(); this.broadcast({ t: FRAMES.sync, c }, a => a.did !== me.did && a.scopes.includes(b.s));
      return { ok: true, left: Math.max(0, LIMITS.wrapRefusals - this.one('SELECT COUNT(*) AS n FROM refused WHERE bymid = ? AND tomid = ?', bymid, me.mid).n) };
    });
  }
  putWraps(wraps, t) { if (!wraps.length) return; this.wrapsMoved(); const c = this.changed(); for (const w of wraps) this.sql.exec('INSERT OR REPLACE INTO wraps VALUES (?, ?, ?, ?, ?, ?, ?, ?)', w.s, w.e, w.to, w.by, w.ct, w.sig, t, c); }
  // The keys this device could supply: missing wraps of scopes it holds, at epochs it has a wrap for itself, to
  // recipients that have not refused it.
  // Which wraps there are is read once for every change of them, and kept in memory for every sync until the next:
  // never the whole table at each sync (wrapsMoved() wherever a wrap is stored or deleted).
  haveWraps() { return this.wrapsHave || (this.wrapsHave = this.all('SELECT DISTINCT s, e, did FROM wraps').map(r => ({ s: r.s, e: r.e, to: r.did }))); }
  wrapsMoved() { this.wrapsHave = null; }
  needsFor(me) {
    const have = this.haveWraps();
    const mine = new Set(have.filter(w => w.to === me.did).map(r => r.s + '|' + r.e));
    const no1 = new Set(this.all('SELECT s, e, did FROM refused WHERE by = ?', me.did).map(r => r.s + '|' + r.e + '|' + r.did));
    const quiet = me.admin ? new Set() : new Set(this.all('SELECT tomid, COUNT(*) AS n FROM refused WHERE bymid = ? GROUP BY tomid', me.mid).filter(r => r.n >= LIMITS.wrapRefusals).map(r => r.tomid));
    return needs(me.st, have).filter(n => n.to !== me.did && mine.has(n.s + '|' + n.e) && (me.admin || (!no1.has(n.s + '|' + n.e + '|' + n.to) && !quiet.has(n.to.startsWith('link:') ? n.to.slice(5) : memberOf(me.st, n.to) || '')))).slice(0, LIMITS.syncItems);
  }

  /* --------------------------------------------------- the log --------------------------------------------------- */
  op_logGet(b, x, p) {
    const st = this.alive(), mid = memberOf(st, x.did), from = Math.max(0, Number(p.from) || 0);
    // Devices of the team; and a device that was one, up to the entry that took it out (so it can verify its removal).
    if (!mid || st.ended) { if (!Object.prototype.hasOwnProperty.call(st.seen, String(x.did))) refuse('forbidden'); const pr = this.proof(st, { did: x.did, head: from - 1 }); return { head: pr.head, entries: pr.log, more: pr.more }; }
    this.count(this.device(x), 'read');
    const page = this.entries(from);
    return { head: this.head(st), entries: page.log, more: page.more };
  }
  // (A `head` or `bad-entry` refusal to a caller that is no device of the team is marked for the Worker, which counts
  // it against that sign-in's day like any other refusal and does not pass the mark on.)
  op_logPost(b, x) { return this.serial(() => this.append(b, x).catch(e => { if (e instanceof Refusal && x.stranger && (e.code === 'head' || e.code === 'bad-entry')) e.extra = { ...(e.extra || {}), stranger: true }; throw e; })); }
  // §7.5, step by step.
  async append(b, x, opts = {}) { return this.commit(await this.verify(b, x, opts)); }
  // A batch of entries in two halves (rulings-7, 10). verify(): every test the log puts it to (steps 1 to 4, 6 and
  // 7 below), with nothing stored and nothing sent → what commit() takes. commit(): the claims and invitations (step
  // 5), then one transaction (step 8), then whoever must be told. Between the two the batch is sure to be taken: so
  // op_end asks S2 to cancel the team's subscriptions there, and S2 need not test the entry again.
  async verify(b, x, opts = {}) {
    const st0 = this.alive(), t = now(), entries = b.entries, shaped = Array.isArray(entries) && entries.length > 0 && entries.length <= LIMITS.logBatch && entries.every(isObj);
    // 1. The token's device is in the state: the log answers nobody else. Anyone else is told what `sync` tells them,
    // whatever they sent: `forbidden` (as for an id that is no team), or `removed` with the entries up to their
    // removal. One exception: the single entry that admits this very device by a join link or by the recovery key,
    // and only when its token's address is the one that admission is for (step 4's check, made here first). Such a
    // caller is never shown the head or an entry, and what it is refused for counts against its sign-in.
    let me = this.device(x, true);
    if (!me) {
      if (!shaped) this.device(x);
      const e = entries[0], d = isObj(e.body) && isObj(e.body.device) ? e.body : null, own = entries.length === 1 && e.op === 'admit' && !!d && (d.via === 'link' || d.via === 'recovery') && d.device.did === x.did;
      const fresh = own && !Object.prototype.hasOwnProperty.call(st0.seen, String(x.did));   // a device the log has seen is never let in again
      const m = fresh && typeof d.mid === 'string' && Object.prototype.hasOwnProperty.call(st0.members, d.mid) ? st0.members[d.mid] : null;
      const ah = !fresh ? null : d.via === 'recovery' ? st0.members[st0.admin].ah : m && m.state === 'invited' && m.link && !m.link.used ? m.ah : null;
      if (!ah || typeof x.ah !== 'string' || x.ah !== ah) this.device(x);
      { const mid = d.via === 'recovery' ? st0.admin : d.mid; this.heldGate(mid); this.sessionGate(x); this.ssoGate(x, st0, mid); } // (as device() asks of everybody else: B6)
      x.stranger = true;
    } else this.count(me, shaped && entries.every(e => DAY_FREE_OPS.includes(e.op)));
    if (!shaped) refuse('bad-request');
    if (b.prev !== st0.head) { if (!me) refuse('head'); const at = typeof b.prev === 'string' ? this.one('SELECT n FROM log WHERE h = ?', b.prev) : null; refuse('head', { head: this.head(st0), ...this.entries(at ? at.n + 1 : isInt(x.head) ? x.head + 1 : st0.n + 1) }); }
    const byAdmin0 = !!me && me.admin;
    if (st0.n + entries.length > LIMITS.logEntries + (byAdmin0 ? LIMITS.logAdminExtra : 0)) refuse('busy');
    const d = this.daily(), tx = [], after = [], claims = [], invites = [], expect = [];
    let st = st0, added = 0, bundle = null, ok = false, rots = 0, adminsSeen = false;
    try {
      for (const entry of entries) {
        // 3. The time rule of §7.1: not more than 10 minutes ahead of this clock, unless exactly one past the entry before.
        if (isInt(entry.at) && entry.at > t + limit('clockSkewMs', 10 * MIN) && entry.at !== st.at + 1) refuse('bad-entry', { why: 'time' });
        // 2. The same reduce() every device runs.
        let next; try { next = await reduce(st, entry); } catch (e) { if (e instanceof OrgLogError) refuse(LOG_OWN.includes(e.code) ? e.code : 'bad-entry', LOG_OWN.includes(e.code) ? {} : { why: e.code }); throw e; }
        this.pending = st;
        const op = entry.op, body = entry.body, n = entry.n, signer = entry.by === 'recovery' ? st.admin : memberOf(st, entry.by) || body.mid, byAdmin = roleOf(st, entry.by) === 'admin';
        const perDay = mid => (d.m[mid] = d.m[mid] || { n: 0, admits: 0 });
        if (op === 'end' && !opts.end) refuse('forbidden'); // deleting a team asks for a fresh code: POST /t/:t/end
        // 3. Read-only: only the operations that take away are taken.
        if (!opts.end) this.notEnding(); // (the `end` itself is taken while its team is ending)
        const may = hooks.mayWrite(this.face(), signer);
        if (may !== true && !READONLY_OPS.includes(op) && !(may === 'over-seats' && op === 'admins' && body.admin === false)) refuse(may); // (an admin after the first, whom more members than seats keep from writing, may still stop being one: B6)
        if (op === 'invite') {
          if (body.role === 'guest') { if (this.counts(st).guests >= limit('guestsFree')) refuse('seats', { why: 'guests' }); }
          else { const seat = hooks.maySeat(this.face()); if (seat !== true) refuse(seat); }
          if (this.counts(st).invitations >= LIMITS.invitationsOpen) refuse('seats', { why: 'open' }); // (`why`: not a seat to buy, but invitations to wait for or cancel)
          // The reducer does not know addresses: a second invitation for one, or for a member, is refused here (§22.5).
          for (const mid of Object.keys(st.members)) { const m = st.members[mid]; if (m.ah !== body.ah || m.state === 'gone') continue; refuse(mid === st.admin ? 'self' : m.state === 'member' ? 'member' : 'invited'); }
          if (body.link) { const pack = typeof b.pack === 'string' ? bytesOf(b.pack) : null; if (!pack || pack.length > LIMITS.packSealed || pack.length < 32 || magicOf(pack) !== MAGIC.pack) refuse('bad-request'); tx.push(() => this.put('pack:' + body.mid, b.pack)); }
          let email = '';
          if (isObj(b.mail) && b.mail.mid === body.mid) { email = EMAIL(b.mail.email); if (!email || (await ahOf(this.env, email)) !== body.ah) refuse('bad-request'); }
          invites.push({ mid: body.mid, ah: body.ah, exp: body.exp, email });
          tx.push(() => this.scimInvited(body.mid, body.ah, next)); // (someone the staff list has as gone: the admins are asked to look, B6)
        } else if (op === 'lapse' && st.members[body.mid].state === 'member') {
          // A guest's time ran out (B2): by this server's clock too; they go as a removed member does.
          const m = st.members[body.mid], dids = Object.keys(m.devices);
          if (!(t > m.until)) refuse('bad-entry', { why: 'time' });
          tx.push(() => { for (const did of dids) this.dropDevice(did, n); for (const tb of ['joins', 'reads', 'unread']) this.sql.exec('DELETE FROM ' + tb + ' WHERE mid = ?', body.mid); this.dropShares(body.mid); this.ssoUnlink(m.ah); });
          after.push(() => this.bye(a => a.mid === body.mid, 'removed'));
          after.push(() => mailbox(this.env, m.ah, 'release', { tid: this.tid, why: 'removed' }));
          tx.push(() => feedForget(this, body.mid)); // (their calendar feed goes with them, as a removed member's: B4c, after review)
          tx.push(() => this.scimLeft(body.mid, m.ah, 'leave', next)); // (…and what the staff list had to be done about them: B6, scim.mjs. Not `lapse`: that is an invitation nobody used)
          { const was = st; tx.push(() => clinkDepart(this, body.mid, was)); } // (their client links stay, frozen, until they end: B5a, clinks.mjs)
        } else if (op === 'uninvite' || op === 'lapse') {
          const m = st.members[body.mid];
          if (op === 'lapse' && !(t > m.exp)) refuse('bad-entry', { why: 'time' }); // the server's own clock is past it too
          tx.push(() => { this.closeInvitation(body.mid); this.ssoUnlink(m.ah); this.scimLeft(body.mid, m.ah, op, next); }); // (the last: the staff list's part, B6)
          after.push(() => mailbox(this.env, m.ah, 'uninvite', { tid: this.tid, mid: body.mid }));
        } else if (op === 'admit') {
          const m = st.members[body.mid], dev = body.device, via = body.via; let row = null;
          if (this.isHeld(body.mid)) refuse('forbidden', { why: 'held' }); // (nobody lets in someone the staff list has locked out, on another device or as somebody new: an admin lets them back in first: B6, scim.mjs. Their own device was told so above)
          // 4. The server knows which address really asked: an admission by `auto` or `admin` needs the join request
          // this device stored under a token of that member's address.
          if (via === 'auto' || via === 'admin') { row = this.one('SELECT mid, kind, mail, via FROM joins WHERE did = ?', dev.did); if (!row || row.mid !== body.mid || (via === 'auto' && row.via === 'sso')) refuse('forbidden'); } // (a request made with a company sign-in is an admin's to answer, whatever the team's `admit` says now and whether or not its setup still stands: B6)
          else if (via === 'recovery' && x.via === 'sso') refuse('sso-link', { why: 'primary' }); // (as op_recovery: B6)
          else if (dev.did !== x.did || x.ah !== (via === 'recovery' ? st.members[st.admin].ah : m.ah)) refuse('forbidden');
          if (m.state === 'invited' && t > m.exp) refuse('expired'); // whatever time the entry itself names
          if (!byAdmin && via !== 'recovery') { const c = perDay(body.mid); if (c.admits >= LIMITS.admitsPerMemberDay || c.n >= LIMITS.logPerMemberDay) refuse('busy', { retry: untilTomorrow(t) }); c.admits++; c.n++; }
          if (m.state === 'invited') claims.push({ ah: m.ah, mid: body.mid }); // 5. the first admission claims the address
          const kind = row ? row.kind : String(x.kind || 'web'), gone = via === 'recovery' ? Object.keys(m.devices) : [];
          tx.push(() => {
            this.sql.exec('DELETE FROM joins WHERE did = ?', dev.did);
            this.sql.exec('INSERT OR REPLACE INTO devs (did, mid, kind, seen, since, out) VALUES (?, ?, ?, ?, ?, NULL)', dev.did, body.mid, kind, dayOf(t), t);
            if (m.state === 'invited') this.closeInvitation(body.mid, true);
            for (const did of gone) this.dropDevice(did, n);
          });
          if (gone.length) after.push(() => this.bye(a => gone.includes(a.did), 'removed'));
          if (row && row.mail && !d.dm[body.mid]) { d.dm[body.mid] = 1; after.push(() => this.mailTo(row.mail, 'device', { kind })); }
        } else if (op === 'drop') {
          const target = body.did, tmid = memberOf(st, target);
          // 7. A device that was just let in cannot at once put its member's older devices out. By this server's clock.
          if (tmid === signer && entry.by !== target) {
            const mine = this.one('SELECT since FROM devs WHERE did = ?', entry.by), theirs = this.one('SELECT since FROM devs WHERE did = ?', target);
            if (mine && theirs && theirs.since < mine.since && t - mine.since < LIMITS.dropOlderHours * HOUR) refuse('too-new');
          }
          if (!byAdmin) { const c = perDay(signer); if (c.n >= LIMITS.logPerMemberDay) refuse('busy', { retry: untilTomorrow(t) }); c.n++; }
          tx.push(() => this.dropDevice(target, n));
          after.push(() => this.bye(a => a.did === target, 'removed'));
        } else if (op === 'remove' || op === 'leave') {
          const mid = op === 'remove' ? body.mid : signer, m = st.members[mid], dids = Object.keys(m.devices);
          if (op === 'leave') { const c = perDay(signer); if (c.n >= LIMITS.logPerMemberDay) refuse('busy', { retry: untilTomorrow(t) }); c.n++; }
          tx.push(() => { for (const did of dids) this.dropDevice(did, n); for (const tb of ['joins', 'reads', 'unread']) this.sql.exec('DELETE FROM ' + tb + ' WHERE mid = ?', mid); fownForget(this, mid); this.dropShares(mid); this.ssoUnlink(m.ah); }); // (their read marks and kept counts go with them, and what was shared with them: B2; and their company account's link, or whoever has the address next could never link theirs: B6)
          after.push(() => this.bye(a => a.mid === mid, 'removed'));
          after.push(() => mailbox(this.env, m.ah, 'release', { tid: this.tid, why: op === 'remove' ? 'removed' : 'left' }));
          tx.push(() => feedForget(this, mid)); // (their calendar feed goes with them: B4c, feeds.mjs)
          tx.push(() => this.scimLeft(mid, m.ah, op, next)); // (a lock-out by the staff list ends with this, and a token they made: B6, scim.mjs)
          { const was = st; tx.push(() => clinkDepart(this, mid, was)); } // (their client links stay, frozen, until they end; an admin can revoke them: B5a, clinks.mjs)
        } else if (op === 'pages') {
          const m = st.members[body.mid], nm = next.members[body.mid], lost = scopesFor(m.role, m.pages, m.chat).filter(sc => !scopesFor(nm.role, nm.pages, nm.chat).includes(sc)), ids = [...Object.keys(m.devices), 'link:' + body.mid];
          // A change of role (B2): a guest made anything else takes a seat; anyone made a guest is one of the few.
          if (m.role === 'guest' && nm.role !== 'guest') { const seat = hooks.maySeat(this.face()); if (seat !== true) refuse(seat); }
          if (m.role !== 'guest' && nm.role === 'guest' && this.counts(st).guests >= limit('guestsFree')) refuse('seats', { why: 'guests' });
          tx.push(() => { for (const s of lost) for (const id of ids) this.sql.exec('DELETE FROM wraps WHERE s = ? AND did = ?', s, id); if (nm.role !== 'freelancer' && nm.role !== 'guest') this.dropShares(body.mid); });
          // (B4b review) A member made a freelancer goes on writing their own days and requests (`own`: their server keys, from
          // the admin's device); a freelancer made anything else no longer needs rows (fown.mjs).
          if (m.role !== 'freelancer' && nm.role === 'freelancer' && Array.isArray(b.own)) { const ks = b.own.filter(k => typeof k === 'string' && B22.test(k)).slice(0, FOWN_MAX); tx.push(() => { for (const k of ks) if (this.one("SELECT ver FROM recs WHERE s = 'team' AND k = ?", k)) fownGive(this, k, body.mid); }); }
          if (m.role === 'freelancer' && nm.role !== 'freelancer') tx.push(() => fownForget(this, body.mid));
          if ((m.role === 'freelancer' || m.role === 'guest') && nm.role !== 'freelancer' && nm.role !== 'guest') tx.push(() => lockwordForget(this, { mid: body.mid })); // (their word on their lock is in their own dev: record from now on: B5d, lockword.mjs)
          if (m.role !== 'member' && nm.role === 'member') this.scimStaff(body.mid, tx, after); // (B6)
          after.push(() => this.bye(a => a.mid === body.mid, 'removed')); // it pulls, believes the log, and opens again with its new grants
        } else if (op === 'settings') {
          // B6: company sign-in is only for a team whose admin lets each new device in: a company's word is enough to ask, never
          // to be let in. In the same queue as turning it on (ssosetup.mjs), so neither slips past the other.
          if (body.admit === 'auto' && this.kv('sso')) refuse('sso-strict');
          if (body.admit === 'auto' && this.kv('scim')) refuse('sso-strict', { why: 'scim' }); // (nor while the staff list has a token: whoever holds it could have a mailbox let in with nobody looking. In one queue with making one, scim.mjs)
        } else if (op === 'rotate') {
          // A key that is not due is the admin's choice: so many a day (each is a wrap for every holder, kept for good).
          if (!st.scopes[body.s].due) { if ((d.rot || 0) + rots >= limit('rotatesPerDay')) refuse('busy', { retry: untilTomorrow(t) }); rots++; } // (counted once taken: commit())
          // The new key comes wrapped for every holder of the scope after the entry (§6.4): each of their devices, the
          // recovery key and every open join link. A key that was given to nobody is not taken.
          for (const to of holders(next, body.s)) expect.push({ s: body.s, e: body.e, to, key: true });
        } else if (op === 'admins') {
          // B6, A2: up to three admins. A promotion needs Enterprise; a team's first `admins` entry needs every device on a
          // Vdex that reads it. The promoted admin's devices are given every scope key they lacked, at its current epoch;
          // a demoted admin's lost scopes go from their devices, as a change of pages takes them. A step-down is taken only
          // in one batch with the heir's new recovery key (checked once the batch is through: `handover`).
          const m = st.members[body.mid], nm = next.members[body.mid], had = scopesFor(m.role, m.pages, m.chat), has = scopesFor(nm.role, nm.pages, nm.chat);
          if (body.admin && !hooks.isEnterprise(this.face())) refuse('enterprise');
          if (body.admin && this.isHeld(body.mid)) refuse('forbidden', { why: 'held' }); // (an admin is never locked out, so someone who is cannot be made one: B6, scim.mjs)
          if (body.admin) tx.push(() => { if (this.isHeld(body.mid)) refuse('forbidden', { why: 'held' }); }); // (nor one whom an entry before this, in the same batch, locks out)
          if (!this.adminsAt() && !adminsSeen) { const low = this.notReady(st); if (low.length) refuse('proto', { why: 'admins', min: ADMINS_READS, devices: low.slice(0, 50) }); adminsSeen = true; }
          for (const did of Object.keys(m.devices)) for (const sc of has) if (next.scopes[sc] && !had.includes(sc)) expect.push({ s: sc, e: next.scopes[sc].e, to: did, key: true });
          const lost = had.filter(sc => !has.includes(sc)), dids = Object.keys(m.devices);
          tx.push(() => { for (const sc of lost) for (const did of dids) this.sql.exec('DELETE FROM wraps WHERE s = ? AND did = ?', sc, did); this.put('adminsAt', this.adminsAt() || t); this.aAt = undefined; });
          if (body.mid === st.admin) {
            // The former primary's sealed address goes, and the heir's takes its place: their device sends the one it signed in
            // with. Without it, or with another than the log knows them by, there is none until their next sign-in (auth.mjs).
            const mail = EMAIL(b.email), to = mail && next.members[next.admin].ah === (await ahOf(this.env, mail)) ? await sealText(this.env, mail) : null;
            tx.push(() => { this.put('admin', to); this.put('handover', null); });
          }
          if (nm.role === 'member') this.scimStaff(body.mid, tx, after); // (B6: another admin's doing, or the primary's own step-down. Before what follows: that asks another object, and may fail)
          after.push(() => mailbox(this.env, m.ah, 'role', { tid: this.tid, role: nm.role })); // the Mailbox's role follows the log
          after.push(() => this.bye(a => a.mid === body.mid, 'removed')); // it pulls, believes the log, and opens again as what it is now
        } else if (op === 'recovery') {
          // A new recovery key comes with its bundle and with a wrap of every scope at every epoch (§6.6).
          const raw = typeof b.bundle === 'string' ? bytesOf(b.bundle) : null;
          if (!raw || raw.length > LIMITS.bundleSealed || raw.length < 32 || magicOf(raw) !== MAGIC.bundle) refuse('bad-request');
          bundle = b.bundle;
          for (const s of SCOPES) if (next.scopes[s]) for (let e = 1; e <= next.scopes[s].e; e++) expect.push({ s, e, to: 'recovery', fresh: n });
          tx.push(() => this.sql.exec("DELETE FROM wraps WHERE did = 'recovery'")); // the old key's
        }
        added += JSON.stringify(entry).length;
        st = next;
      }
      if (st.handover) refuse('handover'); // (B6: a step-down without the heir's new recovery key after it, in the same batch)
      // 6. The wraps, against the state after the entries. More than a batch only with a new recovery key, which needs
      // every epoch of every scope at once, or with a new key of a scope, which needs every holder at once. A wrap left
      // out because its receiver's member silenced this sender counts as given: another holder supplies that need.
      const wraps = await this.wrapsOk(st, b.wraps, x, expect.some(w => w.fresh !== undefined || w.key !== undefined) ? Math.max(limit('wrapsBatch'), 2000) : limit('wrapsBatch'), true);
      const given = w => [...wraps, ...wraps.silenced].some(g => g.s === w.s && g.e === w.e && g.to === w.to);
      for (const w of expect) if (!given(w)) refuse('bad-wrap', { why: 'missing', s: w.s, e: w.e, to: w.to });
      ok = true;
      return { x, t, st0, st, entries, tx, after, claims, invites, wraps, bundle, d, added, rots };
    } finally { if (!ok) this.pending = null; }
  }
  async commit({ x, t, st0, st, entries, tx, after, claims, invites, wraps, bundle, d, added, rots = 0 }) {
    let mailed;
    try {
      // 5. One team a person, claimed in the address's own Mailbox before anything is stored.
      const claimed = [];
      for (const c of claims) {
        const r = await mailbox(this.env, c.ah, 'claim', { tid: this.tid, mid: c.mid, role: 'member' });
        if (r.status !== 200) { for (const u of claimed) await mailbox(this.env, u.ah, 'release', { tid: this.tid, why: 'undone' }); refuse(r.body.error === 'other-team' ? 'other-team' : 'server'); }
        claimed.push(c);
      }
      // An invitation is listed in the invited address's Mailbox (it claims nothing), and its email is counted against
      // the invitation, the team's day and the day's share. It is made whether or not the email can go (§10.9).
      for (const inv of invites) {
        const listed = await mailbox(this.env, inv.ah, 'invite', { tid: this.tid, mid: inv.mid, exp: inv.exp });
        if (listed.status === 200 && listed.body.full) mailed = 'full'; // the address holds too many open invitations: this one is not listed and not emailed, and the admin is told (they send the link instead)
        else if (inv.email) { const sent = listed.status === 200 && listed.body.mail ? await this.inviteMail(inv, t) : { quiet: true }; mailed = sent === true || sent.quiet ? 'sent' : 'cap'; } // an address that asked not to be invited is told to nobody
      }
      // 8. One transaction.
      const stored = entries.map(e => JSON.stringify(e)), heads = []; let s2 = st0;
      for (const e of entries) { s2 = { n: e.n, head: await hashOf(e) }; heads.push(s2.head); }
      try { this.state.storage.transactionSync(() => {
        entries.forEach((e, i) => this.sql.exec('INSERT INTO log VALUES (?, ?, ?)', e.n, heads[i], stored[i]));
        for (const f of tx) f();
        this.putWraps(wraps, t);
        if (bundle) this.put('bundle', bundle);
        if (rots) d.rot = (d.rot || 0) + rots;
        this.put('state', st); this.put('daily', d);
      }); } catch (e) { this.heldNow = undefined; this.actU = null; throw e; } // (whom the staff list holds, and what the activity log takes, are read again: nothing of the batch stands: scim.mjs)
      this.wrapsMoved(); // (a page taken away, or a new recovery key, deleted wraps in it)
      this.st = st; this.pending = null;
      this.addUsage(added, 0);
      const c = this.changed();
      this.broadcast({ t: FRAMES.sync, c }, a => a.did !== x.did);
      for (const f of after) await f();
      this.state.waitUntil(this.drain().catch(() => {}));
      return { head: this.head(st), ...(mailed ? { mail: mailed } : {}) };
    } finally { this.pending = null; }
  }
  // An invitation is over (used, cancelled, run out): its link's package and wraps go, and its join requests.
  closeInvitation(mid, joined = false) {
    this.put('pack:' + mid, null); this.put('inv:' + mid, null);
    this.sql.exec('DELETE FROM wraps WHERE did = ?', 'link:' + mid); this.wrapsMoved();
    if (!joined) { this.sql.exec('DELETE FROM joins WHERE mid = ?', mid); this.dropShares(mid); }
  }
  ssoUnlink(ah) { this.sql.exec('DELETE FROM sso_ids WHERE ah = ?', ah); } // an address's link to a company account (B6: sso.mjs)
  dropDevice(did, n) { this.sql.exec('DELETE FROM wraps WHERE did = ?', did); this.wrapsMoved(); this.sql.exec('UPDATE devs SET out = ? WHERE did = ?', n, did); lockwordForget(this, { did }); }   // (its word on its lock goes with it: B5d, lockword.mjs)

  /* ----------------------------------------------- invitations ----------------------------------------------- */
  // POST /t/:t/invite/prepare: an address → its hash, or why it cannot be invited, each with a code of its own (PPL-10).
  async op_invitePrepare(b, x) {
    const me = this.count(this.admin(x)), st = me.st, email = EMAIL(b.email);
    if (!email) refuse('bad-request');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may);
    const ah = await ahOf(this.env, email);
    for (const mid of Object.keys(st.members)) { const m = st.members[mid]; if (m.ah !== ah || m.state === 'gone') continue; refuse(mid === st.admin ? 'self' : m.state === 'member' ? 'member' : 'invited', m.state === 'invited' ? { mid } : {}); }
    if (b.role === 'guest') { if (this.counts(st).guests >= limit('guestsFree')) refuse('seats', { why: 'guests' }); } // a guest takes no seat (B2), as the invite itself is checked
    else { const seat = hooks.maySeat(this.face()); if (seat !== true) refuse(seat); }
    if (this.counts(st).invitations >= LIMITS.invitationsOpen) refuse('seats', { why: 'open' });
    const room = this.daily().inv < this.inviteMailsDay() ? await meter(this.env, 'mail-peek', { cls: 'invite' }) : null;
    return { ah, mail: !!room && room.status === 200 && !!room.body.room };
  }
  inviteMailsDay() { const s = this.billing().state; return limit('invitePerTeamDay', EMAILS.invitePerTeamDay[s === 'paid' || s === 'late' ? 'paid' : 'trial']); }
  // One invitation email, a first send or Send again: every one counts against the invitation (3, ten minutes apart),
  // the team's day and the invitations' share of the day (DOC-5). true, or the refusal's code.
  async inviteMail(inv, t) {
    const d = this.daily(), k = this.kv('inv:' + inv.mid) || { n: 0, last: 0 };
    if (k.n >= EMAILS.sendsPerInvitation) return { code: 'mail-cap' };
    if (t - k.last < EMAILS.resendMinutes * MIN) return { code: 'mail-cap', retry: k.last + EMAILS.resendMinutes * MIN - t };
    if (d.inv >= this.inviteMailsDay()) return { code: 'mail-cap', retry: untilTomorrow(t) };
    const share = await meter(this.env, 'mail-take', { cls: 'invite' });
    if (share.status !== 200 || !share.body.ok) return { code: 'mail-cap', retry: untilTomorrow(t) };
    d.inv++; this.put('daily', d); this.put('inv:' + inv.mid, { n: k.n + 1, last: t });
    await this.mailTo(await sealText(this.env, inv.email), 'invite', { mid: inv.mid, ah: inv.ah, exp: inv.exp });
    return true;
  }
  async op_inviteResend(b, x) {
    const me = this.count(this.admin(x)), st = me.st, m = MID.test(b.mid) ? st.members[b.mid] : null, email = EMAIL(b.email), t = now();
    if (!m || m.state !== 'invited' || !email || (await ahOf(this.env, email)) !== m.ah) refuse('not-found');
    if (t > m.exp) refuse('expired');
    if (this.isHeld(b.mid)) refuse('forbidden', { why: 'held' }); // (locked out by the staff list: B6, scim.mjs. Before their address's object hears of it)
    const listed = await mailbox(this.env, m.ah, 'invite', { tid: this.tid, mid: b.mid, exp: m.exp });
    if (listed.status === 200 && listed.body.full) return { sent: false, mail: 'full', left: Math.max(0, EMAILS.sendsPerInvitation - (this.kv('inv:' + b.mid) || { n: 0 }).n) }; // nothing went, and the admin is told
    const sent = listed.status === 200 && listed.body.mail ? await this.inviteMail({ mid: b.mid, ah: m.ah, exp: m.exp, email }, t) : true; // an address that asked not to be invited: answered as sent, and nothing goes
    if (sent !== true) refuse(sent.code, sent.retry ? { retry: sent.retry } : {});
    this.state.waitUntil(this.drain().catch(() => {}));
    return { sent: true, left: Math.max(0, EMAILS.sendsPerInvitation - (this.kv('inv:' + b.mid) || { n: 0 }).n) };
  }

  /* -------------------------------------------------- the mail queue -------------------------------------------------- */
  async mailTo(sealed, kind, data = {}, due = now()) { this.sql.exec('INSERT INTO mailq VALUES (?, ?, ?, ?, 0, ?)', randomId(12), kind, sealed, due, JSON.stringify(data)); await this.wake(Date.now() + 5e3); }
  // A notice to the admin (S2's notices go through here). False when the admin's address is not known.
  async mailAdmin(kind, data = {}, due = now()) { const sealed = this.kv('admin'); if (!sealed) return false; await this.mailTo(sealed, kind, data, due); return true; }
  // Each email is claimed in a transaction before it is sent, so two drains at once cannot send it twice. One that
  // fails is tried 3 times over an hour, then dropped and noted for the admin.
  async drain() {
    if (!this.exists() || (modeOf(this.env) !== 'on' && modeOf(this.env) !== 'beta' && !this.down())) return; // (a team being wound down sends its last email while closed)
    const t = now(); let rows = [];
    this.state.storage.transactionSync(() => {
      rows = this.all('SELECT id, kind, to_sealed, tries, data FROM mailq WHERE due <= ? ORDER BY due LIMIT 10', t);
      for (const r of rows) this.sql.exec('UPDATE mailq SET due = ?, tries = tries + 1 WHERE id = ?', t + 20 * MIN, r.id);
    });
    for (const r of rows) {
      const to = await openText(this.env, r.to_sealed), data = JSON.parse(r.data || '{}'); let mail = null;
      if ((r.kind === 'invite' || r.kind === 'digest') && this.isHeld(data.mid)) mail = null; // (locked out by the staff list since it was queued: B6)
      else if (r.kind === 'invite') { const admin = await this.adminAddress(); mail = inviteMail({ admin: admin || 'Someone', exp: data.exp, company: !!to && covered(this.log(), data.mid, mailDomain(to), this.ssoNow()), stop: SITE + '/org/no-invites?k=' + (await signTicket(this.env, 'no-invites', { ah: data.ah })) }); }
      else if (r.kind === 'device') mail = deviceMail(data);
      else if (CHECK_MAILS.includes(r.kind)) mail = checkMail(r.kind, data);
      else if (r.kind === 'digest') mail = this.digestOn(data.mid) ? digestMail(data, await digestOffLink(this.env, this.tid, data.mid)) : null; // (its place in the day's digests was taken when it was queued: digest.mjs; one turned off since is dropped)
      else if (DOMAIN_MAILS.includes(r.kind)) mail = domainNoticeMail(r.kind, data); // (B6, B1)
      else if (SSO_MAILS.includes(r.kind)) mail = ssoMail(r.kind, data); // (B6)
      else if (SCIM_MAILS.includes(r.kind)) mail = this.scimMail(r.kind); // (B6: scimtell.mjs; null where it is no longer so)
      else if (hooks.mail) mail = await hooks.mail(this.face(), r.kind, data);
      // An invitation's place in the day's emails was taken when it was queued. A notice takes its own now, from the
      // notices' share: with none left today, the new-device notice is dropped and any other waits for tomorrow.
      if (r.kind !== 'invite' && r.kind !== 'digest' && to && mail && r.tries === 0) {
        const share = await meter(this.env, 'mail-take', { cls: 'notice', kind: r.kind });
        if (share.status !== 200 || !share.body.ok) { if (r.kind === 'device') this.sql.exec('DELETE FROM mailq WHERE id = ?', r.id); else this.sql.exec('UPDATE mailq SET due = ?, tries = 0 WHERE id = ?', t + untilTomorrow(t) + MIN, r.id); continue; }
      }
      const ok = !!to && !!mail && (await send(this.env, { to, ...mail, key: 'vdex-org-' + r.id }));
      if (ok || !to || !mail || r.tries + 1 >= EMAILS.tries) {
        this.sql.exec('DELETE FROM mailq WHERE id = ?', r.id);
        // (A notice S2 no longer finds true when its turn comes, hooks.mail's null, is dropped without a word.)
        if (!ok && mail) { const notes = this.kv('notes') || []; notes.push({ kind: 'mail-failed', what: r.kind, mid: data.mid || null, at: t }); this.put('notes', notes.slice(-20)); this.changed(); }
      }
    }
  }

  /* --------------------------------------------------- joining --------------------------------------------------- */
  // POST /org/join (§11.3). Nothing here counts against the team: the asker is not in it yet (SEC-02). The same device
  // asking again changes nothing and tells nobody.
  op_join(b, x) {
    return this.serial(async () => {
      if (!this.exists()) refuse('not-invited');
      this.notEnding();
      const st = this.log(), t = now(), req = b.req, mid = b.mid;
      if (!st || st.ended) refuse('not-invited');
      const m = MID.test(mid) ? st.members[mid] : null;
      if (!m || m.ah !== x.ah || (m.state !== 'invited' && m.state !== 'member')) refuse('not-invited');
      this.heldGate(mid); // (B6)
      if (!isObj(req) || req.t !== this.tid || req.mid !== mid || req.did !== x.did || !(await checkJoin(req))) refuse('bad-request');
      if (!ORG_TERMS_ACCEPTED.includes(req.terms)) refuse('terms');
      this.adminsGate(x.reads); this.sessionGate(x); this.ssoGate(x, st, mid); // (B6: a Vdex from before admins could not read this team's log; and the sign-in as every other road asks)
      if (memberOf(st, x.did) === mid) return { state: 'admitted', fresh: false };
      if (x.via === 'sso' && mid === st.admin) refuse('sso-link', { why: 'primary' }); // (B6: the primary admin adds a device with an emailed code: whoever runs the company's sign-in is not them)
      if (Object.prototype.hasOwnProperty.call(st.seen, x.did) || (this.kv('blocked') || []).includes(x.did)) refuse('not-invited'); // a device id is never let in twice
      // A company's word is enough to ask, never to be let in (B6): such a request waits for an admin in any team, and is
      // kept as one (`via`), so it still does once the setup is gone. The same device asking again with an emailed code has
      // proven the address: its request is taken anew, as any other. The other way round, the one it has stands.
      if (!this.indexed) this.indexes();
      const had = this.one('SELECT via FROM joins WHERE did = ?', x.did), bySso = had ? had.via === 'sso' : x.via === 'sso', anew = bySso && x.via !== 'sso', byCompany = bySso && !anew;
      const strict = st.admit === 'strict' || m.role === 'admin' || byCompany; // (an admin's new device: B6, any admin)
      if (had && !anew) return { state: strict ? 'strict' : 'waiting', fresh: false };
      if (m.state === 'invited' && t > m.exp) refuse('expired');
      if (Object.keys(m.devices).length >= LIMITS.devicesPerMember) refuse('devices');
      const bill = this.billing();
      if (m.state === 'invited' && this.counts(st).members >= bill.seats) refuse('seats'); // an invitation no seat is left for waits (§12.8)
      const box = await mailbox(this.env, x.ah, 'peek', { iat: x.iat });
      if (box.status !== 200) refuse('unauthorised');
      if (box.body.in && box.body.in.tid !== this.tid) refuse('other-team');
      if (this.one('SELECT COUNT(*) AS n FROM joins WHERE mid = ? AND did <> ?', mid, x.did).n >= LIMITS.joinWaitingPerMember || this.one('SELECT COUNT(*) AS n FROM joins WHERE did <> ?', x.did).n >= LIMITS.joinWaitingPerTeam) refuse('busy', { retry: HOUR });
      let mail = null; if (b.email !== undefined) { const email = EMAIL(b.email); if (email && (await ahOf(this.env, email)) === x.ah) mail = await sealText(this.env, email); }
      this.sql.exec('INSERT OR REPLACE INTO joins (did, mid, req, at, kind, mail, via) VALUES (?, ?, ?, ?, ?, ?, ?)', x.did, mid, JSON.stringify(req), t, String(x.kind || 'web'), mail, byCompany ? 'sso' : null);
      this.changed();
      // The request itself rides in the frame, so no device fetches anything for it. The admin's own new device, and
      // every device in strict mode, is shown to the admin's devices only; one that asks with a company sign-in too, and
      // `strict` says so, as the team's own `admit` may not (B6).
      this.broadcast({ t: FRAMES.join, mid, req, ...(byCompany ? { strict: true } : {}) }, a => (strict ? a.admin : true));
      return { state: strict ? 'strict' : 'waiting', fresh: true };
    });
  }
  // GET /org/join: how a waiting device learns it is in. Admitted: the log and its wraps.
  op_joinState(b, x) {
    if (!this.exists()) refuse('not-invited');
    const st = this.log(); if (!st || st.ended) refuse('not-invited');
    this.adminsGate(x.reads); // (B6: a Vdex from before admins could not read this team's log, whether it waits or is in)
    const mid = memberOf(st, x.did);
    // Admitted: the log and its wraps only past the checks a team route makes (device(): its own address, a guest's end,
    // a lock-out by the staff list, the team's session length, company sign-in only, the device lock rule; what it reads, above), so a sign-in the team has cut off fetches
    // nothing here either. (Its level is noted at its first request to the team, as before: devs.rd.)
    if (mid) {
      const m = st.members[mid];
      if (m.ah !== x.ah) refuse('unauthorised');
      this.heldGate(mid);
      if (m.until && m.until <= now()) refuse('expired', { why: 'guest' });
      this.sessionGate(x); this.ssoGate(x, st, mid); this.lockGate(x.reads);
      const page = this.entries(Math.max(0, Number(b.from) || 0));
      return { state: 'admitted', tid: this.tid, mid, head: this.head(st), log: page.log, more: page.more, wraps: this.wrapsFor(x.did, 0).wraps };
    }
    if (!this.indexed) this.indexes();
    const row = this.one('SELECT mid, via FROM joins WHERE did = ?', String(x.did)); // a request is filed under the device that made it
    // Someone locked out by the staff list is told that: their request went as they were (scim.mjs), and to say that they are
    // not invited, or were not let in, would not be so. Whoever holds the address is meant, as nobody else asks for them.
    const theirs = Object.keys(st.members).find(k => st.members[k].ah === x.ah && st.members[k].state !== 'gone'); if (theirs) this.heldGate(theirs);
    if (!row) refuse('not-invited');
    this.sessionGate(x); this.ssoGate(x, st, row.mid); // (one that waits is told to sign in as the team wants it, not left waiting: B6)
    return { state: st.admit === 'strict' || row.via === 'sso' || (st.members[row.mid] || {}).role === 'admin' ? 'strict' : 'waiting', tid: this.tid, mid: row.mid };
  }
  wrapsFor(did, after) {
    const rows = this.all('SELECT s, e, did, by, ct, sig FROM wraps WHERE did = ? AND c > ? ORDER BY c, s, e', did, after);
    return { wraps: rows.map(w => ({ s: w.s, e: w.e, to: w.did, by: w.by, ct: w.ct, sig: w.sig })), w: this.counter() };
  }
  joinsFor(me) { return this.all('SELECT mid, req, via FROM joins ORDER BY at').filter(r => me.admin || (me.st.admit === 'auto' && r.via !== 'sso' && (me.st.members[r.mid] || {}).role !== 'admin')).map(r => ({ mid: r.mid, req: JSON.parse(r.req), ...(r.via === 'sso' ? { strict: true } : {}) })); }
  op_joins(b, x) { const me = this.count(this.device(x)); return { joins: this.joinsFor(me) }; }
  // Strict mode's Refuse: the request goes, and that device id is not taken again.
  op_joinRefuse(b, x) {
    this.count(this.admin(x));
    if (!DID.test(b.did) || !this.one('SELECT 1 AS x FROM joins WHERE did = ?', b.did)) refuse('not-found');
    this.sql.exec('DELETE FROM joins WHERE did = ?', b.did);
    this.put('blocked', [...(this.kv('blocked') || []), b.did].slice(-500)); this.changed();
    return { ok: true };
  }
  // GET, POST /t/:t/handover (B6, A2): the primary admin's step-down, signed by their device and left here for 7 days
  // for the heir (FRAMES.handover tells the heir's devices), who sends it with their new recovery key in one batch.
  // GET: any admin; `stale` once the log has moved past it (the primary's device signs it again). POST { entry }: the
  // primary's device; { entry: null } takes it back.
  op_handover(b, x) {
    return this.serial(async () => {
      const me = this.count(this.admin(x)), st = me.st, t = now(), h = this.kv('handover');
      if (b.entry === undefined) return { handover: h && h.exp > t && st.members[h.heir] && st.members[h.heir].role === 'admin' ? { entry: h.entry, heir: h.heir, at: h.at, exp: h.exp, stale: h.entry.prev !== st.head } : null };
      if (me.mid !== st.admin) refuse('primary-only');
      this.notEnding();
      if (b.entry === null) { this.put('handover', null); this.changed(); return { ok: true }; }
      const e = b.entry;
      if (!isObj(e) || e.op !== 'admins' || !isObj(e.body) || e.body.mid !== st.admin || e.by !== x.did || e.prev !== st.head) refuse('bad-request');
      try { await reduce(st, e); } catch (err) { if (err instanceof OrgLogError) refuse(LOG_OWN.includes(err.code) ? err.code : 'bad-entry', LOG_OWN.includes(err.code) ? {} : { why: err.code }); throw err; }
      if (!this.adminsAt()) { const low = this.notReady(st); if (low.length) refuse('proto', { why: 'admins', min: ADMINS_READS, devices: low.slice(0, 50) }); }
      const exp = t + 7 * DAY; this.put('handover', { entry: e, heir: e.body.heir, at: t, exp }); this.changed(); await this.wake(Date.now() + (exp - t) + 1e3); // (it is deleted then: tick())
      this.broadcast({ t: FRAMES.handover, mid: e.body.heir }, a => a.mid === e.body.heir);
      return { ok: true, exp };
    });
  }
  // GET /t/:t/recovery: the bundle, its wraps and the log, for a sign-in with the admin's address; 5 a day for a team.
  op_recovery(b, x, p) {
    const st = this.alive(); if (st.ended || st.members[st.admin].ah !== x.ah) refuse('forbidden');
    if (x.via === 'sso') refuse('sso-link', { why: 'primary' }); // (B6: …and takes the team back with one)
    this.adminsGate(x.reads); this.sessionGate(x); // (B6: a Vdex that could not read the log, or a sign-in past the team's session length)
    const from = Math.max(0, Number(p.from) || 0), d = this.daily();
    if (!from) { if (d.rec >= LIMITS.recoveryTriesDay) refuse('busy', { retry: untilTomorrow() }); d.rec++; this.put('daily', d); }
    const page = this.entries(from);
    return { bundle: this.kv('bundle'), wraps: this.wrapsFor('recovery', 0).wraps, head: this.head(st), log: page.log, more: page.more };
  }
  // GET /t/:t/pack/:mid: a join link's package, its wraps and the log, for a sign-in with the invited address.
  op_pack(b, x, p) {
    const st = this.alive(), m = st.ended ? null : st.members[p.mid];
    if (!m || m.ah !== x.ah) refuse('forbidden');
    this.heldGate(p.mid); // (B6)
    this.adminsGate(x.reads); this.sessionGate(x); this.ssoGate(x, st, p.mid); // (B6: a Vdex from before admins could not read this team's log; and the sign-in as above)
    if (m.state !== 'invited' || !m.link || m.link.used) refuse('not-found');
    if (now() > m.exp) refuse('expired');
    const pack = this.kv('pack:' + p.mid); if (!pack) refuse('not-found');
    const page = this.entries(Math.max(0, Number(p.from) || 0));
    return { pack, wraps: this.wrapsFor('link:' + p.mid, 0).wraps, head: this.head(st), log: page.log, more: page.more };
  }

  /* ---------------------------------------------------- records ---------------------------------------------------- */
  // GET /t/:t/sync (§8.4): for the scopes this device's member holds at the current head.
  op_sync(b, x, p) {
    const me = this.count(this.device(x), 'read'), cur = cursorIn(p.since), st = me.st;
    this.seenToday(me);
    const page = this.entries((isInt(x.head) ? x.head : isInt(cur.n) ? cur.n : -1) + 1);
    const wraps = this.wrapsFor(me.did, isInt(cur.w) ? cur.w : 0);
    // Records, in the order of the change counter. A scope the member newly holds is pulled from the start.
    const since = isObj(cur.s) ? cur.s : {}, from = me.scopes.length ? Math.min(...me.scopes.map(s => (isInt(since[s]) ? since[s] : 0))) : this.counter(); // (a freelancer may hold no scope: B2)
    // Their sizes first, and the sealed bytes only of the ones the page takes: a page never loads more than it holds.
    const rows = this.all('SELECT s, k, ver, e, f, c, size FROM recs WHERE c > ? ORDER BY c LIMIT ?', from, LIMITS.syncItems * 4), recs = [];
    let size = 0, upTo = rows.length < LIMITS.syncItems * 4 ? this.counter() : from, more = page.more;
    for (const r of rows) {
      if (me.scopes.includes(r.s) && r.c > (isInt(since[r.s]) ? since[r.s] : 0)) {
        if (recs.length >= LIMITS.syncItems || (recs.length && size + r.size > limit('syncBytes'))) { more = true; upTo = recs[recs.length - 1].c; break; }
        size += r.size; recs.push({ s: r.s, k: r.k, ver: r.ver, e: r.e, f: r.f, c: r.c, ct: b64u.enc(new Uint8Array(this.one('SELECT ct FROM recs WHERE s = ? AND k = ?', r.s, r.k).ct)) });
      }
      upTo = Math.max(upTo, r.c);
    }
    if (rows.length >= LIMITS.syncItems * 4 && upTo === rows[rows.length - 1].c) more = true;
    const next = {}; for (const s of me.scopes) next[s] = Math.max(upTo, isInt(since[s]) && since[s] > upTo ? since[s] : 0);
    const u = this.usage(), notes = me.admin ? this.kv('notes') || [] : [];
    return {
      head: this.head(st), log: page.log, wraps: wraps.wraps, needs: this.needsFor(me), recs, rooms: this.roomsFor(me), joins: this.joinsFor(me),
      billing: this.billingFor(me), usage: { text: u.text, files: u.files }, c: this.counter(), ...(this.floor() && (me.role === 'admin' || me.role === 'member' || (me.role === 'freelancer' && me.scopes.includes('team'))) ? { floor: this.floor() } : {}), ...(this.lockNow() ? { lock: this.lockNow() } : {}), // (the device lock rule, to every device of the team: B5d) // (the approvals floor, §15.15: told only to those who hold the team's key and write what it governs; not a guest's business, nor a freelancer's outside the team's chat)
      ...(me.admin ? { notes: this.scimNotesFor(notes, me.mid), refusals: this.all('SELECT bymid, tomid, COUNT(*) AS n FROM refused GROUP BY bymid, tomid') } : {}),
      cursor: cursorOut({ n: page.log.length ? page.log[page.log.length - 1].n : isInt(x.head) ? x.head : isInt(cur.n) ? cur.n : -1, w: wraps.w, s: next }), more,
    };
  }
  // A booking's room once the booking is archived (§14.2): nothing more is written or read there. Its row stays with its
  // last number, so the room is never numbered again from 1 under places devices still hold.
  archived(room) { return typeof room === 'string' && room.startsWith('b.') && !!this.one('SELECT 1 AS x FROM arch WHERE k = ?', room.slice(2, 24)); } // (a shoot day's room with its booking: B5b)
  // `quiet`: also the rooms that have had no message yet but whose change counter an upload moved, at number 0 (the
  // export lists them, so a device can confirm a booking's copy at that counter: rulings-7, 9).
  // A room's unread count (§9.4): its messages by others, not deleted, past the member's mark, at first only among the
  // room's newest unreadCounted. It is kept for each member and room (`unread`: the count `n` of what lies in (lo, upto],
  // for the mark it was counted at), so a sync counts only the messages that came since it was kept: what a member has
  // not read is never counted again, however many rooms and messages that is. A mark takes away what it passes
  // (marks()), a deletion takes away the message (op_msg). Kept again once UNREAD_SAVE or more came since (a row
  // written costs as much as a thousand read). A count kept at another mark (a team made before them) is counted again.
  roomsFor(me, { quiet = false } = {}) {
    const read = Object.fromEntries(this.all('SELECT room, seq FROM reads WHERE mid = ?', me.mid).map(r => [r.room, r.seq]));
    const kept = Object.fromEntries(this.all('SELECT room, mark, lo, upto, n FROM unread WHERE mid = ?', me.mid).map(r => [r.room, r]));
    const count = (room, from, to) => this.one('SELECT COUNT(*) AS n FROM msgs WHERE room = ? AND seq > ? AND seq <= ? AND mid != ? AND (f & 1) = 0', room, from, to, me.mid).n;
    const unread = (room, seq, mark) => {
      if (seq <= mark) return 0;
      const k = kept[room];
      if (k && k.mark === mark && seq - k.upto <= limit('unreadCounted')) {
        if (seq <= k.upto) return k.n;
        const n = k.n + count(room, k.upto, seq);
        if (seq - k.upto >= UNREAD_SAVE) this.sql.exec('UPDATE unread SET upto = ?, n = ? WHERE mid = ? AND room = ?', seq, n, me.mid, room);
        return n;
      }
      const lo = Math.max(mark, seq - limit('unreadCounted')), n = count(room, lo, seq);
      this.sql.exec(PUT_UNREAD, me.mid, room, mark, lo, seq, n);
      return n;
    };
    const live = "NOT (room LIKE 'b.%' AND substr(room, 3, 22) IN (SELECT k FROM arch))"; // (a shoot day's room goes with its booking: B5b)
    // (`v`, each room's change counter: an edit moves no number, and an admin's device seals again what an edit brought
    // sealed with the Bookings key into a booking's room shared with a freelancer or guest, B2)
    const list = [...this.all('SELECT rooms.room AS room, s, seq, COALESCE(roomv.v, 0) AS v FROM rooms LEFT JOIN roomv ON roomv.room = rooms.room WHERE ' + live.replace(/\broom\b/g, 'rooms.room')), ...(quiet ? this.all('SELECT room, 0 AS seq, v FROM roomv WHERE room NOT IN (SELECT room FROM rooms) AND ' + live).map(r => ({ ...r, s: scopeOfRoom(r.room) })) : [])];
    return list.filter(r => this.inRoom(me, r.room)).map(r => ({ room: r.room, seq: r.seq, read: read[r.room] || 0, n: unread(r.room, r.seq, read[r.room] || 0), v: r.v }));
  }
  // What a write must pass before it is looked at (§8.5, §9.3), once its writer is known to hold the scope: the team may be written;
  // the scope is not due and the epoch is its current one; the sealed size is a size class within the limit; the bytes
  // are laid out as what they claim to be; the text quota. Returns the sealed bytes, or throws the item's refusal.
  sealed(me, it, scope, magic, max, replaced = 0) {
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may);
    const sc = me.st.scopes[scope];
    if (sc.due) refuse('epoch', { due: true, e: sc.e });
    if (it.e !== sc.e) refuse('epoch', { e: sc.e });
    const ct = typeof it.ct === 'string' && it.ct.length <= max * 1.4 ? bytesOf(it.ct) : null;
    if (!ct) refuse(typeof it.ct === 'string' && it.ct.length > max * 1.4 ? 'too-large' : 'bad-request');
    if (ct.length > max || !padSizes(max).includes(ct.length)) refuse(ct.length > max ? 'too-large' : 'bad-request');
    // (bit 1: a booking's message sealed with its room's own key, B2: proto.js FLAGS.room)
    if (!(it.f === 0 || it.f === 1 || (magic === MAGIC.msg && scope === 'bookings' && (it.f === 2 || it.f === 3))) || magicOf(ct) !== magic || ct[4] !== it.f || ct[5] !== SCOPE_ID[scope] || new DataView(ct.buffer, ct.byteOffset).getUint32(6) !== it.e) refuse('bad-request');
    if (ct.length > replaced) { // only a write that adds bytes can be over a quota
      if (this.usage().text + ct.length - replaced > limit('quotaText', hooks.quota(this.face()).text)) refuse('quota-text');
      if (this.braked('text')) refuse('quota-free');
    }
    return ct;
  }
  // The device lock rule (B5d, §15.21): as an admin's team:main item last named it (kv `lock`), or null while it is off.
  // While it is on, a request that does not say it reads LOCK_READS (X-Org-Reads: a build from before says nothing) is
  // refused `proto` (why `lock`), which every Vdex with teams already words as out of date: it is kept out of the team.
  // While the rule stops calendar links the level is LOCK_FEEDS_READS: a Vdex from before that choice would write the
  // rule without it (an admin's push of team:main) and start the feeds again, so it is kept out too (B5d review).
  lockNow() { return this.lk === undefined ? (this.lk = this.kv('lock') || null) : this.lk; }
  lockMin() { const r = this.lockNow(); return !r ? 0 : lockFeedsStop(r) ? LOCK_FEEDS_READS : LOCK_READS; }
  lockGate(reads) { const min = this.lockMin(); if (min && !(isInt(reads) && reads >= min)) refuse('proto', { why: 'lock', min }); }
  // Up to three admins (B6, A2). Each device's level (X-Org-Reads, or a socket ticket's `rd`) is kept in devs.rd. A team's
  // first `admins` entry waits until every device of the team says it reads ADMINS_READS (notReady(): the devices that do
  // not, a device with none among them); from then on (kv `adminsAt`) every request is held to it.
  readsAre(did, rd) {
    if (!isInt(rd)) return; const seen = this.rds || (this.rds = new Map());
    if (seen.get(did) === rd) return; seen.set(did, rd);
    if (!this.indexed) this.indexes();
    this.sql.exec('UPDATE devs SET rd = ? WHERE did = ? AND (rd IS NULL OR rd != ?)', rd, String(did), rd);
  }
  adminsAt() { return this.aAt !== undefined ? this.aAt : (this.aAt = this.kv('adminsAt')); }
  adminsGate(reads) { if (this.adminsAt() && !(isInt(reads) && reads >= ADMINS_READS)) refuse('proto', { why: 'admins', min: ADMINS_READS }); }
  notReady(st) {
    if (!this.indexed) this.indexes();
    const dids = Object.values(st.members).flatMap(m => (m.state === 'member' ? Object.keys(m.devices) : [])), rd = new Map(this.all('SELECT did, rd FROM devs').map(r => [r.did, r.rd]));
    return dids.filter(d => !(isInt(rd.get(d)) && rd.get(d) >= ADMINS_READS)).sort();
  }
  // The approvals floor (§15.15): the level a push must declare while the team needs approvals; 0, no row, without.
  floor() { return this.fl === undefined ? (this.fl = this.kv('floor') || 0) : this.fl; }
  // POST /t/:t/push (§8.5): compare-and-swap, each item answered by itself. The server stores the newest version only.
  op_push(b, x) {
    const me = this.count(this.device(x)), items = b.items, t = now();
    if (!Array.isArray(items) || !items.length || items.length > LIMITS.pushItems) refuse('bad-request');
    // A push counts its work against the team's day: its items, and its bytes, each with a budget of its own (one push
    // of 50 records writes some 150 rows; the day's requests alone would not bound that).
    const d = this.daily(), q = hooks.quota(this.face()).requestsDay, wire = Math.ceil(items.reduce((n, it) => n + (isObj(it) && typeof it.ct === 'string' ? it.ct.length : 0), 0) * 3 / 4);
    if ((d.w || 0) + items.length > limit('writesDay', q * LIMITS.writesPerRequest) || (d.wb || 0) + wire > limit('writeBytesDay', q * LIMITS.writeBytesPerRequest)) refuse('busy-day', { why: 'writes', retry: untilTomorrow() }); // (`why`: the Worker does not hold the device back for it: a smaller push may fit)
    d.w = (d.w || 0) + items.length; d.wb = (d.wb || 0) + wire;
    const results = [], scopes = new Set(), c0 = this.counter(), clinkGone = []; let delta = 0, bytes = 0, floor = this.floor(), locked = false; const min0 = this.lockMin();
    // Every item taken has a number of its own, as before; the counter's row (and what the team holds) is written once
    // for the request, with the records, in one transaction: all of it is kept or none of it.
    try { this.state.storage.transactionSync(() => {
    for (const it of items) {
      try {
        if (!isObj(it) || !SCOPES.includes(it.s) || !B22.test(it.k) || !isInt(it.base) || it.base < 0 || !isInt(it.ver) || !isInt(it.e)) refuse('bad-request');
        const cur = this.one('SELECT ver, e, f, size, c, ct FROM recs WHERE s = ? AND k = ?', it.s, it.k);
        if (!me.scopes.includes(it.s) || (me.role !== 'admin' && me.role !== 'member' && !(me.role === 'freelancer' && freelancerMay(this, me, it, cur)))) refuse('forbidden'); // (a guest writes no record; a freelancer only their own days and requests, B4b: fown.mjs)
        if (it.floor !== undefined && !(isInt(it.floor) && it.floor >= 0 && it.floor <= 99)) refuse('bad-request');
        if (it.lock !== undefined && !lockOf(it.lock)) refuse('bad-request'); // (the device lock rule, B5d)
        // The same item sent twice (a lost answer) answers ok again: the stored bytes are the same.
        if (cur && cur.ver === it.ver && typeof it.ct === 'string' && same(b64u.enc(new Uint8Array(cur.ct)), it.ct)) { results.push({ ok: true, c: cur.c }); continue; }
        // The approvals floor (§15.15): while the team needs approvals, a push that declares less than the level its admin's
        // device named (`reads`; a build from before declares nothing) writes no record. `proto` is the refusal every
        // Vdex with teams already words as "out of date: update", and its change stays on that device, in Not saved.
        if (floor && !(isInt(b.reads) && b.reads >= floor)) refuse('proto', { why: 'floor', min: floor });
        const ct = this.sealed(me, it, it.s, MAGIC.rec, LIMITS.recordSealed, cur ? cur.size : 0);
        if ((bytes += ct.length) > LIMITS.pushBytes) refuse('too-large');
        if ((cur ? cur.ver : 0) !== it.base || it.ver !== it.base + 1) {
          results.push({ error: 'conflict', cur: cur ? { ver: cur.ver, e: cur.e, f: cur.f, ct: b64u.enc(new Uint8Array(cur.ct)) } : null }); continue;
        }
        const c = (this.c += 1);
        this.sql.exec(PUT_REC, it.s, it.k, it.ver, it.e, it.f, ct.length, c, t, ct);
        if (me.admin && it.s === 'team' && it.floor !== undefined && it.floor !== floor) { floor = this.fl = it.floor; this.put('floor', floor || null); } // (an admin's team:main names the level its rule needs: §15.15)
        if (me.admin && it.s === 'team' && it.lock !== undefined) { const r = lockRule(it.lock); if (r) r.at = lockAt(this.lockNow(), r, t); if (r && !this.lockNow()) locked = true; this.lk = r; this.put('lock', r); } // (an admin's team:main names the device lock rule: B5d, §15.21; its day of grace from the server's clock as it first takes a stricter one, B5d review)
        if (me.admin && it.s === 'team' && it.lock !== undefined && !lockRule(it.lock)) lockwordForget(this); // (the rule off: every freelancer's and guest's word on their lock goes, B5d: lockword.mjs)
        if (me.admin && it.s === 'team' && typeof it.own === 'string' && me.st.members[it.own] && me.st.members[it.own].role === 'freelancer' && me.st.members[it.own].state !== 'gone') fownGive(this, it.k, it.own); // (an admin's write of a freelancer's days: theirs, B4b review)
        delta += ct.length - (cur ? cur.size : 0); scopes.add(it.s);
        if (it.s === 'bookings' && (it.f & 1)) clinkGone.push('b.' + it.k); // (a booking deleted: its client links go, B5a)
        results.push({ ok: true, c });
      } catch (e) { if (!(e instanceof Refusal)) throw e; results.push({ error: e.code, ...e.extra }); }
    }
    if (this.c !== c0) this.put('counter', this.c);
    if (delta) this.addUsage(delta, 0);
    }); } catch (e) { this.c = c0; this.use = undefined; this.fl = undefined; this.lk = undefined; throw e; }   // nothing was kept: the numbers are as they were (the floor's row with them)
    const min = this.lockMin(); if (locked || min > min0) this.bye(a => !(isInt(a.rd) && a.rd >= min), 'proto'); // the rule came on, or now stops calendar links: a socket opened by a Vdex from before it is closed (B5d)
    if (scopes.size) { const c = this.counter(); this.broadcast({ t: FRAMES.sync, c }, a => a.did !== me.did && a.scopes.some(s => scopes.has(s))); }
    this.clinkRoomGone(clinkGone); // (B5a: clinks.mjs)
    this.actTake(b.act, results, me.did, items); // its activity entry, if it brought one, and what it took (activity.mjs)
    return { results };
  }
  // POST /t/:t/number (§8.7): two members never take the same quote or invoice number.
  op_number(b, x) {
    const me = this.count(this.device(x));
    if (b.kind !== 'quote' && b.kind !== 'invoice') refuse('bad-request');
    if (!me.scopes.includes('money')) refuse('forbidden');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may);
    // (B4c, idea 7: `y`, a year, for a team whose numbers start again at 1 each year: a counter of its own for that year;
    // `peek`, where the counter stands, taking nothing, for the admins' list of numbers. The server learns a count, never
    // a document.)
    if (b.y !== undefined && !(isInt(b.y) && b.y >= 2000 && b.y <= 2200)) refuse('bad-request');
    // (`plain`: with `y`, a number from the team's one counter that is written with year y in it, for a team that shows
    // the year but does not start again each year. Each year's counter then keeps the highest number written with that
    // year in either way, and the one counter jumps past it, so turning "Start again at 1 each year" on or off never
    // writes a number already written. A build from before `plain` sends `y` only for yearly numbers.)
    if (b.plain !== undefined && (b.plain !== true || b.y === undefined)) refuse('bad-request');
    const yk = b.y === undefined ? null : b.kind + ':' + b.y, key = b.plain ? b.kind : yk || b.kind;
    const at = k => (this.one('SELECT n FROM num WHERE kind = ?', k) || { n: 0 }).n;
    const cur = at(key), floor = b.plain ? at(yk) : 0;
    if (b.peek === true) return { n: Math.max(cur, floor) };
    let n = Math.max(cur, floor) + 1;
    if (b.set !== undefined) { if (!me.admin) refuse('forbidden'); if (!isInt(b.set) || b.set < cur || b.set > 1e12) refuse('bad-request'); n = Math.max(b.set, floor); } // where the counter stands: never backwards
    this.sql.exec(PUT_NUM, key, n);
    if (b.plain && n > floor) this.sql.exec(PUT_NUM, yk, n);   // (B4c, after review)
    return { n };
  }

  /* ----------------------------------------------------- chat ----------------------------------------------------- */
  // POST /t/:t/msg (§9.3, §9.5).
  op_msg(b, x) {
    const me = this.count(this.device(x)), t = now(), scope = typeof b.room === 'string' ? scopeOfRoom(b.room) : null;
    if (!scope || !B22.test(b.id) || !isInt(b.ver) || b.ver < 1 || !isInt(b.e) || (b.files !== undefined && (!Array.isArray(b.files) || b.files.length > LIMITS.messageFiles || !b.files.every(f => FID.test(f))))) refuse('bad-request');
    const cur = this.one('SELECT seq, ver, mid, f, size, at, ct FROM msgs WHERE room = ? AND id = ?', b.room, b.id);
    if (!this.inRoom(me, b.room) || !mayPost(me.role)) refuse('forbidden'); // (a guest sends nothing; a department's room is its admins' and members'; a freelancer posts in a booking's room shared with them: B2)
    if (!me.scopes.includes(scope) && !(isInt(b.f) && (b.f & 2))) refuse('forbidden'); // (one without the Bookings key writes only with the room's own: B2)
    if (this.archived(b.room)) refuse('not-found');
    if (!cur) this.unitRoom(b.room); // (a booking's shoot days have at most UNIT.rooms rooms: B5b)
    // The same id and version twice answers the same seq, so the outbox can retry freely.
    if (cur && cur.ver === b.ver && typeof b.ct === 'string' && same(b64u.enc(new Uint8Array(cur.ct)), b.ct)) return { seq: cur.seq, at: cur.at };
    const ct = this.sealed(me, b, scope, MAGIC.msg, LIMITS.messageSealed, cur ? cur.size : 0);
    if (b.ver === 1 ? !!cur : !cur || b.ver !== cur.ver + 1) refuse(cur || b.ver === 1 ? 'replay' : 'not-found');
    // Who may edit or delete: the message's author, or the admin.
    if (cur && cur.mid !== me.mid && !me.admin) refuse('forbidden');
    if (cur && (cur.f & 1) && !(b.f & 1)) refuse('bad-request'); // a deleted message stays deleted (so it leaves the kept unread counts once)
    // The files it names are finished uploads by this member, for this room, in no other message.
    const fids = b.f & 1 ? [] : [...new Set(b.files || [])], had = cur ? this.all('SELECT fid FROM files WHERE room = ? AND msg = ?', b.room, b.id).map(r => r.fid) : [];
    // One the server no longer has (an upload no message named, deleted after 7 days) is `not-found` with why `file`
    // and the fids, so the device can say which file to send again (outbox.js `file-gone`).
    const lost = fids.filter(fid => !this.one('SELECT 1 AS y FROM files WHERE fid = ?', fid)); if (lost.length) refuse('not-found', { why: 'file', fids: lost });
    for (const fid of fids) { const f = this.one('SELECT room, msg, mid, done FROM files WHERE fid = ?', fid); if (!f.done || f.room !== b.room || (f.msg ? f.msg !== b.id : f.mid !== me.mid)) refuse('forbidden'); }
    const gone = had.filter(f => !fids.includes(f)); let seq = cur ? cur.seq : 0, freed = 0;
    this.state.storage.transactionSync(() => {
      if (!cur) {
        const room = this.one('SELECT seq FROM rooms WHERE room = ?', b.room); seq = (room ? room.seq : 0) + 1;
        this.sql.exec(PUT_ROOM, b.room, scope, seq);
        this.sql.exec('INSERT INTO msgs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', b.room, seq, b.id, 1, me.mid, b.e, b.f, ct.length, t, ct);
      } else this.sql.exec('UPDATE msgs SET ver = ?, e = ?, f = ?, size = ?, at = ?, ct = ? WHERE room = ? AND id = ?', b.ver, b.e, b.f, ct.length, t, ct, b.room, b.id);
      if (cur && !(cur.f & 1) && (b.f & 1)) this.sql.exec('UPDATE unread SET n = n - 1 WHERE room = ? AND lo < ? AND upto >= ? AND mid != ? AND n > 0', b.room, cur.seq, cur.seq, cur.mid); // deleted: one fewer for those who counted it
      for (const fid of fids) this.sql.exec('UPDATE files SET msg = ? WHERE fid = ?', b.id, fid);
      for (const fid of gone) freed += this.forgetFile(fid);
      this.bump(b.room);
    });
    this.addUsage(ct.length - (cur ? cur.size : 0), -freed);
    if (gone.length) this.state.waitUntil(Promise.all(gone.map(fid => removeFile(this.env, this.tid, fid))).catch(() => this.sweepSoon())); // a deleted message's files are freed (or, failing that, swept)
    this.changed();
    const sharedTo = b.room.startsWith('b.') ? this.sharedWith(b.room) : null; // (a freelancer or guest the booking is shared with hears it too: B2)
    this.broadcast({ t: FRAMES.msg, room: b.room, seq, id: b.id, ver: b.ver, mid: cur ? cur.mid : me.mid, e: b.e, f: b.f, at: t, ct: b.ct }, a => a.did !== me.did && mayRoom((me.st.members[a.mid] || {}).role, a.scopes, b.room, sharedTo && sharedTo.has(a.mid) ? [b.room] : null));
    this.actTake(b.act, null, me.did); // its activity entry, if it brought one (activity.mjs)
    return { seq, at: t };
  }
  forgetFile(fid) { const f = this.one('SELECT room, size, n FROM files WHERE fid = ?', fid); if (!f) return 0; this.sql.exec('DELETE FROM files WHERE fid = ?', fid); this.bump(f.room); return f.size + 16 * f.n; }
  // A room's change counter `v` (rulings-7, 9): up by one at every message written or changed, every file named by a
  // message or freed, every upload finished. A booking's copy is confirmed only at the `v` it was made at (op_archive).
  bump(room) { this.sql.exec('INSERT INTO roomv VALUES (?, 1) ON CONFLICT (room) DO UPDATE SET v = v + 1', String(room)); if (parentOf(room)) this.bump(parentOf(room)); } // (a shoot day's room moves its booking's too: its copy holds the days, B5b)
  roomV(room) { return (this.one('SELECT v FROM roomv WHERE room = ?', String(room)) || { v: 0 }).v; }
  // GET /t/:t/room/:room?before=&limit=: a page of a room, newest first below `before`. A room the member does not
  // hold, or where nothing has happened yet, answers as one that is not there (its counter is 0). One that has had no
  // message yet but whose counter an upload moved answers with no messages and that counter: a booking's copy is
  // confirmed at it (rulings-7, 9).
  op_room(b, x, p) {
    const me = this.count(this.device(x)), scope = scopeOfRoom(String(p.room));
    if (!scope || !this.inRoom(me, String(p.room)) || (!this.one('SELECT 1 AS x FROM rooms WHERE room = ?', p.room) && !this.roomV(p.room)) || this.archived(String(p.room))) refuse('not-found');
    const limitN = Math.min(LIMITS.roomPage, Math.max(1, Number(p.limit) || LIMITS.roomPage)), before = Number(p.before) > 0 ? Number(p.before) : Number.MAX_SAFE_INTEGER;
    // `unkeyed=1` (B2, an admin's device, a booking's room): only its messages not yet sealed with the room's own key,
    // whatever their number (an edit keeps its own), for it to seal again (shares.js roomWork); with `after`, also who
    // wrote there after that number and the room's last number, so it names them without reading the rest.
    const unkeyed = p.unkeyed === '1';
    if (unkeyed && (!me.admin || scope !== 'bookings')) refuse('forbidden');
    const v = this.roomV(p.room), rows = this.all('SELECT seq, id, ver, mid, e, f, at, ct FROM msgs WHERE room = ? AND seq < ?' + (unkeyed ? ' AND (f & 2) = 0' : '') + ' ORDER BY seq DESC LIMIT ?', p.room, before, limitN + 1);
    const out = { msgs: rows.slice(0, limitN).map(r => ({ seq: r.seq, id: r.id, ver: r.ver, mid: r.mid, e: r.e, f: r.f, at: r.at, ct: b64u.enc(new Uint8Array(r.ct)) })), more: rows.length > limitN, v };
    if (unkeyed && p.after !== undefined) { out.seq = (this.one('SELECT seq FROM rooms WHERE room = ?', p.room) || { seq: 0 }).seq; out.who = this.all('SELECT DISTINCT mid FROM msgs WHERE room = ? AND seq > ? AND seq <= ?', p.room, Math.max(0, Number(p.after) || 0), out.seq).map(r => r.mid); }
    return out;
  }
  // Read marks (§9.4): a number for a member and room, which only goes up; the member's other devices are told.
  marks(a, marks) {
    const st = this.log(), m = st.members[a.mid], who = { mid: a.mid, role: m.role, scopes: scopesFor(m.role, m.pages, m.chat) };
    for (const room of Object.keys(marks).slice(0, 200)) {
      const seq = marks[room], r = this.inRoom(who, room) && !this.archived(room) ? this.one('SELECT seq FROM rooms WHERE room = ?', room) : null;
      if (!r || !isInt(seq) || seq < 1) continue;
      const to = Math.min(seq, r.seq), was = this.one('SELECT seq FROM reads WHERE mid = ? AND room = ?', a.mid, room);
      if (was && was.seq >= to) continue;
      this.sql.exec(PUT_READ, a.mid, room, to);
      // The kept unread count loses what the mark passed: nothing to count when it reaches what was counted (the usual
      // case), else only the part passed, which no later mark passes again.
      const k = this.one('SELECT mark, lo, upto, n FROM unread WHERE mid = ? AND room = ?', a.mid, room);
      if (k && k.mark === (was ? was.seq : 0)) {
        if (to >= k.upto) this.sql.exec('UPDATE unread SET mark = ?, lo = ?, upto = ?, n = 0 WHERE mid = ? AND room = ?', to, to, to, a.mid, room);
        else { const gone = to > k.lo ? this.one('SELECT COUNT(*) AS n FROM msgs WHERE room = ? AND seq > ? AND seq <= ? AND mid != ? AND (f & 1) = 0', room, k.lo, to, a.mid).n : 0; this.sql.exec('UPDATE unread SET mark = ?, lo = ?, n = ? WHERE mid = ? AND room = ?', to, Math.max(k.lo, to), Math.max(0, k.n - gone), a.mid, room); }
      }
      this.broadcast({ t: FRAMES.read, room, seq: to }, o => o.mid === a.mid && o.did !== a.did);
    }
  }
  op_read(b, x) { const me = this.count(this.device(x)); if (!isObj(b.marks)) refuse('bad-request'); this.marks(me, b.marks); return { ok: true }; }

  /* ----------------------------------------------------- files ----------------------------------------------------- */
  // POST /t/:t/files: reserves the bytes against the quota before a chunk is sent (§9.6).
  op_files(b, x) {
    const me = this.count(this.device(x)), scope = typeof b.room === 'string' ? scopeOfRoom(b.room) : null, t = now();
    if (!scope || !isInt(b.size) || b.size < 1 || !isInt(b.n)) refuse('bad-request');
    if (!this.inRoom(me, b.room) || !mayPost(me.role)) refuse('forbidden'); // (a guest sends nothing; a department's room is its admins' and members'; a freelancer's booking rooms are those shared with them: B2)
    if (this.archived(b.room)) refuse('not-found');
    this.unitRoom(b.room); // (B5b)
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may);
    if (b.size > limit('fileBytes')) refuse('file-size');
    if (b.n !== chunksOf(b.size) || b.n > LIMITS.fileChunks) refuse('bad-request');
    const sealedBytes = b.size + 16 * b.n;
    if (this.usage().files + sealedBytes > limit('quotaFiles', hooks.quota(this.face()).files)) refuse('quota-files');
    if (this.braked('files')) refuse('quota-free');
    if (this.one('SELECT COUNT(*) AS n FROM files WHERE mid = ? AND done = 0', me.mid).n >= LIMITS.uploadsOpen) refuse('busy', { retry: MIN });
    const fid = randomId(16);
    this.sql.exec('INSERT INTO files VALUES (?, ?, NULL, ?, ?, ?, NULL, 0, ?)', fid, b.room, me.mid, b.size, b.n, t);
    this.addUsage(0, sealedBytes);
    this.state.waitUntil(this.wake(Date.now() + LIMITS.uploadHours * HOUR + MIN));
    return { fid, have: [] };
  }
  file(me, fid) {
    const f = FID.test(String(fid)) ? this.one('SELECT fid, room, msg, mid, size, n, done FROM files WHERE fid = ?', fid) : null;
    if (!f || !this.inRoom(me, f.room)) refuse('not-found');
    return f;
  }
  op_fileState(b, x, p) { const me = this.count(this.device(x)), f = this.file(me, p.fid); if (p.mine && f.mid !== me.mid) refuse('forbidden'); return { size: f.size, n: f.n, done: !!f.done }; }
  op_chunkPut(b, x, p) {
    const me = this.count(this.device(x)), f = this.file(me, p.fid);
    if (f.mid !== me.mid || f.done) refuse('forbidden');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may);
    if (!isInt(p.i) || p.i < 0 || p.i >= f.n) refuse('not-found');
    if (p.len !== chunkSize(f.size, f.n, p.i)) refuse(p.len > chunkSize(f.size, f.n, p.i) ? 'too-large' : 'bad-request');
    return { ok: true };
  }
  // After a chunk is in the bucket (files.mjs putChunk): is its file still there? Counted with the put.
  op_chunkKept(b, x, p) { this.device(x); return { kept: FID.test(String(p.fid)) && !!this.one('SELECT 1 AS y FROM files WHERE fid = ?', String(p.fid)) }; }
  // A chunk can be read by a member who holds its room, once the upload is finished (or by its uploader before).
  op_chunkGet(b, x, p) { const me = this.count(this.device(x)), f = this.file(me, p.fid); if ((!f.done && f.mid !== me.mid) || !isInt(p.i) || p.i < 0 || p.i >= f.n) refuse('not-found'); return { ok: true }; }
  op_fileDone(b, x, p) { const me = this.device(x), f = this.file(me, p.fid); if (f.mid !== me.mid) refuse('forbidden'); this.sql.exec('UPDATE files SET done = 1, at = ? WHERE fid = ?', now(), f.fid); if (!f.done) this.bump(f.room); return { ok: true }; }
  // DELETE /t/:t/files/:fid: the uploader, before `done`. The reservation is given back.
  async op_fileDelete(b, x, p) {
    const me = this.count(this.device(x)), f = this.file(me, p.fid);
    if (f.mid !== me.mid || f.done) refuse('not-found');
    this.addUsage(0, -this.forgetFile(f.fid));
    await removeFile(this.env, this.tid, f.fid).catch(() => this.sweepSoon()); // the row is gone: what is left in the bucket goes at the sweep
    return { ok: true };
  }

  // The bucket under the team's files, against the files table (sweepFiles): once a day when the alarm runs, a few
  // pages at a time, and again after a deletion failed. Where it stands is the day's (`sw` in the day's counts: the
  // bucket's own cursor while half done, true once done). → when to go on (only while half done), or null.
  async sweep(t) {
    const d = this.daily(); if (d.sw === true) return null;
    const r = await sweepFiles(this.env, this.tid, typeof d.sw === 'string' ? d.sw : null, fid => FID.test(fid) && !!this.one('SELECT 1 AS y FROM files WHERE fid = ?', fid));
    d.sw = r.cursor || true; this.put('daily', d);
    return r.cursor ? t + MIN : null;
  }
  sweepSoon() { const d = this.daily(); delete d.sw; this.put('daily', d); this.state.waitUntil(this.wake(Date.now() + HOUR).catch(() => {})); }

  /* ------------------------------------------ export, archive, the end ------------------------------------------ */
  // GET /t/:t/export?cursor=: everything this member holds, page by page (§14.3). Allowed while read-only.
  op_exportAll(b, x, p) {
    const me = this.count(this.device(x)), cur = cursorIn(p.cursor), phase = cur.p === 1 ? 1 : 0, after = isInt(cur.a) ? cur.a : 0, room0 = typeof cur.r === 'string' ? cur.r : '';
    const out = { recs: [], msgs: [], rooms: [], files: [], more: true }; let size = 0, last = after, lastRoom = room0;
    // (sizes first, as in a sync: the sealed bytes are read only for what the page takes)
    const rows = phase === 0 ? this.all('SELECT s, k, ver, e, f, c, size FROM recs WHERE c > ? ORDER BY c LIMIT ?', after, LIMITS.exportPage * 4)
      : this.all('SELECT seq AS c, room, seq, id, ver, mid, e, f, at, size FROM msgs WHERE room > ? OR (room = ? AND seq > ?) ORDER BY room, seq LIMIT ?', room0, room0, after, LIMITS.exportPage * 4);
    let full = false;
    for (const r of rows) {
      if (phase === 0 ? me.scopes.includes(r.s) : this.inRoom(me, r.room)) {
        if (out.recs.length + out.msgs.length >= LIMITS.exportPage || (size && size + r.size > limit('syncBytes'))) { full = true; break; }
        size += r.size; const ct = b64u.enc(new Uint8Array(phase === 0 ? this.one('SELECT ct FROM recs WHERE s = ? AND k = ?', r.s, r.k).ct : this.one('SELECT ct FROM msgs WHERE room = ? AND seq = ?', r.room, r.seq).ct));
        if (phase === 0) out.recs.push({ s: r.s, k: r.k, ver: r.ver, e: r.e, f: r.f, c: r.c, ct }); else out.msgs.push({ room: r.room, seq: r.seq, id: r.id, ver: r.ver, mid: r.mid, e: r.e, f: r.f, at: r.at, ct });
      }
      last = r.c; if (phase === 1) lastRoom = r.room;
    }
    const done = !full && rows.length < LIMITS.exportPage * 4;
    if (phase === 0) out.cursor = cursorOut(done ? { p: 1, a: 0 } : { p: 0, a: last });
    else if (!done) out.cursor = cursorOut({ p: 1, a: last, r: lastRoom });
    else {
      out.more = false; out.cursor = '';
      // Each room with its change counter; and every finished file, also an upload no message names yet (`msg` null),
      // which goes with its room when a booking's copy is confirmed: so a device sees it first (rulings-7, 9).
      out.rooms = this.roomsFor(me, { quiet: true }).map(r => ({ ...r, v: this.roomV(r.room) }));
      out.files = this.all('SELECT fid, room, msg, size, n FROM files WHERE done = 1').filter(f => this.inRoom(me, f.room));
    }
    return out;
  }
  // POST /t/:t/archive (§14.2): a booking's copy is confirmed, so its chat and files are deleted and their bytes freed,
  // and nothing more is written there. It deletes, so a token alone is not enough: the admin's device signs the request,
  // with the room's change counter `v` as the copy was made: if the room has changed since, the copy is not the room as
  // it is, and nothing is deleted (409 `conflict`, why `moved`; rulings-7, 9).
  async op_archive(b, x) {
    const me = this.count(this.admin(x)), t = now();
    if (!B22.test(b.k) || (b.how !== 'drive' && b.how !== 'device') || !isInt(b.size) || b.size < 0 || !isInt(b.at) || !isInt(b.v) || b.v < 0 || !noteKeysOk(b.keys) || (b.days !== undefined && !(isInt(b.days) && b.days >= 0))) refuse('bad-request');
    if (!(await verifySig(me.sign, 'archive', { t: this.tid, k: b.k, how: b.how, size: b.size, at: b.at, v: b.v, ...(b.keys ? { keys: b.keys } : {}), ...(b.days !== undefined ? { days: b.days } : {}) }, b.sig))) refuse('forbidden'); // (keys: the note's and the money part's, for the team's keeping rule: keeping.mjs)
    if (!this.one("SELECT 1 AS x FROM recs WHERE s = 'bookings' AND k = ?", b.k)) refuse('not-found');
    if (this.roomV('b.' + b.k) !== b.v) refuse('conflict', { why: 'moved' });
    // (B5b: `days`, signed, the number of shoot days' rooms the copy holds. An older Vdex copies the booking's own chat
    // only and says nothing of days: a booking with day rooms is not archived from it, so nothing is deleted unseen.)
    const dayRooms = this.unitRooms('b.' + b.k);
    if (dayRooms.length && b.days === undefined) refuse('proto', { why: 'days' });
    if (dayRooms.length > (b.days || 0)) refuse('conflict', { why: 'moved' });
    const room = 'b.' + b.k, all = [room, ...dayRooms], fids = all.flatMap(r => this.all('SELECT fid FROM files WHERE room = ?', r).map(f => f.fid)); let text = 0, files = 0; // (with its shoot days' rooms: B5b)
    this.state.storage.transactionSync(() => {
      for (const r of all) text += (this.one('SELECT COALESCE(SUM(size), 0) AS n FROM msgs WHERE room = ?', r) || { n: 0 }).n;
      for (const fid of fids) files += this.forgetFile(fid);
      this.sql.exec('DELETE FROM msgs WHERE room = ?', room); this.sql.exec('DELETE FROM reads WHERE room = ?', room); this.sql.exec('DELETE FROM unread WHERE room = ?', room);   // (the room's row stays, with its number: see archived())
      for (const r of all.slice(1)) { this.sql.exec('DELETE FROM msgs WHERE room = ?', r); this.sql.exec('DELETE FROM reads WHERE room = ?', r); this.sql.exec('DELETE FROM unread WHERE room = ?', r); }   // (and its shoot days' rooms, B5b)
      this.sql.exec('INSERT OR REPLACE INTO arch VALUES (?, ?, ?, ?)', b.k, b.how, b.size, t);
      keepNotes(this, b.k, b.keys, t);
    });
    this.addUsage(-text, -files);
    this.clinkRoomGone([room]); // (its client links go with it: B5a, clinks.mjs)
    for (const fid of fids) await removeFile(this.env, this.tid, fid);
    const c = this.changed(); this.broadcast({ t: FRAMES.sync, c }, a => a.did !== me.did);
    this.actTake(b.act, null, me.did); // its activity entry (activity.mjs)
    return { ok: true, freed: text + files };
  }
  // POST /t/:t/end: the admin deletes the team, with a fresh code and the `end` entry (§11.7). In three steps, so that
  // Stripe never holds the team's queue (review 24): in the queue the code and the entry are checked, as any entry is,
  // and the team marked `ending` (no write is taken from then on); out of it S2 (§12) cancels the team's subscriptions
  // at Stripe, before its data goes; back in it the entry is checked again and taken, and the team deleted. If Stripe
  // does not answer, the team stays, `ending` is cleared, and the refusal (`server`) names the subscriptions that were
  // cancelled all the same (`cancelled`), for the admin to know (rulings-7, 10).
  async op_end(b, x) {
    const t = now();
    await this.serial(async () => {
      this.notEnding();
      const me = this.admin(x), st = me.st;
      if (me.mid !== st.admin) refuse('primary-only'); // (B6: ending the team is the primary admin's)
      if (!isObj(b.entry) || b.entry.op !== 'end') refuse('bad-request');
      const ah = st.members[me.mid].ah; // the code is the admin's own, from the admin's own mailbox (device() holds x.ah to it)
      const code = await mailbox(this.env, ah, 'code', { ah, iat: x.iat, code: String(b.code || ''), purpose: 'forget', did: x.did });
      if (code.status !== 200) refuse(code.body.error === 'tries' ? 'tries' : 'code');
      await this.verify({ prev: b.entry.prev, entries: [b.entry] }, x, { end: true });
      this.pending = null; // nothing is taken yet
      this.put('ending', { at: t });
    });
    let out = null, taken = false;
    try {
      out = hooks.onEnd ? await hooks.onEnd(this.face(), b) : { all: true, done: [], left: [], none: true };
      if (out.left.length) refuse('server');
      return await this.serial(async () => {
        const st = this.log(), checked = await this.verify({ prev: b.entry.prev, entries: [b.entry] }, x, { end: true });
        await this.commit(checked); taken = true;
        this.put('ending', null);
        await hooks.onEnded?.(this.face(), out);
        this.bye(() => true, 'ended'); // each pulls, and believes the entry it then verifies
        await this.destroy({ keepLog: true, members: st });
        return { ok: true };
      });
    } catch (e) {
      if (taken) throw e;
      this.put('ending', null);
      try { await hooks.onEndFailed?.(this.face()); } catch { /* the queue looks again before each try (billing.mjs) */ } // what the end decided to cancel, and has not, is not to be cancelled now
      const cancelled = (out && out.done) || [];
      throw e instanceof Refusal ? new Refusal(e.code, { ...(e.extra || {}), cancelled }) : new Refusal('server', { cancelled });
    }
  }
  // Deleting a team (§10.11): R2 by prefix, then every table, then the members' Mailboxes are released, then the
  // storage is emptied. In steps the alarm resumes. After the admin's `end` the log alone stays a week longer, so a
  // device that was away can verify the entry; a team deleted for non-payment (S2) has no entry and keeps nothing.
  // What is left for good is one mark, so that its devices are answered `ended`.
  async destroy({ keepLog = false, members = null } = {}) {
    const st = members || this.log(), t = now(), tid = this.tid;
    if (!this.kv('going')) this.put('going', { at: t, wipe: keepLog ? t + KEPT_AFTER_END : t });
    if (!(await removePrefix(this.env, `t/${tid}/`))) { await this.wake(Date.now() + 1e3); return false; }
    this.wrapsMoved();
    if (!this.indexed) this.indexes();
    for (const table of ['wraps', 'refused', 'recs', 'rooms', 'msgs', 'reads', 'unread', 'files', 'joins', 'mailq', 'tickets', 'events', 'arch', 'num', 'roomv', 'keepnote', 'digest', 'shares', 'sso_ids', 'ssoback']) this.sql.exec('DELETE FROM ' + table); fownForget(this);   // (what freelancers made, B4b: fown.mjs)
    forgetChecks(this); // what the weekly licence check kept
    this.actForget(); // the activity log (activity.mjs)
    feedForget(this); // every calendar feed (B4c: feeds.mjs)
    clinkForget(this); // every client link (B5a: clinks.mjs; their files went with the prefix)
    lockwordForget(this); // every freelancer's and guest's word on their lock (B5d: lockword.mjs)
    this.unitForget(); // its shoot days' shares (B5b: unit.mjs)
    if (!(await this.domainForget())) { await this.wake(Date.now() + 1e3); return false; } // its domains, let go for another team (B6, B1: domains.mjs)
    this.put('handover', null); // a primary admin's step-down that was waiting (B6)
    this.ssoForget(); // its company sign-in's setup and secret (B6: ssosetup.mjs)
    this.scimForget(); // the staff list, its token and whom it locked out (B6: scim.mjs)
    if (!(await this.ridForget())) { await this.wake(Date.now() + 1e3); return false; } // its routing number leads nowhere (B6: rid.mjs)
    if (st && !this.kv('released')) {
      for (const mid of Object.keys(st.members)) { const m = st.members[mid]; if (m.state === 'member') await mailbox(this.env, m.ah, 'release', { tid, why: 'ended' }); else if (m.state === 'invited') await mailbox(this.env, m.ah, 'uninvite', { tid, mid }); }
      await meter(this.env, 'team-gone', { tid });
      if (this.kv('samlUsed')) { // what it had at Auth0: the Meter knows, and does the deleting (B6: samlmeter.mjs), so nothing here waits for Auth0
        if (!(await this.samlKeep(() => []))) { await this.wake(Date.now() + 1e3); return false; }
        this.put('samlUsed', null);
      }
      this.put('released', true);
    }
    const going = this.kv('going');
    if (now() < going.wipe) { await this.wake(Date.now() + (going.wipe - now())); return true; }
    this.bye(() => true, 'ended');
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
    this.has = false; this.st = undefined; this.mem = null; this.use = undefined; this.c = 0;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)'); this.put('tid', tid); this.put('gone', { at: t });
    this.st = null; this.has = true;
    return true;
  }

  // The owner's wind-down, a step each time the alarm comes (the mark: S2's `down`, put by admin.mjs): every
  // subscription cancelled at Stripe (S2's onWindDown; one Stripe does not answer brings the alarm back), then the admin
  // told by email through the team's own queue, within the day's notices (one that waits for tomorrow's holds the
  // team, at most a week; then it goes all the same, and the log says the email did not), then the team deleted.
  async windDownMarked() { this.sql.exec('DELETE FROM mailq'); await this.wake(Date.now() + 1e3); } // what waited in the queue is no longer true
  async windingDown(t) {
    const face = this.face(), w = this.down();
    if (!w.subs) {
      const r = hooks.onWindDown ? await hooks.onWindDown(face) : { all: true, left: [] };
      if (r.wait) { await this.state.storage.setAlarm(Date.now() + Math.max(1e3, r.wait - now())); return; } // a Buy page may still be open at Stripe
      if (r.left.length) return; // (the cancellation queue has set the alarm for its next try)
      face.kv.put('down', { ...w, subs: t, all: r.all });
      await this.wake(Date.now() + 1e3); return;
    }
    if (!w.told) {
      const queued = await this.mailAdmin('wound-down', { charged: !w.all });
      face.kv.put('down', { ...w, told: t, queued });
      await this.wake(Date.now() + 1e3); return;
    }
    await this.drain();
    const left = (this.one("SELECT MIN(due) AS d FROM mailq WHERE kind = 'wound-down'") || {}).d;
    if (left && t < w.told + 7 * DAY) { await this.state.storage.setAlarm(Math.max(Date.now() + 1e3, left)); return; }
    if (left || !w.queued) console.error('org alarm deleted-untold ' + this.tid);
    if (!w.all) console.error('org subscription-outlives-team ' + this.tid);
    await meter(this.env, 'last-week', { tid: this.tid, until: 0 }).catch(() => null);
    await this.destroy({ keepLog: false });
    hooks.onGone?.(face);
  }

  /* --------------------------------------------------- S2's door --------------------------------------------------- */
  // A call S2's routes make into this team's object (§25.16): `auth` decides who may ('device', 'admin', or nothing
  // for the webhook and the owner's tools, which the Worker has checked).
  // An admin's billing look and Buy are counted like `needed` (count()): paying is how a team is put right, so they
  // are never refused for the day, nor for the admin's share of it that the device's own syncs have used.
  // The owner's tools for the weekly licence check (admin.mjs → check.mjs): never a route of a device's.
  op_check(b) { return this.serial(() => teamCall(this, b)); }
  async op_hook(b, x, p) {
    const owner = p.name === 'admin' && p.auth === '' && (b.op === 'wind-down' || (b.op === 'notice-all' && !this.ending())); // (the owner's tools tell a team winding down apart)
    this.alive(); if (!owner) this.notEnding(); // (an event of Stripe's refused meanwhile is sent again)
    const name = String(p.name), pay = BILL_FREE_HOOKS.includes(name);
    const me = p.auth === 'admin' ? this.count(this.admin(x), pay) : p.auth === 'device' ? this.count(this.device(x), pay) : null;
    return hooks.call(this.face(), name, b, me);
  }

  /* ---------------------------------------------------- alarms ---------------------------------------------------- */
  // One alarm, set to the next thing due. wake() only ever brings it nearer.
  async wake(at) { const cur = await this.state.storage.getAlarm(); if (cur === null || at < cur) await this.state.storage.setAlarm(Math.max(at, Date.now() + 1e3)); }
  // One run that fails (storage, R2, the Meter, Stripe) never ends a team's clock: it is logged and the alarm is set
  // again for an hour on, so the team is still deleted on time and its storage does not outlive the promise.
  async alarm() {
    if (!this.exists()) return;
    this.tid = this.tid || this.kv('tid');
    try { await this.tick(); } catch (e) {
      console.error('org alarm server ' + (this.tid || ''));
      try { const at = await this.state.storage.getAlarm(); if (at === null || at > Date.now() + HOUR) await this.state.storage.setAlarm(Date.now() + HOUR); } catch { /* the runtime tries again */ }
    }
  }
  async tick() {
    const mode = modeOf(this.env), t = now();
    if (!this.indexed && this.log()) this.indexes(); // a team made before them, that no device has opened since, is woken by its alarm alone
    // The emergency stop (§10.11): while closed or unset, alarms delete nothing and send nothing. The time is noted
    // once and added to every deadline when the alarm first fires open again (DOC-6). A server that is not ready (a
    // secret, a binding or the place missing) is closed too: it refuses everyone, so nobody could act on a warning.
    if ((mode !== 'on' && mode !== 'beta') || !(await ready(this.env))) {
      this.bye(() => true, 'closed');
      // …except what a person asked for, or the owner's wind-down (review 36): while closed (and ready), a deletion
      // under way goes on to the end of its first step (the content, the files, the members' sign-ins let go), and a
      // team marked to wind down ends. Only the week the log is kept after an admin's end waits for the server to
      // open, so that devices that were away can still check the end.
      if (mode === 'closed' && (await ready(this.env))) {
        const g = this.kv('going');
        if (g && (!this.kv('released') || g.wipe <= g.at)) { await this.destroy({ keepLog: true }); if (!this.log()) return; }
        else if (!g && this.down()) { await this.windingDown(t); return; }
      }
      if (this.log() && !this.kv('pausedAt')) this.put('pausedAt', t);
      await this.state.storage.setAlarm(Date.now() + HOUR);
      return;
    }
    // Open again after a stop: its time is given to the uploads and to a deletion under way at once.
    const pausedAt = this.kv('pausedAt'), stopped = pausedAt ? Math.max(0, t - pausedAt) : 0;
    if (pausedAt) { this.sql.exec('UPDATE files SET at = at + ? WHERE done = 0 OR msg IS NULL', stopped); const g = this.kv('going'); if (g) this.put('going', { ...g, wipe: g.wipe + stopped }); }
    if (this.kv('going')) { if (pausedAt) this.put('pausedAt', null); await this.destroy({ keepLog: true }); return; }
    if (this.down()) { if (pausedAt) this.put('pausedAt', null); await this.windingDown(t); return; }
    // Nothing on sale (a Stripe setting unset, §12): no team can pay, so no billing deadline runs (no trial ends, no
    // team is deleted, nobody is warned); everything else the alarm does goes on, and it looks again each hour. The
    // billing clock has stood still since the stop or the sale ended, whichever came first (`unsoldAt`, which billing's
    // clock() reads as it reads `pausedAt`), and that time is added to its deadlines once something is on sale again.
    const frozen = !!hooks.onSale && !hooks.onSale(this.env), unsoldAt = this.kv('unsoldAt');
    const since = Math.min(pausedAt || Infinity, unsoldAt || Infinity), paused = !frozen && since < t ? t - since : 0;
    const st = this.log(); if (!st) return;
    await this.drain();
    // Uploads not finished in 24 hours, and finished ones no message has named in 7 days, are deleted and their bytes
    // freed. (A message sent later naming such a file is refused `not-found` with why `file`: op_msg.) Every row goes
    // before the first wait on the bucket: a message that comes while the bucket is asked then finds its file gone and
    // is refused, rather than being taken for a file deleted after it.
    const old = this.all('SELECT fid FROM files WHERE (done = 0 AND at < ?) OR (done = 1 AND msg IS NULL AND at < ?)', t - LIMITS.uploadHours * HOUR, t - UNNAMED_KEPT); let freed = 0;
    for (const f of old) freed += this.forgetFile(f.fid);
    if (freed) this.addUsage(0, -freed);
    for (const f of old) await removeFile(this.env, this.tid, f.fid);
    // A join link's package and wraps go at its expiry, by this clock, whether or not a device has signed `lapse` yet.
    for (const mid of Object.keys(st.members)) { const m = st.members[mid]; if (m.state === 'invited' && t > m.exp) this.closeInvitation(mid); }
    { const h = this.kv('handover'); if (h && h.exp <= t) this.put('handover', null); } // a step-down nobody accepted in its 7 days (B6)
    const swept = await this.sweep(t).catch(() => t + HOUR);
    this.sql.exec('DELETE FROM tickets WHERE exp < ?', t - LIMITS.ticketKeptHours * HOUR);
    const told = this.kv('reported') || {}, u = this.usage(), d = this.daily();
    if (told.text !== u.text || told.files !== u.files || told.reqs !== this.reqs() || told.day !== d.day) await this.report().catch(() => {});
    const checkAt = await weekly(this, t); // the weekly licence check, at the team's own day and hour (check.mjs): before the queue is looked at, as it may queue a warning
    let next = Infinity; const due = at => { if (at && at < next) next = at; };
    due((this.one('SELECT MIN(due) AS d FROM mailq') || {}).d);
    const up = (this.one('SELECT MIN(at) AS a FROM files WHERE done = 0') || {}).a; if (up) due(up + LIMITS.uploadHours * HOUR + MIN);
    const unnamed = (this.one('SELECT MIN(at) AS a FROM files WHERE done = 1 AND msg IS NULL') || {}).a; if (unnamed) due(unnamed + UNNAMED_KEPT + MIN);
    due(swept);
    due((this.kv('handover') || {}).exp);
    due(checkAt);
    due(await this.keepTick(t).catch(() => t + HOUR)); // how long the team keeps things (keeping.mjs, idea 25)
    due(await this.digestTick(t).catch(() => t + HOUR)); // the members' digests (digest.mjs, idea 19)
    due(await Promise.resolve().then(() => this.actTick(t)).catch(() => t + HOUR)); // the activity log's keeping (activity.mjs, B2 idea 9)
    due(await this.domainTick(t, stopped).catch(() => t + HOUR)); // the team's domains looked at again (domains.mjs, B6 B1)
    due(await this.samlTick(t, stopped).catch(() => t + HOUR)); // SAML's certificates, drafts and what is at Auth0 (saml.mjs, B6)
    due(await this.scimTick(t).catch(() => t + HOUR)); // people the staff list has gone whom no admin has dealt with (scimtell.mjs, B6)
    due(this.ssoTick(t)); // company sign-ins on their way that ran out (sso.mjs, B6)
    due((this.one('SELECT MIN(due) AS d FROM mailq') || {}).d); // (again: the digests just queued go out in seconds, not at the next alarm)
    if (frozen) { if (unsoldAt !== Math.min(since, t)) this.put('unsoldAt', Math.min(since, t)); due(t + HOUR); due(await hooks.onUnsold(this.face(), t)); }
    else { due(await hooks.onAlarm(this.face(), t, { paused })); if (unsoldAt) this.put('unsoldAt', null); }
    if (pausedAt) this.put('pausedAt', null);
    if (next !== Infinity) await this.state.storage.setAlarm(Date.now() + Math.max(1e3, next - t));
  }
}
// How long a team keeps things (idea 25): GET/POST …/keep and the alarm's part, in keeping.mjs.
Object.assign(Team.prototype, keepOps);
// What each kind of thing takes (idea 24): GET …/space, in usage.mjs.
Object.assign(Team.prototype, usageOps);
Object.assign(Team.prototype, shareOps); // (B2: shares.mjs)
Object.assign(Team.prototype, unitOps); // (B5b: unit.mjs)
// The digest (idea 19): GET/POST …/digest and the alarm's part, in digest.mjs.
Object.assign(Team.prototype, digestOps);
// The admin activity log (B2, idea 9): GET/POST …/activity, the entries that come with writes, and the alarm's part, in activity.mjs.
Object.assign(Team.prototype, actOps);
Object.assign(Team.prototype, feedOps); // (B4c: feeds.mjs)
Object.assign(Team.prototype, clinkOps); // (B5a: clinks.mjs)
Object.assign(Team.prototype, lockwordOps); // (B5d: lockword.mjs)
Object.assign(Team.prototype, policyOps); // (B6, A3: policy.mjs, the session length)
Object.assign(Team.prototype, domainOps); // (B6, B1: domains.mjs, the team's email domains)
Object.assign(Team.prototype, ssoSetupOps, ssoOps, samlOps, ridOps); // (B6: ssosetup.mjs, sso.mjs, saml.mjs, rid.mjs: company sign-in)
Object.assign(Team.prototype, scimOps); // (B6: scim.mjs, the staff list from the company's provider)
Object.assign(Team.prototype, scimTellOps); // (…and how the admins hear of it: scimtell.mjs)
