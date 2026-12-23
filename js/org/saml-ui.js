// Vdex for Organisations: the SAML part of the company sign-in card (B6, Part D), for a company whose provider speaks only
// SAML. js/org/sso.js draws the card and its parts again as things change; this file only gives it what to put in them,
// made with the card's own helpers. Loaded with import(), once a team's setup is SAML's or an admin chooses it.
//
//   parts(c) → {
//     provider(lost)       what stands in "Your provider" below the choice of provider: nodes, as sso.js put() takes them. `lost`:
//                          another provider's settings are saved there, and starting takes their place
//     live()               the setup in use, at the top of the card: its certificate, what has to be looked at, and what to do
//     trying(rec)          what "Test it" says first about a setup that is not in use yet
//     answer(t, how, rec)  how a test went ('ok' or why not), in place of the card's own words
//     words(why)           a refused save's reason in an admin's words; '' for one that is not SAML's own
//     under(why)           says such a reason under its box → the box's id, or '' where it belongs under none
//     steps()              the text that "Send these steps to someone" sends
//     clean() }            what was typed is saved or given up
//   rows(got)              the Notices card's rows: [{ kind, text, part }]
//   c = { got(), team, run, sure, send, draft, tell, line, btn, flow, typed(), keep, still, mark, may, focusOn, draw, busy(), isOn(), test, again() (whether "company sign-in
//   only" is paused may be another now), go }: the card's own of those names; those with () are asked each time, as the card replaces what they give.
//
// Of what is typed here only what was read from it is kept on the device (sso.js `ssoTyped`: addresses and
// certificates, which are no secrets), never a file or a pasted text itself. A private key empties its box at once.
import { h, toast, announce, redrawKeeping } from '../util.js';
import { SAML, SAML_SAVE_WHY, SamlError, readMetadata, readCert, cleanSaml } from './saml.js';
import { act, closeBtn, pinOk, said } from './members.js';
import { ssoRef } from './company-words.js';
import { guideUrl, guideLink } from './guides.js';

const DAY = 86400e3, SOON = 30 * DAY, APP = 'https://vdex.crowmade.app', KEY = /PRIVATE KEY/;
const day = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const when = t => clock(t) + (Date.now() - t > DAY / 2 ? ' on ' + day(t) : '');
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast(`Could not copy. Select it and copy it yourself.`); } };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const b = text => h('strong', null, text), small = (...kids) => h('p', { class: 'small' }, kids), actions = (...kids) => h('div', { class: 'actions' }, kids);
const isSaml = r => !!r && r.provider === 'auth0', of = r => (isSaml(r) && r.saml) || {};
const hostOf = url => { try { return new URL(String(url).trim()).host; } catch { return ''; } };

/* ------------------------------------------------ the words ------------------------------------------------ */
const BACK = 'Where to send people back', WHO = 'Who is asking';
// A refused save, or something that could not be read on this device.
const SAVE = {
  'saml-page': 'That is a web page, not your provider’s metadata. Look for a link or file named metadata.',
  'saml-ours': 'That is Vdex’s own address. This box is for your provider’s.',
  'saml-app': 'That file describes an app, not a sign-in. Download the identity provider metadata.',
  'saml-url': 'The address must start with https:// and be your provider’s.',
  'saml-large': 'That file is too large to be one provider’s metadata.',
  'saml-xml': 'Vdex could not read that. Download the metadata again, or use the separate boxes.',
  'saml-cert': 'That is not a whole certificate. Copy it again, from the first line to the last.',
  'saml-weak': 'That certificate is too weak to be safe. Make a new one at your provider, RSA with 2048 bits or more.',
  'saml-key': 'That is a private key. Never share it with anyone, Vdex included. Vdex has not kept or sent it. Paste the certificate instead, and make a new key at your provider.',
  unreachable: 'Vdex could not read that address. Check it opens without signing in, or choose the file instead.',
  'saml-refused': 'Vdex could not use those details. Check that the certificate is whole and the sign-in address is right.',
  'saml-down': 'Vdex’s sign-in service did not answer. Nothing is lost: try again in a few minutes.',
  'saml-full': 'Vdex can’t add another SAML team just now. We have been told. Your people go on signing in as they do now, and what you typed is kept: try again another day, or write to support@crowmade.app.',
  'saml-day': 'That is three new SAML setups today. Try again tomorrow.',
  'saml-back': 'There is no old certificate to put back any more. Put in a new one instead.',
};
// A sign-in, or a test, that did not work. Never what the provider or Auth0 wrote.
const OURS = 'Something is wrong on Vdex’s side, not yours. Try again later, or write to support@crowmade.app.', AGAIN = 'The settings changed while you were signing in. Test again.', EMAIL = 'It nearly works: your provider signed you in but sent no email address. Add an attribute called email.';
const TEST = {
  'saml-name': 'Your provider gave you a different identifier this time, so everyone would be stopped at their second sign-in. Set Name ID to something that does not change, then test again.',
  'saml-audience': `Your provider sent an answer meant for another app. Copy ${WHO} again: it must match exactly.`,
  'saml-certificate': 'The answer was signed with another certificate. Download the certificate or metadata again. If there are two, choose the active one.',
  'saml-started': 'The answer did not match the question. Start from Test it, not from your provider’s own test button. If you did, check that your provider returns RelayState unchanged.',
  email: EMAIL, 'email-unverified': EMAIL, changed: AGAIN, off: AGAIN,
  denied: 'Your provider did not let you in. Check that you are given the Vdex app there.',
  'client-refused': 'Something is wrong on Vdex’s side, not yours. We have been told. Try again later, or write to support@crowmade.app.',
  domain: 'You signed in with an address that is not at a domain your team has proven.',
  expired: 'It took too long, so it has run out. Try again.',
  unreachable: SAVE['saml-down'],
  none: `You came back before it finished. If your provider showed an error, check ${BACK}, and that you are allowed to use the Vdex app there.`,
  closed: `The sign-in window was closed before it finished. Nothing was changed. If your provider showed an error, check ${BACK}, and that you are allowed to use the Vdex app there.`,
  ...Object.fromEntries('setup issuer provider-kind client org discovery-issuer discovery-origin discovery-support mix-up token alg kid signature iss aud azp exp iat nonce sub other-company auth-time-missing auth-time-old auth-time-future'.split(' ').map(k => [k, OURS])),
};
const OTHERS = 'Your provider’s answer could not be used. Check, in this order: both addresses are exact, the certificate is the active one, the assertion is signed, and it is not encrypted.';
export const testWords = why => (own(TEST, why) ? TEST[why] : OTHERS);
export const saveWords = why => (own(SAVE, why) ? SAVE[why] : '');
// (those that are about what is in a box; the rest are about Vdex or Auth0)
const boxed = why => own(SAVE, String(why)) && !SAML_SAVE_WHY.includes(why);
const CODE = 'Everyone will be asked for one emailed code the next time they sign in with your company, because Vdex cannot tell that this certificate is your company’s.';
const PAUSED = 'Company sign-in only is paused until it works, so people can use emailed codes. When it works, people who used an emailed code meanwhile are asked to sign in with the company.';
const ALIKE = 'The certificate is the same as before. Your provider has not published a new one yet.';
const NOT_YET = 'The new certificate may not be in use yet: Vdex’s sign-in service has not confirmed it.';
const LENGTH = 'Your company’s sign-in does not tell Vdex when someone last typed their password, so the time counts from each time they sign in to Vdex.';
// (read again from an address that is not the company's own, for the same reason)
const ASKS = 'Everyone will then be asked for one emailed code the next time they sign in with your company, because that address is neither where your people sign in nor at a domain your team has proven.';
const until = s => (!s.ends ? '' : s.ends > Date.now() ? `Certificate until ${day(s.ends)}.` : `Its certificate ran out on ${day(s.ends)}.`);
const STEPS = ['Name ID: something that never changes for a person, such as their employee or user ID. Not one made afresh each time (transient).', 'Add an attribute called email with the person’s work email address.', 'Sign the assertion, with SHA-256. Do not encrypt it.', 'Choose who may use Vdex.', 'If your provider can hide the app’s icon, hide it. People start from Vdex, not from the icon.'];

export function rows(got) {
  const out = [], s = of(got.live), now = Date.now(); if (!isSaml(got.live)) return out;
  const row = (kind, text) => out.push({ kind, text, part: 'saml' }), can = got.ent || s.url;
  if (s.ends && s.ends - now < SOON) row('sso-cert', s.ends > now ? `Your company’s signing certificate for Vdex runs out on ${day(s.ends)}. ${can ? 'Put in the new one when your provider has it.' : 'A new one can be put in only with Enterprise.'}` : `Your company’s signing certificate for Vdex ran out on ${day(s.ends)}. Sign-in may stop at any time.`);
  if (s.open) row('sso-open', NOT_YET); else if (s.fresh) row('sso-fresh', 'The new certificate for company sign-in has not been tested yet.');
  return out;
}

/* ------------------------------------------------ what the provider gives ------------------------------------------------ */
// The choice between a file's or a link's certificates. `is`: the mark of the one in use.
const marked = m => String(m || '').toUpperCase().replace(/(.{4})(?=.)/, '$1 ');
const choices = (id, certs, is, on, hint = 'Vdex uses the one that lasts longest. If the test fails, choose the other.') => h('fieldset', { class: 'org-sso-which' }, h('legend', null, `This has ${certs.length} certificates.`), h('p', { class: 'small' }, hint),
  certs.map(q => h('label', { class: 'check' }, h('input', { type: 'radio', name: id, id: id + '-' + q.mark, checked: q.mark === is, onchange: () => on(q.mark) }), h('span', null, `Until ${day(q.ends)}`, h('span', { class: 'muted' }, `, ${marked(q.mark)}`)))));
const overWords = ends => `This certificate ran out on ${day(ends)}. Some providers go on using it. If the test fails, make a new one there.`;
// Another provider's address, for one there is an easier way for.
function easier(host, google) {
  if (google && /(^|\.)google\.com$/.test(host)) return 'That is Google Workspace. Choose it in the list above: it needs no setup at Google.';
  return /(^|\.)(microsoftonline\.(com|us|de)|windows\.net|chinacloudapi\.cn)$/.test(host) ? 'That is Microsoft Entra. Choosing it above is simpler. You can also carry on with SAML.' : '';
}
// form(o) → { nodes(), take() → Promise<what to send, or null>, wrong(why) }: the three ways to give the details, for the setup being
// made and for a new certificate. o = { pre: what its ids begin with, state(): what is typed and may be kept ({ how, url, got, pick,
// signIn, cert }), kept(): it has changed, draw(), ours(): Vdex's own hosts, google(), url(): the metadata address that is saved }.
function form(o) {
  let errs = {}, n = 0, timer = 0; const raw = {}, S = o.state, id = k => o.pre + k, how = () => S().how || 'url';
  const opts = () => ({ ours: o.ours() }), whyOf = e => { if (e instanceof SamlError) return e.why; throw e; };
  const place = why => (how() === 'url' ? 'url' : how() === 'file' ? 'paste' : ['saml-url', 'saml-ours', 'saml-xml', 'saml-app'].includes(why) ? 'signIn' : 'cert');
  const wrong = (why, k = place(why)) => { errs = { [k]: saveWords(why) || why }; if (why === 'saml-key') { delete raw[k]; delete S()[k === 'paste' ? 'got' : k]; o.kept(); } announce(errs[k]); return k; };
  // What a file or a pasted text says. `k`: 'paste' (metadata) or 'cert'.
  const read = async (k, v) => {
    const mine = ++n, field = k === 'paste' ? 'got' : 'cert'; clearTimeout(timer); errs = {}; delete S()[field]; delete S().pick;
    if (v === '' || v === undefined) { o.kept(); o.draw(); return; }
    try {
      const got = k === 'paste' ? await readMetadata(v, opts()) : await readCert(v); if (mine !== n) return;
      S()[field] = got; if (typeof v !== 'string') delete raw[k];
      announce(foundText());
    } catch (e) { if (mine !== n) return; if (typeof v !== 'string') delete raw[k]; wrong(whyOf(e), k); }
    o.kept(); o.draw();
  };
  const file = (k, label, hint) => h('div', { class: 'field wide' }, h('label', { for: id(k + '-file') }, label), h('input', { type: 'file', id: id(k + '-file'), onchange: async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (f.size > SAML.metaBytes) { delete raw[k]; await read(k, ''); wrong('saml-large', k); o.draw(); return; }
    delete raw[k]; await read(k, new Uint8Array(await f.arrayBuffer()));
  } }), hint ? h('span', { class: 'muted small' }, hint) : null);
  const box = (k, label, hint, area = false) => {
    const bad = errs[k], by = [bad ? id(k) + '-bad' : '', hint ? id(k) + '-hint' : ''].filter(Boolean).join(' '), later = k === 'paste' || k === 'cert';
    const set = e => {
      const v = e.target.value;
      if (KEY.test(v)) { clearTimeout(timer); n++; e.target.value = ''; wrong('saml-key', k); o.draw(); return; }
      if (later) { raw[k] = v; delete errs[k]; delete S()[k === 'paste' ? 'got' : 'cert']; clearTimeout(timer); // (what was read before is not what stands here now, however soon Save is pressed)
        timer = setTimeout(() => read(k, v.trim()), 500); } else { S()[k] = v; o.kept(); }
    };
    const value = later ? (raw[k] !== undefined ? raw[k] : k === 'cert' && S().cert ? S().cert.cert : '') : of0(k);
    const attrs = { id: id(k), 'data-sso-box': k, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value, oninput: set, ...(bad ? { 'aria-invalid': 'true' } : {}), ...(by ? { 'aria-describedby': by } : {}) };
    return h('div', { class: 'field wide' }, h('label', { for: id(k) }, label), h(area ? 'textarea' : 'input', area ? { ...attrs, rows: 4 } : { ...attrs, type: 'text', inputmode: 'url', maxlength: '2000' }), bad ? h('span', { class: 'small warn', id: id(k) + '-bad' }, bad) : null, hint ? h('span', { class: 'muted small', id: id(k) + '-hint' }, hint) : null);
  };
  const of0 = k => (S()[k] !== undefined ? S()[k] : (k === 'url' && o.url && o.url()) || ''); // (the address that is saved, until another is typed)
  const chosen = () => { const g = S().got; return g ? g.certs.find(q => q.mark === S().pick) || g.certs[0] : null; };
  const found = () => {
    const cert = how() === 'file' ? chosen() : how() === 'boxes' ? S().cert : null, g = how() === 'file' ? S().got : null; if (!cert) return [];
    return [...(g ? ['Found: people sign in at ', b(hostOf(g.signIn)), '. '] : []), cert.over ? overWords(cert.ends) : ['The certificate runs out on ', b(day(cert.ends)), '.']];
  };
  const foundText = () => h('p', null, found()).textContent;
  const nodes = () => {
    const w = how(), g = S().got, tip = easier(hostOf(w === 'url' ? of0('url') : w === 'file' ? g && g.signIn : S().signIn), o.google()), f = found();
    return [h('fieldset', { class: 'org-sso-which' }, h('legend', null, 'Your provider now gives you its details. How?'), [['url', 'A link'], ['file', 'A file'], ['boxes', 'Separate boxes']].map(([k, t]) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: id('how'), id: id('how-' + k), checked: k === w, onchange: () => { S().how = k; errs = {}; o.kept(); o.draw(); } }), h('span', null, t)))),
      w === 'url' ? box('url', 'Metadata address', 'Also called: Metadata URL, App federation metadata URL. It starts https://.') : null,
      w === 'file' ? [file('paste', 'Choose the metadata file'), box('paste', 'Or paste its text', '', true)] : null,
      w === 'boxes' ? [box('signIn', 'Sign-in address', 'Also called: SSO URL, Login URL, SAML endpoint.'), box('cert', 'Signing certificate', 'Paste all of it, from the first line to the last.', true), file('cert', 'Or choose its file', 'A .cer, .crt or .pem file.')] : null,
      h('p', { class: 'small', 'data-sso-found': '' }, f), w === 'file' && g && g.certs.length > 1 ? choices(id('pick'), g.certs, chosen().mark, m => { S().pick = m; o.kept(); o.draw(); }) : null,
      tip ? h('p', { class: 'small', 'data-sso-easier': '' }, tip) : null];
  };
  // As the server takes them, looked at here first: what it would refuse is said before anything is sent.
  const take = async () => {
    const w = how(), late = w === 'file' ? 'paste' : w === 'boxes' ? 'cert' : ''; clearTimeout(timer);
    if (late && raw[late] !== undefined && raw[late].trim() && !S()[late === 'paste' ? 'got' : 'cert'] && !errs[late]) await read(late, raw[late].trim());
    if (Object.keys(errs).length && late && !S()[late === 'paste' ? 'got' : 'cert']) return null; // (said already)
    errs = {}; const t = k => String(of0(k)).trim(), g = S().got;
    if (w === 'url' && !t('url')) errs.url = 'Paste the metadata address.';
    if (w === 'file' && !g) errs.paste = 'Choose the file, or paste its text.';
    if (w === 'boxes') { if (!t('signIn')) errs.signIn = 'Type the sign-in address.'; if (!S().cert) errs.cert = 'Paste the signing certificate, or choose its file.'; }
    if (Object.keys(errs).length) { announce(Object.values(errs)[0]); return null; }
    const v = w === 'url' ? { url: t('url') } : w === 'file' ? { signIn: g.signIn, cert: chosen().cert, entity: g.entity, bind: g.bind } : { signIn: t('signIn'), cert: S().cert.cert };
    try { await cleanSaml(v, opts()); } catch (e) { wrong(whyOf(e)); return null; }
    return v;
  };
  return { nodes, take, wrong, bad: () => id(['url', 'paste', 'signIn', 'cert'].find(k => errs[k]) || 'how-' + how()), clear: () => { errs = {}; clearTimeout(timer); n++; for (const k of Object.keys(raw)) delete raw[k]; } };
}

/* ------------------------------------------------ the card's parts ------------------------------------------------ */
export function parts(c) {
  const { team, btn, tell } = c, opened = {}; let pick = '';
  const next = () => (isSaml(c.got().next) ? c.got().next : null), live = () => (isSaml(c.got().live) ? c.got().live : null);
  // A part that stays open or closed as the admin left it, however often the card is drawn.
  const more = (k, title, ...kids) => h('details', { class: 'org-sso-part', open: !!opened[k], ontoggle: e => { opened[k] = e.target.open; } }, h('summary', { 'data-fk': 'saml-' + k }, title), kids);
  const ours = r => [hostOf(of(r).acs)].filter(Boolean);
  const F0 = form({ pre: 'org-sso-saml-', state: () => { const t = c.typed(); if (!t.saml) t.saml = {}; return t.saml; }, kept: () => { const t = c.typed(); if (!t.p) t.p = 'auth0'; c.keep(); }, draw: c.draw, ours: () => ours(next() || live()), google: () => c.got().google, url: () => of(next()).url });
  const focusBad = f => { const e = document.getElementById(f.bad()); if (e) e.focus(); };
  // A save takes a while, as Vdex's sign-in service is asked several things.
  const slowly = async (part, first, fn) => { const say = t => { tell(part, t); c.draw(); }; say(first); const t = setTimeout(() => say('Still working. This can take up to half a minute.'), 5000); try { return await fn(); } finally { clearTimeout(t); tell(part, '', false, false); } };

  /* ---- setting it up ---- */
  const start = () => c.run('provider', async () => { const g = await c.send(team, c.got(), 'draft', { provider: 'auth0' }); c.go('provider'); return g; });
  const addresses = r => {
    if (!of(r).acs) return small('Vdex cannot show the two addresses just now: this is on Vdex’s side. Try again later.');
    const s = of(r), one = (k, label, text, also) => h('div', { class: 'org-sso-address' }, h('p', null, b(label)), h('span', { class: 'org-dom-value' }, h('code', { class: 'org-dom-text', id: 'org-sso-saml-' + k }, text), btn('Copy', 'copy-' + k, () => copy(text, label), 'ghost small', { 'aria-label': 'Copy ' + label.toLowerCase() })), h('p', { class: 'muted small' }, also));
    return [one('acs', BACK, s.acs, 'Also called: ACS URL, Assertion Consumer Service, Reply URL, Single sign-on URL, Recipient, Destination.'), one('entity', WHO, s.entity, 'Also called: Entity ID, Audience, Audience URI, Identifier, Service provider ID.')];
  };
  const asksFor = r => { if (!of(r).acs) return null; const at = hostOf(of(r).acs), made = of(r).step === 'made' || !!of(r).host; return [
    more('cert', 'It asks for a certificate from Vdex', made && at ? small(h('a', { href: `https://${at}/pem?cert=connection`, target: '_blank', rel: 'noopener noreferrer' }, 'Download Vdex’s certificate'), '.') : small('Save your provider’s details first (step two). Vdex’s certificate is here then.')),
    more('start', 'It asks for a start address', small('Give it ', h('code', null, APP), '.'))]; };
  const intro = lost => [
    h('div', { class: 'stack', id: 'org-sso-saml-intro' },
      small('If your company uses ', b('Okta, Microsoft Entra or Google Workspace'), ', choose it above instead. It is quicker to set up, and your people’s details go to one company fewer. If your provider offers OpenID Connect, choose Another (OpenID Connect).'),
      small('With SAML, Vdex uses ', b('Auth0 by Okta'), ', in the European Union, to talk to your company’s sign-in. Each time someone signs in, Auth0 receives their email address, name and account identifier. See the ', h('a', { href: 'org-subprocessors.html', target: '_blank', rel: 'noopener' }, 'sub-processor list'), '.')),
    actions(btn(lost ? 'Start with SAML' : 'Use SAML', 'saml', start, 'primary', { 'aria-describedby': 'org-sso-saml-intro' }))];
  // What is saved of the setup being made.
  const saved = (r, s) => {
    const list = s.certs || [], kids = [];
    if (s.step === 'open') { const again = s.url && s.mark; kids.push(small('Not finished yet: Vdex’s sign-in service does not have your provider’s details. ' + (again ? '' : 'Give them below and press Save and check.')), again ? actions(btn('Try again', 'saml-again', () => save({ url: s.url, pick: s.mark }))) : null); }
    else if (s.host) kids.push(h('p', { class: 'small', 'data-sso-saved': '' }, 'Saved: people sign in at ', b(s.host), '. ', s.over || s.ends <= Date.now() ? overWords(s.ends) : until(s)));
    if (s.url && list.length > 1) { const is = list.some(q => q.mark === pick) ? pick : s.mark; kids.push(choices('org-sso-saml-use', list, is, m => { pick = m; c.draw(); }), is !== s.mark ? actions(btn('Use this certificate', 'saml-pick', () => save({ url: s.url, pick: is }), 'primary')) : null); }
    if (s.keep) kids.push(h('p', { class: 'muted small' }, `Kept until ${day(s.keep)} unless you turn it on.`));
    return kids;
  };
  const save = async (v = null) => {
    const got = c.got();
    if (team.state.admit !== 'strict' || !got.domains.length) { const strict = team.state.admit !== 'strict'; tell('provider', strict ? 'Company sign-in needs an admin to let each new device in. Turn that on first.' : 'Prove a domain first.', true); c.draw(); if (strict) c.focusOn('strict'); return; }
    if (c.busy()) return;
    // (one chosen in the list below what is saved counts, whichever button is pressed)
    const s0 = of(got.next), picks = v0 => v0 && v0.url && v0.url === s0.url && !v0.pick && pick && pick !== s0.mark && (s0.certs || []).some(q => q.mark === pick) ? { ...v0, pick } : v0;
    if (!v) { v = await F0.take(); if (!v) { tell('provider', '', false, false); c.draw(); focusBad(F0); return; } }
    const sent = Object.fromEntries(Object.entries(picks(v)).filter(([, x]) => x !== null && x !== undefined)), was = of(got.next).step;
    c.run('provider', async () => {
      const g = await slowly('provider', 'Saving…', () => c.send(team, c.got(), 'save', { saml: sent }, { do: was === 'made' || got.live ? 'save' : 'new', p: 'auth0' })), s = of(g.next);
      if (s.step !== 'made') { tell('provider', SAVE['saml-down'], true); return g; }
      // (a file with several certificates stays at hand, as the other may be the right one)
      const t = c.typed().saml || {}, several = t.how === 'file' && t.got && t.got.certs.length > 1 ? { ...t } : null; c.clean(); pick = ''; if (several) Object.assign(c.typed(), { p: 'auth0', saml: several });
      tell('try', `Saved. People sign in at ${s.host}. ${s.ends <= Date.now() ? overWords(s.ends) : `The certificate runs out on ${day(s.ends)}.`} Now test it.`); return g;
    });
  };
  const forget = () => {
    const title = 'Forget this setup?', F = c.flow(title), m = c.mark();
    F.step(title, h('p', null, 'The two addresses you were given stop being used. If the app at your provider has them already, delete it there too.' + (c.got().live ? ' What is in use now stays in use.' : '')),
      actions(act(F, 'Forget it', async () => { await c.sure(async () => { await c.still(m); const g = await c.send(team, c.got(), 'discard'); c.clean(); tell('provider', 'That setup is gone.' + (g.live ? ' What was in use is still in use.' : '')); return g; }); F.close(); c.focusOn('s-provider'); }, 'btn danger'), closeBtn(F, 'Not now')));
  };
  const provider = lost => {
    const r = next(), l = live(), after = h('p', { class: 'muted small' }, LENGTH);
    if (!r && l && !lost) return [of(l).acs ? h('p', { class: 'small' }, 'These two addresses are in the app at your provider:') : null, addresses(l), asksFor(l), after];
    if (!r) return intro(lost);
    const s = of(r);
    return [s.acs ? actions(btn('Send these steps to someone', 'send', send), guideLink(h, guideUrl('saml'), 'Full steps for SAML')) : null, h('h3', null, 'One: at your provider'), small('Make a new SAML app at your provider, called Vdex. It asks for these two addresses:'), addresses(r),
      h('ol', { class: 'org-sso-steps' }, STEPS.map(t => h('li', null, t))), asksFor(r),
      h('h3', null, 'Two: back here'), saved(r, s),
      h('form', { class: 'stack', novalidate: true, onsubmit: e => { e.preventDefault(); save(); } }, F0.nodes(),
        actions(h('button', { type: 'submit', id: 'org-sso-save', class: 'btn ' + (s.step === 'made' ? 'ghost' : 'primary'), 'data-sso-do': 'save', 'aria-disabled': c.busy() ? 'true' : null }, 'Save and check'), btn('Forget this setup', 'saml-forget', forget))), after];
  };
  const steps = () => { const s = of(next() || live()); return ['Company sign-in for Vdex, with SAML', 'Make a new SAML app at your provider, called Vdex. It asks for these two addresses:', `${BACK} (ACS URL, Reply URL, Single sign-on URL): ${s.acs || ''}`, `${WHO} (Entity ID, Audience, Identifier): ${s.entity || ''}`, ...STEPS.map((t, i) => `${i + 1}. ${t}`), 'Send back the metadata link or file.', ...(guideUrl('saml') ? [`The full guide: ${guideUrl('saml')}`] : [])].join('\n'); };
  const send = async () => {
    const text = steps(); if (navigator.share) try { await navigator.share({ title: 'Company sign-in for Vdex', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    copy(text, 'Steps');
  };

  /* ---- testing it ---- */
  const once = r => !!r && !r.testedAt && of(r).tests === 1;
  const trying = r => (r.testedAt > Date.now() - DAY ? [small('Both sign-ins worked. Nobody else can use these settings until you turn them on.')] : [small(once(r) ? 'The first of the two sign-ins worked. Sign in once more: it lets Vdex check that your company gives you the same identifier each time.' : ['Sign in ', b('twice'), ' yourself. The second time lets Vdex check that your company gives you the same identifier each time.'], ' Nobody else can use these settings until this works and you turn them on.')]);
  const answer = (t, how, r) => {
    const good = how === 'ok', first = good && !t.live && once(r), as = t.email ? [' as ', b(t.email)] : '', ref = good ? '' : ssoRef(how);
    const title = first ? 'That worked.' : good ? 'It works.' : 'It did not work, so nothing has changed.';
    return h('div', { class: 'org-sso-result', 'data-sso-result': first ? 'first' : how }, h('h3', { id: 'org-sso-result', tabindex: '-1' }, title),
      first ? small('Your company signed you in', as, '. Now once more.') : good ? small('Signed in', as, ` at ${when(t.at)}.`, t.live ? '' : ' Your company gave you the same identifier both times.')
        : small(how === 'domain' && t.email ? `You signed in as ${t.email}, which is not at a domain your team has proven.` : testWords(how)), ref && /^saml-/.test(how) ? h('p', { class: 'muted small' }, `People are told: ${ref}`) : null);
  };

  /* ---- the setup in use ---- */
  const liveBox = () => {
    const r = live(); if (!r) return [];
    const s = of(r), may = c.may(), soon = s.ends && s.ends - Date.now() < SOON, kids = [];
    kids.push(h('p', { class: 'small', id: 'org-sso-s-saml', tabindex: '-1', 'data-sso-saml': '' }, 'With ', b(s.host || 'your provider'), ' (SAML). ', until(s), s.asks ? ` Its details are read from ${hostOf(s.url)}.` : ''));
    const note = (k, ...text) => kids.push(h('p', { class: 'small', 'data-sso-note': k }, text));
    if (soon) note('ends', s.ends > Date.now() ? `Your company’s signing certificate runs out on ${day(s.ends)}. ${may || s.url ? 'Put in the new one when your provider has it.' : 'A new one can be put in only with Enterprise.'}` : 'The certificate’s date has passed. Sign-in may stop at any time.');
    if (s.open) note('open', NOT_YET);
    if (s.fresh) note('fresh', 'New certificate, not tested yet. ', s.down ? '' : may ? 'Test it.' : 'It is tested by the next person who signs in.', c.isOn() ? ' ' + PAUSED : '');
    if (s.last && s.last.at) { const ref = ssoRef(s.last.why); note('last', `Somebody could not sign in at ${when(s.last.at)}: ${testWords(s.last.why)}`, /^saml-/.test(s.last.why) && ref ? h('span', { class: 'muted' }, ` (${ref})`) : ''); }
    kids.push(actions(s.open ? btn('Try again', 'saml-again', again, 'primary') : null, s.fresh && may && !s.down ? btn('Test it', 'saml-test', () => c.test(true), s.open ? 'ghost' : 'primary') : null,
      may ? btn('New certificate', 'saml-new', renew) : s.url ? btn('Read the link again', 'saml-new', renew) : null, s.back ? btn('Put the old one back', 'saml-back', back) : null), c.line('saml'));
    return kids;
  };
  // (without `saml`: Vdex's sign-in service is given again what the server keeps, whichever admin's device asks)
  const acts = async (what, more) => { const g = await c.send(team, c.got(), what, more, { do: what, p: 'auth0' }); await c.again(); return g; };
  const change = saml => acts('renew', saml ? { saml } : {});
  const again = () => c.run('saml', async () => { await c.still(c.mark()); const g = await slowly('saml', 'Asking again…', () => change()); tell('saml', of(g.live).open ? SAVE['saml-down'] : 'The new certificate is in use now.', !!of(g.live).open); return g; });
  // The server keeps a change that Vdex's sign-in service did not answer about, and says so with `saml-down`; one it would not take
  // is undone. Either way the settings are others than the sheet was opened on, by this device's own doing.
  const wrote = (e, m) => (e && ['saml-down', 'saml-refused'].includes(e.why) && (live() || {}).by === team._.me.did ? c.mark() : m);

  /* ---- a new certificate ---- */
  const renew = () => {
    const title = c.may() ? 'New certificate' : 'Read the link again', F = c.flow(title, { keeps: c.may() }), was = of(live()), opened = document.activeElement, S = { signIn: was.signIn }, box = h('div', { class: 'stack' }); let m = c.mark(), before = live();
    // (the card is drawn again under the sheet once the certificate is changed: the button that opened this is another one then)
    F.onClose = () => { if (!opened || !opened.isConnected) setTimeout(() => { if (!document.querySelector('.sheet-back') && (!document.activeElement || document.activeElement === document.body)) c.focusOn('saml-new'); }, 0); };
    const f = form({ pre: 'org-sso-new-', state: () => S, kept: () => {}, draw: () => redrawKeeping(box, fill), ours: () => ours(live()), google: () => false });
    const fill = () => box.replaceChildren(...f.nodes().flat(Infinity).filter(Boolean)), shown = () => { redrawKeeping(box, fill); focusBad(f); };
    // `v`: what is sent. `link`: it is the address in use, read again.
    const go = async (v, link) => {
      if (!(await pinOk('change the certificate of company sign-in'))) return;
      let g; F.say('One moment… This can take up to half a minute.');
      try { await c.sure(async () => { await c.still(m); before = live(); g = await change(v); return g; }); }
      catch (e) { m = wrote(e, m); if (e && e.why === 'saml-down' && of(live()).open) { done(c.got(), v, link); return; } if (link || !boxed(e && e.why)) throw e; f.wrong(e.why); shown(); throw said('Nothing was changed.'); }
      m = c.mark(); done(g, v, link);
    };
    // (the server writes nothing where nothing is changed, so its record is the one from before)
    const done = (g, v, link) => {
      const s = of(g.live), b4 = of(before), alike = g.same === true || (g.live.at === before.at && g.live.by === before.by), list = s.certs || []; let use = s.mark;
      const others = hint => (s.url && list.length > 1 ? [choices('org-sso-new-use', list, use, m => { use = m; }, hint), actions(act(F, 'Use the chosen one', async () => { if (use === s.mark) throw said('That one is in use already.'); await go({ url: s.url, pick: use }, true); }, 'btn ghost'))] : null);
      if (alike) { F.step(title, h('p', { role: 'status' }, ALIKE), link ? others('The chosen one is in use. If your provider signs with the other, choose that.') : null, actions(closeBtn(F))); return; }
      const moved = s.signIn !== b4.signIn, another = s.mark !== b4.mark;
      F.step(title, h('p', { role: 'status' }, link && !v.pick && another ? `Found a new certificate, until ${day(s.ends)}. ` : '', s.open ? NOT_YET : v.pick ? `The certificate until ${day(s.ends)} is in use now.` : another ? 'The new certificate is in use now.' : 'The certificate is the same as before, and these details are in use now.', moved ? ` People sign in at ${s.host} from now on.` : ''),
        s.back ? h('p', null, `The old one can be put back until ${day(s.back.until)}.`) : null,
        others(),
        actions(c.may() ? h('button', { type: 'button', class: 'btn primary', onclick: () => { F.close(); c.test(true); } }, 'Test it') : null, closeBtn(F)));
    };
    const reread = was.url ? [h('p', null, was.asks ? `Vdex has your provider’s metadata address, at ${hostOf(was.url)}. When the new certificate is there, read it again. ${ASKS}` : 'Vdex has your provider’s metadata address. When the new certificate is there, read it again: nobody is asked for a code.'), actions(act(F, 'Read the link again', () => go({ url: was.url }, true)))] : null;
    if (!c.may()) { F.step(title, reread, actions(closeBtn(F, 'Not now'))); return; }
    fill();
    F.step(title, h('p', null, 'Your provider can use only one certificate with Vdex at a time. Make the new certificate at your provider, put it in here, then make it active there straight away. For the minutes in between, people may not be able to sign in. People already signed in are not affected.'),
      reread, reread ? h('h3', null, 'Or give it another way') : null, box, h('p', { 'data-sso-code': '' }, CODE),
      actions(act(F, 'Use this certificate', async () => { const v = await f.take(); if (!v) { shown(); return; } await go(Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)), v.url && v.url === was.url); }, reread ? 'btn ghost' : 'btn primary'), closeBtn(F, 'Not now')),
      c.got().next ? null : [h('h3', null, 'Moving to another provider?'), h('p', null, 'Set it up beside this one. People go on signing in as they do now until you have tested the new one and turned it on.'), actions(h('button', { type: 'button', class: 'btn ghost', 'data-sso-do': 'beside', onclick: () => { F.close(); start(); } }, 'Set it up beside this one'))]);
  };
  const back = () => {
    const s = of(live()), title = 'Put the old certificate back?', F = c.flow(title); let m = c.mark();
    F.step(title, h('p', null, `Vdex takes your company’s sign-in with the certificate from before again, until ${day(s.back.ends)}. Make that one active at your provider too. Nobody is asked for a code because of it.`),
      actions(act(F, 'Put it back', async () => { if (!(await pinOk('put the old certificate back'))) return; F.say('One moment… This can take up to half a minute.');
        try { await c.sure(async () => { await c.still(m); const g = await acts('back', {}); const not = !!of(g.live).back; tell('saml', not ? SAVE['saml-down'] : 'The old certificate is back in use.', not); return g; }); } catch (e) { m = wrote(e, m); throw e; } // (`back` still there: the answer was lost, and it is not done yet)
        F.close(); c.focusOn('s-saml'); }), closeBtn(F, 'Not now')));
  };

  return { provider, live: liveBox, trying, answer, words: saveWords, under: why => (boxed(why) ? F0.wrong(why) && F0.bad() : ''), steps, clean: () => F0.clear() };
}
