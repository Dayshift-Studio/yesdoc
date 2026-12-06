// Picks a business's brand from what a browser found on its website: which of
// the marks it drew is the logo, which colour should run down the agreement's
// spine, which colour marks what the client picks, and which faces it sets.
//
// The rules pick first, from where each thing was seen (the home link, the
// main button, a dark band). Then, where a model is set up, a cheap model that
// can see looks at the first screen and the marks, and may change a pick, but
// only to another of the things found: it can't make up a colour or a logo.

import { luminance, mix, parseColor, saturation } from "@yesdoc/core";

import type { Face, Mark, Seen } from "./brand-read-page.ts";

export const JUDGE_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";
/** Cheap and sees pictures. YESDOC_BRAND_MODEL picks another. */
export const JUDGE_MODEL = "openai/gpt-6-luna";

/** A mark as drawn alone: its picture (PNG), laid on what is behind it on the site for the judge's eyes. */
export type DrawnMark = Mark & { png: Uint8Array; onSite: Uint8Array; pale: boolean; photo: boolean; inks: { color: string; share: number }[]; pw: number; ph: number };

export type Found = {
  host: string;
  name: string;
  page: string;
  ink: string;
  marks: DrawnMark[];
  colors: Seen[];
  faces: Face[];
  /** The first screen, JPEG. */
  screen?: Uint8Array;
};

export type Picks = {
  /** Index into `marks`, or undefined for the name alone. */
  logo?: number;
  name: string;
  /** Deep colour for the spine, light type on it. */
  spine?: string;
  /** What the client picks, the buttons. */
  accent?: string;
  /** The page behind the agreement. */
  paper: string;
  /** Faces for titles and for text. */
  title?: Face;
  text?: Face;
  /** Every colour worth offering, the picks first. */
  colors: string[];
  /** Deep colours worth offering for the spine. */
  spines: string[];
  /** Families worth offering. */
  faces: Face[];
  /** A mark that reads on a dark colour (a light version of the logo), where the judge saw one. */
  logoOnDark?: number;
  by: "rules" | string;
};

const BROWSER_DEFAULTS = new Set(["#0000ee", "#551a8b", "#0000ff", "#000000", "#ffffff"]);
const colourful = (one: string) => saturation(one) >= 0.25 && luminance(one) > 0.01 && luminance(one) < 0.75;
const deep = (one: string) => luminance(one) <= 0.07;
const distance = (a: string, b: string) => {
  const [x, y] = [a, b].map((one) => [1, 3, 5].map((i) => parseInt(one.slice(i, i + 2), 16)));
  return Math.hypot(x![0]! - y![0]!, x![1]! - y![1]!, x![2]! - y![2]!);
};
const near = (list: string[], one: string) => list.some((other) => distance(other, one) < 18);

/** How much a colour counts, by where it was seen: its logo and its main button say most. */
const ROLE: Record<Seen["role"], number> = { logo: 3, button: 2.2, header: 1.6, band: 1.2, theme: 1.4, heading: 1, footer: 0.9, link: 0.6, page: 0.2 };

function score(colors: Seen[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const one of colors) {
    if (BROWSER_DEFAULTS.has(one.color) && one.role === "link") continue;
    out.set(one.color, (out.get(one.color) ?? 0) + ROLE[one.role] * Math.min(one.weight, 4));
  }
  return out;
}

/** The marks worth showing: drawn, not a photo, not a tiny icon, the home link's first. */
export function usableMarks(marks: DrawnMark[]): DrawnMark[] {
  return marks.filter((one) => !one.photo && one.pw >= 24 && one.ph >= 12);
}

/** The picks by rules alone. */
export function pickByRules(found: Found): Picks {
  const marks = usableMarks(found.marks);
  // The logo: the mark that most looks like the business's own: linked home, named for it, at the top left, big enough to read.
  const label = found.host.split(".")[0]!.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nameWords = found.name.toLowerCase().split(/[^a-z0-9]+/).filter((one) => one.length > 2);
  const says = (one: DrawnMark) => `${one.text ?? ""} ${one.src ?? ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  const markScore = (one: DrawnMark) =>
    (one.how === "home" ? 3 : one.how === "header" ? 1.5 : one.how === "named" ? 1 : 0) +
    (label.length > 2 && says(one).includes(label) ? 3 : nameWords.some((w) => says(one).includes(w)) ? 2 : 0) +
    (one.x + one.w / 2 < 1366 * 0.6 ? 1 : one.kind === "svg" || one.kind === "image" ? -3 : 0) +
    (one.pw < 40 * 4 && one.ph < 40 * 4 && one.kind !== "text" ? -1.5 : 0) -
    (one.how === "footer" ? 1 : 0);
  const logoMark = [...marks].sort((a, b) => markScore(b) - markScore(a))[0];
  const logo = logoMark ? found.marks.indexOf(logoMark) : undefined;

  const scores = score(found.colors);
  // The logo's own colours count most of all.
  for (const ink of logoMark?.inks ?? []) scores.set(ink.color, (scores.get(ink.color) ?? 0) + 6 * ink.share);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([one]) => one);

  // The accent: the site's main button, when it is a real colour; the logo's own colour when the buttons have none.
  const vivid = (one: string) => saturation(one) >= 0.35 && luminance(one) >= 0.025 && luminance(one) <= 0.6;
  const buttons = found.colors.filter((one) => one.role === "button" && vivid(one.color)).sort((a, b) => b.weight - a.weight);
  const allInks = (logoMark?.inks ?? []).map((one) => one.color);
  const logoInks = (logoMark?.inks ?? []).filter((one) => vivid(one.color)).sort((a, b) => saturation(b.color) * Math.sqrt(b.share) - saturation(a.color) * Math.sqrt(a.share)).map((one) => one.color);
  const accent =
    buttons.find((one) => near(allInks, one.color))?.color ?? buttons[0]?.color ?? logoInks[0] ?? found.colors.find((one) => one.role === "theme" && vivid(one.color))?.color ?? ranked.find(vivid) ?? ranked.find(colourful);

  // The spine: the site's own deep colour (its header, its bands, its buttons), else its logo's, else near-black.
  // Deep enough to carry light type; a light colour is never darkened into mud.
  const carries = (one: string) => luminance(one) <= 0.16 && one !== "#000000";
  const weigh = (one: Seen) => ROLE[one.role] * Math.min(one.weight, 4) + (saturation(one.color) > 0.3 ? 1.5 : 0);
  const fromSite = found.colors.filter((one) => ["header", "band", "footer", "button", "theme"].includes(one.role) && carries(one.color));
  const logoSeen: Seen[] = (logoMark?.inks ?? []).filter((one) => one.share > 0.05 && carries(one.color)).map((one) => ({ color: one.color, role: "logo", weight: one.share * 4 }));
  // Deep colours first (they sit quietly beside the page), then a strong mid colour the site wears as a ground; never a grey.
  const deepOnes = [...fromSite, ...logoSeen].filter((one) => luminance(one.color) <= 0.06).sort((a, b) => weigh(b) - weigh(a));
  const midOnes = [...fromSite.filter((one) => one.role !== "button"), ...logoSeen].filter((one) => luminance(one.color) > 0.06 && saturation(one.color) >= 0.4).sort((a, b) => weigh(b) - weigh(a));
  const grounds = [...deepOnes, ...midOnes];
  const header = fromSite.find((one) => one.role === "header")?.color;
  // The colour the brand sets its own logo on, when it is deep, says it best.
  const logoGround = logoMark && carries(logoMark.behind) && (saturation(logoMark.behind) >= 0.3 || luminance(logoMark.behind) <= 0.06) ? logoMark.behind : undefined;
  const spine = logoGround ?? header ?? grounds[0]?.color ?? (carries(found.ink) ? found.ink : "#16181d");
  const darkGrounds = grounds;
  const logoDeep = logoSeen[0]?.color;

  const paper = luminance(found.page) >= 0.82 ? found.page : "#ffffff";
  // Shades a person couldn't tell apart are one choice.
  const distinct = (list: (string | undefined)[]) => list.filter((one): one is string => Boolean(one)).reduce<string[]>((out, one) => (near(out, one) ? out : [...out, one]), []);
  const faces = rankFaces(found.faces, logoMark?.kind === "text");
  const colors = distinct([accent, ...logoInks, ...ranked.filter((one) => colourful(one) || deep(one)), spine]).slice(0, 8);
  const spines = distinct([spine, ...darkGrounds.map((one) => one.color), logoDeep, ...colors.filter(carries), ...(accent && carries(accent) ? [accent] : []), ...(carries(found.ink) ? [found.ink] : []), "#16181d"]).slice(0, 6);
  // The name, without the tagline a page title adds ("Jasmine Star: World-Class Speaker and …").
  const cut = found.name.split(/\s*[:|–—]\s+|\s+-\s+/)[0]!.trim();
  const name = logoMark?.kind === "text" && logoMark.text ? logoMark.text : cut.length >= 2 ? cut : found.name;
  return { ...(logo !== undefined && logo >= 0 ? { logo } : {}), name, ...(spine ? { spine } : {}), ...(accent ? { accent } : {}), paper, ...(faces[0] ? { title: faces[0] } : {}), ...(faces.find((one) => one.role === "body") ? { text: faces.find((one) => one.role === "body") } : {}), colors, spines, faces, by: "rules" };
}

/** A colour deep enough to carry light type, keeping its hue. */
export function deepen(color: string): string {
  let out = color;
  for (let t = 0.1; luminance(out) > 0.05 && t <= 1; t += 0.1) out = mix(color, "#000000", t);
  return out;
}

function rankFaces(faces: Face[], textLogo: boolean): Face[] {
  const order: Face["role"][] = textLogo ? ["logo", "display", "heading", "body", "button"] : ["display", "heading", "logo", "body", "button"];
  const seen = new Set<string>();
  const out: Face[] = [];
  for (const role of order)
    for (const one of faces)
      if (one.role === role && !seen.has(one.family) && !/^(serif|sans-serif|system-ui|-apple-system|blinkmacsystemfont|inherit|times new roman|times|arial|helvetica)$/i.test(one.family)) {
        seen.add(one.family);
        out.push(one);
      }
  return out;
}

// --- The judge -----------------------------------------------------------------

const SYSTEM = [
  "You set up a business's brand for the agreements it sends its clients. You are shown the first screen of its website and every mark a browser found on it, each drawn alone on the colour it sits on at the site, numbered.",
  "Pick, ONLY from what you are given:",
  "- logo: the number of the mark that is this business's own logo (its name or symbol as it brands itself), or null if none is. Not a menu or social icon, a review badge, a client's or partner's logo, or a parent company's.",
  "- name: the business's name as its brand writes it (keep its capitals; leave out taglines and domain endings unless the logo itself says them).",
  "- spine: a deep colour from the list for a column down the agreement's side with the logo on it in light type: the site's own dark colour where it has one, else its deepest brand colour.",
  "- accent: a colour from the list for buttons and the client's picks: the brand's signature colour, as on its main button or in its logo. Not a stock link blue.",
  "- paper: the site's page colour from the list if it is a light tint that is part of the look (cream, off-white), else #ffffff.",
  "- title and text: font families from the list for titles and for running text.",
  "- logoOnDark: the number of a mark that reads on a dark colour (a light version), or null.",
  'Answer with JSON only: {"logo": n|null, "logoOnDark": n|null, "name": "", "spine": "#rrggbb", "accent": "#rrggbb", "paper": "#rrggbb", "title": "", "text": "", "sure": 0-1}',
].join("\n");

export type JudgeOptions = { apiKey: string; model?: string; url?: string; fetch?: typeof fetch; timeoutMs?: number };

/** On with a gateway key, unless YESDOC_BRAND_JUDGE=0. YESDOC_BRAND_MODEL picks the model. */
export function judgeFromEnv(env: Record<string, string | undefined>): JudgeOptions | undefined {
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  if (!apiKey || env.YESDOC_BRAND_JUDGE === "0") return undefined;
  return { apiKey, ...(env.YESDOC_BRAND_MODEL?.trim() ? { model: env.YESDOC_BRAND_MODEL.trim() } : {}) };
}

/** Asks a model with eyes to check the rules' picks. Gives back the picks it changed, or the rules' own when it can't be had. */
export async function judgeByEye(found: Found, rules: Picks, o: JudgeOptions): Promise<Picks> {
  const call = o.fetch ?? fetch;
  const model = o.model ?? JUDGE_MODEL;
  const colors = [...new Set([...rules.colors, ...rules.spines, found.page, ...found.colors.map((one) => one.color)])].slice(0, 24);
  const faces = [...new Set(found.faces.map((one) => one.family))];
  const marks = found.marks.map((one, i) => ({ i, one })).filter(({ one }) => !one.photo);
  const content: unknown[] = [
    {
      type: "text",
      text: `Website: ${found.host}\nIts name as the page says it: ${found.name}\nColours seen (with where): ${colors.map((one) => `${one} (${[...new Set(found.colors.filter((c) => c.color === one).map((c) => c.role))].join("/") || "logo"})`).join(", ")}\nFont families seen: ${faces.join(", ") || "none"}\nThe rules picked: ${JSON.stringify({ logo: rules.logo ?? null, spine: rules.spine, accent: rules.accent, paper: rules.paper, title: rules.title?.family, text: rules.text?.family })}\nThe first screen, then the marks:`,
    },
    ...(found.screen ? [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${Buffer.from(found.screen).toString("base64")}` } }] : []),
    ...marks.flatMap(({ i, one }) => [
      { type: "text", text: `Mark ${i}: found ${one.how === "home" ? "as the link home in the header" : one.how === "footer" ? "in the footer" : one.how === "header" ? "in the header" : "named as a logo"}${one.text ? `, reads "${one.text}"` : ""}, sits on ${one.behind}.` },
      { type: "image_url", image_url: { url: `data:image/png;base64,${Buffer.from(one.onSite).toString("base64")}` } },
    ]),
  ];
  try {
    const response = await call(o.url ?? JUDGE_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${o.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content }], response_format: { type: "json_object" }, max_tokens: 600 }),
      signal: AbortSignal.timeout(o.timeoutMs ?? 12_000),
    });
    if (!response.ok) throw new Error(`The model answered ${response.status}`);
    const body = (await response.json()) as { choices?: { message?: { content?: string | null } }[] };
    const said = JSON.parse((body.choices?.[0]?.message?.content ?? "").trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "")) as Record<string, unknown>;
    return mergeJudgement(found, rules, said, model);
  } catch (problem) {
    console.warn(`brand: the judge couldn't look at ${found.host}: ${(problem as Error)?.message ?? problem}`);
    return rules;
  }
}

/** The judge's picks, kept only where they are among what was found. */
export function mergeJudgement(found: Found, rules: Picks, said: Record<string, unknown>, by: string): Picks {
  const known = [...new Set([...rules.colors, ...rules.spines, found.page, ...found.colors.map((one) => one.color)])];
  const colour = (value: unknown) => {
    const one = parseColor(typeof value === "string" ? value : undefined);
    if (!one) return undefined;
    // Its own words for a colour on the list: the closest one, if it is close.
    const match = known.map((k) => ({ k, d: distance(k, one) })).sort((a, b) => a.d - b.d)[0];
    return match && match.d < 24 ? match.k : undefined;
  };
  const index = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && found.marks[value] && !found.marks[value]!.photo ? value : undefined);
  const face = (value: unknown) => (typeof value === "string" ? found.faces.find((one) => one.family.toLowerCase() === value.trim().toLowerCase()) : undefined);
  const logo = said.logo === null ? undefined : (index(said.logo) ?? rules.logo);
  const spine = colour(said.spine);
  const accent = colour(said.accent);
  const paper = colour(said.paper) ?? (typeof said.paper === "string" && /^#?f{6}$/i.test(said.paper.replace("#", "")) ? "#ffffff" : undefined);
  const name = typeof said.name === "string" && said.name.trim().length >= 2 && said.name.trim().length <= 60 ? said.name.trim() : rules.name;
  const title = face(said.title) ?? rules.title;
  const text = face(said.text) ?? rules.text;
  const picks: Picks = {
    ...rules,
    name,
    ...(logo !== undefined ? { logo } : { logo: undefined }),
    spine: spine && luminance(spine) <= 0.16 ? spine : rules.spine,
    accent: accent && colourful(accent) ? accent : rules.accent,
    paper: paper && luminance(paper) >= 0.82 ? paper : rules.paper,
    ...(title ? { title } : {}),
    ...(text ? { text } : {}),
    by,
  };
  picks.colors = [...new Set([picks.accent, ...rules.colors].filter((one): one is string => Boolean(one)))];
  picks.spines = [...new Set([picks.spine, ...rules.spines].filter((one): one is string => Boolean(one)))];
  const dark = index(said.logoOnDark);
  if (dark !== undefined) picks.logoOnDark = dark;
  return picks;
}

