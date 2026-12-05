import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { PDFDocument } from "pdf-lib";

import { defaultHome, fileSealKey, SealKeyError } from "../src/seal-key.ts";
import { saveSealedPdf } from "../src/seal/pdf-seal.ts";

function tempDir(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the seal key is made on first use and kept", async (t) => {
  const dir = join(tempDir(t), "home");
  const first = await fileSealKey({ dir, organization: "Northwind Plumbing" }).identity();

  const path = join(dir, "seal.pem");
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.match(readFileSync(path, "utf8"), /BEGIN PRIVATE KEY/);

  const certificate = new X509Certificate(first.certificateChainPem[0]!);
  assert.match(certificate.subject, /CN=yesdoc seal/);
  assert.match(certificate.subject, /O=Northwind Plumbing/);
  assert.ok(certificate.checkPrivateKey((await import("node:crypto")).createPrivateKey(first.privateKeyPem!)));

  const again = await fileSealKey({ dir }).identity();
  assert.deepEqual(again, first);
});

test("two installs starting at once share one key", async (t) => {
  const dir = tempDir(t);
  const [a, b] = await Promise.all([fileSealKey({ dir }).identity(), fileSealKey({ dir }).identity()]);
  assert.deepEqual(a, b);
  assert.deepEqual(await fileSealKey({ dir }).identity(), a);
});

test("the seal key refuses to live inside a repository", async (t) => {
  const repo = tempDir(t);
  mkdirSync(join(repo, ".git"));
  await assert.rejects(fileSealKey({ dir: join(repo, ".yesdoc") }).identity(), SealKeyError);
});

test("the home folder is YESDOC_HOME, or ~/.yesdoc", () => {
  assert.equal(defaultHome({ YESDOC_HOME: "/srv/yesdoc" }), "/srv/yesdoc");
  assert.match(defaultHome({}), /\.yesdoc$/);
});

test("the made key seals a PDF", async (t) => {
  const identity = await fileSealKey({ dir: tempDir(t) }).identity();
  const doc = await PDFDocument.create();
  doc.addPage();
  const sealed = await saveSealedPdf(doc, identity, { name: "yesdoc seal", reason: "Sealed by this install" });
  assert.ok(Buffer.from(sealed).includes("/ETSI.CAdES.detached"));
});
