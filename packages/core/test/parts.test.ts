import assert from "node:assert/strict";
import test from "node:test";

import { check, type Doc } from "@yesdoc/schema";

import { freeze, PickError, type Draft, type Picks } from "../src/model.ts";
import { draftToDoc, freezeDoc, picksToAnswers } from "../src/parts.ts";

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
