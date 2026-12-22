import assert from "node:assert/strict";
import test from "node:test";
import { obligations, type Doc, type StepPayment } from "@yesdoc/core";
import { retainerOverview, retainerSnapshot } from "../src/retainer.ts";

function payments(today = "2027-01-01", receipts: StepPayment[] = []) {
  const doc: Doc = {
    id: "care", yesdoc: 1, title: "Website care", currency: "CAD", date: "2026-10-15",
    from: { name: "Studio" }, to: { name: "Jamie Ellis" },
    signers: [{ id: "client", name: "Jamie Ellis", email: "jamie@example.org" }],
    parts: [
      { kind: "lines", id: "work", items: [{ id: "care", text: "Website care", qty: 4, unitCents: 50000 }] },
      { kind: "term", id: "term", months: 4, noticeDays: 10, renews: true },
      { kind: "schedule", id: "months", steps: [
        { id: "nov", text: "November care", cents: 50000, due: { date: "2026-11-01" } },
        { id: "dec", text: "December care", cents: 50000, due: { date: "2026-12-01" } },
        { id: "jan", text: "January care", cents: 50000, due: { date: "2027-01-01" } },
        { id: "feb", text: "February care", cents: 50000, due: { date: "2027-02-01" } },
      ] },
    ],
  };
  return obligations(doc, {}, { totalCents: 200000, signedOn: "2026-10-15", today, paidCents: 0, payments: receipts });
}

const received = { at: "2026-11-01T10:30:00Z", p: 1, step: "nov", kind: "payment", amountCents: 50000,
  paidOn: "2026-11-01", method: "e-transfer", source: "recorded" } as const;

test("the monthly overview uses only signed dates and existing balances across a year boundary", () => {
  const due = payments("2027-01-01", [received, { ...received, p: 2, step: "dec", amountCents: 12500 }]);
  const before = structuredClone(due);
  const plan = retainerSnapshot(due, 200000)!;
  assert.equal(plan.paid, 62500);
  assert.equal(plan.next?.date, "2026-12-01");
  assert.equal(plan.next?.leftCents, 37500);
  const result = retainerOverview(due, "CAD")!.text;
  assert.match(result, /Monthly payments.*\$500\.00 CAD/);
  const rows = [...result.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(m => m[1]!.replace(/<[^>]+>/g, " "));
  assert.equal(rows.length, 4);
  assert.match(rows[0]!, /Nov 2026\s+Paid/);
  assert.match(rows[1]!, /Dec 2026\s+Overdue.*\$375\.00 left/);
  assert.match(rows[2]!, /Jan 2027\s+Due today/);
  assert.match(rows[3]!, /Feb 2027\s+Upcoming/);
  assert.doesNotMatch(result, /Mar 2027|Renews|invoice|<form|<button|<a\b/i);
  assert.deepEqual(due, before);
});

test("ordinary deposits, irregular amounts, relative dates and gaps keep their ordinary schedule", () => {
  const steps = payments().steps.filter(s => s.cents !== undefined);
  const [first, second, third] = steps;
  const overview = (items: typeof steps) => retainerOverview({ steps: items }, "USD");
  assert.equal(retainerOverview(undefined, "USD"), undefined);
  assert.equal(overview(steps.slice(0, 2)), undefined);
  assert.equal(overview([first!, third!, steps[3]!]), undefined);
  assert.equal(overview([first!, first!, third!]), undefined);
  for (const change of [
    { cents: 20000 }, { date: undefined }, { text: "Framing complete" }, { part: "deposit" },
    { date: "2026-12-11", due: "2026-12-11" }, { due: "47 days after signing" },
    { date: "2026-12-32", due: "2026-12-32" },
  ]) assert.equal(overview([first!, { ...second!, ...change }, third!])?.text, undefined, JSON.stringify(change));
  assert.equal(overview(steps.map(s => ({ ...s, text: "Deposit" }))), undefined);
});

test("end-of-month payments follow signed leap-year dates without adding the next month", () => {
  const base = payments("2027-12-01").steps.filter(s => s.cents !== undefined);
  const overview = (dates: string[]) => retainerOverview({ steps: dates.map((date, i) => ({
    ...base[i]!, date, due: date, text: "Retainer month " + (i + 1),
  })) }, "USD");
  const result = overview(["2028-02-29", "2028-03-31", "2028-04-30"])!.text;
  assert.match(result, /\$500\.00 USD/);
  assert.match(result, /datetime="2028-02-29">Feb 2028/);
  assert.doesNotMatch(result, /May/);
  assert.equal(overview(["2028-01-31", "2028-02-28", "2028-03-31"]), undefined);
});

test("holding money in trust and refunding part never imply the remaining balance is paid", () => {
  const trust = { ...received, method: "trust", heldBy: "Fictional Trust" } as const;
  const overview = (receipts: StepPayment[]) => retainerOverview(payments("2027-01-01", receipts), "CAD")!.text;
  assert.match(overview([trust]), /Nov 2026<\/time><span>Held in trust/);
  const refunded = overview([trust, { ...trust, p: 2, kind: "refund", amountCents: 10000 }]);
  assert.match(refunded, /Nov 2026<\/time><span>Overdue<\/span><span>\$100\.00 left/);
  assert.doesNotMatch(refunded, /Paid|Held in trust|Fictional Trust/);
});

test("a final extra counts toward the signed total, but ambiguous balances keep the full ledger", () => {
  const due = payments();
  const steps = due.steps.filter(s => s.cents !== undefined);
  steps.at(-1)!.cents = steps.at(-1)!.leftCents = 80000;
  due.agreedCents = 230000;
  assert.equal(retainerSnapshot(due, 230000)?.paid, 0);
  assert.equal(retainerSnapshot(due, 200000), undefined);
  assert.equal(retainerSnapshot({ steps }, 230000), undefined);
  assert.equal(retainerSnapshot({ ...due, owedBackCents: 1 }, 230000), undefined);
  // An early end leaves later payments with nothing left on them. They were never paid.
  assert.equal(retainerSnapshot({ ...due, steps: [...steps.slice(0, -1), { ...steps.at(-1)!, status: "stopped", leftCents: 0 }] }, 230000), undefined);
  assert.equal(retainerSnapshot({ ...due, agreedCents: 280000 }, 230000), undefined);
  for (const change of [{ heldCents: 1 }, { refundedCents: 1 }, { leftCents: 50001 }, { leftCents: -1 }]) {
    const altered = [{ ...steps[0]!, ...change }, ...steps.slice(1)];
    assert.equal(retainerSnapshot({ ...due, steps: altered }, 230000), undefined);
  }
});
