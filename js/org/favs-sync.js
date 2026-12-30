// A person's favourites in a team, the same on all their devices (js/favs.js; docs/organisations-design.md §15.23).
// Fetched by js/favs.js, and only where a list is or was kept.
//
// Each device keeps the list with its times. It also writes it into its own `dev:` record (`favs: { box }`), sealed for
// each of the person's own devices (keys.js sealFor, a box a device) and for nobody else: no teammate, no admin and not
// the server can read it. What the others hold is merged item by item, the later change winning, so two devices changed
// while apart end with the same list. A device writes only when no record of theirs already holds all it knows for all of
// their devices: once for a change, and once more when a device joined or two changed apart.
// A freelancer's and a guest's device may write no record, so theirs stays on the device.
import * as store from '../store.js';
import { sealFor, openFor } from './keys.js';

const WAIT = 3000, PAD = 2048, BOXES = 40, ENTRIES = 200, BOX = 16 * 1024, V = 1; // (putting a list in order is one write; a box says little by its size)
const enc = new TextEncoder(), dec = new TextDecoder(), isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const aad = (x, mid, from, to) => ['vdex-org favs', x.tid, mid, from, to].join('\n');

// A list with its times: { id: [when it was last changed, its place, 1 in the list | 0 taken out] }. The texts are the
// same on every device for the same list. No more than ENTRIES of it are kept: what is in the list first, then the latest.
const good = (id, e) => typeof id === 'string' && id.length > 0 && id.length <= 80 && Array.isArray(e) && Number.isFinite(e[0]) && e[0] >= 0 && e[0] <= 1e14 && Number.isFinite(e[1]) && (e[2] === 0 || e[2] === 1);
const tidy = m => Object.fromEntries(Object.entries(isObj(m) ? m : {}).filter(([id, e]) => good(id, e)).map(([id, e]) => [id, e.slice(0, 3)])
  .sort(([a, x], [b, y]) => y[2] - x[2] || y[0] - x[0] || (a < b ? -1 : 1)).slice(0, ENTRIES).sort(([a], [b]) => (a < b ? -1 : 1)));
export function merge(a, b) {
  const out = new Map(Object.entries(a));
  for (const [id, e] of Object.entries(b)) { const had = out.get(id); if (!had || e[0] > had[0] || (e[0] === had[0] && JSON.stringify(e) > JSON.stringify(had))) out.set(id, e); }
  return tidy(Object.fromEntries(out));
}
const text = m => JSON.stringify(tidy(m));

// The person's own devices, as the team's log has them now: [device id, its key].
const devices = t => { const m = t._.state && t._.state.members[t.me.mid]; return Object.entries((m && m.devices) || {}).filter(([, d]) => d && d.dh).map(([did, d]) => [did, d.dh]).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, BOXES); };
const boxesOf = (t, did) => { const r = t._.devs && t._.devs.get(did), f = r && r.favs; return f && isObj(f.box) ? f.box : null; };
const mayWrite = t => { const x = t._; return ['admin', 'member'].includes(t.me.role) && !!x.ring.team && !x.gone && !x.shut && !x.locked && !x.stopped; };

// What each of those devices wrote, as this one can open it: [{ m, to }].
const opened = new Map(); // (a box is opened once)
async function theirs(t) {
  const x = t._, me = x.me.did, mid = t.me.mid, out = [];
  for (const [did] of devices(t)) {
    const box = boxesOf(t, did); if (!box || typeof box[me] !== 'string') continue;
    if (!opened.has(box[me])) {
      let m = null; try { const b = JSON.parse(dec.decode(await openFor(x.me, box[me], aad(x, mid, did, me)))); if (isObj(b) && b.v === V && b.tid === x.tid && b.mid === mid && b.did === did) m = tidy(b.m); } catch { /* not for this device, or damaged: the others still count */ }
      if (opened.size > 200) opened.clear(); opened.set(box[me], m);
    }
    const m = opened.get(box[me]); if (m) out.push({ m, to: Object.keys(box) });
  }
  return out;
}
// Takes in what the others hold → whether this device has something to write.
async function pull(t, kept) {
  const all = await theirs(t); if (!mayWrite(t)) return false; // (left, locked or removed meanwhile)
  const had = kept.get(), now = all.reduce((m, r) => merge(m, r.m), tidy(had)), want = text(now);
  if (want !== text(had)) kept.put(now);
  const mine = devices(t).map(([did]) => did);
  return want !== '{}' && !all.some(r => text(r.m) === want && mine.every(did => r.to.includes(did)));
}
async function push(t, kept) {
  if (!mayWrite(t) || !t.my.favs || !store.canChangeQuietly() || !(await pull(t, kept))) return;
  const x = t._, mid = t.me.mid, from = x.me.did, plain = JSON.stringify({ v: V, tid: x.tid, mid, did: from, m: tidy(kept.get()) });
  const raw = enc.encode(plain), bytes = new Uint8Array(Math.ceil(raw.length / PAD) * PAD).fill(32), box = {}; bytes.set(raw);
  for (const [did, dh] of devices(t)) box[did] = await sealFor({ toDh: dh, bytes, aad: aad(x, mid, from, did) });
  if (mayWrite(t) && Object.values(box).every(b => b.length <= BOX)) await t.my.favs({ box });
}

// follow(team, { get, put }, tapped): what the others have comes in now; what this device has goes a moment later, a tap
// starting that moment again. A write that fails (an older tab leads, no answer) is made at the next look.
let timer = 0, on = null, busy = false;
export async function follow(t, kept, tapped) {
  if (on !== t || tapped) { clearTimeout(timer); timer = 0; on = t; }
  if (!mayWrite(t) || !(await pull(t, kept)) || timer || on !== t || !t.my.favs) return;
  timer = setTimeout(async () => { timer = 0; if (busy) return; busy = true; try { await push(t, kept); } catch (e) { console.warn('org:', e); } finally { busy = false; } }, WAIT);
}
