// A monthly payment follows the term it is paid over: each month falls due
// when it begins, a renewal adds months, and an end stops the ones that had
// not begun. Money already received is never lost along the way.

import assert from "node:assert/strict";
import test from "node:test";

import { check, type Answers, type Doc, type Part } from "@yesdoc/schema";

import { obligations, type StepPayment } from "../src/obligations.ts";
import { freezeDoc } from "../src/parts.ts";
import type { CurrentTerm, TermEvent, TermSide } from "../src/term-actions.ts";

const SIGNED = "2027-01-01";

const lines: Part = { kind: "lines", id: "price", items: [
  { id: "social", text: "Social media", qty: 6, unit: "month", unitCents: 85000 },
  { id: "shoot", text: "Monthly shoot", kind: "optional", qty: 6, unit: "month", unitCents: 30000 },
  { id: "setup", text: "Setup", kind: "optional", qty: 1, unitCents: 50000 },
] };
const minimum: Part = { kind: "term", id: "term", months: 6, renews: true, renewMonths: 1, noticeDays: 30 };
const fixed: Part = { kind: "term", id: "term", months: 6 };
const monthly: Part = { kind: "schedule", id: "pay", steps: [{ id: "monthly", text: "Monthly payment", every: "month" }] };

const doc = (...parts: Part[]): Doc => ({
  yesdoc: 1, id: "retainer", title: "Retainer", from: { name: "Half Light" }, to: { name: "Nia" }, date: SIGNED, currency: "CAD",
  tax: { bps: 500, label: "GST" }, parts, signers: [{ id: "s", name: "Nia", email: "nia@example.com" }],
});

const on = (agreement: Doc, today: string, more: { answers?: Answers; termEvents?: TermEvent[]; payments?: StepPayment[]; paidCents?: number } = {}) => {
  assert.deepEqual(check(agreement), []);
  const { answers = {}, ...rest } = more;
  const { frozen } = freezeDoc(agreement, answers, 1);
  return { frozen, due: obligations(agreement, answers, { totalCents: frozen.totalCents, taxCents: frozen.taxCents, signedOn: SIGNED, today, paidCents: 0, canAct: true, version: 1, ...rest }) };
};
type Due = ReturnType<typeof on>["due"];
const months = (due: Due) => due.steps.filter((step) => step.repeats);
const row = (due: Due, id: string) => due.steps.find((step) => step.id === id)!;
const confirm = (term: CurrentTerm, side: TermSide, action: string): TermEvent => {
  const { label: _, ...offer } = term.offers[side].find((one) => one.action === action)!;
  return { ...offer, key: term.key, version: 1, at: `${term.today}T12:00:00Z`, side };
};
const paid = (step: string, amountCents: number, p = 1, more: Partial<StepPayment> = {}): StepPayment =>
  ({ p, at: "2027-01-02T10:00:00Z", step, kind: "payment", amountCents, method: "e-transfer", source: "recorded", paidOn: "2027-01-02", ...more });

test("six months then month to month is signed as six payments, on one row that says what follows", () => {
  const { frozen } = on(doc(lines, minimum, monthly), SIGNED);
  assert.equal(frozen.totalCents, 535500);
  const term = frozen.parts.find((part) => part.kind === "term")!;
  assert.equal(term.kind === "term" && term.term.says, "6 months from signing, then month to month, until either side gives 30 days' notice before a month ends.");
  const schedule = frozen.parts.find((part) => part.kind === "schedule")!;
  assert.deepEqual(schedule.kind === "schedule" && schedule.steps.map((step) => [step.id, step.cents, step.due]), [
    ["monthly", 89250, "On signing, then every month: 6 payments, and monthly after that until it ends"],
  ]);
});

test("each month of the term is its own payment, and another appears once it is sure to run", () => {
  const agreement = doc(lines, minimum, monthly);
  const at = (today: string) => on(agreement, today).due;
  const first = at(SIGNED);
  assert.deepEqual(months(first).map((step) => [step.id, step.text, step.date, step.cents]), [
    ["monthly.1", "Monthly payment, January 2027", "2027-01-01", 89250],
    ["monthly.2", "Monthly payment, February 2027", "2027-02-01", 89250],
    ["monthly.3", "Monthly payment, March 2027", "2027-03-01", 89250],
    ["monthly.4", "Monthly payment, April 2027", "2027-04-01", 89250],
    ["monthly.5", "Monthly payment, May 2027", "2027-05-01", 89250],
    ["monthly.6", "Monthly payment, June 2027", "2027-06-01", 89250],
  ]);
  assert.deepEqual([first.agreedCents, first.agreedTaxCents], [535500, 25500]);
  // Notice by May 31 still ends it with June. A day later July is agreed, and so is its payment.
  assert.equal(months(at("2027-05-31")).length, 6);
  const july = at("2027-06-01");
  assert.deepEqual([months(july).length, row(july, "monthly.7").date, july.agreedCents, july.agreedTaxCents], [7, "2027-07-01", 624750, 29750]);
  assert.deepEqual([july.term!.ends, july.term!.noticeBy, july.term!.noticeEnds], ["2027-06-30", "2027-07-01", "2027-07-31"]);
  assert.equal(months(at("2028-01-15")).length, 14);
});

test("notice in the monthly part ends it with the month, and stops the payments after it", () => {
  const agreement = doc(lines, minimum, monthly);
  const { due } = on(agreement, "2027-09-10");
  const notice = confirm(due.term!, "signer", "notice");
  assert.equal(notice.ends, "2027-10-31");
  const after = on(agreement, "2028-02-01", { termEvents: [notice] }).due;
  assert.equal(after.term!.status, "Ended");
  assert.deepEqual([months(after).length, months(after).at(-1)!.text], [10, "Monthly payment, October 2027"]);
  assert.equal(after.agreedCents, 892500);
});

test("one-time work is paid once with the first month, and the parts add up to the total", () => {
  const { frozen, due } = on(doc(lines, minimum, monthly), SIGNED, { answers: { on: { shoot: true, setup: true } } });
  assert.deepEqual([row(due, "monthly.once").cents, row(due, "monthly.once").date], [52500, "2027-01-01"]);
  assert.equal(months(due)[0]!.cents, 120750);
  assert.equal(due.steps.reduce((sum, step) => sum + (step.cents ?? 0), 0), frozen.totalCents);
  // A price whose tax doesn't round evenly leaves the odd cent on the last month signed.
  const odd = doc({ kind: "lines", id: "price", items: [{ id: "care", text: "Care", qty: 6, unit: "month", unitCents: 3333 }] }, minimum, monthly);
  const uneven = on(odd, SIGNED);
  assert.deepEqual([uneven.frozen.totalCents, months(uneven.due).map((step) => step.cents)], [20998, [3500, 3500, 3500, 3500, 3500, 3498]]);
  assert.equal(row(on(odd, "2027-06-01").due, "monthly.7").cents, 3500);
});

test("an early end removes only the unpaid share of a month partly covered by the advance", () => {
  const price: Part = { kind: "lines", id: "price", items: [{ id: "care", text: "Care", qty: 6, unit: "month", unitCents: 10000 }] };
  const stop = (agreement: Doc) => {
    const request = confirm(on(agreement, "2027-03-10").due.term!, "signer", "end");
    const pending = on(agreement, "2027-03-11", { termEvents: [request] }).due;
    return on(agreement, "2027-03-20", { termEvents: [request, confirm(pending.term!, "sender", "accept")] }).due;
  };
  const advance = stop(doc(price, fixed, { kind: "schedule", id: "pay", steps: [
    { id: "upfront", text: "On signing", cents: 50000 },
    { id: "monthly", text: "Monthly payment", every: "month" },
  ] }));
  // The advance already covers $80 of the $105 May instalment. Only $25 of it stops.
  assert.deepEqual([advance.agreedCents, advance.agreedTaxCents], [50000, 2381]);
});

test("rounding cannot turn a small final instalment into a credit against the renewal", () => {
  const agreement = doc({ kind: "lines", id: "price", items: [{ id: "care", text: "Storage", qty: 48, unit: "month", unitCents: 10 }] },
    { kind: "term", id: "term", months: 48, renews: true, renewMonths: 1, noticeDays: 0 }, monthly);
  // $4.80 + 24 cents of tax. Each renewal month costs 11 cents.
  const start = on(agreement, SIGNED);
  const dates = months(start.due);
  assert.equal(dates.length, 48);
  assert.equal(start.frozen.totalCents, 504);
  assert.ok(dates.every((step) => step.cents === 10 || step.cents === 11));
  assert.equal(dates.reduce((sum, step) => sum + step.cents!, 0), 504);
  const renewed = on(agreement, "2031-01-01").due;
  assert.deepEqual([row(renewed, "monthly.49").cents, renewed.agreedCents, renewed.agreedTaxCents], [11, 515, 25]);
});

test("renewing a fixed term adds its months once both sides have agreed", () => {
  const agreement = doc(lines, fixed, monthly);
  const request = confirm(on(agreement, "2027-06-10").due.term!, "sender", "renew");
  const pending = on(agreement, "2027-06-11", { termEvents: [request] }).due;
  assert.equal(pending.agreedCents, 535500, "a request alone adds nothing");
  const accepted = on(agreement, "2027-06-11", { termEvents: [request, confirm(pending.term!, "signer", "accept")] }).due;
  assert.deepEqual([months(accepted).length, months(accepted).at(-1)!.date, accepted.agreedCents], [12, "2027-12-01", 1071000]);
});

test("ending early by agreement stops later months, keeps what is owed and gives back what was prepaid", () => {
  const agreement = doc(lines, fixed, monthly);
  const payments = [paid("monthly.1", 89250, 1, { settles: 89250 }), paid("monthly.5", 89250, 2, { settles: 89250 })];
  const request = confirm(on(agreement, "2027-03-10").due.term!, "signer", "end");
  assert.match(request.summary, /Payments due after that day stop\.$/);
  const pending = on(agreement, "2027-03-10", { termEvents: [request], payments }).due;
  assert.equal(pending.owedBackCents, undefined);
  const { due } = on(agreement, "2027-03-20", { termEvents: [request, confirm(pending.term!, "sender", "accept")], payments });
  // May was paid ahead and never began, so its money covers one of the months that did.
  assert.deepEqual(months(due).map((step) => [step.status, step.leftCents]), [["paid", 0], ["overdue", 89250], ["paid", 0], ["stopped", 0], ["stopped", 0], ["stopped", 0]]);
  assert.deepEqual([due.agreedCents, due.owedBackCents], [267750, undefined]);
  const all = on(agreement, "2027-03-20", { termEvents: [request, confirm(pending.term!, "sender", "accept")], payments: [1, 2, 3, 4].map((n) => paid(`monthly.${n}`, 89250, n, { settles: 89250 })) }).due;
  assert.equal(all.owedBackCents, 89250);
  assert.ok(row(all, "monthly.4"), "a month with money on it stays, so it can be given back");
});

test("an agreed early end stops ordinary payments due later, unless it was agreed before that was said", () => {
  const steps: Part = { kind: "schedule", id: "pay", steps: [
    { id: "a", text: "First", percent: 5000, due: { date: "2027-02-01" } },
    { id: "b", text: "Second", rest: true, due: { date: "2027-05-01" } },
  ] };
  const agreement = doc(lines, fixed, steps);
  const payments = [paid("b", 10000)];
  const request = confirm(on(agreement, "2027-03-10").due.term!, "signer", "end");
  const end = (event: TermEvent) => {
    const pending = on(agreement, "2027-03-10", { termEvents: [event], payments }).due;
    return on(agreement, "2027-06-01", { termEvents: [event, confirm(pending.term!, "sender", "accept")], payments }).due;
  };
  const stopped = end(request);
  assert.deepEqual([row(stopped, "a").status, row(stopped, "b").status, row(stopped, "b").leftCents], ["overdue", "stopped", 0]);
  assert.equal(stopped.agreedCents, 267750 + 10000, "what was already paid on it stays paid");
  const { stopsLater: _, ...earlier } = request;
  const kept = end(earlier);
  assert.deepEqual([row(kept, "b").status, kept.agreedCents], ["overdue", 535500]);
});

test("a month paid in full keeps its price when a change order raises the rate", () => {
  const raised = structuredClone(lines) as Extract<Part, { kind: "lines" }>;
  raised.items[0]!.unitCents = 100000;
  const { due } = on(doc(raised, fixed, monthly), "2027-02-01", { payments: [paid("monthly.1", 89250, 1, { settles: 89250 })] });
  assert.deepEqual(months(due).map((step) => step.cents), [89250, 105000, 105000, 105000, 105000, 105000]);
  assert.equal(row(due, "monthly.1").status, "paid");
});

test("with no priced lines, the step's own amount is the monthly payment", () => {
  const agreement = doc({ ...minimum, months: 1 } as Part, { kind: "schedule", id: "pay", steps: [{ id: "rent", text: "Rent", every: "month", cents: 120000, due: { date: "2027-01-31" } }] });
  delete agreement.tax;
  delete (agreement.parts[0] as { renewMonths?: number }).renewMonths;
  const { due } = on(agreement, "2027-03-10");
  assert.deepEqual(months(due).map((step) => [step.date, step.cents]), [["2027-01-31", 120000], ["2027-02-28", 120000], ["2027-03-31", 120000], ["2027-04-30", 120000]]);
  assert.equal(due.agreedCents, undefined);
});
