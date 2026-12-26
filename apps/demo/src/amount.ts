import { money } from "@yesdoc/core";

/** A standalone amount must distinguish Canadian and US dollars. */
export function amountWithCurrency(cents: number, currency: string): string {
  return money(cents, currency) + (currency === "CAD" || currency === "USD" ? " " + currency : "");
}
