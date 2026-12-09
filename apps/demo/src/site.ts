// The front page: what yesdoc is, for a person deciding whether to use it.
// Its centrepiece is a working copy of a document that the visitor can answer
// and follow through every stage. The page is written from the install's own
// settings (the same facts as /llms.txt), so it only offers what this install
// will really do. Styles and script are /static/site.css and /static/site.js;
// with no script the document shows as it is first sent.

import { html, Html } from "./html.ts";

export type SiteFacts = {
  publicUrl: string;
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

const STAGES: { name: string; who: string; what: string }[] = [
  { name: "Sent", who: "Dec 1", what: "Dana asks her assistant for a listing proposal and presses send. Sam gets one link." },
  { name: "Revised", who: "Dec 1", what: "Sam asks for a lower price, right under the document. Dana makes the change in one tap, and the page shows Sam what moved." },
  { name: "Signed", who: "Dec 2", what: "Sam signs right on the page. His answers settle into ink, and both sides keep a sealed printout." },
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
            <span>Professional photography <em data-stages="1 2 3 4 5" hidden>was $450.00, changed Dec 1 after you asked</em></span>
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
            <span>Drone footage of the lot <em>added Dec 20</em></span>
            <span class="amount">$250.00</span>
            <span class="agree" data-stages="3" hidden><span>What you signed on Dec 2 stands until you agree to this line.</span> <button type="button" class="doc-button" data-go="4">Agree and sign</button></span>
            <span class="agreed" data-stages="4 5" hidden><span class="sig">Sam Rivera</span> agreed Dec 20, 2026</span>
            <span class="note" data-stages="3" hidden><b>Sam’s assistant</b> This is the aerial video you asked Dana about on Dec 18. With GST it adds $262.50. Nothing else in the agreement changes.</span>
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
          <span>I understand the marketing costs are due <mark class="hl amber">whether or not the house sells</mark><span class="pin amber">1</span>.</span>
          <span class="note flagged" data-stages="0 1"><b>Sam’s assistant · only Sam sees this</b> <span class="pin amber">1</span> You owe <strong>this total</strong> even if the house never sells. Your last agent only charged on a sale, so this is new for you.</span>
        </label>

        <div class="doc-foot" data-stages="0 1">
          <p><strong data-left>1 thing left to answer.</strong> You can change any answer until you sign. Signing happens right here, with a one-time code by email.</p>
          <button type="button" class="doc-button" data-go="2">Sign</button>
        </div>
        <div class="wish" data-stages="0">
          <p><strong>Want something different? Ask Dana.</strong></p>
          <p class="wish-words">“Could the photography be $400? That’s what you charged next door.”</p>
          <button type="button" class="wish-button" data-go="1">Ask</button>
          <span class="note"><b>Sam’s assistant</b> I wrote this out for Dana as one change: photography $400.00, was $450.00.</span>
        </div>
        <div class="signedby" data-stages="2 3 4 5" hidden>
          <p class="sig">Sam Rivera</p>
          <p>Signed Dec 2, 2026 <button type="button" class="file" data-file="sealed2" data-stages="2 3" hidden>Sealed PDF, version 2</button><button type="button" class="file" data-file="sealed3" data-stages="4 5" hidden>Sealed PDF, version 3</button></p>
        </div>
        <div class="billing" data-stages="4 5" hidden>
          <h3>Billing</h3>
          <div class="lines">
            <div class="line">
              <span>Invoice 1 <em data-stages="4" hidden>due Jan 15</em><em data-stages="5" hidden>paid Jan 9</em> <button type="button" class="file" data-file="invoice">Invoice PDF</button></span>
              <span class="amount" data-n="total">$472.50</span>
              <span class="note" data-stages="4" hidden><b>Sam’s assistant</b> This matches what you signed, drone footage included. It is due Jan 15, five days after your pay lands.</span>
            </div>
            <div class="line" data-stages="5" hidden>
              <span>Payment recorded by Dana <button type="button" class="file" data-file="receipt">Receipt PDF</button></span>
              <span class="amount">−<span data-n="total">$472.50</span></span>
            </div>
          </div>
          <dl class="totals">
            <div class="total" data-stages="4" hidden><dt>Balance due</dt><dd data-n="total">$472.50</dd></div>
            <div class="total balance" data-stages="5" hidden><dt>Paid in full</dt><dd>$0.00</dd></div>
          </dl>
        </div>
      </article>
    </div>
    <dialog class="sheet" data-sheet aria-label="Example PDF">
      <div class="paper" data-paper></div>
      <form method="dialog" class="sheet-foot"><span>The printout: a sealed PDF of this page, kept as the record.</span><button class="doc-button">Close</button></form>
    </dialog>
    <p class="demo-next">
      <span data-hint>This is a working copy. Answer as Sam, then follow the agreement through.</span>
      <button type="button" class="next" data-next>Next: Sam asks for a change</button>
    </p>
  </div>`;
}

/** The opening story: one wedding booking told twice. First the PDF way (a
 * pile of PDFs, emails, texts and e-sign notices), then a line slides across
 * and the same moments happen on one YesDoc link. It sits in a declarative
 * shadow root so its styles (/static/story.css) and the site's never meet;
 * /static/story.js plays it from the scroll position. Pictures are
 * /static/story-*.webp. */
function storySection(facts: SiteFacts): Html {
  const cta = facts.openSend
    ? html`<a class="cta" href="/try?example=photography-booking">Send yourself one</a>`
    : html`<a class="cta" href="/business">Sign in to send one</a>`;
  return html`<div class="story"><template shadowrootmode="open"><link rel="stylesheet" href="/static/story.css">
<section class="split" id="split" data-sc-act="pin" data-sc-span="14">
  <div class="sc-stage stage" data-sc-stage>
    <header class="bar"><a class="mark" href="/" aria-label="YesDoc home">YesDoc</a><a class="in" href="/business">Sign in</a></header>

    
    <div class="side back" aria-label="The old way">
      <img class="plate" data-plate="0" src="/static/storyleftplate.webp" alt="" data-sc-parallax="-1.2">
      <img class="plate dim" data-plate="1" src="/static/storyinbox.webp" alt="">
      <img class="plate dim" data-plate="2" src="/static/storyredline.webp" alt="">
      <img class="plate dim" data-plate="3" src="/static/storyscan.webp" alt="">
      <img class="fore" src="/static/storyleftfore.webp" alt="" data-sc-parallax="1.8">
      <div class="shade"></div>
      <div class="copy">
        <h1>Less back and forth.</h1>
        <div class="beat-copy">
          <p data-sc-cue="0 0.04 0 0.015">It starts with a PDF.</p>
          <p data-sc-cue="0.04 0.12">The question comes by email.</p>
          <p data-sc-cue="0.12 0.215">One price changes. Cancel it, fix the PDF, send it again.</p>
          <p data-sc-cue="0.215 0.275">Then chase the signature.</p>
          <p data-sc-cue="0.275 0.35">Signed. One more thing means another document.</p>
        </div>
      </div>
      <div class="float pdf-float">
        <span class="tag pdfname" id="file">Booking.pdf</span>
        <div class="stack"><div class="ghost" data-a="0.19"><div class="pdfbar"><span>Booking.pdf</span><span>Voided</span></div><div class="gpage"><b></b><i></i><i></i><i class="s"></i><i></i><i></i><i class="s"></i><i></i><i></i><i class="s"></i></div><em>VOID</em></div><article class="pdf" id="pdf" aria-label="A traditional PDF agreement">
          <div class="pdfbar"><span id="pdfbar">Booking.pdf</span><span>Page 1 of 6</span></div>
          <div class="envbar">Please review and sign <b>Sign here</b></div>
          <div class="page">
            <p class="pt">WEDDING PHOTOGRAPHY AGREEMENT</p>
            <p class="pp">This Agreement is made between Half Light Photo ("Photographer") and Alex Kim and Jordan Kim ("Client") for photography services on the Event Date set out in Schedule A.</p>
            <p class="ph">1. Coverage</p>
            <p class="pp">Client selects one package by initialling below:</p>
            <p class="pk"><span class="box"></span>Half day, 4 hours ............ $2,200 <span class="ini">____</span></p>
            <p class="pk full"><span class="box"></span>Full day, 8 hours ............ $3,800 <span class="ini">____</span></p>
            <p class="ph">2. Additional services</p>
            <p class="pk second">Second photographer ............ <span class="price" id="pprice">$600</span></p>
            <p class="pp">3. Cancellation. Client may cancel up to 60 days before the Event Date for a full refund of the deposit, see clause 9.4.</p>
            <p class="pk tot">Total due: <span id="ptotal">$__________</span></p>
            <div class="sigrow"><span class="sigline"><span class="sigink">Alex Kim</span></span><span class="flag">Sign</span></div>
            <p class="pp small">Client signature &nbsp;&nbsp;&nbsp;&nbsp; Date</p>
          </div>
          <div class="stamp">VOID</div>
          <div class="co">Change order #1<br><span>Add engagement session, $450</span></div>
        </article>
        <article class="pdf cosheet" id="cosheet" aria-hidden="true">
          <div class="pdfbar"><span>Engagement_Addendum.pdf</span><span>Page 1 of 2</span></div>
          <div class="envbar on">Please review and sign <b>Sign here</b></div>
          <div class="page">
            <p class="pt">ADDENDUM: ENGAGEMENT SESSION</p>
            <p class="pp">Amends the Wedding Photography Agreement dated February 15 between Half Light Photo and Alex Kim and Jordan Kim.</p>
            <p class="ph">1. Added services</p>
            <p class="pk add">Engagement session ............ $450</p>
            <p class="ph">2. Revised total</p>
            <p class="pk">$4,350 + $450 = $4,800</p>
            <p class="pp">All other terms of the Agreement remain unchanged.</p>
            <div class="sigrow"><span class="sigline"></span><span class="flag on">Sign</span></div>
            <p class="pp small">Client signature &nbsp;&nbsp;&nbsp;&nbsp; Date</p>
          </div>
        </article>
        </div>
      </div>
      <div class="hint" aria-hidden="true"><i></i>Scroll to watch one booking</div>
      <div class="pops" aria-hidden="true">
        <div class="pop mail" data-a="0.04" data-b="0.085"><div class="pt"><i></i><span>Mail</span><em>now</em></div><b>Alex Kim</b><p>Quick question: does the full day cover getting-ready photos?</p></div>
        <div class="pop out" data-a="0.065" data-b="0.1"><div class="pt"><i></i><span>Mail</span><em>now</em></div><b>Half Light Photo</b><p>Yes! I’ll be there at 10. Sending it over to sign.</p></div>
        <div class="pop sign" data-a="0.09" data-b="0.13"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Half Light Photo sent you Booking.pdf to sign</b></div>
        <div class="pop msg" data-a="0.12" data-b="0.17"><div class="pt"><i></i><span>Messages</span><em>now</em></div><b>Jordan Kim</b><p>Any chance we could do $550 for the second photographer?</p></div>
        <div class="pop void" data-a="0.165" data-b="0.2"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Voided: Booking.pdf</b><p>Canceled by the sender.</p></div>
        <div class="pop sign" data-a="0.195" data-b="0.225"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Half Light Photo sent you Booking-revised.pdf to sign</b></div>
        <div class="pop sign" data-a="0.22" data-b="0.252"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Reminder: Booking-revised.pdf is waiting for your signature</b></div>
        <div class="pop done" data-a="0.25" data-b="0.28"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Completed: Booking-revised.pdf</b><p>Everyone has signed.</p></div>
        <div class="pop mail" data-a="0.275" data-b="0.315"><div class="pt"><i></i><span>Mail</span><em>now</em></div><b>Alex Kim</b><p>One more thing: can we add the engagement session?</p></div>
        <div class="pop sign" data-a="0.305" data-b="0.35"><div class="pt"><i></i><span>eSign</span><em>now</em></div><b>Half Light Photo sent you Engagement_Addendum.pdf to sign</b></div>
      </div>
      <div class="chips" aria-hidden="true">
        <span class="chip" data-sc-cue="0 0.35 0.015 0.02">Booking.pdf</span>
        <span class="chip mail" data-sc-cue="0.065 0.35 0.015 0.02">Re: getting-ready photos?</span>
        <span class="chip env" data-sc-cue="0.085 0.35 0.015 0.02">Please sign: Wedding booking</span>
        <span class="chip mail" data-sc-cue="0.11 0.35 0.015 0.02">Re: Re: second photographer at $550?</span>
        <span class="chip void" data-sc-cue="0.16 0.35 0.015 0.02">Envelope voided: price changed</span>
        <span class="chip env" data-sc-cue="0.185 0.35 0.015 0.02">Please sign: Wedding booking (corrected)</span>
        <span class="chip mail" data-sc-cue="0.215 0.35 0.015 0.02">Reminder: 1 document is waiting for your signature</span>
        <span class="chip" data-sc-cue="0.25 0.35 0.015 0.02">Completed: Wedding_booking_corrected.pdf</span>
        <span class="chip env" data-sc-cue="0.28 0.35 0.015 0.02">Please sign: Change order #1</span>
      </div>
    </div>

    
    <div class="side yes">
      <img class="plate" src="/static/storyrightplate.webp" alt="" data-sc-parallax="-0.6">
      <img class="plate wideplate" src="/static/storycloseplate.webp" alt="">
      <div class="wash"></div>
      <div class="inner">
        <div class="copy">
          <h2 class="big" data-sc-cue="0.42">More yes.</h2>
          <div class="beat-copy yb">
            <p data-sc-cue="0.43 0.5 0.02 0.015">Same booking. One link.</p>
            <p data-sc-cue="0.5 0.555">Questions stay on the line they’re about.</p>
            <p data-sc-cue="0.555 0.64">Approve the price beside the price.</p>
            <p data-sc-cue="0.64 0.705">They sign on the page.</p>
            <p data-sc-cue="0.705 0.85">Changes after signing land on the same agreement.</p>
          </div>
          
        </div>
        <div class="float yes-float"><div class="cursor" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.3L16 20l-3 1.4-3.6-7.3L4 18.5z"/></svg><span class="who"></span></div>
        <span class="tag link">yesdoc.app/d/<b>kim-wedding</b></span>
        <div class="doc-wrap">
          <article class="doc" id="doc" aria-label="Example agreement">
            <header>Half Light Photo <span>Booking</span></header>
            <div class="body">
              <h3>Wedding photography booking</h3>
              <p class="for">for Alex and Jordan Kim</p>
              <div class="lbl">Coverage</div>
              <div class="row" data-on="1"><span><i class="tick"></i>Half day, 4 hours</span><span class="amt">$2,200</span></div>
              <div class="row full" data-on="2"><span><i class="tick"></i>Full day, 8 hours</span><span class="amt">$3,800</span><span class="mn"><p class="nt ask" data-a="1" data-b="4"><q>Alex</q> Does the full day cover getting-ready photos?</p><p class="nt re" data-a="2" data-b="4"><q>Half Light</q> Yes! I’ll be there at 10.</p><p class="nt ok" data-a="4">Getting-ready from 10am</p></span></div>
              <div class="lbl">Extras</div>
              <div class="row box was" data-on="1"><span><i class="tick"></i>Second photographer</span><span class="amt"><span class="new">$550 </span><span class="old">$600</span></span><span class="mn"><p class="nt ask" data-a="4" data-b="5"><q>Jordan</q> Any chance we could do $550? <u>Accept $550</u></p><p class="nt ok" data-a="5">$550 accepted</p></span></div>
              <div class="added"><div class="row box on"><span><i class="tick"></i><span>Engagement session</span></span><span class="amt">$450</span><span class="mn"><p class="nt ask" data-a="7" data-b="8"><q>Alex</q> Can we add the engagement session? <u>Approve $450</u></p><p class="nt ask" data-a="8" data-b="9">Alex approved <u>Countersign</u></p><p class="nt ok" data-a="9">Agreed by both, Mar 3</p></span></div></div>
              <p class="terms">Saturday, June 12, 2027. Cancel up to 60 days before for a full refund of the deposit.</p>
              <div class="total"><span>Total</span><span><span class="t-old">$4,400</span><span class="t-new">Pick a coverage</span></span></div>
              <div class="sign"><div class="line"><span class="ink">Alex Kim</span></div><button type="button" tabindex="-1"><span class="b1">Sign</span><span class="b2">Signed Feb 15</span></button><span class="mn"><p class="nt ok" data-a="6">Signed by Alex, Feb 15</p></span></div>
              <div class="next"><span>Next: deposit, due Mar 1</span><b>$1,200</b></div>
            </div>
          </article>
        </div>
        </div>
        <div class="closing" data-sc-cue="0.8 1.01 0.03 0">
          <p>Send it from here, or from any AI or agent you already use. The same link carries the change orders, the invoice and what's due next.</p>
          ${cta}<a class="alt" href="#start">Start with your AI</a>
        </div>
      </div>
    </div>

    
    <div class="divider" aria-hidden="true">
    </div>
  </div>
</section>
</template></div>`;
}

/** The hero: the same card Claude and ChatGPT draw, run here with a sample booking (tour.ts). */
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

function partsSection(): Html {
  return html`<section class="section parts" id="parts">
    <div class="wrap">
      <div class="lede">
        <h2>Everything you need from your client, asked right where it matters.</h2>
        <p>Wherever you need a decision, your client gets a clean place to give it: a box to tick, a package to pick, a number to change, a date to choose. Packages sit side by side, a follow-up question shows up only when it applies, and payment dates work themselves out from the answers. The total follows along, the page counts what is left to answer, and what they sign is exactly what they picked. They sign on the same page, with no separate PDF to open first.</p>
        <p>That ends the email that says “can you resend it with the premium package instead?”</p>
      </div>
      <div class="pairs">
        <div class="pair">
          <p class="said"><span>You say</span>“Make the heated floor optional, and let Priya choose how many square feet, up to 120.”</p>
          <div class="becomes">
            <span class="gets">Priya gets</span>
            <label><input type="checkbox" checked> Heated floor <em>optional</em></label>
            <label class="rooms">How many square feet <input type="number" min="20" max="120" value="60"></label>
          </div>
        </div>
        <div class="pair">
          <p class="said"><span>You say</span>“Show her the two cabinet options side by side so she can compare.”</p>
          <div class="becomes">
            <span class="gets">Priya gets</span>
            <div class="cards">
              <label class="card"><span class="card-name"><input type="radio" name="pair-cabinets" checked> Reface the cabinets</span><b>$6,400.00</b><small>New doors and drawer fronts</small><small>Soft-close hinges</small><small>Done in 2 weeks</small></label>
              <label class="card"><span class="card-name"><input type="radio" name="pair-cabinets"> New cabinets</span><b>$14,900.00</b><small>Built to fit the room</small><small>Full-height pantry</small><small>Done in 5 weeks</small></label>
            </div>
          </div>
        </div>
        <div class="pair">
          <p class="said"><span>You say</span>“Ask if she wants the old cabinets hauled away. If she’s keeping them, ask where to leave them.”</p>
          <div class="becomes">
            <span class="gets">Priya gets</span>
            <p>Haul away the old cabinets?</p>
            <label><input type="radio" name="pair-open" checked> Yes, take them</label>
            <label><input type="radio" name="pair-open" data-shows> No, I’m keeping them</label>
            <label class="stack shown">Where should we leave them? <input type="text" placeholder="Garage, basement, side of the house"></label>
          </div>
        </div>
        <div class="pair">
          <p class="said"><span>You say</span>“30% down when she signs. The balance is due the day we finish, three weeks after we start.”</p>
          <div class="becomes">
            <span class="gets">Priya gets</span>
            <label class="stack">What day can we start? <input type="date" data-start></label>
            <ol class="schedule">
              <li><span>Deposit <small>On signing</small></span><b>$5,580.00 <small>30%</small></b></li>
              <li><span>Balance <small data-finish>21 days after the day you give</small></span><b>$13,020.00</b></li>
            </ol>
            <p class="after">Once she signs, the same page follows it: <b>Next:</b> Deposit, $5,580.00, due today.</p>
          </div>
        </div>
      </div>
      <p class="aside">You describe it in plain words to the assistant you already use. It builds the page, and YesDoc checks it and adds up every total.</p>
    </div>
  </section>`;
}

function chatSection({ connector, publicUrl, connectorUrl = publicUrl }: SiteFacts): Html {
  return html`<section class="section chat" id="assistant">
    <div class="wrap split">
      <div class="lede">
        <h2>You write it in your chat. They answer it in theirs.</h2>
        <p>Ask the AI you already use for an agreement, the way you would ask a colleague. The draft shows up in the chat as the real document, with every option your client will see, and you can try their choices before it goes.</p>
        <p>Your assistant drafts it, and you send it. The email they get has a button to open it with their own AI, or they can answer it on the page.</p>
        ${
          connector
            ? html`<p class="address-line">Connector address <code>${connectorUrl}/mcp</code></p>`
            : ""
        }
      </div>
      <div class="thread" role="img" aria-label="A chat where an assistant drafts a website proposal and shows it as a document to review and send">
        <p class="bubble you">Write Northside Dental a proposal for their new website. $4,800 for the design and build. Let them choose a care plan or none, and make the photo shoot optional.</p>
        <p class="bubble them">Here’s the proposal for Northside Dental. They can pick a care plan and add the photo shoot if they want it. Want anything changed before it goes out?</p>
        <div class="preview">
          <p class="from">Maya Chen Design</p>
          <p class="preview-title">Website proposal: Northside Dental</p>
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

function lifeSection(host: string): Html {
  return html`<section class="section life" id="after">
    <div class="wrap">
      <div class="lede">
        <h2>Signing is the middle, not the end.</h2>
        <p>Follow one agreement from the day it's sent to the day it's paid. The link never changes, nothing is erased, and each change is signed where it sits.</p>
      </div>
      ${livingDocument(host)}
    </div>
  </section>`;
}

function compareSection(): Html {
  const rows: [string, string, string][] = [
    ["Changing an option", "Email back and forth, then a new PDF", "The client picks on the page and the total updates"],
    ["Asking for a change", "A phone call, then you retype the contract", "They ask on the page, and you make the change in one tap"],
    ["Payment dates", "Typed in by hand, and wrong when the date moves", "Worked out from the total and the date they give"],
    ["Signing", "Open a PDF and hunt for the boxes", "Sign on the page they just answered, and the answers settle into ink"],
    ["After signing", "A file in two inboxes", "The same link carries the change order, the invoice and the receipt, and says what is due next"],
    ["Where it happens", "A website they have never used", "Inside whatever AI they already use, or on one page"],
    ["Your own forms", "Drag boxes onto every page", "Drop in the PDF and the places are found for each signer"],
    ["Writing it", "A template you fill in by hand", "A sentence to the assistant you already use"],
    ["Reading it", "The client is on their own", "Their assistant leaves private notes beside the clauses"],
    ["Proof", "A signed PDF", "A sealed printout of every version, which anyone can check in a browser"],
  ];
  return html`<section class="section compare" id="compare">
    <div class="wrap">
      <h2>More than a signature box on a PDF.</h2>
      <table>
        <thead><tr><td></td><th scope="col">A PDF to sign</th><th scope="col">A YesDoc link</th></tr></thead>
        <tbody>
          ${rows.map(([what, pdf, link]) => html`<tr><th scope="row">${what}</th><td>${pdf}</td><td>${link}</td></tr>`)}
        </tbody>
      </table>
    </div>
  </section>`;
}

function agentsSection({ publicUrl, connectorUrl = publicUrl, openSend, connector }: SiteFacts): Html {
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

function proofSection(): Html {
  return html`<section class="section proof" id="proof">
    <div class="wrap three">
      <div>
        <h3>A PDF for your records</h3>
        <p>Each signed agreement or change order, invoice and receipt has a tamper-evident PDF both sides can download. <a href="/trust">See what the signing record contains</a>.</p>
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

export function sitePage(facts: SiteFacts): string {
  const host = new URL(facts.publicUrl).host;
  const description =
    "Send a proposal, quote or booking your client can customize and sign on one link. Both sides keep a sealed PDF, and the same link tracks changes and invoices.";
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "YesDoc",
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
<title>YesDoc · Quotes, proposals and bookings your clients can sign</title>
<meta name="description" content="${description}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website">
<meta property="og:title" content="YesDoc · Quotes, proposals and bookings your clients can sign">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${facts.publicUrl}/">
<meta property="og:image" content="${facts.publicUrl}/static/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${facts.publicUrl}/">
<link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/site.css">
<link rel="preload" href="/static/story.css" as="style">
<script type="application/ld+json">${new Html(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
</head>
<body>
${
  facts.demo
    ? html`<p class="demo-banner" role="note"><strong>Demo mode.</strong> Codes are shown on screen instead of being emailed, so a signature made here carries no proof of who signed.</p>`
    : ""
}
<a class="skip" href="#main">Skip to the page</a>
<main id="main">
${storySection(facts)}
  <section class="section try" id="try">
    <div class="wrap">
      <h2>Try the same booking.</h2>
      <p class="lede">Pick your coverage, see the total and sign it, right here.</p>
      ${tourSection(host)}
    </div>
  </section>
${chatSection(facts)}
${partsSection()}
${notesSection()}
${formsSection()}
${lifeSection(host)}
${compareSection()}
${agentsSection(facts)}
${proofSection()}
${startSection(facts)}
</main>
<footer class="foot">
  <div class="wrap">
    <p class="brand">YesDoc</p>
    <p>Made by <a href="https://dayshift.studio">Dayshift Studio</a>.</p>
    <nav aria-label="Footer">
      <a href="/guides">Guides</a>
      <a href="/business">Sign in</a>
      <a href="/trust">Signing records</a>
      <a href="/check">Check a sealed PDF</a>
      <a href="/llms.txt">llms.txt</a>
      <a href="${REPO}">Source</a>
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      <a href="/support">Support</a>
    </nav>
  </div>
</footer>
<script src="/static/story.js" defer></script>
<script type="module" src="/static/site.js"></script>
</body>
</html>`.text;
}
