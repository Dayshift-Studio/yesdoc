import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { check, type Doc } from "@yesdoc/schema";

import { freeze, PickError, type Draft, type Picks } from "../src/model.ts";
import { sha256 } from "../src/canonical.ts";
import { answersOf, draftToDoc, freezeDoc, picksToAnswers, previewDoc } from "../src/parts.ts";
import type { PdfLook } from "../src/brand.ts";
import { drawStatement, drawVersion } from "../src/pdf.ts";
import { checkDoc } from "../src/service.ts";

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
    { id: "terms", text: "Permit", qty: 1, unitCents: 3333 },
  ],
  taxBps: 500,
  taxLabel: "GST",
  currency: "CAD",
  terms: "Valid for 30 days.",
  notices: ["You may cancel within 10 days.", "Prices include disposal."],
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

test("a proposal turned into parts is a valid document", () => {
  const doc = draftToDoc(draft);
  assert.deepEqual(check(doc), []);
  assert.deepEqual(doc.parts.map((p) => `${p.kind}:${p.id}`), [
    "text:intro", "lines:lines", "heading:terms-heading", "text:terms-2", "notice:notice", "notice:notice-2",
  ]);
  assert.deepEqual(check(draftToDoc({ ...draft, intro: undefined, terms: undefined, notices: undefined, taxLabel: undefined })), []);
});

test("parts freeze to the same lines and totals as the proposal", () => {
  const every: Picks[] = [
    {},
    { choice: { heater: "tankless" }, on: { pan: true }, qty: { valve: 3 } },
    { on: { valve: false, pan: false } },
    { choice: { heater: "tank" }, qty: { valve: 4 }, on: { pan: true, valve: true } },
  ];
  for (const picks of every) {
    const old = freeze(draft, picks, 3).frozen;
    const { frozen, fingerprint } = freezeDoc(draftToDoc(draft), picksToAnswers(picks), 3);
    const lines = frozen.parts.find((p) => p.kind === "lines")!;
    assert.ok(lines.kind === "lines");
    assert.deepEqual(lines.lines, old.lines);
    assert.deepEqual(lines.left, old.left);
    assert.deepEqual(
      [frozen.subtotalCents, frozen.taxBps, frozen.taxLabel, frozen.taxCents, frozen.totalCents, frozen.n],
      [old.subtotalCents, old.taxBps, old.taxLabel, old.taxCents, old.totalCents, 3],
    );
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
  }
  const a = freezeDoc(draftToDoc(draft), {}, 1).fingerprint;
  assert.equal(freezeDoc(draftToDoc(draft), {}, 1).fingerprint, a);
  assert.notEqual(freezeDoc(draftToDoc(draft), { qty: { valve: 3 } }, 1).fingerprint, a);
});

const listing: Doc = {
  yesdoc: 1,
  id: "listing",
  title: "Listing proposal",
  from: { name: "Dana Okafor Realty" },
  to: { name: "Sam Rivera" },
  date: "2026-12-01",
  currency: "CAD",
  parts: [
    { kind: "lines", id: "marketing", items: [{ id: "photos", text: "Photography", qty: 1, unitCents: 45000 }] },
    { kind: "choice", id: "open-house", ask: "Open house in the first week?", options: [{ id: "yes", text: "Yes" }, { id: "no", text: "No" }] },
    { kind: "choice", id: "sign", ask: "Sign on the lawn?", options: [{ id: "yes", text: "Yes" }, { id: "no", text: "No" }], picked: "yes" },
    { kind: "field", id: "list-date", ask: "When would you like to list?", type: "date", min: "2026-12-08" },
    { kind: "field", id: "notes", ask: "Anything I should know?", type: "text", required: false },
    { kind: "lines", id: "extras", items: [{ id: "staging", text: "Staging", qty: 2, unitCents: 30000, kind: "optional", qtyRange: { min: 1, max: 6 } }] },
    { kind: "acknowledge", id: "ack-fee", text: "I understand the fee is due on closing." },
  ],
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

test("the reader's answers are written into the frozen parts", () => {
  const { frozen } = freezeDoc(
    listing,
    { choice: { "open-house": "no" }, field: { "list-date": "2026-12-15", notes: " " }, ack: { "ack-fee": true }, on: { staging: true }, qty: { staging: 3 } },
    1,
  );
  assert.deepEqual(frozen.parts.slice(1, 5), [
    { kind: "choice", id: "open-house", ask: "Open house in the first week?", picked: { id: "no", text: "No" }, left: [{ id: "yes", text: "Yes" }] },
    { kind: "choice", id: "sign", ask: "Sign on the lawn?", picked: { id: "yes", text: "Yes" }, left: [{ id: "no", text: "No" }] },
    { kind: "field", id: "list-date", ask: "When would you like to list?", type: "date", value: "2026-12-15" },
    { kind: "field", id: "notes", ask: "Anything I should know?", type: "text", value: undefined },
  ]);
  assert.deepEqual(frozen.parts[6], { kind: "acknowledge", id: "ack-fee", text: "I understand the fee is due on closing.", ticked: true });
  // Lines in two parts add up to one total; no tax set means none.
  assert.equal(frozen.subtotalCents, 45000 + 90000);
  assert.deepEqual([frozen.taxBps, frozen.taxCents, frozen.totalCents], [0, 0, 135000]);
});

test("nothing is frozen while something is wrong or unanswered", () => {
  const answered = { choice: { "open-house": "no" }, field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true } };
  assert.throws(() => freezeDoc(listing, {}, 1), (e) => e instanceof PickError && /Still to answer: Open house/.test(e.message));
  assert.throws(() => freezeDoc(listing, { ...answered, ack: {} }, 1), /Still to tick/);
  assert.throws(() => freezeDoc(listing, { ...answered, field: { "list-date": "2026-12-02" } }, 1), /on or after 2026-12-08/);
  assert.throws(() => freezeDoc(listing, { ...answered, qty: { staging: 7 } }, 1), /from 1 to 6/);
  assert.throws(() => freezeDoc({ ...listing, currency: "dollars" }, answered, 1), /three capital letters/);
  assert.doesNotThrow(() => freezeDoc(listing, answered, 1));
});

test("the live page keeps good answers when one is refused, and lists what is left", () => {
  const { shown, answers, problems, todo } = previewDoc(listing, {
    choice: { "open-house": "maybe" },
    field: { "list-date": "2026-12-01", notes: "The dog is friendly." },
    on: { staging: true },
    qty: { staging: 9 },
  });
  assert.deepEqual(problems.map((p) => p.at), ["qty.staging", "choice.open-house", "field.list-date"]);
  assert.deepEqual(answers, { on: { staging: true }, qty: {}, choice: {}, field: { notes: "The dog is friendly." } });
  assert.deepEqual(todo.map((p) => p.at), ["choice.open-house", "field.list-date", "ack.ack-fee"]);
  assert.equal(shown.totalCents, 45000 + 60000);
  const open = shown.parts.find((p) => p.id === "open-house");
  assert.ok(open?.kind === "choice" && open.picked === undefined && open.left.length === 2);
  const ack = shown.parts.find((p) => p.id === "ack-fee");
  assert.ok(ack?.kind === "acknowledge" && ack.ticked === false);
  assert.deepEqual(previewDoc(listing).todo.length, 3);
});

test("the answers behind a frozen version can be read back", () => {
  const given = { choice: { "open-house": "no" }, field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true }, on: { staging: true }, qty: { staging: 3 } };
  const { frozen, fingerprint } = freezeDoc(listing, given, 1);
  const back = answersOf(listing, frozen);
  assert.deepEqual(back, { on: { staging: true }, group: {}, qty: { staging: 3 }, choice: { "open-house": "no", sign: "yes" }, field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true } });
  assert.equal(freezeDoc(listing, back, 1).fingerprint, fingerprint);
});

// Test the glyph positions in the file, not just the text the signer can copy.
function checkPrintArea(pdf: Uint8Array) {
  const bbox = execFileSync("pdftotext", ["-bbox", "-", "-"], { input: pdf, encoding: "utf8" });
  assert.match(bbox, /<page /);
  for (const [, body] of bbox.matchAll(/<page [^>]*>([\s\S]*?)<\/page>/g)) {
    const words = [...body!.matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)">([^<]*)<\/word>/g)]
      .map(([, x, y, right, bottom, value]) => ({ x: Number(x), y: Number(y), right: Number(right), bottom: Number(bottom), value }));
    assert.ok(words.length);
    for (const [i, word] of words.entries()) {
      assert.ok(word.x >= 53 && word.right <= 559, `Outside the print area: ${word.value}`);
      for (const other of words.slice(0, i)) {
        const overlap = Math.min(word.right, other.right) - Math.max(word.x, other.x);
        const height = Math.min(word.bottom, other.bottom) - Math.max(word.y, other.y);
        assert.ok(overlap < 1 || height < 4, `Overlapping text: ${word.value} and ${other.value}`);
      }
    }
  }
  return execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
}

test("printed quantities and headings never cover descriptions, and long references survive wrapping", async () => {
  const reference = "https://files.example.test/" + "asset-release-".repeat(10) + "final.pdf";
  const { frozen, fingerprint } = freezeDoc({ ...listing, currency: "USD", parts: [
    { kind: "lines", id: "scope", title: "On-site production, creative editing and transfer of all final files for the studio and its partners", items: [
      { id: "report", text: "Production reporting and publishing with two rounds of revisions", qty: 6, unit: "month", unitCents: 85000 },
      { id: "edit", text: "Audio restoration, transcription and final editing for distribution", qty: 12, unit: "studio sessions", unitCents: 9000 },
    ] },
    { kind: "text", id: "delivery", text: reference },
  ] }, {}, 1);
  const printed = checkPrintArea(await drawVersion(frozen, fingerprint));
  assert.ok(printed.replace(/\s/g, "").includes(reference));
  assert.match(printed, /6\s+months/);
  assert.match(printed, /\$1,080\.00/);
  assert.match(printed, /Total\s+\$[\d,]+\.\d\d USD\b/);
  assert.ok(frozen.parts[0]?.kind === "lines");
  assert.equal(frozen.parts[0].lines[0]!.unit, "month");
});

test("a multi-page table keeps long labels, prices and page numbers in the print area", async () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    id: `line-${index}`, text: `Item${index}` + "bx0123456789".repeat(36) + "EndOfLine", qty: 1, unitCents: 2150,
  }));
  const { frozen, fingerprint } = freezeDoc({ ...listing, parts: [
    { kind: "lines", id: "scope", items },
  ] }, {}, 1);
  const printed = checkPrintArea(await drawVersion(frozen, fingerprint));
  assert.match(printed, /page 1 of [2-9]/);
  const lines = [...printed.matchAll(/Item\d[\s\S]*?EndOfLine/g)];
  assert.deepEqual(lines.map(([value]) => value.replace(/\s+\d\s+\$21\.50\s+\$21\.50/, "").replace(/\s/g, "")), items.map(item => item.text));
  assert.match(printed, /\$215\.00/);
});

test("branded copies keep long contact details separate from the name or wordmark", async () => {
  const from = {
    name: "Example Architecture and Urban Planning Services Limited",
    address: "100 Example Boulevard, Suite 204, Second Street Professional Building, Vancouver, BC V0M 0A0",
    email: "estimating.projectmanagement+agreement@urban-planning-services.example.test", phone: "604 555 0100",
  };
  const { frozen, fingerprint } = freezeDoc({ ...listing, from, parts: [{ kind: "text", id: "session", text: "Studio booking" }] }, {}, 1);
  const look: PdfLook = { name: from.name, accent: [0.1, 0.2, 0.3], ink: [0.1, 0.1, 0.1], serif: false, band: [0.1, 0.2, 0.3] };
  const mark = { text: "Example Architecture and Planning", color: look.ink, bold: true };
  for (const design of [look, { ...look, band: undefined, serif: true }, { ...look, wordmark: [mark] }]) {
    const pdf = await drawVersion(frozen, fingerprint, undefined, design);
    const printed = checkPrintArea(pdf);
    if (design.wordmark) {
      // Typed marks and the contact block beneath them sit on white paper even for a dark brand.
      const xml = execFileSync("pdftohtml", ["-i", "-xml", "-stdout", "-", "-"], { input: pdf, encoding: "utf8" });
      assert.match(xml, /<fontspec /);
      assert.doesNotMatch(xml, /color="#ffffff"/i);
    }
    assert.ok(printed.includes(from.email));
    assert.ok(printed.replace(/\s/g, "").includes(from.address.replace(/\s/g, "")));
    assert.ok(printed.includes(from.phone));
  }
});

test("the invoice labels the amount due with its currency exactly once", async () => {
  for (const currency of ["CAD", "USD", "AUD"]) {
    const invoice = await drawStatement({
      kind: "invoice", i: 1, title: "Studio rental", version: { n: 1, signedAt: "2026-12-01T12:15:00Z", fingerprint: "a".repeat(64) },
      from: listing.from, to: listing.to, currency, at: "2026-12-01T13:00:00Z", amountCents: 15050,
      invoicedCents: 15050, paidCents: 0, logHead: "b".repeat(64), logLength: 5, sealedBy: "Example Studio",
    });
    const printed = checkPrintArea(await invoice.save());
    assert.equal(printed.split("\n").find(line => line.startsWith("Amount due"))?.replace(/\s+/g, " ").trim(), `Amount due $150.50 ${currency}`);
  }
});

test("a receipt fits a long bank reference and keeps its page number", async () => {
  const reference = "AB12CD34".repeat(14);
  const sheet = await drawStatement({
    kind: "receipt", i: 1, title: "Studio rental and equipment for the production team, including September and October. ".repeat(2),
    version: { n: 1, signedAt: "2026-12-01T12:15:00Z", fingerprint: "a".repeat(64) },
    from: listing.from, to: listing.to, currency: "CAD", at: "2026-12-01T13:00:00Z", amountCents: 5000,
    step: { text: "Deposit", cents: 5000, paidCents: 5000, paidOn: "2026-12-01", method: "Bank transfer", reference, source: "recorded" },
    invoicedCents: 0, paidCents: 5000, logHead: "b".repeat(64), logLength: 5, sealedBy: "Example Studio",
  });
  const printed = checkPrintArea(await sheet.save());
  assert.ok(printed.replace(/\s/g, "").includes(reference));
  assert.match(printed, /page 1 of 1/);
  assert.match(printed, /Payment received\s+\$50\.00 CAD\b/);
});

test("every kind of part is drawn on the PDF", async () => {
  const doc: Doc = { ...listing, parts: [{ kind: "heading", id: "h", text: "Plan" }, { kind: "text", id: "t", text: "Here is the plan." }, ...listing.parts, { kind: "notice", id: "n", text: "You may cancel within 10 days." }] };
  const { frozen, fingerprint } = freezeDoc(doc, { choice: { "open-house": "no" }, field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true } }, 2);
  const bytes = await drawVersion(frozen, fingerprint);
  assert.equal(sha256(bytes), sha256(await drawVersion(frozen, fingerprint)));
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-parts-"));
  try {
    writeFileSync(join(dir, "v.pdf"), bytes);
    const { stdout } = await promisify(execFile)("pdftotext", ["-layout", join(dir, "v.pdf"), "-"]);
    for (const words of ["Plan", "Here is the plan.", "Photography", "Total", "$450.00", "Open house in the first week?", "No", "Not chosen: Yes",
      "When would you like to list?", "Dec 15, 2026", "Anything I should know?", "Left blank", "I understand the fee is due on closing.", "not taken", "You may cancel within 10 days.", "Staging"])
      assert.ok(stdout.includes(words), `the PDF is missing "${words}"`);
    // No tax is set, so no tax line is drawn.
    assert.ok(!/Tax/.test(stdout));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a part shown only while something is picked asks nothing when it isn't, and is left out of what is signed", async () => {
  const doc: Doc = structuredClone(listing);
  const marketing = doc.parts[0] as Extract<Doc["parts"][number], { kind: "lines" }>;
  marketing.items.push(
    { id: "basic", text: "Standard package", qty: 1, unitCents: 0, kind: "choice", group: "package", on: true, features: ["Listed on MLS", "Lawn sign"] },
    { id: "premium", text: "Premium package", qty: 1, unitCents: 120000, kind: "choice", group: "package", features: ["Everything in Standard", "Walk-through video"] },
  );
  doc.parts.splice(2, 0,
    { kind: "field", id: "video-day", ask: "Which day suits the video shoot?", type: "date", when: { line: "premium" } },
    { kind: "text", id: "oh-plan", text: "Signs go up the Thursday before.", when: { choice: "open-house", is: "yes" } },
  );
  assert.deepEqual(check(doc), []);
  const base = { field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true } };

  // Standard, no open house: neither follow-up is asked or signed.
  const plain = freezeDoc(doc, { ...base, choice: { "open-house": "no" } }, 1).frozen;
  assert.deepEqual(plain.parts.map((part) => part.id).filter((id) => id === "video-day" || id === "oh-plan"), []);
  assert.deepEqual((plain.parts[0] as any).lines.find((line: any) => line.id === "basic").features, ["Listed on MLS", "Lawn sign"]);
  const shown = previewDoc(doc, { choice: { "open-house": "no" } });
  assert.deepEqual(shown.shown.parts.filter((part) => part.hidden).map((part) => part.id), ["video-day", "oh-plan"]);

  // Premium and an open house: the date must be given, and both are on the signed pages.
  assert.throws(() => freezeDoc(doc, { ...base, group: { package: "premium" }, choice: { "open-house": "yes" } }, 2), /Which day suits the video shoot/);
  const full = freezeDoc(doc, { ...base, group: { package: "premium" }, choice: { "open-house": "yes" }, field: { ...base.field, "video-day": "2026-12-10" } }, 2);
  assert.deepEqual(full.frozen.parts.slice(1, 4).map((part) => part.id), ["open-house", "video-day", "oh-plan"]);
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-when-"));
  try {
    writeFileSync(join(dir, "v.pdf"), await drawVersion(full.frozen, full.fingerprint));
    const { stdout } = await promisify(execFile)("pdftotext", ["-layout", join(dir, "v.pdf"), "-"]);
    for (const words of ["Which day suits the video shoot?", "Dec 10, 2026", "Signs go up the Thursday before.", "- Walk-through video"])
      assert.ok(stdout.includes(words), `the PDF is missing "${words}"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a schedule is worked out from the total and the answers, and printed", async () => {
  const doc: Doc = structuredClone(listing);
  doc.parts.push({
    kind: "schedule",
    id: "pay",
    title: "Payments",
    steps: [
      { id: "dep", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
      { id: "bal", text: "Balance", rest: true, due: { field: "list-date", days: 7 } },
    ],
  });
  assert.deepEqual(check(doc), []);
  const answers = { choice: { "open-house": "no" }, field: { "list-date": "2026-12-15" }, ack: { "ack-fee": true }, on: { staging: true }, qty: { staging: 3 } };
  const { frozen, fingerprint } = freezeDoc(doc, answers, 1);
  assert.deepEqual(frozen.parts.at(-1), {
    kind: "schedule",
    id: "pay",
    title: "Payments",
    steps: [
      { id: "dep", text: "Deposit", cents: 33750, percent: 2500, due: "On signing" },
      { id: "bal", text: "Balance", cents: 101250, date: "2026-12-22", due: '7 days after the date you give for "When would you like to list"' },
    ],
  });
  // Fewer rooms, smaller payments: the page's preview follows the answers.
  const fewer = previewDoc(doc, { on: { staging: false } }).shown.parts.at(-1);
  assert.deepEqual(fewer?.kind === "schedule" && fewer.steps.map((step) => step.cents), [11250, 33750]);
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-schedule-"));
  try {
    writeFileSync(join(dir, "v.pdf"), await drawVersion(frozen, fingerprint));
    const { stdout } = await promisify(execFile)("pdftotext", ["-layout", join(dir, "v.pdf"), "-"]);
    for (const words of ["Payments", "Deposit", "On signing", "$337.50", "Balance", "Dec 22, 2026", "$1,012.50", "7 days after the date you give"])
      assert.ok(stdout.includes(words), `the PDF is missing "${words}"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("international Latin names and typographic Unicode fold cleanly on the PDF instead of turning into question marks", async () => {
  const intl: Doc = {
    yesdoc: 1,
    id: "intl",
    title: "Renovation: 1\u202F200 sq ft \u2192 phase 1",
    from: { name: "Łukasz Żółć Studio" },
    to: { name: "Ștefan Bălan" },
    date: "2026-12-05",
    currency: "CAD",
    signers: [{ id: "s1", name: "Ștefan Bălan", email: "stefan@example.com" }],
    parts: [{ kind: "text", id: "t1", text: "Adjustment \u221210% on standard cabinets." }],
  };
  const { frozen, fingerprint } = freezeDoc(intl, {}, 1);
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pdf-intl-"));
  try {
    writeFileSync(join(dir, "v.pdf"), await drawVersion(frozen, fingerprint));
    const { stdout } = await promisify(execFile)("pdftotext", ["-layout", join(dir, "v.pdf"), "-"]);
    assert.doesNotMatch(stdout, /\?/);
    for (const expected of ["Lukasz Zólc Studio", "Stefan Balan", "1 200 sq ft -> phase 1"])
      assert.ok(stdout.includes(expected), `the PDF is missing "${expected}" in:\n${stdout}`);
    // The page's serif has a true minus sign, so it stays one.
    assert.match(stdout, /Adjustment [-\u2212]10%/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a finer tax rate is signed in whole numbers and worked out to the cent", () => {
  const doc = { ...draftToDoc(draft), tax: { bps: 1497, bpsHundredths: 50, label: "GST + QST" } };
  const { frozen } = freezeDoc(doc, {}, 1);
  assert.deepEqual([frozen.taxBps, frozen.taxBpsHundredths], [1497, 50]);
  assert.equal(frozen.taxCents, Math.round(frozen.subtotalCents * 0.14975));
  // A whole rate signs the same bytes as before.
  assert.ok(!("taxBpsHundredths" in freezeDoc(draftToDoc(draft), {}, 1).frozen));
});

test("nobody signs an agreement that comes to less than zero", () => {
  const doc = draftToDoc({ ...draft, items: [
    { id: "work", text: "Work", qty: 1, unitCents: 10_000 },
    { id: "credit", text: "Credit", qty: 1, unitCents: -15_000, kind: "optional", on: false },
  ] });
  assert.ok(freezeDoc(doc, {}, 1));
  assert.throws(() => freezeDoc(doc, { on: { credit: true } }, 1), /less than zero/);
  const start = structuredClone(doc);
  (start.parts[1] as any).items[1].on = true;
  assert.throws(() => checkDoc(start), /can't start below zero/);
});

test("a date left in a question that is hidden now sets no due date", () => {
  const doc: Doc = {
    yesdoc: 1, id: "d2", title: "Party", from: { name: "Half Light" }, to: { name: "Pat" }, date: "2026-12-01", currency: "CAD",
    signers: [{ id: "s1", name: "Pat", email: "pat@example.com" }],
    parts: [
      { kind: "lines", id: "work", items: [
        { id: "photos", text: "Photos", qty: 1, unitCents: 100000 },
        { id: "event", text: "Event day", qty: 1, unitCents: 50000, kind: "optional", on: true },
      ] },
      { kind: "field", id: "day", ask: "Which day?", type: "date", when: { line: "event" } },
      { kind: "schedule", id: "pay", steps: [{ id: "balance", text: "Balance", rest: true, due: { field: "day", days: -7 } }] },
    ],
  };
  assert.deepEqual(check(doc), []);
  const dueWith = (event: boolean) => {
    const { shown } = previewDoc(doc, { on: { event }, field: { day: "2027-02-01" } });
    const pay = shown.parts.find((part) => part.id === "pay")!;
    return pay.kind === "schedule" ? pay.steps[0]!.date : assert.fail();
  };
  assert.equal(dueWith(true), "2027-01-25");
  assert.equal(dueWith(false), undefined);
});
