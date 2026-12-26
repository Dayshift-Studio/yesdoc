import { money, type FrozenDoc, type Obligation, type Obligations } from "@yesdoc/core";
import { amountWithCurrency } from "./amount.ts";
import { html, type Html } from "./html.ts";

const month = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const fullMonth = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

function monthly(steps: Obligation[], equalAmounts = true) {
  const first = steps[0];
  if (steps.length < 3 || !first?.date || !first.cents || first.cents < 0) return false;
  const start = new Date(first.date);
  if (!Number.isFinite(start.getTime())) return false;
  // February can be the first month of a month-end schedule.
  const day = Math.max(...steps.map(step => Number(step.date?.slice(8))));
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  return steps.every((step, i) => {
    // The core's due label equals the date only for explicit, fixed dates.
    if (step.part !== first.part || (equalAmounts && step.cents !== first.cents) || !step.date || step.date !== step.due) return false;
    const expected = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i + 1, 0));
    expected.setUTCDate(Math.min(day, expected.getUTCDate()));
    if (expected.toISOString().slice(0, 10) !== step.date) return false;
    const name = fullMonth.format(expected);
    return new RegExp(`\\b(month|monthly|retainer|${name}|${name.slice(0, 3)})\\b`, "i").test(step.text);
  });
}

/** Compact view for a dated monthly schedule with a single current term.
 * Only show a paid amount when the schedule reconciles to the signed price.
 * A variable final instalment can include selected extras. A renewal that added
 * months, or an end that stopped some, changes what is owed: those keep the
 * full schedule, since a stopped payment has nothing left on it but was never paid. */
export function retainerSnapshot(due: Obligations | undefined, total: number) {
  if (!due?.term || due.owedBackCents || total <= 0) return;
  if (due.agreedCents !== undefined && due.agreedCents !== total) return;
  const steps = due.steps.filter(step => step.part !== due.term!.id);
  if (!monthly(steps, false) || steps.some(step => !step.cents || step.cents < 0 || step.leftCents === undefined ||
      step.leftCents < 0 || step.leftCents > step.cents || step.heldCents || step.refundedCents || step.status === "refunded" || step.status === "stopped")) return;
  if (steps.reduce((sum, step) => sum + step.cents!, 0) !== total) return;
  const paid = total - steps.reduce((sum, step) => sum + step.leftCents!, 0);
  return { paid, total, next: steps.find(step => step.leftCents), term: due.term };
}

/** The signed price still belongs on the PDF and signing email. On the
 * live agreement an extended monthly term can add real instalments. Keep
 * the full reconciliation checks, including stopped and refunded months. */
export function currentRetainer(due: Obligations | undefined, signedTotal: number) {
  const total = due?.agreedCents !== undefined && due.agreedCents > signedTotal && due.steps.some(step => step.repeats)
    ? due.agreedCents : signedTotal;
  return retainerSnapshot(due, total);
}

/** The schedule adds the month to each repeating row. On a card with a
 * separate due date keep just the label the sender gave that payment. */
export function paymentLabel(step: Obligation, frozen: FrozenDoc) {
  if (!step.repeats) return step.text;
  const part = frozen.parts.find(p => p.id === step.part);
  return part?.kind === "schedule" ? part.steps.find(s => s.id === step.repeats)?.text ?? step.text : step.text;
}

/** A renewal date or notice deadline can come before the next instalment.
 * Keep both visible, taking amounts from the live schedule. */
export function paymentAfterDeadline(due: Obligations) {
  if (!due.term || due.next?.part !== due.term.id) return;
  return due.steps.filter(step => step.repeats && step.date && step.leftCents)
    .sort((a, b) => a.date!.localeCompare(b.date!))[0];
}

function status(step: Obligation) {
  if (step.status === "paid" && step.heldCents)
    return step.heldCents === step.cents && !step.refundedCents ? "Held in trust" : "Settled";
  return { overdue: "Overdue", today: "Due today", upcoming: "Upcoming", paid: "Paid", refunded: "Refund applied", open: "Open", done: "Done", stopped: "Stopped" }[step.status];
}

/** A read-only index above the ordinary schedule. Only payment steps make a
 * month: a monthly payment, or dated steps that fall one month apart. */
export function retainerOverview(due: Obligations | undefined, currency: string): Html | undefined {
  const payments = due?.steps.filter(s => s.cents !== undefined) ?? [];
  const repeating = payments.filter(s => s.repeats && s.date);
  const steps = repeating.length ? repeating : payments;
  const cents = steps[0]?.cents;
  if (!cents || !(repeating.length || monthly(steps))) return;
  const amount = amountWithCurrency(cents, currency);
  return html`<section class="retainer" aria-label="Monthly payments">
    <h3>Monthly payments${steps.every(s => s.cents === cents) ? html` <small>${amount} each</small>` : ""}</h3>
    <ol role="list">${steps.map(step => {
      const left = step.leftCents && step.leftCents < step.cents! ? html`<span>${money(step.leftCents, currency)} left</span>` : "";
      return html`<li class="${step.status}"><time datetime="${step.date}">${month.format(new Date(step.date!))}</time><span>${status(step)}</span>${left}</li>`;
    })}</ol>
  </section>`;
}
