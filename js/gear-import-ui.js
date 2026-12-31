// Equipment → Import…: the kit list someone already keeps, brought into Vdex. Choose a CSV or Excel (.xlsx) file, or
// paste the list. Vdex shows what it takes each column for, and every one of them can be changed; under the columns
// it says what would be added, updated and skipped and which rows have a problem. Only the last button adds anything,
// and afterwards the import can be undone. It all happens on this device: js/table-read.js reads the file,
// js/gear-columns.js understands it, js/gear-import.js compares it with what is owned and adds it. Adding respects
// read-only mode and needs no licence. Whatever a file holds is only ever shown as text. Loaded on first use.
import { h, sheet, toast, announce, money, nodes, parseISO } from './util.js';
import { icon } from './icons.js';
import * as store from './store.js';
import * as native from './native.js';
import * as T from './table-read.js';
import * as G from './gear-columns.js';
import * as M from './gear-import.js';

// Wide on purpose: a CSV is "text/csv" on one computer and an Excel type on the next, and a phone's picker greys out
// what is not listed. An old .xls can be picked too, so that it is turned down in a sentence rather than not offered.
const ACCEPT = '.csv,.tsv,.tab,.txt,.xlsx,.xls,text/csv,text/comma-separated-values,application/csv,text/tab-separated-values,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SHOWN = { sample: 5, dups: 30, problems: 100, headings: 8 };
const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const letters = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const day = d => parseISO(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ------------------------------------ undo ------------------------------------ */
// The last import of this visit can be taken back: from the bar that follows it for a short while, and after that
// from the Import sheet, until Vdex is closed or reloaded (it is kept in memory only). undoGearImport() only undoes
// what nothing has touched since. The bar never leaves while the focus is inside it; when its time is up it says
// where Undo has gone, for people who see the page as well as for those who hear it.
const BAR_STAYS = 20000, BAR_LOOKS_AGAIN = 4000;
let last = null, bar = null, barTimer = 0;
const said = done => [done.added.length && `${done.added.length.toLocaleString()} added`, done.updated.length && `${done.updated.length.toLocaleString()} updated`, done.skipped && `${done.skipped.toLocaleString()} skipped`].filter(Boolean).join(', ') || 'Nothing changed';
function closeBar() {
  clearTimeout(barTimer); if (!bar) return;
  const held = bar.contains(document.activeElement); bar.remove(); bar = null;
  if (held) { const b = document.querySelector('[data-fk="gear-import"]') || document.querySelector('[data-fk="gear-more"]'); if (b) b.focus({ preventScroll: true }); } // the focus goes back to Import (in More), not nowhere
}
function undoLast() {
  if (!last) return false;
  const r = M.undoGearImport(last.done); if (!r) return false; // read-only: the gate has said why
  last = null; closeBar();
  const what = [r.removed && `${plural(r.removed, 'item')} removed`, r.restored && `${r.restored.toLocaleString()} put back as ${r.restored === 1 ? 'it was' : 'they were'}`].filter(Boolean).join(', ');
  const kept = r.kept ? `${plural(r.kept, 'item')} changed or used since ${r.kept === 1 ? 'stays' : 'stay'} as ${r.kept === 1 ? 'it is' : 'they are'}` : '';
  const text = what ? `Import undone: ${what}${kept ? '. ' + kept : ''}` : kept ? `Nothing was undone: ${kept}` : 'There was nothing left to undo';
  toast(text);
  return true;
}
// The bar is about the Vdex the import went into: another shown, it goes (the import can still be undone from Import…
// back there). spaceShown() and can() are newer than 1.6.0, so each is asked behind a test of its own.
const shownSp = () => (store.spaceShown ? store.spaceShown() : null) || null;
store.subscribe(reason => { if (reason === 'space') closeBar(); });
const here = () => !!last && (last.done.sp || null) === shownSp();
// A team keeps its records on its server, within its storage there (js/gear-import.js roomFor): when that is full,
// these words say so, not the words about the space on this device.
const teamFull = () => (shownSp() && store.can && !store.can('room') ? `Your team’s storage is full, so nothing can be imported until room is made${store.can('admin') ? '' : ': ask your admin'}.` : '');
function timeUp() {
  if (!bar) return;
  if (bar.contains(document.activeElement)) { barTimer = setTimeout(timeUp, BAR_LOOKS_AGAIN); return; } // someone is on Undo: it is not taken from under them
  closeBar();
  if (last) toast('Undo is still under Import… until Vdex is closed');
}
// Offers Undo for an import that has just been carried out, from this sheet or from a shared link.
//   done  what applyGearImport() returned
//   name  where the list came from, for the line under Import ("list.csv", "a shared link")
// → the Undo button, for the caller to put the focus on, or null when the import changed nothing (no bar is shown).
export function offerUndo(done, name) {
  closeBar();
  last = done.added.length + done.updated.length + (done.kitsAdded || []).length + (done.kitsBefore || []).length ? { done, name: String(name || 'a list') } : null;
  if (!last) return null;
  const undo = h('button', { class: 'btn small', type: 'button', onclick: undoLast }, 'Undo');
  bar = h('div', { class: 'undo-bar', role: 'group', 'aria-label': 'Import finished' }, h('span', null, said(done)), undo, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dismiss', onclick: closeBar }, icon('close')));
  document.body.append(bar);
  barTimer = setTimeout(timeUp, BAR_STAYS);
  announce(`${said(done)}. Undo is offered for a short while, and under Import… until Vdex is closed.`);
  return undo;
}

/* ------------------------------------ the sheet ------------------------------------ */
// file: a list that is already in hand (one another app handed to Vdex, js/share-in.js); it is read straight away.
export async function openGearImport({ file = null } = {}) {
  await store.licenceKnown(); // whether changes are allowed is known before Add is offered
  const full0 = teamFull(); if (full0) { toast(full0); return; } // (a list handed over by another app, js/share-in.js, comes here too)
  const body = h('div', { class: 'stack gi' });
  let open = true, reading = 0; // reading: which read is the one being waited for (a later choice overtakes an earlier one)
  // A tap beside the sheet does not close it, as with every form: the columns set and the list pasted are work to lose.
  const sh = sheet('Import equipment', body, { dismissOnBackdrop: false, onClose: () => { open = false; } });
  const sym = store.db.profile.currency || '$';
  let table = null, sheetAt = 0, header = 'auto', L = null, targets = [], live = [], built = null, plan = null, all = 'skip';
  let lone = 'auto'; // rows with only a word for a kind of kit in the name column: 'auto', or the person's answer, 'headings' or 'items'
  const chosen = new Map(); // row of the file → what to do with it, where the person chose for one item
  let pasted = ''; // what is in the paste box, kept while the sheet is open
  const show = (...kids) => body.replaceChildren(...nodes(kids));

  /* ------------------------------ step 1: the list ------------------------------ */
  function choose({ focus = true, given = null } = {}) {
    const warn = h('p', { class: 'warn small gi-warn', role: 'alert', hidden: true }), busy = h('p', { class: 'small muted gi-busy', role: 'status' });
    const say = text => { busy.textContent = ''; warn.textContent = text; warn.hidden = false; warn.scrollIntoView({ block: 'nearest' }); };
    // A read that nobody waits for any more (the sheet was closed, another list was chosen meanwhile) is told to
    // stop, and whatever it still brings back is dropped.
    const load = async read => {
      const mine = ++reading, abandoned = () => !open || mine !== reading;
      warn.hidden = true; busy.textContent = 'Reading…';
      let got; try { got = await read({ abandoned }); } catch (e) { return abandoned() ? undefined : say(e && e.code ? e.message : 'That could not be read: ' + ((e && e.message) || e)); }
      if (abandoned()) return;
      table = got; sheetAt = Math.max(0, table.sheets.findIndex(s => !s.hidden)); header = 'auto'; chosen.clear(); all = 'skip';
      analyse(); preview('step');
    };
    const fileIn = h('input', { type: 'file', class: 'gi-file', hidden: true, tabIndex: -1, accept: ACCEPT, onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) load(opt => T.readTableFile(f, opt)); } });
    // The iPhone app opens the Files app; everywhere else the browser's own file chooser.
    const pick = async () => {
      if (!native.isApp) return fileIn.click();
      let f = null; try { f = await native.files.open(['csv', 'xlsx', 'tsv', 'txt', 'xls']); } catch (e) { return say('Could not open the file: ' + (e.message || e)); }
      if (f) load(opt => T.readTableFile(f, opt));
    };
    const area = h('textarea', { id: 'gi-paste', rows: 5, spellcheck: false, autocapitalize: 'off', placeholder: 'Sony FX6\n2x Aputure 600d\nSennheiser MKH 416 (S/N 4512345)', value: pasted, oninput: e => { pasted = e.target.value; } });
    show(
      h('p', { class: 'small' }, 'Bring in the kit list you already keep, so you do not have to type it again. Vdex shows you what it makes of the list, and you can correct it, before anything is added.'),
      h('button', { class: 'btn primary gi-choose', type: 'button', onclick: pick }, icon('file'), ' Choose a file'), fileIn, warn, busy,
      h('p', { class: 'small muted' }, 'A CSV or Excel (.xlsx) file: your own spreadsheet, an export from another kit app, a rental house’s list, an insurer’s equipment schedule, or Vdex’s own asset register. From Numbers or Google Sheets, export or download it as CSV or Excel first.'),
      h('label', { class: 'gi-or', for: 'gi-paste' }, 'Or paste the list here'),
      area,
      h('p', { class: 'small muted' }, 'Rows copied out of a spreadsheet, or one item on each line.'),
      h('button', { class: 'btn ghost gi-use', type: 'button', onclick: () => load(opt => T.readTableText(area.value, opt)) }, 'Use the pasted list'),
      here() && h('div', { class: 'note small gi-last' }, `The last import (${said(last.done)}, from ${last.name}) can still be undone. `, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { if (undoLast()) choose(); } }, 'Undo that import')),
      h('p', { class: 'small muted' }, 'Nothing is sent anywhere: the list is read on this device.'));
    if (focus) setTimeout(() => { const b = body.querySelector('.gi-choose'); if (b && open) b.focus({ preventScroll: true }); }, 60);
    if (given) load(opt => T.readTableFile(given, opt));
  }

  /* --------------------------- step 2: columns and results --------------------------- */
  function analyse() {
    L = G.layout(table.sheets[sheetAt].rows, header); targets = G.guessColumns(L); lone = 'auto';
    live = Array.from({ length: L.width }, (_, i) => i).filter(i => L.body.some(r => (r.cells[i] ?? '') !== '')); // columns with nothing in them are not shown
  }
  function replan() {
    built = G.buildItems(L, targets, { own: [...new Set(store.db.gear.map(g => (g.category || '').trim()).filter(Boolean))], lone });
    plan = M.planGearImport(built.items, { matchNames: true });
    plan.rows.forEach((r, i) => { if (r.match) r.action = chosen.get(built.at[i]) || all; });
  }
  const heading = i => (L.head && L.head[i] ? short(L.head[i], 60) : `Column ${letters(i)}`);
  const examples = i => { const seen = []; for (const r of L.body) { const v = r.cells[i]; if (v && !seen.includes(v)) { seen.push(v); if (seen.length === 3) break; } } return seen.map(v => short(v.replace(/\s+/g, ' '), 28)).join(' · '); };
  const line = x => [
    h('div', null, h('strong', null, x.name), x.qty > 1 && ` × ${x.qty}`),
    h('div', { class: 'muted small' }, [x.category, x.serial && 'S/N ' + x.serial, x.value != null && x.value !== '' && money(x.value, sym) + (x.qty > 1 ? ' each' : ''), x.location && 'in ' + x.location, x.purchased && 'bought ' + day(x.purchased), x.warranty && 'warranty until ' + day(x.warranty), x.serviceEvery && `service every ${x.serviceEvery} months`, x.lastService && 'last service ' + day(x.lastService), x.firmware && 'firmware ' + x.firmware].filter(Boolean).join(' · ') || 'No other details'),
    x.notes && h('div', { class: 'muted small prewrap' }, short(x.notes, 160))];

  function preview(focus) {
    const from = table.sheets[sheetAt], word = L.list ? 'line' : 'row', Word = L.list ? 'Line' : 'Row';
    const results = h('div', { class: 'stack gi-results' }), sum = h('p', { class: 'add-sum gi-sum', role: 'status' }), full = h('p', { class: 'warn small', role: 'alert', hidden: true });
    const go = h('button', { class: 'btn primary gi-go', type: 'button', onclick: () => add() });

    const tally = () => {
      const c = M.planCounts(plan);
      sum.textContent = [`Adds ${c.add.toLocaleString()}`, c.update && `updates ${c.update.toLocaleString()}`, c.skip && `skips ${c.skip.toLocaleString()}`].filter(Boolean).join(', ') + '.';
      go.textContent = c.add && c.update ? `Add ${c.add.toLocaleString()} and update ${c.update.toLocaleString()}` : c.update ? `Update ${plural(c.update, 'item')}` : `Add ${plural(c.add, 'item')} to my Equipment`;
      go.disabled = !(c.add + c.update);
    };
    const WHY = { serial: r => `Same serial number as your “${r.match.name}”`, name: r => `Same name as your “${r.match.name}”, and neither has a serial number`, ref: r => `The same item as your “${r.match.name}”` };
    const paint = () => {
      replan(); full.hidden = true;
      const n = built.items.length, dup = plan.rows.map((r, i) => ({ r, i })).filter(x => x.r.match), probs = built.problems, lf = built.left;
      const picks = [];
      const pick = ({ r, i }) => { const s = h('select', { 'aria-label': `What to do with ${r.item.name}`, onchange: e => { r.action = e.target.value; chosen.set(built.at[i], r.action); tally(); } }, M.ACTIONS.map(([v, label]) => h('option', { value: v, selected: v === r.action }, label))); picks.push([r, s]); return s; };
      const everyone = h('select', { class: 'gi-all', 'aria-label': dup.length > 1 ? 'What to do with every item you already have' : dup.length ? `What to do with ${dup[0].r.item.name}` : '', onchange: e => { all = e.target.value; chosen.clear(); dup.forEach(x => { x.r.action = all; }); picks.forEach(([, s]) => { s.value = all; }); tally(); } }, M.ACTIONS.map(([v, label]) => h('option', { value: v, selected: v === all }, label)));
      // The headings are named, with the row each is on, so a line wrongly taken for one can be seen (“Tripod” may be a tripod).
      const named = built.passed.slice(0, SHOWN.headings).map(x => `${word} ${x.n} “${short(x.text, 30)}”`).join(', ') + (built.passed.length > SHOWN.headings ? ` and ${(built.passed.length - SHOWN.headings).toLocaleString()} more` : '');
      const passed = [lf.totals && plural(lf.totals, `total ${word}`), lf.headings + lf.sections && plural(lf.headings + lf.sections, 'heading') + (named ? ` (${named})` : ''), lf.blank && plural(lf.blank, `${word} with nothing Vdex keeps`, `${word}s with nothing Vdex keeps`)].filter(Boolean);
      // A row with nothing but a word such as “Tripod” in the name column can be a heading over the rows under it or an
      // item of its own. Vdex says which it took them for, and the person can say otherwise for all of them.
      const ln = built.lone, loneNow = !ln.rows ? '' : ln.headings === ln.rows ? 'headings' : ln.headings ? 'auto' : 'items';
      const loneLabel = ln.rows ? `${plural(ln.rows, word)} with only a name, such as “${ln.example}”` : '';
      const loneSel = ln.rows > 0 && h('select', { 'aria-label': loneLabel, onchange: e => { lone = e.target.value; paint(); const again = results.querySelector('.gi-lone select'); if (again) again.focus({ preventScroll: true }); } },
        [loneNow === 'auto' && ['auto', 'Headings only where written as one'], ['headings', 'Group headings, not items'], ['items', 'Items of their own']].filter(Boolean).map(([v, label]) => h('option', { value: v, selected: v === loneNow }, label)));
      results.replaceChildren(...nodes(
        n ? h('section', { class: 'add-group gi-sample', 'aria-label': 'The first items' }, h('h4', null, n > SHOWN.sample ? `The first ${SHOWN.sample} of the ${n.toLocaleString()} items found` : n === 1 ? 'The item found' : `The ${n} items found`),
          h('ul', { class: 'add-list add-items' }, built.items.slice(0, SHOWN.sample).map(x => h('li', null, ...line(x)))))
          : h('p', { class: 'warn small gi-none' }, `No items come out of these columns. One of them has to be the Name, or a Make and a Model.`),
        n > 0 && built.currency && built.currency !== sym && h('p', { class: 'note small gi-money' }, `The values in this list are in ${built.currency}. Vdex keeps the numbers as they are and shows them with your own currency sign (${sym}): nothing is converted.`),
        (built.categories.length > 0 || built.kept.length > 0) && h('p', { class: 'small gi-cats' }, h('b', null, 'Categories: '),
          [built.categories.length > 0 && built.categories.slice(0, 12).map(c => `“${short(c.from, 30)}” becomes ${c.to}`).join(', ') + (built.categories.length > 12 ? ` and ${built.categories.length - 12} more` : '') + '.',
            built.kept.length > 0 && `Kept as typed: ${built.kept.slice(0, 12).map(c => short(c, 30)).join(', ')}${built.kept.length > 12 ? ` and ${built.kept.length - 12} more` : ''}.`].filter(Boolean).join(' ')),
        dup.length > 0 && h('section', { class: 'add-group gi-dups', 'aria-label': 'Items you already have' }, h('h4', null, `Already in your Equipment (${dup.length.toLocaleString()})`),
          h('label', { class: 'add-all small' }, dup.length > 1 ? 'All of these: ' : 'What to do with it: ', everyone),
          h('ul', { class: 'add-list add-items' }, dup.slice(0, SHOWN.dups).map(x => h('li', { class: 'add-dup' }, ...line(x.r.item), h('div', { class: 'small add-why' }, WHY[x.r.why](x.r)), dup.length > 1 && pick(x)))),
          dup.length > SHOWN.dups && h('p', { class: 'small muted' }, `And ${(dup.length - SHOWN.dups).toLocaleString()} more, which follow “All of these”.`)),
        probs.length > 0 && h('details', { class: 'gi-problems', open: probs.length <= 6 }, h('summary', null, `${plural(probs.length, word)} to look at`),
          h('ul', { class: 'small' }, probs.slice(0, SHOWN.problems).map(p => h('li', null, h('b', null, `${Word} ${p.n}: `), p.text))),
          probs.length > SHOWN.problems && h('p', { class: 'small muted' }, `And ${(probs.length - SHOWN.problems).toLocaleString()} more.`)),
        loneSel && h('label', { class: 'add-all small gi-lone' }, `${loneLabel}: `, loneSel),
        passed.length > 0 && h('p', { class: 'small muted gi-passed' }, `Not items, so passed over: ${passed.join(', ')}.`)));
      tally();
    };

    // One column for each thing, except notes: giving a column what another one had takes it from the other.
    const setCol = (i, v) => {
      targets[i] = v;
      if (v && v !== 'notes') targets.forEach((t, j) => { if (j !== i && t === v) { targets[j] = ''; const other = body.querySelector(`#gi-col-${j}`); if (other) { other.value = ''; other.closest('.gi-col').classList.add('skipped'); } announce(`“${heading(j)}” is now skipped: only one column can be that.`); } });
      body.querySelector(`#gi-col-${i}`).closest('.gi-col').classList.toggle('skipped', !v);
      paint();
    };
    const hidden = L.width - live.length;
    show(
      h('h3', { class: 'gi-step', tabIndex: -1, 'data-focus': 'step' }, 'Check the columns'),
      h('p', { class: 'small muted gi-source' }, `${short(table.name, 60)}: ${plural(L.body.length, word)}${L.header && !L.list ? ' under the headings' : ''}.`),
      from.truncated && h('p', { class: 'warn small' }, `This list is longer than Vdex reads in one go: only its first ${T.LIMITS.rows.toLocaleString()} rows are here. Import the rest from a second file.`),
      !store.canChangeQuietly() && h('p', { class: 'note small gi-readonly' }, 'Vdex is read-only at the moment, so the list can be checked here but not added.'),
      table.sheets.length > 1 && h('label', { class: 'gi-pick small' }, 'Sheet: ', h('select', { 'data-focus': 'sheet', onchange: e => { sheetAt = Number(e.target.value); header = 'auto'; chosen.clear(); analyse(); preview('sheet'); } }, table.sheets.map((s, i) => h('option', { value: i, selected: i === sheetAt }, `${short(s.name, 40)} (${plural(s.rows.length, 'row')})`)))),
      !L.list && h('label', { class: 'check gi-header' }, h('input', { type: 'checkbox', checked: L.header, 'data-focus': 'header', onchange: e => { header = e.target.checked ? (G.findHeader(from.rows) >= 0 ? 'auto' : true) : false; analyse(); preview('header'); } }), h('span', null, 'The first row holds the headings')),
      h('p', { class: 'small' }, 'This is what Vdex takes each column for. Change any it has wrong, or set it to Skip.'),
      h('div', { class: 'gi-cols' }, live.map(i => h('div', { class: 'gi-col' + (targets[i] ? '' : ' skipped') },
        h('div', { class: 'gi-head' }, heading(i)), h('div', { class: 'gi-eg muted small' }, examples(i)),
        h('select', { id: `gi-col-${i}`, 'aria-label': `What the column “${heading(i)}” is`, onchange: e => setCol(i, e.target.value) }, G.TARGETS.map(([v, label]) => h('option', { value: v, selected: v === targets[i] }, label)))))),
      hidden > 0 && h('p', { class: 'small muted' }, `${plural(hidden, 'empty column')} ${hidden === 1 ? 'is' : 'are'} not shown.`),
      results, sum, full,
      h('div', { class: 'actions add-actions' }, go,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => choose() }, 'Choose another list'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => sh.close() }, 'Cancel')));
    paint();
    const el = body.querySelector(`[data-focus="${focus}"]`); if (el) el.focus({ preventScroll: focus !== 'step' });
    if (focus === 'step') sh.el.querySelector('.sheet-body').scrollTop = 0;

    // The last step, and the only one that changes anything. While Vdex is read-only the usual sheet explains and this one stays.
    async function add() {
      if (!store.canChange()) return;
      // Room for the database as it would be saved (js/gear-import.js roomFor): a list that would not fit is turned
      // down here, before anything is added, rather than added and then not saved.
      if (!M.roomForGear(plan)) { full.textContent = shownSp() ? `Your team’s storage is full, so nothing was added.${store.can && store.can('admin') ? ' Make room in it first, then import the list again.' : ' Ask your admin to make room.'}` : 'This list is bigger than the space Vdex has on this device, so nothing was added. Import it in parts, or leave out a column such as Notes.'; full.hidden = false; full.scrollIntoView({ block: 'nearest' }); return; }
      go.disabled = true;
      const page = await import('./pages/gear.js'); // loaded already: Import is on that page
      const done = M.applyGearImport(plan);
      if (!done) { go.disabled = false; return; }
      sh.close();
      await page.showItems([...done.added, ...done.updated].slice(0, 40), { drawn: true }); // in the same breath as the change: the page is drawn once
      const undo = offerUndo(done, short(table.name, 40));
      if (undo) undo.focus({ preventScroll: true }); else toast(said(done));
    }
  }
  choose({ given: file });
}
