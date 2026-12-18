// Vdex for Organisations: client share links on the maker's device (B5a, idea 18; docs/organisations-design.md §15.18).
// A read-only page for someone outside the team (a client, an agency, a venue), of one booking, showing only what the
// maker ticked. This device builds the snapshot (snapshotOf: a booking's own fields, never anyone's pay rate, never a
// hire's or crew member's rate, never the booking's budget; Money's quote and invoice only when ticked by someone who
// holds Money; crew phone numbers and emails only when ticked), seals it under a fresh key that goes only into the link's
// #fragment (js/org/clink-crypto.js), and leaves the sealed text on the team's server (cloudflare/org/clinks.mjs). Chosen
// photos and files from the booking's chat are opened here and sealed again, each under a key of its own listed inside
// the snapshot. What this device must remember of a link (its key, what it shows, its files' keys) is kept on the server
// too, sealed to the maker's own devices (`mk`), so any of their devices can show the link again, change it and keep it up
// to date. Loaded only when used: the booking's Client links, the Team page's card, and the watcher of links kept up to
// date (started by the shell on a device that made one).
import { CLINK, roomOfBooking } from './proto.js';
import { sealFor, openFor, b64u as kb64u, utf8 } from './keys.js';
import { memberOf } from './log.js';
import { ApiError } from './api.js';
import { random, b64u, derive, proofHash, sealSnapshot, sealFile, fragmentOf } from './clink-crypto.js';

const str = (v, max = 5000) => (v == null ? '' : String(v)).slice(0, max);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const DAY = 86400e3;
// What a maker may tick, in the order the sheet shows them, and whether each starts ticked. Money is offered only to
// someone who holds Money; crew contacts only with the crew.
export const PART_WORDS = {
  schedule: ['Dates, call times and the schedule', true], location: ['Location: the venue and address', true],
  crew: ['Who is on: names, roles and call times', false], contacts: ['…with their phone numbers and email addresses', false],
  callsheet: ['Call sheet details: weather, dress, instructions, emergency', false], deliverables: ['Deliverables and their status', true],
  notes: ['The booking’s notes', false], files: ['Photos and files you choose from its chat', false], money: ['Quote and invoice (amounts)', false],
};
export const defaultParts = () => CLINK.parts.filter(p => PART_WORDS[p][1]);
const docOf = d => {
  if (!isObj(d)) return null;
  const lines = (Array.isArray(d.lines) ? d.lines : []).slice(0, 500).map(l => ({ desc: str(l.desc, 2000), qty: num(l.qty), price: num(l.price), unit: str(l.unit, 40) }));
  const sub = lines.reduce((a, l) => a + (l.qty == null ? 1 : l.qty) * (l.price || 0), 0), rate = num(d.taxRate) || 0, tax = sub * rate / 100;
  const paid = (Array.isArray(d.payments) ? d.payments : []).reduce((a, p) => a + (num(p.amount) || 0), 0);
  return { number: str(d.number, 80), date: str(d.date, 10), due: str(d.due || d.until, 10), status: str(d.status, 40), lines, taxRate: rate, taxLabel: str(d.taxLabel, 40) || 'Tax', sub: round(sub), tax: round(tax), total: round(sub + tax), ...(paid ? { paid: round(paid) } : {}), notes: str(d.notes, 4000) };
};
const num = v => { const n = typeof v === 'number' ? v : v === '' || v == null ? null : Number(String(v).replace(/[^0-9.-]/g, '')); return n == null || !Number.isFinite(n) ? null : n; };
const round = n => Math.round(n * 100) / 100;

// The snapshot: what the client page shows. `parts`: the ticked names (CLINK.parts); `money`: whether this device may put
// Money in (it holds Money); crew(id), venue(id): this device's records; `files`: the chosen files' entries, as sealed.
// Never: a hire or a crew member's rate, the booking's budget, gear values, another booking, anyone's emergency contact.
export function snapshotOf(b, { parts = [], money = false, crew = () => null, venue = () => null, team = '', currency = '', files = [], made = Date.now() } = {}) {
  const has = p => parts.includes(p) && (p !== 'money' || money) && (p !== 'contacts' || parts.includes('crew'));
  const out = { v: 1, kind: 'client', team: str(team, 200), made, title: str(b.title, 300), client: str(b.client, 300), type: str(b.type, 80), status: str(b.status, 40), date: str(b.date, 10), endDate: str(b.endDate, 10) };
  const cs = isObj(b.callSheet) ? b.callSheet : {};
  if (has('schedule')) {
    out.start = str(b.start, 8); out.end = str(b.end, 8);
    out.schedule = { general: str(cs.generalCall || b.start, 8), lunch: str(cs.lunch, 40), wrap: str(cs.wrap || b.end, 8), rows: (Array.isArray(cs.schedule) ? cs.schedule : []).filter(r => isObj(r) && (r.time || r.item)).slice(0, 300).map(r => ({ date: str(r.date, 10), time: str(r.time, 8), item: str(r.item, 1000) })) };
  }
  if (has('location')) { const v = b.venueId ? venue(b.venueId) : null; out.location = { venue: str(v && v.name, 200), address: str(b.address || (v && v.address), 1000) }; }
  if (has('crew')) out.crew = (Array.isArray(b.crew) ? b.crew : []).slice(0, 200).map(id => { const c = crew(id); if (!c) return null; const p = { name: str(c.name, 200), role: str(c.role, 120), call: str((b.crewCall || {})[id], 8) }; if (has('contacts')) { p.phone = str(c.phone, 60); p.email = str(c.email, 200); } return p; }).filter(Boolean);
  if (has('callsheet')) out.callsheet = { weather: str(cs.weather, 1000), dress: str(cs.dress, 1000), notes: str(cs.notes, 8000), emergency: str(cs.emergency, 1000) };
  if (has('deliverables')) out.deliverables = (Array.isArray(b.deliverables) ? b.deliverables : []).slice(0, 200).map(x => ({ name: str(x && x.name, 300), duration: str(x && x.duration, 40), due: str(x && x.due, 10), status: str(x && x.status, 40) }));
  if (has('notes')) out.notes = str(b.notes, 8000);
  if (has('money')) { const m = { currency: str(currency, 20) }; const q = docOf(b.quote), i = docOf(b.invoice); if (q) m.quote = q; if (i) m.invoice = i; out.money = m; }
  if (has('files')) out.files = files.map(f => ({ i: f.i, name: str(f.name, 200), type: str(f.type, 100), size: f.size, key: f.key, n: f.n }));
  return out;
}
// What changed between two snapshots, leaving out when each was made.
export const sameContent = (a, b) => JSON.stringify({ ...a, made: 0 }) === JSON.stringify({ ...b, made: 0 });

/* ------------------------------------------------ the maker's note ------------------------------------------------ */
const metaAad = (tid, cid, mid) => 'vdex-org clink meta v1|' + tid + '|' + cid + '|' + mid;
async function sealMeta(T, cid, meta) {
  const x = T._, mid = memberOf(x.state, x.me.did), devs = x.state.members[mid].devices, key = random(32), n = random(12);
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: n, additionalData: utf8(metaAad(T.tid, cid, mid)) }, k, utf8(JSON.stringify(meta))));
  const keys = {}; for (const did of Object.keys(devs).sort()) keys[did] = await sealFor({ toDh: devs[did].dh, bytes: key, aad: metaAad(T.tid, cid, mid) + '|' + did });
  return JSON.stringify({ v: 1, n: b64u.enc(n), box: b64u.enc(box), keys });
}
// → the maker's note of a link, on one of their devices, or null.
export async function openMeta(T, link) {
  try {
    const x = T._, mid = memberOf(x.state, x.me.did); if (!link || link.mid !== mid || typeof link.mk !== 'string') return null;
    const c = JSON.parse(link.mk); if (!isObj(c) || !isObj(c.keys) || typeof c.keys[x.me.did] !== 'string') return null;
    const key = await openFor(x.me, c.keys[x.me.did], metaAad(T.tid, link.cid, mid) + '|' + x.me.did);
    const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    const m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: kb64u.dec(c.n), additionalData: utf8(metaAad(T.tid, link.cid, mid)) }, k, kb64u.dec(c.box))));
    if (!isObj(m) || m.cid !== link.cid) return null;
    if (m.keep) keepOn(T);   // (a device of the maker's that never made it keeps it up to date too)
    return m;
  } catch { return null; }
}

/* ---------------------------------------------------- the links ---------------------------------------------------- */
const roomFor = (T, b) => { const k = T._.ridKey.get('booking:' + b.id); return k ? roomOfBooking(k) : ''; };
export const addressOf = (base, meta, tid) => base + 'client.html' + fragmentOf({ tid, cid: meta.cid, key: meta.key, pass: !!meta.pass });
export const mayMake = T => !!T && (T.me.role === 'admin' || T.me.role === 'member') && T.can('bookings');
export async function list(T) { return T._.req('clinks', { quiet: true }); }
// The booking's records as this device holds them, for the snapshot.
const resolvers = db => ({ crew: id => (db.crew || []).find(c => c && c.id === id) || null, venue: id => (db.venues || []).find(v => v && v.id === id) || null });
function contentOf(T, db, b, meta) {
  return snapshotOf(b, { parts: meta.parts, money: T.can('money'), ...resolvers(db), team: T.name || '', currency: (db.profile || {}).currency || '', files: meta.files || [] });
}
// Seals a chosen chat file for the link. `blob`: its bytes as the person gets them back.
async function sealOne(T, cid, i, f, blob) {
  if (blob.size > CLINK.fileBytes) throw Object.assign(new Error(`“${f.name}” is larger than ${Math.round(CLINK.fileBytes / 1048576)} MB, so it cannot go in a client link.`), { said: true });
  const s = await sealFile({ tid: T.tid, cid, i, bytes: new Uint8Array(await blob.arrayBuffer()) });
  return { entry: { fid: f.fid, i, name: str(f.name, 200), type: str(blob.type || f.type, 100), size: blob.size, key: s.key, n: s.n, sealed: s.box.length }, box: s.box };
}
// A link's limits, said on the device before anything is fetched or sent (the server refuses the same, unsaid): the
// files' sizes in all (CLINK.linkBytes) and the sealed snapshot's length (CLINK.snapBytes).
const MB = n => Math.round(n / 1048576);
const sizeOf = f => (f && (f.z ? f.raw : f.size)) || 0;
const tooBig = () => Object.assign(new Error(`Together the files are larger than ${MB(CLINK.linkBytes)} MB, the most one client link can hold: choose fewer.`), { said: true });
function filesFit(list, sealed) {
  if (list.reduce((a, f) => a + sizeOf(f), 0) > CLINK.linkBytes) throw tooBig();
  if (sealed && sealed.reduce((a, n) => a + n, 0) > CLINK.linkBytes + 64 * sealed.length) throw tooBig();
}
function snapFits(ct) {
  if (ct.length > CLINK.snapBytes) throw Object.assign(new Error(`What it would show is too long for a client link (at most ${Math.round(CLINK.snapBytes / 1024)} KB sealed): untick the schedule, notes or call sheet, or shorten them.`), { said: true });
  return ct;
}
// make(T, b, { parts, days, passcode, keep, files: [chat file], fetch(file) → Blob }) → { address, link, meta }.
export async function make(T, db, b, { parts, days = CLINK.days, passcode = '', keep = false, files = [], fetch, onProgress } = {}) {
  if (!mayMake(T)) throw new ApiError('forbidden', { status: 403 });
  if (parts.includes('money') && !T.can('money')) throw new ApiError('forbidden', { status: 403 });
  if (passcode && passcode.length < CLINK.passMin) throw Object.assign(new Error(`A passcode needs at least ${CLINK.passMin} characters.`), { said: true });
  const room = roomFor(T, b); if (!room) throw Object.assign(new Error('This booking has not reached the team’s server yet: try again once it has synced.'), { said: true });
  const cid = b64u.enc(random(16)), key = b64u.enc(random(32)), d = await derive({ tid: T.tid, cid, key, passcode, rounds: CLINK.pbkdf });
  const sealed = [], boxes = [];
  const chosen = parts.includes('files') ? files.slice(0, CLINK.files) : [];
  filesFit(chosen);
  for (let i = 0; i < chosen.length; i++) { if (onProgress) onProgress({ i, n: chosen.length }); const s = await sealOne(T, cid, i, chosen[i], await fetch(chosen[i])); sealed.push(s.entry); boxes.push(s.box); }
  filesFit([], sealed.map(e => e.sealed));
  const ps = chosen.length ? parts : parts.filter(p => p !== 'files');
  const meta = { v: 1, cid, key, enc: b64u.enc(d.enc), pass: !!passcode, bid: b.id, parts: ps, keep: !!keep, files: sealed };
  const content = contentOf(T, db, b, meta);
  const exp = Date.now() + Math.min(Math.max(1, days), CLINK.maxDays) * DAY;
  const r = await T._.req('clinks', { body: { do: 'make', cid, ph: await proofHash(d.proof), ...(passcode ? { kh: await proofHash(d.holder) } : {}), pass: !!passcode, money: ps.includes('money'), parts: ps, room, exp, ct: snapFits(await sealSnapshot({ enc: d.enc, tid: T.tid, cid, content })), mk: await sealMeta(T, cid, { ...meta, h: JSON.stringify({ ...content, made: 0 }).length + ':' + await hashText(JSON.stringify({ ...content, made: 0 })) }), fsizes: sealed.map(s => s.sealed) } });
  for (let i = 0; i < boxes.length; i++) await T._.req('clinkFile', { params: { cid, i }, bytes: boxes[i], method: 'PUT' });
  if (keep) keepOn(T);
  return { link: r.link, meta };
}
const hashText = async text => b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text)))).slice(0, 22);
// put(T, db, link, meta, { parts, days, keep, files, fetch }) → the link written again with the same address: a new
// snapshot of the booking as it is now. Files already in the link stay as they are; new ones are sealed and sent.
export async function put(T, db, link, meta, o = {}) {
  const b = (db.bookings || []).find(x => x && x.id === meta.bid); if (!b) throw Object.assign(new Error('That booking is not on this device any more: revoke the link instead.'), { said: true });
  const parts = o.parts || meta.parts;
  if (parts.includes('money') && !T.can('money')) throw new ApiError('forbidden', { status: 403 });
  let files = meta.files || []; const boxes = [];
  if (o.files) {   // (a new choice of files: those already sealed keep their place and key; new ones are added)
    const next = [];
    filesFit(o.files.slice(0, CLINK.files).map(f => { const had = files.find(e => e.fid === f.fid); return had ? { size: had.size } : f; }));
    for (const f of o.files.slice(0, CLINK.files)) {
      const had = files.find(e => e.fid === f.fid);
      if (had && had.i === next.length) { next.push(had); continue; }
      const s = await sealOne(T, meta.cid, next.length, f, await o.fetch(f)); next.push(s.entry); boxes.push([next.length - 1, s.box]);
    }
    files = next; filesFit([], files.map(e => e.sealed));
  }
  const ps = files.length ? parts : parts.filter(p => p !== 'files'), use = ps.includes('files') ? files : [];
  const m2 = { ...meta, parts: ps, keep: o.keep === undefined ? meta.keep : !!o.keep, files: use };
  const content = contentOf(T, db, b, m2), enc = b64u.dec(meta.enc);
  const exp = o.days ? Date.now() + Math.min(Math.max(1, o.days), CLINK.maxDays) * DAY : link.exp;
  const h = JSON.stringify({ ...content, made: 0 }).length + ':' + await hashText(JSON.stringify({ ...content, made: 0 }));
  const r = await T._.req('clinks', { body: { do: 'put', cid: meta.cid, money: ps.includes('money'), parts: ps, room: link.room || '', exp, ct: snapFits(await sealSnapshot({ enc, tid: T.tid, cid: meta.cid, content })), mk: await sealMeta(T, meta.cid, { ...m2, h }), fsizes: use.map(f => f.sealed) } });
  for (const [i, box] of boxes) await T._.req('clinkFile', { params: { cid: meta.cid, i }, bytes: box, method: 'PUT' });
  if (m2.keep) keepOn(T);
  return { link: r.link, meta: { ...m2, h } };
}
export async function revoke(T, cid) { return T._.req('clinks', { body: { do: 'revoke', cid } }); }
// Is this booking's link out of date? (Its snapshot made now would differ from the one sent.)
export async function stale(T, db, meta) {
  const b = (db.bookings || []).find(x => x && x.id === meta.bid); if (!b) return false;
  const c = contentOf(T, db, b, meta), text = JSON.stringify({ ...c, made: 0 });
  return meta.h !== text.length + ':' + await hashText(text);
}

/* ----------------------------------------- kept up to date (the watcher) ----------------------------------------- */
// This device remembers only that its member has links kept up to date in this team (so the shell loads this module);
// which and how is in the links' own notes, on the server, sealed to their devices.
const KEPT = tid => 'vdex-org-clinks:' + tid;
export function kept(tid, on) {
  try { if (on === undefined) return localStorage.getItem(KEPT(tid)) === '1'; if (on) localStorage.setItem(KEPT(tid), '1'); else localStorage.removeItem(KEPT(tid)); } catch { /* private window */ }
  return !!on;
}
// This member keeps a link up to date: remembered here, and the shell's watcher started now if it is not yet running
// (the shell's own hook, so it stops with the team; no shell, as in a test: only remembered).
function keepOn(T) { kept(T.tid, true); try { if (T._ && typeof T._.clinkKeep === 'function') T._.clinkKeep(); } catch { /* none */ } }
// watch(T, db()) → stop(). After a change or a sync, at most every CLINK.keepEvery: each of this member's links that keeps
// up to date is written again where its booking changed. Never from a device that may no longer make links.
export function watch(T, dbOf) {
  let timer = null, dead = false, last = 0;
  const run = async () => {
    timer = null; if (dead || !mayMake(T) || (T._ && (T._.gone || T._.shut || T._.locked))) return; last = Date.now();   // (closed by the device lock rule, or Vdex locked: nothing goes; the next change or sync after it opens tries again)
    try {
      const r = await list(T), mine = (r.links || []).filter(l => l.mk);
      let any = false;
      for (const l of mine) {
        const m = await openMeta(T, l); if (!m || !m.keep) continue; any = true;
        if (m.parts.includes('money') && !T.can('money')) continue;
        if (await stale(T, dbOf(), m)) await put(T, dbOf(), l, m).catch(e => { if (!(e instanceof ApiError)) console.warn('org:', e); });
      }
      if (!any) kept(T.tid, false);
    } catch (e) { if (!(e instanceof ApiError)) console.warn('org:', e); }
  };
  const soon = () => { if (dead || timer || !kept(T.tid)) return; timer = setTimeout(run, Math.max(5e3, last + CLINK.keepEvery - Date.now())); };
  const offs = [T.on('change', soon), T.on('sync', soon)];
  soon();
  return () => { dead = true; clearTimeout(timer); offs.forEach(f => f()); };
}
