// Small helpers for writing HTML by hand. Every value that goes into a page
// passes through the `html` tag, which escapes it unless it is already Html.

export class Html {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
}

export function escape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type Part = Html | string | number | null | undefined | false | Part[];

function render(part: Part): string {
  if (part === null || part === undefined || part === false) return "";
  if (part instanceof Html) return part.text;
  if (Array.isArray(part)) return part.map(render).join("");
  return escape(part);
}

/** A template tag: text between the holes is HTML, every hole is escaped
 * unless it is Html (or a list of Html). */
export function html(strings: TemplateStringsArray, ...parts: Part[]): Html {
  let out = strings[0] ?? "";
  for (const [i, part] of parts.entries()) out += render(part) + (strings[i + 1] ?? "");
  return new Html(out);
}

/** "Avery, Noor and Tom". */
export const inList = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Text with line breaks kept, as paragraphs. */
export function paragraphs(text: string | undefined): Html {
  if (!text?.trim()) return html``;
  return html`${text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => html`<p>${p.split("\n").map((line, i) => (i ? html`<br>${line}` : line))}</p>`)}`;
}

/** "Dec 1, 2026, 6:00 PM UTC": shown in UTC without JS, and converted to local time by local-time.js / app.js. */
export function when(iso: string): Html {
  const date = new Date(iso);
  const text = Number.isNaN(date.getTime())
    ? iso
    : `${date.toLocaleString("en-CA", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
  return html`<time datetime="${iso}" data-local>${text}</time>`;
}

export type PageOptions = {
  title: string;
  body: Html;
  /** Demo mode: every page carries the banner (rule 8). */
  demo: boolean;
  /** Which side of the link this page is on. */
  side: "business" | "signer" | "public";
  signedIn?: boolean;
  /** Keep the permission step in the same layout as email verification. */
  connecting?: boolean;
  scripts?: string[];
  wide?: boolean;
  /** The same page as data, for an agent to read. */
  data?: string;
  /** Search engines may list this page. Only pages that say nothing about any document. */
  index?: boolean;
  /** Drawn inside another of this site's pages: no banner, header or footer. */
  bare?: boolean;
  /** The address of the page, so the business side's menu can mark where you are. */
  path?: string;
  /** Moves on to this address by itself once drawn (meta refresh). */
  goTo?: string;
  /** Who is signed in, named at the foot of the business side's menu. */
  who?: string;
  /** The sender's brand (the id of a brand blob): the page is dressed in it, and YesDoc's own mark steps back. */
  brand?: string;
};

/** The signed-in business side's menu. Each entry is marked when the page is its own or under it. */
const MENU: { href: string; label: string; icon: string; match: (path: string) => boolean }[] = [
  { href: "/business", label: "Agreements", icon: "M4 5h12M4 10h12M4 15h8", match: (path) => path === "/business" || /^\/business\/(d|proposed)\//.test(path) },
  { href: "/business/usual", label: "Your usual", icon: "M6 4.5h8.5v10M3.5 7h8.5v8.5H3.5z", match: (path) => path.startsWith("/business/usual") },
  { href: "/business/bookkeeping", label: "Bookkeeping", icon: "M3 4h14v12H3zM3 8h14M8 8v8M8 12h9", match: (path) => path.startsWith("/business/bookkeeping") },
  { href: "/business/brand", label: "Your brand", icon: "M10 3.5a6.5 6.5 0 1 0 0 13c.9 0 1.3-.6 1.3-1.2 0-.8-.7-1-.7-1.8 0-.7.6-1.2 1.3-1.2h1.4a3.2 3.2 0 0 0 3.2-3.2C16.5 6 13.6 3.5 10 3.5zM6.6 9.3h0M8.6 6.6h0M11.8 6.6h0", match: (path) => path.startsWith("/business/brand") },
  { href: "/business/upload", label: "Upload a PDF", icon: "M10 13V4M6 7.5 10 4l4 3.5M4 13v2.5h12V13", match: (path) => path.startsWith("/business/upload") },
];

const icon = (d: string) => html`<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** The signed-in business side: a menu down the side on a wide screen, a bar across the top on a phone. */
function appShell(options: PageOptions): Html {
  const path = options.path ?? "";
  const links = MENU.map(
    (one) => html`<a href="${one.href}"${one.match(path) ? html` aria-current="page"` : ""}>${icon(one.icon)}<span>${one.label}</span></a>`,
  );
  const who = options.who ?? "Account";
  const initial = (options.who ?? "Y").trim().charAt(0).toUpperCase();
  const here = path.startsWith("/business/account");
  const account = (cls: string) =>
    html`<a class="${cls}" href="/business/account"${here ? html` aria-current="page"` : ""}><span class="acct-avatar" aria-hidden="true">${initial}</span><span class="acct-name"><strong>${who}</strong><span>Account and your AI</span></span></a>`;
  return html`<div class="app">
  <aside class="app-side" aria-label="YesDoc">
    <div class="app-side-top">
      <a class="brand" href="/business" aria-label="YesDoc, your agreements">YesDoc</a>
      <details class="app-menu">
        <summary aria-label="Menu"><span></span><span></span></summary>
        <nav class="app-nav-phone">${links}${account("app-account")}</nav>
      </details>
    </div>
    <a class="app-new" href="/business/build"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>New agreement</a>
    <nav class="app-nav">${links}</nav>
    <div class="app-side-foot">${account("app-account")}</div>
  </aside>
  <main class="app-main${options.wide ? " wide" : ""}" id="main">
${options.body}
  </main>
</div>`;
}

/**
 * On a page dressed in its sender's brand, the agreement's words after its
 * title go on a sheet of their own, which rises over the brand's cover.
 */
export function sheeted(body: Html): Html {
  return new Html(body.text.replace(/(<article class="paper[^"]*">\s*<header class="doc-head">[\s\S]*?<\/header>)([\s\S]*?)(<\/article>)/, '$1<div class="sheet">$2</div>$3'));
}

/** Each static file's version (a short hash of its bytes), when the app knows it. */
let versions: Record<string, string> = {};

/** Tells pages the version of each static file, so they link to `/static/<name>?v=<version>`, which
 * the CDN and browsers keep for good: a changed file gets a new link. */
export function setStaticVersions(next: Record<string, string>) {
  versions = { ...next };
}

/** The version pages link to for a static file, if known. */
export function staticVersion(name: string): string | undefined {
  return versions[name];
}

/** A static file's link, versioned when its version is known. */
export function staticUrl(src: string): string {
  const name = src.startsWith("/static/") ? src.slice("/static/".length) : undefined;
  const version = name && versions[name];
  return version ? `${src}?v=${version}` : src;
}

export function page(options: PageOptions): string {
  if (options.brand && options.side === "signer") options = { ...options, body: sheeted(options.body) };
  const onCheck = options.path === "/check";
  const entry = options.connecting || onCheck || options.path === "/try" || options.path?.startsWith("/confirm/") || options.path === "/business/signin" || options.path?.startsWith("/business/signin/");
  const business = options.side === "business" && !options.bare;
  const reader = options.side === "signer" && !options.brand && !options.bare;
  const app = business && !entry;
  const shell = app && options.signedIn;
  const nav = onCheck ? html`<nav><a href="/business">Sign in</a></nav>` : html`<nav><a href="/check">Check a PDF</a></nav>`;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.index ? html`<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">` : html`<meta name="robots" content="noindex">`}
<meta name="referrer" content="no-referrer">
${options.goTo ? html`<meta http-equiv="refresh" content="0;url=${options.goTo}">` : ""}
<title>${options.title} · YesDoc</title>
<link rel="icon" href="${staticUrl("/static/icon.svg")}" type="image/svg+xml">
${entry || options.side === "public" ? html`<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>` : html`<link rel="preload" href="/static/instrumentsans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/static/newsreader.woff2" as="font" type="font/woff2" crossorigin>`}
${entry ? html`<link rel="preload" href="/static/instrumentsans.woff2" as="font" type="font/woff2" crossorigin>` : ""}
<link rel="stylesheet" href="${staticUrl("/static/style.css")}">
${app ? html`<link rel="stylesheet" href="${staticUrl("/static/app.css")}">` : ""}
${options.brand ? html`<link rel="stylesheet" href="/brand/${options.brand}.css">` : ""}
${options.data ? html`<link rel="alternate" type="application/json" href="${options.data}">` : ""}
</head>
<body class="${[options.bare ? "bare" : "", entry ? "entry" : "", options.connecting ? "connecting" : "", reader ? "reader" : "", app ? "biz" : "", shell ? "in" : "", options.brand ? (options.side === "signer" ? "branded" : "branded-doc") : ""].filter(Boolean).join(" ")}">
${
  options.demo && !options.bare
    ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>`
    : ""
}
${shell ? appShell(options) : options.bare || (options.brand && options.side === "signer") ? "" : html`<header class="top">
  <a class="brand" href="${options.side === "business" && options.signedIn ? "/business" : "/"}" aria-label="YesDoc home">YesDoc</a>
  ${options.side === "signer" || options.connecting ? "" : nav}
</header>`}
${shell ? "" : html`<main class="${options.wide ? "wide" : ""}">
${options.body}
</main>`}
${options.bare || shell ? "" : html`<footer class="foot">
  ${options.brand && options.side === "signer" ? html`<p class="by"><a class="brand" href="/" aria-label="Sent with YesDoc"><span>Sent with</span> YesDoc</a></p>` : ""}
  ${(entry && !onCheck) || options.side === "signer"
    ? html`<nav class="policy-links" aria-label="Help and policies"><a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>`
    : ""}
  ${entry && !onCheck ? "" : html`<p>Sealed PDFs are tamper-evident.${onCheck ? "" : html` <a href="/check">Check one</a> in your browser.`}</p>`}
</footer>`}
${business ? html`<script type="module" src="${staticUrl("/static/app.js")}"></script>` : ""}
${(options.scripts ?? []).map((src) => html`<script type="module" src="${staticUrl(src)}"></script>`)}
</body>
</html>`.text;
}
