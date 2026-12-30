// Timecode notes: sync the phone to the camera's timecode, then every note is stamped with the running TC.
import { icon } from '../icons.js';
import { h, uid, sheet, toast, empty, fmtShort, todayISO, announce, nodes } from '../util.js';
import * as U from '../util.js';
import { db, byId, upsert, remove, update, subscribe, mergeLog } from '../store.js';
import * as store from '../store.js';
import * as link from '../link.js';
import { qrSvg, scanner } from '../qr.js';
import { openForm } from '../form.js';
import { RATES, rate, framesToTc, tcToFrames, tcAt, framesAt, durationText } from '../timecode.js';
import { haptic } from '../a11y.js';
import { textToLines, buildScript, SAMPLE_SCRIPT } from '../docx.js';
import { readScriptFile, SCRIPT_ACCEPT } from '../script-files.js';
import { MARKER_FILES, markerFileName } from '../marker-files.js';
import { CLOUD_APPS } from '../cloud-config.js';
import * as native from '../native.js';
import { csvText } from '../backup.js';
// More (util.js 1.7.1); a phone still on an older util.js gets the tools as a row of buttons.
const moreOr = (items, opts) => (U.moreButton ? U.moreButton(items, opts) : h('div', { class: 'subactions' }, items.filter(Boolean).map(it => h('button', { class: 'btn ghost small', type: 'button', onclick: it.onclick }, `${it.ico} ${it.label}`))));
const holdDel = (el, ...a) => (U.holdDelete ? U.holdDelete(el, ...a) : el);

// pending = frames captured when the user started typing the next note; target = the script line/selection about to be marked
// draft = what is typed in New note and not added yet, kept here so that it outlives a redraw of the page, together
// with its stamp (pending) and the log it was typed in (draftFor): another log starts with an empty box and no stamp.
// quiet: a change the page already shows is being saved (a note's text edited in place), so it is not drawn again.
const S = { id: null, pending: null, draft: '', draftFor: null, quiet: false, view: 'notes', target: null, shared: null, redraw: () => {}, cleanupScript: null };
const WIDE = matchMedia('(min-width: 1000px)'); // laptop: script and notes side by side
try { S.id = localStorage.getItem('logi-tclog') || null; } catch { /* ignore */ }
// The open log, remembered for the next start: the person's own only. A team's is kept in S.id alone, never its id in
// plain storage (docs/organisations-design.md §5.4), and the person's own stays the one remembered.
const keepLog = id => { if (store.spaceShown && store.spaceShown()) return; try { if (id) localStorage.setItem('logi-tclog', id); else localStorage.removeItem('logi-tclog'); } catch { /* ignore */ } };
// js/link.js is loaded in this page only through this module (js/prompter.js imports it too, and this module with it):
// the flag tells js/org/shell.js, without fetching link.js, that there may be a link to end before a switch.
window.vdexLinkLoaded = true;
// Another Vdex shown (the person's own, or a team): its logs are other ones, and a timecode link ends (the other
// device still shows the Vdex it showed). The shell ends it before the switch; this is for a switch it did not make.
subscribe(r => { if (r !== 'space') return; if (link.link.status !== 'idle') link.unlink(true); Object.assign(S, { id: null, pending: null, draft: '', draftFor: null, view: 'notes', target: null, shared: null, peerLog: null }); });
// The link says which Vdex each message is about, and refuses one about another (js/link.js).
link.spaceFrom(() => (store.spaceShown ? store.spaceShown() : null) || 'personal');
let toldOther = false;
link.onChange(l => { const other = l.error === link.OTHER || l.error === link.OLDER; if (other && !toldOther) toast(l.error); toldOther = other; });

const current = () => (S.id && byId('logs', S.id)) || null;
const MODES = [['free', 'Free run (camera clock always counts)'], ['record', 'Record run (counts only while recording)']];
const settings = log => ({ r: rate(log.rate), sync: log.sync || null, record: log.mode === 'record' });
export const nowTc = log => { const { r, sync } = settings(log); return sync ? tcAt(sync, r, link.nowOn(sync.dev)) : null; };
export const nowFrames = log => { const { r, sync } = settings(log); return sync ? framesAt(sync, r, link.nowOn(sync.dev)) : null; };
export const fmt = (frames, log) => framesToTc(frames, rate(log.rate));
// The teleprompter (js/prompter.js) is fetched the first time it is wanted, then drawn straight away on every redraw.
let PR = null;
const prompter = () => (PR ? Promise.resolve(PR) : import('../prompter.js').then(m => (PR = m)));
const VIEWS = ['notes', 'script', 'prompter'];
// Whether to offer Google's file picker (js/gdocs-pick.js, which says the same, loaded only when used).
const googleDocsReady = () => !!(CLOUD_APPS.google && CLOUD_APPS.googlePickerKey) && !window.vdexDesktop && !native.isApp;

function newLog() {
  openForm({
    title: 'New timecode log',
    values: { title: '', rate: '23.976', mode: 'free', bookingId: '' },
    fields: [
      { key: 'title', label: 'Title', required: true, placeholder: 'e.g. Harbour Brewing — Day 1, A cam' },
      { key: 'rate', label: 'Camera frame rate', type: 'select', options: RATES.map(r => [r.id, r.label]), hint: 'Match the camera’s timecode setting, not the sensor rate. Most cameras are 23.976 or 25.' },
      { key: 'mode', label: 'Timecode mode', type: 'select', options: MODES, hint: 'Record run: you tap Roll and Cut with the camera, and each take is logged.' },
      { key: 'camera', label: 'Camera / card', placeholder: 'A cam, card 1' },
      ...(db.bookings.length ? [{ key: 'bookingId', label: 'Booking', type: 'select', options: [['', 'None'], ...[...db.bookings].sort((a, b) => b.date.localeCompare(a.date)).map(b => [b.id, `${fmtShort(b.date)} — ${b.title}`])] }] : []),
    ],
    onSave: v => {
      const log = { ...v, id: uid(), created: todayISO(), notes: [], sync: null, take: 0, autoTakes: true };
      if (!log.bookingId) delete log.bookingId;
      S.id = log.id; keepLog(log.id);
      upsert('logs', log);
    },
  });
}

// A timecode as it reads at one rate, at another: hours, minutes and seconds as they are, the frame number scaled to
// the new rate's frames a second; a number that drop-frame skips becomes the first one after it.
export function carryTc(frames, old, nu) {
  const [hh, mm, ss, ff] = framesToTc(frames, old).split(/[:;]/).map(Number);
  const at = n => tcToFrames(`${hh}:${mm}:${ss}:${n}`, nu);
  return at(Math.min(nu.nominal - 1, Math.round((ff * nu.nominal) / old.nominal))) ?? at(nu.nominal / 15) ?? frames;
}

function editLog(log) {
  openForm({
    title: 'Log settings',
    values: { ...log, mode: log.mode || 'free', autoTakes: log.autoTakes === false ? 'no' : 'yes' },
    fields: [
      { key: 'title', label: 'Title', required: true },
      { key: 'rate', label: 'Camera frame rate', type: 'select', options: RATES.map(r => [r.id, r.label]), hint: 'Changing this after syncing keeps the sync moment but re-counts the frames.' },
      { key: 'mode', label: 'Timecode mode', type: 'select', options: MODES, hint: 'Switching to record run holds the clock at its current value until you tap Roll.' },
      { key: 'autoTakes', label: 'Log each take as a note (record run)', type: 'select', options: [['yes', 'Yes'], ['no', 'No']] },
      { key: 'camera', label: 'Camera / card' },
      ...(db.bookings.length ? [{ key: 'bookingId', label: 'Booking', type: 'select', options: [['', 'None'], ...[...db.bookings].sort((a, b) => b.date.localeCompare(a.date)).map(b => [b.id, `${fmtShort(b.date)} — ${b.title}`])] }] : []),
    ],
    onSave: v => {
      if (v.rate !== log.rate) {
        // The sync keeps its moment and the timecode shown then, in the new rate (carryTc). Each note keeps the moment it
        // was taken: as long after the sync point as before, counted in the new rate's frames. Without a sync a note
        // keeps the timecode it shows.
        const old = rate(log.rate), nu = rate(v.rate), now = Date.now(), fps = r => r.nominal * r.scale;
        if (log.sync) v.sync = { ...log.sync, frames: carryTc(log.sync.frames, old, nu) };
        v.notes = log.notes.map(n => (n.frames == null ? n : { ...n, frames: log.sync ? v.sync.frames + Math.round(((n.frames - log.sync.frames) / fps(old)) * fps(nu)) : carryTc(n.frames, old, nu), upd: now }));
      }
      v.autoTakes = v.autoTakes !== 'no';
      if (v.mode !== (log.mode || 'free') && v.sync) { // carry the value shown right now into the new mode
        const now = Date.now();
        v.sync = { ...v.sync, frames: framesAt(v.sync, rate(v.rate), link.nowOn(v.sync.dev)), ms: now, dev: link.me.id, rolling: v.mode === 'free' };
      }
      if (!v.bookingId) delete v.bookingId;
      upsert('logs', v);
    },
    onDelete: () => { remove('logs', log.id); S.id = null; },
  });
}

/* --------------------------------- sync --------------------------------- */
function openSync(log) {
  const r = rate(log.rate);
  const { record } = settings(log);
  const rollingBox = h('input', { type: 'checkbox', checked: !!(log.sync && log.sync.rolling !== false) });
  const body = h('div', { class: 'stack' });
  let stream = null, raf = null, ocr = null, busy = false, closeSheet = () => {};
  const live = h('div', { class: 'tc-live muted' });
  let gone = false; // the sheet was closed
  const tick = () => { const t = nowTc(byId('logs', log.id) || log); live.textContent = t ? `Running: ${t}` : 'Not synced yet'; }; // the log as it is now: Clear sync below changes it
  tick(); const iv = setInterval(tick, 100);

  // Manual: type what the camera shows, tap Sync at the moment it shows it.
  const manual = h('input', { type: 'text', inputMode: 'numeric', placeholder: `HH:MM:SS${r.df ? ';' : ':'}FF`, 'aria-label': 'Timecode shown on the camera', autocomplete: 'off', class: 'tc-input' });
  manual.addEventListener('input', () => { // auto-insert separators as digits are typed
    const d = manual.value.replace(/\D/g, '').slice(0, 8);
    manual.value = d.replace(/(\d{2})(?=\d)/g, '$1:');
  });
  const applySync = (frames, ms, how) => {
    const rolling = record ? rollingBox.checked : true;
    // A take the prompter rolled before the log was synced is timed by the clock on the wall (startTake(): open,
    // openAt). In record run the log's own clock times its takes from the sync on: synced with the camera stopped, that
    // take ends here, with its length; synced while it records, it is the take that is rolling, and the clock carries it
    // on (its Cut gives it its length), as on a log that was already rolling.
    const wall = l => !!(l && l.open) && !runsClock(l);
    if (record && !rolling && wall(byId('logs', log.id))) endTake(log.id);
    const cur = byId('logs', log.id) || log, held = record && wall(cur);
    // Record run, synced while the camera is recording: that is a take the log has not seen start, so it starts here,
    // as Roll would have started it (a log that was already rolling goes on with its take).
    const starts = record && rolling && !held && !(cur.sync && cur.sync.rolling !== false), take = (cur.take || 0) + (starts ? 1 : 0);
    const takeNote = starts && cur.autoTakes !== false ? [{ id: uid(), frames, text: `▶ Take ${take}`, at: new Date().toISOString(), kind: 'roll', take }] : [];
    const { open, openAt, ...clocked } = cur; // (record run: from here on the clock, not the wall, times the log's takes)
    upsert('logs', { ...(record ? clocked : cur), sync: { frames, ms, how, rolling, dev: link.me.id, at: new Date().toISOString() }, rate: log.rate, take, notes: [...(cur.notes || []), ...takeNote] });
    haptic(30); toast('Synced to ' + framesToTc(frames, r)); announce('Timecode synced'); closeSheet();
  };
  const syncNow = () => {
    const ms = Date.now();
    const f = tcToFrames(manual.value, r);
    // Skipped in drop-frame: a whole timecode that the same rate without drop-frame would take. Anything else is not a timecode yet.
    if (f == null) return toast(r.df && tcToFrames(manual.value, { ...r, df: false }) != null ? 'That frame number is skipped in drop-frame. Check the camera.' : 'Enter the timecode as hours, minutes, seconds, frames.');
    applySync(f, ms, 'typed');
  };

  // Camera scan: OCR the timecode overlay on the camera's screen.
  const video = h('video', { autoplay: true, playsInline: true, muted: true, class: 'cam' });
  const canvas = document.createElement('canvas');
  const result = h('div', { class: 'tc-scan-result muted' }, 'Fill the box with the camera’s timecode display, then tap Scan.');
  const scanBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => scan() }, 'Scan');
  const startCam = async () => {
    try {
      camBtn.disabled = true; // one camera: a second tap while the browser is still asking starts none
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false });
      if (gone) { s.getTracks().forEach(t => t.stop()); return; } // allowed after the sheet was closed: switched off again
      stream = s; video.srcObject = stream; camBtn.hidden = true; scanBtn.disabled = false;
      const track = stream.getVideoTracks()[0];
      try { const c = track.getCapabilities?.(); if (c?.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* fine */ }
      result.textContent = 'Loading the text reader…';
      loadOcr().then(() => { result.textContent = 'Fill the box with the camera’s timecode display, then tap Scan.'; }).catch(e => { result.textContent = 'Text reader unavailable (' + (e.message || 'needs a connection the first time') + '). Type the timecode instead.'; });
    } catch (e) { camBtn.disabled = false; result.textContent = 'Camera unavailable: ' + (e.message || e.name) + '. Type the timecode instead.'; }
  };
  const camBtn = h('button', { class: 'btn ghost tc-cam-btn', onclick: startCam }, icon('camera'), ' Use camera');

  async function loadOcr() {
    if (ocr) return ocr;
    if (!window.Tesseract) await new Promise((res, rej) => document.head.append(h('script', { src: 'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/tesseract.min.js', integrity: 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F', crossOrigin: 'anonymous', onload: res, onerror: () => rej(new Error('could not load')) })));
    const w = await window.Tesseract.createWorker('eng', 1);
    await w.setParameters({ tessedit_char_whitelist: '0123456789:;.', tessedit_pageseg_mode: '7' }); // single line
    return (ocr = w);
  }

  async function scan() {
    if (busy || !video.videoWidth) return;
    busy = true; scanBtn.disabled = true; result.textContent = 'Reading…';
    const grabbedAt = Date.now(); // the timecode belongs to this moment, however long OCR takes
    const vw = video.videoWidth, vh = video.videoHeight;
    const bw = vw * 0.8, bh = vh * 0.18, bx = (vw - bw) / 2, by = (vh - bh) / 2; // matches .tc-reticle
    const scale = Math.max(1, 1200 / bw);
    canvas.width = Math.round(bw * scale); canvas.height = Math.round(bh * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, bx, by, bw, bh, 0, 0, canvas.width, canvas.height);
    // Grey + contrast stretch; try both polarities since overlays are white-on-dark or dark-on-light.
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height), px = img.data;
    let lo = 255, hi = 0; const g = new Uint8ClampedArray(px.length / 4);
    for (let i = 0; i < g.length; i++) { const v = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0; g[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
    const rng = Math.max(1, hi - lo);
    const paint = invert => { for (let i = 0; i < g.length; i++) { let v = ((g[i] - lo) * 255 / rng) | 0; if (invert) v = 255 - v; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; } ctx.putImageData(img, 0, 0); return canvas.toDataURL('image/png'); };
    let best = null;
    try {
      const w = await loadOcr();
      for (const inv of [false, true]) {
        const { data } = await w.recognize(paint(inv));
        const text = (data.text || '').replace(/[^\d:;.]/g, '').replace(/[.;]/g, ':');
        const m = text.match(/(\d{2}):?(\d{2}):?(\d{2}):?(\d{2})/) || text.replace(/:/g, '').match(/(\d{2})(\d{2})(\d{2})(\d{2})/);
        if (m) { const tc = `${m[1]}:${m[2]}:${m[3]}:${m[4]}`; const f = tcToFrames(tc, r); if (f != null && (!best || data.confidence > best.conf)) best = { tc, f, conf: data.confidence }; }
        if (best && best.conf > 80) break;
      }
    } catch (e) { result.textContent = 'Reader failed: ' + (e.message || e); busy = false; scanBtn.disabled = false; return; }
    busy = false; scanBtn.disabled = false;
    if (!best) { result.textContent = 'Couldn’t read a timecode. Get closer, avoid glare, keep the display level, or type it in.'; return; }
    result.replaceChildren(
      h('div', null, 'Read ', h('b', { class: 'tc-mono' }, best.tc), h('span', { class: 'muted small' }, ` (${Math.round(best.conf)}% sure)`)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => applySync(best.f, grabbedAt, 'camera') }, 'Use this'),
        h('button', { class: 'btn ghost', onclick: () => { manual.value = best.tc; manual.focus(); } }, 'Edit first')));
  }

  body.append(...nodes( // the native append would print a false as text on a free-run log
    live,
    record && h('label', { class: 'check card' }, rollingBox, h('span', null, 'The camera is recording right now', h('em', null, ' — leave unticked if it is stopped and the display is holding its last timecode'))),
    h('div', { class: 'card' },
      h('strong', null, 'Type it'),
      h('p', { class: 'small muted' }, `Read the timecode on the camera, type it, and tap Sync at the instant the camera shows that value. ${r.label}.`),
      h('div', { class: 'row-edit' }, manual, h('button', { class: 'btn primary', onclick: syncNow }, 'Sync')),
      h('p', { class: 'small muted' }, 'Tip: set the camera to free-run timecode so it keeps counting between takes.')),
    h('div', { class: 'card' },
      h('strong', null, 'Scan it'),
      h('p', { class: 'small muted' }, 'Point the phone at the camera’s timecode display. The reading is taken the moment you tap Scan, so a slow read doesn’t put you out.'),
      h('div', { class: 'cam-wrap tc-cam' }, video, h('div', { class: 'tc-reticle', 'aria-hidden': 'true' })),
      h('div', { class: 'actions' }, camBtn, scanBtn), result),
    log.sync && h('button', { class: 'btn ghost tc-clear', onclick: e => { if (upsert('logs', { ...byId('logs', log.id), sync: null })) { toast('Sync cleared'); e.currentTarget.remove(); tick(); } } }, 'Clear sync')));

  const { close } = sheet('Sync timecode', body, { onClose: () => { gone = true; clearInterval(iv); cancelAnimationFrame(raf); stream && stream.getTracks().forEach(t => t.stop()); ocr && ocr.terminate().catch(() => {}); } });
  closeSheet = close;
  return close;
}

/* -------------------------------- export -------------------------------- */
// A take's rating (★ Good or ✕ No good, given after Cut) is written after its length.
const rated = n => (n.rate === 'good' ? ' ★ Good' : n.rate === 'ng' ? ' ✕ No good' : '');
const asText = log => `${log.title}\n${rate(log.rate).label}${log.camera ? ' · ' + log.camera : ''} · ${log.created}\n\n` + log.notes.map(n => `${n.frames == null ? 'unsynced' : fmt(n.frames, log)}  ${n.quote ? (n.start != null ? `“${n.quote}”` : `¶ ${n.quote}`) + (n.text ? ' — ' : '') : ''}${n.text}${n.dur ? ` [${n.dur}]` : ''}${rated(n)}`).join('\n') + '\n';
// A note and the script line beside it are text, and a script can come from someone else's file: a cell that starts
// like a formula (a line of dialogue with a dash in front, "=…") gets an apostrophe so that a spreadsheet does not run
// it, as in every other spreadsheet Vdex writes (csvText in js/backup.js). The time a note was captured is written as
// the plain time it is; a note from a linked device that carries anything else there has it written as text too.
const captured = at => (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) ? at : csvText(at));
// A note taken before the sync has no timecode: its Timecode cell is empty (a marker at 00:00:00:00 would be a lie).
const asCsv = log => 'Timecode,Note,Script line,Captured\n' + log.notes.map(n => `${n.frames == null ? '' : fmt(n.frames, log)},${csvText((n.text || '') + (n.dur ? ' [' + n.dur + ']' : '') + rated(n))},${csvText(n.quote || '')},${captured(n.at)}`).join('\n') + '\n';

async function shareFile(name, type, text) {
  const file = new File([text], name, { type });
  if (native.canShareFiles()) { try { await native.files.share(name, file, type, { title: name }); } catch (e) { toast('Could not share: ' + (e.message || e)); } return; }
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove();
}
function openExport(log) {
  const base = log.title.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'timecode_notes';
  const copy = async () => { try { await navigator.clipboard.writeText(asText(log)); toast('Copied'); } catch { toast('Copy not allowed here. Use Share instead.'); } };
  sheet('Export notes', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, `${log.notes.length} notes. The CSV imports into a spreadsheet or your edit software’s marker tools.`),
    h('button', { class: 'btn primary', onclick: () => shareFile(base + '.txt', 'text/plain', asText(log)) }, 'Share as text (.txt)'),
    h('button', { class: 'btn ghost', onclick: () => store.requirePaid('export') && shareFile(base + '.csv', 'text/csv', asCsv(log)) }, 'Share as spreadsheet (.csv)'),
    h('button', { class: 'btn ghost', onclick: copy }, 'Copy to clipboard'),
    markersCard(log),
    h('pre', { class: 'export-preview' }, asText(log))));
}
// Markers for the edit (js/marker-files.js): a file for each editor, every note with a timecode as a marker at the
// camera's timecode. A data file, so it comes with a licence, as the spreadsheet does.
function markersCard(log) {
  const n = log.notes.filter(x => Number.isFinite(x.frames)).length;
  return h('div', { class: 'card tc-markers' }, h('strong', null, 'Markers for the edit'),
    h('p', { class: 'small muted' }, n ? [`${n} note${n === 1 ? '' : 's'} with the camera’s timecode, as markers there: takes with their rating, `, icon('flag'), ' marks, notes, and the script line each is pinned to. Try one on a copy of the project first.'] : 'No note has the camera’s timecode yet: sync the log, and the notes and takes after it carry it.'),
    n > 0 && h('div', { class: 'stack' }, MARKER_FILES.map(f => h('div', { class: 'tc-marker-file' },
      h('button', { class: 'btn ghost', 'data-marker': f.key, onclick: () => store.requirePaid('export') && shareFile(markerFileName(log, f), f.type, f.make(log)) }, f.label),
      h('p', { class: 'small muted' }, f.how)))));
}

/* --------------------------------- page --------------------------------- */
export const tcnotes = {
  id: 'tcnotes', label: 'TC Notes', static: true,
  render(root) {
    let timer = null, draw;
    const stop = () => { clearInterval(timer); timer = null; };
    // Nothing on the page shows the sync status, so a change of it alone draws nothing; nor does a change the page
    // already shows (S.quiet). Every other change draws the page again, and what was being typed stays: the new note
    // (its text is S.draft) and a note's text being edited in place keep their text, the cursor and the focus.
    const unsub = subscribe(reason => { if (reason !== 'status' && !S.quiet) draw(); });
    const typing = () => {
      const el = document.activeElement;
      if (!el || !root.contains(el)) return null;
      if (el.classList.contains('tc-compose')) return { compose: true, start: el.selectionStart, end: el.selectionEnd };
      if (!el.classList.contains('tc-text')) return null;
      const sel = document.getSelection(), r = document.createRange(); r.selectNodeContents(el);
      if (sel && sel.rangeCount && el.contains(sel.focusNode)) r.setEnd(sel.focusNode, sel.focusOffset);
      return { id: el.closest('.tc-note')?.dataset.id, text: el.textContent, at: r.toString().length };
    };
    const typeOn = was => {
      if (!was) return;
      if (was.compose) { const c = root.querySelector('.tc-compose'); if (c) { c.focus({ preventScroll: true }); try { c.setSelectionRange(was.start, was.end); } catch { /* no cursor to place */ } } return; }
      const t = was.id && root.querySelector(`.tc-note[data-id="${CSS.escape(was.id)}"] .tc-text`); if (!t) return;
      t.focus({ preventScroll: true }); t.textContent = was.text; t.classList.toggle('muted', false);
      const sel = document.getSelection(); if (sel && t.firstChild) sel.collapse(t.firstChild, Math.min(was.at, t.firstChild.length)); else if (sel) sel.collapse(t, 0);
    };
    draw = () => {
      stop(); S.cleanupScript && S.cleanupScript(); S.cleanupScript = null;
      const y = window.scrollY, was = typing();
      S.quiet = true; // a box that loses the focus to this redraw saves itself: that is not a reason to draw again
      try { root.replaceChildren(); } finally { S.quiet = false; }
      if (S.sharedNew) { const f = S.sharedNew; S.sharedNew = null; setTimeout(() => openImport(null, f), 50); } // shared to the teleprompter: a log of its own
      const log = current();
      if (!log) { root.append(picker()); return; }
      root.append(logView(log, t => { timer = t; }));
      window.scrollTo(0, y);
      typeOn(was);
      if (S.focusPara) { const line = document.getElementById('sc-' + S.focusPara); S.focusPara = null; if (line) line.focus({ preventScroll: !!S.focusQuiet }); } // (quiet: Mark was tapped or clicked, and the page stays where it was scrolled to)
      if (S.shared) { const f = S.shared; S.shared = null; setTimeout(() => openImport(log, f), 50); }
    };
    S.redraw = draw;
    const onWide = () => draw();
    WIDE.addEventListener('change', onWide);
    const unlink = link.onChange(() => draw());
    const poll = setInterval(() => { if (!document.hidden && current()) store.sync({ quiet: true }); }, 8000); // other devices' notes via the cloud copy
    // A script file dropped on the page (a computer): the Add script sheet with it, for the open log or a new one.
    const isFiles = e => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
    const onOver = e => { if (isFiles(e)) e.preventDefault(); };
    const onDrop = e => { if (!isFiles(e)) return; e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openImport(current(), f, { view: S.view === 'prompter' ? 'prompter' : 'script' }); };
    root.addEventListener('dragover', onOver); root.addEventListener('drop', onDrop);
    draw();
    return () => { stop(); unsub(); unlink(); clearInterval(poll); WIDE.removeEventListener('change', onWide); root.removeEventListener('dragover', onOver); root.removeEventListener('drop', onDrop); S.cleanupScript && S.cleanupScript(); S.cleanupScript = null; };
  },
};
function picker() {
  const logs = [...db.logs].sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return h('div', null,
    h('div', { class: 'page-head' }, h('h1', null, 'Timecode notes'), h('div', { class: 'actions' },
      link.link.status === 'connected' && h('button', { class: 'btn ghost linked-pill', onclick: () => openLink(null) }, icon('link'), ` ${link.link.peer?.name || 'Linked'}`),
      moreOr([
        { ico: icon('book', 'key'), label: 'Guide', sub: 'Timecode, start to finish', onclick: openGuide, fk: 'tc-guide' },
        link.link.status !== 'connected' && { ico: icon('link', 'key'), label: 'Link device', sub: 'Share a log with a laptop on the same Wi‑Fi', onclick: () => openLink(null), fk: 'tc-link' },
        { ico: icon('prompter', 'key'), label: 'Prompter', sub: 'Read a script full screen to the talent', onclick: quickStart, fk: 'tc-quick' },
      ], { name: 'More timecode tools', fk: 'tc-more' }),
      h('button', { class: 'btn primary', onclick: newLog }, '+ New log'))),
    h('p', { class: 'muted small' }, 'Sync the phone to your camera’s timecode once, then every note you jot down is stamped with the camera’s timecode for the edit. Prompter reads a script full screen to the talent and logs each take.'),
    S.shared && h('div', { class: 'warn' }, `“${S.shared.name}” is ready to add as a script. Open or create a log to attach it.`),
    logs.length
      ? h('div', { class: 'list' }, logs.map(l => holdDel(h('button', { class: 'card tap', type: 'button', onclick: () => { S.id = l.id; S.view = 'notes'; S.target = null; keepLog(l.id); S.redraw(); } },
        h('div', { class: 'card-row' }, h('div', null, h('strong', null, l.title), h('div', { class: 'muted small' }, [l.created && fmtShort(l.created), rate(l.rate).id + (rate(l.rate).df ? ' DF' : ''), l.camera, l.bookingId && byId('bookings', l.bookingId)?.title].filter(Boolean).join(' · '))),
          h('span', { class: 'pill ' + (l.sync ? 'st-confirmed' : '') }, `${l.notes.length} note${l.notes.length === 1 ? '' : 's'}`))), 'timecode log', l.title, () => { if (remove('logs', l.id) === false) return false; S.id = null; })))
      : empty('No logs yet. Start one per camera or per shoot day.', h('button', { class: 'btn primary', onclick: newLog }, 'New log')));
}

function logView(log, setTimer) {
  const { r, sync, record } = settings(log);
  const rolling = !!sync && sync.rolling !== false;
  const clock = h('div', { class: 'tc-clock' + (sync ? '' : ' unsynced') + (record && sync && !rolling ? ' held' : ''), role: 'timer', 'aria-live': 'off' }, sync ? nowTc(log) : `--:--:--${r.df ? ';' : ':'}--`);
  const when = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const status = h('div', { class: 'muted small' }, !sync
    ? `${r.label} · ${record ? 'record run' : 'free run'} · not synced — tap Sync and match the camera`
    : record
      ? `${r.label} · record run · ${rolling ? `recording take ${log.take || 1} since ${when(sync.ms)}` : `camera stopped, holding since ${when(sync.ms)}`}`
      : `${r.label} · free run · synced ${sync.how === 'camera' ? 'by camera scan' : 'by hand'} at ${when(sync.ms)}`);
  const clockNote = sync && sync.dev && sync.dev !== link.me.id && !link.clockOffset(sync.dev) && h('div', { class: 'warn small' }, icon('warn'), ' Synced on another device whose clock hasn’t been measured against this one. Link the devices for closer stamps; until then they may be a second or so out.');
  const peerLog = link.link.status === 'connected' && S.peerLog && S.peerLog !== log.id && byId('logs', S.peerLog);
  const follow = peerLog && h('div', { class: 'warn small card-row' }, h('span', null, `${link.link.peer?.name || 'The linked device'} is on “${peerLog.title}”.`), h('button', { class: 'btn ghost small', onclick: () => { S.id = peerLog.id; S.peerLog = null; S.view = 'notes'; keepLog(peerLog.id); S.redraw(); } }, 'Follow'));
  const rollCut = record && h('div', { class: 'rollcut' },
    rolling
      ? h('button', { class: 'btn rec-btn cut', onclick: () => cut(log), 'aria-label': 'Cut: stop the timecode count' }, icon('stop'), ' Cut')
      : h('button', { class: 'btn rec-btn roll', disabled: !sync, onclick: () => roll(log), 'aria-label': 'Roll: start the timecode count' }, icon('roll'), ' Roll'),
    h('span', { class: 'pill ' + (rolling ? 'st-cancelled rec' : '') }, rolling ? 'REC' : 'STBY'),
    !sync && h('span', { class: 'muted small' }, 'Sync first'));
  setTimer(setInterval(() => { if (sync && !document.hidden) clock.textContent = nowTc(log); }, 1000 / Math.min(r.nominal, 30)));

  // Composer: the stamp is taken when you start typing (that is the moment you saw it), and shown live.
  if (S.draftFor !== log.id) { S.draftFor = log.id; S.draft = ''; S.pending = null; } // another log: its own empty box, and no stamp from the last one
  // The note being written is kept while another section is in front. The page says so on the body, where "Reload for
  // the new version" looks before it reloads (js/update.js), so it asks first also when this section is not shown.
  const held = () => document.body.toggleAttribute('data-draft-held', !!String(S.draft || '').trim()); held();
  const stamp = h('span', { class: 'tc-mono tc-stamp' }, sync ? '—' : 'not synced');
  const input = h('textarea', { rows: 2, placeholder: sync ? 'Type a note — timecode is captured when you start typing' : 'Sync first, or notes are stamped as “unsynced”', 'aria-label': 'New note', class: 'tc-compose', 'data-draft': '', value: S.draft }); // data-draft: its text is saved only by + Add note (js/update.js asks before a reload loses it)
  const refreshStamp = () => { stamp.textContent = S.pending != null ? fmt(S.pending, log) : (sync ? 'stamps when you type' : 'not synced'); };
  refreshStamp();
  input.addEventListener('input', () => { S.draft = input.value; held(); if (S.pending == null && input.value.trim()) { S.pending = nowFrames(log); refreshStamp(); } if (!input.value.trim()) { S.pending = null; refreshStamp(); } });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); } });
  const add = () => {
    const text = input.value.trim();
    if (!text && S.pending == null) return;
    const frames = S.pending ?? nowFrames(log);
    S.pending = null; S.draft = input.value = ''; held();
    pushNote(log, { id: uid(), frames, text, at: new Date().toISOString() }); // re-renders the page
    document.querySelector('.tc-compose')?.focus(); haptic();
  };
  const mark = () => { // quick stamp with no text yet, for fast-moving moments
    const frames = nowFrames(log);
    pushNote(log, { id: uid(), frames, text: '', at: new Date().toISOString() }); haptic(20);
    announce('Marked ' + (frames == null ? 'unsynced' : fmt(frames, log)));
  };

  const notes = [...log.notes].sort((a, b) => (a.frames ?? -1) - (b.frames ?? -1) || a.at.localeCompare(b.at));
  // Phone: Notes · Script · Prompter. Wide screen: the notes and the script side by side, or the prompter.
  const view = VIEWS.includes(S.view) ? S.view : 'notes';
  const tabBtn = (v, label) => h('button', { role: 'tab', class: view === v ? 'on' : '', 'aria-selected': view === v, onclick: () => showView(v) }, label);
  return h('div', null,
    h('div', { class: 'page-head tc-log-head' },
      h('button', { class: 'btn ghost small', onclick: () => { S.id = null; S.target = null; keepLog(null); S.redraw(); } }, icon('back'), ' Logs'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small' + (link.link.status === 'connected' ? ' linked-pill' : ''), onclick: () => openLink(log) }, icon('link'), ' ' + (link.link.status === 'connected' ? link.link.peer?.name || 'Linked' : 'Link device')),
        h('button', { class: 'btn ghost small', onclick: () => openExport(log) }, 'Export'), h('button', { class: 'icon-btn', 'aria-label': 'Log settings', onclick: () => editLog(log) }, icon('settings')))),
    h('div', { class: 'card tc-head' },
      h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('h2', null, log.title), h('div', { class: 'muted small' }, [log.camera, log.bookingId && byId('bookings', log.bookingId)?.title].filter(Boolean).join(' · '))),
        h('button', { class: 'btn ' + (sync ? 'ghost' : 'primary'), onclick: () => openSync(log) }, sync ? 'Re-sync' : 'Sync')),
      follow, clock, status, clockNote, rollCut),
    !WIDE.matches && h('div', { class: 'seg wide tc-views', role: 'tablist' },
      tabBtn('notes', `Notes (${log.notes.length})`),
      tabBtn('script', log.script ? (k => `Script (${k} mark${k === 1 ? '' : 's'})`)(log.notes.filter(n => n.para).length) : 'Script'),
      tabBtn('prompter', 'Prompter')),
    WIDE.matches && h('div', { class: 'seg wide tc-modes', role: 'tablist' },
      h('button', { role: 'tab', class: view !== 'prompter' ? 'on' : '', 'aria-selected': view !== 'prompter', onclick: () => showView('notes') }, 'Notes & script'),
      tabBtn('prompter', 'Prompter')),
    view === 'prompter' ? prompterPane(log)
      : WIDE.matches
        ? h('div', { class: 'tc-split' }, h('div', { class: 'tc-pane' }, h('h3', null, `Notes (${log.notes.length})`), notesPane()), h('div', { class: 'tc-pane' }, h('h3', null, 'Script'), scriptView(log)))
        : view === 'script' ? scriptView(log) : notesPane());

  function notesPane() { return [
    h('div', { class: 'card tc-composer' },
      h('div', { class: 'card-row' }, h('span', { class: 'muted small' }, 'Next note at ', stamp), h('button', { class: 'btn ghost small', onclick: mark, title: 'Stamp the current timecode with no text' }, icon('stamp'), ' Mark now')),
      input,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: add }, '+ Add note'))),
    notes.length
      ? h('ol', { class: 'tc-notes', 'aria-label': 'Notes' }, notes.map(n => noteRow(log, n)))
      : h('p', { class: 'muted small' }, 'Notes appear here, in timecode order.')]; }
}

// Record run: the camera's count only moves while it records. Roll restarts the count from the held value, Cut freezes it.
// extra: more for the take's note to carry (the line a pickup starts from). Roll returns the note's id, Cut the id of the
// note it gave a length to; either is null when the log keeps no note for its takes.
function roll(log, extra = {}) {
  const l = byId('logs', log.id); if (!l || !l.sync) return null;
  const take = (l.take || 0) + 1, ms = Date.now();
  let id = null;
  update(d => {
    const x = d.logs.find(y => y.id === log.id);
    x.sync = { ...x.sync, ms, dev: link.me.id, rolling: true }; x.take = take; x.updatedAt = ms;
    if (x.autoTakes !== false) { id = uid(); S.lastAdded = id; x.notes.push({ id, frames: x.sync.frames, text: takeText(take, extra), at: new Date().toISOString(), kind: 'roll', take, ...extra }); }
  });
  haptic(20); announce(`Rolling, take ${take}`);
  return id;
}
function cut(log) {
  const l = byId('logs', log.id); if (!l || !l.sync) return null;
  const { r } = settings(l), ms = Date.now(), frames = framesAt(l.sync, r, link.nowOn(l.sync.dev)), len = frames - l.sync.frames;
  let id = null;
  update(d => {
    const x = d.logs.find(y => y.id === log.id);
    x.sync = { ...x.sync, frames, ms, dev: link.me.id, rolling: false }; x.updatedAt = ms;
    const start = x.notes.find(n => n.kind === 'roll' && n.take === x.take);
    if (start) { start.dur = durationText(len, r); start.upd = ms; id = start.id; }
  });
  haptic(20); announce(`Cut. Take ${l.take} was ${durationText(len, r)}`);
  return id;
}

/* --------------------------------- takes --------------------------------- */
// Takes for the prompter (js/prompter.js): Roll starts one, Cut ends it. In record run with a sync they run the clock,
// as the Roll and Cut buttons on the log do. Otherwise (free run, or no sync yet) a take is a note stamped with the
// timecode of the moment, or unsynced, and timed by the clock on the wall; the log remembers it is open (open: the
// note's id, openAt: when it started). A log set not to log takes as notes still counts them, with no note.
const takeText = (take, extra) => `▶ Take ${take}${extra && extra.para ? ' (pickup)' : ''}`;
const runsClock = l => l.mode === 'record' && !!l.sync;
const secsText = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// The take that is running, if any: { take, note } (note null when the log keeps none).
export const addNew = () => newLog(); // (js/favs.js)
export function openTake(logId) {
  const l = byId('logs', logId); if (!l) return null;
  if (runsClock(l)) return l.sync.rolling !== false ? { take: l.take || 0, note: l.notes.find(n => n.kind === 'roll' && n.take === l.take) || null } : null;
  return l.open ? { take: l.take || 0, note: l.notes.find(n => n.id === l.open) || null } : null;
}
export function startTake(logId, extra = {}) {
  const l = byId('logs', logId); if (!l) return null;
  if (openTake(logId)) return openTake(logId);
  if (runsClock(l)) { roll(l, extra); return openTake(logId); }
  const take = (l.take || 0) + 1, ms = Date.now(), frames = nowFrames(l);
  update(d => {
    const x = d.logs.find(y => y.id === logId); if (!x) return;
    x.take = take; x.openAt = ms; x.updatedAt = ms; x.open = 'take';
    if (x.autoTakes !== false) { const id = uid(); S.lastAdded = id; x.open = id; x.notes.push({ id, frames, text: takeText(take, extra), at: new Date(ms).toISOString(), kind: 'roll', take, ...extra }); }
  });
  haptic(20); announce(`Rolling, take ${take}`);
  return openTake(logId);
}
// Ends the running take; returns its note (with its length) or null.
export function endTake(logId) {
  const l = byId('logs', logId); if (!l || !openTake(logId)) return null;
  if (runsClock(l)) { const id = cut(l); return id ? byId('logs', logId).notes.find(n => n.id === id) || null : null; }
  const ms = Date.now(), dur = secsText(Math.max(0, Math.round((ms - (Number(l.openAt) || ms)) / 1000)));
  let id = null;
  update(d => {
    const x = d.logs.find(y => y.id === logId); if (!x) return;
    const n = x.notes.find(y => y.id === x.open); if (n) { n.dur = dur; n.upd = ms; id = n.id; }
    delete x.open; delete x.openAt; x.updatedAt = ms;
  });
  haptic(20); announce(`Cut. Take ${l.take} was ${dur}`);
  return id ? byId('logs', logId).notes.find(n => n.id === id) || null : null;
}
// ★ Good ('good'), ✕ No good ('ng'), or neither (null).
export function rateTake(logId, noteId, value) {
  update(d => { const x = d.logs.find(y => y.id === logId); const n = x && x.notes.find(y => y.id === noteId); if (!n) return; if (value) n.rate = value; else delete n.rate; n.upd = Date.now(); });
}
// A stamp pinned to a line, from the prompter (⚑ Mark: a fluffed word, a line to do again).
export function markLine(logId, paraId, text = '') {
  const l = byId('logs', logId), p = l && l.script && l.script.paras.find(x => x.id === paraId); if (!p) return;
  const frames = nowFrames(l);
  pushNote(l, { id: uid(), frames, text, at: new Date().toISOString(), para: p.id, quote: quoteOf(p) });
  haptic(20); announce(`Marked ${frames == null ? 'unsynced' : fmt(frames, l)}`);
}

function pushNote(log, note) { S.lastAdded = note.id; update(d => { const l = d.logs.find(x => x.id === log.id); if (l) l.notes.push(note); }); }
function deleteNote(log, n) { return update(d => { const l = d.logs.find(x => x.id === log.id); if (l) { l.notes = l.notes.filter(x => x.id !== n.id); l.dead = { ...(l.dead || {}), [n.id]: Date.now() }; } d.deleted[n.id] = Date.now(); }); }

function noteRow(log, n) {
  const text = h('div', { class: 'tc-text' + (n.text ? '' : ' muted'), contentEditable: 'plaintext-only', spellcheck: true, 'aria-label': 'Note text', role: 'textbox' }, n.text || 'Tap to add text…');
  text.addEventListener('focus', () => { if (!n.text) text.textContent = ''; });
  // Leaving the box saves it. The row already shows what was typed, so the page is not drawn again for it (S.quiet):
  // the focus is usually lost to a press on a button, and a button replaced between the press and its release would
  // never be clicked (Mark now, Export, ✕ would do nothing but save the note).
  text.addEventListener('blur', () => {
    const v = text.textContent.trim();
    if (v !== (n.text || '')) { const was = S.quiet; S.quiet = true; try { update(d => { const l = d.logs.find(x => x.id === log.id); const m = l && l.notes.find(x => x.id === n.id); if (m) { m.text = v; m.upd = Date.now(); } }); } finally { S.quiet = was; } }
    const now = (byId('logs', log.id)?.notes.find(x => x.id === n.id) || n).text || '';
    text.textContent = now || 'Tap to add text…'; text.classList.toggle('muted', !now);
  });
  text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); text.blur(); } });
  text.addEventListener('pointerdown', e => { if (document.activeElement === text) e.stopPropagation(); }); // while typing, a long press selects words, not the row's hold
  const tc = h('button', { class: 'tc-mono tc-badge', type: 'button', title: 'Edit timecode', onclick: () => editStamp(log, n) }, n.frames == null ? 'unsynced' : fmt(n.frames, log));
  const quote = n.quote && h('button', { class: 'tc-quote', type: 'button', onclick: () => jumpTo(log, n), 'aria-label': 'Show this line in the script' }, n.start != null ? `“${n.quote}”` : `¶ ${n.quote}`, n.para && [' ', icon('out')]);
  // A take's rating: tap to go from none to ★ Good, to ✕ No good, and back to none.
  const rateBtn = n.kind === 'roll' && h('button', { class: 'tc-rate' + (n.rate ? ' ' + n.rate : ''), type: 'button', 'aria-label': `Take rating: ${n.rate === 'good' ? 'good' : n.rate === 'ng' ? 'no good' : 'none'}. Tap to change it`, onclick: () => rateTake(log.id, n.id, n.rate === 'good' ? 'ng' : n.rate === 'ng' ? null : 'good') }, h('span', null, n.rate === 'good' ? [icon('star'), ' Good'] : n.rate === 'ng' ? [icon('close'), ' No good'] : [icon('star-off'), ' Rate']));
  return holdDel(h('li', { class: 'tc-note' + (n.kind === 'roll' ? ' take' : '') + (n.id === S.lastAdded ? ' pop-in' : ''), 'data-id': n.id }, tc, h('div', { class: 'tc-body' }, quote, text, n.kind === 'roll' && h('div', { class: 'tc-take-row' }, n.dur && h('span', { class: 'tc-dur muted small' }, `take length ${n.dur}`), rateBtn)), h('button', { class: 'icon-btn', 'aria-label': 'Delete note', onclick: () => deleteNote(log, n) }, icon('close'))),
  n.kind === 'roll' ? 'take' : 'note', n.text || n.quote || (n.frames == null ? 'Unsynced note' : fmt(n.frames, log)), () => deleteNote(log, n));
}

function editStamp(log, n) {
  const r = rate(log.rate);
  const input = h('input', { type: 'text', inputMode: 'numeric', class: 'tc-input', value: n.frames == null ? '' : fmt(n.frames, log), 'aria-label': 'Timecode' });
  const { close } = sheet('Edit timecode', h('div', { class: 'stack' }, input,
    h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', onclick: () => { update(d => { const l = d.logs.find(x => x.id === log.id); const m = l && l.notes.find(x => x.id === n.id); if (m) { m.frames = nowFrames(log); m.upd = Date.now(); } }); close(); } }, 'Stamp now'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: () => { const f = tcToFrames(input.value, r); if (f == null) return toast('Not a valid timecode for ' + r.label); update(d => { const l = d.logs.find(x => x.id === log.id); const m = l && l.notes.find(x => x.id === n.id); if (m) { m.frames = f; m.upd = Date.now(); } }); close(); } }, 'Save'))));
  setTimeout(() => input.focus(), 50);
}

/* --------------------------------- script --------------------------------- */
// A note can be pinned to a script paragraph (para) and optionally a character range within it (start, end).
const MAXQ = 90;
export const quoteOf = (p, start, end) => { const t = (start != null ? p.text.slice(start, end) : p.text).replace(/\s+/g, ' ').trim(); return t.length > MAXQ ? t.slice(0, MAXQ - 1) + '…' : t; };

function setScript(log, script) {
  update(d => {
    const l = d.logs.find(x => x.id === log.id); if (!l) return;
    l.script = script; l.updatedAt = l.scriptAt = Date.now();
    l.notes.forEach(n => { if (n.para && !(script && script.paras.some(p => p.id === n.para))) { n.para = null; delete n.start; delete n.end; } });
  });
}

// On-set changes to a line, from the script or the prompter. Changed words keep the line's marks on it: a mark on
// selected words follows those words if they are still there, and covers the whole line if they are not. A line taken
// out leaves its marks with their quote, unpinned. rev tells a linked device the script changed (wire, below).
export function editLine(logId, paraId) {
  const l = byId('logs', logId), p = l && l.script && l.script.paras.find(x => x.id === paraId); if (!p) return;
  const marks = l.notes.filter(n => n.para === paraId).length, s = marks === 1 ? '' : 's';
  const ta = h('textarea', { rows: 4, value: p.text, 'aria-label': 'The line' });
  const { close } = sheet('Edit line', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, marks ? `Change the words as they are to be read. The ${marks} mark${s} on this line stay on it.` : 'Change the words as they are to be read.'),
    ta,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn danger', type: 'button', onclick: () => { if (marks && !confirm(`Take this line out of the script? Its ${marks} mark${s} keep their quote, no longer pinned to a line.`)) return; close(); dropLine(logId, paraId); toast('Line taken out'); } }, 'Take out'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { const v = ta.value.replace(/\r/g, '').trim(); if (!v) { toast('A line needs some words. Use Take out to remove it.'); return; } close(); setLine(logId, paraId, v); } }, 'Save'))),
  { dismissOnBackdrop: false });
  setTimeout(() => ta.focus(), 50);
}
function scriptChanged(l, now) { l.script.rev = new Date(now).toISOString(); l.updatedAt = l.scriptAt = now; }
function setLine(logId, paraId, text) {
  update(d => {
    const l = d.logs.find(x => x.id === logId), p = l && l.script && l.script.paras.find(x => x.id === paraId); if (!p || p.text === text) return;
    const old = p.text, now = Date.now(); p.text = text; delete p.marks; // its emphasis was placed on the old words
    l.notes.forEach(n => {
      if (n.para !== paraId) return;
      const words = n.start != null ? old.slice(n.start, n.end) : '', at = words ? text.indexOf(words) : -1;
      if (at >= 0) { n.start = at; n.end = at + words.length; } else { delete n.start; delete n.end; n.quote = quoteOf(p); }
      n.upd = now;
    });
    scriptChanged(l, now);
  });
}
function dropLine(logId, paraId) {
  update(d => {
    const l = d.logs.find(x => x.id === logId); if (!l || !l.script) return;
    const now = Date.now();
    l.script.paras = l.script.paras.filter(p => p.id !== paraId);
    l.notes.forEach(n => { if (n.para === paraId) { n.para = null; delete n.start; delete n.end; n.upd = now; } });
    scriptChanged(l, now);
  });
}

// A practice log for the walkthrough and for trying things out: synced ten minutes ago at 01:00:00:00, with a few
// notes and the sample script, so every part of the page can be used without a camera. Delete it from ⚙ when done.
// In a team it is made in the person's own Vdex, after asking (js/tutorials.js personalFirst).
export async function openPracticeLog() {
  if (!(await (await import('../tutorials.js')).personalFirst('The practice log'))) return;
  let log = db.logs.find(l => l.practice);
  if (!log) {
    const r = rate('23.976'), now = Date.now(), base = tcToFrames('01:00:00:00', r), fps = r.nominal * r.scale;
    const at = secAgo => new Date(now - secAgo * 1000).toISOString();
    const script = buildScript('Sample script', textToLines(SAMPLE_SCRIPT));
    const para = script && script.paras && script.paras[Math.min(2, script.paras.length - 1)];
    log = { id: uid(), title: 'Practice log (delete when done)', practice: true, created: todayISO(), rate: '23.976', mode: 'free', camera: 'Practice camera', autoTakes: true, take: 0,
      sync: { frames: base, ms: now - 600 * 1000, how: 'typed' }, script,
      notes: [
        { id: uid(), frames: base + Math.round(42 * fps), text: 'Plane overhead, wait for it to pass', at: at(558) },
        { id: uid(), frames: base + Math.round(185 * fps), text: 'Great take, use this one', at: at(415) },
        { id: uid(), frames: base + Math.round(301 * fps), text: 'Boom in shot for a second at the top', at: at(299) },
        para ? { id: uid(), frames: base + Math.round(420 * fps), text: 'Marked from the script', at: at(180), para: para.id, quote: quoteOf(para) } : null,
      ].filter(Boolean) };
    upsert('logs', log);
  }
  S.id = log.id; S.view = 'notes'; S.target = null; keepLog(log.id);
  if (window.logiPage && window.logiPage() !== 'tcnotes') window.logiGo('tcnotes'); else S.redraw && S.redraw();
}
// Opens a log from anywhere, on its notes or on its script (the search does). Resolves once it is on screen, with
// false when the log is no longer there.
export async function openLog(id, view = 'notes') {
  if (!byId('logs', id)) return false;
  S.id = id; S.view = VIEWS.includes(view) ? view : 'notes'; S.target = null; keepLog(id);
  if (window.logiPage && window.logiPage() !== 'tcnotes') await window.logiGo('tcnotes'); else S.redraw && S.redraw();
  return true;
}
const openGuide = () => import('../tutorials.js').then(m => m.openTcGuide());
// A file handed to Vdex (js/share-in.js): a script for the open log, or (prompter) one for the teleprompter, in a log of its own.
export function receiveSharedFile(file, { prompter = false } = {}) { if (prompter) S.sharedNew = file; else { S.shared = file; S.view = 'script'; } window.logiGo('tcnotes'); S.redraw(); } // redraw covers the case where this tab is already open
// Switches the open log to its notes, its script or its prompter (the walkthroughs use it too).
export function showView(view) { S.view = VIEWS.includes(view) ? view : 'notes'; S.target = null; S.redraw(); }

// The Prompter view of a log: js/prompter.js draws it, once that is loaded.
function prompterPane(log) {
  if (PR) return PR.prompterPane(log);
  const box = h('div', { class: 'pr-pane' }, h('p', { class: 'muted small' }, 'Opening the prompter…'));
  prompter().then(m => { if (box.isConnected) box.replaceWith(m.prompterPane(byId('logs', log.id) || log)); })
    .catch(() => box.replaceChildren(h('div', { class: 'warn' }, 'The prompter could not be loaded. Check the connection, then open this tab again.')));
  return box;
}

// The logs page's 📜 Prompter: straight to a script. A script in a log already opens on that log's prompter; a new one
// gets a log of its own (free run, not synced), where each take rolled is logged; a sync adds timecode to them.
function quickStart() {
  const logs = db.logs.filter(l => l.script && l.script.paras && l.script.paras.length).sort((a, b) => (Number(b.scriptAt) || 0) - (Number(a.scriptAt) || 0));
  if (!logs.length) { openImport(null); return; }
  const { close } = sheet('Teleprompter', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Pick the script to read. It opens on its log, where every take you roll is logged.'),
    h('div', { class: 'list' }, logs.slice(0, 8).map(l => h('button', { class: 'card tap', type: 'button', onclick: () => { close(); openLog(l.id, 'prompter'); } },
      h('strong', null, l.script.name || 'Script'), h('div', { class: 'muted small' }, [l.title, `${l.script.paras.length} lines`, l.created && fmtShort(l.created)].filter(Boolean).join(' · '))))),
    h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); openImport(null); } }, icon('file'), ' A new script…')));
}
function newLogFor(script) {
  const last = [...db.logs].sort((a, b) => (b.created || '').localeCompare(a.created || ''))[0];
  const log = { id: uid(), title: script.name || 'Script', created: todayISO(), rate: (last && last.rate) || '23.976', mode: 'free', notes: [], sync: null, take: 0, autoTakes: true, script, scriptAt: Date.now() };
  S.id = log.id; S.view = 'prompter'; S.target = null; keepLog(log.id);
  upsert('logs', log);
}

// The Add script sheet. With no log (the quick start above) the script chosen gets a log of its own. Scripts already in
// other logs come first: choosing one takes a copy, with the changes made to it there. view: where the log opens after.
export function openImport(log, preset, { view = 'script', clean = null } = {}) {
  let pending = null;
  const preview = h('div', { class: 'import-preview' });
  const useBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => {
    if (!pending) return;
    const script = pending.script || buildScript(pending.name, pending.lines);
    close();
    if (log) { setScript(log, script); S.view = view; S.target = null; S.redraw(); } else newLogFor(script);
    toast(`Script loaded: ${script.paras.length} lines`);
  } }, log && log.script ? 'Replace script' : 'Use this script');
  const sample = (name, texts) => h('div', { class: 'import-sample muted small' }, texts.slice(0, 4).map(t => h('div', null, t)), texts.length > 4 && h('div', null, '…'));
  const show = (name, lines) => {
    if (clean) lines = clean(lines); // the prompter's import options (Markdown taken off, broken lines joined)
    pending = { name, lines }; useBtn.disabled = !lines.length;
    preview.replaceChildren(h('div', { class: 'small' }, h('b', null, name), ` — ${lines.length} lines`), sample(name, lines.map(l => l.text)));
  };
  const showScript = src => {
    const script = { ...JSON.parse(JSON.stringify(src)), imported: new Date().toISOString() }; delete script.rev;
    pending = { name: script.name, script }; useBtn.disabled = !script.paras.length;
    preview.replaceChildren(h('div', { class: 'small' }, h('b', null, script.name), ` — ${script.paras.length} lines`), sample(script.name, script.paras.map(p => p.text)));
  };
  const seen = new Set();
  const recent = db.logs.filter(l => l.script && l.script.paras && l.script.paras.length && (!log || l.id !== log.id))
    .sort((a, b) => (Number(b.scriptAt) || 0) - (Number(a.scriptAt) || 0))
    .filter(l => { const k = `${l.script.name}\n${l.script.paras.length}\n${l.script.paras[0].text}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
  const fail = e => { pending = null; useBtn.disabled = true; preview.replaceChildren(h('div', { class: 'warn' }, e.message || String(e))); };
  const readFile = async file => {
    try {
      preview.textContent = /\.pdf$/i.test(file.name || '') ? 'Reading the PDF…' : 'Reading…';
      const lines = await readScriptFile(file);
      if (!lines.length) throw new Error('No text found in that file');
      show(String(file.name || 'Script').replace(/\.[^.]+$/, ''), lines);
    } catch (e) { fail(e); }
  };
  const fileIn = h('input', { type: 'file', accept: SCRIPT_ACCEPT, onchange: e => { const f = e.target.files[0]; if (f) readFile(f); } });
  const gdocs = googleDocsReady(); // Google's file picker, once Vdex's Google project has a key for it (js/gdocs-pick.js)
  const paste = h('textarea', { rows: 5, placeholder: 'Paste the script text here', 'aria-label': 'Pasted script text' });
  // The clipboard in one tap, where the browser lets a page read it (it may ask first).
  const fromClipboard = async () => { try { const t = await navigator.clipboard.readText(); const lines = textToLines(t); if (!lines.length) throw new Error('empty'); paste.value = t; show('Pasted script', lines); } catch { fail(new Error('Nothing to paste, or this browser does not let Vdex read the clipboard. Paste into the box instead.')); } };
  const body = h('div', { class: 'stack' },
    !log && h('p', { class: 'small muted' }, 'Vdex makes a log for the script, so every take you roll on the prompter is logged. Sync the log to the camera later and the takes carry its timecode.'),
    recent.length > 0 && h('div', { class: 'card imp-recent' }, h('strong', null, 'A script you have used'),
      h('p', { class: 'small muted' }, 'A copy from another log, with any changes made to it there.'),
      h('div', { class: 'imp-recent-list' }, recent.map(l => h('button', { class: 'btn ghost small', type: 'button', onclick: () => showScript(l.script) }, `${l.script.name} · ${l.title}`)))),
    h('div', { class: 'card imp-word' }, h('strong', null, 'A script file'),
      h('p', { class: 'small muted' }, 'Word (.docx, from Word, Pages or a Google Doc downloaded as Word), PDF, Final Draft (.fdx), Fountain or plain text. A script set out in VIDEO and AUDIO columns is read that way: the audio column is what is read. On a computer you can also drop the file here.'),
      h('label', { class: 'btn ghost file-btn' }, icon('file'), ' Choose file…', fileIn)),
    h('div', { class: 'card imp-gdocs' }, h('strong', null, 'Google Docs'),
      gdocs && h('button', { class: 'btn primary imp-gdrive', type: 'button', onclick: async () => { try { preview.textContent = 'Opening Google Drive…'; const m = await import('../gdocs-pick.js'); const f = await m.pickGoogleDoc(); if (f) readFile(f); else preview.textContent = ''; } catch (e) { if (e && e.name === 'AbortError') { preview.textContent = ''; return; } fail(e); } } }, icon('file'), ' Choose from Google Docs'),
      h('p', { class: 'small muted' }, gdocs ? 'Choose the Doc in Google’s picker (you sign in to Google the first time), or select all, copy, and paste it here:' : 'Google doesn’t let an app read a Doc directly, so either download it as Word (above), share it to Vdex from the Docs app on your phone (⋮ → Share & export → Send a copy → Word), or select all, copy, and paste it here:'),
      paste, h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small', onclick: () => { const lines = textToLines(paste.value); lines.length ? show('Pasted script', lines) : fail(new Error('Nothing pasted yet')); } }, 'Use pasted text'),
        navigator.clipboard && navigator.clipboard.readText && h('button', { class: 'btn ghost small imp-clip', type: 'button', onclick: fromClipboard }, icon('clipboard'), ' Paste from the clipboard'))),
    h('button', { class: 'btn ghost small tc-sample', onclick: () => show('Sample script', textToLines(SAMPLE_SCRIPT)) }, 'Try a sample script'),
    preview,
    log && log.script && h('p', { class: 'small muted' }, 'Replacing the script keeps your notes and their quoted lines, but they are no longer pinned to a line.'),
    useBtn);
  const { close } = sheet(log && log.script ? 'Replace script' : 'Add script', body, { dismissOnBackdrop: false });
  // A file dropped anywhere on the sheet is read as if chosen.
  const files = e => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
  body.addEventListener('dragover', e => { if (!files(e)) return; e.preventDefault(); body.classList.add('drop-on'); });
  body.addEventListener('dragleave', e => { if (!body.contains(e.relatedTarget)) body.classList.remove('drop-on'); });
  body.addEventListener('drop', e => { if (!files(e)) return; e.preventDefault(); body.classList.remove('drop-on'); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  if (preset) readFile(preset);
}

function scriptView(log) {
  const sc = log.script;
  if (!sc) return h('div', { class: 'empty' }, h('p', null, 'Add the script, then tap any line (or press and hold to select words) to pin a timecode note to it.'), h('button', { class: 'btn primary', onclick: () => openImport(log) }, icon('file'), ' Add script'));
  const byPara = new Map();
  for (const n of log.notes) if (n.para) { if (!byPara.has(n.para)) byPara.set(n.para, []); byPara.get(n.para).push(n); }
  const bar = actionBar(log);
  const body = h('div', { class: 'sc-body' }, sc.paras.map(p => paraEl(log, p, byPara.get(p.id) || [], bar)));
  const paraOf = node => (node && (node.nodeType === 1 ? node : node.parentNode))?.closest?.('.sc-para');
  const onSel = () => { // press-and-hold selection inside a line becomes the target
    const s = document.getSelection(); if (!s || !s.rangeCount || s.isCollapsed) return;
    const r = s.getRangeAt(0), startEl = paraOf(r.startContainer), endEl = paraOf(r.endContainer);
    if (!startEl || !body.contains(startEl)) return;
    const p = sc.paras.find(x => x.id === startEl.dataset.id); if (!p) return;
    const textEl = startEl.querySelector('.sc-text');
    let start = offsetIn(textEl, r.startContainer, r.startOffset);
    let end = endEl === startEl ? offsetIn(textEl, r.endContainer, r.endOffset) : p.text.length;
    if (start == null || end == null) return;
    if (end < start) [start, end] = [end, start];
    if (end === start) return;
    S.target = { para: p.id, start, end, quote: quoteOf(p, start, end) };
    body.querySelectorAll('.sc-para.sel').forEach(x => x.classList.remove('sel'));
    bar.set(S.target);
  };
  document.addEventListener('selectionchange', onSel);
  S.cleanupScript = () => { document.removeEventListener('selectionchange', onSel); bar.stop(); };
  bar.set(S.target);
  return h('div', { class: 'script' },
    h('div', { class: 'card-row sc-head' },
      h('div', { class: 'muted small' }, `${sc.name} · ${sc.paras.length} lines · ${log.notes.filter(n => n.para).length} marks`),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', onclick: () => openImport(log) }, 'Replace'), h('button', { class: 'btn ghost small', onclick: () => { setScript(log, null); S.target = null; } }, 'Remove'))),
    body, bar.el);
}

// Character offset of a DOM point within a line, ignoring the timecode badges rendered inside it.
function offsetIn(root, node, offset) {
  if (!root.contains(node)) return null;
  const r = document.createRange(); r.setStart(root, 0); r.setEnd(node, offset);
  const frag = r.cloneContents(); frag.querySelectorAll('.sc-badge').forEach(b => b.remove());
  return frag.textContent.length;
}

function paraEl(log, p, notes, bar) {
  const selected = S.target && S.target.para === p.id && S.target.start == null;
  const whole = notes.filter(n => n.start == null), ranged = notes.filter(n => n.start != null);
  const el = h('div', { class: `sc-para kind-${p.kind}` + (p.dir ? ' dir' : '') + (selected ? ' sel' : ''), 'data-id': p.id, id: 'sc-' + p.id, role: 'button', tabindex: '0', 'aria-pressed': String(!!selected), 'aria-label': quoteOf(p) },
    whole.length > 0 && h('div', { class: 'sc-gutter' }, whole.map(n => badge(log, n))),
    h('div', { class: 'sc-text' }, segments(log, p, ranged)));
  // Chosen or not is asked at the tap (S.target as it is now), not remembered from when the line was drawn.
  const pick = () => {
    const was = !!S.target && S.target.para === p.id && S.target.start == null;
    S.target = was ? null : { para: p.id, quote: quoteOf(p) };
    el.parentNode.querySelectorAll('.sc-para').forEach(x => { x.classList.toggle('sel', x === el && !was); x.setAttribute('aria-pressed', String(x === el && !was)); });
    bar.set(S.target);
  };
  el.addEventListener('click', e => {
    if (e.target.closest('.sc-badge')) return;
    const s = document.getSelection(); if (s && !s.isCollapsed) return; // the user is selecting words
    pick();
  });
  // From the keyboard, as a tap; and the focus goes to Mark, which by Tab is as many presses away as there are lines
  // left in the script. Mark gives it back to the line (commit, and draw above), so the next line is one Tab on.
  el.addEventListener('keydown', e => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); if (S.target) bar.el.querySelector('.actions .btn:not([disabled])')?.focus(); } });
  return el;
}

// Split a line into plain and highlighted runs so overlapping marks still render.
function segments(log, p, ranged) {
  const text = p.text;
  if (!ranged.length) return [text];
  const pts = new Set([0, text.length]);
  ranged.forEach(n => { pts.add(Math.min(n.start, text.length)); pts.add(Math.min(n.end, text.length)); });
  const b = [...pts].sort((x, y) => x - y), out = [];
  for (let i = 0; i < b.length - 1; i++) {
    const a = b[i], z = b[i + 1];
    ranged.filter(n => n.start === a).forEach(n => out.push(badge(log, n)));
    const covered = ranged.some(n => n.start <= a && n.end >= z);
    out.push(covered ? h('mark', { class: 'sc-mark' }, text.slice(a, z)) : text.slice(a, z));
  }
  return out;
}

const badge = (log, n) => h('button', { class: 'sc-badge tc-mono' + (n.id === S.lastAdded ? ' pop-in' : ''), type: 'button', title: n.text || 'Timecode mark', 'aria-label': `Mark at ${n.frames == null ? 'unsynced' : fmt(n.frames, log)}${n.text ? ': ' + n.text : ''}`, onclick: () => editNote(log, n) }, n.frames == null ? '--' : fmt(n.frames, log));

function actionBar(log) {
  const { sync } = settings(log);
  const info = h('div', { class: 'sc-target small grow' });
  const live = h('span', { class: 'tc-mono tc-stamp' });
  const markBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => doMark('') }, icon('stamp'), ' Mark');
  const noteBtn = h('button', { class: 'btn ghost', disabled: true, onclick: () => markWithNote() }, icon('notes'), ' Mark + note');
  // The prompter from this line (a pickup), and a change to the line's words.
  const fromBtn = h('button', { class: 'btn ghost sc-prompt', disabled: true, onclick: () => { const t = S.target; if (t) prompter().then(m => m.openPrompter(log.id, { from: t.para })); } }, icon('prompter'), ' Prompt from here');
  const editBtn = h('button', { class: 'btn ghost sc-edit', disabled: true, onclick: () => { const t = S.target; if (t) editLine(log.id, t.para); } }, icon('edit'), ' Edit line');
  const tick = () => { live.textContent = sync ? nowTc(log) : 'not synced'; };
  const set = t => {
    if (!t) info.replaceChildren(h('span', { class: 'muted' }, 'Tap a line, or press and hold to select words, then Mark.'));
    else info.replaceChildren(t.start != null ? '“' : '¶ ', h('b', null, t.quote), t.start != null ? '”' : '');
    markBtn.disabled = noteBtn.disabled = fromBtn.disabled = editBtn.disabled = !t;
  };
  const commit = (t, frames, text) => {
    // Marked from the bar: the line has the focus again once the page is drawn, so from the keyboard the next line is
    // one Tab on. After a tap or a click on Mark the page is not scrolled for it: someone reading ahead in the script
    // while the take runs stays where they are, not back at the line they marked.
    S.target = null; document.getSelection()?.removeAllRanges(); S.focusPara = el.contains(document.activeElement) ? t.para : null; S.focusQuiet = byPointer;
    pushNote(log, { id: uid(), frames, text, at: new Date().toISOString(), para: t.para, start: t.start, end: t.end, quote: t.quote });
    haptic(20); announce(`Marked ${frames == null ? 'unsynced' : fmt(frames, log)}`);
  };
  const doMark = text => { const t = S.target; if (t) commit(t, nowFrames(log), text); };
  const markWithNote = () => {
    const t = S.target; if (!t) return;
    const frames = nowFrames(log); // the moment you tapped, not when you finish typing
    const ta = h('textarea', { rows: 3, placeholder: 'What happened here?', 'aria-label': 'Note' });
    const { close } = sheet('Mark + note', h('div', { class: 'stack' },
      h('div', { class: 'small muted' }, 'At ', h('b', { class: 'tc-mono' }, frames == null ? 'unsynced' : fmt(frames, log)), ' · ', t.start != null ? `“${t.quote}”` : `¶ ${t.quote}`),
      ta,
      h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { const text = ta.value.trim(); close(); commit(t, frames, text); } }, 'Save'))), { dismissOnBackdrop: false });
    setTimeout(() => ta.focus(), 50);
  };
  tick(); const iv = setInterval(tick, 250);
  const el = h('div', { class: 'sc-bar' }, h('div', { class: 'card-row' }, info, live), h('div', { class: 'actions' }, markBtn, noteBtn, fromBtn, editBtn));
  // A line reached by Tab is scrolled clear of the bar (.sc-para's scroll-margin-bottom in styles.css) by the bar's own
  // height, which grows when its four buttons wrap: a third row on a phone 360 px wide, more at a larger text size.
  const fit = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { const box = el.parentElement; if (box && el.offsetHeight) box.style.setProperty('--sc-bar-h', el.offsetHeight + 'px'); }) : null;
  if (fit) fit.observe(el);
  // Escape on the bar lets the chosen line go and gives it the focus back: from the keyboard, the way back to a line that Enter chose
  let byPointer = false; // whether the bar was last pressed with a finger or the mouse, or with a key
  el.addEventListener('pointerdown', () => { byPointer = true; });
  el.addEventListener('keydown', e => { byPointer = false; if (e.key !== 'Escape' || !S.target || S.target.start != null) return; const line = document.getElementById('sc-' + S.target.para); if (!line) return; e.preventDefault(); line.click(); line.focus(); });
  return { el, set, stop: () => { clearInterval(iv); if (fit) fit.disconnect(); } };
}

function jumpTo(log, n) {
  if (!n.para) return toast('This note is no longer pinned to a line');
  S.view = 'script'; S.target = null; if (!WIDE.matches) S.redraw();
  const el = document.getElementById('sc-' + n.para);
  if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1500); }
}

function editNote(log, n) {
  const ta = h('textarea', { rows: 3, value: n.text || '', 'aria-label': 'Note text' });
  const { close } = sheet('Note', h('div', { class: 'stack' },
    h('div', { class: 'card-row' },
      h('button', { class: 'tc-badge tc-mono', type: 'button', onclick: () => { close(); editStamp(log, n); } }, n.frames == null ? 'unsynced' : fmt(n.frames, log)),
      n.quote && h('span', { class: 'muted small grow' }, n.start != null ? `“${n.quote}”` : `¶ ${n.quote}`)),
    ta,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn danger', onclick: () => { close(); deleteNote(log, n); } }, 'Delete'),
      h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { const v = ta.value.trim(); close(); update(d => { const l = d.logs.find(x => x.id === log.id); const m = l && l.notes.find(x => x.id === n.id); if (m) { m.text = v; m.upd = Date.now(); } }); } }, 'Save'))), { dismissOnBackdrop: false });
  setTimeout(() => ta.focus(), 50);
}

/* ------------------------------ device link ------------------------------ */
// While linked, the open log is kept identical on both devices: every change is sent, the receiver merges.
// A script's revision: when it was imported, or last changed on set (editLine).
const revOf = sc => (sc ? sc.rev || sc.imported || 'x' : null);
const wire = log => { const { script, ...rest } = log; return { ...rest, scriptRev: revOf(script) }; };
let lastSent = '';
function maybeSend() {
  const log = current();
  if (!log || link.link.status !== 'connected') return;
  const w = JSON.stringify(wire(log));
  if (w === lastSent) return;
  lastSent = w; link.send({ t: 'log', log: wire(log) });
}
subscribe(maybeSend);
link.onChange(l => { if (l.status === 'connected') { lastSent = ''; maybeSend(); } });
link.onMessage(m => {
  if (m.t === 'log') {
    const inc = m.log, mine = byId('logs', inc.id);
    if (db.deleted[inc.id] > (Number(inc.updatedAt) || 0)) return; // deleted here on purpose
    const { scriptRev, ...rest } = inc;
    const merged = mine ? mergeLog(mine, { ...rest, script: undefined }) : { ...rest, script: null };
    const theirScriptWins = !mine || (Number(inc.scriptAt) || 0) > (Number(mine.scriptAt) || 0);
    if (theirScriptWins) {
      if (scriptRev == null) merged.script = null;
      else if (!merged.script || revOf(merged.script) !== scriptRev) link.send({ t: 'script?', id: inc.id });
    }
    // (put in with the times it carries: store.js update(), keepTimes)
    if (!mine) {
      update(d => { d.logs.push(merged); }, { keepTimes: true });
      const cur = current(), fresh = !cur || (!cur.notes.length && !cur.sync);
      if (fresh) { S.id = merged.id; S.view = 'notes'; S.peerLog = null; keepLog(merged.id); S.redraw(); toast(`Following “${merged.title}” from ${link.link.peer?.name || 'the linked device'}`); }
      else { S.peerLog = merged.id; S.redraw(); }
      return;
    }
    if (JSON.stringify(merged) !== JSON.stringify(mine)) update(d => { const i = d.logs.findIndex(x => x.id === inc.id); if (i >= 0) d.logs[i] = merged; }, { keepTimes: true });
    if (current() && current().id !== inc.id && S.peerLog !== inc.id) { S.peerLog = inc.id; S.redraw(); }
  } else if (m.t === 'script?') {
    const l = byId('logs', m.id); if (l) link.send({ t: 'script', id: m.id, script: l.script || null });
  } else if (m.t === 'script') {
    update(d => { const l = d.logs.find(x => x.id === m.id); if (l) l.script = m.script; });
  }
});

// The teleprompter's messages over the link (js/prompter.js): a linked device asking this one to show the prompter,
// driving it, or following it as its remote.
link.onMessage(m => { if (m && typeof m.t === 'string' && m.t.startsWith('pr-')) prompter().then(p => p.fromLink(m)).catch(() => {}); });

function openLink(log) {
  const body = h('div', { class: 'stack' });
  let scan = null, myCode = '', closeSheet = () => {}, began = false; // began: this sheet started the link that is under way
  const cleanup = () => { scan && scan.stop(); scan = null; };
  const state = h('div', { class: 'link-state' });
  const codeBox = h('div', { class: 'stack' });
  const pasteBox = (label, onCode) => {
    const ta = h('textarea', { rows: 2, placeholder: 'VDEX…', 'aria-label': label, spellcheck: false });
    return h('div', { class: 'stack' }, ta, h('button', { class: 'btn ghost small', onclick: () => onCode(ta.value) }, label));
  };
  const showCode = async code => {
    myCode = code;
    codeBox.replaceChildren(
      h('div', { class: 'link-code', html: await qrSvg(code), role: 'img', 'aria-label': 'Link code as a QR code' }),
      h('div', { class: 'link-text' }, code),
      h('div', { class: 'actions center' }, h('button', { class: 'btn ghost small', onclick: async () => { try { await navigator.clipboard.writeText(code); toast('Copied'); } catch { toast('Select the code and copy it'); } } }, 'Copy code')));
  };
  const fail = e => { toast(e.message || String(e)); };
  const startScan = (kind, onCode, hint) => {
    cleanup();
    scan = scanner(async code => { try { await onCode(code); } catch (e) { fail(e); draw(); } }, { hint });
    codeBox.replaceChildren(scan.el, pasteBox('Use pasted code', async c => { try { await onCode(c); } catch (e) { fail(e); } }));
  };

  // Flows: A shows a code → B scans it and shows a reply → A scans the reply.
  const flowShow = async () => {
    try { began = true; cleanup(); draw(); state.textContent = 'Preparing code…'; await showCode(await link.createOffer()); state.textContent = 'Step 1 of 2: on the other device tap Link device → Scan a code, and scan this.'; 
      codeBox.append(h('button', { class: 'btn primary', onclick: () => { state.textContent = 'Step 2 of 2: scan the reply code the other device is showing.'; startScan('A', async c => { await link.acceptAnswer(c); state.textContent = 'Connecting…'; }, 'Scan the reply code'); } }, 'Next: scan the reply'));
    } catch (e) { fail(e); }
  };
  const flowScan = () => {
    began = true; draw();
    state.textContent = 'Scan the code shown on the first device.';
    startScan('O', async c => { state.textContent = 'Preparing reply…'; await showCode(await link.acceptOffer(c)); state.textContent = 'Now scan this reply code with the first device (Next: scan the reply).'; }, 'Scan the first device’s code');
  };
  const draw = () => {
    const l = link.link;
    body.replaceChildren();
    if (l.status === 'connected') {
      const off = l.offset == null ? null : l.offset;
      body.append(...nodes(
        h('div', { class: 'link-state pop-in', 'data-s': 'connected' }, `Linked to ${l.peer?.name || 'device'}`),
        h('p', { class: 'small muted', style: 'text-align:center' }, off == null ? 'Measuring clocks…' : `Clocks differ by ${(off / 1000).toFixed(3)} s (measured to ±${Math.ceil((l.rtt || 0) / 2)} ms); stamps are corrected automatically.`),
        h('p', { class: 'small muted' }, 'The open log, its sync, Roll/Cut and every note now stay identical on both devices while the link is up. Close the app on either side and the link drops; the cloud copy carries on.'),
        h('button', { class: 'btn ghost', onclick: () => { link.unlink(); } }, 'Unlink')));
      return;
    }
    body.append(...nodes(
      l.error && h('div', { class: 'warn' }, l.error),
      h('p', { class: 'small muted' }, 'Links this device directly to another one running Vdex on the same Wi‑Fi or hotspot, with no account and no internet needed. One device shows a code, the other scans it, then they swap.'),
      state, codeBox,
      // A link begun in a sheet that was since closed has lost its code with that sheet: it can only be started again.
      !began && l.status !== 'idle' && h('p', { class: 'small muted link-again' }, 'The link started earlier was not finished. Start again:'),
      (l.status === 'idle' || !began) && h('div', { class: 'actions center' },
        h('button', { class: 'btn primary', onclick: flowShow }, 'Show a code'),
        h('button', { class: 'btn ghost', onclick: flowScan }, 'Scan a code')),
      began && l.status === 'offering' && !scan && h('p', { class: 'small muted' }, 'Code shown. Scan it with the other device, then tap “Next: scan the reply”.'),
      began && l.status === 'answering' && h('p', { class: 'small muted' }, 'Waiting for the first device to scan the reply…')));
  };
  draw();
  // The sheet follows the link: linked, and unlinked again (by Unlink here, by the other device, or a lost connection),
  // when the step and the code of the attempt before go too.
  const unsub = link.onChange(l => { if (l.status === 'connected') { cleanup(); draw(); toast('Devices linked'); } else if (l.status === 'idle') { cleanup(); began = false; state.textContent = ''; codeBox.replaceChildren(); draw(); } });
  const sh = sheet('Link another device', body, { dismissOnBackdrop: false, onClose: () => { cleanup(); unsub(); } });
  closeSheet = sh.close;
}
