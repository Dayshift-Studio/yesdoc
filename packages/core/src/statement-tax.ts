import type { FrozenDoc } from "./parts.ts";
import type { StepPayment } from "./obligations.ts";
import type { DocState } from "./service.ts";

type Entry = { amountCents: number; taxCents?: number; kind?: string };

/** Round cumulative shares once, including the final cent. All inputs are
 * safe whole cents but their product can exceed JS's exact integer range. */
export function share(amount: number, total: number, tax: number): number {
  return Number((BigInt(amount) * BigInt(tax) * 2n + BigInt(total)) / (2n * BigInt(total)));
}

/** The signed price already includes tax. Never apply a second percentage
 * to a gross amount or infer a rate from unpriced forms or legacy entries. */
export function allocatedTax(basis: { totalCents: number; taxCents?: number }, prior: Entry[], amount: number): number | undefined {
  const { totalCents: total, taxCents: tax } = basis;
  if (tax === undefined || total <= 0 || tax < 0 || tax > total) return;
  let gross = 0;
  let previous = 0;
  for (const entry of prior) {
    if (entry.taxCents === undefined) return;
    const direction = entry.kind === "refund" ? -1 : 1;
    gross += direction * entry.amountCents;
    previous += direction * entry.taxCents;
  }
  if (gross < 0 || previous < 0 || gross + amount > total) return;
  const cents = share(gross + amount, total, tax) - previous;
  // A change to the tax basis can leave earlier amounts irreconcilable.
  // Never assign the difference to the next customer payment.
  if (cents < 0 || cents > amount || Math.abs(cents - share(amount, total, tax)) > 1) return;
  return cents;
}

/** Issuing an invoice allocates its tax once. Payments against that invoice
 * split the reserved amount separately, even after a change order. */
export function signedTax(version: FrozenDoc, state: Pick<DocState, "invoices" | "stepPayments">, amount: number) {
  if (!version.parts.some(part => part.kind === "lines")) return;
  return allocatedTax(version, [
    ...state.invoices.filter(invoice => !invoice.voided),
    ...state.stepPayments.filter(payment => payment.method !== "trust"),
  ], amount);
}

/** Reverse the tax actually allocated to this step, even after a price change. */
export function refundedTax(entries: StepPayment[], amount: number) {
  const payments = entries.filter(p => p.kind === "payment");
  if (payments.some(p => p.taxCents === undefined)) return;
  const totalCents = payments.reduce((sum, p) => sum + p.amountCents, 0);
  const taxCents = payments.reduce((sum, p) => sum + p.taxCents!, 0);
  const refunds = entries.filter(p => p.kind === "refund").map(({ amountCents, taxCents }) => ({ amountCents, taxCents }));
  return allocatedTax({ totalCents, taxCents }, refunds, amount);
}
