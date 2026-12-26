// Vdex for Organisations: a guest's access coming to its end (B2; the owner's decision of 10 December 2026;
// docs/organisations-design.md §13.6). A guest is in for at most LIMITS.guestDays and is taken out by themselves after
// it (log.js `lapse`). From LIMITS.guestRemindDays before that end, the admin who invited them is asked to extend it
// or remove them: in a sheet when the app opens the team or the Team page is opened (once as the last week begins, once
// more on the last day, never more than once a day for a guest on this device), and in the Team page's Notices until
// they do one or the other. Extend 45 days is the admin's signed change of the guest's role (`pages`), with an end 45
// days from now (never more: the log refuses it); Remove guest is the Remove every member has.
// Nothing is asked of the guest. Reached only by import(), from js/org/shell.js and js/pages/team.js.
import { h, toast, announce } from '../util.js';
import { LIMITS, TIMES } from './proto.js';
import { guestsEnding } from './log.js';
import { flow, act, dateOf, out, removeMember } from './members.js';
import { css } from './where.js';

const DAY = TIMES.day;
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// Who is asked about a guest: the admin whose device signed the guest's invitation (or the change that made them a
// guest). Only an admin's devices sign either (the log's rule 3): the primary admin, whose member id stays the same
// through a recovery, is asked (B6: a team on Enterprise may have up to three admins). Should that member no longer be
// an admin, or be gone, every admin is asked. → [mid]
export function askedOf(state, mid) {
  if (!state || !has(state.members, mid)) return [];
  const isAdmin = k => has(state.members, k) && state.members[k].role === 'admin' && state.members[k].state === 'member';
  return isAdmin(state.admin) ? [state.admin] : Object.keys(state.members).filter(isAdmin);
}
// The guests whose end is near and about whom this device's member is asked, soonest first. → [{ mid, until }]
export const mine = (team, now = Date.now()) => (team && team.me && team.can && team.can('admin') ? guestsEnding(team.state, now).filter(g => askedOf(team.state, g.mid).includes(team.me.mid)) : []);

const nameOf = (team, mid) => { const m = team.member(mid) || {}; return m.name || m.email || 'Your guest'; };
const left = (until, now = Date.now()) => { const d = Math.ceil((until - now) / DAY); return d <= 1 ? 'today or tomorrow' : `in ${d} days`; };
const words = (team, g) => `${nameOf(team, g.mid)} is a guest until ${dateOf(g.until)}: their access ends ${left(g.until)}, and then they are taken out by themselves. Extend it by ${LIMITS.guestDays} days, or remove them now.`;

// Extend 45 days: the guest's role as it is, with an end LIMITS.guestDays from now. → the new end
export async function extend(team, mid) {
  const m = team.member(mid); if (!m || m.role !== 'guest') throw Object.assign(new Error('not-found'), { name: 'ApiError', code: 'not-found' });
  await team.admin.role(mid, { role: 'guest', pages: m.pages || [], days: LIMITS.guestDays });
  const until = (team.state.members[mid] || {}).until || 0, who = nameOf(team, mid);
  announce(`${who} can see it until ${dateOf(until)}.`);
  return until;
}
const buttons = (team, g, F, after) => [
  act(F, `Extend ${LIMITS.guestDays} days`, async () => { const until = await extend(team, g.mid); toast(`${nameOf(team, g.mid)} can see it until ${dateOf(until)}.`); after(); }, 'btn primary', { team, name: nameOf(team, g.mid) }),
  // (its sheet opens over the reminder, which stays: Keep them goes back to the same guest, a removal moves on)
  h('button', { class: 'btn danger', type: 'button', onclick: () => removeMember(team, g.mid, null, () => after(true)) }, 'Remove guest'),
];

// The Notices card's rows (js/org/members.js noticesCard): one for each guest, until it is done.
export function rows(team, redraw = () => {}) {
  const acts = !out(team);
  return mine(team).map(g => {
    const F = { say: text => { if (text) toast(text); }, s: null }; // (a row says what went wrong as a toast)
    return h('li', { class: 'org-notice', 'data-kind': 'guest-ends', 'data-mid': g.mid }, h('p', null, words(team, g)), acts ? h('div', { class: 'actions' }, buttons(team, g, F, () => redraw())) : null);
  });
}

// What this device has asked already, by guest: { until, stage, day }, kept with the team's own settings on this device
// (sealed, like the rest of them), so a guest's end is asked about once as the last week begins and once on the last
// day (stage 1, 2), never twice in a day; an end moved (extended) starts again.
const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const stageOf = (until, now = Date.now()) => (until - now <= DAY ? 2 : 1);
const asked = new WeakMap(); // (also in memory, should the settings not be written)
function due(team, now = Date.now()) {
  const x = team._ || {}, kept = (x.settings && x.settings.guestsAsked) || {}, mem = asked.get(team) || {};
  return mine(team, now).filter(g => [kept[g.mid], mem[g.mid]].every(a => !a || a.until !== g.until || (a.stage < stageOf(g.until, now) && a.day !== today(now))));
}
async function note(team, list, now = Date.now()) {
  const mem = asked.get(team) || {}, x = team._ || {}, live = new Set(mine(team, now).map(g => g.mid));
  for (const g of list) mem[g.mid] = { until: g.until, stage: stageOf(g.until, now), day: today(now) };
  asked.set(team, mem);
  try {
    const was = (x.settings && x.settings.guestsAsked) || {}, kept = Object.fromEntries(Object.entries({ ...was, ...mem }).filter(([mid]) => live.has(mid)));
    x.settings = { ...(x.settings || {}), guestsAsked: kept };
    if (x.db) await x.db.put('meta', 'settings', x.settings);
  } catch { /* asked again next time, at most */ }
}

// The sheet, as the team opens or the Team page does: for the guests not asked about yet at this stage, one at a time.
// Each is noted as asked only as their step is shown, so a sheet closed early leaves the others to the next time.
// `redraw`: the Team page's Notices, after one is done. → true when it was shown
let open = null;
export function remind(team, redraw = () => {}) {
  if (!team || open || out(team) || document.querySelector('.sheet')) return false;
  const list = due(team); if (!list.length) return false;
  css('people');
  const F = open = flow('A guest’s access ends soon', { keeps: true });
  const prev = F.onClose; F.onClose = () => { if (open === F) open = null; if (prev) prev(); };
  let i = 0;
  const step = () => {
    const g = list[i]; if (!g) { F.close(); return; }
    if (!mine(team).some(x => x.mid === g.mid)) { i++; step(); return; } // (done meanwhile, on another device)
    const next = () => { i++; redraw(); step(); };
    note(team, [g]);
    F.step(list.length > 1 ? `A guest’s access ends soon (${i + 1} of ${list.length})` : 'A guest’s access ends soon',
      h('p', null, words(team, g)),
      h('div', { class: 'actions' }, buttons(team, g, F, next), h('button', { class: 'btn ghost', type: 'button', onclick: next }, 'Later')));
  };
  step();
  return true;
}
