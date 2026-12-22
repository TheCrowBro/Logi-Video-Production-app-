// Vdex for Organisations, setting up company sign-in (B6, B2), through the real routes of the real Worker in workerd:
// what a team keeps of it and what goes with the team. The routing number its addresses carry, which says nothing and
// leads back to the team; new devices let in by an admin for as long as company sign-in is on; hand-backs that ran out;
// everything of it gone at once when the team is deleted; and the words of the emails to the admin.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, ridKeptMs: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const OKTA = { setup: { provider: 'okta', issuer: 'https://acme.okta.com', clientId: '0oa1b2c3d4' }, meta: { issuer: 'https://acme.okta.com' }, secret: 'a-client-secret' };

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto } = org.K; let r;
    const test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body }), peek = p => org.peek({ team: p.tid }), teamOf = async rid => (await org.fetch('/_test/rid?rid=' + rid)).body.tid;
    const newTeam = async email => { const p = await org.person(email); p.reads = proto.ADMINS_READS; await p.signIn('start'); r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body)); return p; };
    const ada = await newTeam('ada@acme.example'), zed = await newTeam('zed@other.example'), P = '/t/' + ada.tid + '/sso';

    r = [await ada.api('GET', P), await ada.api('POST', P, { do: 'save' })];
    ok('the setup\'s route is an admin\'s, and says it is not ready yet', r.every(a => a.status === 503 && a.body.error === 'not-ready'), J(r));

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
    await test('sso', { tid: ada.tid, link: ada.ah }); const code = await (async () => { const after = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: ada.ip, body: { email: ada.email, purpose: 'forget', terms: proto.ORG_TERMS_VERSION } }); return org.codeFor(ada.email, { after }); })();
    await ada.sync(); const entry = await ada.entry('end', {}); r = await ada.api('POST', '/t/' + ada.tid + '/end', { code, prev: ada.state.head, entry, entries: [entry] }); await org.settle(); await org.alarm({ team: ada.tid });
    const gone = await peek(ada), back = await teamOf(rid);
    ok('a deleted team keeps nothing of its company sign-in, not for the week its member list is kept: the setup and its secret, the links, the hand-backs, the number and the way back', r.status === 200 && !!gone.going && !gone.gone && gone.sso === null && gone.ssoNext === null && gone.rid === null && gone.ssoIds.length === 0 && gone.ssoback.length === 0 && back === null, J([r.status, r.body, gone, back]));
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
