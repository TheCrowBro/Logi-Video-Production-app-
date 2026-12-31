// Vdex for Organisations: Settings → Account (docs/organisations-design.md §15.2). js/pages/settings.js draws the
// section only while window.vdexOrg exists (so never while teams are off) and takes its body from
// window.vdexOrg.account(), an element js/org/boot.js hands over at once and this module fills: draw(el).
//
// In no team: "This Vdex is personal", with Start a team (not in the store apps while they may only join) and Join a
// team. In a team: its name, the person's role, which of the two is showing with Switch, Download everything, My
// devices, and Leave team. Either way: Delete my organisation sign-in, which a team's member is refused, with why.
import { h, sheet, toast } from '../util.js';
import * as U from '../util.js';
import { app, mayStart, css, STOPPED as COMPANY } from './where.js';
import { open as openFlow, pending, why, discard } from './first-use.js';
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const inTeam = () => { try { return !!localStorage.getItem('logi-space'); } catch { return false; } };
const act = (label, fn, cls = 'btn ghost') => { const b = h('button', { class: cls, type: 'button', onclick: async () => { if (b.disabled) return; b.disabled = true; try { await fn(); } catch (e) { console.warn('org:', e); toast(why(e)); } finally { b.disabled = false; } } }, label); return b; };
const changed = () => dispatchEvent(new Event('org-change'));

// draw(el): fills, or fills again, the element Settings shows.
export async function draw(el) {
  await css('shell');
  const T = window.vdexTeam;
  if (T) return el.replaceChildren(...(await team(T)).filter(Boolean));
  if (inTeam()) { setTimeout(() => { if (el.isConnected && !window.vdexTeam) draw(el).catch(() => {}); }, 1000); return el.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Your team is still opening on this device.'), forget()); }   // (looked at again: it opens, or it has just been left)
  const waits = await pending();
  el.replaceChildren(...personal(waits, waits === 'out' && await locked()));
  return undefined;
}
// Whatever changes which of these is true (a team opened here, left, removed) draws every Account on the page again.
const drawAll = () => { for (const el of document.querySelectorAll('.org-account')) draw(el).catch(() => {}); };
addEventListener('org-change', () => unpressed(drawAll));   // (not under a press)

const cancelJoin = () => act('Cancel my request', async () => { await (await import('./space.js')).join.cancel(); toast('Your request was cancelled.'); changed(); });
function personal(waits, held) {
  const kids = [h('p', null, 'This Vdex is personal.')];
  if (waits === 'start') kids.push(h('p', { role: 'status' }, 'A team you started is saved on this device and is not on Vdex’s server yet. Vdex finishes starting it when it can reach the server.'),
    h('div', { class: 'actions' }, act('Finish starting it', () => openFlow('start'), 'btn primary'), act('Join a team', () => openFlow('join')), act('Discard this team', askDiscard)));
  else if (waits === 'join') kids.push(h('p', { role: 'status' }, 'This device is waiting to be let in to a team. Vdex tells you when it is in.'),
    h('div', { class: 'actions' }, cancelJoin()));
  else if (waits === 'out') kids.push(h('p', { role: 'status' }, held ? COMPANY('the team you asked to join') : 'This device is waiting to be let in to a team, but its sign-in has ended. Sign in again, so that you can be let in.'),
    h('div', { class: 'actions' }, act('Sign in again', () => openFlow('join'), 'btn primary'), cancelJoin()));
  else kids.push(h('div', { class: 'actions' }, mayStart() ? act('Start a team', () => openFlow('start')) : null, act('Join a team', () => openFlow('join'))));
  kids.push(forget());
  return kids;
}
// A team that was started on this device and has not reached Vdex's server: thrown away on the person's word.
function askDiscard() {
  const s = sheet('Throw away this team?', h('div', { class: 'stack' },
    h('p', null, 'The team you started on this device is thrown away, and Vdex stops trying to send it. Your own Vdex is not touched.'),
    h('p', { class: 'muted small' }, 'If it did reach Vdex’s server after all, the recovery key you wrote down still lets you back in to it.'),
    h('div', { class: 'actions' },
      act('Throw it away', async () => {
        const r = await discard(); s.close();
        // (one that had reached the server is not thrown away: its own start says it is ready, or it is said here)
        if (r === 'gone') toast('The team you started was thrown away.');
        else if (r === 'open') toast('It had already reached Vdex’s server: your team is open.');
        else if (r === 'kept') toast('Nothing was thrown away. Try again.');
        changed();
      }, 'btn danger'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Keep it'))));
}

// The leave that waits for the connection, on this page: kept so that "Stay in the team" can take it back.
let leaving = null;   // { held, name }
// It stops the leave this page asked for, or one held from an earlier start (the engine's leave.cancel()).
async function stay(name) {
  const w = leaving; leaving = null;
  const space = await import('./space.js');
  if (!(await space.leave.cancel())) { if (!w) { toast(`You have left ${name}.`); changed(); } return false; }   // the server had taken it already (this page's own Leave says so)
  toast(`You are still in ${(w && w.name) || name}. The leave was cancelled.`); changed();
  return true;
}

// The primary admin alone deletes the team (B6); an admin besides them can stop being one, and then leave.
const primaryIs = T => T.me.role === 'admin' && (!T.team || !T.team.primary || T.team.primary() === T.me.mid), others = T => !!(T.team && T.team.admins && T.team.admins().length > 1);
async function team(T) {
  const primary = primaryIs(T), role = T.me.role === 'admin' ? (primary && !others(T) ? 'You are its admin.' : primary ? 'You are its primary admin.' : 'You are one of its admins.') : 'You are a member.', on = !!window.logiShell && window.logiShell.tabs().some(t => t.id === 'team');
  const gone = (T.team && T.team._ && T.team._.gone) || '';   // out of the team on this device (shell.js goneWhy())
  const out = h('div', { class: 'org-account-out' });
  // Signed out (shell.js signedOut()): its note offers Sign in again and Remove from this device; a Leave could not be sent.
  let off = false;
  await import('./shell.js').then(m => { off = m.signedOut(); const note = m.outNote(); if (note) out.replaceChildren(note); }).catch(() => {});
  // A leave can wait here (this page, or one held when Vdex was last closed, which goes on by itself at the start).
  let held = false; try { held = await (await import('./space.js')).leave.pending(); } catch { /* none known */ }
  const waits = !!leaving || held;
  return [
    h('p', { class: 'org-account-name' }, h('strong', null, T.name), ' ', h('span', { class: 'muted' }, role)),
    out,
    // While the history alert is up this device cannot sign anything for the team, so it cannot leave it either: the
    // address stays in the team on the server until the admin removes it (§11.7 is a `leave` entry, never only a delete).
    gone === 'alert' ? h('p', { class: 'muted small org-account-stays' }, `You are still in ${T.name} on Vdex’s server. To leave it, Check again first, or ask your admin to remove you.`) : null,
    waits ? h('p', { role: 'status', class: 'org-account-leaving' }, leaving ? `Leaving ${T.name} is waiting for the connection.` : `Leaving ${T.name} is waiting for the connection. You will leave it when the connection is back.`) : null,
    h('div', { class: 'card-row wraps org-showing' }, h('div', null, 'Showing: ', h('strong', null, on ? T.name : 'My Vdex')), act('Switch', () => T.show(on ? 'personal' : 'team'), 'btn ghost small')),
    h('div', { class: 'actions' },
      T.everythingButton(),
      act('My devices', async () => { if (await T.show('team')) import('../pages/team.js').then(m => m.reveal('devices'), () => window.logiGo('team')); }),
      waits ? act('Stay in the team', () => stay(T.name)) : T.me.role === 'admin' || gone || off ? null : act('Leave team', () => leave(T), 'btn danger')),
    T.me.role === 'admin' ? h('p', { class: 'muted small', 'data-admin-leaves': '' }, !primary ? 'To leave, first stop being an admin: Team → Members → your name → Stop being admin.' : (others(T) ? 'To leave, first step down: Team → Members → your name → Step down. ' : 'An admin cannot leave. ') + 'To delete the team: Team → Team settings → Delete this team.') : null,
    forget(),
  ];
}

// Leave team (§11.7): what goes is named, a copy is offered first, and offline the leaving waits for the connection,
// where "Stay in the team" (here, or in Account while it waits) takes it back. T: window.vdexTeam. Exported for the
// Team page's "Leave team…" (js/pages/team.js), so there is one way to leave.
export function leave(T = window.vdexTeam) {
  if (!T) return;
  const name = T.name;
  const said = h('p', { class: 'org-say', role: 'status' });
  const go = act('Leave team', async () => {
    const t = T.team;
    // The history alert came up while this was open: there is no leaving to send, only the copy to remove.
    if (t && t._ && t._.gone) { s.close(); (await import('./shell.js')).removeAsk(); return; }
    // Signed out: nothing can be sent until the device signs in again (known now, or met on the way: nothing was sent).
    if ((await import('./shell.js')).signedOut()) { s.close(); signInFirst(name); return; }
    const space = await import('./space.js'), w = leaving = { held: space.leave(), name };
    const slow = setTimeout(() => { if (leaving === w) said.textContent = 'Could not reach Vdex. You will leave the team when the connection is back. Until then, Stay in the team takes it back.'; }, 8000);
    try { await w.held.done; } catch (e) {
      if (e && e.code === 'cancelled') return;
      if (e && e.code === 'unauthorised') { await space.leave.cancel().catch(() => {}); s.close(); signInFirst(name); return; }
      throw e;
    } finally { clearTimeout(slow); if (leaving === w) leaving = null; }
    s.close();
    // Only a `leave` the server took is a leaving: one that met the alert on its way removed the copy and sent nothing.
    toast(t && t._ && t._.gone === 'alert' ? `${name} was removed from this device. You are still in it on Vdex’s server: ask your admin to remove you.` : `You have left ${name}.`);
    changed();
  }, 'btn danger');
  const s = sheet(`Leave ${name}?`, h('div', { class: 'stack' },
    h('p', null, 'The team’s bookings and chats leave this device. Your own Vdex is not touched.'),
    h('p', { class: 'muted small' }, 'To keep a copy of what you can see in the team, download it first.'),
    h('div', { class: 'actions' }, T.everythingButton()),
    said,
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { s.close(); if (leaving) await stay(name); } }, 'Stay in the team'))), { onClose: () => { if (leaving) changed(); } });
}

// A Leave while this device is signed out of its team: it cannot be sent, so the person is told what to do instead
// (never "start again"); the team's copy stays until they choose.
async function signInFirst(name) {
  const shell = await import('./shell.js');
  if (await locked()) { shell.stoppedSheet(); return; }
  const s = sheet('Sign in again first', h('div', { class: 'stack' },
    h('p', null, `This device is signed out of ${name}, so it cannot leave the team yet. Sign in again, then leave.`),
    h('p', { class: 'muted small' }, shell.noCodeText(name)),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { s.close(); shell.signInAgain(); } }, 'Sign in again'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { s.close(); shell.removeAsk(); } }, `Remove ${name} from this device`),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Not now'))));
}

// Delete my organisation sign-in: what Vdex's server keeps for the address (that it signed in, and its invitations).
// The server wants a fresh code for it, and refuses while the address is in a team.
function forget() {
  return h('div', { class: 'org-forget' }, h('button', { class: 'btn ghost small', type: 'button', onclick: askForget }, 'Delete my organisation sign-in'));
}
// While teams are stopped for maintenance (the server's mode `closed`) leaving a team is a change, so it waits until
// they are back: what someone in a team can do then is the terms' maintenance clause (org-terms.html).
async function stoppedNow() {
  const T = window.vdexTeam; if (T && T.paused) return true;
  try { const s = await (await import('./api.js')).status({ fresh: true }); return !!s && s.mode === 'closed'; } catch { return false; }
}
const STOPPED = role => 'Teams are stopped for maintenance, and leaving a team is a change, so it waits until they are back. ' + (role === 'admin'
  ? 'As its admin you can still delete the team now (Team → Team settings → Delete this team); then you can delete your sign-in.'
  : role ? 'Ask your team’s primary admin to delete the team, or wait until teams are back, leave the team, and then delete your sign-in.'
    : 'Ask the team’s admin to delete the team (an admin can delete it now), or wait until teams are back, leave the team, and then delete your sign-in.');
// The person's company has stopped their access (js/org/api.js signedOutWhy()): they are in the team still, and cannot leave it
// themselves, so whatever needs them out of it first is their admin's to do.
const locked = () => import('./api.js').then(m => m.signedOutWhy() === 'held', () => false);
async function askForget() {
  const T = window.vdexTeam;
  if ((T || inTeam()) && await locked()) { sheet('Delete my organisation sign-in', h('p', null, `${COMPANY(T ? T.name : 'your team')} A team’s member needs their sign-in, so ask your admin to remove you from the team first; then you can delete it.`)); return; }
  if (T || inTeam()) {
    const stopped = await stoppedNow(), role = T ? (T.me.role === 'admin' && !primaryIs(T) ? 'member' : T.me.role) : 'member';
    sheet('Delete my organisation sign-in', h('p', null, stopped ? `You are in ${T ? T.name : 'a team'}. ${STOPPED(role)}` : `You are in ${T ? T.name : 'a team'}, and a team’s member needs their sign-in. Leave the team first; then you can delete it.`)); return;
  }
  const body = h('div', { class: 'org-flow stack' }), said = h('p', { class: 'org-say', role: 'alert' });
  const s = sheet('Delete my organisation sign-in', body, { dismissOnBackdrop: false });
  const run = (btn, fn) => async () => { if (btn.disabled) return; btn.disabled = true; said.textContent = ''; try { await fn(); } catch (e) { console.warn('org:', e); said.textContent = e && e.said ? e.message : e && e.code === 'in-team' && await stoppedNow() ? 'This address is in a team. ' + STOPPED(null) : e && e.code === 'in-team' && only ? 'This address is in a team. Leave it first (Settings → Account). If your company has stopped your access to it, ask your admin to remove you instead.' : why(e); } finally { btn.disabled = false; } };
  const no = text => Object.assign(new Error(text), { said: true });
  let api = null, address = '', only = false;   // only: a sign-in good for deleting alone, so its team is shut to it
  const email = h('input', { id: 'org-forget-email', type: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: false, maxlength: 254 });
  const send = h('button', { class: 'btn primary', type: 'button' }, 'Email me a code');
  send.onclick = run(send, async () => {
    address = email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { email.focus(); throw no('Type the email address you signed in with.'); }
    api = api || await import('./api.js');
    api.signIn.kind = app();
    await api.signIn.start(address, 'forget');
    const code = h('input', { id: 'org-forget-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8 });
    const del = h('button', { class: 'btn danger', type: 'button' }, 'Delete my sign-in');
    del.onclick = run(del, async () => {
      const typed = code.value.replace(/\D/g, '');
      if (typed.length !== 6) { code.focus(); throw no('Type the 6 digits from the email.'); }
      const s1 = await api.signIn.verify(address, typed, 'forget'); only = !!s1.only;
      // (a sign-in good for deleting alone, where the team takes the company's: if nothing is deleted it is of no use, and
      // kept it would leave a device that waits to be let in waiting without a word)
      try { await api.request('authForget', { body: { code: typed } }); } catch (e) { if (s1.only) await api.signOut(); throw e; }
      await api.signOut();
      await (await import('./space.js')).remove();          // what this device kept of it (its sign-in and its keys) goes too
      s.close(); toast('Your organisation sign-in was deleted.');
      dispatchEvent(new Event('org-change'));
    });
    body.replaceChildren(
      h('p', null, `If Vdex holds an organisation sign-in for ${address}, it has emailed a 6-digit code there. It can take a few minutes: check your spam folder too.`),
      h('p', { class: 'muted small' }, 'If no email comes, Vdex holds no organisation sign-in for that address, and there is nothing to delete.'),
      h('div', { class: 'field wide' }, h('label', { for: 'org-forget-code' }, 'The 6-digit code'), code),
      h('div', { class: 'actions' }, del, h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Keep it')), said);
    code.focus();
  });
  body.replaceChildren(
    h('p', null, 'This deletes what Vdex’s server keeps for your address: that it signed in to Vdex for Organisations, and its invitations. Your own Vdex is not touched.'),
    h('p', { class: 'muted small' }, 'One thing stays: a mark that the address has had its free trial, which names no one.'),
    h('div', { class: 'field wide' }, h('label', { for: 'org-forget-email' }, 'Your email address'), email),
    h('div', { class: 'actions' }, send, h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Not now')), said);
  email.focus();
}
