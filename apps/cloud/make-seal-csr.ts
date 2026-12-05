// Makes the certificate request for a seal key held in Google Cloud KMS, to
// send to the certificate authority (SSL.com) with the key's attestation.
// Run it once, after making the key (README.md, "A seal Adobe trusts"):
//
//   YESDOC_SEAL_KMS_KEY=projects/…/cryptoKeyVersions/1 \
//   YESDOC_GCP_CREDENTIALS="$(cat signer-key.json)" \
//   node --no-warnings apps/cloud/make-seal-csr.ts "Dayshift Studio" CA Alberta Edmonton > seal.csr
//
// The organization's name must be written exactly as its registration has it.
// Nothing secret is printed: the request holds only the public key and the names.

import { cloudKmsSigner, sealCertificateRequest, type GcpCredentials } from "@yesdoc/core";

const [organization, country, province, locality] = process.argv.slice(2);
const keyVersion = process.env.YESDOC_SEAL_KMS_KEY?.trim();
const credentials = process.env.YESDOC_GCP_CREDENTIALS?.trim();
if (!organization || !country || !/^[A-Z]{2}$/.test(country) || !keyVersion || !credentials) {
  process.stderr.write('Usage: YESDOC_SEAL_KMS_KEY=… YESDOC_GCP_CREDENTIALS=… node --no-warnings apps/cloud/make-seal-csr.ts "Organization" CC [Province] [City]\n');
  process.exit(2);
}

const signer = cloudKmsSigner({ keyVersion, credentials: JSON.parse(credentials) as GcpCredentials });
process.stdout.write(
  await sealCertificateRequest({ publicKeyPem: await signer.publicKeyPem(), organization, country, province, locality, sign: signer.sign }),
);
