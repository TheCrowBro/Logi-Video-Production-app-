// Vdex for Organisations, the server: signing in with one's company (B6; docs/organisations-design.md §12.11): start, the
// provider's answer, and the device's finish. The protocol is oidc.mjs, the setup ssosetup.mjs, the token auth.mjs
// issue(). The Team's tables (team.mjs indexes()):
//   sso_ids  who is linked: `k` the account at the provider (secrets.mjs subOf), `ls` the set of links it belongs to
//            (linkSet), `ah` the address; when it was linked and last used, on which device, and the length the company sent
//   ssoback  hand-backs waiting for the device that started them: the hash of its number, when it runs out, how far it
//            is (`stage`, `tries`, `sends`, `done`), and the rest sealed
//
// Not built yet: start and finish answer `not-ready` (a device then offers an emailed code), and the provider's way back
// is the plain page, as for any sign-in Vdex did not start.
import { refuse, dayOf } from './secrets.mjs';
import { openLimit } from './router.mjs';
import { ssoPage } from './mail.mjs';

// The three open routes. `who`: the requester (router.mjs), whom ssoLimit() has counted already. Whatever does not check
// is counted by openLimit(who) too.
export async function ssoStart(request, env, ctx, who) { return refuse('not-ready'); } // eslint-disable-line no-unused-vars
export async function ssoCallback(request, env, ctx, params, who) { openLimit(who); return ssoPage(400); }
export async function ssoFinish(request, env, ctx, who) { return refuse('not-ready'); } // eslint-disable-line no-unused-vars

// The Team's part (team.mjs adds it to its prototype). No route names these: only the three above ask them.
export const ssoOps = {
  async op_ssoStart() { refuse('not-ready'); },
  async op_ssoBack() { refuse('not-ready'); },
  async op_ssoFinish() { refuse('not-ready'); },
  // The alarm's part: hand-backs that ran out go, and yesterday's count of codes sent. → when it is next wanted, or null.
  ssoTick(t) {
    this.sql.exec('DELETE FROM ssoback WHERE exp <= ?', t);
    const m = this.kv('ssoMails'); if (m && m.day !== dayOf(t)) this.put('ssoMails', null);
    const next = (this.one('SELECT MIN(exp) AS e FROM ssoback') || {}).e;
    return next ? next + 1e3 : null;
  },
};
