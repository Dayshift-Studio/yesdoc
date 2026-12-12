# yesdoc with no disk (Convex and Vercel)

The demo host (`apps/demo`) with nothing kept on the machine it runs on:

- **Convex** keeps everything: versions, the log, sealed PDFs, one-time codes, and the host's lists (documents, proposals, accounts and sign-in links, sends waiting for their sender, notes a reader's assistant left). `convex/schema.ts` is the tables and `convex/store.ts` the functions. `src/convex-store.ts` is the core's `Store` on top of them.
- **Vercel** runs the same app as `apps/demo`, as one function that takes every request. `build.ts` bundles it, with the pages' files read in, into Vercel's Build Output.
- **The seal key** is a secret setting instead of a file.

## Settings

On the Convex deployment: `YESDOC_STORE_KEY` (24 characters or more). Convex functions can be called by anyone who knows the deployment's address, so every function refuses a call without this key.

On Vercel:

| Setting | What it is |
| --- | --- |
| `CONVEX_URL` | The Convex deployment, e.g. `https://happy-otter-123.convex.cloud`. |
| `YESDOC_STORE_KEY` | The same value as on the Convex deployment. |
| `YESDOC_SEAL_PEM` | The seal key and its certificate. Make one with `node --no-warnings apps/cloud/make-seal-key.ts`. Not needed once the KMS settings below are set. |
| `YESDOC_SEAL_KMS_KEY`, `YESDOC_SEAL_CERT_PEM`, `YESDOC_GCP_CREDENTIALS` | A seal Adobe trusts (below): the Cloud KMS key version, the certificate chain issued for it, and the service account's JSON key. |
| `YESDOC_ESIGNER_USERNAME`, `YESDOC_ESIGNER_PASSWORD`, `YESDOC_ESIGNER_CLIENT_ID`, `YESDOC_ESIGNER_CLIENT_SECRET` | A seal Adobe trusts, with the key held by SSL.com eSigner (below). Optional: `YESDOC_ESIGNER_CREDENTIAL_ID` (defaults to the account's first eSeal), `YESDOC_ESIGNER_TOTP_SECRET` (only for a certificate that still asks for a code), `YESDOC_ESIGNER_SANDBOX=1`. Takes precedence over the KMS settings. |
| `YESDOC_TIMESTAMP_URL` | The time-stamping service for each seal. Default `http://ts.ssl.com`; `off` for none. |
| `YESDOC_PUBLIC_URL` | Where people reach the install, e.g. `https://yesdoc.dev`. |
| `YESDOC_BUSINESS_KEY` | What the business types to sign in. 12 characters or more. |
| `YESDOC_MAIL_FROM`, `YESDOC_RESEND_API_KEY` | The mailer, as in the main README. |
| `YESDOC_OPEN_SEND=1`, `YESDOC_ACCOUNTS=1`, `YESDOC_CONNECTOR_KEY`, `YESDOC_SEALED_BY`, `YESDOC_TRUST_PROXY=1` | As in the main README. Set `YESDOC_TRUST_PROXY=1` on Vercel. |

## A seal Adobe trusts

With its own certificate, an install's seal shows in Adobe Acrobat as "signer unknown" (the file still checks as intact). A certificate from an authority on Adobe's trust list (AATL) makes Acrobat show the seal as valid, under the organization's name. The private key must sit in a hardware security module, and Cloud KMS is one the function can reach.

1. **Buy** an OV Document Signing certificate from SSL.com (organization validated), choosing your own cloud HSM (Google Cloud) for the key. They check the organization against its registration, so use the registered name.
2. **Make the key** in Google Cloud KMS: a key ring in `northamerica-northeast1`, a key with purpose "asymmetric sign", algorithm `RSA_SIGN_PKCS1_3072_SHA256`, protection level **HSM**.
   ```sh
   gcloud kms keyrings create yesdoc --location northamerica-northeast1
   gcloud kms keys create seal --keyring yesdoc --location northamerica-northeast1 \
     --purpose asymmetric-signing --default-algorithm rsa-sign-pkcs1-3072-sha256 --protection-level hsm
   ```
3. **A service account** that may only sign with it: create one, grant it `roles/cloudkms.signerVerifier` on that key (and `roles/cloudkms.publicKeyViewer`), and download a JSON key for it.
4. **The request and the attestation.** `node --no-warnings apps/cloud/make-seal-csr.ts "Registered Name" CA Alberta City > seal.csr` with `YESDOC_SEAL_KMS_KEY` and `YESDOC_GCP_CREDENTIALS` set. Download the key version's attestation from the console (Key version, Actions, Verify attestation, Download attestation bundle). Send both to SSL.com.
5. **Install** what SSL.com issues: put the chain (your certificate first, then the intermediates) in `YESDOC_SEAL_CERT_PEM`, the key version name (`projects/…/cryptoKeyVersions/1`) in `YESDOC_SEAL_KMS_KEY`, and the JSON key in `YESDOC_GCP_CREDENTIALS`. Deploy, sign one agreement, and open the PDF in Acrobat: the signature panel should say the signature is valid and name the organization.

### The cheaper route: SSL.com eSigner

SSL.com can hold the key in its own HSM instead, which skips the HSM attestation fee ($1,500 for Google Cloud HSM at the time of writing) for an eSigner plan ($15 a month for 240 signatures).

1. **Order** the OV Document Signing certificate with "Enable eSigner cloud signing" ticked, and finish SSL.com's validation.
2. **Make it an eSeal**: in the SSL.com account, on the certificate's order, use "Remove 2FA". An eSeal signs with no one-time code, which is what an unattended server needs. (If you keep 2FA, put the TOTP secret from enrollment in `YESDOC_ESIGNER_TOTP_SECRET` instead.)
3. **Register an application** for the eSigner CSC API in the account (SSL.com's guide: "register application esigner csc api"). It gives a client id and secret.
4. **Install**: set `YESDOC_ESIGNER_USERNAME`, `YESDOC_ESIGNER_PASSWORD`, `YESDOC_ESIGNER_CLIENT_ID` and `YESDOC_ESIGNER_CLIENT_SECRET`. The certificate chain comes from eSigner itself. Deploy, sign one agreement, and open the PDF in Acrobat.

Each signature checks itself against the certificate before it is used, so a key and a certificate that don't belong together fail at the first signing rather than sealing files Acrobat can't verify. PDFs sealed before the switch keep their old seal and still check as intact on `/check`; the page publishes the new certificate's fingerprint.

## Deploy

For an existing installation, use the [release and rollback steps](../../docs/launch-checks.md). The following setup is for a new installation.

```sh
cd apps/cloud
npx convex deploy                         # makes the tables and functions
npx convex env set YESDOC_STORE_KEY ...   # on the production deployment
vercel link                               # link the project once from apps/cloud
vercel env add ...                        # each setting above, for Production
npm run build                             # writes .vercel/output
cd ../.. && npm run check:build
cd apps/cloud && vercel deploy --prebuilt --prod
```

Then add the domain to the Vercel project and point DNS at it.

For an existing installation, deploy the Convex schema and functions before the corresponding Vercel build. The signing service uses a single database mutation to commit an audit event with its frozen version or seal record. The host also records whether the mailer accepted the signer links after a sender confirms. The new database functions accept requests from the previous host during rollout.

## What is and isn't checked

`npm test` runs the Convex functions in-process with `convex-test` and holds the store to what the SQLite reference store is held to, then puts a whole document through the signing service on it. That is not a real Convex deployment: the first deploy should send, sign and download one real document before anyone relies on it.

Two limits that come with running as a function:

- Failed business-key sign-in attempts are counted per running copy. Confirmation of a pending open send is coordinated through the shared store.
- One Convex document holds at most 1 MiB, so blobs are kept in pieces of 512 KiB.
