// Finding where people sign on an uploaded form, and drawing their marks there.

import assert from "node:assert/strict";
import test from "node:test";

import { PDFDocument } from "pdf-lib";

import { readForm, stampForm } from "../src/form.ts";
import { fillableForm, sampleForm } from "./form-fixture.ts";

const mark = [[[10, 10], [200, 120], [400, 40]]];

test("a fillable form's signature, initials and date fields are taken by name, and filled fields left alone", async () => {
  const { spots } = await readForm(await fillableForm());
  const byField = Object.fromEntries(spots.filter((spot) => spot.field).map((spot) => [spot.field, spot.kind]));
  assert.deepEqual(byField, { Buyer1Signature: "signature", Buyer1_Date_Signed: "date", BUYER_2_SIG: "signature", Buyer1Initials: "initials", Buyer2Initials: "initials" });
  const sig = spots.find((spot) => spot.field === "Buyer1Signature")!;
  assert.deepEqual([sig.x, sig.y], [50, 200]);
  assert.ok(Math.abs(sig.w - 220) <= 2 && Math.abs(sig.h - 18) <= 2);
  // No suggested initials: the form has its own.
  assert.equal(spots.some((spot) => spot.suggested), false);
});

test("stamping takes away only the fields it draws in, so nothing covers a mark and the filled-in price stays", async () => {
  const original = await fillableForm();
  const { spots } = await readForm(original);
  const at = (name: string) => {
    const { page, x, y, w, h } = spots.find((spot) => spot.field === name)!;
    return { page, x, y, w, h };
  };
  const stamped = await stampForm(original, [{ signer: "a", kind: "signature", ...at("Buyer1Signature") }, { signer: "a", kind: "initials", ...at("Buyer1Initials") }, { signer: "b", kind: "signature", ...at("BUYER_2_SIG") }], [{ signer: "a", typedName: "Sam Rivera", signedAt: "2026-12-02T18:00:00Z", mark }]);
  const left = (await PDFDocument.load(await stamped.save())).getForm().getFields().map((field) => field.getName()).sort();
  // B hasn't signed, so their field stays for now.
  assert.deepEqual(left, ["BUYER_2_SIG", "Buyer1_Date_Signed", "Buyer2Initials", "PurchasePrice", "Signature1"]);
});

test("a flat form's places come from its printed lines and labels", async () => {
  const { spots } = await readForm(await sampleForm());
  assert.deepEqual(
    spots.filter((spot) => spot.page === 2).map((spot) => `${spot.kind}:${spot.label}`),
    ["signature:Signature of Seller", "date:Date", "signature:Signature of Seller", "date:Date", "name:Print name of Brokerage Representative", "initials:Seller's Initials", "initials:Seller's Initials"],
  );
});
