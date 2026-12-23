// Vdex for Organisations, the staff list from a provider (B6, Part C): the provider's road in, through the real Worker in
// workerd (tests/org-scim-early.cjs). The sequence Okta publishes for testing a SCIM app, and what Entra sends; every
// wrong token answered the same; the ways a good one may be written; what the limits stop and what they never do; bodies,
// methods and addresses that are none; closed, off, read-only and ended. (That the server takes a token the app itself makes: spec 444.)
const path = require('path'), crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const S = require(path.join(REPO, 'tests/org-scim-early.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const J = JSON.stringify, MIN = 60e3;

(async () => {
  let org = null; const D = S.resolver();
  try {
    org = await S.startOrg({ root: ROOT, vars: S.VARS, limits: S.ROOMY, outbound: D.handle });
    let r, skew = 0;
    const T = await S.team(org, D, 'ada@acme.example'), send = T.send; await T.setup(); await T.make();
    // (a minute that has just begun, so what is counted by the minute is counted in one)
    const fresh = async () => { skew += MIN - (org.now() % MIN) + 50; await org.skew(skew); };
    const isScim = (x, status) => x.status === status && String(x.headers['content-type']).startsWith(M.TYPE) && J(x.body.schemas) === J(['urn:ietf:params:scim:api:messages:2.0:Error']) && x.body.status === String(status);
    const post = (p, body, o = {}) => send('POST', p, { type: M.TYPE + '; charset=utf-8', body, ...o });

    /* ---------------------------------------- the sequence Okta publishes ---------------------------------------- */
    await post('/Users', { schemas: [M.URN.user], userName: 'first@acme.example', name: { givenName: 'First', familyName: 'One' }, emails: [{ primary: true, value: 'first@acme.example', type: 'work' }], active: true });
    r = await send('GET', '/Users?count=1&startIndex=1');
    const u = r.body.Resources && r.body.Resources[0];
    ok('Okta 1: one user of the list, with numbers for the page, and an id, name, userName, active and emails', r.status === 200 && r.body.schemas.includes(M.URN.list) && [r.body.itemsPerPage, r.body.startIndex, r.body.totalResults].every(Number.isInteger) && u.id && u.name.familyName && u.name.givenName && u.userName && u.active === true && u.emails[0].value, r.body);
    r = await send('GET', '/Users/' + u.id); ok('Okta 2: that user by id', r.status === 200 && r.body.id === u.id && J(r.body) === J(u), r.body);
    r = await send('GET', '/Users?filter=userName%20eq%20%22' + 'abcdefgh@atko.example' + '%22'); ok('Okta 3: a userName nobody has: an empty list, not an error', r.status === 200 && r.body.totalResults === 0 && r.body.Resources.length === 0, r);
    r = await send('GET', '/Users/010101001010101011001010101011'); ok('Okta 4: an id nobody has: 404 with a detail', isScim(r, 404) && !!r.body.detail, r);
    const random = { schemas: [M.URN.user], userName: 'Runscope300Ab@atko.example', name: { givenName: 'Runscope', familyName: 'Test' }, emails: [{ primary: true, value: 'Runscope300Ab@atko.example', type: 'work' }], active: true, entitlements: [], displayName: 'Runscope Test', password: '1mz050nq' };
    r = await post('/Users', random); const made = r.body;
    ok('Okta 5: a user is made (201), with what was sent, and never the password', r.status === 201 && made.active === true && made.userName === random.userName && made.schemas.includes(M.URN.user) && made.name.familyName === 'Test' && !('password' in made) && r.headers.location === made.meta.location, r);
    r = await send('GET', '/Users/' + made.id); ok('Okta 6: …and is there', r.status === 200 && r.body.userName === random.userName);
    r = await post('/Users', random); ok('Okta 7: …and cannot be made twice (409)', isScim(r, 409) && r.body.scimType === 'uniqueness', r);
    r = await send('GET', '/Users?filter=' + encodeURIComponent('userName eq "runscope300ab@ATKO.example"')); ok('Okta 8: found by userName in any letters', r.body.totalResults === 1 && r.body.Resources[0].id === made.id, r.body);
    r = await send('GET', '/Groups?count=100&startIndex=1'); ok('Okta 9: groups: none, and no error', r.status === 200 && r.body.totalResults === 0);
    const okta = M.okta(send), all = await okta.importAll(1); ok('Okta: an import brings everyone once, and a leaver is switched off and back', all.length === 2 && (await okta.unassign(made.id)).active === false && (await okta.reassign(made.id)).active === true);

    /* --------------------------------------------------- Entra --------------------------------------------------- */
    for (const flag of [false, true]) {
      const e = M.entra(send, { flag }), p = { userName: `eve${flag}@acme.example`, givenName: 'Eve', familyName: 'Poe', externalId: 'e-' + flag };
      await e.test(); const made1 = await e.sync(p), off = (await e.disable(made1.id)) || (await send('GET', '/Users/' + made1.id)).body, on = (await e.enable(made1.id)) || (await send('GET', '/Users/' + made1.id)).body;
      await e.sync({ ...p, familyName: 'New' }); const now = (await send('GET', '/Users/' + made1.id)).body; await e.drop(made1.id);
      ok(`Entra${flag ? ', with its standard form asked for' : ''}: Test Connection, a person made, off, on, renamed and deleted`, off.active === false && on.active === true && now.name.familyName === 'New' && (await send('GET', '/Users/' + made1.id)).status === 404, [off, on, now]);
    }

    /* --------------------------------------------------- the token --------------------------------------------------- */
    const O = await S.team(org, D, 'uma@uno.example'); await O.setup(); await O.make(); const nobody = '0'.repeat(32), rand = () => crypto.randomBytes(32).toString('base64url');
    const gone = await S.team(org, D, 'eve@gone.example'); await gone.setup(); await gone.make(); const before = await gone.send('GET', '/Users');
    // (someone locked out, someone told of, and a call refused: each leaves something with the team)
    { const o = M.okta(gone.send), in2 = await gone.admin.invite('jo@gone.example', ['bookings']); for (const n of ['jo', 'eve']) await o.unassign((await o.assign({ userName: n + '@gone.example', givenName: n, familyName: 'Poe', externalId: n })).id); await org.hooks({ ent: false }); await gone.send('GET', '/Users'); await org.hooks({ ent: true }); void in2; }
    const LIST = ['scim', 'scimSaid', 'scimAt', 'scimSet', 'scimMiss', 'held', 'told', 'rid'], full = await org.peek({ team: gone.tid });
    { const after = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: gone.admin.ip, body: { email: 'eve@gone.example', purpose: 'forget', terms: org.K.proto.ORG_TERMS_VERSION } }); const code = await org.codeFor('eve@gone.example', { after }); await gone.admin.sync(); const entry = await gone.admin.entry('end', {}); await gone.admin.api('POST', '/t/' + gone.tid + '/end', { entry, code }); await org.settle(); }
    r = await org.peek({ team: gone.tid }); const lead = await org.fetch('/_test/ask', { method: 'POST', body: { rid: gone.rid, op: 'ridGet' } });
    ok('as a team ends its staff list goes with it: the people, the token, who was locked out or told of, and the way to it by its number', full.scimUsers.length === 2 && LIST.every(k => full[k] !== null) && r.scimUsers.length === 0 && LIST.every(k => r[k] === null) && lead.body.tid === null, [full.scimUsers.length, LIST.filter(k => full[k] === null), r.scimUsers.length, LIST.filter(k => r[k] !== null), lead.body]);
    let ip = 0; const from = () => '10.78.0.' + ++ip;
    const wrong = {
      'no header': { auth: null }, 'nothing in it': { auth: '' }, 'another scheme': { auth: 'Basic ' + Buffer.from('a:b').toString('base64') }, 'a word that is no token': { auth: 'Bearer hello' },
      'a token never made': { token: `vsc1.${T.rid}.${rand()}` }, 'one character out': { token: T.token.slice(0, -2) + (T.token.at(-2) === 'A' ? 'B' : 'A') + T.token.at(-1) }, 'another team\'s token here': { token: O.token }, 'this token at another team\'s address': { rid: O.rid }, 'another team\'s secret under this number': { token: `vsc1.${T.rid}.${O.token.split('.')[2]}` },
      'a number no team has': { rid: nobody, token: `vsc1.${nobody}.${rand()}` }, 'a team that has ended': { rid: gone.rid, token: gone.token }, 'a person\'s sign-in': { auth: 'Bearer ' + T.admin.token }, 'two tokens': { auth: `Bearer ${T.token} ${T.token}` },
    };
    const plain = x => J([x.status, Object.entries(x.headers).filter(([k]) => !['date'].includes(k)).sort(), x.body]), got = {};
    for (const [n, o] of Object.entries(wrong)) got[n] = plain(await send('GET', '/Users', { ...o, ip: from() }));
    ok('every wrong token has one and the same answer, to the letter: whether there is such a team is never said', before.status === 200 && new Set(Object.values(got)).size === 1 && JSON.parse(Object.values(got)[0])[0] === 401 && /Bearer realm/.test(Object.values(got)[0]), got);
    r = []; for (const auth of ['Bearer ' + T.token, T.token, 'Bearer Bearer ' + T.token, 'bearer ' + T.token]) r.push((await send('GET', '/Users', { auth, ip: from() })).status);
    ok('a good one is taken after Bearer, alone, and with the word twice', J(r) === J([200, 200, 200, 200]), r);

    /* --------------------------------------------------- the limits --------------------------------------------------- */
    await fresh(); await org.set({ limits: { scimBadMin: 3 } }); const near = '10.79.0.1';
    r = []; for (let i = 0; i < 5; i++) r.push(await send('GET', '/Users', { token: `vsc1.${T.rid}.${rand()}`, ip: near }));
    ok('wrong tries from one address are stopped after a few (429, with when to come back), in SCIM\'s form', J(r.map(x => x.status)) === J([401, 401, 401, 429, 429]) && isScim(r[4], 429) && Number(r[4].headers['retry-after']) > 0 && Number(r[4].headers['retry-after']) <= 60, r);
    ok('…but a good token from that address goes on: Okta\'s customers share theirs', (await send('GET', '/Users', { ip: near })).status === 200);
    ok('…while another address is not held up', (await send('GET', '/Users', { token: 'x', ip: from() })).status === 401);
    // A token this copy of the Worker has never seen used, as a provider's that calls once a month is: whoever else is at its address.
    await fresh(); r = []; for (let i = 0; i < 6; i++) { const rid = crypto.randomBytes(16).toString('hex'); r.push((await send('GET', '/Users', { rid, token: `vsc1.${rid}.${rand()}`, ip: near })).status); }
    for (let i = 0; i < 4; i++) r.push((await send('GET', '/Users', { auth: 'Bearer hello', ip: near })).status, (await O.send('GET', '/Users', { token: `vsc1.${O.rid}.${rand()}`, ip: near })).status);
    const made0 = await T.make(), first = (await send('GET', '/Users', { ip: near })).status;
    ok('a good token that is used for the first time is taken too, whatever wrong ones came from its address: for numbers no team has, for another team, or none at all', J(r) === J([401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 429, 429]) && made0.r.status === 200 && first === 200, [r, made0.r.status, first]);
    await fresh(); await org.set({ limits: { scimLostMin: 4 } }); r = []; for (let i = 0; i < 6; i++) { const rid = crypto.randomBytes(16).toString('hex'); r.push((await send('GET', '/Users', { rid, token: `vsc1.${rid}.${rand()}`, ip: near })).status); }
    ok('…numbers no team has have a bound of their own', J(r) === J([401, 401, 401, 401, 429, 429]) && (await send('GET', '/Users', { ip: near })).status === 200, r); await org.set({ limits: { scimLostMin: null } });
    await org.set({ limits: { scimBadMin: null, scimPerMin: 5, scimLeaveMin: 3 } }); await fresh();
    r = []; for (let i = 0; i < 7; i++) r.push((await send('GET', '/Users')).status);
    ok('a team\'s own requests past the minute\'s are 429', J(r) === J([200, 200, 200, 200, 200, 429, 429]), r);
    r = []; for (let i = 0; i < 4; i++) r.push((await (i % 2 ? okta.unassign : okta.reassign)(made.id).catch(e => e.message.match(/status (\d+)/)[1])));
    ok('…with room kept for someone leaving: changes go on a while longer', r.slice(0, 3).every(x => x.id === made.id) && r[3] === '429', r);
    ok('…and another team\'s are its own', (await O.send('GET', '/Users')).status === 200);
    await fresh(); ok('…and the next minute all go on', (await send('GET', '/Users')).status === 200); await org.set({ limits: { scimPerMin: null, scimLeaveMin: null } });
    const n0 = (await T.inside()).counted; for (let i = 0; i < 5; i++) await send('GET', '/Users');
    ok('none of it is taken from the team\'s own requests of the day', (await T.inside()).counted === n0);
    await org.set({ limits: { requestsDay: 1 } }); ok('…nor stopped when those are used up', (await okta.unassign(made.id)).active === false); await org.set({ limits: { requestsDay: null } });
    // An admin on such a day: what is refused for it stops nothing else of the staff list.
    { const jo = await T.member('jo@acme.example'), id = (await okta.assign({ userName: 'jo@acme.example', givenName: 'Jo', familyName: 'Poe', externalId: 'jo' })).id; await okta.unassign(id); const hold = (await T.inside()).kv.held[jo.mid].id;
      await org.set({ limits: { requestsDay: 1 } }); const no = (await T.make()).r, lift = await T.lift(jo.mid, hold), no2 = (await T.make()).r, revoke = await T.revoke(), list = await T.people(); await org.set({ limits: { requestsDay: null } });
      r = [no, no2, lift, revoke, list].map(a => [a.status, a.body.error || '']); ok('with the day used up a new token is refused, and straight after it somebody is let back in, the token is switched off and the list is read all the same', J(r) === J([[429, 'busy-day'], [429, 'busy-day'], [200, ''], [200, ''], [200, '']]) && list.body.token === null, r); await T.make({ was: 0 }); }
    await org.hooks({ ent: true, mayWrite: 'read-only' }); ok('…nor while the team is read-only: someone who has left is still locked out', (await okta.reassign(made.id)).active === true); await org.hooks({ ent: true });

    /* ----------------------------------------- what is no request ----------------------------------------- */
    r = await post('/Users', { schemas: [M.URN.user], userName: 'big', x: 'y'.repeat(70000) }, { alone: true });
    ok('a body past 64 KB is refused (413)', r.status === 413, r.status);
    r = await post('/Users', { schemas: [M.URN.user], userName: 'wide@acme.example', emails: Array.from({ length: 10 }, (_, i) => ({ value: 'é'.repeat(200) + i + '@acme.example', type: 'work' + i })) });
    ok('…and so is a person with more details than are kept', isScim(r, 413) && (await okta.find('wide@acme.example')).totalResults === 0, r);
    r = []; for (const p of ['/%', '/Users/%', '/Users/%2e%2e', '/Users/' + '%00', '/Users/a%2Fb', '/nothing', '', '/']) r.push(await send('GET', p));
    ok('an address that cannot be read is still answered in SCIM\'s form (404)', r.every(x => isScim(x, 404)), r.map(x => [x.status, x.body]));
    ok('a slash too many before Users does no harm', (await send('GET', '//Users')).status === 200);
    r = [await send('OPTIONS', '/Users'), await send('PUT', '/Users', { type: M.TYPE, body: {} })]; ok('a method that is none is a 405', r.every(x => isScim(x, 405)), r);
    r = await send('HEAD', '/Users'); ok('…HEAD too', r.status === 405, r.status);
    r = await post('/Users', '{"userName":'); ok('a body that is no JSON is a 400', isScim(r, 400), r);

    /* ------------------------------------ switched off while a change is on its way ------------------------------------ */
    await org.set({ slowSeal: 600 }); const late = O.send('POST', '/Users', { type: M.TYPE, body: { schemas: [M.URN.user], userName: 'late@uno.example' } }); await new Promise(s => setTimeout(s, 200)); const offNow = await O.revoke(); r = await late; await org.set({ slowSeal: 0 });
    ok('a token switched off while a change is being sealed: nothing of it is written', offNow.status === 200 && isScim(r, 401) && (await O.people()).body.counts.all === 0, [offNow.status, r]);
    await org.set({ fail: ['mailbox:ridGet'] }); r = await send('GET', '/Users', { rid: nobody, token: `vsc1.${nobody}.${rand()}` }); await org.set({ fail: [] });
    ok('a number that cannot be looked up just now is a fault, not a wrong token', isScim(r, 500), r);

    /* -------------------------------------------- closed, off, and faults -------------------------------------------- */
    await org.set({ vars: { ORG: 'closed' } }); r = await send('GET', '/Users'); ok('closed for maintenance: asked to come back, in SCIM\'s form', r.status >= 500 && isScim(r, r.status) && Number(r.headers['retry-after']) > 0, r);
    await org.set({ vars: { ORG: 'off' } }); r = [await send('GET', '/Users'), await send('GET', '/Users', { rid: nobody }), await T.people()]; ok('with organisations off: the same dark answer as every other address', r.every(x => x.status === 503 && J(x.body) === J({ error: 'not-ready' })), r); await org.set({ vars: { ORG: null } });
    await org.set({ fail: ['team:scim'] }); r = await send('GET', '/Users'); ok('a fault is a 500, never a wrong token: the provider tries again', isScim(r, 500), r); await org.set({ fail: [] });
    ok('…and then goes on', (await send('GET', '/Users')).status === 200);
    const lines = org.logs.map(l => l.message).join('\n');
    ok('nothing logged names a person, a token or a routing number', !/@|runscope|vsc1\./i.test(lines) && ![T.rid, O.rid, gone.rid, nobody].some(x => lines.includes(x)), lines);
  } catch (e) { ok('the spec ran to its end', false, String(e && e.stack)); } finally { if (org) await org.stop(); }
})();
