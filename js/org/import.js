// Vdex for Organisations: people and bookings from a spreadsheet (B2, idea 21; docs/organisations-design.md §15.8). A CSV
// or Excel (.xlsx) file, or rows pasted, is read on this device by js/table-read.js (no library, nothing uploaded: the
// raw file never leaves the device). Then: which column is which (Vdex guesses from the headings, every guess can be
// changed), a preview with each row's problem marked, and Import, which makes each person's invitation (and their
// departments) or each booking through the same signed writes as making them by hand, one at a time (js/org/bulk.js),
// with the same summary of what was done, left out and why. It keeps to the team's limits before it starts: the seats
// (an invitation holds one; a guest's none, within the guests a team may have), the invitations that may be open at
// once, and the room for text; what does not fit is left out and said. Equipment has its own import already (Equipment → Import, js/gear-import-ui.js), which a team uses as
// it is. Reached only by import(), from the Members card (the admin's) and the Bookings page's More, in a team.
import { h, uid } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { STATUSES } from '../workflow.js';
import { LIMITS, DEFAULT_PAGES, padTo, seatsOf } from './proto.js';
import { flow, act, said, plural, refusedOut, out } from './members.js';
import * as D from './depts.js';
import { go, rolesOn, ROLE_CHOICES } from './bulk.js';
import { css } from './where.js';

const ACCEPT = '.csv,.tsv,.txt,.xlsx,.xls,text/csv,text/tab-separated-values,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SHOWN = 200; // rows the preview shows (all are imported)
const low = s => String(s == null ? '' : s).trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* -------------------------------------------------- what is read -------------------------------------------------- */
// For each kind: its fields, with the headings each is known by, and whether a row needs it.
export const KINDS = {
  people: [
    { f: 'name', label: 'Name', words: ['name', 'full name', 'person', 'member', 'contact'] },
    { f: 'email', label: 'Email', need: true, words: ['email', 'e-mail', 'email address', 'mail', 'address'] },
    { f: 'role', label: 'Role', words: ['role', 'access', 'type', 'position'] },
    { f: 'depts', label: 'Departments', words: ['department', 'departments', 'dept', 'depts', 'group', 'groups', 'team'] },
  ],
  bookings: [
    { f: 'title', label: 'Title', need: true, words: ['title', 'job', 'project', 'booking', 'shoot', 'name', 'production'] },
    { f: 'date', label: 'Date', need: true, words: ['date', 'start date', 'shoot date', 'from', 'day', 'first day'] },
    { f: 'endDate', label: 'End date', words: ['end date', 'end', 'to', 'until', 'last day', 'wrap date'] },
    { f: 'client', label: 'Client', words: ['client', 'customer', 'company', 'agency'] },
    { f: 'status', label: 'Status', words: ['status', 'stage', 'state'] },
    { f: 'start', label: 'Start time', words: ['start time', 'call', 'call time', 'start'] },
    { f: 'end', label: 'End time', words: ['end time', 'finish', 'wrap'] },
    { f: 'address', label: 'Address', words: ['address', 'location', 'venue', 'where', 'place'] },
    { f: 'notes', label: 'Notes', words: ['notes', 'note', 'description', 'details', 'comments'] },
  ],
};
// Which column is which: a heading that is one of a field's words, the closest first (each column used once).
export function guess(kind, header) {
  const heads = header.map(low), map = {}, used = new Set();
  for (const pass of [0, 1]) for (const { f, words } of KINDS[kind]) {
    if (map[f] !== undefined) continue;
    const at = heads.findIndex((x, i) => !used.has(i) && x && (pass === 0 ? words.includes(x) : words.some(w => w.length > 3 && x.includes(w))));
    if (at >= 0) { map[f] = at; used.add(at); }
  }
  return map;
}
// Does the first row look like headings? Two or more cells that name a field.
export const headed = (kind, row) => Object.keys(guess(kind, row || [])).length >= Math.min(2, KINDS[kind].length);

// A date as people type it: 2026-03-14, 14/03/2026, 14.3.26, 2026/3/14 (a day first unless the year is). → '' if none.
export function dayOf(v) {
  const s = String(v || '').trim(); let y, m, d, x;
  if ((x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) [, y, m, d] = x;
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s))) { [, d, m, y] = x; if (y.length === 2) y = '20' + y; }
  else return '';
  const t = new Date(Date.UTC(+y, +m - 1, +d));
  return t.getUTCFullYear() === +y && t.getUTCMonth() === +m - 1 && t.getUTCDate() === +d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
}
const timeOf = v => { const x = /^(\d{1,2})[:.](\d{2})/.exec(String(v || '').trim()); return x && +x[1] < 24 && +x[2] < 60 ? `${x[1].padStart(2, '0')}:${x[2]}` : ''; };
const statusOf = v => STATUSES.find(s => low(s) === low(v)) || '';

// rows ([{ n, cells }]) and a column map → [{ n, v: the values, problem: words or '', note: words or '' }].
export function plan(team, kind, rows, map) {
  const get = (r, f) => (map[f] === undefined || map[f] === '' ? '' : String(r.cells[map[f]] == null ? '' : r.cells[map[f]]).trim());
  const out = [], seen = new Set();
  if (kind === 'people') {
    const have = new Map(team.members().map(m => [low(m.email), m])), roles = rolesOn(team), depts = D.list(team);
    for (const r of rows) {
      const email = low(get(r, 'email')), name = get(r, 'name').slice(0, LIMITS.nameChars), role = low(get(r, 'role')) || 'member';
      // Department names as they are saved (spaces collapsed, cut to DEPTS.name), each once whatever its case.
      const names = get(r, 'depts').split(/[;,/|]/).map(D.clean).filter((s, i, all) => s && all.findIndex(x => low(x) === low(s)) === i);
      const v = { name, email, role, depts: names }, row = { n: r.n, v, problem: '', note: '' };
      if (!email) row.problem = 'No email address.';
      else if (!EMAIL.test(email)) row.problem = `“${email.slice(0, 80)}” is not an email address.`;
      else if (seen.has(email)) row.problem = 'This address is on an earlier row.';
      else if (have.has(email)) row.problem = have.get(email).state === 'invited' ? 'Invited already.' : 'In the team already.';
      else if (role === 'admin') row.problem = 'Nobody is invited as an admin: invite them as a member, then use Make admin.';
      else if (ROLE_CHOICES.includes(role) && role !== 'member' && !roles) row.problem = `A ${role} can be invited once every device in the team has the newest Vdex.`;
      else if (!ROLE_CHOICES.includes(role)) { row.note = `“${get(r, 'role').slice(0, 40)}” is not a role here: invited as a member.`; v.role = 'member'; }
      if (!row.problem && names.length) { const fresh = names.filter(n => !depts.some(d => low(d.name) === low(n))); if (fresh.length) row.note = (row.note ? row.note + ' ' : '') + `New department${fresh.length === 1 ? '' : 's'}: ${fresh.join(', ')}.`; }
      seen.add(email); out.push(row);
    }
  } else {
    // A booking with the same title (any case and spacing) on the same day is there already: an import done again after
    // some rows failed, or a row twice in the file, makes no second one.
    const key = (t, d) => low(t).replace(/\s+/g, ' ') + '|' + d, there = new Set(((team.db && team.db.bookings) || []).filter(b => b && b.title && b.date).map(b => key(b.title, b.date)));
    for (const r of rows) {
      const v = { title: get(r, 'title').slice(0, 200), date: dayOf(get(r, 'date')), endDate: dayOf(get(r, 'endDate')), client: get(r, 'client').slice(0, 200), status: statusOf(get(r, 'status')), start: timeOf(get(r, 'start')), end: timeOf(get(r, 'end')), address: get(r, 'address').slice(0, 2000), notes: get(r, 'notes').slice(0, 20000) };
      const row = { n: r.n, v, problem: '', note: '' };
      if (!v.title) row.problem = 'No title.';
      else if (!get(r, 'date')) row.problem = 'No date.';
      else if (!v.date) row.problem = `“${get(r, 'date').slice(0, 40)}” is not a date Vdex can read (try 2026-03-14 or 14/03/2026).`;
      else if (v.endDate && v.endDate < v.date) row.problem = 'It ends before it starts.';
      else if (there.has(key(v.title, v.date))) row.problem = 'Already there: the team has a booking with this title on this day.';
      else if (seen.has(key(v.title, v.date))) row.problem = 'This booking is on an earlier row.';
      else if (get(r, 'status') && !v.status) row.note = `“${get(r, 'status').slice(0, 40)}” is not a status here: it comes in as Enquiry.`;
      if (v.title && v.date) seen.add(key(v.title, v.date));
      out.push(row);
    }
  }
  return out;
}

// What the team has room for, before anything is sent: → the rows, each with `limit` words for one left out.
export function fit(team, kind, rows) {
  const ok = rows.filter(r => !r.problem);
  if (kind === 'people') {
    // As the server counts (cloudflare/org/team.mjs counts(), the invite op): the admin needs no seat; a member or a
    // non-guest invitation holds one; a guest (invited or in) holds none, but a team has at most LIMITS.guestsFree; and
    // the invitations open at once are the non-guest ones, which a guest's invitation must also find room among.
    const ms = team.members().filter(m => m.role !== 'admin'), seats = (team.billing && Number(team.billing.seats)) || seatsOf(0);
    const held = ms.filter(m => m.role !== 'guest' && (m.state === 'member' || m.state === 'invited')).length, invited = ms.filter(m => m.role !== 'guest' && m.state === 'invited').length;
    let seatsLeft = Math.max(0, seats - held), openLeft = Math.max(0, LIMITS.invitationsOpen - invited), guestsLeft = Math.max(0, LIMITS.guestsFree - ms.filter(m => m.role === 'guest').length);
    for (const r of ok) {
      if (!openLeft) r.limit = `${LIMITS.invitationsOpen} invitations can wait at once.`;
      else if (r.v.role === 'guest') { if (!guestsLeft) r.limit = `No room for another guest: a team can have ${LIMITS.guestsFree} guests at once (a guest takes no seat).`; else guestsLeft--; }
      else if (!seatsLeft) r.limit = `No seat left: the team has ${plural(seats, 'seat')}, and each invitation holds one.`;
      else { seatsLeft--; openLeft--; }
    }
  } else {
    const q = team.usage(); let room = Math.max(0, q.quota.text - q.text);
    for (const r of ok) { const need = padTo(new TextEncoder().encode(JSON.stringify(r.v)).length + 400, LIMITS.recordSealed); if (need > room) r.limit = 'The team’s room for text is full.'; else room -= need; }
  }
  return rows;
}

/* -------------------------------------------------- the writes -------------------------------------------------- */
// An invitation made without its email (as on the invitation sheet, members.js): why, and what the admin can do.
const JOIN_AT = 'vdex.crowmade.app/index.html#team=join';
const NOT_MAILED = {
  cap: `Not emailed: the team’s invitation emails for today are used up. Open them on Members and use Send again tomorrow, or make a join link, or tell them to open ${JOIN_AT} and sign in with this address.`,
  full: 'Not emailed: this address has too many invitations waiting. Open them on Members and make a join link instead.',
  '': `Not emailed. Open them on Members and use Send again, or make a join link, or tell them to open ${JOIN_AT} and sign in with this address.`,
};
// One row's write(s): an invitation (the log entry, the member's name and address, and their departments), or a booking.
export function stepFor(team, kind) {
  if (kind === 'people') {
    return async r => {
      if (r.problem || r.limit) return { skip: r.problem || r.limit };
      // The invitation first: one refused (no seat, say) leaves no new department behind.
      // The role is the invitation's own (the roles track's invite({ role, days })): a freelancer has no page, a guest
      // the pages new members get but Money, for 7 days; a member has no role named. plan() let none through before t.rolesReady.
      const role = r.v.role === 'freelancer' || r.v.role === 'guest' ? r.v.role : '';
      const made = await team.admin.invite({ email: r.v.email, name: r.v.name, pages: role === 'freelancer' ? [] : DEFAULT_PAGES.filter(p => !role || p !== 'money'), mail: true, ...(role ? { role, ...(role === 'guest' ? { days: 7 } : {}) } : {}) });
      const notes = made.mail === 'sent' ? [] : [NOT_MAILED[made.mail] || NOT_MAILED['']];
      try {
        const ids = [];
        for (const n of r.v.depts) { const c = D.clean(n), d = D.list(team).find(x => low(x.name) === low(c)) || await D.save(team, { name: c }); if (!ids.includes(d.id)) ids.push(d.id); }
        if (ids.length) await team.admin.inDepts(made.mid, ids);
      } catch (e) { notes.push(`Invited, but not put in their departments (${e && e.said ? e.message : 'they could not be saved'}). Add them on Members.`); }
      r.mailed = made.mail;
      return notes.length ? { rids: ['dir:' + made.mid], note: notes.join(' ') } : ['dir:' + made.mid];
    };
  }
  return async r => {
    if (r.problem || r.limit) return { skip: r.problem || r.limit };
    if (store.db !== team.db) throw said('Show the team first.');
    const id = uid(), b = { id, title: r.v.title, date: r.v.date, status: r.v.status || 'Enquiry', crew: [], gear: [], kits: [], updatedAt: Date.now() };
    for (const f of ['endDate', 'client', 'start', 'end', 'address', 'notes']) if (r.v[f]) b[f] = r.v[f];
    if (store.update(d => { d.bookings.push(b); }) === false) throw said('The team cannot be changed now: it is read-only on this device.');
    return ['booking:' + id];
  };
}

/* -------------------------------------------------- the sheet -------------------------------------------------- */
const rowLabel = (kind, r) => `Row ${r.n}: ${kind === 'people' ? (r.v.name ? r.v.name + ' (' + r.v.email + ')' : r.v.email || 'no address') : (r.v.title || 'no title') + (r.v.date ? ' · ' + r.v.date : '')}`;
export function sheet(team, kind = 'people', redraw = () => {}) {
  if (refusedOut(team) || out(team)) return null;
  if (kind === 'people' && !team.can('admin')) return null;
  if (!team.can('edit')) { team.gate(); return null; }
  css('people');
  const what = kind === 'people' ? 'people' : 'bookings';
  const F = flow(`Import ${what}`, { keeps: true });
  let table = null, header = true, map = {}, T = null;
  const choose = () => {
    const file = h('input', { type: 'file', id: 'org-imp-file', accept: ACCEPT, onchange: async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await load(o => T.readTableFile(f, o)); } });
    const area = h('textarea', { id: 'org-imp-paste', rows: 4, spellcheck: false, placeholder: kind === 'people' ? 'Name, Email, Role, Departments' : 'Title, Date, Client, Status' });
    F.step(`Import ${what}`,
      h('p', null, kind === 'people' ? 'A list of people (name, email, role, departments) from a CSV or Excel file. Each gets an invitation, as if you had invited them one by one.' : 'A list of bookings (title, date, client, status…) from a CSV or Excel file. Each becomes a booking of the team.'),
      h('div', { class: 'field wide' }, h('label', { for: 'org-imp-file' }, 'Choose a CSV or Excel (.xlsx) file'), file),
      h('div', { class: 'field wide' }, h('label', { for: 'org-imp-paste' }, 'Or paste the rows'), area),
      h('div', { class: 'actions' }, act(F, 'Use the pasted rows', () => load(o => T.readTableText(area.value, o)), 'btn ghost'), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')),
      h('p', { class: 'muted small' }, 'The file is read on this device: it is never sent anywhere. Only what Import makes goes to the team, sealed, as anything you write does.'));
  };
  const load = async read => {
    if (!T) T = await import('../table-read.js');
    let got; try { got = await read({ abandoned: () => !F.alive }); } catch (e) { if (e && e.code === 'abandoned') return; F.say(e && e.message ? e.message : 'That could not be read.'); return; }
    table = (got.sheets.find(s => !s.hidden) || got.sheets[0]).rows;
    header = headed(kind, table[0] && table[0].cells);
    map = header ? guess(kind, table[0].cells) : Object.fromEntries(KINDS[kind].map((x, i) => [x.f, i]).filter(([, i]) => table[0] && i < table[0].cells.length));
    columns();
  };
  const columns = () => {
    const width = table.reduce((w, r) => Math.max(w, r.cells.length), 0), head = header ? table[0].cells : [];
    const colName = i => (head[i] ? `${head[i]} (column ${i + 1})` : `Column ${i + 1}`);
    const selects = KINDS[kind].map(({ f, label, need }) => { const s = h('select', { id: 'org-imp-' + f, 'data-field': f, onchange: () => { map[f] = s.value === '' ? undefined : Number(s.value); preview(); } }, h('option', { value: '' }, need ? 'Choose a column' : 'None'), Array.from({ length: width }, (_, i) => h('option', { value: String(i), selected: map[f] === i }, colName(i)))); return h('div', { class: 'field' }, h('label', { for: 'org-imp-' + f }, label + (need ? ' (needed)' : '')), s); });
    const first = h('input', { type: 'checkbox', id: 'org-imp-head', checked: header, onchange: () => { header = first.checked; columns(); } });
    const box = h('div', { class: 'org-imp-preview' });
    const preview = () => {
      const rows = fit(team, kind, plan(team, kind, header ? table.slice(1) : table, map));
      const good = rows.filter(r => !r.problem && !r.limit).length, bad = rows.length - good;
      box.replaceChildren(
        h('p', { role: 'status', class: 'org-imp-count' }, `${plural(good, kind === 'people' ? 'invitation' : 'booking')} to make${bad ? `; ${plural(bad, 'row')} left out (marked)` : ''}.`),
        h('ul', { class: 'org-imp-rows' }, rows.slice(0, SHOWN).map(r => h('li', { class: r.problem || r.limit ? 'org-imp-bad' : 'org-imp-ok', 'data-row': String(r.n) }, h('strong', null, rowLabel(kind, r)), r.problem || r.limit ? h('span', { class: 'warn' }, ' ', icon('close'), ' ' + (r.problem || r.limit)) : r.note ? h('span', { class: 'muted' }, ' ' + r.note) : null)), rows.length > SHOWN ? h('li', null, `and ${rows.length - SHOWN} more rows`) : null));
      return rows;
    };
    F.step('Which column is which',
      h('label', { class: 'check', for: 'org-imp-head' }, first, h('span', null, 'The first row is headings')),
      selects, box,
      h('div', { class: 'actions' },
        act(F, 'Next', async () => {
          if (KINDS[kind].some(x => x.need && map[x.f] === undefined)) throw said(`Choose the column for ${KINDS[kind].filter(x => x.need && map[x.f] === undefined).map(x => x.label).join(' and ')}.`);
          const rows = preview(), good = rows.filter(r => !r.problem && !r.limit);
          if (!good.length) throw said('No row can be imported: each is marked with why.');
          go(team, F, { what: 'import', items: rows, label: r => rowLabel(kind, r), left: 'Left out', back: columns,
            words: kind === 'people' ? `Invite ${plural(good.length, 'person', 'people')} (with the pages new members get: ${DEFAULT_PAGES.length} pages; change them later on Members). Each invitation is emailed while the day’s emails last.` : `Make ${plural(good.length, 'booking')}.`,
            note: `${rows.length - good.length ? plural(rows.length - good.length, 'row') + ' marked in the preview will be left out. ' : ''}Each is made on its own: one that cannot be made leaves the others, and the list at the end says why.`,
            noted: 'Invited, with something left to do', step: stepFor(team, kind), after: async () => redraw() });
        }, 'btn primary', { team }),
        h('button', { class: 'btn ghost', type: 'button', onclick: choose }, 'Choose another file')));
    preview();
  };
  choose();
  return F;
}
