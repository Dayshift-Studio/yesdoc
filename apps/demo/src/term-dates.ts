// One email to the sender before a signed term renews or ends, while there is
// still time to act. The day follows from what was signed and any notice or
// renewal since, so it is worked out again each time.

import type { CurrentTerm, FrozenDoc } from "@yesdoc/core";

import { dueAfter } from "./reminders.ts";

/** How long before the day the email goes. */
export const TERM_LEAD_DAYS = 14;

export type TermWatch = {
  /** When a run may next pick it up. */
  dueAt: string;
  /** The day the last email was about. */
  told?: string;
};

export type TermDay = { kind: "notice" | "renews" | "ends"; date: string; days: number };

const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const SHORT = 3;

/** The next day worth a word, if the term has one. Once it runs month to month, it isn't said every month. */
export function termDay(frozen: Pick<FrozenDoc, "parts">, term: CurrentTerm): TermDay | undefined {
  if (term.status === "Ended") return;
  const signed = frozen.parts.flatMap((part) => part.kind === "term" ? [part.term] : [])[0];
  if (!signed) return;
  const period = term.noticeEnds && term.status === "Renews" ? term.noticeEnds : term.ends;
  const months = period === signed.ends ? signed.months : signed.renewMonths ?? signed.months;
  if (months < SHORT) return;
  const kind = term.status === "Ends" ? "ends" : term.noticeBy ? "notice" : "renews";
  const date = kind === "notice" ? term.noticeBy! : term.ends;
  return { kind, date, days: between(term.today, date) };
}

/** The next look at it: when the email is due, or the day after the one already said. */
export function lookAgain(now: Date, day: TermDay | undefined, told?: string): TermWatch | undefined {
  if (!day) return;
  const said = told === day.date;
  return { dueAt: dueAfter(now, Math.max(1, said ? day.days + 1 : day.days - TERM_LEAD_DAYS)), ...(told ? { told } : {}) };
}
