import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import forge from "node-forge";
import { PDFDocument } from "pdf-lib";
import { verifyPdf } from "@yesdoc/verify";

import { eSignerSealKey, ESignerError, totp } from "../src/seal-esigner.ts";
import { createSelfSignedSealIdentity, saveSealedPdf } from "../src/seal/pdf-seal.ts";

function rsa() {
  return generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { format: "pem", type: "pkcs8" }, publicKeyEncoding: { format: "pem", type: "spki" } });
}

/** SSL.com's token endpoint and CSC API, played by a key we hold. */
function fakeSslCom(hsm: { privateKey: string }, chainPem: string[], options: { eseal?: boolean; otp?: string } = {}) {
  const calls: { path: string; body: any }[] = [];
  const der = chainPem.map((pem) => pem.replace(/-----[^-]+-----|\s/g, ""));
  const call = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ path: url.host + url.pathname, body });
    if (url.href === "https://login.ssl.com/oauth2/token") {
      assert.deepEqual(body, { client_id: "app", client_secret: "shh", grant_type: "password", username: "zach", password: "pw" });
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    assert.equal(url.host, "cs.ssl.com");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer tok");
    switch (url.pathname) {
      case "/csc/v0/credentials/list":
        return Response.json({ credentialIDs: (body.clientData === "DS_ESEAL") === !!options.eseal ? ["cred-1"] : [] });
      case "/csc/v0/credentials/info":
        assert.equal(body.credentialID, "cred-1");
        return Response.json({ cert: { certificates: der } });
      case "/csc/v0/credentials/authorize":
        assert.equal(body.OTP, options.otp);
        return Response.json({ SAD: "sad-1" });
      case "/csc/v0/signatures/signHash": {
        assert.equal(body.SAD, "sad-1");
        assert.equal(body.signAlgo, "1.2.840.113549.1.1.11");
        const digest = Buffer.from(body.hash[0], "base64");
        const key = forge.pki.privateKeyFromPem(hsm.privateKey);
        const md = forge.md.sha256.create();
        (md as unknown as { digest: () => forge.util.ByteStringBuffer }).digest = () => forge.util.createBuffer(digest.toString("binary"));
        return Response.json({ signatures: [Buffer.from(key.sign(md), "binary").toString("base64")] });
      }
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetch: call, calls };
}

const account = { username: "zach", password: "pw", clientId: "app", clientSecret: "shh" };

test("an eSeal on SSL.com eSigner seals a PDF that checks as intact, with the chain eSigner reports", async () => {
  const hsm = rsa();
  const certificate = createSelfSignedSealIdentity({ commonName: "Dayshift Studio", privateKeyPem: hsm.privateKey, publicKeyPem: hsm.publicKey });
  const ssl = fakeSslCom(hsm, certificate.certificateChainPem, { eseal: true });
  const identity = await eSignerSealKey({ ...account, fetch: ssl.fetch }).identity();
  assert.equal(identity.privateKeyPem, undefined);
  for (const round of [1, 2]) {
    const doc = await PDFDocument.create();
    doc.addPage().drawText(`Round ${round}`);
    const sealed = await saveSealedPdf(doc, identity, { name: "Dayshift Studio", reason: "test" });
    assert.equal((await verifyPdf(sealed)).status, "intact");
  }
  assert.equal(ssl.calls.filter((one) => one.path.endsWith("/token")).length, 1, "the token is reused");
  assert.equal(ssl.calls.filter((one) => one.path.endsWith("/credentials/list")).length, 1, "the credential is looked up once");
});

test("a certificate that keeps its 2FA signs with a TOTP code from the secret", async () => {
  const hsm = rsa();
  const certificate = createSelfSignedSealIdentity({ commonName: "x", privateKeyPem: hsm.privateKey, publicKeyPem: hsm.publicKey });
  const at = new Date(59_000);
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890", RFC 6238
  const ssl = fakeSslCom(hsm, certificate.certificateChainPem, { otp: totp(secret, at) });
  const identity = await eSignerSealKey({ ...account, totpSecret: secret, now: () => at, fetch: ssl.fetch }).identity();
  const doc = await PDFDocument.create();
  doc.addPage();
  assert.equal((await verifyPdf(await saveSealedPdf(doc, identity, { name: "x", reason: "test" }))).status, "intact");
});

test("TOTP matches RFC 6238's SHA-1 vectors", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(secret, new Date(59_000)), "287082");
  assert.equal(totp(secret, new Date(1_111_111_109_000)), "081804");
  assert.throws(() => totp("not base32!", new Date()), ESignerError);
});

test("a credential whose certificate doesn't match the key fails loudly", async () => {
  const hsm = rsa();
  const other = rsa();
  const certificate = createSelfSignedSealIdentity({ commonName: "x", privateKeyPem: other.privateKey, publicKeyPem: other.publicKey });
  const ssl = fakeSslCom(hsm, certificate.certificateChainPem, { eseal: true });
  const identity = await eSignerSealKey({ ...account, fetch: ssl.fetch }).identity();
  await assert.rejects(identity.sign!(new Uint8Array([1, 2, 3])), /does not match the seal certificate/);
});

test("a refused sign-in names the host and status", async () => {
  const call = (async () => new Response("invalid_grant", { status: 401 })) as typeof fetch;
  await assert.rejects(eSignerSealKey({ ...account, credentialId: "c", fetch: call }).identity(), /login\.ssl\.com answered 401/);
});
