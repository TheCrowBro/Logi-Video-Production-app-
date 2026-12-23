// Vdex for Organisations: acting on several at once (B2, idea 20; docs/organisations-design.md §15.7). On People (the
// admin's: change pages, change role where the team has roles, add to or take out of a department, remove from the
// team) and on Bookings (any member who may change them: archive, change status, add a crew member or a department):
// tick several, choose what to do, confirm once, watch it go, and read what failed and why. Each person or booking is
// its own signed write (a log entry, or a record through the outbox), done one after another: one that fails leaves the
// others as they are and is never half done itself. A record's write is followed until the server has it, or the
// outbox says why it refused it, or it waits for the connection (then it is sent later, like any edit). Reached only by
// import(), from the Members card and the Bookings page's More.
import { h, toast, announce } from '../util.js';
import * as store from '../store.js';
import { STATUSES } from '../workflow.js';
import { PAGES, PAGE_LABEL, PAGE_NEEDS, DEFAULT_PAGES } from './proto.js';
import { flow, act, said, say, plural, pinOk, keysChange, keysSaid, refusedOut, out } from './members.js';
import * as D from './depts.js';
import { css } from './where.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const nameOf = m => m.name || m.email || 'A member';
const titleOf = b => b.title || b.client || 'A booking';

/* ------------------------------------------------------ the run ------------------------------------------------------ */
// run(team, items, step, { onProgress, settleMs }) → [{ item, state: 'done' | 'failed' | 'waiting' | 'skipped', why }].
// step(item) does one item's write(s) and answers the record ids it wrote ([] for a log entry, which is the server's
// answer itself), or { rids, note } for one done with something the admin must still do (the summary lists it), or
// { skip: words } for an item it leaves alone. A step that throws is that item's failure; the run
// goes on with the next.
export async function run(team, items, step, { onProgress = () => {}, settleMs = 20000 } = {}) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    onProgress(i, items.length, items[i]);
    try {
      const r = await step(items[i]);
      if (r && r.skip) out.push({ item: items[i], state: 'skipped', why: r.skip });
      else if (r && Array.isArray(r.rids)) out.push({ item: items[i], state: 'done', rids: r.rids, note: r.note || '' });
      else out.push({ item: items[i], state: 'done', rids: Array.isArray(r) ? r : [] });
    } catch (e) { out.push({ item: items[i], state: 'failed', why: e && e.said ? e.message : say(e, { team }) }); }
  }
  onProgress(items.length, items.length, null);
  // What went through the outbox: followed until the server has it, or refuses it, or the time is up.
  const followed = out.filter(r => r.state === 'done' && r.rids.length);
  if (followed.length) {
    const end = Date.now() + settleMs;
    for (;;) {
      await team._.run(() => {});
      const ns = new Map(team.notSaved().filter(i => i.rid).map(i => [i.rid, i])), local = team._.local;
      let open = 0;
      for (const r of followed) {
        const bad = r.rids.map(rid => ns.get(rid)).find(Boolean);
        if (bad) { r.state = 'failed'; r.why = say(bad.error, { team }); } else if (r.rids.some(rid => local.has(rid))) open++;
      }
      if (!open || Date.now() > end) break;
      await wait(100);
    }
    for (const r of followed) if (r.state === 'done' && r.rids.some(rid => team._.local.has(rid))) { r.state = 'waiting'; r.why = 'Saved on this device. It goes to the team when the connection is back.'; }
  }
  return out;
}

/* --------------------------------------------------- the actions --------------------------------------------------- */
// People: each answers { label, ready(options) → words for the confirmation, step(member) }.
const pagesOf = m => (m.role === 'admin' ? [...PAGES] : m.pages || []);
const sameSet = (a, b) => a.length === b.length && a.every(p => b.includes(p));
// Roles are the roles track's (js/org/space.js, B2 idea 4): role(mid, { role, pages, chat, days }) and invite({ …, role,
// days }), given only once every device of the team reads them (t.rolesReady). Before that (or in a build without
// them) Change role is not offered and the import invites no freelancer or guest.
export const ROLE_CHOICES = ['member', 'freelancer', 'guest'];
export const rolesOn = team => !!(team && team.admin && typeof team.admin.role === 'function' && team.rolesReady);
// The grant for one person: a member keeps their pages (the pages new members get, if they had none); a freelancer has
// none (and keeps the team's chat as it was); a guest keeps them but Money, for 7 days (as the invitation gives).
export function grantFor(m, role) {
  if (role === 'freelancer') return { role, pages: [], chat: !!m.chat };
  const had = m.role === 'freelancer' ? [] : (m.pages || []).filter(p => PAGES.includes(p) && (role !== 'guest' || p !== 'money'));
  const pages = had.length ? had : DEFAULT_PAGES.filter(p => role !== 'guest' || p !== 'money');
  return role === 'guest' ? { role, pages, days: 7 } : { role, pages };
}
export const PEOPLE = {
  pages: { label: 'Change pages', words: (o, n) => `Give ${plural(n, 'person', 'people')} these pages: ${o.pages.map(p => PAGE_LABEL[p]).join(', ')}.`,
    // As admin.pages gives them (space.js roleGrant): a freelancer has no pages (an entry would change nothing yet still
    // be sent), and a guest never Money; so each is compared with what they would really have.
    step: (team, o) => async m => {
      if (m.role === 'admin') return { skip: 'An admin has every page.' };
      if (m.role === 'freelancer') return { skip: 'A freelancer has no pages: change their role first.' };
      const guest = m.role === 'guest', want = guest ? o.pages.filter(p => p !== 'money') : o.pages, noMoney = guest && want.length < o.pages.length ? ' Money is never given to a guest.' : '';
      if (!want.length) return { skip: 'Money is never given to a guest.' };
      if (sameSet(pagesOf(m), want)) return { skip: 'They have these pages already.' + noMoney };
      await team.admin.pages(m.mid, want); return noMoney ? { rids: [], note: noMoney.trim() } : [];
    } },
  role: { label: 'Change role', when: rolesOn, words: (o, n) => `Make ${plural(n, 'person', 'people')} ${o.role}${o.role === 'guest' ? ' (for 7 days)' : ''}.`,
    step: (team, o) => async m => { if (m.role === 'admin') return { skip: noAdmin(team, m, 'The primary admin stays the primary admin.') }; if ((m.role || 'member') === o.role) return { skip: `They are ${o.role === 'member' ? 'a member' : 'a ' + o.role} already.` }; if (m.mid === team.me.mid) return { skip: 'Your own role is changed from your own member sheet.' }; await team.admin.role(m.mid, grantFor(m, o.role)); return []; } },
  addDept: { label: 'Add to a department', when: team => D.list(team).length > 0, words: (o, n) => `Put ${plural(n, 'person', 'people')} in ${o.dept.name}.`,
    step: (team, o) => async m => ((await D.move(team, m.mid, { add: [o.dept.id] })) ? ['dir:' + m.mid] : { skip: `They are in ${o.dept.name} already.` }) },
  dropDept: { label: 'Take out of a department', when: team => D.list(team).length > 0, words: (o, n) => `Take ${plural(n, 'person', 'people')} out of ${o.dept.name}.`,
    step: (team, o) => async m => ((await D.move(team, m.mid, { drop: [o.dept.id] })) ? ['dir:' + m.mid] : { skip: `They are not in ${o.dept.name}.` }) },
  remove: { label: 'Remove from the team', words: (o, n) => `Remove ${plural(n, 'person', 'people')} from the team, with every device. Invitations among them are cancelled. Then the keys of their pages are changed.`,
    step: team => async m => { if (m.role === 'admin') return { skip: noAdmin(team, m, 'The primary admin cannot be removed.') }; if (m.state === 'invited') await team.admin.uninvite(m.mid); else await team.admin.remove(m.mid); return []; } },
};
function noAdmin(team, m, primary) { return m.mid === team.primary() ? primary : 'An admin is removed or changed from their own sheet in Members.'; }   // (B6: up to three admins)
// Bookings: each is one write of the booking's record (store.update, which the team stamps and sends like any edit).
const editBooking = (team, id, fn) => {
  if (store.db !== team.db) throw said('Show the team first.');
  let changed = false, found = false;
  const ok = store.update(d => { const b = d.bookings.find(x => x.id === id); if (!b) return; found = true; changed = fn(b) !== false; if (changed) b.updatedAt = Date.now(); });
  if (ok === false) throw said('The team cannot be changed now: it is read-only on this device.');
  if (!found) throw said('This booking is not there any more.');
  return changed;
};
// A booking the team's approval rule would put back at its stage before (js/org/approvals.js held(), set once the team's
// approvals are worked out): moving it is left to its editor, where approval is asked for.
// (Archived needs no approval once every device runs this build: held() then says no.)
const heldBack = (team, b, status) => { const f = team && team._ && team._.apprHeld, x = store.byId('bookings', b.id) || b; return typeof f === 'function' && f({ ...x, status }, x); };
const NEEDS = status => `Moving it to ${status} needs approval: edit the booking to ask for it.`;
const addCrew = (team, b, ids) => { const have = new Set(b.crew || []), add = ids.filter(id => !have.has(id)); if (!add.length) return false; b.crew = [...(b.crew || []), ...add]; return true; };
export const BOOKINGS = {
  archive: { label: 'Archive', words: (o, n) => `Mark ${plural(n, 'booking')} Archived (the last stage of the pipeline).`,
    step: team => async b => (heldBack(team, b, 'Archived') ? { skip: NEEDS('Archived') } : editBooking(team, b.id, x => (x.status === 'Archived' ? false : (x.status = 'Archived', true))) ? ['booking:' + b.id] : { skip: 'It is Archived already.' }) },
  status: { label: 'Change status', words: (o, n) => `Set ${plural(n, 'booking')} to ${o.status}.`,
    step: (team, o) => async b => (heldBack(team, b, o.status) ? { skip: NEEDS(o.status) } : editBooking(team, b.id, x => (x.status === o.status ? false : (x.status = o.status, true))) ? ['booking:' + b.id] : { skip: `It is ${o.status} already.` }) },
  crew: { label: 'Add a crew member', when: team => team.can('crew'), words: (o, n) => `Add ${o.crew.name || 'this crew member'} to ${plural(n, 'booking')}.`,
    step: (team, o) => async b => (editBooking(team, b.id, x => addCrew(team, x, [o.crew.id])) ? ['booking:' + b.id] : { skip: `${o.crew.name || 'They'} is on it already.` }) },
  dept: { label: 'Add a department', when: team => team.can('crew') && D.list(team).length > 0, words: (o, n) => `Add the people of ${o.dept.name} to ${plural(n, 'booking')}.`,
    step: (team, o) => { const ids = D.crewOf(team, o.dept.id); return async b => (!ids.length ? { skip: `Nobody in ${o.dept.name} has a crew card.` } : editBooking(team, b.id, x => addCrew(team, x, ids)) ? ['booking:' + b.id] : { skip: `Everyone of ${o.dept.name} is on it already.` }); } },
};

/* ---------------------------------------------------- the sheets ---------------------------------------------------- */
// The steps after choosing: Confirm once, progress, the results.
export function go(team, F, { what, items, label, words, step, after = async () => {}, back, left = 'Left as they were', noted = 'Done, with something left to do', note = 'Each is done on its own: one that cannot be done leaves the others as they are, and the list at the end says why.' }) {
  F.step('Confirm',
    h('p', null, words),
    h('ul', { class: 'org-bulk-list muted small' }, items.slice(0, 12).map(i => h('li', null, label(i))), items.length > 12 ? h('li', null, `and ${items.length - 12} more`) : null),
    h('p', { class: 'muted small' }, note),
    h('div', { class: 'actions' },
      act(F, `Do it (${items.length})`, async () => {
        if (what === 'remove' && !(await pinOk(`remove ${plural(items.length, 'person', 'people')} from the team`))) return;
        const since = team.head().n, line = h('p', { role: 'status', class: 'org-bulk-progress' }, 'Starting…');
        F.step('Working…', line);
        const results = await run(team, items, step, { onProgress: (i, n, it) => { line.textContent = it ? `${i + 1} of ${n}: ${label(it)}` : `All ${n} done. Waiting for the server…`; } });
        const more = await after(results, since); // (words for the summary, or nothing)
        report(team, F, results, label, left, typeof more === 'string' ? more : '', noted);
      }, 'btn primary', { team }),
      h('button', { class: 'btn ghost', type: 'button', onclick: back }, 'Back')));
}
function report(team, F, results, label, left = 'Left as they were', more = '', noted = 'Done, with something left to do') {
  const n = s => results.filter(r => r.state === s);
  const done = n('done'), notes = done.filter(r => r.note), failed = n('failed'), waiting = n('waiting'), skipped = n('skipped');
  const head = [done.length && `${done.length} done`, waiting.length && `${waiting.length} waiting to be sent`, skipped.length && `${skipped.length} ${left.toLowerCase()}`, failed.length && `${failed.length} not done`].filter(Boolean).join(', ') || 'Nothing to do';
  const row = r => h('li', { 'data-state': r.state }, h('strong', null, label(r.item)), r.why ? ': ' + r.why : '');
  F.step('Done',
    h('p', { role: 'status', class: 'org-bulk-summary' }, head + '.'),
    more ? h('p', { class: 'org-bulk-more' }, more) : null,
    failed.length ? [h('h3', null, 'Not done'), h('ul', { class: 'org-bulk-failed' }, failed.map(row))] : null,
    notes.length ? [h('h3', null, noted), h('ul', { class: 'org-bulk-noted' }, notes.map(r => h('li', { 'data-state': 'noted' }, h('strong', null, label(r.item)), ': ' + r.note)))] : null,
    waiting.length ? [h('h3', null, 'Waiting to be sent'), h('ul', { class: 'org-bulk-waiting' }, waiting.map(row))] : null,
    skipped.length ? [h('h3', null, left), h('ul', { class: 'org-bulk-skipped' }, skipped.map(row))] : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => F.close() }, 'Close')));
  announce(more ? head + '. ' + more : head);
}
// The list to choose from, with Select all (of what shows) and a count.
function chooser(items, { key, label, sub, filter }) {
  const boxes = new Map(), count = h('span', { class: 'muted small org-bulk-count', 'aria-live': 'polite' });
  const list = h('ul', { class: 'org-bulk-pick' });
  const shown = () => items.filter(i => !filter || filter(i));
  const tally = () => { count.textContent = `${[...boxes.values()].filter(b => b.checked).length} chosen`; };
  const draw = () => { list.replaceChildren(...shown().map(i => { const k = key(i); let b = boxes.get(k); if (!b) { b = h('input', { type: 'checkbox', id: 'org-bulk-' + k, onchange: tally }); boxes.set(k, b); } return h('li', null, h('label', { class: 'check', for: 'org-bulk-' + k }, b, h('span', null, label(i), sub ? h('span', { class: 'muted small' }, ' ' + sub(i)) : null))); })); tally(); };
  const all = h('button', { class: 'btn ghost small', type: 'button', 'data-bulk-all': '', onclick: () => { const s = shown(), every = s.every(i => boxes.get(key(i)).checked); for (const i of s) boxes.get(key(i)).checked = !every; tally(); } }, 'Select all shown');
  draw();
  return { el: [h('div', { class: 'actions' }, all, count), list], draw, chosen: () => items.filter(i => boxes.get(key(i)) && boxes.get(key(i)).checked) };
}
const select = (id, label, opts) => { const s = h('select', { id }, opts.map(([v, t]) => h('option', { value: v }, t))); return { s, el: h('div', { class: 'field wide' }, h('label', { for: id }, label), s) }; };

// People, the admin's: Select several on the Members card.
export function peopleSheet(team, redraw = () => {}) {
  if (refusedOut(team) || !team.can('admin')) return null;
  css('people');
  const F = flow('Select people', { keeps: true });
  const choose = () => {
    const people = team.members().filter(m => m.mid !== team.me.mid), depts = D.list(team);
    let only = '';
    const pick = chooser(people, { key: m => m.mid, label: nameOf, sub: m => (m.state === 'invited' ? 'invited' : m.role === 'admin' ? 'admin' : '') + (D.namesOf(team, m).length ? ' · ' + D.namesOf(team, m).join(', ') : ''), filter: m => !only || (m.depts || []).includes(only) });
    const filter = depts.length ? select('org-bulk-dept-filter', 'Department', [['', 'Everyone'], ...depts.map(d => [d.id, d.name])]) : null;
    if (filter) filter.s.addEventListener('change', () => { only = filter.s.value; pick.draw(); });
    const acts = Object.entries(PEOPLE).filter(([, a]) => !a.when || a.when(team));
    const what = select('org-bulk-what', 'What to do', acts.map(([k, a]) => [k, a.label]));
    const opts = h('div', { class: 'org-bulk-opts' });
    let get = () => ({});
    const drawOpts = () => {
      const k = what.s.value;
      if (k === 'pages') { const boxes = PAGES.map(p => h('input', { type: 'checkbox', id: 'org-bulk-p-' + p, checked: ['bookings', 'crew', 'gear', 'venues'].includes(p) })); opts.replaceChildren(h('fieldset', { class: 'org-pages' }, h('legend', null, 'Pages they will have'), PAGES.map((p, i) => h('label', { class: 'check', for: 'org-bulk-p-' + p }, boxes[i], h('span', null, PAGE_LABEL[p]))))); get = () => { const pages = PAGES.filter((p, i) => boxes[i].checked); if (!pages.length) throw said('Tick at least one page.'); if (pages.some(p => (PAGE_NEEDS[p] || []).some(n => !pages.includes(n)))) throw said('Money needs Bookings.'); return { pages }; }; }
      else if (k === 'addDept' || k === 'dropDept') { const d = select('org-bulk-d', 'Department', depts.map(x => [x.id, x.name])); opts.replaceChildren(d.el); get = () => ({ dept: depts.find(x => x.id === d.s.value) }); }
      else if (k === 'role') { const r = select('org-bulk-r', 'Role', ROLE_CHOICES.map(x => [x, x])); opts.replaceChildren(r.el); get = () => ({ role: r.s.value }); }
      else { opts.replaceChildren(); get = () => ({}); }
    };
    what.s.addEventListener('change', drawOpts); drawOpts();
    F.step('Select people', filter ? filter.el : null, pick.el, what.el, opts,
      h('div', { class: 'actions' },
        act(F, 'Next', async () => {
          const items = pick.chosen(); if (!items.length) throw said('Tick at least one person.');
          const k = what.s.value, a = PEOPLE[k], o = get();
          go(team, F, { what: k, items, label: nameOf, words: a.words(o, items.length), step: a.step(team, o), back: choose,
            after: async (results, since) => { redraw(); if ((k === 'remove' || k === 'role') && results.some(r => r.state === 'done' && r.item.state !== 'invited')) { F.step('Changing the keys', h('p', { role: 'status' }, 'Changing the keys…')); return keysSaid(await keysChange(team, F, since), 'them'); } } });
        }, 'btn primary', { team }),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  };
  choose();
  return F;
}

// Bookings: Select several, from the Bookings page's More, for any member who may change them.
export function bookingsSheet(team) {
  if (refusedOut(team) || out(team)) return null;
  if (!team.can('edit')) { team.gate(); return null; }
  css('people');
  const F = flow('Select bookings', { keeps: true });
  const choose = () => {
    const all = (team.db.bookings || []).filter(b => b && b.id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    let text = '';
    const pick = chooser(all, { key: b => b.id, label: titleOf, sub: b => [b.date, b.status].filter(Boolean).join(' · '), filter: b => !text || (titleOf(b) + ' ' + (b.client || '') + ' ' + (b.status || '')).toLowerCase().includes(text) });
    const find = h('input', { id: 'org-bulk-find', type: 'search', autocomplete: 'off', placeholder: 'Title, client or status', oninput: () => { text = find.value.trim().toLowerCase(); pick.draw(); } });
    const acts = Object.entries(BOOKINGS).filter(([, a]) => !a.when || a.when(team));
    const what = select('org-bulk-what', 'What to do', acts.map(([k, a]) => [k, a.label]));
    const opts = h('div', { class: 'org-bulk-opts' });
    let get = () => ({});
    const drawOpts = () => {
      const k = what.s.value;
      if (k === 'status') { const s = select('org-bulk-s', 'Status', STATUSES.map(x => [x, x])); opts.replaceChildren(s.el); get = () => ({ status: s.s.value }); }
      else if (k === 'crew') { const crew = (team.db.crew || []).filter(c => c && c.id); const s = select('org-bulk-c', 'Crew member', crew.map(c => [c.id, c.name || 'A crew card'])); opts.replaceChildren(s.el); get = () => { const c = crew.find(x => x.id === s.s.value); if (!c) throw said('Choose a crew member.'); return { crew: c }; }; }
      else if (k === 'dept') { const depts = D.list(team), s = select('org-bulk-d', 'Department', depts.map(x => [x.id, x.name])); opts.replaceChildren(s.el); get = () => ({ dept: depts.find(x => x.id === s.s.value) }); }
      else { opts.replaceChildren(); get = () => ({}); }
    };
    what.s.addEventListener('change', drawOpts); drawOpts();
    F.step('Select bookings', h('div', { class: 'field wide' }, h('label', { for: 'org-bulk-find' }, 'Find'), find), pick.el, what.el, opts,
      h('div', { class: 'actions' },
        act(F, 'Next', async () => {
          const items = pick.chosen(); if (!items.length) throw said('Tick at least one booking.');
          const k = what.s.value, a = BOOKINGS[k], o = get();
          go(team, F, { what: k, items, label: titleOf, words: a.words(o, items.length), step: a.step(team, o), back: choose });
        }, 'btn primary', { team }),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  };
  choose();
  return F;
}
export { toast };
