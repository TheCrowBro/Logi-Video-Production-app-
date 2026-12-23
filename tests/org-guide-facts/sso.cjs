// What org-sso-setup.html says, and where each thing it says comes from. Data only: the specs of the guides read it.
//
//   page, sections   the file, and the ids of its sections. An id never changes once the page is published: providers and
//                    Vdex's own screens link to it
//   tried            per provider section, the day somebody followed it on a real account ('2027-01-12'), or null: not yet.
//                    A section is published only with its day, which the page then prints
//   CATALOGUE        'none' | 'review' | 'listed': whether Vdex is in Okta's app catalogue, and so what the page may say of it
//   facts(M)         id → what stands behind every element of the page with that data-f ("-" on the page: nothing is
//                    promised there). M: what `modules` names, each import()ed from its file.
//                    Each has at least one of
//       code: [[file, /words/], …]            the words are in that file
//       num:  [[/words with groups/, value]]  the page's own words there; the groups are the value (a list: one for each; []:
//                                             no groups, and the words themselves have to be there: a step that is easily left out)
//       run:  async () => true                asked of the real module
//       spec: [[spec file, 'words'], …]       words of the name of a check in that spec, which proves it
//   why              every reason of cloudflare/org/oidc.mjs WHY, and the three a test adds: the row (data-f) under
//                    "Troubleshooting for admins" that answers it, or 'app' where only the app says it
//   provider         the labels of the providers' own screens: which section, and the page of theirs each was read on
const SSO = 'js/org/sso.js', DOM = 'js/org/domains.js', CO = 'js/org/company.js', WORDS = 'js/org/company-words.js', FIRST = 'js/org/first-use.js';
const OIDC = 'cloudflare/org/oidc.mjs', SETUP = 'cloudflare/org/ssosetup.mjs', POLICY = 'cloudflare/org/policy.mjs', BILL = 'cloudflare/org/billing.mjs';
const S = { domain: '430-org-domain-proof.cjs', config: '431-org-sso-config.cjs', flow: '432-org-sso-flow.cjs', token: '433-org-sso-idtoken.cjs', link: '434-org-sso-linking.cjs', only: '435-org-sso-only.cjs', session: '436-org-sso-session.cjs', screens: '437-org-sso-screens.cjs', older: '438-org-sso-older.cjs', admin: '439-org-sso-admin.cjs', person: '446-org-scim-person.cjs', whole: '447-org-scim-whole.cjs' };
const refused = async (f, why) => { try { await f(); return false; } catch (e) { return e.why === why; } };
const GUID = '1234abcd-12ab-34cd-56ef-1234567890ab';

const facts = ({ proto, oidc, name }) => {
  const { DOMAIN, SESSION, SSO: LIMITS } = proto, setup = v => oidc.cleanSetup({ clientId: 'client', ...v }, { isProvenDomain: d => d === 'acme.example' });
  return {
    kinds: { run: async () => ['okta', 'entra', 'google', 'oidc'].every(p => LIMITS.providers.includes(p)), spec: [[S.config, 'without Enterprise nothing is drafted, saved, tested or turned on']] },
    // what it does
    'own-rules': { code: [[OIDC, /export async function checkClaims/]], run: async () => !/\bamr\b|\bacr\b/.test(String(oidc.checkClaims)) },
    'g-exact': { run: async () => name.cleanDomain('mail.acme.example') === 'mail.acme.example', spec: [[S.domain, 'an address exactly at a proven domain, never at a name under it']] },
    'nobody-added': { spec: [[S.link, 'a colleague nobody has invited is told so'], [S.link, 'and ask to join, which an admin answers']] },
    'no-device-in': { spec: [[S.link, 'signing in lets no device into the team by itself: a new one still asks, and an admin answers']] },
    'first-code': { spec: [[S.flow, 'the first time a code is asked for'], [S.flow, 'and the next time no code is asked for']] },
    'primary-code': { spec: [[S.link, 'the primary admin signs in with the company on a device the team knows, and not on a new one']] },
    'on-signs-nobody-out': { spec: [[S.older, 'company sign-in set up, with emailed codes as well: the older device goes on as before'], [S.older, 'and signs in again with an emailed code, though its company could']] },
    'closed-account': { spec: [[S.session, 'an account the company has closed: Vdex works to the end of the session'], [S.session, 'an emailed code keeps the team\'s own length there']] },
    // what you need
    'need-ent': { spec: [[S.config, 'the setup is an admin\'s alone'], [S.config, 'without Enterprise nothing is drafted, saved, tested or turned on']] },
    'need-strict': { code: [[SSO, /btn\('Turn that on', 'strict'/]], spec: [[S.config, 'nothing is saved while the team lets new devices in by itself'], [S.config, 'while company sign-in is on, a team cannot go back to letting new devices in by itself']] },
    mailboxes: { num: [[/(\w+)@, (\w+)@, (\w+)@, (\w+)@, (\w+)@ or (\w+)@ that domain/, DOMAIN.mailBoxes]], spec: [[S.domain, 'a code goes only to one of the fixed mailboxes']] },
    'per-team': { num: [[/Up to (\d+) email domains/, DOMAIN.perTeam]], spec: [[S.domain, 'a team has at most ten domains']] },
    site: { run: async () => oidc.redirectUri('0'.repeat(32)).startsWith('https://vdex.crowmade.app/') },
    'one-redirect': { code: [[SSO, /'Nothing to set up at Google\./]], spec: [[S.token, 'each setup has a redirect address of its own, new each time']] },
    // what Vdex receives and keeps
    scope: { code: [[OIDC, /q\('scope', 'openid email profile'\)/]] },
    takes: { code: [[OIDC, /return \{ iss: setup\.issuer, sub: c\.sub, email: who\.email, domain: who\.domain, aat, days: sessionClaim\(c\[SESSION\.claim\]\) \};/]] },
    links: { spec: [[S.flow, 'the address and the provider\'s own id for a person are kept nowhere in the clear']] },
    'secret-sealed': { spec: [[S.config, 'the secret is kept sealed, and is in no answer']] },
    // before "company sign-in only"
    'only-covers': { spec: [[S.only, 'a member\'s emailed code from before it is refused at every door'], [S.only, 'and there is no other way in than a company\'s']] },
    'only-primary': { spec: [[S.only, 'with the company\'s sign-in broken, the primary admin signs in with an emailed code and turns it off']] },
    'only-signs-out': { spec: [[S.only, 'the open sockets of the people it covers are closed as it is turned on'], [S.only, 'signed in with the company, the same device has every door open again'], [S.only, 'the sockets of everybody it does not cover stay open']] },
    'only-hour': { code: [[SSO, /it must have worked on this device in the last hour/]], run: async () => LIMITS.recentMin === 60, spec: [[S.only, 'nor by an admin on whose device company sign-in has not worked']] },
    'only-old': { spec: [[S.older, 'asked for once more, the email has no code and says to sign in with the company and to update Vdex']] },
    'only-google': { spec: [[S.only, 'with Google it covers the people at the domain the setup names, and not those at another the team has proven']] },
    'only-more': { spec: [[S.admin, 'a domain added while company sign-in only is on: before it is proven it says whom that takes in'], [S.admin, 'the emailed code asks before it is used'], [S.admin, 'and so does Check']] },
    'only-not': { spec: [[S.only, 'the primary admin, a freelancer, a guest, a person at another domain and one at a name under the domain keep emailed codes'], [S.only, 'an address with an international domain in its own letters']] },
    'only-off': { code: [[POLICY, /Turning it off, and the length, need nothing but an admin/]], spec: [[S.only, 'without Enterprise, a live setup or a proven domain it is paused']] },
    'only-carry-on': { spec: [[S.session, 'an account the company has closed: Vdex works to the end of the session']] },
    // steps for everyone
    callback: { run: async () => oidc.redirectUri('0'.repeat(32)).startsWith('https://vdex.crowmade.app/org/') },
    'shows-steps': { spec: [[S.admin, 'each provider has its numbered steps with a redirect address of its own, before the boxes']] },
    'send-steps': { spec: [[S.admin, 'Send these steps to someone: the steps, the redirect address and what to bring back']] },
    'add-domain': { num: [[/after the @, and choose Add\. Then prove it/, []]], code: [[DOM, /'data-dom': 'add' \}, 'Add'\)/]], spec: [[S.domain, 'the code proves the domain, for a year']] },
    'dns-better': { code: [[DOM, /A DNS record does not run out\./]] },
    'dns-record': { code: [[DOM, /then type only _vdex-challenge\./]], run: async () => name.recordName('acme.example') === '_vdex-challenge.acme.example' },
    'dns-stays': { num: [[/every (\d+) days\. If it is missing for (\d+) days/, [DOMAIN.recheckDays, DOMAIN.lapseDays]]], spec: [[S.domain, 'missing for 14 days: no longer proven']] },
    'mail-code': { num: [[/at most (\d+) codes a day/, DOMAIN.mailsDay]], spec: [[S.domain, 'a code is good for 15 minutes']] },
    'mail-year': { num: [[/reminds your team (\d+) days, (\d+) days and (\d+) day before/, DOMAIN.warnDays]], run: async () => DOMAIN.mailYears === 1, spec: [[S.domain, 'the code proves the domain, for a year']] },
    displaced: { num: [[/becomes theirs (\d+) days after/, DOMAIN.displaceDays]], spec: [[S.domain, 'a holder that proves it by DNS within the seven days keeps it']] },
    // Okta
    'okta-verified': { code: [[OIDC, /at\.email_verified !== true\) no\('email-unverified'\)/]] },
    'sp-only': { spec: [[S.flow, 'a state this server did not make, one changed, one for another team']] },
    'okta-not': { spec: [[S.link, 'a colleague nobody has invited is told so']] },
    'okta-secret': { code: [[OIDC, /const AUTH = \{ okta: 'basic'/]] },
    'okta-address': { run: async () => (await setup({ provider: 'okta', issuer: 'https://acme.okta.com' })).issuer === 'https://acme.okta.com' && (await setup({ provider: 'okta', issuer: 'https://acme.okta.com/oauth2/staff' })).issuer === 'https://acme.okta.com/oauth2/staff', code: [[SSO, /'https:\/\/' \+ t\)\.replace\(/]] },
    // Entra
    'entra-name': { code: [[OIDC, /else \{ who = addressOf\(c\.preferred_username\)/]], spec: [[S.link, 'invited, they sign in, are in no team yet, and see the invitation']] },
    'entra-tenant': { run: async () => (await refused(() => setup({ provider: 'entra', tenant: 'common' }), 'tenant')) && (await refused(() => setup({ provider: 'entra', tenant: 'organizations' }), 'tenant')) && (await setup({ provider: 'entra', tenant: GUID })).tenant === GUID },
    'entra-who': { num: [[/to Yes, and choose Save\..*and choose Assign\. After this people cannot give consent themselves, so an administrator has to/, []]], code: [[SSO, /Check that you are given the Vdex app there\./]] },
    'entra-claims': { num: [[/Tick these two, then choose Add/, []]], code: [[SSO, /optional claims to the ID token: auth_time and acct/]] },
    'entra-auth-time': { code: [[OIDC, /else if \(maxAge !== null\) no\('auth-time-missing'\)/]] },
    'entra-acct': { code: [[OIDC, /String\(c\.acct\) === '1'\) no\('guest'\)/]] },
    'entra-manifest': { num: [[/and choose Save\./, []]], code: [[OIDC, /String\(c\.acct\) === '1'/], [OIDC, /has\(c, 'auth_time'\)/]] },
    'entra-ends': { num: [[/from (\d+) days before/, 30]], code: [[SSO, /SOON = 30 \* DAY/]], spec: [[S.admin, 'the day its secret runs out is on the Notices card']] },
    // Google
    'google-domain': { run: async () => (await setup({ provider: 'google', hd: 'acme.example' })).hd === 'acme.example' && (await refused(() => setup({ provider: 'google', hd: 'other.example' }), 'hd')), spec: [[S.admin, 'Google: nothing to set up there, only the domain to choose']] },
    'google-allow': { num: [[/then Continue\. Choose Limited .*go on to Finish/, []]], code: [[OIDC, /q\('scope', 'openid email profile'\)/]] },   // (nothing but who the person is: Limited is enough)
    'google-only': { code: [[OIDC, /c\.hd\.toLowerCase\(\) !== setup\.hd\)\) no\('other-company'\)/]] },
    'google-counts': { spec: [[S.token, 'Google cannot be asked to sign a person in again']] },
    // another provider
    'oidc-flow': { spec: [[S.token, 'a provider without codes, PKCE S256, a signature Vdex reads or a client secret it can send is refused']] },
    'saml-instead': { code: [[SSO, /auth0: \{ name: 'Another provider \(SAML\)'/], [SSO, /k !== 'auth0' \|\| got\.saml/]] },
    'oidc-secret': { code: [[OIDC, /if \(!ways\.includes\('client_secret_' \+ auth\)\) no\('discovery-support'\)/]], run: async () => ['basic', 'post'].every(a => String(oidc.discover).includes(`'${a}'`)) },
    'oidc-algs': { code: [[OIDC, /RS256: \{ kty: 'RSA'/], [OIDC, /PS256: \{ kty: 'RSA'/], [OIDC, /ES256: \{ kty: 'EC'/], [OIDC, /if \(!text\(head\.kid, 512\)\) no\('kid'\)/]], num: [[/at least (\d+) bits/, 2048]], spec: [[S.token, 'a key for sealing, for another algorithm or shorter than 2048 bits makes no signature']] },
    'oidc-discovery': { code: [[OIDC, /\+ '\/\.well-known\/openid-configuration'/]] },
    'oidc-origin': { spec: [[S.token, 'the token endpoint, the keys and the authorize page must be on the issuer\'s own origin'], [S.token, 'userinfo must be there too, where Vdex may ask it']] },
    'oidc-reach': { num: [[/within (\d+) seconds/, 5]], code: [[OIDC, /limit\('ssoMs', 5000\)/]], run: async () => (await refused(() => setup({ provider: 'oidc', issuer: 'https://login.acme.internal' }), 'issuer')) && (await refused(() => setup({ provider: 'oidc', issuer: 'https://login.acme.local' }), 'issuer')) && (await refused(() => setup({ provider: 'oidc', issuer: 'http://login.acme.example' }), 'issuer')), spec: [[S.token, 'a redirect is not followed']] },
    'oidc-email': { code: [[OIDC, /at\.email_verified !== true\) no\('email-unverified'\)/]] },
    'oidc-auth-time': { code: [[OIDC, /q\('max_age', String\(maxAge\)\)/], [OIDC, /no\('auth-time-missing'\)/]] },
    'oidc-clock': { num: [[/within (\d+) minutes/, LIMITS.skewSec / 60]], code: [[OIDC, /skew = SSO\.skewSec/]] },
    'oidc-issuer': { run: async () => (await setup({ provider: 'oidc', issuer: 'https://login.acme.example/' })).issuer === 'https://login.acme.example/' && (await setup({ provider: 'oidc', issuer: 'https://login.acme.example' })).issuer === 'https://login.acme.example', spec: [[S.token, 'discovery must name exactly the issuer it was asked as']] },
    'oidc-named': { run: async () => (await refused(() => setup({ provider: 'oidc', issuer: 'https://accounts.google.com' }), 'provider-kind')) && (await refused(() => setup({ provider: 'oidc', issuer: `https://login.microsoftonline.com/${GUID}/v2.0` }), 'provider-kind')) },
    // test, on, tell
    'need-test': { spec: [[S.config, 'it cannot be turned on before a test'], [S.config, 'and it lets nobody in: no link, no hand-back']] },
    'test-day': { code: [[SETUP, /const TESTED_FOR = DAY/]], spec: [[S.config, 'a test is good for a day'], [S.config, 'a draft saved again while its test is on its way has not been tested by it']] },
    'on-mail': { spec: [[S.config, 'the primary admin is told by email'], [S.config, 'and it is turned off: the setup is a draft, still tested, and the primary admin is told']] },
    tell: { code: [[SSO, /copy\(TELL, 'Text'\)/]] },
    'people-who': { spec: [[S.admin, 'People: how many have used it, and who has, since when'], [S.admin, 'and who has not']] },
    // the length
    length: { num: [[/chooses (\d+), (\d+) or (\d+) days\. It is (\d+) unless/, [...SESSION.days, SESSION.dflt]]], spec: [[S.session, 'an emailed code keeps the team\'s own length there']] },
    'length-kept': { spec: [[S.older, 'the older device is signed out, and says so; its copy and the change that waits are kept'], [S.older, 'and what waited is sent']] },
    'length-recent': { spec: [[S.session, 'people are asked to have signed in at their company within half the shortest session there']] },
    claim: { num: [[/called (\w+) in the ID token, a whole number from (\d+) to (\d+)/, [SESSION.claim, 1, SESSION.claimMax]]], run: async () => [1, 14, '14', 30].every(v => oidc.sessionClaim(v) === Number(v)) && [0, 31, 2.5, '8h', null].every(v => oidc.sessionClaim(v) === null), spec: [[S.session, '0, 31, 2.5 and a word are no length']] },
    // renewing
    'renew-lockout': { spec: [[S.config, 'a provider that no longer takes the secret: the admins see it at once'], [S.config, 'a client id or secret typed by an admin is refused']] },
    'renew-same': { spec: [[S.config, 'a new secret for the same app is a draft with the same redirect address; the live setup is as it was'], [S.config, 'tested and turned on, it takes the live one\'s place, and everybody stays linked']] },
    'renew-other': { spec: [[S.config, 'and another app has a redirect address of its own'], [S.config, 'another provider beside a live one: tested and turned on, everybody links again']] },
    // leaving
    'remove-now': { spec: [[S.link, 'somebody removed between their company\'s answer and Vdex is not let in, and their link is gone']] },
    'gone-link': { spec: [[S.link, 'an address the company has given to another account does not carry the first one\'s place over'], [S.link, 'a person removed, or whose invitation is taken back, is no longer linked']] },
    'staff-list': { spec: [[S.whole, 'Entra removes them: the admin has a notice, by name'], [S.whole, 'their device is signed out and says why']] },
    // Enterprise ends
    'ends-works': { spec: [[S.config, 'once Enterprise is over nothing is changed or tested'], [S.config, 'people go on signing in']] },
    'ends-grace': { num: [[/For (\d+) days/, 30]], code: [[BILL, /lateGrace\(\) \(30 days\)/], [BILL, /dayAfter\(from \+ lateGrace\(\)\)/]], spec: [[S.admin, 'in the 30 days after it: carries on, until when']] },
    'ends-after': { code: [['cloudflare/org/scim.mjs', /isEnterprise\(/]], spec: [[S.config, 'once Enterprise is over nothing is changed or tested']] },
    'ends-only': { spec: [[S.only, 'without Enterprise, a live setup or a proven domain it is paused, says which, and emailed codes work; with it back it holds again']] },
    'ends-may': { spec: [[S.config, 'but one person\'s link is taken away'], [S.config, 'and it is turned off: the setup is a draft'], [S.config, 'and removed: the setup and its secret']] },
    // someone cannot sign in
    'kept-here': { spec: [[S.older, 'its copy and the change that waits are kept']] },
    'lo-start': { code: [['js/org/account.js', /act\('Join a team'/]], spec: [[S.screens, 'joining: the button says Continue']] },
    'lo-none': { spec: [[S.screens, 'an address whose domain has no company sign-in: one press, and the emailed code as before'], [S.screens, 'a desktop app from before this has no way there']] },
    'lo-account': { code: [[WORDS, /ask the people who look after your company sign-in/]] },
    'lo-title': { code: [[CO, /const TITLE = 'Your sign-in did not finish'/]], spec: [[S.screens, 'refused at the company: said, with a way on and the emailed code']] },
    'lo-invite': { code: [[WORDS, /Ask your admin to invite exactly that address/]], spec: [[S.screens, 'an address nobody invited: which one, and Copy the address']] },
    'lo-other': { spec: [[S.screens, 'the company names another address than the one typed: said first'], [S.screens, 'an account at another domain: Use another account first']] },
    'lo-code': { code: [[CO, /Type it within 15 minutes of signing in with your company/]], run: async () => LIMITS.linkMin === 15, spec: [[S.link, 'a code works for 15 minutes']] },
    'lo-relink': { code: [[WORDS, /Ask an admin to unlink you: Team page, Company sign-in, People/]], spec: [[S.link, 'after an admin unlinks them, the new account is linked with a code to the address']] },
    'lo-held': { spec: [[S.person, 'a code from before it, typed after: refused in the same words, with Close and nothing else to try']] },
    'lo-primary': { spec: [[S.screens, 'own new device: an emailed code instead']] },
    'lo-desktop': { run: async () => LIMITS.flowMin === 10, spec: [[S.screens, 'the desktop app says that the company’s page opens in the web browser']] },
    'lo-iphone': { spec: [[S.screens, 'an iPhone app from before the sign-in window: how to update, and the emailed code meanwhile']] },
    'lo-clock': { code: [[WORDS, /Set the date and time to automatic, then try again/]] },
    'lo-down': { spec: [[S.screens, 'the emailed code is there at every step, and lets go of the trip']] },
    'we-cannot': { spec: [[S.domain, 'the owner\'s signed tool releases a domain'], [S.domain, 'and another team can prove them']] },
    // troubleshooting: a test
    't-refused': { spec: [[S.token, 'a wrong client secret is said as one (client-refused)']] },
    't-denied': { code: [[OIDC, /error === 'access_denied' \? 'denied'/]] },
    't-auth-time': { code: [[SSO, /'auth-time-missing': 'Your provider did not say when you signed in\./]] },
    't-old': { spec: [[S.admin, 'and the next test asks for a sign-in made now']] },
    't-email': { code: [[OIDC, /isProvenDomain\(who\.domain\)\) !== true\) no\('email-unverified'\)/]] },
    't-domain': { spec: [[S.config, 'somebody at another company\'s address does not pass it (why domain)']] },
    't-guest': { code: [[OIDC, /no\('guest'\)/], [OIDC, /no\('other-company'\)/]] },
    't-iss': { spec: [[S.token, 'an answer at another setup\'s address, or for a setup changed since, is refused before any code is sent']] },
    't-unreachable': { spec: [[S.token, 'a redirect is not followed, and a provider that is down, never answers, says too much or no JSON is `unreachable`']] },
    't-none': { code: [[SSO, /copy the address in step 2 again/]], spec: [[S.admin, 'and somebody who came back with nothing is told so']] },
    't-general': { spec: [[S.token, 'a key the provider took away, and a made-up kid, are refused']] },
    // troubleshooting: saving
    's-issuer': { spec: [[S.token, 'discovery must name exactly the issuer it was asked as']] },
    's-cannot': { spec: [[S.config, 'the provider\'s own document is read and must fit: its issuer, its addresses, a code flow with PKCE']] },
    's-client': { spec: [[S.token, 'an unknown provider, a missing client id and a client id with a space are refused']] },
    's-secret': { spec: [[S.config, 'for the same app the secret need not be typed again; for another app or issuer it must be']] },
  };
};

const row = (whys, id) => whys.split(' ').map(w => [w, id]);
const why = Object.fromEntries([
  ...row('client-refused', 't-refused'), ...row('denied', 't-denied'), ...row('auth-time-missing', 't-auth-time'), ...row('auth-time-old', 't-old'),
  ...row('email email-unverified', 't-email'), ...row('domain', 't-domain'), ...row('guest other-company', 't-guest'), ...row('iss mix-up', 't-iss'),
  ...row('unreachable', 't-unreachable'), ...row('none', 't-none'),
  ...row('provider-error code exchange userinfo token alg kid signature aud azp exp iat nonce sub auth-time-future', 't-general'),
  ...row('issuer discovery-issuer', 's-issuer'), ...row('discovery-origin discovery-support', 's-cannot'), ...row('provider-kind', 'oidc-named'),
  ...row('client', 's-client'), ...row('tenant personal-tenant', 'entra-tenant'), ...row('hd', 'google-domain'),
  ...row('expired off used state setup org changed', 'app'),   // (org: SAML's own setup)
]);

const READ = '2026-12-23', OKTA = 'https://help.okta.com/oie/en-us/content/topics/apps/apps_app_integration_wizard_oidc.htm';
const MS = 'https://learn.microsoft.com/en-us/entra/', GOOGLE = 'https://knowledge.workspace.google.com/admin/apps/control-which-apps-access-google-workspace-data';
const from = (part, source, labels) => labels.map(label => ({ part, label, source, read: READ }));

module.exports = {
  page: 'org-sso-setup.html',
  sections: ['what', 'need', 'keeps', 'rollout', 'before', 'start', 'okta', 'entra', 'google', 'oidc', 'test', 'length', 'renew', 'leaves', 'ends', 'locked-out', 'trouble'],
  tried: { okta: null, entra: null, google: null, oidc: null },
  CATALOGUE: 'none',
  modules: { proto: 'js/org/proto.js', oidc: 'cloudflare/org/oidc.mjs', name: 'js/org/domain-name.js' },
  facts, why,
  provider: [
    ...from('okta', OKTA, ['Applications and Resources', 'Applications', 'Create App Integration', 'Classic experience', 'OIDC - OpenID Connect', 'Web Application', 'Next', 'Sign-in redirect URIs', 'Assignments', 'Controlled access', 'Limit access to selected groups', 'Save', 'General', 'Client ID', 'Client authentication', 'Client secret', 'Client definition', 'Configure in Okta', 'Require DPoP header in token requests']),
    ...from('entra', MS + 'identity-platform/quickstart-register-app', ['Entra ID', 'App registrations', 'New registration', 'Supported account types', 'Single tenant only', 'Register', 'Overview', 'Application (client) ID', 'Directory (tenant) ID']),
    ...from('entra', MS + 'identity-platform/how-to-add-redirect-uri', ['Manage', 'Authentication', 'Redirect URI configuration', 'Add Redirect URI', 'Web', 'Configure']),
    ...from('entra', MS + 'identity-platform/how-to-add-credentials', ['Certificates & secrets', 'Client secrets', 'New client secret', 'Value']),
    ...from('entra', MS + 'identity-platform/optional-claims', ['Token configuration', 'Add optional claim', 'ID', 'Add', 'Manifest', 'Save']),
    ...from('entra', MS + 'identity/enterprise-apps/assign-user-or-group-access-portal', ['Enterprise apps', 'Properties', 'Assignment required?', 'Users and groups', 'Add user/group', 'Assign']),
    ...from('entra', MS + 'identity/enterprise-apps/configure-user-consent', ['API permissions']),
    ...from('entra', MS + 'identity/enterprise-apps/hide-application-from-user-portal', ['Visible to users?']),
    ...from('google', GOOGLE, ['Security', 'Access and data control', 'API controls', 'Manage App Access', 'Configure new app', 'Continue', 'Limited', 'Finish']),
  ],
};
