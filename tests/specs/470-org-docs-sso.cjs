// Vdex for Organisations, what the public guides say (B6, Part F): company sign-in, the staff list, SAML and the security
// page. A step that is wrong there locks a whole company out, so nothing on them stands on its own word: every sentence
// names a fact (data-f), and tests/org-guide-facts/ has what is behind each (the code's own words, a number of
// proto.js, a question put to the real module, or a check of another spec). The rules are functions that return what is
// wrong; they are held to the pages as they stand, and then to the same pages and code bent in one place, to show that each
// bites. How the pages look, and the links to them from the app's screens: 475. Held or published: 474.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, FACTS = path.join(REPO, 'tests/org-guide-facts');
const { mockIdp, visit } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const real = f => fs.readFileSync(path.join(f.startsWith('tests/') ? REPO : ROOT, f), 'utf8');
const DOCS = ['org-terms.html', 'org-privacy.html', 'org-subprocessors.html'], SITE = 'https://vdex.crowmade.app', SUPPORT = 'support@crowmade.app';
const list = v => [].concat(v), J = JSON.stringify;

/* ------------------------------------------------ reading a page ------------------------------------------------ */
const plain = t => t.replace(/<!--[^]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const mainOf = html => (html.includes('<main') ? html.slice(html.indexOf('<main'), html.indexOf('</main>')) : html);
const idsOf = html => [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
// The parts, each from its h2 to the next (the list of contents has a heading of its own, and is none).
const partsOf = html => mainOf(html).replace(/<nav[^]*?<\/nav>/, '').split(/(?=<h2 )/).slice(1).map(t => ({ id: (/^<h2 id="([^"]+)"/.exec(t) || [])[1] || '', html: t }));
const part = (html, id) => (partsOf(html).find(p => p.id === id) || { html: '' }).html;
// Everything that says something: [{ f, tag, text }], a row of a table's head left out. A list inside an item is its own.
const said = html => [...mainOf(html).replace(/<thead>[^]*?<\/thead>/g, '').matchAll(/<(p|li|blockquote|tr)\b([^>]*)>([^]*?)(?=<\/\1>|<(?:ul|ol)>)/g)].map(m => ({ tag: m[1], f: (/data-f="([^"]*)"/.exec(m[2]) || [])[1], text: plain(m[3]), html: m[3] }));
const setOf = (html, k) => [...html.matchAll(/<(code|b)\b([^>]*)>([^]*?)<\/\1>/g)].filter(m => (/data-set="([^"]*)"/.exec(m[2]) || [])[1] === k).map(m => ({ v: plain(m[3]), need: (/data-need="([^"]*)"/.exec(m[2]) || [])[1] || '' }));

/* ------------------------------------------------ the rules ------------------------------------------------ */
// A check's words, in the spec that has it: on a line that makes a check, not in what is written about it.
const checkThere = (text, words) => text.split('\n').some(l => !/^\s*(\/\/|\*)/.test(l) && /\b[a-z]+\(/i.test(l) && l.replace(/\\'/g, "'").includes(words));
async function factFaults(D, html, read) {
  const out = [], M = {}; for (const [k, f] of Object.entries(D.modules)) M[k] = await import(path.join(ROOT, f));
  const facts = D.facts(M), marks = said(html), used = new Map();
  for (const m of marks) { if (!m.f) out.push('nothing behind: ' + m.text.slice(0, 80)); else if (m.f !== '-') used.set(m.f, [...(used.get(m.f) || []), m.text]); }
  for (const f of used.keys()) if (!facts[f]) out.push('no fact called ' + f);
  for (const [f, x] of Object.entries(facts)) {
    if (!used.has(f)) out.push('a fact the page does not use: ' + f);
    if (!x.code && !x.run && !x.spec) out.push('nothing behind the fact ' + f);
    for (const [file, re] of x.code || []) if (!re.test(read(file))) out.push(`${f}: ${file} no longer has ${re}`);
    for (const [re, v] of x.num || []) { const m = re.exec((used.get(f) || []).join(' ')); if (!m || m.slice(1).map(z => z.replace(/,/g, '')).join() !== list(v).map(String).join()) out.push(`${f}: the page has ${m ? m.slice(1) : 'no ' + re}, the code ${list(v)}`); }
    if (x.run) { let r; try { r = await x.run(); } catch (e) { r = String(e && e.message); } if (r !== true) out.push(`${f}: the code answers otherwise (${r})`); }
    for (const [file, words] of x.spec || []) { let t = ''; try { t = read('tests/specs/' + file); } catch { /* gone */ } if (!checkThere(t, words)) out.push(`${f}: ${file} has no check "${words}"`); }
  }
  return out;
}
function markFaults(D, html, read) {
  const out = [], ids = idsOf(html), main = mainOf(html), h2 = partsOf(html).map(p => p.id);
  if (h2.join() !== D.sections.join()) out.push('the sections are ' + h2.join());
  if (new Set(ids).size !== ids.length) out.push('an id is there twice');
  for (const m of main.matchAll(/data-ui="([^"]+)">([^<]+)</g)) if (!read(m[1]).includes(plain(m[2]))) out.push(`${m[1]} does not say "${m[2]}"`);
  const from = D.provider || [], by = new Set(from.map(p => p.part + '|' + p.label)), seen = new Set([...main.matchAll(/data-by="([^"]+)"[^>]*>([^<]+)</g)].map(m => m[1] + '|' + plain(m[2])));
  for (const l of seen) if (!by.has(l)) out.push('a provider’s label from nowhere: ' + l);
  for (const l of by) if (!seen.has(l)) out.push('a provider’s label the page does not use: ' + l);
  for (const p of from) if (!/^https:\/\//.test(p.source) || !/^\d{4}-\d\d-\d\d$/.test(p.read)) out.push('a label with no source: ' + p.label);
  return out;
}
const HOSTS = ['help.okta.com', 'developer.okta.com', 'learn.microsoft.com', 'knowledge.workspace.google.com', 'auth0.com'];
const DENY = /instantly|real[- ]time|immediately revoked|guarantee|unbreakable|zero[- ]knowledge|zero[- ]trust|military|certified|compliant|Okta Verified|partner|enforces? MFA|every provider|\bcfg\b|\brid\b|Durable Object|HMAC|HKDF|TODO|not confirmed|stand-in|\bfinding\b|\bspec \d|work\/b\d|[£$€]|\bBuy\b|[0-9a-f]{32}|\.auth0\.com/i;
function wordFaults(html, read, pages) {
  const out = [], bad = DENY.exec(plain(html.slice(html.indexOf('<title>')))) || DENY.exec(html.replace(/<style>[^]*?<\/style>/, ''));
  if (bad) out.push('a word that is not for these pages: ' + bad[0]);
  if (/<(script|form|iframe|frame|object|embed|input|button|link rel="stylesheet")\b|\son[a-z]+=|javascript:/i.test(html)) out.push('something other than text');
  if (!/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">/.test(html)) out.push('no security policy, or another');
  for (const c of html.match(/<!--[^]*?-->/g) || []) if (!['<!--email_off-->', '<!--/email_off-->'].includes(c)) out.push('a comment: ' + c);
  for (const a of html.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []) if (a !== SUPPORT) out.push('an address: ' + a);
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"([^>]*)/g)) {
    const [f, h] = m[1].split('#');
    if (m[1] === 'mailto:' + SUPPORT || m[1] === 'icons/icon.svg') continue;
    if (/^https:/.test(f)) { if (!HOSTS.includes(new URL(f).host) || !/rel="noopener noreferrer"/.test(m[2])) out.push('a link to ' + m[1]); continue; }
    if (f && !pages.includes(f)) { out.push('a link to ' + m[1]); continue; }
    if (h !== undefined && !idsOf(f ? read(f) : html).includes(h)) out.push('a link that lands nowhere: ' + m[1]);
  }
  // A warning is read before the first step it is about.
  for (const p of mainOf(html).split(/(?=<h[23]\b)/)) { const steps = p.indexOf('<ol'), w = p.lastIndexOf('class="warning"'); if (steps >= 0 && w > steps) out.push('a warning after the steps: ' + plain(p).slice(0, 60)); }
  return out;
}
// Held: no claim that anybody has tried it. Published: every provider's part tried by somebody on a real account, on the day
// the page says.
const longDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
function triedFaults(D, html, out0) {
  const tried = D.tried || {}, dates = [...html.matchAll(/Steps last checked on <time datetime="([^"]+)">([^<]+)<\/time>/g)];
  if (!out0) return dates.length || /last checked/i.test(plain(html)) ? ['a held page says when it was last checked'] : [];
  return Object.entries(tried).flatMap(([id, day]) => { const p = part(html, id); return !p ? ['no part ' + id] : !day ? [`${id}: nobody has followed it on a real account yet`] : !p.includes(`Steps last checked on <time datetime="${day}">${longDay(day)}</time>`) ? [`${id}: it does not say it was last checked on ${day}`] : []; });
}
// Every reason has its row, which is there; nothing is answered that cannot happen.
function whyFaults(D, html, WHY) {
  const rows = new Set(said(html).map(m => m.f)), all = [...WHY, 'none'];
  return [...all.filter(w => !D.why[w]).map(w => 'not answered: ' + w), ...Object.keys(D.why).filter(w => ![...all, 'off'].includes(w)).map(w => 'no such reason: ' + w),
    ...Object.entries({ ...D.why, ...Object.fromEntries(Object.entries(D.save || {}).map(([k, v]) => ['save ' + k, v])) }).filter(([, r]) => r !== 'app' && !rows.has(r)).map(([w, r]) => `${w}: no row ${r}`)];
}
const SETUP_WORDS = /\b(SSO|OIDC|SAML|SCIM|SWA|IdP|OpenID|claims?|tokens?|tenant|provider|redirect|metadata|discovery)\b/i;
// What a member reads who cannot get in: up to where it turns to the admins.
const memberFaults = html => { const t = plain(part(html, 'locked-out').split('<h3')[0]), m = SETUP_WORDS.exec(t); return t.length < 200 ? ['nothing for a member'] : m ? ['a word of the setup: ' + m[0]] : []; };
function catalogueFaults(D, html) {
  const p = /id="okta-catalogue"/.test(html), t = plain(html), says = /catalogue|\bOIN\b/i.test(t);
  return { none: () => (p || says ? ['it speaks of Okta’s catalogue'] : []), review: () => (!p || !/Okta is reviewing Vdex/.test(t) ? ['it does not say that Okta is still reviewing'] : []), listed: () => (!p || /reviewing/.test(t) ? ['it does not say how to find it there'] : []) }[D.CATALOGUE]();
}

(async () => {
  const { PAGES, HELD } = await import(path.join(ROOT, 'tools/site-files.mjs')), G = [];
  for (const f of fs.readdirSync(FACTS).filter(n => n.endsWith('.cjs')).sort()) { const D = require(path.join(FACTS, f)); G.push({ k: f.replace(/\.cjs$/, ''), D, html: real(D.page) }); }
  const guidePages = [...PAGES, ...HELD].filter(f => /^org-/.test(f) && !DOCS.includes(f)), by = k => G.find(g => g.k === k), known = [...PAGES, ...HELD];
  ok(`every guide page has its facts, and all facts a page (${guidePages.length})`, guidePages.length > 0 && J([...guidePages].sort()) === J(G.map(g => g.D.page).sort()), [guidePages, G.map(g => g.D.page)]);

  /* ================= every page as it stands ================= */
  for (const { D, html } of G) {
    const out = PAGES.includes(D.page), is = (name, faults) => ok(`${D.page}: ${name}`, !faults.length, faults.join('; '));
    is('every sentence, step and row has something behind it, and it is so', await factFaults(D, html, real));
    is('its sections, the words it quotes from Vdex, and the labels of the providers’ screens', markFaults(D, html, real));
    is('no word it may not use, only our support address, links that land and lead nowhere else, no script, and each warning before the steps', wordFaults(html, real, known));
    is(out ? 'published: each provider’s part was followed on a real account, on the day it says' : 'held: it says nothing of having been tried', triedFaults(D, html, out));
    for (const [id, day] of Object.entries(D.tried || {})) if (day && Date.now() - Date.parse(day) > 90 * 86400e3) console.log(`NOTE ${D.page} #${id} was last checked on ${day}, more than 90 days ago`);
  }

  /* ================= company sign-in ================= */
  const O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), S = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs')), sso = by('sso');
  // (SAML's own reasons never come of another provider)
  const oidcWhy = O.WHY.filter(w => !/^saml-/.test(w));
  { const f = whyFaults(sso.D, sso.html, oidcWhy); ok('company sign-in: every reason a sign-in, a test or a save can fail for has its row under Troubleshooting, or is one that only the app says', !f.length, f); }
  { const f = [...memberFaults(sso.html), ...catalogueFaults(sso.D, sso.html)]; ok('…the part for somebody who cannot sign in has no word of the setup, and Okta’s catalogue is spoken of only as far as it is so', !f.length, f); }
  const env = { ORG_SECRET: crypto.randomBytes(32).toString('base64'), ORG_TOKEN_SECRET: crypto.randomBytes(32).toString('base64') }, isProvenDomain = async d => d === 'acme.example', hex = n => crypto.randomBytes(n).toString('hex');
  // A whole sign-in at a stand-in for Entra that sends the claims given, and only those: 'taken', or why not.
  const entra = async (claims, person = {}) => {
    const idp = mockIdp({ provider: 'entra', now: () => S.now() }); Object.assign(idp.person, person.is || {});
    idp.hostile = { noAuthTime: !claims.includes('auth_time'), claims: { xms_edov: undefined, email: undefined, ...(claims.includes('acct') ? { acct: person.guest ? 1 : 0 } : {}), ...(person.claims || {}) } };
    const fetcher = (u, i) => idp.handle(new Request(u, i)), setup = { ...(await O.cleanSetup(idp.setup, { isProvenDomain })), cfg: await O.newCfg('entra', idp.clientId) }, meta = await O.discover(setup, { fetcher });
    const started = await O.startFlow(env, { rid: hex(16), setup, meta, device: { did: 'd_' + hex(10), sign: 'k'.repeat(87), dh: 'h'.repeat(87), kind: 'web' }, back: 'web', email: idp.person.email, maxAge: 7 * 86400 });
    try { await O.finishFlow(env, { ...(await visit(started.url, [idp])), setup, meta, secret: idp.secret, once: () => true, cache: O.memoryCache(), isProvenDomain, fetcher }); return 'taken'; } catch (e) { return e.why || String(e); }
  };
  const claims = setOf(part(sso.html, 'entra'), 'entra.claim'), names = claims.map(c => c.v), always = claims.filter(c => c.need === 'always').map(c => c.v), guests = claims.filter(c => c.need === 'guests').map(c => c.v);
  const went = [await entra(names), await entra(names, { guest: true }), ...(await Promise.all(always.map(n => entra(names.filter(x => x !== n)))))];
  ok(`Entra: with exactly the claims the page has people add (${names.join(', ')}) an ordinary person gets in and a guest does not; without one it says is always needed, nobody does`, always.length > 0 && guests.length > 0 && names.length === always.length + guests.length && went[0] === 'taken' && went[1] === 'guest' && went.slice(2).every(w => w === 'auth-time-missing'), went);
  ok('…without the one it gives for guests, a guest is not told apart: that is what it is for', (await entra(names.filter(n => !guests.includes(n)), { guest: true })) === 'taken');
  ok('…and the person goes by their sign-in name: at another domain they do not get in, whatever their email address is', (await entra(names, { claims: { preferred_username: 'jo@acme.onmicrosoft.example', email: 'jo@acme.example' } })) === 'email-unverified');
  const block = plain(((/<code data-set="entra\.manifest">([^]*?)<\/code>/.exec(sso.html)) || [])[1] || ''); let man = null; try { man = JSON.parse('{' + block + '}'); } catch { /* not whole */ }
  ok('…the block for the manifest can be pasted, and names the same claims, none of them as essential', !!man && J(man.optionalClaims.idToken.map(c => c.name).sort()) === J([...names].sort()) && man.optionalClaims.idToken.every(c => c.essential === false && Object.keys(c).length === 2), block);
  { const { SESSION } = await import(path.join(ROOT, 'js/org/proto.js')), c = setOf(sso.html, 'session.claim').map(x => x.v); ok('…and the name of the company’s own sign-in length is the one Vdex reads', J(c) === J([SESSION.claim]), c); }

  /* ================= the staff list ================= */
  const scim = by('scim'), P = await import(path.join(ROOT, 'cloudflare/org/scim-proto.mjs'));
  const FULL = { userName: 'ada@acme.example', externalId: '7', name: { givenName: 'Ada', familyName: 'Reed', formatted: 'Ada Reed', middleName: 'M', honorificPrefix: 'Dr' }, emails: [{ value: 'ada@acme.example', type: 'work', primary: true }], active: true, password: 'x', displayName: 'Ada', nickName: 'A', title: 'x', locale: 'en-GB', phoneNumbers: [{ value: '1' }], addresses: [{ locality: 'x' }], groups: [{ value: 'g' }], department: 'x', schemas: [P.URN.user] };
  const kept = Object.entries(P.readUser(FULL)).flatMap(([k, v]) => (k === 'name' ? Object.keys(v).map(n => 'name.' + n) : [k])).sort(), says = setOf(part(scim.html, 'fields'), 'scim.keeps').map(x => x.v).sort();
  ok('the staff list: the page’s table is exactly what Vdex keeps of a person who comes with everything a provider can send', J(kept) === J(says), [kept, says]);
  ok('…what it says is not kept is not, and the name to find people by is one that is', setOf(scim.html, 'scim.not-kept').length > 0 && setOf(scim.html, 'scim.not-kept').every(x => !kept.includes(x.v)) && setOf(scim.html, 'scim.unique').every(x => x.v === 'userName') && setOf(scim.html, 'scim.unique').length === 2);
  const on = id => setOf(part(scim.html, id), 'scim.on').map(x => x.v);
  ok('…and both ways have on what tells Vdex that somebody has left: Deactivate Users at Okta, the row for active and Delete at Entra', J(on('okta')) === J(['Create Users', 'Update User Attributes', 'Deactivate Users']) && J(on('entra')) === J(['Create', 'Update', 'Delete', 'active']), [on('okta'), on('entra')]);
  // The app's own steps and the guide lead down one road.
  const steps = k => ((new RegExp(`\\n  ${k}: \\[(.*)\\],`).exec(real('js/org/scim.js')) || [])[1] || ''), road = [['okta', ['Create App Integration', 'Classic experience', 'SWA - Secure Web Authentication', 'App Settings', 'SCIM connector base URL', 'HTTP Header', 'Deactivate Users']], ['entra', ['Enterprise apps', 'Create your own application', 'New configuration', 'Test Connection', 'Attribute mapping', 'Start provisioning']]];
  const lost = road.flatMap(([k, l]) => l.filter(x => !steps(k).includes(x) || !plain(part(scim.html, k)).includes(x)).map(x => k + ': ' + x)), ways = /\n  okta: \{[^]*?\n  oidc: \{/.exec(real('js/org/sso.js'))[0], lost2 = [['okta', ['Create App Integration', 'Classic experience', 'Web Application', 'Sign-in redirect URIs', 'Assignments']], ['entra', ['App registrations', 'New registration', 'Single tenant only', 'Authentication', 'Add Redirect URI', 'Certificates & secrets', 'Token configuration', 'auth_time', 'acct']]].flatMap(([k, l]) => l.filter(x => !ways.includes(x) || !plain(part(sso.html, k)).includes(x)).map(x => 'sso ' + k + ': ' + x));
  ok('the steps in Vdex and those in the guides go the same way at the provider, by the same names', !lost.length && !lost2.length && !/xms_edov/.test(real('js/org/sso.js') + sso.html), [...lost, ...lost2]);

  /* ================= SAML ================= */
  const saml = by('saml');
  if (saml) {
    const L = await import(path.join(ROOT, 'js/org/saml.js')), f = whyFaults(saml.D, saml.html, O.WHY), save = [...L.SAML_WHY, ...L.SAML_SAVE_WHY, 'unreachable'];
    ok('SAML: every reason a sign-in or a test can fail for has its row, and every reason of a refused save too, with none made up', !f.length && J(Object.keys(saml.D.save).sort()) === J([...save].sort()), [f, save.filter(w => !saml.D.save[w])]);
    const A = await import(path.join(ROOT, 'cloudflare/org/auth0.mjs')), o = A.optionsFrom({ tenant: 'x', signin: 'x.example' }, 'vdex-1', { signIn: 'https://login.acme.example/', cert: 'AAAA', bind: 'redirect' }), at = setOf(saml.html, 'saml.attribute').map(x => x.v);
    ok('…and the attribute it asks for is the one that is looked for first', at.length > 1 && at.every(v => v === o.fieldsMap.email[0]), at);
    const to = [sso, by('scim'), by('security')].filter(g => g.html.includes(saml.D.page)).map(g => g.D.page); ok('…and no other guide links to it, so that they can be published while it is held', !to.length, to);
  }

  /* ================= security ================= */
  const sec = by('security'), limits = (html, D, text) => {
    const teams = (text.split('**The stated limits.**')[1] || '').split('\n## ')[0], there = [...teams.matchAll(/^(\d+)\. \*\*([^*]+)/gm)].map(m => m[2]), got = [...html.matchAll(/data-limit="(\d+)"/g)].map(m => Number(m[1])).sort((a, b) => a - b);
    return [...(there.length === D.limits.length && there.every((t, i) => t.startsWith(D.limits[i])) ? [] : ['SECURITY.md has others: ' + there.join(' | ')]), ...(J(got) === J(D.limits.map((_, i) => i + 1)) ? [] : ['the page has ' + got])];
  };
  { const f = limits(sec.html, sec.D, real('SECURITY.md')); ok(`the security page carries every limit that SECURITY.md states, all ${sec.D.limits.length}, each once`, !f.length, f); }

  /* ================= each rule bites ================= */
  // A page, or a file it stands on, changed in one place: the rule that is there for it must say so.
  const swap = (t, a, b) => { if (!t.includes(a)) throw new Error('nothing to bend: ' + a); return t.replace(a, () => b); };
  const using = (file, a, b) => f => (f === file ? swap(real(f), a, b) : real(f));
  const facts = async (g, html, read = real) => (await factFaults(g.D, html, read)).join('; '), marks = (g, html, read = real) => markFaults(g.D, html, read).join('; '), words = html => wordFaults(html, real, known).join('; ');
  const bites = async (name, tries) => { const missed = []; for (const [what, got, want] of tries) if (!want.test(await got)) missed.push(what); ok(name, !missed.length, missed); };
  await bites('a number that is not the code’s is found: 10 days for 14, 5 codes, 31 days, 4,000 people', [
    ['14 days', facts(sso, swap(sso.html, 'missing for 14 days', 'missing for 10 days')), /dns-stays: the page has 7,10/], ['3 codes', facts(sso, swap(sso.html, 'at most 3 codes', 'at most 5 codes')), /mail-code: the page has 5/], ['30 days', facts(sso, swap(sso.html, 'from 1 to 30', 'from 1 to 31')), /claim: the page has/], ['5,000', facts(scim, swap(scim.html, 'up to 5,000 people', 'up to 4,000 people')), /fields-most: the page has 4,000/]]);
  await bites('…a step that is easily left out, at a provider or in Vdex, cannot be: Add, Save, Assign, Finish, a number for the deletions, one person first', [
    ['domain', facts(sso, swap(sso.html, ', and choose <b data-ui="js/org/domains.js">Add</b>', '')), /add-domain: the page has no/], ['claims', facts(sso, swap(sso.html, ', then choose <b data-by="entra">Add</b>', '')), /entra-claims: the page has no/], ['manifest', facts(sso, swap(sso.html, 'already, and choose <b data-by="entra">Save</b>', 'already')), /entra-manifest: the page has no/],
    ['assign', facts(sso, swap(sso.html, ', and choose <b data-by="entra">Assign</b>', '')), /entra-who: the page has no/], ['finish', facts(sso, swap(sso.html, ', and go on to <b data-by="google">Finish</b>', '')), /google-allow: the page has no/], ['number', facts(scim, swap(scim.html, ', and give it a number well below the size of your team', '')), /entra-10: the page has no/],
    ['scope', facts(scim, swap(scim.html, 'assigned users and groups only', 'all users')), /entra-scope: the page has no/], ['first', facts(scim, swap(scim.html, 'When you have <a href="#rehearse">tried it with the test person</a>, assign', 'Assign')), /entra-11: the page has no/], ['where', facts(scim, swap(scim.html, 'To prove one, see <a href="org-sso-setup.html#dns">Prove a domain by a DNS record</a>', '')), /need-domain: the page has no/]]);
  await bites('…so is a sentence with nothing behind it, a mark that leads nowhere, a sentence taken off, and code that changed under one', [
    ['bare', facts(sso, swap(sso.html, '<li data-f="nobody-added">', '<li>')), /nothing behind: It does not add/], ['unknown', facts(sso, swap(sso.html, 'data-f="nobody-added"', 'data-f="nobody"')), /no fact called nobody;/],
    ['gone', facts(sso, swap(sso.html, 'data-f="g-exact"', 'data-f="-"')), /does not use: g-exact/], ['code', facts(sso, sso.html, using('cloudflare/org/oidc.mjs', "'openid email profile'", "'openid email profile groups'")), /scope: cloudflare\/org\/oidc\.mjs no longer has/],
    ['check', facts(sso, sso.html, using('tests/specs/430-org-domain-proof.cjs', 'missing for 14 days: no longer proven', 'missing')), /dns-stays: 430-org-domain-proof\.cjs has no check/]]);
  await bites('…a button that was given another name, a label from nowhere, and a section that went', [
    ['button', marks(sso, sso.html, using('js/org/sso.js', "'Save and check'", "'Save'")), /js\/org\/sso\.js does not say "Save and check"/], ['label', marks(sso, swap(sso.html, '<b data-by="entra">Register</b>', '<b data-by="entra">Create</b>')), /label from nowhere: entra\|Create/], ['section', marks(sso, swap(sso.html, '<h2 id="renew">', '<h2 id="renewal">')), /the sections are/]]);
  await bites('…a price, a promise nobody can keep, a script, a comment, a private address, a tenant’s number, a link elsewhere, one that lands nowhere, and a warning after the steps', [
    ['price', words(sso.html.replace('</main>', '<p data-f="-">$5</p></main>')), /not for these pages: \$/], ['instantly', words(swap(sso.html, 'to stop it at once', 'to stop it instantly')), /instantly/], ['script', words(sso.html.replace('</main>', '<script>1</script></main>')), /other than text/],
    ['comment', words(sso.html.replace('</main>', '<!-- is this so? --></main>')), /a comment/], ['address', words(sso.html.replace('</main>', 'jo@acme.example</main>')), /an address: jo@/], ['number', words(sso.html.replace('</main>', 'ab'.repeat(16) + '</main>')), /not for these pages/],
    ['host', words(sso.html.replace('</main>', '<a href="https://example.com/" rel="noopener noreferrer">x</a></main>')), /a link to https:\/\/example/], ['nowhere', words(swap(sso.html, 'href="#renew"', 'href="#renewal"')), /lands nowhere: #renewal/],
    ['late', words(swap(scim.html, '<h3 id="okta-trouble">', '<p class="warning" data-f="-">x</p><h3 id="okta-trouble">')), /a warning after the steps/]]);
  await bites('…a new reason with no row, a row that went, and a word of the setup said to a member', [
    ['reason', whyFaults(sso.D, sso.html, [...oidcWhy, 'brand-new']).join(), /not answered: brand-new/], ['row', whyFaults(sso.D, swap(sso.html, '<tr data-f="t-guest">', '<tr data-f="x">'), oidcWhy).join(), /guest: no row t-guest/], ['member', memberFaults(swap(sso.html, 'Update Vdex in the App Store.', 'Ask for a new token.')).join(), /word of the setup: token/i]]);
  const day = '2027-01-12', dated = swap(sso.html, '<h2 id="okta">Okta</h2>', `<h2 id="okta">Okta</h2><p data-f="-">Steps last checked on <time datetime="${day}">12 January 2027</time></p>`), one = { ...sso.D, tried: { okta: day } };
  await bites('…a held page that says it was tried, a published one that nobody has tried or that gives another day, and a word of the catalogue too early', [
    ['held', triedFaults(sso.D, dated, false).join(), /held page says/], ['untried', triedFaults(sso.D, dated, true).join(), /entra: nobody has followed it/], ['day', triedFaults({ ...one, tried: { okta: '2027-01-13' } }, dated, true).join(), /does not say it was last checked on 2027-01-13/], ['good', triedFaults(one, dated, true).join(), /^$/],
    ['catalogue', catalogueFaults(sso.D, sso.html.replace('</main>', '<p>Vdex is in the catalogue</p></main>')).join(), /catalogue/], ['review', catalogueFaults({ CATALOGUE: 'review' }, sso.html).join(), /still reviewing/]]);
  await bites('…a limit left off the security page, and one added to SECURITY.md', [['page', limits(swap(sec.html, 'data-limit="4"', ''), sec.D, real('SECURITY.md')).join(), /the page has 1,2,3,5/], ['file', limits(sec.html, sec.D, swap(real('SECURITY.md'), '**Letting new devices in automatically', '**Another')).join(), /SECURITY\.md has others/]]);

  /* ================= nowhere else ================= */
  const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' || e.name === '.wrangler' ? [] : e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const mailed = walk('cloudflare').filter(f => /\.(m?js|jsonc?)$/.test(f)).filter(f => guidePages.some(p => real(f).includes(p)) || /org\/guides\.js/.test(real(f)));
  ok('no email and no answer of the server names a guide: they are linked from Vdex’s own screens alone', !mailed.length, mailed);
  const users = walk('js').filter(f => f !== 'js/org/guides.js' && /\bguides\.js'/.test(real(f))).sort();
  ok('…and only from company sign-in, its SAML part, the staff list, and where a person signs in', J(users) === J(['js/org/first-use.js', 'js/org/saml-ui.js', 'js/org/scim.js', 'js/org/sso.js']), users);
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
