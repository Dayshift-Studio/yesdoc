// A business's look: its logo, colours and typeface, so the agreements it
// sends read as its own documents. A brand is kept as a blob (JSON) under its
// SHA-256, like an uploaded form, and a document names the brand it was sent
// with in `brand`. So a signed version keeps the look it was signed in, and the
// page, the chat card and the PDF draw the same one.
//
// A brand only styles: the letterhead, the accent on buttons and rules, and
// the face of the titles. It never hides or restyles what the agreement says:
// colours are pulled back until the text reads clearly, and there is no room
// for anything but these few settings.

import type { Store } from "./store.ts";

export type Typeface = "grotesk" | "sans" | "serif" | "rounded" | "mono";
export const TYPEFACES: Typeface[] = ["sans", "serif", "grotesk", "rounded", "mono"];

/** How the letterhead sits: on the paper, or on a band of colour (for a light logo, or a site whose header is dark). */
export type Letterhead = "plain" | "band";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export type BrandImage = { blob: string; type: ImageType; w: number; h: number };

export type Wordmark = { parts: { text: string; color: string; weight: number }[]; tracking: number; w: number; h: number };

export type Brand = {
  v: 1;
  /** The business's name as its brand says it. */
  name: string;
  /** Where it was pulled from: a website, or a document the business liked. */
  source?: { kind: "website" | "document" | "set"; ref?: string };
  /** The logo in the letterhead. */
  logo?: BrandImage;
  /** A small square mark (an app icon), for spots too small for the logo. */
  icon?: BrandImage;
  /** Text. */
  ink: string;
  /** Buttons, the rule under the title, what is picked. */
  accent: string;
  /** The page behind the agreement: a tint, or white. */
  paper: string;
  letterhead: Letterhead;
  /** The band's colour, when the letterhead sits on one. */
  band?: string;
  /** The face of the titles. */
  type: Typeface;
  /** The family the brand uses, named first so a reader who has it sees it. `blob` is a self-hosted woff2 of an openly licensed face.
   * `weight` and `tracking` (in em) are how the site sets its headings. */
  font?: { family: string; blob?: string; weight?: number; tracking?: number };
  /** The dark colour the site uses for its bands: the cover of the agreement sits on it. */
  stage?: string;
  /** A name set in type, as the site's header draws it: each run with its colour and weight. `w`/`h` is its drawn size. */
  wordmark?: Wordmark;
  /** The corner radius of the site's buttons, in pixels. */
  radius?: number;
  /** What else was found, for the business to pick from. */
  choices?: { logos?: BrandImage[]; colors?: string[] };
};

// --- Colour -----------------------------------------------------------------

export type Rgb = [number, number, number];

export function parseColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    let hex = m[1]!;
    if (hex.length === 3 || hex.length === 4) hex = [...hex.slice(0, 3)].map((c) => c + c).join("");
    if (hex.length === 8) {
      if (parseInt(hex.slice(6), 16) < 200) return undefined; // mostly see-through: not a brand colour
      hex = hex.slice(0, 6);
    }
    return hex.length === 6 ? `#${hex}` : undefined;
  }
  m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
      if (a < 0.8) return undefined;
    }
    return toHex([Number(m[1]), Number(m[2]), Number(m[3])].map((n) => Math.min(255, n)) as Rgb);
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
      if (a < 0.8) return undefined;
    }
    return toHex(hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100));
  }
  const named: Record<string, string> = { white: "#ffffff", black: "#000000" };
  return named[v];
}

export const rgbOf = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
export const toHex = (rgb: Rgb) => `#${rgb.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("")}`;

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** How colourful: 0 for greys, up to 1. */
export function saturation(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255) as Rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  return (max - min) / (1 - Math.abs(2 * l - 1));
}

export function mix(a: string, b: string, t: number): string {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}

/** Moves `color` toward `toward` until it reads against `against` at `ratio`. */
function until(color: string, toward: string, against: string, ratio: number): string {
  if (contrast(color, against) >= ratio) return color;
  for (let t = 0.05; t <= 1; t += 0.05) {
    const next = mix(color, toward, t);
    if (contrast(next, against) >= ratio) return next;
  }
  return toward;
}

/** Text on a colour: white or near-black, whichever reads better. */
export const textOn = (bg: string) => (contrast("#ffffff", bg) >= contrast("#111111", bg) ? "#ffffff" : "#111111");

// --- Settling a brand ---------------------------------------------------------

export const DEFAULT_LOOK = { ink: "#14161c", accent: "#14161c", paper: "#f6f5f1" };

const clean = (text: unknown, max: number) => (typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A brand that reads clearly whatever was pulled: the paper is light, the
 * text dark on it, and the accent strong enough to see and to carry its
 * button's text. Same brand in, same brand out. */
export function settleBrand(input: Partial<Brand> & { name?: string }): Brand {
  let paper = parseColor(input.paper) ?? "#ffffff";
  // Agreements sit on light paper, always: a dark page is a site, not a document.
  if (luminance(paper) < 0.82) paper = mix(paper, "#ffffff", 0.94);
  if (luminance(paper) < 0.82) paper = "#ffffff";
  const ink = until(parseColor(input.ink) ?? DEFAULT_LOOK.ink, "#000000", paper, 13);
  let accent = parseColor(input.accent) ?? ink;
  // Seen on the paper as a rule, and as a button with its own text on it.
  accent = until(accent, "#000000", paper, 3);
  if (contrast(textOn(accent), accent) < 4.5) accent = until(accent, "#000000", textOn(accent) === "#ffffff" ? "#ffffff" : "#000000", 4.5);
  const letterhead: Letterhead = input.letterhead === "band" ? "band" : "plain";
  const band = letterhead === "band" ? (parseColor(input.band) ?? accent) : undefined;
  const type: Typeface = TYPEFACES.includes(input.type as Typeface) ? (input.type as Typeface) : "grotesk";
  const image = (one: BrandImage | undefined) =>
    one && /^[0-9a-f]{64}$/.test(one.blob) && IMAGE_TYPES.includes(one.type) && one.w > 0 && one.h > 0 ? { blob: one.blob, type: one.type, w: Math.round(one.w), h: Math.round(one.h) } : undefined;
  const logo = image(input.logo);
  const icon = image(input.icon);
  const family = clean(input.font?.family, 60).replace(/["\\;{}<>]/g, "");
  const colors = (input.choices?.colors ?? []).map((one) => parseColor(one)).filter((one): one is string => Boolean(one)).slice(0, 12);
  const logos = (input.choices?.logos ?? []).map(image).filter((one): one is BrandImage => Boolean(one)).slice(0, 8);
  const kind = input.source?.kind;
  // The cover: the site's own dark colour, else the accent or the ink when dark enough to carry light text.
  const darkEnough = (one: string | undefined): one is string => Boolean(one) && luminance(one!) <= 0.06;
  const pulledStage = parseColor(input.stage);
  const stage = darkEnough(pulledStage) ? pulledStage : undefined;
  const wordmark = settleWordmark(input.wordmark, ink);
  const weight = Number(input.font?.weight);
  const tracking = Number(input.font?.tracking);
  const radius = Number(input.radius);
  return {
    v: 1,
    name: clean(input.name, 80) || "Your business",
    ...(kind === "website" || kind === "document" || kind === "set" ? { source: { kind, ...(input.source?.ref ? { ref: clean(input.source.ref, 300) } : {}) } } : {}),
    ...(logo ? { logo } : {}),
    ...(icon ? { icon } : {}),
    ink,
    accent,
    paper,
    letterhead,
    ...(band ? { band } : {}),
    type,
    ...(family
      ? {
          font: {
            family,
            ...(input.font?.blob && /^[0-9a-f]{64}$/.test(input.font.blob) ? { blob: input.font.blob } : {}),
            ...(weight >= 100 && weight <= 900 ? { weight: Math.round(weight / 100) * 100 } : {}),
            ...(Number.isFinite(tracking) && tracking !== 0 ? { tracking: Math.max(-0.08, Math.min(0.2, Math.round(tracking * 1000) / 1000)) } : {}),
          },
        }
      : {}),
    ...(stage ? { stage } : {}),
    ...(wordmark ? { wordmark } : {}),
    ...(Number.isFinite(radius) && radius >= 0 ? { radius: Math.min(28, Math.round(radius)) } : {}),
    ...(colors.length || logos.length ? { choices: { ...(logos.length ? { logos } : {}), ...(colors.length ? { colors } : {}) } } : {}),
  };
}

function settleWordmark(input: Wordmark | undefined, ink: string): Wordmark | undefined {
  if (!input || !Array.isArray(input.parts)) return undefined;
  const parts = input.parts
    .slice(0, 6)
    .map((one) => ({ text: clean(one?.text, 40).replace(/[<>&]/g, ""), color: parseColor(one?.color) ?? ink, weight: Math.min(900, Math.max(100, Math.round((Number(one?.weight) || 400) / 100) * 100)) }))
    .filter((one) => one.text);
  const w = Number(input.w), h = Number(input.h);
  if (!parts.length || parts.map((one) => one.text).join("").length > 40 || !(w > 0 && h > 0)) return undefined;
  const tracking = Number(input.tracking);
  return { parts, tracking: Number.isFinite(tracking) ? Math.max(-0.1, Math.min(0.3, Math.round(tracking * 1000) / 1000)) : 0, w: Math.round(w), h: Math.round(h) };
}

/** A wordmark on a dark cover: its dark runs turn light, and a colour that would sink lifts until it reads. */
export function wordmarkOn(mark: Wordmark, behind: string): Wordmark["parts"] {
  return mark.parts.map((one) => ({ ...one, color: contrast(one.color, behind) >= 3 ? one.color : luminance(behind) < 0.2 ? until(one.color, "#ffffff", behind, luminance(one.color) < 0.06 ? 12 : 3.2) : until(one.color, "#000000", behind, 4.5) }));
}

/**
 * The wordmark as an SVG picture: each run in its colour and weight, the
 * brand's own face carried inside it (pictures load nothing from outside), and
 * stretched to the width it was drawn at on the site.
 */
export function wordmarkSvg(brand: Brand, font: Uint8Array | undefined, behind?: string): string | undefined {
  const mark = brand.wordmark;
  if (!mark) return undefined;
  const parts = behind ? wordmarkOn(mark, behind) : mark.parts;
  const family = brand.font?.family ?? "";
  const face = font ? `@font-face{font-family:"W";src:url(data:font/woff2;base64,${Buffer.from(font).toString("base64")}) format("woff2");font-weight:100 900}` : "";
  const size = Math.round(mark.h * 0.78 * 100) / 100;
  const runs = parts.map((one) => `<tspan fill="${one.color}" font-weight="${one.weight}">${one.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</tspan>`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${mark.w} ${mark.h}" width="${mark.w}" height="${mark.h}">` +
    `<style>${face}text{font-family:${font ? `"W",` : ""}"${family.replace(/["\<>]/g, "")}",${STACKS[brand.type]};font-size:${size}px;letter-spacing:${mark.tracking}em}</style>` +
    `<text x="0" y="${Math.round(mark.h * 0.8 * 100) / 100}" textLength="${mark.w}" lengthAdjust="spacingAndGlyphs">${runs}</text></svg>`
  );
}

/** The brand as kept, from its blob. Undefined when there is none or it can't be read. */
export async function readBrand(store: Pick<Store, "getBlob">, sha: string | undefined): Promise<Brand | undefined> {
  if (!sha || !/^[0-9a-f]{64}$/.test(sha)) return undefined;
  const bytes = await store.getBlob(sha);
  if (!bytes) return undefined;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Brand>;
    return parsed && parsed.v === 1 ? settleBrand(parsed) : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps a brand and gives back its id. The same brand always gets the same id. */
export async function keepBrand(store: Pick<Store, "putBlob">, brand: Partial<Brand>): Promise<{ sha: string; brand: Brand }> {
  const settled = settleBrand(brand);
  const sha = await store.putBlob(new TextEncoder().encode(JSON.stringify(settled)));
  return { sha, brand: settled };
}

// --- Faces --------------------------------------------------------------------

const STACKS: Record<Typeface, string> = {
  grotesk: `"Bricolage Grotesque", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
  sans: `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`,
  serif: `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif`,
  rounded: `ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, sans-serif`,
  mono: `"Martian Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
};

/** The CSS font stack for a brand's titles: its own family first, then the closest kind. */
export function titleStack(brand: Pick<Brand, "type" | "font">, ownFamily?: string): string {
  const own = ownFamily ?? brand.font?.family;
  return own ? `"${own.replace(/["\\]/g, "")}", ${STACKS[brand.type]}` : STACKS[brand.type];
}

/** Sorts a family name into the closest kind of face, by its name. */
export function typefaceOf(family: string | undefined): Typeface | undefined {
  if (!family) return undefined;
  const name = family.toLowerCase();
  if (/mono|code|courier|consol|menlo/.test(name)) return "mono";
  if (/round|nunito|quicksand|comfortaa|varela|fredoka|baloo|poppins/.test(name)) return "rounded";
  if (/sans/.test(name)) return "sans";
  if (
    /serif|garamond|georgia|times|playfair|merriweather|lora|baskerville|caslon|bodoni|didot|fraunces|cormorant|crimson|spectral|libre|tiempos|canela|freight|minion|palatino|cardo|domine|bitter|roboto slab|slab|recoleta|gt super|ogg|chronicle|mercury|lyon|publico|domaine|editorial|newsreader|instrument serif|dm serif|eb garamond|prata|abril|cinzel|bree/.test(
      name,
    )
  )
    return "serif";
  if (/bricolage|grotesk|grotesque|space grotesk|syne|clash|cabinet|general sans|satoshi|archivo/.test(name)) return "grotesk";
  return "sans";
}

// --- CSS ------------------------------------------------------------------------

/** The stylesheet that puts a brand on a page: every rule is under `.branded`,
 * so the brand dresses the agreement on a signer's page and the preview on the
 * business's brand page, and nothing else. `base` is where the brand's files are served. */
export function brandCss(brand: Brand, base: string): string {
  const family = brand.font?.blob ? `Brand ${base.slice(-8)}` : undefined;
  const title = titleStack(brand, family ? family : undefined);
  const onAccent = textOn(brand.accent);
  const bg = brand.paper;
  const soft = mix(brand.ink, bg, 0.42);
  const band = brand.band ?? brand.accent;
  const logo = brand.logo ?? brand.icon;
  const wide = logo ? logo.w / logo.h >= 1.8 : false;
  const height = logo ? (wide ? Math.max(28, Math.min(46, Math.round(170 / (logo.w / logo.h)) + 18)) : 44) : 0;
  const width = logo ? Math.round((height * logo.w) / logo.h) : 0;
  // A signer's page is dressed whole; on the business's own pages only the agreement is.
  const S = ":is(.branded, .branded-doc .paper)";
  // The letterhead on the business's own pages; a signer's page has the cover (coverCss).
  const L = ".branded-doc .paper";
  const lines = [
    family ? `@font-face { font-family: "${family}"; src: url("${base}/font") format("woff2"); font-weight: 100 900; font-display: swap; }` : "",
    `${S} { --ink: ${brand.ink}; --soft: ${soft}; --bg: ${bg}; --serif: ${title}; --brand-accent: ${brand.accent}; --brand-on-accent: ${onAccent}; --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; --line: ${mix(brand.ink, "#ffffff", 0.84)}; --paper: #ffffff; }`,
    `body.branded { background: var(--bg); }`,
    `${S} .doc-head { border-bottom-color: var(--brand-accent); }`,
    `${S} .doc-head h1, ${S} .totals .total { font-family: var(--serif); }`,
    `${S} button:not(.quiet):not(.link):not([class*="pick"]), ${S} .button:not(.quiet) { background: var(--brand-accent); border-color: var(--brand-accent); color: var(--brand-on-accent); }`,
    `${S} .card-pick:has(input:checked), ${S} .card-pick.picked { border-color: var(--brand-accent); box-shadow: inset 0 0 0 1px var(--brand-accent); }`,
    `${S} input[type="checkbox"], ${S} input[type="radio"] { accent-color: var(--brand-accent); }`,
    `${S} .sign-here, ${S} .totals .total { border-top-color: var(--brand-accent); }`,
  ];
  const banded = brand.letterhead === "band";
  const onBand = banded ? `background-color: ${band}; color: ${textOn(band)}; padding: .85rem 1.1rem; border-radius: 8px;` : "";
  if (logo) {
    const art = `url("${base}/${brand.logo ? "logo" : "icon"}")`;
    lines.push(
      wide
        ? // A wordmark says the name itself: it stands in for the name, which stays for screen readers.
          banded
          ? `${L} .doc-head .from { display: block; height: ${height}px; padding: .9rem 1.1rem; box-sizing: content-box; background: ${art} left center / contain no-repeat ${band}; background-origin: content-box; background-clip: padding-box; border-radius: 8px; color: transparent; font-size: 0; overflow: hidden; margin-bottom: 1.1rem; }`
          : `${L} .doc-head .from { display: block; width: min(100%, ${width}px); height: ${height}px; background: ${art} left center / contain no-repeat; color: transparent; font-size: 0; overflow: hidden; margin-bottom: 1.1rem; }`
        : `${L} .doc-head .from { display: flex; align-items: center; gap: .7rem; min-height: ${height}px; font-family: var(--serif); font-size: 1.15rem; ${onBand} }` +
            `\n${L} .doc-head .from::before { content: ""; flex: none; width: ${width}px; height: ${height}px; background: ${art} center / contain no-repeat; }`,
    );
  } else lines.push(`${L} .doc-head .from { font-family: var(--serif); font-size: 1.2rem; letter-spacing: -.01em; ${onBand} }`);
  lines.push(coverCss(brand, base, family));
  // The brand page's pickers: its colours, and its own face.
  swatchesOf(brand).forEach((one, i) => lines.push(`.brand-swatch.s-${i} { background: ${one}; }`));
  lines.push(`.face-aa.own { font-family: ${title}; }`);
  return lines.filter(Boolean).join("\n") + "\n";
}

/** Which cover a brand gets: dark (its own dark colour, light type on it) unless its logo is a dark picture, which needs a light one. */
export function coverOf(brand: Brand): { stage: string; onStage: string; soft: string; dark: boolean } {
  const darkLogo = Boolean(brand.logo) && !brand.wordmark && brand.letterhead !== "band";
  if (darkLogo) {
    const stage = mix(brand.accent, "#ffffff", 0.9);
    return { stage, onStage: brand.ink, soft: mix(brand.ink, stage, 0.35), dark: false };
  }
  const stage = brand.letterhead === "band" && brand.band && luminance(brand.band) <= 0.2 ? brand.band : (brand.stage ?? (luminance(brand.ink) <= 0.03 ? brand.ink : until(brand.accent, "#000000", "#ffffff", 13)));
  return { stage, onStage: "#ffffff", soft: mix("#ffffff", stage, 0.32), dark: true };
}

/**
 * The cover: a signer's page dressed whole. The brand's colour runs across the
 * top with its logo and the title set in its face; the agreement's sheet rises
 * over it, so the first lines of the agreement are there without scrolling; the
 * bar that signs follows along the bottom in the brand's colours.
 */
function coverCss(brand: Brand, base: string, family: string | undefined): string {
  const B = "body.branded";
  const cover = coverOf(brand);
  const sheet = mix(brand.paper, "#ffffff", 0.6);
  const radius = brand.radius ?? 10;
  const display = titleStack(brand, family);
  const weight = brand.font?.weight ?? 700;
  const track = brand.font?.tracking ?? -0.02;
  const mono = `ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  const lines = [
    `${B} { --page: ${brand.paper}; --stage: ${cover.stage}; --on-stage: ${cover.onStage}; --on-stage-soft: ${cover.soft}; --sheet: ${sheet}; --radius: ${radius}px; --display: ${display}; --gutter: clamp(1.1rem, 4vw, 2.8rem); background: var(--page); overflow-x: clip; }`,
    `${B} header.top.by { max-width: none; margin: 0; padding: 1rem max(1.25rem, calc(50vw - 30rem)) .4rem; background: var(--stage); }`,
    `${B} header.top.by .brand, ${B} header.top.by nav, ${B} header.top.by a { color: var(--on-stage-soft); }`,
    `${B} main { max-width: 60rem; padding-top: 0; }`,
    // A site set in one sans face reads in it all the way through; a serif or mono stays on the titles.
    brand.font && (brand.type === "sans" || brand.type === "grotesk") ? `${B} { --sans: ${display}; } ${B} .sheet { font-family: var(--sans); }` : "",
    `${B} .paper { background: none; border: 0; box-shadow: none; padding: 0; margin-top: 0; }`,
    `${B} .doc-head { margin: 0 calc(50% - 50vw); padding: 1.1rem calc(50vw - 50% + var(--gutter)) 4.4rem; background: var(--stage); color: var(--on-stage); border: 0; }`,
    // The sheet rises over the cover, so the agreement's first lines are on screen at once.
    `${B} .sheet { position: relative; margin-top: -3.2rem; padding: 2rem var(--gutter) 2.4rem; background: var(--sheet); border-radius: calc(var(--radius) + 8px); box-shadow: 0 1px 0 rgba(0,0,0,.04), 0 28px 60px -34px rgba(0,0,0,.45); }`,
    `${B} .doc-head h1 { font-family: var(--display); font-weight: ${weight}; letter-spacing: ${track}em; font-size: clamp(1.6rem, 4.2vw, 2.7rem); line-height: 1.08; color: var(--on-stage); max-width: 46rem; margin: 0 0 .45rem; text-wrap: balance; }`,
    // Who it is for and when, in one quiet line under the title: the agreement itself comes next.
    `${B} .doc-head .sub { display: block; margin: 0; font-size: .92rem; color: var(--on-stage-soft); }`,
    `${B} .doc-head .facts { display: none; }`,
    `${B} .doc-head .facts dt { font: 500 .7rem/1.2 ${mono}; letter-spacing: .14em; text-transform: uppercase; color: var(--on-stage-soft); margin: 0 0 .3rem; }`,
    `${B} .doc-head .facts dd { margin: 0; font-size: 1rem; color: var(--on-stage); }`,
    `${B} .doc-head .from { margin: 0 0 1.1rem; color: var(--on-stage); font-family: var(--display); font-weight: ${Math.max(600, weight)}; font-size: 1.05rem; letter-spacing: ${track}em; }`,
    `${B} h2, ${B} .totals .total { font-family: var(--display); font-weight: ${Math.max(600, Math.min(weight, 800))}; letter-spacing: ${Math.min(0, track / 2)}em; }`,
    `${B} .lines-title, ${B} .paper legend { font: 600 .72rem/1.3 ${mono}; letter-spacing: .12em; text-transform: uppercase; color: var(--brand-accent); }`,
    `${B} button, ${B} .button, ${B} .card-pick, ${B} input, ${B} textarea, ${B} .next { border-radius: var(--radius); }`,
    // The bar that signs follows along the bottom while the agreement is on screen.
    `${B} .next { position: sticky; bottom: .8rem; z-index: 3; background: var(--stage); color: var(--on-stage); box-shadow: 0 18px 40px -18px rgba(0,0,0,.55); }`,
    `${B} .next p, ${B} .next strong { color: inherit; }`,
    `${B} .next p + p { color: var(--on-stage-soft); }`,
    // When the brand's colour is the cover's, the sign button turns over so it still stands out.
    contrast(brand.accent, cover.stage) < 1.4 ? `${B} .next button:not(.quiet):not(.link):not([class*="pick"]), ${B} .next .button:not(.quiet):not(.link) { background: var(--on-stage); color: var(--stage); border-color: var(--on-stage); }` : "",
    `@media (max-width: 640px) { ${B} main { padding-inline: .6rem; } ${B} .doc-head { padding-top: .9rem; padding-bottom: 3.7rem; } ${B} .doc-head .from { margin-bottom: .8rem; } ${B} .sheet { margin-top: -2.8rem; border-radius: 16px; padding-inline: 1.1rem; } ${B} .next { bottom: .4rem; padding: .75rem .9rem; gap: .6rem; flex-wrap: nowrap; } ${B} .next p + p { display: none; } ${B} .next p { font-size: .82rem; } ${B} .next button { white-space: nowrap; padding-inline: .9rem; } }`,
  ];
  const mark = brand.wordmark;
  const logo = brand.logo;
  if (mark) {
    const h = 26;
    const w = Math.round((h * mark.w) / mark.h);
    lines.push(`${B} .doc-head .from { width: min(100%, ${w}px); height: ${h}px; background: url("${base}/wordmark${cover.dark ? "-on-stage" : ""}") left center / contain no-repeat; color: transparent; font-size: 0; overflow: hidden; }`);
  } else if (logo) {
    const wide = logo.w / logo.h >= 1.8;
    const h = wide ? Math.max(28, Math.min(44, Math.round(200 / (logo.w / logo.h)) + 10)) : 34;
    const w = Math.round((h * logo.w) / logo.h);
    lines.push(
      wide
        ? `${B} .doc-head .from { width: min(100%, ${w}px); height: ${h}px; background: url("${base}/logo") left center / contain no-repeat; color: transparent; font-size: 0; overflow: hidden; }`
        : `${B} .doc-head .from { display: flex; align-items: center; gap: .6rem; }\n${B} .doc-head .from::before { content: ""; flex: none; width: ${w}px; height: ${h}px; border-radius: 8px; background: url("${base}/logo") center / cover no-repeat; }`,
    );
  }
  return lines.filter(Boolean).join("\n");
}

/** The colours a business can pick from on its brand page: the accent first. */
export const swatchesOf = (brand: Brand) => [...new Set([brand.accent, ...(brand.choices?.colors ?? [])])];

/** What the chat card and an email need to dress the agreement: colours, faces and where the art is. */
export type BrandLook = {
  name: string;
  ink: string;
  accent: string;
  onAccent: string;
  paper: string;
  title: string;
  logo?: string;
  logoWide?: boolean;
  band?: string;
  onBand?: string;
  /** The cover the agreement's head sits on, as on the client's page: its colour, the type on it, the quieter type on it. */
  stage?: string;
  onStage?: string;
  onStageSoft?: string;
};

export function brandLook(brand: Brand, base: string): BrandLook {
  const logo = brand.logo ?? brand.icon;
  const cover = coverOf(brand);
  const art = brand.wordmark
    ? { logo: `${base}/wordmark${cover.dark ? "-on-stage" : ""}`, logoWide: true }
    : logo
      ? { logo: `${base}/${brand.logo ? "logo" : "icon"}`, logoWide: logo.w / logo.h >= 1.8 }
      : {};
  return {
    name: brand.name,
    ink: brand.ink,
    accent: brand.accent,
    onAccent: textOn(brand.accent),
    paper: brand.paper,
    title: titleStack(brand),
    ...art,
    ...(brand.letterhead === "band" ? { band: brand.band ?? brand.accent, onBand: textOn(brand.band ?? brand.accent) } : {}),
    stage: cover.stage,
    onStage: cover.onStage,
    onStageSoft: cover.soft,
  };
}

// --- PDF ------------------------------------------------------------------------

/** What the PDF letterhead needs: colours, a serif or not, and a PNG or JPEG to draw. */
export type PdfLook = {
  name: string;
  ink: Rgb;
  accent: Rgb;
  serif: boolean;
  band?: Rgb;
  image?: { bytes: Uint8Array; png: boolean; w: number; h: number; wide: boolean };
  /** The cover the first page opens on, as the client's page does: its colour, the type on it, and the wordmark set for it. */
  cover?: { stage: Rgb; on: Rgb; soft: Rgb; wordmark?: { text: string; color: Rgb; bold: boolean }[] };
};

export async function pdfLook(store: Pick<Store, "getBlob">, sha: string | undefined): Promise<PdfLook | undefined> {
  const brand = await readBrand(store, sha);
  if (!brand) return undefined;
  // pdf-lib draws PNG and JPEG: the logo if it is one, else the icon.
  let image: PdfLook["image"];
  for (const one of [brand.logo, brand.icon]) {
    if (!one || (one.type !== "image/png" && one.type !== "image/jpeg")) continue;
    const bytes = await store.getBlob(one.blob);
    if (bytes) {
      image = { bytes, png: one.type === "image/png", w: one.w, h: one.h, wide: one.w / one.h >= 1.8 };
      break;
    }
  }
  const unit = (hex: string) => rgbOf(hex).map((n) => n / 255) as Rgb;
  const cover = coverOf(brand);
  // A wordmark is type: drawn as its runs, each in its colour, heavy runs bold.
  const mark = brand.wordmark ? wordmarkOn(brand.wordmark, cover.stage).map((one) => ({ text: one.text, color: unit(one.color), bold: one.weight >= 600 })) : undefined;
  return {
    cover: { stage: unit(cover.stage), on: unit(cover.onStage), soft: unit(cover.soft), ...(mark ? { wordmark: mark } : {}) },
    name: brand.name,
    ink: unit(brand.ink),
    accent: unit(brand.accent),
    serif: brand.type === "serif",
    ...(brand.letterhead === "band" ? { band: unit(brand.band ?? brand.accent) } : {}),
    ...(image ? { image } : {}),
  };
}

// --- Whose brand ------------------------------------------------------------------

const NOT_A_NAME = new Set(["the", "and", "inc", "ltd", "llc", "llp", "corp", "company", "co", "group", "studio", "studios", "services", "solutions"]);
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((one) => one.length >= 3 && !NOT_A_NAME.has(one));
const mainLabel = (host: string) => {
  const labels = host.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0]!.replace(/^www\./, "").split(".");
  return labels.length >= 2 ? labels[labels.length - 2]! : labels[0]!;
};

/**
 * Whether a brand belongs on an agreement from this sender: the names share a
 * word ("Harbour & Pine" and "Harbour and Pine Realty"), or the brand's website
 * is named for it ("harbourpine.com"). The sender's name is the business's, so
 * an account that sends for another business ("Park Loop Walks" from a
 * "Dayshift Studio" account) sends it plain, rather than in someone else's logo.
 */
export function brandFits(brand: Pick<Brand, "name" | "source">, from: { name: string; email?: string }): boolean {
  const theirs = new Set(wordsOf(brand.name));
  const said = wordsOf(from.name);
  if (said.some((one) => theirs.has(one))) return true;
  const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const a = squash(brand.name);
  const b = squash(from.name);
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true;
  const site = brand.source?.kind === "website" && brand.source.ref ? mainLabel(brand.source.ref) : "";
  // The brand's website named for the sender: "harbourpine.com" for "Harbour Pine Realty".
  return Boolean(site && site.length >= 4 && b.includes(site));
}
