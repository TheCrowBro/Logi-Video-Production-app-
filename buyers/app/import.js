// Vdex Buyers: reading the files the owner downloads, into rows for the book (Book.merge adds them without duplicates).
//
//   Stripe: the payments export (Transactions → Export) and the subscriptions export (Billing → Subscriptions → Export)
//   Google Play Console: the Estimated sales and Earnings reports (Download reports → Financial)
//   the generator page's ledger.csv of codes made by hand
//
// The kind of file is told from its first line, not its name. Columns are found by name (Stripe and Google change their
// order and add columns, and say not to rely on either), each through a list of the names it has been seen under; a
// column not found is reported as missing, never guessed. Every import says what it read, skipped (and why), and which
// columns it did not read. Text only: the main process has already decoded the file (UTF-8 or UTF-16, or out of a ZIP).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./book.js'));
  else root.Import = factory(root.Book);
})(typeof self !== 'undefined' ? self : this, function (Book) {
  'use strict';
  const PACKAGE = 'app.crowmade.vdex';

  /* -------------------------------- CSV -------------------------------- */
  // The delimiter is the one of , ; or tab found most often in the first line, outside quotes.
  function delimiterOf(text) {
    const count = { ',': 0, ';': 0, '\t': 0 }; let q = false;
    for (const c of text) { if (c === '"') q = !q; else if (!q && c in count) count[c]++; else if (!q && c === '\n') break; }
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  }
  // RFC 4180: quoted cells, doubled quotes, CRLF or LF, line breaks inside quotes. Each row keeps the line it starts on.
  function parseCsv(text, d = delimiterOf(text)) {
    const rows = []; let row = [], cell = '', q = false, line = 1, start = 1;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else if (c === '\r' && text[i + 1] === '\n') continue; else { if (c === '\n') line++; cell += c; } continue; }
      if (c === '"') q = true;
      else if (c === d) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); row.line = start; rows.push(row); row = []; cell = ''; line++; start = line; }
      else if (c !== '\r') cell += c;
    }
    if (cell || row.length) { row.push(cell); row.line = start; rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim()));
  }
  const norm = h => String(h).replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, ' ');
  const bare = h => norm(h).replace(/\s*\((utc|gmt)\)$/, '');

  /* ------------------------------- values ------------------------------- */
  function amountOf(text, cur, d) {
    let s = String(text || '').trim().replace(/[\s\u00a0]/g, '').replace(/^[^\d\-.,]+|[^\d.,]+$/g, '');
    if (!s) return null;
    const neg = s.startsWith('-'); if (neg) s = s.slice(1);
    const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    else if (lastComma >= 0) s = d === ';' || /^\d+,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Math.round(Number(s) * 10 ** Book.decimals(cur || 'usd'));
    return Number.isSafeInteger(n) ? (neg ? -n : n) : null;
  }
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const ymd = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '');
  function dateOf(text) {
    const s = String(text || '').trim(); let m;
    if (!s) return '';
    if ((m = /^(\d{4})-(\d{2})-(\d{2})[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.exec(s))) { const t = Date.parse(s.replace(' ', 'T')); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : ''; }
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return ymd(m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return ymd(m[3], +m[1], +m[2]);
    if ((m = /^([A-Za-z]{3})[a-z]* (\d{1,2}),? (\d{4})/.exec(s)) && MONTHS[m[1].toLowerCase()]) return ymd(m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    if (/^\d{9,11}$/.test(s)) return new Date(Number(s) * 1000).toISOString().slice(0, 10);
    return '';
  }
  const email = v => { const e = String(v || '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
  const idLike = (v, re) => { const s = String(v || '').trim(); return re.test(s) ? s : ''; };

  /* ------------------------------- columns ------------------------------- */
  // Each field: the names its column has been seen under, first found wins. Names marked ? in the design are guesses
  // (Stripe does not publish its export's columns): one not found is simply missing.
  const STRIPE_PAY = {
    id: ['id', 'charge id', 'payment id'],
    created: ['created date', 'created', 'created at'],
    amount: ['amount'], refunded: ['amount refunded', 'refunded amount'], currency: ['currency'],
    status: ['status'], captured: ['captured'], refundedOn: ['refunded date', 'refund date'],
    email: ['customer email', 'email', 'receipt email', 'billing details email', 'customer_email (metadata)'],
    name: ['customer name', 'billing details name', 'card name', 'name'], description2: ['customer description'],
    customer: ['customer id', 'customer'], pi: ['paymentintent id', 'payment intent id', 'payment intent', 'payment_intent'],
    cs: ['checkout session id', 'checkout session', 'checkout_session_id (metadata)', 'checkout_session (metadata)'],
    invoice: ['invoice id', 'invoice'], description: ['description', 'statement descriptor'],
    disputed: ['disputed amount'], disputeStatus: ['dispute status'], disputeReason: ['dispute reason'], disputeOn: ['dispute date', 'disputed date'],
    price: ['price id', 'price'], product: ['product id', 'product'], link: ['payment link', 'payment link id'],
    sub: ['subscription id', 'subscription'],
  };
  const STRIPE_SUB = {
    id: ['id', 'subscription id'], customer: ['customer id', 'customer'], email: ['customer email', 'email'], name: ['customer name', 'customer description'],
    status: ['status'], product: ['product', 'product id', 'plan product'], price: ['price id', 'price', 'plan', 'plan id'], quantity: ['quantity'],
    amount: ['amount', 'plan amount', 'price amount'], currency: ['currency', 'plan currency'], interval: ['interval', 'plan interval', 'price interval'],
    created: ['created', 'start', 'start date', 'created date'], periodEnd: ['current period end'], canceledAt: ['canceled at', 'cancelled at'],
    endedAt: ['ended at'], cancelAtPeriodEnd: ['cancel at period end'],
  };
  const PLAY_SALES = {
    order: ['order number'], date: ['order charged date', 'order charged timestamp'], status: ['financial status'], title: ['product title'],
    pkg: ['package id', 'product id'], sku: ['sku id'], currency: ['currency of sale'], price: ['item price'], charged: ['charged amount'], country: ['country of buyer'],
  };
  const PLAY_EARN = {
    order: ['description'], date: ['transaction date'], type: ['transaction type'], title: ['product title'], pkg: ['package id', 'product id'],
    sku: ['sku id'], country: ['buyer country'], currency: ['buyer currency'], amount: ['amount (buyer currency)'],
  };
  const LEDGER = { issued: ['issued'], ref: ['ref'], type: ['type'], name: ['name'], email: ['email'], expires: ['expires'], seats: ['seats'], note: ['note'], code: ['code'] };
  // Which columns tell a file apart.
  const MARKS = {
    'stripe-payments': ['amount refunded', 'captured', 'paymentintent id', 'payment intent id', 'card fingerprint', 'seller message', 'statement descriptor', 'converted amount', 'fee', 'disputed amount', 'card brand'],
    'stripe-subscriptions': ['plan', 'plan id', 'interval', 'plan interval', 'quantity', 'current period end', 'current period start', 'cancel at period end', 'canceled at', 'trial end', 'ended at', 'start date'],
    'play-sales': ['order number', 'order charged date', 'financial status', 'currency of sale', 'charged amount', 'country of buyer'],
    'play-earnings': ['transaction date', 'transaction type', 'refund type', 'buyer currency', 'amount (buyer currency)', 'merchant currency'],
    ledger: ['issued', 'ref', 'type', 'seats', 'code'],
  };
  const NAMES = { 'stripe-payments': 'Stripe payments', 'stripe-subscriptions': 'Stripe subscriptions', 'play-sales': 'Google Play estimated sales', 'play-earnings': 'Google Play earnings', ledger: 'Vdex ledger' };
  function detect(head, first) {
    const set = new Set(head.map(bare)), score = {};
    for (const [k, marks] of Object.entries(MARKS)) score[k] = marks.filter(m => set.has(m)).length;
    if (!(set.has('ref') && set.has('code'))) score.ledger = 0;
    const id = String(first || '').trim();
    if (/^sub_/.test(id) && score['stripe-subscriptions']) return 'stripe-subscriptions';
    if (/^(ch|py|pi)_/.test(id) && score['stripe-payments']) return 'stripe-payments';
    const best = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
    return score[best] >= 3 ? best : '';
  }
  // Finds each field's column. `used` collects the columns read, so the rest can be named as not read.
  function columns(head, fields) {
    const idx = {}, used = new Set(), n = head.map(norm), b = head.map(bare);
    for (const [f, names] of Object.entries(fields)) {
      for (const name of names) { let i = n.indexOf(name); if (i < 0) i = b.indexOf(name); if (i >= 0 && !used.has(i)) { idx[f] = i; used.add(i); break; } }
    }
    return { idx, used };
  }
  const cellOf = (row, idx) => f => (idx[f] === undefined ? '' : String(row[idx[f]] === undefined ? '' : row[idx[f]]).trim());

  /* ------------------------------- parsers ------------------------------- */
  const SALE = new Set(['paid', 'succeeded', 'refunded', 'partially refunded', 'partial refund', 'disputed', 'won', 'lost', 'needs response', 'under review']);
  // What a Stripe payment is. A desktop licence: through one of Vdex's payment links (known once Match with the shop has
  // run), or, before they are known, a checkout payment with no invoice. A team payment: of a subscription, or an invoice
  // for a price the owner named. Anything else is "Other Stripe sale" (another product on the same Stripe account), with
  // no ref: a ref made up from a session that is not Vdex's would point at no licence.
  function kindOfSale({ link, cs, invoice, sub, desc, price, product }, labels, links) {
    if (link && links.includes(link)) return 'stripe';
    if (sub || /subscription/i.test(desc) || (invoice && (labels[price] || labels[product]))) return 'team';
    if (!invoice && !links.length) return 'stripe';
    return 'other';
  }
  async function stripePayments(rows, idx, d, labels, links, report) {
    const out = [];
    for (const row of rows) {
      const c = cellOf(row, idx), status = c('status').toLowerCase(), line = row.line;
      const id = idLike(c('id'), /^(ch|py)_[A-Za-z0-9]+$/);
      const piId = idLike(c('pi'), /^pi_[A-Za-z0-9]+$/) || idLike(c('id'), /^pi_[A-Za-z0-9]+$/); // newer exports list PaymentIntents in the id column
      if (!id && !piId) { report.skipped.push({ line, why: 'no Stripe payment id' }); continue; }
      const captured = c('captured').toLowerCase();
      if (status ? !SALE.has(status) : captured === 'false') { report.skipped.push({ line, why: `not a sale (${c('status') || 'not captured'})` }); continue; }
      const currency = c('currency').toLowerCase();
      const amount = amountOf(c('amount'), currency, d);
      if (c('amount') && amount === null) report.skipped.push({ line, why: `amount "${c('amount')}" not understood: left empty` });
      let refunded = amountOf(c('refunded'), currency, d);
      if (!refunded && status === 'refunded' && amount) refunded = amount;
      const disputeStatus = c('disputeStatus').toLowerCase().replace(/\s+/g, '_');
      const dispute = disputeStatus || status === 'disputed' || amountOf(c('disputed'), currency, d) ? { status: disputeStatus || 'disputed', reason: c('disputeReason'), on: dateOf(c('disputeOn')) } : null;
      const desc = c('description2');
      const name = c('name') || (desc && !email(desc) && !/^(cus|ch|pi)_/.test(desc) ? desc : '');
      const invoice = idLike(c('invoice'), /^in_[A-Za-z0-9]+$/), price = c('price'), product = c('product');
      const cs = idLike(c('cs'), /^cs_(live|test)_[A-Za-z0-9]+$/);
      const sub = idLike(c('sub'), /^sub_[A-Za-z0-9]+$/), link = c('link');
      const source = kindOfSale({ link, cs, invoice, sub, desc: c('description'), price, product }, labels, links);
      out.push({
        kind: 'payment', line, source, label: source === 'team' ? labels[price] || labels[product] || 'Team subscription payment' : source === 'stripe' ? 'Desktop licence' : 'Other Stripe sale',
        name, email: email(c('email')), date: dateOf(c('created')), amount, currency, refunded: refunded || null, refundedOn: dateOf(c('refundedOn')), dispute,
        stripeStatus: c('status'), description: c('description'), ref: cs && source === 'stripe' ? await Book.refFromSession(cs) : '',
        ids: { charge: id, pi: piId, cs, invoice, customer: idLike(c('customer'), /^cus_[A-Za-z0-9]+$/), price, product, link, sub },
      });
    }
    return out;
  }
  function stripeSubscriptions(rows, idx, d, labels, report) {
    const out = [];
    for (const row of rows) {
      const c = cellOf(row, idx), sub = idLike(c('id'), /^sub_[A-Za-z0-9]+$/);
      if (!sub) { report.skipped.push({ line: row.line, why: 'no subscription id' }); continue; }
      const currency = c('currency').toLowerCase(), price = c('price'), product = c('product');
      out.push({
        kind: 'subscription', line: row.line, source: 'team', label: labels[price] || labels[product] || `Team subscription (${price || product || 'price not given'})`,
        name: email(c('name')) ? '' : c('name'), email: email(c('email')), date: dateOf(c('created')), amount: amountOf(c('amount'), currency, d), currency,
        interval: c('interval'), quantity: Number(c('quantity')) || null, subStatus: c('status').toLowerCase(), periodEnd: dateOf(c('periodEnd')),
        canceledAt: dateOf(c('canceledAt')), endedAt: dateOf(c('endedAt')), cancelAtPeriodEnd: /^true$/i.test(c('cancelAtPeriodEnd')) || null,
        ids: { sub, customer: idLike(c('customer'), /^cus_[A-Za-z0-9]+$/), price, product },
      });
    }
    return out;
  }
  function playOrder(map, c, order) {
    if (!map.has(order)) map.set(order, { kind: 'play', line: 0, source: 'play', label: c('title') || 'Google Play purchase', name: '', email: '', date: '', amount: null, currency: c('currency').toLowerCase(), refunded: null, country: c('country'), description: '', ids: { play: order, sku: c('sku') } });
    return map.get(order);
  }
  function play(rows, idx, d, kind, report) {
    const map = new Map();
    for (const row of rows) {
      const c = cellOf(row, idx), order = c('order');
      if (c('pkg') !== PACKAGE) { report.skipped.push({ line: row.line, why: `another app (${c('pkg') || 'no package'})` }); continue; }
      if (!order) { report.skipped.push({ line: row.line, why: 'no order number' }); continue; }
      const what = (kind === 'play-sales' ? c('status') : c('type')).toLowerCase();
      const o = playOrder(map, c, order); if (!o.line) o.line = row.line;
      o.description = `Google Play order ${order}${o.country ? ', ' + o.country : ''}`;
      const money = amountOf(kind === 'play-sales' ? c('charged') || c('price') : c('amount'), o.currency, d);
      if (!o.date) o.date = dateOf(c('date'));
      if (/refund/.test(what)) { if (/fee|tax/.test(what)) continue; o.refunded = (o.refunded || 0) + Math.abs(money || 0); }
      else if (kind === 'play-sales' ? /charged|charge/.test(what) : what === 'charge') o.amount = (o.amount || 0) + Math.abs(money || 0);
      // Google's fee and tax lines are not the buyer's money: left out.
    }
    return [...map.values()];
  }
  async function ledger(rows, idx, verify, report) {
    const out = [];
    for (const row of rows) {
      const c = f => cellOf(row, idx)(f).replace(/^'(?=[=+\-@])/, ''); // the generator's formula guard, taken off again
      const code = c('code'), ref = c('ref');
      if (!/^\d{1,3}:\d{1,10}$/.test(ref)) { report.skipped.push({ line: row.line, why: 'no ref' }); continue; }
      let lic = null;
      if (code && verify) { try { const v = await verify(code); lic = v && v.licence && v.licence.ref === ref ? v.licence : null; } catch { lic = null; } }
      // A code that does not check out against the keys built into Vdex is not a code: it is left out, so free text never
      // gets into the book (and from there into a spreadsheet). The rest of the line is kept.
      if (code && !lic) report.warnings.push({ line: row.line, why: 'the code does not check out against the keys built into Vdex: left out (the rest of the line is kept)' });
      const type = c('type').toLowerCase(), comp = lic ? lic.comp : type === 'free' || type === 'gift', isGift = comp && type === 'gift';
      out.push({
        kind: 'code', line: row.line, source: isGift ? 'gift' : comp ? 'free' : 'manual', label: isGift ? 'Gift licence' : comp ? 'Free licence' : 'Paid (sent by hand)',
        name: lic ? lic.name : c('name'), email: lic ? lic.email : email(c('email')), date: dateOf(c('issued')), expires: lic ? lic.expires : c('expires'),
        seats: lic ? lic.seats : Number(c('seats')) || null, comp, code: lic ? lic.code : '', ref, note: c('note'), ids: {},
      });
    }
    return out;
  }

  // What each kind wants most, to say when it is missing.
  const WANTED = {
    'stripe-payments': { email: 'Customer Email', name: 'Customer Name (names can come from Match with the shop)', pi: 'PaymentIntent ID', cs: 'Checkout Session (refs come from Match with the shop)', created: 'Created date', amount: 'Amount', currency: 'Currency' },
    'stripe-subscriptions': { email: 'Customer Email', price: 'Price / Plan ID', status: 'Status', created: 'Created' },
    'play-sales': { order: 'Order Number', pkg: 'Package ID', charged: 'Charged Amount', currency: 'Currency of Sale' },
    'play-earnings': { order: 'Description (order number)', pkg: 'Package ID', type: 'Transaction Type', amount: 'Amount (Buyer Currency)' },
    ledger: { code: 'code', email: 'email' },
  };
  const FIELDS = { 'stripe-payments': STRIPE_PAY, 'stripe-subscriptions': STRIPE_SUB, 'play-sales': PLAY_SALES, 'play-earnings': PLAY_EARN, ledger: LEDGER };

  // { kind, name, rows, report: { read, skipped, warnings, unread, missing, note } }, or throws with a plain message.
  // `links`: the Vdex payment links (the book remembers them from Match with the shop).
  async function parse(text, { labels = {}, verify = null, links = [] } = {}) {
    const d = delimiterOf(String(text).replace(/^\uFEFF/, ''));
    const all = parseCsv(String(text).replace(/^\uFEFF/, ''), d);
    const head = all.shift() || [];
    const kind = detect(head, all[0] && all[0][head.map(norm).indexOf('id')]);
    if (!kind) throw new Error(`This does not look like a Stripe payments export, a Stripe subscriptions export, a Google Play Console report or a Vdex ledger. Its first line was: ${head.join(', ').slice(0, 200)}`);
    const { idx, used } = columns(head, FIELDS[kind]);
    const report = { read: all.length, skipped: [], warnings: [], unread: head.filter((h, i) => !used.has(i) && String(h).trim()).map(h => String(h).trim()), missing: Object.entries(WANTED[kind]).filter(([f]) => idx[f] === undefined).map(([, w]) => w), note: '' };
    let rows;
    if (kind === 'stripe-payments') rows = await stripePayments(all, idx, d, labels, Array.isArray(links) ? links : [], report);
    else if (kind === 'stripe-subscriptions') { rows = stripeSubscriptions(all, idx, d, labels, report); if (!rows.length) report.note = 'No subscriptions in this file. Teams (Vdex for Organisations) are not on sale yet, so this is expected.'; }
    else if (kind === 'ledger') rows = await ledger(all, idx, verify, report);
    else { rows = play(all, idx, d, kind, report); if (!rows.length) report.note = 'No Vdex orders in this report. Vdex is a free download on Google Play and sells nothing there today, so this is expected. Google\'s reports never hold buyers\' names or email addresses.'; }
    return { kind, name: NAMES[kind], rows, report };
  }

  return { parse, parseCsv, delimiterOf, amountOf, dateOf, detect, PACKAGE, NAMES };
});
