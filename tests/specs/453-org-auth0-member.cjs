// Vdex for Organisations, company sign-in over SAML (B6, Part D), as a member meets it: nothing they read says "SAML", and
// a reason that is the company's provider's own is said in the words of any other company sign-in.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, J = v => String(JSON.stringify(v)).slice(0, 900);
(async () => {
  const W = await import(path.join(ROOT, 'js/org/company-words.js')), O = await import(path.join(ROOT, 'cloudflare/org/oidc.mjs')), mine = O.WHY.filter(w => /^saml-/.test(w));
  const says = mine.map(w => W.ssoSay(w));
  ok('what a member reads when their company\'s SAML provider gets it wrong: plain words, something to do, and a reference that does not say "SAML"', mine.length === 4 && says.every(x => x.text && x.ref && !/saml/i.test(J(x))), J(says));
  const c = W.ssoSay('changed'); ok('…and when the setup was changed under them: that, and nothing to report', /changed just now/.test(c.text) && !c.ref, J(c));
})().catch(e => ok('the spec ran to its end', false, String((e && e.stack) || e)));
