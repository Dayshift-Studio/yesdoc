// Just enough PNG to handle what a browser draws: read one into RGBA pixels,
// trim the empty edges off a logo drawn on nothing, lay it on a colour, and
// write it back. 8-bit, non-interlaced files only, which is what browsers and
// most logo files are; anything else is left alone.

import { deflateSync, inflateSync } from "node:zlib";

export type Pixels = { w: number; h: number; rgba: Uint8Array };

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export function decodePng(bytes: Uint8Array, maxPixels = 4_000_000): Pixels | undefined {
  try {
    if (bytes.length < 33 || SIGNATURE.some((b, i) => bytes[i] !== b)) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 8;
    let w = 0, h = 0, depth = 0, kind = 0, interlaced = 0;
    let palette: Uint8Array | undefined, alpha: Uint8Array | undefined;
    const data: Uint8Array[] = [];
    while (at + 8 <= bytes.length) {
      const n = view.getUint32(at);
      const tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const body = bytes.subarray(at + 8, at + 8 + n);
      if (tag === "IHDR") [w, h, depth, kind, interlaced] = [view.getUint32(at + 8), view.getUint32(at + 12), body[8]!, body[9]!, body[12]!];
      else if (tag === "PLTE") palette = body;
      else if (tag === "tRNS") alpha = body;
      else if (tag === "IDAT") data.push(body);
      else if (tag === "IEND") break;
      at += 12 + n;
    }
    if (depth !== 8 || interlaced || !w || !h || w * h > maxPixels) return undefined;
    const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[kind];
    if (!channels) return undefined;
    const stride = w * channels;
    const raw = inflateSync(Buffer.concat(data), { maxOutputLength: (stride + 1) * h + 1024 });
    const rows = new Uint8Array(stride * h);
    for (let y = 0; y < h; y++) {
      const filter = raw[y * (stride + 1)]!;
      const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let x = 0; x < stride; x++) {
        const left = x >= channels ? rows[y * stride + x - channels]! : 0;
        const up = y ? rows[(y - 1) * stride + x]! : 0;
        const corner = y && x >= channels ? rows[(y - 1) * stride + x - channels]! : 0;
        const guess = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, corner) : 0;
        rows[y * stride + x] = (line[x]! + guess) & 255;
      }
    }
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const p = i * channels;
      let r: number, g: number, b: number, a = 255;
      if (kind === 3) {
        const k = rows[p]!;
        [r, g, b] = [palette?.[k * 3] ?? 0, palette?.[k * 3 + 1] ?? 0, palette?.[k * 3 + 2] ?? 0];
        a = alpha && k < alpha.length ? alpha[k]! : 255;
      } else if (kind === 0 || kind === 4) {
        r = g = b = rows[p]!;
        if (kind === 4) a = rows[p + 1]!;
      } else {
        [r, g, b] = [rows[p]!, rows[p + 1]!, rows[p + 2]!];
        if (kind === 6) a = rows[p + 3]!;
      }
      rgba.set([r, g, b, a], i * 4);
    }
    return { w, h, rgba };
  } catch {
    return undefined;
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function encodePng({ w, h, rgba }: Pixels): Uint8Array {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const chunk = (tag: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    out.set(new TextEncoder().encode(tag), 4);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, w);
  hv.setUint32(4, h);
  head.set([8, 6, 0, 0, 0], 8);
  const parts = [SIGNATURE, chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}

/** The smallest box holding everything drawn, with a little room. Undefined when nothing is. */
export function trim(px: Pixels, pad = 2): Pixels | undefined {
  let [x0, y0, x1, y1] = [px.w, px.h, -1, -1];
  for (let y = 0; y < px.h; y++)
    for (let x = 0; x < px.w; x++)
      if (px.rgba[(y * px.w + x) * 4 + 3]! > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return undefined;
  [x0, y0, x1, y1] = [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(px.w - 1, x1 + pad), Math.min(px.h - 1, y1 + pad)];
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) rgba.set(px.rgba.subarray(((y0 + y) * px.w + x0) * 4, ((y0 + y) * px.w + x1 + 1) * 4), y * w * 4);
  return { w, h, rgba };
}

/** The picture laid on a colour, as it sits on the site. */
export function onColor(px: Pixels, hex: string): Pixels {
  const bg = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const rgba = new Uint8Array(px.rgba.length);
  for (let i = 0; i < px.w * px.h; i++) {
    const a = px.rgba[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(px.rgba[i * 4 + c]! * a + bg[c]! * (1 - a));
    rgba[i * 4 + 3] = 255;
  }
  return { w: px.w, h: px.h, rgba };
}

/** How much of what is drawn is see-through-free and covers the box: 1 for a photo, low for a logo on nothing. */
export const coverage = (px: Pixels) => {
  let solid = 0;
  for (let i = 0; i < px.w * px.h; i++) if (px.rgba[i * 4 + 3]! > 200) solid++;
  return solid / (px.w * px.h);
};

/** The colours a picture is drawn in, most used first, ignoring see-through pixels and near-greys when asked. */
export function inkOf(px: Pixels, o: { greys?: boolean } = {}): { color: string; share: number }[] {
  // Close shades count as one (anti-aliased edges are not colours of their own); each is told as the average of its pixels.
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let seen = 0;
  for (let i = 0; i < px.w * px.h; i++) {
    if (px.rgba[i * 4 + 3]! < 200) continue;
    const [r, g, b] = [px.rgba[i * 4]!, px.rgba[i * 4 + 1]!, px.rgba[i * 4 + 2]!];
    if (!o.greys && Math.max(r, g, b) - Math.min(r, g, b) < 18) continue;
    seen++;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const one = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    [one.n, one.r, one.g, one.b] = [one.n + 1, one.r + r, one.g + g, one.b + b];
    buckets.set(key, one);
  }
  if (!seen) return [];
  const hex = (one: { n: number; r: number; g: number; b: number }) => "#" + [one.r, one.g, one.b].map((v) => Math.round(v / one.n).toString(16).padStart(2, "0")).join("");
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 6)
    .map((one) => ({ color: hex(one), share: one.n / seen }))
    .filter((one) => one.share > 0.04);
}
