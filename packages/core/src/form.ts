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
};

export type FormPage = { page: number; width: number; height: number; text: string };

export type ReadForm = { pages: FormPage[]; spots: Spot[] };

/** At most this many pages, and this many bytes, in an uploaded form. */
export const FORM_PAGES = 60;
export const FORM_BYTES = 15 * 1024 * 1024;

type Line = { text: string; x: number; y: number; w: number; h: number };
type Rule = { x: number; y: number; w: number; label?: string };

let loading: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | undefined;

/** pdf.js, with its worker run in this thread: a bundled host has no worker file to start. */
function pdfjs() {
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
export async function readForm(bytes: Uint8Array): Promise<ReadForm> {
  if (bytes.length > FORM_BYTES) throw new Error(`A form is up to ${FORM_BYTES / 1024 / 1024} MB.`);
  if (!isPdf(bytes)) throw new Error("This is not a PDF.");
  const lib = await pdfjs();
  const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    if (doc.numPages > FORM_PAGES) throw new Error(`A form is up to ${FORM_PAGES} pages. This one has ${doc.numPages}.`);
    const pages: FormPage[] = [];
    const spots: Spot[] = [];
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
      // Fillable fields first: a form made to be signed says exactly where, by name.
      const fields = fieldSpots(n, await page.getAnnotations({ intent: "display" }), x0, y0);
      const rules = [...underscores(items), ...drawnRules(lib, await page.getOperatorList(), x0, y0)];
      const drawn = spotsOn(n, rules, items, width).filter((spot) => !fields.some((field) => overlap(field, spot)));
      const found = [...fields, ...drawn].map((spot, at) => ({ ...spot, id: `p${n}-${at + 1}` }));
      spots.push(...found);
      // Initials on every page are usual on contracts. Where the page has no place for them, suggest the bottom right.
      if (!found.some((spot) => spot.kind === "initials"))
        spots.push({ id: `p${n}-initials`, page: n, kind: "initials", label: "Bottom right of the page (suggested, nothing printed there)", x: round(width - 150), y: 30, w: 110, h: 22, suggested: true });
      pages.push({ page: n, width: round(width), height: round(height), text: lines.map((line) => line.text).join("\n") });
      page.cleanup();
    }
    return { pages, spots };
  } finally {
    await task.destroy();
  }
}

type Annotation = { subtype?: string; fieldType?: string; fieldName?: string; alternativeText?: string; rect?: number[]; readOnly?: boolean; hidden?: boolean };

/** What a field's name or tooltip says goes in it. Names are often run together: Buyer1Initials, SELLER_SIG_2. */
function fieldKind(type: string | undefined, words: string): PlaceKind | undefined {
  if (type === "Sig") return "signature";
  if (type !== "Tx") return undefined;
  const spaced = words.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.\d]+/g, " ");
  if (/initial|\binit\b|\bini\b/i.test(spaced)) return "initials";
  // "Date Signed" is a date, not a signature.
  if (/\bdate\b|\bdated\b/i.test(spaced) && !/birth/i.test(spaced)) return "date";
  if (/\bsig(n|nature|ned)?\b|signature/i.test(spaced)) return "signature";
  return undefined;
}

/** Signature, initials and date fields of a fillable PDF, as spots. A field already filled in is left out. */
function fieldSpots(page: number, annotations: unknown[], x0: number, y0: number): Spot[] {
  const spots: Spot[] = [];
  for (const one of annotations as (Annotation & { fieldValue?: unknown })[]) {
    if (one.subtype !== "Widget" || !one.rect || one.rect.length !== 4 || one.hidden) continue;
    const words = `${one.fieldName ?? ""} ${one.alternativeText ?? ""}`.trim();
    const kind = fieldKind(one.fieldType, words);
    if (!kind) continue;
    if (one.fieldType === "Tx" && typeof one.fieldValue === "string" && one.fieldValue.trim()) continue;
    const [a, b, c, d] = one.rect as [number, number, number, number];
    spots.push({
      id: "",
      page,
      kind,
      label: (one.alternativeText || one.fieldName || kind).slice(0, 120),
      x: round(Math.min(a, c) - x0),
      y: round(Math.min(b, d) - y0),
      w: round(Math.abs(c - a)),
      h: round(Math.abs(d - b)),
      field: (one.fieldName ?? "").slice(0, 120),
    });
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
      rules.push({ x: item.x + per * at, y: item.y, w: per * match[0].length, ...(label ? { label } : {}) });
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

/** Thin horizontal lines and boxes drawn on the page, as rules. */
function drawnRules(lib: { OPS: Record<string, number> }, list: { fnArray: number[]; argsArray: unknown[] }, x0: number, y0: number): Rule[] {
  const { OPS } = lib;
  const rules: Rule[] = [];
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
      if (w >= 40 && h <= 2.5) rules.push({ x: Math.min(ax, bx) - x0, y: Math.min(ay, by) - y0, w });
    }
  }
  // The same rule drawn twice (stroke and fill) counts once.
  return rules.filter((rule, at) => !rules.slice(0, at).some((one) => Math.abs(one.x - rule.x) < 2 && Math.abs(one.y - rule.y) < 2 && Math.abs(one.w - rule.w) < 4));
}

const KINDS: [RegExp, PlaceKind][] = [
  [/initial/i, "initials"],
  [/\bdate\b|\bdated\b/i, "date"],
  [/sign|signature|witness/i, "signature"],
  [/print(ed)? name|\bname\b/i, "name"],
  // A line labelled only with a party ("Buyer: ______") is most often where that party signs.
  [/\b(buyer|seller|purchaser|vendor|landlord|tenant|lessor|lessee|client|owner|borrower|guarantor)s?('s)?\b/i, "signature"],
];

/** Rules with a label that says what goes on them. A rule with no such label is left out: it is for something to fill in. */
function spotsOn(page: number, rules: Rule[], items: Line[], width: number): Spot[] {
  const spots: Spot[] = [];
  const sorted = [...rules].sort((a, b) => b.y - a.y || a.x - b.x);
  const words = (line: Line) => line.text.replace(/_{2,}/g, " ").replace(/\s+/g, " ").trim();
  for (const rule of sorted) {
    if (rule.w > width * 0.95) continue;
    const overlaps = (line: Line) => line.x < rule.x + rule.w - 2 && line.x + line.w > rule.x + 2;
    // A label under the line, as on most signature blocks.
    const below = items.filter((line) => overlaps(line) && words(line) && rule.y - line.y > 0 && rule.y - line.y < 16);
    const top = below.length ? Math.max(...below.map((line) => line.y)) : 0;
    const under = below.filter((line) => top - line.y < 2.5).sort((a, b) => a.x - b.x).map(words).join(" ");
    // Else the words just before it on the same line.
    const before = items
      .filter((line) => Math.abs(line.y - rule.y) < 6 && words(line) && line.x + line.w <= rule.x + 2 && rule.x - (line.x + line.w) < 120)
      .sort((a, b) => b.x - a.x)[0];
    let label = rule.label ?? (under || (before ? words(before) : ""));
    const kind = KINDS.find(([pattern]) => pattern.test(label))?.[1];
    if (!kind) continue;
    label = label.slice(0, 120);
    const h = kind === "signature" ? 28 : 16;
    spots.push({ id: `p${page}-${spots.length + 1}`, page, kind, label, x: round(rule.x), y: round(rule.y + 1), w: round(rule.w), h });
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
    if (hit) form.removeField(field);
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
