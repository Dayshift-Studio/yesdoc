// How the reader's assistant's notes look on the reader's pages. They sit in
// the margin under one line that says whose they are ("Your assistant · only
// you see these"), each with a numbered pin that is also set in the agreement,
// on the words it is about, under a highlighter mark. Amber pins are the parts
// to stop at; blue ones the rest. The money at stake is bold, and a change
// worth asking for is a button. The notes are plain text.

import { escape, html, paragraphs, when, Html } from "./html.ts";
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
export function panel(o: { docId: string; from: string; notes?: ShownNotes; publicUrl: string; connectorUrl: string; error?: string; fallback?: boolean }): Html {
  const { notes } = o;
  const at = `/d/${o.docId}`;
  if (!notes && o.fallback) {
    // Connecting their AI to the page is the way in; a chat of its own is the fallback, folded away.
    const open = openIn(`${o.publicUrl}${at}`);
    return html`<details class="assistant offer fallback" id="assistant" ${o.error ? html`open` : ""}>
      <summary>Or open it in a chat with your AI</summary>
      ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}
      <p class="assistant-open"><a class="button quiet" href="${open.claude}" target="_blank" rel="noopener">Open in Claude</a>
        <a class="button quiet" href="${open.chatgpt}" target="_blank" rel="noopener">Open in ChatGPT</a></p>
      <p class="hint">A new chat starts with this agreement's link, ready to send. Its notes are yours alone: ${o.from} never sees them.</p>
      <form method="post" action="${at}/notes/start"><button class="link">Get a private link for another assistant</button></form>
    </details>`;
  }
  if (!notes) {
    const open = openIn(`${o.publicUrl}${at}`);
    return html`<section class="assistant offer" id="assistant" aria-label="Your assistant">
      <p class="assistant-ask">Have your own AI read this first</p>
      <p class="assistant-open"><a class="button quiet" href="${open.claude}" target="_blank" rel="noopener">Open in Claude</a>
        <a class="button quiet" href="${open.chatgpt}" target="_blank" rel="noopener">Open in ChatGPT</a></p>
      <p class="hint">A new chat starts with this agreement's link, ready to send. Your AI leaves its notes beside the parts that need you. ${o.from} never sees them.</p>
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
    <p class="hint">Give this only to your own assistant. Anyone holding it can read and replace these notes. An assistant with the YesDoc reader connector (${o.connectorUrl}/mcp/reader) can use it directly; others find what to do at the link itself.</p>`;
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
    <h2>${
      flagged.length
        ? `Your assistant flagged ${count(flagged.length, "thing")} to look at before you sign`
        : notes.notes.length
          ? `Nothing flagged. ${count(notes.notes.length, "note")} beside the document.`
          : "Your assistant read this"
    }</h2>
    ${notes.summary ? html`<div class="assistant-summary">${paragraphs(notes.summary)}</div>` : ""}
    ${flagged.length ? html`<ul class="assistant-flags full">${flagged.map((note) => html`<li>${pin(note, "margin")} ${where(note)}${note.stale ? html` <em class="stale">${note.stale === "gone" ? "no longer in the document" : "changed since"}</em>` : ""}</li>`)}</ul>` : ""}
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
    <p class="hint">Left ${notes.leftAt ? when(notes.leftAt) : ""} by ${notes.by ? html`“${notes.by}”` : "your assistant"}. ${o.from} can't see these notes and they are not part of what you sign.</p>
    <details class="assistant-manage">
      <summary>Update or remove these notes</summary>
      ${share}
      ${forget}
    </details>
  </section>`;
}

/** Money in a note ("$4,250", "about $1,700", "€300") is what is at stake: set in bold. */
const MONEY = /((?:[A-Z]{1,3})?[$€£¥]\s?\d[\d,]*(?:\.\d{1,2})?(?:\s?(?:k|K|million|m)\b)?)/;
export function withMoney(text: string): Html {
  return html`${text.split(MONEY).map((bit, i) => (i % 2 ? html`<strong>${bit}</strong>` : bit))}`;
}

const tone = (note: { flag: string }) => (note.flag === "attention" ? "amber" : "blue");

/** The pin a note carries, in the margin and in the agreement. */
export function pin(note: { n: number; flag: string }, where: "margin" | "text"): Html {
  return where === "text"
    ? html`<span class="pin ${tone(note)} text" data-n="${String(note.n)}" aria-hidden="true">${String(note.n)}</span>`
    : html`<span class="pin ${tone(note)} margin" aria-hidden="true">${String(note.n)}</span>`;
}

/** What the reader's ask says when it starts from a note's button. */
export function askFromNote(notes: ShownNotes | undefined, at: string | null): { about: string; text: string } | undefined {
  const note = at ? notes?.notes.find((one) => one.at === at && one.ask && !one.stale) : undefined;
  if (!note?.ask) return undefined;
  return { about: note.at, text: `I'd like to ${note.ask.charAt(0).toLowerCase()}${note.ask.slice(1)}.` };
}

/** Beside one part: the notes on it and on its lines. The first noted part also carries the column's one label. */
export function beside(notes: ShownNotes | undefined, partId: string, docId?: string): Html | undefined {
  const mine = notes?.notes.filter((note) => note.partId === partId) ?? [];
  if (!mine.length) return undefined;
  const first = notes!.notes.filter((note) => note.partId).sort((a, b) => a.n - b.n)[0];
  const head = first && first.partId === partId;
  return html`<aside class="agent-notes" aria-label="Your assistant's notes on this part">
    ${head ? html`<p class="notes-head"><svg class="notes-mark" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg><span><strong>Your assistant</strong><span class="sep" aria-hidden="true">·</span>only you see these</span></p>` : ""}
    ${mine.map(
      (note) => html`<div class="agent-note ${note.flag} ${tone(note)}" id="n-${String(note.n)}">
        ${pin(note, "margin")}
        <div class="agent-note-body">
          ${note.kind === "line" && !note.phrase ? html`<p class="about">On “${note.label}”</p>` : ""}
          ${note.note.split(/\n\s*\n/).map((one) => html`<p>${withMoney(one.trim())}</p>`)}
          ${note.stale ? html`<p class="stale">Written before this part was changed. It may not fit the words now.</p>` : ""}
          ${note.ask && !note.stale && docId ? html`<button class="note-ask" type="submit" formmethod="get" formaction="/d/${docId}#asks" formnovalidate name="ask" value="${note.at}">${note.ask}<span aria-hidden="true"> →</span></button>` : ""}
        </div>
      </div>`,
    )}
  </aside>`;
}

/** Marks a note's words in the drawn part, with its pin. Only text between tags is searched, so nothing inside a tag or a form control changes. */
export function markIn(drawn: Html, notes: ShownNotes | undefined, partId: string): Html {
  const mine = (notes?.notes ?? []).filter((note) => note.partId === partId && !note.stale && note.phrase);
  if (!mine.length) return drawn;
  let text = drawn.text;
  for (const note of mine) {
    const want = escape(note.phrase!);
    const lower = text.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(want.toLowerCase(), from);
      if (at < 0) break;
      const open = text.lastIndexOf("<", at);
      const close = text.lastIndexOf(">", at);
      // Inside a tag, or inside a textarea or option: look further on.
      const inControl = /<(textarea|option|script|style)\b[^>]*>[^<]*$/i.test(text.slice(0, at));
      if (open > close || inControl) {
        from = at + want.length;
        continue;
      }
      const found = text.slice(at, at + want.length);
      text = `${text.slice(0, at)}<mark class="hl ${tone(note)}">${found}</mark>${pin(note, "text").text}${text.slice(at + want.length)}`;
      break;
    }
  }
  return new Html(text);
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
    ${flagged.length ? html`<ul class="assistant-flags full">${flagged.map((note) => html`<li>${pin(note, "margin")} <strong>${note.label}:</strong> ${withMoney(note.note)}${note.stale ? html` <em class="stale">${note.stale === "gone" ? "no longer in the document" : "written before this part changed"}</em>` : ""}</li>`)}</ul>` : ""}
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
