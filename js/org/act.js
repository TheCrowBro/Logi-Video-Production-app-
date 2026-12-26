// Vdex for Organisations: the admin activity log, as each device writes it (B2, idea 9; docs/organisations-design.md
// §10.14). What this device does to the team's records, the files it sends or deletes in chats, an archive and a change
// to how long things are kept become one entry, signed by this device and sealed to the team's activity key (team:main
// `act`, which only an admin's device writes and whose private half only admin devices hold), and go with the request
// that does the thing (`act` in its body). The server keeps the sealed bytes and opens nothing. Nothing is written while
// the team has no activity key (until an admin's device with this build makes one: js/org/activity.js).
import { ACT, LIMITS, padSizes, actKeyOk } from './proto.js';
import { b64u, boxSeal } from './keys.js';

const enc = new TextEncoder();
const kindOf = rid => rid.slice(0, rid.indexOf(':'));
const idOf = rid => rid.slice(rid.indexOf(':') + 1);
const OVER = 4 + 4 + 65 + 12 + 16; // a box's header and tag
const NAMES = { 'team:main': 'Team settings', 'team:profile': 'Business details', 'chk:main': 'Checklists', 'billing:main': 'Quotes and invoices', 'pricelist:main': 'Price list' };
const SKIP = ['dev'];             // a device's own label, written as it joins: not an action of a person
// Settings whose values an admin wants to read in the log, not only that they changed.
const SHOWN = { 'team:main': ['name', 'archive', 'smaller'] };
export const aadOf = (tid, n) => 'vdex-org act\n' + tid + '\n' + n;

export const bodyOf = (x, rid) => { const l = x.local.get(rid); if (l && l.body) return l.body; const k = x.ridKey.get(rid), r = k ? x.rows.get(k) : null; return r && r.ok ? r.body : null; };
// The team's activity key, as this device holds team:main (its own edit first: an admin's device that has just made the key).
export function keyOf(x) { const b = bodyOf(x, 'team:main'); return b && actKeyOk(b.act) ? b.act : null; }
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
export function titleOf(x, rid, body) {
  if (NAMES[rid]) return NAMES[rid];
  const kind = kindOf(rid), b = body || {};
  if (kind === 'bmoney') return clip((bodyOf(x, 'booking:' + idOf(rid)) || {}).title, ACT.title);
  if (kind === 'cmoney') return clip((bodyOf(x, 'crew:' + idOf(rid)) || bodyOf(x, 'cli:' + idOf(rid)) || {}).name, ACT.title);   // (a client alone has no crew card: Contacts)
  if (kind === 'cli' && !b.name) return clip((bodyOf(x, 'crew:' + idOf(rid)) || {}).name, ACT.title);   // (crew and client: the name is on the crew card)
  if (kind === 'gmoney') return clip((bodyOf(x, 'gear:' + idOf(rid)) || {}).name, ACT.title); // (B3, idea 15)
  return clip(b.title || b.name || b.label || b.business || b.email || '', ACT.title);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// One record's change, as an action: `was` the version it replaces (null: none; undefined: one this device could not open).
export function describe(x, rid, body, was, i) {
  const kind = kindOf(rid); if (SKIP.includes(kind)) return null;
  const op = body === null ? 'gone' : was === null ? 'new' : 'edit';
  // A booking's tombstone after its archive is the archive's, which has an entry of its own.
  if (op === 'gone' && (kind === 'booking' || kind === 'bmoney') && bodyOf(x, 'arch:' + idOf(rid))) return null;
  const a = { i, op, k: kind, r: idOf(rid), t: titleOf(x, rid, body || was) };
  if (op === 'edit' && was) {
    const f = [...new Set([...Object.keys(body), ...Object.keys(was)])].filter(k => k !== 'updatedAt' && !(rid === 'team:main' && k === 'act') && !same(body[k], was[k])); // the log's own key: not a person's change
    if (!f.length) return null;          // nothing a person changed (a re-send, a merge)
    a.f = f.slice(0, ACT.fields).map(k => clip(k, ACT.field));
    const shown = (SHOWN[rid] || []).filter(k => f.includes(k));
    if (shown.length) a.x = Object.fromEntries(shown.map(k => [k, body[k] === undefined ? null : body[k]]));
  }
  return a;
}
// The room's name for an entry: the General chat, a department's name (team:main `depts`; proto.js roomOfDept), or its
// booking's title.
export function roomTitle(x, room) {
  if (room === 'g') return 'General';
  if (String(room).startsWith('d.')) { const id = String(room).slice(2), ds = (bodyOf(x, 'team:main') || {}).depts, d = Array.isArray(ds) ? ds.find(v => v && v.id === id) : null; return clip(d && typeof d.name === 'string' && d.name ? d.name : 'a department', ACT.title); }
  const row = x.rows.get(String(room).slice(2)); if (row && row.rid) return titleOf(x, row.rid, row.body);
  // (a freelancer's device holds no booking: the title of the one shared with it, whose chat this is: B2)
  const r = x.roomKeys && x.roomKeys.get(String(room)), s = r && x.shared ? [...x.shared.values()].find(v => v.content && v.content.id === r.id) : null;
  return s ? clip(String(s.content.title || s.content.client || ''), ACT.title) : '';
}
// The files a message adds and takes away, as actions (none for a message without files).
export function filesActs(x, room, p, held) {
  const now = p.gone ? [] : p.files || [], had = held && !held.gone && Array.isArray(held.files) ? held.files : [];
  const ids = l => new Set(l.map(f => f && f.fid)), n = ids(now), h = ids(had), out = [], t = roomTitle(x, room);
  const added = now.filter(f => f && !h.has(f.fid)), gone = had.filter(f => f && !n.has(f.fid));
  if (added.length) out.push({ op: 'files+', k: 'msg', r: p.id + ':' + p.ver, t, x: { n: added.length, names: added.slice(0, 10).map(f => clip(f.name, 60)) } });
  if (gone.length) out.push({ op: 'files-', k: 'msg', r: p.id + ':' + p.ver, t, x: { n: gone.length, names: gone.slice(0, 10).map(f => clip(f.name, 60)) } });
  return out;
}
// The actions, signed and sealed as one entry → its text for the request's `act`, or '' (no key, nothing to say, or it
// could not be made: the action goes without its entry, never held back by it). `always`: a push's entry is sent even
// with nothing to say, so the admin's device knows the records it took were left out on purpose (a device's label, a
// re-send), not by an older Vdex that writes no entry.
export async function seal(x, acts, always = false) {
  try {
    const key = keyOf(x), list = (acts || []).filter(Boolean).slice(0, ACT.acts); if (!key || (!list.length && !always)) return '';
    const mid = x.mid(), d = (x.dir && x.dir.get(mid)) || {}, max = LIMITS.activitySealed;
    const inner = { v: ACT.v, t: x.tid, id: b64u.enc(crypto.getRandomValues(new Uint8Array(16))).slice(0, 22), by: x.me.did, mid, nm: clip(d.name || d.email, 80), at: Date.now(), a: list };
    // Too large (fifty records with long titles): first the fields go, then the titles are cut, then the actions.
    const cuts = [a => a, a => a.map(({ f, ...r }) => r), a => a.map(({ f, ...r }) => ({ ...r, t: clip(r.t, 20) })), a => a.slice(0, 10).map(({ f, x: _x, ...r }) => ({ ...r, t: clip(r.t, 20) }))];
    for (const cut of cuts) {
      const body = { ...inner, a: cut(list) }, sig = await x.me.sign('act', body), plain = enc.encode(JSON.stringify({ ...body, sig }));
      const size = padSizes(max).find(s => s >= plain.length + OVER); if (!size) continue;
      const padded = new Uint8Array(size - OVER).fill(32); padded.set(plain);
      return b64u.enc(await boxSeal({ magic: ACT.magic, n: key.n, to: key.pub, info: ACT.info, aad: aadOf(x.tid, key.n), plain: padded }));
    }
  } catch (e) { console.warn('org: activity entry not made', e); }
  return '';
}
