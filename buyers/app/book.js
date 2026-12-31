// Vdex Buyers: the buyer book. Its data (one record per purchase, licence or subscription), merging imports without
// duplicates, deletions that stay deleted, search, the spreadsheet export, and the file's encryption.
//
// The file is encrypted with the owner's passphrase (the same one as the licence key file, and the same method:
// PBKDF2-SHA-256, 600 000 rounds, then AES-GCM with a new IV at every save), because it holds buyers' names, email
// addresses and whole licence codes, and a copied or synced file must show nothing.
//
// Works as a <script> in the app's window (window.Book) and through require() in the Node specs. Web Crypto only.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Book = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const subtle = () => globalThis.crypto.subtle;
  const rnd = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const b64u = {
    enc: bytes => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    dec: text => Uint8Array.from(atob(String(text).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)),
  };
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const sha256 = async text => new Uint8Array(await subtle().digest('SHA-256', enc.encode(text)));
  const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
  const newId = () => b64u.enc(rnd(12));

  /* ------------------------------ the file ------------------------------ */
  const TYPE = 'vdex-buyers-book', VERSION = 1, ROUNDS = 600000;
  const aadOf = salt => enc.encode(`vdex-buyers-book|${VERSION}|${salt}`);
  async function deriveKey(passphrase, salt, iterations) {
    if (String(passphrase).length < 12) throw new Error('Use a passphrase of at least 12 characters');
    const base = await subtle().importKey('raw', enc.encode(String(passphrase).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64u.dec(salt), iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // A lock is what the open book keeps in memory: the derived key (which cannot be read back out) and its salt. The
  // passphrase itself is not kept.
  async function newLock(passphrase) { const salt = b64u.enc(rnd(16)); return { key: await deriveKey(passphrase, salt, ROUNDS), salt, iterations: ROUNDS }; }
  async function seal(lock, data) {
    const iv = rnd(12);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aadOf(lock.salt) }, lock.key, enc.encode(JSON.stringify(data)));
    return JSON.stringify({ type: TYPE, version: VERSION, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: lock.iterations, salt: lock.salt }, cipher: { name: 'AES-GCM', iv: b64u.enc(iv) }, data: b64u.enc(ct) });
  }
  async function unseal(text, passphrase) {
    let f; try { f = JSON.parse(text); } catch { f = null; }
    if (!f || f.type !== TYPE || f.version !== VERSION || !f.kdf || !f.cipher) throw new Error('This is not a Vdex Buyers book');
    const it = f.kdf.iterations;
    if (!Number.isInteger(it) || it < 100000 || it > 10000000) throw new Error('This book\'s lock is not one Vdex Buyers makes');
    const lock = { key: await deriveKey(passphrase, f.kdf.salt, it), salt: f.kdf.salt, iterations: it };
    let plain;
    try { plain = await subtle().decrypt({ name: 'AES-GCM', iv: b64u.dec(f.cipher.iv), additionalData: aadOf(f.kdf.salt) }, lock.key, b64u.dec(f.data)); }
    catch { throw new Error('Wrong passphrase, or the book is damaged'); }
    return { lock, data: upgrade(JSON.parse(dec.decode(plain))) };
  }

  // The book read again with the lock already open (after it changed on disk), if it is still under the same salt.
  async function reopen(text, lock) {
    const f = JSON.parse(text);
    if (!f || f.type !== TYPE || !f.kdf || f.kdf.salt !== lock.salt) throw new Error('The book on disk has another lock: close Vdex Buyers and open it again');
    try { return upgrade(JSON.parse(dec.decode(await subtle().decrypt({ name: 'AES-GCM', iv: b64u.dec(f.cipher.iv), additionalData: aadOf(f.kdf.salt) }, lock.key, b64u.dec(f.data))))); }
    catch { throw new Error('Wrong passphrase, or the book is damaged'); }
  }

  /* ------------------------------ the data ------------------------------ */
  function emptyBook() { return { v: 1, created: today(), saved: 0, salt: b64u.enc(rnd(16)), records: [], imports: [], forgotten: [], labels: {}, settings: {} }; }
  function upgrade(b) {
    const e = emptyBook();
    for (const k of Object.keys(e)) if (b[k] === undefined) b[k] = e[k];
    return b;
  }
  // Money is kept in the currency's smallest unit (cents), as Stripe does.
  const ZERO = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
  const THREE = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);
  const decimals = cur => (ZERO.has(String(cur).toLowerCase()) ? 0 : THREE.has(String(cur).toLowerCase()) ? 3 : 2);
  function money(minor, cur) {
    if (minor === null || minor === undefined || !Number.isFinite(minor)) return '';
    const d = decimals(cur), neg = minor < 0, a = Math.abs(minor), s = d ? `${Math.floor(a / 10 ** d)}.${String(a % 10 ** d).padStart(d, '0')}` : String(a);
    return (neg ? '-' : '') + s;
  }
  const SOURCES = { stripe: 'Paid (Stripe)', free: 'Free', gift: 'Gift', play: 'Google Play', team: 'Team (Stripe)', manual: 'Paid (by hand)', other: 'Other Stripe sale' };
  // What a row of an import is matched on, by its kind: a payment by its charge, payment or checkout session; a
  // subscription by its id (never by a payment of it); a Play order by its number; a code by its ref.
  const MATCH = { payment: ['charge', 'pi', 'cs'], order: ['cs', 'pi'], subscription: ['sub'], play: ['play'], code: [] };
  function findMatch(book, row) {
    const ids = row.ids || {};
    for (const k of MATCH[row.kind] || []) {
      if (!ids[k]) continue;
      const m = book.records.find(r => r.ids && r.ids[k] === ids[k] && (k !== 'sub' || r.kind === 'subscription'));
      if (m) return m;
    }
    if (row.ref) return book.records.find(r => r.ref === row.ref) || null;
    return null;
  }
  const FIXED = new Set(['id', 'ids', 'kind', 'mails', 'history', 'edited', 'note', 'hidden', 'server']);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const empty = v => v === null || v === undefined || v === '';
  // Every id and ref a record has, for deletions that stay deleted.
  const idsOf = r => [...Object.values(r.ids || {}), r.ref].filter(x => typeof x === 'string' && x);
  async function emailHash(book, email, salt = book.salt) { return hex(await sha256(salt + '|' + String(email).trim().toLowerCase())); }
  // A note carried over from another book (a restored backup) keeps the salt its address was scrambled with.
  async function isForgotten(book, row) {
    if (!book.forgotten.length) return false;
    const ids = new Set(book.forgotten.flatMap(f => f.ids || []));
    if (idsOf(row).some(x => ids.has(x))) return true;
    if (!row.email) return false;
    for (const salt of new Set(book.forgotten.map(f => f.salt || book.salt))) {
      const h = await emailHash(book, row.email, salt);
      if (book.forgotten.some(f => (f.salt || book.salt) === salt && f.h === h)) return true;
    }
    return false;
  }
  // The deletions of one book applied to another: a backup being restored, or a backup being cleaned after a deletion.
  // Its notes are added (so imports do not bring the person back) and its records of the person removed. How many went.
  async function applyForgotten(target, from) {
    if (!target.forgotten) target.forgotten = [];
    const have = new Set(target.forgotten.map(f => `${f.at}|${f.h}`));
    for (const f of from.forgotten || []) if (!have.has(`${f.at}|${f.h}`)) target.forgotten.push({ ...f, ...(f.salt || target.salt === from.salt ? {} : { salt: from.salt }) });
    const keep = [];
    for (const r of target.records) if (!(await isForgotten(target, r))) keep.push(r);
    const gone = target.records.length - keep.length;
    target.records = keep;
    return gone;
  }
  // Adds or updates records from an import. Fields the owner changed by hand are never overwritten, nothing is
  // emptied, and a person deleted at their request is not brought back.
  async function merge(book, rows, { file = '', kind = '', now = Date.now() } = {}) {
    const report = { kind, read: rows.length, added: 0, updated: 0, same: 0, skipped: [], changes: [] };
    for (const row of rows) {
      if (await isForgotten(book, row)) { report.skipped.push({ line: row.line, why: 'deleted at the person\'s request' }); continue; }
      const m = findMatch(book, row);
      if (!m) {
        const r = { id: newId(), kind: row.kind, ids: {}, mails: [], history: [], edited: [], note: '', server: null };
        for (const [k, v] of Object.entries(row)) if (k === 'ids') Object.assign(r.ids, ...Object.entries(v || {}).filter(([, x]) => !empty(x)).map(([a, x]) => ({ [a]: x }))); else if (!FIXED.has(k) && k !== 'line' && !empty(v)) r[k] = v;
        if (typeof row.note === 'string' && row.note) r.note = row.note; // the ledger's own note, on a new record only
        r.history.push({ at: now, what: `Added from ${file || kind || 'an import'}` });
        book.records.push(r); report.added++; continue;
      }
      const changed = [];
      for (const [k, v] of Object.entries(row)) {
        if (k === 'ids') { for (const [a, x] of Object.entries(v || {})) if (!empty(x) && m.ids[a] !== x && !m.ids[a]) { m.ids[a] = x; changed.push('ids.' + a); } continue; }
        if (FIXED.has(k) || k === 'line' || empty(v) || (m.edited || []).includes(k) || same(m[k], v)) continue;
        // What kind of record it is: a ledger row (which knows only free or paid) never changes it, and an import that
        // cannot tell (Other Stripe sale) never undoes what is known.
        if ((k === 'source' || k === 'label') && (row.kind === 'code' || row.source === 'other')) continue;
        m[k] = v; changed.push(k);
      }
      if (changed.length) {
        report.updated++; report.changes.push({ id: m.id, fields: changed });
        const words = changed.includes('refunded') ? 'refund noted' : changed.includes('dispute') ? 'dispute noted' : 'updated: ' + changed.join(', ');
        m.history.push({ at: now, what: `${words} (${file || kind || 'import'})` });
      } else report.same++;
    }
    book.imports.push({ at: now, file, kind, added: report.added, updated: report.updated, skipped: report.skipped.length });
    return report;
  }
  // The owner changing a field by hand: imports leave it alone from then on.
  function edit(book, id, field, value, now = Date.now()) {
    const r = book.records.find(x => x.id === id); if (!r) return null;
    if (field === 'note') { r.note = String(value); return r; }
    if (FIXED.has(field)) throw new Error('That field cannot be changed by hand');
    r[field] = value; if (!r.edited.includes(field)) r.edited.push(field);
    r.history.push({ at: now, what: `${field} changed by you` });
    return r;
  }
  // A record made in the app (a new code) or from the shop's list.
  function addRecord(book, fields, what, now = Date.now()) {
    const r = { id: newId(), kind: 'code', ids: {}, mails: [], history: [{ at: now, what }], edited: [], note: '', server: null, ...fields };
    book.records.push(r); return r;
  }
  function log(book, id, what, now = Date.now()) { const r = book.records.find(x => x.id === id); if (r) r.history.push({ at: now, what }); return r; }
  // Deleting a person at their request: every record with their email goes, and a note is kept holding only a
  // scrambled form of the address and the order numbers, so the next import does not bring them back.
  async function forget(book, email, now = Date.now()) {
    const e = String(email).trim().toLowerCase();
    const gone = book.records.filter(r => String(r.email || '').toLowerCase() === e);
    book.records = book.records.filter(r => !gone.includes(r));
    book.forgotten.push({ at: now, h: await emailHash(book, e), ids: [...new Set(gone.flatMap(idsOf))] });
    return gone.length;
  }

  // What the licence server said about a code (its `look`): kept on the record, with when.
  function setServer(r, b, now = Date.now()) {
    r.server = { at: now, cancelled: b.cancelled || null, devices: (b.computers || []).map(c => ({ os: c.os || '', added: c.added || '', seen: c.seen || '' })), swaps: b.swaps || 0 };
    return r;
  }
  // The shop's orders (the licence server's `orders`) matched to the book: by Checkout Session, then payment, then the
  // same email, amount and day (a day either side) on a Stripe payment that has no session yet. An order matched gets
  // its session and ref; one not in the book is added, so a payment missing from an export is not missing here.
  async function matchOrders(book, orders, now = Date.now()) {
    const out = { matched: 0, added: 0, skipped: 0 };
    // The shop's payment links, for telling Vdex's sales from others in the next import.
    const links = [...new Set([...(book.settings.links || []), ...orders.map(o => o.link).filter(l => typeof l === 'string' && /^plink_[A-Za-z0-9]+$/.test(l))])];
    if (links.length) book.settings.links = links;
    const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400e3;
    for (const o of orders) {
      const row = { kind: 'order', source: 'stripe', label: 'Desktop licence', name: o.name, email: o.email, date: o.created, amount: o.amount, currency: o.currency, ref: o.ref, ids: { cs: o.session, pi: o.pi } };
      if (await isForgotten(book, row)) { out.skipped++; continue; }
      const r = findMatch(book, row) || book.records.find(x => x.kind === 'payment' && x.source === 'stripe' && !x.ids.cs && x.email && x.email === o.email && x.amount === o.amount && x.date && o.created && days(x.date, o.created) <= 1);
      if (!r) { await merge(book, [row], { file: 'the shop', kind: 'orders', now }); book.imports.pop(); const n = book.records[book.records.length - 1]; n.server = { at: now, cancelled: o.cancelled || null }; out.added++; continue; }
      let changed = false;
      for (const k of ['cs', 'pi']) if (row.ids[k] && !r.ids[k]) { r.ids[k] = row.ids[k]; changed = true; }
      if (!r.ref && o.ref) { r.ref = o.ref; changed = true; }
      if (r.source !== 'stripe') { r.source = 'stripe'; r.label = 'Desktop licence'; changed = true; } // it is one of the shop's orders
      for (const k of ['name', 'email']) if (!r[k] && o[k] && !(r.edited || []).includes(k)) { r[k] = o[k]; changed = true; }
      r.server = { ...(r.server || {}), at: now, cancelled: o.cancelled || null };
      if (changed) r.history.push({ at: now, what: 'Matched with the shop\'s order' });
      out.matched++;
    }
    return out;
  }

  /* ------------------------------ looking ------------------------------ */
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function search(book, q, { hidden = false } = {}) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return book.records.filter(r => {
      if (r.hidden && !hidden) return false;
      if (!words.length) return true;
      const code = String(r.code || '').replace(/[-\s]/g, '').toLowerCase();
      const hay = fold([r.name, r.email, r.ref, r.label, r.description, r.note, r.country, r.code, ...Object.values(r.ids || {})].join(' '));
      return words.every(w => hay.includes(w) || (w.replace(/-/g, '').length >= 4 && code.includes(w.replace(/-/g, ''))));
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  function payState(r) {
    if (r.dispute && r.dispute.status && !/won|warning_closed/.test(r.dispute.status)) return 'Disputed';
    if (r.refunded && r.amount && r.refunded >= r.amount) return 'Refunded';
    if (r.refunded) return 'Partly refunded';
    if (r.kind === 'subscription') return r.subStatus ? r.subStatus[0].toUpperCase() + r.subStatus.slice(1).replace(/_/g, ' ') : 'Subscription';
    return SOURCES[r.source] || 'Paid';
  }
  function serverState(r) {
    if (!r.ref) return '';
    if (!r.server) return 'Not checked';
    const c = r.server.cancelled;
    if (c) return `Cancelled (${{ refund: 'refund', dispute: 'dispute', owner: 'by you' }[c.why] || c.why || 'cancelled'})`;
    return 'Active';
  }
  const devicesText = r => (r.server && Array.isArray(r.server.devices) ? `${r.server.devices.filter(d => d.os).length} of ${r.seats || 3}` : '');

  /* ------------------------------ exporting ------------------------------ */
  // As the generator does: a cell starting with = + - @ (or a tab or return) would run as a formula in a spreadsheet,
  // so it is kept as text with a leading apostrophe.
  const safeCell = v => (/^[=+\-@\t\r]/.test(String(v)) ? "'" + v : String(v));
  const csvCell = v => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const COLUMNS = [
    ['Date', r => r.date], ['Source', r => SOURCES[r.source] || r.source], ['What', r => r.label], ['Name', r => r.name], ['Email', r => r.email],
    ['Amount', r => money(r.amount, r.currency)], ['Currency', r => String(r.currency || '').toUpperCase()], ['Refunded', r => money(r.refunded, r.currency)],
    ['Refunded on', r => r.refundedOn], ['Dispute', r => (r.dispute ? [r.dispute.status, r.dispute.reason].filter(Boolean).join(' ') : '')],
    ['Payment status', payState], ['Licence status', serverState], ['Devices', devicesText], ['Ref', r => r.ref], ['Code', r => r.code],
    ['Ends', r => r.expires], ['Devices allowed', r => r.seats], ['Country', r => r.country],
    ['Stripe charge', r => r.ids.charge], ['Stripe payment', r => r.ids.pi], ['Stripe checkout', r => r.ids.cs], ['Stripe subscription', r => r.ids.sub],
    ['Stripe customer', r => r.ids.customer], ['Stripe invoice', r => r.ids.invoice], ['Play order', r => r.ids.play], ['Note', r => r.note],
  ];
  const line = cells => cells.map(v => csvCell(safeCell(empty(v) ? '' : v))).join(',');
  function exportCsv(book) {
    return '\uFEFF' + [line(COLUMNS.map(c => c[0])), ...search(book, '', { hidden: true }).map(r => line(COLUMNS.map(c => c[1](r))))].join('\r\n') + '\r\n';
  }
  // The generator page's ledger.csv, for the old page (codes only).
  const HEAD = ['issued', 'ref', 'type', 'name', 'email', 'expires', 'seats', 'note', 'code'];
  function exportLedger(book) {
    const rows = book.records.filter(r => r.code && r.ref);
    return [HEAD.join(','), ...rows.map(r => {
      const v = { issued: r.date, ref: r.ref, type: r.source === 'gift' ? 'gift' : r.comp ? 'free' : 'paid', name: r.name, email: r.email, expires: r.expires, seats: r.seats, note: r.note, code: r.code };
      return HEAD.map(k => csvCell(safeCell(empty(v[k]) ? '' : v[k]))).join(',');
    })].join('\r\n') + '\r\n';
  }

  // A paid code's ref, from its Checkout Session id, the way the licence server makes it (refForSession).
  async function refFromSession(cs) { const h = await sha256('vdex-order|' + cs); return '2:' + (new DataView(h.buffer).getUint32(0) || 1); }

  return { TYPE, ROUNDS, b64u, today, newLock, seal, unseal, reopen, setServer, matchOrders, emptyBook, merge, edit, addRecord, log, forget, isForgotten, applyForgotten, search, payState, serverState,
    devicesText, money, decimals, SOURCES, safeCell, csvCell, exportCsv, exportLedger, HEAD, refFromSession, fold, emailHash };
});
