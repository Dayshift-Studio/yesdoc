// What changed between two revisions of a document, as plain sentences. A
// revision is a list of changed parts, not a new file to compare by eye.

import type { Doc, Item, Part } from "./types.ts";
import { stepParts, stepSays } from "./schedule.ts";
import { ladderSays, longDate, termSays } from "./terms.ts";
import { rateSays } from "./tax.ts";
import { whenSays } from "./when.ts";
import { zoneSays } from "./zones.ts";

const capital = (text: string) => text.replace(/^"?(.)/, (m) => m.toUpperCase());

/** One change. `at` is the id of the part or line it is about, or the name
 * of a top-level key such as "title". `say` is a sentence for the reader. */
export type Change = { at: string; change: "added" | "removed" | "changed"; say: string };

/** Currencies written with a dollar sign. Their code follows the amount, except for CAD and USD. */
const DOLLARS = new Set(["AUD", "BBD", "BMD", "BSD", "BZD", "CAD", "FJD", "GYD", "HKD", "JMD", "KYD", "LRD", "NAD", "NZD", "SBD", "SGD", "SRD", "TTD", "TWD", "USD", "XCD"]);
/** Currencies whose own sign says which one it is. */
const SIGNS: Record<string, string> = { EUR: "€", GBP: "£" };
/** Currencies with no smaller unit in use: whole amounts are written without decimals. */
const WHOLE = new Set(["CLP", "ISK", "JPY", "KRW", "PYG", "UGX", "VND", "XAF", "XOF", "XPF"]);

/** "$1,250.50", from hundredths. Every currency gets its own sign or its code, never another's: "€1,250.50", "$1,250.50 AUD", "1,250.50 CHF". */
export function money(cents: number, currency = "CAD"): string {
  const minus = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const amount = WHOLE.has(currency) && abs % 100 === 0 ? whole : `${whole}.${String(abs % 100).padStart(2, "0")}`;
  const own = SIGNS[currency];
  if (own) return `${minus}${own}${amount}`;
  return `${minus}${DOLLARS.has(currency) ? "$" : ""}${amount}${currency === "CAD" || currency === "USD" ? "" : ` ${currency}`}`;
}

const short = (text: string, max = 80) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};
const q = (text: string) => `"${short(text)}"`;
/** The same value, whatever order its keys were written in. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, sorted(v)]))
      : value;
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Only inflect familiar countable units. A custom label (e.g. SMS) is
 * part of the sender's wording. Leave it alone even when it ends in s. */
export function unitWord(qty: number, unit?: string): string {
  if (!unit) return "";
  const base = /^(minute|hour|day|week|month|year|post|room|session|visit|page|seat)s?$/i.exec(unit)?.[1];
  if (!base) return unit;
  return qty === 1 ? base : base + (base === base.toUpperCase() ? "S" : "s");
}

function quantity(item: Item, inflect = true) {
  return `${item.qty}${item.unit ? ` ${inflect ? unitWord(item.qty, item.unit) : item.unit}` : ""}`;
}

function priced(item: Item, currency: string) {
  const each = money(item.unitCents, currency);
  return item.qty === 1 && !item.unit ? each : `${quantity(item)} at ${each} each`;
}

const NAMES: Record<Part["kind"], string> = {
  heading: "heading",
  text: "wording",
  notice: "notice",
  lines: "price list",
  choice: "question",
  field: "question",
  acknowledge: "statement to tick",
  schedule: "schedule",
  ladder: "refund ladder",
  term: "term",
};

const label = (part: Part) =>
  q(part.kind === "choice" || part.kind === "field" ? part.ask : part.kind === "lines" ? (part.title ?? "the price list") : part.kind === "schedule" ? (part.title ?? "the schedule") : part.kind === "ladder" ? (part.title ?? "the refunds") : part.kind === "term" ? (part.title ?? "the term") : part.text);

function itemChanges(before: Item, after: Item, currency: string, out: Change[]) {
  const say = (text: string) => out.push({ at: after.id, change: "changed", say: text });
  const name = q(after.text);
  if (before.text !== after.text) say(`${q(before.text)} now reads ${name}.`);
  if (before.unitCents !== after.unitCents) say(`${name} is now ${money(after.unitCents, currency)}${after.qty === 1 && !after.unit ? "" : " each"}, was ${money(before.unitCents, currency)}.`);
  if (before.qty !== after.qty || (before.unit ?? "") !== (after.unit ?? ""))
    say(`${name} is now ${quantity(after, before.qty !== after.qty)}, was ${quantity(before, before.qty !== after.qty)}.`);
  const kind = (item: Item) => item.kind ?? "fixed";
  if (kind(before) !== kind(after) || (before.group ?? "") !== (after.group ?? ""))
    say(
      kind(after) === "optional"
        ? `${name} is now optional.`
        : kind(after) === "choice"
          ? `${name} is now one of the choices for ${after.group}.`
          : `${name} is now always included.`,
    );
  else if (Boolean(before.on) !== Boolean(after.on) && kind(after) !== "fixed") say(`${name} now starts ${after.on ? "picked" : "not picked"}.`);
  if (!same(before.features ?? [], after.features ?? [])) say(after.features?.length ? `What ${name} includes changed: ${after.features.join("; ")}.` : `${name} no longer lists what it includes.`);
  if (!same(before.qtyRange, after.qtyRange))
    say(after.qtyRange ? `You can now choose ${after.qtyRange.min} to ${after.qtyRange.max} of ${name}.` : `The quantity of ${name} is now set.`);
}

function partChanges(before: Part, after: Part, out: Change[], doc: Doc) {
  const say = (text: string) => out.push({ at: after.id, change: "changed", say: text });
  if (before.kind !== after.kind) return say(`A ${NAMES[before.kind]} was replaced by a ${NAMES[after.kind]}: ${label(after)}.`);
  const was = "when" in before ? before.when : undefined;
  const now = "when" in after ? after.when : undefined;
  if (!same(was, now)) say(now ? `${capital(label(after))} now shows ${whenSays(now, doc)}.` : `${capital(label(after))} now always shows.`);
  switch (after.kind) {
    case "heading":
      if ((before as typeof after).text !== after.text) say(`The heading ${q((before as typeof after).text)} is now ${q(after.text)}.`);
      break;
    case "text":
    case "notice":
    case "acknowledge":
      if ((before as typeof after).text !== after.text)
        say(`${after.kind === "text" ? "This wording" : after.kind === "notice" ? "This notice" : "This statement to tick"} changed: ${q(after.text)}`);
      break;
    case "lines":
      if (((before as typeof after).title ?? "") !== (after.title ?? "") && after.title) say(`A price list is now titled ${q(after.title)}.`);
      break;
    case "choice": {
      const was = before as typeof after;
      if (was.ask !== after.ask) say(`The question ${q(was.ask)} now reads ${q(after.ask)}.`);
      const old = new Map(was.options.map((o) => [o.id, o.text]));
      const now = new Map(after.options.map((o) => [o.id, o.text]));
      for (const o of after.options) {
        if (!old.has(o.id)) say(`${q(after.ask)} has a new answer: ${q(o.text)}.`);
        else if (old.get(o.id) !== o.text) say(`An answer to ${q(after.ask)} now reads ${q(o.text)}.`);
      }
      for (const o of was.options) if (!now.has(o.id)) say(`${q(after.ask)} no longer offers ${q(o.text)}.`);
      if ((was.picked ?? "") !== (after.picked ?? "") && after.picked) say(`${q(after.ask)} now starts on ${q(now.get(after.picked) ?? after.picked)}.`);
      break;
    }
    case "schedule": {
      const was = before as typeof after;
      if ((was.title ?? "") !== (after.title ?? "") && after.title) say(`A schedule is now titled ${q(after.title)}.`);
      const old = new Map(was.steps.map((step) => [step.id, step]));
      const now = new Set(after.steps.map((step) => step.id));
      for (const step of after.steps) {
        const prior = old.get(step.id);
        if (!prior) say(`New step in the schedule: ${stepSays(step, doc.currency)}.`);
        else if (!same(prior, step)) {
          // Say only what moved, so a new amount doesn't read as a new date too.
          const [then, next] = [stepParts(prior, doc.currency), stepParts(step, doc.currency)];
          const name = q(step.text);
          if (prior.text !== step.text) say(`${q(prior.text)} in the schedule now reads ${name}.`);
          if (then.pay !== next.pay) say(next.pay ? `${name} is now ${next.pay}${then.pay ? `, was ${then.pay}` : ""}.` : `${name} no longer has a payment.`);
          if (then.due !== next.due) say(next.due ? `${name} is now due ${next.due}${then.due ? `, was ${then.due}` : ""}.` : `${name} no longer has a date.`);
        }
      }
      for (const step of was.steps) if (!now.has(step.id)) say(`Removed from the schedule: ${q(step.text)}.`);
      break;
    }
    case "ladder": {
      const was = before as typeof after;
      if ((was.title ?? "") !== (after.title ?? "") && after.title) say(`The refunds are now titled ${q(after.title)}.`);
      if (!same(was.rungs, after.rungs)) say(`Refunds are now: ${ladderSays(after)}. They were: ${ladderSays(was)}.`);
      if ((was.from ?? "") !== (after.from ?? "")) say(`The refunds now count back from a different date.`);
      break;
    }
    case "term": {
      const was = before as typeof after;
      if ((was.title ?? "") !== (after.title ?? "") && after.title) say(`The term is now titled ${q(after.title)}.`);
      const { title: _a, when: _w, ...oldRest } = was;
      const { title: _b, when: _v, ...newRest } = after;
      if (!same(oldRest, newRest)) say(`The term is now: ${termSays(after)} It was: ${termSays(was)}`);
      break;
    }
    case "field": {
      const was = before as typeof after;
      if (was.ask !== after.ask) say(`The question ${q(was.ask)} now reads ${q(after.ask)}.`);
      if ((was.required !== false) !== (after.required !== false)) say(`${q(after.ask)} is now ${after.required !== false ? "needed" : "optional"}.`);
      const { ask: _a, required: _r, when: _w, ...oldRest } = was;
      const { ask: _b, required: _s, when: _v, ...newRest } = after;
      if (!same(oldRest, newRest)) say(`What you can enter for ${q(after.ask)} changed.`);
      break;
    }
  }
}

/** The changes from `before` to `after`, in the order the reader meets them:
 * the document's own details, then each part top to bottom, then what was
 * taken out. Both must already have passed `check`. An empty list means the
 * two read the same. Moving a part without changing it is not listed. */
export function changes(before: Doc, after: Doc): Change[] {
  const out: Change[] = [];
  const top = (at: string, text: string) => out.push({ at, change: "changed", say: text });
  if (before.title !== after.title) top("title", `The title is now ${q(after.title)}, was ${q(before.title)}.`);
  if (before.date !== after.date) top("date", `The date is now ${longDate(after.date)}, was ${longDate(before.date)}.`);
  if (!same(before.from, after.from)) top("from", `The details of ${after.from.name} changed.`);
  if (!same(before.to, after.to)) top("to", before.to.name !== after.to.name ? `It is now for ${after.to.name}, was for ${before.to.name}.` : `The details of ${after.to.name} changed.`);
  if (before.currency !== after.currency) top("currency", `Prices are now in ${after.currency}, were in ${before.currency}.`);
  if (!same(before.tax, after.tax)) {
    const name = after.tax?.label ?? before.tax?.label ?? "Tax";
    top("tax", after.tax ? `${name} is now ${rateSays(after.tax)}${before.tax ? `, was ${rateSays(before.tax)}` : ""}.` : `${name} is no longer added.`);
  }
  if (!same(before.signers, after.signers)) top("signers", "Who signs changed.");
  if (!same(before.cc ?? [], after.cc ?? [])) top("cc", "Who receives a copy changed.");
  if (before.expiresAt !== after.expiresAt) top("expiresAt", after.expiresAt ? `The signing deadline is now ${after.expiresAt}.` : "The signing deadline was removed.");
  if (before.timeZone !== after.timeZone) top("timeZone", after.timeZone ? `Dates are now counted in ${zoneSays(after.timeZone)}.` : "The time zone for dates was removed.");
  if (before.form?.pdf !== after.form?.pdf) top("form", after.form ? (before.form ? "The form is a different file." : "It is now signed on an uploaded form.") : "It is no longer signed on an uploaded form.");
  else {
    if (!same(before.form?.places, after.form?.places)) top("form", "Where people sign on the form changed.");
    if (!same(before.form?.fills ?? [], after.form?.fills ?? [])) top("form", "What the sender filled in on the form changed.");
  }

  const itemsOf = (doc: Doc) => new Map(doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : [])).map((item) => [item.id, item]));
  const oldItems = itemsOf(before);
  const newItems = itemsOf(after);
  const oldParts = new Map(before.parts.map((part) => [part.id, part]));
  const newParts = new Map(after.parts.map((part) => [part.id, part]));

  for (const part of after.parts) {
    const was = oldParts.get(part.id);
    if (!was) {
      // A new price list is told line by line below.
      if (part.kind !== "lines") out.push({ at: part.id, change: "added", say: `New ${NAMES[part.kind]}: ${label(part)}${part.kind === "text" || part.kind === "notice" ? "" : "."}` });
    } else partChanges(was, part, out, after);
    if (part.kind !== "lines") continue;
    for (const item of part.items) {
      const old = oldItems.get(item.id);
      if (!old) out.push({ at: item.id, change: "added", say: `Added: ${q(item.text)}, ${priced(item, after.currency)}${(item.kind ?? "fixed") === "optional" ? ", optional" : ""}.` });
      else itemChanges(old, item, after.currency, out);
    }
  }
  for (const part of before.parts) {
    if (part.kind === "lines") {
      for (const item of part.items) if (!newItems.has(item.id)) out.push({ at: item.id, change: "removed", say: `Removed: ${q(item.text)}, ${priced(item, before.currency)}.` });
    } else if (!newParts.has(part.id)) out.push({ at: part.id, change: "removed", say: `Removed ${NAMES[part.kind]}: ${label(part)}${part.kind === "text" || part.kind === "notice" ? "" : "."}` });
  }
  return out;
}
