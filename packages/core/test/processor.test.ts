import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { verifyPdf } from "@yesdoc/verify";
import { sha256 } from "../src/canonical.ts";
import { stepRefundLimits } from "../src/obligations.ts";
import { fileSealKey } from "../src/seal-key.ts";
import { SigningService, type DocInput } from "../src/service.ts";
import { SqliteStore } from "../src/store-sqlite.ts";
import { LogConflict } from "../src/store.ts";

const home = mkdtempSync(join(tmpdir(), "yesdoc-processor-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: home });
const processorKey = sha256("test payment 1");
const refundKey = sha256("test refund 1");
const payment = { source: "stripe", method: "card", amountCents: 2100, processorKey } as const;
const refund = { ...payment, processorKey: refundKey, processorPaymentKey: processorKey, amountCents: 1050 };

async function job(t: TestContext) {
  const store = new SqliteStore(":memory:");
  t.after(() => store.close());
  let code = "";
  const service = new SigningService({
    store, sealKey, sender: { send: async m => { code = m.code; } },
    now: () => new Date("2026-12-13T18:00:00Z"),
  });
  const doc: DocInput = {
    yesdoc: 1, title: "Paint the entrance", date: "2026-12-13", currency: "CAD",
    from: { name: "West End Paint" }, to: { name: "Pat Reed" },
    signers: [{ id: "pat", name: "Pat Reed", email: "pat@example.test" }],
    tax: { label: "GST", bps: 500 },
    parts: [
      { kind: "lines", id: "work", items: [{ id: "paint", text: "Entrance", qty: 1, unitCents: 40000 }] },
      { kind: "schedule", id: "pay", steps: [
        { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
        { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
      ] },
    ],
  };
  const { docId } = await service.create(doc);
  async function sign(rev: number) {
    const { n } = await service.freeze(docId, rev);
    const { challengeId } = await service.requestCode(docId, n);
    return service.sign(docId, { challengeId, code, agree: true, typedName: "Pat Reed", mark: [[[10, 50], [100, 90], [300, 40]]] });
  }
  await sign(1);
  return { service, docId, sign, doc, store };
}

test("the processor reference is unique across a job and private to its atomic ledger entry", async t => {
  const { service, docId, store } = await job(t);
  const signed = await service.sealedPdf(docId);
  const head = (await service.state(docId)).head.hash;
  const capture = () => service.payStep(docId, "deposit", payment, head);
  const results = await Promise.allSettled([capture(), capture()]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.ok(results.some(result => result.status === "rejected" && result.reason instanceof LogConflict));
  const receipt = await service.statementPdf(docId, "receipt", 1);
  assert.equal((await verifyPdf(receipt)).status, "intact");
  const text = execFileSync("pdftotext", ["-", "-"], { input: receipt, encoding: "utf8" });
  assert.match(text, /confirmed by the payment processor/);
  assert.doesNotMatch(text, new RegExp(processorKey));
  await assert.rejects(service.payStep(docId, "balance", payment), { code: "duplicate_processor" });
  await service.refundStep(docId, "deposit", refund);
  await assert.rejects(service.payStep(docId, "deposit", payment), { code: "duplicate_processor" });
  await assert.rejects(service.refundStep(docId, "deposit", refund), { code: "duplicate_processor" });
  await assert.rejects(service.payStep(docId, "deposit", { ...payment, processorKey: refundKey }), { code: "duplicate_processor" });
  const changes = (await store.readLog(docId)).filter(e => e.kind === "step.paid" || e.kind === "step.refunded");
  assert.equal(changes.length, 2);
  assert.equal(changes[0]!.data.processorKey, processorKey);
  assert.equal(changes[1]!.data.processorPaymentKey, processorKey);
  assert.equal(changes[1]!.data.processorKey, refundKey);
  const visible = [await service.obligations(docId), (await service.state(docId)).stepPayments, await service.record(docId, "shared"), await service.record(docId)];
  assert.doesNotMatch(JSON.stringify(visible), new RegExp([processorKey, refundKey, "processorKey", "processorPaymentKey"].join("|")));
  assert.deepEqual(await service.sealedPdf(docId), signed);
  assert.deepEqual(await service.statementPdf(docId, "receipt", 1), receipt);
  assert.equal((await service.audit(docId)).check.ok, true);
});

test("refunds stay within the original processor charge, manual receipt or trust deposit, even after the signed price changes", async t => {
  const { service, docId, doc, sign } = await job(t);
  const second = sha256("payment two");
  await service.payStep(docId, "deposit", payment);
  await service.payStep(docId, "deposit", { ...payment, processorKey: second });
  await service.payStep(docId, "deposit", { amountCents: 2100, method: "trust", heldBy: "Escrow office" });
  await service.payStep(docId, "deposit", { amountCents: 4200, method: "cash" });
  const limits = async () => stepRefundLimits((await service.state(docId)).stepPayments);
  assert.deepEqual(await limits(), { receivedCents: 4200, heldCents: 2100, processorCents: 4200, unallocatedCents: 0 });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 4201, method: "card" }), { code: "over_refund" });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 2101, method: "trust" }), { code: "over_refund" });
  await assert.rejects(service.refundStep(docId, "deposit", { ...refund, amountCents: 2101 }), { code: "over_refund" });
  await assert.rejects(service.refundStep(docId, "deposit", { ...refund, method: "ach" }), { code: "bad_processor" });
  await assert.rejects(service.refundStep(docId, "deposit", { ...refund, processorPaymentKey: sha256("no such payment") }), { code: "bad_processor" });
  await assert.rejects(service.refundStep(docId, "balance", refund), { code: "bad_processor" });
  await assert.rejects(service.refundStep(docId, "deposit", { ...refund, processorKey: undefined, processorPaymentKey: undefined }), { code: "bad_processor" });
  await service.refundStep(docId, "deposit", refund);
  const last = { ...refund, processorKey: sha256("refund two") };
  await assert.rejects(service.refundStep(docId, "deposit", { ...last, amountCents: 1051 }), { code: "over_refund" });
  await service.refundStep(docId, "deposit", last);
  await service.refundStep(docId, "deposit", { amountCents: 4200, method: "wire" });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 1, method: "card" }), { code: "over_refund" });
  assert.deepEqual(await limits(), { receivedCents: 0, heldCents: 2100, processorCents: 2100, unallocatedCents: 0 });
  const first = await service.statementPdf(docId, "receipt", 1);
  const work = doc.parts[0];
  assert.ok(work?.kind === "lines");
  work.items[0]!.unitCents = 2000;
  const { rev } = await service.proposeChange(docId, doc, "Smaller job");
  await sign(rev);
  const signed = await service.sealedPdf(docId);
  assert.equal((await service.obligations(docId))!.owedBackCents, 2100);
  const final = { ...refund, processorKey: sha256("second payment refund"), processorPaymentKey: second, amountCents: 2100 };
  await service.refundStep(docId, "deposit", final);
  assert.equal((await service.obligations(docId))!.owedBackCents, undefined);
  assert.equal((await limits()).processorCents, 0);
  await assert.rejects(service.refundStep(docId, "deposit", final), { code: "duplicate_processor" });
  await assert.rejects(service.payStep(docId, "deposit", payment), { code: "duplicate_processor" });
  assert.deepEqual((await service.state(docId)).stepPayments.map(p => p.taxCents), [100, 100, undefined, 200, 50, 50, 200, 100]);
  assert.deepEqual(await service.statementPdf(docId, "receipt", 1), first);
  assert.deepEqual(await service.sealedPdf(docId), signed);
});

test("racing refund deliveries reverse the exact original tax share once", async t => {
  const { service, docId } = await job(t);
  const second = sha256("other payment");
  // Rounding puts the extra cent of GST on the second receipt.
  await service.payStep(docId, "deposit", { ...payment, amountCents: 52 });
  await service.payStep(docId, "deposit", { ...payment, amountCents: 52, processorKey: second });
  const head = (await service.state(docId)).head.hash;
  const reverse = () => service.refundStep(docId, "deposit", { ...refund, amountCents: 52 }, head);
  const results = await Promise.allSettled([reverse(), reverse()]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.ok(results.some(result => result.status === "rejected" && result.reason instanceof LogConflict));
  await service.refundStep(docId, "deposit", {
    ...refund, amountCents: 52, processorKey: sha256("other refund"), processorPaymentKey: second,
  });
  assert.deepEqual((await service.state(docId)).stepPayments.map(p => p.taxCents), [2, 3, 2, 3]);
});

test("private references are validated and keyless legacy credits remain separate", async t => {
  const { service, docId } = await job(t);
  for (const entry of [
    { ...payment, source: "recorded" as const },
    { ...payment, method: "trust" as const, heldBy: "Example brokerage" },
    { ...payment, processorKey: "abcd" },
    { ...payment, processorKey: processorKey.toUpperCase() },
    { ...payment, processorPaymentKey: processorKey },
  ]) await assert.rejects(service.payStep(docId, "deposit", entry), { code: "bad_processor" });
  await service.payStep(docId, "deposit", { ...payment, processorKey: undefined, amountCents: 1000 });
  await service.payStep(docId, "deposit", payment);
  for (const entry of [
    { ...refund, source: "recorded" as const },
    { ...refund, processorKey: undefined },
    { ...refund, processorPaymentKey: undefined },
    { ...refund, processorPaymentKey: "x".repeat(64) },
  ]) await assert.rejects(service.refundStep(docId, "deposit", entry), { code: "bad_processor" });
  const unlinked = { method: "card" as const, source: "stripe" as const, amountCents: 1000 };
  await assert.rejects(service.refundStep(docId, "deposit", { ...unlinked, amountCents: 1001 }), { code: "over_refund" });
  await service.refundStep(docId, "deposit", unlinked);
  await service.refundStep(docId, "deposit", { ...refund, amountCents: payment.amountCents });
  assert.equal((await service.obligations(docId))!.steps[0]!.leftCents, 10500);
});
