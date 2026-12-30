// A person's name in a team: asked for as a team is started, changed by an admin for anyone under Members, offered once
// to whoever started a team before the start asked; and every place that shows a person says the new one. Real devices
// against the real Worker (tests/org-harness.cjs), through the screens; the engine is asked only where no screen shows it.
const { chromium } = require('playwright');
const path = require('path'), REPO = path.resolve(__dirname, '../..');
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const { acceptTerms, teamGroupsOpen } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/', shots = process.env.SHOTS;
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? ' — ' + JSON.stringify(extra).slice(0, 900) : ''));
const until = async (fn, ms = 15000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(80); } };
const sheetIs = (p, n, ms = 25000) => p.waitForFunction(n => { const a = document.querySelectorAll('.sheet'), t = a[a.length - 1]; return !!t && t.getAttribute('aria-label') === n; }, n, { timeout: ms });
const noSheet = p => p.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 15000 });
const tap = (p, l) => p.locator('.sheet').last().locator('.sheet-body button', { hasText: l }).first().click();
const said = p => p.locator('.sheet').last().locator('.org-say').innerText();
const shut = async p => { for (let i = 0; i < 4 && (await p.locator('.sheet').count()); i++) await p.locator('.sheet').last().locator('.sheet-head button[aria-label=Close]').click(); await noSheet(p); };
let ips = 0;
// The spec's own tools, over the team the app itself has open.
const tools = async () => {
  const O = window.O = {}; for (const m of ['space', 'sync', 'outbox']) O[m] = await import('./js/org/' + m + '.js');
  O.store = await import('./js/store.js'); O.team = window.vdexTeam.team;
  O.settle = async (ms = 15000) => { const t = O.team, end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(r => setTimeout(r, 40)); } };
  O.pull = async () => { await O.sync.pull(O.team); await O.settle(); };
  O.dir = mid => { const x = O.team._, k = x.ridKey.get('dir:' + mid), l = x.local.get('dir:' + mid); return JSON.parse(JSON.stringify(l ? l.body : (k && x.rows.get(k).body) || null)); };
};
const ready = async d => { await d.page.waitForFunction(() => window.vdexTeam && window.vdexTeam.team && window.logiShell && window.logiShell.tabs().some(t => t.id === 'team'), null, { timeout: 40000 }); await d.page.evaluate(tools); };
const again = async d => { await d.page.reload(); await ready(d); };
const onTeam = async d => { await d.page.evaluate(() => window.logiGo('team')); await d.page.waitForSelector('.org-head h1'); await d.page.waitForSelector('.org-people-list .org-person'); };
const rows = d => d.page.locator('.org-people-list .org-person-name').allInnerTexts();
const member = async (d, mid) => { await d.page.locator(`[data-fk="member-${mid}"]`).click(); await d.page.waitForSelector('.sheet .org-people'); };
async function newDevice(browser, at, { width = 420, js = null } = {}) {
  const ctx = await browser.newContext({ deviceScaleFactor: shots ? 2 : 1, viewport: { width, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': '10.88.0.' + ++ips } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} }); await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(teamGroupsOpen());
  if (js) await ctx.addInitScript(js);
  const d = { ctx, errors: [] }; d.page = await ctx.newPage(); d.page.on('pageerror', e => d.errors.push(e.message)); d.page.on('dialog', x => x.accept());
  await d.page.goto(URL0 + at); return d;
}
async function signIn(org, d, email) {
  const after = Date.now(); await d.page.fill('#org-email', email); await d.page.check('#org-agree'); await tap(d.page, /^(Email me a code|Continue)$/);
  await sheetIs(d.page, 'Check your email'); await d.page.fill('#org-code', (await org.codeFor(email, { after })) || ''); await tap(d.page, 'Continue');
}
const profile = (d, name) => d.page.evaluate(async n => { const s = await import('./js/store.js'); s.personalDb().profile = { ...(s.personalDb().profile || {}), name: n }; }, name);
async function toName(org, browser, email, own, opts) {
  await org.trialClear(email); const d = await newDevice(browser, 'index.html#team=start', opts); await sheetIs(d.page, 'Start a team'); await profile(d, own); await signIn(org, d, email); await sheetIs(d.page, 'Name your team'); return d;
}
async function typeKey(d) {
  await sheetIs(d.page, 'Your recovery key'); const k = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back'); await d.page.fill('#org-key-back', k); await tap(d.page, 'Check it');
}
async function join(org, a, browser, email, name, g = {}) {
  const inv = await a.page.evaluate(b => O.team.admin.invite(b), { email, name, pages: ['bookings', 'crew'], ...g });
  const d = await newDevice(browser, 'index.html#team=join'); await sheetIs(d.page, 'Join a team'); await signIn(org, d, email); await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await ready(d); d.mid = inv.mid; return d;
}
const OFFER = '[data-name-offer]';

(async () => {
  const org = await startOrg({ publish: true, vars: B.VARS, limits: B.LIMITS }), browser = await chromium.launch();
  const all = [];
  try {
    /* ---- starting a team asks for the name ---- */
    const a = await toName(org, browser, 'robin.starter@example.com', 'Robin Hale'); all.push(a); const p = a.page;
    ok('“Name your team” asks for your name too, filled in from the person’s own profile', await p.inputValue('#org-person') === 'Robin Hale' && (await p.locator('label[for=org-person]').innerText()) === 'Your name');
    ok('…with its hint, and the team’s name has the focus', /Leave it empty and they see your email address/.test(await p.locator('#org-person-hint').innerText()) && await p.evaluate(() => document.activeElement.id) === 'org-name');
    await tap(p, 'Continue'); await until(async () => /name first/.test(await said(p)));
    ok('the team’s own name is still the only thing asked for', /Give your team a name first/.test(await said(p)));
    await p.fill('#org-name', 'Harbour Films'); await p.fill('#org-person', ''); await p.press('#org-name', 'Enter');
    ok('Enter in the team’s name goes to an empty Your name', await p.evaluate(() => document.activeElement.id) === 'org-person');
    if (shots) for (const [w, scheme] of [[375, 'light'], [375, 'dark'], [1280, 'dark']]) { await p.fill('#org-person', 'Robin Hale'); await p.evaluate(() => { document.querySelector('.sheet .org-say').textContent = ''; }); await p.setViewportSize({ width: w, height: 800 }); await p.emulateMedia({ colorScheme: scheme }); await sleep(200); await p.screenshot({ path: `${shots}/name-start-${w}-${scheme}.png` }); }
    await p.setViewportSize({ width: 420, height: 860 });
    await p.fill('#org-person', '  Robin   Hale  ');
    // the start is held: no answer, the page reloaded, and the name is still there
    let held = true; await a.ctx.route('**/org/teams', r => (held && r.request().method() === 'POST' ? r.abort() : r.continue()));
    await p.press('#org-person', 'Enter'); await typeKey(a); await sheetIs(p, 'Starting your team'); await sleep(500);
    const draft = await p.evaluate(async () => { const d = await (await (await import('./js/org/idb.js')).open()).get('meta', 'draft'); return d ? { person: d.person, name: d.name } : null; });
    ok('a start with no answer yet keeps the name, tidied to one line, with the rest of it', draft && draft.person === 'Robin Hale' && draft.name === 'Harbour Films', draft);
    held = false;
    await p.goto(URL0); await p.waitForSelector('#orgSwitch', { timeout: 60000 }); await p.evaluate(async () => (await import('./js/org/shell.js')).open(window.vdexTeam.team, { front: true })); await ready(a);
    await p.evaluate(() => O.settle()); a.mid = await p.evaluate(() => O.team.me.mid);
    await onTeam(a);
    ok('started after a reload, the one who started it has their name in Members, not their address', (await rows(a)).join('|') === 'Robin Hale (you)', await rows(a));
    ok('…with their address still beside it in the record', (await p.evaluate(m => O.dir(m), a.mid)).email === 'robin.starter@example.com');
    ok('…and nothing is offered to somebody who has a name', (await p.locator(OFFER).count()) === 0);

    /* ---- a member: sees names, may not change them ---- */
    const b = await join(org, a, browser, 'sam.member@example.com', ''); all.push(b); await b.page.evaluate(() => O.pull()); await onTeam(b);
    ok('a member’s device shows the starter’s name', (await rows(b)).includes('Robin Hale'), await rows(b));
    ok('a member with no name is offered nothing: only an admin can change one', (await b.page.locator(OFFER).count()) === 0);
    await member(b, b.mid); const mine = await b.page.locator('.sheet button', { hasText: /name/i }).count(); await shut(b.page);
    const refusal = await b.page.evaluate(m => O.team.admin.named(m, 'Me').then(() => 'done', e => e.code), b.mid);
    ok('…has no Change name, and the engine refuses it', mine === 0 && refusal === 'forbidden', [mine, refusal]);

    /* ---- Change name, through the screen ---- */
    await p.evaluate(() => O.pull()); await onTeam(a);
    await member(a, a.mid); ok('the admin’s own row has Change name', (await p.locator('.sheet button', { hasText: 'Change name' }).count()) === 1);
    await tap(p, 'Change name'); await sheetIs(p, 'Your name');
    ok('its box holds the name there is, labelled, with the focus', (await p.inputValue('#org-member-name')) === 'Robin Hale' && await p.evaluate(() => document.activeElement.id === 'org-member-name' && document.querySelector('label[for=org-member-name]').textContent === 'Name'));
    await p.fill('#org-member-name', '   '); await tap(p, 'Save'); await until(async () => /Type a name/.test(await said(p)));
    ok('an empty name is refused in words', (await said(p)) === 'Type a name.');
    await p.fill('#org-member-name', 'Robin Hale-Moss'); await p.press('#org-member-name', 'Enter'); await sheetIs(p, 'Robin Hale-Moss');
    ok('saved with Enter: the sheet under it has the new name, and the focus is back on its button', await until(() => p.evaluate(() => /Change name/.test(document.activeElement.textContent)), 3000), await p.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));
    await shut(p); ok('…and so has the Members card', (await rows(a)).includes('Robin Hale-Moss (you)'), await rows(a));
    // a member with departments, crew card and shares in the same record
    await p.evaluate(async m => { await O.team.admin.link(m, { crew: 'card1', shares: ['bk1'] }); await O.settle(); }, b.mid);
    await member(a, b.mid); await tap(p, 'Change name'); await sheetIs(p, 'Change name');
    ok('for somebody else the box says whose name it is, and nothing is guessed', (await p.inputValue('#org-member-name')) === '' && (await p.locator('label[for=org-member-name]').innerText()) === 'Name for sam.member@example.com');
    if (shots) await sleep(4000);   // (the last toast gone)
    if (shots) for (const [w, scheme] of [[375, 'light'], [375, 'dark'], [1280, 'dark']]) { await p.setViewportSize({ width: w, height: 800 }); await p.emulateMedia({ colorScheme: scheme }); await p.fill('#org-member-name', 'Sam Okafor'); await sleep(200); await p.screenshot({ path: `${shots}/name-change-${w}-${scheme}.png` }); }
    await p.setViewportSize({ width: 420, height: 860 });
    await p.fill('#org-member-name', 'Sam Okafor'); await tap(p, 'Save'); await sheetIs(p, 'Sam Okafor');
    if (shots) { await p.setViewportSize({ width: 1280, height: 860 }); await sleep(3500); await p.screenshot({ path: `${shots}/name-member-sheet-1280-dark.png` }); await p.setViewportSize({ width: 420, height: 860 }); }
    await shut(p); await p.evaluate(() => O.settle());
    const rec = await p.evaluate(m => O.dir(m), b.mid);
    ok('only the name in the record changed', rec.name === 'Sam Okafor' && rec.email === 'sam.member@example.com' && rec.crew === 'card1' && rec.shares.join() === 'bk1', rec);
    ok('the member’s open page shows both new names by itself', await until(async () => { await b.page.evaluate(() => O.pull()); const r = await rows(b); return r.includes('Sam Okafor (you)') && r.includes('Robin Hale-Moss'); }), await rows(b));
    // another device changes the name while one is being typed: the sheet under it is drawn again and takes nothing
    await member(a, b.mid); await tap(p, 'Change name'); await sheetIs(p, 'Change name'); await p.fill('#org-member-name', 'Sam'); const other = n => p.evaluate(async ([m, n]) => { await O.team.admin.named(m, n); await O.settle(); }, [b.mid, n]);
    await other('Sam Elsewhere'); await sleep(200); await p.keyboard.type(' Typed'); const under = () => p.locator('.sheet').first().locator('h2').first().innerText();
    ok('a name changed elsewhere draws the sheet beneath again, and what is being typed goes on', (await p.inputValue('#org-member-name')) === 'Sam Typed' && (await under()) === 'Sam Elsewhere', [await p.inputValue('#org-member-name'), await under()]);
    ok('nothing is said of a crew card where none is found by the name', (await p.locator('#org-member-name-hint').innerText()) === 'Everyone in the team sees it.');
    await tap(p, 'Cancel'); await p.locator('.sheet button', { hasText: 'Change pages' }).focus(); await other('Sam Okafor'); await sleep(200);
    ok('…and a button with the focus in that sheet keeps it', (await under()) === 'Sam Okafor' && await p.evaluate(() => document.activeElement.textContent) === 'Change pages', await p.evaluate(() => document.activeElement.outerHTML.slice(0, 120))); await shut(p);
    // an invited person, and a name too long
    const inv = await p.evaluate(() => O.team.admin.invite({ email: 'kit.invited@example.com', name: '', pages: ['bookings'] }).then(r => r.mid));
    await onTeam(a); await until(async () => (await rows(a)).includes('kit.invited@example.com')); await member(a, inv); await tap(p, 'Change name'); await sheetIs(p, 'Change name'); await p.fill('#org-member-name', 'Kit Lane'); await tap(p, 'Save'); await sheetIs(p, 'Kit Lane'); await shut(p);
    ok('somebody invited and not in yet can be named', (await rows(a)).includes('Kit Lane'));
    const cut = await p.evaluate(async m => { await O.team.admin.named(m, 'k'.repeat(79) + '\u{1F600}'); const n = O.dir(m).name; await O.team.admin.named(m, 'Kit Lane'); return n; }, inv);
    ok('a name too long is cut to what the record takes, never in the middle of a character', cut === 'k'.repeat(79), cut.length);
    const gone = await p.evaluate(async m => { await O.team.admin.uninvite(m); return O.team.admin.named(m, 'X').then(() => 'done', e => e.code); }, inv);
    ok('nobody who is not in the team any more can be named', gone === 'not-found', gone);
    // no record for them on this device: the address the server holds stays
    const bare = await p.evaluate(async m => {
      await O.settle(); const x = O.team._, k = x.ridKey.get('dir:' + m), row = x.rows.get(k); x.ridKey.delete('dir:' + m); x.rows.delete(k);
      await O.team.admin.named(m, 'Sam O.'); await O.settle(); await O.pull(); return { n: O.dir(m), left: O.team.pending().n, was: !!row };
    }, b.mid);
    const his = await until(async () => { await b.page.evaluate(() => O.pull()); const r = await b.page.evaluate(m => O.dir(m), b.mid); return r && r.name === 'Sam O.' && r; }, 8000);
    ok('named on a device that has not had their record, their address and the rest of it stay', his && his.email === 'sam.member@example.com' && his.crew === 'card1' && bare.left === 0, [bare, his]);

    /* ---- chat, and the places that show a person ---- */
    await onTeam(b); const box = '.org-chat-slot .org-input'; await b.page.waitForSelector(box);
    await b.page.click(box); await b.page.keyboard.type('Morning @Rob'); await b.page.waitForSelector('.org-mentions:not([hidden]) [role=option]'); await b.page.keyboard.press('Enter'); await b.page.keyboard.type('and all'); await b.page.keyboard.press('Control+Enter');
    await until(() => b.page.evaluate(async m => { await O.settle(); return (await O.sync.room(O.team, 'g')).some(x => !x.pending && x.mentions.includes(m)); }, a.mid));
    await p.waitForSelector('.org-chat-slot .org-msg'); const whoIn = async d => (await d.page.locator('.org-chat-slot .org-msg').first().innerText());
    ok('the chat shows who wrote', /Sam O\./.test(await whoIn(a)), await whoIn(a));
    await p.evaluate(async m => { await O.team.admin.named(m, 'Samira Okafor'); }, b.mid);
    ok('an open chat shows the new name at once', await until(async () => /Samira Okafor/.test(await whoIn(a)), 4000), await whoIn(a));
    await p.evaluate(m => O.team.admin.named(m, 'Robyn Hale'), a.mid); await p.evaluate(() => O.settle());
    await until(() => b.page.evaluate(async m => { await O.pull(); return O.team.member(m).name === 'Robyn Hale'; }, a.mid));
    // an old message is edited: its mention, written under the old name, is kept
    const thread = '.org-chat-sheet'; await b.page.evaluate(() => window.vdexTeam.openChat({ room: 'g' })); await b.page.waitForSelector(thread + ' .org-msg-more', { state: 'attached' });
    await b.page.evaluate(t => document.querySelector(t + ' .org-msg-more').click(), thread); await b.page.waitForSelector(thread + ' [role=menuitem]');
    await b.page.evaluate(t => [...document.querySelectorAll(t + ' [role=menuitem]')].find(x => x.textContent === 'Edit').click(), thread);
    await b.page.fill(thread + ' .org-input', (await b.page.inputValue(thread + ' .org-input')) + ' today'); await b.page.locator(thread + ' button', { hasText: /^Save$/ }).click();
    const edited = await until(() => b.page.evaluate(async () => { await O.settle(); const m = (await O.sync.room(O.team, 'g')).find(x => / today$/.test(x.text)); return m && !m.pending && { text: m.text, mentions: m.mentions }; }));
    ok('editing a message written under an older name keeps whom it mentions', edited && edited.mentions.join() === a.mid && /@Robin Hale-Moss/.test(edited.text), edited);
    await b.page.evaluate(t => document.querySelector(t + ' .org-msg-more').click(), thread); await b.page.waitForSelector(thread + ' [role=menuitem]');
    await b.page.evaluate(t => [...document.querySelectorAll(t + ' [role=menuitem]')].find(x => x.textContent === 'Edit').click(), thread);
    await b.page.fill(thread + ' .org-input', 'Morning all, later'); await b.page.locator(thread + ' button', { hasText: /^Save$/ }).click();
    const fewer = await until(() => b.page.evaluate(async () => { await O.settle(); const m = (await O.sync.room(O.team, 'g')).find(x => / later$/.test(x.text)); return m && !m.pending && { mentions: m.mentions }; }));
    ok('…and with that mention taken out of the text, it names nobody', fewer && fewer.mentions.length === 0, fewer); await shut(b.page);
    const page = await until(async () => { const t = await p.locator('#page').innerText(); return /Robyn Hale/.test(t) && t; }), av = await until(() => p.locator('.org-av-slot').innerText().then(t => /Robyn Hale/.test(t) && t), 8000);
    ok('Availability names them, and no old name or address stands in its place', !!av && /Samira Okafor/.test(av) && !/Hale-Moss|@example/.test(av), av);
    ok('…nor anywhere on the Team page but in what was typed and the activity log’s words', !/robin\.starter@|sam\.member@/.test(String(page)), page);
    await onTeam(a); await p.locator('.org-activity [data-act-show]').click(); await p.waitForSelector('.org-activity [data-act-list] li');
    const log = await p.locator('.org-activity [data-act-list] li').allInnerTexts();
    ok('the activity log says who, in entries from before too, by the name they have now; and that a name was changed', log.some(l => /Robyn Hale/.test(l) && /changed .*name/.test(l)) && log.some(l => /Samira Okafor/.test(l)) && !log.some(l => /^robin\.starter@/.test(l)), log);

    /* ---- a freelancer, who is given the names of those who wrote in a booking's chat ---- */
    await until(async () => { await b.page.evaluate(() => O.pull()); return p.evaluate(async () => { await O.pull(); return O.team.rolesReady; }); }, 30000);
    await p.evaluate(async () => { O.store.upsert('crew', { id: 'cfree', name: 'Lee Free', role: 'Gaffer' }); O.store.upsert('bookings', { id: 'bkquay', title: 'Quay film', status: 'confirmed', date: '2031-02-01', crew: ['cfree'] }); await O.settle(); });
    const f = await join(org, a, browser, 'lee.free@example.com', 'Lee Free', { pages: [], role: 'freelancer' }); all.push(f);
    await p.evaluate(m => O.team.admin.link(m, { crew: 'cfree' }), f.mid); await p.evaluate(() => O.settle());
    await b.page.evaluate(async () => { await O.pull(); const room = 'b.' + O.team._.ridKey.get('booking:bkquay'); await O.outbox.message(O.team, { room, text: 'Call is at seven', mentions: [] }); await O.settle(); });
    const share = async () => { await p.evaluate(async () => { O.team._.shareAt = 0; await O.pull(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); }); await f.page.evaluate(async () => { await O.pull(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); }); return f.page.evaluate(() => O.team.sharedChats().map(c => c.who)); };
    const saw = async n => until(async () => (await share()).some(w => w[b.mid] === n), 25000);
    ok('a freelancer is given the writer’s name with a booking’s chat', await saw('Samira Okafor'), await f.page.evaluate(() => O.team.sharedChats()));
    await p.evaluate(async m => { await O.team.admin.named(m, 'Sam Okafor'); await O.settle(); }, b.mid);
    ok('…and the new one after a change', await saw('Sam Okafor'), await f.page.evaluate(() => O.team.sharedChats()));
    await onTeam(a); await member(a, f.mid); ok('a freelancer’s row has Change name too', (await p.locator('.sheet button', { hasText: 'Change name' }).count()) === 1);
    // their calendar feed finds their bookings by their name where their device has it: said in the sheet
    const hint = async (chat, name = '') => { await shut(p); await p.evaluate(async ([m, chat]) => { await O.team.admin.role(m, { role: 'freelancer', chat }); await O.settle(); }, [f.mid, chat]); await onTeam(a); await member(a, f.mid); await tap(p, 'Change name'); await sheetIs(p, 'Change name'); if (name) { await p.fill('#org-member-name', name); await tap(p, 'Save'); await sheetIs(p, name); await p.evaluate(() => O.settle()); return ''; } return p.locator('#org-member-name-hint').innerText(); };
    const quiet = await hint(false), warned = await hint(true);
    ok('a freelancer in the team’s chat: the sheet says their calendar feed goes by the name', quiet === 'Everyone in the team sees it.' && /Their calendar feed finds their bookings by it, so keep it the same as on their crew card\./.test(warned), [quiet, warned]);
    const feed = () => f.page.evaluate(async () => { await O.pull(); const m = await import('./js/org/feed.js'); return (m.textFor(O.team, { title: true }).match(/BEGIN:VEVENT/g) || []).length; });
    await share(); const had = await until(async () => (await feed()) === 1); await hint(true, 'Lee Freeman'); const lost = await until(async () => (await feed()) === 0); await hint(true, 'Lee Free'); const back = await until(async () => (await feed()) === 1);
    ok('…which is so: another name empties their feed, and the card’s name fills it again', had && lost && back, [had, lost, back]); await shut(p);

    /* ---- two of the admin's devices, both offline ---- */
    const a2 = await newDevice(browser, 'index.html#team=join'); all.push(a2); await sheetIs(a2.page, 'Join a team'); await signIn(org, a2, 'robin.starter@example.com');   // (their own team: it asks to be let in at once)
    await p.evaluate(async () => { for (let i = 0; i < 60; i++) { await O.pull(); const n = O.team.notices().find(x => x.kind === 'join' && !x.seen); if (n) return O.team.admin.admit(n.req); await new Promise(r => setTimeout(r, 200)); } });
    await a2.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await ready(a2); await a2.page.evaluate(() => O.pull());
    const meet = async (one, two) => {
      for (const d of [a, a2]) { await d.page.evaluate(() => O.pull()); await d.ctx.setOffline(true); }
      await one(); await two();
      const here = await a2.page.evaluate(m => [O.team.member(m).name, O.team.pending().n], b.mid);
      await a.ctx.setOffline(false); await until(() => p.evaluate(async () => { await O.pull(); return !O.team.pending().n; })); await a2.ctx.setOffline(false); await until(() => a2.page.evaluate(async () => { await O.pull(); return !O.team.pending().n; })); await p.evaluate(() => O.pull());
      return { here, a: await p.evaluate(m => O.dir(m), b.mid), a2: await a2.page.evaluate(m => O.dir(m), b.mid), conflicts: await a2.page.evaluate(() => O.team.conflicts().map(c => c.rid)) };
    };
    let r = await meet(() => p.evaluate(m => O.team.admin.link(m, { crew: 'card2' }), b.mid), () => a2.page.evaluate(m => O.team.admin.named(m, 'Sam Two'), b.mid));
    ok('offline, a new name shows at once on the device and waits', r.here[0] === 'Sam Two' && r.here[1] === 1, r);
    ok('one device changes the name and another the rest of the record: both are kept, on both', [r.a, r.a2].every(d => d.name === 'Sam Two' && d.crew === 'card2' && d.email === 'sam.member@example.com') && !r.conflicts.length, r);
    r = await meet(() => p.evaluate(m => O.team.admin.named(m, 'Sam First'), b.mid), () => a2.page.evaluate(m => O.team.admin.named(m, 'Sam Second'), b.mid));
    ok('both change the name: one stands on both devices, and the other admin is told in the merge notices', r.a.name === 'Sam Second' && r.a2.name === 'Sam Second' && r.conflicts.includes('dir:' + b.mid), r);

    /* ---- a page whose engine is older: no button, no offer, no error ---- */
    await p.evaluate(() => { const n = O.team.admin.named; O.team.admin.__n = n; delete O.team.admin.named; }); await onTeam(a); await member(a, a.mid);
    ok('under an engine from before this there is no button', (await p.locator('.sheet button', { hasText: 'Change name' }).count()) === 0); await shut(p);
    await p.evaluate(() => { O.team.admin.named = O.team.admin.__n; });

    /* ---- a team already running, whose starter has no name ---- */
    const n = await toName(org, browser, 'noname.admin@example.com', 'Your Name', { width: 1280 }); all.push(n); const q = n.page;
    ok('the sample data’s “Your Name” is not used', (await q.inputValue('#org-person')) === '');
    await profile(n, 'Ada Quill'); await q.fill('#org-name', 'Night Shift'); await tap(q, 'Continue'); await typeKey(n); await q.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(q); await ready(n); await q.evaluate(() => O.settle()); await onTeam(n);
    ok('a start with the name left empty goes through, and their address shows as before', (await rows(n)).join() === 'noname.admin@example.com (you)', await rows(n));
    ok('the Team page then offers it once, at its top, in words', /Your team sees your email address, because you have not added your name\./.test(await q.locator(OFFER).innerText()) && await q.evaluate(s => !!(document.querySelector(s).compareDocumentPosition(document.querySelector('.org-group')) & 4), OFFER));
    if (shots) { for (const [w, scheme] of [[1280, 'dark'], [375, 'light'], [375, 'dark']]) { await q.setViewportSize({ width: w, height: 860 }); await q.emulateMedia({ colorScheme: scheme }); await sleep(300); await q.screenshot({ path: `${shots}/name-offer-${w}-${scheme}.png` }); } await q.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' }); await sleep(300); await q.screenshot({ path: `${shots}/name-offer-375-forced.png` }); await q.emulateMedia({ forcedColors: 'none' }); }
    await q.setViewportSize({ width: 375, height: 800 });
    const fit = await q.evaluate(s => { const o = document.querySelector(s); return { over: document.documentElement.scrollWidth - innerWidth, btn: [...o.querySelectorAll('button')].map(b => Math.round(b.getBoundingClientRect().height)) }; }, OFFER);
    ok('it fits a phone’s width, with buttons a finger can press', fit.over <= 0 && fit.btn.every(h => h >= 44), fit);
    await q.locator(OFFER + ' button', { hasText: 'Not now' }).focus(); await q.keyboard.press('Enter'); await until(async () => !(await q.locator(OFFER).count()));
    ok('Not now takes it away, and the focus goes to the page’s title', (await q.locator(OFFER).count()) === 0 && await until(() => q.evaluate(() => document.activeElement.tagName === 'H1'), 2000), await q.evaluate(() => document.activeElement.outerHTML.slice(0, 120)));
    await again(n); await onTeam(n); await sleep(300);
    ok('…for good on this device: not after a reload either', (await q.locator(OFFER).count()) === 0);
    await member(n, await q.evaluate(() => O.team.me.mid)); ok('…while Members still has it, as Add your name', (await q.locator('.sheet button', { hasText: 'Add your name' }).count()) === 1); await shut(q);
    await q.evaluate(() => { localStorage.removeItem('logi-team-name'); }); await again(n); await profile(n, 'Ada Quill'); await onTeam(n);
    await q.locator(OFFER + ' button', { hasText: 'Add your name' }).click(); await sheetIs(q, 'Your name');
    ok('Add your name opens with the name from their own profile', (await q.inputValue('#org-member-name')) === 'Ada Quill', await q.inputValue('#org-member-name'));
    await q.keyboard.press('Enter'); await noSheet(q); await q.evaluate(() => O.settle());
    ok('…and one press more saves it: the offer goes, the name shows, the focus is on the page’s title', (await q.locator(OFFER).count()) === 0 && (await rows(n)).join() === 'Ada Quill (you)' && await until(() => q.evaluate(() => document.activeElement.tagName === 'H1'), 2000), [await rows(n), await q.evaluate(() => document.activeElement.outerHTML.slice(0, 120))]);
    await q.evaluate(() => { localStorage.setItem('logi-team-name', 'x'); return O.space.remove(); });
    ok('with the team off the device, its mark goes too', (await q.evaluate(() => localStorage.getItem('logi-team-name'))) === null);

    ok('no script errors', all.every(d => !d.errors.length), all.map(d => d.errors));
  } finally { await browser.close(); await org.stop(); }
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
