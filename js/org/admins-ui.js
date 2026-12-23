// Vdex for Organisations: up to three admins on the Team page (B6, A2; docs/organisations-design.md §27). Make admin
// (while the team is on Enterprise), Stop being admin, the primary admin's Step down with the heir chosen, and the
// heir's Accept, which makes them a new recovery key. What each admin may sign is the log's rule (js/org/log.js) and
// the server's (cloudflare/org/team.mjs), not this. Reached only by import(), from js/org/members.js.
import { h, toast, announce } from '../util.js';
import { ENTERPRISE, DEFAULT_PAGES, PAGE_LABEL } from './proto.js';
import { flow, act, said, ticks, field, closeBtn, keysChange, keysSaid, refusedOut, pinOk, showKey, dateOf, makerSlot } from './members.js';
import { css } from './where.js';

const nameOf = (team, mid) => { const m = team.member(mid) || {}; return m.name || m.email || 'this member'; };
// Once someone is an admin no more: whether the staff list has them locked out by it (js/org/scim.js), said when it is known.
const lockedSlot = (team, mid) => { const el = h('div', { hidden: true }); import('./scim.js').then(S => S.lockedNote(team, mid)).then(n => { if (n) el.replaceWith(n); }).catch(() => {}); return el; };
const PRIMARY_KEEPS = 'Only the primary admin keeps the recovery key, can delete the team and accepts new terms.';

// Make admin: a member gets every page, and can do what an admin does.
export function makeSheet(team, mid, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const who = nameOf(team, mid), F = flow('Make admin', { keeps: true }), n = team.admins().length;
  F.step(`Make ${who} an admin?`,
    h('p', null, `${who} will have every page and can do what an admin does: invite and remove people, change their pages, let devices in and change the team’s settings. ${PRIMARY_KEEPS}`),
    h('p', { class: 'muted small' }, `Each admin after the first takes a seat. A team on Enterprise can have ${ENTERPRISE.admins} admins; it has ${n} now.`),
    h('div', { class: 'actions' }, act(F, 'Make admin', async () => {
      await team.admin.makeAdmin(mid);
      after(); toast(`${who} is an admin now.`); announce(`${who} is an admin now.`); F.close();
    }, 'btn primary', { team, name: who }), closeBtn(F, 'Cancel')));
  return F;
}

// Stop being admin: an admin other than the primary is a member again, with the pages ticked here.
export function unmakeSheet(team, mid, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const who = mid === team.me.mid ? 'you' : nameOf(team, mid), Who = mid === team.me.mid ? 'You' : who, F = flow('Stop being admin', { keeps: true }), pages = ticks(DEFAULT_PAGES, 'org-unadmin-');
  F.step(mid === team.me.mid ? 'Stop being an admin?' : `Make ${who} a member again?`,
    h('p', null, `${Who} will be a member with the pages ticked below. Vdex changes the keys of the other pages, so ${mid === team.me.mid ? 'your' : 'their'} devices cannot read what is written there from then on.`),
    pages.el, makerSlot(team, mid, { stays: true }),
    h('div', { class: 'actions' }, act(F, 'Stop being admin', async () => {
      const now = pages.get(); if (!now.length) throw said('Tick at least one page.');
      const since = team.head().n;
      await team.admin.unmakeAdmin(mid, now);
      after();
      F.step('Changing the keys', h('p', { role: 'status' }, `${Who} ${mid === team.me.mid ? 'are' : 'is'} a member now. Changing the keys…`));
      const r = await keysChange(team, F, since);
      F.step('No longer an admin', h('p', { role: 'status' }, `${Who} ${mid === team.me.mid ? 'are' : 'is'} a member now, with ${now.map(p => PAGE_LABEL[p]).join(', ')}. ${keysSaid(r, mid === team.me.mid ? 'you' : who)}`), mid === team.me.mid ? null : lockedSlot(team, mid), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
    }, 'btn primary', { team, name: who }), closeBtn(F, 'Cancel')));
  return F;
}

// Step down: the primary admin chooses another admin to take over, and their own pages as a member. The step-down
// waits on the server for the heir (7 days), who accepts it with a new recovery key; until then nothing changes.
export async function stepDownSheet(team, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const F = flow('Step down', { keeps: true }), me = team.me.mid;
  const heirs = team.admins().filter(mid => mid !== me && ((team.member(mid) || {}).devices || []).length);
  let waiting = null; try { waiting = await team.admin.handover(); } catch { waiting = null; }
  const waitStep = w => F.step('Waiting for them to accept',
    h('p', { role: 'status' }, `${nameOf(team, w.heir)} is asked to take over as the primary admin, until ${dateOf(w.exp)}. Until they accept, you are still the primary admin and nothing changes.`),
    h('div', { class: 'actions' }, act(F, 'Take it back', async () => { await team.admin.cancelStepDown(); after(); toast('You are still the primary admin.'); F.close(); }, 'btn ghost', { team }), closeBtn(F)));
  if (waiting) { waitStep(waiting); return F; }
  if (!heirs.length) { F.step('Step down', h('p', null, 'Another admin with a device takes over from you. Make someone an admin first.'), h('div', { class: 'actions' }, closeBtn(F))); return F; }
  const sel = h('select', { id: 'org-heir' }, heirs.map(mid => h('option', { value: mid }, nameOf(team, mid)))), pages = ticks(DEFAULT_PAGES, 'org-down-');
  F.step('Step down as the primary admin',
    h('p', null, `The admin you choose becomes the primary admin. ${PRIMARY_KEEPS} They make a new recovery key when they accept, and yours stops working then.`),
    field('org-heir', 'Who takes over', sel),
    h('p', null, 'You stay in the team as a member with these pages:'), pages.el, makerSlot(team, me),
    h('div', { class: 'actions' }, act(F, 'Ask them to take over', async () => {
      const now = pages.get(); if (!now.length) throw said('Tick at least one page.');
      const exp = await team.admin.stepDown(sel.value, now);
      after(); waitStep({ heir: sel.value, exp });
    }, 'btn primary', { team }), closeBtn(F, 'Cancel')));
  return F;
}

// The heir's Accept: a new recovery key, shown and typed back, then the step-down and the key go together.
export async function acceptSheet(team, after = () => {}) {
  if (refusedOut(team) || !(await pinOk('take over as the primary admin'))) return null;
  await Promise.all([css('people'), css('shell')]);
  const F = flow('Take over as primary admin', { keeps: true });
  let w = null; try { w = await team.admin.handover(); } catch { w = null; }
  if (!w || w.heir !== team.me.mid) { F.step('Nothing to accept', h('p', null, 'No step-down is waiting for you: it was taken back, or ran out after 7 days.'), h('div', { class: 'actions' }, closeBtn(F))); return F; }
  const old = team.primary(), from = nameOf(team, old);
  // (only the primary admin's own device can sign it again: space.js handover())
  if (w.stale) { F.step('Not ready yet', h('p', { role: 'status' }, `The team has changed since ${from} asked you. ${from} must open Vdex once before you can accept: ask them to, then try again.`), h('div', { class: 'actions' }, closeBtn(F))); return F; }
  const done = () => {
    after();
    F.step('You are the primary admin', h('p', { role: 'status' }, `You are the team’s primary admin now, and ${from} is a member. Your new recovery key is set: keep it safe.`), lockedSlot(team, old), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
    announce('You are the primary admin now.');
  };
  F.step('Take over as the primary admin?',
    h('p', null, `${from} asks you to take over. ${PRIMARY_KEEPS} You make a new recovery key now: write it down, because it is the only way back in if you lose every device you use the team on.`), makerSlot(team, old, { stays: true }),
    h('div', { class: 'actions' }, act(F, 'Accept and make a new recovery key', async () => {
      const d = await team.admin.acceptHandover.draft();
      showKey(team, F, d.secret, typed => team.admin.acceptHandover.confirm(typed), done, 'Nothing has been sent yet: if you close this now, nothing changes, and you are not the primary admin.');
    }, 'btn primary', { team }), closeBtn(F, 'Not now')));
  return F;
}
