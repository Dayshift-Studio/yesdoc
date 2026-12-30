// A schedule: dates and payments worked out from the document itself. A step
// is a share of the total, a set amount or what is left, due on a date, some
// days after signing, or some days before or after a date the reader gives.
// The page shows the amounts and dates move as the reader picks.

import { money } from "./changes.ts";
import type { Answers, Doc, Due, SchedulePart, Step } from "./types.ts";

/** A step as it stands for a total and a set of answers. */
export type SettledStep = {
  id: string;
  text: string;
  /** What is to pay at this step, when it is a payment. */
  cents?: number;
  /** The share of the total, when the sender set one, in basis points. */
  percent?: number;
  /** The day it falls due, when that can be worked out yet (YYYY-MM-DD). */
  date?: string;
  /** When it falls due, in words: always there when the step has a "due". */
  due?: string;
};

const DAY = 86_400_000;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const days = (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? "day" : "days"}`;

function dueOf(due: Due, doc: Doc, answers: Answers, signedOn?: string): { date?: string; due: string } {
  if ("date" in due) return { date: due.date, due: due.date };
  if ("afterSigning" in due) {
    const words = due.afterSigning === 0 ? "On signing" : `${days(due.afterSigning)} after signing`;
    return signedOn ? { date: addDays(signedOn, due.afterSigning), due: words } : { due: words };
  }
  const field = doc.parts.find((part) => part.id === due.field);
  const ask = field?.kind === "field" ? field.ask.replace(/[?:.\s]+$/, "") : due.field;
  const given = answers.field?.[due.field];
  const words = due.days === 0 ? `On the date you give for "${ask}"` : `${days(due.days)} ${due.days < 0 ? "before" : "after"} the date you give for "${ask}"`;
  return typeof given === "string" && /^\d{4}-\d{2}-\d{2}$/.test(given) ? { date: addDays(given, due.days), due: words } : { due: words };
}

/** Round half up to a cent without multiplying a large amount past
 * the safe integer limit. Rates and amounts are whole numbers. */
export function basisPoints(cents: number, rate: number): number {
  const whole = Math.trunc(cents / 10000);
  return whole * rate + Math.floor(((cents % 10000) * rate + 5000) / 10000);
}

/** Works out each step's amount and date. `totalCents` is the document's
 * total for these answers. `signedOn` (YYYY-MM-DD) is known once signed. */
/** `fixed` holds amounts that no longer move, by step id: a step that was
 * paid in full keeps what was paid, even when a change order moves the
 * total. What the total gains or loses then falls to the "rest" step. */
export function settleSchedule(part: SchedulePart, doc: Doc, totalCents: number, answers: Answers = {}, signedOn?: string, fixed: Record<string, number> = {}): SettledStep[] {
  // Round running shares for a complete percentage split. Rounding each
  // independently can add or lose cents (e.g. 50/50 of $10.01). Keep
  // partial schedules independent. An extra "rest" step is zero on a
  // complete split, unless a previously paid share is now fixed.
  const split = part.steps.every(s => !s.cents)
    && part.steps.reduce((sum, s) => sum + (s.percent ?? 0), 0) === 10000;
  let percent = 0;
  let allocated = 0;
  const amounts = part.steps.map(step => {
    if (step.rest) return undefined;
    let cents = step.cents;
    if (step.percent !== undefined) {
      percent += step.percent;
      const through = basisPoints(totalCents, split ? percent : step.percent);
      cents = split ? through - allocated : through;
      allocated = through;
    }
    return Object.hasOwn(fixed, step.id) ? fixed[step.id] : cents;
  });
  const set = amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  return part.steps.map((step, i) => {
    const cents = step.rest ? Math.max(0, totalCents - set) : amounts[i];
    return {
      id: step.id,
      text: step.text,
      ...(cents !== undefined ? { cents } : {}),
      ...(step.percent !== undefined ? { percent: step.percent } : {}),
      ...(step.due ? dueOf(step.due, doc, answers, signedOn) : {}),
    };
  });
}

/** A step in a sentence, for "what changed" and for an assistant. */
export function stepSays(step: Step, currency: string): string {
  const pay = step.rest ? "the rest of the total" : step.percent !== undefined ? `${(step.percent / 100).toFixed(2).replace(/\.?0+$/, "")}% of the total` : step.cents !== undefined ? money(step.cents, currency) : "";
  const due = !step.due ? "" : "date" in step.due ? `on ${step.due.date}` : "afterSigning" in step.due ? (step.due.afterSigning === 0 ? "on signing" : `${days(step.due.afterSigning)} after signing`) : `${step.due.days === 0 ? "on" : `${days(step.due.days)} ${step.due.days < 0 ? "before" : "after"}`} a date you give`;
  return [`"${step.text}"`, pay, due].filter(Boolean).join(", ");
}
