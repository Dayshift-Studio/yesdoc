// Small edits to a document, by id. An assistant building an agreement while
// someone talks to it sends a few moves at a time ("add this part after the
// scope", "make this line $4,200") instead of the whole document again, and
// the page drawing it redraws only what moved.
//
// A draft may be unfinished: moves keep whatever they are given, and
// `draftProblems` says what is still missing. Only a move that can't be
// placed (an id that isn't there, an id used twice) is refused.

import { check } from "./check.ts";
import type { Doc, Item, Part, Problem } from "./types.ts";

/** A document still being written: anything may be missing. */
export type DraftInput = Partial<Omit<Doc, "id" | "parts">> & { parts?: unknown[] };

/** Where a new or moved part or line goes. Without either, at the end. */
export type Place = { after?: string; before?: string };

export type Move =
  /** A new part. Its `id` is yours to choose, short and used once. */
  | ({ op: "add_part"; part: Part } & Place)
  /** A new priced line in a lines part, step in a schedule, or option in a choice. */
  | ({ op: "add_line"; to: string; line: Item } & Place)
  /** Changes some fields of the part, line, schedule step or question option with this id. A field set to null is taken out. */
  | { op: "set"; id: string; fields: Record<string, unknown> }
  /** Takes out the part, line, step or option with this id. */
  | { op: "remove"; id: string }
  /** Moves a part, or a line, step or option within its part. */
  | ({ op: "move"; id: string } & Place)
  /** Sets fields of the document itself: title, from, to, date, currency, tax, signers, timeZone. Null takes a field out. */
  | { op: "set_doc"; fields: Record<string, unknown> };

export const MOVE_OPS = ["add_part", "add_line", "set", "remove", "move", "set_doc"] as const;

const DOC_FIELDS = new Set(["title", "from", "to", "date", "currency", "tax", "signers", "form", "timeZone"]);
type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const idOf = (value: unknown) => (isRec(value) && typeof value.id === "string" ? value.id : undefined);
const copy = <T>(value: T): T => structuredClone(value);

/** The lists inside a part whose entries have ids: a lines part's items, a schedule's steps, a question's options, a ladder's rungs. */
const CHILDREN = ["items", "steps", "options", "rungs"] as const;
type Found = { part: number; list?: (typeof CHILDREN)[number]; line?: number };

/** Every id in the draft (parts, lines, steps and options) with where it is. */
function where(parts: unknown[]) {
  const at = new Map<string, Found>();
  parts.forEach((part, i) => {
    const id = idOf(part);
    if (id) at.set(id, { part: i });
  });
  parts.forEach((part, i) => {
    if (!isRec(part)) return;
    for (const list of CHILDREN)
      if (Array.isArray(part[list]))
        (part[list] as unknown[]).forEach((child, j) => {
          const childId = idOf(child);
          // An option's id only has to be unique within its question, so a part's own id wins.
          if (childId && !at.has(childId)) at.set(childId, { part: i, list, line: j });
        });
  });
  return at;
}

/** The list a found child sits in. */
const listOf = (parts: unknown[], found: Found) => (parts[found.part] as Rec)[found.list!] as unknown[];

function merge(target: Rec, fields: Rec) {
  for (const [key, value] of Object.entries(fields)) {
    if (key === "id" || key === "op") continue;
    if (value === null) delete target[key];
    else target[key] = copy(value);
  }
}

/** Where to put something in a list, from an `after` or `before` id. */
function slot(list: unknown[], place: Place, what: string): number | string {
  if (place.after !== undefined && place.before !== undefined) return `Give "after" or "before" for ${what}, not both.`;
  const anchor = place.after ?? place.before;
  if (anchor === undefined) return list.length;
  const i = list.findIndex((one) => idOf(one) === anchor);
  if (i < 0) return `There is no "${anchor}" to put ${what} ${place.after !== undefined ? "after" : "before"}.`;
  return place.after !== undefined ? i + 1 : i;
}

/** The draft after the moves, and the ids they touched; or why a move was refused. Moves apply in order, all or none. */
export function applyMoves(draft: DraftInput, moves: unknown): { draft: DraftInput; touched: string[] } | { problems: Problem[] } {
  if (!Array.isArray(moves) || moves.length === 0 || moves.length > 100) return { problems: [{ at: "moves", problem: "Give a list of 1 to 100 moves." }] };
  const next = copy(draft) as DraftInput & Rec;
  const parts: unknown[] = Array.isArray(next.parts) ? next.parts : [];
  next.parts = parts;
  const touched = new Set<string>();
  for (const [n, raw] of moves.entries()) {
    const at = `moves[${n}]`;
    const refuse = (problem: string) => ({ problems: [{ at, problem }] });
    if (!isRec(raw) || typeof raw.op !== "string" || !(MOVE_OPS as readonly string[]).includes(raw.op))
      return refuse(`Each move has an "op": one of ${MOVE_OPS.join(", ")}.`);
    const move = raw as Rec;
    const ids = where(parts);
    const place: Place = { ...(typeof move.after === "string" ? { after: move.after } : {}), ...(typeof move.before === "string" ? { before: move.before } : {}) };
    switch (move.op) {
      case "add_part": {
        const part = move.part;
        const id = idOf(part);
        if (!isRec(part) || !id) return refuse(`"part" is a part with its own "id", such as { "kind": "text", "id": "scope", "text": "..." }.`);
        if (ids.has(id)) return refuse(`"${id}" is already used. Give the new part its own id, or "set" the one that is there.`);
        const i = slot(parts, place, `"${id}"`);
        if (typeof i === "string") return refuse(i);
        parts.splice(i, 0, copy(part));
        touched.add(id);
        if (Array.isArray(part.items)) for (const item of part.items) if (idOf(item)) touched.add(idOf(item)!);
        break;
      }
      case "add_line": {
        const to = typeof move.to === "string" ? ids.get(move.to) : undefined;
        const host = to && to.line === undefined ? (parts[to.part] as Rec) : undefined;
        const list = host?.kind === "lines" ? "items" : host?.kind === "schedule" ? "steps" : host?.kind === "choice" ? "options" : host?.kind === "ladder" ? "rungs" : undefined;
        if (!host || !list) return refuse(`"to" is the id of a lines, schedule, choice or ladder part. ${typeof move.to === "string" ? `"${move.to}" isn't one.` : ""}`.trim());
        const id = idOf(move.line);
        if (!isRec(move.line) || !id) return refuse(`"line" has its own "id": a priced line such as { "id": "deck", "text": "Deck", "qty": 1, "unitCents": 420000 }, a schedule step, or a question's option.`);
        if (ids.has(id)) return refuse(`"${id}" is already used. Give it its own id, or "set" the one that is there.`);
        const items = (Array.isArray(host[list]) ? host[list] : (host[list] = [])) as unknown[];
        const i = slot(items, place, `"${id}"`);
        if (typeof i === "string") return refuse(i);
        items.splice(i, 0, copy(move.line));
        touched.add(id);
        break;
      }
      case "set": {
        const id = String(move.id ?? "");
        const found = ids.get(id);
        if (!found) return refuse(`There is no part, line, step or option "${id}".`);
        if (!isRec(move.fields)) return refuse(`"fields" is an object of the fields to change, such as { "unitCents": 420000 }.`);
        if ("id" in move.fields) return refuse(`An id can't be changed. Remove the part and add it again under the new id.`);
        const target = (found.line === undefined ? parts[found.part] : listOf(parts, found)[found.line]) as Rec;
        merge(target, move.fields);
        touched.add(id);
        break;
      }
      case "remove": {
        const id = String(move.id ?? "");
        const found = ids.get(id);
        if (!found) return refuse(`There is no part, line, step or option "${id}".`);
        if (found.line === undefined) parts.splice(found.part, 1);
        else listOf(parts, found).splice(found.line, 1);
        // What was around it is what the reader now sees changed.
        const host = idOf(parts[found.part]);
        if (found.line !== undefined && host) touched.add(host);
        touched.delete(id);
        break;
      }
      case "move": {
        const id = String(move.id ?? "");
        const found = ids.get(id);
        if (!found) return refuse(`There is no part, line, step or option "${id}".`);
        if (place.after === undefined && place.before === undefined) return refuse(`Say where it goes: "after" or "before" an id.`);
        const list = found.line === undefined ? parts : listOf(parts, found);
        const [taken] = list.splice(found.line ?? found.part, 1);
        const i = slot(list, place, `"${id}"`);
        if (typeof i === "string") return refuse(found.line === undefined ? i : `${i} A line, step or option moves within its own part.`);
        list.splice(i, 0, taken);
        touched.add(id);
        break;
      }
      case "set_doc": {
        if (!isRec(move.fields)) return refuse(`"fields" is an object such as { "title": "Kitchen renovation" }.`);
        const wrong = Object.keys(move.fields).filter((key) => !DOC_FIELDS.has(key));
        if (wrong.length) return refuse(`set_doc sets ${[...DOC_FIELDS].join(", ")}. Change parts with "set", "add_part" and "remove". Not: ${wrong.join(", ")}.`);
        merge(next, move.fields);
        // Each signer needs an id that places and answers name them; one left out is made from the name.
        if (Array.isArray(next.signers)) {
          const taken = new Set(next.signers.flatMap((one) => (isRec(one) && typeof one.id === "string" && one.id ? [one.id] : [])));
          next.signers = next.signers.map((one, i) => {
            if (!isRec(one) || (typeof one.id === "string" && one.id)) return one;
            const base = (typeof one.name === "string" ? one.name : "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || (i ? `signer-${i + 1}` : "client");
            let id = base;
            for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
            taken.add(id);
            return { ...one, id };
          });
        }
        touched.add("doc");
        break;
      }
    }
  }
  return { draft: next, touched: [...touched] };
}

/** What a client would read as unfinished: a "…" left where a number or word
 * goes, a lines part where nothing has a price yet, or an optional line at
 * $0.00. A draft with any of these is not ready to propose. */
function gapsIn(parts: unknown[]): Problem[] {
  const out: Problem[] = [];
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : isRec(value) ? Object.values(value).flatMap(strings) : [];
  for (const part of parts) {
    if (!isRec(part)) continue;
    const id = idOf(part) ?? "a part";
    if (strings(part).some((text) => text.includes("…"))) out.push({ at: id, problem: `Has a gap ("…") still to fill in. Set the missing number or words.` });
    if (part.kind !== "lines" || !Array.isArray(part.items)) continue;
    const items = part.items.filter(isRec);
    if (items.length && items.every((item) => item.unitCents === 0)) out.push({ at: id, problem: "Nothing here has a price yet: every line is $0.00. Set each line's unitCents." });
    else for (const item of items) if (item.kind === "optional" && item.unitCents === 0) out.push({ at: String(item.id ?? id), problem: "An optional line at $0.00 changes nothing for the client. Set its unitCents, or make it a part of the text." });
  }
  return out;
}

/** The draft filled out enough to draw, with what is still missing. A
 * missing date is not: it takes `defaults.date`. Parts
 * that are wrong are left out of what is drawn and named in the problems,
 * with the part's id in place of its position. */
export function draftShape(draft: DraftInput, defaults: { date: string; id?: string }): { doc: Doc; problems: Problem[]; left: string[] } {
  const parts = Array.isArray(draft.parts) ? draft.parts : [];
  const name = (i: number) => idOf(parts[i]) ?? `part ${i + 1}`;
  const label = (at: string) => at.replace(/^parts\[(\d+)\]/, (_, i: string) => name(Number(i)));
  const asked = { yesdoc: 1 as const, id: defaults.id ?? "draft", ...draft, parts };
  // A missing top-level field is named by the field, so it reads like the rest.
  const problems = check(asked).map((p) => {
    const gone = p.at === "(document)" ? /missing "(\w+)"/.exec(p.problem)?.[1] : undefined;
    return { at: gone ?? label(p.at), problem: p.problem };
  });
  // What a person reading it would still see missing, before the finer points.
  const missing: Problem[] = [];
  if (!draft.title) missing.push({ at: "title", problem: "No title yet." });
  if (!isRec(draft.from) || !draft.from.name) missing.push({ at: "from", problem: "Who it is from isn't set yet." });
  if (!isRec(draft.to) || !draft.to.name) missing.push({ at: "to", problem: "Who it is for isn't set yet." });
  if (!Array.isArray(draft.signers) || draft.signers.length === 0) missing.push({ at: "signers", problem: "Nobody signs it yet: add signers with a name and email." });
  if (parts.length === 0) missing.push({ at: "parts", problem: "There are no parts yet." });
  const covered = new Set(missing.map((p) => p.at));
  // Without a date of its own, it takes the default (the day it is proposed).
  if (!draft.date) covered.add("date");
  const all = [...missing, ...problems.filter((p) => !covered.has(p.at.split(/[.[]/)[0]!)), ...gapsIn(parts)];

  // To draw it: placeholders where something is missing, and only the parts that check.
  const filled: Rec = {
    yesdoc: 1,
    id: defaults.id ?? "draft",
    title: draft.title || "Untitled agreement",
    from: isRec(draft.from) && draft.from.name ? draft.from : { name: "…" },
    to: isRec(draft.to) && draft.to.name ? draft.to : { name: "…" },
    date: draft.date ?? defaults.date,
    currency: draft.currency ?? "CAD",
    ...(draft.tax ? { tax: draft.tax } : {}),
    signers: Array.isArray(draft.signers) && draft.signers.length ? draft.signers : [{ id: "signer", name: "…", email: "signer@example.com" }],
    parts,
  };
  // Top-level fields that don't check fall back to placeholders.
  for (const p of check(filled)) {
    const key = p.at.split(/[.[]/)[0]!;
    if (key === "title") filled.title = "Untitled agreement";
    else if (key === "from" || key === "to") filled[key] = { name: "…" };
    else if (key === "date") filled.date = defaults.date;
    else if (key === "currency") filled.currency = "CAD";
    else if (key === "tax") delete filled.tax;
    else if (key === "signers") filled.signers = [{ id: "signer", name: "…", email: "signer@example.com" }];
  }
  // Leave out wrong parts, again until what is left checks (a part may lean on one that was left out).
  let kept = parts;
  const left: string[] = [];
  for (let round = 0; round < 20; round++) {
    const wrong = new Set(check({ ...filled, parts: kept.length ? kept : [{ kind: "heading", id: "_empty", text: "Nothing here yet" }] }).flatMap((p) => {
      const m = /^parts\[(\d+)\]/.exec(p.at);
      return m ? [Number(m[1])] : [];
    }));
    if (!wrong.size) break;
    left.push(...[...wrong].map((i) => idOf(kept[i]) ?? `part ${i + 1}`));
    kept = kept.filter((_, i) => !wrong.has(i));
  }
  if (!kept.length) kept = [];
  return { doc: { ...(filled as unknown as Doc), parts: kept as Part[] }, problems: all, left };
}
