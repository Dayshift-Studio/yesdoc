// The front page's working agreement. It is the same card Claude and ChatGPT
// draw (agreement-view.ts), run in a frame on the front page with a sample
// booking, so the site shows the product as it is today and changes with it.
//
// The front page plays the chat: it hands the card the agreement, and answers
// the card's tool calls here. Every answer is worked out by the same code as a
// real agreement (previewDoc, freezeDoc, the schedule). Nothing is stored, no
// code is emailed and nothing is sealed: signing here is for show.

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { addSignaturePage, checkMark, consent, drawVersion, freezeDoc, obligations, nextSays, previewDoc, PickError, sha256, type Answers, type Doc, type Mark } from "@yesdoc/core";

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

/** The parts left out on the front page, so the sample fits on a screen or two. */
const LEFT_OUT = new Set(["intro", "h-day", "guests", "h-terms", "terms"]);

function bookingOf(today: string): Doc {
  const found = examples(today).find((one) => one.slug === "photography-booking");
  if (!found) throw new Error("The photography booking example is missing.");
  const full = found.doc as Doc;
  const parts = (full.parts as any[])
    .filter((part) => !LEFT_OUT.has(part.id))
    .map((part) =>
      part.kind === "lines"
        ? { ...part, title: undefined, items: part.items.filter((item: any) => item.id !== "extra-hours").map((item: any) => (item.features ? { ...item, features: item.features.slice(0, 2) } : item)) }
        : part.kind === "schedule"
          ? { ...part, steps: part.steps.filter((step: any) => step.id !== "delivery") }
          : part,
    );
  return { ...full, id: "tour-photography-booking", parts } as Doc;
}

/** The viewer has nothing to type: the sample comes answered, and signing fills itself in. */
function startAnswers(today: string): Answers {
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 240);
  return { group: { Coverage: "pkg-full" }, field: { "wedding-date": day.toISOString().slice(0, 10), venue: "The Old Mill", } } as Answers;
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

/** The signed sample, packed into its PDF's address: nothing is kept, so the address carries it. */
type Signed = { answers: Answers; name: string; mark: Mark; on: string };

/** At most this many points of the drawn mark travel in the address. */
const MOST_POINTS = 400;

function thin(mark: Mark): Mark {
  const points = mark.reduce((sum, stroke) => sum + stroke.length, 0);
  const every = Math.max(1, Math.ceil(points / MOST_POINTS));
  return mark.map((stroke) => stroke.filter((_, i) => i % every === 0 || i === stroke.length - 1)).slice(0, 60);
}

function pdfUrlOf(signed: Signed): string {
  return `/tour/pdf?d=${deflateRawSync(Buffer.from(JSON.stringify(signed))).toString("base64url")}`;
}

function viewOf(doc: Doc, answers: Answers, o: { signedOn?: string; today: string; first?: true; signed?: Signed }): AgreementView {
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
    ...(o.signed ? { signedBy: { name: o.signed.name, on: o.signed.on, mark: o.signed.mark }, pdfUrl: pdfUrlOf(o.signed) } : {}),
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
      let mark: Mark;
      try {
        mark = thin(checkMark(args.mark));
      } catch {
        return said("Draw your signature in the box.", undefined, true);
      }
      const name = String(args.name ?? "").trim().slice(0, 200) || SIGNER;
      const signed: Signed = { answers, name, mark, on: today };
      return said("Signed. Thank you.", { ok: true, signed: true, say: "Signed. On a real agreement both of you now get a sealed copy.", view: viewOf(doc, answers, { signedOn: today, today, signed }) });
    }
    default:
      return said("This sample answers only what the card asks.", undefined, true);
  }
}

/** The sample's signed PDF, drawn by the same code as a real one, from what its address carries. Not sealed. */
export async function tourPdf(packed: string, today: string): Promise<Uint8Array | undefined> {
  let signed: Signed;
  try {
    const raw = JSON.parse(inflateRawSync(Buffer.from(packed, "base64url"), { maxOutputLength: 64 * 1024 }).toString("utf8"));
    signed = { answers: clean(raw.answers), name: String(raw.name ?? SIGNER).slice(0, 200), mark: checkMark(raw.mark), on: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.on)) ? String(raw.on) : today };
  } catch {
    return undefined;
  }
  const doc = bookingOf(today);
  let made: ReturnType<typeof freezeDoc>;
  try {
    made = freezeDoc(doc, signed.answers, 1);
  } catch {
    return undefined;
  }
  const shown = await drawVersion(made.frozen, made.fingerprint);
  const pages = await addSignaturePage(shown, {
    title: made.frozen.title,
    n: 1,
    versionFingerprint: made.fingerprint,
    shownPdfSha256: sha256(shown),
    // Saved without object streams, so each page is a plain "/Type /Page" object.
    shownPages: (Buffer.from(shown).toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length,
    signatures: [{ signerName: made.frozen.signers[0]?.name ?? signed.name, typedName: signed.name, proof: "A sample on the YesDoc front page. No code was sent.", signedAt: `${signed.on}T12:00:00Z`, mark: signed.mark }],
    consent: consent(made.frozen),
    logHead: "sample",
    logLength: 0,
    sealedBy: undefined,
    demo: true,
  });
  return pages.save({ useObjectStreams: false });
}
