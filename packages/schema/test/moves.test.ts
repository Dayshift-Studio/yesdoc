import assert from "node:assert/strict";
import test from "node:test";

import { applyMoves, check, draftShape, type DraftInput } from "../src/index.ts";

const ok = (draft: DraftInput, moves: unknown) => {
  const got = applyMoves(draft, moves);
  if ("problems" in got) assert.fail(JSON.stringify(got.problems));
  return got;
};

test("an agreement is built up move by move, from nothing", () => {
  let draft: DraftInput = {};
  draft = ok(draft, [{ op: "set_doc", fields: { title: "Deck build", from: { name: "Oak & Iron" }, to: { name: "Sam Lee" }, currency: "CAD" } }]).draft;
  draft = ok(draft, [
    { op: "add_part", part: { kind: "text", id: "scope", text: "A cedar deck off the back door." } },
    { op: "add_part", part: { kind: "lines", id: "price", items: [{ id: "deck", text: "Cedar deck", qty: 1, unitCents: 900000 }] } },
  ]).draft;
  const step = ok(draft, [
    { op: "add_line", to: "price", line: { id: "rail", text: "Glass railing", qty: 1, unitCents: 250000, kind: "optional", on: false } },
    { op: "set", id: "deck", fields: { unitCents: 420000 } },
    { op: "add_part", part: { kind: "heading", id: "top", text: "The work" }, before: "scope" },
  ]);
  assert.deepEqual(step.touched.sort(), ["deck", "rail", "top"]);
  draft = step.draft;
  assert.deepEqual(draft.parts!.map((p) => (p as { id: string }).id), ["top", "scope", "price"]);
  const shape = draftShape(draft, { date: "2026-12-03" });
  // Nobody signs yet, so it isn't ready, but it draws.
  assert.deepEqual(shape.problems.map((p) => p.at), ["signers"]);
  assert.equal(shape.doc.parts.length, 3);
  assert.deepEqual(check(shape.doc), []);
  draft = ok(draft, [{ op: "set_doc", fields: { signers: [{ id: "sam", name: "Sam Lee", email: "sam@example.com" }], date: "2026-12-03" } }]).draft;
  assert.deepEqual(draftShape(draft, { date: "2026-12-03" }).problems, []);
});

test("set takes a field out with null, and remove and move work on lines too", () => {
  const draft: DraftInput = {
    parts: [{ kind: "lines", id: "price", items: [
      { id: "a", text: "A", qty: 1, unitCents: 100, kind: "optional", on: true },
      { id: "b", text: "B", qty: 1, unitCents: 200 },
    ] }],
  };
  const got = ok(draft, [{ op: "set", id: "a", fields: { kind: null, on: null } }, { op: "move", id: "a", after: "b" }, { op: "remove", id: "b" }]).draft;
  assert.deepEqual((got.parts![0] as { items: unknown[] }).items, [{ id: "a", text: "A", qty: 1, unitCents: 100 }]);
  // The draft given is left as it was.
  assert.equal((draft.parts![0] as { items: unknown[] }).items.length, 2);
});

test("a move that can't be placed refuses the whole batch and says why", () => {
  const draft: DraftInput = { parts: [{ kind: "text", id: "scope", text: "Hi" }] };
  const twice = applyMoves(draft, [{ op: "add_part", part: { kind: "text", id: "x", text: "x" } }, { op: "add_part", part: { kind: "text", id: "scope", text: "again" } }]);
  assert.ok("problems" in twice);
  assert.equal(twice.problems[0]!.at, "moves[1]");
  assert.match(twice.problems[0]!.problem, /already used/);
  assert.ok("problems" in applyMoves(draft, [{ op: "set", id: "nope", fields: {} }]));
  assert.ok("problems" in applyMoves(draft, [{ op: "add_part", part: { kind: "text", id: "y", text: "y" }, after: "nope" }]));
  assert.ok("problems" in applyMoves(draft, [{ op: "set_doc", fields: { parts: [] } }]));
  assert.ok("problems" in applyMoves(draft, [{ op: "set", id: "scope", fields: { id: "other" } }]));
  assert.ok("problems" in applyMoves(draft, []));
});

test("a wrong part is left out of what is drawn and named by its id", () => {
  const draft: DraftInput = {
    title: "Photos",
    parts: [
      { kind: "text", id: "ok", text: "Fine." },
      { kind: "choice", id: "when", ask: "Which day?", options: [] },
      { kind: "text", id: "after", text: "Shown if", when: { choice: "when", is: "sat" } },
    ],
  };
  const shape = draftShape(draft, { date: "2026-12-03" });
  assert.deepEqual(shape.doc.parts.map((p) => p.id), ["ok"]);
  assert.ok(shape.problems.some((p) => p.at.startsWith("when")));
  assert.deepEqual(shape.left.sort(), ["after", "when"]);
});

test("schedule steps and question options are edited by id too", () => {
  const draft: DraftInput = {
    parts: [
      { kind: "choice", id: "start", ask: "When?", options: [{ id: "jan", text: "January" }] },
      { kind: "schedule", id: "pay", steps: [{ id: "dep", text: "Deposit", percent: 3000 }, { id: "bal", text: "Balance", rest: true }] },
    ],
  };
  const got = ok(draft, [
    { op: "set", id: "dep", fields: { percent: 2500 } },
    { op: "add_line", to: "start", line: { id: "feb", text: "February" } },
    { op: "add_line", to: "pay", line: { id: "mid", text: "Halfway", percent: 3000 }, after: "dep" },
    { op: "move", id: "feb", before: "jan" },
  ]).draft;
  assert.deepEqual((got.parts![0] as { options: { id: string }[] }).options.map((o) => o.id), ["feb", "jan"]);
  assert.deepEqual((got.parts![1] as { steps: { id: string; percent?: number }[] }).steps.map((o) => [o.id, o.percent]), [["dep", 2500], ["mid", 3000], ["bal", undefined]]);
});

test("a draft with a gap, or with nothing priced, is not ready to propose", () => {
  const base: DraftInput = { title: "Website refresh", from: { name: "Fieldnote" }, to: { name: "Harbour Yoga" }, currency: "CAD", signers: [{ id: "s", name: "Ana", email: "ana@example.com" }] };
  const gaps = (parts: unknown[]) => draftShape({ ...base, parts } as DraftInput, { date: "2026-12-05" }).problems.map((p) => p.at);
  // What add_from_words leaves when the words gave no numbers: $0 packages, a $0 extra, "…" in the cancel wording.
  assert.deepEqual(
    gaps([
      { kind: "lines", id: "price", items: [{ id: "price-1", text: "Simple", qty: 1, unitCents: 0, kind: "choice", group: "P", on: true }, { id: "price-2", text: "Full", qty: 1, unitCents: 0, kind: "choice", group: "P" }] },
      { kind: "lines", id: "extras", items: [{ id: "extras-1", text: "Add-on", qty: 1, unitCents: 0, kind: "optional" }] },
      { kind: "text", id: "cancel", text: "… days or more before: …% refunded." },
    ]),
    ["price", "extras", "cancel"],
  );
  // A free choice beside priced ones is fine; so is a priced optional line.
  assert.deepEqual(
    gaps([
      { kind: "lines", id: "price", items: [{ id: "std", text: "Standard", qty: 1, unitCents: 0, kind: "choice", group: "P", on: true }, { id: "pro", text: "Premium", qty: 1, unitCents: 120000, kind: "choice", group: "P" }, { id: "x", text: "Album", qty: 1, unitCents: 45000, kind: "optional" }, { id: "free", text: "Free consult", qty: 1, unitCents: 0, kind: "optional" }] },
    ]),
    ["free"],
  );
});

test("a signer given without an id gets one from their name, never clashing", () => {
  const got = ok({}, [{ op: "set_doc", fields: { signers: [{ name: "Sam Lee", email: "sam@example.com" }, { name: "Sam Lee", email: "sam2@example.com" }, { id: "jo", name: "Jo", email: "jo@example.com" }, { email: "x@example.com" }] } }]);
  assert.deepEqual(
    got.draft.signers!.map((one) => one.id),
    ["sam-lee", "sam-lee-2", "jo", "signer-4"],
  );
});
