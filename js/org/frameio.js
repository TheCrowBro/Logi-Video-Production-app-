// Vdex for Organisations: Frame.io links on a booking (B6; docs/organisations-design.md §15.22). What such a link is,
// in one place for the record's shape (shape.js), the screens (frameio-ui.js) and whoever draws one. A booking holds
// `frameio`: up to FRAMEIO.max rows of { id, label, url }, in its core record under the Bookings key, so the server
// never sees them. They are only ever links to tap: neither Vdex nor its server fetches one (no preview, no icon), and
// Frame.io is told nothing by Vdex. It imports nothing and touches no page.
export const FRAMEIO = Object.freeze({ max: 10, label: 80, url: 2000 });

// ok(url): an https address of Frame.io's own: f.io, frame.io or a name under frame.io, with no user name, password or
// port in it. The text itself is checked, not only what a browser would make of it: a browser drops line ends, turns a
// backslash into a slash and forgives a missing one, and what is kept is the text as given.
export function ok(url) {
  if (typeof url !== 'string' || !url || url.length > FRAMEIO.url || /[\s\\\u0000-\u001f\u007f]/.test(url)) return false;
  if (!/^https:\/\/[^/?#@:]+(?:[/?#]|$)/i.test(url)) return false;
  let u; try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return u.hostname === 'f.io' || u.hostname === 'frame.io' || u.hostname.endsWith('.frame.io');   // (the host as the browser reads it: lower case, other scripts as xn--)
}
// tidy(text): an address as a person types or pastes it: without the spaces around it, and with https:// put before one
// that names no scheme ("f.io/abc"). Nothing else is changed.
export const tidy = text => { const s = String(text == null ? '' : text).trim(); return !s || /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s; };
// The links of a booking (or of one shared with a freelancer or guest) that may be drawn: each checked again here, as a
// share is not a record and passes no shape.
export const linksOf = b => (b && Array.isArray(b.frameio) ? b.frameio : []).filter(r => r && typeof r === 'object' && ok(r.url)).slice(0, FRAMEIO.max);
export const nameOf = r => (typeof r.label === 'string' && r.label.trim().slice(0, FRAMEIO.label)) || 'Frame.io review';
