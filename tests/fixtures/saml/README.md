# Sample SAML metadata for specs 450 and 452

Made up: no real company, directory or person. Each metadata file is modelled on what a kind of provider really gives.

| File | What it stands for |
|---|---|
| `okta.xml` | One line, `md:` prefixes, a certificate broken over lines, both ways to ask (POST first). |
| `entra.xml` | A byte order mark, no prefixes, a signature over the file and a second protocol's part, each with **another** certificate (`rsa-2055`), which must never be taken. |
| `adfs.xml` | An app's part and a provider's part in one file, an encryption certificate, and two signing ones while the old is being replaced. |
| `post-only.xml` | Asked by POST only, a certificate with no stated use, in CDATA, and an address with `&amp;` in it. |
| `app-only.xml` | An app's metadata: what an admin downloads by mistake. |
| `several.xml` | A list of two providers. |

`certs/` holds self-signed certificates named for their key or the year they run out. Their private keys were thrown away
when they were made; nothing is signed with them.
