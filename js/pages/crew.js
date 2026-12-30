import { icon } from '../icons.js';
import { h, uid, telUrl, safeUrl, empty, fmtShort, todayISO, personRate, rateText, hasUnit, keepTypedRate, typedRateHint, toast } from '../util.js';
import * as U from '../util.js';
import { db, remove, crewBookings, endOf, touch, update } from '../store.js';
import * as store from '../store.js';
import { openForm } from '../form.js';
import { groupNames, groupOf, roleWords, fold, MY_ROLES } from '../roles.js';
import * as CT from '../contacts.js';
// More (moreButton) is newer than the start-up util.js of a page still running an older build, which can fetch this file
// after a deploy (tools/compat-any.mjs): there the tools come as the row of buttons they were.
const moreOr = (items, opts) => (U.moreButton ? U.moreButton(items, opts) : h('div', { class: 'subactions' }, items.filter(Boolean).map(it => h('button', { class: 'btn ghost small', type: 'button', onclick: it.onclick }, `${it.ico} ${it.label}`))));
const holdDel = (el, ...a) => (U.holdDelete ? U.holdDelete(el, ...a) : el);

// The Contacts page (the section's id stays 'crew', as do the records' list and the tab kept on the device, so nothing
// already on a phone or in a backup changes). Each person is crew, a client, or both (js/contacts.js).
// The filter: S.kind is '' (everyone), 'crew' or 'client' (a person who is both is under each); S.role is the group of
// roles being shown (a department, My roles for roles of your own, or No role; '' for everyone) and S.only one role
// within it; S.co one company among the clients ('none': clients in no company). Clearing them shows everyone. Roles
// are compared the way the menu compares them, so "gaffer" and "Gaffer" on two cards are one chip. S.open: the folds
// of groups opened or closed by hand, until the kind chip changes.
const S = { q: '', kind: '', role: '', only: '', co: '', open: {} };
const clear = () => Object.assign(S, { q: '', kind: '', role: '', only: '', co: '', open: {} });
store.subscribe(r => { if (r === 'space') clear(); });
// In a team, a member without Money sees and saves no rate, billing address or tax number (§13.3).
const money = () => (store.can ? store.can('money') : true);
const NO_ROLE = 'No role';
const roleOf = c => String(c.role || '').trim(), roleKey = c => fold(c.role);
const bucket = c => groupOf(c.role) || NO_ROLE;
const coName = c => (CT.companiesOf(c)[0] || {}).name || '';

// An older card holds the rate as it was typed ("$450/day", "£55 an hour"): the form shows the amount and the unit it
// reads and saves them as a number and a unit; the typed text is shown under the box, and what it cannot read ("TBC",
// "1,200 per week") stays as it is until an amount replaces it (keepTypedRate in util.js).
const rateValues = c => { if (!money()) return c; const r = personRate(c); return { ...c, rate: r.amount === '' ? '' : r.amount, rateUnit: hasUnit(c) ? c.rateUnit : r.hourly ? 'hour' : 'day' }; };
// One form for everyone. Fields that belong to one kind only are shown for it (`when`); hidden, they keep what they
// hold, so a crew member made a client and back again still has their rate. Where clients are not shown (a team that
// does not let this member see them), the kind and the client's fields are not on the form, and what the record holds
// of them is saved as it was.
function edit(c = {}) {
  const clients = CT.clientsShown(), groups = CT.groupsShown(), crewish = v => CT.isCrew(v), clientish = v => CT.isClient(v);
  const teams = groups ? CT.teams() : [];
  openForm({
    title: c.id ? 'Edit contact' : 'Add a contact',
    values: clients && groups ? { ...rateValues(c), company: coName(c) } : rateValues(c),
    fields: [
      ...(clients ? [{ key: 'kind', label: 'Crew or client', type: 'select', options: [['crew', 'Crew'], ['client', 'Client'], ['both', 'Crew and client']], hint: 'Crew are the people you hire. Clients hire you: their name heads your quotes and invoices. Someone can be both.' }] : []),
      { key: 'name', label: 'Name', required: true },
      { key: 'role', label: 'Role', type: 'role', when: crewish },
      ...(clients ? [{ key: 'jobTitle', label: 'Job title', placeholder: 'e.g. Marketing lead', when: clientish }] : []),
      ...(clients && groups ? [{ key: 'company', label: 'Company', list: CT.companies().map(x => x.name), when: clientish, hint: 'Pick one of your companies or type a new one: a new name is added to your companies.' }] : []),
      { key: 'phone', label: 'Phone', type: 'tel' },
      { key: 'email', label: 'Email', type: 'email' },
      ...(clients && money() ? [
        { key: 'billingAddress', label: 'Billing address', type: 'textarea', rows: 3, when: clientish, hint: 'Printed under their name on quotes and invoices.' },
        { key: 'taxNumber', label: 'VAT or tax number', placeholder: 'e.g. GB123456789', when: clientish, hint: 'Their VAT, GST or sales-tax number, printed on quotes and invoices when they need it.' }] : []),
      // Who to call if something happens to them on a job. Theirs to know and yours: it stays on this device and in your own
      // backups, and is never on a call sheet, a crew link, a shared card or a team's copy (js/org/split.js leaves it out).
      ...[{ key: 'emergencyName', label: 'Emergency contact', placeholder: 'Name and relationship, e.g. Sam Lee, partner', hint: 'Yours alone: never on a call sheet, a crew link or a shared card.', when: crewish },
        { key: 'emergencyPhone', label: 'Emergency phone', type: 'tel', when: crewish }].filter(() => !(store.spaceShown && store.spaceShown())),
      ...[{ key: 'rate', label: 'Rate', type: 'number', min: 0, step: 'any', placeholder: 'e.g. 450', when: crewish, hint: typedRateHint(c) + 'Prices this person’s line on quotes, invoices and the budget: a day rate per shoot day, or an hourly rate for a standard day’s hours (Settings → Work & billing → Hours & breaks).' }, { key: 'rateUnit', label: 'Per', type: 'select', options: [['day', 'Day'], ['hour', 'Hour']], when: crewish }].filter(money),
      ...(teams.length ? [{ key: 'crewTeams', label: 'Crew teams', type: 'checks', options: teams.map(t => ({ value: t.id, label: t.name })), when: crewish }] : []),
      { key: 'link', label: 'Link to their work', type: 'url', placeholder: 'https://… showreel / portfolio', when: crewish },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSave: v => save(c, v),
    onDelete: c.id ? () => remove('crew', c.id) : null,
  });
}
function save(c, v) {
  const out = money() ? keepTypedRate(c, v) : { ...v };
  // Crew is the kind a record has without one: saving someone as crew writes no kind, as 1.7 wrote it.
  if (CT.kindOf(out) === 'crew') delete out.kind;
  if (Array.isArray(out.crewTeams) && !out.crewTeams.length) delete out.crewTeams;
  // A box of the other kind left empty is not written, so a crew card saved now holds what 1.7 wrote (and a client's
  // holds no empty crew boxes).
  for (const k of CT.isClient(out) ? ['role', 'link', 'emergencyName', 'emergencyPhone'] : ['jobTitle', 'billingAddress', 'taxNumber']) if (out[k] === '' && !(k in c)) delete out[k];
  const hasCompany = 'company' in v, typed = String(v.company || '').trim(); delete out.company;
  let saved = null;
  const ok = update(d => {
    if (hasCompany && CT.isClient(out)) {
      // The Company box is their first company: emptied, that one goes; a name is the company of that name, or a new one.
      const first = CT.companiesOf(c, d)[0], rest = (Array.isArray(out.companies) ? out.companies : []).filter(x => !first || x !== first.id);
      const id = CT.companyFor(d, typed);
      out.companies = [...(id ? [id] : []), ...rest.filter(x => x !== id)];
      if (!out.companies.length) delete out.companies;
    }
    saved = { ...out, id: out.id || uid(), updatedAt: Date.now() };
    const i = d.crew.findIndex(x => x.id === saved.id);
    if (i >= 0) d.crew[i] = saved; else d.crew.push(saved);
    // Their new name, phone, email or job title reach the stakeholder rows linked to them on bookings still to come
    // (an older contacts.js, met after a deploy, has no flowToRows: the rows wait for the next save).
    if (c.id && CT.flowToRows) CT.flowToRows(d, c, saved, endOf, todayISO());
  });
  if (ok !== false && saved && c.id && CT.isClient(saved)) CT.offerRename(saved, c.name);
}

// "Add from a link": a contact card (or anything else) someone shared from their Vdex, pasted or scanned.
const addFromLink = () => import('../share-add.js').then(m => m.openAddFromLink()).catch(e => toast('Could not open that: ' + (e.message || e)));
// Opens Contacts on one person, with nothing filtered away: where a contact card that was just added lands.
export async function showPerson(id) {
  clear();
  await window.logiGo('crew'); touch();
  setTimeout(() => { const el = document.querySelector(`.crew-card[data-id="${CSS.escape(id)}"]`); if (el) { el.classList.add('just-added'); el.scrollIntoView({ block: 'center' }); } }, 60);
}
// For the search (js/search.js): the list with nothing filtered away, so the person it opens is on it; a group's fold
// opened, so the group it opens is in sight.
export const addNew = () => edit(); // (js/favs.js)
export const showAll = () => { clear(); };
export const showGroup = which => { clear(); S.open[which] = true; };

// How tall each card of a long list stood when it was last drawn (what a card is inside its padding and border). The
// next draw starts from these, not from one guess for all, so a change or a sync leaves the same people in sight.
const tall = new Map();
const keepTall = root => {
  const els = [...root.querySelectorAll('.crew-many .crew-card')]; if (!els.length) return;
  const s = getComputedStyle(els[0]), edge = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((n, k) => n + parseFloat(s[k]), 0);
  for (const el of els) tall.set(el.dataset.id, el.getBoundingClientRect().height - edge);
};

export const crew = {
  id: 'crew', label: 'Contacts',
  render(root) {
    const draw = () => {
      const clients = CT.clientsShown(), groups = CT.groupsShown();
      // Where clients are not shown, someone who is only a client is not on the page, and someone who is both is crew.
      const people = db.crew.filter(c => clients || CT.isCrew(c)), crewOnly = people.filter(CT.isCrew), clientList = clients ? people.filter(CT.isClient) : [];
      const cos = groups && clients ? CT.companies() : [], tms = groups ? CT.teams() : [];
      const kindRow = clients && (clientList.length > 0 || cos.length > 0);
      if (!kindRow) S.kind = '';
      // Chips for the groups that have crew, in the menu's order; then, for the group chosen, the roles in use in it.
      // A client has no crew role and never makes a "No role" chip.
      const where = new Map(crewOnly.map(c => [c, bucket(c)])), order = [...groupNames(), MY_ROLES, NO_ROLE], rank = c => (where.has(c) ? order.indexOf(where.get(c)) : order.length);
      const depts = S.kind === 'client' ? [] : order.filter(g => crewOnly.some(c => where.get(c) === g));
      if (!depts.includes(S.role)) S.role = '';
      const roles = S.role && S.role !== NO_ROLE ? [...new Map(crewOnly.filter(c => where.get(c) === S.role).map(c => [roleKey(c), roleOf(c)]))].sort((a, b) => a[1].localeCompare(b[1])) : [];
      if (!roles.some(([key]) => key === S.only)) S.only = '';
      const coChips = S.kind === 'client' && cos.length > 1;
      if (!coChips || !(S.co === 'none' || cos.some(x => x.id === S.co))) S.co = '';
      // Each person's companies, and who is client on which booking, worked out once for the whole draw (the page draws
      // again at each letter typed in its search): asked per card and per comparison, they took seconds with a few
      // hundred clients and bookings. An older contacts.js (no clientIndex) asks per card, as it did.
      const cosOf = new Map(people.map(c => [c.id, CT.companiesOf(c)])), coOf = c => (cosOf.get(c.id) || [])[0], co1 = c => (coOf(c) || {}).name || '';
      const idx = clients && clientList.length && CT.clientIndex ? CT.clientIndex() : null;
      const searchable = people.length > 3 || tms.length > 0 || cos.length > 0;
      if (!searchable) S.q = ''; // too few people for the search box: a search left in it could not be cleared
      const q = S.q.toLowerCase();
      const words = c => [c.name, c.role, c.notes, roleWords(c.role), clients && c.jobTitle, clients && cosOf.get(c.id).map(x => x.name).join(' '), CT.teamsOf(c).map(x => x.name).join(' ')].filter(Boolean).join(' ');
      const list = people.filter(c => (!S.kind || (S.kind === 'crew' ? CT.isCrew(c) : CT.isClient(c)))
        && (!S.role || where.get(c) === S.role) && (!S.only || roleKey(c) === S.only)
        && (!S.co || (S.co === 'none' ? !cosOf.get(c.id).length : cosOf.get(c.id).some(x => x.id === S.co)))
        && (!q || words(c).toLowerCase().includes(q)))
        .sort(S.kind === 'client'
          ? (a, b) => (co1(a) || '\uffff').localeCompare(co1(b) || '\uffff') || a.name.localeCompare(b.name)
          : (a, b) => rank(a) - rank(b) || roleOf(a).localeCompare(roleOf(b)) || (rank(a) === order.length && (co1(a) || '\uffff').localeCompare(co1(b) || '\uffff')) || a.name.localeCompare(b.name));
      // A chip keeps the focus through the redraw its tap causes, so the next one is a Tab away.
      const chip = (key, label, on, pick) => h('button', { class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-chip': key, onclick: () => { pick(); draw(); root.querySelector(`[data-chip="${CSS.escape(key)}"]`)?.focus(); } }, label);
      const setKind = k => { S.kind = k; S.role = ''; S.only = ''; S.co = ''; S.open = {}; };
      const newPerson = () => edit(S.kind === 'client' ? { kind: 'client' } : {});
      const fromBookings = clients ? CT.unsavedClients() : [], unsaved = S.kind === 'client' ? fromBookings : [];

      root.replaceChildren(h('div', { class: people.length > 200 ? 'crew-many' : null }, // a long list is laid out as it scrolls into view (styles.css)
        h('div', { class: 'page-head' }, h('h1', null, 'Contacts'), h('div', { class: 'actions' },
          moreOr([
            { ico: icon('link', 'key'), label: 'Add from a link', sub: 'A contact card someone shared with you from Vdex', onclick: addFromLink },
            groups && { ico: icon('people', 'key'), label: 'New crew team', sub: 'A named group of crew to add to a booking in one tap', onclick: () => CT.editTeam() },
            groups && clients && { ico: icon('company', 'key'), label: 'New company', sub: 'A client company, with its billing details for quotes and invoices', onclick: () => CT.editCompany() },
            fromBookings.length > 0 && { ico: icon('crew', 'key'), label: 'Clients from your bookings…', sub: 'Turn client names you typed on bookings into contacts', onclick: () => CT.allUnsaved(draw) },
          ], { name: 'More contact tools', fk: 'crew-more' }),
          h('button', { class: 'btn primary', onclick: newPerson }, '+ Add'))),
        searchable && h('input', { class: 'search', type: 'search', placeholder: 'Search contacts…', value: S.q, 'aria-label': 'Search contacts', oninput: e => { S.q = e.target.value; draw(); const i = root.querySelector('.search'); i.focus(); i.setSelectionRange(S.q.length, S.q.length); } }),
        kindRow && h('div', { class: 'chips by-kind', role: 'group', 'aria-label': 'Show crew or clients' },
          chip('k:all', 'All', !S.kind, () => setKind('')), chip('k:crew', 'Crew', S.kind === 'crew', () => setKind(S.kind === 'crew' ? '' : 'crew')), chip('k:client', 'Clients', S.kind === 'client', () => setKind(S.kind === 'client' ? '' : 'client'))),
        depts.length > 1 && h('div', { class: 'chips by-dept', role: 'group', 'aria-label': 'Show one kind of role' },
          chip('all', 'All', !S.role, () => { S.role = ''; S.only = ''; }),
          depts.map(g => chip('g:' + g, g, S.role === g, () => { S.role = S.role === g ? '' : g; S.only = ''; }))),
        roles.length > 1 && h('div', { class: 'chips by-role', role: 'group', 'aria-label': `Show one role in ${S.role}` },
          chip('whole', 'Whole group', !S.only, () => { S.only = ''; }),
          roles.map(([key, label]) => chip('r:' + key, label, S.only === key, () => { S.only = S.only === key ? '' : key; }))),
        coChips && h('div', { class: 'chips by-company', role: 'group', 'aria-label': 'Show one company' },
          chip('c:all', 'All clients', !S.co, () => { S.co = ''; }),
          cos.slice().sort((a, b) => a.name.localeCompare(b.name)).map(x => chip('c:' + x.id, x.name, S.co === x.id, () => { S.co = S.co === x.id ? '' : x.id; })),
          chip('c:none', 'No company', S.co === 'none', () => { S.co = S.co === 'none' ? '' : 'none'; })),
        groups && S.kind !== 'client' && crewOnly.length + tms.length > 0 && groupFold('teams', `Crew teams (${tms.length})`, S.kind === 'crew',
          tms.length ? tms.slice().sort((a, b) => a.name.localeCompare(b.name)).map(teamCard) : [h('p', { class: 'muted small' }, 'No crew teams yet. A crew team adds its people to a booking in one tap.')],
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => CT.editTeam() }, '+ Crew team')),
        groups && clients && S.kind !== 'crew' && (kindRow || S.kind === 'client') && groupFold('companies', `Companies (${cos.length})`, S.kind === 'client',
          cos.length ? cos.slice().sort((a, b) => a.name.localeCompare(b.name)).map(companyCard) : [h('p', { class: 'muted small' }, 'No companies yet. A company holds the client contacts who work there, and its billing details.')],
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => CT.editCompany() }, '+ Company')),
        unsaved.length > 0 && h('details', { class: 'ct-groups ct-from-bookings', open: S.open.from ?? true, ontoggle: e => { S.open.from = e.target.open; } },
          h('summary', null, `From your bookings (${unsaved.length})`),
          h('p', { class: 'muted small' }, 'Client names you typed on bookings. One tap saves each as a company or a client.'),
          h('div', { class: 'list' }, unsaved.slice(0, 20).map(r => CT.unsavedRow(r, draw))),
          unsaved.length > 20 && h('button', { class: 'btn ghost small', type: 'button', onclick: () => CT.allUnsaved(draw) }, `and ${unsaved.length - 20} more`)),
        list.length
          ? h('div', { class: 'list' }, list.map(c => card(c, clients, idx, cosOf.get(c.id))))
          : people.length && S.kind === 'client' && !clientList.length ? empty('No clients yet. Add one, or turn the client names on your bookings into contacts above.', h('button', { class: 'btn primary', onclick: newPerson }, 'Add a client'))
            : empty(people.length ? 'No matches.' : 'Add the people you work with: the crew you hire — sound, AC, gaffer, editor — and the clients who hire you.', people.length ? null : h('button', { class: 'btn primary', onclick: newPerson }, 'Add a contact'))));
      for (const el of root.querySelectorAll('.crew-many .crew-card')) if (tall.has(el.dataset.id)) el.style.containIntrinsicSize = `auto ${tall.get(el.dataset.id)}px`;
    };
    draw();
    return () => keepTall(root);
  },
};

// A fold of groups: open by default under its own chip, closed under All; opened or closed by hand, it stays so.
function groupFold(which, title, openByDefault, items, add) {
  return h('details', { class: 'ct-groups', 'data-fold': which, open: S.open[which] ?? openByDefault, ontoggle: e => { S.open[which] = e.target.open; } },
    h('summary', null, title), h('div', { class: 'list' }, items), h('div', { class: 'actions' }, add));
}
const names = (ps, n = 3) => ps.slice(0, n).map(p => p.name).join(', ') + (ps.length > n ? `, and ${ps.length - n} more` : '');
const people = n => (n === 1 ? '1 person' : `${n} people`);
function teamCard(t) {
  const ps = CT.membersOf(t, 'crewTeams').filter(CT.isCrew);
  return holdDel(h('div', { class: 'card team-card', 'data-id': t.id },
    h('div', { class: 'card-row' },
      h('div', { class: 'grow' }, h('strong', null, icon('people'), ' ' + t.name), h('div', { class: 'muted small' }, ps.length ? `${people(ps.length)}: ${names(ps)}` : 'Nobody in it yet')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Edit ' + t.name, onclick: () => CT.editTeam(t) }, icon('edit'))),
    t.notes && h('div', { class: 'muted small prewrap' }, t.notes)), 'crew team', t.name, () => remove('crewTeams', t.id));
}
function companyCard(c) {
  const ps = CT.membersOf(c, 'companies').filter(CT.isClient);
  return holdDel(h('div', { class: 'card company-card', 'data-id': c.id },
    h('div', { class: 'card-row' },
      h('div', { class: 'grow' }, h('strong', null, icon('company'), ' ' + c.name), h('div', { class: 'muted small' }, ps.length ? `${people(ps.length)}: ${names(ps)}` : 'Nobody at it on your Contacts yet')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Edit ' + c.name, onclick: () => CT.editCompany(c) }, icon('edit'))),
    (c.phone || c.email || safeUrl(c.website)) && h('div', { class: 'actions' },
      c.phone && h('a', { class: 'btn ghost small', href: telUrl(c.phone) }, icon('call'), ' Call'),
      c.email && h('a', { class: 'btn ghost small', href: 'mailto:' + c.email }, icon('mail'), ' Email'),
      safeUrl(c.website) && h('a', { class: 'btn ghost small', href: safeUrl(c.website), target: '_blank', rel: 'noopener noreferrer' }, icon('web'), ' Website')),
    money() && billing(c),
    c.notes && h('div', { class: 'muted small prewrap' }, c.notes)), 'company', c.name, () => remove('companies', c.id));
}
const billing = c => [c.billingAddress && h('div', { class: 'muted small prewrap ct-billing' }, 'Billing: ' + c.billingAddress), c.taxNumber && h('div', { class: 'muted small ct-tax' }, 'VAT or tax number: ' + c.taxNumber)];

// idx: CT.clientIndex() and cos: their companies, both made once for the draw.
function card(c, clients, idx, cos = CT.companiesOf(c)) {
  const kind = clients ? CT.kindOf(c) : 'crew', crewish = kind !== 'client', clientish = kind !== 'crew';
  const link = crewish && safeUrl(c.link), tms = crewish ? CT.teamsOf(c) : [];
  const next = crewish ? crewBookings(c.id).filter(b => endOf(b) >= todayISO()).slice(0, 2) : [];
  const forThem = clientish ? CT.clientBookings(c, db, idx || undefined).filter(b => endOf(b) >= todayISO()).slice(0, 2) : [];
  const crewLine = [c.role, money() && rateText(c, db.profile.currency || '$')].filter(Boolean).join(' · ');
  const clientLine = [c.jobTitle, cos[0] && cos[0].name].filter(Boolean).join(' · ');
  return holdDel(h('div', { class: 'card crew-card', 'data-id': c.id, 'data-kind': kind },
    h('div', { class: 'card-row' },
      h('div', { class: 'avatar', 'aria-hidden': 'true' }, (c.name || '?').split(/\s+/).map(w => [...w][0]).slice(0, 2).join('').toUpperCase()),
      h('div', { class: 'grow' }, h('strong', null, c.name), kind !== 'crew' && h('span', { class: 'pill kind-' + kind }, kind === 'both' ? 'Crew and client' : 'Client'),
        h('div', { class: 'muted' }, kind === 'client' ? clientLine : crewLine),
        kind === 'both' && h('div', { class: 'muted small' }, icon('company'), [' Client', clientLine].filter(Boolean).join(' · '))),
      h('button', { class: 'icon-btn', 'aria-label': 'Edit ' + c.name, onclick: () => edit(c) }, icon('edit'))),
    h('div', { class: 'actions' },
      link && h('a', { class: 'btn ghost small', href: link, target: '_blank', rel: 'noopener noreferrer' }, icon('play'), ' View work'),
      c.phone && h('a', { class: 'btn ghost small', href: telUrl(c.phone) }, icon('call'), ' Call'),
      c.phone && h('a', { class: 'btn ghost small', href: 'sms:' + telUrl(c.phone).slice(4) }, icon('chat'), ' Text'),
      c.email && h('a', { class: 'btn ghost small', href: 'mailto:' + c.email }, icon('mail'), ' Email'),
      // The emergency contact: a button of its own on a full row under the others (a phone to call), or a line (a name alone).
      crewish && c.emergencyPhone && h('a', { class: 'btn ghost small crew-emergency', href: telUrl(c.emergencyPhone), 'aria-label': `Call ${c.name}’s emergency contact${c.emergencyName ? ', ' + c.emergencyName : ''}` }, icon('emergency'), ' ' + (c.emergencyName ? 'Emergency: ' + c.emergencyName : 'Emergency contact'))),
    crewish && c.emergencyName && !c.emergencyPhone && h('div', { class: 'muted small crew-emergency' }, icon('emergency'), ` Emergency contact: ${c.emergencyName} (no phone)`),
    clientish && money() && billing(c),
    next.length > 0 && h('div', { class: 'muted small' }, 'Booked: ' + next.map(b => `${fmtShort(b.date)} (${b.title})`).join(', ')),
    forThem.length > 0 && h('div', { class: 'muted small ct-client-on' }, 'Client on: ' + forThem.map(b => `${fmtShort(b.date)} (${b.title})`).join(', ')),
    tms.length > 0 && h('div', { class: 'muted small ct-teams' }, 'Teams: ' + tms.map(t => t.name).join(', ')),
    c.notes && h('div', { class: 'muted small prewrap' }, c.notes)), kind === 'crew' ? 'crew member' : 'contact', c.name, () => remove('crew', c.id));
}
