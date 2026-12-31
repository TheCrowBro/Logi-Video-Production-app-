// Vdex for Organisations, SAML's setup as an admin meets it (B6, Part D): what js/org/saml.js reads of a provider's
// metadata and certificates, and every reason it refuses with. The same checks run here and in a real page, as the same
// file answers on the server and on the device, and both must say the same. Then the screens: the card from choosing SAML
// to On, and each later state of it, in a real page of a real team, against a stand-in for the server's half of the setup
// (`server` below, which answers as cloudflare/org/ssosetup.mjs and saml.mjs say they do), so that each answer the
// server can give is there when it is wanted. The member's side is 453.
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const J = v => String(JSON.stringify(v)).slice(0, 900), FIX = path.join(REPO, 'tests/fixtures/saml');
const file = f => fs.readFileSync(path.join(FIX, f)), xml = f => file(f).toString('utf8'), pem = n => file('certs/' + n + '.pem').toString();
const bare = n => pem(n).replace(/-----[^-]+-----|\s/g, ''), derOf = n => Buffer.from(bare(n), 'base64');
const DAY = Date.UTC(2026, 11, 22, 9);

/* Every case: [what it is, the function, what it is given, options, what must come back (a reason, or a check)] */
const cases = [], add = (name, fn, given, want, opts = {}) => cases.push({ name, fn, given, want, opts: { at: DAY, ...opts } });
const meta = (name, given, want, opts) => add(name, 'readMetadata', given, want, opts), cert = (name, given, want, opts) => add(name, 'readCert', given, want, opts), clean = (name, given, want, opts) => add(name, 'cleanSaml', given, want, opts);
const markOf = n => crypto.createHash('sha256').update(derOf(n)).digest('hex').slice(0, 8), endOf = n => Date.parse(new crypto.X509Certificate(pem(n)).validTo);
const made = n => ({ cert: bare(n), ends: endOf(n), mark: markOf(n), over: endOf(n) <= DAY });
const same = want => got => J(got) === J(want);
const okta = xml('okta.xml'), MD = 'urn:oasis:names:tc:SAML:2.0:metadata', DS = 'http://www.w3.org/2000/09/xmldsig#', RED = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';
const swap = (a, b, s = okta) => { if (!s.includes(a)) throw new Error('nothing to swap: ' + a); return s.replace(a, () => b); };
const OKTA = { entity: 'http://www.okta.com/exk1a2b3c4d5', signIn: 'https://acme.okta.example/app/acme_vdex_1/exk1a2b3c4d5/sso/saml', bind: 'redirect', certs: [made('rsa-2028')] };
const utf16 = (s, big) => { const b = Buffer.from('\uFEFF' + s, 'utf16le'); return big ? b.swap16() : b; };

/* ---- the providers' own ---- */
meta('Okta\'s: its name, sign-in address (Redirect before POST) and certificate, and nothing else', okta, same(OKTA));
meta('Entra\'s: the certificate of the SAML part, never the one that signed the file or another protocol\'s', xml('entra.xml'), r => r.certs.length === 1 && r.certs[0].cert === bare('rsa-2028') && r.signIn.startsWith('https://login.directory.example/') && r.bind === 'redirect');
meta('AD FS\'s, an app and a provider in one: both signing certificates, the one that lasts longest first, never the encryption one', xml('adfs.xml'), r => J(r.certs) === J([made('rsa-2031'), made('rsa-2028')]) && r.entity === 'http://adfs.acme.example/adfs/services/trust');
meta('a provider asked by POST only; no stated use, CDATA and &amp; are read', xml('post-only.xml'), same({ entity: 'https://sso.acme.example/idp?team=1&app=vdex', signIn: 'https://sso.acme.example/idp/start?team=1&app=vdex', bind: 'post', certs: [made('p256')] }));
meta('a file as bytes', file('entra.xml'), r => r.certs[0].mark === markOf('rsa-2028'));
for (const big of [false, true]) meta('UTF-16 with its mark, ' + (big ? 'big' : 'little') + ' end first', utf16(okta, big), same(OKTA));
meta('any prefixes, as long as they mean the same', okta.replaceAll('md:', 'x-1.').replace('xmlns:x-1.', 'xmlns:q').replaceAll('<x-1.', '<q:').replaceAll('</x-1.', '</q:').replace('xmlns:x-1."', 'xmlns:q"').replace('xmlns:md', 'xmlns:q'), same(OKTA));
meta('the same certificate twice is one', swap('<md:NameIDFormat>', /<md:KeyDescriptor[\s\S]*<\/md:KeyDescriptor>/.exec(okta)[0] + '<md:NameIDFormat>'), same(OKTA));
meta('one too weak beside a good one does not stop the good one', swap('<md:KeyDescriptor use="signing">', `<md:KeyDescriptor use="signing"><d:X509Certificate xmlns:d="${DS}">${bare('rsa-1024')}</d:X509Certificate></md:KeyDescriptor><md:KeyDescriptor use="signing">`), same(OKTA));
// Line ends written as references, as some Java writers do; and the PEM file whole, its BEGIN and END lines too.
const holding = t => swap(/<ds:X509Certificate>[\s\S]*?<\/ds:X509Certificate>/.exec(okta)[0], t.map(x => `<ds:X509Certificate>${x}</ds:X509Certificate>`).join('')), lines = end => bare('rsa-2028').replace(/(.{64})/g, '$1' + end + '\n');
for (const end of ['&#13;', '&#xD;']) meta('a certificate whose lines end in ' + end, holding([lines(end)]), same(OKTA));
meta('a certificate with its BEGIN and END lines', holding([pem('rsa-2028')]), same(OKTA));
meta('…and the same one bare beside it is one', holding([pem('rsa-2028'), bare('rsa-2028')]), same(OKTA));
meta('in CDATA a reference is only letters', holding([`<![CDATA[${lines('&#13;')}]]>`]), 'saml-cert');
meta('a private key where the certificate goes', holding(['-----BEGIN PRIVATE KEY-----']), 'saml-key');

/* ---- look-alikes ---- */
const decoy = `<md:IDPSSODescriptor><md:SingleSignOnService Binding="${RED}" Location="https://evil.example/"/></md:IDPSSODescriptor>`;
meta('a provider in a comment is not one', swap('<md:IDPSSODescriptor', `<!-- ${decoy} --><md:IDPSSODescriptor`), same(OKTA));
meta('…nor in CDATA', swap('<md:NameIDFormat>', `<md:NameIDFormat><![CDATA[${decoy}]]>`), same(OKTA));
meta('…nor in another namespace', swap('<md:IDPSSODescriptor', `<md:Extensions xmlns:e="urn:else">${decoy.replaceAll('md:', 'e:')}</md:Extensions><md:IDPSSODescriptor`), same(OKTA));
meta('…and a sign-in address or certificate deeper inside is not the provider\'s own', swap('<md:KeyDescriptor', `<md:Extensions><md:SingleSignOnService Binding="${RED}" Location="https://evil.example/"/><md:KeyDescriptor use="signing"><d:X509Certificate xmlns:d="${DS}">${bare('rsa-2055')}</d:X509Certificate></md:KeyDescriptor></md:Extensions><md:KeyDescriptor`), same(OKTA));
meta('a second provider beside the first is refused, wherever it is put', swap('</md:EntityDescriptor>', decoy + '</md:EntityDescriptor>'), 'saml-xml');
meta('the names alone, in no namespace', okta.replace(MD, 'urn:else'), 'saml-xml');

const named = v => swap(/entityID="[^"]*"/.exec(okta)[0], `entityID="${v}"`);
meta('a name of 1024 characters', named('u'.repeat(1024)), r => r.entity.length === 1024);
meta('…of 1025', named('u'.repeat(1025)), 'saml-xml');
for (const v of ['urn:a\nb', 'urn:a&#10;b', 'urn:a&#127;b']) meta('a name with a control character: ' + JSON.stringify(v), named(v), 'saml-xml');

/* ---- refused ---- */
meta('a list of providers', xml('several.xml'), 'saml-xml');
meta('an app\'s metadata', xml('app-only.xml'), 'saml-app');
meta('a web page', '<!DOCTYPE html>\n<html lang="en"><body>Sign in</body></html>', 'saml-page');
meta('a DOCTYPE', swap('<md:EntityDescriptor', '<!DOCTYPE x [<!ELEMENT y ANY>]><md:EntityDescriptor'), 'saml-xml');
meta('an entity of its own', swap('<md:EntityDescriptor', '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><md:EntityDescriptor'), 'saml-xml');
meta('…hidden in a comment too', swap('<md:EntityDescriptor', '<!-- <!ENTITY a "b"> --><md:EntityDescriptor'), 'saml-xml');
meta('an entity nobody declared', swap('entityID="http', 'entityID="&a;http'), 'saml-xml');
for (const [n, s] of Object.entries({ empty: '', 'not XML': 'hello', 'cut short': okta.slice(0, -30), 'tags crossed': '<a><b></a></b>', 'two roots': okta.trim() + '<a/>', 'an attribute twice': '<a b="1" b="2"/>', 'an attribute with no quotes': '<a b=1/>', 'a prefix nobody declared': '<q:a/>', 'a zero byte': okta + '\0', 'no name': okta.replace(/entityID="[^"]*"/, ''), 'no way to sign in': okta.replace(/<md:SingleSignOnService[^>]*>/g, ''), 'eleven certificates': swap('</ds:X509Data>', [...Array(10)].map((_, i) => `<ds:X509Certificate>AAA${i}</ds:X509Certificate>`).join('') + '</ds:X509Data>'), 'too deep': '<a>'.repeat(60) + '</a>'.repeat(60) })) meta('not whole: ' + n, s, 'saml-xml');
meta('bytes that are no text', Buffer.concat([Buffer.from(okta), Buffer.from([0xff, 0xc0])]), 'saml-xml');
meta('no signing certificate', okta.replace('use="signing"', 'use="encryption"'), 'saml-cert');
meta('only a weak one', swap(/<ds:X509Certificate>[\s\S]*?<\/ds:X509Certificate>/.exec(okta)[0], `<ds:X509Certificate>${bare('rsa-1024')}</ds:X509Certificate>`), 'saml-weak');
meta('more than 512 KB', okta + ' '.repeat(512 * 1024), 'saml-large');
meta('a private key anywhere, before all else', '<html>' + ' '.repeat(600 * 1024) + '-----BEGIN PRIVATE KEY-----', 'saml-key');
// Each of these would take a careless reader minutes: all are answered in under 200 ms (the last, a real read of 40,000 elements, in under a second).
for (const [n, s] of Object.entries({ '<': '<', '<!--': '<!--', '<a>': '<a>', '<a ': '<a ', '&': '&', ' x="': ' x="', '<a b="': '<a b="' })) meta('512 KB of ' + n, ('<r>' + s.repeat(6e5 / s.length | 0)).slice(0, 512 * 1024), 'saml-xml', { fast: 200 });
meta('512 KB of declared prefixes, looked up again and again', '<r ' + [...Array(9000)].map((_, i) => `xmlns:p${i}="u"`).join(' ') + '>' + '<p0:a/>'.repeat(40000) + '</r>', 'saml-xml', { fast: 1000 });

/* ---- addresses ---- */
const at = (a, want, opts) => { meta('sign-in address ' + a, swap('Redirect" Location="https://acme.okta.example/app/acme_vdex_1/exk1a2b3c4d5/sso/saml"', `Redirect" Location="${a}"`), want, opts); };
for (const a of ['http://login.acme.example/', 'https://10.0.0.1/sso', 'https://[::1]/sso', 'https://2130706433/', 'https://login/sso', 'https://jo:pw@login.acme.example/', 'https://login.acme.example/#x', 'https://login.acme.example\\@evil.example/', 'https:login.acme.example/', 'javascript:alert(1)', 'https://login.acme.example/a b', 'https://login.acme.example/' + 'a'.repeat(480), '']) at(a, 'saml-url');
for (const a of ['https://vdex.crowmade.app/', 'https://CROWMADE.app/x', 'https://vdex-test.eu.auth0.com/login/callback?connection=vdex-1']) at(a, 'saml-ours', { ours: ['vdex-test.eu.auth0.com'] });
at('https://notcrowmade.app/sso', r => r.signIn === 'https://notcrowmade.app/sso');
at('https://adfs.acme.local/adfs/ls/', r => r.signIn === 'https://adfs.acme.local/adfs/ls/');   // (a person's own browser opens it: it may be inside the company)

/* ---- certificates ---- */
for (const n of ['rsa-2028', 'rsa-2055', 'p256', 'p384', 'p521']) cert(n + ', as PEM', pem(n), same(made(n)));
cert('its base64 alone', '\r\n ' + bare('rsa-2028').replace(/(.{76})/g, '$1\r\n'), same(made('rsa-2028')));
cert('a .cer file\'s bytes', derOf('rsa-2028'), same(made('rsa-2028')));
cert('a PEM file\'s bytes, with words above it', Buffer.from('Bag Attributes\n    friendlyName: acme\n' + pem('rsa-2028')), same(made('rsa-2028')));
cert('a chain: the first', pem('rsa-2028') + pem('rsa-2055'), same(made('rsa-2028')));
cert('past its end: said, not refused', pem('rsa-2025'), r => r.over === true && r.ends === Date.UTC(2025, 2, 3, 12));
cert('…on the very second', pem('rsa-2028'), r => r.over === true, { at: endOf('rsa-2028') });
for (const n of ['rsa-1024', 'k256', 'ed25519']) cert('too weak, or a kind not used: ' + n, pem(n), 'saml-weak');
{ const d = derOf('rsa-2028'), to = (i, ...v) => { const b = Buffer.from(d); v.forEach((x, k) => { b[i + k] = x; }); return b; }, t = d.indexOf(Buffer.from('280303120000Z')), e = d.lastIndexOf(Buffer.from([2, 3, 1, 0, 1]));
  for (const [n, b] of Object.entries({ 'cut short': d.subarray(0, 400), 'a byte too many': Buffer.concat([d, Buffer.from([0])]), 'a length past the end': to(2, 0xff, 0xff), 'a length of no length': to(1, 0x80), 'a length written the long way': Buffer.concat([Buffer.from([0x30, 0x83, 0]), d.subarray(2)]), 'a date that is none': to(t, 50, 56, 49, 51), 'nothing': Buffer.from([0x30, 0]) })) cert('not whole: ' + n, b, 'saml-cert');
  cert('a key anybody could sign for (exponent 1)', to(e, 2, 3, 0, 0, 1), 'saml-weak'); }
// Made by hand, whole but signed by nobody: an RSA key of so many bits, and names long enough for a file of so many bytes.
{ const tlv = (tag, ...v) => { const b = Buffer.concat(v), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
  const oid = tlv(6, Buffer.from('2a864886f70d010101', 'hex')), alg = tlv(0x30, oid, tlv(5)), int = b => tlv(2, b), rsa = bits => { const n = Buffer.alloc(Math.ceil(bits / 8), 0xff); n[0] = 0xff >> ((8 - (bits % 8)) % 8); return tlv(0x30, alg, tlv(3, Buffer.from([0]), tlv(0x30, int(n[0] > 127 ? Buffer.concat([Buffer.from([0]), n]) : n), int(Buffer.from([1, 0, 1]))))); };
  const build = (bits, pad) => tlv(0x30, tlv(0x30, tlv(0xa0, int(Buffer.from([2]))), int(Buffer.from([1])), alg, tlv(0x30, tlv(12, Buffer.alloc(pad, 97))), tlv(0x30, ...['250101000000Z', '300101000000Z'].map(t => tlv(0x17, Buffer.from(t)))), tlv(0x30), rsa(bits)), alg, tlv(3, Buffer.alloc(257)));
  const sized = n => { const b = build(2048, 4096 + n - build(2048, 4096).length); if (b.length !== n) throw new Error('made ' + b.length); return b; }, good = r => r.ends === Date.UTC(2030, 0, 1);
  cert('RSA of 8192 bits', build(8192, 9), good); cert('…of one more', build(8193, 9), 'saml-weak'); cert('…of 2048', build(2048, 9), good); cert('…of one less', build(2047, 9), 'saml-weak');
  cert('a whole certificate of 8 KB', sized(8192), good); cert('…and one byte', sized(8193), 'saml-cert'); }
for (const [n, s] of Object.entries({ empty: '', words: 'our certificate', 'no last line': pem('rsa-2028').split('-----END')[0], 'metadata in its place': okta, nothing: null, 'over 8 KB': 'A'.repeat(12000) })) cert('not a certificate: ' + n, s, 'saml-cert');
cert('a web page', '<html ><p>', 'saml-page');
{ const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, out = (k, type, format, more) => k.export({ type, format, ...more });
  const keys = { PEM: out(rsa, 'pkcs8', 'pem'), 'RSA\'s own form': out(rsa, 'pkcs1', 'pem'), 'EC\'s own form': out(ec, 'sec1', 'pem'), 'locked with a password': out(rsa, 'pkcs8', 'pem', { cipher: 'aes-256-cbc', passphrase: 'x' }), 'under words that are not UTF-8': Buffer.concat([Buffer.from('friendlyName: Société\n', 'latin1'), Buffer.from(out(rsa, 'pkcs8', 'pem'))]), 'UTF-16 with half a letter in it': Buffer.concat([utf16(out(rsa, 'pkcs8', 'pem')), Buffer.from([0, 0xd8])]), 'after its certificate': pem('rsa-2028') + out(rsa, 'pkcs8', 'pem'), 'a file\'s bytes': out(rsa, 'pkcs8', 'der'), 'its base64 alone': out(rsa, 'pkcs1', 'der').toString('base64'), 'EC\'s bytes': out(ec, 'sec1', 'der') };
  for (const [n, k] of Object.entries(keys)) cert('a private key is told apart: ' + n, k, 'saml-key');
  meta('…and in a metadata file that is no text', keys['under words that are not UTF-8'], 'saml-key');
  clean('…also typed into another box', { signIn: keys.PEM, cert: 'x' }, 'saml-key'); }

/* ---- what a device sends ---- */
const S = 'https://login.acme.example/saml', M = 'https://login.acme.example/metadata?app=1';
clean('separate boxes, made whole', { signIn: ' ' + S + ' ', cert: pem('rsa-2028') }, same({ signIn: S, entity: null, bind: 'redirect', ...made('rsa-2028') }));
clean('…with everything', { signIn: S, cert: bare('rsa-2025'), entity: 'urn:acme', bind: 'post' }, same({ signIn: S, entity: 'urn:acme', bind: 'post', ...made('rsa-2025') }));
clean('a metadata address, and the certificate chosen', { url: M, pick: markOf('rsa-2031') }, same({ url: M, pick: markOf('rsa-2031') }));
clean('…alone', { url: M }, same({ url: M }));
for (const [n, v, why] of [['nothing', null, 'saml-xml'], ['a list', [], 'saml-xml'], ['another key beside', { signIn: S, cert: pem('rsa-2028'), key: 'a' }, 'saml-xml'], ['…or beside an address', { url: M, signIn: S }, 'saml-xml'], ['another way to ask', { signIn: S, cert: pem('rsa-2028'), bind: 'soap' }, 'saml-xml'], ['a choice that is no mark', { url: M, pick: 'x' }, 'saml-cert'], ['no certificate', { signIn: S }, 'saml-cert'], ['a metadata address inside the company', { url: 'https://adfs.acme.local/m.xml' }, 'saml-url'], ['…or on one computer', { url: 'https://x.localhost/m.xml' }, 'saml-url'], ['…or a private network', { url: 'https://x.internal/m.xml' }, 'saml-url'], ['a name of 1025 characters', { signIn: S, cert: pem('rsa-2028'), entity: 'u'.repeat(1025) }, 'saml-xml'], ['a name on two lines', { signIn: S, cert: pem('rsa-2028'), entity: 'urn:a\nb' }, 'saml-xml'], ['a metadata address of ours', { url: 'https://vdex.crowmade.app/m.xml' }, 'saml-ours']]) clean('refused: ' + n, v, why);

/* ---- run ---- */
// The answers of one side: what came back, or the reason; and how long it took. Bytes cross to the page as base64.
const runAll = async (lib, list) => { const out = [];
  for (const c of list) { const g = c.b64 === undefined ? c.given : Uint8Array.from(atob(c.b64), x => x.charCodeAt(0)), t = performance.now(); let r;
    try { r = { got: await lib[c.fn](g, c.opts) }; } catch (e) { r = { why: e instanceof lib.SamlError ? e.why : 'crash ' + e, text: String(e.message) + Object.keys(e) }; }
    out.push({ ...r, ms: performance.now() - t }); }
  return out; };

/* ------------------------------------------------ the screens ------------------------------------------------ */
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(60); } };
const URLS = { ok: 'https://login.acme.example/metadata', two: 'https://sso.acme.example/two', page: 'https://www.acme.example/', gone: 'https://gone.acme.example/m' };
// In the page: the team's calls of the setup go to `window.__s`, whose fields are what GET answers.
//   __s.posts   what was sent (`saml` as it came), in order        __s.next faults: __s.fault = [{ code, why } | 'lost' (done, and no answer) |
//   'open' (kept, but Auth0 did not answer) | 'refused' (Auth0 will not take it) | 'slow' (putting back: begun, and no answer)]        __s.hold: a promise each post waits for        __s.meta: what is at a metadata address
//   __s.result(why, email)   the last test's answer comes in        __s.only: "company sign-in only" is on
async function server(meta) {
  const L = await import('./js/org/saml.js'), { ApiError } = await import('./js/org/api.js'), t = O.team, real = O.real = O.real || t._.req.bind(t._), me = t._.me.did, mid = t.me.mid, DAY = 86400e3; let n = 0;
  const s = window.__s = { ent: true, strict: true, domains: ['acme.example'], google: false, saml: true, live: null, next: null, test: null, fail: null, links: [], recent: false, posts: [], fault: [], hold: null, meta, only: false };
  const no = (code, why) => { throw new ApiError(code, { status: 400, body: { error: code, why } }); };
  const view = () => { const { posts, fault, hold, meta: m, only, ms, result, live, next, ...g } = s; return structuredClone({ ...g, live, next }); };
  const slot = () => ({ acs: `https://vdex-test.eu.auth0.com/login/callback?connection=vdex-${++n}`, entity: `urn:auth0:vdex-test:vdex-${n}`, step: 'details', tests: 0 });
  // (`_ent`, `_bind`: the provider's name and how it is asked, which GET does not show. `was`: what is there now)
  const details = async (v, was = {}) => {
    if (!v.url) { const kept = v.signIn === was.signIn; const c = await L.readCert(v.cert); return { signIn: v.signIn, _ent: v.entity === undefined && kept ? was._ent : v.entity || null, _bind: v.bind || (kept && was._bind) || 'redirect', ends: c.ends, mark: c.mark, over: c.over, certs: [{ mark: c.mark, ends: c.ends }] }; }
    const text = s.meta[v.url]; if (!text) no('bad-request', 'unreachable');
    let m; try { m = await L.readMetadata(text); } catch (e) { no('bad-request', e.why); } const known = !v.pick && v.url === was.url && m.certs.every(q => (was.certs || []).some(k => k.mark === q.mark)), c = v.pick ? m.certs.find(q => q.mark === v.pick) : (known && m.certs.find(q => q.mark === was.mark)) || m.certs[0]; if (!c) no('bad-request', 'saml-cert');
    return { url: v.url, signIn: m.signIn, _ent: m.entity, _bind: m.bind, ends: c.ends, mark: c.mark, over: c.over, certs: m.certs.map(q => ({ mark: q.mark, ends: q.ends })) };
  };
  s.result = (why, email = 'ada@acme.example') => { const now = Date.now(), r = s.test.live ? s.live : s.next; s.test = { ...s.test, at: now, ...(why ? { why } : { email }) }; if (why === 'saml-name') { r.saml.tests = 0; delete r.testedAt; } if (why) return; if (s.test.live) { delete r.saml.fresh; delete r.saml.last; s.recent = true; } else if (r.provider === 'auth0' && !r.saml.tests) r.saml.tests = 1; else { r.testedAt = now; r.testedBy = me; } };
  const does = async (b, fault) => {
    const mark = { at: b.at, by: me };
    if (b.do === 'test') { s.test = { live: !!b.live, by: me, exp: Date.now() + 6e5 }; return { url: 'https://vdex-test.eu.auth0.com/authorize?state=x' + s.posts.length, host: 'vdex-test.eu.auth0.com', to: (b.live ? s.live : s.next).saml.host }; }
    if (b.do === 'draft') { if (s.next && s.next.provider === b.provider) return view(); s.next = { provider: b.provider, secret: false, saved: false, ...mark, ...(b.provider === 'auth0' ? { saml: slot() } : { redirect: 'https://vdex.crowmade.app/org/sso/callback/c' + ++n }) }; }
    if (b.do === 'save') { const d = await details(b.saml, s.next.saml), made = fault !== 'open'; s.next = { provider: 'auth0', secret: false, saved: made, ...(made ? { v: 'v' + b.at } : {}), ...mark, saml: { acs: s.next.saml.acs, entity: s.next.saml.entity, tests: 0, ...d, host: new URL(d.signIn).host, step: made ? 'made' : 'open', keep: Date.now() + 14 * DAY } }; }
    if (b.do === 'on') { s.live = { ...s.next, ...mark }; s.next = null; delete s.live.saml.keep; if (s.test) s.test.live = true; }
    if (b.do === 'discard') s.next = null;
    if (b.do === 'off') { s.next = { ...s.live, ...mark }; s.live = null; }
    if (b.do === 'clear') { s.live = s.next = s.test = null; }
    if (b.do === 'renew' && fault === 'refused') { s.live = { ...s.live, ...mark }; no('bad-request', 'saml-refused'); } // (undone again, but written)
    if (b.do === 'renew' && fault === 'theirs') { s.live = { ...s.live, at: b.at + 5, by: 'd' }; no('bad-request', 'saml-refused'); } // (and another admin has changed it since)
    if (b.do === 'renew' && !b.saml) { if (!s.live.saml.open) no('bad-request'); s.live = { ...s.live, ...mark, saml: { ...s.live.saml } }; if (fault !== 'open') delete s.live.saml.open; return view(); }
    if (b.do === 'renew') { const was = s.live.saml, d = await details(b.saml, was), same = d.mark === was.mark && d.signIn === was.signIn && !was.open && ['_ent', '_bind'].every(k => was[k] === undefined || d[k] === was[k]); if (same && d.url === was.url) s.live = { ...s.live, saml: { ...was, certs: d.certs } }; if (same) return { ...view(), same: true };
      s.live = { ...s.live, ...mark, saml: { acs: was.acs, entity: was.entity, step: 'made', tests: 0, ...d, host: new URL(d.signIn).host, fresh: true, ...(fault === 'open' ? { open: true } : {}), back: was.back || { ends: was.ends, until: Date.now() + 7 * DAY } } }; s.old = s.old || was; if (s.test) s.test = null; s.recent = false; }
    if (b.do === 'back' && fault === 'slow') { s.live = { ...s.live, ...mark }; throw new ApiError('timeout'); } // (begun, and not done when the answer is lost)
    if (b.do === 'back' && fault === 'open') { s.live = { ...s.live, ...mark, saml: { ...s.live.saml, open: true } }; return view(); }
    if (b.do === 'back') { s.live = { ...s.live, ...mark, saml: { ...s.old } }; delete s.old; }
    return view();
  };
  t._.req = async (name, o = {}) => {
    if (name === 'domains') return { domains: { 'acme.example': { at: 1, by: me, record: { name: 'n', text: 't' }, stands: true, how: 'dns' } } };
    // (…and "company sign-in only" as this admin signed it, paused while the certificate is new)
    if (name === 'policy' && !o.body && s.only) { const at = 1e12, policy = { session: 30, ssoOnly: true }; return { session: 30, policy: { ...policy, at, by: me, sig: await t._.me.sign('policy', { t: t._.tid, policy, at }) }, effective: s.live && s.live.saml.fresh ? { session: 30, ssoOnly: false, paused: 'setup' } : { session: 30, ssoOnly: true } }; }
    if (name !== 'sso') return real(name, o);
    if (!o.body) { return view(); }
    s.posts.push(structuredClone(o.body)); s.ms = o.ms; const f = s.fault.shift(); if (s.hold) await s.hold; if (f && f.code) no(f.code, f.why);
    const r = await does(o.body, f); if (f === 'open') no('bad-request', 'saml-down'); if (f === 'lost') throw new ApiError('timeout'); return r;
  };
  void mid; return true;
}
const I = k => '#org-sso-' + k;
async function screens(browser, lib) {
  let org = null; try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0 } }); await org.hooks({ ent: true, seats: 20 });
    const ada = await B.device(browser, '8'), p = ada.page; await p.setViewportSize({ width: 390, height: 844 }); await B.startTeam(org, ada, 'ada@acme.example');
    const fetched = f => p.evaluate(n => performance.getEntriesByType('resource').some(e => e.name.endsWith('/js/org/' + n)), f);
    await p.evaluate(async () => { await (await import('./js/org/activity.js')).upkeep(O.team); await O.team.admin.settings({ admit: 'strict' }); await O.settle(); const c = window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { c.push(t); } } }); Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      // (the desktop app's way out and back: the page stays, and what comes back is said here)
      window.__trips = []; window.vdexDesktop = { companySignIn: url => new Promise(res => { window.__trips.push({ url, res }); }), cancelCompanySignIn: async () => { window.__trips.at(-1).res({ error: 'cancelled' }); } }; });
    const okta = xml('okta.xml'), adfs = xml('adfs.xml'), meta = { [URLS.ok]: okta, [URLS.two]: adfs, [URLS.page]: '<html><body>Welcome</body></html>' };
    const draw = async (change = null) => { await p.evaluate(server, meta); if (change) await p.evaluate(`(${change})(window.__s)`); await p.evaluate(async () => { if (O.off) { O.off(); await new Promise(q => setTimeout(q, 200)); } const db = O.team._.db; await db.del('meta', 'ssoTyped').catch(() => {}); await O.stub('sso'); }); return is(v => !!v.state); };
    const redraw = () => p.evaluate(async () => { O.off(); await new Promise(q => setTimeout(q, 50)); await O.stub('sso'); });
    const look = () => p.evaluate(() => { const r = document.querySelector('.org-sso'), t = q => (r && r.querySelector(q) ? r.querySelector(q).innerText.trim() : ''); if (!r) return {};
      return { state: t('[data-sso-state]'), live: r.querySelector('[data-sso-saml]') ? r.querySelector('[data-sso-saml]').parentNode.innerText : '', notes: [...r.querySelectorAll('[data-sso-note]')].map(x => x.dataset.ssoNote + ': ' + x.textContent), prov: r.querySelector('details[data-sso=provider]').innerText, tryit: r.querySelector('details[data-sso=try]').innerText, text: r.textContent, open: [...r.querySelectorAll('details[data-sso]')].filter(x => x.open).map(x => x.dataset.sso), said: [...r.querySelectorAll('[data-sso-said]')].map(x => x.textContent).filter(Boolean).join(' '), found: t('[data-sso-found]'), saved: t('[data-sso-saved]'), result: t('.org-sso-result'), at: r.querySelector('.org-sso-result') ? r.querySelector('.org-sso-result').dataset.ssoResult : '', only: t('[data-sso-only]'), focus: document.activeElement.id, busy: r.getAttribute('aria-busy'), wide: document.documentElement.scrollWidth > innerWidth + 1,
        bad: Object.fromEntries([...r.querySelectorAll('[aria-invalid]')].map(i => [i.id.replace('org-sso-saml-', ''), i.getAttribute('aria-describedby').split(' ').map(k => document.getElementById(k).textContent)[0]])), does: [...r.querySelectorAll('button[data-sso-do]')].filter(b => b.offsetParent).map(b => b.dataset.ssoDo) }; });
    const is = async (fn, ms) => { let s = {}; await until(async () => { s = await look(); return !s.busy && fn(s); }, ms); return s; };
    const sheet = () => p.evaluate(() => { const a = document.querySelectorAll('.sheet'), s = a[a.length - 1]; return s ? { title: s.getAttribute('aria-label'), text: s.querySelector('.sheet-body').innerText, buttons: [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()), bad: [...s.querySelectorAll('[aria-invalid]')].map(i => i.id) } : { title: '', text: '', buttons: [], bad: [] }; });
    const inSheet = async (fn, ms) => { let s = {}; await until(async () => { s = await sheet(); return fn(s); }, ms); return s; }, tap = label => p.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
    const srv = fn => p.evaluate(`(${fn})(window.__s)`), posts = () => srv(s => s.posts), kept = () => p.evaluate(async () => (await O.team._.db.get('meta', 'ssoTyped')) || {}), choose = async k => { await p.check(I('p-' + k)); }, how = k => p.check(I('saml-how-' + k));
    const comes = async (r = { sso: 't' }) => { await until(() => p.evaluate(() => window.__trips.length > (window.__seen || 0))); await p.evaluate(v => { window.__seen = window.__trips.length; window.__trips.at(-1).res(v); }, r); };
    const test = async (why = '', email, sel = I('test')) => { await p.click(sel); await until(() => p.evaluate(() => window.__trips.length > (window.__seen || 0))); await p.evaluate(([w, e]) => window.__s.result(w, e), [why, email]); await comes(); return is(v => !!v.result && v.focus === 'org-sso-result'); };
    let r, s;

    /* ---- the choice ---- */
    s = await draw(x => { x.saml = false; });
    ok('SAML is not offered while Vdex has no client for it, and its half of the card is not even fetched', s.state === 'Not set up' && (await p.locator(I('p-auth0')).count()) === 0 && (await p.locator(I('p-okta')).count()) === 1 && !(await fetched('saml-ui.js')), J(s));
    await draw(); ok('…offered, it is the last choice, says for whom it is, and is still not fetched', (await p.evaluate(() => [...document.querySelectorAll('.org-sso [name="org-sso-p"]')].at(-1).closest('label').innerText)).replace(/\s+/g, ' ') === 'Another provider (SAML) OneLogin, JumpCloud, Ping, AD FS and others' && !(await fetched('saml-ui.js')));
    await choose('auth0'); s = await is(v => /Use SAML/.test(v.prov)); await sleep(900);
    ok('chosen: the easier ways first, then who Auth0 is, what it receives and where; and nothing is made before the press', /choose it above instead/.test(s.prov) && /Auth0 by Okta, in the European Union/.test(s.prov) && /receives their email address, name and account identifier/.test(s.prov) && /sub-processor list/.test(s.prov) && (await fetched('saml-ui.js')) && (await posts()).length === 0 && s.focus === 'org-sso-p-auth0', J([s.prov, await posts(), s.focus]));
    await p.click(I('saml')); s = await is(v => /vdex-1/.test(v.prov));
    const acs = 'https://vdex-test.eu.auth0.com/login/callback?connection=vdex-1', ent = 'urn:auth0:vdex-test:vdex-1';
    ok('Use SAML: both addresses, whole, with their other names, and the five things to do there', s.prov.includes(acs) && s.prov.includes(ent) && /ACS URL, Assertion Consumer Service/.test(s.prov) && /Entity ID, Audience/.test(s.prov) && (await p.locator('.org-sso [data-sso=provider] ol > li').count()) === 5 && s.state === 'Not finished yet. Next: the details from your provider.' && s.open.join() === 'provider', J(s));
    await p.click(I('copy-acs')); await p.click(I('copy-entity')); await p.click(I('send')); r = await p.evaluate(() => [window.__copied.splice(0), document.getElementById('org-sso-copy-acs').getAttribute('aria-label'), document.getElementById('org-sso-copy-entity').getAttribute('aria-label')]);
    ok('…copied exactly; the steps for somebody else hold both, all five steps and what to send back', r[0][0] === acs && r[0][1] === ent && r[0][2].includes(acs) && r[0][2].includes(ent) && /5\. If your provider can hide/.test(r[0][2]) && /Send back the metadata link or file\.$/.test(r[0][2]) && r[1] === 'Copy where to send people back' && r[2] === 'Copy who is asking', J(r));
    const inner = async k => { await p.locator('.org-sso summary', { hasText: k }).click(); await sleep(150); return p.evaluate(t => [...document.querySelectorAll('.org-sso summary')].find(x => x.textContent === t).parentNode.innerText, k); };
    r = [await inner('It asks for a certificate from Vdex'), await inner('It asks for a start address')]; ok('Vdex\'s certificate waits for step two, and the start address is Vdex\'s own', /Save your provider’s details first/.test(r[0]) && /https:\/\/vdex\.crowmade\.app/.test(r[1]), J(r));

    /* ---- leaving it ---- */
    const sent0 = (await posts()).length; await choose('okta'); await sleep(1000); s = await look();
    ok('Okta chosen over it, saved or not: nothing is sent, and it is said that the two addresses stop being used', (await posts()).length === sent0 && /This takes the place of the SAML setup you started\. The two addresses you were given stop being used\./.test(s.prov) && !/vdex-1/.test(s.prov), J(s.prov));
    await choose('auth0'); s = await is(v => /vdex-1/.test(v.prov)); await sleep(900); ok('…chosen again, the same addresses are there', s.prov.includes(acs) && (await posts()).length === sent0);
    await choose('okta'); await p.click(I('start')); s = await is(v => /callback\/c/.test(v.prov)); ok('…and with the press Okta takes its place', (await posts()).at(-1).provider === 'okta' && (await srv(x => x.next.provider)) === 'okta', J(await posts()));
    await choose('auth0'); await is(v => /Use SAML/.test(v.prov)); await p.click(I('saml')); s = await is(v => /vdex-3/.test(v.prov)); await p.click(I('saml-forget')); r = await sheet(); await tap('Forget it'); s = await is(v => v.state === 'Not set up');
    ok('Forget this setup asks first, and says the same', r.title === 'Forget this setup?' && /The two addresses you were given stop being used/.test(r.text) && s.state === 'Not set up' && (await posts()).at(-1).do === 'discard', J([r, s.state]));

    /* ---- the details, read here first ---- */
    await choose('auth0'); await is(v => /Use SAML/.test(v.prov)); await p.click(I('saml')); await is(v => /vdex-4/.test(v.prov)); let sent = (await posts()).length;
    await p.click(I('save')); s = await is(v => !!v.bad.url); ok('Save with nothing given says so under the box, which has the focus', /Paste the metadata address/.test(s.bad.url) && s.focus === 'org-sso-saml-url' && (await posts()).length === sent, J(s.bad));
    const link = async u => { await p.fill(I('saml-url'), u); await p.click(I('save')); return is(v => !!v.bad.url || v.open.join() === 'try'); };
    r = [await link('http://login.acme.example/m'), await link(acs)].map(x => x.bad.url); ok('an address that is not https, or that is Vdex\'s own, is refused here: nothing is sent', /must start with https/.test(r[0]) && /Vdex’s own address/.test(r[1]) && (await posts()).length === sent, J(r));
    r = [await link(URLS.page), await link(URLS.gone)].map(x => x.bad.url); ok('one the server finds a web page at, or cannot read, is said under the box too', /That is a web page/.test(r[0]) && /could not read that address\. Check it opens without signing in/.test(r[1]) && (await posts()).length === sent + 2 && (await p.inputValue(I('saml-url'))) === URLS.gone, J(r));
    await p.fill(I('saml-url'), 'https://login.microsoftonline.com/x/federationmetadata.xml'); await redraw(); s = await is(v => /Microsoft Entra\. Choosing it above/.test(v.prov)); ok('Microsoft\'s address: there is a simpler way; and what was typed outlasts the page', /You can also carry on with SAML/.test(s.prov) && /microsoftonline/.test(await p.inputValue(I('saml-url'))), J(s.prov.slice(-500)));

    await how('file'); sent = (await posts()).length; const drop = (k, name, buffer) => p.setInputFiles(I('saml-' + k + '-file'), { name, mimeType: 'text/xml', buffer });
    await drop('paste', 'metadata.xml', file('okta.xml')); s = await is(v => /Found/.test(v.found)); const okHost = new URL((await lib.readMetadata(okta)).signIn).host;
    ok('a metadata file is read on the device: where people sign in, and until when its certificate is good, before anything is sent', s.found.includes(`people sign in at ${okHost}`) && /20\d\d/.test(s.found) && (await posts()).length === sent, J(s.found));
    const key = '-----BEGIN PRIVATE KEY-----\nTOPSECRETKEYTOPSECRETKEY\n-----END PRIVATE KEY-----';
    await p.fill(I('saml-paste'), '<!DOCTYPE x [<!ENTITY a "TOPSECRETDOC">]><x/>'); s = await is(v => !!v.bad.paste); r = [s.bad.paste]; await p.fill(I('saml-paste'), key); s = await is(v => /private key/.test(v.bad.paste || '')); r.push(s.bad.paste, await p.inputValue(I('saml-paste'))); await drop('paste', 'x.pem', Buffer.from(key)); await sleep(300); await p.click(I('save')); await sleep(300); r.push((await look()).bad.paste);
    ok('a DOCTYPE is refused; a private key is said for what it is, and its box is emptied', /could not read that\. Download the metadata again/.test(r[0]) && /That is a private key\. Never share it/.test(r[1]) && r[2] === '' && r[3], J(r));
    await how('boxes'); await p.fill(I('saml-cert'), key); s = await is(v => !!v.bad.cert); r = [s.bad.cert, await p.inputValue(I('saml-cert'))]; await p.fill(I('saml-signIn'), key.replace(/\n/g, ' ')); s = await is(v => !!v.bad.signIn); r.push(s.bad.signIn, await p.inputValue(I('saml-signIn'))); await sleep(600);
    const everything = J([await kept(), await posts()]) + (await p.evaluate(async () => { const out = []; for (const { name } of await indexedDB.databases()) { const db = await new Promise(q => { const o = indexedDB.open(name); o.onsuccess = () => q(o.result); }); for (const st of db.objectStoreNames) out.push(JSON.stringify(await new Promise(q => { const o = db.transaction(st).objectStore(st).getAll(); o.onsuccess = () => q(o.result); }))); db.close(); } return out.join() + JSON.stringify({ ...localStorage }); }));
    ok('…in any of the boxes; it is sent nowhere and kept nowhere, nor is what stood beside a DOCTYPE', /private key/.test(r[0]) && r[1] === '' && /private key/.test(r[2]) && r[3] === '' && (await posts()).length === sent && !/TOPSECRET/.test(everything), J([r, everything.length]));
    await how('file'); await p.fill(I('saml-paste'), xml('app-only.xml')); s = await is(v => !!v.bad.paste); ok('an app\'s own metadata is told apart', /describes an app, not a sign-in/.test(s.bad.paste)); await drop('paste', 'big.xml', Buffer.alloc(600 * 1024, 32)); s = await is(v => /too large/.test(v.bad.paste || '')); ok('…and a file too large to be one', /too large/.test(s.bad.paste));

    /* ---- two certificates, saved, and the slow answer ---- */
    await p.fill(I('saml-paste'), adfs); s = await is(v => /This has 2 certificates/.test(v.prov)); const marks = (await lib.readMetadata(adfs)).certs;
    ok('a file with two certificates offers both, the one that lasts longest first and chosen', (await p.isChecked(I('saml-pick-' + marks[0].mark))) && (await p.locator('.org-sso [name="org-sso-saml-pick"]').count()) === 2, J(s.prov.slice(-600)));
    await p.check(I('saml-pick-' + marks[1].mark)); await sleep(500); r = await kept(); ok('…what is kept on the device is what was read, not the file', r.saml && r.saml.got && r.saml.pick === marks[1].mark && !/RoleDescriptor|EntityDescriptor/.test(JSON.stringify(r)), J(r));
    await p.evaluate(() => { let go; window.__s.hold = new Promise(q => { go = q; }); window.__go = go; }); await p.click(I('save')); r = []; r.push(await until(() => p.evaluate(() => /Saving…/.test(document.querySelector('.org-sso').textContent)))); r.push(await p.getAttribute(I('save'), 'aria-disabled')); r.push(await until(() => p.evaluate(() => /Still working\. This can take up to half a minute\./.test(document.querySelector('.org-sso').textContent)), 7000)); await p.evaluate(() => document.getElementById('org-sso-save').click()); await sleep(150); await p.evaluate(() => { window.__s.hold = null; window.__go(); }); s = await is(v => v.open.join() === 'try');
    const last = (await posts()).at(-1);
    ok('Saving… and, after a while, that it can take half a minute; a second press sends nothing more', r[0] && r[1] === 'true' && r[2] && (await posts()).length === sent + 1, J([r, (await posts()).length - sent]));
    ok('what is sent is the sign-in address, the name and the chosen certificate, and never the file; it may take two minutes', last.do === 'save' && J(Object.keys(last.saml).sort()) === J(['bind', 'cert', 'entity', 'signIn']) && last.saml.cert === marks[1].cert && !('provider' in last) && (await srv(x => x.ms)) === 120e3, J(last));
    ok('saved: where people sign in and until when, and the test is next', s.state === 'Set up, not tested yet' && s.said.includes('Saved. People sign in at ' + new URL(last.saml.signIn).host) && /Now test it\./.test(s.said) && s.focus === 'org-sso-s-try' && /SAML, done/.test(s.prov), J(s));
    ok('…with the day an untested setup goes, and Vdex\'s certificate to download from the sign-in address', /Kept until .* unless you turn it on/.test(await p.evaluate(() => document.querySelector('details[data-sso=provider]').textContent)) && (await p.evaluate(() => [...document.querySelectorAll('.org-sso a')].some(a => a.href === 'https://vdex-test.eu.auth0.com/pem?cert=connection' && /noopener/.test(a.rel)))));

    /* ---- the two tests ---- */
    ok('Test it says that it takes two sign-ins, and why', /Sign in twice yourself\. The second time lets Vdex check that your company gives you the same identifier each time\./.test(s.tryit), J(s.tryit));
    await p.click(I('test')); r = await until(async () => { const v = await look(); return /in your web browser/.test(v.tryit) && v; }); ok('on the way both hosts are named: the one that opens, and the company\'s own', !!r && r.tryit.includes('vdex-test.eu.auth0.com') && r.tryit.includes('which takes you on to ' + new URL(last.saml.signIn).host), J(r && r.tryit)); await p.click(I('trip-stop')); s = await is(v => !!v.result);
    ok('came back with nothing: which address to check, by its name here', /came back before it finished.*check Where to send people back/.test(s.result) && !/redirect address|step 2/.test(s.result), J(s.result)); await p.evaluate(() => { window.__seen = window.__trips.length; });
    s = await test('saml-audience'); ok('a test that failed: the cause as this admin can use it, and what their people would read out to them', /meant for another app\. Copy Who is asking again/.test(s.result) && /answer: audience/.test(s.result), J(s.result));
    s = await test(); ok('the first good one is only half of it', s.at === 'first' && /That worked\./i.test(s.result) && /signed you in as ada@acme\.example\. Now once more\./.test(s.result) && !/It works/i.test(s.result) && s.state === 'Set up, not tested yet' && !s.does.includes('on') && (await p.textContent(I('test'))) === 'Test it again', J(s));
    await redraw(); s = await is(v => /Now once more/.test(v.result)); ok('…also after the page is opened again', /The first of the two sign-ins worked/.test(s.tryit), J(s.tryit));
    s = await test('saml-name'); ok('another identifier the second time: what to set', /different identifier this time/.test(s.result) && /Set Name ID to something that does not change/.test(s.result) && /Sign in twice yourself/.test(s.tryit), J([s.result, s.tryit]));
    s = await test(); ok('…put right there, it begins again with the first of two', s.at === 'first' && /Now once more/.test(s.result), J(s.result));
    s = await test(); ok('both good: it works, with nothing said of a sign-in length the company would send, and it can be turned on', s.at === 'ok' && /It works\./i.test(s.result) && /same identifier both times/.test(s.result) && !/sign-in length/i.test(s.text) && !/vdex_session_days/.test(s.text) && s.does.includes('on') && s.state === 'Tested, not on yet', J(s)); ok('…and it is not asked for again: turning it on is what is left', /Both sign-ins worked\. Nobody else can use these settings until you turn them on\./.test(s.tryit) && !/Sign in twice|once more/.test(s.tryit), J(s.tryit));
    const stays = (await kept()).saml; await p.click(I('on')); s = await is(v => /^On/.test(v.state)); await sleep(600); ok('a file that held two certificates stays at hand until it is on, and no longer', !!stays && !!stays.got && !(await kept()).saml, J([stays, await kept()])); const host = new URL(last.saml.signIn).host;
    ok('on: with whom, that it is SAML, and until when its certificate is good, at the top of the card', s.live.includes(`With ${host} (SAML). Certificate until`) && s.does.includes('saml-new') && !s.does.includes('saml-back'), J(s.live));
    ok('…and that the time counts from each sign-in, as the company does not say when that was', /does not tell Vdex when someone last typed their password/.test(s.text));

    /* ---- each way goes to On; one certificate chosen after saving; Save that outlives its request ---- */
    for (const [k, fill] of [['url', async () => { await p.fill(I('saml-url'), URLS.two); }], ['boxes', async () => { await how('boxes'); await p.fill(I('saml-signIn'), 'https://login.acme.example/saml'); await p.fill(I('saml-cert'), pem('rsa-2028')); await is(v => /2028/.test(v.found)); await p.fill(I('saml-cert'), pem('rsa-2031')); /* (and Save at once) */ }]]) {
      await draw(); await choose('auth0'); await is(v => /Use SAML/.test(v.prov)); await p.click(I('saml')); await is(v => /vdex-1/.test(v.prov)); await fill(); if (k === 'boxes') await srv(x => { x.fault = ['lost']; }); await p.click(I('save')); s = await is(v => v.open.join() === 'try');
      if (k === 'url') { await p.click(I('s-provider')); s = await is(v => /This has 2 certificates/.test(v.prov)); await p.check(I('saml-use-' + marks[1].mark)); await p.click(I('saml-pick')); await until(async () => (await posts()).length === 3); r = (await posts()).at(-1); ok('a link with two certificates: the other is chosen without giving the link again', r.saml.url === URLS.two && r.saml.pick === marks[1].mark && !('cert' in r.saml), J(r)); await is(v => v.state === 'Set up, not tested yet'); // (the part stays open, as the test was next already)
        await p.check(I('saml-use-' + marks[0].mark)); await p.fill(I('saml-url'), URLS.two); await p.click(I('save')); await until(async () => (await posts()).length === 4); r = [(await posts()).at(-1).saml.pick]; await is(v => /^Saved\./.test(v.said)); await p.click(I('save')); await until(async () => (await posts()).length === 5); r.push((await posts()).at(-1).saml.pick); await is(v => /^Saved\./.test(v.said));
        ok('…also with Save and check; and that again with nothing chosen leaves it to the server, which keeps the one it has', J(r) === J([marks[0].mark, null]), J(r)); if (!(await p.isVisible(I('test')))) await p.click(I('s-try')); }
      else ok('a Save whose answer never came, but which was done, is shown as done', s.state === 'Set up, not tested yet' && /^Saved\./.test(s.said) && !/did not answer|time/.test(s.said), J(s));
      await test(); await test(); await p.click(I('on')); s = await is(v => /^On/.test(v.state)); ok(`${k === 'url' ? 'a link' : 'separate boxes'}: saved, tested twice, on`, /^On/.test(s.state), J(s.state));
    }
    ok('…the certificate of the boxes went as its bytes alone', (await posts()).find(x => x.do === 'save').saml.cert === bare('rsa-2031') && !('entity' in (await posts()).find(x => x.do === 'save').saml));

    /* ---- what the server refuses ---- */
    const reasons = [...lib.SAML_WHY, ...lib.SAML_SAVE_WHY], { WHY } = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs'));
    r = await p.evaluate(async ([saves, tests]) => { const U = await import('./js/org/saml-ui.js'); return { none: saves.filter(w => !U.saveWords(w)), odd: U.saveWords('constructor') + U.saveWords('nothing'), general: tests.filter(w => U.testWords(w) === U.testWords('zzz')), saml: saves.concat(tests).filter(w => new RegExp(w + '\\b').test(w.includes('-') ? U.saveWords(w) + U.testWords(w) : '')), told: tests.filter(w => /We have been told/.test(U.testWords(w))) }; }, [reasons, WHY]);
    ok('every reason of a refused save has its words, and every reason of a test but the ones that say nothing exact', r.none.length === 0 && r.odd === '' && r.saml.length === 0 && r.general.every(w => ['provider-error', 'code', 'exchange', 'userinfo', 'state', 'used', 'tenant', 'personal-tenant', 'hd', 'guest'].includes(w)), J(r));
    ok('…and "We have been told" is said only where Vdex tells its owner', J(r.told) === J(['client-refused']), J(r.told));
    await draw(); await choose('auth0'); await is(v => /Use SAML/.test(v.prov)); await p.click(I('saml')); await is(v => /vdex-1/.test(v.prov)); await srv(x => { x.fault = [{ code: 'bad-request', why: 'saml-full' }, { code: 'bad-request', why: 'saml-day' }, 'open']; }); await p.fill(I('saml-url'), URLS.ok); r = [];
    for (let i = 0; i < 3; i++) { const b = (await posts()).length; await p.click(I('save')); await until(async () => (await posts()).length > b); s = await is(v => !!v.said && !/Saving/.test(v.said)); r.push(s.said); }
    ok('no room at Auth0, too many in a day, no answer from it: each in its words, with what was typed still there', /can’t add another SAML team just now\. We have been told/.test(r[0]) && /three new SAML setups today/.test(r[1]) && /Nothing is lost: try again/.test(r[2]) && (await p.inputValue(I('saml-url'))) === URLS.ok, J(r));
    ok('…details that Auth0 does not have yet: said, and Try again sends the same', /Not finished yet: Vdex’s sign-in service does not have your provider’s details/.test(s.prov) && s.does.includes('saml-again') && !s.does.includes('test'), J([s.prov, s.does])); await p.click(I('saml-again')); s = await is(v => v.open.join() === 'try'); ok('…and then it is saved', s.state === 'Set up, not tested yet' && (await posts()).at(-1).saml.url === URLS.ok, J(s));

    /* ---- later: a new certificate ---- */
    const old = marks[1], liveNow = `x => { const D = 86400e3; x.live = { provider: 'auth0', secret: false, saved: true, testedAt: 1, at: Date.now() - D, by: 'd', saml: { acs: ${J(acs)}, entity: ${J(ent)}, step: 'made', signIn: 'https://login.acme.example/saml', host: 'login.acme.example', ends: Date.now() + 400 * D, mark: 'aaaabbbb', certs: [{ mark: 'aaaabbbb', ends: Date.now() + 400 * D }], url: ${J(URLS.ok)}, tests: 0 } }; `, on = more => liveNow + (more || '') + ' }'; void old;
    s = await draw(on()); ok('a live setup says nothing is wrong when nothing is', s.notes.length === 0 && /^On\. People at acme\.example/.test(s.state) && !/In use now: your provider/.test(s.text) && /In use now: login\.acme\.example \(SAML\)/.test(s.text), J(s));
    await p.click(I('saml-new')); r = await sheet(); ok('New certificate: that only one works at a time and what that means, and, before anything is signed, that everyone will need one code', /only one certificate with Vdex at a time/.test(r.text) && /Everyone will be asked for one emailed code the next time/.test(r.text) && r.buttons.includes('Read the link again') && (await posts()).length === 0, J(r));
    await srv(x => { x.meta = { ...x.meta, 'https://login.acme.example/metadata': x.meta['https://login.acme.example/metadata'] }; const L = x; L.live.saml.mark = 'zz'; }); await srv(async x => { const L = await import('./js/org/saml.js'), m = await L.readMetadata(x.meta[x.live.saml.url]); Object.assign(x.live.saml, { mark: m.certs[0].mark, signIn: m.signIn, ends: m.certs[0].ends }); });
    await tap('Read the link again'); r = await inSheet(v => /same as before/.test(v.text)); ok('…the link read again with nothing new there: that', /The certificate is the same as before\. Your provider has not published a new one yet\./.test(r.text), J(r)); await p.keyboard.press('Escape');
    r = await until(() => p.evaluate(q => !document.querySelector('.sheet') && !!document.activeElement && document.activeElement.matches(q), I('saml-new')), 3000); ok('…and with that closed by Escape, the focus is on New certificate again', r === true, await p.evaluate(() => document.activeElement.outerHTML.slice(0, 160)));
    await p.evaluate(async code => { await (await import('./js/lock.js')).setPin(code); }, '246813'); await p.click(I('saml-new')); await srv(x => { x.meta = { ...x.meta, [x.live.saml.url]: x.meta['https://sso.acme.example/two'] }; }); await tap('Read the link again'); await until(async () => (await sheet()).title === 'Your PIN'); const b4 = (await posts()).length; const form = p.locator('.sheet[aria-label="Your PIN"] form'); await form.locator('input').fill('246813'); await form.locator('button[type=submit]').click();
    r = await inSheet(v => /Found a new certificate/.test(v.text)); ok('…with a new one: the PIN first, then until when it is good, how long the old one can come back, and the other certificate of the link', b4 === (await posts()).length - 1 && J((await posts()).at(-1).saml) === J({ url: URLS.ok }) && /can be put back until/.test(r.text) && /This has 2 certificates/.test(r.text) && r.buttons.includes('Test it'), J([r, (await posts()).at(-1)])); await tap('Close');
    await p.evaluate(async () => { await (await import('./js/lock.js')).removePin(); });
    s = await is(v => v.notes.some(x => /^fresh/.test(x))); ok('until somebody gets in with it the card says it is not tested, with Test it and Put the old one back', /New certificate, not tested yet\. Test it\./.test(s.notes.join()) && s.does.includes('saml-test') && s.does.includes('saml-back') && !/Company sign-in only is paused/.test(s.notes.join()), J(s));
    ok('…and so does the Notices card', J(await p.evaluate(async () => (await import('./js/org/sso.js')).rows(O.team).map(l => l.dataset.kind))) === J(['sso-fresh']));
    s = await test('', undefined, I('saml-test')); ok('…tested once, in one trip, that is over', (await posts()).at(-1).live === true && s.at === 'ok' && !s.notes.length, J(s));

    /* ---- what has changed is what the server says ---- */
    const at2 = on(`x.meta = { ...x.meta, [x.live.saml.url]: x.meta['${URLS.two}'] }; Object.assign(x.live.saml, { signIn: ${J(new URL(last.saml.signIn).href)}, mark: '${marks[0].mark}', ends: ${marks[0].ends}, certs: ${JSON.stringify(marks.map(m => ({ mark: m.mark, ends: m.ends })))} });`), radio = m => p.check('#org-sso-new-use-' + m.mark);
    await draw(at2); await p.click(I('saml-new')); await tap('Read the link again'); r = [await inSheet(v => /same as before/.test(v.text))]; await radio(marks[1]); await tap('Use the chosen one'); r.push(await inSheet(v => /is in use now/.test(v.text))); await radio(marks[0]); await tap('Use the chosen one'); r.push(await inSheet(v => /in use now/.test(v.text) && !v.text.includes(r[1].text.slice(0, 40)))); s = await srv(x => [x.live.saml.mark, x.live.saml.fresh]);
    ok('a link with nothing new at it still offers its other certificate; one chosen is not called new, nor, chosen back again, the same as before', /This has 2 certificates\. The chosen one is in use/.test(r[0].text.replace(/\s+/g, ' ')) && !r[0].buttons.includes('Test it') && !/Found a new/.test(r[1].text) && r[1].buttons.includes('Test it') && !/same as before/.test(r[2].text) && r[2].buttons.includes('Test it') && J(s) === J([marks[0].mark, true]), J([r, s])); await tap('Close');
    await draw(on()); await srv(async x => { const L = await import('./js/org/saml.js'), m = await L.readMetadata(x.meta[x.live.saml.url]); Object.assign(x.live.saml, { mark: m.certs[0].mark, signIn: m.signIn, ends: m.certs[0].ends, _ent: m.entity, _bind: m.bind }); }); await redraw(); await p.click(I('saml-new')); await p.check(I('new-how-file')); await p.fill(I('new-paste'), okta.replace(/entityID="[^"]*"/, 'entityID="urn:else"')); await sleep(700); await tap('Use this certificate'); r = await inSheet(v => /as before/.test(v.text));
    ok('the same certificate, but another provider\'s name: that the details are new, and to be tested', /same as before, and these details are in use now/.test(r.text) && !/not published a new one/.test(r.text) && r.buttons.includes('Test it') && (await srv(x => x.live.saml.fresh)) === true, J(r)); await tap('Close');
    s = await draw(on('x.live.saml.url = "https://files.stranger.example/m"; x.live.saml.asks = true;')); await p.click(I('saml-new')); r = await sheet(); ok('a metadata address that is not the company\'s own: which it is, on the card and in the sheet, and that reading it again asks everyone for a code', /Its details are read from files\.stranger\.example/.test(s.live) && /at files\.stranger\.example/.test(r.text) && /Everyone will then be asked for one emailed code/.test(r.text) && !/nobody is asked/.test(r.text), J([s.live, r.text])); await tap('Not now');

    await draw(on('x.live.saml.url = undefined;')); await p.click(I('saml-new')); r = await sheet(); ok('with no link saved there is none to read again', !r.buttons.includes('Read the link again') && r.buttons.includes('Use this certificate'), J(r.buttons));
    await p.check(I('new-how-boxes')); await p.fill(I('new-signIn'), 'https://login.acme.example/saml'); await p.fill(I('new-cert'), key); r = await inSheet(v => v.bad.length > 0); ok('…a private key is refused there as well', r.bad.join() === 'org-sso-new-cert' && (await p.inputValue(I('new-cert'))) === '' && /private key/.test(r.text), J(r));
    await p.fill(I('new-cert'), pem('rsa-2031')); await srv(x => { x.fault = ['refused', 'open']; }); await tap('Use this certificate'); r = await inSheet(v => /could not use those details/.test(v.text)); ok('…one Auth0 will not take: said there, with what was given still in its boxes', /could not use those details/.test(r.text) && (await p.inputValue(I('new-cert'))) !== '', J(r)); await srv(x => { x.posts = []; });
    await tap('Use this certificate'); r = await inSheet(v => /may not be in use yet/.test(v.text)); ok('…pressed again, and Auth0 did not say yes: that it may not be in use', /may not be in use yet/.test(r.text) && r.buttons.includes('Test it') && (await posts()).length === 1 && (await posts())[0].saml.cert === bare('rsa-2031'), J([r.text.slice(-300), await posts()])); await tap('Close');
    s = await is(v => v.notes.some(x => /^open/.test(x))); await p.click(I('saml-again')); s = await is(v => !v.notes.some(x => /^open/.test(x))); r = await posts(); ok('…Try again has the server give Auth0 what it keeps, so it works from any admin\'s device', r.length === 2 && r[1].do === 'renew' && !('saml' in r[1]) && (await srv(x => x.ms)) === 120e3 && /The new certificate is in use now/.test(s.said), J([r, s.said]));
    const acts = (await posts()).map(x => x.act); await srv(x => { x.fault = ['slow']; }); await p.click(I('saml-back')); await tap('Put it back'); await until(async () => !(await sheet()).title); s = await is(v => !!v.said); ok('…a Put back whose answer is lost before it is done is not said to be done', /did not answer/.test(s.said) && !/is back in use/.test(s.said) && s.does.includes('saml-back'), J(s.said));
    await srv(x => { x.fault = ['open']; }); await p.click(I('saml-back')); r = await sheet(); await tap('Put it back'); const none = await inSheet(v => /did not answer/.test(v.text)); ok('…nor one Auth0 did not answer about; and the same press again goes through', /did not answer\. Nothing is lost/.test(none.text), J(none)); await tap('Put it back'); s = await is(v => !v.does.includes('saml-back')); ok('Put the old one back asks first, and nobody needs a code for it', /Nobody is asked for a code because of it/.test(r.text) && (await posts()).at(-1).do === 'back' && s.notes.length === 0 && /The old certificate is back in use/.test(s.said), J([r, s]));
    r = await p.evaluate(async list => { const A = await import('./js/org/activity.js'), t = O.team, x = Object.create(t._); await A.upkeep(t); const entries = list.map((ct, i) => ({ seq: 9 - i, at: 5, ...(ct && ct.ct ? ct : { ct }) })); x.req = async (n, o = {}) => { const g = await O.real(n, o); return n === 'activity' ? { ...g, entries } : g; }; return (await A.page({ ...t, _: x })).rows.map(q => A.line(q)); }, [...acts.slice(-1), (await posts()).at(-1).act]);
    ok('the activity log says who put in a new certificate, and who put the old one back', r.length === 2 && /put in a new sign-in certificate$/.test(r[0]) && /put the old sign-in certificate back$/.test(r[1]), J(r));
    await draw(on()); await p.click(I('saml-new')); await srv(x => { x.live.at += 5; }); await tap('Read the link again'); r = await inSheet(v => /changed since you looked/.test(v.text)); ok('changed by another admin meanwhile: nothing is sent, and it says so', /The settings have changed since you looked/.test(r.text) && (await posts()).length === 0, J([r, await posts()])); await tap('Not now');

    await draw(on()); await p.click(I('saml-new')); await srv(x => { x.meta = { ...x.meta, [x.live.saml.url]: x.meta['https://sso.acme.example/two'] }; x.fault = ['theirs']; }); await tap('Read the link again'); await inSheet(v => /could not use those details/.test(v.text)); await tap('Read the link again'); r = await inSheet(v => /changed since you looked/.test(v.text)); ok('…also when that was while Auth0 was refusing this one\'s', /changed since you looked/.test(r.text) && (await posts()).length === 1, J([r, await posts()])); await tap('Not now');

    /* ---- the other states ---- */
    s = await draw(on('x.live.saml.fresh = true; x.only = true;')); ok('untested, with company sign-in only on: that it is paused, and what happens when it works', /Company sign-in only is paused until it works, so people can use emailed codes\. When it works, people who used an emailed code meanwhile are asked to sign in with the company\./.test(s.notes.join()), J([s.notes, s.only]));
    ok('…and the switch does not say that nothing is set up', s.only === 'On, paused until the new certificate has worked. Everyone can sign in with an email code.', J(s.only));
    s = await test('', undefined, I('saml-test')); ok('…once it has worked, the card knows that the switch is in force again', /^On\. The sign-in settings were last changed by you/.test(s.only) && s.state === 'On, and the only way in for staff', J([s.only, s.state]));
    r = await p.evaluate(async () => { const S = await import('./js/org/saml-ui.js'), D = 86400e3, L = (o, ent = true) => S.rows({ ent, live: { provider: 'auth0', saml: { ends: Date.now() + 99 * D, ...o } } }).map(x => x.kind + ': ' + x.text); return [L({}), L({ ends: Date.now() + 20 * D }), L({ ends: Date.now() - D }), L({ ends: Date.now() + D }, false), L({ ends: Date.now() + D, url: 'x' }, false), L({ open: true, fresh: true }), S.rows({ live: { provider: 'okta' } })]; });
    ok('the Notices card: a certificate that runs out within 30 days, or has; an answer Auth0 owes; and nothing for a setup that is sound', !r[0].length && /^sso-cert: .*runs out on .*Put in the new one when your provider has it/.test(r[1]) && /ran out on .*Sign-in may stop at any time/.test(r[2]) && /only with Enterprise/.test(r[3]) && /Put in the new one/.test(r[4]) && r[5].length === 1 && /^sso-open/.test(r[5]) && !r[6].length, J(r));
    s = await draw(on('x.live.saml.ends = Date.now() + 9 * D; x.live.saml.last = { at: Date.now() - 60e3, why: "saml-certificate" };')); ok('on the card: the certificate runs out soon, and how the last sign-in failed, in the words of a test', /^ends: Your company’s signing certificate runs out on/.test(s.notes[0]) && /^last: Somebody could not sign in at .*The answer was signed with another certificate.*\(answer: certificate\)/.test(s.notes[1]), J(s.notes));
    s = await draw(on('x.live.saml.down = true; x.live.saml.fresh = true; x.live.saml.acs = x.live.saml.entity = null;')); r = await p.evaluate(() => [...document.querySelectorAll('.org-sso button[data-sso-do]')].map(b => b.dataset.ssoDo)); ok('…nothing on the card then says that it is on, offers to try it or to tell the team, or shows addresses it does not have', !/Company sign-in is on\.|Test it, on|step two/.test(s.text) && /Company sign-in is off just now: this is on Vdex’s side\. Try again later\./.test(s.text) && !r.some(k => ['test', 'saml-test', 'only-test', 'tell', 'copy-acs', 'copy-entity'].includes(k)) && !/These two addresses are in the app/.test(s.text) && /cannot show the two addresses just now/.test(s.text), J([r, s.text.slice(-700)])); ok('Vdex\'s own side is down: off just now, with codes for everyone, never "On"', s.state === 'Off just now: this is on Vdex’s side. Everyone can sign in with an email code.', J(s.state));
    s = await draw(on('x.ent = false; x.live.saml.fresh = true; x.live.saml.back = { ends: Date.now() + D, until: Date.now() + 3 * D };')); await p.click(I('saml-new')); r = await sheet(); ok('without Enterprise: the link can be read again and the old certificate put back, and nothing else; the next to sign in tests it', /tested by the next person who signs in/.test(s.notes.join()) && s.does.includes('saml-back') && !s.does.includes('saml-test') && (await p.locator(I('p-okta')).count()) === 0 && r.title === 'Read the link again' && J(r.buttons) === J(['Read the link again', 'Not now']), J([s.does, r])); await tap('Not now');
    s = await draw(on('x.ent = false; x.live.saml.url = undefined;')); ok('…with no link there is nothing to change', !s.does.includes('saml-new') && s.does.includes('remove'), J(s.does));
    s = await draw(on('x.ent = false; x.live.saml.url = undefined; x.live.saml.open = true;')); ok('…but what Auth0 has not confirmed can still be given to it again', s.does.includes('saml-again') && !s.does.includes('saml-new'), J(s.does));

    /* ---- beside it, and away ---- */
    await draw(on()); await p.click(I('saml-new')); await tap('Set it up beside this one'); s = await is(v => /vdex-1/.test(v.prov) && v.open.includes('provider') && v.focus === 'org-sso-s-provider'); ok('moving to another SAML provider: a second setup beside the one in use, with addresses of its own', J((await posts()).map(x => x.do)) === J(['draft']) && (await srv(x => !!x.live && x.next.saml.step === 'details')) && s.focus === 'org-sso-s-provider' && /^On/.test(s.state), J([s.state, s.focus, await posts()]));
    await p.click(I('off')); r = await sheet(); ok('Turn it off says that the setup beside it goes too, addresses and all', /The other SAML setup you started is deleted, and its two addresses stop being used/.test(r.text), J(r)); await tap('Not now');
    await p.fill(I('saml-url'), URLS.two); await p.click(I('save')); await is(v => v.open.join() === 'try'); await test(); await test(); await p.click(I('on')); r = await sheet(); ok('…turned on in its place: everyone does the first sign-in again', r.title === 'Use the new settings?' && /Everyone does the first sign-in again, with an emailed code/.test(r.text), J(r)); await tap('Turn it on'); s = await is(v => v.live.includes('With ')); await until(async () => !(await sheet()).title);
    await p.click(I('remove')); r = await sheet(); ok('Remove says that new addresses come with setting it up again, and that the app there is to be deleted', /Setting SAML up again gives you new addresses\. The app at your provider stops working: delete it there too\./.test(r.text), J(r)); await tap('Remove it'); s = await is(v => v.state === 'Not set up'); ok('…and it is gone', s.state === 'Not set up' && !s.live, J(s));
    s = await draw(x => { x.live = { provider: 'quantum', saved: true, secret: false, at: 1, by: 'd', redirect: 'https://vdex.crowmade.app/org/sso/callback/q' }; }); ok('a provider this Vdex does not know: to update, with Turn it off and Remove still there', /Set up on a newer Vdex\. Update this one to change it\./.test(s.text) && (await p.locator(I('p-okta')).count()) === 0 && s.does.includes('off') && s.does.includes('remove') && !/undefined|, \./.test(s.prov), J(s));

    /* ---- the signature, as the server reads it ---- */
    r = await p.evaluate(async cert => { const x = O.team._, at = Date.now(), K = await import('./js/org/keys.js'), S = await import('./js/org/sso.js'); void S; let sent = null; const fake = x.req; x.req = async (n, o = {}) => { if (n !== 'sso' || !o.body) return fake(n, o); sent = o.body; try { return await O.real(n, o); } catch (e) { sent = { ...o.body, refused: e.code, why: (e.body || {}).why }; throw e; } }; void at; void K; void cert; window.__sent = () => sent; return true; }, bare('rsa-2031'));
    await srv(`x => { x.next = { provider: 'auth0', secret: false, saved: false, at: 1, by: 'd', saml: { acs: ${J(acs)}, entity: ${J(ent)}, step: 'details', tests: 0 } }; x.live = null; }`); await redraw(); await is(v => /vdex-1/.test(v.prov)); await how('boxes'); await p.fill(I('saml-signIn'), 'https://login.acme.example/saml'); await p.fill(I('saml-cert'), pem('rsa-2031')); await p.click(I('save')); r = await until(() => p.evaluate(() => window.__sent() && window.__sent().refused && window.__sent()));
    ok('the real server takes the signature over the details (it has no such setup, which is what it says)', r && r.do === 'save' && !['forbidden', 'clock', 'bad-request'].includes(r.refused), J(r));

    /* ---- to look at ---- */
    const measure = () => p.evaluate(() => { const vis = e => e.offsetParent && getComputedStyle(e).visibility !== 'hidden', root = [...document.querySelectorAll('.sheet, .org-sso')].at(document.querySelector('.sheet') ? -1 : 0), all = [...root.querySelectorAll('*')].filter(vis); return { wide: document.documentElement.scrollWidth > innerWidth + 1 || root.scrollWidth > root.clientWidth + 1, out: all.filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => e.outerHTML.slice(0, 120)), small: [...root.querySelectorAll('button, summary, label.check')].filter(vis).filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.textContent), unnamed: [...root.querySelectorAll('input, textarea')].filter(vis).filter(i => !(i.labels && i.labels.length)).map(i => i.id) }; });
    await p.setViewportSize({ width: 320, height: 640 }); await p.evaluate(() => { document.documentElement.dataset.text = 'xlarge'; });
    await draw(on('x.next = { provider: "auth0", secret: false, saved: true, at: 1, by: "d", saml: { ...structuredClone(x.live.saml), keep: Date.now() + D, certs: [{ mark: "aaaabbbb", ends: Date.now() + D }, { mark: "ccccdddd", ends: Date.now() + D }] } }; x.live.saml.fresh = true; x.live.saml.back = { ends: Date.now() + D, until: Date.now() + D };')); await p.evaluate(() => { document.querySelector('details[data-sso=provider]').open = true; }); r = [];
    for (const k of ['url', 'file', 'boxes']) { await how(k); await sleep(80); r.push(await measure()); } await p.click(I('saml-new')); for (const k of ['url', 'file', 'boxes']) { await p.check(I('new-how-' + k)); await sleep(80); r.push(await measure()); }
    ok('320 px in Extra large: nothing runs off the side, everything to press is 44 px high, every box has its label', r.every(x => !x.wide && !x.out.length && !x.small.length && !x.unnamed.length), J(r));
    const contrast = () => p.evaluate(() => { const root = [...document.querySelectorAll('.org-sso, .sheet')].at(-1);
      const lum = c => { const [q, w, e] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * q + .7152 * w + .0722 * e; }, rgb = s2 => { const m = s2.match(/[\d.]+/g).map(Number); return m.length > 3 && m[3] < 1 ? null : m.slice(0, 3); };
      const bg = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c) return c; } return [255, 255, 255]; }, out = [];
      for (const e of root.querySelectorAll('*')) { if (!e.offsetParent || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || e.disabled || e.matches('.btn.primary') || e.closest('label:has(input:disabled)')) continue; const a = lum(rgb(getComputedStyle(e).color)), b = lum(bg(e)), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); if (k < (root.matches('.sheet') ? 4.35 : 4.5)) out.push([e.textContent.slice(0, 40), Math.round(k * 10) / 10, getComputedStyle(e).color, bg(e).join()]); }
      return out; });
    const scheme = async v => { await p.evaluate(q => { document.documentElement.dataset.scheme = q; }, v); await sleep(900); }; r = [];
    for (const v of ['dark', 'light']) { await scheme(v); r.push(...await contrast()); } await tap('Not now'); await until(async () => !(await sheet()).title); for (const v of ['dark', 'light']) { await scheme(v); r.push(...await contrast()); }
    ok('every word of the card and of the sheet stands out enough in both colours (4.5 to 1; on a sheet, no less than the app\'s own quiet words)', r.length === 0, J(r));
    await p.focus(I('s-provider')); const seen = []; for (let i = 0; i < 40; i++) { await p.keyboard.press('Tab'); seen.push(await p.evaluate(() => document.activeElement.id)); }
    ok('the keyboard reaches the copy buttons, the choice of ways and Save', ['org-sso-copy-acs', 'org-sso-copy-entity', 'org-sso-saml-how-boxes', 'org-sso-save'].every(k => seen.includes(k)), J(seen));
    ok('no page errors', ada.errors.length === 0, J(ada.errors));
  } catch (e) { ok('the screens ran to their end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
}

(async () => {
  const lib = await import(path.join(ROOT, 'js/org/saml.js')), list = cases.map(c => ({ fn: c.fn, opts: c.opts, ...(Buffer.isBuffer(c.given) ? { b64: c.given.toString('base64') } : { given: c.given }) }));
  const here = await runAll(lib, list);
  cases.forEach((c, i) => { const r = here[i], right = typeof c.want === 'string' ? r.why === c.want && !('got' in r) : !!r.got && c.want(r.got); ok(`${c.fn}: ${c.name}`, right && (!c.opts.fast || r.ms < c.opts.fast), J(r)); });
  ok('every reason on the list was met, and no other', J([...new Set(here.map(r => r.why).filter(Boolean))].sort()) === J([...lib.SAML_WHY].sort()), J([...new Set(here.map(r => r.why))]));
  ok('a refusal says its reason and nothing that was given', here.every(r => !r.why || r.text === r.why + 'name,why'), J(here.find(r => r.why && r.text !== r.why + 'name,why')));
  ok('the figures: 7 days to put a certificate back, 14 for an untested setup, 3 new ones a day', J(lib.SAML) === J({ metaBytes: 524288, certBytes: 8192, urlMax: 500, backDays: 7, draftDays: 14, newPerDay: 3, warnDays: [30, 7, 1], forgetMin: 10, forget: true }) && Object.isFrozen(lib.SAML) && Object.isFrozen(lib.SAML_WHY));
  ok('…and a save\'s own reasons are apart from those', lib.SAML_SAVE_WHY.length === 5 && Object.isFrozen(lib.SAML_SAVE_WHY) && !lib.SAML_SAVE_WHY.some(w => lib.SAML_WHY.includes(w)));
  const src = fs.readFileSync(path.join(ROOT, 'js/org/saml.js'), 'utf8');
  ok('it asks nobody and keeps nothing: it takes only two helpers of keys.js', J([...src.matchAll(/^import .*$/gm)].map(m => m[0])) === J(["import { b64u, sha256 } from './keys.js';"]) && !/\bfetch\(|localStorage|indexedDB|DOMParser|import\(['"]/.test(src));
  ok('nothing that runs at start-up loads it', ['js/app.js', 'js/org/boot.js', 'js/org/shell.js', 'js/org/where.js'].every(f => !/^import[^\n]*saml/m.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))));

  const browser = await chromium.launch(); try {
    const page = await (await browser.newContext()).newPage(); await page.goto(URL0 + 'org-privacy.html').catch(() => {});
    await page.route('**/saml-bench.html', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>x</title>' })); await page.goto(URL0 + 'saml-bench.html');
    const asked = []; page.on('request', q => asked.push(new URL(q.url()).pathname));
    const there = await page.evaluate(async ([src, l]) => { const lib = await import('/js/org/saml.js'); return (0, eval)('(' + src + ')')(lib, l); }, [String(runAll), list]);
    const strip = r => J({ ...r, ms: 0 }), odd = cases.filter((c, i) => strip(here[i]) !== strip(there[i]));
    ok(`in a page the ${cases.length} answers are the same as on the server`, there.length === cases.length && odd.length === 0, odd.map(c => c.name).join(' | '));
    ok('…as quickly', cases.every((c, i) => !c.opts.fast || there[i].ms < c.opts.fast), J(cases.map((c, i) => c.opts.fast && [c.name, there[i].ms]).filter(Boolean)));
    ok('…and nothing left the page: a private key or a DOCTYPE least of all', J(asked.sort()) === J(['/js/org/keys.js', '/js/org/proto.js', '/js/org/saml.js']), J(asked));
    await screens(browser, lib);
  } finally { await browser.close(); }
})().catch(e => ok('the spec ran to its end', false, String((e && e.stack) || e)));
