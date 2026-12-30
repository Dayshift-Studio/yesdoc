import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { check, type Doc } from "@yesdoc/schema";

import { freeze, PickError, type Draft, type Picks } from "../src/model.ts";
import { sha256 } from "../src/canonical.ts";
import { answersOf, draftToDoc, freezeDoc, picksToAnswers, previewDoc } from "../src/parts.ts";
import { drawVersion } from "../src/pdf.ts";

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
      "When would you like to list?", "2026-12-15", "Anything I should know?", "Left blank", "I understand the fee is due on closing.", "not taken", "You may cancel within 10 days.", "Staging"])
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
    for (const words of ["Which day suits the video shoot?", "2026-12-10", "Signs go up the Thursday before.", "- Walk-through video"])
      assert.ok(stdout.includes(words), `the PDF is missing "${words}"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the default price and required clauses agree across sections, including a hidden date left over from an earlier pick", () => {
  const doc: Doc = { ...listing, parts: [
    { kind: "lines", id: "first", items: [{ id: "standard", text: "Standard", kind: "choice", group: "constructor", qty: 1, unitCents: 7000 }] },
    { kind: "lines", id: "second", items: [{ id: "plus", text: "Plus", kind: "choice", group: "constructor", qty: 1, unitCents: 9000 }] },
    { kind: "field", id: "visit", ask: "Which day?", type: "date", when: { line: "standard" } },
    { kind: "schedule", id: "schedule", steps: [{ id: "due", text: "Pay", rest: true, due: { field: "visit", days: 1 } }] },
    { kind: "term", id: "term", months: 3, starts: { field: "visit", days: 0 } },
    { kind: "ladder", id: "refund", from: "visit", rungs: [{ id: "early", before: 7, percent: 100 }, { id: "late", before: 0, percent: 0 }] },
  ] };
  assert.deepEqual(check(doc), []);
  const initial = previewDoc(doc, { group: {} });
  assert.equal(initial.shown.totalCents, 7000);
  assert.deepEqual(initial.todo.map(p => p.at), ["field.visit"]);
  assert.throws(() => freezeDoc(doc, {}, 1), /Which day/);
  const field = { visit: "2027-03-01" };
  const first = freezeDoc(doc, { field }, 1).frozen;
  assert.equal(first.parts.find(p => p.kind === "schedule")!.steps[0]!.date, "2027-03-02");
  const other = freezeDoc(doc, { field, group: { constructor: "plus" } }, 2);
  assert.equal(other.frozen.totalCents, 9000);
  assert.equal(other.frozen.parts.find(p => p.kind === "schedule")!.steps[0]!.date, undefined);
  assert.equal(other.frozen.parts.find(p => p.kind === "term")!.term.starts, undefined);
  assert.equal(other.frozen.parts.find(p => p.kind === "ladder")!.rungs[0]!.until, undefined);
  assert.deepEqual(freezeDoc(doc, answersOf(doc, other.frozen), 2), other);
});

test("large exclusive choices and cancelling credits stay exact while impossible prices fail before sending", () => {
  const top = Number.MAX_SAFE_INTEGER;
  const items: Draft["items"] = [
    { id: "a", text: "A", kind: "choice", group: "plan", qty: 1, unitCents: top },
    { id: "b", text: "B", kind: "choice", group: "plan", qty: 1, unitCents: top - 1 },
    { id: "extra", text: "Extra", qty: 1, unitCents: 2 },
    { id: "credit", text: "Credit", qty: 1, unitCents: -top },
  ];
  const priced = { ...draft, items, taxBps: 0 };
  const doc = draftToDoc(priced);
  assert.deepEqual(check(doc), []);
  assert.equal(freeze(priced, {}, 1).frozen.totalCents, 2);
  assert.equal(previewDoc(doc).shown.totalCents, 2);
  assert.equal(freezeDoc(doc, { group: { plan: "b" } }, 1).frozen.totalCents, 1);
  const tooMuch = { ...priced, items: items.slice(0, 3) };
  assert.throws(() => freeze(tooMuch, {}, 1), /too large/);
  assert.throws(() => freezeDoc(draftToDoc(tooMuch), {}, 1), /too large/);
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
    for (const words of ["Payments", "Deposit", "On signing", "$337.50", "Balance", "2026-12-22", "$1,012.50", "7 days after the date you give"])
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

test("the frozen answer contains exactly the visible text in the preview", () => {
  const doc: Doc = { ...listing, parts: [{ kind: "field", id: "reply", type: "text", ask: "Where?" }] };
  const answers = { field: { reply: "Front\u200b gate" } };
  const { shown } = previewDoc(doc, answers);
  assert.deepEqual(freezeDoc(doc, answers, 1).frozen.parts, shown.parts);
  assert.throws(() => freezeDoc(doc, { field: { reply: "\u200b" } }, 1), /Still to fill in/);
});
