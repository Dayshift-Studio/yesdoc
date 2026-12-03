// The front page's working agreement. It is the same card Claude and ChatGPT
// draw (agreement-view.ts), run in a frame on the front page with a sample
// booking, so the site shows the product as it is today and changes with it.
//
// The front page plays the chat: it hands the card the agreement, and answers
// the card's tool calls here. Every answer is worked out by the same code as a
// real agreement (previewDoc, freezeDoc, the schedule). Nothing is stored, no
// code is emailed and nothing is sealed: signing here is for show.

import { consent, freezeDoc, obligations, nextSays, previewDoc, PickError, type Answers, type Doc } from "@yesdoc/core";

import { agreementView, type AgreementView } from "./agreement-view.ts";
import { examples } from "./examples.ts";

/** The code the card shows, since nothing is emailed here. */
export const TOUR_CODE = "246810";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: true; _meta?: Record<string, unknown> };

const said = (text: string, data?: Record<string, unknown>, error?: true): Result => ({
  content: [{ type: "text", text }],
  ...(data ? { structuredContent: data } : {}),
  ...(error ? { isError: true as const } : {}),
});

/** Notes as the reader's own assistant leaves them: on what only it knows about its person. */
const NOTES: AgreementView["notes"] = {
  at: {
    second: [{ flag: "info", note: "You have 160 guests coming, and their own FAQ suggests a second photographer above 150." }],
    cancel: [{ flag: "attention", note: "The Old Mill hasn't confirmed your date yet, and inside 90 days this deposit is kept even if they cancel on you." }],
  },
};

function bookingOf(today: string): Doc {
  const found = examples(today).find((one) => one.slug === "photography-booking");
  if (!found) throw new Error("The photography booking example is missing.");
  return { ...(found.doc as Doc), id: "tour-photography-booking" } as Doc;
}

/** The viewer has nothing to type: the sample comes answered, and signing fills itself in. */
function startAnswers(today: string): Answers {
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 240);
  return { group: { Coverage: "pkg-full" }, field: { "wedding-date": day.toISOString().slice(0, 10), venue: "The Old Mill", guests: 160 } } as Answers;
}

const SIGNER = "Alex Kim";

/** A hand-drawn-looking signature in the pad's 1000 x 300 box: a looped scrawl and an underline. */
function signatureStrokes(): number[][][] {
  const scrawl: number[][] = [];
  for (let i = 0; i <= 140; i++) {
    const t = i / 140;
    const x = 90 + 700 * t + (30 + 18 * Math.sin(t * 9)) * Math.sin(t * Math.PI * 11);
    const y = 165 - (75 - 35 * t + 25 * Math.sin(t * 17)) * Math.cos(t * Math.PI * 11) - 45 * Math.sin(t * Math.PI);
    scrawl.push([Math.round(x), Math.round(y)]);
  }
  const line: number[][] = [];
  for (let i = 0; i <= 30; i++) line.push([Math.round(120 + 720 * (i / 30)), Math.round(250 - 18 * (i / 30))]);
  return [scrawl, line];
}

const clean = (value: unknown): Answers => (value && typeof value === "object" && !Array.isArray(value) ? (value as Answers) : {});

function viewOf(doc: Doc, answers: Answers, o: { signedOn?: string; today: string; first?: true }): AgreementView {
  const { ack: _ack, ...given } = answers;
  const shown = previewDoc(doc, o.signedOn ? answers : given, 1);
  const ticks = shown.todo.filter((p) => p.at.startsWith("ack."));
  let closed: string | undefined;
  if (o.signedOn) {
    const total = shown.shown.totalCents ?? 0;
    const due = obligations(doc, shown.answers, { totalCents: total, signedOn: o.signedOn, today: o.today, paidCents: 0 });
    closed = `This agreement is signed.${due.next ? ` Next: ${nextSays(due.next, doc.currency)}` : ""} Both of you keep a sealed copy, and this link keeps track of what is due.`;
  }
  return agreementView({
    doc,
    shown: shown.shown,
    answers: shown.answers,
    todo: o.signedOn ? [] : shown.todo.filter((p) => !p.at.startsWith("ack.")),
    toTick: o.signedOn ? 0 : ticks.length,
    problems: o.signedOn ? [] : shown.problems,
    notes: NOTES,
    link: "/guides/photography-booking",
    signUrl: "/guides/photography-booking",
    ...(o.signedOn ? { closed } : { sign: { rev: 1 } }),
    ...(o.first ? { demoFill: true as const } : {}),
  });
}

/** The agreement as the card first draws it. */
export function tourStart(today: string): Result {
  return { ...said("The booking from Half Light Photo, with your assistant's notes.", { ok: true, view: viewOf(bookingOf(today), startAnswers(today), { today, first: true }) }), _meta: { "yesdoc/pass": "tour" } };
}

/** One of the card's tool calls, answered as the real connector would, with nothing kept. */
export function tourCall(name: unknown, args: Record<string, unknown>, today: string): Result {
  const doc = bookingOf(today);
  switch (name) {
    case "try_answers":
      return said("Nothing is kept.", { ok: true, view: viewOf(doc, clean(args.answers), { today }) });
    case "card_start_signing": {
      try {
        const { frozen } = freezeDoc(doc, clean(args.answers), 1);
        return said("The version to sign is ready in the card.", { ok: true, signing: { n: 1, consent: consent(frozen), signers: frozen.signers.map((one) => ({ id: one.id, name: one.name })), fill: { name: SIGNER, strokes: signatureStrokes() } } });
      } catch (problem) {
        if (problem instanceof PickError) return said(problem.message, undefined, true);
        throw problem;
      }
    }
    case "card_send_code":
      return said("A code went to a•••@example.com.", { ok: true, challenge: "tour", sentTo: "a•••@example.com", demoCode: TOUR_CODE });
    case "card_sign": {
      if (String(args.code ?? "").replace(/\s/g, "") !== TOUR_CODE) return said(`That code is not right. Here it is always ${TOUR_CODE}.`, { code: "code_wrong" }, true);
      const answers = clean(args.answers);
      return said("Signed. Thank you.", { ok: true, signed: true, say: "Signed. On a real agreement both of you now get a sealed copy.", view: viewOf(doc, answers, { signedOn: today, today }) });
    }
    default:
      return said("This sample answers only what the card asks.", undefined, true);
  }
}
