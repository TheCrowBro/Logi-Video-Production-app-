// Vdex for Organisations: Scan, to find a gear item by its label and check it in or out (B3a, idea 16;
// docs/organisations-design.md §15.9). The camera is asked for only when Use the camera is tapped, and stops when the
// sheet closes or a code is read. It reads the QR with the browser's own BarcodeDetector where there is one, otherwise
// with the decoder Vdex already has for shared links (js/qr.js, vendor/jsQR.js, loaded only then); a short code can
// always be typed instead. The pictures are read on this device and never kept or sent anywhere. The code is looked
// up in the copy of the team's gear on this device, so a scan works offline; a check-in or check-out made then waits
// in the outbox, as every change does (§8.8). Scanned while a booking's gear list is open (js/gear-list.js), the item
// is ticked on that list as a tap ticks it. Loaded only when Scan is pressed.
import { h, sheet, toast } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { css } from './where.js';
import * as C from './checkout.js';
import { outWords, outSheet, checkInNow, conditionWords } from './gear-ops.js';

// The camera, read with BarcodeDetector where the browser has it, else with jsQR. → { el, stop }
async function camera(onText, status) {
  if (typeof window.BarcodeDetector === 'function') {
    let formats = ['qr_code']; try { if (window.BarcodeDetector.getSupportedFormats) formats = (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code') ? ['qr_code'] : []; } catch { /* asked as is */ }
    if (formats.length) {
      const video = h('video', { autoplay: true, playsInline: true, muted: true, class: 'cam' });
      let stream = null, done = false, timer = 0;
      const stop = () => { done = true; clearTimeout(timer); if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
      (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (done) { stop(); return; }
          video.srcObject = stream;
          const det = new window.BarcodeDetector({ formats });
          const look = async () => {
            if (done) return;
            try { const found = await det.detect(video); const v = found && found[0] && found[0].rawValue; if (v && !done) { stop(); onText(v); return; } } catch { /* not ready yet */ }
            timer = setTimeout(look, 200);
          };
          look();
        } catch (e) { status.textContent = 'The camera could not be used (' + (e.message || e.name) + '). Type the code instead.'; }
      })();
      return { el: h('div', { class: 'scan' }, h('div', { class: 'cam-wrap scan-wrap' }, video, h('div', { class: 'scan-reticle', 'aria-hidden': 'true' }))), stop };
    }
  }
  const { scanner } = await import('../qr.js');
  return scanner(onText, { hint: 'Point the camera at the label', instead: 'Type the code instead.' });
}

// Scan: the sheet. `onItem(g)`: what a found item does instead of offering Check in / Check out (a booking's gear list
// ticks it); it answers true when it took the item. → the sheet
export function scanSheet(T, { onItem = null, title = 'Scan' } = {}) {
  css('gear-ops');
  let cam = null, closed = false, opening = 0;
  const result = h('div', { class: 'org-scan-result', 'aria-live': 'polite' });
  const status = h('p', { class: 'muted small org-scan-status' }, 'Scan the label on an item, or type its code.');
  const camSlot = h('div', { class: 'org-scan-cam' });
  const stopCam = () => { if (cam) { cam.stop(); cam = null; } camSlot.replaceChildren(); };
  const box = h('input', { id: 'org-scan-code', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: 'e.g. 7KQ2-M9XD', maxLength: 20 });
  const find = text => { stopCam(); show(T, text, result, { onItem, again }); };
  // The camera takes a moment to open (its decoder may still be loading): the button waits meanwhile, and a camera that
  // opens after the sheet closed, or after another was asked for, is stopped at once.
  const camBtn = h('button', { class: 'btn primary', type: 'button', 'data-scan-camera': '', onclick: async () => {
    if (camBtn.disabled || closed) return;
    stopCam(); status.textContent = 'Point the camera at the label.';
    const mine = ++opening; camBtn.disabled = true;
    try { const c = await camera(find, status); if (closed || mine !== opening) c.stop(); else { cam = c; camSlot.replaceChildren(c.el); } } catch (e) { if (!closed) status.textContent = 'The camera could not be used. Type the code instead.'; }
    if (mine === opening) camBtn.disabled = false;
  } }, 'Use the camera');
  const again = () => { result.replaceChildren(); box.value = ''; box.focus(); };
  const s = sheet(title, h('div', { class: 'stack org-gear-sheet org-scan' },
    status,
    h('div', { class: 'actions' }, camBtn),
    camSlot,
    h('form', { class: 'org-scan-type', onsubmit: e => { e.preventDefault(); find(box.value); } },
      h('div', { class: 'field wide' }, h('label', { for: 'org-scan-code' }, 'Or type the code on the label'), box),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'submit' }, 'Find'))),
    result), { onClose: () => { closed = true; opening++; stopCam(); } });
  return s;
}

// What a code finds in this team, and what can be done with it.
export function show(T, text, el, { onItem = null, again = () => {} } = {}) {
  const code = C.readCode(text), found = code ? C.findByCode(code) : [];
  if (!code) { el.replaceChildren(h('p', { class: 'warn small' }, 'That is not the code of a Vdex label.')); return null; }
  if (!found.length) { el.replaceChildren(h('p', { class: 'warn small' }, `No item of this team has the code ${C.showCode(code)}.`)); return null; }
  const g = found[0];
  if (onItem && onItem(g)) { el.replaceChildren(h('p', { class: 'small', 'data-scan-ticked': g.id }, icon('check'), ` ${g.name} ticked.`), h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: again }, 'Scan another'))); return g; }
  const s = C.stateOf(g), may = C.mayWrite(T), done = () => show(T, code, el, { onItem, again }), cond = conditionWords(g);
  const toMe = async () => { if (!T.gate()) return; const ids = await C.checkOut(T, [g.id], { to: T.me.mid }); if (ids.length) toast(`${g.name} is checked out to you.`); done(); };
  // In repair or retired (B3b): asked first, never forbidden.
  const ask = () => el.replaceChildren(h('div', { class: 'card org-scan-item' }, h('p', { class: 'warn small' }, `${g.name} is ${cond.startsWith('In repair') ? 'in repair' : 'retired'}. Check it out to you all the same?`),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-scan-anyway': '', onclick: toMe }, 'Check out all the same'), h('button', { class: 'btn ghost', type: 'button', onclick: done }, 'Cancel'))));
  el.replaceChildren(h('div', { class: 'card org-scan-item', 'data-scan-item': g.id },
    h('strong', null, g.name), h('p', { class: 'small' + (C.overdue(g) ? ' warn' : ' muted') }, s ? outWords(T, g) : 'In'),
    cond && h('p', { class: 'warn small', 'data-scan-cond': '' }, icon('warn'), ' ' + cond),
    h('div', { class: 'actions' },
      may && s && h('button', { class: 'btn primary', type: 'button', 'data-scan-in': '', onclick: async () => { await checkInNow(T, [g.id]); done(); } }, 'Check in'),
      may && !(s && s.to === T.me.mid) && h('button', { class: s ? 'btn ghost' : 'btn primary', type: 'button', 'data-scan-me': '', onclick: () => (cond ? ask() : toMe()) }, 'Check out to me'),
      may && h('button', { class: 'btn ghost', type: 'button', 'data-scan-to': '', onclick: () => outSheet(T, [g.id], g.name, { onDone: done }) }, 'Check out to…'),
      h('button', { class: 'btn ghost', type: 'button', onclick: again }, 'Scan another')),
    !may && h('p', { class: 'muted small' }, 'You can see who has it; the team’s admins and members with Equipment check gear in and out.')));
  return g;
}
