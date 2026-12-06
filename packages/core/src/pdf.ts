// Draws a frozen version as a PDF, and adds the signature page after
// signing. The signer is shown the version PDF itself, so the pages they
// read are the pages that get sealed: the signature page is added after
// them and the pages before it are copied as they were.
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";

import { money } from "./model.ts";
import type { FrozenDoc } from "./parts.ts";
import { refundSays, type Party } from "@yesdoc/schema";
import type { PdfLook } from "./brand.ts";

const LETTER: [number, number] = [612, 792];
const MARGIN = 54;
const INK = rgb(0.1, 0.1, 0.12);
const SOFT = rgb(0.42, 0.42, 0.46);
const RULE = rgb(0.82, 0.82, 0.85);
const RED = rgb(0.72, 0.1, 0.1);
// The colours of the page: answers carry the same green rule, lines not taken the same grey.
const YES = rgb(0.09, 0.41, 0.29);
const OFF = rgb(0.6, 0.63, 0.68);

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
  footer: string;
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
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

function newPage(pen: Pen) {
  pen.page = pen.doc.addPage(LETTER);
  pen.y = LETTER[1] - MARGIN;
}

function room(pen: Pen, needed: number) {
  if (pen.y - needed < MARGIN + 24) newPage(pen);
}

function text(pen: Pen, value: string, opts: { size?: number; bold?: boolean; serif?: boolean; x?: number; width?: number; color?: ReturnType<typeof rgb>; gap?: number } = {}) {
  const size = opts.size ?? 10;
  const font = opts.serif ? pen.serif : opts.bold ? pen.bold : pen.regular;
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
    const label = safe(pen.regular, `${pen.footer} · page ${i + 1} of ${pages.length}`);
    page.drawText(label, { x: MARGIN, y: MARGIN - 20, size: 7, font: pen.regular, color: SOFT });
  });
}

async function start(footer: string) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("yesdoc");
  doc.setCreator("yesdoc");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRomanBold);
  const pen: Pen = { doc, page: doc.addPage(LETTER), y: LETTER[1] - MARGIN, regular, bold, serif, footer };
  return pen;
}

/** The version as the signer will read it. Same version, same bytes. */
export async function drawVersion(frozen: FrozenDoc, versionFingerprint: string, inked?: InkedSample, look?: PdfLook): Promise<Uint8Array> {
  const pen = await start(`${frozen.title} · version ${frozen.n} · ${versionFingerprint.slice(0, 16)}`);
  pen.doc.setTitle(safe(pen.regular, `${frozen.title} (version ${frozen.n})`));
  // A sender's look sets the titles in its kind of face; without one they stay in the serif.
  if (look && !look.serif) pen.serif = pen.bold;

  // The same order as the page: who it is from, the title, then the date and who it is for.
  if (look?.cover) await coverHead(pen, frozen, look, look.cover);
  else if (look) await letterhead(pen, frozen.from, look);
  else {
    text(pen, frozen.from.name, { size: 11, bold: true });
    for (const part of [frozen.from.address, frozen.from.phone, frozen.from.email]) if (part) text(pen, part, { color: SOFT });
  }
  if (!look?.cover) {
    pen.y -= 10;
    text(pen, frozen.title, { size: 22, serif: true, gap: 2, ...(look ? { color: rgb(...look.ink) } : {}) });
    text(pen, `${frozen.date} · version ${frozen.n}`, { color: SOFT, gap: look ? 4 : 10 });
    if (look) {
      pen.page.drawLine({ start: { x: MARGIN, y: pen.y }, end: { x: LETTER[0] - MARGIN, y: pen.y }, thickness: 1.6, color: rgb(...look.accent) });
      pen.y -= 14;
    }
    text(pen, "For", { size: 8, bold: true, color: SOFT });
    text(pen, frozen.to.name, { bold: true });
    if (frozen.to.address) text(pen, frozen.to.address);
  } else if (frozen.to.address) text(pen, `For ${frozen.to.name}, ${frozen.to.address}`, { color: SOFT });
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
      text(pen, `Total: ${money(frozen.totalCents, frozen.currency)}, was ${money(wasTotalCents, frozen.currency)} in version ${since}.`, { bold: true });
    }
    rule(pen, 6);
    text(pen, `The whole document as changed (version ${frozen.n})`, { size: 8, bold: true, color: SOFT, gap: 4 });
  }

  const col = { qty: 380, unit: 460, total: LETTER[0] - MARGIN };
  const sum = (label: string, cents: number, bold = false) => {
    room(pen, 16);
    right(pen, label, col.unit, bold ? 12 : 10, bold, INK, bold);
    right(pen, money(cents, frozen.currency), col.total, bold ? 12 : 10, bold, INK, bold);
    pen.y -= bold ? 18 : 16;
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
        text(pen, part.text, { gap: 6 });
        break;
      case "notice":
        pen.y -= 10;
        // Required notices are set at 12 points or more.
        text(pen, part.text, { size: 12, bold: true });
        break;
      case "lines": {
        rule(pen);
        room(pen, 14);
        text(pen, part.title ?? "Item", { size: 8, bold: true, color: SOFT, gap: -8 * 1.4 });
        right(pen, "Qty", col.qty, 8, true);
        right(pen, "Each", col.unit, 8, true);
        right(pen, "Amount", col.total, 8, true);
        pen.y -= 8 * 1.4;
        rule(pen, 4);
        for (const line of part.lines) {
          const lines = wrap(pen.regular, line.text, 10, 300);
          room(pen, lines.length * 14 + 4);
          const top = pen.y;
          right(pen, `${line.qty}${line.unit ? ` ${line.unit}` : ""}`, col.qty);
          right(pen, money(line.unitCents, frozen.currency), col.unit);
          right(pen, money(line.cents, frozen.currency), col.total);
          pen.y = top;
          text(pen, line.text, { width: 300, gap: line.features?.length ? 0 : 4 });
          // What the line includes, as the page lists it.
          for (const point of line.features ?? []) text(pen, `- ${point}`, { size: 8.5, x: MARGIN + 10, width: 290, color: SOFT });
          if (line.features?.length) pen.y -= 4;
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
            sum(`${frozen.taxLabel ?? "Tax"} (${(frozen.taxBps / 100).toFixed(2).replace(/\.?0+$/, "")}%)`, frozen.taxCents);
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
        text(pen, part.title ?? "Schedule", { size: 8, bold: true, color: SOFT, gap: -8 * 1.4 });
        right(pen, "Due", col.unit, 8, true);
        right(pen, "Amount", col.total, 8, true);
        pen.y -= 8 * 1.4;
        rule(pen, 4);
        for (const step of part.steps) {
          const lines = wrap(pen.regular, step.text, 10, 230);
          const when = step.date ?? step.due ?? "";
          const whenLines = when ? wrap(pen.regular, when, 9, 170) : [];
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
        text(pen, part.title ?? "Cancelling", { size: 8, bold: true, color: SOFT, gap: -8 * 1.4 });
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
  const bandPad = look.band ? 12 : 0;
  let height = 0;
  let nameShown = false;
  if (look.image) {
    const art = look.image.png ? await pen.doc.embedPng(look.image.bytes) : await pen.doc.embedJpg(look.image.bytes);
    // A wordmark up to 190 wide and 46 tall; a square mark 40 tall, with the name beside it.
    const h = look.image.wide ? Math.min(46, (190 * look.image.h) / look.image.w) : 40;
    const w = (h * look.image.w) / look.image.h;
    height = h;
    if (look.band) pen.page.drawRectangle({ x: MARGIN, y: top - h - bandPad * 2, width: LETTER[0] - MARGIN * 2, height: h + bandPad * 2, color: rgb(...look.band) });
    pen.page.drawImage(art, { x: MARGIN + bandPad, y: top - h - bandPad, width: w, height: h });
    if (!look.image.wide) {
      const name = safe(pen.bold, from.name);
      pen.page.drawText(name, { x: MARGIN + bandPad + w + 10, y: top - bandPad - h / 2 - 5, size: 13, font: pen.serif === pen.bold ? pen.bold : pen.serif, color: look.band ? bandText(look.band) : rgb(...look.ink) });
      nameShown = true;
    } else nameShown = true;
  } else {
    if (look.band) pen.page.drawRectangle({ x: MARGIN, y: top - 22 - bandPad * 2, width: LETTER[0] - MARGIN * 2, height: 22 + bandPad * 2, color: rgb(...look.band) });
    pen.page.drawText(safe(pen.bold, from.name), { x: MARGIN + bandPad, y: top - 17 - bandPad, size: 16, font: pen.serif, color: look.band ? bandText(look.band) : rgb(...look.accent) });
    height = 22;
    nameShown = true;
  }
  // How to reach them, set right, in the band's height or under it.
  let y = top - bandPad - 2;
  const side = look.band ? bandText(look.band) : SOFT;
  for (const line of contact.slice(0, 3)) {
    const s = safe(pen.regular, line).slice(0, 70);
    pen.page.drawText(s, { x: LETTER[0] - MARGIN - bandPad - pen.regular.widthOfTextAtSize(s, 8.5), y: y - 8.5, size: 8.5, font: pen.regular, color: side });
    y -= 12;
  }
  pen.y = Math.min(top - height - bandPad * 2, y) - 8;
  // The legal name always reads in the PDF, even when the logo says it.
  if (nameShown && look.image?.wide) text(pen, from.name, { size: 9, color: SOFT });
}

/**
 * The first page opens on the sender's cover, as their client's page does: their
 * colour edge to edge across the top, their wordmark or logo, the title large on
 * it, and who it is for, from whom and when in a row beneath.
 */
async function coverHead(pen: Pen, frozen: FrozenDoc, look: PdfLook, cover: NonNullable<PdfLook["cover"]>) {
  const top = LETTER[1];
  const on = rgb(...cover.on);
  const soft = rgb(...cover.soft);
  const inner = LETTER[0] - MARGIN * 2;
  // Lay it out first, then paint the band to the height it came to.
  const titleSize = 26;
  const titleLines = wrap(pen.serif, frozen.title, titleSize, inner).slice(0, 3);
  const markH = look.image && !cover.wordmark ? (look.image.wide ? Math.min(40, (180 * look.image.h) / look.image.w) : 36) : 18;
  const facts: [string, string][] = [
    ["PREPARED FOR", frozen.to.name],
    ["FROM", frozen.from.name],
    ["DATE", frozen.date],
    ["VERSION", String(frozen.n)],
  ];
  const height = 40 + markH + 26 + titleLines.length * titleSize * 1.08 + 18 + 26 + 30;
  pen.page.drawRectangle({ x: 0, y: top - height, width: LETTER[0], height, color: rgb(...cover.stage) });
  let y = top - 40;
  if (cover.wordmark) {
    let x = MARGIN;
    for (const run of cover.wordmark) {
      const font = run.bold ? pen.bold : pen.regular;
      const s = safe(font, run.text);
      pen.page.drawText(s, { x, y: y - 16, size: 20, font, color: rgb(...run.color) });
      x += font.widthOfTextAtSize(s, 20);
    }
  } else if (look.image) {
    const art = look.image.png ? await pen.doc.embedPng(look.image.bytes) : await pen.doc.embedJpg(look.image.bytes);
    const w = (markH * look.image.w) / look.image.h;
    pen.page.drawImage(art, { x: MARGIN, y: y - markH, width: w, height: markH });
    if (!look.image.wide) pen.page.drawText(safe(pen.bold, frozen.from.name), { x: MARGIN + w + 10, y: y - markH / 2 - 5, size: 13, font: pen.bold, color: on });
  } else pen.page.drawText(safe(pen.bold, frozen.from.name), { x: MARGIN, y: y - 16, size: 18, font: pen.bold, color: on });
  // How to reach them, set right on the band.
  let cy = y - 2;
  for (const line of [frozen.from.address, frozen.from.phone, frozen.from.email].filter((one): one is string => Boolean(one)).slice(0, 3)) {
    const s = safe(pen.regular, line).slice(0, 70);
    pen.page.drawText(s, { x: LETTER[0] - MARGIN - pen.regular.widthOfTextAtSize(s, 8.5), y: cy - 8.5, size: 8.5, font: pen.regular, color: soft });
    cy -= 12;
  }
  y -= markH + 26;
  for (const line of titleLines) {
    pen.page.drawText(line, { x: MARGIN, y: y - titleSize * 0.8, size: titleSize, font: pen.serif, color: on });
    y -= titleSize * 1.08;
  }
  y -= 18;
  let x = MARGIN;
  for (const [label, value] of facts) {
    const v = safe(pen.regular, value).slice(0, 40);
    pen.page.drawText(label, { x, y: y - 7, size: 7, font: pen.bold, color: soft });
    pen.page.drawText(v, { x, y: y - 21, size: 10.5, font: pen.regular, color: on });
    x += Math.max(70, pen.regular.widthOfTextAtSize(v, 10.5), pen.bold.widthOfTextAtSize(label, 7)) + 26;
  }
  pen.y = top - height - 26;
}

function bandText(band: [number, number, number]) {
  const lum = 0.2126 * band[0] + 0.7152 * band[1] + 0.0722 * band[2];
  return lum > 0.55 ? INK : rgb(1, 1, 1);
}

export type InkedSample = { name: string; on: string; mark: Mark; note?: string };

function signedHere(pen: Pen, inked: InkedSample) {
  const w = 220;
  const h = 66;
  room(pen, h + 70);
  pen.y -= 18;
  const top = pen.y;
  const scale = w / 1000;
  for (const stroke of inked.mark) {
    for (let i = 1; i < stroke.length; i += 1) {
      const a = stroke[i - 1]!;
      const b = stroke[i]!;
      pen.page.drawLine({ start: { x: MARGIN + a[0]! * scale, y: top - a[1]! * scale }, end: { x: MARGIN + b[0]! * scale, y: top - b[1]! * scale }, thickness: 1.2, color: INK });
    }
  }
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
  mark: Mark;
  /** Set when the signer's own agent signed for them under a standing permission. */
  byAgent?: AgentMark;
};

/** What the certificate says about a signature an agent made. */
export type AgentMark = {
  /** The agent, as the person named it when they approved it. */
  agent: string;
  /** The person's permission: who signed it, when, and how it was confirmed. */
  permission: string;
  /** The limits, as the person signed them. */
  limits: string[];
  /** Each check that passed, a line each. */
  checks: string[];
  /** When the person can no longer undo it, if the sender allowed an undo. */
  undoUntil?: string;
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
  form?: { name?: string; sha256: string };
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
  text(
    pen,
    facts.form
      ? `${facts.title}, version ${facts.n}. The ${pages} before this one ${are} the form ${facts.form.name ? `"${facts.form.name}" ` : ""}as uploaded, with each signature, set of initials, name and date drawn at the place marked for that signer. Nothing else on ${facts.shownPages === 1 ? "it" : "them"} was changed.`
      : `${facts.title}, version ${facts.n}. The ${pages} before this one ${are} the version ${facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? "every signer was" : "the signer was"} shown, unchanged.`,
    { gap: 10 },
  );

  const fact = (label: string, value: string) => {
    text(pen, label, { size: 8, bold: true, color: SOFT });
    text(pen, value, { size: 9, gap: 4 });
  };
  for (const one of facts.signatures) {
    room(pen, facts.signatures.length + (facts.waiting?.length ?? 0) > 1 ? 160 : 190);
    if (one.byAgent) {
      // No drawn mark: an agent has no hand. The page says who it acted for and on what authority.
      text(pen, "Signed for", { size: 8, bold: true, color: SOFT });
      text(pen, one.signerName, { size: 14, bold: true });
      text(pen, `by their agent, ${one.byAgent.agent}, not by ${one.signerName} in person`, { gap: 6 });
      fact("On the authority of", one.byAgent.permission);
      fact("The limits they set", one.byAgent.limits.join(" "));
      fact("Checked by yesdoc before signing", one.byAgent.checks.join(" "));
      if (one.byAgent.undoUntil) fact("The signer can undo it until", one.byAgent.undoUntil);
      fact("Confirmed by", one.proof);
      fact("Signed at", one.signedAt);
      pen.y -= 8;
      continue;
    }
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
    for (const stroke of one.mark) {
      for (let i = 1; i < stroke.length; i += 1) {
        const a = stroke[i - 1]!;
        const b = stroke[i]!;
        pen.page.drawLine({
          start: { x: box.x + a[0]! * scale, y: top - a[1]! * scale },
          end: { x: box.x + b[0]! * scale, y: top - b[1]! * scale },
          thickness: 1.4,
          color: INK,
        });
      }
      if (stroke.length === 1) {
        const p = stroke[0]!;
        pen.page.drawCircle({ x: box.x + p[0]! * scale, y: top - p[1]! * scale, size: 0.8, color: INK });
      }
    }
    pen.y = top - box.h - 14;
    fact("Confirmed by", one.proof);
    fact("Signed at", one.signedAt);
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
  fact(facts.form ? "Form fingerprint (SHA-256 of the PDF as uploaded, before signing)" : "Shown pages fingerprint (SHA-256 of the PDF the signer was shown)", facts.shownPdfSha256);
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
  version: { n: number; signedAt: string; fingerprint: string; totalCents?: number };
  /** For a receipt: the invoice's amount and what has been received on it, this payment included. */
  invoice?: { amountCents: number; paidCents: number };
  /** Across the document, this one included. */
  invoicedCents: number;
  paidCents: number;
  logHead: string;
  logLength: number;
  sealedBy: string;
  verifyUrl?: string;
};

/** One page: an invoice under a signed agreement, or the receipt for a payment on one. */
export async function drawStatement(facts: StatementFacts): Promise<PDFDocument> {
  const name = facts.kind === "invoice" ? `Invoice ${facts.i}` : `Receipt for invoice ${facts.i}`;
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
  party(facts.kind === "invoice" ? "Bill to" : "Received from", facts.to);
  rule(pen);

  const row = (label: string, value: string, bold = false) => {
    room(pen, 16);
    right(pen, value, LETTER[0] - MARGIN, bold ? 12 : 10, bold);
    text(pen, label, { size: bold ? 12 : 10, bold, width: 320, gap: 3 });
  };
  if (facts.kind === "invoice") {
    row("Amount due", cash(facts.amountCents), true);
    if (facts.due) row("Due", facts.due);
  } else {
    row("Payment received", cash(facts.amountCents), true);
    if (facts.invoice) {
      row(`Invoice ${facts.i}`, cash(facts.invoice.amountCents));
      row(`Still owing on invoice ${facts.i}`, cash(facts.invoice.amountCents - facts.invoice.paidCents));
    }
  }
  row(facts.kind === "invoice" ? "Issued" : "Recorded", facts.at);
  if (facts.note) {
    pen.y -= 4;
    text(pen, "Note", { size: 8, bold: true, color: SOFT });
    text(pen, facts.note, { gap: 4 });
  }
  rule(pen);

  text(pen, "Where the agreement stands", { size: 8, bold: true, color: SOFT, gap: 2 });
  if (facts.version.totalCents !== undefined) row(`Signed total (version ${facts.version.n})`, cash(facts.version.totalCents));
  row("Invoiced so far", cash(facts.invoicedCents));
  row("Received so far", cash(facts.paidCents));
  if (facts.version.totalCents !== undefined) row("Not yet invoiced", cash(facts.version.totalCents - facts.invoicedCents));
  rule(pen);

  const fact = (label: string, value: string) => {
    text(pen, label, { size: 8, bold: true, color: SOFT });
    text(pen, value, { size: 9, gap: 4 });
  };
  fact("Version fingerprint (SHA-256 of the signed version)", facts.version.fingerprint);
  fact(`Log head before this ${facts.kind} (${facts.logLength} ${facts.logLength === 1 ? "entry" : "entries"})`, facts.logHead);
  pen.y -= 6;
  const who = facts.kind === "invoice" ? "This invoice was issued by the business" : "This payment was recorded by the business";
  text(pen, `${who}, not signed by the client. The file is sealed by ${facts.sealedBy}, so any change after sealing shows in a PDF reader as a broken seal.${facts.verifyUrl ? ` Check it at ${facts.verifyUrl}.` : ""}`, { size: 9, color: SOFT });
  footers(pen);
  return pen.doc;
}
