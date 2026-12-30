// A schedule: dates and payments worked out from the document itself. A step
// is a share of the total, a set amount or what is left, due on a date, some
// days after signing, or some days before or after a date the reader gives.
// The page shows the amounts and dates move as the reader picks.

import { money } from "./changes.ts";
import { longDate } from "./terms.ts";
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
  /** One payment for each month: `cents` is one of them, and `due` says how many. */
  every?: "month";
};

/** What a monthly payment comes to for a set of answers. */
export type Monthly = {
  /** One month, with tax. */
  cents: number;
  /** Every month of the first term together. */
  termCents: number;
};

/** Whether a line is priced by the month. */
export const byMonth = (item: { unit?: unknown }) => typeof item.unit === "string" && /^months?$/i.test(item.unit.trim());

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

/** Payments written as shares of the total, read as what was meant. A share
 * holds two decimals, so thirds are written 33.33%, 33.33% and the rest (or
 * 33.34%). Taken at their word those come to $517.33, $517.33 and $517.50.
 * `even` names the steps that split their part of the total equally, and
 * `last` the one that takes the cents left over. `last` is there without
 * `even` when the shares come to 100%: together they are the whole total. */
export function sharesOf(part: SchedulePart): { even: ReadonlySet<string>; last: string } | undefined {
  const pays = part.steps.filter((step) => step.cents !== undefined || step.percent !== undefined || step.rest || step.every);
  if (pays.length < 2 || pays.some((step) => step.every || step.cents !== undefined)) return undefined;
  const last = pays.find((step) => step.rest) ?? pays.at(-1)!;
  const others = pays.filter((step) => step !== last);
  if (others.some((step) => step.percent === undefined)) return undefined;
  const left = 10000 - others.reduce((sum, step) => sum + step.percent!, 0);
  const share = last.rest ? left : last.percent!;
  const like = others.filter((step) => Math.abs(step.percent! - share) <= pays.length);
  const each = (left + like.reduce((sum, step) => sum + step.percent!, 0)) / (like.length + 1);
  const near = (percent: number) => Math.abs(percent - each) < 1;
  if (like.length && each > 0 && !Number.isInteger(each) && like.every((step) => near(step.percent!)) && (last.rest || near(share)))
    return { even: new Set([...like, last].map((step) => step.id)), last: last.id };
  return last.rest || left === share ? { even: new Set(), last: last.id } : undefined;
}

/** Works out each step's amount and date. `totalCents` is the document's
 * total for these answers. `signedOn` (YYYY-MM-DD) is known once signed. */
/** `fixed` holds amounts that no longer move, by step id: a step that was
 * paid in full keeps what was paid, even when a change order moves the
 * total. What the total gains or loses then falls to the "rest" step. */
export function settleSchedule(part: SchedulePart, doc: Doc, totalCents: number, answers: Answers = {}, signedOn?: string, fixed: Record<string, number> = {}, monthly?: Monthly): SettledStep[] {
  const shares = sharesOf(part);
  const even = shares?.even ?? new Set<string>();
  const share = (percent: number) => Math.floor((totalCents * percent + 5000) / 10000);
  // What the equal payments split between them, and each one's part of it.
  const pool = totalCents - part.steps.reduce((sum, step) => sum + (even.has(step.id) ? 0 : fixed[step.id] ?? (step.percent !== undefined ? share(step.percent) : 0)), 0);
  const each = Math.floor(pool / (even.size || 1) + 0.5);
  const amount = (step: Step) => (step.every ? monthly?.cents : fixed[step.id] !== undefined && !step.rest ? fixed[step.id] : even.has(step.id) ? each : step.percent !== undefined ? share(step.percent) : step.cents);
  const takesRest = (step: Step) => step.rest || (step.id === shares?.last && fixed[step.id] === undefined);
  const set = part.steps.reduce((sum, step) => sum + (takesRest(step) ? 0 : (step.every ? monthly?.termCents : amount(step)) ?? 0), 0);
  return part.steps.map((step) => {
    const cents = step.rest ? Math.max(0, totalCents - set) : takesRest(step) ? totalCents - set : amount(step);
    return {
      id: step.id,
      text: step.text,
      ...(cents !== undefined ? { cents } : {}),
      // "33.33%" beside a third of the total would be a second, slightly different amount.
      ...(step.percent !== undefined && !even.has(step.id) ? { percent: step.percent } : {}),
      ...(step.every ? { every: step.every } : {}),
      ...(step.due ? dueOf(step.due, doc, answers, signedOn) : {}),
    };
  });
}

/** What a step asks for and when, each in a few words. */
export function stepParts(step: Step, currency: string): { pay: string; due: string } {
  const pay = step.every ? `${step.cents !== undefined ? money(step.cents, currency) : "the lines priced by the month"}, every month` : step.rest ? "the rest of the total" : step.percent !== undefined ? `${(step.percent / 100).toFixed(2).replace(/\.?0+$/, "")}% of the total` : step.cents !== undefined ? money(step.cents, currency) : "";
  const due = !step.due ? "" : "date" in step.due ? `on ${longDate(step.due.date)}` : "afterSigning" in step.due ? (step.due.afterSigning === 0 ? "on signing" : `${days(step.due.afterSigning)} after signing`) : `${step.due.days === 0 ? "on" : `${days(step.due.days)} ${step.due.days < 0 ? "before" : "after"}`} a date you give`;
  return { pay, due: due && step.every ? `first ${due}` : due };
}

/** A step in a sentence, for "what changed" and for an assistant. */
export function stepSays(step: Step, currency: string): string {
  const { pay, due } = stepParts(step, currency);
  return [`"${step.text}"`, pay, due].filter(Boolean).join(", ");
}
