# Privacy and signer support

Use this procedure for yesdoc.app. Keep customer information out of Git, development machines, AI chats and public issue trackers. Rehearse with fictional people and a local mail sink. This guide records an operating procedure and open decisions. It does not certify legal compliance.

## First response

Dayshift Studio support receives reports through [Support](https://yesdoc.app/support). The site uses the configured support address or the Dayshift contact on yesdoc.app. Assign a named responder and a backup with access to that inbox.

1. Record a case number, date received, owner, type of issue, next action and due date in a restricted case log. Keep contact details in the support system only. The public site currently targets two working days for routine support and promises a privacy response within 30 days. Escalate suspected exposure or a contested signature immediately.
2. Ask for the person's role, approximate time and a short description. Do not request a document link, private notes link, authentication code, password or signed attachment. Do not quote back sensitive details the person accidentally sent.
3. Verify the address and authority through a known channel before revealing that an agreement exists, sharing records or acting on a request. A forwarded message, name or working link alone is insufficient. Separate the sender's account from the interests of each signer and copy recipient.
4. Record what was verified, the decision, who acted, the outcome and any follow-up. Minimize the case record. Keep approval and incident evidence separate from the immutable agreement history.

Suggested acknowledgement

> Thanks for letting us know. Please keep your agreement link, document and verification codes private. Tell us whether you sent or received the agreement, what happened and approximately when. We’ll confirm what we need before taking action.

## Wrong recipient, exposed link or disputed signature

- Stop further sharing, retries and affected collection activity. A link can grant access to the agreement and copies. A change request pauses signing for that requester only. Resending, expiring a code, changing an address or signing out does not recall a delivered copy.
- Escalate to engineering and the privacy lead. Establish which links or attachments went where, whether access continues and which parties may be affected. Check the narrowest available delivery and signing evidence. A mail provider accepting a message does not prove it was read. A returning browser does not identify a person.
- Preserve the original versions, fingerprints, receipts and relevant restricted logs. Check the version and signing method on the certificate. Distinguish a fresh code, a remembered browser and a sender recording an in-person signature. A valid PDF seal establishes file integrity. It cannot resolve an identity dispute.
- Document containment options, potential harms, risk assessment, decisions and times. For incidents covered by Alberta PIPA, use the [Alberta OIPC reporting instructions](https://oipc.ab.ca/breach-notification/). If there is a real risk of significant harm, notify the Commissioner in writing without unreasonable delay. Get prompt advice on additional jurisdictions, customer contracts and notices to individuals. Do not wait for the routine support deadline.
- Confirm containment and communicate next steps through verified channels. Do not promise a link has stopped working without checking. Do not create a replacement agreement, duplicate a receipt or overwrite earlier evidence to resolve an incident.

## Access, correction and deletion

Use the [published privacy policy](https://yesdoc.app/privacy) and [Alberta access guidance](https://www.alberta.ca/accessing-your-personal-information). Check which laws and commitments apply. Track the response date from receipt, including while verifying identity.

| Request | Action after verification |
| --- | --- |
| Access | Identify whether Dayshift or the sender should respond. Scope the records, review other people's data and provide the authorized information by a verified, suitably protected channel. |
| Correction | Fix an active draft through the normal sender controls. For signed terms, preserve the original and use a reviewed amendment if appropriate. Escalate requests to correct personal details in historical records. |
| Assistant access | Disconnect the grant in Account. Check separate notes and shared questions. Disconnecting cannot recall information already shared with an external assistant. |
| Pilot or waitlist | Separate stopping outreach from deleting an account. Check the pilot roster independently of sent documents. A pilot spot and the ability to draft are separate. |
| Deletion | Identify account ownership and records held for other parties. Resolve retention obligations and holds with the privacy lead before changes. Track service copies, provider copies and backups separately. Verify each outcome and give a written response, including anything retained and why. |

**Current limitation.** The hosted product does not have a verified end-to-end account purge. Record the version in force when the user joined. For anyone covered by the earlier promise, preserve the right to deletion of sent agreements. For new users under the December 12 policy, delete the account and unsigned work on verified request. Identify each piece of signed evidence that must be preserved, the reason and end date. Explain any remaining backup expiry. If the applicable version is unclear, preserve the earlier commitment while resolving it. Escalate every deletion request. Do not issue ad hoc row deletions, remove shared blobs or claim completion from a disabled login. Keep the existing response commitment and address conflicts with qualified counsel.

Use the [retention and request checklist](retention.md) to track each record category, affected parties, removal decisions, and any exceptions that must survive restoration.

Inventory for a scoped review

- Account, sessions, connected assistants, sign-in links, pilot enrollment and contact preferences.
- Drafts, proposals, uploaded forms, branding, cached summaries, private notes, requests, receipts, invoices, delivery records and email attachments.
- Signed versions, linked content, hash-chained events and records needed to verify earlier copies. Check for other agreements referencing the same file.
- Provider retention, backup expiry, restores and residual copies outside Dayshift's control. Record how a restored backup would avoid reintroducing erased data.

## Decisions to close before expanding the pilot

1. Name the accountable privacy contact and backup. Confirm a private inbox, restricted case tracking and a verified delivery method for access responses.
2. Approve a retention schedule by record type, including unsigned work, signed evidence, inactive accounts, pilot contacts, logs and backups. Define the start event, retention period, exceptions, responsible owner and verification for each. Preserve earlier commitments in both policies. Review any required notice to existing users.
3. Rehearse a verified access request, an account removal involving a second signer, a wrong-recipient report and a restored backup. Use isolated test accounts and preserve the second person's evidence. Record gaps before saying any process is complete.
4. Confirm the actual countries, purposes and retention terms for each provider. For Alberta PIPA, see [provider responsibilities](https://www.alberta.ca/organization-responsibilities-for-protecting-personal-information) and [collection notices](https://www.alberta.ca/collecting-personal-information). Make policies and a contact available at collection. [Resend describes US storage](https://resend.com/security/gdpr/). [Convex supports different deployment regions](https://docs.convex.dev/production/regions). Verify the configured region and the model routing in use rather than inferring them from a vendor address.
5. Check host, storage, mail, timestamp, hosted browser, AI gateway and downstream model processing whenever a feature changes. Include optional SMS or payment services before enabling them. Verify what reaches each provider with synthetic inputs. Update public disclosures and contextual notices in that release.
