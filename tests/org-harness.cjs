// The organisation Worker for specs (docs/organisations-design.md §20.1): the real cloudflare/worker.mjs, bundled as
// Wrangler bundles it and run in workerd through Miniflare, with SQLite-backed Team, Mailbox and Meter objects, an R2
// bucket, WebSockets, and Resend faked (its emails are kept here and never leave the machine). Secrets are made at
// random for each run. Needs `npm ci --prefix cloudflare`.
//
//   const { startOrg } = require('../org-harness.cjs');
//   const org = await startOrg({ vars: { ORG: 'on' } });
//
// startOrg(options) → org
//   options.vars       Worker variables (ORG, ORG_APPS, ORG_PLAN, ORG_BETA_EMAILS, ORG_EMAILS_PER_DAY, REVIEW_EMAIL …).
//                      ORG is unset unless given; ORG_PLACE is `auto`
//   options.limits     limits made small from the start: authStartMs (the half second of auth/start; 0 to hurry),
//                      requestsDay, quotaText, quotaFiles, fileBytes, wrapsBatch, deviceBurst, openPerMinute,
//                      openPerDay, refusedPerSignInDay, codesPerRequesterDay, startCodesPerRequesterDay,
//                      codesPerTrialTeamDay, invitePerTeamDay, joinsPerRequesterHour/Day, freeAllText/Files/Requests,
//                      clockSkewMs … (cloudflare/org/secrets.mjs limit())
//   options.bindings   false: no objects, no bucket and no secrets are bound at all (the proof that nothing can be
//                      created while ORG is unset)
//   options.publish    true: writes this harness's address to <VDEX_ROOT>/.org-harness.json, so the test server
//                      (tests/lib.mjs serve()) passes /org/…, the socket upgrade and the licence status answer's `org`
//                      member through to it for browser specs; removed again by stop()
//   options.persist    a folder for the objects' storage (to look at what was written); default: memory
//   options.outbound   async (request) → Response | undefined, asked before the built-in fakes (S2: Stripe)
//   options.keys       licence keys in place of desktop/licence-keys.json ({ 1: …, 2: … }), with vars.LICENCE_SHOP_KEY
//
// org.url                              'http://127.0.0.1:<port>'
// org.fetch(path, { method, body, token, ip, head, headers, raw }) → { status, body, headers }
//                                      body is JSON (or text, or with raw: true a Buffer); `ip` is the requester's
//                                      internet address; `head` is sent as X-Org-Head
// org.set({ vars, limits, skew, reset })  changes the running Worker (a var or limit of null goes back to the real one)
// org.skew(ms), org.now()              the server's clock, moved; and what it reads now
// org.mail                             every email "sent": { to, from, subject, text, html, key, at }
// org.codeFor(email, { after })        the newest 6-digit code emailed to an address (waits up to 3 s; null if none)
// org.settle()                         waits until emails on their way have arrived
// org.logs                             every line the Worker wrote to its log: { level, message }
// org.peek({ team | mailbox | trial | meter | name })   what an object holds (tests/org-worker-entry.mjs)
// org.alarm({ team | mailbox | meter })                 runs that object's alarm now
// org.bill(tid, sub, set)              changes fields of one subscription in a team's billing record (a test-only seam)
// org.flush(within = 6000)             runs now every team's alarm set to go off within that many ms (rulings-7, 15)
// org.cpu({ entries, wraps })          processor time for reduce() and checkWrap(), measured inside workerd
// org.hooks({ mayWrite: 'read-only' | 'over-seats', maySeat, seats, state, quota } | { reset: true })
//                                      stands in for S2's billing through the same `hooks` object S2 fills (§25.16)
// org.trialClear(address)              the address's trial name may start a trial again (as the owner's allow-start)
// org.socket(tid, ticket, { ip })      → { ws, frames, wait(type, ms), send(obj), close(), opened } a WebSocket on /org/t/<tid>/live
// org.person(email, { kind, ip })      → a Person: a device with K's modules as its client (below)
// org.K                                { keys, log, envelope, proto }: js/org/*.js as loaded here
// org.stop()
//
// ssoTeam(org, { days, claim, only })  a team whose people sign in with their company, on any org startOrg() made: on
//                                      Enterprise (org.hooks: any other stand-in set there goes), each device let in by an
//                                      admin, its domain proven, a stand-in provider (org-mock-idp.cjs) saved, tested and
//                                      turned on, all through the real routes; → { …, S: org-sso-flow.cjs's helpers }
//   days: the team's session length (1, 7 or 30)    claim: the length the company sends (vdex_session_days)
//   only: company sign-in only is on (T.only(on) turns it on and off)     domain, provider, admin: as it says below
//   T.ada (the primary admin, a Person: signed in by an emailed code), T.tid, T.domain, T.idp
//   T.as(email, more)                  who is signed in at the company now, having signed in there this moment
//   T.signIn(p, o)                     p signs in with the company, its first link's code included → the last answer of finish
//   T.device(email, { kind })          a person's device as T.signIn left it; T.member(email, pages)  somebody in the team, who
//                                      signed in with an emailed code (T.signIn(p) then gives them a company's)
//
// A Person (one device of one address) keeps what a device keeps: its keys, token, the log it has verified (`state`,
// `entries`), its key ring, its cursor.
//   p.signIn(purpose = 'join', { code, terms }) → the verify answer; sets p.token, p.ah
//   p.api(method, path, body, extra)            a signed-in request (path below /org, as '/t/' + tid + '/sync')
//   p.startTeam({ email })                      makes every key, the genesis and its wraps, posts /org/teams → the answer; sets p.tid
//   p.sync()                                    pulls: verifies new log entries, opens and keeps wraps → the sync answer
//   p.post(op, body, extra)                     appends one log entry (extra: wraps, bundle, pack, mail) → the answer
//   p.invite(email, pages, { link, mail })      prepare + invite → { mid, ah, link?, res }
//   p.join(tid, mid, { email })                 posts the signed join request → the answer; p.joined() polls GET /org/join and takes the log and wraps
//   p.admit(req, via = 'auto')                  appends the admission and supplies the new device's keys
//   p.supply()                                  wraps and posts every key the server lists as needed that this device holds
//   p.wraps(list)                               wraps of its ring's keys for [{ s, e, to }]
//   p.rotate(scope)                             a new key for a scope, with wraps for every holder
//   p.push(rid, body, { base, ver, gone, reads, floor })  seals a record and pushes it → the item's result (keeps versions in p.recs)
//   p.say(room, text, { id, ver, files, gone, edited, after })  seals a message and posts it → the answer
//   p.upload(room, bytes, { stopAfter, done })  reserves, seals, puts every chunk, finishes → { fid, file, n, size, chunks, meta }
//   p.openRec(rec), p.openMsg(msg)              opens what another device sealed, against this device's own log and ring
//   p.ticket()                                  → a socket ticket; p.live() → org.socket() with one
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const REPO = path.resolve(__dirname, '..');
const NM = path.join(REPO, 'cloudflare/node_modules');
const SITE = 'https://vdex.crowmade.app';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rid22 = () => crypto.randomBytes(16).toString('base64url').slice(0, 22);

async function startOrg(options = {}) {
  if (!fs.existsSync(path.join(NM, 'miniflare'))) throw new Error('the organisation specs need Wrangler\'s runtime: run npm ci --prefix cloudflare');
  const ROOT = options.root || process.env.VDEX_ROOT || REPO;
  const esbuild = require(path.join(NM, 'esbuild')), { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  // The entry lives in tests/, which the scratch copy leaves out: its imports ('../cloudflare/…', '../js/…') are
  // resolved from the root of the copy under test instead.
  const built = await esbuild.build({ stdin: { contents: fs.readFileSync(path.join(__dirname, 'org-worker-entry.mjs'), 'utf8').replace(/from '\.\.\//g, "from './"), resolveDir: ROOT, sourcefile: 'org-worker-entry.mjs', loader: 'js' }, bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent',
    plugins: options.keys ? [{ name: 'test-keys', setup(b) { b.onLoad({ filter: /licence-keys\.json$/ }, () => ({ contents: JSON.stringify(options.keys), loader: 'json' })); } }] : [] });
  const K = { keys: await import(path.join(ROOT, 'js/org/keys.js')), log: await import(path.join(ROOT, 'js/org/log.js')), envelope: await import(path.join(ROOT, 'js/org/envelope.js')), proto: await import(path.join(ROOT, 'js/org/proto.js')) };
  const mail = [], logs = [];
  const outbound = async request => {
    const u = new URL(request.url), name = u.hostname === 'cloudflare-dns.com' ? u.searchParams.get('name') : null, said = name && org.dns.get(name); // (org.dns, org.idps: ssoTeam's, and org-sso-flow.cjs's)
    if (said) return new Response(JSON.stringify({ Status: 0, Answer: [{ name, type: 16, TTL: 300, data: JSON.stringify(said) }] }), { headers: { 'Content-Type': 'application/dns-json' } });
    if (options.outbound) { const r = await options.outbound(request.clone()); if (r) return r; }
    for (const idp of org.idps) { const r = await idp.handle(request.clone()); if (r) return r; }
    if (name && org.idps.length) return new Response(JSON.stringify({ Status: 3 }), { headers: { 'Content-Type': 'application/dns-json' } });
    if (u.hostname === 'api.resend.com') {
      const b = await request.json().catch(() => ({}));
      if (org.mailStatus !== 200) return new Response('{}', { status: org.mailStatus });
      mail.push({ to: (b.to || [])[0], from: b.from, subject: b.subject, text: b.text, html: b.html, headers: b.headers, key: request.headers.get('idempotency-key'), auth: request.headers.get('authorization'), at: Date.now() });
      return new Response(JSON.stringify({ id: 'email_' + mail.length }), { status: 200 });
    }
    return new Response('unexpected', { status: 599 });
  };
  const bound = options.bindings !== false;
  const bindings = { ...(bound ? { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64'), RESEND_API_KEY: 're_test_' + crypto.randomBytes(6).toString('hex'), ORG_PLACE: 'auto' } : {}), ...(options.vars || {}) };
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: built.outputFiles[0].text, compatibilityDate: '2026-10-01', host: '127.0.0.1', port: 0, kvNamespaces: ['LICENCES'], bindings, outboundService: outbound,
    ...(bound ? { durableObjects: { TEAM: { className: 'Team', useSQLite: true }, MAILBOX: { className: 'Mailbox', useSQLite: true }, METER: { className: 'Meter', useSQLite: true } }, r2Buckets: ['ORG_FILES'] } : {}),
    ...(options.persist ? { resourcePersistencePath: options.persist } : {}),
    serviceBindings: { ASSETS: req => new Response('static file ' + new URL(req.url).pathname) },
    handleStructuredLogs: ({ level, message }) => { logs.push({ level, message: String(message) }); },
  }));
  const url = String(await mf.ready).replace(/\/$/, '');
  let skew = 0, ips = 0;
  const org = {
    url, mail, logs, K, mailStatus: 200, mf, dns: new Map(), idps: [],
    now: () => Date.now() + skew,
    // `alone`: for a body the server refuses from its length, before reading it. It may answer and close while the
    // body is still on its way, which a shared connection reports as a failed fetch. So the request goes on a
    // connection of its own, and a connection the server closed is an answer too: { cut: true }, with the status if
    // one came (0 if none). `parts` (strings or bytes, implies `alone`): a body sent in pieces with no length
    // (chunked), on a connection of its own for the same reason: a server that stops reading at its limit closes it.
    async fetch(p, { method = 'GET', body, token, ip, head, headers = {}, raw = false, alone = false, parts = null } = {}) {
      const h = { ...(ip ? { 'X-Test-IP': ip } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(head !== undefined && head !== null ? { 'X-Org-Head': String(head) } : {}), ...headers };
      let data = body;
      if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== 'string') { data = JSON.stringify(body); h['Content-Type'] = h['Content-Type'] || 'application/json'; }
      if (alone || parts) return new Promise(done => {
        const u = new URL(url + p), bytes = data === undefined ? Buffer.alloc(0) : Buffer.from(data);
        const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, agent: false, headers: { ...h, ...(parts ? {} : { 'Content-Length': bytes.length }), Connection: 'close' } }, res => {
          const parts = [], cut = () => done({ cut: true, status: res.statusCode || 0, body: null, headers: res.headers });
          res.on('data', d => parts.push(d)); res.on('error', cut); res.on('close', cut);
          res.on('end', () => { const buf = Buffer.concat(parts); let out = buf; if (!raw) { const text = buf.toString('utf8'); try { out = JSON.parse(text); } catch { out = text; } } done({ status: res.statusCode, body: out, headers: res.headers }); });
        });
        req.on('error', () => done({ cut: true, status: 0, body: null }));
        if (!parts) req.end(bytes); else { for (const x of parts) if (!req.destroyed) req.write(x); req.end(); }
      });
      const res = await fetch(url + p, { method, headers: h, body: data, redirect: 'manual' });
      const buf = Buffer.from(await res.arrayBuffer());
      let out = buf; if (!raw) { const text = buf.toString('utf8'); try { out = JSON.parse(text); } catch { out = text; } }
      return { status: res.status, body: out, headers: res.headers };
    },
    async set(change) { if (typeof change.skew === 'number') skew = change.skew; if (change.reset) skew = typeof change.skew === 'number' ? change.skew : 0; return (await org.fetch('/_test/set', { method: 'POST', body: change })).body; },
    skew: ms => org.set({ skew: ms }),
    peek: what => org.fetch('/_test/peek?' + new URLSearchParams(what)).then(r => r.body),
    alarm: what => org.fetch('/_test/alarm?' + new URLSearchParams(what), { method: 'POST' }).then(r => r.body),
    bill: (tid, sub, set) => org.fetch('/_test/bill?team=' + encodeURIComponent(tid), { method: 'POST', body: { sub, set } }).then(r => r.body),
    flush: (within = 6000) => org.fetch('/_test/flush?within=' + within, { method: 'POST' }).then(r => r.body),
    cpu: body => org.fetch('/_test/cpu', { method: 'POST', body }).then(r => r.body),
    hooks: body => org.fetch('/_test/hooks', { method: 'POST', body }).then(r => r.body),
    trialClear: name => org.fetch('/_test/trial-clear?' + new URLSearchParams({ name }), { method: 'POST' }).then(r => r.body),
    async settle(ms = 150) { let n = -1; while (n !== mail.length) { n = mail.length; await sleep(ms); } },
    async codeFor(email, { after = 0, wait = 3000 } = {}) {
      const until = Date.now() + wait, to = String(email).toLowerCase();
      for (;;) {
        const m = mail.filter(x => String(x.to).toLowerCase() === to && x.at >= after && /^\d{6} is your Vdex code$/.test(x.subject)).pop();
        if (m) return m.subject.slice(0, 6);
        if (Date.now() > until) return null;
        await sleep(40);
      }
    },
    // A WebSocket on the live address. `frames` collects what the server sends; wait(type) resolves with the next
    // frame of that type (or null after ms). The device says `ping` first, as live.js does.
    socket(tid, ticket, { ip, ping = true } = {}) {
      const frames = [], waiting = [];
      const ws = new WebSocket(url.replace(/^http/, 'ws') + '/org/t/' + tid + '/live?k=' + encodeURIComponent(ticket || ''), ip ? { headers: { 'X-Test-IP': ip } } : undefined);
      const s = { ws, frames, closed: null, opened: new Promise(res => { ws.addEventListener('open', () => { if (ping) ws.send('ping'); res(true); }); ws.addEventListener('error', () => res(false)); }) };
      ws.addEventListener('message', e => {
        if (e.data === 'pong') { frames.push({ t: 'pong' }); return; }
        let f; try { f = JSON.parse(e.data); } catch { f = { t: '?', data: e.data }; }
        frames.push(f);
        for (const w of waiting.splice(0)) if (!w(f)) waiting.push(w);
      });
      ws.addEventListener('close', e => { s.closed = { code: e.code, reason: e.reason }; });
      s.wait = (type, ms = 3000, from = 0) => new Promise(res => {
        const had = frames.slice(from).find(f => f.t === type); if (had) return res(had);
        const timer = setTimeout(() => res(null), ms);
        waiting.push(f => { if (f.t !== type) return false; clearTimeout(timer); res(f); return true; });
      });
      s.send = obj => ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
      s.close = () => { try { ws.close(); } catch { /* closed */ } };
      return s;
    },
    async person(email, opts = {}) { const p = new Person(org, email, { ip: '10.9.' + Math.floor(++ips / 250) + '.' + (ips % 250 + 1), ...opts }); await p.init(); return p; },
    async stop() {
      if (published) { try { fs.rmSync(published, { force: true }); } catch { /* gone */ } }
      await mf.dispose().catch(() => {});
    },
  };
  let published = null;
  if (options.limits || options.skew) await org.set({ limits: options.limits || {}, ...(options.skew ? { skew: options.skew } : {}) });
  if (options.publish) { published = path.join(ROOT, '.org-harness.json'); fs.writeFileSync(published, JSON.stringify({ url, pid: process.pid })); }
  return org;
}

/* ------------------------------------------------- a device, as a client ------------------------------------------------- */
class Person {
  constructor(org, email, { kind = 'web', ip } = {}) { Object.assign(this, { org, email, kind, ip, token: null, ah: null, tid: null, mid: null, state: null, entries: [], ring: {}, cursor: '', recs: {}, rooms: {} }); }
  async init() { const { keys } = this.org.K, d = await keys.newDevice(); this.dev = await keys.openDevice(d.jwk, d.pub); this.did = d.did; return this; }
  async signIn(purpose = 'join', { code, terms } = {}) {
    const { proto } = this.org.K, after = Date.now();
    const started = await this.org.fetch('/org/auth/start', { method: 'POST', ip: this.ip, body: { email: this.email, purpose, terms: terms || proto.ORG_TERMS_VERSION } });
    this.started = started;
    if (started.status !== 200) return started;
    const typed = code || (await this.org.codeFor(this.email, { after })) || '000000', at = this.org.now();
    const proof = await this.dev.sign('auth', { email: this.email, purpose, did: this.did, at });
    const r = await this.org.fetch('/org/auth/verify', { method: 'POST', ip: this.ip, body: { email: this.email, code: typed, purpose, device: { did: this.did, sign: this.dev.pub.sign, dh: this.dev.pub.dh, kind: this.kind }, at, proof } });
    if (r.status === 200) { this.token = r.body.token; this.ah = r.body.ah; }
    return r;
  }
  api(method, p, body, extra = {}) { const headers = this.reads !== undefined ? { 'X-Org-Reads': String(this.reads), ...(extra.headers || {}) } : extra.headers; return this.org.fetch('/org' + p, { method, body, token: this.token, ip: this.ip, head: this.state ? this.state.n : undefined, ...extra, ...(headers ? { headers } : {}) }); }   // (`reads`: sent as X-Org-Reads, what a build of the device lock says it reads: B5d)
  get head() { return { n: this.state.n, h: this.state.head }; }
  async take(entries) { const { log } = this.org.K; for (const e of entries || []) { if (this.state && e.n <= this.state.n) continue; this.state = await log.reduce(this.state, e); this.entries.push(e); } }
  // Everything a team starts with: a key for each scope (nine; eight for a team made before the clients scope), the recovery key and bundle, the genesis, and each key wrapped for
  // this device and for the recovery key.
  // `scopes`: those the team is made with (a team made before the clients scope: proto.BASE_SCOPES).
  async makeTeam({ scopes } = {}) {
    const { keys, log, proto } = this.org.K, mid = 'm_' + rid22().slice(0, 16), recovery = await keys.newRecovery(), ring = {}, kcs = {}, made = scopes || proto.SCOPES;
    for (const s of made) { const k = keys.newScope(); ring[s] = { blind: k.blind, keys: { 1: k.key } }; kcs[s] = await keys.kcOf(k.key, k.blind); }
    const g = await log.genesis({ me: this.dev, admin: { mid, ah: this.ah }, recovery: { sign: recovery.pub.sign, dh: recovery.pub.dh, kc: recovery.kc }, kcs, terms: proto.ORG_TERMS_VERSION, at: this.org.now() });
    const wraps = [];
    for (const s of made) for (const [to, toDh] of [[this.did, this.dev.pub.dh], ['recovery', recovery.pub.dh]]) wraps.push(await keys.wrap({ tid: g.tid, s, e: 1, key: ring[s].keys[1], blind: ring[s].blind, to, toDh, by: this.dev }));
    return { genesis: g.entry, tid: g.tid, mid, bundle: recovery.bundle, wraps, ring, recovery, terms: proto.ORG_TERMS_VERSION };
  }
  async startTeam({ email = this.email, made, scopes } = {}) {
    const t = made || (await this.makeTeam({ scopes }));
    const r = await this.api('POST', '/teams', { genesis: t.genesis, bundle: t.bundle, wraps: t.wraps, terms: t.terms, ...(email ? { email } : {}) });
    if (r.status === 200 || r.status === 201) { this.tid = t.tid; this.mid = t.mid; this.ring = t.ring; this.recovery = t.recovery; this.state = null; this.entries = []; await this.take([t.genesis]); }
    this.made = t;
    return r;
  }
  signer(by) { const { log } = this.org.K, mid = log.memberOf(this.state, by); return mid ? this.state.members[mid].devices[by].sign : null; }
  async keep(wraps) {
    const { keys } = this.org.K; let kept = 0;
    for (const w of wraps || []) {
      if (w.to !== this.did) continue;
      try { const k = await keys.unwrap(w, { tid: this.tid, me: this.dev, byPub: this.signer(w.by), kc: (this.state.kcs[w.s] || {})[w.e] }); this.ring[w.s] = keys.ringWith(this.ring[w.s], w.e, k.key, k.blind); kept++; } catch (e) { (this.refusedWraps = this.refusedWraps || []).push({ w, why: e.code }); }
    }
    return kept;
  }
  async sync() {
    const r = await this.api('GET', '/t/' + this.tid + '/sync?since=' + encodeURIComponent(this.cursor));
    if (r.status !== 200) return r;
    await this.take(r.body.log); await this.keep(r.body.wraps);
    this.cursor = r.body.cursor; this.last = r.body;
    for (const rec of r.body.recs) this.recs[rec.s + '|' + rec.k] = rec;
    return r;
  }
  async entry(op, body) { return this.org.K.log.append(this.state, this.dev, op, body, this.org.now()); }
  async post(op, body, extra = {}) {
    const entry = await this.entry(op, body);
    const r = await this.api('POST', '/t/' + this.tid + '/log', { prev: this.state.head, entries: [entry], ...extra });
    if (r.status === 200) await this.take([entry]);
    return r;
  }
  async wraps(list, state = this.state) {
    const { keys, log } = this.org.K, out = [];
    for (const n of list) { const to = log.recipient(state, n.to), k = this.ring[n.s]; if (!to || !k || !k.keys[n.e]) continue; out.push(await keys.wrap({ tid: this.tid, s: n.s, e: n.e, key: k.keys[n.e], blind: keys.blindAt(k, n.e), to: n.to, toDh: to.dh, by: this.dev })); }
    return out;
  }
  async supply() {
    const s = await this.sync(); if (s.status !== 200) return s;
    const wraps = await this.wraps(s.body.needs), batch = this.org.K.proto.LIMITS.wrapsBatch; // at most 50 in a request
    let out = { status: 200, body: { taken: 0, refused: 0 } };
    for (let i = 0; i < wraps.length; i += batch) {
      const r = await this.api('POST', '/t/' + this.tid + '/wraps', { wraps: wraps.slice(i, i + batch) });
      if (r.status !== 200) return r;
      out = { status: 200, body: { taken: out.body.taken + r.body.taken, refused: out.body.refused + r.body.refused } };
    }
    return out;
  }
  async invite(email, pages = this.org.K.proto.DEFAULT_PAGES, { link = false, mail = true, days = 14 } = {}) {
    const { keys, proto } = this.org.K;
    const prep = await this.api('POST', '/t/' + this.tid + '/invite/prepare', { email });
    if (prep.status !== 200) return { res: prep };
    const mid = 'm_' + rid22().slice(0, 16), body = { mid, ah: prep.body.ah, pages: [...pages], exp: this.org.now() + days * 86400e3 }, extra = {};
    let made = null;
    if (link) { made = await keys.newLink({ tid: this.tid, mid }); body.link = made.pub; extra.pack = made.pack; }
    if (mail) extra.mail = { mid, email };
    // the link's wraps are checked against the state after the entry: build them for it
    const entry = await this.entry('invite', body), next = await this.org.K.log.reduce(this.state, entry);
    if (link) extra.wraps = await this.wraps(proto.scopesFor('member', pages).map(s => ({ s, e: next.scopes[s].e, to: 'link:' + mid })), next);
    const res = await this.api('POST', '/t/' + this.tid + '/log', { prev: this.state.head, entries: [entry], ...extra });
    if (res.status === 200) await this.take([entry]);
    return { mid, ah: prep.body.ah, link: made, res, prep };
  }
  async request(tid, mid) { return this.org.K.log.joinRequest(this.dev, { tid, mid, terms: this.org.K.proto.ORG_TERMS_VERSION, at: this.org.now() }); }
  async join(tid, mid, { email, req } = {}) {
    this.req = req || (await this.request(tid, mid));
    const r = await this.api('POST', '/join', { tid, mid, req: this.req, ...(email ? { email } : {}) });
    if (r.status === 200) { this.tid = tid; this.mid = mid; }
    return r;
  }
  // GET /org/join: once admitted, the whole log (verified against the team's id) and this device's wraps.
  async joined() {
    const r = await this.api('GET', '/join?tid=' + this.tid);
    if (r.status === 200 && r.body.state === 'admitted') {
      this.state = null; this.entries = []; let page = r.body;
      for (;;) { await this.take(page.log); if (!page.more) break; page = (await this.api('GET', '/join?tid=' + this.tid + '&from=' + (this.state.n + 1))).body; }
      if (this.state.tid !== this.tid) throw new Error('not this team\'s log');
      await this.keep(r.body.wraps); this.mid = r.body.mid;
    }
    return r;
  }
  async admit(req, via = 'auto') {
    const r = await this.post('admit', { mid: req.mid, device: { did: req.did, sign: req.sign, dh: req.dh }, via, req });
    if (r.status === 200) r.supplied = await this.supply();
    return r;
  }
  async rotate(s) {
    const { keys, log } = this.org.K, key = keys.newScope().key, e = this.state.scopes[s].e + 1, kc = await keys.kcOf(key, this.ring[s].blind);
    const entry = await this.entry('rotate', { s, e, kc }), next = await log.reduce(this.state, entry), was = this.ring[s];
    this.ring[s] = keys.ringWith(was, e, key, was.blind);
    const wraps = await this.wraps(log.holders(next, s).map(to => ({ s, e, to })), next);
    const r = await this.api('POST', '/t/' + this.tid + '/log', { prev: this.state.head, entries: [entry], wraps });
    if (r.status === 200) await this.take([entry]); else this.ring[s] = was;
    return r;
  }
  // A record, sealed and pushed. Keeps what the server holds (p.recs) so the next version names the one before.
  async seal(rid, body, { base, ver, gone = false } = {}) {
    const { envelope, keys, proto } = this.org.K, s = proto.scopeOfRid(rid), k = await keys.blindOf(this.ring[s].blind, rid), cur = this.recs[s + '|' + k];
    const b = base !== undefined ? base : cur ? cur.ver : 0;
    const item = await envelope.sealRecord({ tid: this.tid, me: this.dev, head: this.head, ring: this.ring, rid, ver: ver !== undefined ? ver : b + 1, pv: cur ? await envelope.pvOf(cur.ct) : '', body: gone ? null : body, at: this.org.now() });
    return { ...item, base: b };
  }
  // `reads`: the level the push declares (a build before the approvals floor declares none, §15.15); `floor`: an
  // admin's team:main item names the level the team's writers need from then on.
  async push(rid, body, opts = {}) {
    const sealed = await this.seal(rid, body, opts), item = { ...sealed, ...(opts.floor !== undefined ? { floor: opts.floor } : {}), ...(opts.lock !== undefined ? { lock: opts.lock } : {}) };   // (`lock`: an admin's team:main item names the device lock rule, B5d)
    const r = await this.api('POST', '/t/' + this.tid + '/push', { items: [item], ...(opts.reads !== undefined ? { reads: opts.reads } : {}) });
    const res = r.status === 200 ? r.body.results[0] : null;
    if (res && res.ok) this.recs[item.s + '|' + item.k] = { s: item.s, k: item.k, ver: item.ver, e: item.e, f: item.f, ct: item.ct };
    if (res && res.error === 'conflict' && res.cur) this.recs[item.s + '|' + item.k] = { s: item.s, k: item.k, ...res.cur };
    return { status: r.status, item, result: res, body: r.body };
  }
  async say(room, text, { id = rid22(), ver = 1, files = [], gone = false, edited, after, fids } = {}) {
    const { envelope } = this.org.K, last = this.rooms[room] || [0, '', ''];
    const m = await envelope.sealMessage({ tid: this.tid, me: this.dev, head: this.head, ring: this.ring, room, id, ver, after: after || last, mid: this.mid, ...(gone ? { gone: true } : { text, mentions: [], files }), ...(edited ? { edited } : {}), at: this.org.now() });
    const r = await this.api('POST', '/t/' + this.tid + '/msg', { ...m, files: fids || files.map(f => f.fid) });
    if (r.status === 200 && ver === 1) this.rooms[room] = [r.body.seq, id, this.mid];
    return { ...r, id, msg: m, after: after || last };
  }
  async upload(room, bytes, { stopAfter = Infinity, done = true } = {}) {
    const { envelope, proto } = this.org.K, size = bytes.length, n = Math.max(1, Math.ceil(size / proto.LIMITS.chunk));
    const res = await this.api('POST', '/t/' + this.tid + '/files', { room, size, n });
    if (res.status !== 200) return { res };
    const fid = res.body.fid, file = envelope.newFile(), chunks = [];
    for (let i = 0; i < n; i++) {
      const sealed = await envelope.sealChunk(file, fid, i, n, bytes.subarray(i * proto.LIMITS.chunk, (i + 1) * proto.LIMITS.chunk)); chunks.push(sealed);
      if (i < stopAfter) { const put = await this.api('PUT', '/t/' + this.tid + '/files/' + fid + '/' + i, sealed, { headers: { 'Content-Type': 'application/octet-stream' } }); if (put.status !== 200) return { res, fid, put }; }
    }
    const fin = done ? await this.api('POST', '/t/' + this.tid + '/files/' + fid + '/done') : null;
    return { res, fid, file, n, size, chunks, fin, meta: { fid, name: 'file.bin', type: 'application/octet-stream', size, n, key: file.key, nonce: file.nonce } };
  }
  // Opening what another device sealed, as a device does (§8.3): against this device's own verified log and ring.
  ctx() { const { log } = this.org.K; return { tid: this.tid, ring: this.ring, stateAt: n => (n <= this.state.n ? log.stateAt(this.entries, n) : null), floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0 }; }
  openRec(rec) { return this.org.K.envelope.openRecord(rec, this.ctx()); }
  openMsg(msg) { return this.org.K.envelope.openMessage(msg, this.ctx()); }
  async ticket() { return (await this.api('POST', '/t/' + this.tid + '/live-ticket')).body.k; }
  async live() { const s = this.org.socket(this.tid, await this.ticket(), { ip: this.ip }); await s.opened; return s; }
}

/* ---------------------------------------- a team that signs in with its company ---------------------------------------- */
async function ssoTeam(org, { days, claim, only = false, domain = 'acme.example', provider = 'okta', admin = 'ada@' + domain } = {}) {
  const { ssoOn } = require('./org-sso-flow.cjs'), S = await ssoOn(org), { proto, keys } = org.K, J = v => String(JSON.stringify(v)).slice(0, 600);
  const ada = await S.team(admin, { domain }), at = '/t/' + ada.tid, idp = S.idp(provider, { domain }), took = (r, what) => { if (r.status !== 200) throw new Error(what + ' ' + J([r.status, r.body])); return r.body; };
  const T = { S, ada, tid: ada.tid, domain, idp };
  if (provider === 'google') await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: idp.clientId, ORG_GOOGLE_CLIENT_SECRET: idp.secret } });
  T.as = (email, more = {}) => Object.assign(idp.person, { email, sub: 'sub-' + email, authTime: org.now(), claims: claim === undefined ? {} : { vdex_session_days: claim }, ...more });
  T.act = async (what, more = {}) => { const t = org.now(), sso = { do: what, ...more }, said = { ...sso, ...(more.secret === undefined ? {} : { secret: keys.b64u.enc(await keys.sha256(keys.utf8(more.secret))) }) }; return ada.api('POST', at + '/sso', { ...sso, at: t, sig: await ada.dev.sign('policy', { t: ada.tid, sso: said, at: t }) }); };
  T.test = async () => {
    const t = org.now(), s = took(await ada.api('POST', at + '/sso', { do: 'test', device: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: ada.kind }, back: 'web', at: t, proof: await ada.dev.sign('sso', { email: '', did: ada.did, at: t, back: 'web', kind: ada.kind, again: '' }) }), 'no test');
    const b = await S.back(ada, s.url); if (!b.test) throw new Error('the test failed ' + J(b.to)); return b;
  };
  // What an admin does, in their order. (A provider's redirect address goes into its app before the client id is typed.)
  took(await T.act('draft', { provider }), 'no draft');
  const { provider: _, clientId, ...typed } = idp.setup; void _;
  took(await T.act('save', { ...typed, ...(provider === 'google' ? {} : { clientId, secret: idp.secret }) }), 'not saved');
  T.as(admin); await T.test();
  const live = took(await T.act('on', { v: took(await ada.api('GET', at + '/sso'), 'not read').next.v }), 'not on').live; idp.cfg = live.redirect.split('/').pop();
  // The policy, as an admin's device signs it.
  T.policy = async policy => { const t = Math.max(org.now(), ((T.said || {}).at || 0) + 1), v = { policy, at: t, sig: await ada.dev.sign('policy', { t: ada.tid, policy, at: t }) }; T.said = { ...policy, at: t, by: ada.did, sig: v.sig }; return v; };
  const session = days || proto.SESSION.dflt; if (days) took(await ada.api('POST', at + '/policy', await T.policy({ session })), 'no length');
  // The switch, through the route. Turning it on needs a test in the last hour: another is made where the clock has moved on.
  T.only = async (on = true) => { const send = async () => ada.api('POST', at + '/policy', await T.policy({ session, ssoOnly: on })); let r = await send(); if (on && r.body.why === 'signin') { T.as(admin); await T.test(); r = await send(); } return r; };
  if (only) took(await T.only(), 'not only');
  T.signIn = async (p, o = {}) => { if (idp.person.email !== p.email) T.as(p.email); return S.link(p, o); };
  T.device = async (email, o) => { const p = await S.person(email, o); T.last = await T.signIn(p); return p; };
  T.member = async (email, pages) => { if ((await ada.api('GET', at + '/policy')).status === 401) await ada.signIn('join'); return S.member(ada, email, pages); }; // (the clock may have moved past the admin's session)
  return T;
}

module.exports = { startOrg, ssoTeam, Person, SITE, sleep };
