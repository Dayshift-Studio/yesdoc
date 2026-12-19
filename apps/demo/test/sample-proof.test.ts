import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { verifyPdf } from "@yesdoc/verify";
import { homeExamples, sampleForSelf } from "../src/home-examples.ts";
import { SAMPLE_PDF_SHA256 } from "../src/sample-proof.ts";

test("the fence quote addresses the same customer in the request, preview and send-to-self sample", () => {
  const sample = homeExamples().cases.find(c => c.slug === "fence")!;
  assert.equal(sample.company, "Meridian Fence Systems");
  assert.equal(sample.quotes[0]![0], sample.company);
  assert.match(sample.request, /^Quote Erin /);
  assert.equal(sample.client, "Erin McLeod");
  assert.equal(sample.signer, sample.client);
  const draft = sampleForSelf("fence", "2026-12-11", "plus1wide")!;
  assert.equal(draft.from.name, sample.company);
  assert.equal(draft.to.name, sample.client);
  assert.equal(draft.signers[0]!.name, sample.client);
});

test("the public example is a sealed demo with the fence quote, its deposit and no real signing identity", async () => {
  const bytes = await readFile(new URL("../public/sample.pdf", import.meta.url));
  const result = await verifyPdf(bytes);
  assert.equal(result.status, "intact");
  assert.equal(result.sha256, SAMPLE_PDF_SHA256);
  assert.equal(result.signatures.length, 1);
  const [seal] = result.signatures;
  assert.equal(seal?.coversWholeFile, true);
  assert.equal(seal?.certificate?.commonName, "YesDoc sample only");
  assert.equal(seal?.certificate?.selfSigned, true);
  const text = execFileSync("pdftotext", ["-layout", "-", "-"], { input: bytes, encoding: "utf8" });
  const pages = text.split("\f").filter((page) => page.trim());
  assert.equal(pages.length, 2);
  for (const label of ["Fictional example", "Meridian Fence Systems", "Erin McLeod", "Western red cedar", "Matching gate", "4,600.00", "350.00", "4,950.00", "1,237.50", "3,712.50"]) {
    assert.ok(pages[0]!.includes(label), label);
  }
  assert.match(pages[1]!, /DEMO:.*no proof of who signed/);
  assert.match(pages[1]!, /Erin McLeod/);
  assert.match(pages[1]!, /https:\/\/yesdoc\.app\/check/);
  // Alter one covered byte without disrupting the PDF structure.
  const changed = Buffer.from(bytes);
  changed[7] = changed[7] === 55 ? 54 : 55;
  assert.equal((await verifyPdf(changed)).status, "broken");
});
