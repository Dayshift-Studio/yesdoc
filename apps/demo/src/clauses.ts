// The clauses of an agreement, as its reader sees them: where a private
// question can be asked, and what it is then about.
//
// A heading and the part right under it are one clause, so they share one place
// to ask. Later parts under the same heading can each be asked about too, where
// there is room to point at them (a mouse); on a phone the heading stands for
// everything under it.

import type { Doc } from "@yesdoc/core";

import { anchorsOf, wordsAt } from "./notes.ts";

export type Clause = {
  /** The part a question here is about: the heading, when the part sits right under one. */
  at: string;
  /** What to call it. */
  label: string;
  /** The place to ask is drawn beside this part. False: the heading above has it. */
  asks: boolean;
  /** Drawn on a phone too: a heading, or a part no heading introduces. */
  section: boolean;
};

const conditional = (part: Doc["parts"][number]) => "when" in part && Boolean(part.when);

/** Each part's clause, by the part's id. */
export function clausesOf(doc: Doc): Map<string, Clause> {
  const labels = new Map(anchorsOf(doc).map((anchor) => [anchor.id, anchor.label]));
  const out = new Map<string, Clause>();
  let headed = false;
  for (const [i, part] of doc.parts.entries()) {
    const above = doc.parts[i - 1];
    // A part that comes and goes with an answer keeps its own place, so the heading's never points at nothing.
    const under = part.kind !== "heading" && above?.kind === "heading" && !conditional(part);
    if (part.kind === "heading") headed = true;
    const at = under ? above.id : part.id;
    out.set(part.id, { at, label: labels.get(at) ?? "This part", asks: !under, section: part.kind === "heading" || !headed });
  }
  // Count places to ask, not the number of parts. The first paragraph shares
  // its heading's label in the panel, chat prompt and private history.
  const groups = new Map<string, Clause[]>();
  for (const clause of out.values()) {
    if (!clause.asks) continue;
    const group = groups.get(clause.label) ?? [];
    group.push(clause);
    groups.set(clause.label, group);
  }
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((clause, index) => {
      clause.label += ` (${index + 1} of ${group.length})`;
    });
  }
  for (const clause of out.values()) {
    if (!clause.asks) clause.label = out.get(clause.at)!.label;
  }
  return out;
}

/** The clause an id belongs to, whether it names a part, or a line or step inside one. */
export function clauseAt(doc: Doc, id: string | undefined): Clause | undefined {
  const partId = id && anchorsOf(doc).find((anchor) => anchor.id === id)?.partId;
  return partId ? clausesOf(doc).get(partId) : undefined;
}

/** The words a question is about. A heading stands for its whole section, not just its title. */
export function wordsAbout(doc: Doc, id: string): string {
  const start = doc.parts.findIndex((part) => part.id === id);
  if (doc.parts[start]?.kind !== "heading") return wordsAt(doc, id);
  const next = doc.parts.findIndex((part, i) => i > start && part.kind === "heading");
  return doc.parts.slice(start, next < 0 ? undefined : next).map((part) => wordsAt(doc, part.id)).join("\n");
}
