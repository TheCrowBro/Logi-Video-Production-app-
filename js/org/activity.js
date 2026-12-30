// Vdex for Organisations: the admin activity log, on an admin's device (B2, idea 9; docs/organisations-design.md
// §10.14). Who did what and when: invited, removed, pages and roles changed, devices let in and taken out (read from the
// signed membership log, which every device holds); records created, edited, archived and deleted, files added to and
// taken from chats, and keeping changed (the entries devices seal to the team's activity key: js/org/act.js); payments,
// seats and extra storage (the server's own events, which involve no content). Searched and filtered here, on the
// device, and saved as a spreadsheet (CSV) by the admin. Loaded with import() only: by the Team page's card, and by an
// admin's device after a pull to look after the key (upkeep()).
//
// The key. A P-256 key pair, made by an admin's device; its public half goes into team:main (`act`: n, pub, kc, and `to`,
// the admin devices it was given to), and its private half, with every older one this device holds (the ring), is sealed
// for each admin device (a box, POST …/activity `keys`), signed by the device that sealed it. A device boxes its whole ring
// to itself too, so what it was given by a device that has since left stays. When a device that was given the key is no
// longer an admin's, the next admin device to look makes a new key (n + 1): entries written from then on are sealed to it,
// and the old keys stay in the ring, so the history stays readable.
import { h, toast } from '../util.js';
import { ACT, KEEP, LIMITS, actKeyOk } from './proto.js';
import { b64u, newActKey, actKc, boxSeal, boxOpen, boxN, sha256, verify } from './keys.js';
import { keyOf, aadOf, bodyOf, titleOf } from './act.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const boxAad = (tid, to) => 'vdex-org actkey\n' + tid + '\n' + to;
export const adminDevices = st => Object.keys(st.members).filter(mid => st.members[mid].role === 'admin' && st.members[mid].state === 'member').flatMap(mid => Object.keys(st.members[mid].devices)).sort();

// Every device the log ever let in: its sign key and its member (a device that has left still signed what it did).
async function devicesOf(x) {
  const out = new Map();
  for (const { value } of await x.db.all('log')) {
    const e = value && value.e; if (!e || !e.body) continue;
    if (e.op === 'genesis' && e.body.device) out.set(e.body.device.did, { sign: e.body.device.sign, mid: e.body.admin.mid });
    if (e.op === 'admit' && e.body.device) out.set(e.body.device.did, { sign: e.body.device.sign, mid: e.body.mid });
  }
  return out;
}
// The boxes for this device, opened: every key they hold ('n|kc' → { n, pub, d, kc }: two admin devices that made a key at
// the same moment both made an n, and both keys stay), and what this device's own box holds.
async function ringOf(x, mine, devs) {
  const ring = new Map(), own = new Set();
  for (const b of mine || []) {
    try {
      const by = devs.get(b.by), ct = b64u.dec(b.ct);
      if (!by || boxN(ct, ACT.box) !== b.n || !(await verify(by.sign, 'actkey', { t: x.tid, to: x.me.did, by: b.by, n: b.n, kc: b.kc, h: b64u.enc(await sha256(ct)) }, b.sig))) continue;
      const got = JSON.parse(dec.decode(await boxOpen(ct, { magic: ACT.box, info: ACT.boxInfo, aad: boxAad(x.tid, x.me.did), me: x.me })));
      for (const k of Array.isArray(got.keys) ? got.keys : []) {
        if (!actKeyOk(k) || typeof k.d !== 'string' || (await actKc(k.pub)) !== k.kc) continue;
        ring.set(k.n + '|' + k.kc, { n: k.n, pub: k.pub, d: k.d, kc: k.kc }); if (b.by === x.me.did) own.add(k.n + '|' + k.kc);
      }
    } catch (e) { /* a box that does not open or does not check is left out */ }
  }
  return { ring, own };
}
async function boxFor(x, to, dh, ring, key) {
  const keys = [...ring.values()].sort((a, b) => b.n - a.n).slice(0, ACT.ring);
  const ct = await boxSeal({ magic: ACT.box, n: key.n, to: dh, info: ACT.boxInfo, aad: boxAad(x.tid, to), plain: enc.encode(JSON.stringify({ keys })) });
  return { to, n: key.n, kc: key.kc, ct: b64u.enc(ct), sig: await x.me.sign('actkey', { t: x.tid, to, by: x.me.did, n: key.n, kc: key.kc, h: b64u.enc(await sha256(ct)) }) };
}
const withN = (ring, n) => [...ring.values()].filter(k => k.n === n); // (more than one: a race of two admin devices)
const dhOf = (st, did) => { for (const mid of Object.keys(st.members)) if (st.members[mid].devices[did]) return st.members[mid].devices[did].dh; return null; };

// Looks after the key, on an admin's device: makes it when the team has none, makes a new one when a device that was
// given it is no longer an admin's, and boxes the ring for every admin device that lacks the current key from this one
// (and for itself, when it holds more than its own box). → what it did: 'made' | 'rotated' | 'boxed' | '' (nothing).
let running = null;
export function upkeep(team) { if (!running) running = doUpkeep(team).finally(() => { running = null; }); return running; }
async function doUpkeep(team) {
  const x = team._; if (!team.can('admin') || x.gone || !x.leader || !team.can('edit')) return '';
  const got = await x.req('activity', { query: { limit: 0 }, quiet: true }), st = x.state, admins = adminDevices(st);
  const devs = await devicesOf(x), { ring, own } = await ringOf(x, got.mine, devs);
  let key = keyOf(x), did = '';
  const held = Array.isArray(got.held) ? got.held : [];
  // A key no admin device was given a box of (its boxes lost before they reached the server) is as good as none.
  const orphan = key && !ring.has(key.n + '|' + key.kc) && !held.some(r => r.kc === key.kc && admins.includes(r.did));
  if (!key || orphan || (Array.isArray(key.to) && key.to.some(d => !admins.includes(d)))) {
    const made = await newActKey(), n = Math.max(key ? key.n : 0, 0, ...[...ring.values()].map(k => k.n)) + 1;
    ring.set(n + '|' + made.kc, { n, pub: made.pub, d: made.d, kc: made.kc });
    key = { n, pub: made.pub, kc: made.kc, to: admins };
    // Its private half lives only in this memory until a box holds it: the boxes go first, and only then is the key
    // put in team:main (a request that fails leaves team:main as it was, and the next look makes a key again).
    const first = [];
    for (const to of admins) { const dh = dhOf(st, to); if (dh) first.push(await boxFor(x, to, dh, ring, key)); }
    await x.req('activity', { body: { keys: first }, quiet: true });
    await team.admin.actKey(key); return key.n === 1 ? 'made' : 'rotated';
  }
  const cur = ring.get(key.n + '|' + key.kc); if (!cur) return did; // this device was not given the current key yet: another admin device boxes it
  const boxes = [];
  for (const to of admins) {
    const has = held.find(r => r.did === to && r.by === x.me.did);
    const need = to === x.me.did ? [...ring.values()].some(k => !own.has(k.n + '|' + k.kc)) || !has || has.kc !== key.kc : !has || has.kc !== key.kc;
    const dh = dhOf(st, to); if (need && dh) boxes.push(await boxFor(x, to, dh, ring, key));
  }
  if (boxes.length) await x.req('activity', { body: { keys: boxes }, quiet: true });
  if (admins.some(d => !(key.to || []).includes(d))) await team.admin.actKey({ ...key, to: [...new Set([...(key.to || []), ...admins])].sort() }); // (so a later removal of one of them is seen)
  return did || (boxes.length ? 'boxed' : '');
}

/* ------------------------------------------------- reading the log ------------------------------------------------- */
const KIND = { booking: 'booking', bmoney: 'money of booking', arch: 'archive note', tpl: 'project template', chk: 'checklists', crew: 'crew member', cmoney: 'rate of', gmoney: 'maintenance costs of', gear: 'equipment', kit: 'kit', venue: 'venue', policy: 'insurance policy', log: 'TC log', role: 'crew role', dir: 'directory entry', team: '', billing: '', pricelist: '' };
const GROUP = { booking: 'bookings', bmoney: 'bookings', arch: 'bookings', tpl: 'bookings', chk: 'bookings', dir: 'people', team: 'settings', billing: 'settings', pricelist: 'settings' };
Object.assign(KIND, { project: 'project', ttpl: 'team template', tmoney: 'money of template' }); Object.assign(GROUP, { project: 'bookings', ttpl: 'bookings', tmoney: 'bookings' }); // (B4a, ideas 5 and 13)
Object.assign(KIND, { rcard: 'rate card' }); Object.assign(GROUP, { rcard: 'settings' }); // (B4c, idea 7)
Object.assign(KIND, { cli: 'client contact', cteam: 'crew team', comp: 'company' }); // (Contacts, 1.8.0: on the page of people and the other pages, as crew)
export const GROUPS = [['', 'Everything'], ['people', 'People'], ['bookings', 'Bookings'], ['records', 'Crew, equipment and other pages'], ['files', 'Files'], ['settings', 'Settings'], ['keeping', 'Archive and keeping'], ['billing', 'Payments and seats']];
const VERB = { new: 'created', edit: 'edited', gone: 'deleted', archive: 'archived' };
const span = d => (d % 365 === 0 ? (d / 365 === 1 ? '1 year' : d / 365 + ' years') : d + ' days');
const keepWords = s => [s.chat !== undefined && 'chat ' + (s.chat ? span(s.chat) : 'kept'), s.files !== undefined && 'files ' + (s.files ? span(s.files) : 'kept'), s.arch !== undefined && 'archived notes ' + (s.arch ? span(s.arch) : 'kept'), s.act !== undefined && 'activity log ' + span(s.act)].filter(Boolean).join(', ');
const nameOf = (x, mid, fallback = '') => { const d = x.dir.get(mid); return (d && (d.name || d.email)) || fallback || 'A former member'; };

// What an admin did to company sign-in (js/org/sso.js): never a secret, an address of the provider's or what it said.
const SSO_DID = { new: 'set up company sign-in', save: 'changed the company sign-in settings', on: 'turned on company sign-in', off: 'turned off company sign-in', clear: 'removed company sign-in', unlink: 'unlinked the company account of', renew: 'put in a new sign-in certificate', back: 'put the old sign-in certificate back' };
const PROVIDER = { okta: 'Okta', entra: 'Microsoft Entra', google: 'Google Workspace', auth0: 'SAML' };
const ssoRow = ({ x, t }) => { const v = x && typeof x === 'object' ? x : {}, own = Object.prototype.hasOwnProperty; return { what: (own.call(SSO_DID, v.do) ? SSO_DID[v.do] : 'changed company sign-in') + (['new', 'on'].includes(v.do) && own.call(PROVIDER, v.p) ? ' with ' + PROVIDER[v.p] : ''), title: v.do === 'unlink' ? String(t || '') : '' }; };
// One device entry's actions, as rows.
function rowsOfEntry(x, e, inner) {
  const who = nameOf(x, inner.mid, inner.nm), out = [];
  for (const a of Array.isArray(inner.a) ? inner.a : []) {
    if (!a || typeof a !== 'object' || !ACT.ops.includes(a.op)) continue;
    if (e.ok && Number.isInteger(a.i) && e.ok[a.i] !== '1') continue;   // the server did not take that record: nothing happened
    const title = String(a.t || ''), k = String(a.k || ''), row = { at: e.at, who, mid: inner.mid, did: inner.by, title, rid: a.i === undefined ? '' : k + ':' + a.r, key: inner.by + '|' + a.op + '|' + k + '|' + a.r + '|' + (a.op === 'edit' ? (a.f || []).join() + JSON.stringify(a.x || {}) : '') };
    if (a.op === 'files+' || a.op === 'files-') { const n = (a.x && a.x.n) || 0; Object.assign(row, { group: 'files', what: (a.op === 'files+' ? 'added ' : 'removed ') + n + (n === 1 ? ' file ' : ' files ') + (a.op === 'files+' ? 'to' : 'from') + ' the chat of', detail: a.x && Array.isArray(a.x.names) ? a.x.names.join(', ') : '' }); }
    else if (a.op === 'policy' && a.r === 'domain') Object.assign(row, { group: 'settings', what: a.x && a.x.gone ? 'removed the email domain' : 'added the email domain', detail: '', key: row.key + '|' + title + '|' + (a.x && a.x.gone ? 'gone' : 'new') });   // (B6, B1)
    else if (a.op === 'policy' && a.r === 'sso') Object.assign(row, { group: 'settings', ...ssoRow(a), detail: '', key: row.key + '|' + inner.id });   // (company sign-in: js/org/sso.js)
    else if (a.op === 'policy' && a.r === 'only') Object.assign(row, { group: 'settings', what: 'turned ' + (a.x && a.x.on ? 'on' : 'off') + ' company sign-in only', title: '', detail: '', key: row.key + '|' + inner.id });
    else if (a.op === 'policy') Object.assign(row, { group: 'settings', what: 'changed how often everyone signs in again', title: '', detail: a.x && [1, 7, 30].includes(a.x.session) ? (a.x.session === 1 ? 'every day' : 'every ' + a.x.session + ' days') : '', key: row.key + '|' + inner.id });   // (B6, A3)
    else if (a.op === 'keep') Object.assign(row, { group: 'keeping', what: 'changed how long the team keeps things', title: '', detail: a.x ? keepWords(a.x) : '' });
    else if (a.op === 'archive') Object.assign(row, { group: 'keeping', what: 'archived booking', detail: a.x && a.x.how === 'drive' ? 'copy to Google Drive' : 'copy saved on a device' });
    else {
      const keeping = k === 'team' && a.x && (a.x.archive !== undefined);
      Object.assign(row, { group: keeping ? 'keeping' : GROUP[k] || 'records', what: VERB[a.op] + (KIND[k] ? ' ' + KIND[k] : ''), detail: a.op === 'edit' && Array.isArray(a.f) ? 'changed ' + a.f.join(', ') + (a.x ? ' (' + Object.entries(a.x).map(([f, v]) => f + ': ' + (v && typeof v === 'object' ? Object.entries(v).map(([p, q]) => p + ' ' + q).join(' ') : v)).join('; ') + ')' : '') : '' });
    }
    out.push(row);
  }
  return out;
}
const BILL_WORDS = { trial: 'on its free trial', paid: 'paid', late: 'paid, a payment late', readonly: 'read-only (not paid)', unpaid: 'not paid yet', ended: 'ended' };
// (k 'dom': something about a domain the team proves, js/org/domains.js)
const DOM_WORDS = { proven: y => 'is proven' + (y === 'dns' ? ' by its DNS record' : ' by an emailed code'), failing: () => 'cannot be confirmed: its DNS record is missing', taking: () => 'was proven by another team by a DNS record', yours: () => 'is the team’s now', lapsed: y => ({ dns: 'is no longer proven: its DNS record was missing too long', mail: 'is no longer proven: the emailed code’s year ended', moved: 'is another team’s now', owner: 'was released by Crow Made' }[y] || 'is no longer proven') };
// (k 'sso': something the server saw of company sign-in; `mid`: about whom)
const SSO_SAW = { failing: () => ['Company sign-in', 'stopped working: the provider refused Vdex, or did not answer'], relink: who => [who, 'signed in with another company account than before, and was stopped'], 'primary-code': () => ['The primary admin', 'signed in with an email code while company sign-in only was on'] };
// (k 'scim': the staff list a company's provider keeps, js/org/scim.js. `mid`: about whom; `by`: the admin who did it; `n`: how many)
const LIST = 'Your provider', people = n => (n === 1 ? '1 person' : `${Number(n) || 'some'} people`);
const SCIM_DID = {
  held: () => [LIST, 'removed', 'locked out'], told: () => [LIST, 'removed', 'not locked out'], back: () => [LIST, 'put back', 'still locked out'],
  lift: by => [by || 'An admin', 'let back in', ''], added: (by, n) => [LIST, `added ${people(n)} to the staff list`, ''],
  token: by => [by || 'An admin', 'made a token for the staff list', ''],
  off: by => (by ? [by, 'switched off the staff list’s token', ''] : ['The staff list’s token', 'was switched off', 'its maker is no longer an admin']),
};
function rowOfEvent(x, e) {
  const ev = e.ev, bits = [];
  if (ev.k === 'sso') { const [who, what] = (Object.prototype.hasOwnProperty.call(SSO_SAW, ev.w) ? SSO_SAW[ev.w] : () => ['Company sign-in', 'changed'])(nameOf(x, ev.mid)); return { at: e.at, who, mid: ev.mid, what, title: '', detail: '', group: 'settings', key: 'ev|' + e.seq }; }
  if (ev.k === 'scim') {
    const known = Object.prototype.hasOwnProperty.call(SCIM_DID, ev.w), [who, what, detail] = (known ? SCIM_DID[ev.w] : () => ['The staff list', 'changed', ''])(ev.by ? nameOf(x, ev.by) : '', ev.n), mid = ['held', 'told', 'back', 'lift'].includes(ev.w) ? ev.mid : '';
    return { at: e.at, who, mid: ev.by || mid || '', what, title: mid ? nameOf(x, mid) : '', detail, group: known && !['token', 'off'].includes(ev.w) ? 'people' : 'settings', key: 'ev|' + e.seq };
  }
  if (ev.k === 'dom') return { at: e.at, who: 'Your email domains', what: String(ev.d), title: '', detail: (DOM_WORDS[ev.w] || (() => 'changed'))(ev.y), group: 'settings', key: 'ev|' + e.seq };
  if (ev.state) bits.push('the team is now ' + (BILL_WORDS[ev.state[1]] || ev.state[1]));
  if (ev.paid) bits.push('a payment came: paid until ' + new Date(ev.paid).toISOString().slice(0, 10));
  if (ev.seats) bits.push('seats ' + ev.seats[0] + ' → ' + ev.seats[1]);
  if (ev.storage) bits.push('extra storage ' + ev.storage[0] + ' → ' + ev.storage[1] + ' GiB');
  if (ev.ent !== undefined) bits.push(ev.ent ? 'Enterprise started' : 'Enterprise ended');
  if (ev.cancel !== undefined) bits.push(ev.cancel ? 'the subscription will end at the end of its period' : 'the subscription renews again');
  return { at: e.at, who: 'Billing', what: 'changed', title: '', detail: bits.join('; '), group: 'billing', key: 'ev|' + e.seq };
}
// What the signed membership log says, as rows (every device holds it; nothing is asked of the server).
const dayOf = t => new Date(t).toISOString().slice(0, 10);
const pagesWords = b => (Array.isArray(b.pages) ? 'pages: ' + (b.pages.join(', ') || 'none') : '');
// A role as an entry names it: 'freelancer, team chat', 'a guest until 2026-03-14' (bare: 'guest until …').
const roleWords = (b, bare = false) => (b.role === 'freelancer' ? (bare ? '' : 'a ') + 'freelancer' + (b.chat ? (bare ? ', team chat' : ' with the team chat') : '')
  : b.role === 'guest' ? (bare ? '' : 'a ') + 'guest' + (b.until ? ' until ' + dayOf(b.until) : '') : (bare ? '' : 'a ') + (b.role || 'member'));
const grantOf = b => ({ role: b.role || 'member', chat: !!b.chat, until: b.until || 0 });
async function logRows(x) {
  const out = [], devs = await devicesOf(x), mOf = did => (devs.get(did) || {}).mid, roles = new Map(); // (each mid's role, chat and end, as the log so far gave them)
  const es = (await x.db.all('log')).map(({ value }) => value && value.e).filter(e => e && e.body).sort((a, b) => a.n - b.n);
  for (const e of es) {
    const by = mOf(e.by) || (e.op === 'genesis' ? e.body.admin && e.body.admin.mid : ''), who = by ? nameOf(x, by) : 'A device', b = e.body, r = { at: e.at, who, mid: by, did: e.by, title: '', detail: '', group: 'people', key: 'log|' + e.n };
    const m = b.mid ? nameOf(x, b.mid, 'someone') : '';
    if (e.op === 'genesis') Object.assign(r, { what: 'started the team' });
    else if (e.op === 'invite') { roles.set(b.mid, grantOf(b)); Object.assign(r, { what: 'invited', title: m, detail: [b.role ? 'as ' + roleWords(b) : '', b.role === 'freelancer' ? '' : pagesWords(b)].filter(Boolean).join('; ') }); }
    else if (e.op === 'uninvite') Object.assign(r, { what: 'cancelled the invitation of', title: m });
    else if (e.op === 'lapse') Object.assign(r, { what: 'noted that an invitation ran out:', title: m });
    else if (e.op === 'admit') Object.assign(r, { what: 'let a device in for', title: m, detail: b.via === 'auto' ? 'automatically' : b.via === 'admin' ? 'by the admin' : b.via === 'link' ? 'by the join link' : 'with the recovery key' });
    else if (e.op === 'drop') Object.assign(r, { what: 'took a device out of the team', title: nameOf(x, mOf(b.did), 'a member') });
    else if (e.op === 'remove') Object.assign(r, { what: 'removed', title: m });
    else if (e.op === 'leave') Object.assign(r, { what: 'left the team' });
    else if (e.op === 'pages') {
      // A role change (B2) is a pages entry naming role, chat or until (log.js ROLE_KEYS) that changes one of them (a
      // freelancer's chat, a guest's end day); one that keeps all three (a guest's or a member's pages) is a change of
      // pages, as before roles. A freelancer has no pages: theirs is always read as their role.
      // A guest kept a guest with a later end is an extension (the reminder's Extend 45 days: js/org/guest-ends.js).
      const had = roles.get(b.mid), now = grantOf(b); roles.set(b.mid, now);
      if (had && had.role === 'guest' && now.role === 'guest' && now.until > had.until) Object.assign(r, { what: 'extended the access of', title: m, detail: ['guest until ' + dayOf(now.until), pagesWords(b)].filter(Boolean).join('; ') });
      else if (now.role === 'freelancer' || (had === undefined ? !!b.role : had.role !== now.role || had.chat !== now.chat || had.until !== now.until)) Object.assign(r, { what: 'changed the role of', title: m, detail: ['role: ' + roleWords(b, true) + (now.role === 'freelancer' && !now.chat && had && had.chat ? ' (no team chat)' : ''), now.role === 'freelancer' ? '' : pagesWords(b)].filter(Boolean).join('; ') });
      else Object.assign(r, { what: 'changed the pages of', title: m, detail: [pagesWords(b), b.until ? 'guest until ' + dayOf(b.until) : ''].filter(Boolean).join('; ') });
    }
    else if (e.op === 'admins') { // (B6: up to three admins)
      roles.set(b.mid, grantOf({ role: b.admin ? 'admin' : 'member' }));
      if (b.admin) Object.assign(r, { what: 'made an admin:', title: m });
      else if (b.heir) Object.assign(r, { what: 'stepped down as primary admin, handing over to', title: nameOf(x, b.heir), detail: pagesWords(b) });
      else Object.assign(r, { what: 'made a member again:', title: m, detail: pagesWords(b) });
    }
    else if (e.op === 'settings') Object.assign(r, { what: 'changed how new devices are let in', detail: b.admit === 'strict' ? 'the admin approves each' : 'automatically', group: 'settings' });
    else if (e.op === 'recovery') Object.assign(r, { what: 'made a new recovery key', group: 'settings' });
    else if (e.op === 'terms') Object.assign(r, { what: 'agreed to the organisation terms', detail: String(b.v || ''), group: 'settings' });
    else if (e.op === 'end') Object.assign(r, { what: 'deleted the team' });
    else if (e.op === 'rotate') continue;      // a key changed: the reason (a member out, a page taken away) is its own entry
    else Object.assign(r, { what: b.role ? 'changed the role of' : 'changed (' + e.op + ')', title: m, detail: b.role ? 'role: ' + b.role : '' }); // (an operation of a newer Vdex)
    out.push(r);
  }
  return out;
}
// What a push took, as the server noted it (`its`: each record's scrambled id and version, in the push's order), or null.
const itemsOf = e => (typeof e.its === 'string' ? e.its.split(',').map(t => { const d = t.lastIndexOf('.'), v = Number(t.slice(d + 1)); return d > 0 && Number.isSafeInteger(v) ? { k: t.slice(0, d), ver: v } : null; }) : null);
const ridAt = (x, k) => { const r = x.rows.get(k); return r && r.ok ? r.rid : ''; };
// A record a push took that no checked action of its entry names (a device on an older Vdex writes none; `gone`: only
// a deletion, for an entry that was opened and simply left it out; all, where its action named another record), as a row from what this device holds: the signed
// version, when it is still the one the push took, names the device that wrote it; else the server's word for who sent it.
const WHY = { omitted: 'not named in the device’s own entry', wrong: 'the device’s entry named another record here', unread: 'the device’s entry could not be opened or checked', none: 'the device sent no entry (an older Vdex, or before the log had its key): what changed is not known' };
function rowOfItem(x, devs, e, it, why) {
  const onlyGone = why === 'omitted';
  const row = x.rows.get(it.k); if (!row || !row.ok || !row.rid) return null;
  const rid = row.rid, k = rid.slice(0, rid.indexOf(':')); if (k === 'dev') return null;
  const same = row.ver === it.ver, op = same && row.body === null ? 'gone' : it.ver === 1 ? 'new' : 'edit';
  if (onlyGone && op !== 'gone') return null;
  if (op === 'gone' && (k === 'booking' || k === 'bmoney') && bodyOf(x, 'arch:' + rid.slice(rid.indexOf(':') + 1))) return null; // (its archive's own entry)
  const did = same && row.by ? row.by : e.by || '', mid = (devs.get(did) || {}).mid || '';
  return { at: e.at, who: mid ? nameOf(x, mid) : 'A device', mid, did, rid, title: row.body ? titleOf(x, rid, row.body) : '', what: VERB[op] + (KIND[k] ? ' ' + KIND[k] : ''), detail: WHY[why], group: GROUP[k] || 'records', key: 'its|' + it.k + '.' + it.ver };
}
// One page of the server's entries, opened: → { rows, more, before, unread (entries this device has no key for) }.
export async function page(team, { before = 0 } = {}) {
  const x = team._, got = await x.req('activity', { query: { ...(before ? { before } : {}), limit: LIMITS.activityPage }, quiet: true });
  const devs = await devicesOf(x), { ring } = await ringOf(x, got.mine, devs), rows = []; let unread = 0, last = before;
  for (const e of Array.isArray(got.entries) ? got.entries : []) {
    last = e.seq;
    if (e.ev && ['bill', 'dom', 'sso', 'scim'].includes(e.ev.k)) { rows.push(rowOfEvent(x, e)); continue; }
    const its = itemsOf(e), bound = new Set(), wrong = new Set(); let checked = null;
    if (e.ct) try {
      const ct = b64u.dec(e.ct), n = boxN(ct, ACT.magic); let plain = null;
      for (const k of withN(ring, n)) { try { plain = await boxOpen(ct, { magic: ACT.magic, info: ACT.info, aad: aadOf(x.tid, n), key: k }); break; } catch (no) { /* the other key of that number */ } }
      if (plain) {
        const inner = JSON.parse(dec.decode(plain).trimEnd()), dev = inner && devs.get(inner.by);
        if (inner && inner.t === x.tid && dev && dev.mid === inner.mid && (!e.by || e.by === inner.by) && (await verify(dev.sign, 'act', inner, inner.sig))) checked = inner; // not signed by the device it names, or not the one that sent it: left out
      }
    } catch (err) { checked = null; }
    if (e.ct && !checked) unread++;
    if (checked) {
      // A record's action stands only for the record the push took at its place (`i`), as the server noted it.
      const acts = (Array.isArray(checked.a) ? checked.a : []).filter(a => { if (!a || !Number.isInteger(a.i)) return !its; const it = its && its[a.i]; if (!it || ridAt(x, it.k) !== a.k + ':' + a.r) { wrong.add(a.i); return false; } bound.add(a.i); return true; });
      rows.push(...rowsOfEntry(x, e, { ...checked, a: acts }));
    }
    if (its) its.forEach((it, i) => { if (it && e.ok && e.ok[i] === '1' && !bound.has(i)) { const r = rowOfItem(x, devs, e, it, wrong.has(i) ? 'wrong' : checked ? 'omitted' : e.ct ? 'unread' : 'none'); if (r) rows.push(r); } });
  }
  return { rows, more: !!got.more, before: last, unread, keep: got.keep };
}
// Everything the log can show, newest first, the same action sent twice (a retried request) shown once.
export async function read(team, { pages = 5 } = {}) {
  const x = team._, all = [...(await logRows(x))]; let before = 0, unread = 0, keep = KEEP.actDefault, more = false;
  for (let i = 0; i < pages; i++) { const p = await page(team, { before }); all.push(...p.rows); unread += p.unread; keep = p.keep || keep; before = p.before; more = p.more; if (!p.more) break; }
  const seen = new Set(), rows = all.sort((a, b) => b.at - a.at).filter(r => (seen.has(r.key) ? false : (seen.add(r.key), true)));
  const titles = new Map(); for (const r of rows) if (r.rid && r.title && !titles.has(r.rid)) titles.set(r.rid, r.title);
  for (const r of rows) if (r.rid && !r.title) r.title = titles.get(r.rid) || '';
  return { rows, unread, keep, more };
}
export const search = (rows, { text = '', group = '' } = {}) => { const q = String(text).trim().toLowerCase(); return rows.filter(r => (!group || r.group === group) && (!q || [r.who, r.what, r.title, r.detail].join(' ').toLowerCase().includes(q))); };
export const line = r => [r.who, r.what, r.title ? '“' + r.title + '”' : ''].filter(Boolean).join(' ');
// A spreadsheet of the rows: when (UTC), who, what, which, details.
export async function csv(rows) {
  const { csvText } = await import('../backup.js');
  return '﻿' + [['When (UTC)', 'Who', 'What', 'Which', 'Details'].map(csvText).join(','), ...rows.map(r => [new Date(r.at).toISOString().slice(0, 16).replace('T', ' '), r.who, r.what, r.title, r.detail].map(csvText).join(','))].join('\r\n');
}

/* ------------------------------------------------- the Team page's card ------------------------------------------------- */
// card(el, team) → destroy(). For the team's admins only; nothing is fetched until Show is pressed.
export function card(el, team) {
  let dead = false, got = null, busy = false, text = '', group = '';
  const box = h('section', { class: 'card org-card org-activity', 'aria-labelledby': 'org-activity-h' });
  const draw = () => {
    if (dead) return;
    box.replaceChildren(h('h2', { id: 'org-activity-h' }, 'Activity log'));
    if (!team.can('admin')) { box.remove(); return; }
    box.append(h('p', { class: 'muted small' }, 'Who did what, and when: for the team’s admins only. It is sealed on each device so that only admins’ devices can read it; Vdex’s server cannot.'));
    if (!got) { box.append(h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', disabled: busy, 'data-act-show': '', onclick: load }, busy ? 'Loading…' : 'Show the activity log'))); return; }
    const shown = search(got.rows, { text, group });
    const q = h('input', { type: 'search', value: text, placeholder: 'Search names, bookings, files…', 'aria-label': 'Search the activity log', 'data-act-search': '', oninput: e => { text = e.target.value; list(); } });
    const pick = h('select', { 'aria-label': 'Show', 'data-act-group': '', onchange: e => { group = e.target.value; list(); } }, GROUPS.map(([v, label]) => h('option', { value: v, selected: v === group }, label)));
    const ul = h('ul', { class: 'org-act-list', 'data-act-list': '' }), count = h('p', { class: 'muted small', 'data-act-count': '' });
    const list = () => { const s = search(got.rows, { text, group }); count.textContent = s.length + (s.length === 1 ? ' entry' : ' entries') + (got.unread ? ` (${got.unread} could not be opened on this device)` : ''); ul.replaceChildren(...s.slice(0, 500).map(r => h('li', { class: 'small org-act-row' }, h('time', { datetime: new Date(r.at).toISOString() }, new Date(r.at).toLocaleString()), ' ', line(r), r.detail ? h('span', { class: 'muted' }, ' · ' + r.detail) : ''))); };
    box.append(h('div', { class: 'field wide' }, q), h('div', { class: 'field wide' }, pick), count, ul,
      h('p', { class: 'muted small' }, 'Entries are kept for ' + span(got.keep) + ' (Keeping, in Files & storage). Devices on an older Vdex add no entries of their own.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-act-csv': '', onclick: async () => { const { saveOrShare } = await import('../backup.js'); if (await saveOrShare(await csv(search(got.rows, { text, group })), 'vdex-team-activity-' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv')) toast('The activity log is saved.'); } }, 'Export CSV'),
        h('button', { class: 'btn ghost', type: 'button', onclick: load }, 'Refresh')));
    list(); void shown;
  };
  const load = async () => { busy = true; draw(); try { await upkeep(team).catch(() => ''); got = await read(team); } catch (e) { toast('The activity log could not be fetched. Check the connection and try again.'); } busy = false; draw(); };
  el.append(box); draw();
  return () => { dead = true; box.remove(); };
}
