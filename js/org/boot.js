// Vdex for Organisations: the one module js/app.js imports, and only on a device that is in a team, was told teams
// are on, or was opened by a team's link (docs/organisations-design.md §5.8). It imports nothing and decides what,
// if anything, loads. It does nothing on a page from before teams (no window.logiShell), and it never fails.
const ls = k => { try { return localStorage.getItem(k); } catch { return undefined; } };
const kept = () => { try { return JSON.parse(ls('vdex-org-status')); } catch { return null; } };
const on = s => !!s && (s.mode === 'on' || s.mode === 'beta');
const wait = ms => new Promise(r => setTimeout(r, ms));
const twice = (f, at) => (window.vdexTwice ? window.vdexTwice(f, at) : f()); // prepaint
// GET /org/status, three seconds at most. null: no answer.
async function ask() {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 3000);
  try { const r = await fetch('/org/status', { cache: 'no-store', signal: stop.signal }), b = r.ok ? await r.json() : null; return b && typeof b.mode === 'string' ? b : null; } catch { return null; } finally { clearTimeout(t); }
}
// The app is drawn and nothing is over it (a sheet, a walkthrough, the menu, the lock).
async function clear() { for (;;) { const app = document.getElementById('app'); if (window.logiGo && app && !app.inert) return; await wait(250); } }
// Whether the team's cache is there, without making it (as js/org/idb.js asks).
const cached = () => new Promise(res => {
  let made = false; const r = indexedDB.open('logi-team');
  r.onupgradeneeded = () => { made = true; try { r.transaction.abort(); } catch { /* gone */ } };
  r.onsuccess = () => { try { r.result.close(); } catch { /* closed */ } res(!made); };
  r.onerror = e => { if (e && e.preventDefault) e.preventDefault(); res(false); };
});
// Settings → Account: an element at once, filled when its module has loaded. told(): Settings draws it from now on.
export const told = () => { window.vdexOrg = window.vdexOrg || { account }; };
function account() {
  const el = document.createElement('div'); el.className = 'org-account';
  import('./account.js').then(m => m.draw(el)).catch(() => { el.textContent = 'This part of Vdex could not be loaded. Check the connection and try again.'; });
  return el;
}
// The desktop app is not told by the licence's status answer: it asks, and shows nothing before the answer says
// teams are on (or are in their beta, on a device that has signed in to one). The answer is kept for six hours, and
// one that says anything else takes the kept mark away (so a beta that has ended leaves nothing at the next start).
async function desktop(st) {
  if (on(st) && Date.now() - st.at < 216e5) return st;
  const fresh = ask().then(a => {
    try {
      if (a && (a.mode === 'on' || (a.mode === 'beta' && st && st.mode === 'beta'))) { const now = { mode: a.mode, apps: a.apps === 'on' ? 'on' : 'join', at: Date.now() }; localStorage.setItem('vdex-org-status', JSON.stringify(now)); return now; }
      if (a) { localStorage.removeItem('vdex-org-status'); return null; }
    } catch { /* blocked storage */ }
    return st;
  });
  return on(st) ? st : fresh;
}
const question = () => clear().then(() => import('./first-use.js')).then(m => m.ask()).catch(() => {});

// at: what a link brought, or ''.
async function start(at) {
  const shell = window.logiShell;
  if (ls('logi-space')) {                                    // 1. in a team: its cache is opened, never the network waited for
    told();
    await (await twice(() => import('./shell.js'), at)).resume(at);
    return {};
  }
  let st = kept();
  // The licence's answer never says 'beta', so it never takes a kept one away: that is asked as the desktop app asks.
  if ((window.vdexDesktop && window.vdexDesktop.org) || (st && st.mode === 'beta')) st = await desktop(st);
  if (!on(st)) return {};
  told();                                                    // 3. told that teams are on: Settings draws Account
  // A team that was being started, or a join that was waiting, when Vdex was last closed: carried on beside the start.
  const flow = cached().then(there => there && twice(() => import('./first-use.js'), at).then(m => m.carryOn(at))).catch(() => {});
  // The first-use question: once per device, on its first start, before the set-up walkthrough where js/app.js still
  // holds that back, and when the walkthrough has ended where it had begun already.
  if (!at && ls('vdex-org-asked') === null && ls('logi-tour') === null) {
    if (shell.first) return { flow: question() };
    (async () => { for (let i = 0; i < 7200 && ls('logi-tour') === null; i++) await wait(500); if (ls('logi-tour') && ls('vdex-org-asked') === null && !ls('logi-space')) question(); })();
  }
  return { flow };
}
// 2. A team's link: `join`, `start`, or a join link. Nothing is shown or kept unless the server says teams are on.
async function fromLink(at) {
  const a = await ask(), st = kept(), now = a || (on(st) ? st : null);
  if (!on(now)) return;
  await clear();
  try { await twice(async () => (await import('./first-use.js')).open(at, { mode: now.mode, apps: now.apps }), at); } catch { (await import('../util.js')).toast('Vdex needs a connection the first time you set up a team.'); }
}

let once = null;
// boot(link?) → Promise of {}, or of { flow } when a question, a half-way sign-in's or a link's screens may open (`flow`
// settles when they are closed, so the set-up walkthrough comes after them). `link`: a team's link handed over by a
// page (Add from a link); without one, the link js/app.js took out of the address bar, if any.
export function boot(link) {
  if (!window.logiShell) return Promise.resolve({});
  let at = typeof link === 'string' ? link : window.__vdexLink || '';
  if (typeof link !== 'string') window.__vdexLink = '';
  at = at.replace(/^.*#team=/, '');
  once = once || start(at).catch(() => ({}));
  return at ? once.then(() => ({ flow: fromLink(at).catch(() => {}) })) : once;
}
