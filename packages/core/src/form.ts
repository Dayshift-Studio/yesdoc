// An uploaded form: a PDF the business already uses, such as a board's
// purchase contract, signed on its own pages.
//
// The form is never rewritten. `readForm` finds its text and the places a
// person signs, initials or dates (a rule or a run of underscores with a
// label such as "Signature of Seller" beside or under it). The business, or
// its assistant, says who signs at which place. When a signer signs, their
// mark, initials, name or the date are drawn at their places on a copy of
// the original pages: `stampForm`. Nothing else on the pages is touched.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import type { Mark } from "./pdf.ts";

/** What can be put at a place. */
export type PlaceKind = "signature" | "initials" | "date" | "name";

/** Where one signer puts one thing on the form. Points from the bottom left
 * of the page, as in the PDF itself: `y` is the line the mark sits on. */
export type Place = { signer: string; kind: PlaceKind; page: number; x: number; y: number; w: number; h: number };

/** A place found on the form, for the business or its assistant to give to a signer. */
export type Spot = {
  id: string;
  page: number;
  /** What the label beside the line suggests goes there. */
  kind: PlaceKind;
  /** The words beside or under the line, as printed. */
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Not found on the page: a suggested spot, such as initials in the bottom margin. */
  suggested?: true;
  /** Found as a fillable field in the PDF, by this name: the surest kind of spot. */
  field?: string;
  /** How sure a decision model was that this is what goes here, from 0 to 1, where one was asked and agreed or decided. */
  sure?: number;
};

export type FormPage = { page: number; width: number; height: number; text: string };

export type ReadForm = { pages: FormPage[]; spots: Spot[]; /** What said which lines are places: our own reading of the labels, or a decision model. */ decidedBy: "rules" | "model" };

/** What a decision model is asked about one line, box or field: a choice among named options. */
export type Question = { type: "choice"; instructions: string; options: Record<string, string> };
export type Answer = { choice: string; probability: number };
/** Asks a decision model typed questions about some state, and gives its answers by question name. It writes no text. */
export type Decide = (ask: { state: string; questions: Record<string, Question> }) => Promise<Record<string, Answer>>;

/** A line, box or field that might be a place, with the words that name it. */
type Candidate = Omit<Spot, "kind"> & { kind?: PlaceKind; shape: "line" | "box" | "field"; words: string[] };

/** A model's answer counts from here up; under it, our own reading of the label stands. */
export const SURE = 0.8;
export const VERY_SURE = 0.95;
const ASK_AT_ONCE = 20;

/** At most this many pages, and this many bytes, in an uploaded form. */
export const FORM_PAGES = 60;
export const FORM_BYTES = 15 * 1024 * 1024;

type Line = { text: string; x: number; y: number; w: number; h: number };
type Rule = { x: number; y: number; w: number; label?: string; /** A run of underscores in the text. */ inText?: true };

let loading: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | undefined;

/** pdf.js, with its worker run in this thread: a bundled host has no worker file to start. */
export function pdfjs() {
  loading ??= (async () => {
    // pdf.js makes one DOMMatrix as it loads, for drawing, which this never does. A bundled host can't load the
    // native canvas pdf.js would take it from, so a bare stand-in is enough here.
    const scope = globalThis as { DOMMatrix?: unknown };
    scope.DOMMatrix ??= class DOMMatrix {
      a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    };
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return import("pdfjs-dist/legacy/build/pdf.mjs");
  })();
  return loading;
}

/** Reads a form's text and finds where people sign, initial and date. */
export async function readForm(bytes: Uint8Array, options: { decide?: Decide } = {}): Promise<ReadForm> {
  if (bytes.length > FORM_BYTES) throw new Error(`A form is up to ${FORM_BYTES / 1024 / 1024} MB.`);
  if (!isPdf(bytes)) throw new Error("This is not a PDF.");
  const lib = await pdfjs();
  const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    if (doc.numPages > FORM_PAGES) throw new Error(`A form is up to ${FORM_PAGES} pages. This one has ${doc.numPages}.`);
    const pages: FormPage[] = [];
    let spots: Spot[] = [];
    let model = Boolean(options.decide);
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const [x0, y0, x1, y1] = page.view as [number, number, number, number];
      const width = x1 - x0;
      const height = y1 - y0;
      const items: Line[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , d, e, f] = item.transform as number[];
        items.push({ text: item.str, x: e! - x0, y: f! - y0, w: item.width, h: Math.abs(item.height || d!) || 8 });
      }
      const lines = joinLines(items);
      // Fillable fields first: a form made to be signed says exactly where, by name or by the words printed beside it.
      const { rules, boxes } = drawnShapes(lib, await page.getOperatorList(), x0, y0);
      rules.push(...underscores(items));
      const fields = fieldSpots(n, await page.getAnnotations({ intent: "display" }), x0, y0, items, rules);
      const drawn = [...spotsOn(n, rules, items, width), ...boxSpots(n, boxes, items)].filter((spot) => !fields.some((field) => overlap(field, spot)));
      const text = lines.map((line) => line.text).join("\n");
      let candidates = [...fields, ...drawn];
      if (options.decide && model) {
        try {
          candidates = await decided(options.decide, n, text, candidates);
        } catch {
          // The model could not be reached: our own reading stands for the whole form, so its pages agree.
          model = false;
        }
      }
      const found: Spot[] = candidates.filter((one): one is Candidate & { kind: PlaceKind } => Boolean(one.kind)).map(({ shape: _shape, words: _words, ...spot }, at) => ({ ...spot, id: `p${n}-${at + 1}` }));
      spots.push(...found);
      // Initials on every page are usual on contracts. Where the page has no place for them, suggest the bottom right.
      if (!found.some((spot) => spot.kind === "initials"))
        spots.push({ id: `p${n}-initials`, page: n, kind: "initials", label: "Bottom right of the page (suggested, nothing printed there)", x: round(width - 150), y: 30, w: 110, h: 22, suggested: true });
      pages.push({ page: n, width: round(width), height: round(height), text });
      page.cleanup();
    }
    // A model that failed part way: read every page by the rules, so one form is not read two ways.
    if (options.decide && !model) spots = (await readForm(bytes)).spots;
    return { pages, spots, decidedBy: options.decide && model ? "model" : "rules" };
  } finally {
    await task.destroy();
  }
}

const OPTIONS = {
  signature: "The line or box where a person writes their signature. Lines labelled Signature, By, or with only a party such as Buyer, Seller, Tenant or Witness.",
  initials: "A small space where a person writes their initials.",
  date: "A space for the date of signing and nothing else, labelled Date or Dated. Never a space labelled Signature or with a party's name.",
  name: "A space where a signer prints their own name in letters.",
  other: "Anything else: a price, an address, a town, a time, a term, a date that is not the day of signing, a tick box, or nothing at all.",
};

/** Asks the model what each line, box and field on a page is for. Where it is unsure, our own reading of the label stands. */
async function decided(decide: Decide, page: number, text: string, candidates: Candidate[]): Promise<Candidate[]> {
  const out = candidates.map((one) => ({ ...one }));
  for (let from = 0; from < out.length; from += ASK_AT_ONCE) {
    const batch = out.slice(from, from + ASK_AT_ONCE);
    const questions: Record<string, Question> = {};
    batch.forEach((one, at) => {
      const where = one.shape === "field" ? `a fillable field named "${one.field ?? ""}"` : one.shape === "box" ? "a small empty box" : "a blank line";
      questions[`q${from + at}`] = {
        type: "choice",
        instructions: `On the page there is ${where}, ${Math.round(one.w)} points wide. The words printed by it, nearest first: ${one.words.map((word) => `"${word.slice(0, 100)}"`).join(", ") || "none"}. What does a person signing this form put there?`,
        options: OPTIONS,
      };
    });
    const answers = await decide({ state: `Page ${page} of a form sent for signing. Its text:\n\n${text.slice(0, 12000)}`, questions });
    batch.forEach((one, at) => {
      const answer = answers[`q${from + at}`];
      if (!answer || !(answer.choice in OPTIONS)) return;
      // A line with no words by it is a divider or a blank to fill: the model has nothing to go on, so it is not asked to make one a place.
      if (!one.kind && !one.words.length) return;
      // Where our rules read the label, they are right about which kind it is (the eval holds them to that): the
      // model can only say, and only when very sure, that it is not a place at all.
      if (one.kind) {
        if (answer.choice === "other" && answer.probability >= VERY_SURE) delete one.kind;
        else if (answer.choice === one.kind) one.sure = answer.probability;
        return;
      }
      // Where the rules are silent, as with words in another language, the model's choice stands when it is sure.
      if (answer.choice !== "other" && answer.probability >= SURE) {
        one.kind = answer.choice as PlaceKind;
        one.sure = answer.probability;
        one.label = one.label || one.words[0] || answer.choice;
      }
    });
  }
  return out;
}

type Annotation = { subtype?: string; fieldType?: string; fieldName?: string; alternativeText?: string; rect?: number[]; readOnly?: boolean; hidden?: boolean };

/** What a field's name or tooltip says goes in it. Names are often run together: Buyer1Initials, SELLER_SIG_2. */
function fieldKind(type: string | undefined, words: string): PlaceKind | undefined {
  if (type === "Sig") return "signature";
  if (type !== "Tx") return undefined;
  const spaced = words.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.\d]+/g, " ").replace(/\s+/g, " ").trim();
  if (/initial|\binit\b|\bini\b/i.test(spaced)) return "initials";
  if (/\bprint(ed)? ?name\b/i.test(spaced)) return "name";
  // "Date Signed" is the day of signing. "Possession Date" is a date to fill in, and not for a signer.
  if (/\bdate\b|\bdated\b/i.test(spaced)) return /\bsig(n|ned|nature|ning)?\b|signature/i.test(spaced) || new RegExp(`^((${PARTY}) )?dated?( (${PARTY}))?$`, "i").test(spaced) ? "date" : undefined;
  if (/\bsig(n|nature|ned)?\b|signature/i.test(spaced)) return "signature";
  return undefined;
}

/** Signature, initials, name and date fields of a fillable PDF, as spots. A field already filled in is left out. */
function fieldSpots(page: number, annotations: unknown[], x0: number, y0: number, items: Line[], rules: Rule[]): Candidate[] {
  const spots: Candidate[] = [];
  const widgets = (annotations as (Annotation & { fieldValue?: unknown })[]).filter((one) => one.subtype === "Widget" && one.rect?.length === 4 && !one.hidden);
  const sorted = widgets
    .map((one) => {
      const [a, b, c, d] = one.rect as [number, number, number, number];
      return { one, x: Math.min(a, c) - x0, y: Math.min(b, d) - y0, w: Math.abs(c - a), h: Math.abs(d - b) };
    })
    .sort((m, n) => n.y - m.y || m.x - n.x);
  let last: { kind: PlaceKind; x: number; y: number; w: number; named: boolean } | undefined;
  for (const { one, x, y, w, h } of sorted) {
    if (one.fieldType !== "Sig" && one.fieldType !== "Tx") continue;
    // A field with no area is not a place to write: a sealed PDF's own signature is one, and so are hidden fields.
    if (w < 4 || h < 4 || one.hidden) continue;
    if (one.fieldType === "Tx" && typeof one.fieldValue === "string" && one.fieldValue.trim()) continue;
    const named = `${one.fieldName ?? ""} ${one.alternativeText ?? ""}`.trim();
    let kind = fieldKind(one.fieldType, named);
    let label = one.alternativeText || one.fieldName || "";
    // A field named only "Text7" is what the words printed beside it say it is.
    const numbered = !kind && !/[a-z]{3,}/i.test(named.replace(/text|field|untitled|undefined|form|page|topmostsubform/gi, ""));
    if (numbered) {
      const said = labelled({ x, y, w, h }, items, rules);
      // The second of two boxes side by side takes the first one's label.
      const beside = last && !last.named && Math.abs(last.y - y) < 3 && x - (last.x + last.w) < 16 && x > last.x ? last.kind : undefined;
      kind = said?.kind ?? beside;
      if (said) label = said.label;
      else if (beside) label = beside;
    }
    const words = [...(numbered ? [] : [label]), ...wordsBy({ x, y, w, h }, items, rules)].filter(Boolean);
    if (kind) last = { kind, x, y, w, named: !numbered };
    spots.push({ id: "", page, ...(kind ? { kind } : {}), shape: "field", words, label: label.slice(0, 120), x: round(x), y: round(y), w: round(w), h: round(h), field: (one.fieldName ?? "").slice(0, 120) });
  }
  return spots;
}

/** Two boxes on a page share some area. */
function overlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 8 && new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF-");
}

/** Text items on one baseline, left to right, as lines of a page, top to bottom. */
function joinLines(items: Line[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[][] = [];
  for (const item of sorted) {
    const line = lines.find((one) => Math.abs(one[0]!.y - item.y) < 2.5);
    if (line) line.push(item);
    else lines.push([item]);
  }
  return lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    const x = line[0]!.x;
    const end = Math.max(...line.map((item) => item.x + item.w));
    let text = "";
    let at = x;
    for (const item of line) {
      if (text && item.x - at > 1.5) text += " ";
      text += item.text;
      at = item.x + item.w;
    }
    return { text: text.replace(/\s+/g, " ").trim(), x, y: line[0]!.y, w: end - x, h: Math.max(...line.map((item) => item.h)) };
  });
}

/** Runs of underscores in the text, as rules. */
function underscores(items: Line[]): Rule[] {
  const rules: Rule[] = [];
  for (const item of items) {
    const chars = [...item.text];
    // The words before a run of underscores name it ("Seller's Initials ____ ____" names both runs).
    let label = "";
    let from = 0;
    for (const match of item.text.matchAll(/_{5,}/g)) {
      const before = item.text.slice(from, match.index).replace(/_+/g, " ").trim();
      if (before) label = before;
      from = match.index + match[0].length;
      const at = [...item.text.slice(0, match.index)].length;
      const per = item.w / Math.max(chars.length, 1);
      rules.push({ x: item.x + per * at, y: item.y, w: per * match[0].length, inText: true, ...(label ? { label } : {}) });
    }
  }
  return rules;
}

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;

type Box = { x: number; y: number; w: number; h: number };

/** Thin horizontal lines drawn on the page, as rules, and the small boxes people initial in. */
function drawnShapes(lib: { OPS: Record<string, number> }, list: { fnArray: number[]; argsArray: unknown[] }, x0: number, y0: number): { rules: Rule[]; boxes: Box[] } {
  const { OPS } = lib;
  const rules: Rule[] = [];
  const boxes: Box[] = [];
  const dashes: Rule[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  for (let i = 0; i < list.fnArray.length; i += 1) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform && args) ctm = times(args.map(Number) as Matrix, ctm);
    else if (fn === OPS.constructPath && args) {
      // The last argument is the path's bounds, before the current transform.
      const bounds = args.at(-1) as ArrayLike<number> | null;
      if (!bounds || bounds.length !== 4) continue;
      const [ax, ay] = apply(ctm, bounds[0]!, bounds[1]!);
      const [bx, by] = apply(ctm, bounds[2]!, bounds[3]!);
      const w = Math.abs(bx - ax);
      const h = Math.abs(by - ay);
      if (w < 40 && w >= 1 && h <= 2.5) dashes.push({ x: Math.min(ax, bx) - x0, y: Math.min(ay, by) - y0, w });
      else if (w >= 40 && h <= 2.5) rules.push({ x: Math.min(ax, bx) - x0, y: Math.min(ay, by) - y0, w });
      // Smaller than this is a tick box; larger is a table cell or a frame.
      else if (w >= 16 && w <= 90 && h >= 12 && h <= 40) boxes.push({ x: Math.min(ax, bx) - x0, y: Math.min(ay, by) - y0, w, h });
    }
  }
  // A dashed or dotted rule is drawn as many short strokes in a row.
  dashes.sort((a, b) => a.y - b.y || a.x - b.x);
  let run: Rule | undefined;
  for (const dash of dashes) {
    if (run && Math.abs(run.y - dash.y) < 0.6 && dash.x - (run.x + run.w) < 8) run.w = Math.max(run.w, dash.x + dash.w - run.x);
    else {
      if (run && run.w >= 40) rules.push(run);
      run = { ...dash };
    }
  }
  if (run && run.w >= 40) rules.push(run);
  // The same shape drawn twice (stroke and fill) counts once.
  const once = <T extends { x: number; y: number; w: number }>(all: T[]) => all.filter((one, at) => !all.slice(0, at).some((other) => Math.abs(other.x - one.x) < 2 && Math.abs(other.y - one.y) < 2 && Math.abs(other.w - one.w) < 4));
  return { rules: once(rules), boxes: once(boxes) };
}

/** Who signs: a line labelled only with one of these ("Buyer: ______", "(Seller)") is where that party signs. */
const PARTY =
  "buyer|seller|purchaser|vendor|landlord|tenant|lessor|lessee|client|owner|borrower|lender|guarantor|witness|spouse|applicant|agent|broker|brokerage|representative|salesperson|licensee|associate|contractor|customer|employee|employer|member|officer|director|trustee|grantor|grantee|mortgagor|mortgagee|co-?buyer|co-?seller|co-?applicant|co-?borrower";
const NAME = new RegExp(`\\bprint(ed)? (full |legal )?name\\b|\\bname \\(?(please )?print|^(full |legal |printed )?name( of (the )?(${PARTY}))?( \\d)?$|^(${PARTY})('?s)? (full |printed |legal )?name$`);
const DATE = new RegExp(`^dated?( signed| of (signature|signing|execution|acceptance))?$|^(signature|signing) date$|^(${PARTY})('?s)? date$|^date (${PARTY})$`);
const ONLY_PARTY = new RegExp(`^(the )?(${PARTY})s?('?s)?( ?\\d| [a-d])?$`);

/** What the words beside a line say goes on it. A sentence, or a label for something to fill in ("Date of birth",
 * "Address of Seller"), says nothing: most lines on a form are not for signing. */
export function kindOf(label: string): PlaceKind | undefined {
  const text = label
    .toLowerCase()
    .replace(/_{2,}/g, " ")
    // "Date (mm/dd/yyyy)" is a date.
    .replace(/\b[mdy]{1,4}([/\-. ][mdy]{1,4}){1,2}\b/g, " ")
    .replace(/[()[\]:*.,#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 70) return undefined;
  if (/\binitial(s|ed)?\b/.test(text)) return "initials";
  if (NAME.test(text)) return "name";
  if (DATE.test(text)) return "date";
  // "Signed and dated at ______" asks for a town.
  if (/\bat$/.test(text) || (/\bdated?\b/.test(text) && !/\bsignature\b/.test(text))) return undefined;
  if (/\bsignature\b|\bsign here\b|\bsigned by\b|^sign$|^by$|\bauthori[sz]ed signatory\b/.test(text)) return "signature";
  if (ONLY_PARTY.test(text)) return "signature";
  return undefined;
}

const worded = (line: Line) => line.text.replace(/_{2,}/g, " ").replace(/\s+/g, " ").trim();

/** The label of a line or a box: the words under it, as on most signature blocks, else just before it, else above it. */
function wordsBy(at: { x: number; y: number; w: number; h?: number }, items: Line[], rules: Rule[]): string[] {
  const top = at.y + (at.h ?? 0);
  const overlaps = (line: Line) => line.x < at.x + at.w - 2 && line.x + line.w > at.x + 2;
  const row = (lines: Line[]) => {
    if (!lines.length) return "";
    const first = Math.max(...lines.map((line) => line.y));
    return lines.filter((line) => first - line.y < 2.5).sort((a, b) => a.x - b.x).map(worded).join(" ");
  };
  const under = row(items.filter((line) => overlaps(line) && worded(line) && at.y - line.y > 0 && at.y - line.y < 16));
  const before = items
    .filter((line) => worded(line) && line.y > at.y - 6 && line.y < (at.h ? top - 3 : at.y + 6) && line.x + line.w <= at.x + 2 && at.x - (line.x + line.w) < 120)
    .sort((a, b) => b.x - a.x)[0];
  const tried = [under, before ? worded(before) : ""];
  // Words above name it only when nothing under or before does, and they are not the label under another line.
  if (!tried.some(Boolean)) {
    const above = items.filter((line) => overlaps(line) && worded(line) && line.y - top > -2 && line.y - top < 40).sort((a, b) => a.y - b.y)[0];
    const owned = above && rules.some((rule) => rule.y > above.y && rule.y - above.y < 16 && rule.x < above.x + above.w && above.x < rule.x + rule.w);
    if (above && !owned) tried.push(row(items.filter((line) => overlaps(line) && worded(line) && Math.abs(line.y - above.y) < 2.5)));
  }
  return tried.filter(Boolean);
}

/** The first of the words by a line or a box that says what goes there. */
function labelled(at: { x: number; y: number; w: number; h?: number }, items: Line[], rules: Rule[]): { kind: PlaceKind; label: string } | undefined {
  for (const label of wordsBy(at, items, rules)) {
    const kind = kindOf(label);
    if (kind) return { kind, label: label.slice(0, 120) };
  }
  return undefined;
}

/** Rules with a label that says what goes on them. A rule with no such label is left out: it is for something to fill in. */
function spotsOn(page: number, rules: Rule[], items: Line[], width: number): Candidate[] {
  const spots: Candidate[] = [];
  const sorted = [...rules].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const rule of sorted) {
    if (rule.w > width * 0.95) continue;
    // A run of underscores is named by the words before it in its own text, and by nothing else.
    const inline = rule.label !== undefined || rule.inText;
    const words = inline ? (rule.label ? [rule.label] : []) : wordsBy(rule, items, rules);
    const label = words.find((one) => kindOf(one));
    const kind = label ? kindOf(label) : undefined;
    // As tall as the room above the line allows: on a tight block, a mark must not run into the line above.
    const over = (one: { x: number; y: number; w: number }) => one.x < rule.x + rule.w - 2 && one.x + one.w > rule.x + 2 && one.y > rule.y + 3;
    const room = Math.min(...items.filter(over).map((one) => one.y - rule.y - 2), ...rules.filter(over).map((one) => one.y - rule.y - 2), 28);
    const tall = Math.round(Math.max(Math.min(28, room), 10));
    const h = kind === "signature" ? tall : Math.min(16, tall);
    spots.push({ id: "", page, ...(kind ? { kind } : {}), shape: "line", words, label: (label ?? words[0] ?? "").slice(0, 120), x: round(rule.x), y: round(rule.y + 1), w: round(rule.w), h });
  }
  return spots;
}

/** Small boxes labelled for initials. The boxes after the first in a row take its label. */
function boxSpots(page: number, boxes: Box[], items: Line[]): Candidate[] {
  const spots: Candidate[] = [];
  const sorted = [...boxes].sort((a, b) => b.y - a.y || a.x - b.x);
  let last: (Box & { label: string; words: string[] }) | undefined;
  for (const box of sorted) {
    const said = labelled(box, items, []);
    const beside = last && Math.abs(last.y - box.y) < 3 && box.x - (last.x + last.w) < 16 && box.x > last.x ? last : undefined;
    const label = said?.kind === "initials" ? said.label : beside?.label;
    const words = wordsBy(box, items, []);
    const at = { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) };
    if (!label) {
      last = undefined;
      // A box with words by it that our rules don't take for initials is still worth asking a model about.
      if (words.length) spots.push({ id: "", page, shape: "box", words, label: words[0]!.slice(0, 120), ...at });
      continue;
    }
    last = { ...box, label, words: words.length ? words : (beside?.words ?? [label]) };
    spots.push({ id: "", page, kind: "initials", shape: "box", words: last.words, label, ...at });
  }
  return spots;
}

/** Whole points: a place is kept in canonical JSON, which holds whole numbers only. */
const round = (value: number) => Math.round(value);

/** One signer's signature, as drawn at their places. */
export type FormSignature = { signer: string; typedName: string; signedAt: string; mark: Mark };

const INK = rgb(0.08, 0.12, 0.35);
const SOFT = rgb(0.35, 0.38, 0.45);

/** The original pages, with each signer's mark, initials, name and date at their places. */
export async function stampForm(original: Uint8Array, places: Place[], signatures: FormSignature[], options: { timeZone?: string } = {}): Promise<PDFDocument> {
  const doc = await PDFDocument.load(original, { updateMetadata: false, ignoreEncryption: false });
  clearFieldsAt(doc, places.filter((place) => signatures.some((one) => one.signer === place.signer)));
  const fonts = { roman: await doc.embedFont(StandardFonts.Helvetica), italic: await doc.embedFont(StandardFonts.TimesRomanItalic) };
  const pages = doc.getPages();
  for (const signature of signatures) {
    for (const place of places.filter((one) => one.signer === signature.signer)) {
      const page = pages[place.page - 1];
      if (!page) throw new Error(`Page ${place.page} is not in the form.`);
      const { x, y } = origin(page, place);
      switch (place.kind) {
        case "signature":
          drawMark(page, signature.mark, { x: x + 2, y: y + 1, w: place.w * 0.7, h: Math.max(place.h, 14) });
          // A small line at the right end, above the rule, so the printed label under it stays clear.
          tiny(page, fonts.roman, `${signature.typedName} · signed with yesdoc`, x + place.w - fonts.roman.widthOfTextAtSize(winAnsi(`${signature.typedName} · signed with yesdoc`), 4.5) - 1, y + 1.5);
          break;
        case "initials":
          fit(page, fonts.italic, initialsOf(signature.typedName), x + 2, y + 2, place.w - 4, Math.min(place.h, 16));
          break;
        case "date":
          fit(page, fonts.roman, dateOf(signature.signedAt, options.timeZone), x + 2, y + 2, place.w - 4, Math.min(place.h, 10));
          break;
        case "name":
          fit(page, fonts.roman, signature.typedName, x + 2, y + 2, place.w - 4, Math.min(place.h, 10));
          break;
      }
    }
  }
  return doc;
}

/** A fillable field where a mark is drawn would sit on top of it, and could be typed over later: it goes, and only it. */
function clearFieldsAt(doc: PDFDocument, places: Place[]) {
  let form;
  try {
    form = doc.getForm();
  } catch {
    return;
  }
  const pages = doc.getPages();
  for (const field of form.getFields()) {
    const hit = field.acroField.getWidgets().some((widget) => {
      const rect = widget.getRectangle();
      const at = widget.P() ? pages.findIndex((page) => page.ref === widget.P()) : -1;
      return places.some((place) => {
        if (at >= 0 && at !== place.page - 1) return false;
        const { x, y } = origin(pages[place.page - 1]!, place);
        return overlap({ x, y, w: place.w, h: place.h }, { x: rect.x, y: rect.y, w: rect.width, h: rect.height });
      });
    });
    if (!hit) continue;
    // Taken off its page and out of the form, but not deleted from the file: pdf-lib's own removeField deletes
    // the objects and leaves a cross-reference table that strict readers report as damaged.
    for (const widget of field.acroField.getWidgets()) {
      const ref = doc.context.getObjectRef(widget.dict);
      for (const page of pages) {
        if (ref) page.node.removeAnnot(ref);
        page.node.removeAnnot(field.ref);
      }
    }
    form.acroForm.removeField(field.acroField);
  }
}

/** The original pages with each place outlined and named, for the business to check before sending and the signer to see where they sign. */
export async function markForm(original: Uint8Array, places: Place[], names: Record<string, string>): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const say = { signature: "signs", initials: "initials", date: "date", name: "name" } as const;
  for (const place of places) {
    const page = pages[place.page - 1];
    if (!page) continue;
    const { x, y } = origin(page, place);
    const color = rgb(0.96, 0.75, 0.1);
    page.drawRectangle({ x, y, width: place.w, height: place.h, color, opacity: 0.25, borderColor: color, borderWidth: 0.8, borderOpacity: 0.9 });
    const name = names[place.signer] ?? place.signer;
    // A narrow place (initials in a footer) is named by initials, just above it, so it stays readable.
    if (place.w < 90) fit(page, font, `${initialsOf(name)} ${say[place.kind]}`, x, y + place.h + 1.5, Math.max(place.w, 40), 6, rgb(0.45, 0.3, 0));
    else fit(page, font, `${name} ${place.kind === "signature" ? "signs here" : `(${say[place.kind]})`}`, x + 2, y + 2, place.w - 4, 7, rgb(0.45, 0.3, 0));
  }
  return doc.save({ useObjectStreams: false });
}

/** A place's corner on the page as pdf-lib draws, allowing for a crop box that doesn't start at 0. */
function origin(page: PDFPage, place: Place) {
  const box = page.getCropBox();
  return { x: box.x + place.x, y: box.y + place.y };
}

function drawMark(page: PDFPage, mark: Mark, box: { x: number; y: number; w: number; h: number }) {
  let minX = 1000, minY = 300, maxX = 0, maxY = 0;
  for (const stroke of mark)
    for (const [px, py] of stroke) {
      minX = Math.min(minX, px!); maxX = Math.max(maxX, px!);
      minY = Math.min(minY, py!); maxY = Math.max(maxY, py!);
    }
  const scale = Math.min(box.w / Math.max(maxX - minX, 1), box.h / Math.max(maxY - minY, 1));
  // Sits on the line, from the left.
  const at = (px: number, py: number) => ({ x: box.x + (px - minX) * scale, y: box.y + (maxY - py) * scale });
  for (const stroke of mark) {
    for (let i = 1; i < stroke.length; i += 1)
      page.drawLine({ start: at(stroke[i - 1]![0]!, stroke[i - 1]![1]!), end: at(stroke[i]![0]!, stroke[i]![1]!), thickness: 1.1, color: INK });
    if (stroke.length === 1) page.drawCircle({ ...at(stroke[0]![0]!, stroke[0]![1]!), size: 0.6, color: INK });
  }
}

function fit(page: PDFPage, font: PDFFont, text: string, x: number, y: number, w: number, size: number, color = INK) {
  const clean = winAnsi(text);
  let s = size;
  while (s > 5 && font.widthOfTextAtSize(clean, s) > w) s -= 0.5;
  page.drawText(clean, { x, y, size: s, font, color });
}

function tiny(page: PDFPage, font: PDFFont, text: string, x: number, y: number) {
  page.drawText(winAnsi(text), { x, y, size: 4.5, font, color: SOFT });
}

/** Characters the standard fonts can draw; others become "?". */
function winAnsi(text: string) {
  return text.normalize("NFC").replace(/[^\x20-\x7e -ÿ–—‘’“”•€]/g, "?");
}

export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((word) => [...word][0]!.toUpperCase())
    .join("")
    .slice(0, 4);
}

function dateOf(iso: string, timeZone = "UTC"): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "short", day: "numeric", timeZone }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}
