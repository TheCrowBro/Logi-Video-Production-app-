#!/usr/bin/env node
// Vdex Buyers smoke test: launches the app (buyers/main.js, under xvfb-run on Linux) with a test folder in place of the
// dialogs and a local licence server in place of vdex.crowmade.app, and goes through what the owner does: set up the
// book, make a gift licence and email it (and the email-program fallback), import a Stripe export, search, export a
// spreadsheet, lock and open again. Checks that buyers' text is never run as HTML, the window has no Node and reaches
// nothing outside the app, and the file on disk is encrypted and saved after every change.
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const codes = require(join(repo, 'desktop/licence-codes.js'));
const Book = require(join(repo, 'buyers/app/book.js'));
let failed = 0;
const ok = (name, cond, extra = '') => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const PASS = 'buyers test passphrase 1';

const dir = mkdtempSync(join(tmpdir(), 'vdex-buyers-app-'));
const keyFile = await codes.createKeyFile({ kid: 1, passphrase: PASS, label: 'test' });
writeFileSync(join(dir, 'key.json'), JSON.stringify(keyFile));
const KEYS = { 1: keyFile.publicKey };

// The licence server, faked: checks the owner's signature as the real one does.
const calls = []; let mailOn = true;
const server = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const send = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.url === '/licence/admin') {
    const note = JSON.parse(body || '{}'), v = await codes.readNote('admin', note, { keys: KEYS, signers: codes.OWNER_KIDS });
    calls.push(v ? v.op : 'unsigned');
    if (!v) return send(403, { error: 'not-signed' });
    if (v.op === 'mail') {
      if (!mailOn) return send(503, { error: 'no-mail' });
      const r = await codes.verifyCode(v.code, { keys: KEYS });
      return send(200, { ok: true, to: r.licence.email, ref: r.licence.ref });
    }
    if (v.op === 'orders') return send(200, { ok: true, orders: [], next: null });
    return send(200, { ok: true, ref: v.ref, computers: [{ tag: 'abc', os: 'Windows', added: '2026-12-01', seen: '2026-12-16' }], swaps: 0, cancelled: null });
  }
  send(404, { error: 'not-found' });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}`;

const launch = () => electron.launch({ args: ['buyers/main.js', '--no-sandbox'], cwd: repo, timeout: 60000,
  env: { ...process.env, NODE_OPTIONS: '', VDEX_BUYERS_TEST_DIR: dir, VDEX_BUYERS_SITE: SITE, VDEX_BUYERS_TEST_KEYS: JSON.stringify(KEYS) } });
let app = await launch();
try {
  let win = await app.firstWindow({ timeout: 60000 });
  const bad = []; const watch = w => { w.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) bad.push(m.text()); }); w.on('pageerror', e => bad.push('pageerror: ' + e.message)); w.on('dialog', d => d.accept()); };
  watch(win);
  await win.waitForSelector('#setup:not([hidden])');
  ok('first start: the set-up asks where the book should live, and says what it holds and to keep it backed up and private', /names, email addresses and licence codes/.test(await win.textContent('#setup')) && /back it up/.test(await win.textContent('#setup')) && /OneDrive/.test(await win.textContent('#setup')) && /don't share it/.test(await win.textContent('#setup')));
  const sec = await win.evaluate(() => ({ require: typeof require, process: typeof process, bridge: Object.keys(window.buyers).sort().join(',') }));
  ok('the window has no Node, only the bridge\'s short list of calls', sec.require === 'undefined' && sec.process === 'undefined' && sec.bridge === 'backups,chooseFolder,chooseKeyFile,deleteBackup,mailto,onFlush,openImport,post,readBackup,readBook,readKeyFile,replaceBackup,restoreBackup,saveExport,showFolder,state,writeBook', JSON.stringify(sec));
  await win.click('#s-folder'); await win.click('#s-key');
  await win.fill('#s-pass', PASS); await win.fill('#s-pass2', PASS);
  await win.click('#s-create');
  await win.waitForSelector('#book:not([hidden])', { timeout: 30000 });
  await win.waitForFunction(() => /Saved/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  ok('the book is made in the chosen folder and saved at once', readdirSync(join(dir, 'book')).includes('vdex-buyers.book'));

  // A gift licence, made and emailed by the server; a name that is markup stays text.
  const evil = '<img src=x onerror="window.__pwned=1">Ann';
  await win.fill('#q', 'nobody'); await win.selectOption('#f-source', 'stripe'); // reset after a make
  await win.click('#b-make');
  const backs = async s => win.locator(`#${s} button.close:visible`).allTextContents();
  ok('the Make screen has a clear way back to the list, at the top and at the bottom', JSON.stringify(await backs('make')) === JSON.stringify(['← Back to the list', '← Back to the list']) && (await win.locator('#make .back-top button.close').isVisible()), JSON.stringify(await backs('make')));
  // A make that fails stays on the Make screen with the reason.
  await win.fill('#m-email', 'not-an-email'); await win.click('#m-only');
  await win.waitForFunction(() => /does not look right/.test(document.getElementById('m-out').textContent), null, { timeout: 15000 });
  ok('a make that fails stays on the Make screen and says why', !(await win.isHidden('#make')) && (await win.isHidden('#book')) && /does not look right/.test(await win.textContent('#status')));
  await win.fill('#m-name', evil); await win.fill('#m-email', 'ann@example.com');
  await win.check('input[name=m-kind][value=gift]');
  await win.click('#m-go');
  await win.waitForFunction(() => /Licence made for/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  const out = await win.textContent('#status');
  ok('Make and email: made, linked for website sign-in, emailed from the licence address (said in the status bar)', /Made ✓/.test(out) && /Linked for website sign-in ✓/.test(out) && /Emailed ✓ Emailed to ann@example.com from licences@vdex\.crowmade\.app/.test(out) && calls.includes('link') && calls.includes('mail'), out);
  ok('after a make the app goes back to the whole list: search cleared, Show back to Everyone, the new licence chosen and shown', (await win.isHidden('#make')) && !(await win.isHidden('#book')) && (await win.inputValue('#q')) === '' && (await win.inputValue('#f-source')) === '' && (await win.locator('#rows tr.sel').count()) === 1 && /Gift licence/.test(await win.textContent('#detail')), `${await win.inputValue('#q')}|${await win.inputValue('#f-source')}`);
  ok('a name with markup is shown as text and never runs', (await win.locator('#rows img').count()) === 0 && (await win.textContent('#rows')).includes('<img src=x') && !(await win.evaluate(() => window.__pwned)));
  ok('…nor in the record\'s page', (await win.locator('#detail img').count()) === 0 && (await win.textContent('#detail h2')).startsWith('<img'));
  mailOn = false;
  await win.click('#detail button:has-text("Email the code")');
  await win.waitForFunction(() => /email program/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const mailto = await app.evaluate(() => global.__buyersLastMail);
  ok('while the server cannot send, the email opens in the owner\'s email program with the code filled in', /^mailto:ann%40example\.com\?subject=A%20Vdex%20licence%20for%20you&body=/.test(mailto || '') && /VDEX-/.test(decodeURIComponent(mailto || '')), String(mailto).slice(0, 80));
  await win.click('#detail button:has-text("Look up")');
  await win.waitForFunction(() => /Active/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  ok('Look up: the licence server\'s answer (active, on 1 of 3 devices) is kept on the record', /Active/.test(await win.textContent('#rows')) && /1 of 3/.test(await win.textContent('#rows')));

  // A Stripe export.
  writeFileSync(join(dir, 'next-import.txt'), join(repo, 'tests/fixtures/buyers/stripe-payments.csv'));
  await win.click('#b-import');
  await win.waitForSelector('#report:not([hidden])', { timeout: 15000 });
  const rep = await win.textContent('#r-lines');
  ok('Import a file: the Stripe export is read and the report says what was new and skipped', /9 read: 8 new, 0 changed, 0 already in the book, 1 skipped/.test(rep) && /not a sale/.test(rep) && !(await win.isHidden('#r-match')) && !/null/.test(rep), rep.slice(0, 160));
  ok('the import report has a clear way back to the list, at the top and at the bottom', (await backs('report')).filter(t => t === '← Back to the list').length === 2);
  await win.click('#report .back-top button.close');
  ok('…and the top one goes back to the list', !(await win.isHidden('#book')) && (await win.isHidden('#report')));
  const count = async q => { await win.fill('#q', q); return win.locator('#rows tr').count(); };
  const code = await win.inputValue('#detail textarea.code');
  ok('search by email, ref and a piece of a code finds the one person', (await count('jane@example')) === 1 && (await count('ch_3Bob')) === 1 && (await count(code.split('-').slice(4, 6).join('-'))) === 1, code.slice(0, 20));
  await count('');

  // Export.
  await win.click('#b-export');
  ok('the export page warns that a CSV is not encrypted', /not encrypted/.test(await win.textContent('#export')));
  await win.click('#e-csv');
  await win.waitForFunction(() => /Saved/.test(document.getElementById('e-out').textContent), null, { timeout: 15000 });
  const csvName = readdirSync(dir).find(f => /^export-vdex-buyers-\d{4}-\d{2}-\d{2}\.csv$/.test(f)), csv = readFileSync(join(dir, csvName), 'utf8');
  ok('the spreadsheet export has every record, a byte-order mark, and formulas kept as text', csv.startsWith('\uFEFF') && csv.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`) && csv.split('\r\n').length >= 10);
  ok('the export page has a clear way back to the list, at the top and at the bottom', (await backs('export')).filter(t => t === '← Back to the list').length === 2);
  await win.click('#export .back-top button.close');

  // Nothing outside the app.
  const before = bad.length; // the refusals below are expected; nothing before them is
  const outside = await win.evaluate(async () => { try { await fetch('https://example.com/'); return 'reached'; } catch { return 'blocked'; } });
  const img = await win.evaluate(() => new Promise(res => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => res('blocked'); i.src = 'https://example.com/x.png'; }));
  ok('the window cannot reach any other address (the policy and the main process both refuse)', outside === 'blocked' && img === 'blocked');
  const nav = await win.evaluate(() => { const w = window.open('https://example.com/'); return w === null; });
  ok('…nor open a window', nav);
  ok('…and the policy itself refused them (a request to another address is never even made)', bad.slice(before).some(m => /connect-src 'none'/.test(m)) && bad.slice(before).some(m => /img-src/.test(m)));
  bad.splice(before);
  const viaSession = await app.evaluate(async ({ session }) => { try { await session.defaultSession.fetch('https://example.com/'); return 'reached'; } catch (e) { return 'blocked: ' + e.message; } });
  ok('…and the app\'s own session cancels any request outside the app (belt and braces behind the policy)', /^blocked/.test(viaSession) && (await app.evaluate(() => (global.__buyersBlocked || []).some(u => u.startsWith('https://example.com/')))), viaSession);

  // On disk: encrypted, no buyer's details.
  const onDisk = readFileSync(join(dir, 'book', 'vdex-buyers.book'), 'utf8');
  ok('the file on disk is the encrypted book, with no buyer\'s name, email or code in it', JSON.parse(onDisk).type === 'vdex-buyers-book' && !/jane@example|ann@example|Jane Doe|VDEX-/.test(onDisk));

  // Lock, then open with the passphrase (which opens the key file too).
  await win.click('#b-lock');
  await win.waitForSelector('#unlock:not([hidden])');
  ok('Lock drops the book: the window asks for the passphrase', (await win.isHidden('#book')) && (await win.isHidden('#top')));
  await win.fill('#u-pass', PASS); await win.click('#u-open');
  await win.waitForSelector('#book:not([hidden])', { timeout: 30000 });
  ok('one passphrase opens the book and the key file', (await win.locator('#rows tr').count()) === 9 && !/without the key/.test(await win.textContent('#status')));
  ok('no errors in the window and nothing refused by its policy', bad.length === 0, bad.join(' | '));

  // Copies before a big change: importing the same file again (nothing new) still keeps a copy from just before it.
  const copies = () => readdirSync(join(dir, 'book', 'backups')).filter(f => f.endsWith('.book'));
  const nCopies = copies().length;
  await win.click('#b-import');
  await win.waitForSelector('#report:not([hidden])', { timeout: 15000 });
  await win.click('#report button.close');
  for (let i = 0; i < 50 && copies().length === nCopies; i++) await new Promise(r => setTimeout(r, 200));
  ok('an import keeps a copy of the book from just before it, even within the hour', nCopies >= 1 && copies().length === nCopies + 1, `${nCopies} then ${copies().length}`);
  const holdsJane = async () => { let n = 0; for (const f of copies()) if ((await Book.unseal(readFileSync(join(dir, 'book', 'backups', f), 'utf8'), PASS)).data.records.some(r => r.email === 'jane@example.com')) n++; return n; };
  ok('…(that copy holds Jane, a buyer from the Stripe file)', (await holdsJane()) >= 1);

  let olderCopy = ''; for (const f of copies()) { const t = readFileSync(join(dir, 'book', 'backups', f), 'utf8'); if ((await Book.unseal(t, PASS)).data.records.some(r => r.email === 'jane@example.com')) olderCopy = t; }
  // A deletion at a person's request, with no deletion secret on the server: the book part is still done, in the
  // book and in every backup copy, and the owner is told the server part is left.
  await win.fill('#q', 'jane@example'); await win.click('#rows tr');
  await win.click('#detail summary:has-text("Delete this person")');
  await win.click('#detail button.danger:has-text("Delete")');
  await win.waitForFunction(() => /^Deleted/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  const delMsg = await win.textContent('#status');
  ok('a deletion with no deletion secret still deletes from the book, and says the server part was not done', /1 record removed from the book/.test(delMsg) && /server part was NOT done/.test(delMsg) && /generator page/.test(delMsg) && (await win.locator('#rows tr').count()) === 0, delMsg);
  await win.fill('#q', '');
  const onDisk2 = await Book.unseal(readFileSync(join(dir, 'book', 'vdex-buyers.book'), 'utf8'), PASS);
  ok('…the saved book no longer has her, and keeps only a scrambled note', !onDisk2.data.records.some(r => r.email === 'jane@example.com') && onDisk2.data.forgotten.length === 1 && !JSON.stringify(onDisk2.data.forgotten).includes('jane@'));
  ok('…and no backup copy has her any more', (await holdsJane()) === 0 && copies().length >= nCopies);
  // A copy kept somewhere else and put back by hand (as from a USB drive) still holds her: restoring it leaves her out.
  writeFileSync(join(dir, 'book', 'backups', 'vdex-buyers-2030-01-01-000000.book'), olderCopy);
  await win.click('#b-about');
  await win.click('#a-backups li >> nth=0 >> button');
  await win.waitForFunction(() => /Backup restored/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  ok('restoring a backup that still holds her does not bring her back', !!olderCopy && !(await win.textContent('#rows')).includes('jane@example.com') && (await win.locator('#rows tr').count()) === 8 && /1 record of people deleted at their request since then left out again/.test(await win.textContent('#status')), await win.textContent('#status'));

  // A save that fails: the book's folder gone (an unplugged drive, a cloud folder offline). Said in red, the change kept.
  renameSync(join(dir, 'book'), join(dir, 'book-away'));
  await win.click('#rows tr >> nth=0');
  await win.fill('#detail textarea[aria-label=Note]', 'Written while the folder was away');
  await win.waitForSelector('#save-error:not([hidden])', { timeout: 15000 });
  ok('a save that fails is said in red, plainly, and the change is kept in the window', /NOT saved/.test(await win.textContent('#save-error')) && /missing/.test(await win.textContent('#save-error')), await win.textContent('#save-error'));
  await win.click('#b-lock');
  ok('…Lock does not throw the unsaved change away', /Not locked/.test(await win.textContent('#status')) && !(await win.isHidden('#book')));
  renameSync(join(dir, 'book-away'), join(dir, 'book'));
  await win.click('#save-retry');
  await win.waitForSelector('#save-error', { state: 'hidden', timeout: 15000 });
  const kept = await Book.unseal(readFileSync(join(dir, 'book', 'vdex-buyers.book'), 'utf8'), PASS);
  ok('…once the folder is back, Try saving again saves it', kept.data.records.some(r => r.note === 'Written while the folder was away'));
  await win.click('#rows tr >> nth=0');
  await win.fill('#detail textarea[aria-label=Note]', 'Saved on close?');
  await app.close();

  // Everything was saved, also the last change just before closing.
  const back = await Book.unseal(readFileSync(join(dir, 'book', 'vdex-buyers.book'), 'utf8'), PASS);
  ok('closing waits for the last save: the book has every record and the last note', back.data.records.length === 8 && back.data.records.some(r => r.note === 'Saved on close?'));

  // A second start goes straight to Open.
  app = await launch(); win = await app.firstWindow({ timeout: 60000 }); watch(win);
  await win.waitForSelector('#unlock:not([hidden])', { timeout: 30000 });
  ok('the next start remembers the folder and asks only for the passphrase', /book/.test(await win.textContent('#u-where')));

  // A free licence from the generator's ledger.csv, with a note: its page shows no stray "null" (no price to name and,
  // before, replaceChildren() wrote that missing part as the text "null").
  await win.fill('#u-pass', PASS); await win.click('#u-open');
  await win.waitForSelector('#book:not([hidden])', { timeout: 30000 });
  const owner = await codes.openKeyFile(keyFile, PASS);
  const fields = { name: 'Grace Hopper', email: 'grace@example.com', comp: true, expires: '', seats: 3, issued: '2026-11-02' };
  const gcode = await codes.signCode(owner.privateKey, owner.kid, fields), gref = (await codes.verifyCode(gcode, { keys: KEYS })).licence.ref;
  writeFileSync(join(dir, 'ledger.csv'), `issued,ref,type,name,email,expires,seats,note,code\r\n2026-11-02,${gref},free,Grace Hopper,grace@example.com,,3,The inventor,${gcode}\r\n`);
  writeFileSync(join(dir, 'next-import.txt'), join(dir, 'ledger.csv'));
  await win.click('#b-import');
  await win.waitForSelector('#report:not([hidden])', { timeout: 15000 });
  ok('a ledger.csv with a free licence and a note is imported (and its report has no stray "null" either)', /1 read: 1 new/.test(await win.textContent('#r-lines')) && !/null/.test(await win.textContent('#r-lines')), await win.textContent('#r-lines'));
  await win.click('#report button.close >> nth=-1');
  await win.fill('#q', 'grace@example'); await win.click('#rows tr');
  const panel = await win.evaluate(() => { const d = document.getElementById('detail'); return { text: d.innerText, nodes: [...d.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent), note: d.querySelector('textarea[aria-label=Note]').value }; });
  ok('its page shows the note and no stray "null" anywhere', panel.note === 'The inventor' && /Free licence/.test(panel.text) && !/null/i.test(panel.text) && panel.nodes.every(t => !t.trim()), JSON.stringify(panel.nodes) + ' ' + (panel.text.match(/.{0,40}null.{0,40}/i) || [''])[0]);
  await app.close();
} catch (e) {
  failed++; console.log('FAIL test crashed — ' + (e && e.stack || e));
  await app.close().catch(() => {});
} finally {
  server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${failed ? 'FAILED' : 'OK'}`);
process.exit(failed ? 1 : 0);
