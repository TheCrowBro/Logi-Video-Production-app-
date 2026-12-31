// Vdex for Organisations, the store and the lock under it (docs/organisations-design.md §5, §20.2, §22.2: track D1).
// A team's copy can stand where the person's own stands, behind `db`. This spec shows a stand-in team (the object
// js/org/space.js will hand to store.showSpace(): { id, db, gate, can, allows, changed }) and checks, row by row of the
// design's guard table and guard point by guard point of the lock, that nothing of a team ever reaches the person's own
// storage, vault, cloud copy, backups or calendar, and nothing of theirs reaches the team; that with no team shown
// nothing at all is different; the service worker's two file lists and the three rules of the mark 'logi-org'; the
// check on later-fetched modules; and this track's share of the start-up byte budget.
// Every record of the stand-in team carries the word TEAM-SECRET, so a leak shows wherever it lands.
// The desktop app's way through to the organisation's server is checked where the desktop app can be started:
// tests/desktop.mjs. Here only its switch is read (desktop/org.json).
// ORG133=<letters> runs some groups only (a: the store, b: the lock, c: the modules pinned to the personal copy,
// d: the service worker, e: the tools and the budget).
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO; // the specs run on a scratch copy of the website, which has no tests folder
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const want = g => !process.env.ORG133 || process.env.ORG133.includes(g);
const PIN = '246813';

// What every page of this spec has at hand: the store, the lock, a stand-in team, and a stand-in cloud storage.
const tools = async () => {
  const store = await import('./js/store.js'), lock = await import('./js/lock.js');
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const T = window.T = { store, lock, today, events: [], writes: [], extras: [], aux: [], remote: null, reads: 0 };
  store.subscribe(r => T.events.push(r));
  T.team = (id = 'team-1') => {
    const s = { id, db: store.blankDb(), open: true, asked: [], changes: 0, cans: {}, fine: true, allowsAsked: [], words: 'Your team’s copy is on the team’s server. Download everything saves a copy.',
      gate(o) { s.asked.push(o === undefined ? 'plain' : JSON.stringify(o)); return s.open; },
      can(what) { return s.cans[what] !== false; },
      allows(what) { s.allowsAsked.push(what); return what === 'cloud' || what === 'backup' ? s.words : s.fine ? true : 'TEAM-SECRET is read-only.'; },
      changed() { s.changes++; } };
    s.db.bookings.push({ id: 'tb1', title: 'TEAM-SECRET shoot', client: 'TEAM-SECRET client', date: today, start: '09:00', end: '17:00', status: 'Confirmed', crew: ['tc1'], gear: [], updatedAt: 5 });
    s.db.crew.push({ id: 'tc1', name: 'TEAM-SECRET person', role: 'Gaffer', updatedAt: 5 });
    s.db.gear.push({ id: 'tg1', name: 'TEAM-SECRET camera', category: 'Camera', qty: 1, value: 10, updatedAt: 5 });
    s.db.profile = { ...s.db.profile, name: 'TEAM-SECRET name', business: 'TEAM-SECRET business', currency: '€' };
    return s;
  };
  // A cloud storage that notes what it is given. read() answers T.remote (null: nothing there yet).
  T.adapter = () => ({ id: 'fake', label: 'Fake storage', ready: async () => true, read: async () => { T.reads++; return T.remote; }, write: async t => { T.writes.push(t); }, writeExtra: async (n, t) => { T.extras.push([n, t]); }, writeAux: async a => { T.aux.push(a); }, signOut: o => { T.signedOut = o || {}; } });
  // Everything Vdex keeps in localStorage, as text.
  T.disk = () => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; };
  T.leak = text => /TEAM-SECRET/.test(typeof text === 'string' ? text : JSON.stringify(text));
  T.setItems = () => { T.sets = []; const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { T.sets.push(k); return orig.call(this, k, v); }; return () => { Storage.prototype.setItem = orig; }; };
  return true;
};
const newContext = async (browser, { seed = null, pin = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, acceptDownloads: true });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  if (seed) await ctx.addInitScript(seed);
  return ctx;
};
const errorsOf = page => { const errors = []; page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) errors.push(t); }); page.on('pageerror', e => errors.push('pageerror: ' + e.message)); return errors; };
const open = async (ctx, { sample = true } = {}) => {
  const page = await ctx.newPage(); page.on('dialog', d => d.accept());
  await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(tools);
  if (sample) await page.evaluate(async () => { T.store.loadSample(); await new Promise(r => setTimeout(r, 50)); });
  return page;
};
const setVis = (page, hidden) => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);

/* ============================== a: the store's guard table (§5.2) ============================== */
async function storeGroup(browser) {
  const ctx = await newContext(browser), page = await open(ctx), errors = errorsOf(page);

  // --- showSpace(): the binding, the names, the event, the two counts ---
  let r = await page.evaluate(() => {
    const { store } = T, mine = store.db, t = T.t = T.team(), rev = store.revision(), vrev = store.vaultRevision();
    const before = { shown: store.spaceShown(), same: store.personalDb() === store.db, can: store.can('money') };
    T.events.length = 0; store.showSpace(t);
    return { before, shown: store.spaceShown(), bound: store.db === t.db, mine: store.personalDb() === mine, events: [...T.events], rev: store.revision() - rev, vrev: store.vaultRevision() - vrev };
  });
  ok('with no team shown, db is the person\'s own copy and everything is allowed', r.before.shown === null && r.before.same && r.before.can === true, r.before);
  ok('showSpace() puts the team\'s copy behind db, names it, keeps the person\'s own copy apart and says so to the pages (\'space\')', r.shown === 'team-1' && r.bound && r.mine && r.events.join() === 'space', r);
  ok('…which counts as a change for the pages (revision) and as none for the vault (vaultRevision)', r.rev === 1 && r.vrev === 0, r);

  // --- update() while a team is shown: its gate, its copy, changed(), no save, no sync ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t; store.cloud.adapter = T.adapter(); T.writes.length = 0; T.reads = 0;
    const undo = T.setItems(), diskBefore = localStorage.getItem('logi-db-v1'), rev = store.revision(), vrev = store.vaultRevision(), mineAt = store.personalUpdatedAt();
    T.events.length = 0; t.asked.length = 0;
    const done = store.update(d => { d.bookings[0].notes = 'TEAM-SECRET note'; d.bookings[0].updatedAt = Date.now(); });
    const now = { done, inTeam: t.db.bookings[0].notes, changes: t.changes, asked: [...t.asked], events: [...T.events], stamped: Date.now() - t.db.updatedAt < 5000, rev: store.revision() - rev, vrev: store.vaultRevision() - vrev };
    await new Promise(res => setTimeout(res, 1500)); // a save is written in a microtask, a sync starts 0.8 s after a change
    undo();
    return { ...now, sets: T.sets.filter(k => k === 'logi-db-v1').length, diskSame: localStorage.getItem('logi-db-v1') === diskBefore, leak: T.leak(T.disk()), writes: T.writes.length, reads: T.reads, mineAt: store.personalUpdatedAt() === mineAt, mineLeak: T.leak(store.personalDb()) };
  });
  ok('update() while a team is shown asks the team\'s gate, changes and stamps the team\'s copy, tells the team once (changed()) and tells the pages', r.done === true && r.inTeam === 'TEAM-SECRET note' && r.changes === 1 && r.asked.join() === 'plain' && r.events.join() === 'data' && r.stamped, r);
  ok('…and never saves it: nothing is written to logi-db-v1, nothing of the team is anywhere in this device\'s storage', r.sets === 0 && r.diskSame && !r.leak && !r.mineLeak && r.mineAt, r);
  ok('…and never syncs it: the person\'s cloud storage is neither read nor written', r.writes === 0 && r.reads === 0, r);
  ok('revision() counts a change to the shown team, vaultRevision() does not', r.rev === 1 && r.vrev === 0, r);
  r = await page.evaluate(() => {
    const { store } = T, t = T.t; t.open = false; t.asked.length = 0; const n = t.changes, text = JSON.stringify(t.db);
    let ran = false; const done = store.update(() => { ran = true; });
    const refused = { done, ran, changes: t.changes - n, same: JSON.stringify(t.db) === text, can: store.canChange(), quiet: store.canChangeQuietly(), asked: [...t.asked] };
    t.open = true; return refused;
  });
  ok('a team\'s gate that refuses stops update() before anything runs, and canChange() and canChangeQuietly() ask it too', r.done === false && r.ran === false && r.changes === 0 && r.same && r.can === false && r.quiet === false && r.asked.join('|') === 'plain|{"form":true}|{"quiet":true}', r);

  // --- setGate() is the personal gate; the questions ask whichever copy is shown ---
  r = await page.evaluate(() => {
    const { store } = T, t = T.t; let asked = 0; store.setGate(() => { asked++; return false; });
    const inTeam = { can: store.canChange(), quiet: store.canChangeQuietly(), update: store.update(d => { d.bookings[0].notes = 'TEAM-SECRET second'; }), asked };
    const own = store.updatePersonal(d => { d.profile.name = 'refused'; });
    store.showSpace(null);
    const personal = { can: store.canChange(), update: store.update(d => { d.profile.name = 'refused'; }), name: store.db.profile.name, asked };
    store.setGate(null); store.showSpace(t);
    return { inTeam, own, personal };
  });
  ok('setGate() sets the personal gate: it stops the person\'s own Vdex and updatePersonal(), not a change to the shown team', r.inTeam.can === true && r.inTeam.quiet === true && r.inTeam.update === true && r.inTeam.asked === 0 && r.own === false && r.personal.can === false && r.personal.update === false && r.personal.name !== 'refused' && r.personal.asked >= 3, r);

  // --- updatePersonal(): always the person's own copy ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t; T.writes.length = 0; T.events.length = 0; const n = t.changes, vrev = store.vaultRevision();
    const done = store.updatePersonal(d => { d.profile = { ...d.profile, name: 'Mine while the team shows', updatedAt: Date.now() }; });
    await new Promise(res => setTimeout(res, 1600));
    const disk = JSON.parse(localStorage.getItem('logi-db-v1'));
    return { done, disk: disk.profile.name, changes: t.changes - n, bound: store.db === t.db, teamName: t.db.profile.name, pushed: T.writes.length, pushedMine: T.writes.some(w => /Mine while the team shows/.test(w)), leak: T.writes.some(T.leak) || T.leak(disk), vrev: store.vaultRevision() - vrev };
  });
  ok('updatePersonal() while a team is shown changes, saves and syncs the person\'s own copy, and neither touches nor tells the team', r.done === true && r.disk === 'Mine while the team shows' && r.changes === 0 && r.bound && r.teamName === 'TEAM-SECRET name' && r.pushed >= 1 && r.pushedMine && !r.leak && r.vrev >= 1, r);

  // --- serialize(), exportJSON(), personalUpdatedAt() ---
  r = await page.evaluate(() => {
    const { store } = T, t = T.t; t.db.updatedAt = Date.now() + 864e5;
    const s = store.serialize(), e = store.exportJSON();
    return { s: !T.leak(s) && /Harbour Brewing/.test(s), e: !T.leak(e) && /Harbour Brewing/.test(e), same: JSON.stringify(JSON.parse(e)) === s, at: store.personalUpdatedAt() === JSON.parse(s).updatedAt && store.personalUpdatedAt() < Date.now() + 1000 };
  });
  ok('serialize() and exportJSON() are the person\'s own copy while a team is shown (what the vault, the cloud copy and a backup hold)', r.s && r.e && r.same, r);
  ok('personalUpdatedAt() is the person\'s own copy\'s time, whatever the shown team\'s is', r.at, r);

  // --- reload(), flush(), setSealed(), takeDisk(), the storage listener ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t, out = {};
    const disk = JSON.parse(localStorage.getItem('logi-db-v1')); disk.profile.name = 'From the disk'; disk.updatedAt += 1; localStorage.setItem('logi-db-v1', JSON.stringify(disk));
    store.reload();
    out.reload = { mine: store.personalDb().profile.name, bound: store.db === t.db, team: t.db.profile.name };
    localStorage.removeItem('logi-db-v1'); store.flush();
    const flushed = localStorage.getItem('logi-db-v1');
    out.flush = { written: !!flushed && JSON.parse(flushed).profile.name === 'From the disk', leak: T.leak(flushed) };
    // sealed (hidden or locked): the plain copy is gone, a change to the team writes nothing, and what another window
    // left in the plain copy meanwhile is merged into the person's own copy at the unseal, never into the team's
    store.setSealed(true); localStorage.removeItem('logi-db-v1');
    store.update(d => { d.crew.push({ id: 'tc2', name: 'TEAM-SECRET while sealed', updatedAt: Date.now() }); });
    const other = JSON.parse(flushed); other.crew.push({ id: 'other-window', name: 'Added in another window', updatedAt: Date.now() }); other.updatedAt = Date.now();
    await new Promise(res => setTimeout(res, 20));
    const whileSealed = localStorage.getItem('logi-db-v1');
    localStorage.setItem('logi-db-v1', JSON.stringify(other));
    store.setSealed(false); await new Promise(res => setTimeout(res, 20));
    const after = localStorage.getItem('logi-db-v1');
    out.sealed = { nothingPlain: whileSealed === null, mineTook: store.personalDb().crew.some(c => c.id === 'other-window'), teamTook: t.db.crew.some(c => c.id === 'other-window'), teamKept: t.db.crew.some(c => c.id === 'tc2'), leak: T.leak(after), bound: store.db === t.db };
    // another window of Vdex saves: the storage event
    const next = JSON.parse(after); next.venues.push({ id: 'other-venue', name: 'Saved by another window', updatedAt: Date.now() }); next.updatedAt = Date.now();
    window.dispatchEvent(new StorageEvent('storage', { key: 'logi-db-v1', newValue: JSON.stringify(next), oldValue: after, storageArea: localStorage }));
    out.listener = { mineTook: store.personalDb().venues.some(v => v.id === 'other-venue'), teamTook: t.db.venues.some(v => v.id === 'other-venue'), bound: store.db === t.db };
    return out;
  });
  ok('reload() reads the person\'s own copy from the disk and leaves the shown team where it is', r.reload.mine === 'From the disk' && r.reload.bound && r.reload.team === 'TEAM-SECRET name', r.reload);
  ok('flush() writes the person\'s own copy, never the team\'s', r.flush.written && !r.flush.leak, r.flush);
  ok('sealed, a change to the team writes nothing; at the unseal what another window saved is merged into the person\'s own copy and the team\'s is untouched', r.sealed.nothingPlain && r.sealed.mineTook && !r.sealed.teamTook && r.sealed.teamKept && !r.sealed.leak && r.sealed.bound, r.sealed);
  ok('another window\'s save (the storage event) is merged into the person\'s own copy, not into the shown team', r.listener.mineTook && !r.listener.teamTook && r.listener.bound, r.listener);

  // --- sync(), the push, autoBackup(), writeFeed(), setFeed(), unlinkCloud() ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t, out = {};
    T.writes.length = 0; T.extras.length = 0; T.aux.length = 0; localStorage.removeItem('logi-backup-cloud');
    const remote = JSON.parse(store.serialize()); remote.insurance.push({ id: 'from-cloud', type: 'From the cloud', provider: 'x', updatedAt: Date.now() }); remote.updatedAt = Date.now(); T.remote = remote;
    store.updatePersonal(d => { d.venues.push({ id: 'only-here', name: 'Only on this device', updatedAt: Date.now() }); });
    await store.sync();
    out.sync = { mineTook: store.personalDb().insurance.some(p => p.id === 'from-cloud'), teamTook: t.db.insurance.some(p => p.id === 'from-cloud'), pushed: T.writes.length, pushedMine: T.writes.some(w => /Only on this device/.test(w)), leak: T.writes.some(T.leak), bound: store.db === t.db };
    out.backup = { n: T.extras.length, names: T.extras.map(e => e[0]), leak: T.extras.some(e => T.leak(e[1])), mine: T.extras.every(e => /Harbour Brewing/.test(e[1])) };
    // the calendar feed: switched on, it is written from the person's own bookings
    t.db.calSync = { ...t.db.calSync, feed: false, provider: null }; const teamCal = JSON.stringify(t.db.calSync), n = t.changes;
    T.remote = JSON.parse(store.serialize());
    await store.setFeed(true);
    const feed = (T.aux[T.aux.length - 1] || {}).text || '';
    out.feed = { mine: store.personalDb().calSync.feed === true, team: JSON.stringify(t.db.calSync) === teamCal, changes: t.changes - n, written: T.aux.length, own: /Harbour Brewing/.test(feed), leak: T.leak(feed) };
    // unlinking reads the person's own calendar link (an Outlook link shares the Microsoft sign-in), not the team's
    store.updatePersonal(d => { d.calSync = { ...d.calSync, provider: 'microsoft', updatedAt: Date.now() }; });
    await store.unlinkCloud();
    out.unlink = { keep: T.signedOut && T.signedOut.keepToken === true, off: store.cloud.adapter === null };
    store.updatePersonal(d => { d.calSync = { ...d.calSync, provider: null, feed: false, updatedAt: Date.now() }; });
    return out;
  });
  ok('sync() merges the cloud copy into the person\'s own copy and uploads that one: the shown team takes nothing and gives nothing', r.sync.mineTook && !r.sync.teamTook && r.sync.pushed >= 1 && r.sync.pushedMine && !r.sync.leak && r.sync.bound, r.sync);
  ok('the day\'s dated backups in the cloud are of the person\'s own copy', r.backup.n >= 1 && r.backup.mine && !r.backup.leak, { n: r.backup.n, names: r.backup.names, leak: r.backup.leak });
  ok('setFeed() switches the person\'s own feed on, and the feed file holds their bookings and none of the team\'s', r.feed.mine && r.feed.team && r.feed.changes === 0 && r.feed.written >= 1 && r.feed.own && !r.feed.leak, r.feed);
  ok('unlinkCloud() looks at the person\'s own calendar link', r.unlink.keep && r.unlink.off, r.unlink);

  // --- upsert(), remove(), byId(), bookingsOn(): whichever copy is shown ---
  r = await page.evaluate(() => {
    const { store } = T, t = T.t, mineBookings = store.personalDb().bookings.length, n = t.changes;
    store.upsert('bookings', { id: 'tb2', title: 'TEAM-SECRET second shoot', date: T.today, status: 'Confirmed' });
    const found = store.byId('bookings', 'tb2'), on = store.bookingsOn(T.today).map(b => b.id).sort();
    store.remove('crew', 'tc1');
    return { inTeam: t.db.bookings.some(b => b.id === 'tb2'), inMine: store.personalDb().bookings.some(b => b.id === 'tb2'), mineSame: store.personalDb().bookings.length === mineBookings, found: !!found && found.title === 'TEAM-SECRET second shoot', on,
      gone: !t.db.crew.some(c => c.id === 'tc1'), mark: !!t.db.deleted.tc1, markMine: !!store.personalDb().deleted.tc1, offBooking: !t.db.bookings.find(b => b.id === 'tb1').crew.includes('tc1'), changes: t.changes - n, ownById: store.byId('bookings', store.personalDb().bookings[0].id) === undefined };
  });
  ok('upsert(), remove(), byId() and bookingsOn() work on the shown team: its lists, its deletion marks, and none of the person\'s own', r.inTeam && !r.inMine && r.mineSame && r.found && r.on.join() === 'tb1,tb2' && r.gone && r.mark && !r.markMine && r.offBooking && r.changes === 2 && r.ownById, r);

  // --- mergeLog(): its default third argument is the shown copy's deletion marks ---
  r = await page.evaluate(() => {
    const { store } = T, t = T.t, at = Date.now() - 5000;
    const a = { id: 'L', updatedAt: at, notes: [{ id: 'n1', text: 'kept or not', at: new Date(at).toISOString(), upd: at }], scriptAt: 0 }, b = { id: 'L', updatedAt: at, notes: [], scriptAt: 0 };
    t.db.deleted.n1 = Date.now();
    const inTeam = store.mergeLog(a, b).notes.length, own = store.mergeLog(a, b, {}).notes.length, given = store.mergeLog(a, b, { n1: Date.now() }).notes.length;
    store.showSpace(null); const personal = store.mergeLog(a, b).notes.length; store.showSpace(t);
    delete t.db.deleted.n1;
    return { inTeam, own, given, personal };
  });
  ok('mergeLog() takes the shown copy\'s deletion marks when given none, and the ones it is given otherwise', r.inTeam === 0 && r.own === 1 && r.given === 0 && r.personal === 1, r);

  // --- blankDb() ---
  r = await page.evaluate(() => { const { store } = T, a = store.blankDb(), b = store.blankDb(); a.bookings.push({ id: 'x' }); return { apart: a !== b && b.bookings.length === 0 && a.profile !== b.profile, keys: Object.keys(b).sort().join(), mine: Object.keys(store.personalDb()).sort().join(), empty: b.updatedAt === 0 && b.shifts.length === 0 && b.calSync.provider === null }; });
  ok('blankDb() gives a fresh empty database each time, with the lists and settings the person\'s own has', r.apart && r.empty && r.keys.split(',').every(k => r.mine.split(',').includes(k)), r);

  // --- can(), requirePaid(), requireLicence(), linksAllowed(): the team answers; the personal licence keeps its own ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t, out = {};
    t.cans.money = false; out.can = { money: store.can('money'), bookings: store.can('bookings') }; t.cans = {};
    store.setPaid(false, null, { links: false }); // the person's own licence: none
    document.querySelectorAll('.toast').forEach(x => x.remove()); t.allowsAsked.length = 0;
    out.team = { export: store.requirePaid('export'), prompter: store.requirePaid('prompter'), links: store.linksAllowed(), link: await store.requireLicence('link'), cloud: store.requirePaid('cloud'), backup: await store.requireLicence('backup'), asked: [...t.allowsAsked], words: [...document.querySelectorAll('.toast')].map(x => x.textContent) };
    out.own = { paid: store.isPaid(), backups: store.backupsAllowed() };
    t.fine = false; document.querySelectorAll('.toast').forEach(x => x.remove());
    out.readonly = { export: store.requirePaid('export'), links: store.linksAllowed(), words: [...document.querySelectorAll('.toast')].map(x => x.textContent) };
    t.fine = true; store.showSpace(null);
    out.personal = { export: store.requirePaid('export'), links: store.linksAllowed(), can: store.can('money') };
    store.setPaid(true, null, { links: true });
    out.personalPaid = { export: store.requirePaid('export'), links: store.linksAllowed() };
    store.showSpace(t);
    return out;
  });
  ok('can() is answered by the shown team', r.can.money === false && r.can.bookings === true && r.personal.can === true, r.can);
  ok('requirePaid(), requireLicence() and linksAllowed() are answered by the shown team: allowed there with no personal licence', r.team.export === true && r.team.prompter === true && r.team.links === true && r.team.link === true && r.team.asked.join() === 'export,prompter,link,link,cloud,backup', r.team);
  ok('…with the team\'s own words for a cloud copy and a backup, which it refuses', r.team.cloud === false && r.team.backup === false && r.team.words.length === 2 && r.team.words.every(w => /team’s server/.test(w)), r.team.words);
  ok('…and its own sentence when the team itself is read-only', r.readonly.export === false && r.readonly.links === false && r.readonly.words.join() === 'TEAM-SECRET is read-only.', r.readonly);
  ok('isPaid() and backupsAllowed() stay the personal licence\'s while a team is shown, and with no team the personal licence answers as before', r.own.paid === false && r.own.backups === false && r.personal.export === false && r.personal.links === false && r.personalPaid.export === true && r.personalPaid.links === true, { own: r.own, personal: r.personal, paid: r.personalPaid });

  // --- replaceAll() and loadSample(): the person's own copy, shown first ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t, teamText = JSON.stringify(t.db), out = {};
    T.events.length = 0;
    const data = JSON.parse(store.serialize()); data.profile = { ...data.profile, name: 'Restored from a backup' };
    store.replaceAll(data);
    out.restore = { shown: store.spaceShown(), events: T.events.slice(0, 2), mine: store.db === store.personalDb() && store.db.profile.name === 'Restored from a backup', team: JSON.stringify(t.db) === teamText };
    store.showSpace(t); T.events.length = 0; const before = store.personalDb().bookings.map(b => b.id).join();
    store.loadSample();
    out.sample = { shown: store.spaceShown(), first: T.events[0], mine: store.db === store.personalDb() && store.db.bookings.map(b => b.id).join() !== before && store.db.bookings.length === 8, team: JSON.stringify(t.db) === teamText };
    await new Promise(res => setTimeout(res, 30));
    out.disk = { leak: T.leak(T.disk()), name: JSON.parse(localStorage.getItem('logi-db-v1')).profile.name };
    return out;
  });
  ok('replaceAll() shows the person\'s own copy first and restores into it: the team\'s copy is not replaced', r.restore.shown === null && r.restore.events[0] === 'space' && r.restore.mine && r.restore.team, r.restore);
  ok('loadSample() does the same', r.sample.shown === null && r.sample.first === 'space' && r.sample.mine && r.sample.team && !r.disk.leak, r);

  // --- initCloud(): its changes to the calendar link are to the person's own copy (read from the source: the way
  //     in is a return from Microsoft's sign-in page) ---
  { const src = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8'), body = src.slice(src.indexOf('export async function initCloud()'), src.indexOf('// Another window of Vdex on this device saved'));
    const calls = [...body.matchAll(/(?<![\w.])(update|updatePersonal)\(d => \{[^\n]{0,40}calSync/g)].map(m => m[1]);
    ok('initCloud() writes the calendar link with updatePersonal(), and reads it from the person\'s own copy: it can run after a team is showing', calls.length === 2 && calls.every(c => c === 'updatePersonal') && !/(?<![\w.])db\.calSync/.test(body), calls.join()); }

  // --- a personal profile is exactly as it was after a team was shown, used and closed ---
  r = await page.evaluate(async () => {
    const { store } = T; store.cloud.adapter = null; await new Promise(res => setTimeout(res, 1700));
    const before = JSON.stringify(T.disk()), mine = store.serialize(), rev = store.vaultRevision();
    const undo = T.setItems(), t = T.team('team-2');
    store.showSpace(t);
    store.update(d => { d.bookings[0].title = 'TEAM-SECRET renamed'; });
    store.upsert('venues', { id: 'tv9', name: 'TEAM-SECRET venue' }); store.remove('gear', 'tg1');
    store.canChange(); store.requirePaid('export'); store.linksAllowed(); store.revision(); store.byId('bookings', 'tb1');
    store.showSpace(null);
    await new Promise(res => setTimeout(res, 1700)); undo();
    return { same: JSON.stringify(T.disk()) === before, mine: store.serialize() === mine, sets: T.sets.length, vault: store.vaultRevision() - rev, bound: store.db === store.personalDb(), shown: store.spaceShown(), changes: t.changes };
  });
  ok('a personal profile\'s storage is identical before and after a team was shown, changed and closed, and nothing was written meanwhile', r.same && r.mine && r.sets === 0 && r.vault === 0 && r.bound && r.shown === null && r.changes === 3, r);

  // --- erasedElsewhere(): the space is closed first, so nothing of a team is left bound ---
  r = await page.evaluate(() => { const { store } = T, t = T.team('team-3'); store.showSpace(t); T.events.length = 0; store.erasedElsewhere(); return { shown: store.spaceShown(), bound: store.db === store.personalDb(), blank: store.db.bookings.length === 0, team: t.db.bookings.length, first: T.events[0] }; });
  ok('erasedElsewhere() closes the space before it lets go of the person\'s own copy', r.shown === null && r.bound && r.blank && r.team === 1 && r.first === 'space', r);
  await page.waitForLoadState('load').catch(() => {}); await sleep(1200); // (it starts Vdex again, as the window that erased does)
  ok('no page errors or policy violations in the store cases', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

/* ============================== b: the lock's guard points (§5.4) ============================== */
async function lockGroup(browser) {
  const unlock = async page => { await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); await page.waitForFunction(() => !document.querySelector('.lock')); await page.evaluate(tools); };
  const ctx = await newContext(browser), page = await open(ctx), errors = errorsOf(page);

  // --- orgKey() with no PIN ---
  let r = await page.evaluate(async () => ({ key: await T.lock.orgKey(), promise: T.lock.orgKey() instanceof Promise }));
  ok('orgKey() is asynchronous and answers null while this device has no PIN (so no data key)', r.key === null && r.promise, r);

  await page.evaluate(async pin => { await T.lock.setPin(pin); await new Promise(res => setTimeout(res, 400)); }, PIN);
  // --- orgKey() with a PIN: an AES-256-GCM key that cannot be exported, the same at every call ---
  r = await page.evaluate(async () => {
    const k = await T.lock.orgKey(), k2 = await T.lock.orgKey(), iv = crypto.getRandomValues(new Uint8Array(12)), text = new TextEncoder().encode('sealed for the team');
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, text), back = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k2, ct));
    const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))); localStorage.setItem('spec-org-box', JSON.stringify({ iv: b64(iv), ct: b64(ct) })); // not a logi- key: it is this spec's own
    let exported = 'no'; try { await crypto.subtle.exportKey('raw', k); exported = 'yes'; } catch { /* as it should be */ }
    return { type: k.type, alg: k.algorithm.name, bits: k.algorithm.length, extractable: k.extractable, usages: [...k.usages].sort().join(), back, exported };
  });
  ok('with a PIN, orgKey() is an AES-256-GCM key that cannot be exported, and the same key at every call', r.type === 'secret' && r.alg === 'AES-GCM' && r.bits === 256 && r.extractable === false && r.usages === 'decrypt,encrypt' && r.back === 'sealed for the team' && r.exported === 'no', r);
  const opens = () => page.evaluate(async () => { const k = await T.lock.orgKey(); if (!k) return 'no key'; const box = JSON.parse(localStorage.getItem('spec-org-box')), u = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u(box.iv) }, k, u(box.ct))); } catch { return 'does not open'; } });

  // --- guard 1: the vault holds the person's own copy and follows its changes alone ---
  r = await page.evaluate(async () => {
    const { store } = T, t = T.t = T.team(); t.db.updatedAt = Date.now() + 864e5;
    const vault = localStorage.getItem('logi-vault'), undo = T.setItems();
    store.showSpace(t);
    for (let i = 0; i < 3; i++) { store.update(d => { d.bookings[0].notes = 'TEAM-SECRET ' + i; }); await new Promise(res => setTimeout(res, 300)); }
    await new Promise(res => setTimeout(res, 500)); undo();
    return { vaultSame: localStorage.getItem('logi-vault') === vault, sets: T.sets.filter(k => k === 'logi-vault' || k === 'logi-db-v1').length, changes: t.changes };
  });
  ok('guard 1: changes to a shown team never rewrite the vault (it follows vaultRevision())', r.vaultSame && r.sets === 0 && r.changes === 3, r);
  // hidden: the seal is synchronous, because the vault already holds exactly the person's own copy
  await setVis(page, true);
  r = await page.evaluate(() => ({ plain: localStorage.getItem('logi-db-v1'), sealed: T.store.isSealed(), leak: T.leak(T.disk()), shown: T.store.spaceShown(), bound: T.store.db === T.t.db }));
  ok('…and hiding Vdex with a team shown seals at once: the plain copy is gone in the same instant, and nothing of the team is in storage', r.plain === null && r.sealed === true && !r.leak, r);
  // --- hidden and not locked: nothing of the team is dropped, and onLock() tells nobody ---
  r = await page.evaluate(async () => {
    const { store, lock } = T, t = T.t; T.locks = []; T.offLock = lock.onLock(on => T.locks.push(on));
    const done = store.update(d => { d.bookings[0].notes = 'TEAM-SECRET while hidden'; }); await new Promise(res => setTimeout(res, 400));
    return { done, note: t.db.bookings[0].notes, shown: store.spaceShown(), bound: store.db === t.db, locked: lock.isLocked(), locks: [...T.locks], plain: localStorage.getItem('logi-db-v1'), leak: T.leak(T.disk()) };
  });
  ok('hidden without a lock, the team stays shown and can be changed, nothing plain is written, and onLock() tells nobody', r.done === true && r.note === 'TEAM-SECRET while hidden' && r.shown === 'team-1' && r.bound && r.locked === false && r.locks.length === 0 && r.plain === null && !r.leak, r);
  await setVis(page, false); await page.waitForFunction(() => localStorage.getItem('logi-db-v1') != null, null, { timeout: 15000 }).catch(() => {}); await sleep(300);
  r = await page.evaluate(() => { const plain = localStorage.getItem('logi-db-v1'); return { back: !!plain && /Harbour Brewing/.test(plain) && !T.leak(plain), shown: T.store.spaceShown(), bound: T.store.db === T.t.db, mine: T.store.personalDb().bookings.length, locks: [...T.locks], leak: T.leak(T.disk()) }; });
  ok('…and back in view the plain copy that returns is the person\'s own, with the team still shown and whole', r.back && r.shown === 'team-1' && r.bound && r.mine === 8 && r.locks.length === 0 && !r.leak, r);

  // --- guard 5: onLock() where Vdex locks and unlocks ---
  await page.evaluate(() => { T.lock.onLock(() => { throw new Error('a listener that fails'); }); T.lock.lockNow(); });
  await page.waitForSelector('.lock');
  r = await page.evaluate(() => ({ locks: [...T.locks], locked: T.lock.isLocked() }));
  ok('guard 5: onLock() is told true as Vdex locks, and a listener that throws does not stop the lock screen', r.locks.join() === 'true' && r.locked === true, r);
  r = await page.evaluate(async () => { const k = await T.lock.orgKey(); return { key: !!k, shown: T.store.spaceShown(), note: T.t.db.bookings[0].notes }; });
  ok('…while locked the team is not dropped (the lock keeps its own key in memory too): what is at rest is what protects it', r.key && r.shown === 'team-1' && r.note === 'TEAM-SECRET while hidden', r);
  await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await page.waitForFunction(() => localStorage.getItem('logi-db-v1') != null, null, { timeout: 15000 }).catch(() => {}); await sleep(300);
  r = await page.evaluate(() => { const plain = localStorage.getItem('logi-db-v1'); return { locks: [...T.locks], locked: T.lock.isLocked(), shown: T.store.spaceShown(), bound: T.store.db === T.t.db, plainMine: !!plain && !T.leak(plain) && /Harbour Brewing/.test(plain), leak: T.leak(T.disk()) }; });
  ok('…and false at the unlock; the team is still the one shown, and what the unlock put back in plain is the person\'s own copy', r.locks.join() === 'true,false' && r.locked === false && r.shown === 'team-1' && r.bound && r.plainMine && !r.leak, r);
  // "Straight away": hiding is locking, and says so; a listener taken off hears no more
  await page.evaluate(() => { T.lock.setOption({ autoLock: 0 }); T.locks.length = 0; });
  await setVis(page, true); await sleep(100);
  r = await page.evaluate(() => { const locks = [...T.locks]; T.offLock(); return { locks }; });
  ok('…and with "lock straight away", being hidden is being locked: onLock() is told', r.locks.join() === 'true', r);
  await setVis(page, false); await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await sleep(400);
  r = await page.evaluate(() => { T.lock.setOption({ autoLock: 5 }); return { locks: [...T.locks] }; });
  ok('…a listener that was taken off is told nothing more', r.locks.join() === 'true', r);

  // --- a PIN change: the team's key is the same key, and the vault it rewrites is the person's own copy ---
  r = await page.evaluate(async () => { await T.lock.setPin('97531246'); await new Promise(res => setTimeout(res, 300)); return { shown: T.store.spaceShown(), leak: T.leak(T.disk()), len: T.lock.config().len }; });
  ok('a PIN change with a team shown leaves nothing of the team in storage', r.shown === 'team-1' && !r.leak && r.len === 8, r);
  ok('…and orgKey() still opens what it sealed before: the team\'s copy on the device survives a change of PIN', (await opens()) === 'sealed for the team', await opens());
  await page.evaluate(async pin => { await T.lock.setPin(pin); await new Promise(res => setTimeout(res, 300)); }, PIN);

  // --- with a PIN and a vault: storage identical before and after a team was shown, changed and closed ---
  r = await page.evaluate(async () => {
    const { store } = T; store.showSpace(null); await new Promise(res => setTimeout(res, 600));
    const before = JSON.stringify(T.disk()), undo = T.setItems(), t = T.team('team-2');
    store.showSpace(t); store.update(d => { d.bookings[0].title = 'TEAM-SECRET renamed'; }); store.remove('gear', 'tg1'); store.upsert('crew', { id: 'tc8', name: 'TEAM-SECRET new person' });
    await new Promise(res => setTimeout(res, 700)); store.showSpace(null); await new Promise(res => setTimeout(res, 700)); undo();
    return { same: JSON.stringify(T.disk()) === before, sets: T.sets.length, vault: !!localStorage.getItem('logi-vault') };
  });
  ok('with a PIN, a personal profile\'s storage (the vault\'s very bytes included) is identical before and after a team was shown, changed and closed', r.same && r.sets === 0 && r.vault, r);

  // --- a start behind the lock screen: no key before the PIN, the same key after it ---
  await page.reload(); await page.waitForSelector('.lock');
  r = await page.evaluate(async () => { const lock = await import('./js/lock.js'); return { key: await lock.orgKey(), locked: lock.isLocked() }; });
  ok('at a start, before the PIN is entered, orgKey() answers null', r.key === null && r.locked === true, r);
  await unlock(page);
  ok('…and after it the same key again: what was sealed before the restart opens', (await opens()) === 'sealed for the team', await opens());

  // --- guard 2: the unseal sets the vault's copy against the person's own, not against the shown team's ---
  // Two windows. This one is hidden with a team shown whose copy carries a time far ahead. The other changes the
  // person's own data and is then hidden too, so that change is in the vault alone. Back in view, this window takes it.
  const other = await ctx.newPage(); other.on('dialog', d => d.accept()); await other.goto(URL0); await unlock(other);
  await page.evaluate(() => { const t = T.t = T.team(); t.db.updatedAt = Date.now() + 864e5; T.store.showSpace(t); });
  await setVis(page, true); await sleep(500);
  await other.waitForFunction(() => localStorage.getItem('logi-db-v1') != null, null, { timeout: 15000 }).catch(() => {}); // (the other window, in view, puts the plain copies back)
  await other.evaluate(async () => { T.store.update(d => { d.profile = { ...d.profile, name: 'Changed in the other window', updatedAt: Date.now() }; }); await new Promise(res => setTimeout(res, 700)); });
  await setVis(other, true); await other.waitForFunction(() => localStorage.getItem('logi-db-v1') == null, null, { timeout: 15000 }).catch(() => {}); await sleep(300);
  const atRest = await other.evaluate(() => ({ plain: localStorage.getItem('logi-db-v1'), vault: !!localStorage.getItem('logi-vault') }));
  await setVis(page, false); await page.waitForFunction(() => localStorage.getItem('logi-db-v1') != null, null, { timeout: 15000 }).catch(() => {}); await sleep(500);
  r = await page.evaluate(() => ({ name: T.store.personalDb().profile.name, shown: T.store.spaceShown(), bound: T.store.db === T.t.db, disk: (JSON.parse(localStorage.getItem('logi-db-v1') || '{}').profile || {}).name, leak: T.leak(T.disk()) }));
  ok('guard 2: a window coming back with a team shown takes the newer personal copy another window sealed (it compares personalUpdatedAt())', atRest.plain === null && atRest.vault && r.name === 'Changed in the other window' && r.disk === 'Changed in the other window' && r.shown === 'team-1' && r.bound && !r.leak, { atRest, r });
  await other.close();
  await page.evaluate(() => T.store.showSpace(null));

  // --- guards 3 and 4: a wipe and Erase all data take the team's copy and its mark with them ---
  const plant = () => page.evaluate(async () => {
    await new Promise((res, rej) => { const q = indexedDB.open('logi-team', 1); q.onupgradeneeded = () => q.result.createObjectStore('meta'); q.onsuccess = () => { q.result.onversionchange = () => q.result.close(); res(); }; q.onerror = () => rej(q.error); }); // (it lets go when asked to, as js/org/idb.js does)
    await caches.open('logi-org'); await caches.open('logi-share');
    localStorage.setItem('logi-space', JSON.stringify({ v: 1, tid: 'team-1', show: 'team' })); localStorage.setItem('logi-team-tab', 'team'); localStorage.setItem('logi-team-tab-lock', '1');
    localStorage.setItem('vdex-org-status', JSON.stringify({ mode: 'on', apps: 'join', at: 1 })); localStorage.setItem('vdex-org-asked', '1');
    return { db: (await indexedDB.databases()).some(d => d.name === 'logi-team'), cache: await caches.has('logi-org') };
  });
  const left = () => page.evaluate(async () => ({ db: (await indexedDB.databases()).some(d => d.name === 'logi-team'), cache: await caches.has('logi-org'), space: localStorage.getItem('logi-space'), tab: localStorage.getItem('logi-team-tab'), tabLock: localStorage.getItem('logi-team-tab-lock'), status: !!localStorage.getItem('vdex-org-status'), asked: localStorage.getItem('vdex-org-asked'), vault: localStorage.getItem('logi-vault'), cfg: localStorage.getItem('logi-lock') }));
  let planted = await plant();
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { T.lock.wipe('Wiped by the spec.'); })]);
  await page.waitForSelector('#rolodex .drum-btn'); r = await left();
  ok('guard 3: a wipe (too many wrong PINs, Erase this device) deletes the team\'s sealed copy, its mark and the keys that say the device is in a team', planted.db && planted.cache && !r.db && !r.cache && r.space === null && r.tab === null && r.tabLock === null && r.vault === null && r.cfg === null, { planted, r });
  ok('…and leaves what the server offers and that the question was answered (they say nothing about a person)', r.status && r.asked === '1', r);
  await page.evaluate(tools); await page.evaluate(async pin => { T.store.loadSample(); await T.lock.setPin(pin); await new Promise(res => setTimeout(res, 300)); T.store.showSpace(T.team()); }, PIN);
  planted = await plant();
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { T.store.eraseAll(); })]);
  await page.waitForSelector('#rolodex .drum-btn'); r = await left();
  ok('guard 4: Erase all data does the same, also with the team showing, and keeps no logi-space', planted.db && planted.cache && !r.db && !r.cache && r.space === null && r.tab === null && r.tabLock === null && r.vault === null && r.cfg === null && r.status && r.asked === '1', { planted, r });
  r = await page.evaluate(() => { const plain = localStorage.getItem('logi-db-v1') || ''; return { leak: /TEAM-SECRET/.test(JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))), empty: (JSON.parse(plain || '{"bookings":[]}').bookings || []).length === 0 }; });
  ok('…and the Vdex that starts again is empty, with nothing of the team in it', !r.leak && r.empty, r);
  ok('no page errors or policy violations in the lock cases', errors.filter(e => !/a listener that fails/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

/* ==================== c: the modules pinned to the personal copy (§5.3), money and search ==================== */
async function modulesGroup(browser) {
  // The person's own calendar link is to Google, with a stand-in for Google Calendar (as in spec 107).
  const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created', CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const cal = { events: new Map(), n: 0, calls: 0 };
  const ctx = await newContext(browser, { seed: { content: `if (!localStorage.getItem('spec-seeded')) { localStorage.setItem('spec-seeded', '1'); localStorage.setItem('logi-google-tokens', JSON.stringify({ ${JSON.stringify(SCOPE)}: { value: 'tok', exp: Date.now() + 3600e3 } })); localStorage.setItem('logi-google-scopes', ${JSON.stringify(SCOPE)}); }` } });
  await ctx.route('https://www.googleapis.com/calendar/v3/**', async route => {
    const q = route.request(), m = q.method(), p = new URL(q.url()).pathname.replace('/calendar/v3', '');
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    cal.calls++;
    const json = (status, body) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (m === 'GET' && p === '/calendars/cal1') return json(200, { id: 'cal1' });
    if (m === 'GET' && p === '/calendars/cal1/events') return json(200, { items: [...cal.events.values()] });
    if (m === 'POST' && p === '/calendars/cal1/events') { const id = 'ev' + (++cal.n); cal.events.set(id, { id, ...JSON.parse(q.postData()), updated: new Date().toISOString() }); return json(200, { id }); }
    const one = /^\/calendars\/cal1\/events\/(.+)$/.exec(p);
    if (one && m === 'PATCH') { const id = decodeURIComponent(one[1]); if (cal.events.has(id)) Object.assign(cal.events.get(id), JSON.parse(q.postData()), { updated: new Date().toISOString() }); return json(200, {}); }
    if (one && m === 'DELETE') { cal.events.delete(decodeURIComponent(one[1])); return route.fulfill({ status: 204, headers: CORS }); }
    return json(404, {});
  });
  const page = await open(ctx), errors = errorsOf(page);
  const titles = () => [...cal.events.values()].map(e => e.summary || '');

  // --- js/calendar.js: the two-way sync, the push after an edit and the feed are the person's own ---
  let r = await page.evaluate(async () => {
    const { store } = T, c = T.cal = await import('./js/calendar.js'), t = T.t = T.team();
    t.db.calSync = { ...t.db.calSync, provider: null }; // a team's copy has no calendar link
    store.updatePersonal(d => { d.calSync = { provider: 'google', calendarId: 'cal1', calendarFor: 'google', events: {}, feed: false, updatedAt: Date.now() }; });
    store.showSpace(t);
    await c.syncCalendar({ interactive: false, which: 'account' });
    return { state: c.calState.status, mapped: Object.keys(store.personalDb().calSync.events).length, teamMap: Object.keys(t.db.calSync.events || {}).length, changes: t.changes, mine: store.personalDb().bookings.filter(b => b.status !== 'Cancelled').length };
  });
  ok('the two-way calendar sync, run while a team is shown, sends the person\'s own bookings and keeps its map in their own copy', r.state === 'ok' && r.mapped >= r.mine && r.teamMap === 0 && r.changes === 0 && titles().some(x => /Harbour Brewing/.test(x)) && !titles().some(x => /TEAM-SECRET/.test(x)), { r, events: titles().length });
  // an edit made in the calendar comes back into the person's own booking
  { const [id, ev] = [...cal.events.entries()].find(([, e]) => /Wedding weekend/.test(e.summary)); cal.events.set(id, { ...ev, summary: 'Wedding weekend moved — Lee & Marcus', updated: new Date(Date.now() + 5000).toISOString() }); }
  r = await page.evaluate(async () => { const { store } = T, n = T.t.changes; await T.cal.syncCalendar({ interactive: false, which: 'account' }); return { mine: store.personalDb().bookings.some(b => b.title === 'Wedding weekend moved'), team: T.leak(store.personalDb()), changes: T.t.changes - n, teamTitles: T.t.db.bookings.map(b => b.title) }; });
  ok('…and a calendar edit is written back to the person\'s own booking, with the team neither changed nor told', r.mine && !r.team && r.changes === 0 && r.teamTitles.every(x => /TEAM-SECRET/.test(x)), r);
  // a change to the team does not start a calendar sync; a change to the person's own copy does
  { await sleep(1800); const before = cal.calls;
    await page.evaluate(() => { T.store.update(d => { d.bookings.push({ id: 'tb5', title: 'TEAM-SECRET new booking', date: T.today, status: 'Confirmed', updatedAt: Date.now() }); }); });
    await sleep(2200); const afterTeam = cal.calls;
    await page.evaluate(() => { T.store.updatePersonal(d => { d.bookings[0].title = 'Harbour Brewing brand film, retitled'; d.bookings[0].updatedAt = Date.now(); }); });
    for (const end = Date.now() + 12000; Date.now() < end && !titles().some(x => /retitled/.test(x));) await sleep(200); // (the push starts 1.5 s after the change)
    ok('a change to the shown team\'s bookings starts no calendar sync, and a change to the person\'s own bookings still does', afterTeam === before && cal.calls > afterTeam && titles().some(x => /retitled/.test(x)) && !titles().some(x => /TEAM-SECRET/.test(x)), { before, afterTeam, after: cal.calls }); }
  r = await page.evaluate(() => {
    const { store } = T, c = T.cal, t = T.t, shown = c.feedIcs(), own = c.feedIcs(store.personalDb()), one = c.icsFor([t.db.bookings[0]], [], 'x');
    return { shownTeam: T.leak(shown) && !/Harbour Brewing/.test(shown), ownMine: !T.leak(own) && /Harbour Brewing/.test(own), one: /TEAM-SECRET shoot/.test(one), summary: /TEAM-SECRET shoot/.test(c.summaryText(t.db.bookings[0])) };
  });
  ok('"Add to calendar" and a calendar file asked for work on what is shown; the feed is made from the copy it is given', r.shownTeam && r.ownMine && r.one && r.summary, r);

  // --- js/hours.js, js/clock.js: hours and the running clock are the person's own ---
  r = await page.evaluate(async () => {
    const { store } = T, hours = await import('./js/hours.js'), t = T.t, n = t.changes, id = store.personalDb().bookings.find(b => b.date === T.today).id;
    hours.startShift(id); await new Promise(res => setTimeout(res, 60));
    const run = hours.running(), bar = document.getElementById('clockbar');
    const inTeam = { running: !!run && run.bookingId === id, mine: store.personalDb().shifts.some(s => !s.end), team: t.db.shifts.length, changes: t.changes - n, barHidden: bar.hidden };
    store.showSpace(null); await new Promise(res => setTimeout(res, 60));
    const personal = { barHidden: bar.hidden, text: bar.textContent };
    store.showSpace(t); await new Promise(res => setTimeout(res, 60));
    const again = bar.hidden;
    const stopped = hours.stopShift(); const sid = stopped && stopped.id; hours.deleteShift(sid);
    return { inTeam, personal, again, stopped: !!stopped && !!stopped.end, deleted: !store.personalDb().shifts.some(s => s.id === sid) && !!store.personalDb().deleted[sid] && !t.db.deleted[sid], teamShifts: t.db.shifts.length, changes: t.changes - n };
  });
  ok('the clock started, stopped and deleted while a team is shown is the person\'s own: their shifts, never the team\'s, and the team is told nothing', r.inTeam.running && r.inTeam.mine && r.inTeam.team === 0 && r.stopped && r.deleted && r.teamShifts === 0 && r.changes === 0, r);
  ok('the running clock\'s strip is hidden over a team\'s pages and back over the person\'s own', r.inTeam.barHidden === true && r.personal.barHidden === false && /Elm Hall/.test(r.personal.text) && r.again === true, r);

  // --- js/backup.js: health, export and import are about the person's own Vdex ---
  r = await page.evaluate(async () => {
    const { store } = T, backup = await import('./js/backup.js'), t = T.t; store.showSpace(t);
    const mine = store.personalDb(); t.db.bookings = []; t.db.gear = []; t.db.crew = []; t.db.venues = []; // an empty team: the person's own Vdex still has work to back up
    for (const k of ['logi-backup-export', 'logi-sync-at', 'logi-backup-cloud']) localStorage.removeItem(k);
    const health = backup.health().level;
    document.querySelectorAll('.toast').forEach(x => x.remove());
    await backup.exportFile(); // asks the licence: in a team the space answers, with its own words
    return { health, mineCount: mine.bookings.length, refused: [...document.querySelectorAll('.toast')].map(x => x.textContent) };
  });
  ok('the backup health line counts the person\'s own records, not the shown team\'s', r.health === 'none' && r.mineCount > 0, r);
  ok('Export backup is refused in a team with the team\'s own words', r.refused.length === 1 && /team’s server/.test(r.refused[0]), r.refused);
  { const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => import('./js/backup.js').then(b => b.exportFile({ always: true })))]);
    const text = fs.readFileSync(await download.path(), 'utf8');
    ok('a backup file saved while a team is shown holds the person\'s own Vdex and nothing of the team', /Harbour Brewing/.test(text) && !/TEAM-SECRET/.test(text) && JSON.parse(text).bookings.length === 8, text.length + ' characters'); }
  r = await page.evaluate(async () => {
    const { store } = T, backup = await import('./js/backup.js'), t = T.team('team-4'); store.showSpace(t); const teamText = JSON.stringify(t.db);
    const data = JSON.parse(store.serialize()); data.bookings = data.bookings.slice(0, 2); data.profile = { ...data.profile, name: 'Imported' };
    let asked = ''; const was = window.confirm; window.confirm = m => { asked = m; return true; };
    store.setGate(() => false); // the person's own Vdex read-only (no licence): the import is a change to it, and is refused
    await backup.importData(new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' }));
    const refused = { asked, name: store.personalDb().profile.name, shown: store.spaceShown() };
    store.setGate(null); store.showSpace(t);
    await backup.importData(new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' }));
    window.confirm = was;
    return { refused, asked, shown: store.spaceShown(), mine: store.personalDb().profile.name === 'Imported' && store.personalDb().bookings.length === 2, team: JSON.stringify(t.db) === teamText };
  });
  ok('Import backup with a team shown goes into the person\'s own Vdex: it shows it, counts what it will delete there, and leaves the team\'s copy alone', r.shown === null && r.mine && r.team && /6 bookings/.test(r.asked), r);
  ok('…and asks the personal gate, not the team\'s: a read-only personal Vdex is not replaced', r.refused.asked === '' && r.refused.name !== 'Imported' && r.refused.shown === null, r.refused);

  // --- js/money.js: store.can('money'), numbers through the team, the billing settings ---
  r = await page.evaluate(async () => {
    const { store } = T, money = await import('./js/money.js'), out = {};
    store.loadSample(); const mineId = store.personalDb().bookings[0].id;
    const nextBox = () => [...money.billingPanel().querySelectorAll('input')].some(x => /^Next (quote|invoice) number$/.test(x.getAttribute('aria-label')));
    out.personal = { next: money.nextNumber('quote'), block: !!money.moneyBlock(store.db.bookings[0], () => {}), budget: !!money.budgetBlock(store.db.bookings[0]), nextBox: nextBox() };
    // (a document of the person's own that has no number, from an old file, is no document "waiting for its number")
    store.update(d => { d.bookings[0].quote = { number: '', date: T.today, status: 'Draft', lines: [], taxRate: 0, calc: 2, updatedAt: Date.now() }; });
    { const el = money.moneyPage(store.db.bookings[0], 'quote', () => {}); out.personal.noNumber = { says: /Gets its number/.test(el.textContent), print: [...el.querySelectorAll('button')].some(x => /Print/.test(x.textContent)), sent: [...el.querySelectorAll('button')].some(x => /Mark as sent/.test(x.textContent)) }; }
    store.update(d => { delete d.bookings[0].quote; });
    const t = T.t = T.team(); store.showSpace(t);
    t.cans.money = false; const b = t.db.bookings[0];
    out.none = { block: money.moneyBlock(b, () => {}), budget: money.budgetBlock(b), page: money.moneyPage(b, 'quote', () => {}).textContent, overview: (money.openMoney(), document.querySelectorAll('.sheet').length) };
    t.cans = {}; out.withMoney = { block: !!money.moneyBlock(b, () => {}), budget: !!money.budgetBlock(b), next: money.nextNumber('quote') };
    // a member (not the admin) cannot write the billing settings; the admin can
    t.cans.admin = false; const n = t.changes;
    out.member = { set: money.setBilling({ terms: 'TEAM-SECRET terms' }), terms: t.db.billing.terms || null, changes: t.changes - n, panel: [...money.billingPanel().querySelectorAll('input, select, textarea, button')].map(x => [x.className, x.disabled]) };
    t.cans = {}; out.admin = { set: money.setBilling({ terms: 'TEAM-SECRET terms', quotePrefix: 'TQ-' }), terms: t.db.billing.terms, mineTerms: store.personalDb().billing.terms || null, panel: [...money.billingPanel().querySelectorAll('input')].some(x => x.disabled), nextBox: nextBox() };
    out.mineId = mineId;
    return out;
  });
  ok('with no team, quote numbers, the "next number" boxes and the money and budget blocks are as before', /^Q-\d{4}$/.test(r.personal.next) && r.personal.block && r.personal.budget && r.personal.nextBox && !r.personal.noNumber.says && r.personal.noNumber.print && r.personal.noNumber.sent, r.personal);
  ok('a member without Money gets no Money block, no Budget block, no quote or invoice page and no overview', r.none.block === null && r.none.budget === null && r.none.page === '' && r.none.overview === 0, r.none);
  ok('…and a member with Money gets them', r.withMoney.block && r.withMoney.budget, r.withMoney);
  ok('in a team nextNumber() proposes none and the billing settings offer no "next number" box: numbers are the server\'s', r.withMoney.next === '' && r.admin.nextBox === false, { next: r.withMoney.next, nextBox: r.admin.nextBox });
  ok('a member cannot write the billing settings (the panel is read-only but for the price list\'s button); the admin can, in the team\'s copy only', r.member.set === false && r.member.terms === null && r.member.changes === 0 && r.member.panel.length > 10 && r.member.panel.every(([cls, off]) => off === !/price-list-btn/.test(cls)) && r.admin.set === true && r.admin.terms === 'TEAM-SECRET terms' && r.admin.mineTerms === null && r.admin.panel === false, { member: { ...r.member, panel: r.member.panel.length }, admin: r.admin });
  // a new quote in a team: no number box, saved as a draft without one, numbered by the team's server
  r = await page.evaluate(async () => {
    const { store } = T, money = await import('./js/money.js'), t = T.t, b = t.db.bookings[0], out = {};
    let answer = null, asks = 0; window.vdexTeam = { name: 'TEAM-SECRET Films', team: { numbers: { next: async kind => { asks++; return answer; } } } };
    money.editMoney(b, 'quote', () => {}, { lines: [{ id: 'l1', desc: 'TEAM-SECRET line', qty: 1, unit: 'day', price: 100 }] });
    const form = document.querySelector('.sheet form'); out.form = { number: [...form.querySelectorAll('label')].some(l => /number/i.test(l.textContent)), fields: form.querySelectorAll('input, select, textarea').length };
    form.querySelector('select').value = 'Sent'; form.querySelector('select').dispatchEvent(new Event('change', { bubbles: true }));
    form.requestSubmit(); await new Promise(res => setTimeout(res, 150));
    const doc = () => t.db.bookings[0].quote || {};
    out.saved = { number: doc().number, status: doc().status, lines: (doc().lines || []).length, asks, nextQuote: t.db.billing.nextQuote || null };
    const pageEl = () => money.moneyPage(t.db.bookings[0], 'quote', () => {});
    const el = pageEl(); await new Promise(res => setTimeout(res, 50));
    out.waiting = { says: /Gets its number when you are online/.test(el.textContent), buttons: [...el.querySelectorAll('button, a.btn')].map(x => x.textContent.trim()), asksNow: asks };
    answer = 7; await new Promise(res => setTimeout(res, 5200)); // (the server is not asked again for five seconds)
    pageEl(); await new Promise(res => setTimeout(res, 150));
    const el2 = pageEl();
    out.numbered = { number: doc().number, buttons: [...el2.querySelectorAll('button, a.btn')].map(x => x.textContent.trim()), says: /Gets its number/.test(el2.textContent), asks, nextQuote: t.db.billing.nextQuote || null, mine: T.leak(store.personalDb()) };
    pageEl(); await new Promise(res => setTimeout(res, 100)); out.asksAfter = asks;
    // sent: in the person's own Vdex this moves "next quote number" in the billing settings past it; never in a team
    const nextWas = t.db.billing.nextQuote; money.setDocStatus(t.db.bookings[0].id, 'quote', 'Sent');
    out.sent = { status: doc().status, number: doc().number, nextWas, next: t.db.billing.nextQuote, asks };
    return out;
  });
  ok('a new quote in a team has no number box, and is saved without a number as a draft, whatever status was chosen', r.form.number === false && r.saved.number === '' && r.saved.status === 'Draft' && r.saved.lines === 1 && r.saved.asks === 1, { form: r.form, saved: r.saved });
  ok('…while there is no number it says so, and cannot be printed, saved as a PDF, sent or marked sent', r.waiting.says && !r.waiting.buttons.some(x => /Print|PDF|Email|Share|Link for the client|Mark as sent|Web page|Copy text/.test(x)) && r.waiting.buttons.some(x => /Edit/.test(x)), r.waiting);
  ok('…and once the team\'s server answers it carries that number, with the team\'s prefix, and everything is offered again', r.numbered.number === 'TQ-0007' && !r.numbered.says && ['Print', 'PDF', 'Mark as sent', 'Link for the client'].every(w => r.numbered.buttons.some(x => x.includes(w))) && r.asksAfter === r.numbered.asks && !r.numbered.mine, r.numbered);
  ok('…and sending it does not move the billing settings\' own "next number" in a team, nor ask for another number', r.sent.status === 'Sent' && r.sent.number === 'TQ-0007' && r.sent.next === r.sent.nextWas && r.sent.asks === r.numbered.asks, r.sent);
  // the overdue reminder is about the person's own invoices, in their own currency
  r = await page.evaluate(async () => {
    const { store } = T, money = await import('./js/money.js'); localStorage.removeItem('logi-money-nudge');
    store.updatePersonal(d => { d.profile.currency = '$'; d.bookings[0].invoice = { number: 'INV-0001', date: '2020-01-01', due: '2020-01-15', status: 'Sent', lines: [{ id: 'a', desc: 'x', qty: 1, price: 250 }], taxRate: 0, calc: 2, updatedAt: Date.now() }; });
    T.t.db.bookings[0].invoice = { number: 'TEAM-SECRET-1', date: '2020-01-01', due: '2020-01-15', status: 'Sent', lines: [{ id: 'a', desc: 'x', qty: 1, price: 999 }], taxRate: 0, calc: 2 };
    document.querySelectorAll('.toast').forEach(x => x.remove()); money.moneyNudge(); await new Promise(res => setTimeout(res, 3800));
    return [...document.querySelectorAll('.toast')].map(x => x.textContent);
  });
  ok('the overdue reminder counts the person\'s own invoices, in their own currency, while a team is shown', r.length === 1 && /^1 invoice is overdue \(\$250\.00\)/.test(r[0]), r);

  // --- js/search.js follows what is shown ---
  r = await page.evaluate(async () => {
    const { store } = T, search = await import('./js/search.js'), t = T.t, out = {};
    const hits = q => search.find(q).results.map(x => `${x.e.group}:${x.e.kind}:${x.e.title}`);
    t.db.priceList = { list: [{ id: 'p1', cat: 'Crew', desc: 'TEAM-SECRET rate card line' }], region: '', updatedAt: 1 };
    out.team = { secret: hits('TEAM-SECRET').length, harbour: hits('Harbour').length, me: hits('TEAM-SECRET name').filter(x => x.startsWith('me:')).length, quote: hits('TQ-0007').length, price: hits('rate card').length };
    t.cans.money = false; store.touch(); out.noMoney = { quote: hits('TQ-0007').length, price: hits('rate card').length, booking: hits('TEAM-SECRET shoot').filter(x => x.startsWith('bookings:')).length }; t.cans = {};
    search.openSearch(); const input = document.getElementById('searchInput'); out.placeholder = [input.placeholder, input.getAttribute('aria-label')]; search.closeSearch(true);
    store.showSpace(null);
    out.personal = { secret: hits('TEAM-SECRET').length, harbour: hits('Harbour').length, me: hits(store.db.profile.name).filter(x => x.startsWith('me:')).length };
    search.openSearch(); out.placeholderOwn = [input.placeholder, input.getAttribute('aria-label')]; search.closeSearch(true);
    return out;
  });
  ok('search finds the shown team\'s records and none of the person\'s own, and the other way round once the team is closed', r.team.secret > 0 && r.team.harbour === 0 && r.personal.secret === 0 && r.personal.harbour > 0, r);
  ok('…a team has no "Your details" entry; without Money there is no quote, invoice or price-list entry, and the booking is still found', r.team.me === 0 && r.personal.me === 1 && r.team.quote === 1 && r.team.price === 1 && r.noMoney.quote === 0 && r.noMoney.price === 0 && r.noMoney.booking === 1, r);
  ok('…and the search field names what it searches', r.placeholder[0] === 'Search TEAM-SECRET Films…' && r.placeholder[1] === 'Search everything in TEAM-SECRET Films' && r.placeholderOwn[0] === 'Search everything…' && r.placeholderOwn[1] === 'Search everything in Vdex', r);
  ok('no page errors or policy violations in the module cases', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

/* ====================== d: the service worker's two lists and the mark 'logi-org' (§5.8) ====================== */
async function workerGroup(browser) {
  // A copy of the website with files of the organisation's in it (a module that imports another, the Team page, the
  // zip writer, the two documents), stamped as a deploy stamps it, and served by a server that counts what it is asked.
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-org-sw-'));
  try {
    for (const n of fs.readdirSync(ROOT)) if (/\.(html|css|webmanifest)$/.test(n) || ['js', 'vendor', 'icons', 'tools', '.well-known', 'sw.js'].includes(n)) fs.cpSync(path.join(ROOT, n), path.join(site, n), { recursive: true });
    fs.writeFileSync(path.join(site, 'js/org/zz-a.js'), "import { B } from './zz-b.js';\nexport const A = 'a+' + B;\n");
    fs.writeFileSync(path.join(site, 'js/org/zz-b.js'), "export const B = 'b';\n");
    fs.writeFileSync(path.join(site, 'js/org/zz.css'), '.org-zz { color: red; }\n');
    fs.writeFileSync(path.join(site, 'js/pages/team.js'), "export const team = { id: 'team' };\n");
    fs.writeFileSync(path.join(site, 'js/zip-write.js'), 'export const zip = 1;\n');
    // The organisation's pages: the three documents, and any other the site publishes (tools/site-files.mjs).
    const DOCS = [...new Set(['org-terms.html', 'org-privacy.html', 'org-subprocessors.html', ...(await import(path.join(ROOT, 'tools/site-files.mjs'))).PAGES.filter(f => /^org-/.test(f))])];
    for (const f of DOCS) fs.writeFileSync(path.join(site, f), `<!doctype html><meta charset="utf-8"><title>${f}</title><p id="doc">${f}</p>`);
    { const list = path.join(site, 'tools/site-files.mjs'), text = fs.readFileSync(list, 'utf8'), withDocs = text.replace("export const PAGES = ['index.html',", `export const PAGES = ['index.html', ${DOCS.map(f => `'${f}'`).join(', ')},`); if (withDocs === text) throw new Error('tools/site-files.mjs has no PAGES line to add the two documents to'); fs.writeFileSync(list, withDocs); } // as the track that writes them will list them
    const stamped = spawnSync(process.execPath, [path.join(site, 'tools/stamp-build.mjs')], { env: { ...process.env, BUILD_SHA: 'aaa1111bbb', GITHUB_SHA: '' }, encoding: 'utf8' });
    const sw1 = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
    const listIn = (text, name) => [...text.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    const SHELL = listIn(sw1, 'SHELL'), ORG = listIn(sw1, 'ORG_SHELL');
    const orgFile = f => /^(js\/org\/|org-[a-z-]+\.html$|(js\/pages\/team\.js|js\/zip-write\.js)$)/.test(f);
    // Whatever is under js/org/ in this copy (the tracks add to it), with the three files written above among them.
    const expectOrg = [...fs.readdirSync(path.join(site, 'js/org'), { recursive: true }).map(f => 'js/org/' + String(f).split(path.sep).join('/')).filter(f => fs.statSync(path.join(site, f)).isFile()), 'js/pages/team.js', 'js/zip-write.js', ...DOCS];
    ok('a stamped worker has two lists: SHELL with no file of Vdex for Organisations, and ORG_SHELL with exactly those (everything under js/org/, the Team page, the zip writer, the two documents)', stamped.status === 0 && !SHELL.some(orgFile) && ORG.every(orgFile) && expectOrg.every(f => ORG.includes(f)) && ['js/org/proto.js', 'js/org/zz-a.js', 'js/org/zz-b.js', 'js/org/zz.css'].every(f => ORG.includes(f)) && ORG.length === expectOrg.length && !ORG.some(f => SHELL.includes(f)) && SHELL.includes('js/store.js') && SHELL.includes('js/pages/bookings.js'), `${SHELL.length} + ${ORG.length}: ${ORG.join(', ')}; ${(stamped.stdout + stamped.stderr).trim()}`);
    // What the organisation's modules fetch, followed through every import, import() and new URL(…, import.meta.url):
    // a file that only they reach is one of theirs, so it must be on ORG_SHELL and never on SHELL, whatever its folder.
    // (The rule in tools/stamp-build.mjs goes by folder and name: a helper put beside the personal modules for a team's
    // use alone would go on the list every device downloads, and nothing else would say so.) Each file they reach is on
    // one of the two lists, so a device in a team has it offline.
    const reachCheck = (extra = {}) => {
      const text = f => (f in extra ? extra[f] : fs.existsSync(path.join(site, f)) && fs.statSync(path.join(site, f)).isFile() ? fs.readFileSync(path.join(site, f), 'utf8') : null);
      const code = t => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
      const refs = f => {
        const t = text(f); if (t === null || !/\.(m?js|html)$/.test(f)) return [];
        const pats = f.endsWith('.html') ? [/<script[^>]*\ssrc="([^"]+)"/g, /rel="modulepreload" href="([^"]+)"/g, /\bimport\(\s*['"]([^'"`]+)['"]\s*\)/g, /\bimport\s[^'"`;()]*?['"]([^'"]+)['"]/g]
          : [/(?:^|[;\n}])\s*(?:import|export)\s[^'"`;]*?['"]([^'"]+)['"]/g, /\bimport\(\s*['"]([^'"`]+)['"]\s*\)/g, /new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g];
        const out = [];
        for (const re of pats) for (const m of (f.endsWith('.html') ? t : code(t)).matchAll(re)) if (f.endsWith('.html') ? !/^[a-z]+:|^\/\//i.test(m[1]) : /^\.\.?\//.test(m[1])) out.push(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1].split(/[?#]/)[0])));
        return out;
      };
      const files = [...new Set([...SHELL, ...ORG, ...Object.keys(extra)])].filter(f => f !== './' && text(f) !== null);
      const org = new Set(files.filter(f => ORG.includes(f) || (f in extra && orgFile(f))));
      const reach = starts => { const seen = new Set(), todo = [...starts]; while (todo.length) { const f = todo.pop(); if (seen.has(f) || text(f) === null) continue; seen.add(f); for (const g of refs(f)) if (!org.has(g)) todo.push(g); } return seen; };
      const personal = reach(files.filter(f => f.endsWith('.html') && !org.has(f)));
      const theirs = [...new Set([...org].flatMap(refs))].filter(g => text(g) !== null);
      const shell = new Set([...SHELL, ...Object.keys(extra).filter(f => !orgFile(f))]);
      return { onlyTheirs: theirs.filter(g => !org.has(g) && !personal.has(g)).sort(), unlisted: theirs.filter(g => !org.has(g) && !shell.has(g)).sort(), personal: personal.size, reached: theirs.length };
    };
    const reached = reachCheck();
    ok('every file that only the organisation’s modules reach (through import, import() and new URL) is on ORG_SHELL, and each file they reach is on one of the two lists', stamped.status === 0 && reached.onlyTheirs.length === 0 && reached.unlisted.length === 0 && reached.personal > 50 && reached.reached > 30 && ORG.includes('js/zip-write.js') && ORG.includes('js/org/chat.css'), reached);
    // (the check itself: a helper beside the personal modules that only an organisation module imports is found)
    const planted = reachCheck({ 'js/org/zz-c.js': "import { x } from '../zz-helper.js';\nexport const c = x;\n", 'js/zz-helper.js': 'export const x = 1;\n' });
    ok('…and a helper outside js/org/ that only an organisation module imports is found (a stamp would put it on SHELL)', JSON.stringify(planted.onlyTheirs.filter(f => !reached.onlyTheirs.includes(f))) === '["js/zz-helper.js"]', planted);
    const stage = () => { const out = spawnSync(process.execPath, [path.join(site, 'tools/stage-site.mjs'), 'out'], { cwd: site, encoding: 'utf8' }); const there = f => fs.existsSync(path.join(site, 'out', f)); const got = { status: out.status, said: (out.stdout + out.stderr).trim().slice(0, 200), published: out.status === 0 && ORG.every(there) }; fs.rmSync(path.join(site, 'out'), { recursive: true, force: true }); return got; };
    const staged = stage();
    fs.renameSync(path.join(site, 'js/org/zz-b.js'), path.join(site, 'zz-b.aside')); const short = stage(); fs.renameSync(path.join(site, 'zz-b.aside'), path.join(site, 'js/org/zz-b.js'));
    ok('…and staging publishes every file of both lists, and stops when one that ORG_SHELL names is not there', staged.status === 0 && staged.published && short.status === 1 && /not published: js\/org\/zz-b\.js/.test(short.said), { staged, short });

    const { serve } = await import('../lib.mjs');
    const hits = []; let swNow = sw1, verNow = fs.readFileSync(path.join(site, 'js/version.js'), 'utf8');
    const inner = await serve(site, 0, process.env.VDEX_STATUS_KEY), innerPort = inner.address().port;
    const http = require('http');
    const front = http.createServer((req, res) => {
      const p = new URL(req.url, 'http://x').pathname; hits.push(p.slice(1));
      if (p === '/sw.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(swNow); }
      if (p === '/js/version.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(verNow); }
      const up = http.request({ host: '127.0.0.1', port: innerPort, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(up);
    });
    await new Promise(res => front.listen(0, '127.0.0.1', res));
    const base = `http://localhost:${front.address().port}/`;
    const asked = f => hits.filter(h => h === f).length;
    const ctx = await newContext(browser), page = await ctx.newPage(); page.on('dialog', d => d.accept());
    await page.goto(base); await page.waitForSelector('#rolodex .drum-btn'); await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 30000 });
    const until = async (ms, test) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await test()) return true; await sleep(100); } return false; };
    // which of a list a build's cache holds
    const held = (name, list, pg = page) => pg.evaluate(async ([n, files]) => { if (!(await caches.has(n))) return -1; const have = new Set((await (await caches.open(n)).keys()).map(r => r.url)); return files.filter(f => have.has(new URL(f, location.origin + '/').href)).length; }, [name, list]);
    await until(15000, async () => (await held('logi-aaa1111', SHELL)) === SHELL.length);

    // --- a device in no team ---
    let r = { shell: await held('logi-aaa1111', SHELL), org: await held('logi-aaa1111', ORG), asked: ORG.map(asked).reduce((a, b) => a + b, 0), marker: await page.evaluate(() => caches.has('logi-org')) };
    ok('a device in no team keeps every file of SHELL offline and none of ORG_SHELL, and its install asked the server for none of them', r.shell === SHELL.length && r.org === 0 && r.asked === 0 && r.marker === false, r);
    r = await page.evaluate(async () => { const one = await (await fetch('js/org/zz-a.js')).text(), two = await (await fetch('js/org/zz-a.js')).text(), css = (await fetch('js/org/zz.css')).status; const m = await import('./js/org/zz-a.js'); return { one: /zz-b/.test(one), two: one === two, css, A: m.A }; });
    r.asks = [asked('js/org/zz-a.js'), asked('js/org/zz-b.js'), asked('js/org/zz.css')]; r.kept = await held('logi-aaa1111', ORG);
    ok('rule 3: with no mark, a request for an organisation file goes to the server every time and is not kept', r.one && r.two && r.css === 200 && r.A === 'a+b' && r.asks[0] >= 2 && r.asks[1] >= 1 && r.asks[2] === 1 && r.kept === 0, r);
    await ctx.setOffline(true);
    r = await page.evaluate(() => fetch('js/org/zz-a.js').then(x => 'answered ' + x.status, () => 'failed'));
    await ctx.setOffline(false);
    ok('…so without a connection it is simply not there (a personal user has none of it)', r === 'failed', r);
    { const doc = await ctx.newPage(); const before = asked('org-terms.html'); await doc.goto(base + 'org-terms.html'); const text = await doc.locator('#doc').textContent(); await doc.close();
      ok('…and one of its documents, opened as a page, comes from the server and is not kept either', text === 'org-terms.html' && asked('org-terms.html') === before + 1 && (await held('logi-aaa1111', ORG)) === 0, { text, asked: asked('org-terms.html') - before }); }

    // --- joining: the page makes the mark and asks the worker for the files ---
    hits.length = 0;
    r = await page.evaluate(() => new Promise(async done => { await caches.open('logi-org'); const got = e => { if (e.data && e.data.type === 'org') { navigator.serviceWorker.removeEventListener('message', got); done(e.data); } }; navigator.serviceWorker.addEventListener('message', got); navigator.serviceWorker.controller.postMessage('org'); setTimeout(() => done({ timedOut: true }), 15000); }));
    r.org = await held('logi-aaa1111', ORG); r.fetched = ORG.filter(f => asked(f) === 1).length;
    ok('rule 2: once the mark is made and the worker is told (\'org\'), every file of ORG_SHELL is fetched into this build\'s cache, and the page hears that none is missing', r.type === 'org' && r.missing === 0 && r.build === 'aaa1111' && r.org === ORG.length && r.fetched === ORG.length, r);
    hits.length = 0; await ctx.setOffline(true);
    r = await page.evaluate(async () => { const m = await import('./js/org/zz-a.js?offline=1'), css = await (await fetch('js/org/zz.css')).text(), team = await import('./js/pages/team.js'); return { A: m.A, css: /org-zz/.test(css), team: team.team.id }; }).catch(e => ({ error: String(e.message).split('\n')[0] }));
    { const doc = await ctx.newPage(); r.doc = await doc.goto(base + 'org-privacy.html').then(() => doc.locator('#doc').textContent(), e => String(e.message).split('\n')[0]); await doc.close(); }
    await ctx.setOffline(false);
    ok('…and they are then served from that cache alone: the team\'s modules, styles and documents open with no connection, and the server is asked for none', r.A === 'a+b' && r.css && r.team === 'team' && r.doc === 'org-privacy.html' && ORG.every(f => asked(f) === 0), { r, asked: ORG.filter(f => asked(f) > 0) });
    // a file that went missing is put back by the tidy, as a SHELL file is
    r = await page.evaluate(async () => { const c = await caches.open('logi-aaa1111'); await c.delete(new URL('js/org/zz-b.js', location.href).href); await c.delete(new URL('js/store.js', location.href).href); navigator.serviceWorker.controller.postMessage('cleanup'); return true; });
    await until(10000, async () => (await held('logi-aaa1111', ORG)) === ORG.length && (await held('logi-aaa1111', SHELL)) === SHELL.length);
    r = { org: await held('logi-aaa1111', ORG), shell: await held('logi-aaa1111', SHELL), marker: await page.evaluate(() => caches.has('logi-org')), share: await page.evaluate(async () => { await caches.open('logi-share'); navigator.serviceWorker.controller.postMessage('cleanup'); await new Promise(res => setTimeout(res, 800)); return [await caches.has('logi-share'), await caches.has('logi-org')]; }) };
    ok('…a missing one is put back by the tidy (refill), and rule 1: the tidy keeps the mark, as it keeps a parked share', r.org === ORG.length && r.shell === SHELL.length && r.marker === true && r.share.join() === 'true,true', r);

    // --- an update while in a team: the new build installs with the organisation's files, and the mark stays ---
    hits.length = 0; swNow = sw1.replace("const BUILD = 'aaa1111';", "const BUILD = 'bbb2222';"); verNow = verNow.replace("BUILD = 'aaa1111'", "BUILD = 'bbb2222'");
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(reg => reg.update()));
    await until(30000, async () => (await held('logi-bbb2222', [...SHELL, ...ORG])) === SHELL.length + ORG.length);
    const atInstall = { shell: await held('logi-bbb2222', SHELL), org: await held('logi-bbb2222', ORG) };
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(reg => { if (reg.waiting) reg.waiting.postMessage('skip-waiting'); }));
    await until(30000, () => page.evaluate(async () => (await caches.keys()).every(k => k === 'logi-bbb2222' || k === 'logi-share' || k === 'logi-org')));
    r = { atInstall, keys: (await page.evaluate(() => caches.keys())).sort(), fetched: ORG.filter(f => asked(f) >= 1).length };
    ok('an update on a device in a team fetches both lists with the new build, drops the old build\'s cache and keeps the mark', atInstall.shell === SHELL.length && atInstall.org === ORG.length && r.keys.join() === 'logi-bbb2222,logi-org,logi-share' && r.fetched === ORG.length, r);

    // --- leaving: the mark is deleted; the files go at the next tidy, and requests go to the server again ---
    await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await page.waitForFunction(() => navigator.serviceWorker.controller != null);
    // (before the tidy has run, the copies this build still holds are already passed over: a page and a file both come from the server)
    await page.evaluate(() => caches.delete('logi-org')); hits.length = 0;
    const early = await page.evaluate(async () => (await fetch('js/org/zz-b.js')).status);
    { const doc = await ctx.newPage(); await doc.goto(base + 'org-privacy.html'); await doc.locator('#doc').textContent(); await doc.close(); }
    ok('after leaving (the mark deleted), what this build still holds of the organisation is no longer served: a file and a document both come from the server', early === 200 && asked('js/org/zz-b.js') === 1 && asked('org-privacy.html') === 1, { file: asked('js/org/zz-b.js'), page: asked('org-privacy.html') });
    await page.evaluate(() => navigator.serviceWorker.controller.postMessage('cleanup'));
    await until(10000, async () => (await held('logi-bbb2222', ORG)) === 0);
    hits.length = 0;
    r = await page.evaluate(async () => { await (await fetch('js/org/zz-a.js')).text(); await (await fetch('js/org/zz-a.js')).text(); return true; });
    r = { org: await held('logi-bbb2222', ORG), shell: await held('logi-bbb2222', SHELL), asks: asked('js/org/zz-a.js') };
    ok('…the organisation\'s files go from the cache at the next tidy, SHELL stays whole, and requests go to the server again, unkept', r.org === 0 && r.shell === SHELL.length && r.asks === 2, r);
    // --- an update on a device in no team downloads none of it ---
    hits.length = 0; swNow = sw1.replace("const BUILD = 'aaa1111';", "const BUILD = 'ccc3333';"); verNow = verNow.replace("BUILD = 'bbb2222'", "BUILD = 'ccc3333'");
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(reg => reg.update()));
    await until(30000, async () => (await held('logi-ccc3333', SHELL)) === SHELL.length);
    r = { shell: await held('logi-ccc3333', SHELL), org: await held('logi-ccc3333', ORG), asked: ORG.filter(f => asked(f) > 0) };
    ok('…and the next update of that device, now in no team, downloads none of the organisation\'s files', r.shell === SHELL.length && r.org === 0 && r.asked.length === 0, r);
    await ctx.close(); front.close(); inner.close();
  } finally { fs.rmSync(site, { recursive: true, force: true }); }
}

/* ============================== e: the tools, the budget, the desktop switch ============================== */
async function toolsGroup() {
  // --- tools/compat-any.mjs ---
  const run = () => spawnSync(process.execPath, [path.join(REPO, 'tools/compat-any.mjs')], { env: { ...process.env, ROOT }, encoding: 'utf8' });
  const clean = run();
  ok('tools/compat-any.mjs: no later-fetched module takes a name from a start-up module beyond the 1.6.0 baseline', clean.status === 0 && /^no name beyond the 1\.6\.0 baseline/m.test(clean.stdout), clean.stdout.trim().split('\n').slice(-3).join(' | '));
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO, 'tests/fixtures/baseline-exports.json'), 'utf8'));
  ok('…read from a fixture of the baseline\'s export names (no git needed): its 35 start-up modules, without the names this build adds', fixture.baseline === '1.6.0' && Object.keys(fixture.modules).length === 35 && fixture.modules['js/store.js'].includes('update') && !['personalDb', 'showSpace', 'spaceShown', 'updatePersonal', 'vaultRevision', 'blankDb', 'can'].some(n => fixture.modules['js/store.js'].includes(n)) && !fixture.modules['js/lock.js'].includes('orgKey') && !fixture.modules['js/lock.js'].includes('onLock'), Object.keys(fixture.modules).length + ' modules');
  const probe = path.join(ROOT, 'js', 'zz-compat-probe.js');
  const tryOne = text => { fs.writeFileSync(probe, text); const out = run(); fs.rmSync(probe); return out; };
  const named = tryOne("import { personalDb } from './store.js';\nexport const a = personalDb();\n");
  const bare = tryOne("import * as store from './store.js';\nexport const a = store.spaceShown();\n");
  const unlisted = tryOne("import * as store from './store.js';\nexport const a = store.dropTeam ? 1 : 0, b = store.notANameOfThisBuild;\nexport const c = store.personalUpdatedAt ? store.personalUpdatedAt() : 0;\n");
  const guarded = tryOne("import * as store from './store.js';\nimport * as lock from './lock.js';\n// store.showSpace( in a comment is no use of it\nexport const a = store.personalDb ? store.personalDb() : store.db, b = store.spaceShown && store.spaceShown(), c = lock.orgKey ? lock.orgKey() : null, d = store.update;\n");
  const lazy = tryOne("import { ACTIONS } from './prompter-stage.js';\nexport const a = ACTIONS;\n");
  ok('…a named import of a newer name is reported', named.status === 1 && /zz-compat-probe\.js: \{ personalDb \} from js\/store\.js is not exported by the baseline/.test(named.stdout) && /1 name beyond the 1\.6\.0 baseline/.test(named.stdout), named.stdout.trim().split('\n')[0]);
  ok('…a newer name reached through the namespace with no test for it is reported', bare.status === 1 && /store\.spaceShown \(js\/store\.js\) is newer than the baseline and is used without a test/.test(bare.stdout), bare.stdout.trim().split('\n')[0]);
  ok('…the same name behind a test of its own, with a fallback, is allowed, as is every baseline name', guarded.status === 0, guarded.stdout.trim().split('\n').slice(-1)[0]);
  ok('…and what one later-fetched module takes from another is not this check\'s business (they come from one build)', lazy.status === 0 && unlisted.status === 0, (lazy.stdout + unlisted.stdout).trim().split('\n').slice(-1)[0]);

  // --- this track's share of the start-up byte budget (the whole budget is spec 50's) ---
  // What its eight start-up files weighed before the organisation build (step 0). When a fix to Vdex itself that
  // changes one of them is merged into the organisation's branch, whoever merges raises that file's number here, as
  // START_BYTES is raised in spec 50.
  // (Vdex 1.7.2 and 1.7.3 raised calendar.js by 320, money.js by 893 and hours.js by 290; 1.7.4 store.js by 16 and clock.js by 254;
  // + 161 for Vdex 1.7.9 (Google stays signed in): store.js by 149 and lock.js by 23, and calendar.js 11 smaller; 1.7.10 calendar.js by 432, and its security review lock.js by 195; 1.7.12 store.js by 516 (colour palettes: the look's own sync time); the Budget section store.js by 814 (its lists and settings), backup.js by 141 (the restore counts them) and money.js by 213 (the Money overview's link to it).)
  // (+ 400 for B5d, the enforced device lock: lock.js asks a team's shell, window.logiHook('lock-set'), before a change of the lock the team's rule does not allow, says the rule, offers 'After 1 hour', and seals a team calendar feed's secret with the vault.)
  // Vdex 1.8.0 (Contacts) raised store.js by 3525 (crew teams and companies: lists, merges, clean-ups, sample clients), backup.js by 257 and money.js by 278 (the client's billing lines under the name, worked out in js/contacts.js, which money.js fetches as Vdex starts).
  // The quicker lists raised store.js by 1024 (who uses an item or a person, worked out once for a draw), backup.js by 76 and money.js by 74.
  // Vdex 1.8.2 raised lock.js by 5692 and store.js by 1237 (a long encrypted copy is squeezed; one an older Vdex put aside is taken in; starts and windows with no room for the plain copy).
  // (lock.js + 66 for Vdex's own icons, drawn by name in place of the device's emoji: a fix to Vdex itself, as in spec 50; then money.js + 387, clock.js + 207, calendar.js + 67, hours.js + 35, backup.js + 16, and notify.js 4 smaller, for the drawings inside them)
  // Favourites on all of a person's devices (the owner's choice, 30 December) raised store.js by 419 (the list merged, restored and stamped with the rest; a change that is a preference; the bar fetched when a list arrives) and backup.js by 37 (a restore counts them).
  const WAS = { 'js/store.js': 81258, 'js/lock.js': 64089, 'js/calendar.js': 44358, 'js/backup.js': 15931, 'js/money.js': 61609, 'js/hours.js': 18561, 'js/clock.js': 10887, 'js/notify.js': 7504 };
  const { BUDGET } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(ROOT, 'js/org/proto.js'), 'utf8'))); // (it imports nothing)
  const weigh = f => Buffer.byteLength(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'));
  const grown = Object.fromEntries(Object.keys(WAS).map(f => [f, weigh(f) - WAS[f]])), total = Object.values(grown).reduce((a, b) => a + b, 0);
  ok(`the store, the lock and the pinned modules grew by no more than their share of the start-up budget (${total} of ${BUDGET.growth.D1} bytes)`, total <= BUDGET.growth.D1, grown);
  const startup = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  ok('…each of them is a start-up module, the search is not, and no start-up module imports anything under js/org/', Object.keys(WAS).every(f => startup.includes(f)) && !startup.includes('js/search.js') && startup.length === BUDGET.startupModules - 1 && ['js/app.js', ...startup].every(f => !/^\s*import\s[^'"]*['"][^'"]*\/org\//m.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))), startup.length + ' preloaded');

  // --- the desktop app's switch (its way through to the server is tested with the app itself: tests/desktop.mjs) ---
  const org = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop/org.json'), 'utf8')), main = fs.readFileSync(path.join(ROOT, 'desktop/main.js'), 'utf8'), preload = fs.readFileSync(path.join(ROOT, 'desktop/preload.js'), 'utf8');
  ok('organisations are switched off in the desktop app\'s own file, which the app reads with a default of off and hands to the page as vdexDesktop.org', org.on === false && /JSON\.parse\(fs\.readFileSync\(path\.join\(__dirname, 'org\.json'\), 'utf8'\)\)\.on === true; \} catch \{ return false; \}/.test(main) && /additionalArguments: ORG_ON \? \['--vdex-org'\] : \[\]/.test(main) && /org: process\.argv\.includes\('--vdex-org'\)/.test(preload), org);
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (want('a')) await storeGroup(browser);
    if (want('b')) await lockGroup(browser);
    if (want('c')) await modulesGroup(browser);
    if (want('d')) await workerGroup(browser);
    if (want('e')) await toolsGroup();
  } finally { await browser.close(); }
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
