// Vdex for Organisations: Remove and hand over (B2, idea 10; docs/organisations-design.md §11.8). One action for the
// admin that takes a person out of the team and leaves nothing of theirs hanging: their place on every open booking
// (their crew card, with its call time and status) goes to a member the admin chooses (gear has no holder in Vdex yet,
// so none is handed over: B3's check-out by person brings one); then they are removed, which takes out every device of theirs, their join requests and what was shared with them, or
// their invitation is cancelled if they never came in; then the keys they held change. A short summary says what was done.
//
// Safe to run again if it is interrupted: each step looks at how things are now and does only what is left. The
// records are changed first (as edits that wait in the outbox like any other, sent even if the screen is closed), so a
// run stopped after the removal leaves only the keys to change, which every admin's device does by itself (due keys).
// Loaded only when the admin opens it, from js/org/members.js.
import { h, announce } from '../util.js';
import * as store from '../store.js';
import { flow, act, said, field, closeBtn, keysChange, keysSaid, pinOk, refusedOut, plural, makerSlot } from './members.js';
import { css } from './where.js';

const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const endOf = b => (b.endDate && b.endDate > b.date ? b.endDate : b.date);
const open = b => b && b.status !== 'Cancelled' && String(endOf(b) || '') >= today();
const without = (o, k) => { const out = { ...(o || {}) }; delete out[k]; return out; };

// What would be handed over: { bookings: [ids] }. `from`: the person's crew card.
export function plan(db, { from }) {
  return { bookings: (db.bookings || []).filter(b => from && open(b) && Array.isArray(b.crew) && b.crew.includes(from)).map(b => b.id) };
}
// The crew card that is this member's: the one with their address, or else the one with their name (only when one
// card alone matches), or their directory link (a freelancer's, §13.6). '' when none is.
export function cardOf(crew, m) {
  if (!m) return '';
  const one = list => (list.length === 1 ? list[0].id : ''), low = v => String(v || '').trim().toLowerCase();
  return (m.crew && crew.some(c => c.id === m.crew) ? m.crew : '') || (low(m.email) && one(crew.filter(c => low(c.email) === low(m.email)))) || (low(m.name) && one(crew.filter(c => low(c.name) === low(m.name)))) || '';
}
// One booking with `from` replaced by `to` on its crew (or taken off, where `to` is there already or none is given),
// with the call time and status that went with it.
export function swap(b, from, to) {
  const crew = b.crew.filter(c => c !== from), call = b.crewCall || {}, status = b.crewStatus || {};
  if (to && !crew.includes(to)) crew.splice(b.crew.indexOf(from), 0, to);
  const out = { ...b, crew, crewCall: without(call, from), crewStatus: without(status, from) };
  if (to && call[from] !== undefined && out.crewCall[to] === undefined) out.crewCall[to] = call[from];
  if (to && status[from] !== undefined && out.crewStatus[to] === undefined) out.crewStatus[to] = status[from];
  return out;
}

// The whole action. `step(text)`: said as each part starts. `F`: the sheet, for the keys' wait. → the summary:
// { bookings (moved to the card that took the place), off (the person only taken off the crew), devices, invitation, removed, keys }.
export async function handOver(team, { mid, to, from = '', toCard = '' }, { step = () => {}, F = null, removed = async () => {} } = {}) {
  if (!(store.spaceShown ? store.spaceShown() === team.tid : false)) throw said('Open the team in Vdex first.');
  const m = team.member(mid), who = (m && (m.name || m.email)) || 'This person', sum = { bookings: 0, off: 0, devices: 0, invitation: false, removed: false, keys: '' };
  if (to === mid || (to && !team.member(to))) throw said('Choose who takes over.');
  // 1. Their open bookings, to the member chosen.
  step(`Handing over ${who}’s bookings…`);
  const p = plan(store.db, { from }), card = toCard && toCard !== from ? toCard : ''; // (their own card taking their place is none)
  if (p.bookings.length) {
    store.update(d => {
      for (const b of d.bookings) if (p.bookings.includes(b.id) && b.crew.includes(from)) { Object.assign(b, swap(b, from, card)); if (card) sum.bookings++; else sum.off++; }
    });
  }
  // 2. Out of the team: every device, join request and share with the removal, or the invitation cancelled.
  const now = team.member(mid), since = team.head().n;
  if (now && now.state === 'invited') { step(`Cancelling ${who}’s invitation…`); await team.admin.uninvite(mid); sum.invitation = true; }
  else if (now && now.state === 'member') { step(`Removing ${who} and their devices…`); sum.devices = now.devices.length; await team.admin.remove(mid); sum.removed = true; await removed(); }
  // 3. The keys they held.
  if (F) { step('Changing the keys…'); sum.keys = await keysChange(team, F, since); }
  return sum;
}
export function summary(sum, who, toName) {
  const out = [];
  if (sum.bookings) out.push(`${plural(sum.bookings, 'open booking')} moved to ${toName}.`);
  if (sum.off) out.push(`${who} was taken off the crew of ${plural(sum.off, 'open booking')}: no crew card took their place.`);
  if (!sum.bookings && !sum.off) out.push('Nothing to hand over.');
  if (sum.removed) out.push(`${who} is no longer in the team${sum.devices ? `, and their ${plural(sum.devices, 'device')} stopped syncing` : ''}.`);
  else if (sum.invitation) out.push(`${who}’s invitation is cancelled.`);
  else out.push(`${who} was already out of the team.`);
  return out;
}

// The admin's sheet: who takes over, which crew cards, then the action and its summary.
export function handOverSheet(team, mid, from, redraw = () => {}) {
  if (refusedOut(team)) return null;
  const m = team.member(mid); if (!m) return null;
  if (from) from.close();
  css('people');
  const who = m.name || m.email || 'this member', F = flow(`Remove and hand over`, { keeps: true });
  const db = store.db, crew = Array.isArray(db.crew) ? db.crew : [];
  const others = team.members().filter(o => o.mid !== mid && o.state === 'member' && (o.role === 'admin' || o.role === 'member'));
  const cardSel = (id, chosen) => h('select', { id }, h('option', { value: '' }, 'None'), crew.map(c => h('option', { value: c.id, selected: c.id === chosen }, c.name || 'A person')));
  const toSel = h('select', { id: 'org-ho-to' }, others.map(o => h('option', { value: o.mid }, (o.name || o.email || 'A member') + (o.mid === team.me.mid ? ' (you)' : ''))));
  const fromCard = cardSel('org-ho-from', cardOf(crew, m)), toCard = cardSel('org-ho-card', cardOf(crew, others[0]));
  const count = h('p', { class: 'muted small', role: 'status' });
  const show = () => { const p = plan(db, { from: fromCard.value }); const n = p.bookings.length, card = toCard.value && toCard.value !== fromCard.value;
    count.textContent = !fromCard.value ? 'Choose their crew card: with none, their bookings stay as they are.' : `${plural(n, 'open booking')} to hand over.` + (n && !card ? ' With no crew card to take their place, they are only taken off the crew.' : ''); };
  toSel.addEventListener('change', () => { toCard.value = cardOf(crew, others.find(x => x.mid === toSel.value)); show(); });
  fromCard.addEventListener('change', show); toCard.addEventListener('change', show); show();
  const links = h('div'); let note = null;   // (the client links they made: js/org/clinks-ui.js, loaded only now)
  import('./clinks-ui.js').then(U => { note = U.departNote(team, mid, who); links.replaceWith(note.el); note.say = U.departSaid; }).catch(() => {});
  F.step(`Remove ${who} and hand over`,
    h('p', null, `${who}’s place on every open booking goes to the person you choose. Then ${who} is removed with every device, and the keys they held change.`),
    field('org-ho-to', 'Who takes over', toSel),
    field('org-ho-from', `${who}’s crew card`, fromCard),
    field('org-ho-card', 'The crew card that takes their place', toCard),
    count,
    links, makerSlot(team, mid),
    h('div', { class: 'actions' }, act(F, 'Remove and hand over', async () => {
      if (refusedOut(team) || !(await pinOk(`remove ${who} from the team`))) return;
      const to = toSel.value, toName = (team.member(to) || {}).name || (team.member(to) || {}).email || 'them';
      const line = h('p', { role: 'status' });
      F.step('Remove and hand over', line);
      let gone = '';
      const sum = await handOver(team, { mid, to, from: fromCard.value, toCard: toCard.value }, { step: t => { line.textContent = t; }, F, removed: async () => { if (note) gone = note.say(await note.after()); } });
      redraw();
      const words = [...summary(sum, who, toName), ...(gone ? [gone] : [])];
      F.step('Done', h('ul', { class: 'org-list org-ho-summary' }, [...words, keysSaid(sum.keys, who)].map(t => h('li', null, t))), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
      announce(words.join(' '));
    }, 'btn danger', { team, name: who }), closeBtn(F, 'Cancel')));
  return F;
}
