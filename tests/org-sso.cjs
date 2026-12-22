// Company sign-in in a browser, for the organisation specs (B6): a team whose provider is tests/org-mock-idp.cjs, and the
// way to that provider and back. A browser follows a redirect by itself, and Playwright's page.route sees only the first
// address of such a chain, so the provider's answer would reach the real vdex.crowmade.app. Here the authorize address is
// answered with a small page instead: Node takes the provider's answer to the Worker's callback, reads where it would send
// the person, puts the test server in that address, and the page goes there. Anything that still asks for an address of
// crowmade.app is stopped and written down (srv.leaks).
//
//   const { resolver, companySignIn } = require('../org-sso.cjs');
//   const dns = resolver(), idp = mockIdp({ provider: 'okta' });
//   org = await startOrg({ outbound: async r => (await dns.handle(r)) || idp.handle(r), … })
//   const srv = await companySignIn({ org, admin, idp, dns, domain })    `admin`: a device of tests/org-browser.cjs with its team open;
//                           the domain is proven by DNS and the setup put in place as the live one
//   await srv.browser(d)    the way to the provider and back, for one device's pages
//   srv.real                whether the Worker's own routes answered. Where they are not built yet, a stand-in answers start,
//                           callback and finish in Node, by the same rules (below), with the Worker's own tokens and mailbox
//   srv.stay                true: the provider's page stays open, as when a person looks at it and does nothing
//   srv.codeFor(email, { after })   the newest first-time code mailed to that address
//   srv.starts, .finishes   what the pages asked: the bodies, in order        srv.away   the authorize addresses opened, as URL
//   srv.off(), .on()        company sign-in turned off and on again           srv.forget(email)   that address's link deleted
//   srv.last                the last address the callback sent a person to    srv.leaks
const path = require('path'), crypto = require('crypto');
const REPO = path.resolve(__dirname, '..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const SITE = 'https://vdex.crowmade.app', MIN = 60e3, DAY = 86400e3;
const rnd = n => crypto.randomBytes(n).toString('base64url');

// Cloudflare's DNS over HTTPS, for one kind of record: dns.set(name, text).
function resolver() {
  const txt = new Map();
  return { set: (name, text) => txt.set(name, text), handle: async request => {
    const u = new URL(request.url); if (u.hostname !== 'cloudflare-dns.com') return undefined;
    const name = u.searchParams.get('name'), got = txt.get(name);
    return new Response(JSON.stringify({ Status: got ? 0 : 3, Question: [{ name, type: 16 }], ...(got ? { Answer: [{ name, type: 16, TTL: 300, data: '"' + got + '"' }] } : {}) }), { status: 200, headers: { 'Content-Type': 'application/dns-json' } });
  } };
}

async function companySignIn({ org, admin, idp, dns, domain }) {
  const O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), S = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs')), { proto } = org.K, isProvenDomain = async d => d === domain;
  const fetcher = (u, i) => idp.handle(new Request(u, i)), test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body });
  // The team: Enterprise, each new device an admin's to let in, and the domain proven.
  await org.hooks({ ent: true });
  const tid = await admin.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); await O.settle(); return O.team.tid; });
  const rec = await admin.page.evaluate(async d => { const D = await import('./js/org/domains.js'); const r = await D.add(O.team, d); return r.list.find(x => x.domain === d).record; }, domain);
  dns.set(rec.name, rec.text);
  await admin.page.evaluate(async d => (await import('./js/org/domains.js')).check(O.team, d), domain);
  const setup = await O.cleanSetup(idp.setup, { isProvenDomain }), meta = await O.discover(setup, { fetcher });
  const srv = { tid, idp, domain, stay: false, starts: [], finishes: [], away: [], leaks: [], last: '', lose: 0, live: null };
  srv.on = async () => { const r = await test('sso', { tid, setup, meta, secret: idp.secret }); srv.live = { ...setup, cfg: r.body.cfg }; srv.rid = r.body.rid; };
  srv.off = async () => { await test('sso', { tid, clear: true }); srv.live = null; };
  await srv.on();
  const probe = await org.fetch('/org/sso/start', { method: 'POST', body: {} });
  srv.real = !(probe.status === 503 && probe.body.error === 'not-ready');
  const stand = srv.real ? null : standIn({ org, admin, srv, O, S, meta, isProvenDomain, fetcher, test });
  srv.codeFor = async (email, { after = 0 } = {}) => { if (stand) return stand.codeFor(email, { after }); const m = org.mail.filter(x => x.to === email && x.at >= after && /^Your Vdex code: \d{6}$/.test(x.subject)).at(-1); return m ? m.subject.slice(-6) : null; };
  srv.links = stand ? stand.links : null;

  srv.browser = async d => {
    await d.ctx.route(u => /(^|\.)crowmade\.app$/.test(u.hostname), r => { srv.leaks.push(r.request().url()); return r.abort(); });
    for (const what of ['start', 'finish']) {
      await d.ctx.route(u => u.pathname === '/org/sso/' + what, async r => {
        const body = r.request().postDataJSON(); (what === 'start' ? srv.starts : srv.finishes).push(body);
        // (srv.lose: that many answers are lost on their way back, after the server has done its part)
        const lost = what === 'finish' && srv.lose > 0; if (lost) srv.lose--;
        if (!stand) { if (!lost) return r.continue(); await r.fetch().catch(() => {}); return r.abort(); }
        const a = await stand[what](body);
        return lost ? r.abort() : r.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.body) });
      });
    }
    await d.ctx.route(u => u.href.startsWith(idp.at.authorize), async r => {
      const at = r.request().url(); srv.away.push(new URL(at));
      const page = (to = '') => r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Company</title><h1>The company’s sign-in</h1>${to ? `<script>location.replace(${JSON.stringify(to)})</script>` : ''}` });
      if (srv.stay) return page();
      const res = await idp.handle(new Request(at)); if (res.status !== 302) return page();
      const back = new URL(res.headers.get('location')); if (back.origin !== SITE) throw new Error('sent elsewhere: ' + back.origin);
      srv.last = stand ? await stand.callback(back) : await (async () => { const a = await org.fetch(back.pathname + back.search, { raw: true, ip: d.ip }); return (a.headers.get ? a.headers.get('location') : a.headers.location) || ''; })();
      if (!srv.last.startsWith(SITE + '/')) return page();
      return page(new URL(srv.last.slice(SITE.length + 1), URL0).href);
    });
  };
  return srv;
}

// The Worker's three routes for one team, in Node, until they are built: what they take, give and refuse, in that order,
// and nothing of how they keep it. A page cannot tell the two apart.
function standIn({ org, admin, srv, O, S, meta, isProvenDomain, fetcher, test }) {
  const env = { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64') };
  const clock = () => { S.testing.skew = org.now() - Date.now(); };
  const { keys, proto } = org.K, rows = new Map(), used = new Set(), links = new Map(), mail = [], cache = new Map();
  const no = (error, status, more = {}) => ({ status: status || proto.ERR[error] || 400, body: { error, ...more } }), yes = body => ({ status: 200, body });
  const team = () => admin.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* as it is */ } const s = O.team.state; return { admin: s.admin, members: Object.fromEntries(Object.entries(s.members).map(([mid, m]) => [mid, { ah: m.ah, email: (O.team.member(mid) || {}).email || '', state: m.state, role: m.role, exp: m.exp, dids: Object.keys(m.devices || {}) }])) }; });
  return {
    links,
    async codeFor(email, { after = 0 } = {}) { const m = mail.filter(x => x.to === email && x.at >= after).at(-1); return m ? m.code : null; },
    async start(b) {
      clock(); const { email, device: d, back, terms, at, proof } = b, again = b.again || '';
      if (typeof email !== 'string' || !d || !['web', 'android'].includes(back) || !Number.isSafeInteger(at) || !proto.DEVICE_KINDS.includes(d.kind) || (await keys.didOf({ sign: d.sign, dh: d.dh })) !== d.did || !(await keys.verify(d.sign, 'sso', { email, did: d.did, at, back, kind: d.kind, again }, proof))) return no('bad-request');
      if (terms !== proto.ORG_TERMS_VERSION) return no('terms');
      if (Math.abs(at - org.now()) > proto.TIMES.clockSkewMs) return no('clock');
      if (!srv.live || email.split('@')[1] !== srv.domain) return yes({ sso: false });
      const google = srv.live.provider === 'google', prompt = again === 'fresh' ? (google ? 'select_account' : 'login') : again === 'other' ? (['google', 'entra'].includes(srv.live.provider) ? 'select_account' : 'login') : '';
      const f = await O.startFlow(env, { rid: srv.rid, setup: srv.live, meta, device: d, back, email, maxAge: google ? null : 15 * 86400, oldest: 30 * 86400, prompt });
      return yes({ sso: true, url: f.url, host: new URL(f.url).host });
    },
    async callback(u) {
      clock();
      const g = k => (u.searchParams.has(k) ? u.searchParams.get(k) : undefined), to = x => SITE + '/index.html#team=sso.' + x;
      try {
        if (!srv.live) return to('x.off');
        const p = await O.finishFlow(env, { state: g('state'), path: u.pathname.split('/').pop(), code: g('code'), iss: g('iss'), error: g('error'), setup: srv.live, meta, secret: srv.idp.secret, once: id => !used.has(id) && !!used.add(id), cache: { get: async k => cache.get(k), put: async (k, v) => { cache.set(k, v); } }, isProvenDomain, fetcher });
        const h = rnd(60) + '.' + rnd(32);
        rows.set(h, { exp: org.now() + proto.SSO.handbackSec * 1e3, did: p.flow.did, sign: p.flow.sign, kind: p.flow.kind, email: p.email, k: p.iss + '|' + p.sub, aat: p.aat, days: p.days, done: 0, tries: 0, sends: 0, code: '' });
        return to(h);
      } catch (e) { if (!(e instanceof O.SsoError)) throw e; return to('x.' + e.why); }
    },
    async finish(b) {
      const row = rows.get(b.h), t = org.now(); if (!row || t > row.exp) return no('expired');
      if (b.did !== row.did || !(await keys.verify(row.sign, 'ssoFinish', { h: b.h, did: b.did, at: b.at }, b.proof))) return no('forbidden');
      if (Math.abs(b.at - t) > proto.TIMES.clockSkewMs) return no('clock');
      if (row.done >= 3) return no('expired');
      if (!srv.live) return no('sso-link', 0, { why: 'off' });
      const s = await team(), [mid, m] = Object.entries(s.members).find(([, x]) => x.email === row.email && (x.state === 'member' || (x.state === 'invited' && x.exp > t))) || [];
      if (!m) { for (const [k, x] of links) if (x === row.email) links.delete(k); return no('not-invited', 0, { email: row.email }); }   // (a member who is removed is no longer linked)
      const ah = m.ah;
      if (mid === s.admin && !m.dids.includes(row.did)) return no('sso-link', 0, { why: 'primary' });
      const own = (await test('ask', { tid: srv.tid, op: 'policyFor', body: {} })).body.session || 30, days = row.days || own;   // (the company's own length, where it sends one)
      if (row.aat + days * DAY <= t) return yes({ again: true });
      const linked = [...links].find(([, x]) => x === row.email);
      if (links.has(row.k) ? links.get(row.k) !== row.email : linked) return no('sso-relink', 0, { email: row.email });
      if (!links.has(row.k)) {
        if (b.send) { if (row.sends >= 3) return no('mail-cap', 0, { why: 'sends' }); row.sends++; row.tries = 0; row.code = String(crypto.randomInt(1e6)).padStart(6, '0'); mail.push({ to: row.email, code: row.code, at: Date.now() }); return yes({ link: 'sent', email: row.email }); }
        if (b.code === undefined) { row.exp = t + proto.SSO.linkMin * MIN; return yes({ link: 'code', email: row.email }); }
        if (++row.tries > 5) return no('tries');
        if (!row.code || b.code !== row.code) return no('code');
      }
      const box = await test('ask', { ah, op: 'ssoIn', body: { ah, did: row.did, sign: row.sign, kind: row.kind, tid: srv.tid } });
      if (box.status !== 200) return no(box.body.error, box.status, { email: row.email });
      links.set(row.k, row.email); row.done++;
      const iat = box.body.iat, exp = Math.min(iat + 30 * DAY, row.aat + days * DAY), inn = box.body.in;
      const { token } = (await test('token', { payload: { ah, did: row.did, kind: row.kind, iat, exp, aat: row.aat, via: 'sso', tid: srv.tid, ...(row.days ? { cd: row.days } : {}), jti: rnd(9) } })).body;
      return yes({ token, exp, aat: row.aat, days, ...(row.days ? { own: true } : {}), ah, ...(inn ? { in: { tid: inn.tid, mid: inn.mid, role: inn.role } } : {}), invitations: box.body.invitations, email: row.email });
    },
  };
}
module.exports = { resolver, companySignIn };
