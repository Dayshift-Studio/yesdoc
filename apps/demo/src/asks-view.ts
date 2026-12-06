// Asks: the reader asks the sender for a change from the page, in words, or
// their assistant writes the change as parts. The reader sees where each ask
// stands; the business sees what would change and makes it with one press.

import type { Ask, Change } from "@yesdoc/core";

import { html, paragraphs, when, type Html } from "./html.ts";
import type { Anchor } from "./notes.ts";

const labelOf = (anchors: Anchor[], id?: string) => (id ? anchors.find((anchor) => anchor.id === id)?.label : undefined);

function standing(ask: Ask, from: string): Html {
  const done = ask.answered;
  if (!done) return html`<span class="ask-state waiting">Waiting for ${from}</span>`;
  if (done.how === "replied") return html`<span class="ask-state replied">${from} replied ${when(done.at)}:</span> ${done.note}`;
  return html`<span class="ask-state made">${from} made this change ${when(done.at)}${done.how === "proposed" ? ", as a change order for you to sign" : ""}.</span>`;
}

/** On the reader's page, under the document: what they asked, and a way to ask. */
export function readerAsks(o: { docId: string; from: string; asks: Ask[]; anchors: Anchor[]; signed: boolean; full: boolean; error?: string; asked?: boolean; prefill?: { about: string; text: string } }): Html {
  return html`<section class="asks" id="asks" aria-label="Ask for a change">
    <h2>${o.signed ? `Ask ${o.from} to change what you signed` : `Want something different? Ask ${o.from}`}</h2>
    ${
      o.asks.length
        ? html`<ul class="ask-list">${o.asks
            .slice()
            .reverse()
            .map(
              (ask) => html`<li class="${ask.answered ? "answered" : "open"}">
                <p class="ask-text">${labelOf(o.anchors, ask.about) ? html`<span class="about">On “${labelOf(o.anchors, ask.about)}”:</span> ` : ""}${ask.text}</p>
                <p class="ask-meta">You asked ${when(ask.at)}${ask.draft ? ", with the change written out" : ""}. ${standing(ask, o.from)}</p>
              </li>`,
            )}</ul>`
        : ""
    }
    ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
    ${o.asked ? html`<p class="notice ok" role="status">Sent to ${o.from}. The document stays as it is until they answer, and the answer shows up here.</p>` : ""}
    ${
      o.full
        ? html`<p class="hint">You have asks waiting. When ${o.from} answers one, you can ask again.</p>`
        : html`<details class="ask-new" ${o.error || o.prefill ? html`open` : ""}>
            <summary>${o.asks.length ? "Ask for something else" : "Ask for a change"}</summary>
            <form method="post" action="/d/${o.docId}/ask">
              <label class="field"><span>What would you like changed?</span>
                <textarea name="text" rows="3" maxlength="2000" required placeholder="Could the deposit be 25% instead of 50%?" ${o.prefill ? html`autofocus` : ""}>${o.prefill?.text ?? ""}</textarea></label>
              <label class="field"><span>About (optional)</span>
                <select name="about">
                  <option value="">The agreement as a whole</option>
                  ${o.anchors.filter((anchor) => anchor.kind !== "heading").map((anchor) => html`<option value="${anchor.id}" ${o.prefill?.about === anchor.id ? html`selected` : ""}>${anchor.kind === "line" ? "· " : ""}${anchor.label}</option>`)}
                </select></label>
              <button>Ask ${o.from}</button>
            </form>
            <p class="hint">Anything you can pick or fill in above is already yours to choose: no need to ask. ${o.from} sees your ask on their side. Your own AI assistant can also write the change out for you, part by part, through the YesDoc reader connector.</p>
          </details>`
    }
  </section>`;
}

/** On the business's page: asks waiting, with what would change, and the
 * ones already answered. */
export function businessAsks(o: { docId: string; to: string; asks: { ask: Ask; changes?: Change[] }[]; anchors: Anchor[]; signed: boolean; changeOpen: boolean }): Html {
  if (!o.asks.length) return html``;
  const waiting = o.asks.filter(({ ask }) => !ask.answered);
  const done = o.asks.filter(({ ask }) => ask.answered);
  const at = `/business/d/${o.docId}/ask`;
  return html`<section class="card asks-business" id="asks">
    <h2>${waiting.length ? `${o.to} asks for ${waiting.length === 1 ? "a change" : `${waiting.length} changes`}` : `What ${o.to} asked`}</h2>
    ${waiting.map(({ ask, changes }) => {
      const about = labelOf(o.anchors, ask.about);
      const canMake = Boolean(changes?.length) && !(o.changeOpen && !o.signed);
      return html`<article class="ask-waiting">
        <p class="ask-meta">Asked ${when(ask.at)}, on revision ${ask.rev}${about ? html` · about “${about}”` : ""}</p>
        <div class="ask-text">${paragraphs(ask.text)}</div>
        ${
          changes?.length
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
        ? html`<details><summary>Answered (${done.length})</summary><ul class="ask-list">${done.map(
            ({ ask }) => html`<li><p class="ask-text">${ask.text}</p><p class="ask-meta">Asked ${when(ask.at)}. ${
              ask.answered!.how === "replied" ? html`You replied: ${ask.answered!.note}` : html`You made the change in revision ${ask.answered!.rev}.`
            }</p></li>`,
          )}</ul></details>`
        : ""
    }
  </section>`;
}

/** The reader's assistant wrote out a change. The reader reads exactly what
 * it would change and decides whether to ask for it. */
export function reviewWanted(o: { docId: string; title: string; from: string; text: string; about?: string; aboutLabel?: string; sha: string; changes: Change[]; error?: string }): Html {
  const at = `/d/${o.docId}`;
  return html`<article class="card narrow ask-review">
    <p class="assistant-tag">Written out by an assistant</p>
    <h1>Ask ${o.from} for this change?</h1>
    <p>For “${o.title}”. This is what would change in the agreement if ${o.from} agrees:</p>
    ${o.changes.length ? html`<ul class="changes">${o.changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>` : html`<p>Nothing in the document would read differently.</p>`}
    ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
    <form method="post" action="${at}/ask">
      <input type="hidden" name="wanted" value="${o.sha}">
      ${o.about ? html`<input type="hidden" name="about" value="${o.about}">` : ""}
      <label class="field"><span>Your ask to ${o.from}${o.aboutLabel ? html`, about “${o.aboutLabel}”` : ""}</span>
        <textarea name="text" rows="4" maxlength="2000" required>${o.text}</textarea></label>
      <div class="actions">
        <button>Ask ${o.from}</button>
        <a href="${at}">Not now, back to the agreement</a>
      </div>
    </form>
    <p class="hint">Only send this if your own assistant wrote it for you. ${o.from} sees your words and the change written out, and the agreement stays as it is until they answer. If they make the change, you read and sign the new version yourself.</p>
  </article>`;
}
