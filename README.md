# yesdoc

Send your client a quote, proposal or booking as one link. They can choose options, check the total and sign. Both sides can download a sealed PDF and verify it independently.

[Try YesDoc](https://yesdoc.app/) · [How it works](docs/product.md) · [Hosting](docs/hosting.md) · [Pilot operations and recovery](docs/launch-checks.md)

## How it works

1. **Live before signing.** A document is a list of parts: text, priced lines, questions, fields and statements to tick. The reader picks options, changes allowed quantities, answers and fills in right where the document asks, and sees the total change. They can only change what the sender allows.
   When the sender revises, the page tells the reader what changed since they last looked and flags those spots. The same link serves the document as data (`/d/<id>/doc.json`) for the reader's own AI.
2. **Freeze before signing.** Tapping Sign locks the picks. The server works out the totals itself and freezes version N, with a fingerprint.
3. **Sign the PDF, not the web page.** Version N is drawn as a PDF, and that PDF is what the signer sees and signs.
4. **Confirm and sign.** A one-time signing code is tied to the version under review. A signer can choose to remember their confirmed email on a personal browser for 30 days. An eligible returning signer can sign without another code. They still review and sign the current version. An outdated signing page cannot authorize a newer version.
5. **Keep a sealed copy.** YesDoc seals the completed PDF with a signing certificate. Uploaded forms include signatures and entered values in the marked locations. A business can also record pages already signed in ink. That certificate identifies who recorded the paper signing.
6. **Approve changes separately.** After signing, the business proposes a change order on the same link. The existing agreement stands until everyone required signs the change. Each signed version keeps its own sealed PDF.
7. **Record a payment.** The business can issue an invoice and record money received elsewhere. The client sees the receipt and remaining balance on the agreement. The public demo simulates the payment.
8. **Written from ChatGPT or Claude.** The business's assistant connects at `/mcp` (Model Context Protocol): with accounts on, by signing in and pressing Allow; otherwise with `YESDOC_CONNECTOR_KEY`. It can check and propose documents, revisions and change orders, and read where each one stands. It sends only when its person says so: a person presses Send on a proposal, or tells their assistant to, and `send_document` then sends it once the assistant has read back who it goes to and what it comes to (the first send from an account confirms its email on the page).
9. **Logged and checkable.** Every step is a line in a hash-chained log. The log head is printed on each signature page. A public check page hashes a PDF in your browser.

## What yesdoc says, and what it does not

- The seal makes a file **tamper-evident**. A PDF reader may show an unknown issuer even if the file is intact. See the [cloud signing settings](apps/cloud/README.md) for certificate options.
- An emailed code shows the signer could open that inbox. It does not prove who they are.
- yesdoc does not say a document is "legally binding". That depends on where you are and what you are signing. Some documents, such as wills and land transfers, usually need ink.
- The log holds email and network addresses. If you host yesdoc, that is personal data and you are responsible for it.

## Layout

| Path | What | Licence |
| --- | --- | --- |
| `packages/core` | Freeze, PDF drawing, codes, seal, log, store | AGPL-3.0-only |
| `packages/schema` | The parts a document is made of, as a JSON schema, and a checker with plain errors | MIT |
| `packages/verify` | Checks a sealed PDF in the browser | MIT |
| `packages/yesdoc` | CLI and SDK to check, send and read agreements (`npx yesdoc`) | MIT |
| `apps/demo` | A small plain-HTML host: the business side, the signer's link and the check page | AGPL-3.0-only |
| `apps/cloud` | Stateless Convex + Vercel deployment with configurable signing providers | AGPL-3.0-only |

## Develop

Node 22.18 or newer runs the TypeScript directly.

```sh
npm ci
npm run typecheck
npm test
```

The PDF tests use Poppler tools including `pdfsig` and `pdftotext`. For browser coverage, use the Chromium setup in [CI](.github/workflows/test.yml) and check the skip count.

The seal key is made on first use at `~/.yesdoc/seal.pem`, outside the repo. Set `YESDOC_HOME` to keep it somewhere else.

## Try it

```sh
YESDOC_DEMO_SHOW_CODE=1 YESDOC_OPEN_SEND=1 npm run demo
```

Open [the local homepage](http://localhost:8787) and select **Preview contract** to explore the simulation. To rehearse a signing, choose **Send yourself one**. Use fictional details and an isolated host with no live mail settings. Download the signed PDF and open it on [the local check page](http://localhost:8787/check).

To try the sender's side, open [Start an agreement](http://localhost:8787/business/build) and sign in with the local business key. Use **Write a proposal** to enter sample client details and pricing, **Upload a PDF** to place fields, or **Open the sample** to preview a listing proposal. With the drafting assistant configured, **Describe the job** replaces the proposal form on this screen.

Demo mode shows codes on screen, and says on every page and signature page that it proves nothing. With a mailer set (below), codes and the signer's link go out by email instead, and the server refuses to start with neither.

| Setting | Meaning |
| --- | --- |
| `PORT` | Where to listen. Default 8787. |
| `YESDOC_PUBLIC_URL` | Where people reach the install, e.g. `https://sign.example.com`. Emailed links and the check address on signature pages start with it. |
| `YESDOC_BUSINESS_KEY` | What the business types to sign in, 12 characters or more. If unset, one is made up and printed at each start. |
| `YESDOC_ACCOUNTS` | Set to `1` for individual business accounts with email sign-in and OAuth connections to `/mcp`. Needs a mailer or demo mode. |
| `YESDOC_CONNECTOR_KEY` | Optional shared credential for the business connector at `/mcp`. Use at least 24 characters and keep it separate from the business key. Individual accounts can use OAuth without this key. |
| `YESDOC_SUPPORT_EMAIL` | Public contact address for support and policy questions. Use a monitored inbox. |
| `YESDOC_HOME` | Where the seal key and `yesdoc.sqlite` live. Default `~/.yesdoc`. |
| `YESDOC_SEALED_BY` | How signature pages name the install. |
| `YESDOC_TIMESTAMP_URL` | An RFC 3161 time-stamping service (for example `http://ts.ssl.com`), so each seal carries a trusted time. If it can't be reached, the seal goes on without one. |
| `YESDOC_OPEN_SEND=1` | Take a first send with no account at `POST /api/send`. The sender confirms it from their email before the signer hears anything. See `/agents.md` on a running install. |
| `YESDOC_TRUST_PROXY=1` | Behind one reverse proxy: take the signer's address from `X-Forwarded-For`. |

Keep the business key and private agreement links out of support tickets. Anyone holding an agreement link can read the terms and access its PDFs. Signing requires the applicable confirmation and a signature. The [public checker](https://yesdoc.app/check) verifies a PDF in the browser and uses a file fingerprint for the record lookup. The [fictional sample](https://yesdoc.app/check?sample=1) uses a demo certificate and has no live signing record.

## What happens next, after signing

A `schedule` part is a promise with dates. Once the document is signed, the link says where each step stands and which one is next: "Next: Balance, $2,660.00, due 2027-05-29 (in 179 days)."

- `service.obligations(docId)` derives current balances from the signed terms, dates, payments and refunds. The signed PDF stays as issued.
- A payment credits the named step. With a deposit plus a remaining balance, a fully paid deposit carries forward and the balance absorbs an approved price change. With explicit percentage installments such as 30/70, the new price is split by those percentages and the earlier payment is credited. A refund can reopen a balance.
- Any other step (a delivery, a walkthrough) is done when the business says so: `markStep` writes `step.done` to the log, the reader is emailed, and `reopenStep` takes it back.
- Both pages show the list, and `doc.json` carries it as `schedule`, so either side's assistant can answer "what is due next?".
- Not yet: reminders sent on their own as a date comes up.

## The reader's own assistant

Whoever is sent a document can have their own AI read it first. The assistant reads the document as data and leaves notes on the parts that need attention, each on the id of a part or line; the reader then sees those notes beside the parts as they read, and what was flagged once more at the signing step.

- An assistant needs no account. It uses the reader's connector at `/mcp/reader` (tools `read_agreement` and `leave_notes`) or one `POST /d/<id>/notes`, and gets back a private link for its person. A reader can also make that private link on the page and hand it to their assistant. `/agents.md` has the steps.
- Treat the private notes link like the agreement itself. Anyone with the notes link can see those notes. The business's ordinary agreement view, `doc.json`, the business connector and the sealed PDF omit them.
- The sender's words reach the assistant as data: fenced off, labelled, and after the rules. Wording that looks written to an AI is pointed out, so it ends up in a note instead of being obeyed.
- When the sender revises, a note on a part that changed says it was written before the change.

## The agreement inside the reader's chat

Where the reader's assistant draws MCP Apps (Claude, ChatGPT), `read_agreement` and `try_answers` on `/mcp/reader` come back with the agreement itself, drawn in the chat: packages side by side, questions, the totals and the payment schedule. The reader answers there, or says what they want and the assistant tries it; each answer goes to the server, which works out the same totals, shown parts and schedule as the live page.

- The first read is one step: the assistant reads, then leaves its notes, and that is what draws the agreement, with the notes beside the parts. The notes are meant to be few (none to four) and never a recap. Reading alone draws nothing.
- Answers made in the chat and the notes both follow to the page: the sign button opens the private notes link with the answers on it.
- A try keeps nothing. No version is frozen and nothing is logged; the sender sees nothing.
- The reader signs in the card, without leaving the chat: they tick the statements, press Sign here, type their name, draw their signature and enter a code emailed to them. The page is one press away for anyone who would rather sign there, and forms (uploaded PDFs) are still signed on the page.
- The assistant cannot sign, tick or accept. The card's buttons call tools marked for the card alone (`_meta.ui.visibility: ["app"]`). Each requires a pass the server sends to the card beside the drawn result (`_meta`). A tick lives in the card until the person signs. `try_answers` never takes one.
- The page in the chat is one self-contained file (`apps/demo/src/agreement-view.ts`): it loads nothing, and sets everything the sender wrote as text.

## Asking for a change

A signer can **Request a change** on the agreement. If needed, YesDoc sends an email code to verify the request. That code cannot sign the agreement. The sender sees the request. The shared record omits the private wording.

- Each signer can have one pending verified request. Signing pauses for that signer while the request is open. The signer can withdraw it. The sender can revise the terms, propose a change order after signing, or decline. The request itself never changes the price.
- The reader connector also supports suggestions through `write_out_change` and `ask_sender`. These unverified suggestions can appear in shared history and do not pause signing. Up to five can be pending. Keep private advice in `leave_notes`.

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

The core is AGPL-3.0-only. `packages/schema` and `packages/verify` are MIT. See [NOTICE](NOTICE) for code lifted from [SignuDoc](https://github.com/NYLLON-SOFTWARE/SignuDoc) under MIT.

Contributions need the [contributor agreement](CLA.md).

## For assistants

There is an Agent Skill in [`skills/yesdoc`](skills/yesdoc/SKILL.md) (every install serves its own at `/skill.md`), and example agreements for several kinds of business at `/examples.json`, written in [`apps/demo/src/examples.ts`](apps/demo/src/examples.ts).
