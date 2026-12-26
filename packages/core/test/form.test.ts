// Finding where people sign on an uploaded form, and drawing their marks there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { concatTransformationMatrix, degrees, PDFDocument } from "pdf-lib";

import { fillForm, kindOf, markForm, mergeForms, pageSizes, readForm, stampForm, turned } from "../src/form.ts";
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

test("real estate roles and Date / Time labels are recognized, and narrow signature boxes stamp cleanly", async () => {
  assert.equal(kindOf("Co-Purchaser"), "signature");
  assert.equal(kindOf("Listing Agent"), "signature");
  assert.equal(kindOf("Designated Representative"), "signature");
  assert.equal(kindOf("Date / Time"), "date");
  assert.equal(kindOf("Date & Time"), "date");

  const original = await sampleForm();
  const narrowPlaces = [
    { signer: "s1", kind: "signature" as const, page: 2, x: 54, y: 400, w: 95, h: 18 },
    { signer: "s2", kind: "initials" as const, page: 2, x: 200, y: 400, w: 36, h: 20 },
  ];
  const marked = await markForm(original, narrowPlaces, { s1: "Christopher Alexander-Hamilton", s2: "Jo Olson" }, { unsigned: true });
  assert.equal((await PDFDocument.load(marked)).getPageCount(), 2);
  assert.match((await readForm(marked)).pages.map((page) => page.text).join("\n"), /Not signed yet/);
  const stamped = await stampForm(original, narrowPlaces, [
    { signer: "s1", typedName: "Christopher Alexander-Hamilton", signedAt: "2026-12-09T18:00:00Z", mark },
    { signer: "s2", typedName: "Jo Olson", signedAt: "2026-12-09T18:05:00Z", mark },
  ]);
  assert.equal((await PDFDocument.load(await stamped.save())).getPageCount(), 2);
  assert.doesNotMatch((await readForm(await stamped.save())).pages.map((page) => page.text).join("\n"), /Not signed yet/);
});

test("readForm fails fast on corrupted or unreadable PDFs before spot detection", async () => {
  await assert.rejects(() => readForm(new TextEncoder().encode("%PDF-1.7\nnot a valid pdf body")), /could not be opened for signing/i);
});

test("sender and signer text reflows without losing the end of a condition", async () => {
  const form = await PDFDocument.create();
  form.addPage([612, 792]);
  const original = await form.save();
  const box = { kind: "text" as const, page: 1, x: 50, y: 250, w: 145, h: 26 };
  const text = "Offer expires at 5 pm on Friday unless extended in writing by both parties.";
  const sender = await fillForm(original, [{ ...box, text }]);
  const signer = await stampForm(original, [{ ...box, signer: "a", id: "condition" }], [
    { signer: "a", typedName: "Pat Olson", signedAt: "2026-12-02T18:00:00Z", mark, fields: { condition: text } },
  ]);
  for (const bytes of [sender, await signer.save()]) {
    assert.equal((await readForm(bytes)).pages[0]!.text.replace(/\s+/g, " ").trim(), text);
  }
});

test("the PDF renderer refuses overflowing lines, long words and unsupported glyphs", async () => {
  const original = await sampleForm();
  const box = { kind: "text" as const, page: 1, x: 50, y: 250, w: 120, h: 18 };
  for (const text of ["One line\nAnother", "W".repeat(60), "Buyer 王"]) {
    const problem = /does not fit|cannot display/;
    await assert.rejects(fillForm(original, [{ ...box, text }]), problem);
    await assert.rejects(stampForm(original, [{ ...box, signer: "a" }], [
      { signer: "a", typedName: "Pat Olson", signedAt: "2026-12-02T18:00:00Z", mark, fields: { f0: text } },
    ]), problem);
  }
});

test("fillForm stamps sender text and vector checkmarks cleanly and mergeForms combines multiple PDFs in order", async () => {
  const original = await sampleForm();
  const filled = await fillForm(original, [
    { kind: "text", text: "12 Elm St, Victoria BC", page: 1, x: 72, y: 600, w: 200, h: 16 },
    { kind: "text", text: "Subject to buyer financing approval and satisfactory home inspection within 7 business days.", page: 1, x: 72, y: 500, w: 180, h: 48 },
    { kind: "check", page: 1, x: 54, y: 600, w: 14, h: 14 },
  ]);
  const read = await readForm(filled);
  assert.equal(read.pages.length, 2);
  assert.match(read.pages[0]!.text, /12 Elm St, Victoria BC/);
  assert.match(read.pages[0]!.text, /Subject to buyer financing/);

  const merged = await mergeForms([filled, original]);
  const mergedRead = await readForm(merged);
  assert.equal(mergedRead.pages.length, 4);
  assert.match(mergedRead.pages[0]!.text, /12 Elm St, Victoria BC/);
});

test("a page that is shown turned finds its places and takes ink the right way up", async () => {
  const mark = [[[0, 150], [500, 0], [1000, 150]]] as never;
  for (const turn of [90, 180, 270]) {
    const doc = await PDFDocument.create();
    const side = turn !== 180;
    // Letter paper as it is read, stored turned, with a crop box that doesn't start at 0.
    const [w, h] = side ? [792, 612] : [612, 792];
    const page = doc.addPage([w + 20, h + 30]);
    page.setCropBox(10, 20, w, h);
    page.setRotation(degrees(turn));
    const [right, top] = [10 + w, 20 + h];
    page.pushOperators(concatTransformationMatrix(...(turn === 90 ? [0, 1, -1, 0, right, 20] : turn === 180 ? [-1, 0, 0, -1, right, top] : [0, -1, 1, 0, 10, top]) as [number, number, number, number, number, number]));
    page.drawLine({ start: { x: 50, y: 520 }, end: { x: 270, y: 520 }, thickness: 0.7 });
    page.drawText("Signature of Seller", { x: 50, y: 510, size: 7 });
    page.drawLine({ start: { x: 300, y: 520 }, end: { x: 420, y: 520 }, thickness: 0.7 });
    page.drawText("Date", { x: 300, y: 510, size: 7 });
    const bytes = await doc.save();
    const { pages, spots } = await readForm(bytes);
    assert.deepEqual(pageSizes(pages), [{ page: 1, width: w, height: h, rotate: turn }]);
    assert.match(pages[0]!.text, /Signature of Seller\s+Date/);
    const places = spots.filter(spot => !spot.suggested).map(({ kind, page, x, y, w, h }) => ({ signer: "a", kind, page, x, y, w, h }));
    assert.deepEqual(places.map(place => place.kind).sort(), ["date", "signature"]);
    const note = turned({ x: 60, y: 300, w: 60, h: 70 }, { width: 612, height: 792 }, 360 - turn);
    const filled = await fillForm(bytes, [{ kind: "text", text: "Closing costs are shared", page: 1, ...note }]);
    const signed = await (await stampForm(filled, places, [{ signer: "a", typedName: "Sam Rivera", signedAt: "2026-12-02T18:00:00Z", mark }])).save();
    // pdftotext reports each word where a person sees it, measured from the top.
    const words = [...execFileSync("pdftotext", ["-cropbox", "-bbox", "-", "-"], { input: signed, encoding: "utf8" })
      .matchAll(/xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)">([^<]*)</g)]
      .map(([, x, y, x2, y2, word]) => ({ x: +x!, y: +y!, w: +x2! - +x!, h: +y2! - +y!, word }));
    const at = (word: string) => words.find(one => one.word === word) ?? assert.fail(`${word} is missing at ${turn}`);
    for (const word of ["Closing", "signed", "2026"]) assert.ok(at(word).w > at(word).h, `${word} reads across at ${turn}`);
    assert.ok(at("2026").x > 300 && at("2026").x < 420 && at("2026").y > 792 - 545 && at("2026").y < 792 - 510);
    assert.ok(at("signed").x > 50 && at("signed").x < 270);
    assert.ok(at("Closing").x >= 60 && at("shared").y > at("Closing").y, "words wrap down the box");
  }
});

test("a place laid along the lines of a turned page keeps running along them", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).setRotation(degrees(90));
  const wide = { signer: "a", kind: "name" as const, page: 1, x: 100, y: 400, w: 200, h: 20 };
  const signed = await (await stampForm(await doc.save(), [wide], [{ signer: "a", typedName: "Rivera", signedAt: "2026-12-02T18:00:00Z", mark: [] }])).save();
  const [, x, y, x2, y2] = /xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)">Rivera/.exec(execFileSync("pdftotext", ["-bbox", "-", "-"], { input: signed, encoding: "utf8" }))!;
  assert.ok(+y2! - +y! > +x2! - +x!);
});
