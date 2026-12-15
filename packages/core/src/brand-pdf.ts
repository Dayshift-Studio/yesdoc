// Reads a look from a document a business likes (a PDF of a quote, a letter,
// a contract they already send): the colours its first page is drawn in, the
// faces its text is set in, and the logo near the top.

import { crc32, deflateSync } from "node:zlib";

import { parseColor, saturation, luminance } from "./brand.ts";
import { isPdf, pdfjs } from "./form.ts";

export type PdfBrand = {
  /** Colours by how much they are used, the most used first. */
  colors: string[];
  /** Families the text is set in, by how much text each sets. Subset tags and weights taken off. */
  fonts: string[];
  /** The logo: the image nearest the top of the first page, as a PNG. */
  logo?: { png: Uint8Array; w: number; h: number };
  /** The first line of big text on the first page, often the business's name. */
  title?: string;
};

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** The family of a PDF font name: "ABCDEF+Garamond-BoldItalic" is Garamond. */
export function pdfFamilyOf(name: string): string {
  return name
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/[-,](Bold|Italic|Oblique|Regular|Medium|Light|Semi\w*|Demi\w*|Black|Heavy|Book|Roman|Thin|Extra\w*|Ultra\w*|MT|PS|BoldMT|ItalicMT)+$/i, "")
    .replace(/(MT|PS|PSMT)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

export async function readPdfBrand(bytes: Uint8Array): Promise<PdfBrand> {
  if (!isPdf(bytes)) throw new Error("This is not a PDF.");
  const lib = await pdfjs();
  const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, isOffscreenCanvasSupported: false } as Parameters<typeof lib.getDocument>[0]);
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const [, , pageW, pageH] = page.view as [number, number, number, number];
    const list = await page.getOperatorList();
    const OPS = lib.OPS as Record<string, number>;
    const colors = new Map<string, number>();
    const fonts = new Map<string, number>();
    const images: { id: string; top: number; w: number; h: number }[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    const stack: Matrix[] = [];
    let fill = "#000000";
    let font = "";
    for (let i = 0; i < list.fnArray.length; i += 1) {
      const fn = list.fnArray[i];
      const args = list.argsArray[i] as unknown[] | null;
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform && args) ctm = times(args.map(Number) as Matrix, ctm);
      else if ((fn === OPS.setFillRGBColor || fn === OPS.setFillColor) && args) {
        const color = typeof args[0] === "string" ? parseColor(args[0]) : args.length >= 3 ? parseColor(`rgb(${args.slice(0, 3).map((n) => Math.round(Number(n) <= 1 ? Number(n) * 255 : Number(n))).join(",")})`) : undefined;
        if (color) fill = color;
      } else if (fn === OPS.setFont && args) {
        try {
          const loaded = page.commonObjs.get(String(args[0])) as { name?: string } | undefined;
          font = loaded?.name ? pdfFamilyOf(loaded.name) : "";
        } catch {
          font = "";
        }
      } else if ((fn === OPS.showText || fn === OPS.showSpacedText) && args) {
        const glyphs = Array.isArray(args[0]) ? (args[0] as unknown[]).length : 1;
        colors.set(fill, (colors.get(fill) ?? 0) + glyphs);
        if (font) fonts.set(font, (fonts.get(font) ?? 0) + glyphs);
      } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.constructPath) {
        // Filled shapes count for less than text: a band of colour is one shape.
        colors.set(fill, (colors.get(fill) ?? 0) + 6);
      } else if ((fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) && args) {
        const w = Math.hypot(ctm[0], ctm[1]);
        const h = Math.hypot(ctm[2], ctm[3]);
        const top = Math.max(ctm[5], ctm[5] + ctm[3]);
        if (typeof args[0] === "string") images.push({ id: args[0], top, w, h });
      }
    }
    // The logo: an image in the top third, not most of the page's width (that is a photo or a banner).
    const logoAt = images
      .filter((one) => one.top > pageH * 0.66 && one.w < pageW * 0.6 && one.w > 12 && one.h > 8)
      .sort((a, b) => b.top - a.top)[0];
    let logo: PdfBrand["logo"];
    if (logoAt) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const objs = logoAt.id.startsWith("g_") ? page.commonObjs : page.objs;
        // A PDF.js drawing operation can arrive before its decoded image.
        // Give it a bounded opportunity to resolve, even for a damaged PDF.
        const image = await new Promise<Parameters<typeof toRgba>[0] | undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), 1500);
          objs.get(logoAt.id, resolve);
        });
        if (image?.data && image.width * image.height <= 4_000_000) logo = { png: encodePng(image.width, image.height, toRgba(image)), w: image.width, h: image.height };
      } catch {
        // An image pdf.js could not hand over: the document's colours and faces still stand.
      } finally {
        clearTimeout(timer);
      }
    }
    const byUse = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
    const text = await page.getTextContent();
    let title: string | undefined;
    let biggest = 0;
    for (const item of text.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const size = Math.abs((item.transform as number[])[3] ?? 0);
      if (size > biggest + 0.5 && (item.transform as number[])[5]! > pageH * 0.6) {
        biggest = size;
        title = item.str.trim().slice(0, 80);
      }
    }
    return { colors: byUse(colors), fonts: byUse(fonts).filter(Boolean), ...(logo ? { logo } : {}), ...(title ? { title } : {}) };
  } finally {
    await doc.destroy();
  }
}

/** pdf.js hands images over as raw pixels: 1 bit grey, RGB or RGBA. */
function toRgba(image: { width: number; height: number; kind: number; data?: Uint8Array | Uint8ClampedArray }): Uint8Array {
  const { width, height, kind } = image;
  const data = image.data!;
  const out = new Uint8Array(width * height * 4);
  if (kind === 3) out.set(data.subarray(0, out.length));
  else if (kind === 2) {
    for (let i = 0, j = 0; j < out.length; i += 3, j += 4) {
      out[j] = data[i]!;
      out[j + 1] = data[i + 1]!;
      out[j + 2] = data[i + 2]!;
      out[j + 3] = 255;
    }
  } else {
    const row = Math.ceil(width / 8);
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        const on = (data[y * row + (x >> 3)]! >> (7 - (x & 7))) & 1;
        const j = (y * width + x) * 4;
        out[j] = out[j + 1] = out[j + 2] = on ? 255 : 0;
        out[j + 3] = 255;
      }
  }
  return out;
}

/** A plain RGBA PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

/** The colours of a document, sorted for a brand: the text colour, and the strongest colour used for more than a speck. */
export function colorsForBrand(colors: string[]): { ink?: string; accent?: string; others: string[] } {
  const dark = colors.find((one) => luminance(one) < 0.12);
  const strong = colors.filter((one) => saturation(one) >= 0.3 && luminance(one) > 0.02 && luminance(one) < 0.75);
  return { ...(dark ? { ink: dark } : {}), ...(strong[0] ? { accent: strong[0] } : {}), others: strong.slice(0, 8) };
}
