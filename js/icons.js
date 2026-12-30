// A proposal, not used by the app yet: Vdex's own icons, to stand where the device's emoji are. Style A, "Call sheet
// line", drawn for Vdex: a 24px grid, a 2px line with square corners in the colour of the words around it, and one part
// of each in the theme's accent. Each entry: [the lines, the accent's filled part, the accent's lines, that part's turn].
// icon(name) → a new <svg>, unseen by screen readers (the control's words name it). Any text that is not a name
// here (an emoji not drawn yet) comes back as it was. Never give it what a person typed: a template whose icon is the
// word "gear" would turn into a drawing. Those are shown as they are, without icon(). An <option> can't hold a drawing.
const I = {
  bookings: ['M3 5h18v16H3zM3 10h18M8 2v5M16 2v5', 'M13 13h5v5h-5z'], // Bookings
  budget: ['M3 8h18v12H3zM3 8l14-4v4', 'M13 12h9v4h-9z'], // Budget
  crew: ['M6 3h14v18H6zM3 7h6M3 12h6M3 17h6M10 18c0-3 1-4 4-4s4 1 4 4', 'M11 9a3 3 0 1 0 6 0a3 3 0 1 0 -6 0z'], // Contacts
  gear: ['M2 12h14v8H2zM16 15l6-3v8l-6-3', '', 'M2 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0zM10 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0z'], // Equipment
  field: ['M2 17h20M6 21h12M12 3v4M3 8l3 3M21 8l-3 3', 'M6 16a6 6 0 0 1 12 0z'], // Field
  insurance: ['M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6z', '', 'M8 11l3 3 5-5'], // Insurance
  me: ['M2 6h20v14H2zM9 3h6M14 11h5M14 15h5M5 17c0-2 1-3 3-3s3 1 3 3', 'M6 11a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z'], // Me
  settings: ['M5 3v4M5 13v8M12 3v10M12 19v2M19 3v2M19 11v10', 'M2 8h6v4H2zM9 14h6v4H9zM16 6h6v4h-6z'], // Settings
  tcnotes: ['M3 12h18v9H3zM7 17h7', 'M2 4.5h3.5l3 5H2zM8.5 4.5H13l3 5h-4.5zM16 4.5h6v5h-3z', '', 'rotate(-13 2 10)'], // TC Notes
  venues: ['M12 21c-4-4-7-7-7-11a7 7 0 0 1 14 0c0 4-3 7-7 11z', 'M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0z'], // Venues
  team: ['M3 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0zM17 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0zM7 21c0-4 2-6 5-6s5 2 5 6M2 18c0-3 1-4 3-4M22 18c0-3-1-4-3-4', 'M8 8a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z'], // Team
  lock: ['M4 11h16v10H4zM8 11V7a4 4 0 0 1 8 0v4', '', 'M12 14v4'], // Lock
  search: ['M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0z', '', 'M15 15l6 6'], // Search
  menu: ['M3 6h18M3 12h18', '', 'M3 18h12'], // Menu
  feedback: ['M3 4h18v13h-9l-5 4v-4H3z', '', 'M12 7v4M12 13v2'], // Feedback
  help: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0z', '', 'M9 10a3 3 0 1 1 4.5 2.6Q12 13.4 12 14.5M12 16v2'], // Tutorial
  display: ['M2 20L7 5l5 15M4 15h6', '', 'M14 16a3 3 0 1 0 6 0a3 3 0 1 0 -6 0zM20 12v8'], // Text and theme
  cloud: ['M7 19a5 5 0 0 1-1-9.9A6.2 6.2 0 0 1 18 10a4.5 4.5 0 0 1 0 9z', '', 'M8 14l3 3 5-5'], // Storage
  install: ['M3 15v6h18v-6', '', 'M12 3v13M7 11l5 5 5-5'], // Install
  print: ['M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z', 'M16 10h3v2h-3z'], // Print
  copy: ['M9 9h12v12H9zM9 15H3V3h12v6', '', 'M15 12v6M12 15h6'], // Duplicate
  edit: ['M4 20l1-5L16 4l4 4L9 19z', '', 'M13 7l4 4'], // Edit
  link: ['M10 7H7a5 5 0 0 0 0 10h3M14 7h3a5 5 0 0 1 0 10h-3', '', 'M8 12h8'], // Link
  share: ['M8 10H5v11h14V10h-3', '', 'M12 16V3M7 8l5-5 5 5'], // Share
  bin: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15', '', 'M10 10v7M14 10v7'], // Delete
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name) {
  if (!Object.hasOwn(I, name)) return name || '';
  const svg = document.createElementNS(NS, 'svg'), [lines, fill, accent, turn] = I[name];
  const add = (d, cls) => { if (!d) return; const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); if (cls) p.setAttribute('class', cls); if (turn && cls === 'vi-f') p.setAttribute('transform', turn); svg.append(p); };
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'vi'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  add(lines); add(fill, 'vi-f'); add(accent, 'vi-a');
  return svg;
}
// The styles it needs, for styles.css when it is adopted:
// .vi { display: inline-block; width: 1.25em; height: 1.25em; vertical-align: -.25em; flex: none; fill: none; stroke: currentColor; stroke-width: 2; --vi-2: var(--accent-text); }
// .vi-a { stroke: var(--vi-2); } .vi-f { fill: var(--vi-2); stroke: none; } :is(.btn.primary, .on, [aria-checked=true], [aria-pressed=true]) .vi { --vi-2: currentColor; }
// .tab .vi { --vi-2: color-mix(in srgb, var(--accent) 62%, var(--paper-ink)); } .tab-ico .vi, .menu-ico .vi { width: 24px; height: 24px; } .menu-ico .vi { color: var(--text); }
