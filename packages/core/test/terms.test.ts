// Refund ladders and terms once frozen, drawn and signed: the days they
// work out are on the signed copy, and after signing the term's notice day
// is something the agreement keeps track of.

import assert from "node:assert/strict";
import test from "node:test";

import type { Doc } from "@yesdoc/schema";

import { obligations } from "../src/obligations.ts";
import { freezeDoc } from "../src/parts.ts";
import { drawVersion } from "../src/pdf.ts";
import { termSaid } from "../src/term-actions.ts";

const doc: Doc = {
  yesdoc: 1,
  id: "retainer",
  title: "Bookkeeping retainer",
  from: { name: "Ledger & Co" },
  to: { name: "Bright Dental" },
  date: "2026-12-04",
  currency: "CAD",
  parts: [
    { kind: "lines", id: "price", items: [{ id: "month", text: "Each month", qty: 1, unit: "month", unitCents: 90000 }] },
    { kind: "field", id: "when", ask: "Start date", type: "date" },
    { kind: "ladder", id: "cancel", from: "when", rungs: [{ id: "early", before: 30, percent: 100 }, { id: "late", before: 0, percent: 50 }] },
    { kind: "term", id: "term", months: 12, renews: true, noticeDays: 30, starts: { field: "when", days: 0 } },
  ],
  signers: [{ id: "s", name: "Dr Bright", email: "bright@example.com" }],
};

test("frozen, a ladder and a term carry their days, and the PDF draws them", async () => {
  const { frozen, fingerprint } = freezeDoc(doc, { field: { when: "2027-01-15" } }, 1);
  const ladder = frozen.parts.find((part) => part.id === "cancel");
  assert.ok(ladder?.kind === "ladder");
  assert.deepEqual(ladder.rungs.map((rung) => [rung.says, rung.until]), [
    ["30 days or more before the start date: a full refund", "2026-12-16"],
    ["Less than 30 days before the start date: 50% refunded", undefined],
  ]);
  const term = frozen.parts.find((part) => part.id === "term");
  assert.ok(term?.kind === "term");
  assert.deepEqual([term.term.starts, term.term.ends, term.term.noticeBy], ["2027-01-15", "2028-01-14", "2027-12-15"]);
  const pdf = await drawVersion(frozen, fingerprint);
  assert.ok(pdf.length > 1000);
});

test("after signing, the term's notice day and renewal are kept track of like any other step", () => {
  const due = obligations(doc, { field: { when: "2027-01-15" } }, { totalCents: 90000, signedOn: "2026-12-05", today: "2027-12-01", paidCents: 0 });
  const notice = due.steps.find((step) => step.id === "term.notice")!;
  assert.deepEqual([notice.text, notice.date, notice.status, notice.days], ["Last day to give notice so it doesn't renew", "2027-12-15", "upcoming", 14]);
  assert.equal(due.next?.id, "term.notice");
  const marked = obligations(doc, { field: { when: "2027-01-15" } }, { totalCents: 90000, signedOn: "2026-12-05", today: "2027-12-01", paidCents: 0, done: { "term.notice": { at: "2027-11-30T10:00:00Z", note: "Renewing" } } });
  assert.equal(marked.next?.id, "term.ends");
});

test("notice on the deadline stops the current cycle, late notice stops the next one", () => {
  const at = (today: string) => obligations(doc, { field: { when: "2027-01-15" } }, { totalCents: 90000, signedOn: "2026-12-05", today, paidCents: 0, canAct: true }).term!;
  const stop = (today: string) => at(today).offers.signer.find(o => o.action === "notice")?.ends;
  assert.equal(stop("2027-12-15"), "2028-01-14");
  assert.equal(stop("2027-12-16"), "2029-01-14");
  assert.equal(at("2030-01-15").ends, "2031-01-14");
  assert.equal(at("2030-01-15").noticeBy, "2030-12-15");
});

test("what one side did about the term reads as a sentence for the other", () => {
  const said = (action: string, intent: string) => termSaid({ action, intent, ends: "2027-05-31" } as Parameters<typeof termSaid>[0], "Sam Rivera");
  assert.equal(said("notice", "notice"), "Sam Rivera gave notice. The agreement ends 2027-05-31.");
  assert.equal(said("renew", "renew"), "Sam Rivera asked to renew through 2027-05-31.");
  assert.equal(said("end", "end"), "Sam Rivera asked to end the agreement early.");
  assert.equal(said("accept", "renew"), "Sam Rivera agreed to renew through 2027-05-31.");
  assert.equal(said("accept", "end"), "Sam Rivera agreed to end the agreement on 2027-05-31.");
  assert.equal(said("decline", "renew"), "Sam Rivera declined to renew.");
  assert.equal(said("withdraw", "end"), "Sam Rivera withdrew the request to end the agreement early.");
});

test("only explicit early notice rights allow either side to end a fixed term on notice", () => {
  const fixed: Doc = { ...doc, parts: [{ kind: "term", id: "period", months: 6, noticeDays: 30 }] };
  const at = (today: string, agreement = fixed) => obligations(agreement, {}, { totalCents: 0, paidCents: 0, canAct: true, signedOn: "2028-01-31", today }).term;
  assert.equal(at("2028-01-31")!.offers.sender.find(o => o.action === "notice")?.ends, "2028-03-01");
  assert.ok(!at("2028-07-15")!.offers.signer.some(o => o.action === "notice"));
  assert.equal(at("2028-07-31")!.status, "Ended");
  assert.equal(at("2028-01-31", { ...fixed, signers: [...fixed.signers, { id: "b", name: "B", email: "b@example.org" }] }), undefined);
  const monthly: Doc = { ...fixed, parts: [{ kind: "term", id: "period", months: 1, renews: true }] };
  assert.equal(at("2028-02-29", monthly)!.ends, "2028-03-30");
});
