// Vdex for Organisations, the server: the weekly licence check (docs/organisations-design.md §10.13). Once a week, at
// each team's own random day and hour, the team's object looks at what the server already holds about how the team is
// used, never at anything a member wrote (that is sealed on the devices, and the server cannot open it):
//   shared    one member's seat used by several people: on several days of the week, two of the member's devices were
//             used in the same hour from two countries (the country of the request, as Cloudflare names it); most
//             days of the week when one of the two is a phone or tablet (roaming, a laptop's VPN)
//   devices   one member's devices swapped often: many new devices in a week, past the member's first week
//   seats     seats rotated: members taken out and new ones let in, more than a team's normal comings and goings,
//             or people taken out and let in again; the admin's doing
//   paid      the team uses more than it pays for: more members than seats with no over-seats notice running, more
//             stored than its quota, or counted as paid while its last paid period ended days ago (a lost event)
// Each finding goes to the owner (the Meter keeps the list, admin.mjs shows it, and the owner is emailed a weekly
// summary) and the team's admin is warned, by email and on the Team page. When the same member is found again at the
// next three weekly checks (four in a row, each member's own count), that member cannot sign in to any team: their email
// address, their devices' keys and their desktop computers' install tags, until the owner lifts it. The rest of the
// team keeps working. A `paid` finding never bans anyone: it is as often the server's or Stripe's mistake.
//
// What is kept, and how long: the hours each device was used in the week being looked at, with the country and region
// of the request (`chk_seen`, emptied at each check); a desktop computer's install tag beside its device (`chk_dev`,
// while the device is in the team); and the findings of the last weeks, counts and country codes only (`chk`, at most
// checkKeptWeeks weeks, longer only while a ban stands).
import { EMAILS } from '../../js/org/proto.js';
import { memberOf } from '../../js/org/log.js';
import { now, DAY, conf, limit, numberOf, modeOf, reply, no, refuse, meter, team as inTeam, openText, sealText } from './secrets.mjs';
import { b64u } from '../../js/org/keys.js';
import { send } from './mail.mjs';

export const CONTACT = 'support@crowmade.app';
export const WEEK = 7 * DAY;
const HOUR = 3600e3, MiB = 1024 * 1024;
const rand = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
// When a team (or a desktop code) is first looked at: at a random moment of the coming week, and then every 7 days
// at that same day and hour. A spec may set the first moment (`checkFirstMs`).
const firstAt = t => t + Math.max(0, Number(limit('checkFirstMs', -1)) >= 0 ? Number(limit('checkFirstMs', -1)) : Math.floor(rand() * WEEK));
const nextAfter = (at, t) => { let n = at; while (n <= t) n += WEEK; return n; };

/* --------------------------------------------- what a request says --------------------------------------------- */
// The country and region of a request, as Cloudflare names them (`GB-ENG`, `US-CA`): no town, no internet address.
export function geoOf(request) {
  const cf = (request && request.cf) || {}, c = typeof cf.country === 'string' && /^[A-Z]{2}$/.test(cf.country) ? cf.country : '';
  const r = typeof cf.regionCode === 'string' && /^[A-Za-z0-9]{1,3}$/.test(cf.regionCode) ? cf.regionCode.toUpperCase() : '';
  return c ? (r ? c + '-' + r : c) : '';
}
const cleanGeo = v => (typeof v === 'string' && /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(v) ? v : '');
const countryOf = place => place.slice(0, 2);
// A desktop computer's install tag: the 12 characters the licence server shows for a computer on a code's list
// (cloudflare/worker.mjs tagOf), which the desktop app sends when it signs in to a team (desktop/main.js).
export const cleanTag = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{12}$/.test(v) ? v : '');

/* ----------------------------------------------- inside a team ----------------------------------------------- */
const fresh = () => ({ next: 0, streak: 0, weeks: [], banned: {} });
function stateOf(team) { if (!team.chk) team.chk = { ...fresh(), ...(team.kv('chk') || {}) }; return team.chk; }
function keep(team, c) { team.chk = c; team.put('chk', c); }
function tables(team) {
  if (team.chkT) return;
  team.sql.exec('CREATE TABLE IF NOT EXISTS chk_seen (hour INTEGER, did TEXT, place TEXT, PRIMARY KEY (hour, did, place))');
  team.sql.exec('CREATE TABLE IF NOT EXISTS chk_dev (did TEXT PRIMARY KEY, it TEXT)');
  team.chkT = true;
}
// A device of the team made a request (team.mjs device()): a member who is banned is refused, and otherwise the hour,
// the country and region, and a desktop's install tag are noted, once an hour for each place (kept in memory between).
export function seen(team, x, mid) {
  const c = stateOf(team);
  if (c.banned[mid]) refuse('banned', { contact: CONTACT });
  const place = cleanGeo(x.geo), it = cleanTag(x.it);
  if (!place && !it) return;
  const h = Math.floor(now() / HOUR), mem = team.chkSeen || (team.chkSeen = new Map()), k = x.did + '|' + place + '|' + it;
  if (mem.get(k) === h) return;
  if (mem.size > 4000) mem.clear();
  mem.set(k, h); tables(team);
  if (place) team.sql.exec('INSERT OR IGNORE INTO chk_seen VALUES (?, ?, ?)', h, String(x.did), place);
  if (it) team.sql.exec('INSERT OR REPLACE INTO chk_dev VALUES (?, ?)', String(x.did), it);
}
// The team is deleted: what the check kept goes with the rest (team.mjs destroy()).
export function forget(team) {
  team.chk = null; team.chkT = false; team.chkSeen = null;
  team.sql.exec('DROP TABLE IF EXISTS chk_seen'); team.sql.exec('DROP TABLE IF EXISTS chk_dev'); team.put('chk', null);
}

// The team's alarm (team.mjs tick()): when the check is next due. A team first gets its own random moment of the
// week; at that moment each week the check runs, and the next is 7 days on.
export async function weekly(team, t) {
  const st = team.log(); if (!st || st.ended) return null;
  const c = stateOf(team);
  if (!c.next) { keep(team, { ...c, next: firstAt(t) }); return team.chk.next; }
  if (t < c.next) return c.next;
  await run(team, st, t);
  keep(team, { ...stateOf(team), next: nextAfter(c.next, t) });
  return team.chk.next;
}

// The four findings, each { kind, mid?, … counts }.
function shared(team, st, from) {
  const by = new Map(); // mid → hour → did → Set(country)
  for (const r of team.all('SELECT hour, did, place FROM chk_seen WHERE hour >= ?', Math.floor(from / HOUR))) {
    const mid = memberOf(st, r.did); if (!mid) continue;
    const hours = by.get(mid) || by.set(mid, new Map()).get(mid), devs = hours.get(r.hour) || hours.set(r.hour, new Map()).get(r.hour);
    (devs.get(r.did) || devs.set(r.did, new Set()).get(r.did)).add(countryOf(r.place));
  }
  // A clash in which one of the two devices is a phone or tablet is weak: abroad, mobile data usually comes home
  // (roaming) while the laptop is on local Wi-Fi, and a laptop on an always-on VPN that leaves from another country
  // clashes with the phone every working day. Those need most days of the week (`checkClashDaysWeak`).
  const mobile = new Set(team.all("SELECT did FROM devs WHERE kind IN ('play', 'ios')").map(r => r.did)), out = [];
  for (const [mid, hours] of by) {
    const days = new Set(), strong = new Set(), countries = new Set(); let n = 0;
    for (const [hour, devs] of hours) {
      const each = [...devs], apart = (a, b) => [...a[1]].some(x => [...b[1]].some(y => y !== x));
      const pairs = each.flatMap((a, i) => each.slice(i + 1).filter(b => apart(a, b)).map(b => [a[0], b[0]]));
      if (!pairs.length) continue;
      const day = Math.floor(hour * HOUR / DAY); n++; days.add(day); for (const [, s] of each) for (const x of s) countries.add(x);
      if (pairs.some(([a, b]) => !mobile.has(a) && !mobile.has(b))) strong.add(day);
    }
    if (strong.size >= limit('checkClashDays') || days.size >= limit('checkClashDaysWeak')) out.push({ kind: 'shared', mid, days: days.size, hours: n, countries: [...countries].sort().slice(0, 4) });
  }
  return out;
}
function devices(team, st, from) {
  const first = new Map(), fresh = new Map();
  for (const r of team.all('SELECT mid, since FROM devs WHERE since IS NOT NULL ORDER BY since')) {
    if (!first.has(r.mid)) first.set(r.mid, r.since);
    else if (r.since >= from && r.since > first.get(r.mid) + WEEK) fresh.set(r.mid, (fresh.get(r.mid) || 0) + 1);
  }
  return [...fresh].filter(([mid, n]) => n >= limit('checkNewDevices') && st.members[mid] && st.members[mid].state === 'member').map(([mid, n]) => ({ kind: 'devices', mid, n }));
}
function seats(team, st, c, from) {
  // People taken out this week, from the log's own entries (their time is the signer's, within minutes of the server's).
  const last = c.weeks.length ? c.weeks[c.weeks.length - 1].n : Math.max(0, st.n - 2000), out = new Set();
  for (const r of team.all('SELECT entry FROM log WHERE n > ? ORDER BY n', last)) {
    const e = JSON.parse(r.entry); if (!(e.at >= from)) continue;
    if (e.op === 'remove') out.add(e.body.mid); else if (e.op === 'leave') { const mid = devOwner(team, e.by); if (mid) out.add(mid); }
  }
  // New members this week: their first device came in this week. Back: one of them has the address of someone who
  // was in the team before and went.
  const first = new Map(); for (const r of team.all('SELECT mid, MIN(since) AS at FROM devs GROUP BY mid')) first.set(r.mid, r.at);
  const ins = [...first].filter(([mid, at]) => at >= from && mid !== st.admin).map(([mid]) => mid);
  const gone = new Set(Object.keys(st.members).filter(mid => st.members[mid].state === 'gone' && first.has(mid)).map(mid => st.members[mid].ah));
  const back = ins.filter(mid => st.members[mid] && gone.has(st.members[mid].ah) && Object.keys(st.members).some(o => o !== mid && st.members[o].ah === st.members[mid].ah && st.members[o].state === 'gone' && first.has(o))).length;
  const n = Math.min(out.size, ins.length), seatsNow = Number(team.billing().seats) || 0;
  const need = Math.max(limit('checkSwapMin'), Math.ceil(seatsNow * limit('checkSwapShare')));
  return n >= need || back >= limit('checkReturns') ? [{ kind: 'seats', mid: st.admin, out: out.size, in: ins.length, back, seats: seatsNow }] : [];
}
const devOwner = (team, did) => (team.one('SELECT mid FROM devs WHERE did = ?', String(did)) || {}).mid || null;
async function paid(team, t, hooks) {
  const v = team.billing(), q = hooks.quota(team.face()), u = team.usage(), out = [], over = limit('checkQuotaOver');
  if (v.members > v.seats && !v.over) out.push({ kind: 'paid', why: 'seats', members: v.members, seats: v.seats });
  if (['trial', 'paid', 'late'].includes(v.state) && (u.files > q.files * over || u.text > q.text * over)) out.push({ kind: 'paid', why: 'storage', mb: Math.round((u.files + u.text) / MiB), quota: Math.round((q.files + q.text) / MiB) });
  if (v.state === 'paid' && v.paidUntil && v.paidUntil < t - 2 * DAY) out.push({ kind: 'paid', why: 'payment', days: Math.floor((t - v.paidUntil) / DAY) });
  return out;
}

async function run(team, st, t) {
  const { hooks } = await import('./index.mjs'); // (index.mjs imports team.mjs, which imports this file)
  // The week since the last check (at most 7 days): nothing is counted at two checks.
  const c = stateOf(team), prev = c.weeks[c.weeks.length - 1], from = Math.max(t - WEEK, prev ? prev.at : 0);
  tables(team);
  const flags = [...shared(team, st, from), ...devices(team, st, from), ...seats(team, st, c, from), ...(await paid(team, t, hooks))]
    .filter(f => !f.mid || !c.banned[f.mid]);
  // The week looked at is not kept: only what was found in it.
  team.sql.exec('DELETE FROM chk_seen WHERE hour < ?', Math.floor(t / HOUR));
  team.sql.exec('DELETE FROM chk_dev WHERE did NOT IN (SELECT did FROM devs WHERE out IS NULL)');
  const before = !!prev && prev.flags.length > 0 && t - prev.at <= WEEK + 2 * DAY;
  let streak = flags.length ? (before ? c.streak + 1 : 1) : 0;
  const weeks = [...c.weeks, { at: t, n: st.n, flags }].filter(w => t - w.at < limit('checkKeptWeeks') * WEEK).slice(-limit('checkKeptWeeks'));
  // Four weekly checks in a row that found the same member: that member is banned (the admin, for seats rotated). The
  // count is each member's own (`runs`), so nobody is banned at their first finding; a `paid` finding counts for nobody.
  const runs = memberRuns(c, prev, t, flags, st);
  const targets = Object.keys(runs).filter(mid => runs[mid] >= limit('checkWeeks'));
  for (const mid of targets) delete runs[mid];
  const banned = { ...c.banned };
  for (const mid of targets) banned[mid] = { at: t, kinds: [...new Set(flags.filter(f => f.mid === mid).map(f => f.kind))] };
  if (targets.length) streak = 0; // a new round of warnings for whatever is found next
  keep(team, { ...c, streak, weeks, banned, runs });
  for (const mid of targets) await ban(team, st, mid, banned[mid].kinds, t);
  // The week of four is the furthest any member found here has come (0: only `paid`, which leads to no ban).
  const week = targets.length ? limit('checkWeeks') : Math.max(0, ...Object.values(runs));
  await meter(team.env, 'check-report', { tid: team.tid, at: t, streak: week, flags, banned: Object.keys(banned), fresh: targets.length }).catch(() => null);
  if (!flags.length) return;
  const kinds = [...new Set(flags.map(f => f.kind))];
  const notes = team.kv('notes') || [];
  notes.push({ kind: 'check', kinds, week, mids: [...new Set(flags.map(f => f.mid).filter(Boolean))].slice(0, 20), banned: targets, at: t });
  team.put('notes', notes.slice(-20)); team.changed();
  await team.mailAdmin(targets.length ? 'check-ban' : 'check-warning', { flags: brief(flags), week, n: targets.length });
}
// Each member's own count of weekly checks in a row that found them (not for `paid`): a check more than a week and two
// days after the last one, or one that does not find the member, starts that member's count again.
function memberRuns(c, prev, t, flags, st) {
  const was = prev && t - prev.at <= WEEK + 2 * DAY ? c.runs || {} : {}, runs = {};
  for (const f of flags) if (f.kind !== 'paid' && f.mid && st.members[f.mid] && !runs[f.mid]) runs[f.mid] = (Number(was[f.mid]) || 0) + 1;
  return runs;
}
// What an email may carry of the findings: the kinds and their counts, never a member's id.
const brief = flags => flags.map(f => ({ ...f, mid: undefined }));

// The member's address, devices and desktop install tags go on the ban list (the Meter), and their sockets close.
async function ban(team, st, mid, kinds, t) {
  const m = st.members[mid], dids = Object.keys(m.devices || {});
  const its = dids.length ? team.all(`SELECT it FROM chk_dev WHERE did IN (${dids.map(() => '?').join(', ')})`, ...dids).map(r => r.it) : [];
  const keys = ['a:' + m.ah, ...dids.map(d => 'd:' + d), ...its.map(i => 'i:' + i)];
  await meter(team.env, 'ban-add', { tid: team.tid, mid, keys, at: t, kinds }).catch(() => null);
  team.each((ws, a) => { if (dids.includes(a.did)) try { ws.close(1008, 'banned'); } catch { /* gone */ } });
}

// The owner's tools reach the team through its object (team.mjs op_check): its admin's address, for the list; and a
// lifted ban, which also starts the team's count of weeks again.
export async function teamCall(team, b) {
  if (!team.log()) return { gone: true };
  if (b.op === 'admin') return { admin: (await team.adminAddress()) || null };
  if (b.op === 'lift') {
    const c = stateOf(team), banned = { ...c.banned };
    if (typeof b.mid === 'string') delete banned[b.mid]; else for (const k of Object.keys(banned)) delete banned[k];
    keep(team, { ...c, banned, streak: 0, runs: {}, weeks: c.weeks.map(w => ({ ...w, flags: [] })) });
    return { ok: true, banned: Object.keys(banned) };
  }
  return { error: 'bad-request' };
}

/* --------------------------------------------------- emails --------------------------------------------------- */
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const WHAT = {
  shared: f => `One member's devices were used in the same hour from two countries (${(f.countries || []).join(', ')}) on ${many(f.days, 'day', 'days')} this week: a sign that one member's sign-in is used by more than one person.`,
  devices: f => `One member's sign-in added ${many(f.n, 'new device', 'new devices')} this week.`,
  seats: f => `${many(f.out, 'member was', 'members were')} taken out of the team and ${many(f.in, 'new member', 'new members')} let in this week${f.back ? `, ${many(f.back, 'person', 'people')} of them let in again after being taken out` : ''}: a sign that seats are passed round.`,
  paid: f => (f.why === 'seats' ? `The team has ${f.members} members for ${many(f.seats, 'seat', 'seats')}.` : f.why === 'storage' ? `The team stores about ${f.mb} MB, more than the ${f.quota} MB it has.` : `The team's last paid period ended ${many(f.days, 'day', 'days')} ago and no payment has come.`),
};
const HOW = 'Vdex cannot read what your team writes: the check looks only at when your team\'s devices are used and from which country, at the member list, and at what is paid for.';
const CONTEST = `If this is your team's normal use (for example a VPN, or new computers), or you think the check is wrong, reply to ${CONTACT}: a person reads every reply and can clear it.`;
export const CHECK_MAILS = ['check-warning', 'check-ban', 'code-warning', 'code-ban', 'check-summary'];
const para = (subject, lines) => ({ subject, text: lines.join('\n\n') + '\n', html: lines.map(l => `<p>${esc(l)}</p>`).join('') });
export function checkMail(kind, d = {}) {
  const found = (Array.isArray(d.flags) ? d.flags : []).filter(f => WHAT[f.kind]).map(f => WHAT[f.kind](f)), left = Math.max(0, limit('checkWeeks') - (d.week || 1));
  if (kind === 'check-warning') return para('Vdex\'s weekly licence check found something in your team', [
    'Vdex checks every team once a week for signs that a licence is shared or got round. This week\'s check found:', ...found,
    d.week ? `This is week ${d.week} of ${limit('checkWeeks')} for the member it is about. If each of the next ${many(left, 'weekly check', 'weekly checks')} still ${left === 1 ? 'finds' : 'find'} it about that same member, they will not be able to sign in to any team on Vdex (their email address, their devices and their desktop computers) until we lift it. The rest of your team keeps working. Nothing changes for now.`
      : 'A finding about what the team pays for never stops anyone\'s sign-in: it is as often our mistake or the payment service\'s. Please look at Team, Billing, or reply to us.',
    HOW, CONTEST]);
  if (kind === 'check-ban') return para('Vdex has stopped a sign-in in your team after four weekly checks', [
    `Vdex's weekly licence check found the same thing four weeks in a row, so ${many(d.n || 1, 'member', 'members')} of your team can no longer sign in to any team on Vdex: their email address, their devices and their desktop computers. What was found:`, ...found,
    'The rest of your team keeps working. You can still take that member out of the team, or keep them in until it is cleared.', HOW,
    `To contest it, reply to ${CONTACT}: a person reads every reply, looks at what was found, and can lift it.`]);
  if (kind === 'code-warning' || kind === 'code-ban') {
    const what = (Array.isArray(d.flags) ? d.flags : []).map(f => (f.kind === 'copies' ? `Copies of one installation of Vdex were found on ${many(f.n, 'occasion', 'occasions')} this week (its licence file copied to another computer).` : `${many(f.n, 'computer', 'computers')} came onto your licence code this week in place of others.`));
    const lost = d.whole ? 'your licence code' : 'the computers that came onto your code in these weeks';
    const how = 'Vdex looks only at the list of computers on your code (a short tag for each, never its name or what is on it) and when it changed. Replacing a computer now and then is normal and is not counted against you.';
    if (kind === 'code-warning') return para('Vdex\'s weekly licence check found something on your desktop licence code', [
      'Vdex checks each desktop licence code once a week for signs that it is shared. This week\'s check found:', ...what,
      `This is week ${d.week || 1} of ${limit('checkWeeks')}. If the next ${many(left, 'weekly check', 'weekly checks')} still ${left === 1 ? 'finds' : 'find'} it, ${lost} will stop working with Vdex until we lift it. Nothing changes for now.`, how, `If this is your normal use (for example new computers), or you think the check is wrong, reply to ${CONTACT}: a person reads every reply and can clear it.`]);
    return para('Vdex has stopped computers on your desktop licence code after four weekly checks', [
      `Vdex's weekly licence check found the same thing four weeks in a row, so ${lost} can no longer use it${d.whole ? '' : ', and the code takes no new computer'}. What was found:`, ...what, how,
      `To contest it, reply to ${CONTACT}: a person reads every reply, looks at what was found, and can lift it.`]);
  }
  return null;
}

/* --------------------------------------------------- the Meter --------------------------------------------------- */
// The ban list, the owner's list of findings and the weekly summary are kept in the one Meter (meter.mjs), in tables
// of their own: no address and no name, only the hashes and ids the server uses anyway.
export function meterTables(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS chk_bans (k TEXT PRIMARY KEY, tid TEXT, mid TEXT, ref TEXT, at INTEGER)');
  sql.exec('CREATE TABLE IF NOT EXISTS chk_teams (tid TEXT PRIMARY KEY, at INTEGER, streak INTEGER, flags TEXT, banned TEXT)');
  sql.exec('CREATE TABLE IF NOT EXISTS chk_meta (k TEXT PRIMARY KEY, v TEXT)');
  sql.exec('CREATE TABLE IF NOT EXISTS chk_codes (ref TEXT PRIMARY KEY, next INTEGER, adds INTEGER, swaps INTEGER, stale INTEGER, tags TEXT, streak INTEGER, flags TEXT, banned INTEGER, mail TEXT)');
  // A computer let go this week (`frees`: a seat a new computer may then take, which is what counts), the code's seats,
  // and an email owed to the buyer (`owe`: a warning or ban not sent yet, for want of a notice or Resend failing).
  for (const col of ['frees INTEGER DEFAULT 0', 'seats INTEGER DEFAULT 0', 'owe TEXT']) try { sql.exec('ALTER TABLE chk_codes ADD COLUMN ' + col); } catch { /* there already */ }
}
const KEY = /^[adicn]:[A-Za-z0-9_:.-]{1,64}$/;
const metaOf = (m, k) => { const r = m.one('SELECT v FROM chk_meta WHERE k = ?', k); return r ? JSON.parse(r.v) : null; };
const metaPut = (m, k, v) => m.sql.exec('INSERT OR REPLACE INTO chk_meta VALUES (?, ?)', k, JSON.stringify(v));
const sumOf = (m, t) => metaOf(m, 'sum') || { next: t + WEEK, since: t, checked: 0, flagged: 0, bans: 0 };
export const METER_OPS = {
  // One of the day's notices for an email of the Meter's own (the owner's summary, a desktop code's notices).
  takeNotice(t, peek = false) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (this.mailUsed(day, 'notice') >= Math.floor(EMAILS.classes.notice * numberOf(this.env, 'ORG_EMAILS_PER_DAY', EMAILS.perDay) / EMAILS.perDay)) return false; // (meter.mjs shareOf)
    if (!peek) this.sql.exec("INSERT INTO mail VALUES (?, 'notice', 1) ON CONFLICT (day, cls) DO UPDATE SET n = n + 1", day); // peek: only whether one is left
    return true;
  },
  // Whether any of these keys is banned: an address's hash (a:), a device (d:), a desktop install tag (i:), a code (c:), a code's new computers (n:).
  op_ban_peek(b) {
    const keys = (Array.isArray(b.keys) ? b.keys : []).filter(k => typeof k === 'string' && KEY.test(k)).slice(0, 8);
    const hit = keys.length ? this.one(`SELECT k FROM chk_bans WHERE k IN (${keys.map(() => '?').join(', ')}) LIMIT 1`, ...keys) : null;
    return reply({ banned: !!hit });
  },
  op_ban_add(b, t) {
    if (typeof b.tid !== 'string' || typeof b.mid !== 'string') return no('bad-request');
    for (const k of (Array.isArray(b.keys) ? b.keys : []).filter(k => typeof k === 'string' && KEY.test(k)).slice(0, 40)) this.sql.exec('INSERT OR REPLACE INTO chk_bans VALUES (?, ?, ?, NULL, ?)', k, b.tid.slice(0, 40), b.mid.slice(0, 40), t);
    return reply({ ok: true });
  },
  // A team's weekly check: counted for the owner's summary, and kept on the owner's list while it found something or
  // a ban of the team's stands.
  op_check_report(b, t) {
    if (typeof b.tid !== 'string') return no('bad-request');
    const s = sumOf(this, t), flags = Array.isArray(b.flags) ? b.flags.slice(0, 40) : [], banned = Array.isArray(b.banned) ? b.banned.slice(0, 40) : [];
    s.checked++; if (flags.length) s.flagged++; s.bans += Number(b.fresh) || 0; metaPut(this, 'sum', s);
    if (flags.length || banned.length) this.sql.exec('INSERT OR REPLACE INTO chk_teams VALUES (?, ?, ?, ?, ?)', b.tid.slice(0, 40), t, Math.max(0, Number(b.streak) || 0), JSON.stringify(flags).slice(0, 8000), JSON.stringify(banned));
    else this.sql.exec('DELETE FROM chk_teams WHERE tid = ?', b.tid);
    return reply({ ok: true });
  },
  op_check_list() {
    const teams = [...this.sql.exec('SELECT tid, at, streak, flags, banned FROM chk_teams ORDER BY at DESC LIMIT 200')].map(r => ({ ...r, flags: JSON.parse(r.flags), banned: JSON.parse(r.banned) }));
    const bans = [...this.sql.exec("SELECT substr(k, 1, 1) AS kind, tid, mid, ref, at FROM chk_bans ORDER BY at DESC LIMIT 1000")];
    return reply({ teams, bans, codes: codeList(this) });
  },
  // The owner lifts a team member's ban (or every ban of the team): their address, devices and install tags may sign in again.
  op_check_lift(b) {
    if (typeof b.tid === 'string') {
      if (typeof b.mid === 'string') this.sql.exec('DELETE FROM chk_bans WHERE tid = ? AND mid = ?', b.tid, b.mid); else this.sql.exec('DELETE FROM chk_bans WHERE tid = ? AND ref IS NULL', b.tid);
      const r = this.one('SELECT banned FROM chk_teams WHERE tid = ?', b.tid);
      if (r) { const left = typeof b.mid === 'string' ? JSON.parse(r.banned).filter(m => m !== b.mid) : []; this.sql.exec('UPDATE chk_teams SET banned = ?, streak = 0, flags = ? WHERE tid = ?', JSON.stringify(left), '[]', b.tid); if (!left.length) this.sql.exec('DELETE FROM chk_teams WHERE tid = ?', b.tid); }
      return reply({ ok: true });
    }
    return no('bad-request');
  },
};
// The Meter's alarm: the owner's weekly summary, when it is due. → when the Meter next needs its alarm for this.
// A summary that could not be sent (no notice left today, no Resend key, Resend failed) is tried again later (`retry`:
// the next UTC day when the day's notices are used up, else an hour on), its week kept; never every second.
export async function meterAlarm(m, t) {
  const s = sumOf(m, t);
  if (t >= (s.retry || s.next)) {
    const sent = await summary(m, s, t);
    if (sent === true) metaPut(m, 'sum', { next: nextAfter(s.next, t), since: t, checked: 0, flagged: 0, bans: 0 });
    else metaPut(m, 'sum', { ...s, retry: sent === 'no-notice' ? (Math.floor(t / DAY) + 1) * DAY + 10 * 60e3 : t + HOUR });
  } else if (!metaOf(m, 'sum')) metaPut(m, 'sum', s);
  const codes = await codeChecks(m, t), sum = sumOf(m, t);
  return Math.min(Math.max(sum.retry || sum.next, t + 5 * 60e3), codes);
}
// One email a week to the owner (ORG_CHECK_EMAIL, else support@crowmade.app): the week's counts and the teams on the
// list, by id. The evidence and Lift ban are in the owner's tools.
async function summary(m, s, t) {
  const day = x => new Date(x).toISOString().slice(0, 10), to = String(conf(m.env, 'ORG_CHECK_EMAIL') || '').trim() || CONTACT;
  const teams = [...m.sql.exec('SELECT tid, streak, flags, banned FROM chk_teams ORDER BY tid LIMIT 50')].map(r => {
    const f = JSON.parse(r.flags), b = JSON.parse(r.banned), kinds = [...new Set(f.map(x => x.kind))];
    return `- team ${r.tid}: ${kinds.length ? kinds.join(', ') + (r.streak ? `, week ${r.streak} of ${limit('checkWeeks')}` : '') : 'nothing found this week'}${b.length ? `; ${many(b.length, 'member', 'members')} banned` : ''}`;
  });
  const lines = [`The week from ${day(s.since)} to ${day(t)}: ${many(s.checked, 'team', 'teams')} checked, ${s.flagged} with something found, ${many(s.bans, 'new ban', 'new bans')}.`,
    teams.length ? 'On the list now:\n' + teams.join('\n') : 'Nothing is on the list.',
    'The evidence and Lift ban are in your owner\'s page (tools/licence-generator.html, section 5, Licence checks).'];
  if (!m.takeNotice(t, true)) return 'no-notice';
  const sent = await send(m.env, { to, ...para(`Vdex weekly licence check: ${many(s.checked, 'team', 'teams')} checked, ${s.flagged} flagged`, lines), key: 'vdex-org-check-' + day(t) }).catch(() => false);
  if (sent) m.takeNotice(t); // the notice is counted once the email is sent
  return !!sent;
}

/* ------------------------------------------------ desktop codes ------------------------------------------------ */
// A desktop licence code is checked the same way, once a week at its own random moment, by the Meter: what is noted
// is what worker.mjs takeSeat() does to the code's list of computers anyway, counted for the week: a computer that
// came onto the list past the code's first week (`add`; the first computers of a new code are not noted at all), one
// that came on in place of another (`swap`), and a copy of an installation found (`stale`, licence.json copied to
// another computer), with the short tags of the computers that came on (at most 32, kept while weeks are found in a row). Only while organisations are on.
// A code found four weekly checks in a row: the computers that came on in those weeks are taken off its list, their
// install tags banned, and the code takes no new computer (`n:`); when copies were found, the code itself (`c:`): every
// computer is taken off and none may come on, as no computer can be told from its copy. Until the owner lifts it.
// The buyer's address (from the code) is kept sealed, only to send the warning and the ban, and goes with the row.
// Computers that come into free seats the buyer paid for are not sharing: an `add` counts only when it takes the seat
// of a computer let go that week (`free`, worker.mjs release), and the threshold grows with the code's seats.
const CODE_EVENTS = new Set(['add', 'swap', 'stale', 'free']);
// The check of desktop codes reaches every desktop buyer, who agreed only to the main terms and privacy policy, so it
// has a switch of its own (ORG_CODE_CHECK=on), turned on once privacy.html and terms.html describe it (§10.13).
const on = env => modeOf(env) !== 'off' && !!env.METER && String(conf(env, 'ORG_CODE_CHECK') || '').trim() === 'on';
export async function codeSeat(env, ref, ev, tag, mail, seats) {
  if (!on(env)) return;
  try { await meter(env, 'code-note', { ref, ev, tag: cleanTag(tag), ...(Number.isSafeInteger(seats) ? { seats } : {}), ...(mail ? { mail: await sealText(env, String(mail).trim().toLowerCase()) } : {}) }); } catch { /* the check is never in the way of a licence */ }
}
// Whether a computer may come onto this code: refused while the code or the computer's install tag is banned. Fails
// open: a Meter that does not answer never stops a licence.
export async function codeBanned(env, ref, tag) {
  if (!on(env)) return false;
  try { const r = await meter(env, 'ban-peek', { keys: ['c:' + ref, 'n:' + ref, ...(cleanTag(tag) ? ['i:' + tag] : [])] }); return r.status === 200 && r.body.banned === true; } catch { return false; }
}
// Whether a code's list has a computer that came on more than a week ago: before, its first computers are coming on.
export const pastFirstWeek = list => list.some(c => c && typeof c.added === 'string' && Date.parse(c.added) < now() - WEEK);
const seatTag = async id => b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vdex-seat|' + id)))).slice(0, 12); // = worker.mjs tagOf
const CODE_OPS = {
  op_code_note(b, t) {
    if (typeof b.ref !== 'string' || !REF.test(b.ref) || !CODE_EVENTS.has(b.ev)) return no('bad-request');
    const r = this.one('SELECT * FROM chk_codes WHERE ref = ?', b.ref) || { next: firstAt(t), adds: 0, swaps: 0, stale: 0, tags: '[]', streak: 0, flags: '[]', banned: 0, mail: null, frees: 0, seats: 0 };
    const reuse = b.ev === 'add' && (r.frees || 0) > 0; // an add into a seat the buyer had free is not noted at all
    if (b.ev === 'add' && !reuse) return reply({ ok: true });
    const tags = JSON.parse(r.tags), tag = cleanTag(b.tag);
    if (tag && (b.ev === 'add' || b.ev === 'swap') && !tags.includes(tag)) tags.push(tag);
    const mail = typeof b.mail === 'string' && b.mail.length < 400 ? b.mail : r.mail, seats = Number.isSafeInteger(b.seats) && b.seats > 0 ? Math.min(b.seats, 255) : r.seats || 0;
    this.sql.exec('INSERT OR REPLACE INTO chk_codes (ref, next, adds, swaps, stale, tags, streak, flags, banned, mail, frees, seats, owe) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', b.ref, r.next, r.adds + (b.ev === 'add'), r.swaps + (b.ev === 'swap'), r.stale + (b.ev === 'stale'), JSON.stringify(tags.slice(-32)), r.streak, r.flags, r.banned, mail, Math.max(0, (r.frees || 0) + (b.ev === 'free') - reuse), seats, r.owe || null);
    return reply({ ok: true });
  },
  // The owner lifts a code's ban: the code, and the computers taken off it, may come on again.
  op_code_lift(b) {
    if (typeof b.ref !== 'string') return no('bad-request');
    this.sql.exec('DELETE FROM chk_bans WHERE ref = ?', b.ref); this.sql.exec('DELETE FROM chk_codes WHERE ref = ?', b.ref);
    return reply({ ok: true });
  },
};
const codeList = m => [...m.sql.exec('SELECT ref, next, streak, flags, banned FROM chk_codes WHERE streak > 0 OR banned = 1 ORDER BY ref LIMIT 200')].map(r => ({ ...r, flags: JSON.parse(r.flags), banned: !!r.banned }));
// The codes due for their weekly check. → when the next is due
async function codeChecks(m, t) {
  for (const r of [...m.sql.exec('SELECT ref, mail, owe FROM chk_codes WHERE owe IS NOT NULL LIMIT 50')]) if (await codeMail(m, t, r.mail, JSON.parse(r.owe))) m.sql.exec('UPDATE chk_codes SET owe = NULL WHERE ref = ?', r.ref);
  for (const r of [...m.sql.exec('SELECT * FROM chk_codes WHERE next <= ? LIMIT 50', t)]) {
    const flags = [], moved = r.adds + r.swaps;
    if (moved >= Math.max(limit('checkCodeNew'), Math.ceil((r.seats || 0) * limit('checkCodeShare')))) flags.push({ kind: 'code', n: moved });
    if (r.stale >= limit('checkCodeCopies')) flags.push({ kind: 'copies', n: r.stale });
    // No ban while a warning is still owed to the buyer: the count waits at its last week until it is sent.
    const streak = flags.length ? Math.min(r.streak + 1, r.owe ? limit('checkWeeks') - 1 : Infinity) : 0, banning = streak >= limit('checkWeeks') && !r.banned;
    let banned = r.banned;
    if (banning) {
      const tags = JSON.parse(r.tags), whole = flags.some(f => f.kind === 'copies');
      for (const k of whole ? ['c:' + r.ref] : ['n:' + r.ref, ...tags.map(x => 'i:' + x)]) m.sql.exec('INSERT OR REPLACE INTO chk_bans VALUES (?, NULL, NULL, ?, ?)', k, r.ref, t);
      if (m.env.LICENCES) { // the computers that came on (or all) are taken off the code's list
        const rec = await m.env.LICENCES.get('c:' + r.ref, 'json').catch(() => null);
        if (rec && Array.isArray(rec.computers)) {
          const keep = []; for (const c of rec.computers) if (!whole && !tags.includes(c && c.id ? await seatTag(c.id) : c && c.tag)) keep.push(c);
          await m.env.LICENCES.put('c:' + r.ref, JSON.stringify({ ...rec, computers: keep }));
        }
      }
      banned = 1;
      const s = sumOf(m, t); s.bans++; metaPut(m, 'sum', s);
    }
    const mail = flags.length && r.mail ? { kind: banning ? 'code-ban' : 'code-warning', d: { flags, week: streak, whole: flags.some(f => f.kind === 'copies') }, key: 'vdex-code-check-' + r.ref + '-' + r.next } : null;
    const owe = mail && !(await codeMail(m, t, r.mail, mail)) ? JSON.stringify(mail) : r.owe && flags.length ? r.owe : null;
    if (owe !== r.owe) m.sql.exec('UPDATE chk_codes SET owe = ? WHERE ref = ?', owe, r.ref);
    if (!flags.length && !banned) m.sql.exec('DELETE FROM chk_codes WHERE ref = ?', r.ref);
    // The tags of the computers that came on are kept through the weeks found in a row (a ban takes them all off).
    else m.sql.exec('UPDATE chk_codes SET next = ?, adds = 0, swaps = 0, stale = 0, frees = 0, tags = ?, streak = ?, flags = ?, banned = ? WHERE ref = ?', nextAfter(r.next, t), flags.length && !banning ? r.tags : '[]', banning ? 0 : streak, JSON.stringify(flags), banned, r.ref);
  }
  const n = m.one('SELECT MIN(next) AS n FROM chk_codes'), owed = m.one('SELECT ref FROM chk_codes WHERE owe IS NOT NULL LIMIT 1');
  return Math.min(n && n.n ? n.n : Infinity, owed ? t + HOUR : Infinity); // an owed email is tried again an hour on
}
// A code's email to its buyer: one of the day's notices, counted once it is sent. → whether it was sent
async function codeMail(m, t, sealed, { kind, d, key }) {
  if (!m.takeNotice(t, true)) return false;
  const to = await openText(m.env, sealed).catch(() => null); if (!to) return true; // no address to send to: nothing is owed
  const sent = await send(m.env, { to, ...checkMail(kind, d), key }).catch(() => false);
  if (sent) m.takeNotice(t);
  return !!sent;
}
Object.assign(METER_OPS, CODE_OPS);

/* ----------------------------------------------- the owner's tools ----------------------------------------------- */
// admin.mjs `checks` and `lift`, once the owner's signed note has been checked there. → { status, body }
const TID = /^t_[A-Za-z0-9_-]{22}$/, MID = /^m_[A-Za-z0-9_-]{16}$/, REF = /^[A-Za-z0-9_:.-]{1,40}$/;
export async function ownerChecks(env, v) {
  const bad = { status: 400, body: { error: 'bad-request' } };
  if (v.op === 'checks') {
    const r = await meter(env, 'check-list', {}); if (r.status !== 200) return { status: 500, body: { error: 'server' } };
    const teams = [];
    for (const row of r.body.teams.slice(0, 50)) { const a = await inTeam(env, row.tid, 'check', { x: { tid: row.tid }, b: { op: 'admin' } }).catch(() => null); teams.push({ ...row, admin: a && a.status === 200 ? a.body.admin || null : null }); }
    return { status: 200, body: { ok: true, teams, bans: r.body.bans, codes: r.body.codes || [] } };
  }
  if (typeof v.tid === 'string') {
    if (!TID.test(v.tid) || (v.mid !== undefined && (typeof v.mid !== 'string' || !MID.test(v.mid)))) return bad;
    const r = await meter(env, 'check-lift', { tid: v.tid, ...(v.mid ? { mid: v.mid } : {}) }); if (r.status !== 200) return { status: 500, body: { error: 'server' } };
    const t = await inTeam(env, v.tid, 'check', { x: { tid: v.tid }, b: { op: 'lift', ...(v.mid ? { mid: v.mid } : {}) } }).catch(() => null);
    return { status: 200, body: { ok: true, team: t && t.status === 200 ? t.body : null } };
  }
  if (typeof v.ref === 'string' && REF.test(v.ref)) { const r = await meter(env, 'code-lift', { ref: v.ref }); return r.status === 200 ? { status: 200, body: { ok: true } } : { status: 500, body: { error: 'server' } }; }
  return bad;
}
