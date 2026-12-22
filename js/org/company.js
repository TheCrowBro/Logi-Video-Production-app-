// Vdex for Organisations: signing in with the person's company, on the web and Android (B6; docs/organisations-design.md
// §12.11). The address step of js/org/first-use.js asks the server whether an address signs in this way; from there on it
// is here: the step that says where the person is about to be sent, the way back, the first time's emailed code, and
// what went wrong (the words: js/org/company-words.js). The device signs each step (js/org/api.js signIn.company).
//
// The page is left for the provider's and opened again by its answer, behind the PIN like any start. What must outlast
// that is one sealed note in the team's cache, `meta.ssoGoing`:
//   { at, until, purpose: 'join' | 'again' | 'test', email (as typed), tid (again), linkAt (a join link's text), mode,
//     apps, host, stage: 'away' | 'code', fresh (already sent once to sign in anew), shown (said to be unfinished, once),
//     h, back (the hand-back, and when it came), mail, sent (the first time's code: to where, and whether it was mailed) }
// A hand-back with no such note here was started somewhere else: nothing of it goes to the server.
import { h, toast } from '../util.js';
import { SSO } from './proto.js';
import { kit, why, inTeam } from './first-use.js';
import { ssoSay, CODE_WORDS } from './company-words.js';
import { css } from './where.js';

const { begin, act, said, field, onEnter, closeBtn, load } = kit;
const MIN = 60e3, KEY = 'ssoGoing', wait = ms => new Promise(r => setTimeout(r, ms));
const note = {
  async get() { const { idb } = await load(); return (await idb.exists()) ? (await idb.open()).get('meta', KEY) : undefined; },
  async put(g) { await (await (await load()).idb.open()).put('meta', KEY, g); return g; },
  async drop() { const { idb } = await load(); if (await idb.exists()) await (await idb.open()).del('meta', KEY); },
};
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const b = text => h('strong', null, text);
const actions = (...kids) => h('div', { class: 'actions' }, kids);
const ghost = 'btn ghost';
const teamName = t => t.name || 'your team';

/* ------------------------------------------------ the ways on ------------------------------------------------ */
// The emailed code, always there: to the address typed.
const codeInstead = (F, cls = ghost) => act(F, 'Email me a code instead', async () => { await note.drop(); await (F.S.again ? F.S.steps.send(F.S.email) : kit.sendCode(F, F.S.email)); }, cls);
const another = (F, cls = ghost) => act(F, 'Use another account', () => leave(F, 'other'), cls);
const address = F => h('button', { class: ghost, type: 'button', onclick: () => { note.drop().catch(() => {}); if (F.S.again) F.S.steps.address(); else kit.signin(F, 'join'); } }, 'Use another address');

/* ------------------------------------------------ on the way out ------------------------------------------------ */
// The step before leaving: it says where the person will sign in. Vdex goes there only on their press.
// to: { host } as the server just gave it. `text`: something to say first.
export function step(F, to, text = '') {
  const S = F.S; S.host = to.host;
  F.step('Sign in with your company',
    text ? h('p', { role: 'status' }, text) : null,
    h('p', null, 'Your team uses your company’s sign-in for addresses at ', b(S.email.split('@').pop()), '. You sign in at ', b(S.host), ', then come back here.'),
    S.again ? null : h('ol', null, h('li', null, 'Sign in with your company.'), h('li', null, 'Type a code Vdex emails you. This is only asked the first time.'), S.linkAt ? null : h('li', null, 'An admin of your team lets this device in.')),
    actions(act(F, 'Sign in with your company', () => leave(F)), codeInstead(F), address(F)));
}
// To the provider. The address is asked for at the press, so it has its whole life left; if it leads somewhere else than
// was said, that is said first. `again` as js/org/api.js has it.
async function leave(F, again = '') {
  const S = F.S, m = await load(); m.api.signIn.kind = (await import('./where.js')).app();
  // (this sheet keeps what is typed in it; another that does is a form left open underneath)
  if (document.querySelectorAll('.sheet-back[data-keeps]').length > 1) throw said('Save or close what you are writing first: Vdex leaves this page for a moment.');
  let to; try { to = await m.api.signIn.company.start(S.email, { again, ms: 15000 }); } catch (e) { if (e && e.code === 'clock') throw said(ssoSay('clock').text); throw e; }
  if (!F.alive) return;
  if (!to) { await note.drop(); failed(F, 'off'); return; }
  if (to.host !== S.host) { step(F, to, S.host ? 'Your company’s sign-in has moved. Check the address below, then go on.' : ''); return; }
  const at = Date.now();
  await note.put({ at, until: at + SSO.goingMin * MIN, purpose: S.again ? 'again' : 'join', email: S.email, ...(S.again ? { tid: S.team.tid } : { linkAt: S.linkAt || '', mode: S.mode || '', apps: S.apps || '' }), host: to.host, stage: 'away', ...(again === 'fresh' ? { fresh: true } : {}) });
  location.assign(to.url);
  // The button stays out of reach while the page is going. If the browser brings this very page back (its Back button),
  // it carries on from here.
  const back = await new Promise(res => { const on = e => { if (e.persisted) { removeEventListener('pageshow', on); res(true); } }; addEventListener('pageshow', on); setTimeout(() => { if (document.visibilityState === 'visible') { removeEventListener('pageshow', on); res(false); } }, 20000); });
  if (back) { const g = await note.get(); if (g) await note.put({ ...g, shown: true }); step(F, to, UNFINISHED); }
}
const UNFINISHED = 'You came back before the sign-in finished. Nothing was changed.';

/* ------------------------------------------------ on the way back ------------------------------------------------ */
// The screens as they were when the person left, from the note. null: they no longer apply to this device.
async function screens(g, sw = {}) {
  const m = await load(), again = g.purpose === 'again', t = again ? m.space.current() : null;
  if (again ? !t || t.tid !== g.tid : inTeam()) return null;
  await css('shell');
  const F = begin('Signing you in');
  Object.assign(F.S, { email: g.email, host: g.host, fresh: !!g.fresh });
  if (again) F.S.steps = kit.againSteps(F, t);
  else Object.assign(F.S, { purpose: 'join', linkAt: g.linkAt, link: g.linkAt ? m.keys.readLink('#team=' + g.linkAt) : null, mode: sw.mode || g.mode, apps: sw.apps || g.apps });
  return F;
}
// back(what, { mode, apps }) → Promise, settled when the screens are closed. what: the hand-back, `x.<why>` when it
// failed, or `t` after an admin's test (their setup card reads the rest).
export async function back(what, sw) {
  const g = await note.get();
  if (what === 't' || (g && g.purpose === 'test')) { await note.drop(); if (inTeam() && window.logiGo) window.logiGo('team'); return undefined; }
  const F = g ? await screens(g, sw) : null;
  if (!F) { if (g) await note.drop(); return elsewhere(); }
  const bad = /^x\.(.*)$/s.exec(what);
  if (Date.now() > g.until) { await note.drop(); failed(F, 'expired'); } else if (bad) { await note.drop(); failed(F, bad[1]); } else finish(F, await note.put({ ...g, h: what, back: Date.now() }));
  return F.closed;
}
async function elsewhere(F) {
  await css('shell');
  F = F || begin('Sign in with your company');
  F.step('Sign in with your company',
    h('p', null, 'This sign-in was started in another window or app. Go back to where you started it, and choose Email me a code instead.'),
    h('p', { class: 'muted small' }, 'If you did not start it, close this: nobody has been signed in.'), actions(closeBtn(F)));
  return F.closed;
}
// unfinished(t?) → whether something was shown. At a start with no hand-back: a first time's code is asked for again, an
// answer that was still on its way is asked for again, and somebody who came back with nothing is told so, once.
export async function unfinished() {
  const g = await note.get(), now = Date.now();
  if (!g) return false;
  if (now > g.until) { await note.drop(); return false; }
  if (g.purpose === 'test') return false;
  const live = g.h && now - g.back < SSO.handbackSec * 1e3;
  if (g.stage !== 'code' && !live && g.shown) return false;
  while (!window.logiGo || !document.getElementById('app') || document.getElementById('app').inert) await wait(250);   // (nothing else over the app)
  const F = await screens(g);
  if (!F) { await note.drop(); return false; }
  if (g.stage === 'code') { if (g.sent) codeStep(F, g); else first(F, g); } else if (live) finish(F, g);
  else { await note.put({ ...g, shown: true }); step(F, { host: g.host }, UNFINISHED); }
  return true;
}
// The hand-back goes to the server, and again while there is no reaching it, for as long as it lives.
async function finish(F, g) {
  const m = await load(), line = h('p', { class: 'org-wait', role: 'status' }, 'Checking with your company’s sign-in…');
  F.step('Signing you in', line, actions(closeBtn(F)));
  const slow = setTimeout(() => { line.textContent = 'This is taking longer than usual. Vdex is still trying.'; }, 8000);
  let r = null, bad = null;
  try {
    for (;;) {
      try { r = await m.api.signIn.company.finish(g.h); break; } catch (e) {
        if (!F.alive) return;
        if (!['offline', 'timeout'].includes(e && e.code)) { bad = e; break; }
        if (Date.now() - g.back > SSO.handbackSec * 1e3) { await note.drop(); failed(F, 'expired'); return; }
        await wait(3000);
      }
      if (!F.alive) return;
    }
    if (F.alive) await (bad ? refused(F, bad) : answered(F, g, r));
  } catch (e) { console.warn('org:', e); await note.drop().catch(() => {}); trouble(F, e); } finally { clearTimeout(slow); }
}
async function answered(F, g, r) {
  const S = F.S;
  if (r.again) {                                                          // signed in there longer ago than the team allows
    await note.drop();
    if (S.fresh) return failed(F, 'auth-time-old', { twice: true });
    F.step('Sign in with your company', h('p', { role: 'status' }, 'Your company signed you in too long ago. Vdex is opening its sign-in once more.'), actions(closeBtn(F)));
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
    h('p', null, 'Your company signed you in as ', b(email), `, not ${F.S.email}.`),
    actions(another(F, 'btn primary'), act(F, `Carry on as ${email}`, on, ghost), codeInstead(F)));
}
// Another person than the one this device is in the team as: not signed in here, so nothing of this device's goes as them.
function stranger(F, email) {
  const { team, steps } = F.S;
  F.step('Another account',
    h('p', null, 'Your company signed you in as ', b(email), `, but this device is in ${teamName(team)} as `, b(steps.mine), `. Sign in to your company as ${steps.mine}, then try again.`),
    actions(act(F, 'Try again', () => leave(F, 'other')), codeInstead(F), closeBtn(F)));
}

/* ------------------------------------------------ the first time's code ------------------------------------------------ */
const CONFIRM = 'Check your email, just this once';
function first(F, g) {
  F.step(CONFIRM,
    h('p', null, 'Your company signed you in as ', b(g.mail), '. The first time, Vdex also checks that you can read that address. Vdex will email it a 6-digit code.'),
    actions(act(F, 'Send the code', () => mailCode(F, g)), another(F), codeInstead(F)),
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
    h('p', { class: 'muted small' }, 'It can take a few minutes: check your spam folder too. The code works for 15 minutes.'),
    field('org-code', 'The 6-digit code', box, 'If you cannot read that address, ask your admin to invite one you can.'),
    actions(go, act(F, 'Send a new code', () => mailCode(F, g, 'A new code is on its way.'), ghost), codeInstead(F)));
}

/* ------------------------------------------------ what went wrong ------------------------------------------------ */
// A finish the server refused. One that may still go through (a busy server, no connection) leaves the step as it is when
// the person pressed something (`g`); the rest end this sign-in.
async function refused(F, e, g = null) {
  const code = (e && e.code) || '', body = (e && e.body) || {};
  if (g && code === 'mail-cap' && body.why === 'sends') throw said(CODE_WORDS.sends);
  if (g && ['offline', 'timeout', 'busy', 'server', 'mail-cap', 'clock', 'not-ready', 'closed'].includes(code)) throw code === 'clock' ? said(ssoSay('clock').text) : e;
  await note.drop();
  if (code === 'forbidden') { elsewhere(F); return; }
  const reason = code === 'sso-link' ? (body.why === 'primary' ? 'primary' : 'off') : code === 'expired' && g ? 'link-expired' : code;
  if (['expired', 'link-expired', 'off', 'primary', 'sso-relink', 'clock', 'not-invited', 'other-team'].includes(reason)) failed(F, reason, { email: typeof body.email === 'string' ? body.email : '' }); else trouble(F, e);
}
const TITLE = 'Your sign-in did not finish';
// Anything the rest of Vdex has words for (banned, the terms, a busy server).
function trouble(F, e) {
  F.step(TITLE, h('p', { role: 'alert' }, why(e)), actions(act(F, 'Try again', () => leave(F)), codeInstead(F), closeBtn(F)));
}
// reason: a word of js/org/company-words.js; any other is `unknown`, and never repeated.
function failed(F, reason, { email = '', twice = false } = {}) {
  const w = ssoSay(reason, { email, twice }) || ssoSay('unknown'), on = k => (w.next === k ? 'btn primary' : ghost);
  const kids = [
    ['fresh', () => act(F, 'Sign in there again', () => leave(F, 'fresh'), on('fresh'))], ['other', () => another(F, on('other'))],
    ['again', () => act(F, 'Try again', () => leave(F, twice ? 'fresh' : ''), on('again'))],
    ['code', () => codeInstead(F, on('code'))], ['close', () => h('button', { class: on('close'), type: 'button', onclick: () => F.close() }, 'Close')],
  ].filter(([k]) => k === w.next || k === 'code' || k === 'close' || (k === 'again' && w.next !== 'fresh')).sort((x, y) => (y[0] === w.next) - (x[0] === w.next));
  F.step(TITLE, h('p', { role: 'alert' }, w.text),
    w.ref ? h('p', { class: 'muted small' }, `Tell your admin: ${w.ref}`) : null,
    w.copy ? actions(h('button', { class: ghost, type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(w.copy); toast('Address copied'); } catch { toast('Could not copy. Select the address and copy it yourself.'); } } }, 'Copy the address')) : null,
    actions(kids.map(([, make]) => make())));
}
