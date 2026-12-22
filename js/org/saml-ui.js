// Vdex for Organisations: the SAML part of the company sign-in card (B6, Part D), for a company whose provider speaks only
// SAML. js/org/sso.js draws the card and its parts again as things change; this file only gives it what to put in them,
// made with the card's own helpers. Loaded with import(), once a team's setup is SAML's or an admin chooses it.
//
//   parts(c) → {
//     provider()        what stands in "Your provider" below the choice of provider: nodes, as sso.js put() takes them
//     trying(test)      what stands in "Test it" in place of the ordinary words and result; `test`: got.test when it is about the
//                       setup shown there, or null
//     rows()            the Notices card's rows: [{ kind, text, part }]
//     words(why, live)  a test's reason, or a refused save's, in an admin's words; '' for one that is not SAML's own
//     steps()           the text that "Send these steps to someone" sends }
//   c = { got(), team, run, sure, send, draft, tell, line, btn, flow, typed(), keep, errs(), still, may, focusOn }: the card's own of
//   those names; the four with () are asked each time, as the card replaces what they give.
export function parts(c) {
  void c;
  return { provider: () => [], trying: () => [], rows: () => [], words: () => '', steps: () => '' };
}
