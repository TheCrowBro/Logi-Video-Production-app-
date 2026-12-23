// Vdex for Organisations: the staff list a company's provider keeps (Okta, Microsoft Entra; B6, Part C), the admins' side.
// The provider tells Vdex's server who is on its list (cloudflare/org/scim.mjs). Someone new waits here until an admin
// invites them; a member it takes off is locked out at once, and an admin finishes by removing them, or lets them back in.
//
// The token the provider uses is made on this device. The server is sent its hash, signed; the token itself is held in one
// variable of the open sheet and is wiped as that closes: it is never stored, logged or sent.
//
// Names and addresses are the provider's: they are only ever put on the page as text, with invisible characters left out.
//
// Loaded only when a page or a sheet asks for it.
//   card(el, team, o) → off()         the Team page's card, for admins. o.out(): why nothing can be done from this device just
//                                     now ('' if it can); o.changed(): notices of it, or a waiting device's, were dealt with; o.settled(): there is a
//                                     token now, or none (team._.staffList, which members.js strictRow() reads)
//   show()                            goes to the card
//   makerNote(team, mid, { stays })   → an element for a sheet on which `mid` stops being an admin, or null
//   lockedNote(team, mid)             → a line for when they have stopped being one and are locked out by it, or null
//   scimWords(team, got)              → { p, P, title, lines }: the provider by name, and how the list stands
import { h, toast, announce } from '../util.js';
import * as U from '../util.js';
import { SCIM, DEFAULT_PAGES, PAGE_LABEL } from './proto.js';
import { b64u, sha256, utf8, verify } from './keys.js';
import * as live from './live.js';
import { css, storeApp } from './where.js';
import { guideUrl, guideLink } from './guides.js';
import { say, said, flow, act, closeBtn, pinOk, refusedOut, inviteSheet, removeMember, dropJoins, plural, dateOf } from './members.js';
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const DAY = 86400e3, HOUR = 3600e3, isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const NAMES = { okta: 'Okta', entra: 'Microsoft Entra', other: 'your provider' };
const nameOf = provider => NAMES[provider] || NAMES.other, cap = t => t.slice(0, 1).toUpperCase() + t.slice(1);
// What a provider sent, fit to show: without its invisible characters (some turn text round; none stands for a space), on one line.
const clean = t => String(t || '').replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
// More (js/util.js) is newer than 1.6.0: a page started on an older build shows what it holds as buttons.
const moreOf = (items, o) => (U.moreButton ? U.moreButton(items, o) : items.filter(Boolean).map(i => h('button', { class: 'btn ghost small', type: 'button', onclick: i.onclick }, i.label)));

/* ---------------------------------------------------- the calls ---------------------------------------------------- */
// The server's answer (scim.mjs scimList), with who made the token as this device can check it: `maker`: the member, and
// `made`: 'ok', 'gone' (the device that signed for it is in the team no more) or 'bad' (the signature is not theirs).
export async function checked(x, got) {
  const g = { ...got, rows: (Array.isArray(got && got.rows) ? got.rows : []).map(r => ({ ...r, name: clean(r.name), address: clean(r.address), ...(r.also ? { also: clean(r.also) } : {}) })), counts: (got && got.counts) || {}, domains: (got && got.domains) || [] };
  x.staffList = !!g.token;   // (approving each new device goes on while it stands: members.js strictRow())
  if (!g.token) return g;
  const m = g.token.made || {}, st = x.state, mid = Object.keys(st.members).find(k => st.members[k].devices && st.members[k].devices[m.did]) || '', by = st.members[g.token.by];
  if (!mid) return { ...g, maker: by ? g.token.by : '', made: 'gone' };
  const good = mid === g.token.by && by.role === 'admin' && typeof m.sig === 'string' && (await verify(by.devices[m.did].sign, 'policy', { t: x.tid, scim: { do: 'make', hash: m.hash, was: m.was, revokeNow: m.revokeNow }, at: m.at }, m.sig).catch(() => false));
  return { ...g, maker: good ? mid : '', made: good ? 'ok' : 'bad' };
}
export const read = async (team, query = {}) => checked(team._, await team._.req('people', { query, quiet: true }));
// The rows somebody has to look at come first, a page at a time: `more(row)`: whether to go on after a page that ends with
// it. By itself: until everybody who needs something is there, so that none of them is ever missing from what is shown.
const NEEDS = ['held', 'back', 'told'], needs = r => NEEDS.includes(r.state) || !!r.moved;
export async function readOn(team, more = needs, on = () => true) {
  const g = await read(team), have = new Set(g.rows.map(keyOf));
  while (g.next && g.rows.length && more(g.rows.at(-1)) && on()) { const p = await read(team, { after: g.next }); for (const r of p.rows) if (!have.has(keyOf(r))) { have.add(keyOf(r)); g.rows.push(r); } g.next = p.rows.length ? p.next : null; }
  return g;
}
const keyOf = r => r.id || r.mid;
const post = async (team, body) => checked(team._, await team._.req('people', { body }));
const signedOver = async (team, purpose, fields, at = Date.now()) => ({ at, sig: await team._.me.sign(purpose, { t: team._.tid, ...fields, at }) });
export const setup = (team, provider) => post(team, { do: 'setup', provider });
export const hide = (team, what) => post(team, { do: 'hide', ...what });
export async function lift(team, mid, hold) { return post(team, { do: 'lift', mid, hold, ...(await signedOver(team, 'scimLift', { mid, hold })) }); }
export async function revoke(team, was) { const say_ = { do: 'revoke', was }; return post(team, { ...say_, ...(await signedOver(team, 'policy', { scim: say_ })) }); }
// A token for the address the server gave: `vsc1.`, the address's own number, and 32 random bytes; and its hash, which is
// all the server is sent.
export async function newToken(base) {
  const rid = String(base || '').split('/').pop(); if (!/^[0-9a-f]{32}$/.test(rid)) throw new Error('no address');
  const token = 'vsc1.' + rid + '.' + b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: b64u.enc(await sha256(utf8(token))) };
}
// The request that has a token taken: made once, and sent again as it is while its answer is not known. `was`: the token
// the admin was shown (0: none): the server refuses when it is another by now.
export async function askFor(team, got, hash, revokeNow, was = got.token ? got.token.at : 0) {
  const scim = { do: 'make', hash, was, revokeNow };
  return { ...scim, ...(await signedOver(team, 'policy', { scim }, Math.max(Date.now(), (got.floor || 0) + 1))) };
}

/* ---------------------------------------------------- the words ---------------------------------------------------- */
const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const long = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
// 'today at 14:10', 'yesterday at 14:10', '5 January 2027 at 14:10'
function when(t, now = Date.now()) {
  const day = d => new Date(d).toDateString();
  return (day(t) === day(now) ? 'today' : day(t) === day(now - DAY) ? 'yesterday' : long(t)) + ' at ' + clock(t);
}
const member = (team, mid) => (mid && team.member(mid)) || null;
const whoIs = (team, r) => { const m = member(team, r.mid); return clean((m && (m.name || m.email)) || r.name || r.address) || 'someone'; };
const short = name => (name.includes('@') ? name : name.split(' ')[0]);
const JOIN = 'https://vdex.crowmade.app';

// How the staff list stands, for an admin: `lines` [{ text, warn, key }], the first one the state itself.
export function scimWords(team, got, now = Date.now()) {
  const p = nameOf(got.provider), P = cap(p), t = got.token, lines = [], line = (key, text, warn = false) => lines.push({ key, text, warn }), who = mid => (mid === team.me.mid ? 'you' : clean((member(team, mid) || {}).name) || 'an admin');
  const any = !!t || got.counts.all > 0 || got.counts.held > 0 || got.counts.told > 0;
  if (!got.ent) {
    if (!any) line('sell', storeApp() ? '' : 'When someone starts or leaves, Okta or Microsoft Entra can tell Vdex. It comes with Enterprise: see Team settings, Subscription.');
    else line('ended', `Enterprise has ended, so Vdex no longer takes changes from ${p}. Remove leavers yourself.` + (got.missed ? ` It has tried ${plural(got.missed.n, 'time')} since.` : ''), true);
  } else if (!t) {
    if (!got.domains.length) line('domain', 'First prove your email domain. Vdex only locks out people whose address is at a domain you have proven.');
    else if (!got.strict) line('strict', 'First turn on “Approve each device myself”, so nobody gets in on your provider’s word alone.');
    if (got.off && got.off.why === 'maker') line('maker', `The token was switched off because ${who(got.off.mid)}, who made it, is no longer an admin. ${P} cannot tell Vdex who leaves until you make a new one and paste it in there.`, true);
    else if (got.off) line('off', `Off. ${P} cannot tell Vdex about people. Remove leavers yourself.`);
    else if (!lines.length) line('none', 'Not set up.');
  } else {
    if (!t.used) line('unused', `Waiting to hear from ${p}. Paste the address and the token there, then press its test button.`);
    else if (got.provider === 'entra' && t.last && now - t.last > SCIM.quietHours * HOUR) line('quiet', `Vdex has not heard from Microsoft Entra since ${when(t.last, now)}. It normally calls about every 40 minutes. In Entra, open the app, Provisioning, and look for a message there. Until it is back, remove leavers yourself.`, true);
    else if (!got.counts.all) line('empty', `${P} is connected. It has not sent anyone yet: assign people to Vdex there.`);
    else line('on', `On. Last heard from ${p} ${when(t.last || t.at, now)}.` + (got.provider === 'okta' ? ' Okta only calls when something changes, so a quiet week is normal.' : ''));
    if (t.prevUntil) {
      const late = t.prevUntil - now < 2 * DAY && t.oldAt && now - t.oldAt < DAY && (got.provider !== 'okta' || t.oldAt > t.at);
      line('two', late ? `${P} is still using the old token. It stops working on ${when(t.prevUntil, now)}.` : `The old token works until ${when(t.prevUntil, now)}. Paste the new one in at ${p} before then.`, !!late);
    }
    if (got.made === 'gone') line('device', `${cap(who(got.maker))} made this token on a device that is no longer in the team. If that device was lost, make a new token and stop the old one now.`, true);
    else if (got.made === 'bad') line('bad', 'Vdex could not check who made this token. Make a new one to be sure.', true);
    if (!got.domains.length) line('lapsed', `None of your email domains is proven any more, so nobody is locked out when ${p} removes them. See Domains.`, true);
    if (got.entUntil) line('grace', `Enterprise has ended. ${P} can keep telling Vdex about people until ${long(got.entUntil)}.`);
    else if (got.missed) line('back', `Vdex is taking changes from ${p} again. Changes it sent while Enterprise was off were not taken: look down your people for anyone who has left.`, true);
    if (got.counts.all >= SCIM.users) line('full', `Vdex holds ${SCIM.users.toLocaleString()} people from ${p} and cannot take more. Assign only the people who need Vdex.`, true);
  }
  return { p, P, title: `Staff list from ${p}`, lines: lines.filter(l => l.text) };
}
// A refusal of these calls, in plain words.
export function scimSay(e, team, name = '') {
  const c = e && e.code, b = (e && isObj(e.body) && e.body) || {};
  if (e && e.said) return e.message;
  if (c === 'domain-proof') return 'Prove a domain first.';
  if (c === 'conflict' && b.why === 'hold') return `${name || 'They'} ${name ? 'was' : 'were'} locked out again meanwhile. Look again first.`;
  if (c === 'enterprise') return 'Enterprise has ended, so Vdex no longer takes changes from your provider.';
  return say(e, { team, name });
}
const inviteSay = (e, team, name) => {
  const c = e && e.code;
  if (e && e.said) return e.message;
  if (c === 'other-team') return `${name} is in another team in Vdex, and can be in one at a time. Ask ${name} to leave it first.`;
  if (c === 'member' || c === 'exists') return `${name} is in the team already.`;
  if (c === 'invited') return `${name} has been invited already.`;
  if (c === 'offline' || c === 'timeout') return 'You are offline. Nobody was invited.';
  return say(e, { team, name });
};
const FOR_ALL = ['seats', 'over-seats', 'read-only', 'offline', 'timeout', 'forbidden', 'removed', 'ended', 'unauthorised', 'closed', 'not-ready', 'busy-day']; // refusals that are true for whoever is next too

/* ------------------------------------------------------- copying ------------------------------------------------------- */
async function copy(text, what, el) {
  try { await navigator.clipboard.writeText(text); toast(what + ' copied'); return true; } catch {
    if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    toast('Could not copy. Press and hold the text to copy it.'); return false;
  }
}
const copyRow = (label, text, data) => {
  const code = h('code', { class: 'org-dom-text', dir: 'ltr', 'data-scim-value': data }, text);
  return h('div', { class: 'org-dom-value' }, h('span', { class: 'muted small' }, label), code, h('button', { class: 'btn ghost small', type: 'button', 'data-scim': 'copy-' + data, onclick: () => copy(text, label, code) }, 'Copy the ' + label.toLowerCase().replace(/ for .*$/, '')));
};

/* -------------------------------------------------- making the token -------------------------------------------------- */
const STEPS = {
  okta: ['In Okta open Applications, Create App Integration, Classic experience, and choose SWA - Secure Web Authentication. SWA is only the kind of app that can carry a staff list: nobody signs in to Vdex with it. This may be a second app beside the one for company sign-in: give people both.', 'In that app open General, App Settings, Edit, set Provisioning to SCIM, and save.', 'Under Provisioning, Integration, paste the address into “SCIM connector base URL”.', 'In “Unique identifier field for users” type userName.', 'Tick “Push New Users” and “Push Profile Updates”. Leave groups off.', 'Set “Authentication Mode” to HTTP Header and paste the token into “Authorization”, then save. With or without the word Bearer before it, Vdex takes it.', 'Under “To App” turn on “Create Users”, “Update User Attributes” and “Deactivate Users”. Without “Deactivate Users” Vdex is never told who leaves.', 'Assign the people who use Vdex.'],
  entra: ['In Entra open Enterprise apps, New application, Create your own application, and choose the one for an app you don’t find in the gallery.', 'Open Provisioning, New configuration.', 'Paste the address into “Tenant URL” and the token into “Secret token”.', 'Press “Test Connection”, then “Create”.', 'Under Attribute mapping turn groups off, and delete the row for displayName.', 'Under Users and groups assign the people who use Vdex. People in a group inside a group are not sent.', 'Try one person with “Provision on demand”.', 'Under Overview, Properties, turn on notification emails and “accidental deletions prevention”, with a number well below the size of your team. If it holds back a real leaver, Entra emails you: allow it there, and remove the person in Vdex meanwhile.', 'Press “Start provisioning”.'],
  other: ['In your provider, add an app that keeps people in step by SCIM 2.0.', 'Give it the address and the token. It sends the token in the Authorization header, with or without the word Bearer before it.', 'Have it send userName as the unique name, and each person’s work email address.', 'Turn on creating, updating and switching off people. Leave groups off.', 'Assign the people who use Vdex.'],
};
const steps = provider => STEPS[provider] || STEPS.other;
const ONCE = 'Vdex shows this token once. It cannot show it again; you can always make a new one. Treat it like a password: anyone who has it can lock your staff out.';
const providers = now => h('fieldset', { class: 'org-pages' }, h('legend', null, 'Your provider'), ['okta', 'entra', 'other'].map(v => radio('org-scim-provider', v, v === 'other' ? 'Another provider' : NAMES[v], v === now)));
const provided = F => { const v = (F.s.el.querySelector('[name=org-scim-provider]:checked') || {}).value; if (!v) throw said('Choose who keeps your staff list.'); return v; };
// The token as an admin was shown it: another by now, or switched off since, is another admin's doing.
const markOf = got => [got.token ? got.token.at : 0, got.off ? got.off.at : 0].join();
const radio = (name, value, label, on) => h('label', { class: 'check' }, h('input', { type: 'radio', name, value, checked: on }), h('span', null, label));

// The setup, one thing a step: which provider, what will happen, the address and the token, and the wait for its first
// call. `again`: a new token for a list that is set up already (with one in use: whether that goes on for a week).
export function setupSheet(team, got, { again = false, redraw = () => {} } = {}) {
  if (refusedOut(team)) return null;
  css('people');
  let provider = got.provider, seen = markOf(got), secret = null, body = null, pasted = false, wait = 0; // (secret: the token. Nothing else ever holds it.)
  const wipe = () => { secret = null; body = null; };
  const open = first => {
    const F = flow(again ? 'Make a new token' : 'Set up the staff list', { keeps: true });
    F.onClose = () => {
      clearTimeout(wait); for (const el of F.s.el.querySelectorAll('[data-scim-value]')) el.textContent = '';
      if (!secret || pasted) { wipe(); redraw(); return; }
      // Closed (by Escape and Android's back button too) with the token on screen: asked once.
      const Q = flow('Have you copied the token?', { keeps: true }); let back = false;
      Q.onClose = () => { if (back) open(shown); else { wipe(); redraw(); } };
      Q.step('Have you copied the token?', h('p', null, 'Vdex cannot show it again.'), h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', 'data-scim': 'go-back', onclick: () => { back = true; Q.close(); } }, 'Go back'), closeBtn(Q, 'Close')));
    };
    first(F);
  };
  const which = F => F.step('Who keeps your staff list?',
    providers(provider),
    h('p', { class: 'muted small' }, 'Google Workspace: not offered yet.'),
    team.members().filter(m => m.role === 'admin').length < 2 ? h('p', { class: 'small', 'data-scim-alone': '' }, 'You are the only admin. If you leave, nobody can lock you out or take over without your recovery key. Make a second admin first: open someone in Members.') : null,
    h('div', { class: 'actions' }, act(F, 'Carry on', async () => { provider = provided(F); got = await setup(team, provider); what(F); }, 'btn primary', { team }), closeBtn(F, 'Not now')));
  const what = F => {
    seen = markOf(got); const p = nameOf(provider), one = got.domains.length === 1 ? got.domains[0] : 'a domain you have proven';
    F.step('What will happen',
      h('ul', null, h('li', null, 'New people wait here until an admin invites them. They take no seat until then.'),
        h('li', null, `When ${p} removes someone at ${one}, Vdex locks them out at once. You then finish by removing them.`),
        h('li', null, `Admins, freelancers and guests are never locked out by ${p}. Vdex tells you instead.`),
        provider === 'okta' ? h('li', null, 'Suspending someone in Okta does not tell Vdex. Deactivate them, or take Vdex away from them there.') : null,
        provider === 'entra' ? h('li', null, 'Entra tells Vdex about every 40 minutes, so allow that long. If someone must be out now, remove them in Vdex.') : null),
      h('div', { class: 'actions' }, act(F, 'Make the token', () => make(F, false), 'btn primary', { team }), closeBtn(F, 'Not now')));
  };
  const change = F => {
    seen = markOf(got); const p = nameOf(provider), t = got.token, bad = t && got.made !== 'ok', name = t ? whoIs(team, { mid: got.maker }) : '';
    F.step('Make a new token',
      t ? [bad ? h('p', { class: 'small warn' }, got.made === 'gone' ? `${name === 'someone' ? 'An admin' : name} made the old token on a device that is no longer in the team.` : 'Vdex could not check who made the old token.') : null,
        h('fieldset', { class: 'org-pages' }, h('legend', null, 'The old token'), radio('org-scim-old', 'keep', 'The old one keeps working for 7 days', !bad), radio('org-scim-old', 'stop', 'Stop the old one now', bad)),
        h('p', { class: 'muted small' }, `Once the old one stops, ${p} cannot tell Vdex who leaves until you paste the new one in.`)] : h('p', null, `You then paste it in at ${p}.`),
      h('div', { class: 'actions' }, act(F, 'Make a new token', () => make(F, !!t && (F.s.el.querySelector('[name=org-scim-old]:checked') || {}).value === 'stop'), 'btn primary', { team }), closeBtn(F, 'Not now')));
  };
  // The list as it is now, unless another admin changed the token since this one was shown it: they look again first.
  const fresh = async F => {
    const g = await read(team), same = (body && g.token && g.token.made && g.token.made.hash === body.hash) || markOf(g) === seen; got = g; if (same || !F.alive) return F.alive;
    body = null; if (got.token || got.off) change(F); else what(F);
    throw said(scimSay({ code: 'conflict', body: { why: 'token' } }, team));
  };
  const make = async (F, stopOld) => {
    if (refusedOut(team) || !(await pinOk(`make a token for ${nameOf(provider)}`))) return;
    body = null; if (!(await fresh(F))) return;
    const made = await newToken(got.base); body = await askFor(team, got, made.hash, stopOld);
    await send(F, made.token);
  };
  // `held`: the token, not shown until the server is known to have taken it.
  const send = async (F, held) => {
    try { got = await post(team, body); } catch (e) {
      if (!['offline', 'timeout', 'server', 'busy', 'replay'].includes(e && e.code)) throw said(scimSay(e, team));
      F.step('The token is not made yet', h('p', null, 'Vdex could not tell whether the token was made. Try again.'), h('div', { class: 'actions' }, act(F, 'Try again', async () => {
        if (!(await fresh(F))) return;
        if (got.token && got.token.made && got.token.made.hash === body.hash) { arrived(F, held); return; }
        if (Math.abs(Date.now() - body.at) > 60e3) body = await askFor(team, got, body.hash, body.revokeNow, body.was);
        await send(F, held);
      }, 'btn primary', { team }), closeBtn(F, 'Not now')));
      return;
    }
    arrived(F, held);
  };
  const arrived = (F, held) => { if (!F.alive) return; secret = held; pasted = false; shown(F); };
  const shown = F => {
    const p = nameOf(provider), list = steps(provider), base = got.base, full = guideUrl('scim', provider);
    const words = [`Setting up Vdex in ${p}`, '', `Address: ${base}`, '', ...list.map((s, i) => `${i + 1}. ${s}`), '', 'The token is not in this message: you will be given it another way.', ...(full ? [`The full guide: ${full}`] : [])].join('\n');
    F.step(`Copy these into ${p}`,
      copyRow(`Address for ${p}`, base, 'address'), copyRow('Token', secret, 'token'),
      h('p', { class: 'small' }, ONCE),
      h('p', { class: 'muted small' }, provider === 'entra' ? 'Entra calls them the Tenant URL and the Secret token.' : provider === 'okta' ? 'Okta calls them the SCIM connector base URL and Authorization.' : null),
      h('details', { class: 'org-earlier', open: true }, h('summary', null, `What to do in ${p}`), h('ol', null, list.map(s => h('li', { class: 'small' }, s)))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-scim': 'pasted', onclick: () => { pasted = true; wipe(); waiting(F); } }, 'I have pasted them in'),
        h('button', { class: 'btn ghost', type: 'button', 'data-scim': 'send-steps', onclick: () => { if (navigator.share) navigator.share({ title: `Setting up Vdex in ${p}`, text: words }).catch(() => {}); else copy(words, 'The steps'); } }, 'Send the steps to someone'), guideLink(h, full, `Full steps for ${provider === 'other' ? 'another provider' : p}`)),
      h('p', { class: 'muted small' }, 'The steps go without the token. Give it to them another way.'));
  };
  // Asked every 5 seconds for 2 minutes, while it can be seen.
  const waiting = F => {
    const p = nameOf(provider), line = h('p', { role: 'status', 'data-scim-wait': '' }, `Waiting to hear from ${p}. Press its test button now.`), more = h('div', { class: 'actions' }, closeBtn(F, 'Close'));
    const from = (got.token && got.token.at) || 0; let left = 24;
    const look = async () => {
      if (!F.alive) return;
      if (document.visibilityState !== 'hidden') {
        left--; try { got = await read(team); } catch { /* asked again */ }
        if (!F.alive) return;
        if (got.token && got.token.at >= from && got.token.used) { line.textContent = `${cap(p)} reached Vdex ${when(got.token.last || Date.now())}.`; more.replaceChildren(closeBtn(F, 'Done')); return; }
      }
      if (left > 0) { wait = setTimeout(look, 5000); return; }
      line.textContent = 'Nothing yet. Check that the address and the token were pasted whole, with no space at the end. You can close this: the card will show when it arrives.';
      more.replaceChildren(h('button', { class: 'btn primary', type: 'button', onclick: () => { left = 1; look(); } }, 'Check again'), ...[guideLink(h, guideUrl('scim', 'trouble'), 'What to check')].filter(Boolean), closeBtn(F, 'Close'));
    };
    F.step(`Waiting to hear from ${p}`, line, more); wait = setTimeout(look, 1500);
  };
  open(again ? change : which);
  return true;
}
function providerSheet(team, got, redraw) {
  if (refusedOut(team)) return;
  css('people'); const F = flow('Change provider', { keeps: true });
  F.step('Who keeps your staff list?', providers(got.provider), h('p', { class: 'small' }, 'This changes the names and the steps Vdex shows. The address and the token stay as they are. If you are moving to another provider, make a new token for it too.'),
    h('div', { class: 'actions' }, act(F, 'Save', async () => { const v = provided(F); try { await setup(team, v); } catch (e) { throw said(scimSay(e, team)); } F.close(); redraw(); toast(`Your staff list comes from ${nameOf(v)}.`); }, 'btn primary', { team }), closeBtn(F, 'Not now')));
}
function offSheet(team, got, redraw) {
  if (refusedOut(team)) return;
  css('people'); const F = flow('Switch the token off?', { keeps: true });
  F.step('Switch the token off?', h('p', null, `${cap(nameOf(got.provider))} can no longer tell Vdex about people. Nobody is let in or locked out by this. The people listed here stay.`),
    h('div', { class: 'actions' }, act(F, 'Switch it off', async () => {
      if (!(await pinOk('switch the token off'))) return;
      try { await revoke(team, got.token.at); } catch (e) { throw said(scimSay(e, team)); }
      F.close(); redraw(); toast('The token is off.'); announce('The token is off.');
    }, 'btn danger', { team }), closeBtn(F, 'Keep it')));
}

/* ----------------------------------------------- before the maker goes ----------------------------------------------- */
// On the sheets where `mid` stops being an admin: the token they made stops with it; and (`stays`: they are a plain member
// from then on) someone the provider has removed already is locked out by it. null when neither is so, or it cannot be known
// now (the sheet does not wait for it).
export async function makerNote(team, mid, { stays = false } = {}) {
  let got; try { got = await readOn(team); } catch { return null; }
  // (`old`: they made the one before it, which the provider goes by until it has been given the new one)
  const made = !!got.token && got.token.by === mid, old = !made && !!got.token && !!got.token.prevUntil && got.token.prevBy === mid && !got.token.used, off = stays ? got.rows.find(r => r.mid === mid && r.state === 'told') : null, locks = off && (off.proven || !off.address); // (its own row gone from the list: no address)
  if (!made && !old && !locks) return null;
  const p = nameOf(got.provider), me = mid === team.me.mid, who = me ? 'you' : short(whoIs(team, { mid }));
  const el = h('div', { class: 'org-notice', 'data-scim-maker': '' }, made ? h('p', null, `${cap(who)} made the token ${p} uses. When ${who} ${me ? 'stop' : 'stops'} being an admin it stops working, and ${p} cannot tell Vdex who leaves until it has a new one.`) : null,
    old ? h('p', { 'data-scim-old': '' }, `${cap(who)} made the old token, which ${p} may still be using. It stops when ${who} ${me ? 'stop' : 'stops'} being an admin: paste the new one in first.`) : null,
    locks ? h('p', { 'data-scim-locks': '' }, `${cap(p)} has removed ${who}. Once ${who} is a member, Vdex ${off.proven ? 'locks' : 'may lock'} them out at once: see Staff list then.`) : null,
    me || !made || !got.ent || !got.strict || !got.domains.length ? null : h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { const x = el.closest('.sheet') && el.closest('.sheet').querySelector('.sheet-head [aria-label="Close"]'); if (x) x.click(); setTimeout(() => setupSheet(team, got, { again: true }), 0); } }, 'Make a new token first')));
  return el;
}

// They are a member now: whether that locked them out.
export async function lockedNote(team, mid) {
  let got; try { got = await readOn(team); } catch { return null; }
  const r = got.rows.find(x => x.mid === mid && (x.state === 'held' || x.state === 'back')); if (!r) return null;
  const s = short(whoIs(team, r)); return h('p', { class: 'warn', 'data-scim-locked': '' }, `${cap(nameOf(got.provider))} had removed ${s}, so ${s} is locked out now. Finish in Staff list.`);
}

/* ---------------------------------------------------- let back in ---------------------------------------------------- */
const askBack = name => `${name}, you can use the team on Vdex again. Open Vdex and sign in again.`;
function backSheet(team, got, rows, after) {
  if (refusedOut(team)) return;
  css('people'); const many = rows.length > 1, P = cap(nameOf(got.provider)), name = short(whoIs(team, rows[0])), off = rows.filter(r => r.state === 'held').length, asks = r => (member(team, r.mid) || {}).state === 'invited', fresh = !many && asks(rows[0]), F = flow('Let back in', { keeps: true });
  const go = async () => {
    if (refusedOut(team) || !(await pinOk(many ? `let ${rows.length} people back in` : `let ${name} back in`))) return;
    if (!many) {
      try { await lift(team, rows[0].mid, rows[0].hold.id); } catch (e) { after(); throw said(e && e.code === 'not-found' ? `${name} is no longer locked out: another admin has let ${name} back in, or removed them.` : e && ['offline', 'timeout', 'server'].includes(e.code) ? `${name} is still locked out. Try again.` : scimSay(e, team, name)); }
      after(); announce(fresh ? `${name} can join.` : `${name} can come back.`);
      if (fresh) { F.step(`${name} can join`, h('p', { role: 'status' }, `The invitation works again. Tell ${name} to join.`), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(asked(team), 'Message') }, 'Copy a message'), closeBtn(F, 'Done'))); return; }
      F.step(`${name} can come back`, h('p', { role: 'status' }, `${name} can come back. Tell ${name} to open Vdex and sign in again.`), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(askBack(name), 'Message') }, 'Copy a message'), closeBtn(F, 'Done')));
      return;
    }
    const { run } = await import('./bulk.js'), line = h('p', { role: 'status' }, ''); let stop = '';
    F.step('Letting them back in', line);
    const out = await run(team, rows, async r => { if (stop) return { skip: stop }; try { await lift(team, r.mid, r.hold.id); return []; } catch (e) { if (e && e.code === 'not-found') return []; if (e && FOR_ALL.includes(e.code)) stop = scimSay(e, team); throw said(scimSay(e, team, short(whoIs(team, r)))); } }, { onProgress: (i, n) => { line.textContent = `${i} of ${n}`; } });
    after(); const done = out.filter(o => o.state === 'done').length, text = `${plural(done, 'person', 'people')} can come back. Tell them to open Vdex and sign in again${rows.some(asks) ? ', or, if they had not joined yet, to join with their invitation' : ''}.`;
    F.step('Let back in', h('p', { role: 'status' }, text), out.filter(o => o.state !== 'done').map(o => h('p', { class: 'small warn' }, `${whoIs(team, o.item)}: ${o.why}`)), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
  };
  F.step(many ? `Let all ${rows.length} back in?` : `Let ${name} back in?`,
    many ? h('p', null, `Do this if the wrong group was changed at ${nameOf(got.provider)}.` + (off ? ' Put it right there first.' : '')) : null,
    !many && off ? h('p', { class: 'warn' }, `${P} still says ${name} has left. If ${name} should be in, put that right in ${nameOf(got.provider)} too. Vdex will not lock ${name} out again unless ${nameOf(got.provider)} takes ${name} off again after putting them back.`) : null,
    h('p', null, many ? 'They can use the team again after signing in. Nothing was lost: changes they had not sent go up then.' : fresh ? `${name} had not joined yet. The invitation works again after this.` : `${name} can use the team again after signing in. Nothing was lost: changes ${name} had not sent go up then.`),
    h('div', { class: 'actions' }, act(F, many ? `Let all ${rows.length} back in` : `Let ${name} back in`, go, 'btn primary', { team, name }), closeBtn(F, 'Not now')));
}

/* ------------------------------------------------------ inviting ------------------------------------------------------ */
const oneTap = r => r.state === 'waiting' && r.proven && r.plain && !r.also && !r.twin && !!r.address;
const changedSay = (team, r, got) => `${cap(nameOf(got.provider))} has just changed ${short(whoIs(team, r))}’s details. Look again before inviting.`;
// Asked for again just before: what the provider says of them may have changed since it was drawn.
async function same(team, r, got) {
  const g = await read(team, { id: r.id }), now = g.rows[0];
  if (!now || !oneTap(now) || now.address !== r.address || now.name !== r.name) throw said(changedSay(team, r, got));
  return g;
}
const giveMembers = `They join as members and get ${DEFAULT_PAGES.map(p => PAGE_LABEL[p]).join(', ')}.`;
async function invite(team, r, got) {
  const g = await same(team, r, got);
  const out = await team.admin.invite({ email: r.address, name: r.name, pages: [...DEFAULT_PAGES], role: 'member', mail: g.mailLeft > 0 });
  return out.mail || (g.mailLeft > 0 ? '' : 'cap');
}
const mailLeft = got => Math.max(0, Number(got.mailLeft) || 0);
// The ordinary invitation, with what the provider said filled in and shown large: for whoever is not one tap. Read again
// just before each thing the sheet sends: what was looked at must still be so. (`mid`: their invitation stands already, so
// how they stand is another now, and rightly.) An address the admin typed instead is the admin's own to look at.
const DRAWN = ['name', 'address', 'also', 'proven', 'twin'];
function otherWay(team, r, got, redraw) {
  const before = async (p, mid) => {
    if (![r.address, r.also].some(a => a && a.toLowerCase() === p.email)) return;
    const now = (await read(team, { id: r.id })).rows[0], stands = now && (mid ? ['invited', 'member'].includes(now.state) : now.state === r.state);
    if (!stands || DRAWN.some(k => (now[k] || '') !== (r[k] || ''))) throw said(changedSay(team, r, got));
  };
  const F = inviteSheet(team, redraw, { before }); if (!F) return;
  const mail = F.s.el.querySelector('#org-invite-email'), name = F.s.el.querySelector('#org-invite-name'); if (!mail || !name) return;
  const use = a => { mail.value = a; big.textContent = a; }, big = h('strong', { class: 'org-dom-text', dir: 'ltr', 'data-scim-big': '' }, '');
  const P = cap(nameOf(got.provider)), who = short(whoIs(team, r));
  mail.closest('.field').before(h('div', { class: 'stack' }, h('p', null, 'Look at the address before you send this:'), big,
    r.proven ? null : h('p', { class: 'small warn' }, 'It is not at a domain you have proven.'), r.plain ? null : h('p', { class: 'small warn' }, 'It has letters that may look like others.'),
    r.also ? [h('p', { class: 'small' }, `${P} signs ${who} in as ${r.also}, not ${r.address}. If your team uses company sign-in, invite the address ${who} signs in with.`), h('div', { class: 'actions' }, [r.also, r.address].filter(Boolean).map(a => h('button', { class: 'btn ghost small', type: 'button', onclick: () => use(a) }, `Use ${a}`)))] : null));
  mail.addEventListener('input', () => { big.textContent = mail.value.trim(); }); name.value = r.name; use(r.address || r.also || '');
}
async function everyone(team, got, redraw) {
  if (refusedOut(team)) return;
  css('people'); const F = flow('Invite everyone', { keeps: true }); let stopped = false; F.onClose = () => { stopped = true; redraw(); };
  F.step('Invite everyone', h('p', { role: 'status' }, 'Fetching…'));
  let all = [], g = null;
  try { g = await read(team); all = [...g.rows]; for (let at = g.next, i = 0; at && i < 60 && !stopped; i++) { const more = await read(team, { after: at }); all.push(...more.rows); at = more.next; } } catch (e) { F.step('Invite everyone', h('p', null, inviteSay(e, team, '')), h('div', { class: 'actions' }, closeBtn(F))); return; }
  const list = all.filter(oneTap), n = list.length, b = team.billing || {}, free = Number.isFinite(b.seats) ? Math.max(0, b.seats - (b.members || 0) - (b.invitations || 0)) : null, mails = Math.min(n, mailLeft(g));
  if (!n) { F.step('Invite everyone', h('p', null, 'Nobody can be invited in one go: look at each one in the list.'), h('div', { class: 'actions' }, closeBtn(F))); return; }
  const words = [giveMembers, free === null ? '' : `That uses ${Math.min(n, free)} of your ${plural(free, 'free seat')}${free < n ? `, so ${n - free} cannot be invited yet` : ''}.`, mails === n ? 'Each is sent an email.' : mails ? `The first ${mails} ${mails === 1 ? 'is' : 'are'} emailed today; the other ${n - mails} ${n - mails === 1 ? 'is' : 'are'} invited without an email.` : 'Vdex has sent today’s invitation emails, so they are invited without one.', g.openLeft < n ? `${g.openLeft} more invitations can be out at once.` : ''].filter(Boolean).join(' ');
  const go = async who => {
    const line = h('p', { role: 'status' }, `0 of ${who.length}`); let stop = '', mailed = 0; stopped = false;
    F.step('Inviting', line, h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-scim': 'stop', onclick: () => { stop = 'Stopped.'; } }, 'Stop')));
    const { run } = await import('./bulk.js');
    const out = await run(team, who, async r => {
      if (stop || stopped) return { skip: stop || 'Stopped.' };
      try { if ((await invite(team, r, got)) === 'sent') mailed++; return []; } catch (e) { const w = inviteSay(e, team, short(whoIs(team, r))); if (e && FOR_ALL.includes(e.code)) stop = w; throw said(w); }
    }, { onProgress: (i, k) => { line.textContent = `${i} of ${k}`; } });
    redraw(); if (!F.alive) return;
    const done = out.filter(o => o.state === 'done').length, left = out.filter(o => o.state !== 'done'), rest = left.filter(o => stop && (o.state === 'skipped' || o.why === stop)), bad = left.filter(o => !rest.includes(o)), text = [mailed ? `${mailed} invited and emailed` : '', done - mailed ? `${done - mailed} invited without an email` : '', !done ? 'Nobody was invited' : ''].filter(Boolean).join(', ') + '.'; announce(text);
    F.step(done ? 'Invited' : 'Not invited', h('p', { role: 'status' }, text), rest.length ? h('p', null, `${stop} ${plural(rest.length, 'person', 'people')} still ${rest.length === 1 ? 'waits' : 'wait'}.`) : null,
      bad.length ? h('ul', { class: 'org-list' }, bad.map(o => h('li', { class: 'small' }, `${whoIs(team, o.item)}: ${o.why}`))) : null,
      h('div', { class: 'actions' }, left.length ? act(F, 'Try those again', () => go(left.map(o => o.item)), 'btn ghost', { team }) : null, done > mailed ? h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(asked(team), 'Message') }, 'Copy a message') : null, closeBtn(F, 'Done')));
  };
  if (F.alive) F.step(`Invite ${plural(n, 'person', 'people')}?`, h('p', null, words), h('div', { class: 'actions' }, act(F, `Invite ${plural(n, 'person', 'people')}`, () => go(list), 'btn primary', { team }), closeBtn(F, 'Not now')));
}
const asked = team => `You have been invited to ${clean(team.name) || 'our team'} on Vdex. Go to ${JOIN}, choose Join a team and sign in with your work email.`;

/* ------------------------------------------------------- the card ------------------------------------------------------- */
let cards = 0, mounted = null, want = false;
// The card is on the page already, or draws itself as the Team page opens and is gone to then.
export function show() { want = true; if (mounted) mounted(); else if (window.logiGo) window.logiGo('team'); }
// Its notices (members.js staffWords()) that nothing is left to do about: whoever it was is dealt with, by any admin, or
// nobody is waiting, or there is a token again. `before`: those there were as the list was asked for, so it is newer than they.
const over = (n, got) => {
  if (n.what === 'waiting') return !got.counts.waiting;
  if (n.what === 'token') return !!got.token;
  if (!NEEDS.includes(n.what)) return false;
  if (!n.mid) return !got.counts.held && !got.counts.told;
  const r = got.rows.find(x => x.mid === n.mid && NEEDS.includes(x.state)); return r ? r.state !== n.what : !(got.next && NEEDS.includes(got.rows.at(-1).state));
};
export function card(el, team, { out = () => '', changed = () => {}, settled = () => {} } = {}) {
  css('people');
  let on = true, got = null, listed = null, missed = false, soon = 0, at = 0, failed = '', busy = false, stale = false, shown = 50, extra = [], next = null, find = '', wide = false, seq = 0, looking = false, unread = false, refold = false, spot = null;
  const id = 'org-scim' + (++cards) + '-', opened = new Set(), lines = new Map(), quietly = new Map(); // (kept over a redraw: which parts are open, a line under a row, and who was invited without an email)
  const rows = () => [...(got ? got.rows : []), ...extra];
  const redraw = () => fetchNow(true);
  const button = (label, k, fn, o = {}) => h('button', { type: 'button', id: id + k, class: 'btn ' + (o.cls || 'ghost') + ' small', disabled: busy || !!failed, 'data-scim': o.data || k, 'aria-label': o.name || null, onclick: e => { spot = placeOf(e.currentTarget); fn(); } }, label);
  // Where the focus goes when what had it is no longer there: the same control, else the next one's row, the one's before,
  // the heading of that part, the card's own. `spot`: that of what was pressed last, until something outside the sheets is
  // pressed or tabbed to: a sheet opened from here gives the focus back to it, however the card was drawn meanwhile.
  const sheets = () => document.querySelector('.sheet-back'), lost = () => !document.activeElement || document.activeElement === document.body;
  const placeOf = b => {
    const row = b.closest('[data-scim-row]'), near = row ? [...el.querySelectorAll('[data-scim-row]')] : [], n = near.indexOf(row), part = b.closest('[data-scim-part], section'), title = part && (part.dataset.scimPart ? id + 'p-' + part.dataset.scimPart : part.getAttribute('aria-labelledby'));
    const first = r => { const f = r.closest('[data-scim-part], section') === part && r.querySelector('.actions button'); return f ? f.id : ''; };
    return { fk: b.dataset.fk || '', ids: [b.id, ...near.slice(n + 1).map(first), ...near.slice(0, Math.max(0, n)).reverse().map(first), title, id + 'h'].filter(Boolean) };
  };
  const giveBack = at => {
    const own = at.fk && el.querySelector(`[data-fk="${CSS.escape(at.fk)}"]`);
    for (const e of [own, ...at.ids.map(i => document.getElementById(i))]) if (e && el.contains(e)) { e.focus({ preventScroll: e === own || e.id === at.ids[0] }); if (document.activeElement === e) return; }
  };
  const shut = new MutationObserver(list => { if (spot && list.some(m => [...m.removedNodes].some(n => n.classList && n.classList.contains('sheet-back')))) setTimeout(() => { if (on && spot && !busy && !sheets() && lost()) giveBack(spot); }, 0); });
  const elsewhere = e => { if (e.type === 'keydown' && e.key !== 'Tab') return; if (!sheets() && !(e.target.closest && e.target.closest('.more-menu'))) spot = null; };
  const again = () => h('button', { type: 'button', class: 'btn ghost small', id: id + 'again', 'data-scim': 'again', onclick: () => fetchNow(true) }, 'Try again');
  // One thing at a time. `fn` → a line to say, or nothing; the list is read again after it either way.
  const run = async (r, fn) => {
    if (busy || refusedOut(team)) return; busy = true; const k = r ? keyOf(r) : ''; lines.delete(k); draw();
    try { const t = await fn(); if (t) announce(t); } catch (e) { const t = scimSay(e, team, r ? short(whoIs(team, r)) : ''); lines.set(k, t); announce(t); }
    busy = false; await fetchNow(true);
    if (was >= 0 && !document.getElementById(ids[was]) && (document.activeElement === document.body || !document.activeElement)) { const now = ids.slice(was + 1).concat(ids.slice(0, was).reverse()).map(i => document.getElementById(i)).find(Boolean) || el.querySelector('#' + id + 'wait'); if (now) now.focus(); }
  };
  const lineOf = r => { const t = lines.get(keyOf(r)); return t ? h('p', { class: 'small warn', 'data-scim-said': '' }, t) : null; };
  const li = (r, kids) => h('li', { class: 'org-notice', 'data-scim-row': keyOf(r), 'data-state': r.state }, kids, lineOf(r));
  const known = r => h('bdi', { dir: 'auto' }, whoIs(team, r));

  /* to finish */
  const removes = (r, name) => [
    h('button', { type: 'button', class: 'btn primary small', id: id + 'hand' + keyOf(r), 'data-scim': 'hand-over', disabled: busy, 'aria-label': `Hand over and remove ${name}`, onclick: () => import('./offboard.js').then(o => o.handOverSheet(team, r.mid, null, redraw), () => toast('That could not be loaded. Check the connection and try again.')) }, 'Hand over and remove'),
    button('Remove from the team', 'rm' + keyOf(r), () => removeMember(team, r.mid, null, redraw), { data: 'remove', name: `Remove ${name} from the team` })];
  const finish = r => {
    const name = whoIs(team, r), s = short(name), p = nameOf(got.provider), P = cap(p), m = member(team, r.mid) || {}, primary = team.state && team.state.admin === r.mid;
    const letIn = (cls = 'ghost') => button(`Let ${s} back in`, 'back' + keyOf(r), () => backSheet(team, got, [r], redraw), { cls, data: 'let-in', name: `Let ${name} back in` });
    const cancel = () => button('Cancel the invitation', 'un' + r.mid, () => run(r, async () => { await team.admin.uninvite(r.mid); return `The invitation of ${name} is cancelled.`; }), { data: 'uninvite', name: `Cancel the invitation of ${name}` });
    if (r.state === 'held' && m.state === 'invited') return li(r, [h('p', null, h('strong', null, `${P} removed `, known(r), ','), ' who had not joined yet. The invitation no longer works.'), h('div', { class: 'actions' }, cancel(), letIn())]);
    if (r.state === 'held') return li(r, [h('p', null, h('strong', null, `${P} removed `, known(r), '.'), ` ${s} is locked out since ${when(r.hold.at)}: nothing goes to ${s}’s devices or comes from them. Finish by removing ${s}.`), h('div', { class: 'actions' }, removes(r, name), letIn()),
      h('p', { class: 'muted small' }, `${s} still takes a seat until removed. What is already on ${s}’s devices stays there. Changes ${s} had not sent are still on ${s}’s device, and arrive only if you let ${s} back in.`)]);
    if (r.state === 'back') return li(r, [h('p', null, h('strong', null, `${P} has put `, known(r), ' back.'), ` ${s} stays locked out until you let ${s} in.`), h('div', { class: 'actions' }, letIn('primary'), button('Remove from the team', 'rm' + keyOf(r), () => removeMember(team, r.mid, null, redraw), { data: 'remove', name: `Remove ${name} from the team` }))]);
    const done = label => button(label, 'done' + r.mid, () => run(r, async () => { await hide(team, { mid: r.mid }); }), { data: 'done', name: `${label}: ${name}` }), rm = m.state === 'invited' ? cancel() : button('Remove from the team', 'rm' + keyOf(r), () => removeMember(team, r.mid, null, redraw), { data: 'remove', name: `Remove ${name} from the team` });
    const head = h('strong', null, 'Vdex has not locked ', known(r), ' out.'), dom = r.address.split('@')[1] || '';
    const [why, does] = primary ? [` ${P} removed ${s}, who is the primary admin. Only ${s} can hand that over: ask ${s} to step down on their own device.`, [done('Done')]]
      : r.late ? [` ${s} was switched off in ${p} already when they were invited. If ${s} has left, ${m.state === 'invited' ? 'cancel the invitation' : 'remove them'}. If not, put that right in ${p}.`, [rm, done('Leave them in')]]
      : m.role === 'admin' ? [` ${P} removed ${s}, but ${s} is an admin. Make ${s} a member again and Vdex locks them out at once, or remove them.`, [rm, button('Stop being admin', 'unadmin' + r.mid, () => import('./admins-ui.js').then(a => a.unmakeSheet(team, r.mid, redraw), () => toast('That could not be loaded. Check the connection and try again.')), { data: 'unadmin', name: `${name}: stop being admin` })]]
        : m.role === 'freelancer' || m.role === 'guest' ? [` ${P} removed ${s}, who is in the team as a ${m.role}.`, [rm, done('Leave them in')]]
          : [` ${P} removed ${s}, but ${dom && !r.proven ? `${dom} is not a domain you have proven` : 'their address was not at a domain you had proven'}.`, [rm, done('Leave them in')]];
    return li(r, [h('p', { class: 'warn' }, head, why), h('div', { class: 'actions' }, does)]);
  };
  // Three or more locked out within the hour are one row: most likely one change at the provider. Whether or not it has put
  // any of them back since: they all still wait to be let in.
  const finishing = list => {
    const held = list.filter(r => r.hold).sort((a, b) => a.hold.at - b.hold.at); let group = [];
    for (let i = 0; i < held.length; i++) { const g = held.filter(r => r.hold.at >= held[i].hold.at && r.hold.at - held[i].hold.at < HOUR); if (g.length >= 3 && g.length > group.length) group = g; }
    if (!group.length) wide = false; const open = wide, alone = list.filter(r => open || !group.includes(r)), again = group.filter(r => r.state === 'back').length;
    const P = cap(nameOf(got.provider));
    return h('ul', { class: 'org-list' }, group.length ? h('li', { class: 'org-notice', 'data-scim-group': group.length }, h('p', null, h('strong', null, `${P} removed ${group.length} people since ${when(group[0].hold.at)}.`), again ? ` ${P} has put ${again === group.length ? 'them all' : again} back. They are all still locked out, until you let them in.` : ' They are all locked out.'), h('div', { class: 'actions' },
      button(open ? 'Show them as one' : 'See them', 'see', () => { wide = !open; draw(); }, { data: 'see' }), button('This was a mistake', 'mistake', () => backSheet(team, got, group, redraw), { data: 'mistake' }))) : null, alone.map(finish));
  };

  /* waiting */
  const one = r => {
    const name = whoIs(team, r), k = keyOf(r), tap = oneTap(r), P = cap(nameOf(got.provider));
    const go = () => run(r, async () => {
      let mail; try { mail = await invite(team, r, got); } catch (e) { throw said(inviteSay(e, team, short(name))); }
      const s = short(name);
      if (mail === 'sent') { toast(`${s} is invited. An email is on its way.`); return `${name} invited.`; }
      // (what the admin must do now stays on the card until they say it is done: nothing else tells that person)
      toast(`${s} is invited, but not emailed.`); const t = mail === 'cap' ? `${s} is invited, but not emailed: Vdex has sent today’s invitation emails. Ask ${s} to open Vdex and sign in with ${r.address}.` : `${s} is invited, but the email could not be sent. Send it again from Members.`; quietly.set(k, t); return t;
    });
    const other = () => otherWay(team, r, got, redraw);
    const leave = () => run(r, async () => { await hide(team, { id: r.id, on: true }); toast(`${short(name)} is left out. Put them back under Left out.`); return `${name} is left out.`; });
    return li(r, [h('p', null, h('strong', null, known(r))), r.name && r.address ? h('p', { class: 'small', dir: 'ltr' }, r.address) : null,
      h('p', { class: 'muted small' }, r.was ? `Back in ${nameOf(got.provider)}. Was in the team until ${dateOf(r.was)}.` : `Added by ${nameOf(got.provider)} ${when(r.at)}`),
      !r.address ? h('p', { class: 'small' }, `${P} sent no email address for them. Put that right there.`) : null,
      r.twin ? h('p', { class: 'small' }, `${P} sent this address twice.`) : null, r.address && !r.proven ? h('p', { class: 'small' }, 'Not at a domain you have proven.') : r.address && !r.plain ? h('p', { class: 'small' }, 'The address has letters that may look like others.') : null,
      r.also ? h('p', { class: 'small' }, `${P} signs ${short(name)} in as ${r.also}, not ${r.address}. If your team uses company sign-in, invite the address ${short(name)} signs in with.`) : null,
      h('div', { class: 'actions' }, tap ? button('Invite', 'inv' + k, go, { cls: 'primary', data: 'invite', name: `Invite ${name}` }) : r.address || r.also ? button('Invite…', 'inv' + k, other, { data: 'invite-other', name: `Invite ${name}…` }) : null,
        moreOf([tap ? { label: 'Invite with other pages…', onclick: other } : null, { label: 'Leave out', onclick: leave }], { name: `More for ${name}`, fk: 'scim-more-' + k }))]);
  };
  const unsent = () => (quietly.size ? h('div', { class: 'org-notice', 'data-scim-unsent': quietly.size }, [...quietly.values()].map(t => h('p', { class: 'small warn' }, t)), h('div', { class: 'actions' }, button('Copy a message', 'tell', () => copy(asked(team), 'Message'), { data: 'tell' }), button('Done', 'told', () => { quietly.clear(); draw(); }, { data: 'told' }))) : null);
  const waiting = list => {
    const n = got.counts.waiting || 0, q = find.toLowerCase(), hits = q ? list.filter(r => (r.name + ' ' + r.address).toLowerCase().includes(q)) : list, b = team.billing || {}, free = Number.isFinite(b.seats) ? Math.max(0, b.seats - (b.members || 0) - (b.invitations || 0)) : null;
    const roles = rows().filter(r => r.state === 'member' && ['freelancer', 'guest'].includes((member(team, r.mid) || {}).role)), page = hits.slice(0, shown);
    return h('section', { 'aria-labelledby': id + 'wait' }, h('h3', { id: id + 'wait', tabIndex: -1 }, `Waiting to be invited (${n})`), unsent(),
      !n ? h('p', { class: 'muted small' }, 'Nobody is waiting.') : [h('p', { class: 'small' }, giveMembers), free === null ? null : h('p', { class: 'muted small' }, `${plural(free, 'seat')} left, ${n} waiting.`),
        n > 8 || find ? h('div', { class: 'field' }, h('label', { for: id + 'find' }, 'Find someone waiting'), h('input', { id: id + 'find', type: 'search', value: find, autocomplete: 'off', oninput: e => { find = e.target.value; unread = false; draw(); if (find && !looking && beyond()) fetchNow(true); } })) : null,
        list.filter(oneTap).length > 1 ? h('div', { class: 'actions' }, button('Invite everyone…', 'all', () => everyone(team, got, redraw), { data: 'everyone' })) : null,
        h('ul', { class: 'org-list' }, page.map(one)), q && (looking || unread || !hits.length) ? h('p', { class: 'muted small', role: 'status' }, looking ? 'Looking…' : unread ? 'The rest of the list could not be read, so there may be others.' : 'Nobody listed here by that name.') : null,
        hits.length > page.length || (next && list.length < n) ? h('div', { class: 'actions' }, button('Show 50 more', 'more', more, { data: 'more' })) : null],
      roles.map(r => h('p', { class: 'muted small' }, known(r), ` is in the team as a ${member(team, r.mid).role}, and stays one.`)));
  };
  // Whether anybody waiting is still to be read: whoever is looked for may be among them.
  const beyond = () => { const all = rows(); return !!next && (!all.length || needs(all.at(-1)) || all.at(-1).state === 'waiting'); };
  const more = async () => {
    if (rows().filter(r => r.state === 'waiting').length <= shown && next) { busy = true; draw(); try { const g = await read(team, { after: next }); extra.push(...g.rows); next = g.next; } catch (e) { toast(scimSay(e, team)); } busy = false; }
    shown += 50; draw();
  };
  const part = (key, title, kids, open = false) => h('details', { class: 'org-earlier', 'data-scim-part': key, open: opened.has(key) || (open && !opened.has('-' + key)) }, h('summary', { id: id + 'p-' + key }, title), kids);

  /* the rest */
  const gone = r => li(r, [h('p', null, h('strong', null, known(r))), h('p', { class: 'small' }, `${r.how === 'uninvite' ? 'The invitation was cancelled' : r.how === 'leave' ? 'Left' : 'Removed'}${r.was ? ` on ${dateOf(r.was)}` : ''}. Still in ${nameOf(got.provider)}: take Vdex away from them there too.`), h('div', { class: 'actions' }, button('Invite again…', 'inv' + keyOf(r), () => otherWay(team, r, got, redraw), { data: 'invite-other', name: `Invite ${whoIs(team, r)} again…` }))]);
  const left = r => li(r, [h('p', null, h('strong', null, known(r))), r.name && r.address ? h('p', { class: 'small', dir: 'ltr' }, r.address) : null, h('div', { class: 'actions' }, button('Put back', 'put' + keyOf(r), () => run(r, async () => { await hide(team, { id: r.id, on: false }); return `${whoIs(team, r)} is waiting again.`; }), { data: 'put-back', name: `Put ${whoIs(team, r)} back` }))]);
  const moved = r => { const m = member(team, r.mid), s = short(whoIs(team, r)); return h('p', { class: 'small', 'data-scim-moved': r.mid }, `${cap(nameOf(got.provider))} now has ${s} at ${r.address}. In Vdex ${s} is still ${(m && m.email) || 'at the old address'}. To change it, invite the new address, then hand over from the old one.` + ((team._.company || {}).on ? ` Company sign-in will not know ${s} by the new address, so do this before ${s} is next asked to sign in.` : '')); };
  const settings = w => {
    const t = got.token, may = got.ent && got.strict && got.domains.length;
    return h('div', { class: 'stack' }, got.base && t ? copyRow(`Address for ${w.p}`, got.base, 'address') : null,
      t ? h('p', { class: 'muted small', 'data-scim-by': '' }, got.made === 'ok' ? `Made by ${got.maker === team.me.mid ? 'you' : whoIs(team, { mid: got.maker })} on ${long(t.at)}.` : `Made on ${long(t.at)}.`) : null,
      h('div', { class: 'actions' }, !may ? null : got.provider && (t || got.off) ? button('Make a new token', 'make', () => setupSheet(team, got, { again: true, redraw }), { cls: t ? 'ghost' : 'primary', data: 'make' }) : button('Set up', 'setup', () => setupSheet(team, got, { redraw }), { cls: 'primary', data: 'setup' }),
        got.ent && got.provider && (t || got.off) ? button('Change provider', 'provider', () => providerSheet(team, got, redraw), { data: 'provider' }) : null,
        t && !t.used ? button('Check again', 'check', () => run(null, async () => ''), { data: 'check' }) : null, t ? button('Switch the token off', 'off', () => offSheet(team, got, redraw), { data: 'off' }) : null));
  };
  const domains = () => import('./sso.js').then(s => s.show('domains'), () => toast('That could not be loaded. Check the connection and try again.'));

  const draw = () => {
    if (!on) return;
    if (!team.can('admin')) { el.replaceChildren(); return; }
    const a = el.contains(document.activeElement) ? document.activeElement : null, back = a ? a.id : '', fk = a && a.dataset.fk, sel = a && a.id === id + 'find' ? [a.selectionStart, a.selectionEnd] : null;
    const was = a ? placeOf(a) : null; if (was && busy) spot = was;
    for (const d of el.querySelectorAll('[data-scim-part]')) { opened.delete(d.dataset.scimPart); opened.delete('-' + d.dataset.scimPart); if (!(refold && d.dataset.scimPart === 'setup')) opened.add((d.open ? '' : '-') + d.dataset.scimPart); }
    refold = false; // (a token there is now, or none any more: Set up is open or closed as it is for whoever comes to it)
    const shell = (title, ...kids) => el.replaceChildren(h('section', { class: 'card org-card org-domains', 'data-part': 'scim', 'aria-labelledby': id + 'h', 'aria-busy': busy ? 'true' : null }, h('h2', { id: id + 'h', tabIndex: -1 }, title), kids));
    const why = out(); if (why) missed = true;
    if (why) {
      if (storeApp() && !got) { el.replaceChildren(); return; }
      shell(got ? scimWords(team, got).title : 'Staff list from your provider', h('p', { class: 'org-out-line' }, why));
    } else if (!got) {
      if (storeApp()) { el.replaceChildren(); return; } // (which team it is for is not known yet)
      shell('Staff list from your provider', failed ? [h('p', { class: 'small warn' }, failed), h('div', { class: 'actions' }, again())] : h('p', { class: 'muted small' }, 'Fetching…'));
    } else {
      const w = scimWords(team, got), all = rows(), by = (...s) => all.filter(r => s.includes(r.state)), todo = by('held', 'back', 'told'), wait = by('waiting'), out = by('removed'), hid = by('left-out'), mv = all.filter(r => r.moved && r.state === 'member'), bare = w.lines[0] && w.lines[0].key === 'sell';
      if (!w.lines.length) { el.replaceChildren(); return; }
      const has = !!got.token || got.counts.all > 0 || todo.length > 0;
      shell(w.title, failed ? [h('p', { class: 'small warn' }, `As of ${clock(at)}. ${failed}`), h('div', { class: 'actions' }, again())] : null, w.lines.map(l => h('p', { class: l.warn ? 'small warn' : 'small', 'data-scim-line': l.key }, l.text)),
        w.lines.some(l => l.key === 'domain' || l.key === 'lapsed') ? h('div', { class: 'actions' }, button(got.token ? 'Look at your domains' : 'Prove a domain', 'dom', domains, { data: 'domain' })) : null, w.lines.some(l => l.key === 'strict') ? h('div', { class: 'actions' }, button('Turn that on', 'strict', () => run(null, async () => { await team.admin.settings({ admit: 'strict' }); toast('You now approve each new device yourself.'); return 'You now approve each new device yourself.'; }), { cls: 'primary' })) : null,
        lines.has('') ? h('p', { class: 'small warn', 'data-scim-said': '' }, lines.get('')) : null,
        todo.length ? h('section', { 'aria-labelledby': id + 'todo' }, h('h3', { id: id + 'todo', tabIndex: -1 }, `To finish (${(got.counts.held || 0) + (got.counts.told || 0)})`), finishing(todo)) : null,
        mv.map(moved), has ? waiting(wait) : null,
        out.length ? part('out', `Not in the team (${out.length})`, h('ul', { class: 'org-list' }, out.map(gone))) : null, hid.length ? part('left', `Left out (${hid.length})`, h('ul', { class: 'org-list' }, hid.map(left))) : null,
        next && (got.counts.left || 0) > out.length + hid.length ? h('div', { class: 'actions' }, button('Show more people', 'rest', more, { data: 'rest' })) : null,
        bare ? null : part('setup', 'Set up', settings(w), !got.token));
    }
    const to = back && document.getElementById(back) || (fk && el.querySelector(`[data-fk="${CSS.escape(fk)}"]`)); if (to && el.contains(to) && document.activeElement !== to) { to.focus({ preventScroll: true }); if (sel) try { to.setSelectionRange(...sel); } catch { /* not a text box */ } }
    if (!busy && !sheets() && lost() && (was || spot)) giveBack(was || spot);
  };
  // `now`: asked for on this device just now, and drawn at once; else not under a press.
  const fetchNow = async (now = false) => {
    if (!on || !team.can('admin') || out()) { if (on) unpressed(draw); return; } if (busy) { stale = true; return; }
    const mine = ++seq, notes = team.notices().filter(n => (n.kind === 'scim' || n.kind === 'join') && !n.seen), all = !!find;
    try {
      // While somebody is looked for, everybody who waits is read, and what was there before stays until then.
      if (all && !looking) { looking = true; if (now) draw(); }
      const g = await readOn(team, r => needs(r) || (all && r.state === 'waiting'), () => on && mine === seq); if (!on || mine !== seq) return; looking = false; unread = false; if (busy) { stale = true; return; }
      const was = got ? got.counts.waiting || 0 : -1, is = g.counts.waiting || 0;
      got = g; at = Date.now(); failed = ''; missed = false; extra = []; next = g.next;
      if (!!g.token !== !!listed) { refold = listed !== null; settled(); }
      listed = !!g.token;
      const done = notes.filter(n => n.kind === 'scim' && !n.seen && over(n, g)); for (const n of done) team.seen(n.id);
      for (const k of quietly.keys()) { const r = g.rows.find(x => keyOf(x) === k); if (r && r.state !== 'invited') quietly.delete(k); } // (they have joined since, or the invitation is over)
      if (dropJoins(team, new Set(g.rows.filter(r => r.hold).map(r => r.mid)), notes) || done.length) changed();
      if (was >= 0 && is > was) announce(`${is - was} more ${is - was === 1 ? 'person' : 'people'} waiting`);
    } catch (e) {
      if (!on || mine !== seq) return; if (looking) { looking = false; unread = true; }
      failed = e && (e.code === 'offline' || e.code === 'timeout') ? 'You are offline.' : got ? 'The staff list could not be read.' : 'The staff list could not be read. Try again.';
    }
    if (now) draw(); else unpressed(draw);
    if (find && !all && beyond()) fetchNow(true); // (somebody is looked for since)
    go(); if (stale) { stale = false; fetchNow(); }
  };
  // Where show() wants the person: what is to be done first, else the card's own title.
  const go = () => {
    if (!want || !el.isConnected || (!got && !failed && !out())) return; const e = document.getElementById(id + 'todo') || document.getElementById(id + 'h'); if (!e) return;
    want = false; e.scrollIntoView({ block: 'start' }); e.focus({ preventScroll: true });
  };
  mounted = go;
  shut.observe(document.body, { childList: true }); document.addEventListener('pointerdown', elsewhere, true); document.addEventListener('keydown', elsewhere, true);
  draw(); fetchNow();
  // A read that failed is made again as the connection comes back; and as the live connection opens, which says nothing of what
  // came while it was closed. The team's own log changes how people stand here too: the list is read again shortly after it
  // does (several entries together: once). Out of the team, or signed out: only that is said, and it is read again after.
  // Not at every change of hundreds while somebody is looked for: that reads all who wait each time.
  let later = 0; const reread = () => { if (!find) fetchNow(); else if (!later) later = setTimeout(() => { later = 0; fetchNow(); }, 10e3); }, back = () => { if (failed) fetchNow(); }, soft = () => { if (!out() && (missed || failed)) fetchNow(); else if (!busy) unpressed(draw); };
  const ent = () => { const b = team.billing || {}; return [b.ent, b.entGrace, b.entEnded].join(); }; let was = ent();
  addEventListener('online', back); addEventListener('org-change', soft);
  const offs = [() => { removeEventListener('online', back); removeEventListener('org-change', soft); clearTimeout(soon); clearTimeout(later); shut.disconnect(); document.removeEventListener('pointerdown', elsewhere, true); document.removeEventListener('keydown', elsewhere, true); if (mounted === go) mounted = null; }, live.on('state', s => { if (s === 'socket' && (got || failed)) fetchNow(); }), live.on('scimWaiting', reread), live.on('scimGone', reread),
    team.on('billing', () => { if (ent() !== was) { was = ent(); fetchNow(); } else soft(); }), team.on('gone', soft), team.on('alert', soft),
    team.on('change', e => { if (e && e.log) { clearTimeout(soon); soon = setTimeout(reread, 400); } soft(); })];
  return () => { on = false; for (const f of offs) try { f(); } catch { /* gone */ } };
}
