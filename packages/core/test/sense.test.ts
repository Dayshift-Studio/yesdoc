import assert from "node:assert/strict";
import { test } from "node:test";

import type { Doc, Part } from "@yesdoc/schema";

import { checkSense } from "../src/sense.ts";

const TODAY = "2026-12-28";
const doc = (parts: Part[], more: Partial<Doc> = {}): Doc => ({
  yesdoc: 1, id: "d1", title: "Deck", from: { name: "Half Light" }, to: { name: "Sam Rivera" }, date: TODAY, currency: "CAD", parts,
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }], ...more,
});
const text = (id: string, words: string): Part => ({ kind: "text", id, text: words });
const found = (parts: Part[], more?: Partial<Doc>) => checkSense(doc(parts, more), TODAY).map((one) => one.problem);

test("two lengths for one agreement are pointed out", () => {
  assert.match(found([{ kind: "term", id: "t", months: 6 }, text("a", "This is a 12-month agreement.")]).join(), /The term is 6 months, but the wording says 1 year/);
  assert.match(found([text("a", "The term is six months."), text("b", "This 12-month contract covers hosting.")]).join(), /two different lengths, 6 months and 1 year/);
  assert.deepEqual(found([{ kind: "term", id: "t", months: 6, renews: true, renewMonths: 1 }, text("a", "The agreement runs for 6 months. Paint carries a 24 month warranty.")]), []);
});

test("refunds that grow closer to the date, and refunds both refused and promised, are pointed out", () => {
  const rungs = (far: number, near: number): Part => ({ kind: "ladder", id: "l", rungs: [{ id: "far", before: 30, percent: far }, { id: "near", before: 0, percent: near }] });
  assert.match(found([rungs(0, 100)]).join(), /backwards/);
  assert.deepEqual(found([rungs(100, 0)]), []);
  assert.match(found([text("a", "No refunds."), text("b", "You get a full refund within 30 days.")]).join(), /no refunds and also promises one/);
  assert.match(found([text("a", "All payments are non-refundable."), rungs(100, 0)]).join(), /refund steps give money back/);
  // Ordinary terms that sound close to it.
  assert.deepEqual(found([text("a", "The deposit is non-refundable."), text("b", "If we cancel, you get a full refund.")]), []);
  assert.deepEqual(found([text("a", "No refunds after the shoot."), text("b", "You get a full refund up to 30 days before.")]), []);
  assert.match(found([text("a", "This agreement cannot be cancelled."), text("b", "You can cancel at any time.")]).join(), /can't be cancelled/);
});

test("payments and dates in the wrong order are pointed out", () => {
  const plan = (deposit: string, final: string): Part => ({ kind: "schedule", id: "p", steps: [{ id: "a", text: "Deposit", percent: 3000, due: { date: deposit } }, { id: "b", text: "Final payment", rest: true, due: { date: final } }] });
  assert.match(found([plan("2027-03-01", "2027-02-01")]).join(), /"Final payment" is due before "Deposit"/);
  assert.deepEqual(found([plan("2027-02-01", "2027-03-01")]), []);
  assert.match(found([text("a", "Work starts March 10, 2027 and will be finished by March 1, 2027.")]).join(), /finish on March 1, 2027, before it starts on March 10, 2027/);
  assert.match(found([text("a", "Work starts on 2020-05-01.")]).join(), /May 1, 2020, before the agreement's own date/);
  assert.deepEqual(found([text("a", "Work starts March 1, 2027 and finishes March 10, 2027.")]), []);
  assert.match(found([], { expiresAt: "2026-12-01T00:00:00Z" }).join(), /already passed/);
});

test("a line that is always there with a quantity of 0 is pointed out", () => {
  const line = (more: object): Part => ({ kind: "lines", id: "l", items: [{ id: "a", text: "Labour", qty: 0, unitCents: 5000, ...more }] });
  assert.match(found([line({})]).join(), /quantity of 0/);
  assert.deepEqual(found([line({ qtyRange: { min: 0, max: 5 } })]), []);
});
