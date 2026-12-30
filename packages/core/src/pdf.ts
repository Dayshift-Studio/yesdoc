// Draws a frozen version as a PDF, and adds the signature page after
// signing. The signer is shown the version PDF itself, so the pages they
// read are the pages that get sealed: the signature page is added after
// them and the pages before it are copied as they were.
import fontkit from "@pdf-lib/fontkit";
import { LineCapStyle, PDFDocument, type ColorTypes, type PDFFont, type PDFPage, type RGB, rgb } from "pdf-lib";

import { sameSignerName } from "./codes.ts";
import { amountWithCurrency, money } from "./model.ts";
import type { FrozenDoc } from "./parts.ts";
import { dayIn, rateSays, refundSays, unitWord, type Party } from "@yesdoc/schema";
import { textOn, toHex, type PdfLook } from "./brand.ts";
import { INSTRUMENT, INSTRUMENT_SEMIBOLD, NEWSREADER_TEXT, NEWSREADER_TITLE } from "./pdf-fonts.ts";

/** 2027-06-14 as the page writes it, Jun 14, 2027, wherever it stands in the words. */
const onDay = (words: string) => words.replace(/\b\d{4}-\d\d-\d\d\b/g, (date) => {
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? date : day.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
});

const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

/** What pdf-lib's rgb() makes, made without it: a hosted build loads pdf-lib only when a PDF is drawn. */
export function colour(red: number, green: number, blue: number): RGB {
  return { type: "RGB" as ColorTypes.RGB, red, green, blue };
}

const LETTER: [number, number] = [612, 792];
const MARGIN = 54;
const INK = colour(0.1, 0.1, 0.12);
const SOFT = colour(0.42, 0.42, 0.46);
const RULE = colour(0.82, 0.82, 0.85);
const RED = colour(0.72, 0.1, 0.1);
// The colours of the page: answers carry the same green rule, lines not taken the same grey.
const YES = colour(0.09, 0.41, 0.29);
const OFF = colour(0.6, 0.63, 0.68);

/** A fixed date so the same version always gives the same bytes. */
const FIXED_DATE = new Date("2000-01-01T00:00:00Z");

type Pen = {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  regular: PDFFont;
  bold: PDFFont;
  /** The page sets its titles in a serif; so does the printout. */
  serif: PDFFont;
  /** The agreement's own words, in the page's text serif. */
  prose: PDFFont;
  footer: string;
  /** The sender's colour down the left edge of every page, when the agreement wears their brand. */
  spine?: ReturnType<typeof rgb>;
};

const CHARSETS = new WeakMap<PDFFont, Set<number>>();

const UNICODE_FALLBACKS: Record<string, string> = {
  "\u00A0": " ",
  "\u2000": " ",
  "\u2001": " ",
  "\u2002": " ",
  "\u2003": " ",
  "\u2004": " ",
  "\u2005": " ",
  "\u2006": " ",
  "\u2007": " ",
  "\u2008": " ",
  "\u2009": " ",
  "\u200A": " ",
  "\u202F": " ",
  "\u205F": " ",
  "\u3000": " ",
  "\u00AD": "",
  "\u200B": "",
  "\u200C": "",
  "\u200D": "",
  "\uFEFF": "",
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u201B": "'",
  "\u201F": '"',
  "\u2032": "'",
  "\u2033": '"',
  "\u2190": "<-",
  "\u2192": "->",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2713": "v",
  "\u2714": "v",
  "\u2715": "x",
  "\u0110": "D",
  "\u0111": "d",
  "\u0126": "H",
  "\u0127": "h",
  "\u0131": "i",
  "\u0141": "L",
  "\u0142": "l",
  "\u014A": "N",
  "\u014B": "n",
  "\u0166": "T",
  "\u0167": "t",
};

/** Text the standard fonts can draw; common Unicode spaces, dashes and Latin letters fold cleanly before falling back to "?". */
function safe(font: PDFFont, text: string) {
  let known = CHARSETS.get(font);
  if (!known) {
    known = new Set(font.getCharacterSet());
    CHARSETS.set(font, known);
  }
  return [...text.normalize("NFC")]
    .map((ch) => {
      if (ch === "\n") return " ";
      if (known.has(ch.codePointAt(0)!)) return ch;
      if (ch in UNICODE_FALLBACKS) return UNICODE_FALLBACKS[ch]!;
      const stripped = [...ch.normalize("NFD")].filter((c) => !/\p{M}/u.test(c)).join("");
      if (stripped && [...stripped].every((c) => known!.has(c.codePointAt(0)!))) return stripped;
      return "?";
    })
    .join("");
}

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of safe(font, para).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      // A URL, project code or receipt reference may have no spaces. Split
      // only where needed. Don't insert hyphens into the reference itself.
      if (font.widthOfTextAtSize(word, size) > width) {
        const chars = [...word];
        for (let start = 0; start < chars.length;) {
          let low = start + 1;
          let high = Math.min(chars.length, start + Math.ceil(width));
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (font.widthOfTextAtSize(chars.slice(start, mid).join(""), size) <= width) low = mid;
            else high = mid - 1;
          }
          line = chars.slice(start, low).join("");
          if (low < chars.length) lines.push(line);
          start = low;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}

function newPage(pen: Pen) {
  pen.page = pen.doc.addPage(LETTER);
  pen.y = LETTER[1] - MARGIN;
  paintSpine(pen);
}

/** The brand's spine: its colour down the left edge, as on the client's page. */
function paintSpine(pen: Pen) {
  if (pen.spine) pen.page.drawRectangle({ x: 0, y: 0, width: SPINE, height: LETTER[1], color: pen.spine });
}
const SPINE = 22;

function room(pen: Pen, needed: number) {
  if (pen.y - needed < MARGIN + 24) newPage(pen);
}

function text(pen: Pen, value: string, opts: { size?: number; bold?: boolean; serif?: boolean; prose?: boolean; x?: number; width?: number; color?: ReturnType<typeof rgb>; gap?: number } = {}) {
  const size = opts.size ?? 10;
  const font = opts.serif ? pen.serif : opts.prose ? pen.prose : opts.bold ? pen.bold : pen.regular;
  const x = opts.x ?? MARGIN;
  const width = opts.width ?? LETTER[0] - MARGIN - x;
  for (const line of wrap(font, value, size, width)) {
    room(pen, size * 1.4);
    pen.page.drawText(line, { x, y: pen.y - size, size, font, color: opts.color ?? INK });
    pen.y -= size * 1.4;
  }
  pen.y -= opts.gap ?? 0;
}

function rule(pen: Pen, gap = 8) {
  room(pen, gap * 2);
  pen.y -= gap;
  pen.page.drawLine({ start: { x: MARGIN, y: pen.y }, end: { x: LETTER[0] - MARGIN, y: pen.y }, thickness: 0.6, color: RULE });
  pen.y -= gap;
}

const PRINT_WIDTH = LETTER[0] - 2 * MARGIN;
const GUTTER = 12;
type Column = { text: string; width: number; size?: number };

function labelWidth(columns: Column[]) {
  return PRINT_WIDTH - columns.reduce((sum, column) => sum + column.width + GUTTER, 0);
}

/** Reserve the numeric columns first. Both the description and the values
 * can wrap. Advance once per printed line so adjacent cells never overlap
 * and multi-page rows don't paint on the footer. */
function tableRow(pen: Pen, label: string, values: Column[], style: {
  size?: number; font?: PDFFont; color?: RGB; gap?: number; strike?: boolean; rightLabel?: boolean;
} = {}) {
  const size = style.size ?? 10, font = style.font ?? pen.regular, color = style.color ?? INK;
  const width = labelWidth(values);
  let x = MARGIN;
  const cells = [{ text: label, width }, ...values].map((cell: Column, i) => {
    const points = cell.size ?? size;
    const box = { start: x, end: x + cell.width, points, right: i > 0 || style.rightLabel,
      lines: wrap(font, cell.text, points, cell.width) };
    x += cell.width + GUTTER;
    return box;
  });
  const count = Math.max(...cells.map(cell => cell.lines.length)), height = size * 1.4;
  const gap = style.gap ?? 4;
  if (count * height + gap < LETTER[1] - 2 * MARGIN - 24) room(pen, count * height + gap);
  // Allocate rows by line, then draw each cell in reading order. PDF
  // readers should never insert dates or prices into a wrapped sentence.
  const rows = Array.from({ length: count }, () => {
    room(pen, height);
    const row = { page: pen.page, top: pen.y };
    pen.y -= height;
    return row;
  });
  for (const cell of cells) {
    for (const [i, value] of cell.lines.entries()) {
      if (!value) continue;
      const { page, top } = rows[i]!;
      const length = font.widthOfTextAtSize(value, cell.points);
      const left = cell.right ? cell.end - length : cell.start;
      page.drawText(value, { x: left, y: top - cell.points, size: cell.points, font, color });
      if (style.strike && !cell.right) {
        const y = top - cell.points * .65;
        page.drawLine({ start: { x: left, y }, end: { x: left + length, y }, thickness: .6, color });
      }
    }
  }
  pen.y -= gap;
}

function tableHead(pen: Pen, title: string, columns: Column[]) {
  const heading = wrap(pen.bold, title, 8, labelWidth(columns));
  room(pen, 16 + heading.length * 8 * 1.4 + 8 + 18);
  rule(pen);
  tableRow(pen, title, columns, { size: 8, font: pen.bold, color: SOFT, gap: 0 });
  rule(pen, 4);
}

/** Numbers the pages from `first` on. Pages before it are left as they are. */
function footers(pen: Pen, first = 0) {
  const pages = pen.doc.getPages();
  pages.forEach((page, i) => {
    if (i < first) return;
    const lines = wrap(pen.regular, `${pen.footer} · page ${i + 1} of ${pages.length}`, 7, PRINT_WIDTH);
    // Keep page and version details visible even for an unusually long title.
    const shown = lines.length <= 3 ? lines : [lines[0]!, "…", lines.at(-1)!];
    shown.forEach((line, j) => page.drawText(line, {
      x: MARGIN, y: MARGIN - 20 + (shown.length - j - 1) * 10, size: 7, font: pen.regular, color: SOFT,
    }));
  });
}

async function start(footer: string) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("yesdoc");
  doc.setCreator("yesdoc");
  // The page's own faces, subset to what this document uses.
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(bytesOf(INSTRUMENT), { subset: true });
  const bold = await doc.embedFont(bytesOf(INSTRUMENT_SEMIBOLD), { subset: true });
  const serif = await doc.embedFont(bytesOf(NEWSREADER_TITLE), { subset: true });
  const prose = await doc.embedFont(bytesOf(NEWSREADER_TEXT), { subset: true });
  const pen: Pen = { doc, page: doc.addPage(LETTER), y: LETTER[1] - MARGIN, regular, bold, serif, prose, footer };
  return pen;
}

/** The version as the signer will read it. Same version, same bytes. */
export async function drawVersion(frozen: FrozenDoc, versionFingerprint: string, inked?: InkedSample, look?: PdfLook): Promise<Uint8Array> {
  const pen = await start(`${frozen.title} · version ${frozen.n} · ${versionFingerprint.slice(0, 16)}`);
  pen.doc.setTitle(safe(pen.regular, `${frozen.title} (version ${frozen.n})`));

  // A brand runs down the spine of every page, in its cover colour, as on the client's page.
  if (look?.spine) {
    pen.spine = rgb(...look.spine);
    paintSpine(pen);
  }
  // A sans brand sets its titles in a sans; a serif one in the page's serif.
  if (look && !look.serif) pen.serif = pen.bold;
  // The same order as the page: the letterhead and its rule, the title, then who it is for, from whom and when.
  if (look) await letterhead(pen, frozen.from, look);
  else {
    text(pen, frozen.from.name, { size: 11, bold: true });
    for (const part of [frozen.from.address, frozen.from.phone, frozen.from.email]) if (part) text(pen, part, { color: SOFT });
  }
  // The letterhead's rule: the sender's colour when they have one, the print's when not.
  pen.y -= 2;
  pen.page.drawLine({ start: { x: MARGIN, y: pen.y }, end: { x: LETTER[0] - MARGIN, y: pen.y }, thickness: look ? 2 : 0.8, color: look ? rgb(...look.accent) : INK });
  pen.y -= 26;
  text(pen, frozen.title, { size: 24, serif: true, gap: 4, color: INK });
  text(pen, `Prepared for ${frozen.to.name} by ${frozen.from.name}, ${onDay(frozen.date)}. Version ${frozen.n}.`, { color: SOFT, gap: 2 });
  if (frozen.to.address) text(pen, `${frozen.to.name}, ${frozen.to.address}`, { color: SOFT });
  pen.y -= 8;

  if (frozen.change) {
    // A change order opens with what it changes, so the signed pages say it themselves.
    const { k, since, note, changes, wasTotalCents } = frozen.change;
    rule(pen, 6);
    text(pen, `Change order ${k}`, { size: 14, bold: true, gap: 2 });
    text(pen, `This changes version ${since}, which was signed. Version ${since} stands until this change order is signed. Signing it makes this document, version ${frozen.n}, the agreement.`, { gap: 6 });
    if (note) {
      text(pen, `${frozen.from.name} says`, { size: 8, bold: true, color: SOFT });
      text(pen, note, { gap: 6 });
    }
    text(pen, "What changes", { size: 8, bold: true, color: SOFT });
    if (changes.length === 0) text(pen, "Nothing in the document itself reads differently.");
    for (const change of changes) {
      room(pen, 14);
      text(pen, "-", { x: MARGIN });
      pen.y += 14;
      text(pen, change, { x: MARGIN + 12 });
    }
    if (frozen.parts.some((part) => part.kind === "lines")) {
      pen.y -= 4;
      const total = money(frozen.totalCents, frozen.currency);
      text(pen, frozen.change.wasUnpriced ? `New total ${total}. Version ${since} did not specify a total.`
        : `Total: ${total}, was ${money(wasTotalCents, frozen.currency)} in version ${since}.`, { bold: true });
    }
    rule(pen, 6);
    text(pen, `The whole document as changed (version ${frozen.n})`, { size: 8, bold: true, color: SOFT, gap: 4 });
  }

  const cash = (cents: number) => money(cents, frozen.currency);
  const amountWidth = (cents: number) => Math.ceil(pen.regular.widthOfTextAtSize(cash(cents), 10));
  const sum = (label: string, cents: number, bold = false) => {
    const font = bold ? pen.serif : pen.regular, size = bold ? 12 : 10;
    const value = bold ? amountWithCurrency(cents, frozen.currency) : cash(cents);
    const width = Math.max(86, Math.ceil(font.widthOfTextAtSize(value, size)));
    tableRow(pen, label, [{ text: value, width }], { font, size, rightLabel: true, gap: 2 });
  };
  const label = (value: string) => text(pen, value, { size: 8, bold: true, color: SOFT });
  /** An answer, set in from a green rule as on the page. The rule is left off if the answer runs over a page. */
  const answered = (draw: (x: number) => void) => {
    pen.y -= 6;
    room(pen, 40);
    const page = pen.page;
    const top = pen.y;
    draw(MARGIN + 12);
    if (pen.page === page) page.drawLine({ start: { x: MARGIN + 1, y: top + 1 }, end: { x: MARGIN + 1, y: pen.y + 3 }, thickness: 2.4, color: YES });
    pen.y -= 6;
  };
  // The totals go under the last priced lines, since they cover all of them.
  const lastLines = frozen.parts.findLast((part) => part.kind === "lines");

  for (const part of frozen.parts) {
    switch (part.kind) {
      case "heading":
        pen.y -= 10;
        room(pen, 40);
        text(pen, part.text, { size: 14, serif: true, gap: 2 });
        break;
      case "text":
        text(pen, part.text, { size: 10.5, prose: true, gap: 6 });
        break;
      case "notice":
        pen.y -= 10;
        // Required notices are set at 12 points or more.
        text(pen, part.text, { size: 12, bold: true });
        break;
      case "lines": {
        const quantities = part.lines.map(line => `${line.qty}${line.unit ? ` ${unitWord(line.qty, line.unit)}` : ""}`);
        const qty = Math.min(100, Math.max(22, ...quantities.map(q => Math.ceil(pen.regular.widthOfTextAtSize(safe(pen.regular, q), 10)))));
        const each = Math.max(68, ...part.lines.map(line => amountWidth(line.unitCents)));
        const amount = Math.max(86, ...part.lines.map(line => amountWidth(line.cents)));
        const columns = (a: string, b: string, c: string) => [{ text: a, width: qty }, { text: b, width: each }, { text: c, width: amount }];
        tableHead(pen, part.title ?? "Item", columns("Qty", "Each", "Amount"));
        for (const [i, line] of part.lines.entries()) {
          tableRow(pen, line.text, columns(quantities[i]!, cash(line.unitCents), cash(line.cents)), { gap: line.features?.length ? 0 : 4 });
          for (const point of line.features ?? []) text(pen, `- ${point}`, { size: 8.5, x: MARGIN + 10, width: 290, color: SOFT });
          if (line.features?.length) pen.y -= 4;
        }
        // A line the signer did not take stays next to the ones they accepted.
        for (const item of part.left)
          tableRow(pen, item.text, columns("", "", "not taken"), { strike: true, color: OFF });
        if (part === lastLines) room(pen, 8 + 16 + (frozen.taxBps > 0 || frozen.taxLabel ? 16 : 0) + 19);
        rule(pen, 4);
        if (part === lastLines) {
          sum("Subtotal", frozen.subtotalCents);
          if (frozen.taxBps > 0 || frozen.taxLabel)
            sum(`${frozen.taxLabel ?? "Tax"} (${rateSays({ bps: frozen.taxBps, bpsHundredths: frozen.taxBpsHundredths })})${frozen.taxNumber ? `, no. ${frozen.taxNumber}` : ""}`, frozen.taxCents);
          sum("Total", frozen.totalCents, true);
        }
        pen.y -= 6;
        break;
      }
      case "choice":
        answered((x) => {
          text(pen, part.ask, { size: 9, bold: true, color: SOFT, x });
          text(pen, part.picked.text, { bold: true, x });
          if (part.left.length) text(pen, `Not chosen: ${part.left.map((option) => option.text).join("; ")}`, { size: 8, color: SOFT, x });
        });
        break;
      case "field":
        answered((x) => {
          text(pen, part.ask, { size: 9, bold: true, color: SOFT, x });
          if (part.value === undefined) text(pen, "Left blank", { size: 8, color: SOFT, x });
          else text(pen, part.type === "date" ? onDay(String(part.value)) : String(part.value), { bold: true, x });
        });
        break;
      case "schedule": {
        const amount = Math.max(86, ...part.steps.map(step => amountWidth(step.cents ?? 0)));
        tableHead(pen, part.title ?? "Schedule", [{ text: "Due", width: 164 }, { text: "Amount", width: amount }]);
        for (const step of part.steps) {
          const dueRule = step.date && step.due && step.due !== step.date ? step.due : undefined;
          tableRow(pen, step.text, [
            { text: onDay(step.date ?? step.due ?? ""), width: 164, size: 9 },
            { text: step.cents === undefined ? "" : cash(step.cents), width: amount },
          ], { gap: dueRule ? 0 : 4 });
          if (dueRule) text(pen, onDay(dueRule), { size: 8, color: SOFT, width: 230, gap: 4 });
        }
        rule(pen, 4);
        pen.y -= 6;
        break;
      }
      case "ladder": {
        tableHead(pen, part.title ?? "Cancelling", [{ text: "Cancel by", width: 164 }, { text: "Refund", width: 86 }]);
        for (const rung of part.rungs) {
          tableRow(pen, rung.span, [
            { text: onDay(rung.until ?? ""), width: 164, size: 9 },
            { text: refundSays(rung.percent), width: 86 },
          ]);
        }
        rule(pen, 4);
        pen.y -= 6;
        break;
      }
      case "term": {
        rule(pen);
        room(pen, 14);
        text(pen, part.title ?? "Term", { size: 8, bold: true, color: SOFT, gap: 4 });
        text(pen, part.term.says, { gap: 4 });
        const days = [part.term.starts && `Starts ${onDay(part.term.starts)}`, part.term.ends && `${part.term.renews ? "Renews after" : "Ends"} ${onDay(part.term.ends)}`, part.term.noticeBy && `Notice by ${onDay(part.term.noticeBy)}`].filter(Boolean).join("  ·  ");
        if (days) text(pen, days, { size: 9, color: SOFT, gap: 4 });
        pen.y -= 6;
        break;
      }
      case "acknowledge":
        answered((x) => {
          // A tick, drawn, since the standard fonts have no check mark.
          const top = pen.y - 2;
          pen.page.drawLine({ start: { x: x + 1, y: top - 5 }, end: { x: x + 3.5, y: top - 8 }, thickness: 1.3, color: YES });
          pen.page.drawLine({ start: { x: x + 3.5, y: top - 8 }, end: { x: x + 8, y: top - 1.5 }, thickness: 1.3, color: YES });
          text(pen, part.text, { x: x + 16 });
        });
        break;
    }
  }
  if (inked) signedHere(pen, inked);
  footers(pen);
  return pen.doc.save({ useObjectStreams: false });
}

/** The sender's name, mark and contact details share one measured area.
 * Long contacts move below the mark rather than losing part of an address. */
async function letterhead(pen: Pen, from: Party, look: PdfLook) {
  const image = look.image;
  // Typed wordmarks come in colours chosen for white paper.
  const mark = image ? undefined : look.wordmark;
  const band = mark ? undefined : look.band;
  const pad = band ? 12 : 0, inner = PRINT_WIDTH - 2 * pad;
  const onBand = band && (textOn(toHex([band[0] * 255, band[1] * 255, band[2] * 255])) === "#ffffff"
    ? rgb(1, 1, 1) : rgb(0.067, 0.067, 0.067));
  const contact = [from.address, from.phone, from.email].filter((line): line is string => Boolean(line));
  const side = contact.flatMap(line => wrap(pen.regular, line, 8.5, PRINT_WIDTH));
  const sideWidth = Math.max(0, ...side.map(line => pen.regular.widthOfTextAtSize(line, 8.5)));
  // A wide logo is the whole mark. A square one sits beside the company name.
  const h = !image ? 0 : image.wide ? Math.min(46, 190 * image.h / image.w) : 40;
  const w = image ? h * image.w / image.h : 0;
  const runs = mark?.map(run => {
    const font = run.bold ? pen.bold : pen.regular;
    return { font, text: safe(font, run.text), color: rgb(...run.color) };
  });
  const markWidth = runs?.reduce((total, run) => total + run.font.widthOfTextAtSize(run.text, 20), 0) ?? 0;
  const below = side.length > 4 || sideWidth > 220 || (side.length > 0 && markWidth + GUTTER + sideWidth > inner);
  const width = inner - (below || !side.length ? 0 : sideWidth + GUTTER);
  const size = image ? 13 : 16, offset = image ? w + 10 : 0;
  const name = runs || image?.wide ? [] : wrap(pen.serif, from.name.replace(/\s+/g, " "), size, width - offset);
  const nameHeight = name.length * size * 1.3;
  const height = Math.max(22, h, nameHeight, below ? 0 : side.length * 12);
  const x = MARGIN + pad, top = pen.y - pad;
  if (band) pen.page.drawRectangle({ x: MARGIN, y: top - height - pad, width: PRINT_WIDTH, height: height + 2 * pad, color: rgb(...band) });
  if (image) {
    const art = image.png ? await pen.doc.embedPng(image.bytes) : await pen.doc.embedJpg(image.bytes);
    pen.page.drawImage(art, { x, y: top - (height + h) / 2, width: w, height: h });
  }
  if (runs) {
    let left = x;
    const points = 20 * Math.min(1, width / markWidth);
    for (const run of runs) {
      pen.page.drawText(run.text, { x: left, y: top - height / 2 - points * 0.35, size: points, font: run.font, color: run.color });
      left += run.font.widthOfTextAtSize(run.text, points);
    }
  }
  name.forEach((line, i) => pen.page.drawText(line, {
    x: x + offset, y: top - (height - nameHeight) / 2 - size - i * size * 1.3,
    size, font: pen.serif, color: onBand ?? rgb(...(image ? look.ink : look.accent)),
  }));
  if (!below) side.forEach((line, i) => pen.page.drawText(line, {
    x: x + inner - pen.regular.widthOfTextAtSize(line, 8.5), y: top - (height - side.length * 12) / 2 - 8.5 - i * 12,
    size: 8.5, font: pen.regular, color: onBand ?? SOFT,
  }));
  pen.y = top - height - pad - 8;
  if (image?.wide || mark) text(pen, from.name, { size: 9, color: SOFT });
  if (below) for (const line of contact) text(pen, line, { size: 8.5, color: SOFT });
  if (below || image?.wide || mark) pen.y -= 4;
}

export type InkedSample = { name: string; on: string; mark: Mark; note?: string };

/** Draws a pen mark smoothly with quadratic midpoint curves and round line caps. */
export function drawSmoothMark(
  page: PDFPage,
  mark: Mark,
  at: (px: number, py: number) => { x: number; y: number },
  options: { thickness: number; color: ReturnType<typeof rgb> },
) {
  const { thickness, color } = options;
  const line = (start: { x: number; y: number }, end: { x: number; y: number }) =>
    page.drawLine({ start, end, thickness, color, lineCap: LineCapStyle.Round });
  for (const stroke of mark) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      const p = at(stroke[0]![0] ?? 0, stroke[0]![1] ?? 0);
      page.drawCircle({ ...p, size: thickness * 0.55, color });
      continue;
    }
    if (stroke.length === 2) {
      line(at(stroke[0]![0] ?? 0, stroke[0]![1] ?? 0), at(stroke[1]![0] ?? 0, stroke[1]![1] ?? 0));
      continue;
    }
    const pts = stroke.map((p) => at(p[0] ?? 0, p[1] ?? 0));
    let from = pts[0]!;
    for (let i = 1; i < pts.length - 1; i += 1) {
      const ctrl = pts[i]!;
      const next = pts[i + 1]!;
      const to = i === pts.length - 2 ? next : { x: (ctrl.x + next.x) / 2, y: (ctrl.y + next.y) / 2 };
      const steps = 4;
      let prev = from;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const u = 1 - t;
        const cur = {
          x: u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x,
          y: u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y,
        };
        line(prev, cur);
        prev = cur;
      }
      from = to;
    }
  }
}

function signedHere(pen: Pen, inked: InkedSample) {
  const w = 220;
  const h = 66;
  room(pen, h + 70);
  pen.y -= 18;
  const top = pen.y;
  const scale = w / 1000;
  drawSmoothMark(pen.page, inked.mark, (px, py) => ({ x: MARGIN + px * scale, y: top - py * scale }), { thickness: 1.2, color: INK });
  pen.y = top - h;
  pen.page.drawLine({ start: { x: MARGIN, y: pen.y }, end: { x: MARGIN + w, y: pen.y }, thickness: 0.6, color: INK });
  pen.y -= 14;
  text(pen, inked.name, { bold: true, gap: 2 });
  text(pen, `Signed ${inked.on}`, { color: SOFT, gap: 14 });
  if (inked.note) text(pen, inked.note, { size: 8, color: SOFT });
}

/** A drawn mark: strokes of points in a 1000 x 300 box, top left origin. */
export type Mark = number[][][];

export function checkMark(mark: unknown): Mark {
  if (!Array.isArray(mark) || mark.length === 0 || mark.length > 200) throw new Error("A signature needs 1 to 200 strokes");
  let points = 0;
  for (const stroke of mark) {
    if (!Array.isArray(stroke) || stroke.length === 0) throw new Error("A stroke needs points");
    for (const point of stroke) {
      if (!Array.isArray(point) || point.length !== 2) throw new Error("A point is two numbers");
      const [x, y] = point as unknown[];
      if (!Number.isInteger(x) || !Number.isInteger(y) || (x as number) < 0 || (x as number) > 1000 || (y as number) < 0 || (y as number) > 300)
        throw new Error("Points are whole numbers inside the pad");
      points += 1;
    }
  }
  if (points < 2 || points > 20000) throw new Error("A signature needs 2 to 20,000 points");
  return mark as Mark;
}

/** One person's signature on a version. */
export type SignatureMark = {
  /** The signer as the business named them. */
  signerName: string;
  typedName: string;
  proof: string;
  signedAt: string;
  /** What they drew. Absent when they signed in ink on the pages before. */
  mark?: Mark;
  /** Form fields this signer completed before signing, listed verbatim on the certificate. */
  fields?: { label: string; value: string; page: number }[];
};

/** The neutral notes YesDoc wrote on the version, the same for both sides, as the signature page names them. */
export type PlainReadFact = { sha256: string; notes: number; model: string };

export type SignatureFacts = {
  /** Where the agreement's days are counted. Signing times are shown there, beside the exact time in UTC. */
  timeZone?: string;
  /** Set when both sides were shown YesDoc's plain read of this version. */
  plainRead?: PlainReadFact;
  title: string;
  n: number;
  versionFingerprint: string;
  shownPdfSha256: string;
  shownPages: number;
  /** Everyone who has signed this version so far, in the order they signed. */
  signatures: SignatureMark[];
  /** Signers still to sign this version, by name. */
  waiting?: string[];
  /** Set when the pages before are an uploaded form, signed on its own pages. */
  form?: { name?: string; sha256: string; signedOnPaper?: boolean };
  consent: string;
  logHead: string;
  logLength: number;
  /** Who seals the file, or nothing for a sample that is never sealed. */
  sealedBy: string | undefined;
  verifyUrl?: string;
  demo: boolean;
};

/** The pages the signer was shown, unchanged, then the signature page. */
export async function addSignaturePage(shown: Uint8Array, facts: SignatureFacts): Promise<PDFDocument> {
  const source = await PDFDocument.load(shown, { updateMetadata: false });
  const pen = await start(`${facts.title} · version ${facts.n} · ${facts.form ? "signing certificate" : "signature page"}`);
  pen.doc.removePage(0);
  const copied = await pen.doc.copyPages(source, source.getPageIndices());
  for (const page of copied) pen.doc.addPage(page);
  pen.doc.setTitle(safe(pen.regular, `${facts.title} (version ${facts.n}, signed)`));
  newPage(pen);

  if (facts.demo) {
    text(pen, "DEMO: the code was shown on screen. This page carries no proof of who signed.", { size: 11, bold: true, color: RED, gap: 8 });
  }
  text(pen, facts.form ? "Signing certificate" : "Signature page", { size: 18, bold: true, gap: 6 });
  const pages = facts.shownPages === 1 ? "page" : `${facts.shownPages} pages`;
  const are = facts.shownPages === 1 ? "is" : "are";
  const hasFields = facts.signatures.some((one) => one.fields && one.fields.length > 0);
  const prefilled = facts.form && facts.form.sha256 !== facts.shownPdfSha256;
  text(
    pen,
    facts.form?.signedOnPaper
      ? `${facts.title}, version ${facts.n}. The ${pages} before this one ${are} the agreement as the business recorded it, signed in ink, in person. Nothing on ${facts.shownPages === 1 ? "it" : "them"} was changed.`
      : facts.form
      ? `${facts.title}, version ${facts.n}. The ${pages} before this one ${are} the form ${facts.form.name ? `"${facts.form.name}" ` : ""}${prefilled ? "as completed by the sender before signing" : "as uploaded"}, with each signature, set of initials, name${hasFields ? ", date and filled field" : " and date"} drawn at the place marked for that signer. Nothing else on ${facts.shownPages === 1 ? "it" : "them"} was changed.`
      : `${facts.title}, version ${facts.n}. The ${pages} before this one ${are} the version ${facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? "every signer was" : "the signer was"} shown, unchanged.`,
    { gap: 10 },
  );

  const fact = (label: string, value: string) => {
    text(pen, label, { size: 8, bold: true, color: SOFT });
    text(pen, value, { size: 9, gap: 4 });
  };
  for (const one of facts.signatures) {
    room(pen, facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? 160 : 190);
    text(pen, "Signed by", { size: 8, bold: true, color: SOFT });
    text(pen, one.typedName, { size: 14, bold: true });
    if (!sameSignerName(one.typedName, one.signerName))
      text(pen, `Sent to: ${one.signerName}`, { color: SOFT });

    // With several signers the boxes are smaller, so the certificate stays on one page.
    const box = facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? { x: MARGIN, w: 200, h: 60 } : { x: MARGIN, w: 300, h: 90 };
    room(pen, box.h + 20);
    const top = pen.y - 6;
    pen.page.drawRectangle({ x: box.x, y: top - box.h, width: box.w, height: box.h, borderColor: RULE, borderWidth: 0.6 });
    const scale = box.w / 1000;
    if (one.mark) drawSmoothMark(pen.page, one.mark, (px, py) => ({ x: box.x + px * scale, y: top - py * scale }), { thickness: 1.4, color: INK });
    else pen.page.drawText(safe(pen.regular, "Signed in ink on the pages before"), { x: box.x + 10, y: top - box.h / 2 - 4, size: 10, font: pen.regular, color: SOFT });
    pen.y = top - box.h - 14;
    fact(one.mark ? "Confirmed by" : "How it was signed", one.proof);
    fact("Signed at", signedWhen(one.signedAt, facts.timeZone));
    if (one.fields?.length) {
      text(pen, "Filled in on the form", { size: 8, bold: true, color: SOFT });
      for (const entry of one.fields) {
        text(pen, `• ${entry.label} (page ${entry.page}): ${entry.value}`, { size: 9, gap: 2 });
      }
      pen.y -= 2;
    }
    pen.y -= 8;
  }
  if (facts.waiting?.length) fact("Still to sign", facts.waiting.join(", "));
  fact(facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? "What each signer agreed to" : "What the signer agreed to", facts.consent);
  if (facts.plainRead)
    fact(
      "YesDoc's plain read, shown to both sides",
      `${facts.plainRead.notes} ${facts.plainRead.notes === 1 ? "note" : "notes"} written by YesDoc with ${facts.plainRead.model}, working for neither side, and shown the same to the sender and the signer. They explain the agreement; they are not part of it. SHA-256 ${facts.plainRead.sha256}`,
    );
  fact("Version fingerprint (SHA-256 of the frozen version)", facts.versionFingerprint);
  if (facts.form) fact("Form fingerprint (SHA-256 of the PDF as uploaded, before signing)", facts.form.sha256);
  if (!facts.form || prefilled) fact("Shown pages fingerprint (SHA-256 of the PDF the signer was shown)", facts.shownPdfSha256);
  fact(`Log head before ${facts.signatures.length > 1 ? "the last signature" : "signing"} (${facts.logLength} ${facts.logLength === 1 ? "entry" : "entries"})`, facts.logHead);
  pen.y -= 6;
  if (facts.sealedBy) text(pen, `This file is sealed by ${facts.sealedBy}. The seal makes it tamper-evident: any change after sealing shows in a PDF reader as a broken seal.${facts.verifyUrl ? ` Check it at ${facts.verifyUrl}.` : ""}`, { size: 9, color: SOFT });
  else text(pen, "A sample. This file is not sealed and proves nothing.", { size: 9, color: SOFT });
  // The shown pages keep the footer they were read with: nothing is drawn on them.
  footers(pen, copied.length);
  return pen.doc;
}

/** What an invoice or a receipt says. Neither is signed by anyone: the
 * business issues it, and the install seals it. */
export type StatementFacts = {
  /** Where the agreement's days are counted. */
  timeZone?: string;
  kind: "invoice" | "receipt";
  /** The invoice's number within the document. */
  i: number;
  /** Identifier assigned across this business's agreements. */
  number?: string;
  /** The document it belongs to. */
  title: string;
  from: Party;
  to: Party;
  currency: string;
  /** When it was issued, or when the payment was recorded. */
  at: string;
  /** The amount invoiced, or the amount received. */
  amountCents: number;
  /** An invoice's due date (YYYY-MM-DD). */
  due?: string;
  note?: string;
  /** The signed version it is under. `totalCents` is left out when the document has no priced lines. */
  version: { n: number; signedAt: string; fingerprint: string; totalCents?: number; earlier?: boolean };
  /** What it comes to today, once a renewal has added months or an early end has stopped payments. */
  agreedCents?: number;
  /** For a receipt: the invoice's amount and what has been received on it, this payment included. */
  invoice?: { amountCents: number; paidCents: number; collectibleCents?: number };
  /** For a receipt for a step of the schedule: the step, its amount, what is
   * now paid on it, how the money came and who vouches for it. */
  step?: { text: string; cents: number; paidCents: number; method: string; paidOn: string; reference?: string; heldBy?: string; source: "recorded" | "stripe" };
  /** Tax included in this transaction. Missing cents means no reliable split. */
  tax?: { label: string; bps: number; bpsHundredths?: number; cents?: number; number?: string };
  includesTrust?: boolean;
  /** Direct scheduled payments, net of refunds, excluding any invoice payments. */
  netStepCents?: number;
  /** Across the document, this one included. */
  invoicedCents: number;
  paidCents: number;
  logHead: string;
  logLength: number;
  sealedBy: string;
  verifyUrl?: string;
};

/** "December 27, 2026 at 8:14 PM MST (2026-12-28T03:14:00.000Z)": the time where it was signed, then the exact one. */
function signedWhen(iso: string, timeZone?: string): string {
  if (!timeZone || timeZone === "UTC") return iso;
  const at = new Date(iso);
  const day = at.toLocaleDateString("en-US", { timeZone, dateStyle: "long" });
  const time = at.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(/\u202f/g, " ");
  return `${day} at ${time} (${iso})`;
}

/** One page: an invoice under a signed agreement, or the receipt for a payment on one. */
export async function drawStatement(facts: StatementFacts): Promise<PDFDocument> {
  const number = facts.number ?? facts.i;
  const name = facts.kind === "invoice" ? `Invoice ${number}` : facts.step ? `Receipt: ${facts.step.text}` : `Receipt for invoice ${number}`;
  const pen = await start(`${facts.title} · ${name.toLowerCase()}`);
  pen.doc.setTitle(safe(pen.regular, `${facts.title} (${name.toLowerCase()})`));
  const cash = (cents: number) => money(cents, facts.currency);

  text(pen, name, { size: 18, bold: true, gap: 2 });
  text(pen, `${facts.title}, version ${facts.version.n}, signed ${dayIn(new Date(facts.version.signedAt), facts.timeZone ?? "UTC")}`, { color: SOFT, gap: 10 });

  const party = (label: string, who: Party) => {
    text(pen, label, { size: 8, bold: true, color: SOFT });
    text(pen, who.name, { bold: true });
    if (who.address) text(pen, who.address);
    if (who.email) text(pen, who.email);
    pen.y -= 6;
  };
  party("From", facts.from);
  party(facts.kind === "invoice" ? "Bill to" : facts.step?.heldBy ? "Client" : "Received from", facts.to);
  rule(pen);

  const row = (label: string, value: string, bold = false) => {
    tableRow(pen, label, [{ text: value, width: 220 }], {
      font: bold ? pen.bold : pen.regular, size: bold ? 12 : 10, gap: 3,
    });
  };
  if (facts.tax) {
    const { label, cents, number: registration } = facts.tax;
    const rate = `${label} (${rateSays(facts.tax)})`;
    if (cents !== undefined) {
      row(facts.step ? "Share before tax" : "Before tax", cash(facts.amountCents - cents));
      row(facts.step ? `${rate} share of signed price` : `${rate} included in this ${facts.kind === "invoice" ? "invoice" : "payment"}`, cash(cents));
      if (facts.step) text(pen, "This allocation helps reconcile the signed price. It does not establish when tax is due.", { size: 9, color: SOFT, gap: 4 });
    } else {
      text(pen, `The signed agreement lists ${rate}. The tax share of this amount is unavailable.`, { size: 9, color: SOFT });
    }
    if (registration) text(pen, `${label} registration no. ${registration}`, { size: 9, color: SOFT, gap: 4 });
  }
  if (facts.kind === "invoice") {
    row("Amount due", amountWithCurrency(facts.amountCents, facts.currency), true);
    if (facts.due) row("Due", facts.due);
  } else {
    row(facts.step?.heldBy ? `Held in trust by ${facts.step.heldBy}` : "Payment received", amountWithCurrency(facts.amountCents, facts.currency), true);
    if (facts.step) {
      row("Paid on", facts.step.paidOn);
      if (facts.step.method) row("How", facts.step.method);
      if (facts.step.reference) row("Reference", facts.step.reference);
      row(facts.step.text, cash(facts.step.cents));
      row(`Still to pay on ${facts.step.text}`, cash(Math.max(0, facts.step.cents - facts.step.paidCents)));
    }
    if (facts.invoice) {
      row(`Invoice ${number}`, cash(facts.invoice.amountCents));
      const balance = facts.invoice.amountCents - facts.invoice.paidCents;
      if (facts.invoice.collectibleCents !== undefined) {
        row("Original invoice balance", cash(balance));
        row("Collectible across the agreement", cash(facts.invoice.collectibleCents));
        text(pen, "Open invoices exceed the signed balance. Reconcile them before collecting more.", { size: 9, color: SOFT });
      } else row(`Still owing on invoice ${number}`, cash(balance));
    }
  }
  row(facts.kind === "invoice" ? "Issued" : "Recorded", facts.at);
  if (facts.note) {
    pen.y -= 4;
    text(pen, "Note", { size: 8, bold: true, color: SOFT });
    text(pen, facts.note, { gap: 4 });
  }
  rule(pen);

  text(pen, facts.version.earlier ? "This invoice was issued under an earlier signed version." : "Where the agreement stands", { size: 8, bold: true, color: SOFT, gap: 2 });
  if (facts.version.totalCents !== undefined) row(`Signed total (version ${facts.version.n})`, cash(facts.version.totalCents));
  const agreed = facts.agreedCents ?? facts.version.totalCents;
  if (agreed !== undefined && agreed !== facts.version.totalCents) row("Total as the term stands today", cash(agreed));
  if (!facts.version.earlier) {
    if (!facts.step || facts.invoicedCents) row("Invoiced so far", cash(facts.invoicedCents));
    row(facts.includesTrust ? "Received or held in trust" : "Received so far", cash(facts.paidCents));
    if (agreed !== undefined && !facts.step) {
      const left = agreed - facts.invoicedCents - (facts.netStepCents ?? 0);
      row(left < 0 ? "Invoices and direct payments above total" : "Available to invoice", cash(Math.abs(left)));
    }
  }
  rule(pen);

  const fact = (label: string, value: string) => {
    text(pen, label, { size: 8, bold: true, color: SOFT });
    text(pen, value, { size: 9, gap: 4 });
  };
  fact("Version fingerprint (SHA-256 of the signed version)", facts.version.fingerprint);
  fact(`Log head before this ${facts.kind} (${facts.logLength} ${facts.logLength === 1 ? "entry" : "entries"})`, facts.logHead);
  pen.y -= 6;
  const who = facts.kind === "invoice" ? "This invoice was issued by the business" : facts.step?.heldBy ? "This trust deposit was recorded by the business" : facts.step?.source === "stripe" ? "This payment was confirmed by the payment processor" : "This payment was recorded by the business";
  text(pen, `${who}, not signed by the client. The file is sealed by ${facts.sealedBy}, so any change after sealing shows in a PDF reader as a broken seal.${facts.verifyUrl ? ` Check it at ${facts.verifyUrl}.` : ""}`, { size: 9, color: SOFT });
  footers(pen);
  return pen.doc;
}
