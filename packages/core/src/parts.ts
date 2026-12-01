// A document made of parts (see @yesdoc/schema), frozen for signing. The
// proposal in `model.ts` is one arrangement of parts: `draftToDoc` turns it
// into them, and `freezeDoc` works out the same totals `freeze` does.

import { check, checkAnswers, type Answers, type Doc, type Part } from "@yesdoc/schema";

import { fingerprint } from "./canonical.ts";
import { linesFor, PickError, type Draft, type FrozenLine, type Party, type Picks, type Signer } from "./model.ts";

/** A part as it will be signed: the reader's answers are written in. */
export type FrozenPart =
  | { kind: "heading" | "text" | "notice"; id: string; text: string }
  | { kind: "lines"; id: string; title?: string; lines: FrozenLine[]; left: { id: string; text: string }[] }
  | { kind: "choice"; id: string; ask: string; picked: { id: string; text: string }; left: { id: string; text: string }[] }
  | { kind: "field"; id: string; ask: string; type: "text" | "number" | "date"; value?: string | number }
  | { kind: "acknowledge"; id: string; text: string; ticked: true };

/** One version of a document of parts, as it will be signed. Never changed. */
export type FrozenDoc = {
  yesdoc: 1;
  docId: string;
  n: number;
  title: string;
  from: Party;
  to: Party;
  date: string;
  currency: string;
  parts: FrozenPart[];
  subtotalCents: number;
  taxBps: number;
  taxLabel?: string;
  taxCents: number;
  totalCents: number;
  signers: Signer[];
};

/** Today's proposal as parts: the intro, the lines, the terms, the notices. */
export function draftToDoc(draft: Draft): Doc {
  const taken = new Set(draft.items.map((item) => item.id));
  const fresh = (base: string) => {
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
    taken.add(id);
    return id;
  };
  const parts: Part[] = [];
  if (draft.intro) parts.push({ kind: "text", id: fresh("intro"), text: draft.intro });
  parts.push({ kind: "lines", id: fresh("lines"), items: draft.items });
  if (draft.terms) {
    parts.push({ kind: "heading", id: fresh("terms-heading"), text: "Terms" });
    parts.push({ kind: "text", id: fresh("terms"), text: draft.terms });
  }
  for (const notice of draft.notices ?? []) parts.push({ kind: "notice", id: fresh("notice"), text: notice });
  return {
    yesdoc: 1,
    id: draft.id,
    title: draft.title,
    from: draft.from,
    to: draft.to,
    date: draft.date,
    currency: draft.currency,
    tax: { bps: draft.taxBps, ...(draft.taxLabel ? { label: draft.taxLabel } : {}) },
    parts,
    signers: draft.signers,
  };
}

/** A proposal's picks as answers. */
export function picksToAnswers(picks: Picks = {}): Answers {
  return {
    ...(picks.on ? { on: picks.on } : {}),
    ...(picks.choice ? { group: picks.choice } : {}),
    ...(picks.qty ? { qty: picks.qty } : {}),
  };
}

const first = (problems: { at: string; problem: string }[]) => `${problems[0]!.at}: ${problems[0]!.problem}`;

/** Checks the document and the answers, works out the totals and freezes
 * version `n`. Nothing the page worked out is trusted. Throws a `PickError`
 * that says what to fix, including anything the reader has still to answer. */
export function freezeDoc(doc: Doc, answers: Answers, n: number): { frozen: FrozenDoc; fingerprint: string } {
  const wrong = check(doc);
  if (wrong.length) throw new PickError(first(wrong));
  const unanswered = checkAnswers(doc, answers, { complete: true });
  if (unanswered.length) throw new PickError(first(unanswered));

  // Every line in the document is priced together, by the same rules as a proposal.
  const items = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : []));
  const { kept, left } = linesFor({ items } as Draft, { on: answers.on, choice: answers.group, qty: answers.qty });
  const keptById = new Map(kept.map((line) => [line.id, line]));
  const leftById = new Map(left.map((line) => [line.id, line]));

  const parts = doc.parts.map((part): FrozenPart => {
    switch (part.kind) {
      case "heading":
      case "text":
      case "notice":
        return { kind: part.kind, id: part.id, text: part.text };
      case "lines":
        return {
          kind: "lines",
          id: part.id,
          title: part.title,
          lines: part.items.flatMap((item) => keptById.get(item.id) ?? []),
          left: part.items.flatMap((item) => leftById.get(item.id) ?? []),
        };
      case "choice": {
        const id = answers.choice?.[part.id] ?? part.picked;
        return {
          kind: "choice",
          id: part.id,
          ask: part.ask,
          picked: part.options.find((option) => option.id === id)!,
          left: part.options.filter((option) => option.id !== id),
        };
      }
      case "field": {
        const value = answers.field?.[part.id];
        const blank = value === undefined || (typeof value === "string" && value.trim() === "");
        return { kind: "field", id: part.id, ask: part.ask, type: part.type, value: blank ? undefined : value };
      }
      case "acknowledge":
        return { kind: "acknowledge", id: part.id, text: part.text, ticked: true };
    }
  });

  const subtotalCents = kept.reduce((sum, line) => sum + line.cents, 0);
  const taxBps = doc.tax?.bps ?? 0;
  // Rounded half up to the cent.
  const taxCents = Math.floor((subtotalCents * taxBps + 5000) / 10000);
  const frozen: FrozenDoc = {
    yesdoc: 1,
    docId: doc.id,
    n,
    title: doc.title,
    from: doc.from,
    to: doc.to,
    date: doc.date,
    currency: doc.currency,
    parts,
    subtotalCents,
    taxBps,
    taxLabel: doc.tax?.label,
    taxCents,
    totalCents: subtotalCents + taxCents,
    signers: doc.signers,
  };
  return { frozen, fingerprint: fingerprint(frozen) };
}
