import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";

import forge from "node-forge";
import { PDFDocument } from "pdf-lib";
import { verifyPdf } from "@yesdoc/verify";

import { cloudKmsSealKey, cloudKmsSigner, sealCertificateRequest, CloudKmsError } from "../src/seal-kms.ts";
import { createSelfSignedSealIdentity, saveSealedPdf } from "../src/seal/pdf-seal.ts";

const KEY_VERSION = "projects/p/locations/northamerica-northeast1/keyRings/yesdoc/cryptoKeys/seal/cryptoKeyVersions/1";

function rsa(bits = 2048) {
  return generateKeyPairSync("rsa", { modulusLength: bits, privateKeyEncoding: { format: "pem", type: "pkcs8" }, publicKeyEncoding: { format: "pem", type: "spki" } });
}

/** Google's token endpoint and Cloud KMS, played by a key we hold. */
function fakeGoogle(hsm: { privateKey: string; publicKey: string }, account: { publicKey: string }) {
  const calls: string[] = [];
  const call = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://oauth2.googleapis.com/token") {
      const assertion = new URLSearchParams(String(init?.body)).get("assertion")!;
      const [head, claims, signature] = assertion.split(".");
      const ok = createVerify("sha256").update(`${head}.${claims}`).verify(account.publicKey, Buffer.from(signature!, "base64url"));
      if (!ok) return new Response("bad assertion", { status: 400 });
      assert.equal(JSON.parse(Buffer.from(claims!, "base64url").toString()).scope, "https://www.googleapis.com/auth/cloudkms");
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer tok");
    if (url === `https://cloudkms.googleapis.com/v1/${KEY_VERSION}/publicKey`) return Response.json({ pem: hsm.publicKey });
    if (url === `https://cloudkms.googleapis.com/v1/${KEY_VERSION}:asymmetricSign`) {
      const digest = Buffer.from((JSON.parse(String(init?.body)) as { digest: { sha256: string } }).digest.sha256, "base64");
      // RSASSA-PKCS1-v1_5 over a digest someone else computed: DigestInfo, then the raw RSA operation.
      const key = forge.pki.privateKeyFromPem(hsm.privateKey);
      const md = forge.md.sha256.create();
      (md as unknown as { digest: () => forge.util.ByteStringBuffer }).digest = () => forge.util.createBuffer(digest.toString("binary"));
      return Response.json({ signature: Buffer.from(key.sign(md), "binary").toString("base64") });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetch: call, calls };
}

test("a seal key held in Cloud KMS seals a PDF that checks as intact, signing a digest with one token", async () => {
  const hsm = rsa();
  const account = rsa();
  const google = fakeGoogle(hsm, account);
  const certificate = createSelfSignedSealIdentity({ commonName: "Dayshift Studio", organization: "Dayshift Studio", privateKeyPem: hsm.privateKey, publicKeyPem: hsm.publicKey });
  const key = cloudKmsSealKey({
    keyVersion: KEY_VERSION,
    credentials: { client_email: "seal@p.iam.gserviceaccount.com", private_key: account.privateKey },
    certificateChainPem: certificate.certificateChainPem.join(""),
    fetch: google.fetch,
  });
  const identity = await key.identity();
  assert.equal(identity.privateKeyPem, undefined);

  for (const round of [1, 2]) {
    const doc = await PDFDocument.create();
    doc.addPage().drawText(`Round ${round}`);
    const sealed = await saveSealedPdf(doc, identity, { name: "Dayshift Studio", reason: "test" });
    assert.equal((await verifyPdf(sealed)).status, "intact");
  }
  assert.equal(google.calls.filter((one) => one.endsWith("/token")).length, 1, "the token is reused");
});

test("a KMS key that doesn't match the certificate fails loudly", async () => {
  const hsm = rsa();
  const other = rsa();
  const account = rsa();
  const certificate = createSelfSignedSealIdentity({ commonName: "x", privateKeyPem: other.privateKey, publicKeyPem: other.publicKey });
  const key = cloudKmsSealKey({
    keyVersion: KEY_VERSION,
    credentials: { client_email: "seal@p.iam.gserviceaccount.com", private_key: account.privateKey },
    certificateChainPem: certificate.certificateChainPem.join(""),
    fetch: fakeGoogle(hsm, account).fetch,
  });
  const identity = await key.identity();
  await assert.rejects(identity.sign!(new Uint8Array([1, 2, 3])), /does not match the seal certificate/);
});

test("the certificate request carries the KMS key and the organization, signed by that key", async () => {
  const hsm = rsa();
  const account = rsa();
  const signer = cloudKmsSigner({ keyVersion: KEY_VERSION, credentials: { client_email: "seal@p.iam.gserviceaccount.com", private_key: account.privateKey }, fetch: fakeGoogle(hsm, account).fetch });
  const pem = await sealCertificateRequest({ publicKeyPem: await signer.publicKeyPem(), organization: "Dayshift Studio", country: "CA", province: "Alberta", sign: signer.sign });
  const csr = forge.pki.certificationRequestFromPem(pem);
  assert.ok(csr.verify());
  assert.equal(csr.subject.getField("O").value, "Dayshift Studio");
  assert.equal(csr.subject.getField("C").value, "CA");
  assert.equal(forge.pki.publicKeyToPem(csr.publicKey!).replace(/\s/g, ""), hsm.publicKey.replace(/\s/g, ""));
});

test("a key version name that isn't whole is refused before anything is called", () => {
  const account = rsa();
  assert.throws(() => cloudKmsSigner({ keyVersion: "projects/p/cryptoKeys/seal", credentials: { client_email: "a", private_key: account.privateKey } }), CloudKmsError);
});
