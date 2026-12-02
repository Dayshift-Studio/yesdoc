// The front page: what yesdoc is, for a person deciding whether to use it.
// Its centrepiece is a working copy of a document that the visitor can answer
// and follow through every stage. The page is written from the install's own
// settings (the same facts as /llms.txt), so it only offers what this install
// will really do. Styles and script are /static/site.css and /static/site.js;
// with no script the document shows as it is first sent.

import { html, type Html } from "./html.ts";

export type SiteFacts = {
  publicUrl: string;
  /** This install takes a first send with no account (POST /api/send). */
  openSend: boolean;
  /** This install has the connector on (MCP at /mcp). */
  connector: boolean;
  /** Demo mode: every page carries the banner. */
  demo: boolean;
};

const REPO = "https://github.com/Dayshift-Studio/yesdoc";

const STAGES: { name: string; who: string; what: string }[] = [
  { name: "Sent", who: "Dec 1", what: "Dana asks her assistant for a listing proposal and presses send. Sam gets one link." },
  { name: "Revised", who: "Dec 1", what: "Dana drops a price. The page tells Sam what changed since he last looked." },
  { name: "Signed", who: "Dec 2", what: "Sam signs with a one-time code. Both sides keep a sealed PDF of exactly what he picked." },
  { name: "Change order", who: "Dec 20", what: "Dana adds drone footage. The signed version stands until Sam signs the change." },
  { name: "Invoice", who: "Jan 4", what: "Dana bills against the signed total, on the same link." },
  { name: "Paid", who: "Jan 9", what: "Dana records the payment. The receipt is sealed like everything before it." },
];

/** The document the visitor can try. Every number in it is filled in again by site.js as answers change. */
function livingDocument(host: string): Html {
  return html`<div class="demo" data-demo data-stage="0">
    <div class="bar">
      <span class="lock" aria-hidden="true"></span>
      <span class="address">${host}/d/7Kq2vN8xTmR4cLw9Zb3HpA</span>
      <span class="same">The link never changes</span>
    </div>
    <div class="stagebox">
      <ol class="rail" aria-label="The life of this agreement">
        ${STAGES.map(
          (stage, i) => html`<li>
            <button type="button" data-go="${i}"${i === 0 ? html` aria-current="step"` : ""}>
              <span class="when">${stage.who}</span>
              <span class="name">${stage.name}</span>
              <span class="what">${stage.what}</span>
            </button>
          </li>`,
        )}
      </ol>
      <p class="now-what" data-what>${STAGES[0]!.what}</p>
      <article class="doc" aria-live="polite">
        <p class="from">Dana Okafor Realty</p>
        <h2 class="doc-title">Listing proposal: 12 Elm Street</h2>
        <p class="doc-meta">For Sam Rivera, <span data-status>not signed yet</span></p>

        <h3>Marketing</h3>
        <div class="lines">
          <div class="line photo">
            <span>Professional photography <em data-stages="1" hidden>changed, was $450.00</em></span>
            <span class="amount" data-n="photo">$450.00</span>
          </div>
          <p class="group">Package, pick one</p>
          <label class="line pick">
            <input type="radio" name="demo-package" value="standard" checked>
            <span>Standard listing package</span>
            <span class="amount">$0.00</span>
          </label>
          <label class="line pick">
            <input type="radio" name="demo-package" value="premium">
            <span>Premium package with video and a floor plan</span>
            <span class="amount">$1,200.00</span>
            <span class="note"><b>Sam’s assistant</b> Adds $1,200 before tax. Your house photographs well, so standard may be enough.</span>
          </label>
          <div class="line pick staging">
            <label><input type="checkbox" name="demo-staging"> <span>Staging</span> <em>optional</em></label>
            <span class="amount" data-n="staging">$600.00</span>
            <label class="rooms">How many rooms <input type="number" name="demo-rooms" min="1" max="6" value="2" inputmode="numeric"> <small>1 to 6, $300.00 each</small></label>
            <span class="note"><b>Sam’s assistant</b> Only the living room and main bedroom are empty, so two rooms covers it.</span>
          </div>
          <div class="line added" data-stages="3 4 5" hidden>
            <span>Drone footage of the lot <em data-stages="4 5" hidden>added Dec 20</em></span>
            <span class="amount">$250.00</span>
          </div>
        </div>
        <dl class="totals">
          <div><dt>Subtotal</dt><dd data-n="subtotal">$450.00</dd></div>
          <div><dt>GST (5%)</dt><dd data-n="tax">$22.50</dd></div>
          <div class="total"><dt>Total (CAD)</dt><dd data-n="total">$472.50</dd></div>
          <div class="proposed" data-stages="3" hidden><dt>Total with the change</dt><dd data-n="withDrone">$735.00</dd></div>
        </dl>

        <label class="ask">
          <input type="checkbox" name="demo-ack">
          <span>I understand the marketing costs are due whether or not the house sells.</span>
          <span class="note flagged"><b>Sam’s assistant</b> <i>Look at this</i> You owe this total even if the house never sells. Your last agent only charged on a sale, so this is new for you.</span>
        </label>

        <div class="doc-foot" data-stages="0 1">
          <p><strong data-left>1 thing left to answer.</strong> Then Sam sees this as a PDF, exactly as he will sign it, and gets a one-time code by email.</p>
          <button type="button" class="doc-button" data-go="2">Continue to sign</button>
        </div>
        <div class="signedby" data-stages="2 3 4 5" hidden>
          <p class="sig">Sam Rivera</p>
          <p>Signed Dec 2, 2026<span data-stages="4 5" hidden>, change signed Dec 20</span> <span class="file" data-stages="2 3" hidden>Sealed PDF, version 2</span><span class="file" data-stages="4 5" hidden>Sealed PDF, version 3</span></p>
        </div>
        <div class="billing" data-stages="4 5" hidden>
          <h3>Billing</h3>
          <div class="lines">
            <div class="line">
              <span>Invoice 1 <em data-stages="4" hidden>due Jan 15</em><em data-stages="5" hidden>paid Jan 9</em> <span class="file">Invoice PDF</span></span>
              <span class="amount" data-n="total">$472.50</span>
            </div>
            <div class="line" data-stages="5" hidden>
              <span>Payment recorded by Dana <span class="file">Receipt PDF</span></span>
              <span class="amount">−<span data-n="total">$472.50</span></span>
            </div>
          </div>
          <dl class="totals">
            <div class="total" data-stages="4" hidden><dt>Balance due</dt><dd data-n="total">$472.50</dd></div>
            <div class="total balance" data-stages="5" hidden><dt>Paid in full</dt><dd>$0.00</dd></div>
          </dl>
        </div>
        <div class="doc-foot" data-stages="3" hidden>
          <p><strong>Dana added one line on Dec 20.</strong> What Sam signed on Dec 2 stands until he signs the change.</p>
          <button type="button" class="doc-button" data-go="4">Sign the change</button>
        </div>
      </article>
    </div>
    <p class="demo-next">
      <span data-hint>This is a working copy. Answer as Sam, then follow the agreement through.</span>
      <button type="button" class="next" data-next>Next: Dana revises it</button>
    </p>
  </div>`;
}

function partsSection(): Html {
  return html`<section class="section parts" id="parts">
    <div class="wrap">
      <div class="lede">
        <h2>Everything you need from your client, asked right where it matters.</h2>
        <p>Wherever you need a decision, your client gets a clean place to give it: a box to tick, a package to pick, a number to change, a date to choose. The total follows along, the page counts what is left to answer, and what they sign is exactly what they picked.</p>
        <p>That ends the email that says “can you resend it with the premium package instead?”</p>
      </div>
      <div class="pairs">
        <div class="pair">
          <p class="said"><span>You say</span>“Make staging optional, and let Sam choose how many rooms, up to six.”</p>
          <div class="becomes">
            <span class="gets">Sam gets</span>
            <label><input type="checkbox" checked> Staging <em>optional</em></label>
            <label class="rooms">How many rooms <input type="number" min="1" max="6" value="2"></label>
          </div>
        </div>
        <div class="pair">
          <p class="said"><span>You say</span>“Ask if he wants an open house in the first week.”</p>
          <div class="becomes">
            <span class="gets">Sam gets</span>
            <p>An open house in week one?</p>
            <label><input type="radio" name="pair-open" checked> Yes, please</label>
            <label><input type="radio" name="pair-open"> No open house</label>
          </div>
        </div>
        <div class="pair">
          <p class="said"><span>You say</span>“I need to know what day he wants to list.”</p>
          <div class="becomes">
            <span class="gets">Sam gets</span>
            <label class="stack">What day should we list? <input type="date"></label>
          </div>
        </div>
      </div>
      <p class="aside">You describe it in plain words to the assistant you already use. It builds the page, and YesDoc checks it and adds up every total.</p>
    </div>
  </section>`;
}

function chatSection({ connector, publicUrl }: SiteFacts): Html {
  return html`<section class="section chat" id="assistant">
    <div class="wrap split">
      <div class="lede">
        <h2>Write it where you already work.</h2>
        <p>Ask Claude or ChatGPT for an agreement the way you would ask a colleague. The draft shows up in the chat as the real document, with every option your client will see, not as a description of one.</p>
        <p>Your assistant can propose. Only you can send. Nothing reaches a client until you have read it over and pressed the button.</p>
        ${
          connector
            ? html`<p class="address-line">Connector address <code>${publicUrl}/mcp</code></p>`
            : ""
        }
      </div>
      <div class="thread" role="img" aria-label="A chat where an assistant drafts a listing proposal and shows it as a document to review and send">
        <p class="bubble you">Write Sam Rivera a listing proposal for 12 Elm Street. Photography is $450. Let him choose the standard or premium package, and make staging optional.</p>
        <p class="bubble them">Here’s the proposal for Sam. He can pick his package and choose how many rooms to stage. Want anything changed before it goes out?</p>
        <div class="preview">
          <p class="from">Dana Okafor Realty</p>
          <p class="preview-title">Listing proposal: 12 Elm Street</p>
          <ul>
            <li><span>Professional photography</span><span>$450.00</span></li>
            <li><span>Standard listing package <i>one of Package</i></span><span>$0.00</span></li>
            <li><span>Premium package <i>one of Package</i></span><span>$1,200.00</span></li>
            <li><span>Staging <i>optional</i> <i>client sets 1 to 6</i></span><span>2 rooms at $300.00</span></li>
          </ul>
          <p class="preview-foot"><span>Total as it starts <b>$472.50</b></span><span class="fake-button">Review and send</span></p>
        </div>
      </div>
    </div>
  </section>`;
}

function notesSection(): Html {
  return html`<section class="section reader" id="reader">
    <div class="wrap split flip">
      <div class="margin" role="img" aria-label="An agreement with the reader's assistant's private notes beside three clauses">
        <div class="clause">
          <p>The listing runs for 180 days from the day you sign. It renews for a further 90 days unless you give written notice at least 30 days before it ends.</p>
          <p class="note flagged"><b>Your assistant</b> <i>Look at this</i> <span class="says">You start in Calgary on June 1 and wanted to be sold by then. This holds you until September, then renews itself. Ask for 90 days and no renewal.</span></p>
        </div>
        <div class="clause">
          <p>On a sale you pay a commission of 5% of the first $100,000 of the sale price and 3% of the balance, plus GST.</p>
          <p class="note"><b>Your assistant</b> <span class="says">At your $640,000 asking price that is $21,200 plus GST. The proposal from Hale Realty last week came to $17,900 for the same services.</span></p>
        </div>
        <div class="clause">
          <p>If the property sells within 90 days after this agreement ends to anyone who viewed it during the listing, the commission is still payable.</p>
          <p class="note flagged"><b>Your assistant</b> <i>Look at this</i> <span class="says">Your neighbours, the Lees, have already asked about buying. If they view it during the listing, you owe the full commission even if they buy after you leave. Ask to have them named as an exception.</span></p>
        </div>
      </div>
      <div class="lede">
        <h2>Your client sees what they are agreeing to, beside the part that asks for it.</h2>
        <p>People already paste contracts into a chatbot and ask what they mean. <strong class="wordmark">YesDoc</strong> gives that a proper place. The client’s own assistant reads the agreement and leaves plain notes next to the clauses and tick boxes that deserve a second look.</p>
        <p>The notes belong to the reader. The sender never sees them, and they are never part of what gets signed. A client who understands the agreement signs sooner and is not surprised by it later.</p>
      </div>
    </div>
  </section>`;
}

function compareSection(): Html {
  const rows: [string, string, string][] = [
    ["Changing an option", "Email back and forth, then a new PDF", "The client picks on the page and the total updates"],
    ["After signing", "A file in two inboxes", "The same link carries the change order, the invoice and the receipt"],
    ["Writing it", "A template you fill in by hand", "A sentence to the assistant you already use"],
    ["Reading it", "The client is on their own", "Their assistant leaves private notes beside the clauses"],
    ["Proof", "A signed PDF", "A sealed PDF of every version, which anyone can check in a browser"],
  ];
  return html`<section class="section compare" id="compare">
    <div class="wrap">
      <h2>If you are paying for a signature box on a PDF</h2>
      <table>
        <thead><tr><td></td><th scope="col">A PDF to sign</th><th scope="col">A YesDoc link</th></tr></thead>
        <tbody>
          ${rows.map(([what, pdf, link]) => html`<tr><th scope="row">${what}</th><td>${pdf}</td><td>${link}</td></tr>`)}
        </tbody>
      </table>
    </div>
  </section>`;
}

function agentsSection({ publicUrl, openSend, connector }: SiteFacts): Html {
  return html`<section class="section agents" id="agents">
    <div class="wrap split">
      <div class="lede">
        <h2>Agents can use it without being taught.</h2>
        <p>When someone asks their assistant to get an agreement signed, <strong class="wordmark">YesDoc</strong> is built to be the tool it picks up. Everything it needs to know is published here as plain text.</p>
        <ul class="links">
          <li><span>What it is and when to use it</span> <a href="/llms.txt">/llms.txt</a></li>
          <li><span>How to write, send and read a document</span> <a href="/agents.md">/agents.md</a></li>
          <li><span>The document format (JSON Schema, MIT)</span> <a href="/schema/v1.json">/schema/v1.json</a></li>
          <li><span>A full sample to start from</span> <a href="/sample.json">/sample.json</a></li>
          ${connector ? html`<li><span>The connector for a business, with a preview in the chat</span> <code>${publicUrl}/mcp</code></li>` : ""}
          <li><span>The connector for a client’s assistant: read an agreement and leave private notes, no key needed</span> <code>${publicUrl}/mcp/reader</code></li>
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

function proofSection(): Html {
  return html`<section class="section proof" id="proof">
    <div class="wrap three">
      <div>
        <h3>Sealed at every step</h3>
        <p>Each version that is signed, each change order, invoice and receipt gets its own tamper-evident PDF. Both sides keep a copy.</p>
      </div>
      <div>
        <h3>Check it yourself</h3>
        <p>Anyone can drop a sealed PDF on <a href="/check">the check page</a>. The check runs in your browser, so the file never leaves your computer.</p>
      </div>
      <div>
        <h3>Open where it counts</h3>
        <p>The document schema and its checker are MIT, and the rest of the source is public on <a href="${REPO}">GitHub</a>. Your agreements are not locked in a format only we can read.</p>
      </div>
    </div>
  </section>`;
}

function startSection({ publicUrl, openSend }: SiteFacts): Html {
  const prompt = `Read ${publicUrl}/llms.txt, then write a proposal for my client with yesdoc and send it. Ask me for anything you need first.`;
  return html`<section class="section start" id="start">
    <div class="wrap">
      <h2>Send your first one from the chat you already have open.</h2>
      ${
        openSend
          ? html`<p>No signup. Paste this into Claude, ChatGPT or whatever you use. You will get an email to confirm before your client hears anything.</p>
              <div class="prompt">
                <p data-prompt>${prompt}</p>
                <button type="button" data-copy>Copy the prompt</button>
              </div>
              <p class="or">Rather write it by hand? <a href="/business">Sign in</a>.</p>`
          : html`<p>Sign in, write a document, and send your client one link.</p>
              <p><a class="cta" href="/business">Sign in to send one</a></p>`
      }
    </div>
  </section>`;
}

export function sitePage(facts: SiteFacts): string {
  const host = new URL(facts.publicUrl).host;
  const description =
    "yesdoc turns an agreement into one link. Your client answers and signs on the page, with their own assistant's notes beside what they are agreeing to, and the same link carries the change order, the invoice and the receipt.";
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "yesdoc",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: facts.publicUrl,
    description,
    publisher: { "@type": "Organization", name: "Dayshift Studio" },
  };
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YesDoc: less back and forth, more yes</title>
<meta name="description" content="${description}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#ffe45c">
<meta property="og:type" content="website">
<meta property="og:title" content="YesDoc: less back and forth, more yes">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${facts.publicUrl}/">
<meta property="og:image" content="${facts.publicUrl}/static/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${facts.publicUrl}/">
<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/site.css">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
</head>
<body>
${
  facts.demo
    ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>`
    : ""
}
<a class="skip" href="#main">Skip to the page</a>
<div class="hero">
  <header class="top wrap">
    <a class="brand" href="/" aria-label="YesDoc home">YesDoc</a>
    <nav aria-label="Sections">
      <a href="#parts">For your business</a>
      <a href="#reader">For your client</a>
      <a href="#agents">For agents</a>
      <a class="signin" href="/business">Sign in</a>
    </nav>
  </header>
  <main id="main">
    <div class="wrap intro">
      <h1>Less back and forth. <span>More yes.</span></h1>
      <div class="pitch">
        <p><strong class="wordmark">YesDoc</strong> sends your client one link. Every choice you need from them is a clean control right where it matters, and their own assistant can explain what they are agreeing to beside it. After they sign, the same link carries the change order, the invoice and the receipt.</p>
        <p class="ctas">
          <a class="cta" href="#start">${facts.openSend ? "Send one from your assistant" : "Send your first one"}</a>
        </p>
      </div>
    </div>
    <div class="wrap">${livingDocument(host)}</div>
  </main>
</div>
${partsSection()}
${notesSection()}
${chatSection(facts)}
${compareSection()}
${agentsSection(facts)}
${proofSection()}
${startSection(facts)}
<footer class="foot">
  <div class="wrap">
    <p class="brand">YesDoc</p>
    <p>Made by <a href="https://dayshift.studio">Dayshift Studio</a>.</p>
    <nav aria-label="Footer">
      <a href="/business">Sign in</a>
      <a href="/check">Check a sealed PDF</a>
      <a href="/llms.txt">llms.txt</a>
      <a href="${REPO}">Source</a>
    </nav>
  </div>
</footer>
<script type="module" src="/static/site.js"></script>
</body>
</html>`.text;
}
