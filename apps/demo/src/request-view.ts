import { maskEmail, pendingSignerAsk, readyToSign, stillToSign, type Doc, type DocState, type ShownDoc } from "@yesdoc/core";
import { html, paragraphs } from "./html.ts";
import { anchorsOf } from "./notes.ts";
import type { CodePrompt, RequestFields } from "./request-proof.ts";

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
  const whoAsks = current ? html`<input type="hidden" name="signer" value="${current.id}">` :
    html`<label class="field"><span>Your name</span><select name="signer" required>
      <option value="">Choose a signer</option>
      ${available.map((s) => html`<option value="${s.id}">${s.name} · ${maskEmail(s.email)}</option>`)}
    </select></label>`;
  const body = html`<section class="request-panel" id="asks" aria-label="Change request">
    ${o.error ? html`<p role="alert" class="notice error">${o.error}</p>` : ""}
    ${pending ? html`<div class="request-wait">
      <strong role="status">${!pending.declines ? "Waiting for an update" : mine ? "You declined this" : `${current!.name} declined this`}</strong>
      ${mine && o.untold?.includes(pending.r) ? html`<p class="notice error" role="alert">${notTold(doc.from.name)}</p>` : ""}
      ${pending.declines ? (mine && !o.untold?.includes(pending.r) ? html`<p>${doc.from.name} has been told.${state.signed ? " Your signed agreement still stands." : ""}</p>` : "") : html`<p>${mine ? (o.untold?.includes(pending.r) ? "" : `${doc.from.name} can review your request now.`) : `${current!.name} has a request with ${doc.from.name}.`}
        ${signed ? "Your signed agreement still stands." : "The terms are unchanged."}</p>`}
      ${mine ? html`<blockquote>${paragraphs(pending.text)}</blockquote>` : ""}
      <form method="post" action="${path}/request">
        <input type="hidden" name="rev" value="${state.rev}">
        <input type="hidden" name="signer" value="${current!.id}">
        <input type="hidden" name="withdraw" value="${pending.r}">
        <button class="quiet">${mine ? (pending.declines ? "Change my mind" : "Withdraw request") : pending.declines ? "Verify to change your mind" : "Verify to withdraw request"}</button>
      </form>
      ${otherLinks}
    </div>` : html`
      ${last?.how === "replied" || last?.how === "declined" ? html`<div class="request-answer" role="status"><strong>${doc.from.name} ${last.how === "declined" ? "declined the change." : "responded."} The terms are unchanged.</strong>
        ${paragraphs(last.note)}</div>` : ""}
      ${last && "rev" in last && !signed ? html`<p class="request-answer" role="status">${last.how === "superseded"
        ? "A newer version replaced your request. Check the terms before signing."
        : last.how === "proposed" ? "The sender proposed a change order. Review it before you sign."
        : "The sender updated the agreement. Review the revised terms before signing."}</p>` : ""}
      ${last?.how === "withdrawn" ? html`<p class="hint" role="status">${previous?.declines ? "You’re back in. You can sign when you’re ready." : "Request withdrawn. The terms are unchanged."}</p>` : ""}
      ${!current && signers.length !== available.length ? html`<div class="request-wait"><strong>Waiting for an update</strong>
        <p>Choose your name to review a pending request or continue.</p>${otherLinks}</div>` : ""}
      ${available.length && (!o.expired || signed) ? html`<details class="ask-new" ${o.prefill || o.error ? html`open` : ""}>
        <summary>Request a change</summary>
        <form method="post" action="${path}/request">
          <input type="hidden" name="rev" value="${state.rev}">
          ${whoAsks}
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
      ${available.length && !o.expired && !signed ? html`<details class="ask-new">
        <summary>Decline</summary>
        <form method="post" action="${path}/request">
          <input type="hidden" name="rev" value="${state.rev}">
          <input type="hidden" name="declines" value="1">
          ${whoAsks}
          <label class="field"><span>Reason (optional)</span>
            <textarea name="text" rows="2" maxlength="2000"></textarea></label>
          <p class="hint">${doc.from.name} will be told you’re not going ahead${state.signed ? " with this change. Your signed agreement stands" : ""}. You can change your mind later.
            ${mine ? "" : "Confirm your email first."}</p>
          <button class="quiet">${mine ? "Decline" : "Send verification code"}</button>
          ${current && signers.length > 1 ? html`<p class="hint">Declining as ${current.name}</p>${otherLinks}` : ""}
        </form>
      </details>` : ""}
    `}
  </section>`;
  return { paused, body };
}

/** Keep the action first for Enter. Resending also works without JavaScript. */
export function codeControls(proof: CodePrompt, action: string, back: string) {
  return html`<input type="hidden" name="challenge" value="${proof.challenge}">
    ${proof.error ? html`<p class="notice error" role="alert" id="code-error">${proof.error}</p>` : ""}
    ${proof.demoCode ? html`<p>Demo code <strong class="code">${proof.demoCode}</strong></p>` : ""}
    ${proof.challenge ? html`<label class="field"><span>Verification code</span>
      <input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus required maxlength="6" pattern="[0-9]{6}"
        aria-describedby="code-hint${proof.error ? " code-error" : ""}"></label>
      <p id="code-hint" class="hint">Sent to <strong>${proof.to}</strong>. Codes last 10 minutes.</p>` : ""}
    <div class="actions code-controls">
      ${proof.challenge ? html`<button>${action}</button>` : ""}
      <button class="${proof.challenge ? "link" : ""}" type="submit" name="resend" value="1" formnovalidate>Send a new code</button>
    </div>
    <a class="code-back" href="${back}">Back to agreement</a>`;
}

export function confirmRequest(o: {
  doc: Doc; fields: RequestFields; proof: CodePrompt;
}) {
  const { doc, fields } = o;
  const label = anchorsOf(doc).find((a) => a.id === fields.about)?.label;
  return html`<article class="card narrow request-confirm">
    <h1>${fields.declines ? (fields.withdraw ? "Change your mind" : "Decline this agreement") : fields.withdraw ? "Withdraw your request" : "Review your request"}</h1>
    <p>${doc.title}${label ? ` · ${label}` : ""}</p>
    ${fields.withdraw ? html`<p>${fields.declines ? "You can sign again after this." : "The terms will stay the same."}</p>` : !fields.text ? "" : html`<blockquote>${paragraphs(fields.text)}</blockquote>`}
    <form method="post" action="/d/${doc.id}/request">
      ${Object.entries({ ...fields, declines: fields.declines ? "1" : "" }).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
      ${codeControls(o.proof, fields.declines ? (fields.withdraw ? "Change my mind" : "Decline") : fields.withdraw ? "Withdraw request" : "Send request", `/d/${doc.id}?as=${encodeURIComponent(fields.signer)}#asks`)}
    </form>
  </article>`;
}
