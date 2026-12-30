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

3. Verify the linked Convex project and take a protected backup. Deploy the candidate’s additive schema and functions **before the web build**. Preserve the store key and existing certificates. From `apps/cloud`, run `npx convex function-spec --prod` and check `store.js`.
   - Confirm `readBlobPart`, `pageDocs`, `founderActivity`, `recordDelivery`, `getDelivery`, `recentAccounts`, `usage`, `reserveSeal`, `finishSeal` and `sealTerm` are present.
   - Check `setReminders`, `claimReminders`, `reserveSigningReminder`, `settleReminders`, `getPayReminders`, `setPayReminders`, `claimPayReminders`, `settlePayReminders`, `getDueRow`, `setDueRow`, `claimDueRows` and `settleDueRow`. Missing functions can interrupt the daily run or prevent senders from opening signed agreements.
   - Match the deployed revision to the tested source. Verify the updated `appendEvent` and `putBlobPart` mutations, the account creation index and `mailedAt` and `bounced` support in `recordDelivery`. Older versions reject that field and lose results for reminders sent from chat.
   - Check `audience` and `generation` support on signing schedules, the duplicate check in `addWaitingSend` and the first-answer check in `deskPatch`. Function names alone cannot verify these changes.
4. After the staging rehearsal and release decision, stage the tested build from `apps/cloud` with `vercel deploy --prebuilt --prod --skip-domain`. This uploads production code. It can access production services even before promotion. Use only read-only checks there. Verify the staged deployment ID, project, environment, routing, homepage and sign-in. Promote that same deployment with `vercel promote <deployment-url>` when cleared.
5. Confirm the domain points to the promoted ID. Run `npm run check:public -- https://yesdoc.app` from the root and inspect runtime errors. In an existing owner session, check the roster, founder alert status and usage windows. Confirm the expected allowance or **Paid sealing is off**. Compare published fingerprints with the approved values. Keep individual records private. Follow the rollback compatibility checks below for any regression.

## Before inviting a customer

- [ ] Record the commit and deployed configuration names. Run `npm ci`, `npm run typecheck`, `npm test` with the CI Chromium setup and the two build commands above. Check skip counts.
- [ ] Rehearse each new feature from a fresh conversation in the user's connected AI. Check tool discovery, account boundaries, review, confirmation and follow-up. Record any step that requires leaving chat and how the person returns.
- [ ] For saved forms, check the existing account register functions (`logHead` and `appendEvent`). Refresh the YesDoc connection in ChatGPT. Attach two fictional blank PDFs and ask it to name and file them. Save a two-person signing order. In a new chat, open one by name before any sends. Check the filled pages, approve a send to the test mail sink and ask who still needs to sign after each signature. A second account should see neither the forms nor the outgoing agreements.
- [ ] Open a long saved PDF on a phone and desktop. Check the business name and logo, the clean original, and the page numbers for initials and signatures. Move the template to another folder and confirm the same `templateVersion` works. Change the layout and confirm `propose_document` rejects the previous version with `template_changed`. Reopen the form before preparing the new copy. Older tools that omit the version use the latest layout.
- [ ] On a verified account, open **Review draft** in chat. Check the original PDF, the filled values, each signer and CC. Confirm **Send for signature** creates one invitation. If the response is lost, use **Check status** before any retry. If the host cannot render the PDF or pass private approval data, or the sender needs email verification, use **Review in YesDoc** to finish. Return to chat and ask who still needs to sign.
- [ ] Rehearse Form Studio with a representative authorized form. Confirm each recipient, signing order, CC and unassigned spot. Check the ends of long conditions in the PDF. Start another client with a fresh file and confirm no prior text, contacts or source PDF carry over. Matching page sizes cannot prove that a form's wording or field locations are identical.
- [ ] Rehearse reminders with a local mail sink. Race a manual reminder against the daily run. Each eligible signer should get at most one email. Change the signer’s email and confirm no automatic reminder reaches the replacement without fresh approval. An ordinary handoff to the next approved signer still works.
- [ ] Check for existing signing or payment schedules without an `audience`. The new worker retires these schedules without sending. Ask affected senders to review recipients and turn reminders back on. Never infer prior approval from the current address.
- [ ] Check existing refunds before enabling payment follow-up. Returning money reduces credit and can reopen a balance. A price reduction needs an agreed change. Verify the remaining amount, any overpayment, signed terms and earlier receipts. Confirm provider settings for SMS and certificate signing separately. Local tests use synthetic services.
- [ ] Back up the current data and prove a restore in an isolated environment. Follow the drill below. Preserve the existing issuer and key arrangements.
- [ ] Rehearse the Convex upgrade with older agreement and pilot records. Verify an earlier PDF still matches its signing record. Check the pilot roster, founder analytics and seal usage require the installation key and responses use `no-store`. Verify that customer sessions cannot open them.
- [ ] Review [cloud seal settings](../apps/cloud/README.md#signing-certificates-and-reader-trust). Keep the standard PEM pair in both modes. Confirm paid sealing is off unless explicitly approved. Reject a sandbox credential, mixed providers, incomplete policy or a legacy managed key without a migration plan. Never silently switch an entitled account to the standard key.
- [ ] Check the demo-mode banner is absent on the production candidate. Confirm delivery, code expiry, two signers, revised terms, failed invitation recovery, deposit, both directions of a price change and downloaded PDFs. Confirm a new signature is required for each real change. Verify the original and revised PDFs independently and check how the certificate appears in Acrobat.
- [ ] Check iPhone Safari, Android Chrome, keyboard-only navigation, reduced motion, small screens and a slow connection. Confirm the quote comparison stays private. Check the preview, signed copy and live balance agree to the cent.
- [ ] Complete the independent review below. Require a named owner and written disposition for findings before expansion. Review the wording of privacy, consent and the pricing experiment with the business.
- [ ] Enable alert routing, rehearse a failure and confirm someone receives it. Only then approve the first contractor sessions.

## Pilot operations

The homepage simulation runs before any email prompt. Try `/contractors#change`, `/agencies` and `/photographers`. The demo simulates signatures, payments and change approvals. Use the separate signing rehearsal above to validate real records.

- **Registration.** On `/pricing`, Solo and Business link to `/pilot?plan=solo` and `/pilot?plan=business`. Test both routes. The plan records interest. The planned CAD prices do not create a subscription, start a billing period or authorize a charge.
- **Capacity.** The first 25 distinct verified accounts to join enter the first group. Later accounts join the waitlist and can still draft. Returning accounts keep their original entry. The limit governs onboarding and does not enforce sending quotas.
- **Roster.** Sign in with the installation key and open `/business/pilots`. Pilot and waitlist entries appear newest first, 25 per page. Other recent accounts are a limited sample of up to 20. An imported account can appear here. Only the pilot register establishes a place. Keep addresses private, follow up as promised and handle promotion manually without editing historical events.
- **Founder alerts.** Set `YESDOC_FOUNDER_EMAIL` to one private inbox on the hosted production origin. Enable accounts and mail. Confirm the page says **Founder alerts on**. New verified accounts, pilot claims and waitlist entries are distinct events. Direct pilot enrollment produces one pilot or waitlist notice. A sample sent to oneself waits for verification. Existing accounts and claims are never bulk emailed when alerts turn on.
- **Rehearsal.** Use a local mail sink with fictional accounts. Verify an ordinary signup, a sample followed by verification, a pilot claim and a waitlist entry. Repeat each action and check for duplicates. Simulate a failed alert, verify registration succeeds and retry as owner. Separately verify inbox receipt on the next authorized production signup. Vercel previews suppress founder notices.
- **Recovery.** “Alert accepted” records mail service acceptance. Check the inbox and provider first. Use **Retry founder alert** for “Alert not sent” or “Alert unconfirmed” when appropriate. An interrupted send becomes retryable after one minute. A retry can duplicate a message. “No alert recorded” can mean an older signup or disabled alerts. Check the private log before taking action. Never make the user register again.
- **Pausing intake.** Set `YESDOC_PILOT=off` and redeploy. Verify registration links and the public form are gone. Accounts, sending and signing stay active. With founder alerts enabled, the owner roster and account alerts remain available. Pausing registration cannot contain a signing or delivery incident. To resume, restore the previous pilot setting, redeploy and verify both plans and the roster counts.

## Founder analytics

Use the installation key to open `/business/analytics`. Confirm signed-out visitors must sign in, ordinary accounts get a 404 and the owner response uses `no-store`. **Pilot** counts activity since each signup. Only pilots who opted in to progress sharing appear by name. **Other accounts** shows aggregate activity for up to 25 eligible accounts from the latest 50 account records, created within 30 days. It excludes pilots, waitlist entries and accounts lacking confirmation of a successful sign-in or verified signup. A missing record can reflect older or incomplete evidence.

Rehearse with a fictional business and the local mail sink. Send one job twice, then send a different job. Only the second job should count as repeat use. A send records provider acceptance, which cannot establish inbox delivery or a distinct customer. A manually shared link can produce a signature without a send. Check that paper and self signatures stay out of client counts. The snapshot checks the latest 32 jobs per account and up to four signed versions. Treat partial totals as lower bounds. Deploy the Convex `log.by_doc_kind` index and `store:founderActivity` before the web app.

## Seal usage and renewal

Open `/business/usage` with the installation key. Compare three measures separately.

| Measure | What to check |
| --- | --- |
| Annual attempts | A reservation consumes one attempt before a managed signing call. Successful calls, errors and unresolved reservations sum to the attempts used. A timeout can still be billable. Reconcile with provider records. |
| Saved copies | Convex counts a copy when the seal and its event commit. A returned signature can fail to save. Paid seals are a subset of all saved copies. Downloads and repeat reads add nothing. |
| New file data | Unique blob bytes added in the last 30 and 365 UTC days, including today. Measurement begins at backend rollout. This excludes prior files, indexes, metadata and backups. Check database storage and bandwidth separately in Convex. |

Before enabling paid seals, rehearse with fictional records and a simulated managed key. A two-signer job followed by an approved change should use one managed seal per completed version. Check the interim copy, a receipt, an invoice, an ink record and a separate ineligible account use the standard certificate. Test simultaneous submissions, provider failure, a rejected reservation and recovery. A failed managed seal must leave the version available for retry without issuing a standard replacement. Confirm existing PDFs and their fingerprints are unchanged.

Convex checks the current agreement log head and reserves that revision for up to 90 seconds. If a request stops midway, check the saved version and provider activity before retrying. Expiry of that hold does not return the attempt to the allowance.

Track the provider's annual term independently of the 365-day view. Record the authorized UTC start, renewal date, credential expiry and limit privately. Prepare renewal before expiry. Activate the next term at the provider boundary without overlap. Never advance the start date to restore capacity. Convex refuses overlapping, future or expired terms even on an unlimited plan.

Finite allowances trigger best-effort founder alerts at 80%, 95% and 100% of attempts. Review remaining capacity and provider totals at 80%. Confirm the next action by 95%. At the cap, or when the provider fails, completions still sign with the standard seal, the log line records `sealUsed: "standard"` and the founder gets an email. Raise the limit only with confirmed authorization, keeping the same start for a change within the term. Verify the existing agreement status and provider outcome before asking anyone to sign again.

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
| `yesdoc.delivery.founder_failed` or `yesdoc.delivery.founder_write_failed` | Check the private roster and founder inbox. Reconcile the signup and delivery history using [pilot operations](#pilot-operations). |
| `yesdoc.seal.reservation_failed` or a provider error | Check the active term, budget, store availability, credential and provider status. Inspect the signing record before any retry. |
| `yesdoc.seal.settlement_failed` or `yesdoc.seal.alert_failed` | Compare unresolved attempts, provider records and saved copies. Check the alert inbox separately. Never reseal a saved copy to repair a counter or email. |
| Any `yesdoc.delivery.*_failed` event | Check provider acceptance and the sender’s agreement screen. Resolve the first failed invite promptly. Check spam filtering and address with the owner. A network error can occur after provider acceptance. Only retry if needed. |
| `yesdoc.delivery.write_failed` or `read_failed` | Verify the host metadata schema and operator access. Reconcile against provider history privately before retrying. Treat reporting for that period as incomplete. |
| `yesdoc.record.read_failed` or a restore check exits 2 | Stop expansion. Use a separate restore of the previous known-good backup and compare counts. Escalate to the storage owner. |

**Invitation recovery** — The sender opens the existing agreement and checks the named recipients. **Retry failed emails** uses the current revision and eligible signers. A sequential second retry after success sends nothing. Avoid concurrent retries. Signed-copy, account-code and invoice notifications are separate. Confirm their status with the provider and reopen the existing signing record, receipt or sign-in flow. Never recreate an agreement or record another payment to recover an email.

## Private PDF storage

1. Take a protected export including file storage. Run the isolated restore below. Also run `python3 -B tools/rehearse-pdf-storage.py --backend /absolute/path/to/convex-local-backend` with the same trusted backend. It signs a fictional agreement, records a deposit, reads both storage formats after disabling file writes, then restores a full export into another empty instance.
2. Deploy the additive backend including `readBlobPart` and the `log.by_doc_kind` index. Verify old readers still work with existing database rows. Stage and verify the new web build with `YESDOC_PDF_STORAGE=database` or unset. Promote this compatible reader first and retain its deployment ID for rollback.
3. Set `YESDOC_PDF_STORAGE=files` on the production web project. Stage the same tested build again. Check both domains after promotion. Verify the write mode on Seal usage and check the next authorized new PDF against its signed hash. No historical file migration is needed.
4. To stop file writes, restore the compatible reader deployment and set the production variable to `database` for future builds. Keep the new backend and private file objects. Builds predating the dual reader cannot open file-backed copies. A switch in write mode cannot repair missing bytes. Investigate an integrity failure against a separate protected restore.

## Rollback compatibility

Keep the additive Convex schema, indexes and functions in place during web rollback. Preserve every version, seal, receipt, signup log, daily count, term and reservation. A previous web build may stop signup alerts or route every seal to one key. Once managed seals are enabled, use a compatible release that preserves eligibility and metering. Otherwise pause affected completions and fix forward.

- Before routing public traffic to a release, keep the last verified deployment available. Use `vercel rollback <previous-deployment-url>` only when the previous build can read all the stored events and preserve signer privacy. Then check the domain and public pages again.
- Once verified change requests are enabled, treat `714335b` and earlier releases as incompatible. Those readers can disclose a private request on a shared record and reopen a withdrawn request. Use a forward fix that retains the current event reader, redaction, signing holds, payment handling and version checks. For a request intake failure, pause new requests in the page and submission handler, including confirmations already in progress. Preserve withdrawals, sender decisions and access to signed copies.
- Once an agreement has been withdrawn (a `withdrawn` event), treat every release before that feature as incompatible. Those readers ignore the event, show the terms again and let the client sign. Use a forward fix that keeps the event reader and the check on `/d/<id>` links.
- Keep one reminder worker version active. Older workers can ignore a change of recipient or repeat a reserved email. If the previous web build lacks the recipient and reservation checks, pause reminder dispatch and fix forward. If a run stopped after reserving an email, check the mail provider before retrying. A reservation alone does not establish delivery.
- If billing or revision pricing fails, pause affected changes and collections until a verified fix is available. Software updates cannot repair a previously issued PDF. Preserve the original and handle corrections as explicitly reviewed changes.

## Pilot reporting

Use the private roster for individual follow-up. The operator report separates the first group of verified pilots from site-wide agreement activity and retention.

```sh
npm run report:pilot -- --sqlite /path/to/yesdoc.sqlite --alert
npm run report:pilot -- --cloud --alert
```

Use one source per invocation. The cloud command uses the existing operator environment for `CONVEX_URL` and `YESDOC_STORE_KEY`. Do not put these values in command arguments, GitHub logs, support tickets or the web app. The report runs locally with query access and outputs only aggregates. Exit 1 means an unresolved invite is flagged. Exit 2 indicates a failed report.

Both reporting and restore verification read the full document index in pages of 100, including agreements beyond the first 1,000. The hosted version requires `store.js:pageDocs`. A failed page stops the report before it prints totals. A live cloud scan can observe activity during the run. For an exact point-in-time reconciliation, use an isolated, inactive restore and compare its indexed agreement and seal counts with the backup inventory.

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

Supply a trusted absolute path to the Convex local backend executable. The helper starts a new loopback deployment without production settings, imports once before applying the current schema to preserve table IDs, re-exports, compares every original row and attachment, verifies blob hashes and the pilot register, then runs the agreement report. It discards the scratch deployment. The original ZIP remains private to the operator. Remove the temporary download after confirming protected backup coverage. Never import into the live service or a shared development environment. The test does not recover the production signing key or third-party configuration.

1. In the source environment, record snapshot time, expected agreement and sealed-file counts, pilot and waitlist counts, and a known synthetic document’s version, certificate fingerprint and receipt digest in a restricted recovery log. Keep key recovery separate from data recovery.
2. For the hosted service, restore a full backup to an isolated Convex deployment. Check the target deployment name and disable outbound mail, payment integrations and signing. For a disk host, restore a consistent SQLite online backup and the original protected key material into a separate environment. Never let a fresh key be silently generated during a restore.
3. Set the operator environment to the restored copy only. Run one of the following.

```sh
npm run report:pilot -- --cloud --verify-restore
npm run report:pilot -- --sqlite /path/to/restored/yesdoc.sqlite --verify-restore
```

4. Compare the printed counts with the source inventory. The command checks indexed log chains, historical version fingerprints, referenced files and PDF seals against the stored seal index. An empty archive or no sealed sample fails. Validate account ownership, unindexed records, attachments, forms, sender branding and key access separately. Compare first-group and waitlist counts with the source snapshot. The pilot register lives in a separate log outside the agreement scan. A complete missing document cannot be detected without the external inventory.
5. Compare `usageDays`, `sealTerms`, `sealReservations` and private `host:founder:` log entries against the snapshot. Before reopening a recovered service, reconcile provider activity since the snapshot and confirm remaining capacity. Keep outbound alerts off during rehearsal. Do not replay signup emails from a backup.
6. Reopen the known sample, compare its totals, PDF hash and issuer fingerprint to the source. Verify access boundaries with two synthetic accounts. Record snapshot age, restore duration, missing records, operator and date. Run again after storage or key changes and once a month during the pilot. Escalate missing data before resuming sends.

## Independent review brief

Ask an independent application security reviewer for an architecture and source review of this commit and a review of controls in an isolated staging deployment with synthetic accounts. Cover owner isolation, assistant scopes, link privacy, one-time codes and consent, signed-version immutability, payment reconciliation, file retention, recovery and operational logs. Keep customer data and production secrets out of the review environment. Request a written scope, severity, remediation owners and follow-up verification. A passing internal test suite cannot supply independent sign-off.

## Trades and bookkeeping

- Check [bookkeeping exports](bookkeeping-exports.md) with the bookkeeper and use the [Alberta review checklist](alberta-contractor-review.md) for covered jobs. The quote starters are editable examples. They do not include a prescribed cancellation notice or establish legal compliance.
- In Bookkeeping, save a fictional tax profile. Create a trade quote with two signers. Check registration, dates, order, initial signature, handoff status and the second signature. Confirm a $2,100 job with $525 received and a $420 approved extra has $1,995 left. Check that archived PDF hashes match the issued versions. An unsigned change must leave the original in force.
- On another signed job invoice two instalments, void an unpaid invoice and collect the rest. Check the invoice number, sealed tax allocation, monthly activity, trust returns and any unallocated historical refunds. Never add invoice and payment tax as separate liabilities. Never infer receipt from email provider acceptance.
- Bookkeeping uses existing log operations for account settings, reserved invoice numbers and private copy status. Include these registers in protected backups. Check the latest reservation after a restore. Verify no number was reused, including voids. Failed seals can leave unused numbers.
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
- For a rollback preserve the payment revision checks, supported review URLs and currency guards. Prefer a forward fix after use. Keep the original evidence intact.

## Assistant approvals and retries

- Invitation receipts use the existing Convex `appendEvent` and `logHead` functions in a separate private register per proposal. No schema change is required. Keep the registers during rollback. Older proposals may have no receipt. Treat that as unknown and check the existing agreement and provider before following up.
- Use fictional people and a mail sink. Change just a date after review. Both `propose_document` and `send_document` with a draft must reject an omitted or stale `rev`. Read back the new terms and obtain approval again. Retry the exact send after both acceptance and rejection. Check for one document, one attempt per intended recipient and the original mail result. Mail acceptance does not guarantee inbox delivery.
- For `ask_sender`, reuse the same `requestId` for one approved action. Verify one open ask and one notification even for simultaneous retries. A separately approved request gets a new ID. Older clients without IDs can only match an identical open ask on the current revision in the same reader context. Check the previous questions before retrying there.

## Private PDF handoff and time requests

- Test the public PDF page, email verification, a fresh local PDF and an agent attachment. A transfer token is valid once for ten minutes for the exact file, up to 4 MiB. Keep the token, PDF hash, account and review URL out of logs. The review URL requires the matching verified account within 30 minutes. Only the person can sign. Compare the completed download with the copy delivered to that account.
- In a synthetic signed job, match one order and signer. Verify incorrect order references, duplicate supplier updates, replayed codes, changed answers, cancellations and expired times. A response updates the current page and the sender's agent. It cannot change a signed PDF or book a truck. An external agent must monitor the supplier. Anyone with the agreement link can see the proposed time. Keep private order IDs out of shared pages.
- PDF handoff and time requests use existing append, blob, delivery and challenge operations. A rollback to a build without these handlers leaves self-sign drafts and time requests inaccessible. Preserve all logs and files, stop new triggers, and restore compatible handlers before retrying. Never regenerate signed PDFs.
