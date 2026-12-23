// What org-saml-setup.html says, tied to where it is true (B6, Part F). As scim.cjs beside it, which says what each member is, and:
//   why, save        every reason a sign-in or a test can fail for, and every reason of a refused save: the row (data-f) under
//                    "Troubleshooting for admins" that answers it. The row quotes the app's own words for that reason
const UI = 'js/org/saml-ui.js', SSO = 'js/org/sso.js', A0 = 'cloudflare/org/auth0.mjs', PRIV = 'org-privacy.html', SUBS = 'org-subprocessors.html';
const M1 = '450-org-auth0-config.cjs', M2 = '451-org-auth0-signin.cjs', M3 = '452-org-auth0-screens.cjs', M4 = '453-org-auth0-member.cjs', M5 = '454-org-auth0-whole.cjs', LINK = '434-org-sso-linking.cjs', ADM = '439-org-sso-admin.cjs';
const refused = async (f, why) => { try { await f(); return false; } catch (e) { return e.why === why; } };
const each = (whys, id) => whys.split(' ').map(w => [w, id]);

module.exports = {
  page: 'org-saml-setup.html',
  sections: ['what', 'passes', 'need', 'steps', 'test', 'certificate', 'length', 'leaves', 'ends', 'trouble'],
  tried: { steps: null },
  modules: { proto: 'js/org/proto.js', saml: 'js/org/saml.js', auth0: A0, oidc: 'cloudflare/org/oidc.mjs' },
  facts: M => {
    const { SAML, readCert, cleanSaml } = M.saml, { SESSION, SSO: LIMITS } = M.proto;
    const options = M.auth0.optionsFrom({ tenant: 'x', signin: 'x.example' }, 'vdex-1', { signIn: 'https://login.acme.example/saml', cert: 'AAAA', bind: 'redirect' });
    return {
      kinds: { code: [[SSO, /hint: 'OneLogin, JumpCloud, Ping, AD FS and others'/]], run: async () => LIMITS.providers.includes('auth0') },
      // (all four say so of themselves: developers.onelogin.com/openid-connect, jumpcloud.com/support/sso-with-oidc,
      // docs.pingidentity.com/pingone/applications/p1_edit_application_oidc.html and Microsoft's "AD FS OpenID Connect/OAuth concepts")
      both: { num: [[/OneLogin, JumpCloud, Ping and AD FS offer both/, []]], code: [[UI, /If your provider offers OpenID Connect, choose Another \(OpenID Connect\)\./]] },
      // what it does
      easier: { code: [[UI, /It is quicker to set up, and your people’s details go to one company fewer\./]], spec: [[M3, 'chosen: the easier ways first, then who Auth0 is, what it receives and where']] },
      'own-rules': { run: async () => !/\bamr\b|\bacr\b/.test(String(M.oidc.checkClaims)) },
      'from-vdex': { code: [[UI, /People start from Vdex, not from the icon\./]], run: async () => options.idpinitiated.enabled === false },
      'nobody-added': { spec: [[LINK, 'a colleague nobody has invited is told so'], [M5, 'one code, let in by the admin, in']] },
      'first-code': { spec: [[M2, 'a code to their address once, and never again']] },
      proven: { spec: [[M1, 'a team with no domain proven cannot save it']], code: [[UI, /not at a domain your team has proven/]] },
      // Auth0
      auth0: { code: [[UI, /, in the European Union, to talk to your company’s sign-in\. Each time someone signs in, Auth0 receives their email address, name and account identifier\./]], spec: [[M1, 'nor with a tenant outside the European Union']] },
      'auth0-gone': { run: async () => SAML.forgetMin === 10 && SAML.forget === true, code: [[PRIV, /Auth0's own records of sign-ins last a little longer/]], spec: [[M5, 'what Auth0 noted of them is deleted there ten minutes later']] },
      'auth0-blind': { spec: [[M1, 'nothing of who the customer is: only the made-up name, the sign-in address and the certificate']] },
      'sees-both': { spec: [[M4, 'the company\'s own address is where they sign in, and the one they pass is named as what it is']] },
      listed: { code: [[SUBS, /data-p="subs-auth0"/], [PRIV, /id="server"/], [PRIV, /data-p="c-saml"/]] },
      // what you need
      'need-ent': { spec: [[M3, 'without Enterprise: the link can be read again and the old certificate put back, and nothing else']] },
      'need-first': { code: [[UI, /strict \? 'Company sign-in needs an admin to let each new device in\. Turn that on first\.' : 'Prove a domain first\.'/]] },
      'nameid-same': { code: [[UI, /Name ID: something that never changes for a person, such as their employee or user ID\. Not one made afresh each time \(transient\)\./]], run: async () => /nameidentifier$/.test(options.user_id_attribute), spec: [[M2, 'a provider that gives the same person another identifier is found out']] },
      'email-attr': { code: [[UI, /Add an attribute called email with the person’s work email address\./]], run: async () => options.fieldsMap.email[0] === 'email' },
      signed: { code: [[UI, /Sign the assertion, with SHA-256\. Do not encrypt it\./]] },
      strong: { num: [[/that is (\d+) bits/, 2048]], spec: [[M3, '…of one less']] },
      // setting it up
      'copy-only': { spec: [[M1, 'its two addresses follow from it alone']] },
      choose: { spec: [[M3, 'offered, it is the last choice'], [M3, 'nothing is made before the press']] },
      'two-addresses': { spec: [[M3, 'Use SAML: both addresses, whole, with their other names, and the five things to do there']] },
      'names-acs': { code: [[UI, /'Also called: ACS URL, Assertion Consumer Service, Reply URL, Single sign-on URL, Recipient, Destination\.'/]] },
      'names-entity': { code: [[UI, /'Also called: Entity ID, Audience, Audience URI, Identifier, Service provider ID\.'/]] },
      extras: { spec: [[M3, 'certificate waits for step two, and the start address is Vdex\'s own']] },
      'send-steps': { spec: [[M3, 'the steps for somebody else hold both, all five steps and what to send back']] },
      ways: { code: [[UI, /'Your provider now gives you its details\. How\?'/]] },
      'way-link': { run: async () => (await refused(() => cleanSaml({ url: 'http://login.acme.example/m' }), 'saml-url')) && (await refused(() => cleanSaml({ url: 'https://adfs.acme.internal/m' }), 'saml-url')), spec: [[M1, 'saved from a link: the server read it']] },
      'way-file': { spec: [[M3, 'a metadata file is read on the device'], [M3, 'never the file; it may take two minutes']] },
      'way-boxes': { code: [[UI, /box\('signIn', 'Sign-in address'/], [UI, /file\('cert', 'Or choose its file'/]] },
      'no-key': { run: async () => refused(() => readCert('-----BEGIN PRIVATE KEY-----'), 'saml-key'), spec: [[M3, 'a private key is said for what it is, and its box is emptied'], [M3, 'it is sent nowhere and kept nowhere']] },
      saves: { spec: [[M3, 'that it can take half a minute'], [M3, 'saved: where people sign in and until when, and the test is next']] },
      'two-certs': { spec: [[M1, 'took the certificate that lasts longest'], [M3, 'a link with two certificates: the other is chosen']] },
      'then-test': { spec: [[M3, 'and the test is next']] },
      'kept-14': { num: [[/kept for (\d+) days/, SAML.draftDays]], spec: [[M1, 'saved and never turned on: gone after fourteen days'], [M3, 'Forget this setup asks first']] },
      'three-a-day': { run: async () => SAML.newPerDay === 3, spec: [[M1, 'a team\'s fourth new setup in a day waits for tomorrow']] },
      // the test
      'own-button': { code: [[UI, /Start from Test it, not from your provider’s own test button\./]] },
      twice: { spec: [[M2, 'a new SAML setup is tested twice'], [M2, 'the second, as the same person with the same account, is the other half']] },
      'test-day': { code: [['cloudflare/org/ssosetup.mjs', /const TESTED_FOR = DAY/]], spec: [['431-org-sso-config.cjs', 'a test is good for a day']] },
      tell: { code: [[SSO, /copy\(TELL, 'Text'\)/]] },
      only: { spec: [[ADM, 'and who has not']] },
      // a new certificate
      'cert-one': { spec: [[M3, 'New certificate: that only one works at a time and what that means']] },
      'cert-in': { spec: [[M3, 'the link read again with nothing new there'], [M3, 'with no link saved there is none to read again']] },
      'cert-test': { spec: [[M3, 'tested once, in one trip, that is over']] },
      'cert-code': { spec: [[M2, 'another certificate: whoever comes with it shows once more that they read their own mail']] },
      'cert-link': { spec: [[M5, 'the metadata address read again: they are in at once without a code'], [M5, 'another certificate at a metadata address that is not the company\'s own: taken, but whoever comes with it is asked for the code']] },
      'cert-paused': { spec: [[M5, 'a new certificate pauses it until somebody has got in with it']] },
      'cert-back': { num: [[/works for (\d+) days/, SAML.backDays]], spec: [[M1, 'after seven days the certificate from before can be put back no longer']] },
      'cert-warn': { num: [[/primary admin (\d+), (\d+) and (\d+) days/, SAML.warnDays]], spec: [[M1, 'thirty days before a certificate runs out the primary admin is told, once']] },
      // the length
      length: { num: [[/chooses (\d+), (\d+) or (\d+) days/, SESSION.days]], code: [[UI, /so the time counts from each time they sign in to Vdex\./]] },
      'asked-again': { spec: [[M2, 'Auth0\'s own session signs nobody in: the company is asked again']] },
      'no-claim': { run: async () => !JSON.stringify(options).includes(SESSION.claim), spec: [[M3, 'with nothing said of a sign-in length the company would send']] },
      // leaving, moving, the end
      leaves: { spec: [[LINK, 'somebody removed between their company\'s answer and Vdex is not let in, and their link is gone']] },
      'never-reuse': { spec: [[LINK, 'an address the company has given to another account does not carry the first one\'s place over']] },
      move: { spec: [[M3, 'a second setup beside the one in use, with addresses of its own'], [M3, 'turned on in its place: everyone does the first sign-in again']] },
      remove: { spec: [[M5, 'removed: nothing of it is left at Auth0'], [M3, 'Remove says that new addresses come with setting it up again']] },
      lapse: { num: [[/For (\d+) days/, 30]], code: [['cloudflare/org/billing.mjs', /lateGrace\(\) \(30 days\)/]], spec: [[M1, 'Enterprise over: no setup and no certificate from an admin; what the company publishes where it always has is still taken, and the old one can be put back']] },
      // troubleshooting
      members: { spec: [[M4, 'what a member reads when their company\'s SAML provider gets it wrong']] },
      ...Object.fromEntries(['t-name', 't-audience', 't-certificate', 't-started', 't-email', 't-denied', 't-domain', 't-others', 't-ours'].map(id => [id, { spec: [[M3, 'every reason of a test but the ones that say nothing exact']] }])),
      't-none': { spec: [[M3, 'came back with nothing: which address to check, by its name here']] },
      't-down': { spec: [[M2, 'Auth0 not answering is not the company\'s']] },
      ...Object.fromEntries(['s-page', 's-app', 's-ours', 's-address', 's-large', 's-xml', 's-cert', 's-refused', 's-full'].map(id => [id, { spec: [[M3, 'every reason of a refused save has its words']] }])),
      's-unreachable': { spec: [[M3, 'one the server finds a web page at, or cannot read, is said under the box too']] },
      's-weak': { num: [[/RSA with (\d+) bits/, 2048]], spec: [[M3, '…of one less']] },
      's-back': { run: async () => SAML.backDays === 7, spec: [[M1, 'and not after its seven days']] },
    };
  },
  why: Object.fromEntries([
    ...each('saml-name', 't-name'), ...each('saml-audience', 't-audience'), ...each('saml-certificate', 't-certificate'), ...each('saml-started', 't-started'), ...each('email email-unverified', 't-email'),
    ...each('denied', 't-denied'), ...each('domain', 't-domain'), ...each('none', 't-none'), ...each('unreachable', 't-down'), ...each('provider-error code exchange userinfo tenant personal-tenant hd state used guest', 't-others'),
    ...each('setup issuer provider-kind client org discovery-issuer discovery-origin discovery-support mix-up token alg kid signature iss aud azp exp iat nonce sub other-company auth-time-missing auth-time-old auth-time-future client-refused', 't-ours'),
    ...each('expired off changed', 'app'),
  ]),
  save: Object.fromEntries([
    ...each('saml-page', 's-page'), ...each('saml-app', 's-app'), ...each('saml-ours', 's-ours'), ...each('saml-url', 's-address'), ...each('unreachable', 's-unreachable'), ...each('saml-large', 's-large'), ...each('saml-xml', 's-xml'),
    ...each('saml-cert', 's-cert'), ...each('saml-weak', 's-weak'), ...each('saml-key', 'no-key'), ...each('saml-refused', 's-refused'), ...each('saml-down', 't-down'), ...each('saml-full', 's-full'), ...each('saml-day', 'three-a-day'), ...each('saml-back', 's-back'),
  ]),
  provider: [],   // (no provider's own labels: each names these things its own way)
};
