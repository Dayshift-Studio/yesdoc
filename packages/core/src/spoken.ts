// An agreement said out loud. On a voice call nobody reads the page, so a
// voice agent needs short sentences to say: what an edit changed, what the
// agreement comes to, and the next thing to ask. They are worked out here, by
// code, from the document and the answers, so the numbers a caller hears are
// the ones on the page. The voice agent reads them; it never works them out.

import { answerAt, changes, hidden, type Answers, type Doc, type Item, type Problem } from "@yesdoc/schema";

import { previewDoc } from "./parts.ts";

const NAMED: Record<string, [string, string]> = { USD: ["dollar", "dollars"], CAD: ["dollar", "dollars"], AUD: ["dollar", "dollars"], NZD: ["dollar", "dollars"], EUR: ["euro", "euros"], GBP: ["pound", "pounds"] };

/** "3,800 dollars", "1,140 dollars and 50 cents": money as a voice says it. */
export function spokenMoney(cents: number, currency = "CAD"): string {
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const rest = abs % 100;
  const [one, many] = NAMED[currency] ?? [currency, currency];
  const sign = cents < 0 ? "minus " : "";
  const head = `${sign}${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")} ${whole === 1 ? one : many}`;
  if (!rest) return head;
  const small = currency === "GBP" ? (rest === 1 ? "penny" : "pence") : rest === 1 ? "cent" : "cents";
  return whole ? `${head} and ${rest} ${small}` : `${sign}${rest} ${small}`;
}

/** A written sentence made sayable: no quote marks, money in words. */
export function sayable(text: string, currency = "CAD"): string {
  return text
    .replace(/-?\$(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})(?: [A-Z]{3})?/g, (m, whole: string, cents: string) => spokenMoney((m.startsWith("-") ? -1 : 1) * (Number(whole.replace(/,/g, "")) * 100 + Number(cents)), currency))
    .replace(/["“”]/g, "")
    .replace(/…/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const plain = (text: string) => text.replace(/[.?:!\s]+$/, "");
const lower = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);
const the = (text: string) => (/^(a|an|the|some|any|my|your|\d)\b/i.test(text) ? text : `the ${text}`);
const or = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list.at(-1)}`);

/** What it comes to, in a sentence: the total, and what is due first. */
export function sayTotal(doc: Doc, answers: Answers = {}, options: { hasPayments?: boolean } = {}): string {
  const { shown } = previewDoc(doc, answers);
  if (!doc.parts.some((part) => part.kind === "lines")) return "";
  const total = `That comes to ${spokenMoney(shown.totalCents, doc.currency)}${doc.tax ? `, with ${doc.tax.label ?? "tax"}` : ""}`;
  // A quoted payment is not necessarily outstanding after a payment or refund.
  if (options.hasPayments) return `${total}. Check the payment history on the agreement for the remaining balance.`;
  for (const part of shown.parts) {
    if (part.kind !== "schedule" || part.hidden) continue;
    const first = part.steps.find((step) => step.cents !== undefined && step.cents > 0);
    if (first?.cents !== undefined && first.cents < shown.totalCents) return `${total}, and ${spokenMoney(first.cents, doc.currency)} of it is due ${first.due ? lower(first.due) : "first"}.`;
  }
  return `${total}.`;
}

/** Something the caller still has to decide, as the agent would ask it. */
export type Open = {
  /** The id to answer: a group name, a line id or a part id. */
  at: string;
  /** Which kind of answer settles it, as try_answers takes it. */
  answer: "group" | "on" | "qty" | "choice" | "field";
  /** The question, ready to say. */
  ask: string;
  /** The ids that answer it, for a group or a choice. */
  options?: { id: string; say: string }[];
  /** Answering is optional. */
  optional?: true;
};

function priced(item: Item, currency: string) {
  return `${plain(item.text)}, ${spokenMoney(item.unitCents * item.qty, currency)}`;
}

/** What is still open for the caller, in the order of the page. A pick-one
 * group, an optional line or a quantity counts as open until the caller has
 * said something about it, even where the sender set a starting value, because
 * on a call nobody sees what it starts on. `skipped` are ids the caller chose
 * to pass over. */
export function openItems(doc: Doc, answers: Answers = {}, skipped: string[] = []): Open[] {
  const passed = new Set(skipped);
  const away = hidden(doc, answers);
  const out: Open[] = [];
  const groupsDone = new Set<string>();
  const choices = new Map<string, Item[]>();
  for (const part of doc.parts) if (part.kind === "lines") for (const item of part.items) {
    if (item.kind !== "choice" || !item.group) continue;
    const group = choices.get(item.group) ?? [];
    group.push(item);
    choices.set(item.group, group);
  }
  for (const part of doc.parts) {
    if (away.has(part.id) || passed.has(part.id)) continue;
    if (part.kind === "lines") {
      for (const item of part.items) {
        if (passed.has(item.id)) continue;
        const kind = item.kind ?? "fixed";
        if (kind === "choice" && item.group && !groupsDone.has(item.group)) {
          groupsDone.add(item.group);
          if (answerAt(answers.group, item.group) !== undefined || passed.has(item.group)) continue;
          const lines = choices.get(item.group)!;
          const start = lines.find((one) => one.on);
          out.push({
            at: item.group,
            answer: "group",
            ask: `For ${lower(item.group)}, there's ${or(lines.map((one) => priced(one, doc.currency)))}.${start ? ` It starts on ${plain(start.text).split(":")[0]}.` : ""} Which one?`,
            options: lines.map((one) => ({ id: one.id, say: plain(one.text) })),
          });
        } else if (kind === "optional" && answerAt(answers.on, item.id) === undefined) {
          const each = item.qtyRange ? `${spokenMoney(item.unitCents, doc.currency)} each, from ${item.qtyRange.min} to ${item.qtyRange.max}` : spokenMoney(item.unitCents * item.qty, doc.currency);
          out.push({ at: item.id, answer: "on", ask: `Do you want ${the(lower(plain(item.text)))}, for ${each}?`, optional: true });
        } else if (item.qtyRange && answerAt(answers.qty, item.id) === undefined && (kind === "fixed" || answerAt(answers.on, item.id) === true)) {
          out.push({ at: item.id, answer: "qty", ask: `How many ${item.unit ?? `of ${lower(plain(item.text))}`}? Anywhere from ${item.qtyRange.min} to ${item.qtyRange.max}.`, optional: true });
        }
      }
    } else if (part.kind === "choice" && answerAt(answers.choice, part.id) === undefined) {
      out.push({ at: part.id, answer: "choice", ask: `${plain(part.ask)}: ${or(part.options.map((option) => option.text))}?`, options: part.options.map((option) => ({ id: option.id, say: option.text })) });
    } else if (part.kind === "field") {
      const value = answerAt(answers.field, part.id);
      if (value !== undefined && !(typeof value === "string" && value.trim() === "")) continue;
      out.push({ at: part.id, answer: "field", ask: `${part.ask}${part.required === false ? " You can skip this one." : ""}`, ...(part.required === false ? { optional: true as const } : {}) });
    }
  }
  return out;
}

/** Where the caller is: what it comes to, the next thing to ask, and what is
 * left for them to do on the page themselves. */
export function sayWhere(doc: Doc, answers: Answers = {}, skipped: string[] = [], options: { hasPayments?: boolean } = {}): { say: string; ask?: string; open: Open[]; toTick: number; problems: Problem[] } {
  const { answers: kept, problems } = previewDoc(doc, answers);
  const open = openItems(doc, kept, skipped);
  const away = hidden(doc, kept);
  const toTick = doc.parts.filter((part) => part.kind === "acknowledge" && !away.has(part.id)).length;
  const total = sayTotal(doc, kept, options);
  const ask = open[0] ? sayable(open[0].ask, doc.currency) : undefined;
  const done = open.length
    ? ""
    : `That's everything I need to ask.${toTick ? ` On the page there ${toTick === 1 ? "is one statement" : `are ${toTick} statements`} for you to read and tick yourself, and then you sign there with a code we send you.` : " You sign it on the page, with a code we send you."}`;
  return { say: [total, done].filter(Boolean).join(" "), ...(ask ? { ask } : {}), open, toTick, problems };
}

/** "with Full day, Half day, and a payment schedule": what an agreement has, briefly. */
function contents(doc: Doc): string {
  const names = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items.map((item) => plain(item.text).split(":")[0]!) : []));
  const asks = doc.parts.filter((part) => part.kind === "choice" || part.kind === "field").length;
  const has = [
    ...names.slice(0, 3),
    ...(names.length > 3 ? [`${names.length - 3} more ${names.length === 4 ? "line" : "lines"}`] : []),
    ...(doc.parts.some((part) => part.kind === "schedule") ? ["a payment schedule"] : []),
    ...(doc.parts.some((part) => part.kind === "ladder") ? ["refunds by notice"] : []),
    ...(doc.parts.some((part) => part.kind === "term") ? ["a term"] : []),
    ...(asks ? [`${asks} ${asks === 1 ? "question" : "questions"} for the client`] : []),
  ];
  if (!has.length) return "";
  return `, with ${has.length === 1 ? has[0] : `${has.slice(0, -1).join(", ")} and ${has.at(-1)}`}`;
}

/** What a business's edit changed, for the voice to read back: the changes,
 * a few at most, then what it comes to as it starts. */
export function sayBuilt(before: Doc, after: Doc, missing: Problem[] = [], revising = false): string {
  const list = changes(before, after);
  const added = list.filter((change) => change.change === "added").length;
  const lines: string[] = [];
  if (list.length > 3 && !before.parts.length) lines.push(`Started ${sayable(after.title, after.currency)}${after.to.name && after.to.name !== "…" && !after.title.includes(after.to.name) ? ` for ${after.to.name}` : ""}${contents(after)}.`);
  else if (list.length > 3) lines.push(added === list.length ? `Added ${added} things.` : `Made ${list.length} changes.`);
  // Wording too long to say is named, not read: the screen shows it.
  else
    lines.push(
      ...list.map((change) => {
        if (!change.say.includes("…")) return sayable(change.say, after.currency);
        const part = after.parts.find((one) => one.id === change.at) as { title?: string; text?: string } | undefined;
        // A heading to name it by: its title, or the words its text opens with ("Cancelling: ...").
        const lead = part?.text?.split(/[:.\n]/)[0]?.trim();
        const title = part?.title ?? (lead && lead.length <= 40 ? lead : undefined);
        return `${change.say.split(":")[0]}${title ? `: ${sayable(title, after.currency)}` : ""}.`;
      }),
    );
  const before$ = previewDoc(before).shown.totalCents;
  const after$ = previewDoc(after).shown.totalCents;
  const schedules = new Set(after.parts.flatMap((part) => (part.kind === "schedule" ? [part.id, ...part.steps.map((step) => step.id)] : [])));
  if (before$ !== after$ || list.length > 3 || list.some((change) => schedules.has(change.at))) {
    // On revisions, the current payment record controls what remains due.
    const total = revising && after.parts.some(p => p.kind === "lines")
      ? `The proposed total is ${spokenMoney(after$, after.currency)}.`
      : sayTotal(after);
    if (total) lines.push(total.replace(/^That comes to/, "As it starts, it comes to"));
  }
  if (missing.length) lines.push(`Still needed: ${lower(sayable(missing[0]!.problem, after.currency))}`);
  return lines.join(" ");
}
