// Vdex for Organisations: the device lock rule on the Team page, and each device's word on its own lock (B5d, idea 11;
// docs/organisations-design.md §15.21). Loaded by the Team page and, while a rule is on, by js/org/devlock.js.
//
// A device of an admin or a member says how its lock stands in its own `dev:` record (`lock: { box }`): whether Vdex has
// a PIN, after how long it locks, whether the PIN is as long as the rule asks, what unlocks it besides the PIN, whether
// that keeps to the rule, and which rule (its `at`). No PIN and nothing secret: only the settings. It is sealed for each
// admin's device and the person's own devices (keys.js sealFor, a box per device, as a person's days are: avail.js), so
// the rest of the team cannot read it and the server cannot either. A guest's or a freelancer's device writes no record
// to the team, so it says nothing; Vdex holds it to the rule all the same.
import { h, toast, announce } from '../util.js';
import * as lock from '../lock.js';
import { LOCK, lockProblems } from './proto.js';
import { sealFor, openFor } from './keys.js';
import { deviceName, removeDevice } from './members.js';
import { ruleWords } from './devlock.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const aad = (tid, did, to) => 'vdex-org devlock\n' + tid + '\n' + did + '\n' + to;
const WAIT = { 0: 'straight away', 1: 'after 1 minute', 5: 'after 5 minutes', 15: 'after 15 minutes', 60: 'after 1 hour' };

// How this device's lock stands against a rule: { on, after, pin, bio, ok, rule }. after: minutes, -1 only when closed;
// pin: as long as the rule asks; bio: 'off' | 'bound' (tied to the fingerprint or face) | 'kept' (a key kept on the device).
export const statusOf = (r, cfg) => ({ on: !!cfg, after: cfg ? (cfg.autoLock == null ? 1 : cfg.autoLock) : null, pin: !!cfg && (Number(cfg.len) || 0) >= r.pin, bio: !cfg || !cfg.bio ? 'off' : cfg.bio.mode === 'prf' ? 'bound' : 'kept', ok: lockProblems(r, cfg).length === 0, rule: r.at });
// The status in words, as an admin reads it.
export const statusWords = s => (!s.on ? 'No PIN: Vdex’s lock is not set up'
  : `Lock on, locks ${s.after < 0 ? 'only when Vdex is closed' : WAIT[s.after] || 'after ' + s.after + ' minutes'}, PIN ${s.pin ? 'long enough' : 'too short'}, ${s.bio === 'off' ? 'PIN only' : s.bio === 'bound' ? 'fingerprint or face (tied to the key)' : 'fingerprint or face (key kept on the device)'}`);

// Who may read a device's word: every admin's device and its own person's devices, as the log has them now.
function readers(t) {
  const st = t._.state, mine = t.me.mid, out = new Map();
  for (const [m, mm] of Object.entries(st.members)) {
    if (mm.state === 'gone' || !(m === mine || mm.role === 'admin')) continue;
    for (const [did, d] of Object.entries(mm.devices || {})) if (d && d.dh) out.set(did, d.dh);
  }
  return new Map([...out].slice(0, LOCK.boxes));
}
// A device's word, opened by this device → the status, or null (none, not for this device, or it does not open).
export async function statusIn(t, did) {
  const x = t._, rec = x.devs.get(did), box = rec && isObj(rec.lock) && isObj(rec.lock.box) ? rec.lock.box[x.me.did] : null;
  if (typeof box !== 'string') return null;
  try { const s = JSON.parse(dec.decode(await openFor(x.me, box, aad(x.tid, did, x.me.did)))); return isObj(s) && s.did === did ? s : null; } catch { return null; }
}
// Writes this device's word when it changed, or when who may read it changed; takes it away when the team has no rule.
// → true when it wrote. One write each time something changes: never on a timer.
let busy = false;
export async function report(t) {
  const x = t._, r = t.lock, mine = x.devs.get(x.me.did) || {}, role = t.me.role;
  if (busy || (role !== 'admin' && role !== 'member') || !x.ring.team || !t.my.lockReport) return false;
  busy = true;
  try {
    if (!r) { if (isObj(mine.lock)) { await t.my.lockReport(null); return true; } return false; }
    const st = { did: x.me.did, ...statusOf(r, lock.config()) }, to = readers(t), had = isObj(mine.lock) && isObj(mine.lock.box) ? mine.lock.box : {};
    const now = await statusIn(t, x.me.did), same = now && JSON.stringify({ ...now, at: 0 }) === JSON.stringify({ ...st, at: 0 });
    if (same && Object.keys(had).sort().join() === [...to.keys()].sort().join()) return false;
    const bytes = enc.encode(JSON.stringify({ ...st, at: Date.now() })), box = {};
    for (const [did, dh] of to) box[did] = await sealFor({ toDh: dh, bytes, aad: aad(x.tid, x.me.did, did) });
    await t.my.lockReport({ box });
    return true;
  } finally { busy = false; }
}

// The Team page's card: the rule (an admin sets it), and, for an admin while it is on, each device's word.
export function card(el, t) {
  let gone = false;
  const draw = async () => {
    if (gone) return;
    const r = t.lock, admin = t.can('admin');
    if (!admin && !r) { el.replaceChildren(); return; }
    const parts = [h('h2', { id: 'org-lock-h' }, 'Device lock')];
    if (r) parts.push(h('p', null, `Every device must use Vdex’s lock. ${ruleWords(r)}${r.feeds === 'stop' ? ' Calendar links stop while it is on.' : ''}`));
    if (admin) parts.push(form(t, r, draw));
    if (admin && r) parts.push(await devices(t, r, draw));
    if (!admin && r) { const probs = lockProblems(r, lock.config()); parts.push(h('p', { class: probs.length ? 'warn small' : 'muted small' }, probs.length ? 'This device does not keep to it yet.' : 'This device keeps to it.')); }
    el.replaceChildren(h('section', { class: 'card org-card', 'aria-labelledby': 'org-lock-h', 'data-part': 'device-lock' }, parts));
  };
  draw();
  const offs = [t.on('change', draw), t.on('sync', draw), lock.onChange(draw)];
  return () => { gone = true; offs.forEach(f => { try { f(); } catch { /* gone */ } }); };
}
function form(t, r, redraw) {
  const id = k => 'org-lock-' + k, cur = { ...(r || { max: LOCK.maxDefault, pin: LOCK.pinDefault, bio: LOCK.bioDefault }), feeds: (r && r.feeds) || LOCK.feedsDefault };
  const on = h('input', { type: 'checkbox', id: id('on'), checked: !!r, 'aria-describedby': id('honest') });
  const sel = (k, label, list, note) => h('div', { class: 'field' }, h('label', { for: id(k) }, label), h('select', { id: id(k), ...(note ? { 'aria-describedby': id(note) } : {}) }, list.map(([v, l]) => h('option', { value: String(v), selected: v === cur[k] }, l))));
  const said = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      const v = k => document.getElementById(id(k)).value;
      await t.admin.deviceLock({ on: on.checked, max: Number(v('max')), pin: Number(v('pin')), bio: v('bio'), feeds: v('feeds') });
      said.textContent = on.checked ? 'Saved. Every device in the team is held to it from its next open.' : 'Saved. Devices are no longer held to a lock rule.'; announce(said.textContent); toast(said.textContent); redraw();
    } catch (e) { said.textContent = (e && e.message) || String(e); announce(said.textContent); } finally { save.disabled = false; }
  } }, 'Save');
  return h('div', { class: 'stack org-setting' },
    h('label', { class: 'check', for: id('on') }, on, h('span', null, 'Every device must use Vdex’s lock')),
    sel('max', 'Vdex locks once it is left, at the latest', LOCK.max.map(m => [m, m === 0 ? 'Straight away' : WAIT[m].replace(/^a/, 'A')])),
    sel('pin', 'The PIN has at least', LOCK.pin.map(n => [n, n + ' digits'])),
    sel('bio', 'Fingerprint, face or Windows Hello', [['any', 'May unlock Vdex'], ['bound', 'Only where the device ties Vdex’s key to it'], ['off', 'Not allowed: the PIN only']]),
    sel('feeds', 'Calendar links while the lock is required', [['keep', 'Keep working'], ['stop', 'Stop']], 'feeds-note'),
    h('p', { class: 'muted small', id: id('feeds-note') }, 'Calendar links are the private feeds people may turn on for their own calendar app, which the team’s server keeps readable. Stopped, no calendar app gets anything new while the lock is required; nothing is deleted, so they work again, at the same addresses, when you choose Keep working or turn the rule off.'),
    h('p', { class: 'muted small', id: id('honest') }, 'Vdex keeps to this on every device that runs a current Vdex. The server cannot see a device’s lock, so this is not proof against a changed copy of the app. While it is on, a device on an older Vdex is kept out of the team’s data until it is updated. A device that does not keep to it is told when it next opens the team and has a day to put it right; after that the team is closed on it until it does (its own Vdex still opens). Admins see how each admin’s and member’s device stands; guests’ and freelancers’ devices do not say.'),
    h('div', { class: 'actions' }, save), said);
}
async function devices(t, r, redraw) {
  const rows = [];
  for (const m of t.members()) {
    for (const d of m.devices) {
      const outside = m.role === 'guest' || m.role === 'freelancer', s = outside ? null : await statusIn(t, d.did);
      const words = outside ? 'Does not say (a guest’s or freelancer’s device writes nothing to the team); Vdex holds it to the rule all the same.'
        : !s ? 'No word yet: on an older Vdex (kept out until it is updated), or not opened since the rule.'
          : s.rule !== r.at ? statusWords(s) + ' (against an earlier rule: it says again when it next opens the team).'
            : statusWords(s) + (s.ok ? '. Keeps to the rule.' : '. Does not keep to the rule yet.');
      rows.push(h('li', { class: 'org-device' }, h('p', null, h('strong', null, deviceName(d)), ` (${m.name || m.email || 'a member'})${d.me ? ', this device' : ''}`), h('p', { class: s && s.ok && s.rule === r.at ? 'small' : 'small warn' }, words),
        d.me ? null : h('div', { class: 'actions' }, h('button', { class: 'btn danger small', type: 'button', 'aria-label': `Remove ${deviceName(d)} from the team`, onclick: () => removeDevice(t, m.mid, d.did, redraw) }, 'Remove this device'))));
    }
  }
  return h('div', null, h('h3', null, 'How each device stands'), h('ul', { class: 'org-list' }, rows));
}
