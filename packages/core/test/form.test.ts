// Finding where people sign on an uploaded form, and drawing their marks there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import test from "node:test";

import { degrees, PDFDocument, PDFName } from "pdf-lib";

import { displayBox, displaySize, fillForm, kindOf, markForm, mergeForms, readForm, stampForm } from "../src/form.ts";
import { fillableForm, sampleForm } from "./form-fixture.ts";

const mark = [[[10, 10], [200, 120], [400, 40]]];

function grayscale(input: Uint8Array, width: number, height: number) {
  const bitmap = execFileSync("pdftoppm", ["-cropbox", "-singlefile", "-gray", "-r", "72", "-"],
    { input, stdio: "pipe", cwd: tmpdir(), timeout: 15_000 });
  const header = Buffer.from(`P5\n${width} ${height}\n255\n`);
  assert.ok(bitmap.subarray(0, header.length).equals(header));
  return bitmap.subarray(header.length);
}

test("rotated and cropped pages render preview, sender text and signer marks at the reviewed locations", async () => {
  const layout = { coordinates: "display" } as const;
  for (const angle of [0, 90, 180, 270, -90]) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([480, 680]);
    page.setCropBox(35, 50, 400, 600);
    page.setRotation(degrees(angle));
    const bytes = await doc.save();
    const info = (await readForm(bytes)).pages[0]!;
    const { width, height } = displaySize(info);
    assert.deepEqual([width, height], angle % 180 ? [600, 400] : [400, 600]);
    const fill = { kind: "text", text: "Sender", page: 1, x: 42, y: 72, w: 100, h: 20 } as const;
    const place = { kind: "signature", signer: "s", page: 1, x: width - 200, y: 160, w: 170, h: 24 } as const;
    const shown = await fillForm(bytes, [fill], layout);
    const preview = await markForm(shown, [place], { s: "Sam" }, layout);
    const final = await (await stampForm(shown, [place], [{ signer: "s", typedName: "Sam", signedAt: "2026-12-21T17:45:00Z", mark }], layout)).save();
    for (const input of [preview, final]) {
      // Verify actual rendered ink using a separate PDF implementation.
      const ink = grayscale(input, width, height);
      const inside = (box: typeof place | typeof fill, x: number, y: number) =>
        x >= box.x - 2 && x <= box.x + box.w + 2 && y >= box.y - 2 && y <= box.y + box.h + 2;
      let sender = 0, signer = 0;
      for (let i = 0; i < ink.length; ++i) {
        if (ink[i]! > 210) continue;
        const x = i % width, y = height - Math.floor(i / width);
        if (inside(fill, x, y)) sender++;
        else if (inside(place, x, y)) signer++;
        else assert.fail(`Ink outside both fields at ${x}, ${y} on the ${angle}° page`);
      }
      assert.ok(sender > 25 && signer > 50, `Both fields visible at ${angle}°`);
    }
  }
});

test("display coordinates clear only the underlying rotated widget, and older layouts keep raw positions", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 600]);
  page.setRotation(degrees(90));
  const form = doc.getForm();
  for (const [key, x, y] of [["First", 100, 400], ["Second", 150, 160]] as const)
    form.createTextField(key).addToPage(page, { x, y, width: 20, height: 100, borderWidth: 0 });
  const bytes = await doc.save();
  const fill = { kind: "check", page: 1, x: 100, y: 400, w: 20, h: 100 } as const;
  const display = displayBox(fill, (await readForm(bytes)).pages[0]!);
  assert.deepEqual(display, { ...fill, x: 400, y: 280, w: 100, h: 20 });
  for (const edited of [await fillForm(bytes, [fill]), await fillForm(bytes, [display], { coordinates: "display" })]) {
    const result = await PDFDocument.load(edited);
    assert.deepEqual(result.getForm().getFields().map(field => field.getName()), ["Second"]);
  }
});

test("a printed rule cannot make a filled or read-only widget a signing suggestion", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  for (const [id, y] of [["SellerSignature", 600], ["OwnerSignature", 500], ["BuyerSignature", 400]] as const) {
    page.drawLine({ start: { x: 50, y }, end: { x: 270, y }, thickness: 0.7 });
    page.drawText("Signature", { x: 50, y: y - 10, size: 7 });
    const field = doc.getForm().createTextField(id);
    field.addToPage(page, { x: 50, y, width: 220, height: 20, borderWidth: 0 });
    if (id === "SellerSignature") field.setText("Already completed");
    if (id === "OwnerSignature") field.enableReadOnly();
  }
  const { spots } = await readForm(await doc.save());
  assert.deepEqual(spots.filter(spot => !spot.suggested).map(spot => spot.field), ["BuyerSignature"]);
});

test("drawing on one copy of a repeated widget preserves other pages, including in merged packets", async () => {
  const doc = await PDFDocument.create();
  const field = doc.getForm().createTextField("Name");
  const pages = [doc.addPage(), doc.addPage()];
  for (const page of pages) field.addToPage(page, { x: 50, y: 400, width: 220, height: 20 });
  field.setText("Existing name");
  // The page reference is optional. Membership of the page's annotation
  // array is what determines which widgets are actually visible there.
  for (const widget of field.acroField.getWidgets()) widget.dict.delete(PDFName.of("P"));
  const original = await doc.save();
  const merged = await mergeForms([original, original]);
  for (const bytes of [original, merged]) {
    const stamped = await fillForm(bytes, [{ kind: "text", text: "New name", page: 1, x: 50, y: 400, w: 220, h: 20 }]);
    const result = await PDFDocument.load(stamped);
    const counts = result.getPages().map(page => page.node.Annots()?.size() ?? 0);
    assert.deepEqual(counts, bytes === original ? [0, 1] : [0, 1, 1, 1]);
    if (bytes === original) {
      const saved = result.getForm().getTextField("Name");
      assert.equal(saved.acroField.getWidgets().length, 1);
      assert.equal(saved.getText(), "Existing name");
    }
  }
});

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

test("fillable fields keep initial deposits separate from initials and accept only valid model suggestions", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const names = ["BuyerInitialDeposit", "InitialPayment", "BuyerInitials", "ParaphesDuVendeur", "NomEnLettresMoulees", "Firma"];
  names.forEach((name, i) => doc.getForm().createTextField(name).addToPage(page, { x: 50, y: 500 - i * 60, width: 140, height: 22 }));
  const bytes = await doc.save();
  const fields = async (choice: string, probability: number) => {
    const { spots } = await readForm(bytes, { decide: async ({ questions }) =>
      Object.fromEntries(Object.entries(questions).filter(([, q]) => q.instructions.includes('"Firma"')).map(([key]) => [key, { choice, probability }])) });
    return Object.fromEntries(spots.filter(spot => spot.field).map(spot => [spot.field, spot.kind]));
  };
  const found = { BuyerInitials: "initials", ParaphesDuVendeur: "initials", NomEnLettresMoulees: "name" };
  assert.deepEqual(await fields("signature", 0.98), { ...found, Firma: "signature" });
  assert.deepEqual(await fields("signature", 0.1), found);
  assert.deepEqual(await fields("signature", 99), found);
  assert.deepEqual(await fields("constructor", 1), found);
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
  const marked = await markForm(original, narrowPlaces, { s1: "Christopher Alexander-Hamilton", s2: "Jo Olson" });
  assert.equal((await PDFDocument.load(marked)).getPageCount(), 2);
  const stamped = await stampForm(original, narrowPlaces, [
    { signer: "s1", typedName: "Christopher Alexander-Hamilton", signedAt: "2026-12-09T18:00:00Z", mark },
    { signer: "s2", typedName: "Jo Olson", signedAt: "2026-12-09T18:05:00Z", mark },
  ]);
  assert.equal((await PDFDocument.load(await stamped.save())).getPageCount(), 2);
});

test("long printed names and narrow signatures stay inside their own fields", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  const places = [
    { signer: "s", kind: "signature" as const, page: 1, x: 48, y: 128, w: 35, h: 9 },
    { signer: "s", kind: "name" as const, page: 1, x: 48, y: 75, w: 110, h: 18 },
  ];
  const typedName = "Alexandre Émile Olivier Jean-Pierre Montgomery-Hamilton";
  const stamped = await stampForm(await doc.save(), places, [{ signer: "s", typedName, signedAt: "2026-12-02T18:00:00Z", mark }]);
  const bytes = await stamped.save();
  assert.equal((await readForm(bytes)).pages[0]!.text.trim(), typedName);
  const ink = grayscale(bytes, 300, 300);
  const counts = [0, 0];
  for (let i = 0; i < ink.length; ++i) {
    if (ink[i]! > 210) continue;
    const x = i % 300, y = 300 - Math.floor(i / 300);
    const index = places.findIndex(p => x >= p.x - 1 && x <= p.x + p.w + 1 && y >= p.y - 1 && y <= p.y + p.h + 1);
    assert.ok(index >= 0, `Unexpected ink at ${x}, ${y}`);
    counts[index] = counts[index]! + 1;
  }
  assert.ok(counts.every(count => count > 15));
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
