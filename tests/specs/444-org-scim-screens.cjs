// Vdex for Organisations, the staff list from a provider (B6, Part C), the admin's card (js/org/scim.js) on real pages of
// an admin and a member: every state it can be in, from answers in the server's own shape; then against the real Worker
// (tests/org-scim-early.cjs) the setup, the token made on the device and taken by the server, and never left on the
// page, in storage or in a request; a person the provider adds invited in one tap; one changed meanwhile not invited;
// someone locked out let back in; left out and put back; several at once; hostile names; a phone's width and large text.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1400) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const S = require(path.join(REPO, 'tests/org-scim-early.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const DAY = 86400e3, HOUR = 3600e3, J = JSON.stringify, sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };

(async () => {
  let org = null, browser = null; const D = S.resolver();
  try {
    org = await S.startOrg({ root: ROOT, publish: true, vars: { ...B.VARS, ...S.VARS }, limits: { ...B.LIMITS, ...S.ROOMY }, outbound: D.handle });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), sent = [];
    a.ctx.on('request', q => { if (/\/org\//.test(q.url())) sent.push(q.url() + ' ' + (q.postData() || '')); });
    await B.startTeam(org, a, 'ada@acme.example'); await org.hooks({ ent: true });
    const bmid = await B.joinTeam(org, a, b, 'bea@acme.example', ['bookings', 'crew']), tid = await a.page.evaluate(() => O.team.tid);
    // The page's own way to the list, whether or not the app has the address yet; `window.FAKE`: an answer in its place.
    for (const d of [a, b]) await d.page.evaluate(() => {
      const x = O.team._, real = x.req.bind(x);
      x.req = async (name, o = {}) => {
        if (name !== 'people') return real(name, o);
        if (window.FAKE) { const r = await window.FAKE(o); if (r && r.error) throw new O.api.ApiError(r.error, { status: 400, body: r }); return structuredClone(r); }
        const q = new URLSearchParams(Object.entries(o.query || {})), s = await O.api.session();
        let res; try { res = await fetch('org/t/' + O.team.tid + '/people?' + q, { method: o.body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + s.token, 'X-Org-Reads': String(O.proto.ADMINS_READS), ...(o.body ? { 'Content-Type': 'application/json' } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); } catch { throw new O.api.ApiError('offline'); }
        const body = await res.json(); if (!res.ok) throw new O.api.ApiError(body.error, { status: res.status, body }); return body;
      };
    });
    const show = d => d.page.evaluate(async () => { if (O.off) O.off(); await O.stub('scim'); await O.wait(() => { const c = document.querySelector('#org-stub'); return !c.children.length || !/Fetching/.test(c.textContent); }); await new Promise(r => setTimeout(r, 60)); return document.querySelector('#org-stub').innerText; });
    const text = () => a.page.evaluate(() => document.querySelector('#org-stub').innerText), top = () => a.page.locator('.sheet').last(), sheetText = () => a.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.innerText : ''; });
    const amid = await a.page.evaluate(() => O.team.me.mid);

    /* ---------------------------------------------- the states, from answers ---------------------------------------------- */
    const now = Date.now(), none = { waiting: 0, held: 0, told: 0, left: 0, all: 0 }, base = 'https://vdex.crowmade.app/org/scim/v2/' + 'a'.repeat(32);
    const plain = { provider: 'okta', base, token: null, off: null, missed: null, ent: true, entUntil: null, strict: true, domains: ['acme.example'], counts: none, mailLeft: 10, openLeft: 50, floor: 0, rows: [], next: null };
    const tok = await a.page.evaluate(async t => { const m = await import('./js/org/scim.js'), k = await m.newToken(t.base), b = await m.askFor(O.team, { ...t }, k.hash, false); return { by: O.team.me.mid, at: b.at, last: Date.now(), used: true, made: { did: O.team._.me.did, at: b.at, hash: b.hash, was: b.was, revokeNow: b.revokeNow, sig: b.sig } }; }, plain);
    const state = async (over, d = a) => { await d.page.evaluate(v => { window.FAKE = () => v; }, { ...plain, ...over }); return show(d); };
    const rowOf = (n, over = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, name: 'Jo Reed', address: `jo${n}@acme.example`, state: 'waiting', at: now - n * 1000, upd: now, proven: true, plain: true, ...over });
    let r = await state({ provider: null, base: null, ent: false });
    ok('without Enterprise and nothing set up: what it is, and where it comes from', /When someone starts or leaves, Okta or Microsoft Entra can tell Vdex\. It comes with Enterprise/.test(r) && !/Set up/.test(r), r);
    r = await state({ provider: null, base: null, domains: [] }); ok('no domain proven: that comes first, with the way to it, and no Set up button', /First prove your email domain/.test(r) && /Prove a domain/.test(r) && !(await a.page.locator('#org-stub [data-scim=setup]').count()), r);
    r = await state({ strict: false }); ok('devices let in by anyone\'s Vdex: that comes first, with the switch itself', /First turn on “Approve each device myself”/.test(r) && (await a.page.locator('#org-stub #org-strict').count()) === 1 && !(await a.page.locator('#org-stub [data-scim=setup]').count()), r);
    r = await state({ provider: null, base: null }); ok('ready: "Not set up." and Set up, under a title that names no provider', /Staff list from your provider/.test(r) && /Not set up\./.test(r) && (await a.page.locator('#org-stub [data-scim=setup]').isVisible()), r);
    r = await state({ token: { ...tok, used: false, last: null } }); ok('a token never used: waiting to hear from Okta', /Staff list from Okta/.test(r) && /Waiting to hear from Okta\. Paste the address/.test(r), r);
    r = await state({ token: tok }); ok('tested, with nobody sent: says to assign people', /Okta is connected\. It has not sent anyone yet/.test(r), r);
    r = await state({ token: tok, counts: { ...none, all: 3 } }); ok('working: last heard from, and that a quiet week is normal for Okta', /On\. Last heard from Okta today at/.test(r) && /quiet week is normal/.test(r), r);
    await a.page.locator('#org-stub [data-scim-part=setup] > summary').click(); r = await text(); ok('…and in Set up who made the token, checked against the team\'s history', /Made by you on /.test(r), r);
    r = await state({ token: { ...tok, made: { ...tok.made, revokeNow: true } }, counts: { ...none, all: 3 } }); ok('a token whose signature is not the maker\'s is nobody\'s: make a new one', /Vdex could not check who made this token\. Make a new one to be sure\./.test(r) && !/Made by/.test(await a.page.evaluate(() => document.querySelector('#org-stub').textContent)), r);
    r = await state({ token: { ...tok, made: { ...tok.made, did: 'd_' + 'Z'.repeat(22) } }, counts: { ...none, all: 3 } }); ok('a token made on a device that has gone from the team is a warning', /made this token on a device that is no longer in the team/.test(r), r);
    r = await state({ provider: 'entra', token: { ...tok, last: now - 2 * DAY }, counts: { ...none, all: 3 } }); ok('Entra silent for more than a day is a warning: remove leavers yourself', /has not heard from Microsoft Entra since .* about every 40 minutes/.test(r) && /remove leavers yourself/.test(r), r);
    r = await state({ token: { ...tok, last: now - 9 * DAY }, counts: { ...none, all: 3 } }); ok('…Okta silent for longer is not', !/has not heard/.test(r) && /On\. Last heard/.test(r), r);
    r = await state({ token: { ...tok, prevUntil: now + 6 * DAY }, counts: { ...none, all: 3 } }); ok('two tokens: until when the old one works', /The old token works until .*Paste the new one in at Okta before then/.test(r), r);
    r = await state({ token: { ...tok, prevUntil: now + DAY, oldAt: Date.now() + 1000 }, counts: { ...none, all: 3 } }); ok('…and a warning when it is still in use near its end', /Okta is still using the old token\. It stops working on/.test(r), r);
    r = await state({ off: { why: 'hand', mid: amid, at: now } }); ok('switched off by hand', /Off\. Okta cannot tell Vdex about people\. Remove leavers yourself\./.test(r) && /Make a new token/.test(r), r);
    r = await state({ off: { why: 'maker', mid: bmid, at: now } }); ok('switched off because its maker is no longer an admin: says who, and what to do', /switched off because TEAM-SECRET bea, who made it, is no longer an admin/.test(r) && /paste it in there/.test(r), r);
    r = await state({ token: tok, domains: [], counts: { ...none, all: 3 } }); ok('no domain proven any more: nobody is locked out, said as a warning', /nobody is locked out when Okta removes them/.test(r), r);
    r = await state({ token: tok, entUntil: now + 20 * DAY, counts: { ...none, all: 3 } }); ok('in the days after Enterprise: until when it goes on', /Okta can keep telling Vdex about people until/.test(r), r);
    r = await state({ token: tok, ent: false, missed: { n: 6, last: now }, counts: { ...none, all: 3 } }); ok('after them: Vdex takes no more, how often it tried, and the token can still be switched off', /no longer takes changes from Okta/.test(r) && /It has tried 6 times since/.test(r) && (await a.page.locator('#org-stub [data-scim=off]').count()) === 1 && !(await a.page.locator('#org-stub [data-scim=make]').count()), r);
    r = await state({ token: tok, missed: { n: 6, last: now }, counts: { ...none, all: 3 } }); ok('Enterprise back: look for anyone who left meanwhile', /taking changes from Okta again/.test(r), r);
    r = await state({ token: tok, counts: { ...none, all: 5000 } }); ok('5,000 people: no more', /cannot take more\. Assign only the people who need Vdex/.test(r), r);
    r = await state({}, b); ok('a member who is no admin has no card at all', r === '' && (await b.page.locator('#org-stub > *').count()) === 0, r);
    // the waiting
    const twelve = Array.from({ length: 12 }, (_, i) => rowOf(i + 1, { name: 'Person ' + (i + 1) }));
    r = await state({ token: tok, counts: { ...none, waiting: 12, all: 12 }, rows: twelve });
    ok('the waiting: how many, and what they will get before any button', /Waiting to be invited \(12\)/i.test(r) && r.indexOf('They join as members and get Bookings, Contacts, Equipment, Venues.') > 0 && r.indexOf('They join as members') < r.indexOf('Invite'), r);
    await a.page.locator('#org-stub input[type=search]').click(); await a.page.keyboard.type('person 11'); r = [await a.page.locator('#org-stub [data-state=waiting]').count(), await a.page.evaluate(() => document.activeElement.type + document.activeElement.value)];
    ok('a long list can be searched, and the box keeps what is typed and the focus', r[0] === 1 && r[1] === 'searchperson 11', r);
    const evil = '\u202Emoc.live\u202C <img src=x onerror="window.PWNED=1"> ' + 'W'.repeat(40);
    r = await state({ token: tok, counts: { ...none, waiting: 5, all: 5 }, rows: [rowOf(1, { name: evil }), rowOf(2, { name: 'Far', address: 'far@other.example', proven: false }), rowOf(3, { name: 'Twin', twin: true }), rowOf(4, { name: 'Al So', also: 'al.so@acme.example' }), rowOf(5, { name: '', address: 'zoë@acme.example', plain: false })] });
    ok('a name with markup and turned text is text, with its invisible characters gone', r.includes('moc.live <img src=x') && !/[\u202A-\u202E]/.test(await a.page.evaluate(() => document.querySelector('#org-stub').innerHTML)) && !(await a.page.locator('#org-stub img').count()) && !(await a.page.evaluate(() => window.PWNED)), r);
    ok('…one tap only for an ordinary one at a proven domain; the others say why not', (await a.page.locator('#org-stub [data-scim=invite]').count()) === 1 && (await a.page.locator('#org-stub [data-scim=invite-other]').count()) === 4 && /Not at a domain you have proven\./.test(r) && /Okta sent this address twice/.test(r) && /Okta signs Al in as al\.so@acme\.example, not jo4@acme\.example/.test(r) && /letters that may look like others/.test(r), r);
    await a.page.locator('#org-stub [data-scim-row$="02"] [data-scim=invite-other]').click(); await a.page.waitForSelector('#org-invite-email'); r = [await a.page.inputValue('#org-invite-email'), await a.page.inputValue('#org-invite-name'), await sheetText()];
    ok('…Invite… opens the ordinary invitation, filled in, with the address shown large', r[0] === 'far@other.example' && r[1] === 'Far' && /Look at the address before you send this/.test(r[2]) && (await a.page.locator('[data-scim-big]').innerText()) === 'far@other.example', r);
    await a.page.locator('.sheet [aria-label=Close]').last().click();
    r = await state({ token: tok, counts: { ...none, waiting: 2, all: 2 }, rows: [rowOf(1, { name: '\u0639\u0644\u06CC\u200C\u0631\u0636\u0627 Rad\u00ADford', address: 'ali\u200B@acme.example' }), rowOf(2)] });
    ok('an invisible character stands for no space: the name and the address stay whole', r.includes('\u0639\u0644\u06CC\u0631\u0636\u0627 Radford') && r.includes('ali@acme.example'), r);
    // To finish
    const cyr = { ...rowOf(9, { id: '', name: '', address: '', state: 'told', mid: amid, proven: false }) };
    r = await state({ token: tok, counts: { ...none, held: 1, all: 1 }, rows: [rowOf(1, { name: 'Bea Poe', address: 'bea@acme.example', state: 'held', mid: bmid, hold: { id: 'A'.repeat(12), at: now } })] });
    ok('locked out: who, since when, what it means, and the three ways on', /Okta removed TEAM-SECRET bea\./.test(r) && /is locked out since today at .*: nothing goes to .* devices or comes from them\. Finish by removing/.test(r) && /Hand over and remove/.test(r) && /Remove from the team/.test(r) && /Let TEAM-SECRET back in/.test(r) && /To finish \(1\)/i.test(r), r);
    ok('…each button says whom it is for', (await a.page.locator('#org-stub [data-scim=remove]').getAttribute('aria-label')) === 'Remove TEAM-SECRET bea from the team');
    r = await state({ token: tok, counts: { ...none, told: 2, all: 2 }, rows: [rowOf(2, { state: 'told', mid: bmid, address: 'bea@other.example', proven: false }), cyr] });
    ok('not locked out is said first, and why: a domain not proven', /Vdex has not locked TEAM-SECRET bea out\. Okta removed TEAM-SECRET, but other\.example is not a domain you have proven\./.test(r) && /Leave them in/.test(r), r);
    ok('…and the primary admin, who alone can hand that over', /who is the primary admin\. Only .* can hand that over/.test(r), r);
    r = await state({ token: tok, counts: { ...none, held: 1, all: 1 }, rows: [rowOf(1, { state: 'back', mid: bmid, hold: { id: 'A'.repeat(12), at: now } })] }); ok('put back at the provider: still locked out until an admin says', /Okta has put TEAM-SECRET bea back\. TEAM-SECRET stays locked out until you let TEAM-SECRET in\./.test(r), r);
    r = await state({ token: tok, counts: { ...none, told: 1, all: 1 }, rows: [rowOf(1, { state: 'told', late: true, mid: bmid, address: 'bea@acme.example' })] });
    ok('switched off already when they were invited: said as that, with both ways on', /Vdex has not locked TEAM-SECRET bea out\. TEAM-SECRET was switched off in Okta already when they were invited\. If TEAM-SECRET has left, remove them\. If not, put that right in Okta\./.test(r) && /Remove from the team/.test(r) && /Leave them in/.test(r), r);
    await state({ token: tok, counts: { ...none, left: 2, all: 2 }, rows: [rowOf(1, { name: 'Can Cel', state: 'removed', how: 'uninvite' }), rowOf(2, { name: 'Re Moved', state: 'removed', how: 'remove', was: now - DAY })] }); r = await a.page.evaluate(() => { document.querySelector('#org-stub [data-scim-part=out]').open = true; return [...document.querySelectorAll('#org-stub [data-state=removed]')].map(x => x.innerText); });
    ok('an invitation cancelled is not called a removal', /The invitation was cancelled\. Still in Okta/.test(r[0]) && !/Removed/.test(r[0]) && /Removed on .*\. Still in Okta/.test(r[1]), r);
    const four = [1, 2, 3, 4].map(n => rowOf(n, { name: 'Gone ' + n, state: 'held', mid: 'm_' + String(n).repeat(16), hold: { id: 'A'.repeat(12), at: now - n * 60e3 } }));
    r = await state({ token: tok, counts: { ...none, held: 4, all: 4 }, rows: four });
    ok('several at once are one row, most likely one mistake', /Okta removed 4 people since .*They are all locked out\./.test(r) && (await a.page.locator('#org-stub [data-state=held]').count()) === 0 && /This was a mistake/.test(r) && !/all from the team/i.test(r), r);
    await a.page.locator('#org-stub [data-scim=see]').click(); ok('…and can each be seen', (await a.page.locator('#org-stub [data-state=held]').count()) === 4);
    await a.page.evaluate(v => { window.LIFTS = []; window.FAKE = o => { if (o.body) window.LIFTS.push(o.body); return v; }; }, { ...plain, token: tok, counts: { ...none, held: 4, all: 4 }, rows: four });
    await a.page.locator('#org-stub [data-scim=mistake]').click(); await top().locator('button', { hasText: 'Let all 4 back in' }).click(); await until(async () => /4 people can come back/.test(await sheetText()));
    r = await a.page.evaluate(async () => { const { verify } = await import('./js/org/keys.js'), me = O.team._.me; return { n: LIFTS.length, all: (await Promise.all(LIFTS.map(l => verify(me.pub.sign, 'scimLift', { t: O.team.tid, mid: l.mid, hold: l.hold, at: l.at }, l.sig)))).every(Boolean), mids: new Set(LIFTS.map(l => l.mid)).size }; });
    ok('…let back in together: one signed word for each', r.n === 4 && r.all && r.mids === 4, r); await top().locator('button', { hasText: 'Done' }).click();
    // faults
    r = await a.page.evaluate(() => { window.FAKE = () => ({ error: 'server' }); }) || await show(a); ok('a list that cannot be read says so, with Try again', /could not be read/.test(r) && /Try again/.test(r), r);
    // a read that fails after a good one
    const waits = { ...plain, token: { ...tok, used: false }, counts: { ...none, waiting: 1, all: 1 }, rows: [rowOf(1)] }, greyed = () => a.page.locator('#org-stub [data-scim=invite]').isDisabled();
    for (const [how, again] of [['Try again', () => a.page.locator('#org-stub [data-scim=again]').click()], ['the connection coming back', () => a.page.evaluate(() => window.dispatchEvent(new Event('online')))], ['the live connection opening', () => a.page.evaluate(async () => { const l = await import('./js/org/live.js'); l.close(); l.connect(O.team); })]]) {
      await state(waits); await a.page.locator('#org-stub [data-scim-part=setup]').evaluate(x => { x.open = true; }); await a.page.evaluate(() => { window.FAKE = () => ({ error: 'offline' }); }); await a.page.locator('#org-stub [data-scim=check]').click();
      r = [!!(await until(async () => /As of .*You are offline\./.test(await text()))), await greyed(), await a.page.locator('#org-stub [data-scim=again]').isEnabled()]; await a.page.evaluate(v => { window.FAKE = () => v; }, waits); await again();
      r.push(!!(await until(async () => !/As of/.test(await text()) && !(await greyed()), 5000))); ok(`a list read before stays shown when it cannot be read again, and ${how} brings its buttons back`, r.every(Boolean), r);
    }
    // everyone, when one cannot be invited and then the seats run out
    r = await a.page.evaluate(async v => {
      const m = await import('./js/org/scim.js'), real = O.team.admin.invite; window.FAKE = o => (o.query && o.query.id ? { ...v, rows: v.rows.filter(x => x.id === o.query.id) } : v);
      O.team.admin.invite = async p => { if (p.email === 'jo2@acme.example') throw new O.api.ApiError('other-team', { status: 409, body: {} }); if (p.email === 'jo4@acme.example') throw new O.api.ApiError('seats', { status: 402, body: {} }); return { mail: 'sent' }; };
      try {
        if (O.off) O.off(); const el = document.querySelector('#org-stub'); el.replaceChildren(); O.off = m.card(el, O.team); await O.wait(() => el.querySelector('[data-scim=everyone]')); el.querySelector('[data-scim=everyone]').click();
        const top = () => [...document.querySelectorAll('.sheet')].pop(), press = t => [...top().querySelectorAll('button')].find(b => b.textContent.startsWith(t)).click();
        await O.wait(() => top() && /Invite 6 people\?/.test(top().innerText)); press('Invite 6'); await O.wait(() => /Try those again/.test(top().innerText)); const t = top().innerText; press('Done'); return t;
      } finally { O.team.admin.invite = real; }
    }, { ...plain, token: tok, counts: { ...none, waiting: 6, all: 6 }, rows: [1, 2, 3, 4, 5, 6].map(n => rowOf(n, { name: 'P' + n + ' Poe' })) });
    ok('everyone: whoever could not be invited for a reason of their own is named with it, and only the others still wait', /2 invited and emailed/.test(r) && /P2 Poe: P2 is in another team in Vdex/.test(r) && /3 people still wait\./.test(r) && !/P4 Poe:/.test(r), r);
    // the token's sheet, when something else happens meanwhile
    const sheetOf = async v => { await a.page.evaluate(async v => { window.POSTS = []; window.NOW = v; window.FAKE = o => { if (!o.body) return window.NOW; window.POSTS.push(o.body); return window.ANSWER; }; const m = await import('./js/org/scim.js'); m.setupSheet(O.team, await m.read(O.team), { again: true }); }, v); }, posts = () => a.page.evaluate(() => window.POSTS), press = t => top().locator('button', { hasText: t }).click(), shut = async () => { await a.page.locator('.sheet [aria-label=Close]').last().click(); await until(() => a.page.evaluate(() => !document.querySelector('.sheet'))); };
    const mine = { ...plain, token: tok }, bens = { ...plain, token: { ...tok, at: tok.at + 500, used: false } };
    await sheetOf(mine); await a.page.locator('.sheet input[value=stop]').check(); await a.page.evaluate(v => { window.NOW = v; window.ANSWER = { error: 'offline' }; }, bens); await press('Make a new token');
    r = !!(await until(async () => /Another admin changed the token a moment ago\. Look again first\./.test(await sheetText()), 4000)); ok('another admin made a token while the sheet was open: none is made over it, and the admin looks again', r && (await posts()).length === 0 && /The old token/i.test(await sheetText()), [await posts(), await sheetText()]);
    await press('Make a new token'); await until(async () => (await posts()).length); r = await posts(); ok('…and then may, over the one they were shown', r.length === 1 && r[0].was === bens.token.at, r); await shut();
    for (const late of [false, true]) {
      await sheetOf(mine); await a.page.evaluate(() => { window.ANSWER = { error: 'offline' }; }); await press('Make a new token'); await until(async () => /could not tell whether/.test(await sheetText()));
      await a.page.evaluate(([v, late]) => { window.REAL = Date.now; if (late) Date.now = () => window.REAL() + 90e3; window.NOW = v; }, [bens, late]); await press('Try again');
      r = !!(await until(async () => /Another admin changed the token a moment ago/.test(await sheetText()), 4000)); ok(`an answer lost, and another admin's token since${late ? ', tried again after more than a minute' : ''}: theirs is left alone`, r && (await posts()).length === 1, await posts()); await a.page.evaluate(() => { Date.now = window.REAL; }); await shut();
    }
    await sheetOf(mine); await press('Make a new token'); await until(async () => /could not tell whether/.test(await sheetText())); await a.page.evaluate(() => { window.REAL = Date.now; Date.now = () => window.REAL() + 90e3; }); await press('Try again'); await until(async () => (await posts()).length === 2); await a.page.evaluate(() => { Date.now = window.REAL; });
    r = await posts(); ok('…with nothing changed meanwhile it is signed again for the same token', r.length === 2 && r[1].was === r[0].was && r[1].hash === r[0].hash && r[1].at > r[0].at && r[1].sig !== r[0].sig, r); await shut();
    await sheetOf(mine); await a.page.evaluate(() => { window.ANSWER = { error: 'clock' }; }); await press('Make a new token');
    r = !!(await until(async () => /clock is too far from the right time/.test(await sheetText()), 4000)); ok('a device whose clock is wrong is told so, not that nobody can tell', r && !/could not tell/.test(await sheetText()), await sheetText()); await shut();
    // which provider
    r = await a.page.evaluate(async v => { const m = await import('./js/org/scim.js'); window.POSTS = []; window.NOW = v; m.setupSheet(O.team, await m.read(O.team)); return document.querySelectorAll('.sheet input[name=org-scim-provider]:checked').length; }, { ...plain, provider: null }); await press('Carry on');
    ok('none is chosen beforehand: the admin says which', r === 0 && !!(await until(async () => /Choose who keeps your staff list\./.test(await sheetText()))) && (await posts()).length === 0, r); await shut();
    await state({ token: tok, counts: { ...none, all: 3 } }); await a.page.evaluate(v => { window.POSTS = []; window.FAKE = o => { if (o.body) { window.POSTS.push(o.body); window.NOW = v; } return window.NOW; }; }, { ...plain, provider: 'entra', token: tok, counts: { ...none, all: 3 } });
    await a.page.locator('#org-stub [data-scim-part=setup]').evaluate(x => { x.open = true; }); await a.page.locator('#org-stub [data-scim=provider]').click(); await a.page.locator('.sheet input[value=entra]').check(); await press('Save');
    ok('the provider can be put right later, with the token left as it is', !!(await until(async () => /Staff list from Microsoft Entra/.test(await text()))) && J(await posts()) === J([{ do: 'setup', provider: 'entra' }]), [await posts(), await text()]);
    r = await a.page.evaluate(async v => { const m = await import('./js/org/scim.js'); window.FAKE = () => v; const mine = await m.makerNote(O.team, O.team.me.mid), other = await m.makerNote(O.team, 'm_x'); window.FAKE = () => ({ error: 'offline' }); return [mine && mine.textContent, other, await m.makerNote(O.team, O.team.me.mid), ['held', 'told', 'back', 'waiting', 'token'].map(what => m.noticeWords(O.team, { kind: 'scim', what, mid: ['held', 'told', 'back'].includes(what) ? O.team.me.mid : undefined }))]; }, { ...plain, token: tok });
    ok('a sheet on which the token\'s maker stops being an admin is told of it; anyone else\'s, or one that cannot ask, is not', /You made the token Okta uses\. When you stop being an admin it stops working/.test(r[0]) && r[1] === null && r[2] === null, r);
    ok('every notice has its words', r[3].every(w => /[Ss]taff list/.test(w)) && /is locked out/.test(r[3][0]) && /^Vdex has not locked /.test(r[3][1]), r[3]);

    /* ---------------------------------------------- against the server ---------------------------------------------- */
    await a.page.evaluate(() => { window.FAKE = null; });
    // the domain is proven and devices are let in by hand
    const dom = await a.page.evaluate(async () => (await (await import('./js/org/domains.js')).add(O.team, 'acme.example')).list[0].record.text); D.txt.set('_vdex-challenge.acme.example', dom);
    await a.page.evaluate(async () => { await (await import('./js/org/domains.js')).check(O.team, 'acme.example'); await O.team.admin.settings({ admit: 'strict' }); });
    await show(a); await a.page.locator('#org-stub [data-scim=setup]').click(); await a.page.locator('.sheet input[value=okta]').check(); r = await sheetText();
    ok('setup, first: who keeps the list, that Google is not offered, and that a team wants a second admin', /Who keeps your staff list\?/.test(r) && /Google Workspace: not offered yet\./.test(r) && /You are the only admin/.test(r), r);
    await top().locator('button', { hasText: 'Carry on' }).click(); await until(async () => /What will happen/.test(await sheetText())); r = await sheetText();
    ok('…then what will happen, and who is never locked out', /Admins, freelancers and guests are never locked out by Okta\. Vdex tells you instead\./.test(r) && /They take no seat until then/.test(r) && /removes someone at acme\.example, Vdex locks them out at once/.test(r), r);
    sent.length = 0; await top().locator('button', { hasText: 'Make the token' }).click(); await a.page.waitForSelector('.sheet [data-scim-value=token]');
    const token = await a.page.locator('.sheet [data-scim-value=token]').innerText(), address = await a.page.locator('.sheet [data-scim-value=address]').innerText(), rid = address.split('/').pop(); r = await sheetText();
    ok('…then the address and the token, shown once, with what each step is called in Okta', new RegExp('^vsc1\\.' + rid + '\\.[\\w-]{43}$').test(token) && r.includes('Vdex shows this token once. It cannot show it again; you can always make a new one. Treat it like a password: anyone who has it can lock your staff out.') && /Deactivate Users/.test(r), r);
    ok('the token itself was never sent: only its hash', sent.some(x => /"do":"make"/.test(x)) && !sent.some(x => x.includes(token.split('.')[2])), sent);
    await a.page.keyboard.press('Escape'); await until(async () => /Have you copied the token\?/.test(await sheetText())); r = await sheetText(); ok('closing here first asks whether it was copied', /Vdex cannot show it again/.test(r), r);
    await a.page.locator('[data-scim=go-back]').click(); await a.page.waitForSelector('.sheet [data-scim-value=token]'); ok('…and going back shows the same one', (await a.page.locator('.sheet [data-scim-value=token]').innerText()) === token);
    const send = async (method, p, { type, body } = {}) => { const x = await org.fetch('/org/scim/v2/' + rid + p, { method, body, ip: '10.77.0.9', headers: { Authorization: 'Bearer ' + token, ...(type ? { 'Content-Type': type } : {}) } }); return { status: x.status, headers: Object.fromEntries(x.headers), body: x.body === '' ? null : x.body }; }, okta = M.okta(send);
    await a.page.locator('[data-scim=pasted]').click(); await okta.test();
    ok('the server takes the token the app made: the sheet says Okta has reached Vdex', !!(await until(async () => /Okta reached Vdex today at/.test(await sheetText()), 12000)), await sheetText()); await top().locator('button', { hasText: 'Done' }).click();
    await sleep(300);
    r = await a.page.evaluate(async secret => {
      const out = []; if (document.documentElement.outerHTML.includes(secret)) out.push('page');
      for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) if ((s.getItem(s.key(i)) || '').includes(secret)) out.push('storage ' + s.key(i));
      for (const { name } of await indexedDB.databases()) { const db = await new Promise((y, n) => { const q = indexedDB.open(name); q.onsuccess = () => y(q.result); q.onerror = n; }); for (const st of db.objectStoreNames) { const all = await new Promise(y => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => y(q.result); q.onerror = () => y([]); }); if (JSON.stringify(all).includes(secret)) out.push(name + '/' + st); } db.close(); }
      return out;
    }, token.split('.')[2]);
    ok('once the sheet is closed the token is nowhere on this device: not on the page, in storage or in the team\'s copy', r.length === 0, r);
    // someone new
    const jo = await okta.assign({ userName: 'jo@acme.example', givenName: 'Jo', familyName: 'Reed', externalId: 'j' }), kim = await okta.assign({ userName: 'kim@acme.example', givenName: 'Kim', familyName: 'Lo', externalId: 'k' });
    ok('someone Okta adds shows without anything pressed', !!(await until(async () => /Waiting to be invited \(2\)/i.test(await text()))), await text());
    await a.page.locator(`[data-scim-row="${jo.id}"] [data-scim=invite]`).focus(); await a.page.keyboard.press('Enter');
    ok('one tap invites them, and the row goes', !!(await until(async () => /Waiting to be invited \(1\)/i.test(await text()))), await text());
    r = await a.page.evaluate(() => { const m = O.team.members().find(x => x.email === 'jo@acme.example'); return m && { role: m.role, pages: [...m.pages].sort(), state: m.state, name: m.name }; });
    ok('…as a member, with the pages the card names and the name Okta gave', J(r) === J({ role: 'member', pages: ['bookings', 'crew', 'gear', 'venues'], state: 'invited', name: 'Jo Reed' }), r);
    await org.settle(); ok('…and they are emailed', org.mail.some(m => m.to === 'jo@acme.example'));
    r = await until(() => a.page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Invite Kim Lo')); ok('…the focus goes on to the next', !!r, await a.page.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));
    // changed between the drawing and the tap
    await a.page.evaluate(() => { O.off(); }); await okta.change(kim.id, { userName: 'other@acme.example', emails: [{ primary: true, value: 'other@acme.example', type: 'work' }] });
    r = await a.page.evaluate(async was => { const m = await import('./js/org/scim.js'), g = await m.read(O.team), el = document.querySelector('#org-stub'); window.FAKE = async o => { if (o.query && o.query.id) { window.FAKE = null; return O.team._.req('people', o); } const s = structuredClone(g), k = s.rows.find(x => x.id === was); k.address = 'kim@acme.example'; return s; }; const old = document.getElementById('org-stub'); old.replaceChildren(); O.off = m.card(old, O.team); await O.wait(() => el.querySelector('[data-scim=invite]')); el.querySelector('[data-scim=invite]').click(); await O.wait(() => /has just changed/.test(el.textContent)); return [el.innerText, O.team.members().map(x => x.email)]; }, kim.id);
    ok('someone Okta has changed since they were drawn is not invited: look again', /Okta has just changed Kim’s details\. Look again before inviting\./.test(r[0]) && !r[1].some(x => /kim|other/.test(x)), r);
    // left out
    await show(a); await a.page.locator(`[data-scim-row="${kim.id}"] .more-btn`).click(); await a.page.locator('.more-item', { hasText: 'Leave out' }).click();
    ok('left out: in a closed part of its own', !!(await until(async () => /Left out \(1\)/.test(await text()) && /Nobody is waiting\./.test(await text()))), await text());
    await a.page.locator('[data-scim-part=left] > summary').click(); await a.page.locator('[data-scim=put-back]').click(); ok('…and put back', !!(await until(async () => /Waiting to be invited \(1\)/i.test(await text()))), await text());
    // someone leaves
    const bea = await okta.assign({ userName: 'bea@acme.example', givenName: 'Bea', familyName: 'Poe', externalId: 'b' }); await okta.unassign(bea.id);
    ok('Okta takes a member off: To finish shows them locked out, by itself', !!(await until(async () => /To finish \(1\)/i.test(await text()) && /is locked out since today/.test(await text()))), await text());
    await a.page.locator('[data-scim=let-in]').click(); r = await sheetText();
    ok('letting them back in while Okta still says they left warns of that first', /Okta still says TEAM-SECRET has left/.test(r) && /can use the team again after signing in/.test(r), r);
    await top().locator('button', { hasText: 'back in' }).click(); ok('…and then they can come back', !!(await until(async () => /can come back\. Tell/.test(await sheetText()))), await sheetText()); await top().locator('button', { hasText: 'Done' }).click();
    ok('…the server has let them go, and the row is gone', !!(await until(async () => !/To finish/i.test(await text()))) && (await S.inside(org, tid)).kv.held === null, await text());
    // switched off, and a new one with a lost answer
    await a.page.locator('#org-stub [data-scim-part=setup]').evaluate(x => { x.open = true; }); await a.page.locator('#org-stub [data-scim=make]').click(); r = await sheetText();
    ok('a new token: the old one goes on for a week unless stopped now', /The old one keeps working for 7 days/.test(r) && (await a.page.locator('.sheet input[value=keep]').isChecked()), r);
    await a.page.evaluate(() => { const lose = window.FAKE = async o => { window.FAKE = null; const r = await O.team._.req('people', o); if (o.body) return { error: 'offline' }; window.FAKE = lose; return r; }; }); // (the server does as asked, and its answer never comes)
    await top().locator('button', { hasText: 'Make a new token' }).click(); const lost = await until(async () => /could not tell whether the token was made/.test(await sheetText()));
    const hash1 = (await S.inside(org, tid)).kv.scim.hash; await top().locator('button', { hasText: 'Try again' }).click(); await a.page.waitForSelector('.sheet [data-scim-value=token]');
    r = require('crypto').createHash('sha256').update(await a.page.locator('.sheet [data-scim-value=token]').innerText()).digest('base64url');
    ok('an answer lost on its way: trying again shows the token the server already has, and makes no second one', !!lost && r === hash1 && (await S.inside(org, tid)).kv.scim.hash === hash1, [lost, r, hash1]);
    await a.page.locator('[data-scim=pasted]').click(); await a.page.locator('.sheet [aria-label=Close]').last().click();
    await until(() => a.page.evaluate(() => !document.querySelector('.sheet'))); await a.page.locator('#org-stub [data-scim-part=setup]').evaluate(x => { x.open = true; }); await a.page.locator('#org-stub [data-scim=off]').click(); await top().locator('button', { hasText: 'Switch it off' }).click();
    ok('switched off: said on the card, and the provider is refused', !!(await until(async () => /Off\. Okta cannot tell Vdex about people/.test(await text()))) && (await send('GET', '/Users')).status === 401, await text());

    /* ------------------------------------------------ small screens ------------------------------------------------ */
    const wideRows = [rowOf(1, { name: 'W'.repeat(80), address: 'w'.repeat(60) + '@acme.example' }), rowOf(2, { name: 'Bea', state: 'held', mid: bmid, hold: { id: 'A'.repeat(12), at: now } }), rowOf(3, { state: 'left-out' }), rowOf(4, { state: 'removed', how: 'remove', was: now - DAY })];
    const fits = () => a.page.evaluate(() => { const c = document.querySelector('#org-stub'); return { over: c.scrollWidth - c.clientWidth, small: [...c.querySelectorAll('button, summary, input:not([type=checkbox])')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 40).map(x => x.outerHTML.slice(0, 80)) }; });
    for (const [w, big] of [[360, false], [360, true], [1280, false]]) {
      await a.page.setViewportSize({ width: w, height: 800 }); await a.page.evaluate(b => { document.documentElement.style.fontSize = b ? '200%' : ''; }, big);
      await state({ token: tok, counts: { waiting: 1, held: 1, told: 0, left: 2, all: 4 }, rows: wideRows }); await a.page.evaluate(() => { for (const x of document.querySelectorAll('#org-stub details')) x.open = true; }); r = await fits();
      ok(`${w} px${big ? ', letters twice the size' : ''}: nothing runs off the side, and every control is tall enough to press`, r.over <= 0 && r.small.length === 0, r);
    }
    ok('no errors on either page', a.errors.length === 0 && b.errors.length === 0, [...a.errors, ...b.errors]);
  } catch (e) { ok('the spec ran to its end', false, String(e && e.stack)); }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
