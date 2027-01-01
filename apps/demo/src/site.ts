// Public pages share the host's capabilities. Examples use synthetic data only.
import { chatGPTLink, hasChatGPTListing } from "./chatgpt.ts";
import { SAMPLE_PDF_URL } from "./sample-proof.ts";
import { html, Html } from "./html.ts";
import { pilotHref, shareImage, siteAsset as asset, siteFooter, siteHeader } from "./navigation.ts";
import { reviewChat, reviewSteps } from "./review-demo.ts";
import { homeExamples } from "./home-examples.ts";
import { PILOT_LIMIT, pilotContent, type PilotScreen } from "./pilot.ts";
export type SiteFacts = {
  /** OAuth setup is distinct from an operator-only connector key. */
  setup?: boolean;
  selfSign?: boolean;
  publicUrl: string;
  supportEmail?: string;
  sample?: { date: string };
  pilot?: boolean;
  /** Where assistants connect (MCP and OAuth). Defaults to publicUrl; kept on its own so existing connectors keep their address when people's links move. */
  connectorUrl?: string;
  /** This install takes a first send with no account (POST /api/send). */
  openSend: boolean;
  /** This install has the connector on (MCP at /mcp). */
  connector: boolean;
  /** Demo mode: every page carries the banner. */
  demo: boolean;
};

function tourSection(host: string): Html {
  return html`<div class="tour">
    <div class="chatframe">
      <p class="bubble you"><span class="link-said">${host}/d/…</span></p>
      <p class="bubble them">The Old Mill still hasn’t confirmed your date. If the venue falls through within 90 days of the wedding, you could lose the deposit. I’ve marked that clause and one detail about your guest count.</p>
      <p class="tour-fallback" data-tour-fallback><a href="/guides/photography-booking">Explore the sample photography booking</a></p>
      <iframe class="card-frame" data-tour data-src="/tour/card" title="Interactive example of a photography booking" height="700" hidden></iframe>
    </div>
  </div>`;
}

function chatSection(facts: SiteFacts): Html {
  const { setup, connector, publicUrl, connectorUrl = publicUrl, openSend } = facts;
  return html`<section class="section chat" id="assistant">
    <div class="wrap split">
      <div class="lede">
        <h1>${pages["/ai"][0]}</h1>
        <p>Tell your AI what to offer. Check the draft, try the options and confirm who gets the link before you send it.</p>
        <p>Your client can ask their own AI to compare offers and flag terms that matter to them. They choose what to share and sign for themselves.</p>
        <div class="ctas">
          ${hasChatGPTListing(facts) ? html`${chatGPTLink("Open in ChatGPT", "cta launch-chatgpt")} <a href="/connect">Other assistants</a>`
            : setup ? html`<a class="cta" href="/connect">Connect your AI</a>` : ""}
          <a class="${setup ? "" : "cta"}" href="#client-example">Try the client view</a>
          ${openSend && !setup ? html`<a href="#start">Get the prompt</a>` : ""}
        </div>
        ${connector && !setup ? html`<p class="address-line">Connect YesDoc in your chat to send and review agreements.
          <span><code data-copy-source>${connectorUrl}/mcp</code><button type="button" data-copy hidden>Copy address</button></span></p>` : ""}
      </div>
      <div class="thread" role="img" aria-label="A chat where an assistant drafts a website proposal and shows it as a document to review and send">
        <p class="bubble you">Quote Pat’s Lunch Counter $4,200 for a five-page site. Add copywriting for $750 if they want it. Half up front.</p>
        <p class="bubble them">Here’s the draft. If Pat adds copywriting, the deposit goes from $2,100 to $2,475.</p>
        <div class="preview">
          <p class="from">Nikki Tran Design</p>
          <p class="preview-title">Website proposal: Pat’s Lunch Counter</p>
          <ul>
            <li><span>Five-page website</span><span>$4,200.00</span></li>
            <li><span>Copywriting <i>optional</i></span><span>+ $750.00</span></li>
          </ul>
          <p class="preview-foot"><span>Deposit (50%)</span><b>$2,100.00</b></p>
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
          <p class="notes-head"><b>Your assistant</b> · private notes</p>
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
            <span class="wish-button">Request a change</span>
          </div>
          <div class="note"><span class="pin blue">✓</span><p><span class="says">The venue gets your request. Your assistant’s notes stay off the agreement.</span></p></div>
        </div>
      </div>
      <div class="lede">
        <h2>A second opinion, just for your client.</h2>
        <p>With 96 guests confirmed, a 120-person minimum matters. Your client’s assistant can flag the difference beside the clause and help ask the venue for a change.</p>
        <p>Your client should keep their private notes link to themselves. If they ask their assistant to contact you, anyone with the agreement link can read the question and reply.</p>
        <p>To ask for edits and pause signing, your client can choose <strong>Request a change</strong> on the agreement.</p>
      </div>
    </div>
  </section>`;
}

function formsSection({ selfSign }: SiteFacts): Html {
  return html`<section class="section forms" id="forms">
    <div class="wrap split">
      <div class="lede">
        <h1>${selfSign ? "Sign a PDF or send it for signature." : pages["/pdf"][0]}</h1>
        ${selfSign ? html`<p><strong>Someone sent you a PDF?</strong> Place your signature on the original pages and download your signed copy. You decide who gets it.</p>
          <p class="hint">If someone already sent you a signing request, use their original invitation.</p>` : ""}
        <p><strong>Need someone else to sign?</strong> Check the suggested fields, choose who signs where and send one link.</p>
        <div class="ctas">${selfSign ? html`<a class="cta" href="/business/upload?self=1">Sign it myself</a><a href="/business/upload">Send for signature</a>`
          : html`<a class="cta" href="/business/upload">Prepare your PDF</a><a href="/trust">See the signing record</a>`}</div>
      </div>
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
    </div>
  </section>`;
}

function agentsSection({ publicUrl, connectorUrl = publicUrl, openSend, connector, sample }: SiteFacts): Html {
  return html`<section class="section agents" id="agents">
    <div class="wrap split">
      <div class="lede">
        <h1>${pages["/developers"][0]}</h1>
        <p>Use the connector to draft or review an agreement in chat. People approve what gets sent and sign for themselves.</p>
        <ul class="links">
          <li><span>What it is and when to use it</span> <a href="/llms.txt">/llms.txt</a></li>
          <li><span>How to write, send and read a document</span> <a href="/agents.md">/agents.md</a></li>
          <li><span>The document format (JSON Schema, MIT)</span> <a href="/schema/v1.json">/schema/v1.json</a></li>
          <li><span>A full sample to start from</span> <a href="/sample.json">/sample.json</a></li>
          ${connector ? html`<li><span>Draft, send and review agreements in chat</span> <code>${connectorUrl}/mcp</code></li>` : ""}
          <li><span>Review without account access · private notes and shared questions</span> <code>${connectorUrl}/mcp/reader</code></li>
        </ul>
      </div>
      <div class="call">
        ${
          openSend
            ? html`<pre><code>POST ${publicUrl}/api/send
Content-Type: application/json

{ "document": {
  "yesdoc": 1,
  "title": "Website review",
  "date": "${sample?.date ?? "2027-01-01"}",
  "currency": "CAD",
  "from": {
    "name": "Studio",
    "email": "a@example.com"
  },
  "to": { "name": "Client" },
  "signers": [{
    "id": "s1",
    "name": "Client",
    "email": "b@example.com"
  }],
  "parts": [{
    "kind": "text",
    "id": "scope",
    "text": "Review in 5 days."
  }]
} }

202 Accepted
{ "status": "awaiting_sender",
  "statusUrl": "${publicUrl}/api/send/…" }</code></pre>
              <p>The direct API needs no prior signup or key. The sender confirms recipient invitations by email. Self-tests go out immediately. Delivery can create or reuse an account.</p>`
            : html`<pre><code>GET ${publicUrl}/d/&lt;id&gt;/doc.json

{ "status": "signed",
  "document": { "parts": [ ... ] },
  "changed": [ ... ],
  "history": [ ... ],
  "billing": { ... } }</code></pre>
              <p>Read the terms, revision history, invoices and payments as JSON from the same agreement link.</p>`
        }
      </div>
    </div>
  </section>`;
}

function startSection(facts: SiteFacts): Html {
  const { publicUrl, openSend, demo, setup } = facts;
  if (setup) return html`<section class="section start" id="start"><div class="wrap">
    <h2>Draft your first agreement.</h2>
    <p>Connect once with your YesDoc email. Use that same account to send agreements and review the ones you receive.</p>
    <div class="ctas">
      ${hasChatGPTListing(facts) ? html`${chatGPTLink("Open in ChatGPT", "cta launch-chatgpt")} <a href="/connect">Other assistants</a>`
        : html`<a class="cta" href="/connect">Connect your AI</a>`}
      <a href="/business/build">Draft in your browser</a>
    </div>
    ${openSend ? html`<p class="or"><a href="/try?example=fence">Try a sample in your own inbox</a></p>` : ""}
  </div></section>`;
  const prompt = `Read ${publicUrl}/llms.txt, then make me a short test agreement with yesdoc for the kind of work I do, and send it to my own email so I can sign it myself. Ask me what you need first.`;
  return html`<section class="section start" id="start">
    <div class="wrap">
      <h2>${openSend ? "Write your first agreement with your AI." : "Send your first agreement."}</h2>
      ${
        openSend
          ? html`<p>Paste this prompt into your assistant. It will ask about the work and prepare an agreement for you to try as the client.${demo ? "" : " You can send the first one to yourself without signing up."}</p>
              <div class="prompt">
                <p data-copy-source>${prompt}</p>
                <button type="button" data-copy hidden>Copy the prompt</button>
              </div>
              <p class="or">If your assistant gives you the agreement as JSON, <a href="/try">paste it into YesDoc</a>. You can also <a href="/business/build">sign in to write your own</a>.</p>`
          : html`<p>Sign in, write a document, and send your client one link.</p>
              <p><a class="cta" href="/business/build">Sign in to send one</a></p>`
      }
    </div>
  </section>`;
}

const pages = {
  "/": [
    "Agreements with AI on both sides",
    "Draft with your AI and send one link. Your client can review it with their own AI before signing.",
    0,
  ],
  "/pricing": ["Pricing", "Compare proposed Free, Solo and Business plans for sending agreements. Clients sign for free.", 0],
  "/contractors": [
    "Get the extras approved before you start.",
    "Draft a quote with your AI. Your customer can check it with theirs and approve extras on the same link.",
    0,
  ],
  "/agencies": [
    "Agree on scope before the work starts.",
    "Draft a proposal with your AI. Your client can check the scope with theirs, choose a package and sign on one link.",
    1,
  ],
  "/photographers": ["Turn a quote into a booking.", "Build packages with your AI. Your client can compare coverage with theirs, choose extras and sign on one link.", 2],
  "/ai": ["Your AI drafts. Their AI reviews.", "Send an agreement from your chat. Your client can check the terms with their own AI and choose what to sign.", 0],
  "/pdf": ["Get your own PDF signed.", "Keep the layout and wording of your existing forms. Place the fields and signatures, then send one link.", 0],
  "/developers": ["Integrate YesDoc.", "Build agent-first agreements. Help senders draft and recipients review the same terms with their own AI.", 0],
} as const;
export const publicPages = Object.keys(pages);
const arrow = html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>`;

// Repeat the folded-paper motif without loading a separate icon font.
const drawings = {
  note: html`<g transform="rotate(-8 48 40)">
    <path fill="#ffe254" d="M16 14h56v39L55 70H16z"/>
    <path fill="#fff6c0" d="M55 70l1-17h16Z"/>
    <path d="M26 29h29m-29 9h21M26 47h12"/>
    <path fill="#fff" d="m42 55 3-11L77 12q3-3 7 1t1 7L53 52Z"/>
    <path d="m45 44 8 8m18-34 8 8M49 48l26-26"/><path fill="currentColor" d="m42 55 2-5 3 3Z"/>
  </g>`,
  chat: html`<g transform="rotate(6 48 40)">
    <path d="M83 57q7-6 7-15c0-14-13-23-27-23S35 28 35 42s14 23 29 23q5 0 10-2l13 5Z" fill="#fff"/>
    <path d="M21 54Q8 48 8 33C8 18 22 8 40 8s32 10 32 25-14 26-32 26q-5 0-9-1l-14 8Z" fill="#ffe254"/>
    <path d="M38 17q0 14 14 16-14 2-14 16-2-14-15-16 13-2 15-16Z" fill="#fff"/>
    <path d="M55 17v10m-5-5h10"/>
  </g>`,
  form: html`<g transform="rotate(-10 47 40)"><path fill="#ffe254" d="M20 13h47v56H20z"/></g>
    <g transform="rotate(7 50 40)"><path fill="white" d="M29 6h33l14 14v48H29Z"/><path fill="#fff5be" d="M62 6v14h14Z"/>
    <path d="M39 20h13M39 30h26M39 38h21"/><path stroke="#ffd939" stroke-width="7" d="M40 57h25"/>
    <path d="M39 56C59 40 40 41 43 56c1 6 12-8 10-3s4-2 6 0 2 2 7-1"/>
    </g>`,
};

function waysToStart() {
  const ways = [
    [
      "chat",
      "In your AI chat",
      "Draft an agreement or get a second opinion on one you’ve received.",
      "/ai",
      "Use YesDoc with your AI",
    ],
    ["note", "In your browser", "Describe the work, price and deposit. Review your draft before you send it.", "/business/build", "Start a draft"],
    ["form", "A PDF you already use", "Keep your wording and layout. Check where each person signs, dates or initials.", "/pdf", "See a sample PDF"],
  ] as const;
  return html`<section class="ways" aria-labelledby="ways-title">
    <h2 id="ways-title">Start with what you have.</h2>
    <div class="waysGrid">${ways.map(
      ([drawing, title, copy, path, label]) => html`
      <a href="${path}">
        <svg width="96" height="78" viewBox="0 0 96 78" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${drawings[drawing]}</svg>
        <h3>${title}</h3><p>${copy}</p><span>${label} ${arrow}</span>
      </a>`,
    )}
    </div>
  </section>`;
}

function signingQuestions(demo: boolean, pricing = false) {
  return html`<details><summary>Does my client need an account?</summary>
      <p>No. Anyone with the link can read the agreement. Your client can review and sign in a browser without connecting an AI or creating a YesDoc account.</p>
      <p>${demo ? "This demo shows the code on screen." : "Signers can confirm their email with a one-time code. If they choose Remember me, the same browser can recognize them for 30 days without another code."}</p>
    </details>
    <details><summary>Can the price change after signing?</summary>
      <p>You can propose a new price on the same link. The original terms stand until all required signers have signed the change order.</p>
    </details>
    <details><summary>How do payments work?</summary>
      <p>Keep using your usual payment method. YesDoc does not process payments. After you receive a deposit, record it on the agreement. Your client sees a receipt and the remaining balance.</p>
      <p>Set a payment schedule with the deposit and balance due dates. For signed work without a priced schedule, you can issue invoices against the agreed total. <a href="/trust#payments">See what a receipt confirms</a>.</p>
    </details>
    <details><summary>What do both sides keep?</summary>
      ${pricing ? html`<p>On every plan, both sides can download a tamper-evident PDF of each signed version and <a href="/check">check it with YesDoc</a>.</p>
      <p>For Solo and Business, we plan to use an independently issued certificate to seal electronic agreements and change orders once everyone signs. Compatible PDF readers can then verify the organization behind the seal. The <a href="/trust">signing record</a> shows how each person signed.</p>
      <p>We’ll publish the number of organization seals included before paid plans launch. Interim copies, invoices and receipts use the standard YesDoc seal.</p>`
        : html`<p>Each signed version has a downloadable, sealed PDF with a signing certificate. <a href="/trust">See what the signing record contains</a>.</p>`}
    </details>`;
}

const plans = [
  {
    name: "Free",
    price: 0,
    audience: "For occasional jobs",
    features: ["3 new agreements a month", "Client choices and signatures", "Tamper-evident signed PDFs"],
  },
  {
    name: "Solo",
    price: 19,
    audience: "For independent businesses",
    features: ["Unlimited agreements", "Your logo and colours", "AI drafting", "Organization seal on final agreements"],
  },
  {
    name: "Business",
    price: 49,
    audience: "For teams working together",
    features: ["Everything in Solo", "Shared templates", "One set of records for the team"],
  },
] as const;

function pricingPage({ pilot, demo }: SiteFacts) {
  return html`<section class="pricing" aria-labelledby="price-title">
    ${pilot ? html`<h1 id="price-title">Free during the pilot.</h1>
    <p class="lead">Draft quotes with your AI, send PDFs and record deposits. Clients sign for free and can review terms with their own AI.</p>
    <a class="action" href="/pilot">Join the free pilot ${arrow}</a>
    <p class="pilotTerms">No credit card and no automatic charges.</p>`
      : html`<h1 id="price-title">Pricing</h1><p class="lead">Clients sign for free.</p>`}
  </section>
  <section class="futurePlans" aria-labelledby="planned-prices">
    <h2 id="planned-prices">Planned monthly prices <span>in Canadian dollars</span></h2>
    ${pilot ? html`<p class="priceCaption">Choosing Solo or Business tells us which plan interests you. It doesn’t start a subscription.</p>` : ""}
    <div class="priceGrid">
    ${plans.map(
      ({ name, price, audience, features }) => html`
      <article class="plan ${name === "Solo" ? "solo" : ""}">
        <h3>${name}</h3><p>${audience}</p>
        <div class="rate"><strong>$${price}</strong> CAD / month</div>
        <ul>${features.map((feature) => html`<li>${feature}</li>`)}</ul>
        ${
          pilot && price > 0
            ? html`<a class="planAction" href="/pilot?plan=${name.toLowerCase()}">Join the free pilot ${arrow}</a>`
            : price === 0
              ? html`<a class="planAction" href="/#try">Try a sample contract ${arrow}</a>`
              : html`<a class="planAction" href="/business/build">Create a contract ${arrow}</a>`
        }
      </article>`,
    )}
    </div>
  </section>
  <section class="priceFaq" aria-labelledby="price-faq-title">
    <div><h2 id="price-faq-title">How it works</h2><p>Have a different question? <a href="/support">Contact YesDoc support</a>.</p></div>
    <div class="questions">
      ${pilot ? html`<details open><summary>Who can join the pilot?</summary>
        <p>We’re starting with ${PILOT_LIMIT} businesses that send quotes, proposals or bookings. Once the group is full, you can join the waitlist and start a draft.</p>
        <p>The pilot uses individual accounts. Shared templates and team records are planned for Business.</p>
      </details>` : ""}
      <details><summary>What counts as one agreement?</summary><p>Under the proposed plans, a new agreement counts once when you send it. Two signers, a revised price and a change order on the same link still count as one agreement.</p></details>
      ${signingQuestions(demo, true)}
    </div>
  </section>`;
}

function mainPage(facts: SiteFacts, path: string, heading: Html, lead: string, first: number): Html {
  const sample = homeExamples();
  const hosted = hasChatGPTListing(facts);
  return html`
<div class="opening" id="try" data-first="${first}" ${path === "/" ? "" : "data-fixed"}><section class="chat center">
   <svg class="flight" viewBox="0 0 220 94" fill="none" aria-hidden="true"><path d="M-24 60C17 100 94 78 88 51 82 27 46 50 66 71S128 65 153 42" stroke="#7e8079" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="5 6"/><g stroke="#181918" stroke-linejoin="round" stroke-width="2"><path d="M124 26 213 4 175 72l-15-22-13 10 3-20Z" fill="#ffe256"/><path d="M150 40 213 4l-53 46-13 10Z" fill="#fff5be"/><path d="m147 60 10-15 3 5Z" fill="#1e1f1b"/></g></svg>
   <h1>${heading}</h1>
   <p class="lead">${lead}</p>
   ${hosted ? html`<div class="chat-actions">
     ${chatGPTLink("Open in ChatGPT", "action dark")}
     <a href="/connect">Other assistants ${arrow}</a>
   </div>` : ""}
   <div class="composer" data-demo>
     <div class="examples" role="group" aria-label="Open a sample contract">
       ${sample.cases.map((item, i) => html`<button data-example="${i}" aria-pressed="${String(i === first)}">${item.label}</button>`)}
       <button class="rotation" aria-label="Pause examples"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg></button>
     </div>
     <div class="requests">${sample.cases.map((item, i) => html`<p class="${i === first ? "active" : ""}">“${item.request}”</p>`)}</div>
     <noscript><p><a href="/guides">Read example agreements</a></p></noscript><div class="promptFoot">
       ${hosted ? html`<button type="button" class="light" data-copy-example hidden>
         <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1"/></svg>
         <span aria-live="polite">Copy example</span>
       </button>` : html`<a class="light" href="${facts.setup ? "/connect" : "/ai"}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> ${facts.setup ? "Connect your AI" : "Use your AI"}</a>`}
       <button class="hintBtn" hidden aria-controls="agentNotes" aria-expanded="false"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> Client’s AI notes</button>
       <button class="action" data-do="preview" aria-expanded="false" aria-controls="inline"><span>Preview contract</span><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button></div>
     ${hosted ? html`<textarea data-copy-manual hidden readonly rows="4" aria-label="Copy the example prompt" aria-describedby="copy-next"></textarea>
       <div class="copy-next" id="copy-next" hidden><span data-manual-step hidden>Copy the text above. </span>In ${chatGPTLink("ChatGPT")}, choose <strong>@YesDoc</strong> and paste the example.</div>` : ""}
     <aside class="assistant" id="agentNotes" aria-label="Private notes from your assistant" inert>
       <h3><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6"/></svg> Your assistant<button aria-label="Close notes"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button></h3>
       <div class="privacy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg> <span></span></div>
       <div class="observations"></div>
       <button class="gateAsk" type="button" hidden>Request a 48-inch gate</button>
       <details><summary></summary><dl></dl></details>
     </aside>
     <div class="unfold" id="inline" inert>
       <div class="widgetBody">
         <div class="sampleLoad" role="status" hidden>
           <span>Loading sample agreement…</span>
           <button type="button" hidden>Try again</button>
           <a href="${SAMPLE_PDF_URL}" hidden>View sample PDF</a>
         </div>
         <div class="cardSlot"><iframe sandbox="allow-scripts" height="1" title="Interactive YesDoc contract example"></iframe></div>
         <div class="tourNext" hidden><span>Next in demo</span><button type="button">See next update</button></div>
         <div class="tourNext tourEnd" hidden><span>Demo complete</span>${facts.pilot ? html`<a href="${pilotHref(path)}">Join the free pilot ${arrow}</a>` : html`<a href="/business/build">Create your own ${arrow}</a>`}</div>
         <small><button data-do="restart">Start over</button>${path === "/" ? html`<button type="button" class="changeDemo" data-do="show-change" hidden>View change order</button>` : ""}</small>
       </div>
     </div>
   </div>
 </section></div>
 <section class="client" ${path === "/" ? "data-review-demo" : ""} id="after" aria-labelledby="benefit">
   <div class="split">
     <div class="intro">
       <h2 class="promise" id="benefit">Less back and forth.<br>More <span class="under">yes.<svg viewBox="0 0 335 22" preserveAspectRatio="none" aria-hidden="true"><path fill="#ffdf42" d="M4 12Q124 -6 309 5L332 10Q338 12 331 14Q176 9 6 21L0 20Z"/></svg></span></h2>
       ${path === "/" ? reviewSteps() : html`<p class="lead">Paste the link into your AI to review the terms, try different options and see the total before signing.</p>
       <p class="note">Record the deposit you received. If the work changes, get the new price signed on the same link. Both sides keep a sealed PDF of every signed version.</p>`}
       <div class="proofLinks">
         <a href="${SAMPLE_PDF_URL}" target="_blank" rel="noopener">View signed sample <span>(PDF)</span>
           <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m3 13 10-10M4 3h9v9"/></svg></a>
         <a href="/check?sample=1">Check its seal ${arrow}</a>
       </div>
     </div>
     ${path === "/" ? reviewChat() : html`<div class="desk">
       <img src="${asset("storycloseplatesmall.webp")}" alt="" width="1200" height="675" loading="lazy" decoding="async">
       <article class="changeDemo" aria-label="Example of a later change"><h3>What happens when the job changes?</h3><p>You propose a new price. Your client reviews and signs the change order.</p></article>
     </div>`}
   </div>
 </section>
 ${waysToStart()}
 <section class="finish" id="start" aria-labelledby="start-title">
   <div>
     <h2 id="start-title">${facts.pilot ? "Ready to send your first contract?" : "What’s your first sentence?"}</h2>
     <p>${facts.pilot ? "Try YesDoc with your clients for free." : "Your clients sign for free."} <a href="/pricing">See pricing</a></p>
     <div class="startActions">
       ${facts.pilot ? html`<a href="${pilotHref(path)}" class="action">Join the free pilot ${arrow}</a>` : html`<a href="/business/build" class="action">Create a contract ${arrow}</a>`}
       ${facts.openSend ? html`<a class="cta" href="/try?example=${sample.cases[first]!.slug}" data-self>Send yourself one</a>` : ""}
     </div>
   </div>
   <div class="questions">
     <details><summary>What does my client see?</summary>
       <p>They open the link and see the agreement. They can <a href="/ai#client-example">review it with their own AI</a> and get private notes beside the terms in supported chats. Those notes stay off the shared agreement.</p>
       <p>With <strong>Request a change</strong>, they can send you all their edits at once. Signing pauses for them until you respond or they withdraw the request. <a href="#try">Try the client view</a>.</p>
     </details>
     ${signingQuestions(facts.demo)}
   </div>
 </section>
 <script type="application/json" id="widget-data">${new Html(JSON.stringify(sample).replaceAll("<", "\\u003c"))}</script>`;
}
export function sitePage(facts: SiteFacts, path = "/", signup?: PilotScreen): string {
  const [title, lead, first] = signup ? ["Free pilot", "Join the YesDoc pilot for businesses that send agreements.", 0] as const : pages[path as keyof typeof pages];
  const canonical = facts.publicUrl + path;
  const detail = ["/ai", "/pdf", "/developers"].includes(path);
  const pricing = path === "/pricing";
  const script = path === "/ai" ? "site.js" : detail || pricing || signup ? null : "home.js";
  const heading = path === "/" ? html`From a sentence<br>to a signed contract.` : html`${title}`;
  const description = path === "/pdf" && facts.selfSign ? "Sign a PDF yourself and download a copy, or mark fields and send it for signature. Keep the original layout." : pricing && facts.pilot
    ? "Join the free pilot to send agreements and track deposits. Compare proposed monthly plans in Canadian dollars. No card or automatic charges."
    : pricing || signup ? lead : lead + " Both sides keep a sealed PDF.";
  const host = new URL(facts.publicUrl).host;
  function content(): Html {
    if (signup) return pilotContent(signup, hasChatGPTListing(facts));
    if (pricing) return pricingPage(facts);
    if (path === "/pdf") return formsSection(facts);
    if (path === "/developers") return agentsSection(facts);
    if (path === "/ai")
      return html`${chatSection(facts)}
      <section class="section try" id="client-example"><div class="wrap">
        <h2>Try it as the client.</h2>
        <p class="lede">${facts.connector ? "Select YesDoc in your chat and paste the agreement link. " : ""}In supported chats, your AI can leave private notes beside the terms.</p>
        ${tourSection(host)}
      </div></section>
      ${notesSection()}${startSection(facts)}`;
    return mainPage(facts, path, heading, lead, first);
  }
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
${signup ? html`<meta name="robots" content="noindex">` : ""}
<meta name="referrer" content="${signup ? "same-origin" : "no-referrer"}">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website">
<meta property="og:title" content="${title} · YesDoc">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}">
${shareImage(facts.publicUrl)}
<link rel="canonical" href="${canonical}">
<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">
<link rel="icon" href="${asset("icon.svg")}" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/static/instrumentsans.woff2" as="font" type="font/woff2" crossorigin>

<link rel="stylesheet" href="${asset(detail ? "site.css" : "home.css")}">
${path === "/" ? html`<link rel="stylesheet" href="${asset("review-demo.css")}">
<script type="module" src="${asset("review-demo.js")}"></script>` : ""}
<link rel="stylesheet" href="${asset("navigation.css")}">
<script type="application/ld+json">${new Html(JSON.stringify(data).replaceAll("<", "\\u003c"))}</script>
</head>
<body>
${facts.demo ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen. Use fictional details only.</p>` : ""}
<div id="page">
<a class="skip" href="#main">Skip to the page</a>
${siteHeader(path, facts.pilot, Boolean(signup?.email), facts.setup)}
<main id="main">${content()}</main>
${siteFooter(Boolean(signup?.email))}
</div>
<script type="module" src="${asset("navigation.js")}"></script>
${script ? html`<script type="module" src="${asset(script)}"></script>` : ""}</body></html>`.text;
}
