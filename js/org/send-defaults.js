// Vdex for Organisations: the team's sending defaults (docs/organisations-design.md §15.13), in Team settings (the
// admin's). Which parts are ticked to begin with when anyone in the team sends a booking with Share with crew, and what a
// new call sheet includes. They are kept in team:main `send` (proto.js SEND, sendDefaults), which only an admin's device
// writes and every member's device reads:
// Share with crew starts from them each time it opens in the team (js/crew-link.js, through the shell's 'send-defaults'
// hook), and a call sheet whose parts were never chosen, and that has not been sent, starts from them (js/org/sync.js,
// as the team's bookings are drawn). Each tick is saved when it is changed, and only that tick is written, so two
// admins' devices that each changed another one while offline both keep theirs. Nothing the personal Vdex leaves out of
// a send can be ticked on here: these are the same parts its own sheets offer. Loaded by js/pages/team.js with import()
// only, while a team is open.
import { h, toast } from '../util.js';
import { PARTS } from '../crew-link.js';
import { SEND } from './proto.js';

// A call sheet's parts, as its Include toggles name them (js/callsheet.js), each on unless the admin turns it off.
export const SHEET = [['scenes', 'Scenes from the stripboard', true], ['sun', 'Sunrise, sunset and golden hour', true], ['rules', 'Venue rules', true],
  ['contacts', 'Contacts and who is on set', true], ['kit', 'Kit', true], ['notes', 'Booking notes', true]];

// row(team, redraw) → the setting's part of the Team settings card.
export function row(team, redraw) {
  const now = team.sendDefaults();
  const save = async (part, key, on, box) => {
    box.disabled = true;
    try {
      if (!team.gate()) { box.checked = !on; return; }
      await team.admin.sendDefaults({ [part]: { [key]: on } });
      toast('Saved. Everyone in the team starts from this.');
    } catch (e) { box.checked = !on; toast('Not saved: ' + ((e && e.message) || e)); if (redraw) redraw(); } finally { box.disabled = false; }
  };
  const group = (part, list, title, hint) => h('fieldset', { class: 'org-send-group', 'data-send': part },
    h('legend', null, title),
    h('p', { class: 'muted small' }, hint),
    list.filter(([k]) => SEND[part].includes(k)).map(([k, label, on]) => h('label', { class: 'check small' },
      h('input', { type: 'checkbox', checked: typeof now[part][k] === 'boolean' ? now[part][k] : on, 'data-send-part': part + '.' + k, onchange: e => save(part, k, e.target.checked, e.target) }),
      h('span', null, label))));
  return h('div', { class: 'org-setting org-send-defaults' },
    h('p', { class: 'muted small' }, 'What is ticked to begin with when anyone in the team sends a booking. They can still change the ticks for one send. Prices, rates, budgets, quotes, invoices and kit values are never sent, whatever is ticked.'),
    group('share', PARTS, 'Share with crew', 'The parts of the link that are ticked each time Share with crew opens.'),
    group('sheet', SHEET, 'New call sheets', 'What a new call sheet includes. A call sheet that already has its own choices, or has been sent, keeps them.'));
}
