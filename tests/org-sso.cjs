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
//   srv.walk(url, { ip })   that way in Node, for the apps that do not leave the page (a phone's sign-in window, the web browser
//                           beside the desktop app): → the address the Worker sends the person to, '' if it sends them nowhere
//   srv.only(on)            "company sign-in only", as the admin's own Vdex sets it, after a test of the setup from there
//   srv.stay                true: the provider's page stays open, as when a person looks at it and does nothing
//   srv.codeFor(email, { after })   the newest first-time code mailed to that address
//   srv.starts, .finishes   what the pages asked: the bodies, in order        srv.away   the authorize addresses opened, as URL
//   srv.off(), .on(idp)     company sign-in turned off and on again (another provider's, if one is given)
//   srv.last                the last address the callback sent a person to    srv.leaks
const path = require('path');
const REPO = path.resolve(__dirname, '..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const SITE = 'https://vdex.crowmade.app';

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
  const O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs'));
  const test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body });
  // The team: Enterprise, each new device an admin's to let in, and the domain proven.
  await org.hooks({ ent: true });
  const tid = await admin.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); await O.settle(); return O.team.tid; });
  const rec = await admin.page.evaluate(async d => { const D = await import('./js/org/domains.js'); const r = await D.add(O.team, d); return r.list.find(x => x.domain === d).record; }, domain);
  dns.set(rec.name, rec.text);
  await admin.page.evaluate(async d => (await import('./js/org/domains.js')).check(O.team, d), domain);
  const srv = { tid, idp, domain, stay: false, starts: [], finishes: [], away: [], leaks: [], last: '', lose: 0 };
  const setups = async p => { const setup = await O.cleanSetup(p.setup, { isProvenDomain: async d => d === domain }); return { setup, meta: await O.discover(setup, { fetcher: (u, i) => p.handle(new Request(u, i)) }), secret: p.secret }; };
  srv.on = async (p = idp) => { const r = await test('sso', { tid, ...(await setups(p)) }); if (r.status !== 200) throw new Error('company sign-in not on: ' + JSON.stringify(r.body)); };
  srv.off = () => test('sso', { tid, clear: true });
  await srv.on();
  srv.codeFor = async (email, { after = 0 } = {}) => { const m = org.mail.filter(x => x.to === email && x.at >= after && /^Your Vdex code: \d{6}$/.test(x.subject)).at(-1); return m ? m.subject.slice(-6) : null; };
  srv.walk = async (url, { ip } = {}) => {
    const res = await idp.handle(new Request(url)); if (res.status !== 302) return '';
    const back = new URL(res.headers.get('location')); if (back.origin !== SITE) throw new Error('sent elsewhere: ' + back.origin);
    const a = await org.fetch(back.pathname + back.search, { raw: true, ip }); return a.headers.get('location') || '';
  };
  srv.only = async on => {
    if (on) {
      const url = await admin.page.evaluate(async () => {
        const { way } = (await import('./js/org/api.js')).signIn.company, t = O.team, x = t._, d = x.state.members[t.me.mid].devices[x.me.did], at = Date.now(), back = way().back;
        return (await x.req('sso', { body: { do: 'test', live: true, device: { did: x.me.did, sign: d.sign, dh: d.dh, kind: 'web' }, back, at, proof: await x.me.sign('sso', { email: '', did: x.me.did, at, back, kind: 'web', again: '' }) } })).url;
      });
      const was = [idp.person, idp.hostile]; idp.person = { sub: 'the-admin', email: 'the-admin@' + domain, authTime: org.now() - 1e3, claims: {} }; idp.hostile = {};
      const to = await srv.walk(url); [idp.person, idp.hostile] = was; if (!to.endsWith('#team=sso.t')) throw new Error('the test failed: ' + to);
    }
    return admin.page.evaluate(async v => { const S = await import('./js/org/session-ui.js'); return S.set(O.team, { ssoOnly: v }); }, on);
  };

  srv.browser = async d => {
    await d.ctx.route(u => /(^|\.)crowmade\.app$/.test(u.hostname), r => { srv.leaks.push(r.request().url()); return r.abort(); });
    for (const what of ['start', 'finish']) {
      await d.ctx.route(u => u.pathname === '/org/sso/' + what, async r => {
        const body = r.request().postDataJSON(); (what === 'start' ? srv.starts : srv.finishes).push(body);
        // (srv.lose: that many answers are lost on their way back, after the server has done its part)
        const lost = what === 'finish' && srv.lose > 0; if (lost) srv.lose--;
        if (!lost) return r.continue(); await r.fetch().catch(() => {}); return r.abort();
      });
    }
    await d.ctx.route(u => u.href.startsWith(idp.at.authorize), async r => {
      const at = r.request().url(); srv.away.push(new URL(at));
      const page = (to = '') => r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Company</title><h1>The company’s sign-in</h1>${to ? `<script>location.replace(${JSON.stringify(to)})</script>` : ''}` });
      if (srv.stay) return page();
      const to = await srv.walk(at, { ip: d.ip }); if (to) srv.last = to;
      if (!to.startsWith(SITE + '/')) return page();
      return page(new URL(to.slice(SITE.length + 1), URL0).href);
    });
  };
  return srv;
}

module.exports = { resolver, companySignIn };
