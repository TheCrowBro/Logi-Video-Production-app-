// Vdex Buyers: reading Stripe's and Google Play Console's exports and the generator's ledger into the book
// (buyers/app/import.js, buyers/unzip.js, Book.merge): the kind of file told from its first line, columns found by
// name, money in the currency's smallest unit, what was skipped and why, the same file twice adding nothing, a refund
// in a later export updating only what the owner has not changed by hand, and a person deleted at their request not
// coming back with the next import. Fixtures: tests/fixtures/buyers (README there).
const fs = require('fs');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const FIX = path.resolve(__dirname, '../fixtures/buyers');

(async () => {
  try {
    const Book = require(path.join(ROOT, 'buyers/app/book.js'));
    const Import = require(path.join(ROOT, 'buyers/app/import.js'));
    const { readImport, decodeText } = require(path.join(ROOT, 'buyers/unzip.js'));
    const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));
    const read = f => readImport(fs.readFileSync(path.join(FIX, f))).text;
    const book = Book.emptyBook();
    const byCharge = id => book.records.find(r => r.ids.charge === id);

    /* --------------------------- Stripe payments --------------------------- */
    const p = await Import.parse(read('stripe-payments.csv'));
    ok('a Stripe payments export is recognised from its first line', p.kind === 'stripe-payments' && p.name === 'Stripe payments');
    ok('9 rows read (one sale has a line break inside its description)', p.report.read === 9, String(p.report.read));
    ok('the declined card is skipped as not a sale, with the line it is on', p.report.skipped.length === 1 && /not a sale \(Failed\)/.test(p.report.skipped[0].why) && p.report.skipped[0].line === 6, JSON.stringify(p.report.skipped));
    const m1 = await Book.merge(book, p.rows, { file: 'stripe-payments.csv', kind: p.kind });
    ok('8 sales added to the book', m1.added === 8 && book.records.length === 8, JSON.stringify(m1));
    const jane = byCharge('ch_3Jane0000000001');
    ok('a sale: name, email, day (UTC), amount in cents, currency, payment and customer ids', jane.name === 'Jane Doe' && jane.email === 'jane@example.com' && jane.date === '2026-11-02' && jane.amount === 2400 && jane.currency === 'usd' && jane.ids.pi === 'pi_3Jane0000000001' && jane.ids.customer === 'cus_Jane0001' && jane.source === 'stripe' && jane.label === 'Desktop licence');
    const workerRef = async cs => { const h = require('crypto').createHash('sha256').update('vdex-order|' + cs).digest(); return codes.refOf(2, h.readUInt32BE(0) || 1); };
    ok('a sale with its Checkout Session gets the licence ref the shop gave it (as the licence server works it out)', jane.ids.cs === 'cs_test_janeSession000000001' && jane.ref === (await workerRef('cs_test_janeSession000000001')) && /^2:\d+$/.test(jane.ref), jane.ref);
    const bob = byCharge('ch_3Bob00000000001'), cat = byCharge('ch_3Cat00000000001'), dan = byCharge('ch_3Dan00000000001');
    ok('a full refund: the amount refunded and its day, shown as Refunded', bob.refunded === 2000 && bob.refundedOn === '2026-11-04' && Book.payState(bob) === 'Refunded');
    ok('a partial refund shown as Partly refunded', cat.refunded === 500 && Book.payState(cat) === 'Partly refunded');
    ok('a dispute: its status, reason and day, shown as Disputed', dan.dispute && dan.dispute.status === 'needs_response' && dan.dispute.reason === 'fraudulent' && dan.dispute.on === '2026-11-20' && Book.payState(dan) === 'Disputed');
    const team = byCharge('ch_3Tea00000000001');
    ok('a payment with an invoice is a team subscription\'s payment, labelled so', team.source === 'team' && team.label === 'Team subscription payment' && team.ids.invoice === 'in_1Team000000001' && !team.ref);
    const hyp = byCharge('ch_3Hyp00000000001');
    ok('a name that is a spreadsheet formula is kept as plain text', hyp.name === '=HYPERLINK("http://evil.example","click")');
    const nell = byCharge('ch_3Nel00000000001');
    ok('quoted line breaks and accents are read whole', nell.description === 'Vdex licence\ntwo lines' && nell.name === 'Nell Ünïcode' && nell.email === 'nell@example.com');
    const yen = book.records.find(r => r.ids.charge === 'py_3Yen00000000001');
    ok('yen has no decimals: "1,500" is 1500', yen.amount === 1500 && yen.currency === 'jpy' && Book.money(yen.amount, 'jpy') === '1500', String(yen.amount));
    ok('columns not read are named (e.g. Card Fingerprint, Fee)', p.report.unread.includes('Card Fingerprint') && p.report.unread.includes('Fee') && !p.report.unread.includes('Customer Email'), p.report.unread.join('|'));
    ok('nothing it wants is missing from a full export', p.report.missing.length === 0, p.report.missing.join('|'));

    const again = await Book.merge(book, (await Import.parse(read('stripe-payments.csv'))).rows, { file: 'stripe-payments.csv' });
    ok('importing the same file again adds and changes nothing', again.added === 0 && again.updated === 0 && again.same === 8 && book.records.length === 8, JSON.stringify(again));

    // A later export: Jane refunded. The owner had corrected her name by hand.
    Book.edit(book, jane.id, 'name', 'Jane Q. Doe');
    const later = read('stripe-payments.csv').replace('2026-11-02 12:00:05,24.00,0.00,usd,true,24.00,1.00,Paid', '2026-11-02 12:00:05,24.00,24.00,usd,true,24.00,1.00,Refunded');
    const up = await Book.merge(book, (await Import.parse(later)).rows, { file: 'stripe-payments-dec.csv' });
    ok('a later export\'s refund updates that sale (one changed, nothing new)', up.updated === 1 && up.added === 0 && jane.refunded === 2400 && jane.stripeStatus === 'Refunded' && Book.payState(jane) === 'Refunded', JSON.stringify(up));
    ok('…but never what the owner changed by hand', jane.name === 'Jane Q. Doe');
    ok('…and the sale\'s history says a refund was noted', jane.history.some(h => /refund noted/.test(h.what)));

    const semi = await Import.parse(read('stripe-payments-semicolon.csv'));
    ok('a semicolon file with decimal commas: "20,00" is 2000 and "1.234,50" is 123450', semi.kind === 'stripe-payments' && semi.rows[0].amount === 2000 && semi.rows[0].currency === 'eur' && semi.rows[1].amount === 123450, JSON.stringify(semi.rows.map(r => r.amount)));
    ok('…and what a short export lacks is said (Checkout Session, Customer Name)', semi.report.missing.some(m => /Checkout Session/.test(m)) && semi.report.missing.some(m => /Customer Name/.test(m)) === false && semi.rows[0].name === 'Eu Ro', semi.report.missing.join('|'));

    /* ------------------------ Stripe subscriptions ------------------------ */
    book.labels.price_1TeamSeats = 'Team licence';
    const s = await Import.parse(read('stripe-subscriptions.csv'), { labels: book.labels });
    ok('a Stripe subscriptions export is recognised', s.kind === 'stripe-subscriptions' && s.rows.length === 2);
    const seats = s.rows[0], storage = s.rows[1];
    ok('a subscription: team, the owner\'s name for its price, seats, monthly amount, status, period end', seats.source === 'team' && seats.label === 'Team licence' && seats.quantity === 5 && seats.amount === 1200 && seats.interval === 'month' && seats.subStatus === 'active' && seats.periodEnd === '2026-12-07' && seats.ids.sub === 'sub_1Team000000001');
    ok('a price the owner has not named is labelled with its id', storage.label === 'Team subscription (price_1Storage)' && storage.subStatus === 'canceled' && storage.canceledAt === '2026-11-20');
    const ms = await Book.merge(book, s.rows, { file: 'subs.csv' });
    ok('subscriptions are their own records, not merged into a payment of them', ms.added === 2 && book.records.filter(r => r.kind === 'subscription').length === 2 && team.kind === 'payment');
    ok('…and a payment of the subscription imported again stays one payment', (await Book.merge(book, (await Import.parse(read('stripe-payments.csv'))).rows)).added === 0);

    /* ----------------------------- Google Play ----------------------------- */
    const zipBytes = fs.readFileSync(path.join(FIX, 'play-sales.zip'));
    const unz = readImport(zipBytes);
    ok('Play\'s ZIP is opened and its UTF-16 CSV decoded', unz.zip === true && /^\uFEFF?Order Number,/.test(unz.text) && unz.text.includes('GPA.3301-1111-2222-33333'));
    const ps = await Import.parse(unz.text);
    ok('Play estimated sales recognised; only Vdex\'s package is kept, another app\'s order is skipped', ps.kind === 'play-sales' && ps.rows.length === 2 && ps.report.skipped.some(x => /another app \(com\.example\.othergame\)/.test(x.why)), JSON.stringify(ps.report.skipped));
    const g1 = ps.rows.find(r => r.ids.play === 'GPA.3301-1111-2222-33333'), g2 = ps.rows.find(r => r.ids.play === 'GPA.3301-1111-2222-55555');
    ok('a Play order: no name or email (Google gives none), the amount charged, currency, country', g1.source === 'play' && !g1.name && !g1.email && g1.amount === 1999 && g1.currency === 'gbp' && g1.country === 'GB' && /Google Play order GPA\.3301-1111-2222-33333, GB/.test(g1.description));
    ok('a refunded Play order is one record with its refund', g2.amount === 1999 && g2.refunded === 1999 && Book.payState(g2) === 'Refunded');
    const pe = await Import.parse(read('play-earnings.csv'));
    const e1 = pe.rows.find(r => r.ids.play === 'GPA.3301-1111-2222-33333'), e2 = pe.rows.find(r => r.ids.play === 'GPA.3301-1111-2222-66666');
    ok('Play earnings: the charge is the buyer\'s money; Google\'s fee and tax lines are left out', pe.kind === 'play-earnings' && e1.amount === 1666 && e1.date === '2026-11-02' && !e1.refunded);
    ok('…a refund line marks the order refunded (a fee refund does not count)', e2.amount === 1639 && e2.refunded === 1639);
    const mp = await Book.merge(book, ps.rows); const mp2 = await Book.merge(book, pe.rows);
    ok('the same Play order from both reports is one record', mp.added === 2 && mp2.added === 1 && book.records.filter(r => r.ids.play === 'GPA.3301-1111-2222-33333').length === 1);
    const none = await Import.parse('\uFEFFOrder Number,Order Charged Date,Financial Status,Product ID,Currency of Sale,Charged Amount,Country of Buyer\r\nGPA.1,2026-11-02,Charged,com.example.other,USD,1.00,US\r\n');
    ok('a Play report with no Vdex orders says that is expected (Vdex sells nothing on Google Play today)', none.rows.length === 0 && /sells nothing there today/.test(none.report.note));
    ok('UTF-16 big-endian is decoded too', decodeText(Buffer.from([0xfe, 0xff, 0, 0x41, 0, 0x42])) === 'AB');

    /* ------------------------------ the ledger ------------------------------ */
    const owner = await codes.newKeyPair(), stranger = await codes.newKeyPair(), KEYS = { 1: owner.publicKey };
    const ok1 = await codes.signCode(await codes.importPrivate(codes.b64u.enc(owner.pkcs8)), 1, { name: '=cmd|x', email: 'free@example.com', comp: true, issued: '2026-10-01', expires: '2027-10-01' });
    const forged = await codes.signCode(await codes.importPrivate(codes.b64u.enc(stranger.pkcs8)), 1, { name: 'Forged', email: 'forged@example.com', comp: true, issued: '2026-10-01' });
    const r1 = (await codes.verifyCode(ok1, { keys: KEYS })).licence.ref, r2 = codes.refOf(1, codes.unpackPayload(codes.extract(forged).subarray(0, codes.extract(forged).length - 64)).serial);
    const safe = v => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v); // the generator's guard, as it writes the ledger
    const led = ['issued,ref,type,name,email,expires,seats,note,code', `2026-10-01,${r1},free,${safe('=cmd|x')},free@example.com,2027-10-01,3,${safe('+ for the podcast')},${ok1}`, `2026-10-02,${r2},free,Forged,forged@example.com,,3,,${forged}`].join('\r\n') + '\r\n';
    const l = await Import.parse(led, { verify: c => codes.verifyCode(c, { keys: KEYS }) });
    ok('the generator\'s ledger is recognised', l.kind === 'ledger' && l.rows.length === 2);
    const lf = l.rows[0];
    ok('a free code from the ledger: checked against the keys, name and end date from the code itself, the note kept', lf.source === 'free' && lf.comp === true && lf.name === '=cmd|x' && lf.expires === '2027-10-01' && lf.ref === r1 && lf.code === ok1 && lf.note === '+ for the podcast', JSON.stringify(lf));
    ok('a code that does not check out is left out (its line kept), with a warning on its line', l.report.warnings.length === 1 && l.report.warnings[0].line === 3 && /does not check out/.test(l.report.warnings[0].why) && l.rows[1].code === '' && l.rows[1].ref === r2);
    const ml = await Book.merge(book, l.rows, { file: 'ledger.csv' }); const ml2 = await Book.merge(book, l.rows, { file: 'ledger.csv' });
    ok('ledger rows match on their ref: the second time adds nothing', ml.added === 2 && ml2.added === 0 && book.records.find(r => r.ref === r1).note === '+ for the podcast');

    /* ------------------------------ unknown ------------------------------ */
    let unknown = ''; try { await Import.parse('Name,Phone\r\nA,1\r\n'); } catch (e) { unknown = e.message; }
    ok('a file it does not know is named plainly, with its first line', /does not look like a Stripe payments export/.test(unknown) && /Name, Phone/.test(unknown));

    /* ---------------------- deletions stay deleted ---------------------- */
    const before = book.records.length;
    const gone = await Book.forget(book, 'Dan@Example.com');
    ok('deleting a person removes every record with their email', gone === 1 && book.records.length === before - 1 && !book.records.some(r => r.email === 'dan@example.com'));
    const tomb = book.forgotten.at(-1);
    ok('…and keeps only a scrambled form of the address and the order ids', /^[0-9a-f]{64}$/.test(tomb.h) && !JSON.stringify(book.forgotten).includes('dan@') && tomb.ids.includes('ch_3Dan00000000001') && tomb.ids.includes('pi_3Dan00000000001'));
    const back = await Book.merge(book, (await Import.parse(read('stripe-payments.csv'))).rows);
    ok('the next import does not bring them back: skipped, at the person\'s request', back.added === 0 && back.skipped.length === 1 && /request/.test(back.skipped[0].why) && !book.records.some(r => r.email === 'dan@example.com'), JSON.stringify(back.skipped));
    const otherId = (await Import.parse(read('stripe-payments.csv').replace(/ch_3Dan00000000001/g, 'ch_3Dan99999999999').replace(/pi_3Dan00000000001/g, 'pi_3Dan99999999999'))).rows;
    ok('…not even a new payment from the same address (matched by the scrambled address)', (await Book.merge(book, otherId)).added === 0);

    /* ------------------------ matching the shop ------------------------ */
    // The licence server's `orders`: the semicolon file's sale has no session; the shop knows it by its payment.
    await Book.merge(book, semi.rows, { file: 'eu.csv' });
    const eu = book.records.find(r => r.ids.charge === 'ch_3Eur00000000001'), big = book.records.find(r => r.ids.charge === 'ch_3Eur00000000002');
    const order = (cs, extra) => ({ session: cs, created: '2026-11-11', name: 'Shop Name', email: 'eu@example.de', amount: 2000, currency: 'eur', pi: '', ref: 'X', cancelled: null, ...extra });
    const orders = [order('cs_test_euByPayment000000001', { pi: 'pi_3Eur00000000001', ref: await workerRef('cs_test_euByPayment000000001') }),
      order('cs_test_bigByEmail0000000001', { email: 'big@example.de', amount: 123450, created: '2026-11-13', ref: await workerRef('cs_test_bigByEmail0000000001'), cancelled: { why: 'refund', at: 1 } }),
      order('cs_test_notInExport00000001', { email: 'new@example.com', name: 'New Buyer', ref: await workerRef('cs_test_notInExport00000001') }),
      order('cs_test_dansOrder0000000001', { email: 'dan@example.com', pi: 'pi_3Dan00000000001', ref: '2:1' })];
    const n0 = book.records.length, mo = await Book.matchOrders(book, orders);
    ok('the shop\'s orders match the book by payment, and by email, amount and day (a day either side)', mo.matched === 2 && eu.ids.cs === 'cs_test_euByPayment000000001' && eu.ref === orders[0].ref && big.ids.cs === 'cs_test_bigByEmail0000000001' && big.ref === orders[1].ref, JSON.stringify(mo));
    ok('…the name the export lacked is not taken over the export\'s own, and a cancelled order says so', eu.name === 'Eu Ro' && Book.serverState(big) === 'Cancelled (refund)' && Book.serverState(eu) === 'Active');
    ok('…an order missing from the exports is added; one of a person deleted at their request is not', mo.added === 1 && mo.skipped === 1 && book.records.length === n0 + 1 && book.records.some(r => r.email === 'new@example.com' && r.ids.cs === 'cs_test_notInExport00000001'));
    ok('…and matching again changes nothing', (await Book.matchOrders(book, orders)).added === 0 && book.records.length === n0 + 1);

    /* ------------------------------ search ------------------------------ */
    const find = q => Book.search(book, q).map(r => r.email || r.ids.play);
    ok('search by part of a name, accents folded, any case', find('nell unicode')[0] === 'nell@example.com' && find('JANE')[0] === 'jane@example.com');
    ok('search by email, ref, Stripe id or Play order', find('yen@example')[0] === 'yen@example.jp' && find(jane.ref)[0] === 'jane@example.com' && find('pi_3Cat')[0] === 'cat@example.com' && find('GPA.3301-1111-2222-66666')[0] === 'GPA.3301-1111-2222-66666');
    const piece = ok1.split('-').slice(3, 5).join('-');
    ok('search by a piece of a code, with or without its dashes', find(piece)[0] === 'free@example.com' && find(piece.replace(/-/g, ''))[0] === 'free@example.com', piece);

    /* ------------------------------ exports ------------------------------ */
    const csv = Book.exportCsv(book);
    ok('the spreadsheet export starts with a byte-order mark, so Excel reads accents', csv.startsWith('\uFEFFDate,Source,'));
    ok('a formula in a name is exported as text (leading apostrophe), as the generator does', csv.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`) && csv.includes("'=cmd|x") && !/(^|,)=HYPERLINK/m.test(csv));
    ok('the note starting with + is guarded too, and amounts are in units with their currency', csv.includes("'+ for the podcast") && /,24\.00,USD,24\.00,/.test(csv));
    const rows = Import.parseCsv(csv.slice(1));
    ok('…and every record is a row of the export, with the same columns', rows.length === book.records.length + 1 && rows.every(r => r.length === rows[0].length));
    const ledOut = Book.exportLedger(book), back2 = await Import.parse(ledOut, { verify: c => codes.verifyCode(c, { keys: KEYS }) });
    ok('the ledger export is the generator\'s format and reads back the same codes', ledOut.startsWith('issued,ref,type,name,email,expires,seats,note,code\r\n') && back2.rows.some(r => r.code === ok1 && r.name === '=cmd|x') && ledOut.includes("'=cmd|x"));
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  }
})();
