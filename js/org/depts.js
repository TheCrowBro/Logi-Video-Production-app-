// Vdex for Organisations: departments (B2, idea 8; docs/organisations-design.md §15.6). The admin makes departments
// (Camera, Sound, Edit, Office…) and puts members in one or more. They are team data, sealed like every record: the
// list is team:main's `depts` ([{ id, name, crew }], beside the team's name) and the departments a member is in are in that member's dir
// record, beside their name, so moving one member is one signed write of its own. The server sees neither a name nor
// who is in what. A department serves three ways: a filter on People; a crew group, to put its people on a booking at
// once (its members, by the crew card that carries their address, and any crew cards the admin added to it); and a
// chat room of its own (d.<id>, sealed with the team key like General: the team's admin and members can open it, never
// a freelancer or a guest, which the server keeps to (proto.js mayRoom); its members find it on this card). An older Vdex reads neither: it leaves team:main's and a dir's `depts` alone, and
// lists no department room. Reached only by import(), from the Team page and the booking's team tools.
import { h, toast, announce } from '../util.js';
import * as store from '../store.js';
import { DEPTS, roomOfDept } from './proto.js';
import { flow, act, said, say, plural, refusedOut, out } from './members.js';
import { css } from './where.js';

const newId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22); };
const nameOf = m => m.name || m.email || 'A member';

/* ---------------------------------------------------- reading ---------------------------------------------------- */
// The departments, by name.
export const list = team => (team && team.depts ? team.depts() : []).filter(d => d && d.id && d.name).sort((a, b) => a.name.localeCompare(b.name));
export const byId = (team, id) => list(team).find(d => d.id === id) || null;
// The members in a department (invitations included: they are in it from the day they join).
export const membersOf = (team, id) => team.members().filter(m => (m.depts || []).includes(id));
// The crew cards a department puts on a booking: those the admin added to it, and those of its members (a crew card
// with a member's address), each once, and only cards that are there.
export function crewOf(team, id, db = team.db) {
  const d = byId(team, id), crew = (db && Array.isArray(db.crew)) ? db.crew : []; if (!d) return [];
  const emails = new Set(membersOf(team, id).map(m => String(m.email || '').toLowerCase()).filter(Boolean)), want = new Set(d.crew || []);
  return crew.filter(c => c && c.id && (want.has(c.id) || (c.email && emails.has(String(c.email).trim().toLowerCase())))).map(c => c.id);
}
// The department names of a member, for a line under their name.
export const namesOf = (team, m) => list(team).filter(d => (m.depts || []).includes(d.id)).map(d => d.name);

/* ------------------------------------------------- the People filter ------------------------------------------------- */
// The department People is filtered by on this device ('' every one). Kept while Vdex is open.
let shownDept = '';
export const filtered = (team, people) => (shownDept && byId(team, shownDept) ? people.filter(m => (m.depts || []).includes(shownDept)) : people);
export function filterRow(team, redraw) {
  const all = list(team); if (!all.length) { shownDept = ''; return null; }
  if (shownDept && !byId(team, shownDept)) shownDept = '';
  const pick = h('select', { id: 'org-dept-filter', onchange: () => { shownDept = pick.value; redraw(); announce(shownDept ? `Showing ${byId(team, shownDept).name}` : 'Showing everyone'); } },
    h('option', { value: '' }, 'Everyone'), all.map(d => h('option', { value: d.id, selected: d.id === shownDept }, d.name)));
  return h('div', { class: 'field org-dept-filter' }, h('label', { for: 'org-dept-filter' }, 'Department'), pick);
}

/* ---------------------------------------------------- writing ---------------------------------------------------- */
// Each is one signed write (or one per member moved), through the team's outbox like any record.
export const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, DEPTS.name); // (a name as saved: import.js matches by it)
export async function save(team, { id = '', name, crew = [] }) {
  const n = clean(name); if (!n) throw said('Type a name for the department.');
  const all = team.depts(), had = all.find(d => d.id === id);
  if (all.some(d => d.id !== id && d.name.toLowerCase() === n.toLowerCase())) throw said(`There is a department called ${n} already.`);
  if (!had && all.length >= DEPTS.max) throw said(`A team can have ${DEPTS.max} departments.`);
  const dept = { ...(had && had.lead ? { lead: had.lead } : {}), id: had ? had.id : newId(), name: n, crew: [...new Set(crew)] };   // (its lead, who approves for it: B4b)
  await team.admin.depts(had ? all.map(d => (d.id === id ? dept : d)) : [...all, dept]);
  return dept;
}
// A member's departments: `add` and `drop` are ids. One write, only when something changes.
export async function move(team, mid, { add = [], drop = [] }) {
  const m = team.member(mid); if (!m) throw said('This person is not in the team any more.');
  const now = new Set(m.depts || []), was = [...now];
  for (const id of add) now.add(id); for (const id of drop) now.delete(id);
  if (now.size === was.length && was.every(id => now.has(id))) return false;
  await team.admin.inDepts(mid, [...now]);
  return true;
}
export async function remove(team, id) {
  for (const m of membersOf(team, id)) await move(team, m.mid, { drop: [id] });
  await team.admin.depts(team.depts().filter(d => d.id !== id));
}
// Put a department's people on a booking (its crew list): → how many were added.
export function addToBooking(team, bookingId, id) {
  const ids = crewOf(team, id); let added = 0;
  if (store.db !== team.db) throw said('Show the team first.');
  const ok = store.update(d => { const b = d.bookings.find(x => x.id === bookingId); if (!b) return; const have = new Set(b.crew || []); b.crew = [...(b.crew || [])]; for (const c of ids) if (!have.has(c)) { b.crew.push(c); added++; } if (added) b.updatedAt = Date.now(); });
  if (ok === false) throw said('Nothing could be changed: the team is read-only on this device.');
  return added;
}

/* ---------------------------------------------------- screens ---------------------------------------------------- */
const unreadOf = id => { try { return window.vdexTeam ? window.vdexTeam.unread(roomOfDept(id)) : { n: 0 }; } catch { return { n: 0 }; } };
export const openChat = d => window.vdexTeam && window.vdexTeam.openChat({ room: roomOfDept(d.id), title: d.name });
// The Departments card of the Team page: every department, its members, its chat; the admin's New and Change.
export function card(el, team) {
  css('people');
  const draw = () => {
    const admin = team.can('admin') && !out(team), all = list(team), me = team.me.mid, talks = team.me.role === 'admin' || team.me.role === 'member'; // (a department's chat is its admins' and members': B2)
    el.replaceChildren(h('section', { class: 'card org-card org-depts', 'aria-labelledby': 'org-depts-h' },
      h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-depts-h' }, 'Departments'), admin ? h('button', { class: 'btn ghost', type: 'button', 'data-dept-new': '', onclick: () => editSheet(team, '') }, 'New department') : null),
      all.length ? h('ul', { class: 'org-people-list' }, all.map(d => {
        const ms = membersOf(team, d.id), u = unreadOf(d.id), mine = ms.some(m => m.mid === me);
        return h('li', { class: 'org-dept', 'data-dept': d.name },
          h('p', null, h('strong', null, d.name), mine ? h('span', { class: 'muted' }, ' (yours)') : null, h('span', { class: 'muted small' }, ' · ' + plural(ms.length, 'member'))),
          ms.length ? h('p', { class: 'muted small' }, ms.map(nameOf).join(', ')) : null,
          h('div', { class: 'actions' },
            talks && h('button', { class: 'btn ghost small', type: 'button', 'data-dept-chat': '', 'aria-label': `${d.name} chat${u.n ? ', ' + plural(u.n, 'unread message') : ''}`, onclick: () => openChat(d) }, 'Chat', u.n ? h('span', { class: 'chip-n', 'aria-hidden': 'true' }, String(u.n)) : null),
            admin ? h('button', { class: 'btn ghost small', type: 'button', 'data-dept-edit': '', 'aria-label': `Change ${d.name}`, onclick: () => editSheet(team, d.id) }, 'Change') : null));
      })) : h('p', { class: 'muted small' }, admin ? 'Group people by what they do (Camera, Sound, Edit, Office) to filter People, to put a whole department on a booking, and to give each a chat.' : 'Your admin has not made any departments.'),
      all.length ? h('p', { class: 'muted small' }, 'A department’s chat is sealed with the team’s key, like General: the team’s admin and members can open it (not freelancers or guests). Its members find it here.') : null));
  };
  draw();
  const offs = [team.on('change', () => { if (el.isConnected) draw(); }), team.on('unread', () => { if (el.isConnected) draw(); })];
  return () => offs.forEach(f => f());
}

// New department, or Change one: its name, its members, and the crew cards it brings to a booking.
export function editSheet(team, id) {
  if (refusedOut(team)) return null;
  css('people');
  const d = id ? byId(team, id) : null, F = flow(d ? `Change ${d.name}` : 'New department', { keeps: true });
  const name = h('input', { id: 'org-dept-name', type: 'text', maxLength: DEPTS.name, value: d ? d.name : '', autocomplete: 'off' });
  const people = team.members(), boxes = new Map(), crewBoxes = new Map();
  const ticks = people.map(m => { const b = h('input', { type: 'checkbox', id: 'org-dept-m-' + m.mid, checked: !!d && (m.depts || []).includes(d.id) }); boxes.set(m.mid, b); return h('label', { class: 'check', for: 'org-dept-m-' + m.mid }, b, h('span', null, nameOf(m), m.state === 'invited' ? h('em', null, ' invited') : null)); });
  const crew = team.can('crew') && team.db && Array.isArray(team.db.crew) ? team.db.crew.filter(c => c && c.id) : [];
  const crewTicks = crew.map(c => { const b = h('input', { type: 'checkbox', id: 'org-dept-c-' + c.id, checked: !!d && (d.crew || []).includes(c.id) }); crewBoxes.set(c.id, b); return h('label', { class: 'check', for: 'org-dept-c-' + c.id }, b, h('span', null, c.name || 'A crew card', c.role ? h('em', null, ' ' + c.role) : null)); });
  F.step(d ? `Change ${d.name}` : 'New department',
    h('div', { class: 'field wide' }, h('label', { for: 'org-dept-name' }, 'Its name'), name),
    h('fieldset', { class: 'org-pages' }, h('legend', null, 'Members in it'), ticks),
    crew.length ? h('fieldset', { class: 'org-pages' }, h('legend', null, 'Crew it brings to a booking'), h('p', { class: 'muted small' }, 'Its members come too, by the crew card with their address.'), crewTicks) : null,
    h('div', { class: 'actions' },
      act(F, 'Save', async () => {
        const dept = await save(team, { id: d ? d.id : '', name: name.value, crew: crew.filter(c => crewBoxes.get(c.id).checked).map(c => c.id) });
        for (const m of people) { const on = boxes.get(m.mid).checked; await move(team, m.mid, on ? { add: [dept.id] } : { drop: [dept.id] }); }
        toast(d ? `${dept.name} is changed.` : `${dept.name} is made.`); F.close();
      }, 'btn primary', { team }),
      d ? act(F, 'Delete', async () => { await remove(team, d.id); toast(`${d.name} is deleted. Its chat stays, for whoever has it.`); F.close(); }, 'btn danger', { team }) : null,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}

// Choose a department (for a booking, or for a bulk action): → the sheet; onPick(dept) when one is chosen.
export function pickSheet(team, { title = 'Choose a department', intro = '', onPick }) {
  css('people');
  const F = flow(title), all = list(team);
  F.step(title, intro ? h('p', null, intro) : null,
    all.length ? h('ul', { class: 'org-people-list' }, all.map(d => h('li', null, act(F, d.name, async () => { await onPick(d, F); }, 'btn ghost', { team })))) : h('p', { class: 'muted' }, 'This team has no departments yet. The admin makes them on the Team page.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}
// A booking's "Add a department" (its page, in a team): the department's people go onto its crew list.
export function addSheet(team, booking) {
  return pickSheet(team, { title: 'Add a department', intro: `Its people go onto the crew of ${booking.title || 'this booking'}.`, onPick: (d, F) => {
    const n = addToBooking(team, booking.id, d.id);
    const words = n ? `${plural(n, 'person', 'people')} of ${d.name} added to the crew.` : `Everyone of ${d.name} with a crew card is on the crew already.`;
    toast(words); announce(words); F.close();
  } });
}
export { say };
