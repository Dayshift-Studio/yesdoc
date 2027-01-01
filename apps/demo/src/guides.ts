// Guides: pages that answer the question a person types into a search box or
// an assistant ("how do I send a quote my client can sign from ChatGPT?").
// Each one is written from an example agreement and from this install's own
// settings, so what it says the reader's page will ask is what that example
// really asks, and it only offers what this install will really do. Every
// guide is served as a page and as markdown (the same address with .md).

import type { DocInput } from "@yesdoc/core";

import type { Example } from "./examples.ts";
import { chatGPTLink, CHATGPT_LISTING, hasChatGPTListing } from "./chatgpt.ts";
import { html, Html } from "./html.ts";
import { shareImage, siteAsset, siteFooter, siteHeader } from "./navigation.ts";
import { publicPages, type SiteFacts } from "./site.ts";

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

function shared(facts: SiteFacts, reader: string, slug: string): Pick<Guide, "steps" | "faq"> {
  const { setup, publicUrl, connectorUrl = publicUrl, openSend, connector, demo } = facts;
  const steps = setup ? [
    hasChatGPTListing(facts)
      ? `In ChatGPT, connect YesDoc, then type @ and select YesDoc in a new chat. For other assistants, visit ${publicUrl}/connect?example=${slug}.`
      : `Connect your AI at ${publicUrl}/connect?example=${slug} using your YesDoc email. If you already have YesDoc, select it in your chat.`,
    "Describe the work and price. Review the saved draft, recipients and total before approving the send.",
  ] : openSend
    ? [
        "Paste the prompt below into your assistant. Give it your business name, your email, the recipient and the prices.",
        "Review the draft, including who will sign and what each option costs.",
        demo ? "Open the confirmation link shown in the demo." : "For a direct send to someone else, open your confirmation email from YesDoc and choose Send it.",
      ]
    : [
        `Sign in at ${publicUrl}/business and choose New agreement.`,
        "Start with a sample or create a draft. Review the terms and recipients, then send it.",
      ];
  steps.push(
    `Your ${reader} can ask their own AI to compare options and flag terms that matter to them. Each signer makes their choices, reviews the final terms and signs personally.`,
    "Once everyone signs, both sides can download a sealed PDF. Change orders, invoices and receipts stay on the same link.",
  );
  const faq = [
    {
      q: `Does my ${reader} need an account or an app?`,
      a: "No. They can review and sign in a browser. Anyone with the agreement link can read it, so share it only with the people involved.",
    },
    {
      q: "Will they need a code to sign?",
      a: demo
        ? "This demo shows the code on screen. It does not verify access to an email account."
        : "YesDoc can send a one-time code by email. A signer can let the browser remember that confirmation for 30 days and sign again without a new code. On a shared device, leave Remember me unchecked.",
    },
    {
      q: "What if the terms need work before signing?",
      a: "The signer can choose Request a change on the agreement, list all edits in one request and confirm their email if asked. Signing pauses for that person until you respond or they withdraw the request.",
    },
    {
      q: "What if they don’t want to go ahead?",
      a: "They can choose Decline on the agreement and say why. You’re told, reminders stop and nobody else is asked to sign. Revise it to offer something else, or withdraw it. They can change their mind while it is open.",
    },
    {
      q: "Who sees questions sent through an assistant?",
      a: "If a client asks their assistant to contact you, anyone with the agreement link can read the question and reply. Signing stays open. The assistant’s private notes use a separate link that the client should keep to themselves.",
    },
    {
      q: "Which assistants does this work with?",
      a: `Assistants that can read a web page and make web requests can follow ${publicUrl}/llms.txt.${connector ? ` In a supported chat, connect YesDoc at ${connectorUrl}/mcp to draft agreements you send or review ones you receive. Your own AI can leave private notes beside the terms.` : ""}`,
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
      a: "You can propose a change order on the same link. The original terms stand until all required signers have signed the change. Each signed version has its own sealed PDF.",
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
  const review = "Ask me for any missing details. Show me the draft and recipients, then wait for my approval before sending.";
  const sending = facts.setup ? "Connect your AI with your YesDoc email to save the draft." : openSend ? "Confirm the send by email." : "Sign in to send.";
  const slug = "send-for-signature-from-chatgpt-or-claude";
  const general: Guide = {
    slug,
    title: "How to send an agreement for signature from ChatGPT or Claude",
    answer: `Ask your AI to draft the agreement with YesDoc. Send one link so your client can review it with their own AI, choose options and sign. ${sending}`,
    summary: "Draft in your chat and see how your client can review the same agreement in theirs.",
    prompt: facts.setup ? `Use YesDoc to draft a proposal. ${review}` : openSend ? `Read ${publicUrl}/llms.txt, then draft a proposal for my client with YesDoc. ${review}` : undefined,
    asks: [
      "Pick one of several packages, and see the total follow the pick.",
      "Add optional extras, and set how many where you allow a range.",
      "Answer questions that have no price, such as which start date works.",
      "Fill in what only they know: a date, an address, a number, a few words.",
      "Tick that they have read a notice you need them to have read.",
    ],
    ...shared(facts, "client", slug),
  };
  const fromExamples = examples.flatMap((example): Guide[] => {
    const about = ABOUT[example.slug];
    if (!about) return [];
    const url = `${publicUrl}/examples/${example.slug}.json`;
    return [
      {
        slug: example.slug,
        title: `How to send ${about.thing} your ${about.reader} can sign, from ChatGPT or Claude`,
        answer: `Ask your assistant to draft ${about.thing} with YesDoc. Your ${about.reader} gets one link to choose options, review the terms and sign. ${sending}`,
        summary: `For ${about.sender}. ${example.about}`,
        prompt: facts.setup ? `Use YesDoc to draft ${about.thing} for my ${about.reader}. Use ${url} as a guide and replace all sample details. ${review}` : openSend ? `Read ${publicUrl}/llms.txt, then draft ${about.thing} for my ${about.reader} with YesDoc, starting from ${url}. ${review}` : undefined,
        asks: asks(example.doc),
        example: { title: example.doc.title, url, from: example.doc.from.name },
        ...shared(facts, about.reader, example.slug),
      },
    ];
  });
  return [general, ...fromExamples];
}

/** The guide as markdown, for an assistant to read. */
export function guideMd(facts: SiteFacts, guide: Guide): string {
  const { publicUrl } = facts;
  return `# ${guide.title}

${guide.answer}
${hasChatGPTListing(facts) ? `\n[Open in ChatGPT](${CHATGPT_LISTING})\n` : ""}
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
${shareImage(publicUrl)}
<link rel="canonical" href="${publicUrl}${options.path}">
${options.markdown ? html`<link rel="alternate" type="text/markdown" href="${options.markdown}" title="This guide as markdown">` : html`<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">`}
<link rel="icon" href="${siteAsset("icon.svg")}" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${siteAsset("site.css")}">
<link rel="stylesheet" href="${siteAsset("navigation.css")}">
${options.data.map((one) => html`<script type="application/ld+json">${new Html(JSON.stringify(one).replace(/</g, "\\u003c"))}</script>`)}
</head>
<body>
${demo ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>` : ""}
<a class="skip" href="#main">Skip to the page</a>
${siteHeader(options.path, facts.pilot, false, facts.setup)}
<main id="main" class="guide wrap">
${options.body}
</main>
${siteFooter()}
<script type="module" src="${siteAsset("navigation.js")}"></script>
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
${hasChatGPTListing(facts) ? html`<div class="ctas">
  ${chatGPTLink("Open in ChatGPT", "cta launch-chatgpt")}
  <a href="/connect?example=${guide.slug}">Other assistants</a>
  <a href="/business/build">Draft in your browser</a>
</div>` : facts.setup ? html`<p><a class="cta" href="/connect?example=${guide.slug}">Connect your AI</a> · <a href="/business/build">Draft in your browser</a></p>` : ""}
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
  const description = "Use your AI to draft an agreement or review one you’ve received. See what each side can do with the same link.";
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
