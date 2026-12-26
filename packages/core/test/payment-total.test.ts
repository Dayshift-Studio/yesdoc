// The payments on an agreement against its total: too much is refused, too
// little is pointed out, and the client's choices decide which total counts.

import assert from "node:assert/strict";
import test from "node:test";

import { check, type Answers, type Doc, type Item, type Part, type SchedulePart, type Step } from "@yesdoc/schema";

import type { StepPayment } from "../src/obligations.ts";
import { freezeDoc } from "../src/parts.ts";
import { checkPayments, paymentsFit } from "../src/payment-total.ts";
import { checkDoc } from "../src/service.ts";

type Pay = Omit<Step, "id" | "text">;
const pays = (steps: Pay[], more: Partial<SchedulePart> = {}): SchedulePart => ({ kind: "schedule", id: "pay", ...more, steps: steps.map((step, i) => ({ id: `${more.id ?? "p"}${i}`, text: `Payment ${i + 1}`, ...step })) });
const line = (id: string, unitCents: number, more: Partial<Item> = {}): Item => ({ id, text: id, qty: 1, unitCents, ...more });
const lines = (...items: Item[]): Part => ({ kind: "lines", id: "work", items });
const doc = (...parts: Part[]): Doc => ({
  yesdoc: 1, id: "d", title: "Job", from: { name: "A" }, to: { name: "B" }, date: "2026-12-26", currency: "USD",
  parts, signers: [{ id: "s", name: "B", email: "b@example.test" }],
});
const said = (agreement: Doc, payments?: StepPayment[]) => {
  assert.deepEqual(check(agreement), []);
  const { problems, warnings } = checkPayments(agreement, payments);
  return { problems: problems.map((one) => one.problem).join(" "), warnings: warnings.map((one) => one.problem).join(" ") };
};
const none = { problems: "", warnings: "" };
const hundred = lines(line("job", 10000));

test("payments that ask for more than the total are refused", () => {
  assert.match(said(doc(hundred, pays([{ percent: 7000 }, { percent: 7000 }]))).problems, /add up to 140% of the total/);
  assert.match(said(doc(hundred, pays([{ cents: 15000 }]))).problems, /add up to \$150\.00, more than the total of \$100\.00/);
  assert.match(said(doc(hundred, pays([{ cents: 15000 }, { rest: true }]))).problems, /\$150\.00, more than/);
  assert.match(said(doc(hundred, pays([{ percent: 6000 }]), pays([{ percent: 6000 }], { id: "more" }))).problems, /120%/);
  assert.throws(() => checkDoc(doc(hundred, pays([{ percent: 7000 }, { percent: 7000 }]))), { code: "bad_draft", message: /^parts\[1\]\.steps: / });
});

test("payments that fit say nothing, and ones that fall short are only pointed out", () => {
  for (const steps of [[{ percent: 5000 }, { percent: 5000 }], [{ cents: 10000 }], [{ percent: 3000 }, { rest: true as const }], [{ due: { afterSigning: 3 } }]])
    assert.deepEqual(said(doc(hundred, pays(steps))), none);
  // Two halves of an odd cent both round up, which is not asking for more.
  assert.deepEqual(said(doc(lines(line("job", 10001)), pays([{ percent: 5000 }, { percent: 5000 }]))), none);
  const short = said(doc(hundred, pays([{ percent: 3000 }, { percent: 3000 }])));
  assert.equal(short.problems, "");
  assert.match(short.warnings, /\$60\.00 of the \$100\.00 total\. No payment covers the other \$40\.00/);
  assert.doesNotThrow(() => checkDoc(doc(hundred, pays([{ percent: 3000 }]))));
  // Without priced lines there is no total to hold a set amount against.
  assert.deepEqual(said(doc({ kind: "text", id: "t", text: "Rent" }, pays([{ cents: 15000 }]))), none);
});

test("the client's choices decide which total the payments are held against", () => {
  const packages = lines(line("small", 40000, { kind: "choice", group: "pkg" }), line("large", 100000, { kind: "choice", group: "pkg" }));
  // No package is picked yet, so the total starts at zero. The deposit fits either package.
  assert.deepEqual(said(doc(packages, pays([{ cents: 30000 }, { rest: true }]))), none);
  const some = doc(packages, pays([{ cents: 50000 }, { rest: true }]));
  assert.equal(said(some).problems, "");
  assert.match(said(some).warnings, /lowest choices the total is \$400\.00, but the payments add up to \$500\.00/);
  assert.match(said(doc(packages, pays([{ cents: 100001 }, { rest: true }]))).problems, /the most this can come to, \$1,000\.00/);

  const fits = (answers: Answers) => paymentsFit(freezeDoc(some, answers, 1).frozen, []);
  assert.doesNotThrow(() => fits({ group: { pkg: "large" } }));
  assert.throws(() => fits({ group: { pkg: "small" } }), /payments listed add up to \$500\.00, but with these choices the total is \$400\.00/);

  const extra = doc(lines(line("job", 10000), line("more", 5000, { kind: "optional" })), pays([{ cents: 10000 }]));
  assert.match(said(extra).warnings, /\$100\.00 of the \$150\.00 total with everything picked/);
});

test("schedules shown for different answers are not added together", () => {
  const ask: Part = { kind: "choice", id: "how", ask: "How to pay?", options: [{ id: "once", text: "At once" }, { id: "split", text: "Split" }] };
  const once = pays([{ rest: true }], { id: "once-pay", when: { choice: "how", is: "once" } });
  const split = (percent: number) => pays([{ percent: 5000 }, { percent }], { id: "split-pay", when: { choice: "how", is: "split" } });
  assert.deepEqual(said(doc(hundred, ask, once, split(5000))), none);
  assert.match(said(doc(hundred, ask, once, split(6000))).problems, /110%/);
  // An extra with its own payment, shown only with the extra.
  const upgrade = lines(line("job", 10000), line("more", 5000, { kind: "optional" }));
  assert.deepEqual(said(doc(upgrade, pays([{ cents: 10000 }]), pays([{ cents: 5000 }], { id: "x", when: { line: "more" } }))), none);
});

test("a monthly payment counts once for each month, with what is paid up front taken off", () => {
  const term: Part = { kind: "term", id: "term", months: 6 };
  const care = lines(line("care", 3333, { qty: 6, unit: "month" }), line("setup", 5000));
  const at = (...steps: Pay[]) => ({ ...doc(care, term, pays([{ every: "month" }, ...steps])), tax: { bps: 500 } });
  assert.deepEqual(said(at()), none);
  assert.deepEqual(said(at({ rest: true })), none);
  assert.deepEqual(said(at({ cents: 10000 })), none);
  assert.match(said(at({ cents: 50000 })).problems, /more than the total/);
  assert.match(said(at({ cents: 10000 }, { rest: true })).problems, /more than the total/);
});

test("after a price cut, a deposit already paid is owed back and doesn't block the change", () => {
  const paid = (amountCents: number): StepPayment => ({ p: 1, at: "2026-12-26T00:00:00Z", step: "p0", kind: "payment", amountCents, method: "cash", source: "recorded", paidOn: "2026-12-26" });
  const cut = doc(hundred, pays([{ cents: 15000 }, { rest: true }]));
  assert.notEqual(said(cut).problems, "");
  assert.deepEqual(said(cut, [paid(15000)]), none);
  assert.doesNotThrow(() => checkDoc(cut, [paid(15000)]));
  // A payment nobody has made still has to fit what is left.
  assert.match(said(doc(hundred, pays([{ cents: 5000 }, { cents: 9000 }])), [paid(5000)]).problems, /\$140\.00/);
});
