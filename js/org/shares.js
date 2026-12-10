// Vdex for Organisations: bookings shared with a freelancer or a guest (B2, idea 4; docs/organisations-design.md §13.7).
// Such a member holds no key of the Bookings page, so what they may see of a booking comes to them one booking at a
// time: an admin's device takes the booking's own fields a call sheet carries and the names on it, seals them under a
// key of their own, seals that key to each of the member's devices, signs the whole and leaves it on the server
// (cloudflare/org/shares.mjs). Their device opens it only when an admin's device of its own verified log signed it.
// Money is never in it (the booking's core has none, §8.2), nor anyone's address or phone, nor any other booking.
//
// Which bookings: for a freelancer, every booking their crew card is on (dir:<mid> `crew`, the admin's choice); for a
// freelancer or guest, the bookings the admin picked (dir:<mid> `shares`). The admin's device puts what is missing or
// changed and takes away what is no longer wanted after each pull (reconcile); it compares opaque tags the server keeps,
// so an interrupted run is simply run again. Loaded only by a team that has such a member.
import { LIMITS } from './proto.js';
import { b64u, utf8, canon, sha256, sealFor, openFor, verify, blindOf } from './keys.js';
import { roleOf, memberOf } from './log.js';

const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const subtle = () => globalThis.crypto.subtle;
const aad = (tid, mid, id) => canon({ t: tid, mid, id });
export const ROLES_SHARED = ['freelancer', 'guest'];
// The booking's own fields a freelancer or guest is shown. Not its crew, gear or venue ids (another page's), not its
// stakeholders' or hired people's contact details, not its checks or board.
export const SHARE_FIELDS = ['id', 'title', 'client', 'type', 'status', 'date', 'endDate', 'start', 'end', 'editDays', 'address', 'breakMinutes', 'breakNote', 'notes', 'shots', 'deliverables', 'callSheet'];

// What one booking becomes for them: its own fields, the crew on it by name and role with their call times, the venue's
// name and address, the gear by name, and the team's name.
export function shareOf(booking, { crew = () => null, venue = () => null, gear = () => null, team = '' } = {}) {
  const out = { kind: 'booking', team: String(team || '') };
  for (const f of SHARE_FIELDS) if (booking[f] !== undefined) out[f] = booking[f];
  out.crew = (Array.isArray(booking.crew) ? booking.crew : []).map(id => { const c = crew(id); return c ? { name: String(c.name || ''), role: String(c.role || ''), call: (booking.crewCall || {})[id] || '', status: (booking.crewStatus || {})[id] || '' } : null; }).filter(Boolean);
  const v = booking.venueId ? venue(booking.venueId) : null; if (v) out.venue = { name: String(v.name || ''), address: String(v.address || '') };
  out.gear = (Array.isArray(booking.gear) ? booking.gear : []).map(id => { const g = gear(id); return g ? String(g.name || '') : ''; }).filter(Boolean);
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
    if (!x.shareHave) x.shareHave = new Map(((await x.req('shares', { query: { all: '1' }, quiet: true })).all || []).map(h => [h.mid + '|' + h.id, { tag: h.tag, by: h.by || '' }]));
  const have = x.shareHave, blind = x.ring.bookings.blind;
  const team = (bodyOf(x, 'team:main') || {}).name || '', at = Date.now(), put = [], keep = new Set();
  for (const mid of Object.keys(want)) {
    const m = st.members[mid], devices = Object.fromEntries(Object.entries(m.devices).map(([did, d]) => [did, d.dh]));
    if (!Object.keys(devices).length) continue; // an invitation: shared once a device is in
    for (const bid of want[mid]) {
      const b = bodyOf(x, 'booking:' + bid); if (!b) continue;
      const content = shareOf(b, { crew: id => bodyOf(x, 'crew:' + id), venue: id => bodyOf(x, 'venue:' + id), gear: id => bodyOf(x, 'gear:' + id), team });
      const { id, tag } = await tagOf({ mid, devices, content, blind, bid });
      keep.add(mid + '|' + id);
      // (a share signed by a device that is no admin's now, dropped as a lost phone is, opens on no device: put again)
      const h = have.get(mid + '|' + id);
      if (!h || h.tag !== tag || (h.by && roleOf(st, h.by) !== 'admin')) put.push(await seal({ tid: x.tid, me: x.me, mid, devices, content, blind, bid, at }));
    }
  }
  const del = [];
  for (const k of have.keys()) { const [mid, id] = k.split('|'); if (!keep.has(k) && st.members[mid] && ROLES_SHARED.includes(st.members[mid].role) && st.members[mid].state !== 'gone') del.push(await unshare({ tid: x.tid, me: x.me, mid, id, at })); }
  // In requests of at most pushItems and pushBytes each: what is taken away first (so a member at the server's cap has
  // room for what replaces it), then each member's puts in requests of their own, so one member the server refuses
  // ('busy': more than it holds for one member) holds up no one else's.
  const groups = [del.map(d => ['del', d])], held = [];
  for (const mid of Object.keys(want)) { const g = put.filter(p => p.mid === mid).map(p => ['put', p]); if (g.length) groups.push(g); }
  for (const all of groups) {
    for (let i = 0; i < all.length;) {
      const body = { put: [], del: [] }; let bytes = 0;
      while (i < all.length && body.put.length + body.del.length < LIMITS.pushItems && (bytes === 0 || bytes + (all[i][1].ct || '').length <= LIMITS.pushBytes)) { bytes += (all[i][1].ct || '').length; body[all[i][0]].push(all[i][1]); i++; }
      try { await x.req('shares', { body, quiet: true }); } catch (e) {
        if (e && e.code === 'busy' && e.body && e.body.why === 'shares' && body.put.length && !body.del.length) { held.push(body.put[0].mid); break; } // (this member's rest waits for the next run)
        x.shareHave = null; throw e; // (asked again next time)
      }
      for (const p of body.put) have.set(p.mid + '|' + p.id, { tag: p.tag, by: x.me.did });
      for (const d of body.del) have.delete(d.mid + '|' + d.id);
    }
  }
  return { put: put.length, del: del.length, ...(held.length ? { held } : {}) };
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
      if (content) { x.shared.set(it.id, { at: it.at, content }); moved = true; }
    }
    x.sharedC = r.c;
    if (!r.more) break;
  }
  return moved;
}
export const list = x => [...(x.shared || new Map()).values()].map(s => s.content).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title)));
