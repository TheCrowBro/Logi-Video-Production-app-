// Vdex for Organisations: expense claims (Team Budget, track tb2; docs/organisations-design.md §15.17). A member, or a
// freelancer in the team's chat, claims back what they paid for the team: what it was for, its category, the day, how
// much, and photos of its receipts (shrunk on the device). A claim is a record of the team's key, `claim:<mid>.<id>`
// (its id begins with its claimant's member id: envelope.js lets only they, or an admin, write or delete it). Everyone
// who holds the team's key can tell that a claim exists, whose it is and when it was made; what it was for, how much and
// its receipts are one sealed text (`ct`, AES-GCM under a key of its own), and that key is in a box for each device that
// may read it: the claimant's own devices and every device of each Money holder (an admin, or a member given the Money
// page), as the team's log has them when the claim is written (`box`, by device id; keys.js sealFor, as a person's days
// seal their notes for admins). So a claimant without Money writes a claim only they and the Money holders read. The
// claimant signs what they claimed (`sig`, a step signed as approvals' are), so an admin who marks it paid, or anyone
// who rewrote the sealed text, cannot change the amount unseen: a claim whose signature does not check is shown as
// changed. Whether it needs approval is the team's rule (team:main approve.more 'claim'); a request (approvals.js, `what:
// 'claim'`, `ref`: the claim's id) carries no amount. Approved (or needing none), it is owed back until an admin marks it
// paid. Worked out on the device; nothing new on the server. Loaded with import() only.
import { h, toast, announce, sheet, fmtShort, todayISO } from '../util.js';
import * as store from '../store.js';
import { TB } from './proto.js';
import { b64u, sealFor, openFor, hashOf } from './keys.js';
import { css } from './where.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const enc = new TextEncoder(), dec = new TextDecoder();
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const fmt = (n, cur) => { const v = num(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); const c = String(cur || '').trim(); return c ? (c.length <= 2 ? c + v : c + ' ' + v) : v; };
const nameOf = (T, mid) => { const m = T.member(mid); return (m && (m.name || m.email)) || 'Someone'; };

/* ---------------------------------------------------- who reads ---------------------------------------------------- */
// A Money holder: an admin, or a member given the Money page (never a freelancer or guest).
export const holdsMoney = m => !!m && m.state !== 'gone' && (m.role === 'admin' || (m.role === 'member' && Array.isArray(m.pages) && m.pages.includes('money')));
// The devices that may read a claim of `mid`: their own (first, so a claim's boxes, at most TB.boxes, always hold them),
// and every device of each Money holder (the log as it is now).
export function readers(T, mid) {
  const st = T._.state, out = new Map(), own = st.members[mid];
  for (const [m, mm] of [...(own ? [[mid, own]] : []), ...Object.entries(st.members).filter(([m]) => m !== mid)]) {
    if (mm.state === 'gone') continue;
    const money = mm.role === 'admin' || (mm.role === 'member' && Array.isArray(mm.pages) && mm.pages.includes('money'));
    if (m !== mid && !money) continue;
    for (const [did, d] of Object.entries(mm.devices || {})) if (d && d.dh) out.set(did, d.dh);
  }
  return out;
}

/* ---------------------------------------------------- sealing ---------------------------------------------------- */
const boxAad = (tid, id, did) => TB.magic + ' box\n' + tid + '\n' + id + '\n' + did;
const ctAad = (tid, id) => TB.magic + '\n' + tid + '\n' + id;
const aesKey = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
// The sealed text holds the receipts as their bytes, not as data: URL text (base64 inside the base64 of `ct` would take
// a third more again, and three full-size receipts would not fit a record): a 0x01, the length of the claim's JSON (4
// bytes), that JSON with each photo as { t: its data: URL's head, n: its length }, then the photos' bytes one after another.
// (A sealed text that begins with "{" is a claim sealed before, all JSON.)
const b64bytes = s => { const t = atob(s), out = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i); return out; };
const bytesB64 = b => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
export const photoSize = p => { const i = String(p).indexOf(','); return i < 0 ? 0 : Math.floor((p.length - i - 1) * 3 / 4) - (p.endsWith('==') ? 2 : p.endsWith('=') ? 1 : 0); };
function pack(plain) {
  const pics = [], parts = [];
  for (const p of (plain.c && plain.c.photos) || []) { const i = p.indexOf(','), head = p.slice(0, i); if (/;base64$/.test(head)) { const b = b64bytes(p.slice(i + 1)); pics.push({ t: head, n: b.length }); parts.push(b); } else { const b = enc.encode(p.slice(i + 1)); pics.push({ t: head, n: b.length }); parts.push(b); } }
  const json = enc.encode(JSON.stringify({ ...plain, c: { ...plain.c, photos: pics } })), size = 5 + json.length + parts.reduce((s, b) => s + b.length, 0), out = new Uint8Array(size);
  out[0] = 1; new DataView(out.buffer).setUint32(1, json.length); out.set(json, 5); let at = 5 + json.length; for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}
function unpack(bytes) {
  if (bytes[0] !== 1) return JSON.parse(dec.decode(bytes));
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1), got = JSON.parse(dec.decode(bytes.subarray(5, 5 + n)));
  let at = 5 + n; const photos = [];
  for (const p of (isObj(got.c) && Array.isArray(got.c.photos) ? got.c.photos : [])) { const b = bytes.subarray(at, at + p.n); at += p.n; if (b.length !== p.n) throw new Error('short'); photos.push(p.t + ',' + (/;base64$/.test(p.t) ? bytesB64(b) : dec.decode(b))); }
  if (isObj(got.c)) got.c.photos = photos;
  return got;
}
async function sealText(T, id, plain) {
  const key = rnd(32), nonce = rnd(12), x = T._;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: enc.encode(ctAad(x.tid, id)) }, await aesKey(key, 'encrypt'), pack(plain)));
  const all = new Uint8Array(12 + ct.length); all.set(nonce); all.set(ct, 12);
  return { key, ct: b64u.enc(all) };
}
async function boxesFor(T, id, mid, key) {
  const x = T._, box = {};
  for (const [did, dh] of [...readers(T, mid)].slice(0, TB.boxes)) box[did] = await sealFor({ toDh: dh, bytes: key, aad: boxAad(x.tid, id, did) });
  return box;
}
// This device's reading of a claim → { what, cat, date, amount, currency, note, photos, sig, paid } or null (no box for
// it, or it does not open). Kept for the visit, by the claim's sealed text.
const opened = new Map();
export async function openClaim(T, rec) {
  const x = T._, b = rec && isObj(rec.box) ? rec.box[x.me.did] : null; if (typeof b !== 'string' || typeof rec.ct !== 'string') return null;
  const memo = rec.id + '|' + b.slice(0, 40) + '|' + rec.ct.length + '|' + rec.ct.slice(-24);
  if (opened.has(memo)) return opened.get(memo);
  let out = null;
  try {
    const key = await openFor(x.me, b, boxAad(x.tid, rec.id, x.me.did)), all = b64u.dec(rec.ct);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(ctAad(x.tid, rec.id)) }, await aesKey(key, 'decrypt'), all.subarray(12));
    const got = unpack(new Uint8Array(plain));
    if (isObj(got) && got.mid === rec.mid && isObj(got.c)) out = got;
  } catch { out = null; }
  if (opened.size > 500) opened.clear();
  opened.set(memo, out); return out;
}
// What the claimant signs: the claim as they made it (its photos by their hashes), and the request's id it is about.
const content = c => ({ what: String(c.what || ''), cat: String(c.cat || ''), date: String(c.date || ''), amount: num(c.amount), currency: String(c.currency || ''), note: String(c.note || ''), dept: c.dept || null });
async function subFor(id, mid, c) { return { what: 'claim-body', ref: await hashOf({ ...content(c), photos: await Promise.all((c.photos || []).map(p => hashOf({ p }))) }), want: '', dept: null, mid }; }
// Is the claim as its claimant signed it? → true, false.
export async function signedOk(T, rec, got) {
  if (!got || !isObj(got.sig)) return false;
  const by = await T.apprCheck('claim:' + rec.id, got.sig, await subFor(rec.id, rec.mid, got.c));
  return !!by && by.mid === rec.mid && got.sig.op === 'ask';
}
// Its payment, as an admin marked it (signed by their device over the claim as signed): → { at, by, how } or null.
export async function paidOf(T, rec, got) {
  const p = got && isObj(got.paid) ? got.paid : null; if (!p || !isObj(p.sig)) return null;
  const sub = { what: 'claim-paid', ref: await hashOf({ c: content(got.c), how: String(p.how || ''), on: String(p.on || '') }), want: '', dept: null, mid: rec.mid };
  const by = await T.apprCheck('claim:' + rec.id + ':paid', p.sig, sub);
  return by && by.role === 'admin' ? { at: Number(p.sig.at) || 0, by: by.mid, how: String(p.how || ''), on: String(p.on || '') } : null;
}

/* ---------------------------------------------------- the list ---------------------------------------------------- */
export const list = () => (Array.isArray(store.db.claims) ? store.db.claims.filter(r => isObj(r) && typeof r.id === 'string' && typeof r.mid === 'string') : []);
const write = rec => store.update(d => { const l = Array.isArray(d.claims) ? d.claims : (d.claims = []); const i = l.findIndex(r => r && r.id === rec.id); if (i >= 0) l[i] = rec; else l.push(rec); });
async function record(T, id, mid, plain, at) {
  const s = await sealText(T, id, plain);
  return { id, mid, at, ct: s.ct, box: await boxesFor(T, id, mid, s.key), by: mid, updatedAt: Date.now() };
}

// A photo of a receipt, shrunk: at most TB.photoEdge pixels on its long side, as a JPEG of at most TB.photoBytes (the
// quality steps down until it fits). → a data: URL.
export async function shrink(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('That is not a photo.');
  const bmp = await createImageBitmap(file).catch(() => null); if (!bmp) throw new Error('That photo could not be read.');
  const k = Math.min(1, TB.photoEdge / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  for (let q = 0.75, side = 1; ; q -= 0.1) {
    const url = c.toDataURL('image/jpeg', Math.max(0.3, q)), bytes = Math.ceil((url.length - url.indexOf(',') - 1) * 3 / 4);
    if (bytes <= TB.photoBytes) return url;
    if (q <= 0.35) { side *= 0.75; const d = document.createElement('canvas'); d.width = Math.max(1, Math.round(c.width * side)); d.height = Math.max(1, Math.round(c.height * side)); d.getContext('2d').drawImage(c, 0, 0, d.width, d.height); const u = d.toDataURL('image/jpeg', 0.5); if (Math.ceil((u.length - u.indexOf(',') - 1) * 3 / 4) <= TB.photoBytes) return u; if (side < 0.2) throw new Error('That photo is too large.'); q = 0.75; }
  }
}

// A new claim, by this device's member: → the record. Asks for approval where the team's rule says so.
export async function make(T, c) {
  if (!T.budgetReady) throw new Error('Not every device in the team has the newest Vdex yet. Claims can be made once they have.');
  if (!T._.ring.team) throw new Error('Ask your admin to add your expense: you are not in the team’s chat, which claims go through.');
  const what = String(c.what || '').trim().slice(0, TB.what), amount = Math.round(num(c.amount) * 100) / 100;
  if (!what) throw new Error('Say what it was for.');
  if (!(amount > 0)) throw new Error('Type how much it was.');
  const photos = (Array.isArray(c.photos) ? c.photos : []).filter(p => typeof p === 'string' && p.startsWith('data:image/')).slice(0, TB.photos);
  if (photos.some(p => photoSize(p) > TB.photoBytes)) throw new Error('A receipt photo is too large: add it again so this device makes it smaller.');
  const me = T.member(T.me.mid) || {}, mid = T.me.mid, id = mid + '.' + b64u.enc(rnd(12));
  const body = { what, cat: TB.cats.includes(c.cat) ? c.cat : 'Other', date: DAY.test(c.date) ? c.date : todayISO(), amount, currency: String(c.currency || (store.db.profile || {}).currency || '').slice(0, 20), note: String(c.note || '').slice(0, TB.note), dept: Array.isArray(me.depts) && me.depts.length ? me.depts[0] : null, photos };
  const sig = await T.apprSign('claim:' + id, { id: 'c', op: 'ask', at: Date.now(), note: '' }, await subFor(id, mid, body));
  const rec = await record(T, id, mid, { mid, c: body, sig, paid: null }, Date.now());
  write(rec);
  if (needs(T)) { const A = await import('./approvals.js'); await A.ask(T, { what: 'claim', ref: id }); }
  return rec;
}
// An admin marks a claim paid back (how: bank transfer, cash, with the next pay…; on: the day). Signed by their device.
export async function markPaid(T, rec, { how = '', on = todayISO() } = {}) {
  if (T.me.role !== 'admin') throw new Error('Only an admin marks a claim paid.');
  const got = await openClaim(T, rec); if (!got) throw new Error('This device cannot open that claim yet.');
  const sub = { what: 'claim-paid', ref: await hashOf({ c: content(got.c), how: String(how).slice(0, 200), on }), want: '', dept: null, mid: rec.mid };
  const sig = await T.apprSign('claim:' + rec.id + ':paid', { id: 'p', op: 'yes', at: Date.now(), note: '' }, sub);
  const next = await record(T, rec.id, rec.mid, { ...got, paid: { how: String(how).slice(0, 200), on, sig } }, rec.at);
  write(next); return next;
}
// A claim's box set no longer matches who may read it (a Money holder came or went, a device was added or taken out):
// the claimant's device, or an admin's, seals it again under a new key (so one who lost Money reads no later version).
// Run by the card on each draw. → how many it sealed again.
export async function reseal(T) {
  if (!T.budgetReady || !T._.ring.team) return 0;
  let n = 0;
  for (const rec of list()) {
    if (rec.mid !== T.me.mid && T.me.role !== 'admin') continue;
    const want = [...readers(T, rec.mid).keys()].slice(0, TB.boxes).sort().join(), have = Object.keys(rec.box || {}).sort().join();
    if (want === have) continue;
    const got = await openClaim(T, rec); if (!got) continue;
    write(await record(T, rec.id, rec.mid, got, rec.at)); n++;
  }
  return n;
}

/* ---------------------------------------------------- the state ---------------------------------------------------- */
export const needs = T => { const a = (mainOf(T) || {}).approve; return !!(isObj(a) && Array.isArray(a.more) && a.more.includes('claim')); };
const mainOf = T => { const x = T._, l = x.local.get('team:main'); if (l && l.body) return l.body; const k = x.ridKey.get('team:main'), r = k ? x.rows.get(k) : null; return r && r.ok ? r.body : null; };
// Did the team's rule need approval for this claim when it was claimed (its signed time, against when 'claim' was added to
// the rule: approve.moreAt; a rule that does not say when, needs it)? → true, false.
function neededAt(T, got) {
  if (!needs(T)) return false;
  const a = (mainOf(T) || {}).approve, since = isObj(a) && isObj(a.moreAt) ? Number(a.moreAt.claim) : NaN, at = got && isObj(got.sig) ? Number(got.sig.at) : NaN;
  return !(since > 0 && at > 0 && at < since);
}
// The claimant asks for approval of a claim that has none (its ask did not go through when it was made).
export async function askFor(T, id) {
  const rec = list().find(r => r.id === id); if (!rec || rec.mid !== T.me.mid) throw new Error('Only its claimant asks for approval of a claim.');
  const A = await import('./approvals.js'); return A.ask(T, { what: 'claim', ref: id });
}
// The request of a claim, if it has one (the latest asked).
const apprOf = id => (Array.isArray(store.db.approvals) ? store.db.approvals.filter(a => a && a.what === 'claim' && a.ref === id).pop() : null) || null;
// Every claim this device can read, opened: [{ rec, c, ok, paid, state }], newest first. `state`: 'paid', 'owed'
// (approved, or none needed), 'unasked' (needed, never asked), 'waiting', 'declined', 'withdrawn'.
export async function readable(T) {
  const A = await import('./approvals.js'); await A.refresh(T);
  const out = [];
  for (const rec of list()) {
    const got = await openClaim(T, rec); if (!got) continue;
    const ok = await signedOk(T, rec, got), paid = await paidOf(T, rec, got), a = apprOf(rec.id), st = a ? A.stateNow(a.id) : '';
    const state = paid ? 'paid' : !a ? (neededAt(T, got) ? 'unasked' : 'owed') : st === 'approved' ? 'owed' : st === 'waiting' || st === '' ? 'waiting' : st;   // (no request: owed only if none was needed when it was claimed)
    out.push({ rec, c: got.c, ok, paid, state, appr: a });
  }
  T._.claimWords = new Map(out.map(r => [r.rec.id, `an expense claim: ${r.c.what}, ${fmt(r.c.amount, r.c.currency)}`]));   // (the Approvals card's words, on a device that reads them)
  return out.sort((p, q) => (q.rec.at || 0) - (p.rec.at || 0));
}
// What is owed back, by person and currency: [{ mid, name, cur, total, items }].
export function owed(rows) {
  const by = new Map();
  for (const r of rows) if (r.state === 'owed' && r.ok) { const k = r.rec.mid + '|' + r.c.currency; const g = by.get(k) || { mid: r.rec.mid, cur: r.c.currency, total: 0, items: [] }; g.total = Math.round((g.total + num(r.c.amount)) * 100) / 100; g.items.push(r); by.set(k, g); }
  return [...by.values()];
}
export const STATE_WORDS = { paid: 'Paid back', owed: 'To be paid back', unasked: 'Needs approval', waiting: 'Waiting for approval', declined: 'Not approved', withdrawn: 'Withdrawn', bad: 'Not confirmed' };
// Words for the Approvals card (approvals.js aboutWords): amount and what it was for only on a device that opens it.
export async function words(T, id) {
  const rec = list().find(r => r.id === id); if (!rec) return 'an expense claim';
  const got = await openClaim(T, rec);
  return got ? `an expense claim: ${got.c.what}, ${fmt(got.c.amount, got.c.currency)}` : 'an expense claim';
}

/* ---------------------------------------------------- on screen ---------------------------------------------------- */
// The Team page's "Expense claims" card: one's own claims (and Claim an expense), and for a Money holder every claim
// it can read, with what is owed back to whom (an admin marks one paid). Not for a guest; a freelancer outside the
// team's chat is told their admin adds theirs.
export function card(el, T) {
  css('tb');
  let gone = false;
  const draw = async () => {
    if (T.me.role === 'guest') { el.replaceChildren(); return; }
    await reseal(T).catch(() => 0);
    const rows = await readable(T).catch(() => []), mine = rows.filter(r => r.rec.mid === T.me.mid), money = T.can('money') && T.me.role !== 'freelancer';
    const others = money ? rows.filter(r => r.rec.mid !== T.me.mid) : [], due = money ? owed(rows) : [];
    if (gone) return;
    const may = T.budgetReady && !!T._.ring.team;
    const line = r => h('li', { class: 'org-tb-row', 'data-claim': r.rec.id },
      h('span', null, h('strong', null, r.c.what), ' ', h('span', { class: 'muted small' }, `${r.c.cat} · ${fmtShort(r.c.date)}${r.c.photos && r.c.photos.length ? ' · ' + r.c.photos.length + ' receipt' + (r.c.photos.length === 1 ? '' : 's') : ''}`)),
      h('span', { class: 'org-tb-amt' }, fmt(r.c.amount, r.c.currency)),
      h('span', { class: 'org-tb-state org-tb-' + r.state }, r.ok ? STATE_WORDS[r.state] : 'Changed since it was claimed'),
      h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Open the claim: ' + r.c.what, onclick: () => view(T, r) }, 'Open'));
    el.replaceChildren(h('section', { class: 'card org-card org-tb-claims', 'aria-labelledby': 'org-claims-h' },
      h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-claims-h' }, 'Expense claims'), may ? h('button', { class: 'btn primary', type: 'button', 'data-claim-new': '', onclick: () => newSheet(T, draw) }, 'Claim an expense') : null),
      h('p', { class: 'muted small' }, 'Paid for something for the team? Claim it back here with a photo of the receipt. Only you and those with the team’s Money page can see what you claim and how much.'),
      !T._.ring.team ? h('p', { class: 'muted small' }, 'You are not in the team’s chat, which claims go through: ask your admin to add your expenses for you.') : !T.budgetReady ? h('p', { class: 'muted small' }, 'Claims can be made once every device in the team has the newest Vdex.') : null,
      mine.length ? h('div', null, h('h3', null, 'Your claims'), h('ul', { class: 'org-tb-list' }, mine.map(line))) : null,
      money ? h('div', null, h('h3', null, 'To pay back'), due.length ? h('ul', { class: 'org-tb-list org-tb-owed' }, due.map(g => h('li', { class: 'org-tb-row', 'data-owed': g.mid },
        h('span', null, h('strong', null, nameOf(T, g.mid)), ' ', h('span', { class: 'muted small' }, g.items.length + ' claim' + (g.items.length === 1 ? '' : 's'))),
        h('span', { class: 'org-tb-amt' }, fmt(g.total, g.cur)),
        T.me.role === 'admin' ? h('button', { class: 'btn ghost small', type: 'button', 'data-claim-pay': g.mid, 'aria-label': 'Mark paid: ' + nameOf(T, g.mid), onclick: () => paySheet(T, g, draw) }, 'Mark paid') : null))) : h('p', { class: 'muted small' }, 'Nothing is owed back.')) : null,
      others.length ? h('details', { class: 'org-tb-more' }, h('summary', null, 'Everyone’s claims (' + others.length + ')'), h('ul', { class: 'org-tb-list' }, others.map(r => { const li = line(r); li.prepend(h('span', { class: 'small' }, nameOf(T, r.rec.mid) + ': ')); return li; }))) : null));
  };
  draw();
  const again = () => { if (el.isConnected) draw(); };
  const offs = [T.on('change', again), T.on('sync', again)];
  return () => { gone = true; offs.forEach(o => { try { o(); } catch { /* gone */ } }); };
}
function view(T, r) {
  sheet(r.c.what, h('div', { class: 'stack org-tb-view' },
    h('p', null, h('strong', null, fmt(r.c.amount, r.c.currency)), ' · ', r.c.cat, ' · ', fmtShort(r.c.date)),
    h('p', { class: 'muted small' }, 'Claimed by ' + nameOf(T, r.rec.mid) + '. ' + (r.ok ? STATE_WORDS[r.state] + (r.paid ? ` (${fmtShort(r.paid.on)}${r.paid.how ? ', ' + r.paid.how : ''})` : '') + '.' : 'It was changed after it was claimed: check it with the claimant.')),
    r.c.note ? h('p', null, r.c.note) : null,
    (r.c.photos || []).map((p, i) => h('img', { class: 'org-tb-photo', src: p, alt: 'Receipt ' + (i + 1) + ' of ' + r.c.photos.length })),
    r.state === 'unasked' && r.rec.mid === T.me.mid ? h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-claim-ask': r.rec.id, onclick: async () => { try { await askFor(T, r.rec.id); toast('Asked for approval.'); announce('Asked for approval'); } catch (e) { toast(e.message || 'Could not ask.'); } } }, 'Ask for approval')) : null,
    r.state === 'waiting' && r.rec.mid === T.me.mid && r.appr ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { const A = await import('./approvals.js'); await A.decide(T, r.appr, 'withdraw'); toast('Withdrawn.'); } }, 'Withdraw')) : null));
}
function newSheet(T, done) {
  const photos = [];
  const f = (id, label, input) => h('div', { class: 'field' }, h('label', { for: id }, label), input);
  const what = h('input', { id: 'org-claim-what', type: 'text', maxLength: TB.what, required: true, autocomplete: 'off' });
  const cat = h('select', { id: 'org-claim-cat' }, TB.cats.map(c => h('option', { value: c }, c)));
  const date = h('input', { id: 'org-claim-date', type: 'date', value: todayISO(), required: true });
  const amount = h('input', { id: 'org-claim-amount', type: 'number', min: 0, step: 'any', inputMode: 'decimal', required: true });
  const cur = h('input', { id: 'org-claim-cur', type: 'text', maxLength: 20, value: (store.db.profile || {}).currency || '', autocomplete: 'off' });
  const note = h('textarea', { id: 'org-claim-note', rows: 2, maxLength: TB.note });
  const shown = h('p', { class: 'muted small', role: 'status' }, 'No receipt added.');
  const pick = h('input', { id: 'org-claim-photo', type: 'file', accept: 'image/*', capture: 'environment', multiple: true, onchange: async e => {
    for (const file of [...e.target.files].slice(0, TB.photos - photos.length)) { try { photos.push(await shrink(file)); } catch (err) { toast(err.message); } }
    shown.textContent = photos.length ? photos.length + ' receipt' + (photos.length === 1 ? '' : 's') + ' added (made smaller on this device).' : 'No receipt added.';
    e.target.value = '';
  } });
  const s = sheet('Claim an expense', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    try { await make(T, { what: what.value, cat: cat.value, date: date.value, amount: amount.value, currency: cur.value, note: note.value, photos }); s.close(); toast(needs(T) ? 'Claimed. It waits for approval.' : 'Claimed.'); announce('Claimed'); done(); } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    f('org-claim-what', 'What it was for', what), f('org-claim-cat', 'Category', cat), f('org-claim-date', 'The day you paid', date),
    h('div', { class: 'org-tb-pair' }, f('org-claim-amount', 'How much', amount), f('org-claim-cur', 'Currency', cur)),
    f('org-claim-photo', 'Photos of the receipt (up to ' + TB.photos + ')', pick), shown, f('org-claim-note', 'A note (optional)', note),
    h('p', { class: 'muted small' }, 'Only you and those with the team’s Money page can see this claim.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-claim-save': '' }, 'Claim it'))));
}
function paySheet(T, g, done) {
  const how = h('input', { id: 'org-claim-how', type: 'text', maxLength: 200, placeholder: 'Bank transfer, cash, with the next pay…', autocomplete: 'off' });
  const on = h('input', { id: 'org-claim-on', type: 'date', value: todayISO() });
  const s = sheet('Mark paid', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    try { for (const r of g.items) await markPaid(T, r.rec, { how: how.value.trim(), on: DAY.test(on.value) ? on.value : todayISO() }); s.close(); toast('Marked paid.'); announce('Marked paid'); done(); } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    h('p', null, `${fmt(g.total, g.cur)} to ${nameOf(T, g.mid)}, for ${g.items.length} claim${g.items.length === 1 ? '' : 's'}.`),
    h('div', { class: 'field' }, h('label', { for: 'org-claim-how' }, 'How it was paid (optional)'), how),
    h('div', { class: 'field' }, h('label', { for: 'org-claim-on' }, 'The day'), on),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-claim-paid': '' }, 'Mark paid'))));
}
