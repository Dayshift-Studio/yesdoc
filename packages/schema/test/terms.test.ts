// Refund ladders and terms: both the checker and the published schema take
// them, and the days they work out are the days a person would count.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

import { addMonths, applyMoves, changes, check, settleLadder, settleTerm, type Doc } from "../src/index.ts";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const ajv = new Ajv2020({ allErrors: true });
const bySchema: (value: unknown) => boolean = ajv.compile(JSON.parse(readFileSync(new URL("../yesdoc.schema.json", import.meta.url), "utf8")));

const doc = (): Doc => ({
  yesdoc: 1,
  id: "wedding",
  title: "Wedding photography",
  from: { name: "Ana Lens" },
  to: { name: "Sarah and Tom" },
  date: "2026-12-04",
  currency: "CAD",
  parts: [
    { kind: "lines", id: "price", items: [{ id: "day", text: "Full day", qty: 1, unitCents: 450000 }] },
    { kind: "field", id: "when", ask: "Date of the shoot", type: "date" },
    {
      kind: "ladder",
      id: "cancel",
      title: "Cancelling",
      from: "when",
      rungs: [
        { id: "early", before: 90, percent: 100 },
        { id: "mid", before: 30, percent: 50 },
        { id: "late", before: 0, percent: 0 },
      ],
    },
    { kind: "term", id: "term", months: 12, renews: true, noticeDays: 30 },
  ],
  signers: [{ id: "s", name: "Sarah", email: "sarah@example.com" }],
});

test("a ladder and a term pass the checker and the schema", () => {
  assert.deepEqual(check(doc()), []);
  assert.equal(bySchema(doc()), true, JSON.stringify(ajv.errors));
  const starts = doc();
  (starts.parts[3] as any).starts = { field: "when", days: 0 };
  assert.deepEqual(check(starts), []);
  assert.equal(bySchema(starts), true);
});

const refused: [string, (d: any) => void, RegExp, boolean][] = [
  ["a refund over 100%", (d) => (d.parts[2].rungs[0].percent = 120), /from 0 to 100/, true],
  ["a ladder with no step for the last days", (d) => (d.parts[2].rungs[2].before = 7), /"before": 0/, false],
  ["two steps on the same day", (d) => (d.parts[2].rungs[1].before = 90), /its own number of days/, false],
  ["a ladder counting from a question that isn't a date", (d) => (d.parts[2].from = "price"), /not a date field/, false],
  ["a term of no months", (d) => (d.parts[3].months = 0), /from 1 to 120/, true],
  ["a term that starts from nowhere", (d) => (d.parts[3].starts = { field: "nope", days: 0 }), /not a date field/, false],
  ["renewal in words", (d) => (d.parts[3].renews = "yes"), /true or false/, true],
  ["a rung id used elsewhere", (d) => (d.parts[2].rungs[0].id = "day"), /already used/, false],
];
for (const [name, change, says, schemaToo] of refused)
  test(`refused: ${name}`, () => {
    const d = structuredClone(doc());
    change(d);
    const problems = check(d);
    assert.ok(problems.some((p) => says.test(p.problem)), JSON.stringify(problems));
    if (schemaToo) assert.equal(bySchema(d), false);
  });

const retainer = (): Doc => ({
  ...doc(),
  parts: [
    { kind: "lines", id: "price", items: [{ id: "care", text: "Website care", qty: 6, unit: "month", unitCents: 50000 }, { id: "setup", text: "Setup", qty: 1, unitCents: 20000 }] },
    { kind: "term", id: "term", months: 6, renews: true, renewMonths: 1, noticeDays: 30 },
    { kind: "schedule", id: "pay", steps: [{ id: "monthly", text: "Website care", every: "month" }] },
  ],
});

test("six months then month to month, paid monthly, passes the checker and the schema", () => {
  assert.deepEqual(check(retainer()), []);
  assert.equal(bySchema(retainer()), true, JSON.stringify(ajv.errors));
  const says = (term: object) => settleTerm({ kind: "term", id: "term", months: 6, renews: true, ...term }, retainer()).says;
  assert.equal(says({ renewMonths: 1, noticeDays: 30 }), "6 months from signing, then month to month, until either side gives 30 days' notice before a month ends.");
  assert.equal(says({ months: 1, noticeDays: 30 }), "Month to month from signing, until either side gives 30 days' notice before a month ends.");
  assert.match(says({ months: 12, renewMonths: 6 }), /^1 year from signing, then it renews for 6 months at a time/);
  // Without priced lines the step says the amount itself.
  const rent = retainer();
  rent.parts = [rent.parts[1]!, { kind: "schedule", id: "pay", steps: [{ id: "rent", text: "Rent", every: "month", cents: 120000 }] }];
  assert.deepEqual(check(rent), []);
  assert.equal(bySchema(rent), true, JSON.stringify(ajv.errors));
});

const refusedMonthly: [string, (d: any) => void, RegExp, boolean][] = [
  ["renewMonths on a term that ends", (d) => (d.parts[1].renews = false), /needs "renews": true/, true],
  ["a payment every week", (d) => (d.parts[2].steps[0].every = "week"), /"every" is "month"/, true],
  ["a monthly payment that is also the rest", (d) => (d.parts[2].steps[0].rest = true), /Leave out "percent" and "rest"/, true],
  ["a monthly payment with no term", (d) => d.parts.splice(1, 1), /runs as long as the agreement does/, false],
  ["a monthly line for fewer months than the term", (d) => (d.parts[0].items[0].qty = 1), /its "qty" is 6/, false],
  ["a monthly payment with nothing priced by the month", (d) => d.parts[0].items.shift(), /needs a line priced by the month/, false],
  ["an amount beside the lines", (d) => (d.parts[2].steps[0].cents = 50000), /Leave "cents" out/, false],
  ["a percent beside a monthly payment", (d) => d.parts[2].steps.push({ id: "deposit", text: "Deposit", percent: 2000 }), /count the monthly lines twice/, false],
  ["two monthly payments", (d) => d.parts[2].steps.push({ id: "again", text: "Again", every: "month" }), /already repeats/, false],
  ["an id kept for one of its months", (d) => d.parts[2].steps.push({ id: "monthly.2", text: "Setup", cents: 21000 }), /kept for the months/, false],
];
for (const [name, change, says, schemaToo] of refusedMonthly)
  test(`refused: ${name}`, () => {
    const d = retainer();
    change(d);
    const problems = check(d);
    assert.ok(problems.some((p) => says.test(p.problem)), JSON.stringify(problems));
    assert.equal(bySchema(d), !schemaToo);
  });

test("a change to how it renews is said in words", () => {
  const after = retainer();
  delete (after.parts[1] as any).renewMonths;
  assert.match(changes(retainer(), after).map((one) => one.say).join(" "), /renews for 6 months at a time/);
});

test("a ladder says the last day each refund holds, once the date is given", () => {
  const d = doc();
  const part = d.parts[2] as Extract<Doc["parts"][number], { kind: "ladder" }>;
  assert.deepEqual(settleLadder(part, d).map((rung) => rung.says), [
    "90 days or more before the shoot: a full refund",
    "30 days or more before the shoot: 50% refunded",
    "Less than 30 days before the shoot: no refund",
  ]);
  assert.deepEqual(settleLadder(part, d, { field: { when: "2027-06-12" } }).map((rung) => rung.until), ["2027-03-14", "2027-05-13", undefined]);
});

test("a term works out when it ends and the last day to give notice", () => {
  const d = doc();
  const part = d.parts[3] as Extract<Doc["parts"][number], { kind: "term" }>;
  const before = settleTerm(part, d);
  assert.equal(before.starts, undefined);
  assert.equal(before.says, "1 year from signing, then it renews for 1 year at a time until either side gives 30 days' notice before it ends.");
  const signed = settleTerm(part, d, {}, "2026-12-10");
  assert.deepEqual([signed.starts, signed.ends, signed.noticeBy], ["2026-12-10", "2027-12-09", "2027-11-09"]);
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
});

test("a change to a ladder or a term is said in words, and ladder steps can be moved like lines", () => {
  const before = doc();
  const after = structuredClone(before);
  (after.parts[2] as any).rungs[1].percent = 25;
  (after.parts[3] as any).noticeDays = 60;
  const said = changes(before, after).map((one) => one.say).join(" ");
  assert.match(said, /Refunds are now: 90 days\+ before: a full refund; 30 days\+ before: 25% refunded/);
  assert.match(said, /60 days' notice/);
  const moved = applyMoves(before, [{ op: "set", id: "mid", fields: { percent: 40 } }, { op: "add_line", to: "cancel", line: { id: "week", before: 7, percent: 10 } as any }]);
  assert.ok("draft" in moved);
  assert.equal((moved.draft.parts![2] as any).rungs.length, 4);
});
