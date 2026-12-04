// A screen someone opens on their computer so the agent they are talking to,
// on a call or anywhere a link can't be clicked, can build an agreement in
// front of them: it shows a code to read out, then the live draft.

import { html, type Html } from "./html.ts";

/** A screen waiting for an agent, or showing the draft one put on it. */
export function screenPage(o: { token: string; code: string; draftId?: string; host: string; listens?: boolean }): Html {
  const spaced = `${o.code.slice(0, 3)} ${o.code.slice(3)}`;
  return html`<div class="screen" data-screen="${o.token}" data-draft="${o.draftId ?? ""}">
    <section class="screen-wait" ${o.draftId ? html`hidden` : ""}>
      <a class="brand" href="/" aria-label="YesDoc">YesDoc</a>
      <div class="screen-center">
        <p class="screen-say">Tell your agent:</p>
        <p class="screen-line">“Show it on my screen. The code is</p>
        <p class="screen-code" aria-label="Code ${o.code.split("").join(" ")}"><span class="screen-digits">${spaced}</span><span class="screen-quote">”</span></p>
        <p class="screen-how">Any AI or agent you talk to that has YesDoc connected, on the phone, by voice or in a chat. The agreement builds right here as you talk it through. Nothing is sent until you review it and press Send.</p>
        <p class="screen-wait-dot"><span class="live-dot" aria-hidden="true"></span> Waiting for your agent</p>
      </div>
      <p class="screen-foot">This code works for 30 minutes. ${o.host}/show</p>
    </section>
    <section class="screen-live studio-doc" ${o.draftId ? "" : html`hidden`}>
      <div class="studio-window">
        <div class="studio-bar">
          <span class="live"><span class="live-dot" aria-hidden="true"></span> Live</span>
          <span class="screen-by">Your agent is building this as you talk</span>
          <span class="studio-spacer"></span>
          ${o.listens ? html`<button type="button" class="screen-listen" id="screen-listen" aria-pressed="false" hidden><span class="screen-mic" aria-hidden="true"></span><span class="screen-listen-label">Listen to the call</span></button>` : ""}
          <a class="studio-address" id="screen-open" href="${o.draftId ? `/live/${o.draftId}` : "#"}" target="_blank" rel="noopener">Open on its own</a>
        </div>
        <iframe id="screen-frame" title="The agreement, live" src="${o.draftId ? `/live/${o.draftId}?framed=1` : "about:blank"}"></iframe>
        ${
          o.listens
            ? html`<div class="screen-heard" id="screen-heard" hidden aria-live="polite">
          <p class="screen-heard-words"></p>
          <p class="screen-heard-note">Heard by this computer's microphone and read only to sketch what's coming. Your words aren't kept.</p>
        </div>`
            : ""
        }
      </div>
    </section>
  </div>`;
}
