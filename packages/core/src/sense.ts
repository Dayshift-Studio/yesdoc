// Things a document says twice, two different ways. Every one of these passes
// `check`: the shape is right and the words are the sender's own. They are
// for the sender to read before sending, so each is a warning, never a
// refusal, and each is only raised when the words leave little doubt.

import { addDays, longDate, type Doc, type Problem, type Step } from "@yesdoc/schema";

import { checkPayments } from "./payment-total.ts";
import type { StepPayment } from "./obligations.ts";

type Said = { at: string; text: string };

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, eighteen: 18, "twenty-four": 24 };
const COUNT = `(\\d{1,3}|${Object.keys(WORDS).join("|")})`;
const NAMED = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const DATE = `(\\d{4}-\\d{2}-\\d{2}|${NAMED} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4})`;

const quote = (text: string) => `"${text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text}"`;
const months = (n: number) => (n % 12 === 0 ? `${n / 12} ${n === 12 ? "year" : "years"}` : `${n} ${n === 1 ? "month" : "months"}`);

/** Every sentence the client reads as wording, with the part it is in. */
function sentences(doc: Doc): Said[] {
  return doc.parts.flatMap((part, i) =>
    part.kind === "text" || part.kind === "notice" || part.kind === "acknowledge"
      ? part.text.split(/(?<=[.!?;])\s+|\n+/).map((text) => ({ at: `parts[${i}]`, text: text.trim() })).filter((one) => one.text)
      : []);
}

function dayOf(text: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const at = Date.parse(`${text.replace(/(\d)(?:st|nd|rd|th)/, "$1")} UTC`);
  return Number.isNaN(at) ? undefined : new Date(at).toISOString().slice(0, 10);
}

/** How long a sentence says the whole agreement runs, in months. */
function lengthsIn(text: string): number[] {
  const kind = "(?:term|agreement|contract|retainer|commitment|lease|engagement)";
  const patterns = [
    new RegExp(`\\b${COUNT}[- ](month|year)s?[- ](?:long )?${kind}\\b`, "gi"),
    new RegExp(`\\b(?:this |the |our )?(?:initial )?${kind} (?:is|runs|lasts|continues|will run|will last|will continue)(?: for)?(?: a (?:term|period) of)? ${COUNT} (month|year)s?\\b`, "gi"),
    new RegExp(`\\bterm of ${COUNT} (month|year)s?\\b`, "gi"),
  ];
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => (WORDS[m[1]!.toLowerCase()] ?? Number(m[1])) * (m[2]!.toLowerCase() === "year" ? 12 : 1)));
}

/** A step's day, on a line it shares with the others it can be compared with. */
function whenOf(step: Step, today: string): { line: string; day: string } | undefined {
  if (!step.due) return undefined;
  if ("date" in step.due) return { line: "calendar", day: step.due.date };
  if ("afterSigning" in step.due) return { line: "calendar", day: addDays(today, step.due.afterSigning) };
  return { line: step.due.field, day: addDays("2000-01-01", step.due.days) };
}

/** What in this document disagrees with itself, for its sender to read. `today` is YYYY-MM-DD where the sender is. */
export function checkSense(doc: Doc, today: string): Problem[] {
  const out: Problem[] = [];
  const say = (at: string, problem: string) => out.push({ at, problem });
  const said = sentences(doc);

  // How long it runs.
  const term = doc.parts.flatMap((part, i) => (part.kind === "term" ? [{ at: `parts[${i}]`, part }] : []))[0];
  const lengths = said.flatMap((one) => lengthsIn(one.text).map((n) => ({ ...one, n })));
  if (term) {
    const other = lengths.find(({ n }) => n !== term.part.months && n !== term.part.renewMonths);
    if (other) say(other.at, `The term is ${months(term.part.months)}, but the wording says ${months(other.n)}: ${quote(other.text)}`);
  } else {
    const other = lengths.find(({ n }) => n !== lengths[0]!.n);
    if (other) say(other.at, `It says two different lengths, ${months(lengths[0]!.n)} and ${months(other.n)}: ${quote(lengths[0]!.text)} and ${quote(other.text)}`);
  }

  // Refunds that grow as the date gets closer.
  doc.parts.forEach((part, i) => {
    if (part.kind !== "ladder") return;
    const rungs = [...part.rungs].sort((a, b) => b.before - a.before);
    const odd = rungs.findIndex((rung, k) => k > 0 && rung.percent > rungs[k - 1]!.percent);
    if (odd > 0)
      say(`parts[${i}].rungs`, `The refunds look backwards: cancelling ${rungs[odd - 1]!.before} days ahead gives back ${rungs[odd - 1]!.percent}%, but cancelling later gives back ${rungs[odd]!.percent}%.`);
  });

  // A flat "no" in one place and a "yes" in another.
  const depends = /\b(?:if|unless|until|before|after|within|except|once|deposit|retainer|portion|used)\b/i;
  const ours = /\bif (?:we|i|the business|the contractor|the photographer|the seller|the provider)\b/i;
  const no = said.find(({ text }) => /\b(?:no refunds?|non-?refundable|not refundable|all sales (?:are )?final)\b/i.test(text) && !depends.test(text));
  const yes = said.find(({ text }) => /\b(?:full refund|fully refundable|money[- ]back|refund(?:ed)? in full)\b/i.test(text) && !/\b(?:no|not|never|without)\b/i.test(text) && !ours.test(text));
  const ladder = doc.parts.findIndex((part) => part.kind === "ladder" && part.rungs.some((rung) => rung.percent > 0));
  if (no && yes) say(yes.at, `It says there are no refunds and also promises one: ${quote(no.text)} and ${quote(yes.text)}`);
  else if (no && ladder >= 0) say(no.at, `It says ${quote(no.text)}, but the refund steps give money back.`);
  // The same about a deposit alone, which often sits in the payment steps or in one sentence with its opposite.
  const deposits = [
    // "It is non-refundable but is returned if…": the second half is still about the deposit.
    ...said.flatMap((one) => one.text.split(/,? (?=but\b|however\b|and (?:is|will be|gets?)\b)/i).map((text, i) => ({ at: one.at, whole: one.text, text: i && /\b(?:deposit|retainer)\b/i.test(one.text) ? `the deposit ${text}` : text }))),
    ...doc.parts.flatMap((part, i) => (part.kind === "schedule" ? part.steps : part.kind === "lines" ? part.items : []).map((one) => ({ at: `parts[${i}]`, whole: one.text, text: one.text }))),
  ];
  const NEVER_BACK = /\b(?:non-?\s?refundable|not (?:be )?(?:refundable|refunded)|no refunds?)\b/gi;
  const timed = /\b(?:days?|weeks?|months?|before|after|within|until|unless|except|less|minus|other than|remaining|balance)\b/i;
  const givesBack = ({ text }: Said) => {
    const rest = text.replace(NEVER_BACK, " ");
    return /\b(?:full(?:y)? refund(?:ed|able)?|refund(?:s|ed)? (?:it |them |(?:the|their|your|this) (?:deposit|retainer) )?in full|money[- ]back|(?:deposit|retainer)\b[^.]{0,40}\b(?:refunded|returned|given back)|(?:refund|return|give back)s? (?:the|their|your|this) (?:deposit|retainer))\b/i.test(rest)
      && !/\b(?:no|not|never|without)\b/i.test(rest) && !timed.test(rest) && !ours.test(rest);
  };
  const back = deposits.find(givesBack);
  // One that is kept only "if" something happens agrees with one that is otherwise returned, unless one sentence says both.
  const keeps = back && deposits.find((one) => /\b(?:deposit|retainer)\b/i.test(one.text) && one.text.search(NEVER_BACK) >= 0 && !timed.test(one.text) && (one === back || !/\bif\b/i.test(one.text)));
  if (keeps && back && !(no && yes)) say(back.at, `It says the deposit isn't refundable and also gives it back: ${keeps.whole === back.whole ? quote(keeps.whole) : `${quote(keeps.whole)} and ${quote(back.whole)}`}`);
  const stuck = said.find(({ text }) => /\b(?:can(?:not|'t|’t) be cancell?ed|non-?cancell?able|no cancell?ations?)\b/i.test(text) && !depends.test(text));
  const free = said.find(({ text }) => /\bcancell?(?:ed)?\b[^.]{0,20}\b(?:at )?any ?time\b/i.test(text) && !/\b(?:cannot|can't|can’t|not)\b/i.test(text));
  if (stuck && free) say(free.at, `It says it can't be cancelled and also that it can be at any time: ${quote(stuck.text)} and ${quote(free.text)}`);

  // Payments and dates in the wrong order.
  const steps = doc.parts.flatMap((part, i) => (part.kind === "schedule" ? part.steps.map((step, j) => ({ step, at: `parts[${i}].steps[${j}].due`, when: whenOf(step, today) })) : []));
  const pays = (step: Step) => step.cents !== undefined || step.percent !== undefined || step.rest === true;
  const deposit = steps.find(({ step }) => pays(step) && /\bdeposit\b/i.test(step.text) && !/\b(?:final|balance)\b/i.test(step.text));
  const final = steps.find(({ step }) => pays(step) && /\b(?:final|balance|remainder|remaining)\b/i.test(step.text) && !/\bdeposit\b/i.test(step.text));
  if (deposit?.when && final?.when && deposit.when.line === final.when.line && final.when.day < deposit.when.day)
    say(final.at, `${quote(final.step.text)} is due before ${quote(deposit.step.text)}. Check the two dates.`);
  const starts = /\b(?:start|starts|starting|begin|begins|beginning|kick-?off|commence|commences)\b/i;
  const ends = /\b(?:finish|finishes|finished|complete|completed|completion|done|hand-?over)\b/i;
  const dated = [
    ...steps.flatMap(({ step, at }) => (step.due && "date" in step.due ? [{ at, day: step.due.date, start: starts.test(step.text), end: !pays(step) && ends.test(step.text), text: step.text }] : [])),
    ...said.flatMap(({ at, text }) => {
      const near = (word: RegExp) => [...text.matchAll(new RegExp(`${word.source}[^.;]{0,40}?${DATE}`, "gi"))].flatMap((m) => dayOf(m.at(-1)!) ?? []);
      return [...near(starts).map((day) => ({ at, day, start: true, end: false, text })), ...near(ends).map((day) => ({ at, day, start: false, end: true, text }))];
    }),
  ];
  const start = dated.find((one) => one.start);
  const end = dated.find((one) => one.end && start && one.day < start.day);
  if (start && end) say(end.at, `The work would finish on ${longDate(end.day)}, before it starts on ${longDate(start.day)}.`);
  const early = dated.find((one) => one.start && one.day < doc.date) ?? steps.flatMap(({ step, at }) => (step.due && "date" in step.due && step.due.date < doc.date ? [{ at, day: step.due.date, text: step.text }] : []))[0];
  if (early) say(early.at, `${quote(early.text)} is on ${longDate(early.day)}, before the agreement's own date, ${longDate(doc.date)}.`);
  if (doc.expiresAt && Date.parse(doc.expiresAt) < Date.parse(`${today}T00:00:00Z`)) say("expiresAt", `The signing deadline, ${longDate(doc.expiresAt.slice(0, 10))}, has already passed. No one could sign it.`);

  // A line that is always there and counts for nothing.
  doc.parts.forEach((part, i) => {
    if (part.kind !== "lines") return;
    part.items.forEach((item, j) => {
      if (item.qty === 0 && !item.qtyRange && (item.kind ?? "fixed") === "fixed") say(`parts[${i}].items[${j}].qty`, `${quote(item.text)} has a quantity of 0, so it adds nothing to the total.`);
    });
  });
  return out;
}

/** What a person's own request asks for twice, two different ways: the draft
 * may quietly keep one side of it, or neither, so it is read before that. */
export function conflictsIn(words: string): string[] {
  const text = words.replace(/,?\s+(?=(?:but|however|yet)\b)/gi, "\n");
  const doc = { yesdoc: 1, id: "said", title: "", date: "0001-01-01", from: { name: "" }, to: { name: "" }, signers: [], currency: "CAD", parts: [{ kind: "text", id: "said", text }] } as unknown as Doc;
  return checkSense(doc, "0001-01-01").map((one) => one.problem);
}

/** Everything a sender should read before sending a document that passed `check`: payments that don't add up, then words that disagree. */
export function warningsFor(doc: Doc, today: string, payments: readonly StepPayment[] = []): Problem[] {
  return [...checkPayments(doc, payments).warnings, ...checkSense(doc, today)];
}
