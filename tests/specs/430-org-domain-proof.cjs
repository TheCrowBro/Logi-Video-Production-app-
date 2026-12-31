// Vdex for Organisations, the team's email domains (B6, B1), through the real routes of the real Worker in workerd,
// with a stand-in for the DNS resolver: which domains can be a team's; the proof by a TXT record (a match, another
// value, quoted and split text, no such name, no answer) and by a code emailed to one of the domain's own mailboxes (its
// end, its tries, its limits); one team a domain, kept by a lock in the Mailbox namespace; a proof by DNS taking a
// domain from a team that holds it by a code only, seven days after that team is told, unless it proves it by DNS too;
// the weekly look and the lapse after 14 days; the yearly renewal of a code's proof; the lock let go when a domain is
// removed, when the team ends and by the owner's tool; the waiting team's place in it, and the alarm set for each date; Enterprise asked for, and what goes on without it; and, on a real
// device, the admin's card. A domain stands for itself alone, never for the names under it.
const crypto = require('crypto'), path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const { promote, stepDown } = require(path.join(REPO, 'tests/org-step.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs')), codes = require(path.join(REPO, 'desktop/licence-codes.js'));
const DAY = 86400e3, HOUR = 3600e3, YEAR = 365 * DAY;
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(120); } };
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 5000, startCodesPerRequesterDay: 5000, codesPerTrialTeamDay: 5000, codesPerAddressDay: 1000, codesPerAddressHour: 1000, joinsPerRequesterHour: 5000, joinsPerRequesterDay: 5000, openPerMinute: 50000, openPerDay: 500000, deviceBurst: 5000, policyCacheMs: 0, domainCheckMs: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const q = s => '"' + s + '"';

// The resolver: what each name's TXT records are, as Cloudflare's JSON gives them.
function resolver() {
  const D = { txt: new Map(), down: false, broken: new Set(), asked: [], ad: false };
  D.set = (domain, ...data) => D.txt.set('_vdex-challenge.' + domain, data);
  D.none = domain => D.txt.delete('_vdex-challenge.' + domain);
  D.handle = async request => {
    const u = new URL(request.url); if (u.hostname !== 'cloudflare-dns.com') return undefined;
    const name = u.searchParams.get('name'); D.asked.push({ name, type: u.searchParams.get('type'), accept: request.headers.get('accept'), path: u.pathname });
    if (D.down) return new Response('busy', { status: 503 });
    const got = D.txt.get(name), body = D.broken.has(name) ? { Status: 2 } : !got ? { Status: 3, AD: D.ad, Question: [{ name, type: 16 }] } : { Status: 0, AD: D.ad, Question: [{ name, type: 16 }], Answer: got.map(data => (typeof data === 'string' ? { name, type: 16, TTL: 300, data } : { name, TTL: 300, ...data })) };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/dns-json' } });
  };
  return D;
}

(async () => {
  let org = null, browser = null; const D = resolver();
  // (an owner's key of this run's own, for the owner's tool)
  const ownerKeys = await (async () => { const k = await crypto.webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']); const raw = Buffer.from(await crypto.webcrypto.subtle.exportKey('raw', k.publicKey)); return { priv: k.privateKey, pub: raw }; })();
  try {
    const KEYS0 = require(path.join(REPO, 'desktop/licence-keys.json')), sample = Object.values(KEYS0)[0];
    const pub = typeof sample === 'string' && /[-_]|^[A-Za-z0-9]{43}$/.test(sample) ? ownerKeys.pub.toString('base64url') : ownerKeys.pub.toString('base64');
    org = await startOrg({ root: ROOT, publish: true, outbound: D.handle, vars: { ...B.VARS, ...VARS }, limits: { ...B.LIMITS, ...ROOMY }, keys: { ...KEYS0, 1: pub } });
    const { proto } = org.K, READS = proto.ADMINS_READS;
    let skew = 0;
    const go = async ms => { await org.flush(); skew += ms; await org.skew(skew); };
    const ent = on => org.hooks({ ent: on });
    const person = async email => { const p = await org.person(email); p.reads = READS; return p; };
    const newTeam = async email => { const p = await person(email); await p.signIn('start'); const r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + JSON.stringify(r.body)); p.path = '/t/' + p.tid + '/domains'; return p; };
    const api = async (p, body) => { let r = await p.api(body ? 'POST' : 'GET', p.path, body); if (r.status === 401) { await p.signIn('join'); r = await p.api(body ? 'POST' : 'GET', p.path, body); } return r; };
    const signed = async (p, what, domain, over = {}) => { const at = over.at || org.now(); return { do: what, domain, at, sig: await (over.by || p).dev.sign('policy', { t: over.t || p.tid, domains: { do: over.signs || what, domain }, at }) }; };
    const add = async (p, domain) => { const r = await api(p, await signed(p, 'add', domain)); return r.status === 200 ? r.body.domains[domain] : r; };
    const remove = async (p, domain) => api(p, await signed(p, 'remove', domain));
    const check = (p, domain) => api(p, { do: 'check', domain });
    const get = async (p, domain) => { const r = await api(p); return domain ? (r.body.domains || {})[domain] : r; };
    const lock = domain => org.peek({ domain });
    const tick = async p => { await org.alarm({ team: p.tid }); await org.settle(); };
    const inside = (p, emails) => org.fetch('/_test/domains?team=' + encodeURIComponent(p.tid), { method: 'POST', body: { emails } }).then(r => r.body);
    const subjects = (email, from = 0) => org.mail.slice(from).filter(m => m.to === email).map(m => m.subject);
    const dnsProve = async (p, domain) => { const r = await add(p, domain); D.set(domain, q(r.record.text)); return check(p, domain); };
    const boxCode = async (to, after) => until(() => { const m = org.mail.filter(x => x.to === to && x.at >= after && /^\d{6} proves /.test(x.subject)).pop(); return m && m.subject.slice(0, 6); }, 3000);
    const mailProve = async (p, domain, box = 'admin') => { await add(p, domain); const after = Date.now(), m = await api(p, { do: 'mail', domain, box }); if (m.status !== 200) return m; return api(p, { do: 'code', domain, code: await boxCode(box + '@' + domain, after) }); };

    ok('proto: DOMAIN\'s numbers and mailboxes, the route, the frame and the two refusals (409)', JSON.stringify([proto.DOMAIN.recheckDays, proto.DOMAIN.lapseDays, proto.DOMAIN.mailYears, proto.DOMAIN.displaceDays, proto.DOMAIN.mailBoxes]) === JSON.stringify([7, 14, 1, 7, ['admin', 'administrator', 'hostmaster', 'postmaster', 'webmaster', 'it']]) && proto.ROUTES.domains === '/t/:t/domains' && proto.FRAMES.domainNotice === 'domainNotice' && proto.ERR['domain-held'] === 409 && proto.ERR['domain-proof'] === 409);

    /* ------------------------------------------------- who may, and what ------------------------------------------------- */
    const ada = await newTeam('ada@admin-a.example'); let r;
    await ent(false);
    r = await api(ada, await signed(ada, 'add', 'acme.example'));
    ok('without Enterprise no domain can be added (402 enterprise)', r.status === 402 && r.body.error === 'enterprise', r);
    r = await api(ada);
    ok('…the list can be read, and says so', r.status === 200 && r.body.ent === false && JSON.stringify(r.body.domains) === '{}', r);
    await ent(true);
    const inv = await ada.invite('bea@admin-a.example', ['bookings']), bea = await person('bea@admin-a.example'); await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'auto'); await bea.joined(); await bea.sync(); bea.path = ada.path;
    r = [await api(bea), await api(bea, await signed(bea, 'add', 'acme.example'))];
    ok('a member who is no admin can neither read the list nor add to it (403)', r.every(x => x.status === 403 && x.body.error === 'forbidden'), r);
    r = [await api(ada, { ...(await signed(ada, 'add', 'acme.example', { by: bea })) }), await api(ada, await signed(ada, 'add', 'acme.example', { t: 't_' + 'A'.repeat(22) })), await api(ada, await signed(ada, 'add', 'acme.example', { signs: 'remove' }))];
    ok('a domain signed by another device, for another team, or as another act is refused (403)', r.every(x => x.status === 403), r);
    r = await api(ada, await signed(ada, 'add', 'acme.example', { at: org.now() - HOUR }));
    ok('…and one dated far from the server\'s clock (409 clock)', r.status === 409 && r.body.error === 'clock', r);
    const why = async domain => { const x = await api(ada, await signed(ada, 'add', domain)); return x.status === 409 && x.body.error === 'domain-proof' ? x.body.why : x.status; };
    r = {}; for (const d of ['gmail.com', 'outlook.com', 'co.uk', 'com.au', 'onmicrosoft.com', 'crowmade.app', 'vdex.crowmade.app', 'localhost', 'Acme.example', 'acme.example.', 'acme example', '10.0.0.1', 'bücher.example', '-acme.example', 'a.b/c.example', 'acme.example:80']) r[d] = await why(d);
    ok('a public email service, a shared ending and crowmade.app are refused', r['gmail.com'] === 'public' && r['outlook.com'] === 'public' && r['co.uk'] === 'suffix' && r['com.au'] === 'suffix' && r['onmicrosoft.com'] === 'suffix' && r['crowmade.app'] === 'ours' && r['vdex.crowmade.app'] === 'ours', r);
    ok('…and so is anything not written as a plain domain: one label, capitals, a trailing dot, a space, a number, letters that are not ASCII, a path, a port', ['localhost', 'Acme.example', 'acme.example.', 'acme example', '10.0.0.1', 'bücher.example', '-acme.example', 'a.b/c.example', 'acme.example:80'].every(d => r[d] === 'name'), r);
    r = {}; const FREE = ['hotmail.co.uk', 'outlook.fr', 'yahoo.fr', 'yahoo.com.au', 'live.co.uk', 'gmx.at', 'tuta.io', 'sky.com', 'virginmedia.com', 'wanadoo.fr', 'bluewin.ch'], FIRMS = ['livestream.com', 'live.tv', 'live-events.co.uk', 'yahoo.acme.example', 'aolstudio.fr', 'outlook-films.fr'];
    for (const d of FREE) r[d] = await why(d);
    ok('so is a public email service\'s name in any country, and the smaller services', FREE.every(d => r[d] === 'public'), r);
    const { cleanDomain, publicMail, trialName } = await import(path.join(ROOT, 'cloudflare/org/secrets.mjs')).then(m => ({ cleanDomain: d => d, ...m }));
    ok('…and a company\'s name that only begins with one is not taken for it', FIRMS.every(d => cleanDomain(d) === d && !publicMail(d)), FIRMS.filter(publicMail));
    ok('…nor is everybody at one of them one company for the free trial', trialName('a@hotmail.co.uk') !== trialName('b@hotmail.co.uk') && trialName('a@livestream.com') === trialName('b@livestream.com'), [trialName('a@hotmail.co.uk'), trialName('a@livestream.com')]);
    r = await api(ada, { do: 'check', domain: '__proto__' });
    ok('a name every object has is no domain of the team\'s (404)', r.status === 404, r);

    /* -------------------------------------------------- proof by DNS -------------------------------------------------- */
    r = await add(ada, 'acme.example');
    const tok = r.tok;
    ok('an added domain has its record: _vdex-challenge.<domain>, `vdex-org=` and 32 random bytes; it is not proven, and nothing holds its lock', r.record.name === '_vdex-challenge.acme.example' && r.record.text === 'vdex-org=' + tok && Buffer.from(tok, 'base64url').length === 32 && !r.proven && r.stands === false && r.by === ada.did && !(await lock('acme.example')).exists, r);
    r = await add(ada, 'acme.example');
    ok('…adding it again keeps the same record', r.tok === tok, r);
    r = await check(ada, 'acme.example');
    ok('no such name: not proven (409 domain-proof, found none); asked of Cloudflare\'s resolver as JSON', r.status === 409 && r.body.why === 'dns' && r.body.found === 'none' && D.asked.length === 1 && D.asked[0].type === 'TXT' && D.asked[0].accept === 'application/dns-json' && D.asked[0].path === '/dns-query' && D.asked[0].name === '_vdex-challenge.acme.example', [r, D.asked]);
    const tries = [];
    for (const data of [[q('vdex-org=' + tok.slice(0, -1))], [q('vdex-org=' + tok + ' ')], [q('VDEX-ORG=' + tok)], [q('v=spf1 -all'), q('x vdex-org=' + tok)], [{ type: 5, data: 'vdex-org=' + tok }]]) { D.set('acme.example', ...data); const x = await check(ada, 'acme.example'); tries.push([x.status, x.body.why, x.body.found]); }
    ok('a value cut short, with more after it, in capitals or inside another text, or in a record that is no TXT, is not it', tries.every(t => t[0] === 409 && t[1] === 'dns') && tries[3][2] === 'other' && tries[4][2] === 'none', tries);
    D.down = true; r = await check(ada, 'acme.example'); D.down = false;
    ok('a resolver that gives no answer is said as that (why unreached)', r.status === 409 && r.body.why === 'unreached', r);
    D.set('acme.example', q('v=spf1 -all'), `"vdex-org=" "${tok}"`); D.ad = true;
    r = await check(ada, 'acme.example'); D.ad = false;
    let a = r.body.domains && r.body.domains['acme.example'];
    ok('the record, among others and split into two strings: proven by DNS, and that the answer was signed is noted', r.status === 200 && a.stands && a.how === 'dns' && a.proven > 0 && a.ad === true, r);
    const lk = await lock('acme.example');
    ok('the lock is a Mailbox object of its own: the team, the proof and when, and never the domain\'s name', lk.exists && lk.m.dom.tid === ada.tid && lk.m.dom.how === 'dns' && !JSON.stringify(lk).includes('acme'), lk);
    r = await dnsProve(ada, 'plain.example'); D.set('plain.example', 'vdex-org=' + r.body.domains['plain.example'].tok); r = [r, await check(ada, 'plain.example')];
    ok('quoted text and text without quotes are both read', r.every(x => x.status === 200 && x.body.domains['plain.example'].stands), r);
    r = await inside(ada, ['sam@acme.example', 'sam@eu.acme.example', 'sam@notacme.example', 'sam@acme.example.evil.example', 'sam@example', '"a@evil.example"@acme.example']);
    ok('company sign-in\'s question: an address exactly at a proven domain, never at a name under it or one that only looks like it', JSON.stringify(r.forEmail) === JSON.stringify([true, false, false, false, false, true]) && r.proven.length === 2, r);
    r = await api(ada, { do: 'mail', domain: 'acme.example', box: 'admin' });
    ok('a domain proven by DNS needs no code (why proven)', r.status === 409 && r.body.why === 'proven', r);

    /* ------------------------------------------------- one team a domain ------------------------------------------------- */
    const ben = await newTeam('ben@admin-b.example');
    r = await dnsProve(ben, 'acme.example');
    ok('a second team that proves the same domain by DNS is refused (409 domain-held, how dns), and is not told whose it is', r.status === 409 && r.body.error === 'domain-held' && r.body.how === 'dns' && !JSON.stringify(r.body).includes(ada.tid), r);
    r = await api(ben, { do: 'mail', domain: 'acme.example', box: 'admin' });
    ok('…and no code is emailed there', r.status === 409 && r.body.error === 'domain-held' && !org.mail.some(m => m.to === 'admin@acme.example'), r);
    ok('…each team has a record of its own', (await get(ben, 'acme.example')).tok !== tok);
    D.set('acme.example', q('vdex-org=' + tok));

    /* ------------------------------------------------- proof by a code ------------------------------------------------- */
    await add(ben, 'mail.example');
    r = await api(ben, { do: 'mail', domain: 'mail.example', box: 'ben' });
    ok('a code goes only to one of the fixed mailboxes (400 for another)', r.status === 400, r);
    let after = Date.now(); r = await api(ben, { do: 'mail', domain: 'mail.example', box: 'postmaster' });
    const c1 = await boxCode('postmaster@mail.example', after), m1 = org.mail.find(m => m.to === 'postmaster@mail.example');
    ok('a code is emailed to the mailbox chosen, in fixed words that name the domain and no person or team; the answer has no code in it', r.status === 200 && r.body.domains['mail.example'].code.box === 'postmaster' && /^\d{6}$/.test(c1) && /mail\.example/.test(m1.text) && !/admin-b|ben/.test(m1.text) && !JSON.stringify(r.body).includes(c1) && !/"h"|salt/.test(JSON.stringify(r.body)), [r, m1]);
    const bad = c1 === '123456' ? '654321' : '123456';
    r = []; for (let i = 0; i < 5; i++) r.push((await api(ben, { do: 'code', domain: 'mail.example', code: bad })).body.error);
    r.push((await api(ben, { do: 'code', domain: 'mail.example', code: c1 })).body.error);
    ok('five wrong tries, then even the right code is refused (tries)', r.slice(0, 5).every(x => x === 'code') && r[5] === 'tries', r);
    after = Date.now(); await api(ben, { do: 'mail', domain: 'mail.example', box: 'postmaster' }); const c2 = await boxCode('postmaster@mail.example', after);
    await go(16 * 60e3);
    r = await api(ben, { do: 'code', domain: 'mail.example', code: c2 });
    ok('a code is good for 15 minutes', r.status === 403 && r.body.error === 'code', r);
    after = Date.now(); await api(ben, { do: 'mail', domain: 'mail.example', box: 'it' }); const c3 = await boxCode('it@mail.example', after);
    r = await api(ben, { do: 'code', domain: 'mail.example', code: c3 });
    let m = r.body.domains && r.body.domains['mail.example'];
    ok('the code proves the domain, for a year', r.status === 200 && m.stands && m.how === 'mail' && m.until - m.proven === YEAR && !m.code && (await lock('mail.example')).m.dom.how === 'mail', r);
    r = await api(ben, { do: 'code', domain: 'mail.example', code: c3 });
    ok('…and a used code proves nothing again', r.status === 403 && r.body.error === 'code', r);
    r = await api(ben, { do: 'mail', domain: 'mail.example', box: 'it' });
    ok('a fourth code to one domain in a day is refused (429 mail-cap, why domain)', r.status === 429 && r.body.error === 'mail-cap' && r.body.why === 'domain', r);
    r = []; for (let i = 0; i < 8; i++) { await add(ben, `m${i}.example`); r.push(await api(ben, { do: 'mail', domain: `m${i}.example`, box: 'admin' })); }
    ok('…and an eleventh by one team, whatever the domains (why team)', r.slice(0, 6).every(x => x.status === 200) && r[6].status === 429 && r[6].body.why === 'team', r.map(x => [x.status, x.body.why]));
    r = await api(ben, await signed(ben, 'add', 'eleventh.example')); // acme, mail, m0…m7 are ten
    ok('a team has at most ten domains (why max)', r.status === 409 && r.body.why === 'max', r);
    await org.set({ vars: { ORG_EMAILS_PER_DAY: '0' } }); const cat = await newTeamQuiet(); await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' } });
    async function newTeamQuiet() { await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' } }); const p = await newTeam('cat@admin-c.example'); await add(p, 'share.example'); await org.set({ vars: { ORG_EMAILS_PER_DAY: '0' } }); p.capped = await api(p, { do: 'mail', domain: 'share.example', box: 'admin' }); return p; }
    ok('with none of the day\'s emails left no code goes (why day)', cat.capped.status === 429 && cat.capped.body.why === 'day', cat.capped);

    /* ------------------------------------ DNS takes a domain from a mailed proof ------------------------------------ */
    // ben holds mail.example by a code. ada proves it by DNS.
    let from = org.mail.length; const sBen = await ben.live();
    r = await dnsProve(ada, 'mail.example'); a = r.body.domains['mail.example'];
    ok('a team that proves by DNS a domain another holds by a code only is told when it takes over, seven days on; it is not proven yet', r.status === 200 && !a.stands && Math.abs(a.pending.from - org.now() - 7 * DAY) < 60e3 && !JSON.stringify(r.body).includes(ben.tid), r);
    const fr = await sBen.wait('domainNotice', 4000); sBen.close(); await org.flush(); await org.settle();
    m = await get(ben, 'mail.example');
    ok('the team that holds it is told at once: a frame to its admin, the date in its list, an email; its proof stands meanwhile', !!fr && fr.what === 'taking' && fr.domain === 'mail.example' && m.stands && m.taking.from === a.pending.from && subjects('ben@admin-b.example', from).includes('Another team has proven mail.example'), [fr, m, subjects('ben@admin-b.example', from)]);
    r = await dnsProve(cat, 'mail.example');
    ok('a third team that proves it by DNS too is refused: the first to do so has the place', r.status === 409 && r.body.error === 'domain-held' && r.body.how === 'dns', r);
    D.set('mail.example', q((await get(ada, 'mail.example')).record.text));
    r = await check(ada, 'mail.example');
    ok('checking again before the day changes nothing: the same day, one notice', r.body.domains['mail.example'].pending.from === a.pending.from && subjects('ben@admin-b.example', from).filter(s => /Another team/.test(s)).length === 1, r);
    await go(7 * DAY + HOUR); from = org.mail.length;
    await tick(ada); await org.flush(); await org.settle();
    a = await get(ada, 'mail.example'); m = await get(ben, 'mail.example');
    ok('on the day the lock moves by itself: proven by DNS for the one, no longer proven for the other, each told by email', a.stands && a.how === 'dns' && !a.pending && !m.stands && !m.proven && m.lapsed.why === 'moved' && (await lock('mail.example')).m.dom.tid === ada.tid && subjects('ada@admin-a.example', from).includes('mail.example is now your team\'s') && subjects('ben@admin-b.example', from).includes('mail.example is no longer proven'), [a, m, org.mail.slice(from).map(x => [x.to, x.subject])]);
    // Again, and this time the holder adds the record as well.
    await go(DAY); r = await mailProve(ben, 'm0.example'); if (r.status !== 200) throw new Error('m0 ' + JSON.stringify(r));
    const benText = (await get(ben, 'm0.example')).record.text;
    r = await add(ada, 'm0.example'); const adaText = r.record.text; D.set('m0.example', q(adaText)); await check(ada, 'm0.example');
    await go(3 * DAY); D.set('m0.example', q(adaText), q(benText));
    r = await check(ben, 'm0.example'); m = r.body.domains['m0.example'];
    ok('a holder that proves it by DNS within the seven days keeps it', r.status === 200 && m.stands && m.how === 'dns' && !m.taking && !(await lock('m0.example')).m.dom.next, r);
    await go(5 * DAY); await tick(ada); a = await get(ada, 'm0.example'); m = await get(ben, 'm0.example');
    ok('…and the other team gets nothing on the day', m.stands && !a.stands && !a.pending && (await lock('m0.example')).m.dom.tid === ben.tid, [a, m]);
    // The team that was waiting removes the domain: the holder is told it can keep it.
    await mailProve(ben, 'm1.example'); await dnsProve(ada, 'm1.example'); const had = !!(await get(ben, 'm1.example')).taking; await remove(ada, 'm1.example');
    m = await get(ben, 'm1.example');
    ok('a waiting team that removes the domain leaves the holder\'s proof as it was', had && m.stands && !m.taking && !(await lock('m1.example')).m.dom.next, m);

    /* ------------------------------------------------ looked at again ------------------------------------------------ */
    const n0 = D.asked.length; await tick(ada);
    ok('nothing is looked up again before its week is over', D.asked.slice(n0).every(x => x.name !== '_vdex-challenge.mail.example') || D.asked.length === n0, D.asked.slice(n0));
    const c0 = (await get(ada, 'acme.example')).checked; await go(7 * DAY + HOUR); await tick(ada);
    a = await get(ada, 'acme.example');
    ok('a DNS proof is looked at again every week', a.stands && a.checked > c0 && !a.failing, a);
    D.none('acme.example'); await go(7 * DAY + HOUR); from = org.mail.length; await tick(ada); await org.flush(); await org.settle();
    a = await get(ada, 'acme.example');
    ok('its record gone: it still stands, the admin is told once, with the day it lapses (14 days on)', a.stands && a.failing > 0 && a.lapse === a.failing + 14 * DAY && subjects('ada@admin-a.example', from).filter(s => s === 'The DNS record for acme.example is missing').length === 1, [a, subjects('ada@admin-a.example', from)]);
    D.down = true; const f0 = a.fails; await go(DAY + HOUR); await tick(ada); D.down = false;
    ok('a resolver that does not answer counts as no failure', (await get(ada, 'acme.example')).fails === f0);
    D.set('acme.example', q('vdex-org=' + tok)); await go(2 * HOUR); await tick(ada); a = await get(ada, 'acme.example');
    ok('the record back: all is well again', a.stands && !a.failing && !a.fails && !a.lapse, a);
    D.none('acme.example'); await go(7 * DAY + HOUR); await tick(ada); for (let i = 0; i < 13; i++) { await go(DAY + 60e3); await tick(ada); }
    const near = await get(ada, 'acme.example'); await go(2 * DAY); from = org.mail.length; await tick(ada); await org.flush(); await org.settle(); a = await get(ada, 'acme.example');
    ok('missing for 14 days: no longer proven, its lock let go, the admin told; before that it stood', near.stands && !a.stands && !a.proven && a.lapsed.why === 'dns' && !((await lock('acme.example')).m || { dom: {} }).dom.tid && subjects('ada@admin-a.example', from).includes('acme.example is no longer proven') && !(await inside(ada, ['x@acme.example'])).forEmail[0], [near, a]);
    D.broken.add('_vdex-challenge.acme.example'); r = await check(ada, 'acme.example'); D.broken.clear();
    ok('a domain whose name servers fail is not proven', r.status === 409 && r.body.why === 'dns', r);
    r = await dnsProve(ben, 'acme.example');
    ok('…and another team can prove it now', r.status === 200 && r.body.domains['acme.example'].stands, r);

    /* ------------------------------------------- a mailed proof's year ------------------------------------------- */
    const dan = await newTeam('dan@admin-d.example'); await mailProve(dan, 'year.example', 'webmaster');
    await go(YEAR - 31 * DAY); from = org.mail.length; await tick(dan); await org.flush(); await org.settle();
    const early = subjects('dan@admin-d.example', from).filter(s => /^Prove year/.test(s)).length;
    await go(2 * DAY); await tick(dan); await org.flush(); await org.settle(); await tick(dan); await org.flush(); await org.settle();
    ok('a mailed proof\'s end is said 30 days before, once', early === 0 && subjects('dan@admin-d.example', from).filter(s => /^Prove year\.example again by/.test(s)).length === 1, subjects('dan@admin-d.example', from));

    /* ----------------------------------- with no address of the new primary admin's yet ----------------------------------- */
    // Nothing is said to nobody and then taken for said: it waits until the team knows where to write.
    const moe = await newTeam('moe@admin-e.example'); await mailProve(moe, 'old.example', 'webmaster'); const mi = await moe.invite('nia@admin-e.example', ['bookings']), nia = await person('nia@admin-e.example');
    await nia.signIn('join'); await nia.join(moe.tid, mi.mid); await moe.sync(); await moe.admit(nia.req, 'auto'); await nia.joined(); await promote(org, moe, nia); await go(YEAR - 45 * DAY);
    for (const p of [moe, nia]) { await p.signIn('join'); await p.sync(); } nia.path = moe.path; await dnsProve(moe, 'left.example'); const stepped = await stepDown(org, moe, nia); await org.settle();
    D.none('left.example'); await go(8 * DAY); await tick(nia); await go(8 * DAY); await tick(nia); from = org.mail.length;
    const facts = async () => (await org.peek({ team: moe.tid })).domains, dm1 = await facts(), about = () => subjects('nia@admin-e.example', from).filter(s => /old\.example|left\.example/.test(s)).sort();
    const none = about(); await nia.signIn('join'); await org.settle(); await sleep(200); for (let i = 0; i < 3; i++) { await go(DAY + 60e3); await tick(nia); await org.flush(); await org.settle(); }
    ok('a missing record and a proof that ends soon, found while the new primary admin\'s address is not known, are said to them once it is, once each', stepped.status === 200 && dm1['left.example'].failing > 0 && none.length === 0 && about().length === 2 && about()[0].startsWith('Prove old.example again by') && about()[1] === 'The DNS record for left.example is missing', [stepped.status, dm1, none, about()]);
    const said = org.mail.slice(from).filter(m => /left\.example is missing/.test(m.subject))[0], parts = require('fs').readFileSync(path.join(ROOT, 'js/org/sso.js'), 'utf8');
    ok('…and it says where in Vdex, in the words the page has', !!said && said.text.includes('go to Team, Company sign-in, Your email domains.') && /\['domains', 'Your email domains'\]/.test(parts) && /'Company sign-in'/.test(parts), said);

    await ent(false); r = await mailProve(dan, 'year.example', 'webmaster');
    ok('renewing a proven domain by a new code works after Enterprise has ended (its sign-in carries on), for a year from now', r.status === 200 && r.body.domains['year.example'].until > org.now() + YEAR - HOUR, r);
    r = await api(dan, await signed(dan, 'add', 'new.example'));
    ok('…but no new domain is taken (402)', r.status === 402, r);
    await go(YEAR + HOUR); await tick(dan); m = await get(dan, 'year.example');
    ok('a year on without a renewal it lapses, and its lock is let go', !m.stands && m.lapsed.why === 'mail' && !((await lock('year.example')).m || { dom: {} }).dom.tid, m);
    r = [await check(dan, 'year.example'), await api(dan, { do: 'mail', domain: 'year.example', box: 'admin' })];
    ok('…and proving it afresh needs Enterprise again (402)', r.every(x => x.status === 402), r);
    await ent(true);

    /* ---------------------------------------------- letting go ---------------------------------------------- */
    await dnsProve(dan, 'gone.example');
    const badRemove = await api(dan, { do: 'remove', domain: 'gone.example', at: org.now(), sig: 'A'.repeat(86) });
    const old = await signed(dan, 'remove', 'gone.example', { at: (await get(dan, 'gone.example')).at });
    r = await api(dan, old);
    ok('removing is signed as adding is: a wrong signature is refused (403), and one no newer than the domain (409 replay)', badRemove.status === 403 && r.status === 409 && r.body.error === 'replay', [badRemove, r]);
    await ent(false); r = await remove(dan, 'gone.example'); await ent(true);
    ok('a domain can be removed without Enterprise, and its lock is let go', r.status === 200 && !r.body.domains['gone.example'] && !(await lock('gone.example')).m.dom.tid, r);
    await dnsProve(dan, 'owner.example');
    const ownerAsk = async v => org.fetch('/org/admin', { method: 'POST', body: await codes.signNote('org-admin', ownerKeys.priv, 1, { at: org.now(), ...v }) });
    from = org.mail.length; r = await ownerAsk({ op: 'domain-release', domain: 'owner.example' }); await org.flush(); await org.settle(); m = await get(dan, 'owner.example');
    ok('the owner\'s signed tool releases a domain: the team no longer has it and its admin is told; which team is not said', r.status === 200 && r.body.held === true && !JSON.stringify(r.body).includes(dan.tid) && !m.stands && m.lapsed.why === 'owner' && !(await lock('owner.example')).m.dom.tid && subjects('dan@admin-d.example', from).includes('owner.example is no longer proven'), [r, m]);
    r = [await ownerAsk({ op: 'domain-release', domain: 'nobody.example' }), await org.fetch('/org/admin', { method: 'POST', body: { data: '{}', sig: 'x' } }), await ownerAsk({ op: 'domain-release', domain: 'gmail.com' })];
    ok('…a domain nobody has is answered so, an unsigned request is refused, and so is a name no team can have', r[0].body.held === false && r[1].status === 401 && r[2].status === 400, r);
    // The team ends.
    const eve = await newTeam('eve@admin-e.example'); await dnsProve(eve, 'end.example'); await mailProve(eve, 'end2.example');
    await mailProve(dan, 'wait.example'); await dnsProve(eve, 'wait.example'); const waited = !!(await get(dan, 'wait.example')).taking;
    after = Date.now(); await eve.signIn('join'); await org.fetch('/org/auth/start', { method: 'POST', ip: eve.ip, body: { email: 'eve@admin-e.example', purpose: 'forget' } });
    const endCode = await org.codeFor('eve@admin-e.example', { after: after + 1 }); await eve.sync();
    const endEntry = await eve.entry('end', {}); r = await eve.api('POST', '/t/' + eve.tid + '/end', { entry: endEntry, code: endCode });
    const locks = [await lock('end.example'), await lock('end2.example'), await lock('wait.example')], left = await org.peek({ team: eve.tid });
    ok('a team that ends lets go of every domain, and of its place in any queue; its own list goes too', r.status === 200 && waited && !locks[0].m.dom.tid && !locks[1].m.dom.tid && locks[2].m.dom.tid === dan.tid && !locks[2].m.dom.next && !(await get(dan, 'wait.example')).taking && !left.domains, [r, locks, left.domains]);
    r = await dnsProve(dan, 'end.example');
    ok('…and another team can prove them', r.status === 200 && r.body.domains['end.example'].stands, r);

    /* ------------------------------------ the place of the team that proved it by DNS ------------------------------------ */
    // The holder of a mailed proof lets go during the seven days. The resolver is away just then, so that the waiting team
    // cannot take the domain at once and the free lock has only its place in the queue to keep it.
    const ivy = await newTeam('ivy@admin-i.example'), jon = await newTeam('jon@admin-j.example'), kim = await newTeam('kim@admin-k.example');
    const looked = (domain, n) => until(() => D.asked.slice(n).some(x => x.name === '_vdex-challenge.' + domain), 5000);
    const leaves = async (p, domain, down) => { D.down = down; const n = D.asked.length; await remove(p, domain); const at = await looked(domain, n); await org.settle(); D.down = false; return !!at; };
    await mailProve(ivy, 're1.example'); await dnsProve(jon, 're1.example'); await go(DAY);
    let told = await leaves(ivy, 're1.example', true), mails0 = org.mail.length;
    r = await mailProve(ivy, 're1.example');
    ok('a holder that removes the domain during the seven days cannot prove it by a code again: another team has it by DNS (409), and no code is emailed', r.status === 409 && r.body.error === 'domain-held' && r.body.how === 'dns' && !org.mail.slice(mails0).some(x => x.to === 'admin@re1.example'), r);
    ok('…the waiting team is told at once that the domain is free, and looks its record up again by itself', told);
    await go(6 * DAY + HOUR); await tick(jon); a = await get(jon, 're1.example'); m = await get(ivy, 're1.example');
    ok('…and has the domain on its day at the latest', a.stands && a.how === 'dns' && !m.stands && (await lock('re1.example')).m.dom.tid === jon.tid, [a, m]);
    await add(kim, 're2.example'); after = Date.now(); await api(kim, { do: 'mail', domain: 're2.example', box: 'it' }); const kimCode = await boxCode('it@re2.example', after);
    await mailProve(ivy, 're2.example'); await dnsProve(jon, 're2.example'); await leaves(ivy, 're2.example', true);
    r = await api(kim, { do: 'code', domain: 're2.example', code: kimCode });
    ok('a third team\'s code, sent before all that, does not prove the domain once its holder has left (409 domain-held, how dns)', !!kimCode && r.status === 409 && r.body.error === 'domain-held' && r.body.how === 'dns', r);
    await go(7 * DAY + HOUR); await tick(jon); a = await get(jon, 're2.example'); m = await get(kim, 're2.example');
    ok('…the team that proved it by DNS has it on its day', a.stands && a.how === 'dns' && !m.stands && (await lock('re2.example')).m.dom.tid === jon.tid, [a, m]);
    await mailProve(ivy, 're3.example'); await dnsProve(jon, 're3.example'); const waits3 = (await get(jon, 're3.example')).pending; await leaves(ivy, 're3.example', false);
    a = await until(async () => { const x = await get(jon, 're3.example'); return x.stands && x; }, 5000);
    ok('a holder that lets go early gives the domain to the waiting team at once', !!waits3 && a && a.how === 'dns' && !a.pending, a);

    /* ------------------------------------------------- when the alarm is set ------------------------------------------------- */
    // The hourly jobs set the alarm too, so each date is looked at from five minutes before it, when only the domains can
    // have asked for an alarm so near. `ahead`: how far off the team's alarm is.
    const NEAR = 5 * 60e3, ahead = async p => (await org.peek({ team: p.tid })).alarm - Date.now();
    const quiet = async p => { await tick(p); await org.flush(); return ahead(p); };
    const toward = async at => go(at - NEAR - org.now());
    // (at two times: the weekly licence check may fall just after one of them)
    const twice = async p => { await go(2 * HOUR); const one = await quiet(p); await go(3 * HOUR); return Math.max(one, await quiet(p)); };
    const lee = await newTeam('lee@admin-l.example'), mia = await newTeam('mia@admin-m.example');
    ok('a team with no domain has no alarm minutes away', (r = await twice(mia)) > 2 * NEAR, String(r));
    await dnsProve(lee, 'due1.example'); await add(lee, 'due2.example'); await quiet(lee);
    let due = (await get(lee, 'due1.example')).checked + 7 * DAY; await toward(due); const before = await ahead(lee);
    await check(lee, 'due2.example'); r = await ahead(lee);
    ok('anything done about a domain sets the alarm for the next weekly look', before > 2 * NEAR && r > 0 && r <= NEAR, [before, r]);
    r = await quiet(lee);
    ok('…and so does the alarm itself, each time it runs', r > 0 && r <= NEAR, String(r));
    D.none('due1.example'); await go(2 * NEAR); await tick(lee); a = await get(lee, 'due1.example');
    await go(13 * DAY + HOUR); await quiet(lee); await toward(a.lapse); r = await quiet(lee);
    ok('a missing record: the alarm is set for the day it lapses', a.failing > 0 && r > 0 && r <= NEAR, [a, r]);
    // (renewed a day later: the activity log lets the first proof's entry go a year on, which would be the very time of its end)
    await mailProve(mia, 'due3.example'); await go(DAY); await mailProve(mia, 'due3.example'); await quiet(mia); m = await get(mia, 'due3.example');
    await toward(m.until - 30 * DAY); r = await quiet(mia);
    ok('a mailed proof: for the warning 30 days before its end', r > 0 && r <= NEAR, String(r));
    await toward(m.until); await quiet(mia); r = await quiet(mia); const ends = await get(mia, 'due3.example');
    ok('…and for its end', ends.stands && r > 0 && r <= NEAR, [ends, r]);
    await mailProve(mia, 'due4.example'); await dnsProve(lee, 'due4.example'); a = await get(lee, 'due4.example');
    await toward(a.pending.from); r = await quiet(lee);
    ok('a takeover: for its day', r > 0 && r <= NEAR, String(r));
    await go(2 * NEAR); await tick(lee); ok('…when it happens', (await get(lee, 'due4.example')).stands);
    // A Check that got no answer, of a domain proven by a code: there is nothing to look at again by itself.
    const ned = await newTeam('ned@admin-n.example'); await mailProve(ned, 'due5.example');
    D.down = true; r = await check(ned, 'due5.example'); D.down = false; const far = await twice(ned);
    ok('a Check that gets no answer does not leave a mailed proof\'s team waking every minute', r.status === 409 && r.body.why === 'unreached' && (await get(ned, 'due5.example')).stands && far > 2 * NEAR, [r, far]);

    /* ------------------------------------------------ the admin's card ------------------------------------------------ */
    await org.hooks({ reset: true }); await org.skew(0); skew = 0; await org.hooks({ ent: true });
    browser = await chromium.launch();
    const d1 = await B.device(browser), d2 = await B.device(browser);
    await B.startTeam(org, d1, 'fay@admin-f.example'); await B.joinTeam(org, d1, d2, 'gus@admin-f.example', ['bookings']);
    const open = d => d.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); if (O.team.can('admin')) { await Act.upkeep(O.team); await O.settle(); } window.DM = await import('./js/org/domains.js'); (await import('./js/org/where.js')).css('people'); document.getElementById('dom-stub')?.remove(); const el = Object.assign(document.createElement('div'), { id: 'dom-stub' }); document.body.prepend(el); window.offDom = DM.card(el, O.team); });
    const look = d => d.page.evaluate(() => { const el = document.getElementById('dom-stub'), li = el.querySelector('[data-domain]'); return { text: el.innerText, state: li && li.dataset.state, said: [...el.querySelectorAll('[data-dom-said]')].map(p => p.textContent).filter(Boolean).join(' '), name: (el.querySelectorAll('.org-dom-text')[0] || {}).textContent, value: (el.querySelectorAll('.org-dom-text')[1] || {}).textContent }; });
    await open(d1); await open(d2);
    await until(async () => /No domain yet/.test((await look(d1)).text));
    ok('the card says what a domain is for and asks for the first one; to a member who is no admin it shows nothing', /No domain yet/.test((await look(d1)).text) && (await look(d2)).text.trim() === '', [await look(d1), await look(d2)]);
    const S = '#dom-stub ', btn = k => S + `[data-dom="${k}"]`;
    await d1.page.fill(S + 'input[data-dom="new"]', 'gmail.com'); await d1.page.click(btn('add'));
    await until(async () => (await look(d1)).said); r = await look(d1);
    ok('a public email service is refused in plain words', /gmail\.com is a public email service/.test(r.said) && !r.state, r);
    await d1.page.fill(S + 'input[data-dom="new"]', '@Fay.Example'); await d1.page.keyboard.press('Enter');
    await until(async () => (await look(d1)).state === 'new'); r = await look(d1);
    ok('a domain typed with an @ and capitals is added; its record\'s name and value are shown to copy, and who added it', r.state === 'new' && r.name === '_vdex-challenge.fay.example' && /^vdex-org=[A-Za-z0-9_-]{43}$/.test(r.value) && /Added by you/.test(r.text), r);
    const text = r.value; await d1.page.click(btn('check')); await until(async () => /cannot find the record yet/.test((await look(d1)).said));
    ok('Check before the record is there says it can take a few hours', /cannot find the record yet/.test((await look(d1)).said), await look(d1));
    await d1.page.click(S + '[data-dom-mail] summary'); await d1.page.selectOption(S + 'select', 'hostmaster'); after = Date.now(); await d1.page.click(btn('send'));
    await d1.page.waitForSelector(S + 'input[data-dom="code"]'); await d1.page.fill(S + 'input[data-dom="code"]', '000000'); await d1.page.click(btn('use'));
    await until(async () => /not the code/.test((await look(d1)).said)); const wrong = await look(d1);
    await d1.page.waitForSelector(S + 'input[data-dom="code"]'); await d1.page.fill(S + 'input[data-dom="code"]', await boxCode('hostmaster@fay.example', after)); await d1.page.click(btn('use'));
    await until(async () => (await look(d1)).state === 'mail'); r = await look(d1);
    ok('a code emailed to the mailbox chosen proves it, for a year; a wrong one is said', /not the code/.test(wrong.said) && r.state === 'mail' && /Proven by an emailed code until/.test(r.text), [wrong, r]);
    // Another team's DNS proof, while the card is open.
    const hal = await newTeam('hal@admin-h.example'); const stop = await d1.page.evaluate(() => { window.toldWhat = []; import('./js/org/live.js').then(l => l.on('domainNotice', f => { window.toldWhat.push(f.what); DM.notice(f, O.team); })); return true; });
    const halRec = (await add(hal, 'fay.example')).record.text; D.set('fay.example', q(halRec)); await check(hal, 'fay.example');
    let seen = await until(async () => (await look(d1)).state === 'taking', 6000); if (!seen) { await open(d1); seen = await until(async () => (await look(d1)).state === 'taking'); }
    r = await look(d1);
    ok('another team\'s proof by DNS shows in the card, with the day and what to do', stop && seen && /becomes theirs on/.test(r.text) && /add the DNS record below/.test(r.text) && !/hal@|admin-h/i.test(r.text), r);
    D.set('fay.example', q(halRec), q(text)); await d1.page.click(btn('check'));
    await until(async () => (await look(d1)).state === 'dns'); r = await look(d1);
    ok('adding the record and pressing Check keeps the domain', r.state === 'dns' && /Proven by its DNS record/.test(r.text), r);
    const wide = await d1.page.evaluate(() => { const el = document.getElementById('dom-stub'); return [el.scrollWidth, document.documentElement.clientWidth, [...el.querySelectorAll('input, select')].every(i => i.labels && i.labels.length)]; });
    ok('nothing in it is wider than the screen, and every field has its label', wide[0] <= wide[1] && wide[2], wide);
    await d1.page.click(btn('remove'));
    await d1.page.locator('button', { hasText: /^Keep it$/ }).first().focus(); await d1.page.keyboard.press('Enter');
    r = await until(() => d1.page.evaluate(() => { const e = document.activeElement; return e && e !== document.body && e.textContent.trim() === 'Remove'; }), 3000);
    ok('Keep it, by keyboard: the focus is back on Remove', r === true, await d1.page.evaluate(() => document.activeElement.outerHTML.slice(0, 120)));
    await d1.page.click(btn('remove')); await d1.page.click(btn('remove-yes')); await until(async () => /No domain yet/.test((await look(d1)).text));
    r = await d1.page.evaluate(async () => { const Act = await import('./js/org/activity.js'), g = await Act.read(O.team); return g.rows.map(x => [x.who, x.what, x.title, x.detail].join(' | ')); });
    ok('Remove asks once and removes it; the activity log has who added and removed it, and the proofs as the server saw them', /No domain yet/.test((await look(d1)).text) && r.some(x => /added the email domain \| fay\.example/.test(x)) && r.some(x => /removed the email domain \| fay\.example/.test(x)) && r.some(x => /^Your email domains \| fay\.example .*is proven by an emailed code/.test(x)) && r.some(x => /was proven by another team/.test(x)), r);
    await org.hooks({ ent: false }); await open(d1); await until(async () => /needs Enterprise/.test((await look(d1)).text));
    ok('without Enterprise the card says it is needed and has no form', /Adding a domain needs Enterprise/.test((await look(d1)).text) && (await d1.page.locator(btn('add')).count()) === 0, await look(d1));
    r = await d1.page.evaluate(async () => { const g = await DM.checked(O.team._, { domains: { 'x.example': { tok: 'a', at: 5, by: O.team._.me.did, sig: 'A'.repeat(86), record: { name: 'n', text: 't' } } }, ent: true, max: 10 }); return g.list[0].addedBy; });
    ok('a domain whose signature does not check is shown as added by nobody', r === '', r);
    ok('no page errors', d1.errors.filter(e => !/40\d|429|Failed to load/.test(e)).length === 0 && d2.errors.length === 0, [...d1.errors, ...d2.errors]);

    /* ------------------------------------------------------ off ------------------------------------------------------ */
    await org.set({ vars: { ORG: null } }); await org.set({ vars: { ORG: '' } }); r = await ada.api('GET', ada.path);
    ok('with organisations off the route is not there (503)', r.status === 503, r);
    ok('the server\'s log names no domain', !org.logs.some(l => /\.example/.test(l.message)), org.logs.filter(l => /\.example/.test(l.message)));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
