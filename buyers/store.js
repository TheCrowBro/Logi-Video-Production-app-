// Vdex Buyers: the book's file on disk (main process). Every change is saved at once: written to a temporary file,
// flushed, then renamed over the book, so a crash or a power cut leaves either the old book or the new one, never half
// of one (and a write that fails leaves no temporary file). Before a save, a dated copy goes into backups/ if the newest
// is more than an hour old, or always before a big change (an import, Match with the shop, Check all, a deletion). The
// newest 30 copies are kept, and also the newest copy of each of the last 30 days, so a mistake noticed weeks later still
// has a copy from before it. A book changed by something else since it was read (a restored backup, a sync program, a second copy of the
// app) is never overwritten: the save is refused and the app reads it again.
//
// Each function takes the file system as its first argument (Node's fs), so the specs can watch what it does.
'use strict';
const path = require('path');
const crypto = require('crypto');

const BOOK = 'vdex-buyers.book';
const KEEP = 30;
const HOUR = 3600e3;
const BACKUP = /^vdex-buyers-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})\.book$/;

const stampOf = (fs, file) => (fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'none');
const pad = n => String(n).padStart(2, '0');
const backupName = t => { const d = new Date(t); return `vdex-buyers-${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}.book`; };
const timeOf = name => { const m = BACKUP.exec(name); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN; };

function readBook(fs, folder) {
  const file = path.join(folder, BOOK);
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  return { text: buf.toString('utf8'), stamp: crypto.createHash('sha256').update(buf).digest('hex') };
}
function listBackups(fs, folder) {
  const dir = path.join(folder, 'backups');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => BACKUP.test(n)).map(name => ({ name, at: timeOf(name) })).sort((a, b) => b.at - a.at);
}
// Which copies stay: the newest KEEP, and the newest of each of the last KEEP days (UTC) that have a copy.
function kept(list) {
  const keep = new Set(list.slice(0, KEEP).map(b => b.name)), days = new Set();
  for (const b of list) { const day = b.name.slice(12, 22); if (days.size >= KEEP) break; if (!days.has(day)) { days.add(day); keep.add(b.name); } }
  return keep;
}
// A copy of the book as it is now, if the newest copy is over an hour old (or `force`); then the rest are let go.
function backup(fs, folder, now = Date.now(), force = false) {
  const file = path.join(folder, BOOK);
  if (!fs.existsSync(file)) return null;
  const list = listBackups(fs, folder);
  if (!force && list.length && now - list[0].at < HOUR) return null;
  const dir = path.join(folder, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  let t = now; while (list.some(b => b.name === backupName(t))) t += 1000; // two copies in one second keep both
  const name = backupName(t);
  fs.copyFileSync(file, path.join(dir, name));
  const all = listBackups(fs, folder), keep = kept(all);
  for (const old of all) if (!keep.has(old.name)) fs.unlinkSync(path.join(dir, old.name));
  return name;
}
function writeAtomic(fs, folder, text, file = path.join(folder, BOOK)) {
  const tmp = file + '.tmp';
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, Buffer.from(text, 'utf8')); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* not made, or already gone */ } throw e; } // a full disk, or Windows refusing the rename
  try { const d = fs.openSync(folder, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* folders cannot be flushed on Windows */ }
  return stampOf(fs, file);
}
// Saves the book. `stamp` is what readBook (or the last save) gave: 'none' for a new book. `force`: a copy first, always.
// Throws when the disk refuses (the window shows it and keeps the change).
function saveBook(fs, folder, text, stamp, now = Date.now(), force = false) {
  if (typeof text !== 'string' || !text) return { error: 'empty' };
  if (stampOf(fs, path.join(folder, BOOK)) !== stamp) return { error: 'changed' };
  fs.mkdirSync(folder, { recursive: true });
  const made = backup(fs, folder, now, !!force);
  return { stamp: writeAtomic(fs, folder, text), backup: made };
}
// Puts a backup in the book's place, after keeping a copy of the book as it is now.
function restoreBackup(fs, folder, name, stamp, now = Date.now()) {
  if (!BACKUP.test(String(name))) return { error: 'bad-name' };
  const from = path.join(folder, 'backups', name);
  if (!fs.existsSync(from)) return { error: 'missing' };
  if (stampOf(fs, path.join(folder, BOOK)) !== stamp) return { error: 'changed' };
  const text = fs.readFileSync(from, 'utf8');
  const kept = backup(fs, folder, now, true);
  return { stamp: writeAtomic(fs, folder, text), backup: kept };
}

// One copy, by its name only (never a path): read, rewritten in place (a deletion at a person's request), or removed.
function backupFile(folder, name) { if (!BACKUP.test(String(name))) throw new Error('bad-name'); return path.join(folder, 'backups', name); }
const readBackup = (fs, folder, name) => fs.readFileSync(backupFile(folder, name), 'utf8');
function replaceBackup(fs, folder, name, text) { const f = backupFile(folder, name); if (!fs.existsSync(f)) throw new Error('missing'); writeAtomic(fs, folder, text, f); return true; }
function deleteBackup(fs, folder, name) { const f = backupFile(folder, name); if (fs.existsSync(f)) fs.unlinkSync(f); return true; }

// The sync program a folder is in ('' for none): inside the folder Windows names for OneDrive, or under a folder named
// as OneDrive, Dropbox, Google Drive or iCloud Drive name theirs. Such a folder is copied online, so the book and its
// exports are not kept there (the privacy policy says the record is not put online).
const SYNCED = [[/^onedrive( - .+)?$/i, 'OneDrive'], [/^dropbox( \(.+\))?$/i, 'Dropbox'], [/^(google drive|my drive)$/i, 'Google Drive'], [/^icloud ?drive$/i, 'iCloud Drive']];
function syncedFolder(p, env = process.env, P = path) {
  const full = P.resolve(String(p || ''));
  for (const k of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const root = env[k]; if (typeof root !== 'string' || !root) continue;
    const r = P.relative(P.resolve(root).toLowerCase(), full.toLowerCase());
    if (r === '' || (!r.startsWith('..') && !P.isAbsolute(r))) return 'OneDrive';
  }
  for (const part of full.split(/[\\/]+/)) for (const [re, name] of SYNCED) if (re.test(part)) return name;
  return '';
}

module.exports = { syncedFolder, BOOK, KEEP, HOUR, readBook, saveBook, backup, listBackups, restoreBackup, stampOf, backupName, readBackup, replaceBackup, deleteBackup };
