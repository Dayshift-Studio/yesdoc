import assert from "node:assert/strict";
import test from "node:test";

import { obligations, type Doc, type DocState } from "@yesdoc/core";

import { comingRow, comingSays, comingUp, inDateOrder } from "../src/coming-up.ts";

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
      { id: "plan", text: "Send the yearly plan", due: { date: "2026-12-20" } },
      { id: "jan", text: "January care", cents: 50000, due: { date: "2027-01-01" } },
      { id: "feb", text: "February care", cents: 50000, due: { date: "2027-02-01" } },
    ] },
  ],
};
const state = (more: Partial<DocState> = {}) => ({ docId: "care", invoices: [], invoicedCents: 0, paidCents: 0, stepPayments: [paid], ...more }) as unknown as DocState;
const paid = { at: "2026-11-01T10:30:00Z", p: 1, step: "nov", kind: "payment", amountCents: 50000, paidOn: "2026-11-01", method: "e-transfer", source: "recorded" } as const;
const at = new Date("2026-12-10T18:00:00Z");

function signed(within: number, more: Partial<DocState> = {}) {
  const due = obligations(doc, {}, { totalCents: 200000, signedOn: "2026-10-15", today: "2026-12-10", paidCents: 0, payments: [paid] });
  const terms = { frozen: { currency: "CAD", parts: doc.parts, totalCents: 200000 }, due } as unknown as Parameters<typeof comingUp>[1];
  return inDateOrder(comingUp({ doc, state: state(more) }, terms, at, "UTC", within));
}

test("what is overdue comes first, what is paid is left out, and nothing past the window shows", () => {
  const all = signed(30);
  assert.deepEqual(all.map((one) => [one.kind, one.what, one.date, one.days, one.leftCents]), [
    ["payment", "December care", "2026-12-01", -9, 50000],
    ["step", "Send the yearly plan", "2026-12-20", 10, undefined],
    ["payment", "January care", "2027-01-01", 22, 50000],
  ]);
  assert.equal(comingSays(all[0]!), 'Dec 1, 2026 (9 days overdue): December care, $500.00, Jamie Ellis, "Website care"');
  const row = comingRow(all[0]!, "https://yesdoc.app/business/d/care");
  assert.deepEqual([row.tone, row.day, row.amount, row.state], ["needs", "2026-12-01", "$500.00", "9 days overdue · Jamie Ellis · Website care"]);
});

test("a longer look adds the last day to give notice and the renewal, once each", () => {
  const all = signed(90);
  assert.deepEqual(all.slice(3).map((one) => [one.kind, one.date]), [["payment", "2027-02-01"], ["notice", "2027-02-04"], ["renews", "2027-02-14"]]);
});

test("an unpaid invoice and a confirmed time count; a voided invoice and a withdrawn agreement don't", () => {
  const invoice = { i: 1, n: 1, amountCents: 30000, paidCents: 10000, due: "2026-12-12" };
  const slot = { status: "confirmed", start: "2026-12-15T02:00:00Z", end: "2026-12-15T03:00:00Z", timeZone: "America/Edmonton" };
  // The invoice asks for part of what the schedule asks for, so December counts only the rest.
  const more = { invoices: [invoice, { ...invoice, i: 2, voided: true }], scheduling: [slot] } as unknown as Partial<DocState>;
  const all = signed(7, more);
  assert.deepEqual(all.map((one) => [one.kind, one.date, one.leftCents]), [["payment", "2026-12-01", 30000], ["payment", "2026-12-12", 20000], ["booked", "2026-12-14", undefined]]);
  assert.deepEqual(signed(30, { ...more, withdrawn: { at: "2026-12-09T00:00:00Z" } } as unknown as Partial<DocState>), []);
});

test("an unsigned link counts only until it expires", () => {
  const open = { ...doc, expiresAt: "2026-12-13T05:00:00Z" };
  const look = (now: Date) => comingUp({ doc: open, state: state() }, undefined, now, "America/Edmonton", 30).map((one) => [one.kind, one.date, one.days]);
  assert.deepEqual(look(at), [["expires", "2026-12-12", 2]]);
  assert.deepEqual(look(new Date("2026-12-13T06:00:00Z")), []);
});
