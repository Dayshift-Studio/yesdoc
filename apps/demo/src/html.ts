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

/** Text with line breaks kept, as paragraphs. */
export function paragraphs(text: string | undefined): Html {
  if (!text?.trim()) return html``;
  return html`${text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => html`<p>${p.split("\n").map((line, i) => (i ? html`<br>${line}` : line))}</p>`)}`;
}

/** "Dec 1, 2026, 6:00 PM UTC": times are shown in UTC and say so. */
export function when(iso: string): Html {
  const date = new Date(iso);
  const text = Number.isNaN(date.getTime())
    ? iso
    : `${date.toLocaleString("en-CA", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
  return html`<time datetime="${iso}">${text}</time>`;
}

export type PageOptions = {
  title: string;
  body: Html;
  /** Demo mode: every page carries the banner (rule 8). */
  demo: boolean;
  /** Which side of the link this page is on. */
  side: "business" | "signer" | "public";
  signedIn?: boolean;
  scripts?: string[];
  wide?: boolean;
  /** The same page as data, for an agent to read. */
  data?: string;
  /** Search engines may list this page. Only pages that say nothing about any document. */
  index?: boolean;
  /** Drawn inside another of this site's pages: no banner, header or footer. */
  bare?: boolean;
};

export function page(options: PageOptions): string {
  const nav =
    options.side === "business" && options.signedIn
      ? html`<nav>
          <a href="/business">Documents</a>
          <a href="/business/build">Build one by talking</a>
          <a href="/business/new">New document</a>
          <a href="/check">Check a PDF</a>
          <form method="post" action="/business/signout"><button class="link">Sign out</button></form>
        </nav>`
      : html`<nav><a href="/check">Check a PDF</a></nav>`;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.index ? html`<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">` : html`<meta name="robots" content="noindex">`}
<meta name="referrer" content="no-referrer">
<title>${options.title} · yesdoc</title>
<link rel="stylesheet" href="/static/style.css">
${options.data ? html`<link rel="alternate" type="application/json" href="${options.data}">` : ""}
</head>
<body class="${options.bare ? "bare" : ""}">
${
  options.demo && !options.bare
    ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>`
    : ""
}
${options.bare ? "" : html`<header class="top">
  <a class="brand" href="${options.side === "business" ? "/business" : "/"}" aria-label="YesDoc home">YesDoc</a>
  ${nav}
</header>`}
<main class="${options.wide ? "wide" : ""}">
${options.body}
</main>
${options.bare ? "" : html`<footer class="foot">
  <p>Sealed PDFs are tamper-evident. <a href="/check">Check one</a> in your browser.</p>
</footer>`}
${(options.scripts ?? []).map((src) => html`<script type="module" src="${src}"></script>`)}
</body>
</html>`.text;
}
