// Templates: an agreement the business sends again and again, kept as a
// document of parts with the client left out. Using one fills in the client
// and the template's blanks and gives an ordinary document, which is sent
// like any other.
//
// A blank is written in the wording as `{{property_address}}`. A string that
// is nothing but a number or money blank becomes that number, so a price or
// a quantity on a line can differ per client. Four blanks are built in:
// `{{client.name}}`, `{{client.address}}`, `{{signer.name}}` and `{{date}}`.
//
// A template made from an existing agreement keeps that agreement's text, so
// its wording can be checked against it again after every edit (wording.ts).

import type { DatabaseSync } from "node:sqlite";

import { checkDoc, money, YesdocError, type DocInput, type Party, type Problem } from "@yesdoc/core";

import { BLANK } from "./wording.ts";

export type Blank = {
  id: string;
  /** What the sender is asked, such as "Property address". */
  ask: string;
  /** Money is in whole cents. Without a type, text. */
  type?: "text" | "number" | "date" | "money";
  /** A value that could be given, used to check the template and to show it. */
  example?: string | number;
};

/** A document without `to`, `date`, `signers` and `id`. Its strings may hold blanks. */
export type TemplateBody = Record<string, unknown>;

export type Template = {
  id: string;
  /** The business it belongs to. */
  owner: string;
  name: string;
  body: TemplateBody;
  blanks: Blank[];
  /** The agreement it was made from, as text. */
  source?: { name?: string; text: string };
  /** A draft waits for a person to read it and mark it ready. Only a ready template can be used. */
  status: "draft" | "ready";
  madeBy: "person" | "assistant" | "upload";
  createdAt: string;
  updatedAt: string;
};

/** What is given each time a template is used. */
export type Use = {
  to: Party;
  signer: { name: string; email: string };
  /** YYYY-MM-DD. */
  date: string;
  values?: Record<string, unknown>;
};

export const MAX_TEMPLATES = 200;
export const MAX_BLANKS = 50;
export const MAX_SOURCE = 200_000;

const BLANK_ID = /^[a-z][a-z0-9_]{0,39}$/;
const BUILT_IN = ["client.name", "client.address", "signer.name", "date"];
const TYPES = ["text", "number", "date", "money"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** What a use sets. A template that set them too would be sending to a fixed client. */
const PER_USE = ["id", "to", "date", "signers"];

const blanksIn = (text: string) => [...text.matchAll(BLANK)].map((match) => match[1]!);
const whole = (text: string) => new RegExp(`^${BLANK.source}$`).exec(text.trim())?.[1];

/** Calls `visit` on every string in a value, with a path that says where it is. */
function walk(value: unknown, at: string, visit: (text: string, at: string) => void): void {
  if (typeof value === "string") visit(value, at);
  else if (Array.isArray(value)) for (const [k, item] of value.entries()) walk(item, `${at}[${k}]`, visit);
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(item, at ? `${at}.${key}` : key, visit);
}

/** A copy of a value with every string passed through `change`. */
function map(value: unknown, change: (text: string) => unknown): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => map(item, change));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, map(item, change)]));
  return value;
}

function checkValue(blank: Blank, value: unknown): string | undefined {
  switch (blank.type ?? "text") {
    case "text":
      if (typeof value !== "string" || !value.trim()) return "Give this as text.";
      if (value.length > 2000) return "Keep this to 2000 characters or fewer.";
      if (value.includes("{{")) return "This can't hold {{ itself.";
      return undefined;
    case "number":
      return typeof value === "number" && Number.isSafeInteger(value) ? undefined : "Give this as a whole number.";
    case "money":
      return typeof value === "number" && Number.isSafeInteger(value) ? undefined : "Give this as a whole number of cents, such as 125000 for $1,250.00.";
    case "date":
      return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(value)) ? undefined : "Give this as a date, YYYY-MM-DD.";
  }
}

/** The document a template gives for one client, or everything that stops it. Nothing is sent here. */
export function fill(template: Pick<Template, "body" | "blanks">, use: Use): { input: DocInput } | { problems: Problem[] } {
  const problems: Problem[] = [];
  const values = use.values ?? {};
  for (const blank of template.blanks) {
    if (values[blank.id] === undefined || values[blank.id] === "") problems.push({ at: `values.${blank.id}`, problem: `"${blank.ask}" is not filled in.` });
    else {
      const wrong = checkValue(blank, values[blank.id]);
      if (wrong) problems.push({ at: `values.${blank.id}`, problem: `"${blank.ask}": ${wrong}` });
    }
  }
  for (const id of Object.keys(values))
    if (!template.blanks.some((blank) => blank.id === id)) problems.push({ at: `values.${id}`, problem: `This template has no blank named "${id}".` });
  if (!DATE.test(use.date ?? "")) problems.push({ at: "date", problem: "Give the document's date as YYYY-MM-DD." });

  const currency = typeof template.body.currency === "string" ? template.body.currency : "CAD";
  const builtIn: Record<string, string | undefined> = { "client.name": use.to?.name, "client.address": use.to?.address, "signer.name": use.signer?.name, date: use.date };
  const typeOf = (id: string) => template.blanks.find((blank) => blank.id === id)?.type ?? "text";
  const said = (id: string): string => {
    if (BUILT_IN.includes(id)) return builtIn[id] ?? "";
    const value = values[id];
    return typeOf(id) === "money" && typeof value === "number" ? money(value, currency) : String(value ?? "");
  };
  walk(template.body, "", (text) => {
    for (const id of blanksIn(text))
      if (BUILT_IN.includes(id) && !builtIn[id]?.trim() && !problems.some((p) => p.at === id))
        problems.push({ at: id, problem: `The template's wording uses {{${id}}}, so it must be given.` });
  });
  if (problems.length) return { problems };

  const filled = map(template.body, (text) => {
    // A string that is one number or money blank becomes the number: a price, a quantity.
    const only = whole(text);
    if (only && !BUILT_IN.includes(only) && (typeOf(only) === "number" || typeOf(only) === "money")) return values[only];
    return text.replace(BLANK, (_, id: string) => said(id));
  }) as Record<string, unknown>;
  for (const key of PER_USE) delete filled[key];
  const input = { parts: [], ...filled, to: use.to, date: use.date, signers: [{ id: "s1", name: use.signer?.name, email: use.signer?.email }] } as unknown as DocInput;
  try {
    checkDoc({ ...input, id: "filled" });
  } catch (problem) {
    if (!(problem instanceof YesdocError)) throw problem;
    return { problems: (problem.details.problems as Problem[] | undefined) ?? [{ at: "(document)", problem: problem.message }] };
  }
  return { input };
}

/** What a blank is filled with when a template is checked or shown without a client. */
export function exampleUse(blanks: Blank[], today: string): Use {
  const values: Record<string, unknown> = {};
  for (const blank of blanks) {
    const type = blank.type ?? "text";
    const fallback = type === "text" ? `[${blank.ask}]` : type === "date" ? today : type === "money" ? 100000 : 1;
    values[blank.id] = blank.example !== undefined && !checkValue(blank, blank.example) ? blank.example : fallback;
  }
  return { to: { name: "[Client]", address: "[Client address]" }, signer: { name: "[Signer]", email: "signer@example.com" }, date: today, values };
}

/** Everything wrong with a template, each with where it is and what to do. Empty when it can be kept. */
export function checkTemplate(body: unknown, blanks: unknown, today: string): Problem[] {
  const problems: Problem[] = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return [{ at: "template", problem: "Give the template as one JSON object: a yesdoc document without `to`, `date` and `signers`." }];
  for (const key of PER_USE)
    if (key in body) problems.push({ at: key, problem: `Leave "${key}" out of a template. It is set each time the template is used.` });

  const list: Blank[] = [];
  if (blanks !== undefined && !Array.isArray(blanks)) problems.push({ at: "blanks", problem: "Give the blanks as a list." });
  else if (Array.isArray(blanks) && blanks.length > MAX_BLANKS) problems.push({ at: "blanks", problem: `A template has at most ${MAX_BLANKS} blanks.` });
  else
    for (const [k, value] of ((blanks as unknown[] | undefined) ?? []).entries()) {
      const at = `blanks[${k}]`;
      const blank = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
      if (typeof blank.id !== "string" || !BLANK_ID.test(blank.id)) problems.push({ at, problem: 'A blank\'s "id" is lower-case letters, digits and _, starting with a letter, such as property_address.' });
      else if (list.some((other) => other.id === blank.id)) problems.push({ at, problem: `Two blanks are named "${blank.id}". Use each id once.` });
      else if (typeof blank.ask !== "string" || !blank.ask.trim() || blank.ask.length > 200) problems.push({ at, problem: 'Set "ask" to what the sender is asked, in 200 characters or fewer, such as "Property address".' });
      else if (blank.type !== undefined && !TYPES.includes(blank.type as string)) problems.push({ at, problem: `"type" is one of ${TYPES.join(", ")}.` });
      else {
        const kept = { id: blank.id, ask: blank.ask, ...(blank.type ? { type: blank.type } : {}), ...(blank.example !== undefined ? { example: blank.example } : {}) } as Blank;
        const wrong = kept.example === undefined ? undefined : checkValue(kept, kept.example);
        if (wrong) problems.push({ at: `${at}.example`, problem: wrong });
        else list.push(kept);
      }
    }

  const used = new Set<string>();
  walk(body, "", (text, at) => {
    const names = blanksIn(text);
    for (const id of names) {
      used.add(id);
      if (!BUILT_IN.includes(id) && !list.some((blank) => blank.id === id) && !problems.some((p) => p.at.startsWith("blanks")))
        problems.push({ at, problem: `{{${id}}} is not in the template's blanks. Add it there, or use one of ${BUILT_IN.map((name) => `{{${name}}}`).join(", ")}.` });
    }
    if (text.replace(BLANK, "").includes("{{")) problems.push({ at, problem: "There is a {{ here that is not a blank. Write a blank as {{name}}." });
    // A blank is for wording, a price or a quantity. An id, a kind or an email built from one would change what the document is.
    if (names.length && /(^|\.)(id|kind|group|picked|type|currency|email|yesdoc)$/.test(at)) problems.push({ at, problem: "A blank can't be used here." });
  });
  for (const blank of list) if (!used.has(blank.id)) problems.push({ at: `blanks.${blank.id}`, problem: `The blank "${blank.id}" is not used anywhere in the template. Use it as {{${blank.id}}} or remove it.` });
  if (problems.length) return problems;

  // Filled with examples, it must be a document that could be sent.
  const filled = fill({ body: body as TemplateBody, blanks: list }, exampleUse(list, today));
  return "problems" in filled ? filled.problems : [];
}

/** A template without its parts and source, for a list. */
export type TemplateRow = Pick<Template, "id" | "name" | "status" | "madeBy" | "updatedAt"> & { title: string; blanks: Blank[] };

const rowOf = (template: Template): TemplateRow => ({
  id: template.id,
  name: template.name,
  status: template.status,
  madeBy: template.madeBy,
  updatedAt: template.updatedAt,
  title: typeof template.body.title === "string" ? template.body.title : "",
  blanks: template.blanks,
});

// Every method is one step, so a store that runs each call as one
// transaction (SQLite here, or a hosted database) stays correct.
export interface Templates {
  /** Keeps a new template, unless its business already has `most`. False when it was not kept. */
  add(template: Template, most: number): Promise<boolean>;
  /** Replaces a template its business already has. False when it has none with this id. */
  save(template: Template): Promise<boolean>;
  get(id: string): Promise<Template | undefined>;
  /** One business's templates, the most recently changed first. */
  list(owner: string, limit: number): Promise<TemplateRow[]>;
  /** False when that business has no such template. */
  remove(id: string, owner: string): Promise<boolean>;
}

export function memoryTemplates(): Templates {
  const all = new Map<string, Template>();
  const copy = (template: Template) => structuredClone(template);
  return {
    async add(template, most) {
      if (all.has(template.id) || [...all.values()].filter((kept) => kept.owner === template.owner).length >= most) return false;
      all.set(template.id, copy(template));
      return true;
    },
    async save(template) {
      if (all.get(template.id)?.owner !== template.owner) return false;
      // Deleted and set again, so that the newest of two changed at the same moment lists first.
      all.delete(template.id);
      all.set(template.id, copy(template));
      return true;
    },
    get: async (id) => (all.has(id) ? copy(all.get(id)!) : undefined),
    list: async (owner, limit) =>
      [...all.values()]
        .filter((template) => template.owner === owner)
        .reverse()
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .slice(0, limit)
        .map(rowOf),
    async remove(id, owner) {
      return all.get(id)?.owner === owner && all.delete(id);
    },
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteTemplates(db: DatabaseSync): Templates {
  db.exec("CREATE TABLE IF NOT EXISTS host_templates (id TEXT PRIMARY KEY, owner TEXT NOT NULL, updated_at TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL) STRICT");
  const read = (row: Record<string, unknown> | undefined) => (row ? (JSON.parse(String(row.body)) as Template) : undefined);
  // `seq` orders two templates changed at the same moment: the later change first.
  const next = "(SELECT COALESCE(MAX(seq), 0) + 1 FROM host_templates)";
  return {
    async add(template, most) {
      const done = db
        .prepare(`INSERT OR IGNORE INTO host_templates (id, owner, updated_at, seq, body) SELECT ?, ?, ?, ${next}, ? WHERE (SELECT COUNT(*) FROM host_templates WHERE owner = ?) < ?`)
        .run(template.id, template.owner, template.updatedAt, JSON.stringify(template), template.owner, most);
      return done.changes > 0;
    },
    async save(template) {
      const done = db
        .prepare(`UPDATE host_templates SET updated_at = ?, seq = ${next}, body = ? WHERE id = ? AND owner = ?`)
        .run(template.updatedAt, JSON.stringify(template), template.id, template.owner);
      return done.changes > 0;
    },
    async get(id) {
      return read(db.prepare("SELECT body FROM host_templates WHERE id = ?").get(id));
    },
    async list(owner, limit) {
      return db
        .prepare("SELECT body FROM host_templates WHERE owner = ? ORDER BY updated_at DESC, seq DESC LIMIT ?")
        .all(owner, limit)
        .map((row) => rowOf(read(row)!));
    },
    async remove(id, owner) {
      return db.prepare("DELETE FROM host_templates WHERE id = ? AND owner = ?").run(id, owner).changes > 0;
    },
  };
}
