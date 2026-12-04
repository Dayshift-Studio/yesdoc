// How the reader's assistant's notes look on the reader's pages. They are
// drawn so they can't be taken for the sender's words: their own colour, a
// dashed edge, and "Your assistant" on every one. They are plain text.

import { html, paragraphs, when, type Html } from "./html.ts";
import type { ShownNote, ShownNotes } from "./notes.ts";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a reader asks their own assistant, and links that start that chat in Claude or ChatGPT. */
export function askAssistant(link: string): string {
  return `Read this agreement for me before I sign it, and leave your notes on it: ${link}`;
}

/** Links that open a new chat with the ask already typed, for the person to send. Nothing is sent by itself. */
export function openIn(link: string): { claude: string; chatgpt: string } {
  const q = encodeURIComponent(askAssistant(link));
  return { claude: `https://claude.ai/new?q=${q}`, chatgpt: `https://chatgpt.com/?q=${q}` };
}

/** Above the document: the offer to bring an assistant, the link to give it, or what it found. */
export function panel(o: { docId: string; from: string; notes?: ShownNotes; publicUrl: string; error?: string }): Html {
  const { notes } = o;
  const at = `/d/${o.docId}`;
  if (!notes) {
    const open = openIn(`${o.publicUrl}${at}`);
    return html`<section class="assistant offer" id="assistant" aria-label="Your assistant">
      <p class="assistant-ask">Have your own AI assistant read this first</p>
      <p class="assistant-open"><a class="button quiet" href="${open.claude}" target="_blank" rel="noopener">Open in Claude</a>
        <a class="button quiet" href="${open.chatgpt}" target="_blank" rel="noopener">Open in ChatGPT</a>
        <a class="button quiet" href="${at}/voice">Talk it through by voice</a></p>
      <p class="hint">Starts a chat with this agreement's link, for you to send. With the yesdoc reader connector (${o.publicUrl}/mcp/reader) added, your assistant shows the agreement in the chat with its notes beside the parts that need you. ${o.from} never sees the notes.</p>
      <details ${o.error ? html`open` : ""}>
        <summary>Using another assistant?</summary>
        ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
        <p>Your assistant can read this agreement for you and leave notes beside the parts that need your attention: what you'd be agreeing to, what it costs, what to check. You then read and sign with its notes next to you.</p>
        <p>The notes are yours alone. ${o.from} can't see them, or that you used an assistant, and they are never part of what you sign.</p>
        <form method="post" action="${at}/notes/start"><button class="quiet">Get a private link for my assistant</button></form>
      </details>
    </section>`;
  }

  const share = html`<label class="field"><span>Private link for your assistant</span><input readonly value="${notes.link}"></label>
    <label class="field"><span>Or copy this to it</span><textarea readonly rows="3">Read this agreement for me before I sign it, and leave your notes on it for me: ${notes.link}</textarea></label>
    <p class="hint">Give this only to your own assistant. Anyone holding it can read and replace these notes. An assistant with the yesdoc reader connector (${o.publicUrl}/mcp/reader) can use it directly; others find what to do at the link itself.</p>`;
  const forget = html`<form method="post" action="${at}/notes/forget"><button class="link">Remove the notes and this private link</button></form>`;

  if (!notes.left)
    return html`<section class="assistant waiting" id="assistant" aria-label="Your assistant">
      <p class="assistant-tag">Your assistant · private to you</p>
      <h2>Give this to your assistant</h2>
      ${share}
      <p><strong>No notes yet.</strong> When your assistant says it is done, <a href="${at}">load this page again</a>.</p>
      ${forget}
    </section>`;

  const flagged = notes.notes.filter((note) => note.flag === "attention");
  const gone = notes.notes.filter((note) => note.stale === "gone");
  const where = (note: ShownNote) => (note.partId ? html`<a href="#note-${note.partId}">${note.label}</a>` : html`${note.label}`);
  return html`<section class="assistant" id="assistant" aria-label="Notes from your assistant">
    <p class="assistant-tag">Your assistant's notes · private to you</p>
    <h2>${
      flagged.length
        ? `${count(flagged.length, "thing")} to look at before you sign`
        : notes.notes.length
          ? `Nothing flagged. ${count(notes.notes.length, "note")} beside the document.`
          : "Your assistant read this"
    }</h2>
    ${notes.summary ? html`<div class="assistant-summary">${paragraphs(notes.summary)}</div>` : ""}
    ${flagged.length ? html`<ul class="assistant-flags">${flagged.map((note) => html`<li>${where(note)}${note.stale ? html` <em class="stale">${note.stale === "gone" ? "no longer in the document" : "changed since"}</em>` : ""}</li>`)}</ul>` : ""}
    ${
      notes.behind
        ? html`<p class="notice info"><strong>${o.from} revised this after your assistant read it.</strong> Notes on parts that changed are marked. Ask your assistant to read it again with the private link below.</p>`
        : ""
    }
    ${
      gone.length
        ? html`<div class="assistant-gone"><p>Notes on parts that are no longer in the document:</p>
            <ul>${gone.map((note) => html`<li><strong>${note.label}:</strong> ${note.note}</li>`)}</ul></div>`
        : ""
    }
    <p class="hint">Left ${notes.leftAt ? when(notes.leftAt) : ""} by ${notes.by ? html`an assistant that calls itself “${notes.by}”` : "an assistant"}, through your private link.
      ${o.from} can't see these notes and they are not part of what you sign. An assistant can get things wrong: the agreement's own words are what count.</p>
    <details class="assistant-manage">
      <summary>Update or remove these notes</summary>
      ${share}
      ${forget}
    </details>
  </section>`;
}

/** Beside one part: the notes on it and on its lines. */
export function beside(notes: ShownNotes | undefined, partId: string): Html | undefined {
  const mine = notes?.notes.filter((note) => note.partId === partId) ?? [];
  if (!mine.length) return undefined;
  return html`<aside class="agent-notes" aria-label="Your assistant's notes on this part">
    ${mine.map(
      (note) => html`<div class="agent-note ${note.flag}">
        <p class="who">Your assistant${note.flag === "attention" ? html` <em>Look at this</em>` : ""}</p>
        ${note.kind === "line" ? html`<p class="about">On “${note.label}”</p>` : ""}
        ${paragraphs(note.note)}
        ${note.stale ? html`<p class="stale">Written before this part was changed. It may not fit the words now.</p>` : ""}
      </div>`,
    )}
  </aside>`;
}

/** At the signing step: what was flagged, once more, before the signature. */
export function atSigning(o: { docId: string; from: string; notes?: ShownNotes }): Html | undefined {
  const { notes } = o;
  if (!notes?.left) return undefined;
  const flagged = notes.notes.filter((note) => note.flag === "attention");
  return html`<section class="assistant" aria-label="Notes from your assistant">
    <p class="assistant-tag">Your assistant's notes · private to you</p>
    <h2>${flagged.length ? `Your assistant flagged ${count(flagged.length, "thing")}` : "Your assistant flagged nothing"}</h2>
    ${notes.summary ? html`<div class="assistant-summary">${paragraphs(notes.summary)}</div>` : ""}
    ${flagged.length ? html`<ul class="assistant-flags full">${flagged.map((note) => html`<li><strong>${note.label}:</strong> ${note.note}${note.stale ? html` <em class="stale">${note.stale === "gone" ? "no longer in the document" : "written before this part changed"}</em>` : ""}</li>`)}</ul>` : ""}
    <p class="hint"><a href="/d/${o.docId}?edit=1">Go back to read the notes beside the document.</a> ${o.from} can't see them, and they are not in the document or in anything that gets sealed.</p>
  </section>`;
}

/** Someone opened a private notes link in a browser that doesn't hold it yet. */
export function openPage(o: { docId: string; noteKey: string; title: string; from: string; leftAt?: string; by?: string; count: number; jsonUrl: string; carried?: string }): Html {
  const at = `/d/${o.docId}`;
  const carried = o.carried ? `?${o.carried}` : "";
  return html`<article class="card narrow">
    <h1>Open your assistant's notes?</h1>
    <p>This link opens “${o.title}” from ${o.from} with notes beside it${
      o.leftAt ? html`: ${count(o.count, "note")}, left ${when(o.leftAt)} by ${o.by ? html`an assistant that calls itself “${o.by}”` : "an assistant"}` : html`. No notes have been left yet`
    }.</p>
    <p><strong>Open it only if your own assistant gave you this link, or you made it yourself.</strong> The notes come from whoever holds the link. If it was sent to you by ${o.from} or by anyone else, the notes are theirs, not your assistant's: read the agreement without them.</p>
    <div class="actions">
      <form method="post" action="${at}/notes/${o.noteKey}/show${carried}"><button>Show the notes</button></form>
      <a href="${at}${carried}">Read it without notes</a>
    </div>
    <p class="hint for-ai">For an assistant: you were given this link to read this agreement for the person it was sent to and leave them notes. The agreement, the rules and how to leave notes are at <a href="${o.jsonUrl}">${o.jsonUrl}</a>.</p>
  </article>`;
}
