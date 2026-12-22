// Vdex for Organisations, the server: company sign-in for a company whose provider speaks only SAML (B6, Part D), through
// Auth0. It is a setup like any other (ssosetup.mjs: the same two slots, tests and switches), but its details are the
// company's metadata or certificate, and what they stand for has to be made at Auth0 (auth0.mjs). What exists there is
// the Meter's list (samlmeter.mjs), which also deletes it: nothing here waits for that.
//
// A SAML setup is { provider: 'auth0', issuer, clientId, org?, connection, cfg, meta?, metaAt?, testedAt?, testedBy?, at, by,
// sig, … } as ssosetup.mjs has it, and beside those:
//   connection  the made-up name (auth0.mjs newName()) of its connection and organization at Auth0, new for every draft. Both
//               addresses the company's own provider is given follow from it (shownFor()), before anything is made
//   org         the organization's id at Auth0, once made. The connection's own id is the Meter's alone
//   meta        there only once Auth0 has the setup exactly as it is here: the first write of a save drops it
//   saml        { signIn, entity: text|null, bind: 'redirect'|'post', cert, ends, mark, certs: [{ mark, ends }], url?, key, since }
//               as js/org/saml.js gives them. `certs`: what the metadata held (10 at most). `url`: its address, kept only
//               together with a new `key`. `key` (16 hex): another for every change of who may sign for the company; the
//               links belong to it (secrets.mjs linkSet). `since`: when the last change of that kind was
//   and of the live one:
//   fresh       true from a new certificate until somebody has got in with it. Meanwhile "company sign-in only" is paused
//   open        true while Auth0 has not said that it has the change
//   last        { at, why }: how the last sign-in failed, until one works
//   was         { saml, until }: the details before the last change, which can be put back until then
//   lived       true once it has been turned on
//   warned      { mark, days }: the certificate whose end the primary admin was last told of, and how many days before
// Of these setupHash() goes by `saml`'s signIn, entity, bind, cert, url and key, and by none of the rest.
// Team kv of its own: samlUsed (true from the first save on: the team may have something at Auth0).
// In memory alone: this.samlBusy, true while a save is making things at Auth0: the Meter then waits a few minutes before it
// deletes what this team no longer names (auth0-keep `busy`; also at the team's end, team.mjs destroy()).
//
// Methods of the Team object (team.mjs adds them to its prototype). Until each is built it does nothing, or refuses.
import { refuse } from './secrets.mjs';

export const samlOps = {
  /* ---------------------------------- what an admin does (ssosetup.mjs op_sso asks) ---------------------------------- */
  // In the team's queue, with Enterprise and Vdex's client at Auth0 there: a new draft in place of the one there is. `b`,
  // `me`: as for sso_draft(). Nobody is asked.
  async samlDraft(b, me) { void b; void me; refuse('not-ready'); },
  // Outside the queue: { saml } into the draft; the signature stands, and the draft is there and is SAML's. Everything
  // else is asked here, before the first wait and again in the queue: ssoStill(b, x), ssoEnt(), ssoMay(), actTake().
  async samlSave(b, x) { void b; void x; refuse('not-ready'); },
  // Outside the queue: { saml } in place of the live setup's; and the details from before that, back again. The signature
  // stands, and nothing else has been asked.
  async samlRenew(b, x) { void b; void x; refuse('not-ready'); },
  async samlBack(b, x) { void b; void x; refuse('not-ready'); },
  // What GET shows of a SAML setup beside the rest: { acs, entity, step: 'details'|'open'|'made', signIn?, host?, ends?, mark?,
  // over?, url?, certs?, fresh?, open?, last?, down?, back?: { ends, until }, keep?, tests: 0|1 }. `slot`: 'sso' | 'ssoNext'.
  samlPub(rec, slot) { void rec; void slot; return null; },

  /* --------------------------------------------- for the sign-in (sso.mjs) --------------------------------------------- */
  // Somebody has signed in at Auth0 through this setup, whether Vdex then lets them in or not: what Auth0 noted of them is
  // to be deleted. `test`: an admin's test, after which it is done at once. Never throws.
  async samlSeen(rec, sub, test = false) { void rec; void sub; void test; },
  // A sign-in (no test) through this setup failed, for the reason `why`: the card's line, and nothing else. Never throws.
  async samlLast(rec, why) { void rec; void why; },

  /* ------------------------------------------------- in the background ------------------------------------------------- */
  // Tells the Meter which setups the team still has; all others of its are deleted at Auth0. Never throws.
  async samlSync() { /* not built */ },
  // The alarm's part. `stopped`: how long the team's clocks have stood still (domains.mjs domainTick). → when it is next
  // wanted, or null.
  async samlTick(t, stopped = 0) { void t; void stopped; return null; },
};
