// Vdex Buyers: the Vdex publisher's buyer book, an app for the owner's own computer (Windows). Main process.
//
// One window, locked down: its page runs sandboxed with no Node, loads only the app's own files (a strict Content
// Security Policy in app/index.html, and every other request cancelled here), may open no other window or page and is
// given no permission. It talks to the computer only through the short list of calls in preload.js, each checked here,
// and to the licence server only through `post`, which reaches two addresses at vdex.crowmade.app and nothing else.
// No updates, no reports, nothing sent anywhere else. One copy runs at a time (two would write over each other).
//
// Settings (not personal data) are kept in the app's own folder: where the book is, and where the owner's licence key
// file is (it is read from there each time, never copied). The book itself is in the folder the owner chose
// (store.js saves it).
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, session, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const { readImport } = require('./unzip');

const SITE = 'https://vdex.crowmade.app';
const ROUTES = ['/licence/admin', '/licence/owner/forget'];
// Tests only, and never in the installed app: a folder standing in for the dialogs, and a local licence server.
const TEST = !app.isPackaged && process.env.VDEX_BUYERS_TEST_DIR ? path.resolve(process.env.VDEX_BUYERS_TEST_DIR) : '';
const site = () => (!app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.VDEX_BUYERS_SITE || '') ? process.env.VDEX_BUYERS_SITE : SITE);
if (TEST) app.setPath('userData', path.join(TEST, 'userdata'));
// …and the public keys of the test's own owner key in place of those built into Vdex (tests only).
const testKeys = () => { if (!TEST || !process.env.VDEX_BUYERS_TEST_KEYS) return null; try { return JSON.parse(process.env.VDEX_BUYERS_TEST_KEYS); } catch { return null; } };
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const APP_DIR = path.join(__dirname, 'app');
const ICON = path.join(__dirname, 'build', 'icon.png');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function settings() { try { const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } }
function saveSettings(patch) { const s = { ...settings(), ...patch }; fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); return s; }
const folder = () => { const f = settings().folder; return typeof f === 'string' && path.isAbsolute(f) ? f : ''; };
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

let win = null, flushed = false;
const str = (v, max) => typeof v === 'string' && v.length <= max;

/* ------------------------------ the calls ------------------------------ */
async function pickFolder() {
  if (TEST) return path.join(TEST, 'book');
  const r = await dialog.showOpenDialog(win, { title: 'Where should your buyer book live?', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? '' : r.filePaths[0];
}
async function pickFile(title, filters, testName) {
  if (TEST) { const f = path.join(TEST, testName); return fs.existsSync(f) ? (testName.endsWith('.txt') ? fs.readFileSync(f, 'utf8').trim() : f) : ''; }
  const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters });
  return r.canceled || !r.filePaths[0] ? '' : r.filePaths[0];
}
const handlers = {
  state: () => ({ keys: testKeys(), version: app.getVersion(), folder: folder(), bookExists: !!folder() && fs.existsSync(path.join(folder(), store.BOOK)), keyFile: settings().keyFile ? path.basename(settings().keyFile) : '', platform: process.platform }),
  async chooseFolder() {
    const f = await pickFolder(); if (!f) return { canceled: true };
    // Not inside the app's own install folder (replaced at each update) nor the temporary folder (emptied by Windows).
    if (inside(f, path.dirname(app.getPath('exe'))) || (!TEST && inside(f, os.tmpdir()))) return { error: 'That folder is cleared by Windows or by updates. Choose a folder of your own, such as C:\\Users\\<you>\\Vdex Buyers.' };
    const sync = store.syncedFolder(f);
    if (sync) return { error: `That folder is in ${sync}, which copies it online. Buyers' details stay on this PC only: choose a folder outside ${sync}, such as C:\\Users\\<you>\\Vdex Buyers, and back it up to a USB drive you keep safe.` };
    fs.mkdirSync(f, { recursive: true });
    saveSettings({ folder: f });
    return { folder: f, bookExists: fs.existsSync(path.join(f, store.BOOK)) };
  },
  readBook: () => (folder() ? store.readBook(fs, folder()) : null),
  // Throws when the disk refuses (full, or the file held by another program): the window says so and keeps the change.
  writeBook: (text, stamp, opts) => {
    if (!folder()) return { error: 'no-folder' };
    if (!str(text, 200e6) || !str(stamp, 100)) return { error: 'bad' };
    if (!/^\{"type":"vdex-buyers-book"/.test(text)) return { error: 'bad' }; // only ever an encrypted book
    return store.saveBook(fs, folder(), text, stamp, Date.now(), !!(opts && opts.force === true));
  },
  backups: () => (folder() ? store.listBackups(fs, folder()) : []),
  // The copies, by name only: read, rewritten (only ever as an encrypted book) or removed, for a deletion at a person's
  // request, which takes them out of every copy too.
  readBackup: name => (folder() && str(name, 100) ? store.readBackup(fs, folder(), name) : null),
  replaceBackup: (name, text) => (folder() && str(name, 100) && str(text, 200e6) && /^\{"type":"vdex-buyers-book"/.test(text) ? store.replaceBackup(fs, folder(), name, text) : false),
  deleteBackup: name => (folder() && str(name, 100) ? store.deleteBackup(fs, folder(), name) : false),
  restoreBackup: (name, stamp) => (folder() && str(name, 100) && str(stamp, 100) ? store.restoreBackup(fs, folder(), name, stamp) : { error: 'bad' }),
  async chooseKeyFile() {
    const f = await pickFile('Your licence key file (vdex-licence-key-1.json)', [{ name: 'Vdex licence key', extensions: ['json'] }], 'key.json');
    if (!f) return { canceled: true };
    let k = null; try { k = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { k = null; }
    if (!k || k.type !== 'vdex-licence-signing-key') return { error: 'That is not a Vdex licence key file.' };
    saveSettings({ keyFile: f });
    return { name: path.basename(f), kid: k.kid };
  },
  readKeyFile: () => { const f = settings().keyFile; try { return f ? fs.readFileSync(f, 'utf8') : null; } catch { return null; } },
  async openImport() {
    const f = await pickFile('Import a file', [{ name: 'Exports', extensions: ['csv', 'zip', 'txt'] }], 'next-import.txt');
    if (!f) return { canceled: true };
    const size = fs.statSync(f).size; if (size > 20 * 1024 * 1024) return { error: 'This file is too large (over 20 MB).' };
    try { return { name: path.basename(f), ...readImport(fs.readFileSync(f)) }; } catch (e) { return { error: e.message }; }
  },
  async saveExport(name, text) {
    if (!str(name, 100) || !/^[\w .-]+\.csv$/.test(name) || !str(text, 200e6)) return { error: 'bad' };
    let f;
    if (TEST) f = path.join(TEST, 'export-' + name);
    else { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(folder() || app.getPath('documents'), name), filters: [{ name: 'CSV', extensions: ['csv'] }] }); if (r.canceled || !r.filePath) return { canceled: true }; f = r.filePath; }
    const sync = store.syncedFolder(f); // an export is not encrypted: never into a folder that is copied online
    if (sync) return { error: `That folder is in ${sync}, which copies it online. Save the export outside ${sync} (your book's folder is a good place).` };
    fs.writeFileSync(f, text, 'utf8');
    return { saved: path.basename(f) };
  },
  // The way it worked before the server could send: the owner's own email program, with the text filled in.
  mailto: (to, subject, body) => {
    if (!str(to, 254) || !/^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(to) || !str(subject, 200) || !str(body, 2000)) return false;
    const url = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    if (TEST) { global.__buyersLastMail = url; return true; }
    shell.openExternal(url); return true;
  },
  showFolder: () => { if (!folder()) return false; if (TEST) { global.__buyersShown = folder(); return true; } shell.openPath(folder()); return true; },
  // The licence server: two addresses, JSON in and out, nothing else.
  async post(route, body) {
    if (!ROUTES.includes(route) || !body || typeof body !== 'object') return { status: 0, body: { error: 'bad' } };
    const text = JSON.stringify(body); if (text.length > 16000) return { status: 0, body: { error: 'bad' } };
    try {
      const r = await fetch(site() + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text, signal: AbortSignal.timeout(20000) });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } catch { return { status: 0, body: { error: 'offline' } }; }
  },
};
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle('buyers:' + name, (e, ...args) => {
    if (!win || e.sender !== win.webContents || !e.senderFrame || e.senderFrame !== win.webContents.mainFrame) throw new Error('refused');
    return fn(...args);
  });
}
// The page's last save done. If it failed, the owner is asked before the change is lost with the window.
let closeTimer = null;
ipcMain.on('buyers:flushed', (e, saved) => {
  if (!win || e.sender !== win.webContents) return;
  clearTimeout(closeTimer);
  if (saved === false && !TEST && dialog.showMessageBoxSync(win, { type: 'warning', title: 'Vdex Buyers', message: 'Your last change is not saved.', detail: 'The book could not be written (see the red note in the window). Close anyway and lose that change?', buttons: ['Stay open', 'Close and lose it'], defaultId: 0, cancelId: 0 }) === 0) return;
  flushed = true; win.close();
});

/* ------------------------------ locked down ------------------------------ */
function lockDown() {
  const ses = session.defaultSession;
  ses.setSpellCheckerEnabled(false); // and nothing downloaded for it (Chromium fetches dictionaries on Linux)
  if (process.platform === 'linux') ses.setSpellCheckerLanguages([]);
  // Nothing but writing to the clipboard (Copy the code).
  const allowed = p => p === 'clipboard-sanitized-write';
  ses.setPermissionRequestHandler((c, p, cb) => cb(allowed(p)));
  ses.setPermissionCheckHandler((c, p) => allowed(p));
  // Only the app's own files; any other request (another site, another folder) is cancelled.
  ses.webRequest.onBeforeRequest((d, cb) => {
    let allow = false;
    try { const u = new URL(d.url); allow = (u.protocol === 'file:' && inside(path.normalize(decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, '$1'))), APP_DIR)) || (!app.isPackaged && u.protocol === 'devtools:'); } catch { allow = false; }
    if (!allow) global.__buyersBlocked = (global.__buyersBlocked || []).concat(d.url.slice(0, 200));
    cb({ cancel: !allow });
  });
  app.on('web-contents-created', (e, contents) => {
    contents.on('will-navigate', ev => ev.preventDefault());
    contents.on('will-redirect', ev => ev.preventDefault());
    contents.on('will-attach-webview', ev => ev.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
  const view = [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'reload' }, { role: 'toggleDevTools' }])];
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit', label: 'Close Vdex Buyers' }] }]), { role: 'editMenu' }, { label: 'View', submenu: view }]));
}

function open() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 760, minHeight: 520, title: 'Vdex Buyers', backgroundColor: '#14110f', show: false,
    ...(fs.existsSync(ICON) ? { icon: ICON } : {}), // the installed app's window takes the icon built into its .exe
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, devTools: !app.isPackaged },
  });
  win.once('ready-to-show', () => win.show());
  // Every change is saved at once; closing waits (up to 5 seconds) for the page to finish its last save.
  win.on('close', e => {
    if (flushed || win.webContents.isDestroyed()) return;
    e.preventDefault(); win.webContents.send('buyers:flush');
    closeTimer = setTimeout(() => { flushed = true; if (win && !win.isDestroyed()) win.close(); }, 5000);
  });
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(APP_DIR, 'index.html'));
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { lockDown(); open(); });
app.on('window-all-closed', () => app.quit());
