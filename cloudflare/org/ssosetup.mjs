// Vdex for Organisations, the server: setting up a team's company sign-in (B6; docs/organisations-design.md §12.11): what
// an admin saves, tests and turns on. The sign-in itself is sso.mjs, the protocol oidc.mjs. Team kv:
//   sso, ssoNext  the setup that is live, and the draft beside it: { provider, issuer, clientId, tenant?, hd?, org?,
//                 connection?, auth?, cfg, secret (sealed), meta, metaAt, secretEnds?, testedAt, testedBy, at, by, sig }
//   ssoTest       the last test of either, by the hash of its state     ssoFail  why the live one stopped working
//   jwks:<…>      its provider's public keys, as oidc.mjs keeps them
//
// Not built yet: the route answers `not-ready`. These are methods of the Team object (team.mjs adds them to its prototype).
import { refuse } from './secrets.mjs';

export const ssoSetupOps = {
  // GET, POST /t/:t/sso, an admin's device.
  async op_sso(b, x) { this.count(this.admin(x)); refuse('not-ready'); },
  // The setup that signs people in now, or null: none, or one Vdex's own client at that provider is not there for.
  ssoLive() { return null; },
  // The team ends: its setups (with their sealed secrets), the test, the failure and the provider's keys go at once.
  // (Its links and sign-ins on their way are tables: team.mjs destroy().)
  ssoForget() {
    this.put('sso', null); this.put('ssoNext', null); this.put('ssoTest', null); this.put('ssoFail', null); this.put('ssoMails', null);
    this.sql.exec("DELETE FROM kv WHERE k LIKE 'jwks:%'");
  },
};
