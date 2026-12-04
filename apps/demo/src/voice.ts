// YesDoc over a voice call. Two calls, both beside the live page:
//
//   The business builds an agreement by talking (/business/voice/<draft>).
//   What they say goes to the same builder as the studio's chat, which edits
//   the draft. What the voice says back is worked out here by code: what
//   changed and what it now comes to. The builder's own reply is only the
//   next question.
//
//   The client is walked through one they were sent (/d/<doc>/voice). Code
//   asks the next open thing, Jev decides which allowed answer the caller
//   meant (rules when Jev is off), code reads dates and numbers, and the page
//   beside the call fills in as they answer. Asked about the terms, it reads
//   the part out word for word. No model writes anything they hear.
//
// Neither call can send or sign. The client ticks and signs on the page with
// a code sent to them; the voice never holds the code.

import { draftShape, type Answers, type Doc } from "@yesdoc/schema";
import { hear, previewDoc, sayable, sayBuilt, sayTotal, sayWhere, withHeard, type Decide, type Heard } from "@yesdoc/core";

import type { createAssistant } from "./assemble.ts";
import type { Draft, Drafts } from "./drafts.ts";
import { html, type Html } from "./html.ts";

type Assistant = ReturnType<typeof createAssistant>;

/** What the call says next, in order, and where the caller stands. */
export type Step = {
  /** Sentences to say, in order. */
  say: string[];
  /** The question it ends on, if any. */
  ask?: string;
  /** What `ask` is about: send it back with what the caller says. */
  at?: string;
  answers: Answers;
  skipped: string[];
  /** The page with these answers made, to show beside the call. */
  signUrl: string;
  /** Nothing left to ask: they read, tick and sign on the page. */
  done: boolean;
  /** The id of the element on the page to bring into view: what was just read out, or what is asked. */
  show?: string;
  /** What the words came to, for the transcript. */
  heard?: Heard["kind"];
};

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const sayDate = (iso: string) => `${MONTH[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;

/** The answers and skipped ids a page sent, kept only where they fit the document. */
export function cleanCall(doc: Doc, body: Record<string, unknown>): { answers: Answers; skipped: string[] } {
  const given = body.answers && typeof body.answers === "object" && !Array.isArray(body.answers) ? (body.answers as Answers) : {};
  const { ack: _ack, ...kept } = previewDoc(doc, given).answers as Record<string, Record<string, unknown>>;
  const rest = Object.fromEntries(Object.entries(kept).filter(([, one]) => one && Object.keys(one).length)) as Answers;
  const skipped = Array.isArray(body.skipped) ? body.skipped.filter((one): one is string => typeof one === "string" && one.length <= 100).slice(0, 100) : [];
  return { answers: rest, skipped };
}

/** One step of the client's call: take in what they said about `at`, then say where they are and ask the next thing. */
export async function clientStep(
  doc: Doc,
  call: { answers: Answers; skipped: string[]; at?: string; said?: string },
  o: { today: string; decide?: Decide },
): Promise<Omit<Step, "signUrl">> {
  let { answers, skipped } = call;
  const say: string[] = [];
  let heard: Heard | undefined;
  let readOut: string | undefined;
  const before = sayWhere(doc, answers, skipped);
  const asked = call.at ? before.open.find((one) => one.at === call.at) : undefined;
  if (asked && call.said !== undefined) {
    heard = await hear(doc, asked, call.said.slice(0, 1000), { today: o.today, decide: o.decide });
    if (heard.kind === "answer") {
      const next = withHeard(answers, heard);
      // An answer the agreement doesn't take (a date out of range) is set aside, and asked again.
      if (previewDoc(doc, next).problems.length) {
        say.push("That one isn't allowed here.");
        heard = { kind: "unclear", said: heard.said };
      } else {
        const was = sayTotal(doc, answers);
        answers = next;
        const value = heard.value;
        const option = asked.options?.find((one) => one.id === value)?.say;
        say.push(
          heard.answer === "on"
            ? value
              ? "Added."
              : "Okay, without it."
            : option
              ? `${sayable(option, doc.currency).split(/[:,]/)[0]}.`
              : typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
                ? `Got it, ${sayDate(value)}.`
                : `Got it, ${sayable(String(value), doc.currency)}.`,
        );
        const now = sayTotal(doc, answers);
        if (now && now !== was) say.push(now);
      }
    } else if (heard.kind === "skip") {
      skipped = [...skipped, heard.at];
      say.push("Sure, we'll leave that.");
    } else if (heard.kind === "terms") {
      const id = heard.part;
      const part = id ? doc.parts.find((one) => one.id === id) : undefined;
      if (part && "text" in part) {
        say.push(`Here's exactly what it says: ${sayable(part.text, doc.currency)}`);
        readOut = `${part.kind === "acknowledge" ? "p" : "t"}-${part.id}`;
      }
      else say.push(`I can only read you what the agreement says, and I couldn't find that in it. You can ask ${doc.from.name} directly.`);
    } else say.push("Sorry, I didn't catch that.");
  }
  const where = sayWhere(doc, answers, skipped);
  if (!call.at) say.push(`This is ${doc.title}, from ${doc.from.name}. I'll go through the choices with you, and the page fills in as we go.`, sayTotal(doc, answers));
  else if (!where.ask) say.push(where.say);
  const open = where.open[0];
  const lines = open?.answer === "group" ? doc.parts.find((part) => part.kind === "lines" && part.items.some((item) => item.group === open.at)) : undefined;
  const show = readOut ?? (open ? (lines ? `t-${lines.id}` : open.answer === "on" || open.answer === "qty" ? `t-${open.at}` : `p-${open.at}`) : "todo");
  return {
    say: say.filter(Boolean),
    show,
    ...(where.ask ? { ask: where.ask, at: where.open[0]!.at } : {}),
    answers,
    skipped,
    done: !where.ask,
    ...(heard ? { heard: heard.kind } : {}),
  };
}

const VOICE_HINT =
  "[Said on a voice call. YesDoc reads the changes and the total back out loud itself, so don't repeat prices or totals. Reply in one short sentence, usually the one question that matters most next.]";

/** One step of the business's call: what they said goes to the builder; what changed is read back by code. */
export async function businessStep(assistant: Assistant, drafts: Drafts, draft: Draft, said: string, today: string): Promise<{ say: string[]; rev: number; ready: boolean; title: string }> {
  const before = draftShape(draft.input, { date: today }).doc;
  const turn = await assistant.turn(drafts, draft, `${said.slice(0, 4000)}\n\n${VOICE_HINT}`);
  const shape = draftShape(turn.draft.input, { date: today });
  const readBack = turn.changed.length ? sayBuilt(before, shape.doc) : "";
  const reply = sayable(turn.reply.replace(/\*\*/g, ""), shape.doc.currency);
  return { say: [readBack, reply].filter(Boolean), rev: turn.draft.rev, ready: shape.problems.length === 0, title: turn.draft.input.title ?? "" };
}

/** The start of the business's call: where the draft stands. */
export function businessHello(draft: Draft, today: string): string {
  const shape = draftShape(draft.input, { date: today });
  if (!draft.input.parts?.length) return "What are we putting in writing? Tell me who it's for and what's agreed.";
  const total = sayTotal(shape.doc);
  return [`We're on ${draft.input.title ?? "your draft"}.`, total.replace(/^That comes to/, "As it starts, it comes to"), "What would you like to change?"].filter(Boolean).join(" ");
}

// Pages.

const MIC = html`<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm6-3a6 6 0 0 1-12 0M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

function callPanel(o: { top: Html; heading: Html; lead: string; note: string; start: string }): Html {
  return html`<section class="studio-chat voice-call" aria-label="The call">
    ${o.top}
    <div class="studio-said" id="scroll">
      <div class="studio-hello" id="hello">
        <h1>${o.heading}</h1>
        <p>${o.lead}</p>
      </div>
      <ol class="msgs" id="said" aria-live="polite"></ol>
      <p class="msg-error" id="voice-error" role="alert" hidden></p>
    </div>
    <div class="voice-controls">
      <button type="button" class="voice-start" id="voice-start">${MIC}<span>${o.start}</span></button>
      <p class="voice-state" id="voice-state" aria-live="polite"></p>
      <form class="composer voice-type" id="voice-type" hidden>
        <label class="visually-hidden" for="voice-text">Say it in writing</label>
        <input id="voice-text" name="text" maxlength="1000" autocomplete="off" placeholder="Or type your answer">
        <button aria-label="Send"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </form>
    </div>
    <p class="composer-note">${o.note}</p>
  </section>`;
}

/** The client's call, beside their page. */
export function clientCallPage(o: { docId: string; title: string; from: string; signUrl: string; closed?: string }): Html {
  const top = html`<header class="studio-top">
      <a class="brand" href="/" aria-label="YesDoc">YesDoc</a>
      <span class="studio-title">${o.title}</span>
    </header>`;
  return html`<div class="studio voice" data-voice="client" data-doc="${o.docId}">
    ${
      o.closed
        ? html`<section class="studio-chat voice-call">${top}<div class="studio-said"><div class="studio-hello"><h1>Nothing left to talk through.</h1><p>${o.closed}</p></div></div></section>`
        : callPanel({
            top,
            heading: html`Talk it <mark>through.</mark>`,
            lead: `Go through ${o.from}'s agreement out loud. It asks you each choice, reads you any term you ask about word for word, and fills in the page as you answer. You read it, tick and sign on the page yourself.`,
            note: "Only what the agreement says is read out. Nothing is signed or sent from the call.",
            start: "Start the call",
          })
    }
    <section class="studio-doc" aria-label="The agreement">
      <div class="studio-window">
        <div class="studio-bar">
          <span class="live"><span class="live-dot" aria-hidden="true"></span> Your page</span>
          <span class="studio-spacer"></span>
          <a class="studio-go" id="voice-sign" href="${o.signUrl}" target="_top">Open to sign</a>
        </div>
        <iframe id="voice-page" src="${o.signUrl}" title="The agreement, as you answer"></iframe>
      </div>
    </section>
  </div>`;
}

/** The business's call, beside the live draft. */
export function businessCallPage(o: { id: string; title?: string; on: boolean; ready: boolean; proposalId?: string }): Html {
  const status = o.proposalId
    ? html`<a class="studio-go" href="/business/proposed/${o.proposalId}">Review and send</a>`
    : html`<form method="post" action="/business/build/${o.id}/propose"><button class="studio-go" id="propose" ${o.ready ? "" : html`disabled`}>Propose it</button></form>`;
  const top = html`<header class="studio-top">
      <a class="brand" href="/business" aria-label="YesDoc">YesDoc</a>
      <span class="studio-title" id="title">${o.title || "New agreement"}</span>
      <a class="voice-switch" href="/business/build/${o.id}">Chat instead</a>
    </header>`;
  return html`<div class="studio voice" data-voice="business" data-build="${o.id}">
    ${
      o.on
        ? callPanel({
            top,
            heading: html`Say it, <mark>see it.</mark>`,
            lead: "Tell it who the agreement is for and what's agreed. It builds on the right while you talk, and reads back what changed and what it comes to.",
            note: "It only edits this draft. Nothing goes out until you review it and press Send.",
            start: "Start talking",
          })
        : html`<section class="studio-chat voice-call">${top}<p class="msg-error">This install has no model for building yet (AI_GATEWAY_API_KEY).</p></section>`
    }
    <section class="studio-doc" aria-label="The agreement">
      <div class="studio-window">
        <div class="studio-bar">
          <span class="live"><span class="live-dot" aria-hidden="true"></span> Live</span>
          <span class="studio-spacer"></span>
          ${status}
        </div>
        <iframe src="/live/${o.id}?framed=1" title="The agreement, live"></iframe>
      </div>
    </section>
  </div>`;
}

/** A screen waiting for an agent, or showing the draft one put on it. */
export function screenPage(o: { token: string; code: string; draftId?: string; host: string }): Html {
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
          <a class="studio-address" id="screen-open" href="${o.draftId ? `/live/${o.draftId}` : "#"}" target="_blank" rel="noopener">Open on its own</a>
        </div>
        <iframe id="screen-frame" title="The agreement, live" src="${o.draftId ? `/live/${o.draftId}?framed=1` : "about:blank"}"></iframe>
      </div>
    </section>
  </div>`;
}
