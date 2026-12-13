// Vdex for Organisations: multi-shoot projects (B4a, idea 5; docs/organisations-design.md §15.14). A project groups
// several bookings (a series, a campaign, a multi-day production): its name, client, status, notes, colour and links.
// Each booking names its project (booking.projectId), so a booking joins or leaves one by an edit of itself: from the
// booking editor (a field the team's shell gives it), from the booking's page, or from the project here.
//
// The Team page's Projects card lists them, with their date span, bookings, crew and gear; a project's sheet has its
// bookings in date order, who and what is on which day, its notes and links, and its totals (days, crew days, and money
// only on a device holding Money). Everything is worked out on the device from the team's records it holds: no request,
// nothing new on the server. A freelancer or a guest without Bookings sees a project only through the bookings shared
// with them (the share carries its name and colour, never its money). Fetched by import() when used.
import { h, toast, announce, uid, parseISO, ymd, fmtShort } from '../util.js';
import * as store from '../store.js';
import { PROJECT } from './proto.js';
import { flow, act, said, plural, out, refusedOut } from './members.js';
import { css } from './where.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const outside = T => !!T && !!T.me && (T.me.role === 'freelancer' || T.me.role === 'guest');
// Who may see the team's projects: a device holding Bookings (a guest given Bookings sees them read-only).
export const mayRead = T => !!T && T.can('bookings');
// Who may make, change and archive one: the admin and members with Bookings, while the team takes changes, once every
// device reads projects (t.plansReady: an older Vdex refuses the kind).
export const mayWrite = T => mayRead(T) && !outside(T) && T.can('edit') && !out(T) && T.plansReady !== false;
const mayMoney = T => !!T && T.can('money');

const dbOf = T => (T && T.db) || store.db;
const titleOf = b => b.title || b.client || 'A booking';
export const projects = T => (dbOf(T).projects || []).filter(p => p && typeof p.id === 'string' && p.id);
export const byId = (T, id) => projects(T).find(p => p.id === id) || null;
// A project's bookings, in date order (then by start time and title).
export const bookingsOf = (T, id) => (dbOf(T).bookings || []).filter(b => b && b.id && b.projectId === id && ISO.test(b.date || ''))
  .sort((a, b) => a.date.localeCompare(b.date) || String(a.start || '').localeCompare(String(b.start || '')) || titleOf(a).localeCompare(titleOf(b)));
// A booking's shoot days: its date to its end date (edit days are post-production, not shoot days). At most 400.
export function daysOf(b) {
  if (!b || !ISO.test(b.date || '')) return [];
  const end = ISO.test(b.endDate || '') && b.endDate > b.date ? b.endDate : b.date, out = [];
  for (let d = parseISO(b.date); out.length < 400; d.setDate(d.getDate() + 1)) { const s = ymd(d); out.push(s); if (s >= end) break; }
  return out;
}
const counted = b => b.status !== 'Cancelled';
// span(bookings) → { from, to } over every booking's days ('' when none).
export function span(bs) {
  const all = bs.flatMap(daysOf).sort();
  return { from: all[0] || '', to: all[all.length - 1] || '' };
}
const nameIn = (list, id) => { const x = list.find(r => r && r.id === id); return x ? x.name || '' : ''; };
// byDay(T, bookings) → [{ day, rows: [{ booking, crew: [name], gear: [name] }] }]: who and what is on which day. A crew
// card or item this device cannot open (no Crew or Equipment) is counted, not named.
export function byDay(T, bs) {
  const db = dbOf(T), map = new Map();
  for (const b of bs.filter(counted)) for (const day of daysOf(b)) {
    const crew = (Array.isArray(b.crew) ? b.crew : []).map(id => nameIn(db.crew || [], id) || null), gear = (Array.isArray(b.gear) ? b.gear : []).map(id => nameIn(db.gear || [], id) || null);
    if (!map.has(day)) map.set(day, []);
    map.get(day).push({ booking: b, crew: crew.filter(Boolean), crewHidden: crew.filter(x => !x).length, gear: gear.filter(Boolean), gearHidden: gear.filter(x => !x).length });
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, rows]) => ({ day, rows }));
}
// totals(T, bookings, { money }) → { bookings, days, crewDays, crew, gear, quote?, invoice? }. Days: the days with a
// booking (two bookings on one day count it once). Crew days: each person on each day of each booking. Money: the quotes'
// and invoices' totals (a void invoice not counted), only where the device holds Money (else not there at all).
export async function totals(T, bs, { money = mayMoney(T) } = {}) {
  const live = bs.filter(counted), days = new Set(live.flatMap(daysOf)), crew = new Set(), gear = new Set();
  let crewDays = 0;
  for (const b of live) { const n = daysOf(b).length, c = Array.isArray(b.crew) ? b.crew : []; crewDays += c.length * n; c.forEach(id => crew.add(id)); (Array.isArray(b.gear) ? b.gear : []).forEach(id => gear.add(id)); }
  const t = { bookings: live.length, days: days.size, crewDays, crew: crew.size, gear: gear.size };
  if (!money) return t;
  const M = await import('../money.js');
  const sum = kind => live.reduce((s, b) => { const d = M.docOf(b, kind); return s + (d && d.status !== 'Void' ? Number(M.totals(d, kind).total) || 0 : 0); }, 0);   // (a void invoice keeps its number, not its money: B4c)
  return { ...t, quote: sum('quote'), invoice: sum('invoice'), fmt: n => M.fmtMoney(n) };
}
const spanWords = ({ from, to }) => (!from ? 'No dates yet' : from === to ? fmtShort(from) : `${fmtShort(from)} → ${fmtShort(to)}`);
const dot = p => h('span', { class: 'org-proj-dot', 'aria-hidden': 'true', style: PROJECT.colours.includes(p.colour) ? `background:${p.colour}` : '' });
const safeUrl = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; } };
const gate = T => { if (refusedOut(T)) return false; if (!mayWrite(T)) { if (T.plansReady === false) toast(NOT_READY); else T.gate(); return false; } return T.gate(); };
const NOT_READY = 'Projects can be made once every device in the team runs this version of Vdex. Ask everyone to update.';

// A change of the team's database, said when the team cannot take it.
function edit(fn) {
  if (store.update(fn) === false) throw said('The team cannot be changed now: it is read-only on this device.');
}
// Put bookings in a project (or none: id '').
export function setProject(T, ids, id) {
  if (!gate(T)) return 0;
  let n = 0;
  edit(d => { for (const b of d.bookings) if (ids.includes(b.id) && (b.projectId || '') !== id) { if (id) b.projectId = id; else delete b.projectId; b.updatedAt = Date.now(); n++; } });
  return n;
}
// Make or change a project (the fields given). → its id.
export function save(T, p) {
  if (!gate(T)) return '';
  const now = Date.now(), me = T.me.mid, name = String(p.name || '').trim().slice(0, PROJECT.name);
  if (!name) throw said('Type a name for the project.');
  const id = p.id || 'p' + uid();
  edit(d => {
    const list = d.projects || (d.projects = []), was = list.find(x => x.id === id);
    const next = { ...(was || { id, by: me, at: now }), name, client: String(p.client || '').trim(), notes: String(p.notes || ''), colour: PROJECT.colours.includes(p.colour) ? p.colour : '', links: (p.links || []).filter(l => l && safeUrl(l.url)).map(l => ({ id: l.id || uid(), label: String(l.label || '').trim().slice(0, 200), url: safeUrl(l.url) })), updatedAt: now };
    const status = PROJECT.statuses.includes(p.status) ? p.status : (was && was.status) || PROJECT.statuses[0];
    if (!was || was.status !== status) Object.assign(next, { status, statusAt: now, statusBy: me });   // (one set: merge3)
    if (was) Object.assign(was, next); else list.push(next);
  });
  return id;
}
export function setStatus(T, id, status) {
  if (!gate(T) || !PROJECT.statuses.includes(status)) return false;
  let done = false;
  edit(d => { const p = (d.projects || []).find(x => x.id === id); if (p && p.status !== status) { Object.assign(p, { status, statusAt: Date.now(), statusBy: T.me.mid, updatedAt: Date.now() }); done = true; } });
  return done;
}
// Delete a project: its bookings stay, in no project.
export function drop(T, id) {
  if (!gate(T)) return false;
  edit(d => { d.projects = (d.projects || []).filter(p => p.id !== id); for (const b of d.bookings) if (b.projectId === id) { delete b.projectId; b.updatedAt = Date.now(); } });
  return true;
}

/* ------------------------------------------------------ the card ------------------------------------------------------ */
// card(el, T) → cleanup: the Team page's Projects card. Nothing for a device that holds no Bookings and is not shown
// any shared booking in a project.
export function card(el, T) {
  css('projects');
  let archived = false;
  const draw = () => {
    if (!mayRead(T)) { el.replaceChildren(...sharedCard(T)); return; }
    const all = projects(T), shown = all.filter(p => archived || p.status !== 'Archived').sort(order(T));
    const arch = all.length - all.filter(p => p.status !== 'Archived').length;
    el.replaceChildren(h('section', { class: 'card org-card org-projects', 'aria-labelledby': 'org-projects-h' },
      h('h2', { id: 'org-projects-h' }, 'Projects'),
      h('p', { class: 'muted small' }, 'A project groups several bookings: a series, a campaign, a production over several days.'),
      T.plansReady === false ? h('p', { class: 'muted small org-proj-wait', role: 'note' }, NOT_READY) : null,
      shown.length ? h('ul', { class: 'org-proj-list' }, shown.map(p => row(T, p))) : h('p', { class: 'muted' }, all.length ? 'Every project is archived.' : 'No projects yet.'),
      h('div', { class: 'actions' },
        mayWrite(T) ? h('button', { class: 'btn primary', type: 'button', 'data-proj-new': '', onclick: () => editSheet(T, null) }, 'New project') : null,
        arch ? h('button', { class: 'btn ghost', type: 'button', 'aria-pressed': String(archived), onclick: () => { archived = !archived; draw(); } }, archived ? 'Hide archived' : `Show archived (${arch})`) : null)));
  };
  draw();
  const offs = [T.on('change', () => { if (el.isConnected) draw(); }), T.on('sync', () => { if (el.isConnected) draw(); })];
  return () => offs.forEach(o => { try { o(); } catch { /* gone */ } });
}
const order = T => (a, b) => (span(bookingsOf(T, a.id)).from || '9999').localeCompare(span(bookingsOf(T, b.id)).from || '9999') || a.name.localeCompare(b.name);
function row(T, p) {
  const bs = bookingsOf(T, p.id), live = bs.filter(counted), crew = new Set(live.flatMap(b => b.crew || [])), gear = new Set(live.flatMap(b => b.gear || []));
  const facts = [p.client, spanWords(span(bs)), plural(bs.length, 'booking'), T.can('crew') ? plural(crew.size, 'person', 'people') : '', T.can('gear') ? plural(gear.size, 'item') : ''].filter(Boolean).join(' · ');
  return h('li', null, h('button', { class: 'org-proj-row', type: 'button', 'data-proj': p.id, onclick: () => openProject(T, p.id) },
    dot(p), h('span', { class: 'org-proj-name' }, p.name), h('span', { class: 'pill' }, p.status || PROJECT.statuses[0]), h('span', { class: 'muted small org-proj-facts' }, facts)));
}

/* ------------------------------------------------- a project's sheet ------------------------------------------------- */
const goBooking = (F, id) => { F.close(); const go = window.logiGo ? window.logiGo('bookings') : null; Promise.resolve(go).then(() => import('../pages/bookings.js')).then(m => m.openBooking(id)).catch(() => toast('That booking could not be opened.')); };
export function openProject(T, id) {
  css('projects');
  const F = flow('Project', { keeps: false });
  const draw = async () => {
    const p = byId(T, id); if (!p) { F.step('Project', h('p', null, 'This project is not there any more.'), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close'))); return; }
    const bs = bookingsOf(T, id), w = mayWrite(T), t = await totals(T, bs), days = byDay(T, bs), links = (p.links || []).filter(l => safeUrl(l.url));
    if (!F.alive) return;
    F.step(p.name,
      h('p', { class: 'org-proj-head' }, dot(p), h('span', { class: 'pill' }, p.status || PROJECT.statuses[0]), p.client ? h('span', { class: 'muted' }, ' ' + p.client) : null, h('span', { class: 'muted small' }, ' · ' + spanWords(span(bs)))),
      p.notes ? h('p', { class: 'org-proj-notes' }, p.notes) : null,
      links.length ? [h('h3', null, 'Files and links'), h('ul', { class: 'org-proj-links' }, links.map(l => h('li', null, h('a', { href: safeUrl(l.url), target: '_blank', rel: 'noopener noreferrer' }, l.label || safeUrl(l.url)))))] : null,
      h('h3', null, 'Totals'),
      h('dl', { class: 'org-proj-totals' },
        h('dt', null, 'Bookings'), h('dd', null, String(t.bookings)), h('dt', null, 'Days'), h('dd', null, String(t.days)),
        T.can('crew') ? [h('dt', null, 'Crew days'), h('dd', null, String(t.crewDays))] : null,
        t.fmt ? [h('dt', null, 'Quoted'), h('dd', { 'data-money': 'quote' }, t.fmt(t.quote)), h('dt', null, 'Invoiced'), h('dd', { 'data-money': 'invoice' }, t.fmt(t.invoice))] : null),
      h('h3', null, 'Bookings'),
      bs.length ? h('ul', { class: 'org-proj-bookings' }, bs.map(b => h('li', { 'data-booking': b.id },
        h('span', { class: 'org-proj-bk' }, h('strong', null, titleOf(b)), h('span', { class: 'muted small' }, ' ' + spanWords(span([b])) + (b.status ? ' · ' + b.status : ''))),
        h('span', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => goBooking(F, b.id) }, 'Open'),
          w ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Take ${titleOf(b)} out of the project`, onclick: () => { setProject(T, [b.id], ''); toast('Taken out of the project.'); draw(); } }, 'Take out') : null)))) : h('p', { class: 'muted' }, 'No bookings in it yet.'),
      w ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-proj-add': '', onclick: () => addSheet(T, id, draw) }, 'Add bookings…')) : null,
      days.length ? [h('h3', null, 'Day by day'), h('ul', { class: 'org-proj-days' }, days.map(d => h('li', null, h('strong', null, fmtShort(d.day)),
        h('ul', null, d.rows.map(r => h('li', null, titleOf(r.booking),
          r.crew.length || r.crewHidden ? h('span', { class: 'muted small' }, ' · Crew: ' + [...r.crew, r.crewHidden ? plural(r.crewHidden, 'other') : ''].filter(Boolean).join(', ')) : null,
          r.gear.length || r.gearHidden ? h('span', { class: 'muted small' }, ' · Equipment: ' + [...r.gear, r.gearHidden ? plural(r.gearHidden, 'other item') : ''].filter(Boolean).join(', ')) : null))))))] : null,
      h('div', { class: 'actions' },
        w ? h('button', { class: 'btn ghost', type: 'button', onclick: () => editSheet(T, p) }, 'Edit') : null,
        w && p.status !== 'Archived' ? h('button', { class: 'btn ghost', type: 'button', 'data-proj-archive': '', onclick: () => archiveSheet(T, F, p, draw) }, 'Archive the project…') : null,
        w && p.status === 'Archived' ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { setStatus(T, id, 'Active'); draw(); } }, 'Bring back') : null,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close')));
  };
  draw();
  const off = T.on('change', () => { if (F.alive) draw(); });
  F.onClose = () => off();
  return F;
}

// Bookings to put in the project: those in no project first; one in another project says which (and moves).
function addSheet(T, id, back) {
  const F = flow('Add bookings', { keeps: true }), boxes = new Map();
  const all = (dbOf(T).bookings || []).filter(b => b && b.id && b.projectId !== id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  let text = '';
  const list = h('ul', { class: 'org-bulk-pick' });
  const draw = () => list.replaceChildren(...all.filter(b => !text || (titleOf(b) + ' ' + (b.client || '')).toLowerCase().includes(text)).map(b => {
    let box = boxes.get(b.id); if (!box) { box = h('input', { type: 'checkbox', id: 'org-proj-pick-' + b.id }); boxes.set(b.id, box); }
    const other = b.projectId ? byId(T, b.projectId) : null;
    return h('li', null, h('label', { class: 'check', for: 'org-proj-pick-' + b.id }, box, h('span', null, titleOf(b), h('span', { class: 'muted small' }, ' ' + [b.date, other ? 'now in ' + other.name : ''].filter(Boolean).join(' · ')))));
  }));
  const find = h('input', { id: 'org-proj-find', type: 'search', autocomplete: 'off', placeholder: 'Title or client', oninput: () => { text = find.value.trim().toLowerCase(); draw(); } });
  draw();
  F.step('Add bookings', h('div', { class: 'field wide' }, h('label', { for: 'org-proj-find' }, 'Find'), find), all.length ? list : h('p', { class: 'muted' }, 'Every booking is in this project already.'),
    h('div', { class: 'actions' },
      act(F, 'Add', async () => { const ids = all.filter(b => boxes.get(b.id) && boxes.get(b.id).checked).map(b => b.id); if (!ids.length) throw said('Tick at least one booking.'); const n = setProject(T, ids, id); toast(`${plural(n, 'booking')} added to the project.`); F.close(); back(); }, 'btn primary', { team: T }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
}

// New project, or Edit: name, client, status, colour, notes, links.
export function editSheet(T, p) {
  if (!gate(T)) return null;
  css('projects');
  const F = flow(p ? 'Edit the project' : 'New project', { keeps: true }), v = p || {};
  const name = h('input', { id: 'org-proj-name', type: 'text', maxLength: PROJECT.name, value: v.name || '', autocomplete: 'off', required: true });
  const client = h('input', { id: 'org-proj-client', type: 'text', maxLength: 200, value: v.client || '', autocomplete: 'off' });
  const status = h('select', { id: 'org-proj-status' }, PROJECT.statuses.map(s => h('option', { value: s, selected: (v.status || PROJECT.statuses[0]) === s }, s)));
  const notes = h('textarea', { id: 'org-proj-notes', rows: 3 }, v.notes || ''); notes.value = v.notes || '';
  let colour = PROJECT.colours.includes(v.colour) ? v.colour : '';
  const NAMES = ['Blue', 'Green', 'Orange', 'Red', 'Purple', 'Teal', 'Grey', 'Gold'];
  const swatches = h('div', { class: 'org-proj-colours', role: 'radiogroup', 'aria-labelledby': 'org-proj-colour-l' }, ['', ...PROJECT.colours].map((c, i) => h('label', { class: 'org-proj-swatch' },
    h('input', { type: 'radio', name: 'org-proj-colour', value: c, checked: c === colour, onchange: () => { colour = c; } }),
    h('span', { class: 'org-proj-dot', 'aria-hidden': 'true', style: c ? `background:${c}` : '' }), h('span', null, c ? NAMES[i - 1] : 'None'))));
  const links = (v.links || []).map(l => ({ ...l }));
  const linkList = h('div', { class: 'org-proj-linkrows' });
  const drawLinks = () => linkList.replaceChildren(...links.map((l, i) => h('div', { class: 'org-proj-linkrow' },
    h('input', { type: 'text', 'aria-label': `Link ${i + 1}: what it is`, placeholder: 'What it is (Brief, Drive folder…)', value: l.label || '', oninput: e => { l.label = e.target.value; } }),
    h('input', { type: 'url', 'aria-label': `Link ${i + 1}: its address`, placeholder: 'https://…', value: l.url || '', oninput: e => { l.url = e.target.value; } }),
    h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Remove link ${i + 1}`, onclick: () => { links.splice(i, 1); drawLinks(); } }, 'Remove'))));
  drawLinks();
  F.step(p ? 'Edit the project' : 'New project',
    h('div', { class: 'field wide' }, h('label', { for: 'org-proj-name' }, 'Name'), name),
    h('div', { class: 'field wide' }, h('label', { for: 'org-proj-client' }, 'Client'), client),
    h('div', { class: 'field wide' }, h('label', { for: 'org-proj-status' }, 'Status'), status),
    h('div', { class: 'field wide' }, h('span', { id: 'org-proj-colour-l', class: 'label' }, 'Colour'), swatches),
    h('div', { class: 'field wide' }, h('label', { for: 'org-proj-notes' }, 'Notes'), notes, h('span', { class: 'muted small' }, 'Everyone in the team who can see bookings reads these.')),
    h('div', { class: 'field wide' }, h('span', { class: 'label' }, 'Files and links'), linkList, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { links.push({ id: uid(), label: '', url: '' }); drawLinks(); } }, 'Add a link'),
      h('span', { class: 'muted small' }, 'Links to the shared files (a Drive folder, a brief). Only web addresses (https://) are kept.')),
    h('div', { class: 'actions' },
      act(F, 'Save', async () => {
        const bad = links.filter(l => String(l.url || '').trim() && !safeUrl(l.url)); if (bad.length) throw said('A link is not a web address. Start it with https://');
        const id = save(T, { id: v.id, name: name.value, client: client.value, status: status.value, notes: notes.value, colour, links: links.filter(l => String(l.url || '').trim()) });
        if (!id) return;
        toast(p ? 'The project is saved.' : 'The project is made.'); announce(p ? 'Saved' : 'Project made'); F.close();
        if (!p) openProject(T, id);
      }, 'btn primary', { team: T }),
      p ? h('button', { class: 'btn danger', type: 'button', onclick: () => { if (!confirm(`Delete the project “${p.name}”? Its bookings stay, in no project.`)) return; if (drop(T, p.id)) { toast('The project is deleted. Its bookings are kept.'); F.close(); } } }, 'Delete') : null,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}

// Archive: the project's status becomes Archived, and it offers to archive its bookings too (each marked Archived, the
// pipeline's last stage, through bulk's confirmation, progress and summary: js/org/bulk.js).
function archiveSheet(T, P, p, back) {
  const bs = bookingsOf(T, p.id).filter(b => b.status !== 'Archived');
  const F = flow('Archive the project', { keeps: true });
  const only = () => { setStatus(T, p.id, 'Archived'); toast('The project is archived.'); };
  F.step('Archive the project',
    h('p', null, `“${p.name}” leaves the list of projects (Show archived brings it back).`),
    bs.length ? h('p', null, `Archive its ${plural(bs.length, 'booking')} too? Each is marked Archived, the last stage of the pipeline.`) : null,
    h('div', { class: 'actions' },
      bs.length ? act(F, `Archive it and its ${plural(bs.length, 'booking')}`, async () => {
        only();
        const B = await import('./bulk.js'), a = B.BOOKINGS.archive;
        B.go(T, F, { what: 'archive', items: bs, label: titleOf, words: a.words({}, bs.length), step: a.step(T, {}), back: () => F.close() });
      }, 'btn primary', { team: T }) : null,
      act(F, bs.length ? 'Only the project' : 'Archive', async () => { only(); F.close(); back(); }, bs.length ? 'btn ghost' : 'btn primary', { team: T }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}

/* ------------------------------------------- the booking's side (the shell) ------------------------------------------- */
// The booking's page (the shell's 'booking' hook): the project it is in, with Open, or Add to a project.
export function line(T, b) {
  const p = b && b.projectId ? byId(T, b.projectId) : null, w = mayWrite(T);
  if (!p && !(w && projects(T).some(x => x.status !== 'Archived'))) return null;
  css('projects');
  return h('p', { class: 'org-proj-line' }, p ? [dot(p), h('span', null, 'Project: '), h('button', { class: 'btn ghost small', type: 'button', 'data-proj-open': p.id, onclick: () => openProject(T, p.id) }, p.name)]
    : h('button', { class: 'btn ghost small', type: 'button', 'data-proj-join': '', onclick: () => joinSheet(T, b) }, 'Add to a project…'));
}
function joinSheet(T, b) {
  const F = flow('Add to a project', { keeps: true }), ps = projects(T).filter(p => p.status !== 'Archived');
  const s = h('select', { id: 'org-proj-join' }, ps.map(p => h('option', { value: p.id }, p.name)));
  F.step('Add to a project', h('div', { class: 'field wide' }, h('label', { for: 'org-proj-join' }, 'Project'), s),
    h('div', { class: 'actions' }, act(F, 'Add', async () => { if (setProject(T, [b.id], s.value)) toast('Added to the project.'); F.close(); }, 'btn primary', { team: T }), h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
}

/* ------------------------------------------- what a freelancer or guest sees ------------------------------------------- */
// Without Bookings: the projects of the bookings shared with this device (each share names its project, B4a), each with
// those bookings only. No money, no other booking of the project.
function sharedCard(T) {
  const shared = typeof T.shared === 'function' ? T.shared() : [], groups = new Map();
  for (const b of shared) if (b && b.project && b.project.id) { if (!groups.has(b.project.id)) groups.set(b.project.id, { p: b.project, bs: [] }); groups.get(b.project.id).bs.push(b); }
  if (!groups.size) return [];
  return [h('section', { class: 'card org-card org-projects', 'aria-labelledby': 'org-projects-h' },
    h('h2', { id: 'org-projects-h' }, 'Projects'),
    h('p', { class: 'muted small' }, 'The projects of the bookings shared with you. You see only your bookings in each.'),
    h('ul', { class: 'org-proj-list' }, [...groups.values()].map(({ p, bs }) => h('li', { 'data-proj': p.id }, h('div', { class: 'org-proj-row' }, dot(p), h('span', { class: 'org-proj-name' }, String(p.name || 'A project')), h('span', { class: 'muted small org-proj-facts' }, spanWords(span(bs)) + ' · ' + plural(bs.length, 'booking'))),
      h('ul', { class: 'org-proj-bookings' }, bs.map(b => h('li', null, titleOf(b), h('span', { class: 'muted small' }, ' ' + spanWords(span([b]))))))))))];
}
