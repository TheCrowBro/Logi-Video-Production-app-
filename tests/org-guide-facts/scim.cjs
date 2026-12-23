// What org-scim-setup.html says, tied to where it is true (B6, Part F). Data only: a spec reads it. tests/run.mjs runs
// tests/specs alone.
//   page, sections   the page, and the ids of its headings (h2) in order. An id never changes once the page is published
//   tried            the day each provider's section was followed on a real account, or null
//   modules          the real modules `facts` is given, by name: M.<name> is import()ed from that file
//   facts(M)         { <data-f>: { code?, num?, run?, spec? } }, at least one of code, run and spec
//                      code  [[file, /words that must be in it/]]
//                      num   [[/words on the page with (groups)/, value or [values]]]: what the groups say, commas left out
//                            ([]: no groups, and the words themselves have to be there: a step that is easily left out)
//                      run   an async function that is true
//                      spec  [[spec file, words of the check in it that proves this]]
//   provider         the labels of a provider's own screens (data-by), with the page they were read on and the day
const path = require('path');
const { memoryStore, direct, okta, entra, TYPE } = require(path.resolve(__dirname, '../org-mock-scim.cjs'));
const UI = 'js/org/scim.js', SRV = 'cloudflare/org/scim.mjs', PRO = 'cloudflare/org/scim-proto.mjs', TELL = 'cloudflare/org/scimtell.mjs', PRIV = 'org-privacy.html';
const S0 = '440-org-scim-auth.cjs', S1 = '441-org-scim-users.cjs', S2 = '442-org-scim-waiting.cjs', S3 = '443-org-scim-lockout.cjs', S4 = '444-org-scim-screens.cjs', S5 = '445-org-scim-runscope.cjs', S6 = '446-org-scim-person.cjs', S7 = '447-org-scim-whole.cjs';
const DAY = 86400e3, ada = { userName: 'ada@acme.example', givenName: 'Ada', familyName: 'Reed', externalId: '00u1' };
const OKTA = 'https://help.okta.com/oie/en-us/content/topics/apps/apps_app_integration_wizard_scim.htm', SWA = 'https://help.okta.com/oie/en-us/content/topics/apps/apps_app_integration_wizard_swa.htm', OKTA_DEV = 'https://developer.okta.com/docs/guides/scim-provisioning-integration-connect/main/';
const MS = 'https://learn.microsoft.com/en-us/entra/identity/app-provisioning/', MS_SCIM = MS + 'use-scim-to-provision-users-and-groups', MS_HOW = MS + 'how-provisioning-works';
const read = '2026-12-23', from = (part, source, labels) => labels.map(label => ({ part, label, source, read }));

module.exports = {
  page: 'org-scim-setup.html',
  sections: ['happens', 'need', 'roll-out', 'token', 'okta', 'entra', 'other', 'rehearse', 'leaver', 'fields', 'keeps', 'change', 'trouble'],
  tried: { okta: null, entra: null, other: null },
  modules: { proto: 'js/org/proto.js', scim: PRO },
  facts: M => {
    const world = () => { const store = memoryStore(), send = direct(M.scim, store); return { store, send, ask: (method, at, body) => send(method, at, body === undefined ? {} : { type: TYPE, body: JSON.stringify(body) }) }; };
    const person = async body => { const w = world(), r = await w.ask('POST', '/Users', body); return { status: r.status, kept: [...w.store.rows.values()][0], address: (w.store.log[0] || {}).address, ...w, first: r.body }; };
    const status = async (method, at, body) => (await world().ask(method, at, body)).status;
    const { SCIM, LIMITS, EMAILS, DEFAULT_PAGES, PAGE_LABEL } = M.proto;
    return {
      what: { code: [[UI, /okta: 'Okta', entra: 'Microsoft Entra', other: 'your provider'/]], run: async () => JSON.stringify(SCIM.providers) === '["okta","entra","other"]' },
      enterprise: { spec: [[S4, 'without Enterprise and nothing set up: what it is, and where it comes from'], [S2, 'nor without Enterprise (402)']] },

      'new-waits': { spec: [[S2, 'someone the provider adds waits'], [S2, 'and is let into nothing'], [S7, 'waits on the card, with a notice, in no seat']] },
      moved: { spec: [[S2, 'another address at the provider is shown as moved'], [S4, 'a new address at the provider: said, with what to do']] },
      held: { spec: [[S2, 'switched off at the provider: a member at a proven domain is held'], [S3, 'every route a team has refuses them'], [S7, 'and the card has them to finish']] },
      back: { spec: [[S2, 'switched on again, they are still locked out: only an admin lets them in'], [S3, 'put back by the provider: said']] },
      groups: { spec: [[S1, 'Groups: none, whatever is asked']], code: [[UI, /role: 'member'/]] },
      'who-held': { spec: [[S2, 'an admin is never locked out'], [S2, 'at a proven domain is told of, never locked out'], [S2, 'a member at a domain the team has not proven is told of, not held'], [S2, 'someone invited is held too']] },
      admins: { spec: [[S2, 'an admin made a plain member who was switched off before is locked out then'], [S3, 'the primary admin the provider has let go stays in, until they have stepped down'], [S7, 'made a member again, they are locked out in the same moment']] },
      lapsed: { spec: [[S4, 'no domain proven any more: nobody is locked out, said as a warning']], code: [[UI, /None of your email domains is proven any more, so nobody is locked out/]] },
      already: { spec: [[S2, 'someone already in the team is not asked about: they are a member']] },
      ended: { num: [[/changes for (\d+) days/, 30]], code: [['cloudflare/org/billing.mjs', /Enterprise's 30 days' grace/]], spec: [[S3, 'without Enterprise the provider is refused and counted; whoever is locked out stays so'], [S4, 'in the days after Enterprise: until when it goes on'], [S4, 'Enterprise back: look for anyone who left meanwhile']] },

      'need-admin': { code: [[UI, /You are the only admin\. If you leave, nobody can lock you out or take over without your recovery key/]] },
      'need-domain': { num: [[/To prove one, see Prove a domain by a DNS record/, []]], code: [[UI, /s\.show\('domains'\)/]], spec: [[S2, 'nor with no proven domain (409 domain-proof)']] },
      'need-strict': { spec: [[S2, 'no token while any device can be let in without an admin (409 strict-needed)'], [S3, 'automatic admission cannot be turned on while the token stands']] },
      'no-sso': { code: [[SRV, /if \(this\.log\(\)\.admit !== 'strict'\) refuse\('strict-needed'\);\s+if \(!this\.provenDomains\(\)\.length\) refuse\('domain-proof'/]] },

      'roll-seats': { spec: [[S7, 'waits on the card, with a notice, in no seat']], code: [[UI, /b\.seats - \(b\.members \|\| 0\) - \(b\.invitations \|\| 0\)/]] },
      'roll-app': { spec: [[S4, 'someone Okta adds shows without anything pressed']] },
      'roll-assign': { spec: [[S2, 'someone already in the team is not asked about: they are a member'], [S2, 'switched off at the provider: a member at a proven domain is held']] },
      'roll-invite': { num: [[/At most (\d+) invitations/, LIMITS.invitationsOpen]], spec: [[S3, 'as many invitations are out as may be']] },
      'roll-mail': { num: [[/at most (\d+) invitation emails a day/, EMAILS.invitePerTeamDay.paid]], spec: [[S4, 'invited with no email to go: who has to be told, and how']] },
      'roll-members': { run: async () => DEFAULT_PAGES.map(p => PAGE_LABEL[p]).join() === 'Bookings,Contacts,Equipment,Venues', spec: [[S4, 'as a member, with the pages the card names']] },

      'token-secret': { code: [[UI, /Treat it like a password: anyone who has it can lock your staff out/]], spec: [[S1, 'and still found and read'], [S2, 'and is let into nothing'], [S0, 'refused at another team']] },
      'token-card': { code: [[UI, /title: `Staff list from \$\{p\}`/]], spec: [[S4, 'the card stands on the Team page straight after Company sign-in, once']] },
      'token-first': { code: [[UI, /may = got\.ent && got\.strict && got\.domains\.length/], [UI, /'Prove a domain', 'dom', domains/], [UI, /'Turn that on', 'strict'/]] },
      'token-setup': { code: [[UI, /pinOk\(`make a token for/]], spec: [[S4, 'setup, first: who keeps the list']] },
      'token-once': { spec: [[S4, 'then the address and the token, shown once'], [S4, 'once the sheet is closed the token is nowhere on this device']] },
      'token-paste': { spec: [[S4, 'the server takes the token the app made: the sheet says Okta has reached Vdex']] },
      'token-address': { run: async () => { const rid = M.scim.newRid(), { token, hash } = await M.scim.newToken(rid), b = await M.scim.readBearer('Bearer ' + token); return token.startsWith('vsc1.') && b.rid === rid && b.hash === hash; }, code: [[SRV, /scimBase = rid => SITE \+ '\/org\/scim\/v2\/' \+ rid/], ['cloudflare/org/mail.mjs', /SITE = 'https:\/\/vdex\.crowmade\.app'/]], spec: [[S5, 'a good one is taken after Bearer, alone, and with the word twice']] },
      'token-send': { code: [[UI, /The token is not in this message: you will be given it another way/]] },

      'okta-supported': { code: [[UI, /turn on “Create Users”, “Update User Attributes” and “Deactivate Users”/]], spec: [[S1, 'assigned, the person is made'], [S1, 'a changed profile is a PUT of the whole (200)'], [S1, 'unassigned, they are switched off (200)']] },
      'okta-unsupported': { spec: [[S1, 'the password, locale and display name it sends are kept nowhere'], [S1, 'and writing one is a 501']] },
      'okta-second': { code: [[UI, /This may be a second app beside the one for company sign-in: give people both/]] },
      'okta-suspend': { code: [[UI, /Suspending someone in Okta does not tell Vdex\. Deactivate them, or take Vdex away from them there/]] },
      'okta-1': { code: [[UI, /In Okta open Applications, Create App Integration, Classic experience/]] },
      'okta-2': { code: [[UI, /choose SWA - Secure Web Authentication\. SWA is only the kind of app that can carry a staff list: nobody signs in to Vdex with it/]] },
      'okta-5': { code: [[UI, /open General, App Settings, Edit, set Provisioning to SCIM, and save/]] },
      'okta-6': { code: [[UI, /Under Provisioning, Integration, paste the address into “SCIM connector base URL”/]] },
      'okta-7': { code: [[UI, /In “Unique identifier field for users” type userName/]] },
      'okta-8': { code: [[UI, /Tick “Push New Users” and “Push Profile Updates”\. Leave groups off/]] },
      'okta-9': { code: [[UI, /Set “Authentication Mode” to HTTP Header and paste the token into “Authorization”/]] },
      'okta-10': { code: [[UI, /Without “Deactivate Users” Vdex is never told who leaves/]], run: async () => {   // the three switches are what tells Vdex: with the last one off nothing is sent
        const w = world(), o = okta(w.send, { patch: false }), u = await o.assign(ada), before = w.store.log.length;
        const silent = w.store.log.slice(before).every(l => l.change !== 'off') && w.store.rows.get(u.id).u.active === true;
        await o.unassign(u.id); return silent && w.store.log.at(-1).change === 'off';
      } },
      'okta-11': { code: [[UI, /Assign the people who use Vdex/]] },
      'okta-quiet': { spec: [[S4, 'a quiet week is normal for Okta'], [S4, 'Okta silent for longer is not']] },
      'okta-missing': { code: [[UI, /It has not sent anyone yet: assign people to Vdex there/]] },

      'entra-own': { code: [[UI, /New application, Create your own application/]] },
      'entra-40': { num: [[/about every (\d+) minutes/, 40]], code: [[UI, /Entra tells Vdex about every 40 minutes, so allow that long\. If someone must be out now, remove them in Vdex/]] },
      'entra-1': { code: [[UI, /In Entra open Enterprise apps, New application, Create your own application/]] },
      'entra-2': { code: [[UI, /choose the one for an app you don’t find in the gallery/]] },
      'entra-3': { code: [[UI, /Paste the address into “Tenant URL” and the token into “Secret token”/]] },
      'entra-4': { code: [[UI, /Press “Test Connection”, then “Create”/]], spec: [[S1, 'its connection test passes']] },
      'entra-5': { code: [[UI, /People in a group inside a group are not sent/]] },
      'entra-scope': { num: [[/assigned users and groups only/, []]], code: [[UI, /Assign only the people who need Vdex\./]] },
      'entra-6': { code: [[UI, /Under Attribute mapping turn groups off/]], run: async () => { const w = world(), e = entra(w.send), u = await e.sync(ada); await e.disable(u.id); return w.store.log.at(-1).change === 'off'; } },
      'entra-7': { code: [[UI, /delete the row for displayName/]], run: async () => !JSON.stringify((await person({ userName: 'a', displayName: 'Ada Reed' })).kept.u).includes('Ada Reed') },
      'entra-8': { num: [[/Choose Save after each change to the mapping/, []]], run: async () => (await person({ userName: 'x@acme.example', emails: [{ type: 'home', value: 'h@acme.example' }, { type: 'work', value: 'w@acme.example' }] })).address === 'w@acme.example', spec: [[S2, 'a company sign-in name other than the address is shown with it']] },
      'entra-9': { num: [[/not assigned, wait a few minutes/, []]], code: [[UI, /Try one person with “Provision on demand”/]] },
      'entra-10': { num: [[/give it a number well below the size of your team/, []]], code: [[UI, /Under Overview, Properties, turn on notification emails and “accidental deletions prevention”, with a number well below the size of your team\./]] },
      'entra-11': { num: [[/When you have tried it with the test person, assign everyone/, []]], code: [[UI, /Press “Start provisioning”/]] },
      'entra-leaves': { spec: [[S2, 'someone switched off who was never in the team is not listed'], [S2, 'someone invited is held too, also by being deleted']] },
      'entra-accident': { code: [[UI, /If it holds back a real leaver, Entra emails you: allow it there, and remove the person in Vdex meanwhile/]] },

      'other-what': { code: [[UI, /'Another provider'/]], run: async () => SCIM.providers.includes('other') },
      'other-1': { code: [[UI, /In your provider, add an app that keeps people in step by SCIM 2\.0/]] },
      'other-2': { code: [[UI, /It sends the token in the Authorization header/]], run: async () => (await M.scim.readBearer('Basic YTpi')) === null },
      'other-3': { code: [[UI, /Have it send userName as the unique name, and each person’s work email address/]] },
      'other-4': { code: [[UI, /Turn on creating, updating and switching off people\. Leave groups off/]] },
      'other-5': { code: [[UI, /'Assign the people who use Vdex\.'/]] },
      'other-tech': { num: [[/up to (\d+) a page/, 200]], run: async () => {
        const w = world(), u = (await w.ask('POST', '/Users', { userName: ada.userName, externalId: '7' })).body, c = (await w.ask('GET', '/ServiceProviderConfig')).body, by = async f => (await w.ask('GET', '/Users?filter=' + encodeURIComponent(f))).body.totalResults;
        const done = [await w.ask('PUT', '/Users/' + u.id, { userName: ada.userName, externalId: '7' }), await w.ask('PATCH', '/Users/' + u.id, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: true }] })];
        const found = [await by('userName eq "ada@acme.example"'), await by('externalId eq "7"')];
        return done.every(r => r.status === 200) && found.join() === '1,1' && c.filter.maxResults === 200 && !c.bulk.supported && !c.sort.supported && !c.changePassword.supported && (await w.ask('DELETE', '/Users/' + u.id)).status === 204;
      } },
      google: { code: [[UI, /Google Workspace: not offered yet/]] },

      'try-1': { num: [[/about every (\d+) minutes, only once provisioning is started/, 40]], spec: [[S4, 'someone Okta adds shows without anything pressed']] },
      'try-2': { spec: [[S7, 'one tap: invited and emailed'], [S7, 'they sign in with the company, the admin lets the device in']] },
      'try-3': { spec: [[S7, 'and the card has them to finish'], [S7, 'their device is signed out and says why']], code: [['js/org/shell.js', /Your access has been stopped/]] },
      'try-4': { code: [[UI, /should be in, put that right in \$\{nameOf\(got\.provider\)\} too/]], spec: [[S7, 'let back in from the card']] },

      'leaver-state': { spec: [[S3, 'every route a team has refuses them'], [S7, 'the lock-out ends with it, and the seat is free']] },
      'leaver-handover': { spec: [[S4, 'locked out: who, since when, what it means, and the three ways on']] },
      'leaver-remove': { spec: [[S7, 'the keys change, the lock-out ends with it']] },
      'leaver-lift': { spec: [[S7, 'they sign in with the company on the same device, and what they had not sent reaches the admin']] },
      'leaver-mail': { num: [[/up to (\d+) times/, 3]], code: [[TELL, /HOUR = 3600e3, MAILS = 3/]], spec: [[S3, 'someone locked out whom no admin has dealt with for an hour: one email, to the primary admin alone'], [S3, 'again a day later'], [S3, 'three in all']] },
      'leaver-copy': { spec: [[S6, 'with the team'], [S7, 'and nothing they had not sent arrived']], code: [[UI, /What is already on \$\{s\}’s devices stays there/]] },
      'leaver-links': { spec: [['353-org-clinks-screens.cjs', 'the admin is told how many, that they stay open']] },
      'leaver-told': { spec: [[S7, 'nobody the provider removed was ever emailed about it'], [S3, 'their company has stopped it and whom to ask']] },
      'leaver-mistake': { spec: [[S4, 'lets all of them in'], [S2, 'and can still switch the token off']] },

      'fields-only': { run: async () => { const p = await person({ ...FULL }); return p.status === 201 && !/secret|555|Post|en-GB|Crew/.test(JSON.stringify(p.kept.u) + JSON.stringify(p.first)); } },
      'f-userName': { run: async () => (await status('POST', '/Users', { active: true })) === 400, spec: [[S1, 'the same userName in another casing is already there (409 uniqueness)'], [S2, 'a company sign-in name other than the address is shown with it']] },
      'f-name': { run: async () => JSON.stringify((await person(FULL)).kept.u.name) === JSON.stringify(FULL.name) },
      'f-emails': { run: async () => {
        const of = async (emails, userName = 'u@acme.example') => (await person({ userName, emails })).address, h = { type: 'home', value: 'h@acme.example' }, w = { type: 'work', value: 'w@acme.example' };
        return (await of([w, { ...h, primary: true }])) === h.value && (await of([h, w])) === w.value && (await of([h])) === h.value && (await of([])) === 'u@acme.example' && (await of([], 'ada')) === '';
      } },
      'f-active': { spec: [[S1, 'unassigned, they are switched off (200)']], run: async () => (await person({ userName: 'a' })).kept.u.active === true },
      'f-externalId': { run: async () => (await person(FULL)).kept.u.externalId === '00u1' },
      'fields-most': { num: [[/up to ([\d,]+) people/, SCIM.users]], spec: [[S2, 'past the most a team can have the provider is refused (403)']] },

      'keeps-what': { code: [[PRIV, /for each person the provider sends, their name, email addresses, sign-in name and number at the provider, and whether the provider has them switched on/]], run: async () => Object.keys((await person(FULL)).kept.u).sort().join() === 'active,emails,externalId,name,userName' },
      'keeps-readable': { code: [[PRIV, /sealed with a key of the server's \(the server can open them, because the provider reads them back\)/], ['js/org/keys.js', /AES-GCM/]], spec: [[S2, 'what the server keeps of them names nobody']] },
      'keeps-seen': { spec: [[S2, 'see any of it or change it (403)']] },
      'keeps-long': { code: [[PRIV, /Until the provider deletes the person, or the team is deleted \(at once\)/]], spec: [[S1, 'deleted, they are gone'], [S5, 'as a team ends its staff list goes with it']] },
      'keeps-token': { spec: [[S0, 'the record holds a hash and who made it, never the token'], [S4, 'the token itself was never sent: only its hash']] },
      'keeps-more': { code: [[PRIV, /id="server"/], ['org-subprocessors.html', /own identity provider[^<]*not our sub-processor/]] },

      'change-token': { num: [[/working for (\d+) days/, M.scim.OVERLAP / DAY]], spec: [[S2, 'a new token: the one before still works for a week'], [S2, 'made with the old one off at once: only the new one works']] },
      'change-maker': { spec: [[S2, 'and their token is off, saying that its maker is one no more'], [S3, 'the token stopped with the admin who made it: one email to the primary admin'], [S0, 'the member who made the token is gone']] },
      'change-provider': { spec: [[S2, 'kept when the provider is changed'], [S4, 'the provider can be put right later, with the token left as it is']] },
      'change-off': { code: [[UI, /Nobody is let in or locked out by this/]], spec: [[S2, 'and can still switch the token off']] },

      'trouble-where': { spec: [[S4, 'working: last heard from']] },
      't-401': { run: async () => M.scim.refusalOf('unauthorised').status === 401, spec: [[S5, 'every wrong token has one and the same answer']] },
      't-403': { num: [[/full at ([\d,]+) people/, SCIM.users]], run: async () => M.scim.refusalOf('enterprise').status === 403, spec: [[S1, 'someone is refused once the list is full (403)']] },
      't-409': { run: async () => { const w = world(); await w.ask('POST', '/Users', { userName: 'a' }); return (await w.ask('POST', '/Users', { userName: 'A' })).status === 409; } },
      't-501': { run: async () => (await status('POST', '/Groups', { displayName: 'Crew' })) === 501 && (await status('POST', '/Bulk', {})) === 501 && (await status('GET', '/Groups')) === 200 },
      't-429': { num: [[/more than (\d+) in a minute/, SCIM.perMin]], run: async () => { const r = M.scim.refusalOf('busy', { retry: 5000 }); return r.status === 429 && r.headers['Retry-After'] === '5'; }, spec: [[S5, 'wrong tries from one address are stopped after a few (429']] },
      't-quiet': { num: [[/for (\d+) hours/, SCIM.quietHours]], spec: [[S4, 'Entra silent for more than a day is a warning']] },
      't-missing': { spec: [[S4, 'left out: in a closed part of its own']] },
      't-not-held': { spec: [[S4, 'not locked out is said first, and why: a domain not proven']] },
      't-address': { spec: [[S2, 'someone invited at the name their provider signs them in with is that person']] },
      't-invited': { spec: [[S4, 'invited with no email to go: who has to be told, and how']] },
      contact: { code: [[PRIV, /support@crowmade\.app/]] },
    };
  },
  provider: [
    ...from('okta', OKTA, ['Classic experience', 'General', 'App Settings', 'Edit', 'Provisioning', 'SCIM', 'Save', 'Integration', 'SCIM connector base URL', 'Unique identifier field for users', 'Supported provisioning actions', 'Push New Users', 'Push Profile Updates', 'Push Groups', 'Import New Users and Profile Updates', 'Authentication Mode', 'HTTP Header', 'Authorization']),
    ...from('okta', SWA, ['Applications and Resources', 'Applications', 'Create App Integration', 'SWA - Secure Web Authentication', 'Next', 'App’s login page URL', 'App visibility', 'Finish', 'Assignments']),
    ...from('okta', OKTA_DEV, ['To App', 'Create Users', 'Update User Attributes', 'Deactivate Users', 'Sync Password']),
    ...from('entra', MS_SCIM, ['Entra ID', 'Enterprise apps', 'New application', 'Create your own application', 'Provisioning', 'New configuration', 'Tenant URL', 'Secret Token', 'Test Connection', 'Create', 'Users and groups', 'Attribute mapping', 'Save', 'Provision on-demand', 'Overview', 'Properties', 'Apply', 'Start provisioning']),
    ...from('entra', MS_HOW, ['Update', 'Delete', 'Restart provisioning']),
  ],
};
// A person with everything the page lists, and what a provider sends besides.
const FULL = Object.freeze({ userName: 'ada@acme.example', externalId: '00u1', name: { givenName: 'Ada', familyName: 'Reed', formatted: 'Ada Reed' }, emails: [{ value: 'ada@acme.example', type: 'work', primary: true }], active: true, password: 'secret', displayName: 'Ada from Post', locale: 'en-GB', phoneNumbers: [{ value: '555' }], groups: [{ value: 'Crew' }] });
