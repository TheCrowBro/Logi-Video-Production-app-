// Vdex for Organisations: the first-use question, starting a team, joining one, and the recovery key's screens
// (docs/organisations-design.md §11, §15.1). Everything here is one sheet whose content changes step by step, so
// Escape and its ✕ always leave the whole thing, and what waits on the server (a start that got no answer, a join
// nobody has let in yet) carries on behind it and at the next start.
//
// The question itself is light: this file, js/org/where.js and a stylesheet. The team's engine (api.js, space.js and
// what they need) is fetched only when someone goes on to start or join.
import { h, sheet, toast } from '../util.js';
import * as store from '../store.js';
import { app, mayStart, maySell, keep, css, STOPPED } from './where.js';

const ASKED = 'vdex-org-asked';
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked storage */ } } };
export const inTeam = () => !!ls.get('logi-space');
let M = null;      // the engine's modules, once fetched
const load = async () => M || (M = await Promise.all([import('./api.js'), import('./space.js'), import('./shell.js'), import('./idb.js'), import('./keys.js'), import('./guides.js')]).then(([api, space, shell, idb, keys, guides]) => ({ api, space, shell, idb, keys, guides })));

/* ------------------------------------------------ words ------------------------------------------------ */
const CONNECT = 'Check the connection and try again.';
const WORDS = {
  offline: 'Vdex could not reach its server. ' + CONNECT, timeout: 'Vdex’s server took too long to answer. ' + CONNECT,
  busy: 'Vdex is busy just now. Wait a minute and try again.', 'busy-day': 'That is as often as this can be done in one day. Try again tomorrow.',
  'mail-cap': 'Vdex has sent all the emails it can for today. Try again tomorrow.',
  codes: 'This internet connection has asked for all the codes it can in one day. Try again on another connection, such as mobile data, or tomorrow.',
  beta: 'Teams are not open to everyone yet, and this address is not on the list.',
  apps: 'A team can’t be started in this app. Start it in Vdex on a computer, then join it here.',
  terms: 'This Vdex is out of date for teams. Close it, open it again so it updates, and try once more.',
  proto: 'This Vdex is out of date for teams. Close it, open it again so it updates, and try once more.',
  code: 'That code is not right. Check the email and type it again.',
  tries: 'That was too many wrong codes. Ask for a new code.',
  'other-team': 'This address is already in a team. Leave it first (Settings → Account).',
  'in-team': 'This address is in a team. Leave it first (Settings → Account).',
  devices: 'You already use this team on 5 devices. Remove one first: Team → My devices, on one of them. Or ask your admin to remove one.',
  'not-invited': 'No invitation was found for this address. They may not have invited you yet. Ask your admin to check the address they typed.',
  expired: 'This invitation has run out. Ask your admin to invite you again.',
  'not-found': 'That invitation is not there any more. Ask your admin to invite you again.',
  seats: 'Every seat of this team is taken. Ask your admin.', 'over-seats': 'This team has more members than seats. Ask your admin.',
  'read-only': 'This team is read-only. Ask your admin.',
  'not-ready': 'Teams are switched off for now. Try again later.', closed: 'Teams are switched off for now. Try again later.',
  unauthorised: 'Your sign-in has run out. Close this and start again.',
  'sso-only': 'Your team now signs in with your company. That code cannot be used.',
  'sso-link': 'You are your team’s primary admin. To add a new device, use an email code.',   // (B6: at a join, the one reason there is; js/org/company-words.js has the rest)
  removed: 'You are no longer in this team.', ended: 'This team has been deleted.',
  banned: 'Vdex’s weekly licence check has stopped this sign-in, after finding it shared four weeks in a row. If that is wrong, reply to support@crowmade.app: a person reads every reply and can lift it.',
};
// companyOnly(e): the team takes the company's sign-in alone, and this was an emailed code (at the code, or a request made with it).
const companyOnly = e => !!e && e.name === 'ApiError' && (e.code === 'sso-only' || (e.code === 'unauthorised' && !!e.body && e.body.why === 'sso'));
// heldOut(e): the person's company has stopped their access to the team (its staff list: cloudflare/org/scim.mjs).
const heldOut = e => !!e && e.name === 'ApiError' && ['removed', 'unauthorised'].includes(e.code) && !!e.body && e.body.why === 'held';
const codesOut = e => e.code === 'busy' && !!e.body && e.body.why === 'codes';   // (everyone behind one internet address together)
// Why something failed, in words with a next step; never a code name alone.
export const why = e => (heldOut(e) && STOPPED()) || (e && e.name === 'ApiError' && WORDS[companyOnly(e) ? 'sso-only' : codesOut(e) ? 'codes' : e.code]) || (e && e.name === 'CacheError' && e.code === 'locked' && 'Unlock Vdex first, then try again.') || 'Vdex could not do that. ' + CONNECT;
const NO_CODES = 'That was the last code for today. A code can take a few minutes: check your spam folder. You can ask again tomorrow.';
const FIRST = 'Vdex needs a connection the first time you set up a team.';

/* ------------------------------------------------ the sheet ------------------------------------------------ */
let flow = null;   // the one flow that is open: { closed: Promise, alive }
function begin(title) {
  let done; const closed = new Promise(r => { done = r; });
  const body = h('div', { class: 'org-flow stack' }), said = h('p', { class: 'org-say', role: 'alert' });
  const F = {
    alive: true, closed, S: {},
    // One step replaces the last: its title is the dialog's name, and the focus goes to its first box, else to the dialog.
    step(name, ...kids) {
      if (!F.alive) return;
      F.sheet.el.setAttribute('aria-label', name); F.sheet.el.querySelector('.sheet-head h2').textContent = name;
      said.textContent = '';
      body.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false), said);
      const first = body.querySelector('input:not([type=checkbox]), textarea');
      if (first) first.focus(); else { F.sheet.el.tabIndex = -1; F.sheet.el.focus({ preventScroll: true }); }
    },
    say(text) { said.textContent = ''; setTimeout(() => { said.textContent = text || ''; }, 30); },
    close() { if (F.alive) F.sheet.close(); },
  };
  F.sheet = sheet(title, body, { dismissOnBackdrop: false, onClose: () => { F.alive = false; if (flow === F) flow = null; done(); } });
  F.sheet.el.classList.add('org-sheet');
  flow = F;
  return F;
}
// A button that does something that takes a while: out of reach meanwhile, and a failure is said under the step.
const act = (F, label, fn, cls = 'btn primary') => {
  const b = h('button', { class: cls, type: 'button', onclick: async () => {
    if (b.disabled) return; b.disabled = true; F.say('');
    try { await fn(); } catch (e) { console.warn('org:', e); F.say(e && e.said ? e.message : why(e)); } finally { b.disabled = false; }
  } }, label);
  return b;
};
const said = text => Object.assign(new Error(text), { said: true });   // a refusal that is already in words
const field = (id, label, input, hint) => { if (hint) input.setAttribute('aria-describedby', id + '-hint'); return h('div', { class: 'field wide' }, h('label', { for: id }, label), input, hint ? h('span', { class: 'muted small', id: id + '-hint' }, hint) : null); };
const onEnter = (input, btn) => input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); btn.click(); } });
const closeBtn = (F, label = 'Close') => h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, label);
// A safety code: five groups of five digits, read out digit by digit.
const codeEl = code => h('p', { class: 'org-code', role: 'img', 'aria-label': 'Safety code: ' + code.replace(/\s+/g, ', ').replace(/\d/g, d => d + ' ') }, code.split(' ').map(g => h('span', { 'aria-hidden': 'true' }, g)));

/* ------------------------------------------------ the question ------------------------------------------------ */
function question(F, apps) {
  const start = mayStart(apps);
  const choice = (name, text, onclick) => h('button', { class: 'card tap org-choice', type: 'button', onclick }, h('strong', null, name), h('span', { class: 'muted' }, text));
  F.step('How will you use Vdex?',
    choice('Personal', 'Your own bookings, crew and equipment, on this device. Vdex as it is.', () => F.close()),
    start ? choice('Organisation', 'A team that shares bookings, with a chat for each one.', () => choose(F, apps))
      : choice('Join a team', 'With an email invitation from a team’s admin: shared bookings, with a chat for each one.', () => signin(F, 'join')));
}
function choose(F, apps) {
  const choice = (name, text, onclick) => h('button', { class: 'card tap org-choice', type: 'button', onclick }, h('strong', null, name), h('span', { class: 'muted' }, text));
  F.step('Organisation',
    choice('Start a team', 'You become its admin. 14 days free.', () => signin(F, 'start')),
    choice('Join a team', 'With an email invitation.', () => signin(F, 'join')),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => question(F, apps) }, 'Back')));
}

/* ------------------------------------------------ signing in ------------------------------------------------ */
const OR_COMPANY = 'Vdex emails you a 6-digit code to check it is yours. If your team signs in with your company, Vdex takes you there instead.';
const NO_CODE_WORKS = 'If the email says to use company sign-in, no code will work for this address.';
// The public guide's part for whoever cannot get in, once it is published: where a company's sign-in failed, or was not offered.
// (Fetched with what signing in needs, so not among the files that somebody in no team fetches.)
const stuck = () => M && M.guides.guideLink(h, M.guides.guideUrl('sso', 'locked-out'), 'Cannot sign in?');
// The address, the organisation terms, and a 6-digit code by email. `purpose`: 'start' | 'join'.
// `text`: something to say first.
function signin(F, purpose, text = '') {
  const S = F.S; S.purpose = purpose;
  const email = h('input', { id: 'org-email', type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: false, value: S.email || '', maxlength: 254 });
  const agree = h('input', { id: 'org-agree', type: 'checkbox' });
  const join = purpose === 'join', send = act(F, join ? 'Continue' : 'Email me a code', async () => {   // (a company's sign-in never starts a team)
    const to = email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { email.focus(); throw said('Type your email address first.'); }
    if (!agree.checked) { agree.focus(); throw said('Tick the box to agree to the terms first.'); }
    let m; try { m = await load(); } catch { throw said(FIRST + ' ' + CONNECT); }
    m.api.signIn.kind = app();
    if (join && await byCompany(F, to)) return;
    await sendCode(F, to);
  });
  onEnter(email, send);
  F.step(purpose === 'start' ? 'Start a team' : 'Join a team',
    h('p', null, purpose === 'start' ? 'First, your email address. Vdex emails you a 6-digit code to check it is yours. You will be the team’s admin.'
      : S.link ? 'Type the email address this link was sent to. ' + OR_COMPANY
        : 'Type the email address your admin invited. ' + OR_COMPANY),
    field('org-email', 'Your email address', email),
    h('label', { class: 'check org-agree' }, agree, h('span', null, 'I agree to the ', h('a', { href: 'org-terms.html', target: '_blank', rel: 'noopener' }, 'Vdex for Organisations terms'), ' and have read its ', h('a', { href: 'org-privacy.html', target: '_blank', rel: 'noopener' }, 'privacy notice'), '.')),
    h('div', { class: 'actions' }, send, closeBtn(F, 'Not now')));
  if (text) F.say(text);
}
// An emailed code to `to`, and the screen that takes it.
async function sendCode(F, to) {
  const m = await load(); m.api.signIn.kind = app();
  const S = F.S, r = await m.api.signIn.start(to, S.purpose);
  S.email = to; S.left = r.left;
  code(F);
}
// The same press asks first whether that address signs in with its company (B6): then js/org/company.js goes on → true.
// Anything but a yes, or a connection that is down, goes on to the emailed code. `asked`: the answer, where it is known.
async function byCompany(F, to, asked) {
  const m = await load(); let r = asked || null, c = null;
  try { if (asked === undefined) r = await m.api.signIn.company.start(to); if (r) c = await import('./company.js'); } catch (e) { if (e && e.code === 'offline') throw e; }
  if (c) { F.S.email = to; c.step(F, r); }
  return !!c;
}
function code(F) {
  const S = F.S, box = h('input', { id: 'org-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8, spellcheck: false });
  const go = act(F, 'Continue', async () => {
    const typed = box.value.replace(/\D/g, '');
    if (typed.length !== 6) { box.focus(); throw said('Type the 6 digits from the email.'); }
    const m = await load();
    try { S.session = await m.api.signIn.verify(S.email, typed, S.purpose); await signedIn(F); } catch (e) { await noCodeHere(F, e); }
  });
  const again = act(F, 'Send a new code', async () => { const m = await load(); const r = await m.api.signIn.start(S.email, S.purpose); S.left = r.left; code(F); F.say(r.left > 0 ? 'A new code is on its way.' : NO_CODES); }, 'btn ghost');
  onEnter(box, go);
  F.step('Check your email',
    h('p', null, `Vdex sent a 6-digit code to ${S.email}. It can take a few minutes: check your spam folder too.`),
    S.purpose === 'join' ? h('p', { class: 'muted small' }, 'If no email comes, there may be no invitation for this address: ask your admin to check the address they typed. ' + NO_CODE_WORKS) : null,
    S.left === 0 ? h('p', { class: 'org-last', role: 'status' }, NO_CODES) : null,
    field('org-code', 'The 6-digit code', box),
    h('div', { class: 'actions' }, go, S.left === 0 ? null : again, h('button', { class: 'btn ghost', type: 'button', onclick: () => signin(F, S.purpose) }, 'Use another address'), S.purpose === 'join' ? stuck() : null));
}

// A code where only the company's sign-in will do: said, with the way there. One for somebody whose company has stopped their
// access: said, and nothing more to press. Any other failure is thrown on.
async function noCodeHere(F, e) {
  if (!companyOnly(e) && !heldOut(e)) throw e;
  const c = await import('./company.js'); if (heldOut(e)) c.stopped(F); else c.only(F);
}

// S.session is this device's sign-in now: on to the team.
async function signedIn(F) {
  const S = F.S;
  // During the beta the licence's status answer says nothing: a device that has signed in keeps the switch itself.
  if (S.mode === 'beta') keep('beta', S.apps);
  try { (await import('./boot.js')).told(); } catch { /* Account shows at the next start */ }
  if (S.purpose === 'start') await afterStart(F); else await afterJoin(F);
}

/* ------------------------------------------------ starting a team ------------------------------------------------ */
const TRIAL = {
  free: 'Your team is free for 14 days.',
  used: 'This address has had its free trial. You can start the team and pay to use it.',
  full: 'All free trials are taken just now. You can start and pay, or try again in a few days.',
};
// In the Google Play and iPhone apps nothing is said about buying but the one sentence of §12.9.
const NOT_HERE = 'This team’s subscription is managed by its admin. It can’t be bought or changed in this app.';
const STORE = { used: 'This address has had its free trial. ' + NOT_HERE, full: 'All free trials are taken just now. ' + NOT_HERE };
// The person's own name, from their profile in their own Vdex; the sample data's stand-in is not one.
const ownName = () => { const n = String(((store.personalDb ? store.personalDb() : {}).profile || {}).name || '').trim(); return n === 'Your Name' ? '' : n; };
async function afterStart(F) {
  const S = F.S, m = await load();
  if (S.session.tid) return already(F);
  if (await m.space.start.pending()) return send(F);            // a start that was sealed and never answered: it goes on
  const c = await m.api.request('teamsCheck', { body: {} });
  if (!mayStart(c.apps)) throw said(WORDS.apps);
  const name = h('input', { id: 'org-name', type: 'text', maxlength: 80, autocomplete: 'organization' });
  const person = h('input', { id: 'org-person', type: 'text', maxlength: 80, autocomplete: 'name', value: ownName() });
  const go = act(F, 'Continue', async () => {
    const n = name.value.trim(); if (!n) { name.focus(); throw said('Give your team a name first.'); }
    const d = await m.space.start.draft({ name: n, email: S.email, person: person.value });
    key(F, d.secret, { confirm: typed => m.space.start.confirm(typed), next: () => send(F), fresh: true });
  });
  // Enter in the first box goes to the second while that is empty: it is seen before the start goes on.
  name.addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); if (name.value.trim() && !person.value.trim()) person.focus(); else go.click(); });
  onEnter(person, go);
  F.step('Name your team',
    h('p', { class: 'org-trial' }, c.trial === 'free' || maySell() ? TRIAL[c.trial] || TRIAL.used : STORE[c.trial] || STORE.used),
    field('org-name', 'Your team’s name', name, 'Your business or crew’s name. Only your team can read it.'),
    field('org-person', 'Your name', person, 'Your team sees it. Leave it empty and they see your email address.'),
    h('div', { class: 'actions' }, go, closeBtn(F, 'Not now')));
}
// This address is in a team already: it can only add this device to that team (§11.2).
function already(F) {
  const s = F.S.session;
  F.step('This address is already in a team',
    h('p', null, 'An address can be in one team. You can add this device to the team it is in.'),
    h('div', { class: 'actions' }, act(F, 'Add this device', () => joinNow(F, { tid: s.tid, mid: s.mid })), closeBtn(F)));
}
// The recovery key, shown once: selectable text in eight groups, with Copy and Print, then typed back (§11.5, §19).
// `confirm(typed)` → { ok } | { ok: false, group }; `next()` when it matched. `fresh`: nothing has been sent yet.
function key(F, secret, o) {
  const groups = secret.split(' ');
  const print = () => { document.body.classList.add('org-print'); const done = () => { document.body.classList.remove('org-print'); removeEventListener('afterprint', done); }; addEventListener('afterprint', done); try { window.print(); } catch { done(); } setTimeout(done, 60e3); };
  F.step('Your recovery key',
    h('p', null, 'This key is the only way back in if you lose every device you use the team on.'),
    h('div', { class: 'org-key', role: 'group', 'aria-label': 'Recovery key, eight groups of four' }, groups.map((g, i) => h('span', { class: 'org-key-group', 'aria-label': `Group ${i + 1}: ${g.split('').join(' ')}` }, g))),
    h('div', { class: 'actions org-noprint' },
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(secret); toast('Recovery key copied'); } catch { toast('Could not copy. Select the key and copy it yourself.'); } } }, 'Copy'),
      h('button', { class: 'btn ghost', type: 'button', onclick: print }, 'Print')),
    h('p', { class: 'warn' }, 'Write it down. Vdex cannot show it again. Without it, losing your devices loses the team’s admin rights for good.'),
    o.fresh ? h('p', { class: 'muted small org-noprint' }, 'Nothing has been sent yet. If you close or reload Vdex now, this key is thrown away and you start again with a new one.') : null,
    h('div', { class: 'actions org-noprint' }, h('button', { class: 'btn primary', type: 'button', onclick: () => typeBack(F, secret, o) }, 'I have written it down')));
}
function typeBack(F, secret, o) {
  const box = h('input', { id: 'org-key-back', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxlength: 80 });
  const go = act(F, 'Check it', async () => {
    const r = await o.confirm(box.value);
    if (!r.ok) { box.focus(); throw said(`Group ${r.group} of 8 is not right. Check it against what you wrote down.`); }
    await o.next();
  });
  onEnter(box, go);
  F.step('Type the recovery key back',
    h('p', null, 'This checks that what you wrote down is right. Any spacing, and capitals or small letters, will do.'),
    field('org-key-back', 'Your recovery key', box),
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => key(F, secret, o) }, 'Show the key again')));
}
// The start is sent, and sent again until the server has answered (§11.5, §11.6): with this sheet open, closed, or at
// the next start. The team's id is made from its first entry, so sending twice can never make two teams.
const HELD = 'Could not reach Vdex. Your team is saved on this device and Vdex will finish starting it when the connection is back.';
let starting = null;   // the one start on its way: { F, done }
async function send(F) {
  const m = await load(), line = h('p', { class: 'org-wait', role: 'status' }, 'Starting your team…');
  F.step('Starting your team', line, h('div', { class: 'actions' }, closeBtn(F)));
  const slow = () => { if (F.alive && starting) line.textContent = HELD; };
  const timer = setTimeout(slow, 8000), off = m.api.on('offline', slow);
  try { await finishStart(m, F); } finally { clearTimeout(timer); off(); }
}
// A refusal that sending the same start again can never turn into a yes: the start is thrown away, so the person can
// start again (under the terms as they now are) or join a team. Not `forbidden` or `unauthorised`: signed in with the
// address the start was made with, it may still go through.
const NEVER = ['terms', 'beta', 'apps', 'ended', 'bad-entry', 'bad-request', 'bad-wrap', 'other-team', 'in-team'];
// (thrown away by the engine's own start.discard(): the start on its way stopped, the draft deleted, and a cache
// with nothing else of a team in it deleted too)
// → true when it was thrown away; false when it had reached the server first (the team is open); null: locked.
const dropDraft = async m => { try { return await m.space.start.discard(); } catch { return null; /* locked: it is looked at again at the next start */ } };
function finishStart(m, F, { atStart = false } = {}) {
  if (starting) { if (F) starting.F = F; return starting.done; }
  const w = starting = { F, done: null, held: m.space.start.send() };
  w.done = w.held.done.then(async t => {
    w.ok = true;
    // Shown at once while its screen is still open. Behind a screen that was closed the person may be typing in their
    // own Vdex, and a team put on show under them would take what they save (§5.6): the switch is there for them
    // instead. At the next start it is shown as the switch would show it, when nothing is open over the app.
    const open = !!(w.F && w.F.alive);
    if (open) { await m.shell.open(t, { front: true }); w.F.close(); }
    const shown = open || (atStart && !w.F && await m.shell.bring(t));
    if (!open && !shown) await m.shell.open(t);
    toast(shown ? `${t.name || 'Your team'} is ready.` : `${t.name || 'Your team'} is ready. Use the switch at the top to open it.`);
  }, async e => {
    if (e && e.code === 'cancelled') return;
    const never = !!(e && e.name === 'ApiError' && NEVER.includes(e.code));
    if (never) { await dropDraft(m); dispatchEvent(new Event('org-change')); }
    const more = never ? ' Nothing of it was kept: you can start a team again, or join one.' : '';
    if (w.F && w.F.alive) w.F.step('Your team could not be started', h('p', { role: 'alert' }, why(e) + more), h('div', { class: 'actions' }, closeBtn(w.F)));
    else toast('Your team could not be started. ' + why(e) + more);
  }).finally(() => { if (starting === w) starting = null; });
  return w.done;
}
// discard() → 'gone' | 'ready' | 'open' | 'kept': Account's "Discard this team": a start that waits for the server is
// stopped and thrown away ('gone'). One that reached the server first is not: this tab's own start then says the team
// is ready ('ready', once it has), or another tab had already opened it ('open'). 'kept': nothing could be done (locked).
export async function discard() {
  const m = await load(), w = starting;
  starting = null;
  const gone = await dropDraft(m);
  if (gone) return 'gone';
  if (gone === null) return 'kept';
  if (w) { await w.done.catch(() => {}); if (w.ok) return 'ready'; }
  return 'open';
}

/* ------------------------------------------------ joining ------------------------------------------------ */
async function afterJoin(F) {
  const S = F.S, s = S.session;
  if (S.link) return joinNow(F, { link: S.link });
  if (s.tid) return joinNow(F, { tid: s.tid, mid: s.mid });                // a member's further device
  const list = s.invitations || [];
  if (!list.length) return F.step('No invitation found', h('p', null, WORDS['not-invited']), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => signin(F, 'join') }, 'Use another address'), closeBtn(F)));
  const until = i => (i.exp ? ` It runs until ${new Date(i.exp).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.` : '');
  if (S.company && list.length === 1) return joinNow(F, list[0]);          // (the company step said what it is for)
  if (list.length === 1) return F.step('You are invited', h('p', null, 'You are invited to a team on Vdex.' + until(list[0])), h('div', { class: 'actions' }, act(F, 'Join', () => joinNow(F, list[0])), closeBtn(F, 'Not now')));
  // Several teams invited this address. An invitation names no one (the server knows no names), so they are told apart by their dates.
  let pick = list[0];
  F.step('You are invited to more than one team',
    h('p', null, 'This address has more than one invitation, and an address can be in one team. Ask whoever invited you which is theirs, then choose it.'),
    h('div', { class: 'org-invites', role: 'radiogroup', 'aria-label': 'Invitations' }, list.map((i, n) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'org-invite', checked: n === 0, onchange: () => { pick = i; } }), h('span', null, `Invitation ${n + 1}.${until(i)}`)))),
    h('div', { class: 'actions' }, act(F, 'Join', () => joinNow(F, pick)), closeBtn(F, 'Not now')));
}
async function joinNow(F, target) {
  const m = await load(), S = F.S;
  let r;
  try { r = await m.space.join(target.link ? { link: target.link } : { tid: target.tid, mid: target.mid }); } catch (e) {
    if (companyOnly(e) || heldOut(e)) { S.purpose = 'join'; await noCodeHere(F, e); return undefined; }   // (the code was good, and this team takes no codes, or their company has stopped their access: B6)
    if (e && e.name === 'KeyError') throw said('This link does not open the invitation it was made for. Ask your admin for a new one.');
    if (target.link && e && e.name === 'ApiError' && e.code === 'not-found') throw said('This link has been used or cancelled. A link works once. Ask your admin for a new one.');
    if (target.link && e && e.name === 'ApiError' && (e.code === 'not-invited' || e.code === 'forbidden')) throw said('This link was made for another address. Use the address your admin invited.');
    throw e;
  }
  if (r && typeof r === 'object') { if (waitingIn) waitingIn.off = true; return arrived(m, F, r); }   // (a wait from before is not what lets it in)
  const role = S.session && S.session.role, dev = await (await m.idb.open()).get('meta', 'device');
  const safety = dev ? await m.keys.safetyCode(target.tid, dev.did) : '';
  const cancel = act(F, 'Cancel my request', async () => { if (waitingIn) waitingIn.off = true; await m.space.join.cancel(); F.close(); toast('Your request was cancelled.'); }, 'btn ghost');
  if (role === 'admin') {
    F.step('Approve this device',
      h('p', null, 'Open Vdex on a device where you are already in the team, and approve this one there (Team → Devices). If your team has another admin, they can approve it on their Team page too.'),
      safety ? h('p', null, 'Check that it shows this safety code:') : null, safety ? codeEl(safety) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => recover(F, target.tid) }, 'I have the recovery key'), cancel, closeBtn(F)));
  } else if (r === 'strict') {
    F.step('Waiting for your admin',
      h('p', { role: 'status' }, 'Waiting for your admin. They let each new device in themselves. You can close this: you will be let in when they do. ' + OWN),
      S.company ? h('p', null, 'Your company has said who you are. Your admin still lets each new device in.') : null,
      safety ? h('p', null, 'Your admin will ask you to read them this safety code:') : null, safety ? codeEl(safety) : null,
      h('div', { class: 'actions' }, cancel, closeBtn(F)));
  } else {
    F.step('Waiting to be let in',
      h('p', { role: 'status' }, 'Waiting for someone in your team to open Vdex. You can close this: you will be let in the next time one of them does. ' + OWN),
      h('div', { class: 'actions' }, cancel, closeBtn(F)));
  }
  waitIn(m, F);
}
const OWN = 'Until then, what you add in Vdex is in your own Vdex, not in the team.';
// Let in: with the screen still open the team shows at once; behind a closed one the person is asked which to show
// (shell.js offer(): a new member who goes on in their own Vdex would add things there that the team never gets).
let waitingIn = null;
function waitIn(m, F) {
  if (waitingIn) { waitingIn.F = F; return; }
  const w = waitingIn = { F }, off = m.api.on('signed-out', () => setTimeout(() => { if (waitingIn === w && !w.off) waitsOut(m, w.F).catch(e => console.warn('org:', e)); }, 50));
  m.space.join.wait().then(t => { if (t && !w.off) return arrived(m, w.F, t); }, e => {
    if (w.off || (e && e.code === 'cancelled')) return;
    const text = e && e.name === 'ApiError' && e.code === 'not-invited' ? 'This device was not let in to the team. Ask your admin.' : why(e);
    if (w.F && w.F.alive) w.F.step('Not let in', h('p', { role: 'alert' }, text), h('div', { class: 'actions' }, closeBtn(w.F))); else toast(text);
  }).finally(() => { off(); if (waitingIn === w) waitingIn = null; });
}
// A device that waits, and whose own sign-in the server has ended (its length ran out, or the team takes the company's
// sign-in only since: B6): nobody can let it in until the person signs in again, so they are told, on the screen that waits,
// or once a visit by one of its own. The request is kept, and goes on with the new sign-in.
const KEPT = 'Your request to join is kept.', BY_COMPANY = 'The team you asked to join now uses your company’s sign-in. Sign in with your company, so that you can be let in.', RAN_OUT = 'Your sign-in ran out while you waited. Sign in again. ' + KEPT;
// Their company stopped their access while they waited: the server has dropped the request, and a sign-in makes it anew.
const DROPPED = STOPPED('the team you asked to join') + ' Once they have, sign in again to ask to join anew.';
let asked = false;
async function waitsOut(m, F) {
  const still = async () => !inTeam() && !(await m.api.session()) && !!(await m.space.join.pending());
  if (!(await still())) return;
  dispatchEvent(new Event('org-change'));
  const company = m.api.signedOutWhy() === 'sso', held = m.api.signedOutWhy() === 'held', email = F ? F.S.email : '';
  if (F && F.alive) {
    if (held) { heldWait(F, email); return; }
    F.S.purpose = 'join'; if (!company || !email) { signin(F, 'join', company ? BY_COMPANY + ' ' + KEPT : RAN_OUT); return; }
    F.step('Sign in again', h('p', { role: 'alert' }, BY_COMPANY), h('p', { class: 'muted small' }, KEPT),
      h('div', { class: 'actions' }, act(F, 'Sign in with your company', async () => (await import('./company.js')).leave(F)), closeBtn(F, 'Not now')));
    return;
  }
  if (asked) return; asked = true;
  await css('shell');
  while (!window.logiGo || !document.getElementById('app') || document.getElementById('app').inert) await new Promise(r => setTimeout(r, 250));   // (nothing else over the app)
  if (!(await still())) return;
  const G = begin('Sign in again'); G.S.email = email;
  if (held) { heldWait(G, email); return; }
  G.step('Sign in again',
    h('p', null, company ? BY_COMPANY : 'This device is waiting to be let in to a team, and its sign-in has run out. Sign in again, so that you can be let in.'),
    h('p', { class: 'muted small' }, KEPT),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => signin(G, 'join') }, 'Sign in again'), closeBtn(G, 'Not now')));
}
function heldWait(F, email) {
  F.S.purpose = 'join'; F.S.email = email;
  F.step('Your access has been stopped', h('p', { role: 'alert' }, DROPPED),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => signin(F, 'join') }, 'Sign in again'), closeBtn(F, 'Not now')));
}
async function arrived(m, F, t) {
  const open = !!(F && F.alive);
  await m.shell.open(t, { front: open });
  if (open) F.close();
  if (open) toast(`You are in ${t.name || 'your team'} now.`); else m.shell.offer(true);
}

/* ------------------------------------------------ the recovery key ------------------------------------------------ */
// The admin's way back in with no device left: the key lets this device in as the admin and shuts every other admin
// device out, and a new key is made at once (until it is, the team takes nothing else: §6.6).
function recover(F, tid) {
  const box = h('input', { id: 'org-recover', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxlength: 80 });
  const go = act(F, 'Use the recovery key', async () => {
    const m = await load();
    let t; try { t = await m.space.recover({ tid }, box.value); } catch (e) { if (e && e.name === 'KeyError') { box.focus(); throw said('That is not this team’s recovery key. Check what you wrote down and type it again.'); } if (e && e.name === 'ApiError' && ['forbidden', 'primary-only'].includes(e.code)) throw said('Only the primary admin can use the recovery key. Ask another admin to approve this device.'); throw e; }
    await m.shell.open(t, { front: true });
    await newKey(t, F);
  });
  onEnter(box, go);
  F.step('Your recovery key',
    h('p', null, 'Type your team’s recovery key. This device becomes your admin device, and every other device you used the team on as its admin is shut out of it.'),
    field('org-recover', 'Recovery key', box, 'Any spacing, and capitals or small letters, will do.'),
    h('div', { class: 'actions' }, go, closeBtn(F)));
}

/* ------------------------------------------------ signing in again ------------------------------------------------ */
// signInAgain(t): this device's sign-in to its team was refused by the server (it ran out, or was ended there): the
// member signs in again with their address, as a second device of theirs would, and this device carries on as it was,
// with what waited to be sent (js/org/shell.js signedIn). An address that is not this device's member in this team
// is signed out again at once, and said. again: 'fresh': a company is asked for a real sign-in, not the one it remembers
// (the notice a day before the session ends: js/org/session-ui.js).
export async function signInAgain(t, { again = '' } = {}) {
  if (!t) return undefined;
  if (flow && flow.alive && flow.S.again) return flow.closed;
  const F = begin('Sign in again');
  F.S.anew = again; againSteps(F, t).address('', true);
  return F.closed;
}
// The steps of it, for its own screens and those of a company sign-in (js/org/company.js): { mine: the address this device
// is in the team with, address(), send(to): a code, noLonger(s) }, also in F.S.steps.
function againSteps(F, t) {
  Object.assign(F.S, { again: true, purpose: 'join', team: t });
  const mine = (() => { try { const m = t.member(t.me.mid); return (m && m.email) || ''; } catch { return ''; } })();
  const n = t.name || 'your team';
  // `ask`: the member's own address is asked about as this opens, so that somebody whose company signs them in has that
  // step before they have pressed anything. Not under a press, nor once another address is being typed.
  const address = (text = '', ask = false) => {
    const own = mine.trim().toLowerCase(); let early = null;
    const email = h('input', { id: 'org-email', type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: false, value: F.S.email || mine, maxlength: 254 });
    const send = act(F, 'Continue', async () => {
      const to = email.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { email.focus(); throw said('Type your email address first.'); }
      const m = await load(); m.api.signIn.kind = app();
      if (!(await byCompany(F, to, early && to === own ? await early : undefined))) await sendTo(to);
    });
    onEnter(email, send);
    F.step('Sign in again',
      h('p', null, `Sign in to ${n} again with your email address. ` + OR_COMPANY),
      h('p', { class: 'muted small' }, 'What you changed on this device is kept, and goes to the team once you have signed in.'),
      field('org-email', 'Your email address', email),
      h('div', { class: 'actions' }, send, closeBtn(F, 'Not now')));
    if (text) F.say(text);
    if (!ask || !own) return;
    early = load().then(m => { m.api.signIn.kind = app(); return m.api.signIn.company.start(own, { ms: 2000 }); }).catch(() => undefined);   // (no answer: asked again at the press)
    early.then(async r => {
      const c = r && (await import('./company.js'));
      if (!c || !F.alive || !send.isConnected || send.disabled || send === document.activeElement || send.matches(':active') || email.value.trim().toLowerCase() !== own) return;
      F.S.email = own; c.step(F, r);
    }).catch(() => {});
  };
  const sendTo = async to => { const m = await load(); m.api.signIn.kind = app(); const r = await m.api.signIn.start(to, 'join'); F.S.email = to; F.S.left = r.left; code(); };
  const code = () => {
    const box = h('input', { id: 'org-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8, spellcheck: false });
    const go = act(F, 'Continue', async () => {
      const typed = box.value.replace(/\D/g, '');
      if (typed.length !== 6) { box.focus(); throw said('Type the 6 digits from the email.'); }
      const m = await load(); let s; try { s = await m.api.signIn.verify(F.S.email, typed, 'join'); } catch (e) { return noCodeHere(F, e); }
      if (s.tid !== t.tid || s.mid !== t.me.mid) {
        // (signed in as somebody else, or as an address that is not in this team: that sign-in is not kept)
        await m.api.signOut();
        // The member's own address, no longer this device's member in this team (removed, then invited again: the
        // invitation is why a code came): asking for the same address again would go round, so the way out is said.
        if (mine && F.S.email === mine) return noLonger(s);
        return address(`${F.S.email} is not the address this device is in ${n} with.${mine ? ` Sign in with ${mine}.` : ' Sign in with the address your admin invited.'}`);
      }
      F.close();
      m.shell.signedIn(t);
      toast(`You are signed in to ${n} again.`);
      return undefined;
    });
    const again = act(F, 'Send a new code', async () => { const m = await load(); const r = await m.api.signIn.start(F.S.email, 'join'); F.S.left = r.left; code(); F.say(r.left > 0 ? 'A new code is on its way.' : NO_CODES); }, 'btn ghost');
    onEnter(box, go);
    F.step('Check your email',
      h('p', null, `Vdex sent a 6-digit code to ${F.S.email}. It can take a few minutes: check your spam folder too.`),
      F.S.left === 0 ? h('p', { class: 'org-last', role: 'status' }, NO_CODES) : null,
      field('org-code', 'The 6-digit code', box),
      h('div', { class: 'actions' }, go, F.S.left === 0 ? null : again, h('button', { class: 'btn ghost', type: 'button', onclick: () => address() }, 'Use another address')),
      // (a removed member, or one whose team was deleted, gets no code unless invited again: the way out that needs none; one
      // whose company has stopped their access gets an email that says so, with no code in it)
      h('p', { class: 'muted small' }, M && M.api.signedOutWhy() === 'held' ? 'If the email says that your company has stopped your access, your admin has not let you back in yet, and no code will work until they have. If no email comes, your admin may have removed you from the team.' : `If no email comes, you may no longer be in ${n}, or it may have been deleted. ` + NO_CODE_WORKS),
      h('div', { class: 'actions' }, stuck(), removeBtn()));
  };
  const removeBtn = () => h('button', { class: 'btn ghost', type: 'button', onclick: async () => { F.close(); (await load()).shell.removeAsk(); } }, `Remove ${n} from this device`);
  // s: the sign-in just made with the member's own address, and not kept. In this team again as a new member (joined
  // again on another device), or not in it at all, with or without an invitation.
  const noLonger = s => {
    const again = s.tid === t.tid, invited = !again && (s.invitations || []).length > 0, who = F.S.email;
    load().then(m => m.api.stopped(false)).catch(() => {});   // (an admin has removed whom the company's staff list had locked out)
    F.step(again ? `Join ${n} again` : `You are no longer in ${n}`,
      h('p', null, again ? `${who} is in ${n} again, as a new member, so this device’s copy of ${n} is from before and cannot sign in again.`
        : `${who} is no longer in ${n}, so this device cannot sign in to it again.`),
      h('p', null, again ? `To use ${n} here, remove it from this device, then join again (Settings → Account → Join a team).`
        : invited ? `${who} has an invitation waiting. To use it, remove ${n} from this device, then join with the invitation (Settings → Account → Join a team).`
          : `If your admin invites you again, remove ${n} from this device, then join with the invitation.`),
      h('p', { class: 'muted small' }, 'Your own Vdex is not touched.'),
      h('div', { class: 'actions' }, removeBtn(), closeBtn(F, 'Not now')));
  };
  return (F.S.steps = { mine, address, send: sendTo, noLonger });
}
// What js/org/company.js draws its screens with.
export const kit = { begin, act, said, field, onEnter, closeBtn, load, sendCode, signin, signedIn, againSteps, stuck };

// newKey(team, F?): a new recovery key for a team whose key has just been used. Shown, typed back, then sent.
export async function newKey(t, F) {
  await css('shell');
  F = F && F.alive ? F : begin('A new recovery key');
  const d = await t.admin.newRecovery.draft();
  F.step('The old key is used up',
    h('p', null, `You are back in ${t.name || 'your team'} as its admin. The recovery key you typed works once, so Vdex has made a new one. Until you have written it down and typed it back, your team cannot save anything.`),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => key(F, d.secret, { confirm: typed => t.admin.newRecovery.confirm(typed), next: () => { F.close(); toast('Your new recovery key is set.'); } }) }, 'Show the new key')));
  return F.closed;
}

/* ------------------------------------------------ ways in ------------------------------------------------ */
// ask() → Promise, settled when the question (and whatever followed it) is closed. Once per device.
export async function ask() {
  if (flow) return flow.closed;
  if (inTeam() || ls.get(ASKED) !== null) return undefined;
  await css('shell');
  if (flow) return flow.closed;
  ls.set(ASKED, '1');
  const F = begin('How will you use Vdex?');
  question(F);
  return F.closed;
}
// open(at, { mode, apps }) → Promise, settled when the screens are closed. `at`: 'start', 'join', 'choose' (Start or
// Join, as Account offers), or a join link's fragment. `mode` and `apps`: the server's switches as just heard.
export async function open(at, { mode = '', apps = '' } = {}) {
  if (/^sso\./.test(at)) { if (flow) flow.close(); return (await import('./company.js')).back(at.slice(4), { mode, apps }); }   // a company sign-in coming back (B6), in a team or not
  if (flow) return flow.closed;
  if (inTeam()) { toast('This device is already in a team. Leave it first (Settings → Account).'); return undefined; }
  await css('shell');
  if (flow) return flow.closed;
  let link = null;
  if (at !== 'start' && at !== 'join' && at !== 'choose') {
    try { link = (await import('./keys.js')).readLink('#team=' + at); } catch { toast(FIRST); return undefined; }
    if (!link) { toast('That is not a Vdex team link. Ask whoever sent it for a new one.'); return undefined; }
  }
  ls.set(ASKED, '1');
  const F = begin(at === 'start' ? 'Start a team' : 'Join a team');
  Object.assign(F.S, { mode, apps, link, linkAt: link ? at : '' });
  if (at === 'choose') choose(F, apps);
  else if (at === 'start' && !mayStart(apps)) F.step('Start a team', h('p', null, WORDS.apps), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => signin(F, 'join') }, 'Join a team'), closeBtn(F)));
  else signin(F, at === 'start' ? 'start' : 'join');
  return F.closed;
}
// carryOn(): at a start on a device that is in no team but has a team's cache: a start that was sealed and not yet
// answered is sent again, and a join that was waiting waits again. Nothing is shown unless one of them finishes.
// A join the server refuses at the next start for a reason that waiting will not change: the request is taken back
// and the person told, once (offline, busy, seats and the like keep it waiting).
const NOT_IN = ['not-invited', 'expired', 'not-found', 'other-team', 'in-team', 'devices', 'terms', 'ended'];
// `at`: what a link brought at this start. With none, a company sign-in that was left half-way is taken up (B6): this is
// settled once its screens are closed, and at once without one, so that the set-up walkthrough comes after them.
export async function carryOn(at = '') {
  if (inTeam()) return;
  const m = await load();
  let going = !!at; try { going = going || ((await m.idb.exists()) && !!(await (await m.idb.open()).get('meta', 'ssoGoing'))); } catch (e) { console.warn('org:', e); }
  waiting(m, going).catch(e => console.warn('org:', e));
  if (at || !going) return;
  const shown = await (await import('./company.js')).unfinished(); if (shown) await shown.closed;
}
// `going`: a company sign-in or a link has screens of its own at this start, so nothing is asked over them.
async function waiting(m, going) {
  // (not waited for: a start that cannot reach the server yet must not keep a join that was waiting from going on)
  const started = await m.space.start.pending();
  if (started && await m.api.session()) finishStart(m, null, { atStart: true });
  const j = await m.space.join.pending();
  // A team's copy on a device that is in no team, with nothing waiting in it (an erase made in a tab of an older
  // build leaves one behind) is an orphan, and is deleted at this start (§5.4): resume() does that by the engine's own
  // rule before it finds no team. A cache that only holds a sign-in is not one, and keeps it.
  if (!j) { if (!started && !flow && !inTeam()) { try { await m.space.resume(); } catch { /* locked, or gone already */ } } return; }
  const out = () => (going ? undefined : waitsOut(m, null));
  if (!(await m.api.session())) return out();
  try { const r = await m.space.join(j); if (r && typeof r === 'object') await arrived(m, null, r); else waitIn(m, null); } catch (e) {
    if (!(e && e.name === 'ApiError')) throw e;
    if (e.code === 'unauthorised') return out();
    if (!NOT_IN.includes(e.code)) return;
    await m.space.join.cancel();
    toast(e.code === 'not-invited' ? 'This device was not let in to the team. Ask your admin.' : 'Your request to join the team has ended. ' + why(e));
    dispatchEvent(new Event('org-change'));
  }
}
// pending() → 'start' | 'join' | 'out' | '': what of this kind waits on this device (for Account). 'out': a join whose sign-in has ended.
export async function pending() {
  if (inTeam()) return '';
  const there = await new Promise(res => { let made = false; const r = indexedDB.open('logi-team'); r.onupgradeneeded = () => { made = true; try { r.transaction.abort(); } catch { /* gone */ } }; r.onsuccess = () => { try { r.result.close(); } catch { /* closed */ } res(!made); }; r.onerror = e => { if (e && e.preventDefault) e.preventDefault(); res(false); }; });
  if (!there) return '';
  try { const m = await load(); return (await m.space.start.pending()) ? 'start' : (await m.space.join.pending()) ? ((await m.api.session()) ? 'join' : 'out') : ''; } catch { return ''; }
}
