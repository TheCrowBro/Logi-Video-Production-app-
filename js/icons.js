// Vdex's own icons, "Brass key": bold square marks drawn for Vdex on a 24px grid, in place of the device's emoji.
//
//   icon('gear')         the plain mark, in the colour of the words around it: inside buttons, chips and lines of text
//   icon('gear', 'key')  the mark on its key, a small brass button in the theme's accent: only for what stands for a
//                        page, a section, a group or a menu row, so that nothing small looks like a button to press
//
// → a new <svg>, the same drawing with or without the key (its class and viewBox alone differ), unseen by screen readers:
// the words beside it, or the control's aria-label, name it. data-i on it holds the name. A mark in a line of text takes
// the space after it as before: [icon('call'), ' ' + phone]. Its size follows the text (1.25em); a key is 1.75rem. The
// place it stands in may set another (styles.css, at .vi).
// Any text that is no name here (an emoji that is still one, a word) comes back as it was, and so does a drawing. Never
// give icon() what a person typed or picked, such as a template's own icon: one called "gear" would turn into a drawing.
// An <option>, a title and a toast's words hold no drawing: leave the symbol out there. Nor do documents and emails.
//
// Where to get it: a module fetched later imports it from here. One that is there from the start (the list in
// index.html) must not import this file, which would then be fetched before the first page: it takes the icon() of
// js/util.js, called the same way. That one uses a drawing already in the page (index.html holds those of the Rolodex,
// the top bar, the menu, the favourites bar and the lock), and otherwise leaves an empty place of the right size and fills it when this
// file has come. What is handed to an older module that may still be running in a page open since before these (a More
// menu's ico, a tab's icon) is the drawing itself, icon('print', 'key'), never the name, which it would show as a word.
//
// Each mark: [its lines, its solid parts (a part inside a part is a hole), the lines' width where it is not 2]. All of it
// stays between 2 and 22, lines on whole numbers where they can be, so that it is sharp at 20px. The marks that are also
// in index.html are copies: tests/specs/490-icons.cjs fails when one differs.
const c = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const CLOUD = 'M7.5 13.5a4 4 0 0 1-.4-8A5 5 0 0 1 16.7 5.8 4 4 0 0 1 17 13.5z', PAGE = 'M6 4h12v16H6z', CAL = 'M5 6h14v13H5zM9 3v3M15 3v3';
const I = {
  // The pages of the Rolodex
  bookings: [CAL, 'M5 6h14v4H5zM12 13h4v3h-4z'],
  budget: ['M5 8h14v10H5zM5 8l10-4v4', 'M13 11h6v4h-6z'],
  crew: ['M7 4h11v15H7zM4 8h3M4 12h3M4 16h3', c(12.5, 9, 2) + 'M9 16c0-3 1-4 3.5-4s3.5 1 3.5 4z'],
  gear: ['', 'M4 11h11v8H4zM16 14l4-2v6l-4-2z' + c(7, 7, 3) + c(13, 7, 3) + c(7, 7, 1) + c(13, 7, 1)],
  field: ['M3 16h18M12 4v3M5 8l2 2M19 8l-2 2', 'M7 15a5 5 0 0 1 10 0zM7 18h10v2H7z'],
  insurance: ['M12 4l7 2v5c0 4-3 6.5-7 8.5-4-2-7-4.5-7-8.5V6z', 'M12 4v15.5c-4-2-7-4.5-7-8.5V6z'],
  me: ['M4 6h16v12H4zM14 10h3M14 14h3', c(9, 10.3, 1.8) + 'M6 16c0-2.5 1-3.5 3-3.5s3 1 3 3.5z'],
  settings: ['M6 4v16M12 4v16M18 4v16', 'M3 13h6v4H3zM9 6h6v4H9zM15 11h6v4h-6z'],
  tcnotes: ['M5 11h14v8H5z', 'M3.2 6.1l2.9-.7 2.9 3.4-3.9 1zM8.1 4.9l3.9-.9 2.8 3.5-3.9.9zM13.9 3.6l3.9-.9 1.9 3.6-2.9.7z'],
  venues: ['', 'M12 21c-4-4.5-6.5-7.5-6.5-11a6.5 6.5 0 0 1 13 0c0 3.5-2.5 6.5-6.5 11z' + c(12, 9.7, 2.3)],
  team: ['', c(12, 8, 3) + 'M7 19c0-4.5 2-6.5 5-6.5s5 2 5 6.5z' + c(5, 10, 2) + c(19, 10, 2) + 'M2.5 17c0-3 .8-4 2.5-4 .6 0 1 .1 1.4.3-.8 1.1-1.1 2.3-1.2 3.7zM21.5 17c0-3-.8-4-2.5-4-.6 0-1 .1-1.4.3.8 1.1 1.1 2.3 1.2 3.7z'],
  // The top bar, the menu and the lock
  person: ['', c(12, 8, 4) + 'M5 20c0-5 2.5-7 7-7s7 2 7 7z'],
  search: ['M5 11a6 6 0 1 0 12 0a6 6 0 1 0-12 0zM15.5 15.5l4.5 4.5', '', 2.4],
  lock: ['M8 11V8a4 4 0 0 1 8 0v3', 'M5 10h14v10H5zM11 13v4h2v-4z'],
  unlock: ['M8 11V7a4 4 0 0 1 7.7-1.5', 'M5 10h14v10H5zM11 13v4h2v-4z'],
  menu: ['M5 7h14M5 12h14M5 17h14', ''],
  help: ['M8 9a4 4 0 1 1 5.5 3.7Q12 13.5 12 15', 'M10.7 17h2.6v2.6h-2.6z', 2.5],
  install: ['M12 4v10M8 10l4 4 4-4M5 15v4h14v-4', ''],
  display: ['M4 19L8 6l4 13M6 15h4M14 15.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0zM19 12v7', ''],
  cloud: ['', 'M7.5 18a4.5 4.5 0 0 1-.5-9A5.5 5.5 0 0 1 17.5 9.3 4.4 4.4 0 0 1 17 18z'],
  star: ['', 'M12 3l2.7 5.7 6.1.8-4.5 4.3 1.2 6.2-5.5-3-5.5 3 1.2-6.2L3.2 9.5l6.1-.8z'],
  'star-off': ['M12 5.3l2 4.2 4.5.6-3.3 3.2.9 4.6-4.1-2.2-4.1 2.2.9-4.6-3.3-3.2 4.5-.6z', ''],
  feedback: ['', 'M4 5h16v11h-7l-5 4v-4H4zM11 7v4h2V7zM11 12.5v2h2v-2z'],
  face: ['M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8.5 14.5c2 2 5 2 7 0', 'M8 8h2v3H8zM14 8h2v3h-2z'],
  erase: ['M9 6h11v12H9l-5-6zM11.5 9.5l5 5M16.5 9.5l-5 5', ''],
  tour: [c(12, 12, 8), 'M16.5 7.5l-3 6-6 3 3-6z'],
  // Signs
  close: ['M6 6l12 12M18 6L6 18', '', 2.4],
  check: ['M5 12.5l4.5 4.5L19 7.5', '', 2.6],
  plus: ['M12 5v14M5 12h14', '', 2.4],
  minus: ['M5 12h14', '', 2.4],
  back: ['M15 5l-7 7 7 7', '', 2.4],
  next: ['M9 5l7 7-7 7', '', 2.4],
  up: ['', 'M12 7l7 10H5z'],
  down: ['', 'M12 17L5 7h14z'],
  more: ['', 'M4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4z'],
  out: ['M7 17L17 7M9 7h8v8', '', 2.4],
  full: ['M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', ''],
  select: ['M5 5h14v14H5zM8 12l3 3 5-6', ''],
  'open-all': ['M5 5h14v14H5zM12 8v8M8 12h8', ''],
  'close-all': ['M5 5h14v14H5zM8 12h8', ''],
  radio: [c(12, 12, 7), c(12, 12, 3.5)],
  'radio-off': [c(12, 12, 7), ''],
  half: [c(12, 12, 8), 'M12 4a8 8 0 0 0 0 16z'],
  contrast: [c(12, 12, 8), 'M12 4a8 8 0 0 1 0 16z'],
  // Notices
  warn: ['', 'M12 3l9.5 17h-19zM11 9v5h2V9zM11 15.5v2.2h2v-2.2z'],
  done: ['', c(12, 12, 9) + 'M10.7 17l7-7-2-2-5 5-2.4-2.4-2 2z'],
  blocked: [c(12, 12, 8) + 'M6.5 6.5l11 11', ''],
  bell: ['', 'M10 5a2 2 0 0 1 4 0c3 1 4.5 3.5 4.5 7v3l2 3h-17l2-3v-3c0-3.5 1.5-6 4.5-7zM9.5 19h5a2.5 2.5 0 0 1-5 0z'],
  'bell-off': ['M6 17v-6c0-.8.2-1.6.5-2.3M9.5 5.5A6 6 0 0 1 18 11v3M4 17h13M4 4l16 16', 'M9.5 19h5a2.5 2.5 0 0 1-5 0z'],
  soon: [c(12, 13, 6) + 'M12 10v3h3M4 7l3-3M20 7l-3-3M8 18l-2 2M16 18l2 2', ''],
  alarm: ['M12 3v3M4.5 6l2 2M19.5 6l-2 2', 'M7 16v-3a5 5 0 0 1 10 0v3zM4 17.5h16V20H4z'],
  emergency: ['', 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z'],
  idea: ['', 'M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3zM8.5 17.3h7v1.7h-7zM10 20h4v1.5h-4z'],
  bug: ['M4 8l4 3M20 8l-4 3M3 14h5M21 14h-5M5 20l4-3M19 20l-4-3M9 4l2 3M15 4l-2 3', 'M12 7c3 0 5 2.5 5 6.5S15 21 12 21s-5-3.5-5-7.5S9 7 12 7z'],
  sparkle: ['', 'M10 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18 14l1 2.5 2.5 1-2.5 1L18 21l-1-2.5-2.5-1 2.5-1z'],
  // What a button does
  print: ['M8 8V5h8v3M8 14h8v5H8z', 'M4 8h16v8h-3v-3H7v3H4z'],
  copy: ['M5 15V5h10', 'M8 8h12v12H8zM13 10.5V13h-2.5v2H13v2.5h2V15h2.5v-2H15v-2.5z'],
  clipboard: ['M9 5H6v15h12V5h-3', 'M9 3h6v5H9zM9 11h6v2H9zM9 15h4v2H9z'],
  edit: ['', 'M4 20l1.2-5L12 8.2l3.8 3.8L9 18.8zM13.4 6.8L16 4.2 19.8 8l-2.6 2.6z'],
  link: ['M10 8H8a4 4 0 0 0 0 8h2M14 8h2a4 4 0 0 1 0 8h-2M9 12h6', ''],
  share: ['M12 15V4M8 8l4-4 4 4M7 12H5v7h14v-7h-2', ''],
  bin: ['M4 7h16M9 7V4h6v3', 'M6 9h12l-1 11H7zM10 11v7h1.5v-7zM12.5 11v7H14v-7z'],
  download: ['M12 4v8M5 20h14', 'M6 10h12l-6 7z'],
  import: ['M10 5h9v14h-9M3 12h7', 'M9 7.5l6 4.5-6 4.5z'],
  refresh: ['M19 12a7 7 0 1 1-2-5', 'M20 3v7h-7z'],
  undo: ['M5 12a7 7 0 1 0 2-5', 'M4 3v7h7z'],
  repeat: ['M5 12V8h10M19 12v4H9', 'M14 4l6 4-6 4zM10 12l-6 4 6 4z'],
  sort: ['M12 7v10', 'M12 3l5 6H7zM12 21l-5-6h10z'],
  spread: ['M12 4v15M7 20h10M4 7h16', 'M2.5 13L5.5 8l3 5a3 2.5 0 0 1-6 0zM15.5 13l3-5 3 5a3 2.5 0 0 1-6 0z'],
  route: ['M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7', c(5.5, 18, 2.5) + c(18.5, 6, 2.5)],
  scan: ['M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M6 12h12', ''],
  clip: ['M8 7v9a4 4 0 0 0 8 0V6a2.5 2.5 0 0 0-5 0v10', ''],
  eye: ['M3.5 12c5-7.5 12-7.5 17 0-5 7.5-12 7.5-17 0z', c(12, 12, 3)],
  // People and places
  people: ['', c(9, 8, 3.5) + 'M3 19c0-5 2-6.5 6-6.5s6 1.5 6 6.5z' + c(17, 9.5, 2.5) + 'M16.8 19c0-2.5-.5-4.3-1.6-5.7.5-.2 1.1-.3 1.8-.3 3 0 4 1.5 4 6z'],
  company: ['', 'M4 3h10v18H4zM15.5 9H20v12h-4.5zM6.5 6v2h2V6zM10 6v2h2V6zM6.5 10v2h2v-2zM10 10v2h2v-2zM6.5 14v2h2v-2zM10 14v2h2v-2z'],
  call: ['', 'M7 3.5l3.5 5-2.2 2.3c1 2 2.9 3.9 4.9 4.9l2.3-2.2 5 3.5c0 2.5-1.5 4-3.5 4C10 21 3 14 3 7c0-2 1.5-3.5 4-3.5z'],
  mail: ['M4 6h16v12H4zM4 7l8 6 8-6', ''],
  chat: ['M18.5 9H20v8h-2v3l-3.5-3H11', 'M3 4h14v9H9.5L6 16v-3H3z'],
  web: [c(12, 12, 8) + 'M4 12h16M12 4c-4.5 4.5-4.5 11.5 0 16 4.5-4.5 4.5-11.5 0-16z', ''],
  // Files and devices
  file: ['M6 4h7l5 5v11H6z', 'M12 3v7h7z'],
  notes: ['M19 14V5H5v14h9zM8 9h8M8 13h3', 'M13 20v-7h7z'],
  folder: ['', 'M3 5h7l2 3h9v11H3zM5 10v1.5h14V10z'],
  files: ['M5 4h14v16H5zM5 12h14', 'M9 7h6v2H9zM9 15h6v2H9z'],
  box: ['M5 8h14v11H5z', 'M4 4h16v5H4zM9 12h6v2H9z'],
  window: ['M4 5h16v14H4z', 'M4 5h16v5H4z'],
  table: ['M4 5h16v14H4zM4 14h16M10 9v10', 'M4 5h16v5H4z'],
  picture: ['M4 5h16v14H4z', 'M5 18l5-7 4 4 2-2 3 5z' + c(15.5, 9, 1.7)],
  book: ['M12 7c-2-2-5-2-8-2v13c3 0 6 0 8 2 2-2 5-2 8-2V5c-3 0-6 0-8 2zM12 7v13', ''],
  learn: ['M20 10v7', 'M12 4l9.5 5L12 14 2.5 9zM6 12.5l6 3.2 6-3.2V17c-3 3-9 3-12 0z'],
  media: ['', 'M6 3h9l4 4v14H6zM8.5 6v4H10V6zM11.5 6v4H13V6zM14.5 7.5V10H16V7.5z'],
  'cloud-off': ['M8 18H7.5a4.5 4.5 0 0 1-1-8.9M10 6.3a5.5 5.5 0 0 1 7.5 3.5 4 4 0 0 1 2 6M4 4l16 16', ''],
  devices: ['M16 8V5H4v11h7', 'M3 17h8.5v2.5H3zM13 10h8v11h-8zM15 12v6h4v-6z'],
  mobile: ['', 'M7 3h10v18H7zM9 5.5v10.5h6V5.5zM11 17.5V19h2v-1.5z'],
  screen: ['M4 5h16v11H4z', 'M10 16h4v3h3v2H7v-2h3z'],
  keyboard: ['', 'M3 6h18v12H3zM5.5 8.5v2h2v-2zM9.2 8.5v2h2v-2zM12.9 8.5v2h2v-2zM16.5 8.5v2h2v-2zM7.5 13v2.5h9V13z'],
  // Bookings
  'cal-add': [CAL + 'M12 11v6M9 14h6', 'M5 6h14v3H5z'],
  'cal-in': [CAL, 'M5 6h14v3H5zM11 10h2v3h3l-4 4.5L8 13h3z'],
  'cal-sync': [CAL + 'M8 12.5h6M10 16h6', 'M5 6h14v3H5zM13 10l4 2.5-4 2.5zM11 13.5L7 16l4 2.5z'],
  planning: ['M4 5h16v14H4z', 'M4 5h16v4H4zM7 11h6v2H7zM11 14.5h6v2h-6z'],
  pipeline: ['', 'M3.5 5H8v14H3.5zM9.75 5h4.5v8h-4.5zM16 5h4.5v11H16z'],
  template: ['', 'M4 3.5V20h16.5zM8 13v3h3z'],
  callsheet: [PAGE, 'M8 6h8v4H8zM9 12h6v2H9zM9 15.5h4v2H9z'],
  strips: ['', 'M4 4h12v4H4zM7 10h13v4H7zM4 16h10v4H4z'],
  shoot: ['M11 10v10M11 13l-5 7M11 13l5 7', 'M5 4h10v6H5zM16 6.5L20 4v6l-4-2.5z'],
  cut: [c(6.5, 17.5, 2.5) + c(17.5, 17.5, 2.5) + 'M8 15.5L17 4M16 15.5L7 4', ''],
  film: ['', 'M4 4h16v16H4zM6 6v2h2V6zM6 11v2h2v-2zM6 16v2h2v-2zM16 6v2h2V6zM16 11v2h2v-2zM16 16v2h2v-2zM10 6v5h4V6zM10 13v5h4v-5z'],
  music: ['M9 17V6l10-2v11', 'M8 5l12-2.4V7L8 9.4z' + c(6.5, 17, 2.5) + c(16.5, 15, 2.5)],
  palette: ['', 'M12 3a9 9 0 0 0 0 18c1.7 0 2.2-1.2 1.6-2.6S14 16 15.5 16H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10z' + c(7.3, 12.5, 1.6) + c(9.3, 7.8, 1.6) + c(14.5, 7.5, 1.6) + c(17.6, 11.5, 1.4)],
  clock: [c(12, 12, 8) + 'M12 7v5l4 2', ''],
  // Money
  money: ['', 'M3 6h18v12H3zM5 8v2h2V8zM17 14v2h2v-2z' + c(12, 12, 3.5) + c(12, 12, 1.5)],
  receipt: ['', 'M5 3l2.3 1.5L9.7 3 12 4.5 14.3 3l2.4 1.5L19 3v18l-2.3-1.5-2.4 1.5L12 19.5 9.7 21l-2.4-1.5L5 21zM8 8v2h8V8zM8 12v2h8v-2zM8 16v1.5h5V16z'],
  card: ['', 'M3 6h18v3H3zM3 11h18v7H3zM5.5 14v2h5v-2z'],
  tag: ['', 'M3.5 4h9l8.5 8.5-8.5 8.5-9-9z' + c(8, 8.5, 1.8)],
  chart: ['', 'M4 12h4v8H4zM10 4h4v16h-4zM16 9h4v11h-4z'],
  trend: ['M4 4v16h16M7 15l4-4 3 2 5-6', ''],
  sum: ['', 'M5 3h14v18H5zM7.5 5.5v4h9v-4zM7.5 12v2h2v-2zM11 12v2h2v-2zM14.5 12v2h2v-2zM7.5 16v2h2v-2zM11 16v2h2v-2zM14.5 16v2h2v-2z'],
  report: [PAGE, 'M8.5 13H11v4.5H8.5zM13 8.5h2.5v9H13z'],
  target: [c(12, 12, 8) + c(12, 12, 4), c(12, 12, 1.5)],
  forecast: ['M10 14l-3 7M12 13.5l4 7.5', 'M2.5 11L15 5.5l2 4.5-12.5 5.5zM16.5 4.5l3-1.3 2.5 5.6-3 1.3z'],
  whatif: ['M8 4h8M10 4v6l-5 9h14l-5-9V4', 'M8.5 13h7l3.5 6H5z'],
  trophy: ['M7 6H4c0 3 1 5 4 5M17 6h3c0 3-1 5-4 5', 'M7 4h10v5a5 5 0 0 1-4 4.9V17h3v3H8v-3h3v-3.1A5 5 0 0 1 7 9z'],
  car: ['', 'M6 5h12l3 6.5V18h-3v2h-3v-2H9v2H6v-2H3v-6.5zM7.5 7l-2 4.5h13l-2-4.5z' + c(7, 14.7, 1.4) + c(17, 14.7, 1.4)],
  // Equipment
  kit: ['M4 7h16v12H4zM4 13h16M9 7V4h6v3', 'M6.5 11h3v4h-3zM14.5 11h3v4h-3z'],
  service: ['', 'M20.6 7a5.5 5.5 0 0 1-7.5 6.6L7.2 19.9a2.2 2.2 0 0 1-3.1-3.1L10.4 10.9A5.5 5.5 0 0 1 17 3.4L13.8 6.6l.7 2.9 2.9.7z'],
  repair: ['', 'M3 4h12c3.5 0 6 2.5 6 6h-6V9h-3v12H8V9H3z'],
  clean: ['', 'M10.5 3h3v7h-3zM6 11h12v3H6zM6 15.5h3V21H6zM10.5 15.5h3V21h-3zM15 15.5h3V21h-3z'],
  firmware: ['M6 6h12v12H6zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3', 'M12 8l4 4h-3v4h-2v-4H8z'],
  // Field tools and the weather
  sun: ['M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1', c(12, 12, 4)],
  moon: ['', 'M14.5 3.3a9 9 0 1 0 6.2 12.5A7.8 7.8 0 0 1 14.5 3.3z'],
  polaris: ['', 'M12 2.5l2.3 7.2 7.2 2.3-7.2 2.3L12 21.5l-2.3-7.2L2.5 12l7.2-2.3z'],
  temp: ['M9 14V6a3 3 0 0 1 6 0v8a4.2 4.2 0 1 1-6 0z', c(12, 17, 2) + 'M11 9h2v6.5h-2z'],
  sound: ['M15 9c1.5 1.8 1.5 4.2 0 6M17.5 6c3.5 3.5 3.5 8.5 0 12', 'M3 9h4l5.5-5v16L7 15H3z'],
  range: ['', 'M3 8h18v8H3zM6 8v3h1.5V8zM9.5 8v4.5H11V8zM13 8v3h1.5V8zM16.5 8v4.5H18V8z'],
  'sun-cloud': ['M6 13a4.5 4.5 0 1 1 7.8-4.5M10 2.8V5M3 10h2M4.8 4.8l1.5 1.5M15.2 4.8l-1.5 1.5', 'M10.5 21a3.5 3.5 0 0 1-.3-7 4.8 4.8 0 0 1 9-.8A4 4 0 0 1 18.5 21z'],
  drizzle: ['M9 15.5l-1 3.5M15 15.5l-1 3.5', CLOUD],
  rain: ['M8.5 15.5l-2 5M13 15.5l-2 5M17.5 15.5l-2 5', CLOUD],
  storm: ['', CLOUD + 'M11 15h4l-2 2.5h3L10 22l1.5-3.5H8.5z'],
  snow: ['', CLOUD + c(7.5, 17, 1.6) + c(16.5, 17, 1.6) + c(12, 19, 1.6)],
  snowflake: ['M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9 4l3 3 3-3M9 20l3-3 3 3', ''],
  fog: ['M5 16.5h14M8 20h11', CLOUD],
  wind: ['M3 9h10a2.5 2.5 0 1 0-2.5-2.5M3 13h14a3 3 0 1 1-3 3M3 17h7', ''],
  // The clock, timecode notes and the prompter
  play: ['', 'M7 4l13 8-13 8z'],
  pause: ['', 'M6 5h4v14H6zM14 5h4v14h-4z'],
  stop: ['', 'M6 6h12v12H6z'],
  roll: ['', c(12, 12, 7)],
  'to-start': ['', 'M4 5h3v14H4zM20 5v14L9 12z'],
  cup: ['M17 10h3v5h-3M8 3v3M12 3v3', 'M4 8h13v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z'],
  flag: ['M6 3v18', 'M7 4h13l-3.5 4.5L20 13H7z'],
  stamp: ['', 'M9 6a3 3 0 1 1 5.2 2L13.5 12H19v4.5H5V12h5.5L9.8 8A3 3 0 0 1 9 6zM5 18h14v3H5z'],
  prompter: ['M12 14v5M7 20h10', 'M5 4h14l2 10H3zM8 6.5V8h8V6.5zM7.5 10v1.5h6V10z'],
  list: ['M10 6h10M10 12h10M10 18h10', 'M4 4.5h3v3H4zM4 10.5h3v3H4zM4 16.5h3v3H4z'],
  mirror: ['M12 3v18', 'M9 6.5v11L3 12zM15 6.5v11l6-5.5z'],
  mic: ['M6 10v1a6 6 0 0 0 12 0v-1M12 17v3M8 20h8', 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z'],
  speed: ['M6 18a8 8 0 1 1 12 0', 'M10.5 14.5L16 8l-2.7 8a1.7 1.7 0 0 1-2.8-1.5z'],
  controls: ['', 'M7 7h10c3 0 5 3.5 5 8 0 3-2.5 4-4.5 2L15 15H9l-2.5 2C4.5 19 2 18 2 15c0-4.5 2-8 5-8zM7 9v1.5H5.5V12H7v1.5h1.5V12H10v-1.5H8.5V9z' + c(16.2, 11.2, 1.5)],
  pedal: ['', 'M3.5 15.5L16 6l4 4.5L10 17H4zM3 18.5h18V21H3z'],
  // Groups of roles, where no mark above says it
  case: ['M9 8V5h6v3', 'M3 8h18v5h-7v-2h-4v2H3zM3 14.5h7V16h4v-1.5h7V20H3z'],
  director: ['M6 10l12 10M18 10L6 20M5 10h14M6 4v6M18 4v6', 'M5 4h14v4H5z'],
  drone: ['M3 7h7M14 7h7M6.5 7v3l3 2M17.5 7v3l-3 2M9 16l-2 4M15 16l2 4', 'M9 10h6v6H9z'],
  lamp: ['M9 13v7M5 20h8', 'M4 5h9v8H4zM14.5 6.5L20 3v12l-5.5-3.5z'],
  grip: ['M8 4v13M8 8h7M8 16l-4 5M8 16l4 5', c(8, 8, 2.5) + 'M14 5h6v8h-6z'],
  headphones: ['M5 14v-2a7 7 0 0 1 14 0v2', 'M4 13h4v7H4zM16 13h4v7h-4z'],
  art: ['M17 6h3v5h-8v3', 'M4 4h13v5H4zM10 14h4v7h-4z'],
  costume: ['M12 10V8a2.2 2.2 0 1 0-2.2-2.2M12 10l-8 6v2h16v-2z', ''],
  makeup: ['', 'M9.5 9V6l5-3v6zM8 10.5h8V15H8zM7 16.5h10V21H7z'],
  casting: ['M5 4h14v16H5z', c(12, 9.5, 2.5) + 'M8 17c0-3 1.3-4.3 4-4.3s4 1.3 4 4.3z'],
  talent: ['', 'M4 4.5c5 1.5 11 1.5 16 0V12c0 5-4 8.5-8 9-4-.5-8-4-8-9zM7 9.5v2h3.5v-2zM13.5 9.5v2H17v-2zM8 14c0 2.5 2 4 4 4s4-1.5 4-4c-2.5 1.3-5.5 1.3-8 0z'],
  safety: ['', 'M10.5 3h3l1.2 4.5H9.3zM8.9 9h6.2l1.1 4H7.8zM7.4 14.5h9.2l1 3.5H20v3H4v-3h2.4z'],
  van: ['', 'M3 6h11v10H3zM15.5 9h3l2.5 4v3h-5.5zM5 17h5a2.5 2.5 0 0 1-5 0zM14.5 17h5a2.5 2.5 0 0 1-5 0z'],
  live: ['M8.5 13.5a5 5 0 0 1 0-7M15.5 13.5a5 5 0 0 0 0-7M5.5 16.5a9.2 9.2 0 0 1 0-13M18.5 16.5a9.2 9.2 0 0 0 0-13', c(12, 10, 2) + 'M11 13h2v8h-2z'],
  camera: ['', 'M3 7h4l2-3h6l2 3h4v12H3z' + c(12, 13, 4) + c(12, 13, 2)],
  social: ['', 'M3 4h18v13h-6l-3 4-3-4H3zM12 14.5l4-4a2.3 2.3 0 0 0-4-2.3 2.3 2.3 0 0 0-4 2.3z'],
};
export const NAMES = Object.keys(I);
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, key) {
  if (typeof name !== 'string' || !Object.hasOwn(I, name)) return name || '';
  const [line, solid, width] = I[name], svg = document.createElementNS(NS, 'svg');
  // (the plain attributes are what a page with an older style sheet, or none of Vdex's, goes by)
  for (const [k, v] of Object.entries({ class: key ? 'vi vi-key' : 'vi', 'data-i': name, viewBox: key ? '0 0 24 24' : '2 2 20 20', width: '1.25em', height: '1.25em', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  const add = (d, more) => { if (!d) return; const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); for (const [k, v] of Object.entries(more || {})) p.setAttribute(k, v); svg.append(p); };
  add(line, width && { 'stroke-width': width }); add(solid, { fill: 'currentColor', stroke: 'none', 'fill-rule': 'evenodd' });
  return svg;
}
