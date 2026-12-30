// "Your usual": the kinds of agreement a business sends again and again,
// learned from what it sends. Nobody saves a template. After two agreements
// that read alike (the same parts, mostly the same wording), YesDoc treats
// them as one kind and starts the next from it, with the client, the date and
// anything that was only ever theirs left out.
//
// What the usual says is decided by the most recent sends: a part, line or
// wording is in it when most of the last three have it. So a clause changed
// once for one client doesn't stick, and a clause changed twice does. A person
// can rename a usual, forget it, or open it as a draft and change it: those
// changes count as two sends, so they hold until two later sends say otherwise.
//
// Learning is worked out from the sent agreements each time it is asked for;
// only the person's own choices (a name, forget, a tweak draft) are kept.

import type { DatabaseSync } from "node:sqlite";

import { money, type Doc, type DraftInput, type Form, type Part } from "@yesdoc/schema";
import { inList } from "./html.ts";

export type Sent = { docId: string; doc: Doc };

/** What the person chose about one usual. Kept per business, one record per usual. */
export type UsualPref = {
  /** The usual's key: the id of the first agreement of the kind. */
  key: string;
  name?: string;
  forgotten?: boolean;
  /** A draft the person opened to change the usual: as it reads now, it counts as two sends. */
  draftId?: string;
  /** When they chose it (YYYY-MM-DD or an ISO time). */
  at: string;
};

export interface UsualPrefs {
  list(owner: string): Promise<UsualPref[]>;
  /** Puts one usual's record in place of what was there, in one step. */
  set(owner: string, pref: UsualPref): Promise<void>;
}

export type Usual = {
  key: string;
  name: string;
  /** How many agreements of this kind were sent. */
  count: number;
  /** The newest of them. */
  lastDocId: string;
  lastTo: string;
  /** What a new one starts as: no client, date or signers. Where the last client's name was, a marker (see `startFrom`). */
  input: DraftInput;
  /** What it picked up from later sends, said for people. */
  learned: string[];
  /** What a new one still needs. */
  fill: string[];
  /** It was changed by hand. */
  tweaked: boolean;
  /** Words every title of its kind had, to find it by. */
  shared: Set<string>;
  /** Signed on an uploaded form: the form, its places as most recent sends had them, and who signs, by the ids its places name. */
  form?: { pdf: string; name?: string; places: Form["places"]; signers: string[] };
  docIds: string[];
};

/** Where the client's name goes in a usual's wording. */
export const CLIENT = "\u2063client\u2063";
/** The same place, as a person changing the usual by hand sees it. */
export const CLIENT_SHOWN = "[client's name]";

/** Agreements this many alike make a usual. */
export const ALIKE = 2;
/** How alike two agreements must be (0 to 1) to be the same kind. */
const SAME_KIND = 0.5;
/** How many recent sends decide what the usual says. */
const WINDOW = 3;

type Rec = Record<string, unknown>;
type Entry = { parts: Part[]; title: string; weight: number; order: string; n: number; docId?: string; to?: string };

const STOP = new Set("a an and the of for to in on at with by from or is are be will this that your our you we it its as per".split(" "));
/** Words in almost every title, so they don't make two agreements alike. */
const GENERIC = new Set("agreement contract quote proposal estimate invoice terms service services order form".split(" "));
const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december";

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[⁣]client[⁣]/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}
const setOf = (text: string) => new Set(wordsOf(text));
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let both = 0;
  for (const word of a) if (b.has(word)) both += 1;
  return both / (a.size + b.size - both);
}

const CHILD_LISTS = ["items", "steps", "options", "rungs"] as const;
type ChildList = (typeof CHILD_LISTS)[number];
const childListOf = (part: Part): ChildList | undefined => CHILD_LISTS.find((key) => Array.isArray((part as Rec)[key]));

/** The words that say what a part is about. */
function aboutOf(part: Part): string {
  const p = part as Rec;
  const list = childListOf(part);
  const children = list ? ((p[list] as Rec[]) ?? []).map((one) => String(one.text ?? "")).join(" ") : "";
  return [p.title, p.text, p.ask, children].filter((one) => typeof one === "string" && one).join(" ") || String(part.kind);
}

/** The same part in two agreements: the same id, or the same kind about the same thing. */
function samePart(a: Part, b: Part): boolean {
  if (a.kind !== b.kind) return false;
  if (a.id === b.id) return true;
  if (a.kind === "ladder" || a.kind === "term") return true;
  return jaccard(setOf(aboutOf(a)), setOf(aboutOf(b))) >= 0.5;
}
function sameChild(a: Rec, b: Rec): boolean {
  if (a.id === b.id) return true;
  return jaccard(setOf(String(a.text ?? "")), setOf(String(b.text ?? ""))) >= 0.6;
}

/** A title without the client, dates and numbers: what kind of agreement it is. */
export function kindOfTitle(title: string, client = ""): string {
  let out = title.replace(new RegExp(`\\b(${MONTHS})\\.?\\s+\\d{1,2}(st|nd|rd|th)?(,?\\s+\\d{4})?`, "gi"), " ").replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  // A first name only as it is written: a client called "Test Client" doesn't take the TEST out of "TEST ONLY".
  for (const [i, name] of namesOf(client).entries()) out = out.replace(new RegExp(`\\b${escape(name)}('s)?\\b`, i ? "g" : "gi"), " ");
  // A label for the sender's own tracking says nothing about the job.
  out = out.replace(/^\s*(?:(?:TEST|DRAFT|SAMPLE|DEMO|COPY|ONLY)\b\s*)+[-–—:|]\s*(\S)/, (_, first: string) => first.toUpperCase());
  out = out.replace(/[⁣]client[⁣]/g, " ").replace(/\b\d+\b/g, " ");
  out = out.replace(/\s+(for|with|to|at)\s*([-–—:·,|]\s*)?$/i, " ").replace(/\s+(for|with|to|at)\s+(?=[-–—:·,|])/gi, " ");
  out = out.replace(/\s*[-–—:·,|]+\s*$/g, "").replace(/^\s*[-–—:·,|]+\s*/g, "").replace(/\s*([-–—:·|])\s*[-–—:·|]+\s*/g, " $1 ");
  out = out.replace(/\s+(for|with|to|at)\s*$/i, "").replace(/\s{2,}/g, " ").trim();
  out = out.replace(/\s*[-–—:·,|]+\s*$/g, "").trim();
  return out;
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The client's name and, for a person, their first name, longest first. */
function namesOf(client: string): string[] {
  const name = client.trim();
  if (!name) return [];
  const first = name.split(/\s+/)[0]!;
  return first.length >= 3 && first !== name ? [name, first] : [name];
}

/** Puts a marker wherever the client's name is written, so two agreements for different clients read alike. */
function withoutClient<T>(value: T, client: string): T {
  const names = namesOf(client);
  if (!names.length) return structuredClone(value);
  const pattern = new RegExp(`\\b(${names.map(escape).join("|")})\\b`, "g");
  const walk = (one: unknown): unknown => {
    if (typeof one === "string") return one.replace(pattern, CLIENT);
    if (Array.isArray(one)) return one.map(walk);
    if (one && typeof one === "object") return Object.fromEntries(Object.entries(one).map(([key, inner]) => [key, key === "id" ? inner : walk(inner)]));
    return one;
  };
  return walk(value) as T;
}

/** How alike two agreements read, 0 to 1: mostly their parts, a little their titles. */
export function alike(a: Doc, b: Doc): number {
  if ((a.form?.pdf ?? "") !== (b.form?.pdf ?? "")) return 0;
  // The same form, sent again: the same kind, whatever was written around it.
  if (a.form) return 1;
  const pa = withoutClient(a.parts, a.to.name);
  const pb = withoutClient(b.parts, b.to.name);
  const used = new Set<number>();
  let matched = 0;
  for (const part of pa) {
    const at = pb.findIndex((other, i) => !used.has(i) && samePart(part, other));
    if (at >= 0) {
      used.add(at);
      matched += 1;
    }
  }
  const parts = pa.length + pb.length ? (2 * matched) / (pa.length + pb.length) : 0;
  const ta = new Set([...setOf(kindOfTitle(a.title, a.to.name))].filter((word) => !GENERIC.has(word)));
  const tb = new Set([...setOf(kindOfTitle(b.title, b.to.name))].filter((word) => !GENERIC.has(word)));
  const titles = ta.size || tb.size ? jaccard(ta, tb) : 0.5;
  return 0.75 * parts + 0.25 * titles;
}

const withoutId = (one: Rec, drop: string[] = []) => JSON.stringify(Object.fromEntries(Object.entries(one).filter(([key]) => key !== "id" && !drop.includes(key)).sort(([x], [y]) => x.localeCompare(y))));

/** The version most of the weight is on; a tie goes to the most recent. `of` is newest first. */
function mostSaid<T>(of: { value: T; weight: number }[], key: (value: T) => string): T {
  const tally = new Map<string, { weight: number; first: number; value: T }>();
  of.forEach((one, i) => {
    const k = key(one.value);
    const now = tally.get(k);
    if (now) now.weight += one.weight;
    else tally.set(k, { weight: one.weight, first: i, value: one.value });
  });
  return [...tally.values()].sort((x, y) => y.weight - x.weight || x.first - y.first)[0]!.value;
}

type Group<T> = { members: { entry: number; value: T; weight: number }[] };

/** Lines up the same things across entries (newest first), keeping the newest one's order and putting the rest after what came before them. */
function lineUp<T>(lists: { values: T[]; weight: number }[], same: (a: T, b: T) => boolean): Group<T>[] {
  const groups: Group<T>[] = [];
  lists.forEach((list, entry) => {
    let after = -1;
    for (const value of list.values) {
      let at = groups.findIndex((group) => !group.members.some((m) => m.entry === entry) && same(group.members[0]!.value, value));
      if (at < 0) {
        groups.splice(after + 1, 0, { members: [] });
        at = after + 1;
      }
      groups[at]!.members.push({ entry, value, weight: list.weight });
      after = at;
    }
  });
  return groups;
}

const labelOf = (part: Part) => {
  const p = part as Rec;
  const text = String(p.title ?? p.ask ?? p.text ?? part.kind).replace(/[⁣]client[⁣]/g, "the client");
  return text.length > 48 ? `${text.slice(0, 45).trimEnd()}…` : text;
};

/** The usual of one kind, from its entries (newest first), and what it learned since the first. */
function settle(entries: Entry[], first: Entry, currency: string): { parts: Part[]; learned: string[]; datesLeft: boolean } {
  // The recent sends that decide: the newest, until their weight reaches the window.
  const window: Entry[] = [];
  let total = 0;
  for (const entry of entries) {
    if (total >= WINDOW) break;
    window.push(entry);
    total += entry.weight;
  }
  const most = (weight: number, of = total) => weight * 2 > of;
  const learned: string[] = [];
  let datesLeft = false;
  const groups = lineUp(window.map((entry) => ({ values: entry.parts, weight: entry.weight })), samePart);
  const parts: Part[] = [];
  const firstParts = first.parts;
  let heading = "";
  for (const group of groups) {
    const weight = group.members.reduce((sum, m) => sum + m.weight, 0);
    const earliest = firstParts.find((part) => samePart(part, group.members[0]!.value));
    if (!most(weight)) {
      if (earliest && window.length > 1 && entries.length > 2 && group.members.every((m) => m.entry !== 0)) learned.push(`Leaves out "${labelOf(earliest)}", which you stopped sending.`);
      continue;
    }
    const list = childListOf(group.members[0]!.value);
    const newest = group.members[0]!.value;
    // The part's own fields, as most of the recent sends had them.
    const own = mostSaid(group.members, (part) => withoutId(part as Rec, list ? [list] : []));
    const part = structuredClone({ ...own, id: newest.id }) as Part;
    if (list) {
      const children = lineUp(
        group.members.map((m) => ({ values: (((m.value as Rec)[list] as Rec[]) ?? []), weight: m.weight })),
        sameChild,
      );
      const kept: Rec[] = [];
      for (const child of children) {
        const childWeight = child.members.reduce((sum, m) => sum + m.weight, 0);
        if (!most(childWeight, weight)) continue;
        const chosen: Rec = { ...structuredClone(mostSaid(child.members, (one) => withoutId(one))), id: child.members[0]!.value.id };
        // A set date belongs to the agreement it was written for.
        if (list === "steps" && chosen.due && typeof chosen.due === "object" && "date" in (chosen.due as Rec)) {
          delete chosen.due;
          datesLeft = true;
        }
        kept.push(chosen);
        const was = earliest ? (((earliest as Rec)[list] as Rec[]) ?? []).find((one) => sameChild(one, chosen)) : undefined;
        if (entries.length > 2 && list === "items") {
          if (!was && earliest) learned.push(`Now includes "${String(chosen.text)}", which you added.`);
          else if (was && was.unitCents !== chosen.unitCents && typeof chosen.unitCents === "number" && typeof was.unitCents === "number")
            learned.push(`"${String(chosen.text)}" is now ${money(chosen.unitCents, currency)}, was ${money(was.unitCents, currency)}.`);
        }
      }
      (part as Rec)[list] = kept;
    }
    if (entries.length > 2 && earliest === undefined) learned.push(`Now includes "${labelOf(part)}", which you added.`);
    else if (entries.length > 2 && earliest && !list && withoutId(earliest as Rec) !== withoutId(part as Rec))
      learned.push(part.kind === "text" && heading ? `Uses your newer wording under "${heading}".` : `Uses your newer wording of "${labelOf(part)}".`);
    if (part.kind === "heading") heading = part.text;
    parts.push(part);
  }
  return { parts: tidyRefs(parts), learned: learned.slice(0, 6), datesLeft };
}

/** Takes out conditions and dates that point at something the usual left out. */
function tidyRefs(parts: Part[]): Part[] {
  const ids = new Set<string>();
  for (const part of parts) {
    ids.add(part.id);
    const list = childListOf(part);
    if (list) for (const child of (part as Rec)[list] as Rec[]) ids.add(String(child.id));
  }
  return parts.map((part) => {
    const p = part as Rec;
    const when = p.when as Rec | undefined;
    if (when && !ids.has(String(when.line ?? when.choice))) delete p.when;
    if (part.kind === "ladder" && part.from && !ids.has(part.from)) delete p.from;
    if (part.kind === "schedule") for (const step of part.steps) if (step.due && "field" in step.due && !ids.has(step.due.field)) delete (step as Rec).due;
    return part;
  });
}

/**
 * The usuals of one business, from what it sent (oldest first: agreements
 * dated the same day keep this order) and what the
 * person chose. `tweaks` holds the drafts the person opened to change a
 * usual, by draft id, as they read now.
 */
export function learnUsuals(sent: Sent[], prefs: UsualPref[] = [], tweaks: Map<string, DraftInput> = new Map()): Usual[] {
  const ordered = sent.map((one, i) => ({ ...one, i })).sort((a, b) => a.doc.date.localeCompare(b.doc.date) || a.i - b.i);
  // Oldest first: each joins the kind its newest agreement reads most like.
  const kinds: (typeof ordered)[] = [];
  for (const one of ordered) {
    let best = -1;
    let score = SAME_KIND;
    kinds.forEach((kind, i) => {
      const s = Math.max(alike(kind[kind.length - 1]!.doc, one.doc), kind.length > 1 ? alike(kind[0]!.doc, one.doc) * 0.9 : 0);
      if (s >= score) {
        score = s;
        best = i;
      }
    });
    if (best >= 0) kinds[best]!.push(one);
    else kinds.push([one]);
  }
  const byKey = new Map(prefs.map((pref) => [pref.key, pref]));
  const out: Usual[] = [];
  for (const kind of kinds) {
    const key = kind[0]!.docId;
    const pref = byKey.get(key);
    if (pref?.forgotten) continue;
    const tweak = pref?.draftId ? tweaks.get(pref.draftId) : undefined;
    if (kind.length < ALIKE && !tweak) continue;
    const entries: Entry[] = kind.map((one, n) => ({ parts: withoutClient(one.doc.parts, one.doc.to.name), title: withoutClient(one.doc.title, one.doc.to.name), weight: 1, order: one.doc.date, n, docId: one.docId, to: one.doc.to.name }));
    // A change by hand counts from the day it was made, and after anything sent that same day.
    if (tweak) entries.push({ parts: JSON.parse(JSON.stringify(tweak.parts ?? []).replaceAll(JSON.stringify(CLIENT_SHOWN).slice(1, -1), CLIENT)) as Part[], title: tweak.title ?? entries[entries.length - 1]!.title, weight: 2, order: pref!.at.slice(0, 10), n: kind.length });
    // Newest first.
    entries.sort((a, b) => b.order.localeCompare(a.order) || b.n - a.n);
    const newestSent = kind[kind.length - 1]!.doc;
    const { parts, learned, datesLeft } = settle(entries, entries[entries.length - 1]!, newestSent.currency);
    const input: DraftInput = { title: entries[0]!.title, from: structuredClone(newestSent.from), currency: newestSent.currency, ...(newestSent.tax ? { tax: structuredClone(newestSent.tax) } : {}), ...(newestSent.timeZone ? { timeZone: newestSent.timeZone } : {}), ...(newestSent.whoMaySign ? { whoMaySign: newestSent.whoMaySign } : {}), parts };
    if (newestSent.brand) (input as Rec).brand = newestSent.brand;
    // On a form: its pages stay as they are; where people sign is what most recent sends had.
    const recent = kind.slice(-WINDOW).reverse();
    const form = newestSent.form
      ? (() => {
          const places = mostSaid(recent.map((one) => ({ value: one.doc.form!.places, weight: 1 })), (value) => JSON.stringify(value));
          const named = new Set(places.map((place) => place.signer));
          const signers = (recent.find((one) => JSON.stringify(one.doc.form!.places) === JSON.stringify(places)) ?? recent[0]!).doc.signers.map((one) => one.id).filter((id) => named.has(id) || named.size === 0);
          return { pdf: newestSent.form.pdf, ...(newestSent.form.name ? { name: newestSent.form.name } : {}), places: structuredClone(places), signers };
        })()
      : undefined;
    const titles = kind.map((one) => kindOfTitle(one.doc.title, one.doc.to.name));
    // The words every one of its titles has, which name it as well as its name does.
    const shared = titles.map((title) => new Set([...setOf(title)].filter((word) => !GENERIC.has(word)))).reduce((a, b) => new Set([...a].filter((word) => b.has(word))));
    out.push({
      key,
      name: pref?.name || nameOf(titles, form?.name?.replace(/\.pdf$/i, "")) || "Agreement",
      shared,
      count: kind.length,
      lastDocId: kind[kind.length - 1]!.docId,
      lastTo: newestSent.to.name,
      input,
      learned: tweak ? learned.filter((line) => !line.startsWith("Leaves out")) : learned,
      fill: ["who it's for", form ? `who signs as ${inList(form.signers)}, with their emails` : "who signs, with their email", ...(datesLeft ? ["the payment dates"] : [])],
      tweaked: Boolean(tweak),
      ...(form ? { form } : {}),
      docIds: kind.map((one) => one.docId).reverse(),
    });
  }
  // The most used first.
  return out.sort((a, b) => b.count - a.count);
}

/** The name most of them share, written as the newest one writes it; when no two agree, the form's own name or the words they start with. */
function nameOf(titles: string[], formName?: string): string {
  const real = titles.filter(Boolean);
  if (!real.length) return formName ?? "";
  if (new Set(real.map((title) => title.toLowerCase())).size === real.length && real.length > 1) {
    if (formName) return formName;
    const split = real.map((title) => title.split(/\s+/));
    let n = 0;
    while (split.every((words) => words[n] && words[n]!.toLowerCase().replace(/\W+$/, "") === split[0]![n]!.toLowerCase().replace(/\W+$/, ""))) n += 1;
    // What the titles share has to read as a name. "TEST ONLY 1" and "TEST ONLY 2" share words, "RT 12" and "RT 14" share initials: neither says what the job is.
    const shared = split[split.length - 1]!.slice(0, n).join(" ").replace(/[\s,;:–—-]+$/, "");
    if (/\p{L}*\p{Ll}{2}\p{L}*/u.test(shared) && /\p{L}{4}/u.test(shared)) return shared;
  }
  const tally = new Map<string, { n: number; last: string }>();
  for (const title of real) {
    const k = title.toLowerCase();
    tally.set(k, { n: (tally.get(k)?.n ?? 0) + 1, last: title });
  }
  return [...tally.values()].sort((a, b) => b.n - a.n)[0]!.last;
}

/** A new draft from a usual, for a client: their name where the last one's was, or a marked place for it until it is known. */
export function startFrom(usual: Usual, client?: string): DraftInput {
  const name = client?.trim() || "";
  const walk = (one: unknown): unknown => {
    if (typeof one === "string") return one.replaceAll(CLIENT, name || CLIENT_SHOWN);
    if (Array.isArray(one)) return one.map(walk);
    if (one && typeof one === "object") return Object.fromEntries(Object.entries(one).map(([key, inner]) => [key, walk(inner)]));
    return one;
  };
  const input = walk(structuredClone(usual.input)) as DraftInput;
  input.title = name ? `${usual.name} for ${name}` : usual.name;
  if (usual.form) input.form = { pdf: usual.form.pdf, ...(usual.form.name ? { name: usual.form.name } : {}), places: structuredClone(usual.form.places) };
  return input;
}

/** Once a draft from a usual knows its client, their name goes where the usual marked a place for it, and in the title. */
export function nameClient(input: DraftInput, usualName: string): DraftInput {
  const name = input.to && typeof input.to === "object" ? String((input.to as { name?: unknown }).name ?? "").trim() : "";
  if (!name) return input;
  const marked = JSON.stringify(CLIENT_SHOWN).slice(1, -1);
  const text = JSON.stringify(input);
  const out = text.includes(marked) ? (JSON.parse(text.replaceAll(marked, JSON.stringify(name).slice(1, -1))) as DraftInput) : input;
  return out.title === usualName ? { ...out, title: `${usualName} for ${name}` } : out;
}

/** The usual someone means, from their words ("wedding for Sam, June 14"), or a name or key given outright. */
export function matchUsual(usuals: Usual[], words: string): Usual | undefined {
  const said = words.trim();
  if (!said) return undefined;
  const exact = usuals.find((one) => one.key === said || one.name.toLowerCase() === said.toLowerCase());
  if (exact) return exact;
  const heard = setOf(said);
  let best: Usual | undefined;
  let score = 0;
  for (const usual of usuals) {
    const name = [...setOf(usual.name)].filter((word) => !GENERIC.has(word));
    const shared = [...usual.shared];
    const hit = (words: string[]) => words.filter((word) => heard.has(word)).length;
    const hits = Math.max(hit(name), hit(shared));
    if (!hits) continue;
    const s = Math.max(name.length ? hit(name) / name.length : 0, shared.length ? hit(shared) / shared.length : 0) + hits * 0.01 + usual.count * 0.001;
    if (hits && s > score) {
      score = s;
      best = usual;
    }
  }
  return score >= 0.5 ? best : undefined;
}

/** The person's choices about usuals, in memory. */
export function memoryUsualPrefs(): UsualPrefs {
  const all = new Map<string, UsualPref>();
  return {
    list: async (owner) => [...all.entries()].filter(([k]) => k.startsWith(`${owner}\n`)).map(([, pref]) => structuredClone(pref)),
    set: async (owner, pref) => void all.set(`${owner}\n${pref.key}`, structuredClone(pref)),
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteUsualPrefs(db: DatabaseSync): UsualPrefs {
  db.exec("CREATE TABLE IF NOT EXISTS host_usuals (owner TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, key)) STRICT");
  return {
    list: async (owner) => db.prepare("SELECT body FROM host_usuals WHERE owner = ?").all(owner).map((row) => JSON.parse(String(row.body)) as UsualPref),
    async set(owner, pref) {
      db.prepare("INSERT INTO host_usuals (owner, key, body) VALUES (?, ?, ?) ON CONFLICT (owner, key) DO UPDATE SET body = excluded.body").run(owner, pref.key, JSON.stringify(pref));
    },
  };
}
