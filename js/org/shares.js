// Vdex for Organisations: bookings shared with a freelancer or a guest (B2, idea 4; docs/organisations-design.md §13.7).
// Such a member holds no key of the Bookings page, so what they may see of a booking comes to them one booking at a
// time: an admin's device takes the booking's own fields a call sheet carries and the names on it, seals them under a
// key of their own, seals that key to each of the member's devices, signs the whole and leaves it on the server
// (cloudflare/org/shares.mjs). Their device opens it only when an admin's device of its own verified log signed it.
// Money is never in it (the booking's core has none, §8.2), nor anyone's address or phone, nor any other booking.
//
// The booking's chat (B2, the owner's decision of 10 December): once every admin's and member's device of the team reads
// it (ROOM_READS), a share also carries `chat`: the booking's room, the room's own key for every epoch of the Bookings key
// (envelope.js roomKeyOf: it opens that room and nothing else), and the names of those who have written there (`who`,
// { mid: name }: whoever wrote in a chat is named in it). The share names the room to the server, which then lets them
// in (shares.mjs inRoom). A freelancer posts there, a guest reads. Messages written before are sealed again under the
// room's key by the admin's device (reseal), and when a share is taken away, or a freelancer or guest leaves, is removed,
// runs out, loses a device or changes role, the admin's device changes the Bookings key (rotate), so what is written next
// is sealed with keys they never held.
//
// Which bookings: for a freelancer, every booking their crew card is on (dir:<mid> `crew`, the admin's choice); for a
// freelancer or guest, the bookings the admin picked (dir:<mid> `shares`). The admin's device puts what is missing or
// changed and takes away what is no longer wanted after each pull (reconcile); it compares opaque tags the server keeps,
// so an interrupted run is simply run again. Loaded only by a team that has such a member.
import { LIMITS, ROOM_READS, BUDGET_READS, roomOfBooking } from './proto.js';
import { b64u, utf8, canon, sha256, sealFor, openFor, verify, blindOf } from './keys.js';
import { roleOf, memberOf } from './log.js';
import * as L from './log.js'; // (a page opened before Vdex 1.9.0 may fetch this file after an update: its log.js has no allRead)
import { roomKeyOf, resealMessage, EnvelopeError } from './envelope.js';
import * as unit from './unit.js';   // (a booking's shoot days, each with a room of its own: B5b)

const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const ROOM = /^b\.[A-Za-z0-9_-]{22}$/, KEY = /^[A-Za-z0-9_-]{43}$/, MID = /^m_[A-Za-z0-9_-]{16}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const subtle = () => globalThis.crypto.subtle;
const aad = (tid, mid, id) => canon({ t: tid, mid, id });
export const ROLES_SHARED = ['freelancer', 'guest'];
// The booking's own fields a freelancer or guest is shown. Not its crew, gear or venue ids (another page's), not its
// stakeholders' or hired people's contact details, not its checks or board.
// Never the booking's client link (clientId, clientLinkedAs) or its stakeholder rows: a freelancer or guest sees no client
// contact, and their device holds no client data, only the client's name as the booking has it (Contacts 1.8.0).
export const SHARE_FIELDS = ['id', 'title', 'client', 'type', 'status', 'date', 'endDate', 'start', 'end', 'editDays', 'address', 'breakMinutes', 'breakNote', 'notes', 'shots', 'deliverables', 'callSheet', 'frameio']; // (frameio: its Frame.io links, B6)

// What one booking becomes for them: its own fields, the crew on it by name and role with their call times, the venue's
// name and address, the gear by name, and the team's name.
export function shareOf(booking, { crew = () => null, venue = () => null, gear = () => null, team = '', mid = '', project = () => null } = {}) {
  const out = { kind: 'booking', team: String(team || '') };
  for (const f of SHARE_FIELDS) if (booking[f] !== undefined) out[f] = booking[f];
  out.crew = (Array.isArray(booking.crew) ? booking.crew : []).map(id => { const c = crew(id); return c ? { name: String(c.name || ''), role: String(c.role || ''), call: (booking.crewCall || {})[id] || '', status: (booking.crewStatus || {})[id] || '' } : null; }).filter(Boolean);
  const v = booking.venueId ? venue(booking.venueId) : null; if (v) out.venue = { name: String(v.name || ''), address: String(v.address || '') };
  out.gear = (Array.isArray(booking.gear) ? booking.gear : []).map(id => { const g = gear(id); return g ? String(g.name || '') : ''; }).filter(Boolean);
  // The booking's gear checked out to this member now (B3a: js/org/checkout.js), by name and the day it is due back: never a
  // value. Only where there is some, so a share is the same as before for everyone else (and an older Vdex ignores it).
  const held = !mid ? [] : (Array.isArray(booking.gear) ? booking.gear : []).map(gear).filter(g => g && g.out && typeof g.out === 'object' && g.out.to === mid).map(g => ({ name: String(g.name || ''), due: typeof g.out.due === 'string' ? g.out.due : '' }));
  if (held.length) out.held = held;
  // The project it is in (B4a, idea 5: js/org/projects.js): its id, name and colour, only where there is one. Never the
  // project's notes, links, money or other bookings: the freelancer's or guest's Projects card groups their own shares.
  const p = typeof booking.projectId === 'string' && booking.projectId ? project(booking.projectId) : null;
  if (p && typeof p.name === 'string' && p.name) out.project = { id: booking.projectId, name: p.name.slice(0, 80), colour: typeof p.colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.colour) ? p.colour : '' };
  return out;
}
// Who should be shared which bookings: { mid: [booking id…] }, for every freelancer and guest the log has in the team.
// At most `cap` each (the server holds no more for one member): the bookings the admin picked, then those on the crew
// card, the upcoming first (soonest first), then the past (latest first).
const todayOf = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export function wanted(state, dirOf, bookings, { cap = LIMITS.sharesPerMember, today = todayOf() } = {}) {
  const out = {}, byId = new Map(bookings.map(b => [b.id, b]));
  const last = b => String(b.endDate || b.date || ''), soon = (a, b) => {
    const ua = last(a) >= today, ub = last(b) >= today;
    return ua !== ub ? (ua ? -1 : 1) : ua ? String(a.date || '').localeCompare(String(b.date || '')) : String(b.date || '').localeCompare(String(a.date || ''));
  };
  for (const mid of Object.keys(state.members).sort()) {
    const m = state.members[mid]; if (m.state === 'gone' || !ROLES_SHARED.includes(m.role)) continue;
    const d = dirOf(mid) || {}, ids = new Set(Array.isArray(d.shares) ? d.shares.filter(i => typeof i === 'string' && byId.has(i)) : []);
    if (m.role === 'freelancer' && typeof d.crew === 'string' && d.crew) for (const b of bookings.filter(b => Array.isArray(b.crew) && b.crew.includes(d.crew)).sort(soon)) ids.add(b.id);
    out[mid] = [...ids].slice(0, cap).sort();
  }
  return out;
}

/* ------------------------------------------------- sealing ------------------------------------------------- */
// → { mid, id, tag, at, ct, sig }. `devices`: { did: dh } of the member's devices now; `blind`: the Bookings page's blind
// key, which makes `id` and `tag` say nothing to the server but change when the content or the devices do.
export async function tagOf({ mid, devices, content, blind, bid }) {
  return { id: await blindOf(blind, 'share:' + mid + ':' + bid), tag: await blindOf(blind, 'share-tag:' + mid + ':' + Object.keys(devices).sort().join(',') + ':' + canon(content)) };
}
export async function seal({ tid, me, mid, devices, content, blind, bid, at }) {
  const { id, tag } = await tagOf({ mid, devices, content, blind, bid }), text = canon(content), dids = Object.keys(devices).sort(), key = random(32), nonce = random(12);
  const k = await subtle().importKey('raw', key, 'AES-GCM', false, ['encrypt']), a = aad(tid, mid, id);
  const box = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8(a) }, k, utf8(text)));
  const keys = {}; for (const did of dids) keys[did] = await sealFor({ toDh: devices[did], bytes: key, aad: a + did });
  const ct = JSON.stringify({ v: 1, box: b64u.enc(nonce) + '.' + b64u.enc(box), keys }), h = b64u.enc(await sha256(utf8(ct)));
  return { mid, id, tag, at, ct, sig: await me.sign('share', { t: tid, mid, id, tag, at, h }) };
}
export async function unshare({ tid, me, mid, id, at }) { return { mid, id, at, sig: await me.sign('share', { t: tid, mid, id, tag: '', at, h: '' }) }; }
// Opens a share made for this device. → the content, or null for anything that is not one an admin's device of this
// team (by `state`, this device's own verified log) signed for this member and device.
export async function open({ tid, me, state, item }) {
  try {
    const mid = memberOf(state, me.did); if (!mid || !isObj(item) || typeof item.ct !== 'string') return null;
    if (roleOf(state, item.by) !== 'admin') return null;
    const sign = state.members[memberOf(state, item.by)].devices[item.by].sign;
    if (!(await verify(sign, 'share', { t: tid, mid, id: item.id, tag: item.tag, at: item.at, h: b64u.enc(await sha256(utf8(item.ct))) }, item.sig))) return null;
    const c = JSON.parse(item.ct), a = aad(tid, mid, item.id);
    if (!isObj(c) || c.v !== 1 || !isObj(c.keys) || typeof c.keys[me.did] !== 'string' || typeof c.box !== 'string') return null;
    const key = await openFor(me, c.keys[me.did], a + me.did), [n, b] = c.box.split('.');
    const k = await subtle().importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    const text = new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: b64u.dec(n), additionalData: utf8(a) }, k, b64u.dec(b)));
    const content = JSON.parse(text);
    return isObj(content) && content.kind === 'booking' && typeof content.id === 'string' ? content : null;
  } catch { return null; }
}
// A share's chat as a device keeps it: { room, keys: { epoch: Uint8Array }, who: { mid: name } }, or null when it has none
// or it is not one (a room key is 32 bytes; a name at most 200 characters).
export function chatOf(content) {
  const c = isObj(content) ? content.chat : null;
  if (!isObj(c) || !ROOM.test(String(c.room)) || !isObj(c.keys)) return null;
  const keys = {}; for (const [e, k] of Object.entries(c.keys)) if (/^[1-9]\d{0,9}$/.test(e) && KEY.test(String(k))) keys[e] = b64u.dec(k);
  const who = {}; if (isObj(c.who)) for (const [m, n] of Object.entries(c.who)) if (MID.test(m) && typeof n === 'string') who[m] = n.slice(0, 200);
  return Object.keys(keys).length ? { room: c.room, keys, who } : null;
}
// Is the team's every admin's and member's device on a Vdex that reads booking rooms' own keys? (Freelancers and guests
// write no record, so they cannot say: theirs is a Vdex that opens their shares, and a share's chat is new to it.)
export const roomsReady = x => (L.allRead ? L.allRead(x, ROOM_READS) : Object.values(x.state.members).every(m => m.state === 'gone' || m.role === 'freelancer' || m.role === 'guest' || Object.keys(m.devices).every(did => ((x.devs && x.devs.get(did)) || {}).reads >= ROOM_READS)));

/* ------------------------------------------------ on a device ------------------------------------------------ */
// `x`: the team's engine (space.js). bodyOf(rid): a record as this device holds it, or null.
const bodyOf = (x, rid) => { const l = x.local.get(rid); if (l) return l.body; const k = x.ridKey.get(rid), row = k ? x.rows.get(k) : null; return row && row.ok && row.body ? row.body : null; };
// Does this team have anyone to share with, or is this device such a member? (What space.js asks before loading this.)
export const needed = state => Object.values(state.members).some(m => m.state !== 'gone' && ROLES_SHARED.includes(m.role));

// The admin's device, after a pull: what each freelancer and guest should have is put, what they should not is taken
// away. → { put, del }. Safe to run again at any time: it changes only what differs from the server's tags.
export async function reconcile(x) {
  if (roleOf(x.state, x.me.did) !== 'admin' || !x.ring.bookings || x.gone) return { put: 0, del: 0 };
  const st = x.state, bookings = [];
  for (const [rid] of x.ridKey) if (rid.startsWith('booking:')) { const b = bodyOf(x, rid); if (b && !x.arch.has(b.id)) bookings.push(b); }
  const want = wanted(st, mid => bodyOf(x, 'dir:' + mid), bookings);
  // What the server holds, asked once and then kept up to date by this device's own puts.
    if (!x.shareHave) x.shareHave = new Map(((await x.req('shares', { query: { all: '1' }, quiet: true })).all || []).map(h => [h.mid + '|' + h.id, { tag: h.tag, by: h.by || '', room: h.room || '', ...(Array.isArray(h.days) ? { days: h.days } : {}) }]));
  const have = x.shareHave, blind = x.ring.bookings.blind;
  const team = (bodyOf(x, 'team:main') || {}).name || '', at = Date.now(), put = [], keep = new Set(), ready = roomsReady(x), chats = new Map();
  // Each room shared with anyone: its older messages sealed again under its key, and who wrote there (once each a run).
  // While a device says it does not read them (one on an older Vdex), or before a whole pull is in (log.js allRead), a
  // room already given keys keeps them in its shares, unchanged, and nothing is sealed again there (what is written
  // meanwhile with the Bookings key waits until every device reads room keys); none is given anew.
  const given = new Set([...have.values()].map(h => h.room).filter(Boolean));
  const chatFor = async bid => {
    const k = x.ridKey.get('booking:' + bid), room = k ? roomOfBooking(k) : ''; if (!room || !(ready || given.has(room))) return null;
    if (!chats.has(room)) chats.set(room, ready ? await roomWork(x, room) : ((await x.db.get('meta', 'rk:' + room)) || { who: [] }).who);
    const keys = {}; for (const [e, key] of Object.entries(x.ring.bookings.keys)) keys[e] = b64u.enc(await roomKeyOf(key, room));
    const who = {}; for (const mid of chats.get(room)) { const d = bodyOf(x, 'dir:' + mid); who[mid] = String((d && (d.name || String(d.email || '').split('@')[0])) || ''); }
    return { room, keys, who };
  };
  for (const mid of Object.keys(want)) {
    const m = st.members[mid], devices = Object.fromEntries(Object.entries(m.devices).map(([did, d]) => [did, d.dh]));
    if (!Object.keys(devices).length) continue; // an invitation: shared once a device is in
    for (const bid of want[mid]) {
      const b = bodyOf(x, 'booking:' + bid); if (!b) continue;
      const content = shareOf(b, { crew: id => bodyOf(x, 'crew:' + id), venue: id => bodyOf(x, 'venue:' + id), gear: id => bodyOf(x, 'gear:' + id), team, mid, project: id => bodyOf(x, 'project:' + id) });
      const chat = await chatFor(bid); if (chat) content.chat = chat;
      const days = await daysFor(x, b, mid); if (days) content.days = days;   // (the shoot days that are theirs, each with its room's keys: B5b)
      const { id, tag } = await tagOf({ mid, devices, content, blind, bid });
      keep.add(mid + '|' + id);
      // (a share signed by a device that is no admin's now, dropped as a lost phone is, opens on no device: put again)
      const h = have.get(mid + '|' + id);
      if (!h || h.tag !== tag || (h.by && roleOf(st, h.by) !== 'admin')) put.push({ ...(await seal({ tid: x.tid, me: x.me, mid, devices, content, blind, bid, at })), ...(chat ? { room: chat.room } : {}), ...(days || (h && h.days) ? { days: (days || []).map(d => d.room) } : {}) });
    }
  }
  const del = [];
  for (const k of have.keys()) { const [mid, id] = k.split('|'); if (!keep.has(k) && st.members[mid] && ROLES_SHARED.includes(st.members[mid].role) && st.members[mid].state !== 'gone') del.push(await unshare({ tid: x.tid, me: x.me, mid, id, at })); }
  // In requests of at most pushItems and pushBytes each: what is taken away first (so a member at the server's cap has
  // room for what replaces it), then each member's puts in requests of their own, so one member the server refuses
  // ('busy': more than it holds for one member) holds up no one else's.
  // A share taken away that carried a room's key: the Bookings key changes after it (noted first, so a run cut short
  // still does it), whether or not every device reads room keys now: their devices hold that room's key of this epoch.
  if (del.some(d => (have.get(d.mid + '|' + d.id) || {}).room) || lostDay(have, put, del)) { x.roomOwed = true; await x.db.put('meta', 'roomOwed', x.state.scopes.bookings.e); }   // (or a shoot day taken from them: B5b)
  const groups = [del.map(d => ['del', d])], held = [];
  for (const mid of Object.keys(want)) { const g = put.filter(p => p.mid === mid).map(p => ['put', p]); if (g.length) groups.push(g); }
  for (const all of groups) {
    for (let i = 0; i < all.length;) {
      const body = { put: [], del: [], reads: BUDGET_READS }; let bytes = 0; // (`reads`: what this build reads, which the approvals floor holds puts to, as pushes: §15.15)
      while (i < all.length && body.put.length + body.del.length < LIMITS.pushItems && (bytes === 0 || bytes + (all[i][1].ct || '').length <= LIMITS.pushBytes)) { bytes += (all[i][1].ct || '').length; body[all[i][0]].push(all[i][1]); i++; }
      try { await x.req('shares', { body, quiet: true }); } catch (e) {
        if (e && e.code === 'busy' && e.body && e.body.why === 'shares' && body.put.length && !body.del.length) { held.push(body.put[0].mid); break; } // (this member's rest waits for the next run)
        x.shareHave = null; throw e; // (asked again next time)
      }
      for (const p of body.put) have.set(p.mid + '|' + p.id, { tag: p.tag, by: x.me.did, room: p.room || (have.get(p.mid + '|' + p.id) || {}).room || '', ...(p.days ? { days: p.days } : {}) });
      for (const d of body.del) have.delete(d.mid + '|' + d.id);
    }
  }
  // (a key owed is changed once a room's key was ever given out, ready or not: `roomsGiven`, kept on this device)
  if (given.size && !(await x.db.get('meta', 'roomsGiven'))) await x.db.put('meta', 'roomsGiven', true);
  const rotated = ready || given.size || (await x.db.get('meta', 'roomsGiven')) ? await rotateOwed(x) : false;
  return { put: put.length, del: del.length, ...(held.length ? { held } : {}), ...(rotated ? { rotated } : {}) };
}
// A booking's shoot days for a freelancer or guest (B5b, idea 12: js/org/unit.js): for a guest, or a freelancer the admin
// gave the booking (dir:<mid> `shares`), every day; for a freelancer it is shared with by their crew card, the days that
// name them (a day that names nobody has the booking's whole crew). Each: its id, date, place, whether it was deleted,
// its room and the room's key for every epoch of the Bookings key (it opens that day's room and nothing else). null for
// a booking with no shoot days; [] when none of them is theirs (said, so their device lets go of the days it had: a
// share with no `days` at all is one an older Vdex put, and their device keeps the days it had, as the server does).
async function daysFor(x, b, mid) {
  if (!unit.hasDays(b) || !x.ring.bookings) return null;
  const k = x.ridKey.get('booking:' + b.id), room = k ? roomOfBooking(k) : ''; if (!room) return null;
  const m = x.state.members[mid], d = bodyOf(x, 'dir:' + mid) || {}, all = m.role === 'guest' || (Array.isArray(d.shares) && d.shares.includes(b.id));
  const out = [];
  for (const day of unit.days(b)) {
    if (!all && !(typeof d.crew === 'string' && d.crew && unit.crewOf(b, day).includes(d.crew))) continue;
    const r = unit.roomOf(room, day), keys = {};
    for (const [e, key] of Object.entries(x.ring.bookings.keys)) keys[e] = b64u.enc(await roomKeyOf(key, r));
    out.push({ id: day.id, date: day.date, n: day.n, ...(day.gone ? { gone: true } : {}), room: r, keys });
  }
  return out;
}
// Was a shoot day's room taken from someone who had it (a put that leaves it out, or the share taken away)? Then the
// Bookings key owes a change, as for a booking's room.
function lostDay(have, put, del) {
  for (const p of put) { const h = have.get(p.mid + '|' + p.id); if (h && Array.isArray(h.days) && h.days.some(r => !(p.days || []).includes(r))) return true; }
  return del.some(d => { const h = have.get(d.mid + '|' + d.id); return !!(h && Array.isArray(h.days) && h.days.length); });
}
// A share's shoot days as a device keeps them: [{ id, date, n, gone, room, keys: { epoch: Uint8Array } }] (B5b).
const DAYROOM = /^b\.[A-Za-z0-9_-]{22}\.d[1-9][0-9]{0,2}$/;
export function daysOf(content) {
  const list = isObj(content) && Array.isArray(content.days) ? content.days : [], out = [];
  for (const d of list.slice(0, 60)) {
    if (!isObj(d) || !DAYROOM.test(String(d.room)) || !isObj(d.keys) || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.date))) continue;
    const keys = {}; for (const [e, k] of Object.entries(d.keys)) if (/^[1-9]\d{0,9}$/.test(e) && KEY.test(String(k))) keys[e] = b64u.dec(k);
    if (Object.keys(keys).length) out.push({ id: String(d.room).split('.')[2], date: d.date, n: Number.isSafeInteger(d.n) ? d.n : 0, gone: d.gone === true, room: d.room, keys });
  }
  return out;
}
// A room shared with someone, on the admin's device: every message there not yet sealed with the room's own key, sealed
// again under it (and sent, 50 at a time), and who has written there. `meta` rk:<room> keeps the room's last number and
// change counter as this device last looked (`upto`, `v`), who wrote, the messages that will never open (`bad`, by id
// and version) and whether something is left for later (`again`). The server lists only the messages not sealed so,
// whatever their number (an edit keeps its own: one sealed with the Bookings key after the first look, by a device that
// had not yet seen the last device record, is found too), and names who wrote after `upto`. A message that does not
// open yet (`ahead`, `hole`, `epoch`, `differs`: this device's log or keys are behind), one the server skipped (its
// writer changed it meanwhile) and a run cut short leave `again`, so the next run looks once more; nothing is asked
// while nothing changed there, nor for a chat with no message yet (no pull lists it). → the members who have written there.
const LATER = ['ahead', 'hole', 'epoch', 'differs'];
async function roomWork(x, room) {
  const had = (await x.db.get('meta', 'rk:' + room)) || { upto: 0, who: [] }, who = new Set(had.who), bad = { ...(had.bad || {}) };
  const c = x.chats && x.chats.get(room); if (!c) return [...who].sort();
  const v = Number.isSafeInteger(c.v) ? c.v : null;
  if (Math.max(c.seq, c.hi) <= had.upto && !had.again && (v === null || v === had.v)) return [...who].sort();
  const ctx = { tid: x.tid, ring: x.ring, stateAt: n => x.sync.stateAt(n), floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0 };
  let before = 0, upto = had.upto, at = had.v, again = false;
  for (let i = 0; ; i++) {
    if (i === 200) { again = true; break; }   // (a room of more than 10,000 such messages: the rest on the next run)
    let r; try { r = await x.req('room', { params: { room }, query: { unkeyed: '1', ...(before ? { before } : { after: upto }), limit: LIMITS.roomPage }, quiet: true }); } catch (e) { if (e && e.code === 'not-found') { at = v; break; } throw e; }
    if (!before) { at = r.v; if (Number.isSafeInteger(r.seq)) upto = Math.max(upto, r.seq); for (const m of Array.isArray(r.who) ? r.who : []) if (typeof m === 'string') who.add(m); }   // (the counter as it was before anything here was read)
    const msgs = Array.isArray(r.msgs) ? r.msgs : [], items = [];
    for (const m of msgs) {
      if (m.f & 2 || bad[m.id] === m.ver) continue;
      try { const s2 = await resealMessage({ room, ...m }, ctx); items.push({ id: s2.id, ver: s2.ver, e: s2.e, f: s2.f, ct: s2.ct }); } catch (e) {
        if (!(e instanceof EnvelopeError)) throw e;
        if (LATER.includes(e.code)) again = true; else bad[m.id] = m.ver;   // (one that will never open stays as it is, and is not tried again)
      }
    }
    for (let j = 0; j < items.length; j += LIMITS.pushItems) { const part = items.slice(j, j + LIMITS.pushItems), q = await x.req('reseal', { body: { room, items: part }, quiet: true }); if (!q || q.taken !== part.length) again = true; }
    if (!r.more || !msgs.length) break;
    before = msgs[msgs.length - 1].seq;
  }
  for (const id of Object.keys(bad)) if (Object.keys(bad).length > 200) delete bad[id];   // (kept small: the oldest are forgotten first)
  await x.db.put('meta', 'rk:' + room, { upto, v: at, who: [...who].sort(), ...(Object.keys(bad).length ? { bad } : {}), ...(again ? { again: true } : {}) });
  return [...who].sort();
}
// Does the Bookings key owe a change (B2)? A share was taken away (noted before it was sent), or since the key last changed
// a freelancer or guest left, was removed, ran out, lost a device or had something taken away by a change of their role
// (takesAway: a later end or more pages take nothing): their devices may hold a room's key of this epoch. The admin's
// device then changes it (the log lets an admin change a key at any time).
async function owed(x) {
  const e = x.state.scopes.bookings.e;
  if (x.roomOwed || Number(await x.db.get('meta', 'roomOwed')) === e) return true;
  if (x.owedAt && x.owedAt.n === x.head.n) return x.owedAt.v;   // (worked out again only when the log moved)
  const v = await owedByLog(x); x.owedAt = { n: x.head.n, v }; return v;
}
// Does a change of role take anything away from a freelancer or guest (the role itself, the team's chat, a page, time)?
// A later end (Extend 45 days) or more pages owes nothing.
const takesAway = (m, b) => (b.role || 'member') !== m.role || (!!m.chat && !b.chat) || (m.pages || []).some(p => !(b.pages || []).includes(p)) || (!!m.until && !(b.until >= m.until));
async function owedByLog(x) {
  const all = (await x.db.all('log')).map(r => r.value.e).sort((a, b) => a.n - b.n);
  let from = 0; for (const en of all) if (en.op === 'rotate' && en.body.s === 'bookings') from = en.n;
  for (const en of all) {
    if (en.n <= from || !['remove', 'leave', 'lapse', 'drop', 'pages'].includes(en.op)) continue;
    const before = await x.sync.stateAt(en.n - 1), mid = en.op === 'leave' ? memberOf(before, en.by) : en.op === 'drop' ? memberOf(before, en.body.did) : en.body.mid, m = mid && before.members[mid];
    if (!m || (m.role !== 'freelancer' && m.role !== 'guest')) continue;
    if (en.op === 'pages' && (en.body.role === 'freelancer' || en.body.role === 'guest') && !Object.keys(m.devices).length) continue;
    if (en.op === 'pages' && !takesAway(m, en.body)) continue;
    if (Object.keys(m.devices).length || en.op === 'pages') return true;
  }
  return false;
}
async function rotateOwed(x) {
  if (!(await owed(x))) return false;
  const e = x.state.scopes.bookings.e;
  try { await x.out.rekey('bookings', e); } catch (err) { if (!err || !err.code) throw err; return false; }   // (refused or not reached: tried again on the next run)
  if (x.state.scopes.bookings.e === e) return false;
  x.roomOwed = false; x.owedAt = null; await x.db.del('meta', 'roomOwed');
  return true;
}
// A freelancer's or guest's device, after a pull: what is shared with it, opened. Kept in memory (x.shared), from the
// start of the list again on each start of the app.
export async function pull(x) {
  const mid = memberOf(x.state, x.me.did); if (!mid || !ROLES_SHARED.includes(x.state.members[mid].role)) return false;
  if (!x.shared) { x.shared = new Map(); x.sharedC = 0; }
  let moved = false;
  for (let i = 0; i < 50; i++) {
    const r = await x.req('shares', { query: { since: String(x.sharedC) }, quiet: true });
    for (const it of r.shares || []) {
      if (it.gone) { moved = x.shared.delete(it.id) || moved; continue; }
      const had = x.shared.get(it.id); if (had && had.at >= it.at) continue;
      const content = await open({ tid: x.tid, me: x.me, state: x.state, item: it });
      // (a share put by an admin's device on an older Vdex says nothing of days: the days this device had stay, as the
      // server keeps their rows, B5b; a newer Vdex always says, [] for none)
      if (content && !Object.prototype.hasOwnProperty.call(content, 'days') && had && had.content && Array.isArray(had.content.days)) content.days = had.content.days;
      // (nor of Frame.io links, B6: the ones held stay. A newer Vdex says a list once the booking has had one, [] when it
      // was emptied, so a share that says nothing is of a booking that never had links, or an older Vdex's)
      if (content && !Object.prototype.hasOwnProperty.call(content, 'frameio') && had && had.content && Array.isArray(had.content.frameio)) content.frameio = had.content.frameio;
      if (content) { x.shared.set(it.id, { at: it.at, content }); moved = true; }
    }
    x.sharedC = r.c;
    if (!r.more) break;
  }
  if (moved || (x.roomKeys && x.roomKeys.size)) await keysIn(x);
  return moved;
}
// The rooms and keys of what is shared, kept in memory (x.roomKeys: room → { keys, who, id }); a room whose keys are new
// opens what waited sealed for them (sync.js retrySealed), and one no longer shared leaves this device's cache.
async function keysIn(x) {
  const was = x.roomKeys || new Map(), now = new Map(), fresh = [];
  for (const { content } of x.shared.values()) {
    const c = chatOf(content);
    if (c) { now.set(c.room, { keys: c.keys, who: c.who, id: content.id }); const w = was.get(c.room); if (!w || Object.keys(c.keys).some(e => !w.keys[e])) fresh.push(c.room); }
    for (const d of daysOf(content)) { now.set(d.room, { keys: d.keys, who: c ? c.who : {}, id: content.id, day: d.id }); const w = was.get(d.room); if (!w || Object.keys(d.keys).some(e => !w.keys[e])) fresh.push(d.room); }   // (its shoot days' rooms: B5b)
  }
  x.roomKeys = now;
  for (const room of was.keys()) if (!now.has(room) && x.sync && x.sync.drop) await x.sync.drop(room);
  if (x.sync && x.sync.retry && now.size) await x.sync.retry(fresh);
}
export const list = x => [...(x.shared || new Map()).values()].map(s => s.content).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title)));
