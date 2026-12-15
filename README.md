# YesDoc

Send a quote, proposal or booking as one link. Your client can choose options, check the total and sign. If the job changes, get the extra work approved on that same link. Both sides keep a sealed PDF of each signed version.

[How YesDoc works](docs/product.md) · [Try the free example](https://yesdoc.app/contractors#try) · [Signing and verification](https://yesdoc.app/trust) · [Pricing](https://yesdoc.app/pricing)

## Free pilot on yesdoc.app

Dayshift Studio runs [YesDoc](https://yesdoc.app/) for contractors, photographers and other service businesses. [Join the free pilot](https://yesdoc.app/pilot) to send agreements. Clients sign free. No card is required and there are no automatic charges. Choosing a proposed plan records interest without starting a subscription.

**Collect payment as usual.** Set a payment schedule or issue invoices for signed work without a priced schedule. Record payments and refunds after they happen elsewhere. When you record a deposit, the client sees a receipt and the balance. YesDoc does not process payments.

## How it works

1. **Review the choices.** An agreement can include options, quantities, prices, questions, fields and required acknowledgements. The client sees the total update as they choose. Revisions flag what changed. The shared record is also available as JSON at `/d/<id>/doc.json`.
2. **Freeze the version.** The server calculates the total, locks the answers and gives the version a fingerprint. The signer reviews the PDF for that version.
3. **Confirm and sign.** The signing code applies to the version under review. A signer can let a personal browser remember their email confirmation for up to 30 days. Even on that browser, each version needs its own review and signature.
4. **Seal the copy.** YesDoc seals the completed PDF with a signing certificate. Uploaded forms include signatures and values in the marked locations. Each log entry includes the previous entry’s fingerprint. The certificate records the log fingerprint just before signing.
5. **Approve changes separately.** The existing agreement stands until everyone required signs the change order. The original PDF stays available and the new signed version gets its own PDF.

## Sign a PDF someone sent you

[Sign it myself](https://yesdoc.app/business/upload?self=1) lets you place fields on the original pages, review them, sign and download your own copy. You choose whether to send it back. Use the original invitation for a signing process that is already underway.

A verified account can also start with `upload_form` and `selfSign: true` from a connected assistant. Check for the tool and supported file inputs first. An authorized attachment can go straight to YesDoc. For local files, see the [private handoff instructions](https://yesdoc.app/agents.md). The user reviews and signs in YesDoc. A browser session alone does not connect an assistant.

## What the record shows

- Anyone with the agreement link can read the shared record, including payment details. Check recipients before sending. See [privacy](https://yesdoc.app/privacy).
- The seal makes a file **tamper-evident**. A PDF reader may show an unknown issuer even if the file is intact. See the [cloud signing settings](apps/cloud/README.md) for certificate options.
- An emailed code shows access to an inbox. It does not independently establish identity.
- Requirements for signing vary by document and location. Check any special requirements before sending. See the [terms of use](https://yesdoc.app/terms).
- If you host YesDoc, you are responsible for personal data in the log, including email and network addresses.

## Layout

For developers, see [self-hosting](docs/hosting.md) and [release and recovery checks](docs/launch-checks.md).

| Path | What | Licence |
| --- | --- | --- |
| `packages/core` | Freeze, PDF drawing, codes, seal, log, store | AGPL-3.0-only |
| `packages/schema` | The parts a document is made of, as a JSON schema, and a checker with plain errors | MIT |
| `packages/verify` | Checks a sealed PDF in the browser | MIT |
| `packages/yesdoc` | CLI and SDK to check, send and read agreements (`npx yesdoc`) | MIT |
| `apps/demo` | Web application for sending, signing and checking agreements | AGPL-3.0-only |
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

## Try it locally

The following settings apply to your own installation. Use fictional data and an isolated host with no live mail settings.

```sh
YESDOC_DEMO_SHOW_CODE=1 YESDOC_OPEN_SEND=1 npm run demo
```

Open [the local homepage](http://localhost:8787) and select **Preview contract** to explore the simulation. To rehearse a signing, choose **Send yourself one**. Download the signed PDF and open it on [the local check page](http://localhost:8787/check).

To try the sender's side, open [Start an agreement](http://localhost:8787/business/build) and sign in with the local business key. Use **Write a proposal** to enter sample client details and pricing, **Upload a PDF** to place fields, or **Open the sample** to preview a listing proposal. With the drafting assistant configured, **Describe the job** replaces the proposal form on this screen.

Local demo mode shows codes on screen and labels signatures as demonstrations. With a mailer configured, the server sends codes and links by email instead. It requires a mailer or explicit demo mode.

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

A `schedule` part lists payment dates or other milestones. Once the agreement is signed, both sides can see what is due next.

- `service.obligations(docId)` derives current balances from the signed terms, dates, payments and refunds. The signed PDF stays as issued.
- A payment credits the named step. With a deposit plus a remaining balance, a fully paid deposit carries forward and the balance absorbs an approved price change. With explicit percentage installments such as 30/70, the new price is split by those percentages and the earlier payment is credited. A refund can reopen a balance.
- Any other step (a delivery, a walkthrough) is done when the business says so: `markStep` writes `step.done` to the log, the reader is emailed, and `reopenStep` takes it back.
- Both pages show the list, and `doc.json` carries it as `schedule`, so either side's assistant can answer "what is due next?".
- The sender can email a reminder to eligible signers. A payment due date does not trigger an automatic reminder.

## Optional assistant connections

The business connector uses the Model Context Protocol at `/mcp`. With accounts enabled, sign in and approve the connection. A separate installation can configure `YESDOC_CONNECTOR_KEY` instead.

A connected assistant can check a draft, propose revisions or change orders and read status. A person can press **Send** on the review page. Where `send_document` is available, the assistant must read back the total and the signer, sender and CC addresses. It needs explicit approval before sending. An unconfirmed account completes its first send on the page. See the [hosted agent guide](https://yesdoc.app/agents.md).

For a six-month retainer, use six explicitly dated monthly installments and the total for all six months. The signed link shows the monthly payment history when the schedule has at least three consecutive equal payments with monthly labels. Record the money received as usual. No additional months or automatic charges are created.

For times left open on a signed job, a connected agent can register an approved delivery, visit or installation request with `enable_schedule`. The agent watches the authorized source and calls `offer_schedule` when the matching update arrives. The designated signer can confirm a time or ask for another one on the same agreement. The agent checks `get_document` for the answer. Use `cancel_schedule` to withdraw an unanswered request. The business handles the actual booking. Changes to signed commitments still require a change order.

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
