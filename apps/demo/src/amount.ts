import { billingLimits, type DocState } from "@yesdoc/core";

export { amountWithCurrency } from "@yesdoc/core";

/** Issued invoices keep their face value. Only the part still covered by
 * the current signed price is collectible, across all of them together. */
export function invoiceBalance(state: DocState, total: number | undefined) {
  const limits = billingLimits(state, total);
  return { ...limits, owingCents: state.invoicedCents - state.paidCents - limits.overcommittedCents };
}
