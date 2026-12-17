// Vdex Buyers (buyers/), how it is built: the window locked down (sandboxed, no Node, a strict Content Security Policy
// that loads nothing from outside the app and connects nowhere), buyers' text never put in as HTML, the bridge's short
// list of calls, the licence server reached only at its two owner addresses, test hooks that only work outside the
// installed app, the vendored code library and keys current, and the installer's settings. The app is run end to end by
// tests/buyers-app.mjs (xvfb-run -a npm run test:buyers).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

try {
  const main = read('buyers/main.js'), preload = read('buyers/preload.js'), html = read('buyers/app/index.html'), pkg = JSON.parse(read('buyers/package.json'));
  const web = (main.match(/webPreferences:\s*\{([^}]*)\}/) || [])[1] || '';
  ok('the window is sandboxed, isolated and has no Node', /contextIsolation: true/.test(web) && /nodeIntegration: false/.test(web) && /sandbox: true/.test(web) && /webSecurity: true/.test(web) && !/nodeIntegrationInSubFrames|webviewTag: true|allowRunningInsecureContent/.test(main), web);
  ok('its developer tools only outside the installed app', /devTools: !app\.isPackaged/.test(web));
  const csp = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/) || [])[1];
  ok('the page\'s policy: scripts and styles only from the app, no connections, no frames, no forms', csp === "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'", csp);
  ok('…so no inline script or style in the page', !/<script(?![^>]*\ssrc=)[^>]*>/.test(html) && !/\sstyle=|<style|\son[a-z]+=/.test(html));
  const appJs = fs.readdirSync(path.join(ROOT, 'buyers/app')).filter(f => f.endsWith('.js')).map(f => ['buyers/app/' + f, read('buyers/app/' + f)]);
  const own = [...appJs, ['buyers/main.js', main], ['buyers/preload.js', preload], ['buyers/store.js', read('buyers/store.js')], ['buyers/unzip.js', read('buyers/unzip.js')]];
  const risky = own.filter(([, s]) => /\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(|setTimeout\(\s*['"`]/.test(s)).map(([f]) => f);
  ok('buyers\' text is never put in as HTML, and nothing is run from text (no innerHTML, eval, new Function…)', appJs.length >= 4 && risky.length === 0, risky.join(', '));
  const exposed = [...preload.matchAll(/^\s{2}(\w+):/gm)].map(m => m[1]).sort().join(',');
  ok('the bridge is exactly the short list of calls, each checked in the main process', exposed === 'backups,chooseFolder,chooseKeyFile,deleteBackup,mailto,onFlush,openImport,post,readBackup,readBook,readKeyFile,replaceBackup,restoreBackup,saveExport,showFolder,state,writeBook' && /contextBridge\.exposeInMainWorld\('buyers', Object\.freeze\(/.test(preload), exposed);
  ok('…answered only for the app\'s own window and frame', /e\.sender !== win\.webContents/.test(main) && /e\.senderFrame !== win\.webContents\.mainFrame/.test(main));
  ok('the licence server is reached only at vdex.crowmade.app, at its two owner addresses', /const SITE = 'https:\/\/vdex\.crowmade\.app';/.test(main) && /const ROUTES = \['\/licence\/admin', '\/licence\/owner\/forget'\];/.test(main) && /if \(!ROUTES\.includes\(route\)/.test(main) && (main.match(/fetch\(/g) || []).length === 1);
  ok('test hooks (a folder for the dialogs, a local server, test keys) work only outside the installed app', /const TEST = !app\.isPackaged && process\.env\.VDEX_BUYERS_TEST_DIR/.test(main) && /!app\.isPackaged && \/\^http:\\\/\\\/127\\\.0\\\.0\\\.1:\\d\+\$\/\.test\(process\.env\.VDEX_BUYERS_SITE/.test(main) && /if \(!TEST \|\| !process\.env\.VDEX_BUYERS_TEST_KEYS\) return null/.test(main));
  ok('every other request is cancelled, every permission but writing the clipboard refused, no other window or page', /webRequest\.onBeforeRequest/.test(main) && /cb\(\{ cancel: !allow \}\)/.test(main) && /p === 'clipboard-sanitized-write'/.test(main) && /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/.test(main) && /will-navigate', ev => ev\.preventDefault\(\)/.test(main) && /will-attach-webview/.test(main));
  ok('the spell checker is off and downloads nothing (Chromium fetches its dictionaries from Google on Linux)', /setSpellCheckerEnabled\(false\)/.test(main) && /setSpellCheckerLanguages\(\[\]\)/.test(main) && /spellcheck: false/.test(web));
  ok('one copy at a time, and no updates, reports or crash reporter', /requestSingleInstanceLock/.test(main) && !/autoUpdater|crashReporter|electron-updater|telemetry/i.test(main));
  ok('a book folder or an export in OneDrive, Dropbox, Google Drive or iCloud Drive is refused (the record is not put online)', (main.match(/const sync = store\.syncedFolder\(f\);[^\n]*\n\s+if \(sync\) return \{ error: `That folder is in \$\{sync\}, which copies it online\./g) || []).length === 2 && /defaultPath: path\.join\(folder\(\) \|\| app\.getPath\('documents'\), name\)/.test(main));
  ok('a backup copy is rewritten only ever as an encrypted book', /replaceBackup: \(name, text\) => \(folder\(\) && str\(name, 100\) && str\(text, 200e6\) && \/\^\\\{"type":"vdex-buyers-book"\/\.test\(text\)/.test(main));
  ok('closing with an unsaved change asks first', /saved === false && !TEST && dialog\.showMessageBoxSync/.test(main) && /ipcRenderer\.send\('buyers:flushed', saved\)/.test(preload));
  ok('only an encrypted book is ever written by the window', /if \(!\/\^\\\{"type":"vdex-buyers-book"\/\.test\(text\)\) return \{ error: 'bad' \}/.test(main));
  let check = ''; try { execFileSync(process.execPath, [path.join(ROOT, 'buyers/build.mjs'), '--check'], { stdio: 'pipe' }); check = 'ok'; } catch (e) { check = String(e.stderr || e.message); }
  ok('the app\'s copies of the licence code library and the built-in keys are current (node buyers/build.mjs)', check === 'ok', check);
  const keysJs = read('buyers/app/vendor/licence-keys.js'), real = JSON.parse(read('desktop/licence-keys.json'));
  ok('…the keys are the ones built into Vdex', keysJs.includes(JSON.stringify(real)));
  const b = pkg.build || {};
  ok('installer: "Vdex Buyers" with its own id, a Start-menu shortcut, installed for the PC (Program Files, which other programs cannot change), the book kept on uninstall', pkg.productName === 'Vdex Buyers' && b.appId === 'app.crowmade.vdex.buyers' && b.nsis.shortcutName === 'Vdex Buyers' && b.nsis.createStartMenuShortcut === true && b.nsis.perMachine === true && b.nsis.deleteAppDataOnUninstall === false && b.win.artifactName === 'Vdex-Buyers-Setup-${version}.${ext}');
  const fz = b.electronFuses || {};
  ok('the app cannot be started as plain Node, given Node options or opened to a debugger, and runs only its own checked files (Electron fuses)', fz.runAsNode === false && fz.enableNodeOptionsEnvironmentVariable === false && fz.enableNodeCliInspectArguments === false && fz.enableEmbeddedAsarIntegrityValidation === true && fz.onlyLoadAppFromAsar === true && b.asar === true, JSON.stringify(fz));
  ok('…holding only the app\'s own files, publishing nowhere, with no dependencies', JSON.stringify(b.files) === JSON.stringify(['main.js', 'preload.js', 'store.js', 'unzip.js', 'package.json', 'app/**']) && b.publish === null && !pkg.dependencies && !pkg.devDependencies);
  const texts = own.map(([, s]) => s).join('\n') + html;
  const addresses = [...new Set((texts.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) || []).map(a => a.toLowerCase()))];
  ok('no email address is written in the app but the licence address and made-up examples', addresses.every(a => a === 'licences@vdex.crowmade.app' || /@example\.(com|net|org)$/.test(a)), addresses.join(', '));
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')), tests = fs.readFileSync(path.join(REPO, '.github/workflows/tests.yml'), 'utf8');
  ok('its smoke test runs with the desktop one whenever buyers/ changes', rootPkg.scripts['test:buyers'] === 'node tests/buyers-app.mjs' && fs.existsSync(path.join(REPO, 'tests/buyers-app.mjs')) && /'buyers\/\*\*'/.test(tests) && /xvfb-run -a npm run test:buyers/.test(tests));
} catch (e) {
  console.log('FAIL spec crashed — ' + (e && e.stack || e));
  process.exitCode = 1;
}
