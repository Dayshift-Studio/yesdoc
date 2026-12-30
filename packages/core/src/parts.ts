// A document made of parts (see @yesdoc/schema), frozen for signing. The
// proposal in `model.ts` is one arrangement of parts: `draftToDoc` turns it
// into them, and `freezeDoc` works out the same totals `freeze` does.

import { check, checkAnswers, hidden, unhide, settleLadder, settleTerm, taxOn, type Answers, type CopyRecipient, type SettledRung, type SettledStep, type SettledTerm, type Doc, type Form, type Part, type Problem } from "@yesdoc/schema";

import type { StepPayment } from "./obligations.ts";
import { paymentSchedule } from "./payment-schedule.ts";
import { fingerprint } from "./canonical.ts";
import { linesFor, PickError, type Draft, type FrozenLine, type Party, type Picks, type Signer } from "./model.ts";

export type { Answers, Change, CopyRecipient, Doc, Form, Part, Problem } from "@yesdoc/schema";
export { changes, check, dayIn, hidden, settleSchedule, stepSays, whenSays, rateSays, zoneSays } from "@yesdoc/schema";
export type { SettledRung, SettledStep, SettledTerm } from "@yesdoc/schema";
export { ladderSays, refundSays, settleLadder, settleTerm, termSays } from "@yesdoc/schema";
export type { When } from "@yesdoc/schema";

/** A part as it will be signed: the reader's answers are written in. */
export type FrozenPart =
  | { kind: "heading" | "text" | "notice"; id: string; text: string }
  | { kind: "lines"; id: string; title?: string; lines: FrozenLine[]; left: { id: string; text: string }[] }
  | { kind: "choice"; id: string; ask: string; picked: { id: string; text: string }; left: { id: string; text: string }[] }
  | { kind: "field"; id: string; ask: string; type: "text" | "number" | "date"; value?: string | number }
  | { kind: "acknowledge"; id: string; text: string; ticked: true }
  /** Dates and payments as they stood for the answers given. A step due
   * "after signing" has no date here: the version is frozen before it is signed. */
  | { kind: "schedule"; id: string; title?: string; steps: SettledStep[] }
  /** Refunds by notice, each step with the last day it holds when the reader gave the date. */
  | { kind: "ladder"; id: string; title?: string; rungs: SettledRung[] }
  /** How long it runs, with its days as far as they are known before signing. */
  | { kind: "term"; id: string; title?: string; term: SettledTerm };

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
  /** Added to taxBps for a finer rate, such as 14.975%. */
  taxBpsHundredths?: number;
  taxLabel?: string;
  /** The sender's tax registration number (a GST/HST number), when given. */
  taxNumber?: string;
  taxCents: number;
  totalCents: number;
  signers: Signer[];
  /** People who receive the completed sealed copy once everyone signs. */
  cc?: CopyRecipient[];
  /** Optional ISO-8601 timestamp after which the agreement expires. */
  expiresAt?: string;
  timeZone?: string;
  /** The uploaded form this version is signed on, with who signs where. */
  form?: Form;
  /** Set when this version is a change order to a signed version: what it
   * changes, in sentences, so the pages the signer reads say it themselves. */
  change?: ChangeOrder;
  /** The sender's look this version is drawn in (see Doc.brand). */
  brand?: string;
};

/** A change to a signed agreement, as the signer of the change reads it. */
export type ChangeOrder = {
  /** Change order number, from 1. */
  k: number;
  /** The signed version it changes. */
  since: number;
  /** The business's line on why. */
  note: string;
  /** What changed, one sentence each. */
  changes: string[];
  /** The total of the signed version, to set beside the new one. */
  wasTotalCents: number;
  /** A prior agreement without a price has no comparison, even if invoiced. */
  wasUnpriced?: true;
  /** Receipt history up to review. Later payments change the balance, never the signed terms. */
  stepPaymentCount?: number;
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
    tax: { bps: draft.taxBps, ...(draft.taxBpsHundredths ? { bpsHundredths: draft.taxBpsHundredths } : {}), ...(draft.taxLabel ? { label: draft.taxLabel } : {}), ...(draft.taxNumber ? { number: draft.taxNumber } : {}) },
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

/** A part as the live page shows it: like a frozen part, but a choice may
 * still be open and an acknowledgement may not be ticked yet. */
export type ShownPart =
  | Exclude<FrozenPart, { kind: "choice" | "acknowledge" }>
  | { kind: "choice"; id: string; ask: string; picked?: { id: string; text: string }; left: { id: string; text: string }[] }
  | { kind: "acknowledge"; id: string; text: string; ticked: boolean };

/** On the live page a part can be there but not shown, because its "when"
 * doesn't hold for the answers given. A frozen version leaves it out. */
export type ShownDoc = Omit<FrozenDoc, "parts"> & { parts: (ShownPart & { hidden?: true })[] };

const first = (problems: Problem[]) => `${problems[0]!.at}: ${problems[0]!.problem}`;

/** The answers without fields whose question is hidden now. They are not in
 * what is signed, so a date left in one must not set a due date or a term. */
export function visibleAnswers(answers: Answers, away: ReadonlySet<string>): Answers {
  if (!away.size || !answers.field) return answers;
  return { ...answers, field: Object.fromEntries(Object.entries(answers.field).filter(([id]) => !away.has(id))) };
}

/** Writes the answers into the parts and works out the totals. The answers
 * must already have passed `checkAnswers`. */
function settle(doc: Doc, answers: Answers, n: number, payments: readonly StepPayment[]): ShownDoc {
  // Every line in the document is priced together, by the same rules as a proposal.
  const items = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : []));
  const { kept, left } = linesFor({ items } as Draft, { on: answers.on, choice: answers.group, qty: answers.qty });
  const keptById = new Map(kept.map((line) => [line.id, line]));
  const leftById = new Map(left.map((line) => [line.id, line]));

  const subtotalCents = kept.reduce((sum, line) => sum + line.cents, 0);
  const taxCents = taxOn(subtotalCents, doc.tax);
  const totalCents = subtotalCents + taxCents;

  const away = hidden(doc, answers);
  const visible = visibleAnswers(answers, away);
  const parts = doc.parts.map((part): ShownPart & { hidden?: true } => {
    const drawn = draw(part);
    return away.has(part.id) ? { ...drawn, hidden: true } : drawn;
  });
  function draw(part: Doc["parts"][number]): ShownPart {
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
          picked: part.options.find((option) => option.id === id),
          left: part.options.filter((option) => option.id !== id),
        };
      }
      case "field": {
        const value = answers.field?.[part.id];
        const blank = value === undefined || (typeof value === "string" && value.trim() === "");
        return { kind: "field", id: part.id, ask: part.ask, type: part.type, value: blank ? undefined : value };
      }
      case "acknowledge":
        return { kind: "acknowledge", id: part.id, text: part.text, ticked: answers.ack?.[part.id] === true };
      case "schedule":
        return { kind: "schedule", id: part.id, ...(part.title ? { title: part.title } : {}), steps: paymentSchedule(part, doc, totalCents, visible, payments) };
      case "ladder":
        return { kind: "ladder", id: part.id, ...(part.title ? { title: part.title } : {}), rungs: settleLadder(part, doc, visible) };
      case "term":
        return { kind: "term", id: part.id, ...(part.title ? { title: part.title } : {}), term: settleTerm(part, doc, visible) };
    }
  }

  return {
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
    taxBps: doc.tax?.bps ?? 0,
    ...(doc.tax?.bpsHundredths ? { taxBpsHundredths: doc.tax.bpsHundredths } : {}),
    taxLabel: doc.tax?.label,
    ...(doc.tax?.number ? { taxNumber: doc.tax.number } : {}),
    taxCents,
    totalCents,
    signers: doc.signers,
    ...(doc.cc?.length ? { cc: doc.cc } : {}),
    ...(doc.expiresAt ? { expiresAt: doc.expiresAt } : {}),
    ...(doc.timeZone ? { timeZone: doc.timeZone } : {}),
    ...(doc.form ? { form: doc.form } : {}),
    ...(doc.brand ? { brand: doc.brand } : {}),
  };
}

/** What the live page shows for these answers, stored nowhere. An answer the
 * sender did not allow is set aside and listed in `problems`, so one bad
 * field does not lose the rest. `todo` lists what is still to answer before
 * the document can be frozen. `doc` must already have passed `check`. */
export function previewDoc(doc: Doc, answers: Answers = {}, n = 1, payments: readonly StepPayment[] = []): { shown: ShownDoc; answers: Answers; problems: Problem[]; todo: Problem[] } {
  // What a reader typed keeps only what a person can see (see unseen.ts in @yesdoc/schema).
  const typed = answers && typeof answers === "object" ? (answers as Answers).field : undefined;
  if (typed && typeof typed === "object" && !Array.isArray(typed))
    answers = { ...answers, field: Object.fromEntries(Object.entries(typed).map(([id, v]) => [id, typeof v === "string" ? unhide(v) : v])) };
  const problems = checkAnswers(doc, answers);
  const clean: Record<string, Record<string, unknown>> = {};
  if (answers && typeof answers === "object")
    for (const key of ["on", "group", "qty", "choice", "field", "ack"] as const) {
      const given = (answers as Record<string, unknown>)[key];
      if (given && typeof given === "object" && !Array.isArray(given)) clean[key] = { ...(given as Record<string, unknown>) };
    }
  for (const { at } of problems) {
    const dot = at.indexOf(".");
    if (dot < 0) delete clean[at];
    else delete clean[at.slice(0, dot)]?.[at.slice(dot + 1)];
  }
  const kept = clean as Answers;
  return { shown: settle(doc, kept, n, payments), answers: kept, problems, todo: checkAnswers(doc, kept, { complete: true }) };
}

/** Checks the document and the answers, works out the totals and freezes
 * version `n`. Nothing the page worked out is trusted. Throws a `PickError`
 * that says what to fix, including anything the reader has still to answer. */
export function freezeDoc(doc: Doc, answers: Answers, n: number, change?: ChangeOrder, payments: readonly StepPayment[] = []): { frozen: FrozenDoc; fingerprint: string } {
  const wrong = check(doc);
  if (wrong.length) throw new PickError(first(wrong));
  const unanswered = checkAnswers(doc, answers, { complete: true });
  if (unanswered.length) throw new PickError(first(unanswered));
  // Complete answers leave no choice open and no acknowledgement unticked.
  // A part that isn't shown for these answers isn't part of what is signed.
  const shown = settle(doc, answers, n, payments.slice(0, change?.stepPaymentCount));
  if (shown.totalCents < 0) throw new PickError("These choices come to less than zero, so there is nothing to sign. Choose different options, or ask the sender to fix the prices.");
  const frozen = { ...shown, parts: shown.parts.filter((part) => !part.hidden), ...(change ? { change } : {}) } as FrozenDoc;
  return { frozen, fingerprint: fingerprint(frozen) };
}

/** The answers that gave a frozen version, so "change your choices" starts from them. */
export function answersOf(doc: Doc, frozen: FrozenDoc): Answers {
  const answers: Required<Answers> = { on: {}, group: {}, qty: {}, choice: {}, field: {}, ack: {} };
  const byId = new Map(frozen.parts.map((part) => [part.id, part]));
  for (const part of doc.parts) {
    const was = byId.get(part.id);
    if (!was || was.kind !== part.kind) continue;
    if (part.kind === "lines" && was.kind === "lines") {
      const kept = new Map(was.lines.map((line) => [line.id, line]));
      for (const item of part.items) {
        const line = kept.get(item.id);
        if (item.kind === "optional") answers.on[item.id] = Boolean(line);
        if (item.kind === "choice" && item.group && line) answers.group[item.group] = item.id;
        if (item.qtyRange && line) answers.qty[item.id] = line.qty;
      }
    } else if (was.kind === "choice") answers.choice[part.id] = was.picked.id;
    else if (was.kind === "field" && was.value !== undefined) answers.field[part.id] = was.value;
    else if (was.kind === "acknowledge") answers.ack[part.id] = true;
  }
  return answers;
}
