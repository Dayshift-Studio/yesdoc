// Parts shown only while something above them is picked. A follow-up
// question for one package, a clause that applies only if the reader wants
// an open house: the document stays one document, and the page and the
// printout show the parts that apply to the answers given.

import type { Answers, Doc, Item, When } from "./types.ts";

/** A document id or group name can also be an ordinary object property. */
export function answerAt<T>(values: Record<string, T> | undefined, id: string): T | undefined {
  return values && Object.hasOwn(values, id) ? values[id] : undefined;
}

/** Build answers from document ids without reserving any JavaScript names. */
export function emptyAnswers(): Required<Answers> {
  return {
    on: Object.create(null), group: Object.create(null), qty: Object.create(null),
    choice: Object.create(null), field: Object.create(null), ack: Object.create(null),
  };
}

/** Pricing and dependent terms must start on the same choice, even if
 * the group spans sections or the sender didn't mark a starting line. */
export function lineChoices(items: Item[], given?: Answers["group"]): Map<string, string> {
  const chosen = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== "choice" || !item.group) continue;
    if (!chosen.has(item.group) || item.on)
      chosen.set(item.group, answerAt(given, item.group) ?? item.id);
  }
  return chosen;
}

/** The ids of the parts not shown for these answers. `doc` must already
 * have passed `check`, which makes sure a "when" only points above itself. */
export function hidden(doc: Doc, answers: Answers = {}): Set<string> {
  const chosen = lineChoices(doc.parts.flatMap(part => part.kind === "lines" ? part.items : []), answers.group);
  const on = new Map<string, boolean>();
  const picked = new Map<string, string | undefined>();
  const away = new Set<string>();
  for (const part of doc.parts) {
    if (part.kind === "lines") {
      for (const item of part.items) {
        const kind = item.kind ?? "fixed";
        if (kind === "fixed") on.set(item.id, true);
        else if (kind === "optional") on.set(item.id, answerAt(answers.on, item.id) ?? Boolean(item.on));
        else if (item.group) on.set(item.id, chosen.get(item.group) === item.id);
      }
      continue;
    }
    if (part.when && !holds(part.when, on, picked)) {
      away.add(part.id);
      // A question that isn't shown has no answer for the parts below it.
      if (part.kind === "choice") picked.set(part.id, undefined);
      continue;
    }
    if (part.kind === "choice") picked.set(part.id, answerAt(answers.choice, part.id) ?? part.picked);
  }
  return away;
}

function holds(when: When, on: Map<string, boolean>, picked: Map<string, string | undefined>): boolean {
  if ("line" in when) return on.get(when.line) === true;
  return picked.get(when.choice) === when.is;
}

/** "when" in words, for the reader and for "what changed". */
export function whenSays(when: When, doc: Doc): string {
  if ("line" in when) {
    const item = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : [])).find((one) => one.id === when.line);
    return `only if "${item?.text ?? when.line}" is picked`;
  }
  const question = doc.parts.find((part) => part.id === when.choice);
  const answer = question?.kind === "choice" ? question.options.find((option) => option.id === when.is)?.text : undefined;
  return `only if the answer to "${question?.kind === "choice" ? question.ask : when.choice}" is "${answer ?? when.is}"`;
}
