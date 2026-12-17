// Vdex for Organisations: the Team page's "Keeping" card (idea 25). Every member sees how long the team's server keeps
// chat messages, files and archived bookings' notes; the admin chooses, and the choice is sent signed by the admin's
// device (POST …/keep). The server deletes what is older from the team's alarm, by the times it holds; it opens
// nothing. Loaded by js/pages/team.js with import() only, while a team is open.
import { h, toast } from '../util.js';
import { KEEP } from './proto.js';

const span = d => (!d ? 'while the team exists' : d % 365 === 0 ? (d / 365 === 1 ? '1 year' : d / 365 + ' years') : d + ' days');
const ROWS = [
  ['chat', 'Chat messages', 'chatDays', 'after they were last written'],
  ['files', 'Photos and files in chats', 'filesDays', 'after they were sent'],
  ['arch', 'Notes of archived bookings', 'archDays', 'after the booking was archived'],
  ['act', 'The activity log (admins only)', 'actDays', 'after they were written'], // (B2, idea 9: js/org/activity.js)
];
const words = k => ROWS.filter(([key]) => k[key] !== undefined).map(([key, label, , after]) => `${label}: ${k[key] ? 'deleted ' + span(k[key]) + ' ' + after : 'kept while the team exists'}.`);

// card(el, team) → destroy(): draws into el, once the team's server has said what it keeps.
export function card(el, team) {
  let dead = false, kept = null, busy = false;
  const box = h('section', { class: 'card org-card org-keep', 'aria-labelledby': 'org-keep-h' });
  const draw = () => {
    if (dead) return;
    const admin = team.can('admin');
    box.replaceChildren(h('h2', { id: 'org-keep-h' }, 'Keeping'));
    if (!kept) { box.append(h('p', { class: 'muted small' }, 'How long the team keeps its chats and files shows here when the team’s server can be reached.')); return; }
    box.append(...words(kept).map(w => h('p', { class: 'small org-keep-line' }, w)));
    if (!admin) return;
    const pick = {};
    const rows = ROWS.filter(([key]) => kept[key] !== undefined).map(([key, label, choices]) => { pick[key] = h('select', { 'aria-label': label, 'data-keep': key, disabled: busy }, KEEP[choices].map(d => h('option', { value: String(d), selected: d === kept[key] }, d ? 'Delete after ' + span(d) : 'Keep while the team exists'))); return h('label', { class: 'small org-keep-row' }, label + ' ', pick[key]); });
    const save = async () => {
      const set = { chat: Number(pick.chat.value), files: Number(pick.files.value), arch: Number(pick.arch.value), ...(pick.act ? { act: Number(pick.act.value) } : {}) };
      busy = true; draw();
      try { kept = await team.admin.keeping(set); toast('Saved. Older chats and files are deleted from the team’s server within a day.'); } catch (e) { toast('Not saved: the team’s server could not be reached. Try again.'); }
      busy = false; draw();
    };
    box.append(...rows, h('p', { class: 'muted small' }, 'What is deleted goes from the team’s server for everyone, and cannot be brought back. Devices keep what they already have. Archive or download first what you need.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', disabled: busy, 'data-keep-save': '', onclick: save }, 'Save')));
  };
  const load = async () => { try { const k = await team.keeping(); if (k) { kept = k; draw(); } } catch (e) { console.warn('org:', e); } };
  el.append(box); draw(); load();
  return () => { dead = true; box.remove(); };
}
