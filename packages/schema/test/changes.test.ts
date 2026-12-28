import assert from "node:assert/strict";
import test from "node:test";

import { changes, check, money, type Doc } from "../src/index.ts";

const before: Doc = {
  yesdoc: 1,
  id: "d1",
  title: "Listing proposal",
  from: { name: "Dana Okafor Realty" },
  to: { name: "Sam Rivera" },
  date: "2026-12-01",
  currency: "CAD",
  tax: { bps: 500, label: "GST" },
  parts: [
    { kind: "text", id: "intro", text: "Here is how I would bring the house to market." },
    {
      kind: "lines",
      id: "marketing",
      items: [
        { id: "photos", text: "Photography", qty: 1, unitCents: 45000 },
        { id: "staging", text: "Staging", qty: 2, unit: "rooms", unitCents: 30000, kind: "optional", qtyRange: { min: 1, max: 6 } },
        { id: "sign", text: "Lawn sign", qty: 1, unitCents: 5000 },
      ],
    },
    { kind: "choice", id: "open-house", ask: "Open house in the first week?", options: [{ id: "yes", text: "Yes" }, { id: "no", text: "No" }] },
    { kind: "field", id: "keys", ask: "How many keys can you leave?", type: "number", min: 1, max: 5 },
    { kind: "notice", id: "cancel", text: "You may cancel within 10 days." },
    { kind: "acknowledge", id: "ack", text: "I understand the costs are due either way." },
  ],
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

test("the same document has no changes, and moving a part is not one", () => {
  assert.deepEqual(check(before), []);
  assert.deepEqual(changes(before, structuredClone(before)), []);
  assert.deepEqual(changes(before, { ...before, parts: [...before.parts].reverse() }), []);
});

test("changes are told in plain sentences, in reading order, with where they are", () => {
  const after: Doc = structuredClone(before);
  after.title = "Listing proposal, revised";
  after.tax = { bps: 700, label: "GST" };
  const lines = after.parts[1]!;
  assert.ok(lines.kind === "lines");
  lines.items[0]!.unitCents = 40000;
  lines.items[1]!.qtyRange = { min: 1, max: 8 };
  lines.items[1]!.kind = "fixed";
  lines.items.splice(2, 1, { id: "video", text: "Video tour", qty: 1, unitCents: 80000, kind: "optional" });
  const choice = after.parts[2]!;
  assert.ok(choice.kind === "choice");
  choice.options.push({ id: "later", text: "Later, once it is staged" });
  const field = after.parts[3]!;
  assert.ok(field.kind === "field" && field.type === "number");
  field.max = 3;
  field.required = false;
  after.parts.splice(4, 1);
  after.parts.push({ kind: "field", id: "notes", ask: "Anything I should know?", type: "text", required: false });
  assert.deepEqual(check(after), []);

  assert.deepEqual(changes(before, after), [
    { at: "title", change: "changed", say: 'The title is now "Listing proposal, revised", was "Listing proposal".' },
    { at: "tax", change: "changed", say: "GST is now 7%, was 5%." },
    { at: "photos", change: "changed", say: '"Photography" is now $400.00, was $450.00.' },
    { at: "staging", change: "changed", say: '"Staging" is now always included.' },
    { at: "staging", change: "changed", say: 'You can now choose 1 to 8 of "Staging".' },
    { at: "video", change: "added", say: 'Added: "Video tour", $800.00, optional.' },
    { at: "open-house", change: "changed", say: '"Open house in the first week?" has a new answer: "Later, once it is staged".' },
    { at: "keys", change: "changed", say: '"How many keys can you leave?" is now optional.' },
    { at: "keys", change: "changed", say: 'What you can enter for "How many keys can you leave?" changed.' },
    { at: "notes", change: "added", say: 'New question: "Anything I should know?".' },
    { at: "sign", change: "removed", say: 'Removed: "Lawn sign", $50.00.' },
    { at: "cancel", change: "removed", say: 'Removed notice: "You may cancel within 10 days."' },
  ]);
});

test("wording, quantities and who signs", () => {
  const after: Doc = structuredClone(before);
  (after.parts[0] as { text: string }).text = "Here is how I would bring the house to market, with one change. ".repeat(3);
  const lines = after.parts[1]!;
  assert.ok(lines.kind === "lines");
  lines.items[1]!.qty = 3;
  lines.items[1]!.on = true;
  (after.parts[5] as { text: string }).text = "I understand the costs are due on closing.";
  after.signers = [{ id: "s1", name: "Sam Rivera", email: "sam.rivera@example.com" }];
  after.tax = undefined;
  const said = changes(before, after).map((c) => c.say);
  assert.deepEqual(said, [
    "GST is no longer added.",
    "Who signs changed.",
    'This wording changed: "Here is how I would bring the house to market, with one change. Here is how I w…"',
    '"Staging" is now 3 rooms, was 2 rooms.',
    '"Staging" now starts picked.',
    'This statement to tick changed: "I understand the costs are due on closing."',
  ]);
  // A change never repeats an email address.
  assert.ok(!said.join(" ").includes("@"));
});

test("money is written from whole cents", () => {
  assert.equal(money(123456), "$1,234.56");
  assert.equal(money(-500, "USD"), "-$5.00");
  assert.equal(money(125050, "EUR"), "€1,250.50");
  assert.equal(money(-100, "GBP"), "-£1.00");
  assert.equal(money(100, "AUD"), "$1.00 AUD");
  assert.equal(money(500000, "JPY"), "5,000 JPY");
  assert.equal(money(500050, "CHF"), "5,000.50 CHF");
});

test("the order keys were written in is not a change", () => {
  const flip = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(flip) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, flip(v)])) : value;
  assert.deepEqual(changes(before, flip(before) as Doc), []);
});

test("a part that now shows only when something is picked says so", () => {
  const after = structuredClone(before);
  (after.parts[4] as any).when = { choice: "open-house", is: "yes" };
  (after.parts[5] as any).when = { line: "staging" };
  assert.deepEqual(changes(before, after).map((c) => c.say), [
    '"You may cancel within 10 days." now shows only if the answer to "Open house in the first week?" is "Yes".',
    '"I understand the costs are due either way." now shows only if "Staging" is picked.',
  ]);
  assert.deepEqual(changes(after, before).map((c) => c.say), ['"You may cancel within 10 days." now always shows.', '"I understand the costs are due either way." now always shows.']);
});

test("changes to a schedule are told step by step", () => {
  const first = structuredClone(before);
  first.parts.push({ kind: "schedule", id: "pay", steps: [{ id: "dep", text: "Deposit", percent: 3000, due: { afterSigning: 0 } }, { id: "bal", text: "Balance", rest: true }] });
  const second = structuredClone(first);
  const pay = second.parts.at(-1) as Extract<Doc["parts"][number], { kind: "schedule" }>;
  pay.steps[0]!.percent = 2000;
  pay.steps.push({ id: "walk", text: "Walk-through", due: { date: "2027-01-10" } });
  assert.deepEqual(changes(before, first).map((c) => c.say), ['New schedule: "the schedule".']);
  assert.deepEqual(changes(first, second).map((c) => c.say), [
    '"Deposit" is now 20% of the total, was 30% of the total.',
    'New step in the schedule: "Walk-through", on January 10, 2027.',
  ]);
});

test("quantity changes read naturally without changing custom units or the sender's data", () => {
  const versions = (qty: number): Doc => ({
    ...before, parts: [{ kind: "lines", id: "work", items: [
      { id: "studio", text: "Studio time", qty, unit: "hour", unitCents: 5000 },
      { id: "retainer", text: "Retainer", qty, unit: "months", unitCents: 25000 },
      { id: "raw", text: "Code", qty, unit: "SMS", unitCents: 500 },
    ] }],
  });
  const original = versions(2), proposal = versions(1);
  assert.deepEqual(changes(original, proposal).map(c => c.say), [
    '"Studio time" is now 1 hour, was 2 hours.',
    '"Retainer" is now 1 month, was 2 months.',
    '"Code" is now 1 SMS, was 2 SMS.',
  ]);
  assert.deepEqual(original, versions(2));
  assert.deepEqual(proposal, versions(1));
});
