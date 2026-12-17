// Vdex Buyers: the only calls the window can make to the computer (main.js checks each one's arguments).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = name => (...args) => ipcRenderer.invoke('buyers:' + name, ...args);
contextBridge.exposeInMainWorld('buyers', Object.freeze({
  state: call('state'),
  chooseFolder: call('chooseFolder'),
  readBook: call('readBook'),
  writeBook: call('writeBook'),
  backups: call('backups'),
  restoreBackup: call('restoreBackup'),
  chooseKeyFile: call('chooseKeyFile'),
  readKeyFile: call('readKeyFile'),
  openImport: call('openImport'),
  saveExport: call('saveExport'),
  mailto: call('mailto'),
  showFolder: call('showFolder'),
  post: call('post'),
  // Closing the window: the page finishes its last save, then says so.
  onFlush: fn => { ipcRenderer.on('buyers:flush', async () => { try { await fn(); } finally { ipcRenderer.send('buyers:flushed'); } }); },
}));
