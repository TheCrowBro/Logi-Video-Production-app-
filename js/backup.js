// Redundancy: how recent the last off-device copy is, backup files (plain or passphrase-encrypted), restoring one of
// the automatic cloud backups, and an asset register of the kit for insurers and police.
import { h, sheet, toast, nodes, todayISO, icon } from './util.js';
import * as store from './store.js';
import * as C from './crypto.js';
import { askSecret } from './lock.js';
import * as native from './native.js';

const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// The automatic backups rotate: one per weekday plus one per month, written next to the database in the linked storage.
export function backupNames(d = new Date()) {
  const names = WEEKDAYS.map(w => `vdex-backup-${w}.json`);
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const month = x => `vdex-backup-${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}.json`;
  return [...names, month(d), month(prev)];
}

export function health() {
  const exported = Number(lsGet('logi-backup-export')) || 0, synced = Number(lsGet('logi-sync-at')) || 0;
  let auto = null; try { auto = JSON.parse(lsGet('logi-backup-cloud')); } catch { /* none */ }
  const copies = [[synced, store.cloud.adapter ? store.cloud.adapter.label : 'cloud storage'], [exported, 'backup file'], [auto ? auto.at : 0, 'automatic cloud backup']].filter(([t]) => t > 0).sort((a, b) => b[0] - a[0]);
  const d = store.personalDb(), n = d.bookings.length + d.gear.length + d.crew.length + d.venues.length;
  if (!copies.length) return { level: n ? 'none' : 'empty', at: 0, days: Infinity, text: n ? 'No copy of your data exists anywhere but this device.' : 'Nothing to back up yet.' };
  const [at, via] = copies[0], days = Math.floor((Date.now() - at) / 864e5);
  const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return { level: days > 7 ? 'warn' : 'ok', at, via, days, when, text: `Last off-device copy: ${when} (${via}).` };
}
// Kept up to date by itself, without redrawing the page around it: when the licence changes (a sign-in), when a
// storage is linked or unlinked, after a backup file is saved and after every sync.
export function healthLine() {
  const el = h('div', { class: 'health-line' });
  const draw = () => el.replaceChildren(...nodes(healthText(), backupTrouble()));
  draw();
  const un = store.subscribe(() => { if (!el.isConnected && el.dataset.drawn) return un(); el.dataset.drawn = '1'; draw(); });
  el.destroy = un; // (for a page that goes before the next change is told)
  return el;
}
// The dated backup of the day could not be written (no room in the storage, as a rule): said where backups are spoken of.
const backupTrouble = () => { const c = store.cloud; return c.adapter && c.backupError ? h('p', { class: 'warn small backup-trouble' }, `Today’s automatic backup could not be written to ${c.adapter.label}: ${c.backupError.replace(/\.$/, '')}. Vdex tries again with the next change.`) : null; };
function healthText() {
  // A licence stopped covering this device less than 30 days ago: backup files still work, until a date.
  // A licence not confirmed online for 90 days: backup files still work, until it is confirmed again.
  if (!store.isPaid() && store.backupsAllowed() && store.backupsUntil() === Infinity) return h('p', { class: 'warn small' }, 'Vdex has not been able to check your licence for 90 days. Export backup still saves a backup file of everything here; cloud storage and spreadsheets wait until it can.');
  if (!store.isPaid() && store.backupsAllowed()) return h('p', { class: 'warn small' }, `Your licence no longer covers this device. Export backup still saves a backup file of everything here until ${new Date(store.backupsUntil()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}; cloud storage and spreadsheets need a licence.`);
  if (!store.isPaid()) return h('p', { class: 'small muted' }, 'Backup files and cloud storage come with a Vdex licence. Your data is kept on this device.');
  const hl = health();
  return h('p', { class: hl.level === 'ok' ? 'status-line' : hl.level === 'empty' ? 'small muted' : 'warn small', 'data-state': hl.level === 'ok' ? 'synced' : undefined },
    hl.level === 'empty' ? '' : [icon(hl.level === 'ok' ? 'done' : 'warn'), ' '], hl.text + (store.cloud.adapter ? '' : ' Link a cloud storage for a daily automatic backup.'));
}
// A quiet reminder at most every three days when the only copy is on this device or the last copy is old.
export function nudgeIfStale() {
  if (!store.isPaid()) return; // backing up comes with a licence: no reminder to do what cannot be done yet
  const hl = health(); if (hl.level === 'ok' || hl.level === 'empty') return;
  const last = Number(lsGet('logi-backup-nudge')) || 0; if (Date.now() - last < 3 * 864e5) return;
  lsSet('logi-backup-nudge', String(Date.now()));
  setTimeout(() => toast(hl.level === 'none' ? 'Your data only exists on this device. Settings → Storage, sync & backups.' : `No off-device copy for ${hl.days} days. Settings → Storage, sync & backups.`), 1500);
}

// Saves a file: the Files app in the iPhone app, the share sheet where there is one with files, else a download.
export async function saveOrShare(text, name, type) {
  if (native.isApp) { try { return await native.files.save(name, text, type); } catch (e) { toast('Could not save: ' + (e.message || e)); return false; } }
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove();
  return true;
}

// always: the changed-terms screen, where anyone may save their information before deciding (terms section 18).
// Otherwise with a licence, and for 30 days after a licence stopped covering this device (terms section 11).
export async function exportFile({ encrypted = false, always = false } = {}) {
  if (!always && !(await store.requireLicence('backup'))) return;
  let text = store.exportJSON(), name = `vdex-backup-${todayISO()}.json`;
  if (encrypted) {
    const pass = await askSecret({ title: 'Passphrase for this backup', confirm: true, numeric: false, minLength: 8, intro: 'Anyone with the file and this passphrase can open it, and a forgotten passphrase cannot be recovered.' });
    if (!pass) return;
    const salt = C.bytes(16), iter = C.PBKDF2_ITERATIONS;
    const box = await C.encrypt(await C.pbkdf2Key(pass, salt, iter), text);
    text = JSON.stringify({ vdex: 'encrypted-backup', v: 1, exported: new Date().toISOString(), kdf: { salt: C.toB64(salt), iter }, iv: box.iv, ct: box.ct });
    name = `vdex-backup-${todayISO()}.encrypted.json`;
  }
  if (await saveOrShare(text, name, 'application/json')) { lsSet('logi-backup-export', String(Date.now())); toast(encrypted ? 'Encrypted backup saved' : 'Backup saved'); store.touch(); }
}

export async function importFile(e) {
  const f = e.target.files[0]; if (!f) return;
  e.target.value = '';
  return importData(f);
}
// The iPhone app: pick the backup in the Files app.
export async function importFromPicker() {
  let f = null; try { f = await native.files.open(['json']); } catch (e) { toast('Could not open: ' + (e.message || e)); return; }
  if (f) return importData(f);
}
export async function importData(f) {
  if (store.spaceShown()) store.showSpace(null); // into the person's own Vdex
  if (!store.canChange()) return; // read-only: replacing everything is a change too
  const NOT_ONE = 'this is not a Vdex backup file, or the file is incomplete';
  try {
    let data; try { data = JSON.parse(await f.text()); } catch { throw new Error(NOT_ONE); } // cut short, empty, or another kind of file: not the parser's own words
    if (data && data.vdex === 'encrypted-backup') {
      const pass = await askSecret({ title: 'Passphrase for this backup', numeric: false, minLength: 1 }); if (!pass) return;
      try { data = JSON.parse(await C.decryptText(await C.pbkdf2Key(pass, C.fromB64(data.kdf.salt), data.kdf.iter), data)); } catch { throw new Error('wrong passphrase'); }
    }
    if (!data || typeof data !== 'object' || !(Array.isArray(data.bookings) || Array.isArray(data.gear))) throw new Error(NOT_ONE);
    if (confirm(`Replace your current data with this file? It holds ${holds(data)}.${goes(data)}${others()}`)) { store.replaceAll(data); toast('Imported'); }
  } catch (err) { toast('Import failed: ' + err.message + '.'); }
}

// What a backup holds, counted as the app will read it (js/store.js leaves out what is not a record).
// Of bookings, people and items, the ones the file carries (a file with only an equipment list holds "1 item"); of
// companies and crew teams, those it has any of.
const holds = data => { const n = k => (Array.isArray(data[k]) ? data[k].filter(x => x && typeof x === 'object' && typeof x.id === 'string').length : 0), say = (k, one, many) => (store.carries(data, k) ? `${n(k)} ${n(k) === 1 ? one : many}` : ''); return [say('bookings', 'booking', 'bookings'), say('crew', 'person', 'people'), say('gear', 'item', 'items'), n('companies') && say('companies', 'company', 'companies'), n('crewTeams') && say('crewTeams', 'crew team', 'crew teams')].filter(Boolean).join(', '); };
// What the file would take away, and what it leaves alone. A list the file carries replaces the one here, so what is
// here and not in it is deleted (and counted, kind by kind, before anything is replaced); a list the file does not
// carry at all (a backup from before hours or logs existed, a file with one list in it) is no part of the backup, and
// the one here stays (replaceAll in js/store.js).
const KINDS = [['bookings', 'booking', 'bookings'], ['crew', 'person', 'people'], ['gear', 'item', 'items'], ['kits', 'kit', 'kits'], ['venues', 'venue', 'venues'], ['insurance', 'policy', 'policies'], ['shifts', 'day of hours', 'days of hours'], ['logs', 'timecode log', 'timecode logs'], ['projectTemplates', 'job type', 'job types'], ['costs', 'cost or journey', 'costs and journeys'], ['gearPlans', 'gear plan', 'gear plans'], ['regulars', 'regular cost', 'regular costs'], ['crewTeams', 'crew team', 'crew teams'], ['companies', 'company', 'companies'], ['favs', 'favourite', 'favourites']];
const listed = (a, last = 'and') => (a.length > 1 ? `${a.slice(0, -1).join(', ')} ${last} ${a[a.length - 1]}` : a.join(''));
function goes(data) {
  const lost = [], stay = [];
  for (const [k, one, many] of KINDS) {
    const here = store.db[k] || []; if (!here.length) continue;
    if (!store.carries(data, k)) { stay.push(many); continue; }
    const kept = new Set((Array.isArray(data[k]) ? data[k] : []).map(x => x && x.id)), n = here.filter(x => !kept.has(x.id)).length;
    if (n) lost.push(`${n} ${n === 1 ? one : many}`);
  }
  return (lost.length ? ` What is here and not in the file will be deleted: ${listed(lost)}.` : '') + (stay.length ? ` It does not carry ${listed(stay, 'or')}: those stay as they are.` : '');
}
// A restore replaces what is here, and through the linked storage what is on the other devices too.
const others = () => (store.cloud.adapter && !store.cloud.paused ? ' Your other devices follow at their next sync.' : '');

export async function restoreFromCloud() {
  if (!store.requirePaid('cloud')) return;
  const a = store.cloud.adapter;
  if (!a || !a.readExtra) return toast('Link a cloud storage first, such as Google Drive or iCloud');
  const list = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Looking for backups…'));
  const { close } = sheet('Restore a cloud backup', list);
  const found = []; let unreached = '';
  for (const name of backupNames()) {
    let text = null;
    try { text = await a.readExtra(name); }
    catch (e) { // a sign-in that ran out is not "no backups": say so, and stop asking
      if (e.name === 'NotAllowedError') { close(); store.reconnectNeeded(e.message); return toast(`${a.label} wants you to sign in again before backups can be listed: open Storage, sync & backups in the menu, then tap Sign in again.`); }
      unreached = e.message || 'no answer'; // nor is a storage that did not answer
    }
    if (text) try { const d = JSON.parse(text); found.push({ name, text, at: Number(d.updatedAt) || 0, n: (d.bookings || []).length }); } catch { /* an unreadable one is skipped */ }
  }
  found.sort((x, y) => y.at - x.at);
  list.replaceChildren(...nodes(
    found.length
      ? found.map(f => h('button', { class: 'card tap', type: 'button', onclick: () => { if (confirm(`Replace the data on this device with ${f.name}?${others()}`)) { store.replaceAll(JSON.parse(f.text)); close(); toast('Restored'); } } },
        h('strong', null, f.name), h('div', { class: 'muted small' }, `${f.n} bookings · saved ${f.at ? new Date(f.at).toLocaleString() : 'unknown'}`)))
      : unreached ? [h('p', { class: 'warn small' }, `Vdex could not list the backups in ${a.label}: ${unreached.replace(/\.$/, '')}. Check the connection and try again.`), h('button', { class: 'btn ghost', onclick: () => { close(); restoreFromCloud(); } }, 'Try again')]
      : [h('p', { class: 'muted small' }, 'No automatic backups yet. They are written once a day after a change, next to the database in your storage.'), backupTrouble()],
    h('p', { class: 'small muted' }, 'Vdex keeps one backup per weekday and one per month, so a mistake can be undone for about a week, or a month.')));
}

// One cell of a CSV file, for every spreadsheet Vdex writes (this register, the invoices, the budget, the hours, the
// timecode notes).
// csvCell quotes a value as it is: for numbers and dates. csvText is for words. A cell that starts like a formula
// would be run by the spreadsheet that opens the file, and a name, a title or a note can come from someone else's
// list or link: an apostrophe in front keeps it text (Vdex's own import takes it off again).
export const csvCell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
export const csvText = v => { const t = String(v == null ? '' : v); return csvCell(/^[=+\-@\t\r]/.test(t) ? "'" + t : t); };

// Everything you own, with serial numbers and values: keep a copy with your insurer, and hand it to the police if kit goes missing.
export async function exportAssetRegister() {
  if (!store.requirePaid('export')) return;
  const sym = store.db.profile.currency || '$';
  const q = csvText;
  const lastService = g => (g.log || []).filter(e => ['service', 'clean', 'calibration', 'check'].includes(e.kind) && e.date).map(e => e.date).sort().pop() || '';
  const rows = [['Item', 'Category', 'Serial number', 'Where', 'Quantity', `Value each (${sym})`, `Total (${sym})`, 'Purchased', 'Warranty until', 'Firmware', 'Last service', 'Notes'].map(q).join(',')];
  let total = 0;
  const gear = [...store.db.gear].sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
  for (const g of gear) {
    const qty = store.qtyOf(g), each = store.unitValue(g); total += each * qty;
    rows.push([g.name, g.category || '', g.serial || '', g.location || '', qty, each || '', each * qty || '', g.purchased || '', g.warranty || '', g.firmware || '', lastService(g), g.notes || ''].map(q).join(',')); // a note keeps its line breaks: the cell is quoted, and the import reads them back
  }
  rows.push(['', '', '', '', '', 'Total', total, '', '', '', '', `Vdex asset register, ${new Date().toLocaleDateString()}${store.db.profile.business ? ', ' + store.db.profile.business : ''}`].map(q).join(','));
  if (await saveOrShare('﻿' + rows.join('\r\n'), `vdex-asset-register-${todayISO()}.csv`, 'text/csv')) toast('Asset register saved');
}
