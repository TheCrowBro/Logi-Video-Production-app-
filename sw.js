// Vdex service worker: makes the app work offline and carries updates. Every deploy stamps a new BUILD (see
// tools/stamp-build.mjs), which gives a new cache: the app's files are fetched once into it and served cache-first,
// so one deploy is one consistent set of files, and the old set is dropped when the new worker takes over. The page
// (js/update.js) then offers to reload.
const BUILD = 'dev'; // stamped with the commit on deploy
const CACHE = 'logi-' + BUILD;
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'privacy.html', 'terms.html', 'invoice.html', 'crew.html', 'shared.html', 'prompter.html', 'signin-google.html', 'js/crew-link.js', 'js/crew-page.js', 'js/crew-install.js', 'js/share-data.js', 'js/shared-page.js', 'js/share-out.js', 'js/share-add.js', 'js/share-import.js', 'js/gear-import.js', 'js/gear-import-ui.js', 'js/gear-columns.js', 'js/gear-list.js', 'js/table-read.js', 'js/a11y.js', 'js/app.js', 'js/backup.js', 'js/board.js', 'js/bookings-cal.js', 'js/calendar.js', 'js/callsheet.js', 'js/clock.js', 'js/crypto.js', 'js/docx.js', 'js/favs.css', 'js/favs.js', 'js/feedback.js', 'js/form.js', 'js/gdocs-pick.js', 'js/hours.js', 'js/icons.js', 'js/install.js', 'js/link.js', 'js/lock.js', 'js/map.js', 'js/marker-files.js', 'js/money.js', 'js/native.js', 'js/notify.js', 'js/pages/bookings.js', 'js/pages/budget.js', 'js/pages/budget.css', 'js/budget-calc.js', 'js/pages/crew.js', 'js/contacts.js', 'js/pages/field.js', 'js/pages/gear.js', 'js/pages/insurance.js', 'js/pages/me.js', 'js/pages/settings.js', 'js/pages/tcnotes.js', 'js/pages/venues.js', 'js/pdf.js', 'js/prepaint.js', 'js/price-list.js', 'js/price-rates.js', 'js/prompter.js', 'js/prompter-stage.js', 'js/prompter-screen.js', 'js/prompter-voice.js', 'js/prompter-controls.js', 'js/prompter-edit.js', 'js/providers.js', 'js/google-refresh.js', 'js/qr.js', 'js/range.js', 'js/return.js', 'js/rolodex.js', 'js/script-files.js', 'js/share-in.js', 'js/signin-google.js', 'js/storage-ui.js', 'js/stripboard.js', 'js/store.js', 'js/suncalc.js', 'js/terms.js', 'js/timecode.js', 'js/tour.js', 'js/tutorials.js', 'js/update.js', 'js/util.js', 'js/version.js', 'js/weather.js', 'js/when-parse.js', 'js/paste-date.js', 'js/whats-new.js', 'js/workflow.js', 'vendor/LICENSES.md', 'vendor/ed25519.js', 'vendor/jsQR.js', 'vendor/qrcode.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg',
];
// The files of Vdex for Organisations (tools/stamp-build.mjs writes both lists; no file is in both). They are part of
// the offline copy only on a device that is in a team, which the cache 'logi-org' says: an empty cache, a mark and no
// more, made by the page when the device joins or starts a team and at every start in one, and deleted when it leaves.
//  - While the mark is there these count as the app's own files: fetched with the build, put back by refill(), and
//    served from this build's cache alone. The page asks for them the moment it joins (the message 'org').
//  - While it is not, a request for one goes to the server and is not kept. (Kept like any other file outside SHELL,
//    one cache could come to hold organisation files of several builds, which depend on each other.) So the update of
//    someone who is in no team downloads none of them.
const ORG_SHELL = [
  'js/org/proto.js',
];
const ORG = 'logi-org';
// The sum of each file of the build: the start of its SHA-256, written by tools/stage-site.mjs from the published
// files. An update takes a file that has not changed from the copy already on the device (see 'install').
const SUMS = {};
const href = p => new URL(p, self.registration.scope).href;
const shellKeys = new Set(SHELL.map(href)), orgKeys = new Set(ORG_SHELL.map(href));
const inTeam = () => caches.has(ORG).catch(() => false);
const wanted = async () => ((await inTeam()) ? [...SHELL, ...ORG_SHELL] : SHELL); // this build's files on this device
// Addresses the site's Worker answers (cloudflare/worker.mjs): never the app, never cached. From tools/site-files.mjs.
const WORKER_ROUTES = ['/buy', '/licence/*', '/google/token', '/ical', '/org', '/org/*'];
const workerRoute = u => { const base = new URL(self.registration.scope).pathname.replace(/\/$/, ''); return u.origin === location.origin && WORKER_ROUTES.some(r => (r.endsWith('/*') ? u.pathname.startsWith(base + r.slice(0, -1)) : u.pathname === base + r)); };
const keyOf = req => { const u = new URL(req.url); u.search = ''; u.hash = ''; return u.href; };

// Precache with cache: 'no-cache': every file is revalidated with the server (a cheap 304 when the page just fetched it),
// never taken from the browser's HTTP cache on trust, so a build is never a mix and nothing is downloaded twice.
// A file with a sum is first looked for in the caches already here (the build before, or this one's own if its install
// was cut short) and used only if its bytes are the published ones. Pages have no sum: they are always asked for.
const sumOf = async r => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.arrayBuffer())))).slice(0, 16);
const older = async () => {
  const out = [];
  for (const k of await caches.keys()) if (k.startsWith('logi-') && k !== 'logi-share' && k !== ORG && await caches.has(k)) out.push(await caches.open(k)); // (has: one deleted meanwhile is not made again)
  return out;
};
const bring = async (c, from, p) => {
  if (SUMS[p]) for (const o of from) {
    try { const hit = await o.match(href(p)); if (hit && await sumOf(hit.clone()) === SUMS[p]) return await c.put(href(p), hit); } catch { /* fetched below */ }
  }
  return c.add(new Request(p, { cache: 'no-cache' }));
};
// All or nothing: with one file missing the install fails, once every other file has settled, and the cache it began is
// deleted. One that was there before is left: it may be the copy Vdex is running from.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const mine = await caches.has(CACHE), from = await older().catch(() => []), c = await caches.open(CACHE);
    const bad = (await Promise.allSettled((await wanted()).map(p => bring(c, from, p)))).find(r => r.status === 'rejected');
    if (bad) { if (!mine) await caches.delete(CACHE); throw bad.reason; }
    await self.skipWaiting();
  })());
});
// Old caches are dropped as this build takes over and at each tidy, but never while a newer build is installing or
// waiting: the cache that build is filling is not an old one, and deleting it would leave it to take over with nothing.
const dropOld = () => caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'logi-share' && k !== ORG).map(k => caches.delete(k)))); // (the team's mark is no build's cache)
const coming = () => !!(self.registration.installing || self.registration.waiting);
// Puts back whatever of this build is missing from its cache. The worker of the build before this one can wake while
// this one is installing and delete this build's half-filled cache as an old one (builds from before the rule above
// do it on any request). This build would then take over with a few files, or none, and Vdex would not open offline.
// So the list is checked as this build takes over and at each tidy, and the missing files are fetched again.
// The organisation's files are on that list while the device is in a team; once it has left, the ones this build
// kept go. → how many files are still missing (0: this build is whole).
const refill = () => caches.open(CACHE).then(async c => {
  const team = await inTeam(), have = new Set((await c.keys()).map(r => r.url));
  if (!team) await Promise.all([...orgKeys].filter(k => have.has(k)).map(k => c.delete(k)));
  const got = await Promise.allSettled((team ? [...SHELL, ...ORG_SHELL] : SHELL).filter(p => !have.has(href(p))).map(p => c.add(new Request(p, { cache: 'no-cache' }))));
  return got.filter(r => r.status === 'rejected').length;
});
// Taking over: this build's cache is made whole first, here and not only when a page asks for it, because Vdex may be
// closed by now, and the next start may be one without a connection. (There is one now: the install has just ended.)
// With nothing missing, which is the rule, no file is fetched. The requests of an open page wait until this is over,
// so a refill that drags on is given 20 seconds and then carries on beside them. A newer build may have been found
// and installed in that time: then the old caches are left to it, which drops them as it takes over in its turn.
self.addEventListener('activate', e => {
  e.waitUntil(Promise.race([refill().catch(() => {}), new Promise(r => setTimeout(r, 20000))]).then(() => coming() || dropOld()).then(() => self.clients.claim()));
});
// Tidying up after taking over: old caches go and this build's own is made whole.
// → whether it was begun (false: there is a newer build on its way, so it is left for later).
const tidy = e => { if (coming()) return false; e.waitUntil(dropOld().then(refill).catch(() => {})); return true; };
let tidied = false;
const passed = new Set(); // pages handed over from the server because this build does not hold them (see the fetch handler)
self.addEventListener('message', e => {
  if (e.data === 'skip-waiting') self.skipWaiting();
  else if (e.data === 'cleanup') tidy(e); // a request the old worker was still handling can leave an empty cache behind
  else if (e.data === 'build' && e.source) e.source.postMessage({ type: 'build', build: BUILD });
  // The device has just joined or started a team (the page made the mark first): its files are fetched now, not at
  // the next tidy, and the page is told how many could not be (0: the team opens without a connection from now on).
  else if (e.data === 'org') { const from = e.source, done = refill().then(missing => { if (from) from.postMessage({ type: 'org', build: BUILD, missing }); }).catch(() => {}); e.waitUntil(done); }
});

// Break notifications: the buttons on them act on the open app (or open it).
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const action = e.action === 'back' ? 'break-end' : e.action === 'later' ? 'break-extend' : null;
  // The app's own page, not whichever page of the site was looked at last (the terms, a crew page, an invoice): those
  // are windows of this worker too, and know nothing of a break.
  const home = new URL(self.registration.scope).pathname, isApp = c => { const p = new URL(c.url).pathname; return p === home || p === home + 'index.html'; };
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const client = list.find(isApp) || (await self.clients.openWindow('./index.html'));
    if (client) { if (client.focus) client.focus(); if (action) client.postMessage({ type: action }); }
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (new URL(req.url).pathname.includes('/__vdex/')) return; // the desktop app's sign-in pages are never the app
  if (workerRoute(new URL(req.url))) return; // the shop's pages (Buy, the code after paying) always come from the server
  // Web Share Target: what is shared to the app arrives as a POST; it is parked and the app sent to pick it up. Every
  // file of the share is kept (the first as 'shared-file', the rest as 'shared-file-1', '-2', …; ten at most). Text
  // shared with no file (a note with a shot list, a link) is parked as a text file, so it is offered like one.
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData(), files = fd.getAll('file').filter(f => f && typeof f !== 'string').slice(0, 10);
        if (!files.length) { const words = ['title', 'text', 'url'].map(k => fd.get(k)).filter(v => typeof v === 'string' && v.trim()).join('\n'); if (words) files.push(new File([words], 'Shared text.txt', { type: 'text/plain' })); }
        if (files.length) {
          const c = await caches.open('logi-share');
          await Promise.all((await c.keys()).map(k => c.delete(k))); // what an earlier share left, never picked up
          await Promise.all(files.map((file, i) => c.put(i ? `shared-file-${i}` : 'shared-file', new Response(file, { headers: { 'X-Name': encodeURIComponent(file.name || 'shared'), 'Content-Type': file.type || 'application/octet-stream' } }))));
        }
      } catch { /* nothing usable was shared */ }
      return Response.redirect('./index.html?share=1', 303);
    })());
    return;
  }
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const key = keyOf(req);
  // A tidy each time this worker starts (the browser puts an idle worker to sleep) and each time a page is opened: one
  // that could put nothing back, for want of a connection, is so made good at the next start of Vdex that has one.
  if (!tidied || req.mode === 'navigate') tidied = tidy(e);
  // A page that came from the server because this build does not hold it (below) belongs to a later build, and so do
  // its scripts and styles: they come from the server too, and are not kept. This build's copies stand in only when
  // the server cannot be reached. (Not for the page's next navigation: that request still carries this page's id.)
  if (req.mode !== 'navigate' && e.clientId && passed.has(e.clientId)) {
    e.respondWith(fetch(req).catch(() => caches.open(CACHE).then(c => c.match(key)).then(hit => hit || Response.error())));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async c => {
    // An organisation file on a device that is in no team: from the server, and not kept (see ORG_SHELL above). Its
    // pages (the organisation's terms and privacy notice) go the way of any page this build does not hold, below.
    const org = orgKeys.has(key), own = org ? await inTeam() : shellKeys.has(key);
    if (org && !own && req.mode !== 'navigate') return fetch(req);
    if (req.mode === 'navigate' || own) {
      // The app's own files: this build's copy, always. New files come with a new build.
      const hit = org && !own ? null : await c.match(key) || await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        // A page of this build that has gone missing from its cache is fetched and put back, like any other file of
        // the build (below): nothing else ever asks for the app's own page, and without it Vdex cannot open offline.
        // A page this build does not hold (one a newer build added, opened before this copy has updated): the
        // server's own answer when it has one, passed on and not kept, so the cache stays one build's files; what
        // that page then loads is not kept either (passed, above), and the server is asked for the newer build.
        // Only when the server has no such page, or cannot be reached, is it the app itself.
        try {
          const r = await fetch(req);
          if (r.ok && own) c.put(key, r.clone());
          else if (r.ok && e.resultingClientId) { passed.add(e.resultingClientId); if (!org) self.registration.update().catch(() => {}); }
          if (r.ok || r.type === 'opaqueredirect') return r;
        } catch { /* offline */ }
        // The app's page only works at its own address: its files are asked for beside it. An address in a folder the
        // site has no page for (/help/, /docs/…) goes to the app's address, instead of a bare page whose buttons do nothing.
        { const scope = new URL(self.registration.scope); if (new URL(req.url).pathname.replace(/[^/]*$/, '') !== scope.pathname) return Response.redirect(scope.href, 302); }
        return await c.match('./') || await c.match('index.html') || fetch(req);
      }
      const r = await fetch(req); if (r.ok) c.put(key, r.clone()); return r;
    }
    // Anything else of ours: cached copy at once, refreshed in the background.
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
