// Vdex for Organisations: the team's email domains (B6, B1), the first part of company sign-in. An admin of a team on
// Enterprise adds a company domain, then proves the company controls it: by a DNS record Vdex shows, or by a code
// emailed to one of the domain's own mailboxes. The server keeps the list and looks it up again by itself
// (cloudflare/org/domains.mjs); adding and removing are signed by the admin's device, and this device checks that
// signature against the team's log before it says who added a domain. What is proven is the server's word.
//
// card(el, team, o) draws into `el` and answers off(): js/org/sso.js, the company sign-in card, which stands on proven
// domains, puts it first. notice(f) says what the server tells an admin's open Vdex, about domains and company sign-in,
// on whatever page they are; js/org/shell.js fetches this file as such a frame comes, not before.
import { h, sheet, toast, announce } from '../util.js';
import { DOMAIN } from './proto.js';
import { cleanDomain } from './domain-name.js';
import { verify } from './keys.js';
import { seal } from './act.js';
import * as live from './live.js';
import { say } from './members.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const date = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/* ---------------------------------------------------- the calls ---------------------------------------------------- */
// The server's list, each domain with `addedBy`: the member whose admin's device signed for it, or '' when that does not check.
export async function checked(x, got) {
  const out = [], all = isObj(got && got.domains) ? got.domains : {};
  for (const domain of Object.keys(all).sort()) {
    const r = all[domain], st = x.state, mid = Object.keys(st.members).find(m => st.members[m].devices && st.members[m].devices[r.by]), m = mid ? st.members[mid] : null;
    const ok = !!m && m.role === 'admin' && typeof r.sig === 'string' && (await verify(m.devices[r.by].sign, 'policy', { t: x.tid, domains: { do: 'add', domain }, at: r.at }, r.sig).catch(() => false));
    out.push({ ...r, domain, addedBy: ok ? mid : '' });
  }
  return { list: out, max: (got && got.max) || DOMAIN.perTeam, ent: !!(got && got.ent) };
}
const post = async (team, body) => checked(team._, await team._.req('domains', { body }));
async function signedPost(team, what, domain) {
  const x = team._, at = Date.now(), entry = await seal(x, [{ op: 'policy', k: 'team', r: 'domain', t: domain, x: what === 'remove' ? { gone: true } : {} }]);
  return post(team, { do: what, domain, at, sig: await x.me.sign('policy', { t: x.tid, domains: { do: what, domain }, at }), ...(entry ? { act: entry } : {}) });
}
// Each → { list, max, ent }, or throws the server's refusal (domainSay() words it).
export const read = async team => checked(team._, await team._.req('domains', { quiet: true }));
export const add = (team, domain) => signedPost(team, 'add', domain);
export const remove = (team, domain) => signedPost(team, 'remove', domain);
export const check = (team, domain) => post(team, { do: 'check', domain });
export const mail = (team, domain, box) => post(team, { do: 'mail', domain, box });
export const code = (team, domain, digits) => post(team, { do: 'code', domain, code: digits });

/* ---------------------------------------------------- the words ---------------------------------------------------- */
const WHY = {
  name: () => 'That is not a domain. Type the part of your email addresses after the @, such as acme.com.',
  public: d => `${d} is a public email service, so it cannot be one company’s domain.`,
  suffix: d => `${d} is an ending that many companies share. Type your company’s own domain.`,
  ours: () => 'That domain is Vdex’s own.',
  max: () => `A team can have ${DOMAIN.perTeam} domains. Remove one first.`,
  dns: (d, b) => (b.found === 'other' ? `There is a record at that name, but not this one. Check that the value is exactly as shown, then try again.` : `Vdex cannot find the record yet. A new record can take a few hours to show. Check its name and value, then try again.`),
  unreached: () => 'Vdex could not look the record up just now. Try again in a few minutes.',
  proven: d => `${d} is already proven by its DNS record.`,
};
// What a refusal of these calls means, in plain words.
export function domainSay(e, domain, team) {
  const b = (e && isObj(e.body) && e.body) || {}, c = e && e.code;
  if (c === 'domain-proof' && WHY[b.why]) return WHY[b.why](domain, b);
  if (c === 'domain-held') return b.how === 'dns' ? `Another team has proven ${domain} by a DNS record. If your company controls ${domain}, write to support@crowmade.app.` : `Another team has proven ${domain} by an emailed code. Prove it by the DNS record instead: that is a stronger proof, and takes over ${DOMAIN.displaceDays} days later.`;
  if (c === 'mail-cap') return b.why === 'domain' ? `Vdex emails ${DOMAIN.mailsDay} codes a day to one domain, and ${domain} has had today’s. Try again tomorrow, or use the DNS record.` : 'Vdex has sent all the codes it can today. Try again tomorrow, or use the DNS record.';
  if (c === 'code') return 'That is not the code, or it has run out. Check the newest email, or send a new code.';
  if (c === 'tries') return 'That code was tried too often. Send a new one.';
  if (c === 'busy' && b.why !== 'ending') return 'Vdex has only just looked. Wait a few seconds, then press Check again.';
  return say(e, { team });
}
// The staff list from a provider (js/org/scim.js) locks out only people at a domain that is proven now; whoever is locked out
// already stays so until an admin finishes it. Said whether or not the team has one: this card cannot tell.
const LIST = d => ` If your team has a staff list from a provider, people at ${d} who leave your company are no longer locked out by it. Anyone locked out already stays locked out until an admin lets them back in or removes them.`;
// How a domain stands, in one line.
export function stateWords(r, d) {
  if (r.taking) return `Proven by an emailed code. Another team has proven it by a DNS record: it becomes theirs on ${date(r.taking.from)}, unless you add the DNS record below and press Check before then.`;
  if (r.stands && r.how === 'dns') return r.failing ? `Vdex can no longer find its DNS record. Put it back by ${date(r.lapse)}, or this domain stops being proven.` : 'Proven by its DNS record. Leave the record in place: Vdex looks for it every week.';
  if (r.stands) return `Proven by an emailed code until ${date(r.until)}. A DNS record does not run out.`;
  if (r.pending) return r.pending.from ? `Your DNS record is right. Another team holds this domain by an emailed code, so it becomes yours on ${date(r.pending.from)}. Leave the record in place.` : 'Your DNS record is right. Another team holds this domain by an emailed code. Vdex is telling them, and will show here when it becomes yours.';
  if (r.lapsed) return ({ dns: 'No longer proven: its DNS record was missing for too long.', mail: 'No longer proven: the emailed code was good for a year, and that has ended.', moved: 'No longer yours: another team has proven it by a DNS record.', owner: 'Released from your team by Crow Made.' }[r.lapsed.why] || 'No longer proven.') + LIST(d);
  return 'Not proven yet.';
}
// What the server's `domainNotice` says as it happens ('' for what only has an open card read again: `policy`, `setup`). `name`: the member it is about.
export const noticeWords = (what, domain, name = '') => ({
  taking: `Another team has proven ${domain} by a DNS record. See Company sign-in on the Team page.`, failing: `The DNS record for ${domain} is missing. See Company sign-in on the Team page.`,
  lapsed: `${domain} is no longer proven for your team.`, yours: `${domain} is your team’s now.`,
  'sso-failing': 'Company sign-in has stopped working. The Team page says why, and what to do.',
  'sso-relink': `${name ? name + '’s company account' : 'Somebody’s company account'} has changed, so Vdex has stopped their sign-in. If you know why, unlink them in Company sign-in, People.`,
}[what] || '');
// notice(f): says it to an admin. The two about company sign-in are for an admin to put right while somebody waits, so they
// stay on screen, with the way to it, unless something is open over the page already.
export function notice(f, team = (window.vdexTeam || {}).team) {
  if (!team || !team.can('admin')) return;
  const what = String(f.what || ''), m = f.mid ? team.member(f.mid) : null, said = noticeWords(what, String(f.domain || ''), m ? m.name || m.email : ''); if (!said) return;
  const app = document.getElementById('app');
  if (!what.startsWith('sso-') || !app || app.inert) { toast(said); announce(said); return; }
  const s = sheet('Company sign-in', h('div', { class: 'stack', 'data-sso-notice': what }, h('p', null, said), h('div', { class: 'actions' },
    h('button', { class: 'btn primary', type: 'button', onclick: () => { s.close(); import('./sso.js').then(c => c.show(what === 'sso-relink' ? 'people' : 'provider'), () => {}); } }, 'Open Company sign-in'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Close'))));
}

/* ---------------------------------------------------- the card ---------------------------------------------------- */
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(what + ' copied'); } catch { toast(`Could not copy. Select the ${what.toLowerCase()} and copy it yourself.`); } };
let cards = 0;
// The admin's part of the company sign-in screen. Draws nothing for anyone else. o.changed(got): the list as last read;
// o.last(domain) → how many people lose company sign-in with this domain where it is the only way in, or 0.
// o.adds(domain) → { n, me }: how many people must sign in with the company as soon as this domain is proven, where that is
// the only way in, and whether this admin is one of them. They are signed out then, so it is said, and asked, first.
export function card(el, team, { changed = () => {}, last = () => 0, adds = () => ({ n: 0 }) } = {}) {
  let on = true, got = null, failed = '', busy = false, sure = '';
  const pre = 'org-dom' + (++cards) + '-', said = new Map(), typed = new Map(); // (kept over a redraw: a line about each domain, and what is being typed)
  const who = mid => { const m = team.member(mid) || {}; return mid === team.me.mid ? 'you' : m.name || m.email || 'an admin'; };
  const btn = (label, k, fn, o = {}) => h('button', { type: 'button', id: pre + k, class: 'btn ' + (o.cls || 'ghost') + ' small', disabled: busy, 'data-dom': o.data || k, ...(o.name ? { 'aria-label': o.name } : {}), onclick: fn }, label);
  // One thing at a time: `fn` answers the new list; what it says goes under `key` (a domain, or '' for the form).
  const run = async (key, domain, fn, ok) => {
    if (busy) return; const had = el.contains(document.activeElement) ? document.activeElement.id.slice(pre.length) : ''; busy = true; sure = ''; said.delete(key); said.delete(''); draw();
    try { got = await fn(); changed(got); const t = ok && ok(got.list.find(r => r.domain === domain)); if (t) { said.set(key, { text: t }); announce(t); } }
    catch (e) { const t = domainSay(e, domain, team); said.set(key, { text: t, bad: true }); announce(t); busy = false; draw(); back(had, domain); fetchNow(); return; } // (a check that failed is written down too)
    busy = false; draw(); back(had, domain);
  };
  // The focus, which every control loses while it is out of reach: to the one that had it, or, if that is gone, to the
  // domain's Check, or to the box that adds one. Not if the person has gone on elsewhere meanwhile.
  const back = (had, domain) => {
    const now = document.activeElement; if (!on || !had || (now && now !== document.body && now.isConnected)) return;
    const i = got ? got.list.findIndex(r => r.domain === domain) : -1;
    for (const k of [had, i < 0 ? '' : 'check' + i, i < 0 ? '' : 'rm' + i, 'new']) { const b = k && document.getElementById(pre + k); if (b && !b.disabled) { b.focus(); return; } }
  };
  const line = key => { const s = said.get(key); return h('p', { class: 'small' + (s && s.bad ? ' warn' : ''), 'data-dom-said': '' }, s ? s.text : ''); };
  const input = (k, label, attrs, hint) => { const id = pre + k; return h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, value: typed.get(k) || '', disabled: busy, autocomplete: 'off', oninput: e => typed.set(k, e.target.value), ...(hint ? { 'aria-describedby': id + '-hint' } : {}), ...attrs }), hint ? h('span', { class: 'muted small', id: id + '-hint' }, hint) : null); };
  const value = (label, k, text) => h('div', { class: 'org-dom-value' }, h('span', { class: 'muted small' }, label), h('code', { class: 'org-dom-text' }, text), btn('Copy', k, () => copy(text, label), { name: `Copy the ${label.toLowerCase()}`, data: 'copy' }));

  const one = (r, i) => {
    const d = r.domain, may = got.ent || !!r.proven, kd = 'code' + i, kb = 'box' + i, isDns = r.stands && r.how === 'dns' && !r.failing, more = r.stands ? { n: 0 } : adds(d), its = more.n === 1 ? 'its one person signs' : `its ${more.n} people sign`;
    // (`k`: which of the two ways to prove it is asked about)
    const prove = (k, b, go) => (sure === k + ' ' + d ? [h('span', { class: 'small' }, `Go on? Once ${d} is proven, those at it who used an email code are signed out.`), btn('Go on', 'go' + k + i, go, { cls: 'primary', data: k + '-yes' }), btn('Not now', 'not' + k + i, () => { sure = ''; draw(k + i); }, { data: k + '-no' })] : b(more.n ? () => { sure = k + ' ' + d; draw('go' + k + i); } : go));
    const now = more.n ? ` From now on ${its} in with your company.` : '';
    const sendCode = () => run(d, d, () => mail(team, d, typed.get(kb) || DOMAIN.mailBoxes[0]), () => `A code is on its way to ${typed.get(kb) || DOMAIN.mailBoxes[0]}@${d}. It works for 15 minutes.`);
    const useCode = () => run(d, d, async () => { const g = await code(team, d, String(typed.get(kd) || '').replace(/\D/g, '')); typed.delete(kd); return g; }, () => `${d} is proven.${now}`);
    const dns = h('div', { class: 'stack' },
      h('p', { class: 'small' }, 'Add this TXT record where your company’s domain is managed (your DNS provider), then press Check.'),
      value('Record name', 'n' + i, r.record.name), value('Record value', 'v' + i, r.record.text),
      h('p', { class: 'muted small' }, 'Some providers add your domain to the name by themselves: then type only _vdex-challenge.'));
    const byMail = h('details', { ...(r.code ? { open: true } : {}), 'data-dom-mail': '' }, h('summary', null, r.stands && r.how === 'mail' ? 'Renew by an emailed code' : 'Prove it by an emailed code instead'),
      h('div', { class: 'stack' },
        h('p', { class: 'muted small' }, 'Vdex emails a code to one of these addresses at your domain. It is good for a year, and a team that proves the domain by a DNS record can take it over.'),
        h('div', { class: 'field' }, h('label', { for: pre + kb }, 'Send the code to'), h('select', { id: pre + kb, disabled: busy, onchange: e => typed.set(kb, e.target.value) }, DOMAIN.mailBoxes.map(b => h('option', { value: b, selected: b === (typed.get(kb) || (r.code && r.code.box) || DOMAIN.mailBoxes[0]) }, `${b}@${d}`)))),
        h('div', { class: 'actions' }, btn(r.code ? 'Send a new code' : 'Send the code', 'send' + i, sendCode, { data: 'send' })),
        r.code ? input(kd, 'The 6-digit code', { inputmode: 'numeric', maxlength: '9', 'data-dom': 'code' }, `Sent to ${r.code.box}@${d}.`) : null,
        r.code ? h('div', { class: 'actions' }, prove('use', go => btn('Use the code', 'use' + i, go, { cls: 'primary', data: 'use' }), useCode)) : null));
    return h('li', { class: 'card org-dom', 'data-domain': d, 'data-state': r.taking ? 'taking' : r.stands ? (r.failing ? 'failing' : r.how) : r.pending ? 'pending' : r.lapsed ? 'lapsed' : 'new' },
      h('h4', null, d), h('p', { class: r.failing || r.taking || (r.lapsed && !r.stands && !r.pending) ? 'small warn' : 'small', 'data-dom-state': '' }, stateWords(r, d)),
      h('p', { class: 'muted small' }, r.addedBy ? `Added by ${who(r.addedBy)}. ` : 'Vdex could not check who added this. ', `Only addresses ending in @${d} count, not those at a name under it.`),
      more.n ? h('p', { class: 'small warn', 'data-dom-adds': '' }, `Company sign-in only is on. As soon as ${d} is proven, ${its} in with your company, and can no longer use an email code.${more.me ? ' You are one of them.' : ''} Check first that they are given Vdex at your provider.`) : null,
      isDns ? h('details', null, h('summary', null, 'Show the DNS record'), dns) : may ? dns : h('p', { class: 'small' }, 'The team needs Enterprise to prove a domain.'),
      h('div', { class: 'actions' }, may ? prove('check', go => btn('Check', 'check' + i, go, { cls: isDns ? 'ghost' : 'primary', name: `Check the DNS record of ${d}`, data: 'check' }), () => run(d, d, () => check(team, d), n => (n && n.stands && n.how === 'dns' ? `${d} is proven by its DNS record.${now}` : ''))) : null,
        sure === d ? [h('span', { class: 'small' }, last(d) ? `Remove ${d}? Company sign-in for its ${last(d) === 1 ? 'one person' : last(d) + ' people'} stops at once, and they sign in with an email code.` : `Remove ${d}? Company sign-in for its addresses stops at once.`, LIST(d)), btn('Remove it', 'yes' + i, () => run('', d, () => remove(team, d), () => `${d} is removed.`), { cls: 'danger', data: 'remove-yes' }), btn('Keep it', 'no' + i, () => { sure = ''; draw('rm' + i); }, { data: 'remove-no' })]
          : btn('Remove', 'rm' + i, () => { sure = d; draw('yes' + i); }, { name: `Remove ${d}`, data: 'remove' })),
      line(d), may && !isDns && !r.taking ? byMail : null); // (a new code would not keep a domain another team has proven by DNS)
  };
  const addNow = () => {
    const d = cleanDomain(typed.get('new'));
    if (!d) { const t = WHY.name(); said.set('', { text: t, bad: true }); announce(t); draw(); return; }
    run('', d, async () => { const g = await add(team, d); typed.delete('new'); return g; }, () => `${d} is added. Now prove it.`);
  };
  const draw = focus => {
    if (!on) return;
    if (!team.can('admin')) { el.replaceChildren(); return; }
    const at = focus ? pre + focus : el.contains(document.activeElement) ? document.activeElement.id : '', open = new Set([...el.querySelectorAll('[data-dom-mail][open]')].map(x => x.closest('[data-domain]').dataset.domain));
    const list = got ? got.list : [];
    el.replaceChildren(h('div', { class: 'stack org-domains', 'data-part': 'domains', 'aria-busy': busy ? 'true' : null },
      h('p', { class: 'muted small' }, 'Company sign-in is only for people whose email address is at a domain your company has proven it controls. Prove each one here.'),
      failed ? h('p', { class: 'small warn' }, failed) : !got ? h('p', { class: 'muted small' }, 'Fetching…') : [
        list.length ? h('ul', { class: 'org-list' }, list.map(one)) : h('p', { class: 'small', 'data-dom-none': '' }, 'No domain yet.'),
        !got.ent ? h('p', { class: 'small', 'data-dom-ent': '' }, 'Adding a domain needs Enterprise.')
          : list.length >= got.max ? h('p', { class: 'muted small' }, WHY.max())
            : h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); addNow(); } }, input('new', 'Add an email domain', { inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', placeholder: 'acme.com', maxlength: '253', 'data-dom': 'new' }, 'The part of your email addresses after the @.'),
              h('div', { class: 'actions' }, h('button', { type: 'submit', id: pre + 'add', class: 'btn primary small', disabled: busy, 'data-dom': 'add' }, 'Add'))),
        line('')]));
    for (const x of el.querySelectorAll('[data-dom-mail]')) if (open.has(x.closest('[data-domain]').dataset.domain)) x.open = true;
    const back = at && document.getElementById(at); if (back && el.contains(back) && document.activeElement !== back) back.focus();
  };
  const fetchNow = () => { if (team.can('admin')) read(team).then(g => { if (!on || busy) return; got = g; failed = ''; draw(); changed(g); }, e => { if (!on || got) return; failed = e && e.code === 'offline' ? 'The domains could not be fetched. Check the connection.' : domainSay(e, '', team); draw(); }); };
  draw(); fetchNow();
  const ent = () => String((team.billing || {}).ent); let was = ent();
  const offs = [live.on('domainNotice', f => { const s = f.domain && said.get(f.domain); if (!busy && s && !s.bad) said.delete(f.domain); fetchNow(); }), team.on('change', () => { if (on && !team.can('admin')) draw(); }),
    team.on('billing', () => { if (ent() !== was) { was = ent(); fetchNow(); } })];   // (Enterprise has ended, or is back: what may be done here)
  return () => { on = false; for (const f of offs) try { f(); } catch { /* gone */ } };
}
