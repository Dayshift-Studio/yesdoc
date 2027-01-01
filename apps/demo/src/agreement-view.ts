// The agreement inside the reader's chat. Where the reader's assistant
// (Claude, ChatGPT) draws MCP Apps, `read_agreement`, `leave_notes` and `try_answers` come
// back with this page: the same parts as the live page, which the reader
// answers right there. Each answer goes to the server, which works out the
// totals, what shows and what is left, exactly as the live page does.
//
// Hosted signing opens YesDoc. On installs with in-card signing, They tick the statements, press Sign here, and
// the card asks for their name, their drawn signature and a code emailed to
// them, as the page does. The card's buttons call tools marked for the card
// alone, with a pass the server handed the card beside the drawn result, so
// the model has no way to sign. Where a host gives the card no pass, the last
// button opens the reader's own page with their answers made, as before.
//
// The card talks to the server itself where the host's frame allows it (the
// page's address is declared to the host), and through the host otherwise.
//
// Everything the sender wrote is set as text, never as markup.

import { cardMark } from "./card-frame.ts";
import { CLAUSE_SCRIPT, CLAUSE_STYLE } from "./clause-review.ts";
import { CARD_CAPABILITIES, HOST_SCRIPT, HOST_STYLE } from "./card-host.ts";
import { SENDER_SCRIPT, SENDER_STYLE } from "./sender-card.ts";
import { REQUEST_SCRIPT, REQUEST_STYLE } from "./request-card.ts";
import { CARD_ART, CARD_STYLE, LETTER_SCRIPT } from "./document-card.ts";

import { unitWord } from "@yesdoc/schema";
import { money, refundSays, zoneSays, type Answers, type BrandLook, type Doc, type Problem, type ShownDoc } from "@yesdoc/core";


/** What the page draws. Built by the server for one set of answers. */
export type AgreementView = {
  /** The document's own link, which the tool calls carry. */
  link: string;
  title: string;
  from: string;
  sub: string;
  /** Public suggestions only. Verified private requests stay on the signing page. */
  review?: {
    revision: number; waiting: number; currency: string; changes?: string[];
    updated?: string[];
    comments?: { at: string; question: string; reply?: string }[];
  };
  /** One or more signatures fix the choices even when signing happens on the page. */
  progress?: { signed: number; total: number };
  senderRevision?: number;
  /** Set when there is nothing to answer here, e.g. "Signed." */
  closed?: string;
  closedState?: "Withdrawn" | "Expired";
  receipt?: {
    date: string; currency: string; paid?: string; total?: string; progress?: number; next?: string;
    currentTotal?: string;
    balance?: { label: string; amount: string };
    payment?: { label?: string; amount: string; date: string; status: string };
    term?: { ends: string; status: string; noticeBy?: string; noticeEnds?: string; zone?: string; passed: boolean; notice?: string; pending?: string; yourTurn?: boolean;
      actions: { label: string; url: string }[] };
  };
  /** Set when the sender lets the reader's own assistant sign, within a permission they signed. */
  agent?: string;
  parts: ViewPart[];
  totals?: { label: string; value: string; total?: boolean }[];
  /** What is still to answer, in sentences. */
  todo: string[];
  /** Statements still to tick, which the person does on the page. */
  toTick: number;
  /** The reader's own assistant's notes, by the id of the part or line each is about. Private to the reader. */
  notes?: { summary?: string; at: Record<string, { flag: "attention" | "info"; note: string; n?: number; phrase?: string; ask?: string }[]> };
  /** Set when the sender is looking: the page is then a preview of what their client sees. */
  sender?: true;
  /** Only an authenticated sender sees a failed invitation and its address. */
  deliveryIssue?: { documentId: string; bounced: boolean; signers: { id: string; name: string; email: string }[]; page: string };
  /** Answers the sender does not allow, in sentences. */
  problems: string[];
  /** The answers as the server kept them. The page sends them back, changed. */
  answers: Answers;
  /** The reader's page with these answers made. */
  signUrl: string;
  /** Set when the reader can sign right here, in the card: the revision they are reading. */
  sign?: { rev: number; locked?: true };
  /** Set only on the front page's sample: the card ticks the statements for the viewer, who has nothing to read. */
  demoFill?: true;
  /** Once signed: the signature as drawn, shown at the foot of the agreement. Strokes in the pad's 1000 x 300 box. */
  signedBy?: { name: string; on: string; mark: number[][][] };
  /** An agreement on uploaded pages: the pages themselves, and what draws them. */
  form?: { url: string; pdfjs: string; worker: string };
  /** Once signed: where the signed PDF opens. */
  pdfUrl?: string;
  /** A pending change may reference only the agreement that is still in force. */
  previousPdf?: { version: number; url: string };
  /** The sender's brand: their logo at the head, their colour on the rule and buttons. Styling only. */
  look?: BrandLook;
};

type Hidden = { hidden?: true };
export type ViewPart = Hidden &
  (
    | { kind: "heading" | "text" | "notice"; id: string; text: string }
    | {
        kind: "lines";
        id: string;
        title?: string;
        items: { id: string; text: string; detail?: string; amount: string; on: boolean; pick: "none" | "tick" | "one"; group?: string; qty?: { min: number; max: number; value: number; unit?: string }; features?: string[] }[];
      }
    | { kind: "choice"; id: string; ask: string; options: { id: string; text: string }[]; picked?: string }
    | { kind: "field"; id: string; ask: string; type: "text" | "number" | "date"; value?: string | number; required: boolean; min?: string | number; max?: string | number; maxLength?: number }
    | { kind: "ack"; id: string; text: string }
    | { kind: "schedule"; id: string; title: string; steps: { id?: string; text: string; due?: string; amount?: string }[] }
  );

/** The view of a document for these answers, from the server's own preview. */
export function agreementView(o: { progress?: AgreementView["progress"]; senderRevision?: number; receipt?: AgreementView["receipt"]; currentTerm?: import("@yesdoc/core").CurrentTerm; doc: Doc; shown: ShownDoc; answers: Answers; todo: Problem[]; toTick: number; sender?: true; review?: AgreementView["review"]; notes?: AgreementView["notes"]; problems: Problem[]; link: string; signUrl: string; closed?: string; closedState?: AgreementView["closedState"]; agent?: string; sign?: AgreementView["sign"]; demoFill?: true; signedBy?: AgreementView["signedBy"]; form?: AgreementView["form"]; pdfUrl?: string; previousPdf?: AgreementView["previousPdf"]; look?: BrandLook }): AgreementView {
  const { doc, shown, answers } = o;
  const cash = (cents: number) => money(cents, doc.currency);
  const drawn = new Map(shown.parts.map((part) => [part.id, part]));
  const kept = new Map(shown.parts.flatMap((part) => (part.kind === "lines" ? part.lines : [])).map((line) => [line.id, line]));
  const parts = doc.parts.map((part): ViewPart => {
    const hidden: Hidden = drawn.get(part.id)?.hidden ? { hidden: true } : {};
    switch (part.kind) {
      case "heading":
      case "text":
      case "notice":
        return { kind: part.kind, id: part.id, text: part.text, ...hidden };
      case "lines":
        return {
          kind: "lines",
          id: part.id,
          ...(part.title ? { title: part.title } : {}),
          items: part.items.map((item) => {
            const line = kept.get(item.id);
            const qty = line?.qty ?? answers.qty?.[item.id] ?? item.qty;
            const kind = item.kind ?? "fixed";
            return {
              id: item.id,
              text: item.text,
              ...(qty === 1 && !item.unit && !item.qtyRange ? {} : { detail: `${qty}${item.unit ? ` ${unitWord(qty, item.unit)}` : ""} × ${cash(item.unitCents)}` }),
              amount: cash(line ? line.cents : qty * item.unitCents),
              on: Boolean(line),
              pick: kind === "optional" ? ("tick" as const) : kind === "choice" ? ("one" as const) : ("none" as const),
              ...(item.group ? { group: item.group } : {}),
              ...(item.qtyRange ? { qty: { ...item.qtyRange, value: qty, ...(item.unit ? { unit: unitWord(qty, item.unit) } : {}) } } : {}),
              ...(item.features?.length ? { features: item.features } : {}),
            };
          }),
        };
      case "choice":
        return { kind: "choice", id: part.id, ask: part.ask, options: part.options, ...(answers.choice?.[part.id] ?? part.picked ? { picked: answers.choice?.[part.id] ?? part.picked } : {}), ...hidden };
      case "field": {
        const value = answers.field?.[part.id];
        return {
          kind: "field",
          id: part.id,
          ask: part.ask,
          type: part.type,
          ...(value !== undefined ? { value } : {}),
          required: part.required !== false,
          ...("min" in part && part.min !== undefined ? { min: part.min } : {}),
          ...("max" in part && part.max !== undefined ? { max: part.max } : {}),
          ...("maxLength" in part && part.maxLength !== undefined ? { maxLength: part.maxLength } : {}),
          ...hidden,
        };
      }
      case "acknowledge":
        return { kind: "ack", id: part.id, text: part.text, ...hidden };
      case "schedule": {
        const settled = drawn.get(part.id);
        return {
          kind: "schedule",
          id: part.id,
          title: part.title ?? "Schedule",
          steps: (settled?.kind === "schedule" ? settled.steps : []).map((step) => ({
            // The step's id, so a note the reader's assistant left on it is drawn beside it.
            id: step.id,
            text: step.text,
            ...(step.due ? { due: step.date && step.date !== step.due ? `${step.date} · ${step.due}` : step.due } : {}),
            ...(step.cents !== undefined ? { amount: cash(step.cents) } : {}),
          })),
          ...hidden,
        };
      }
      // Refunds and terms are drawn as rows, the way a schedule is.
      case "ladder": {
        const settled = drawn.get(part.id);
        return {
          kind: "schedule",
          id: part.id,
          title: part.title ?? "Cancelling",
          steps: (settled?.kind === "ladder" ? settled.rungs : []).map((rung) => ({
            text: rung.span,
            ...(rung.until ? { due: `Cancel by ${rung.until}` } : {}),
            amount: refundSays(rung.percent),
          })),
          ...hidden,
        };
      }
      case "term": {
        const settled = drawn.get(part.id);
        const current = o.currentTerm?.id === part.id ? o.currentTerm : undefined;
        const term = settled?.kind === "term" ? settled.term : undefined;
        return {
          kind: "schedule",
          id: part.id,
          title: part.title ?? "Term",
          steps: current ? [
            { text: current.status, due: current.ends },
            ...(current.noticeBy ? [{ text: current.noticeEnds !== current.ends ? `Last day to give notice to end it ${current.noticeEnds}` : "Last day to give notice", due: current.timeZone ? `${current.noticeBy} (${zoneSays(current.timeZone)})` : current.noticeBy }] : []),
            ...(current.pending ? [{ text: current.pending.intent === "renew" ? `Renewal through ${current.pending.ends} requested` : "Early end requested" }] : []),
          ] : term
            ? [
                { text: term.says },
                ...(term.ends ? [{ text: term.renews ? "Renews" : "Ends", due: term.ends }] : []),
                ...(term.noticeBy ? [{ text: "Last day to give notice", due: term.noticeBy }] : []),
              ]
            : [],
          ...hidden,
        };
      }
    }
  });
  const priced = doc.parts.some((part) => part.kind === "lines");
  return {
    link: o.link,
    ...(o.review ? { review: o.review } : {}),
    ...(o.progress ? { progress: o.progress } : {}),
    ...(o.senderRevision ? { senderRevision: o.senderRevision } : {}),
    title: doc.title,
    from: doc.from.name,
    sub: `for ${doc.to.name} · ${doc.date}`,
    ...(o.closed ? { closed: o.closed } : {}),
    ...(o.closedState ? { closedState: o.closedState } : {}),
    ...(o.receipt ? { receipt: o.receipt } : {}),
    ...(o.agent ? { agent: o.agent } : {}),
    ...(o.look ? { look: o.look } : {}),
    parts,
    ...(priced
      ? {
          totals: [
            { label: "Subtotal", value: cash(shown.subtotalCents) },
            ...(doc.tax ? [{ label: doc.tax.label ?? "Tax", value: cash(shown.taxCents) }] : []),
            { label: "Total", value: cash(shown.totalCents), total: true },
          ],
        }
      : {}),
    todo: o.todo.map((p) => p.problem),
    toTick: o.toTick,
    ...(o.sender ? { sender: true as const } : {}),
    ...(o.notes ? { notes: o.notes } : {}),
    problems: o.problems.map((p) => p.problem),
    answers,
    signUrl: o.signUrl,
    ...(o.sign ? { sign: o.sign } : {}),
    ...(o.demoFill ? { demoFill: true as const } : {}),
    ...(o.signedBy ? { signedBy: o.signedBy } : {}),
    ...(o.form ? { form: o.form } : {}),
    ...(o.pdfUrl ? { pdfUrl: o.pdfUrl } : {}),
    ...(o.previousPdf ? { previousPdf: o.previousPdf } : {}),
  };
}

export function fixedChoices(view: AgreementView): string | undefined {
  if (!view.progress) return;
  const total = view.totals?.find(row => row.total)?.value;
  return "Someone has already signed. The choices are fixed for this version." + (total ? ` The total is ${total}.` : "");
}

const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; font: 14px/1.5 var(--font-sans, system-ui, sans-serif); color: var(--color-text-primary, light-dark(#16203a, #ecebe6)); background: var(--color-background-primary, light-dark(#fffdf8, #1c1c1c)); }
.soft { color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); }
.from { font-weight: 600; margin: 0; }
h1 { font: 500 24px/1.15 var(--font-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif); letter-spacing: -.005em; margin: 0 0 4px; }
h2 { font: 500 17px/1.3 var(--font-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif); margin: 20px 0 6px; }
.section-label { font: 650 13px/1.5 var(--font-sans, system-ui, sans-serif); margin: 14px 0 4px; }
p { margin: 0 0 8px; white-space: pre-wrap; }
/* The signer's ink: what the client picks, answers and signs is in it; the sender's print stays near-black. */
:root { --hand: light-dark(#2433a0, #a9b3f5); --on-hand: light-dark(#ffffff, #14172a); --hand-wash: light-dark(#eef0fb, #23263d); }
input[type=radio], input[type=checkbox] { accent-color: var(--hand); }
/* The sender's letterhead: their mark or name over one rule, in their colour when they have one. */
.head { margin-bottom: 14px; }
.head > :first-child { padding-bottom: 10px; margin-bottom: 14px; border-bottom: 1px solid currentColor; }
.branded .head > :first-child { border-bottom: 2px solid var(--brand-accent); }
/* The brand's spine, as on the client's page: its mark on a band of its cover colour across the card's head,
   the main buttons in that colour, and what the client picks in the brand's colour. */
.branded { --hand: var(--brand-accent); --hand-wash: color-mix(in srgb, var(--brand-accent) 9%, transparent); }
.spined .head > :first-child { margin: -16px -16px 16px; padding: 14px 16px; border: 0; background: var(--spine); color: var(--on-spine); }
.spined .head > :first-child .soft, .spined .head > p.from { color: var(--on-spine); }
.spined.dark-spine button:not(.plain):not(.link) { background: var(--spine); color: var(--on-spine); }
.spined:not(.dark-spine) button:not(.plain):not(.link) { background: var(--brand-accent); color: #fff; }
.signed-by { margin: 4px 0 16px; padding-top: 8px; border-top: 1px solid var(--color-border-secondary, light-dark(#c9c4b6, #4a4a46)); }
.signed-by .mark { display: block; width: 100%; max-width: 320px; aspect-ratio: 10 / 3; color: var(--color-text-primary, light-dark(#16203a, #ecebe6)); border-bottom: 1px solid currentColor; }
.signed-by p { margin: 4px 0 0; }
.delivery-issue { margin: 14px 0 4px; }
.delivery-issue p { padding-left: 12px; border-left: 3px solid #e2ad36; }
.delivery-issue span { display:block; overflow-wrap:anywhere; }
.recipient:has(> .delivery-issue) .letter-state { color: light-dark(#724200, #ffdb89); background: light-dark(#fff1cd,#463620); }
.delivery-issue + .full summary { font-weight:600; cursor:pointer; padding:10px 0; }
.notice, .closed, .problems { border-radius: var(--border-radius-md, 8px); padding: 8px 12px; margin: 0 0 12px; background: var(--color-background-secondary, light-dark(#f3f0e8, #2a2a28)); }
.problems { background: var(--color-background-danger, light-dark(#fdece4, #3d2219)); }
.row { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #333330)); }
.row label, .ask label { display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
.row .amount { white-space: nowrap; font-variant-numeric: tabular-nums; }
.row .off { opacity: .55; }
.detail, .due { display: block; font-size: 12px; }
.features { margin: 2px 0 0 22px; padding-left: 14px; font-size: 12px; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin: 6px 0 10px; }
.card { display: block; border: 1px solid var(--color-border-secondary, light-dark(#d9d5c9, #3a3a37)); border-radius: var(--border-radius-md, 8px); padding: 10px 12px; cursor: pointer; }
.card.on { border-color: currentColor; box-shadow: inset 0 0 0 1px currentColor; }
.card .name { font-weight: 600; display: flex; gap: 8px; align-items: baseline; }
.card .amount { font-size: 16px; font-weight: 700; display: block; margin: 2px 0; }
.card .features { margin-left: 0; }
.card > label { display: block; cursor: pointer; }
.ask { border-left: 3px solid var(--color-border-warning, #d9b657); padding: 4px 0 4px 10px; margin: 10px 0; }
.ask.done { border-left-color: var(--color-border-success, #2f8f62); }
.ask .q { font-weight: 600; margin-bottom: 4px; }
input[type=text], input[type=number], input[type=date], textarea { font: inherit; width: 100%; max-width: 320px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--color-border-secondary, light-dark(#c9c4b6, #4a4a46)); background: transparent; color: inherit; }
input.qty { width: 70px; }
.qty[aria-invalid=true] { border-color: var(--color-text-danger, light-dark(#a22b1b, #ffaca0)); }
.qty-error { color: var(--color-text-danger, light-dark(#a22b1b, #ffaca0)); }
.totals { margin: 12px 0 0 auto; max-width: 260px; font-variant-numeric: tabular-nums; }
.totals div { display: flex; justify-content: space-between; gap: 16px; padding: 2px 0; }
.totals .total { border-top: 2px solid currentColor; margin-top: 4px; padding-top: 6px; font-weight: 700; font-size: 16px; }
/* The reader's own assistant's notes: one line says whose they are, then each note with a numbered pin that also sits on its words in the agreement, under a highlighter mark. Amber for the parts to stop at, blue for the rest. */
.notes-head { margin: 0 0 10px; font-size: 12px; line-height: 1.35; color: var(--color-text-secondary, light-dark(#5f5d58, #a8a59c)); }
.notes-head p { margin: 0; }
.notes-head strong { color: inherit; font-weight: 650; color: var(--color-text-primary, inherit); }
.notes-head .sum { margin-top: 4px; font-size: 12.5px; color: var(--color-text-primary, inherit); }
.notes-lone { margin: 6px 0 12px; }
.note { display: grid; grid-template-columns: 20px minmax(0, 1fr); column-gap: 8px; align-items: start; margin: 2px 0 8px; font-size: 12.5px; line-height: 1.45; color: inherit; }
.note.blue { opacity: .9; }
.note .on { font-weight: 600; }
.note p { margin: 0; }
/* The words always take the wide column, pin or no pin. */
.note > .body { grid-column: 2; min-width: 0; }
.note strong { font-weight: 700; }
.pin { display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1; }
.pin.margin { width: 20px; height: 20px; font-size: 11px; }
.pin.text { width: 16px; height: 16px; font-size: 9.5px; margin-left: 2px; vertical-align: 5px; }
.pin.amber { background: #d9a441; color: #1b1b1a; }
.pin.blue { background: light-dark(#e8ebfa, #2a3160); color: light-dark(#2f45c8, #c9d0fa); }
mark.hl { color: inherit; padding: 0 1px; }
mark.hl.amber { background: linear-gradient(transparent 52%, rgb(217 164 65 / .45) 52%); }
mark.hl.blue { background: none; border-bottom: 2px dotted rgb(47 69 200 / .5); }
/* The ask is a quiet line under the note, not a pill: it keeps the note no taller than its clause. */
button.plain.note-ask { display: block; margin: 3px 0 0; padding: 0; border: 0; border-radius: 0; background: none; font-size: 12px; font-weight: 600; line-height: 1.4; color: light-dark(#2f45c8, #c9d0fa); text-align: left; }
button.plain.note-ask:hover { background: none; text-decoration: underline; text-underline-offset: 2px; }
/* On a wide card the notes sit in the margin beside their part, like comments. */
@media (min-width: 620px) {
  .noted .block { display: grid; grid-template-columns: minmax(0, 1fr) 236px; column-gap: 20px; align-items: start; }
  .noted .block .side .note { margin-top: 2px; }
}
/* On a narrow card the notes sit under their part on a little warm paper of their own. */
@media (max-width: 619px) {
  .block > .side:not(:empty) { margin: 6px 0 12px; padding: 10px 12px 2px; border-radius: 8px; background: light-dark(#f6f3ea, #2a2925); }
}
/* Laid out by floatNotes(): the parts keep their own heights, the notes float level with their words. */
#root.noted.float { position: relative; }
#root.noted.float .block { display: block; padding-right: 256px; }
#root.noted.float .notes-lone { margin-right: 256px; }
#root.noted.float .block > .side { position: absolute; right: 0; width: 236px; }
/* Uploaded pages: the top of the first one, then all of them once opened. */
.pages { margin: 12px 0 16px; }
.pages .sheets { position: relative; display: grid; gap: 12px; max-height: 420px; overflow: hidden; border: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #404146)); border-radius: 10px; }
.pages.open .sheets { max-height: none; overflow: visible; border: 0; border-radius: 0; }
.pages .sheet { background: #fff; }
.pages.open .sheet { border: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #404146)); border-radius: 6px; overflow: hidden; }
.pages canvas { display: block; width: 100%; height: auto; }
.pages .read { display: block; min-height: 40px; padding: 0; border: 0; background: none; font-size: 13px; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.foot { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
button { font: inherit; font-weight: 600; cursor: pointer; border: 0; border-radius: var(--border-radius-md, 8px); padding: 8px 14px; color: var(--color-text-inverse, light-dark(#fff, #16203a)); background: var(--color-background-inverse, light-dark(#16203a, #ecebe6)); }
button[disabled] { opacity: .45; cursor: default; }
/* The main buttons, what is picked and what is answered are in the signer's ink, whoever sent it. */
button:not(.plain):not(.link) { color: var(--on-hand); background: var(--hand); }
.row:has(input:checked) label, .row:has(input:checked) .amount { color: var(--hand); }
.card.on { border-color: var(--hand); box-shadow: inset 0 0 0 1px var(--hand); background: var(--hand-wash); }
.card.on .name, .card.on .amount { color: var(--hand); }
.ask.done { border-left-color: var(--hand); }
.ask input, .ask textarea { color: var(--hand); }
.letterhead { display: flex; align-items: center; gap: 10px; font-weight: 600; }
.letterhead.band { padding: 12px 14px; border-radius: var(--border-radius-md, 8px); }
.letterhead img { display: block; object-fit: contain; object-position: left center; }
.letterhead img.wordmark { height: 34px; max-width: 220px; }
.letterhead img.mark { height: 30px; width: 30px; border-radius: 6px; }
button.plain { font-weight: 500; color: inherit; background: transparent; border: 1px solid var(--color-border-secondary, light-dark(#c9c4b6, #55554f)); }
.go { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end; margin-left: auto; }
body:has(.recipient) { padding: 0; background: transparent; }
#root.recipient {
  --surface: light-dark(#fff,#242529); --muted: light-dark(#646568,#bdbec4);
  --color-border-secondary: light-dark(#e5e3dc,#404146);
  --color-background-tertiary: light-dark(#f3f2ed,#36373c);
  --color-text-secondary: var(--muted); --color-text-primary: light-dark(#191a1e,#faf9f5);
  --hand: light-dark(#1d1e23,#ffea88); --on-hand: light-dark(#fff,#202023);
  background: var(--surface); color: var(--color-text-primary); padding: 0 18px 16px;
  border: 1px solid var(--color-border-secondary); border-radius: 16px; overflow-wrap: anywhere;
}
.recipient .letter { margin: 0 -18px 8px; border-bottom: 1px solid var(--color-border-secondary); }
.recipient .letter h1 { font-weight: 690; }
.recipient .letter-state { white-space: nowrap; }
.recipient .row { padding-block: 10px; }
.recipient:not(.branded) .main > h2 { font: 650 15px/1.4 var(--font-sans, system-ui, sans-serif); }
.recipient .row .off { color: var(--muted); opacity: 1; }
.recipient :is(.block:has(+ .foot.review-actions), .terms .block:last-child) .main > div:last-child > .row:last-child { border: 0; padding-bottom: 0; }
.recipient .totals { margin-block: 12px 16px; }
.recipient .totals .total { border-top-width: 1px; align-items: baseline; }
.recipient .totals .total span:last-child { font-size: 20px; letter-spacing: -.025em; }
.recipient .ask { border-color: #ffdc42; padding-left: 12px; }
#root.receipt { --rule: var(--color-border-secondary); }
.receipt .letter { margin-bottom: 0; }
.receipt .letter:not(.custom) .letter-state { color: light-dark(#176343,#aae7c8); background: light-dark(#e8f7ee,#233f34); }
.receipt .block:has(.notice) { margin-top: 12px; }
.receipt .notice { margin: 0; background: var(--color-background-tertiary); font-size: 13px; }
.balance { margin-block: 16px 8px; color: var(--muted); font-size: 13px; }
.balance strong { display: inline-block; margin-right: 5px; font-size: 25px; line-height: 1.4; letter-spacing: -.035em; color: var(--color-text-primary); }
.balance progress { width: 100%; height: 6px; display: block; margin: 9px 0 0; border: none; border-radius: 8px; overflow: hidden; appearance: none; background: var(--rule); }
.balance progress::-webkit-progress-bar { background: var(--rule); }
.balance progress::-webkit-progress-value { background: light-dark(#218255,#81dab0); }
.balance progress::-moz-progress-bar { background: light-dark(#218255,#81dab0); }
.receipt .facts { font-variant-numeric: tabular-nums; margin: 0; }
.receipt .facts .row { align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
.receipt .facts dd { margin: 0 0 0 auto; text-align: right; font-weight: 620; }
.receipt .facts .detail { display: block; font-weight: 450; font-size: 13px; text-wrap: balance; }
.receipt .instalment dt { flex: 1 1 9rem; min-width: 0; font-weight: 600; }
.receipt .instalment time { display: block; margin-top: 2px; font-size: 13px; font-weight: 450; }
.receipt .instalment dd { font-size: 16px; }
.receipt .instalment dd span { font-weight: 500; font-size: 12px; }
.receipt .facts .late { color: light-dark(#a23b1d,#ffb094); }
.receipt .full summary { font-weight: 600; cursor: pointer; padding: 12px 0; }
.receipt .foot { margin: 0; border-top: 1px solid var(--rule); padding: 14px 0 0; gap: 10px; }
.receipt .foot button { font-size: 13px; padding: 9px 16px; }
.receipt .foot button:not(.plain) { margin-left: auto; }
.receipt button.review-term { padding: 0; min-height: 40px; font-size: 13px; font-weight: 600; background: none; color: inherit; text-decoration: underline; text-underline-offset: 3px; }
.receipt .term-links { display: flex; border-bottom: 1px solid var(--rule); flex-wrap: wrap; gap: 0 20px; }
@media(max-width:430px) {
  .receipt .facts { font-size: 13px; }
  .receipt .foot button { padding-inline: 12px; flex: 1 1 auto; }
}
.recipient .closed { background: var(--color-background-tertiary); margin-top: 12px; }
.recipient:has(> .letter:only-child) { padding-bottom: 0; }
.recipient > .letter:only-child { margin-bottom: 0; border-bottom: 0; }
.receipt .terms { padding-bottom: 12px; }
.recipient .foot button { border-radius: 22px; min-height: 42px; }
.recipient .foot button:not(.plain) { background: #ffe360; color: #1b1a12; }
.recipient .foot button:not(.plain):hover { background: #ffda35; }
.revision { background: var(--color-background-tertiary, light-dark(#f6f5f1,#36373c)); margin: 12px 0; padding: 10px 14px; border-radius: 10px; font-size: 13px; overflow-wrap: anywhere; }
.revision summary { font-weight: 650; cursor: pointer; }
.revision p { margin: 5px 0 0; }
.foot.review-actions { display: block; width: 100%; padding-top: 14px; border-top: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #444)); }
.review-actions .soft { font-size: 13px; margin-bottom: 12px; }
.review-actions .go { justify-content: space-between; }
.review-actions button { min-height: 42px; border-radius: 22px; padding-inline: 17px; }
.review-actions label { display: block; font-weight: 600; }
.review-actions textarea { display: block; max-width: none; width: 100%; padding: 10px 12px; margin: 8px 0; border-radius: 10px; border: 1px solid var(--color-border-secondary, light-dark(#c9c4b6, #55554f)); background: transparent; color: inherit; font: inherit; font-weight: 400; resize: vertical; }
@media (max-width: 410px) { .review-actions .go button { flex: 1 0 100%; } }
.thanks { margin: 14px 0 0; font-weight: 600; }
/* Signing: the signature block at the foot of the agreement, as on paper. */
.signing { margin-top: 22px; padding-top: 18px; border-top: 1px solid var(--color-border-secondary, light-dark(#d9d4c7, #45453f)); max-width: 480px; }
.signing .agree:not([hidden]) { display: flex; gap: 10px; align-items: baseline; margin: 0 0 6px; font: 15px/1.5 var(--font-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif); cursor: pointer; }
.signing .agree input { flex: none; width: 15px; height: 15px; margin: 0; position: relative; top: 2px; }
.signing .who { border: 0; padding: 0; margin: 10px 0 0; }
.signing .who legend { padding: 0; margin-bottom: 4px; font-weight: 600; }
.signing .who label { display: flex; gap: 8px; align-items: baseline; margin: 3px 0; }
.signing .line { position: relative; margin-top: 4px; color: var(--hand); background: linear-gradient(var(--color-text-primary, light-dark(#16203a, #ecebe6)), var(--color-text-primary, light-dark(#16203a, #ecebe6))) 0 78% / 100% 1px no-repeat; }
.signing .line .x { position: absolute; left: 2px; top: calc(78% - 26px); font: 300 22px/1 var(--font-serif, Georgia, serif); color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); pointer-events: none; }
.signing .line .hint { position: absolute; left: 30px; top: calc(78% - 24px); font-size: 13px; color: var(--color-text-secondary, light-dark(#8a8f9c, #8d8c86)); pointer-events: none; transition: opacity .2s; }
.signing .line.inked .hint { opacity: 0; }
.signing .line .clear { position: absolute; right: 0; top: calc(78% - 26px); font-size: 12px; }
.signing .pad { display: block; width: 100%; aspect-ratio: 10 / 3; touch-action: none; cursor: crosshair; color: var(--hand); }
.signing .under { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: calc(-6.6% + 4px); position: relative; }
.signing .under input { flex: 1; min-width: 0; padding: 2px 0; border: 0; border-bottom: 1px dashed transparent; border-radius: 0; background: transparent; color: var(--hand); font: 15px/1.4 var(--font-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif); }
.signing .under input:hover, .signing .under input:focus { border-bottom-color: var(--color-border-secondary, light-dark(#c9c4b6, #55554f)); outline: none; }
.signing .under input::placeholder { color: var(--color-text-secondary, light-dark(#8a8f9c, #8d8c86)); }
.signing .under .date { font-size: 13px; color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); white-space: nowrap; }
.signing .go { margin-top: 22px; display: block; }
/* signing in the card */
.signing .otp { flex: 1; min-width: 0; }
.signing .otp .said { display: flex; gap: 10px; align-items: baseline; font-size: 13px; color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); margin-bottom: 6px; }
.signing .otp input { --cell: 30px; width: calc(var(--cell) * 6 + 16px); padding: 4px 0 6px calc((var(--cell) - 8px - 1ch) / 2); border: 0; border-radius: 0; outline: none; color: var(--hand); font: 500 21px/1.2 ui-monospace, "Geist Mono", "SF Mono", Menlo, monospace; letter-spacing: calc(var(--cell) - 1ch); background: repeating-linear-gradient(90deg, var(--color-border-secondary, light-dark(#b9b3a4, #5c5c55)) 0 calc(var(--cell) - 8px), transparent calc(var(--cell) - 8px) var(--cell)) 0 100% / calc(var(--cell) * 6 - 8px) 1.5px no-repeat; }
.signing .otp input:focus { background-image: repeating-linear-gradient(90deg, var(--hand) 0 calc(var(--cell) - 8px), transparent calc(var(--cell) - 8px) var(--cell)); }
/* end of signing in the card */
.signing .row-go { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 14px 18px; }
.signing .links { display: flex; flex-wrap: wrap; gap: 18px; margin-top: 16px; }
.signing .row-go .sign { margin-left: auto; min-width: 132px; padding: 11px 22px; font-size: 15px; border-radius: 999px; }
.signing .said-wrong { margin: 10px 0 0; color: light-dark(#a8361b, #f2a48c); font-size: 13px; }
button.link { padding: 0; border: 0; border-radius: 0; background: none; color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); font-weight: 500; font-size: 13px; text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); text-underline-offset: 3px; }
button.link:hover { color: var(--color-text-primary, light-dark(#16203a, #ecebe6)); opacity: 1; }
.signing.compact .pad { max-width: none; }
@media (max-width: 440px) { .signing .row-go .sign { flex: 1 1 100%; } }
/* signing in the card */
@media (max-width: 440px) { .signing .otp .said { flex-wrap: wrap; } }
/* end of signing in the card */
.busy { opacity: .6; }
button, .card { transition: opacity .15s, border-color .15s, background-color .15s, box-shadow .15s; }
.card:hover { border-color: var(--hand); }
button:not([disabled]):hover { opacity: .9; }
:focus-visible { outline: 2.5px solid var(--hand); outline-offset: 2px; border-radius: 4px; }
.card:has(input:focus-visible) { outline: 2.5px solid var(--hand); outline-offset: 2px; }
`;

// Plain script, no build step: it runs as written inside the host's frame.
const SCRIPT = `
(function () {
  ${LETTER_SCRIPT}
  var root = document.getElementById("root");
  var pending = {};
  var nextId = 1;
  var view = null;
  var asking = 0, readerSession = 0, fieldGeneration = 0;
  var lastDelivery = "";
  var pendingAnswers = null;
  // Only valid quantities reach the server. Keep unfinished corrections local
  // when a different answer redraws the same version.
  var invalidQty = new Map();
  // Held by the card alone: the pass that lets it ask to sign, the statements ticked, and the signing under way.
  var pass = null;
  var acks = {};
  var signing = null;
  var thanks = "";
  var demoTicked = false;
  var demoMode = false;
  // How the card reaches the server. First straight to the reader's connector,
  // which is the same call the host would make and needs no host in between.
  // Where the host's frame does not allow that, through the host. A host that
  // never answers is told to the person instead of leaving the card stuck.
  var direct = null;
  function viaHost(name, args) {
    return new Promise(function (resolve, reject) {
      var late = setTimeout(function () { reject(new Error("Your chat app did not answer.")); }, 20000);
      var call = window.openai && typeof window.openai.callTool === "function"
        ? Promise.resolve().then(function () { return window.openai.callTool(name, args); })
        : request("tools/call", { name: name, arguments: args }).then(function (reply) {
          if (reply.result) return reply.result;
          throw new Error((reply.error && reply.error.message) || "Your chat app would not pass that on.");
        });
      call.then(resolve, reject).finally(function () {
        clearTimeout(late);
      });
    });
  }
  function serverRequest(method, params) {
    return fetch(new URL(view.link).origin + "/mcp/reader", {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: method, params: params })
    }).then(function (response) { return response.json(); }).then(function (reply) {
      if (!reply || !reply.result) throw new Error((reply && reply.error && reply.error.message) || "That did not work.");
      return reply.result;
    });
  }
  function callTool(name, args) {
    var session = readerSession;
    var straight = direct !== false && view && !view.sender && typeof fetch === "function" && /^https?:\\/\\//.test(view.link);
    function serverTool() {
      if (readerSession !== session) return {};
      return serverRequest("tools/call", { name: name, arguments: args });
    }
    function hostTool() {
      if (readerSession !== session) return {};
      direct = false;
      return viaHost(name, args);
    }
    var call;
    if (!straight) call = viaHost(name, args);
    else if (direct === true) call = serverTool();
    else if (name === "try_answers") call = serverTool().then(function (result) { if (readerSession === session) direct = true; return result; }, hostTool);
    // On the first write, test the connection with a ping. Losing the reply
    // to a signature or code request must never send it a second time.
    else call = serverRequest("ping", {}).then(function () { if (readerSession === session) direct = true; return serverTool(); }, hostTool);
    return call.then(function (result) {
      if (session === readerSession && !withdrawn(result && result.structuredContent)) keep(result && result._meta);
      return result || {};
    });
  }
  // A price reply belongs to the view that requested it, including when
  // the host reuses this frame for another agreement or a request card.
  function stopReader() {
    readerSession++;
    asking++;
    pendingAnswers = null;
    sending(false);
    direct = null;
    pass = null;
    signing = null;
    thanks = "";
    lastDelivery = "";
  }
  function keep(meta) {
    if (meta && typeof meta["yesdoc/pass"] === "string") pass = meta["yesdoc/pass"];
  }
  function wordsOf(result) {
    var first = result && Array.isArray(result.content) && result.content[0];
    return (first && first.text) || "That did not work. Try again, or open the page.";
  }
  /** True when the reader can sign in this card. */
  function here() { return Boolean(view && view.sign && pass && !view.sender && !view.closed); }
  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve) {
      pending[id] = resolve;
      post({ jsonrpc: "2.0", id: id, method: method, params: params });
    });
  }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function input(type, name, value) {
    var node = document.createElement("input");
    node.type = type;
    node.name = name;
    if (value !== undefined) node.value = String(value);
    return node;
  }
  function features(points) {
    var ul = el("ul", "features");
    points.forEach(function (point) { ul.appendChild(el("li", "", point)); });
    return ul;
  }
  /** The reader's assistant's notes on a part or line, each with its numbered pin and, where it has one, a button to ask for the change. "about" names a line inside a part. */
  var MONEY = /((?:[A-Z]{1,3})?[$€£¥]\\s?\\d[\\d,]*(?:\\.\\d{1,2})?(?:\\s?(?:k|K|million|m)\\b)?)/;
  function tone(one) { return one.flag === "attention" ? "amber" : "blue"; }
  function pinOf(one, where) {
    var p = el("span", "pin " + tone(one) + " " + where, String(one.n || ""));
    p.setAttribute("aria-hidden", "true");
    return p;
  }
  function withMoney(node, text) {
    String(text).split(MONEY).forEach(function (bit, i) {
      if (i % 2) node.appendChild(el("strong", "", bit));
      else if (bit) node.appendChild(document.createTextNode(bit));
    });
  }
  function followUp(text) {
    if (window.openai && typeof window.openai.sendFollowUpMessage === "function")
      return Promise.resolve().then(function () { return window.openai.sendFollowUpMessage({ prompt: text }); });
    return request("ui/message", { role: "user", content: [{ type: "text", text: text }] }).then(function (reply) {
      if (reply.error || !reply.result || reply.result.isError) throw new Error("Chat unavailable");
    });
  }
  function askFor(one, id) {
    var text = "Draft a request about part " + id + " of this agreement. The suggested request is " + JSON.stringify(one.ask) + ". Show me the exact message and who could see it. Wait for my approval before sending anything.";
    return followUp(text);
  }
  // The uploaded pages are the agreement, so the card shows them. Kept across redraws.
  var paper = null;
  function pages(form) {
    if (paper && paper.url === form.url) return paper.node;
    var node = el("section", "pages"), sheets = el("div", "sheets"), count = 0;
    var first = el("div", "sheet");
    first.style.aspectRatio = "8.5 / 11";
    sheets.appendChild(first);
    node.append(sheets);
    paper = { url: form.url, node: node };
    var file = null;
    function open() {
      file = file || (async function () {
        var lib = await import(form.pdfjs);
        globalThis.pdfjsWorker = await import(form.worker);
        return lib.getDocument({ url: form.url, isEvalSupported: false }).promise;
      })();
      return file;
    }
    async function render(sheet, n) {
      var page = await (await open()).getPage(n), plain = page.getViewport({ scale: 1 });
      sheet.style.aspectRatio = plain.width + " / " + plain.height;
      var scale = Math.min((sheet.clientWidth || 600) * Math.min(window.devicePixelRatio || 1, 2) / plain.width, 3000 / Math.max(plain.width, plain.height));
      var view = page.getViewport({ scale: scale }), canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Page " + n);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
      sheet.replaceChildren(canvas);
      size();
    }
    function failed() {
      file = null;
      node.replaceChildren(el("p", "soft", "The pages couldn’t be shown here. Open the agreement to read them."));
      size();
    }
    // A page is drawn when it comes near, so a long form costs nothing until it is read.
    var near = new IntersectionObserver(function (seen) {
      seen.forEach(function (one) {
        if (!one.isIntersecting) return;
        near.unobserve(one.target);
        render(one.target, Array.prototype.indexOf.call(sheets.children, one.target) + 1).then(function () {
          if (!count) { count = 1; open().then(offer); }
        }).catch(failed);
      });
    }, { rootMargin: "600px" });
    near.observe(first);
    function offer(doc) {
      var says = doc.numPages === 1 ? "Read the whole page" : "Read all " + doc.numPages + " pages";
      var read = el("button", "plain read", says);
      read.type = "button";
      function show(all) {
        node.classList.toggle("open", all);
        read.textContent = all ? "Show less" : says;
        while (all && sheets.children.length < doc.numPages) {
          var sheet = el("div", "sheet");
          sheet.style.aspectRatio = first.style.aspectRatio;
          sheets.appendChild(sheet);
          near.observe(sheet);
        }
        while (!all && sheets.children.length > 1) sheets.lastChild.remove();
        size();
      }
      read.addEventListener("click", function () {
        var all = !node.classList.contains("open");
        show(all);
        if (all) openUp(true, function () { show(false); });
      });
      node.appendChild(read);
      size();
    }
    return node;
  }
  // This button can only draft a follow-up in the host. It never calls ask_sender.
  var draft = null;
  function reviewActions(foot, v, open, hint) {
    foot.classList.add("review-actions");
    var status = el("p", "soft", hint);
    status.setAttribute("role", "status");
    var go = el("div", "go");
    function button(label, plain, fn) {
      var b = el("button", plain ? "plain" : "", label);
      b.type = "button";
      b.addEventListener("click", fn);
      go.appendChild(b);
      return b;
    }
    function show(edit) {
      foot.textContent = "";
      go.textContent = "";
      if (!edit) {
        status.textContent = draft && draft.done ? "Draft requested in chat. Nothing sent to the sender." : hint;
        button("Suggest a change", true, function () {
          draft = { text: "" };
          show(true);
        });
        go.appendChild(open);
      } else {
        var current = draft;
        var label = el("label", "", "What would you like to change?");
        var input = el("textarea");
        input.rows = 3;
        input.maxLength = 1000;
        input.value = current.text;
        label.appendChild(input);
        foot.appendChild(label);
        status.textContent = "Review the draft in chat before sending. Anyone with the agreement link can see a sent request and reply.";
        var cancel = button("Cancel", true, function () { draft = null; show(false); go.firstChild.focus(); });
        var submit = button("Draft in chat", false, function () {
          current.busy = true;
          disable();
          var prompt = "Draft a change to " + v.link.split("/notes/")[0] + " (revision " + v.review.revision + "). My request is " + JSON.stringify(current.text.trim()) + ". Show me the exact message, the proposed edit and who could see it. Wait for my approval before sending anything.";
          var timer = setTimeout(failed, 10000);
          function failed() {
            clearTimeout(timer);
            if (current !== draft || current.done) return;
            current.busy = false;
            status.textContent = "Couldn’t confirm the draft. Check the chat or paste your suggestion there. Nothing was sent to the sender.";
            disable();
            size();
          }
          followUp(prompt).then(function () {
            clearTimeout(timer);
            if (current !== draft) return;
            current.done = true;
            show(false);
          }, failed);
        });
        function disable() {
          input.disabled = cancel.disabled = !!current.busy;
          submit.disabled = !!current.busy || !current.text.trim();
        }
        input.addEventListener("input", function () { current.text = input.value; disable(); });
        disable();
      }
      foot.appendChild(status);
      foot.appendChild(go);
      if (input && foot.isConnected) input.focus({ preventScroll: true });
      size();
    }
    show(draft && !draft.done);
  }
  var unnumbered = 0;
  function notesOn(id, about) {
    var list = view && view.notes && view.notes.at && view.notes.at[id];
    var box = document.createDocumentFragment();
    if (!Array.isArray(list)) return box;
    list.forEach(function (one) {
      // A note left without a number still gets one, counted down the card, so it always has its pin.
      if (!one.n) one.n = ++unnumbered;
      var note = el("div", "note " + tone(one) + (one.flag === "attention" ? " attention" : ""));
      if (one.n) note.appendChild(pinOf(one, "margin"));
      var body = el("div", "body");
      var words = el("p");
      if (about && !one.phrase) words.appendChild(el("span", "on", about + ": "));
      withMoney(words, one.note);
      body.appendChild(words);
      if (one.ask && !view.sender) {
        var ask = el("button", "plain note-ask", one.ask + " →");
        ask.type = "button";
        ask.addEventListener("click", function () {
          ask.disabled = true;
          askFor(one, id).then(function () { ask.textContent = "Draft requested in chat"; }, function () { ask.disabled = false; });
        });
        body.appendChild(ask);
      }
      note.appendChild(body);
      box.appendChild(note);
    });
    return box;
  }
  /** Marks a note's words in the part, with its pin. */
  function markPhrases(node, ids) {
    ids.forEach(function (id) {
      var list = view && view.notes && view.notes.at && view.notes.at[id];
      if (!Array.isArray(list)) return;
      list.forEach(function (one) {
        if (!one.phrase) return;
        var want = String(one.phrase).toLowerCase();
        var walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
        for (var t = walk.nextNode(); t; t = walk.nextNode()) {
          if (t.parentElement && t.parentElement.closest("textarea,option,button,mark,.clause-extra,.clause-updated")) continue;
          var at = t.nodeValue.toLowerCase().indexOf(want);
          if (at < 0) continue;
          var hit = t.splitText(at);
          hit.splitText(one.phrase.length);
          var mark = el("mark", "hl " + tone(one));
          hit.parentNode.insertBefore(mark, hit);
          mark.appendChild(hit);
          mark.parentNode.insertBefore(pinOf(one, "text"), mark.nextSibling);
          return;
        }
      });
    });
  }
  /** The answers, with one changed. */
  function answer(kind, id, value) {
    var next = JSON.parse(JSON.stringify(pendingAnswers || view.answers || {}));
    next[kind] = next[kind] || {};
    if (value === undefined) delete next[kind][id];
    else next[kind][id] = value;
    send(next);
  }
  function holdActions() {
    var foot = root.querySelector(".foot");
    if (!foot) return;
    foot.querySelectorAll("button").forEach(function (button) { button.disabled = true; });
    var status = foot.querySelector(".soft");
    if (status && invalidQty.size) status.textContent = "Check the highlighted quantity. Totals still use the last valid amounts.";
    else if (status && pendingAnswers) status.textContent = "Updating the agreement…";
  }
  function send(answers) {
    var mine = ++asking;
    pendingAnswers = answers;
    root.classList.add("busy");
    holdActions();
    callTool("try_answers", { link: view.link, answers: answers, perspective: view.sender ? undefined : "reader" }).then(function (result) {
      if (mine !== asking) return;
      var data = result && result.structuredContent;
      if (result.isError || !data || !data.view) return failed(result.isError ? wordsOf(result) : "");
      pendingAnswers = null;
      root.classList.remove("busy");
      draw(data.view);
    }, failed);
    // Hosted builds omit all signing code. Recovering a preview must work
    // independently of signing, with the choices and handoff in sync.
    function failed(problem) {
      if (mine !== asking) return;
      root.classList.remove("busy");
      // The field's change/blur handler will submit both edits together.
      if (document.activeElement && document.activeElement.dataset.editing) return;
      pendingAnswers = null;
      draw(view);
      var detail = typeof problem === "string" ? problem : problem && problem.message;
      var issue = el("p", "problems", detail ? detail + " Try again, or open the page." : "Couldn’t update the agreement. Previous choices restored. Try again.");
      issue.setAttribute("role", "alert");
      root.insertBefore(issue, root.querySelector(".foot"));
      floatNotes();
      size();
    }
  }
  function lines(part) {
    var box = el("div");
    if (part.title) box.appendChild(el("h2", "section-label soft", part.title));
    var groups = {};
    part.items.forEach(function (item) {
      if (view.progress || (view.receipt && view.closed)) {
        var line = el("div", "row");
        var what = el("div", "", item.text);
        if (item.on && item.detail) what.appendChild(el("span", "detail soft", item.detail));
        if (item.features) what.appendChild(features(item.features));
        line.append(what, el("span", item.on ? "amount" : "soft", item.on ? item.amount : "Excluded"));
        box.appendChild(line);
        clause(line, item);
        return;
      }
      if (item.pick === "one" && item.group) {
        var compare = part.items.some(function (other) { return other.group === item.group && other.features; });
        if (compare) {
          if (groups[item.group]) return groups[item.group].appendChild(card(item));
          box.appendChild(el("p", "soft", item.group + ": pick one"));
          groups[item.group] = el("div", "cards");
          box.appendChild(groups[item.group]);
          return groups[item.group].appendChild(card(item));
        }
      }
      var priced = row(item);
      box.appendChild(priced);
      clause(priced, item);
    });
    return box;
  }
  function picker(item) {
    if (item.pick === "tick") {
      var tick = input("checkbox", "on." + item.id);
      tick.checked = item.on;
      tick.addEventListener("change", function () { answer("on", item.id, tick.checked); });
      return tick;
    }
    if (item.pick === "one") {
      var one = input("radio", "group." + item.group);
      one.checked = item.on;
      one.addEventListener("change", function () { answer("group", item.group, item.id); });
      return one;
    }
    return null;
  }
  function qty(item) {
    var wrap = el("span", "detail soft");
    var box = input("number", "qty." + item.id, invalidQty.has(item.id) ? invalidQty.get(item.id) : item.qty.value);
    box.className = "qty";
    box.setAttribute("aria-label", "Quantity for " + item.text);
    box.required = true;
    box.min = item.qty.min;
    box.max = item.qty.max;
    var range = item.qty.min + " to " + item.qty.max;
    var error = el("span", "qty-error");
    error.id = "qty-error-" + item.id;
    box.setAttribute("aria-describedby", error.id);
    function validate() {
      if (box.validity.valid) {
        invalidQty.delete(item.id);
        box.removeAttribute("aria-invalid");
        error.removeAttribute("role");
        error.textContent = "";
        return true;
      }
      invalidQty.set(item.id, box.value);
      box.setAttribute("aria-invalid", "true");
      error.setAttribute("role", "alert");
      error.textContent = " Enter a whole number from " + range + ".";
      return false;
    }
    validate();
    box.addEventListener("input", function () {
      validate();
      // A valid edit still needs a fresh preview before signing or opening.
      holdActions();
    });
    editField(box, function () {
      if (validate()) answer("qty", item.id, box.valueAsNumber);
    });
    wrap.appendChild(box);
    wrap.appendChild(document.createTextNode(" " + (item.qty.unit || "") + " (" + range + ")"));
    wrap.appendChild(error);
    return wrap;
  }
  function row(item) {
    var line = el("div", "row");
    var what = el("div");
    var label = el("label");
    var pick = picker(item);
    if (pick) label.appendChild(pick);
    label.appendChild(el("span", "", item.text));
    what.appendChild(label);
    if (item.qty) what.appendChild(qty(item));
    else if (item.detail) what.appendChild(el("span", "detail soft", item.detail));
    if (item.features) what.appendChild(features(item.features));
    line.appendChild(what);
    line.appendChild(el("span", "amount" + (item.on ? "" : " off"), item.amount));
    return line;
  }
  function card(item) {
    // Keep the editable quantity outside the radio's label.
    var separate = item.qty || (view.review && !view.closed);
    var box = el(separate ? "div" : "label", "card" + (item.on ? " on" : ""));
    var choice = separate ? box.appendChild(el("label")) : box;
    var name = el("span", "name");
    name.appendChild(picker(item));
    name.appendChild(el("span", "", item.text));
    choice.appendChild(name);
    choice.appendChild(el("span", "amount", item.amount));
    if (item.features) choice.appendChild(features(item.features));
    if (item.qty) box.appendChild(qty(item));
    clause(box, item);
    return box;
  }
  function ask(part) {
    var closed = Boolean(view.closed);
    if ((view.progress || (closed && view.receipt)) && part.kind !== "ack") {
      var selected = part.kind === "choice" ? part.options.find(function (o) { return o.id === part.picked; }) : null;
      var fixed = el("div", "row");
      fixed.append(el("span", "", part.ask), el("strong", "", selected ? selected.text : part.value == null ? "—" : part.type === "date" ? inWords(part.value) : part.value));
      return fixed;
    }
    var done = part.kind === "choice" ? Boolean(part.picked) : part.value !== undefined || !part.required;
    var box = el("div", "ask" + (done ? " done" : ""));
    if (part.kind === "ack") {
      if (here()) {
        // Ticked by the person, here. The tick stays in the card until they sign: the model never sees or sets it.
        box.className = "ask" + (acks[part.id] ? " done" : "");
        var agree = el("label");
        var tick = input("checkbox", "ack." + part.id);
        tick.checked = Boolean(acks[part.id]);
        tick.addEventListener("change", function () { acks[part.id] = tick.checked; draw(view); });
        agree.appendChild(tick);
        agree.appendChild(el("span", "", part.text));
        box.appendChild(agree);
        return box;
      }
      box.className = closed ? "ask done" : "ask";
      box.appendChild(el("div", "", part.text));
      box.appendChild(el("div", "detail soft", closed ? "" : view.sender ? "Your client ticks this themselves, before they sign." : "Confirm this on YesDoc before signing."));
      return box;
    }
    box.appendChild(el("div", "q", part.ask + (part.kind === "field" && !part.required ? " (optional)" : "")));
    if (part.kind === "choice") {
      part.options.forEach(function (option) {
        var label = el("label");
        var one = input("radio", "choice." + part.id);
        one.checked = part.picked === option.id;
        one.addEventListener("change", function () { answer("choice", part.id, option.id); });
        label.appendChild(one);
        label.appendChild(el("span", "", option.text));
        box.appendChild(label);
      });
      return box;
    }
    var field = input(part.type === "number" ? "number" : part.type === "date" ? "date" : "text", "field." + part.id, part.value);
    field.setAttribute("aria-label", part.ask);
    if (part.min !== undefined) field.min = part.min;
    if (part.max !== undefined) field.max = part.max;
    if (part.maxLength) field.maxLength = part.maxLength;
    editField(field, function () {
      var raw = field.value.trim();
      answer("field", part.id, raw === "" ? undefined : part.type === "number" ? Number(raw) : raw);
    });
    box.appendChild(field);
    return box;
  }
  function editField(field, commit) {
    // Replacing a focused input can fire change/blur synchronously. Never
    // submit a removed field (or its error) against the next agreement.
    var generation = fieldGeneration;
    function save() {
      delete field.dataset.editing;
      if (view && generation === fieldGeneration) commit();
    }
    field.addEventListener("input", function () { field.dataset.editing = "1"; });
    field.addEventListener("change", save);
    field.addEventListener("blur", function () { if (field.dataset.editing) save(); });
  }
  function schedule(part) {
    var box = el("div", "schedule-steps");
    box.appendChild(el("h2", "section-label soft", part.title));
    part.steps.forEach(function (step) {
      var line = el("div", "row");
      var what = el("div");
      what.appendChild(el("span", "", step.text));
      if (step.due) what.appendChild(el("span", "due soft", inWords(step.due)));
      line.appendChild(what);
      line.appendChild(el("span", "amount", step.amount || ""));
      box.appendChild(line);
      clause(line, step);
    });
    return box;
  }
  /* signing in the card */
  /** Sign here: the answers and ticks become the version to sign. */
  function begin() {
    if (pendingAnswers || root.inert || invalidQty.size) return;
    var reading = view;
    var answers = JSON.parse(JSON.stringify(view.answers || {}));
    answers.ack = {};
    view.parts.forEach(function (part) { if (part.kind === "ack" && !part.hidden && acks[part.id]) answers.ack[part.id] = true; });
    sending(true);
    callTool("card_start_signing", { link: view.link, pass: pass, rev: view.sign.rev, answers: answers }).then(function (result) {
      if (view !== reading) return;
      sending(false);
      var data = result.structuredContent;
      if (result.isError || !data || !data.signing) {
        if (data && data.code === "review_frozen" && data.view) {
          acks = {};
          thanks = wordsOf(result);
          draw(data.view);
          thanks = "";
          return;
        }
        if (refreshSigning(result)) return;
        thanks = ""; return fail(wordsOf(result));
      }
      thanks = "";
      signing = { n: data.signing.n, consent: data.signing.consent, pdf: data.signing.pdf, signers: data.signing.signers || [], signer: "", name: "", agree: false, strokes: [], code: "", error: "" };
      if (signing.signers.length === 1) signing.signer = signing.signers[0].id;
      draw(data.signing.view || view);
      if (data.signing.fill) fillSigning(signing, data.signing.fill);
    }, function () { if (view !== reading) return; sending(false); fail("That did not work. Try again, or open the page."); });
  }
  // The front page's sample only: the card types the name, draws a signature
  // and asks for the code by itself, so the viewer just watches and presses Sign.
  function fillSigning(which, fill) {
    var name = String(fill.name || "");
    var strokes = Array.isArray(fill.strokes) ? fill.strokes : [];
    which.agree = true;
    var tick = root.querySelector('.signing .agree input');
    if (tick) tick.checked = true;
    var typed = 0;
    function typeName() {
      if (signing !== which) return;
      if (typed < name.length) {
        typed += 1;
        which.name = name.slice(0, typed);
        var box = root.querySelector('input[name="name"]');
        if (box) box.value = which.name;
        return setTimeout(typeName, 45);
      }
      drawMark(0, 0);
    }
    function drawMark(line, at) {
      if (signing !== which) return;
      if (line >= strokes.length) return sendCode();
      if (at === 0) which.strokes.push([]);
      var stroke = which.strokes[which.strokes.length - 1];
      var next = Math.min(strokes[line].length, at + 6);
      for (var i = at; i < next; i++) stroke.push(strokes[line][i]);
      if (which.repaint) which.repaint();
      if (next < strokes[line].length) setTimeout(function () { drawMark(line, next); }, 16);
      else setTimeout(function () { drawMark(line + 1, 0); }, 40);
    }
    setTimeout(typeName, 400);
  }
  function fail(words) {
    if (signing) signing.error = words;
    else thanks = words;
    draw(view);
    if (!signing) thanks = "";
  }
  /* end of signing in the card */
  function sending(on) {
    root.inert = on;
    root.setAttribute("aria-busy", String(on));
    root.classList.toggle("busy", on);
  }
  /* signing in the card */
  function refreshSigning(result) {
    var data = result && result.structuredContent;
    if (!data || !/^(expired|revised|not_frozen|superseded|code_superseded|signed|signing_started|already_signed)$/.test(data.code || "")) return false;
    signing = null;
    acks = {};
    thanks = wordsOf(result) + " Review the agreement again before signing.";
    draw(view);
    send({});
    return true;
  }
  function sendCode() {
    if (root.inert) return;
    if (signing.signers.length > 1 && !signing.signer) return fail("Say who is signing.");
    var which = signing;
    sending(true);
    callTool("card_send_code", { link: view.link, pass: pass, n: signing.n, signer: signing.signer || undefined }).then(function (result) {
      if (signing !== which) return;
      sending(false);
      var data = result.structuredContent;
      if (result.isError || !data || !data.challenge) { if (!refreshSigning(result)) fail(wordsOf(result)); return; }
      signing.challenge = data.challenge;
      signing.code = "";
      signing.sentTo = data.sentTo;
      signing.demoCode = data.demoCode;
      signing.error = "";
      draw(view);
      if (signing.demoCode) fillDemoCode(signing, String(signing.demoCode));
    }, function () { if (signing !== which) return; sending(false); fail("The code could not be sent. Try again."); });
  }
  // In demo mode nothing is emailed, so the card types the code in itself, a
  // moment later, the way a phone fills a code from a text.
  function fillDemoCode(which, digits) {
    var typed = 0;
    setTimeout(function step() {
      if (signing !== which || typed >= digits.length) return;
      typed += 1;
      which.code = digits.slice(0, typed);
      var box = root.querySelector('input[name="code"]');
      if (box) box.value = which.code;
      if (which.ready) which.ready();
      if (typed < digits.length) setTimeout(step, 90);
    }, 900);
  }
  function expectedSignerName() {
    if (!signing) return "";
    var chosen = signing.signers.find(function (one) { return one.id === signing.signer; }) || (signing.signers.length === 1 ? signing.signers[0] : null);
    return chosen ? chosen.name : "";
  }
  function sameCardName(typed, expected) {
    var norm = function (value) { return String(value || "").trim().replace(/\\s+/g, " ").toLowerCase(); };
    return Boolean(norm(typed)) && norm(typed) === norm(expected);
  }
  function signNow() {
    if (root.inert) return;
    // On the sample the code is filling itself in: use all of it.
    if (signing.demoCode) signing.code = String(signing.demoCode);
    var points = signing.strokes.reduce(function (sum, stroke) { return sum + stroke.length; }, 0);
    if (!signing.agree) return fail("Tick that you agree before signing.");
    if (!signing.name.trim()) return fail("Type your name.");
    if (points < 2) return fail("Draw your signature in the box.");
    if (signing.code.length !== 6) return fail("Type the six-digit code from your email.");
    var expected = expectedSignerName();
    if (expected && !sameCardName(signing.name, expected) && !signing.confirmName)
      return fail("You typed " + signing.name.trim() + ", but this agreement was sent to " + expected + ". Check the name, or confirm you want to sign as " + signing.name.trim() + ".");
    var which = signing;
    sending(true);
    callTool("card_sign", { link: view.link, pass: pass, challenge: signing.challenge, code: signing.code, name: signing.name, mark: signing.strokes, agree: true, confirmName: Boolean(signing.confirmName) }).then(function (result) {
      if (signing !== which) return;
      sending(false);
      var data = result.structuredContent;
      if (result.isError || !data || !data.signed) {
        if (data && data.code === "name_mismatch") signing.confirmName = false;
        if (refreshSigning(result)) return;
        // A code that can no longer be used: back to asking for one.
        if (data && /^code_(missing|expired|used|locked|unavailable)$/.test(data.code || "")) {
          signing.challenge = null;
          signing.code = "";
          signing.demoCode = "";
        }
        return fail(wordsOf(result));
      }
      signing = null;
      acks = {};
      thanks = data.say || "Signed. Thank you.";
      // The assistant hears that its person signed, and nothing else.
      if (!window.openai) request("ui/update-model-context", { content: [{ type: "text", text: "Your person signed this agreement themselves, in the card." }] });
      if (data.view) draw(data.view);
      thanks = "";
    }, function () { if (signing !== which) return; sending(false); fail("The signature could not be confirmed. Open your agreement page to check its status."); });
  }
  /* end of signing in the card */
  /** The signature as it lands on the signed agreement. */
  function signature(by) {
    var box = el("div", "signed-by");
    var canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 300;
    canvas.className = "mark";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Signature of " + by.name);
    box.appendChild(canvas);
    box.appendChild(el("p", "soft", "Signed by " + by.name + " on " + by.on));
    setTimeout(function () {
      var ink = canvas.getContext("2d");
      if (!ink) return;
      ink.lineWidth = 6;
      ink.lineCap = "round";
      ink.lineJoin = "round";
      ink.strokeStyle = getComputedStyle(canvas).color;
      by.mark.forEach(function (stroke) {
        if (!Array.isArray(stroke) || !stroke.length) return;
        ink.beginPath();
        stroke.forEach(function (at, i) { if (i) ink.lineTo(at[0], at[1]); else ink.moveTo(at[0], at[1]); });
        ink.stroke();
      });
    }, 0);
    return box;
  }
  /* signing in the card */
  /** The signature pad. Strokes are whole-number points in a 1000 x 300 box, as the server draws them. */
  function pad() {
    var canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 300;
    canvas.className = "pad";
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Draw your signature");
    var ink = canvas.getContext("2d");
    var current = null;
    function paint() {
      if (!ink) return;
      ink.clearRect(0, 0, 1000, 300);
      if (canvas.parentNode) canvas.parentNode.classList.toggle("inked", signing.strokes.length > 0);
      ink.lineWidth = 5;
      ink.lineCap = "round";
      ink.lineJoin = "round";
      ink.strokeStyle = getComputedStyle(canvas).color;
      signing.strokes.forEach(function (stroke) {
        ink.beginPath();
        stroke.forEach(function (at, i) { if (i) ink.lineTo(at[0], at[1]); else ink.moveTo(at[0], at[1]); });
        if (stroke.length === 1) ink.lineTo(stroke[0][0] + 1, stroke[0][1] + 1);
        ink.stroke();
      });
    }
    function point(event) {
      var box = canvas.getBoundingClientRect();
      function clamp(value, most) { return Math.max(0, Math.min(most, Math.round(value))); }
      return [clamp(((event.clientX - box.left) / box.width) * 1000, 1000), clamp(((event.clientY - box.top) / box.height) * 300, 300)];
    }
    canvas.addEventListener("pointerdown", function (event) {
      if (signing.strokes.length >= 200) return;
      event.preventDefault();
      if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
      current = [point(event)];
      signing.strokes.push(current);
      paint();
    });
    canvas.addEventListener("pointermove", function (event) {
      if (!current) return;
      event.preventDefault();
      var next = point(event);
      var last = current[current.length - 1];
      if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 3) return;
      if (signing.strokes.reduce(function (sum, stroke) { return sum + stroke.length; }, 0) >= 15000) return;
      current.push(next);
      paint();
    });
    ["pointerup", "pointercancel"].forEach(function (name) { canvas.addEventListener(name, function () { current = null; }); });
    signing.repaint = paint;
    setTimeout(paint, 0);
    return canvas;
  }
  function signPanel() {
    // The signature block that closes the agreement: the promise, the signature on its line with the
    // name and date under it, the code, and one way forward. Everything the signer gives is in their ink.
    var box = el("div", demoMode ? "signing compact" : "signing");
    var agree = el("label", "agree");
    var tick = input("checkbox", "agree");
    tick.checked = signing.agree;
    tick.addEventListener("change", function () { signing.agree = tick.checked; ready(); });
    agree.appendChild(tick);
    agree.appendChild(el("span", "", signing.consent));
    box.appendChild(agree);
    if (signing.signers.length > 1) {
      var who = el("fieldset", "who");
      who.appendChild(el("legend", "", "Who is signing?"));
      signing.signers.forEach(function (one) {
        var label = el("label");
        var pick = input("radio", "signer");
        pick.checked = signing.signer === one.id;
        pick.disabled = Boolean(signing.challenge);
        pick.addEventListener("change", function () { signing.signer = one.id; resetConfirmation(); });
        label.appendChild(pick);
        label.appendChild(el("span", "", one.name));
        who.appendChild(label);
      });
      box.appendChild(who);
    }
    // The signature line: drawn on, never a box.
    var line = el("div", "line" + (signing.strokes.length ? " inked" : ""));
    line.appendChild(el("span", "x", "×"));
    line.appendChild(el("span", "hint", "Sign here"));
    line.appendChild(pad());
    if (!demoMode) {
      var clear = el("button", "link clear", "Clear");
      clear.type = "button";
      clear.addEventListener("click", function () { signing.strokes = []; draw(view); });
      line.appendChild(clear);
    }
    box.appendChild(line);
    var under = el("div", "under");
    var name = input("text", "name", signing.name);
    name.setAttribute("aria-label", "Your full name");
    name.placeholder = "Your full name";
    name.maxLength = 200;
    name.autocomplete = demoMode ? "off" : "name";
    name.readOnly = demoMode;
    name.addEventListener("input", function () { signing.name = name.value; resetConfirmation(); ready(); });
    under.appendChild(name);
    under.appendChild(el("span", "date", new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })));
    box.appendChild(under);
    var nameWarn = el("p", "said-wrong");
    nameWarn.hidden = true;
    nameWarn.setAttribute("data-name-warning", "");
    box.appendChild(nameWarn);
    var confirm = el("label", "agree");
    confirm.hidden = true;
    confirm.setAttribute("data-name-confirm", "");
    var confirmTick = input("checkbox", "confirmName");
    confirmTick.checked = Boolean(signing.confirmName);
    confirmTick.addEventListener("change", function () { signing.confirmName = confirmTick.checked; });
    confirm.appendChild(confirmTick);
    confirm.appendChild(el("span", "", "Sign as the name I typed, even though it is different."));
    box.appendChild(confirm);
    function resetConfirmation() {
      signing.confirmName = false;
      confirmTick.checked = false;
      drawNameWarning();
    }
    function drawNameWarning() {
      var want = expectedSignerName();
      var typed = signing.name.trim();
      var mismatch = Boolean(want && typed && !sameCardName(typed, want));
      nameWarn.hidden = !mismatch;
      confirm.hidden = !mismatch;
      if (mismatch) nameWarn.textContent = "You typed " + typed + ", but this agreement was sent to " + want + ". Check the name, or confirm you want to sign as " + typed + ".";
      else { signing.confirmName = false; confirmTick.checked = false; }
    }
    drawNameWarning();
    var go = el("div", "go");
    var sign = null;
    if (signing.challenge) {
      var otp = el("div", "otp");
      var said = el("div", "said");
      said.appendChild(el("span", "", signing.sentTo ? "Code sent to " + signing.sentTo : "Code"));
      if (!demoMode) {
        var again = el("button", "link", "Send again");
        again.type = "button";
        again.addEventListener("click", sendCode);
        said.appendChild(again);
      }
      otp.appendChild(said);
      var code = input("text", "code", signing.code);
      code.setAttribute("aria-label", "Code");
      code.inputMode = "numeric";
      code.autocomplete = demoMode ? "off" : "one-time-code";
      code.readOnly = demoMode;
      code.maxLength = 12;
      code.spellcheck = false;
      // However the code arrives (typed, pasted with the email's words, filled from Mail), keep the six digits.
      function tidy() {
        var digits = code.value.replace(/\\D/g, "");
        var found = /(?:^|\\D)(\\d{3})[\\s-]?(\\d{3})(?!\\d)/.exec(code.value);
        var six = digits.length === 6 ? digits : found ? found[1] + found[2] : digits.slice(0, 6);
        if (code.value !== six) code.value = six;
        signing.code = six;
        ready();
      }
      code.addEventListener("input", tidy);
      code.addEventListener("paste", function () { setTimeout(tidy, 0); });
      code.addEventListener("keydown", function (event) { if (event.key === "Enter") signNow(); });
      otp.appendChild(code);
      go.appendChild(otp);
      sign = el("button", "sign", "Sign");
      sign.type = "button";
      sign.addEventListener("click", signNow);
    } else {
      sign = el("button", "sign", demoMode ? "Use demo code" : "Email me a code");
      sign.type = "button";
      sign.addEventListener("click", sendCode);
    }
    var main = el("div", "row-go");
    if (go.firstChild) main.appendChild(go.firstChild);
    main.appendChild(sign);
    go.appendChild(main);
    if (signing.error) go.appendChild(el("p", "said-wrong", signing.error));
    var links = el("div", "links");
    if (!view.sign.locked) {
      var back = el("button", "link", "Change my answers");
      back.type = "button";
      back.addEventListener("click", function () { signing = null; draw(view); });
      links.appendChild(back);
    }
    if (signing.pdf) {
      var pdf = el("button", "link", "Review PDF \u00b7 version " + signing.n);
      pdf.type = "button";
      pdf.addEventListener("click", function () { openUrl(signing.pdf); });
      links.appendChild(pdf);
    }
    if (links.firstChild) go.appendChild(links);
    box.appendChild(go);
    // Sign waits for the whole code, so a half-typed one is never sent.
    function ready() {
      if (signing && signing.challenge && sign) sign.disabled = signing.code.length !== 6;
    }
    signing.ready = ready;
    ready();
    return box;
  }
  /* end of signing in the card */
  /** Written days, such as 2027-06-14, as people say them. */
  function inWords(text) { return String(text).replace(/\\b\\d{4}-\\d\\d-\\d\\d\\b/g, calendarDay); }
  function calendarDay(iso) {
    if (!/^\\d{4}-\\d\\d-\\d\\d$/.test(iso)) return iso;
    return new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month:"short", day:"numeric", year:"numeric", timeZone:"UTC" });
  }
  function receiptPanel(info) {
    var panel = el("section", "standing");
    var payment = info.payment, term = info.term;
    if (info.total) {
      var balance = el("div", "balance");
      var label = info.progress === 1 ? "Paid in full" : "Paid to date";
      var bar = el("progress");
      bar.value = info.progress;
      bar.setAttribute("aria-label", label);
      balance.append(el("div", "", label), el("strong", "", info.paid),
        document.createTextNode("of " + info.total + " " + info.currency), bar);
      panel.appendChild(balance);
    }
    var facts = el("dl", "facts");
    function row(label, value, late, detail, zone) {
      var line = el("div", "row"), what = el("dt", late ? "late" : "soft", label), data = el("dd", "", value);
      if (zone) what.appendChild(el("span", "detail", zone));
      if (detail) data.appendChild(el("span", "detail soft", detail));
      line.append(what, data);
      facts.appendChild(line);
    }
    if (info.currentTotal) row("Current total", info.currentTotal);
    if (info.balance) row(info.balance.label, info.balance.amount);
    if (payment && payment.label) {
      var line = el("div", "row instalment"), what = el("dt", "", payment.label);
      var late = payment.status === "overdue";
      var prefix = late ? "Overdue · " : payment.status === "today" ? "Due today · " : "Due ";
      var date = el("time", late ? "late" : "soft", prefix + calendarDay(payment.date));
      date.dateTime = payment.date;
      what.appendChild(date);
      var amount = el("dd", "", payment.amount);
      if (!info.total) amount.appendChild(el("span", "soft", " " + info.currency));
      line.append(what, amount);
      facts.appendChild(line);
    } else if (payment) row(payment.status === "overdue" ? "Overdue" : payment.status === "today" ? "Due today" : "Next payment",
      payment.amount + " · " + calendarDay(payment.date), payment.status === "overdue");
    else if (info.next) row("Next", inWords(info.next));
    if (term) {
      if (term.noticeBy) row(term.passed ? "Notice deadline passed" : "Give notice by", calendarDay(term.noticeBy), false,
        term.noticeEnds && !term.passed ? "to end " + calendarDay(term.noticeEnds) : "", term.zone);
      if (term.notice) row("Notice given", calendarDay(term.notice));
      row(term.status === "Renews" ? "Auto-renews after" : term.status, calendarDay(term.ends));
      if (term.pending) row(term.yourTurn ? "For your approval" : "Awaiting approval", inWords(term.pending));
    }
    panel.appendChild(facts);
    if (term && term.actions.length) {
      var links = el("div", "term-links");
      term.actions.forEach(function (action) {
        if (!/^https?:\\/\\//.test(action.url)) return;
        var link = el("button", "link review-term", action.label);
        link.type = "button";
        link.addEventListener("click", function () { openUrl(action.url); });
        links.appendChild(link);
      });
      panel.appendChild(links);
    }
    return panel;
  }
  function draw(v) {
    if (!v || typeof v !== "object" || !Array.isArray(v.parts)) return;
    senderSession = null;
    root.classList.remove("sender-card","review-actions","request-card");
    var locked = v.progress || (v.sign && v.sign.locked);
    var sameRevision = view && view.link === v.link && view.senderRevision === v.senderRevision && (view.review && view.review.revision) === (v.review && v.review.revision) && (view.sign && view.sign.rev) === (v.sign && v.sign.rev);
    // A recorded payment changes the summary, not the signed version underneath.
    var previousDetails = sameRevision && v.receipt && v.pdfUrl && view.pdfUrl === v.pdfUrl && view.sender === v.sender
      ? root.querySelector(".full[open] .terms") : null;
    var firstSignature = locked && !(view && (view.progress || (view.sign && view.sign.locked)));
    if (!sameRevision || v.closed || firstSignature) { draft = null; questions.clear(); }
    if (sameRevision && v.review && !v.review.changes && view.review.changes)
      v = Object.assign({}, v, { review: Object.assign({}, v.review, { changes: view.review.changes, updated: view.review.updated }) });
    if (!sameRevision || firstSignature) acks = {};
    if (!sameRevision || v.closed || locked) invalidQty.clear();
    // An older preview may arrive while the reader is still typing. Keep the
    // native control alive until its change is submitted and acknowledged.
    if (sameRevision && !signing && !v.closed && !locked &&
        document.activeElement && document.activeElement.dataset.editing) { view = v; return; }
    view = v;
    if (v.demoFill && !demoTicked) {
      demoTicked = true;
      demoMode = true;
      v.parts.forEach(function (part) { if (part.kind === "ack") acks[part.id] = true; });
    }
    var focused = sameRevision && document.hasFocus() && document.activeElement && document.activeElement.name;
    // Beside the chat the card is its own page, so a redraw keeps the reader's place.
    var place = sameRevision ? document.documentElement.scrollTop : 0;
    fieldGeneration++;
    root.textContent = "";
    var look = v.look && typeof v.look === "object" ? v.look : null;
    root.classList.remove("branded", "spined", "dark-spine");
    var head = el("div", "head");
    if (look && /^#[0-9a-f]{6}$/i.test(String(look.accent))) {
      root.classList.add("branded");
      root.style.setProperty("--brand-accent", look.accent);
      if (/^#[0-9a-f]{6}$/i.test(String(look.stage)) && /^#[0-9a-f]{6}$/i.test(String(look.onStage))) {
        root.classList.add("spined");
        root.style.setProperty("--spine", look.stage);
        root.style.setProperty("--on-spine", look.onStage);
        if (/^#f/i.test(String(look.onStage))) root.classList.add("dark-spine");
      }
    }
    if (look && typeof look.logo === "string" && /^https:\\/\\//.test(look.logo)) {
      var letterhead = el("div", "letterhead" + (look.band ? " band" : ""));
      if (look.band) { letterhead.style.background = look.band; letterhead.style.color = look.onBand; }
      var logo = document.createElement("img");
      logo.src = look.logo;
      logo.alt = v.from;
      logo.className = (look.logoWide ? "wordmark" : "mark") + (/\\/wordmark(-on-stage)?$/.test(look.logo) ? " type" : "");
      letterhead.appendChild(logo);
      if (!look.logoWide) letterhead.appendChild(el("span", "", v.from));
      head.appendChild(letterhead);
    } else head.appendChild(el("p", "from", v.from));
    if (v.sender && !v.closed && !locked) head.appendChild(el("p", "soft", "Client preview · Trying choices here won’t change the agreement."));
    head.appendChild(el("h1", "", v.title));
    var revision = v.review && v.review.revision > 1 ? "Revision " + v.review.revision : "";
    var receipt = v.closed && !demoMode && v.receipt;
    var progress = v.progress ? v.progress.signed + " of " + v.progress.total + " signed" : "";
    var delivery = v.sender && !v.closed && v.deliveryIssue;
    var standard = !!delivery || !!receipt || !!(v.closed && !demoMode) || !!(v.review && !look && !v.sign);
    root.classList.toggle("receipt", !!receipt);
    root.classList.toggle("recipient", standard);
    if (standard) {
      var detail = inWords(v.sub).replace(/^for /, "For ");
      if (receipt) detail = v.sub.replace(/^for /, "For ").replace(/ · \\d{4}-\\d\\d-\\d\\d$/, "") + " · " + calendarDay(receipt.date);
      if (progress && revision) detail += " · " + revision;
      head = delivery ? letter(v, delivery.bounced ? "Email returned" : "Check delivery", false, null, progress || detail)
        : letter(v, v.closedState || (v.closed ? "Signed" : progress || revision || "For review"), false, null, detail);
    } else head.appendChild(el("p", "soft", [inWords(v.sub).replace(/^for /, "For "), revision, progress].filter(Boolean).join(" · ")));
    root.appendChild(head);
    if (v.closed && !receipt) root.appendChild(el("p", "closed", v.closed));
    if (delivery) {
      var issue = el("section", "delivery-issue");
      delivery.signers.forEach(function (one) {
        var contact = el("p");
        contact.append(el("strong", "", one.name), el("span", "soft", one.email));
        issue.appendChild(contact);
      });
      var correct = el("button", "", "Correct address");
      correct.type = "button";
      correct.onclick = function () {
        correct.disabled = true;
        sayInChat("Help me correct the invitation address.", "Check delivery again with get_document for " + v.deliveryIssue.documentId + ". Ask for the correct address, then show me the revision for review. Do not send anything.").then(function () {
          correct.disabled = false;
        }, function () {
          correct.replaceWith(el("span", "", "Ask in chat to correct the address."));
          size();
        });
      };
      var check = el("button", "plain", "Review delivery");
      check.type = "button";
      check.onclick = function () { openUrl(v.deliveryIssue.page); };
      root.appendChild(issue);
    }
    var contents = receipt || delivery ? el("div", "terms") : root;
    if (v.review && v.review.changes && v.review.changes.length && !v.closed) {
      var delta = el("details", "revision");
      delta.open = v.review.changes.length <= 2 && v.review.changes.join("").length < 240;
      delta.appendChild(el("summary", "", "What changed since revision " + (v.review.revision - 1)));
      v.review.changes.forEach(function (line) { delta.appendChild(el("p", "", line)); });
      root.appendChild(delta);
    }
    if (v.review && v.review.waiting && !v.closed) {
      var waiting = el("p", "notice", "Waiting for a reply. Pending requests aren’t part of these terms.");
      root.appendChild(waiting);
    }
    if (v.agent) root.appendChild(el("p", "agent soft", v.agent));
    if (Array.isArray(v.problems) && v.problems.length) {
      var wrong = el("div", "problems");
      v.problems.forEach(function (line) { wrong.appendChild(el("p", "", line)); });
      root.appendChild(wrong);
    }
    var lastLines = null;
    v.parts.forEach(function (part) { if (part.kind === "lines") lastLines = part; });
    root.classList.toggle("noted", Boolean(v.notes));
    unnumbered = 0;
    // One line says whose the notes are, at the top of the notes column; the summary goes under it.
    var notesHead = null;
    if (v.notes) {
      notesHead = el("div", "notes-head");
      var whose = el("p", "whose");
      whose.appendChild(el("strong", "", "Your assistant"));
      whose.appendChild(document.createTextNode(" \u00b7 only you see these"));
      notesHead.appendChild(whose);
      if (v.notes.summary) notesHead.appendChild(el("p", "sum", v.notes.summary));
    }
    if (v.form && !demoMode) contents.appendChild(pages(v.form));
    v.parts.forEach(function (part) {
      if (part.hidden) return;
      var block = el("div", "block");
      var main = el("div", "main");
      var side = el("div", "side");
      if (part.kind === "heading") main.appendChild(el("h2", "", part.text));
      else if (part.kind === "text") main.appendChild(el("p", "", part.text));
      else if (part.kind === "notice") main.appendChild(el("p", "notice", part.text));
      else if (part.kind === "lines") {
        main.appendChild(lines(part));
        if (part === lastLines && Array.isArray(v.totals)) {
          var totals = el("div", "totals");
          v.totals.forEach(function (rowOf) {
            var line = el("div", rowOf.total ? "total" : "");
            line.appendChild(el("span", "", rowOf.label + (rowOf.total && v.review ? " · " + v.review.currency : "")));
            line.appendChild(el("span", "", rowOf.value));
            totals.appendChild(line);
          });
          main.appendChild(totals);
        }
        part.items.forEach(function (item) { side.appendChild(notesOn(item.id, item.text.split(":")[0])); });
      } else if (part.kind === "schedule") {
        main.appendChild(schedule(part));
        part.steps.forEach(function (step) { if (step.id) side.appendChild(notesOn(step.id, step.text)); });
      }
      else main.appendChild(ask(part));
      if (part.kind !== "heading" && part.kind !== "lines" && (part.kind !== "schedule" || !part.steps.some(function (step) { return step.id; })))
        clause(main, part);
      side.appendChild(notesOn(part.id));
      var ids = [part.id];
      if (part.kind === "lines") part.items.forEach(function (item) { ids.push(item.id); });
      if (part.kind === "schedule") part.steps.forEach(function (step) { if (step.id) ids.push(step.id); });
      markPhrases(main, ids);
      if (notesHead && side.childNodes.length) { side.insertBefore(notesHead, side.firstChild); notesHead = null; }
      block.appendChild(main);
      block.appendChild(side);
      (part.kind === "notice" ? root : contents).appendChild(block);
    });
    if (waiting && root.querySelectorAll(".clause-post.pending").length === v.review.waiting) waiting.remove();
    if (delivery) {
      var preview = el("details", "full");
      preview.append(el("summary", "", "Agreement details"), contents);
      preview.addEventListener("toggle", size);
      root.appendChild(preview);
      contents.querySelectorAll("input, select, textarea").forEach(function (field) { field.disabled = true; });
    }
    if (receipt) {
      root.appendChild(receiptPanel(receipt));
      var full = el("details", "full");
      full.open = !!previousDetails || !!v.notes;
      full.append(el("summary", "", "Agreement details"), contents);
      full.addEventListener("toggle", size);
      // The whole agreement reads better beside the chat than as a long card in it.
      full.firstChild.addEventListener("click", function () { if (!full.open) openUp(true, function () { full.open = false; }); });
      root.appendChild(full);
    }
    // Notes with only a summary: the label and the summary above the parts' end, where the column would start.
    if (notesHead) { var lone = el("div", "notes-lone"); lone.appendChild(notesHead); contents.prepend(lone); notesHead = null; }
    if (v.closed || locked) {
      Array.prototype.forEach.call(root.querySelectorAll("input"), function (node) {
        if (v.closed || !node.name.startsWith("ack.")) node.disabled = true;
      });
    }
    if (v.closed && v.signedBy && Array.isArray(v.signedBy.mark)) root.appendChild(signature(v.signedBy));
    if (thanks) root.appendChild(el("p", "thanks", thanks));
    var foot = el("div", "foot");
    var left = Array.isArray(v.todo) ? v.todo.length : 0;
    var canOpen = v.closedState !== "Withdrawn" && typeof v.signUrl === "string" && /^https?:\\/\\//.test(v.signUrl);
    function opener(label, plain) {
      var open = el("button", plain ? "plain" : "", label);
      open.type = "button";
      open.addEventListener("click", function () {
        openUrl(v.signUrl);
      });
      return open;
    }
  /* signing in the card */
    if (here() && signing) {
      Array.prototype.forEach.call(root.querySelectorAll("input"), function (node) { node.disabled = true; });
      root.appendChild(signPanel());
      if (canOpen) foot.appendChild(opener("Open the agreement page", true));
    } else if (here()) {
      var unticked = v.parts.filter(function (part) { return part.kind === "ack" && !part.hidden && !acks[part.id]; }).length;
      var todo = (left ? left + (left === 1 ? " question" : " questions") + " left to answer. " : "") + (unticked ? unticked + (unticked === 1 ? " statement" : " statements") + " left to tick. " : "");
      foot.appendChild(el("span", "soft", todo || (demoMode ? "Try a sample signature." : "Everything is answered. You sign here, with a one-time code.")));
      var go = el("div", "go");
      if (canOpen) go.appendChild(opener("Open the page instead", true));
      var start = el("button", "", "Sign here");
      start.type = "button";
      start.disabled = Boolean(left || unticked);
      start.addEventListener("click", begin);
      go.appendChild(start);
      foot.appendChild(go);
    } else
  /* end of signing in the card */
    if (delivery) {
      foot.classList.add("review-actions");
      var actions = el("div", "go");
      actions.append(check, correct);
      foot.appendChild(actions);
    } else if (v.review && !v.closed && canOpen) {
      var hint = left ? left + (left === 1 ? " question left." : " questions left.") + " Your answers carry over to YesDoc." : "You’ll verify your email on YesDoc.";
      reviewActions(foot, v, opener(left ? "Finish on YesDoc" : "Continue to sign"), hint);
    } else {
      var ticks = v.toTick ? " There " + (v.toTick === 1 ? "is 1 statement" : "are " + v.toTick + " statements") + " to tick on the page." : "";
      var said = v.closed || v.sender
        ? ""
        : (left ? left + (left === 1 ? " question" : " questions") + " left to answer." : "Every question is answered.") + ticks + " You sign on your own page, with a code sent to you.";
      if (said) foot.appendChild(el("span", "soft", said));
      if (canOpen) foot.appendChild(opener(v.closed ? "Open agreement" : v.sender ? "Open the client’s page with these choices" : left ? "Open the page with these answers" : "Continue to sign", !!v.closed));
    }
    var pdf = v.pdfUrl || (v.previousPdf && v.previousPdf.url);
    if (typeof pdf === "string" && (demoMode ? pdf.startsWith("/tour/pdf?") : /^https?:\\/\\//.test(pdf))) {
      var label = v.pdfUrl ? (demoMode ? "See the signed PDF" : "Download signed PDF")
        : "Download last signed PDF (v" + v.previousPdf.version + ")";
      var paper = el("button", v.pdfUrl ? "" : "plain", label);
      paper.type = "button";
      paper.addEventListener("click", function () { openUrl(pdf); });
      foot.appendChild(paper);
    }
    root.appendChild(foot);
    // The isolated sample frame can illustrate a receipt and a proposed change.
    if (demoMode && typeof decorateAgreement === "function")
      decorateAgreement(root, v.update, el, function(command){callTool("demo_decide",{command:command});});
    floatNotes();
    if (pendingAnswers || invalidQty.size) holdActions();
    if (focused) {
      var again = root.querySelector('[name="' + focused.replace(/"/g, "") + '"]');
      if (again && !again.disabled) again.focus({ preventScroll: true });
    }
    if (roomy() && document.body.scrollHeight > LONG) {
      var wider = el("button", "plain wider", "Open beside the chat");
      wider.type = "button";
      wider.addEventListener("click", function () { openUp(true, function () { draw(view); }).then(function (wide) { if (wide) wider.remove(); }); });
      head.after(wider);
    }
    document.documentElement.scrollTop = place;
    size();
  }
  /** On a wide card, each part's notes sit level with the words they are about, pushed down only as far as the note above needs, so a short clause is never padded out to its note's height. */
  function floatNotes() {
    var wide = root.classList.contains("noted") && root.getBoundingClientRect().width >= 600;
    root.classList.toggle("float", wide);
    root.style.minHeight = "";
    var foot0 = root.querySelector(".foot");
    if (foot0) foot0.style.marginTop = "";
    var sides = Array.prototype.filter.call(root.querySelectorAll(".block > .side"), function (side) { return side.childNodes.length > 0; });
    sides.forEach(function (side) { side.style.top = ""; });
    if (!wide) return;
    var box = root.getBoundingClientRect();
    var floor = 0;
    sides.forEach(function (side) {
      var main = side.parentNode.querySelector(".main");
      var marginPin = side.querySelector(".note .pin.margin");
      var n = marginPin ? marginPin.textContent : "";
      var pin = null;
      Array.prototype.forEach.call(main.querySelectorAll(".pin.text"), function (one) { if (!pin && one.textContent === n) pin = one; });
      var head = side.querySelector(".notes-head");
      var lift = head ? head.getBoundingClientRect().height + 8 : 0;
      var top;
      if (pin && marginPin) {
        var at = pin.getBoundingClientRect();
        top = at.top - box.top + at.height / 2 - marginPin.getBoundingClientRect().height / 2 - lift;
      } else top = main.getBoundingClientRect().top - box.top - lift;
      top = Math.max(top, floor);
      side.style.top = Math.round(top) + "px";
      floor = top + side.getBoundingClientRect().height + 10;
    });
    // What follows the parts (the way to sign) starts below the last note.
    var after = root.querySelector(".foot");
    if (after) {
      var gap = floor - (after.getBoundingClientRect().top - box.top);
      if (gap > 0) after.style.marginTop = Math.ceil(gap + 16) + "px";
    }
    root.style.minHeight = Math.ceil(floor) + "px";
  }
  window.addEventListener("resize", function () { if (view) floatNotes(); });
  ${HOST_SCRIPT}
  ${CLAUSE_SCRIPT}
  ${REQUEST_SCRIPT}
  ${SENDER_SCRIPT}
  // Once the server has withdrawn this link, a replay of the original
  // reader result must not put its terms or signing controls back on screen.
  var retiredLinks = new Set();
  function publicLink(link) { return (link || "").split("/notes/")[0]; }
  function withdrawn(data) {
    if (!data || data.code !== "withdrawn" || !data.withdrawn) return false;
    var link = activeRequest ? activeRequest.link : view && view.link;
    if (link) retiredLinks.add(publicLink(link));
    stopRequest();
    stopReader();
    view = null;
    senderSession = null;
    draft = null;
    questions.clear();
    folds = null;
    root.className = "recipient";
    root.style.minHeight = "";
    var header = letter(data.withdrawn, "Withdrawn", false, null, data.withdrawn.reason);
    header.setAttribute("role", "status");
    root.replaceChildren(header);
    size();
    return true;
  }
  function unavailable(data) {
    if (view || senderSession) return;
    root.textContent = "";
    var message = el("p", "notice", data && Array.isArray(data.problems) ? "That didn’t go through. The chat says why."
      : "Couldn’t open this agreement. Check the link or ask the sender for a fresh copy.");
    message.setAttribute("role", "alert");
    root.appendChild(message);
    size();
  }
  function result(params) {
    var data = params && params.structuredContent;
    if (withdrawn(data)) return;
    if (params && params.isError) return unavailable(data);
    if (senderCard(data)) return;
    if (data && data.request) return showRequest(data.request);
    if (activeRequest) return;
    var next = data && data.view;
    if (!next || !Array.isArray(next.parts)) return;
    if (!next.sender && retiredLinks.has(publicLink(next.link))) return;
    var same = view && next.link === view.link && next.sender === view.sender;
    if (same && view.closedState === "Withdrawn" && next.closedState !== "Withdrawn") return;
    if (view && next.sender === view.sender && publicLink(next.link) === publicLink(view.link)) {
      var priorRev = view.review ? view.review.revision : view.senderRevision;
      var nextRev = next.review ? next.review.revision : next.senderRevision;
      if (nextRev < priorRev) return;
      if (nextRev === priorRev && !next.closed &&
          (view.closed || (view.progress && (!next.progress || next.progress.signed < view.progress.signed)))) return;
    }
    // A host may deliver the original tool result on resize or focus, long
    // after a choice changed the total. Compare it with the last delivery,
    // not just the current preview. A late pass can enable the current view.
    var incoming = contentKey(next);
    if (same && (incoming === lastDelivery || incoming === contentKey(view))) {
      var had = pass;
      keep(params._meta);
      if (!had && here() && !pendingAnswers) draw(view);
      return;
    }
    if (signing && same && !next.closed && next.sign && next.sign.rev === view.sign.rev) return;
    stopReader();
    lastDelivery = incoming;
    keep(params._meta);
    draw(next);
  }
  var last = "";
  var ready = false;
  // Layout may change several times in a single tool result. Send only the settled size.
  var sizing = false, nativeHeight = 0;
  function size() {
    // The host may keep an iframe hidden until it receives the initial height.
    // Animation frames can be suspended while it waits.
    if (sizing) return;
    sizing = true;
    function settled() {
      sizing = false;
      reportSize();
    }
    // First draw adds the document and then the signing controls synchronously.
    if (!last && !nativeHeight) queueMicrotask(settled);
    else (window.requestAnimationFrame || setTimeout)(settled);
  }
  function reportSize() {
    if (root.querySelector("#waiting")) return;
    if (beside()) { last = ""; return; }
    var box = document.documentElement.getBoundingClientRect();
    var width = Math.ceil(box.width);
    // The body's own height, not the document's, which is never less than the frame and so could never shrink.
    var height = Math.ceil(document.body.getBoundingClientRect().height);
    if (!ready) {
      if (height && height !== nativeHeight && window.openai && typeof window.openai.notifyIntrinsicHeight === "function") {
        nativeHeight = height;
        try { window.openai.notifyIntrinsicHeight(height); } catch (_) {}
      }
      return;
    }
    if (width + "x" + height === last) return;
    last = width + "x" + height;
    post({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { width: width, height: height } });
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === "ui/notifications/tool-result") result(message.params);
    else if (message.method === "ui/notifications/host-context-changed") context(message.params);
    else if (message.method === "ui/resource-teardown") { stopRequest(); if (message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} }); }
    else if (message.method === "ping" && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.id !== undefined && message.method === undefined && pending[message.id]) {
      var done = pending[message.id];
      delete pending[message.id];
      done(message);
    }
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(size).observe(document.body);
  function nativeResult() {
    var host = window.openai;
    if (!host) return;
    if (host.displayMode) display(host.displayMode);
    var now = host.toolOutput;
    if (now) result({ structuredContent: now, _meta: host.toolResponseMetadata, isError: now.code || now.ok === false });
  }
  nativeResult();
  window.addEventListener("openai:set_globals", nativeResult);
  request("ui/initialize", { appInfo: { name: "YesDoc agreement", version: "0.1.0" }, appCapabilities: ${CARD_CAPABILITIES}, protocolVersion: "2026-01-26" }).then(function (reply) {
    if (reply.result) context(reply.result.hostContext);
    post({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    ready = true;
    size();
  });
})();
`;

/** The only extra script and CSS are bundled, first-party demo assets. */
export function agreementCardHTML(extraScript = "", extraStyle = "") {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YesDoc agreement</title>
<style>${CARD_STYLE}${STYLE}${CLAUSE_STYLE}${REQUEST_STYLE}${SENDER_STYLE}${HOST_STYLE}html.beside body { padding: calc(16px + var(--safe-top, 0px)) calc(16px + var(--safe-right, 0px)) calc(16px + var(--safe-bottom, 0px)) calc(16px + var(--safe-left, 0px)); }${extraStyle}</style>
</head>
<body>
${CARD_ART}
<main id="root"><p id="waiting" class="soft">Waiting for the agreement.</p></main>
<script>${(extraScript + "\n" + SCRIPT).replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>`;
}

export const AGREEMENT_HTML = agreementCardHTML();

/** The same card where people sign on the YesDoc page: nothing in it can ask for a signing code.
 * ChatGPT doesn't let a plugin ask for one, so hosted installs serve this. */
export const AGREEMENT_PAGE_HTML = AGREEMENT_HTML.replace(/\/\* signing in the card \*\/[\s\S]*?\/\* end of signing in the card \*\//g, "");

// A chat keeps the page it fetched for an address, so the address carries a
// mark of the page's contents: when the page changes, hosts fetch it again.
export const AGREEMENT_URI = `ui://yesdoc/agreement-${cardMark(AGREEMENT_HTML + AGREEMENT_PAGE_HTML)}.html`;

/** Any address this page was ever served at, so a chat holding an older tool list still gets a page. */
export const isAgreementUri = (uri: unknown) => typeof uri === "string" && /^ui:\/\/yesdoc\/agreement(-[0-9a-f]{10})?\.html$/.test(uri);
