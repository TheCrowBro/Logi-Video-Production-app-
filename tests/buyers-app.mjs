#!/usr/bin/env node
// Vdex Buyers smoke test: launches the app (buyers/main.js, under xvfb-run on Linux) with a test folder in place of the
// dialogs and a local licence server in place of vdex.crowmade.app, and goes through what the owner does: set up the
// book, make a gift licence and email it (and the email-program fallback), import a Stripe export, search, export a
// spreadsheet, lock and open again. Checks that buyers' text is never run as HTML, the window has no Node and reaches
// nothing outside the app, and the file on disk is encrypted and saved after every change.
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
  ok('first start: the set-up asks where the book should live, and says what it holds and to keep it backed up and private', /names, email addresses and licence codes/.test(await win.textContent('#setup')) && /backed up/.test(await win.textContent('#setup')) && /don't share it/.test(await win.textContent('#setup')));
  const sec = await win.evaluate(() => ({ require: typeof require, process: typeof process, bridge: Object.keys(window.buyers).sort().join(',') }));
  ok('the window has no Node, only the bridge\'s short list of calls', sec.require === 'undefined' && sec.process === 'undefined' && sec.bridge === 'backups,chooseFolder,chooseKeyFile,mailto,onFlush,openImport,post,readBook,readKeyFile,restoreBackup,saveExport,showFolder,state,writeBook', JSON.stringify(sec));
  await win.click('#s-folder'); await win.click('#s-key');
  await win.fill('#s-pass', PASS); await win.fill('#s-pass2', PASS);
  await win.click('#s-create');
  await win.waitForSelector('#book:not([hidden])', { timeout: 30000 });
  await win.waitForFunction(() => /Saved/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  ok('the book is made in the chosen folder and saved at once', readdirSync(join(dir, 'book')).includes('vdex-buyers.book'));

  // A gift licence, made and emailed by the server; a name that is markup stays text.
  const evil = '<img src=x onerror="window.__pwned=1">Ann';
  await win.click('#b-make');
  await win.fill('#m-name', evil); await win.fill('#m-email', 'ann@example.com');
  await win.check('input[name=m-kind][value=gift]');
  await win.click('#m-go');
  await win.waitForFunction(() => /Emailed ✓/.test(document.getElementById('m-out').textContent), null, { timeout: 30000 });
  const out = await win.textContent('#m-out');
  ok('Make and email: made, linked for website sign-in, emailed from the licence address', /Made ✓/.test(out) && /Linked for website sign-in ✓/.test(out) && /Emailed ✓ Emailed to ann@example.com from licences@vdex\.crowmade\.app/.test(out) && calls.includes('link') && calls.includes('mail'), out);
  await win.click('#make button.close');
  ok('a name with markup is shown as text and never runs', (await win.locator('#rows img').count()) === 0 && (await win.textContent('#rows')).includes('<img src=x') && !(await win.evaluate(() => window.__pwned)));
  await win.click('#rows tr');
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
  ok('Import a file: the Stripe export is read and the report says what was new and skipped', /9 read: 8 new, 0 changed, 0 already in the book, 1 skipped/.test(rep) && /not a sale/.test(rep) && !(await win.isHidden('#r-match')), rep.slice(0, 160));
  await win.click('#report button.close');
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
  await win.click('#export button.close');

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
  await win.click('#rows tr >> nth=0');
  await win.fill('#detail textarea[aria-label=Note]', 'Saved on close?');
  await app.close();

  // Everything was saved, also the last change just before closing.
  const back = await Book.unseal(readFileSync(join(dir, 'book', 'vdex-buyers.book'), 'utf8'), PASS);
  ok('closing waits for the last save: the book has every record and the last note', back.data.records.length === 9 && back.data.records.some(r => r.note === 'Saved on close?'));

  // A second start goes straight to Open.
  app = await launch(); win = await app.firstWindow({ timeout: 60000 }); watch(win);
  await win.waitForSelector('#unlock:not([hidden])', { timeout: 30000 });
  ok('the next start remembers the folder and asks only for the passphrase', /book/.test(await win.textContent('#u-where')));
  await app.close();
} catch (e) {
  failed++; console.log('FAIL test crashed — ' + (e && e.stack || e));
  await app.close().catch(() => {});
} finally {
  server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${failed ? 'FAILED' : 'OK'}`);
process.exit(failed ? 1 : 0);
