// The public setup guides. null while a page is held (tools/site-files.mjs): then no screen offers it. This file imports
// nothing, and is imported only by modules under js/org/ that are themselves loaded when needed.
const SITE = 'https://vdex.crowmade.app/';
// A published one: sso: { page: 'org-sso-setup.html', parts: ['okta', 'entra', …] }, the parts being ids in that page.
export const GUIDES = Object.freeze({ sso: null, scim: null, saml: null });
// guideUrl('sso', 'okta') → the guide's full address (so the desktop app opens the web browser), or '': draw no link.
export const guideUrl = (which, part = '') => { const g = GUIDES[which]; return !g || (part && !g.parts.includes(part)) ? '' : SITE + g.page + (part ? '#' + part : ''); };
// The link itself, or null while there is none to draw. `h`: js/util.js h. In a new tab, so that what is half typed stays.
export const guideLink = (h, url, text) => (url ? h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener', 'data-guide': '' }, text) : null);
