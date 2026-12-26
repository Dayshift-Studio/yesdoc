// Revision pricing belongs here. A receipt is a fact, even when the price
// changes. Only amounts enter the signed schedule, never private receipt data.
import { addMonths, byMonth, settleSchedule, settleTerm, taxOn, type Answers, type Doc, type Monthly, type SchedulePart, type SettledStep, type Step } from "@yesdoc/schema";
import { linesFor, type Draft } from "./model.ts";
import type { StepPayment } from "./obligations.ts";

export function receivedOnSteps(payments: readonly StepPayment[]) {
  return payments.reduce((sum, p) => sum + (p.kind === "payment" ? p.amountCents : -p.amountCents), 0);
}

const repeats = (part: SchedulePart) => part.steps.find((step) => step.every);
const termOf = (doc: Doc) => doc.parts.find((part) => part.kind === "term");

/** What each month of the agreement comes to for these answers, and what is paid once. */
function monthlyOf(step: Step, doc: Doc, answers: Answers): Monthly & { taxCents: number; onceCents: number; months: number } {
  const months = termOf(doc)?.months ?? 1;
  const items = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : []));
  const tax = (net: number) => taxOn(net, doc.tax);
  if (!items.length) return { cents: step.cents ?? 0, termCents: (step.cents ?? 0) * months, taxCents: 0, onceCents: 0, months };
  const { kept } = linesFor({ items } as Draft, { on: answers.on, choice: answers.group, qty: answers.qty });
  const net = (lines: typeof kept) => lines.reduce((sum, line) => sum + line.cents, 0);
  // The checker holds these lines to one of each for every month in the term.
  const month = net(kept.filter(byMonth)) / months;
  const once = net(kept.filter((line) => !byMonth(line)));
  const onceCents = once + tax(once);
  // The document's own total is rounded once. The last month takes the odd cent.
  return { cents: month + tax(month), termCents: net(kept) + tax(net(kept)) - onceCents, taxCents: tax(month), onceCents, months };
}

/** The steps as the agreement states them. A monthly payment is one row that says how many. */
export function paymentSchedule(part: SchedulePart, doc: Doc, total: number, answers: Answers, payments: readonly StepPayment[], signedOn?: string): SettledStep[] {
  const repeat = repeats(part);
  if (repeat) return monthlyRows(part, repeat, doc, total, answers, signedOn);
  const quoted = settleSchedule(part, doc, total, answers, signedOn);
  // A paid instalment can stay fixed only if another step takes the rest.
  // With explicit shares (e.g. 30/70), keep the agreed split. The ledger
  // credits receipts against the revised amounts in obligations().
  if (!payments.length || !part.steps.some(step => step.rest)) return quoted;
  const fixed: Record<string, number> = Object.create(null);
  for (const [i, step] of part.steps.entries()) {
    if (step.rest || quoted[i]!.cents === undefined) continue;
    const receipts = payments.filter((p) => p.step === step.id);
    const settled = receipts.findLast((p) => p.settles !== undefined)?.settles;
    // On a price cut a partial deposit can already exceed the new percentage.
    // Carry the excess into the balance. Refunds affect the outstanding
    // amount in obligations(), never the amount fixed in the signed terms.
    const paid = receivedOnSteps(receipts);
    if (settled !== undefined) fixed[step.id] = settled;
    else if (paid > quoted[i]!.cents!) fixed[step.id] = paid;
  }
  return settleSchedule(part, doc, total, answers, signedOn, fixed).map((step, i) => {
    if (step.cents !== quoted[i]!.cents) delete step.percent;
    return step;
  });
}

/** When the first month falls due: the step's own date, or the day the term starts. */
function firstDue(row: SettledStep, doc: Doc, answers: Answers, signedOn?: string): { date?: string; says: string } {
  if (row.due) return { ...(row.date ? { date: row.date } : {}), says: row.date ?? row.due };
  const term = termOf(doc);
  const start = term && settleTerm(term, doc, answers, signedOn);
  const says = start?.starts ?? start?.startsSays ?? "on signing";
  return { ...(start?.starts ? { date: start.starts } : {}), says: says[0]!.toUpperCase() + says.slice(1) };
}

/** What the lines paid once leave to pay, beside the steps that already take some of it. */
function leftOver(part: SchedulePart, onceCents: number) {
  return part.steps.some((step) => step.rest) ? 0 : onceCents - part.steps.reduce((sum, step) => sum + (step.every ? 0 : step.cents ?? 0), 0);
}

/** What is paid once, beside the monthly payment: it falls due with the first month. */
function onceRow(row: SettledStep, cents: number, first: ReturnType<typeof firstDue>): SettledStep {
  return { id: `${row.id}.once`, text: cents < 0 ? "Taken off the first month" : "Paid once, with the first month", cents, ...(first.date ? { date: first.date } : {}), due: first.says };
}

function monthlyRows(part: SchedulePart, repeat: Step, doc: Doc, total: number, answers: Answers, signedOn?: string): SettledStep[] {
  const monthly = monthlyOf(repeat, doc, answers);
  const once = leftOver(part, monthly.onceCents);
  const renews = termOf(doc)?.renews;
  return settleSchedule(part, doc, total, answers, signedOn, {}, monthly).flatMap((row) => {
    if (!row.every) return [row];
    const first = firstDue(row, doc, answers, signedOn);
    const then = monthly.months > 1 ? `then every month: ${monthly.months} payments${renews ? ", and monthly after that until it ends" : ""}` : renews ? "then every month until it ends" : "";
    const { date: _date, ...undated } = row;
    return [{ ...undated, due: [first.says, then].filter(Boolean).join(", ") }, ...(once ? [onceRow(row, once, first)] : [])];
  });
}

export type DueStep = SettledStep & {
  /** The monthly payment this is one month of. */
  repeats?: string;
  /** What this month came to in the signed total. Absent on months added by renewal. */
  signedCents?: number;
  /** Tax on a new month added by renewal, outside the signed total. */
  renewalTaxCents?: number;
  /** The agreement ended before this month began. */
  stopped?: true;
};

/** The steps as they fall due once signed, each month on its own. Months run
 * to `through`, the last day the agreement is sure to run: a renewal adds
 * them and an end stops the ones that had not begun. */
export function dueSteps(part: SchedulePart, doc: Doc, total: number, answers: Answers, history: readonly StepPayment[], signedOn: string, through: string | undefined, payments: readonly StepPayment[]): DueStep[] {
  const repeat = repeats(part);
  if (!repeat) return paymentSchedule(part, doc, total, answers, history, signedOn);
  const monthly = monthlyOf(repeat, doc, answers);
  const once = leftOver(part, monthly.onceCents);
  const term = termOf(doc);
  const starts = term && settleTerm(term, doc, answers, signedOn).starts;
  let running = starts && through ? 0 : monthly.months;
  while (starts && through && addMonths(starts, running) <= through) running++;
  const month = (row: SettledStep, first: ReturnType<typeof firstDue>) => {
    const paid = payments.filter((one) => one.step.startsWith(`${row.id}.`));
    // A month with money on it stays listed, so the money can be given back.
    const listed = Math.max(running, monthly.months, ...paid.map((one) => Number(one.step.slice(row.id.length + 1)) || 0));
    let off = Math.max(0, -once);
    // Leave any odd cent on the last instalment. On long, low-priced
    // terms we may run out of rounded tax earlier. The difference must
    // never become a negative charge or carry over into a renewal.
    const net = monthly.cents - monthly.taxCents;
    let taxLeft = monthly.termCents - net * monthly.months;
    const months = Array.from({ length: listed }, (_, i): DueStep => {
      const id = `${row.id}.${i + 1}`;
      const date = first.date && addMonths(first.date, i);
      const signed = i < monthly.months;
      let tax = monthly.taxCents;
      if (signed) {
        if (i + 1 === monthly.months) tax = taxLeft;
        else if (tax > 0) tax = Math.min(tax, taxLeft);
        taxLeft -= tax;
      }
      const full = net + tax;
      const less = Math.min(off, full);
      off -= less;
      return {
        id,
        text: `${row.text}, ${date ? monthName(date) : `month ${i + 1}`}`,
        // A month paid in full keeps what it was paid at, whatever a later change does to the price.
        cents: paid.findLast((one) => one.step === id && one.settles !== undefined)?.settles ?? full - less,
        repeats: row.id,
        ...(signed ? { signedCents: full - less } : { renewalTaxCents: tax }),
        ...(date ? { date, due: date } : { due: first.says }),
        ...(i < running ? {} : { stopped: true as const }),
      };
    });
    const kept = once > 0 || paid.some((one) => one.step === `${row.id}.once`);
    return [...(kept ? [onceRow(row, Math.max(0, once), first)] : []), ...months];
  };
  return settleSchedule(part, doc, total, answers, signedOn, {}, monthly).flatMap((row) => (row.every ? month(row, firstDue(row, doc, answers, signedOn)) : [row]));
}

const monthName = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
