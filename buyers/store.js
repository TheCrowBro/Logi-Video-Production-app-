// Vdex Buyers: the book's file on disk (main process). Every change is saved at once: written to a temporary file,
// flushed, then renamed over the book, so a crash or a power cut leaves either the old book or the new one, never half
// of one. Before a save, a dated copy goes into backups/ if the newest is more than an hour old (the newest 30 are
// kept). A book changed by something else since it was read (a restored backup, a sync program, a second copy of the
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
// A copy of the book as it is now, if the newest copy is over an hour old (or `force`); then only the newest 30 stay.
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
  for (const old of listBackups(fs, folder).slice(KEEP)) fs.unlinkSync(path.join(dir, old.name));
  return name;
}
function writeAtomic(fs, folder, text) {
  const file = path.join(folder, BOOK), tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, Buffer.from(text, 'utf8')); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  try { const d = fs.openSync(folder, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* folders cannot be flushed on Windows */ }
  return stampOf(fs, file);
}
// Saves the book. `stamp` is what readBook (or the last save) gave: 'none' for a new book.
function saveBook(fs, folder, text, stamp, now = Date.now()) {
  if (typeof text !== 'string' || !text) return { error: 'empty' };
  if (stampOf(fs, path.join(folder, BOOK)) !== stamp) return { error: 'changed' };
  fs.mkdirSync(folder, { recursive: true });
  const made = backup(fs, folder, now);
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

module.exports = { BOOK, KEEP, HOUR, readBook, saveBook, backup, listBackups, restoreBackup, stampOf, backupName };
