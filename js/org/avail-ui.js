// Vdex for Organisations: crew availability on screen (B4b, idea 2; docs/organisations-design.md §15.15). The Team
// page's Availability card: a grid of people down and days across (a week or a month), filtered by department and role,
// that also shows the days each person is already on a team booking; "My days", the sheet where a person marks their
// own days (and an admin someone else's, recorded as theirs); the booking editor's crew list, which says each person's
// days for the booking's dates; and the editor's Save, which warns (Save anyway) when someone unavailable is added.
// Worked out on the device from what it holds (js/org/avail.js): no request, nothing new on the server. Loaded with
// import() only.
import { h, toast, announce, sheet, fmtShort } from '../util.js';
import * as store from '../store.js';
import { AVAIL } from './proto.js';
import * as A from './avail.js';
import { css } from './where.js';
import { bodyOf } from './act.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const nameOf = m => (m && (m.name || m.email)) || 'Someone';
const people = T => T.members().filter(m => m.state !== 'gone' && m.role !== 'guest');
const admin = T => !!T && T.me.role === 'admin';
// May this device mark days at all: its own (a member, an admin, a freelancer with the team's key) or, an admin, anyone's.
export const mayMark = (T, mid = T.me.mid) => !!T && T.can('edit') !== false && T.apprReady !== false && !!T._.ring.team && (mid === T.me.mid ? T.me.role !== 'guest' : admin(T));
const approvedOf = T => { const ap = T._.apprState; return id => (ap ? ap(id) : ''); };   // (time off approved: js/org/approvals.js sets it)

/* ------------------------------------------------- days and bookings ------------------------------------------------- */
export function days(from, n) { const out = []; for (let i = 0; i < n; i++) out.push(A.addDays(from, i)); return out; }
const endOf = b => (ISO.test(b.endDate || '') && b.endDate > b.date ? b.endDate : b.date);
const DEAD = ['Cancelled', 'Archived'];
// The team bookings a person is on (by a crew card with their address), that meet the days from…to.
export function bookedOf(T, m, from, to, db = store.db) {
  const email = String(m.email || '').toLowerCase(); if (!email) return [];
  const ids = new Set((db.crew || []).filter(c => c && c.id && String(c.email || '').trim().toLowerCase() === email).map(c => c.id)); if (!ids.size) return [];
  return (db.bookings || []).filter(b => b && ISO.test(b.date || '') && !DEAD.includes(b.status) && b.date <= to && endOf(b) >= from && (b.crew || []).some(id => ids.has(id)));
}
const WORD = { busy: 'Busy', part: 'Busy part of the day', free: 'Free', asked: 'Time off asked for', '': 'Nothing said' };
const MARK = { busy: '✕', part: '◐', free: '✓', asked: '?', '': '' };

/* --------------------------------------------------- the card --------------------------------------------------- */
let span = 'week', start = '', dept = '', role = '';
const monday = d => { const [y, m, dd] = d.split('-').map(Number), t = new Date(y, m - 1, dd), back = (t.getDay() + 6) % 7; return A.addDays(d, -back); };
const firstOfMonth = d => d.slice(0, 8) + '01';
const monthLen = d => { const [y, m] = d.split('-').map(Number); return new Date(y, m, 0).getDate(); };
export function card(el, T) {
  css('avail');
  if (!start) start = monday(A.today());
  if (T.me.role === 'admin') A.repair(T).catch(() => {});   // (a freelancer's days someone else wrote first: B4b review)
  A.reseal(T).catch(() => {});   // (boxes for the readers as they are now: an admin made or unmade, B6)
  const draw = async () => {
    const from = span === 'week' ? monday(start) : firstOfMonth(start), n = span === 'week' ? 7 : monthLen(from), ds = days(from, n), to = ds[ds.length - 1];
    let ps = people(T);
    const D = await import('./depts.js').catch(() => null), all = D ? D.list(T) : [];
    if (dept && D && D.byId(T, dept)) ps = ps.filter(m => (m.depts || []).includes(dept)); else dept = '';
    if (role) ps = ps.filter(m => m.role === role);
    ps.sort((a, b) => (a.mid === T.me.mid ? -1 : b.mid === T.me.mid ? 1 : nameOf(a).localeCompare(nameOf(b))));
    const priv = new Map(); if (admin(T)) for (const m of ps) { const rec = A.recordOf(T, m.mid); if (rec) priv.set(m.mid, await A.spansOf(T, rec)); }
    const approved = approvedOf(T);
    const cell = (m, d) => {
      const rec = A.recordOf(T, m.mid), st = rec ? A.dayOf(rec, d, approved) : '', bk = bookedOf(T, m, d, d);
      const sp = priv.get(m.mid), mine = sp ? sp.filter(s => s.from <= d && s.to >= d) : [];
      const detail = mine.map(s => [A.KIND_WORDS[s.kind], s.part ? A.PART_WORDS[s.part].toLowerCase() : '', s.note ? '“' + s.note + '”' : ''].filter(Boolean).join(', ')).join('; ');
      const words = [nameOf(m), fmtShort(d), bk.length ? 'on ' + plural(bk.length, 'booking') + ' (' + bk.map(b => b.title || 'a booking').join(', ') + ')' : '', detail || WORD[st]].filter(Boolean).join(', ');
      const may = mayMark(T, m.mid);
      const inner = [h('span', { 'aria-hidden': 'true', class: 'org-av-mark' }, MARK[st]), bk.length ? h('span', { 'aria-hidden': 'true', class: 'org-av-bk' }, 'B') : null];
      return h('td', { class: 'org-av-cell org-av-' + (st || 'none') + (bk.length ? ' org-av-booked' : '') },
        may ? h('button', { type: 'button', class: 'org-av-btn', 'aria-label': words, title: words, onclick: () => markSheet(T, m.mid, d) }, inner) : h('span', { class: 'org-av-btn', role: 'img', 'aria-label': words, title: words }, inner));
    };
    const deptPick = all.length ? h('div', { class: 'field' }, h('label', { for: 'org-av-dept' }, 'Department'), h('select', { id: 'org-av-dept', onchange: e => { dept = e.target.value; draw(); } }, h('option', { value: '' }, 'Everyone'), all.map(d => h('option', { value: d.id, selected: d.id === dept }, d.name)))) : null;
    const rolePick = h('div', { class: 'field' }, h('label', { for: 'org-av-role' }, 'Role'), h('select', { id: 'org-av-role', onchange: e => { role = e.target.value; draw(); } }, [['', 'Everyone'], ['admin', 'Admins'], ['member', 'Members'], ['freelancer', 'Freelancers']].map(([v, w]) => h('option', { value: v, selected: v === role }, w))));
    const move = k => { start = span === 'week' ? A.addDays(monday(start), 7 * k) : (() => { const [y, m] = from.split('-').map(Number), t = new Date(y, m - 1 + k, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-01`; })(); draw().then(() => announce('Showing ' + label())); };
    const label = () => (span === 'week' ? 'the week of ' + fmtShort(from) : new Date(from + 'T12:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    el.replaceChildren(h('section', { class: 'card org-card org-avail', 'aria-labelledby': 'org-avail-h' },
      h('h2', { id: 'org-avail-h' }, 'Availability'),
      h('p', { class: 'muted small' }, admin(T) ? 'Who is free when, and who is already booked. You see each day’s kind and note; others see only busy or free.' : 'Who is free when, and who is already booked. Only admins see why someone is busy.'),
      T.apprReady === false ? h('p', { class: 'muted small', role: 'note' }, 'Not every device in the team has the newest Vdex yet: days can be marked once they have.') : null,
      h('div', { class: 'org-av-tools' },
        h('div', { class: 'org-av-seg', role: 'group', 'aria-label': 'Show' }, [['week', 'Week'], ['month', 'Month']].map(([v, w]) => h('button', { type: 'button', class: 'btn ghost small', 'aria-pressed': String(span === v), onclick: () => { span = v; draw(); } }, w))),
        h('button', { type: 'button', class: 'btn ghost small', 'aria-label': span === 'week' ? 'Previous week' : 'Previous month', onclick: () => move(-1) }, '‹'),
        h('span', { class: 'org-av-when', 'aria-live': 'polite' }, label()),
        h('button', { type: 'button', class: 'btn ghost small', 'aria-label': span === 'week' ? 'Next week' : 'Next month', onclick: () => move(1) }, '›'),
        deptPick, rolePick),
      ps.length ? h('div', { class: 'org-av-wrap', tabindex: '0', role: 'region', 'aria-label': 'Availability grid' }, h('table', { class: 'org-av-grid' },
        h('caption', { class: 'sr-only' }, 'Availability, ' + label()),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Person'), ds.map(d => h('th', { scope: 'col', abbr: fmtShort(d) }, h('span', { class: 'org-av-dow' }, new Date(d + 'T12:00').toLocaleDateString(undefined, { weekday: 'narrow' })), h('span', null, String(Number(d.slice(8)))))))),
        h('tbody', null, ps.map(m => h('tr', null, h('th', { scope: 'row', class: 'org-av-who' }, nameOf(m), m.role === 'freelancer' ? h('span', { class: 'muted small' }, ' freelancer') : null), ds.map(d => cell(m, d)))))))
        : h('p', { class: 'muted' }, 'Nobody to show.'),
      h('p', { class: 'muted small org-av-key' }, '✓ free · ✕ busy · ◐ busy part of the day · ? time off asked for · B on a booking'),
      h('div', { class: 'actions' }, mayMark(T) ? h('button', { type: 'button', class: 'btn primary', 'data-av-mine': '', onclick: () => markSheet(T, T.me.mid) }, 'My days') : h('p', { class: 'muted small' }, T._.ring.team ? '' : 'Your admin marks your days for you.'))));
  };
  draw();
  const again = () => { if (el.isConnected) draw(); };
  const offs = [T.on('change', again), T.on('sync', again)];
  return () => offs.forEach(o => { try { o(); } catch { /* gone */ } });
}

/* ------------------------------------------------ marking days ------------------------------------------------ */
// The sheet where a person marks their days (an admin: anyone's). `day`: a day to start a new span on.
export async function markSheet(T, mid, day = '') {
  await css('avail');
  const m = T.member(mid) || { mid, name: 'Someone' }, mine = mid === T.me.mid, rec = A.recordOf(T, mid);
  let list = rec ? await A.spansOf(T, rec) : [];
  const unknown = list.some(s => !s.known);
  const box = h('div', { class: 'stack org-av-sheet' });
  const s = sheet(mine ? 'My days' : 'Days of ' + nameOf(m), box, { dismissOnBackdrop: false });
  const wf = rec ? A.writerOf(T, rec) : null;
  const draw = () => box.replaceChildren(
    h('p', { class: 'muted small' }, mine ? 'Mark the days you are unavailable, on hold for something, or available. Everyone in the team sees only busy or free; your note and the kind of day are for the admins.' : `You are marking ${nameOf(m)}’s days for them. It is recorded as marked by you.`),
    wf && !wf.self ? h('p', { class: 'muted small' }, 'Last marked by ' + nameOf(T.member(wf.mid)) + ' for ' + (mine ? 'you' : nameOf(m)) + '.') : null,
    unknown ? h('p', { class: 'muted small', role: 'note' }, 'Some days were marked on another device: this one shows only busy or free for them until they are saved again.') : null,
    list.length ? h('ul', { class: 'org-av-list' }, list.map(x => h('li', null,
      h('span', null, h('strong', null, A.KIND_WORDS[x.kind]), ' ', when(x), x.part ? ', ' + A.PART_WORDS[x.part].toLowerCase() : '', x.ask ? ' (' + askWord(T, x.ask) + ')' : '', x.note ? h('span', { class: 'muted' }, ' “' + x.note + '”') : ''),
      h('span', { class: 'actions' },
        h('button', { type: 'button', class: 'btn ghost small', 'aria-label': 'Change ' + A.KIND_WORDS[x.kind].toLowerCase() + ' ' + when(x), onclick: () => edit(x) }, 'Change'),
        h('button', { type: 'button', class: 'btn ghost small', 'aria-label': 'Remove ' + A.KIND_WORDS[x.kind].toLowerCase() + ' ' + when(x), onclick: () => { list = list.filter(y => y !== x); draw(); } }, 'Remove'))))) : h('p', { class: 'muted' }, 'No days marked.'),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn ghost', 'data-av-add': '', onclick: () => edit(null) }, 'Add days'),
      h('button', { type: 'button', class: 'btn primary', 'data-av-save': '', onclick: save }, 'Save')));
  const edit = x => {
    const f = x ? { ...x } : { from: day || A.today(), to: day || A.today(), part: '', kind: 'unavailable', note: '' };
    const id = n => 'org-av-' + n;
    const form = h('form', { class: 'stack org-av-edit', onsubmit: e => { e.preventDefault(); done(); } },
      h('div', { class: 'field' }, h('label', { for: id('from') }, 'From'), h('input', { id: id('from'), type: 'date', required: true, value: f.from })),
      h('div', { class: 'field' }, h('label', { for: id('to') }, 'To'), h('input', { id: id('to'), type: 'date', value: f.to })),
      h('div', { class: 'field' }, h('label', { for: id('part') }, 'Part of the day'), h('select', { id: id('part') }, AVAIL.parts.map(p => h('option', { value: p, selected: p === f.part }, A.PART_WORDS[p])))),
      h('div', { class: 'field' }, h('label', { for: id('kind') }, 'What it is'), h('select', { id: id('kind') }, AVAIL.kinds.map(k => h('option', { value: k, selected: k === f.kind }, A.KIND_WORDS[k] + (k === 'off' && needsOff(T) ? ' (asks for approval)' : ''))))),
      h('div', { class: 'field' }, h('label', { for: id('note') }, 'Note for the admins (optional)'), h('input', { id: id('note'), maxlength: AVAIL.note, value: f.note })),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => draw() }, 'Back'), h('button', { type: 'submit', class: 'btn primary', 'data-av-done': '' }, x ? 'Change' : 'Add')));
    const v = n => form.querySelector('#' + id(n)).value;
    const done = () => {
      const from = v('from'), to = v('to') || from;
      if (!ISO.test(from)) { toast('Choose the first day.'); return; }
      if (to < from) { toast('The last day is before the first.'); return; }
      const next = { id: x ? x.id : A.newId(), from, to, part: v('part'), kind: v('kind'), note: v('note').trim(), ask: x && x.kind === 'off' && v('kind') === 'off' ? x.ask : null };
      list = x ? list.map(y => (y === x ? next : y)) : [...list, next];
      draw(); announce(x ? 'Changed' : 'Added');
    };
    box.replaceChildren(form); form.querySelector('#' + id('from')).focus();
  };
  async function save() {
    try {
      const Ap = needsOff(T) ? await import('./approvals.js').catch(() => null) : null;
      if (Ap) list = await Ap.offAsks(T, mid, list);   // time off that needs approval: asked for (B4b, idea 3)
      await A.save(T, mid, list); s.close(); toast(mine ? 'Your days are saved.' : `${nameOf(m)}’s days are saved.`);
    } catch (e) { toast(e.message || 'Could not save.'); }
  }
  draw();
}
const when = x => fmtShort(x.from) + (x.to && x.to !== x.from ? ' – ' + fmtShort(x.to) : '');
const needsOff = T => { const a = (bodyOf(T._, 'team:main') || {}).approve; return !!(a && Array.isArray(a.what) && a.what.includes('timeoff')); };   // (time off needs approval: js/org/approvals.js)
const askWord = (T, id) => { const st = T._.apprState ? T._.apprState(id) : ''; return st === 'approved' ? 'approved' : st === 'declined' ? 'declined' : st === 'withdrawn' ? 'withdrawn' : 'waiting for approval'; };

/* ------------------------------------------------- the booking editor ------------------------------------------------- */
// What a person's days are over a booking's dates → { st: 'busy' | 'part' | 'asked' | 'free' | '', n } (n: busy days).
export function overBooking(T, mid, v) {
  const rec = A.recordOf(T, mid); if (!rec || !ISO.test(v.date || '')) return { st: '', n: 0 };
  const to = ISO.test(v.endDate || '') && v.endDate > v.date ? v.endDate : v.date, ds = []; for (let d = v.date; d <= to && ds.length < 400; d = A.addDays(d, 1)) ds.push(d);
  const each = ds.map(d => A.dayOf(rec, d, approvedOf(T))), n = each.filter(x => x === 'busy').length;
  const st = n ? 'busy' : each.includes('part') ? 'part' : each.includes('asked') ? 'asked' : each.length && each.every(x => x === 'free') ? 'free' : '';
  return { st, n, of: ds.length };
}
const chipWords = r => (r.st === 'busy' ? (r.of > 1 ? `Unavailable ${r.n} of ${r.of} days` : 'Unavailable') : r.st === 'part' ? 'Busy part of the day' : r.st === 'asked' ? 'Time off asked for' : r.st === 'free' ? 'Free' : '');
// The crew list of the booking form: each person's days for the dates in the form, kept up to date as the dates change.
export function decorate(T, form) {
  css('avail');
  const crew = new Map((store.db.crew || []).filter(c => c && c.id).map(c => [c.id, c]));
  const boxes = [...form.querySelectorAll('input[type=checkbox]')].filter(cb => crew.has(cb.value)); if (!boxes.length) return;
  const val = k => (form.querySelector(`[data-key="${k}"]`) || {}).value || '';
  const look = () => {
    const v = { date: val('date'), endDate: val('endDate') };
    for (const cb of boxes) {
      const label = cb.closest('label'); if (!label) continue;
      let chip = label.querySelector('.org-av-chip');
      const mid = A.midOfCrew(T, crew.get(cb.value)), r = mid ? overBooking(T, mid, v) : { st: '' }, w = chipWords(r);
      if (!w) { if (chip) chip.remove(); continue; }
      if (!chip) { chip = h('span', { class: 'org-av-chip' }); label.append(chip); }
      chip.className = 'org-av-chip org-av-' + r.st; chip.textContent = w;
    }
  };
  form.addEventListener('input', look); form.addEventListener('change', look);
  look();
}
// Before the booking editor saves: someone unavailable on its dates, newly on it → a sheet with Change it and Save anyway
// (→ true); nothing to ask → false. Only those the change adds (or whose days the new dates now meet) are asked about.
export function beforeSave(T, v, was, go, back) {
  const crew = new Map((store.db.crew || []).filter(c => c && c.id).map(c => [c.id, c]));
  const busy = ids => (ids || []).filter(id => crew.has(id)).map(id => ({ id, mid: A.midOfCrew(T, crew.get(id)) })).filter(p => p.mid).map(p => ({ ...p, r: overBooking(T, p.mid, v) })).filter(p => p.r.st === 'busy' || p.r.st === 'part');
  const now = busy(v.crew), before = was ? new Set(busy(was.crew).filter(p => was.date === v.date && (was.endDate || '') === (v.endDate || '')).map(p => p.id)) : new Set();
  const fresh = now.filter(p => !before.has(p.id)); if (!fresh.length) return false;
  let done = false;
  const step = fn => () => { if (done) return; done = true; s.close(); fn(); };
  const s = sheet('Not available', h('div', { class: 'stack org-av-warn' },
    h('p', null, 'These people have said they are not available on the booking’s dates:'),
    h('ul', { class: 'warn' }, fresh.map(p => h('li', null, `${crew.get(p.id).name || 'Someone'}: ${chipWords(p.r).toLowerCase()}.`))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', 'data-av': 'back', onclick: step(back) }, 'Change it'),
      h('button', { class: 'btn ghost', type: 'button', 'data-av': 'save', onclick: step(go) }, 'Save anyway'))));
  return true;
}
