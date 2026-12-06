# yesdoc

Send your client a quote, proposal or booking as one link. They can choose options, check the total and sign. Both sides can download a sealed PDF and verify it independently.

[Try YesDoc](https://yesdoc.dev) · [How it works](docs/product.md) · [Hosting](docs/hosting.md)

## How it works

1. **Live before signing.** A document is a list of parts: text, priced lines, questions, fields and statements to tick. The reader picks options, changes allowed quantities, answers and fills in right where the document asks, and sees the total change. They can only change what the sender allows.
   When the sender revises, the page tells the reader what changed since they last looked and flags those spots. The same link serves the document as data (`/d/<id>/doc.json`) for the reader's own AI.
2. **Freeze before signing.** Tapping Sign locks the picks. The server works out the totals itself and freezes version N, with a fingerprint.
3. **Sign the PDF, not the web page.** Version N is drawn as a PDF, and that PDF is what the signer sees and signs.
4. **A one-time code first.** It goes to the address the sender set, and it is tied to version N.
5. **Sealed.** The pages the signer saw, unchanged, plus a signature page are sealed (PAdES baseline). Any change afterwards shows as a broken seal in a PDF reader.
6. **Changed only by a signed change order.** After signing, the business proposes a change on the same link. The reader sees what would change and the total they signed, and signs the change with a fresh code. Until they do, the signed version stands, and each signed version keeps its own sealed PDF.
7. **Invoiced and paid on the same link.** The business sends an invoice under the signed agreement and records the payment when it arrives. Each is its own sealed PDF, and the reader's page shows what is invoiced, received and owing. No money moves through yesdoc.
8. **Written from ChatGPT or Claude.** The business's assistant connects at `/mcp` (Model Context Protocol): with accounts on, by signing in and pressing Allow; otherwise with `YESDOC_CONNECTOR_KEY`. It can check and propose documents, revisions and change orders, and read where each one stands. It sends only when its person says so: a person presses Send on a proposal, or tells their assistant to, and `send_document` then sends it once the assistant has read back who it goes to and what it comes to (the first send from an account confirms its email on the page).
9. **Logged and checkable.** Every step is a line in a hash-chained log. The log head is printed on each signature page. A public check page hashes a PDF in your browser.

## What yesdoc says, and what it does not

- The seal makes a file **tamper-evident**. With the self-made certificate each install creates, a PDF reader shows the signer of the seal as unknown. For a seal Adobe shows as trusted, use a certificate from an authority on Adobe's trust list with the key in Cloud KMS: see `apps/cloud/README.md`.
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
| `apps/cloud` | Stateless Convex + Vercel deployment of the host, with Cloud KMS sealing | AGPL-3.0-only |

## Develop

Node 22.18 or newer runs the TypeScript directly.

```sh
npm ci
npm run typecheck
npm test
```

The seal tests use `pdfsig` (from poppler-utils) as an independent check.

The seal key is made on first use at `~/.yesdoc/seal.pem`, outside the repo. Set `YESDOC_HOME` to keep it somewhere else.

## Try it

```sh
YESDOC_DEMO_SHOW_CODE=1 YESDOC_OPEN_SEND=1 npm run demo
```

Open [the local homepage](http://localhost:8787) and choose **Send yourself one**. Enter a test address, open the sample agreement, choose the options and sign using the code shown on screen. Download the signed PDF and open it on [the local check page](http://localhost:8787/check).

To try the sender's side, open [Agreements](http://localhost:8787/business) and sign in with the business key printed at startup. Use **Write a proposal** to enter your own client details and pricing, or open the sample to preview a listing proposal.

Demo mode shows codes on screen, and says on every page and signature page that it proves nothing. With a mailer set (below), codes and the signer's link go out by email instead, and the server refuses to start with neither.

| Setting | Meaning |
| --- | --- |
| `PORT` | Where to listen. Default 8787. |
| `YESDOC_PUBLIC_URL` | Where people reach the install, e.g. `https://sign.example.com`. Emailed links and the check address on signature pages start with it. |
| `YESDOC_BUSINESS_KEY` | What the business types to sign in, 12 characters or more. If unset, one is made up and printed at each start. |
| `YESDOC_ACCOUNTS` | Set to `1` to let businesses sign in by a link emailed to them. Each sees only its own documents, and connects its own assistant at `/mcp` by signing in (OAuth). Needs a mailer, or demo mode. |
| `YESDOC_CONNECTOR_KEY` | What the business's assistant presents at `/mcp`, 24 characters or more, and not the business key. If unset, there is no connector. |
| `YESDOC_HOME` | Where the seal key and `yesdoc.sqlite` live. Default `~/.yesdoc`. |
| `YESDOC_SEALED_BY` | How signature pages name the install. |
| `YESDOC_TIMESTAMP_URL` | An RFC 3161 time-stamping service (for example `http://ts.ssl.com`), so each seal carries a trusted time. If it can't be reached, the seal goes on without one. |
| `YESDOC_OPEN_SEND=1` | Take a first send with no account at `POST /api/send`. The sender confirms it from their email before the signer hears anything. See `/agents.md` on a running install. |
| `YESDOC_TRUST_PROXY=1` | Behind one reverse proxy: take the signer's address from `X-Forwarded-For`. |

Who may do what: the business key opens creating, revising, the list and each document's log. A document's link (128 random bits) opens reading, picking, the sign step and the PDFs. Signing also needs the code sent to the address the business set. The check page is open to anyone and only ever answers "version N, sealed at time T".

## What happens next, after signing

A `schedule` part is a promise with dates. Once the document is signed, the link says where each step stands and which one is next: "Next: Balance, $2,660.00, due 2027-05-29 (in 179 days)."

- Nothing is stored for this. `service.obligations(docId)` works it out from the signed revision, the reader's answers, the day it was first signed, and today (`packages/core/src/obligations.ts`).
- Payment steps are settled by the payments the business records, in the order the steps are written. The business can invoice a step with one press.
- Any other step (a delivery, a walkthrough) is done when the business says so: `markStep` writes `step.done` to the log, the reader is emailed, and `reopenStep` takes it back.
- Both pages show the list, and `doc.json` carries it as `schedule`, so either side's assistant can answer "what is due next?".
- Not yet: reminders sent on their own as a date comes up.

## The reader's own assistant

Whoever is sent a document can have their own AI read it first. The assistant reads the document as data and leaves notes on the parts that need attention, each on the id of a part or line; the reader then sees those notes beside the parts as they read, and what was flagged once more at the signing step.

- An assistant needs no account. It uses the reader's connector at `/mcp/reader` (tools `read_agreement` and `leave_notes`) or one `POST /d/<id>/notes`, and gets back a private link for its person. A reader can also make that private link on the page and hand it to their assistant. `/agents.md` has the steps.
- Notes are the reader's alone. They are kept under a private key that only the reader's side holds. The business's pages, `doc.json`, the business's connector, the log and every sealed PDF never carry them, or any sign an assistant read the document.
- The sender's words reach the assistant as data: fenced off, labelled, and after the rules. Wording that looks written to an AI is pointed out, so it ends up in a note instead of being obeyed.
- When the sender revises, a note on a part that changed says it was written before the change.

## The agreement inside the reader's chat

Where the reader's assistant draws MCP Apps (Claude, ChatGPT), `read_agreement` and `try_answers` on `/mcp/reader` come back with the agreement itself, drawn in the chat: packages side by side, questions, the totals and the payment schedule. The reader answers there, or says what they want and the assistant tries it; each answer goes to the server, which works out the same totals, shown parts and schedule as the live page.

- The first read is one step: the assistant reads, then leaves its notes, and that is what draws the agreement, with the notes beside the parts. The notes are meant to be few (none to four) and never a recap. Reading alone draws nothing.
- Answers made in the chat and the notes both follow to the page: the sign button opens the private notes link with the answers on it.
- A try keeps nothing. No version is frozen and nothing is logged; the sender sees nothing.
- The reader signs in the card, without leaving the chat: they tick the statements, press Sign here, type their name, draw their signature and enter a code emailed to them. The page is one press away for anyone who would rather sign there, and forms (uploaded PDFs) are still signed on the page.
- The assistant cannot sign, tick or accept. The card's buttons call tools marked for the card alone (`_meta.ui.visibility: ["app"]`), and each needs a pass the server hands the card beside the drawn result (`_meta`), where hosts keep it from the model. A tick lives in the card until the person signs; `try_answers` never takes one. The emailed code is still what proves the person.
- The page in the chat is one self-contained file (`apps/demo/src/agreement-view.ts`): it loads nothing, and sets everything the sender wrote as text.

## Asking for a change

A reader who wants something different asks from the page, in words, optionally about one part or line. The business sees the ask on its page and answers it: with a revision (a change order once signed), or a reply in words. Every ask and answer is a line in the document's log, and a revision that makes an ask carries its number.

- The reader's assistant can write the change out as the whole document (`write_out_change` on `/mcp/reader`). `room(doc, wanted)` in `@yesdoc/schema` splits it: choices the sender already allows come back as a link with those answers made; the rest is kept by hash as a `change`. The assistant sends it with `ask_sender` only once its person says to (or the person presses Ask on the review link); questions go the same way as text alone. Asking binds no one, so it needs the person's word in chat, not a code; signing still does.
- When the ask came written out, the business makes it with one press ("Make this change"), and the reader reads and signs the new revision as usual.
- An ask can't change who the document is from, to or signed by. Five can wait at once.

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
