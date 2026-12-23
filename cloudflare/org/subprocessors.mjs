// Vdex for Organisations: the sub-processors, as the code calls them (B6, the public sub-processor list). Each entry
// names the service, the file that talks to it and what that file calls, so org-subprocessors.html, the terms' annex
// and the privacy notice can be checked against the code (spec 471): a service the code calls is on the page, and the
// page lists no other. `upcoming`: the code that calls it is written (Enterprise's SAML company
// sign-in) and it is not in use yet, as the page says, until a first run against the real service has passed.
// Frame.io is none of these: Vdex sends it nothing (a booking's Frame.io link is only shown to the people who open it).
// The customer's own identity provider is the customer's, never ours.
export const SUBPROCESSORS = Object.freeze([
  Object.freeze({ id: 'cloudflare', name: 'Cloudflare', file: 'cloudflare/wrangler.jsonc', calls: '"jurisdiction": "eu"' }),   // the team server, its storage and its files
  Object.freeze({ id: 'resend', name: 'Resend', file: 'cloudflare/org/mail.mjs', calls: 'https://api.resend.com/emails' }),    // the emails Vdex sends
  Object.freeze({ id: 'stripe', name: 'Stripe', file: 'cloudflare/org/billing.mjs', calls: 'https://api.stripe.com/v1/' }),     // payment for a team (with Link, the seller on the receipt)
  Object.freeze({ id: 'google-drive', name: 'Google', file: 'js/org/archive.js', calls: 'https://www.googleapis.com/auth/drive.file' }), // only when a team's admin archives to their own Drive
  Object.freeze({ id: 'google-signin', name: 'Google', file: 'cloudflare/org/oidc.mjs', calls: 'https://accounts.google.com' }),   // only for teams that use Google Workspace company sign-in (Enterprise)
  Object.freeze({ id: 'auth0', name: 'Auth0 by Okta', upcoming: true, file: 'cloudflare/org/auth0.mjs', calls: '/api/v2/' }),    // only for teams that use SAML company sign-in (Enterprise)
]);
