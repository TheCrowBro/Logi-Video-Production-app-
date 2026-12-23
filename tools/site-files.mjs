// The website's own files, in one place: tools/stamp-build.mjs builds the offline (service worker) list from them, and
// tools/stage-site.mjs publishes exactly these, so the two can never drift apart. A new page goes in PAGES,
// or in HELD while it is not to be published.
export const PAGES = ['index.html', 'privacy.html', 'terms.html', 'invoice.html', 'crew.html', 'shared.html', 'download.html', 'signin-google.html', 'delete-account.html', 'prompter.html', 'org-terms.html', 'org-privacy.html', 'org-subprocessors.html', 'client.html'].filter((p, i, all) => all.indexOf(p) === i); // org-terms.html, org-privacy.html, org-subprocessors.html: Vdex for Organisations' documents (drafts; the sub-processor list is B6's), linked from nowhere while ORG is unset; tools/stamp-build.mjs puts them in ORG_SHELL, not SHELL. Each page is listed once, however often it is named here. // client.html: a client share link of Vdex for Organisations (B5a; js/org/client-page.js) // prompter.html: the teleprompter's window on a second screen (js/prompter-screen.js) // signin-google.html: the iPhone app's Google sign-in (js/signin-google.js); shared.html: a shared contact card or equipment list (js/shared-page.js)
// Pages written but not published: known to the deploy, copied nowhere, on no offline list and in no installer. To
// publish one, move its name to PAGES; spec 474 then says what else is still to do.
export const HELD = ['org-sso-setup.html', 'org-scim-setup.html', 'org-saml-setup.html', 'org-security.html'];
export const ROOT_FILES = ['styles.css', 'manifest.webmanifest'];
export const DIRS = ['js', 'vendor', 'icons'];
// Addresses the Worker answers instead of a file (cloudflare/worker.mjs and wrangler.jsonc → assets.run_worker_first).
export const WORKER_ROUTES = ['/buy', '/licence/*', '/google/token', '/ical', '/org', '/org/*'];
