// Vdex for Organisations, the server: the company email domains a team has proven it controls (B6, B1;
// docs/organisations-design.md §12.11). Company sign-in is only for addresses at them. Team kv `domains`:
//   { [domain]: { tok, at, by, sig,           the token of its DNS record, and the admin's device that added it, with its
//                                             signature (SIGN.policy over { t, domains: { do: 'add', domain }, at })
//                 how, proven, until,         'dns' or 'mail' and since when; a mailed proof's end (a year on)
//                 checked, next, ad,          when it was last looked at and is next; whether the answer was DNSSEC-signed
//                 fails, failing, untold,     how often in a row its DNS record was not there, since when, and its email not sent yet
//                 lapsed: { at, why },        no longer proven: why 'dns', 'mail', 'moved' or 'owner'
//                 taking: { id, from },       another team proved it by DNS: this one's mailed proof stands until `from`
//                 pending: { id, from },      this team proved it by DNS while another holds it by a mailed code
//                 code: { h, salt, exp, tries, box }, warned } }
//
// Proofs: a TXT record, looked up over HTTPS at Cloudflare's resolver, or a 6-digit code mailed to one of
// DOMAIN.mailBoxes at the domain. One team has a domain: its lock is a Mailbox object of its own (domainlock.mjs), taken
// only once a proof is good, so adding a domain holds nothing. A domain stands for itself alone, never for the names
// under it. Adding and first proofs need Enterprise; removing one, and keeping one that is proven proven, do not (company
// sign-in outlives Enterprise's 30 days, B6 A4).
//
// What waits on the outside (the resolver, Resend, other objects) is done outside the team's queue, and each result is
// written only if the domain is still there with the same token (domSet()).
// These are methods of the Team object (team.mjs adds them to its prototype).
import { DOMAIN, FRAMES, LIMITS, TIMES } from '../../js/org/proto.js';
import { cleanDomain, recordName, recordText } from '../../js/org/domain-name.js';
import { b64u, sha256, utf8, verify as verifySig } from '../../js/org/keys.js';
import { now, DAY, limit, refuse, randomId, same, meter, team as inTeam, publicMail } from './secrets.mjs';
import { domBox } from './domainlock.mjs';
import { send, domainMail } from './mail.mjs';
import { hooks } from './index.mjs';

const HOUR = 3600e3, MIN = 60e3, YEAR = 365 * DAY;
const SIG = /^[A-Za-z0-9_-]{86}$/;
const isInt = v => Number.isSafeInteger(v), isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* ------------------------------------------------ which domains ------------------------------------------------ */
// Names under which anyone registers one of their own: nobody's company domain. A small list, for a kind answer: a
// proof of one of these cannot be made anyway by someone who does not run it.
const SUFFIXES = new Set(('co.uk org.uk me.uk ltd.uk plc.uk net.uk sch.uk ac.uk gov.uk nhs.uk com.au net.au org.au edu.au gov.au asn.au id.au co.nz net.nz org.nz govt.nz ac.nz co.za org.za net.za '
  + 'co.jp or.jp ne.jp ac.jp go.jp co.kr or.kr go.kr com.cn net.cn org.cn gov.cn com.hk com.tw com.sg com.my com.ph com.vn co.th co.id co.in net.in org.in gov.in com.pk com.bd com.np com.lk '
  + 'com.br net.br org.br gov.br com.mx org.mx gob.mx com.ar com.co com.pe com.ve com.ec com.uy com.py com.bo com.gt com.tr org.tr gov.tr com.ua com.pl net.pl org.pl com.gr com.pt com.es org.es com.cy com.mt com.ro '
  + 'co.il org.il ac.il com.sa com.eg com.ng com.gh co.ke co.tz co.ug co.zw com.qa com.kw com.lb co.at or.at com.ru co.hu co.rs '
  + 'uk.com us.com eu.com de.com gb.net uk.net github.io gitlab.io pages.dev workers.dev web.app firebaseapp.com herokuapp.com netlify.app vercel.app blogspot.com wordpress.com cloudfront.net azurewebsites.net onmicrosoft.com myshopify.com').split(' '));
const OURS = 'crowmade.app';
// Why a domain cannot be a team's: '' when it can. `name`: not a domain as this server writes one.
export function cannot(domain) {
  if (typeof domain !== 'string' || !domain || cleanDomain(domain) !== domain) return 'name';
  if (domain === OURS || domain.endsWith('.' + OURS)) return 'ours';
  if (publicMail(domain)) return 'public';
  return SUFFIXES.has(domain) ? 'suffix' : '';
}

/* ---------------------------------------------------- the DNS ---------------------------------------------------- */
// A TXT record's text as the resolver's JSON writes it: one or more quoted strings, which are one text (RFC 1035 splits a
// long one), with \" \\ and \DDD inside them. Text without quotes is taken as it is.
export function txtOf(data) {
  const s = String(data).trim(); if (!s.startsWith('"')) return s;
  let out = '', on = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { on = !on; continue; }
    if (!on) { if (c === ' ' || c === '\t') continue; return s; }
    if (c !== '\\') { out += c; continue; }
    const d = /^\d{3}/.exec(s.slice(i + 1)); if (d) { out += String.fromCharCode(Number(d[0]) & 255); i += 3; } else { out += s[i + 1] || ''; i++; }
  }
  return on ? s : out;
}
// → 'ok' | 'other' (there are records, none of them this one) | 'none' | 'unreached' (the resolver gave no answer: no
// word on the domain either way), and whether the answer was DNSSEC-signed.
export async function lookup(domain, tok) {
  let v = null;
  try {
    const res = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(recordName(domain)) + '&type=TXT', { headers: { Accept: 'application/dns-json' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (res.status !== 200) return { found: 'unreached' };
    const text = await res.text(); v = text.length <= 256 * 1024 ? JSON.parse(text) : null;
  } catch { return { found: 'unreached' }; }
  if (!isObj(v) || !isInt(v.Status)) return { found: 'unreached' };
  const list = v.Status === 0 && Array.isArray(v.Answer) ? v.Answer.filter(a => isObj(a) && a.type === 16) : [], want = recordText(tok);
  return { found: list.some(a => txtOf(a.data) === want) ? 'ok' : list.length ? 'other' : 'none', ad: v.AD === true };
}

/* --------------------------------------------------- the notices --------------------------------------------------- */
export const DOMAIN_MAILS = ['domain-renew', 'domain-failing', 'domain-lapsed', 'domain-taking', 'domain-yours'];
const day = t => new Date(t).toISOString().slice(0, 10);
const LAPSED = {
  dns: d => `The DNS record that proves ${d} belongs to your company has been missing for ${DOMAIN.lapseDays} days, so Vdex no longer counts it as yours.`,
  mail: d => `The emailed code that proved ${d} belongs to your company was good for a year, and that year has ended.`,
  moved: d => `Another team proved ${d} by a DNS record, which is a stronger proof than an emailed code, so it is theirs now.`,
  owner: d => `Crow Made has released ${d} from your team.`,
};
// The words of each notice to the admin. The domain is the only thing in them that is not this file's own words, and it
// is one the server itself took as a plain domain name (cannot()).
export function domainNoticeMail(kind, { domain: d, at, why } = {}) {
  if (cannot(d)) return null;
  const where = 'Open Vdex and go to Team, Company sign-in, Your email domains.', stops = `Company sign-in for addresses at ${d} is off until you prove it again.`;
  const [subject, words] = kind === 'domain-renew' ? [`Prove ${d} again by ${day(at)}`, `Your team proved ${d} by an emailed code, which is good for a year. It ends on ${day(at)}. Prove it again before then, by a new code or by a DNS record, or company sign-in for addresses at ${d} stops.`]
    : kind === 'domain-failing' ? [`The DNS record for ${d} is missing`, `Vdex can no longer find the DNS record that proves ${d} belongs to your company. Put it back by ${day(at)}, or company sign-in for addresses at ${d} stops.`]
      : kind === 'domain-taking' ? [`Another team has proven ${d}`, `Your team proved ${d} by an emailed code. Another team has now proved it by a DNS record, which is a stronger proof. It becomes theirs on ${day(at)}, unless you add the DNS record Vdex shows you, and press Check, before then.`]
        : kind === 'domain-yours' ? [`${d} is now your team's`, `Your DNS record for ${d} has been checked again and the notice to the team that had it is over. ${d} is your team's now.`]
          : kind === 'domain-lapsed' ? [`${d} is no longer proven`, `${(LAPSED[why] || LAPSED.dns)(d)} ${stops}`] : [];
  if (!subject) return null;
  return { subject, text: `${words}\n\n${where}\n`, html: `<p>${words.replace(/'/g, '&#39;')}</p><p>${where}</p>` };
}

/* --------------------------------------------------- the team's part --------------------------------------------------- */
const codeHash = async (salt, domain, code) => b64u.enc(await sha256(utf8(salt + '|' + domain + '|' + code)));
// Only a DNS proof, or one that waits for its day, is looked at again by itself (`next`); a mailed one has its end alone.
const looks = r => !!r.pending || (!!r.proven && r.how === 'dns');
const stands = (r, t) => !!r && !!r.proven && (r.how === 'dns' || (r.how === 'mail' && t < r.until));

export const domainOps = {
  domains() { const d = this.exists() ? this.kv('domains') : null; return isObj(d) ? d : {}; },
  dom(domain) { const d = this.domains(); return own(d, domain) ? d[domain] : null; },
  // What was found out goes in only if the domain is still the team's to prove, with the token it was found with.
  // `patch`: fields to set; undefined takes one away. → the record as it is now, or null.
  domSet(domain, tok, patch) {
    const all = this.domains(), st = this.log(); if (!own(all, domain) || all[domain].tok !== tok || !st || st.ended || this.kv('going')) return null;
    const r = { ...all[domain], ...patch }; for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === null) delete r[k];
    this.put('domains', { ...all, [domain]: r }); return r;
  },
  // For company sign-in: the domains that stand now.
  provenDomains() { const t = now(), all = this.domains(); return Object.keys(all).filter(d => stands(all[d], t)).map(d => ({ domain: d, how: all[d].how })); },

  // What an admin's device sees: everything but the code's hash.
  domPub() {
    const t = now(), all = this.domains(), out = {};
    for (const d of Object.keys(all)) {
      const { code, sig, warned, next, untold, ...r } = all[d]; // eslint-disable-line no-unused-vars
      out[d] = { ...r, sig, stands: stands(r, t), record: { name: recordName(d), text: recordText(r.tok) }, ...(r.failing ? { lapse: r.failing + DOMAIN.lapseDays * DAY } : {}), ...(code && t <= code.exp ? { code: { box: code.box, exp: code.exp } } : {}) };
    }
    return { domains: out, max: DOMAIN.perTeam, ent: !!hooks.isEnterprise(this.face()) };
  },
  domTell(domain, what) { this.broadcast({ t: FRAMES.domainNotice, domain, what }, a => a.admin); },
  // Something happened by itself: the open Vdex of every admin, an email to the primary admin, and the activity log.
  async domNotice(kind, domain, data = {}) {
    this.domTell(domain, kind.slice(7));
    if (kind !== 'domain-renew' && this.actNote) this.actNote({ k: 'dom', d: domain, w: kind.slice(7), ...(data.why ? { y: data.why } : {}) });
    return this.mailAdmin(kind, { domain, ...data });
  },
  async domRelease(domain) {
    const r = await domBox(this.env, domain, 'domainRelease', { tid: this.tid }); if (r.status !== 200) return false;
    // This team was waiting for it: the team that holds it is told it can keep it (if that is lost, it finds out by itself).
    if (r.body.holder) await inTeam(this.env, r.body.holder, 'domainTold', { x: { tid: r.body.holder }, b: { what: 'stays', domain, id: r.body.id } }).catch(() => null);
    // Another team was waiting for this one's: it is told the domain is free (if that is lost, it has it on its day).
    if (r.body.next) await inTeam(this.env, r.body.next.tid, 'domainTold', { x: { tid: r.body.next.tid }, b: { what: 'free', domain, id: r.body.next.id } }).catch(() => null);
    return true;
  },
  async domLapse(domain, tok, why) {
    if (!this.domSet(domain, tok, { proven: null, until: null, failing: null, untold: null, fails: null, taking: null, next: null, warned: null, lapsed: { at: now(), why } })) return;
    await this.domNotice('domain-lapsed', domain, { why });
  },

  // GET  /t/:t/domains, an admin's device → { domains: { [domain]: … }, max, ent }.
  // POST { do: 'add' | 'remove', domain, at, sig, act? }: signed by the admin's device over { t, domains: { do, domain }, at }
  //      { do: 'check', domain }: looks the DNS record up now
  //      { do: 'mail', domain, box }: mails a code to box@domain       { do: 'code', domain, code }: the code
  // Each answers as GET does. Refusals: `domain-proof` with `why`: name, public, suffix, ours (no team's domain), max, dns
  // (with `found`: other or none), unreached, proven (by DNS already: no code needed); `domain-held` with `how`.
  async op_domains(b, x) {
    const me = this.count(this.admin(x)); if (b.do === undefined) return this.domPub();
    this.notEnding();
    const act = { add: ['at', 'sig', 'act'], remove: ['at', 'sig', 'act'], check: [], mail: ['box'], code: ['code'] };
    if (typeof b.do !== 'string' || !own(act, b.do) || typeof b.domain !== 'string' || b.domain.length > 253 || Object.keys(b).some(k => k !== 'do' && k !== 'domain' && !act[b.do].includes(k))) refuse('bad-request');
    const d = b.domain, ent = !!hooks.isEnterprise(this.face());
    if (b.do === 'add' || b.do === 'remove') await this.domSigned(b, me);
    if (b.do === 'add') {
      if (!ent) refuse('enterprise');
      const why = cannot(d); if (why) refuse('domain-proof', { why });
      const all = this.domains();
      if (!own(all, d)) {
        if (Object.keys(all).length >= DOMAIN.perTeam) refuse('domain-proof', { why: 'max' });
        this.put('domains', { ...all, [d]: { tok: randomId(32), at: b.at, by: me.did, sig: b.sig } });
        if (this.actTake) this.actTake(b.act, null, me.did);
      }
      return this.domPub();
    }
    const r = this.dom(d); if (!r) { if (b.do === 'remove') return this.domPub(); refuse('not-found'); }
    if (b.do === 'remove') {
      if (!(await this.domRelease(d))) refuse('server');
      const all = this.domains(); if (own(all, d)) { delete all[d]; this.put('domains', all); if (this.actTake) this.actTake(b.act, null, me.did); }
      this.domTell(d, 'removed');
      return this.domPub();
    }
    if (!ent && !r.proven) refuse('enterprise');
    try { if (b.do === 'check') await this.domCheck(d, r); else if (b.do === 'mail') await this.domMail(d, r, b); else await this.domCode(d, r, b); } finally { await this.domWake(); }
    return this.domPub();
  },
  // The device's word for adding or removing: its own, for this team, now, and never the one before it again.
  async domSigned(b, me) {
    if (!isInt(b.at) || typeof b.sig !== 'string' || !SIG.test(b.sig)) refuse('bad-request');
    if (!(await verifySig(me.sign, 'policy', { t: this.tid, domains: { do: b.do, domain: b.domain }, at: b.at }, b.sig))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
    const r = this.dom(b.domain); if (r && !(b.at > r.at)) refuse('replay');
  },

  /* ---------------------------------------------- the two proofs ---------------------------------------------- */
  async domCheck(d, r) {
    const t = now(), every = limit('domainCheckMs', 5000), was = (this.domAsked = this.domAsked || new Map()).get(d) || 0;
    if (t - was < every && t >= was) refuse('busy', { retry: every - (t - was) });
    this.domAsked.set(d, t);
    const q = await this.domLook(d, r, now());
    if (q.held) refuse('domain-held', { how: q.held });
    if (q.found === 'unreached') refuse('domain-proof', { why: 'unreached' });
    if (q.found !== 'ok') refuse('domain-proof', { why: 'dns', found: q.found });
  },
  // Looks the record up and writes down what follows. → { found, held? }
  async domLook(d, r, t) {
    const q = await lookup(d, r.tok), dns = r.how === 'dns' && !!r.proven;
    if (q.found === 'unreached') { if (looks(r)) this.domSet(d, r.tok, { next: t + HOUR }); return q; }
    if (q.found === 'ok') return { ...q, ...(await this.domClaim(d, r.tok, 'dns', { checked: t, ad: q.ad })) };
    if (!dns) { this.domSet(d, r.tok, { checked: t, ...(r.pending ? { next: t + DAY } : {}) }); return q; }
    const failing = r.failing || t, end = failing + DOMAIN.lapseDays * DAY;
    if (t >= end) { if (await this.domRelease(d)) await this.domLapse(d, r.tok, 'dns'); else this.domSet(d, r.tok, { next: t + HOUR }); return q; }
    if (this.domSet(d, r.tok, { checked: t, failing, fails: (r.fails || 0) + 1, next: Math.min(t + DAY, end) }) && (!r.failing || r.untold)) {
      // (With no address to write to, a new primary admin's not being known yet, it is to be told still, at the next look.)
      const told = r.failing ? await this.mailAdmin('domain-failing', { domain: d, at: end }) : await this.domNotice('domain-failing', d, { at: end });
      if (told === !!r.untold) this.domSet(d, r.tok, { untold: told ? null : true });
    }
    return q;
  },
  // A code to one of the fixed mailboxes at the domain, which only whoever runs its mail has.
  async domMail(d, r, b) {
    if (!DOMAIN.mailBoxes.includes(b.box)) refuse('bad-request');
    if (r.how === 'dns' && r.proven && !r.failing) refuse('domain-proof', { why: 'proven' });
    const lock = await domBox(this.env, d, 'domainGet'); if (lock.status !== 200) refuse('server');
    if (lock.body.tid && lock.body.tid !== this.tid) refuse('domain-held', { how: lock.body.how });
    if (!lock.body.tid && lock.body.next && lock.body.next.tid !== this.tid) refuse('domain-held', { how: 'dns' }); // (a code would not prove it: domainlock.mjs)
    const day0 = this.daily(); if ((day0.dom || 0) >= limit('domainMailsTeamDay', DOMAIN.mailsTeamDay)) refuse('mail-cap', { why: 'team' });
    day0.dom = (day0.dom || 0) + 1; this.put('daily', day0);
    const place = await domBox(this.env, d, 'domainMail'); if (place.status !== 200) refuse('server'); if (!place.body.ok) refuse('mail-cap', { why: 'domain' });
    const share = await meter(this.env, 'mail-take', { cls: 'notice', kind: 'domain-code' }); if (share.status !== 200 || !share.body.ok) refuse('mail-cap', { why: 'day' });
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)), salt = randomId(12), h = await codeHash(salt, d, code);
    if (!this.domSet(d, r.tok, { code: { h, salt, exp: now() + LIMITS.codeMinutes * MIN, tries: 0, box: b.box } })) refuse('not-found');
    if (!(await send(this.env, { to: b.box + '@' + d, ...domainMail(code, d), key: 'vdex-org-dom-' + salt }))) refuse('server');
  },
  async domCode(d, r, b) {
    const c = r.code; if (!c || now() > c.exp || typeof b.code !== 'string' || !/^\d{6}$/.test(b.code)) refuse('code');
    if (c.tries >= LIMITS.codeTries) refuse('tries');
    this.domSet(d, r.tok, { code: { ...c, tries: c.tries + 1 } }); // counted before it is looked at, so two at once are two tries
    if (!same(await codeHash(c.salt, d, b.code), c.h)) refuse('code');
    const t = now(), got = await this.domClaim(d, r.tok, 'mail', { checked: t });
    if (got.held) refuse('domain-held', { how: got.held });
  },
  // A proof is good: the lock is asked for, and what it says is written down. → {} | { held } | { pending: true }
  async domClaim(d, tok, how, seen) {
    const busy = this.domClaiming = this.domClaiming || new Set(); busy.add(d);
    try {
      const t = now(), first = this.dom(d), got = await domBox(this.env, d, 'domainClaim', { tid: this.tid, how }); if (got.status !== 200) refuse('server');
      if (got.body.ok) return await this.domTaken(d, tok, how, seen, t);
      if (got.body.held) {
        // Another team has it. A proof this team thought stood is over.
        if (first && first.proven) await this.domLapse(d, tok, 'moved');
        if (first && first.pending) this.domSet(d, tok, { pending: null, next: null });
        return { held: got.body.held };
      }
      if (first && first.proven) await this.domLapse(d, tok, 'moved'); // (the lock is another team's, whatever this record said)
      const n = got.body.next, tell = what => inTeam(this.env, n.holder, 'domainTold', { x: { tid: n.holder }, b: { what, domain: d, id: n.id } }).catch(() => ({ status: 500, body: {} }));
      let from = n.from, orphan = false;
      if (!from) { const a = await tell('taking'); if (a.status === 200 && isInt(a.body.from)) { from = a.body.from; await domBox(this.env, d, 'domainNext', { tid: this.tid, id: n.id, from }); } else orphan = a.status === 200 && a.body.none === true; }
      const waits = first && first.pending && first.pending.id === n.id && first.pending.from ? Math.max(first.pending.from, from || 0) : from;
      if (orphan || (waits && t >= waits)) {
        const a = orphan ? null : await tell('moved');
        if (orphan || (a.status === 200 && (a.body.ok || a.body.none))) {
          const m = await domBox(this.env, d, 'domainMove', { tid: this.tid, id: n.id, orphan: orphan || (a.body.none === true) });
          if (m.status === 200 && m.body.ok) { const out = await this.domTaken(d, tok, how, seen, t); if (waits) await this.domNotice('domain-yours', d); return out; }
          if (m.status === 200 && m.body.held) { this.domSet(d, tok, { pending: null, next: null }); return { held: m.body.held }; }
        }
      }
      if (!this.domSet(d, tok, { ...seen, lapsed: null, pending: { id: n.id, from: waits || null }, next: waits && waits > t ? waits : t + HOUR })) await this.domRelease(d);
      return { pending: true };
    } finally { busy.delete(d); }
  },
  // The lock is this team's: written down, unless the domain was removed (or the team ended) meanwhile, when it is let go.
  async domTaken(d, tok, how, seen, t) {
    const was = this.dom(d), again = !!was && !!was.proven;
    const r = this.domSet(d, tok, { ...seen, how, proven: again ? was.proven : t, until: how === 'mail' ? t + DOMAIN.mailYears * YEAR : null, next: how === 'dns' ? t + DOMAIN.recheckDays * DAY : null,
      fails: null, failing: null, untold: null, lapsed: null, pending: null, code: null, warned: null, ...(how === 'dns' ? { taking: null } : { ad: null }) });
    if (!r) { await this.domRelease(d); return {}; }
    if (!again || was.how !== how) { this.domTell(d, 'proven'); if (this.actNote) this.actNote({ k: 'dom', d, w: 'proven', y: how }); }
    return {};
  },

  // From another team's object, or the owner's tool, through the Worker's own binding (no route names it):
  //   taking  another team proved this domain by DNS: this one's mailed proof stands until `from`, its admin told now
  //   moved   …and that time is over: it is not this team's any more (answered before the lock moves, so it is never two teams')
  //   stays   …and that team has let it be      owner  the owner released it
  //   free    this team waits for the domain, and the one that held it has let go: its record is looked up again now
  // { none } when this team does not hold it.
  async op_domainTold(b) {
    const d = String(b.domain || ''), t = now(); if (this.domClaiming && this.domClaiming.has(d) && b.what !== 'stays') refuse('busy');
    const st = this.log(), r = st && !st.ended && !this.kv('going') ? this.dom(d) : null;
    if (b.what === 'free') { if (r && r.pending && r.pending.id === b.id) { this.domSet(d, r.tok, { next: t }); await this.domWake(); } return { ok: true }; }
    if (!r || !r.proven) return { none: true };
    if (b.what === 'owner') { await this.domLapse(d, r.tok, 'owner'); return { ok: true }; }
    if (b.what === 'stays') { if (r.taking && r.taking.id === b.id) { this.domSet(d, r.tok, { taking: null }); this.domTell(d, 'stays'); } return { ok: true }; }
    if (r.how !== 'mail' || typeof b.id !== 'string') return { ok: false };
    if (b.what === 'taking') {
      if (r.taking && r.taking.id === b.id) return { from: r.taking.from };
      const from = t + DOMAIN.displaceDays * DAY; this.domSet(d, r.tok, { taking: { id: b.id, from } });
      await this.domNotice('domain-taking', d, { at: from }); await this.domWake(); return { from };
    }
    if (b.what !== 'moved' || !r.taking || r.taking.id !== b.id || t < r.taking.from) return { ok: false };
    await this.domLapse(d, r.tok, 'moved'); return { ok: true };
  },

  /* ------------------------------------------------ by itself ------------------------------------------------ */
  // The soonest time something is to be done about a domain, and the alarm set for it.
  async domWake() { const t = now(); if (Object.keys(this.domains()).length) await this.wake(Date.now() + Math.max(1e3, this.domDue(t) - t)); },
  domDue(t) {
    let at = Infinity; const due = x => { if (x && x < at) at = x; }, all = this.domains();
    for (const d of Object.keys(all)) {
      const r = all[d]; if (r.next && looks(r)) due(r.next);
      if (r.proven && r.how === 'mail') { due(r.until); const w = DOMAIN.warnDays.filter(n => !(r.warned <= n)).map(n => r.until - n * DAY); for (const x of w) due(x > t ? x : this.kv('admin') ? t : t + DAY); } // (no address to write to yet: tried again in a day)
      if (r.taking) due(r.taking.from + DOMAIN.lapseDays * DAY);
    }
    return at === Infinity ? t + 30 * DAY : at;
  },
  // The alarm's part. `stopped`: how long the server had been closed, which is added to every date a person was to act by.
  async domainTick(t, stopped = 0) {
    const all = this.domains(); if (!Object.keys(all).length) return null;
    if (stopped) { for (const r of Object.values(all)) { if (r.until) r.until += stopped; if (r.failing) r.failing += stopped; for (const k of ['taking', 'pending']) if (r[k] && r[k].from) r[k].from += stopped; if (r.pending && r.next) r.next += stopped; } this.put('domains', all); }
    for (const d of Object.keys(all)) {
      const r = this.dom(d); if (!r) continue;
      try {
        if (r.proven && r.how === 'mail') {
          if (t >= r.until) { if (await this.domRelease(d)) await this.domLapse(d, r.tok, 'mail'); continue; }
          const n = Math.min(...DOMAIN.warnDays.filter(w => t >= r.until - w * DAY)); // (Infinity: none yet) one that was missed is not made up for
          if (n !== Infinity && !(r.warned <= n) && this.kv('admin') && this.domSet(d, r.tok, { warned: n })) await this.domNotice('domain-renew', d, { at: r.until });
          // Its time came and nobody took it: the other team left without a word.
          if (r.taking && t >= r.taking.from + DOMAIN.lapseDays * DAY) { const g = await domBox(this.env, d, 'domainGet'); if (g.status === 200 && !(g.body.next && g.body.next.id === r.taking.id)) this.domSet(d, r.tok, { taking: null }); }
          continue;
        }
        if (r.pending && !r.proven && (!hooks.isEnterprise(this.face()) || t >= (r.pending.from || r.next) + DOMAIN.lapseDays * DAY)) { if (await this.domRelease(d)) this.domSet(d, r.tok, { pending: null, next: null }); continue; } // no longer on Enterprise, or its record has gone: the place is given up
        if (r.next && t >= r.next && (r.proven || r.pending)) await this.domLook(d, r, t);
      } catch { if (looks(r)) this.domSet(d, r.tok, { next: t + HOUR }); }
    }
    return Math.max(t + MIN, this.domDue(t));
  },
  // The team ends: every domain it holds or waits for is let go. false: one was not, and the end tries again (destroy()).
  async domainForget() {
    if (!this.exists() || !this.kv('domains')) return true;
    for (const d of Object.keys(this.domains())) if (!(await this.domRelease(d).catch(() => false))) return false;
    this.put('domains', null); return true;
  },
};
