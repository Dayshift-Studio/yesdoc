import assert from "node:assert/strict";
import test from "node:test";
import { freezeDoc, type Doc, type DocState, type Obligation, type Obligations } from "@yesdoc/core";
import { signedPage } from "../src/views.ts";

const doc: Doc = {
  yesdoc: 1, id: "signed-terms", date: "2026-12-20", currency: "CAD", title: "Studio session",
  from: { name: "Studio" }, to: { name: "Recipient" },
  signers: [{ id: "recipient", name: "Recipient", email: "recipient@example.test" }],
  parts: [{ kind: "lines", id: "work", items: [{ id: "session", text: "Session", qty: 1, unitCents: 50000 }] }],
};
const state = { docId: doc.id, signed: { n: 1, at: "2026-12-20T12:00:00Z" }, invoices: [], stepPayments: [], paidCents: 0, invoicedCents: 0, nodes: [] } as unknown as DocState;
const price: Obligation = { id: "pay", part: "schedule", text: "Final balance", cents: 50000, leftCents: 50000, status: "open" };

function summary(due: Obligations, currency = "CAD") {
  const { frozen } = freezeDoc({ ...doc, currency }, {}, 1);
  const page = signedPage({ frozen, state, justSigned: true, due }).text;
  const header = /<section class="signed-summary".*?<\/section>/s.exec(page)?.[0];
  assert.ok(header);
  return header.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("signed status follows the first open date, including unfinished work and a partial refund", () => {
  const future = { ...price, date: "2027-01-02", status: "upcoming" } as const;
  assert.match(summary({ steps: [future], next: future }), /Final balance Due Jan 2, 2027 \$500\.00 CAD/);
  const first = { id: "proof", text: "Review proofs", part: "work", date: "2026-12-19", status: "overdue" } as const;
  const work = summary({ steps: [future, first], next: first });
  assert.match(work, /Review proofs Overdue since Dec 19, 2026/);
  assert.doesNotMatch(work, /balance|\$/i);
  const reopened = { ...price, leftCents: 12000, refundedCents: 12000, due: "On delivery" };
  const open = summary({ steps: [reopened], next: reopened }, "AUD");
  assert.match(open, /Final balance On delivery \$120\.00 AUD left/);
  assert.doesNotMatch(open, /AUD AUD|Paid in full/);
});

test("an overpayment, credit in trust or stopped schedule never reads as paid in full", () => {
  const paid = { ...price, leftCents: 0, status: "paid" } as const;
  assert.match(summary({ steps: [paid] }), /Paid in full/);
  const over = summary({ steps: [paid], owedBackCents: 12000 });
  assert.match(over, /Refund due \$120\.00 CAD/);
  assert.doesNotMatch(over, /Paid in full|Schedule complete/);
  for (const settled of [{ ...paid, heldCents: 50000 }, { ...paid, status: "stopped" } as const]) {
    assert.doesNotMatch(summary({ steps: [settled] }), /Paid in full|Refund due/);
  }
});

test("a repeating payment reads its dates as people write them", () => {
  const { frozen } = freezeDoc({ ...doc, parts: [{ kind: "term", id: "term", months: 6, starts: { date: "2027-01-01" }, renews: true, renewMonths: 1, noticeDays: 30 }, { kind: "lines", id: "work", items: [{ id: "m", text: "Retainer", qty: 6, unit: "month", unitCents: 80000 }] }, { kind: "schedule", id: "plan", steps: [{ id: "monthly", text: "Monthly payment", every: "month", due: { date: "2027-01-01" } }] }] } as any, {}, 1);
  const words = signedPage({ frozen, state, justSigned: true }).text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(words, /Jan 1, 2027, then every month/);
  assert.doesNotMatch(words, /2027-\d\d-\d\d/);
});
