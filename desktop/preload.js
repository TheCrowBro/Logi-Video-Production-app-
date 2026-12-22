// A tiny, explicit bridge for the page: the desktop app's version and update controls, sign-ins in the web browser, the
// licence, outside calendars' files, and whether this copy of the app has Vdex for Organisations switched on. Nothing else from Node.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('vdexDesktop', {
  platform: process.platform,
  // Vdex for Organisations: false in every installer until desktop/org.json says otherwise (desktop/main.js reads it and
  // hands it over as an argument: this script is sandboxed and can read no file). It only lets the page ask the server
  // whether teams are on; nothing shows unless the server says so.
  org: process.argv.includes('--vdex-org'),
  // …and signing in to a team with one's company: its page opens in the web browser, and the answer comes back through the
  // local server → { sso } or { error }: refused, address_taken, replaced, cancelled, timed_out. Not there while they are off.
  ...(process.argv.includes('--vdex-org') ? { companySignIn: url => ipcRenderer.invoke('sso:open', String(url || '')), cancelCompanySignIn: () => ipcRenderer.invoke('sso:cancel') } : {}),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  updateState: () => ipcRenderer.invoke('updates:state'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  openDownload: () => ipcRenderer.invoke('updates:open'),
  onStatus: cb => { const fn = (_e, s) => cb(s); ipcRenderer.on('updates:status', fn); return () => ipcRenderer.removeListener('updates:status', fn); },
  // Sign-ins open in the web browser; the answer comes back through the local server.
  openSignIn: url => ipcRenderer.invoke('signin:open', url),
  googleSignIn: opts => ipcRenderer.invoke('signin:google', opts),
  icloudSignIn: opts => ipcRenderer.invoke('signin:icloud', opts),
  // An outside calendar's file, fetched by the app itself (desktop/ical-fetch.js): → { ok, text } or { error }.
  fetchCalendar: url => ipcRenderer.invoke('ical:fetch', String(url || '')),
  // The licence: trial, code, and this computer's place on it (desktop/licence.js).
  licence: {
    state: () => ipcRenderer.invoke('licence:state'),
    enter: (code, opts) => ipcRenderer.invoke('licence:enter', String(code || ''), opts && typeof opts.release === 'string' ? { release: opts.release } : {}),
    recheck: () => ipcRenderer.invoke('licence:recheck'),
    release: () => ipcRenderer.invoke('licence:release'),
    code: () => ipcRenderer.invoke('licence:code'),
    buy: () => ipcRenderer.invoke('licence:buy'),
    localPrice: () => ipcRenderer.invoke('licence:price'),
    onChange: cb => { const fn = (_e, s) => cb(s); ipcRenderer.on('licence:changed', fn); return () => ipcRenderer.removeListener('licence:changed', fn); },
  },
});
