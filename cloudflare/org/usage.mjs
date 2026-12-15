// Vdex for Organisations, the server: what each kind of thing takes on a team's server (idea 24), for the admin's
// Storage card. Only what the server already holds, summed: the records' sizes by page (the page of each record is
// known to the server, its content is not), the chat messages' sizes by room kind (the general chat, bookings' chats,
// or departments' chats, B2) and the files' sizes, the same way. It opens nothing. A method of the Team object (team.mjs adds it to its
// prototype), kept here so the team's own file changes little.
const sum = (rows, key) => Object.fromEntries(rows.map(r => [r[key], { bytes: Number(r.n) || 0, count: Number(r.c) || 0 }]));
export const usageOps = {
  // GET /t/:t/space, the admin's device: { space: { pages: { <page>: { bytes, count } }, chat: { general, bookings,
  // departments }, files: { general, bookings, departments }, total: { text, files } } } (a kind with nothing is left out). Counted against the team's day like any request.
  op_space(b, x) {
    this.count(this.admin(x));
    const room = "CASE WHEN room = 'g' THEN 'general' WHEN room LIKE 'd.%' THEN 'departments' ELSE 'bookings' END";
    const pages = sum(this.all('SELECT s, COALESCE(SUM(size), 0) AS n, COUNT(*) AS c FROM recs GROUP BY s'), 's');
    const chat = sum(this.all(`SELECT ${room} AS k, COALESCE(SUM(size), 0) AS n, COUNT(*) AS c FROM msgs GROUP BY k`), 'k');
    const files = sum(this.all(`SELECT ${room} AS k, COALESCE(SUM(size), 0) AS n, COUNT(*) AS c FROM files WHERE done = 1 GROUP BY k`), 'k');
    const u = this.usage();
    return { space: { pages, chat, files, total: { text: u.text, files: u.files } } };
  },
};
