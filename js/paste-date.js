// Dates and times as text, both ways (Vdex 1.7.8):
// - Paste a date: a message someone sent ("Are you free Saturday 12th Dec, 2pm till 10pm?") read into a booking's date
//   and times (js/when-parse.js). From Bookings → More (a new booking, the rest of the message in its notes), from the
//   booking form's "Paste date & time" (fills the date and time boxes only) and from text shared into Vdex
//   (js/share-in.js). The sheet says how it read the text as it changes, warns of a clash and of a day and month that
//   could be either way round (with a swap), and nothing is saved until the booking form is.
// - Copy dates & times: a booking's days and times as plain text to send to someone (a booking's More).
// Loaded on first use, never at start-up. Dates are written the same way for everyone (Wed 9 Dec 2026): a month in
// words cannot be read the wrong way round, whatever the reader's country.
import { h, sheet, toast, parseISO } from './util.js';
import { activeBookings, endOf, editDaysOf } from './store.js';
import { parseWhen, titleLine, deviceDayFirst } from './when-parse.js';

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
  for (const d of editDaysOf(b)) lines.push(`Edit day: ${dayText(d.date)}${d.start ? ', ' + timesText(d.start, d.end) : ''}`);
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
    toast(v.date ? 'Date and times filled in: check them, then Save' : 'Times filled in: check them, then Save');
  } });
}

let seq = 0;
// opts: { text: what to start with (shared text), fill(values): the booking form's boxes (date, endDate, start, end),
//         exclude: the id of the booking being edited, onBooking(values): a new booking's form, prefilled }
export function openPasteDate({ text = '', fill = null, exclude = null, onBooking = null } = {}) {
  const n = ++seq, forForm = !!fill;
  let dayFirst = deviceDayFirst(), swapped = false, r = null;
  const area = h('textarea', { id: `pd-text-${n}`, class: 'pd-text', rows: 4, placeholder: 'Paste here, e.g. “Saturday 12th Dec, 2pm till 10pm”', value: text, autocomplete: 'off', spellcheck: 'false' });
  const reads = h('p', { class: 'pd-reads', role: 'status', 'aria-live': 'polite', id: `pd-reads-${n}` });
  const notes = h('div', { class: 'pd-notes stack' });
  const go = h('button', { class: 'btn primary pd-go', type: 'button', onclick: () => done() }, forForm ? 'Fill in the form' : 'Make a booking');
  const pasteBtn = navigator.clipboard && navigator.clipboard.readText && h('button', { class: 'btn ghost small pd-paste', type: 'button', onclick: () => readClip(true) }, h('span', { 'aria-hidden': 'true' }, '📋 '), 'Paste');
  const update = () => {
    r = parseWhen(area.value, { dayFirst: swapped ? !dayFirst : dayFirst });
    reads.replaceChildren(h('span', { class: 'muted' }, 'Vdex reads this as: '), h('strong', null, readsAs(r)));
    const hits = clashes(r, exclude);
    notes.replaceChildren(
      ...(r && r.ambiguous ? [h('div', { class: 'warn small pd-ambiguous' }, `⚠ ${r.ambiguous.question} `, h('button', { class: 'btn ghost small pd-swap', type: 'button', onclick: () => { swapped = !swapped; update(); } }, 'Swap day and month'))] : []),
      ...(r ? r.flags.map(f => h('div', { class: 'warn small pd-flag' }, '⚠ ' + f)) : []),
      ...(hits.length ? [h('div', { class: 'warn small pd-clash' }, `⚠ Already booked then: ${hits.slice(0, 3).map(b => `${b.title} (${rangeText(b.date, endOf(b))})`).join('; ')}${hits.length > 3 ? ` and ${hits.length - 3} more` : ''}`)] : []));
    go.disabled = forForm ? !(r && (r.date || r.start)) : !(r && r.date);
  };
  area.addEventListener('input', () => { swapped = false; update(); });
  // The clipboard, when the browser lets Vdex read it on this tap: into the box, if nothing has been typed there yet.
  const readClip = async asked => {
    try {
      const t = await navigator.clipboard.readText();
      if (t && t.trim() && (asked || !area.value.trim())) { area.value = t.trim(); swapped = false; update(); }
      else if (asked) toast('The clipboard is empty');
    } catch { if (asked) { toast('Vdex may not read the clipboard here: paste into the box instead'); area.focus(); } }
  };
  const done = () => {
    if (!r || go.disabled) return;
    const v = { date: r.date, endDate: r.endDate || '', start: r.allDay ? '' : r.start, end: r.allDay ? '' : r.end };
    sh.close();
    if (forForm) { fill(r.date ? v : { start: v.start, end: v.end }); return; }
    const title = titleLine(area.value), rest = title ? String(r.rest || '').replace(title, '').trim() : String(r.rest || '').trim();
    if (onBooking) onBooking({ ...v, ...(title ? { title } : {}), ...(rest ? { notes: rest } : {}) });
  };
  const sh = sheet(forForm ? 'Paste date & time' : 'Paste a date', h('div', { class: 'stack pd-sheet' },
    h('p', { class: 'small muted' }, forForm ? 'Paste the message or the date someone sent: Vdex fills in the date and times from it. Nothing else on the form changes.' : 'Paste the message or the date someone sent: Vdex picks out the day and the times, and starts a booking with them. The rest of the message goes into its notes.'),
    h('div', { class: 'field' }, h('div', { class: 'card-row wraps' }, h('label', { for: area.id }, 'The message or the date'), pasteBtn), area),
    reads, notes,
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => sh.close() }, 'Cancel'))), { dismissOnBackdrop: false });
  update();
  if (!text && pasteBtn) readClip(false);
  setTimeout(() => { if (!sh.el.contains(document.activeElement) || document.activeElement === sh.el) area.focus(); }, 60);
  return sh;
}
