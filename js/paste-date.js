// Dates and times as text, both ways (Vdex 1.7.8):
// - Paste a date: a message someone sent ("Are you free Saturday 12th Dec, 2pm till 10pm?") read into a booking's date
//   and times (js/when-parse.js). From Bookings → More (a new booking, the rest of the message in its notes), from the
//   booking form's "Paste date & time" (fills the date and time boxes only) and from text shared into Vdex
//   (js/share-in.js). The sheet says how it read the text as it changes, warns of a clash and of a day and month that
//   could be either way round (with a swap), and nothing is saved until the booking form is.
// - A whole schedule pasted (several dated lines, "Dec 9: [SHOOT] 261112_CORP_Podcast" under headings): a checklist of
//   bookings to add in one go, shoots ticked and the rest not, what Vdex already has marked and unticked, the same
//   project on days that follow each other as one booking; Add N bookings makes them, with Undo.
// - Copy dates & times: a booking's days and times as plain text to send to someone (a booking's More).
// Loaded on first use, never at start-up. Dates are written the same way for everyone (Wed 9 Dec 2026): a month in
// words cannot be read the wrong way round, whatever the reader's country.
import { h, sheet, toast, parseISO, uid, announce } from './util.js';
import { icon } from './icons.js';
import { activeBookings, endOf, editDaysOf, update, remove, byId } from './store.js';
import { templateById, applyTemplateExtras } from './workflow.js';
import { parseWhen, parseWhenList, titleLine, deviceDayFirst } from './when-parse.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = iso => { const d = parseISO(iso); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
// Mon 14 – Wed 16 Dec 2026; Mon 30 Nov – Wed 2 Dec 2026; Thu 31 Dec 2026 – Fri 1 Jan 2027
export function rangeText(a, b) {
  if (!b || b <= a) return dayText(a);
  const x = parseISO(a), y = parseISO(b);
  const head = x.getFullYear() !== y.getFullYear() ? dayText(a) : x.getMonth() !== y.getMonth() ? `${DOW[x.getDay()]} ${x.getDate()} ${MON[x.getMonth()]}` : `${DOW[x.getDay()]} ${x.getDate()}`;
  return `${head} – ${dayText(b)}`;
}
const mins = t => (/^\d{1,2}:\d{2}$/.test(t || '') ? Number(t.slice(0, -3)) * 60 + Number(t.slice(-2)) : null);
// 07:30–17:00; 22:00–02:00 (finishing the next morning); from 07:30; '' with no times
export function timesText(start, end) {
  if (!start) return '';
  if (!end) return `from ${start}`;
  return `${start}–${end}${mins(end) <= mins(start) ? ' (finishing the next day)' : ''}`;
}
const dur = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5) + 1;

/* ---------------------------------- Copy dates & times ---------------------------------- */
// The title, then the shoot's days and times, then each edit day on a line of its own.
export function datesText(b) {
  const end = endOf(b), times = timesText(b.start, b.end) || 'all day';
  const lines = [String(b.title || '').trim(), `${rangeText(b.date, end)}, ${times}`];
  for (const d of editDaysOf(b).slice().sort((x, y) => x.date.localeCompare(y.date))) lines.push(`Edit day: ${dayText(d.date)}${d.start ? ', ' + timesText(d.start, d.end) : ''}`);
  return lines.filter(Boolean).join('\n');
}
export async function copyDates(b) {
  const text = datesText(b);
  try { if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard'); await navigator.clipboard.writeText(text); toast('Copied'); return text; } catch { /* below */ }
  // No clipboard here (an older browser, a page that is not secure, a refusal): the text, selected, to copy by hand.
  const area = h('textarea', { class: 'pd-copy', rows: Math.min(8, text.split('\n').length + 1), readOnly: true, 'aria-label': 'The dates and times', value: text });
  const sh = sheet('Dates & times', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Vdex could not put this on the clipboard here. It is selected: copy it (Ctrl+C, or Copy on a phone) and paste it into your message.'),
    area,
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => sh.close() }, 'Done'))));
  setTimeout(() => { area.focus(); area.select(); }, 60);
  return text;
}

/* ---------------------------------- Paste a date ---------------------------------- */
// How the text was read, in one line: "Tue 15 Dec 2026 · 09:00–17:00", "a 3-day shoot, Tue 15 – Thu 17 Dec 2026".
export function readsAs(r) {
  if (!r || !r.date) return r && r.start ? `No date found yet (times: ${timesText(r.start, r.end)})` : 'No date found yet';
  const when = r.endDate ? `a ${dur(r.date, r.endDate)}-day shoot, ${rangeText(r.date, r.endDate)}` : dayText(r.date);
  const t = r.allDay ? 'all day' : timesText(r.start, r.end);
  return when + (t ? ' · ' + t : '') + (r.rough ? ' (rough)' : '');
}
// Bookings on any of the days (a cancelled one is no clash), apart from the booking being edited.
function clashes(r, exclude) {
  if (!r || !r.date) return [];
  const a = r.date, z = r.endDate || r.date;
  return activeBookings().filter(b => b.id !== exclude && b.date && b.date <= z && endOf(b) >= a);
}

// The booking form's Paste date & time: the date and times into its boxes (as if typed), nothing else on it.
export function fillForm(form, exclude) {
  return openPasteDate({ exclude: exclude || null, fill: v => {
    for (const [k, val] of Object.entries(v)) { const el = form.querySelector(`[data-key="${k}"]`); if (el) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } }
    toast(!v.date ? 'Times filled in: check them, then Save' : 'start' in v ? 'Date and times filled in: check them, then Save' : 'Date filled in (the times stay as they were): check it, then Save');
  } });
}

/* ---------------------------------- a whole schedule ---------------------------------- */
const short = iso => { const d = parseISO(iso); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
// Tue 9 Dec; Mon 7 – Tue 8 Dec; Mon 30 Nov – Wed 2 Dec
const shortRange = (a, b) => { if (!b || b <= a) return short(a); const x = parseISO(a), y = parseISO(b); return `${x.getMonth() === y.getMonth() ? `${DOW[x.getDay()]} ${x.getDate()}` : short(a)} – ${short(b)}`; };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// a project code at the start of a title ("261022_CORP_…", "260220R01_WE Mktg_…")
const codeOf = s => { const m = /(?:^|[^0-9])(\d{6,}(?:r\d+)?)(?=[_\s-]|$)/i.exec(String(s || '')); return m ? m[1].toLowerCase() : ''; };
// A booking Vdex already has for a row: on one of its days, with the same title (or one plainly inside the other), or
// the same project code.
function already(row) {
  const t = norm(row.title), code = codeOf(row.title), a = row.date, z = row.endDate || row.date;
  if (!t) return null;
  return activeBookings().find(b => {
    if (!b.date || b.date > z || endOf(b) < a) return false;
    const bt = norm(b.title);
    return (code && codeOf(b.title) === code) || bt === t || (bt.length >= 8 && t.length >= 8 && (bt.includes(t) || t.includes(bt)));
  }) || null;
}
const tagText = tags => { const t = tags.map(x => x.toLowerCase()).join(', '); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
// What a row becomes: the booking's fields beyond a new booking's own (bookings.js blankBooking).
//   stage: [SHOOT] or [CREW CALL] Confirmed; [HOLD …] Enquiry (Vdex's first stage, the nearest to a pencilled hold);
//   otherwise a new booking's own. Type: a shoot's project code says corporate (CORP) or brand (Mktg), else a new
//   booking's own; a meeting or an event is Other. Each day's tags go into the notes ("Mon 7 Dec: Hold for setup").
export function rowBooking(row) {
  const tags = row.tags.join(' '), days = row.items || [row];
  const status = /shoot|crew\s*call/i.test(tags) ? 'Confirmed' : /\bhold\b|pencil|tentative/i.test(tags) ? 'Enquiry' : '';
  const type = row.kind === 'shoot' ? (/(?:^|[^a-z])corp(?:orate)?(?:[^a-z]|$)/i.test(row.title) ? 'corporate' : /(?:^|[^a-z])(?:mktg|marketing)(?:[^a-z]|$)/i.test(row.title) ? 'brand' : '') : 'other';
  const notes = [days.filter(d => d.tags.length).map(d => `${short(d.date)}: ${tagText(d.tags)}`).join('; '), row.updated ? 'Marked UPDATED in the schedule' : ''].filter(Boolean).join('\n');
  return { title: row.title || row.heading || 'Untitled', date: row.date, endDate: row.endDate || '', start: row.start || '', end: row.end || '', ...(status ? { status } : {}), ...(type ? { type } : {}), ...(notes ? { notes } : {}) };
}
// The bookings made, together, as "+ New" makes one (the same fields, the store's gate, the type's template), then
// Undo for exactly those. many: { blank(date): a new booking's fields, shown(date): the calendar at that date }
export function addBookings(vs, many) {
  const items = vs.map(v => { const it = { ...many.blank(v.date), ...v, id: uid() }; if (!it.endDate || it.endDate <= it.date) delete it.endDate; return it; });
  if (!items.length) return null;
  const stamp = Date.now();
  if (update(d => { for (const it of items) d.bookings.push({ ...it, updatedAt: stamp }); }) === false) return null;
  for (const it of items) { const t = templateById(it.type); if (t) applyTemplateExtras(it.id, t); }
  const ids = items.map(i => i.id), said = `${ids.length} booking${ids.length === 1 ? '' : 's'} added`;
  if (many.shown) many.shown(items.map(i => i.date).sort()[0]);
  toast(said);
  offerUndo(said, ids);
  return ids;
}
let bar = null, barTimer = 0;
const closeBar = () => { clearTimeout(barTimer); if (bar) bar.remove(); bar = null; };
function offerUndo(said, ids) {
  closeBar();
  const undo = h('button', { class: 'btn small pd-undo', type: 'button', onclick: () => { closeBar(); let n = 0; for (const id of ids) if (byId('bookings', id)) { remove('bookings', id); n++; } toast(`Undone: ${n} booking${n === 1 ? '' : 's'} removed`); } }, 'Undo');
  bar = h('div', { class: 'undo-bar pd-undo-bar', role: 'group', 'aria-label': said }, h('span', null, said), undo, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dismiss', onclick: closeBar }, icon('close')));
  document.body.append(bar);
  const timeUp = () => { if (bar && bar.contains(document.activeElement)) { barTimer = setTimeout(timeUp, 4000); return; } closeBar(); };
  barTimer = setTimeout(timeUp, 10000);
  announce(`${said}. Undo is offered for a few seconds.`);
}

// The checklist: one row per booking to add (a group of days, or one day of it when kept apart), under its heading.
function scheduleList(L, { onCount }) {
  const split = new Set(), ticked = new Map();
  const rowsOf = () => L.groups.flatMap(g => (g.items.length > 1 && split.has(g.key) ? g.items.map((it, i) => ({ ...it, items: [it], key: `${g.key}|${i}`, group: g, part: i })) : [{ ...g, group: g, part: -1 }]));
  const box = h('div', { class: 'pd-list stack' });
  let rows = [];
  const isOn = r => (ticked.has(r.key) ? ticked.get(r.key) : r.kind === 'shoot' && !r.have);
  const draw = () => {
    rows = rowsOf().map(r => ({ ...r, have: already(r) }));
    const heads = [];
    for (const r of rows) { const last = heads[heads.length - 1]; if (!last || last.name !== r.heading) heads.push({ name: r.heading, rows: [r] }); else last.rows.push(r); }
    box.replaceChildren(...heads.map((hd, i) => {
      const id = `pd-head-${seq}-${i}`;
      return h('div', { class: 'pd-group', role: 'group', 'aria-labelledby': id },
        h('p', { class: 'pd-head small', id }, hd.name || 'Dates'),
        ...hd.rows.map(r => {
          const cb = h('input', { type: 'checkbox', class: 'pd-cb', checked: isOn(r), onchange: () => { ticked.set(r.key, cb.checked); onCount(); } });
          const when = shortRange(r.date, r.endDate), times = r.start ? ' · ' + timesText(r.start, r.end) : '';
          const joint = r.group.items.length > 1 && (r.part <= 0);
          return h('div', { class: 'pd-row' + (r.have ? ' pd-have' : ''), 'data-kind': r.kind },
            h('label', { class: 'pd-check' }, cb, h('span', { class: 'pd-what' }, h('strong', { class: 'pd-when' }, when + times), ' · ', h('span', { class: 'pd-title' }, r.title || 'Untitled'))),
            (r.tags.length || r.have || joint) && h('div', { class: 'pd-meta' },
              ...r.tags.map(t => h('span', { class: 'pd-chip' }, t)),
              r.have && h('span', { class: 'pd-chip pd-in' }, 'Already in Vdex'),
              joint && h('label', { class: 'pd-split small' }, h('input', { type: 'checkbox', checked: split.has(r.group.key), onchange: e => {
                const on = isOn(r); const g = r.group;
                if (e.target.checked) { split.add(g.key); g.items.forEach((_, j) => ticked.set(`${g.key}|${j}`, on)); } else { split.delete(g.key); ticked.set(g.key, on); }
                draw(); onCount();
                const again = box.querySelector(`[data-split="${g.key}"]`); if (again) again.focus();
              }, 'data-split': r.group.key }), ' Keep as separate days')));
        }));
    }));
  };
  const set = fn => { for (const r of rows) ticked.set(r.key, fn(r)); draw(); onCount(); };
  draw();
  return {
    el: h('div', { class: 'stack pd-schedule' },
      h('div', { class: 'card-row wraps pd-bulk' },
        h('button', { class: 'btn ghost small pd-shoots', type: 'button', onclick: () => set(r => r.kind === 'shoot' && !r.have) }, 'Select all shoots'),
        h('button', { class: 'btn ghost small pd-all', type: 'button', onclick: () => set(() => true) }, 'Select all'),
        h('button', { class: 'btn ghost small pd-none', type: 'button', onclick: () => set(() => false) }, 'Select none')),
      box),
    count: () => rows.filter(isOn).length,
    total: () => rows.length,
    chosen: () => rows.filter(isOn).map(rowBooking),
  };
}

let seq = 0;
// opts: { text: what to start with (shared text), fill(values): the booking form's boxes (date, endDate, start, end),
//         exclude: the id of the booking being edited, onBooking(values): a new booking's form, prefilled,
//         many: { blank, shown } (see addBookings): with it, a paste with several dated lines is a checklist of bookings }
export function openPasteDate({ text = '', fill = null, exclude = null, onBooking = null, many = null } = {}) {
  const n = ++seq, forForm = !!fill;
  let dayFirst = deviceDayFirst(), swapped = false, r = null, list = null, listText = null;
  const listBox = h('div', { class: 'pd-listbox' });
  const area = h('textarea', { id: `pd-text-${n}`, class: 'pd-text', rows: 4, placeholder: 'Paste here, e.g. “Saturday 12th Dec, 2pm till 10pm”', value: text, autocomplete: 'off', spellcheck: 'false' });
  const reads = h('p', { class: 'pd-reads', role: 'status', 'aria-live': 'polite', id: `pd-reads-${n}` });
  const notes = h('div', { class: 'pd-notes stack' });
  const go = h('button', { class: 'btn primary pd-go', type: 'button', onclick: () => done() }, forForm ? 'Fill in the form' : 'Make a booking');
  const pasteBtn = navigator.clipboard && navigator.clipboard.readText && h('button', { class: 'btn ghost small pd-paste', type: 'button', onclick: () => readClip(true) }, h('span', { 'aria-hidden': 'true' }, icon('clipboard'), ' '), 'Paste');
  const count = () => {
    const k = list.count();
    reads.replaceChildren(h('span', { class: 'muted' }, 'Vdex reads this as a schedule: '), h('strong', null, `${list.total()} booking${list.total() === 1 ? '' : 's'}, ${k} ticked`));
    go.textContent = `Add ${k} booking${k === 1 ? '' : 's'}`; go.disabled = !k;
  };
  const update = () => {
    const order = swapped ? !dayFirst : dayFirst;
    // Several dated lines (a schedule), when this sheet can make bookings: the checklist.
    const L = many && !forForm ? parseWhenList(area.value, { dayFirst: order }) : null;
    if (L && new Set(L.items.map(i => i.line)).size >= 2) {
      const key = area.value + '|' + order;
      if (listText !== key) { listText = key; list = scheduleList(L, { onCount: () => count() }); listBox.replaceChildren(list.el); }
      r = null;
      const amb = L.items.find(i => i.ambiguous);
      notes.replaceChildren(...(amb ? [h('div', { class: 'warn small pd-ambiguous' }, icon('warn'), ` Some dates could be read either way round (${amb.ambiguous.question}) `, h('button', { class: 'btn ghost small pd-swap', type: 'button', onclick: swap }, 'Swap day and month'))] : []));
      count();
      return;
    }
    list = null; listText = null; listBox.replaceChildren();
    go.textContent = forForm ? 'Fill in the form' : 'Make a booking';
    r = parseWhen(area.value, { dayFirst: order });
    reads.replaceChildren(h('span', { class: 'muted' }, 'Vdex reads this as: '), h('strong', null, readsAs(r)));
    const hits = clashes(r, exclude);
    notes.replaceChildren(
      ...(r && r.ambiguous ? [h('div', { class: 'warn small pd-ambiguous' }, icon('warn'), ` ${r.ambiguous.question} `, h('button', { class: 'btn ghost small pd-swap', type: 'button', onclick: swap }, 'Swap day and month'))] : []),
      ...(r ? r.flags.map(f => h('div', { class: 'warn small pd-flag' }, icon('warn'), ' ' + f)) : []),
      ...(hits.length ? [h('div', { class: 'warn small pd-clash' }, icon('warn'), ` Already booked then: ${hits.slice(0, 3).map(b => `${b.title} (${rangeText(b.date, endOf(b))})`).join('; ')}${hits.length > 3 ? ` and ${hits.length - 3} more` : ''}`)] : []));
    go.disabled = forForm ? !(r && (r.date || r.start)) : !(r && r.date);
  };
  area.addEventListener('input', () => { swapped = false; update(); });
  // Swap day and month: the notes are drawn again, so the focus goes to the new Swap button rather than being lost.
  const swap = () => { swapped = !swapped; update(); const b = notes.querySelector('.pd-swap'); if (b) b.focus(); };
  // The clipboard, when the browser lets Vdex read it on this tap: into the box, if nothing has been typed there yet.
  const readClip = async asked => {
    try {
      const t = await navigator.clipboard.readText();
      if (t && t.trim() && (asked || !area.value.trim())) { area.value = t.trim(); swapped = false; update(); }
      else if (asked) toast('The clipboard is empty');
    } catch { if (asked) { toast('Vdex may not read the clipboard here: paste into the box instead'); area.focus(); } }
  };
  const done = () => {
    if (list) { if (go.disabled) return; const vs = list.chosen(); if (addBookings(vs, many)) sh.close(); return; }
    if (!r || go.disabled) return;
    const v = { date: r.date, endDate: r.endDate || '', start: r.allDay ? '' : r.start, end: r.allDay ? '' : r.end };
    sh.close();
    // The form: only what was read. A date with no times (nor "all day") leaves the times already in the form alone.
    if (forForm) { const t = r.start || r.allDay ? { start: v.start, end: v.end } : {}; fill(r.date ? { date: v.date, endDate: v.endDate, ...t } : t); return; }
    const title = titleLine(area.value), rest = title ? String(r.rest || '').replace(title, '').trim() : String(r.rest || '').trim();
    if (onBooking) onBooking({ ...v, ...(title ? { title } : {}), ...(rest ? { notes: rest } : {}) });
  };
  const sh = sheet(forForm ? 'Paste date & time' : 'Paste a date', h('div', { class: 'stack pd-sheet' },
    h('p', { class: 'small muted' }, forForm ? 'Paste the message or the date someone sent: Vdex fills in the date and times from it. Nothing else on the form changes.' : 'Paste the message or the date someone sent: Vdex picks out the day and the times, and starts a booking with them. The rest of the message goes into its notes.' + (many ? ' A whole schedule, one date a line, becomes a list of bookings to tick.' : '')),
    h('div', { class: 'field' }, h('div', { class: 'card-row wraps' }, h('label', { for: area.id }, 'The message or the date'), pasteBtn), area),
    reads, notes, listBox,
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => sh.close() }, 'Cancel'))), { dismissOnBackdrop: false });
  update();
  if (!text && pasteBtn) readClip(false);
  setTimeout(() => { if (!sh.el.contains(document.activeElement) || document.activeElement === sh.el) area.focus(); }, 60);
  return sh;
}
