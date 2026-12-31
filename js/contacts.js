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
import { icon } from './icons.js';
import * as store from './store.js';
import { openForm } from './form.js';
// Names are compared as fold() in js/roles.js compares them (case, accents, & for "and", punctuation), written out here:
// the Bookings page fetches this file as it draws, and the list of roles (js/roles.js, large) must not come with it. The
// crew team form, which files people by department, fetches that file when it opens.
const foldNow = s => { const t = String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return t.replace(/[’']/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || t.replace(/\s+/g, ' ').trim(); };
// Folding is slow next to a look-up, and the same few hundred names are folded over and over as the Contacts page
// draws (each keystroke in its search): each name is folded once, and the list starts again when it grows large.
const folded = new Map();
const fold = s => { const k = String(s ?? ''); let f = folded.get(k); if (f === undefined) { if (folded.size > 5000) folded.clear(); f = foldNow(k); folded.set(k, f); } return f; };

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
// A change that writes the records of more than one page at once (a contact and the bookings linked to them, a booking
// and a new client contact) is made, in a team, only where this member may change each of them: they write the team's
// records at all (not a guest or a freelancer: store.can('write'), which a team build before it does not answer, so
// nothing) and hold each page named. On one's own Vdex: always.
export const mayChange = (...what) => !inTeam() || (!!store.can && store.can('write') && what.every(w => store.can(w)));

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
// R: the look-ups of resolver(d), when many bookings are resolved at once (clientIndex); made here otherwise.
export function resolveClient(b, d = D(), R = null) {
  const none = { company: null, person: null, via: null };
  if (!b || typeof b !== 'object') return none;
  const text = String(b.client || '').trim();
  if (!R && !(b.clientId && b.client === b.clientLinkedAs) && !text) return none;
  R = R || resolver(d);
  const withCo = (person, via) => ({ company: person ? R.firstCo(person) : null, person, via });
  if (b.clientId && b.client === b.clientLinkedAs) {
    const co = R.coById.get(b.clientId); if (co) return { company: co, person: null, via: 'link' };
    const p = R.personById.get(b.clientId); if (p) return withCo(p, 'link');
  }
  if (!text) return none;
  const k = fold(text); if (!k) return none;
  const cos = R.cosNamed.get(k) || []; if (cos.length === 1) return { company: cos[0], person: null, via: 'name' };
  const ps = R.peopleNamed.get(k) || [];
  return ps.length === 1 ? withCo(ps[0], 'name') : none;
}
// The look-ups resolveClient needs, made once: companies and client contacts by id and by folded name.
export function resolver(d = D()) {
  const cos = companies(d), people = list(d.crew).filter(isClient), by = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (k) m.set(k, [...(m.get(k) || []), r]); } return m; };
  const coById = new Map(cos.map(c => [c.id, c]));
  return { coById, personById: new Map(people.map(p => [p.id, p])), cosNamed: by(cos, c => fold(c.name)), peopleNamed: by(people, p => fold(p.name)),
    firstCo: p => (Array.isArray(p.companies) ? p.companies : []).map(id => coById.get(id)).find(Boolean) || null };
}

// Who is client on which booking, worked out once for all of them (the Contacts page draws a card for each client, and
// asking for each would resolve every booking again per card): → Map of 'p:' person id, 'c:' company id (a booking
// whose client is the company and no one person) and 's:' a stakeholder's contact id, to the bookings, by date.
// Cancelled bookings and the practice job are not counted.
export function clientIndex(d = D()) {
  const R = resolver(d), idx = new Map(), add = (k, b) => { const a = idx.get(k); if (!a) idx.set(k, [b]); else if (a[a.length - 1] !== b) a.push(b); };
  const bookings = list(d.bookings).filter(b => b.status !== 'Cancelled' && !b.practice).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const b of bookings) {
    const r = resolveClient(b, d, R);
    if (r.person) add('p:' + r.person.id, b); else if (r.company) add('c:' + r.company.id, b);
    for (const s of list(b.stakeholders)) if (s.contactId && s.name === s.linkedAs) add('s:' + s.contactId, b);
  }
  return idx;
}
// The bookings a client contact is client on: the booking's client is them or one of their companies, or a
// stakeholder row is linked to them (and still carries the name it was linked as). idx: clientIndex(d), when made.
export function clientBookings(p, d = D(), idx = null) {
  idx = idx || clientIndex(d);
  const hits = new Set([...(idx.get('p:' + p.id) || []), ...(idx.get('s:' + p.id) || []), ...companiesOf(p, d).flatMap(c => idx.get('c:' + c.id) || [])]);
  return [...hits].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// The client names typed on bookings that are nobody on Contacts yet: [{ name, n }], most bookings first. Cancelled
// bookings count (they were clients once); the practice job does not. A name that two companies or two client
// contacts share is somebody on Contacts (which one is not guessed), so it is not offered to be saved a third time.
export function unsavedClients(d = D()) {
  const seen = new Map(), known = new Set([...companies(d).map(c => fold(c.name)), ...list(d.crew).filter(isClient).map(p => fold(p.name))].filter(Boolean));
  for (const b of list(d.bookings)) {
    const name = String(b.client || '').trim(); if (!name || b.practice || !fold(name)) continue;
    const k = fold(name), was = seen.get(k);
    if (was) { was.n++; continue; }
    if (known.has(k)) continue;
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
  if (!oldName || !now || oldName === now || !mayChange('bookings')) return;   // (in a team without Bookings to change: the bookings stay as they are)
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
const teamOptions = groupOf => list(D().crew).filter(isCrew).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => ({ value: p.id, label: p.name, hint: p.role, group: groupOf(p.role) || 'No role' }));
const companyOptions = () => list(D().crew).filter(isClient).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => ({ value: p.id, label: p.name, hint: p.jobTitle }));
// Who is in a group is written on each person, all in one change with the group itself. Only the people the form
// offered (`offered`, their ids) are changed: someone in the group who is no longer of its kind (a crew member made a
// client, for a crew team) had no box, and keeps the group hidden, as their card keeps the other kind's fields, so
// making them crew again puts them back in it.
function saveGroup(listKey, memberKey, rec, members, offered) {
  let saved = null;
  const ok = store.update(d => {
    const want = new Set(members), at = d[listKey].findIndex(x => x.id === rec.id);
    saved = { ...rec, id: rec.id || uid(), updatedAt: Date.now() };
    if (at >= 0) d[listKey][at] = saved; else d[listKey].push(saved);
    for (const p of d.crew) {
      if (offered && !offered.has(p.id)) continue;
      const has = Array.isArray(p[memberKey]) && p[memberKey].includes(saved.id), wants = want.has(p.id);
      if (has === wants) continue;
      p[memberKey] = wants ? [...(Array.isArray(p[memberKey]) ? p[memberKey] : []), saved.id] : p[memberKey].filter(x => x !== saved.id);
      if (!p[memberKey].length) delete p[memberKey];
      p.updatedAt = Date.now();
    }
  });
  return ok === false ? null : saved;
}

export async function editTeam(t = {}) {
  let groupOf = () => '';
  try { ({ groupOf } = await import('./roles.js')); } catch { /* offline and not kept: the people unfiled */ }
  const members = t.id ? membersOf(t, 'crewTeams').map(p => p.id) : [], opts = teamOptions(groupOf), offered = new Set(opts.map(o => o.value));
  openForm({
    title: t.id ? 'Edit crew team' : 'New crew team',
    values: { ...t, members },
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Wedding crew' },
      { key: 'members', label: 'People', type: 'checks', options: opts, empty: 'Add crew on the Contacts page first.' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    validate: v => { const twin = teams().find(x => x.id !== t.id && sameName(x.name, v.name)); return twin ? { key: 'name', message: `There is a crew team called ${twin.name} already` } : null; },
    onSave: v => { const { members: m, ...rec } = v; saveGroup('crewTeams', 'crewTeams', rec, m || [], offered); },
    onDelete: t.id ? () => store.remove('crewTeams', t.id) : null,
  });
}

export function editCompany(c = {}) {
  const money = moneyShown(), members = c.id ? membersOf(c, 'companies').map(p => p.id) : [], opts = companyOptions(), offered = new Set(opts.map(o => o.value));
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
      { key: 'members', label: 'People at this company', type: 'checks', options: opts, empty: 'Add a client on the Contacts page first.' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    validate: v => { const twin = companies().find(x => x.id !== c.id && sameName(x.name, v.name)); return twin ? { key: 'name', message: `There is a company called ${twin.name} already` } : null; },
    onSave: v => { const { members: m, ...rec } = v; const saved = saveGroup('companies', 'companies', rec, m || [], offered); if (saved && c.id) offerRename(saved, c.name); },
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
// A saved name leaves the list as it is drawn again, and the button that saved it with it: the focus goes to the row
// now in its place (the next name), or, the list emptied, to the Companies fold on the page or the sheet's Close.
export function unsavedRow(r, after) {
  const n = r.n === 1 ? '1 booking' : `${r.n} bookings`;
  const save = as => e => {
    const row = e.currentTarget.closest('.ct-unsaved'), inSheet = row && row.closest('.ct-from-all'), sheetBox = inSheet && inSheet.closest('.sheet');
    const at = row && row.parentElement ? [...row.parentElement.children].indexOf(row) : 0;
    if (saveName(r.name, as) === false) return;
    after && after();
    const next = () => {
      const rows = [...document.querySelectorAll(inSheet ? '.ct-from-all > .ct-unsaved' : '.ct-from-bookings .list > .ct-unsaved')];
      const to = rows.length ? rows[Math.min(at, rows.length - 1)].querySelector('button') : inSheet ? sheetBox && sheetBox.querySelector('.sheet-head button[aria-label="Close"]') : document.querySelector('#page details[data-fold="companies"] > summary');
      if (to && to.isConnected) to.focus({ preventScroll: false });
    };
    next(); setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) next(); }, 30);
  };
  return h('div', { class: 'card ct-unsaved', 'data-name': r.name },
    h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, r.name), h('span', { class: 'muted' }, ' · ' + n)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Save ${r.name} as a company`, onclick: save('company') }, icon('plus'), ' Company'),
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Save ${r.name} as a client`, onclick: save('client') }, icon('plus'), ' Person'))));
}

/* ------------------------------ on a booking (Part 2) ------------------------------ */
// The booking's form and page fetch this file when the Bookings page first draws (js/pages/bookings.js); until it has
// arrived, or where it could not, they are what they were in 1.7: the client a typed name, the stakeholders typed rows.

// Anything on Contacts that a client name could mean: a company or a client contact of that name (folded).
export const anyNamed = (text, d = D()) => !!fold(text) && (companies(d).some(c => sameName(c.name, text)) || list(d.crew).some(p => isClient(p) && sameName(p.name, text)));
// The names the Client box offers as it is typed: companies, then client contacts (the exact text a pick would save).
export const clientNames = (d = D()) => [...new Set([...companies(d).map(c => c.name), ...list(d.crew).filter(isClient).map(p => p.name)].filter(Boolean))];
// The link a booking's client gets as it is saved → { clientId, clientLinkedAs } or null. What was picked from the
// list, while the box still holds its name (two people of one name: the one picked); else the one company, or else
// the one client contact, of that name; else nothing (a typed name stays a typed name).
export function linkFor(text, pickId, d = D()) {
  const t = String(text || '').trim(); if (!t) return null;
  const rec = pickId && (companies(d).find(c => c.id === pickId) || list(d.crew).find(p => p.id === pickId && isClient(p)));
  if (rec && sameName(rec.name, t)) return { clientId: rec.id, clientLinkedAs: text };
  const r = resolveClient({ client: t }, d), hit = r.via && (r.person || r.company);
  return hit ? { clientId: hit.id, clientLinkedAs: text } : null;
}

// The Client box's helpers on a booking's form: the 📇 From Contacts button and, while the typed name is nobody on
// Contacts, the offer to save it as a company or a client. Nothing is offered unasked: neither is chosen until tapped,
// so a booking saved as before adds nothing. `st` is the form's state: { id (what was picked), as, input }.
export function clientState(b) { return { id: b.clientId && b.client === b.clientLinkedAs ? b.clientId : null, as: null, input: null }; }
export function clientTool(st) {
  return (form, input) => {
    st.input = input;
    const toggle = (as, label) => h('button', { type: 'button', class: 'btn ghost small', 'aria-pressed': 'false', 'data-as': as, onclick: () => { st.as = st.as === as ? null : as; mark(); } }, label);
    const asCo = toggle('company', 'A company'), asCl = toggle('client', 'A client');
    // Not a live region: its words change with each letter typed, and would be read out over the typing each time.
    // A screen reader meets the offer after the box, where it is, as the buttons that follow it.
    const said = h('span', null);
    const offer = h('div', { class: 'small client-offer', hidden: true }, said, ' Save it as: ', asCo, ' ', asCl);
    const mark = () => { asCo.setAttribute('aria-pressed', String(st.as === 'company')); asCl.setAttribute('aria-pressed', String(st.as === 'client')); };
    const check = () => {
      const t = input.value.trim(), show = !!t && !anyNamed(t) && mayChange('crew', 'clients');
      offer.hidden = !show; if (!show) { st.as = null; mark(); } else said.textContent = `“${t}” is not in your Contacts.`;
    };
    input.addEventListener('input', check); check();
    const pick = h('button', { type: 'button', class: 'btn ghost small ct-pick-client', onclick: () => pickClient(rec => { input.value = rec.name; st.id = rec.id; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); }) }, icon('crew'), ' From Contacts');
    return h('div', { class: 'ct-client-tools' }, pick, offer);
  };
}
// At the save, inside the booking's own change: the company or client offered is made, and the booking linked.
export function applyClient(d, item, st) {
  const t = String(item.client || '').trim();
  if (st && st.as && t && !anyNamed(t, d)) {
    const id = uid(), now = Date.now();
    if (st.as === 'company') d.companies.push({ id, name: t, phone: '', email: '', website: '', notes: '', updatedAt: now });
    else d.crew.push({ id, kind: 'client', name: t, jobTitle: '', phone: '', email: '', notes: '', updatedAt: now });
    st.id = id; st.made = st.as;
  }
  const link = linkFor(item.client, st && st.id, d);
  if (link) Object.assign(item, link); else { delete item.clientId; delete item.clientLinkedAs; }
}

// A searchable list in a sheet, each row a button. groups: [[heading, [{ id, name, sub, rec }]]].
function chooser(title, groups, onPick, { foot, empty: none = 'Nobody on your Contacts yet.' } = {}) {
  const q = h('input', { type: 'search', class: 'ct-choose-q', placeholder: 'Search…', 'aria-label': 'Search ' + title.toLowerCase(), autocomplete: 'off' });
  const box = h('div', { class: 'ct-choose' });
  const draw = () => {
    const f = fold(q.value), hit = r => !f || fold([r.name, r.sub].join(' ')).includes(f);
    const parts = groups.map(([head, rows]) => [head, rows.filter(hit)]).filter(([, rows]) => rows.length);
    box.replaceChildren(...(parts.length ? parts.map(([head, rows]) => h('div', { class: 'ct-choose-group' }, h('h4', null, head), h('div', { class: 'list' },
      rows.map(r => h('button', { type: 'button', class: 'card ct-choice', 'data-id': r.id, onclick: () => { close(); onPick(r.rec); } }, h('strong', null, r.name), r.sub && h('span', { class: 'muted small' }, ' · ' + r.sub)))))) : [h('p', { class: 'muted' }, groups.some(g => g[1].length) ? 'No matches.' : none)]));
  };
  q.addEventListener('input', draw); draw();
  const { close } = sheet(title, h('div', { class: 'stack' }, q, box, foot && h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => close() }, foot))));
  setTimeout(() => q.focus(), 0);
  return close;
}
const personSub = (p, d = D()) => [p.jobTitle, (companiesOf(p, d)[0] || {}).name].filter(Boolean).join(' · ');
export function pickClient(onPick) {
  const byName = (a, b) => String(a.name).localeCompare(String(b.name));
  return chooser('Choose the client', [
    ['Companies', companies().slice().sort(byName).map(c => ({ id: c.id, name: c.name, sub: membersOf(c, 'companies').filter(isClient).map(p => p.name).slice(0, 3).join(', '), rec: c }))],
    ['Clients', list(D().crew).filter(isClient).sort(byName).map(p => ({ id: p.id, name: p.name, sub: personSub(p), rec: p }))],
  ], onPick, { foot: 'Type a name instead', empty: 'No companies or clients on your Contacts yet.' });
}
// A stakeholder from Contacts: the people at the booking's company first (as the Client box names it now), then the rest.
export function pickStakeholder(st, add) {
  const text = st && st.input ? st.input.value : '';
  const r = resolveClient({ client: text, clientId: st && st.id, clientLinkedAs: text }), co = r.company;
  const people = list(D().crew).filter(isClient).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const at = co ? people.filter(p => (p.companies || []).includes(co.id)) : [], rest = people.filter(p => !at.includes(p));
  const row = p => ({ id: p.id, name: p.name, sub: personSub(p), rec: p });
  return chooser('Add a client contact', [...(at.length ? [[`At ${co.name}`, at.map(row)]] : []), [at.length ? 'Other clients' : 'Clients', rest.map(row)]],
    p => add({ name: p.name, role: p.jobTitle || '', phone: p.phone || '', email: p.email || '', contactId: p.id, linkedAs: p.name }), { empty: 'No client contacts on your Contacts yet.' });
}
// A row picked from Contacts stays linked while its name is the one it was picked with; retyped, it is a typed row.
export function keepRowLinks(rows) {
  return (Array.isArray(rows) ? rows : []).map(r => { if (!r || r.contactId == null || r.name === r.linkedAs) return r; const c = { ...r }; delete c.contactId; delete c.linkedAs; return c; });
}
export const rowContact = (s, d = D()) => (s && s.contactId && s.name === s.linkedAs ? list(d.crew).find(p => p.id === s.contactId && isClient(p)) || null : null);
// A typed stakeholder whose name is no client contact can be saved as one.
export const rowSavable = (s, d = D()) => mayChange('bookings', 'crew', 'clients') && !!(s && String(s.name || '').trim()) && !rowContact(s, d) && !list(d.crew).some(p => isClient(p) && sameName(p.name, s.name));
// One tap: the typed row becomes a client contact at the booking's company (if it has one), and the row is linked to
// them, in one change.
export function saveRow(bookingId, index) {
  let made = null, co = null;
  const ok = store.update(d => {
    const b = list(d.bookings).find(x => x.id === bookingId), s = b && Array.isArray(b.stakeholders) ? b.stakeholders[index] : null;
    if (!s || !rowSavable(s, d)) return;
    const r = resolveClient(b, d); co = r.company;
    made = { id: uid(), kind: 'client', name: String(s.name).trim(), jobTitle: s.role || '', phone: s.phone || '', email: s.email || '', notes: '', ...(co ? { companies: [co.id] } : {}), updatedAt: Date.now() };
    d.crew.push(made);
    b.stakeholders = b.stakeholders.map((x, i) => (i === index ? { ...x, contactId: made.id, linkedAs: x.name } : x));
    b.updatedAt = Date.now();
  });
  if (ok !== false && made) toast(`${made.name} is in your Contacts${co ? ', at ' + co.name : ''}`);
  return made;
}
// A client name on a booking that is nobody on Contacts: saved as a company or a client from the booking's page. No
// booking is written: it finds them by name from then on.
export function saveClientSheet(name, after) {
  const as = which => () => { close(); if (saveName(name, which) !== false) after && after(); };
  const { close } = sheet(`Save “${name}” to Contacts`, h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'A company holds the client contacts who work there and its billing details; a client is one person.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: as('company') }, 'As a company'),
      h('button', { class: 'btn ghost', type: 'button', onclick: as('client') }, 'As a client'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Cancel'))));
  return close;
}

// Crew teams on a booking: a team adds its crew to the booking's crew (the people not on it yet). The booking keeps no
// team: only its people, as if each had been ticked.
export const teamCrew = (t, d = D()) => membersOf(t, 'crewTeams', d).filter(isCrew).map(p => p.id);
export function addTeamSheet(b) {
  const on = new Set(Array.isArray(b.crew) ? b.crew : []);
  const rows = teams().slice().sort((a, b2) => String(a.name).localeCompare(String(b2.name))).map(t => {
    const ids = teamCrew(t), missing = ids.filter(id => !on.has(id)), none = !missing.length;
    return h('button', { type: 'button', class: 'card ct-choice ct-team-choice', 'data-id': t.id, disabled: none || null, onclick: () => { close(); addTeam(b.id, t); } },
      h('strong', null, icon('people'), ' ' + t.name), h('span', { class: 'muted small' }, ' · ' + (!ids.length ? 'nobody in it yet' : none ? 'all on this booking' : `${missing.length} to add`)));
  });
  const { close } = sheet('Add a crew team', h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Its people join this booking’s crew. You can still take anyone off.'), h('div', { class: 'list' }, rows)));
  return close;
}
export function addTeam(bookingId, t) {
  let n = 0;
  if (!mayChange('bookings', 'crew')) return 0;
  const ok = store.update(d => {
    const b = list(d.bookings).find(x => x.id === bookingId); if (!b) return;
    const have = new Set(Array.isArray(b.crew) ? b.crew : []), add = teamCrew(t, d).filter(id => !have.has(id));
    n = add.length; if (!n) return;
    b.crew = [...have, ...add]; b.updatedAt = Date.now();
  });
  if (ok !== false) toast(n ? `${n === 1 ? '1 person' : n + ' people'} added from ${t.name}` : `Everyone in ${t.name} is on this booking already`);
  return n;
}
// The booking form's "Add a crew team" boxes: ticking one ticks its people under Crew (form.js `adds`).
export const bookingTeamOptions = () => teams().map(t => { const ids = teamCrew(t); return { value: t.id, label: t.name, hint: ids.length === 1 ? '1 person' : `${ids.length} people`, adds: { crew: ids } }; });

// A contact's details changed on Contacts reach the stakeholder rows linked to them on bookings still to come (past
// bookings keep their rows as they were: call sheets already sent). Inside the contact's own change.
export function flowToRows(d, before, after, endOf, today) {
  const keys = [['name', 'name'], ['phone', 'phone'], ['email', 'email'], ['jobTitle', 'role']].filter(([k]) => (before[k] || '') !== (after[k] || ''));
  if (!keys.length || !before.id || !mayChange('bookings')) return 0;   // (in a team, bookings this member may not change are left as they are: the contact is saved all the same)
  let n = 0;
  for (const b of list(d.bookings)) {
    if (!Array.isArray(b.stakeholders) || (endOf ? endOf(b) : b.endDate || b.date) < today) continue;
    // A row a shared link brought keeps the link's name: the link tells its rows apart by name (js/share-import.js), and
    // would bring the old name back beside a renamed row the next time it updates the booking.
    const brought = new Set(b.shared && Array.isArray(b.shared.contacts) ? b.shared.contacts : []);
    let hit = false;
    b.stakeholders = b.stakeholders.map(s => {
      if (!s || s.contactId !== before.id || s.name !== s.linkedAs) return s;
      const c = { ...s }; let changed = false;
      for (const [k, to] of keys) if (!(to === 'name' && brought.has(String(s.name).trim().toLowerCase())) && (c[to] || '') !== (after[k] || '')) { c[to] = after[k] || ''; changed = true; }
      if (!changed) return s;
      c.linkedAs = c.name; hit = true; return c;
    });
    if (hit) { b.updatedAt = Date.now(); n++; }
  }
  return n;
}
// Where a booking's client is on Contacts: the company's card, or the client contact's.
export const openClient = r => import('./search.js').then(m => m.openRecord(r.company && !r.person ? 'company' : 'crew', r.person ? r.person.id : r.company.id));

// What the Bookings page (js/pages/bookings.js, a start-up module) takes from here, so its own start-up bytes stay
// small. It fetches this file as it first draws; until it has arrived, or where it could not, the booking's form and
// page are what they were in 1.7.
//
// The booking's form: the Client box with its list, picker and offer (where clients are shown), stakeholders from
// Contacts, and "Add a crew team" above Crew. At the save, the company or client the box offered is made first, then
// the booking is saved linked to it; a stakeholder row stays linked while it keeps the name it was picked with. The
// form's own save is given that step (`apply`, its third argument) to take once the booking is really saved: a save
// that asks first (a team's double-booking check) and is then changed or given up makes no contact.
// (A save that takes no third argument has the step taken before it.)
export function bookingForm(b, o) {
  const st = clientsShown() ? clientState(b) : null, teamsOn = groupsShown() && teams().length > 0, fields = [];
  for (let f of o.fields) {
    if (st && f.key === 'client') { fields.push({ ...f, list: clientNames(), hint: 'Pick a company or client from your Contacts, or type a name.', tool: clientTool(st) }); continue; }
    if (st && f.key === 'stakeholders') { fields.push({ ...f, pick: { label: [icon('crew'), ' From Contacts'], open: add => pickStakeholder(st, add) } }); continue; }
    // Crew lists crew, and crew and client, and anyone on the booking already (an id not among the boxes is dropped at the save).
    if (f.key === 'crew') f = { ...f, options: f.options.filter(x => isCrew(list(D().crew).find(p => p.id === x.value)) || (b.crew || []).includes(x.value)) };
    // A crew team ticks its people under Crew, as a kit ticks its equipment; the booking keeps the people, not the team.
    if (teamsOn && f.key === 'crew') fields.push({ key: '_teams', label: 'Add a crew team', type: 'checks', hint: 'Ticking a team ticks its people under Crew. You can still untick anyone.', options: bookingTeamOptions() });
    fields.push(f);
  }
  return { ...o, fields, onSave: v => {
    delete v._teams;
    if (Array.isArray(v.stakeholders)) v.stakeholders = keepRowLinks(v.stakeholders);
    let done = false;
    const apply = () => {
      if (done || !st) return; done = true;
      if (st.as) store.update(d => applyClient(d, v, st)); else applyClient(D(), v, st);
      if (st.made) toast(`${String(v.client).trim()} is in your ${st.made === 'company' ? 'companies' : 'clients'}`);
    };
    if (o.onSave.length < 3) apply();
    return o.onSave(v, undefined, apply);
  } };
}
// The booking page's hero line for its client. Found on Contacts: a button to their card there. A name that is nobody
// there can be saved to Contacts (inline, so the hero keeps no row of actions). Where clients are not shown: null.
export function clientLine(b, stay) {
  if (!clientsShown()) return null;
  const r = resolveClient(b);
  if (r.company || r.person) return h('div', { class: 'ct-client-line' }, icon('company'), ' ', h('button', { type: 'button', class: 'linklike ct-open-client', title: 'Open on Contacts', onclick: () => openClient(r) }, b.client));
  // Two of that name on Contacts: which one is not guessed, and a third is not offered.
  if (anyNamed(b.client)) return h('div', { class: 'ct-client-line' }, icon('company'), ' ', b.client);
  if (!mayChange('crew', 'clients')) return h('div', { class: 'ct-client-line' }, icon('company'), ' ', b.client);
  return h('div', { class: 'ct-client-line' }, icon('company'), ' ', b.client, ' ', h('button', { type: 'button', class: 'linklike small ct-save-client', onclick: () => saveClientSheet(String(b.client).trim(), stay) }, icon('plus'), ' Save to Contacts'));
}
// A stakeholder row on the booking page: 📇 when it is linked to a client contact, "＋ Save as contact" when it can be.
export const rowMark = s => (clientsShown() && rowContact(s) ? h('span', { class: 'ct-linked', role: 'img', title: 'In your Contacts', 'aria-label': 'In your Contacts' }, icon('crew'), ' ') : null);
// The button goes as the page is drawn again: the focus goes to the same row's name (now marked 📇), not the page's top.
export const rowSave = (b, s, i) => (clientsShown() && rowSavable(s) ? h('button', { class: 'btn ghost small ct-save-row', type: 'button', 'aria-label': `Save ${s.name} as a client contact`, onclick: e => {
  const was = e.currentTarget.closest('.card-row');
  if (!saveRow(b.id, i)) return;
  let tries = 0;
  const back = () => {
    const name = document.querySelector(`#bk-stakeholders .list > :nth-child(${i + 1}) strong`);
    if (!name || name.closest('.card-row') === was) { if (++tries < 10) setTimeout(back, 40); return; }
    name.tabIndex = -1; name.focus();
  };
  setTimeout(back, 0);
} }, icon('plus'), ' Save as contact') : null);
// "＋ Crew team" beside the booking's Crew heading, where crew teams are kept and there is one.
export const teamButton = b => (groupsShown() && (!store.can || store.can('crew')) && mayChange('bookings', 'crew') && teams().length ? h('button', { class: 'btn ghost small ct-add-team', type: 'button', onclick: () => addTeamSheet(b) }, icon('plus'), ' Crew team') : null);
// The client's billing address and tax number, printed under the name a quote or invoice is headed to (js/money.js
// snapshot()): the client contact's own, else their company's; a company's own. Only when the document is headed to
// the booking's client (a booking from someone's link is headed to the producer), only with Money, and in a team only
// where its client contacts are shown to this member.
export function billLines(b, head, taxLabel) {
  if (!b || !head || head !== b.client || !moneyShown() || !clientsShown()) return [];
  const r = resolveClient(b), rec = r.person || r.company, co = r.person ? r.company : null;
  if (!rec) return [];
  const address = String(rec.billingAddress || '').trim() || String((co && co.billingAddress) || '').trim();
  const tax = String(rec.taxNumber || '').trim() || String((co && co.taxNumber) || '').trim();
  return [...address.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 5), tax && `${String(taxLabel || 'Tax').trim() || 'Tax'} number: ${tax}`].filter(Boolean);
}
