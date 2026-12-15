# YesDoc pilot release checks

Use fictional agreements and an isolated mail sink for rehearsals. Never repoint a real signing link at a demo. Keep production changes within the approved release scope.

For a misdirected link, contested signature, privacy request or incident, use [Privacy and signer support](privacy-operations.md).

For the [Stripe deposit rehearsal](stripe-sandbox.md), use a separate test account and fictional jobs. Keep `YESDOC_STRIPE_SANDBOX` unset on production.

## Releasing an existing installation

1. From `apps/cloud`, inspect the public domain with `vercel inspect <domain>` and match its deployment ID in `vercel list yesdoc --format=json`. Save the live deployment ID and source revision. Compare the release with GitHub main and the candidate, including provider changes. Verify the exact source commit is recoverable from an approved remote or protected backup. A manual deployment can run code that exists only in a local checkout.
2. Build and check the candidate from the repo root. The commands below use the same output as CI. Use a clean checkout of the candidate with the intended Vercel project linked in `apps/cloud`. Do not include local keys, prototype files or customer documents.

   ```sh
   npm run build --workspace @yesdoc/cloud
   npm run check:build
   ```

3. Verify that the linked Convex project matches the target environment. From `apps/cloud`, `npx convex function-spec --prod` reads the production function list. This release needs `store.js:recordDelivery` and `store.js:getDelivery`. If missing, include the additive schema and functions in the authorized backend rollout first. Check the function list again. Preserve existing store and seal keys.
4. After the staging rehearsal and release decision, stage the tested build from `apps/cloud` with `vercel deploy --prebuilt --prod --skip-domain`. This uploads production code. It can access production services even before promotion. Use only read-only checks there. Verify the staged deployment ID, project, environment, routing, homepage and sign-in. Promote that same deployment with `vercel promote <deployment-url>` when cleared.
5. Confirm the domain points to the promoted ID. Run `npm run check:public -- https://yesdoc.app` from the root and inspect runtime errors. For a web regression, follow the rollback compatibility checks below before restoring a previous deployment. Check domain assignment before a subsequent release. See the data recovery notes below.

## Before inviting a customer

- [ ] Record the commit and deployed configuration names. Run `npm ci`, `npm run typecheck`, `npm test` with the CI Chromium setup and the two build commands above. Check skip counts.
- [ ] Rehearse Form Studio with a representative authorized form. Confirm each recipient, signing order, CC and unassigned spot. Check the ends of long conditions in the PDF. Start another client with a fresh file and confirm no prior text, contacts or source PDF carry over. Matching page sizes cannot prove that a form's wording or field locations are identical.
- [ ] Check existing refunds before enabling payment follow-up. Returning money reduces credit and can reopen a balance. A price reduction needs an agreed change. Verify the remaining amount, any overpayment, signed terms and earlier receipts. Confirm provider settings for SMS and certificate signing separately. Local tests use synthetic services.
- [ ] Back up the current data and prove a restore in an isolated environment. Follow the drill below. Preserve the existing issuer and key arrangements.
- [ ] Ship the optional Convex field and delivery functions before enabling the new web bundle. Exercise the full flow with test credentials on staging. A SQLite install creates delivery metadata on normal startup.
- [ ] Check the demo-mode banner is absent on the production candidate. Confirm delivery, code expiry, two signers, revised terms, failed invitation recovery, deposit, both directions of a price change and downloaded PDFs. Confirm a new signature is required for each real change. Verify the original and revised PDFs independently and check how the certificate appears in Acrobat.
- [ ] Check iPhone Safari, Android Chrome, keyboard-only navigation, reduced motion, small screens and a slow connection. Confirm the quote comparison stays private. Check the preview, signed copy and live balance agree to the cent.
- [ ] Complete the independent review below. Require a named owner and written disposition for findings before expansion. Review the wording of privacy, consent and the pricing experiment with the business.
- [ ] Enable alert routing, rehearse a failure and confirm someone receives it. Only then approve the first contractor sessions.

## Pilot operations

The homepage simulation runs before any email prompt. Try `/contractors#change`, `/agencies` and `/photographers`. The demo simulates signatures, payments and change approvals. Use the separate signing rehearsal above to validate real records.

- **Registration.** On `/pricing`, Solo and Business link to `/pilot?plan=solo` and `/pilot?plan=business`. Test both routes. The plan records interest. The planned CAD prices do not create a subscription, start a billing period or authorize a charge.
- **Capacity.** The first 25 distinct verified accounts to join enter the first group. Later accounts join the waitlist and can still draft. Returning accounts keep their original entry. The limit governs onboarding and does not enforce sending quotas.
- **Follow-up.** The installation owner can view `/business/pilots` in an owner session. Keep the emails private. Check the roster for new signups, arrange the promised feedback follow-up and contact waitlisted users when places open. There is no automatic promotion. Do not edit past signup events to move someone between groups.
- **Pausing intake.** On the hosted site, set `YESDOC_PILOT=off` and redeploy the compatible release. Verify the registration links are gone and the public form and owner roster are unavailable. The records remain. Existing accounts, sending and signing stay active. Pausing the pilot alone cannot contain a signing or delivery incident. To resume, restore the previous pilot setting, redeploy and verify both plans and the roster counts.

## Public checks and alerts

```sh
npm run check:public -- http://127.0.0.1:8787 --demo
npm run check:public -- https://yesdoc.app
```

Run from the repository root at the deployed revision. The checks use public GET requests and compare the live sample PDF and share image with local files. Production checks also expect both pilot forms, a support email and no demo banner. The checks do not send email, create an account or exercise a real signature.

For scheduled checks, verify the default branch contains [the workflow](../.github/workflows/public-check.yml), [the checker](../tools/check-public.mjs) and matching assets. Set the repository variable `YESDOC_MONITOR_URL` to the approved public origin. The production check exercises the seal index with a synthetic all-zero hash. This catches a broken database connection even if the homepage loads. The compiled local test uses a disconnected store and skips that lookup.

1. Request a normal run from Actions. Confirm the public job actually ran and every check passed. Confirm a separate scheduled run. The schedule requests a run every 15 minutes. Investigate silence lasting 90 minutes, disabled workflows and skipped jobs.
2. Confirm the on-call operator has GitHub Actions failure notifications enabled. To rehearse, run the workflow manually with `alert_drill` checked. Only that run targets a closed loopback port and fails intentionally. Leave the production variable alone. Confirm the operator received the drill notification and record the channel, time and run link privately. A failed job alone does not establish delivery.
3. Immediately dispatch a normal run to confirm recovery. Monitor scheduling independently of the workflow. During an incident check the failed routes and public origin first. Never post request bodies, emails, private links or credentials in the public repository.

During an intentional pilot pause, expect the pricing and pilot form checks to fail. Keep checking every other route and confirm the expected failures clear when registration resumes. Never use `--demo` against production.

| Signal | Response |
|---|---|
| Any incorrect total, changed historical version, disclosure or verification failure | Stop new invitations. Preserve logs and original bytes. Identify affected records privately. Recheck the original version and payment history before resuming. |
| Two consecutive failed public checks or repeated `yesdoc.request.failed` events | Check the affected service and build. Apply the [rollback compatibility rules](#rollback-compatibility) before any restore. Verify access to existing test links and repeat the checks. |
| Any `yesdoc.delivery.*_failed` event | Check provider acceptance and the sender’s agreement screen. Resolve the first failed invite promptly. Check spam filtering and address with the owner. A network error can occur after provider acceptance. Only retry if needed. |
| `yesdoc.delivery.write_failed` or `read_failed` | Verify the host metadata schema and operator access. Reconcile against provider history privately before retrying. Treat reporting for that period as incomplete. |
| `yesdoc.record.read_failed` or a restore check exits 2 | Stop expansion. Use a separate restore of the previous known-good backup and compare counts. Escalate to the storage owner. |

**Invitation recovery** — The sender opens the existing agreement and checks the named recipients. **Retry failed emails** uses the current revision and eligible signers. A sequential second retry after success sends nothing. Avoid concurrent retries. Signed-copy, account-code and invoice notifications are separate. Confirm their status with the provider and reopen the existing signing record, receipt or sign-in flow. Never recreate an agreement or record another payment to recover an email.

## Rollback compatibility

Keep the additive delivery field and functions in place. Preserve every version, seal and receipt.

- Before routing public traffic to a release, keep the last verified deployment available. Use `vercel rollback <previous-deployment-url>` only when the previous build can read all the stored events and preserve signer privacy. Then check the domain and public pages again.
- Once verified change requests are enabled, treat `714335b` and earlier releases as incompatible. Those readers can disclose a private request on a shared record and reopen a withdrawn request. Use a forward fix that retains the current event reader, redaction, signing holds, payment handling and version checks. For a request intake failure, pause new requests in the page and submission handler, including confirmations already in progress. Preserve withdrawals, sender decisions and access to signed copies.
- If billing or revision pricing fails, pause affected changes and collections until a verified fix is available. Software updates cannot repair a previously issued PDF. Preserve the original and handle corrections as explicitly reviewed changes.

## Pilot reporting

Use the private roster for individual follow-up. The operator report separates the first group of verified pilots from site-wide agreement activity and retention.

```sh
npm run report:pilot -- --sqlite /path/to/yesdoc.sqlite --alert
npm run report:pilot -- --cloud --alert
```

Use one source per invocation. The cloud command uses the existing operator environment for `CONVEX_URL` and `YESDOC_STORE_KEY`. Do not put these values in command arguments, GitHub logs, support tickets or the web app. The report runs locally with query access and outputs only aggregates. Exit 1 means an unresolved invite is flagged, 2 indicates a failed report. A hard limit of 1,000 indexed agreements prevents a truncated cohort. Replace the pilot scan with paginated aggregation before approaching that size.

Read `pilotActivation` as counts of distinct businesses. `firstGroup` includes people who joined and never sent anything. Waitlisted accounts are counted separately. These observations use existing records. They do not measure page visits or establish why someone stopped.

- Before the first indexed job, `awaitingReviewOnly` indicates a waiting proposal created since joining. Otherwise `draftStartedOnly` counts accounts with a draft created since joining, including empty drafts. Null means the indexes could not be checked.
- `sent` means a first recorded external mail acceptance on a job since joining. `sentWithin5Minutes` measures this from verification. `sentAgain` requires another distinct job. Reminder and change emails on the same job do not qualify.
- `reachedSigning` and `requestedCode` count accounts with a frozen version or a code request after that acceptance. They include superseded attempts. A code request can fail and returning signers can skip codes. `signed` requires a standing agreement with an external signer. These milestones can come from different jobs.
- `signedWithoutRecordedInvite` counts new jobs with an external signature but no recorded invitation acceptance, once per business. This could include a manually shared link. It can overlap `signed` across jobs. Never add these counts to estimate unique customers.

The following measures cover the whole installation.

- `retention` counts identifiable accounts with at least one provider-accepted external agreement invitation. The anonymous shared key is excluded. Mature accounts get a full 30 days. The early-repeat count is separate. A null rate means there is no mature cohort.
- `externalInvites` counts documents, including partially successful invitations. This tracks provider acceptance. It cannot confirm inbox delivery, customer identity, human intent or who entered the draft. Exclude internal dry runs from the pilot host and reconcile voluntary sends against the private scorecard.
- `signed / externalInvites`, `asked / externalInvites`, `changeSigned / changeProposed` and `selectedExtras / offeredExtras` are document ratios. Extras describe the current signed version. Return tracking is a single flag when a previously seen anonymous browser revisits at least 24 hours after signing. It misses some visits and can include a forwarded browser. It is never proof of signer activity.
- Historical agreements without delivery metadata and links shared manually have unknown delivery status. No backfill is inferred. The app records no comparison text, chat content, email bodies or reader identity in this delivery record.

## Restore drill

Run `node --no-warnings --test apps/cloud/test/restore-drill.test.ts` for the fictional disk rehearsal. It checks two owners, the pilot register, issuer, agreement, deposit receipt and intentionally damaged copies.

For a hosted backup, create a restricted directory outside the checkout on a trusted machine. Set a private file creation mask (`umask 077`). From `apps/cloud`, confirm the target with `../../node_modules/.bin/convex function-spec --prod`. Export with `../../node_modules/.bin/convex export --prod --include-file-storage --path "$PRIVATE_DIR/snapshot.zip"`. For a historical backup use an approved existing ZIP. With the matching code and dependencies installed, run from the repository root:

```sh
python3 -B tools/rehearse-convex.py "$PRIVATE_DIR/snapshot.zip" --backend "$CONVEX_LOCAL_BACKEND"
```

Supply a trusted absolute path to the Convex local backend executable. The helper starts a new loopback deployment without production settings, imports once, re-exports, compares every row and attachment, verifies blob hashes and the pilot register, then runs the agreement report. It discards the scratch deployment. The original ZIP remains private to the operator. Remove the temporary download after confirming protected backup coverage. Never import into the live service or a shared development environment. The test does not recover the production signing key or third-party configuration.

1. In the source environment, record snapshot time, expected agreement and sealed-file counts, pilot and waitlist counts, and a known synthetic document’s version, certificate fingerprint and receipt digest in a restricted recovery log. Keep key recovery separate from data recovery.
2. For the hosted service, restore a full backup to an isolated Convex deployment. Check the target deployment name and disable outbound mail, payment integrations and signing. For a disk host, restore a consistent SQLite online backup and the original protected key material into a separate environment. Never let a fresh key be silently generated during a restore.
3. Set the operator environment to the restored copy only. Run one of the following.

```sh
npm run report:pilot -- --cloud --verify-restore
npm run report:pilot -- --sqlite /path/to/restored/yesdoc.sqlite --verify-restore
```

4. Compare the printed counts with the source inventory. The command checks indexed log chains, historical version fingerprints, referenced files and PDF seals against the stored seal index. An empty archive or no sealed sample fails. Validate account ownership, unindexed records, attachments, forms, sender branding and key access separately. Compare first-group and waitlist counts with the source snapshot. The pilot register lives in a separate log outside the agreement scan. A complete missing document cannot be detected without the external inventory.
5. Reopen the known sample, compare its totals, PDF hash and issuer fingerprint to the source. Verify access boundaries with two synthetic accounts. Record snapshot age, restore duration, missing records, operator and date. Run again after storage or key changes and once a month during the pilot. Escalate missing data before resuming sends.

## Independent review brief

Ask an independent application security reviewer for an architecture and source review of this commit and a review of controls in an isolated staging deployment with synthetic accounts. Cover owner isolation, assistant scopes, link privacy, one-time codes and consent, signed-version immutability, payment reconciliation, file retention, recovery and operational logs. Keep customer data and production secrets out of the review environment. Request a written scope, severity, remediation owners and follow-up verification. A passing internal test suite cannot supply independent sign-off.

## Trades and bookkeeping

- Check [bookkeeping exports](bookkeeping-exports.md) with the bookkeeper and use the [Alberta review checklist](alberta-contractor-review.md) for covered jobs. The quote starters are editable examples. They do not include a prescribed cancellation notice or establish legal compliance.
- In Bookkeeping, save a fictional tax profile. Create a trade quote with two signers. Check registration, dates, order, initial signature, handoff status and the second signature. Confirm a $2,100 job with $525 received and a $420 approved extra has $1,995 left. Check that archived PDF hashes match the issued versions. An unsigned change must leave the original in force.
- On another signed job invoice two instalments, void an unpaid invoice and collect the rest. Check the invoice number, sealed tax allocation, monthly activity, trust returns and any unallocated historical refunds. Never add invoice and payment tax as separate liabilities. Never infer receipt from email provider acceptance.
- There is no Convex schema change. The application uses existing log operations for account settings, reserved invoice numbers and private copy status. Include these registers in protected backups. Check the latest reservation after a restore. Verify no number was reused, including voids. Failed seals can leave unused numbers.
- After a new invoice or mixed payment, keep the new accounting protections in service. For a regression, stop affected billing actions or forward-fix. A previous build can read the earlier records but would resume per-job numbering and omit safeguards on collections, trust refunds and copy history. Do not regenerate or overwrite issued copies.

## Email and phone rehearsal

Use fictional recipients and a local mail sink for these checks. Keep the test receipts and the old signed PDF for comparison. For a controlled inbox trial, use only approved test addresses. Record the mail client, screen width, delivery time and result without copying private links or codes into reports.

1. Request a pilot code twice, enter the latest code and confirm the chosen plan. Check a throttled request still allows a valid code. Switch trades midway through entering a quote and check the address, price and custom wording. Review once before sending.
2. Read the invitation on a phone. Check the sender, amount, one review action and privacy warning in HTML and plain text. Review a two-person job with a business countersigner. Check that the second invitation reflects the choices the client froze.
3. Fill in the name and form fields and draw a signature. Interrupt a code resend and then retry. Confirm the entries remain, the code box clears on success and signing still requires an explicit action. Try the same resend from a stale tab after signing. It must require a fresh review and send no code.
4. Compare the signer, business and copy messages. The copy recipient should see a record without a request for payment or signature. Verify the PDF attachments match the saved signed bytes. Inspect PDF links, wrapping and reply destinations in controlled mail clients.
5. Sign a reduction from $105 to $52.50 after invoicing $105. Record $20. Both pages, the receipt and email should show $32.50 collectible. After the remaining $32.50, no message should request another payment. Separately, approve the same reduction on a fully paid job and check both parties see $52.50 owed back.
6. Fail the first of two payment notices at the local mail sink. Check that the second recipient still gets a notice, the sender sees the unconfirmed delivery and exactly one payment exists. A pending replacement signer must receive no notice for the previous signer’s payment.
7. Sign an agreement with no priced lines, then add a price by change order. Check the review, signed PDF and completion email show the new total without implying a previous price of $0. Compare the original signed file byte for byte. Newly frozen changes record `wasUnpriced` when appropriate. Do not rewrite older frozen versions or issued files.

New manually entered trade quotes use a `web-` prefix on their review URLs. Deploy the web handler and its static scripts together. Rolling back to a build without this route will strand unsent quotes created with it. Preserve their proposal records and restore route support before retrying. Historical signatures and waiting proposals retain their original attribution.

## Returning to a job

- Check the contractor and PDF entry points through verification. The suggested first action should follow the entry page. The general path still offers all supported ways to start.
- Test Agreements with one unanswered request, an unconfirmed email, a future payment, a past-due payment and a proposed price change. The first two and the past-due payment need attention. The change belongs in both Waiting and Signed. The existing signed balance stays with the original customer until approval. List and search cover up to 200 recent agreements.
- Try a payment twice from the same page. The second submission should link to the existing entries. Older tabs must reload. Connected assistants must refresh their tools, read `paymentRevision` in the signed schedule returned by `get_document` and include it in `record_payment`. After an uncertain outcome, verify the entries with the business before another attempt. These protections do not move money or detect a deliberate new entry from a fresh page.
- Keep a signed job in one currency. For an older pending change that mixes currencies, withdraw it and prepare the correct terms. Review the original seal and invoices before any payment.
- A stale reminder or an expired offer must send no new mail. For a link already sent to the wrong person, stop sharing and use [the incident procedure](privacy-operations.md). Correcting the address cannot take back the old link.
- This web release requires no new Convex schema or mutations. For a rollback preserve the payment revision checks, supported review URLs and currency guards. Prefer a forward fix after use. Keep the original evidence intact.

## Private PDF handoff and time requests

- Test the public PDF page, email verification, a fresh local PDF and an agent attachment. A transfer token is valid once for ten minutes for the exact file, up to 4 MiB. Keep the token, PDF hash, account and review URL out of logs. The review URL requires the matching verified account within 30 minutes. Only the person can sign. Compare the completed download with the copy delivered to that account.
- In a synthetic signed job, match one order and signer. Verify incorrect order references, duplicate supplier updates, replayed codes, changed answers, cancellations and expired times. A response updates the current page and the sender's agent. It cannot change a signed PDF or book a truck. An external agent must monitor the supplier. Anyone with the agreement link can see the proposed time. Keep private order IDs out of shared pages.
- The release uses existing append, blob, delivery and challenge operations. No production Stripe settings, signing keys or database migrations are needed. A rollback to a build without these handlers leaves self-sign drafts and time requests inaccessible. Preserve all logs and files, stop new triggers, and restore compatible handlers before retrying. Never regenerate signed PDFs.
