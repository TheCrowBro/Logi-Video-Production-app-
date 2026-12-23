// What org-security.html says, tied to where it is true (B6, Part F). As scim.cjs beside it, which says what each member is.
// `limits`: the stated limits of SECURITY.md, "Teams", which the page has to carry, all of them (data-limit), each with the words
// SECURITY.md opens it with: a limit added, dropped or renumbered there is one to change here and on the page.
const fs = require('fs'), path = require('path');
const SEC = 'SECURITY.md', PRIV = 'org-privacy.html', SUBS = 'org-subprocessors.html', KEYS = 'js/org/keys.js';
const limit = n => ({ code: [[SEC, new RegExp(`^${n}\\. \\*\\*${LIMITS[n - 1]}`, 'm')]] });
const LIMITS = ['The code comes from the website', 'Letting new devices in automatically', 'A removed member keeps what they already saw', 'A removed member working with a hostile server', 'A member\'s device is trusted while it is a member', 'The server orders, and can hold back or delay', 'Losing every admin device and the recovery key', 'What the server learns'];

module.exports = {
  page: 'org-security.html',
  sections: ['read', 'sign-in', 'devices', 'leaves', 'lock-out', 'where', 'report'],
  limits: LIMITS,
  modules: { proto: 'js/org/proto.js' },
  facts: M => ({
    'own-vdex': { code: [[PRIV, /Being in a team sends nothing from your own Vdex to the team or to us/]] },
    sealed: { code: [[SEC, /the names and addresses in its member list, the team's name, device labels and the money pages are sealed on a device before they leave it/]] },
    'how-sealed': { code: [[KEYS, /AES-GCM/], [KEYS, /name: 'ECDSA', namedCurve: 'P-256'/], [SEC, /devices refuse a member list that was rolled back or split/]], spec: [['133-org-sync.cjs', 'shows another history: the history alert (fork)']] },
    pages: { code: [[SEC, /Is a member without a page \| Not that page: they never get its key/]] },
    'limit-code': limit(1),
    'limit-learns': { code: [...limit(8).code, [PRIV, /A file's exact size is stored with it/]] },
    'reads-mail': { code: [[PRIV, /data-p="t-admin"/], [PRIV, /data-p="t-mailq"/]] },
    'reads-domains': { code: [[PRIV, /data-p="t-domains"[^\n]*each domain, in plain text/]] },
    'reads-sso': { code: [[PRIV, /data-p="t-sso"[^\n]*the provider's client secret, sealed/]], spec: [['431-org-sso-config.cjs', 'the secret is kept sealed, and is in no answer']] },
    'reads-staff': { code: [[PRIV, /data-p="t-scim"[^\n]*the server can open them/]] },
    'reads-feed': { code: [[PRIV, /A calendar feed is the one thing of a team the server keeps readable/]], spec: [['292-org-feeds-team-off.cjs', 'turned off by the admin: every feed of the team is deleted on the server at once']] },
    'reads-all': { code: [[PRIV, /id="server">3\. Exactly what the server keeps/]] },

    'sso-proves': { spec: [['431-org-sso-config.cjs', 'address does not pass it (why domain)'], ['434-org-sso-linking.cjs', 'and then the account and the address are one'], ['434-org-sso-linking.cjs', 'the first link']] },
    'sso-rules': { run: async () => ['oidc', 'sso', 'ssosetup'].every(f => !/\b(amr|acr|acr_values)\b/.test(fs.readFileSync(path.join(__dirname, `../../cloudflare/org/${f}.mjs`), 'utf8'))) },   // the claims that would say how the person signed in: none is read
    'sso-no-more': { spec: [['434-org-sso-linking.cjs', 'a colleague nobody has invited is told so'], ['434-org-sso-linking.cjs', 'signing in lets no device into the team by itself'], ['434-org-sso-linking.cjs', 'the primary admin signs in with the company on a device the team knows, and not on a new one']] },
    'sso-saml': { code: [['js/org/saml-ui.js', /Auth0 receives their email address, name and account identifier\./], [SUBS, /data-p="subs-auth0"/]], spec: [['450-org-auth0-config.cjs', 'nor with a tenant outside the European Union'], ['454-org-auth0-whole.cjs', 'one code, let in by the admin, in']] },
    'sso-provider': { spec: [['434-org-sso-linking.cjs', 'signing in lets no device into the team by itself: a new one still asks, and an admin answers'], ['431-org-sso-config.cjs', 'the team cannot go back to letting devices in by itself (sso-strict)']] },

    'device-keys': { code: [[PRIV, /A new device gets those keys from a teammate's device, never from the server/]] },
    'limit-auto': limit(2),
    'device-strict': { code: [[SEC, /Admin devices are never let in automatically/]], spec: [['431-org-sso-config.cjs', 'nothing is saved while the team lets new devices in by itself (strict-needed)'], ['443-org-scim-lockout.cjs', 'automatic admission cannot be turned on while the token stands'], ['132-org-worker.cjs', 'second device waits for the admin (`strict`)']] },
    'limit-device': limit(5),
    'device-lost': { code: [[PRIV, /Someone who copies a device's storage can try every short PIN quickly, so a lost device should be removed from the team at once/]] },

    'leave-remove': { spec: [['132-org-worker.cjs', 'with keys the removed member was never sent']] },
    'leave-list': { spec: [['442-org-scim-waiting.cjs', 'switched off at the provider: a member at a proven domain is held'], ['442-org-scim-waiting.cjs', 'an admin is never locked out'], ['442-org-scim-waiting.cjs', 'at a proven domain is told of, never locked out'], ['442-org-scim-waiting.cjs', 'a member at a domain the team has not proven is told of, not held']] },
    'leave-sso': { spec: [['431-org-sso-config.cjs', 'and it lets nobody in: no link, no hand-back']] },
    'limit-removed': limit(3),
    'limit-hostile': limit(4),

    'limit-order': limit(6),
    unpaid: { num: [[/deleted (\d+) days later/, M.proto.BILLING.readonlyDays], [/the last (\d+) days/, M.proto.BILLING.lastWeekDays]], spec: [['132-org-worker.cjs', 'while everything can still be read']] },
    'not-us': { code: [[PRIV, /The keys that open it stay on those devices\. Vdex's server never has them, so we cannot read any of it/], [SEC, /so admin rights and the admin's own pages are never exposed this way/]] },
    'limit-lost': limit(7),
    'sso-down': { spec: [['435-org-sso-only.cjs', 'the primary admin signs in with an emailed code and turns it off']] },

    where: { code: [[PRIV, /A team's files are kept in Cloudflare's European Union jurisdiction/], [PRIV, /A team's server storage is kept in that jurisdiction too/], ['cloudflare/wrangler.jsonc', /"bucket_name": "vdex-org-files", "jurisdiction": "eu"/]] },
    others: { num: [[/at least (\d+) days/, 30]], code: [[SUBS, /at least 30 days before adding or replacing a sub-processor/], [SUBS, /own identity provider[^<]*not our sub-processor/]] },
    logs: { num: [[/for (\d+) days/, 7]], code: [[PRIV, /Cloudflare keeps them for 7 days/], [PRIV, /It never writes an address, a sign-in code, a token, a key, a record or a message/]], spec: [['132-org-worker.cjs', 'never an address, a token, a code or anything sealed']] },
    agreement: { code: [['org-terms.html', /<h2 id="dpa">Annex: data processing agreement/]] },
    contact: { code: [[SEC, /email support@crowmade\.app/]] },
    questions: { code: [[SEC, /support@crowmade\.app/]] },
  }),
};
