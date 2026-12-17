// Vdex for Organisations: the enforced device lock on this device (B5d, idea 11; docs/organisations-design.md §15.21).
// Loaded by the shell (js/org/shell.js) only while the team has a rule, or this device kept one. The rule is the
// admin's (team:main `lock`, or the server's word for a device without the team's key: space.js `lock`); what this
// device's lock is, Vdex's own (js/lock.js config()). The shell itself decides, without this file, whether the team is
// closed (proto.js lockShut: something is lacking and the day of grace is over), so a closed team never shows for a
// moment; this file says why in words and puts it right on the spot: set a PIN, lock sooner, a longer PIN, biometrics
// off. Nothing here is a secret, and nothing of the PIN leaves js/lock.js.
import { h, sheet, toast, announce } from '../util.js';
import * as lock from '../lock.js';
import { LOCK, lockProblems, lockShut } from './proto.js';

const WAIT = { 0: 'straight away', 1: 'after 1 minute', 5: 'after 5 minutes', 15: 'after 15 minutes', 60: 'after 1 hour' };
const BIO = { any: 'Fingerprint, face or Windows Hello may unlock it.', bound: 'Fingerprint or face may unlock it only where the device ties Vdex’s key to it; otherwise the PIN.', off: 'Only the PIN unlocks it: no fingerprint, face or Windows Hello.' };
const nameOf = t => (t && t.name) || 'Your team';
const when = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const waitOf = cfg => (cfg && cfg.autoLock != null ? cfg.autoLock : 1);

// The rule in words: "Vdex must lock after 5 minutes or sooner, with a PIN of at least 6 digits. …"
export const ruleWords = r => `Vdex must lock ${WAIT[r.max]}${r.max ? ' or sooner' : ''} once it is left, with a PIN of at least ${r.pin} digits. ${BIO[r.bio]}`;
// What this device lacks, one sentence each.
export function lacks(r, cfg = lock.config()) {
  return lockProblems(r, cfg).map(k => (k === 'none' ? 'Vdex has no PIN on this device.'
    : k === 'wait' ? `Vdex here locks ${waitOf(cfg) < 0 ? 'only when it is closed' : WAIT[waitOf(cfg)] || 'after ' + waitOf(cfg) + ' minutes'}.`
      : k === 'pin' ? `The PIN here is shorter than ${r.pin} digits.`
        : cfg.bio && cfg.bio.mode !== 'prf' && r.bio === 'bound' ? 'Fingerprint or face unlock here keeps its key on the device, not tied to the fingerprint or face.' : 'Fingerprint, face or Windows Hello unlock is on here.'));
}

// The rule as this device last heard it, kept between opens (not secret: it is the same for everyone in the team), so a
// device without the team's key knows it before its first pull. Removed when the team has none.
export function keep(t) {
  try { const r = t.lock; if (r) localStorage.setItem(LOCK.key, JSON.stringify({ tid: t.tid, rule: r })); else localStorage.removeItem(LOCK.key); } catch { /* blocked storage: the next pull says it again */ }
}

// A change to the lock made in Settings → Security that the rule does not allow (window.logiHook('lock-set'), asked by
// js/lock.js): the sentence that refuses it, or ''. { autoLock } | { len } | { bio: true | 'prf' | 'device' }.
export function refusal(t, change) {
  const r = t && t.lock; if (!r || !change) return '';
  const n = nameOf(t);
  if (change.autoLock !== undefined && (change.autoLock < 0 || change.autoLock > r.max)) return `${n} asks every device to lock Vdex ${WAIT[r.max]}${r.max ? ' or sooner' : ''}, so it cannot wait longer here.`;
  if (change.len !== undefined && change.len < r.pin) return `${n} asks for a PIN of at least ${r.pin} digits.`;
  if (change.bio === true && r.bio === 'off') return `${n} asks every device to unlock Vdex with the PIN only.`;
  if (change.bio === 'device' && r.bio === 'bound') return `${n} allows fingerprint or face unlock only where the device ties Vdex’s key to it, and this one does not. The PIN opens Vdex.`;
  return '';
}

// The way to put it right, drawn again whenever the lock changes. done(): nothing is lacking any more.
export function fixPanel(t, done = () => {}) {
  const el = h('div', { class: 'stack org-lock-fix' });
  const said = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
  const busy = async fn => { try { await fn(); } catch (e) { said.textContent = e && e.name === 'NotAllowedError' ? 'Cancelled.' : 'Could not do that: ' + ((e && e.message) || e); announce(said.textContent); } };
  const newPin = async () => {
    const r = t.lock, pin = await lock.askSecret({ title: `A PIN of at least ${r.pin} digits`, confirm: true, intro: `${nameOf(t)} asks for a PIN of at least ${r.pin} digits.` });
    if (!pin) return;
    if (pin.length < r.pin) { said.textContent = `That PIN has ${pin.length} digits: ${nameOf(t)} asks for at least ${r.pin}.`; announce(said.textContent); return; }
    await lock.setPin(pin); toast('PIN set');
  };
  const draw = () => {
    const r = t.lock, cfg = lock.config(), probs = r ? lockProblems(r, cfg) : [];
    if (!probs.length) { el.replaceChildren(h('p', null, 'This device keeps to the rule.')); done(); return; }
    const rows = [];
    if (probs.includes('none')) rows.push(h('button', { class: 'btn primary', type: 'button', onclick: () => busy(newPin) }, 'Set a PIN…'));
    else {
      if (probs.includes('wait')) {
        const allowed = lock.AUTO_LOCK.filter(([v]) => v >= 0 && v <= r.max), id = 'org-lock-wait';
        rows.push(h('div', { class: 'field' }, h('label', { for: id }, 'Lock when you leave the app'),
          h('select', { id, onchange: e => { const v = Number(e.target.value); if (v >= 0) lock.setOption({ autoLock: v }); } },
            h('option', { value: '-1', selected: true, disabled: true }, 'Choose…'), allowed.map(([v, l]) => h('option', { value: String(v) }, l)))));
      }
      if (probs.includes('pin')) rows.push(h('button', { class: 'btn primary', type: 'button', onclick: () => busy(async () => { const cur = await lock.askSecret({ title: 'Current PIN' }); if (!cur) return; if (!(await lock.checkPin(cur))) { said.textContent = 'Wrong PIN.'; announce(said.textContent); return; } await newPin(); }) }, 'Set a longer PIN…'));
      if (probs.includes('bio')) rows.push(h('button', { class: 'btn primary', type: 'button', onclick: () => busy(async () => { await lock.forgetBio(); toast('Fingerprint and face unlock are off: the PIN opens Vdex'); }) }, 'Turn off fingerprint and face unlock'));
    }
    el.replaceChildren(h('ul', null, lacks(r, cfg).map(s => h('li', null, s))), h('div', { class: 'actions' }, rows), said);
  };
  draw();
  const off = lock.onChange(draw);
  return { el, off };
}

// The sheet of a closed team: why, and the fix. When it is fixed the team opens (show('team')).
let open = null;
// Put aside by the person, for this team and this rule (B5d review): a pull, a change or the lock's own event does not
// open it again, so their own Vdex is theirs to use; the switch does (look(…, ask)), and so does a new rule.
const aside = new WeakMap(), ruleKey = r => [r.max, r.pin, r.bio, r.at].join('/');
export function closedSheet(t, show) {
  if (open && open.el.isConnected) return open;
  const r = t.lock; if (!r) return null;
  let fixed = false, s = null;
  const fix = fixPanel(t, () => { if (fixed || !s) return; fixed = true; setTimeout(() => { s.close(); toast(`${nameOf(t)} is open again on this device.`); if (show) show('team'); }, 300); });
  // (Sealed only under a PIN: without one Vdex's stand-in key lies beside the copy, B5d review. Said again as the lock changes.)
  const sealed = h('p', null), said = () => { sealed.textContent = 'Until this device does, the team stays closed here, and nothing comes to it from the team or goes from it. Your own Vdex opens as usual' + (lock.enabled() ? ', and the team’s copy on this device stays sealed.' : '. The team’s copy already on this device is protected only once Vdex has a PIN.'); };
  said(); const saidOff = lock.onChange(said);
  s = sheet(`${nameOf(t)} is closed on this device`, h('div', { class: 'stack' },
    h('p', null, `${nameOf(t)} asks every device to use Vdex’s lock. ${ruleWords(r)}`),
    sealed,
    fix.el), { onClose: () => { fix.off(); saidOff(); open = null; if (!fixed) aside.set(t, ruleKey(r)); } });
  open = s;
  return s;
}
// Told once each time the team opens, while the day of grace lasts.
const told = new WeakSet();
export function graceSheet(t) {
  const r = t.lock; if (!r || told.has(t)) return null; told.add(t);
  let s = null;
  const fix = fixPanel(t, () => { if (s) setTimeout(() => s.close(), 300); });
  s = sheet(`${nameOf(t)} asks every device to use Vdex’s lock`, h('div', { class: 'stack' },
    h('p', null, ruleWords(r)),
    h('p', null, `This device does not yet. Until ${when(r.at + LOCK.graceMs)} the team stays open here; after that it is closed on this device until this is done.`),
    fix.el, h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Later'))), { onClose: () => fix.off() });
  return s;
}
// A word to say or to take back: while there is a rule, or while this device's record still holds one.
const r0 = t => !!t.lock || !!((t._.devs.get(t._.me.did) || {}).lock) || !!t._.lockWord;   // (lockWord: a freelancer's or guest's word as the server has it)
// look(t, show, ask): the shell's call at the team's open, each pull, each change and each change of the lock; ask: the
// person asked for the team (the switch), so a sheet they put aside is shown again.
export function look(t, show, ask = false) {
  keep(t);
  // This device's word on its own lock, for the admins (js/org/devlock-admin.js): written only when something changed.
  if (r0(t)) import('./devlock-admin.js').then(m => m.report(t)).catch(e => console.warn('org:', e));
  const r = t.lock; if (!r) { aside.delete(t); return 'none'; }
  const cfg = lock.config();
  if (lockShut(r, cfg, Date.now())) { if (ask || aside.get(t) !== ruleKey(r)) closedSheet(t, show); return 'closed'; }
  aside.delete(t);
  if (lockProblems(r, cfg).length) { graceSheet(t); return 'grace'; }
  return 'ok';
}
