// Contacts (Vdex 1.8.0): the people on the Contacts page are crew, clients, or both, and are put together in groups of
// two kinds, crew teams and client companies. This file holds what more than one page needs: the kind of a person,
// which client a booking names, the groups' forms. It is fetched after the start (by the Contacts page and the
// search), so it takes from the start-up modules only what the 1.6.0 baseline exports, or tests for a newer name
// (tools/compat-any.mjs).
//
// People stay in db.crew. A person's `kind` is 'client' or 'both'; absent (or anything else) is crew, so everything
// written before 1.8.0 reads as crew without being rewritten, and saving someone as crew writes no kind at all.
// Who is in a group is kept on the person (crewTeams, companies: lists of ids), as a booking keeps its crew.
// A booking keeps its client as text, always: every page and document that prints it goes on as before. A link to a
// company or a client contact is kept beside it (clientId, and clientLinkedAs: the text when the link was made). The
// link counts only while the text is still that text: an older build that retypes the client leaves the link behind,
// and the text it typed wins.
import { h, sheet, toast, uid } from './util.js';
import * as store from './store.js';
import { openForm } from './form.js';
import { fold, groupOf } from './roles.js';

export const kindOf = c => (c && (c.kind === 'client' || c.kind === 'both') ? c.kind : 'crew');
export const isCrew = c => kindOf(c) !== 'client';
export const isClient = c => kindOf(c) !== 'crew';
export const KIND_LABEL = { crew: 'Crew', client: 'Client', both: 'Crew and client' };

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const D = () => store.db;
// Groups are shown only where the store keeps them. A page still running an older store.js (which can fetch this file
// after a deploy) holds the lists in memory but neither merges them nor cleans up after a deletion: there, no groups.
export const groupsKept = (d = D()) => Array.isArray(d.crewTeams) && Array.isArray(d.companies) && !!(store.blankDb && Array.isArray(store.blankDb().crewTeams));
const inTeam = () => !!(store.spaceShown && store.spaceShown());
// In a team, client contacts and companies are shown only where the team says this member may see them. The team code
// of this build does not answer 'clients' or 'groups' yet, so in a team they stay hidden (never shown to a guest by
// mistake); work/org answers them (contacts design §6.3). Billing details are money: shown with Money only.
export const clientsShown = () => !inTeam() || !!(store.can && store.can('clients'));
export const groupsShown = (d = D()) => groupsKept(d) && (!inTeam() || !!(store.can && store.can('groups')));
export const moneyShown = () => (store.can ? store.can('money') : true);

export const teams = (d = D()) => list(d.crewTeams);
export const companies = (d = D()) => list(d.companies);
const sameName = (a, b) => !!fold(a) && fold(a) === fold(b);
export const companyNamed = (name, d = D()) => { const hits = companies(d).filter(c => sameName(c.name, name)); return hits.length === 1 ? hits[0] : null; };
export const teamNamed = (name, d = D()) => teams(d).find(t => sameName(t.name, name)) || null;
// A person's companies that are still there, first ("their company") first.
export const companiesOf = (p, d = D()) => { const by = new Map(companies(d).map(c => [c.id, c])); return (Array.isArray(p && p.companies) ? p.companies : []).map(id => by.get(id)).filter(Boolean); };
export const teamsOf = (p, d = D()) => { const by = new Map(teams(d).map(t => [t.id, t])); return (Array.isArray(p && p.crewTeams) ? p.crewTeams : []).map(id => by.get(id)).filter(Boolean); };
export const membersOf = (group, key, d = D()) => list(d.crew).filter(p => Array.isArray(p[key]) && p[key].includes(group.id));

// Which client a booking names → { company, person, via: 'link' | 'name' | null }.
//  1. its link, while the client text is still what it was when the link was made;
//  2. else by name: the one company of that name (folded: case, accents, & and "and"), else the one client contact;
//     two of the same name are never guessed between;
//  3. a client contact's company is their first.
// Old bookings, typed before 1.8.0, find their company the moment it exists, without anything written to them.
export function resolveClient(b, d = D()) {
  const none = { company: null, person: null, via: null };
  if (!b || typeof b !== 'object') return none;
  const text = String(b.client || '').trim(), people = list(d.crew).filter(isClient);
  const withCo = (person, via) => ({ company: person ? companiesOf(person, d)[0] || null : null, person, via });
  if (b.clientId && b.client === b.clientLinkedAs) {
    const co = companies(d).find(c => c.id === b.clientId); if (co) return { company: co, person: null, via: 'link' };
    const p = people.find(x => x.id === b.clientId); if (p) return withCo(p, 'link');
  }
  if (!text) return none;
  const co = companyNamed(text, d); if (co) return { company: co, person: null, via: 'name' };
  const ps = people.filter(p => sameName(p.name, text));
  return ps.length === 1 ? withCo(ps[0], 'name') : none;
}

// The bookings a client contact is client on: the booking's client is them or one of their companies, or a
// stakeholder row is linked to them (and still carries the name it was linked as).
export function clientBookings(p, d = D()) {
  const mine = new Set(companiesOf(p, d).map(c => c.id));
  return list(d.bookings).filter(b => b.status !== 'Cancelled' && !b.practice && (() => {
    const r = resolveClient(b, d);
    return (r.person && r.person.id === p.id) || (!r.person && r.company && mine.has(r.company.id)) || list(b.stakeholders).some(s => s.contactId === p.id && s.name === s.linkedAs);
  })()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// The client names typed on bookings that are nobody on Contacts yet: [{ name, n }], most bookings first. Cancelled
// bookings count (they were clients once); the practice job does not.
export function unsavedClients(d = D()) {
  const seen = new Map();
  for (const b of list(d.bookings)) {
    const name = String(b.client || '').trim(); if (!name || b.practice || !fold(name)) continue;
    const k = fold(name), was = seen.get(k);
    if (was) { was.n++; continue; }
    if (resolveClient({ client: name }, d).via) continue;
    seen.set(k, { name, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
// One tap on "From your bookings": the name becomes a company or a client contact. No booking is written: they find it
// by name from now on.
export function saveName(name, as) {
  const ok = store.update(d => {
    if (as === 'company') d.companies.push({ id: uid(), name, phone: '', email: '', website: '', notes: '', updatedAt: Date.now() });
    else d.crew.push({ id: uid(), kind: 'client', name, jobTitle: '', phone: '', email: '', notes: '', updatedAt: Date.now() });
  });
  if (ok !== false) toast(`${name} is in your ${as === 'company' ? 'companies' : 'clients'}`);
  return ok;
}

// The company a person's Company box names: the one of that name, or a new one made in the same change. → its id.
export function companyFor(d, name) {
  const t = String(name || '').trim(); if (!t) return null;
  const hit = companyNamed(t, d) || companies(d).find(c => sameName(c.name, t)); if (hit) return hit.id;
  const co = { id: uid(), name: t, phone: '', email: '', website: '', notes: '', updatedAt: Date.now() };
  d.companies.push(co); return co.id;
}

// A client renamed (a company, or a client contact): the bookings that name them may follow. Asked after the save,
// with the number of bookings, so nothing is rewritten unasked: documents already sent keep what they had anyway.
export function offerRename(rec, oldName) {
  const now = rec.name;
  if (!oldName || !now || oldName === now) return;
  const hits = list(D().bookings).filter(b => (b.clientId === rec.id && b.client === b.clientLinkedAs) || (!b.clientId && sameName(b.client, oldName)));
  if (!hits.length) return;
  const ids = new Set(hits.map(b => b.id)), n = hits.length;
  const write = change => store.update(d => { for (const b of d.bookings) if (ids.has(b.id)) { change(b); b.updatedAt = Date.now(); } });
  const { close } = sheet('Change the client on bookings?', h('div', { class: 'stack' },
    h('p', null, `Change the client on ${n === 1 ? '1 booking' : n + ' bookings'} to “${now}”?`),
    h('p', { class: 'small muted' }, 'Quotes, invoices and call sheets already sent keep the name they had.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); write(b => { b.client = now; b.clientId = rec.id; b.clientLinkedAs = now; }); toast(n === 1 ? 'The booking was changed' : `${n} bookings were changed`); } }, 'Change them'),
      // Kept: a booking that found them by the old name is linked to them, so it still does with the new name.
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { close(); write(b => { b.clientId = rec.id; b.clientLinkedAs = b.client; }); } }, 'Keep the old name'))));
  return close;
}

// The people a group's form offers: crew for a crew team, filed by department as on a booking; clients for a company.
const teamOptions = () => list(D().crew).filter(isCrew).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => ({ value: p.id, label: p.name, hint: p.role, group: groupOf(p.role) || 'No role' }));
const companyOptions = () => list(D().crew).filter(isClient).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => ({ value: p.id, label: p.name, hint: p.jobTitle }));
// Who is in a group is written on each person, all in one change with the group itself.
function saveGroup(listKey, memberKey, rec, members) {
  let saved = null;
  const ok = store.update(d => {
    const want = new Set(members), at = d[listKey].findIndex(x => x.id === rec.id);
    saved = { ...rec, id: rec.id || uid(), updatedAt: Date.now() };
    if (at >= 0) d[listKey][at] = saved; else d[listKey].push(saved);
    for (const p of d.crew) {
      const has = Array.isArray(p[memberKey]) && p[memberKey].includes(saved.id), wants = want.has(p.id);
      if (has === wants) continue;
      p[memberKey] = wants ? [...(Array.isArray(p[memberKey]) ? p[memberKey] : []), saved.id] : p[memberKey].filter(x => x !== saved.id);
      if (!p[memberKey].length) delete p[memberKey];
      p.updatedAt = Date.now();
    }
  });
  return ok === false ? null : saved;
}

export function editTeam(t = {}) {
  const members = t.id ? membersOf(t, 'crewTeams').map(p => p.id) : [];
  openForm({
    title: t.id ? 'Edit crew team' : 'New crew team',
    values: { ...t, members },
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Wedding crew' },
      { key: 'members', label: 'People', type: 'checks', options: teamOptions(), empty: 'Add crew on the Contacts page first.' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    validate: v => { const twin = teams().find(x => x.id !== t.id && sameName(x.name, v.name)); return twin ? { key: 'name', message: `There is a crew team called ${twin.name} already` } : null; },
    onSave: v => { const { members: m, ...rec } = v; saveGroup('crewTeams', 'crewTeams', rec, m || []); },
    onDelete: t.id ? () => store.remove('crewTeams', t.id) : null,
  });
}

export function editCompany(c = {}) {
  const money = moneyShown(), members = c.id ? membersOf(c, 'companies').map(p => p.id) : [];
  openForm({
    title: c.id ? 'Edit company' : 'New company',
    values: { ...c, members },
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Harbour Brewing Co.' },
      { key: 'phone', label: 'Phone', type: 'tel' },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'website', label: 'Website', type: 'url', placeholder: 'https://…' },
      ...(money ? [
        { key: 'billingAddress', label: 'Billing address', type: 'textarea', rows: 3, hint: 'Printed under the company’s name on quotes and invoices.' },
        { key: 'taxNumber', label: 'VAT or tax number', placeholder: 'e.g. GB123456789', hint: 'Their VAT, GST or sales-tax number, printed on quotes and invoices when they need it.' },
      ] : []),
      { key: 'members', label: 'People at this company', type: 'checks', options: companyOptions(), empty: 'Add a client on the Contacts page first.' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    validate: v => { const twin = companies().find(x => x.id !== c.id && sameName(x.name, v.name)); return twin ? { key: 'name', message: `There is a company called ${twin.name} already` } : null; },
    onSave: v => { const { members: m, ...rec } = v; const saved = saveGroup('companies', 'companies', rec, m || []); if (saved && c.id) offerRename(saved, c.name); },
    onDelete: c.id ? () => store.remove('companies', c.id) : null,
  });
}

// The full list of client names from bookings, when there are more than the page shows.
export function allUnsaved(onDone) {
  const rows = unsavedClients();
  const body = h('div', { class: 'list ct-from-all' });
  const draw = () => body.replaceChildren(...unsavedClients().map(r => unsavedRow(r, () => { draw(); onDone && onDone(); })));
  draw();
  sheet(`From your bookings (${rows.length})`, body);
}
export function unsavedRow(r, after) {
  const n = r.n === 1 ? '1 booking' : `${r.n} bookings`;
  return h('div', { class: 'card ct-unsaved', 'data-name': r.name },
    h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, r.name), h('span', { class: 'muted' }, ' · ' + n)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Save ${r.name} as a company`, onclick: () => { if (saveName(r.name, 'company') !== false) after && after(); } }, '＋ Company'),
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Save ${r.name} as a client`, onclick: () => { if (saveName(r.name, 'client') !== false) after && after(); } }, '＋ Person'))));
}
