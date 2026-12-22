import { maskEmail, pendingSignerAsk, readyToSign, stillToSign, type Doc, type DocState, type ShownDoc } from "@yesdoc/core";
import { html, paragraphs } from "./html.ts";
import { anchorsOf } from "./notes.ts";
import type { RequestFields } from "./request-proof.ts";

/** Said to the asker when the business was not reached: the request is kept, but someone has to tell them. */
export const notTold = (from: string) => `We couldn’t confirm an email to ${from}. Let them know directly. Your request is already on the agreement.`;

export function requestPanel(o: {
  doc: Doc; state: DocState; shown: ShownDoc; verified?: string; preferred?: string; error?: string;
  prefill?: { about: string; text: string }; expired: boolean;
  /** Requests whose email to the business was not confirmed. */
  untold?: number[];
}) {
  const { doc, state } = o;
  const signed = state.status === "signed";
  const signers = signed ? doc.signers : stillToSign(doc.signers, state.version);
  const ready = signed ? signers : readyToSign(doc.signers, state.version);
  const available = signers.filter((s) => !pendingSignerAsk(state, s.id));
  const current = signers.find((s) => s.id === o.preferred) ?? signers.find((s) => s.id === o.verified)
    ?? (signers.length === 1 ? signers[0] : undefined);
  const mine = current && current.id === o.verified;
  const pending = current && pendingSignerAsk(state, current.id);
  const paused = Boolean(pending) || (ready.length > 0 && ready.every((s) => pendingSignerAsk(state, s.id)));
  const previous = mine ? state.asks.findLast((a) => a.signerId === current.id) : undefined;
  const path = `/d/${doc.id}`;
  const visible = new Map(o.shown.parts.filter((p) => !p.hidden).map((p) => [p.id, p]));
  const anchors = anchorsOf(doc).filter((a) => {
    const part = visible.get(a.partId);
    if (!part || a.kind === "heading") return false;
    if (state.status !== "open" && a.kind === "line" && part.kind === "lines")
      return part.lines.some((line) => line.id === a.id);
    return true;
  });
  const decision = previous?.answered;
  const last = decision && ("rev" in decision ? decision.rev : previous?.rev) === state.rev ? decision : undefined;
  const others = signers.filter((s) => s.id !== current?.id);
  const otherLinks = others.length ? html`<p class="hint">Other signers · ${others.map((s) =>
    html`<a href="${path}?as=${encodeURIComponent(s.id)}#asks">${s.name}</a> `)}</p>` : "";
  const body = html`<section class="request-panel" id="asks" aria-label="Change request">
    ${o.error ? html`<p role="alert" class="notice error">${o.error}</p>` : ""}
    ${pending ? html`<div class="request-wait">
      <strong role="status">Waiting for an update</strong>
      ${mine && o.untold?.includes(pending.r) ? html`<p class="notice error" role="alert">${notTold(doc.from.name)}</p>` : ""}
      <p>${mine ? (o.untold?.includes(pending.r) ? "" : `${doc.from.name} can review your request now.`) : `${current!.name} has a request with ${doc.from.name}.`}
        ${signed ? "Your signed agreement still stands." : "The terms are unchanged."}</p>
      ${mine ? html`<blockquote>${paragraphs(pending.text)}</blockquote>` : ""}
      <form method="post" action="${path}/request">
        <input type="hidden" name="rev" value="${state.rev}">
        <input type="hidden" name="signer" value="${current!.id}">
        <input type="hidden" name="withdraw" value="${pending.r}">
        <button class="quiet">${mine ? "Withdraw request" : "Verify to withdraw request"}</button>
      </form>
      ${otherLinks}
    </div>` : html`
      ${last?.how === "replied" || last?.how === "declined" ? html`<div class="request-answer" role="status"><strong>${doc.from.name} ${last.how === "declined" ? "declined the change." : "responded."} The terms are unchanged.</strong>
        ${paragraphs(last.note)}</div>` : ""}
      ${last && "rev" in last && !signed ? html`<p class="request-answer" role="status">${last.how === "superseded"
        ? "A newer version replaced your request. Check the terms before signing."
        : last.how === "proposed" ? "The sender proposed a change order. Review it before you sign."
        : "The sender updated the agreement. Review the revised terms before signing."}</p>` : ""}
      ${last?.how === "withdrawn" ? html`<p class="hint" role="status">Request withdrawn. The terms are unchanged.</p>` : ""}
      ${!current && signers.length !== available.length ? html`<div class="request-wait"><strong>Waiting for an update</strong>
        <p>Choose your name to review a pending request or continue.</p>${otherLinks}</div>` : ""}
      ${available.length && (!o.expired || signed) ? html`<details class="ask-new" ${o.prefill || o.error ? html`open` : ""}>
        <summary>Request a change</summary>
        <form method="post" action="${path}/request">
          <input type="hidden" name="rev" value="${state.rev}">
          ${current ? html`<input type="hidden" name="signer" value="${current.id}">` :
            html`<label class="field"><span>Your name</span><select name="signer" required>
              <option value="">Choose a signer</option>
              ${available.map((s) => html`<option value="${s.id}">${s.name} · ${maskEmail(s.email)}</option>`)}
            </select></label>`}
          <label class="field"><span>What needs to change?</span>
            <select name="about"><option value="">The whole agreement</option>
              ${anchors.map((a) => html`<option value="${a.id}" ${a.id === o.prefill?.about ? html`selected` : ""}>${a.kind === "line" ? "· " : ""}${a.label}</option>`)}
            </select></label>
          <label class="field"><span>Describe all changes in one request</span>
            <textarea name="text" rows="3" maxlength="2000" required placeholder="Include the current wording and what you’d like instead." ${o.prefill ? html`autofocus` : ""}>${o.prefill?.text ?? ""}</textarea></label>
          <p class="hint">${signed ? "Your signed agreement stays in place until everyone signs a change order." : "Signing pauses for you until the sender responds or you withdraw."}
            ${mine ? "" : "Confirm your email before sending."}</p>
          <button>${mine ? "Send request" : "Send verification code"}</button>
          ${current && signers.length > 1 ? html`<p class="hint">Requesting as ${current.name}</p>${otherLinks}` : ""}
        </form>
      </details>` : ""}
    `}
  </section>`;
  return { paused, body };
}

export function confirmRequest(o: {
  doc: Doc; fields: RequestFields; to: string; challenge: string; demoCode?: string; error?: string;
}) {
  const { doc, fields } = o;
  const label = anchorsOf(doc).find((a) => a.id === fields.about)?.label;
  return html`<article class="card narrow request-confirm">
    <h1>${fields.withdraw ? "Withdraw your request" : "Review your request"}</h1>
    <p>${doc.title}${label ? ` · ${label}` : ""}</p>
    ${fields.withdraw ? html`<p>The terms will stay the same.</p>` : html`<blockquote>${paragraphs(fields.text)}</blockquote>`}
    <p>Enter the verification code sent to <strong>${o.to}</strong>. It expires in 10 minutes.</p>
    ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
    ${o.demoCode ? html`<p>Demo code <strong class="code">${o.demoCode}</strong></p>` : ""}
    <form method="post" action="/d/${doc.id}/request">
      ${Object.entries(fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
      <input type="hidden" name="challenge" value="${o.challenge}">
      <label class="field"><span>Verification code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus required maxlength="6" pattern="[0-9]{6}"></label>
      <div class="actions"><button>${fields.withdraw ? "Withdraw request" : "Send request"}</button>
        <a href="/d/${doc.id}?as=${encodeURIComponent(fields.signer)}#asks">Back to agreement</a></div>
      <p class="hint">This does not sign anything.</p>
    </form>
  </article>`;
}
