// Vdex for Organisations: freelancers and guests on the Team page (B2, idea 4; docs/organisations-design.md §13.6,
// §13.7). For the admin: a person's role, with what goes with it (a freelancer's crew card and the team's chat, a
// guest's pages and end), and the bookings shared with them. For a freelancer or guest: the bookings shared with them.
// What each role may open and change is enforced by keys and signatures (proto.js, log.js, shares.js), not here.
// Reached only by import(), from js/org/members.js and js/pages/team.js.
import { h, toast } from '../util.js';
import { LIMITS, TIMES } from './proto.js';
import { flow, act, said, ticks, field, closeBtn, keysChange, keysSaid, dateOf, refusedOut } from './members.js';
import { css } from './where.js';

export const ROLE_LABEL = { admin: 'Admin', member: 'Member', freelancer: 'Freelancer', guest: 'Guest' };
export const ROLE_HINT = {
  member: 'Sees the pages you tick, and the team’s chat.',
  freelancer: 'Sees only the bookings their crew card is on, and those you add: never money or rates, never the team’s people beyond the names on those bookings. Changes nothing. Takes a seat.',
  guest: `Read-only: sees the pages you tick (never Money) and the bookings you add, until the day you choose. Takes no seat (${LIMITS.guestsFree} guests at most).`,
};
export const NOT_READY = 'Every device in the team must be on the newest Vdex before you can add a freelancer or a guest. Ask your members to open Vdex and let it update, then try again.';

// The role, its pages, chat and days: one fieldset for the invitation and the role sheet. → { el, get() }
export function rolePicker(team, { role = 'member', pages = [], chat = false, until = 0 } = {}, idp = 'org-role-') {
  const sel = h('select', { id: idp + 'role' }, ['member', 'freelancer', 'guest'].map(r => h('option', { value: r, selected: r === role }, ROLE_LABEL[r])));
  const hint = h('p', { class: 'muted small', id: idp + 'hint' });
  const box = ticks(pages.length ? pages : ['bookings', 'crew', 'gear', 'venues'], idp + 'p-');
  const chatBox = h('input', { type: 'checkbox', id: idp + 'chat', checked: !!chat });
  const chatEl = h('label', { class: 'check', for: idp + 'chat' }, chatBox, h('span', null, 'The team’s chat ', h('em', null, '(they also see the team’s member list)')));
  const left = until ? Math.max(1, Math.ceil((until - Date.now()) / TIMES.day)) : 7;
  const days = h('input', { id: idp + 'days', type: 'number', min: 1, max: LIMITS.guestDays, value: String(Math.min(LIMITS.guestDays, left)) });
  // A guest's end stays as it is (`until`, which the log keeps however far away it is, even one given before the 45 days)
  // unless the admin changes the days: only then is a new end of that many days from now written.
  let touched = false; days.addEventListener('input', () => { touched = true; });
  const daysEl = field(idp + 'days', 'Days they can see it', days, (role === 'guest' && until ? `Now until ${dateOf(until)}; change this for a new end. ` : '') + `At most ${LIMITS.guestDays}. Then they are taken out by themselves.`);
  const show = () => { const r = sel.value; hint.textContent = ROLE_HINT[r]; box.el.hidden = r === 'freelancer'; chatEl.hidden = r !== 'freelancer'; daysEl.hidden = r !== 'guest'; };
  sel.addEventListener('change', show); show();
  return {
    el: h('div', { class: 'org-role' }, field(idp + 'role', 'Role', sel), hint, box.el, chatEl, daysEl),
    get() {
      const r = sel.value;
      if (r !== 'member' && !team.rolesReady) throw said(NOT_READY);
      const p = r === 'freelancer' ? [] : box.get().filter(x => r !== 'guest' || x !== 'money');
      if (r === 'member' && !p.length) throw said('Tick at least one page.');
      const d = Math.floor(Number(days.value)); if (r === 'guest' && !(d >= 1 && d <= LIMITS.guestDays)) { days.focus(); throw said(`Choose between 1 and ${LIMITS.guestDays} days.`); }
      return { role: r, pages: p, chat: r === 'freelancer' && chatBox.checked, days: d, ...(r === 'guest' && role === 'guest' && until && !touched ? { until } : {}) };
    },
  };
}
export const roleLine = m => (m.role === 'guest' && m.until ? `Guest until ${dateOf(m.until)}` : ROLE_LABEL[m.role] || 'Member');

// Somebody the staff list a company's provider keeps has removed is locked out as they become a plain member: what it says of
// that before and after (js/org/scim.js), put in once it is known.
const listSlot = ask => { const el = h('div', { hidden: true }); import('./scim.js').then(ask).then(n => { if (n) el.replaceWith(n); }).catch(() => {}); return el; };
// The admin's sheet for one person's role, crew card and shared bookings.
export function roleSheet(team, mid, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const m = team.member(mid); if (!m) return null;
  const who = m.name || m.email || 'this member', F = flow('Role', { keeps: true }), picker = rolePicker(team, m, 'org-rs-');
  const db = team.db || {}, crew = Array.isArray(db.crew) ? db.crew : [], books = (Array.isArray(db.bookings) ? db.bookings : []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 200);
  const card = h('select', { id: 'org-rs-crew' }, h('option', { value: '' }, 'None'), crew.map(c => h('option', { value: c.id, selected: c.id === m.crew }, c.name || 'A person')));
  const picked = new Set(m.shares || []), list = h('fieldset', { class: 'org-pages org-shared-pick' }, h('legend', null, 'Bookings shared with them'),
    books.length ? books.map(b => { const i = h('input', { type: 'checkbox', id: 'org-rs-b-' + b.id, checked: picked.has(b.id) }); i.addEventListener('change', () => (i.checked ? picked.add(b.id) : picked.delete(b.id))); return h('label', { class: 'check', for: 'org-rs-b-' + b.id }, i, h('span', null, (b.title || 'A booking') + (b.date ? ' · ' + b.date : ''))); }) : h('p', { class: 'muted small' }, 'No bookings yet.'));
  F.step(`Role of ${who}`,
    picker.el,
    field('org-rs-crew', 'Their crew card', card, 'A freelancer sees every booking this card is on.'),
    list, m.role === 'freelancer' || m.role === 'guest' ? listSlot(S => S.makerNote(team, mid, { stays: true })) : null,
    h('div', { class: 'actions' }, act(F, 'Save', async () => {
      const g = picker.get(), since = team.head().n, same = g.role === (m.role || 'member') && g.chat === !!m.chat && String(g.pages) === String(m.pages) && (g.role !== 'guest' || g.until === m.until);
      if (!same) await team.admin.role(mid, g);
      if (g.role !== 'member') await team.admin.link(mid, { crew: card.value, shares: [...picked] });
      after();
      if (!same && m.state !== 'invited') {
        F.step('Changing the keys', h('p', { role: 'status' }, `${who} is now ${ROLE_LABEL[g.role].toLowerCase()}. Changing the keys…`));
        const r = await keysChange(team, F, since);
        F.step('Role changed', h('p', { role: 'status' }, `${who} is now ${ROLE_LABEL[g.role].toLowerCase()}. ${keysSaid(r, who)}`), g.role === 'member' ? listSlot(S => S.lockedNote(team, mid)) : null, h('div', { class: 'actions' }, closeBtn(F, 'Done')));
      } else { toast(`${who}’s role is saved.`); F.close(); }
    }, 'btn primary', { team, name: who }), closeBtn(F, 'Cancel')));
  return F;
}

// A shared booking's shoot days' chats, those that are theirs (B5b, idea 12: js/org/unit-ui.js), fetched when there are some.
const unitSlot = (team, b) => { if (!Array.isArray(b.days) || !b.days.length) return null; const el = h('div', { class: 'org-unit-slot' }); import('./unit-ui.js').then(m => el.replaceChildren(m.dayList(team, b) || ''), () => {}); return el; };
// Its Frame.io links, to open (B6: js/org/frameio-ui.js), fetched when it has some.
const frameioSlot = b => { if (!Array.isArray(b.frameio) || !b.frameio.length) return null; const el = h('div'); import('./frameio-ui.js').then(m => el.replaceChildren(m.shared(b) || ''), () => {}); return el; };
// A freelancer's or guest's Team page: the bookings shared with them. → off()
export function sharedCard(el, team) {
  css('people');
  const draw = () => {
    const list = team.shared(), me = team.me, chats = team.sharedChats ? team.sharedChats() : [], V = window.vdexTeam;
    // Each booking's chat shared with them (B2): a freelancer reads and writes, a guest reads.
    const chatBtn = b => { const c = chats.find(x => x.id === b.id); if (!c) return null; const u = V && V.unread ? V.unread(c.room) : { n: 0 }, go = { room: c.room, title: b.title || 'Booking' };
      return h('button', { class: 'btn ghost small org-chat-btn', type: 'button', 'aria-label': u.n ? `Chat, ${u.n} unread` : 'Chat', onclick: () => (V && V.openChat ? V.openChat(go) : import('./chat.js').then(m => m.open(go))) }, 'Chat', h('span', { class: 'chip-n', 'aria-hidden': 'true' }, u.n ? String(u.n) : '')); };
    el.replaceChildren(h('section', { class: 'card org-card org-shared', 'aria-labelledby': 'org-shared-h' },
      h('h2', { id: 'org-shared-h' }, 'Shared with you'),
      h('p', { class: 'muted small' }, me.role === 'guest' ? 'What the admin shared with you, with each booking’s chat. You can look, not change.' : 'The bookings you are crewed on, with each booking’s chat.'),
      list.length ? h('ul', { class: 'org-list' }, list.map(b => h('li', { class: 'org-shared-item' },
        h('p', null, h('strong', null, b.title || 'A booking'), b.date ? ' · ' + b.date + (b.endDate && b.endDate !== b.date ? '–' + b.endDate : '') : '', b.start ? ' · ' + b.start + (b.end ? '–' + b.end : '') : ''),
        b.venue ? h('p', { class: 'small' }, b.venue.name + (b.venue.address ? ', ' + b.venue.address : '')) : b.address ? h('p', { class: 'small' }, b.address) : null,
        b.crew && b.crew.length ? h('p', { class: 'small' }, 'Crew: ' + b.crew.map(c => c.name + (c.role ? ' (' + c.role + ')' : '') + (c.call ? ' ' + c.call : '')).join(', ')) : null,
        b.gear && b.gear.length ? h('p', { class: 'small muted' }, 'Gear: ' + b.gear.join(', ')) : null,
        Array.isArray(b.held) && b.held.length ? h('p', { class: 'small org-shared-held' }, 'Checked out to you: ' + b.held.map(g => String(g.name || '') + (g.due ? ' (due back ' + g.due + ')' : '')).join(', ')) : null, // (B3a)
        b.notes ? h('p', { class: 'small org-shared-notes' }, String(b.notes).slice(0, 2000)) : null, frameioSlot(b), chatBtn(b), unitSlot(team, b))))
        : h('p', { class: 'muted' }, 'Nothing is shared with you yet.')));
  };
  draw();
  const off = team.on('change', e => { if (e && (e.shared || e.log || (e.rooms && e.rooms.length))) draw(); }), off2 = team.on('unread', () => draw());
  return () => { off(); off2(); };
}
