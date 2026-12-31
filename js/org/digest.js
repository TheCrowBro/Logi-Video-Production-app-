// Vdex for Organisations: the Team page's "Email summary" card (idea 19). Each member may have the team's server email
// them once a day or once a week, saying only how many new messages, changes in Bookings and new files there are since
// the last one: never a word of them. Off unless the member turns it on here; every email turns it off in one click.
// Offered only while the service sends summaries (the server's `open`): otherwise the card is hidden, or, for a member
// who turned it on before, shows only how to turn it off. Loaded by js/pages/team.js with import() only, while a team
// is open.
import { h, toast } from '../util.js';

const WORDS = { off: 'Off', daily: 'Once a day', weekly: 'Once a week' };

// card(el, team) → destroy()
export function card(el, team) {
  let dead = false, d = null, busy = false, failed = false;
  const box = h('section', { class: 'card org-card org-digest', 'aria-labelledby': 'org-digest-h' });
  const draw = () => {
    if (dead) return;
    box.hidden = d ? !d.open && d.how === 'off' : !failed; // not offered while Vdex sends none (nor before the server says)
    box.replaceChildren(h('h2', { id: 'org-digest-h' }, 'Email summary'),
      h('p', { class: 'muted small' }, 'An email to your sign-in address that says only how many new messages, changes in Bookings and new files there are in what you can see, since the last one. Never what they say.'));
    if (!d) { box.append(h('p', { class: 'muted small' }, 'This shows when the team’s server can be reached.')); return; }
    const pick = h('select', { 'aria-label': 'Email summary', 'data-digest': '', disabled: busy, onchange: () => save(pick.value) }, Object.keys(WORDS).filter(k => d.open || k === 'off' || k === d.how).map(k => h('option', { value: k, selected: k === d.how }, WORDS[k])));
    box.append(h('label', { class: 'small org-digest-row' }, 'Email summary ', pick));
    if (!d.open && d.how !== 'off') box.append(h('p', { class: 'muted small org-digest-closed' }, 'Vdex is not sending summaries just now. Yours starts when it does.'));
  };
  const save = async how => {
    busy = true; draw();
    try { d = (await team._.req('digest', { body: { how } })).digest; toast(how === 'off' ? 'The email summary is off.' : `You will get an email summary ${how === 'daily' ? 'once a day' : 'once a week'} when there is something new.`); }
    catch (e) { if (e && e.code === 'digest-off') { toast('Vdex is not sending email summaries just now.'); d = { ...d, open: false }; } else toast('Not saved: the team’s server could not be reached. Try again.'); }
    busy = false; draw();
  };
  const load = async () => { try { d = (await team._.req('digest', { quiet: true })).digest; draw(); } catch (e) { failed = true; draw(); /* offline: the card says so */ } };
  el.append(box); draw(); load();
  return () => { dead = true; box.remove(); };
}
