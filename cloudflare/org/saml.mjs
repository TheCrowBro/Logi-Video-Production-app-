// Vdex for Organisations, the server: company sign-in for a company whose provider speaks only SAML (B6, Part D), through
// Auth0. It is a setup like any other (ssosetup.mjs: the same two slots, tests and switches), but its details are the
// company's metadata or certificate, and what they stand for has to be made at Auth0 (auth0.mjs). What exists there is
// the Meter's list (samlmeter.mjs), which also deletes it: nothing here waits for that.
//
// A SAML setup is { provider: 'auth0', issuer, clientId, org?, connection, cfg, meta?, metaAt?, testedAt?, testedBy?, at, by,
// sig, … } as ssosetup.mjs has it, and beside those:
//   connection  the made-up name (auth0.mjs newName()) of its connection and organization at Auth0, new for every draft. Both
//               addresses the company's own provider is given follow from it (shownFor()), before anything is made
//   org         the organization's id at Auth0, once made. The connection's own id is the Meter's alone
//   meta        there only once Auth0 has the setup exactly as it is here: the first write of a save drops it
//   saml        { signIn, entity: text|null, bind: 'redirect'|'post', cert, ends, mark, certs: [{ mark, ends }], url?, key, since }
//               as js/org/saml.js gives them. `certs`: what the metadata held (10 at most). `url`: its address, kept only
//               together with a new `key`. `key` (16 hex): another for every change of who may sign for the company; the
//               links belong to it (secrets.mjs linkSet). `since`: when the last change of that kind was
//   and of the live one:
//   fresh       true from a new certificate until somebody has got in after Auth0 took it. Meanwhile "company sign-in only" is paused
//   open        true while Auth0 has not said that it has the change
//   last        { at, why }: how the last sign-in failed, until one works or its details are changed
//   was         { saml, until }: the details before the last change, which can be put back until then
//   lived       true once it has been turned on
//   warned      { mark, days }: the certificate whose end the primary admin was last told of, and how many days before
//   and of a draft:
//   stood       how long the server has been closed since it was saved (ms): its fourteen days wait for that
// Of these setupHash() goes by `saml`'s signIn, entity, bind, cert, url and key, and by none of the rest.
// Team kv of its own: samlUsed (true from the first save on: the team may have something at Auth0).
// In memory alone: this.samlBusy, how many acts are at Auth0 or wait to be: the Meter then waits a few minutes before it
// deletes what this team no longer names (auth0-keep `busy`; also at the team's end, team.mjs destroy()); and two lines of
// work: samlWork(), for whoever asks Auth0, one after another, so that what Auth0 is given last is what was written here
// last; and samlTurn(), for the names the Meter is told, so that one it is told of is never given up by an older list.
//
// The order of a change is what keeps a stranger's certificate from being trusted: the record, with its new key, is
// written before Auth0 is asked, so whatever Auth0 then has, nobody's link from before counts with it; and putting the
// old one back asks Auth0 first, so the links from before count again only once Auth0 has the certificate they belong to.
//
// Methods of the Team object (team.mjs adds them to its prototype).
import { SAML, cleanSaml, readMetadata, SamlError } from '../../js/org/saml.js';
import { b64u, sha256, utf8 } from '../../js/org/keys.js';
import { now, DAY, limit, untilTomorrow, refuse, linkSet, meter, sealSso } from './secrets.mjs';
import { newCfg, fetchDoc, SsoError } from './oidc.mjs';
import { auth0, newName, shownFor, ensure, update, forgetUser, Auth0Error } from './auth0.mjs';
import { metaOf, setupHash } from './ssosetup.mjs';
import { hooks } from './index.mjs';

const MIN = 60e3, HOUR = 3600e3, BACK = SAML.backDays * DAY, KEPT = SAML.draftDays * DAY;
const no = why => refuse('bad-request', { why });
const newKey = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
const isSaml = r => !!r && r.provider === 'auth0';
const DETAILS = ['signIn', 'entity', 'bind', 'cert'];
const alike = (a, b) => DETAILS.every(k => a[k] === b[k]);
// Read again from exactly the address it was read from before, for the same provider and sign-in page.
const published = (was, d) => !!d.url && d.url === was.url && d.entity === was.entity && d.signIn === was.signIn;
// Whether a metadata address is the company's own: where its sign-in page is, or at a domain the team has proven. Only then
// has the company itself published whatever certificate is there now. Anywhere else it may be any one admin's.
const theirs = (d, domains) => { const u = new URL(d.url); return u.host === hostOf(d.signIn) || domains.some(n => u.hostname === n || u.hostname.endsWith('.' + n)); };
// What was sent leaves open is as it was: the same address read again goes on with the certificate in use while that is
// there and none is new; and a certificate by itself, for the same sign-in page, says nothing of how the provider is asked
// nor of its name. `v`: as it was sent.
function filled(got, was, v) {
  if (!was) return got;
  if (got.url && got.url === was.url && v.pick === undefined && got.certs.some(c => c.mark === was.mark) && got.certs.every(c => (was.certs || []).some(k => k.mark === c.mark))) return { ...got, cert: was.cert, ends: was.ends, mark: was.mark };
  if (!got.url && got.signIn === was.signIn) return { ...got, bind: v.bind === undefined ? was.bind : got.bind, entity: v.entity === undefined ? was.entity : got.entity };
  return got;
}
const without = (o, ...names) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !names.includes(k) && v !== undefined));
const hostOf = v => { try { return new URL(v).host; } catch { return ''; } };
// What an admin can put right, and only that, is said of a sign-in that failed.
const LAST = ['saml-certificate', 'saml-audience', 'saml-started', 'saml-name', 'email', 'denied'];
// When a draft that was saved and never turned on goes, as it holds a place at Auth0: null for any other. One that was
// never saved costs nothing, and one that has been live is kept as the screen promises.
const goesAt = r => (isSaml(r) && r.saml && !r.lived ? Math.max(r.at, r.testedAt || 0) + KEPT + (r.stood || 0) : null);

export const samlOps = {
  /* ---------------------------------- what an admin does (ssosetup.mjs op_sso asks) ---------------------------------- */
  // In the team's queue, with Enterprise and Vdex's client at Auth0 there: a new draft in place of the one there is. `b`,
  // `me`: as for sso_draft(). Nobody is asked.
  async samlDraft(b, me) {
    const { issuer, clientId } = auth0(this.env) || refuse('not-ready'), cfg = await newCfg('auth0', clientId);
    this.ssoDrop('ssoNext');
    this.put('ssoNext', { provider: 'auth0', issuer, clientId, connection: newName(), cfg, at: b.at, by: me.did, sig: b.sig });
  },
  // Outside the queue: { saml } into the draft; the signature stands, and the draft is there and is SAML's. Everything
  // else is asked here, before the first wait and again in the queue: ssoStill(b, x), ssoEnt(), ssoMay(), actTake().
  // What fails after the draft is written leaves it so, without `meta`: the same Save again carries on.
  async samlSave(b, x) {
    const a = auth0(this.env) || refuse('not-ready'), seen = this.kv('ssoNext'), name = seen.connection, cfg = await newCfg('auth0', a.clientId);
    this.ssoStill(b, x); this.ssoEnt(); this.ssoMay(); this.ssoRest();
    const got = filled(await this.samlRead(b.saml, a), seen.saml, b.saml);
    const mine = () => { const n = this.samlThere() ? this.kv('ssoNext') : null; return n && n.connection === name && n.at === b.at ? n : null; };
    const saml = await this.serial(async () => {
      const me = this.ssoStill(b, x), n = this.kv('ssoNext'); this.ssoEnt(); this.ssoMay();
      if (!isSaml(n) || n.connection !== name || n.at !== seen.at) refuse('conflict');
      await this.rid(true);
      const was = n.saml, still = was && ((alike(was, got) && (!got.url || got.url === was.url)) || this.samlTheirs(was, got)); // (one that was live before, and is saved again: its people's links go on)
      const d = still && !got.url ? was : { ...got, key: still ? was.key : newKey(), since: still && alike(was, got) ? was.since : now() };
      this.put('samlUsed', true); // (before anything is made at Auth0: the team's end asks it)
      this.ssoDrop('ssoNext');
      this.put('ssoNext', { ...without(n, 'meta', 'metaAt', 'testedAt', 'testedBy', 'used', 'stood'), issuer: a.issuer, clientId: a.clientId, cfg, saml: d, at: b.at, by: me.did, sig: b.sig });
      if (this.actTake) this.actTake(b.act, null, me.did);
      return d;
    });
    await this.samlWork(async () => {
      try {
        const place = await this.samlTurn(() => (mine() ? this.samlAsk('auth0-take', { name, max: a.max }) : refuse('conflict')));
        if (!place) no('saml-down');
        if (!place.ok) no(place.why === 'full' ? 'saml-full' : 'saml-day');
        const row = (await this.samlAsk('auth0-row', { name }) || {}).row || no('saml-down');
        const { org } = await ensure(this.env, row, saml, async ids => { const r = await this.samlAsk('auth0-ids', { name, ...ids }); return !!r && r.gone === false; });
        const n = mine() || refuse('conflict'), meta = await metaOf(this.env, n);
        await this.serial(() => { this.put('ssoNext', { ...(mine() || refuse('conflict')), org, meta, metaAt: now() }); });
      } catch (e) {
        if (!mine()) refuse('conflict'); // thrown away (the Meter has been told, or is again within the hour), or saved again, meanwhile
        throw this.samlFault(e);
      }
    });
  },
  // Outside the queue: { saml } in place of the live setup's. The signature stands, and nothing else has been asked. Without
  // `saml`: what the record has is given to Auth0 again, while Auth0 has not said that it has it (`open`). → { same: true }
  // when nothing was changed: the details are those in use. (An address they came from this time is then not kept: only a
  // new key makes an address trusted, or an admin could first name their own, with a copy of the company's metadata at it,
  // and change what is there afterwards.)
  async samlRenew(b, x) {
    this.ssoStill(b, x);
    const seen = this.kv('sso'); if (!isSaml(seen) || !seen.saml) refuse('not-found');
    const a = this.ssoLive() ? auth0(this.env) : refuse('not-ready'), name = seen.connection, again = !b.saml;
    if (again && !seen.open) refuse('bad-request');
    if (!again && !(b.saml.url && String(b.saml.url).trim() === seen.saml.url)) this.ssoEnt(); // (without Enterprise: only what the company itself publishes, where it always has)
    this.ssoRest();
    const got = again ? seen.saml : filled(await this.samlRead(b.saml, a), seen.saml, b.saml);
    if (!again && !published(seen.saml, got)) this.ssoEnt();
    const mine = () => { const r = this.samlThere() ? this.kv('sso') : null; return r && r.connection === name && r.at === b.at ? r : null; };
    const wrote = await this.serial(async () => {
      const me = this.ssoStill(b, x), live = this.kv('sso'); if (!isSaml(live) || live.connection !== name || live.at !== seen.at) refuse('conflict');
      const old = live.saml, same = alike(old, got);
      if (same && !live.open) { if (published(old, got)) this.put('sso', { ...live, saml: { ...old, certs: got.certs } }); return null; } // (the others it holds now can be chosen)
      const said = { at: b.at, by: me.did, sig: b.sig }, t = now();
      if (same) this.put('sso', { ...live, ...said });
      else {
        // The details before it can be put back; but never ones that nobody has got in with, in place of ones that somebody has.
        // (While Auth0 has not said that it has them, whoever got in may have done so with the ones before.) Where there are none
        // that worked, these say so of themselves (`fresh`), and are still to be tried when they are put back.
        const was = live.was && live.was.until > t && (live.fresh || live.open) ? live.was : { saml: old, until: t + BACK, ...(live.fresh || live.open ? { fresh: true } : {}) };
        await this.samlPut({ ...without(live, 'testedAt', 'testedBy', 'last'), saml: { ...got, key: this.samlTheirs(old, got) ? old.key : newKey(), since: t }, fresh: true, open: true, was, ...said });
        this.samlCalm();
      }
      if (this.actTake) this.actTake(b.act, null, me.did);
      return { saml: this.kv('sso').saml, before: same ? null : live };
    });
    if (!wrote) return { same: true };
    await this.samlWork(async () => {
      try {
        await this.samlGive(name, wrote.saml, mine);
        // From here on it is tried: whoever got in, or tested, while Auth0 was asked may have done so with what it had before.
        await this.serial(async () => { const r = mine(); if (r) await this.samlPut({ ...without(r, 'open', 'testedAt', 'testedBy'), fresh: true }); });
      } catch (e) {
        const f = this.samlFault(e); if (!mine()) refuse('conflict');
        // Auth0 will not take these, so it has what it had: that is in use again, as it was.
        if (f.extra && f.extra.why === 'saml-refused' && wrote.before) await this.serial(async () => {
          const was = wrote.before, r = mine(); if (!r) return;
          await this.samlPut({ ...without(r, 'fresh', 'open', 'was', 'last'), ...Object.fromEntries(['saml', 'fresh', 'open', 'was', 'last', 'testedAt', 'testedBy'].filter(k => was[k] !== undefined).map(k => [k, was[k]])) });
          this.samlCalm();
        });
        throw f;
      }
    });
    return {};
  },
  // Outside the queue: the details from before the last change, back again. The signature stands, and nothing else has been
  // asked; it needs no Enterprise.
  async samlBack(b, x) {
    this.ssoStill(b, x);
    const seen = this.kv('sso'); if (!isSaml(seen)) refuse('not-found'); if (!this.ssoLive()) refuse('not-ready');
    const name = seen.connection, was = seen.was, mine = () => { const r = this.samlThere() ? this.kv('sso') : null; return r && r.connection === name && r.at === b.at ? r : null; };
    if (!was || was.until <= now()) no('saml-back');
    let held = false;
    await this.serial(() => {
      const me = this.ssoStill(b, x), live = this.kv('sso'); if (!isSaml(live) || live.connection !== name || live.at !== seen.at) refuse('conflict');
      held = !!live.open;
      this.put('sso', { ...live, open: true, at: b.at, by: me.did, sig: b.sig }); // (which of the two Auth0 has is not known until it answers)
      if (this.actTake) this.actTake(b.act, null, me.did);
    });
    await this.samlWork(async () => {
      try { await this.samlGive(name, was.saml, mine); } catch (e) {
        const f = this.samlFault(e); // (it says no: it has what it had)
        if (f.extra && f.extra.why === 'saml-refused' && !held) await this.serial(() => { const r = mine(); if (r) this.put('sso', without(r, 'open')); });
        throw f;
      }
      await this.serial(async () => {
        await this.samlPut({ ...without(mine() || refuse('conflict'), 'fresh', 'open', 'was', 'last', 'testedAt', 'testedBy'), saml: { ...was.saml, since: now() }, ...(was.fresh ? { fresh: true } : {}) });
        this.samlCalm();
      });
    });
  },
  // What GET shows of a SAML setup beside the rest: { acs, entity, step: 'details'|'open'|'made', signIn?, host?, ends?, mark?,
  // over?, url?, asks?, certs?, fresh?, open?, last?, down?, back?: { ends, until }, keep?, tests: 0|1 }. `slot`: 'sso' | 'ssoNext'.
  // `acs`, `entity`: null without Vdex's settings for Auth0. `step`: nothing saved yet; saved, and to be saved again before it
  // can be tested; ready to be tested. `asks`: `url` is not the company's own, so what is new there costs everyone a code. `down`: it cannot be used, which is Vdex's to put right.
  samlPub(rec, slot) {
    const a = auth0(this.env), s = rec.saml, t = this.kv('ssoTest'), at = now(), live = slot === 'sso', keep = live ? null : goesAt(rec);
    const fits = !!a && a.clientId === rec.clientId && a.issuer === rec.issuer;
    return {
      ...(a ? shownFor(a, rec.connection) : { acs: null, entity: null }), step: !s ? 'details' : rec.meta && (fits || live) ? 'made' : 'open',
      ...(s ? { signIn: s.signIn, host: hostOf(s.signIn), ends: s.ends, mark: s.mark, over: s.ends <= at, ...(s.url ? { url: s.url } : {}), ...(s.url && !theirs(s, this.ssoNames()) ? { asks: true } : {}), certs: s.certs || [] } : {}),
      ...(rec.fresh ? { fresh: true } : {}), ...(rec.open ? { open: true } : {}), ...(rec.last ? { last: rec.last } : {}), ...((live ? !fits : !a) ? { down: true } : {}),
      ...(rec.was && rec.was.until > at ? { back: { ends: rec.was.saml.ends, until: rec.was.until } } : {}), ...(keep ? { keep } : {}),
      tests: !live && !rec.testedAt && t && t.slot === slot && t.first ? 1 : 0,
    };
  },

  /* --------------------------------------------------- the parts --------------------------------------------------- */
  // The details an admin's device sent, whole: read and checked here, whatever the device made of them. A metadata address
  // is read by the server itself.
  async samlRead(v, a) {
    const o = { ours: [a.host, a.signin], at: now() };
    try {
      const d = await cleanSaml(v, o), kept = c => ({ mark: c.mark, ends: c.ends });
      if (!d.url) return { signIn: d.signIn, entity: d.entity, bind: d.bind, cert: d.cert, ends: d.ends, mark: d.mark, certs: [kept(d)] };
      const doc = (await fetchDoc(d.url)) || no('saml-large'), m = await readMetadata(doc, o), c = d.pick ? m.certs.find(k => k.mark === d.pick) : m.certs[0];
      if (!c) no('saml-cert');
      return { signIn: m.signIn, entity: m.entity, bind: m.bind, cert: c.cert, ends: c.ends, mark: c.mark, certs: m.certs.map(kept), url: d.url };
    } catch (e) { if (e instanceof SamlError || e instanceof SsoError) no(e.why); throw e; }
  },
  // Whether these details are the company's own word, so that whoever may sign for it has not changed hands.
  samlTheirs(was, d) { return published(was, d) && theirs(d, this.ssoNames()); },
  samlThere() { return this.exists() && !this.kv('going'); },
  // One operation of the Meter, about this team's → its answer, or null.
  async samlAsk(op, b = {}) { const r = await meter(this.env, op, { tid: this.tid, ...b }).catch(() => null); return r && r.status === 200 ? r.body : null; },
  // The live setup's connection at Auth0 is given these details, if the record is still the one this was asked for.
  async samlGive(name, saml, mine) {
    if (!mine()) refuse('conflict');
    const row = (await this.samlAsk('auth0-row', { name }) || {}).row; if (!row) no('saml-down');
    await update(this.env, row, saml);
  },
  // What went wrong at Auth0, as an admin is told it. That its document cannot be read is Vdex's fault like the rest.
  samlFault(e) { try { if (e instanceof Auth0Error) no(e.why); if (e instanceof SsoError) no('saml-down'); } catch (f) { return f; } return e; },
  samlWork(fn) {
    this.samlBusy = (this.samlBusy || 0) + 1;
    const run = (this.samlWorks || Promise.resolve()).then(fn).finally(() => { this.samlBusy--; }); this.samlWorks = run.catch(() => {});
    this.state.waitUntil(this.samlWorks); return run;
  },
  samlTurn(fn) { const run = (this.samlTurns || Promise.resolve()).then(fn); this.samlTurns = run.catch(() => {}); return run; },
  // In the queue: the live setup, and with it the links: those of its own set stay, and those of the set that can be put back.
  async samlPut(rec) {
    const ls = await linkSet(rec), was = rec.was ? await linkSet({ ...rec, saml: rec.was.saml }) : '', t = this.kv('ssoTest');
    this.put('sso', rec); this.sql.exec('DELETE FROM sso_ids WHERE ls NOT IN (?, ?)', ls, was);
    if (t && t.slot === 'sso') this.put('ssoTest', null); // (a test of what was there before)
    if (this.ssoSwitched()) this.ssoTell('policy', ''); // (`fresh` has come or gone, and "company sign-in only" with it)
  },
  // Its certificate is another, or none is in use: an email about the one before that still waits is not sent.
  samlCalm() { this.sql.exec("DELETE FROM mailq WHERE kind = 'saml-ends'"); },

  /* --------------------------------------------- for the sign-in (sso.mjs) --------------------------------------------- */
  // Somebody has signed in at Auth0 through this setup, whether Vdex then lets them in or not: what Auth0 noted of them is
  // to be deleted, some minutes later, so that a sign-in under way is not cut short. `test`: an admin's test, after which it
  // is also tried at once, and waited for a few seconds. Never throws.
  async samlSeen(rec, sub, test = false) {
    if (!SAML.forget || typeof sub !== 'string' || !sub.startsWith('samlp|' + rec.connection + '|') || sub.length > 1024) return;
    try {
      await this.samlAsk('auth0-forget', { k: b64u.enc(await sha256(utf8(sub))), who: await sealSso(this.env, 'who', sub), at: now() + SAML.forgetMin * MIN });
      if (!test) return;
      let timer; const gone = forgetUser(this.env, sub).catch(() => false); this.state.waitUntil(gone);
      await Promise.race([gone, new Promise(done => { timer = setTimeout(done, limit('samlForgetMs', 4000)); })]); clearTimeout(timer);
    } catch { /* the next sign-in, or Auth0's own keeping, ends it */ }
  },
  // A sign-in (no test) through this setup failed, for the reason `why`: the card's line, and nothing else, as the reason came
  // by the person's own browser and may be made up. Never throws.
  async samlLast(rec, why) {
    if (!LAST.includes(why)) return;
    try {
      const v = await setupHash(rec);
      await this.serial(async () => {
        const live = this.samlThere() ? this.ssoLive() : null, t = now(); if (!live || (await setupHash(live)) !== v) return;
        if (!live.last || live.last.why !== why || t - live.last.at >= MIN) this.put('sso', { ...live, last: { at: t, why } }); // (not a write for each of many)
      });
    } catch { /* a line on a card */ }
  },

  /* ------------------------------------------------- in the background ------------------------------------------------- */
  // Tells the Meter which setups the team still has; all others of its are deleted at Auth0. → whether it has heard. Never throws.
  async samlSync() {
    try {
      if (!this.samlThere() || !this.kv('samlUsed')) return true;
      await this.wake(Date.now() + MIN); // (samlTick() then says when it is next wanted)
      const heard = await this.samlKeep(() => this.samlNames()); if (this.samlThere()) this.samlHeard(heard);
      return heard;
    } catch { return false; }
  },
  samlNames() { return ['sso', 'ssoNext'].map(k => this.kv(k)).filter(r => isSaml(r) && r.connection).map(r => r.connection); },
  samlHeard(yes) { const d = this.daily(); if (!!d.samlSync === yes) return; d.samlSync = yes; this.put('daily', d); }, // (whether the Meter has the team's names as they are, today)
  // `names()` is asked when its turn comes, not before: a draft saved meanwhile is on it. (team.mjs destroy(): none.)
  samlKeep(names) { return this.samlTurn(async () => !!(await this.samlAsk('auth0-keep', { names: names(), busy: !!this.samlBusy }))); },
  // The alarm's part. `stopped`: how long the team's clocks have stood still (domains.mjs domainTick). → when it is next
  // wanted, or null.
  async samlTick(t, stopped = 0) {
    if (!this.samlThere() || !(this.kv('samlUsed') || isSaml(this.kv('sso')) || isSaml(this.kv('ssoNext')))) return null;
    const due = []; let gone = false;
    await this.serial(async () => {
      let live = this.kv('sso'), next = this.kv('ssoNext');
      if (stopped && isSaml(live) && live.was) this.put('sso', live = { ...live, was: { ...live.was, until: live.was.until + stopped } });
      if (stopped && isSaml(next)) this.put('ssoNext', next = { ...next, stood: (next.stood || 0) + stopped });
      const goes = goesAt(next);
      if (goes && goes <= t) { this.sso_discard(); this.ssoTell('setup', ''); gone = true; } else due.push(goes);
      if (!isSaml(live) || !live.saml) return;
      if (live.was && live.was.until <= t) { await this.samlEnds(live); live = this.kv('sso'); } else if (live.was) due.push(live.was.until);
      // Its certificate runs out: the primary admin is told once at each of three times, and not of one that passed unseen.
      const { ends, mark } = live.saml, days = Math.min(...SAML.warnDays.filter(w => t >= ends - w * DAY)), told = live.warned && live.warned.mark === mark ? live.warned.days : Infinity;
      // (One who has only just taken over may have no address here yet: then it is due still, and tried again a day later, as scimTick's are.)
      if (ends > t && days < told && !this.kv('admin')) due.push(t + DAY);
      else if (ends > t && days < told) { this.put('sso', { ...live, warned: { mark, days } }); this.samlCalm(); await this.mailAdmin('saml-ends', { ends, ...(hooks.isEnterprise(this.face()) ? {} : { lapsed: live.saml.url ? 'link' : 'none' }) }); }
      due.push(...SAML.warnDays.map(w => ends - w * DAY).filter(at => at > t));
    });
    // Once a day the Meter hears it again, in case it did not the last time.
    if (this.kv('samlUsed')) {
      let heard = this.daily().samlSync === true && !gone; if (!heard) { heard = await this.samlKeep(() => this.samlNames()); this.samlHeard(heard); }
      due.push(heard ? t + untilTomorrow(t) + 5 * MIN : t + HOUR);
    }
    const at = Math.min(...due.filter(Boolean)); return at === Infinity ? null : Math.max(t + MIN, at);
  },
  // In the queue: the details from before can be put back no longer, and the links that belonged to them go.
  async samlEnds(live) { const ls = await linkSet(live); this.put('sso', without(live, 'was')); this.sql.exec('DELETE FROM sso_ids WHERE ls != ?', ls); },
};
