// The checker against real seals from @yesdoc/core. The core is only used
// here, at test time, to make sealed files; nothing from it ships in this
// package.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";

import { PDFDocument, StandardFonts } from "pdf-lib";

import { createSelfSignedSealIdentity, saveSealedPdf, type SealIdentity } from "../../core/src/seal/pdf-seal.ts";
import { pdfDate, sha256Hex, verifyPdf } from "../src/index.ts";

function makeIdentity(): SealIdentity {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });

  return createSelfSignedSealIdentity({
    commonName: "Northwind yesdoc seal",
    organization: "Northwind Plumbing",
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
  });
}

async function makePdf(): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);

  page.drawText("Signed agreement", { font: await pdf.embedFont(StandardFonts.Helvetica), x: 72, y: 700 });

  return pdf;
}

const identity = makeIdentity();
const signingTime = new Date("2026-12-01T10:30:00Z");
const sealed = await saveSealedPdf(await makePdf(), identity, {
  name: "yesdoc",
  reason: "Sealed by this install",
  signingTime,
});

/** Where the seal's hex sits in the file: [after "<", at ">"). */
function gap(bytes: Uint8Array): [number, number] {
  const match = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(Buffer.from(bytes).toString("latin1"));
  const [, b, c] = match!.slice(1).map(Number) as [number, number, number, number];

  return [b + 1, c - 1];
}

test("a freshly sealed PDF is intact", async () => {
  const result = await verifyPdf(sealed);
  const [signature] = result.signatures;

  assert.equal(result.status, "intact");
  assert.equal(result.size, sealed.length);
  assert.equal(result.sha256, createHash("sha256").update(sealed).digest("hex"));
  assert.equal(result.signatures.length, 1);
  assert.deepEqual(signature!.problems, []);
  assert.equal(signature!.byteRange[0], 0);
  assert.equal(signature!.coversWholeFile, true);
  assert.equal(signature!.digestAlgorithm, "SHA-256");
  assert.equal(signature!.digestMatches, true);
  assert.equal(signature!.signatureValid, true);
  assert.equal(signature!.subFilter, "ETSI.CAdES.detached");
  assert.equal(signature!.signedAt, signingTime.toISOString());
  assert.equal(signature!.timestamped, false);
  assert.deepEqual(signature!.certificate, {
    sha256: createHash("sha256")
      .update(Buffer.from(identity.certificateChainPem[0]!.replace(/-----[^-]+-----|\s/g, ""), "base64"))
      .digest("hex"),
    commonName: "Northwind yesdoc seal",
    organization: "Northwind Plumbing",
    selfSigned: true,
  });
});

test("an ArrayBuffer works as well as bytes", async () => {
  const buffer = sealed.buffer.slice(sealed.byteOffset, sealed.byteOffset + sealed.byteLength) as ArrayBuffer;

  assert.equal((await verifyPdf(buffer)).status, "intact");
  assert.equal(await sha256Hex(buffer), createHash("sha256").update(sealed).digest("hex"));
});

test("changing one byte the seal covers breaks it", async () => {
  const tampered = new Uint8Array(sealed);

  tampered[10] = tampered[10] === 0x41 ? 0x42 : 0x41;

  const result = await verifyPdf(tampered);

  assert.equal(result.status, "broken");
  assert.equal(result.signatures[0]!.digestMatches, false);
  assert.match(result.signatures[0]!.problems.join(" "), /changed after it was sealed/);
});

test("a changed signature value is caught even though the digest matches", async () => {
  const tampered = new Uint8Array(sealed);
  const [start, end] = gap(tampered);
  const hex = Buffer.from(tampered.subarray(start, end)).toString("latin1");
  // The CMS ends with the signature value; its last byte is the last non-padding byte.
  const lastHexDigit = hex.replace(/(00)+$/, "").length - 1;
  const position = start + lastHexDigit;

  tampered[position] = tampered[position] === 0x31 ? 0x32 : 0x31;

  const result = await verifyPdf(tampered);

  assert.equal(result.status, "broken");
  assert.equal(result.signatures[0]!.digestMatches, true);
  assert.equal(result.signatures[0]!.signatureValid, false);
  assert.match(result.signatures[0]!.problems.join(" "), /signature does not match/);
});

test("bytes added after the seal are reported", async () => {
  const update = new TextEncoder().encode("\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
  const appended = new Uint8Array(sealed.length + update.length);

  appended.set(sealed);
  appended.set(update, sealed.length);

  const result = await verifyPdf(appended);

  assert.equal(result.status, "appended");
  assert.equal(result.signatures[0]!.digestMatches, true);
  assert.equal(result.signatures[0]!.signatureValid, true);
  assert.equal(result.signatures[0]!.coversWholeFile, false);
});

test("a trailing newline after the seal is not an addition", async () => {
  const padded = new Uint8Array(sealed.length + 1);

  padded.set(sealed);
  padded[sealed.length] = 0x0a;

  assert.equal((await verifyPdf(padded)).status, "intact");
});

test("a gap that holds more than the seal is refused", async () => {
  const tampered = new Uint8Array(sealed);
  const [start] = gap(tampered);

  tampered[start + 4] = "x".charCodeAt(0);

  const result = await verifyPdf(tampered);

  assert.equal(result.status, "broken");
  assert.match(result.signatures[0]!.problems.join(" "), /something other than the seal/);
});

test("a byte range that skips the start of the file is refused", async () => {
  const text = Buffer.from(sealed).toString("latin1");
  const moved = Buffer.from(text.replace(/\/ByteRange\s*\[\s*0 /, (found) => found.replace(/0 $/, "1 ")), "latin1");
  const result = await verifyPdf(new Uint8Array(moved));

  assert.equal(result.status, "broken");
  assert.match(result.signatures[0]!.problems.join(" "), /does not fit this file/);
});

test("a PDF without a seal is unsealed", async () => {
  const plain = await (await makePdf()).save();
  const result = await verifyPdf(plain);

  assert.equal(result.status, "unsealed");
  assert.deepEqual(result.signatures, []);
});

test("bytes that are not a PDF do not throw", async () => {
  assert.equal((await verifyPdf(new Uint8Array([1, 2, 3]))).status, "unsealed");
  assert.equal((await verifyPdf(new TextEncoder().encode("/ByteRange [0 5 9 1] <zz>"))).status, "broken");
});

test("PDF dates are read with their time zone", () => {
  assert.equal(pdfDate("D:20261201103000Z"), "2026-12-01T10:30:00.000Z");
  assert.equal(pdfDate("D:20261201033000-07'00'"), "2026-12-01T10:30:00.000Z");
  assert.equal(pdfDate("D:20261201"), "2026-12-01T00:00:00.000Z");
  assert.equal(pdfDate("yesterday"), null);
});
