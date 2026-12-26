import { billingLimits, money, type DocState } from "@yesdoc/core";

/** A standalone amount must distinguish Canadian and US dollars. */
export function amountWithCurrency(cents: number, currency: string): string {
  return money(cents, currency) + (currency === "CAD" || currency === "USD" ? " " + currency : "");
}

/** Issued invoices keep their face value. Only the part still covered by
 * the current signed price is collectible, across all of them together. */
export function invoiceBalance(state: DocState, total: number | undefined) {
  const limits = billingLimits(state, total);
  return { ...limits, owingCents: state.invoicedCents - state.paidCents - limits.overcommittedCents };
}
