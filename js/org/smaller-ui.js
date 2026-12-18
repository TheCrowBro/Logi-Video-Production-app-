// Vdex for Organisations: Make smaller's two choices on screen (docs/organisations-design.md §9.6.1). levelRow(): the
// team's level, in Team settings (the admin's). levelPick(): one message's level, in the composer, starting at the
// team's. The work itself is in smaller.js and image.js.
import { h, toast } from '../util.js';
import { SMALLER_LEVELS } from './proto.js';

export const LEVEL_WORDS = Object.freeze({
  standard: 'Standard: smallest, for sharing',
  high: 'High: finer, up to 4,096 px',   // (LEVEL.high.edge: a 48 MP photo is drawn smaller)
  original: 'Original: every file as it was',
});
const options = value => SMALLER_LEVELS.map(l => h('option', { value: l, selected: l === value }, LEVEL_WORDS[l]));

// The team's level, for the admin. → a row for Team settings.
export function levelRow(team, redraw) {
  const now = team.smaller;
  const sel = h('select', { id: 'org-smaller', 'aria-describedby': 'org-smaller-hint' }, options(now));
  sel.addEventListener('change', async () => {
    const want = sel.value; sel.disabled = true;
    try {
      if (!team.gate()) { sel.value = team.smaller; return; }
      await team.admin.smaller(want);
      toast(want === 'original' ? 'Photos and files now go as they are.' : `Photos and files are now made smaller at ${want === 'high' ? 'High' : 'Standard'}.`);
      redraw();
    } catch (e) { sel.value = team.smaller; toast('The level was not changed: ' + ((e && e.message) || e)); } finally { sel.disabled = false; }
  });
  return h('div', { class: 'org-setting org-smaller' }, h('div', { class: 'field wide' }, h('label', { for: 'org-smaller' }, 'Make photos and files smaller'), sel),
    h('p', { class: 'muted small', id: 'org-smaller-hint' }, 'Before anything is sent, each photo is made as small as it can be while it still looks the same at this level, and other files are packed without losing a byte. Where a photo was taken is left out. Original keeps every file untouched, so it uses the most of the team’s storage. Anyone can choose another level for one message.'));
}
// One message's level, in the composer. onchange(level).
let uid = 0;
export function levelPick(value, onchange) {
  const id = 'org-level-' + ++uid, sel = h('select', { id, onchange: e => onchange(e.target.value) }, options(value));
  return h('div', { class: 'org-level small' }, h('label', { for: id }, 'Send at'), sel,
    h('span', { class: 'muted' }, 'Original keeps what the camera wrote into a photo, such as where it was taken; the other levels leave that out.'));
}
// B5c (§15.20): for a message with a video, whether its videos go as filmed or as review copies made on this device
// (1080p). As filmed unless the person chooses otherwise; `only`: every video in the message is too large to go as
// filmed, so only review copies can go; `some`: one is, and the choice is for the others (a video over 200 MB always
// goes as a copy, whatever is chosen). onchange(true | false). Shown only where this device can make one (canReview()).
export const canReview = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof VideoFrame === 'function' && typeof OffscreenCanvas === 'function';
export function reviewPick(value, only, onchange, some = false) {
  const id = 'org-review-' + ++uid, hint = id + '-hint';
  const sel = h('select', { id, 'aria-describedby': hint, disabled: only, onchange: e => onchange(e.target.value === 'review') },
    h('option', { value: 'original', selected: !value && !only }, 'Original video, as filmed'), h('option', { value: 'review', selected: !!value || only }, 'Review copy, 1080p'));
  return h('div', { class: 'org-level org-review small' }, h('label', { for: id }, 'Videos'), sel,
    h('span', { class: 'muted', id: hint }, only ? 'A video over 200 MB can only go as a review copy: a smaller 1080p copy made on this device. Your original is not changed.'
      : some ? 'A video over 200 MB can only go as a review copy; this choice is for the other videos. A review copy is a much smaller 1080p copy made on this device. Your originals are never changed.'
        : 'A review copy is a much smaller 1080p copy made on this device, for watching and notes. Your original is never changed.'));
}
