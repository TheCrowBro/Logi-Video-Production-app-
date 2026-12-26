// Vdex for Organisations: the protocol, as data. FROZEN at step 0, as revised after the two reviews of 2 December
// (docs/organisations-design.md §0.5, §22.1): every track
// imports this file and none changes it without every other track's agreement. Pure data and tiny pure helpers; no
// imports, no DOM, no storage, no clock, no crypto. It loads as it is in a browser, in workerd and in Node.
// Section numbers (§) are those of docs/organisations-design.md.

const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };

/* ------------------------------------------------ versions ------------------------------------------------ */
export const PROTO_V = 1;                     // what this build speaks; GET /org/status answers the lowest the server takes (min)
export const LOG_V = 1, ENVELOPE_V = 1, CACHE_V = 1; // a log entry's v, the digit that ends an envelope's magic, IndexedDB logi-team's version
// The organisation terms a person agrees to when starting or joining a team (org-terms.html). A draft until the
// owner's lawyer has finished it (decision 2); track W raises it at stage C. The server takes every version listed in
// ORG_TERMS_ACCEPTED, so an older desktop app can still join; the admin is asked again when the newest is newer.
export const ORG_TERMS_VERSION = 'draft-2026-12-02';
export const ORG_TERMS_ACCEPTED = freeze(['draft-2026-12-02']);

/* ------------------------------------------- switches (§4.4) ------------------------------------------- */
export const MODES = freeze(['off', 'beta', 'on', 'closed']); // GET /org/status → mode ('off' while ORG is unset)
export const APPS = freeze(['join', 'on']);                   // ORG_APPS: what the Play and iPhone apps may do
export const PLACES = freeze(['eu', 'auto']);                 // ORG_PLACE: where a team's objects are made
export const DEVICE_KINDS = freeze(['web', 'play', 'ios', 'desktop']);

/* ------------------------------------------------- routes (§10.2) ------------------------------------------------- */
export const PREFIX = '/org';
// Path templates under PREFIX. route(name, params) fills them. `t` is a team id, `fid` a file id, `i` a chunk number.
export const ROUTES = freeze({
  status: '/status',                    // GET   public
  price: '/price',                      // GET   public: the two prices with tax for the request's country
  authStart: '/auth/start',             // POST  a 6-digit code to an address
  authVerify: '/auth/verify',           // POST  code → session token
  authRefresh: '/auth/refresh',         // POST  a new token for a device that signs a challenge
  authForget: '/auth/forget',           // POST  Delete my organisation sign-in
  me: '/me',                            // GET   what this sign-in is in, and its invitations
  teamsCheck: '/teams/check',           // POST  may this address have a free trial?
  teams: '/teams',                      // POST  start a team (genesis); the same request again answers the same
  join: '/join',                        // POST  ask to be let in; GET the state of that request
  buy: '/buy',                          // GET   ?p=<purchase ticket> → 302 to a Payment Link
  noInvites: '/no-invites',             // GET   ?k=<signed>: a page with one button (changes nothing); POST: the button, "don't invite this address again"
  webhook: '/stripe-webhook',           // POST  Stripe
  admin: '/admin',                      // POST  the owner's signed tools
  sync: '/t/:t/sync',                   // GET   ?since=<cursor>
  push: '/t/:t/push',                   // POST  records, by compare-and-swap
  log: '/t/:t/log',                     // GET   ?from=<n>; POST entries (and the wraps that go with them)
  wraps: '/t/:t/wraps',                 // POST  wraps for devices that lack a key
  wrapRefuse: '/t/:t/wraps/refuse',     // POST  a device reports a wrap it refused (SEC-08)
  recovery: '/t/:t/recovery',           // GET   the recovery bundle, its wraps and the log, for the admin's address (§6.6)
  pack: '/t/:t/pack/:mid',              // GET   a join link's package, its wraps and the log, for the invited address (§6.7)
  joins: '/t/:t/joins',                 // GET   join requests that wait
  joinRefuse: '/t/:t/joins/refuse',     // POST  admin, strict mode: refuse a waiting device
  invitePrepare: '/t/:t/invite/prepare', // POST  an address → its hash, or why it cannot be invited
  inviteResend: '/t/:t/invite/resend',  // POST
  msg: '/t/:t/msg',                     // POST  a chat message, an edit or a deletion
  room: '/t/:t/room/:room',             // GET   ?before=<seq>&limit=
  read: '/t/:t/read',                   // POST  read marks
  files: '/t/:t/files',                 // POST  reserve a file
  file: '/t/:t/files/:fid',             // GET   which chunks are there; DELETE an unfinished upload
  chunk: '/t/:t/files/:fid/:i',         // PUT, GET  one sealed chunk
  fileDone: '/t/:t/files/:fid/done',    // POST
  number: '/t/:t/number',               // POST  the next quote or invoice number
  ticket: '/t/:t/live-ticket',          // POST  a 30-second ticket for the socket
  live: '/t/:t/live',                   // GET   ?k=<ticket>, Upgrade: websocket
  billing: '/t/:t/billing',             // GET
  buyTicket: '/t/:t/buy',               // POST  admin: a purchase ticket for /org/buy
  exportAll: '/t/:t/export',            // GET   Download everything, page by page
  archive: '/t/:t/archive',             // POST  a booking's copy is confirmed: delete its chat and files
  digest: '/t/:t/digest',               // GET   this member's digest (B1, idea 19); POST { how: 'daily' | 'weekly' | 'off', email }
  digestOff: '/digest-off',             // GET   ?k=<signed>: a page with one button; POST: the button (and mail apps' one-click), the digest off
  space: '/t/:t/space',                 // GET   admin: what each kind of thing takes on the server, in bytes (B1, idea 24)
  reseal: '/t/:t/reseal',             // POST  admin: a booking's messages from before its room had a key of its own, sealed again under it (B2)
  shares: '/t/:t/shares',             // GET   a freelancer's or guest's shared bookings, sealed to their devices; the admin: ?all=1 each share's tag. POST admin: put and delete (B2)
  keep: '/t/:t/keep',                   // GET   how long the team keeps chat, files and archived notes; POST admin, signed: sets it (B1)
  activity: '/t/:t/activity',           // GET   admin: the activity log, a page of sealed entries; POST admin: the activity key, sealed for admin devices (B2, idea 9)
  end: '/t/:t/end',                     // POST  admin: delete the team
  feed: '/t/:t/feed',                   // GET   this member's calendar feed: on or off; POST { do: 'on' | 'renew' | 'put' | 'off' } (B4c, idea 17)
  cal: '/cal/:t/:k',                    // GET   a member's calendar feed, for a calendar app: text the member's own device wrote, by its secret address (B4c)
  handover: '/t/:t/handover',           // GET   admins: the primary admin's signed step-down waiting for the heir (B6); POST primary admin: { entry } | { entry: null }
  policy: '/t/:t/policy',               // GET   the team's server-held policy, as an admin's device signed it (B6: the session length); POST admin, signed: sets it
  domains: '/t/:t/domains',             // admins, Enterprise: GET the team's email domains and how each is proven; POST { do: 'add' | 'remove', domain, at, sig } signed, { do: 'check' | 'mail' | 'code', domain … } (B6: company sign-in)
  ssoStart: '/sso/start',               // POST  public: { email, device, back, terms, again?, at, proof } → { sso: true, url, host } | { sso: false } (B6, company sign-in: sso.mjs)
  ssoCallback: '/sso/callback/:cfg',    // GET   where the company's provider sends the person back; `cfg` names the setup → a page of Vdex, or a plain page
  ssoFinish: '/sso/finish',             // POST  public: { h, did, at, proof, send?, code? }: the hand-back, by the device that started it → as authVerify
  sso: '/t/:t/sso',                     // admins: GET the company sign-in's setup (never its secret); POST { do, …, at, sig }: changes it (ssosetup.mjs)
  scim: '/scim/v2/:rid:rest',           // GET, POST, PUT, PATCH, DELETE  the company's own provider, by its bearer token, never a device (B6, the staff list: scim.mjs): SCIM 2.0. `rid`: the team's routing number; `rest`: what comes after it, '' or from its slash on
  people: '/t/:t/people',               // admins: GET ?after=&id= the staff list from the provider; POST { do: 'setup' | 'make' | 'revoke' | 'lift' | 'hide', … } → the same (B6: scim.mjs op_people)
  lockword: '/t/:t/lockword',           // GET   the words of freelancers' and guests' devices on their lock (admins: all; theirs: their own); POST { box } | { box: null } (B5d)
  clinks: '/t/:t/clinks',               // GET   the team's client links (admins: all; others: their own); POST { do: 'make' | 'put' | 'revoke' } (B5a, idea 18)
  clinkFile: '/t/:t/clinks/:cid/:i',   // PUT   one file of a client link, sealed under the link's key on the maker's device (B5a)
  client: '/c/:t/:cid',                 // GET   a client link's sealed snapshot, for the client page (X-Vdex-Proof: proof the link's key is held; B5a)
  clientFile: '/c/:t/:cid/:i',          // GET   one of its sealed files (B5a)
});
export const route = (name, params = {}) => PREFIX + ROUTES[name].replace(/:([a-z]+)/g, (m, k) => encodeURIComponent(String(params[k])));
// What the service worker and the Worker's asset rule leave to the server (tools/site-files.mjs WORKER_ROUTES).
export const WORKER_ROUTES = freeze(['/org', '/org/*']);

/* -------------------------------------- pages, scopes and kinds (§8.1, §13) -------------------------------------- */
// A page setting is what the admin ticks for a member. Each page is a scope with a key of its own; `team` is the scope
// every member holds. A scope's number is the byte in an envelope's header.
export const PAGES = freeze(['bookings', 'crew', 'gear', 'venues', 'money', 'insurance', 'tcnotes']);
export const DEFAULT_PAGES = freeze(['bookings', 'crew', 'gear', 'venues']); // decision 4
// `clients` (Contacts, 1.8.0) is no page: it is held with the Crew page by admins and members, never by a freelancer or a
// guest, so client contacts and companies are sealed away from their devices, not only kept off their screens. A team
// made before it has no such scope (its genesis names the scopes it has: log.js), and shows no clients.
export const CLIENTS = 'clients';
export const SCOPES = freeze(['team', ...PAGES, CLIENTS]);
export const SCOPE_ID = freeze({ team: 0, bookings: 1, crew: 2, gear: 3, venues: 4, money: 5, insurance: 6, tcnotes: 7, clients: 8 });
// The scopes of a team made before the clients scope: a genesis names these, or all of SCOPES.
export const BASE_SCOPES = freeze(SCOPES.filter(s => s !== CLIENTS));
export const MONEY = 'money';
export const PAGE_LABEL = freeze({ bookings: 'Bookings', crew: 'Contacts', gear: 'Equipment', venues: 'Venues', money: 'Money', insurance: 'Insurance', tcnotes: 'TC Notes' });
// What a key notice calls a scope: a page by its label, the clients scope by what it holds.
export const scopeLabel = s => (s === CLIENTS ? 'client contacts' : Object.prototype.hasOwnProperty.call(PAGE_LABEL, s) ? PAGE_LABEL[s] : 'the team');
// A page that needs another to be of any use: the reducer refuses a grant without it.
export const PAGE_NEEDS = freeze({ money: ['bookings'] });
// Record kinds and the scope each lives in. A record's id is `<kind>:<id>` (rid).
export const KINDS = freeze({
  team: 'team',        // team:main (name, admission notes), team:profile (the business details documents carry)
  dir: 'team',         // dir:<mid>  a member's name and address, written by the admin
  dev: 'team',         // dev:<did>  a device's own label ("Sam's phone") and kind, written by that device
  role: 'team',        // role:<id>  a crew role someone typed (db.myRoles)
  arch: 'bookings',    // arch:<id>  the note an archived booking leaves (title, client, dates, where the copy went): the booking's, so its page's
  booking: 'bookings', // booking:<id>  a booking without its money
  tpl: 'bookings',     // tpl:<id>   a project template (db.projectTemplates)
  chk: 'bookings',     // chk:main   the checklist templates (db.templates)
  crew: 'crew',        // crew:<id>  a person without their rate: crew, or crew and client, never a client alone (CLIENT_SPLIT)
  cli: 'clients',      // cli:<crew id>  what makes a person a client (kind, job title, companies, billing address, tax number); a client alone, all of them but their rate (Contacts, 1.8.0)
  cteam: 'crew',       // cteam:<id>    a crew team: a named group of crew (db.crewTeams)
  comp: 'clients',     // comp:<id>     a client company, its billing details with it (db.companies)
  gear: 'gear', kit: 'gear',
  venue: 'venues',
  bmoney: 'money',     // bmoney:<booking id>  quote, invoice, budget, hire rates, rental and licence costs
  cmoney: 'money',     // cmoney:<crew id>     a person's rate
  billing: 'money',    // billing:main         db.billing
  pricelist: 'money',  // pricelist:main       db.priceList
  gmoney: 'money',     // gmoney:<gear id>     the costs in an item's maintenance and damage log (B3, idea 15; GEAR_READS), its value and price (VALUE_READS)
  project: 'bookings', // project:<id>  a multi-shoot project: bookings name it by booking.projectId (B4a, idea 5; PLAN_READS)
  ttpl: 'bookings',    // ttpl:<id>     a template of the team's, made from a booking (B4a, idea 13; PLAN_READS)
  tmoney: 'money',     // tmoney:<ttpl id> a template's quote, budget and hired people's rates (B4a, idea 13; PLAN_READS)
  avail: 'team',       // avail:<mid>  a person's own days: busy or free, and what only admins read sealed in it (B4b, idea 2; PLAN_READS)
  appr: 'team',        // appr:<id>    an approval asked for, and each step of it signed (B4b, idea 3; PLAN_READS)
  rcard: 'money',      // rcard:<id>    a rate card: day, half day, hour, overtime and kit fee per role, item or category (B4c, idea 7; PLAN_READS)
  tpay: 'money',       // tpay:<id>     Team Budget: a salary, retainer, payroll extra or running cost an admin typed in (§15.17; BUDGET_READS)
  claim: 'team',       // claim:<id>    a person's expense claim: who and when for everyone with the team's key; what, how much and its receipts sealed for them and the Money holders (Team Budget, TB_READS)
  gwish: 'gear',       // gwish:<id>    an item on the team's gear wish list, without its money (Team Budget, TB_READS)
  gwmoney: 'money',    // gwmoney:<gwish id> its price and what was set aside for it (Team Budget, TB_READS)
  policy: 'insurance', // policy:<id>
  log: 'tcnotes',      // log:<id>   a timecode log with its notes and script
});
export const PAGE_KINDS = freeze(Object.fromEntries(PAGES.map(p => [p, Object.keys(KINDS).filter(k => KINDS[k] === p)])));
export const scopeOfKind = kind => KINDS[kind] || null;
export const scopeOfRid = rid => scopeOfKind(String(rid).split(':')[0]);
// Kinds only an admin's device may write (the server cannot read a kind: every reader checks this, §8.3).
export const ADMIN_KINDS = freeze(['team', 'dir', 'arch', 'tpl', 'chk', 'billing', 'pricelist', 'rcard', 'tpay']); // (rcard: the team's rate cards, B4c; tpay: Team Budget's people costs, §15.17)
// The store's lists and settings, and the kind each becomes (js/store.js blank()).
export const LIST_KIND = freeze({ bookings: 'booking', crew: 'crew', gear: 'gear', kits: 'kit', venues: 'venue', insurance: 'policy', logs: 'log', projectTemplates: 'tpl', myRoles: 'role', projects: 'project', teamTemplates: 'ttpl', availability: 'avail', approvals: 'appr', rateCards: 'rcard', teamPay: 'tpay', claims: 'claim', gearWishes: 'gwish', crewTeams: 'cteam', companies: 'comp' }); // (crewTeams, companies: Contacts, 1.8.0; projects, teamTemplates: the team's only, B4a; availability, approvals: B4b; rateCards: B4c; teamPay, claims, gearWishes: Team Budget)
export const SINGLE_KIND = freeze({ templates: 'chk:main', billing: 'billing:main', priceList: 'pricelist:main', profile: 'team:profile' });
// Money split out of a record (§8.2). `fields` leave the core record; `rows` name the fields that leave each row of a
// list inside it (matched by the row's id).
export const MONEY_SPLIT = freeze({
  booking: { into: 'bmoney', fields: ['quote', 'invoice', 'quoteGoneAt', 'invoiceGoneAt', 'budget'], rows: { hires: ['rate', 'rateUnit', 'days'], rentals: ['cost'], licences: ['cost'] } },
  crew: { into: 'cmoney', fields: ['rate', 'rateUnit'], rows: {} }, // (a client's billing details are client data: CLIENT_SPLIT, BILLING_FIELDS)
  gear: { into: 'gmoney', fields: ['value', 'price'], rows: { log: ['cost'] } }, // (B3, idea 15: a maintenance or damage entry's cost; an owner's decision: the item's replacement value and what it was bought for, VALUE_READS)
  ttpl: { into: 'tmoney', fields: ['quote', 'budget'], rows: { hires: ['rate', 'rateUnit', 'days'] } }, // (B4a, idea 13: what a template carries of a booking's money)
  gwish: { into: 'gwmoney', fields: ['price', 'saved', 'hire'], rows: {} }, // (Team Budget: a wished-for item's price, what is set aside for it, and what hiring one costs a day)
});
// Client data split out of a person (Contacts, 1.8.0; contacts design §6.3), as money is: `fields` leave the core
// crew:<id> record for cli:<id>, sealed under the clients scope's key. A person whose kind is one of `whole` (a client
// alone) has no core record at all: everything of theirs but their money is in cli:<id>, so a device holding the Crew
// key and not the clients key (a guest given Contacts) holds nothing of a client.
export const CLIENT_SPLIT = freeze({
  crew: { into: 'cli', fields: ['kind', 'jobTitle', 'companies', 'billingAddress', 'taxNumber'], whole: ['client'] },
});
// A client's billing address and tax number (a client contact's, in cli:<id>; a company's, in comp:<id>) are sealed with
// the clients key, never the Money key: a member with Bookings and Money but without Contacts holds no key to any of
// them. They are shown and written only with Money (the owner's rule): a device without it drops them from what it
// assembles (sync.js) and puts back, whatever a form wrote, what the record held (space.js changed()). So a member with
// Contacts and without Money holds them sealed in their device's cache, but never sees or changes them.
export const BILLING_FIELDS = freeze({ crew: ['billingAddress', 'taxNumber'], comp: ['billingAddress', 'taxNumber'] });
// Fields that never leave the device for a team (§8.2 does the same for money, to a key of its own): a person's
// emergency contact is for whoever keeps their card on their own phone. split() leaves them out of what is sealed and
// join() drops them from what is read, so no device can put one into another's crew.
export const PRIVATE = freeze({ crew: ['emergencyName', 'emergencyPhone'] });
// Ids a record keeps of things on another page (§8.8, §13.2). A device that lacks that page cannot see what they name:
// it keeps these fields exactly as they were, whatever a form wrote. One exception inside it: crewStatus and crewCall
// are keyed by crew ids and also by the ids of the booking's own hired people (hires[].id). Only the entries whose key
// is not a hire row's id are kept from before; a member's changes to a hired person's status and call time stand.
export const FOREIGN = freeze({
  booking: { crew: ['crew', 'crewStatus', 'crewCall'], gear: ['gear', 'gearQty', 'kits'], venues: ['venueId'], clients: ['clientId', 'clientLinkedAs'] }, // (clients: the company or client contact its client text was picked from, Contacts)
  log: { bookings: ['bookingId'] },
});
// Grants: the scopes a member's devices hold, from their role and pages.
// Roles (B2, idea 4): a `freelancer` holds no page's key: they see only the bookings they are crewed on, as the admin's
// device shares them to their own devices (js/org/shares.js), never money, never the team's people; with `chat` (the
// admin's choice) they also hold the team's key, for the team's chat (which opens the team's member list too). A `guest`
// sees only what the admin shares, read-only: the pages they are given (never Money), and shared bookings, until a time
// (`until`) after which any device of the team takes them out (`lapse`). Neither writes a record (mayWriteKind); a guest
// sends no message (mayPost). Only once every device of the team reads them (ROLE_READS) are they given (§13.6).
export const ROLES = freeze(['admin', 'member', 'freelancer', 'guest']);
export const cleanPages = pages => PAGES.filter(p => Array.isArray(pages) && pages.includes(p));
export const pagesOk = pages => { const set = cleanPages(pages); return Array.isArray(pages) && set.length === pages.length && new Set(pages).size === pages.length && set.every(p => (PAGE_NEEDS[p] || []).every(n => set.includes(n))); };
export const scopesFor = (role, pages, chat = false) => (role === 'admin' ? [...SCOPES] : role === 'freelancer' ? (chat === true ? ['team'] : []) : role === 'guest' ? cleanPages(pages).filter(p => p !== MONEY) : ['team', ...cleanPages(pages), ...(cleanPages(pages).includes('crew') ? [CLIENTS] : [])]); // (a member with Contacts holds the clients scope too; a guest never: Contacts, 1.8.0)
export const mayWriteKind = (role, kind) => !!KINDS[kind] && (role === 'admin' || (role === 'member' && !ADMIN_KINDS.includes(kind)) || (role === 'freelancer' && FREELANCER_KINDS.includes(kind)));
// …but a freelancer who holds the team's key (its chat) writes their own days and asks for time off (B4b, ideas 2 and 3):
// only these kinds, only their own (an avail record is its person's: envelope.js; the server keeps a freelancer to the
// records it made: team.mjs `fown`).
export const FREELANCER_KINDS = freeze(['avail', 'appr', 'claim']); // (claim: their own expense claims, Team Budget)
export const mayPost = role => role === 'admin' || role === 'member' || role === 'freelancer';
// A device says in its own record (`dev:` `reads`) what it reads: FILE_READS, then this (roles and shares, B2).
export const ROLE_READS = 2;
// …then this (B2, the owner's decision of 10 December): a booking's messages sealed with the room's own key (FLAGS.room),
// which a freelancer or guest the booking is shared with is given (js/org/shares.js). Sent only once every admin's and
// member's device of the team says so; until then a booking's room is sealed with the Bookings key as before (§9.1).
export const ROOM_READS = 3;
// …then this (B3, idea 15): an equipment item's money part (`gmoney:<gear id>`: the costs in its maintenance and damage
// log, MONEY_SPLIT.gear). An older Vdex refuses a kind it does not know, so a cost is written only once every admin's and
// member's device of the team says it reads it (space.js gearReady); until then a log entry has no cost.
export const GEAR_READS = 4;
// …then this (B4, ideas 2, 3, 5, 7 and 13): B4a's projects (`project:<id>`) and templates (`ttpl:<id>`, with their money part
// `tmoney:<id>`), and B4b's people's days (`avail:<mid>`) and approvals (`appr:<id>`), and B4c's rate cards (`rcard:<id>`, under the Money key). An older Vdex refuses a kind it does not know, so none is written until every admin's and member's
// device of the team says it reads them (space.js plansReady); a booking's `projectId` is a field an older Vdex lets
// through and keeps.
export const PLAN_READS = 5;
// …then this (an owner's decision, after B4): an item's replacement value (`value`) and what it was bought for (`price`) in
// its money part (gmoney:, MONEY_SPLIT.gear.fields), read only by admins and the Money page. An older Vdex refuses a
// money part with fields it does not know, so they stay in the item's own record (shown with Money only) until every
// admin's and member's device says it reads this (space.js valuesReady); then an admin's device moves them and marks the
// team (team:main `gearVals`), after which a value in an item's record is one planted (sync.js assemble).
export const VALUE_READS = 6;
// The approvals floor (§15.15): the level the server holds every writer to while anything needs approval. Fixed at the
// level where the push's and the outbox's approval gates came in, not PLAN_READS, which rises with later features: a later
// build names the same floor, so a device of this build is never shut out by it. Raise it only for an approval kind that
// needs a newer build to be enforced.
export const APPR_READS = 5;
// …then this (Team Budget, §15.17): the people costs an admin types in (`tpay:<id>`, under the Money key). An older Vdex
// refuses a kind it does not know, so none is written until every admin's and member's device of the team says it reads
// them (space.js budgetReady). The team's finance settings (billing:main `tfin`) and a shoot budget's region, contingency,
// department and currency (in the booking's money part) are fields an older Vdex lets through and keeps. The approvals
// floor (APPR_READS) does not move with it.
export const BUDGET_READS = 7;
// Team Budget (§15.17: js/org/tbudget.js, js/org/tbudget-ui.js). The buffer: percentage points on top of a region's income
// planning rate, on a line of its own, never added to what a client is charged (an admin may set 0 to bufferMax); a
// region's figure is old (a warning) after staleMonths; what a pay record is (`type`) and how often it is paid (`every`).
export const TBUDGET = freeze({ buffer: 2, bufferMax: 20, staleMonths: 12, pay: ['salary', 'retainer', 'extra', 'overhead'], every: ['week', 'month', 'year', 'once'], name: 80, overrides: 300, currencies: 30 });
// …then this (Team Budget): a person's expense claims (`claim:<id>`), the team's gear wish list (`gwish:<id>`, with its money
// part `gwmoney:<id>`), and the approvals of over-budget shoots, claims, gear to buy and department budgets (appr `what`
// TB.approve). An older Vdex refuses a kind it does not know, and an approval of a kind it does not know, so none is
// written until every admin's and member's device of the team says it reads them (space.js budgetReady). APPR_READS stays
// as it is, but the build before rewrites team:main's rule without `approve.more`, so while any of Team Budget's
// approvals is on, the floor is TB_READS: a device that would drop them changes nothing in the team until it updates.
export const TB_READS = BUDGET_READS;   // (the same level as Team Budget's people costs: one step for the whole section)
// The floor a rule needs (§15.15): TB_READS while a Team Budget approval is on, APPR_READS while anything else needs
// approval, else 0. Every push declares what this build reads (BUDGET_READS: outbox.js, shares.js), never less.
export const floorFor = approve => (approve && Array.isArray(approve.more) && approve.more.length ? TB_READS : approve && Array.isArray(approve.what) && approve.what.length ? APPR_READS : 0);
// A project's statuses (B4a, idea 5), and the colours it may be given (drawn beside its name; never its only sign).
// What a team template is made of (B4a, idea 13): a whole booking, or only its call sheet, gear list, shot list or schedule.
export const TEMPLATE_KINDS = freeze(['booking', 'callsheet', 'gear', 'shots', 'schedule']);
export const PROJECT = freeze({ statuses: ['Planning', 'Active', 'On hold', 'Wrapped', 'Archived'], colours: ['#3b6fd8', '#2e9d6a', '#d9822b', '#c0392b', '#8e44ad', '#16a2b8', '#7f8c8d', '#b8860b'], name: 80 });
// A person's days (B4b, idea 2: js/org/avail.js). What each day is, as the person says it (sealed for admins: `kinds`), and
// what everyone else sees of it (busy or free); part of a day; how much a record holds.
export const AVAIL = freeze({ kinds: ['unavailable', 'hold', 'available', 'off'], busy: ['unavailable', 'hold', 'off'], parts: ['', 'am', 'pm'], entries: 500, note: 200, keepDays: 60, boxes: 40, magicNote: 'vdex-org avail v1' });
// Approvals (B4b, idea 3: js/org/approvals.js). What may need one (team:main `approve`, only an admin's device writes it;
// the amount of `costs` is money: billing:main `approveOver`), who approves (`who`: any admin, or the department's lead,
// team:main depts[].lead), and the steps of one, each signed by its writer's device (SIGN.appr).
export const APPROVE = freeze({ what: ['confirm', 'timeoff', 'costs', 'gear'], who: ['admin', 'lead'], ops: ['ask', 'yes', 'no', 'withdraw'], note: 500, steps: 50 });
// Team Budget, the parts of track tb2 (js/org/claims.js, js/org/wishes.js, js/org/tb-cards.js): what else may need
// approval (team:main approve.more: an older Vdex lets a field it does not know through, so the B4b rule it reads stays as
// it was), how much a claim holds (receipt photos shrunk to `photoEdge` pixels on the long side, at most `photos` of them
// and `photoBytes` each once shrunk), who reads a claim's sealed part (a box for each device of the claimant and of each
// Money holder, at most `boxes`), and when a manager is told about a budget (`warn`: the share of it spent).
export const TB = freeze({ approve: ['overbudget', 'claim', 'gear-buy', 'dept'], cats: ['Travel & mileage', 'Food', 'Gear', 'Hire', 'Software & subscriptions', 'Media & storage', 'Fees', 'Other'], what: 300, note: 1000, photos: 3, photoEdge: 1200, photoBytes: 220 * 1024, boxes: 60, warn: 0.8, keepDays: 730, wishes: 500, magic: 'vdex-org claim v1' });
// A rate card (B4c, idea 7: js/org/rates.js): what each row prices (a crew role by its name, an equipment item by its id,
// or a category of equipment by its name), the rates a row may carry (day, half day, hour, overtime hour, kit fee), and
// how much a card holds. One card is the team's default; others name the clients they are for.
export const RATES = freeze({ what: ['role', 'gear', 'cat'], units: ['day', 'half', 'hour', 'ot', 'kit'], rows: 500, clients: 200, name: 80 });
// A person's own calendar feed (B4c, idea 17: js/org/feed.js, cloudflare/org/feeds.mjs): an address with a long random
// secret (`key` b64u characters) that a calendar app subscribes to. The person's own device writes its text, readable,
// on the team's server: at most `bytes`, `putsDay` writes a day; the server serves it `getsHour` and `getsDay` times
// per feed, and a requester that asks for addresses that are no feed is stopped after `missesHour` in an hour.
export const FEED = freeze({ key: 43, bytes: 256 * 1024, putsDay: 48, getsHour: 60, getsDay: 600, missesHour: 20, events: 1000, fields: ['title', 'place', 'call', 'notes', 'holds'] });
// Client share links (B5a, idea 18: js/org/clinks.js, js/org/clinks-ui.js, js/org/client-page.js, client.html,
// cloudflare/org/clinks.mjs; docs/organisations-design.md §15.18). A read-only page for someone outside the team: the
// maker's device seals a snapshot of one booking (what they ticked: `parts`) under a key that lives only in the link's
// #fragment; the server keeps the sealed snapshot under a random `id` (22 b64u characters, 128 bits) and serves it only
// to a request that proves it holds the key (`proof`). `days` by default, `maxDays` at most; a passcode (at least
// `passMin` characters) is stretched with PBKDF2 (`pbkdf` rounds) into the key, and the server lets `triesHour` and
// `triesDay` wrong proofs a link. A snapshot is at most `snapBytes` sealed; at most `files` files of `fileBytes` each and
// `linkBytes` in all a link (counted in the team's files). At most `perTeam` live links a team and `perBooking` a
// booking; a link is written at most `putsDay` times a day; read at most `getsHour` and `getsDay` times; a requester
// that asks for links that are none is stopped after `missesHour` in an hour. `metaSealed`: what the maker's devices
// keep of a link (its key, what it shows), sealed to them. `keepEvery`: how often a kept-up-to-date link is looked at.
export const CLINK = freeze({ id: 22, key: 43, days: 30, maxDays: 180, passMin: 6, pbkdf: 310000, snapBytes: 512 * 1024, files: 10, fileBytes: 25 * 1024 * 1024, linkBytes: 100 * 1024 * 1024, perTeam: 50, trialTeam: 5, perBooking: 5, putsDay: 48, getsHour: 120, getsDay: 1000, missesHour: 20, triesHour: 5, triesDay: 20, metaSealed: 16 * 1024, keepEvery: 10 * 60e3,
  parts: ['schedule', 'location', 'crew', 'contacts', 'callsheet', 'deliverables', 'notes', 'files', 'money'] });
// Chat rooms (§9.1). The general room is sealed with the team key; a booking's room with the bookings key.
export const ROOM_GENERAL = 'g';
export const roomOfBooking = blind => 'b.' + blind;       // blind: the booking record's server key (§8.3)
export const scopeOfRoom = room => (room === ROOM_GENERAL ? 'team' : /^b\.[A-Za-z0-9_-]{22}(\.d[1-9][0-9]{0,2})?$/.test(room) ? 'bookings' : /^d\.[A-Za-z0-9_-]{22}$/.test(room) ? 'team' : null);
// A shoot day's room, the "unit" chat (B5b, idea 12; design §15.19): the booking's room and the day's stable id (`d1`,
// `d2`… js/org/unit.js; never its date, so a day that moves keeps its room), sealed always with the room's own key
// (FLAGS.room: an older Vdex knows no such room and leaves it out of every list, as a department's). Its key is worked
// out from the Bookings key as a booking room's is (envelope.js roomKeyOf), so a freelancer or guest is given only the
// days that are theirs (shares.js), and the server lets them into those alone (cloudflare/org/unit.mjs). `rooms`: the
// day rooms a booking may have, live and deleted together (the server refuses a new one past it); `idMax`: the highest
// day id; `crew`: the people a day may name.
export const UNIT = freeze({ rooms: 60, idMax: 999, crew: 500 });
export const DAY_ID = /^d[1-9][0-9]{0,2}$/;
export const roomOfDay = (bookingRoom, day) => bookingRoom + '.' + day;
export const dayOfRoom = room => { const m = /^(b\.[A-Za-z0-9_-]{22})\.(d[1-9][0-9]{0,2})$/.exec(String(room)); return m ? { booking: m[1], day: m[2] } : null; };
// A department's room (B2, idea 8): named by the department's random id (team:main `depts`), sealed with the team key like
// General. An older Vdex knows no such room and leaves it out of every list (it never refuses one).
export const roomOfDept = id => 'd.' + id;
// Who may be in a room (B2): one who holds its scope; a department's room only the team's admins and members (a
// freelancer given the team's chat has General, never a department's). The server asks it on every road to a room.
// `shared` (B2, December): the booking rooms shared with a freelancer or guest (the server's `shares` rows, a device's
// opened shares): they may be in those, and no other booking's (a guest only reads: mayPost).
const inShared = (shared, room) => !!shared && (shared instanceof Set ? shared.has(room) : Array.isArray(shared) && shared.includes(room));
export const mayRoom = (role, scopes, room, shared = null) => { const s = scopeOfRoom(room); return !!s && ((Array.isArray(scopes) && scopes.includes(s) && (!String(room).startsWith('d.') || role === 'admin' || role === 'member')) || (s === 'bookings' && (role === 'freelancer' || role === 'guest') && inShared(shared, room))); };
// How many departments a team has at most, and how long a name may be.
export const DEPTS = freeze({ max: 50, name: 40 });
// The team space's sections, in the drum's order: alphabetical by the names shown, as on the personal drum (Vdex 1.7.14;
// gear is Equipment). A page of PAGES shows when it is granted; the rest always show. The team's last section is kept
// by its id (STORAGE.tab), never by its place, so this order can change.
export const TEAM_TABS = freeze(['bookings', 'budget', 'crew', 'gear', 'field', 'insurance', 'settings', 'tcnotes', 'team', 'venues']);
export const TAB_PAGE = freeze({ bookings: 'bookings', crew: 'crew', gear: 'gear', venues: 'venues', insurance: 'insurance', tcnotes: 'tcnotes' });

/* ------------------------------------------------ the log (§7) ------------------------------------------------ */
export const LOG_OPS = freeze({
  genesis: 'genesis',     // the first entry: the admin, their device, the recovery key, every scope at epoch 1
  invite: 'invite',       // admin: an address's hash, a member id, pages, an expiry, and a join link's key if one was made
  uninvite: 'uninvite',   // admin: cancel an invitation
  lapse: 'lapse',         // any member's device: an invitation ran out (as uninvite; a link's scopes fall due)
  admit: 'admit',         // let a device in: via auto | admin (with the device's own join request) | link | recovery
  drop: 'drop',           // take a device out: its own member, or the admin
  remove: 'remove',       // admin: take a member out
  leave: 'leave',         // a member's own device: the member leaves
  pages: 'pages',         // admin: a member's pages
  rotate: 'rotate',       // a new key (epoch) for a scope
  settings: 'settings',   // admin: admission auto | strict
  recovery: 'recovery',   // admin: a new recovery key, with wraps of every scope and epoch for it
  terms: 'terms',         // admin: agreed to a newer version of the organisation terms
  end: 'end',             // admin: the team is deleted
  admins: 'admins',       // admin (B6, Enterprise): a member made an admin, or an admin a member; the primary admin's step-down names the heir
});
export const ADMIT_VIA = freeze(['auto', 'admin', 'link', 'recovery']);
export const ADMISSION = freeze(['auto', 'strict']);
// Make smaller (§9.6.1): the team's level (team:main `smaller`), and one message's. The first is the default.
export const SMALLER_LEVELS = freeze(['standard', 'high', 'original']);
// Sending defaults (team:main `send`, only an admin's device writes it): what is ticked to begin with when someone in the
// team sends a booking. `share`: the parts of Share with crew (js/crew-link.js PARTS); `sheet`: what a new call sheet
// includes (js/callsheet.js INCLUDE). Each is { part: true | false }; a part the admin has not chosen keeps Vdex's own
// default. Only these parts: nothing the personal Vdex leaves out of a send (prices, rates, notes it never sends) can be
// ticked on. sendDefaults(main) → { share, sheet }, each holding only the parts the admin chose.
export const SEND = freeze({
  share: ['client', 'crew', 'contacts', 'scenes', 'shots', 'kit', 'deliverables', 'rules', 'notes'],
  sheet: ['scenes', 'sun', 'rules', 'contacts', 'kit', 'notes'],
});
export const sendDefaults = main => {
  const s = main && typeof main === 'object' && main.send && typeof main.send === 'object' ? main.send : {};
  const pick = part => { const o = s[part] && typeof s[part] === 'object' && !Array.isArray(s[part]) ? s[part] : {}; return Object.fromEntries(SEND[part].filter(k => typeof o[k] === 'boolean').map(k => [k, o[k]])); };
  return { share: pick('share'), sheet: pick('sheet') };
};
// What a file in a message may carry that an older Vdex refuses (`z`, `raw`, `hash`): a device says it reads them in its
// own record (`dev:` `reads`), and they are sent only once every device of the team has said so (§9.6.1).
export const FILE_READS = 1;
// The text each signature covers begins with one of these (a signature made for one purpose never counts for another).
export const SIGN = freeze({ log: 'vdex-org log v1\n', rec: 'vdex-org rec v1\n', msg: 'vdex-org msg v1\n', wrap: 'vdex-org wrap v1\n', refuse: 'vdex-org refuse v1\n', join: 'vdex-org join v1\n', auth: 'vdex-org auth v1\n', link: 'vdex-org link v1\n', archive: 'vdex-org archive v1\n', keep: 'vdex-org keep v1\n', share: 'vdex-org share v1\n', act: 'vdex-org act v1\n', actkey: 'vdex-org actkey v1\n', gout: 'vdex-org gout v1\n', gear: 'vdex-org gear v1\n', appr: 'vdex-org appr v1\n', feeds: 'vdex-org feeds v1\n', lockword: 'vdex-org lockword v1\n', policy: 'vdex-org policy v1\n', sso: 'vdex-org sso v1\n', ssoFinish: 'vdex-org sso-finish v1\n', scimLift: 'vdex-org scim-lift v1\n' }); // (sso, ssoFinish: a device starting a company sign-in, and taking its hand-back, B6; scimLift: an admin letting back in someone the staff list locked out, B6; lockword: a freelancer's or guest's word on their lock, signed inside its sealed box, B5d; appr: a step of an approval, B4b; gout: a gear item's check-out or check-in, B3a; gear: who wrote an equipment log entry or set its condition, B3b)
// Lengths, in b64u characters (§6.1). hash: a whole SHA-256, as hashOf() gives it and as prev, state.head and every
// head.h carry it. id: what follows d_, t_ (the first 22 of a hash); a message id; an address hash. hh: the first 22
// of the writer's log head, in a record or message. pv: the mark of the version before.
export const CHARS = freeze({ hash: 43, id: 22, hh: 22, kc: 22, blind: 22, pv: 16 });
// HKDF info strings and other labels (§6.2).
export const INFO = freeze({ wrap: 'vdex-org wrap v1', rec: 'vdex-org rec key v1', msg: 'vdex-org msg key v1', blind: 'vdex-org blind v1', kc: 'vdex-org kc v1', recovery: 'vdex-org recovery v1', link: 'vdex-org link v1', cache: 'vdex-org cache v1', safety: 'vdex-org safety v1', file: 'vdex-org file v1', share: 'vdex-org share v1', room: 'vdex-org room v1' });
export const MAGIC = freeze({ rec: 'VXR1', msg: 'VXM1', wrap: 'VXW1', bundle: 'VXB1', pack: 'VXP1' }); // the first 4 bytes of each sealed thing
export const FLAGS = freeze({ gone: 1, room: 2 }); // envelope flags byte: bit 0, a tombstone; bit 1, a booking's message sealed with its room's own key (ROOM_READS)

/* ------------------------------------------- socket frames (§9.8) ------------------------------------------- */
export const FRAMES = freeze({
  // server → device
  hello: 'hello',   // { head, cursor, billing }
  sync: 'sync',     // { c }           something changed: pull
  msg: 'msg',       // { room, seq, id, ver, mid, e, f, at, ct }
  read: 'read',     // { room, seq }   another of this member's devices read up to here
  join: 'join',     // { req, strict? } a device asks to be let in (strict: only an admin may, whatever `admit` says)
  bill: 'bill',     // { billing }
  handover: 'handover', // { mid }     the primary admin stepped down and asks this member to take over (B6)
  domainNotice: 'domainNotice', // { domain, what }  to admins: something about a domain the team proved (B6: lapsing, or another team's proof; `sso-failing`, `sso-relink`: its company sign-in; `policy`, `setup`: another admin changed it, which only an open card reads again)
  scimWaiting: 'scimWaiting', // {}   to admins: the staff list from the company's provider changed: read it again (B6, Part C)
  scimGone: 'scimGone', // { mid }     to admins: the company's provider says this member has left (B6, Part C)
  bye: 'bye',       // { code }        closed for a reason of ERR (removed, ended, closed, replaced…)
  // device → server
  mark: 'mark',     // { room, seq }
});
export const PING = 'ping', PONG = 'pong'; // answered by the runtime without waking the object
export const BYE = freeze(['replaced', 'removed', 'ended', 'closed']); // a bye frame's code

/* ---------------------------------------- limits and quotas (§10.8, §16) ---------------------------------------- */
const KiB = 1024, MiB = 1024 * KiB, GiB = 1024 * MiB, MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const LIMITS = freeze({
  // sealed sizes (what the server stores and counts), in bytes
  // (as built: a wrap is 166 bytes, the recovery bundle and a link's package 112, a tombstone 512)
  recordSealed: 1 * MiB, messageSealed: 64 * KiB, logEntry: 8 * KiB, wrapSealed: 256, bundleSealed: 4 * KiB, packSealed: 4 * KiB,
  envelopeOverhead: 38,             // header 22 (magic 4, flags 1, scope 1, epoch 4, nonce 12: §8.3) + tag 16
  // chat
  // messageText counts characters (code points), not UTF-16 units. thumbsBytes is of the pictures; as the base64 text a
  // message carries they total at most 41,000 characters, which envelope.js checks.
  messageText: 4000, messageFiles: 10, thumbsBytes: 30000, thumbMinBytes: 2000, mentions: 50, roomKept: 200,
  // files
  // chunks are numbered from 0; one file key seals one sequence of bytes only (§9.6)
  chunk: 4 * MiB, chunkSealed: 4 * MiB + 16, fileBytes: 200 * MiB, fileChunks: 50, fileName: 200, uploadsOpen: 20, uploadHours: 24,
  blobsCache: 50 * MiB, drivePiece: 8 * MiB,
  photoEdge: 2560, photoQuality: 0.85, thumbEdge: 320,
  // people
  guestsFree: 10, guestDays: 45,    // B2: guests take no seat, at most this many at once; a guest's access lasts at most this many days
  // …from the entry that gives or moves the end (the owner's decision of 10 December 2026). An entry signed before
  // guestDaysCut could name guestDaysWas: it stands, as a log is never rewritten (log.js roleOk; never lowered or moved).
  guestDaysWas: 90, guestDaysCut: Date.UTC(2026, 11, 10),
  guestRemindDays: 7,               // B2: from this many days before a guest's end their admin is asked to extend it or remove them (js/org/guest-ends.js)
  sharesAllEvery: 60e3, // B2: the admin's list of every share, at most once a minute a team (it reads every row; §16.3)
  sharesPerMember: 200, shareSealed: 768 * KiB, // B2: bookings shared with one freelancer or guest; one share's sealed text, in characters (a POST carries at most pushBytes of them)
  devicesPerMember: 5, extraSeatsMax: 200, invitationsOpen: 50, invitationDays: 14, invitationsPerAddress: 5,
  joinWaitingPerMember: 3, joinWaitingPerTeam: 30, joinsPerRequesterHour: 3, joinsPerRequesterDay: 6, nameChars: 80, labelChars: 40,
  recoveryTriesDay: 5,
  // the log
  logEntries: 20000, logAdminExtra: 2000, logBatch: 20,
  rotatesPerDay: 60,                // keys an admin changes in a day that are not due (a due key is always changed): each is a wrap for every holder, kept
  logPerMemberDay: 30,              // drop and leave by a member's devices, and admits of that member's devices; never rotate or lapse; never an admin device (§7.1)
  admitsPerMemberDay: 5,            // of those, admissions of one member's devices
  dropOlderHours: 24,               // a device admitted less than this ago cannot drop its member's older devices (the server's check, `too-new`)
  wrapsBatch: 50,                   // signature checks in one request, inside Workers Free's processor time
  wrapRefusals: 3,                  // refusals, per sending member and refusing member, after which that sender's wraps are not taken for that receiver (§6.4)
  // sync
  pushItems: 50, pushBytes: 8 * MiB, syncItems: 200, syncBytes: 4 * MiB, roomPage: 50, exportPage: 200, jsonBody: 64 * KiB,
  unreadCounted: 1000,              // a room's unread count is first made among its newest this many messages (then kept: §9.4)
  // sign-in
  codeMinutes: 15, codeTries: 5, codesPerAddressHour: 5, codesPerAddressDay: 4, codesPerRequesterDay: 5, codesPerOfficeDay: 30, startCodesPerRequesterDay: 3, // (from 5 to 30, with the day's email: cloudflare/org/meter.mjs)
  tokenDays: 30, ticketSeconds: 30, buyTicketMinutes: 10, ticketKeptHours: 48, verifyAgainMinutes: 10,
  buyTicketsDay: 20,                // Buy tickets a team is given in a day (one unused of a kind at a time)
  seatSubsMax: 20,                  // seat subscriptions a team may hold (each Add seats is one; deleting the team cancels each)
  storageAddGiB: 2000, storageSubsMax: 10, // extra storage a team counts at most, and its storage subscriptions (idea 24: ADDON below)
  // requests
  requestsDay: { trial: 5000, paid: 100000, readonly: 1000 },
  deviceBurst: 240, devicePerSecond: 4, bulkPerMinute: 60, openPerMinute: 30, openPerDay: 300, // open: requests with no sign-in, per requester
  deviceShareOfDay: 0.25,           // one device may use this part of its team's requests for the day
  writesPerRequest: 2, writeBytesPerRequest: 64 * KiB, // a team's day of pushed records: twice its requests in items, and 64 KiB a request in bytes (a push counts its work, not one request)
  adminReadsDay: 2000,              // an admin's syncs and log reads past the team's day (or its quarter): an allowance of their own, then `busy-day`
  refusedPerSignInDay: 20,          // refusals after which the Worker answers a sign-in without calling the object
  socketsPerDevice: 1,
  socketFramesBurst: 60, socketFramesPerSecond: 1, // frames a socket may send (every one wakes the team's object and is billed): 60 at once, then one a second
  // the weekly licence check (§10.13): what a person's normal use stays below (a phone, a laptop and the desktop app;
  // a computer replaced; travel, where every device moves together)
  checkClashDays: 3,                // days of a week on which two devices of one member were used in the same hour from two countries
  checkClashDaysWeak: 6,            // …when one of the two is a phone or tablet (roaming data shows home, a laptop's VPN another country)
  checkNewDevices: 4,               // new devices for one member in a week, past the member's first week
  checkSwapMin: 3, checkSwapShare: 0.3, // members out and new members in, in a week: at least this many, and this share of the seats
  checkReturns: 2,                  // people taken out and let in again, in a week
  checkCodeNew: 3,                  // computers that came onto one desktop code in a week, past its first week, in place of others
  checkCodeShare: 0.3,              // …and at least this share of the code's seats (a 20-seat studio replaces more)
  checkCodeCopies: 2,               // copies of one installation found on one desktop code in a week
  checkQuotaOver: 1.05,             // stored past the quota by more than this share (the quota refuses writes: more is a mistake)
  checkWeeks: 4,                    // weekly checks in a row that find something before a ban: the warning, then three more
  checkKeptWeeks: 5,                // weeks the findings are kept (longer only while a ban stands)
  // the admin activity log (B2, idea 9): one sealed entry is at most this; a team keeps at most this many entries and
  // bytes of them (the oldest go first), whatever its keeping setting says
  activitySealed: 16 * KiB, activityRows: 20000, activityBytes: 32 * MiB, activityPage: 200,
});
export const QUOTA = freeze({
  trial: { files: 500 * MiB, text: 50 * MiB },
  paid: { files: 25 * GiB, filesPerExtraSeat: 2 * GiB, text: 500 * MiB },
  warnAt: 0.8,                                // the admin is told at 80% of a quota
  freeAll: { files: 8 * GiB, text: 3 * GiB, requestsDay: 60000 }, // every unpaid team together, while the account is on Workers Free (§16.2)
});
export const filesQuota = (state, extraSeats = 0) => (state === 'trial' || state === 'unpaid' ? QUOTA.trial.files : QUOTA.paid.files + Math.max(0, Math.floor(extraSeats) || 0) * QUOTA.paid.filesPerExtraSeat);
export const textQuota = state => (state === 'trial' || state === 'unpaid' ? QUOTA.trial.text : QUOTA.paid.text);
// The sizes a sealed record or message may have: content is padded up to the next of these, so the server learns a
// size class and no more, and a sealed thing is never over its limit (the limit is itself a size).
export const padSizes = max => { const out = []; for (let n = 256; n < 64 * KiB && n <= max; n *= 2) out.push(n); for (let n = 64 * KiB; n <= max; n += 64 * KiB) out.push(n); return out; };
export const padTo = (plainBytes, max) => { const need = plainBytes + 1 + LIMITS.envelopeOverhead; return padSizes(max).find(n => n >= need) || 0; }; // 0: too large
export const BILLING = freeze({
  states: ['trial', 'paid', 'late', 'readonly', 'unpaid', 'ended'], // unpaid: started after the free trial was used, not paid yet
  trialDays: 14, trialsAtOnce: 10, unpaidDays: 14, unpaidWarnDays: 3,
  trialsPer30Days: 20, trialsPerRequester30Days: 1, // defaults of ORG_TRIALS_PER_30_DAYS and ORG_TRIALS_PER_REQUESTER (ORG_PLAN=free only)
  readonlyDays: 183,          // decision 3: six months
  lastWeekDays: 7,            // decision 3: banner, sheet and a daily email
  overSeatsNoticeDays: 14,    // decision 10
  baseSeats: 10, basePrice: 1000, seatPrice: 100, currency: 'USD', taxCode: 'txcd_10103001',
  archiveMonths: 12,          // decision 11
  archiveNoticeDays: 30,      // a booking says for this long that it will be archived
  eventDays: 30, webhookSeconds: 300, // Stripe event ids kept; how old a webhook's signature may be
});
export const seatsOf = extraSeats => BILLING.baseSeats + Math.max(0, Math.floor(extraSeats) || 0);
export const EMAILS = freeze({
  perDay: 30,                                   // decision 15, for all organisation email together
  classes: { start: 4, code: 10, invite: 8, notice: 8 }, // each has its own share: codes to start a team; codes to join, recover or forget
  lastWeekReserved: 7,                          // of the notices' share
  codesPerTrialTeamDay: 3,                      // codes to addresses in, or invited to, one trial team
  codesUnpaidShare: 6,                          // of the codes' share, at most this many for addresses in no paid team, together: the rest is kept for paid teams' members
  invitePerTeamDay: { trial: 5, paid: 10 }, sendsPerInvitation: 3, resendMinutes: 10,
  tries: 3, devicePerMemberDay: 1,
  kinds: ['code', 'invite', 'device', 'trial-ending', 'trial-ended', 'unpaid-ending', 'card-failing', 'readonly', 'last-week', 'over-seats', 'deleted', 'wound-down', 'service-notice', 'breach', 'subprocessor'],
});
export const TIMES = freeze({
  pollMs: 60e3, pollChatMs: 15e3,                 // the polling fallback (§9.8): never reset by a failed reconnect
  reconnectMinMs: 1e3, reconnectMaxMs: 60e3, socketGiveUpAfter: 3, socketRetryMs: 10 * MIN,
  helloMs: 5e3, pingMs: 25e3,
  statusMs: 6 * HOUR, statusTeamMs: HOUR,         // how often a device asks /org/status
  outboxRetryMs: [2e3, 5e3, 15e3, 60e3, 5 * MIN], heldRetryMs: 30e3, joinPollMs: 3e3, busyWaitMs: 30e3, tabBeatMs: 5e3,
  earlyMs: 1500,                                  // how long a start may wait for the team's cache (never for the network)
  firstUseWaitMs: 2000,                           // how long a first start holds the walkthrough for the licence's status answer
  clockSkewMs: 10 * MIN,                          // how far a log entry's time may be from the server's
  day: DAY,
});

/* ------------------------------------------------ error codes ------------------------------------------------ */
// Every refusal is JSON { error: <code>, … } with the HTTP status given here. `retry` (ms) comes with 429.
export const ERR = freeze({
  'not-ready': 503, closed: 503, beta: 403, apps: 403, proto: 426, terms: 409,
  'bad-request': 400, 'too-large': 413, method: 405, 'not-found': 404, unauthorised: 401, forbidden: 403, server: 500,
  busy: 429, 'busy-day': 429, 'mail-cap': 429,
  code: 403, tries: 403,
  head: 409, conflict: 409, epoch: 409, replay: 409, 'bad-entry': 422, 'bad-wrap': 422, 'wrap-refused': 409,
  'read-only': 402, 'over-seats': 402, seats: 402, 'quota-text': 402, 'quota-files': 402, 'quota-free': 402, 'file-size': 413,
  devices: 409, 'too-new': 409, 'other-team': 409, 'not-invited': 403, invited: 409, member: 409, self: 409, expired: 410,
  'in-team': 409, removed: 403, ended: 410,
  banned: 403, // the weekly licence check (§10.13): this sign-in may not sign in to any team until the owner lifts it
  clock: 409, // a signed choice dated too far from the server's clock (the team's calendar-links switch): the device's clock is wrong
  'feeds-off': 409, // the team's admin turned calendar links off for the whole team: no feed is turned on or written (B4c, owner's decision)
  'links-full': 409, // the team (or the booking) has as many live client links as it may (B5a: CLINK.perTeam, perBooking)
  'digest-off': 409, // the email summary is switched off for now (ORG_DIGESTS_PER_DAY 0): it cannot be turned on (B1, idea 19)
  enterprise: 402, // B6: that needs the team on Enterprise
  'admins-max': 409, // B6: the team has as many admins as Enterprise allows (ENTERPRISE.admins)
  'primary-only': 403, // B6: only the primary admin may do that (recovery words, ending the team, new terms, the primary's devices)
  handover: 409, // B6: a step-down is waiting for the new primary admin's recovery words: nothing else is taken until then
  'domain-held': 409, // B6: another team has proven that domain (`how`: its proof's kind, never which team)
  'domain-proof': 409, // B6: that domain cannot be proven, or is not yet (`why`)
  'strict-needed': 409, // B6: company sign-in and the staff list need each new device approved by an admin (the team's `admit` is `auto`)
  'sso-strict': 409, // B6: …and while either is on, `admit` cannot go back to `auto`
  'sso-relink': 409, // B6: another company account is linked to that address, or that account to another address: an admin unlinks it first
  'sso-link': 409, // B6: this company sign-in cannot be used for that (`why`: off, primary)
  'sso-only': 403, // B6: that address signs in with its company here (with `why`: company sign-in only cannot be turned on, or its setup turned off)
});
// Refusals a device meets when it opens something another device wrote (never sent by the server).
// `hole`: a message names one before it that this device should hold and does not: fetch that part again, then `chain`.
// `ahead`: it names a log head the server has not shown this device: pull; if still ahead, refuse it and raise the notice
// that names its signer, never the history alert (§7.6). `merge` is D2's (a failed three-way merge); K never throws it.
export const REFUSED = freeze(['format', 'sig', 'writer', 'kind', 'shape', 'stale-head', 'replay', 'chain', 'hole', 'ahead', 'epoch', 'size', 'merge']);
// What a KeyError and an OrgLogError carry (§25.1, §25.3).
export const KEY_ERRORS = freeze(['format', 'sig', 'open', 'kc']);
export const LOG_ERRORS = freeze(['chain', 'time', 'sig', 'signer', 'admin', 'member', 'pages', 'devices', 'known-device', 'expired', 'via', 'req', 'proof', 'not-due', 'epoch', 'recovering', 'ended', 'format', 'bad-wrap', 'admins-max', 'primary-only', 'handover']);
// A wrap a device will not take, as it reports it (POST …/wraps/refuse).
export const WRAP_REFUSALS = freeze(['sig', 'kc', 'open', 'writer']);

/* ---------------------------------------- what a device keeps (§5) ---------------------------------------- */
export const STORAGE = freeze({
  space: 'logi-space',                 // localStorage: { v, tid, show: 'personal' | 'team' }: this device is in a team
  status: 'vdex-org-status',           // localStorage: { mode, apps, at }: what the server last said (absent: off)
  asked: 'vdex-org-asked',             // localStorage: the first-use question was answered on this device
  tab: 'logi-team-tab',                // localStorage: the team space's last section, by id
  tabLock: 'logi-team-tab-lock',       // localStorage: a heartbeat, where the browser has no Web Locks (§5.7)
  idb: 'logi-team',                    // IndexedDB
  stores: ['meta', 'log', 'recs', 'out', 'msgs', 'blobs'],
  lock: 'vdex-team',                   // navigator.locks, and the BroadcastChannel's name
  offline: 'logi-org',                 // a cache whose presence tells the service worker to keep the team's files offline
});
// meta keys of IndexedDB logi-team (each value sealed, §5.5). `chat:<room>` holds a room's read mark and oldest seq kept.
export const META_KEYS = freeze(['session', 'device', 'ring', 'state', 'head', 'cursor', 'billing', 'draft', 'joining', 'held', 'notices', 'floors', 'settings', 'standin']);
export const META_PREFIXES = freeze(['chat:', 'conflict:', 'upload:']);
export const HASH = freeze({ link: '#team=', start: 'start', join: 'join' }); // index.html#team=start | join | <a join link>

/* ------------------------------------- the personal start's budget (§4.2, §17) ------------------------------------- */
// Organisations must cost a personal start nothing. The baseline (the start-up modules' bytes) is a constant in spec
// 50, which the lead raises when a fix to Vdex itself is merged; these are what this build may add to it.
export const BUDGET = freeze({ startupModules: 35, growth: { D1: 6000, U1: 4000, U3: 6000 }, growthAll: 16000, markerBlockBytes: 1500, bootBytes: 6000 });

/* --------------------------- keeping: the archive rule, retention, storage, the digest (B1) --------------------------- */
// Idea 23: a team's archive rule, sealed in team:main as `archive: { auto, months }` (only an admin's device writes it;
// the server cannot read it). `months`: after a booking's last day it leaves the lists and waits for the archive; `auto`:
// an admin's device that has Google Drive signed in archives it by itself (js/org/archive.js), at most once a day.
// Idea 25: how long the server keeps a team's chat messages, its files and its archived bookings' notes, by the admin's
// choice (`kv` keep, set by POST …/keep, signed): days, 0 meaning while the team exists (the privacy notice's longest).
// Deleted by the team's alarm, by the times the server holds (metadata only: it opens nothing), once a day.
export const KEEP = freeze({
  archiveMonths: [6, 12, 18, 24, 36],
  chatDays: [0, 30, 90, 180, 365, 730, 1095],     // a chat message, from when it was last written (its edit or deletion)
  filesDays: [0, 30, 90, 180, 365, 730, 1095],    // a photo or file sent in a chat, from when its upload finished
  archDays: [0, 365, 730, 1095, 1825, 2555],      // an archived booking's note (and the booking's tombstone), from its archiving
  actDays: [90, 180, 365, 730, 1095],             // an entry of the admin activity log, from when it was written (B2, idea 9); never longer than 3 years
  actDefault: 365,
  perRun: 500,                                    // rows of each kind one alarm deletes; it comes back a minute later for more
});
export const archiveRule = main => { const a = main && typeof main === 'object' && main.archive && typeof main.archive === 'object' ? main.archive : {}; return { auto: a.auto === true, months: KEEP.archiveMonths.includes(a.months) ? a.months : BILLING.archiveMonths }; };
// Idea 24: extra storage, bought by the admin like seats (a yearly subscription of its own for each purchase, through a
// Payment Link of its own for each size: ORG_PAYMENT_LINKS store50=plink_…, ORG_STORAGE_URLS store50=https://…). Each
// adds its size in GiB (times its quantity) to the team's room for files, up to LIMITS.storageAddGiB. Prices in USD a year.
export const ADDON = freeze({
  sizes: freeze({ store50: 50, store200: 200, store1000: 1000 }),
  prices: freeze({ store50: 50, store200: 200, store1000: 2000 }),
});
export const isAddon = kind => Object.prototype.hasOwnProperty.call(ADDON.sizes, kind);
// B6: the Enterprise tier, a monthly subscription of its own on top of the team plan (a Payment Link of its own:
// ORG_PAYMENT_LINKS ent=plink_…, ORG_ENT_URL). It never outlives the base. Price in USD a month; `admins`: the most a
// team may have on it (the primary admin and two more, each of the two taking a seat).
export const ENTERPRISE = freeze({ kind: 'ent', price: 200, every: 'month', admins: 3 });
export const isEnt = kind => kind === ENTERPRISE.kind;
// B6, Part C: a company's identity provider (Okta, Entra) keeping the team's list of people (SCIM 2.0,
// cloudflare/org/scim-proto.mjs), on Enterprise: its requests a minute, counted by the team, and the people it may list.
// `leaveMin`: how many more changes a minute are taken past `perMin` (a removal is never late for the list's sake);
// `bodyBytes`: the longest request; `list`: a page of the staff list; `badMin`: wrong tokens a minute from one requester;
// `quietHours`: how long without a word before the admins are told; `providers`: what an admin may say it is.
export const SCIM = freeze({ perMin: 600, leaveMin: 120, users: 5000, bodyBytes: 64 * 1024, list: 200, badMin: 30, quietHours: 24, providers: ['okta', 'entra', 'other'] });
// The room for files with the extra storage a team counts (`storage`, GiB, as the server's billing answer gives it).
export const filesQuotaWith = (state, extraSeats, storage) => filesQuota(state, extraSeats) + (state === 'trial' || state === 'unpaid' ? 0 : Math.max(0, Math.floor(Number(storage)) || 0) * GiB);

/* ------------------------------------------- the admin activity log (B2, idea 9) ------------------------------------------- */
// Who did what and when, for the team's admins only. Each entry is sealed on the device that did the thing, to the
// team's activity key: a P-256 key pair whose public half is in team:main (`act: { n, pub, kc, to }`, written by an
// admin's device, so every member's device can seal to it and none can swap it), and whose private half only admin
// devices hold, sealed for each of them (POST …/activity `keys`, a box per device and sender). The server keeps an
// entry's sealed bytes, the time it came and the push's answers (`ok`), and opens nothing: it never learns names or
// titles. Membership changes are read from the signed log itself; payments and seats from the server's own billing.
// An older Vdex writes no entries and never asks for them: nothing it reads changes.
export const ACT = freeze({
  magic: 'VXA1', box: 'VXK1',                   // an entry: magic | n (u32) | ephemeral pub (65) | nonce (12) | AES-GCM; a box of the key ring alike
  info: 'vdex-org act v1', boxInfo: 'vdex-org actkey v1',
  v: 1,
  ops: ['new', 'edit', 'gone', 'archive', 'files+', 'files-', 'keep', 'policy'], // what a device writes (policy: the team's session length, B6; an older Vdex skips an op it does not know) (membership and billing are read, never written)
  title: 80, fields: 12, field: 32, acts: 50,   // an action's title in characters, its fields named at most
  boxes: 60,                                    // boxes of the key a team keeps (admin devices x senders)
  ring: 24,                                     // activity keys an admin device holds at most (each rotation adds one)
  upkeepMs: 6 * HOUR,                           // how often an admin's device looks after the key (new admin devices, rotation)
});
export const actKeyOk = a => !!a && typeof a === 'object' && Number.isSafeInteger(a.n) && a.n >= 1 && typeof a.pub === 'string' && /^[A-Za-z0-9_-]{87}$/.test(a.pub) && typeof a.kc === 'string' && /^[A-Za-z0-9_-]{22}$/.test(a.kc);

/* ------------------------------------- the enforced device lock (B5d, idea 11) ------------------------------------- */
// An admin's rule that every device that opens the team uses Vdex's own lock (js/lock.js: a PIN, fingerprint or face,
// the vault) within limits. Kept in team:main (`lock`, signed by the admin's device like the rest of the team's
// settings) and sent with that push as the item's own `lock` (the same object, lockOf below), which the server keeps
// (kv `lock`) and says in every pull to every device of the team, since a guest and a freelancer outside the team's chat
// hold no key to team:main. While it is on the server keeps a Vdex from before it out of the team's data: a request that
// does not say it reads LOCK_READS (the X-Org-Reads header, which every request of this build carries) is refused
// `proto` (why `lock`), as the approvals floor refuses a push (§15.15), and so is a socket opened under such a ticket.
//   max   the longest wait before Vdex locks once it is left, in minutes (js/lock.js AUTO_LOCK; 0: straight away)
//   pin   the fewest digits a PIN may have
//   bio   'any': fingerprint, face or Windows Hello may unlock; 'bound': only where the device ties Vdex's key to it
//         (WebAuthn's PRF: js/lock.js mode 'prf'); 'off': the PIN only
//   at    when the rule was last made stricter: a device that does not keep to it is told at once, and the team stays
//         open on it for graceMs from then, after which the team is closed on that device (its own Vdex opens) until it
//         keeps to it (js/org/devlock.js). The server stamps its own `at` (its clock, when it first keeps a stricter
//         rule) and says that one; a device goes by the later of the two (B5d review: a rule set offline gets its day)
//   feeds 'stop': while the rule is on, people's own calendar feeds (B4c, §15.16) are not served (the address answers
//         as a feed that is not there; nothing is deleted, so 'keep' or the rule off serves them again). Left out, or
//         'keep': they keep working (an admin's choice beside the rule; a rule written before it has none, and keeps)
// A device says how it stands (lock on, after how long, PIN long enough, biometrics) in its own `dev:` record (`lock`),
// sealed for the team's admins and its own person's devices (a box per device, as a person's days: avail.js).
// The server cannot see a device's lock: Vdex keeps to the rule on every device that runs a current Vdex, which a
// modified client need not do (§15.21).
export const LOCK_READS = 8;
// While the rule also stops calendar links (`feeds: 'stop'`) the server holds every request to LOCK_FEEDS_READS instead:
// a Vdex from before the choice would write team:main's rule without it, and so start the feeds again unseen (B5d review).
export const LOCK_FEEDS_READS = 9;
// B6, up to three admins on Enterprise: a log that holds an `admins` entry, which a Vdex from before it cannot reduce.
// Before a team's first one every device of the team must have said it reads ADMINS_READS (the server keeps each
// device's level, from the X-Org-Reads header every request of this build carries); after it, every request is held to it.
export const ADMINS_READS = 10;
// B6, A3: how often everyone in a team signs in again (an email code, later the company's sign-in), counted in days from
// their last real sign-in, whatever they do in between. Any admin chooses it; it is a server-held policy (Team kv
// `policy`, never a log entry, so an older Vdex reads nothing new), stored with the signature of the admin's device that
// set it (SIGN.policy over { t, policy, at }), which every device checks before it shows it. A token carries `aat`, the
// time of the last real sign-in, and ends at the earlier of its 30 days and `aat` + the session; the team refuses a
// token past it at once (`unauthorised`, why `session`), and closes a socket past it (`bye` `closed`, why `session`).
// `claim`, `claimMax`: the company's own session length in its sign-in (Part B).
export const SESSION = freeze({ days: [1, 7, 30], dflt: 30, claim: 'vdex_session_days', claimMax: 30 });
// B6, Part B, company sign-in (OpenID Connect; cloudflare/org/oidc.mjs): the kinds of provider a team may set up; how long
// a sign-in may take from start to the provider's answer (minutes), the hand-back to the device that started it lasts
// (seconds: the person types their PIN first), and a first link's email code is good for (minutes); how far a provider's
// clock may be from the server's (seconds); how long a device remembers a sign-in on its way (`goingMin`); and how lately
// an admin must have signed in with the company, or tested its setup, to allow company sign-in only (`recentMin`, minutes).
export const SSO = freeze({ providers: ['okta', 'entra', 'google', 'oidc', 'auth0'], flowMin: 10, handbackSec: 300, skewSec: 300, linkMin: 15, goingMin: 15, recentMin: 60 });
export const sessionDays = v => (SESSION.days.includes(v) ? v : SESSION.dflt);
// The session length a company sent with a sign-in (whole days, 1 to SESSION.claimMax), or null; and how long before a
// session of `d` days ends the person is told.
export const claimDays = v => (Number.isSafeInteger(v) && v >= 1 && v <= SESSION.claimMax ? v : null);
export const noticeMs = d => (d === 1 ? 2 : 24) * HOUR;
// A company's email domains (B6: company sign-in). A team on Enterprise proves each by a DNS record or by a code mailed to
// one of `mailBoxes` at it; one team has a domain. A DNS proof is looked at again every `recheckDays` and lapses after
// `lapseDays` without it; a mailed one is good for `mailYears`. A DNS proof takes a domain from a team that holds it by a
// mailed code only, `displaceDays` after that team is told (cloudflare/org/domains.mjs, domainlock.mjs).
export const DOMAIN = freeze({ recheckDays: 7, lapseDays: 14, mailYears: 1, displaceDays: 7, mailBoxes: ['admin', 'administrator', 'hostmaster', 'postmaster', 'webmaster', 'it'], perTeam: 10, mailsDay: 3, mailsTeamDay: 10, warnDays: [30, 7, 1] });
export const LOCK = freeze({ max: [0, 1, 5, 15, 60], maxDefault: 5, pin: [4, 6, 8, 10, 12], pinDefault: 6, bio: ['any', 'bound', 'off'], bioDefault: 'any', feeds: ['keep', 'stop'], feedsDefault: 'keep', graceMs: 24 * HOUR, key: 'vdex-org-lock', boxes: 60, wordChars: 1024, wordsDay: 24 });
// (wordChars, wordsDay: a freelancer's or guest's word on their lock, kept by the server (cloudflare/org/lockword.mjs): the
// longest sealed box, and how many words a person may give in a day, all their devices together.)
// The rule as given, made whole: { on, max, pin, bio, at, feeds? }, or null for what is not one (`feeds` only when 'stop',
// so a rule that keeps calendar links is the same as one from before the choice). lockRule: the rule while it is on.
export const lockOf = v => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.on !== 'boolean') return null;
  if (!v.on) return { on: false };
  if (v.feeds !== undefined && !LOCK.feeds.includes(v.feeds)) return null;
  return LOCK.max.includes(v.max) && LOCK.pin.includes(v.pin) && LOCK.bio.includes(v.bio) && Number.isSafeInteger(v.at) && v.at >= 0 ? { on: true, max: v.max, pin: v.pin, bio: v.bio, at: v.at, ...(v.feeds === 'stop' ? { feeds: 'stop' } : {}) } : null;
};
export const lockRule = v => { const r = lockOf(v); return r && r.on ? r : null; };
// Calendar links stopped by the rule: it is on and says so.
export const lockFeedsStop = v => { const r = lockRule(v); return !!r && r.feeds === 'stop'; };
// When a rule set now began (`at`): as it was, unless it is stricter in any way than the one before (a shorter wait, a
// longer PIN, less biometrics), or there was none: then now, and the grace of a day starts again.
const BIO_RANK = { any: 0, bound: 1, off: 2 };
export const lockAt = (was, next, t) => (was && was.on && next.max >= was.max && next.pin <= was.pin && BIO_RANK[next.bio] <= BIO_RANK[was.bio] ? was.at : t);
// What a device's lock (js/lock.js config(): null with no PIN; autoLock in minutes, -1 only when Vdex is closed; len,
// the PIN's digits; bio with its mode, 'prf' where the key is tied to the fingerprint or face) lacks for a rule:
// 'none' (no PIN), 'wait' (locks later than the rule allows), 'pin' (too short), 'bio' (biometrics the rule does not allow).
export const lockProblems = (rule, cfg) => {
  if (!rule) return [];
  if (!cfg) return ['none'];
  const wait = cfg.autoLock == null ? 1 : cfg.autoLock, out = [];
  if (wait < 0 || wait > rule.max) out.push('wait');
  if (!((Number(cfg.len) || 0) >= rule.pin)) out.push('pin');
  if (cfg.bio && (rule.bio === 'off' || (rule.bio === 'bound' && cfg.bio.mode !== 'prf'))) out.push('bio');
  return out;
};
// The team is closed on a device that lacks something once the day of grace from the rule's `at` is over.
export const lockShut = (rule, cfg, t) => !!rule && t >= rule.at + LOCK.graceMs && lockProblems(rule, cfg).length > 0;
