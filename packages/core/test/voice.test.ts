import assert from "node:assert/strict";
import test from "node:test";

import type { Doc } from "@yesdoc/schema";

import type { Decide } from "../src/form.ts";
import { hear, heardDate, heardNumber, withHeard } from "../src/heard.ts";
import { openItems, sayable, sayBuilt, sayTotal, sayWhere, spokenMoney } from "../src/spoken.ts";

const doc: Doc = {
  yesdoc: 1,
  id: "wed",
  title: "Wedding photography booking",
  from: { name: "Half Light Photo" },
  to: { name: "Alex Kim" },
  date: "2026-12-04",
  currency: "USD",
  parts: [
    {
      kind: "lines",
      id: "coverage",
      items: [
        { id: "pkg-half", text: "Half day", qty: 1, unitCents: 220000, kind: "choice", group: "Coverage" },
        { id: "pkg-full", text: "Full day", qty: 1, unitCents: 380000, kind: "choice", group: "Coverage", on: true },
        { id: "album", text: "Printed album", qty: 1, unitCents: 75000, kind: "optional" },
      ],
    },
    { kind: "choice", id: "cover", ask: "Which cover for the album?", options: [{ id: "linen", text: "Linen" }, { id: "leather", text: "Leather" }], when: { line: "album" } },
    { kind: "field", id: "date", ask: "What is the wedding date?", type: "date", min: "2026-12-04" },
    { kind: "field", id: "guests", ask: "About how many guests?", type: "number", min: 2, max: 600, required: false },
    { kind: "schedule", id: "pay", steps: [{ id: "deposit", text: "Deposit", percent: 3000, due: { afterSigning: 0 } }, { id: "rest", text: "Balance", rest: true, due: { field: "date", days: -14 } }] },
    { kind: "notice", id: "cancel", text: "If you cancel inside 90 days of the wedding, the deposit is kept." },
    { kind: "acknowledge", id: "ack", text: "We have read the cancellation terms." },
  ],
  signers: [{ id: "s1", name: "Alex Kim", email: "alex@example.com" }],
};

test("money is said the way a voice says it", () => {
  assert.equal(spokenMoney(600000, "USD"), "6,000 dollars");
  assert.equal(spokenMoney(114050, "CAD"), "1,140 dollars and 50 cents");
  assert.equal(spokenMoney(100, "EUR"), "1 euro");
  assert.equal(spokenMoney(-1, "GBP"), "minus 1 penny");
  assert.equal(sayable("Credit: -$0.50."), "Credit: minus 50 cents.");
  assert.equal(sayable('Added: "Album", $750.00.', "USD"), "Added: Album, 750 dollars.");
});

test("the total and what is due first come from the document, not a model", () => {
  assert.equal(sayTotal(doc), "That comes to 3,800 dollars, and 1,140 dollars of it is due on signing.");
  assert.equal(sayTotal(doc, { on: { album: true } }), "That comes to 4,550 dollars, and 1,365 dollars of it is due on signing.");
});

test("what is still open, in page order, including what starts picked", () => {
  assert.deepEqual(openItems(doc).map((one) => one.at), ["Coverage", "album", "date", "guests"]);
  // The album cover only comes up once the album is in.
  assert.deepEqual(openItems(doc, { group: { Coverage: "pkg-full" }, on: { album: true } }).map((one) => one.at), ["cover", "date", "guests"]);
  const where = sayWhere(doc, { group: { Coverage: "pkg-full" }, on: { album: false }, field: { date: "2027-06-12" } }, ["guests"]);
  assert.equal(where.ask, undefined);
  assert.match(where.say, /everything I need to ask.*one statement for you to read and tick yourself/);
});

test("voice offers every line of a group across sections and asks only unanswered questions", () => {
  const split: Doc = { ...doc, parts: [
    { kind: "lines", id: "day", items: [{ id: "short", kind: "choice", group: "constructor", text: "Short", qty: 1, unitCents: 12000 }] },
    { kind: "lines", id: "night", items: [{ id: "long", kind: "choice", group: "constructor", text: "Long", qty: 1, unitCents: 30000, on: true }] },
    { kind: "field", id: "valueOf", type: "text", ask: "Where are we meeting?" },
  ] };
  const questions = openItems(split, { group: {}, field: {} });
  assert.deepEqual(questions.map(q => q.at), ["constructor", "valueOf"]);
  assert.deepEqual(questions[0]!.options?.map(o => o.id), ["short", "long"]);
  assert.match(questions[0]!.ask, /starts on Long/);
  assert.equal(sayTotal(split), "That comes to 300 dollars.");
  assert.deepEqual(openItems(split, { group: { constructor: "short" }, field: { valueOf: "Studio" } }), []);
});

test("an edit is read back as what changed and what it now comes to", () => {
  const dearer = structuredClone(doc);
  (dearer.parts[0] as Extract<Doc["parts"][number], { kind: "lines" }>).items[1]!.unitCents = 600000;
  assert.equal(sayBuilt(doc, dearer), "Full day is now 6,000 dollars, was 3,800 dollars. As it starts, it comes to 6,000 dollars, and 1,800 dollars of it is due on signing.");
});

test("numbers and dates said out loud", () => {
  assert.equal(heardNumber("about a hundred and twenty"), 120);
  assert.equal(heardNumber("150 people"), 150);
  assert.equal(heardNumber("three"), 3);
  assert.equal(heardDate("June 12th", "2026-12-04"), "2027-06-12");
  assert.equal(heardDate("the twenty first of december", "2026-12-04"), "2026-12-21");
  assert.equal(heardDate("march 3 2028", "2026-12-04"), "2028-03-03");
  assert.equal(heardDate("June 31", "2026-12-04"), undefined);
  assert.equal(heardDate("sometime next summer", "2026-12-04"), undefined);
});

test("by rule, without a decision model", async () => {
  const [coverage, album, date, guests] = openItems(doc);
  const o = { today: "2026-12-04" };
  assert.deepEqual(await hear(doc, coverage!, "let's go with the full day", o), { kind: "answer", at: "Coverage", answer: "group", value: "pkg-full", said: "let's go with the full day" });
  assert.equal((await hear(doc, album!, "yeah add it", o) as { value: boolean }).value, true);
  assert.equal((await hear(doc, album!, "no thanks", o) as { value: boolean }).value, false);
  assert.equal((await hear(doc, date!, "June 12th next year", o) as { value: string }).value, "2027-06-12");
  assert.equal((await hear(doc, guests!, "skip that", o)).kind, "skip");
  assert.deepEqual(await hear(doc, album!, "what happens if we cancel?", o), { kind: "terms", part: "cancel", said: "what happens if we cancel?" });
  assert.equal((await hear(doc, coverage!, "hmm", o)).kind, "unclear");
  assert.deepEqual(withHeard({ on: { x: true } }, { kind: "answer", at: "album", answer: "on", value: true, said: "" }), { on: { x: true, album: true } });
});

test("Jev picks among the answers the agreement allows, and is only trusted when sure", async () => {
  const [coverage] = openItems(doc);
  const asked: string[][] = [];
  const decide = (choice: string, probability: number): Decide => async ({ questions }) => {
    asked.push(Object.keys(questions.meant?.options ?? questions.part?.options ?? {}));
    return { meant: { choice, probability }, part: { choice: "cancel", probability: 0.97 } };
  };
  const o = (d: Decide) => ({ today: "2026-12-04", decide: d });
  assert.deepEqual(await hear(doc, coverage!, "the cheaper one", o(decide("pkg-half", 0.93))), { kind: "answer", at: "Coverage", answer: "group", value: "pkg-half", said: "the cheaper one" });
  assert.deepEqual(asked[0], ["pkg-half", "pkg-full", "question", "unclear"]);
  // Not sure: the rules have a go, and "the cheaper one" names no option.
  assert.equal((await hear(doc, coverage!, "the cheaper one", o(decide("pkg-half", 0.5)))).kind, "unclear");
  assert.deepEqual(await hear(doc, coverage!, "is the deposit refundable", o(decide("question", 0.9))), { kind: "terms", part: "cancel", said: "is the deposit refundable" });
  // Jev down: rules.
  const down: Decide = async () => {
    throw new Error("503");
  };
  assert.equal((await hear(doc, coverage!, "half day please", o(down)) as { value: string }).value, "pkg-half");
});

test("a part too long to read out is named by its heading", () => {
  const before = { title: "T", from: { name: "A" }, to: { name: "B" }, currency: "USD", parts: [] } as any;
  const after = { ...before, parts: [{ kind: "text", id: "cancel", text: "Cancelling: what is refunded depends on how far ahead you cancel. 60 days or more before: half refunded. Later than that: nothing refunded." }] };
  assert.equal(sayBuilt(before, after), "New wording: Cancelling.");
});
