// Vdex for Organisations: crew availability (B4b, idea 2; docs/organisations-design.md §15.15). Each member and
// freelancer marks their own days, or parts of days: unavailable, on hold for something, available, or time off asked
// for. A person's days are one record of the team's key, `avail:<mid>`, written only by their own devices or by an
// admin's for them (envelope.js refuses any other writer; the record's signed writer says which). What everyone who holds
// the team's key reads of it is each span's dates, part of the day and busy or free; what kind of day it is and the note
// are sealed in it again, in a box for each of the person's own devices and each admin device (`box`, by device id), so
// only they read them. Worked out on the device: no request of its own, nothing new on the server.
// Loaded with import() only: by the Team page's card, the booking editor's crew list (js/org/shell.js) and a person's
// own sheet.
import { AVAIL } from './proto.js';
import { b64u, sealFor, openFor } from './keys.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const enc = new TextEncoder(), dec = new TextDecoder();
export const newId = () => b64u.enc(crypto.getRandomValues(new Uint8Array(12)));
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => iso(new Date());
export const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
export const KIND_WORDS = { unavailable: 'Unavailable', hold: 'On hold', available: 'Available', off: 'Time off' };
export const PART_WORDS = { '': 'All day', am: 'Morning', pm: 'Afternoon' };

/* ---------------------------------------------------- reading ---------------------------------------------------- */
const listOf = team => { const l = team && team.db ? team.db.availability : null; return Array.isArray(l) ? l.filter(r => isObj(r) && typeof r.id === 'string') : []; };
export const recordOf = (team, mid) => listOf(team).find(r => r.id === mid) || null;
const spans = rec => (rec && Array.isArray(rec.days) ? rec.days.filter(e => isObj(e) && typeof e.id === 'string' && DAY.test(e.from) && DAY.test(e.to || e.from)) : []);
// A span asks for time off (`ask`: its approval's id): it is busy only once that is approved. `approved(id)` → true, or
// the request's state ('approved', 'waiting', 'declined', 'withdrawn'; '' or false: not known here).
const okOf = (approved, id) => { const v = approved(id); return v === true || v === 'approved'; };
const waitOf = (approved, id) => { const v = approved(id); return !v || v === 'waiting'; };
export const busyOf = (e, approved = () => false) => (e.ask ? okOf(approved, e.ask) : e.busy === true || e.busy === 1);
// The spans of a person's record that meet the days from…to (inclusive).
export const within = (rec, from, to = from) => spans(rec).filter(e => e.from <= to && (e.to || e.from) >= from);
// What a person's day is, as everyone sees it: 'busy' (all day), 'part' (busy part of it), 'free' (said to be free),
// 'asked' (time off waiting for approval) or '' (nothing said). Busy wins over free; all day over part of it.
export function dayOf(rec, d, approved = () => '') {
  let out = '';
  for (const e of within(rec, d)) {
    const busy = busyOf(e, approved);
    if (busy && !e.part) return 'busy';
    if (busy) out = 'part';
    else if (e.ask) { if (out !== 'part' && waitOf(approved, e.ask)) out = 'asked'; }
    else if (!out) out = 'free';
  }
  return out;
}
// The person a crew card is (by the address on it): their member id, or ''.
export function midOfCrew(team, c) {
  const email = c && typeof c.email === 'string' ? c.email.trim().toLowerCase() : ''; if (!email) return '';
  const m = team.members().find(p => p.state !== 'gone' && String(p.email || '').toLowerCase() === email);
  return m ? m.mid : '';
}
// A person's spans with the day `d` taken out of them: one that goes on before or after it is kept there, with its kind,
// note and approval (what is left of it first keeps its id, which its approval names; a second part gets its own).
export function without(list, d) {
  return list.flatMap(e => {
    const to = e.to || e.from; if (e.from > d || to < d) return [e];
    const a = e.from < d ? [{ ...e, to: addDays(d, -1) }] : [];
    return to > d ? [...a, { ...e, id: a.length ? newId() : e.id, from: addDays(d, 1), to }] : a;
  });
}
// Who wrote the record as it stands: the person themself, or an admin for them → { mid, self }.
export function writerOf(team, rec) {
  const x = team._, k = x.ridKey.get('avail:' + rec.id), row = k ? x.rows.get(k) : null;
  const l = x.local.get('avail:' + rec.id), did = l ? x.me.did : row && row.by;
  let mid = '';
  for (const m of Object.keys(x.state.members)) if (x.state.members[m].devices[did]) mid = m;
  if (!mid && typeof rec.by === 'string') mid = rec.by;
  return { mid, self: !mid || mid === rec.id };
}

/* -------------------------------------------- the sealed part: kinds and notes -------------------------------------------- */
const aad = (tid, mid, did) => 'vdex-org avail\n' + tid + '\n' + mid + '\n' + did;
// The devices that may read a person's kinds and notes: their own, and every admin's (as the team's log has them now).
export function readers(team, mid) {
  const st = team._.state, out = new Map();
  for (const [m, mm] of Object.entries(st.members)) {
    if (mm.state === 'gone' || !(m === mid || mm.role === 'admin')) continue;
    for (const [did, d] of Object.entries(mm.devices || {})) if (d && d.dh) out.set(did, d.dh);
  }
  return out;
}
// This device's box of a record, opened → { [span id]: { kind, note } }, or null (none for it, or it does not open).
const opened = new Map();
export async function privOf(team, rec) {
  const x = team._, ct = rec && isObj(rec.box) ? rec.box[x.me.did] : null; if (typeof ct !== 'string') return null;
  const key = rec.id + '|' + ct.slice(0, 40) + ct.length;
  if (opened.has(key)) return opened.get(key);
  let out = null;
  try { const got = JSON.parse(dec.decode(await openFor(x.me, ct, aad(x.tid, rec.id, x.me.did)))); if (isObj(got) && got.mid === rec.id && isObj(got.days)) out = got.days; } catch (e) { out = null; }
  if (opened.size > 500) opened.clear();
  opened.set(key, out); return out;
}
// The first day still kept.
export const oldest = () => addDays(today(), -AVAIL.keepDays);
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
// The record for a person's spans as given: [{ id, from, to, part, kind, note, ask }]. Spans that ended more than
// AVAIL.keepDays ago are left out; at most AVAIL.entries, the soonest first.
export async function recordFor(team, mid, list) {
  const x = team._, keep = oldest();
  const clean = list.filter(e => isObj(e) && DAY.test(e.from) && AVAIL.kinds.includes(e.kind)).map(e => ({ id: typeof e.id === 'string' && e.id ? e.id : newId(), from: e.from, to: DAY.test(e.to) && e.to >= e.from ? e.to : e.from, part: AVAIL.parts.includes(e.part) ? e.part : '', kind: e.kind, note: clip(e.note, AVAIL.note).trim(), ask: typeof e.ask === 'string' && e.ask ? e.ask : null }))
    .filter(e => e.to >= keep).sort((a, b) => a.from.localeCompare(b.from)).slice(0, AVAIL.entries);
  const days = clean.map(e => ({ id: e.id, from: e.from, to: e.to, part: e.part, busy: AVAIL.busy.includes(e.kind) && !e.ask, ...(e.ask ? { ask: e.ask } : {}) }));
  const plain = enc.encode(JSON.stringify({ mid, days: Object.fromEntries(clean.map(e => [e.id, { kind: e.kind, note: e.note }])) })), box = {};
  for (const [did, dh] of [...readers(team, mid)].slice(0, AVAIL.boxes)) box[did] = await sealFor({ toDh: dh, bytes: plain, aad: aad(x.tid, mid, did) });
  return { id: mid, days, box, by: x.mid(), updatedAt: Date.now() };
}
// A person's spans as this device can tell them: each with its kind and note where this device reads them (its own,
// or an admin's), otherwise only busy or free.
export async function spansOf(team, rec) {
  const priv = (await privOf(team, rec)) || {};
  return spans(rec).map(e => { const p = isObj(priv[e.id]) ? priv[e.id] : null; return { id: e.id, from: e.from, to: e.to || e.from, part: e.part || '', busy: e.busy === true || e.busy === 1, ask: e.ask || null, kind: p && AVAIL.kinds.includes(p.kind) ? p.kind : e.ask ? 'off' : e.busy ? 'unavailable' : 'available', note: p ? clip(p.note, AVAIL.note) : '', known: !!p }; });
}
// Saves a person's spans (their own device, or an admin's for them): one signed write of their record.
export async function save(team, mid, list) {
  const me = team.me;
  if (mid !== me.mid && me.role !== 'admin') throw new Error('Only an admin marks someone else’s days.');
  if (!team._.ring.team) throw new Error('Your admin marks your days for you: you are not in the team’s chat, which availability goes through.');
  if (!team.apprReady) throw new Error('Not every device in the team has the newest Vdex yet. Availability can be marked once they have.');
  const rec = await recordFor(team, mid, list);
  const store = await import('../store.js');
  store.update(d => { const l = Array.isArray(d.availability) ? d.availability : (d.availability = []); const i = l.findIndex(r => r && r.id === mid); if (i >= 0) l[i] = rec; else l.push(rec); });
  return rec;
}
// A record's boxes no longer match who may read it (B6: an admin made, or made a member again; a device added or taken
// out): the person's own device seals it again for the readers as they are now, and so does an admin's device for a
// record an admin wrote (its signed writer stays an admin's). The spans are as this device opens them; one it cannot
// open (no box for it) it leaves to another. Asked by the Availability card on each look. → how many it wrote.
export async function reseal(team) {
  const x = team._; if (!team.apprReady || !x.ring.team || !team.me) return 0;
  let n = 0;
  for (const rec of listOf(team)) {
    const mine = rec.id === team.me.mid;
    if (!mine && !(team.me.role === 'admin' && !writerOf(team, rec).self)) continue;
    const want = [...readers(team, rec.id).keys()].slice(0, AVAIL.boxes).sort().join(), have = Object.keys(isObj(rec.box) ? rec.box : {}).sort().join();
    if (want === have || !(await privOf(team, rec))) continue;
    await save(team, rec.id, await spansOf(team, rec)); n++;
  }
  return n;
}
// A freelancer's days written first by someone else (B4b review: another freelancer in the team's chat works out the
// record's key from the team's blind key and writes it before them; every device refuses it as `writer`, and the server
// held it as the squatter's, so the person could never mark their days). An admin's device writes such a record back,
// empty, for its person: an admin's write of a freelancer's days names them to the server (outbox `own`), which makes
// the record theirs. Asked by the Availability card on an admin's device. → how many it wrote.
export async function repair(team) {
  const x = team._; if (team.me.role !== 'admin' || !team.apprReady || !x.ring.team) return 0;
  const { blindOf } = await import('./keys.js'); let n = 0;
  for (const m of team.members()) {
    if (m.role !== 'freelancer' || m.state === 'gone') continue;
    const rid = 'avail:' + m.mid, k = x.ridKey.get(rid) || await blindOf(x.ring.team.blind, rid), row = x.rows.get(k);
    if (row && !row.ok && row.bad && row.bad.why === 'writer' && !x.local.has(rid)) { await save(team, m.mid, []); n++; }
  }
  return n;
}
