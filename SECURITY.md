# Security

Your own Vdex has no server and no accounts. Everything lives on your device and in the cloud storage you choose to link, so security is about the device, that storage, and the app code itself. Teams in Vdex for Organisations are different: their work is kept on Vdex's own server, sealed on the members' devices. They have [a section of their own](#teams-vdex-for-organisations) below; teams are off until the publisher turns them on.

## What protects your data

| Risk | What Vdex does |
|---|---|
| Someone picks up your unlocked phone or laptop | Every device has a PIN: Vdex asks for one before it can be used, and Change PIN… under Settings → Security sets a new one; add fingerprint / face unlock if your device offers it. Vdex locks when you leave it (straight away, or after 1, 5 or 15 minutes) and the 🔒 button locks it at once. |
| The device is stolen or its storage is copied | With a PIN set, the database and the cloud sign-ins are encrypted (AES-256-GCM) whenever Vdex is locked, in the background or closed. The PIN is never stored; a key derived from it (PBKDF2-SHA-256, 300,000 iterations) wraps the data key. Wrong PINs are rate-limited; you can choose to wipe after 10. |
| The device is lost or breaks | Link a cloud storage: it syncs continuously and writes a dated backup once a day (one per weekday, one per month). Export backups too; the encrypted kind takes a passphrase. Settings shows the age of the last off-device copy. |
| Kit is stolen | Equipment → Asset register exports serial numbers and values for the insurer and the police. |
| A malicious script or supply-chain change | A Content Security Policy limits where code can come from; the two run-time libraries are pinned with integrity hashes; the DOM is built from text, never from HTML strings with user data. |
| A forged sign-in return | Dropbox sign-in uses PKCE and a random state checked on return; Google and Microsoft use their own libraries' pop-ups. |

## What it does not protect

- The copy in your cloud storage is plain JSON, protected by that account. Use a strong password and two-factor sign-in there.
- The phone-to-laptop link trusts whoever scanned the code: pair only with your own devices.
- A short PIN can be brute-forced offline by someone who copied the device's storage. A PIN can be 4 to 20 digits and Vdex accepts any within that length, so a longer one, and the device's own lock, are what stand against that.
- Nothing in a browser can stop someone who controls the device at the operating-system level.

## Teams (Vdex for Organisations)

A team's records, chat messages, photos and files, the names and addresses in its member list, the team's name, device labels and the money pages are sealed on a device before they leave it (AES-256-GCM, with keys made by HKDF; devices sign with ECDSA and agree keys with ECDH, both on P-256). The keys stay on the members' devices, under the PIN's protection; the server never holds them. Every record, message and change to the member list is signed by the device that made it, and devices refuse a member list that was rolled back or split. The full design is `docs/organisations-design.md` (§3).

| Someone who | Can they read the team's work? | Can they change it unseen? |
|---|---|---|
| Runs the server (the publisher, or Cloudflare), or steals its storage | No, except as limit 2 below says while new devices are let in automatically (the default) | No: everything is signed, and a rolled-back or split history is refused |
| Is a member without a page | Not that page: they never get its key | No: readers check what the writer may write |
| Was a member and was removed | What they saw before. Nothing written after the keys were changed | See limit 4 |
| Was invited and never joined | Nothing | No |
| Knows only the team's id | Nothing, and can do nothing without a sign-in | No |
| Takes a locked device | Not through Vdex's lock screen; a copy of its storage is protected by the PIN's length and the device's own disk encryption. Remove a lost device from the team at once | No |

**What the server sees** is listed exactly in the organisation privacy notice (`org-privacy.html`): addresses scrambled with a keyed hash (and the admin's, and emails waiting to be sent, sealed with a key the server can open), the member list (who is in the team, their pages and devices), each sealed item's page, size class and time, who posted each chat message and when, counts, and billing dates. Sizes are rounded up to classes; times are not hidden.

**The stated limits.** These are true of the design, not bugs to repair later:

1. **The code comes from the website.** Encryption protects against the server's storage and whoever runs it reading the data. It does not protect against hostile code served by the publisher, or by someone who takes over the Cloudflare account. The desktop app, whose code ships in its installer, is the stronger case.
2. **Letting new devices in automatically (the default) trusts the server** that a device asking to join really signed in with the address it names, and that a joining device is given the team it was invited to. A hostile server could forge a join request under a member's name, have one open teammate's device let its own device in, and read the pages that person has until their keys next change; only the device that let it in shows a notice. It could also give a new member a team of its own making. **The join link closes all of this; "Approve each device myself", with the code read out, closes the first two.** Admin devices are never let in automatically, so admin rights and the admin's own pages are never exposed this way.
3. **A removed member keeps what they already saw.** New keys protect what is written afterwards.
4. **A removed member working with a hostile server** can still get an old-looking record or message accepted where no device holds a newer version of it. An honest server refuses it.
5. **A member's device is trusted while it is a member.** It can write nonsense into the pages it has; shape checks keep that from breaking other devices, and every write names who signed it.
6. **The server orders, and can hold back or delay**: it can withhold the newest records and messages from a device, or serve an older version to a device that has not seen a newer one. It cannot forge or alter a record or message, bring back an older version on a device that saw it replaced, or show two devices different member lists without the next record revealing it.
7. **Losing every admin device and the recovery key** loses admin rights and every page only the admin had, for good.
8. **What the server learns** is the list above: who, when, how big (in classes) and how often, never what.

## Reporting a problem

Open an issue on the repository, or, if the problem would put users at risk before a fix is out, email support@crowmade.app instead.
