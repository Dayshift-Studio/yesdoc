// The block library: the clauses agreements are made of, written as data.
//
// A block is one way an agreement handles one thing: "a deposit, then the
// balance", "refunds that shrink as the date gets closer", "commercial use as
// a paid upgrade". Each says, in a line, what it is (so a decision model can
// pick it), which numbers it needs (its slots), how it looks while it is only
// a sketch, and which parts it becomes on the page.
//
// Blocks sit in families. A family is one question ("how is it paid?") and
// its blocks are the answers, so a whole agreement is read in one call with
// one question per family. The same library is what the typing sketch picks
// from, what an assistant builds with, and what an uploaded agreement is read
// into: one clause, one block, its slots tied to the words they came from.
//
// A slot nobody gave a number for stays open ("…"). Nothing here makes a
// number up.

import type { Item, Part } from "@yesdoc/schema";
import type { Question } from "./form.ts";

/** Marks a number or words still to be given, in a block's wording. */
export const OPEN = "…";

export type SlotType = "percent" | "cents" | "days" | "months" | "count" | "text";
/** A number or words a block needs. `says` is what it is, for people and for a model reading a clause. */
export type Slot = { id: string; type: SlotType; says: string };

/** A refund step: cancelling at least `before` days ahead gets `percent` back. */
export type Rung = { before?: number; percent?: number };

/** What the words gave for a block's slots, by slot id. Anything missing is open. */
/** An optional extra said with its own price. */
export type Extra = { text: string; cents: number };

/** A piece of the work said with its own price: "three templates at $120 each" is { text: "templates", qty: 3, cents: 12000 }. */
export type Piece = Extra & { qty: number };

export type Values = {
  [slot: string]: number | string | number[] | string[] | Rung[] | Stage[] | Extra[] | Piece[] | undefined;
};

/** A payment step as the words gave it: "a third at rough-in" is { text: "At rough-in", percent: 33.33 }. */
export type Stage = { text: string; percent?: number };

/** What a block knows about the agreement around it: the kind of work, and the id of the date field the client fills in, when there is one. */
export type Context = { kind: string; dateField?: string };

/** How a block is drawn while it is a sketch: a few shapes cover them all. */
export type Look =
  | { look: "offers"; offers: { id: string; text: string; cents?: number; per?: string }[] }
  | { look: "steps"; steps: { id: string; text: string; percent?: number; rest?: true }[] }
  | { look: "rows"; rows: { label: string; value?: string }[] }
  | { look: "ladder"; rungs: Rung[] }
  | { look: "date"; ask: string }
  | { look: "ticks"; items: string[] };

export type Block = {
  /** Unique across the library, such as "deposit" or "refund-ladder". */
  id: string;
  family: string;
  /** What the block is, in a line: the option a decision model picks. */
  says: string;
  /** Its heading on the page. */
  title: string;
  slots: Slot[];
  /** Asked only once the block is picked: each answer, unless "unspecified", fills the slot of the same name. */
  details?: Record<string, Question>;
  look(values: Values, context: Context): Look;
  /** The parts it becomes. The first part's id is the family's key, so the page keeps its place as a sketch turns into parts. */
  parts(values: Values, context: Context): Part[];
};

export type Family = {
  key: string;
  /** The question that picks a block, asked once per reading. */
  ask: string;
  /** The answer that means none of these blocks. */
  none: { id: string; says: string };
  blocks: Block[];
};

const num = (values: Values, slot: string) => (typeof values[slot] === "number" ? (values[slot] as number) : undefined);
const text = (values: Values, slot: string) => (typeof values[slot] === "string" && values[slot] ? (values[slot] as string) : undefined);
const or = (value: number | string | undefined, shown: (v: never) => string = String) => (value === undefined ? OPEN : shown(value as never));
const plural = (n: number | undefined, one: string) => (n === undefined ? `${OPEN} ${one}s` : `${n} ${n === 1 ? one : `${one}s`}`);
const dollars = (cents: number | undefined) => (cents === undefined ? OPEN : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0 })}`);
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** What one of the offers is called in each kind of work. */
const OFFER_WORD: Record<string, string> = { photography: "Package", renovation: "Option", services: "Package", rental: "Option", lessons: "Plan", care: "Plan", realestate: "Option", events: "Package", other: "Option" };
/** The day the work happens, in each kind of work. */
const DAY_WORD: Record<string, string> = { photography: "Date of the shoot", renovation: "Start date", services: "Start date", rental: "Move-in date", lessons: "First session", care: "First visit", realestate: "Closing date", events: "Date of the event", other: "Date" };

const say = (id: string, kind: Part["kind"], words: string): Part => ({ kind, id, text: words }) as Part;
/** The extras said, each with its price: several when the words priced several, else the one slot. */
const extrasOf = (values: Values): { text: string; cents: number | undefined }[] =>
  Array.isArray(values.extras) && values.extras.length && typeof values.extras[0] === "object"
    ? (values.extras as Extra[]).map((one) => ({ text: cap(one.text), cents: one.cents }))
    : [{ text: cap(text(values, "extra") ?? "Add-on"), cents: num(values, "extraPrice") }];
/** The pieces of the work and their prices, or the one price for all of it. */
const piecesOf = (values: Values): { text: string; cents?: number; qty: number }[] =>
  Array.isArray(values.pieces) && values.pieces.length ? (values.pieces as Piece[]).map((one) => ({ ...one, text: cap(one.text) })) : [{ text: "The work", cents: num(values, "price"), qty: 1 }];
const line = (id: string, words: string, cents: number | undefined, more: Partial<Item> = {}): Item => ({ id, text: words, qty: 1, unitCents: cents ?? 0, ...more });

/** Refund steps, highest notice first, as sentences. */
function ladderWords(rungs: Rung[]) {
  const sorted = [...rungs].sort((a, b) => (b.before ?? 1e9) - (a.before ?? 1e9));
  return sorted
    .map((rung) => {
      const back = rung.percent === undefined ? `${OPEN}% refunded` : rung.percent === 0 ? "nothing refunded" : rung.percent === 100 ? "a full refund" : `${rung.percent}% refunded`;
      if (rung.before === 0) return `Later than that: ${back}.`;
      return `${or(rung.before)} days or more before: ${back}.`;
    })
    .join("\n\n");
}

/** The library, family by family, in the order the parts sit on the page. */
export const FAMILIES: Family[] = [
  {
    key: "price",
    ask: "How is the price set out?",
    none: { id: "unspecified", says: "the words don't say yet" },
    blocks: [
      {
        id: "tiers",
        family: "price",
        says: "the client picks one of several packages, tiers or options",
        title: "Packages",
        slots: [
          { id: "count", type: "count", says: "how many packages" },
          { id: "prices", type: "cents", says: "the price of each package, in order" },
        ],
        look(values, context) {
          const word = OFFER_WORD[context.kind] ?? "Option";
          return { look: "offers", offers: tierPrices(values).map((cents, i) => ({ id: `price-${i + 1}`, text: tierName(values, i, word), cents })) };
        },
        parts(values, context) {
          const word = OFFER_WORD[context.kind] ?? "Option";
          return [{ kind: "lines", id: "price", title: `${word}s`, items: tierPrices(values).map((cents, i) => line(`price-${i + 1}`, tierName(values, i, word), cents, { kind: "choice", group: word, on: i === 0 })) }];
        },
      },
      {
        id: "quote",
        family: "price",
        says: "one price or fixed quote for the work",
        title: "Price",
        slots: [{ id: "price", type: "cents", says: "the price for the work" }],
        look: (values) => ({ look: "offers", offers: piecesOf(values).map((one, i) => ({ id: `price-${i + 1}`, text: one.qty > 1 ? `${one.qty} × ${one.text}` : one.text, cents: one.cents === undefined ? undefined : one.cents * one.qty })) }),
        parts: (values) => [{ kind: "lines", id: "price", title: cap(text(values, "heading") ?? "Price"), items: piecesOf(values).map((one, i) => line(`price-${i + 1}`, one.text, one.cents, { qty: one.qty })) }],
      },
      {
        id: "per-unit",
        family: "price",
        says: "a rate per hour, item, room, guest or unit, with how many to be set",
        title: "Rate",
        slots: [
          { id: "rate", type: "cents", says: "the price of one unit" },
          { id: "unit", type: "text", says: "what one unit is: hour, guest, room" },
        ],
        details: { unit: { type: "choice", instructions: "What is the rate per?", options: { hour: "per hour", day: "per day", guest: "per guest or person", item: "per item, piece or unit", room: "per room or space", unspecified: "the words don't say" } } },
        look: (values) => ({ look: "offers", offers: [{ id: "price-1", text: cap(text(values, "unit") ?? "unit") + "s", cents: num(values, "rate"), per: text(values, "unit") ?? "unit" }] }),
        parts: (values) => [{ kind: "lines", id: "price", title: "Rate", items: [line("price-1", cap(text(values, "unit") ?? "unit") + "s", num(values, "rate"), { unit: text(values, "unit") ?? "unit", qtyRange: { min: 1, max: 1000 } })] }],
      },
      {
        id: "recurring",
        family: "price",
        says: "a price per week, month or visit, ongoing, or a monthly retainer",
        title: "Regular price",
        slots: [
          { id: "rate", type: "cents", says: "the price each period" },
          { id: "unit", type: "text", says: "the period: month, week, visit" },
        ],
        details: { unit: { type: "choice", instructions: "How often is the price paid?", options: { month: "each month, or a monthly retainer", week: "each week", visit: "each visit, walk, session or lesson", unspecified: "the words don't say" } } },
        look: (values) => ({ look: "offers", offers: [{ id: "price-1", text: `Each ${text(values, "unit") ?? "month"}`, cents: num(values, "rate"), per: text(values, "unit") ?? "month" }] }),
        parts: (values) => [{ kind: "lines", id: "price", title: "Regular price", items: [line("price-1", `Each ${text(values, "unit") ?? "month"}`, num(values, "rate"), { unit: text(values, "unit") ?? "month", qty: text(values, "unit") === "month" ? num(values, "termMonths") ?? 1 : 1 })] }],
      },
      {
        id: "commission",
        family: "price",
        says: "a percentage of a sale price or of revenue",
        title: "Commission",
        slots: [{ id: "commission", type: "percent", says: "the commission, as a percent" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Commission", value: num(values, "commission") === undefined ? undefined : `${num(values, "commission")}% of the price` }] }),
        parts: (values) => [say("price", "text", `Commission: ${or(num(values, "commission"))}% of the final price, paid at closing.`)],
      },
    ],
  },
  {
    key: "extras",
    ask: "Is there an optional extra or add-on the client can choose?",
    none: { id: "no", says: "nothing in the words points to one" },
    blocks: [
      {
        id: "add-ons",
        family: "extras",
        says: "yes: an optional extra, add-on or upgrade",
        title: "Optional extra",
        slots: [
          { id: "extra", type: "text", says: "what the extra is" },
          { id: "extraPrice", type: "cents", says: "its price" },
        ],
        look: (values) => ({ look: "offers", offers: extrasOf(values).map((one, i) => ({ id: `extras-${i + 1}`, text: one.text, cents: one.cents })) }),
        parts: (values) => {
          const all = extrasOf(values);
          return [{ kind: "lines", id: "extras", title: all.length > 1 ? "Optional extras" : "Optional extra", items: all.map((one, i) => line(`extras-${i + 1}`, one.text, one.cents, { kind: "optional" })) }];
        },
      },
    ],
  },
  {
    key: "pay",
    ask: "How is it paid?",
    none: { id: "unspecified", says: "the words don't say yet" },
    blocks: [
      {
        id: "deposit",
        family: "pay",
        says: "a deposit or retainer first, then the rest",
        title: "Payments",
        slots: [{ id: "deposit", type: "percent", says: "the deposit, as a percent of the total" }],
        look: (values) => ({ look: "steps", steps: [{ id: "pay-deposit", text: "Deposit to hold the date", percent: num(values, "deposit") }, { id: "pay-balance", text: balanceWords(values), rest: true }] }),
        parts: (values, context) => [
          {
            kind: "schedule",
            id: "pay",
            title: "Payments",
            steps: [
              { id: "pay-deposit", text: "Deposit", due: { afterSigning: 0 }, ...(num(values, "deposit") ? { percent: num(values, "deposit")! * 100 } : {}) },
              { id: "pay-balance", text: balanceWords(values), rest: true, ...(num(values, "balanceDays") !== undefined && context.dateField ? { due: { field: context.dateField, days: -num(values, "balanceDays")! } } : {}) },
            ],
          },
        ],
      },
      {
        id: "milestones",
        family: "pay",
        says: "in stages or milestones as the work goes",
        title: "Payments",
        slots: [{ id: "stages", type: "count", says: "how many stages" }],
        look: (values) => ({ look: "steps", steps: stages(values).map(({ id, text, percent, rest }) => ({ id, text, ...(percent !== undefined && !rest ? { percent: Math.round(percent) } : {}), ...(rest ? { rest } : {}) })) }),
        parts: (values) => [
          {
            kind: "schedule",
            id: "pay",
            title: "Payments",
            steps: stages(values).map((step, i) => ({ id: step.id, text: step.text, ...(step.rest ? { rest: true as const } : step.percent !== undefined ? { percent: Math.round(step.percent * 100) } : {}), ...(i === 0 ? { due: { afterSigning: 0 } } : {}) })),
          },
        ],
      },
      {
        id: "upfront",
        family: "pay",
        says: "all of it up front",
        title: "Payment",
        slots: [],
        look: () => ({ look: "steps", steps: [{ id: "pay-all", text: "In full, on signing", rest: true }] }),
        parts: () => [{ kind: "schedule", id: "pay", title: "Payment", steps: [{ id: "pay-all", text: "In full", rest: true, due: { afterSigning: 0 } }] }],
      },
      {
        id: "on-completion",
        family: "pay",
        says: "all on completion or delivery",
        title: "Payment",
        slots: [],
        look: () => ({ look: "steps", steps: [{ id: "pay-all", text: "In full, on completion", rest: true }] }),
        parts: () => [{ kind: "schedule", id: "pay", title: "Payment", steps: [{ id: "pay-all", text: "In full, on completion", rest: true }] }],
      },
      {
        id: "net-terms",
        family: "pay",
        says: "invoiced, due within a number of days (net terms)",
        title: "Invoices",
        slots: [{ id: "netDays", type: "days", says: "days an invoice is due within" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Invoices due", value: num(values, "netDays") === undefined ? undefined : `within ${plural(num(values, "netDays"), "day")}` }] }),
        parts: (values) => [say("pay", "text", `Invoices: sent as the work is done, each due within ${plural(num(values, "netDays"), "day")}.`)],
      },
    ],
  },
  {
    key: "late",
    ask: "Do the words cover late payment, interest or late fees?",
    none: { id: "no", says: "nothing in the words points to it" },
    blocks: [
      {
        id: "late-fee",
        family: "late",
        says: "yes: a late fee or interest on overdue payments",
        title: "Late payments",
        slots: [{ id: "lateFee", type: "percent", says: "the fee or interest, as a percent a month" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Late fee", value: num(values, "lateFee") === undefined ? undefined : `${num(values, "lateFee")}% a month` }] }),
        parts: (values) => [say("late", "text", `Late payments: anything unpaid when due is charged ${or(num(values, "lateFee"))}% a month until it is paid.`)],
      },
    ],
  },
  {
    key: "when",
    ask: "What do the words say about timing?",
    none: { id: "unspecified", says: "nothing about timing yet" },
    blocks: [
      {
        id: "event-date",
        family: "when",
        says: "the work happens on one date: an event, a shoot, a move-in day",
        title: "Date",
        slots: [],
        look: (_values, context) => ({ look: "date", ask: DAY_WORD[context.kind] ?? "Date" }),
        parts: (_values, context) => [{ kind: "field", id: "when", ask: DAY_WORD[context.kind] ?? "Date", type: "date" }],
      },
      {
        id: "delivery",
        family: "when",
        says: "the work is delivered by a deadline or within a time",
        title: "Delivery",
        slots: [{ id: "deliveryDays", type: "days", says: "days from signing to delivery" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Delivered", value: num(values, "deliveryDays") === undefined ? undefined : `within ${plural(num(values, "deliveryDays"), "day")} of signing` }] }),
        parts: (values) => [say("when", "text", `Delivery: within ${plural(num(values, "deliveryDays"), "day")} of signing.`)],
      },
      {
        id: "term",
        family: "when",
        says: "it runs for a period (months, a year, a lease) and may renew",
        title: "Term",
        slots: [
          { id: "termMonths", type: "months", says: "how many months it runs" },
          { id: "renews", type: "text", says: "whether it renews: yes or no" },
        ],
        details: { renews: { type: "choice", instructions: "What happens when the period is over?", options: { yes: "it renews or rolls over until someone ends it", no: "it simply ends", unspecified: "the words don't say" } } },
        look: (values) => ({
          look: "rows",
          rows: [
            { label: "Runs for", value: num(values, "termMonths") === undefined ? undefined : plural(num(values, "termMonths"), "month") },
            { label: "Then", value: text(values, "renews") === "yes" ? (num(values, "renewMonths") ?? num(values, "termMonths")) === 1 ? "month to month until either side ends it" : "renews until either side ends it" : text(values, "renews") === "no" ? "ends" : undefined },
          ],
        }),
        parts: (values) => {
          const months = num(values, "termMonths");
          if (months !== undefined && months >= 1 && months <= 120)
            return [{ kind: "term", id: "when", title: "Term", months, ...(text(values, "renews") === "yes" ? { renews: true, ...(num(values, "renewMonths") !== undefined && num(values, "renewMonths") !== months ? { renewMonths: num(values, "renewMonths") } : {}) } : {}), ...(num(values, "noticeDays") !== undefined ? { noticeDays: num(values, "noticeDays") } : {}) }];
          return [say("when", "text", `Term: ${plural(months, "month")} from signing${text(values, "renews") === "yes" ? ", then it renews month to month until either side ends it" : text(values, "renews") === "no" ? ", then it ends" : `, then ${OPEN}`}.`)];
        },
      },
    ],
  },
  {
    key: "cancel",
    ask: "What do the words say about cancelling?",
    none: { id: "none", says: "nothing about cancelling" },
    blocks: [
      {
        id: "refund-ladder",
        family: "cancel",
        says: "refunds depend on how early the client cancels",
        title: "Cancelling",
        slots: [{ id: "rungs", type: "days", says: "each step: days of notice and the percent refunded" }],
        look: (values) => ({ look: "ladder", rungs: rungsOf(values) }),
        parts: (values, context) => {
          // Every step known: a ladder the page can work dates out for. Any step open: words with the gap shown.
          const rungs = rungsOf(values);
          const known = rungs.every((rung) => rung.before !== undefined && rung.percent !== undefined) && rungs.some((rung) => rung.before === 0);
          if (!known) return [say("cancel", "text", `Cancelling: what is refunded depends on how far ahead you cancel.\n\n${ladderWords(rungs)}`)];
          return [{ kind: "ladder", id: "cancel", title: "Cancelling", ...(context.dateField ? { from: context.dateField } : {}), rungs: rungs.map((rung) => ({ id: `cancel-${rung.before}`, before: rung.before!, percent: rung.percent! })) }];
        },
      },
      {
        id: "notice",
        family: "cancel",
        says: "either side can end it with notice",
        title: "Ending it",
        slots: [{ id: "noticeDays", type: "days", says: "days of notice" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Notice to end", value: num(values, "noticeDays") === undefined ? undefined : plural(num(values, "noticeDays"), "day") }] }),
        parts: (values) => [say("cancel", "text", `Ending it: either side can end this agreement with ${plural(num(values, "noticeDays"), "day")}' written notice. Work done until then is paid for.`)],
      },
      {
        id: "nonrefundable",
        family: "cancel",
        says: "payments or the deposit are not refunded",
        title: "Cancelling",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "Deposit", value: "not refunded" }] }),
        parts: () => [say("cancel", "text", "Cancelling: the deposit holds the date and is not refunded if you cancel.")],
      },
      {
        id: "reschedule",
        family: "cancel",
        says: "the date can be moved",
        title: "Moving the date",
        slots: [{ id: "noticeDays", type: "days", says: "days of notice to move it" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Move the date once", value: num(values, "noticeDays") === undefined ? undefined : `with ${plural(num(values, "noticeDays"), "day")}' notice` }] }),
        parts: (values) => [say("cancel", "text", `Moving the date: you can move it once, free, with at least ${plural(num(values, "noticeDays"), "day")}' notice.`)],
      },
    ],
  },
  {
    key: "rights",
    ask: "What do the words say about who may use or own the work?",
    none: { id: "none", says: "nothing about rights" },
    blocks: [
      {
        id: "personal-use",
        family: "rights",
        says: "the client may use it for personal use only",
        title: "Usage rights",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "You may use it", value: "for personal use" }, { label: "Copyright", value: "stays with us" }] }),
        parts: () => [say("rights", "text", "Usage: you may use the work for personal use, including sharing it with friends and online. We keep the copyright and may show it in our portfolio.")],
      },
      {
        id: "commercial-upgrade",
        family: "rights",
        says: "commercial use, or a licence to use it in business, maybe for a fee",
        title: "Usage rights",
        slots: [{ id: "commercialPrice", type: "cents", says: "the price of commercial use" }],
        look: (values) => ({ look: "offers", offers: [{ id: "rights-personal", text: "Personal use", cents: 0 }, { id: "rights-commercial", text: "Commercial use", cents: num(values, "commercialPrice") }] }),
        parts: (values) => [
          {
            kind: "lines",
            id: "rights",
            title: "Usage rights",
            items: [line("rights-personal", "Personal use", 0, { kind: "choice", group: "Usage", on: true }), line("rights-commercial", "Commercial use", num(values, "commercialPrice"), { kind: "choice", group: "Usage" })],
          },
        ],
      },
      {
        id: "exclusive",
        family: "rights",
        says: "exclusive rights or a buyout",
        title: "Usage rights",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "Rights", value: "yours alone" }] }),
        parts: () => [say("rights", "text", "Rights: once paid in full, you hold the rights to the work exclusively. We won't use or license it elsewhere.")],
      },
      {
        id: "ownership-on-payment",
        family: "rights",
        says: "the client owns the work once paid",
        title: "Ownership",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "You own it", value: "once paid in full" }] }),
        parts: () => [say("rights", "text", "Ownership: the work and its files are yours once it is paid in full.")],
      },
    ],
  },
  {
    key: "client",
    ask: "Must the client provide something: access, materials, information, content?",
    none: { id: "no", says: "nothing in the words points to it" },
    blocks: [
      {
        id: "client-provides",
        family: "client",
        says: "yes: the client provides access, materials, information or content",
        title: "What you provide",
        slots: [{ id: "provides", type: "text", says: "what the client provides" }],
        look: (values) => ({ look: "ticks", items: [text(values, "provides") ? cap(text(values, "provides")!) : "What you provide, and by when"] }),
        parts: (values) => [{ kind: "acknowledge", id: "client", text: `I'll provide ${text(values, "provides") ?? "the access, materials and information the work needs"}, in time for the work.` }],
      },
    ],
  },
  {
    key: "changes",
    ask: "Do the words cover changes to the scope, extra work or change orders?",
    none: { id: "no", says: "nothing in the words points to it" },
    blocks: [
      {
        id: "change-orders",
        family: "changes",
        says: "yes: changes or extra work are agreed in writing first",
        title: "Changes",
        slots: [{ id: "changeRate", type: "cents", says: "the hourly rate for extra work" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Changes", value: "quoted in writing first" }, ...(num(values, "changeRate") ? [{ label: "Extra work", value: `${dollars(num(values, "changeRate"))} an hour` }] : [])] }),
        parts: (values) => [say("changes", "text", `Changes: anything beyond what is set out here is quoted in writing and agreed before it is done${num(values, "changeRate") ? `, at ${dollars(num(values, "changeRate"))} an hour` : ""}.`)],
      },
    ],
  },
  {
    key: "risk",
    ask: "What do the words say about risk?",
    none: { id: "none", says: "nothing about risk" },
    blocks: [
      {
        id: "warranty",
        family: "risk",
        says: "a guarantee or warranty on the work",
        title: "Guarantee",
        slots: [{ id: "warrantyMonths", type: "months", says: "how many months the guarantee lasts" }],
        look: (values) => ({ look: "rows", rows: [{ label: "Guaranteed for", value: num(values, "warrantyMonths") === undefined ? undefined : plural(num(values, "warrantyMonths"), "month") }] }),
        parts: (values) => [say("risk", "text", `Guarantee: the workmanship is guaranteed for ${plural(num(values, "warrantyMonths"), "month")} from completion. Anything that fails in that time from how it was done is fixed at no charge.`)],
      },
      {
        id: "liability-cap",
        family: "risk",
        says: "a limit on liability or damages",
        title: "Liability",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "Liability", value: "limited to the fees paid" }] }),
        parts: () => [say("risk", "text", "Liability: either side's liability under this agreement is limited to the fees paid under it.")],
      },
      {
        id: "insurance",
        family: "risk",
        says: "insurance either side must carry",
        title: "Insurance",
        slots: [],
        look: () => ({ look: "rows", rows: [{ label: "Insurance", value: "carried for the work" }] }),
        parts: () => [say("risk", "text", "Insurance: we carry liability insurance for the work and will show proof on request.")],
      },
    ],
  },
  {
    key: "conditions",
    ask: "Is the deal subject to conditions with deadlines, such as financing, inspection or approval?",
    none: { id: "no", says: "nothing in the words points to it" },
    blocks: [
      {
        id: "conditions",
        family: "conditions",
        says: "yes: subject to conditions with deadlines",
        title: "Conditions",
        slots: [{ id: "conditionDays", type: "days", says: "days to meet the conditions" }],
        look: (values) => ({ look: "rows", rows: ["Financing approved", "Inspection done"].map((label) => ({ label, ...(num(values, "conditionDays") ? { value: `within ${num(values, "conditionDays")} days of acceptance` } : {}) })) }),
        parts: (values) => {
          const days = num(values, "conditionDays");
          return [
            { kind: "field", id: "conditions", ask: "Date the offer is accepted", type: "date" },
            {
              kind: "schedule",
              id: "conditions-dates",
              title: "Conditions",
              steps: [
                { id: "conditions-financing", text: "Financing approved", ...(days ? { due: { field: "conditions", days } } : {}) },
                { id: "conditions-inspection", text: "Inspection done", ...(days ? { due: { field: "conditions", days } } : {}) },
              ],
            },
          ];
        },
      },
    ],
  },
];

function tierPrices(values: Values): (number | undefined)[] {
  const prices = Array.isArray(values.prices) ? (values.prices as (number | undefined)[]) : [];
  const n = Math.min(6, Math.max(2, num(values, "count") ?? (prices.length >= 2 ? prices.length : 3)));
  if (prices.length === n) return prices;
  const out: (number | undefined)[] = Array.from({ length: n }, () => undefined);
  if (prices.length === 2 && values.range === "yes") {
    out[0] = prices[0];
    out[n - 1] = prices[1];
  }
  return out;
}

function stages(values: Values): { id: string; text: string; percent?: number; rest?: true }[] {
  const said = Array.isArray(values.stageList) ? (values.stageList as Stage[]) : [];
  if (said.length >= 2) return said.map((stage, i) => ({ id: `pay-${i + 1}`, text: stage.text, ...(i === said.length - 1 ? { rest: true as const } : stage.percent !== undefined ? { percent: stage.percent } : {}) }));
  const count = Math.min(6, Math.max(2, num(values, "stages") ?? 3));
  const names = count === 2 ? ["To start"] : count === 3 ? ["To start", "Midway"] : Array.from({ length: count - 1 }, (_, i) => (i === 0 ? "To start" : `Stage ${i + 1}`));
  return [...names.map((name, i) => ({ id: `pay-${i + 1}`, text: name })), { id: `pay-${count}`, text: "On completion", rest: true as const }];
}

function rungsOf(values: Values): Rung[] {
  const rungs = Array.isArray(values.rungs) ? (values.rungs as Rung[]).filter((rung) => typeof rung === "object") : [];
  // Nothing said yet: two open steps, never made-up numbers.
  return rungs.length ? rungs : [{}, { before: 0 }];
}

/** An offer's name: the words given for it ("6 hours", "full day"), else Package 1, 2, 3. */
function tierName(values: Values, i: number, word: string) {
  const names = Array.isArray(values.names) ? (values.names as unknown[]) : [];
  const name = typeof names[i] === "string" && names[i] ? (names[i] as string) : undefined;
  return name ? cap(name) : `${word} ${i + 1}`;
}

/** The balance, with when it is due when the words said: "Balance, 7 days before". */
function balanceWords(values: Values) {
  const days = num(values, "balanceDays");
  return days === undefined ? "Balance" : days === 0 ? "Balance, on the day" : `Balance, ${plural(days, "day")} before`;
}

export const BLOCKS: Block[] = FAMILIES.flatMap((family) => family.blocks);
export const blockById = (id: string) => BLOCKS.find((block) => block.id === id);
export const familyOf = (key: string) => FAMILIES.find((family) => family.key === key);

/** One question per family: its blocks are the answers, by id, plus one for none of them. */
export function familyQuestions(): Record<string, Question> {
  return Object.fromEntries(
    FAMILIES.map((family) => [family.key, { type: "choice" as const, instructions: family.ask, options: { ...Object.fromEntries(family.blocks.map((block) => [block.id, block.says])), [family.none.id]: family.none.says } }]),
  );
}
