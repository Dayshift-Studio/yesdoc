// Payment reminders YesDoc sends by itself, once the sender asks for them on a
// signed agreement. What is owed is read fresh each day from what was signed
// and what was recorded, so a payment recorded in time is never chased.

import { billingLimits, type DocState, type FrozenDoc, type Obligations } from "@yesdoc/core";

import { dueAfter } from "./reminders.ts";

/** Days after the due date each email goes: a few days before, the day after, and a week late. */
export const PAY_STAGES = [-3, 1, 7] as const;
export const PAY_WHEN = "3 days before each payment is due, and again 1 and 7 days after if it’s still unpaid";

export type PayReminders = {
  /** When a run may next pick it up. */
  dueAt: string;
  /** For each payment still owed, how many of the stages above are behind it. */
  sent: Record<string, number>;
  /** Old, unbound rows cannot send. A fresh opt-in gets a new generation. */
  audience?: string;
  generation?: string;
  /** The mail service didn't confirm the last one. */
  failed?: boolean;
};

export type Owed = { key: string; text: string; cents: number; date?: string; days?: number };

/** Every payment still owed, and what is left on the whole agreement when it has a price. */
export function owedNow(state: Pick<DocState, "invoices" | "invoicedCents" | "paidCents" | "stepPayments">, { frozen, due }: { frozen: FrozenDoc; due?: Obligations }, today: string): { owed: Owed[]; leftCents?: number } {
  const total = due?.agreedCents ?? (frozen.parts.some((part) => part.kind === "lines") ? frozen.totalCents : undefined);
  const leftCents = total === undefined ? undefined : billingLimits(state, total).collectibleCents;
  const owed: Owed[] = [];
  let room = leftCents ?? Infinity;
  for (const one of state.invoices) {
    // Once a change order lowers the price, an older invoice may ask for more than is left.
    const cents = Math.min(room, one.voided ? 0 : one.amountCents - one.paidCents);
    if (cents <= 0) continue;
    room -= cents;
    owed.push({ key: `invoice ${one.i}`, text: `Invoice ${one.number ?? one.i}`, cents, ...(one.due ? { date: one.due, days: Math.round((Date.parse(one.due) - Date.parse(today)) / 86_400_000) } : {}) });
  }
  const steps = (due?.steps ?? []).filter((step) => step.leftCents);
  // What the steps ask for beyond the room left is already on an invoice. It counts once, against the earliest steps.
  let invoiced = Math.max(0, steps.reduce((sum, step) => sum + step.leftCents!, 0) - room);
  for (const step of steps) {
    const covered = Math.min(invoiced, step.leftCents!);
    invoiced -= covered;
    if (step.leftCents! > covered) owed.push({ key: step.id, text: step.text, cents: step.leftCents! - covered, ...(step.date ? { date: step.date, days: step.days } : {}) });
  }
  return { owed, leftCents };
}

/** Whether payment reminders have nothing more to do. An agreement with a price may still be invoiced. */
export const allPaid = ({ owed, leftCents }: { owed: Owed[]; leftCents?: number }) => leftCents === undefined ? !owed.length : leftCents === 0;

const passed = (one: Owed) => one.days === undefined ? 0 : PAY_STAGES.filter((stage) => -one.days! >= stage).length;
/** A new date is a new payment to remind about. */
const mark = (one: Owed) => `${one.key} ${one.date}`;

/** What today's email covers, and the stages behind each payment once it has gone. A missed day is caught up in one email. */
export function payRound(owed: Owed[], sent: PayReminders["sent"]): { mail: Owed[]; sent: PayReminders["sent"] } {
  const reached = owed.filter((one) => passed(one) > 0);
  return {
    mail: reached.filter((one) => passed(one) > (sent[mark(one)] ?? 0)),
    sent: Object.fromEntries(reached.map((one) => [mark(one), Math.max(passed(one), sent[mark(one)] ?? 0)])),
  };
}

/** The day the next email goes if nothing is paid or changed, YYYY-MM-DD. */
export function nextPayMail(owed: Owed[], row: PayReminders, today: string): string | undefined {
  if (payRound(owed, row.sent).mail.length) return row.dueAt.slice(0, 10);
  const days = owed.flatMap((one) => one.date ? PAY_STAGES.map((stage) => new Date(Date.parse(one.date!) + stage * 86_400_000).toISOString().slice(0, 10)) : []);
  return days.filter((day) => day > today).sort()[0];
}

/** A plan can still be on when every dated payment has used its last reminder. */
export function payTiming(owed: Owed[], row: PayReminders, today: string) {
  const next = nextPayMail(owed, row, today);
  return {
    ...(next ? { next } : owed.some(step => step.date) ? { exhausted: true as const } : {}),
    ...(row.failed ? { failed: true as const } : {}),
  };
}

export const noPayDate = (exhausted?: boolean) => exhausted
  ? "No more reminders are scheduled for these dates."
  : "Reminders start when a payment has a due date.";

/** The next daily run. */
export const nextPayRun = (now: Date) => {
  const today = dueAfter(now, 0);
  return today > now.toISOString() ? today : dueAfter(now, 1);
};
