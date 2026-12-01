# yesdoc

**The living agreement for the agent economy.**

Send a link, not a PDF. A live document your customer can read, adjust and sign, sealed as a PDF anyone can verify.

> Early work. Nothing here is ready to use yet. See [docs/product.md](docs/product.md) for what it is and [docs/plan.md](docs/plan.md) for the build plan.

## How it works

1. **Live before signing.** The reader picks options, ticks extras, changes allowed quantities and sees the total change. They can only change what the sender allows.
2. **Freeze before signing.** Tapping Sign locks the picks. The server works out the totals itself and freezes version N, with a fingerprint.
3. **Sign the PDF, not the web page.** Version N is drawn as a PDF, and that PDF is what the signer sees and signs.
4. **A one-time code first.** It goes to the address the sender set, and it is tied to version N.
5. **Sealed.** The pages the signer saw, unchanged, plus a signature page are sealed (PAdES baseline). Any change afterwards shows as a broken seal in a PDF reader.
6. **Logged and checkable.** Every step is a line in a hash-chained log. The log head is printed on each signature page. A public check page hashes a PDF in your browser.

## What yesdoc says, and what it does not

- The seal makes a file **tamper-evident**. With the self-made certificate each install creates, a PDF reader shows the signer of the seal as unknown. That is expected.
- An emailed code shows the signer could open that inbox. It does not prove who they are.
- yesdoc does not say a document is "legally binding". That depends on where you are and what you are signing. Some documents, such as wills and land transfers, usually need ink.
- The log holds email and network addresses. If you host yesdoc, that is personal data and you are responsible for it.

## Layout

| Path | What | Licence |
| --- | --- | --- |
| `packages/core` | Freeze, PDF drawing, codes, seal, log, store | AGPL-3.0-only |
| `packages/verify` | Checks a sealed PDF in the browser | MIT |
| `apps/demo` | A small server to try it (not built yet) | AGPL-3.0-only |

## Develop

Node 22.18 or newer runs the TypeScript directly.

```sh
npm install
npm test
```

The seal tests use `pdfsig` (from poppler-utils) as an independent check.

The seal key is made on first use at `~/.yesdoc/seal.pem`, outside the repo. Set `YESDOC_HOME` to keep it somewhere else.

## Sending codes

Codes go out by email. Set where they come from, and one way to send:

```sh
YESDOC_MAIL_FROM="Northwind Plumbing <sign@example.com>"
YESDOC_SMTP_URL="smtp://user:pass@smtp.example.com:587"   # any mail service
# or
YESDOC_RESEND_API_KEY="re_..."                            # Resend, over HTTPS
```

`codeSenderFromEnv()` in `@yesdoc/core` turns these into the sender the signing service takes. For your own mail or text service, implement `Mailer` or `CodeSender`. With `YESDOC_DEMO_SHOW_CODE=1` and no mailer, the code is shown on screen and every signature page says it proves nothing.

## Licence and contributing

The core is AGPL-3.0-only and `packages/verify` is MIT. See [NOTICE](NOTICE) for code lifted from [SignuDoc](https://github.com/NYLLON-SOFTWARE/SignuDoc) under MIT.

Contributions need the [contributor agreement](CLA.md).
