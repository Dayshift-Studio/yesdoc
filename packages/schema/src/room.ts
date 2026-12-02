// The room a sender leaves the reader: lines they may tick on or off, one
// line of a group to pick, a quantity within a range, an answer to a
// question. A change the reader wants that stays inside that room is not
// something to ask for; it is an answer, and the page can show it at once.
// Anything outside it is a request the sender has to agree to.

import { changes, type Change } from "./changes.ts";
import type { Answers, Doc, Item } from "./types.ts";

export type Room =
  /** The wanted document is this one with these answers. Nothing to ask. */
  | { fits: true; answers: Answers }
  /** Only the sender can make these changes. `answers` holds the part that fits. */
  | { fits: false; answers: Answers; outside: Change[] };

/** Splits the change from `doc` to `wanted` into what the reader may answer
 * themselves and what only the sender can change. */
export function room(doc: Doc, wanted: Doc): Room {
  const answers: Required<Pick<Answers, "on" | "group" | "qty" | "choice">> = { on: {}, group: {}, qty: {}, choice: {} };
  const was = new Map<string, Item>(doc.parts.flatMap((part) => (part.kind === "lines" ? part.items.map((item) => [item.id, item] as const) : [])));
  const asked = new Map<string, Doc["parts"][number]>(doc.parts.map((part) => [part.id, part]));
  // The wanted document with every answerable value put back as the sender
  // wrote it. What is still different afterwards is outside the room.
  const rest: Doc = structuredClone(wanted);
  const picked = new Map<string, string>();
  for (const part of rest.parts) {
    if (part.kind === "lines")
      for (const item of part.items) {
        const before = was.get(item.id);
        if (!before) continue;
        const kind = item.kind ?? "fixed";
        if (kind !== (before.kind ?? "fixed") || (item.group ?? "") !== (before.group ?? "")) continue;
        if (kind === "optional" && Boolean(item.on) !== Boolean(before.on)) {
          answers.on[item.id] = Boolean(item.on);
          setOn(item, before.on);
        }
        if (kind === "choice" && item.group) {
          if (item.on) picked.set(item.group, item.id);
          setOn(item, before.on);
        }
        const range = before.qtyRange;
        if (range && item.qty !== before.qty && Number.isInteger(item.qty) && item.qty >= range.min && item.qty <= range.max && sameRange(item.qtyRange, range)) {
          answers.qty[item.id] = item.qty;
          item.qty = before.qty;
        }
      }
    else if (part.kind === "choice") {
      const before = asked.get(part.id);
      if (before?.kind !== "choice" || part.picked === undefined || part.picked === before.picked) continue;
      if (before.options.some((option) => option.id === part.picked)) {
        answers.choice[part.id] = part.picked;
        if (before.picked === undefined) delete part.picked;
        else part.picked = before.picked;
      }
    }
  }
  // A group counts as answered only if the wanted document picks one of its lines.
  for (const [group, id] of picked) {
    const startedOn = [...was.values()].find((item) => item.group === group && item.on);
    if (startedOn?.id !== id) answers.group[group] = id;
  }
  const outside = changes(doc, rest);
  const kept = trim(answers);
  return outside.length ? { fits: false, answers: kept, outside } : { fits: true, answers: kept };
}

function setOn(item: Item, on: boolean | undefined) {
  if (on === undefined) delete item.on;
  else item.on = on;
}

const sameRange = (a: Item["qtyRange"], b: Item["qtyRange"]) => a?.min === b?.min && a?.max === b?.max;

/** Answers with the empty kinds left out. */
function trim(answers: Answers): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([, v]) => v && Object.keys(v).length)) as Answers;
}
