// Vdex for Organisations, Frame.io links on a booking, as data (B6; docs/organisations-design.md §15.22): what counts as
// a Frame.io address (js/org/frameio.js: https, f.io, frame.io or a name under it, nothing else in front of the path),
// what the record's shape takes and refuses (at most ten, each with an id, none long), how two devices' links merge, and
// where the links go: with the booking's core under the Bookings key and into a freelancer's or guest's share, never its
// money part, a calendar feed, a client link, a crew link or a template. The modules alone, no server.
const path = require('path');
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const load = f => import(path.join(ROOT, 'js/org', f + '.js'));

(async () => {
  const F = await load('frameio'), shape = await load('shape'), proto = await load('proto'), split = await load('split'), { merge3 } = await load('merge3');
  const bk = frameio => ({ id: 'b', date: '2030-01-02', frameio }), row = (id, url, label) => ({ id, url, ...(label === undefined ? {} : { label }) });

  /* ---- addresses ---- */
  const good = ['https://f.io/x', 'https://f.io/AbC_12-3', 'https://next.frame.io/project/1/view/2', 'https://app.frame.io/reviews/3f0a?x=1#t=2', 'https://frame.io', 'https://frame.io/', 'https://a.b.frame.io/x', 'HTTPS://App.Frame.IO/x', 'https://frame.io/x@y:8', 'https://f.io/' + 'a'.repeat(2000 - 13)];
  const takes = good.filter(u => !F.ok(u) || !shape.check('booking', bk([row('r', u)])).ok);
  ok('Frame.io\'s own https addresses are taken: f.io, frame.io, app. and next. and any name under frame.io', !takes.length, takes);
  const kept = shape.check('booking', bk([row('r', good[7], 'Cut 1')]));
  ok('…and kept exactly as given', kept.ok && kept.body.frameio[0].url === good[7] && kept.body.frameio[0].label === 'Cut 1', kept);
  const bad = ['http://f.io/x', 'javascript:alert(1)', 'data:text/html,x', '//f.io/x', 'f.io/x', 'https:f.io/x', 'https:/f.io/x', 'https:///f.io/x', 'https:\\\\f.io\\x', 'https://f.io\\@evil.com/', 'https://evil.com\\.frame.io/',
    'https://f.io.evil.com/x', 'https://frame.io.evil.com/', 'https://evilframe.io/', 'https://xf.io/', 'https://sub.f.io/', 'https://frame.io@evil.com/', 'https://user@f.io/x', 'https://u:p@app.frame.io/', 'https://@f.io/', 'https://f.io:8443/x', 'https://f.io:443/x', 'https://f.io:/x',
    'https://f.io./x', 'https://frаme.io/x', 'https://frame.io%2eevil.com/', 'https://evil.com/?https://f.io/x', 'https://evil.com#.frame.io', 'https://evil.com?.frame.io', ' https://f.io/x', 'https://f.io/x\n', 'java\nscript:alert(1)', 'https://f.io/a b', 'https://', '', 'https://f.io/' + 'a'.repeat(2000 - 12), null, 7, {}, ['https://f.io/x']];
  const let_ = bad.filter(u => F.ok(u) || shape.check('booking', bk([row('r', u)])).ok);
  ok(`anything else is refused, by the check and by the record's shape: another scheme or host, one that only looks like it, a user name, a port, a slash the wrong way, a space, a long one (${bad.length} tried)`, !let_.length, let_);
  ok('what a person pastes is tidied: spaces around it go, https:// goes in front of one with no scheme, and nothing else changes', F.tidy('  f.io/abc ') === 'https://f.io/abc' && F.tidy('https://f.io/a') === 'https://f.io/a' && F.tidy('http://f.io/a') === 'http://f.io/a' && F.tidy('javascript:x') === 'javascript:x' && F.tidy('') === '' && F.tidy(null) === '');

  /* ---- the list ---- */
  const many = n => Array.from({ length: n }, (_, i) => row('r' + i, 'https://f.io/' + i, 'Cut ' + i));
  ok('a booking may have none, an empty list, or up to ten links', [undefined, null, [], many(1), many(10)].every(v => shape.check('booking', bk(v)).ok) && F.FRAMEIO.max === 10);
  const rowsBad = { 'eleven links': many(11), 'a row without an id': [{ url: 'https://f.io/x' }], 'two rows of one id': [row('r', 'https://f.io/x'), row('r', 'https://f.io/y')], 'a row without an address': [{ id: 'r', label: 'Cut' }], 'a label over 80 characters': [row('r', 'https://f.io/x', 'x'.repeat(81))], 'a label that is not text': [row('r', 'https://f.io/x', {})], 'a list that is not one': { 0: row('r', 'https://f.io/x') }, 'an address by itself': ['https://f.io/x'] };
  const passed = Object.keys(rowsBad).filter(k => shape.check('booking', bk(rowsBad[k])).ok);
  ok('refused: ' + Object.keys(rowsBad).join(', '), !passed.length, passed);
  ok('…naming the field', shape.check('booking', bk(rowsBad['eleven links'])).why === 'booking.frameio');
  ok('a link with no name is shown as "Frame.io review"; only good rows are drawn, whatever a share holds', F.nameOf(row('r', 'x', '  ')) === 'Frame.io review' && F.nameOf(row('r', 'x', 'Cut 2')) === 'Cut 2'
    && F.linksOf({ frameio: [row('a', 'javascript:alert(1)'), null, 'x', row('b', 'https://f.io/b')] }).map(r => r.id).join() === 'b' && F.linksOf({ frameio: 'x' }).length === 0 && F.linksOf(null).length === 0 && F.linksOf({ frameio: many(30) }).length === 10);

  /* ---- merging ---- */
  const base = bk([row('1', 'https://f.io/1', 'One'), row('2', 'https://f.io/2', 'Two')]);
  let m = merge3('booking', base, bk([...base.frameio, row('3', 'https://f.io/3')]), bk([row('2', 'https://f.io/2', 'Two, graded'), row('4', 'https://f.io/4')]));
  ok('two devices\' changes merge link by link: one added here, one added, one renamed and one taken out there, nothing to settle', m.merged.frameio.map(r => r.id).sort().join() === '2,3,4' && m.merged.frameio.find(r => r.id === '2').label === 'Two, graded' && !m.conflicts.length && shape.check('booking', m.merged).ok, m);
  m = merge3('booking', bk(undefined), bk([row('1', 'https://f.io/1')]), bk([row('2', 'https://f.io/2')]));
  ok('…the first links of two devices both stay', m.merged.frameio.length === 2 && !m.conflicts.length, m);
  m = merge3('booking', bk([]), bk(many(6)), bk(many(6).map(r => ({ ...r, id: 'x' + r.id }))));
  ok('…and two lists that together pass ten are a record its shape refuses, so the edit goes to Not saved, never to the other devices', m.merged.frameio.length === 12 && !shape.check('booking', m.merged).ok);

  /* ---- where they go ---- */
  const b = { ...bk([row('r', 'https://f.io/SECRET', 'Cut SECRET')]), title: 'Shoot', client: 'Harbour', status: 'Confirmed', crew: ['c1'], notes: 'Bring lights', deliverables: [{ id: 'd', name: 'Film' }], quote: { lines: [{ id: 'q', desc: 'Day', qty: 1, price: 5 }] } };
  const parts = split.split('booking', b), has = v => /SECRET/.test(JSON.stringify(v) || '');
  ok('they stay in the booking\'s core record, sealed under the Bookings key, and not in its money part', proto.KINDS.booking === 'bookings' && has(parts.core) && !has({ ...parts, core: null }), parts);
  const S = await load('shares'), share = S.shareOf(b, {});
  ok('a freelancer\'s or guest\'s share of the booking carries them', JSON.stringify(share.frameio) === JSON.stringify(b.frameio), share);
  ok('…and one of a booking without them is as before', !('frameio' in S.shareOf(bk(undefined), {})));

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext(); await ctx.addInitScript(() => localStorage.setItem('logi-tour', 'done')); await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage(); await page.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await page.waitForSelector('#rolodex .drum-btn');
    const r = await page.evaluate(async b => {
      const P = await import('./js/org/proto.js'), C = await import('./js/org/clinks.js'), D = await import('./js/org/feed.js'), M = await import('./js/org/templates.js'), L = await import('./js/crew-link.js');
      const db = { crew: [{ id: 'c1', name: 'Sam', email: 's@example.com' }], bookings: [b], venues: [] };
      const items = D.itemsOf(db, { mid: 'm', email: 's@example.com', name: 'Sam', crew: 'c1' }, { shared: [{ ...b, crew: [{ name: 'Sam' }] }] });
      const ics = D.icsOf({ items }, Object.fromEntries(P.FEED.fields.map(f => [f, true])));
      const T = { me: { mid: 'm', role: 'admin' }, can: () => true, db, plansReady: true };
      return { events: (ics.match(/BEGIN:VEVENT/g) || []).length, ics, items, clink: C.snapshotOf(b, { parts: [...P.CLINK.parts], money: true, crew: () => db.crew[0], team: 'T' }), tpls: P.TEMPLATE_KINDS.map(w => M.make(T, b, w, { people: true, money: true })), crew: L.crewSnapshot(b, Object.fromEntries(L.PARTS.map(p => [p[0], true]))), feed: P.FEED.fields, parts: P.CLINK.parts };
    }, b);
    /* ---- a booking saved from its form while it changed elsewhere (js/org/form-merge.js) ---- */
    const t = await page.evaluate(async () => {
      const S = await import('./js/store.js'), { takeIn } = await import('./js/org/form-merge.js'), out = {};
      S.update(d => { d.crew.push({ id: 'k1', name: 'Ann' }, { id: 'k2', name: 'Bo' }, { id: 'k3', name: 'Cy' }); });
      const was = { id: 'fm', title: 'Film', date: '2030-01-02', crew: ['k2', 'k1', 'far'], gear: ['g9'], gearQty: { g9: 3 }, notes: 'Old ' };
      // (what the form answers untouched: the crew it can name, in the list's order; empty boxes; no gear it cannot name)
      const opened = { ...was, crew: ['k1', 'k2'], gear: [], gearQty: {}, notes: 'Old', client: '', kits: [] };
      const run = (now, v, form = { vals: was, opened, notes: [] }) => { S.upsert('bookings', { ...now, id: 'fm' }); const got = structuredClone(v), from = takeIn(was, form, got); return { got, from, notes: form.notes }; };
      out.them = run({ ...was, crew: ['k2', 'k1', 'far', 'k3'], client: 'Theirs', notes: 'Old, theirs', frameio: [{ id: 'l', url: 'https://f.io/x' }] }, { ...opened, title: 'Mine' });
      out.crew = run({ ...was, crew: ['k2', 'k1', 'far', 'k3'] }, { ...opened, crew: ['k1'] });
      out.gone = run((({ notes, ...rest }) => rest)(was), { ...opened, client: 'Mine' });
      // (open again after a question: what the first Save held is still this person's change)
      const first = run(was, { ...opened, notes: 'Mine' }); out.again = run({ ...was, title: 'Theirs' }, { ...opened, notes: 'Mine', title: 'Film' }, { vals: first.got, opened: { ...opened, notes: 'Mine' }, notes: first.notes });
      S.remove('bookings', 'fm'); out.none = takeIn(was, { vals: was, opened, notes: [] }, { ...opened });
      return out;
    });
    ok('a booking\'s form left as it was takes every change made elsewhere meanwhile, however the form writes an empty box or orders a list', t.them.got.title === 'Mine' && t.them.got.client === 'Theirs' && t.them.got.notes === 'Old, theirs' && t.them.got.crew.join() === 'k2,k1,far,k3' && t.them.got.frameio.length === 1 && t.them.got.gear.join() === 'g9' && t.them.got.gearQty.g9 === 3 && !t.them.notes.length, t.them);
    ok('…a list both changed is this form\'s, with the ids it cannot name kept and theirs noted', t.crew.got.crew.join() === 'k1,far' && JSON.stringify(t.crew.notes.map(n => [n.path.join(), n.theirs.join()])) === '[["crew","k2,k1,far,k3"]]', t.crew);
    ok('…what was emptied elsewhere stays empty, and a box filled in here is kept', !t.gone.got.notes && t.gone.got.client === 'Mine' && !t.gone.notes.length, t.gone);
    ok('…a form open again after a question still holds what was changed the first time; a booking deleted meanwhile is left to the engine', t.again.got.notes === 'Mine' && t.again.got.title === 'Theirs' && t.again.from.title === 'Theirs' && t.none === null, [t.again, t.none]);
    ok('no calendar feed carries them, with every field ticked', r.events > 0 && /Bring lights/.test(r.ics) && !has(r.ics) && !has(r.items) && !r.feed.includes('frameio'), r.ics);
    ok('…nor a client link, with every part ticked', /Bring lights/.test(JSON.stringify(r.clink)) && !has(r.clink) && !r.parts.includes('frameio'), r.clink);
    ok('…nor a team template of any kind', r.tpls.length === proto.TEMPLATE_KINDS.length && !has(r.tpls), r.tpls);
    ok('…nor the page Share with crew makes', /Film/.test(JSON.stringify(r.crew)) && !has(r.crew), r.crew);
  } finally { await browser.close(); }
})().catch(e => { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; });
