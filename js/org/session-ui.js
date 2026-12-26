// Vdex for Organisations: how often everyone signs in again (B6, A3; js/org/proto.js SESSION). Any admin chooses 1, 7 or
// 30 days on the Team page; the server keeps the choice with the signature of the admin's device that made it
// (cloudflare/org/policy.mjs) in one signed value with "company sign-in only" (whose switch is js/org/sso.js), and this
// device checks that signature against the log before it says who chose it. A sign-in then lasts that many days from the
// person's last real sign-in (an email code, or the company's), whatever they do in between: the token is renewed in the meantime (js/org/api.js renewWindow), but never past that end. A day before it (two hours
// before, for a day's session) this device says so once, with Sign in now; past it, the server refuses the sign-in and
// the shell's own "Sign in again" takes over (js/org/shell.js), which keeps the team's copy and what waits to be sent.
// Loaded by the Team page (the admin's card) and by the shell once a team opens (watch()).
import { h, sheet, toast, announce } from '../util.js';
import { SESSION, TIMES, sessionDays, noticeMs } from './proto.js';
import { verify } from './keys.js';
import { seal } from './act.js';
import * as api from './api.js';

const HOUR = 3600e3, isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const daysWords = d => (d === 1 ? 'every day' : `every ${d} days`);

// What an admin signed: the stored value without its `at`, `by` and `sig`: { session, ssoOnly? }.
const signedValue = p => { const v = {}; for (const k of Object.keys(p)) if (!['at', 'by', 'sig'].includes(k)) v[k] = p[k]; return v; };
// The policy as the server gave it, checked: { session, by, at, checked, both?, ssoOnly?, paused?, unsure? }. `by`: the member
// whose admin device signed it (as the log has the device now), or '' for the defaults. A value whose signature does not check, or whose signer
// is no admin's device, is not shown as anyone's (`checked: false`); the server applies it all the same, so it is said.
// `both`: it says something of "company sign-in only" too, so whoever signed it last may have changed that and not the length.
// `ssoOnly`: "company sign-in only" as an admin signed it; `paused`: what the server misses for it to hold (`enterprise`,
// `setup` or `domain`: the signed value is never rewritten, so both are shown). `unsure`: the server says it is on, and
// no admin's signature that checks does. js/org/sso.js shows all three.
export async function checked(x, got) {
  const p = got && isObj(got.policy) ? got.policy : null, session = sessionDays(got && got.session);
  if (!p) return { session, by: '', at: 0, checked: true };
  const st = x.state, mid = Object.keys(st.members).find(m => st.members[m].devices && st.members[m].devices[p.by]), m = mid ? st.members[mid] : null;
  const ok = !!m && m.role === 'admin' && typeof p.sig === 'string' && (await verify(m.devices[p.by].sign, 'policy', { t: x.tid, policy: signedValue(p), at: p.at }, p.sig).catch(() => false));
  const e = isObj(got.effective) ? got.effective : {}, only = p.ssoOnly !== true ? {} : { ...(ok ? { ssoOnly: true } : { unsure: true }), ...(PAUSED.includes(e.paused) ? { paused: e.paused } : {}) };
  return { session, by: ok ? mid : '', at: ok ? p.at : 0, checked: ok && p.session === session, ...('ssoOnly' in p ? { both: true } : {}), ...only };
}
const PAUSED = ['enterprise', 'setup', 'domain'];
const fetchIt = team => team._.req('policy', { quiet: true });
export async function read(team) { return checked(team._, await fetchIt(team)); }
// An admin's device sets part of it, { session } or { ssoOnly } (a number is a session): signed whole, with its entry in the
// activity log. It is one value, so the rest is what the team has now, read here; `was` names it, so that a change another
// admin makes meanwhile is a `conflict`, never undone. A switch no admin's signature vouches for is not signed for them
// in passing (`unsure`): it is set by itself first.
export async function set(team, patch) {
  const x = team._, want = typeof patch === 'number' ? { session: patch } : patch, got = await fetchIt(team), old = isObj(got.policy) ? got.policy : null, has = await checked(x, got);
  if (has.unsure && want.ssoOnly === undefined) throw Object.assign(new Error('unsure'), { code: 'unsure' });
  const policy = { session: has.session, ...(old && typeof old.ssoOnly === 'boolean' ? { ssoOnly: old.ssoOnly } : {}), ...want };
  const was = old && Number.isSafeInteger(old.at) ? old.at : 0, at = Math.max(Date.now(), was + 1);
  const entry = await seal(x, [want.session !== undefined ? { op: 'policy', k: 'team', r: 'policy', t: 'Sign-in', x: { session: policy.session } } : null, want.ssoOnly !== undefined ? { op: 'policy', k: 'team', r: 'only', t: 'Sign-in', x: { on: policy.ssoOnly } } : null]);
  return checked(x, await x.req('policy', { body: { policy, at, was, sig: await x.me.sign('policy', { t: x.tid, policy, at }), ...(entry ? { act: entry } : {}) } }));
}
// What went wrong, for both cards ('' for a code neither has words for).
export const setSay = e => ({ clock: 'This device’s clock is wrong. Correct it, then try again.', conflict: 'Another admin has just changed this. Look again, then choose.', replay: 'Another admin has just changed this. Look again, then choose.',
  unsure: 'Vdex could not check who set Company sign-in only. Set that again first, under Company sign-in below.' }[e && e.code] || '');

// The admin's card, under Team settings: the three choices and who made the current one.
export function card(el, team) {
  let on = true, got = null, busy = false, pick = 0;   // (pick: the choice not saved yet)
  const company = () => team._.company || {};   // (js/org/sso.js: { on, days }, as it last read them)
  const who = mid => { if (!mid) return ''; const m = team.member(mid) || {}; return mid === team.me.mid ? 'you' : m.name || m.email || 'an admin'; };
  // Choosing only marks a choice, so that an arrow key passing over one changes nothing for the team; Save sends it.
  const other = () => !!got && !!pick && pick !== got.session;
  const save = h('button', { class: 'btn primary small', type: 'button', 'data-session-save': '', hidden: true, onclick: () => choose(pick) }, 'Save');
  const draw = () => {
    if (!on) return;
    const now = pick || (got ? got.session : SESSION.dflt); save.hidden = !other(); save.disabled = busy;
    el.replaceChildren(h('div', { class: 'stack org-session', 'data-part': 'session' },
      h('p', { class: 'muted small' }, `Everyone in the team signs in again at least this often, with ${company().on ? 'your company’s sign-in or an email code' : 'an email code'}, counted from their last sign-in, whatever they do in between. A shorter time applies at once: anyone whose last sign-in is older is asked to sign in again.`),
      h('div', { role: 'radiogroup', 'aria-label': 'Sign in again' }, SESSION.days.map(d => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'org-session', value: String(d), checked: d === now, disabled: busy || !got, 'data-session': String(d), onchange: () => { pick = d; save.hidden = !other(); } }),
        h('span', null, d === 1 ? 'Every day' : `Every ${d} days`)))), save,
      got ? h('p', { class: 'muted small', 'data-session-said': '' }, got.by ? (got.both ? `The sign-in settings were last changed by ${who(got.by)}.` : `Set by ${who(got.by)}.`) : got.checked ? `The default: ${daysWords(SESSION.dflt)}.` : 'Vdex could not check who set this. Choose again to set it yourself.') : h('p', { class: 'muted small' }, 'Fetching…'),
      company().on && company().days ? h('p', { class: 'small', 'data-session-own': '' }, `Your company’s sign-in says ${daysWords(company().days)}, so that is used for people who sign in through it.`) : null));
  };
  const choose = async d => {
    if (busy || (got && got.session === d)) return;
    const had = el.contains(document.activeElement); busy = true; draw();
    try { got = await set(team, { session: d }); pick = 0; const said = `Everyone signs in again ${daysWords(d)}.`; toast(said); announce(said); }
    catch (e) { toast(setSay(e) || 'The change could not be saved. Check the connection and try again.'); if (e && ['conflict', 'replay'].includes(e.code)) { got = await read(team).catch(() => got); pick = 0; } }
    busy = false; draw();
    if (had && on && (!document.activeElement || document.activeElement === document.body)) { const r = el.querySelector('input:checked'); if (r) r.focus({ preventScroll: true }); }
  };
  draw();
  read(team).then(g => { got = g; draw(); }, () => { if (on) el.replaceChildren(h('p', { class: 'muted small' }, 'How often everyone signs in again could not be fetched. Check the connection.')); });
  return () => { on = false; };
}

// The notice: its words, said noticeMs() (proto.js) before the end (or '' while it is not due, or for a session from
// before B6, whose end the token alone says).
export function noticeText(s, t = Date.now()) {
  const end = api.sessionEnd(s); if (!end) return '';
  const left = end - t; if (left <= 0 || left > noticeMs(s.days)) return '';
  return s.days === 1 ? 'Vdex will ask you to sign in again within two hours.' : 'Vdex will ask you to sign in again tomorrow.';
}
// watch(team, signInAgain) → stop(): signInAgain({ again: 'fresh' }) asks the company, where the person signs in there, for a
// sign-in made now: one it still remembers would not move the end. It looks every few minutes while the team is open, and says the notice once for each
// session (a sheet with Sign in now; Later closes it).
export function watch(team, signInAgain) {
  let said = 0, stopped = false, asked = 0;
  // The team's session length, read again every hour (and as the team opens): an admin's change applies at once on the
  // server, so this device follows it (api.followDays) and says the notice by the new end.
  const follow = async () => {
    const x = team._;   // (asked by the tab that leads only, and never of a team this device is out of, or that is closed on it)
    if (Date.now() - asked < HOUR || !x || !x.leader || x.gone || x.stopped || x.shut || x.locked) return;
    asked = Date.now();
    try { const got = await team._.req('policy', { quiet: true }); if (!stopped && got) await api.followDays(sessionDays(got.session), team.tid); } catch { /* asked again in an hour */ }
  };
  const look = () => follow().then(() => api.session()).then(s => {
    if (stopped || !s || s.tid !== team.tid) return;
    const text = noticeText(s), end = api.sessionEnd(s); if (!text || said === end) return;
    said = end;
    const sh = sheet('Sign in again soon', h('div', { class: 'stack', 'data-session-notice': '' },
      h('p', null, text), h('p', { class: 'muted small' }, `${s.own ? 'Your company' : 'Your team'} asks everyone to sign in again ${daysWords(s.days)}. Signing in now starts the time again; what you change on this device is kept either way.`),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { sh.close(); signInAgain({ again: 'fresh' }); } }, 'Sign in now'), h('button', { class: 'btn ghost', type: 'button', onclick: () => sh.close() }, 'Later'))));
  }, () => {});
  const timer = setInterval(look, Math.min(TIMES.pollMs * 5, 10 * 60e3)), off = typeof team.on === 'function' ? team.on('sync', () => { look(); }) : () => {};   // (and at each pull: the session's own end is read from this device; the team's length at most hourly)
  look();
  return () => { stopped = true; clearInterval(timer); off(); };
}
