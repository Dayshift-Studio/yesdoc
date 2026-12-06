// Pulls a business's look from its website, or from a document it likes, so
// its agreements read as its own with nothing to set up: the logo in its
// header, the colour on its buttons, the face of its headings.
//
// Everything is fetched by this server, under tight limits: http(s) to a
// named host only (no addresses, no local names), a few redirects each
// checked again, small files, and a few seconds in all.

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { inflateSync } from "node:zlib";
import { type Brand, type BrandImage, type ImageType, colorsForBrand, luminance, mix, parseColor, readPdfBrand, saturation, typefaceOf } from "@yesdoc/core";

type Put = (bytes: Uint8Array) => Promise<string>;
/** `via` says how a website was read: in a browser, as drawn, or from its HTML. */
/** `judged` says what made the picks: the rules, or the model that checked them. */
export type Pulled = { brand: Partial<Brand>; found: string[]; via?: "browser" | "html"; browserError?: string; judged?: string };

const PAGE_BYTES = 2_000_000;
const CSS_BYTES = 800_000;
const IMAGE_BYTES = 600_000;
const FONT_BYTES = 300_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 YesDocBrand/1";

export class PullError extends Error {}

/** A web address this server may fetch: http(s), a named public host, the usual port. */
export function fetchable(raw: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.username || url.password || (url.port && url.port !== "443" && url.port !== "80")) return undefined;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // Names only: no IP addresses (v4 or v6), nothing local, internal or wildcard-rebinding.
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[") || host.includes(":")) return undefined;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example|nip\.io|sslip\.io|xip\.io|lvh\.me|localtest\.me|vcap\.me)$/.test(host)) return undefined;
  if (/^(metadata|169-254|instance-data)/.test(host)) return undefined;
  if (/(^|\.)(127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(\.|$)/.test(host)) return undefined;
  return url;
}

/** True only for globally routable unicast IPv4 and IPv6 addresses. */
export function publicIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
  const v = isIP(clean);
  if (v === 4) {
    const p = clean.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b, c] = p as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (v === 6) {
    // Handle IPv4-embedded forms such as ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1.
    const v4Tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
    if (v4Tail) {
      if (!publicIp(v4Tail[1]!)) return false;
      const prefix = clean.slice(0, v4Tail.index);
      if (prefix === "::ffff" || prefix === "0:0:0:0:0:ffff" || prefix === "::") return prefix !== "::";
    }
    const halves = clean.split("::");
    if (halves.length > 2) return false;
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    const expand = (parts: string[]) =>
      parts.flatMap((part) => {
        if (!part.includes(".")) return [parseInt(part, 16)];
        const o = part.split(".").map(Number);
        return [(o[0]! << 8) | o[1]!, (o[2]! << 8) | o[3]!];
      });
    const l = expand(left);
    const r = expand(right);
    const groups = halves.length === 2 ? [...l, ...Array<number>(Math.max(0, 8 - l.length - r.length)).fill(0), ...r] : l;
    if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return false;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
    const v4FromWords = () => `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    if (groups.every((g) => g === 0)) return false; // ::
    if (groups.slice(0, 7).every((g) => g === 0) && g7 === 1) return false; // ::1
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return g5 === 0xffff && publicIp(v4FromWords());
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return publicIp(v4FromWords()); // NAT64
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false; // 100::/64 discard
    if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
    if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA (includes Fly fdaa::/16)
    if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((g0 & 0xff00) === 0xff00) return false; // multicast
    return true;
  }
  return false;
}

export type HostLookup = (hostname: string) => Promise<{ address: string }[]>;

/** Resolves a host and refuses if any address is local, private or reserved. */
export async function assertPublicHost(hostname: string, lookup: HostLookup = (h) => dnsLookup(h, { all: true, verbatim: true })): Promise<void> {
  let records: { address: string }[];
  try {
    records = await lookup(hostname);
  } catch {
    throw new PullError(`YesDoc couldn't reach ${hostname}. Check the address.`);
  }
  if (!records.length || !records.every((r) => publicIp(r.address)))
    throw new PullError("That address isn't a public website YesDoc can open.");
}

export async function get(fetcher: typeof fetch, raw: string, max: number, accept: string, signal: AbortSignal, lookup?: HostLookup): Promise<{ url: URL; type: string; bytes: Uint8Array } | undefined> {
  let url = fetchable(raw);
  for (let hop = 0; url && hop < 5; hop += 1) {
    if (fetcher === fetch || lookup) {
      try {
        await assertPublicHost(url.hostname, lookup);
      } catch {
        return undefined;
      }
    }
    const res = await fetcher(url, { redirect: "manual", signal, headers: { "user-agent": UA, accept, "accept-language": "en" } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      url = next ? fetchable(new URL(next, url).toString()) : undefined;
      continue;
    }
    if (!res.ok || !res.body) return undefined;
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > max) return undefined;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > max) return undefined;
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) bytes.set(chunk, (at += chunk.length) - chunk.length);
    return { url, type: (res.headers.get("content-type") ?? "").toLowerCase(), bytes };
  }
  return undefined;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const decode = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const key = m[1]!.toLowerCase();
    if (key in out) continue;
    out[key] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

const tags = (html: string, name: string) => [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gi"))].map((m) => ({ at: m.index ?? 0, attrs: attrs(m[1] ?? "") }));

// --- Images -------------------------------------------------------------------

/** What an image is and how big, from its bytes. Undefined for anything we don't keep. */
export function sniffImage(bytes: Uint8Array): { type: ImageType; w: number; h: number } | undefined {
  const b = bytes;
  const u32 = (i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "image/png", w: u32(16), h: u32(20) };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { type: "image/gif", w: b[6]! | (b[7]! << 8), h: b[8]! | (b[9]! << 8) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      const len = (b[i + 2]! << 8) | b[i + 3]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { type: "image/jpeg", h: (b[i + 5]! << 8) | b[i + 6]!, w: (b[i + 7]! << 8) | b[i + 8]! };
      i += 2 + len;
    }
    return undefined;
  }
  if (b.length > 30 && text(b.subarray(0, 4)) === "RIFF" && text(b.subarray(8, 12)) === "WEBP") {
    const kind = text(b.subarray(12, 16));
    if (kind === "VP8X") return { type: "image/webp", w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    if (kind === "VP8L") return { type: "image/webp", w: 1 + (b[21]! | ((b[22]! & 0x3f) << 8)), h: 1 + (((b[22]! >> 6) | (b[23]! << 2) | ((b[24]! & 0x0f) << 10)) & 0x3fff) };
    if (kind === "VP8 ") return { type: "image/webp", w: (b[26]! | (b[27]! << 8)) & 0x3fff, h: (b[28]! | (b[29]! << 8)) & 0x3fff };
    return undefined;
  }
  const head = text(b.subarray(0, Math.min(b.length, 4000))).trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype[^>]*>\s*)?<svg\b/i.test(head)) {
    const svg = /<svg\b([^>]*)>/i.exec(head);
    const a = attrs(svg?.[1] ?? "");
    const box = (a.viewbox ?? "").split(/[\s,]+/).map(Number);
    const num = (v: string | undefined) => (v && /^[\d.]+(px)?$/.test(v) ? parseFloat(v) : undefined);
    const w = num(a.width) ?? (box.length === 4 ? box[2] : undefined);
    const h = num(a.height) ?? (box.length === 4 ? box[3] : undefined);
    return w && h ? { type: "image/svg+xml", w, h } : undefined;
  }
  return undefined;
}

/** An SVG made safe to serve as an image: no scripts, no handlers, nothing fetched from elsewhere. */
export function cleanSvg(svg: string): string {
  let out = svg
    .replace(/<(script|foreignObject|iframe|object|embed|meta)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|foreignObject|iframe|object|embed|meta)\b[^>]*\/?>/gi, "")
    .replace(/@import\b[^;{}]*;?/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (whole, dq, sq, bare) => {
      const value = decode(dq ?? sq ?? bare ?? "").replace(/[\u0000-\u0020]+/g, "");
      return /^#|^data:image\/(png|jpeg|webp|gif);base64,/i.test(value) ? whole : "";
    });
  if (!/xmlns=/.test(out.slice(0, out.indexOf(">")))) out = out.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return out;
}

/** Light enough that it would vanish on white paper: an SVG whose every fill is pale. */
function paleSvg(svg: string): boolean {
  const fills = [...svg.matchAll(/(?:fill|stroke|stop-color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|white|black)/gi)].map((m) => parseColor(m[1]!)).filter((one): one is string => Boolean(one));
  return fills.length > 0 && fills.every((one) => luminance(one) > 0.72);
}

/**
 * Light enough that it would vanish on white paper: a PNG whose visible
 * pixels are nearly all pale, like a white logo made for a dark header.
 */
export function palePng(bytes: Uint8Array): boolean {
  try {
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
    if (depth !== 8 || interlaced || !w || !h || w * h > 4_000_000) return false;
    const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[kind];
    if (!channels) return false;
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
    let seen = 0, pale = 0;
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
      if (a < 128) continue;
      seen++;
      if ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.8) pale++;
    }
    // An opaque picture is its own background; it reads on any paper.
    return seen > 0 && seen < w * h * 0.95 && pale / seen > 0.5;
  } catch {
    return false;
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export async function keepImage(put: Put, bytes: Uint8Array): Promise<(BrandImage & { pale?: boolean }) | undefined> {
  let kept = bytes;
  const seen = sniffImage(bytes);
  if (!seen || seen.w < 8 || seen.h < 8) return undefined;
  let pale = false;
  if (seen.type === "image/svg+xml") {
    // Many sites ship a PNG wrapped in an SVG. Keep the picture itself: it prints in the PDF too.
    const raw = text(bytes);
    const inner = /data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)/.exec(raw);
    if (inner && !/<(?:path|text|circle|rect|polygon|ellipse|line)\b/i.test(raw)) {
      const picture = Uint8Array.from(Buffer.from(inner[1]!, "base64"));
      const found = sniffImage(picture);
      if (found && found.type !== "image/svg+xml" && found.w >= 8 && found.h >= 8) {
        const light = found.type === "image/png" && palePng(picture);
        return { blob: await put(picture), ...found, ...(light ? { pale: true } : {}) };
      }
    }
    const svg = cleanSvg(raw);
    pale = paleSvg(svg);
    kept = new TextEncoder().encode(svg);
  }
  if (seen.type === "image/png") pale = palePng(bytes);
  return { blob: await put(kept), ...seen, ...(pale ? { pale } : {}) };
}

// --- CSS ----------------------------------------------------------------------

type Rule = { selector: string; body: string };
function rulesOf(css: string): Rule[] {
  const out: Rule[] = [];
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of flat.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) out.push({ selector: m[1]!.trim(), body: m[2]! });
  return out;
}

const decl = (body: string, prop: string) => new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;!]+)`, "i").exec(body)?.[1]?.trim();

/** Resolves var(--x) once against the custom properties found. */
function resolve(value: string | undefined, vars: Map<string, string>): string | undefined {
  if (!value) return undefined;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/g, (_, name, fallback) => vars.get(name) ?? fallback ?? "");
}

function colorIn(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const m = /(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\))/i.exec(value);
  return parseColor(m?.[1] ?? value);
}

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+|-apple-system|blinkmacsystemfont|inherit|initial|unset|var\(.*|segoe ui|roboto|helvetica neue|helvetica|arial|apple color emoji|segoe ui emoji|segoe ui symbol|noto color emoji)$/i;
function firstFamily(value: string | undefined): string | undefined {
  if (!value) return undefined;
  for (const raw of value.split(",")) {
    const name = raw.trim().replace(/^["']|["']$/g, "").trim();
    if (name && !GENERIC.test(name) && name.length < 50) return name;
  }
  return undefined;
}

// --- Pulling -----------------------------------------------------------------

/** Pulls a brand from a website. Never throws for what the site lacks: it returns what it found. */
export async function pullWebsite(raw: string, o: { fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<Pulled> {
  const start = fetchable(raw);
  if (!start) throw new PullError("That isn't a website address YesDoc can read. Give the site's address, like acme.com.");
  const signal = AbortSignal.timeout(o.timeoutMs ?? 9000);
  const found: string[] = [];
  let page: Awaited<ReturnType<typeof get>>;
  try {
    page = await get(o.fetch, start.toString(), PAGE_BYTES, "text/html,application/xhtml+xml", signal);
  } catch {
    page = undefined;
  }
  if (!page) throw new PullError(`YesDoc couldn't open ${start.hostname}. Check the address, or set the brand by hand.`);
  const html = text(page.bytes);
  const base = page.url;
  const abs = (href: string | undefined) => {
    if (!href) return undefined;
    try {
      return new URL(href.trim(), base).toString();
    } catch {
      return undefined;
    }
  };
  const metas = tags(html, "meta");
  const meta = (key: string) => metas.find((one) => (one.attrs.property ?? one.attrs.name ?? "").toLowerCase() === key)?.attrs.content?.trim();
  const links = tags(html, "link");

  // The name.
  const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => {
    try {
      const parsed = JSON.parse(m[1]!) as unknown;
      const all = Array.isArray(parsed) ? parsed : [parsed, ...(((parsed as { "@graph"?: unknown[] })?.["@graph"] as unknown[]) ?? [])];
      return all.filter((one): one is Record<string, unknown> => Boolean(one) && typeof one === "object");
    } catch {
      return [];
    }
  });
  const org = ld.find((one) => /Organization|LocalBusiness|Corporation|Store|Brand|Agent|Service|Contractor|Professional/i.test(String(one["@type"] ?? "")));
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim();
  const host = base.hostname.replace(/^www\./, "");
  const titleName = title
    .split(/\s+[|·•–—-]\s+|\s*[|·•]\s*/)
    .map((one) => one.trim())
    .filter(Boolean)
    .sort((a, b) => {
      // The part that looks most like the domain, else the shortest.
      const key = host.split(".")[0]!.replace(/[^a-z]/g, "");
      const near = (s: string) => (s.toLowerCase().replace(/[^a-z]/g, "").includes(key) || key.includes(s.toLowerCase().replace(/[^a-z]/g, "")) ? 0 : 1);
      return near(a) - near(b) || a.length - b.length;
    })[0];
  const name = (meta("og:site_name") || meta("application-name") || (typeof org?.name === "string" ? org.name : "") || titleName || host).slice(0, 80);

  // The stylesheets: inline, then a few linked ones, in order.
  const sheets: string[] = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]!);
  const sheetHrefs = links
    .filter((one) => /(^|\s)stylesheet(\s|$)/i.test(one.attrs.rel ?? "") && one.attrs.href && !/fonts\.googleapis|use\.typekit|print/i.test(one.attrs.href + (one.attrs.media ?? "")))
    .map((one) => abs(one.attrs.href))
    .filter((one): one is string => Boolean(one))
    .slice(0, 5);
  const fetched = await Promise.all(sheetHrefs.map((href) => get(o.fetch, href, CSS_BYTES, "text/css", signal).catch(() => undefined)));
  for (const one of fetched) if (one) sheets.push(text(one.bytes));
  const css = sheets.join("\n");
  const rules = rulesOf(css);
  const vars = new Map<string, string>();
  for (const rule of rules) if (/(^|,)\s*(:root|html|body)\b/.test(rule.selector)) for (const m of rule.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) if (!vars.has(m[1]!)) vars.set(m[1]!, m[2]!.trim());
  for (const rule of rules) for (const m of rule.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) if (!vars.has(m[1]!)) vars.set(m[1]!, m[2]!.trim());
  const colorOf = (value: string | undefined) => colorIn(resolve(value, vars));

  // Colours: what the brand names as its own, then its buttons, then the browser's theme colour, then what it uses most.
  const strong = (one: string | undefined): one is string => Boolean(one) && saturation(one!) >= 0.25 && luminance(one!) > 0.015 && luminance(one!) < 0.8;
  const named: string[] = [];
  for (const [key, value] of vars) if (/(primary|brand|accent|main|cta|highlight|theme)/i.test(key) && !/(text|fg|foreground|contrast|light|lighter|bg-?light|hover|50|100|200)\b/i.test(key)) {
    const color = colorOf(value);
    if (color) named.push(color);
  }
  const buttons: string[] = [];
  const counts = new Map<string, number>();
  let bodyBg: string | undefined;
  let bodyInk: string | undefined;
  let headerBg: string | undefined;
  let headingFamily: string | undefined;
  let bodyFamily: string | undefined;
  for (const rule of rules) {
    const sel = rule.selector.toLowerCase();
    const bg = colorOf(decl(rule.body, "background-color") ?? decl(rule.body, "background"));
    const fg = colorOf(decl(rule.body, "color"));
    if (/(^|[\s,.#])(button|btn|cta|\.button|\[type=submit\])/.test(sel) && !/:(hover|focus|active|disabled)|secondary|outline|ghost|link|close|toggle/.test(sel) && bg) buttons.push(bg);
    if (/^(html|body|html,\s*body|body,\s*html)$/.test(sel)) {
      bodyBg ??= bg;
      bodyInk ??= fg;
      bodyFamily ??= firstFamily(resolve(decl(rule.body, "font-family"), vars));
    }
    if (/(^|[\s,])(header|\.site-header|\.header|#header|\.navbar|\.nav-bar|\.topbar|\.masthead)(\b|$)/.test(sel) && !/:hover|footer|\s(a|li|button)\b/.test(sel) && bg) headerBg ??= bg;
    if (/(^|[\s,])(h1|h2|\.h1|\.heading|\.title|\.display|\.headline)(\b|$)/.test(sel)) headingFamily ??= firstFamily(resolve(decl(rule.body, "font-family"), vars));
    for (const m of rule.body.matchAll(/(#[0-9a-f]{3,8}\b|rgba?\([^)]*\))/gi)) {
      const color = parseColor(m[1]!);
      if (color) counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  }
  for (const [key, value] of vars) {
    if (!headingFamily && /font-?(heading|display|title|serif|head)/i.test(key)) headingFamily = firstFamily(value);
    if (!bodyFamily && /font-?(body|base|sans|text|primary)/i.test(key)) bodyFamily = firstFamily(value);
  }
  const theme = parseColor(meta("theme-color")) ?? parseColor(meta("msapplication-tilecolor"));
  const byUse = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([color]) => color);
  // A brand's ramp (primary-100 to primary-900) names many shades: the one deep enough to carry a button's white text wins.
  const deep = (one: string | undefined): one is string => strong(one) && luminance(one) >= 0.02 && luminance(one) <= 0.15;
  const accent =
    [...named, ...buttons].find(deep) ?? [...named, ...buttons].find(strong) ?? (theme && strong(theme) ? theme : undefined) ?? byUse.find(deep) ?? byUse.find(strong) ?? buttons.find((one) => luminance(one) < 0.1);
  if (accent) found.push("colour");
  const palette = [...new Set([...(accent ? [accent] : []), ...named, ...buttons, ...(theme ? [theme] : []), ...byUse].filter(strong))].slice(0, 8);
  const darkSite = bodyBg ? luminance(bodyBg) < 0.2 : false;
  const ink = bodyInk && !darkSite && luminance(bodyInk) < 0.2 ? bodyInk : undefined;
  const paper = bodyBg && !darkSite && luminance(bodyBg) > 0.82 && bodyBg !== "#ffffff" ? bodyBg : accent ? mix(accent, "#ffffff", 0.955) : undefined;

  // Faces: Google Fonts the page loads, then the headings' and body's families.
  const googleFamilies = links
    .filter((one) => /fonts\.googleapis\.com\/css/.test(one.attrs.href ?? ""))
    .flatMap((one) => [...(one.attrs.href ?? "").matchAll(/family=([^&:]+)/g)].map((m) => decodeURIComponent(m[1]!.replace(/\+/g, " ")).trim()));
  const family = headingFamily ?? bodyFamily ?? googleFamilies[0];
  const type = typefaceOf(family);
  if (family) found.push("type");

  // The logo: the business's own mark in its header, then what its data names, then its icons.
  const header = /<header\b[\s\S]*?<\/header>/i.exec(html)?.[0] ?? /<(nav|div)\b[^>]*(class|id)="[^"]*(header|navbar|masthead|topbar)[^"]*"[\s\S]{0,20000}/i.exec(html)?.[0] ?? html.slice(0, Math.min(html.length, 60000));
  const headerAt = html.indexOf(header);
  const candidates: { href?: string; svg?: string; score: number }[] = [];
  for (const img of tags(html, "img")) {
    const a = img.attrs;
    const src = a.src && !a.src.startsWith("data:image/gif") ? a.src : (a["data-src"] ?? a["data-lazy-src"] ?? a.srcset?.split(",")[0]?.trim().split(/\s+/)[0]);
    if (!src) continue;
    const hay = `${a.class ?? ""} ${a.id ?? ""} ${a.alt ?? ""} ${src}`.toLowerCase();
    const inHeader = img.at >= headerAt && img.at <= headerAt + header.length;
    let score = 0;
    if (/logo|brand|wordmark/.test(hay)) score += 5;
    if (inHeader) score += 3;
    if (a.alt && name && a.alt.toLowerCase().includes(name.toLowerCase().split(" ")[0]!)) score += 2;
    if (/icon|avatar|flag|badge|award|partner|client|sprite|payment|social|facebook|instagram|twitter|linkedin|youtube|footer|apple|google-play|app-store|cookie/.test(hay)) score -= 6;
    if (score >= 4) candidates.push({ href: abs(src), score });
  }
  for (const m of header.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
    const svg = m[0];
    const before = header.slice(Math.max(0, (m.index ?? 0) - 300), m.index ?? 0);
    const hay = `${svg.slice(0, 400)} ${before.slice(-300)}`.toLowerCase();
    if (svg.length < 200 || svg.length > 200_000 || /<use\b/.test(svg)) continue;
    let score = 2;
    if (/logo|brand|wordmark|home/.test(hay)) score += 4;
    if (/href="\/"|href="https?:\/\/[^"]*\/"/.test(before.slice(-200))) score += 2;
    if (/icon|menu|search|cart|close|arrow|chevron|hamburger|user|account/.test(hay)) score -= 6;
    if (score >= 4) candidates.push({ svg, score });
  }
  const ldLogo = org?.logo;
  const ldHref = typeof ldLogo === "string" ? ldLogo : ldLogo && typeof ldLogo === "object" && typeof (ldLogo as { url?: unknown }).url === "string" ? (ldLogo as { url: string }).url : undefined;
  if (ldHref) candidates.push({ href: abs(ldHref), score: 4 });
  const svgIcon = links.find((one) => /(^|\s)icon(\s|$)/i.test(one.attrs.rel ?? "") && /svg/.test(`${one.attrs.type ?? ""}${one.attrs.href ?? ""}`));
  if (svgIcon) candidates.push({ href: abs(svgIcon.attrs.href), score: 1 });
  candidates.sort((a, b) => b.score - a.score);

  const logos: (BrandImage & { pale?: boolean })[] = [];
  const seen = new Set<string>();
  for (const one of candidates.slice(0, 6)) {
    const key = one.href ?? one.svg!.slice(0, 400);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (one.svg) {
        const kept = await keepImage(o.put, new TextEncoder().encode(one.svg));
        if (kept) logos.push(kept);
      } else if (one.href) {
        const got = await get(o.fetch, one.href, IMAGE_BYTES, "image/svg+xml,image/png,image/webp,image/*", signal);
        const kept = got && (await keepImage(o.put, got.bytes));
        if (kept) logos.push(kept);
      }
    } catch {
      // That one couldn't be had; the next may.
    }
    if (logos.length >= 3) break;
  }

  // A square icon for small places and for the PDF when the logo is an SVG.
  let icon: BrandImage | undefined;
  const touch = links
    .filter((one) => /apple-touch-icon|(^|\s)icon(\s|$)/i.test(one.attrs.rel ?? "") && one.attrs.href && !/\.(ico|svg)(\?|$)/i.test(one.attrs.href))
    .sort((a, b) => Number(/apple/.test(b.attrs.rel ?? "")) - Number(/apple/.test(a.attrs.rel ?? "")) || parseInt(b.attrs.sizes ?? "0") - parseInt(a.attrs.sizes ?? "0"))[0];
  try {
    const got = touch ? await get(o.fetch, abs(touch.attrs.href)!, IMAGE_BYTES, "image/png,image/*", signal) : undefined;
    const kept = got && (await keepImage(o.put, got.bytes));
    if (kept && kept.w >= 48 && kept.type !== "image/svg+xml") icon = kept;
  } catch {
    // No icon: the logo or the name stands.
  }
  // Prefer a logo that is wider than tall: it carries the name.
  const logo = logos.find((one) => one.w / one.h >= 1.6) ?? logos[0];
  if (logo) found.push("logo");

  // A pale logo, or a site with a dark header, sits on a band of its own colour.
  const dark = (one: string | undefined) => Boolean(one) && luminance(one!) < 0.3;
  const band = logo?.pale ? (dark(headerBg) ? headerBg : dark(bodyBg) ? bodyBg : ([...palette].sort((x, y) => luminance(x) - luminance(y)).find((one) => luminance(one) < 0.1 && luminance(one) > 0.01) ?? accent ?? "#111111")) : dark(headerBg) && logo ? headerBg : undefined;

  // An openly licensed face can be served from here, so the titles are set in it.
  let font: Brand["font"];
  if (family) {
    font = { family };
    try {
      const blob = await googleFont(o.fetch, o.put, family, signal);
      if (blob) font.blob = blob;
    } catch {
      // The family is named first in the stack: who has it sees it.
    }
  }

  const strip = ({ pale: _pale, ...rest }: BrandImage & { pale?: boolean }): BrandImage => rest;
  return {
    found,
    brand: {
      name,
      source: { kind: "website", ref: `${base.protocol}//${base.hostname}` },
      ...(logo ? { logo: strip(logo) } : {}),
      ...(icon ? { icon } : {}),
      ...(accent ? { accent } : {}),
      ...(ink ? { ink } : {}),
      ...(paper ? { paper } : {}),
      letterhead: band ? "band" : "plain",
      ...(band ? { band } : {}),
      ...(type ? { type } : {}),
      ...(font ? { font } : {}),
      choices: { logos: logos.map(strip), colors: palette },
    },
  };
}

/** A face from Google Fonts (all openly licensed), its Latin set at a title weight, kept here as woff2. */
export async function googleFont(fetcher: typeof fetch, put: Put, family: string, signal: AbortSignal): Promise<string | undefined> {
  const q = encodeURIComponent(family).replace(/%20/g, "+");
  // The variable face where there is one, so every weight the site uses is the real one.
  let sheet: Awaited<ReturnType<typeof get>>;
  for (const range of ["100..900", "400..900", "200..800", "300..700"]) {
    sheet = await get(fetcher, `https://fonts.googleapis.com/css2?family=${q}:wght@${range}&display=swap`, 100_000, "text/css", signal).catch(() => undefined);
    if (sheet && text(sheet.bytes).includes("@font-face")) break;
    sheet = undefined;
  }
  sheet ??= await get(fetcher, `https://fonts.googleapis.com/css2?family=${q}:wght@600&display=swap`, 100_000, "text/css", signal);
  sheet ??= await get(fetcher, `https://fonts.googleapis.com/css2?family=${q}&display=swap`, 100_000, "text/css", signal);
  if (!sheet) return undefined;
  const css = text(sheet.bytes);
  const blocks = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)];
  const latin = blocks.find((m) => m[1] === "latin") ?? blocks.at(-1);
  const src = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/.exec(latin?.[2] ?? css)?.[1];
  if (!src) return undefined;
  const font = await get(fetcher, src, FONT_BYTES, "font/woff2", signal);
  if (!font || text(font.bytes.subarray(0, 4)) !== "wOF2") return undefined;
  return put(font.bytes);
}

/** Pulls a brand from a PDF the business likes: its logo, its colours and its faces. */
export async function pullDocument(bytes: Uint8Array, o: { put: Put; name?: string; fileName?: string }): Promise<Pulled> {
  const read = await readPdfBrand(bytes);
  const found: string[] = [];
  const { ink, accent, others } = colorsForBrand(read.colors);
  if (accent) found.push("colour");
  const family = read.fonts[0];
  const type = typefaceOf(family);
  if (family) found.push("type");
  let logo: BrandImage | undefined;
  if (read.logo) {
    logo = { blob: await o.put(read.logo.png), type: "image/png", w: read.logo.w, h: read.logo.h };
    found.push("logo");
  }
  return {
    found,
    brand: {
      name: o.name ?? read.title ?? "Your business",
      source: { kind: "document", ...(o.fileName ? { ref: o.fileName.slice(0, 120) } : {}) },
      ...(logo ? { logo } : {}),
      ...(ink ? { ink } : {}),
      ...(accent ? { accent, paper: mix(accent, "#ffffff", 0.955) } : {}),
      letterhead: "plain",
      ...(type ? { type } : {}),
      ...(family ? { font: { family } } : {}),
      choices: { ...(logo ? { logos: [logo] } : {}), colors: others },
    },
  };
}

/** Keeps an image the business (or its agent) handed over as their logo. */
export async function logoFrom(bytes: Uint8Array, put: Put): Promise<BrandImage | undefined> {
  if (bytes.length > IMAGE_BYTES) throw new PullError(`A logo is up to ${Math.round(IMAGE_BYTES / 1000)} KB. Use a smaller PNG, JPEG, WebP or SVG.`);
  const kept = await keepImage(put, bytes);
  if (!kept) return undefined;
  const { pale: _pale, ...rest } = kept;
  return rest;
}

/** Fetches a logo from a link an assistant gave, under the same limits as a website. */
export async function pullImage(raw: string, o: { fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<BrandImage> {
  if (!fetchable(raw)) throw new PullError("That logo link isn't one YesDoc can fetch. Give an https link on the business's own site.");
  const signal = AbortSignal.timeout(o.timeoutMs ?? 6000);
  const got = await get(o.fetch, raw, IMAGE_BYTES, "image/svg+xml,image/png,image/webp,image/*", signal).catch(() => undefined);
  const kept = got && (await keepImage(o.put, got.bytes));
  if (!kept) throw new PullError("No PNG, JPEG, WebP or SVG logo came back from that link.");
  const { pale: _pale, ...rest } = kept;
  return rest;
}
