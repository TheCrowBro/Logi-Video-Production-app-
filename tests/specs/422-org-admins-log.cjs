// Vdex for Organisations, up to three admins (B6, A2): the log's own rules (js/org/log.js). The primary admin
// (state.admin) and up to two more whose role is `admin`, made and unmade only by the `admins` operation:
//   - promote up to ENTERPRISE.admins; a fourth is refused (admins-max); a freelancer or guest is refused (made a member
//     first); a member's device may not promote
//   - demote by any admin, never of the primary; the scopes a demoted admin loses fall due
//   - recovery, end and terms are the primary's (primary-only), and so is dropping a device of the primary's
//   - `pages` for an admin is refused, and so is an admission `auto` of an admin's new device
//   - step-down: the primary's own device, an heir who is an admin with a device, and the heir's `recovery` as the very
//     next entry (anything else is refused `handover`); the old recovery key is no recipient of anything after it
//   - removing the primary is refused; removing a second admin is taken
// The same cases run in Node and in workerd (Cloudflare's runtime), and each engine verifies the whole log the other
// made and reaches the same state, letter for letter.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const { nodeCopy, inWorkerd } = require('./131-org-log.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));

async function cases(arg) {
  const M = arg.mods || Object.fromEntries(await Promise.all(['proto', 'keys', 'log'].map(async n => [n, await import(arg.base + n + '.js')])));
  const { proto, keys, log } = M, { SCOPES, PAGES, TIMES } = proto;
  const R = [], t = (name, cond, extra = '') => R.push([name, !!cond, extra === '' ? '' : String(extra)]);
  const rnd = n => keys.b64u.enc(crypto.getRandomValues(new Uint8Array(n)));
  const newMid = () => 'm_' + rnd(12), newAh = () => rnd(18).slice(0, 22);
  const dev = async () => { const d = await keys.newDevice(); return keys.openDevice(d.jwk, d.pub); };
  const pub = d => ({ did: d.did, sign: d.pub.sign, dh: d.pub.dh });
  const code = async fn => { try { await fn(); return 'ok'; } catch (e) { return e && e.name === 'OrgLogError' ? e.code : 'threw ' + (e && e.message); } };
  const DAY = TIMES.day, T0 = 1796212345678, TERMS = proto.ORG_TERMS_VERSION;
  const twin = async (name, want, forged, honest) => { const f = await forged, h = honest === undefined ? 'ok' : await honest; t(name, f === want && h === 'ok', `forged: ${f} (want ${want}); its honest twin: ${h}`); };

  // A team in memory, as spec 131 makes one.
  const admin = await dev(), rec = await keys.newRecovery(), kcs = {};
  for (const s of SCOPES) { const k = keys.newScope(); kcs[s] = await keys.kcOf(k.key, k.blind); }
  const adminMid = newMid();
  const g = await log.genesis({ me: admin, admin: { mid: adminMid, ah: newAh() }, recovery: { ...rec.pub, kc: rec.kc }, kcs, terms: TERMS, at: T0 });
  const w = { tid: g.tid, entries: [g.entry], state: await log.reduce(null, g.entry) };
  const make = (me, op, body, at) => log.append(w.state, me, op, body, at === undefined ? w.state.at + 1000 : at);
  const take = async e => { w.state = await log.reduce(w.state, e); w.entries.push(e); return e; };
  const add = async (me, op, body) => take(await make(me, op, body));
  const says = async (me, op, body, state = w.state) => { const e = await log.append(state, me, op, body, state.at + 1000); return code(() => log.reduce(state, e)); };
  const asks = async (mid, via = 'auto') => { const d = await dev(); return { d, body: { mid, device: pub(d), via, req: await log.joinRequest(d, { tid: w.tid, mid, terms: TERMS, at: w.state.at + 500 }) } }; };
  const person = async (opts = {}) => {
    const mid = newMid(), role = opts.role || 'member', pages = opts.pages || (role === 'freelancer' ? [] : ['bookings', 'crew']);
    await add(admin, 'invite', { mid, ah: newAh(), pages, exp: w.state.at + 7 * DAY, ...(role !== 'member' ? { role } : {}), ...(role === 'guest' ? { until: w.state.at + 20 * DAY } : {}) });
    const { d, body } = await asks(mid); await add(admin, 'admit', body); return { mid, d };
  };
  const roleOf = mid => w.state.members[mid].role;

  // Promote.
  const bea = await person(), cal = await person(), dot = await person(), fred = await person({ role: 'freelancer' }), gus = await person({ role: 'guest', pages: ['bookings'] });
  t('the genesis makes one admin, the primary: admins() lists them and primaryOf() names them', log.admins(w.state).join() === adminMid && log.primaryOf(w.state) === adminMid);
  await twin('a member\'s device may not make anyone an admin (admin)', 'admin', says(bea.d, 'admins', { mid: cal.mid, admin: true }), says(admin, 'admins', { mid: bea.mid, admin: true }));
  await add(admin, 'admins', { mid: bea.mid, admin: true });
  t('a member made an admin: their role is admin, with every page, and admins() lists both', roleOf(bea.mid) === 'admin' && w.state.members[bea.mid].pages.join() === PAGES.join() && log.admins(w.state).length === 2 && w.state.admin === adminMid);
  t('…the scopes they hold are every scope (an admin\'s)', log.scopesOf(w.state, bea.d.did).length === SCOPES.length);
  await twin('a freelancer is not made an admin directly: made a member first (member)', 'member', says(admin, 'admins', { mid: fred.mid, admin: true }), says(admin, 'admins', { mid: cal.mid, admin: true }));
  t('…nor a guest (member)', (await says(admin, 'admins', { mid: gus.mid, admin: true })) === 'member');
  // The second admin's device promotes the third.
  await add(bea.d, 'admins', { mid: cal.mid, admin: true });
  t('any admin\'s device makes an admin: three now, the primary unchanged', log.admins(w.state).length === 3 && w.state.admin === adminMid);
  await twin('a fourth admin is refused (admins-max)', 'admins-max', says(admin, 'admins', { mid: dot.mid, admin: true }), says(admin, 'pages', { mid: dot.mid, pages: ['bookings'] }));
  t('…as is an admin made again (member: only a member is promoted)', (await says(admin, 'admins', { mid: bea.mid, admin: true })) === 'member');
  t('a promote body carries no pages and no heir (format)', (await says(admin, 'admins', { mid: dot.mid, admin: true, pages: [] })) === 'format' && (await says(admin, 'admins', { mid: dot.mid, admin: true, heir: bea.mid })) === 'format');

  // What only the primary signs.
  const newRec = await keys.newRecovery();
  await twin('a second admin\'s new recovery key is refused (primary-only)', 'primary-only', says(bea.d, 'recovery', { ...newRec.pub, kc: newRec.kc }), says(admin, 'recovery', { ...newRec.pub, kc: newRec.kc }));
  await twin('…their `end` (primary-only)', 'primary-only', says(bea.d, 'end', {}), says(admin, 'end', {}));
  await twin('…their `terms` (primary-only)', 'primary-only', says(bea.d, 'terms', { v: TERMS }), says(admin, 'terms', { v: TERMS }));
  await twin('…their drop of a device of the primary\'s (primary-only); the primary drops their own', 'primary-only', says(bea.d, 'drop', { did: admin.did }), says(admin, 'drop', { did: admin.did }));
  t('…while a second admin drops a member\'s device, and their own', (await says(bea.d, 'drop', { did: dot.d.did })) === 'ok' && (await says(bea.d, 'drop', { did: bea.d.did })) === 'ok');
  t('any admin invites, removes a member, changes pages and settings', (await says(cal.d, 'invite', { mid: newMid(), ah: newAh(), pages: ['bookings'], exp: w.state.at + DAY })) === 'ok' && (await says(cal.d, 'remove', { mid: dot.mid })) === 'ok' && (await says(cal.d, 'pages', { mid: dot.mid, pages: ['gear'] })) === 'ok' && (await says(cal.d, 'settings', { admit: 'strict' })) === 'ok');

  // Pages and admissions of admins.
  await twin('`pages` for an admin is refused (admin): their role changes only through `admins`', 'admin', says(adminMid === null ? admin : admin, 'pages', { mid: bea.mid, pages: ['bookings'] }), says(admin, 'pages', { mid: dot.mid, pages: ['bookings'] }));
  t('…for the primary as well (admin)', (await says(bea.d, 'pages', { mid: adminMid, pages: ['bookings'] })) === 'admin');
  const beaNew = await asks(bea.mid, 'auto'), dotNew = await asks(dot.mid, 'auto');
  await twin('an admin\'s new device is never let in `auto` (via), a member\'s is', 'via', says(dot.d, 'admit', beaNew.body), says(bea.d, 'admit', dotNew.body));
  const beaByAdmin = { ...beaNew.body, via: 'admin' };
  t('…another admin lets it in (via admin), and a second admin lets the primary\'s new device in', (await says(cal.d, 'admit', beaByAdmin)) === 'ok' && (await says(bea.d, 'admit', { ...(await asks(adminMid)).body, via: 'admin' })) === 'ok');

  // Demote.
  await twin('the primary is not made a member by `admins` without stepping down: a second admin may not (primary-only)', 'primary-only', says(bea.d, 'admins', { mid: adminMid, admin: false, pages: ['bookings'], heir: bea.mid }), says(bea.d, 'admins', { mid: cal.mid, admin: false, pages: ['bookings'] }));
  t('a demote names the member\'s pages (format without them) and no heir (format)', (await says(admin, 'admins', { mid: cal.mid, admin: false })) === 'format' && (await says(admin, 'admins', { mid: cal.mid, admin: false, pages: ['bookings'], heir: bea.mid })) === 'format');
  t('…pages that go together, as any member\'s (pages)', (await says(admin, 'admins', { mid: cal.mid, admin: false, pages: ['money'] })) === 'pages');
  const before = SCOPES.filter(s => w.state.scopes[s].due);
  await add(bea.d, 'admins', { mid: cal.mid, admin: false, pages: ['bookings'] });
  const dueNow = SCOPES.filter(s => w.state.scopes[s].due), lost = SCOPES.filter(s => !['team', 'bookings'].includes(s));
  t('any admin makes another admin a member: their role and pages as given, two admins left', roleOf(cal.mid) === 'member' && w.state.members[cal.mid].pages.join() === 'bookings' && log.admins(w.state).length === 2, JSON.stringify(w.state.members[cal.mid]));
  t('…and every scope they lose falls due, the ones they keep do not', before.length === 0 && lost.every(s => dueNow.includes(s)) && !dueNow.includes('team') && !dueNow.includes('bookings'), dueNow.join(' '));
  for (const s of dueNow) await add(admin, 'rotate', { s, e: w.state.scopes[s].e + 1, kc: await keys.kcOf(keys.newScope().key, keys.newScope().blind) });
  t('a demoted admin\'s devices hold only their pages\' scopes now', log.scopesOf(w.state, cal.d.did).sort().join() === ['bookings', 'team'].join());

  // Removing and leaving.
  t('removing the primary is refused (admin), by any admin', (await says(bea.d, 'remove', { mid: adminMid })) === 'admin');
  t('removing a second admin is taken', (await says(admin, 'remove', { mid: bea.mid })) === 'ok');
  t('a second admin may leave; the primary may not', (await says(bea.d, 'leave', {})) === 'ok' && (await says(admin, 'leave', {})) === 'admin');

  // Step down.
  const noDev = await person(); await add(admin, 'admins', { mid: noDev.mid, admin: true });
  await add(noDev.d, 'drop', { did: noDev.d.did });
  for (const s of SCOPES.filter(x => w.state.scopes[x].due)) await add(admin, 'rotate', { s, e: w.state.scopes[s].e + 1, kc: await keys.kcOf(keys.newScope().key, keys.newScope().blind) });
  const down = heir => ({ mid: adminMid, admin: false, pages: ['bookings', 'crew'], heir });
  t('a step-down names an heir who has a device: an admin with none is refused (member)', (await says(admin, 'admins', down(noDev.mid))) === 'member');
  t('…an heir who is no admin is refused (member), and so is the primary as their own heir', (await says(admin, 'admins', down(dot.mid))) === 'member' && (await says(admin, 'admins', down(adminMid))) === 'member');
  t('…a second admin cannot step the primary down (primary-only)', (await says(bea.d, 'admins', down(bea.mid))) === 'primary-only');
  await add(admin, 'admins', { mid: noDev.mid, admin: false, pages: ['bookings'] }); // (the admin without a device made a member again)
  const oldRecDh = w.state.recovery.dh, stepped = await make(admin, 'admins', down(bea.mid)), mid1 = await log.reduce(w.state, stepped);
  t('the step-down: the heir is the primary admin now, and the former primary a member with their pages', mid1.admin === bea.mid && mid1.handover === true && mid1.members[adminMid].role === 'member' && mid1.members[adminMid].pages.join() === 'bookings,crew' && log.admins(mid1).join() === bea.mid);
  // Anything but the heir's recovery is refused next.
  const fresh = await keys.newRecovery();
  const next = async (me, op, body) => code(async () => log.reduce(mid1, await log.append(mid1, me, op, body, mid1.at + 1000)));
  t('after the step-down only the new primary\'s `recovery` is taken: a rotate is refused (handover)', (await next(bea.d, 'rotate', { s: 'team', e: mid1.scopes.team.e + 1, kc: mid1.scopes.team.kc })) === 'handover');
  t('…an invite (handover), a drop by the heir (handover), the former primary\'s recovery (handover)', (await next(bea.d, 'invite', { mid: newMid(), ah: newAh(), pages: ['bookings'], exp: mid1.at + DAY })) === 'handover' && (await next(bea.d, 'drop', { did: bea.d.did })) === 'handover' && (await next(admin, 'recovery', { ...fresh.pub, kc: fresh.kc })) === 'handover');
  t('…an admission by the old recovery key (handover)', await (async () => { const d = await dev(), rd = await keys.openRecovery(rec.secret, rec.bundle, rec.pub); return code(async () => log.reduce(mid1, await log.append(mid1, rd, 'admit', { mid: bea.mid, device: pub(d), via: 'recovery' }, mid1.at + 1000))); })() === 'handover');
  t('…a new recovery key the same as the old is refused (format)', (await next(bea.d, 'recovery', { ...rec.pub, kc: rec.kc })) === 'format');
  await take(stepped); await add(bea.d, 'recovery', { ...fresh.pub, kc: fresh.kc });
  t('the heir\'s new recovery key ends the handover and marks every scope due', !w.state.handover && w.state.admin === bea.mid && SCOPES.every(s => w.state.scopes[s].due) && w.state.recovery.dh === fresh.pub.dh);
  const keyNow = {}; for (const s of SCOPES) { await add(bea.d, 'rotate', { s, e: w.state.scopes[s].e + 1, kc: await keys.kcOf(keys.newScope().key, keys.newScope().blind) }); keyNow[s] = w.state.scopes[s].e; }
  const toRec = log.recipient(w.state, 'recovery');
  t('the old recovery words open nothing rotated after the step-down: every key written since is for the new recovery key', !!toRec && toRec.dh === fresh.pub.dh && toRec.dh !== oldRecDh && SCOPES.every(s => log.needs(w.state, []).filter(n => n.to === 'recovery' && n.e === keyNow[s] && n.s === s).length === 1));
  t('the new primary signs recovery, end and terms; the former primary signs none of them (admin)', (await says(bea.d, 'terms', { v: TERMS })) === 'ok' && (await says(admin, 'terms', { v: TERMS })) === 'admin' && (await says(admin, 'end', {})) === 'admin');
  t('the former primary may be removed now, and may leave; the new primary may not (admin)', (await says(bea.d, 'remove', { mid: adminMid })) === 'ok' && (await says(admin, 'leave', {})) === 'ok' && (await says(bea.d, 'leave', {})) === 'admin');
  t('a step-down by an admin who is not the primary is refused (primary-only)', await (async () => { await add(bea.d, 'admins', { mid: cal.mid, admin: true }); return says(cal.d, 'admins', { mid: bea.mid, admin: false, pages: ['bookings'], heir: cal.mid }); })() === 'primary-only');

  // Everything verifies from the genesis, and reaches this state.
  const again = await code(() => log.verify(w.entries, w.tid));
  t('the whole log verifies from its genesis', again === 'ok', again);
  let theirs = null;
  if (arg.life) { try { const st = await log.verify(arg.life.entries, arg.life.tid); theirs = keys.canon(st) === arg.life.state ? 'same' : 'different'; } catch (e) { theirs = 'refused: ' + (e && e.code); } }
  if (arg.life) t('a whole log made in ' + arg.life.from + ' verifies here and gives the same state, letter for letter', theirs === 'same', theirs);
  return { results: R, life: { tid: w.tid, entries: w.entries, state: keys.canon(w.state) } };
}

(async () => {
  const report = (where, res) => { if (!res || res.crashed) return ok(`[${where}] the cases ran`, false, res ? res.crashed : 'no answer'); for (const [name, passed, extra] of res.results) ok(`[${where}] ${name}`, passed, extra); };
  const dir = nodeCopy(ROOT), base = pathToFileURL(dir).href + '/';
  let node = null;
  try { node = await cases({ base }); report('node', node); } catch (e) { ok('[node] the cases ran', false, e && e.stack); }
  try {
    const worker = await inWorkerd(ROOT, cases, ['proto', 'keys', 'log'], { life: node && { ...node.life, from: 'Node' } });
    if (worker === null) ok('[workerd] the cases ran', false, 'needs Wrangler\'s runtime');
    else { report('workerd', worker); if (worker.life) report('node', { results: (await cases({ base, life: { ...worker.life, from: 'workerd' } })).results.slice(-1) }); }
  } catch (e) { ok('[workerd] the cases ran', false, e && e.stack); }
  fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.log('FAIL the spec crashed — ' + (e && e.stack)); process.exit(1); });
