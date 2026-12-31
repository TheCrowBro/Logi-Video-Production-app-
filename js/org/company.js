// Vdex for Organisations: signing in with the person's company (B6; docs/organisations-design.md §12.11). The address step of js/org/first-use.js asks the server whether an address signs in this way; from there on it
// is here: the step that says where the person is about to be sent, the way back, the first time's emailed code, and
// what went wrong (the words: js/org/company-words.js). The device signs each step (js/org/api.js signIn.company).
//
// On the web and Android the page is left for the provider's and opened again by its answer, behind the PIN like any
// start. The desktop app opens the person's own web browser and its local address hears the answer (desktop/main.js); the
// iPhone app opens the phone's sign-in window; in both Vdex stays where it is, and an answer that comes while it is locked
// waits for the PIN (go() below). What must outlast a trip is one sealed note in the team's cache, `meta.ssoGoing`:
//   { at, until, purpose: 'join' | 'again' | 'test', email (as typed), tid (again), linkAt (a join link's text), mode,
//     apps, kept (the switch of a beta was kept for this trip alone), host, to (the company's own host, where the way leads through `host`), stage: 'away' | 'code', fresh (already sent
//     once to sign in anew), anew (a real sign-in there was asked for, so every try of it asks), shown (said to be unfinished, once),
//     h, back (the hand-back, and when it came), mail, sent (the first time's code: to where, and whether it was mailed) }
// A hand-back with no such note here was started somewhere else: nothing of it goes to the server. What comes in the
// address is anybody's to write, and a browser may bring an old answer again: it never ends a sign-in that is under way.
import { h, toast } from '../util.js';
import { SSO } from './proto.js';
import { kit, why, inTeam } from './first-use.js';
import { ssoSay, elseWhere, CODE_WORDS } from './company-words.js';
import { css, keep, switches } from './where.js';
import * as native from '../native.js';
import * as lock from '../lock.js';
import { flush } from '../store.js';
import * as api from './api.js';

const { begin, act, said, field, onEnter, closeBtn, load, stuck } = kit;
const MIN = 60e3, ASK_AGAIN = 8 * MIN, KEY = 'ssoGoing', wait = ms => new Promise(r => setTimeout(r, ms));
const note = {
  async get() { const { idb } = await load(); return (await idb.exists()) ? (await idb.open()).get('meta', KEY) : undefined; },
  async put(g) { await (await (await load()).idb.open()).put('meta', KEY, g); return g; },
  async drop() {
    const { idb } = await load(); if (!(await idb.exists())) return;
    const db = await idb.open(), g = await db.get('meta', KEY); await db.del('meta', KEY);
    if (g && g.kept && !inTeam() && switches().mode === 'beta') try { localStorage.removeItem('vdex-org-status'); } catch { /* blocked storage */ }   // (a sign-in keeps it anew)
  },
};
// The note holds something to go on from: the first time's code, or a hand-back that is still good.
const live = g => Date.now() <= g.until && (g.stage === 'code' || (!!g.h && Date.now() - g.back < SSO.handbackSec * 1e3));
// What may pass while a sign-in waits: the same is asked again.
const PASSING = ['offline', 'timeout', 'busy', 'server', 'not-ready', 'closed'];
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const b = text => h('strong', null, text);
const actions = (...kids) => h('div', { class: 'actions' }, kids);
const ghost = 'btn ghost';
const teamName = t => t.name || 'your team';

/* ------------------------------------------------ the ways on ------------------------------------------------ */
// The emailed code, always there: to the address typed.
const codeInstead = (F, cls = ghost) => act(F, 'Email me a code instead', () => byCode(F), cls);
const byCode = async F => { await (F.S.again ? F.S.steps.send(F.S.email) : kit.sendCode(F, F.S.email)); await note.drop(); };
// (through Vdex's own service, `S.to`, Vdex cannot ask for another account: it says how, and the way on is to try again)
const another = (F, cls = ghost) => act(F, F.S.to ? 'Try again' : 'Use another account', () => leave(F, F.S.to ? undefined : 'other'), cls);
const how = F => (F.S.to ? h('p', { 'data-sso-switch': '' }, elseWhere(F.S.to)) : null);
const address = F => h('button', { class: ghost, type: 'button', onclick: () => { note.drop().catch(() => {}); if (F.S.again) F.S.steps.address(); else kit.signin(F, 'join'); } }, 'Use another address');

/* ------------------------------------------------ on the way out ------------------------------------------------ */
// The step before leaving: it says where the person will sign in. Vdex goes there only on their press.
// to: { host, to? } as the server just gave it. `text`: something to say first. An iPhone app from before the sign-in window
// cannot go there: it says how to update, and the emailed code is the way on.
export function step(F, to, text = '') {
  const S = F.S, way = wayBack(), old = way === 'ios' && !native.auth.available(); S.host = to.host; S.to = to.to || '';
  const go = old ? null : act(F, 'Sign in with your company', () => leave(F));
  F.step('Sign in with your company',
    text ? h('p', { role: 'status' }, text) : null,
    h('p', null, 'Your team uses your company’s sign-in for addresses at ', b(S.email.split('@').pop()), '. You sign in at ', b(S.to || S.host), ', then come back here.', S.to ? [' On the way you pass ', b(S.host), /(^|\.)crowmade\.app$/.test(S.host) ? ', which belongs to Vdex.' : ', which Vdex uses for this.', way === 'ios' ? ' If your iPhone asks about that address, tap Continue.' : ''] : ''),
    old ? h('p', null, 'Update Vdex from the App Store to sign in with your company.') : null,
    way === 'desktop' ? h('p', null, 'It opens in your web browser.') : null,
    S.again ? h('p', { class: 'muted small' }, 'What you changed on this device is kept, and goes to the team once you have signed in.') : old ? null : h('ol', null, h('li', null, 'Sign in with your company.'), h('li', null, 'Type a code Vdex emails you. This is only asked the first time.'), S.linkAt ? null : h('li', null, 'An admin of your team lets this device in.')),
    actions(go, codeInstead(F, old ? 'btn primary' : ghost), address(F)));
  return go;
}
// The person typed an emailed code, and their team takes the company's sign-in only.
export const only = F => failed(F, 'sso-only');
// The company has stopped this person's access (js/org/where.js STOPPED), as an emailed code, or a request to join, was
// told. In a team, this device says so from then on, once it was its own member who asked.
export function stopped(F) {
  const { again, steps, team, email } = F.S, mine = again && same(email, steps.mine); if (mine) api.stopped();
  failed(F, 'held', { team: mine ? team.name : '' });
}
// To the provider (also from js/org/first-use.js, for a device that waits). The address is asked for at the press, so it has its whole life left; if it leads somewhere else than
// was said, that is said first. `again` as js/org/api.js has it: with nothing
// else said, what these screens were opened for (F.S.anew, js/org/first-use.js signInAgain).
export async function leave(F, again = F.S.anew || '') {
  const S = F.S, m = await load(), here = ['desktop', 'ios'].includes(wayBack()); m.api.signIn.kind = (await import('./where.js')).app();
  // (this sheet keeps what is typed in it; another that does is a form left open underneath)
  if (!here && document.querySelectorAll('.sheet-back[data-keeps]').length > 1) throw said('Save or close what you are writing first: Vdex leaves this page for a moment.');
  let to; try { to = await m.api.signIn.company.start(S.email, { again, ms: 15000 }); } catch (e) { if (e && e.code === 'clock') throw said(ssoSay('clock').text); throw e; }
  if (!F.alive) return;
  if (!to) { S.trip = null; await note.drop(); failed(F, 'off'); return; }
  if (to.host !== S.host || (to.to || '') !== (S.to || '')) { step(F, to, S.host ? 'Your company’s sign-in has moved. Check the address below, then go on.' : ''); return; }
  // A Vdex that heard of teams only from a link (while they are in their beta) is told at its next start that they are on,
  // so that this sign-in is taken up there.
  const old = await note.get(), kept = S.mode === 'beta' && (switches().mode === 'off' || !!(old && old.kept));
  if (!S.again) keep(S.mode, S.apps);
  S.fresh = again === 'fresh';
  const g = { purpose: S.again ? 'again' : 'join', email: S.email, ...(S.again ? { tid: S.team.tid } : { linkAt: S.linkAt || '', mode: S.mode || '', apps: S.apps || '', kept }), host: to.host, ...(to.to ? { to: to.to } : {}), ...(S.fresh ? { fresh: true } : {}), ...(S.anew ? { anew: true } : {}) };
  if (wayBack() === 'desktop') { browser(F, to, g, again); return; }
  const r = await go(to.url, g); if (!F.alive || !r) return;
  if (r.sso) { arrived(F, r.g, r.sso); return; }
  if (r.error === 'unfinished') { const n = await note.get(); if (n) await note.put({ ...n, shown: true }); step(F, to, UNFINISHED); return; }
  await note.drop();
  if (r.error === 'closed') step(F, to, 'The sign-in window was closed before it finished. Nothing was changed.'); else failed(F, r.error);
}
const wayBack = () => { const w = api.signIn.company.way(); return w ? w.back : ''; };
// go(url, going) → Promise: opens the company's page at `url`, the way this app does it, with `going` in the note:
//   null                                  the page is being left; what comes back is taken up at the next start (back() below)
//   { sso, g }                            what came back while Vdex stayed open: a hand-back, `x.<why>` or `t`, and the note
//   { error }                             'unfinished': the browser brought this very page back; 'closed': the phone's window was
//                                         closed; or a reason of js/org/company-words.js; 'replaced', 'cancelled': nothing to say
// Also an admin's way to test their setup (js/org/sso.js; purpose 'test').
export async function go(url, going) {
  const m = await load(), way = wayBack(), at = Date.now(), g = await note.put({ ...going, at, until: at + SSO.goingMin * MIN, stage: 'away' }); let r = null;
  if (way === 'desktop') {
    r = await window.vdexDesktop.companySignIn(url).catch(() => null) || { error: 'refused' };
    if (r.error) r = { error: { address_taken: 'port-taken', timed_out: 'browser-late', replaced: 'replaced', cancelled: 'cancelled' }[r.error] || 'unknown' };
  } else if (way === 'ios') {
    let to = null, bad = 'closed'; try { to = await native.auth.start(url); } catch { bad = 'no-window'; }
    // (the address says which trip it answers, as the desktop app's own does)
    const q = new URL(to || 'vdex://signin').searchParams, { sha256, utf8, b64u } = m.keys, n = b64u.enc(await sha256(utf8(new URL(url).searchParams.get('state') || ''))).slice(0, 22);
    r = !to ? { error: bad } : q.get('sso') && q.get('n') === n ? { sso: q.get('sso') } : { error: 'unknown' };
  } else {
    flush();
    location.assign(url);
    // The button stays out of reach while the page is going. If the browser brings this very page back (its Back button),
    // it carries on from here.
    return new Promise(res => { const on = e => { if (e.persisted) { removeEventListener('pageshow', on); res({ error: 'unfinished' }); } }; addEventListener('pageshow', on); setTimeout(() => { if (document.visibilityState === 'visible') { removeEventListener('pageshow', on); res(null); } }, 20000); });
  }
  if (going.purpose === 'test') await note.drop();   // (whoever asked goes on from the answer itself)
  if (r.error) return r;
  const came = Date.now(); await unlocked();
  return { ...r, g: { ...g, back: came } };
}
// Vdex may have locked itself while the person was away, or be about to as it is shown again: on after the PIN.
async function unlocked() {
  if (!lock.enabled()) return;
  while (document.hidden) await new Promise(res => document.addEventListener('visibilitychange', res, { once: true }));
  await wait(50);
  while (lock.isLocked()) await wait(300);
}
// The desktop app's waiting screen, while the person is in their web browser.
function browser(F, to, g, again) {
  const S = F.S, trip = S.trip = {}, began = Date.now(), on = () => F.alive && S.trip === trip;
  const stop = () => window.vdexDesktop.cancelCompanySignIn().catch(() => {});
  const open = async () => {
    try {
      const r = await go(to.url, g); if (!on() || r.error === 'replaced') return;
      S.trip = null;
      if (r.sso) { arrived(F, r.g, r.sso); return; }
      await note.drop(); if (r.error !== 'cancelled') failed(F, r.error);
    } catch (e) { console.warn('org:', e); if (on()) trouble(F, e); }
  };
  F.step('Finish in your web browser',
    h('p', null, 'Vdex opened ', b(to.host), ' in your web browser', to.to ? [', which takes you on to ', b(to.to)] : '', '. Sign in there, and Vdex carries on by itself.'),
    h('p', { class: 'org-wait', role: 'status' }, 'Waiting for your web browser…'),
    actions(act(F, 'Open the page again', async () => { if (Date.now() - began > ASK_AGAIN) await leave(F, again); else open(); }, ghost),   // (the page's address is good for ten minutes)
      h('button', { class: ghost, type: 'button', onclick: async () => { S.trip = null; stop(); await note.drop().catch(() => {}); const from = step(F, to); if (from) from.focus(); } }, 'Cancel')));
  F.closed.then(() => { if (S.trip === trip) { stop(); note.drop().catch(() => {}); } });
  open();
}
const UNFINISHED = 'You came back before the sign-in finished. Nothing was changed.';

/* ------------------------------------------------ on the way back ------------------------------------------------ */
// The screens as they were when the person left, from the note. null: they no longer apply to this device.
async function screens(g, sw = {}) {
  const m = await load(), again = g.purpose === 'again', t = again ? m.space.current() : null;
  if (again ? !t || t.tid !== g.tid : inTeam()) return null;
  await css('shell');
  const F = begin('Signing you in');
  Object.assign(F.S, { email: g.email, host: g.host, to: g.to || '', fresh: !!g.fresh, anew: g.anew ? 'fresh' : '' });
  if (again) F.S.steps = kit.againSteps(F, t);
  else Object.assign(F.S, { purpose: 'join', linkAt: g.linkAt, link: g.linkAt ? m.keys.readLink('#team=' + g.linkAt) : null, mode: sw.mode || g.mode, apps: sw.apps || g.apps });
  return F;
}
// back(what, { mode, apps }) → Promise, settled when the screens are closed. what: the hand-back, `x.<why>` when it
// failed, or `t` after an admin's test (their setup card reads the rest).
export async function back(what, sw) {
  let own = false;   // (the screens of signing in again were shown: the shell need not ask for it at once)
  try { return await cameBack(what, sw, () => { own = true; }); }
  finally { if (inTeam()) import('./shell.js').then(m => m.returned({ ask: !own }), () => {}); }
}
async function cameBack(what, sw, again) {
  const g = await note.get();
  if (g && g.purpose === 'test') await note.drop();
  if ((what === 't' && !(g && live(g))) || (g && g.purpose === 'test')) { if (inTeam() && window.logiGo) window.logiGo('team'); return undefined; }
  const F = g ? await screens(g, sw) : null;
  if (!F) { if (g) await note.drop(); return elsewhere(); }
  if (g.purpose === 'again') again();
  const bad = /^x\.(.*)$/s.exec(what);
  if (Date.now() > g.until) { await note.drop(); failed(F, 'expired'); return F.closed; }
  if (live(g) && (bad || what === 't' || what === g.h)) takeUp(F, g);
  else if (bad) { await note.put({ ...g, shown: true }); failed(F, bad[1]); }   // (the note stays: a true answer to the trip still counts)
  else { const to = { ...g, h: what, back: Date.now(), stage: 'away' }; if (!live(g)) await note.put(to); finish(F, to, g); }
  return F.closed;
}
// An answer that came while Vdex stayed open (the desktop app, the iPhone app).
async function arrived(F, g, what) {
  const bad = /^x\.(.*)$/s.exec(what);
  if (bad) { await note.drop(); failed(F, bad[1]); return; }
  await finish(F, await note.put({ ...g, h: what }), { ...g, h: '', back: 0 });
}
async function elsewhere(F) {
  await css('shell');
  F = F || begin('Sign in with your company');
  F.step('Sign in with your company',
    h('p', null, 'This sign-in was started in another window or app. Go back to where you started it, and choose Email me a code instead.'),
    h('p', { class: 'muted small' }, 'If you did not start it, close this: nobody has been signed in.'), actions(closeBtn(F)));
  return F.closed;
}
// On from where the note is.
const takeUp = (F, g) => { if (g.stage !== 'code') finish(F, g); else if (g.sent) codeStep(F, g); else first(F, g); };
// unfinished() → { closed: Promise } once something is shown, or false. At a start with no hand-back: a first time's code
// is asked for again, an answer that was still on its way is asked for again, and somebody who came back with nothing is
// told so, once.
export async function unfinished() {
  const g = await note.get(), now = Date.now();
  if (!g) return false;
  if (now > g.until) { await note.drop(); return false; }
  if (g.purpose === 'test') return false;
  if (!live(g) && g.shown) return false;
  while (!window.logiGo || !document.getElementById('app') || document.getElementById('app').inert) await wait(250);   // (nothing else over the app)
  const F = await screens(g);
  if (!F) { await note.drop(); return false; }
  if (live(g)) takeUp(F, g);
  else { await note.put({ ...g, shown: true }); step(F, { host: g.host, to: g.to }, UNFINISHED); }
  return { closed: F.closed };
}
// The hand-back goes to the server, and again while there is no reaching it or it is too busy, for as long as it lives.
// `was`: the note before this hand-back came. One the server does not take changes nothing of it.
async function finish(F, g, was = { ...g, h: '', back: 0 }) {
  const m = await load(), line = h('p', { class: 'org-wait', role: 'status' }, 'Checking with your company’s sign-in…');
  const trip = F.S.trip = {}, on = () => F.alive && F.S.trip === trip, ways = actions(closeBtn(F));
  F.step('Signing you in', line, ways);
  const slow = setTimeout(() => {
    line.textContent = 'This is taking longer than usual. Vdex is still trying.';
    // (while the code is asked for, this stops; if it cannot be sent, this goes on)
    ways.prepend(act(F, 'Email me a code instead', async () => { F.S.trip = null; try { await byCode(F); } catch (e) { finish(F, g, was); throw e; } }, ghost));
  }, 8000);
  let r = null, bad = null;
  try {
    for (;;) {
      try { r = await m.api.signIn.company.finish(g.h); break; } catch (e) {
        if (!on()) return;
        if (!PASSING.includes(e && e.code)) { bad = e; break; }
        if (Date.now() - g.back > SSO.handbackSec * 1e3) { bad = { code: 'expired' }; break; }
        await wait(Math.max(3000, Math.min(e.retry || 0, MIN)));
      }
      if (!on()) return;
    }
    if (!on()) return;
    if (bad && ['forbidden', 'expired'].includes(bad.code)) {
      if (live(was)) { takeUp(F, was); return; }
      await note.put({ ...was, shown: true });
      if (bad.code === 'forbidden') elsewhere(F); else failed(F, 'expired');
      return;
    }
    await (bad ? refused(F, bad) : answered(F, g, r));
  } catch (e) { console.warn('org:', e); await note.drop().catch(() => {}); trouble(F, e); } finally { clearTimeout(slow); }
}
async function answered(F, g, r) {
  const S = F.S;
  if (r.again) {                                                          // signed in there longer ago than the team allows
    await note.drop();
    if (S.fresh) return failed(F, 'auth-time-old', { twice: true });
    F.step('Sign in with your company', h('p', { role: 'status' }, S.to ? 'Vdex is opening your company’s sign-in once more.' : 'Your company signed you in too long ago. Vdex is opening its sign-in once more.'), actions(closeBtn(F)));
    try { return await leave(F, 'fresh'); } catch (e) { failed(F, 'auth-time-old'); return F.say(e.said ? e.message : why(e)); }
  }
  // In a team already: only as the member this device is in it as.
  if (S.again && S.steps.mine && !same(r.email, S.steps.mine)) { await note.drop(); return stranger(F, r.email); }
  if (r.link) {
    const now = Date.now(), at = await note.put({ ...g, stage: 'code', until: now + SSO.linkMin * MIN, mail: r.email, sent: false });
    return !S.again && !same(r.email, g.email) ? other(F, r.email, () => mailCode(F, at)) : first(F, at);
  }
  return !S.again && !same(r.email, g.email) ? other(F, r.email, () => entered(F, r)) : entered(F, r);
}
// In: the sign-in is kept, and the person goes on to the team.
async function entered(F, r) {
  const S = F.S, m = await load();
  if (S.again) {
    const t = S.team; await note.drop();
    if (r.tid !== t.tid || r.mid !== t.me.mid) { S.email = r.email; return S.steps.noLonger(r); }   // (the member's own address, and no longer this device's member: that sign-in is not kept)
    await r.keep(); F.close(); m.shell.signedIn(t); toast(`You are signed in to ${teamName(t)} again.`);
    return undefined;
  }
  S.session = await r.keep(); S.email = r.email; S.company = true; await note.drop();
  try { return await kit.signedIn(F); } catch (e) {
    console.warn('org:', e);
    F.step('Join a team', h('p', { role: 'alert' }, e.said ? e.message : why(e)), actions(act(F, 'Try again', () => kit.signedIn(F)), closeBtn(F)));
    return undefined;
  }
}

/* ------------------------------------------------ somebody else ------------------------------------------------ */
// Another address than the one typed: said before anything is mailed or kept.
function other(F, email, on) {
  F.step('Another address',
    h('p', null, 'Your company signed you in as ', b(email), `, not ${F.S.email}.`), how(F),
    actions(another(F, 'btn primary'), act(F, `Carry on as ${email}`, on, ghost), codeInstead(F)));
}
// Another person than the one this device is in the team as: not signed in here, so nothing of this device's goes as them.
function stranger(F, email) {
  const { team, steps } = F.S;
  F.step('Another account',
    h('p', null, 'Your company signed you in as ', b(email), `, but this device is in ${teamName(team)} as `, b(steps.mine), F.S.to ? '.' : `. Sign in to your company as ${steps.mine}, then try again.`), how(F),
    actions(act(F, 'Try again', () => leave(F, F.S.to ? undefined : 'other')), codeInstead(F), closeBtn(F)));
}

/* ------------------------------------------------ the first time's code ------------------------------------------------ */
const CONFIRM = 'Check your email, just this once';
function first(F, g) {
  F.step(CONFIRM,
    h('p', null, 'Your company signed you in as ', b(g.mail), '. The first time, Vdex also checks that you can read that address. Vdex will email it a 6-digit code.'),
    actions(act(F, 'Send the code', () => mailCode(F, g)), another(F), codeInstead(F)),
    F.S.to ? h('p', { class: 'muted small' }, 'Not you? ' + elseWhere(F.S.to)) : null,
    h('p', { class: 'muted small' }, 'If you cannot read that address, ask your admin to invite one you can.'));
}
async function mailCode(F, g, text = '') {
  const m = await load(); let r;
  try { r = await m.api.signIn.company.finish(g.h, { send: true }); } catch (e) { return refused(F, e, g); }
  if (r.link !== 'sent') return answered(F, g, r);
  codeStep(F, await note.put({ ...g, sent: true }));
  if (text) F.say(text);
  return undefined;
}
function codeStep(F, g) {
  const box = h('input', { id: 'org-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12, spellcheck: false });
  const go = act(F, 'Continue', async () => {
    const typed = box.value.replace(/\D/g, '');
    if (typed.length !== 6) { box.focus(); throw said('Type the 6 digits from the email.'); }
    const m = await load(); let r;
    try { r = await m.api.signIn.company.finish(g.h, { code: typed }); } catch (e) { if (e && CODE_WORDS[e.code]) { box.focus(); throw said(CODE_WORDS[e.code]); } return refused(F, e, g); }
    // (the address was agreed to before the code was mailed)
    return r.keep ? entered(F, r) : answered(F, g, r);
  });
  onEnter(box, go);
  F.step(CONFIRM,
    h('p', null, 'Type the 6-digit code Vdex just sent to ', b(g.mail), '.'),
    h('p', { class: 'muted small' }, 'It can take a few minutes: check your spam folder too. Type it within 15 minutes of signing in with your company.'),
    field('org-code', 'The 6-digit code', box, 'If you cannot read that address, ask your admin to invite one you can.'),
    actions(go, act(F, 'Send a new code', () => mailCode(F, g, 'A new code is on its way.'), ghost), codeInstead(F)));
}

/* ------------------------------------------------ what went wrong ------------------------------------------------ */
// A finish the server refused. One that may still go through (a busy server, no connection) leaves the step as it is when
// the person pressed something (`g`); the rest end this sign-in.
async function refused(F, e, g = null) {
  const code = (e && e.code) || '', body = (e && e.body) || {};
  if (g && code === 'mail-cap' && ['sends', 'day'].includes(body.why)) throw said(CODE_WORDS[body.why]);
  if (g && [...PASSING, 'mail-cap', 'clock'].includes(code)) throw code === 'clock' ? said(ssoSay('clock').text) : e;
  await note.drop();
  if (code === 'forbidden') { elsewhere(F); return; }
  const held = code === 'removed' && body.why === 'held';
  const reason = code === 'sso-link' ? (['primary', 'changed'].includes(body.why) ? body.why : 'off') : code === 'expired' && g ? 'link-expired' : held ? 'held' : code;
  const S = F.S, email = typeof body.email === 'string' ? body.email : '', typed = (S.again && S.steps.mine) || S.email;
  if (code === 'not-invited' && S.again && same(email, S.steps.mine)) { S.email = email; S.steps.noLonger({ tid: null, invitations: [] }); return; }   // (this device's member, removed since)
  if (held && (!email || same(email, typed))) { S.email = typed; stopped(F); return; }
  if (['held', 'expired', 'link-expired', 'off', 'changed', 'primary', 'sso-relink', 'clock', 'not-invited', 'other-team'].includes(reason)) failed(F, reason, { email, typed: email && !same(email, typed) ? typed : '' }); else trouble(F, e);
}
const TITLE = 'Your sign-in did not finish';
// Anything the rest of Vdex has words for (banned, the terms, a busy server).
function trouble(F, e) {
  F.step(TITLE, h('p', { role: 'alert' }, why(e)), actions(act(F, 'Try again', () => leave(F)), codeInstead(F), closeBtn(F), stuck()));
}
// reason: a word of js/org/company-words.js; any other is `unknown`, and never repeated.
// typed: the address the person gave, where the company signed in another (`email`).
// Where the company has stopped the person's access neither another try nor a code can work: there is only Close.
function failed(F, reason, { email = '', typed = '', team = '', twice = false } = {}) {
  const shut = reason === 'held' && !typed, w = ssoSay(reason, { email, typed, team, twice, to: F.S.to }) || ssoSay('unknown'), on = k => (w.next === k ? 'btn primary' : ghost);
  const kids = [
    ['fresh', () => act(F, 'Sign in there again', () => leave(F, 'fresh'), on('fresh'))], ['other', () => another(F, on('other'))],
    ['again', () => act(F, 'Try again', () => leave(F, twice && !F.S.to ? 'fresh' : undefined), on('again'))],
    ['company', () => act(F, 'Sign in with your company', () => leave(F), on('company'))],
    ['code', () => codeInstead(F, on('code'))], ['close', () => h('button', { class: on('close'), type: 'button', onclick: () => F.close() }, 'Close')],
  ].filter(([k]) => (!shut || k === 'close') && (k === w.next || (k === 'code' && w.next !== 'company') || k === 'close' || (k === 'again' && !['fresh', 'company'].includes(w.next) && reason !== 'port-taken' && !typed) || (k === 'other' && reason === 'primary' && !F.S.again && !F.S.to))).sort((x, y) => (y[0] === w.next) - (x[0] === w.next));
  F.step(TITLE, h('p', { role: 'alert' }, w.text),
    w.ref ? h('p', { class: 'muted small' }, `Tell your admin: ${w.ref}`) : null,
    w.copy ? actions(h('button', { class: ghost, type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(w.copy); toast('Address copied'); } catch { toast('Could not copy. Select the address and copy it yourself.'); } } }, 'Copy the address')) : null,
    actions(kids.map(([, make]) => make()), stuck()));
}
