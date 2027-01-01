// Vdex for Organisations: printable QR labels for the team's gear (B3a, idea 1; docs/organisations-design.md §15.9). Who
// may write the team's gear picks items and prints a sheet of labels from the browser's print dialog: on each, a QR
// code, the item's name and its short code. The QR holds only `VXG:` and the item's label code (checkout.js): eight
// random letters that mean nothing without the team's own copy of its gear, never a name, a serial number, a value or
// any key of the team's. An item gets its code the first time a label is printed for it (one write of its record), and
// keeps it, so a label printed again matches the one on the case. The QR generator is the one Vdex already has
// (js/qr.js, vendor/qrcode.js), loaded only here. Loaded only when Labels… is pressed.
import { h, sheet, toast } from '../util.js';
import * as store from '../store.js';
import { css } from './where.js';
import * as C from './checkout.js';

export const QR_PREFIX = 'VXG:';
export const qrText = code => QR_PREFIX + code; // all a label's QR says
const RULES = `#print-root .org-labels,.org-labels{display:grid;grid-template-columns:repeat(auto-fill,minmax(52mm,1fr));gap:4mm;font:11px sans-serif;color:#000;background:#fff}
.org-label{display:grid;grid-template-columns:22mm 1fr;gap:2mm;align-items:center;border:1px dashed #999;padding:2mm;break-inside:avoid;overflow-wrap:anywhere}
.org-label svg{width:22mm;height:22mm;display:block}.org-label b{display:block;font-size:11px}.org-label code{font:700 12px monospace;letter-spacing:.08em}`;

// The sheet of labels for these items (each must have its code), as an element to print or to look at.
export async function labelsOf(items) {
  const { qrSvg } = await import('../qr.js');
  const cells = [];
  for (const g of items) {
    const code = C.labelOf(g); if (!code) continue;
    const qr = h('div', { class: 'org-label-qr', 'aria-hidden': 'true' }); qr.innerHTML = await qrSvg(qrText(code), { cellSize: 3, level: 'M' });
    cells.push(h('div', { class: 'org-label', 'data-code': code }, qr, h('div', null, h('b', null, String(g.name || 'Item')), h('code', null, C.showCode(code)))));
  }
  return h('div', { class: 'org-labels' }, h('style', null, RULES), cells);
}

// Labels…: pick items (all, or by category), then Print labels.
export function labelSheet(T) {
  if (!C.mayWrite(T)) { toast('Only the team’s admins and members with Equipment can print labels.'); return null; }
  css('gear-ops');
  const gear = [...store.db.gear].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (!gear.length) { toast('Add equipment first.'); return null; }
  const boxes = gear.map(g => h('input', { type: 'checkbox', value: g.id, 'data-label-pick': g.id }));
  const all = h('input', { type: 'checkbox', 'data-label-all': '', onchange: () => { for (const b of boxes) b.checked = all.checked; } });
  const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const ids = boxes.filter(b => b.checked).map(b => b.value);
    if (!ids.length) { toast('Tick the items to print labels for.'); return; }
    if (gear.some(g => ids.includes(g.id) && !C.labelOf(g)) && !T.gate()) return;
    go.disabled = true;
    try {
      const el = await labelsOf(C.ensureLabels(ids));
      const { printElement } = await import('../callsheet.js');
      printElement(el); s.close();
    } catch (e) { toast('The labels could not be made: ' + (e.message || e)); } finally { go.disabled = false; }
  } }, 'Print labels');
  const s = sheet('Print labels', h('div', { class: 'stack org-gear-sheet' },
    h('p', { class: 'muted small' }, 'Each label has a QR code, the item’s name and a short code. The QR code holds only the short code, which means nothing outside your team. Stick it on the item or its case, then Scan finds it.'),
    h('label', { class: 'check org-label-all' }, all, h('span', null, 'All items')),
    h('ul', { class: 'org-gear-list' }, gear.map((g, i) => h('li', null, h('label', { class: 'check' }, boxes[i], h('span', null, g.name, C.labelOf(g) ? h('span', { class: 'muted small' }, ' · ' + C.showCode(C.labelOf(g))) : ''))))),
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Cancel'))), { dismissOnBackdrop: false });
  return s;
}
