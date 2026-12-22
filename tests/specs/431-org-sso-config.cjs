// Vdex for Organisations, setting up company sign-in (B6, B2), through the real routes of the real Worker in workerd,
// with stand-ins for the companies' providers and the DNS: who may, and with whose signature; what is checked before a
// setup is kept, and checked again once the provider has answered; the draft beside the live setup, the test, turning on
// and off, the secret and the redirect address; what still works once Enterprise is over; what the admins are told when
// the provider stops working. Then what a team keeps of it and what goes with the team. The routing number its addresses carry, which says nothing and
// leads back to the team; new devices let in by an admin for as long as company sign-in is on; hand-backs that ran out;
// everything of it gone at once when the team is deleted; and the words of the emails to the admin.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const { mockIdp, visit } = require(path.join(REPO, 'tests/org-mock-idp.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, ridKeptMs: 0, domainCheckMs: 0, ssoAskMs: 0, ssoMailsTeamDay: 1000, policyCacheMs: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const OKTA = { setup: { provider: 'okta', issuer: 'https://acme.okta.com', clientId: '0oa1b2c3d4' }, meta: { issuer: 'https://acme.okta.com' }, secret: 'a-client-secret' };

// The setup, on a team of its own.
async function setups({ org, ada, other, test, peek, idps, txt, asked, during }) {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const { proto, keys, log } = org.K, P = '/t/' + ada.tid + '/sso', DAY = 86400e3; let r;
  const idp = o => { const i = mockIdp({ now: org.now, ...o }); idps.push(i); return i; }, sha = async t => keys.b64u.enc(await keys.sha256(keys.utf8(t)));
  const err = (a, code, why) => a.status === proto.ERR[code] && a.body.error === code && (why === undefined || a.body.why === why);
  const get = async (p = ada) => (await p.api('GET', P)).body;
  // One signed act. `signs`: what the signature says instead; `by`, `t`: whose, and for which team; `at`: when.
  const body = async (p, what, fields = {}, { signs, by = p, t = ada.tid, at = org.now() } = {}) => {
    const said = { do: what, ...fields, ...signs }; if (said.secret !== undefined) said.secret = await sha(said.secret);
    return { do: what, ...fields, at, sig: await by.dev.sign('policy', { t, sso: said, at }) };
  };
  // (`on` names the draft an admin sees now, unless told otherwise; `entry`: its line in the activity log)
  const seenNow = async () => ((await get()).next || {}).v || 'none';
  const act = async (what, fields = {}, over = {}) => { const p = over.as || ada, f = what === 'on' && !own(fields, 'v') ? { v: await seenNow(), ...fields } : fields; return p.api('POST', P, { ...(await body(p, what, f, over)), ...(over.entry ? { act: over.entry } : {}) }); };
  const typed = (i, more = {}) => { const { provider, ...s } = i.setup; return { ...s, ...(provider === 'google' ? {} : { secret: i.secret }), ...more }; }; // eslint-disable-line no-unused-vars
  const save = (i, more, over) => act('save', typed(i, more), over);
  // A sign-in's start for a test, as a device signs it.
  const trying = async (p = ada, more = {}, over = {}) => { const at = over.at || org.now(), { email = '', again = '', back = 'web' } = more; return p.api('POST', P, { do: 'test', device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: 'web', ...over.device }, back, at, proof: await p.dev.sign('sso', { email, did: p.did, at, back, kind: 'web', again }), ...more, ...over.body }); };
  // The provider's answer, by the real way back once that is built (sso.mjs), else by the harness's own.
  const built = (await test('ask', { tid: ada.tid, op: 'ssoBack', body: { b: {} } })).body.error !== 'not-ready';
  const answer = async v => {
    if (!built) return (await test('sso', { tid: ada.tid, answer: { state: v.state, path: v.path, code: v.code, iss: v.iss, error: v.error } })).body;
    const back = await org.fetch(v.at.replace(/^https:\/\/[^/]+/, ''), { ip: ada.ip }), to = back.headers.get('location') || ''; return { test: /#team=sso\.(t$|x\.)/.test(to), why: (/#team=sso\.x\.(.+)$/.exec(to) || ['', ''])[1] };
  };
  const tested = async (i, more, p) => { const s = await trying(p, more); if (s.status !== 200) return s; const v = await visit(s.body.url, [i]); return v.refused ? v : answer(v); };
  const secrets = []; let mails = org.mail.length; const subjects = async () => { await org.alarm({ team: ada.tid }); await org.settle(); const l = org.mail.slice(mails).filter(m => m.to === ada.email).map(m => m.subject); mails = org.mail.length; return l; };
  const prove = async (p, domain) => { const at = org.now(); let d = await p.api('POST', '/t/' + p.tid + '/domains', { do: 'add', domain, at, sig: await p.dev.sign('policy', { t: p.tid, domains: { do: 'add', domain }, at }) }); txt.set('_vdex-challenge.' + domain, '"' + d.body.domains[domain].record.text + '"'); d = await p.api('POST', '/t/' + p.tid + '/domains', { do: 'check', domain }); return d.status; };
  const unprove = async (p, domain) => { const at = org.now(); return (await p.api('POST', '/t/' + p.tid + '/domains', { do: 'remove', domain, at, sig: await p.dev.sign('policy', { t: p.tid, domains: { do: 'remove', domain }, at }) })).status; };

  /* ------------------------------------------------------ who may ------------------------------------------------------ */
  await org.hooks({ ent: true });
  const joinAs = async email => { const p = await org.person(email); p.reads = proto.ADMINS_READS; const inv = await ada.invite(email, ['bookings']); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'auto'); await p.joined(); await p.sync(); return p; };
  await ada.sync(); const bea = await joinAs('bea@setup.example'), cal = await joinAs('cal@setup.example');
  r = [await bea.api('GET', P), await act('draft', { provider: 'okta' }, { as: bea }), await trying(bea), await other.api('GET', P), await org.fetch('/org' + P)];
  ok('the setup is an admin\'s alone: a member, another team\'s admin and nobody at all are refused, to read it, change it or test it', r.slice(0, 4).every(a => a.status === 403) && r[4].status === 401, J(r));
  r = await ada.api('GET', P);
  ok('an admin reads it: nothing yet, new devices not let in one by one, no domain, no Google', r.status === 200 && J(r.body) === J({ ent: true, strict: false, domains: [], google: false, live: null, next: null, test: null, fail: null, links: [], recent: false }), J(r.body));
  await org.hooks({ ent: false }); r = [await act('draft', { provider: 'okta' }), await act('save', {}), await act('on'), await trying()];
  ok('without Enterprise nothing is drafted, saved, tested or turned on (402)', r.every(a => err(a, 'enterprise')), J(r)); await org.hooks({ ent: true });
  const okta = idp({ provider: 'okta' }); secrets.push(okta.secret);
  r = [await act('draft', { provider: 'auth0' }), await act('draft', { provider: 'constructor' }), await act('draft', { provider: 'google' }), await act('save', { clientId: 'x', issuer: okta.issuer, secret: 'y' }), await act('on'), await act('off'), await trying()];
  ok('a provider that is not one, or not yet, is refused; so is Google while Vdex has no client there; nothing is saved, tested or turned on before one is chosen', err(r[0], 'bad-request', 'provider') && err(r[1], 'bad-request', 'provider') && err(r[2], 'not-ready') && err(r[3], 'not-found') && err(r[4], 'not-found') && r[5].status === 200 && err(r[6], 'not-found'), J(r));

  /* --------------------------------------------------- the signature --------------------------------------------------- */
  const good = await body(ada, 'draft', { provider: 'okta' });
  r = [await act('draft', { provider: 'okta' }, { signs: { provider: 'entra' } }), await act('draft', { provider: 'okta' }, { signs: { do: 'on' } }), await act('draft', { provider: 'okta' }, { by: bea }), await act('draft', { provider: 'okta' }, { t: other.tid })];
  ok('an act is what the admin\'s device signed, for this team, and nothing else (forbidden)', r.every(a => err(a, 'forbidden')), J(r));
  r = [await act('draft', { provider: 'okta' }, { at: org.now() - 11 * 60e3 }), await act('draft', { provider: 'okta' }, { at: org.now() + 11 * 60e3 }), await ada.api('POST', P, { ...good, extra: 1 }), await ada.api('POST', P, { do: 'draft', provider: 'okta' }), await ada.api('POST', P, { ...good, do: 'toString' })];
  ok('…signed now: one from a clock ten minutes out is refused (clock); an unsigned one, one with more in it, or no act at all is not read', err(r[0], 'clock') && err(r[1], 'clock') && r.slice(2).every(a => err(a, 'bad-request')), J(r));
  r = await ada.api('POST', P, good); const first = r.body.next, again = await ada.api('POST', P, good), old = await act('draft', { provider: 'entra' }, { at: good.at - 1 });
  ok('a provider is chosen, and the redirect address to paste there is shown at once; the same words a second time, or older ones, are refused (replay)', r.status === 200 && first.provider === 'okta' && /^https:\/\/vdex\.crowmade\.app\/org\/sso\/callback\/[0-9a-f]{32}$/.test(first.redirect) && first.saved === false && first.secret === false && err(again, 'replay') && err(old, 'replay') && first.by === ada.did, J([r, again, old]));
  const rid = (await peek(ada)).rid; ok('…the team has its routing number from then on, and the address does not show it', /^[0-9a-f]{32}$/.test(rid) && !first.redirect.includes(rid));

  /* ----------------------------------------------- what a save is held to ----------------------------------------------- */
  r = await save(okta); ok('nothing is saved while the team lets new devices in by itself (strict-needed)', err(r, 'strict-needed') && okta.hits.discovery === 0, J(r));
  await ada.sync(); await ada.post('settings', { admit: 'strict' });
  r = await save(okta); ok('…nor before a company domain is proven (domain-proof)', err(r, 'domain-proof') && okta.hits.discovery === 0, J(r));
  await prove(ada, 'acme.example'); r = await get();
  ok('…both of which an admin sees', r.strict === true && J(r.domains) === J(['acme.example']), J(r));
  const O = idp({ provider: 'okta' }), bad = async (hostile, more) => { O.hostile = hostile; const a = await save(O, more); O.hostile = {}; return a.status === 400 && a.body.error === 'bad-request' ? a.body.why : J(a); };
  const elsewhere = 'https://evil.example';
  r = [await bad({ discovery: { issuer: elsewhere } }), await bad({ discovery: { token_endpoint: elsewhere + '/token' } }), await bad({ discovery: { authorization_endpoint: elsewhere + '/a' } }), await bad({ discovery: { jwks_uri: elsewhere + '/k' } }), await bad({ discovery: { response_types_supported: ['id_token'] } }), await bad({ discovery: { code_challenge_methods_supported: ['plain'] } }), await bad({ status: { discovery: 500 } }), await bad({ status: { discovery: 302 } })];
  ok('the provider\'s own document is read and must fit: its issuer, its addresses, a code flow with PKCE, and an answer at all', J(r) === J(['discovery-issuer', 'discovery-origin', 'discovery-origin', 'discovery-origin', 'discovery-support', 'discovery-support', 'unreachable', 'unreachable']), J(r));
  const before = asked.length;
  r = [await bad({}, { issuer: 'http://' + new URL(O.issuer).host }), await bad({}, { issuer: 'https://10.0.0.1' }), await bad({}, { issuer: 'https://login.microsoftonline.com/common/v2.0' }), await bad({}, { clientId: '' }), await bad({}, { secret: 'a b' }), await bad({}, { tenant: 'common' }), await bad({}, { auth: 'none' }), await bad({}, { secretEnds: -1 })];
  ok('what cannot be right is refused before anybody is asked, each by its own word', J(r) === J(['issuer', 'issuer', 'provider-kind', 'client', 'secret', 'setup', 'client', 'setup']) && asked.length === before && (await get()).next.saved === false, J(r));
  const { secret, ...bare } = typed(O); r = await act('save', bare);
  ok('a first save needs the client secret (why secret)', !!secret && err(r, 'bad-request', 'secret'), J(r));
  r = await act('save', typed(okta), { signs: { secret: 'another' } }); ok('…and the signature covers it', err(r, 'forbidden'), J(r));

  /* ---------------------------------------- checked again once the provider answered ---------------------------------------- */
  const whileAsked = async (f, undo) => { during(f); const a = await save(okta); during(null); if (undo) await undo(); return a; };
  const promote = async mid => { await ada.sync(); const e = await ada.entry('admins', { mid, admin: true }), next = await log.reduce(ada.state, e), m = ada.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = []; for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did }); const a = await ada.api('POST', '/t/' + ada.tid + '/log', { prev: ada.state.head, entries: [e], wraps: await ada.wraps(list, next) }); if (a.status === 200) await ada.take([e]); return a; };
  r = [await whileAsked(async () => { await ada.sync(); await ada.post('settings', { admit: 'auto' }); }, async () => { await ada.post('settings', { admit: 'strict' }); }),
    await whileAsked(() => unprove(ada, 'acme.example'), () => prove(ada, 'acme.example')),
    await whileAsked(() => org.hooks({ ent: false }), () => org.hooks({ ent: true })),
    await whileAsked(async () => { await org.fetch('/_test/sso', { method: 'POST', body: { tid: ada.tid, rid: true } }); await act('discard'); }, () => act('draft', { provider: 'okta' }))];
  ok('while the provider is being asked, new devices let in by themselves again, the domain gone, Enterprise over, or the draft taken away: nothing is written', err(r[0], 'strict-needed') && err(r[1], 'domain-proof') && err(r[2], 'enterprise') && err(r[3], 'conflict') && (await get()).next.saved === false, J(r));
  const up = await promote(bea.mid); await bea.sync(); during(async () => { await ada.sync(); await ada.post('admins', { mid: bea.mid, admin: false, pages: ['bookings'] }); }); r = await save(okta, {}, { as: bea }); during(null);
  ok('…nor for somebody who is no longer an admin by then', up.status === 200 && err(r, 'forbidden') && (await get()).next.saved === false, J([up, r]));

  /* ------------------------------------------------- the draft, and the test ------------------------------------------------- */
  const cfgOf = v => v && v.redirect.split('/').pop();
  r = await save(okta, { clientId: 'mistyped' }); const c0 = cfgOf(r.body.next), wrong = await tested(okta), c1 = cfgOf((r = await save(okta)).body.next);
  ok('a mistyped client id is put right, and the redirect address stays the one already pasted', r.status === 200 && c0 === c1 && wrong.refused === true && r.body.next.saved === true && r.body.next.secret === true && r.body.next.issuer === okta.issuer && r.body.live === null, J([r.body, c0, c1, wrong]));
  const kept = await peek(ada);
  ok('the secret is kept sealed, and is in no answer', !!kept.ssoNext.secret && !J(kept).includes(okta.secret) && !JSON.stringify(r.body).includes(okta.secret) && !JSON.stringify(r.body).includes(kept.ssoNext.secret), J(kept.ssoNext));
  r = await act('on'); ok('it cannot be turned on before a test (why test)', err(r, 'bad-request', 'test'), J(r));
  r = [await trying(ada, {}, { device: { did: bea.did } }), await trying(ada, {}, { device: { dh: bea.dev.pub.dh } }), await trying(ada, {}, { body: { proof: 'A'.repeat(86) } }), await trying(ada, {}, { at: org.now() - 11 * 60e3 }), await trying(ada, { back: 'desktop' }), await trying(ada, { again: 'x' }), await trying(ada, {}, { body: { email: 'other@acme.example' } })];
  ok('a test is started by the admin\'s own device, which signs for it', r.slice(0, 3).every(a => err(a, 'forbidden')) && err(r[3], 'clock') && err(r[4], 'bad-request') && err(r[5], 'bad-request') && err(r[6], 'forbidden'), J(r));
  r = await trying(ada, { email: 'jo@acme.example' }); const u = new URL(r.body.url || 'https://none.example'), q = u.searchParams;
  ok('it says where to go: the provider\'s own address and its host, the setup\'s redirect address, half the team\'s session as the oldest sign-in, and no secret', r.status === 200 && r.body.host === new URL(okta.issuer).host && u.origin === okta.issuer && cfgOf({ redirect: q.get('redirect_uri') }) === c1 && q.get('login_hint') === 'jo@acme.example' && q.get('max_age') === String(proto.SESSION.dflt * 43200) && q.get('state').startsWith(rid + '.') && !u.href.includes(okta.secret), J(r));
  r = [new URL((await trying(ada, { again: 'fresh' })).body.url).searchParams, new URL((await trying(ada, { again: 'other', email: 'jo@acme.example' })).body.url).searchParams];
  ok('…again: with a new sign-in there, or another account', r[0].get('prompt') === 'login' && r[1].get('prompt') === 'login', J(r.map(String)));

  const idBefore = await org.peek({ mailbox: (await org.peek({ name: 'jo@acme.example' })).ah });
  okta.person.email = 'jo@elsewhere.example'; r = await tested(okta); let g = await get();
  ok('somebody at another company\'s address does not pass it (why domain), and an admin sees that', r.test === true && r.why === 'domain' && g.test.why === 'domain' && g.test.at > 0 && !g.next.testedAt, J([r, g]));
  okta.person.email = 'jo@acme.example'; okta.person.claims = { vdex_session_days: 7 }; r = await tested(okta); g = await get(); const after = await peek(ada);
  ok('somebody at the team\'s domain passes it, who need not be the admin: their address and the company\'s session length are shown', r.test === true && r.why === '' && g.test.email === 'jo@acme.example' && g.test.days === 7 && g.test.by === ada.did && g.next.testedAt === g.test.at && g.next.testedBy === ada.did && !g.test.why, J([r, g]));
  ok('…and it lets nobody in: no link, no hand-back, nothing at that address\'s Mailbox, and the address is kept sealed', after.ssoIds.length === 0 && after.ssoback.length === 0 && g.live === null && J(await org.peek({ mailbox: (await org.peek({ name: 'jo@acme.example' })).ah })) === J(idBefore) && !JSON.stringify(after.ssoTest).includes('acme'), J([after.ssoTest, idBefore]));
  const T1 = await trying(), v1 = await visit(T1.body.url, [okta]); await save(okta, { secretEnds: org.now() + 90 * DAY }); r = await answer(v1); g = await get();
  ok('a draft saved again while its test is on its way has not been tested by it, nor by the one before', r.why === 'off' && !g.next.testedAt && err(await act('on'), 'bad-request', 'test'), J([r, g]));
  const T2 = await visit((await trying()).body.url, [okta]); during(Object.assign(() => save(okta, { secretEnds: org.now() + 90 * DAY }), { at: 'token' })); r = await answer(T2); g = await get();
  ok('…nor one saved while the provider was being asked about the code', r.why === 'off' && g.test === null && !g.next.testedAt, J([r, g]));
  ok('…its secret\'s end is kept for the reminder', g.next.secretEnds > org.now(), J(g.next));

  /* ------------------------------------------------------- on ------------------------------------------------------- */
  await tested(okta); const skew0 = org.now() - Date.now(); await org.skew(skew0 + DAY + 60e3); r = await act('on');
  ok('a test is good for a day', err(r, 'bad-request', 'test'), J(r)); await org.skew(skew0);
  // (time does not go back for a signed word: the test above is this moment's)
  await tested(okta); await ada.sync(); await ada.post('settings', { admit: 'auto' }); const notStrict = await act('on'); await ada.post('settings', { admit: 'strict' });
  await unprove(ada, 'acme.example'); const noDomain = await act('on'); await prove(ada, 'acme.example');
  ok('turning it on asks for the rest again: each new device let in by an admin, and a domain that stands', err(notStrict, 'strict-needed') && err(noDomain, 'domain-proof') && (await get()).live === null, J([notStrict, noDomain]));
  await tested(okta); const seen1 = await seenNow(); await save(okta); await tested(okta); const seen2 = await seenNow();
  r = [await act('on', { v: seen1 }), await ada.api('POST', P, await body(ada, 'on')), await act('on', { v: seen2 }, { signs: { v: seen1 } }), await get()];
  ok('…and names the draft the admin saw: one saved and tested by somebody else since is not turned on (conflict), nor one that is not named or not signed for', seen1 !== seen2 && /^[\w-]{22}$/.test(seen2) && err(r[0], 'conflict') && err(r[1], 'bad-request') && err(r[2], 'forbidden') && r[3].live === null && r[3].next.testedAt > 0, J(r));
  await subjects(); r = await act('on'); g = r.body;
  ok('turned on: the draft is the live setup, with who turned it on, and there is no draft', r.status === 200 && g.live && g.live.issuer === okta.issuer && cfgOf(g.live) === c1 && g.live.by === ada.did && g.live.testedAt > 0 && g.next === null && g.test.live === true, J(r));
  ok('…the primary admin is told by email', J(await subjects()) === J(['Company sign-in is on for your team']));
  await ada.sync(); r = await ada.post('settings', { admit: 'auto' }); ok('…and the team cannot go back to letting devices in by itself (sso-strict)', err(r, 'sso-strict'), J(r));
  // Off and to auto at once with on: whichever is first, never both.
  await act('off'); const vOn = await seenNow(), [a1, a2] = await Promise.all([act('on', { v: vOn }), ada.post('settings', { admit: 'auto' })]); await ada.sync(); g = await get();
  ok('turned on and let in by themselves, asked for at the same moment: one of the two', (a1.status === 200) !== (a2.status === 200) && (a1.status === 200 ? g.live && g.strict : !g.live && !g.strict), J([a1.status, a2.status, g]));
  if (!g.strict) await ada.post('settings', { admit: 'strict' }); if (!g.live) { r = await act('on'); ok('(on again)', r.status === 200, J(r)); }

  /* ------------------------------------------------- a draft beside it ------------------------------------------------- */
  const live = J((await peek(ada)).sso); okta.secret = 'a-new~secret'; secrets.push(okta.secret);
  r = await save(okta); g = r.body;
  ok('a new secret for the same app is a draft with the same redirect address; the live setup is as it was', r.status === 200 && cfgOf(g.next) === c1 && cfgOf(g.live) === c1 && !g.next.testedAt && J((await peek(ada)).sso) === live, J(r));
  r = await trying(ada, { live: true }); const oldLive = await answer(await visit(r.body.url, [okta])); g = await get();
  ok('the live one can be tested too, each by what it is: the old secret fails, and the live setup stays', g.test.live === true && oldLive.why === 'client-refused' && g.live && g.fail === null, J([oldLive, g]));
  const T3 = await visit((await trying()).body.url, [okta]); await trying(); r = await answer(T3); g = await get(); const k3 = await peek(ada);
  ok('a test whose place another test has taken is still a test when its answer comes: nothing of it, and never a sign-in through the live setup', r.test === true && r.why === 'off' && !g.test.at && g.fail === null && !g.next.testedAt && k3.ssoback.length === 0 && k3.ssoIds.length === 0, J([r, g, k3.ssoback]));
  const linked = (p, more = {}) => test('sso', { tid: ada.tid, link: p.ah, ...more }), has = (l, p) => l.some(x => x.mid === p.mid);
  r = await tested(okta); await linked(ada); await act('on'); g = await get();
  ok('…tested and turned on, it takes the live one\'s place, and everybody stays linked', r.why === '' && !!g.live && g.next === null && has(g.links, ada), J([r, g]));
  r = [await act('off'), await act('on')]; ok('…as they do when it is turned off and on again', r.every(a => a.status === 200 && has(a.body.links, ada)), J(r));
  await linked(bea, { days: 1 }); r = new URL((await trying(ada, { live: true })).body.url).searchParams.get('max_age');
  ok('a company that lets one person\'s sign-in last a day: the oldest sign-in asked for is half of that, for everybody', r === '43200', J(r));
  const kept2 = typed(okta); delete kept2.secret; r = await act('save', kept2); const c2 = typed(okta, { clientId: 'another-app' }); delete c2.secret; const c3 = typed(idp({ provider: 'okta' })); delete c3.secret;
  ok('for the same app the secret need not be typed again; for another app or issuer it must be, so it never goes there', r.status === 200 && r.body.next.secret === true && err(await act('save', c2), 'bad-request', 'secret') && err(await act('save', c3), 'bad-request', 'secret'), J(r));
  const twin = idp({ provider: 'okta' }), c5 = typed(twin, { clientId: okta.clientId }), c6 = { ...c5 }; delete c6.secret; const c7 = await act('save', c6), c8 = await act('save', c5);
  ok('…also where only the issuer is another and the client id the same; and that is another app, with a redirect address of its own', twin.issuer !== okta.issuer && err(c7, 'bad-request', 'secret') && c8.status === 200 && cfgOf(c8.body.next) !== c1, J([c7, c8]));
  r = await save(okta, { clientId: 'another-app' }); const c4 = cfgOf(r.body.next); ok('…and another app has a redirect address of its own', r.status === 200 && /^[0-9a-f]{32}$/.test(c4) && c4 !== c1, J(r));
  r = await act('discard'); ok('a draft is dropped, the live setup left alone', r.status === 200 && r.body.next === null && !!r.body.live, J(r));

  const ent = idp({ provider: 'entra' }); secrets.push(ent.secret); await act('draft', { provider: 'entra' });
  r = [await act('save', { ...typed(ent), tenant: 'common' }), await act('save', { ...typed(ent), tenant: '9188040d-6c67-4c5b-b112-36a304b66dad' }), await act('save', { ...typed(ent), issuer: ent.issuer })];
  ok('for Entra the company\'s own directory is named, not everybody\'s, nor that of personal accounts', err(r[0], 'bad-request', 'tenant') && err(r[1], 'bad-request', 'personal-tenant') && err(r[2], 'bad-request', 'setup'), J(r));
  const e1 = cfgOf((await save(ent)).body.next); await tested(ent); await save(ent); const e2 = cfgOf((await save(ent, { clientId: require('crypto').randomUUID() })).body.next), e3 = cfgOf((await save(ent)).body.next);
  ok('a redirect address a test has once worked with is never another app\'s', e1 !== e2 && e3 === e2, J([e1, e2, e3]));
  r = await save(ent); const te = await tested(ent); await org.fetch('/_test/sso', { method: 'POST', body: { tid: ada.tid, link: bea.ah } }); const links0 = (await get()).links; await act('on'); g = await get();
  ok('another provider beside a live one: tested and turned on, everybody links again', r.status === 200 && te.why === '' && g.live.provider === 'entra' && links0.some(l => l.mid === bea.mid) && g.links.length === 0, J([r, te, links0, g]));

  /* ----------------------------------------------------- Google ----------------------------------------------------- */
  const goo = idp({ provider: 'google' }); await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: goo.clientId, ORG_GOOGLE_CLIENT_SECRET: goo.secret } }); secrets.push(goo.secret);
  r = await act('draft', { provider: 'google' }); const gc = cfgOf(r.body.next);
  r = [r, await act('save', { hd: 'acme.example', clientId: 'mine' }), await act('save', { hd: 'acme.example', secret: 'mine' }), await act('save', { hd: 'other.example' }), await act('save', { hd: 'acme.example' })];
  ok('Google is used through Vdex\'s own client: a client id or secret typed by an admin is refused, and only a domain the team has proven is taken', r[0].status === 200 && r[0].body.google === true && err(r[1], 'bad-request', 'client') && err(r[2], 'bad-request', 'secret') && err(r[3], 'bad-request', 'hd') && r[4].status === 200 && r[4].body.next.hd === 'acme.example', J(r));
  await other.sync(); await other.post('settings', { admit: 'strict' }); const op = '/t/' + other.tid + '/sso', oat = org.now(); r = await other.api('POST', op, { do: 'draft', provider: 'google', at: oat, sig: await other.dev.sign('policy', { t: other.tid, sso: { do: 'draft', provider: 'google' }, at: oat }) });
  ok('…with one redirect address for every team, the one its owner has registered', cfgOf(r.body.next) === gc && cfgOf((await get()).next) === gc && !JSON.stringify((await peek(ada)).ssoNext).includes(goo.secret), J(r));
  // Two domains proven; the setup names the first, which is then taken away.
  await tested(goo); await prove(ada, 'second.example'); await unprove(ada, 'acme.example'); const goNo = await act('on'); await prove(ada, 'acme.example');
  during(() => unprove(ada, 'acme.example')); const goSave = await act('save', { hd: 'acme.example' }); during(null); g = await get(); await prove(ada, 'acme.example'); await unprove(ada, 'second.example');
  ok('…and the very domain it names must still be proven when it is saved and turned on: another one of the team\'s does not do', err(goNo, 'domain-proof') && err(goSave, 'domain-proof') && J(g.domains) === J(['second.example']) && g.live.provider === 'entra', J([goNo, goSave, g]));
  r = await tested(goo); const goOn = await act('on'); ok('…tested and turned on like any other', r.why === '' && goOn.status === 200 && goOn.body.live.provider === 'google', J([r, goOn]));
  await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: null, ORG_GOOGLE_CLIENT_SECRET: null } }); r = [await trying(ada, { live: true }), await get()];
  ok('…and not while Vdex has no client there', err(r[0], 'not-ready') && r[1].google === false, J(r));

  /* ------------------------------------------- when the provider stops working ------------------------------------------- */
  const any = idp({ provider: 'oidc' }); secrets.push(any.secret); await act('draft', { provider: 'oidc' }); await save(any); r = await tested(any); await act('on'); await subjects(); g = await get();
  ok('any other provider that does OpenID Connect', r.why === '' && g.live.provider === 'oidc', J([r, g]));
  // Somebody signs in through the live setup (an answer that is no test).
  const signsIn = async change => { const s = await test('sso', { tid: ada.tid, start: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: 'web' } }), v = await visit(s.body.url, [any]); if (change) change(v); return test('sso', { tid: ada.tid, answer: { state: v.state, path: v.path, code: v.code, iss: v.iss } }).then(a => a.body); };
  r = await signsIn(v => { v.code = 'made-up'; }); g = await get();
  ok('a made-up code says nothing against the provider', r.test === false && r.why === 'exchange' && g.fail === null, J([r, g]));
  await ada.sync(); const socket = await ada.live(), quiet = await cal.live(), was = any.secret; any.secret = 'changed-at-the-company';
  r = [await signsIn(), await signsIn()]; g = await get(); const told = await subjects(), frame = await socket.wait('domainNotice'), acts = (await ada.api('GET', '/t/' + ada.tid + '/activity')).body.entries.filter(e => e.ev && e.ev.k === 'sso');
  ok('a provider that no longer takes the secret: the admins see it at once and in the activity log, the primary admin has one email, and it stays on', r.every(a => a.why === 'client-refused') && g.fail.why === 'client-refused' && !!g.live && J(told) === J(['Your company sign-in has stopped working']) && !!frame && frame.what === 'sso-failing' && acts.length === 1 && acts[0].ev.w === 'failing' && !quiet.frames.some(f => f.t === 'domainNotice'), J([r, g.fail, told, socket.frames, acts]));
  const framed = () => socket.frames.filter(f => f.t === 'domainNotice').length, frames0 = framed();
  any.secret = was; await signsIn(); const mended = (await get()).fail; any.secret = 'changed-at-the-company'; await signsIn(); g = await get();
  const more = await subjects(), notes = (await ada.api('GET', '/t/' + ada.tid + '/activity')).body.entries.filter(e => e.ev && e.ev.k === 'sso');
  ok('…also when it works in between: shown each time, told once a day', mended === null && g.fail.why === 'client-refused' && J(more) === '[]' && notes.length === 1 && framed() === frames0, J([mended, g.fail, more, notes]));
  any.secret = was; r = await answer(await visit((await trying(ada, { live: true })).body.url, [any])); g = await get();
  ok('…a test of it that passes puts it right too', r.test === true && r.why === '' && g.test.live === true && g.fail === null, J([r, g]));
  any.secret = 'changed-at-the-company'; await signsIn(); g = await get(); const since = g.fail.at; await org.skew(skew0 + DAY); await signsIn(); const next = await subjects(); g = await get(); await org.skew(skew0);
  ok('…once a day, with the day it began', J(next) === J(['Your company sign-in has stopped working']) && g.fail.at === since, J([next, g.fail, since]));
  any.secret = was; await signsIn(); g = await get(); ok('…until a sign-in works again', g.fail === null, J(g.fail)); socket.close(); quiet.close();
  // Its document is read again once a day; what no longer fits is not taken.
  const hits = any.hits.discovery, fresh = async () => { await test('sso', { tid: ada.tid, freshen: true }); return (await peek(ada)).sso; }; let m0 = await fresh(); const none = any.hits.discovery - hits;
  await org.set({ limits: { ssoFreshMs: 0 } }); await org.skew(skew0 + 3 * DAY); any.hostile = { discovery: { token_endpoint: 'https://evil.example/token' } }; const m1 = await fresh(); any.hostile = {}; const m2 = await fresh(); await org.skew(skew0);
  ok('the provider\'s document is read again once it is a day old; one that would not be saved is not taken, and the test still stands for what was tested', none === 0 && J(m1.meta) === J(m0.meta) && m1.metaAt === m0.metaAt && m2.metaAt > m0.metaAt && m2.testedAt === m0.testedAt, J([none, m0, m1, m2]));

  /* ---------------------------------------- off, unlink, remove, also after Enterprise ---------------------------------------- */
  await linked(bea); await save(any); await org.hooks({ ent: false });
  r = [await act('save', typed(any)), await act('draft', { provider: 'okta' }), await act('on'), await trying(ada, { live: true })];
  ok('once Enterprise is over nothing is changed or tested', r.every(a => err(a, 'enterprise')) && !!(await get()).live, J(r));
  r = await signsIn(); ok('…people go on signing in', r.test === false && r.why === '' && r.email === any.person.email, J(r));
  r = await act('discard'); ok('…a draft is dropped', r.status === 200 && r.body.next === null && !!r.body.live, J(r));
  r = await act('unlink', { mid: bea.mid }); const nobody = await act('unlink', { mid: 'm_nobody' });
  ok('…but one person\'s link is taken away', r.status === 200 && r.body.links.length === 0 && err(nobody, 'not-found'), J([r, nobody]));
  await subjects(); r = await act('off'); g = r.body; const offMail = await subjects();
  ok('…and it is turned off: the setup is a draft, still tested, and the primary admin is told', r.status === 200 && g.live === null && g.next.issuer === any.issuer && g.next.testedAt > 0 && J(offMail) === J(['Company sign-in is off for your team']), J([r, offMail]));
  await org.hooks({ ent: true }); r = await act('on'); ok('(on again without another test)', r.status === 200 && !!r.body.live, J(r)); await subjects();
  // On and off over and over: two more emails are left today.
  const waits = async () => (await peek(ada)).mailq.filter(m => /^sso-/.test(m.kind)); await org.set({ limits: { ssoMailsTeamDay: (await peek(ada)).daily.ssoOn + 2 } });
  await act('off'); await act('on'); const lastWord = await subjects(); await act('off'); const quietNow = await subjects(); await act('on'); r = await waits();
  ok('turned off and on over and over: one email with the last word, and past the day\'s few the last word waits for tomorrow, alone', J(lastWord) === J(['Company sign-in is on for your team']) && J(quietNow) === '[]' && r.length === 1 && r[0].kind === 'sso-on' && r[0].due > org.now(), J([lastWord, quietNow, r]));
  await org.skew(skew0 + DAY + 120e3); const tomorrow = await subjects(); await org.skew(skew0); await org.set({ limits: { ssoMailsTeamDay: 1000 } });
  ok('…when it is sent', J(tomorrow) === J(['Company sign-in is on for your team']) && (await waits()).length === 0, J(tomorrow));
  // What an admin does is in the activity log, sealed by their device.
  const box = keys.b64u.enc(await keys.boxSeal({ magic: proto.ACT.magic, n: 1, to: (await keys.newActKey()).pub, info: proto.ACT.info, aad: 'a', plain: new Uint8Array(proto.padSizes(proto.LIMITS.activitySealed)[0] - 101).fill(32) }));
  const lines0 = async () => (await ada.api('GET', '/t/' + ada.tid + '/activity')).body.entries.filter(e => e.ct && e.by === ada.did).length, had = []; let from = await lines0();
  for (const f of [() => save(any, {}, { entry: box }), () => act('discard', {}, { entry: box }), () => act('off', {}, { entry: box }), () => act('on', {}, { entry: box }), () => save(any, { secret: 'a b' }, { entry: box }), () => act('on', { v: 'none' }, { entry: box })]) { const a = await f(), to = await lines0(); had.push([a.status, to - from]); from = to; }
  ok('what an admin does to the setup is a line in the activity log from their device, and what was refused is not', J(had.map(h => h[1])) === J([1, 1, 1, 1, 0, 0]) && had.slice(0, 4).every(h => h[0] === 200) && had.slice(4).every(h => h[0] !== 200), J(had));
  await org.hooks({ ent: false });
  await linked(bea); await subjects(); const held = await peek(ada); r = await act('clear'); const gone = await peek(ada);
  ok('…and removed: the setup and its secret, the test, the provider\'s keys and every link go; the routing number stays; the primary admin is told', r.status === 200 && gone.sso === null && gone.ssoNext === null && gone.ssoTest === null && gone.ssoFail === null && held.jwks.length > 0 && gone.jwks.length === 0 && held.ssoIds.length === 1 && gone.ssoIds.length === 0 && gone.rid === rid && J(await subjects()) === J(['Company sign-in is off for your team']), J([r, gone]));
  r = await act('clear'); ok('…a second time changes nothing and tells nobody', r.status === 200 && J(await subjects()) === '[]', J(r));
  const lines = org.logs.map(l => l.message).join('\n');
  ok('no secret, client id or address of any of it is in the server\'s logs', secrets.every(x => !lines.includes(x)) && !lines.includes(okta.clientId) && !lines.includes('acme.example'), lines.slice(0, 600));
  // One save at a time asks the provider.
  await org.hooks({ ent: true }); await act('draft', { provider: 'okta' }); await org.set({ limits: { ssoAskMs: 60e3 } }); await save(okta); r = await save(okta);
  ok('saves one after another do not become a stream of requests to an address an admin typed (busy, with a time to wait)', err(r, 'busy') && r.body.retry > 0, J(r)); await org.set({ limits: { ssoAskMs: 0 } });
}

(async () => {
  let org = null, during = null; const idps = [], txt = new Map(), asked = [];
  // The world outside: the DNS resolver, and each provider made below. `during`: done once, while a provider's document (or, `at` 'token', a code) is asked for.
  const outbound = async request => {
    const u = new URL(request.url);
    if (u.hostname === 'cloudflare-dns.com') { const name = u.searchParams.get('name'), data = txt.get(name); return new Response(JSON.stringify(data ? { Status: 0, Answer: [{ name, type: 16, data }] } : { Status: 3 }), { headers: { 'Content-Type': 'application/dns-json' } }); }
    if (u.hostname === 'api.resend.com') return undefined;
    asked.push(u.href);
    if (during && u.pathname.endsWith(during.at || '/.well-known/openid-configuration')) { const f = during; during = null; await f(); }
    for (const i of [...idps].reverse()) { const a = await i.handle(request.clone()); if (a) return a; }
    return undefined;
  };
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY, outbound });
    const { proto } = org.K; let r;
    const test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body }), peek = p => org.peek({ team: p.tid }), teamOf = async rid => (await org.fetch('/_test/rid?rid=' + rid)).body.tid;
    const newTeam = async email => { const p = await org.person(email); p.reads = proto.ADMINS_READS; await p.signIn('start'); r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body)); return p; };
    const ada = await newTeam('ada@acme.example'), zed = await newTeam('zed@other.example'), P = '/t/' + ada.tid + '/sso';

    await setups({ org, ada: await newTeam('sue@setup.example'), other: zed, test, peek, idps, txt, asked, during: f => { during = f; } });
    await org.hooks({ reset: true });

    /* ------------------------------------------------ the routing number ------------------------------------------------ */
    ok('a team has no routing number until one is needed', (await peek(ada)).rid === null);
    const two = await Promise.all([1, 2].map(() => test('sso', { tid: ada.tid, rid: true }))), rid = two[0].body.rid, zid = (await test('sso', { tid: zed.tid, rid: true })).body.rid;
    ok('…then one, made once even when asked for twice at the same time: 32 hex digits that lead back to it, another team\'s to that team', /^[0-9a-f]{32}$/.test(rid) && two[1].body.rid === rid && (await peek(ada)).rid === rid && (await teamOf(rid)) === ada.tid && zid !== rid && (await teamOf(zid)) === zed.tid, J([two.map(a => a.body), zid]));
    ok('a number that is none, or not written as one, leads nowhere', (await teamOf('0'.repeat(32))) === null && (await teamOf(rid.toUpperCase())) === null && (await teamOf(ada.tid)) === null);
    r = await test('ask', { ah: 'x', op: 'ridSet', body: {} });
    ok('…and no number is given to nobody', r.status === 400, J(r));
    r = await test('ask', { rid, op: 'ridSet', body: { tid: zed.tid } }); const again = await test('ask', { rid, op: 'ridSet', body: { tid: ada.tid } });
    ok('…nor one team\'s to another: it still leads to the first', r.status === 409 && r.body.error === 'conflict' && again.status === 200 && (await teamOf(rid)) === ada.tid, J([r, again]));

    /* ---------------------------------------------- each new device let in ---------------------------------------------- */
    await ada.sync(); const strict = await ada.post('settings', { admit: 'strict' }), auto = await ada.post('settings', { admit: 'auto' }); await ada.post('settings', { admit: 'strict' });
    const cfg = (await test('sso', { tid: ada.tid, ...OKTA })).body.cfg; r = await ada.post('settings', { admit: 'auto' });
    ok('while company sign-in is on, a team cannot go back to letting new devices in by itself (sso-strict); before, it can', strict.status === 200 && auto.status === 200 && /^[0-9a-f]{32}$/.test(cfg) && r.status === 409 && r.body.error === 'sso-strict', J([strict.status, auto.status, r]));
    const kept = await peek(ada);
    ok('the client secret is kept sealed', !!kept.sso.secret && !J(kept).includes(OKTA.secret), J(kept.sso));

    /* ------------------------------------------------ what runs out ------------------------------------------------ */
    await test('sso', { tid: ada.tid, back: [['h1', org.now() + 60e3], ['h2', org.now() + 3600e3]] });
    await org.skew(5 * 60e3); await org.alarm({ team: ada.tid }); r = await peek(ada);
    ok('a hand-back past its time goes at the team\'s next alarm, and one that is not stays; the alarm is set for it', J(r.ssoback.map(b => b.h)) === J(['h2']) && r.alarm !== null && r.alarm <= Date.now() + 3600e3, J([r.ssoback, r.alarm - Date.now()]));

    /* ---------------------------------------------- it goes with the team ---------------------------------------------- */
    await test('sso', { tid: ada.tid, link: ada.ah }); await test('sso', { tid: ada.tid, keys: 'https://acme.okta.com' }); const full = await peek(ada); const code = await (async () => { const after = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: ada.ip, body: { email: ada.email, purpose: 'forget', terms: proto.ORG_TERMS_VERSION } }); return org.codeFor(ada.email, { after }); })();
    await ada.sync(); const entry = await ada.entry('end', {}); r = await ada.api('POST', '/t/' + ada.tid + '/end', { code, prev: ada.state.head, entry, entries: [entry] }); await org.settle(); await org.alarm({ team: ada.tid });
    const gone = await peek(ada), back = await teamOf(rid);
    ok('a deleted team keeps nothing of its company sign-in, not for the week its member list is kept: the setup and its secret, the provider\'s keys, the links, the hand-backs, the number and the way back', r.status === 200 && !!gone.going && !gone.gone && gone.sso === null && gone.ssoNext === null && gone.rid === null && full.jwks.length === 1 && gone.jwks.length === 0 && full.ssoIds.length === 1 && gone.ssoIds.length === 0 && gone.ssoback.length === 0 && back === null, J([r.status, r.body, gone, back]));
    r = await org.fetch('/_test/sso', { method: 'POST', body: { tid: ada.tid, rid: true } });
    ok('…and is given no new number', r.status !== 200 && (await peek(ada)).rid === null, J(r));
    ok('…another team\'s is untouched', (await teamOf(zid)) === zed.tid);

    /* --------------------------------------------------- the emails --------------------------------------------------- */
    const { ssoMail } = await import(path.join(ROOT, 'cloudflare/org/mail.mjs')), d = ['acme.com', 'acme.co.uk'];
    const on = ssoMail('sso-on', { provider: 'okta', domains: d }), offM = ssoMail('sso-off', { provider: 'okta', domains: ['acme.com'] }), bad = ssoMail('sso-failing', { provider: 'okta', domains: d, why: 'client-refused' }), out = ssoMail('sso-failing', { provider: 'entra', domains: d, why: 'unreachable' }), goog = ssoMail('sso-failing', { provider: 'google', domains: d, why: 'client-refused' }), odd = ssoMail('sso-on', { provider: '<b>constructor</b>', domains: d });
    ok('the admin is told when it is on and off, by the provider\'s name and the team\'s domains', on.subject === 'Company sign-in is on for your team' && /Okta sign-in was turned on for people at acme\.com and acme\.co\.uk\. Nobody was signed out\./.test(on.text) && /People at acme\.com sign in with emailed codes again/.test(offM.text), J([on, offM]));
    ok('…and when it stops working: what to do, or that it is for Vdex to put right', /Okta no longer accepts Vdex.s client secret/.test(bad.text) && /Put in a new one: Team page, Company sign-in/.test(bad.text) && /cannot reach Microsoft Entra ID/.test(out.text) && /for us to put right/.test(goog.text) && [bad, out, goog].every(m => /emailed code/.test(m.text)), J([bad, out, goog]));
    ok('…a provider Vdex does not know is never named, and no other kind is an email', !/constructor|<b>/.test(odd.text + odd.html) && ssoMail('digest', {}) === null, J(odd));
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
