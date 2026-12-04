// A sketch of the agreement while the person is still typing what it is
// for, before they press Enter. A decision model (Jev) answers a handful of
// typed questions about the words so far; code turns the answers into the
// sections the agreement will have. Jev writes no words, so nothing it says
// can end up in the agreement: it only picks among answers we name.
//
// The questions are about how the deal works (does the client pick among
// offers, how is it paid, can they cancel), not which trade it is, so one
// small set covers photographers, renovators, landlords and consultants. The
// kind of work only picks a label.
//
// A number is put in a section only when the words tie it there ("30%
// deposit", "cancel ... 14 days"). Anything else stays an open slot for the
// wording model to fill after Enter, or for the person to say.

import { decideFromEnv, type Answer, type Decide, type Question } from "@yesdoc/core";
import type { Move } from "@yesdoc/schema";

/** The sections a sketch can have, in the order they sit on the page. */
export const SECTIONS = ["offers", "extras", "pay", "cancel", "rights"] as const;
export type SectionKey = (typeof SECTIONS)[number];

/** A section is shown from here, and kept until it drops below `RETIRE`. */
export const SHOW = 0.8;
export const SETTLE = 0.9;
export const RETIRE = 0.45;

export type Offer = { id: string; text: string; cents?: number };
export type Section = {
  key: SectionKey;
  /** How sure the reading is that the words ask for it, 0 to 1. */
  p: number;
  title: string;
  /** The words it was read from, when code can point at them. */
  from?: string;
  offers?: Offer[];
  /** One or more payments, in order; `percent` in whole percent. */
  steps?: { id: string; text: string; percent?: number; rest?: true }[];
  /** A number the words tie to this section, e.g. days of notice. */
  days?: number;
  name?: string;
};

export type Sketch = {
  kind: string;
  /** How the agreement reads in the bar: "Photography", "Renovation". */
  label: string;
  title: string;
  to?: string;
  sections: Section[];
  /** True when the decision model answered; false when the rules here did. */
  read: boolean;
};

const yes = { yes: "the words ask for this, or clearly imply it", no: "nothing in the words points to it, or they say not to" };

/** What Jev is asked each time, all in one call. */
export const QUESTIONS: Record<string, Question> = {
  kind: {
    type: "choice",
    instructions: "What kind of work or deal is the person starting to describe? It only decides a label.",
    options: {
      photography: "photo or video: weddings, events, shoots, editing",
      renovation: "building, trades, repairs, landscaping, work on a home",
      services: "design, software, writing, consulting, a statement of work",
      rental: "renting or leasing a place, room, venue or equipment",
      lessons: "coaching, tutoring, lessons, training, classes",
      care: "pet care, cleaning, childcare, regular visits",
      realestate: "buying or selling property, a listing, buyer agency",
      events: "catering, DJ, venue, planning an event",
      other: "something else, or not clear yet",
    },
  },
  offers: {
    type: "choice",
    instructions: "How is the price set out for the client?",
    options: {
      packages: "the client picks one of several packages, tiers or options",
      single: "one price or quote for the work",
      recurring: "a price per week, month or visit, ongoing",
      unspecified: "the words don't say yet",
    },
  },
  pay: {
    type: "choice",
    instructions: "How is it paid?",
    options: {
      deposit: "a deposit or retainer first, then the rest",
      stages: "in stages or milestones as the work goes",
      upfront: "all of it up front",
      later: "all of it on completion, or invoiced after",
      unspecified: "the words don't say yet",
    },
  },
  extras: { type: "choice", instructions: "Is there an optional extra or add-on the client can choose?", options: yes },
  cancel: { type: "choice", instructions: "Do the words cover cancelling, rescheduling, notice or refunds?", options: yes },
  rights: { type: "choice", instructions: "Do the words cover usage rights, licensing or who owns the work?", options: yes },
};

const LABELS: Record<string, string> = {
  photography: "Photography",
  renovation: "Renovation",
  services: "Services",
  rental: "Rental",
  lessons: "Lessons",
  care: "Care",
  realestate: "Real estate",
  events: "Events",
  other: "Agreement",
};
/** What one of the offers is called in each kind of work. */
const OFFER_WORD: Record<string, string> = { photography: "Package", renovation: "Option", services: "Package", rental: "Option", lessons: "Plan", care: "Plan", realestate: "Option", events: "Package", other: "Option" };

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** The rules used when the decision model isn't there or is slow: plain words, read plainly. */
export function readByRule(text: string): Record<string, Answer> {
  const t = text.toLowerCase();
  const sure = (choice: string): Answer => ({ choice, probability: 0.95 });
  const pick = (ok: boolean, then: string, otherwise: string) => sure(ok ? then : otherwise);
  const kind =
    /photo|video|wedding|shoot|portrait/.test(t) ? "photography"
    : /renovat|kitchen|bathroom|roof|deck|landscap|plumb|electric|contractor|repair/.test(t) ? "renovation"
    : /design|website|software|app\b|consult|copywrit|statement of work|sow\b/.test(t) ? "services"
    : /rent|lease|tenant|venue hire|equipment/.test(t) ? "rental"
    : /coach|lesson|tutor|training|class/.test(t) ? "lessons"
    : /dog|walk|pet|clean|childcare|babysit/.test(t) ? "care"
    : /listing|commission|buyer|seller|realtor|house sale/.test(t) ? "realestate"
    : /cater|dj\b|event|party/.test(t) ? "events"
    : "other";
  const negated = (word: string) => new RegExp(`\\bno ${word}|without (a |an )?${word}|not? (a |an )?${word}`).test(t);
  return {
    kind: sure(kind),
    offers: /packages?|tiers?|options|levels/.test(t) && !negated("packages?") ? sure("packages") : /per (week|month|visit|session)|monthly|weekly|a month|a week/.test(t) ? sure("recurring") : /\$?\d{2,}/.test(t) ? sure("single") : sure("unspecified"),
    pay: /deposit|retainer|down payment/.test(t) && !negated("deposit") ? sure("deposit") : /milestone|stages|instal?lments/.test(t) ? sure("stages") : /up ?front|in full|paid in advance/.test(t) ? sure("upfront") : /on completion|invoice/.test(t) ? sure("later") : sure("unspecified"),
    extras: pick(/extra|add-?on|optional|upgrade/.test(t), "yes", "no"),
    cancel: pick(/cancel|refund|resched|notice/.test(t), "yes", "no"),
    rights: pick(/rights|licen[cs]e|usage|copyright|own(s|ership)? the/.test(t), "yes", "no"),
  };
}

/** Numbers the words tie to a place. Code only reads what is unambiguous; the rest is left open. */
export function factsOf(text: string) {
  const t = text.replace(/\s+/g, " ");
  const lower = t.toLowerCase();
  const money = (raw: string) => {
    const k = /k$/i.test(raw);
    const n = Number(raw.replace(/[$,k]/gi, ""));
    return Number.isFinite(n) ? Math.round(n * (k ? 1000 : 1) * 100) : undefined;
  };
  const countMatch = /\b(two|three|four|five|six|[2-6])\s+(?:\w+\s+)?(?:packages|tiers|options|levels|plans)\b/i.exec(t);
  const count = countMatch ? (NUMBER_WORDS[countMatch[1]!.toLowerCase()] ?? Number(countMatch[1])) : undefined;
  // "from $2,500 to $6,000": the ends of a range of offers.
  const range = /from\s+(\$?\d[\d,]*(?:\.\d\d)?k?)\s+(?:to|-|up to)\s+(\$?\d[\d,]*(?:\.\d\d)?k?)/i.exec(t);
  // Every other amount, in order: a $ sign, or a number of 3+ digits not tied to %, days, hours or a year.
  const amounts = [...t.matchAll(/(\$\s?\d[\d,]*(?:\.\d\d)?k?|\b\d{1,3}(?:,\d{3})+\b|\b\d{3,}k?\b)(?!\s*(%|percent|days?|weeks?|months?|hours?|hrs?|sq|ft|m2|walks?|visits?|sessions?))/gi)]
    .map((m) => ({ at: m.index ?? 0, cents: money(m[1]!.replace(/\s/g, "")) }))
    .filter((m): m is { at: number; cents: number } => m.cents !== undefined && m.cents >= 1000 && !(m.cents >= 190000 && m.cents <= 210000 && /^\d{4}$/.test(String(m.cents / 100))));
  const deposit = /(\d{1,2})\s*(?:%|percent)\s*(?:non-?refundable\s+)?(?:deposit|retainer|down|up ?front)/i.exec(t) ?? /(?:deposit|retainer|down payment)\s*(?:of\s*)?(\d{1,2})\s*(?:%|percent)/i.exec(t);
  const notice = /(?:cancel\w*|refunds?|notice|resched\w*)[^.;]{0,40}?(\d{1,3})\s*days?/i.exec(t) ?? /(\d{1,3})\s*days?'?\s*(?:notice|before)/i.exec(t);
  const weeksNotice = /(\d{1,2}|two|three|four)\s*weeks?'?\s*notice/i.exec(t);
  const extra = /\b(?:an?\s+)?(?:optional\s+)?([a-z][a-z-]{2,20})\s+as\s+an?\s+(?:extra|add-?on|option|upgrade)\b/i.exec(t) ?? /\b(?:optional|add-?on|extra)\s+([a-z][a-z-]{2,20})\b/i.exec(t);
  const STOP = new Set(["the", "a", "an", "my", "our", "their", "his", "her", "this", "that", "them", "him", "it", "each", "every", "per", "up", "half", "full", "two", "three", "four", "one", "all", "free"]);
  const forWho = /\bfor\s+([A-Za-z][a-z'-]+(?:\s+(?:and|&)\s+[A-Za-z][a-z'-]+)?(?:\s+[A-Z][a-z'-]+)?)/.exec(t);
  const who = forWho && !STOP.has(forWho[1]!.split(/\s+/)[0]!.toLowerCase()) ? forWho[1]!.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, "and") : undefined;
  const weeks = weeksNotice ? (NUMBER_WORDS[weeksNotice[1]!.toLowerCase()] ?? Number(weeksNotice[1])) * 7 : undefined;
  return {
    count,
    range: range ? [money(range[1]!), money(range[2]!)].filter((n): n is number => n !== undefined && n >= 1000) : undefined,
    amounts: amounts.map((one) => one.cents),
    depositPercent: deposit ? Number(deposit[1]) : undefined,
    depositFrom: deposit?.[0],
    noticeDays: notice ? Number(notice[1]) : weeks,
    noticeFrom: notice?.[0] ?? weeksNotice?.[0],
    extra: extra && !/^(and|the|for|with|one|two|three)$/i.test(extra[1]!) ? extra[1]!.toLowerCase() : undefined,
    extraFrom: extra?.[0],
    who,
    packagesFrom: countMatch?.[0] ?? range?.[0],
  };
}

const p = (answer: Answer | undefined, ...choices: string[]) => (answer && choices.includes(answer.choice) ? answer.probability : answer ? 1 - answer.probability : 0);
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** What the answers and the numbers make: the sections, each with how sure the reading is. */
export function sketchFrom(text: string, answers: Record<string, Answer>, read: boolean): Sketch {
  const facts = factsOf(text);
  const kind = answers.kind && answers.kind.probability >= 0.5 ? answers.kind.choice : "other";
  const label = LABELS[kind] ?? "Agreement";
  const word = OFFER_WORD[kind] ?? "Option";
  const sections: Section[] = [];

  const offers = answers.offers?.choice;
  if (offers === "packages") {
    // As many as the words say, else as many amounts as they give, else three.
    const amounts = facts.amounts;
    const n = Math.min(6, Math.max(2, facts.count ?? (amounts.length >= 2 ? amounts.length : 3)));
    const prices: (number | undefined)[] = Array.from({ length: n }, () => undefined);
    if (facts.range && facts.range.length === 2) {
      prices[0] = facts.range[0];
      prices[n - 1] = facts.range[1];
    } else if (amounts.length === n) amounts.forEach((cents, i) => (prices[i] = cents));
    sections.push({ key: "offers", p: answers.offers!.probability, title: `${word}s`, from: facts.packagesFrom, offers: prices.map((cents, i) => ({ id: `o${i + 1}`, text: `${word} ${i + 1}`, cents })) });
  } else if (offers === "single" || offers === "recurring") {
    const cents = facts.amounts.length === 1 ? facts.amounts[0] : undefined;
    sections.push({ key: "offers", p: answers.offers!.probability, title: offers === "recurring" ? "Regular price" : "Price", offers: [{ id: "o1", text: offers === "recurring" ? "Each month" : "The work", cents }] });
  }

  if (answers.extras?.choice === "yes") {
    const name = facts.extra ? cap(facts.extra) : undefined;
    sections.push({ key: "extras", p: p(answers.extras, "yes"), title: "Optional extra", from: facts.extraFrom, name, offers: [{ id: "x1", text: name ?? "Add-on" }] });
  }

  const pay = answers.pay?.choice;
  if (pay && pay !== "unspecified") {
    const steps: Section["steps"] =
      pay === "deposit"
        ? [{ id: "deposit", text: "Deposit to hold the date", percent: facts.depositPercent }, { id: "balance", text: "Balance", rest: true }]
        : pay === "stages"
          ? [{ id: "start", text: "To start" }, { id: "mid", text: "Midway" }, { id: "finish", text: "On completion", rest: true }]
          : pay === "upfront"
            ? [{ id: "all", text: "In full, on signing", rest: true }]
            : [{ id: "all", text: "In full, on completion", rest: true }];
    sections.push({ key: "pay", p: answers.pay!.probability, title: "Payments", from: pay === "deposit" ? facts.depositFrom : undefined, steps });
  }

  if (answers.cancel?.choice === "yes") sections.push({ key: "cancel", p: p(answers.cancel, "yes"), title: "Cancelling", from: facts.noticeFrom, days: facts.noticeDays });
  if (answers.rights?.choice === "yes") sections.push({ key: "rights", p: p(answers.rights, "yes"), title: "Usage rights" });

  const title = kind === "other" ? "Agreement" : `${label} agreement`;
  return { kind, label, title, to: facts.who, sections, read };
}

export type Sketcher = { read(text: string): Promise<Sketch> };

/** Reads words into a sketch: with the decision model when there is one and it answers in time, else by rule. */
export function createSketcher(options: { decide?: Decide; log?: (said: string) => void } = {}): Sketcher {
  return {
    async read(text) {
      const words = text.trim().slice(0, 1500);
      if (!words) return { kind: "other", label: "Agreement", title: "Agreement", sections: [], read: false };
      if (options.decide) {
        try {
          const answers = await options.decide({ state: `What the person has typed so far, describing an agreement they want to send:\n${words}`, questions: QUESTIONS });
          if (answers.kind && answers.offers && answers.pay) return sketchFrom(words, answers, true);
        } catch (problem) {
          options.log?.(`The sketch's decision model failed: ${problem instanceof Error ? problem.message : String(problem)}`);
        }
      }
      return sketchFrom(words, readByRule(words), false);
    },
  };
}

/** The moves that put a sketch on an empty draft: the sections it is sure of, with numbers only where the words gave them. */
export function seedMoves(sketch: Sketch, dismissed: string[] = []): Move[] {
  const off = new Set(dismissed);
  const kept = sketch.sections.filter((section) => section.p >= SHOW && !off.has(section.key));
  if (!kept.length) return [];
  const moves: Move[] = [{ op: "set_doc", fields: { title: sketch.title, ...(sketch.to ? { to: { name: sketch.to } } : {}) } }];
  for (const section of kept) {
    if (section.key === "offers") {
      const many = (section.offers?.length ?? 0) > 1;
      moves.push({
        op: "add_part",
        part: {
          kind: "lines",
          id: "offers",
          title: section.title,
          items: (section.offers ?? []).map((offer, i) => ({ id: offer.id, text: offer.text, qty: 1, unitCents: offer.cents ?? 0, ...(many ? { kind: "choice" as const, group: section.title.replace(/s$/, ""), on: i === 0 } : {}) })),
        },
      });
    } else if (section.key === "extras")
      moves.push({ op: "add_part", part: { kind: "lines", id: "extras", title: section.title, items: (section.offers ?? []).map((offer) => ({ id: offer.id, text: offer.text, qty: 1, unitCents: offer.cents ?? 0, kind: "optional" as const })) } });
    else if (section.key === "pay")
      moves.push({
        op: "add_part",
        part: {
          kind: "schedule",
          id: "pay",
          title: section.title,
          steps: (section.steps ?? []).map((step, i) => ({ id: step.id, text: step.text, ...(step.rest ? { rest: true as const } : step.percent ? { percent: step.percent * 100 } : {}), ...(i === 0 ? { due: { afterSigning: 0 } } : {}) })),
        },
      });
    else if (section.key === "cancel")
      moves.push({ op: "add_part", part: { kind: "text", id: "cancel", text: section.days ? `Cancelling: with at least ${section.days} days' notice.` : "Cancelling: the terms go here." } });
    else if (section.key === "rights") moves.push({ op: "add_part", part: { kind: "text", id: "rights", text: "Usage rights: the terms go here." } });
  }
  return moves;
}

/** What the wording model is told about a sketch it is handed on Enter. */
export function sketchNote(sketch: Sketch, ids: string[]) {
  return [
    "<sketch>",
    `Before you were asked, the page was laid out from the person's words as they typed: parts ${ids.join(", ")}. Treat it as a first guess, not as what they said.`,
    "Keep the ids the words support and write their real wording with set moves (texts, features, prices, due dates). Prices of 0 and steps without a share are open: fill them from the words, or ask.",
    "Remove any part the words don't support, and change how many offers there are to match the words. Add what the words ask for that isn't there.",
    "</sketch>",
  ].join("\n");
}

/** The sketcher this install runs: Jev when it is switched on (YESDOC_JEV=1 and a key), answering within 2.5 s, else the rules here. */
export function sketcherFromEnv(env: Record<string, string | undefined>, call?: typeof fetch) {
  return createSketcher({ decide: decideFromEnv(env, call, 2500), log: (said) => console.warn(said) });
}
