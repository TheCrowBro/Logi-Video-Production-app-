// Two acts of a team's admins as their devices would do them (B6, A2), for the organisation specs that need a second
// admin or a new primary one, without a browser. Both people are org-harness.cjs's, with `reads` at ADMINS_READS.
//   await promote(org, ada, bea)                    ada's device makes bea an admin, with the keys she lacked
//   r = await stepDown(org, ada, bea, { email })    ada steps down and bea's device accepts, with a new recovery key; `email`:
//                                                   the address bea's device sends as its own, for the team's notices (none unless given)
async function promote(org, by, who) {
  const { proto, log } = org.K; await who.sync(); await by.sync();
  const e = await by.entry('admins', { mid: who.mid, admin: true }), next = await log.reduce(by.state, e), m = by.state.members[who.mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
  for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
  const r = await by.api('POST', '/t/' + by.tid + '/log', { prev: by.state.head, entries: [e], wraps: await by.wraps(list, next) });
  if (r.status !== 200) throw new Error('not made an admin ' + JSON.stringify(r.body));
  await by.sync(); await who.sync(); return r;
}
async function stepDown(org, from, heir, { email } = {}) {
  const { proto, log, keys } = org.K, H = '/t/' + from.tid; await from.sync(); await heir.sync();
  const step = await from.entry('admins', { mid: from.mid, admin: false, pages: ['bookings'], heir: heir.mid });
  let r = await from.api('POST', H + '/handover', { entry: step }); if (r.status !== 200) return r;
  const fresh = await keys.newRecovery(), one = await log.reduce(heir.state, step), rec = await log.append(one, heir.dev, 'recovery', { ...fresh.pub, kc: fresh.kc }, step.at + 1), two = await log.reduce(one, rec), list = [];
  for (const s of proto.SCOPES) for (let e = 1; e <= two.scopes[s].e; e++) list.push({ s, e, to: 'recovery' });
  r = await heir.api('POST', H + '/log', { prev: heir.state.head, entries: [step, rec], bundle: fresh.bundle, wraps: await heir.wraps(list, two), ...(email ? { email } : {}) });
  await from.sync(); await heir.sync(); return r;
}
module.exports = { promote, stepDown };
