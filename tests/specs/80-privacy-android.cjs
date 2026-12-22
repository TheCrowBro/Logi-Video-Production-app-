// The privacy policy page, its link from Settings → General → About & Licence, and the Android package's agreement with the site.
// Also Vdex for Organisations' two draft documents, and the map from each of their promises to the design and the code.
const { chromium } = require('playwright');
const { acceptTerms, openSetting, TERMS_VERSION } = require('../helpers.cjs');
const fs = require('fs');
const ROOT = process.env.VDEX_ROOT;
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });

  // The policy page itself
  const r = await page.goto(BASE + 'privacy.html');
  ok('privacy.html is served', !!r && r.status() === 200);
  ok('it is titled as the privacy policy', /privacy/i.test(await page.title()));
  const text = await page.evaluate(() => document.body.innerText);
  ok('it carries a last-updated date', /Last updated \d{1,2} \w+ \d{4}/.test(text));
  for (const s of ['Open-Meteo', 'OpenStreetMap', 'Dropbox', 'Google', 'Microsoft', 'Stripe', 'Resend', 'licence server', 'Camera', 'Microphone', 'Location']) ok(`it covers ${s}`, text.includes(s));
  ok('it fits a phone without sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  ok('its back link returns to the app', (await page.locator('a.back').getAttribute('href')) === './');
  ok('it points to the terms of service', (await page.locator('a[href="terms.html"]').count()) >= 1);

  // The terms of service page
  const rt = await page.goto(BASE + 'terms.html');
  ok('terms.html is served', !!rt && rt.status() === 200);
  ok('it is titled as the terms of service', /terms of service/i.test(await page.title()));
  const terms = await page.evaluate(() => document.body.innerText);
  ok('it carries a last-updated date', /Last updated \d{1,2} \w+ \d{4}/.test(terms));
  for (const [what, re] of [['no warranty', /as is/i], ['limits on liability', /liability/i], ['backups being the user\u2019s job', /backups/i], ['invoices and payments', /Pay buttons/], ['safety-critical use of the tools', /safety/i], ['other services\u2019 own terms', /their own terms/i], ['rights the law keeps', /cannot be changed by agreement|cannot be taken away/i]]) ok(`it covers ${what}`, re.test(terms));
  ok('it fits a phone without sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  ok('the no-warranty and liability sections stand out in their own box, reachable by a link', await page.evaluate(() => { const b = document.getElementById('liability'); return !!b && /merchantability/.test(b.innerText) && /negligence/.test(b.innerText) && getComputedStyle(b).borderTopStyle === 'solid'; }));
  ok('it links the privacy policy and back to the app', (await page.locator('a[href="privacy.html"]').count()) >= 1 && (await page.locator('a.back').getAttribute('href')) === './');

  // The two documents agree with each other and with the app: one date, the version people are asked to agree to,
  // sections that exist wherever one is named, and no company named as the seller that nobody has confirmed.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dated = t => { const m = /Last updated (\d{1,2}) (\w+) (\d{4})/.exec(t); return m ? `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  // The privacy policy is shown to inform and is not agreed to (js/terms.js), so a change to it alone (17 December 2026:
  // the record of licence buyers) moves its date and not the terms' version, which would ask everyone to agree again.
  ok('the terms carry the version everyone is asked to agree to, and the privacy policy is as new as the terms or newer', !!dated(terms) && TERMS_VERSION.startsWith(dated(terms)) && !!dated(text) && dated(text) >= dated(terms), `${dated(terms)} / ${dated(text)} / ${TERMS_VERSION}`);
  const named = (t, top) => [...t.matchAll(/\b[Ss]ections? (\d+)(?:\.\d)?(?:(?: to | and )(\d+)(?:\.\d)?)?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean).map(Number).filter(n => n < 1000 && (n < 1 || n > top)); // 1789.3 is California's Civil Code, not a section of ours
  const sectionsOf = t => [...t.matchAll(/^\s*(\d+)\. \S/gm)].map(m => Number(m[1]));
  ok('every section the terms name exists (1 to 21, in order)', JSON.stringify(sectionsOf(terms)) === JSON.stringify(Array.from({ length: 21 }, (_, i) => i + 1)) && named(terms.replace(/section 1789\.3/g, ''), 21).length === 0, named(terms, 21).join(', '));
  ok('…and every section the privacy policy names (1 to 10)', JSON.stringify(sectionsOf(text)) === JSON.stringify(Array.from({ length: 10 }, (_, i) => i + 1)) && named(text, 10).length === 0, sectionsOf(text).join(', '));
  ok('the policy lists what changed, newest first, starting with its own date', await (async () => { await page.goto(BASE + 'privacy.html'); const first = await page.locator('#changes li').first().innerText(); return dated('Last updated ' + first.split('.')[0]) === dated(text) && (await page.locator('a[href="#changes"]').count()) === 1; })());
  ok('neither document names a seller nobody has confirmed, or gives an address or a phone number of the publisher', !/Link, LLC/.test(terms + text) && /postal address and phone number are available upon request/.test(terms) && /postal address and phone number are available upon request/.test(text) && !/\+?\d[\d ().-]{8,}\d/.test((terms + text).replace(/Complaint Assistance Unit[^\n]*/g, ''))); // the one number in the terms is the state's consumer office, in that sentence
  ok('the policy carries Google\'s Limited Use statement, the rounded weather coordinates and what Open-Meteo keeps', /will adhere to the Google API Services User Data Policy, including the Limited Use requirements/.test(text) && /rounded to two decimal places/.test(text) && /server logs, which can include coordinates, for up to 90 days/.test(text));
  const del = await (await page.goto(BASE + 'delete-account.html')).text();
  ok('the deletion page says what else is held, that erasing comes before uninstalling, and what a computer with the code does', /We also have your order in our Stripe account, our record of your licence on our own computer, and emails you sent us/.test(del) && /Erase all data on this device before you uninstall\. Uninstalling alone can leave them on the device\./.test(del) && /puts itself back at its next weekly check/.test(del) && /within 30 days/.test(del) && !/and Google keep/.test(del));

  // Reachable from the app, and kept offline with it
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(() => window.logiGo('settings'));
  await openSetting(page, 'About & Licence');
  const link = page.locator('details.settings-section:has(> summary:has-text("About")) a[href="privacy.html"]');
  ok('Settings → General → About & Licence links the privacy policy', (await link.count()) === 1 && /Privacy policy/.test(await link.innerText()));
  const [popup] = await Promise.all([ctx.waitForEvent('page'), link.click()]);
  await popup.waitForLoadState();
  ok('the link opens the policy page', /privacy\.html$/.test(popup.url()), popup.url());
  await popup.close();
  const tlink = page.locator('details.settings-section:has(> summary:has-text("About")) a[href="terms.html"]');
  ok('Settings → General → About & Licence links the terms of service', (await tlink.count()) === 1 && /Terms of service/.test(await tlink.innerText()));
  const [tpop] = await Promise.all([ctx.waitForEvent('page'), tlink.click()]);
  await tpop.waitForLoadState();
  ok('the link opens the terms page', /terms\.html$/.test(tpop.url()), tpop.url());
  await tpop.close();
  ok('About says when the terms were accepted on this device', /You agreed to the terms of service on this device on /.test(await page.locator('details.settings-section:has(> summary:has-text("About"))').innerText()));
  await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 });
  const cachedPolicy = await page.evaluate(async () => { const c = await caches.open('logi-dev'); return !!(await c.match(new URL('privacy.html', location.href).href)) && !!(await c.match(new URL('terms.html', location.href).href)); });
  ok('the policy and the terms are part of the offline set', cachedPolicy);

  // ---- Vdex for Organisations: the two draft documents and the promise map ----
  // Every paragraph, list item and table row of org-privacy.html and org-terms.html carries data-p: the ids of the
  // promises it makes about what Vdex, its server or the publisher does, or "-" when it promises nothing of the kind (a
  // definition, the customer's own duties, a legal clause). Each id is in MAP below with the design's section and the
  // code behind it: a file and a pattern that must be there (or must be nowhere), and every number the sentence gives
  // compared with the constant the code uses. A promise with no code behind it fails here. A few promises are the
  // publisher's own undertakings, done by hand: they are in HAND, each with why, and nowhere else.
  const T = 'cloudflare/org/team.mjs', B = 'cloudflare/org/billing.mjs', MB = 'cloudflare/org/mailbox.mjs', ME = 'cloudflare/org/meter.mjs', AL = 'cloudflare/org/alarms.mjs', NO = 'cloudflare/org/notices.mjs', MA = 'cloudflare/org/mail.mjs', AD = 'cloudflare/org/admin.mjs', RO = 'cloudflare/org/router.mjs', SE = 'cloudflare/org/secrets.mjs', WR = 'cloudflare/wrangler.jsonc';
  const P = 'js/org/proto.js', LOGJS = 'js/org/log.js', ENV = 'js/org/envelope.js', ARC = 'js/org/archive.js', BJS = 'js/org/billing.js', MEM = 'js/org/members.js', FU = 'js/org/first-use.js';
  const src = f => fs.readFileSync(ROOT + '/' + f, 'utf8');
  const { LIMITS, BILLING, QUOTA, EMAILS, TB, ENTERPRISE } = await import(ROOT + '/js/org/proto.js');
  const SP = 'cloudflare/org/subprocessors.mjs';   // (B6: the sub-processor list, org-subprocessors.html)
  const { FEED } = await import(ROOT + '/js/org/proto.js');   // (B4c: calendar feeds)
  const { CLINK } = await import(ROOT + '/js/org/proto.js');   // (B5a: client share links)
  const CL = 'cloudflare/org/clinks.mjs', LW = 'cloudflare/org/lockword.mjs';
  const ADDONC = (await import(ROOT + '/js/org/proto.js')).ADDON, KEEPC = (await import(ROOT + '/js/org/proto.js')).KEEP, KM = 'cloudflare/org/keeping.mjs', DG = 'cloudflare/org/digest.mjs', KJS = 'js/org/keeping.js', AM = 'cloudflare/org/activity.mjs', AJ = 'js/org/act.js', SPAN = ds => ds.filter(d => d).map(d => (d % 365 ? d : d / 365)); // (B1, idea 25)
  // A constant of a server file that is not importable in Node: `const NAME = <expr>;` with DAY, HOUR, MIN.
  const constOf = (f, name) => { const m = new RegExp(`const ${name} = ([^;]+);`).exec(src(f)); return m ? Function('DAY', 'HOUR', 'MIN', `return (${m[1].replace(/\/\/.*$/, '')})`)(864e5, 36e5, 6e4) : NaN; };
  const DAYS = ms => ms / 864e5, MiB = 1024 * 1024, GiB = 1024 * MiB;
  const walkDir = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' ? [] : e.isDirectory() ? walkDir(d + '/' + e.name) : /\.(m?js|cjs)$/.test(e.name) ? [d + '/' + e.name] : []));
  const has = (f, re) => ({ f, re }), lacks = (dir, re) => ({ dir, re, lacks: true });
  // Numbers read from the code where they are not a named constant: the sign-in code's digits (from the smallest and
  // largest code sixDigits() can make), how long an address's empty record waits (every alarm the Mailbox sets: two
  // different ones read as NaN, so the page's one number cannot match both), and the newest-N lists the server keeps.
  const DIGITS = (() => { const m = /const sixDigits = \(\) => String\((\d+) \+ \([^%]*% (\d+)\)\)/.exec(src(MB)); if (!m) return NaN; const lo = String(Number(m[1])), hi = String(Number(m[1]) + Number(m[2]) - 1); return lo.length === hi.length ? lo.length : NaN; })();
  const MB_WAIT = (() => { const all = [...src(MB).matchAll(/setAlarm\(Date\.now\(\) \+ (\d+) \* DAY\)/g)].map(m => Number(m[1])); return all.length && all.every(n => n === all[0]) ? all[0] : NaN; })();
  const newest = (f, re) => Number((re.exec(src(f)) || [])[1]);
  // Exactly one use of a name in a file: a promise that rests on something the code does NOT do yet (it fails, and the
  // page is read again, the day the code adds a second use).
  const once = (f, word) => has(f, new RegExp(`^(?![\\s\\S]*${word}[\\s\\S]*${word})[\\s\\S]*${word}`));
  // [pattern in the sentence with one number captured per group, the value(s) the code gives]
  const KEEP = [/and (\d+) days after the admin deletes it/, DAYS(constOf(T, 'KEPT_AFTER_END'))]; // a thing the server keeps for a week after the admin deletes a team (destroy())
  const CH = 'cloudflare/org/check.mjs', WK = 'cloudflare/worker.mjs'; // the weekly licence check (§10.13)
  const MAP = {
    sealed: { sec: '§3.1, §8.3', code: [has(ENV, /encrypt\(\{ name: 'AES-GCM'/), has(P, /dir: 'team',\s+\/\/ dir:<mid>  a member's name and address/), has(P, /team: 'team',\s+\/\/ team:main \(name/)] },
    'sealed-short': { sec: '§3.1', code: [has(ENV, /encrypt\(\{ name: 'AES-GCM'/)] },
    sealing: { sec: '§6.2, §6.4, §8.3', code: [has(ENV, /deriveBits\(\{ name: 'HKDF'[^\n]*, 256\)/), has(ENV, /name: 'AES-GCM'/), has('js/org/keys.js', /ECDSA = \{ name: 'ECDSA', namedCurve: 'P-256' \}/), has(T, /CREATE TABLE IF NOT EXISTS wraps/), has(P, /SIGN = freeze\(\{ log: 'vdex-org log v1\\n', rec: 'vdex-org rec v1\\n', msg: 'vdex-org msg v1\\n'/)] },
    'server-sees': { sec: '§3.3', code: [has(T, /CREATE TABLE IF NOT EXISTS msgs \(room TEXT, seq INTEGER, id TEXT, ver INTEGER, mid TEXT/), has(P, /export const padTo/)] },
    'members-see': { sec: '§3.3 (DOC-8)', code: [has(P, /log: '\/t\/:t\/log',/), has(MEM, /m\.devices\.length/)] },
    'own-vdex': { sec: '§5.1, §5.2', code: [has(P, /idb: 'logi-team',/), has('js/store.js', /export function showSpace\(next\)/)] },
    contact: { sec: '§21.1', code: [] },
    'pages-keys': { sec: '§13.2, §15.11', code: [has(P, /export const scopesFor = \(role, pages, chat = false\) =>/), has(LOGJS, /pages/), has(P, /arch: 'bookings',/), has(P, /gear: \{ into: 'gmoney', fields: \['value', 'price'\], rows: \{ log: \['cost'\] \} \}/), has(P, /gmoney: 'money',/), has('js/org/sync.js', /if \(money\) rec = keepRows\(kind, rec, body\)/), has('js/org/sync.js', /for \(const rid of legacy\) raw\.set\(rid, ''\)/), has('js/org/space.js', /parts\.core = keepRows\(kind, parts\.core, effOf\(x, rid\)\)/), has('js/org/sync.js', /for \(const rid of legacyV\) raw\.set\(rid, ''\)/), has('js/org/sync.js', /else if \(x\.role\(\) === 'admin' && !x\.valsSaid\)/)] },
    sizes: { sec: '§3.3, §3.4 point 8', code: [has(P, /export const padTo = /), has(T, /'INSERT INTO files VALUES \(\?, \?, NULL, \?, \?, \?, NULL, 0, \?\)', fid, b\.room, me\.mid, b\.size,/)], same: [/padded up to a size class[^.]*\. A file's exact size is stored with it\./] },
    'limit-code': { sec: '§3.4 point 1', code: [has('package.json', /"js\/\*\*"/)] },
    'limit-auto': { sec: '§3.4 point 2, §11.3', code: [has(LOGJS, /an admin device is never let in automatically/), has(MA, /A new device joined your team on Vdex/), has(T, /'device'/), has(P, /ADMIT_VIA = freeze\(\['auto', 'admin', 'link', 'recovery'\]\)/), has(P, /ADMISSION = freeze\(\['auto', 'strict'\]\)/)], num: [[/the (\d+)-digit code/, DIGITS]] },
    'limit-fake': { sec: '§3.4 point 2, §6.7', code: [has(P, /pack: '\/t\/:t\/pack\/:mid',/), has(P, /pack: 'VXP1'/), has('js/org/keys.js', /against the log/)] },
    'limit-removed': { sec: '§3.4 point 3, §7.4', code: [has(P, /rotate: 'rotate',/)] },
    'limit-server': { sec: '§3.4 point 6, §7.6', code: [has(P, /pv: 16/), has(ENV, /pv/)] },
    'limit-device': { sec: '§3.2, §5.4', code: [has(MEM, /'Remove'/)] },
    'server-intro': { sec: '§3.3, §10.3', code: [has(SE, /export async function sealText/), has(SE, /HMAC/), has(WR, /"class_name": "Team"/)] },
    't-log': { sec: '§10.4 log', code: [has(T, /CREATE TABLE IF NOT EXISTS log \(n INTEGER PRIMARY KEY, h TEXT, entry TEXT\)/), has(P, /terms: 'terms',/), has(LOGJS, /JOIN_KEYS = \[[^\]]*'terms'/)], num: [KEEP] },
    't-wraps': { sec: '§10.4 wraps, refused', code: [has(T, /CREATE TABLE IF NOT EXISTS wraps \(s TEXT, e INTEGER, did TEXT, by TEXT/), has(T, /CREATE TABLE IF NOT EXISTS refused \(s TEXT, e INTEGER, did TEXT, by TEXT, bymid TEXT, tomid TEXT/)] },
    't-recs': { sec: '§10.4 recs', code: [has(T, /CREATE TABLE IF NOT EXISTS recs \(s TEXT, k TEXT, ver INTEGER, e INTEGER, f INTEGER, size INTEGER, c INTEGER, at INTEGER, ct BLOB/)] },
    't-msgs': { sec: '§10.4 msgs, rooms, roomv, reads', code: [has(T, /CREATE TABLE IF NOT EXISTS msgs/), has(T, /CREATE TABLE IF NOT EXISTS rooms/), has(T, /CREATE TABLE IF NOT EXISTS roomv/), has(T, /CREATE TABLE IF NOT EXISTS reads \(mid TEXT, room TEXT, seq INTEGER/)] },
    't-files': { sec: '§9.6, §10.4 files, §10.7', code: [has(T, /CREATE TABLE IF NOT EXISTS files \(fid TEXT PRIMARY KEY, room TEXT, msg TEXT, mid TEXT, size INTEGER/), has('cloudflare/org/files.mjs', /t\/\$\{tid\}\/f\//)], num: [[/not finished in (\d+) hours/, LIMITS.uploadHours], [/no message within (\d+) days/, DAYS(constOf(T, 'UNNAMED_KEPT'))]] },
    't-devs': { sec: '§10.4 devs', code: [has(T, /CREATE TABLE IF NOT EXISTS devs \(did TEXT PRIMARY KEY, mid TEXT, kind TEXT, seen TEXT, since INTEGER, out INTEGER\)/)], num: [KEEP] },
    't-joins': { sec: '§10.4 joins', code: [has(T, /CREATE TABLE IF NOT EXISTS joins \(did TEXT PRIMARY KEY, mid TEXT, req TEXT, at INTEGER, kind TEXT, mail TEXT\)/), has(T, /DELETE FROM joins WHERE did = \?/)], num: [[/the newest (\d+)\)/, newest(T, /this\.put\('blocked',[^\n]*\.slice\(-(\d+)\)\)/)], KEEP] },
    't-admin': { sec: '§3.3, §10.9', code: [has(T, /this\.put\('admin', await sealText\(this\.env, email\)\)/)], num: [KEEP] },
    't-bundle': { sec: '§6.6, §10.4 kv', code: [has(T, /this\.put\('bundle', b\.bundle\)/), has(T, /return \{ bundle: this\.kv\('bundle'\)/), has(P, /bundle: 'VXB1'/)], num: [KEEP] },
    't-pack': { sec: '§6.7, §10.4 kv', code: [has(T, /tx\.push\(\(\) => this\.put\('pack:' \+ body\.mid/), has(T, /this\.put\('pack:' \+ mid, null\)/)], num: [KEEP] },
    't-notes': { sec: '§10.4 kv, §10.9', code: [has(T, /notes\.push\(\{ kind: 'mail-failed', what: r\.kind, mid: data\.mid \|\| null, at: t \}\)/), has(T, /notes = me\.admin \? this\.kv\('notes'\)/)], num: [[/the newest (\d+)\)/, newest(T, /this\.put\('notes', notes\.slice\(-(\d+)\)\)/)], KEEP] },
    't-made': { sec: '§10.1, §10.4 kv, §12.2', code: [has(T, /this\.put\('made', \{ at: t, place: placeOf\(this\.env\), trial, why \}\)/), has(T, /made\.place === placeOf\(this\.env\)/)], num: [KEEP] },
    't-mailq': { sec: '§10.4 mailq, §10.9', code: [has(T, /CREATE TABLE IF NOT EXISTS mailq \(id TEXT PRIMARY KEY, kind TEXT, to_sealed TEXT/)], num: [[/tried (\d+) times/, EMAILS.tries]] },
    't-counts': { sec: '§10.4 kv, num', code: [has(T, /this\.put\('usage', u\)/), has(T, /this\.put\('daily', d\)/), has(T, /this\.put\('inv:' \+ inv\.mid/), has(T, /CREATE TABLE IF NOT EXISTS num \(kind TEXT PRIMARY KEY, n INTEGER\)/)], num: [KEEP] },
    't-arch': { sec: '§10.4 arch, §14.2', code: [has(T, /CREATE TABLE IF NOT EXISTS arch \(k TEXT PRIMARY KEY, how TEXT, size INTEGER, at INTEGER\)/)] },
    't-bill': { sec: '§10.4 x:bill, §12.5', code: [has(T, /self\.put\('x:' \+ k, v\)/), has(B, /trialEnds/), has(B, /deleteOn/), has(T, /this\.put\('pausedAt', t\)/), has(T, /CREATE TABLE IF NOT EXISTS cancelq \(sub TEXT PRIMARY KEY, why TEXT, money TEXT/), has(B, /INSERT INTO cancelq VALUES/), has('cloudflare/org/admin.mjs', /team\.kv\.put\('notices', /)], num: [KEEP] },
    't-tickets': { sec: '§10.4 tickets, §12.3', code: [has(T, /CREATE TABLE IF NOT EXISTS tickets/), has(T, /DELETE FROM tickets WHERE exp < \?', t - LIMITS\.ticketKeptHours \* HOUR/)], num: [[/\((\d+) days, then (\d+) hours more\)/, [DAYS(constOf(B, 'TICKET_KEPT')), LIMITS.ticketKeptHours]]] },
    't-events': { sec: '§10.4 events', code: [has(AL, /DELETE FROM events WHERE at < \?', t - BILLING\.eventDays \* DAY/)], num: [[/(\d+) days/, BILLING.eventDays]] },
    't-gone': { sec: '§10.11', code: [has(T, /this\.put\('tid', tid\); this\.put\('gone', \{ at: t \}\)/)] },
    'm-code': { sec: '§10.3, §10.5', code: [has(MB, /h: await codeHash\(salt, b\.ah, code\)/), has(MB, /asks\.by\[b\.tag\]/)], num: [[/A code (\d+) minutes/, LIMITS.codeMinutes]] },
    'm-in': { sec: '§10.5', code: [has(MB, /m\.in = \{ tid: b\.tid, mid: b\.mid, role: b\.role, since: t \}/), has(MB, /m\.invitations = \[\.\.\.open, \{ tid: b\.tid, mid: b\.mid, exp: b\.exp \}\]/)], num: [[/up to (\d+) open invitations/, LIMITS.invitationsPerAddress]] },
    'm-sess': { sec: '§10.5', code: [has(MB, /sess\[b\.did\] = \{ sign: b\.sign, kind: b\.kind, at: t/), has(MB, /if \(t - sess\[d\]\.at > LIMITS\.tokenDays \* DAY\) delete sess\[d\]/)], num: [[/(\d+) days after its last renewal/, LIMITS.tokenDays], [/the (\d+) newest/, newest(MB, /\.slice\(0, -(\d+)\)\) delete sess\[d\]/)]] },
    'm-floor': { sec: '§10.5', code: [has(MB, /this\.save\(\{ floor: t \+ 1, \.\.\.\(m && m\.noInvites \? \{ noInvites: true \} : \{\}\) \}\)/), has(MB, /t - m\.floor < \(LIMITS\.tokenDays \+ 1\) \* DAY/)] },
    'm-noinv': { sec: '§10.5 (ruling 12)', code: [has(MB, /if \(b\.purpose === 'join'\) delete m\.noInvites/), has(MB, /mail: !m\.noInvites/)] },
    'm-trial': { sec: '§10.5, §12.2', code: [has(MB, /m\.trial = \{ at: t, tid: b\.tid \}/), has(SE, /return '@' \+ domain/), has(MB, /op_trial_clear/), has(AD, /trial-clear/)] },
    'm-empty': { sec: '§10.5', code: [has(MB, /setAlarm\(Date\.now\(\) \+ \d+ \* DAY\)/), has(MB, /deleteAll\(\)/)], num: [[/about (\w+) days later/, MB_WAIT]] },
    'c-mail': { sec: '§10.6', code: [has(ME, /CREATE TABLE IF NOT EXISTS req \(tag TEXT, day TEXT, codes INTEGER, starts INTEGER/), has(SE, /export async function tagOf\(env, who, salt\)/)], num: [[/^.*?(\d+) days$/, DAYS(864e5 * Number((/keep = dayOf\(t - (\d+) \* DAY\)/.exec(src(ME)) || [])[1]))]] },
    'c-trials': { sec: '§10.6, §12.2', code: [has(ME, /CREATE TABLE IF NOT EXISTS trials \(tid TEXT PRIMARY KEY, tag TEXT, at INTEGER, ends INTEGER\)/)], num: [[/At most (\d+) trials at once/, BILLING.trialsAtOnce], [/Until (\d+) days after/, Number((/DELETE FROM trials WHERE at < \? AND ends < \?', t - (\d+) \* DAY/.exec(src(ME)) || [])[1])]] },
    'c-teams': { sec: '§10.6', code: [has(ME, /CREATE TABLE IF NOT EXISTS teams \(tid TEXT PRIMARY KEY, kind TEXT, txt INTEGER, files INTEGER, day TEXT, reqs INTEGER, codes INTEGER\)/), has(ME, /op_team_gone/)] },
    'c-subs': { sec: '§10.6', code: [has(ME, /CREATE TABLE IF NOT EXISTS subs/), has(ME, /CREATE TABLE IF NOT EXISTS lastweek/), has(AL, /meter\(env, 'sub-drop'/)] },
    'c-owed': { sec: '§10.6, §10.12', code: [has(ME, /CREATE TABLE IF NOT EXISTS owed \(sub TEXT PRIMARY KEY, tid TEXT, why TEXT, amount INTEGER, currency TEXT, paid INTEGER, at INTEGER\)/), has(AD, /owed-done/)] },
    memory: { sec: '§10.6', code: [has(RO, /const open = new Map\(\)/), has(RO, /const buckets = new Map\(\)/)] },
    'members-see-log': { sec: '§3.3 (DOC-8)', code: [has(P, /dir: 'team',/), has(P, /dev: 'team',/)] },
    'members-see-chat': { sec: '§9.1, §9.5, §13.7', code: [has(P, /export const scopeOfRoom = /), has(T, /if \(cur && cur\.mid !== me\.mid && !me\.admin\) refuse\('forbidden'\)/), has('cloudflare/org/shares.mjs', /return mayRoom\(me\.role, me\.scopes, room, me\.sharedRooms\)/), has('js/org/shares.js', /await x\.out\.rekey\('bookings', e\)/)] },
    where: { sec: '§10.1, §24 item 1', code: [has(WR, /"bucket_name": "vdex-org-files", "jurisdiction": "eu"/)] },
    'where-place': { sec: '§10.1, §22.4 B.2, §24 item 1', code: [has(SE, /ns\.jurisdiction\('eu'\)/), has(SE, /=== 'eu' \? PLACES\[0\] : PLACES\[1\]/), has(SE, /export const ready = async env => placeSet\(env\) &&/), has('docs/organisations.md', /\*\*`ORG_PLACE=eu`, before anything else\*\*/), has(T, /console\.error\('org team place/)] },
    'long-team': { sec: '§21.1', code: [has(T, /async destroy\(/)] },
    // B1, idea 25: how long a team keeps things, as its admin chose (cloudflare/org/keeping.mjs, js/org/keeping.js)
    't-keep': { sec: '§14.5, §10.4 kv', code: [has(KM, /this\.put\('keep', \{ chat: s\.chat, files: s\.files, arch: s\.arch, act: /), has(T, /CREATE TABLE IF NOT EXISTS keepnote/), has(KM, /this\.sql\.exec\('DELETE FROM keepnote WHERE k = \?', a\.k\)/), has(T, /\{ floor = this\.fl = it\.floor; this\.put\('floor', floor \|\| null\); \}/)], num: [KEEP] },
    'long-keep': { sec: '§14.5', code: [has(KM, /async keepTick\(t\)/), has(KM, /DELETE FROM msgs WHERE room = \? AND seq = \?/), has(KM, /files \+= this\.forgetFile\(f\.fid\)/), has(T, /due\(await this\.keepTick\(t\)/), has(KJS, /'Keeping'/)], num: [[/chat messages for (\d+), (\d+) or (\d+) days, or (\d+), (\d+) or (\d+) years[^;]*; photos and files sent in chats for (\d+), (\d+) or (\d+) days, or (\d+), (\d+) or (\d+) years[^;]*; and the notes of archived bookings for (\d+), (\d+), (\d+), (\d+) or (\d+) years/, [...SPAN(KEEPC.chatDays), ...SPAN(KEEPC.filesDays), ...SPAN(KEEPC.archDays)]]] },
    keeping: { sec: '§14.5', code: [has(KM, /verifySig\(me\.sign, 'keep'/), has(KM, /const me = this\.count\(this\.admin\(x\)\)/)] },
    'storage-add': { sec: '§12.10', code: [has(P, /store50: 50, store200: 200, store1000: 1000/), has(B, /room \? 'storage-max'/), has(B, /isAddon\(kind\)\) addonMay\(team, kind\)/), has('js/org/storage.js', /'Storage'/)], num: [[/(\d+) GiB for (\d+) US dollars a year, (\d+) GiB for (\d+) US dollars a year, or ([\d,]+) GiB for ([\d,]+) US dollars a year/, Object.keys(ADDONC.sizes).flatMap(k => [ADDONC.sizes[k], ADDONC.prices[k]])], [/at most ([\d,]+) GiB of extra storage/, LIMITS.storageAddGiB]] }, // (B1, idea 24)
    // B1, idea 19: the email summary (cloudflare/org/digest.mjs, js/org/digest.js)
    // A chat for each shoot day (B5b, §15.19): the server keeps which day rooms a share lets its person into, and nothing else of the days.
    't-dayshares': { sec: '§15.19', code: [has('cloudflare/org/unit.mjs', /CREATE TABLE IF NOT EXISTS dayshares \(mid TEXT, id TEXT, room TEXT, PRIMARY KEY \(mid, id, room\)\)/), has('cloudflare/org/unit.mjs', /unitDrop\(mid\) \{ this\.unitTables\(\); this\.sql\.exec\('DELETE FROM dayshares WHERE mid = \?', mid\); \}/), has('cloudflare/org/shares.mjs', /this\.unitPut\(String\(it\.mid\), it\.id, it\.days, it\.gone\)/), has(T, /this\.unitForget\(\); \/\/ its shoot days' shares/), has(P, /export const UNIT = freeze\(\{ rooms: 60,/)] },
    'unit-days': { sec: '§15.19', code: [has('js/org/shape.js', /unitDays: rows\(/), has('js/org/unit-ui.js', /^(?![\s\S]*(fetch\(|XMLHttpRequest|sendBeacon|\.req\())/), has('js/org/shares.js', /daysFor/), has('cloudflare/org/shares.mjs', /if \(dayOfRoom\(room\)\) return this\.inDay\(me, room\);/), has('js/org/archive.js', /daysInto\(plan, b, server, without\.has\(b\.id\)\);/), has('cloudflare/org/team.mjs', /if \(dayRooms\.length && b\.days === undefined\) refuse\('proto'/)] },
    't-shares': { sec: '§13.7', code: [has(T, /CREATE TABLE IF NOT EXISTS shares \(mid TEXT, id TEXT, by TEXT, at INTEGER, size INTEGER, c INTEGER, gone INTEGER, tag TEXT, ct TEXT, sig TEXT/), has('cloudflare/org/shares.mjs', /this\.sql\.exec\('DELETE FROM shares WHERE mid = \?', mid\)/), has(T, /this\.dropShares\(mid\); \}\); \/\/ \(their read marks/), has('js/org/shares.js', /await sealFor\(\{ toDh: devices\[did\]/), has(T, /sig TEXT, room TEXT, PRIMARY KEY \(mid, id\)/), has('js/org/shares.js', /keys\[e\] = b64u\.enc\(await roomKeyOf\(key, room\)\)/)] }, // (B2, idea 4; their bookings' chats: the room and its key)
    't-digest': { sec: '§10.9.1', code: [has(T, /CREATE TABLE IF NOT EXISTS digest \(mid TEXT PRIMARY KEY, how TEXT, to_sealed TEXT, since INTEGER, due INTEGER\)/), has(DG, /await sealText\(this\.env, email\)/), has(DG, /if \(!m \|\| m\.state !== 'member'\) \{ this\.sql\.exec\('DELETE FROM digest WHERE mid = \?', r\.mid\)/), has(DG, /DIGEST_HOW = Object\.freeze\(\{ daily: DAY, weekly: 7 \* DAY \}\)/)] },
    'emails-digest': { sec: '§10.9.1', code: [has(DG, /export function digestMail\(\{ since, msgs, books, files \}, off\)/), has(DG, /if \(!c\.msgs && !c\.books && !c\.files\)/), has(DG, /'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'/), has(DG, /\(await ahOf\(this\.env, email\)\) !== x\.ah\) refuse\('bad-request'\)/), has(DG, /scopes\.includes\('bookings'\)/), has('js/org/digest.js', /'Email summary'/), has(DG, /if \(!digestShare\(this\.env\)\) refuse\('digest-off'\)/), has('js/org/digest.js', /box\.hidden = d \? !d\.open && d\.how === 'off'/)] },
    // B2, idea 9: the admins' activity log (cloudflare/org/activity.mjs, js/org/act.js, js/org/activity.js)
    // A person's calendar feed (B4c, idea 17): opt-in, their own device writes it, readable on the server; the secret kept
    // only as a hash; gone on Off, on leaving or removal, and with the team. Rate cards under Money; numbers a count.
    't-feeds': { sec: '§15.16', code: [has('cloudflare/org/feeds.mjs', /CREATE TABLE IF NOT EXISTS feeds \(mid TEXT PRIMARY KEY, kh TEXT UNIQUE, text TEXT, at INTEGER, day TEXT, n INTEGER, fields TEXT\)/), has('cloudflare/org/feeds.mjs', /if \(b\.do === 'off'\) \{ this\.sql\.exec\('DELETE FROM feeds WHERE mid = \?', me\.mid\)/), has(T, /tx\.push\(\(\) => feedForget\(this, mid\)\);/), has(T, /feedForget\(this\); \/\/ every calendar feed/)] },
    'cal-feed': { sec: '§15.16', code: [has('js/org/feed.js', /export const blankFields = \(\) => Object\.fromEntries\(FEED\.fields\.map\(f => \[f, false\]\)\);/), has('js/org/feed.js', /SUMMARY:' \+ icsText\(fields\.title && e\.title \? e\.title : 'Booked'\)/), has('js/org/feed.js', /if \(sure && !sure\.checked\) throw said/), has('cloudflare/org/feeds.mjs', /utf8\('vdex-org feed v1\\n' \+ k\)/), has('cloudflare/org/feeds.mjs', /'Cache-Control': 'no-store, private'/), has('cloudflare/org/feeds.mjs', /const me = this\.count\(this\.device\(x\)\); this\.feedTable\(\);/), has('cloudflare/org/feeds.mjs', /if \(!m \|\| m\.state !== 'member'\) \{ feedForget\(this, r\.mid\)/), has('cloudflare/org/feeds.mjs', /if \(b\.off\) this\.sql\.exec\('DELETE FROM feeds'\);/), has('cloudflare/org/feeds.mjs', /if \(this\.feedsOff\(\)\) refuse\('feeds-off'\);/), has('cloudflare/org/feeds.mjs', /if \(this\.feedsOff\(\)\) refuse\('not-found'\);/), has('cloudflare/org/feeds.mjs', /if \(this\.feedsLockStop\(\)\) refuse\('not-found', \{ why: 'stopped' \}\);/), has('cloudflare/org/feeds.mjs', /if \(!\(await verifySig\(me\.sign, 'feeds', \{ t: this\.tid, off: b\.off, at: b\.at \}, b\.sig\)\)\) refuse\('forbidden'\);/)], num: [[/at most (\d+) KiB/, FEED.bytes / 1024], [/at most (\d+) times a day/, FEED.putsDay], [/at most (\d+) times an hour/, FEED.getsHour]] },
    'team-budget': { sec: '§15.17', code: [has(P, /tpay: 'money',/), has(P, /'pricelist', 'rcard', 'tpay'\]\);/), has(P, /billing: 'money', /), has(P, /bmoney: 'money', /), has('js/org/space.js', /if \(BUDGET_KINDS\.includes\(kind\) && !budgetReady\(x\)\)/), has('js/org/tbudget.js', /^import \* as TR from '\.\/tax-regions\.js';/m), has('js/org/tax-regions.js', /^(?![\s\S]*(fetch\(|XMLHttpRequest|sendBeacon))/), has('js/org/tbudget.js', /^(?![\s\S]*(fetch\(|XMLHttpRequest|sendBeacon))/), has('js/org/tbudget-ui.js', /^(?![\s\S]*(fetch\(|XMLHttpRequest|sendBeacon))/)] },
    // Team Budget (track tb2): expense claims sealed for the claimant and the Money holders; the gear wish list's prices under
    // Money; the managers' cards worked out on the device, alerts on the device only, no amount in a request.
    claims: { sec: '§15.17', code: [has(P, /claim: 'team', /), has('js/org/claims.js', /if \(m !== mid && !money\) continue;/), has('js/org/claims.js', /box\[did\] = await sealFor\(\{ toDh: dh, bytes: key, aad: boxAad\(x\.tid, id, did\) \}\)/), has('js/org/envelope.js', /a claim is written by its claimant, or by an admin/), has('js/org/claims.js', /A\.ask\(T, \{ what: 'claim', ref: id \}\)/), lacks('js/org', /^\/\/ Vdex for Organisations: expense claims[\s\S]*(from '\.\/api\.js'|fetch\()/)], num: [[/up to (\d+) photos/, TB.photos], [/(\d+) pixels/, TB.photoEdge]] },
    'gear-wishes': { sec: '§15.17', code: [has(P, /gwish: 'gear', /), has(P, /gwmoney: 'money', /), has(P, /gwish: \{ into: 'gwmoney', fields: \['price', 'saved', 'hire'\]/), has('js/org/wishes.js', /A\.ask\(T, \{ what: 'gear-buy', ref: rec\.id \}\)/)] },
    'tb-managers': { sec: '§15.17', code: [has('js/org/tb-cards.js', /want = await capOf\(id, ok\);[\s\S]{0,400}A\.ask\(T, \{ what: 'overbudget', ref: id, want \}\);   \/\/ \(no amount/), has('js/org/tb-cards.js', /'cap:' \+ \(await \(await import\('\.\/keys\.js'\)\)\.hashOf\(\{ ref: String\(id\), upTo: num\(ok\.upTo\), salt: String\(ok\.salt \|\| ''\) \}\)\)/), has('js/org/tb-cards.js', /if \(notice\) for \(const a of out\) notice\(/), has('js/org/tb-cards.js', /if \(!holdsMoney\(T\)\) \{ el\.replaceChildren\(\); return; \}/), lacks('js/org', /^\/\/ Vdex for Organisations: Team Budget's cards[\s\S]*(from '\.\/api\.js'|fetch\()/)] },
    // Client share links (B5a, idea 18): sealed snapshots on the server, the key only in the link's #fragment; caps,
    // passcode tries, revoke, and deleted with the maker, the team, or expiry.
    'client-links': { sec: '§15.18', code: [has('js/org/clink-crypto.js', /export const fragmentOf = /), has('js/org/clinks.js', /\(p !== 'money' \|\| money\)/), has(CL, /if \(!mayShare\(me\.st, me\.mid, b\.money\)\) refuse\('forbidden'\);/), has(CL, /if \(r\.pass\) \{ tries\.dn\+\+; tries\.hn\+\+;/), has(CL, /if \(r\.pass && !\(PH\.test\(String\(b\.kh\)\) && same\(b\.kh, r\.kh\)\)\) refuse\('not-found', \{ miss: true \}\);/), has(CL, /'Referrer-Policy': 'no-referrer'/), has(CL, /'Cache-Control': 'no-store, private'/), has(CL, /UPDATE clinks SET views = views \+ 1 WHERE cid = \?/), has(T, /\{ const was = st; tx\.push\(\(\) => clinkDepart\(this, mid, was\)\); \}/), has(CL, /const servable = \(team, st, r, t\) => r\.exp > t && \(departed\(st, r\.mid\) \|\| mayShare\(st, r\.mid, !!r\.money\)\) && team\.clinkRoomLive\(r\.room\);/), has('client.html', /<meta name="referrer" content="no-referrer">/), has('org-privacy.html', /When its maker leaves the team or is removed, their links are not deleted: they stay open until they run out, but no one can write them again, so they go on showing the booking as it was when their maker left \(including the names and contact details in it\)\. The team's admins can still see and revoke them; until then the maker still has their addresses, and can still open them\. A guest never has a link\./)], num: [[/at most (\d+) days/, CLINK.maxDays], [/(\d+) days unless/, CLINK.days], [/at most (\d+) times an hour/, CLINK.getsHour], [/(\d+) wrong passcodes an hour/, CLINK.triesHour], [/and (\d+) a day, be tried/, CLINK.triesDay]] },
    't-clinks': { sec: '§15.18', code: [has(CL, /CREATE TABLE IF NOT EXISTS clinks \(cid TEXT PRIMARY KEY, mid TEXT, at INTEGER, up INTEGER, exp INTEGER, ph TEXT, pass INTEGER, money INTEGER, parts TEXT, room TEXT, fsizes TEXT, fhave TEXT, size INTEGER, views INTEGER, mk TEXT, ct TEXT, day TEXT, n INTEGER, tries TEXT, kh TEXT\)/), has(CL, /if \(!servable\(this, st, r, t\)\) \{ this\.clinkDrop\(\[r\]\); refuse\('not-found'\); \}/), has(T, /\{ const was = st; tx\.push\(\(\) => clinkDepart\(this, body\.mid, was\)\); \}/), has(T, /clinkForget\(this\); \/\/ every client link/), has(CL, /const servable = [^\n]*&& team\.clinkRoomLive\(r\.room\);/), has(T, /this\.clinkRoomGone\(\[room\]\);/), has(T, /this\.clinkRoomGone\(clinkGone\);/), has(CL, /if \(back\) t\.addUsage\(0, -back\);/), has('org-privacy.html', /a link whose maker has left the team or was removed is kept until one of these too, showing the booking as it was when they left, and no one can write it again/)] },
    'clinks-terms': { sec: '§15.18', code: [has('js/org/clinks-ui.js', /I understand/), has(CL, /refuse\('forbidden'\)/)] },
    // B5d, idea 11: the device lock rule the server keeps (it tells every device; an older Vdex is kept out) and each
    // device's sealed word on its own lock, for the admins (docs/organisations-design.md §15.21)
    't-lock': { sec: '§15.21', code: [has(T, /if \(me\.admin && it\.s === 'team' && it\.lock !== undefined\) \{ const r = lockRule\(it\.lock\); if \(r\) r\.at = lockAt\(this\.lockNow\(\), r, t\); if \(r && !this\.lockNow\(\)\) locked = true; this\.lk = r; this\.put\('lock', r\); \}/), has(T, /lockMin\(\) \{ const r = this\.lockNow\(\); return !r \? 0 : lockFeedsStop\(r\) \? LOCK_FEEDS_READS : LOCK_READS; \}/), has(T, /lockGate\(reads\) \{ const min = this\.lockMin\(\); if \(min && !\(isInt\(reads\) && reads >= min\)\) refuse\('proto', \{ why: 'lock', min \}\); \}/), has('cloudflare/org/index.mjs', /X-Org-Reads/), has(P, /\.\.\.\(v\.feeds === 'stop' \? \{ feeds: 'stop' \} : \{\}\)/)] },
    'device-lock': { sec: '§15.21', code: [has('js/org/devlock-admin.js', /box\[did\] = await sealFor\(\{ toDh: dh, bytes, aad: aad\(x\.tid, x\.me\.did, did\) \}\)/), has('js/org/devlock-admin.js', /if \(mm\.state === 'gone' \|\| !\(m === mine \|\| mm\.role === 'admin'\)\) continue;/), has('js/org/devlock-admin.js', /if \(\(role !== 'admin' && role !== 'member'\) \|\| !x\.ring\.team/), has('js/org/devlock-admin.js', /if \(OUTSIDE\.includes\(role\)\) \{ busy = true; try \{ return await reportOutside\(t\); \}/), has('js/org/devlock-admin.js', /if \(!r\) \{ if \(isObj\(mine\.lock\)\) \{ await t\.my\.lockReport\(null\)/), has('js/org/devlock-admin.js', /not proof against a changed copy of the app/)] },
    // A freelancer's or guest's word on their lock (B5d, as the owner changed it): kept by the server against them, sealed
    // for admins' devices and their own; only theirs written, within caps; gone with the device, the person, the rule, the team.
    't-lockword': { sec: '§15.21', code: [has(LW, /CREATE TABLE IF NOT EXISTS lockword \(did TEXT PRIMARY KEY, mid TEXT, box TEXT, at INTEGER, day TEXT, n INTEGER\)/), has(LW, /if \(!OUTSIDE\.includes\(me\.role\)\) refuse\('forbidden'\);/), has(LW, /if \(!m \|\| m\.state === 'gone' \|\| !\(mid === me\.mid \|\| m\.role === 'admin'\)\) refuse\('bad-request'\);/), has(LW, /me\.admin \? this\.all\('SELECT did, mid, box, at FROM lockword WHERE box IS NOT NULL'\) : OUTSIDE\.includes\(me\.role\) \? this\.all\('SELECT did, mid, box, at FROM lockword WHERE mid = \? AND box IS NOT NULL', me\.mid\) : \[\]/), has(T, /this\.sql\.exec\('UPDATE devs SET out = \? WHERE did = \?', n, did\); lockwordForget\(this, \{ did \}\); \}/), has(T, /tx\.push\(\(\) => lockwordForget\(this, \{ mid: body\.mid \}\)\)/), has(T, /!lockRule\(it\.lock\)\) lockwordForget\(this\);/), has(T, /lockwordForget\(this\); \/\/ every freelancer's and guest's word/), has('js/org/devlock-admin.js', /for \(const \[did, dh\] of to\) box\[did\] = await sealFor/), has('js/org/devlock-admin.js', /await verify\(d\.sign, 'lockword', w, s\.sig\)/), has(LW, /!\(m\.until && m\.until <= t\)\) return true; lockwordForget\(this, \{ did: r\.did \}\)/), has(LW, /this\.addUsage\(text\.length - /), has(LW, /if \(freed\) t\.addUsage\(-freed, 0\)/)], same: [/how many times each of their devices wrote it that day, and which devices it is sealed for/, /signed by the device inside, so that our server cannot make one up/] },
    'rate-cards': { sec: '§15.16', code: [has(P, /rcard: 'money',/), has(P, /'pricelist', 'rcard'(, 'tpay')?\]\);/), has(T, /if \(!me\.scopes\.includes\('money'\)\) refuse\('forbidden'\);/), has(T, /CREATE TABLE IF NOT EXISTS num \(kind TEXT PRIMARY KEY, n INTEGER\)/)] },
    't-act': { sec: '§10.14', code: [has(AM, /CREATE TABLE IF NOT EXISTS act \(seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, size INTEGER, ok TEXT, ct BLOB, ev TEXT, by TEXT, its TEXT\)/), has(T, /this\.actTake\(b\.act, results, me\.did, items\)/), has(AM, /INSERT INTO act \(at, size, ok, ct, ev, by, its\) VALUES/), has(AM, /CREATE TABLE IF NOT EXISTS actkeys \(did TEXT, by TEXT, n INTEGER, kc TEXT, ct TEXT, sig TEXT, at INTEGER/), has(AM, /actBill\(a, b\) \{/), has('cloudflare/org/billing.mjs', /team\.object\.actBill\(before, v\)/), has(T, /this\.actForget\(\); \/\/ the activity log/), has(AM, /if \(!admins\.has\(k\.to\)\) refuse\('forbidden'\)/)], num: [[/never more than the newest ([\d,]+) entries or (\d+) MB/, [LIMITS.activityRows, LIMITS.activityBytes / MiB]]] },
    // What a freelancer made (B4b): the server keeps them to their own records; their rows go when they leave, all of them with the team.
    't-fown': { sec: '§15.15', code: [has('cloudflare/org/fown.mjs', /CREATE TABLE IF NOT EXISTS fown \(k TEXT PRIMARY KEY, mid TEXT\)/), has('cloudflare/org/fown.mjs', /export const FOWN_MAX = 200;/), has(T, /fownForget\(this, mid\); this\.dropShares\(mid\);/), has(T, /'shares'\]\) this\.sql\.exec\('DELETE FROM ' \+ table\); fownForget\(this\);/), has(T, /fownGive\(this, it\.k, it\.own\)/), has(T, /if \(m\.role === 'freelancer' && nm\.role !== 'freelancer'\) tx\.push\(\(\) => fownForget\(this, body\.mid\)\);/), has(T, /fownGive\(this, k, body\.mid\)/), has('js/org/outbox.js', /\? \{ own: body\.id \} : \{\}/)], num: [[/at most (\d+) a freelancer/, 200]] },
    'long-act': { sec: '§10.14, §14.5', code: [has(AM, /actTick\(t\) \{/), has(T, /this\.actTick\(t\)/), has(AM, /actTrim\(\) \{/), has(KJS, /'The activity log \(admins only\)'/)], num: [[/kept for (\d+) year after it was written, unless the admin chooses (\d+) or (\d+) days, or (\d+) or (\d+) years[^;]*; and the server keeps at most the newest ([\d,]+) entries or (\d+) MB/, [KEEPC.actDefault / 365, ...SPAN(KEEPC.actDays.filter(d => d !== KEEPC.actDefault)), LIMITS.activityRows, LIMITS.activityBytes / MiB]]] },
    'act-sealed': { sec: '§10.14, §3.3', code: [has(AJ, /boxSeal\(\{ magic: ACT\.magic, n: key\.n, to: key\.pub/), has(AM, /const me = this\.count\(this\.admin\(x\), 'read'\)/), has('js/org/activity.js', /verify\(dev\.sign, 'act', inner, inner\.sig\)/), has('js/org/activity.js', /async function logRows\(x\)/)] },
    activity: { sec: '§10.14', code: [has(AM, /const me = this\.count\(this\.admin\(x\), 'read'\)/), has('js/org/activity.js', /if \(!team\.can\('admin'\)\) \{ box\.remove\(\); return; \}/)], num: [[/at most (\d+) years/, Math.max(...KEEPC.actDays) / 365]] },
    'long-end': { sec: '§10.11', code: [has(T, /wipe: keepLog \? t \+ KEPT_AFTER_END : t/), has(T, /for \(const table of \['wraps', 'refused', 'recs', 'rooms', 'msgs', 'reads', 'unread', 'files', 'joins', 'mailq', 'tickets', 'events', 'arch', 'num', 'roomv', 'keepnote', 'digest', 'shares'\]\)/)], num: [[/kept (\d+) more days/, DAYS(constOf(T, 'KEPT_AFTER_END'))]] },
    'dpa-end': { sec: '§10.11', code: [has(T, /wipe: keepLog \? t \+ KEPT_AFTER_END : t/), has(AL, /team\.destroy\(\{ keepLog: false \}\)/), has(T, /for \(const table of \['wraps', 'refused', 'recs', 'rooms', 'msgs', 'reads', 'unread', 'files', 'joins', 'mailq', 'tickets', 'events', 'arch', 'num', 'roomv', 'keepnote', 'digest', 'shares'\]\)/)], num: [[/kept (\d+) more days/, DAYS(constOf(T, 'KEPT_AFTER_END'))]] },
    'long-unpaid': { sec: '§12.2, §12.7', code: [has(AL, /team\.destroy\(\{ keepLog: false \}\)/)], num: [[/deleted (\d+) days/, BILLING.readonlyDays], [/each of the last (\d+) days/, BILLING.lastWeekDays], [/deleted after (\d+) days/, BILLING.unpaidDays]] },
    'long-arch': { sec: '§14 (rulings-7, 8)', code: [has(T, /POST \/t\/:t\/archive|op_archive/), has(ARC, /'Archive without them'/), has(ARC, /return now - skips\[id\]\.first >= DAY_MS/), has(T, /this\.sql\.exec\('DELETE FROM msgs WHERE room = \?', room\)/)], num: [[/^(\w+) months/, BILLING.archiveMonths]] },
    'long-uploads': { sec: '§9.6', code: [has(T, /\(done = 0 AND at < \?\) OR \(done = 1 AND msg IS NULL AND at < \?\)/)], num: [[/in (\d+) hours/, LIMITS.uploadHours], [/within (\d+) days/, DAYS(constOf(T, 'UNNAMED_KEPT'))]] },
    'long-events': { sec: '§10.4 events', code: [has(AL, /DELETE FROM events/)], num: [[/(\d+) days/, BILLING.eventDays]] },
    'long-recovery': { sec: '§10.11', code: [lacks('cloudflare', /Bookmark/)] },
    emails: { sec: '§10.9', code: [has(MA, /https:\/\/api\.resend\.com\/emails/), has(MA, /export const SITE = 'https:\/\/vdex\.crowmade\.app'/), has(P, /kinds: \['code', 'invite', 'device', 'trial-ending', 'trial-ended', 'unpaid-ending', 'card-failing', 'readonly', 'last-week', 'over-seats', 'deleted', 'wound-down', 'service-notice', 'breach'\]/), has(MA, /No name, no team name: the server has neither/)] },
    'invite-stop': { sec: '§10.5, §10.9 (ruling 12)', code: [has(MA, /Don't invite this address again/), has(MA, /The invitation runs out on/), has(MB, /mail: !m\.noInvites/), has(MB, /if \(b\.purpose === 'join'\) delete m\.noInvites/)] },
    leave: { sec: '§11.7', code: [has(P, /leave: 'leave',/), has('js/org/idb.js', /indexedDB\.deleteDatabase\(NAME\)/)] },
    removed: { sec: '§11.7', code: [has('js/org/shell.js', /export function removeAsk\(\)/)] },
    download: { sec: '§14.3, §10.8', code: [has(ARC, /'Download everything'/), has(P, /exportAll: '\/t\/:t\/export'/), has(T, /op_chunkGet\(b, x, p\) \{ const me = this\.count\(this\.device\(x\)\)/), has(T, /op_exportAll\(b, x, p\) \{\n\s+const me = this\.count\(this\.device\(x\)\)/)], num: [[/about (\d+) GiB of files a day/, Math.round(LIMITS.requestsDay.readonly * LIMITS.deviceShareOfDay * LIMITS.chunk / GiB)]] },
    'download-any': { sec: '§14.3, §12.7, §10.8', code: [has(ARC, /'Download everything'/), has(BJS, /Download everything/), has(T, /op_chunkGet\(b, x, p\) \{ const me = this\.count\(this\.device\(x\)\)/), has(T, /op_exportAll\(b, x, p\) \{\n\s+const me = this\.count\(this\.device\(x\)\)/)], num: [[/about (\d+) GiB of files a day/, Math.round(LIMITS.requestsDay.readonly * LIMITS.deviceShareOfDay * LIMITS.chunk / GiB)]] },
    forget: { sec: '§10.5', code: [has(MB, /if \(m && m\.in\) return no\('in-team'\)/), has(MB, /this\.save\(\{ floor: t \+ 1, \.\.\.\(m && m\.noInvites \? \{ noInvites: true \} : \{\}\) \}\)/)] },
    'o-cloudflare': { sec: '§10.1', code: [has(WR, /"durable_objects"/), has(WR, /"r2_buckets"/)] },
    'o-resend': { sec: '§10.9', code: [has(MA, /https:\/\/api\.resend\.com\/emails/)] },
    'o-stripe': { sec: '§12.3', code: [has(B, /prefilled_email/), has(B, /client_reference_id/)] },
    'o-drive': { sec: '§14.2', code: [has(ARC, /https:\/\/www\.googleapis\.com\/auth\/drive\.file/)] },
    logs: { sec: '§10.10 (decisions 19 and 23)', code: [has(WR, /"observability": \{ "enabled": true/), has(RO, /never an address|a key, a record or a message/), has(T, /'\/org\/no-invites\?k=' \+/), has(B, /'\/org\/buy\?p=' \+/), has('js/org/live.js', /'\?k=' \+ encodeURIComponent\(k\)/)] },
    // ---- the terms ----
    price: { sec: '§12.1, §12.2', code: [has(P, /baseSeats: 10, basePrice: 1000, seatPrice: 100, currency: 'USD'/)], num: [[/costs ([\d,]+) US dollars/, BILLING.basePrice], [/and (\d+) seats/, BILLING.baseSeats], [/and ([\d,]+) US dollars a year for each extra seat/, BILLING.seatPrice], [/(\d+)-day free trial/, BILLING.trialDays]] },
    'unpaid-short': { sec: '§12.7', code: [has(NO, /'last-week'/)], num: [[/read-only for (\d+) days/, BILLING.readonlyDays]] },
    'end-cancels': { sec: '§12.3, §11.7', code: [has(B, /export async function onEnd\(team\)/), has(B, /talk\(env, 'subscriptions\/' \+ encodeURIComponent\(id\), 'DELETE'\)/), lacks('cloudflare/org', /['"`\/]refunds\b/)] },
    'agree-tick': { sec: '§21.2', code: [has(FU, /'I agree to the '/), has(T, /ORG_TERMS_ACCEPTED\.includes\(entry\.body\.terms\)/), has(T, /ORG_TERMS_ACCEPTED\.includes\(req\.terms\)/)] },
    what: { sec: '§1, §9, decision 7', code: [has(P, /TEAM_TABS = freeze/), has(MB, /no\('other-team'\)/), has(WR, /"class_name": "Team"/)] },
    pages: { sec: '§13, decision 4', code: [has(P, /PAGE_LABEL = freeze\(\{ bookings: 'Bookings', crew: 'Contacts', gear: 'Equipment', venues: 'Venues', money: 'Money', insurance: 'Insurance', tcnotes: 'TC Notes' \}\)/), has(P, /DEFAULT_PAGES = freeze\(\['bookings', 'crew', 'gear', 'venues'\]\)/)] },
    'one-admin': { sec: '§7.3, §11.7', code: [has(LOGJS, /the admin cannot be removed and cannot leave/), has(P, /end: 'end',/)] },
    joining: { sec: '§11', code: [has(MA, /export function codeMail/), has(P, /ADMIT_VIA = freeze\(\['auto', 'admin', 'link', 'recovery'\]\)/), has(P, /ADMISSION = freeze\(\['auto', 'strict'\]\)/)], num: [[/(\d+)-digit code/, DIGITS]] },
    devices: { sec: '§10.8, §10.9 (ruling 16)', code: [has(MB, /limit\('codesPerAddressDay'\)/), has(ME, /limit\('codesPerTrialTeamDay', EMAILS\.codesPerTrialTeamDay\)/), has(ME, /unpaid = !rows\.some\(r => r\.kind === 'paid' \|\| r\.kind === 'late'\)/), has(ME, /limit\('codesUnpaidShare', EMAILS\.codesUnpaidShare\)/), has(ME, /return reply\(\{ ok: false, why: 'share' \}\)/)], num: [[/up to (\d+) devices/, LIMITS.devicesPerMember], [/at most (\d+) sign-in codes a day/, LIMITS.codesPerAddressDay], [/about (\d+) devices in one day/, LIMITS.codesPerAddressDay], [/together get (\d+) codes a day/, EMAILS.codesPerTrialTeamDay]] },
    seats: { sec: '§12.1, §12.4', code: [has(P, /export const seatsOf = /), has(B, /const seatsMax = \(\) => limit\('extraSeatsMax'\)/), once(B, 'extraSeatsMax'), has(B, /Math\.min\(seatsMax\(\), extraSeats\(bill, t\)\)/), has(B, /extraSeats\(load\(team\), clock\(team\)\) >= seatsMax\(\)\) refuse\('bad-request', \{ why: 'seats-max' \}\)/)], num: [[/and (\d+) seats/, BILLING.baseSeats], [/at most (\d+) extra seats/, LIMITS.extraSeatsMax], [/take it past (\d+) is cancelled/, LIMITS.extraSeatsMax]] },
    trial: { sec: '§12.2', code: [has(B, /trialEnds/), has(B, /checkout\.session\.completed/)], num: [[/of (\d+) days/, BILLING.trialDays]] },
    'trial-one': { sec: '§10.5, §12.2', code: [has(SE, /export function trialName\(email\)/), has(SE, /return '@' \+ domain/), has(NO, /'unpaid-ending'/)], num: [[/after (\d+) days/, BILLING.unpaidDays], [/(\d+) days before/, BILLING.unpaidWarnDays]] },
    'trial-end': { sec: '§12.2, §12.7', code: [has(NO, /'trial-ended'/)] },
    'trial-limit': { sec: '§12.2', code: [has(ME, /CREATE TABLE IF NOT EXISTS trials/), has(P, /trialsAtOnce: 10/)] },
    'price-year': { sec: '§12.1', code: [has(P, /basePrice: 1000, seatPrice: 100/)], num: [[/is ([\d,]+) US dollars a year/, BILLING.basePrice], [/and (\d+) seats/, BILLING.baseSeats], [/each extra seat is (\d+) US dollars/, BILLING.seatPrice]] },
    tax: { sec: '§12.6', code: [has('js/tax.js', /export function withTax|export const withTax/), has(B, /withTax/)] },
    'buy-where': { sec: '§12.3, §12.9', code: [has(BJS, /app\(\) === 'desktop' \? SITE : location\.href/), has(B, /ORG_BUY_URL/)] },
    'store-sentence': { sec: '§12.9 (DOC-9)', code: [has(MEM, /export const STORE = 'This team’s subscription is managed by its admin\. It can’t be bought or changed in this app\.'/)], same: [/This team’s subscription is managed by its admin\. It can’t be bought or changed in this app\./] },
    'chrome-play': { sec: '§12.9', code: [has('js/org/where.js', /kept\.play\) return 'play'/)] },
    late: { sec: '§12.5, §12.7 (ruling D)', code: [has(B, /export const lateGrace = \(\) => limit\('lateGraceDays', 30\) \* DAY/), has(NO, /'card-failing'/)], num: [[/for (\d+) days after the last period/, 30]] },
    readonly: { sec: '§12.7 (ruling C9)', code: [has(NO, /undone: \['The payment for your team/), has(P, /'read-only': 402/)] },
    deletion: { sec: '§12.5, §12.7 (ruling C1; rulings-6)', code: [has(B, /t \+ \(BILLING\.lastWeekDays \+ 1\) \* DAY/), has(B, /g\.at >= missing \+ MISSING_DAYS \* DAY && g\.at >= \(cur\.paid/)], num: [[/only after (\d+) days of that/, constOf(B, 'MISSING_DAYS')], [/deleted from the server (\d+) days/, BILLING.readonlyDays], [/never less than (\d+) days away/, BILLING.lastWeekDays + 1], [/In the last (\d+) days/, BILLING.lastWeekDays]] },
    noon: { sec: '§12.5 (ruling C13)', code: [has(B, /export const dayAfter = x => Math\.floor\(x \/ DAY\) \* DAY \+ 36 \* HOUR/)], num: [[/at (\d+):00 UTC/, 12]] },
    'pay-again': { sec: '§12.5, decision 3', code: [has(B, /export const PAYING = \['active', 'trialing', 'past_due'\]/)] },
    maintenance: { sec: '§10.11 (DOC-6, ruling C7)', code: [has(AL, /const add = paused > 0 \? paused \+ DAY : 0/), has('cloudflare/org/index.mjs', /const WHILE_CLOSED = \['authStart', 'authVerify', 'authForget', 'end', 'admin'\]/), has('cloudflare/org/auth.mjs', /if \(modeOf\(env\) === 'closed' && purpose !== 'forget'\) refuse\('closed'\)/), has(MB, /if \(m && m\.in\) return no\('in-team'\)/), has('js/org/account.js', /Teams are stopped for maintenance, and leaving a team is a change, so it waits until they are back\. /), has(T, /if \(\(mode !== 'on' && mode !== 'beta'\) \|\| !\(await ready\(this\.env\)\)\)/), has(T, /if \(frozen\) \{ if \(unsoldAt !== Math\.min\(since, t\)\) this\.put\('unsoldAt', Math\.min\(since, t\)\)/), has(AL, /bill\.trialEnds = on\(bill\.trialEnds\); bill\.deleteOn = on\(bill\.deleteOn\)/), has(AL, /if \(bill\.over\) bill\.over\.readonlyOn = on\(bill\.over\.readonlyOn\)/), has(AL, /if \(bill\.lw\) bill\.lw\.on = on\(bill\.lw\.on\)/), has(B, /const lateEnd = s => \(s\.until && \(s\.paid \|\| 0\) >= s\.until \? Infinity : dayAfter\(\(s\.paid \|\| s\.start \|\| 0\) \+ lateGrace\(\)\)\)/)], num: [[/The (\d+) days a failing payment/, 30]] },
    'device-copies': { sec: '§12.7, §11.7', code: [has(BJS, /This device keeps its copy, read-only/)] },
    'cancel-link': { sec: '§12.5', code: [has(B, /cancelAtEnd: !!s\.cancel_at_period_end/), has(NO, /Payments for Vdex teams are handled by Link/)] },
    'end-team': { sec: '§11.7, §12.3', code: [has(BJS, /Type the team’s name exactly as it is/), has(BJS, /a fresh code \(purpose `forget`\)/), has(B, /export async function onEnd\(team\)/)] },
    'end-team-refused': { sec: '§10.9, §12.3', code: [has(B, /'uncancelled'/), has(NO, /d\.byAdmin \?/)] },
    'pays-nothing': { sec: '§12.3 (rulings-7, 7)', code: [has(B, /second-base/), has(B, /no-ticket/), has(B, /past \? 'seats-max'/)], num: [[/past its (\d+) extra seats/, LIMITS.extraSeatsMax]] },
    'refund-hand': { sec: '§12.3, §10.12', code: [has(AD, /owed-done/), lacks('cloudflare/org', /['"`\/]refunds\b/)] },
    'consumer-cancel': { sec: '§21.2', code: [has(B, /charge\.refunded/)], num: [[/within (\d+) days/, 14]] },
    over: { sec: '§12.8 (decision 10)', code: [has(NO, /'over-seats'/), has(P, /'over-seats': 402/)], num: [[/After (\d+) days' notice/, BILLING.overSeatsNoticeDays]] },
    quota: { sec: '§10.8, §16.1 (decision 13)', code: [has(P, /export const filesQuota/)], num: [[/hold (\d+) GiB of files/, QUOTA.paid.files / GiB], [/plus (\d+) GiB for each extra seat/, QUOTA.paid.filesPerExtraSeat / GiB], [/and (\d+) MiB of other data\. A team/, QUOTA.paid.text / MiB], [/can hold (\d+) MiB of files/, QUOTA.trial.files / MiB], [/and (\d+) MiB of other data\. One/, QUOTA.trial.text / MiB], [/up to (\d+) MiB\./, LIMITS.fileBytes / MiB]] },
    requests: { sec: '§10.8', code: [has(T, /LIMITS\.deviceShareOfDay/), has(T, /DAY_FREE_OPS = \['drop', 'remove', 'lapse', 'uninvite', 'rotate', 'pages', 'end'\]/), has(T, /BILL_FREE_HOOKS = \['billing', 'buyTicket'\]/), has(B, /requestsDay: LIMITS\.requestsDay\[paid \? 'paid' : v\.state === 'readonly' \? 'readonly' : 'trial'\]/)], same: [/For the admin, taking members or devices out, cancelling invitations, changing a member's pages or the keys, deleting the team, and paying are never refused for this\./], num: [[/: ([\d,]+) on its trial and for a team started unpaid, ([\d,]+) paid, and ([\d,]+) once it is read-only/, [LIMITS.requestsDay.trial, LIMITS.requestsDay.paid, LIMITS.requestsDay.readonly]], [/may use a (quarter)/, LIMITS.deviceShareOfDay]] },
    'emails-day': { sec: '§10.9', code: [has(T, /return \{ code: 'mail-cap'/), has(MEM, /the email could not be sent today/)] },
    archive: { sec: '§14 (decision 11; rulings-7, 8)', code: [has(ARC, /drive\.file/), has(T, /CREATE TABLE IF NOT EXISTS arch/), has(ARC, /'Archive without them'/), has(ARC, /return now - skips\[id\]\.first >= DAY_MS/), has(T, /this\.sql\.exec\('DELETE FROM msgs WHERE room = \?', room\)/)], num: [[/^(\w+) months/, BILLING.archiveMonths]] },
    'copies-own': { sec: '§14.2', code: [has(ARC, /https:\/\/www\.googleapis\.com/)] },
    'recovery-key': { sec: '§6.6 (decision 18)', code: [has(FU, /'Type the recovery key back'/), has(FU, /'I have the recovery key'/)] },
    'recovery-lost': { sec: '§3.4 point 7', code: [has(P, /recovery: 'recovery',/)] },
    paused: { sec: '§10.11', code: [has(BJS, /Teams are paused for maintenance\. Your work on this device is safe and will be sent when t/)] },
    'terms-version': { sec: '§21.2', code: [has(P, /terms: 'terms',\s+\/\/ admin: agreed to a newer version/), has(LOGJS, /op === 'terms'/)] },
    'stop-service': { sec: '§21.2', code: [has(AD, /if \(v\.op === 'wind-down'\)/), has(NO, /'wound-down': d =>/), has(AD, /if \(v\.op === 'notice-all'\)/), has(AD, /v\.kind === 'service-notice' \? day \+ DAY \+ DAY \/ 2 >= t \+ 60 \* DAY/), has(NO, /'service-notice': d =>/)], num: [[/at least (\d+) days/, 60]] },
    'contact-terms': { sec: '§21', code: [] },
    'dpa-instructions': { sec: '§21.2 annex', code: [] },
    'dpa-confidential': { sec: '§21.2 annex', code: [] },
    'dpa-security': { sec: '§3, §6, §10.10', code: [has(ENV, /name: 'AES-GCM'/), has(SE, /HMAC/), has(SE, /export async function sealText/), has(RO, /never an address|a key, a record or a message/), has(T, /'\/org\/no-invites\?k=' \+/), has(B, /'\/org\/buy\?p=' \+/), has('js/org/live.js', /'\?k=' \+ encodeURIComponent\(k\)/)] },
    'dpa-breach': { sec: '§21.2 annex, §10.12', code: [has(AD, /if \(v\.op === 'notice-all'\)/), has(AD, /export const NOTICE_ALL = \['service-notice', 'breach'\]/), has(NO, /breach: d =>/)] },
    'dpa-assist': { sec: '§14.3', code: [has(ARC, /'Download everything'/)] },
    'dpa-info': { sec: '§21.2 annex', code: [] },
    'dpa-subs': { sec: '§21.1', code: [has(WR, /"jurisdiction": "eu"/), has(MA, /api\.resend\.com/)] },
    'dpa-subs-change': { sec: '§21.2 annex', code: [], num: [[/at least (\d+) days/, 30]] },
    // B6: Enterprise (§12.11) and the sub-processor list (§21.2, org-subprocessors.html, kept equal to the code's list by spec 471)
    'ent-price': { sec: '§12.11', code: [has(P, /ENTERPRISE = freeze\(\{ kind: 'ent', price: 200, every: 'month', admins: 3 \}\)/), has(B, /refuse\('bad-request', \{ why: 'ent-held' \}\)/)], num: [[/is (\d+) US dollars a month/, ENTERPRISE.price]] },
    'ent-ends': { sec: '§12.11', code: [has(B, /stop\(team, id, 'base-ended'/), has(B, /ent2 \? 'second-ent'/)] },
    'ent-admins': { sec: '§12.11', code: [has(P, /admins: 3/)], num: [[/up to (\d+) admins/, ENTERPRISE.admins]] },
    'ent-sso': { sec: '§12.11', code: [] },
    'ent-scim': { sec: '§12.11', code: [] },
    'dpa-subs-list': { sec: '§21.2', code: [has(SP, /id: 'google-signin'/), has(SP, /id: 'auth0', name: 'Auth0 by Okta'/)] },
    'subs-page': { sec: '§21.2', code: [has(SP, /export const SUBPROCESSORS/)] },
    'o-google-signin': { sec: '§21.2', code: [has(SP, /id: 'google-signin'/)] },
    'o-auth0': { sec: '§21.2', code: [has(SP, /id: 'auth0'/)] },
    'sso-held': { sec: '§12.11', code: [] },
    'subs-cloudflare': { sec: '§21.2', code: [has(SP, /id: 'cloudflare'/), has(WR, /"jurisdiction": "eu"/)] },
    'subs-resend': { sec: '§21.2', code: [has(SP, /id: 'resend'/), has(MA, /https:\/\/api\.resend\.com\/emails/)] },
    'subs-stripe': { sec: '§21.2', code: [has(SP, /id: 'stripe'/), has(B, /https:\/\/api\.stripe\.com\/v1\//)] },
    'subs-google-drive': { sec: '§21.2', code: [has(SP, /id: 'google-drive'/), has(ARC, /https:\/\/www\.googleapis\.com\/auth\/drive\.file/)] },
    'subs-google-signin': { sec: '§21.2', code: [has(SP, /id: 'google-signin', name: 'Google', upcoming: true/)] },
    'subs-auth0': { sec: '§21.2', code: [has(SP, /id: 'auth0', name: 'Auth0 by Okta', upcoming: true/)] },
    'subs-frameio': { sec: '§21.2', code: [lacks('cloudflare/org', /https:\/\/[\w.-]*frame\.io/i)] },
    't-check': { sec: '§10.13', code: [has(CH, /CREATE TABLE IF NOT EXISTS chk_seen \(hour INTEGER, did TEXT, place TEXT/), has(CH, /CREATE TABLE IF NOT EXISTS chk_dev \(did TEXT PRIMARY KEY, it TEXT\)/), has(CH, /request\.cf/), has(CH, /DELETE FROM chk_seen WHERE hour < \?/)], num: [[/the last (\d+) weekly checks/, LIMITS.checkKeptWeeks], [/the findings (\d+) weeks/, LIMITS.checkKeptWeeks], [/a case until we decide it, at most (\d+) days/, constOf(CH, 'CASE_DAYS')]] },
    'c-check': { sec: '§10.13', code: [has(CH, /CREATE TABLE IF NOT EXISTS chk_bans/), has(CH, /CREATE TABLE IF NOT EXISTS chk_teams/), has(CH, /CREATE TABLE IF NOT EXISTS chk_codes/), has(CH, /CREATE TABLE IF NOT EXISTS chk_cases/), has(CH, /metaPut\(m, 'decided', log\.slice\(-100\)\)/), has(CH, /mail: await sealText\(env/)], num: [[/the last (\d+)\)/, 100], [/a case until we decide it, at most (\d+) days/, constOf(CH, 'CASE_DAYS')]] },
    check: { sec: '§10.13', code: [has(CH, /Math\.floor\(rand\(\) \* WEEK\)/), has(CH, /never at anything a member wrote/)], num: [[/on at least (\d+) days of the week/, LIMITS.checkClashDays], [/or on at least (\d+) days when one of the two is a phone/, LIMITS.checkClashDaysWeak], [/(\d+) or more new devices/, LIMITS.checkNewDevices], [/(\d+) or more computers coming onto the code/, LIMITS.checkCodeNew], [/at least (\d+)% of its seats/, Math.round(LIMITS.checkCodeShare * 100)], [/or (\d+) copies of one installation/, LIMITS.checkCodeCopies]] },
    // A ban is decided by a person (the owner's `decide` with Ban), never by the check alone (GDPR Art. 22): the weekly
    // run opens a case and bans nothing; a case left undecided closes as dismissed.
    'check-contest': { sec: '§10.13', code: [has(CH, /reply to \$\{CONTACT\}/), has(CH, /f\.kind !== 'paid'/), has(MEM, /reply to support@crowmade\.app/), has(WK, /error: 'banned', contact: CONTACT/), has(CH, /Nothing is banned here\./), has(CH, /const banning = b\.ban === true/), has(CH, /caseClose\(m, k, 'lapsed', t\)/), has(CH, /'check-closed'/), has(AD, /v\.op === 'decide'/)], num: [[/still found at the next (\d+) weekly checks/, LIMITS.checkWeeks - 1], [/not decided within (\d+) days/, constOf(CH, 'CASE_DAYS')]] },
    'long-check': { sec: '§10.13', code: [has(CH, /limit\('checkKeptWeeks'\) \* WEEK/), has(CH, /t - caseDays\(\) \* DAY/)], num: [[/its findings, (\d+) weeks/, LIMITS.checkKeptWeeks], [/closes with nothing done after (\d+) days/, constOf(CH, 'CASE_DAYS')]] },
    'check-emails': { sec: '§10.13', code: [has(CH, /'check-warning'/), has(CH, /'code-warning'/), has(CH, /'check-closed'/), has(CH, /ORG_CHECK_EMAIL/), has(CH, /Open cases, waiting for your Ban or Dismiss/)] },
    'check-terms': { sec: '§10.13', code: [has(CH, /streak >= limit\('checkWeeks'\) && !r\.banned && !open/), has(CH, /runs\[mid\] >= limit\('checkWeeks'\) && !cases\[mid\]/), has(CH, /Nothing is banned here\./)], num: [[/still found at the next (\d+) weekly checks/, LIMITS.checkWeeks - 1], [/not decided within (\d+) days/, constOf(CH, 'CASE_DAYS')]] },
    'check-dpa': { sec: '§10.13', code: [has(CH, /never at anything a member wrote/)] },
    // Check-out, labels and the scan (B3a, ideas 1 and 16): in the item's sealed record, signed entry by entry; a label's
    // QR holds a random code only; the camera only on a tap, read on the device.
    'gear-checkout': { sec: '§15.9', code: [has('js/org/checkout.js', /g\.outLog = \[\.\.\.historyOf\(g\), e\]\.slice\(-HISTORY\)/), has('js/org/space.js', /sig: await x\.me\.sign\('gout'/), has('js/org/space.js', /async gearCheck\(gid, e\)/), has('js/org/shares.js', /if \(held\.length\) out\.held = held;/)], num: [[/the newest (\d+) entries/, Number((/export const HISTORY = (\d+);/.exec(src('js/org/checkout.js')) || [])[1])]] },
    'gear-labels': { sec: '§15.9', code: [has('js/org/labels.js', /export const qrText = code => QR_PREFIX \+ code;/), has('js/org/checkout.js', /crypto\.getRandomValues\(new Uint8Array\(CODE_LEN\)\)/)] },
    'gear-camera': { sec: '§15.9', code: [has('js/org/scan.js', /'data-scan-camera': '', onclick: async/), has('js/org/scan.js', /onClose: \(\) => \{ closed = true; opening\+\+; stopCam\(\); \}/), has('js/org/scan.js', /if \(closed \|\| mine !== opening\) c\.stop\(\)/), lacks('js/org', /getUserMedia[^\n]*(fetch|req\(|upload)/)] },
    // The reports (B3c, ideas 22 and 6): worked out on the device; a link and a price in the item's or kit's own record;
    // figures only with Money.
    'asset-report': { sec: '§15.12', code: [has('js/org/asset-report.js', /money: T\.can\('money'\)/), has('js/org/asset-report.js', /if \(money\) \{ row\.price = amount\(g\.price\)/), has('js/org/asset-report.js', /store\.upsert\(list, next\)/), has('js/org/asset-report.js', /export function setPrice\(T, id, typed\) \{\n  if \(!may\(T\) \|\| !T\.can\('money'\)\) return false;/), has('js/org/proto.js', /\n\s*gear: \{ into: 'gmoney', fields: \['value', 'price'\], rows: \{ log: \['cost'\] \} \}/) /* an item's value and price are in its money part (an owner's decision), with a log entry's cost (B3b): the notice says only Money holders read them */, has('js/org/shape.js', /gmoney: kind\(\{ value: num, price: num,/), has('js/org/sync.js', /x\.vals = !!\(eff\('team:main'\) \|\| \{\}\)\.gearVals;/), has('js/org/space.js', /if \(into === 'gmoney' && !x\.vals && !\(money && valuesReady\(x\)\)\) \{/), has('js/org/archive.js', /!\(recs\.get\('team:main'\) \|\| \{\}\)\.gearVals/), has('js/org/use-report.js', /gear: T\.can\('gear'\), crew/), lacks('js/org', /^\/\/ Vdex for Organisations: (the insurance and asset report|how things are used)[\s\S]*(from '\.\/api\.js'|fetch\()/)] },
    // Projects (B4a, idea 5): a sealed record of the Bookings key; money only with Money; a share names its project only.
    projects: { sec: '§15.14', code: [has(P, /project: 'bookings', \/\/ project:<id>/), has('js/org/projects.js', /const mayMoney = T => !!T && T\.can\('money'\);/), has('js/org/shares.js', /out\.project = \{ id: booking\.projectId, name: p\.name\.slice\(0, 80\), colour:/)] },
    // Templates (B4a, idea 13): a sealed record of the Bookings key; names only when ticked; money in its own part, Money key.
    templates: { sec: '§15.14', code: [has(P, /ttpl: 'bookings', +\/\/ ttpl:<id>/), has(P, /ttpl: \{ into: 'tmoney', fields: \['quote', 'budget'\]/), has('js/org/templates.js', /if \(people\) \{ if \(Array\.isArray\(b\.crew\)\) t\.crew = \[\.\.\.b\.crew\];/), has('js/org/templates.js', /const withMoney = !!money && T\.can\('money'\);/), has('js/org/templates.js', /export const mayChange = \(T, t\) => mayUse\(T\) && !!t && \(T\.can\('admin'\) \|\| t\.by === T\.me\.mid\);/)] },
    // A person's days (B4b, idea 2): busy or free under the team's key; kind and note boxed for them and the admins; 60 days kept.
    availability: { sec: '§15.15', code: [has(P, /avail: 'team', /), has(P, /keepDays: 60,/), has('js/org/avail.js', /box\[did\] = await sealFor\(\{ toDh: dh, bytes: plain, aad: aad\(x\.tid, mid, did\) \}\)/), has(ENV, /parts\.kind === 'avail' && parts\.id !== w\.mid && w\.role !== 'admin'\) no\('writer'/), has(P, /role === 'guest' \? cleanPages\(pages\)\.filter\(p => p !== MONEY\)/)], num: [[/more than (\d+) days past/, 60]] },
    // Approvals (B4b, idea 3): a request under the team's key, signed steps, no title or money in it; notices on the device only.
    approvals: { sec: '§15.15', code: [has(P, /appr: 'team', /), has(P, /appr: 'vdex-org appr v1\\n'/), has('js/org/approvals.js', /const a = await ask\(T, \{ what: 'confirm', ref: id, want: to, from: from \|\| 'Enquiry' \}\);/), has('js/org/approvals.js', /T\._\.sync\.notice\(\{ id: 'appr:' \+ a\.id, kind: 'approval'/), lacks('js/org', /^\/\/ Vdex for Organisations: approvals[\s\S]*(from '\.\/api\.js'|fetch\()/), has('cloudflare/org/team.mjs', /refuse\('proto', \{ why: 'floor', min: floor \}\)/), has('js/org/outbox.js', /reads: BUDGET_READS, /)] },
  };
  // The publisher's own undertakings: done by hand, with no code to hold them to it. Listed, so none is added unseen.
  const HAND = {
    contact: 'the publisher answers support@crowmade.app and passes requests about a team\'s content to its organisation',
    logs: 'Cloudflare\'s own retention of Workers logs (7 days on Workers Paid): to check in the dashboard',
    'long-recovery': 'Cloudflare\'s own recovery copies of Durable Object storage (30 days): Cloudflare\'s, not ours',
    'refund-hand': 'refunds are made by the owner in Stripe, from the owed list',
    'consumer-cancel': 'a consumer\'s 14 days: refunded by the owner, by hand',
    'stop-service': '60 days\' notice (the owner sends notice-all service-notice in time) and a refund if the service stops',
    'contact-terms': 'notices to the admin',
    'dpa-instructions': 'processing only on the customer\'s instructions', 'dpa-confidential': 'confidentiality of anyone who works on it',
    'dpa-breach': 'breach notice by email without undue delay: the owner sends notice-all breach (fixed words, the day found); what is known beyond them is told by hand', 'dpa-info': 'information to show compliance',
    'dpa-assist': 'help with people\'s requests (Download everything is the code part)', 'dpa-subs-change': '30 days\' notice of a new sub-processor',
    'ent-sso': 'company sign-in and provisioning come with Enterprise\'s later parts; until they are built no route offers them', 'ent-scim': 'a removal from the provider takes effect when it arrives (Enterprise\'s provisioning, a later part)',
    'sso-held': 'what the server keeps for company sign-in and provisioning (Enterprise\'s later parts; its tables get their rows in section 3 when they are written)',
    tax: 'no VAT number under Managed Payments: Stripe\'s, to confirm in writing (§24 item 3)',
    'where-place': 'the team server is on only with ORG_PLACE exactly eu (secrets.mjs ready(), placeSet): the owner sets it before teams open (docs/organisations.md, B.2); unset or anything else keeps organisations off, and Cloudflare\'s own placement of the EU objects is checked live (checklist point 8)',
    seats: 'a seat purchase that would take a team past the 200 it counts is cancelled by the server and put on the owed list; the owner refunds it by hand',
  };
  const docs = {};
  for (const f of ['org-privacy.html', 'org-terms.html', 'org-subprocessors.html']) {
    const resp = await page.goto(BASE + f);
    docs[f] = await page.evaluate(() => ({
      title: document.title, text: document.body.innerText,
      robots: (document.querySelector('meta[name="robots"]') || {}).content, csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
      bare: [...document.querySelectorAll('main p, main li, main tbody tr, main blockquote')].filter(e => !e.closest('[data-p]')).map(e => e.innerText.slice(0, 60)),
      marked: [...document.querySelectorAll('main [data-p]')].map(e => ({ ids: e.dataset.p.split(/\s+/).filter(x => x && x !== '-'), text: e.innerText.replace(/\s+/g, ' ').trim() })),
      wide: document.documentElement.scrollWidth <= window.innerWidth,
      links: [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')),
    }));
    docs[f].status = resp && resp.status();
  }
  const priv = docs['org-privacy.html'], oterms = docs['org-terms.html'], osubs = docs['org-subprocessors.html'];
  for (const [f, d] of Object.entries(docs)) {
    ok(`${f} is served, titled as a draft, marked "Draft: not in force", noindex, with its own security policy, and fits a phone`, d.status === 200 && /draft/i.test(d.title) && /Draft: not in force\./.test(d.text) && d.robots === 'noindex' && d.csp && d.wide, JSON.stringify({ s: d.status, t: d.title, r: d.robots }));
    ok(`${f}: every paragraph, list item and table row says which promises it makes (data-p)`, d.bare.length === 0, d.bare.join(' | '));
    ok(`${f}: no street address, no phone number, no personal email address: only support@crowmade.app, and the postal address on request`, !/\+?\d[\d ().-]{8,}\d/.test(d.text) && (d.text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []).every(a => a === 'support@crowmade.app') && /postal address, it is available on request from that address/.test(d.text) && !/Laurence|Simmonds|TheCrowBro/.test(d.text), JSON.stringify([d.text.match(/\+?\d[\d ().-]{8,}\d/g), d.text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g)]));
  }
  const used = new Map(); for (const d of [priv, oterms, osubs]) for (const m of d.marked) for (const id of m.ids) used.set(id, [...(used.get(id) || []), m.text]);
  const unknown = [...used.keys()].filter(id => !MAP[id]), unused = Object.keys(MAP).filter(id => !used.has(id));
  ok('every promise in the three documents is in the promise map, and every promise in the map is in a document', !unknown.length && !unused.length, `not in the map: ${unknown.join(', ')}; in no document: ${unused.join(', ')}`);
  const fileHas = c => (c.lacks ? !walkDir(ROOT + '/' + c.dir).some(f => c.re.test(fs.readFileSync(f, 'utf8'))) : c.re.test(src(c.f)));
  const WORDNUM = { Twelve: 12, quarter: 0.25, two: 2 };
  const numOk = (texts, [re, want]) => texts.length > 0 && texts.every(t => { const m = re.exec(t); if (!m) return false; const got = m.slice(1).map(x => (x in WORDNUM ? WORDNUM[x] : Number(x.replace(/,/g, '')))), w = [].concat(want); return got.length === w.length && got.every((g, i) => g === w[i]); });
  const failures = [];
  for (const [id, e] of Object.entries(MAP)) {
    const texts = used.get(id) || [];
    if (!e.code.length && !HAND[id]) failures.push(`${id}: no code behind it`);
    for (const c of e.code) if (!fileHas(c)) failures.push(`${id}: ${c.lacks ? 'found' : 'missing'} ${c.re} in ${c.f || c.dir}`);
    for (const n of e.num || []) if (!numOk(texts, n)) failures.push(`${id}: the number in "${n[0]}" is not ${JSON.stringify(n[1])}`);
    for (const re of e.same || []) if (!texts.some(t => re.test(t))) failures.push(`${id}: the sentence is not word for word`);
    if (!/^§\d/.test(e.sec)) failures.push(`${id}: no design section`);
  }
  ok('every promise has a design section and code behind it, and every number it gives is the one the code uses', failures.length === 0, failures.join(' | '));
  // B3's sections were renumbered as its tracks merged (15.9 check-out, 15.10 double-booking, 15.11 the maintenance log,
  // 15.12 the reports): each of its files, its specs and its promises in the map must still point at its own section.
  { const heads = new Map([...src('docs/organisations-design.md').matchAll(/^### (15\.\d+) (.*)$/gm)].map(m => [m[1], m[2]]));
    const TOPIC = [[/checkout|labels|scan|gear-ops|23\d-org/, /check-out/], [/clash|240-org/, /Double-booking/], [/upkeep|241-org/, /maintenance/], [/asset-report|use-report|reports|25[01]-org/, /^Reports/], [/send-defaults|252-org/, /^Sending defaults/]];   // (252, the sending defaults: §15.13, after B3's)
    const SPECS = __dirname, read = f => (f.startsWith('tests/specs/') ? fs.readFileSync(SPECS + '/' + f.slice(12), 'utf8') : src(f));   // (ROOT is the app, without its tests)
    const files = [...fs.readdirSync(ROOT + '/js/org').map(f => 'js/org/' + f), ...fs.readdirSync(SPECS).map(f => 'tests/specs/' + f)].filter(f => /\.c?js$/.test(f));
    const wrong = [];
    for (const f of files) { const topic = TOPIC.find(([re]) => re.test(f)); if (!topic) continue;
      for (const m of read(f).split('\n').slice(0, 4).join(' ').matchAll(/organisations-design\.md §(15\.\d+)/g)) if (!topic[1].test(heads.get(m[1]) || '')) wrong.push(`${f}: §${m[1]} is "${heads.get(m[1])}"`); }
    for (const [id, re] of [['gear-checkout', /check-out/], ['gear-labels', /check-out/], ['gear-camera', /check-out/], ['asset-report', /^Reports/]]) for (const n of MAP[id].sec.match(/15\.\d+/g) || []) if (!re.test(heads.get(n) || '')) wrong.push(`${id}: §${n} is "${heads.get(n)}"`);
    ok('B3\'s files, specs and promises name their own sections of the design (check-out, double-booking, the maintenance log, the reports)', wrong.length === 0 && heads.size >= 11, wrong.join(' | ')); }
  // What the server keeps, read from team.mjs: every table, and every key of its kv table, has a row in section 3. What
  // destroy() does not empty at once (the tables outside its list, and every kv key but the deletion's own marks) is
  // kept a week longer after the admin deletes the team: its row says so, and section 6 names it.
  { const t = src(T) + src('cloudflare/org/keeping.mjs') + src('cloudflare/org/digest.mjs') + src('cloudflare/org/activity.mjs') + src('cloudflare/org/fown.mjs') + src('cloudflare/org/feeds.mjs') + src(CL) + src('cloudflare/org/unit.mjs') + src(LW), tables = [...t.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) /g)].map(m => m[1]);
    const cleared = [...(((/for \(const table of \[([^\]]+)\]\) this\.sql\.exec\('DELETE FROM ' \+ table\)/.exec(t) || [])[1] || '').match(/\w+/g) || []), ...(/this\.actForget\(\); \/\/ the activity log/.test(t) && /actForget\(\) \{ this\.actReady\(\); this\.sql\.exec\('DELETE FROM act'\); this\.sql\.exec\('DELETE FROM actkeys'\); this\.put\('actuse', null\)/.test(t) ? ['act', 'actkeys', 'actuse'] : []), ...(/fownForget\(this\);/.test(t) && /else team\.sql\.exec\('DELETE FROM fown'\)/.test(t) ? ['fown'] : []), ...(/feedForget\(this\); \/\/ every calendar feed/.test(t) && /if \(mid === undefined\) \{ t\.sql\.exec\('DELETE FROM feeds'\); t\.put\('feedset', null\); \}/.test(t) ? ['feeds', 'feedset'] : []), ...(/this\.unitForget\(\); \/\/ its shoot days' shares/.test(t) && /unitForget\(\) \{ this\.unitTables\(\); this\.sql\.exec\('DELETE FROM dayshares'\); \}/.test(t) ? ['dayshares'] : []), ...(/clinkForget\(this\); \/\/ every client link/.test(t) && /export function clinkForget\(t\) \{\s*t\.clinkTable\(\);\s*t\.sql\.exec\('DELETE FROM clinks'\);\s*\}/.test(t) ? ['clinks'] : []), ...(/lockwordForget\(this\); \/\/ every freelancer's and guest's word/.test(t) && /: mid !== undefined \? \[' WHERE mid = \?', String\(mid\)\] : \[''\];/.test(t) && /t\.sql\.exec\('DELETE FROM lockword' \+ where, \.\.\.a\);/.test(t) ? ['lockword'] : [])]; // (B5a: the client links, clinkForget(); B5b: the shoot days of shares, unitForget(); B2: the activity log goes at once, actForget(); B4b: what freelancers made, fownForget(); B4c: the calendar feeds, feedForget())
    const keys = [...new Set([...t.matchAll(/(?:this|self)\.put\('([\w-]+:?)'/g)].map(m => m[1]))];
    const ROW = { log: 't-log', state: 't-log', wraps: 't-wraps', refused: 't-wraps', recs: 't-recs', rooms: 't-msgs', msgs: 't-msgs', reads: 't-msgs', unread: 't-msgs', roomv: 't-msgs', files: 't-files', devs: 't-devs', joins: 't-joins', blocked: 't-joins', mailq: 't-mailq', tickets: 't-tickets', events: 't-events', cancelq: 't-bill', arch: 't-arch', num: 't-counts', usage: 't-counts', daily: 't-counts', counter: 't-counts', brake: 't-counts', reported: 't-counts', 'inv:': 't-counts', floor: 't-keep', admin: 't-admin', bundle: 't-bundle', 'pack:': 't-pack', notes: 't-notes', made: 't-made', 'x:': 't-bill', pausedAt: 't-bill', unsoldAt: 't-bill', tid: 't-gone', gone: 't-gone', going: 'long-end', released: 'long-end', ending: 'long-end', keep: 't-keep', kept: 't-keep', keepnote: 't-keep', digest: 't-digest', shares: 't-shares', dayshares: 't-dayshares', act: 't-act', actkeys: 't-act', actuse: 't-act', fown: 't-fown', feeds: 't-feeds', feedset: 't-feeds', clinks: 't-clinks', lock: 't-lock', lockword: 't-lockword', adminsAt: 't-log', handover: 't-log' };   // (B6 A2: when the team first named more admins, and the step-down entry signed by the primary admin waiting for its heir: both are the team's log)
    const MARKS = ['tid', 'gone', 'going', 'released', 'ending'];   // the deletion's own: its progress (`ending`: while its subscriptions are cancelled), then the mark left for good
    const NAMED = { 't-log': /member list/, 't-devs': /list of devices/, 't-joins': /refused device ids/, 't-admin': /admin's sealed address/, 't-bundle': /recovery bundle/, 't-pack': /join-link packages/, 't-notes': /notes/, 't-made': /start record/, 't-bill': /billing/, 't-counts': /counts/, 't-keep': /keeping choices/, 't-lock': /device lock rule/ };
    const all = [...tables.filter(x => x !== 'kv'), ...keys], norow = all.filter(k => !ROW[k] || !used.has(ROW[k]));
    const kept = [...new Set([...tables.filter(x => x !== 'kv' && !cleared.includes(x)), ...keys.filter(k => !MARKS.includes(k) && !cleared.includes(k))].map(k => ROW[k]).filter(Boolean))];
    const days = DAYS(constOf(T, 'KEPT_AFTER_END')), says = new RegExp(`and ${days} days after the admin deletes it`), end = (used.get('long-end') || []).join(' ');
    const unsaid = kept.filter(r => !(used.get(r) || []).some(x => says.test(x)) || !NAMED[r] || !NAMED[r].test(end));
    ok('every table and stored key of the team server has its row in section 3, and what stays a week after the admin deletes a team says so there and in section 6', cleared.length > 0 && tables.length > 0 && keys.length > 0 && !norow.length && !unsaid.length, `no row: ${norow.join(', ')}; kept but not said: ${unsaid.join(', ')}`); }
  ok(`…except the publisher's own undertakings, done by hand, which are listed (${Object.keys(HAND).length})`, Object.keys(HAND).every(id => MAP[id]) && Object.keys(MAP).filter(id => !MAP[id].code.length).every(id => HAND[id]), Object.keys(HAND).join(', '));
  // The map catches what it is for: a retention in a page that differs from the code's constant, and a promise of
  // something the code does not do.
  { const bent = numOk(used.get('long-uploads').map(t => t.replace('within 7 days', 'within 8 days')), MAP['long-uploads'].num[1]);
    const gone = fileHas(has(T, /a behaviour nobody wrote/));
    ok('…and it fails when a page\'s number differs from the code (7 days of unnamed uploads said as 8), or a promise has no code', bent === false && gone === false); }
  ok('the documents link each other and the personal documents, and nothing else of the site', [priv, oterms, osubs].every(d => d.links.every(h => /^(org-terms\.html|org-privacy\.html|org-subprocessors\.html|terms\.html|privacy\.html)(#[\w-]+)?$|^\.\/$|^#[\w-]+$|^mailto:support@crowmade\.app$|^https:\/\//.test(h))), [...priv.links, ...oterms.links, ...osubs.links].join(' '));
  ok('the terms carry the store apps\' sentence word for word, the consumer-law saving clauses, and the data processing agreement as their annex', /This team’s subscription is managed by its admin\. It can’t be bought or changed in this app\./.test(oterms.text) && /For a consumer\./.test(oterms.text) && /Consumer Rights Act 2015/.test(oterms.text) && /Annex: data processing agreement/.test(oterms.text) && /Sub-processors/.test(oterms.text));

  // The Android package and the site agree
  const links = JSON.parse(fs.readFileSync(ROOT + '/.well-known/assetlinks.json', 'utf8'));
  const twa = JSON.parse(fs.readFileSync(ROOT + '/android/twa-manifest.json', 'utf8'));
  const version = /VERSION = '([^']+)'/.exec(fs.readFileSync(ROOT + '/js/version.js', 'utf8'))[1];
  const gradle = fs.readFileSync(ROOT + '/android/app/build.gradle', 'utf8');
  ok('asset links name the Android package', links[0].target.package_name === twa.packageId, twa.packageId);
  ok('asset links carry certificate fingerprints', links[0].target.sha256_cert_fingerprints.length > 0 && links[0].target.sha256_cert_fingerprints.every(f => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)));
  ok('the Android app opens the site at its own address', twa.host === 'vdex.crowmade.app' && twa.startUrl.startsWith('/index.html'));
  ok('the Android version matches the app version', twa.appVersionName === version, `${twa.appVersionName} vs ${version}`);
  ok('the Android project carries the same version', gradle.includes(`versionName "${version}"`));
  ok('the Android app targets Android 16 (API 36), as Google Play requires', /targetSdkVersion 36/.test(gradle));
  ok('only the encrypted upload key is in the tree', fs.existsSync(ROOT + '/android/upload-key.keystore.enc') && !fs.existsSync(ROOT + '/android/upload-key.keystore'));
  ok('the store kit has the icon and feature graphic', fs.existsSync(ROOT + '/store/android/icon-512.png') && fs.existsSync(ROOT + '/store/android/feature-graphic.jpg'));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + e.message); process.exit(1); });
