// Vdex for Organisations, the staff list from a provider (B6, Part C), the admins' side, through the real Worker in
// workerd (tests/org-scim-early.cjs): someone the provider adds waits and is let into nothing; how each row stands; what
// follows when the provider switches someone off (a plain member at a proven domain is held, anyone else told of), back
// on, deletes them or gives them another address; let back in, left out, dealt with; the token's life: what it needs, made
// twice, by two admins at once, a lost answer, changed, switched off, its maker gone; and who may do any of it.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const S = require(path.join(REPO, 'tests/org-scim-early.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const DAY = 86400e3, J = JSON.stringify;
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 60)); } };
const who = (address, givenName, externalId = 'x-' + address) => ({ userName: address, givenName, familyName: 'Poe', externalId });

(async () => {
  let org = null; const D = S.resolver();
  try {
    org = await S.startOrg({ root: ROOT, vars: S.VARS, limits: S.ROOMY, outbound: D.handle });
    let r, skew = 0; const go = async ms => { skew += ms; await org.skew(skew); };
    const T = await S.team(org, D, 'ada@acme.example'), ada = T.admin, okta = M.okta(T.send), entra = M.entra(T.send);
    const list = async () => (await T.people()).body, row = async address => (await list()).rows.find(x => x.address === address), kv = async () => (await T.inside()).kv;
    await T.setup(); await T.make();

    /* ------------------------------------------------- waiting ------------------------------------------------- */
    const jo = await okta.assign(who('Jo@Acme.example', 'Jo'));
    r = await list();
    ok('someone the provider adds waits: their name, address in small letters, when, at a proven domain, and tied to nobody', r.rows.length === 1 && r.counts.waiting === 1 && r.counts.all === 1 && J({ ...r.rows[0], at: 0, upd: 0 }) === J({ id: jo.id, name: 'Jo Poe', address: 'jo@acme.example', state: 'waiting', at: 0, upd: 0, proven: true, plain: true }), r);
    await ada.sync();
    ok('…and is let into nothing: nothing in the team\'s log, no email', Object.keys(ada.state.members).length === 1 && !org.mail.some(m => /jo@/i.test(m.to)), ada.state.members);
    const kept = await T.inside();
    ok('what the server keeps of them names nobody: address, name and the provider\'s ids are sealed or scrambled', !/@|Jo Poe/.test(J(kept)) && kept.rows.length === 1, kept);
    ok('…nor does anything it logs', !/@|Jo Poe|vsc1\./.test(J(org.logs)), org.logs);
    await okta.assign(who('kim@other.example', 'Kim')); await okta.assign(who('zoë@acme.example', 'Zoë'));
    ok('an address at no proven domain is said to be so, and one that is not plain letters too', (await row('kim@other.example')).proven === false && (await row('zoë@acme.example')).plain === false, await list());
    await T.send('POST', '/Users', { type: M.TYPE, body: { schemas: [M.URN.user], userName: 'lee@acme.example', emails: [{ value: 'lee@mail.example', type: 'work', primary: true }] } });
    r = await row('lee@mail.example');
    ok('a company sign-in name other than the address is shown with it (`also`), and no name is no name', r.also === 'lee@acme.example' && r.name === '', r);
    const ann1 = await okta.assign({ ...who('ann@acme.example', 'Ann'), userName: 'ann1', email: 'ann@acme.example' }); await okta.assign({ ...who('ann@acme.example', 'Ann'), userName: 'ann2', email: 'ann@acme.example', externalId: 'two' });
    r = (await list()).rows.filter(x => x.address === 'ann@acme.example');
    ok('two people at one address are both marked', r.length === 2 && r.every(x => x.twin), r);
    await okta.unassign(ann1.id);
    ok('someone switched off who was never in the team is not listed, though still counted in all', (await list()).rows.filter(x => x.address === 'ann@acme.example').length === 1 && (await list()).counts.all === 6, await list());

    /* ------------------------------------------------ in the team ------------------------------------------------ */
    const bea = await T.member('bea@acme.example'), beaRow = await okta.assign(who('bea@acme.example', 'Bea'));
    ok('someone already in the team is not asked about: they are a member', (await row('bea@acme.example')).state === 'member' && (await row('bea@acme.example')).mid === bea.mid, await row('bea@acme.example'));
    const inv = await ada.invite('jo@acme.example', ['bookings']);
    ok('someone invited no longer waits', (await row('jo@acme.example')).state === 'invited' && (await row('jo@acme.example')).mid === inv.mid);
    const live = await bea.live(), alive = await ada.live(); await live.opened; await alive.opened; await alive.wait('hello');
    await okta.unassign(beaRow.id);
    r = await row('bea@acme.example');
    ok('switched off at the provider: a member at a proven domain is held, with an id of its own', r.state === 'held' && /^[\w-]{12}$/.test(r.hold.id) && r.mid === bea.mid, r);
    ok('…their sockets are closed as removed, in the same moment', !!(await until(() => live.closed)), live.closed);
    r = [await alive.wait(org.K.proto.FRAMES.scimGone), await alive.wait(org.K.proto.FRAMES.scimWaiting)];
    ok('…and an admin\'s device is told to look, by member and with no name', r[0] && J(Object.keys(r[0]).sort()) === J(['mid', 't']) && r[0].mid === bea.mid && !!r[1], r);
    const hold = (await row('bea@acme.example')).hold;
    await okta.unassign(beaRow.id); await okta.change(beaRow.id, { active: false });
    ok('…switched off again while off changes nothing: the same hold', J((await row('bea@acme.example')).hold) === J(hold));
    await okta.reassign(beaRow.id);
    r = await row('bea@acme.example');
    ok('switched on again, they are still locked out: only an admin lets them in', r.state === 'back' && r.hold.id === hold.id && (await list()).counts.held === 1, r);
    r = [await T.lift(bea.mid, 'AAAAAAAAAAAA'), await T.lift(bea.mid, hold.id, { by: bea }), await T.post({ do: 'lift', mid: bea.mid, hold: hold.id, ...(await T.sign('policy', { mid: bea.mid, hold: hold.id })) }), await T.lift(bea.mid, hold.id, { time: org.now() - 3600e3 })];
    ok('let back in: only the hold the admin saw (409 hold), only by an admin, signed as that, and now', r[0].status === 409 && r[0].body.why === 'hold' && r[1].status === 403 && r[2].status === 403 && r[3].body.error === 'clock', r.map(x => x.body));
    r = await T.lift(bea.mid, hold.id);
    ok('…and then they are a member as before', r.status === 200 && r.body.counts.held === 0 && (await row('bea@acme.example')).state === 'member', r.body);
    ok('…a second time there is nothing to lift (404)', (await T.lift(bea.mid, hold.id)).status === 404);
    await okta.unassign(beaRow.id); r = await row('bea@acme.example'); await T.lift(bea.mid, r.hold.id);
    ok('off again after on is a new hold, with a new id', r.state === 'held' && r.hold.id !== hold.id, r);
    await okta.unassign(beaRow.id); await okta.change(beaRow.id, { active: false });
    ok('let back in while still off at the provider: its saying so again does not lock them out again', !(await kv()).held, await kv());
    await okta.reassign(beaRow.id);
    // another address, in the same request that switches them off
    await T.send('PATCH', '/Users/' + beaRow.id, { type: M.TYPE, body: { schemas: [M.URN.patch], Operations: [{ op: 'replace', value: { active: false, userName: 'jo2@acme.example', 'emails[type eq "work"].value': 'jo@acme.example' } }] } });
    r = await kv();
    ok('switched off and given someone else\'s address in one request: whom it was is held, whose the address is is not', J(Object.keys(r.held || {})) === J([bea.mid]), r);
    await T.send('DELETE', '/Users/' + beaRow.id);
    r = (await list()).rows.find(x => x.mid === bea.mid);
    ok('deleted at the provider they stay held, and are listed with no row of their own', r && r.id === '' && r.state === 'held' && r.hold && r.address === '', r);
    await T.lift(bea.mid, r.hold.id);
    const joRow = (await okta.find('Jo@Acme.example')).Resources[0]; await entra.drop(joRow.id);
    ok('someone invited is held too, also by being deleted', !!(await kv()).held[inv.mid], await kv());

    // (added before they were invited, so the list has not tied them to a member yet)
    const gus = await okta.assign(who('gus@acme.example', 'Gus')), hal = await okta.assign(who('hal@acme.example', 'Hal')), gusIn = await ada.invite('gus@acme.example', ['bookings']), halIn = await ada.invite('hal@acme.example', ['bookings']);
    await T.send('PATCH', '/Users/' + gus.id, { type: M.TYPE, body: { schemas: [M.URN.patch], Operations: [{ op: 'replace', value: { active: false, userName: 'gus2@acme.example', 'emails[type eq "work"].value': 'hal@acme.example' } }] } });
    r = (await kv()).held; ok('…the same for someone it had not met in the team before: the address they had is what counts', !!r[gusIn.mid] && !r[halIn.mid], [r, gusIn.mid, halIn.mid]);
    // two requests at the same moment
    r = await T.inside({ late: hal.id });
    ok('a change worked out from a row that has changed since is not written, nor is its deletion; and none once the token is off', r.late[0].rev === 2 && r.late[1].no === 'changed' && r.late[2].no === 'changed' && r.late[3].code === 'unauthorised' && (await T.send('GET', '/Users/' + hal.id)).body.externalId === 'one', r.late);

    /* ---------------------------------------------- never locked out ---------------------------------------------- */
    const adaRow = await okta.assign(who('ada@acme.example', 'Ada')); await okta.unassign(adaRow.id);
    r = await T.people();
    ok('an admin is never locked out, and never told by Vdex that their provider has let them go', !((await kv()).held || {})[ada.mid] && !!(await kv()).told[ada.mid] && !r.body.rows.some(x => x.mid === ada.mid) && r.body.counts.told === 0, r.body);
    const cy = await T.member('cy@other.example'), cyRow = await okta.assign(who('cy@other.example', 'Cy')); await okta.unassign(cyRow.id);
    r = await row('cy@other.example');
    ok('a member at a domain the team has not proven is told of, not held', r.state === 'told' && r.proven === false && !r.hold && r.mid === cy.mid && (await cy.api('GET', '/t/' + T.tid + '/sync?since=')).status === 200, r);
    r = await T.hide({ mid: cy.mid });
    ok('…and once dealt with is a member off at the provider, listed no more as needing anything', r.status === 200 && r.body.counts.told === 0 && (await T.hide({ mid: cy.mid })).status === 404, r.body);
    r = await T.inside({ demoted: ada.mid });
    ok('an admin made a plain member who was switched off before is locked out then', !!r.kv.held[ada.mid] && !(r.kv.told || {})[ada.mid], r.kv);
    ok('…and their token is off, saying that its maker is one no more', r.kv.scim === null && r.kv.scimOff.why === 'maker' && r.kv.scimOff.mid === ada.mid && (await T.send('GET', '/Users')).status === 401, r.kv);

    /* ----------------------------------------------- gone, and left out ----------------------------------------------- */
    const U = await S.team(org, D, 'uma@uno.example'), ou = M.okta(U.send); await U.setup('entra'); await U.make();
    const urow = async a => (await U.people()).body.rows.find(x => x.address === a);
    const dee = await U.member('dee@uno.example'), deeRow = await ou.assign(who('dee@uno.example', 'Dee')), eli = await ou.assign(who('eli@uno.example', 'Eli'));
    r = await U.hide({ id: eli.id, on: true });
    ok('left out: listed as that, and waiting no more', r.body.counts.waiting === 0 && r.body.counts.left === 1 && (await urow('eli@uno.example')).state === 'left-out', r.body);
    await ou.assign({ ...who('eli@uno.example', 'Eli'), familyName: 'New' });
    ok('…a change of name at the provider does not bring them back', (await urow('eli@uno.example')).state === 'left-out' && (await urow('eli@uno.example')).name === 'Eli New');
    await U.hide({ id: eli.id, on: false }); ok('…putting them back does', (await urow('eli@uno.example')).state === 'waiting');
    await U.hide({ id: eli.id, on: true }); await ou.unassign(eli.id); await ou.reassign(eli.id);
    ok('…and so does the provider taking them away and adding them again', (await urow('eli@uno.example')).state === 'waiting');
    await U.admin.sync(); await ou.assign(who('dee@uno.example', 'Dee')); await U.inside({ left: { mid: dee.mid, ah: dee.ah, op: 'remove' } }); r = await U.admin.post('remove', { mid: dee.mid });
    r = await urow('dee@uno.example');
    ok('removed from the team while still at the provider: not asked about as someone new, and it says when they were removed', r && r.state === 'removed' && r.how === 'remove' && r.was > 0 && !r.mid, r);
    await ou.unassign(deeRow.id); await ou.reassign(deeRow.id);
    ok('…until the provider adds them anew', (await urow('dee@uno.example')).state === 'waiting');

    /* --------------------------------------------------- the pages --------------------------------------------------- */
    await org.set({ limits: { scimList: 2 } });
    for (let i = 0; i < 5; i++) await ou.assign(who('p' + i + '@uno.example', 'P' + i));
    const seen = []; let at = '', n = 0; do { const p = (await U.people(at ? '?after=' + encodeURIComponent(at) : '')).body; seen.push(...p.rows.map(x => x.address)); at = p.next; n++; } while (at && n < 20);
    ok('a long list comes in pages, each person once', seen.length === 7 && new Set(seen).size === 7 && n === 4, [seen, n]);
    r = [(await U.people('?id=' + eli.id)).body.rows, (await U.people('?after=nonsense')).status];
    ok('one person can be asked for by id, and a cursor that is none is refused', r[0].length === 1 && r[0][0].address === 'eli@uno.example' && r[1] === 400, r);
    await org.set({ limits: { scimList: null, scimUsers: 7 } });
    r = await U.send('POST', '/Users', { type: M.TYPE, body: { schemas: [M.URN.user], userName: 'one-too-many' } });
    ok('past the most a team can have the provider is refused (403)', r.status === 403, r); await org.set({ limits: { scimUsers: null } });

    /* ------------------------------------------------- the token ------------------------------------------------- */
    const V = await S.team(org, D, 'vic@vee.example', { strict: false, domain: null });
    ok('a team that has set nothing up: no address, no token', J([(await V.people()).body.base, (await V.people()).body.token, (await V.people()).body.provider]) === J([null, null, null]));
    ok('a provider Vdex does not know is refused', (await V.setup('google')).status === 400);
    r = await V.setup('entra'); const base = r.body.base; await V.setup('okta');
    ok('set up: an address of the team\'s own, kept when the provider is changed', /^https:\/\/vdex\.crowmade\.app\/org\/scim\/v2\/[0-9a-f]{32}$/.test(base) && (await V.people()).body.base === base && (await V.people()).body.provider === 'okta', r);
    r = await V.make(); ok('no token while any device can be let in without an admin (409 strict-needed)', r.r.status === 409 && r.r.body.error === 'strict-needed', r.r);
    await V.admin.post('settings', { admit: 'strict' });
    r = await V.make(); ok('…nor with no proven domain (409 domain-proof)', r.r.status === 409 && r.r.body.error === 'domain-proof' && r.r.body.why === 'none', r.r);
    await V.prove('vee.example'); await org.hooks({ ent: false });
    r = [(await V.make()).r, await V.setup('okta')]; ok('…nor without Enterprise (402)', r.every(x => x.status === 402 && x.body.error === 'enterprise'), r); await org.hooks({ ent: true });
    r = [await V.make({ time: org.now() - 3600e3 }), await V.make({ was: 5 })];
    ok('…nor signed long ago, or over a token the device was not shown', r[0].r.body.error === 'clock' && r[1].r.body.error === 'conflict' && r[1].r.body.why === 'token', r.map(x => x.r.body));
    const bad = await V.make({ was: 0 }); ok('then it is made; the answer says who made it and holds their signed word, never the token', bad.r.status === 200 && bad.r.body.token.by === V.admin.mid && bad.r.body.token.used === false && bad.r.body.token.made.sig === bad.body.sig && !J(bad.r.body).includes(V.token.split('.')[2]), bad.r);
    ok('…which the server never had: it keeps its hash', !J(await V.inside()).includes(V.token.split('.')[2]));
    r = await V.post(bad.body); ok('the same asked again (the answer was lost) answers the same and makes nothing', r.status === 200 && r.body.token.at === bad.r.body.token.at, r);
    r = await V.post({ ...bad.body, revokeNow: true }); ok('…but only as it was signed', r.status === 403, r);
    const first = V.token, ov = M.okta(V.send); await ov.test();
    ok('used for the first time, it is said to be', (await V.people()).body.token.used === true && (await V.people()).body.token.last > 0);
    await go(1000); const second = await V.make();
    r = [await V.send('GET', '/Users', { token: first }), await V.send('GET', '/Users')];
    ok('a new token: the one before still works for a week, and the answer says until when', r.every(x => x.status === 200) && second.r.body.token.prevUntil > org.now() + 6.9 * DAY, r);
    r = (await V.people()).body.token; ok('…and that it is still in use', r.oldAt > 0 && r.used === true, r);
    // made twice before it was pasted in
    const X = await S.team(org, D, 'xan@xen.example'); await X.setup(); await X.make(); const one = X.token; await X.send('GET', '/Users');
    await go(1000); await X.make(); const spare = X.token; await go(1000); r = await X.make();
    r = [await X.send('GET', '/Users', { token: one }), await X.send('GET', '/Users', { token: spare }), await X.send('GET', '/Users')].map(x => x.status);
    ok('made twice before the first new one was ever used: the one in use goes on, the unused one is off', J(r) === J([200, 401, 200]), r);
    await go(1000); await X.make({ revokeNow: true });
    r = [await X.send('GET', '/Users', { token: one }), await X.send('GET', '/Users')].map(x => x.status);
    ok('made with the old one off at once: only the new one works', J(r) === J([401, 200]), r);
    await go(8 * DAY); ok('a week after a change the older token has ended', (await V.send('GET', '/Users', { token: first })).status === 401 && (await V.send('GET', '/Users')).status === 200);
    // two admins at the same moment
    for (const y of [V, X]) { await y.admin.signIn('join'); }
    const was = V.was, both = await Promise.all([V.make({ was }), V.make({ was })]);
    ok('two made at the same moment over the same one: one is taken, the other told (409 token)', J(both.map(x => x.r.status).sort()) === J([200, 409]) && both.find(x => x.r.status === 409).r.body.why === 'token', both.map(x => x.r.body));
    V.token = both.find(x => x.r.status === 200).token; V.was = (await V.people()).body.token.at;
    r = [await V.revoke({ was: 1 })]; const taken = both.find(x => x.r.status === 200).body; r.push(await V.revoke());
    ok('switched off by hand: only the one the admin saw; and it says by whom', r[0].body.why === 'token' && r[1].status === 200 && r[1].body.token === null && r[1].body.off.why === 'hand' && r[1].body.off.mid === V.admin.mid && (await V.send('GET', '/Users')).status === 401, r.map(x => x.body));
    r = await V.post(taken); ok('…and the request that made it, sent again, does not bring it back', r.status === 409 && r.body.error === 'conflict' && (await V.people()).body.token === null, r);
    await go(1000); const again = await V.make({ was: 0 }); await go(1000); await V.revoke();
    r = await V.post(again.body); ok('…nor does one that was made when there was none (409 replay)', r.status === 409 && r.body.error === 'replay' && (await V.people()).body.token === null, r);
    await go(1000); await V.make({ was: 0 }); await org.hooks({ ent: false });
    r = await V.send('GET', '/Users'); ok('without Enterprise the provider is told so (403)', r.status === 403 && /Enterprise/.test(r.body.detail), r); await V.send('GET', '/Users');
    r = (await V.people()).body; ok('…how many times it asked is counted, for the admins, who still see the list', r.missed.n === 2 && r.ent === false, r);
    r = await V.revoke(); ok('…and can still switch the token off', r.status === 200 && r.body.token === null, r);
    await org.hooks({ ent: true });

    /* ---------------------------------------------------- who ---------------------------------------------------- */
    await cy.signIn('join'); await ada.signIn('join'); const out = await org.person('out@else.example'); await out.signIn('start'); await out.startTeam();
    r = [await T.people('', cy), await T.setup('okta', cy), await T.hide({ mid: cy.mid }, cy), await T.people('', out)];
    ok('only the team\'s admins see any of it or change it (403)', r.every(x => x.status === 403), r.map(x => x.body));
    await U.admin.signIn('join'); r = []; for (const b of [{ do: 'scim' }, { do: '__proto__' }, { do: 'setup' }, { do: 'setup', provider: 'okta', x: 1 }, { do: 'hide', mid: 'm_x' }, { do: 'hide', id: 'x', on: true }, { do: 'hide', id: eli.id, on: 1 }, { do: ['setup'], provider: 'okta' }, { do: 'make', hash: 'x', was: 0, revokeNow: false, at: 1, sig: 'x' }]) r.push((await U.post(b)).status);
    ok('anything not exactly one of the five acts is refused (400)', r.every(x => x === 400), r);
    r = await U.inside({ forget: true });
    ok('as a team ends nothing of it is left', r.rows.length === 0 && ['scim', 'scimOff', 'scimAt', 'scimSet', 'scimMiss', 'held', 'told'].every(k => r.kv[k] === null), r);
    ok('no address, name or token in anything the server logged', !/@|Poe |vsc1\./.test(org.logs.map(l => l.message).join('\n')) && !org.logs.some(l => l.level === 'error'), org.logs.map(l => l.message));
  } catch (e) { ok('the spec ran to its end', false, String(e && e.stack)); } finally { if (org) await org.stop(); }
})();
