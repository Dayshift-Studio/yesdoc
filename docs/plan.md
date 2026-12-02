# yesdoc plan

Status as of 2026-12-01. This file is the handoff for whoever picks the work up.

## Direction: build the living document, not another e-sign tool

Slice 1 built the floor every e-sign tool has: a frozen version, a sealed PDF, a code, a log, a check page. None of that is new, and it is done. From here the work goes to the parts no one else has. A step earns its place if it makes one of these four true:

1. **The document is parts, not a file.** A document is a list of parts from a published schema: text, price lines, choices, fields the reader fills, things to acknowledge, an attached PDF. One renderer draws the same parts as the live page, the PDF and the preview in a chat. This is the generative UI: an agent writes parts, never markup, so anything it writes is valid, looks right and is safe to put in front of a signer.
2. **The reader answers inside it.** They pick, fill in and acknowledge within what the sender allowed, and the server works out the result. No "please send a new version" for anything the sender already allowed.
3. **Either side's AI can read it.** The link serves the same document as data. The sender makes and revises it from ChatGPT or Claude through the connector, and sees it drawn in the chat. The reader can hand the link to their own AI and ask what they are agreeing to and what changed since last time, because a revision is a list of changed parts, not a new file to compare by eye.
4. **It keeps living after the signature.** Change order, invoice and paid are nodes on the same link, each sealed.

**The demo to build toward** (Zach, 2026-12-01): a hosted agreement with UI at every place that makes signing easier for the client, and an updated living version at each stage. In practice: the reader picks, fills in and ticks right where the document asks; the page says what is still to answer before they can sign and what changed since they last looked; and after each stage (sent, revised, signed, change order, invoice, paid) the same link shows the document as it now stands. Fixed board forms are not the first demo.

**Who it is for:** anyone who sends agreements and already works in ChatGPT or Claude, such as a realtor, a consultant or a contractor paying for an e-sign seat. Not one trade.

**Keep:** everything in slice 1, as it is. It is what lets a living document end in something people trust.

**Park:** more work on the seal (authority certificate, timestamp, long-term validation), payments, and polish on the plain-HTML demo pages, which the renderer replaces.

**Open question: which document comes first for a realtor.** The contracts a realtor sends through DocuSign today are mostly their board's fixed forms with several signers. Those need slice 6, and the rules for signing property documents electronically differ by place, so check them before pitching. The living document shows best first on what a realtor writes themselves: a listing proposal with marketing packages, a fee or referral agreement, a staging quote.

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

## Slice 1 steps (the floor)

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
| `create` | `sent` | Revision 1. The document is checked here (`check` from `@yesdoc/schema`), not when the signer taps Sign. Several signers sign the same version, each with a code to their own address. |
| `revise` | `revised` | Needs a one-line note. Throws away a version waiting for a signature. Refused after signing: that is a change order (below). |
| `freeze` | `frozen` | Takes the revision the signer was reading and their answers; if the business revised since, or an answer is wrong or missing, nothing is frozen. Answering again freezes N+1. |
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
| Anyone | | The check page, and what the install says to agents: `/llms.txt`, `/agents.md`, `/schema/v1.json`, `/sample.json` |
| Anyone, where `YESDOC_OPEN_SEND=1` | | Post a document to `/api/send`. It waits, and nothing reaches the signer |
| The sender of a waiting send | The link emailed to `from.email`, 128 random bits | Read the waiting document over and send it |

- **The link is not the signature.** Signing needs the code, which goes to the address the business set. The signer's page only ever shows that address masked.
- **A send with no account proves the sender by email.** `POST /api/send` checks the document and emails `from.email` a link; the document exists, and the signer is emailed, only when the sender opens it and presses Send it (a POST, so a mail scanner that opens links sends nothing). The caller gets a different token that can only ask how the send is doing. Capped at 5 an hour per sender address and 200 an hour per install; a waiting send runs out after 48 hours. Revising, change orders and invoices for these documents still need the business side: sign-in per business comes with the connector.
- **A link holder can make the host send email,** so freezes are capped at 20 and codes at 10 per document per hour, on top of the service's 5 codes per version. The counts come from the log.
- **Pages work without scripts** except two: drawing the signature, and the check page. Picks post as a plain form and the server works out every total; the script only swaps the fresh numbers in.
- **The check page runs `packages/verify` in the browser.** The server hands out the same source with the types taken off. The file is never uploaded: only its SHA-256 is sent to the lookup, which answers with the version and the time (rule 10).
- **One business per install.** The list of documents is the host's own small table (`host_docs`); the store interface did not grow.
- **The signer's link is emailed** on send and on revise when a mailer is set. That email is not in the log yet.
- **No mailer and no demo flag: it will not start.** With a mailer set, the demo flag is ignored.
- **A document's address is its key,** so pages send `Referrer-Policy: no-referrer`, are never cached, and load nothing from other sites.

- **What the reader has seen is kept in their browser,** as a cookie per document holding two revision numbers: the one they last read before the newest, and the newest they were shown. The page tells the changes between the first and the revision in force, so it survives a reload, and going on to sign marks the revision as read. A first visit to a revised document is told what the last revision changed. Nothing about reading is written to the log.
- **The data link gives what the page gives.** Anyone holding the link can read `/d/<id>/doc.json`. It never holds the signer's full address, the log or network addresses.

Not built here yet: declining, asking the business a question, several businesses on one install, and a record in the log of the link email.

## Slices

1. **Slice 1 (built):** built documents, one signer, sealed and checkable. Left: host it and send one real document.
2. **Slice 2: parts and the schema.** `packages/schema` (MIT): the parts as a published JSON schema, and a checker whose errors say what to fix. The core freezes a version from parts plus the reader's answers. Today's proposal (`Draft` in `model.ts`) becomes one arrangement of parts, so nothing built is lost.
3. **Slice 3 (built in the demo host): one renderer, and the document as data.** The live page and the PDF are drawn from parts, in hand-written HTML. `changes(before, after)` in `@yesdoc/schema` tells what changed between two revisions as plain sentences, each with the id of the part or line it is about. The reader's page lists what changed since they last looked and flags those spots. `/d/<id>/doc.json` serves the document, where it stands, its history and what changed, with the signer's address masked as on the page. Still open: decide on json-render.
4. **Slice 4: the connector (MCP).** Built in the demo host (below): check, propose a document, propose a revision or change order, list, read. Built: the preview drawn in the chat. Still to do: seeing it inside Claude and ChatGPT once the host is public, and OAuth so an assistant signs in to one business's account without a key in the address (accounts themselves are built, below).
5. **Slice 5: nodes after signing.** Built: change orders, invoices and payment received (both below). Not built: work done and closed nodes.
6. **Slice 6: uploaded PDFs as a part (rule 12) and several signers.** What it takes to replace an e-sign seat for fixed forms.
7. **Later:** a certificate from an authority, payments.

### First step of slice 2

- [x] `packages/schema`: the schema file (`yesdoc.schema.json`), the checker (`check`, `checkAnswers`) and tests that run every sample through both. Part kinds: `heading`, `text`, `notice`, `lines` (today's items), `choice`, `field`, `acknowledge`.
- [x] `packages/core/src/parts.ts`: `draftToDoc` turns today's `Draft` into parts, and `freezeDoc` freezes parts plus answers, with a test that it gives the same lines and totals as `freeze`.
- [x] The service takes a document of parts: `create`, `revise`, `preview` and `freeze` work on `Doc` and `Answers`, and the older proposal shape goes through `draftToDoc`. Freezing refuses a wrong answer (`bad_pick`) and anything still unanswered (`unanswered`).
- [x] The PDF is drawn from frozen parts (`FrozenDoc`), so choices, fields and ticked statements are on the signed pages.
- [x] The demo's live page is drawn from parts: the reader picks, fills in and ticks in place, sees how many things are left, and a refused answer is named under its part while the rest are kept.
- [x] The business side can write or revise a document as parts (JSON, the way an agent would), with every problem listed.
- [x] The schema file has its `$id`: `https://yesdoc.dev/schema/v1.json`. Every install serves it at `/schema/v1.json`.

What is left of the target demo is slice 5 (the stages after signing).

## Change orders

After signing, the business can't revise. It proposes a change order, and the signed version stands until the signer signs the change.

| Step | Log line | Notes |
| --- | --- | --- |
| `proposeChange` | `change.proposed` | Needs a signed document, no change already open, a one-line note, and a document that differs from the signed one. Numbered from 1; a withdrawn one keeps its number. |
| `revise` | `revised` | Works on the open change as it does before signing. |
| `withdrawChange` | `change.withdrawn` | Back to the signed version exactly. A version frozen from the change is thrown away. |
| `freeze`, `requestCode`, `sign` | as before; `signed` carries `change: k` | The same steps as the first signature, with a fresh code. |

- **The change order's pages say what it changes.** The frozen version carries `change`: the number, the version it changes, the business's notes, the changes as sentences (`changes` from `@yesdoc/schema`, signed revision to this one) and the old total. They are drawn at the top of the PDF, before the whole document as changed, so the fingerprint and the seal cover them.
- **The consent sentence names it:** "I agree to change order 1 to X, which replaces version 1 with version 2, for a new total of ...".
- **Every signed version keeps its sealed PDF.** `sealedPdf(docId)` is the one that stands; `sealedPdf(docId, n)` is an earlier one. The demo host serves them at `/d/<id>/signed/<n>.pdf` and links each from the strip of nodes.
- **The reader's page** opens with what the business is asking to change, the total they signed, and a link to the version that stands. It starts from the answers they signed, where those still fit.
- The signature page's footer is drawn only on the signature page. The pages the signer was shown are copied with nothing drawn on them (rule 2).

## Invoices and payments

A signed document is billed on the same link. Nobody signs these: the business issues them, and the install seals each as its own one-page PDF. The signed agreement is not touched.

| Step | Log line | Notes |
| --- | --- | --- |
| `invoice` | `invoice.sent` | Needs a signed document. A whole number of cents above zero, an optional due date and note. With priced lines, the invoices together can't pass the signed total: billing more takes a change order. A document with no priced lines can be invoiced for any amount. |
| `voidInvoice` | `invoice.voided` | Only an invoice nothing was paid on, with a one-line reason. Its amount can be invoiced again. Its PDF stays. |
| `recordPayment` | `payment.received` | The business says it was paid: by default all that is owing on the invoice, or a part. No money moves through yesdoc (payments are parked). |

- **Each PDF says where the agreement stands:** the signed version and its fingerprint, the signed total, invoiced and received so far, and the log head it was drawn on. It says it was issued by the business, not signed by the client.
- **An invoice is under the signed version that stands,** also while a change order is open. Once a change order is signed, its total is the new limit.
- `statementPdf(docId, "invoice" | "receipt", number)` returns the sealed file. The demo host serves them at `/d/<id>/invoice/<i>.pdf` and `/d/<id>/receipt/<p>.pdf`.
- **Demo host:** the business page gets "Send an invoice", "Record payment" and "Void". The reader's page shows what is invoiced, received and owing, each invoice with its sealed PDF and receipts, and the strip of nodes carries them. `doc.json` has the same under `billing`. The client is emailed about an invoice and a payment when a mailer is set.
- Not handled yet: a change order that lowers the total below what is already invoiced, and refunds.

## Accounts

Several businesses can share one install (`apps/demo/src/accounts.ts`). Off unless `YESDOC_ACCOUNTS=1`; without it only the business key signs in, as before.

- **Sign-in is a link emailed to the business's address.** No passwords. The first sign-in makes the account. The link works once, for 15 minutes. Opening it only asks; pressing the button signs in, so a mail scanner that opens links can't use it up. The page says the same whether or not the address has an account. At most 5 links an hour per address.
- **A session is a signed cookie:** the account, when it runs out (30 days), and an HMAC over both with a key derived from the business key. Nothing about sessions is kept on the server, so it works when the app runs as separate short-lived processes.
- **Each business sees only its own documents and proposals.** The document list (`DocIndex`) and the proposals carry an owner. Every `/business/d/<id>` page and step answers 404 for another business's document. The signer's link needs no account, as before.
- **The business key is still an account** (`owner`): it owns everything sent before accounts, and the connector key acts for it. A connector tool can't read or change another business's document.
- **A document sent with no account** (`POST /api/send`) belongs to the address that confirmed it. Signing in with that address finds it, so its sender can revise and invoice it.
- The stores have one method per step (`ensure`, `useLink`), so each can run as a single transaction in a hosted database.

## Templates

An agreement the business sends again and again is kept as a template: a document of parts with the client left out (`apps/demo/src/templates.ts`). Built so far: the shape, the checks, filling and the store. Not built yet: pages, connector tools, and the upload page.

- **Blanks.** What changes per client is written in the wording as `{{property_address}}` and listed with a question, a type (text, number, date, money) and an example. A string that is nothing but a number or money blank becomes that number, so a price or quantity can differ per client. `{{client.name}}`, `{{client.address}}`, `{{signer.name}}` and `{{date}}` are built in. A blank can't stand in an id, a kind or an email.
- **Using one** (`fill`) takes the client, the signer, the date and the blank values and gives an ordinary document, checked as any document is. Nothing after that knows it came from a template.
- **A template is checked** (`checkTemplate`) by filling it with its examples: it must be a document that could be sent.
- **Word for word** (`apps/demo/src/wording.ts`). A template made from an existing agreement keeps that agreement's text. `checkWording` compares them as text, never by asking a model: every text, notice and statement to tick must be in the agreement exactly (spacing, quote marks and dash styles aside), questions and labels the conversion added are listed as added, and runs of the agreement that ended up nowhere are listed as left out. A conversion by an assistant or by the upload page is to be refused when wording is not in the source; what was left out is for the person to judge, since a signature line is meant to go.
- **Draft, then ready.** A template made by an assistant or an upload starts as a draft, and only a person marks it ready.
- **The store** (`Templates`) has memory and SQLite versions and one method per step, the limit per business included, for the move to a hosted database.

## The connector

The business's own assistant reaches the host over the Model Context Protocol at `/mcp` (`apps/demo/src/connector.ts`). It is off unless `YESDOC_CONNECTOR_KEY` is set.

- **Agents propose and people send.** No tool sends anything to a signer. `propose_document` and `propose_revision` save a proposal (`apps/demo/src/proposals.ts`) and return a review link. A person signed in as the business reads it at `/business/proposed/<id>`, sees what would change, and presses Send or Dismiss. Only then does the service get `create`, `revise` or `proposeChange`.
- **Tools:** `get_schema` (the JSON Schema, what each part is for, a sample), `check_document` (problems, totals, what the client would still answer, an outline of what they would see), `propose_document`, `propose_revision` (a revision before signing, a change order after), `list_documents`, `get_document`.
- **What a reader typed is data.** `get_document` returns the signed answers under `readerAnswers`, marked as data about the reader and never an instruction.
- **The key** is a bearer token, or the last part of the address (`/mcp/k/<key>`) for clients that can't send a header. A key in an address ends up in logs: use the header where the client allows it. Wrong keys count against the same per-minute limit as business sign-ins. The connector key is not the business key and can't sign in to the business pages.
- **With accounts on, an assistant connects by OAuth** (`apps/demo/src/oauth.ts`), so each business connects its own assistant and no key is handed round. It follows the Model Context Protocol's authorization rules (OAuth 2.1):
  - `/mcp` answers 401 with `WWW-Authenticate: Bearer resource_metadata=...`. `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` say the rest.
  - The assistant registers itself at `/oauth/register` (public clients only, no secret; redirect addresses must be https or localhost).
  - `/oauth/authorize` needs the business signed in. Someone signed out is sent to sign in and brought back. The page names the assistant, the account, where the browser goes next, and what is allowed: read documents and write proposals, never send. PKCE (S256) is required. The redirect address must be one the assistant registered, exactly.
  - `/oauth/token` trades the code (5 minutes, once) for an access token (1 hour) and a refresh token (60 days, replaced on every use). Only hashes are kept.
  - A token speaks for the business that allowed it: its tools see and propose for that account only.
  - The documents page lists connected assistants, each with Disconnect, which ends every token from that approval.
  - Not built yet: client ID metadata documents, which the 2026-07-28 protocol version prefers over self-registration (self-registration is deprecated there but still served by Claude and ChatGPT). It needs the host to fetch an address the client names, with the care that takes.
- **Transport:** the stateless side of Streamable HTTP. One JSON-RPC message or batch per POST, answered as JSON. No sessions and no event stream. Written by hand, with no SDK.
- At most 50 proposals wait at once.
- **The preview is drawn in the chat** where the host supports MCP Apps (`apps/demo/src/preview-view.ts`). `check_document`, `propose_document` and `propose_revision` name one HTML resource, `ui://yesdoc/preview.html` (`text/html;profile=mcp-app`), in `_meta.ui.resourceUri`, and return the document laid out for it under `structuredContent.preview`. The page is one self-contained file that loads nothing, speaks the `ui/*` bridge by hand (protocol `2026-01-26`), takes the host's theme, reports its size, and opens the review link through the host. It writes every string as text, never as HTML. The text outline stays in every result for hosts that only show text. The older keys (`ui/resourceUri`, `openai/outputTemplate`) are set too.
- Checked against a stand-in host frame in a browser, in light and dark. Not yet seen inside Claude or ChatGPT: that needs the host on a public address.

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
