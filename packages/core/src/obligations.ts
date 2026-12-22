// What a signed agreement still asks of each side. A schedule part is a
// promise with dates: once the document is signed, every step has a day it
// falls due, and the link can say where each one stands and what is next.
//
// Nothing here is stored. A payment step is settled by the payments made on
// it: each one names its step, says how the money came (card, e-Transfer,
// cheque, held in trust...) and who vouches for it (the business recorded it,
// or the payment rails confirmed it). A step paid in full keeps the amount it
// was paid at, even when a change order moves the total. Payments recorded on
// invoices before payments named their step still settle the steps in the
// order they are written. Any other step is done when the business says so
// (a line in the log). The rest follows from today's date.

import { currentTerm, termKey, type CurrentTerm, type TermEvent } from "./term-actions.ts";
import { paymentSchedule, receivedOnSteps } from "./payment-schedule.ts";
import { settleTerm, type Answers, type Doc } from "@yesdoc/schema";

import { money } from "./model.ts";

/** How money came. "trust" is money held in trust for the agreement (a
 * brokerage's or a lawyer's trust account): it satisfies the step, but it
 * is held by `heldBy`, not paid to the business. */
export const PAYMENT_METHODS = ["card", "pad", "ach", "e-transfer", "cheque", "cash", "wire", "trust", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** The total is known, but an older refund may have used either source.
 * Keep upper bounds for each source. The ledger and refund form must make
 * the same inference from the history available at each entry. */
export type StepFunds = { business: number; trust: number; remaining: number };
export function updateStepFunds(pool: StepFunds, entry: {
  kind: "payment" | "refund"; amountCents: number; method: unknown; source?: unknown; refundFrom?: unknown;
}): "business" | "trust" | "unknown" {
  const cents = entry.amountCents;
  if (entry.kind === "payment") {
    const source = entry.method === "trust" ? "trust" : "business";
    pool.remaining += cents;
    pool[source] += cents;
    return source;
  }
  const source = entry.refundFrom ?? (
    entry.method === "trust" || !pool.business ? "trust" :
    entry.source === "stripe" || !pool.trust ? "business" : "unknown"
  );
  const known = (source === "business" || source === "trust") && cents <= pool[source];
  if (known) pool[source] -= cents;
  pool.remaining -= cents;
  pool.business = Math.min(pool.business, pool.remaining);
  pool.trust = Math.min(pool.trust, pool.remaining);
  return known ? source : "unknown";
}

/** Which funds can be returned manually (receivedCents or heldCents) and
 * which require confirmation from the original processor. Both kinds of
 * business receipt still count towards the signed price and ledger. */
export function stepRefundLimits(payments: readonly StepPayment[]) {
  const pool = { business: 0, trust: 0, remaining: 0 };
  let processor = 0;
  for (const entry of payments) {
    updateStepFunds(pool, entry);
    if (entry.source === "stripe" && entry.method !== "trust")
      processor += entry.kind === "payment" ? entry.amountCents : -entry.amountCents;
  }
  // Only the amount that cannot belong to the other source is safe to return.
  const business = pool.remaining - pool.trust;
  const processorCents = Math.min(business, Math.max(0, processor));
  const heldCents = pool.remaining - pool.business;
  return { receivedCents: business - processorCents, processorCents, heldCents, unallocatedCents: pool.remaining - business - heldCents };
}

/** Money on one step of the schedule, as the log records it. */
export type StepPayment = {
  /** Counted with receipts across the document. */
  p: number;
  /** When it was written into the record. */
  at: string;
  step: string;
  kind: "payment" | "refund";
  /** Earlier records allowed one refund to span both sources. */
  refundFrom?: "business" | "trust";
  amountCents: number;
  /** Included tax, as a positive amount for either direction. Omitted when unknown. */
  taxCents?: number;
  method: PaymentMethod;
  /** Who vouches for it: the business recorded it, or Stripe confirmed it. */
  source: "recorded" | "stripe";
  /** The day the money moved (YYYY-MM-DD). */
  paidOn: string;
  reference?: string;
  note?: string;
  /** For money held in trust: who holds it. */
  heldBy?: string;
  /** The sealed receipt, when one was made. */
  sealed?: string;
  /** Set on the payment that paid the step in full: the step's amount then. */
  settles?: number;
};

/** How a method reads in a sentence: "e-Transfer", "bank debit". */
export function methodSays(method: PaymentMethod): string {
  return { card: "card", pad: "bank debit", ach: "bank debit", "e-transfer": "e-Transfer", cheque: "cheque", cash: "cash", wire: "wire", trust: "held in trust", other: "" }[method];
}

export type Obligation = {
  /** The step's id, and the schedule part it belongs to. */
  id: string;
  part: string;
  text: string;
  /** What is to pay at this step, when it is a payment. */
  cents?: number;
  /** Still to pay on it. */
  leftCents?: number;
  /** Paid to the business, held in trust, and refunded on it, when any. */
  paidCents?: number;
  heldCents?: number;
  refundedCents?: number;
  /** The money on this step, oldest first. */
  payments?: StepPayment[];
  /** The day it falls due (YYYY-MM-DD), when that is known. */
  date?: string;
  /** When it falls due, in the sender's terms: "14 days before the date you give…". */
  due?: string;
  status: "paid" | "refunded" | "done" | "overdue" | "today" | "upcoming" | "open";
  /** Days from today to the date: negative when it has passed. */
  days?: number;
  /** When the business marked it done, and what it said. */
  doneAt?: string;
  note?: string;
};

export type Obligations = {
  term?: CurrentTerm;
  steps: Obligation[];
  /** The step to look at now: the earliest one not settled. */
  next?: Obligation;
  /** More was paid than the agreement now comes to (a change order took the
   * total below what was paid): this much is owed back to the client. */
  owedBackCents?: number;
};

/** A step that needs nothing more. */
export const settledStatus = (status: Obligation["status"]) => status === "paid" || status === "done" || status === "refunded";

const DAY = 86_400_000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Where every step of the signed schedule stands on `today`.
 * `doc` is the revision that was signed and `answers` what the reader gave. */
export function obligations(
  doc: Doc,
  answers: Answers,
  o: { termEvents?: TermEvent[]; version?: number; canAct?: boolean; totalCents: number; signedOn: string; today: string; timeZone?: string; paidCents: number; payments?: StepPayment[]; stepPaymentCount?: number; done?: Record<string, { at: string; note?: string }>; shown?: (partId: string) => boolean },
): Obligations {
  let received = o.paidCents;
  const on = (id: string) => (o.payments ?? []).filter((one) => one.step === id);
  const history = (o.payments ?? []).slice(0, o.stepPaymentCount);
  const coveredCents = o.paidCents + receivedOnSteps(o.payments ?? []);
  const priced = doc.parts.some(part => part.kind === "lines" && (!o.shown || o.shown(part.id)));
  // Allocate any credit even when the customer paid the last step first.
  let collectible = priced ? Math.max(0, o.totalCents - coveredCents) : Infinity;
  let current: CurrentTerm | undefined;
  const single = doc.parts.filter(p => p.kind === "term" && (!o.shown || o.shown(p.id))).length === 1;
  const steps: Obligation[] = [];
  for (const part of doc.parts) {
    if (o.shown && !o.shown(part.id)) continue;
    if (part.kind === "term") {
      // A term keeps two days: the last day to give notice, and the day it ends or renews.
      const term = settleTerm(part, doc, answers, o.signedOn);
      if (single && term.starts && term.ends && term.months > 0 && doc.signers.length === 1) {
        const key = termKey(part.id, term, doc.signers[0]!.email);
        current = currentTerm(part.id, term, o.today, key, o.termEvents ?? [], o.version ?? 0, !!o.canAct);
        if (o.timeZone) current.timeZone = o.timeZone;
      }
      const dated = (id: string, text: string, date: string | undefined) => {
        if (!date) return;
        if (current && date < o.today) {
          steps.push({ id, part: part.id, text, date, status: "done", doneAt: date });
          return;
        }
        // Older senders could dismiss the original reminder. Preserve that
        // choice without carrying it to another cycle or treating it as notice.
        const done = current && (current.ends !== term.ends || current.history.length) ? undefined : o.done?.[id];
        const days = Math.round((dayOf(date) - dayOf(o.today)) / DAY);
        steps.push(done ? { id, part: part.id, text, date, status: "done", doneAt: done.at, ...(done.note ? { note: done.note } : {}) } : { id, part: part.id, text, date, status: days < 0 ? "overdue" : days === 0 ? "today" : "upcoming", days });
      };
      dated(`${part.id}.notice`, term.renews ? "Last day to give notice so it doesn't renew" : "Last day to give notice to end it", current ? current.noticeBy : term.noticeBy);
      dated(`${part.id}.ends`, current?.status ?? (term.renews ? "Renews" : "Ends"), current?.ends ?? term.ends);
      continue;
    }
    if (part.kind !== "schedule") continue;
    for (const step of paymentSchedule(part, doc, o.totalCents, answers, history, o.signedOn)) {
      const base = { id: step.id, part: part.id, text: step.text, ...(step.date ? { date: step.date } : {}), ...(step.due ? { due: step.due } : {}) };
      const days = step.date ? Math.round((dayOf(step.date) - dayOf(o.today)) / DAY) : undefined;
      const byDate = days === undefined ? ("open" as const) : days < 0 ? ("overdue" as const) : days === 0 ? ("today" as const) : ("upcoming" as const);
      if (step.cents !== undefined) {
        const payments = on(step.id);
        const sum = (keep: (one: StepPayment) => boolean) => payments.filter(keep).reduce((total, one) => total + one.amountCents, 0);
        const paidCents = sum((one) => one.kind === "payment" && one.method !== "trust");
        const heldCents = sum((one) => one.kind === "payment" && one.method === "trust");
        const refundedCents = sum((one) => one.kind === "refund");
        // Returning money changes the credit on this line. Only a signed
        // change can reduce the price. The agreement-wide cap still applies
        // when returning an overpayment after a price cut.
        const covered = Math.min(step.cents, paidCents + heldCents - refundedCents);
        // Money recorded on invoices settles what is left, in the order the steps are written.
        const applied = Math.min(received, step.cents - covered);
        received -= applied;
        const leftCents = Math.min(collectible, step.cents - covered - applied);
        collectible -= leftCents;
        const status = leftCents > 0 ? byDate : payments.at(-1)?.kind === "refund" ? "refunded" : "paid";
        steps.push({
          ...base,
          cents: step.cents,
          leftCents,
          status,
          ...(leftCents && days !== undefined ? { days } : {}),
          ...(payments.length ? { payments, ...(paidCents ? { paidCents } : {}), ...(heldCents ? { heldCents } : {}), ...(refundedCents ? { refundedCents } : {}) } : {}),
        });
      } else {
        const done = o.done?.[step.id];
        steps.push(done ? { ...base, status: "done", doneAt: done.at, ...(done.note ? { note: done.note } : {}) } : { ...base, status: byDate, ...(days !== undefined ? { days } : {}) });
      }
    }
  }
  const open = steps.filter((step) => !settledStatus(step.status));
  const dated = open.filter((step) => step.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const next = dated[0] ?? open[0];
  // Only an agreement with priced lines has a total to fall below.
  const owedBackCents = priced ? Math.max(0, coveredCents - o.totalCents) : 0;
  return { steps, ...(current ? { term: current } : {}), ...(next ? { next } : {}), ...(owedBackCents ? { owedBackCents } : {}) };
}

const inDays = (n: number) => (n === 1 ? "tomorrow" : `in ${n} days`);
const ago = (n: number) => (n === 1 ? "yesterday" : `${n} days ago`);

/** How the money on a step reads, and who vouches for it: "Paid 2027-02-15 by card",
 * "Paid 2027-02-15 by e-Transfer, recorded by Half Light Photo", "Held in
 * trust by Northside Realty". `from` names the business. */
export function paidSays(step: Obligation, from?: string): string {
  const payments = (step.payments ?? []).filter((one) => one.kind === "payment");
  const last = payments.at(-1);
  if (!last) return "Paid";
  const trust = payments.filter((one) => one.method === "trust");
  if (trust.length === payments.length) return `Held in trust by ${last.heldBy ?? "a trust account"} since ${last.paidOn}`;
  const methods = [...new Set(payments.map((one) => methodSays(one.method)).filter(Boolean))];
  const recorded = payments.some((one) => one.source === "recorded");
  return [`Paid ${last.paidOn}`, methods.length ? ` by ${methods.join(" and ")}` : "", recorded && from ? `, recorded by ${from}` : recorded ? ", recorded by the business" : ""].join("");
}

/** Where a step stands, in a few words: "due in 12 days", "was due 3 days ago". */
export function standingSays(step: Obligation, currency: string, from?: string): string {
  const refund = step.refundedCents ? `${money(step.refundedCents, currency)} refunded · ` : "";
  const left = step.cents !== undefined && step.leftCents && (step.leftCents < step.cents || refund) ? `${refund}${money(step.leftCents, currency)} still to pay, ` : "";
  switch (step.status) {
    case "paid":
      return refund + paidSays(step, from);
    case "refunded":
      return `${money(step.refundedCents ?? 0, currency)} refunded`;
    case "done":
      return `Done ${step.doneAt!.slice(0, 10)}${step.note ? `: ${step.note}` : ""}`;
    case "overdue":
      return `${left}${left ? "was due" : "Was due"} ${ago(-step.days!)}`;
    case "today":
      return `${left}${left ? "due today" : "Due today"}`;
    case "upcoming":
      return `${left}${left ? "due" : "Due"} ${inDays(step.days!)}`;
    case "open":
      return `${left}${step.due ?? "No date set"}`;
  }
}

/** The next step as one sentence: "Balance, $3,185.00, due 2027-05-29 (in 178 days)." */
export function nextSays(step: Obligation, currency: string): string {
  const amount = step.leftCents !== undefined ? `, ${money(step.leftCents, currency)}` : "";
  const when =
    step.status === "overdue"
      ? `, was due ${step.date} (${ago(-step.days!)})`
      : step.status === "today"
        ? ", due today"
        : step.status === "upcoming"
          ? `, due ${step.date} (${inDays(step.days!)})`
          : step.due
            ? `, ${step.due.charAt(0).toLowerCase()}${step.due.slice(1)}`
            : "";
  return `${step.text}${amount}${when}.`;
}
