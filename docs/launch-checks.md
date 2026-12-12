# YesDoc pilot release checks

Use fictional agreements and an isolated mail sink for rehearsals. Never repoint a real signing link at a demo. Keep production changes within the approved release scope.

## Releasing an existing installation

1. From `apps/cloud`, inspect the public domain with `vercel inspect <domain>` and match its deployment ID in `vercel list yesdoc --format=json`. Save the live deployment ID for rollback. Check the recorded source revision against GitHub main and the candidate. A manual deployment can differ from the Git branch. Review the full delta since the live version, including provider changes.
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

## Preview configuration

The public site shows the working contract before any email prompt. The general site rotates examples. Use `/contractors#change` for the proposed extra, `/agencies` for a web proposal and `/photographers` for a booking. `/ai`, `/pdf` and `/developers` cover the other entry points. The homepage and `/pricing` show the proposed plans in CAD. Prices are public copy only. The site has no checkout, subscription activation or quota enforcement. Check the plan details before release and confirm that paid plan enquiries reach the configured support email (or `/support` if none is set).

## Public checks and alerts

```sh
npm run check:public -- http://127.0.0.1:18789 --demo
npm run check:public -- https://your-public-origin.example
```

The public checks use GET requests to the health endpoint, homepage, pricing page, contractor page, script, sandboxed example, sign-in and verification page. The production check fails if it sees the demo banner. No credentials or customer documents are needed. Set the repository variable `YESDOC_MONITOR_URL` to the approved public origin after rollout to enable the 15-minute GitHub Actions schedule. Assign the workflow failure notifications to the operator. A green public check says nothing about the mail provider or seal key.

| Signal | Response |
|---|---|
| Any incorrect total, changed historical version, disclosure or verification failure | Stop new invitations. Preserve logs and original bytes. Identify affected records privately. Recheck the original version and payment history before resuming. |
| Two consecutive failed public checks or repeated `yesdoc.request.failed` events | Check the affected service and build, restore the previous web bundle if needed, verify access to old links, then repeat checks. |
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

```sh
npm run report:pilot -- --sqlite /path/to/yesdoc.sqlite --alert
npm run report:pilot -- --cloud --alert
```

Use one source per invocation. The cloud command uses the existing operator environment for `CONVEX_URL` and `YESDOC_STORE_KEY`. Do not put these values in command arguments, GitHub logs, support tickets or the web app. The report runs locally with query access and outputs only aggregates. Exit 1 means an unresolved invite is flagged, 2 indicates a failed report. A hard limit of 1,000 indexed agreements prevents a truncated cohort. Replace the pilot scan with paginated aggregation before approaching that size.

- `retention` counts identifiable accounts with at least one provider-accepted external agreement invitation. The anonymous shared key is excluded. Mature accounts get a full 30 days. The early-repeat count is separate. A null rate means there is no mature cohort.
- `externalInvites` counts documents, including partially successful invitations. This tracks provider acceptance. It cannot confirm inbox delivery, customer identity, human intent or who entered the draft. Exclude internal dry runs from the pilot host and reconcile voluntary sends against the private scorecard.
- `signed / externalInvites`, `asked / externalInvites`, `changeSigned / changeProposed` and `selectedExtras / offeredExtras` are document ratios. Extras describe the current signed version. Return tracking is a single flag when a previously seen anonymous browser revisits at least 24 hours after signing. It misses some visits and can include a forwarded browser. It is never proof of signer activity.
- Historical agreements without delivery metadata and links shared manually have unknown delivery status. No backfill is inferred. The app records no comparison text, chat content, email bodies or reader identity in this delivery record.

## Restore drill

1. In the source environment, record snapshot time, expected agreement and sealed-file counts, and a known synthetic document’s version, certificate fingerprint and receipt digest in a restricted recovery log. Keep key recovery separate from data recovery.
2. For the hosted service, restore a full backup to an isolated Convex deployment. Check the target deployment name and disable outbound mail, payment integrations and signing. For a disk host, restore a consistent SQLite online backup and the original protected key material into a separate environment. Never let a fresh key be silently generated during a restore.
3. Set the operator environment to the restored copy only. Run one of the following.

```sh
npm run report:pilot -- --cloud --verify-restore
npm run report:pilot -- --sqlite /path/to/restored/yesdoc.sqlite --verify-restore
```

4. Compare the printed counts with the source inventory. The command checks indexed log chains, historical version fingerprints, referenced files and PDF seals against the stored seal index. An empty archive or no sealed sample fails. Validate account ownership, unindexed records, attachments, forms, sender branding and key access separately. A complete missing document cannot be detected without the external inventory.
5. Reopen the known sample, compare its totals, PDF hash and issuer fingerprint to the source. Verify access boundaries with two synthetic accounts. Record snapshot age, restore duration, missing records, operator and date. Run again after storage or key changes and once a month during the pilot. Escalate missing data before resuming sends.

## Independent review brief

Ask an independent application security reviewer for an architecture and source review of this commit and a review of controls in an isolated staging deployment with synthetic accounts. Cover owner isolation, assistant scopes, link privacy, one-time codes and consent, signed-version immutability, payment reconciliation, file retention, recovery and operational logs. Keep customer data and production secrets out of the review environment. Request a written scope, severity, remediation owners and follow-up verification. A passing internal test suite cannot supply independent sign-off.
