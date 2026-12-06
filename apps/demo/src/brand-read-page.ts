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
  /** Every mark that might be the logo, each tagged in the page (data-yd-logo) so the browser can draw it alone. */
  marks?: Mark[];
  /** Colours the site shows, each with where it was seen and how much of it there is. */
  colors?: Seen[];
  /** Families the site sets, and where. */
  faces?: Face[];
  /** Pictures the browser took after reading (not by readPage): the first screen (JPEG) and each mark alone (PNG), base64. */
  shots?: Shots;
};

export type Shots = { screen?: string; marks: Record<number, string> };

export type Mark = {
  id: number;
  /** Where it was found: the header's home link, a picture named as a logo, the footer's. */
  how: "home" | "header" | "named" | "footer";
  /** What it is drawn from. */
  kind: "image" | "svg" | "text" | "mixed";
  src?: string;
  text?: string;
  /** The colour behind it on the site. */
  behind: string;
  x: number;
  y: number;
  w: number;
  h: number;
};
export type Seen = { color: string; role: "button" | "header" | "band" | "logo" | "link" | "heading" | "page" | "theme" | "footer"; weight: number };
export type Face = { family: string; role: "display" | "heading" | "body" | "logo" | "button"; weight: number; tracking: number; loaded: boolean };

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
  // The site's own addresses: where it is served, and what it calls itself.
  const own = new Set([location.host]);
  for (const raw of [document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href, document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content])
    try {
      if (raw) own.add(new URL(raw, location.href).host);
    } catch {
      // Not an address.
    }
  const bare = (host: string) => host.replace(/^www\./, "");
  const goesHome = (a: Element) => {
    const href = a.getAttribute("href") ?? "";
    if (href === "/" || href === "./" || href === "#/") return true;
    try {
      const u = new URL(href, location.href);
      return [...own].some((one) => bare(one) === bare(u.host)) && /^\/?(#\/?)?$/.test(u.pathname + u.hash) && /^(https?|file):$/.test(u.protocol);
    } catch {
      return false;
    }
  };
  const nearTop = (el: Element) => el.getBoundingClientRect().top < 220;
  const home =
    (header &&
      (Array.from(header.querySelectorAll("a")).find((a) => seen(a) && (goesHome(a) || /logo|brand|home/i.test(a.className + (a.getAttribute("aria-label") ?? "")))) ??
        header.querySelector("[class*=logo], [class*=brand], [class*=wordmark]"))) ||
    // No header to speak of: a link home near the top that draws something.
    Array.from(document.querySelectorAll("a")).find((a) => seen(a) && nearTop(a) && goesHome(a) && ((a.textContent ?? "").trim() || a.querySelector("img, svg"))) ||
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

  // Every mark that might be the logo, so each can be drawn alone and judged by eye.
  const marks: Mark[] = [];
  const tagged: Element[] = [];
  const mark = (el: Element | null | undefined, how: Mark["how"]) => {
    if (!el || tagged.some((one) => one === el || one.contains(el) || el.contains(one)) || !seen(el) || marks.length >= 6) return;
    const r = el.getBoundingClientRect();
    if (r.width < 14 || r.height < 10 || r.width > W * 0.66 || r.height > 460) return;
    const imgs = Array.from(el.querySelectorAll("img")).filter(seen);
    const svgs = Array.from(el.querySelectorAll("svg")).filter(seen);
    const self = el.tagName === "IMG" ? [el as HTMLImageElement] : imgs;
    let words = "";
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.parentElement && seen(node.parentElement) && !node.parentElement.closest("svg")) words += node.textContent ?? "";
    words = words.replace(/\s+/g, " ").trim();
    if (words.length > 48) return;
    const pictures = self.length + svgs.length + (el.tagName === "svg" ? 1 : 0);
    const kind: Mark["kind"] = pictures && words ? "mixed" : self.length === 1 && !svgs.length ? "image" : pictures ? "svg" : words ? "text" : "image";
    // Some marks are drawn only as a background picture.
    if (!pictures && !words && style(el).backgroundImage === "none") return;
    const id = marks.length;
    el.setAttribute("data-yd-logo", String(id));
    tagged.push(el);
    marks.push({
      id,
      how,
      kind,
      ...(kind === "image" && self[0] ? { src: self[0].currentSrc || self[0].src } : {}),
      ...(words ? { text: words } : {}),
      behind: behind(el) ?? page,
      x: Math.round(r.left + scrollX),
      y: Math.round(r.top + scrollY),
      w: Math.round(r.width),
      h: Math.round(r.height),
    });
  };
  mark(home, "home");
  const label = bare(location.host).split(".")[0]!.replace(/[^a-z0-9]/gi, "");
  const named = `[class*=logo i], [id*=logo i], [class*=brand i] img, [class*=wordmark i], img[alt*=logo i], img[src*=logo i]${label.length > 3 ? `, img[src*=${label} i], img[alt*=${label} i]` : ""}`;
  if (header) for (const el of Array.from(header.querySelectorAll(named))) mark(el, "header");
  // Named as a logo near the top of the page; further down, a logo is usually a client's.
  for (const el of Array.from(document.querySelectorAll(named))) if (nearTop(el)) mark(el, "named");
  // Some sites set their name as a picture in the first screen, linked nowhere: the biggest picture whose name says so.
  if (!marks.length) {
    const said = (el: Element) => `${el.getAttribute("alt") ?? ""} ${el.getAttribute("src") ?? ""} ${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("class") ?? ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");
    const words = document.title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const big = Array.from(document.querySelectorAll("img, svg"))
      .filter((el) => seen(el) && el.getBoundingClientRect().top < H && el.getBoundingClientRect().width >= 60 && (said(el).includes(label) || words.some((w) => said(el).includes(w)) || /logo/.test(said(el))))
      .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    mark(big[0], "named");
  }
  // Site builders (Showit, Squarespace) often set the name as a background picture near the top.
  if (marks.length < 2 || marks.every((one) => one.w < 90)) {
    const drawn = Array.from(document.querySelectorAll("div, span, a, h1"))
      .filter((el) => {
        if (!seen(el) || !/url\(/.test(style(el).backgroundImage) || el.children.length > 2) return false;
        const r = el.getBoundingClientRect();
        return r.top < H * 0.7 && r.width >= 60 && r.width <= W * 0.65 && r.height <= 450 && r.width / r.height >= 1.4;
      })
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    mark(drawn[0], "named");
  }
  const footer = Array.from(document.querySelectorAll("footer, [role=contentinfo]")).pop();
  if (footer) {
    const back = Array.from(footer.querySelectorAll("a")).find((a) => {
      const href = a.getAttribute("href") ?? "";
      return (href === "/" || href === location.origin + "/") && a.querySelector("img, svg");
    });
    const footerMark = back ?? footer.querySelector(named);
    if (footerMark) {
      // The footer is far down: bring it into the page's frame without moving anything.
      mark(footerMark, "footer");
    }
  }

  // Colours, with where they were seen.
  const colors: Seen[] = [];
  const saw = (color: string | undefined, role: Seen["role"], weight: number) => {
    if (!color) return;
    const known = colors.find((one) => one.color === color && one.role === role);
    if (known) known.weight += weight;
    else colors.push({ color, role, weight });
  };
  saw(page, "page", 1);
  if (header) saw(behind(header), "header", 1);
  if (home) {
    for (const el of Array.from(home.querySelectorAll("*")).concat(home)) {
      if (!seen(el)) continue;
      const s = style(el);
      if (el.closest("svg")) {
        saw(hex(s.fill), "logo", 1);
        saw(hex(s.stroke), "logo", 0.5);
      } else if ((el.textContent ?? "").trim()) saw(hex(s.color), "logo", 1);
      const bg = hex(s.backgroundColor);
      if (bg && el !== home) saw(bg, "logo", 1);
    }
  }
  for (const el of Array.from(document.querySelectorAll("a, button, [role=button], input[type=submit]"))) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top > H * 3 || r.width > W * 0.6 || r.height > 120) continue;
    const bg = hex(style(el).backgroundColor);
    if (bg && bg !== page) saw(bg, "button", Math.sqrt(r.width * r.height) / 100);
    else if (el.tagName === "A" && (el.textContent ?? "").trim().length > 2 && !el.closest("header, nav, footer")) saw(hex(style(el).color), "link", 0.3);
  }
  for (const el of Array.from(document.querySelectorAll("section, footer, header, main > div, body > div > div, [class*=hero], [class*=band]"))) {
    const bg = hex(style(el).backgroundColor);
    if (!bg || !seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < W * 0.5) continue;
    saw(bg, el.tagName === "FOOTER" ? "footer" : "band", (r.width * Math.min(r.height, H)) / (W * H));
  }
  for (const el of headings.slice(0, 6)) saw(hex(style(el).color), "heading", 0.5);
  saw(hex(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content ? (() => {
    const probe = document.createElement("i");
    probe.style.color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content;
    document.body.append(probe);
    const c = style(probe).color;
    probe.remove();
    return c;
  })() : undefined), "theme", 1);

  // Faces, with where they are set, and whether the browser really has them.
  const faces: Face[] = [];
  const face = (el: Element | null | undefined, role: Face["role"]) => {
    if (!el) return;
    const s = style(el);
    const fam = family(s.fontFamily);
    if (!fam || faces.some((one) => one.family === fam && one.role === role)) return;
    const size = parseFloat(s.fontSize) || 16;
    let loaded = false;
    try {
      loaded = Array.from(document.fonts as unknown as Iterable<FontFace>).some((one) => one.family.replace(/^["']|["']$/g, "") === fam && one.status === "loaded");
    } catch {
      loaded = false;
    }
    faces.push({ family: fam, role, weight: Number(s.fontWeight) || 400, tracking: Math.round(((parseFloat(s.letterSpacing) || 0) / size) * 1000) / 1000, loaded });
  };
  face(headline, "display");
  face(headings.find((el) => el.tagName === "H2"), "heading");
  face(para, "body");
  if (home) {
    const words = Array.from(home.querySelectorAll("*")).concat(home).find((el) => !el.closest("svg") && Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim()));
    face(words, "logo");
  }
  face(Array.from(document.querySelectorAll("a, button")).find((el) => seen(el) && hex(style(el).backgroundColor) && (el.textContent ?? "").trim().length > 2), "button");

  return {
    marks,
    colors: colors.sort((a, b) => b.weight - a.weight).slice(0, 24),
    faces, url: location.href, name, page, ink, ...(muted ? { muted } : {}), ...(accent ? { accent } : {}), ...(stage ? { stage } : {}), ...(radius !== undefined ? { radius } : {}), ...(display ? { display } : {}), ...(body ? { body } : {}), ...(logo ? { logo } : {}), ...(icon ? { icon } : {}) };
}

