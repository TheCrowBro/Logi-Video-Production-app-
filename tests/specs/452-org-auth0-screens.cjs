// Vdex for Organisations, SAML's setup as an admin meets it (B6, Part D): what js/org/saml.js reads of a provider's
// metadata and certificates, and every reason it refuses with. The same checks run here and in a real page, as the same
// file answers on the server and on the device, and both must say the same.
// Not here yet, as the screens are not built: the form, the card, New certificate, and the member's side.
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

(async () => {
  const lib = await import(path.join(ROOT, 'js/org/saml.js')), list = cases.map(c => ({ fn: c.fn, opts: c.opts, ...(Buffer.isBuffer(c.given) ? { b64: c.given.toString('base64') } : { given: c.given }) }));
  const here = await runAll(lib, list);
  cases.forEach((c, i) => { const r = here[i], right = typeof c.want === 'string' ? r.why === c.want && !('got' in r) : !!r.got && c.want(r.got); ok(`${c.fn}: ${c.name}`, right && (!c.opts.fast || r.ms < c.opts.fast), J(r)); });
  ok('every reason on the list was met, and no other', J([...new Set(here.map(r => r.why).filter(Boolean))].sort()) === J([...lib.SAML_WHY].sort()), J([...new Set(here.map(r => r.why))]));
  ok('a refusal says its reason and nothing that was given', here.every(r => !r.why || r.text === r.why + 'name,why'), J(here.find(r => r.why && r.text !== r.why + 'name,why')));
  ok('the figures: 7 days to put a certificate back, 14 for an untested setup, 3 new ones a day', J(lib.SAML) === J({ metaBytes: 524288, certBytes: 8192, urlMax: 500, backDays: 7, draftDays: 14, newPerDay: 3, warnDays: [30, 7, 1], forgetMin: 10, forget: true }) && Object.isFrozen(lib.SAML) && Object.isFrozen(lib.SAML_WHY));
  ok('…and a save\'s own reasons are apart from those', lib.SAML_SAVE_WHY.length === 5 && Object.isFrozen(lib.SAML_SAVE_WHY) && !lib.SAML_SAVE_WHY.some(w => lib.SAML_WHY.includes(w)));
  { const ui = await import(path.join(ROOT, 'js/org/saml-ui.js')), p = ui.parts({});
    ok('the card\'s SAML half gives the company sign-in card its parts, made with the card\'s own helpers', J(Object.keys(p)) === J(['provider', 'trying', 'rows', 'words', 'steps']) && Array.isArray(p.rows()) && p.words('userinfo', false) === '', J(Object.keys(p))); }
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
  } finally { await browser.close(); }
})().catch(e => ok('the spec ran to its end', false, String((e && e.stack) || e)));
