// A fictional conversation. The cards share the hero's priced fixtures and
// letterhead, without mounting a live signing iframe or connecting an account.
import { LETTER_ART } from "./document-card.ts";
import { homeExamples } from "./home-examples.ts";
import { html, Html } from "./html.ts";
import { siteAsset } from "./navigation.ts";

export function reviewSteps() {
  return html`<p class="lead">Paste a YesDoc link into your AI. It can spot details you missed and help you ask for changes before you sign.</p>
    <div class="reviewSteps" role="group" aria-label="Jump to a step in Erin’s demo" hidden>
      ${[
        ["Erin’s AI spots a problem", "Review"],
        ["Erin approves the request", "Request"],
        ["Her AI checks the new quote", "Revision"],
      ].map(([title, short], i) => html`<button type="button" aria-controls="reviewChat">
        <b aria-hidden="true">${i + 1}</b><span>${title}</span><span>${short}</span>
      </button>`)}
    </div>`;
}

const art = new Html(LETTER_ART);
const appName = html`<div class="reviewApp"><img src="${siteAsset("icon.svg")}" alt="" width="18" height="18">YesDoc</div>`;

export function reviewChat() {
  const fence = homeExamples().cases.find(item => item.slug === "fence")!;
  const original = fence.choices.plus1!;
  const revised = fence.choices.plus1wide!;
  const price = (amount: number) => "$" + amount.toLocaleString("en-CA", { minimumFractionDigits: 2 });
  function quote(change: boolean) {
    const sample = change ? revised : original;
    const lines = sample.view.parts.find(part => part.kind === "lines")!;
    return html`${appName}
      <div class="reviewPaper">
        <div class="reviewHead">${art}
          <div><strong>${fence.company}</strong><h3>Backyard fence</h3>For ${fence.client}</div>
          <small>${change ? "Revision 2" : "For review"}</small>
        </div>
        ${change ? html`<div class="reviewDiff"><strong>What changed since revision 1</strong>
          <p>Matching gate changed from 36 inches to 48 inches.</p>
          <p>Gate price changed from ${price(original.amount - fence.choices.plus0!.amount)} to ${price(revised.amount - fence.choices.plus0!.amount)}.</p>
        </div>` : ""}
        ${lines.items.filter(row => row.on).map(row => html`<div class="reviewLine"><span>${row.text}</span><span>${row.amount}</span></div>`)}
        <div class="reviewTotal"><strong>Total · CAD</strong><b>${price(sample.amount)}</b></div>
        <div class="reviewFoot">
          <p>Review and sign on YesDoc. You’ll verify your email there.</p>
          <div aria-hidden="true"><span>Suggest a change</span><span>Continue to sign</span></div>
        </div>
      </div>`;
  }
  return html`<div class="reviewStage">
    <section id="reviewChat" aria-label="Erin’s chat demo">
      <div class="reviewBar">
        <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" aria-hidden="true"><path d="M21 11.8a9 9 0 0 1-13.4 7.9L3 21l1.3-4.7A9 9 0 1 1 21 11.8Z"/></svg>
        <strong>Erin’s chat</strong><span>Demo</span>
        <div hidden>
          <button type="button" data-play>Play</button>
          <button type="button" data-replay aria-label="Replay demo"><svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="1.8" aria-hidden="true"><path d="M3 5v6h6M3.5 11a8.5 8.5 0 1 1 2.1 7"/></svg></button>
        </div>
      </div>
      <div class="reviewProgress" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="reviewWindow">
        <div class="reviewHistory"><div class="reviewThread">
          <p class="erin" data-at="0.18">Hey, here’s the quote from the fencing company.<br><u>yesdoc.app/d/…</u></p>
          <p class="agent fetching" data-at="1.55" hidden>Pulling up the quote…</p>
          <div data-at="3.4">${quote(false)}</div>
          <div class="agent" data-at="5.15">Your 42-inch mower won’t fit through the <strong>36-inch gate.</strong>
            <p data-at="6.35">Want me to ask Meridian for a quote on a 48-inch gate?</p>
          </div>
          <p class="erin" data-at="8.73">Yep.</p>
          <div data-at="9.55">${appName}
            <div class="reviewPaper">
              <div class="reviewHead">${art}<div><strong>To ${fence.company}</strong><h3>Change request</h3>Backyard fence</div></div>
              <div class="gateDiff"><span>Current gate<b>36 inches</b></span><span aria-hidden="true">→</span><span>Requested gate<b>48 inches</b></span></div>
              <p>Could you update the quote for a 48-inch gate?</p>
              <div class="reviewSend">
                <button type="button" aria-label="Approve and send the sample request" disabled>Approve &amp; send</button>
                <span role="status" hidden>✓ Sent to Meridian</span>
                <svg viewBox="0 0 27 32" width="27" height="32" aria-hidden="true"><path d="M2 2 24 17 14 18 19 28 14 30 9 20 2 26Z" stroke-linejoin="round" fill="#17181b" stroke="white" stroke-width="2"/></svg>
              </div>
            </div>
          </div>
          <div class="reviewLater" data-at="18">Later that day</div>
          <p class="agent" data-at="18.48">Hey, Meridian updated the quote. Here it is.</p>
          <div data-at="20.58">${quote(true)}</div>
          <p class="agent" data-at="22.85">The wider gate adds $${revised.amount - original.amount} and gives your mower <strong>6 inches to spare.</strong></p>
        </div></div>
      </div>
    </section>
  </div>`;
}
