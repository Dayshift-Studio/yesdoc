// What a signed agreement still asks of each side. A schedule part is a
// promise with dates: once the document is signed, every step has a day it
// falls due, and the link can say where each one stands and what is next.
//
// Nothing here is stored. A payment step is settled by the payments the
// business recorded, in the order the steps are written; any other step is
// done when the business says so (a line in the log). The rest follows from
// today's date.

import { settleSchedule, settleTerm, type Answers, type Doc } from "@yesdoc/schema";

import { money } from "./model.ts";

export type Obligation = {
  /** The step's id, and the schedule part it belongs to. */
  id: string;
  part: string;
  text: string;
  /** What is to pay at this step, when it is a payment. */
  cents?: number;
  /** Still to pay on it. */
  leftCents?: number;
  /** The day it falls due (YYYY-MM-DD), when that is known. */
  date?: string;
  /** When it falls due, in the sender's terms: "14 days before the date you give…". */
  due?: string;
  status: "paid" | "done" | "overdue" | "today" | "upcoming" | "open";
  /** Days from today to the date: negative when it has passed. */
  days?: number;
  /** When the business marked it done, and what it said. */
  doneAt?: string;
  note?: string;
};

export type Obligations = {
  steps: Obligation[];
  /** The step to look at now: the earliest one not settled. */
  next?: Obligation;
};

const DAY = 86_400_000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Where every step of the signed schedule stands on `today`.
 * `doc` is the revision that was signed and `answers` what the reader gave. */
export function obligations(
  doc: Doc,
  answers: Answers,
  o: { totalCents: number; signedOn: string; today: string; paidCents: number; done?: Record<string, { at: string; note?: string }>; shown?: (partId: string) => boolean },
): Obligations {
  let received = o.paidCents;
  const steps: Obligation[] = [];
  for (const part of doc.parts) {
    if (o.shown && !o.shown(part.id)) continue;
    if (part.kind === "term") {
      // A term keeps two days: the last day to give notice, and the day it ends or renews.
      const term = settleTerm(part, doc, answers, o.signedOn);
      const dated = (id: string, text: string, date: string | undefined) => {
        if (!date) return;
        const done = o.done?.[id];
        const days = Math.round((dayOf(date) - dayOf(o.today)) / DAY);
        steps.push(done ? { id, part: part.id, text, date, status: "done", doneAt: done.at, ...(done.note ? { note: done.note } : {}) } : { id, part: part.id, text, date, status: days < 0 ? "overdue" : days === 0 ? "today" : "upcoming", days });
      };
      dated(`${part.id}.notice`, term.renews ? "Last day to give notice so it doesn't renew" : "Last day to give notice to end it", term.noticeBy);
      dated(`${part.id}.ends`, term.renews ? "Renews" : "Ends", term.ends);
      continue;
    }
    if (part.kind !== "schedule") continue;
    for (const step of settleSchedule(part, doc, o.totalCents, answers, o.signedOn)) {
      const base = { id: step.id, part: part.id, text: step.text, ...(step.date ? { date: step.date } : {}), ...(step.due ? { due: step.due } : {}) };
      const days = step.date ? Math.round((dayOf(step.date) - dayOf(o.today)) / DAY) : undefined;
      const byDate = days === undefined ? ("open" as const) : days < 0 ? ("overdue" as const) : days === 0 ? ("today" as const) : ("upcoming" as const);
      if (step.cents !== undefined) {
        // Money received settles the payments in the order they are written.
        const applied = Math.min(received, step.cents);
        received -= applied;
        const leftCents = step.cents - applied;
        steps.push({ ...base, cents: step.cents, leftCents, status: leftCents === 0 ? "paid" : byDate, ...(leftCents && days !== undefined ? { days } : {}) });
      } else {
        const done = o.done?.[step.id];
        steps.push(done ? { ...base, status: "done", doneAt: done.at, ...(done.note ? { note: done.note } : {}) } : { ...base, status: byDate, ...(days !== undefined ? { days } : {}) });
      }
    }
  }
  const open = steps.filter((step) => step.status !== "paid" && step.status !== "done");
  const dated = open.filter((step) => step.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const next = dated[0] ?? open[0];
  return { steps, ...(next ? { next } : {}) };
}

const inDays = (n: number) => (n === 1 ? "tomorrow" : `in ${n} days`);
const ago = (n: number) => (n === 1 ? "yesterday" : `${n} days ago`);

/** Where a step stands, in a few words: "due in 12 days", "was due 3 days ago". */
export function standingSays(step: Obligation, currency: string): string {
  const left = step.cents !== undefined && step.leftCents !== undefined && step.leftCents < step.cents && step.leftCents > 0 ? `${money(step.leftCents, currency)} still to pay, ` : "";
  switch (step.status) {
    case "paid":
      return "Paid";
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
