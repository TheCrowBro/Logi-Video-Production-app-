// Vdex for Organisations, the server: the lock that keeps a company's email domain to one team (B6, B1). It lives in a
// Mailbox object of its own, named 'd:' and a scrambled form of the domain (secrets.mjs domOf), so it needs no new kind
// of object. The domain's name is never kept here. In the Mailbox's `m`, as `dom`:
//   tid, how, at   the team that holds the domain, by which proof (`dns` or `mail`), and since when
//   next           a team that proved the domain by DNS while another holds it by a mailed code only: { tid, id, at,
//                  from }. It takes over at `from`, which is set only once the team that holds it has been told. The
//                  first to prove it by DNS keeps the place, also when the holder lets go meanwhile: no mailed code
//                  takes the domain past it. One that never comes back for it loses it
//   mails          when codes were mailed to the domain, whichever team asked: a few a day in all
// Every step is one request to one object, so two teams can never both take a domain. Which team holds it is told to
// the Worker and to the Team objects alone, never to a device.
import { DOMAIN } from '../../js/org/proto.js';
import { DAY, dayOf, limit, reply, randomId, call, domOf } from './secrets.mjs';

const HOWS = ['dns', 'mail'];
// Another team's place in the queue, unless it was left: never confirmed in a day, or not used long after its day came.
const waiting = (d, t) => (d.next && t < (d.next.from ? d.next.from + DOMAIN.lapseDays * DAY : d.next.at + DAY) ? d.next : null);
const mailsOf = (d, t) => (Array.isArray(d.mails) ? d.mails : []).filter(x => t - x < DAY);
// For the Mailbox's own tidying: what must stay, and what is only waiting to run out.
export const domHeld = m => !!(m && m.dom && (m.dom.tid || m.dom.next));
export const domBusy = (m, t) => !!(m && m.dom && mailsOf(m.dom, t).length);

export const domainLockOps = {
  dom(t) { const d = { ...((this.load() || {}).dom || {}) }; if (d.next && !waiting(d, t)) delete d.next; return d; },
  async domSave(d, t) { this.save({ ...(this.load() || {}), dom: d }); await this.tidyLater(t); return reply({ ok: true }); },
  // { tid, how }: a team that has just proven the domain. → { ok } it holds it now (again, or with another proof) |
  // { held } another team does, by that proof | { next: { id, from, holder } } it waits: `holder` is to be told
  // (from: null), or has had its time (now >= from) and is told it is over before `domainMove`.
  async op_domainClaim(b, t) {
    if (typeof b.tid !== 'string' || !b.tid || !HOWS.includes(b.how)) return reply({ error: 'bad-request' }, 400);
    const d = this.dom(t);
    if (!d.tid && b.how === 'mail' && d.next && d.next.tid !== b.tid) return reply({ held: 'dns' }); // free, but another team waits for it with the stronger proof
    if (!d.tid || d.tid === b.tid) {
      const n = { ...d, tid: b.tid, how: b.how, at: d.tid ? d.at : t };
      if (b.how === 'dns' || (n.next && n.next.tid === b.tid)) delete n.next; // proven by DNS: nobody takes it over
      return this.domSave(n, t);
    }
    if (d.how === 'dns' || b.how === 'mail') return reply({ held: d.how });
    if (d.next && d.next.tid !== b.tid) return reply({ held: 'dns' });
    if (!d.next) { d.next = { tid: b.tid, id: randomId(9), at: t, from: null }; await this.domSave(d, t); }
    return reply({ next: { id: d.next.id, from: d.next.from, holder: d.tid } });
  },
  // The holder has been told, and has until `from`.
  async op_domainNext(b, t) {
    const d = this.dom(t); if (!d.next || d.next.tid !== b.tid || d.next.id !== b.id || !Number.isSafeInteger(b.from)) return reply({ ok: false });
    if (d.next.from === null) { d.next = { ...d.next, from: b.from }; return this.domSave(d, t); }
    return reply({ ok: true });
  },
  // The waiting team takes the domain: its time has come, or the holder is a team that no longer has it (`orphan`).
  async op_domainMove(b, t) {
    const d = this.dom(t), n = d.next;
    if (d.tid === b.tid) return reply({ ok: true });
    if (!n || n.tid !== b.tid || n.id !== b.id || (!b.orphan && !(n.from && t >= n.from))) return reply({ ok: false, held: d.tid ? d.how : null });
    const { next, ...rest } = d; // eslint-disable-line no-unused-vars
    return this.domSave({ ...rest, tid: b.tid, how: 'dns', at: t }, t);
  },
  op_domainGet(b, t) { const d = this.dom(t); return reply({ tid: d.tid || null, how: d.tid ? d.how : null, at: d.at || null, next: d.next || null }); },
  // A team lets go: of the domain, or of its place in the queue (then `holder` and `id` say who can stop worrying).
  // With `any` (the owner's tool) whoever holds it lets go. A team that waits is not moved up here: it proves again, and
  // `next` says which team to tell that it can.
  async op_domainRelease(b, t) {
    const d = this.dom(t), was = d.tid || null, out = { ok: true, was: null };
    if (was && (b.any === true || was === b.tid)) { out.was = was; delete d.tid; delete d.how; delete d.at; }
    if (d.next && (b.any === true || d.next.tid === b.tid)) { if (!out.was) { out.holder = was; out.id = d.next.id; } delete d.next; }
    if (out.was && d.next) out.next = { tid: d.next.tid, id: d.next.id };
    if (this.load()) await this.domSave(d, t); // (nothing is written for a domain nobody did anything with)
    return reply(out);
  },
  // One mailed code's place in the domain's day.
  async op_domainMail(b, t) {
    const d = this.dom(t), mails = mailsOf(d, t);
    if (mails.filter(x => dayOf(x) === dayOf(t)).length >= limit('domainMailsDay', DOMAIN.mailsDay)) return reply({ ok: false });
    return this.domSave({ ...d, mails: [...mails, t] }, t);
  },
};

export const domBox = async (env, domain, op, body = {}) => call(env, 'MAILBOX', 'd:' + (await domOf(env, domain)), op, body);
// For the Worker (company sign-in): the team that holds a domain, and by which proof; null when none does. The team
// itself then says whether the proof stands (domains.mjs op_domainFor).
export async function holderOf(env, domain) { const r = await domBox(env, domain, 'domainGet'); return r.status === 200 && r.body.tid ? { tid: r.body.tid, how: r.body.how } : null; }
