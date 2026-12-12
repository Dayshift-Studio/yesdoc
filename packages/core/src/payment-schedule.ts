// Revision pricing belongs here. A receipt is a fact, even when the price
// changes. Only amounts enter the signed schedule, never private receipt data.
import { settleSchedule, type Answers, type Doc, type SchedulePart } from "@yesdoc/schema";
import type { StepPayment } from "./obligations.ts";

export function receivedOnSteps(payments: readonly StepPayment[]) {
  return payments.reduce((sum, p) => sum + (p.kind === "payment" ? p.amountCents : -p.amountCents), 0);
}

export function paymentSchedule(part: SchedulePart, doc: Doc, total: number, answers: Answers, payments: readonly StepPayment[], signedOn?: string) {
  const quoted = settleSchedule(part, doc, total, answers, signedOn);
  // A paid instalment can stay fixed only if another step takes the rest.
  // With explicit shares (e.g. 30/70), keep the agreed split. The ledger
  // credits receipts against the revised amounts in obligations().
  if (!payments.length || !part.steps.some(step => step.rest)) return quoted;
  const fixed: Record<string, number> = Object.create(null);
  for (const [i, step] of part.steps.entries()) {
    if (step.rest || quoted[i]!.cents === undefined) continue;
    const receipts = payments.filter((p) => p.step === step.id);
    const settled = receipts.findLast((p) => p.settles !== undefined)?.settles;
    // On a price cut a partial deposit can already exceed the new percentage.
    // Carry the excess into the balance. Refunds affect the outstanding
    // amount in obligations(), never the amount fixed in the signed terms.
    const paid = receivedOnSteps(receipts);
    if (settled !== undefined) fixed[step.id] = settled;
    else if (paid > quoted[i]!.cents!) fixed[step.id] = paid;
  }
  return settleSchedule(part, doc, total, answers, signedOn, fixed).map((step, i) => {
    if (step.cents !== quoted[i]!.cents) delete step.percent;
    return step;
  });
}
