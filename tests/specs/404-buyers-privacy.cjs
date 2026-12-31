// The privacy policy and the deletion page describe the record of licence buyers the publisher keeps on its own
// computer (Vdex Buyers): what it holds (name, email, purchase, code, status), where it comes from (Stripe, Google Play,
// codes the publisher makes), that it is encrypted, not shared and not online, that it is used only for licences and
// support, and that a deletion request removes it, keeping only scrambled order numbers so an import does not bring it
// back. The change is listed under What changed with the policy's own date (spec 80 checks the two agree).
const fs = require('fs');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const text = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

try {
  const p = text('privacy.html'), del = text('delete-account.html');
  const lic = (p.split('Licences: buying, activating and signing in')[1] || '').split('When a code is activated on a computer')[0];
  ok('Licences: we keep a record of each licence and its buyer on our own computer, for licences and support', /We keep a record of each licence and its buyer on our own computer, to manage licences and answer support requests/.test(lic));
  ok('…what it holds: name and email, the purchase (date, amount, refunds, disputes), the code and its reference, its status and devices', /your name and email address, what you bought or were given \(the date, the amount and currency, and any refund or payment dispute\), your licence code and its reference, and its status \(for example whether it is active or was cancelled, and how many devices it is on\)/.test(lic));
  ok('…where it comes from: our Stripe account, Google Play\'s reports (with no name or email), the codes we make', /filled from our Stripe account's exports, from Google Play's sales reports \(which hold an order number, product, price and country, but no name or email address\), and from the codes we make ourselves/.test(lic));
  ok('…encrypted, kept on that computer and our own backup drive only (never in a folder that is copied online), not shared, used only for licences and support', /The file and its backup copies are encrypted, are kept only on that computer and on our own backup drive \(never in a folder that is copied online\), and are not shared with anyone; they are used only for the licences and for support/.test(lic));
  ok('…kept as long as needed for the licence, support and our accounts, then deleted; your part deleted when you ask, from the backup copies too', /We keep it for as long as we need it for your licence, for support and for our accounts, and then delete it\. When you ask us to delete your licence records, we delete your part of it, from the file and from its backup copies/.test(lic));
  ok('…and the emails we send with a code we give, or a code again, come through Resend from the licence address', /when we give you a licence, or you ask us for your code again, our licence server emails it to the address inside the code through Resend/.test(lic));
  ok('the old sentence about free licences in "our own records" is gone', !/If we give you a free licence, we keep your name, email address and the code in our own records/.test(p));
  const changes = (p.split('What changed')[1] || '').split('Using Vdex is also covered')[0];
  ok('What changed lists it first, with the date of the policy', /^ Changes that matter are listed here, newest first, each with its date\. 17 December 2026\. Now described: the record of licence buyers we keep on our own computer \(section 4, Licences\), the emails our licence server sends with a code we give or send again, and that deleting your licence records removes your part of that record too\./.test(changes) && /Last updated 17 December 2026\./.test(p), changes.slice(0, 200));
  const sec7 = (p.split('7. ')[1] || '');
  ok('section 7: deleting your records also deletes our record of your licence', /We also have your order in our Stripe account, our record of your licence on our own computer \(section 4\), and emails you sent us: ask and we delete what the law lets us, and we delete that record entirely, backup copies included\./.test(sec7));
  ok('the deletion page says the same, and lists the record under what is deleted', /We also have your order in our Stripe account, our record of your licence on our own computer, and emails you sent us; ask and we delete what the law lets us, and that record entirely, backup copies included\./.test(del) && /What is deleted .*Our record of your licence on our own computer, and its backup copies: your name, email address, purchase, code and status\./.test(del));
  ok('…and under what is kept, only scrambled forms of the address and order numbers, so an import does not bring them back', /What is kept, and for how long .*A note that your records were deleted, holding only scrambled forms of your email address and the order numbers, so that a later import of our Stripe records does not bring them back\./.test(del));
  const terms = fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8');
  ok('the terms are unchanged by this (they do not describe the records)', !/own computer|Vdex Buyers/.test(terms));
} catch (e) {
  console.log('FAIL spec crashed — ' + (e && e.stack || e));
  process.exitCode = 1;
}
