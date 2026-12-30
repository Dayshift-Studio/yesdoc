// A sketch of the agreement while the person is still typing what it is
// for, before they press Enter. A decision model (Jev) answers typed
// questions about the words so far; code turns the answers into blocks from
// the block library and draws them. Jev writes no words, so nothing it says
// can end up in the agreement: it only picks among blocks we name.
//
// It reads in two rounds. The first asks one question per family of blocks
// ("how is it paid?": deposit, milestones, up front...) plus the kind of
// work, all in one call. The second asks only about the blocks just picked
// ("is the rate per hour or per guest?"), and only what the words didn't
// already settle.
//
// A number is put in a block only when the words tie it there ("30%
// deposit", "cancel ... 14 days"). Anything else stays an open slot for the
// wording model to fill after Enter, or for the person to say.

import { FAMILIES, blockById, decideFromEnv, familyQuestions, type Answer, type Decide, type Look, type Piece, type Question, type Values } from "@yesdoc/core";
import { applyMoves, type DraftInput, type Move } from "@yesdoc/schema";

/** The families a sketch can have, in the order they sit on the page. */
export const SECTIONS = FAMILIES.map((family) => family.key);
export type SectionKey = string;

/** A section is shown from here, and kept until it drops below `RETIRE`. */
export const SHOW = 0.8;
export const SETTLE = 0.9;
export const RETIRE = 0.45;

export type Section = {
  /** The family, which is also the id of the part it becomes. */
  key: SectionKey;
  /** The block picked for it. */
  block: string;
  /** How sure the reading is that the words ask for it, 0 to 1. */
  p: number;
  title: string;
  /** The words it was read from, when code can point at them. */
  from?: string;
} & Look;

export type Sketch = {
  kind: string;
  /** How the agreement reads in the bar: "Photography", "Renovation". */
  label: string;
  title: string;
  to?: string;
  /** The family keys, in page order. */
  order: string[];
  sections: Section[];
  /** The numbers and words read from the brief, by slot. */
  values: Values;
  /** True when the decision model answered; false when the rules here did. */
  read: boolean;
  /** Times said that the parts can't hold exactly ("36 hours" in a ladder of whole days): left open, never rounded. */
  exact?: string[];
  /** Terms the words contradict, or numbers that disagree with no correction: left open, and said so. */
  conflicts?: string[];
  /** Numbers they took back, each with the one used instead ("$4,000, not $3,000"), so a misheard correction can be put right. */
  corrected?: string[];
};

const KIND: Question = {
  type: "choice",
  instructions: "What kind of work or deal is the person starting to describe? It only decides a label.",
  options: {
    photography: "photo or video: weddings, events, shoots, editing",
    renovation: "building, trades, repairs, landscaping, work on a home",
    services: "design, software, writing, consulting, bookkeeping, a statement of work",
    rental: "renting or leasing a place, room, venue or equipment",
    lessons: "coaching, tutoring, lessons, training, classes",
    care: "pet care, cleaning, childcare, regular visits",
    realestate: "buying or selling property, a listing, buyer agency",
    events: "catering, DJ, venue, planning an event",
    other: "something else, or not clear yet",
  },
};

/** What Jev is asked in the first round: the kind of work, and one question per family. */
export const QUESTIONS: Record<string, Question> = { kind: KIND, ...familyQuestions() };

const LABELS: Record<string, string> = { photography: "Photography", renovation: "Renovation", services: "Services", rental: "Rental", lessons: "Lessons", care: "Care", realestate: "Real estate", events: "Events", other: "Agreement" };
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, a: 1 };
const n = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
const NEVER = /$^/;

/** The rules used when the decision model isn't there or is slow: plain words, read plainly. One answer per family, by block id. */
export function readByRule(text: string): Record<string, Answer> {
  const t = text.toLowerCase();
  const sure = (choice: string): Answer => ({ choice, probability: 0.95 });
  const first = (family: string, cues: [string, RegExp][]) => sure(cues.find(([, cue]) => cue.test(t))?.[0] ?? FAMILIES.find((one) => one.key === family)!.none.id);
  const negated = (word: string) => new RegExp(`\\bno ${word}|without (a |an )?${word}|not? (a |an )?${word}`).test(t);
  const kind =
    /social media retainer/.test(t) ? "services"
    : /photo|video|wedding|shoot|portrait/.test(t) ? "photography"
    : /renovat|kitchen|bathroom|roof|deck|landscap|plumb|electric|contractor|repair/.test(t) ? "renovation"
    : /design|website|software|app\b|consult|copywrit|bookkeep|statement of work|sow\b/.test(t) ? "services"
    : /rent|lease|tenant|venue hire|equipment/.test(t) ? "rental"
    : /coach|lesson|tutor|training|class/.test(t) ? "lessons"
    : /dog|walk|pet|clean|childcare|babysit/.test(t) ? "care"
    : /listing|commission|buyer|seller|realtor|house sale/.test(t) ? "realestate"
    : /cater|dj\b|event|party/.test(t) ? "events"
    : "other";
  return {
    kind: sure(kind),
    price: first("price", [
      ["commission", /commission/],
      ["tiers", /(packages?|tiers?|options|levels)\b/.test(t) && !negated("packages?") ? /./ : NEVER],
      ["quote", /fixed (price|quote|fee)|\bquote\b|flat fee/],
      ["recurring", /per (week|month|visit|session|walk)|monthly|weekly|a (month|week|walk|visit|session)\b|retainer/],
      ["per-unit", /per (hour|guest|person|head|room|item|day)|an hour|\/ ?h(ou)?r/],
      ["quote", /\$?\d{3,}|quote|flat fee/],
    ]),
    extras: first("extras", [["add-ons", /extra|add-?on|optional|upgrade|\banother \$?\d|\d\s+if (?:they|you) want/]]),
    pay: first("pay", [
      ["deposit", negated("deposit") ? NEVER : /deposit|down payment|half (up ?front|down)/],
      ["milestones", /milestone|stages|instal?lments/],
      ["net-terms", /net ?\d+|invoice/],
      ["upfront", /up ?front|in full|paid in advance/],
      ["on-completion", /on completion|on delivery/],
    ]),
    late: first("late", [["late-fee", /late (fee|payment|charge)|interest/]]),
    when: first("when", [
      ["term", /\b(term|lease|renew|\d+[- ]months?\b(?! notice))/],
      ["event-date", /wedding|event|shoot|party|move-?in|on the day/],
      ["delivery", /deliver|deadline|in \d+ weeks/],
    ]),
    cancel: first("cancel", [
      ["refund-ladder", /refunds?[^.;]{0,30}\d+ days|full refund|\d+% (refund|back)|\d+ days[^.;]{0,50}\b(back|refunded)\b/],
      ["nonrefundable", /non[- ]?refundable|no refunds?/],
      ["reschedule", /resched|move the date/],
      ["notice", /notice|cancel/],
    ]),
    rights: first("rights", [
      ["commercial-upgrade", /commercial|licen[cs]e/],
      ["exclusive", /exclusive|buyout/],
      ["ownership-on-payment", /own (the )?(files|work|designs?|code)|ownership/],
      ["personal-use", /personal use|usage|copyright/],
    ]),
    client: first("client", [["client-provides", /(they|client)\s+(need to|must|will|to) (provide|give|clear|supply|send)|provide access|give access/]]),
    changes: first("changes", [["change-orders", /\bchanges?\b|change orders?|extra work|variations?/]]),
    risk: first("risk", [
      ["warranty", /warrant|guarantee/],
      ["liability-cap", /liabilit/],
      ["insurance", /insur/],
    ]),
    conditions: first("conditions", [["conditions", /condition(al)?|subject to|financing|inspection/]]),
  };
}

type Facts = { values: Values; from: Record<string, string>; who?: string; exact?: string[]; conflicts?: string[]; corrected?: string[] };

/** Numbers the words tie to a place. Code only reads what is unambiguous; the rest is left open. */
/** A bare 4-digit number from 1900 to 2100 is a year, not a price; "$2,000" or "2,000" is a price. */
const isYear = (raw: string) => /^(19|20)\d\d$|^2100$/.test(raw.trim());

type Mention = { at: number; end: number; value: number; said: string };

/** What someone says when they take back the number just before: "no wait", "actually", "make that". */
const TOOK_BACK = String.raw`(?:no[, ]+wait|wait[, ]+no|wait|scratch that|i mean|i meant|or rather|rather|correction|hold on|hang on|sorry|actually|make (?:that|it))`;
/** Said on its own, this one always takes something back; "actually", "sorry" and "wait" are also just talk. */
const SURELY = /no[, ]+wait|wait[, ]+no|scratch that|i mean|rather|correction|make (?:that|it)/i;
const BEFORE_NEW = new RegExp(String.raw`(?:^|[\s,.;:–—-])((?:${TOOK_BACK}(?![\w'’])[\s,.:;–—-]*)+(?:(?:let['’]?s (?:say|do|make it)|make (?:that|it)|it['’]?s|it is|that['’]?s|(?:it |that )?should be|the|to|more like|say)\b[\s,]*)*)$`, "i");
const PAY_LABEL = /^\s*(?:non[- ]?refundable\s+)?(?:deposit|retainer|down|up ?front|as a deposit|on signing)\b/i;
const NOTICE_LABEL = /^['’]?s?['’]?\s*(?:written\s+)?notice\b/i;

type Said = { kind: "money" | "share" | "span"; at: number; end: number; said: string };

function numbersSaid(text: string): Said[] {
  const out: Said[] = [];
  const add = (kind: Said["kind"], pattern: RegExp) => {
    for (const m of text.matchAll(pattern)) {
      if (kind === "money" && isYear(m[0])) continue;
      out.push({ kind, at: m.index!, end: m.index! + m[0].length, said: m[0] });
    }
  };
  add("money", /\$\s?\d[\d,]*(?:\.\d{1,2})?k?\b|(?<![\d.,$])(?:\d{1,3}(?:,\d{3})+|\d{3,}k?|\d{2,3}k)\b(?!\s*(?:%|percent|days?|weeks?|months?|years?|hours?|hrs?|sq|ft|m2|walks?|visits?|sessions?))/gi);
  add("share", /(?<![\d.])\d{1,3}(?:\.\d+)?\s*(?:%|percent\b)|\bhalf\b(?=\s*(?:$|[,.;]|up ?front|down|as a deposit|on signing|deposit))/gi);
  add("span", /(?<![\d.])\d{1,3}\s*(?:days?|weeks?|months?)\b|\b(?:two|three|four|five|six)\s+(?:days?|weeks?|months?)\b|\b(?:a|one)\s+(?:week|month)(?=['’]?s?\s*notice)/gi);
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The words as the person meant them, with each number they took back replaced by the one they gave instead:
 * "30% down, no wait, half down" is "half down". Only a number of the same kind said straight after the correction
 * replaces one, and only the one it follows, so "$4,000. They actually want two albums at $250 each" keeps both prices.
 */
export function settleWords(words: string): { text: string; corrected: string[] } {
  let text = words.replace(/\s+/g, " ");
  const corrected: string[] = [];
  const next = () => {
    const all = numbersSaid(text);
    for (const now of all) {
      const back = BEFORE_NEW.exec(text.slice(0, now.at));
      if (!back) continue;
      const from = now.at - back[1]!.length;
      const after = text.slice(now.end);
      const label = now.kind === "share" ? PAY_LABEL : now.kind === "span" ? NOTICE_LABEL : undefined;
      const labelled = label?.exec(after)?.[0];
      const earlier = all.filter((one) => one.kind === now.kind && one.end <= from);
      const twin = labelled ? earlier.findLast((one) => label!.test(text.slice(one.end))) : undefined;
      const was = twin ?? earlier.at(-1);
      if (!was) continue;
      const gap = text.slice(was.end, from);
      const about = gap.replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, "");
      const bare = /^\s*(?:$|[,.;:!?)–—-]|and\b|plus\b|then\b|total\b)/i.test(after);
      const repeated = Boolean(about) && after.trim().toLowerCase().startsWith(about.toLowerCase());
      // "$250 per extra album" after "$4,000" is another price, not the same one put right.
      const another = !repeated && /^\s*(?:\/|per\b|each\b|an?\s|(?:an?\s+)?extra\b|more\b|off\b|discount\b|on top\b)/i.test(after);
      const near = about.length <= 40 && !/[,.;$\d]|\b(?:and|plus|is|are|with|but|then|or|costs?)\b/i.test(about);
      const sure = SURELY.test(back[1]!);
      const paused = /[,.;:–—-]\s*$/.test(gap);
      if (near && !another && (!about || sure || (paused && (bare || repeated || twin)))) {
        text = bare && about ? text.slice(0, was.at) + now.said + text.slice(was.end, from).replace(/[\s,.;:–—-]+$/, "") + after : text.slice(0, was.at) + text.slice(now.at);
      } else if (twin && labelled) {
        // "half down, 30 days notice. Actually make that 40% down": the same thing named again, further on.
        text = text.slice(0, was.at) + now.said + text.slice(was.end, from).replace(/[\s,;:–—-]+$/, "") + after.slice(labelled.length);
      } else continue;
      corrected.push(`${now.said.trim()}, not ${was.said.trim()}`);
      return true;
    }
    return false;
  };
  for (let i = 0; i < 12 && next(); i += 1);
  return { text, corrected };
}

function depositMentions(text: string): Mention[] {
  const out: Mention[] = [];
  const add = (m: RegExpMatchArray, value: number) => {
    if (!Number.isFinite(value) || value <= 0 || value > 100) return;
    const at = m.index!;
    if (out.some((one) => at < one.end && at + m[0].length > one.at)) return;
    out.push({ at, end: at + m[0].length, value, said: m[0].trim() });
  };
  for (const m of text.matchAll(/(\d{1,2})\s*(?:%|percent)\s*(?:non[- ]?refundable\s+)?(?:deposit|retainer|down|up ?front)/gi)) add(m, Number(m[1]));
  for (const m of text.matchAll(/(?:deposit|retainer|down payment)\s*(?:of\s*)?(\d{1,2})\s*(?:%|percent)/gi)) add(m, Number(m[1]));
  for (const m of text.matchAll(/\bhalf\s+(?:up ?front|down|as a deposit|on signing)/gi)) add(m, 50);
  return out.sort((a, b) => a.at - b.at);
}

/** The notice periods named as notice, in days. A notice to reschedule is a different thing. */
function noticeSaid(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?<![\d.])(\d{1,3}|two|three|four|a|one)\s*(days?|weeks?|months?)['’]?s?['’]?\s*(?:written\s+)?notice\b/gi)) {
    if (/\bresched\w*[^.;]{0,20}$/i.test(text.slice(0, m.index)) || /^\s*(?:to|for)\s+(?:a\s+)?resched/i.test(text.slice(m.index! + m[0].length))) continue;
    out.push(n(m[1]!) * (/^w/i.test(m[2]!) ? 7 : /^m/i.test(m[2]!) ? 30 : 1));
  }
  return [...new Set(out)];
}

/** "No refunds, actually full refund 30 days out": the refund words after the correction are the ones that hold. */
function refundWords(text: string): string {
  let from = 0;
  for (const m of text.matchAll(new RegExp(String.raw`\b${TOOK_BACK}[\s,.:;–—-]+(?=(?:no refunds?|non[- ]?refundable|(?:a\s+)?full refund|\d{1,3}\s*%\s*(?:refund|back))\b)`, "gi"))) from = m.index! + m[0].length;
  return text.slice(from);
}

/** "no refunds" / "non-refundable" with no cutoff around it: a blanket rule, not one step of a ladder. */
function blanketNoRefund(text: string): string | undefined {
  for (const m of text.matchAll(/\b(?:no refunds?|non[- ]?refundable|(?:the\s+)?deposit(?:'s|\s+is)\s+(?:not refunded|kept|forfeited|lost)|nothing back)\b/gi)) {
    const before = text.slice(Math.max(0, m.index! - 48), m.index);
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 36);
    if (/\b(?:inside|within|less than|under|in the last)\s*$/i.test(before)) continue;
    if (/^\s*(?:inside|within|less than|under)\b/i.test(after)) continue;
    if (/\b(?:after that|otherwise|closer than that|inside that|any later|later than that)\b/i.test(before)) continue;
    if (/\b(?:inside|within|less than|under)\s+\d/i.test(before)) continue;
    return m[0];
  }
  return undefined;
}

function offersRefund(text: string): boolean {
  return /\b(?:full refund|\d{1,3}\s*%\s*(?:refund\w*|back)|(?:gets?|receives?|are owed)\s+(?:the|their|a|all|everything|it)?\s*(?:deposit|money|payment|refund|everything)?[^.;]{0,12}?\b(?:back|refunded)|deposit back)\b/i.test(text);
}

/** A whole job, made of the pieces that follow it. "Deck" or "wedding photography" could be work of its own, still to price. */
const WHOLE_JOB = /\b(?:repaint|reno(?:vation)?s?|remodel(?:ling|ing)?|refresh|makeover|rebuild|build|overhaul|restoration|conversion|fit-?out|redesign|project|job)$/i;
const SENTENCE = /\b(?:i|we|you|they|he|she|it|needs?|wants?|is|are|was|has|have|for|with|without|plus|then|no|not|don['’]t|skip|remove|except|including)\b/i;

/** The job's name said before its pieces: "kitchen repaint, walls $3,200, trim $900", "quote for a bath: tile $900, demo $400". */
function headingIn(said: string, colon: boolean): string | undefined {
  const words = said.trim().replace(/^(?:an?\s+|the\s+)?(?:quote|proposal|estimate|contract|agreement|price)\s+(?:for|on)\s+/i, "").replace(/^(?:an?|the)\s+/i, "");
  if (!/^[a-z]/i.test(words) || words.length > 60 || words.split(/\s+/).length > 5 || SENTENCE.test(words) || !(colon || WHOLE_JOB.test(words))) return undefined;
  return /^(?:prices?|pricing|quote|proposal|estimate|items?|work|scope|terms|costs?|project|job)$/i.test(words) ? undefined : words;
}

/** Work said piece by piece, each with its own price: "logo $1,500 plus three templates at $120 each",
 * "$1,850 labour, $420 paint". Every price of the work must read plainly as one piece. If any doesn't, or the
 * words could be a choice or a payment, nothing is taken and the prices are said back as still to add. */
function piecesIn(t: string, at: number[], money: (raw: string) => number | undefined): { pieces: Piece[]; heading?: string } | undefined {
  if (at.length < 2 || /\b(?:or|either|vs|versus|packages?|tiers?|options?|levels?|plans?|basic|standard|premium|deluxe|bronze|silver|gold)\b/i.test(t)) return undefined;
  const NOT_WORK = /\b(?:deposit|down|up ?front|balance|rest|remainder|retainer|fee|refund\w*|late|total|budget|discount|off|credit|tax|instal?lments?|payments?|now|later|then|hours?|days?|weeks?|months?)\b/i;
  const pieces: Piece[] = [];
  let heading: string | undefined;
  let from = 0;
  // Commas inside a number ("$1,500") don't end a piece, and "and" ends one only beside a price ("kitchen and bath tile $900" is one).
  const split = t.split(/(,(?!\d)|[;:.](?!\d)|\s\+\s|\bplus\b|\band\b(?=\s*\$)|(?<=\$\s?[\d,.]+k?(?:\s+each)?\s)and\b)/i);
  for (const [i, said] of split.entries()) {
    const here = at.filter((one) => one >= from && one < from + said.length);
    from += said.length;
    if (i % 2) continue;
    const words = said.trim();
    if (!here.length) {
      // The job's name, right before its first priced piece, heads the list instead of being taken for work left out.
      if (i === 0 && at[0]! < from + (split[1]?.length ?? 0) + (split[2]?.length ?? 0) && !NOT_WORK.test(words)) {
        heading = headingIn(words, split[1] === ":");
        if (heading) continue;
      }
      // Words with no price must be a heading, or about paying or timing. Anything else might be work left out.
      if (words && split[i + 1] !== ":" && !NOT_WORK.test(words) && !/\d|\b(?:GST|HST|PST|QST|VAT|deliver\w*|sign\w*|complet\w*|optional)\b/i.test(words)) return undefined;
      continue;
    }
    const after = /^([a-z][^$]*?)\s*(?:\b(?:for|at|is|are|costs?)\b|[-–=])?\s*(\$\s?\d[\d,]*(?:\.\d{1,2})?k?)(\s+each)?$/i.exec(words) ?? /^(\d{1,3}\s+[a-z][^$]*?)\s+at\s+(\$\s?\d[\d,]*(?:\.\d{1,2})?k?)(\s+each)$/i.exec(words);
    const before = after ? null : /^(\$\s?\d[\d,]*(?:\.\d{1,2})?k?)\s+(?:for\s+)?([a-z][^$]*)$/i.exec(words);
    let text = (after?.[1] ?? before?.[2] ?? "").trim().replace(/^(?:a|an|the)\s+/i, "");
    const cents = money(after?.[2] ?? before?.[1] ?? "");
    let qty = 1;
    if (after?.[3]) {
      const many = /^(\d{1,3}|[a-z]+)\s+(.+)$/i.exec(text);
      qty = many ? (/^\d/.test(many[1]!) ? Number(many[1]) : NUMBER_WORDS[many[1]!.toLowerCase()] ?? 0) : 0;
      text = many?.[2] ?? "";
    }
    if (here.length > 1 || !cents || !qty || !text || text.split(/\s+/).length > 6 || NOT_WORK.test(text)) return undefined;
    pieces.push({ text, cents, qty });
  }
  return pieces.length === at.length ? { pieces, ...(heading ? { heading } : {}) } : undefined;
}

// A rate on the document applies to every priced line. Accept an unqualified
// rate, or one explicitly on the whole total. Leave any exception to the sender.
const TAX_RATE = /(?<![\d.])(\d{1,2}(?:\.\d{1,4})?)\s*%\s*(GST|HST|PST|QST|VAT|sales tax|tax(?:es)?)\b/i;

// Tax as the work itself ("GST filing", "a personal tax return") says nothing about what to charge.
const TAX_WORK = /\b(?:GST|HST|PST|QST|VAT|sales tax|tax(?:es)?)(?:\s*(?:\/|&|and)\s*(?:GST|HST|PST|QST|VAT|tax(?:es)?))*(?=\s+(?:fil(?:ing|ings|ed)|returns?|prep|preparation|remittances?|registrations?|planning|advice|consult\w*|account\w*|bookkeeping|audits?|slips?)\b)/gi;

function taxFacts(said: string): Values {
  const text = said.replace(TAX_WORK, "work");
  const [tax, another] = text.matchAll(/\b(?:GST|HST|PST|QST|VAT|sales tax|tax(?:es)?)\b/gi);
  if (!tax) return {};
  if (another) return { taxReview: "Confirm the tax breakdown before sending. This draft supports one rate." };
  const label = /tax/i.test(tax[0]) ? "Tax" : tax[0].toUpperCase();
  const rate = TAX_RATE.exec(text);
  const check = { taxReview: `Check how to apply ${label}. A single rate would cover the whole quote.` };
  if (!rate) {
    const before = text.slice(0, tax.index).trimEnd();
    const after = text.slice(tax.index + tax[0].length).trimStart();
    if (/%$/.test(before) || /^(?:(?:at|of)\s*)?\d+[.\d]*\s*%/.test(after))
      return { taxReview: `Confirm the ${label} rate before sending.` };
    if (/\b(?:no|without|remove|skip|waive)$/i.test(before)) return { taxOff: label };
    if (/(?:\bplus|\+)$/i.test(before)) return { taxSaid: label === "Tax" ? "tax" : label };
    return {};
  }
  const before = text.slice(0, rate.index).trimEnd();
  const after = text.slice(rate.index + rate[0].length).trimStart();
  if (/\b(?:no|not|never|without|skip|waive|minus|remove|exclude|don['’]t)(?:\s+(?:add|apply|charge|the))*$/i.test(before))
    return { taxOff: label };
  if (/\b(?:only|excluding|except|unless|if)\b[^.;!?]*$/i.test(before)) return check;
  if (/\b(?:exempt|non[- ]?taxable|tax[- ]?free)\b/i.test(text) || /\$\s*\d/.test(after)) return check;
  if (/\b(?:includ\w*|inclusive|incl|built[- ]in|already in|baked in)\b/i.test(text))
    return { taxReview: `Check whether the price already includes ${label}.` };
  const adds = !before || /(?:[,;.]|\+|\b(?:plus|add|apply|charge|and|with))$/i.test(before);
  const whole = /^(?:on (?:the )?(?:total|subtotal|whole (?:quote|amount)|all (?:work|items|lines))|on top)?\s*(?:$|[,;.!])/i.test(after);
  if (!adds || !whole || /\b(?:only|except|excluding|excludes|exempt)\b/i.test(after) || /\?$/.test(after)) return check;
  if (Number(rate[1]) === 0) return { taxOff: label };
  return { taxLabel: label, taxRate: Number(rate[1]) };
}

export function factsOf(text: string): Facts {
  const { text: t, corrected } = settleWords(text);
  const values: Values = {};
  const from: Record<string, string> = {};
  /** Times said that a part can't hold exactly (a refund cutoff of "36 hours"): left open, and said so. */
  const exact: string[] = [];
  /** Contradictory terms, or numbers that disagree with no correction: left open, and said so. */
  const conflicts: string[] = [];
  const money = (raw: string) => {
    const k = /k$/i.test(raw);
    const v = Number(raw.replace(/[$,k\s]/gi, ""));
    return Number.isFinite(v) ? Math.round(v * (k ? 1000 : 1) * 100) : undefined;
  };
  const take = (family: string, match: RegExpExecArray | RegExpMatchArray | null) => {
    if (match && !from[family]) from[family] = match[0].trim();
    return match;
  };

  // Packages: how many, and their prices.
  const count = take("price", /\b(two|three|four|five|six|[2-6])\s+(?:\w+\s+)?(?:packages|tiers|options|levels|plans)\b/i.exec(t));
  if (count) values.count = n(count[1]!);
  const range = /from\s+(\$?\d[\d,]*(?:\.\d{1,2})?k?)\s+(?:to|-|up to)\s+(\$?\d[\d,]*(?:\.\d{1,2})?k?)/i.exec(t);
  // A rate: "$25 a walk", "$120/hour", "$900 a month".
  const rateSaid = /(\$\s?\d[\d,]*(?:\.\d{1,2})?)\s*(?:a|an|per|\/)\s*(hour|hr|day|week|month|walk|visit|session|lesson|class|guest|person|head|room|item)\b/i.exec(t) ?? /(\$\s?\d[\d,]*(?:\.\d{1,2})?)\s+(month)ly\b/i.exec(t);
  // A rate for changes ("changes at $95/hr") is not the price of the work.
  const rate = rateSaid && !/chang\w*[^.;]{0,40}$/i.test(t.slice(0, rateSaid.index)) ? rateSaid : null;
  // An extra with its own price ("copywriting is an extra 600", "album for $450 extra"): that amount is not a package's.
  const AMOUNT = String.raw`(\$\s?\d[\d,]*(?:\.\d{1,2})?k?|\b\d[\d,]*(?:\.\d{1,2})?k?)`;
  const extraPriced =
    new RegExp(String.raw`\b([A-Za-z][A-Za-z-]{2,20})\s+(?:is|as|for)\s+an?\s+(?:optional\s+)?(?:extra|add-?on|upgrade)\s+(?:of\s+|for\s+|at\s+)?${AMOUNT}`, "i").exec(t) ??
    new RegExp(String.raw`\b([A-Za-z][A-Za-z-]{2,20})\s+(?:for|at|is)\s+(?:an?\s+)?${AMOUNT}\s+(?:extra|more|on top|as an?\s+(?:extra|add-?on|upgrade))\b`, "i").exec(t) ??
    // "optional cabinet painting for another $1,100", "staging at an additional $600"
    new RegExp(String.raw`\b([A-Za-z][A-Za-z-]{2,20}(?:\s+[A-Za-z][A-Za-z-]{2,20})?)\s+(?:for|at|is)\s+(?:another|an\s+(?:extra|additional)|an?\s+additional)\s+${AMOUNT}`, "i").exec(t);
  const extraAt = extraPriced ? extraPriced.index + extraPriced[0].lastIndexOf(extraPriced[2]!) : -1;
  if (extraPriced && !/^(and|the|for|with|one|two|three|work|it|that|this)$/i.test(extraPriced[1]!)) {
    const cents = money(extraPriced[2]!);
    if (cents !== undefined && cents > 0) {
      values.extra = extraPriced[1]!.toLowerCase();
      values.extraPrice = cents;
      take("extras", extraPriced);
    }
  }
  // Further extras: "a printed album is 900 if they want it", "drone footage optional at $400".
  const extraList: { text: string; cents: number }[] = values.extraPrice !== undefined ? [{ text: values.extra as string, cents: values.extraPrice as number }] : [];
  const extraAts = new Set<number>(extraAt >= 0 && values.extraPrice !== undefined ? [extraAt] : []);
  for (const m of t.matchAll(new RegExp(String.raw`(?:^|[,.;:]\s*|\b(?:and|or|plus)\s+)(?:(?:a|an|the)\s+)?([A-Za-z][A-Za-z-]{2,20}(?:\s+[A-Za-z][A-Za-z-]{2,20}){0,2})\s+(?:is|for|at|costs?)\s+(?:an?\s+(?:extra|additional)\s+|another\s+)?${AMOUNT}\s+(?:if (?:they|you|the client) (?:want|wants|would like|choose)|(?:as an?\s+)?(?:optional|extra|add-?on|on top))`, "gi"))) {
    const at = m.index! + m[0].lastIndexOf(m[2]!);
    const cents = money(m[2]!);
    const name = m[1]!.replace(/^(?:if|they|you)\b.*$/i, "").trim();
    if (!name || cents === undefined || cents <= 0 || extraAts.has(at) || /^(?:it|that|this|which|price|total)$/i.test(name)) continue;
    extraAts.add(at);
    extraList.push({ text: name.toLowerCase(), cents });
    take("extras", m);
    if (values.extraPrice === undefined) {
      values.extra = name.toLowerCase();
      values.extraPrice = cents;
    }
  }
  // Capture the amount's position as well as the label. The package reader
  // must never count an upgrade as a second base price.
  const cost = String.raw`(?<cost>\$\s?\d[\d,]*(?:\.\d{1,2})?k?)`;
  const label = String.raw`(?<label>[a-z][a-z-]*(?:\s+(?!and\b|or\b|plus\b|for\b|at\b|are\b|is\b|costs?\b|add-?on\b)[a-z][a-z-]*){0,3})`;
  const addOns = [
    String.raw`\boptional\s+${label}\s+(?:(?:at|for|is|costs?)\s+)?${cost}`,
    String.raw`\boptional\s+${cost}\s+${label}`,
    String.raw`${cost}\s+(?:optional\s+)?(?!optional\b)${label}\s+add-?on\b`,
    String.raw`${cost}\s+(?:optional\s+)?(?<label>add-?on)\b`,
  ];
  const extras = [
    String.raw`\b(?:extra|additional)\s+${label}\s+(?:at|for|are|costs?|is)?\s*${cost}(?:\s+each)?`,
    String.raw`${cost}\s+(?:(?:per|for each|for|an?)\s+)?(?:extra|additional)\s+${label}`,
  ];
  for (const source of [...addOns, ...extras]) {
    for (const m of t.matchAll(new RegExp(source, "gi"))) {
      const { cost, label } = m.groups!;
      const at = m.index! + m[0].indexOf(cost!);
      const cents = money(cost!);
      if (!cents || extraAts.has(at) || at === rate?.index) continue;
      const each = /\b(each|per)\b/i.test(m[0]);
      const name = extras.includes(source) ? `extra ${label!.toLowerCase()}${each ? " (each)" : ""}` : label!.toLowerCase();
      extraAts.add(at);
      extraList.push({ text: name, cents });
      take("extras", m);
      if (values.extraPrice === undefined) Object.assign(values, { extra: name, extraPrice: cents });
    }
  }
  if (extraList.length > 1) values.extras = extraList;
  // An amount that is kept back or charged on cancelling ("minus a $250 booking fee", "a $100 late fee") is not a price of the work.
  const isFee = (m: RegExpMatchArray) =>
    /\b(?:minus|less|keep|keeps|kept|withhold|withholds|deduct|deducts|except|but)\s+(?:an?\s+|the\s+|our\s+)?$/i.test(t.slice(Math.max(0, m.index! - 20), m.index)) ||
    /^\s*(?:[a-z-]+\s+){0,2}(?:fee|charge|penalty)\b/i.test(t.slice(m.index! + m[0].length));
  const notExtra = (m: RegExpMatchArray) => !extraAts.has(m.index!) && !isFee(m);
  // An explicit dollar amount can be a small price. An unmarked number
  // needs more evidence, and a date or percentage is never a price.
  const pricedAt = [...t.matchAll(/(\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?k?|(?<![.$])\b(?:\d{1,3}(?:,\d{3})+|\d{3,}k?|\d{2,3}k)\b)(?!\d|[.,]\d|\s*(?:%|percent|days?|weeks?|months?|years?|hours?|hrs?|sq|ft|m2|walks?|visits?|sessions?))/gi)]
    .filter(m => (money(m[1]!) ?? 0) > 0 && !isYear(m[1]!) && m.index !== rateSaid?.index && notExtra(m));
  const amounts = pricedAt.map(m => money(m[1]!)!);
  const names = pricedAt.map((m) => {
    const after = /^\s*(?:for|with|gets?|includes?|buys?)\s+([^,.;$]{2,40})/i.exec(t.slice(m.index! + m[0].length));
    const before = /(?:^|[,.;:]\s*|\band\s+)([A-Za-z][^,.;:$]{1,30}?)\s*(?:for|at|is|costs?|:|-|–|=)\s*$/i.exec(t.slice(Math.max(0, m.index! - 40), m.index));
    // "Basic $1,200, Standard $2,000": a short capitalised name right before the price.
    const named = /(?:^|[,.;:]\s*|\band\s+)([A-Z][A-Za-z-]*(?:\s+[A-Za-z-]+){0,2})\s*$/.exec(t.slice(Math.max(0, m.index! - 30), m.index));
    // "the full rebuild for 5800 with online booking": the name is before; what follows "with" is what it includes.
    const withAfter = after && /^\s*with\b/i.test(t.slice(m.index! + m[0].length));
    // "or they can do the six-hour package for 3,100": the package's own name, however long the lead-in.
    const pkg = /\b((?:[\w-]+\s+){0,2}(?:package|tier|plan|option|bundle))\s*(?:for|at|is|costs?|:|-|–|=)?\s*$/i.exec(t.slice(Math.max(0, m.index! - 40), m.index));
    const said = ((withAfter && before ? before[1] : undefined) ?? after?.[1] ?? before?.[1] ?? named?.[1] ?? pkg?.[1])?.trim().replace(/^(?:(?:a|an|the|and|or)\s+)+/i, "").replace(/\s+(?:and|or|then)$/i, "");
    return said && said.split(/\s+/).length <= 6 && !/^(?:packages?|options?|tiers?|plans?|price|quote|it|that|which)$/i.test(said) ? said : "";
  });
  if (pricedAt.length >= 2 && names.some(Boolean)) values.names = names;
  if (range) {
    const ends = [range[1]!, range[2]!].filter(raw => raw.startsWith("$") || (!isYear(raw) && (money(raw) ?? 0) >= 1000))
      .map(money).filter((v): v is number => v !== undefined && v > 0);
    if (ends.length === 2) {
      values.prices = ends;
      values.range = "yes";
      take("price", range);
    }
  } else if (amounts.length >= 2) values.prices = amounts;
  if (amounts.length === 1) values.price = amounts[0];
  const pieces = range || count ? undefined : piecesIn(t, pricedAt.map((m) => m.index!), money);
  if (pieces) Object.assign(values, pieces);
  if (rate) {
    values.rate = money(rate[1]!);
    values.unit = rate[2]!.toLowerCase().replace(/^hr$/, "hour").replace(/^(person|head)$/, "guest");
    take("price", rate);
  }
  const commission = take("price", /(\d+(?:\.\d+)?)\s*%\s*commission|commission\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%/i.exec(t));
  if (commission) values.commission = Number(commission[1] ?? commission[2]);

  // Paying. Two different deposits with neither taken back: left open, and said so.
  const deposits = depositMentions(t);
  if (new Set(deposits.map((one) => one.value)).size > 1) conflicts.push(`deposit: ${deposits.map((one) => one.said).join(" vs ")}`);
  else if (deposits.length) {
    values.deposit = deposits[0]!.value;
    from.pay = deposits[0]!.said;
  }
  // When the balance is due: "rest a week before", "balance 14 days before the date".
  const balance = /\b(?:rest|balance|remainder|remaining)\b[^.;]{0,20}?\b(a|one|two|three|four|\d{1,2})\s*(weeks?|days?)\s+(?:before|prior)/i.exec(t);
  if (balance) values.balanceDays = n(balance[1]!) * (/week/i.test(balance[2]!) ? 7 : 1);
  else if (/\b(?:rest|balance|remainder)\b[^.;]{0,20}?\bon the day\b/i.test(t)) values.balanceDays = 0;
  // Payment steps in the words: "a third up front, a third at rough-in, a third on completion".
  const SHARE: Record<string, number> = { "a third": 100 / 3, "one third": 100 / 3, "a quarter": 25, "one quarter": 25, half: 50 };
  const stageList = [...t.matchAll(/\b(a third|one third|a quarter|one quarter|half|the rest|the balance|\d{1,2}\s*%)\s+(up ?front|on signing|to start|(?:at|on|when|after|once)\s+[^,.;]{2,30})/gi)].map((m) => {
    const share = m[1]!.toLowerCase();
    const percent = SHARE[share] ?? (/%/.test(share) ? Number(share.replace(/\D/g, "")) : undefined);
    const when = m[2]!.trim();
    return { text: /^up ?front$/i.test(when) ? "Up front" : when.charAt(0).toUpperCase() + when.slice(1), ...(percent !== undefined ? { percent } : {}) };
  });
  if (stageList.length >= 2) {
    values.stageList = stageList;
    values.stages = stageList.length;
  }
  const stagesSaid = take("pay", /\b(two|three|four|five|six|[2-6])\s+(?:stages|milestones|payments|instal?lments)\b/i.exec(t));
  if (stagesSaid) values.stages = n(stagesSaid[1]!);
  const net = take("pay", /\bnet\s*(\d{1,3})\b/i.exec(t) ?? /invoices?[^.;]{0,30}?(?:due\s+)?within\s+(\d{1,3})\s*days/i.exec(t));
  if (net) values.netDays = Number(net[1]);
  const late = take("late", /(\d+(?:\.\d+)?)\s*%\s*(?:a month\s*|monthly\s*)?(?:late|interest)/i.exec(t) ?? /late (?:fee|charge|interest)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%/i.exec(t));
  if (late) values.lateFee = Number(late[1]);

  // Timing.
  const delivery = take("when", /deliver\w*\s+(?:in|within)\s+(\d{1,3}|two|three|four|five|six)\s*(days?|weeks?)/i.exec(t) ?? /\bin\s+(\d{1,2}|two|three|four|five|six)\s+(weeks?)\b/i.exec(t));
  if (delivery) values.deliveryDays = n(delivery[1]!) * (/week/i.test(delivery[2]!) ? 7 : 1);
  const duration = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
  const term = take("when",
    new RegExp(String.raw`\b${duration}[- ]months?\s+(?:[a-z-]+\s+){0,3}?(?:term|contract|lease|agreement|listing|retainer|subscription|membership|commitment|minimum)\b`, "i").exec(t)
    ?? new RegExp(String.raw`\bminimum (?:of )?${duration}\s+months?\b`, "i").exec(t)
    ?? new RegExp(String.raw`\b(?:(?:term|lease|contract|retainer)\s+(?:of\s+)?|for (?:the first )?)${duration}\s+months?\b(?!['’]?\s+notice)`, "i").exec(t)
    ?? /\b(one|a|two|three|\d)[- ]years?\s+(?:term|contract|lease|agreement)/i.exec(t));
  if (term && (!/^for /i.test(term[0]) || (rate?.[2]?.toLowerCase() === "month" || /\b(retainer|contract|lease|term|membership|subscription)\b/i.test(t)) &&
    !/\b(?:warranty|guaranteed?|support)\s*$/i.test(t.slice(0, term.index)))) values.termMonths = n(term[1]!) * (/year/i.test(term[0]) ? 12 : 1);
  if (/\b(renews?|renewal|rolls? over|auto-?renew)/i.test(t)) values.renews = /\b(?:no|not|never|without|doesn['’]t|won['’]t|non)[ -]+(?:an? |any )?(?:automatic(?:ally)? |auto-?)?renew/i.test(t) ? "no" : "yes";

  // "Six months, then month to month": the first period, then one month at a time. On its own, each period is a month.
  if (values.renews !== "no") {
    const monthly = /\bmonth[- ]to[- ]month\b/i.test(t);
    if (monthly || (values.termMonths && /\bthen\s+(?:it (?:goes|runs|continues)\s+)?monthly\b/i.test(t))) {
      values.renews = "yes";
      if (values.termMonths) values.renewMonths = 1;
      else values.termMonths = 1;
    }
  }

  // Cancelling. Two different notice periods with neither taken back: left open, and said so.
  const notice = take("cancel", /(?:cancel\w*|notice|resched\w*|end (?:it|the agreement))[^.;]{0,40}?(?<![\d.])(\d{1,3})\s*days?/i.exec(t) ?? /(?<![\d.])(\d{1,3})\s*days?['’]?\s*(?:written\s+)?(?:notice|before)/i.exec(t));
  const weeksNotice = take("cancel", /\b(\d{1,2}|two|three|four|a)\s*weeks?'?s?\s*notice/i.exec(t));
  const monthNotice = take("cancel", /\b(?:a|one)\s*month'?s?\s*notice/i.exec(t));
  const noticeDays = notice ? Number(notice[1]) : weeksNotice ? n(weeksNotice[1]!) * 7 : monthNotice ? 30 : undefined;
  const notices = noticeSaid(t);
  if (notices.length > 1) conflicts.push(`notice: ${notices.map((days) => `${days} days`).join(" vs ")}`);
  else if (noticeDays !== undefined) values.noticeDays = noticeDays;
  const cancelText = refundWords(t);
  // Refunds by notice. "Full refund 90 days out" holds from 90 days; "50% within 30 days" and "no refunds inside 14 days" hold below.
  // A cutoff the ladder can only hold in whole days is kept exactly as said or not at all: "36 hours" is never made "2 days".
  const atLeast = new Map<number, number>();
  const below = new Map<number, number>();
  const SPAN = String.raw`(?<![\d.])(\d{1,4}(?:\.\d+)?)\s*(days?|hours?|hrs?|minutes?|mins?|weeks?)\b`;
  const inexact: string[] = [];
  const daysOf = (m: RegExpMatchArray, at: number) => {
    const said = Number(m[at]);
    const unit = m[at + 1]!.toLowerCase();
    const days = /^w/.test(unit) ? said * 7 : /^h/.test(unit) ? said / 24 : /^m/.test(unit) ? said / 1440 : said;
    if (Number.isInteger(days) && days >= 0) return days;
    inexact.push(`${m[at]} ${unit}`);
    return undefined;
  };
  const each = (pattern: string, onMatch: (m: RegExpMatchArray) => void) => {
    for (const m of cancelText.matchAll(new RegExp(pattern, "gi"))) {
      take("cancel", m);
      onMatch(m);
    }
  };
  const set = (map: Map<number, number>, days: number | undefined, percent: number) => {
    if (days === undefined) return;
    const had = map.get(days);
    if (had !== undefined && had !== percent) conflicts.push(`refunds at ${days} days: ${had}% vs ${percent}%`);
    map.set(days, percent);
  };
  // "full refund up to 90 days out", "full refund if they cancel at least 36 hours before"
  each(String.raw`full refund[^.;,]{0,40}?${SPAN}`, (m) => set(atLeast, daysOf(m, 1), 100));
  // "Cancel up to 48 hours before for a full refund", "cancel 14 days ahead and get a full refund"
  each(String.raw`cancel\w*\s+(?:up to|at least|more than|by)?\s*${SPAN}\s+(?:before|ahead|out|in advance)[^.;]{0,30}?full refund`, (m) => set(atLeast, daysOf(m, 1), 100));
  each(String.raw`no refunds?\s+(?:inside|within|less than|under|in the last)\s+${SPAN}`, (m) => set(below, daysOf(m, 1), 0));
  each(String.raw`(\d{1,2})\s*%\s*(?:refund\w*|back)[^.;,]{0,12}?\b(within|inside|less than|under)?\s*${SPAN}`, (m) => set(m[2] ? below : atLeast, daysOf(m, 3), Number(m[1])));
  // "If they cancel more than 90 days out they get the deposit back"
  each(String.raw`(?:more than|over|at least)\s+${SPAN}[^.;]{0,40}?\b(?:gets?|receives?|are owed)\s+(?:the|their|a|all|everything|it)?\s*(?:deposit|money|payment|refund|everything)?[^.;]{0,12}?\b(?:back|refunded)`, (m) => {
    // "the deposit back minus a $250 booking fee": not all of it, and the steps hold only a share. Left open, in their words.
    const held = /^[^.;,]{0,6}?\b(?:minus|less|except|keeping|withholding|but\s+(?:we|I)\s+keep)\b[^.;,]{0,40}/i.exec(cancelText.slice(m.index! + m[0].length));
    if (held) inexact.push(`${m[0].replace(/^.*?\b(gets?|receives?|are owed)\s+/i, "")}${held[0]}`.trim());
    else set(atLeast, daysOf(m, 1), 100);
  });
  // "no refunds within 30 days", "less than 14 days is non-refundable"
  each(String.raw`(?:less than|within|inside|under)\s+${SPAN}[^.;,]{0,30}?(?:non[- ]?refundable|no refunds?|nothing back|not refunded|(?:the\s+)?deposit(?:'s|\s+is)\s+(?:kept|forfeited|lost)|(?:we\s+|I\s+)?keeps?\s+the\s+deposit|forfeits?\s+the\s+deposit)`, (m) => set(below, daysOf(m, 1), 0));
  // "after that it's non-refundable": nothing back below the last step said.
  if (atLeast.size && /(?:after that|otherwise|closer than that|inside that|any later|later than that)[^.;]{0,25}?(?:non[- ]?refundable|no refunds?|nothing back|not refunded|(?:deposit|it) is kept|keeps? the deposit)/i.test(cancelText)) {
    const last = Math.min(...atLeast.keys());
    if (!below.has(last)) below.set(last, 0);
  }
  // "full refund inside 30 days" and "no refunds inside 30 days" cannot both hold.
  for (const m of cancelText.matchAll(new RegExp(String.raw`full refund[^.;,]{0,20}?\b(?:within|inside|less than|under)\s+${SPAN}`, "gi"))) {
    const days = daysOf(m, 1);
    if (days !== undefined && below.get(days) === 0) conflicts.push(`refunds at ${days} days: full refund vs no refund`);
  }
  // A blanket "no refunds" beside a refund is a contradiction: never keep one side and drop the other.
  const blanket = blanketNoRefund(cancelText);
  const refundClash = Boolean(blanket && (offersRefund(cancelText) || [...atLeast.values(), ...below.values()].some((percent) => percent > 0)));
  if (refundClash) conflicts.push(`refunds: ${blanket} vs a refund`);
  if (conflicts.some((one) => one.startsWith("refunds"))) {
    atLeast.clear();
    below.clear();
  }
  if (inexact.length) {
    // Part of the ladder can't be held in whole days: leave it all open for exact words, never a rounded half.
    atLeast.clear();
    below.clear();
    exact.push(...new Set(inexact));
  }
  if (atLeast.size || below.size) {
    const edges = [...new Set([...atLeast.keys(), ...below.keys(), 0])].sort((a, b) => b - a);
    values.rungs = edges.map((before, i) => {
      const percent = atLeast.get(before) ?? (i > 0 ? below.get(edges[i - 1]!) : undefined);
      return percent === undefined ? { before } : { before, percent };
    });
  }

  // Risk, changes, conditions, what the client provides, an extra.
  const warranty = take("risk", /\b(\d{1,2}|one|two|three|five|a)[- ](years?|months?)\s+(?:\w+\s+)?(?:warranty|guarantee)/i.exec(t));
  if (warranty) values.warrantyMonths = n(warranty[1]!) * (/year/i.test(warranty[2]!) ? 12 : 1);
  const changeRate = take("changes", /chang\w*[^.;]{0,40}?(\$\s?\d[\d,]*)\s*(?:an|per|\/)\s*h(?:ou)?r/i.exec(t));
  if (changeRate) values.changeRate = money(changeRate[1]!);
  const conditions = take("conditions", /(?:financing|inspection|approval|conditional)[^.;]{0,60}?(\d{1,3})\s*days/i.exec(t));
  if (conditions) values.conditionDays = Number(conditions[1]);
  const provides = take("client", /\b(?:they|client|you)\s+(?:need to|must|will|have to)\s+([a-z][^,.;]{3,60})/i.exec(t));
  if (provides) values.provides = provides[1]!.trim();
  const extra = /\b(?:an?\s+)?(?:optional\s+)?([a-z][a-z-]{2,20})\s+as\s+an?\s+(?:extra|add-?on|option|upgrade)\b/i.exec(t) ?? /\b(?:optional|add-?on|extra)\s+([a-z][a-z-]{2,20})\b/i.exec(t);
  if (values.extra === undefined && extra && !/^(and|the|for|with|one|two|three|work)$/i.test(extra[1]!)) {
    values.extra = extra[1]!.toLowerCase();
    take("extras", extra);
  }

  Object.assign(values, taxFacts(t));

  const STOP = new Set([...Object.keys(NUMBER_WORDS), "the", "a", "an", "my", "our", "their", "his", "her", "this", "that", "them", "him", "it", "each", "every", "per", "up", "half", "full", "two", "three", "four", "one", "all", "free", "financing", "inspection", "delivery", "another", "extra", "additional", "more", "only", "just", "about", "around"]);
  const forWho = /\bfor\s+(?:the\s+(?=[A-Z]))?([A-Za-z][a-z'-]+(?:\s+(?:and|&)\s+[A-Za-z][a-z'-]+)?(?:\s+[A-Z][a-z'-]+)?)/.exec(t);
  const named = forWho && !STOP.has(forWho[1]!.split(/\s+/)[0]!.toLowerCase()) ? forWho[1]!.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, "and") : undefined;
  const who = named && /^for\s+the\s/i.test(forWho![0]) ? `the ${named}` : named;
  return { values, from, ...(who ? { who } : {}), ...(exact.length ? { exact } : {}), ...(conflicts.length ? { conflicts: [...new Set(conflicts)] } : {}), ...(corrected.length ? { corrected } : {}) };
}

/** The second round: questions about the blocks just picked, for slots the words didn't settle. */
export function detailQuestions(blocks: string[], values: Values): Record<string, Question> {
  const out: Record<string, Question> = {};
  for (const id of blocks) for (const [slot, question] of Object.entries(blockById(id)?.details ?? {})) if (values[slot] === undefined) out[slot] = question;
  return out;
}

/** The same, by rule. */
function detailsByRule(text: string, questions: Record<string, Question>): Record<string, Answer> {
  const t = text.toLowerCase();
  const out: Record<string, Answer> = {};
  for (const slot of Object.keys(questions)) {
    if (slot === "renews") out.renews = { choice: /renew|roll/.test(t) ? "yes" : "unspecified", probability: 0.9 };
    if (slot === "unit") {
      const unit = /hour|hr\b/.test(t) ? "hour" : /guest|person|head/.test(t) ? "guest" : /week/.test(t) ? "week" : /month|retainer/.test(t) ? "month" : /walk|visit|session|lesson/.test(t) ? "visit" : "unspecified";
      out.unit = { choice: unit, probability: 0.9 };
    }
  }
  return out;
}

const sure = (answer: Answer | undefined, none: string) => (!answer ? 0 : answer.choice === none ? 1 - answer.probability : answer.probability);

/** A monthly rate sets the price. The default schedule starts at signing
 * and repeats on that day. Never turn another billing instruction into it,
 * or treat “paid in advance every quarter” as the whole fee up front. */
function billingToConfirm(text: string, values: Values, pay?: string) {
  if (!values.termMonths || values.unit !== "month" || !values.rate) return false;
  if (/\b(?:no|not|without) (?:monthly )?(?:pay(?:ment)?s?|billing)\b|\b(?:half|part) now\b/i.test(text)) return true;
  const rest = text.replace(/\b(?:(?:paid|billed|pay|payable) (?:monthly|each month|every month)|monthly (?:payments?|billing))\b(?=\s*(?:[,.;!?]|$))/gi, "");
  if (/\b(?:pay|paid|payable|payments?|billed|billing|invoiced|charge[ds]?)\b[^,.;]{0,36}\b(?:quarterly|annually|weekly|every|in arrears|at the end|on the \d+)\b/i.test(rest)) return true;
  // Keep explicit plans the existing blocks can represent.
  if (pay && blockById(pay)?.family === "pay" && (pay !== "net-terms" || values.netDays)) return false;
  return /\b(?:pay|payments?|payable|paid|billed|billing|invoices?|invoiced|due|balance|in arrears)\b/i.test(rest);
}

/** What the answers and the numbers make: one block per family the words ask for, each with how sure the reading is. */
export function sketchFrom(text: string, answers: Record<string, Answer>, read: boolean, details: Record<string, Answer> = {}): Sketch {
  const facts = factsOf(text);
  const values: Values = { ...facts.values };
  const refundClash = Boolean(facts.conflicts?.some((one) => one.startsWith("refunds")));
  for (const [slot, answer] of Object.entries(details)) if (answer.choice !== "unspecified" && answer.probability >= 0.5 && values[slot] === undefined && !((facts.exact || refundClash) && slot === "rungs") && !(facts.conflicts?.some((one) => one.startsWith("deposit")) && slot === "deposit") && !(facts.conflicts?.some((one) => one.startsWith("notice")) && slot === "noticeDays")) values[slot] = answer.choice;
  const kind = answers.kind && answers.kind.probability >= 0.5 ? answers.kind.choice : "other";
  const context = { kind };
  const sections: Section[] = [];
  if (billingToConfirm(text, values, answers.pay?.choice)) values.billingReview = "Confirm the payment dates before sending.";
  // One plain price in the words ("$2,400"), with no packages, rate or commission: that is the price of the work,
  // whatever the model guessed. Code reads the number, so it is shown, not left out as unsure.
  const onePrice = values.price !== undefined && values.prices === undefined && values.count === undefined && values.rate === undefined && values.commission === undefined;
  for (const family of FAMILIES) {
    if (family.key === "pay" && values.billingReview) continue;
    let answer = answers[family.key];
    if (family.key === "price" && onePrice && (!answer || answer.choice === "tiers" || answer.choice === family.none.id || answer.probability < SETTLE))
      answer = { choice: "quote", probability: Math.max(SETTLE, answer?.choice === "quote" ? answer.probability : 0) };
    if (family.key === "price" && values.pieces && answer?.choice !== "tiers") answer = { choice: "quote", probability: 1 };
    if (family.key === "when" && values.termMonths) answer = { choice: "term", probability: 1 };
    if (family.key === "price" && values.unit === "month" && values.rate && !values.count) answer = { choice: "recurring", probability: 1 };
    if (family.key === "extras" && values.extraPrice) answer = { choice: "add-ons", probability: 1 };
    // The structured term already states the notice right. A second free-text
    // cancellation clause could turn nonrenewal into an immediate right to exit.
    if (family.key === "cancel" && values.termMonths && answer?.choice === "notice") continue;
    // Contradictory refunds stay an open ladder, never a guessed "no refunds" or a silent winner.
    if (family.key === "cancel" && refundClash) answer = { choice: "refund-ladder", probability: 1 };
    else if (family.key === "cancel" && !values.rungs && !refundClash) {
      const later = refundWords(text);
      if (later !== text && blanketNoRefund(later) && !offersRefund(later)) answer = { choice: "nonrefundable", probability: 1 };
    }
    const block = answer && blockById(answer.choice);
    if (!block || block.family !== family.key) continue;
    const look = block.look(values, context);
    const title = look.look === "date" ? look.ask : (block.parts(values, context).find((part) => part.kind === "lines")?.title ?? block.title);
    // An extra nobody mentioned isn't shown on a guess.
    const p = block.id === "add-ons" && values.extra === undefined && !/\b(?:extras?|add-?ons?|optional|upgrades?)\b/i.test(text) ? Math.min(sure(answer, family.none.id), 0.6) : sure(answer, family.none.id);
    sections.push({ key: family.key, block: block.id, p, title, ...(facts.from[family.key] ? { from: facts.from[family.key] } : {}), ...look });
  }
  const label = LABELS[kind] ?? "Agreement";
  return { kind, label, title: kind === "other" ? "Agreement" : `${label} agreement`, ...(facts.who ? { to: facts.who } : {}), order: SECTIONS, sections, values, read, ...(facts.exact ? { exact: facts.exact } : {}), ...(facts.conflicts ? { conflicts: facts.conflicts } : {}), ...(facts.corrected ? { corrected: facts.corrected } : {}) };
}

export type Sketcher = { read(text: string): Promise<Sketch> };

/** Reads words into a sketch: with the decision model when there is one and it answers in time, else by rule. */
export function createSketcher(options: { decide?: Decide; log?: (said: string) => void } = {}): Sketcher {
  const fail = (problem: unknown) => options.log?.(`The sketch's decision model failed: ${problem instanceof Error ? problem.message : String(problem)}`);
  return {
    async read(text) {
      const words = text.trim().slice(0, 1500);
      if (!words) return { kind: "other", label: "Agreement", title: "Agreement", order: SECTIONS, sections: [], values: {}, read: false };
      const state = `What the person has typed so far, describing an agreement they want to send:\n${words}`;
      let answers: Record<string, Answer> | undefined;
      if (options.decide) {
        try {
          const said = await options.decide({ state, questions: QUESTIONS });
          if (said.kind && said.price && said.pay) answers = said;
        } catch (problem) {
          fail(problem);
        }
      }
      const read = Boolean(answers);
      answers ??= readByRule(words);
      const picked = Object.values(answers).map((answer) => answer.choice);
      const facts = factsOf(words);
      // A cutoff said in hours or minutes stays the person's words: nobody is asked to turn it into days.
      const ask = Object.fromEntries(Object.entries(detailQuestions(picked, facts.values)).filter(([slot]) => !((facts.exact || facts.conflicts?.some((one) => one.startsWith("refunds"))) && slot === "rungs")));
      let details: Record<string, Answer> = {};
      if (Object.keys(ask).length) {
        if (read && options.decide) {
          try {
            details = await options.decide({ state, questions: ask });
          } catch (problem) {
            fail(problem);
          }
        }
        details = { ...detailsByRule(words, ask), ...details };
      }
      return sketchFrom(words, answers, read, details);
    },
  };
}

/** Keep each section with the moves it contributes. A monthly schedule
 * comes from the price and the term together, not a separate "pay" block. */
function seedGroups(sketch: Sketch, dismissed: string[]) {
  const off = new Set(dismissed);
  const kept = sketch.sections.filter((section) => section.p >= SHOW && !off.has(section.key));
  const groups: { key: string; moves: Move[]; monthly?: boolean }[] = [];
  const context = { kind: sketch.kind, ...(kept.some((section) => section.block === "event-date") ? { dateField: "when" } : {}) };
  for (const section of kept) {
    // A retainer add-on without a known price stays in the questions. It
    // shouldn't look like free work on a priced agreement.
    if (section.block === "add-ons" && sketch.values.termMonths && sketch.values.extraPrice === undefined) continue;
    const parts = blockById(section.block)?.parts(sketch.values, context) ?? [];
    if (parts.length) groups.push({ key: section.key, moves: parts.map(part => ({ op: "add_part", part })) });
  }
  // A monthly price over a term is paid each month, unless the words said how it is paid.
  const has = (block: string) => kept.some((section) => section.block === block);
  if (has("recurring") && has("term") && sketch.values.unit === "month" && sketch.values.rate && sketch.values.termMonths &&
      !sketch.values.billingReview && !off.has("pay") && !sketch.sections.some((section) => section.key === "pay"))
    groups.push({ key: "pay", monthly: true, moves: [
      { op: "add_part", part: { kind: "schedule", id: "pay", title: "Payments", steps: [{ id: "pay-monthly", text: "Monthly payment", every: "month" }] } },
    ] });
  return groups;
}

/** The moves that put a sketch on an empty draft: the blocks it is sure of, with numbers only where the words gave them. */
export function seedMoves(sketch: Sketch, dismissed: string[] = []): Move[] {
  const groups = seedGroups(sketch, dismissed);
  if (!groups.length) return [];
  return [
    { op: "set_doc", fields: { title: sketch.title, ...(sketch.to ? { to: { name: sketch.to } } : {}) } },
    ...groups.flatMap(group => group.moves),
  ];
}

/** Kinds of part a draft has one of at most, as far as a sketch goes: if the draft has one, the sketch's version is already covered. */
const ONE_OF = new Set(["lines", "schedule", "ladder", "term"]);

/** The sections of a sketch a draft doesn't have yet. On a call the agent
 * builds as the words are heard, so what is worth drawing from the words is
 * only what the draft is still missing. */
export function stillToCome(sketch: Sketch, input: DraftInput): Sketch {
  const parts = (input.parts ?? []) as { id?: string; kind?: string; items?: { kind?: string }[] }[];
  if (!parts.length) return sketch;
  const ids = new Set(parts.map((part) => part.id));
  const kinds = new Set(parts.map((part) => part.kind));
  const optional = parts.some((part) => part.kind === "lines" && part.items?.some((item) => item.kind === "optional"));
  const covered = (section: Section) => {
    if (ids.has(section.key)) return true;
    if (section.key === "extras") return optional;
    return (blockById(section.block)?.parts(sketch.values, { kind: sketch.kind }) ?? []).some((part) => ids.has(part.id) || (ONE_OF.has(part.kind) && kinds.has(part.kind)));
  };
  return { ...sketch, sections: sketch.sections.filter((section) => !covered(section)) };
}

/** Check the resulting draft, including when none of the suggested moves fit. */
export function taxQuestion({ values }: Sketch, { tax }: DraftInput): string | undefined {
  const applied = tax && (tax.bps * 100 + (tax.bpsHundredths ?? 0));
  const { taxRate: rate, taxLabel: label, taxSaid, taxOff, taxReview } = values;
  if (taxOff && tax) return `Confirm whether to remove ${taxOff}.`;
  if (typeof taxReview === "string") return taxReview;
  if (typeof taxSaid === "string" && (!tax || (taxSaid !== "tax" && tax.label?.toUpperCase() !== taxSaid)))
    return `Confirm the ${taxSaid} rate before sending.`;
  if (typeof rate === "number" && rate > 0 &&
    (applied !== Math.round(rate * 10_000) || tax?.label !== label))
    return `Confirm ${rate}% ${label} before sending.`;
}

/** The tax rate they said, where the draft has none and there is a price for it to go on. */
function taxOf({ values, sections }: Sketch, input: DraftInput) {
  if (input.tax || typeof values.taxRate !== "number" || values.taxRate <= 0) return {};
  if (!sections.some((one) => one.key === "price" && one.p >= SHOW) && !(input.parts ?? []).some((part) => (part as { kind?: string }).kind === "lines")) return {};
  const all = Math.round(values.taxRate * 10_000), bps = Math.floor(all / 100), more = all % 100;
  return { tax: { label: String(values.taxLabel), bps, ...(more ? { bpsHundredths: more } : {}) } };
}

/** The moves that add what a sketch is sure of to a draft, empty or not:
 * each section only if it fits beside what is there. Returns the moves and
 * the sections they come from. */
export function movesFrom(sketch: Sketch, input: DraftInput): { moves: Move[]; keys: string[] } {
  const left = stillToCome(sketch, input);
  const parts = (input.parts ?? []) as { id?: string; kind?: string }[];
  const hasPlan = parts.some(part => part.kind === "schedule" || part.id === "pay");
  const groups = seedGroups(left, hasPlan ? ["pay"] : []);
  if (!groups.length) return { moves: [], keys: [] };
  const moves: Move[] = [];
  // The title and who it's for come from the words only where the draft has none yet.
  const to = (input as { to?: { name?: string } }).to?.name;
  const fields = { ...(input.title ? {} : { title: left.title }), ...(left.to && !to ? { to: { name: left.to } } : {}), ...taxOf(sketch, input) };
  if (Object.keys(fields).length) moves.push({ op: "set_doc", fields });
  const keys: string[] = [];
  let draft = moves.length ? applyMoves(input, moves) : { draft: input };
  if ("problems" in draft) return { moves: [], keys: [] };
  for (const group of groups) {
    if (group.monthly && !(keys.includes("price") && keys.includes("when"))) continue;
    const tried = applyMoves(draft.draft, group.moves);
    if ("problems" in tried) continue;
    draft = tried;
    moves.push(...group.moves);
    keys.push(group.key);
  }
  return keys.length ? { moves, keys } : { moves: [], keys: [] };
}

/** What the wording model is told about a sketch it is handed on Enter. */
export function sketchNote(sketch: Sketch, ids: string[]) {
  return [
    "<sketch>",
    `Before you were asked, the page was laid out from the person's words as they typed: parts ${ids.join(", ")}, from these blocks: ${sketch.sections.map((section) => `${section.key} (${section.block})`).join(", ")}. Treat it as a first guess, not as what they said.`,
    "Keep the parts the words support and write their real wording with set moves (texts, features, prices, due dates). A … in the wording, a price of 0 or a step without a share is open: fill it from the words, or ask.",
    ...(sketch.values.billingReview ? [`Keep the monthly rate. ${sketch.values.billingReview}`] : []),
    ...(sketch.values.taxReview ? [`Leave tax open. ${sketch.values.taxReview}`] : []),
    ...(sketch.values.taxOff ? [`Do not add ${sketch.values.taxOff}.`] : []),
    "Remove any part the words don't support, and change how many offers there are to match the words. Add what the words ask for that isn't there.",
    "</sketch>",
  ].join("\n");
}

/** The sketcher this install runs: Jev when it is switched on (YESDOC_JEV=1 and a key), answering within 2.5 s, else the rules here. */
export function sketcherFromEnv(env: Record<string, string | undefined>, call?: typeof fetch) {
  return createSketcher({ decide: decideFromEnv(env, call, 2500), log: (said) => console.warn(said) });
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SPOKEN: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };

/** What a draft says, as words and as the numbers a person would hear in it. */
function heardIn(input: DraftInput): { words: string; numbers: Set<number> } {
  const numbers = new Set<number>();
  const words: string[] = [];
  const walk = (value: unknown, key = "") => {
    if (typeof value === "string") words.push(value.toLowerCase());
    else if (typeof value === "number") {
      if (/cents$/i.test(key)) numbers.add(value / 100);
      else if (/^(percent|bps)$/.test(key)) numbers.add(value / 100).add(value);
      else numbers.add(Math.abs(value));
    } else if (Array.isArray(value)) for (const one of value) walk(one, key);
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) if (k !== "id") walk(v, k);
  };
  walk(input);
  if (input.tax?.bpsHundredths) numbers.add((input.tax.bps * 100 + input.tax.bpsHundredths) / 10_000);
  return { words: words.join(" \n "), numbers };
}

/** The things they said, clause by clause, that carry a number or a date and that the draft doesn't hold yet: said back, so nothing they said is dropped without a word. */
export function notYetIn(said: string, input: DraftInput, keptOpen: string[] = [], taxReported = false): string[] {
  const { words, numbers } = heardIn(input);
  const out: string[] = [];
  for (const raw of settleWords(said).text.split(/(?<=[.;!?])\s+/)) {
    const clause = raw.trim().replace(/[.;!?]+$/, "");
    if (!clause || keptOpen.some((one) => clause.toLowerCase().includes(one.toLowerCase().slice(0, 30)))) continue;
    // The tax question already accounts for this rate. Still check any
    // prices, dates or other numbers in the very same sentence.
    const lower = (taxReported ? clause.replace(TAX_RATE, "") : clause).toLowerCase();
    const tokens: number[][] = [];
    // A date: "June 14th", "14 June". Held only if the draft names that month and day.
    let missing = false;
    for (const m of lower.matchAll(new RegExp(String.raw`\b(${MONTHS.join("|")})\s+(\d{1,2})(?:st|nd|rd|th)?\b|\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTHS.join("|")})\b`, "g"))) {
      const month = m[1] ?? m[4]!;
      const day = Number(m[2] ?? m[3]);
      const iso = `-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (!words.includes(iso) && !new RegExp(String.raw`\b${month}\s+${day}\b|\b${day}\s+${month}\b`).test(words)) missing = true;
    }
    const rest = lower.replace(new RegExp(String.raw`\b(${MONTHS.join("|")})\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTHS.join("|")})\b`, "g"), " ");
    for (const m of rest.matchAll(/\$?\s?(\d[\d,]*(?:\.\d+)?)\s*(k\b)?\s*(%|percent|weeks?|months?|years?|days?|hours?)?|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety)\b\s*(weeks?|months?|years?|days?|hours?)?/g)) {
      const value = m[1] !== undefined ? Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1) : SPOKEN[m[4]!]!;
      const unit = (m[3] ?? m[5] ?? "").toLowerCase();
      if (!Number.isFinite(value)) continue;
      const also = /^week/.test(unit) ? [value * 7] : /^month/.test(unit) ? [value * 30] : /^year/.test(unit) ? [value * 12, value * 365] : /^hour/.test(unit) ? [value * 60] : [];
      // A spoken number may be in the draft as a word ("Eight hours of coverage").
      if (m[4] && new RegExp(String.raw`\b${m[4]}\b`).test(words)) continue;
      tokens.push([value, ...also]);
    }
    if (!missing && !tokens.length) continue;
    if (missing || tokens.some((alts) => !alts.some((one) => numbers.has(one) || new RegExp(String.raw`(^|[^\d])${one}([^\d]|$)`).test(words)))) out.push(clause.length > 160 ? `${clause.slice(0, 157)}…` : clause);
  }
  return out;
}
