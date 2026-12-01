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
12. **Uploaded PDFs (slice 2):** never change the sender's file. Refuse encrypted or already-signed files. Set limits on size and pages. Draw values into page content, not form fields. Render with scripting off.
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
- [ ] One-time codes, with the demo mode fenced
- [x] Hash-chained log with atomic append (`packages/core/src/log.ts`)
- [ ] A service tying it together: create, freeze, start signing, sign, seal, check
- [x] `packages/verify`: hash a PDF in the browser, read the seal's byte range and digest, and check the seal's signature (RSA)
- [ ] Demo app: a live page with picks, the frozen PDF at the sign step, a code, a signature pad, the sealed download, and a check page
- [ ] The live page drawn with json-render (Apache-2.0, compatible with AGPL)
- [x] CI running the tests with `pdfsig` installed

Slice 2 is uploaded PDFs. Slice 3 is several signers and a certificate from an authority.
