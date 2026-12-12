// Vdex for Organisations, the server: what a freelancer may write (B4b, ideas 2 and 3; docs/organisations-design.md
// §15.15). A freelancer who holds the team's key (the admin gave them the team's chat) writes two kinds of record only:
// their own days (avail) and the time off they ask for (appr), both sealed under the team's key. The server cannot read a
// record's kind, so it keeps a freelancer to the records they made: a record of the team's key that is not there yet may
// be made (at most FOWN_MAX for one freelancer), and one they made may be written again (a new version, a deletion);
// every other record is refused (`forbidden`), so a freelancer can never overwrite a record anyone else wrote. Every
// device checks the kind and the writer as well (envelope.js). One row a record made: its key and the freelancer's id.
const FOWN = ['CREATE TABLE IF NOT EXISTS fown (k TEXT PRIMARY KEY, mid TEXT)', 'CREATE INDEX IF NOT EXISTS fown_mid ON fown (mid)'];   // (by mid: a count reads only that freelancer's rows)
export const FOWN_MAX = 200;   // a freelancer's days are one record; a request each, kept while the team keeps them

// May this freelancer (me) write item `it`, where `cur` is the record held now (null: none)? Claims a new one.
export function freelancerMay(team, me, it, cur) {
  if (it.s !== 'team') return false;
  made(team);
  const row = team.one('SELECT mid FROM fown WHERE k = ?', it.k);
  if (row) return row.mid === me.mid;
  if (cur) return false;
  if ((team.one('SELECT COUNT(*) AS n FROM fown WHERE mid = ?', me.mid) || { n: 0 }).n >= FOWN_MAX) return false;
  team.sql.exec('INSERT INTO fown VALUES (?, ?)', it.k, me.mid);
  return true;
}
// An admin's device writes a freelancer's days for them (`own`: their member id, B4b review): the record is theirs from
// then on, whoever made it first (a freelancer who wrote another's days before them no longer holds them).
export function fownGive(team, k, mid) {
  made(team);
  const row = team.one('SELECT mid FROM fown WHERE k = ?', k);   // (written only when it changes: one row read a push otherwise)
  if (!row || row.mid !== mid) team.sql.exec('INSERT OR REPLACE INTO fown VALUES (?, ?)', k, mid);
}
const made = team => { if (!team.fownMade) { for (const q of FOWN) team.sql.exec(q); team.fownMade = true; } };
// A freelancer who leaves (or becomes a member): their rows go (their records stay, and only an admin or member may write
// them then); the team deleted: all of them (mid absent).
export function fownForget(team, mid) {
  made(team);
  if (mid) team.sql.exec('DELETE FROM fown WHERE mid = ?', mid); else team.sql.exec('DELETE FROM fown');
}
