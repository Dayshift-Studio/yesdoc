// What a browser reads off a business's website: see brand-read.ts. This
// file holds only the part that runs inside the page, so it can be sent to a
// browser as source text (and nothing else comes with it).

export type Reading = {
  url: string;
  name: string;
  page: string;
  ink: string;
  muted?: string;
  accent?: string;
  stage?: string;
  radius?: number;
  display?: { family: string; weight: number; tracking: number };
  body?: { family: string };
  logo?:
    | { kind: "text"; parts: { text: string; color: string; weight: number }[]; family: string; tracking: number; w: number; h: number }
    | { kind: "image"; src: string; w: number; h: number }
    | { kind: "svg"; markup: string; w: number; h: number };
  icon?: string;
};

export function readPage(): Reading {
  const hex = (value: string | null | undefined): string | undefined => {
    const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)/.exec(value ?? "");
    if (!m) return undefined;
    const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (alpha < 0.85) return undefined;
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  };
  const lum = (h: string) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const sat = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    return max === min ? 0 : (max - min) / (1 - Math.abs(max + min - 1));
  };
  const style = (el: Element) => getComputedStyle(el);
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = style(el);
    return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.2;
  };
  /** The colour actually behind a point: the first opaque background up the tree. */
  const behind = (el: Element | null): string | undefined => {
    for (let at = el; at; at = at.parentElement) {
      const bg = hex(style(at).backgroundColor);
      if (bg) return bg;
    }
    return undefined;
  };
  const family = (value: string) => value.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
  const W = innerWidth, H = innerHeight;

  // The page: what is behind most of the first screen.
  // Past the content the canvas shows the body's colour (or the root's), as browsers paint it.
  const canvas = hex(style(document.body).backgroundColor) ?? hex(style(document.documentElement).backgroundColor) ?? "#ffffff";
  const tally = new Map<string, number>();
  for (let y = 0.15; y < 1; y += 0.14) for (let x = 0.05; x < 1; x += 0.15) {
    const bg = behind(document.elementFromPoint(W * x, H * y)) ?? canvas;
    tally.set(bg, (tally.get(bg) ?? 0) + 1);
  }
  const page = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]![0];

  // The header: the first wide bar near the top.
  const header =
    Array.from(document.querySelectorAll("header, [role=banner], nav")).find((el) => seen(el) && el.getBoundingClientRect().top < 160 && el.getBoundingClientRect().width > W * 0.5) ?? null;
  // Type set on the page itself, not over a photo or a dark band: that is the ink.
  // A photo behind the type has no colour to find, so the type must also read on the page itself.
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };
  const onPaper = (el: Element) => {
    const bg = behind(el);
    const color = hex(style(el).color);
    return (!bg || lum(bg) > 0.6) && !!color && contrast(color, page) >= 4.5;
  };
  const headings = Array.from(document.querySelectorAll("h1, h2, h3")).filter((el) => seen(el) && (el.textContent ?? "").trim().length > 3);
  const heading = headings.find(onPaper) ?? headings[0] ?? null;
  const ink = (heading && onPaper(heading) ? hex(style(heading).color) : undefined) ?? [hex(style(document.body).color)].find((c) => c && contrast(c, page) >= 4.5) ?? "#1a1a1a";
  const para = Array.from(document.querySelectorAll("main p, p")).find((el) => seen(el) && onPaper(el) && (el.textContent ?? "").trim().length > 40) ?? null;
  const muted = para ? hex(style(para).color) : undefined;

  // The main button: the boldest filled link or button in the first two screens.
  let accent: string | undefined, radius: number | undefined, best = 0;
  for (const el of Array.from(document.querySelectorAll("a, button, [role=button], input[type=submit]"))) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top > H * 2 || r.width > W * 0.6 || r.height > 120) continue;
    const bg = hex(style(el).backgroundColor);
    if (!bg || bg === page) continue;
    const score = (sat(bg) + 0.15) * Math.sqrt(r.width * r.height) * (r.top < H ? 1.5 : 1);
    if (score > best && lum(bg) < 0.6) [best, accent, radius] = [score, bg, parseFloat(style(el).borderTopLeftRadius) || 0];
  }

  // A dark band the site uses: its header, a section, its footer.
  let stage: string | undefined, area = 0;
  const bands = [header, ...Array.from(document.querySelectorAll("section, footer, [class*=hero], [class*=band], body > div > div"))].filter(Boolean) as Element[];
  for (const el of bands) {
    const bg = hex(style(el).backgroundColor);
    if (!bg || lum(bg) > 0.08 || !seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < W * 0.6) continue;
    if (r.width * r.height > area) [stage, area] = [bg, r.width * r.height];
  }

  // The header's own colour, when it is dark, is the band the brand lives on.
  const logoBehind = header ? behind(header.querySelector("img, svg, a") ?? header) : undefined;
  if (logoBehind && lum(logoBehind) <= 0.08) stage = logoBehind;

  // The display face is the headline's, over a photo or not.
  const headline = headings[0] ?? null;
  const display = headline
    ? (() => {
        const s = style(headline);
        const size = parseFloat(s.fontSize) || 32;
        return { family: family(s.fontFamily), weight: Number(s.fontWeight) || 700, tracking: Math.round(((parseFloat(s.letterSpacing) || 0) / size) * 1000) / 1000 };
      })()
    : undefined;
  const body = para ? { family: family(style(para).fontFamily) } : undefined;

  // The logo: what the home link in the header draws.
  let logo: Reading["logo"];
  const home =
    (header &&
      (Array.from(header.querySelectorAll("a")).find((a) => {
        const href = a.getAttribute("href") ?? "";
        return seen(a) && (href === "/" || href === "./" || href === location.origin || href === location.origin + "/" || /logo|brand|home/i.test(a.className + (a.getAttribute("aria-label") ?? "")));
      }) ??
        header.querySelector("[class*=logo], [class*=brand], [class*=wordmark]"))) ||
    null;
  if (home) {
    const img = Array.from(home.querySelectorAll("img")).find(seen);
    const svg = Array.from(home.querySelectorAll("svg")).find(seen);
    if (img) {
      const r = img.getBoundingClientRect();
      logo = { kind: "image", src: img.currentSrc || img.src, w: Math.round(r.width), h: Math.round(r.height) };
    } else if (svg && !svg.querySelector("text") && svg.getBoundingClientRect().width > 40) {
      const r = svg.getBoundingClientRect();
      const copy = svg.cloneNode(true) as SVGElement;
      copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      if (!copy.getAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${r.width} ${r.height}`);
      // currentColor takes the colour it is drawn in on the site.
      const color = hex(style(svg).color) ?? ink;
      logo = { kind: "svg", markup: copy.outerHTML.replace(/currentColor/g, color), w: Math.round(r.width), h: Math.round(r.height) };
    } else {
      // A name set in type: keep each run of it with its own colour and weight.
      const parts: { text: string; color: string; weight: number }[] = [];
      const walk = document.createTreeWalker(home, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const text = node.textContent ?? "";
        const el = node.parentElement!;
        if (!text.trim() || !seen(el)) continue;
        const s = style(el);
        const color = hex(s.color) ?? ink;
        const weight = Number(s.fontWeight) || 400;
        const last = parts[parts.length - 1];
        if (last && last.color === color && last.weight === weight) last.text += text;
        else parts.push({ text, color, weight });
      }
      const words = parts.map((p) => p.text).join("").trim();
      if (words && words.length <= 40) {
        const s = style(home.querySelector("*") ?? home);
        const size = parseFloat(s.fontSize) || 24;
        // Its drawn box: the text itself, not the link's padding.
        const range = document.createRange();
        range.selectNodeContents(home);
        const box = range.getBoundingClientRect();
        logo = {
          kind: "text",
          parts: parts.map((p) => ({ ...p, text: p.text.replace(/\s+/g, " ") })),
          family: family(s.fontFamily),
          tracking: Math.round(((parseFloat(s.letterSpacing) || 0) / size) * 1000) / 1000,
          w: Math.round(box.width),
          h: Math.round(Math.min(box.height, size * 1.25)),
        };
      }
    }
  }
  // The name: the site says it, or its wordmark does, or the part of the title most like its address.
  const host = location.hostname.replace(/^www\./, "").split(".")[0]!.toLowerCase();
  const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const titled = document.title
    .split(/\s[|·–—:-]\s/)
    .map((one) => one.trim())
    .filter(Boolean)
    .map((one) => {
      const l = letters(one);
      let common = 0;
      while (common < Math.min(l.length, host.length) && l[common] === host[common]) common++;
      return { one, score: (l.includes(host) ? 50 : 0) + common * 3 - one.length / 10 };
    })
    .sort((a, b) => b.score - a.score)[0]?.one;
  const alt = logo?.kind === "image" ? (home?.querySelector("img")?.getAttribute("alt") ?? "").replace(/\b(logo|white|black|light|dark)\b|[.]$/gi, " ").replace(/\s+/g, " ").trim() : "";
  const name =
    document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content?.trim() ||
    (logo?.kind === "text" ? logo.parts.map((p) => p.text).join("").trim() : "") ||
    (titled && letters(titled).includes(host) ? titled : "") ||
    (alt.length > 2 && alt.length < 50 ? alt : "") ||
    titled ||
    host;
  const icon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.href;
  return { url: location.href, name, page, ink, ...(muted ? { muted } : {}), ...(accent ? { accent } : {}), ...(stage ? { stage } : {}), ...(radius !== undefined ? { radius } : {}), ...(display ? { display } : {}), ...(body ? { body } : {}), ...(logo ? { logo } : {}), ...(icon ? { icon } : {}) };
}

