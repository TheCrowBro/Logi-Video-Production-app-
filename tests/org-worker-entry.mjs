// The Worker as the organisation specs run it (tests/org-harness.cjs bundles this file with esbuild, as Wrangler
// bundles cloudflare/worker.mjs, and runs it in workerd through Miniflare). It is cloudflare/worker.mjs itself, plus a
// few things that exist only here and are never published:
//   X-Test-IP          a request's internet address, so each device, socket and browser context can have its own
//                      (live, Cloudflare sets CF-Connecting-IP and a visitor cannot)
//   POST /_test/set    { skew, vars, limits, reset }: the server's clock, its ORG switches and other variables, and
//                      limits made small enough to reach (cloudflare/org/secrets.mjs `testing`: the one seam)
//   GET  /_test/peek   ?team=<tid> | ?mailbox=<ah> | ?trial=<th> | ?meter=1: what an object holds, read without
//                      creating anything; ?name=<address>: an address's trial name
//   POST /_test/alarm  ?team=<tid> | ?mailbox=<ah> | ?meter=1: runs that object's alarm now
//   POST /_test/cpu    { entries, wraps }: reduce() over the entries and checkWrap() over the wraps, timed inside workerd
//   POST /_test/hooks  { mayWrite, maySeat, seats, state, quota, reset }: stands in for S2 through the same `hooks`
//                      object S2 fills (cloudflare/org/index.mjs), so S1's read-only and seat rules can be met before
//                      billing exists
//   POST /_test/trial-clear ?name=<address>: lets the address's trial name start a trial again, as the owner's
//                      `allow-start` does (cloudflare/org/admin.mjs), without the owner's signature
import worker, { Team as RealTeam, Mailbox as RealMailbox, Meter as RealMeter } from '../cloudflare/worker.mjs';
import { testing, stubOf, trialName, thOf, ahOf, trialbox } from '../cloudflare/org/secrets.mjs';
import { hooks } from '../cloudflare/org/index.mjs';
import { reduce, checkWrap } from '../js/org/log.js';
const standIn = { ...hooks };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tables = o => [...o.state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'")].map(r => r.name);
const rows = (o, q, ...a) => [...o.state.storage.sql.exec(q, ...a)];

// The objects, each with two more addresses of its own: /_alarm runs its alarm, /_peek reads what it holds.
export class Team extends RealTeam {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (!p.startsWith('/_')) this.calls = (this.calls || 0) + 1; // how often the Worker called this object (it must not, for a socket without a ticket)
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true, next: await this.state.storage.getAlarm() }); }
    if (p === '/_peek') {
      const t = tables(this); if (!t.includes('kv')) return json({ exists: false, tables: t, calls: this.calls || 0 });
      const kv = k => { const r = rows(this, 'SELECT v FROM kv WHERE k = ?', k)[0]; return r ? JSON.parse(r.v) : null; }, st = kv('state');
      const count = Object.fromEntries(t.filter(n => n !== 'kv').map(n => [n, rows(this, 'SELECT COUNT(*) AS n FROM ' + n)[0].n]));
      return json({ exists: true, calls: this.calls || 0, counted: this.mem ? this.mem.n : (kv('daily') || { n: 0 }).n, tables: t, count, made: kv('made'), usage: kv('usage'), counter: kv('counter'), daily: kv('daily'), gone: kv('gone'), going: kv('going'), pausedAt: kv('pausedAt'), admin: !!kv('admin'), notes: kv('notes'), brake: kv('brake'),
        head: st ? { n: st.n, h: st.head } : null, ended: st ? st.ended : null, sockets: this.state.getWebSockets().length, alarm: await this.state.storage.getAlarm(),
        devs: t.includes('devs') ? rows(this, 'SELECT did, mid, kind, seen, since, out FROM devs') : [], mailq: t.includes('mailq') ? rows(this, 'SELECT kind, tries, due FROM mailq') : [],
        files: t.includes('files') ? rows(this, 'SELECT fid, room, msg, mid, size, n, done FROM files') : [], joins: t.includes('joins') ? rows(this, 'SELECT did, mid, kind FROM joins') : [] });
    }
    return super.fetch(request);
  }
}
export class Mailbox extends RealMailbox {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true }); }
    if (p === '/_peek') { const t = tables(this), r = t.includes('kv') ? rows(this, "SELECT v FROM kv WHERE k = 'm'")[0] : null; return json({ exists: t.length > 0, m: r ? JSON.parse(r.v) : null }); }
    return super.fetch(request);
  }
}
export class Meter extends RealMeter {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (p === '/_alarm') { await this.alarm(); return json({ ok: true }); }
    if (p === '/_peek') return json({ mail: rows(this, 'SELECT * FROM mail'), req: rows(this, 'SELECT * FROM req'), trials: rows(this, 'SELECT * FROM trials'), teams: rows(this, 'SELECT * FROM teams'), subs: rows(this, 'SELECT * FROM subs') });
    return super.fetch(request);
  }
}

async function test(url, request, env) {
  const p = url.pathname, q = url.searchParams;
  if (p === '/_test/set') {
    const b = await request.json();
    if (b.reset) { testing.skew = 0; testing.vars = {}; testing.limits = {}; }
    if (typeof b.skew === 'number') testing.skew = b.skew;
    for (const [k, v] of Object.entries(b.vars || {})) { if (v === null) delete testing.vars[k]; else testing.vars[k] = v; }
    for (const [k, v] of Object.entries(b.limits || {})) { if (v === null) delete testing.limits[k]; else testing.limits[k] = v; }
    return json({ skew: testing.skew, vars: testing.vars, limits: testing.limits });
  }
  if (p === '/_test/trial-clear') { const r = await trialbox(env, await thOf(env, q.get('name') || ''), 'trial-clear', {}); return json(r.body, r.status); }
  if (p === '/_test/hooks') {
    const b = await request.json();
    Object.assign(hooks, standIn);
    if (!b.reset) {
      // over-seats is read-only for members only; the admin can still edit (§12.8)
      if (b.mayWrite) hooks.mayWrite = (team, mid) => (b.mayWrite === 'over-seats' && mid === team.state.admin ? true : b.mayWrite);
      if (b.maySeat) hooks.maySeat = () => b.maySeat;
      if (b.seats || b.state) hooks.billing = (team, who) => ({ ...standIn.billing(team, who), ...(b.seats ? { seats: b.seats } : {}), ...(b.state ? { state: b.state } : {}) });
      if (b.seats && !b.maySeat) hooks.maySeat = team => { const c = team.counts(); return c.members + c.invitations < b.seats ? true : 'seats'; };
      if (b.quota) hooks.quota = team => ({ ...standIn.quota(team), ...b.quota });
    }
    return json({ ok: true });
  }
  if (p === '/_test/peek' || p === '/_test/alarm') {
    const path = p === '/_test/peek' ? '/_peek' : '/_alarm';
    if (q.get('name')) return json({ name: trialName(q.get('name')), th: await thOf(env, q.get('name')), ah: await ahOf(env, q.get('name')) });
    const [binding, name] = q.get('team') ? ['TEAM', q.get('team')] : q.get('mailbox') ? ['MAILBOX', 'a:' + q.get('mailbox')] : q.get('trial') ? ['MAILBOX', 'n:' + q.get('trial')] : ['METER', 'meter'];
    if (!env[binding]) return json({ exists: false, bound: false });
    return stubOf(env, binding, name).fetch('https://object' + path, { method: 'POST' });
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
    const url = new URL(request.url), ip = request.headers.get('X-Test-IP');
    if (ip) { const headers = new Headers(request.headers); headers.set('CF-Connecting-IP', ip); headers.delete('X-Test-IP'); request = new Request(request, { headers }); }
    if (url.pathname.startsWith('/_test/')) return test(url, request, env);
    return worker.fetch(request, env, ctx);
  },
};
