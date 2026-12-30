// Three icon sets drawn for Vdex. 24px grid. k = main ink (currentColor), a = second ink (var(--ico-2)).
export const NAMES = { bookings:'Bookings', budget:'Budget', crew:'Contacts', gear:'Equipment', field:'Field', insurance:'Insurance', me:'Me', settings:'Settings', tcnotes:'TC Notes', venues:'Venues', team:'Team', lock:'Lock', search:'Search', menu:'Menu', feedback:'Feedback', help:'Tutorial', display:'Text and theme', cloud:'Storage', install:'Install', print:'Print', copy:'Duplicate', edit:'Edit', link:'Link', share:'Share', bin:'Delete' };
const s = d => `<path d="${d}"/>`;                       // stroke, main ink
const a = d => `<path class="i2" d="${d}"/>`;            // stroke, second ink
const af = d => `<path class="i2f" d="${d}"/>`;          // fill, second ink
const f = d => `<path class="if" d="${d}"/>`;            // fill, main ink
const c = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

// A. Call sheet line: square-cornered 2px line, and one brass part in each.
export const A = {
  bookings: s('M3 5h18v16H3zM3 10h18M8 2v5M16 2v5') + af('M13 13h5v5h-5z'),
  budget: s('M3 8h18v12H3zM3 8l14-4v4') + af('M13 12h9v4h-9z'),
  crew: s('M6 3h14v18H6zM3 7h6M3 12h6M3 17h6M10 18c0-3 1-4 4-4s4 1 4 4') + af(c(14, 9, 3)),
  gear: s('M2 12h14v8H2zM16 15l6-3v8l-6-3') + a(c(5, 6, 3) + c(13, 6, 3)),
  field: s('M2 17h20M6 21h12M12 3v4M3 8l3 3M21 8l-3 3') + af('M6 16a6 6 0 0 1 12 0z'),
  insurance: s('M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6z') + a('M8 11l3 3 5-5'),
  me: s('M2 6h20v14H2zM9 3h6M14 11h5M14 15h5M5 17c0-2 1-3 3-3s3 1 3 3') + af(c(8, 11, 2)),
  settings: s('M5 3v4M5 13v8M12 3v10M12 19v2M19 3v2M19 11v10') + af('M2 8h6v4H2zM9 14h6v4H9zM16 6h6v4h-6z'),
  tcnotes: s('M3 12h18v9H3zM7 17h7') + `<path class="i2f" transform="rotate(-13 2 10)" d="M2 4.500h3.500l3 5H2zM8.500 4.500H13l3 5h-4.500zM16 4.500h6v5h-3z"/>`,
  venues: s('M12 21c-4-4-7-7-7-11a7 7 0 0 1 14 0c0 4-3 7-7 11z') + af(c(12, 10, 3)),
  team: s(c(5, 9, 2) + c(19, 9, 2) + 'M7 21c0-4 2-6 5-6s5 2 5 6M2 18c0-3 1-4 3-4M22 18c0-3-1-4-3-4') + af(c(12, 8, 4)),
  lock: s('M4 11h16v10H4zM8 11V7a4 4 0 0 1 8 0v4') + a('M12 14v4'),
  search: s(c(10, 10, 7)) + a('M15 15l6 6'),
  menu: s('M3 6h18M3 12h18') + a('M3 18h12'),
  feedback: s('M3 4h18v13h-9l-5 4v-4H3z') + a('M12 7v4M12 13v2'),
  help: s(c(12, 12, 9)) + a('M9 10a3 3 0 1 1 4.5 2.6Q12 13.400 12 14.500M12 16v2'),
  display: s('M2 20L7 5l5 15M4 15h6') + a(c(17, 16, 3) + 'M20 12v8'),
  cloud: s('M7 19a5 5 0 0 1-1-9.900A6.200 6.200 0 0 1 18 10a4.500 4.500 0 0 1 0 9z') + a('M8 14l3 3 5-5'),
  install: s('M3 15v6h18v-6') + a('M12 3v13M7 11l5 5 5-5'),
  print: s('M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z') + af('M16 10h3v2h-3z'),
  copy: s('M9 9h12v12H9zM9 15H3V3h12v6') + a('M15 12v6M12 15h6'),
  edit: s('M4 20l1-5L16 4l4 4L9 19z') + a('M13 7l4 4'),
  link: s('M10 7H7a5 5 0 0 0 0 10h3M14 7h3a5 5 0 0 1 0 10h-3') + a('M8 12h8'),
  share: s('M8 10H5v11h14V10h-3') + a('M12 16V3M7 8l5-5 5 5'),
  bin: s('M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15') + a('M10 10v7M14 10v7'),
};

// a cog of n teeth
const cog = (n, R, r, hole) => { let d = ''; const P = (rad, t) => `${(12 + rad * Math.cos(t)).toFixed(1)} ${(12 + rad * Math.sin(t)).toFixed(1)}`; for (let i = 0; i < n; i++) { const t = i * 2 * Math.PI / n - Math.PI / 2, w = Math.PI / n; d += `${i ? 'L' : 'M'}${P(r, t - w * .62)}L${P(R, t - w * .42)}L${P(R, t + w * .42)}L${P(r, t + w * .62)}`; } return d + 'z' + c(12, 12, hole); };
// B. Flight-case stencil: solid cut-out shapes, one ink.
export const B = {
  bookings: f('M3 4h3V2h3v2h6V2h3v2h3v5H3zM3 11h18v11H3zM13 14v5h5v-5z'),
  budget: f('M3 6l14-4v4zM3 8h18v3h-7v7h7v3H3zM16 13h6v3h-6z'),
  crew: f('M8 2h13v20H8zM3 3h3v4H3zM3 10h3v4H3zM3 17h3v4H3z' + c(14.5, 8.5, 2.5) + 'M10 18h9c0-4-2-5-4.500-5S10 14 10 18z'),
  gear: f(c(6, 6, 4) + c(6, 6, 1.5) + c(14, 6, 4) + c(14, 6, 1.5) + 'M2 11h14v10H2zM18 14l5-3v10l-5-3z'),
  field: f('M6 15a6 6 0 0 1 12 0zM2 17h20v2H2zM6 21h12v2H6zM11 2h2v5h-2zM2.600 7.400L4 6l3.400 3.400L6 10.800zM21.400 7.400L20 6l-3.400 3.400 1.400 1.400z'),
  insurance: f('M12 1l9 3v7c0 6-4 10-9 12-5-2-9-6-9-12V4zM10.700 16.500l7-7-2-2-5 5-2.400-2.400-2 2z'),
  me: f('M9 2h6v3h7v16H2V5h7zM10.500 4v2h3V4z' + c(8, 11, 2.2) + 'M4.500 18h7c0-3-1.500-4-3.500-4s-3.500 1-3.500 4zM14 10v2h5v-2zM14 14v2h5v-2z'),
  settings: f(cog(8, 11, 8, 3.5)),
  tcnotes: f('M2 11h20v11H2zM5 14v2h9v-2zM5 18v2h6v-2z') + `<path class="if" transform="rotate(-13 2 9)" d="M2 3.800h3.500l3 5H2zM8.500 3.800H13l3 5h-4.500zM16 3.800h6v5h-3z"/>`,
  venues: f('M12 23C7 17.500 4 14 4 9.500a8 8 0 0 1 16 0C20 14 17 17.500 12 23z' + c(12, 9.5, 3)),
  team: f(c(12, 6.5, 4) + c(4, 9, 2.5) + c(20, 9, 2.5) + 'M6 22c0-6 2-9.500 6-9.500s6 3.500 6 9.500zM0 19c0-4 1.500-6 4-6 1 0 1.600.200 2.200.700C4.900 15.200 4.300 17 4.100 19zM24 19c0-4-1.500-6-4-6-1 0-1.600.200-2.200.700 1.300 1.500 1.900 3.300 2.100 5.300z'),
  lock: f('M3 10h3V8a6 6 0 0 1 12 0v2h3v12H3zM9 10h6V8a3 3 0 0 0-6 0zM11 18.500h2v-3a2 2 0 1 0-2 0z'),
  search: f(c(10, 10, 8) + c(10, 10, 5) + 'M15.500 17.500l2-2 5 5-2 2z'),
  menu: f('M2 4h20v3H2zM2 11h20v3H2zM2 18h20v3H2z'),
  feedback: f('M2 3h20v15h-9l-6 5v-5H2zM10.800 6v5h2.400V6zM10.800 13v2.400h2.400V13z'),
  help: f(c(12, 12, 10.5) + 'M7.500 10h2.700c0-1.200.800-1.800 1.800-1.800s1.700.600 1.700 1.500c0 1.600-3 1.700-3 4.600h2.600c0-1.900 3.200-2.200 3.200-4.900C16.500 7.300 14.700 6 12 6s-4.500 1.500-4.500 4zM10.700 16v2.500h2.600V16z'),
  display: f('M0 20L5 4h3l5 16h-3l-.900-3H3.900L3 20zM4.700 14h3.600L6.500 8zM19.500 11H22v9h-2.500v-.700a4.500 4.500 0 1 1 0-7.600zM18 13.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'),
  cloud: f('M6 21a6 6 0 0 1-.800-11.900A7 7 0 0 1 18.700 9.500 5.800 5.800 0 0 1 18 21zM10.700 18l6-6-1.700-1.700-4.300 4.300-2-2L7 14.300z'),
  install: f('M10.500 2h3v8H18l-6 7-6-7h4.500zM2 15h3v4h14v-4h3v7H2z'),
  print: f('M6 2h12v4H6zM2 8h20v10h-3v-5H5v5H2zM17 10v1.500h2.500V10zM7 15h10v7H7z'),
  copy: f('M2 2h13v5H7v8H2zM9 9h13v13H9zM14.500 11.500v3h-3v2h3v3h2v-3h3v-2h-3v-3z'),
  edit: f('M2 22l1.500-6.500L12 7l5 5-8.500 8.500zM13.500 5.500L17 2l5 5-3.500 3.500z'),
  link: f('M10.500 6H7a6 6 0 0 0 0 12h3.500v-3H7a3 3 0 0 1 0-6h3.500zM13.500 6H17a6 6 0 0 1 0 12h-3.500v-3H17a3 3 0 0 0 0-6h-3.500zM8 10.700h8v2.600H8z'),
  share: f('M12 1l6 6.500h-4.500V15h-3V7.500H6zM3 11h5v3H6v5h12v-5h-2v-3h5v11H3z'),
  bin: f('M8 2h8v2h6v3H2V4h6zM4 9h16l-1 13H5zM8.500 11.500l.500 8h2v-8zM13 11.500v8h2l.500-8z'),
};

// C. Brass key: a deck button in the theme's accent with a bold mark cut in the accent's own ink.
const plate = g => `<rect class="kp" width="24" height="24" rx="5"/><path class="kr" d="M0 18v1a5 5 0 0 0 5 5h14a5 5 0 0 0 5-5v-1a5 5 0 0 1-5 4H5a5 5 0 0 1-5-4z"/><g class="kg">${g}</g>`;
const Cg = {
  bookings: s('M5 6h14v13H5zM9 3v3M15 3v3') + f('M5 6h14v4H5zM12 13h4v3h-4z'),
  budget: s('M5 8h14v10H5zM5 8l10-4v4') + f('M13 11h6v4h-6z'),
  crew: s('M7 4h11v15H7zM4 8h3M4 12h3M4 16h3') + f(c(12.5, 9, 2) + 'M9 16c0-3 1-4 3.500-4s3.500 1 3.500 4z'),
  gear: f('M4 11h11v8H4zM16 14l4-2v6l-4-2z' + c(7, 7, 3) + c(13, 7, 3) + c(7, 7, 1) + c(13, 7, 1)),
  field: s('M3 16h18M12 4v3M5 8l2 2M19 8l-2 2') + f('M7 15a5 5 0 0 1 10 0zM7 18h10v2H7z'),
  insurance: s('M12 4l7 2v5c0 4-3 6.500-7 8.500-4-2-7-4.500-7-8.500V6z') + f('M12 4v15.500c-4-2-7-4.500-7-8.500V6z'),
  me: s('M4 6h16v12H4zM14 10h3M14 14h3') + f(c(9, 10.3, 1.8) + 'M6 16c0-2.500 1-3.500 3-3.500s3 1 3 3.500z'),
  settings: s('M6 4v16M12 4v16M18 4v16') + f('M3 13h6v4H3zM9 6h6v4H9zM15 11h6v4h-6z'),
  tcnotes: s('M5 11h14v8H5z') + `<path class="if" transform="rotate(-13 4 9)" d="M4 6h3l2 4H4zM9 6h4l2 4h-4zM15 6h4l1 4h-3z"/>`,
  venues: f('M12 21c-4-4.500-6.500-7.500-6.500-11a6.500 6.500 0 0 1 13 0c0 3.500-2.500 6.500-6.500 11z' + c(12, 9.7, 2.3)),
  team: f(c(12, 8, 3) + 'M7 19c0-4.500 2-6.500 5-6.500s5 2 5 6.500z' + c(5, 10, 2) + c(19, 10, 2) + 'M2.500 17c0-3 .800-4 2.500-4 .600 0 1 .100 1.400.300C5.600 14.400 5.300 15.600 5.200 17zM21.500 17c0-3-.800-4-2.500-4-.600 0-1 .100-1.400.300.800 1.100 1.100 2.300 1.200 3.700z'),
  lock: s('M8 11V8a4 4 0 0 1 8 0v3') + f('M5 10h14v10H5zM11 13v4h2v-4z'),
  search: s(c(11, 11, 6)) + `<path style="stroke-width:3" d="M15 15l5 5"/>`,
  menu: s('M5 7h14M5 12h14M5 17h14'),
  feedback: f('M4 5h16v11h-7l-5 4v-4H4zM11 7v4h2V7zM11 12.500v2h2v-2z'),
  help: `<path style="stroke-width:2.500" d="M8 9a4 4 0 1 1 5.500 3.700Q12 13.500 12 15"/>` + f('M10.700 17h2.600v2.600h-2.600z'),
  display: s('M4 19L8 6l4 13M6 15h4' + c(16.5, 15.5, 2.5) + 'M19 12v7'),
  cloud: f('M7.500 18a4.500 4.500 0 0 1-.500-9A5.500 5.500 0 0 1 17.500 9.300 4.400 4.400 0 0 1 17 18z'),
  install: s('M12 4v10M8 10l4 4 4-4M5 15v4h14v-4'),
  print: s('M8 8V5h8v3M8 14h8v5H8z') + f('M4 8h16v8h-3v-3H7v3H4z'),
  copy: s('M5 15V5h10') + f('M8 8h12v12H8zM13 10.500V13h-2.500v2H13v2.500h2V15h2.500v-2H15v-2.500z'),
  edit: f('M4 20l1.200-5L12 8.200l3.800 3.800L9 18.800zM13.400 6.800L16 4.200 19.800 8l-2.600 2.600z'),
  link: s('M10 8H8a4 4 0 0 0 0 8h2M14 8h2a4 4 0 0 1 0 8h-2M9 12h6'),
  share: s('M12 15V4M8 8l4-4 4 4M7 12H5v7h14v-7h-2'),
  bin: s('M4 7h16M9 7V4h6v3') + f('M6 9h12l-1 11H7zM10 11v7h1.500v-7zM12.500 11v7H14v-7z'),
};
export const C = Object.fromEntries(Object.entries(Cg).map(([k, v]) => [k, plate(v)]));
export const SETS = { a: ['A · Call sheet line', 'Square-cornered line work, one brass part in each', A], b: ['B · Flight-case stencil', 'Solid cut-out shapes, one colour', B], c: ['C · Brass key', 'A deck button in the theme’s colour with a bold mark', C] };
export const svg = (set, n, size) => `<svg class="vi v${set}" viewBox="0 0 24 24"${size ? ` width="${size}" height="${size}"` : ''} aria-hidden="true">${SETS[set][2][n]}</svg>`;
export const bare = n => `<svg class="vi vb" viewBox="2 2 20 20" aria-hidden="true">${Cg[n]}</svg>`; // style C in a small button: the mark alone
export const CSS = `.vi{display:block;flex:none;fill:none;stroke:currentColor;stroke-width:2;--ico-2:var(--accent-text)} .vi .i2{stroke:var(--ico-2)} .vi .i2f{fill:var(--ico-2);stroke:none} .vi .if{fill:currentColor;stroke:none;fill-rule:evenodd}
.vc .kp{fill:var(--accent);stroke:none} .vc .kr{fill:#0003;stroke:none} .vc .kg{color:var(--accent-ink);stroke:currentColor}
.tab .vi{--ico-2:color-mix(in srgb, var(--accent) 62%, var(--paper-ink))}`;
