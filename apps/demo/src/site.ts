// Public pages share the host's capabilities. Examples use synthetic data only.
import { html, Html, staticVersion } from "./html.ts";
import { homeExamples } from "./home-examples.ts";
export type SiteFacts = {
  publicUrl: string;
  pilotPricing?: boolean;
  /** Where assistants connect (MCP and OAuth). Defaults to publicUrl; kept on its own so existing connectors keep their address when people's links move. */
  connectorUrl?: string;
  /** This install takes a first send with no account (POST /api/send). */
  openSend: boolean;
  /** This install has the connector on (MCP at /mcp). */
  connector: boolean;
  /** Demo mode: every page carries the banner. */
  demo: boolean;
};

const REPO = "https://github.com/Dayshift-Studio/yesdoc";

function tourSection(host: string): Html {
  return html`<div class="tour">
    <div class="chatframe">
      <p class="bubble you">My photographer sent the booking. Anything I should know before we sign? <span class="link-said">${host}/d/…</span></p>
      <p class="bubble them">Two things are worth a look, and I've put them beside the parts. Pick your coverage and you can sign right here.</p>
      <p class="tour-fallback" data-tour-fallback><a href="/guides/photography-booking">Explore the sample photography booking</a></p>
      <iframe class="card-frame" data-tour data-src="/tour/card" title="Interactive example of a photography booking" height="700" hidden></iframe>
    </div>
  </div>`;
}

function chatSection({ connector, publicUrl, connectorUrl = publicUrl }: SiteFacts): Html {
  return html`<section class="section chat" id="assistant">
    <div class="wrap split">
      <div class="lede">
        <h2>You write it in your chat. They answer it in theirs.</h2>
        <p>Ask the AI you already use for an agreement, the way you would ask a colleague. The draft shows up in the chat as the real document, with every option your client will see, and you can try their choices before it goes.</p>
        <p>Your assistant drafts it, and you send it. The email they get has a button to open it with their own AI, or they can answer it on the page.</p>
        ${connector ? html`<p class="address-line">Connector address <code>${connectorUrl}/mcp</code></p>` : ""}
      </div>
      <div class="thread" role="img" aria-label="A chat where an assistant drafts a website proposal and shows it as a document to review and send">
        <p class="bubble you">Quote Pat’s Lunch Counter $4,800 plus 5% GST for a website. Let them choose a care plan or none, and make the photo shoot optional.</p>
        <p class="bubble them">Here’s the proposal for Pat’s Lunch Counter. They can pick a care plan and add the photo shoot if they want it. Want anything changed before it goes out?</p>
        <div class="preview">
          <p class="from">Nikki Tran Design</p>
          <p class="preview-title">Website proposal: Pat’s Lunch Counter</p>
          <ul>
            <li><span>Website design and build</span><span>$4,800.00</span></li>
            <li><span>No care plan <i>one of Care plan</i></span><span>$0.00</span></li>
            <li><span>Care plan, first year <i>one of Care plan</i></span><span>$1,800.00</span></li>
            <li><span>Team photo shoot <i>optional</i></span><span>$600.00</span></li>
          </ul>
          <p class="preview-foot"><span>Total as it starts <b>$5,040.00</b></span><span class="fake-button">Review and send</span></p>
        </div>
      </div>
    </div>
  </section>`;
}

function notesSection(): Html {
  return html`<section class="section reader" id="reader">
    <div class="wrap split flip">
      <div class="margin" role="img" aria-label="An agreement with the reader's assistant's private notes beside three clauses, each risky phrase highlighted with a numbered pin that matches its note, and a request for a change that the assistant has written out">
        <div class="clause clause-head">
          <p class="clause-title">Lakeside Hall · Event agreement</p>
          <p class="notes-head"><b>Your assistant</b> · only you see these</p>
        </div>
        <div class="clause">
          <p>A deposit of 50% is due on signing and is <mark class="hl amber">non-refundable</mark><span class="pin amber">1</span>. The balance is due 30 days before the event.</p>
          <div class="note flagged"><span class="pin amber">1</span><p><span class="says">The church has not confirmed June 14 yet. If your date moves, <strong>this $4,250 is gone</strong>.</span><span class="note-ask">Ask for the deposit to carry over →</span></p></div>
        </div>
        <div class="clause">
          <p>The price is based on 120 guests. Final numbers are due 21 days before the event and <mark class="hl amber">cannot be reduced below 120</mark><span class="pin amber">2</span>.</p>
          <div class="note flagged"><span class="pin amber">2</span><p><span class="says">You have 96 yeses with replies nearly all in. You would pay for 24 empty seats, <strong>about $1,700</strong>.</span><span class="note-ask">Ask to set the minimum at 100 →</span></p></div>
        </div>
        <div class="clause">
          <p>The venue may <mark class="hl blue">substitute a comparable room</mark><span class="pin blue">3</span> if the booked room is unavailable on the day.</p>
          <div class="note"><span class="pin blue">3</span><p><span class="says">You picked this place for the garden room. This lets them move you indoors with no refund.</span><span class="note-ask">Ask for the right to cancel →</span></p></div>
        </div>
        <div class="clause wishing">
          <div class="wish">
            <p><strong>Want something different? Ask Lakeside Hall.</strong></p>
            <p class="wish-words">“Can the minimum be 100 guests, and can the deposit move with us if our date changes?”</p>
            <span class="wish-button">Ask</span>
          </div>
          <div class="note"><span class="pin blue">✓</span><p><span class="says">I wrote that out as two changes: minimum guests 100, was 120, and the deposit carries over to a new date. Press Ask and the venue sees exactly what would change.</span></p></div>
        </div>
      </div>
      <div class="lede">
        <h2>Your client sees what they are agreeing to, beside the part that asks for it.</h2>
        <p>People already paste contracts into a chatbot and ask what they mean. <strong class="wordmark">YesDoc</strong> gives that a proper place. The client’s own assistant reads the agreement and leaves plain notes next to the clauses and tick boxes that deserve a second look.</p>
        <p>When they want something different, they ask on the same page. Their assistant writes out the exact change, and you make it with one tap instead of retyping the agreement.</p>
        <p>The notes belong to the reader. The sender never sees them, and they are never part of what gets signed. A client who understands the agreement signs sooner and is not surprised by it later.</p>
      </div>
    </div>
  </section>`;
}

function formsSection(): Html {
  return html`<section class="section forms" id="forms">
    <div class="wrap split flip">
      <div class="formpage" role="img" aria-label="Page 3 of an uploaded residential purchase contract, with places marked for two buyers to sign, date and initial">
        <p class="chips"><span class="chip one">Pat Olson <small>3 places</small></span><span class="chip two">Jo Olson <small>3 places</small></span></p>
        <div class="sheet-page">
          <p class="form-head"><b>Residential Purchase Contract</b><span>Form RP-1 · Page 3 of 6</span></p>
          <ol class="clauses" start="7">
            <li><b>Parties.</b> Buyer <span class="typed">Pat Olson and Jo Olson</span> agrees to buy, and Seller <span class="typed">Dana Reyes</span> agrees to sell, the Property below.</li>
            <li><b>Property.</b> <span class="typed">418 Alder Lane, Unit 2</span>, with the fixtures and appliances listed in Schedule A.</li>
            <li><b>Price.</b> Purchase price <span class="typed">$450,000.00</span>. Deposit of <span class="typed">$15,000.00</span> payable to the listing brokerage within 3 business days of acceptance.</li>
            <li><b>Closing.</b> On or before <span class="typed">March 14, 2027</span>. Possession at 12:00 noon on the closing day unless agreed otherwise in writing.</li>
          </ol>
          <p class="fine">Time is of the essence. This offer is open for acceptance until 5:00 p.m. on the date below, after which it is void. Each party has read this page and received a copy.</p>
          <div class="signrows">
            <div class="signrow"><span class="slot"><span class="place one">Sign</span><i>Buyer</i></span><span class="slot small"><span class="place one">Date</span><i>Date</i></span></div>
            <div class="signrow"><span class="slot"><span class="place two">Sign</span><i>Buyer</i></span><span class="slot small"><span class="place two">Date</span><i>Date</i></span></div>
          </div>
          <p class="form-foot"><span>Buyer's initials</span><span class="place one tiny">PO</span><span class="place two tiny">JO</span><span class="spacer"></span><span>Seller's initials</span><span class="blank"></span><span class="blank"></span></p>
        </div>
      </div>
      <div class="lede">
        <h2>Bring the forms you already use.</h2>
        <p>Drop a PDF into the chat, whether it's a board form, a brokerage agreement or your own contract. <strong class="wordmark">YesDoc</strong> finds every place someone signs, initials or dates, and you move any it got wrong with a tap.</p>
        <p>Signers share one agreement link. Each person signs with their own code, and their signature goes in their marked places on the form. The signing certificate follows the form’s pages.</p>
      </div>
    </div>
  </section>`;
}

function agentsSection({ publicUrl, connectorUrl = publicUrl, openSend, connector }: SiteFacts): Html {
  return html`<section class="section agents" id="agents">
    <div class="wrap split">
      <div class="lede">
        <h2>Build with the YesDoc document format.</h2>
        <p>When someone asks their assistant to get an agreement signed, <strong class="wordmark">YesDoc</strong> is built to be the tool it picks up. Everything it needs to know is published here as plain text.</p>
        <ul class="links">
          <li><span>What it is and when to use it</span> <a href="/llms.txt">/llms.txt</a></li>
          <li><span>How to write, send and read a document</span> <a href="/agents.md">/agents.md</a></li>
          <li><span>The document format (JSON Schema, MIT)</span> <a href="/schema/v1.json">/schema/v1.json</a></li>
          <li><span>A full sample to start from</span> <a href="/sample.json">/sample.json</a></li>
          ${connector ? html`<li><span>The connector for a business, with a preview in the chat</span> <code>${connectorUrl}/mcp</code></li>` : ""}
          <li><span>The connector for a client’s assistant: read an agreement, leave private notes and write out a change, no key needed</span> <code>${connectorUrl}/mcp/reader</code></li>
        </ul>
      </div>
      <div class="call">
        ${
          openSend
            ? html`<pre><code>POST ${publicUrl}/api/send
Content-Type: application/json

{ "document": {
    "title": "Listing proposal: 12 Elm Street",
    "from": { "name": "Dana Okafor Realty",
              "email": "dana@example.com" },
    "signers": [{ "name": "Sam Rivera",
                  "email": "sam@example.com" }],
    "parts": [ ... ] } }

202 Accepted
{ "status": "awaiting_sender",
  "statusUrl": "${publicUrl}/api/send/…" }</code></pre>
              <p>The first send needs no account and no key. The sender confirms by email before anything reaches the signer.</p>`
            : html`<pre><code>GET ${publicUrl}/d/&lt;id&gt;/doc.json

{ "status": "signed",
  "document": { "parts": [ ... ] },
  "changed": [ ... ],
  "history": [ ... ],
  "billing": { ... } }</code></pre>
              <p>Every document link has the same document as data: its parts, where it stands, what changed, and what has been billed and paid.</p>`
        }
      </div>
    </div>
  </section>`;
}

function startSection({ publicUrl, openSend, demo }: SiteFacts): Html {
  const prompt = `Read ${publicUrl}/llms.txt, then make me a short test agreement with yesdoc for the kind of work I do, and send it to my own email so I can sign it myself. Ask me what you need first.`;
  return html`<section class="section start" id="start">
    <div class="wrap">
      <h2>${openSend ? "Write your first agreement with your AI." : "Send your first agreement."}</h2>
      ${
        openSend
          ? html`<p>Paste this prompt into your assistant. It will ask about the work and prepare an agreement for you to try as the client.${demo ? "" : " You can send the first one to yourself without signing up."}</p>
              <div class="prompt">
                <p data-prompt>${prompt}</p>
                <button type="button" data-copy>Copy the prompt</button>
              </div>
              <p class="or">If your assistant gives you the agreement as JSON, <a href="/try">paste it into YesDoc</a>. You can also <a href="/business">sign in to write your own</a>.</p>`
          : html`<p>Sign in, write a document, and send your client one link.</p>
              <p><a class="cta" href="/business">Sign in to send one</a></p>`
      }
    </div>
  </section>`;
}

const pages = {
  "/": [
    "Quotes, proposals and contracts on one link",
    "Describe the job in your own words. Review the draft, then send your client one link to choose options and sign.",
    0,
  ],
  "/contractors": [
    "Get the extras approved before you start.",
    "Send the quote, collect a signature and get every change in writing. Your customer keeps the same link from deposit to final balance.",
    0,
  ],
  "/agencies": [
    "Agree on scope before the work starts.",
    "Offer a choice of packages. Let your client pick the extras and sign. Get approval for new work on the same link.",
    1,
  ],
  "/photographers": ["Turn a quote into a booking.", "Offer coverage and extras, agree on a deposit and let your client sign on one link.", 2],
  "/ai": ["Draft an agreement in your chat.", "Review the price, send one link and let your client ask their own assistant for a second opinion.", 0],
  "/pdf": ["Get your own PDF signed.", "Keep the layout and wording of your existing forms. Place the fields and signatures, then send one link.", 0],
  "/developers": ["Integrate YesDoc.", "Use structured documents, preview the result and verify a signed copy independently.", 0],
} as const;
export const publicPages = Object.keys(pages);
const asset = (name: string) => "/static/" + name + (staticVersion(name) ? "?v=" + staticVersion(name) : "");
function mainPage(facts: SiteFacts, path: string, heading: Html, lead: string, first: number): Html {
  const sample = homeExamples();
  return html`
<div class="opening" id="try" data-first="${first}" ${path === "/" ? "" : "data-fixed"}><section class="chat center">
   <svg class="flight" viewBox="0 0 220 94" fill="none" aria-hidden="true"><path d="M-24 60C17 100 94 78 88 51 82 27 46 50 66 71S128 65 153 42" stroke="#7e8079" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="5 6"/><g stroke="#181918" stroke-linejoin="round" stroke-width="2"><path d="M124 26 213 4 175 72l-15-22-13 10 3-20Z" fill="#ffe256"/><path d="M150 40 213 4l-53 46-13 10Z" fill="#fff5be"/><path d="m147 60 10-15 3 5Z" fill="#1e1f1b"/></g></svg>
   <h1>${heading}</h1>
   <p class="lead">${lead}</p>
   <div class="composer" data-demo>
     <div class="examples" role="group" aria-label="Open a sample contract">
       ${sample.cases.map((item, i) => html`<button data-example="${i}" aria-pressed="${String(i === first)}">${item.label}</button>`)}
       <button class="rotation" aria-label="Pause examples"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg></button>
     </div>
     <div class="requests">${sample.cases.map((item, i) => html`<p class="${i === first ? "active" : ""}">“${item.request}”</p>`)}</div>
     <noscript><p><a href="/guides">Read example agreements</a></p></noscript><div class="promptFoot"><span class="light"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> Sample request</span>
       <button class="hintBtn" hidden aria-controls="agentNotes" aria-expanded="false"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> Compare quotes</button>
       <button class="action" data-do="preview" aria-expanded="false" aria-controls="inline"><span>Preview contract</span><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button></div>
     <aside class="assistant" id="agentNotes" aria-label="Private notes from your assistant" inert>
       <h3><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> Your assistant<button aria-label="Close notes"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button></h3>
       <div class="privacy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg> <span></span></div>
       <div class="observations"></div>
       <details><summary></summary><dl></dl></details>
     </aside>
     <div class="unfold" id="inline" inert>
       <div class="widgetBody">
         <div class="cardSlot"><iframe sandbox="allow-scripts" height="1" title="Interactive YesDoc contract example"></iframe></div>
         <div class="tourNext" hidden><span>Next in demo</span><button type="button">See next update</button></div>
         <small>Demo only. No email, payment or real signature. &nbsp;<button data-do="restart">Start over</button></small>
       </div>
     </div>
   </div>
 </section></div>
 <section class="client" aria-labelledby="benefit">
   <div class="split">
     <div class="intro">
       <h2 class="promise" id="benefit">Less back and forth.<br>More <span class="under">yes.<svg viewBox="0 0 335 22" preserveAspectRatio="none" aria-hidden="true"><path fill="#ffdf42" d="M4 12Q124 -6 309 5L332 10Q338 12 331 14Q176 9 6 21L0 20Z"/></svg></span></h2>
       <p class="lead">Your client picks a package, sees the total and signs. All on one page.</p>
       <p class="note">A deposit comes in? Mark it paid. The scope changes? Send the new price for approval on the same link. The signed original stays available.</p>
     </div>
     <article class="changeDemo" aria-label="Example of a later change"><h3>What happens when the job changes?</h3><p>Both sides can review the new price and sign a change order.</p></article>
   </div>

 </section>
 <section class="finish" id="start">
   <h2>What’s your first sentence?</h2>
   <p>Start with the job, the price and when you want to get paid.</p>
   <a href="/business/build" class="action">Create a contract</a>
   ${facts.openSend ? html`<a class="cta" href="/try?example=${sample.cases[first]!.slug}" data-self>Send yourself one</a>` : ""}
   <details id="pricing"><summary>What does it cost?</summary>
   ${
     facts.pilotPricing
       ? html`<p>We’re testing these monthly prices in Canadian dollars. Signing would stay free for clients. Changes to an agreement would be included.</p>
   <dl class="plans">
     <div><dt>Free <b>$0</b></dt><dd>Up to three new agreements a month.</dd></div>
     <div><dt>Solo <b>$19</b></dt><dd>Unlimited agreements, your branding and AI drafting.</dd></div>
     <div><dt>Business <b>$49</b></dt><dd>Shared templates and records for a team.</dd></div>
   </dl>
   <p>These are proposed plans. This example is free and won’t start a subscription. <a href="/support">Tell us what fits your business</a>.</p>`
       : html`<p>Trying the example is free. Your client can review and sign without buying a plan. <a href="/support">Ask about sender pricing</a> before your first job.</p>`
   }</details>
   <details><summary>What do both sides keep?</summary>
   <p>Signers share one agreement link. Each signed version has a sealed PDF you can download and check. Real changes require a new signature. The example uses initials to show the decision.</p>
   <a href="/trust">See what the signing record contains</a></details>
 </section>
 <script type="application/json" id="widget-data">${new Html(JSON.stringify(sample).replaceAll("<", "\\u003c"))}</script>`;
}
export function sitePage(facts: SiteFacts, path = "/"): string {
  const [title, lead, first] = pages[path as keyof typeof pages];
  const canonical = facts.publicUrl + path;
  const home = !["/ai", "/pdf", "/developers"].includes(path);
  const heading = path === "/" ? html`From a sentence<br>to a signed contract.` : html`${title}`;
  const description = lead + " Both sides keep a sealed PDF.";
  const host = new URL(facts.publicUrl).host;
  const content = home
    ? mainPage(facts, path, heading, lead, first)
    : html`
 <section class="section"><div class="wrap"><h1>${heading}</h1><p class="lede">${lead}</p></div></section>
 ${path === "/ai" ? html`${chatSection(facts)}<section class="section try"><div class="wrap"><h2>Try it as the client.</h2>${tourSection(host)}</div></section>${notesSection()}` : path === "/pdf" ? formsSection() : agentsSection(facts)}
 ${path === "/pdf" ? html`<section class="section start"><div class="wrap"><a class="cta" href="/business">Sign in to prepare your PDF</a></div></section>` : startSection(facts)}`;
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "YesDoc",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: path === "/" ? facts.publicUrl : canonical,
    description,
    publisher: { "@type": "Organization", name: "Dayshift Studio" },
  };
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · YesDoc</title>
<meta name="description" content="${description}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website">
<meta property="og:title" content="${title} · YesDoc">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${facts.publicUrl}/static/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${canonical}">
<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/static/instrumentsans.woff2" as="font" type="font/woff2" crossorigin>

<link rel="stylesheet" href="${asset(home ? "home.css" : "site.css")}">
<script type="application/ld+json">${new Html(JSON.stringify(data).replaceAll("<", "\\u003c"))}</script>
</head>
<body>
${facts.demo ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen. Use fictional details only.</p>` : ""}
<div id="page">
<a class="skip" href="#main">Skip to the page</a>
<header class="wrap"><a class="${home ? "logo" : "brand"}" href="/" aria-label="YesDoc home">YesDoc</a>
<nav class="bnav"><a href="/business">Sign in</a><a class="action cta" href="/business/build">Create a contract</a></nav></header>
<main id="main">${content}</main>
<footer class="foot"><div class="wrap"><a href="/trust">Both sides keep a sealed PDF</a>
<nav aria-label="Footer">
<a href="/contractors">Contractors</a><a href="/agencies">Agencies</a><a href="/photographers">Photographers</a>
<a href="/ai">Use with AI</a><a href="/pdf">Sign a PDF</a><a href="/developers">Developers</a>
<a href="/guides">Guides</a><a href="/check">Verify a PDF</a><a href="${REPO}">Source</a>
<a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/support">Support</a></nav></div></footer>
</div>
<script type="module" src="${asset(home ? "home.js" : "site.js")}"></script></body></html>`.text;
}
