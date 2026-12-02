import assert from "node:assert/strict";
import test from "node:test";

import { PDFDocument } from "pdf-lib";

import { sha256 } from "../src/canonical.ts";
import { freeze, PickError, type Draft } from "../src/model.ts";
import { draftToDoc, freezeDoc } from "../src/parts.ts";
import { addSignaturePage, checkMark, drawVersion } from "../src/pdf.ts";

const draft: Draft = {
  id: "d1",
  title: "Estimate",
  from: { name: "Northwind Plumbing", address: "12 Example St", email: "office@example.com" },
  to: { name: "Sam Rivera", address: "40 Sample Ave" },
  date: "2026-12-01",
  intro: "Replace the water heater in the basement.",
  items: [
    { id: "labour", text: "Labour", qty: 4, unit: "hr", unitCents: 9500 },
    { id: "tank", text: "40 gal tank heater", qty: 1, unitCents: 140000, kind: "choice", group: "heater", on: true },
    { id: "tankless", text: "Tankless heater", qty: 1, unitCents: 310000, kind: "choice", group: "heater" },
    { id: "pan", text: "Drain pan", qty: 1, unitCents: 6000, kind: "optional", on: false },
    { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2500, kind: "optional", on: true, qtyRange: { min: 1, max: 4 } },
  ],
  taxBps: 500,
  taxLabel: "GST",
  currency: "CAD",
  terms: "Valid for 30 days.",
  notices: ["You may cancel this contract from the day you enter into it until 10 days after you receive a copy of it."],
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

test("totals are worked out from the picks", () => {
  const { frozen } = freeze(draft, { choice: { heater: "tankless" }, on: { pan: true }, qty: { valve: 3 } }, 1);
  assert.deepEqual(frozen.lines.map((l) => l.id), ["labour", "tankless", "pan", "valve"]);
  assert.equal(frozen.subtotalCents, 38000 + 310000 + 6000 + 7500);
  assert.equal(frozen.taxCents, 18075);
  assert.equal(frozen.totalCents, 361500 + 18075);
  assert.deepEqual(frozen.left.map((l) => l.id), ["tank"]);
});

test("picks the sender did not allow are refused", () => {
  assert.throws(() => freeze(draft, { on: { labour: false } }, 1), PickError);
  assert.throws(() => freeze(draft, { choice: { heater: "pan" } }, 1), PickError);
  assert.throws(() => freeze(draft, { qty: { labour: 1 } }, 1), PickError);
  assert.throws(() => freeze(draft, { qty: { valve: 9 } }, 1), PickError);
  assert.throws(() => freeze(draft, { on: { nope: true } }, 1), PickError);
  assert.throws(() => freeze(draft, { on: { tank: true } }, 1), PickError);
});

test("the same version gives the same fingerprint and the same PDF bytes", async () => {
  const a = freezeDoc(draftToDoc(draft), {}, 1);
  const b = freezeDoc(draftToDoc(structuredClone(draft)), {}, 1);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.fingerprint, freezeDoc(draftToDoc(draft), { on: { pan: true } }, 1).fingerprint);
  const pdfA = await drawVersion(a.frozen, a.fingerprint);
  const pdfB = await drawVersion(b.frozen, b.fingerprint);
  assert.equal(sha256(pdfA), sha256(pdfB));
});

test("the signature page follows the shown pages", async () => {
  const { frozen, fingerprint } = freezeDoc(draftToDoc(draft), {}, 1);
  const shown = await drawVersion(frozen, fingerprint);
  const shownPages = (await PDFDocument.load(shown)).getPageCount();
  const doc = await addSignaturePage(shown, {
    title: frozen.title,
    n: 1,
    versionFingerprint: fingerprint,
    shownPdfSha256: sha256(shown),
    shownPages,
    signatures: [{ signerName: "Sam Rivera", typedName: "Sam Rivera", proof: "A code sent to s••@example.com", signedAt: "2026-12-01T18:00:00Z", mark: checkMark([[[10, 10], [200, 120], [400, 40]]]) }],
    consent: "I agree to version 1, total $1,550.25.",
    logHead: "0".repeat(64),
    logLength: 3,
    sealedBy: "a test install",
    demo: false,
  });
  assert.equal(doc.getPageCount(), shownPages + 1);
});

test("a mark must be points inside the pad", () => {
  assert.throws(() => checkMark("M0 0 L 10 10"));
  assert.throws(() => checkMark([[[0, 0], [5000, 1]]]));
  assert.throws(() => checkMark([[[0.5, 1], [2, 2]]]));
});
