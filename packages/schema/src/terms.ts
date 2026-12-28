// Refund ladders and terms, worked out from the document and the reader's
// answers. A ladder turns "the earlier you cancel, the more comes back" into
// the last day each refund holds, once the reader gives the date it counts
// from. A term turns "12 months, renewing, 30 days' notice" into the day it
// starts, the day it ends or renews, and the last day to give notice. Once
// signed, those days are what the agreement keeps track of.

import type { Answers, Doc, Due, LadderPart, Rung, TermPart } from "./types.ts";

const DAY = 86_400_000;
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const months = (n: number) => (n % 12 === 0 ? `${n / 12} ${n === 12 ? "year" : "years"}` : `${n} ${n === 1 ? "month" : "months"}`);
const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "January 5, 2027", from 2027-01-05. */
export function longDate(date: string): string {
  if (!isDate(date)) return date;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${d}, ${y}` : date;
}

/** A date `n` months after `date`, kept to the last day of a shorter month. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** What a date field asks, without its trailing punctuation: "Date of the shoot". */
function askOf(doc: Doc, id: string) {
  const field = doc.parts.find((part) => part.id === id);
  return field?.kind === "field" ? field.ask.replace(/[?:.\s]+$/, "") : id;
}

/** A date field's question as a day in a sentence: "Date of the shoot" is "the shoot", "Move-in date" is "the move-in date".
 * A question ("When would you like the site live?") can't be bent into a noun: it is "the date you give for" it, as a schedule says. */
function theDay(ask: string) {
  if (/^(when|what|which|by when|on what|how soon)\b/i.test(ask)) return `the date you give for "${ask}"`;
  const a = ask.toLowerCase();
  return a.startsWith("date of the ") ? `the ${a.slice(12)}` : a.startsWith("date of ") ? a.slice(8) : a.startsWith("the ") ? a : `the ${a}`;
}

export type SettledRung = Rung & {
  /** The last day to cancel and still get this refund, once the date it counts from is known. */
  until?: string;
  /** The step in words: "60 days or more before the date of the shoot: a full refund". */
  says: string;
  /** When the step holds, without what comes back: "60 days or more before the shoot". */
  span: string;
};

const back = (percent: number) => (percent === 100 ? "a full refund" : percent === 0 ? "no refund" : `${percent}% refunded`);

/** What comes back at a step, as the page, the chat card and the PDF all show it. */
export const refundSays = (percent: number) => (percent === 100 ? "Full refund" : percent === 0 ? "No refund" : `${percent}% back`);

/** The steps of a ladder, most notice first, each with the last day it holds when the reader's date is known. */
export function settleLadder(part: LadderPart, doc: Doc, answers: Answers = {}): SettledRung[] {
  const date = part.from ? answers.field?.[part.from] : undefined;
  const what = part.from ? theDay(askOf(doc, part.from)) : "the date";
  const sorted = [...part.rungs].sort((a, b) => b.before - a.before);
  return sorted.map((rung, i) => {
    const higher = sorted[i - 1];
    const span = rung.before === 0 ? (higher ? `Less than ${days(higher.before)} before ${what}` : `Any time before ${what}`) : `${days(rung.before)} or more before ${what}`;
    return {
      ...rung,
      ...(isDate(date) && rung.before > 0 ? { until: addDays(date, -rung.before) } : {}),
      says: `${span}: ${back(rung.percent)}`,
      span,
    };
  });
}

/** A ladder in one sentence, for "what changed" and for an assistant. */
export function ladderSays(part: LadderPart): string {
  return [...part.rungs]
    .sort((a, b) => b.before - a.before)
    .map((rung) => `${rung.before === 0 ? "closer than that" : `${days(rung.before)}+ before`}: ${back(rung.percent)}`)
    .join("; ");
}

export type SettledTerm = {
  months: number;
  renews: boolean;
  /** How long each renewal runs, when that isn't the first length again. */
  renewMonths?: number;
  noticeDays?: number;
  /** Known once the start can be worked out: on signing it is the signing day. */
  starts?: string;
  ends?: string;
  /** The last day to give notice so it doesn't renew (or to end it on time). */
  noticeBy?: string;
  /** When it starts, in words, when that isn't a date yet. */
  startsSays: string;
  /** The term in one sentence. */
  says: string;
};

function startOf(due: Due | undefined, doc: Doc, answers: Answers, signedOn?: string): { date?: string; says: string } {
  if (!due) return signedOn ? { date: signedOn, says: "on signing" } : { says: "on signing" };
  if ("date" in due) return { date: due.date, says: `on ${due.date}` };
  if ("afterSigning" in due) return signedOn ? { date: addDays(signedOn, due.afterSigning), says: due.afterSigning ? `${days(due.afterSigning)} after signing` : "on signing" } : { says: due.afterSigning ? `${days(due.afterSigning)} after signing` : "on signing" };
  const given = answers.field?.[due.field];
  const ask = `"${askOf(doc, due.field)}"`;
  const says = due.days === 0 ? `on the date you give for ${ask}` : `${days(Math.abs(due.days))} ${due.days < 0 ? "before" : "after"} the date you give for ${ask}`;
  return isDate(given) ? { date: addDays(given, due.days), says } : { says };
}

/** The term's days, as far as they can be known: `signedOn` once signed. */
export function settleTerm(part: TermPart, doc: Doc, answers: Answers = {}, signedOn?: string): SettledTerm {
  const start = startOf(part.starts, doc, answers, signedOn);
  const ends = start.date ? addDays(addMonths(start.date, part.months), -1) : undefined;
  const renews = part.renews === true;
  const noticeBy = ends && part.noticeDays !== undefined ? addDays(ends, -part.noticeDays) : undefined;
  return {
    months: part.months,
    renews,
    ...(renews && part.renewMonths !== undefined && part.renewMonths !== part.months ? { renewMonths: part.renewMonths } : {}),
    ...(part.noticeDays !== undefined ? { noticeDays: part.noticeDays } : {}),
    ...(start.date ? { starts: start.date } : {}),
    ...(ends ? { ends } : {}),
    ...(noticeBy ? { noticeBy } : {}),
    startsSays: start.says,
    says: termSays(part),
  };
}

/** A term in one sentence. */
export function termSays(part: TermPart): string {
  const start = !part.starts ? "from signing" : "date" in part.starts ? `from ${part.starts.date}` : "afterSigning" in part.starts ? (part.starts.afterSigning ? `from ${days(part.starts.afterSigning)} after signing` : "from signing") : "from the date you give";
  const notice = part.noticeDays !== undefined ? `${days(part.noticeDays)}' notice` : "notice";
  const again = part.renewMonths ?? part.months;
  if (part.renews && again === 1)
    return `${part.months === 1 ? `Month to month ${start}` : `${months(part.months)} ${start}, then month to month`}, until either side gives ${notice} before a month ends.`;
  return part.renews
    ? `${months(part.months)} ${start}, then it renews for ${months(again)} at a time until either side gives ${notice} before it ends.`
    : `${months(part.months)} ${start}, then it ends${part.noticeDays !== undefined ? `. Either side can end it early with ${notice}` : ""}.`;
}
