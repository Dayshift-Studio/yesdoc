// One email a week to a sender who asked for it: what needs them, what falls
// due before the next one and who still has to sign. A quiet week sends nothing.

import { declinedAsk, isExpired, termNews, toChase, type Doc, type DocState, type SigningService } from "@yesdoc/core";

import { comingSays, comingUp, inDateOrder, type Coming } from "./coming-up.ts";
import type { Letter } from "./email.ts";
import { dueAfter } from "./reminders.ts";

type SignedTerms = Awaited<ReturnType<SigningService["signedTerms"]>>;

export type Weekly = { dueAt: string };

const DAYS = 7, SHOWN = 8;
/** An agreement nobody touched for this long is no longer news. */
const STALE = 30;

/** The run on the next Monday, never today's: turning it on doesn't send one. */
export function nextMonday(now: Date): string {
  return dueAfter(now, (8 - now.getUTCDay()) % 7 || 7);
}

export type Week = { needs: string[]; late: Coming[]; due: Coming[]; waiting: string[] };
export const emptyWeek = (): Week => ({ needs: [], late: [], due: [], waiting: [] });

const line = (text: string) => text.replace(/\s+/g, " ").trim();
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const and = (list: string[]) => (list.length < 3 ? list.join(" and ") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** Adds one agreement to the week. `mine` is the sender's address: an agreement only they sign isn't waiting on anyone. */
export function addToWeek(week: Week, { doc, state }: { doc: Doc; state: DocState }, terms: SignedTerms, o: { now: Date; timeZone: string; mine: string; undelivered: string[]; dates: (words: string) => string }) {
  if (state.withdrawn) return;
  const about = `“${line(doc.title)}”`;
  const nameOf = (id?: string) => line(doc.signers.find((one) => one.id === id)?.name ?? doc.to.name);
  const others = (list: Doc["signers"]) => list.filter((one) => one.email.trim().toLowerCase() !== o.mine);
  for (const ask of state.asks) {
    if (ask.answered) continue;
    week.needs.push(`${nameOf(ask.signerId)} ${ask.declines ? "declined" : ask.signerId || ask.draft ? "asked for a change to" : "asked about"} ${about}`);
  }
  const term = terms?.due?.term;
  const [asked] = term && terms && term.status !== "Ended" ? termNews(term, "signer", line(terms.frozen.signers[0]!.name)) : [];
  if (asked?.waiting) week.needs.push(`${o.dates(asked.what).replace(/\.$/, "")}: ${about}`);
  const open = state.status !== "signed" && !isExpired(doc, o.now);
  if (open && o.undelivered.length) week.needs.push(`The email to ${and(o.undelivered.map(line))} didn’t go: ${about}`);
  // A step nobody ever marked done isn't raised again every week for good.
  for (const one of comingUp({ doc, state }, terms, o.now, o.timeZone, DAYS - 1))
    if (one.days >= 0) week.due.push(one);
    else if (one.kind === "payment" || one.days >= -DAYS) week.late.push(one);
  if (!open || declinedAsk(state) || o.now.getTime() - Date.parse(state.head.at) > STALE * 86_400_000) return;
  // Someone waiting for the sender's answer isn't holding things up.
  const asking = new Set(state.asks.filter((ask) => !ask.answered).map((ask) => ask.signerId ?? (doc.signers.length === 1 ? doc.signers[0]!.id : "")));
  const next = others(toChase(doc.signers, state)).filter((one) => !o.undelivered.includes(one.name) && !asking.has(one.id));
  if (next.length) week.waiting.push(`${and(next.map((one) => line(one.name)))}: ${about}`);
}

/** The email, or nothing when the week is quiet. */
export function weeklyLetter(week: Week, links: { all: string; stop: string }, partly?: string): { subject: string; letter: Letter } | undefined {
  const { needs, waiting } = week, late = inDateOrder(week.late), due = inDateOrder(week.due);
  if (!needs.length && !late.length && !due.length && !waiting.length) return;
  const says = [
    ...(needs.length ? [`${count(needs.length, "thing needs", "things need")} you`] : []),
    ...(late.length ? [`${late.length} overdue`] : []),
    ...(due.length ? [`${due.length} due this week`] : []),
    ...(waiting.length ? [`${waiting.length} waiting for a signature`] : []),
  ];
  const section = (title: string, items: string[]) => ({ title, items: items.slice(0, SHOWN), ...(items.length > SHOWN ? { more: `And ${items.length - SHOWN} more.` } : {}) });
  return {
    subject: `Your week: ${and(says.slice(0, 2))}`,
    letter: {
      lead: [`Your agreements this week: ${and(says)}.`],
      sections: [
        section("Needs you", needs),
        section("Overdue", late.map(comingSays)),
        section("Due this week", due.map(comingSays)),
        section("Waiting for a signature", waiting),
      ].filter((one) => one.items.length),
      button: { label: "Open your agreements", href: links.all },
      ...(partly ? { note: partly } : {}),
      after: [{ link: { label: "Stop this weekly email", href: links.stop } }],
      foot: "Sent with YesDoc.",
    },
  };
}
