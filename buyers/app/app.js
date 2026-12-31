// Vdex Buyers: the window. Everything shown is put in with textContent or as new elements, never as HTML, because
// names and descriptions come from Stripe, Google and the buyers themselves. Every change is saved straight away.
/* global Book, Import, Admin, Codes, VDEX_KEYS, Saver */
(() => {
  'use strict';
  const api = window.buyers;
  const $ = id => document.getElementById(id);
  const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k.includes('-') && v !== undefined && v !== null) e.setAttribute(k, v); else if (v !== undefined && v !== null && v !== false) e[k] = v;
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  };
  // replaceChildren() writes a null or false as the text "null" / "false": parts that are left out go through here.
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter(c => c !== null && c !== undefined && c !== false));
  const say = (t, bad = false) => { $('status').textContent = t; $('status').className = bad ? 'bad' : ''; };
  const IDLE = 30 * 60e3;
  const KEYS = () => (state && state.keys) || VDEX_KEYS; // the keys built into Vdex (a test's own only when the main process is in a test)

  let state = null;   // from the main process
  let book = null, lock = null, stamp = 'none', key = null, admin = null, selected = '', stop = false;

  /* ------------------------------ screens ------------------------------ */
  const SCREENS = ['setup', 'unlock', 'book', 'make', 'report', 'export', 'about'];
  function show(id) {
    for (const s of SCREENS) $(s).hidden = s !== id;
    $('top').hidden = !book;
    if (id === 'book') draw();
  }
  document.querySelectorAll('button.close').forEach(b => b.addEventListener('click', () => show('book')));

  /* ------------------------------ saving ------------------------------ */
  // Every change: sealed with a new IV and written over the book at once (one write at a time, in order; saver.js). A
  // save that fails is shown in red until a save works, and the change stays in this window: it is saved with the next
  // change, or with "Try saving again".
  const notSaved = e => {
    const box = $('save-error');
    if (!e) { box.hidden = true; return; }
    $('save-error-why').textContent = `Your last change is NOT saved: ${e.message}. It is kept in this window. Check the folder (${state && state.folder}) is there and the disk has room, then press Try saving again.`;
    box.hidden = false;
  };
  async function writeNow({ force = false } = {}) {
    if (!book || !lock) return;
    book.saved = Date.now();
    let r;
    try { r = await api.writeBook(await Book.seal(lock, book), stamp, { force }); } catch (e) { throw new Error('the computer refused to write the file (' + String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') + ')'); }
    if (r && r.stamp) { stamp = r.stamp; say(`Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to ${state.folder}`); return; }
    if (r && r.error === 'changed') {
      // Changed on disk by something else (a restored backup, a sync program): read it again rather than overwrite it.
      const now = await api.readBook();
      if (!now) throw new Error('the book file is missing from its folder (was the folder moved or deleted, or is it a cloud folder that is offline?)');
      book = await Book.reopen(now.text, lock); stamp = now.stamp; draw();
      throw new Error('the book was changed outside Vdex Buyers, so it has been read again; please make your last change again');
    }
    throw new Error((r && r.error) === 'no-folder' ? 'no folder is chosen for the book' : 'the file could not be written (' + ((r && r.error) || 'unknown error') + ')');
  }
  const saver = Saver.create({ write: writeNow, report: notSaved });
  const save = opts => saver.save(opts);
  const flush = () => saver.flush();
  $('save-retry').onclick = async () => { save(); if (await flush()) say('Saved.'); };
  api.onFlush(flush);
  const changed = opts => { draw(); return save(opts); };
  // Before a big change (an import, Match with the shop, Check all, a deletion): what is waiting is saved now, so the
  // change's own save keeps a copy of the book from just before it.
  const before = async () => { if (!(await flush())) throw new Error('Your last change is not saved yet (see the red note). Fix that first.'); };

  /* ------------------------------ starting ------------------------------ */
  async function start() {
    state = await api.state();
    if (!state.folder || !state.bookExists) { $('s-folder-out').textContent = state.folder || ''; $('s-key-out').textContent = state.keyFile || ''; show('setup'); return; }
    $('u-where').textContent = 'Book: ' + state.folder; show('unlock'); $('u-pass').focus();
  }
  $('s-folder').onclick = async () => {
    const r = await api.chooseFolder(); if (r.canceled) return;
    if (r.error) return say(r.error, true);
    state = await api.state(); $('s-folder-out').textContent = r.folder;
    if (r.bookExists) { say('There is a book in that folder already: open it with its passphrase.'); $('u-where').textContent = 'Book: ' + r.folder; show('unlock'); }
  };
  $('s-key').onclick = async () => { const r = await api.chooseKeyFile(); if (r.canceled) return; if (r.error) return say(r.error, true); $('s-key-out').textContent = r.name; $('u-key').hidden = true; };
  $('s-create').onclick = async () => {
    try {
      state = await api.state();
      if (!state.folder) throw new Error('Choose a folder first (step 1).');
      const p = $('s-pass').value; if (p !== $('s-pass2').value) throw new Error('The two passphrases are not the same.');
      lock = await Book.newLock(p); book = Book.emptyBook(); stamp = 'none';
      await openKey(p, true);
      $('s-pass').value = $('s-pass2').value = '';
      await save();
      show('book'); idle();
    } catch (e) { say(e.message, true); }
  };
  $('u-open').onclick = async () => {
    try {
      const p = $('u-pass').value, f = await api.readBook();
      if (!f) throw new Error('There is no book in that folder any more.');
      say('Opening…');
      const r = await Book.unseal(f.text, p); book = r.data; lock = r.lock; stamp = f.stamp;
      $('u-pass').value = '';
      if (!(await openKey(p, false))) { $('u-key').hidden = false; $('u-keypass').focus(); say('Book opened. Now the key file.'); return; }
      show('book'); idle(); say(`Opened. ${book.records.length} records.`);
    } catch (e) { say(e.message, true); }
  };
  $('u-pass').addEventListener('keydown', e => { if (e.key === 'Enter') $('u-open').click(); });
  $('u-keyopen').onclick = async () => { if (await openKey($('u-keypass').value, true)) { $('u-keypass').value = ''; $('u-key').hidden = true; show('book'); idle(); } };
  $('u-keyskip').onclick = () => { $('u-key').hidden = true; show('book'); idle(); say('Opened without the key: making codes and asking the server are off.'); };
  $('u-folder').onclick = async () => { const r = await api.chooseFolder(); if (r.canceled) return; if (r.error) return say(r.error, true); start(); };
  // The key file, with the given passphrase. True when opened or when there is none (nothing to ask).
  async function openKey(pass, loud) {
    key = null; admin = null;
    const text = await api.readKeyFile(); if (!text) return true;
    try {
      const k = await Codes.openKeyFile(JSON.parse(text), pass);
      if (KEYS()[k.kid] !== k.publicKey) throw new Error('This key file is not one of the keys built into Vdex.');
      key = k; admin = Admin.create({ post: api.post, Codes, key });
      return true;
    } catch (e) { if (loud) say(e.message, true); return false; }
  }

  // After 30 minutes without a touch, the book and the key are dropped from memory and the window asks again.
  let idleTimer = null;
  function idle() { clearTimeout(idleTimer); idleTimer = setTimeout(lockNow, IDLE); }
  ['mousemove', 'keydown', 'mousedown', 'wheel'].forEach(t => window.addEventListener(t, () => { if (book) idle(); }, { passive: true }));
  async function lockNow() {
    if (!(await flush())) { idle(); say('Not locked: your last change is not saved, and locking would lose it. See the red note.', true); return; }
    notSaved(null); book = null; lock = null; key = null; admin = null; selected = ''; clearTimeout(idleTimer); $('detail').replaceChildren(); start(); say('Locked.'); }
  $('b-lock').onclick = lockNow;

  /* ------------------------------ the list ------------------------------ */
  const shown = () => Book.search(book, $('q').value, { hidden: $('f-hidden').checked }).filter(r => !$('f-source').value || r.source === $('f-source').value);
  function draw() {
    if (!book) return;
    const list = shown();
    $('rows').replaceChildren(...list.map(r => h('tr', { class: (r.id === selected ? 'sel ' : '') + (r.hidden ? 'hidden' : ''), onclick: () => { selected = r.id; draw(); } },
      h('td', {}, r.name || (r.source === 'play' ? 'Google Play buyer' : '')), h('td', {}, r.email || ''), h('td', {}, r.date || ''), h('td', {}, Book.SOURCES[r.source] || r.source || ''),
      h('td', {}, r.amount !== null && r.amount !== undefined ? `${Book.money(r.amount, r.currency)} ${String(r.currency || '').toUpperCase()}` : ''),
      h('td', {}, [Book.payState(r), Book.serverState(r)].filter(Boolean).join(' · ')), h('td', {}, Book.devicesText(r)))));
    $('empty').hidden = book.records.length > 0;
    $('count').textContent = `${list.length} of ${book.records.length}`;
    detail();
  }
  $('q').addEventListener('input', draw); $('f-source').onchange = draw; $('f-hidden').onchange = draw;

  /* ------------------------------ one record ------------------------------ */
  const rec = () => book && book.records.find(r => r.id === selected);
  const needKey = () => { if (admin) return true; say('Open your owner key file first (it is chosen when you set up the book; About shows where).', true); return false; };
  async function act(label, fn) {
    try { say(label + '…'); const msg = await fn(); if (msg) say(msg); } catch (e) { say(e.message === 'Failed to fetch' ? 'Could not reach vdex.crowmade.app.' : e.message, true); }
  }
  function detail() {
    const r = rec(), box = $('detail');
    if (!r) { box.replaceChildren(h('p', { class: 'muted' }, 'Choose someone in the list to see everything about them.')); return; }
    const row = (k, v) => (v === '' || v === null || v === undefined ? [] : [h('dt', {}, k), h('dd', {}, String(v))]);
    const dl = h('dl', {},
      row('Name', r.name), row('Email', r.email), row('Date', r.date), row('Source', Book.SOURCES[r.source] || r.source), row('What', r.label),
      row('Amount', r.amount !== null && r.amount !== undefined ? `${Book.money(r.amount, r.currency)} ${String(r.currency || '').toUpperCase()}` : ''),
      row('Refunded', r.refunded ? `${Book.money(r.refunded, r.currency)}${r.refundedOn ? ' on ' + r.refundedOn : ''}` : ''),
      row('Dispute', r.dispute ? [r.dispute.status, r.dispute.reason, r.dispute.on].filter(Boolean).join(', ') : ''),
      row('Payment', Book.payState(r)), row('Licence', Book.serverState(r)), row('Devices', Book.devicesText(r)),
      row('Ref', r.ref), row('Ends', r.expires), row('Devices allowed', r.seats), row('Country', r.country), row('Description', r.description),
      row('Subscription', r.kind === 'subscription' ? [r.subStatus, r.quantity ? r.quantity + ' ×' : '', r.interval, r.periodEnd ? 'until ' + r.periodEnd : ''].filter(Boolean).join(' ') : ''),
      ...Object.entries(r.ids || {}).filter(([, v]) => v).map(([k, v]) => row({ charge: 'Stripe charge', pi: 'Stripe payment', cs: 'Stripe checkout', sub: 'Stripe subscription', customer: 'Stripe customer', invoice: 'Stripe invoice', price: 'Stripe price', product: 'Stripe product', play: 'Play order', sku: 'Play product' }[k] || k, v)));
    if (r.server && r.server.devices && r.server.devices.length) dl.append(h('dt', {}, 'On'), h('dd', {}, r.server.devices.map(d => (d.os ? `${d.os} (added ${d.added}, last used ${d.seen})` : 'a place held after a deletion')).join('; ')));
    const B = (text, fn, cls = '') => h('button', { type: 'button', class: cls, onclick: fn }, text);
    const actions = h('div', { class: 'actions' });
    if (r.ref) actions.append(
      B('Look up', () => act('Asking the licence server', async () => { if (!needKey()) return; const a = await admin.look(r.ref); if (!a.ok) throw new Error(a.message); Book.setServer(r, a); Book.log(book, r.id, 'Looked up: ' + Book.serverState(r)); await changed(); return `${r.ref}: ${Book.serverState(r)}, ${Book.devicesText(r)} devices.`; })),
      B('Clear its devices', () => act('Clearing', async () => { if (!needKey() || !confirm(`Clear every device from ${r.name || r.email || r.ref}'s licence? They activate again on the devices they use.`)) return; const a = await admin.clear(r.ref); if (!a.ok) throw new Error(a.message); Book.setServer(r, a); Book.log(book, r.id, 'Devices cleared by you'); await changed(); return 'Devices cleared.'; })),
      r.server && r.server.cancelled
        ? B('Restore', () => act('Restoring', async () => { if (!needKey()) return; const a = await admin.restore(r.ref); if (!a.ok) throw new Error(a.message); Book.setServer(r, a); Book.log(book, r.id, 'Restored by you'); await changed(); return 'Restored: the licence works again.'; }))
        : B('Cancel', () => act('Cancelling', async () => { if (!needKey() || !confirm(`Cancel ${r.name || r.email || r.ref}'s licence? Vdex becomes read-only on their devices within about a week.`)) return; const a = await admin.cancel(r.ref); if (!a.ok) throw new Error(a.message); Book.setServer(r, a); Book.log(book, r.id, 'Cancelled by you'); await changed(); return 'Cancelled.'; }), 'danger'));
    if (r.code && r.email) actions.append(B('Link for website sign-in', () => act('Linking', async () => { if (!needKey()) return; const a = await admin.link(r.ref, r.code); if (!a.ok) throw new Error(a.message); Book.log(book, r.id, 'Linked for website sign-in'); await changed(); return `${r.email} can now sign in on the website and in the Android app.`; })));
    if (r.email && (r.code || r.ids.cs)) actions.append(B('Email the code', () => act('Emailing', () => emailCode(r))));
    if (!r.code && r.ids.cs) actions.append(B('Show the code', () => act('Fetching the code from the shop', async () => { if (!needKey()) return; const a = await admin.order(r.ids.cs); if (!a.ok) throw new Error(a.message); r.code = a.code; if (!r.ref) r.ref = a.order.ref; Book.log(book, r.id, 'Code fetched from the shop'); await changed(); return 'Code fetched and kept in the book.'; })));
    if (r.code) actions.append(B('Copy the code', () => act('Copying', async () => { await navigator.clipboard.writeText(r.code); return 'Code copied.'; })));
    actions.append(B(r.hidden ? 'Show this row again' : 'Hide this row (not a Vdex sale)', () => { r.hidden = !r.hidden; Book.log(book, r.id, r.hidden ? 'Hidden by you' : 'Shown again'); changed(); }));
    // The owner's own corrections, kept through imports.
    const edits = h('details', {}, h('summary', {}, 'Correct the name or email'),
      ...['name', 'email'].map(f => { const i = h('input', { value: r[f] || '', maxLength: 254, 'aria-label': f }); return h('label', {}, f === 'name' ? 'Name' : 'Email', i, B('Save', () => { Book.edit(book, r.id, f, i.value.trim()); changed(); say('Saved. Imports will leave it as you wrote it.'); })); }));
    const note = h('textarea', { rows: 3, value: r.note || '', placeholder: 'Your note (only you see it)', 'aria-label': 'Note' });
    note.addEventListener('input', () => { r.note = note.value; save(); });
    let label = null;
    const pid = r.ids.price || r.ids.product;
    if (r.source === 'team' && pid) { const i = h('input', { value: book.labels[pid] || '', placeholder: 'e.g. Team licence, Extra seats, Storage add-on' }); label = h('label', {}, `Name this price (${pid})`, i, B('Save', () => { book.labels[pid] = i.value.trim(); for (const x of book.records) if ((x.ids.price || x.ids.product) === pid && !(x.edited || []).includes('label')) x.label = i.value.trim() || x.label; changed(); })); }
    const forget = h('details', {}, h('summary', {}, 'Delete this person\'s records (a privacy request)'),
      h('p', {}, 'This deletes every record with their email address in this book and in its backup copies, and what the licence server holds for the address (their sign-ins and device list). Their order stays in Stripe, as the law requires. The server part needs your deletion secret; without it, or if the server cannot be reached, the book part is still done and you are told what is left.'),
      (() => { const s = h('input', { type: 'password', placeholder: 'Your deletion secret (FORGET_SECRET)', autocomplete: 'off', 'aria-label': 'Deletion secret' });
        return h('div', {}, s, B('Delete', () => act('Deleting', async () => {
          if (!r.email) throw new Error('This record has no email address.');
          const email = r.email, who = r.name || r.email, secret = s.value.trim(); s.value = '';
          if (!confirm(`Delete everything about ${who} (${email}), in this book, its backups and on the licence server?`)) return;
          // The server part first; whatever it answers, the book part is done.
          const a = secret ? await Admin.create({ post: api.post, Codes, key: null }).forget(email, secret) : { ok: false, message: 'no deletion secret was typed' };
          await before();
          const n = await Book.forget(book, email); selected = '';
          if (!(await changed())) throw new Error('The book could not be saved, so nothing was deleted from its backups yet. See the red note, then delete again.');
          const copies = await cleanBackups();
          const server = a.ok ? `the server had ${a.licences || 0} licence${a.licences === 1 ? '' : 's'} linked to the address` : `the licence server part was NOT done (${a.message}): do it later on the generator page, "Delete this address's records"`;
          say(`Deleted: ${n} record${n === 1 ? '' : 's'} removed from the book and from ${copies} backup cop${copies === 1 ? 'y' : 'ies'}; ${server}. Their order stays in Stripe. Delete any CSV exports you made before today.`, !a.ok);
          return '';
        }), 'danger')); })());
    // Left-out parts (no code; no price to name, which was the stray "null" under the note) go through fill().
    fill(box, h('h2', {}, r.name || r.email || r.description || 'Record'), dl,
      r.code ? h('textarea', { class: 'code', rows: 4, readOnly: true, value: r.code, 'aria-label': 'Licence code' }) : null,
      actions, label, note, edits, forget,
      h('h2', {}, 'History'), h('ul', { class: 'history' }, ...[...(r.history || [])].reverse().map(x => h('li', {}, `${new Date(x.at).toLocaleString()}: ${x.what}`)),
        ...[...(r.mails || [])].reverse().map(m => h('li', {}, `${new Date(m.at).toLocaleString()}: emailed (${m.kind}, ${m.how === 'server' ? 'from the licence address' : 'your email program'})`))));
  }

  // After a deletion at a person's request: each backup copy is opened with the book's lock, the person taken out and the
  // copy sealed again in place. A copy that cannot be opened with this lock (an older book's) is removed: it cannot be
  // cleaned. How many copies held the person.
  async function cleanBackups() {
    let n = 0;
    for (const b of await api.backups()) {
      let copy = null;
      try { copy = await Book.reopen(await api.readBackup(b.name), lock); } catch { copy = null; }
      if (!copy) { await api.deleteBackup(b.name); n++; continue; }
      if (await Book.applyForgotten(copy, book)) { await api.replaceBackup(b.name, await Book.seal(lock, copy)); n++; }
    }
    return n;
  }

  // Emails a code: from the licence address through the server, or, while the server cannot send, from the owner's own
  // email program with the same words filled in.
  async function emailCode(r) {
    if (!needKey()) return '';
    const kind = r.code ? (r.source === 'gift' ? 'gift' : 'licence') : 'purchase';
    const a = await admin.mail(kind, kind === 'purchase' ? r.ids.cs : r.code);
    if (a.ok) { r.mails.push({ at: Date.now(), kind, ok: true, how: 'server' }); await changed(); return `Emailed to ${a.to} from licences@vdex.crowmade.app.`; }
    if (a.error === 'no-mail' && r.code) {
      const first = String(r.name || '').split(/\s+/)[0];
      const body = `Hi${first ? ' ' + first : ''},\n\nHere is your Vdex licence${kind === 'gift' ? ', a gift from Vdex' : ''}. It works on up to ${r.seats || 3} of your own devices${r.expires ? ', until ' + r.expires : ''}.\n\n${r.code}\n\nIn the desktop app: download Vdex from https://vdex.crowmade.app/download.html, open it, go to Settings → General → About & Licence → Enter licence code, paste the whole code and press Activate.\n\nThanks!`;
      if (await api.mailto(r.email, kind === 'gift' ? 'A Vdex licence for you' : 'Your Vdex licence code', body)) { r.mails.push({ at: Date.now(), kind, ok: true, how: 'mailto' }); await changed(); }
      return a.message + ' Opening it in your email program instead.';
    }
    throw new Error(a.message);
  }

  /* ------------------------------ making ------------------------------ */
  $('b-make').onclick = () => { $('m-out').textContent = ''; show('make'); $('m-name').focus(); };
  async function make(andEmail) {
    const out = $('m-out'), steps = [];
    const put = t => { steps.push(t); out.textContent = steps.join('\n'); };
    try {
      if (!key || !Codes.OWNER_KIDS.includes(key.kid)) throw new Error('Open your owner key file first (key 1, or the spare 9).');
      const email = $('m-email').value.trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That email address does not look right.');
      if (andEmail && !email) throw new Error('An email address is needed to email the code. Use Make only for a code without one.');
      const gift = document.querySelector('input[name=m-kind]:checked').value === 'gift';
      const f = { name: $('m-name').value, email, comp: true, expires: $('m-expires').value, seats: Math.min(10, Math.max(1, Number($('m-seats').value) || 3)), issued: Codes.today() };
      const code = await Codes.signCode(key.privateKey, key.kid, f);
      const lic = (await Codes.verifyCode(code, { keys: KEYS() })).licence; // checked against the keys Vdex has built in, before it is handed out
      const r = Book.addRecord(book, { kind: 'code', source: gift ? 'gift' : 'free', label: gift ? 'Gift licence' : 'Free licence', name: lic.name, email: lic.email, date: f.issued, expires: lic.expires, seats: lic.seats, comp: true, code, ref: lic.ref, note: $('m-note').value.trim() }, 'Made here');
      selected = r.id; await changed(); put('Made ✓ (' + lic.ref + ')');
      if (email) { const a = await admin.link(lic.ref, code); put(a.ok ? 'Linked for website sign-in ✓' : 'Not linked: ' + a.message); if (a.ok) Book.log(book, r.id, 'Linked for website sign-in'); }
      if (andEmail) { try { put('Emailed ✓ ' + (await emailCode(r))); } catch (e) { put('Not emailed: ' + e.message); } }
      await changed();
      for (const id of ['m-name', 'm-email', 'm-expires', 'm-note']) $(id).value = '';
      // Back to the whole list, with the new licence chosen and shown; what was done goes in the status bar.
      $('q').value = ''; $('f-source').value = ''; selected = r.id;
      show('book');
      const row = document.querySelector('#rows tr.sel'); if (row) row.scrollIntoView({ block: 'nearest' });
      say(`Licence made for ${lic.name || lic.email || lic.ref}: ${steps.join(' · ')}`);
      out.textContent = '';
    } catch (e) { put(e.message); say(e.message, true); }
  }
  $('m-go').onclick = () => make(true);
  $('m-only').onclick = () => make(false);

  /* ------------------------------ importing ------------------------------ */
  $('b-import').onclick = async () => {
    try {
      const f = await api.openImport(); if (f.canceled) return;
      if (f.error) throw new Error(f.error);
      const p = await Import.parse(f.text, { labels: book.labels, links: book.settings.links || [], verify: c => Codes.verifyCode(c, { keys: KEYS() }) });
      await before();
      const m = await Book.merge(book, p.rows, { file: f.name, kind: p.kind });
      book.imports[book.imports.length - 1].unread = p.report.unread;
      await changed({ force: true }); // with a copy of the book from just before the import
      const skipped = [...p.report.skipped, ...m.skipped];
      $('r-title').textContent = `${p.name}: ${f.name}`;
      fill($('r-lines'),
        h('li', {}, `${p.report.read} read: ${m.added} new, ${m.updated} changed, ${m.same} already in the book, ${skipped.length} skipped.`),
        p.report.note ? h('li', {}, p.report.note) : null,
        ...skipped.slice(0, 50).map(s => h('li', { class: 'muted' }, `Line ${s.line || '?'} skipped: ${s.why}`)),
        ...p.report.warnings.map(s => h('li', { class: 'bad' }, `Line ${s.line}: ${s.why}`)),
        p.report.missing.length ? h('li', {}, 'Missing: ' + p.report.missing.join(', ')) : null,
        p.report.unread.length ? h('li', { class: 'muted' }, 'Not read: ' + p.report.unread.join(', ')) : null);
      $('r-match').hidden = p.kind !== 'stripe-payments';
      show('report'); say(`Imported ${f.name}.`);
    } catch (e) { say(e.message, true); }
  };
  async function matchShop() {
    if (!needKey()) return;
    say('Asking the shop for its orders…');
    const a = await admin.orders(n => say(`Asking the shop for its orders… ${n} so far`));
    if (!a.ok) { say(a.message, true); return; }
    try { await before(); } catch (e) { say(e.message, true); return; }
    const m = await Book.matchOrders(book, a.orders);
    await changed({ force: true }); show('book');
    say(`The shop has ${a.orders.length} orders: ${m.matched} matched to the book, ${m.added} added${m.skipped ? `, ${m.skipped} left out (deleted at the person's request)` : ''}.`);
  }
  $('b-match').onclick = matchShop; $('r-match').onclick = matchShop;
  // Looks every licence up, two at a time, a few a second (reads only). Can be stopped.
  $('b-check').onclick = async () => {
    if ($('b-check').dataset.running) { stop = true; return; }
    if (!needKey()) return;
    try { await before(); } catch (e) { say(e.message, true); return; }
    const todo = book.records.filter(r => r.ref && !r.hidden); let done = 0, failed = 0; stop = false;
    $('b-check').dataset.running = '1'; $('b-check').textContent = 'Stop checking';
    try {
      for (let i = 0; i < todo.length && !stop; i += 2) {
        await Promise.all(todo.slice(i, i + 2).map(async r => { const a = await admin.look(r.ref); if (a.ok) Book.setServer(r, a); else failed++; done++; }));
        say(`Checked ${done} of ${todo.length}…`); await new Promise(res => setTimeout(res, 400));
      }
    } finally { delete $('b-check').dataset.running; $('b-check').textContent = 'Check all with the server'; }
    await changed({ force: true }); say(`Checked ${done} of ${todo.length} licences with the server${failed ? `; ${failed} could not be checked` : ''}${stop ? ' (stopped)' : ''}.`, failed > 0);
  };

  /* ------------------------------ exporting ------------------------------ */
  $('b-export').onclick = () => { $('e-out').textContent = ''; show('export'); };
  $('e-csv').onclick = async () => { const r = await api.saveExport(`vdex-buyers-${Book.today()}.csv`, Book.exportCsv(book)); if (r.error) { $('e-out').textContent = r.error; say(r.error, true); return; } if (r.saved) { $('e-out').textContent = `Saved ${r.saved}. It is not encrypted: keep it private and delete it when done.`; say('Exported.'); } };
  $('e-ledger').onclick = async () => { const r = await api.saveExport('ledger.csv', Book.exportLedger(book)); if (r.error) { $('e-out').textContent = r.error; say(r.error, true); return; } if (r.saved) { $('e-out').textContent = `Saved ${r.saved}. It is not encrypted: keep it with your key file.`; say('Exported.'); } };

  /* ------------------------------ about ------------------------------ */
  $('b-about').onclick = async () => {
    state = await api.state();
    $('a-path').textContent = state.folder + (state.platform === 'win32' ? '\\' : '/') + 'vdex-buyers.book';
    $('a-version').textContent = `Vdex Buyers ${state.version}. Key file: ${state.keyFile || 'none'}${key ? ` (key ${key.kid} open)` : ''}.`;
    const list = await api.backups();
    $('a-backups').replaceChildren(...(list.length ? list.map(b => h('li', {}, `${new Date(b.at).toLocaleString()} `, h('button', { type: 'button', onclick: async () => {
      if (!confirm(`Put the backup of ${new Date(b.at).toLocaleString()} in place of your book? A copy of the book as it is now is kept first.`)) return;
      await flush(); const r = await api.restoreBackup(b.name, stamp); if (r.error) return say('Could not restore: ' + r.error, true);
      // People deleted at their request since that copy was made stay deleted.
      const now = await api.readBook(), forgotten = book;
      book = await Book.reopen(now.text, lock); stamp = now.stamp;
      const gone = await Book.applyForgotten(book, forgotten); await changed();
      show('book'); say(`Backup restored. The book as it was is kept in backups.${gone ? ` ${gone} record${gone === 1 ? '' : 's'} of people deleted at their request since then left out again.` : ''}`);
    } }, 'Restore'))) : [h('li', { class: 'muted' }, 'None yet: the first is made at the first change after an hour, or before an import.')]));
    show('about');
  };
  $('a-show').onclick = () => api.showFolder();

  start().catch(e => say(e.message, true));
})();
