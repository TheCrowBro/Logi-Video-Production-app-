// Vdex Buyers: the owner's signed requests to the licence server (vdex.crowmade.app/licence/admin), as the generator
// page makes them: look up, clear the devices, cancel, restore, link for website sign-in, the shop's orders, and email
// a code from the licence address; plus deleting what the server holds about an email address (/licence/owner/forget,
// with the deletion secret, which is never kept). Each request is signed with the owner's key and good for 10 minutes;
// a computer whose clock is off retries once with the server's time.
//
// `post(route, body)` sends it (the app's bridge; a fake in the specs) and answers { status, body }.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Admin = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MESSAGES = {
    'not-signed': 'The licence server did not accept your key. Is this the key built into Vdex (key 1, or the spare 9)?',
    stale: 'Your computer\'s clock is too far off. Set it to the right time and try again.',
    'not-ready': 'The licence server is not set up yet (see docs/selling-desktop.md).',
    'not-selling': 'The shop is not open yet: the licence server has no Stripe key or payment link (docs/selling-desktop.md, part 3).',
    'bad-code': 'That code is not valid, or has no email address in it.',
    'bad-ref': 'That is not a licence ref.',
    'no-email': 'That code has no email address in it, so it cannot be emailed. Send it yourself.',
    expired: 'That code has ended, so it was not emailed.',
    cancelled: 'That code is cancelled, so it was not emailed. Restore it first if you want to send it.',
    replayed: 'That email was already asked for. Nothing more was sent.',
    limited: 'The day\'s limit of emails is reached.',
    'email-failed': 'The licence server could not send the email (Resend refused it). Try again later.',
    'no-mail': 'The licence server cannot send email yet (Resend is not set up: docs/selling-desktop.md, part 4).',
    'not-found': 'Stripe has no such order.', 'not-paid': 'That order is not paid.', 'not-ours': 'That order was not made through the Vdex payment link.',
    stripe: 'Stripe did not answer. Try again in a minute.', offline: 'Could not reach vdex.crowmade.app. Check the internet connection.',
    refused: 'The licence server refused: that is not the deletion secret set in Cloudflare.',
  };
  const messageOf = (status, body) => {
    const e = body && body.error;
    if (e === 'limited' && body.per === 'address') return 'At most 3 emails a day go to one address. Try again tomorrow, or send it yourself.';
    if (e === 'limited') return `The day's limit of ${body.limit || 20} emails is reached. Try again tomorrow, or send it yourself.`;
    return MESSAGES[e] || (status ? `The licence server answered ${status}${e ? ' (' + e + ')' : ''}.` : MESSAGES.offline);
  };
  function create({ post, Codes, key, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
    let skew = 0;
    const nonce = () => Codes.b64u.enc(globalThis.crypto.getRandomValues(new Uint8Array(16)));
    async function ask(value) {
      if (!key || !Codes.OWNER_KIDS.includes(key.kid)) return { ok: false, error: 'no-key', message: 'Open your owner key file first (key 1 or the spare 9).' };
      for (let tries = 0; tries < 2; tries++) {
        const note = await Codes.signNote('admin', key.privateKey, key.kid, { ...value, at: Date.now() + skew });
        const r = await post('/licence/admin', note), b = r.body || {};
        if (b.error === 'stale' && Number.isFinite(b.now) && !tries) { skew = b.now - Date.now(); continue; }
        return r.status === 200 && b.ok ? { ok: true, ...b } : { ok: false, status: r.status, error: b.error || 'error', message: messageOf(r.status, b), body: b };
      }
      return { ok: false, error: 'stale', message: MESSAGES.stale };
    }
    return {
      look: ref => ask({ op: 'look', ref }),
      clear: ref => ask({ op: 'clear', ref }),
      cancel: ref => ask({ op: 'cancel', ref }),
      restore: ref => ask({ op: 'restore', ref }),
      link: (ref, code) => ask({ op: 'link', ref, code: Codes.cleanCode(code) }),
      order: session => ask({ op: 'orders', nonce: nonce(), session }),
      // Every order, page by page (a second between pages, so Stripe is not rushed).
      async orders(progress = () => {}) {
        const all = []; let next = {};
        for (let page = 0; page < 500; page++) {
          const r = await ask({ op: 'orders', nonce: nonce(), ...next });
          if (!r.ok) return { ...r, orders: all };
          all.push(...(r.orders || [])); progress(all.length);
          if (!r.next) return { ok: true, orders: all };
          next = r.next; await wait(1000);
        }
        return { ok: false, message: 'Too many pages of orders.', orders: all };
      },
      // kind: 'gift' | 'licence' (with a code) or 'purchase' (with a Checkout Session).
      mail: (kind, what) => ask({ op: 'mail', nonce: nonce(), kind, ...(kind === 'purchase' ? { session: what } : { code: Codes.cleanCode(what) }) }),
      async forget(email, secret) {
        const r = await post('/licence/owner/forget', { email, secret }), b = r.body || {};
        if (r.status === 200 && b.ok) return { ok: true, ...b };
        return { ok: false, status: r.status, message: r.status === 404 ? 'The licence server has no deletion secret yet: set FORGET_SECRET in Cloudflare (20 characters or more; docs/selling-desktop.md).' : messageOf(r.status, b) };
      },
    };
  }
  return { create, messageOf };
});
