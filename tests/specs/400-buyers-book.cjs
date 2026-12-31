// Vdex Buyers: the book file. Encrypted with the owner's passphrase (buyers/app/book.js: a new IV at every save, the
// salt bound in, a wrong passphrase or a changed byte refused), and saved so nothing is ever lost (buyers/store.js:
// written to a temporary file then renamed over the book, a dated backup at most once an hour with the newest 30 kept,
// and a book changed by something else since it was read never overwritten).
const fs = require('fs');
const os = require('os');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-buyers-400-'));
  try {
    const Book = require(path.join(ROOT, 'buyers/app/book.js'));
    const store = require(path.join(ROOT, 'buyers/store.js'));
    const PASS = 'correct horse battery staple';

    /* ---------------------------- encryption ---------------------------- */
    const book = Book.emptyBook();
    Book.addRecord(book, { source: 'free', name: 'Jane Doe', email: 'jane@example.com', ref: '1:42', code: 'VDEX-ABCDE' }, 'Made here');
    const lock = await Book.newLock(PASS);
    const text = await Book.seal(lock, book), file = JSON.parse(text);
    ok('the file says what it is and how it is locked (PBKDF2-SHA-256, 600 000 rounds, AES-GCM)', file.type === 'vdex-buyers-book' && file.version === 1 && file.kdf.name === 'PBKDF2' && file.kdf.hash === 'SHA-256' && file.kdf.iterations === 600000 && file.cipher.name === 'AES-GCM' && Book.b64u.dec(file.cipher.iv).length === 12 && Book.b64u.dec(file.kdf.salt).length === 16);
    ok('nothing about the buyers can be read in the file', !/jane@example\.com|Jane Doe|VDEX-ABCDE|"1:42"/.test(text));
    const back = await Book.unseal(text, PASS);
    ok('the right passphrase opens it, with everything in it', back.data.records.length === 1 && back.data.records[0].email === 'jane@example.com' && back.data.records[0].code === 'VDEX-ABCDE');
    let wrong = ''; try { await Book.unseal(text, 'not the passphrase at all'); } catch (e) { wrong = e.message; }
    ok('a wrong passphrase is refused, plainly', wrong === 'Wrong passphrase, or the book is damaged', wrong);
    let short = ''; try { await Book.newLock('short'); } catch (e) { short = e.message; }
    ok('a passphrase under 12 characters is refused, as for the key file', /at least 12/.test(short));
    const flip = s => { const b = Book.b64u.dec(s); b[5] ^= 1; return Book.b64u.enc(b); };
    let damaged = ''; try { await Book.unseal(JSON.stringify({ ...file, data: flip(file.data) }), PASS); } catch (e) { damaged = e.message; }
    ok('one changed byte in the data is refused', /damaged/.test(damaged));
    let ivBad = ''; try { await Book.unseal(JSON.stringify({ ...file, cipher: { ...file.cipher, iv: flip(file.cipher.iv) } }), PASS); } catch (e) { ivBad = e.message; }
    ok('a changed IV is refused', /damaged/.test(ivBad));
    // The salt is bound in as additional data: the same key with another salt written in the file does not open it.
    const other = { ...lock, salt: Book.b64u.enc(new Uint8Array(16)) };
    const sealedOther = JSON.parse(await Book.seal(other, book));
    let saltBad = ''; try { await Book.unseal(JSON.stringify({ ...sealedOther, kdf: { ...sealedOther.kdf, salt: file.kdf.salt } }), PASS); } catch (e) { saltBad = e.message; }
    ok('the salt is bound into the encryption: data sealed under another salt is refused', /damaged/.test(saltBad), saltBad);
    const t2 = JSON.parse(await Book.seal(back.lock, back.data));
    ok('each save has a new IV (and so different bytes), with the same salt', t2.cipher.iv !== file.cipher.iv && t2.data !== file.data && t2.kdf.salt === file.kdf.salt);
    ok('…and the reopened lock saves a book the passphrase still opens', (await Book.unseal(JSON.stringify(t2), PASS)).data.records.length === 1);
    let weak = ''; try { await Book.unseal(JSON.stringify({ ...file, kdf: { ...file.kdf, iterations: 1000 } }), PASS); } catch (e) { weak = e.message; }
    ok('a file claiming a weak lock (1000 rounds) is not opened', /not one Vdex Buyers makes/.test(weak));
    let notBook = ''; try { await Book.unseal('{"type":"vdex-licence-signing-key"}', PASS); } catch (e) { notBook = e.message; }
    ok('another kind of file is named as not a book', notBook === 'This is not a Vdex Buyers book');

    /* ------------------------------ saving ------------------------------ */
    const calls = [];
    const watched = new Proxy(fs, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push([k, ...a.map(x => (typeof x === 'string' ? path.basename(x) : typeof x))]); return t[k](...a); } : t[k]) });
    const folder = path.join(dir, 'My Book');
    const T0 = Date.UTC(2026, 11, 17, 9, 0, 0);
    ok('a folder with no book reads as none', store.readBook(fs, folder) === null);
    const s1 = store.saveBook(watched, folder, 'one', 'none', T0);
    ok('the first save writes the book', s1.stamp && fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8') === 'one' && !s1.backup);
    const order = calls.map(c => c[0] + ':' + (c[1] || '')).filter(c => /^(openSync|writeSync|fsyncSync|renameSync):/.test(c));
    const iOpen = order.indexOf('openSync:vdex-buyers.book.tmp'), iSync = order.indexOf('fsyncSync:number'), iRename = order.indexOf('renameSync:vdex-buyers.book.tmp');
    ok('…by writing a temporary file, flushing it to disk, then renaming it over the book', iOpen >= 0 && iSync > iOpen && iRename > iSync && !calls.some(c => c[0] === 'writeFileSync' && c[1] === 'vdex-buyers.book'), order.join(' '));
    ok('…and leaves no temporary file behind', !fs.existsSync(path.join(folder, 'vdex-buyers.book.tmp')));
    const r1 = store.readBook(fs, folder);
    ok('reading gives the text and the stamp the save gave', r1.text === 'one' && r1.stamp === s1.stamp);
    const s2 = store.saveBook(fs, folder, 'two', s1.stamp, T0 + 60e3);
    ok('the next save makes a dated backup of the book as it was', s2.backup === 'vdex-buyers-2026-12-17-090100.book' && fs.readFileSync(path.join(folder, 'backups', s2.backup), 'utf8') === 'one');
    const s3 = store.saveBook(fs, folder, 'three', s2.stamp, T0 + 30 * 60e3);
    ok('within the hour, saves make no more backups', !s3.backup && store.listBackups(fs, folder).length === 1);
    const s4 = store.saveBook(fs, folder, 'four', s3.stamp, T0 + 62 * 60e3);
    ok('…after an hour, another one', s4.backup && store.listBackups(fs, folder).length === 2);
    const stale = store.saveBook(fs, folder, 'lost?', s3.stamp, T0 + 63 * 60e3);
    ok('a save with an old stamp is refused as changed, and the book is untouched', stale.error === 'changed' && fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8') === 'four');
    fs.writeFileSync(path.join(folder, 'vdex-buyers.book'), 'changed by a sync program');
    ok('a book changed on disk by something else is never overwritten', store.saveBook(fs, folder, 'five', s4.stamp, T0 + 64 * 60e3).error === 'changed');
    const s5 = store.saveBook(fs, folder, 'five', store.readBook(fs, folder).stamp, T0 + 65 * 60e3);
    ok('…once read again, it saves', !!s5.stamp && fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8') === 'five');
    let st = s5.stamp;
    for (let i = 0; i < 40; i++) st = store.saveBook(fs, folder, 'v' + i, st, T0 + (70 + i * 61) * 60e3).stamp;
    const list = store.listBackups(fs, folder);
    ok('only the newest 30 backups are kept, newest first', list.length === 30 && list[0].at > list[29].at && fs.readdirSync(path.join(folder, 'backups')).length === 30, String(list.length));
    ok('…and the oldest ones are the ones removed', !list.some(b => b.name === s2.backup));
    const pick = list[5];
    const before = fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8');
    const rs = store.restoreBackup(fs, folder, pick.name, st, T0 + 9999 * 60e3);
    ok('restoring a backup puts it in the book\'s place', !!rs.stamp && fs.readFileSync(path.join(folder, 'vdex-buyers.book'), 'utf8') === fs.readFileSync(path.join(folder, 'backups', pick.name), 'utf8'));
    ok('…after keeping a copy of the book as it was', !!rs.backup && fs.readFileSync(path.join(folder, 'backups', rs.backup), 'utf8') === before);
    ok('a backup name that is not one of ours, or a path, is refused', store.restoreBackup(fs, folder, '../../etc/passwd', rs.stamp).error === 'bad-name' && store.restoreBackup(fs, folder, 'vdex-buyers-2026-12-17-090100.book/../x', rs.stamp).error === 'bad-name');
    ok('a restore over a book changed since it was read is refused', store.restoreBackup(fs, folder, pick.name, 'stale').error === 'changed');
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
