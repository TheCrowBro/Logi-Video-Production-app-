// Vdex Buyers: a save that fails is never lost in silence (review fixes). buyers/app/saver.js runs the window's saves in
// order: a failed one is reported (the window shows it in red and keeps the change), never stops the saves after it, and
// every change waiting on a save is told how it went, even one overtaken by a later change or by a lock. buyers/store.js:
// a write that fails leaves no temporary file; a copy can be forced before a big change (an import, Match with the shop,
// Check all, a deletion); besides the newest 30 copies, the newest copy of each of the last 30 days is kept; and copies
// can be read and rewritten (a deletion at a person's request removes them from the copies too).
const fs = require('fs');
const os = require('os');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

let finished = false;
process.on('exit', () => { if (!finished) console.log('FAIL the spec stopped part way: a save was left waiting for ever'); });
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-buyers-406-'));
  try {
    const store = require(path.join(ROOT, 'buyers/store.js'));
    const Saver = require(path.join(ROOT, 'buyers/app/saver.js'));

    /* ------------------------------ the store ------------------------------ */
    const folder = path.join(dir, 'book');
    const T0 = Date.UTC(2026, 11, 17, 9, 0, 0);
    const s1 = store.saveBook(fs, folder, 'one', 'none', T0);
    // A disk that is full, or Windows refusing the rename (an antivirus or a sync program holding the file).
    const failing = which => new Proxy(fs, { get: (t, k) => (k === which ? () => { const e = new Error(`${which} refused`); e.code = 'EBUSY'; throw e; } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    let thrown = ''; try { store.saveBook(failing('renameSync'), folder, 'two', s1.stamp, T0 + 1000); } catch (e) { thrown = e.code || e.message; }
    ok('a save Windows refuses throws (so the window can say so)…', thrown === 'EBUSY', thrown);
    ok('…leaves no temporary file behind, and the book as it was', !fs.existsSync(path.join(folder, 'vdex-buyers.book.tmp')) && fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8') === 'one');
    thrown = ''; try { store.saveBook(failing('writeSync'), folder, 'two', s1.stamp, T0 + 2000); } catch (e) { thrown = e.code; }
    ok('…and the same when the disk is full while writing', thrown === 'EBUSY' && !fs.existsSync(path.join(folder, 'vdex-buyers.book.tmp')));
    const s2 = store.saveBook(fs, folder, 'two', s1.stamp, T0 + 3000);
    const s3 = store.saveBook(fs, folder, 'three', s2.stamp, T0 + 4000, true);
    ok('a copy can be forced before a big change, even within the hour', !!s3.backup && fs.readFileSync(path.join(folder, 'backups', s3.backup), 'utf8') === 'two', JSON.stringify(s3));
    const n3 = store.listBackups(fs, folder).length, s4 = store.saveBook(fs, folder, 'four', s3.stamp, T0 + 5000, true);
    ok('…twice in a row, each its own copy', !!s4.backup && s4.backup !== s3.backup && store.listBackups(fs, folder).length === n3 + 1);

    // Retention: 60 days of daily use, ten saves an hour apart each day.
    const f2 = path.join(dir, 'daily');
    let st = store.saveBook(fs, f2, 'v', 'none', T0).stamp;
    for (let day = 0; day < 60; day++) for (let h = 0; h < 10; h++) st = store.saveBook(fs, f2, `d${day}h${h}`, st, T0 + day * 86400e3 + h * 61 * 60e3).stamp;
    const list = store.listBackups(fs, f2), days = new Set(list.map(b => b.name.slice(12, 22)));
    ok('the newest 30 copies are kept, and also the newest copy of each of the last 30 days', list.length >= 30 && days.size === 30 && list.length <= 60, `${list.length} copies over ${days.size} days`);
    ok('…so a mistake noticed a week later still has a copy from before it', list.some(b => b.at < T0 + 53 * 86400e3) && list.some(b => b.at < T0 + 40 * 86400e3));

    // Copies can be read and rewritten in place (a deletion at a person's request), and removed.
    const name = s3.backup;
    ok('a copy can be read', store.readBackup(fs, folder, name) === 'two');
    store.replaceBackup(fs, folder, name, 'two, without them');
    ok('…and rewritten in place, through a temporary file', store.readBackup(fs, folder, name) === 'two, without them' && !fs.existsSync(path.join(folder, 'backups', name + '.tmp')));
    store.deleteBackup(fs, folder, name);
    ok('…and removed', !store.listBackups(fs, folder).some(b => b.name === name));
    let bad = ''; try { store.readBackup(fs, folder, '../vdex-buyers.book'); } catch (e) { bad = e.message; }
    ok('…but only one of its own copies, by name (no paths)', bad === 'bad-name');

    // Folders a sync program puts online: refused for the book and for exports (the privacy policy says the record is
    // not put online). On many Windows PCs Documents and Desktop are in OneDrive.
    const env = { OneDrive: 'C:\\Users\\Pat\\OneDrive', OneDriveCommercial: 'C:\\Users\\Pat\\OneDrive - Crowmade', OneDriveConsumer: 'D:\\Sync\\Pats cloud' };
    const win = require('path').win32;
    const synced = p => store.syncedFolder(p, env, win);
    ok('a folder in OneDrive (Documents moved there, or the business one) is named as synced', synced('C:\\Users\\Pat\\OneDrive\\Documents\\Vdex Buyers') === 'OneDrive' && synced('c:\\users\\pat\\onedrive - crowmade\\x') === 'OneDrive' && synced('D:\\Sync\\Pats cloud\\Vdex') === 'OneDrive');
    ok('…and Dropbox, Google Drive and iCloud Drive folders too', synced('D:\\Dropbox\\Vdex') === 'Dropbox' && synced('C:\\Users\\Pat\\Google Drive\\b') === 'Google Drive' && synced('C:\\Users\\Pat\\iCloudDrive\\b') === 'iCloud Drive');
    ok('…but not a folder of the PC\'s own', synced('C:\\Users\\Pat\\Vdex Buyers') === '' && synced('E:\\Backups\\Vdex Buyers') === '' && synced('C:\\Users\\Pat\\OneDriveNotes') === '');

    /* ------------------------------ the saver ------------------------------ */
    // The window's writes, faked: each can be told to fail.
    const writes = [], errors = [];
    let fail = null;
    const saver = Saver.create({ delay: 20, report: e => errors.push(e ? e.message : null), write: async opts => { await tick(5); if (fail) { const e = fail; fail = null; throw e; } writes.push(opts); } });
    const a = saver.save(), b = saver.save();
    const [ra, rb] = await Promise.all([a, b]);
    ok('two changes close together are one write, and both are told it was saved', writes.length === 1 && ra === true && rb === true, JSON.stringify({ ra, rb, writes }));
    fail = new Error('the disk is full');
    const r1 = await saver.save();
    ok('a write that fails is reported, and the change is told it was not saved', r1 === false && errors.includes('the disk is full') && saver.failed && saver.failed.message === 'the disk is full', JSON.stringify(errors));
    const r2 = await saver.save();
    ok('…and does not stop the next save', r2 === true && writes.length === 2 && !saver.failed && errors.at(-1) === null, JSON.stringify(errors));
    fail = new Error('the folder is gone');
    const waiting = saver.save();
    const f1 = await saver.flush();
    ok('a lock or close writes at once: a failure there is reported too', f1 === false && errors.includes('the folder is gone'));
    ok('…and the change waiting for that save is told, not left hanging', (await Promise.race([waiting, tick(500).then(() => 'hung')])) === false);
    const after = await saver.save();
    ok('…and after a failure in a flush, saves still go through', after === true && writes.length === 3);
    const p = saver.save({ force: true }); saver.save();
    await p;
    ok('a forced copy asked for by any change waiting is kept for the write', writes.at(-1).force === true, JSON.stringify(writes.at(-1)));
    await saver.save();
    ok('…and only for that one', writes.at(-1).force === false);
    ok('nothing waiting: flush has nothing to do', (await saver.flush()) === true && writes.length === 5);
    finished = true;
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
