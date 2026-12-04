// What a caller meant, when a voice call asks them one thing from an
// agreement. A decision model (Jev) picks among the answers the agreement
// allows; it writes nothing, so nothing it says can become an answer the
// agreement doesn't offer. Dates and numbers are read by code. Without a
// decision model, plain rules do the same job less well.

import type { Answers, Doc, Part } from "@yesdoc/schema";

import { SURE, type Decide } from "./form.ts";
import type { Open } from "./spoken.ts";

/** What the caller's words came to. */
export type Heard =
  /** An answer, merged into the answers by `withHeard`. */
  | { kind: "answer"; at: string; answer: Open["answer"]; value: string | number | boolean; said: string }
  /** They passed over something optional. */
  | { kind: "skip"; at: string; said: string }
  /** They asked about the terms: `part` is the one to read out, word for word. */
  | { kind: "terms"; part?: string; said: string }
  /** Not clear enough to act on: ask again. */
  | { kind: "unclear"; said: string };

const YES = /\b(yes|yeah|yep|yup|sure|please|definitely|absolutely|of course|add it|i do|we do|sounds good|go ahead|ok(ay)?|let'?s do it|why not)\b/i;
const NO = /\b(no|nope|nah|not really|skip|don'?t|do not|leave it|without|no thanks|pass)\b/i;
const SKIP = /\b(skip|pass|not sure|don'?t know|rather not|next|later)\b/i;
const ASKING = /^(what|why|how|when|where|who|can|could|is|are|does|do i|do we|will|would|what'?s|tell me)\b.*|\?\s*$/i;

const WORDS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** A whole number said in digits or words ("three", "a hundred and twenty", "120"). */
export function heardNumber(said: string): number | undefined {
  const digits = /-?\d[\d,]*/.exec(said);
  if (digits) return Number(digits[0].replace(/,/g, ""));
  let total = 0;
  let current = 0;
  let any = false;
  for (const word of said.toLowerCase().replace(/-/g, " ").split(/[^a-z]+/)) {
    if (word in WORDS) {
      current += WORDS[word]!;
      any = true;
    } else if (word === "hundred") {
      current = (current || 1) * 100;
      any = true;
    } else if (word === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
      any = true;
    } else if ((word === "a" || word === "an") && !any) current = 0;
  }
  return any ? total + current : undefined;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30 };

/** A date said out loud ("June 12th", "the twelfth of June 2027", "2027-06-12"),
 * as YYYY-MM-DD. Without a year it is the next such day on or after `today`. */
export function heardDate(said: string, today: string): string | undefined {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(said);
  if (iso) return iso[0];
  const text = said.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[,.]/g, " ");
  const month = MONTHS.findIndex((name) => new RegExp(`\\b${name.slice(0, 3)}(${name.slice(3)})?\\b`).test(text));
  if (month < 0) return undefined;
  let day: number | undefined;
  const around = text.replace(new RegExp(`\\b${MONTHS[month]!.slice(0, 3)}\\w*`), " ");
  const year = /\b(20\d{2})\b/.exec(around)?.[1];
  const rest = year ? around.replace(year, " ") : around;
  const num = /\b(\d{1,2})\b/.exec(rest);
  if (num) day = Number(num[1]);
  else {
    // "twenty first", "the twelfth"
    const words = rest.split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!;
      if (word in ORDINALS) {
        const tens = words[i - 1] === "twenty" ? 20 : words[i - 1] === "thirty" ? 30 : 0;
        day = tens + ORDINALS[word]!;
        break;
      }
    }
  }
  if (!day || day > 31) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const make = (y: number) => `${y}-${pad(month + 1)}-${pad(day!)}`;
  const y = year ? Number(year) : Number(today.slice(0, 4));
  let date = make(y);
  if (!year && date < today) date = make(y + 1);
  // Not a real day, like the 31st of June.
  const real = new Date(`${date}T00:00:00Z`);
  return real.toISOString().slice(0, 10) === date ? date : undefined;
}

const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !["the", "and", "for", "with", "one", "want", "that", "this", "its"].includes(word)));

/** The option whose words the caller used most, if one stands out. */
function closest(options: { id: string; say: string }[], said: string): string | undefined {
  const heard = words(said);
  const scored = options.map((option) => ({ id: option.id, score: [...words(option.say)].filter((word) => heard.has(word)).length }));
  scored.sort((a, b) => b.score - a.score);
  if (!scored[0]?.score || scored[0].score === scored[1]?.score) {
    // "the first one", "the second"
    const nth = /\b(first|second|third|fourth|last)\b/.exec(said.toLowerCase())?.[1];
    if (!nth) return undefined;
    const i = nth === "last" ? options.length - 1 : ["first", "second", "third", "fourth"].indexOf(nth);
    return options[i]?.id;
  }
  return scored[0].id;
}

/** Parts the caller can ask about, to be read out as written. */
function terms(doc: Doc): Extract<Part, { kind: "text" | "notice" | "acknowledge" }>[] {
  return doc.parts.filter((part): part is Extract<Part, { kind: "text" | "notice" | "acknowledge" }> => part.kind === "text" || part.kind === "notice" || part.kind === "acknowledge");
}

/** What the caller meant by `said`, asked `open`. With `decide`, Jev makes
 * the call; without it, or when Jev isn't sure, rules do. */
export async function hear(doc: Doc, open: Open, said: string, o: { today: string; decide?: Decide }): Promise<Heard> {
  const text = said.trim();
  if (!text) return { kind: "unclear", said };
  const asking = ASKING.test(text) && !YES.test(text.split(/\s+/)[0] ?? "");

  if (o.decide) {
    try {
      const options: Record<string, string> = {};
      if (open.answer === "group" || open.answer === "choice") for (const option of open.options ?? []) options[option.id] = `They chose: ${option.say}`;
      else if (open.answer === "on") Object.assign(options, { yes: "They want it", no: "They don't want it" });
      else options.answered = "They gave an answer to the question";
      if (open.optional) options.skip = "They want to skip this or don't know yet";
      options.question = "They asked a question about the agreement or its terms instead of answering";
      options.unclear = "It's unclear what they meant";
      const asked = await o.decide({
        state: `On a phone call about the agreement "${doc.title}", the caller was asked: "${open.ask}"\nThey said: "${text}"`,
        questions: { meant: { type: "choice", instructions: "What did the caller mean?", options } },
      });
      const meant = asked.meant;
      if (meant && meant.probability >= SURE) {
        if (meant.choice === "unclear") return { kind: "unclear", said };
        if (meant.choice === "skip") return { kind: "skip", at: open.at, said };
        if (meant.choice === "question") {
          const list = terms(doc);
          if (!list.length) return { kind: "terms", said };
          const which = await o.decide({
            state: `The caller asked: "${text}"`,
            questions: { part: { type: "choice", instructions: "Which part of the agreement answers what they asked?", options: { ...Object.fromEntries(list.map((part) => [part.id, part.text.slice(0, 300)])), none: "None of these" } } },
          });
          const part = which.part && which.part.probability >= SURE && which.part.choice !== "none" ? which.part.choice : undefined;
          return { kind: "terms", ...(part ? { part } : {}), said };
        }
        if (open.answer === "on") return { kind: "answer", at: open.at, answer: "on", value: meant.choice === "yes", said };
        if (open.answer === "group" || open.answer === "choice") return { kind: "answer", at: open.at, answer: open.answer, value: meant.choice, said };
        // A field or a quantity: what was said is read by code below.
      }
    } catch {
      // Jev unreachable: rules carry on.
    }
  }

  if (asking && open.answer !== "field") {
    const heard = words(text);
    const part = terms(doc)
      .map((one) => ({ id: one.id, score: [...words(one.text)].filter((word) => heard.has(word)).length }))
      .sort((a, b) => b.score - a.score)[0];
    return { kind: "terms", ...(part?.score ? { part: part.id } : {}), said };
  }
  if (open.optional && SKIP.test(text) && open.answer !== "on") return { kind: "skip", at: open.at, said };
  switch (open.answer) {
    case "on":
      if (NO.test(text)) return { kind: "answer", at: open.at, answer: "on", value: false, said };
      if (YES.test(text)) return { kind: "answer", at: open.at, answer: "on", value: true, said };
      return { kind: "unclear", said };
    case "group":
    case "choice": {
      const id = closest(open.options ?? [], text);
      return id ? { kind: "answer", at: open.at, answer: open.answer, value: id, said } : { kind: "unclear", said };
    }
    case "qty": {
      const n = heardNumber(text);
      return n === undefined ? { kind: "unclear", said } : { kind: "answer", at: open.at, answer: "qty", value: n, said };
    }
    case "field": {
      const part = doc.parts.find((one) => one.id === open.at);
      if (part?.kind !== "field") return { kind: "unclear", said };
      if (part.type === "date") {
        const date = heardDate(text, o.today);
        return date ? { kind: "answer", at: open.at, answer: "field", value: date, said } : { kind: "unclear", said };
      }
      if (part.type === "number") {
        const n = heardNumber(text);
        return n === undefined ? { kind: "unclear", said } : { kind: "answer", at: open.at, answer: "field", value: n, said };
      }
      return { kind: "answer", at: open.at, answer: "field", value: text.replace(/^(it'?s|it is|that'?s|at|the answer is)\s+/i, "").replace(/[.]+$/, "").slice(0, part.maxLength ?? 2000), said };
    }
  }
}

/** The answers with what was heard written in. */
export function withHeard(answers: Answers, heard: Heard): Answers {
  if (heard.kind !== "answer") return answers;
  const key = heard.answer;
  return { ...answers, [key]: { ...((answers as Record<string, Record<string, unknown> | undefined>)[key] ?? {}), [heard.at]: heard.value } } as Answers;
}
