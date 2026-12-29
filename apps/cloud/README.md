# yesdoc with no disk (Convex and Vercel)

The demo host (`apps/demo`) with nothing kept on the machine it runs on:

- **Convex** keeps everything: versions, the log, sealed PDFs, one-time codes, and the host's lists (documents, proposals, accounts and sign-in links, sends waiting for their sender, notes a reader's assistant left). `convex/schema.ts` is the tables and `convex/store.ts` the functions. `src/convex-store.ts` is the core's `Store` on top of them.
- **Vercel** runs the same app as `apps/demo`, as one function that takes every request. `build.ts` bundles it, with the pages' files read in, into Vercel's Build Output.
- **The standard seal key** and its certificate live in a secret setting. Eligible final copies can use a separate managed key.

## Settings

On the Convex deployment: `YESDOC_STORE_KEY` (24 characters or more). Convex functions can be called by anyone who knows the deployment's address, so every function refuses a call without this key.

Optional on Convex, [sender webhooks](../../docs/sender-webhooks.md) can wake a private Grok Bot routine when a request arrives. Delivery stays off until an operator configures `YESDOC_WEBHOOKS`.

With accounts on, an assistant that supports MCP Events, such as ChatGPT, can subscribe itself. See [assistants that subscribe](../../docs/sender-webhooks.md#assistants-that-subscribe). Deploy the Convex functions before the web build. Set `YESDOC_EVENTS=off` on Vercel to refuse new subscriptions and on Convex to stop sending to existing ones.

On Vercel:

| Setting | What it is |
| --- | --- |
| `CONVEX_URL` | The Convex deployment, e.g. `https://happy-otter-123.convex.cloud`. |
| `YESDOC_STORE_KEY` | The same value as on the Convex deployment. |
| `YESDOC_SEAL_PEM` | Required in both modes. Keep the existing standard private key and matching certificate together. For a new installation generate the pair once with `node --no-warnings apps/cloud/make-seal-key.ts` and protect the output. |
| `YESDOC_TIMESTAMP_URL` | Timestamp service for each seal. Defaults to `http://ts.ssl.com`. Use `off` for none. |
| `YESDOC_PUBLIC_URL` | Public origin for this installation. Use your own domain for a separate deployment. Dayshift Studio operates `https://yesdoc.app`. |
| `YESDOC_SUPPORT_EMAIL` | Public support and privacy contact. Check the address displayed on `/support` and test the inbox before launch. |
| `YESDOC_FOUNDER_EMAIL` | One private recipient for signup and allowance alerts. The cloud app accepts it only on the hosted production origin with `VERCEL_ENV=production`. The support address is never a fallback. Leave unset for previews. |
| `YESDOC_PILOT` | On `https://yesdoc.app` the pilot requires accounts and email delivery. Set to `off` and redeploy to pause registration. See [pilot operations](../../docs/launch-checks.md#pilot-operations) for effects on the roster and monitoring. |
| `YESDOC_BUSINESS_KEY` | Installation owner login and server signing secret. At least 12 characters. Save the original in a password manager. Replacing it can invalidate sessions and existing links. |
| `YESDOC_PDF_STORAGE` | Set to `files` for new PDFs in private Convex File Storage. Unset or `database` writes database rows. Both modes can read both formats. Follow the [storage rollout](../../docs/launch-checks.md#private-pdf-storage) first. |
| `YESDOC_MAIL_FROM`, `YESDOC_RESEND_API_KEY` or `YESDOC_SMTP_URL` | Set the sender and one mail transport. If both transports are present, select `resend` or `smtp` with `YESDOC_MAIL`. |
| `YESDOC_OPEN_SEND=1`, `YESDOC_ACCOUNTS=1`, `YESDOC_CONNECTOR_KEY`, `YESDOC_SEALED_BY`, `YESDOC_TIME_ZONE`, `YESDOC_TRUST_PROXY=1` | As in the main README. Set `YESDOC_TRUST_PROXY=1` on Vercel. |

## Owner tools

Open `/business/signin`, expand **Admin sign-in** and enter the installation’s business key. A verified customer login does not grant owner access. Open **Pilot signups** at `/business/pilots` to distinguish pilot places, waitlist entries and other recent accounts. Enable accounts and mail for signup alerts. The roster shows whether the mailer accepted an alert. Verify inbox delivery separately. See [pilot operations](../../docs/launch-checks.md#pilot-operations) for retries and pausing registration.

**Founder analytics** at `/business/analytics` shows a pilot’s progress from drafting to repeat sends. Named follow-up requires an explicit opt-in at signup. Other accounts appear as aggregate counts only. See the on-page definitions for sampling and exclusions.

**Seal usage** at `/business/usage` shows committed copies and unique new blob bytes over 30 and 365 UTC days. It works with paid sealing off. Measurement starts when the new Convex functions are deployed. For total database usage, including historical records and indexes, check the Convex dashboard.

## Signing certificates and reader trust

**Standard mode** uses `YESDOC_SEAL_PEM` for every copy. Leave all final seal and managed provider settings unset. The pilot and plan selection grant no paid entitlement.

**Managed final seals** require the standard pair, production mail, founder alerts, all three settings below and exactly one managed provider. Only the last electronic signature on an eligible agreement or change order requests a managed seal. Interim signatures, signed-on-paper records, invoices, receipts and other accounts keep the standard seal. A certificate can identify the sealing organization. The signing record describes each person's actions.

| Setting | Value |
| --- | --- |
| `YESDOC_FINAL_SEAL_START` | Provider term start in UTC as `YYYY-MM-DD`. Keep it fixed for the whole year, including deployments and key rotations. |
| `YESDOC_FINAL_SEAL_LIMIT` | Annual attempt allowance across this installation. Use the positive whole number of attempts authorized by the provider agreement. Only use `unlimited` if contracted. |
| `YESDOC_FINAL_SEAL_ACCOUNTS` | Comma-separated owner account IDs without spaces. Use `*` only when every identified owner is eligible. Never enter email addresses or signer IDs. |

Choose one provider and keep credentials in the deployment secret manager.

- **Cloud KMS** requires `YESDOC_SEAL_KMS_KEY`, `YESDOC_SEAL_CERT_PEM` and `YESDOC_GCP_CREDENTIALS`. Supply a key version, the issued chain with the signing certificate first and the service account JSON.
- **SSL.com eSigner** requires `YESDOC_ESIGNER_USERNAME`, `YESDOC_ESIGNER_PASSWORD`, `YESDOC_ESIGNER_CLIENT_ID` and `YESDOC_ESIGNER_CLIENT_SECRET`. Pin the authorized credential with `YESDOC_ESIGNER_CREDENTIAL_ID` and configure `YESDOC_ESIGNER_TOTP_SECRET` if required by its signing policy. Keep `YESDOC_ESIGNER_SANDBOX` unset.

The cloud host rejects both providers configured together, eSigner sandbox mode, a managed key without a final seal policy, or a policy without its required settings. Migrate a legacy installation explicitly before promotion. Preserve the old signing evidence, verify both fingerprints and confirm which accounts qualify. Never remove a managed setting to get past a startup failure.

Each managed attempt reserves capacity before signing, including attempts that time out or fail to produce a saved copy. When the allowance is used up or expired, or the provider fails, the person still signs: the copy gets the standard seal, its log line says `sealUsed: "standard"`, and the founder gets an email. Renew on the provider's schedule without overlapping terms. Reconcile [usage and provider errors](../../docs/launch-checks.md#seal-usage-and-renewal) before retrying.

An intact PDF can show an unknown issuer in Acrobat when the installation uses its own certificate. Verify certificate eligibility, issuer trust and key storage requirements with the provider before switching. Test the complete chain in the readers your clients use.

### Cloud KMS

1. **Buy** an OV Document Signing certificate from SSL.com (organization validated), choosing your own cloud HSM (Google Cloud) for the key. They check the organization against its registration, so use the registered name.
2. **Make the key** in Google Cloud KMS: a key ring in `northamerica-northeast1`, a key with purpose "asymmetric sign", algorithm `RSA_SIGN_PKCS1_3072_SHA256`, protection level **HSM**.
   ```sh
   gcloud kms keyrings create yesdoc --location northamerica-northeast1
   gcloud kms keys create seal --keyring yesdoc --location northamerica-northeast1 \
     --purpose asymmetric-signing --default-algorithm rsa-sign-pkcs1-3072-sha256 --protection-level hsm
   ```
3. **A service account** that may only sign with it: create one, grant it `roles/cloudkms.signerVerifier` on that key (and `roles/cloudkms.publicKeyViewer`), and download a JSON key for it.
4. **The request and the attestation.** `node --no-warnings apps/cloud/make-seal-csr.ts "Registered Name" CA Alberta City > seal.csr` with `YESDOC_SEAL_KMS_KEY` and `YESDOC_GCP_CREDENTIALS` set. Download the key version's attestation from the console (Key version, Actions, Verify attestation, Download attestation bundle). Send both to SSL.com.
5. **Verify the issued chain** against the selected key version. Use the complete managed configuration above. Validate a fictional PDF with the approved credential in an isolated provider rehearsal before enabling any accounts.

### SSL.com eSigner

SSL.com can hold the signing key in its own HSM. Confirm the signing plan, pricing, certificate type and authentication requirements directly with the provider before provisioning.

1. **Order** the OV Document Signing certificate with "Enable eSigner cloud signing" ticked, and finish SSL.com's validation.
2. **Confirm the signing policy.** Verify the approved authentication method for unattended signing with the certificate administrator. Keep account protections in place and store any required signing credentials in the deployment secret manager.
3. **Register an application** for the eSigner CSC API in the account (SSL.com's guide: "register application esigner csc api"). It gives a client id and secret.
4. **Validate in isolation.** Exercise the provider adapter separately with a fictional agreement and an approved test credential. Keep production credentials out of previews. Check the issuer, timestamp and PDF in Acrobat and on `/check`. Verify an older sealed sample as well. Record the expected fingerprint before a production switch.

Keep previous sealed PDFs and their signing records intact. The current certificate fingerprint on `/check` may differ from the one on an older file. A matching signing record and the file's seal can still be checked independently of the PDF reader's issuer trust.

## Deploy

For an existing installation, use the [release and rollback steps](../../docs/launch-checks.md). The following setup is for a new installation.

```sh
cd apps/cloud
npx convex deploy                         # makes the tables and functions
npx convex env set YESDOC_STORE_KEY ...   # on the production deployment
vercel link                               # link the project once from apps/cloud
vercel env add ...                        # required settings for the selected mode
npm run build                             # writes .vercel/output
cd ../.. && npm run check:build
cd apps/cloud && vercel deploy --prebuilt --prod
```

Then add the domain to the Vercel project and point DNS at it.

For an existing installation, deploy the Convex schema and functions before the corresponding Vercel build. The signing service uses a single database mutation to commit an audit event with its frozen version or seal record. The host also records whether the mailer accepted the signer links after a sender confirms. The new database functions accept requests from the previous host during rollout.

## What is and isn't checked

`npm test` runs the Convex functions in-process with `convex-test` and checks the store against the SQLite reference. Before accepting client data, rehearse sending, signing and downloading a fictional agreement through an isolated deployment with test accounts. Check mail provider acceptance, inbox receipt and PDF verification separately.

Two limits that come with running as a function:

- Failed business-key sign-in attempts are counted per running copy. Confirmation of a pending open send is coordinated through the shared store.
- One Convex document holds at most 1 MiB, so blobs are kept in pieces of 512 KiB.
