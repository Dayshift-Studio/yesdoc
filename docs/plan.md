# yesdoc plan: slice 1

Status as of 2026-12-01. This file is the handoff for whoever picks the work up.

## Decisions

- **For anyone, not one trade.** It works with built pages, and later with uploaded PDFs.
- **Signers are set per document.** One signer, the customer then the sender, or several in order.
- **Open source from the start.** The core and the demo app are AGPL-3.0-only. `packages/verify` is MIT. A contributor agreement keeps all copyright with Dayshift Studio, so it can also offer a hosted version and use yesdoc in its own products.
- **Borrow from SignuDoc, don't fork it.** Only the seal is lifted (see NOTICE).

## Rules from the design review

1. **Freeze before signing.** The server builds version N from the picks and works out the totals itself. It never trusts a total sent by the page. The code and the signature are both tied to version N's fingerprint. Going back to change anything throws version N away.
2. **Sign the PDF, not the web page.** Version N is drawn as a PDF, and the sign step shows that PDF. The sealed file is those pages, unchanged, plus a signature page.
3. **Lift less.** Slice 1 uses only `pdf-seal.ts` and `der.ts`, with their tests. `pdf-incremental.ts` and `pdf-ltv.ts` wait until several signers or a certificate from an authority need them, and they get a second read first.
4. **An independent check.** `pdfsig` validates sealed output in the tests. Open one sealed sample in Adobe Reader by hand before the first release.
5. **The timestamp is off by default.** Turning it on sends a hash to a third-party service.
6. **No seal key in the repo.** Each install makes its own key on first run, outside the repo.
7. **Codes:** go to the address the sender set, stored hashed, expire in 10 minutes, 5 tries, used once, tied to one version. The certificate says "Confirmed by a code sent to j•••@example.com", never "identity verified". A shared access code is link protection, not proof of who signed.
8. **Demo code on screen:** off by default. It is on only with `YESDOC_DEMO_SHOW_CODE=1`, and then every page shows a banner and the signature page says it carries no proof of who signed.
9. **Anchor the log.** Print the log head on each signature page.
10. **The check page gives two answers.** The seal inside the PDF is the check that doesn't depend on the host. A match in the host's store only shows the host still agrees. It returns "version N, sealed at time T", never names or contents.
11. **Say only what is true:** "tamper-evident", "sealed by this install". Never "legally binding", and no PAdES level above what the independent check confirms.
12. **Uploaded PDFs (slice 4):** never change the sender's file. Refuse encrypted or already-signed files. Set limits on size and pages. Draw values into page content, not form fields. Render with scripting off.
13. **Payments stay out** of the open slices for now.

## Store interface (to build)

| Call | Purpose |
| --- | --- |
| `putVersion` / `getVersion` | A frozen version: number, canonical bytes, fingerprint. Never changed. |
| `appendEvent(docId, event, expectedHead)` | Adds a log line only if the head is still `expectedHead`. Must be atomic. |
| `readLog` / `logHead` | The log of a document, and its newest line. |
| `putBlob` / `getBlob` | PDFs keyed by SHA-256. |
| `createChallenge` / `consumeChallenge` | One-time codes. Consuming counts tries and succeeds once, in one step. Must be atomic. The store sees only the code's hash. |
| `recordSeal` / `findSealByHash` | For the check page. |

The reference store is SQLite (`node:sqlite`). The seal key has its own small interface (`SealKey`), so a host can keep it in a secret manager. By default the key is made on first use at `~/.yesdoc/seal.pem` (or `$YESDOC_HOME/seal.pem`), readable by its owner only, and refused if that folder is inside a git repository.

## Slice 1 steps

- [x] Fresh repo, licences, NOTICE, contributor agreement draft
- [x] Seal lifted from SignuDoc, its tests passing, with `pdfsig` as the independent check
- [x] Document model: picks checked against what the sender allowed, totals worked out, frozen version and fingerprint (`packages/core/src/model.ts`)
- [x] PDF drawing of a version, and a signature page after the shown pages (`packages/core/src/pdf.ts`)
- [x] Store interface and SQLite reference store (`packages/core/src/store.ts`, `store-sqlite.ts`)
- [x] Seal key made on first run, kept outside the repo (`packages/core/src/seal-key.ts`)
- [x] One-time codes, with the demo mode fenced (`packages/core/src/codes.ts`)
- [x] Hash-chained log with atomic append (`packages/core/src/log.ts`)
- [x] A service tying it together: create, revise, freeze, send a code, sign, seal, check (`packages/core/src/service.ts`)
- [x] A real mailer behind `CodeSender`, so codes reach an inbox outside demo mode (`packages/core/src/mailer.ts`)
- [x] `packages/verify`: hash a PDF in the browser, read the seal's byte range and digest, and check the seal's signature (RSA)
- [x] Demo app in plain HTML: a live page with picks, the frozen PDF at the sign step, a code, a signature pad, the sealed download, and a check page (`apps/demo`)
- [ ] Host it and send one real Dayshift Studio proposal. Open a sealed sample in Adobe Reader first (rule 4)
- [x] CI running the tests with `pdfsig` installed

## The signing service

The log is the only record of where a document stands. Each step reads the log, works out the state from it (`fold` in `service.ts`), and appends on top of the head it read, so a step never acts on a stale picture. Drafts are kept as blobs that the log names by hash, so the chain covers them too; the store needed no new table.

| Step | Log line | Notes |
| --- | --- | --- |
| `create` | `sent` | Revision 1. The draft is checked here, not when the signer taps Sign. One signer for now. |
| `revise` | `revised` | Needs a one-line note. Throws away a version waiting for a signature. Refused after signing (that is a change order). |
| `freeze` | `frozen` | Takes the revision the signer was reading; if the business revised since, nothing is frozen. Picking again freezes N+1. |
| `requestCode` | `code.sent`, then `code.unsent` if delivery failed | Tied to version N. At most 5 codes per version, and a failed delivery counts. The signer hears only that the code could not be sent; the reason stays in the log. |
| `sign` | `code.wrong` or `signed` | The `signed` line must follow the log head printed on the signature page; if anything was appended while sealing, nothing counts as signed. |
| `check` | | The seal in the file first, then whether this host still agrees: version and time only. |

The log names follow the node kinds in `docs/product.md` (sent, revised, signed), so later kinds (change order, invoice, paid) add lines without a migration. Who may call which step is the host's call: the service does not check it.

## The demo host

`apps/demo` is a plain Node server with hand-written HTML: no framework and no build step. `npm run demo` starts it. It is the first host of the service, so it is where "who may call which step" is settled:

| Who | How they are known | What they may do |
| --- | --- | --- |
| The business | The business key (`YESDOC_BUSINESS_KEY`), kept as a cookie | Create, revise, list documents, read a document's log, email the link again |
| A link holder | The document's address, `/d/<id>`, 128 random bits | Read the draft in force, preview picks, freeze, ask for a code, sign, download the version PDFs and the sealed PDF |
| Anyone | | The check page |

- **The link is not the signature.** Signing needs the code, which goes to the address the business set. The signer's page only ever shows that address masked.
- **A link holder can make the host send email,** so freezes are capped at 20 and codes at 10 per document per hour, on top of the service's 5 codes per version. The counts come from the log.
- **Pages work without scripts** except two: drawing the signature, and the check page. Picks post as a plain form and the server works out every total; the script only swaps the fresh numbers in.
- **The check page runs `packages/verify` in the browser.** The server hands out the same source with the types taken off. The file is never uploaded: only its SHA-256 is sent to the lookup, which answers with the version and the time (rule 10).
- **One business per install.** The list of documents is the host's own small table (`host_docs`); the store interface did not grow.
- **The signer's link is emailed** on send and on revise when a mailer is set. That email is not in the log yet.
- **No mailer and no demo flag: it will not start.** With a mailer set, the demo flag is ignored.
- **A document's address is its key,** so pages send `Referrer-Policy: no-referrer`, are never cached, and load nothing from other sites.

Not built here yet: declining, asking the business a question, several businesses on one install, and a record in the log of the link email.

## Slices after this one

1. **Slice 1 (this one):** built documents, one signer, sealed and checkable.
2. **Slice 2: the agent surface.** The document parts as a published JSON schema, the API and a connector (MCP), plain errors. It comes before uploaded PDFs because agents are the headline, and live picks only work on structured documents anyway. Decide on json-render once the schema is published.
3. **Slice 3: nodes after signing.** Change orders the client initials, invoices, payment received.
4. **Slice 4: uploaded PDFs** (rule 12).
5. **Slice 5: several signers** and a certificate from an authority.

## The mailer

`CodeSender` is what the service calls. `mailCodeSender(mailer, { from })` writes the code email and hands it to a `Mailer`, which delivers one plain email. Two mailers are built in, and a host can write its own in a few lines.

| Setting | Meaning |
| --- | --- |
| `YESDOC_MAIL_FROM` | The address codes come from, e.g. `Northwind Plumbing <sign@example.com>`. Needed with either mailer. |
| `YESDOC_SMTP_URL` | `smtp://user:pass@host:587` (STARTTLS) or `smtps://user:pass@host:465`. Works with any mail service. |
| `YESDOC_RESEND_API_KEY` | Sends through Resend's HTTP API, for hosts that block SMTP ports. |
| `YESDOC_MAIL` | `smtp` or `resend`. Only needed when both of the above are set. |

`codeSenderFromEnv()` reads these and throws at startup if they are wrong. It returns nothing when no mailer is set, so the host decides whether to fall back to demo mode or refuse to start.

- **Encrypted or not at all.** `smtp://` insists on STARTTLS. Only a server on localhost, such as a mail catcher, may be plain.
- **No "print the code to the log" setting.** A code nobody received must never reach a signature page as "a code sent to j•••@example.com". On-screen codes stay the fenced demo mode (rule 8). Tests use `memoryMailer()`, which the environment can't select.
- **The email holds no link.** The code is typed by the signer, never clicked.
- **A delivery gets 15 seconds**, then it counts as failed.
