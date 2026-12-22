// Vdex for Organisations, the server: the digest (idea 19). A member who turns it on is emailed once a day or once a
// week with counts only, since the last one: new chat messages by others in the chats they can see, changes in
// Bookings (bookings, templates, checklists and archive notes alike, anyone's: the server cannot tell them apart),
// files added by others. Never a word of content, a name or the team's name: the server holds none of them. Off
// unless the member turns it on, from their own device (POST …/digest, which gives the server their address, sealed,
// as joining does); every email has a link that turns it off in one click (GET shows a button, POST is the button,
// and mail apps' one-click unsubscribe posts to it). It goes through the team's mail queue and the service's daily
// share for digests (ORG_DIGESTS_PER_DAY, 0 unless set: then none is sent); one that finds no room waits a day, and
// one with nothing new is not sent. While that share is 0 the digest is switched off: the app is told (`open` false)
// and offers it to nobody, and a member's turning it on is refused (`digest-off`), so nobody turns on what is never
// sent; a member who turned it on before keeps their row (still not sent) and may turn it off. The owner turns it on
// by setting ORG_DIGESTS_PER_DAY above 0, once a team asks for it. These are methods of the Team object (team.mjs adds them to its prototype), kept
// here so the team's own file changes little.
import { now, DAY, conf, limit, refuse, ahOf, sealText, signTicket, readTicket, team as inTeam, meter, no } from './secrets.mjs';
import { readText } from './router.mjs';
import { plainPage, SITE } from './mail.mjs';
import { scopesFor } from '../../js/org/proto.js';

const MIN = 60e3;
const EMAIL = v => (typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? v.trim().toLowerCase() : '');
export const DIGEST_HOW = Object.freeze({ daily: DAY, weekly: 7 * DAY });
export const digestShare = env => { const n = Number(String(conf(env, 'ORG_DIGESTS_PER_DAY') || '').trim()); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
const MID = /^m_[A-Za-z0-9_-]{16}$/;
const TID = /^t_[A-Za-z0-9_-]{22}$/;
const word = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const day = t => new Date(t).toISOString().slice(0, 10);

// What one email says, from counts alone. `off`: the signed link that turns it off.
export function digestMail({ since, msgs, books, files }, off) {
  const parts = [msgs ? word(msgs, 'new message') : '', books ? word(books, 'change') + ' in Bookings' : '', files ? word(files, 'file') + ' added' : ''].filter(Boolean);
  const line = `Since ${day(since)} in your team on Vdex: ${parts.join(', ')}.`;
  return {
    subject: 'What is new in your team on Vdex',
    text: `${line}\n\nOpen Vdex to see them: ${SITE}/\n\nYou asked for this summary in Vdex (Team, Email summary). Turn it off: ${off}\n`,
    html: `<p>${line}</p><p><a href="${SITE}/">Open Vdex</a> to see them.</p><p>You asked for this summary in Vdex (Team, Email summary). <a href="${off}">Turn it off</a></p>`,
    headers: { 'List-Unsubscribe': `<${off}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
export const digestOffLink = async (env, tid, mid) => SITE + '/org/digest-off?k=' + (await signTicket(env, 'digest-off', { t: tid, mid }));

export const digestOps = {
  digestTable() { this.sql.exec('CREATE TABLE IF NOT EXISTS digest (mid TEXT PRIMARY KEY, how TEXT, to_sealed TEXT, since INTEGER, due INTEGER)'); },
  // GET /t/:t/digest → { digest: { how: 'off' | 'daily' | 'weekly', open } } for this device's member (`open`: the
  // service sends digests now; the app offers the digest only then). POST { how, email }: on (with the member's own
  // signed-in address; `digest-off` while the service sends none) or off (always).
  async op_digest(b, x) {
    const me = this.count(this.device(x)); this.digestTable();
    if (b.how === undefined) { const r = this.one('SELECT how FROM digest WHERE mid = ?', me.mid); return { digest: { how: r ? r.how : 'off', open: digestShare(this.env) > 0 } }; }
    if (b.how === 'off') { this.sql.exec('DELETE FROM digest WHERE mid = ?', me.mid); return { digest: { how: 'off', open: digestShare(this.env) > 0 } }; }
    if (!DIGEST_HOW[b.how]) refuse('bad-request');
    if (!digestShare(this.env)) refuse('digest-off'); // switched off: nothing would be sent
    const email = EMAIL(b.email); if (!email || (await ahOf(this.env, email)) !== x.ah) refuse('bad-request'); // only the address this device signed in with
    const t = now(), was = this.one('SELECT since FROM digest WHERE mid = ?', me.mid);
    this.sql.exec('INSERT OR REPLACE INTO digest VALUES (?, ?, ?, ?, ?)', me.mid, b.how, await sealText(this.env, email), was ? was.since : t, t + DIGEST_HOW[b.how]);
    await this.wake(Date.now() + DIGEST_HOW[b.how]);
    return { digest: { how: b.how, open: digestShare(this.env) > 0 } };
  },
  // Whether the member's digest is still on (a queued one turned off since is dropped, drain()).
  digestOn(mid) { this.digestTable(); return !!this.one('SELECT 1 AS x FROM digest WHERE mid = ?', mid); },
  // From the link in the email (open: the Worker has read the signed ticket): off.
  op_digestOff(b) { if (!this.exists()) return { ok: true }; this.digestTable(); if (MID.test(b.mid)) this.sql.exec('DELETE FROM digest WHERE mid = ?', b.mid); return { ok: true }; },
  // The counts for one member since `since`, in what they can see, by the times and sizes the server holds.
  digestCounts(m, mid, since) {
    const scopes = scopesFor(m.role, m.pages || [], m.chat), books = scopes.includes('bookings') ? 1 : 0, team = scopes.includes('team') ? 1 : 0;
    // The team's chat (g) for those who hold the team key; a department's (d.<id>, sealed with the team key; the server
    // cannot tell whose department it is) only for the team's admins and members, as every road to a room (proto.js
    // mayRoom: a freelancer given the team's chat has General only, B2); a booking's chat for one with Bookings.
    // A freelancer or guest: also the chats of the bookings shared with them (B2, December: shares.mjs inRoom).
    const depts = team && (m.role === 'admin' || m.role === 'member') ? 1 : 0, shared = !books && (m.role === 'freelancer' || m.role === 'guest') ? 1 : 0;
    // (and the shoot days' rooms that are theirs, B5b: a share's day rows, unit.mjs; a member's are among 'b.%')
    this.unitTables();   // (the table is named in the query whoever reads it)
    const room = "((? = 1 AND room = 'g') OR (? = 1 AND room LIKE 'b.%') OR (? = 1 AND room LIKE 'd.%') OR (? = 1 AND room IN (SELECT room FROM shares WHERE mid = ? AND gone = 0 AND room IS NOT NULL))"
      + " OR (? = 1 AND room IN (SELECT d.room FROM dayshares d JOIN shares s ON s.mid = d.mid AND s.id = d.id WHERE d.mid = ? AND s.gone = 0)))";
    return {
      since,
      msgs: this.one(`SELECT COUNT(*) AS n FROM msgs WHERE at > ? AND ver = 1 AND mid != ? AND ${room}`, since, mid, team, books, depts, shared, mid, shared, mid).n,
      books: books ? this.one("SELECT COUNT(*) AS n FROM recs WHERE s = 'bookings' AND at > ?", since).n : 0,
      files: this.one(`SELECT COUNT(*) AS n FROM files WHERE done = 1 AND at > ? AND mid != ? AND ${room}`, since, mid, team, books, depts, shared, mid, shared, mid).n,
    };
  },
  // The alarm's part (team.mjs tick()): → when it wants the alarm again, or null with nobody signed up.
  async digestTick(t) {
    this.digestTable();
    const rows = this.all('SELECT mid, how, to_sealed, since, due FROM digest ORDER BY due LIMIT ?', limit('digestPerRun', 50));
    if (!rows.length) return null;
    const st = this.log(), share = digestShare(this.env);
    for (const r of rows) {
      if (r.due > t) break;
      const m = st && st.members[r.mid];
      if (!m || m.state !== 'member') { this.sql.exec('DELETE FROM digest WHERE mid = ?', r.mid); continue; } // left or removed: their address goes
      if (this.isHeld(r.mid)) { this.sql.exec('UPDATE digest SET due = ? WHERE mid = ?', t + DAY, r.mid); continue; } // locked out by the company's staff list (B6: scim.mjs): nothing is sent, and it goes on once they are let back in
      const c = this.digestCounts(m, r.mid, r.since), next = t + (DIGEST_HOW[r.how] || DAY);
      if (!c.msgs && !c.books && !c.files) { this.sql.exec('UPDATE digest SET due = ? WHERE mid = ?', next, r.mid); continue; } // nothing new: nothing sent
      const took = share ? await meter(this.env, 'mail-take', { cls: 'digest' }).catch(() => null) : null;
      if (!took || took.status !== 200 || !took.body.ok) { this.sql.exec('UPDATE digest SET due = ? WHERE mid = ?', t + DAY, r.mid); continue; } // no room today: tomorrow, still since the last one
      this.sql.exec('UPDATE digest SET since = ?, due = ? WHERE mid = ?', t, next, r.mid);
      await this.mailTo(r.to_sealed, 'digest', { mid: r.mid, ...c });
    }
    const n = this.one('SELECT MIN(due) AS d FROM digest');
    return n && n.d ? Math.max(n.d, t + MIN) : null;
  },
};
// GET/POST /org/digest-off?k=<signed>: GET shows one button and changes nothing (mail scanners open links); POST is
// the button, and mail apps' one-click unsubscribe (RFC 8058) posts here with the same link.
export async function digestOff(request, env) {
  const url = new URL(request.url);
  let k = url.searchParams.get('k');
  if (!k && request.method === 'POST') k = new URLSearchParams(await readText(request, 4096)).get('k');
  const v = k ? await readTicket(env, 'digest-off', k) : null;
  if (!v || !TID.test(String(v.t)) || !MID.test(String(v.mid))) return no('not-found');
  if (request.method === 'GET') return plainPage(200, 'Vdex email summary', `<h1>Email summary from your team on Vdex</h1><p>Press the button and this summary will not be sent again.</p><form method="post" action="/org/digest-off"><input type="hidden" name="k" value="${k.replace(/[^A-Za-z0-9._-]/g, '')}"><button type="submit">Turn off the summary</button></form>`);
  const r = await inTeam(env, v.t, 'digestOff', { b: { mid: v.mid } });
  if (r.status !== 200 && r.status !== 410 && r.status !== 404) return no('server');
  return plainPage(200, 'Vdex email summary', '<h1>The summary is off.</h1><p>To have it again, turn it on in Vdex, under Team, Email summary.</p>');
}
