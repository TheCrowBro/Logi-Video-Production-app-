// Vdex for Organisations, the public guides as they are read (B6, Part F): each page at a phone's width, in both colours,
// with letters twice as large, and printed; then the app's own screens, which link to a guide only once it is published
// (js/org/guides.js GUIDES): with it held no link is drawn anywhere, and with it published each provider's part has its
// link, in a new tab with what was typed still there, in the steps that are sent on, after a failed test, and for somebody
// who cannot sign in. Last, that what a page says a message means is the message the app gives for that reason.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/', J = JSON.stringify;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const FACTS = path.join(REPO, 'tests/org-guide-facts'), D = Object.fromEntries(fs.readdirSync(FACTS).filter(f => f.endsWith('.cjs')).sort().map(f => [f.replace(/\.cjs$/, ''), require(path.join(FACTS, f))]));
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const SITE = 'https://vdex.crowmade.app/';
// js/org/guides.js as it will be on the day: the same file with GUIDES filled, each part being a section of its page.
const guides = fs.readFileSync(path.join(ROOT, 'js/org/guides.js'), 'utf8'), filled = Object.fromEntries(['sso', 'scim', 'saml'].filter(k => D[k]).map(k => [k, { page: D[k].page, parts: D[k].sections }]));
const published = guides.replace(/Object\.freeze\(\{[^\n]*\}\)/, () => `Object.freeze(${J({ sso: null, scim: null, saml: null, ...filled })})`);

/* ---------------------------------------------- the pages ---------------------------------------------- */
async function pages(browser) {
  for (const { page: file } of Object.values(D)) {
    const wide = [], out = [], small = []; let r = null;
    for (const [w, colour, size] of [[320, 'dark', 1], [320, 'light', 1], [320, 'light', 2], [360, 'dark', 2], [1280, 'dark', 1], [1280, 'light', 1]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, colorScheme: colour }), p = await ctx.newPage(); p.on('request', q => { if (!q.url().startsWith(URL0)) out.push(q.url()); });
      await p.goto(URL0 + file); if (size > 1) await p.evaluate(n => { document.documentElement.style.fontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) * n + 'px'; const b = getComputedStyle(document.body); if (!/rem|em|%/.test(b.fontSize)) document.body.style.fontSize = 17 * n + 'px'; }, size);
      r = await p.evaluate(() => {
        const seen = q => [...document.querySelectorAll(q)], cut = seen('main *').filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && !e.matches('pre, pre *')).map(e => e.tagName + ' ' + e.textContent.slice(0, 30));
        const levels = seen('h1, h2, h3, h4').map(h => +h.tagName[1]);
        // The colour of the words against what is behind them, for every element that has words of its own.
        const rgb = c => (c.match(/[\d.]+/g) || []).map(Number), lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const under = e => { for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c.length === 3 || c[3] === 1) return c.slice(0, 3); } return [255, 255, 255]; };
        const pale = seen('main *').filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && e.getClientRects().length).map(e => { const a = lum(rgb(getComputedStyle(e).color).slice(0, 3)), b = lum(under(e)); return [(Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), e.textContent.slice(0, 30)]; }).filter(x => x[0] < 4.5);
        return { over: document.documentElement.scrollWidth > innerWidth + 1, cut, levels, pale, lost: seen('a[href^="#"]').filter(a => !document.getElementById(a.hash.slice(1))).map(a => a.hash), short: seen('nav a').filter(a => a.getBoundingClientRect().height < 43.5).map(a => a.textContent), lang: document.documentElement.lang, images: seen('img').every(i => i.complete && i.naturalWidth > 0) };
      });
      if (r.over || r.cut.length) wide.push([w, colour, size, r.over, r.cut]); small.push(...r.short, ...r.pale.map(x => J([colour, ...x])));
      await ctx.close();
    }
    ok(`${file}: at 320 px, in both colours and with letters twice as large, nothing is cut off or runs off the side`, !wide.length, wide);
    ok('…every word stands out from what is behind it, and the list of contents can be tapped', !small.length, [...new Set(small)].slice(0, 8));
    ok('…one title, headings that go down one step at a time, and each link inside the page lands', r.levels.filter(n => n === 1).length === 1 && r.levels.every((n, i) => i === 0 || n <= r.levels[i - 1] + 1) && !r.lost.length && r.lang === 'en' && r.images, r);
    ok('…and it asks nothing of anybody else', !out.length, out);
    const p = await browser.newPage({ viewport: { width: 794, height: 1100 } }); await p.goto(URL0 + file); await p.emulateMedia({ media: 'print', colorScheme: 'dark' });
    r = await p.evaluate(() => { const c = getComputedStyle(document.body); return [c.color, c.backgroundColor, document.documentElement.scrollWidth > innerWidth + 1]; }); await p.close();
    const dark = c => (c.match(/[\d.]+/g) || []).slice(0, 3).every(v => +v < 90); ok('…printed, it is dark words on white, whatever the screen is', dark(r[0]) && /255, 255, 255|0, 0, 0, 0/.test(r[1]) && !r[2], r);
  }
}

/* ---------------------------------------------- the app's screens ---------------------------------------------- */
// What each screen offers: [words, address, in a new tab with nothing given away] of every link to a guide in it.
const linksIn = (d, q) => d.page.evaluate(q => [...(([...document.querySelectorAll(q)].pop()) || document.createElement('i')).querySelectorAll('a[data-guide]')].map(a => [a.textContent, a.href, a.target === '_blank' && /noopener/.test(a.rel), a.getBoundingClientRect().height >= 43.5]), q);
const is = (got, want) => J(got) === J(want.map(([t, u]) => [t, SITE + u, true, true]));

// One device in its team, on every screen that has such a link: { name: [links] } and what is sent on.
async function screens(org, d, on) {
  const p = d.page, got = {};
  await p.evaluate(() => { const c = window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { c.push(t); } } }); Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); });
  // The setup card, with what the server answers in place of a server that has a provider at the other end.
  const card = async over => { await p.evaluate(async over => {
    const x = O.team._; if (!O.real) O.real = x.req.bind(x); const me = x.me.did, base = { ent: true, entUntil: null, strict: true, domains: ['acme.example'], google: true, saml: true, live: null, next: null, test: null, fail: null, links: [], recent: false };
    if (over.next) over.next = { at: 1, by: me, secret: true, saved: true, ...over.next }; if (over.live) over.live = { at: 1, by: me, secret: true, saved: true, ...over.live }; if (over.test) over.test = { by: me, exp: Date.now() + 6e5, at: Date.now(), ...over.test };
    x.req = async (n, o = {}) => (n === 'sso' && !o.body ? structuredClone({ ...base, ...over }) : n === 'domains' ? { domains: { 'acme.example': { at: 1, by: me, record: { name: 'n', text: 't' }, stands: true, how: 'dns' } } } : O.real(n, o));
    if (O.off) { O.off(); await new Promise(q => setTimeout(q, 200)); } await x.db.del('meta', 'ssoTyped').catch(() => {}); await O.stub('sso');
  }, over); await until(() => p.evaluate(() => { const r = document.querySelector('.org-sso'); return r && !r.getAttribute('aria-busy') && r.querySelector('[data-sso-state], .small'); })); await sleep(150); await p.evaluate(() => { for (const x of document.querySelectorAll('.org-sso > details')) x.open = true; }); };
  const at = 'https://vdex.crowmade.app/org/sso/callback/c1', send = async () => { await p.locator('.org-sso [data-sso-do=send]').click(); return (await until(() => p.evaluate(() => window.__copied.pop()))) || ''; };
  await card({ ent: false }); got.none = await linksIn(d, '#org-stub');
  for (const k of ['okta', 'entra', 'google', 'oidc']) {
    await card({ next: { provider: k, redirect: at, saved: false, secret: false } }); got[k] = await linksIn(d, '#org-stub'); got[k + '-sent'] = await send();
    if (k === 'okta' && on) { // what is typed stays: the guide is another page
      await p.fill('#org-sso-clientId', 'half-typed'); await d.ctx.route(SITE + '**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>The guide</title>' }));
      const [tab] = await Promise.all([d.ctx.waitForEvent('page'), p.locator('.org-sso a[data-guide]').first().click()]); got.typed = [await p.inputValue('#org-sso-clientId'), tab.url(), await tab.evaluate(() => window.opener === null)]; await tab.close();
    }
  }
  await card({ next: { provider: 'okta', redirect: at }, test: { live: false, why: 'aud' } }); got.failed = (await linksIn(d, '.org-sso details[data-sso=try]'));
  await card({ next: { provider: 'okta', redirect: at }, test: { live: false, email: 'ada@acme.example' } }); got.worked = (await linksIn(d, '.org-sso details[data-sso=try]'));
  await card({ live: { provider: 'okta', redirect: at }, fail: { at: Date.now(), why: 'client-refused' } }); got.refused = (await linksIn(d, '#org-stub')).filter(l => /renew/.test(l[0]));
  await card({ live: { provider: 'okta', redirect: at }, fail: { at: Date.now(), why: 'unreachable' } }); got.down = (await linksIn(d, '#org-stub')).filter(l => /renew/.test(l[0]));
  const saml = { acs: 'https://x.example/acs', entity: 'urn:x', step: 'details', tests: 0 }, made = { ...saml, step: 'made', signIn: 'https://login.acme.example/', host: 'login.acme.example', ends: Date.now() + 300 * 864e5, mark: 'a', certs: [] };
  await card({ next: { provider: 'auth0', secret: false, saved: false, saml } }); got.saml = await linksIn(d, '#org-stub'); got['saml-sent'] = await send();
  await card({ next: { provider: 'auth0', secret: false, saml: made }, test: { live: false, why: 'saml-audience' } }); got['saml-failed'] = await linksIn(d, '.org-sso details[data-sso=try]');
  await p.evaluate(() => { if (O.off) O.off(); O.off = null; document.getElementById('org-stub').remove(); });
  // The staff list's setup, from the first screen to the token and the wait for the provider.
  for (const k of ['okta', 'entra', 'other']) {
    await p.evaluate(async k => {
      const x = O.team._, none = { waiting: 0, held: 0, told: 0, left: 0, all: 0 }; let v = { provider: k, base: 'https://vdex.crowmade.app/org/scim/v2/' + 'a'.repeat(32), token: null, off: null, missed: null, ent: true, entUntil: null, strict: true, domains: ['acme.example'], counts: none, mailLeft: 10, openLeft: 50, floor: 0, rows: [], next: null };
      x.req = async (n, o = {}) => { if (n !== 'people') return O.real(n, o); if (o.body && o.body.hash) v = { ...v, token: { by: O.team.me.mid, at: o.body.at, last: null, used: false, made: { did: x.me.did, at: o.body.at, hash: o.body.hash, was: o.body.was, revokeNow: o.body.revokeNow, sig: o.body.sig } } }; return structuredClone(v); };
      const m = await import('./js/org/scim.js'); m.setupSheet(O.team, await m.read(O.team));
    }, k);
    const top = p.locator('.sheet').last(), press = async t => { const b = top.locator('.sheet-body button', { hasText: t }).first(); await b.waitFor(); await b.click(); };
    if (await top.locator(`input[value=${k}]`).count()) await top.locator(`input[value=${k}]`).check(); await press('Carry on');
    await until(async () => (await top.locator('[data-scim=send-steps], .sheet-body button').count()) > 0); if (!(await top.locator('[data-scim=send-steps]').count())) await press('Make');
    await top.locator('[data-scim=send-steps]').waitFor(); got['scim-' + k] = await linksIn(d, '.sheet'); await press('Send the steps to someone'); got['scim-' + k + '-sent'] = (await until(() => p.evaluate(() => window.__copied.pop()))) || '';
    if (k === 'okta') { // (two minutes of waiting, at once)
      await p.evaluate(() => { const real = window.setTimeout; window.__time = real; window.setTimeout = (f, ms, ...a) => real(f, ms > 1000 ? 5 : ms, ...a); }); await press('I have pasted them in'); await until(async () => /Nothing yet/.test(await top.innerText())); got.nothing = await linksIn(d, '.sheet'); await p.evaluate(() => { window.setTimeout = window.__time; });
    }
    await p.evaluate(() => { for (const b of [...document.querySelectorAll('.sheet [aria-label=Close]')].reverse()) b.click(); }); await until(() => p.evaluate(() => !document.querySelector('.sheet')));
  }
  // A person who signs in: with their company, and with an emailed code; and who starts a team, which has nothing to do with it.
  await p.evaluate(async () => { const F = await import('./js/org/first-use.js'), C = await import('./js/org/company.js'), S = F.kit.begin('Sign in'); Object.assign(S.S, { email: 'ada@acme.example', purpose: 'join' }); await F.kit.load(); C.only(S); window.S0 = S; }); await until(() => p.evaluate(() => document.querySelector('.sheet .actions')));
  got.member = await linksIn(d, '.sheet'); await p.evaluate(() => window.S0.close()); await until(() => p.evaluate(() => !document.querySelector('.sheet')));
  await p.evaluate(() => window.S0.close()); await until(() => p.evaluate(() => !document.querySelector('.sheet')));
  // (…and where something broke on the way back, in the desktop app)
  await d.ctx.route(u => u.pathname === '/org/sso/start', r => r.fulfill({ status: 200, contentType: 'application/json', body: J({ sso: true, url: 'https://login.acme.example/', host: 'login.acme.example' }) }));
  await p.evaluate(async () => { const F = await import('./js/org/first-use.js'), C = await import('./js/org/company.js'), S = F.kit.begin('Sign in'); window.S0 = S; Object.assign(S.S, { email: 'ada@acme.example', purpose: 'join', again: false });
    window.vdexDesktop = { companySignIn: async () => ({ get error() { throw new Error('broken'); } }), cancelCompanySignIn: async () => {} }; C.step(S, { url: 'https://login.acme.example/', host: 'login.acme.example' }); [...document.querySelectorAll('.sheet .sheet-body button')].findLast(q => q.textContent === 'Sign in with your company').click(); });
  await until(() => p.evaluate(() => /Your sign-in did not finish/.test([...document.querySelectorAll('.sheet')].pop().innerText) && !/Tell your admin/.test([...document.querySelectorAll('.sheet')].pop().innerText))); got.broke = [await p.evaluate(() => /Your sign-in did not finish/.test([...document.querySelectorAll('.sheet')].pop().innerText) && !/Tell your admin/.test([...document.querySelectorAll('.sheet')].pop().innerText)), await linksIn(d, '.sheet')];
  await p.evaluate(() => window.S0.close()); await until(() => p.evaluate(() => !document.querySelector('.sheet'))); await p.evaluate(() => { delete window.vdexDesktop; });
  for (const purpose of ['join', 'start']) {
    await p.evaluate(async purpose => { const F = await import('./js/org/first-use.js'), S = F.kit.begin('Sign in'); window.S0 = S; Object.assign(S.S, { email: 'x@other.example', purpose, agree: true }); await F.kit.sendCode(S, 'x@other.example', purpose).catch(e => { window.SAID = String(e && e.message); }); }, purpose);
    await until(() => p.evaluate(() => /Check your email/i.test(([...document.querySelectorAll('.sheet')].pop() || document.body).outerHTML)), 4000); got['code-' + purpose] = [await p.evaluate(() => /Check your email/i.test(([...document.querySelectorAll('.sheet')].pop() || document.body).outerHTML)), await linksIn(d, '.sheet')];
    await p.evaluate(() => window.S0.close()); await until(() => p.evaluate(() => !document.querySelector('.sheet')));
  }
  return got;
}

(async () => {
  let org = null, browser = null; try {
    browser = await chromium.launch(); await pages(browser);
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const open = { newContext: async o => { const c = await browser.newContext({ ...o, serviceWorkers: 'block' }); await c.route('**/js/org/guides.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: published })); return c; } };
    const a = await B.device(browser, '5'), b = await B.device(open, '5');
    for (const [d, who] of [[a, 'ada'], [b, 'bo']]) { await d.page.setViewportSize({ width: 390, height: 844 }); await B.startTeam(org, d, who + '@acme.example'); }
    const held = guides.includes('sso: null') && guides.includes('scim: null') && guides.includes('saml: null'), G = held ? await screens(org, a, false) : null, g = await screens(org, b, true);
    if (held) { const drawn = Object.entries(G).filter(([, v]) => (typeof v === 'string' ? /guide/i.test(v) : J(v).includes('https://'))); ok('while the guides are held no screen has a link to one, and the steps that are sent on name none', !drawn.length && G['okta-sent'].length > 100 && G['scim-okta-sent'].length > 100 && G['saml-sent'].length > 100 && G['code-join'][0], drawn.length ? drawn : [G['code-join'], G['okta-sent'].length]); }
    const full = { okta: 'Okta', entra: 'Microsoft Entra', google: 'Google Workspace', oidc: 'another provider' }, wrong = Object.entries(full).filter(([k, n]) => !is(g[k], [['Full steps for ' + n, `org-sso-setup.html#${k}`]]) || !g[k + '-sent'].endsWith(`\nThe full guide: ${SITE}org-sso-setup.html#${k}`));
    ok('published: beside each provider’s steps is the way to its own part of the guide, and the steps that are sent on end with it', !wrong.length, wrong.map(([k]) => [k, g[k], g[k + '-sent'].slice(-120)]));
    ok('…it opens in a new tab, and what was half typed is still there', J(g.typed) === J(['half-typed', SITE + 'org-sso-setup.html#okta', true]), g.typed);
    ok('…a test that failed has what to check, and one that worked has not', is(g.failed, [['What to check', 'org-sso-setup.html#trouble']]) && !g.worked.length, [g.failed, g.worked]);
    ok('…a client secret that is no longer taken has how to renew it; a provider that does not answer has not', is(g.refused, [['How to renew the secret', 'org-sso-setup.html#renew']]) && !g.down.length, [g.refused, g.down]);
    ok('…without Enterprise there is nothing to set up, and no link', !g.none.length, g.none);
    if (D.saml) ok('…SAML has its own guide: beside the steps, at the end of those sent on, and after a failed test', is(g.saml, [['Full steps for SAML', 'org-saml-setup.html']]) && g['saml-sent'].endsWith(`\nThe full guide: ${SITE}org-saml-setup.html`) && is(g['saml-failed'], [['What to check', 'org-saml-setup.html#trouble']]), [g.saml, g['saml-sent'].slice(-120), g['saml-failed']]);
    const lists = Object.entries({ okta: 'Okta', entra: 'Microsoft Entra', other: 'another provider' }).filter(([k, n]) => !is(g['scim-' + k], [['Full steps for ' + n, `org-scim-setup.html#${k}`]]) || !g['scim-' + k + '-sent'].endsWith(`\nThe full guide: ${SITE}org-scim-setup.html#${k}`));
    ok('…so has the staff list, for each provider, and where nothing has come after two minutes, what to check', !lists.length && is(g.nothing, [['What to check', 'org-scim-setup.html#trouble']]), [lists.map(([k]) => [k, g['scim-' + k], g['scim-' + k + '-sent'].slice(-120)]), g.nothing]);
    const stuck = [['Cannot sign in?', 'org-sso-setup.html#locked-out']];
    ok('…somebody whose sign-in did not finish, or who waits for a code, has the part that is for them and no other; whoever starts a team has none', is(g.member, stuck) && g.broke[0] && is(g.broke[1], stuck) && g['code-join'][0] && is(g['code-join'][1], stuck) && g['code-start'][0] && !g['code-start'][1].length, [g.member, g.broke, g['code-join'], g['code-start']]);

    /* ---- what a page says a message means ---- */
    const says = D => { const html = fs.readFileSync(path.join(ROOT, D.page), 'utf8'), row = f => ((new RegExp(`<tr data-f="${f}"><td[^>]*>([^]*?)</td>`).exec(html) || [])[1] || '').replace(/^[^]*?data-ui="[^"]*">([^<]*)[^]*$/, '$1').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); return m => Object.entries(m || {}).filter(([, f]) => f !== 'app').map(([w, f]) => [w, row(f)]).filter(x => x[1]); };
    const app = await b.page.evaluate(async whys => { const S = await import('./js/org/sso.js'), M = await import('./js/org/saml-ui.js'); return { sso: whys.sso.map(w => S.testWords(w)), saml: whys.saml.map(w => M.testWords(w)), save: whys.save.map(w => M.saveWords(w)) }; }, { sso: says(D.sso)(D.sso.why).map(x => x[0]), saml: D.saml ? says(D.saml)(D.saml.why).map(x => x[0]) : [], save: D.saml ? says(D.saml)(D.saml.save).map(x => x[0]) : [] });
    const unlike = (list, words) => list.filter(([, t], i) => !words[i].startsWith(t.replace(/[.…]+$/, ''))).map(([w, t]) => [w, t]);
    if (D.saml) { const x = [...unlike(says(D.saml)(D.saml.why), app.saml), ...unlike(says(D.saml)(D.saml.save), app.save)]; ok(`what the SAML page quotes for each reason is how Vdex’s own message for that reason begins (${app.saml.length + app.save.length})`, app.saml.length > 40 && app.save.length > 12 && !x.length, x); }
    { const of = says(D.sso)(D.sso.why), tests = of.map(([w, t], i) => [w, t, app.sso[i]]).filter(([w]) => /^t-/.test(D.sso.why[w])), x = unlike(tests, tests.map(z => z[2])); ok(`…and so for a sign-in or a test with company sign-in (${tests.length})`, tests.length > 25 && !x.length, x); }
    ok('no page errors', !a.errors.length && !b.errors.length, [...a.errors, ...b.errors]);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})().catch(e => ok('the spec ran to its end', false, String((e && e.stack) || e)));
