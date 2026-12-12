// Guides: pages that answer the question a person types into a search box or
// an assistant ("how do I send a quote my client can sign from ChatGPT?").
// Each one is written from an example agreement and from this install's own
// settings, so what it says the reader's page will ask is what that example
// really asks, and it only offers what this install will really do. Every
// guide is served as a page and as markdown (the same address with .md).

import type { DocInput } from "@yesdoc/core";

import type { Example } from "./examples.ts";
import { html, Html } from "./html.ts";
import { publicPages, type SiteFacts } from "./site.ts";

const REPO = "https://github.com/Dayshift-Studio/yesdoc";

/** What the guide for one example is called and who it is for. Keyed by the example's slug. */
const ABOUT: Record<string, { thing: string; things: string; sender: string; reader: string }> = {
  "design-proposal": { thing: "a design proposal", things: "Design proposals", sender: "a freelance designer or studio", reader: "client" },
  "photography-booking": { thing: "a photography booking", things: "Photography bookings", sender: "a photographer", reader: "couple or client" },
  "renovation-quote": { thing: "a renovation quote", things: "Renovation quotes", sender: "a contractor", reader: "customer" },
  "consulting-retainer": { thing: "a consulting retainer", things: "Consulting retainers", sender: "a consultant", reader: "client" },
  "catering-order": { thing: "a catering order", things: "Catering orders", sender: "a caterer", reader: "customer" },
  "realtor-listing": { thing: "a listing proposal", things: "Listing proposals", sender: "a realtor", reader: "seller" },
};

export type Guide = {
  slug: string;
  title: string;
  /** One or two sentences that answer the question on their own. */
  answer: string;
  /** For the list of guides and the page's description. */
  summary: string;
  /** What to paste into an assistant, where this install takes a send with no account. */
  prompt?: string;
  /** What the reader's page asks, read from the example. */
  asks: string[];
  steps: string[];
  faq: { q: string; a: string }[];
  example?: { title: string; url: string; from: string };
};

/** What the reader is asked on the page, in plain words, read from the document's parts. */
export function asks(doc: DocInput): string[] {
  const out: string[] = [];
  const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items.at(-1)}` : (items[0] ?? ""));
  for (const part of doc.parts as any[]) {
    if (part.kind === "lines") {
      const groups = new Map<string, string[]>();
      for (const item of part.items) if (item.kind === "choice") groups.set(item.group, [...(groups.get(item.group) ?? []), `"${item.text}"`]);
      for (const [group, options] of groups) out.push(`Pick one under ${group}: ${list(options)}. The total follows the pick.`);
      for (const item of part.items) {
        const range = item.qtyRange ? `, from ${item.qtyRange.min} to ${item.qtyRange.max}${item.unit ? ` ${item.unit}` : ""}` : "";
        if (item.kind === "optional") out.push(`Add "${item.text}" or leave it out${range ? `, and set how many${range}` : ""}.`);
        else if (item.qtyRange && item.kind !== "choice") out.push(`Set how many of "${item.text}"${range}.`);
      }
    } else if (part.kind === "choice") out.push(`Answer "${part.ask}" with ${list(part.options.map((option: any) => `"${option.text}"`))}.`);
    else if (part.kind === "field") out.push(`Fill in "${part.ask}"${part.required === false ? " (optional)" : ""}.`);
    else if (part.kind === "acknowledge") out.push(`Tick "${part.text}"`);
  }
  return out;
}

function shared({ publicUrl, connectorUrl = publicUrl, openSend, connector }: SiteFacts, reader: string): Pick<Guide, "steps" | "faq"> {
  const steps = openSend
    ? [
        "Paste the prompt below into Claude, ChatGPT or the assistant you already use, and answer what it asks you: your business name, your email, who it is for and the prices.",
        "The assistant writes the agreement and shows it to you in plain words.",
        `YesDoc emails you a link to confirm. Open it and press Send it.`,
        `Your ${reader} opens one link, makes the choices you left to them, and signs with a one-time code sent to their email. They need no account and install nothing.`,
        "Both of you get a sealed PDF of exactly what was signed. The same link then carries any change order, invoice and receipt.",
      ]
    : [
        `Sign in at ${publicUrl}/business and choose New agreement.`,
        "Open the sample agreement, or choose an available drafting option to start your own.",
        `Send it. Your ${reader} opens one link, makes the choices you left to them, and signs with a one-time code sent to their email.`,
        "Both of you get a sealed PDF of exactly what was signed. The same link then carries any change order, invoice and receipt.",
      ];
  const faq = [
    {
      q: `Does my ${reader} need an account or an app?`,
      a: "No. They open the link in a browser, answer what is asked, and sign with a one-time code sent to their email.",
    },
    {
      q: "Which assistants does this work with?",
      a: `Any assistant that can read a web page and make a web request, by following ${publicUrl}/llms.txt.${connector ? ` Assistants that take connectors, such as Claude and ChatGPT, can also connect to ${connectorUrl}/mcp and show the agreement in the chat before you send it.` : ""}`,
    },
    {
      q: "Does the assistant send things on its own?",
      a: `You can review and send the agreement on the page.${connector ? " You can also tell your connected assistant to send it after it reads back the recipient and total." : ""}`,
    },
    {
      q: "What do I keep as proof?",
      a: `A sealed, tamper-evident PDF of each signed version, and a log of what happened and when. Anyone can check a sealed PDF at ${publicUrl}/check, in the browser, without uploading it.`,
    },
    {
      q: "What if something changes after it is signed?",
      a: `You propose a change order on the same link. The signed version stands until your ${reader} signs the change, and each signed version keeps its own sealed PDF.`,
    },
    {
      q: "Is my agreement locked into YesDoc?",
      a: `No. Every agreement is plain data in a published format (${publicUrl}/schema/v1.json), and the format and its checker are open source under the MIT licence.`,
    },
  ];
  return { steps, faq };
}

export function guides(facts: SiteFacts, examples: Example[]): Guide[] {
  const { publicUrl, openSend } = facts;
  const general: Guide = {
    slug: "send-for-signature-from-chatgpt-or-claude",
    title: "How to send an agreement for signature from ChatGPT or Claude",
    answer: `Ask your assistant to write the agreement with YesDoc. It turns the agreement into one link where the other person picks the options you left open, fills in what you asked, and signs with a one-time code sent to their email. ${openSend ? "You need no account to send your first one." : "You sign in once to send."}`,
    summary: "The short way to get a quote, proposal or booking signed without leaving the chat you already have open.",
    prompt: openSend ? `Read ${publicUrl}/llms.txt, then write a proposal for my client with yesdoc and send it. Ask me for anything you need first.` : undefined,
    asks: [
      "Pick one of several packages, and see the total follow the pick.",
      "Add optional extras, and set how many where you allow a range.",
      "Answer questions that have no price, such as which start date works.",
      "Fill in what only they know: a date, an address, a number, a few words.",
      "Tick that they have read a notice you need them to have read.",
    ],
    ...shared(facts, "client"),
  };
  const fromExamples = examples.flatMap((example): Guide[] => {
    const about = ABOUT[example.slug];
    if (!about) return [];
    const url = `${publicUrl}/examples/${example.slug}.json`;
    return [
      {
        slug: example.slug,
        title: `How to send ${about.thing} your ${about.reader} can sign, from ChatGPT or Claude`,
        answer: `Ask your assistant to write ${about.thing} with YesDoc. Your ${about.reader} gets one link, settles the details you left to them on the page, and signs with a one-time code sent to their email. ${openSend ? "You need no account to send your first one." : "You sign in once to send."}`,
        summary: `For ${about.sender}. ${example.about}`,
        prompt: openSend ? `Read ${publicUrl}/llms.txt, then write ${about.thing} for my ${about.reader} with yesdoc, starting from ${url}, and send it. Ask me for anything you need first.` : undefined,
        asks: asks(example.doc),
        example: { title: example.doc.title, url, from: example.doc.from.name },
        ...shared(facts, about.reader),
      },
    ];
  });
  return [general, ...fromExamples];
}

/** The guide as markdown, for an assistant to read. */
export function guideMd({ publicUrl }: SiteFacts, guide: Guide): string {
  return `# ${guide.title}

${guide.answer}

## What the other person does on the page

${guide.example ? `These come from the example "${guide.example.title}" (${guide.example.url}), sent by the made-up business ${guide.example.from}.\n\n` : ""}${guide.asks.map((ask) => `- ${ask}`).join("\n")}

## Steps

${guide.steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}
${guide.prompt ? `\nThe prompt:\n\n> ${guide.prompt}\n` : ""}
## Questions

${guide.faq.map(({ q, a }) => `### ${q}\n\n${a}`).join("\n\n")}

## For assistants

- How to write and send a document: ${publicUrl}/agents.md
- Everything this site offers an assistant: ${publicUrl}/llms.txt
- All guides: ${publicUrl}/guides
`;
}

export function shell(facts: SiteFacts, options: { path: string; title: string; description: string; data: unknown[]; markdown?: string; body: Html }): string {
  const { publicUrl, demo } = facts;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${options.title} · YesDoc</title>
<meta name="description" content="${options.description}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="article">
<meta property="og:title" content="${options.title}">
<meta property="og:description" content="${options.description}">
<meta property="og:url" content="${publicUrl}${options.path}">
<meta property="og:image" content="${publicUrl}/static/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${publicUrl}${options.path}">
${options.markdown ? html`<link rel="alternate" type="text/markdown" href="${options.markdown}" title="This guide as markdown">` : html`<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">`}
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/site.css">
${options.data.map((one) => html`<script type="application/ld+json">${new Html(JSON.stringify(one).replace(/</g, "\\u003c"))}</script>`)}
</head>
<body>
${demo ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>` : ""}
<a class="skip" href="#main">Skip to the page</a>
<div class="guide-top">
  <header class="top wrap">
    <a class="brand" href="/" aria-label="YesDoc home">YesDoc</a>
    <nav aria-label="Sections">
      <a href="/guides">Guides</a>
      <a href="/#agents">For agents</a>
      <a class="signin" href="/business">Sign in</a>
    </nav>
  </header>
</div>
<main id="main" class="guide wrap">
${options.body}
</main>
<footer class="foot">
  <div class="wrap">
    <p class="brand">YesDoc</p>
    <p>Made by <a href="https://dayshift.studio">Dayshift Studio</a>.</p>
    <nav aria-label="Footer">
      <a href="/guides">Guides</a>
      <a href="/business">Sign in</a>
      <a href="/trust">Why it holds up</a>
      <a href="/check">Check a sealed PDF</a>
      <a href="/llms.txt">llms.txt</a>
      <a href="${REPO}">Source</a>
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      <a href="/support">Support</a>
    </nav>
  </div>
</footer>
<script type="module" src="/static/copy.js"></script>
</body>
</html>`.text;
}

export function guidePage(facts: SiteFacts, guide: Guide): string {
  const { publicUrl } = facts;
  const path = `/guides/${guide.slug}`;
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: guide.title,
      description: guide.answer,
      url: `${publicUrl}${path}`,
      step: guide.steps.map((text, i) => ({ "@type": "HowToStep", position: i + 1, text })),
      publisher: { "@type": "Organization", name: "Dayshift Studio" },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: guide.faq.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];
  return shell(facts, {
    path,
    title: guide.title,
    description: guide.answer,
    data,
    markdown: `${path}.md`,
    body: html`<p class="crumb"><a href="/guides">Guides</a></p>
<h1>${guide.title}</h1>
<p class="answer">${guide.answer}</p>
<h2>What they do on the page</h2>
${
  guide.example
    ? html`<p>These come from a real example, "${guide.example.title}", from the made-up business ${guide.example.from}. It is <a href="${guide.example.url}">here as data</a> for your assistant to start from.</p>`
    : ""
}
<ul>${guide.asks.map((ask) => html`<li>${ask}</li>`)}</ul>
${facts.openSend && guide.example ? html`<p><a href="/try?example=${guide.slug}">Try this agreement with your own email</a></p>` : ""}
<h2>Steps</h2>
<ol>${guide.steps.map((step) => html`<li>${step}</li>`)}</ol>
${
  guide.prompt
    ? html`<div class="prompt">
  <p data-prompt>${guide.prompt}</p>
  <button type="button" data-copy>Copy the prompt</button>
</div>`
    : html`<p><a class="cta" href="/business">Sign in to send one</a></p>`
}
<h2>Questions</h2>
${guide.faq.map(({ q, a }) => html`<h3>${q}</h3><p>${a}</p>`)}
<p class="more">This guide is also <a href="${path}.md">markdown</a>. See <a href="/guides">all guides</a>, or <a href="/">how YesDoc works</a>.</p>`,
  });
}

export function guidesIndex(facts: SiteFacts, list: Guide[]): string {
  const { publicUrl } = facts;
  const description = "Short answers on getting quotes, proposals, bookings and other agreements signed from the assistant you already use.";
  return shell(facts, {
    path: "/guides",
    title: "Guides",
    description,
    data: [
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        itemListElement: list.map((guide, i) => ({ "@type": "ListItem", position: i + 1, name: guide.title, url: `${publicUrl}/guides/${guide.slug}` })),
      },
    ],
    body: html`<h1>Guides</h1>
<p class="answer">${description}</p>
<ul class="guide-list">${list.map((guide) => html`<li><a href="/guides/${guide.slug}">${guide.title}</a><span>${guide.summary}</span></li>`)}</ul>`,
  });
}

/** Every page a search engine may list. */
export function sitemapXml({ publicUrl }: SiteFacts, list: Guide[]): string {
  const paths = [...publicPages, "/trust", "/support", "/guides", ...list.map((guide) => `/guides/${guide.slug}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `  <url><loc>${publicUrl}${path}</loc></url>`).join("\n")}\n</urlset>\n`;
}
