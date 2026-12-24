// What is due next across a sender's agreements, in the order it falls due:
// payments and invoices, promised steps, the last day to give notice, terms
// that renew or end, booked times, and links that expire unsigned. Nothing is
// stored. It follows from what was signed and today's date.

import { isExpired, money, settledStatus, type Doc, type DocState, type SigningService } from "@yesdoc/core";

import { dayOf } from "./completed-email.ts";
import { openIt } from "./desk-cards.ts";
import type { DeskRow } from "./desk-view.ts";
import { slotTime } from "./schedule-view.ts";

type SignedTerms = Awaited<ReturnType<SigningService["signedTerms"]>>;

/** How far ahead to look, and how many agreements are read for it. */
export const COMING_DAYS = { usual: 30, most: 366, read: 200 };

export type Coming = {
  documentId: string;
  title: string;
  with: string;
  kind: "payment" | "step" | "notice" | "renews" | "ends" | "booked" | "expires";
  /** What falls due, in a few words. */
  what: string;
  /** YYYY-MM-DD. */
  date: string;
  /** Days from today: negative once it has passed. */
  days: number;
  leftCents?: number;
  currency?: string;
};

const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const localDay = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** One agreement's dates up to `within` days from now, with anything overdue. */
export function comingUp({ doc, state }: { doc: Doc; state: DocState }, terms: SignedTerms, now: Date, timeZone: string, within: number): Coming[] {
  if (state.withdrawn) return [];
  const found: Coming[] = [];
  const today = terms?.due?.term?.today ?? localDay(now.toISOString(), timeZone);
  const add = (kind: Coming["kind"], what: string, date: string, money: Pick<Coming, "leftCents" | "currency"> = {}) => {
    const days = between(today, date);
    if (days <= within) found.push({ documentId: state.docId, title: doc.title, with: doc.to.name, kind, what, date, days, ...money });
  };
  if (!terms) {
    if (doc.expiresAt && !isExpired(doc, now)) add("expires", "Expires unsigned", localDay(doc.expiresAt, timeZone));
    return found;
  }
  const { frozen, due } = terms, { currency } = frozen;
  const term = new Set(frozen.parts.flatMap(part => part.kind === "term" ? [part.id] : []));
  for (const step of due?.steps ?? []) {
    if (!step.date || settledStatus(step.status)) continue;
    if (step.cents !== undefined) add("payment", step.text, step.date, step.leftCents ? { leftCents: step.leftCents, currency } : {});
    else if (!term.has(step.part)) add("step", step.text, step.date);
    // A notice day or an end that has passed is history, not something overdue.
    else if (step.date >= today) add(step.id.endsWith(".notice") ? "notice" : step.text === "Renews" ? "renews" : "ends", step.text, step.date);
  }
  for (const invoice of state.invoices)
    if (!invoice.voided && invoice.due && invoice.amountCents > invoice.paidCents)
      add("payment", "Invoice", invoice.due, { leftCents: invoice.amountCents - invoice.paidCents, currency });
  const slot = state.scheduling?.at(-1);
  if (slot?.status === "confirmed" && slot.start && Date.parse(slot.end ?? slot.start) > now.getTime())
    add("booked", `Booked: ${slotTime(slot)}`, localDay(slot.start, slot.timeZone ?? timeZone));
  return found;
}

export const inDateOrder = (all: Coming[]) => all.slice().sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

/** "in 5 days", "tomorrow", "3 days late". */
export function daysSay({ days, kind }: Pick<Coming, "days" | "kind">): string {
  const n = Math.abs(days), count = `${n} ${n === 1 ? "day" : "days"}`;
  if (days < 0) return kind === "payment" ? `${count} overdue` : `${count} ago`;
  return days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${count}`;
}

export function comingRow(one: Coming, page: string): DeskRow {
  return {
    title: one.what,
    state: [daysSay(one).replace(/^[a-z]/, (first) => first.toUpperCase()), one.with, one.title].join(" · "),
    tone: one.days < 0 ? "needs" : "wait",
    day: one.date,
    ...(one.leftCents ? { amount: money(one.leftCents, one.currency!) } : {}),
    ...openIt(one.documentId, one.title, one.with),
    url: page,
  };
}

/** The same row in one line, for the assistant. */
export const comingSays = (one: Coming) =>
  `${dayOf(`${one.date}T00:00:00Z`)} (${daysSay(one)}): ${one.what}${one.leftCents ? `, ${money(one.leftCents, one.currency!)}` : ""}, ${one.with}, "${one.title}"`;
