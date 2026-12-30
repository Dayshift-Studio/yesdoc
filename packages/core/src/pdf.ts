// Draws a frozen version as a PDF, and adds the signature page after
// signing. The signer is shown the version PDF itself, so the pages they
// read are the pages that get sealed: the signature page is added after
// them and the pages before it are copied as they were.
import fontkit from "@pdf-lib/fontkit";
import { LineCapStyle, PDFDocument, type ColorTypes, type PDFFont, type PDFPage, type RGB, rgb } from "pdf-lib";

import { money } from "./model.ts";
import type { FrozenDoc } from "./parts.ts";
import { refundSays, type Party } from "@yesdoc/schema";
import type { PdfLook } from "./brand.ts";
import { INSTRUMENT, INSTRUMENT_SEMIBOLD, NEWSREADER_TEXT, NEWSREADER_TITLE } from "./pdf-fonts.ts";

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

export { safe as pdfFontText };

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
      if (font.widthOfTextAtSize(word, size) <= width) continue;
      // A URL, reference or pasted string can be wider than its column.
      // Break at a character without adding hyphens to the signed wording.
      const letters = [...word];
      let start = 0;
      while (start < letters.length) {
        let lo = start + 1, hi = Math.min(start + 512, letters.length);
        while (lo < hi) {
          const middle = Math.ceil((lo + hi) / 2);
          if (font.widthOfTextAtSize(letters.slice(start, middle).join(""), size) <= width) lo = middle;
          else hi = middle - 1;
        }
        line = letters.slice(start, lo).join("");
        if (lo < letters.length) lines.push(line);
        start = lo;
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

function right(pen: Pen, value: string, x: number, size = 10, bold = false, color = INK, serif = false) {
  const font = serif ? pen.serif : bold ? pen.bold : pen.regular;
  const s = safe(font, value);
  pen.page.drawText(s, { x: x - font.widthOfTextAtSize(s, size), y: pen.y - size, size, font, color });
}

/** Numbers the pages from `first` on. Pages before it are left as they are. */
function footers(pen: Pen, first = 0) {
  const pages = pen.doc.getPages();
  pages.forEach((page, i) => {
    if (i < first) return;
    let label = safe(pen.regular, `${pen.footer} · page ${i + 1} of ${pages.length}`);
    const width = LETTER[0] - 2 * MARGIN;
    if (pen.regular.widthOfTextAtSize(label, 7) > width) {
      // Keep the name and the identifying suffix, including the page count.
      const lines = wrap(pen.regular, label, 7, width / 2 - 12);
      label = `${lines[0]} ... ${lines.at(-1)}`;
    }
    page.drawText(label, { x: MARGIN, y: MARGIN - 20, size: 7, font: pen.regular, color: SOFT });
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
  text(pen, `Prepared for ${frozen.to.name} by ${frozen.from.name}, ${frozen.date}. Version ${frozen.n}.`, { color: SOFT, gap: 2 });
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

  // Keep monetary columns aligned throughout the document. Reserve space
  // for the widest printed values before wrapping labels and quantities.
  const quantity = (line: { qty: number; unit?: string }) => `${line.qty}${line.unit ? ` ${line.unit}` : ""}`;
  const amountWidth = (cents: number, total = false) =>
    (total ? pen.serif : pen.regular).widthOfTextAtSize(money(cents, frozen.currency), total ? 12 : 10);
  let amountRoom = Math.max(90, amountWidth(frozen.totalCents, true), amountWidth(frozen.subtotalCents), amountWidth(frozen.taxCents));
  let eachRoom = 72, qtyRoom = 18;
  for (const part of frozen.parts) {
    if (part.kind === "lines") for (const line of part.lines) {
      amountRoom = Math.max(amountRoom, amountWidth(line.cents));
      eachRoom = Math.max(eachRoom, amountWidth(line.unitCents));
      qtyRoom = Math.max(qtyRoom, pen.regular.widthOfTextAtSize(safe(pen.regular, quantity(line)), 10));
    }
    if (part.kind === "schedule") for (const step of part.steps) {
      if (step.cents !== undefined) amountRoom = Math.max(amountRoom, amountWidth(step.cents));
    }
  }
  const total = LETTER[0] - MARGIN;
  const unit = total - amountRoom - 8;
  const col = { qty: unit - eachRoom - 8, unit, total };
  qtyRoom = Math.min(qtyRoom, 108);
  const description = col.qty - qtyRoom - MARGIN - 8;
  const sum = (label: string, cents: number, bold = false) => {
    const size = bold ? 12 : 10;
    const lines = wrap(bold ? pen.serif : pen.regular, label.replace(/\s+/g, " "), size, col.unit - MARGIN);
    room(pen, (size + 6) * lines.length);
    for (const [i, line] of lines.entries()) {
      right(pen, line, col.unit, size, bold, INK, bold);
      if (i === lines.length - 1) right(pen, money(cents, frozen.currency), col.total, size, bold, INK, bold);
      pen.y -= size + 6;
    }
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
        rule(pen);
        room(pen, 14);
        text(pen, part.title ?? "Item", { size: 8, bold: true, color: SOFT, width: description, gap: -8 * 1.4 });
        right(pen, "Qty", col.qty, 8, true);
        right(pen, "Each", col.unit, 8, true);
        right(pen, "Amount", col.total, 8, true);
        pen.y -= 8 * 1.4;
        rule(pen, 4);
        for (const line of part.lines) {
          const lines = wrap(pen.regular, line.text, 10, description);
          const quantities = wrap(pen.regular, quantity(line), 10, qtyRoom);
          room(pen, Math.max(lines.length, quantities.length) * 14 + 4);
          const top = pen.y;
          right(pen, money(line.unitCents, frozen.currency), col.unit);
          right(pen, money(line.cents, frozen.currency), col.total);
          quantities.forEach((label, i) => {
            pen.y = top - i * 14;
            right(pen, label, col.qty);
          });
          pen.y = top;
          const page = pen.page;
          text(pen, line.text, { width: description });
          if (pen.page === page) pen.y = Math.min(pen.y, top - quantities.length * 14);
          // What the line includes, as the page lists it.
          for (const point of line.features ?? []) text(pen, `- ${point}`, { size: 8.5, x: MARGIN + 10, width: 290, color: SOFT });
          pen.y -= 4;
        }
        // A line the signer did not take stays where it was offered, struck through, as on the page.
        for (const item of part.left) {
          const lines = wrap(pen.regular, item.text, 10, 300);
          room(pen, lines.length * 14 + 4);
          const top = pen.y;
          right(pen, "not taken", col.total, 10, false, OFF);
          lines.forEach((line, i) => {
            const y = top - i * 14 - 6.5;
            pen.page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + pen.regular.widthOfTextAtSize(line, 10), y }, thickness: 0.6, color: OFF });
          });
          text(pen, item.text, { width: 300, gap: 4, color: OFF });
        }
        rule(pen, 4);
        if (part === lastLines) {
          sum("Subtotal", frozen.subtotalCents);
          if (frozen.taxBps > 0 || frozen.taxLabel)
            sum(`${frozen.taxLabel ?? "Tax"} (${(frozen.taxBps / 100).toFixed(2).replace(/\.?0+$/, "")}%)${frozen.taxNumber ? `, no. ${frozen.taxNumber}` : ""}`, frozen.taxCents);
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
          else text(pen, String(part.value), { bold: true, x });
        });
        break;
      case "schedule": {
        rule(pen);
        room(pen, 14);
        text(pen, part.title ?? "Schedule", { size: 8, bold: true, color: SOFT, width: 230, gap: -8 * 1.4 });
        right(pen, "Due", col.unit, 8, true);
        right(pen, "Amount", col.total, 8, true);
        pen.y -= 8 * 1.4;
        rule(pen, 4);
        for (const step of part.steps) {
          const lines = wrap(pen.regular, step.text, 10, 230);
          const when = step.date ?? step.due ?? "";
          const whenLines = when ? wrap(pen.regular, when, 9, col.unit - MARGIN - 238) : [];
          room(pen, Math.max(lines.length, whenLines.length) * 14 + 4);
          const top = pen.y;
          whenLines.forEach((line, i) => {
            pen.y = top - i * 12.6;
            right(pen, line, col.unit, 9);
          });
          pen.y = top;
          if (step.cents !== undefined) right(pen, money(step.cents, frozen.currency), col.total);
          text(pen, step.text, { width: 230 });
          // The rule behind a worked-out date, so the page says how it was reached.
          if (step.date && step.due && step.due !== step.date) text(pen, step.due, { size: 8, color: SOFT, width: 230 });
          pen.y = Math.min(pen.y, top - whenLines.length * 12.6) - 4;
        }
        rule(pen, 4);
        pen.y -= 6;
        break;
      }
      case "ladder": {
        // Refunds by notice: each step, with the last day it holds once the date was given.
        rule(pen);
        room(pen, 14);
        text(pen, part.title ?? "Cancelling", { size: 8, bold: true, color: SOFT, width: 230, gap: -8 * 1.4 });
        right(pen, "Cancel by", col.unit, 8, true);
        right(pen, "Refund", col.total, 8, true);
        pen.y -= 8 * 1.4;
        rule(pen, 4);
        for (const rung of part.rungs) {
          const lines = wrap(pen.regular, rung.span, 10, 230);
          room(pen, lines.length * 14 + 4);
          const top = pen.y;
          if (rung.until) right(pen, rung.until, col.unit, 9);
          right(pen, refundSays(rung.percent), col.total);
          pen.y = top;
          text(pen, rung.span, { width: 230, gap: 4 });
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
        const days = [part.term.starts && `Starts ${part.term.starts}`, part.term.ends && `${part.term.renews ? "Renews after" : "Ends"} ${part.term.ends}`, part.term.noticeBy && `Notice by ${part.term.noticeBy}`].filter(Boolean).join("  ·  ");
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

/**
 * A sample's signature, drawn under the agreement as on paper. Only for samples:
 * a real signed copy keeps the version's bytes untouched and adds a signature page.
 */
/** The sender's letterhead: their logo (or their name in their colour), with how to reach them beside it. */
async function letterhead(pen: Pen, from: Party, look: PdfLook) {
  const top = pen.y;
  const contact = [from.address, from.phone, from.email].filter((one): one is string => Boolean(one));
  const band = look.wordmark && !look.image ? undefined : look.band;
  const bandPad = band ? 12 : 0;
  const available = LETTER[0] - 2 * (MARGIN + bandPad);
  const singleName = from.name.replace(/\s+/g, " ").trim();
  let height = 0;
  let occupied = 0;
  const background = () => {
    if (band) pen.page.drawRectangle({ x: MARGIN, y: top - height - bandPad * 2, width: LETTER[0] - MARGIN * 2, height: height + bandPad * 2, color: rgb(...band) });
  };
  if (look.image) {
    const art = look.image.png ? await pen.doc.embedPng(look.image.bytes) : await pen.doc.embedJpg(look.image.bytes);
    // A wordmark up to 190 wide and 46 tall; a square mark 40 tall, with the name beside it.
    const h = look.image.wide ? Math.min(46, (190 * look.image.h) / look.image.w) : 40;
    const w = (h * look.image.w) / look.image.h;
    const name = look.image.wide ? [] : wrap(pen.serif, singleName, 13, available - w - 10);
    const size = name.length <= 2 ? 13 : 10;
    const lines = size === 13 ? name : wrap(pen.serif, singleName, size, available - w - 10);
    height = Math.max(h, lines.length * size * 1.2);
    background();
    const middle = top - bandPad - height / 2;
    pen.page.drawImage(art, { x: MARGIN + bandPad, y: middle - h / 2, width: w, height: h });
    occupied = w;
    lines.forEach((line, i) => {
      occupied = Math.max(occupied, w + 10 + pen.serif.widthOfTextAtSize(line, size));
      pen.page.drawText(line, { x: MARGIN + bandPad + w + 10, y: middle + (lines.length / 2 - i - 0.85) * size * 1.15, size, font: pen.serif, color: band ? bandText(band) : rgb(...look.ink) });
    });
  } else if (look.wordmark) {
    // A wordmark is type: drawn as its runs, each in its colour, heavy runs bold.
    const width = look.wordmark.reduce((sum, run) => {
      const font = run.bold ? pen.bold : pen.regular;
      return sum + font.widthOfTextAtSize(safe(font, run.text), 20);
    }, 0);
    const size = width > available ? 20 * available / width : 20;
    for (const run of look.wordmark) {
      const font = run.bold ? pen.bold : pen.regular;
      const s = safe(font, run.text);
      pen.page.drawText(s, { x: MARGIN + occupied, y: top - 18, size, font, color: rgb(...run.color) });
      occupied += font.widthOfTextAtSize(s, size);
    }
    height = 22;
  } else {
    const lines = wrap(pen.serif, singleName, 16, available);
    height = 22 * lines.length;
    background();
    lines.forEach((line, i) => {
      occupied = Math.max(occupied, pen.serif.widthOfTextAtSize(line, 16));
      pen.page.drawText(line, { x: MARGIN + bandPad, y: top - 17 - bandPad - i * 22, size: 16, font: pen.serif, color: band ? bandText(band) : rgb(...look.accent) });
    });
  }
  // Move contact details below the letterhead when the two columns collide.
  const beside = contact.every(line => !line.includes("\n") && pen.regular.widthOfTextAtSize(safe(pen.regular, line), 8.5) + occupied + 16 <= available)
    && (!band || contact.length * 12 <= height + bandPad);
  if (beside) {
    const side = band ? bandText(band) : SOFT;
    contact.forEach((line, i) => {
      pen.y = top - bandPad - 2 - 12 * i;
      right(pen, line, LETTER[0] - MARGIN - bandPad, 8.5, false, side);
    });
  }
  pen.y = top - Math.max(height + bandPad * 2, beside ? contact.length * 12 + bandPad + 2 : 0) - 8;
  // The legal name always reads in the PDF, even when the logo says it.
  if (look.image?.wide || look.wordmark) text(pen, from.name, { size: 9, color: SOFT });
  if (!beside) for (const line of contact) text(pen, line, { size: 8.5, color: SOFT });
}

function bandText(band: [number, number, number]) {
  const lum = 0.2126 * band[0] + 0.7152 * band[1] + 0.0722 * band[2];
  return lum > 0.55 ? INK : rgb(1, 1, 1);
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
    if (one.typedName.trim().toLowerCase() !== one.signerName.trim().toLowerCase())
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
    fact("Signed at", one.signedAt);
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
  /** For a receipt: the invoice's amount and what has been received on it, this payment included. */
  invoice?: { amountCents: number; paidCents: number; collectibleCents?: number };
  /** For a receipt for a step of the schedule: the step, its amount, what is
   * now paid on it, how the money came and who vouches for it. */
  step?: { text: string; cents: number; paidCents: number; method: string; paidOn: string; reference?: string; heldBy?: string; source: "recorded" | "stripe" };
  /** Tax included in this transaction. Missing cents means no reliable split. */
  tax?: { label: string; bps: number; cents?: number; number?: string };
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

/** An invoice under a signed agreement, or the receipt for a payment on one. */
export async function drawStatement(facts: StatementFacts): Promise<PDFDocument> {
  const number = facts.number ?? facts.i;
  const name = facts.kind === "invoice" ? `Invoice ${number}` : facts.step ? `Receipt: ${facts.step.text}` : `Receipt for invoice ${number}`;
  const pen = await start(`${facts.title} · ${name.toLowerCase()}`);
  pen.doc.setTitle(safe(pen.regular, `${facts.title} (${name.toLowerCase()})`));
  const cash = (cents: number) => money(cents, facts.currency);

  text(pen, name, { size: 18, bold: true, gap: 2 });
  text(pen, `${facts.title}, version ${facts.version.n}, signed ${facts.version.signedAt.slice(0, 10)}`, { color: SOFT, gap: 10 });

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
    const size = bold ? 12 : 10;
    const font = bold ? pen.bold : pen.regular;
    const left = wrap(font, label, size, 310);
    const rightLines = wrap(font, value, size, LETTER[0] - MARGIN * 2 - 320);
    const leading = size * 1.4;
    const count = Math.max(left.length, rightLines.length);
    if (count * leading < LETTER[1] - MARGIN * 2 - 24) room(pen, count * leading);
    for (let i = 0; i < count; ++i) {
      room(pen, leading);
      if (left[i]) pen.page.drawText(left[i]!, { x: MARGIN, y: pen.y - size, size, font, color: INK });
      if (rightLines[i]) right(pen, rightLines[i]!, LETTER[0] - MARGIN, size, bold);
      pen.y -= leading;
    }
    pen.y -= 3;
  };
  if (facts.tax) {
    const { label, bps, cents, number: registration } = facts.tax;
    const rate = `${label} (${bps / 100}%)`;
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
    row("Amount due", cash(facts.amountCents), true);
    if (facts.due) row("Due", facts.due);
  } else {
    row(facts.step?.heldBy ? `Held in trust by ${facts.step.heldBy}` : "Payment received", cash(facts.amountCents), true);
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
  if (!facts.version.earlier) {
    if (!facts.step || facts.invoicedCents) row("Invoiced so far", cash(facts.invoicedCents));
    row(facts.includesTrust ? "Received or held in trust" : "Received so far", cash(facts.paidCents));
    if (facts.version.totalCents !== undefined && !facts.step) {
      const left = facts.version.totalCents - facts.invoicedCents - (facts.netStepCents ?? 0);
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
