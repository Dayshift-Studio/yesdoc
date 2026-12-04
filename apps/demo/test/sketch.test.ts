import assert from "node:assert/strict";
import test from "node:test";

import { applyMoves, draftShape } from "@yesdoc/schema";

import { createSketcher, factsOf, QUESTIONS, readByRule, seedMoves, SHOW, sketchFrom, sketchNote } from "../src/sketch.ts";

const BRIEF = "Wedding photos for Sarah and Tom, three packages from $2,500 to $6,000, 30% deposit to hold the date, album as an extra, no refunds inside 60 days";

test("numbers go where the words tie them, and nowhere else", () => {
  const facts = factsOf(BRIEF);
  assert.equal(facts.count, 3);
  assert.deepEqual(facts.range, [250000, 600000]);
  assert.equal(facts.depositPercent, 30);
  assert.equal(facts.noticeDays, 60);
  assert.equal(facts.extra, "album");
  assert.equal(facts.who, "Sarah and Tom");
  // "5 days a week" is not a notice period; "2 weeks' notice" is.
  assert.equal(factsOf("Monthly dog walking, 3 or 5 days a week, cancel with 2 weeks' notice").noticeDays, 14);
  // A year is not a price, and "for the" is not a name.
  const plain = factsOf("A deck for the backyard in 2027, about $8,000");
  assert.deepEqual(plain.amounts, [800000]);
  assert.equal(plain.who, undefined);
});

test("a sketch lays out the sections, leaving open what the words don't settle", async () => {
  const sketch = await createSketcher().read(BRIEF);
  assert.equal(sketch.read, false, "no decision model here: read by rule");
  assert.equal(sketch.title, "Photography agreement");
  assert.equal(sketch.to, "Sarah and Tom");
  assert.deepEqual(sketch.sections.map((one) => one.key), ["offers", "extras", "pay", "cancel"]);
  const offers = sketch.sections[0]!.offers!;
  // The ends of the range are the first and last package; the middle one is left for the person or the model.
  assert.deepEqual(offers.map((one) => one.cents), [250000, undefined, 600000]);
  assert.deepEqual(sketch.sections[2]!.steps!.map((one) => one.percent ?? (one.rest ? "rest" : undefined)), [30, "rest"]);
});

test("the decision model is asked once, and its answers decide the sections; a change of mind takes one out", async () => {
  const asked: { state: string; questions: object }[] = [];
  const decide = async (ask: { state: string; questions: object }) => {
    asked.push(ask);
    const no = /no deposit/.test(ask.state);
    return { kind: { choice: "photography", probability: 1 }, offers: { choice: "single", probability: 0.92 }, pay: { choice: no ? "later" : "deposit", probability: 0.97 }, extras: { choice: "no", probability: 0.99 }, cancel: { choice: "no", probability: 0.99 }, rights: { choice: "no", probability: 0.9 } };
  };
  const sketcher = createSketcher({ decide });
  const first = await sketcher.read("Wedding photos, one flat $3,000 fee, 50% deposit");
  assert.equal(first.read, true);
  assert.equal(asked.length, 1);
  assert.deepEqual(Object.keys(asked[0]!.questions), Object.keys(QUESTIONS));
  assert.deepEqual(first.sections.map((one) => one.key), ["offers", "pay"]);
  assert.equal(first.sections[0]!.offers![0]!.cents, 300000);
  assert.equal(first.sections[1]!.steps![0]!.percent, 50);
  const changed = await sketcher.read("Wedding photos, one flat $3,000 fee, 50% deposit... actually no deposit, invoice on completion");
  assert.deepEqual(changed.sections.find((one) => one.key === "pay")!.steps!.map((one) => one.text), ["In full, on completion"]);
});

test("a slow or failing decision model falls back to the rules", async () => {
  const said: string[] = [];
  const sketch = await createSketcher({ decide: async () => { throw new Error("timed out"); }, log: (one) => said.push(one) }).read(BRIEF);
  assert.equal(sketch.read, false);
  assert.ok(sketch.sections.length >= 3);
  assert.match(said[0]!, /timed out/);
});

test("seeded onto an empty draft, the sketch is a valid draft with open prices, minus what the person waved away", async () => {
  const sketch = await createSketcher().read(BRIEF);
  const got = applyMoves({ parts: [] }, seedMoves(sketch, ["cancel"]));
  assert.ok("draft" in got, JSON.stringify(got));
  const ids = got.draft.parts!.map((part) => (part as { id: string }).id);
  assert.deepEqual(ids, ["offers", "extras", "pay"]);
  const problems = draftShape(got.draft, { date: "2026-12-04" }).problems.map((one) => one.at);
  // Only what nobody has said yet is missing: who it's from, who signs, the currency. The parts themselves are sound.
  assert.ok(problems.every((at) => ["from", "signers", "currency"].includes(at)), problems.join());
  assert.match(sketchNote(sketch, ids), /first guess/);
  // Below the line, nothing is seeded.
  assert.deepEqual(seedMoves(sketchFrom("hi", { kind: { choice: "other", probability: 1 }, offers: { choice: "packages", probability: SHOW - 0.1 } }, true)), []);
});

test("plain rules read a no as a no", () => {
  assert.equal(readByRule("three packages, no deposit, paid in full up front").pay!.choice, "upfront");
  assert.equal(readByRule("kitchen reno, 30% deposit").kind!.choice, "renovation");
});
