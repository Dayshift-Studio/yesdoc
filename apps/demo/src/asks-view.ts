// Asks: the reader asks the sender for a change from the page, in words, or
// their assistant writes the change as parts. The reader sees where each ask
// stands; the business sees what would change and makes it with one press.

import type { Ask, Change, Doc } from "@yesdoc/core";

import { html, paragraphs, when, type Html } from "./html.ts";
import type { Anchor } from "./notes.ts";
import { notTold } from "./request-view.ts";

const labelOf = (anchors: Anchor[], id?: string) => (id ? anchors.find((anchor) => anchor.id === id)?.label : undefined);

function standing(ask: Ask, from: string): Html {
  const done = ask.answered;
  if (!done) return html`<span class="ask-state waiting">Waiting for ${from}</span>`;
  if (done.how === "replied") return html`<span class="ask-state replied">${from} replied ${when(done.at)}:</span> ${done.note}`;
  return html`<span class="ask-state made">${from} made this change ${when(done.at)}${done.how === "proposed" ? ", as a change order for you to sign" : ""}.</span>`;
}

/** Previously shared notes remain readable, without opening a second conversation. */
export function readerHistory(o: { from: string; asks: Ask[]; anchors: Anchor[]; untold?: number[] }): Html {
  const untold = (ask: Ask) => !ask.answered && Boolean(o.untold?.includes(ask.r));
  return html`<details class="request-history" ${o.asks.some(untold) ? html`open` : ""}><summary>Earlier requests (${o.asks.length})</summary>
    <ul class="ask-list">${o.asks.slice().reverse().map((ask) => html`<li>
      <p class="ask-text">${labelOf(o.anchors, ask.about) ? html`<span class="about">On “${labelOf(o.anchors, ask.about)}”:</span> ` : ""}${ask.text}</p>
      <p class="ask-meta">${standing(ask, o.from)}</p>
      ${untold(ask) ? html`<p class="notice error" role="alert">${notTold(o.from)}</p>` : ""}
    </li>`)}</ul>
  </details>`;
}

/** On the business's page: asks waiting, with what would change, and the
 * ones already answered. */
export function businessAsks(o: {
  docId: string;
  doc: Doc;
  rev: number;
  to: string;
  asks: { ask: Ask; changes?: Change[]; preview?: Html }[];
  anchors: Anchor[];
  signed: boolean;
  changeOpen: boolean;
  canBuild?: boolean;
  /** Requests this business was not reached about by email. */
  untold?: number[];
}): Html {
  const missed = (ask: Ask) => (o.untold?.includes(ask.r) ? html`<p class="hint">We couldn’t confirm the email to you about this request.</p>` : "");
  if (!o.asks.length) return html``;
  const waiting = o.asks.filter(({ ask }) => !ask.answered);
  const done = o.asks.filter(({ ask }) => ask.answered);
  const at = `/business/d/${o.docId}/ask`;
  const signerOf = (ask: Ask) => o.doc.signers.find((signer) => signer.id === ask.signerId);
  const mode = o.signed && !o.changeOpen ? "change" : "revise";
  const editor = o.doc.form ? `/business/upload?${mode}=${o.docId}` : `/business/d/${o.docId}/${mode}?form=1`;
  const edit = o.changeOpen ? "Revise change order" : o.signed ? "Prepare change order" : "Prepare revision";
  const approve = o.changeOpen ? "Send revised change order" : o.signed ? "Propose change order" : "Approve and send revision";
  const no = waiting.find(({ ask }) => ask.declines)?.ask;
  const heading = no ? `${signerOf(no)?.name ?? "A signer"} declined` : o.asks.some(({ ask }) => ask.signerId)
    ? (waiting.length ? (waiting.length === 1 ? "Change request" : `${waiting.length} change requests`) : "Request history")
    : (waiting.length ? `${o.to} asks for ${waiting.length === 1 ? "a change" : `${waiting.length} changes`}` : `What ${o.to} asked`);
  const outcome = (answer: NonNullable<Ask["answered"]>, ask: Ask) => {
    switch (answer.how) {
      case "withdrawn": return ask.declines ? "They changed their mind" : "Withdrawn by the signer";
      case "closed": return "Closed when you withdrew the agreement";
      case "superseded": return `Superseded by revision ${answer.rev}`;
      case "proposed": return `You proposed a change order in revision ${answer.rev}`;
      case "revised": return `You made the change in revision ${answer.rev}`;
      case "replied": return html`You replied “${answer.note}”`;
      case "declined": return answer.note ? html`You declined · “${answer.note}”` : "You declined";
    }
  };
  return html`<section class="card asks-business" id="asks">
    <h2>${heading}</h2>
    ${waiting.map(({ ask, changes, preview }) => {
      const current = ask.rev === o.rev;
      const about = current ? labelOf(o.anchors, ask.about) : undefined;
      if (ask.signerId) {
        const signer = current && signerOf(ask);
        if (!signer) return html`<article class="ask-waiting">
          <p class="ask-meta">${current ? "This signer is no longer on the agreement." : "This request is for an earlier revision."}</p>
          <p class="ask-text">${ask.text}</p>
        </article>`;
        if (ask.declines) return html`<article class="ask-waiting signer-request">
          <p class="ask-meta">${waiting.length > 1 ? html`<strong>${signer.name}</strong> declined · ` : ""}${when(ask.at)} · Revision ${ask.rev}</p>
          ${missed(ask)}
          <p class="ask-text">${ask.text}</p>
          <p class="hint">${o.signed ? "The signed agreement stands. " : ""}Nobody will be asked to sign ${o.signed ? "this change" : "this"} now.</p>
          <div class="actions">
            ${o.canBuild && !o.doc.form ? html`<form method="post" action="/business/build">
              <input type="hidden" name="from" value="${o.docId}">
              <button>Offer something else</button>
            </form>` : html`<a class="button" href="${editor}">Offer something else</a>`}
            <a href="mailto:${encodeURIComponent(signer.email).replace("%40", "@")}">Email ${signer.name}</a>
          </div>
        </article>`;
        const canApprove = Boolean(ask.draft && changes?.length && preview);
        return html`<article class="ask-waiting signer-request">
          <p class="ask-meta"><strong>${signer.name}</strong> · ${when(ask.at)} · Revision ${ask.rev}</p>
          ${missed(ask)}
          ${about ? html`<p class="ask-meta">About “${about}”</p>` : ""}
          <p class="ask-text">${ask.text}</p>
          ${changes?.length ? html`<ul class="changes">${changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>` : ""}
          ${o.signed ? html`<p class="hint">The signed agreement stands until everyone signs the change order.</p>` : ""}
          ${canApprove ? html`<details class="request-review">
            <summary>Review &amp; approve</summary>
            ${preview}
            <form method="post" action="${at}/${ask.r}/accept">
              <input type="hidden" name="rev" value="${o.rev}">
              <p class="hint">Signers will see the revised terms on the same link.</p>
              <button>${approve}</button>
            </form>
          </details>` : ""}
          <div class="actions">
            ${o.canBuild && !o.doc.form ? html`<form method="post" action="/business/build">
              <input type="hidden" name="from" value="${o.docId}">
              <input type="hidden" name="ask" value="${ask.r}">
              <button class="${canApprove ? "quiet" : ""}">${canApprove ? "Suggest an alternative" : edit}</button>
            </form>` : html`<a class="${canApprove ? "button quiet" : "button"}" href="${editor}&amp;ask=${ask.r}">${canApprove ? "Suggest an alternative" : edit}</a>`}
            <a href="mailto:${encodeURIComponent(signer.email).replace("%40", "@")}">Email ${signer.name}</a>
          </div>
          <details class="ask-reply">
            <summary>Decline request</summary>
            <form method="post" action="${at}/${ask.r}/decline">
              <input type="hidden" name="rev" value="${o.rev}">
              <label class="field"><span>Reason (optional)</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
              <p class="hint">${signer.name} will see your decision. The agreement stays as it is.</p>
              <button class="quiet">Confirm decline</button>
            </form>
          </details>
        </article>`;
      }
      const canMake = current && Boolean(changes?.length) && !o.changeOpen;
      return html`<article class="ask-waiting">
        <p class="ask-meta">Asked ${when(ask.at)}, on revision ${ask.rev}${about ? html` · about “${about}”` : ""}</p>
        ${missed(ask)}
        <div class="ask-text">${paragraphs(ask.text)}</div>
        ${
          !current
            ? html`<p class="hint">This request is for an earlier revision. Reply to close it.</p>`
            : changes?.length
            ? html`<p>What would change, as they wrote it out:</p><ul class="changes">${changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>`
            : ask.draft
              ? html`<p class="hint">The document already reads the way they asked.</p>`
              : html`<p class="hint">In words only. Revise the document if you agree, then reply here to close it.</p>`
        }
        <div class="actions">
          ${
            canMake
              ? html`<form method="post" action="${at}/${ask.r}/accept"><button>${o.signed ? "Propose this as a change order" : "Make this change"}</button></form>`
              : ""
          }
          <details class="ask-reply">
            <summary>${canMake ? "Reply instead" : "Reply and close"}</summary>
            <form method="post" action="${at}/${ask.r}/reply">
              <label class="field"><span>Your reply to ${o.to}</span><input name="note" maxlength="500" required placeholder="${canMake ? "We can't go below $95 an hour, but the second visit is free." : "Done in the latest revision."}"></label>
              <button class="quiet">Send the reply</button>
            </form>
          </details>
        </div>
      </article>`;
    })}
    ${
      done.length
        ? html`<details><summary>Closed (${done.length})</summary><ul class="ask-list">${done.map(({ ask }) => {
            const answer = ask.answered!;
            return html`<li>
              <p class="ask-meta">Requested on revision ${ask.rev} · ${when(ask.at)}</p>
              <p class="ask-text">${ask.text}</p>
              <p class="ask-meta">${outcome(answer, ask)} · ${when(answer.at)}</p>
            </li>`;
          })}</ul></details>`
        : ""
    }
  </section>`;
}

/** The reader's assistant wrote out a change. The reader reads exactly what
 * it would change and decides whether to ask for it. */
export function reviewWanted(o: { docId: string; rev: number; signers: Doc["signers"]; verified?: string; title: string; from: string; text: string; about?: string; aboutLabel?: string; sha: string; changes: Change[]; error?: string }): Html {
  const at = `/d/${o.docId}`;
  return html`<article class="card narrow ask-review">
    <p class="assistant-tag">Written out by an assistant</p>
    <h1>Ask ${o.from} for this change?</h1>
    <p>For “${o.title}”. This is what would change in the agreement if ${o.from} agrees:</p>
    ${o.changes.length ? html`<ul class="changes">${o.changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>` : html`<p>Nothing in the document would read differently.</p>`}
    ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
    <form method="post" action="${at}/request">
      <input type="hidden" name="rev" value="${o.rev}">
      ${o.signers.length === 1 ? html`<input type="hidden" name="signer" value="${o.signers[0]!.id}">` :
        html`<label class="field"><span>Your name</span><select name="signer" required><option value="">Choose a signer</option>
          ${o.signers.map((s) => html`<option value="${s.id}" ${s.id === o.verified ? html`selected` : ""}>${s.name}</option>`)}
        </select></label>`}
      <input type="hidden" name="wanted" value="${o.sha}">
      ${o.about ? html`<input type="hidden" name="about" value="${o.about}">` : ""}
      <label class="field"><span>Your ask to ${o.from}${o.aboutLabel ? html`, about “${o.aboutLabel}”` : ""}</span>
        <textarea name="text" rows="4" maxlength="2000" required>${o.text}</textarea></label>
      <div class="actions">
        <button>${o.verified ? "Send request" : "Send verification code"}</button>
        <a href="${at}">Not now, back to the agreement</a>
      </div>
    </form>
    <p class="hint">Only send this if your own assistant wrote it for you. ${o.from} sees your words and the change written out, and the agreement stays as it is until they answer. If they make the change, you read and sign the new version yourself.</p>
  </article>`;
}
