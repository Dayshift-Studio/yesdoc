// The signing service: one document's life from the first send to the sealed
// PDF, on top of the store, the log, the PDF drawing, codes and the seal.
//
// The log is the only record of where a document stands. Every step reads
// the log, works out the state from it, and appends its own line on top of
// the head it read; if anything else was appended in between, the store
// refuses and the step fails instead of acting on a stale picture. Drafts
// are kept as blobs named by the log, so the hash chain covers them too.
//
// The steps, and the log line each one writes:
//
//   create   "sent"       the business sends draft revision 1
//   revise   "revised"    the business sends revision r+1; any frozen version
//                         waiting for a signature is thrown away
//   freeze   "frozen"     the signer taps Sign: their picks become version N,
//                         drawn as a PDF (picking again freezes N+1)
//   code     "code.sent"  a one-time code tied to version N goes out
//            "code.unsent" the sender could not deliver it
//            "code.wrong" a wrong code was typed
//   sign     "signed"     the code checks out: the shown pages plus a
//                         signature page are sealed
//
//   withdraw "withdrawn"  the business takes the agreement back before
//                         everyone has signed. This is final: nothing more
//                         can be signed, asked or changed under it.
//
// With several signers, each one asks for a code to their own address and
// signs the same version. Every signature but the last writes "signature"
// and seals the pages with the signatures so far; the last writes "signed".
// Once one person has signed a version, its answers can no longer change:
// only a revision from the business starts again.
//
//            "signature"  one of several signers signed version N
//
// People always sign for themselves. An agent can read, ask and propose, but
// only a person with the code signs. (Logs from before 2026-12-07 may hold
// "agent.undone" lines from the retired signing-within-limits; fold still
// reads them so old history stays true.)
//
// After signing, a change is a change order. The signed version stands
// until the signer signs the change, through the same freeze, code and sign:
//
//   proposeChange  "change.proposed"   the business proposes change order k
//   revise         "revised"           the business revises the open change
//   withdrawChange "change.withdrawn"  the business takes it back
//   sign           "signed"            carrying `change: k`
//
// A signed document is billed on the same link. Nobody signs these: the
// business issues them and the install seals each as its own PDF.
//
//   invoice        "invoice.sent"      invoice i, under the signed version
//   voidInvoice    "invoice.voided"    the business takes back an unpaid invoice
//   recordPayment  "payment.received"  the business records a payment on invoice i
//
// Either before or after signing, the reader can ask for a change. An ask is
// words, and may carry the document as the reader (or their assistant)
// would have it. Only the business can make the change.
//
//   ask            "asked"             the reader asks for change r
//   withdrawAsk    "ask.withdrawn"     that signer takes the request back
//   acceptAsk      "revised" or "change.proposed", carrying `answers: r`
//   replyToAsk     "ask.replied"       the business answers in words instead
//                  "ask.declined"      the business explicitly declines
//
// A signed schedule is followed on the same link. Payment steps are settled
// by the money on them; any other step is done when the business says so.
//
//   payStep        "step.paid"         money on a step: recorded by the business
//                                      (e-Transfer, cheque, cash, held in trust)
//                                      or confirmed by the payment processor
//   refundStep     "step.refunded"     money given back on a step
//
//   markStep       "step.done"         the business says a step is done
//   reopenStep     "step.reopened"     the business takes that back
//
// Who may call which step (the business, the signer, a link holder) is the
// host's call; the service does not check it.

import { randomBytes, X509Certificate } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { PDFDocument } from "pdf-lib";
import { verifyPdf, type Status } from "@yesdoc/verify";

import { canonical, fingerprint, sha256 } from "./canonical.ts";
import {
  CODE_TRIES,
  CODE_TTL_MS,
  CODES_PER_VERSION,
  codeHash,
  codeTarget,
  maskEmail,
  maskPhone,
  maskTo,
  nameMismatchWarning,
  sameSignerName,
  newChallengeId,
  newCode,
  type CodeSender,
} from "./codes.ts";
import { appendLog, checkLog, nextLine, type LogCheck } from "./log.ts";
import { actor, actorData } from "./actor.ts";
import { recordOf, type AgreementRecord } from "./record.ts";
import { changes, check, dayIn, hasUnseen, isTimeZone, unhide, checkAnswers, type Answers, type Change, type Doc, type Problem } from "@yesdoc/schema";

import { money, PickError, type Draft } from "./model.ts";
import { termReviews, type TermEvent, type TermSide } from "./term-actions.ts";
import { methodSays, obligations, PAYMENT_METHODS, stepRefundLimits, type Obligations, type PaymentMethod, type StepPayment } from "./obligations.ts";
import { answersOf, draftToDoc, freezeDoc, previewDoc, type FrozenDoc, type ShownDoc } from "./parts.ts";
import { pdfLook } from "./brand.ts";
import { receivedOnSteps } from "./payment-schedule.ts";
import { checkPayments, paymentsFit } from "./payment-total.ts";
import { allocatedTax, refundedTax, signedTax } from "./statement-tax.ts";
import { addSignaturePage, checkMark, drawStatement, drawVersion, type Mark, type PlainReadFact, type StatementFacts } from "./pdf.ts";
import { editFormPages, fillForm, FORM_BYTES, FORM_PAGES, formTextProblem, isPdf, mergeForms, placeKey, readForm, stampForm, type Decide, type ReadForm } from "./form.ts";
import type { SealKey } from "./seal-key.ts";
import { saveSealedPdf } from "./seal/pdf-seal.ts";
import { LogConflict, type Challenge, type EventRecord, type LogLine, type Store } from "./store.ts";
import { YesdocError } from "./errors.ts";
import { answerSchedule, cancelSchedule, enableSchedule, offerSchedule, type AnswerSchedule, type EnableSchedule, type OfferSchedule, type ScheduleRule } from "./scheduling.ts";

export { YesdocError } from "./errors.ts";
export type { AnswerSchedule, EnableSchedule, OfferSchedule, ScheduleRule } from "./scheduling.ts";

/** A document as the business or its agent writes it. The service gives it its id. */
export type DocInput = Omit<Doc, "id">;
/** A proposal in the older shape. It is turned into parts when it is sent. */
export type DraftInput = Omit<Draft, "id">;
/** The review link commits to both the proposed wording and the version it edits. */
type KeptRequest = { baseRev: number; wanted: Doc };

// Date.parse alone silently rolls some invalid dates into the next month.
function calendarDay(day: string) {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

export type DocStatus =
  /** Sent or revised, or a change order is proposed; the signer is reading and picking. */
  | "open"
  /** The signer tapped Sign and version N waits for a signature. */
  | "frozen"
  | "signed"
  /** The business took it back before everyone signed. Nothing follows. */
  | "withdrawn";

/** A point on the strip of nodes (docs/product.md). */
export type DocNode =
  | { kind: "sent" | "revised"; seq: number; at: string; rev: number; note?: string }
  | { kind: "signed"; seq: number; at: string; n: number; sealed: string; timeZone?: string }
  /** A change order the business proposed, or took back. */
  | { kind: "proposed"; seq: number; at: string; k: number; rev: number; note: string }
  | { kind: "withdrawn"; seq: number; at: string; k: number }
  /** The business took the whole agreement back before everyone signed. */
  | { kind: "recalled"; seq: number; at: string; note?: string }
  /** The signer undid a signature their agent made, within the sender's undo window. */
  | { kind: "undone"; seq: number; at: string; n: number }
  /** A change order the signer signed: version n replaces the one before. */
  | { kind: "change"; seq: number; at: string; k: number; n: number; sealed: string }
  /** An invoice the business issued, or took back. */
  | { kind: "invoice"; seq: number; at: string; i: number; amountCents: number; sealed: string }
  | { kind: "voided"; seq: number; at: string; i: number; note: string }
  /** A payment the business recorded on invoice i. */
  | { kind: "paid"; seq: number; at: string; i: number; p: number; amountCents: number; sealed: string }
  /** Money on a step of the schedule, or given back on one. */
  | { kind: "step-paid" | "step-refunded"; seq: number; at: string; p: number; step: string; amountCents: number; method: PaymentMethod; source: "recorded" | "stripe"; sealed?: string };

/** An invoice under a signed document. */
export type Invoice = {
  i: number;
  /** Business-wide display number. The per-document i still identifies the PDF route. */
  number?: string;
  taxCents?: number;
  amountCents: number;
  /** Received on it so far. */
  paidCents: number;
  at: string;
  /** The signed version it was issued under. */
  n: number;
  due?: string;
  note?: string;
  sealed: string;
  voided?: { at: string; note: string };
  payments: { p: number; at: string; amountCents: number; taxCents?: number; note?: string; sealed: string }[];
};

/** A change the reader asked for. */
export type Ask = {
  r: number;
  at: string;
  text: string;
  /** Only set when the host verified the requester as this signer. */
  signerId?: string;
  /** The signer isn't going ahead. It stands until they take it back, or the business revises or withdraws. */
  declines?: true;
  /** The id of the part or line it is about. */
  about?: string;
  /** The document as the reader would have it, kept as a blob. */
  draft?: string;
  /** Digest of a connector request, scoped to the agreement and reader. */
  requestHash?: string;
  /** The revision it was asked against. */
  rev: number;
  /** A different revision supersedes the request without claiming it was granted. */
  answered?:
    | { at: string; how: "revised" | "proposed" | "superseded"; rev: number }
    | { at: string; how: "replied" | "declined"; note: string }
    /** Taken back by the signer, or closed because the agreement itself was withdrawn. */
    | { at: string; how: "withdrawn" | "closed" };
};

/** One signer's signature on a version that has several. */
export type Signature = {
  signer: string;
  at: string;
  typedName: string;
  /** The sealed file with the signatures up to and including this one. */
  sealed: string;
  /** The drawn mark, kept as a blob. */
  mark?: string;
  proof: string;
  /** Values this signer filled into their `text` or `check` places on an uploaded form. */
  fields?: Record<string, string | boolean>;
};

/** Limit for requests left by readers who have not verified a signing identity. */
export const OPEN_ASKS = 5;

export type DocState = {
  docId: string;
  status: DocStatus;
  /** The draft revision in force, and the hash of its blob. */
  rev: number;
  draft: string;
  /** The highest revision number used so far. */
  lastRev: number;
  /** The version waiting for a signature, or the one that was signed, with
   * the signatures it has so far when there are several signers. */
  version?: { n: number; fingerprint: string; pdf: string; rev: number; signatures: Signature[] };
  /** Which signer each code of the current version was sent for. */
  codeFor: Record<string, string>;
  /** The highest version number used so far, thrown away or not. */
  lastN: number;
  /** Codes sent for the current version. */
  codes: number;
  /** The signed version that stands. While a change order is open, this is
   * still the agreement: the change counts only once it is signed. */
  signed?: { n: number; fingerprint: string; sealed: string; at: string; rev: number; draft: string };
  /** The change order waiting for the signer, and how many there have been. */
  change?: { k: number; note: string; rev: number; proposedRev: number };
  changes: number;
  /** When the business took the agreement back, and what it told the signers. */
  withdrawn?: { at: string; note?: string };
  /** Every invoice, voided or not. The totals leave voided ones out. */
  invoices: Invoice[];
  invoicedCents: number;
  paidCents: number;
  payments: number;
  nodes: DocNode[];
  /** Every change the reader asked for, answered or not. */
  asks: Ask[];
  /** Steps of the schedule the business marked done, by step id. */
  termEvents?: TermEvent[];
  done: Record<string, { at: string; note?: string }>;
  /** Money on steps of the schedule, and money given back, oldest first. */
  stepPayments: StepPayment[];
  /** Optional time confirmations, kept separate from signed terms and payments. */
  scheduling?: ScheduleRule[];
  head: LogLine;
};

/** An invoice reserves its entire amount, including payments already applied.
 * A scheduled payment (including money in trust) reserves its net amount.
 * A price reduction can make old invoice balances exceed today's signed cap. */
export function billingLimits(state: Pick<DocState, "invoicedCents" | "paidCents" | "stepPayments">, signedTotal: number | undefined) {
  const netStepCents = receivedOnSteps(state.stepPayments);
  const collectibleCents = signedTotal === undefined ? undefined : Math.max(0, signedTotal - netStepCents - state.paidCents);
  const outstanding = state.invoicedCents - state.paidCents;
  return {
    netStepCents,
    collectibleCents,
    owedBackCents: signedTotal === undefined ? 0 : Math.max(0, netStepCents + state.paidCents - signedTotal),
    unbilledCents: collectibleCents === undefined ? undefined : Math.max(0, collectibleCents - outstanding),
    overcommittedCents: collectibleCents === undefined ? 0 : Math.max(0, outstanding - collectibleCents),
  };
}

/** A reader with only the shared link can never pause another person's signature. */
export function pendingSignerAsk(state: Pick<DocState, "asks">, signerId: string): Ask | undefined {
  if (!signerId) return undefined;
  return state.asks.find((ask) => ask.signerId === signerId && !ask.answered);
}

/** A signer said no to what is waiting for signatures, so nobody else is asked to sign it. */
export const declinedAsk = (state: Pick<DocState, "asks">): Ask | undefined => state.asks.find((ask) => ask.declines && !ask.answered);

/** Whose signature to ask for now: up next, not waiting for an answer, and nobody said no. */
export function toChase(signers: Doc["signers"], state: Pick<DocState, "asks" | "version">): Doc["signers"] {
  return declinedAsk(state) ? [] : readyToSign(signers, state.version).filter((one) => !pendingSignerAsk(state, one.id));
}

function checkPendingAsk(state: DocState, signerId: string) {
  const ask = pendingSignerAsk(state, signerId);
  if (ask?.declines) throw new YesdocError("ask_pending", "You declined this. Choose “Change my mind” before signing.", { r: ask.r });
  if (ask) throw new YesdocError("ask_pending", "Your change request is waiting for a response. Wait for a reply or withdraw the request before signing.", { r: ask.r });
}

function checkTypedName(typedName: string, expected: string, confirmed?: boolean) {
  if (sameSignerName(typedName, expected) || confirmed === true) return;
  throw new YesdocError("name_mismatch", nameMismatchWarning(typedName, expected), { typedName, expectedName: expected });
}

export type CodeRequest = {
  challengeId: string;
  /** The masked address the code went to. */
  sentTo: string;
  expiresAt: string;
  /** Only in demo mode (YESDOC_DEMO_SHOW_CODE=1). */
  demoCode?: string;
};

export type SignInput = {
  challengeId: string;
  code: string;
  /** The name the signer typed. */
  typedName: string;
  /** The drawn signature (see checkMark in pdf.ts). */
  mark: unknown;
  /** The signer ticked that they agree to the consent sentence. */
  agree: boolean;
  /** Set when the typed name differs from the signer's name and they confirmed that. */
  confirmName?: boolean;
  /** Values filled into this signer's `text` and `check` places on an uploaded form. */
  fields?: Record<string, string | boolean>;
  /** Where the signing came from, for the log. */
  client?: { ip?: string; userAgent?: string };
};

/** A signature by someone whose email this host already confirmed with a
 * code, in the same browser (see signConfirmed). */
export type ConfirmedSignInput = Omit<SignInput, "challengeId" | "code"> & {
  /** The frozen version the signer reviewed. A new set of choices can change it without a revision. */
  n: number;
  /** With several signers on the same address, which one. */
  signerId?: string;
  /** The earlier confirmation: the address, when, and the code it used. */
  confirmed: { email: string; at: string; doc: string; challenge: string };
};

export type SealCheck = {
  /** The seal inside the file: the check that does not depend on this host. */
  seal: Status;
  problems: string[];
  /** SHA-256 of the file. */
  sha256: string;
  /** SHA-256 of the certificate on the last seal. */
  certificate: string | null;
  /** The last seal uses one of this install's current certificates. */
  sealedByThisInstall: boolean;
  /** What this host's store says about the file: only that it still agrees,
   * never names or contents (rule 10). */
  host: { n: number; sealedAt: string } | null;
};

/** A version every signer has signed. */
export type Completed = {
  docId: string;
  n: number;
  title: string;
  /** The change order's number, when what was signed is a change order. */
  change?: number;
  /** The sealed PDF, as signed. */
  sealed: Uint8Array;
  sha256: string;
  /** Set when the business recorded an in-person signing and tells the signers itself. */
  quiet?: boolean;
};

/** One signer's ink signature, made in person on the business's own device. */
export type InkSignature = {
  signerId: string;
  /** The name the signer printed or the business took down. */
  typedName: string;
  /** When they signed in ink (ISO 8601). */
  signedAt: string;
};

/** An agreement signed in ink, in person, that the business records with YesDoc. */
export type InPersonInput = {
  /** The document, with `form.signedOnPaper: true` and the signed pages uploaded as the form. */
  doc: DocInput;
  signatures: InkSignature[];
  /** Who took the signatures, e.g. "Delton Smith, Yellowhead Home & Glass". */
  recordedBy: string;
  /** The business tells the signers itself, so YesDoc sends no completed copy. */
  quiet?: boolean;
};

export type ServiceOptions = {
  store: Store;
  sealKey: SealKey;
  /** Optional separate seal for a completed electronic agreement or change order. */
  finalSealKey?: SealKey;
  /** Restrict the separate key to eligible documents. Errors stop signing. */
  useFinalSeal?: (docId: string) => Promise<boolean>;
  /** Told when the separate key couldn't seal a final copy (allowance used up,
   * provider down) and the standard seal was used instead. The person still
   * signs; the record says which seal was used. */
  onFinalSealFallback?: (info: { docId: string; n: number; title: string; reason: string }) => Promise<void>;
  /** Delivers codes. Needed unless demo is on. */
  sender?: CodeSender;
  /** Show codes on screen and mark every signature page as carrying no
   * proof of who signed. Hosts turn it on with demoFromEnv(). */
  demo?: boolean;
  /** How the signature page names the sealer, e.g. "the yesdoc install at example.com". */
  sealedBy?: string;
  /** The public check page, printed on the signature page. */
  verifyUrl?: string;
  /** An RFC 3161 time-stamping service, so each seal carries a trusted time
   * (PAdES B-T). If it can't be reached, the seal goes on without one. */
  timestampUrl?: string;
  /** A decision model that says what each line, box and field on an uploaded form is for. Without one, the labels are read by rule. */
  decide?: Decide;
  /** The plain read both sides were shown of a revision, if there was one, for the signature page to name. */
  plainRead?: (docId: string, rev: number) => Promise<PlainReadFact | undefined>;
  now?: () => Date;
  /** The time zone days are counted in when an agreement doesn't name its own. */
  timeZone?: string;
};

export class SigningService {
  private readonly store: Store;
  private readonly sealKey: SealKey;
  private readonly finalSealKey?: SealKey;
  private readonly useFinalSeal?: ServiceOptions["useFinalSeal"];
  private readonly onFinalSealFallback?: ServiceOptions["onFinalSealFallback"];
  private readonly sender?: CodeSender;
  private readonly demo: boolean;
  private readonly sealedBy: string;
  private readonly verifyUrl?: string;
  private readonly timestampUrl?: string;
  private readonly signedListeners: ((done: Completed) => Promise<void>)[] = [];
  private readonly decide?: Decide;
  private readonly plainRead?: ServiceOptions["plainRead"];
  private readonly now: () => Date;
  /** Where days are counted when an agreement names no time zone. */
  readonly timeZone: string;

  constructor(options: ServiceOptions) {
    this.store = options.store;
    this.sealKey = options.sealKey;
    this.finalSealKey = options.finalSealKey;
    this.useFinalSeal = options.useFinalSeal;
    this.onFinalSealFallback = options.onFinalSealFallback;
    this.sender = options.sender;
    this.demo = options.demo ?? false;
    this.sealedBy = options.sealedBy ?? "this yesdoc install";
    this.verifyUrl = options.verifyUrl;
    this.timestampUrl = options.timestampUrl;
    this.decide = options.decide;
    this.plainRead = options.plainRead;
    this.now = options.now ?? (() => new Date());
    this.timeZone = options.timeZone ?? "UTC";
    if (!isTimeZone(this.timeZone)) throw new Error(`"${this.timeZone}" is not a time zone. Use a name such as America/Edmonton.`);
    if (!this.sender && !this.demo)
      throw new YesdocError("no_sender", "Codes need a sender. Pass a sender, or turn on demo mode to show codes on screen.");
  }

  /** The business sends a new document. A host resuming a send may supply its own
   * unguessable document id. An existing log at that id causes LogConflict. */
  async create(input: DocInput | DraftInput, note?: string, docId = randomBytes(16).toString("base64url"), onPaper = false): Promise<{ docId: string; rev: number }> {
    const draft = await this.keepDraft(docId, input, { onPaper });
    const line = nextLine(docId, undefined, { kind: "sent", data: withActor({ rev: 1, draft, ...(note ? { note } : {}) }), at: this.now() });
    await this.store.appendEvent(docId, line, line.prev);
    return { docId, rev: 1 };
  }

  /** The business sends a new revision before signing. A version frozen
   * from the old revision is thrown away: the signer starts again. */
  async revise(docId: string, input: DocInput | DraftInput, note: string, answering?: number, expectedRev?: number, proposalId?: string, reviewedHead?: string): Promise<{ rev: number }> {
    if (typeof note !== "string" || !unhide(note).trim())
      throw new YesdocError("note_needed", "Say in a line what changed, so the signer knows why there is a new revision.");
    const state = await this.state(docId);
    checkStands(state);
    checkReview(state, reviewedHead);
    checkBaseRevision(state, expectedRev);
    if (state.status === "signed")
      throw new YesdocError("signed", "This document is signed. A change after signing is a change order: propose one instead.");
    const draft = await this.keepDraft(docId, input, { revising: state });
    if (draft === state.draft) throw new YesdocError("unchanged", "This revision is the same as the one in force.");
    if (state.change && draft === state.signed?.draft)
      throw new YesdocError("unchanged", "This is the same as the signed agreement. Withdraw the change order instead.");
    const rev = state.lastRev + 1;
    await this.append(state, "revised", {
      rev,
      draft,
      note: unhide(note).trim(),
      ...(state.version ? { discards: state.version.n } : {}),
      ...await this.requestChanges(state, draft, answering),
      ...(proposalId ? { proposalId } : {}),
    });
    return { rev };
  }

  /** The business proposes a change to a signed document. The signed
   * version stands until the signer signs the change. */
  async proposeChange(docId: string, input: DocInput | DraftInput, note: string, answering?: number, expectedRev?: number, proposalId?: string, reviewedHead?: string): Promise<{ k: number; rev: number }> {
    if (typeof note !== "string" || !unhide(note).trim())
      throw new YesdocError("note_needed", "Say in a line what the change is for, so the signer knows why they are asked to sign again.");
    const state = await this.state(docId);
    checkReview(state, reviewedHead);
    checkBaseRevision(state, expectedRev);
    if (!state.signed) throw new YesdocError("not_signed", "This document is not signed yet. Revise it instead.");
    if (state.change) throw new YesdocError("change_open", `Change order ${state.change.k} is still waiting. Revise it or withdraw it first.`);
    const draft = await this.keepDraft(docId, input, { revising: state });
    if (draft === state.signed.draft) throw new YesdocError("unchanged", "This is the same as the signed agreement.");
    const k = state.changes + 1;
    const rev = state.lastRev + 1;
    await this.append(state, "change.proposed", { k, rev, draft, note: unhide(note).trim(), changes: state.signed.n, ...await this.requestChanges(state, draft, answering), ...(proposalId ? { proposalId } : {}) });
    return { k, rev };
  }

  /** The reader asks the business for a change, in words, optionally with
   * the document as they would have it. Answers the reader can give on the
   * page are not asks: the host should apply those instead (see `room`).
   * Supply signerId only after the host verifies this signer's identity. */
  async ask(docId: string, input: {
    text: string; about?: string; baseRev?: number; /** Not going ahead, from a verified signer. The words are optional. */ declines?: boolean;
  } & (
    | { wanted?: Doc | string; signerId?: string; retry?: never }
    | { wanted?: string; signerId?: never; retry: { scope: string; requestId?: string } }
  )): Promise<{ r: number; replayed?: true }> {
    const text = (typeof input?.text === "string" ? unhide(input.text).replace(/\r\n/g, "\n").trim() : "") || (input?.declines ? "I’m not going ahead with this." : "");
    if (!text) throw new YesdocError("ask_empty", "Say in words what you would like changed.");
    if (text.length > 2000) throw new YesdocError("ask_long", "An ask is up to 2,000 characters.");
    const { doc, state } = await this.doc(docId);
    checkStands(state);
    if (input.declines) {
      if (!input.signerId) throw new YesdocError("which_signer", "Only a signer can decline.");
      if (state.status === "signed") throw new YesdocError("signed", "This agreement is already signed.");
    }
    const about = input.about === undefined || input.about === "" ? undefined : String(input.about);
    // The log append is the uniqueness boundary across workers. Never put a raw reader
    // identifier or caller-supplied operation ID in the agreement. Verified requests
    // follow their own signer-specific approval path.
    const retry = input.retry;
    const requestHash = retry && sha256(JSON.stringify([docId, retry.scope, retry.requestId
      ? ["id", retry.requestId] : ["legacy", state.rev, text, about, input.wanted]]));
    const replay = (snapshot: DocState) => {
      if (!requestHash) return;
      const prior = snapshot.asks.find(a => a.requestHash === requestHash && (retry?.requestId || !a.answered));
      if (!prior) return;
      if (prior.text !== text || prior.about !== about || prior.draft !== input.wanted)
        throw new YesdocError("request_reused", "This request ID was used for another ask. Review the new message and get fresh approval with a new request ID.");
      return { r: prior.r, replayed: true as const };
    };
    const previous = replay(state);
    if (previous) return previous;
    checkBaseRevision(state, input.baseRev);
    if (input.signerId !== undefined) {
      if (!doc.signers.some((signer) => signer.id === input.signerId)) throw new YesdocError("which_signer", "This signer is not on the agreement.");
      checkPendingAsk(state, input.signerId);
    } else if (state.asks.filter((one) => !one.signerId && !one.answered).length >= OPEN_ASKS)
      throw new YesdocError("asks_waiting", `${OPEN_ASKS} asks are already waiting for ${doc.from.name}. Wait for an answer before asking again.`);
    if (about !== undefined && !anchorIds(doc).has(about)) throw new YesdocError("ask_about", `There is no part or line "${about}" in this document.`);
    const draft = input.wanted === undefined || input.wanted === "" ? undefined : (await this.prepareWanted(doc, state, input.wanted)).draft;
    const r = state.asks.length + 1;
    try {
      await this.append(state, "asked", { r, text, rev: state.rev, ...(requestHash ? { requestHash } : {}),
        ...(input.signerId ? { signerId: input.signerId } : {}), ...(input.declines ? { declines: true } : {}), ...(about ? { about } : {}), ...(draft ? { draft } : {}) });
    } catch (error) {
      if (requestHash && error instanceof LogConflict) {
        const winner = replay(await this.state(docId));
        if (winner) return winner;
      }
      throw error;
    }
    return { r };
  }

  /** Only the requester, verified by the host, can resume signing this way. */
  async withdrawAsk(docId: string, r: number, signerId: string): Promise<void> {
    const state = await this.state(docId);
    const ask = state.asks.find((one) => one.r === r);
    if (!ask) throw new YesdocError("not_found", `No ask ${r} on ${docId}`);
    if (!ask.signerId || ask.signerId !== signerId) throw new YesdocError("ask_owner", "Only the signer who requested this change can withdraw it.");
    if (ask.answered) throw new YesdocError("ask_answered", "This request is already closed.");
    await this.append(state, "ask.withdrawn", { r, signerId });
  }

  /** Keeps the document as the reader would have it, without asking for it
   * yet, so the reader can look it over and send the ask themselves. Takes
   * the document, or the hash an earlier call returned. Returns the hash. */
  async keepWanted(docId: string, wanted: Doc | string): Promise<string> {
    const { doc, state } = await this.doc(docId);
    return (await this.prepareWanted(doc, state, wanted)).draft;
  }

  private async prepareWanted(doc: Doc, state: DocState, wanted: Doc | string) {
    const docId = doc.id;
    let want: Doc;
    if (typeof wanted === "string") {
      const bytes = /^[0-9a-f]{64}$/.test(wanted) ? await this.store.getBlob(wanted) : undefined;
      const gone = new YesdocError("ask_gone", "That written-out change is not here any more. Ask your assistant to write it again.");
      if (!bytes || sha256(bytes) !== wanted) throw gone;
      let kept: KeptRequest | Doc;
      try {
        kept = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw gone;
      }
      if (!kept || typeof kept !== "object") throw gone;
      want = "wanted" in kept ? kept.wanted : kept;
      if (want?.id !== docId || !Array.isArray(want.parts)) throw gone;
      // A legacy review link carries no base. It is safe while there has only ever been one revision.
      if ("wanted" in kept) {
        if (!Number.isSafeInteger(kept.baseRev)) throw gone;
        checkBaseRevision(state, kept.baseRev);
      } else if (state.lastRev !== 1) throw new YesdocError("revised", "Prepare a new request from the current agreement.");
    } else want = { ...wanted, id: docId };
    checkRequestScope(doc, want);
    const checked = await this.checkedDraft(docId, want, false, state.stepPayments);
    const diff = changes(doc, checked);
    if (!diff.length) throw new YesdocError("unchanged", "That is the document as it already reads.");
    const kept: KeptRequest = { baseRev: state.rev, wanted: checked };
    const draft = await this.store.putBlob(new TextEncoder().encode(canonical(kept)));
    return { draft, wanted: checked, changes: diff };
  }

  /** A written-out change kept by keepWanted, and what it changes. */
  async wanted(docId: string, sha: string): Promise<{ wanted: Doc; changes: Change[] }> {
    const { doc, state } = await this.doc(docId);
    const checked = await this.prepareWanted(doc, state, sha);
    return { wanted: checked.wanted, changes: checked.changes };
  }

  /** The document as the reader asked for it in ask r, if they gave one. */
  async asked(docId: string, r: number): Promise<{ ask: Ask; wanted?: Doc; changes?: Change[] }> {
    const { doc, state } = await this.doc(docId);
    const ask = state.asks.find((one) => one.r === r);
    if (!ask) throw new YesdocError("not_found", `No ask ${r} on ${docId}`);
    if (!ask.draft) return { ask };
    const wanted = await this.readDoc(ask.draft);
    const before = ask.rev === state.rev ? doc : await this.revision(docId, ask.rev);
    return { ask, wanted, changes: changes(before, wanted) };
  }

  /** The business makes the change the reader asked for, as they asked
   * for it: a revision before signing, a change order after. */
  async acceptAsk(docId: string, r: number, note?: string, reviewedHead?: string): Promise<{ rev: number; k?: number }> {
    const { ask, wanted } = await this.asked(docId, r);
    if (ask.answered) throw new YesdocError("ask_answered", `Ask ${r} was already answered.`);
    if (!wanted) throw new YesdocError("ask_words", "This ask is in words only. Revise the document to answer it.");
    const said = oneLine(note) ?? (ask.signerId ? "Updated in response to a signer’s request. Review the changed terms." : `Changed as you asked: ${ask.text.replace(/\s+/g, " ").slice(0, 200)}`);
    const state = await this.state(docId);
    checkReview(state, reviewedHead);
    checkBaseRevision(state, ask.rev);
    if (state.status === "signed") return this.proposeChange(docId, wanted, said, r, ask.rev, undefined, reviewedHead);
    if (state.change && !ask.signerId) throw new YesdocError("change_open", `Change order ${state.change.k} is waiting. Revise it instead.`);
    return this.revise(docId, wanted, said, r, ask.rev, undefined, reviewedHead);
  }

  /** Record the revision and the requests it closes in one event, even for a manual alternative. */
  private async requestChanges(state: DocState, draft?: string, r?: number): Promise<{ answers?: number; supersedes?: number[] }> {
    if (r !== undefined) {
      const ask = state.asks.find((one) => one.r === r);
      if (!ask) throw new YesdocError("not_found", `No ask ${r} on ${state.docId}`);
      if (ask.answered) throw new YesdocError("ask_answered", `Ask ${r} was already answered.`);
      checkBaseRevision(state, ask.rev);
      if (ask.draft) {
        // Older requests may predate the current restrictions. Check them again at acceptance.
        const wanted = await this.readDoc(ask.draft);
        const before = await this.readDoc(state.draft);
        checkRequestScope(before, wanted);
        if (!changes(before, wanted).length) throw new YesdocError("unchanged", "That is the document as it already reads.");
        if (fingerprint(wanted) !== draft) throw new YesdocError("ask_mismatch", "These terms differ from the request. Send them as a separate revision.");
      }
    }
    const supersedes = state.asks.filter((ask) => ask.signerId && !ask.answered && ask.r !== r).map((ask) => ask.r);
    return { ...(r !== undefined ? { answers: r } : {}), ...(supersedes.length ? { supersedes } : {}) };
  }

  /** The business answers ask r in words instead of making the change as
   * asked: no, or what it did instead. The reader sees the reply. */
  async replyToAsk(docId: string, r: number, note: string, how?: "declined", reviewedHead?: string): Promise<void> {
    const reason = oneLine(note);
    if (!reason) throw new YesdocError("note_needed", "Say in a line what you did about it, or why not, so the reader knows where they stand.");
    const state = await this.state(docId);
    checkReview(state, reviewedHead);
    const ask = state.asks.find((one) => one.r === r);
    if (!ask) throw new YesdocError("not_found", `No ask ${r} on ${docId}`);
    if (ask.answered) throw new YesdocError("ask_answered", `Ask ${r} was already answered.`);
    if (ask.declines) throw new YesdocError("declined", "They declined this agreement. Revise it to offer something else, or withdraw it.");
    await this.append(state, how === "declined" ? "ask.declined" : "ask.replied", { r, note: reason });
  }

  async enableSchedule(docId: string, input: EnableSchedule): Promise<ScheduleRule> {
    return (await this.updateSchedule(docId, "schedule.enabled", async (state, now) => {
      const signed = state.signed && await this.frozen(docId, state.signed.n, state.signed.fingerprint);
      return enableSchedule(state, input, now, signed);
    })).rule;
  }

  /** Notify the signer only on created=true. Replays return the current decision. */
  async offerSchedule(docId: string, input: OfferSchedule) {
    return this.updateSchedule(docId, "schedule.offered", (state, now) => offerSchedule(state, input, now));
  }

  async answerSchedule(docId: string, input: AnswerSchedule): Promise<ScheduleRule> {
    return (await this.updateSchedule(docId, "schedule.answered", (state, now) => answerSchedule(state, input, now))).rule;
  }

  async cancelSchedule(docId: string, id: string): Promise<ScheduleRule> {
    return (await this.updateSchedule(docId, "schedule.cancelled", state => cancelSchedule(state, id))).rule;
  }

  /** Compare-and-append a complete, bounded rule. Retry a race against fresh
   * state so only the winning offer can result in a notification. */
  private async updateSchedule(docId: string, kind: string, next: (state: DocState, now: Date) => ScheduleRule | Promise<ScheduleRule>) {
    for (let attempt = 0; ; attempt++) {
      const state = await this.state(docId);
      const now = this.now();
      const rule = await next(state, now);
      // Returning an existing rule unchanged acknowledges a replay.
      if (state.scheduling?.includes(rule)) return { rule, created: false };
      try {
        await this.append(state, kind, { rule }, now);
        return { rule, created: true };
      } catch (error) {
        if (attempt || !(error instanceof LogConflict)) throw error;
      }
    }
  }

  /** Where every step of the signed schedule stands today, and which is
   * next. Nothing when the document is not signed or has no schedule. */
  async obligations(docId: string): Promise<Obligations | undefined> {
    return this.scheduleFor(await this.state(docId));
  }

  /** Use the same signed version for amounts and dates, even during a change.
   * The list already has the state. Avoid replaying its log for each field. */
  async signedTerms(state: DocState) {
    if (!state.signed) return undefined;
    const frozen = await this.frozen(state.docId, state.signed.n, state.signed.fingerprint);
    const due = await this.scheduleFor(state, frozen);
    return { frozen, due };
  }

  async confirmTerm(docId: string, side: TermSide, token: string, head: string) {
    const state = await this.state(docId);
    const now = this.now();
    const term = (await this.scheduleFor(state, undefined, now))?.term;
    const offer = term && state.signed && termReviews(docId, state.signed.n, term, side).find(o => o.token === token);
    if (!offer || !term || !state.signed || state.head.hash !== head)
      throw new YesdocError("term_changed", "The agreement or date changed. Review the term again.");
    const event = termEvent(offer, term.key, state.signed.n, side, now);
    await this.append(state, "term.action", { event }, now);
    return event;
  }

  /** Where the payments would stand once a person confirms this action, so they
   * can see what it does to the money first. */
  async termOutcome(state: DocState, side: TermSide, token: string): Promise<Obligations | undefined> {
    const now = this.now();
    const term = (await this.scheduleFor(state, undefined, now))?.term;
    const offer = term && state.signed && termReviews(state.docId, state.signed.n, term, side).find(o => o.token === token);
    if (!offer || !term || !state.signed) return undefined;
    const event = termEvent(offer, term.key, state.signed.n, side, now);
    // A request does nothing until the other side agrees. Show it as if they did today.
    if (event.action === "end") event.ends = term.today;
    if (event.action === "renew" || event.action === "end") event.action = "accept";
    return this.scheduleFor({ ...state, termEvents: [...state.termEvents ?? [], event] }, undefined, now);
  }

  /** The signed total as it stands today: renewals add months to it and an early end takes payments off. */
  async agreed(state: DocState, signed: FrozenDoc): Promise<{ totalCents: number; taxCents: number }> {
    const due = await this.scheduleFor(state, signed);
    return { totalCents: due?.agreedCents ?? signed.totalCents, taxCents: due?.agreedTaxCents ?? signed.taxCents };
  }

  private async scheduleFor(state: DocState, signed?: FrozenDoc, now = this.now()): Promise<Obligations | undefined> {
    const { docId } = state;
    if (!state.signed) return undefined;
    if (signed && !signed.parts.some(part => part.kind === "schedule" || part.kind === "term")) return undefined;
    const doc = await this.readDoc(state.signed.draft);
    if (!doc.parts.some((part) => part.kind === "schedule" || part.kind === "term")) return undefined;
    const frozen = signed ?? await this.version(docId, state.signed.n);
    const kept = new Set(frozen.parts.map((part) => part.id));
    // Dates counted from signing count from the first signature: a change order does not move them.
    const first = state.nodes.find((node) => node.kind === "signed");
    const zone = doc.timeZone ?? first?.timeZone ?? this.timeZone;
    // Agreements signed before the zone was kept have shown their UTC day
    // since. It still starts their term, so their dates and notices stand.
    const at = first?.at ?? state.signed.at;
    const signedOn = first?.timeZone ? dayIn(at, first.timeZone) : at.slice(0, 10);
    const today = dayIn(now, zone);
    return obligations(doc, answersOf(doc, frozen), {
      totalCents: frozen.totalCents,
      taxCents: frozen.taxCents,
      signedOn,
      today: today < signedOn ? signedOn : today,
      timeZone: zone,
      termEvents: state.termEvents,
      version: state.signed.n,
      canAct: state.status === "signed" && !state.change && !!doc.signers[0]?.email,
      paidCents: state.paidCents,
      payments: state.stepPayments,
      stepPaymentCount: frozen.change?.stepPaymentCount,
      done: state.done,
      shown: (partId) => kept.has(partId),
      signedCents: Object.fromEntries(frozen.parts.flatMap((part) => (part.kind === "schedule" && !part.steps.some((step) => step.every) ? part.steps.flatMap((step) => (step.cents === undefined ? [] : [[step.id, step.cents]])) : []))),
    });
  }

  /** Web forms carry the head they were reviewed against. Check the same
   * snapshot that append will compare atomically, including on retries.
   * A refreshed form can intentionally record another equal amount. */
  private async billingSnapshot(docId: string, expectedHead?: string) {
    const { state, lines } = await this.snapshot(docId);
    if (expectedHead !== undefined && expectedHead !== state.head.hash)
      throw new LogConflict(docId, expectedHead, state.head.hash);
    return { state, lines };
  }

  /** Money on a step of the signed schedule. The business records money that
   * came outside the payment processor (an e-Transfer, a cheque, cash, or a
   * deposit held in trust); `source: "stripe"` is for the processor's own
   * confirmation. By default it is all that is left on the step. A step paid
   * in full keeps that amount from then on. A sealed receipt is made for both
   * sides. */
  async payStep(
    docId: string,
    stepId: string,
    input: { amountCents?: number; method: PaymentMethod; paidOn?: string; reference?: string; note?: string; heldBy?: string; source?: "recorded" | "stripe"; processorKey?: string },
    expectedHead?: string,
  ): Promise<{ p: number; sealed: string; leftCents: number; settled: boolean }> {
    const { state, lines } = await this.billingSnapshot(docId, expectedHead);
    const processor = processorFields(lines, input, false);
    if (!state.signed) throw new YesdocError("not_signed", "This agreement is not signed yet. Payments are recorded on a signed schedule.");
    const due = await this.scheduleFor(state);
    const step = due?.steps.find((one) => one.id === stepId);
    if (!step) throw new YesdocError("not_found", `The signed agreement has no step "${stepId}".`);
    if (step.cents === undefined || step.leftCents === undefined) throw new YesdocError("not_payment", `"${step.text}" is not a payment. Mark it done instead.`);
    if (step.status === "stopped") throw new YesdocError("stopped", `"${step.text}" is no longer due. The agreement ended first.`);
    if (step.status === "refunded") throw new YesdocError("refunded", `"${step.text}" was refunded.`);
    if (step.leftCents === 0) throw new YesdocError("paid", `"${step.text}" is already paid in full.`);
    if (!PAYMENT_METHODS.includes(input.method)) throw new YesdocError("bad_method", `Say how it was paid: one of ${PAYMENT_METHODS.join(", ")}.`);
    const amountCents = input.amountCents === undefined ? step.leftCents : cents(input.amountCents, "The payment");
    const signed = await this.version(docId, state.signed.n);
    if (amountCents > step.leftCents)
      throw new YesdocError("over_step", `Only ${money(step.leftCents, signed.currency)} is left to pay on "${step.text}".`, { leftCents: step.leftCents });
    const priced = signed.parts.some(part => part.kind === "lines");
    const agreed = { totalCents: due?.agreedCents ?? signed.totalCents, taxCents: due?.agreedTaxCents ?? signed.taxCents };
    const { unbilledCents } = billingLimits(state, priced ? agreed.totalCents : undefined);
    if (unbilledCents !== undefined && amountCents > unbilledCents)
      throw new YesdocError("over_invoice_credit", `Only ${money(unbilledCents, signed.currency)} is available outside invoices. Record payment on the invoice or void an unpaid invoice first.`, { unbilledCents });
    const now = this.now();
    const paidOn = input.paidOn ?? now.toISOString().slice(0, 10);
    if (!calendarDay(paidOn)) throw new YesdocError("bad_date", "Give the day it was paid as YYYY-MM-DD.");
    if (paidOn > now.toISOString().slice(0, 10)) throw new YesdocError("bad_date", "The day it was paid can't be in the future.");
    const heldBy = input.method === "trust" ? oneLine(input.heldBy) : undefined;
    if (input.method === "trust" && !heldBy) throw new YesdocError("held_by", "Say who holds the money in trust, such as the brokerage or the law firm.");
    const reference = oneLine(input.reference)?.slice(0, 80);
    const note = oneLine(input.note);
    const source = input.source ?? "recorded";
    const leftCents = step.leftCents - amountCents;
    // The receipt's remaining amount must match the line, including earlier
    // refunds and credits already applied from invoices or a price cut.
    const paidCents = step.cents - leftCents;
    const p = state.payments + 1;
    const received = receivedOnSteps(state.stepPayments) + state.paidCents + amountCents;
    const taxCents = heldBy ? undefined : signedTax({ ...signed, ...agreed }, state, amountCents);
    const sealed = await this.seal(state, signed, now, {
      kind: "receipt",
      i: 0,
      at: now.toISOString(),
      amountCents,
      note,
      step: { text: step.text, cents: step.cents, paidCents, method: methodSays(input.method), paidOn, source, ...(reference ? { reference } : {}), ...(heldBy ? { heldBy } : {}) },
      taxCents,
      invoicedCents: state.invoicedCents,
      paidCents: received,
    }, priced);
    await this.append(
      state,
      "step.paid",
      {
        step: stepId,
        p,
        amountCents,
        ...(taxCents !== undefined ? { taxCents } : {}),
        method: input.method,
        source,
        ...processor,
        paidOn,
        sealed,
        ...(reference ? { reference } : {}),
        ...(note ? { note } : {}),
        ...(heldBy ? { heldBy } : {}),
        ...(leftCents === 0 ? { settles: step.cents } : {}),
      },
      now,
      { seal: { sha256: sealed, docId, n: state.signed.n, sealedAt: now.toISOString() } },
    );
    return { p, sealed, leftCents, settled: leftCents === 0 };
  }

  /** Money given back on a step: by the business, outside the payment
   * processor, or confirmed by it. It can't be more than was paid on it. */
  async refundStep(docId: string, stepId: string, input: { amountCents: number; method: PaymentMethod; paidOn?: string; reference?: string; note?: string; source?: "recorded" | "stripe"; processorKey?: string; processorPaymentKey?: string }, expectedHead?: string): Promise<{ p: number }> {
    const { state, lines } = await this.billingSnapshot(docId, expectedHead);
    const processor = processorFields(lines, input, true);
    const step = (await this.scheduleFor(state))?.steps.find((one) => one.id === stepId);
    if (!step || step.cents === undefined) throw new YesdocError("not_found", `The signed agreement has no payment step "${stepId}".`);
    if (!PAYMENT_METHODS.includes(input.method)) throw new YesdocError("bad_method", `Say how it was given back: one of ${PAYMENT_METHODS.join(", ")}.`);
    const amountCents = cents(input.amountCents, "The refund");
    const entries = step.payments ?? [];
    const limits = stepRefundLimits(entries);
    const trust = input.method === "trust";
    const stripe = input.source === "stripe";
    const receipts = stripe
      ? processorHistory(lines, entries, stepId, input.method, input.processorPaymentKey)
      : entries.filter(entry => entry.method !== "trust" && entry.source !== "stripe");
    const paid = stripe ? Math.min(limits.processorCents, receivedOnSteps(receipts))
      : trust ? limits.heldCents : limits.receivedCents;
    const signed = await this.version(docId, state.signed!.n);
    if (amountCents > paid) {
      const source = stripe ? "on the original processor payment" : trust ? "in trust"
        : limits.processorCents ? "with the business outside Stripe" : "with the business";
      const message = limits.unallocatedCents
        ? `Only ${money(paid, signed.currency)} is confirmed ${source} on "${step.text}". An earlier refund has an unclear source. Reconcile the job ledger with the trust and business statements.`
        : `Only ${money(paid, signed.currency)} remains ${source} on "${step.text}".`;
      throw new YesdocError("over_refund", message, { paidCents: paid });
    }
    const now = this.now();
    const paidOn = input.paidOn ?? now.toISOString().slice(0, 10);
    if (!calendarDay(paidOn)) throw new YesdocError("bad_date", "Give the day it was given back as YYYY-MM-DD.");
    if (paidOn > now.toISOString().slice(0, 10)) throw new YesdocError("bad_date", "The day it was given back can't be in the future.");
    const reference = oneLine(input.reference)?.slice(0, 80);
    const note = oneLine(input.note);
    const p = state.payments + 1;
    const taxCents = trust ? undefined : refundedTax(receipts, amountCents);
    await this.append(state, "step.refunded", {
      step: stepId, p, amountCents, ...(taxCents !== undefined ? { taxCents } : {}),
      refundFrom: trust ? "trust" : "business", method: input.method, source: input.source ?? "recorded", ...processor,
      paidOn, ...(reference ? { reference } : {}), ...(note ? { note } : {}),
    }, now);
    return { p };
  }

  /** The business says a step of the signed schedule is done. Payment steps
   * are not marked: recording the payment settles them. */
  async markStep(docId: string, stepId: string, note?: string, expectedHead?: string): Promise<void> {
    const { state } = await this.billingSnapshot(docId, expectedHead);
    const due = await this.scheduleFor(state);
    const step = due?.steps.find((one) => one.id === stepId);
    if (step && step.part === due?.term?.id) throw new YesdocError("term_step", "Review the term to give notice or request a change.");
    if (!step) throw new YesdocError("not_found", `The signed document has no step "${stepId}".`);
    if (step.cents !== undefined) throw new YesdocError("is_payment", "This step is a payment. Record the payment on it and it is settled.");
    if (step.status === "done") throw new YesdocError("step_done", "That step is already marked done.");
    const said = oneLine(note);
    await this.append(state, "step.done", { step: stepId, ...(said ? { note: said } : {}) });
  }

  /** The business takes back that a step was done. */
  async reopenStep(docId: string, stepId: string, expectedHead?: string): Promise<void> {
    const { state } = await this.billingSnapshot(docId, expectedHead);
    if (!state.done[stepId]) throw new YesdocError("not_found", `Step "${stepId}" is not marked done.`);
    await this.append(state, "step.reopened", { step: stepId });
  }

  /** The business takes an agreement back before everyone has signed it. Final:
   * the link stays, but nothing can be signed, asked or changed under it again.
   * `reviewedHead` is the head the person saw, so a signature that lands while
   * they decide is never swept away unseen. */
  async withdraw(docId: string, input: { note?: string; reviewedHead?: string } = {}): Promise<{ signedBy: string[] }> {
    const note = oneLine(input.note);
    const state = await this.state(docId);
    checkStands(state);
    if (state.signed)
      throw new YesdocError("signed", state.change
        ? "This agreement is signed. You can withdraw the change that is waiting, and the signed agreement stands."
        : "Everyone has signed this agreement, so it can't be withdrawn. Propose a change or end it under its terms.");
    checkReview(state, input.reviewedHead);
    await this.append(state, "withdrawn", { rev: state.rev, ...(note ? { note } : {}), ...(state.version ? { discards: state.version.n } : {}) });
    return { signedBy: state.version?.signatures.map((one) => one.signer) ?? [] };
  }

  /** The business takes an unsigned change order back. The signed version stands as it did. */
  async withdrawChange(docId: string, reviewedHead?: string): Promise<void> {
    const state = await this.state(docId);
    checkReview(state, reviewedHead);
    if (!state.change) throw new YesdocError("no_change", "There is no change order waiting.");
    await this.append(state, "change.withdrawn", { k: state.change.k, ...(state.version ? { discards: state.version.n } : {}), ...await this.requestChanges(state) });
  }

  /** The open change order as the signer reads it: what it changes from the
   * signed version, in sentences. */
  async changeOrder(docId: string): Promise<{ k: number; note: string; since: number; changes: Change[]; notes: { rev: number; at: string; note: string }[] } | undefined> {
    const state = await this.state(docId);
    if (!state.change || !state.signed) return undefined;
    const told = await this.changes(docId, state.signed.rev);
    // Notes for this change order only, not for one that was withdrawn before it.
    const from = state.change.proposedRev;
    return { k: state.change.k, note: state.change.note, since: state.signed.n, changes: told.changes, notes: told.notes.filter((entry) => entry.rev >= from) };
  }

  /** Reserve before sealing. A failed seal or a competing update can leave a
   * gap, but never reissue a number. Only an opaque namespace and sequence
   * live in this private register, never an account name or agreement data. */
  private async reserveInvoiceNumber(owner: string, at: Date): Promise<string> {
    if (!owner.trim()) throw new YesdocError("bad_owner", "An account is required for invoice numbering.");
    const key = "host:invoice:" + sha256(owner);
    for (let attempt = 0; attempt < 32; attempt++) {
      try {
        const line = await appendLog(this.store, key, { kind: "invoice.reserved", at });
        return "INV-" + String(line.seq).padStart(6, "0");
      } catch (error) {
        if (!(error instanceof LogConflict)) throw error;
      }
    }
    throw new YesdocError("invoice_busy", "Could not reserve an invoice number. Try again.");
  }

  /** The business invoices under the signed agreement. The invoice is its
   * own sealed PDF; the signed version is not touched. With priced lines,
   * the invoices together can't pass the signed total. Only the host can
   * supply the authenticated owner. Older integrations may omit it. */
  async invoice(docId: string, input: { amountCents: number; due?: string; note?: string; owner?: string }, expectedHead?: string): Promise<{ i: number; number?: string; sealed: string }> {
    const { state } = await this.billingSnapshot(docId, expectedHead);
    if (!state.signed) throw new YesdocError("not_signed", "This document is not signed yet. An invoice goes out under a signed agreement.");
    const amountCents = cents(input?.amountCents, "The invoice amount");
    const due = input.due === undefined || input.due === "" ? undefined : input.due;
    if (due !== undefined && !calendarDay(due)) throw new YesdocError("bad_date", "Give the due date as YYYY-MM-DD.");
    const note = oneLine(input.note);
    const version = await this.version(docId, state.signed.n);
    const priced = version.parts.some((part) => part.kind === "lines");
    const agreed = await this.agreed(state, version);
    const { netStepCents, unbilledCents: left } = billingLimits(state, priced ? agreed.totalCents : undefined);
    if (left !== undefined && amountCents > left) {
      throw new YesdocError(
        "over_total",
        netStepCents === 0 && left > 0
          ? `Only ${money(left, version.currency)} of the signed total is not invoiced yet. To bill more, propose a change order.`
          : left > 0
          ? `Only ${money(left, version.currency)} remains after existing invoices and direct payments.`
          : "Existing invoices and payments cover the signed total. To bill more, propose a change order.",
        { leftCents: left },
      );
    }
    const i = state.invoices.length + 1;
    const now = this.now();
    const number = input.owner === undefined ? undefined : await this.reserveInvoiceNumber(input.owner, now);
    const taxCents = signedTax({ ...version, ...agreed }, state, amountCents);
    const sealed = await this.seal(state, version, now, {
      kind: "invoice",
      i,
      number,
      taxCents,
      at: now.toISOString(),
      amountCents,
      due,
      note,
      invoicedCents: state.invoicedCents + amountCents,
      paidCents: state.paidCents + receivedOnSteps(state.stepPayments),
    }, priced);
    await this.append(state, "invoice.sent", { i, ...(number ? { number } : {}), amountCents, ...(taxCents !== undefined ? { taxCents } : {}), n: state.signed.n, sealed, ...(due ? { due } : {}), ...(note ? { note } : {}) }, now,
      { seal: { sha256: sealed, docId, n: state.signed.n, sealedAt: now.toISOString() } });
    return { i, ...(number ? { number } : {}), sealed };
  }

  /** The business takes back an invoice nothing was paid on. Its PDF stays in the log. */
  async voidInvoice(docId: string, i: number, note: string, expectedHead?: string): Promise<void> {
    const { state } = await this.billingSnapshot(docId, expectedHead);
    const invoice = this.open(state, i);
    if (invoice.paidCents > 0) throw new YesdocError("paid", `A payment is recorded on invoice ${invoice.number ?? i}, so it can't be voided.`);
    const why = oneLine(note);
    if (!why) throw new YesdocError("note_needed", "Say in a line why the invoice is voided.");
    await this.append(state, "invoice.voided", { i, ...(invoice.number ? { number: invoice.number } : {}), note: why });
  }

  /** The business records a payment on an invoice: by default all that is
   * still owing on it. No money moves here; this is the business saying it
   * was paid, with a sealed receipt for both sides. */
  async recordPayment(docId: string, i: number, input: { amountCents?: number; note?: string } = {}, expectedHead?: string) {
    const { state } = await this.billingSnapshot(docId, expectedHead);
    const invoice = this.open(state, i);
    const owing = invoice.amountCents - invoice.paidCents;
    if (owing === 0) throw new YesdocError("paid", `Invoice ${invoice.number ?? i} is already paid in full.`);
    const amountCents = input.amountCents === undefined ? owing : cents(input.amountCents, "The payment");
    const version = await this.version(docId, invoice.n);
    if (amountCents > owing)
      throw new YesdocError("over_invoice", `Only ${money(owing, version.currency)} is still owing on invoice ${invoice.number ?? i}.`, { owingCents: owing });
    const note = oneLine(input.note);
    const p = state.payments + 1;
    const now = this.now();
    const signed = await this.version(docId, state.signed!.n);
    const received = receivedOnSteps(state.stepPayments) + state.paidCents + amountCents;
    const { collectibleCents, overcommittedCents } = billingLimits(state, signed.parts.some(part => part.kind === "lines") ? (await this.agreed(state, signed)).totalCents : undefined);
    if (collectibleCents !== undefined && amountCents > collectibleCents)
      throw new YesdocError("over_total", "This payment would exceed the current signed total. Review payments and change orders first.");
    // Keep the original invoice intact. A reduced agreement can cap what
    // remains payable across all invoices, including this one.
    const limit = overcommittedCents && collectibleCents !== undefined ? { collectibleCents: collectibleCents - amountCents } : {};
    const taxCents = allocatedTax({ totalCents: invoice.amountCents, taxCents: invoice.taxCents }, invoice.payments, amountCents);
    const sealed = await this.seal(state, version, now, {
      kind: "receipt",
      i,
      number: invoice.number,
      taxCents,
      at: now.toISOString(),
      amountCents,
      note,
      invoice: {
        amountCents: invoice.amountCents,
        paidCents: invoice.paidCents + amountCents,
        ...limit,
      },
      invoicedCents: state.invoicedCents,
      paidCents: received,
    }, version.parts.some((part) => part.kind === "lines"));
    await this.append(state, "payment.received", { i, p, amountCents, ...(invoice.number ? { number: invoice.number } : {}), ...(taxCents !== undefined ? { taxCents } : {}), sealed, ...(note ? { note } : {}) }, now,
      { seal: { sha256: sealed, docId, n: invoice.n, sealedAt: now.toISOString() } });
    return { p, sealed, amountCents, owingCents: owing - amountCents, ...limit };
  }

  /** The sealed PDF of invoice i, or of payment p's receipt. */
  async statementPdf(docId: string, kind: "invoice" | "receipt", number: number): Promise<Uint8Array> {
    const state = await this.state(docId);
    const found =
      kind === "invoice"
        ? state.invoices.find((invoice) => invoice.i === number)
        : (state.invoices.flatMap((invoice) => invoice.payments).find((payment) => payment.p === number) ?? state.stepPayments.find((payment) => payment.p === number && payment.sealed));
    if (!found) throw new YesdocError("not_found", `No ${kind} ${number} of ${docId}`);
    return this.blob(found.sealed!);
  }

  private async snapshot(docId: string, options?: { fresh?: boolean }) {
    const lines = await this.store.readLog(docId, options);
    if (lines.length === 0) throw new YesdocError("not_found", `No document ${docId}`);
    const state = fold(docId, lines);
    // Expiry needs no scheduled write. Once a later event observes the
    // expiry, replay must also keep that decision closed.
    if (state.scheduling) expireSchedules(state.scheduling, this.now().getTime());
    return { lines, state };
  }

  /** Where the document stands, worked out from its log. */
  async state(docId: string, options?: { fresh?: boolean }): Promise<DocState> {
    return (await this.snapshot(docId, options)).state;
  }

  /** The document in force. */
  async doc(docId: string): Promise<{ doc: Doc; rev: number; state: DocState }> {
    const state = await this.state(docId);
    return { doc: await this.readDoc(state.draft), rev: state.rev, state };
  }

  /** The document as it stood at a revision. */
  async revision(docId: string, rev: number): Promise<Doc> {
    const line = (await this.store.readLog(docId)).find((l) => (l.kind === "sent" || l.kind === "revised" || l.kind === "change.proposed") && l.data.rev === rev);
    if (!line) throw new YesdocError("not_found", `No revision ${rev} of ${docId}`);
    return this.readDoc(line.data.draft as string);
  }

  /** What changed from one revision to a later one (by default the one in
   * force), as plain sentences, with the business's note for each revision
   * in between. */
  async changes(docId: string, from: number, to?: number): Promise<{ from: number; to: number; changes: Change[]; notes: { rev: number; at: string; note: string }[] }> {
    const state = await this.state(docId);
    const upTo = to ?? state.rev;
    if (!Number.isInteger(from) || !Number.isInteger(upTo) || from < 1 || from > upTo || upTo > state.rev)
      throw new YesdocError("not_found", `No revisions ${from} to ${upTo} of ${docId}`);
    const notes = state.nodes.flatMap((node) =>
      (node.kind === "revised" || node.kind === "proposed") && node.rev > from && node.rev <= upTo ? [{ rev: node.rev, at: node.at, note: node.note ?? "" }] : [],
    );
    if (from === upTo) return { from, to: upTo, changes: [], notes };
    return { from, to: upTo, changes: changes(await this.revision(docId, from), await this.revision(docId, upTo)), notes };
  }

  /** What the live page shows for these answers: the server's totals, stored
   * nowhere. Answers the sender did not allow are set aside and listed in
   * `problems`; `todo` lists what is still to answer before signing. */
  async preview(docId: string, answers: Answers = {}): Promise<{ shown: ShownDoc; answers: Answers; problems: Problem[]; todo: Problem[] }> {
    const { doc, state } = await this.doc(docId);
    return previewDoc(doc, answers, state.lastN + 1, state.stepPayments);
  }

  /** A frozen version, as it was or will be signed. */
  async version(docId: string, n: number): Promise<FrozenDoc> {
    const line = await this.freezeEvent(docId, n);
    return this.frozen(docId, n, line.data.fingerprint as string);
  }

  /** The signer taps Sign. The picks become version N, drawn as the PDF the
   * signer will read and sign. `rev` is the revision the signer was looking
   * at: if the business revised since, nothing is frozen. */
  async freeze(docId: string, rev: number, answers: Answers = {}, onPaper = false): Promise<{ n: number; fingerprint: string; pdf: string }> {
    const { doc, state } = await this.doc(docId);
    checkStands(state);
    if (state.status === "signed") throw new YesdocError("signed", "This document is already signed.");
    if (doc.form?.signedOnPaper && !onPaper) throw new YesdocError("in_person", "This agreement was signed in person. There is nothing to sign here.");
    if (isExpired(doc, this.now()))
      throw new YesdocError("expired", "This agreement has expired and can no longer be signed. Ask the sender for a new version.");
    if (rev !== state.rev)
      throw new YesdocError("revised", `The business sent revision ${state.rev}. Read it before signing.`, { rev: state.rev });
    if (state.version?.signatures.length)
      throw new YesdocError("signing_started", `Version ${state.version.n} already has a signature, so its answers stay as they are. Sign it as it reads, or ask the business for a change.`, { n: state.version.n });
    checkStoredFormText(doc.form, [], await this.turnsOf(doc.form));
    const wrong = checkAnswers(doc, answers);
    if (wrong.length) throw new YesdocError("bad_pick", wrong[0]!.problem, { problems: wrong });
    const todo = checkAnswers(doc, answers, { complete: true });
    if (todo.length) throw new YesdocError("unanswered", todo[0]!.problem, { todo });
    // A change order's own pages say what it changes, so the signature covers that too.
    const order = state.change && state.signed ? await this.changeOrder(docId) : undefined;
    const previous = order && await this.checkChangeCurrency(state, doc.currency);
    const change = order && previous && {
      k: order.k,
      since: order.since,
      note: [...order.notes.map((entry) => entry.note)].join(" "),
      changes: order.changes.map((entry) => entry.say),
      wasTotalCents: previous.totalCents,
      ...(previous.parts.some(part => part.kind === "lines") ? {} : { wasUnpriced: true as const }),
      stepPaymentCount: state.stepPayments.length,
    };
    // Older stores could reserve a number before the freeze event committed.
    // Keep those immutable bytes and use the next available number on retry.
    let n = state.lastN + 1;
    while (await this.store.getVersion(docId, n)) n++;
    const { frozen, fingerprint: print } = picked(() => freezeDoc(doc, answers, n, change, state.stepPayments));
    picked(() => paymentsFit(frozen, state.stepPayments));
    this.checkPaidSteps(state, frozen);
    // A form is signed on its own pages: bake any sender-filled text/checkmarks into the frozen version PDF.
    const pdf = frozen.form
      ? frozen.form.fills?.length
        ? await this.store.putBlob(await fillForm(await this.blob(frozen.form.pdf), frozen.form.fills))
        : (await this.blob(frozen.form.pdf), frozen.form.pdf)
      : await this.store.putBlob(await drawVersion(frozen, print, undefined, await pdfLook(this.store, frozen.brand)));
    await this.append(state, "frozen", { n, fingerprint: print, pdf, rev, ...(state.version ? { discards: state.version.n } : {}) }, this.now(),
      { version: { docId, n, bytes: canonical(frozen), fingerprint: print } });
    return { n, fingerprint: print, pdf };
  }

  /** The PDF of version N, as the signer reads it before signing. */
  async versionPdf(docId: string, n: number): Promise<Uint8Array> {
    const line = await this.freezeEvent(docId, n);
    return this.blob(line.data.pdf as string);
  }

  /** Sends a one-time code for version N to the address the business set
   * for the signer. With several signers, `signerId` says who is signing. */
  async requestCode(docId: string, n: number, signerId?: string): Promise<CodeRequest> {
    const state = await this.state(docId);
    const version = this.waiting(state, n);
    const now = this.now();
    const frozen = await this.versionToSign(state, version, now);
    checkStoredFormText(frozen.form, version.signatures, await this.turnsOf(frozen.form));
    const ready = readyToSign(frozen.signers, version);
    const signer = signerId
      ? frozen.signers.find((one) => one.id === signerId)
      : ready.length === 1
        ? ready[0]
        : undefined;
    if (!signer) throw new YesdocError("which_signer", "Say who is signing.", { signers: ready.map((one) => ({ id: one.id, name: one.name })) });
    checkPendingAsk(state, signer.id);
    if (version.signatures.some((one) => one.signer === signer.id)) throw new YesdocError("already_signed", `${signer.name} already signed this version.`);
    if (!ready.some((one) => one.id === signer.id))
      throw new YesdocError("waiting_turn", `Waiting on ${ready.map((one) => one.name).join(" and ")} to sign first.`);
    const cap = CODES_PER_VERSION * frozen.signers.length;
    if (state.codes >= cap)
      throw new YesdocError("too_many_codes", `${cap} codes were already sent for this version. Ask the business to send it again.`);
    // One signer asking over and over must not use up the others' codes.
    if (Object.values(state.codeFor).filter((id) => id === signer.id).length >= CODES_PER_VERSION)
      throw new YesdocError("too_many_codes", `${CODES_PER_VERSION} codes were already sent to ${signer.name} for this version. Ask the business to send it again.`);
    const challengeId = newChallengeId();
    const code = newCode();
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
    const target = codeTarget(signer, this.texts);
    await this.store.createChallenge({
      id: challengeId,
      docId,
      n: version.n,
      fingerprint: version.fingerprint,
      to: target.to,
      codeHash: codeHash(challengeId, code),
      expiresAt: expiresAt.getTime(),
      maxTries: CODE_TRIES,
    });
    await this.append(state, "code.sent", { n: version.n, challenge: challengeId, to: target.to, by: target.by, signer: signer.id, demo: this.demo });
    if (this.sender) {
      try {
        await this.sender.send({ to: target.to, by: target.by, code, title: frozen.title, n: version.n, expiresAt });
      } catch (error) {
        // The log says a code went out, so it must also say this one didn't.
        // The reason stays in the log; the signer only hears that it failed.
        await this.note(docId, "code.unsent", { challenge: challengeId, error: String((error as Error)?.message ?? error).slice(0, 300) });
        throw new YesdocError("code_not_sent", "The code could not be sent. Try again in a moment.");
      }
    }
    return {
      challengeId,
      sentTo: maskTo(target.to),
      expiresAt: expiresAt.toISOString(),
      ...(this.demo ? { demoCode: code } : {}),
    };
  }

  /** The signer types the code and signs. Seals the version's pages plus a
   * signature page, and returns the sealed file's hash. */
  async sign(docId: string, input: SignInput): Promise<{ n: number; sealed: string; waiting: { id: string; name: string }[]; nextUp: { id: string; name: string; email: string }[]; signer: { id: string; email: string } }> {
    const state = await this.state(docId);
    checkStands(state);
    if (state.status === "signed") throw new YesdocError("signed", "This document is already signed.");
    if (input.agree !== true) throw new YesdocError("not_agreed", "Tick that you agree before signing.");
    const typedName = typeof input.typedName === "string" ? input.typedName.trim() : "";
    if (!typedName || typedName.length > 200) throw new YesdocError("name_needed", "Type your name, up to 200 characters.");
    let mark;
    try {
      mark = checkMark(input.mark);
    } catch (error) {
      throw new YesdocError("bad_mark", (error as Error).message);
    }
    const version = state.version;
    if (!version || state.status !== "frozen") throw new YesdocError("not_frozen", "Tap Sign first, so there is a version to sign.");

    const now = this.now();
    const frozen = await this.versionToSign(state, version, now);
    // Validate signer-filled form fields before consuming the one-time code so a missing required field never burns the code.
    checkStoredFormText(frozen.form, version.signatures, await this.turnsOf(frozen.form));
    const expectedSignerId = state.codeFor[input.challengeId] ?? frozen.signers[0]?.id;
    if (expectedSignerId) checkPendingAsk(state, expectedSignerId);
    if (expectedSignerId) validateSignerFields(frozen.form, expectedSignerId, input.fields, await this.turnsOf(frozen.form));
    const expectedSigner = expectedSignerId ? frozen.signers.find((one) => one.id === expectedSignerId) : undefined;
    if (expectedSigner) checkTypedName(typedName, expectedSigner.name, input.confirmName);
    const result = await this.store.consumeChallenge(input.challengeId, codeHash(input.challengeId, String(input.code ?? "")), now.getTime(), Boolean(this.store.commitEvent));
    if (!result.ok) {
      if (result.reason === "wrong") {
        await this.note(docId, "code.wrong", { challenge: input.challengeId, triesLeft: result.triesLeft });
        throw new YesdocError("code_wrong", `That code doesn't match. ${result.triesLeft} ${result.triesLeft === 1 ? "try" : "tries"} left.`, { triesLeft: result.triesLeft });
      }
      const why = { missing: "There is no such code.", expired: "That code has expired.", used: "That code was already used.", locked: "Too many wrong tries on that code." }[result.reason];
      throw new YesdocError(`code_${result.reason}`, `${why} Ask for a new one.`);
    }
    const challenge = result.challenge;
    if (challenge.docId !== docId || challenge.n !== version.n || challenge.fingerprint !== version.fingerprint)
      throw new YesdocError("code_superseded", "That code was for another version. Ask for a new one.");

    // Codes sent before there were several signers name no signer: they were for the only one.
    const signer = frozen.signers.find((one) => one.id === (state.codeFor[challenge.id] ?? frozen.signers[0]!.id));
    if (!signer || (challenge.to !== signer.email && challenge.to !== signer.phone)) throw new YesdocError("code_superseded", "That code was for another version. Ask for a new one.");
    if (version.signatures.some((one) => one.signer === signer.id)) throw new YesdocError("already_signed", `${signer.name} already signed this version.`);
    const ready = readyToSign(frozen.signers, version);
    if (!ready.some((one) => one.id === signer.id))
      throw new YesdocError("waiting_turn", `Waiting on ${ready.map((one) => one.name).join(" and ")} to sign first.`);
    const fields = validateSignerFields(frozen.form, signer.id, input.fields, await this.turnsOf(frozen.form));
    return this.sealSignature(state, version, frozen, signer, {
      typedName,
      mark,
      ...(fields ? { fields } : {}),
      challenge: { id: challenge.id, codeHash: challenge.codeHash },
      proof: this.demo ? "Nothing: demo mode showed the code on screen" : challenge.to.startsWith("+") ? `A code sent by text to ${maskPhone(challenge.to)}` : `A code sent to ${maskEmail(challenge.to)}`,
      log: {
        challenge: challenge.id,
        to: challenge.to,
        demo: this.demo,
        ...(input.client?.ip ? { ip: String(input.client.ip) } : {}),
        ...(input.client?.userAgent ? { userAgent: String(input.client.userAgent).slice(0, 500) } : {}),
      },
    }, now);
  }

  /** Signs for someone whose email was already confirmed by a code, in the
   * same browser, on an earlier signature. The host vouches for that (it
   * keeps the confirmation in a cookie only it can sign) and names it here;
   * the signer still ticks, types their name and draws, and the signature
   * page and the record say how their email was confirmed. */
  async signConfirmed(docId: string, input: ConfirmedSignInput): Promise<{ n: number; sealed: string; waiting: { id: string; name: string }[]; nextUp: { id: string; name: string; email: string }[]; signer: { id: string; email: string } }> {
    const state = await this.state(docId);
    const version = this.waiting(state, input.n);
    if (input.agree !== true) throw new YesdocError("not_agreed", "Tick that you agree before signing.");
    const typedName = typeof input.typedName === "string" ? input.typedName.trim() : "";
    if (!typedName || typedName.length > 200) throw new YesdocError("name_needed", "Type your name, up to 200 characters.");
    let mark;
    try {
      mark = checkMark(input.mark);
    } catch (error) {
      throw new YesdocError("bad_mark", (error as Error).message);
    }
    const confirmed = input.confirmed;
    const email = String(confirmed?.email ?? "").trim().toLowerCase();
    const at = new Date(String(confirmed?.at ?? ""));
    if (!email || Number.isNaN(at.getTime()) || typeof confirmed.challenge !== "string" || typeof confirmed.doc !== "string")
      throw new YesdocError("not_confirmed", "Your email needs confirming with a code first.");
    const now = this.now();
    const frozen = await this.versionToSign(state, version, now);
    const ready = readyToSign(frozen.signers, version);
    const pending = ready.filter((one) => one.email.trim().toLowerCase() === email);
    const signer = input.signerId ? pending.find((one) => one.id === input.signerId) : pending.length === 1 ? pending[0] : undefined;
    if (!signer) throw new YesdocError("not_confirmed", "This browser confirmed a different email. Send a code instead.");
    checkPendingAsk(state, signer.id);
    checkTypedName(typedName, signer.name, input.confirmName);
    checkStoredFormText(frozen.form, version.signatures, await this.turnsOf(frozen.form));
    const fields = validateSignerFields(frozen.form, signer.id, input.fields, await this.turnsOf(frozen.form));
    const day = at.toISOString().slice(0, 10);
    return this.sealSignature(state, version, frozen, signer, {
      typedName,
      mark,
      ...(fields ? { fields } : {}),
      proof: this.demo ? "Nothing: demo mode showed the code on screen" : `${maskEmail(signer.email)}, confirmed by a code in this browser on ${day}`,
      log: {
        to: signer.email,
        demo: this.demo,
        confirmed: { at: at.toISOString(), doc: confirmed.doc, challenge: confirmed.challenge },
        ...(input.client?.ip ? { ip: String(input.client.ip) } : {}),
        ...(input.client?.userAgent ? { userAgent: String(input.client.userAgent).slice(0, 500) } : {}),
      },
    }, now);
  }

  /** The business records an agreement its customer signed in ink, in person,
   * on the business's own device. The signed pages are the form; YesDoc did
   * not see who signed, and the signature page says so: "Recorded by" the
   * business, never "confirmed by a code". From here the link lives on like
   * any signed agreement (change orders, invoices, payments). */
  async recordInPerson(input: InPersonInput, docId = randomBytes(16).toString("base64url")): Promise<{ docId: string; n: number; sealed: string }> {
    const recordedBy = typeof input.recordedBy === "string" ? input.recordedBy.replace(/\s+/g, " ").trim() : "";
    if (!recordedBy || recordedBy.length > 200) throw new YesdocError("bad_record", "Say who took the signatures, up to 200 characters.");
    const doc = input.doc;
    if (!doc?.form?.signedOnPaper) throw new YesdocError("bad_record", "Record the signed pages as a form with signedOnPaper set.");
    const signatures = Array.isArray(input.signatures) ? input.signatures : [];
    const ids = Array.isArray(doc.signers) ? doc.signers.map((one) => one.id) : [];
    const given = signatures.map((one) => one?.signerId);
    if (given.length !== ids.length || new Set(given).size !== given.length || !ids.every((id) => given.includes(id)))
      throw new YesdocError("bad_record", "Give one ink signature for each signer, and no more.");
    const now = this.now();
    for (const one of signatures) {
      const typed = typeof one.typedName === "string" ? one.typedName.trim() : "";
      if (!typed || typed.length > 200) throw new YesdocError("bad_record", "Each signature needs the signer's name, up to 200 characters.");
      const at = Date.parse(String(one.signedAt ?? ""));
      if (!Number.isFinite(at) || at > now.getTime() + 5 * 60_000 || at < now.getTime() - 366 * 24 * 3_600_000)
        throw new YesdocError("bad_record", "Each signature needs the time it was signed: in the last year, and not in the future.");
    }
    await this.create(doc, `Signed in person; recorded by ${recordedBy}`, docId, true);
    const { n } = await this.freeze(docId, 1, {}, true);
    let sealed = "";
    for (const one of signatures) {
      const state = await this.state(docId);
      const version = state.version!;
      const frozen = await this.frozen(docId, version.n, version.fingerprint);
      const signer = frozen.signers.find((s) => s.id === one.signerId)!;
      const inkAt = new Date(Date.parse(one.signedAt)).toISOString();
      const done = await this.sealSignature(state, version, frozen, signer, {
        typedName: one.typedName.trim(),
        proof: `Signed in ink, in person. Recorded by ${recordedBy}. YesDoc did not confirm who signed.`,
        signedAt: inkAt,
        log: { inPerson: { recordedBy, inkAt } },
        ...(input.quiet ? { quiet: true } : {}),
      }, this.now());
      sealed = done.sealed;
    }
    return { docId, n, sealed };
  }

  /** The sealed PDF of a signed document: the version that stands, or with
   * `n` an earlier signed version, as it stood then. */
  async sealedPdf(docId: string, n?: number): Promise<Uint8Array> {
    const state = await this.state(docId);
    if (!state.signed) throw new YesdocError("not_signed", "This document is not signed yet.");
    if (n === undefined || n === state.signed.n) return this.blob(state.signed.sealed);
    const node = state.nodes.find((entry) => (entry.kind === "signed" || entry.kind === "change") && entry.n === n);
    if (!node || (node.kind !== "signed" && node.kind !== "change")) throw new YesdocError("not_found", `Version ${n} of ${docId} was not signed`);
    return this.blob(node.sealed);
  }

  /** The check page: the seal inside the file first, then whether this host
   * still agrees. */
  async check(pdf: Uint8Array): Promise<SealCheck> {
    const result = await verifyPdf(pdf);
    const last = result.signatures.at(-1);
    const certificate = last?.certificate?.sha256 ?? null;
    const record = await this.store.findSealByHash(result.sha256);
    return {
      seal: result.status,
      problems: result.signatures.flatMap((s) => s.problems),
      sha256: result.sha256,
      certificate,
      sealedByThisInstall: certificate !== null &&
        (certificate === await this.sealCertificate() || certificate === await this.finalSealCertificate()),
      host: record ? { n: record.n, sealedAt: record.sealedAt } : null,
    };
  }

  /** Whether codes can go by text message, to signers who have a phone.
   * Demo mode shows codes on screen, so it acts as if it could. */
  get texts(): boolean {
    return Boolean(this.sender?.texts) || this.demo;
  }

  /** Where a signer's code would go, masked, as the signing page names it. */
  codeGoesTo(signer: { email: string; phone?: string }): string {
    return maskTo(codeTarget(signer, this.texts).to);
  }

  /** Whether seals carry a time from a time-stamping service. */
  get timestamped(): boolean {
    return Boolean(this.timestampUrl);
  }

  /** Calls `listener` each time a version is signed by everyone, with the sealed PDF. */
  onSigned(listener: (done: Completed) => Promise<void>): void {
    this.signedListeners.push(listener);
  }

  /** Whether the seal certificate is the install's own (self-made), which a
   * PDF reader shows as an unknown signer, rather than one an authority issued. */
  async sealCertificateSelfMade(): Promise<boolean> {
    const certificate = new X509Certificate((await this.sealKey.identity()).certificateChainPem[0]!);
    return certificate.issuer === certificate.subject;
  }

  /** SHA-256 of this install's default seal certificate, for the install to publish. */
  async sealCertificate(): Promise<string> {
    return this.certificateFingerprint(this.sealKey);
  }

  /** SHA-256 of the separate certificate for completed electronic versions, if configured. */
  async finalSealCertificate(): Promise<string | undefined> {
    return this.finalSealKey ? this.certificateFingerprint(this.finalSealKey) : undefined;
  }

  private async certificateFingerprint(key: SealKey): Promise<string> {
    const pem = (await key.identity()).certificateChainPem[0]!;
    return sha256(new X509Certificate(pem).raw);
  }

  /** The whole log of a document, and whether its chain holds. */
  async audit(docId: string): Promise<{ lines: LogLine[]; check: LogCheck }> {
    const lines = await this.store.readLog(docId);
    if (lines.length === 0) throw new YesdocError("not_found", `No document ${docId}`);
    return { lines, check: checkLog(lines) };
  }

  /** The record both sides and their agents read: every step, who took it,
   * what each revision changed, and the locked copy of what was signed. */
  async record(docId: string, audience: "full" | "shared" = "full"): Promise<AgreementRecord> {
    const { lines, check } = await this.audit(docId);
    return recordOf(docId, lines, check, (sha) => this.readDoc(sha), audience);
  }

  /** Keeps an uploaded PDF, such as a board form, to sign on its own pages.
   * Returns its id (its SHA-256), its pages' text and the places to sign. */
  async upload(bytes: Uint8Array, options: { localPlacementOnly?: boolean } = {}): Promise<{ pdf: string } & ReadForm> {
    if (bytes.length > FORM_BYTES) throw new YesdocError("too_big", `A form is up to ${FORM_BYTES / 1024 / 1024} MB.`);
    if (!isPdf(bytes)) throw new YesdocError("not_pdf", "This is not a PDF. Upload the form as a PDF.");
    let read: ReadForm;
    try {
      read = await readForm(bytes, { decide: options.localPlacementOnly ? undefined : this.decide });
      // pdf-lib must be able to draw on it too, or it can't be signed.
      await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      const message = (error as Error)?.message ?? String(error);
      if (/password|encrypt/i.test(message)) throw new YesdocError("locked_pdf", "This PDF is locked with a password or encryption. Save an unlocked copy and upload that.");
      throw new YesdocError("bad_pdf", `This PDF can't be read: ${message.slice(0, 200)}`);
    }
    const pdf = await this.store.putBlob(bytes);
    return { pdf, ...read };
  }

  /** An uploaded form, as uploaded. */
  async formPdf(pdf: string): Promise<Uint8Array> {
    if (!/^[0-9a-f]{64}$/.test(pdf)) throw new YesdocError("not_found", "No such form.");
    const bytes = await this.store.getBlob(pdf);
    if (!bytes || !isPdf(bytes)) throw new YesdocError("not_found", "No such form. Upload it again.");
    return bytes;
  }

  /** A form's pages and places, read again from the file. */
  async readUpload(pdf: string): Promise<{ pdf: string } & ReadForm> {
    return { pdf, ...(await readForm(await this.formPdf(pdf), { decide: this.decide })) };
  }

  /** Combines multiple already-uploaded PDF forms into one PDF packet and reads its spots. */
  async mergeUploads(pdfs: string[]): Promise<{ pdf: string } & ReadForm> {
    if (!pdfs.length || pdfs.length > 20) throw new YesdocError("bad_pdf", "Combine between 1 and 20 uploaded PDFs.");
    if (pdfs.length === 1) return this.readUpload(pdfs[0]!);
    const loaded = await Promise.all(pdfs.map((id) => this.formPdf(id)));
    let merged: Uint8Array;
    try {
      merged = await mergeForms(loaded);
    } catch (error) {
      throw new YesdocError("bad_pdf", error instanceof Error ? error.message : String(error));
    }
    return this.upload(merged);
  }

  /** Reorders or deletes pages of an already-uploaded PDF form and re-reads its spots. */
  async editUploadPages(pdf: string, pageNumbers: number[]): Promise<{ pdf: string } & ReadForm> {
    const bytes = await this.formPdf(pdf);
    let edited: Uint8Array;
    try {
      edited = await editFormPages(bytes, pageNumbers);
    } catch (error) {
      throw new YesdocError("bad_pdf", error instanceof Error ? error.message : String(error));
    }
    return this.upload(edited);
  }

  // Helpers.

  /** The turned pages of a form that prints typed words: which way a page is shown decides how much fits. */
  private async turnsOf(form: FrozenDoc["form"]): Promise<Turns> {
    const turns: Turns = new Map();
    if (!form || form.signedOnPaper || ![...form.places, ...(form.fills ?? [])].some((one) => one.kind === "text")) return turns;
    const pages = (await PDFDocument.load(await this.blob(form.pdf), { updateMetadata: false })).getPages();
    pages.forEach((page, i) => {
      const angle = ((page.getRotation().angle % 360) + 360) % 360;
      if (angle) turns.set(i + 1, angle);
    });
    return turns;
  }

  /** A document on a form must name a form that was uploaded, with every place and fill on a page of it. */
  async checkForm(doc: Doc) {
    if (!doc.form) return;
    const bytes = await this.store.getBlob(doc.form.pdf);
    if (!bytes || !isPdf(bytes)) throw new YesdocError("bad_draft", "form.pdf: No form was uploaded with this id. Upload the PDF first and use the id it gives.", { problems: [{ at: "form.pdf", problem: "No form was uploaded with this id. Upload the PDF first and use the id it gives." }] });
    const pages = (await PDFDocument.load(bytes, { updateMetadata: false })).getPages();
    const problems: Problem[] = [];
    doc.form.places.forEach((place, i) => {
      const page = pages[place.page - 1];
      if (!page) return void problems.push({ at: `form.places[${i}].page`, problem: `The form has ${pages.length} ${pages.length === 1 ? "page" : "pages"}.` });
      const { width, height } = page.getCropBox();
      if (place.x + place.w > width + 1 || place.y + place.h > height + 1)
        problems.push({ at: `form.places[${i}]`, problem: `The place runs off page ${place.page}, which is ${Math.round(width)} by ${Math.round(height)} points.` });
    });
    doc.form.fills?.forEach((fill, i) => {
      const page = pages[fill.page - 1];
      if (!page) return void problems.push({ at: `form.fills[${i}].page`, problem: `The form has ${pages.length} ${pages.length === 1 ? "page" : "pages"}.` });
      const { width, height } = page.getCropBox();
      if (fill.x + fill.w > width + 1 || fill.y + fill.h > height + 1)
        problems.push({ at: `form.fills[${i}]`, problem: `The filled field runs off page ${fill.page}, which is ${Math.round(width)} by ${Math.round(height)} points.` });
      if (fill.kind === "text") {
        const problem = formTextProblem(fill.text, fill, ((page.getRotation().angle % 360) + 360) % 360);
        if (problem) problems.push({ at: `form.fills[${i}].text`, problem });
      }
    });
    if (pages.length > FORM_PAGES) problems.push({ at: "form.pdf", problem: `A form is up to ${FORM_PAGES} pages.` });
    if (problems.length) throw new YesdocError("bad_draft", `${problems[0]!.at}: ${problems[0]!.problem}`, { problems });
  }

  private async checkedDraft(docId: string, input: DocInput | DraftInput, onPaper = false, payments: readonly StepPayment[] = []): Promise<Doc> {
    const doc = checkDoc(asDoc(input, docId), payments);
    if (Boolean(doc.form?.signedOnPaper) !== onPaper)
      throw new YesdocError("bad_draft", onPaper ? "form.signedOnPaper: An in-person record is a form signed on paper." : "form.signedOnPaper: Only a business recording an in-person signing sets this. Leave it out.", { problems: [{ at: "form.signedOnPaper", problem: onPaper ? "Set it to true." : "Leave it out." }] });
    await this.checkForm(doc);
    return doc;
  }

  private async keepDraft(docId: string, input: DocInput | DraftInput, options: { onPaper?: boolean; revising?: DocState }): Promise<string> {
    const doc = await this.checkedDraft(docId, input, options.onPaper, options.revising?.stepPayments);
    if (options.revising) await this.checkChangeCurrency(options.revising, doc.currency);
    return this.store.putBlob(new TextEncoder().encode(canonical(doc)));
  }

  // Signed price comparisons and credits use one currency for the whole job.
  // Older releases could propose or freeze a currency change before invoicing.
  async checkChangeCurrency(state: DocState, currency: string) {
    if (!state.signed) return undefined;
    const prior = await this.frozen(state.docId, state.signed.n, state.signed.fingerprint);
    if (prior.currency !== currency)
      throw new YesdocError("paid_currency", `Keep the signed agreement in ${prior.currency}. Use a separate agreement for a different currency.`);
    return prior;
  }

  private async readDoc(sha: string): Promise<Doc> {
    const kept = JSON.parse(new TextDecoder().decode(await this.blob(sha))) as Doc | Draft | KeptRequest;
    if ("wanted" in kept) return kept.wanted;
    // Documents sent before parts were kept as proposals.
    return "parts" in kept ? kept : draftToDoc(kept);
  }

  private async blob(sha: string): Promise<Uint8Array> {
    const bytes = await this.store.getBlob(sha);
    if (!bytes || sha256(bytes) !== sha) throw new Error(`Blob ${sha} is missing or changed`);
    return bytes;
  }

  private async frozen(docId: string, n: number, print: string): Promise<FrozenDoc> {
    const stored = await this.store.getVersion(docId, n);
    if (!stored || stored.fingerprint !== print) throw new Error(`Version ${n} of ${docId} is missing or changed`);
    const frozen = JSON.parse(stored.bytes) as FrozenDoc;
    if (fingerprint(frozen) !== print) throw new Error(`Version ${n} of ${docId} does not match its fingerprint`);
    return frozen;
  }

  private async freezeEvent(docId: string, n: number): Promise<LogLine> {
    const line = (await this.store.readLog(docId)).find((entry) => entry.kind === "frozen" && entry.data.n === n);
    if (!line) throw new YesdocError("not_found", `No version ${n} of ${docId}`);
    return line;
  }

  /** Invoice i, which must exist and not be voided. */
  private open(state: DocState, i: number): Invoice {
    const invoice = state.invoices.find((entry) => entry.i === i);
    if (!invoice) throw new YesdocError("not_found", `No invoice ${i} of ${state.docId}`);
    if (invoice.voided) throw new YesdocError("voided", `Invoice ${invoice.number ?? i} was voided.`);
    return invoice;
  }

  /** Draws an invoice or a receipt on top of the head this step read, and seals it. */
  private async seal(
    state: DocState,
    version: FrozenDoc,
    now: Date,
    facts: Pick<StatementFacts, "kind" | "i" | "number" | "at" | "amountCents" | "due" | "note" | "invoice" | "step" | "invoicedCents" | "paidCents"> & { taxCents?: number },
    priced: boolean,
  ): Promise<string> {
    const earlier = version.n !== state.signed!.n;
    // Payment may arrive after a change order. Keep the invoiced identity,
    // signing date and fingerprint together, including in-person ink dates.
    const prior = earlier ? (await this.store.readLog(state.docId)).find(line => line.kind === "signed" && line.data.n === version.n) : undefined;
    if (earlier && !prior) throw new YesdocError("not_signed", "The invoiced version has no signature record.");
    const signedAt = prior ? inkAt(prior.data) ?? prior.at : state.signed!.at;
    const hash = prior ? String(prior.data.fingerprint) : state.signed!.fingerprint;
    const { taxCents, ...statement } = facts;
    const doc = await drawStatement({
      ...statement,
      timeZone: version.timeZone ?? this.timeZone,
      netStepCents: receivedOnSteps(state.stepPayments),
      title: version.title,
      from: version.from,
      to: version.to,
      currency: version.currency,
      version: { n: version.n, signedAt, fingerprint: hash, earlier, ...(priced ? { totalCents: version.totalCents } : {}) },
      ...(priced && !earlier ? { agreedCents: (await this.agreed(state, version)).totalCents } : {}),
      ...(priced && !facts.step?.heldBy && (version.taxBps || version.taxLabel || version.taxNumber)
        ? { tax: { label: version.taxLabel ?? "Tax", bps: version.taxBps, ...(version.taxBpsHundredths ? { bpsHundredths: version.taxBpsHundredths } : {}), cents: taxCents, number: version.taxNumber } }
        : {}),
      includesTrust: Boolean(facts.step?.heldBy) || state.stepPayments.some(payment => payment.method === "trust"),
      logHead: state.head.hash,
      logLength: state.head.seq,
      sealedBy: this.sealedBy,
      verifyUrl: this.verifyUrl,
    });
    const number = facts.number ?? facts.i;
    const what = facts.kind === "invoice" ? `invoice ${number}` : facts.step ? `receipt for ${facts.step.text}` : `receipt for invoice ${number}`;
    const sealed = await saveSealedPdf(doc, await this.sealKey.identity(), { name: this.sealedBy, reason: `${version.title}, ${what}`, signingTime: now, timestampUrl: this.timestampUrl });
    return this.store.putBlob(sealed);
  }

  /** The version waiting for a signature, which must be version n. */
  private waiting(state: DocState, n: number) {
    checkStands(state);
    if (state.status === "signed") throw new YesdocError("signed", "This document is already signed.");
    if (state.status !== "frozen" || !state.version) throw new YesdocError("not_frozen", "Tap Sign first, so there is a version to sign.");
    if (state.version.n !== n)
      throw new YesdocError("superseded", `Version ${n} was replaced by version ${state.version.n}.`, { n: state.version.n });
    return state.version;
  }

  private async versionToSign(state: DocState, version: NonNullable<DocState["version"]>, now: Date) {
    const frozen = await this.frozen(state.docId, version.n, version.fingerprint);
    if (frozen.form?.signedOnPaper) throw new YesdocError("in_person", "This agreement was signed in person. There is nothing to sign here.");
    if (isExpired(frozen, now))
      throw new YesdocError("expired", "This agreement has expired and can no longer be signed. Ask the sender for a new version.");
    await this.checkChangeCurrency(state, frozen.currency);
    return frozen;
  }

  // A payment can arrive between review and the final signature. The original
  // agreement remains payable until the change has actually been signed.
  private checkPaidSteps(state: DocState, frozen: FrozenDoc) {
    if (frozen.change && state.stepPayments.length) {
      const steps = frozen.parts.flatMap(part => part.kind === "schedule" ? part.steps.filter(s => s.cents !== undefined) : []);
      // Each month of a monthly payment has its own id under the step's.
      const kept = (id: string) => steps.some(s => s.id === id || (s.every && id.startsWith(`${s.id}.`)));
      if (state.stepPayments.some(p => !kept(p.step)))
        throw new YesdocError("paid_step", "Keep each payment step with a receipt on the revised agreement.");
    }
  }

  /** Seals version N with one more signature,
   * and appends "signature" or "signed" on top of the head that was read. */
  private async sealSignature(
    state: DocState,
    version: NonNullable<DocState["version"]>,
    frozen: FrozenDoc,
    signer: FrozenDoc["signers"][number],
    sig: { typedName: string; mark?: Mark; fields?: Record<string, string | boolean>; proof: string; challenge?: Pick<Challenge, "id" | "codeHash">; log: Record<string, unknown>; quiet?: boolean; signedAt?: string },
    now: Date,
  ): Promise<{ n: number; sealed: string; waiting: { id: string; name: string }[]; nextUp: { id: string; name: string; email: string }[]; signer: { id: string; email: string } }> {
    const docId = state.docId;
    this.checkPaidSteps(state, frozen);
    const { typedName, mark, fields, proof } = sig;
    const shown = await this.blob(version.pdf);
    const shownPages = (await PDFDocument.load(shown, { updateMetadata: false })).getPageCount();
    // Ink signed in person keeps the time it was signed, which can be well before it reached here.
    const signedAt = sig.signedAt ?? now.toISOString();
    const nameOf = (id: string) => frozen.signers.find((one) => one.id === id)?.name ?? id;
    const before = await Promise.all(
      version.signatures.map(async (one) => {
        const filled = fieldSummary(frozen.form, one.signer, one.fields);
        return {
          signerName: nameOf(one.signer),
          typedName: one.typedName,
          proof: one.proof,
          signedAt: one.at,
          // Ink signed in person was never drawn here: the pages before carry it.
          mark: one.mark ? checkMark(JSON.parse(new TextDecoder().decode(await this.blob(one.mark)))) : frozen.form?.signedOnPaper ? undefined : ([[[0, 150], [1000, 150]]] as Mark),
          ...(filled.length ? { fields: filled } : {}),
        };
      }),
    );
    const currentFields = fieldSummary(frozen.form, signer.id, fields);
    const done = new Set([...version.signatures.map((one) => one.signer), signer.id]);
    const waiting = frozen.signers.filter((one) => !done.has(one.id));
    const pages = frozen.form && !frozen.form.signedOnPaper
      ? await (
          await stampForm(shown, frozen.form.places, [
            ...version.signatures.map((one, at) => ({
              signer: one.signer,
              typedName: one.typedName,
              signedAt: one.at,
              mark: before[at]!.mark!,
              ...(one.fields ? { fields: one.fields } : {}),
            })),
            { signer: signer.id, typedName, signedAt, mark: mark!, ...(fields ? { fields } : {}) },
          ], { timeZone: frozen.timeZone ?? this.timeZone })
        ).save({ useObjectStreams: false })
      : shown;
    // A plain read that can't be found leaves the page without it; it never stops a signature.
    const plainRead = await this.plainRead?.(docId, version.rev).catch(() => undefined);
    const doc = await addSignaturePage(pages, {
      ...(plainRead ? { plainRead } : {}),
      timeZone: frozen.timeZone ?? this.timeZone,
      title: frozen.title,
      n: version.n,
      versionFingerprint: version.fingerprint,
      shownPdfSha256: version.pdf,
      shownPages,
      signatures: [...before, { signerName: signer.name, typedName, proof, signedAt, mark, ...(currentFields.length ? { fields: currentFields } : {}) }],
      waiting: waiting.map((one) => one.name),
      ...(frozen.form ? { form: { sha256: frozen.form.pdf, ...(frozen.form.name ? { name: frozen.form.name } : {}), ...(frozen.form.signedOnPaper ? { signedOnPaper: true } : {}) } } : {}),
      consent: consent(frozen),
      logHead: state.head.hash,
      logLength: state.head.seq,
      sealedBy: this.sealedBy,
      verifyUrl: this.verifyUrl,
      demo: this.demo,
    });
    const what = frozen.change ? `${frozen.title}, change order ${frozen.change.k}, version ${version.n}` : `${frozen.title}, version ${version.n}`;
    const finalKey = this.finalSealKey && !waiting.length && !frozen.form?.signedOnPaper &&
      (!this.useFinalSeal || await this.useFinalSeal(docId)) ? this.finalSealKey : undefined;
    const sealOptions = {
      name: this.sealedBy,
      reason: waiting.length ? `${what}, signed by ${signer.name}` : `${what}, signed`,
      signingTime: now,
      timestampUrl: this.timestampUrl,
    };
    let sealed: Uint8Array;
    let usedFinal = Boolean(finalKey);
    let fallback: string | undefined;
    if (finalKey) {
      // Sealing marks the document, so keep the unsealed bytes for a second try.
      const unsealed = await doc.save({ useObjectStreams: false });
      try {
        sealed = await saveSealedPdf(doc, await finalKey.identity({ docId, head: state.head.hash }), sealOptions);
      } catch (error) {
        // Someone else is signing or the agreement moved: that stops this signature.
        for (let cause: unknown = error; cause; cause = (cause as { cause?: unknown }).cause)
          if (cause instanceof YesdocError && cause.code === "seal_in_progress") throw cause;
        // Otherwise the person still signs, under the standard seal, and the record says so.
        usedFinal = false;
        fallback = (error as Error)?.message ?? String(error);
        console.error(`yesdoc.seal.final_fallback ${docId}: ${fallback}`);
        sealed = await saveSealedPdf(await PDFDocument.load(unsealed, { updateMetadata: false }), await this.sealKey.identity(), sealOptions);
      }
    } else {
      sealed = await saveSealedPdf(doc, await this.sealKey.identity(), sealOptions);
    }
    const sha = await this.store.putBlob(sealed);
    // Keep each drawn mark so multi-signer forms can redraw and the signed page can show what was drawn.
    const several = frozen.signers.length > 1 || Boolean(frozen.form);
    const markSha = mark ? await this.store.putBlob(new TextEncoder().encode(JSON.stringify(mark))) : undefined;
    // The signature page names the head it was drawn on, so "signed" must
    // follow that head directly. If anything was appended since, this
    // throws and nothing counts as signed.
    await this.append(state, waiting.length ? "signature" : "signed", {
      n: version.n,
      fingerprint: version.fingerprint,
      sealed: sha,
      ...sig.log,
      typedName,
      ...(markSha ? { mark: markSha } : {}),
      ...(fields ? { fields } : {}),
      ...(several ? { signer: signer.id, proof } : {}),
      ...(frozen.change ? { change: frozen.change.k } : {}),
      // Terms and due dates count from this day. Later settings can't move it.
      ...(waiting.length || state.signed ? {} : { timeZone: frozen.timeZone ?? this.timeZone }),
      // The completed-copy key was meant to seal this one and couldn't: it carries the standard seal.
      ...(fallback ? { sealUsed: "standard" } : {}),
    }, now, {
      seal: { sha256: sha, docId, n: version.n, sealedAt: signedAt, ...(usedFinal ? { final: true } : {}) },
      ...(sig.challenge ? { consume: sig.challenge } : {}),
    });
    if (fallback)
      await this.onFinalSealFallback?.({ docId, n: version.n, title: frozen.title, reason: fallback }).catch((error) =>
        console.warn(`After a standard seal on ${docId}: ${(error as Error)?.message ?? error}`));
    if (!waiting.length) {
      // Everyone has signed. Telling people is best effort: the link and the
      // sealed PDF are the record, and a failed email never undoes a signature.
      for (const listener of this.signedListeners) {
        try {
          await listener({ docId, n: version.n, title: frozen.title, change: frozen.change?.k, sealed, sha256: sha, ...(sig.quiet ? { quiet: true } : {}) });
        } catch (error) {
          console.warn(`After signing ${docId}: ${(error as Error)?.message ?? error}`);
        }
      }
    }
    const readyBefore = new Set(readyToSign(frozen.signers, version).map((one) => one.id));
    const afterVersion = { signatures: [...version.signatures, { signer: signer.id, at: signedAt, typedName, sealed: sha, proof }] };
    const nextUp = readyToSign(frozen.signers, afterVersion)
      .filter((one) => !readyBefore.has(one.id))
      .map((one) => ({ id: one.id, name: one.name, email: one.email }));
    return { n: version.n, sealed: sha, waiting: waiting.map((one) => ({ id: one.id, name: one.name })), nextUp, signer: { id: signer.id, email: signer.email } };
  }

  /** Appends on top of the head this step read. */
  private async append(state: DocState, kind: string, data: Record<string, unknown>, at = this.now(), record?: EventRecord) {
    checkStands(state);
    const line = nextLine(state.docId, state.head, { kind, data: withActor(data), at });
    if (record && this.store.commitEvent) {
      if (!(await this.store.commitEvent(line, record))) throw new YesdocError("code_unavailable", "That code is no longer available. Ask for a new one.");
    } else {
      // Hosts implementing the original Store contract keep their existing write order.
      if (record && "version" in record) await this.store.putVersion(record.version);
      await this.store.appendEvent(state.docId, line, state.head.hash);
      if (record && "seal" in record) await this.store.recordSeal(record.seal);
    }
    return line;
  }

  /** Appends a line that doesn't depend on the state, retrying once if the head moved. */
  private async note(docId: string, kind: string, data: Record<string, unknown>) {
    try {
      await appendLog(this.store, docId, { kind, data: withActor(data), at: this.now() });
    } catch (error) {
      if (!(error instanceof LogConflict)) throw error;
      await appendLog(this.store, docId, { kind, data: withActor(data), at: this.now() });
    }
  }
}

/** The line's data with who is acting, when the host said (see actor.ts). */
function withActor(data: Record<string, unknown>): Record<string, unknown> {
  const by = actorData(actor());
  return by && data.actor === undefined ? { ...data, actor: by } : data;
}

/** Nothing follows a withdrawal, whichever step tries. */
function checkStands(state: DocState) {
  if (state.status === "withdrawn") throw new YesdocError("withdrawn", "The sender withdrew this agreement. It can no longer be signed or changed.");
}

// A sender card approves the exact snapshot on screen. Check the same
// state used by append's atomic compare-and-set, including after async reads.
function checkReview(state: DocState, expected?: string) {
  if (expected !== undefined && state.head.hash !== expected)
    throw new YesdocError("revised", "The agreement changed. Review it again before answering.");
}

function checkBaseRevision(state: DocState, expected?: number) {
  if (expected !== undefined && state.rev !== expected) throw new YesdocError("revised", "The agreement changed after this proposal was prepared. Start a new proposal from the current agreement.");
}

function expireSchedules(rules: ScheduleRule[], time: number) {
  for (const rule of rules) {
    if (rule.status === "pending" && rule.start && Date.parse(rule.start) <= time) rule.status = "expired";
  }
}

/** Works out where a document stands from its log, oldest line first. */
export function fold(docId: string, lines: LogLine[]): DocState {
  const check = checkLog(lines);
  if (!check.ok) throw new Error(`The log of ${docId} is broken at line ${check.seq}: ${check.problem}`);
  let state: Omit<DocState, "head"> | undefined;
  /** The draft of each revision, so a signed version remembers its own. */
  const drafts = new Map<number, string>();
  /** The version that was signed, to go back to when a change is withdrawn. */
  let signedVersion: DocState["version"];
  for (const line of lines) {
    const d = line.data;
    if (line.kind === "sent") {
      state = { docId, status: "open", rev: 1, draft: d.draft as string, lastRev: 1, lastN: 0, codes: 0, codeFor: {}, changes: 0, invoices: [], invoicedCents: 0, paidCents: 0, payments: 0, nodes: [], asks: [], done: {}, stepPayments: [] };
      drafts.set(1, state.draft);
      state.nodes.push({ kind: "sent", seq: line.seq, at: line.at, rev: 1, ...(d.note ? { note: d.note as string } : {}) });
      continue;
    }
    if (!state) throw new Error(`The log of ${docId} does not start with "sent"`);
    switch (line.kind) {
      case "revised":
      case "change.proposed":
        // Withdrawing a change later must not reactivate an outdated offer.
        if (state.scheduling) {
          expireSchedules(state.scheduling, Date.parse(line.at));
          for (const rule of state.scheduling) {
            if (rule.status === "watching" || rule.status === "pending") rule.status = "superseded";
          }
        }
        state.rev = state.lastRev = d.rev as number;
        state.draft = d.draft as string;
        drafts.set(state.rev, state.draft);
        state.status = "open";
        state.version = undefined;
        state.codes = 0;
        state.codeFor = {};
        if (typeof d.answers === "number") {
          const ask = state.asks.find((one) => one.r === d.answers);
          if (ask) ask.answered = { at: line.at, how: line.kind === "revised" ? "revised" : "proposed", rev: state.rev };
        }
        supersedeRequests(state.asks, line, state.rev);
        if (line.kind === "revised") {
          if (state.change) state.change.rev = state.rev;
          state.nodes.push({ kind: "revised", seq: line.seq, at: line.at, rev: state.rev, note: d.note as string });
        } else {
          state.changes = d.k as number;
          state.change = { k: state.changes, note: d.note as string, rev: state.rev, proposedRev: state.rev };
          state.nodes.push({ kind: "proposed", seq: line.seq, at: line.at, k: state.changes, rev: state.rev, note: d.note as string });
        }
        break;
      case "change.withdrawn":
        // Back to the signed version, exactly as it stood.
        if (!state.signed) throw new Error(`The log of ${docId} withdraws a change with nothing signed`);
        state.rev = state.signed.rev;
        state.draft = state.signed.draft;
        supersedeRequests(state.asks, line, state.rev);
        state.status = "signed";
        state.version = signedVersion;
        state.change = undefined;
        state.codes = 0;
        state.codeFor = {};
        state.nodes.push({ kind: "withdrawn", seq: line.seq, at: line.at, k: d.k as number });
        break;
      case "withdrawn":
        // The signatures so far stay on the version, for the record. Requests no longer wait on anyone.
        state.status = "withdrawn";
        state.withdrawn = { at: line.at, ...(d.note ? { note: d.note as string } : {}) };
        state.codes = 0;
        state.codeFor = {};
        for (const ask of state.asks) ask.answered ??= { at: line.at, how: "closed" };
        state.nodes.push({ kind: "recalled", seq: line.seq, at: line.at, ...(d.note ? { note: d.note as string } : {}) });
        break;
      case "agent.undone":
        // Open again, as before signing. Only a first signature is undone, so nothing signed stands.
        state.status = "open";
        state.signed = undefined;
        state.version = undefined;
        signedVersion = undefined;
        state.codes = 0;
        state.codeFor = {};
        state.nodes.push({ kind: "undone", seq: line.seq, at: line.at, n: d.n as number });
        break;
      case "asked":
        state.asks.push({
          ...(d.requestHash ? { requestHash: d.requestHash as string } : {}),
          r: d.r as number,
          at: line.at,
          text: d.text as string,
          rev: d.rev as number,
          ...(d.signerId ? { signerId: d.signerId as string } : {}),
          ...(d.declines ? { declines: true as const } : {}),
          ...(d.about ? { about: d.about as string } : {}),
          ...(d.draft ? { draft: d.draft as string } : {}),
        });
        break;
      case "schedule.enabled":
      case "schedule.offered":
      case "schedule.cancelled":
      case "schedule.answered": {
        const rules = state.scheduling ??= [];
        const rule = { ...d.rule as ScheduleRule };
        const i = rules.findIndex(old => old.id === rule.id);
        rules[i < 0 ? rules.length : i] = rule;
        break;
      }
      case "term.action":
        (state.termEvents ??= []).push(d.event as TermEvent);
        break;
      case "step.done":
        state.done[d.step as string] = { at: line.at, ...(d.note ? { note: d.note as string } : {}) };
        break;
      case "step.reopened":
        delete state.done[d.step as string];
        break;
      case "step.paid":
      case "step.refunded": {
        const kind = line.kind === "step.paid" ? "payment" : "refund";
        const payment: StepPayment = {
          p: d.p as number,
          at: line.at,
          step: d.step as string,
          kind,
          ...(d.refundFrom === "trust" || d.refundFrom === "business" ? { refundFrom: d.refundFrom } : {}),
          amountCents: d.amountCents as number,
          ...(typeof d.taxCents === "number" ? { taxCents: d.taxCents } : {}),
          method: d.method as PaymentMethod,
          source: d.source as "recorded" | "stripe",
          paidOn: d.paidOn as string,
          ...(d.reference ? { reference: d.reference as string } : {}),
          ...(d.note ? { note: d.note as string } : {}),
          ...(d.heldBy ? { heldBy: d.heldBy as string } : {}),
          ...(d.sealed ? { sealed: d.sealed as string } : {}),
          ...(d.settles !== undefined ? { settles: d.settles as number } : {}),
        };
        state.payments = payment.p;
        state.stepPayments.push(payment);
        state.nodes.push({ kind: kind === "payment" ? "step-paid" : "step-refunded", seq: line.seq, at: line.at, p: payment.p, step: payment.step, amountCents: payment.amountCents, method: payment.method, source: payment.source, ...(payment.sealed ? { sealed: payment.sealed } : {}) });
        break;
      }
      case "ask.withdrawn": {
        const ask = state.asks.find((one) => one.r === d.r);
        if (ask) ask.answered = { at: line.at, how: "withdrawn" };
        break;
      }
      case "ask.declined":
      case "ask.replied": {
        const ask = state.asks.find((one) => one.r === d.r);
        if (ask) ask.answered = { at: line.at, how: line.kind === "ask.declined" ? "declined" : "replied", note: d.note as string };
        break;
      }
      case "frozen":
        state.lastN = d.n as number;
        state.version = { n: d.n as number, fingerprint: d.fingerprint as string, pdf: d.pdf as string, rev: d.rev as number, signatures: [] };
        state.status = "frozen";
        state.codes = 0;
        state.codeFor = {};
        break;
      case "code.sent":
        state.codes += 1;
        if (typeof d.signer === "string") state.codeFor[d.challenge as string] = d.signer;
        break;
      case "signature":
        state.version?.signatures.push({
          signer: d.signer as string,
          at: inkAt(d) ?? line.at,
          typedName: d.typedName as string,
          sealed: d.sealed as string,
          proof: d.proof as string,
          ...(typeof d.mark === "string" ? { mark: d.mark } : {}),
          ...(d.fields && typeof d.fields === "object" ? { fields: d.fields as Record<string, string | boolean> } : {}),
        });
        break;
      case "signed": {
        if (state.version && typeof d.signer === "string")
          state.version.signatures.push({
            signer: d.signer,
            at: inkAt(d) ?? line.at,
            typedName: d.typedName as string,
            sealed: d.sealed as string,
            proof: d.proof as string,
            ...(typeof d.mark === "string" ? { mark: d.mark } : {}),
            ...(d.fields && typeof d.fields === "object" ? { fields: d.fields as Record<string, string | boolean> } : {}),
          });
        const rev = state.version?.rev ?? state.rev;
        signedVersion = state.version;
        state.status = "signed";
        state.signed = { n: d.n as number, fingerprint: d.fingerprint as string, sealed: d.sealed as string, at: inkAt(d) ?? line.at, rev, draft: drafts.get(rev) ?? state.draft };
        if (state.change) state.nodes.push({ kind: "change", seq: line.seq, at: line.at, k: state.change.k, n: d.n as number, sealed: d.sealed as string });
        else state.nodes.push({ kind: "signed", seq: line.seq, at: line.at, n: d.n as number, sealed: d.sealed as string, ...(typeof d.timeZone === "string" ? { timeZone: d.timeZone } : {}) });
        state.change = undefined;
        break;
      }
      case "invoice.sent": {
        const amountCents = d.amountCents as number;
        state.invoices.push({
          i: d.i as number,
          ...(typeof d.number === "string" ? { number: d.number } : {}),
          ...(typeof d.taxCents === "number" ? { taxCents: d.taxCents } : {}),
          amountCents,
          paidCents: 0,
          at: line.at,
          n: d.n as number,
          ...(d.due ? { due: d.due as string } : {}),
          ...(d.note ? { note: d.note as string } : {}),
          sealed: d.sealed as string,
          payments: [],
        });
        state.invoicedCents += amountCents;
        state.nodes.push({ kind: "invoice", seq: line.seq, at: line.at, i: d.i as number, amountCents, sealed: d.sealed as string });
        break;
      }
      case "invoice.voided": {
        const invoice = state.invoices.find((entry) => entry.i === d.i);
        if (!invoice) throw new Error(`The log of ${docId} voids an invoice it never sent`);
        invoice.voided = { at: line.at, note: d.note as string };
        state.invoicedCents -= invoice.amountCents;
        state.nodes.push({ kind: "voided", seq: line.seq, at: line.at, i: invoice.i, note: d.note as string });
        break;
      }
      case "payment.received": {
        const invoice = state.invoices.find((entry) => entry.i === d.i);
        if (!invoice) throw new Error(`The log of ${docId} records a payment on an invoice it never sent`);
        const amountCents = d.amountCents as number;
        state.payments = d.p as number;
        invoice.paidCents += amountCents;
        invoice.payments.push({ p: state.payments, at: line.at, amountCents, ...(typeof d.taxCents === "number" ? { taxCents: d.taxCents } : {}), ...(d.note ? { note: d.note as string } : {}), sealed: d.sealed as string });
        state.paidCents += amountCents;
        state.nodes.push({ kind: "paid", seq: line.seq, at: line.at, i: invoice.i, p: state.payments, amountCents, sealed: d.sealed as string });
        break;
      }
      // "code.wrong", "code.unsent" and kinds from later slices don't move the
      // state. A code that failed to send still counts toward the limit.
    }
  }
  const head = lines.at(-1)!;
  if (state?.scheduling) expireSchedules(state.scheduling, Date.parse(head.at));
  return { ...state!, head };
}

/** The sentence the signer agrees to, written by the server, not the page. */
export function consent(frozen: Pick<FrozenDoc, "title" | "n" | "totalCents" | "currency" | "parts" | "change" | "form">): string {
  const what = frozen.change
    ? `change order ${frozen.change.k} to ${frozen.title}, which replaces version ${frozen.change.since} with version ${frozen.n}`
    : `${frozen.title}, version ${frozen.n}`;
  if (frozen.form?.signedOnPaper) return `I agree to ${what}, as set out on the pages before this one, which I signed in ink, in person.`;
  if (frozen.form) return `I agree to ${what}, as set out in the form ${frozen.form.name ? `"${frozen.form.name}" ` : ""}shown with it, and to sign it electronically where it is marked for me.`;
  // A document with no priced lines has no total to agree to.
  if (!frozen.parts.some((part) => part.kind === "lines")) return `I agree to ${what}, and to sign it electronically.`;
  const total = money(frozen.totalCents, frozen.currency);
  const named = frozen.currency === "CAD" || frozen.currency === "USD" ? `${total} ${frozen.currency}` : total;
  return `I agree to ${what}, for a ${frozen.change ? "new total" : "total"} of ${named}, and to sign it electronically.`;
}

/** When an in-person signer signed in ink, as the business recorded it. */
function inkAt(data: Record<string, unknown>): string | undefined {
  const ink = data.inPerson as { inkAt?: unknown } | undefined;
  return typeof ink?.inkAt === "string" ? ink.inkAt : undefined;
}

/** The signers who have not signed this version yet, in the order the business listed them. */
export function stillToSign<T extends { id: string }>(signers: T[], version: { signatures: Signature[] } | undefined): T[] {
  return signers.filter((one) => !version?.signatures.some((done) => done.signer === one.id));
}

/** The remaining signers whose turn it is right now (the lowest unfinished `order` step; signers without `order` are step 1). */
export function readyToSign<T extends { id: string; order?: number }>(signers: T[], version: { signatures: Signature[] } | undefined): T[] {
  const remaining = stillToSign(signers, version);
  if (!remaining.length) return [];
  const minOrder = Math.min(...remaining.map((one) => one.order ?? 1));
  return remaining.filter((one) => (one.order ?? 1) === minOrder);
}

/** True when the document has an `expiresAt` timestamp strictly in the past. */
export function isExpired(doc: { expiresAt?: string }, now: Date = new Date()): boolean {
  if (!doc.expiresAt) return false;
  const deadline = Date.parse(doc.expiresAt);
  return !Number.isNaN(deadline) && now.getTime() > deadline;
}

/** How far each page of a form is shown turned, by page number. Upright pages are left out. */
type Turns = Map<number, number>;

/** Old drafts and partial signatures may predate fit checks. Require a revision
 * if an earlier value cannot be printed. Never regenerate a stored sealed copy. */
function checkStoredFormText(form: FrozenDoc["form"], signatures: Signature[], turns: Turns) {
  if (!form || form.signedOnPaper) return;
  const check = (problem: string | undefined) => {
    if (problem) throw new YesdocError("bad_draft", `Ask the sender to revise this form before signing. ${problem}`);
  };
  for (const fill of form.fills ?? []) {
    if (fill.kind === "text") check(formTextProblem(fill.text, fill, turns.get(fill.page)));
  }
  if (signatures.length) form.places.forEach((place, index) => {
    if (place.kind !== "text") return;
    const value = signatures.find((sig) => sig.signer === place.signer)?.fields?.[placeKey(place, index)];
    if (typeof value === "string" && value.trim()) check(formTextProblem(value, place, turns.get(place.page)));
  });
}

/** Validates and normalizes values a signer filled into their `text` and `check` places on a form. */
export function validateSignerFields(
  form: FrozenDoc["form"],
  signerId: string,
  raw: Record<string, string | boolean> | undefined,
  turns: Turns = new Map(),
): Record<string, string | boolean> | undefined {
  if (!form) return undefined;
  const out: Record<string, string | boolean> = {};
  let hasAny = false;
  form.places.forEach((place, idx) => {
    if (place.signer !== signerId || (place.kind !== "text" && place.kind !== "check")) return;
    const key = placeKey(place, idx);
    const name = place.label?.trim() || (place.kind === "check" ? "checkbox" : "field");
    const val = raw?.[key];
    if (place.kind === "text") {
      const text = typeof val === "string" ? val.trim() : "";
      if (place.required && !text) {
        throw new YesdocError("field_required", `Fill in "${name}" before signing.`, { field: key });
      }
      if (text.length > 500) {
        throw new YesdocError("field_invalid", `"${name}" must be 500 characters or fewer.`, { field: key });
      }
      if (text && hasUnseen(text)) {
        throw new YesdocError("field_invalid", `"${name}" holds characters people can't see. Remove them before signing.`, { field: key });
      }
      if (text) {
        const problem = formTextProblem(text, place, turns.get(place.page));
        if (problem) throw new YesdocError("field_invalid", `Check "${name}". ${problem}`, { field: key });
        out[key] = text;
        hasAny = true;
      }
    } else {
      const checked = val === true;
      if (place.required && !checked) {
        throw new YesdocError("field_required", `Tick "${name}" before signing.`, { field: key });
      }
      if (checked) {
        out[key] = true;
        hasAny = true;
      }
    }
  });
  return hasAny ? out : undefined;
}

/** Human-readable summary of the text and checkbox fields one signer completed, for the signing certificate. */
function fieldSummary(
  form: FrozenDoc["form"],
  signerId: string,
  fields: Record<string, string | boolean> | undefined,
): { label: string; value: string; page: number }[] {
  if (!form || !fields) return [];
  const entries: { label: string; value: string; page: number }[] = [];
  form.places.forEach((place, idx) => {
    if (place.signer !== signerId || (place.kind !== "text" && place.kind !== "check")) return;
    const key = placeKey(place, idx);
    const val = fields[key];
    if (place.kind === "text" && typeof val === "string" && val.trim()) {
      entries.push({ label: place.label?.trim() || "Text field", value: val.trim(), page: place.page });
    } else if (place.kind === "check" && val === true) {
      entries.push({ label: place.label?.trim() || "Checkbox", value: "Checked", page: place.page });
    }
  });
  return entries;
}

/** Only the verified processor adapter supplies these opaque digests. Scan the
 * exact log snapshot used by append's compare-and-swap. A second delivery
 * after a refund or on another step must never produce another receipt. */
function processorFields(lines: LogLine[], input: {
  source?: "recorded" | "stripe"; method: PaymentMethod; processorKey?: string; processorPaymentKey?: string;
}, refund: boolean) {
  const { processorKey, processorPaymentKey } = input;
  const keyed = processorKey !== undefined || processorPaymentKey !== undefined;
  const valid = (key: unknown) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
  if (input.source !== "stripe") {
    if (keyed || (input.source !== undefined && input.source !== "recorded"))
      throw new YesdocError("bad_processor", "Only confirmed processor entries can carry processor references.");
    return {};
  }
  if (input.method === "trust") throw new YesdocError("bad_processor", "A processor payment cannot be held in trust.");
  if (!keyed) return {}; // Older service adapters supplied attribution alone.
  if (!valid(processorKey) || (refund ? !valid(processorPaymentKey) : processorPaymentKey !== undefined))
    throw new YesdocError("bad_processor", "Invalid processor reference.");
  const prior = lines.find(line => (line.kind === "step.paid" || line.kind === "step.refunded") && line.data.processorKey === processorKey);
  if (prior) throw new YesdocError("duplicate_processor", "This processor entry was already recorded.", { p: prior.data.p });
  return { processorKey, ...(refund ? { processorPaymentKey } : {}) };
}

/** Bound refunds and reverse tax against just the original charge. Older
 * keyless receipts form their own pool and can never consume a keyed one. */
function processorHistory(lines: LogLine[], entries: StepPayment[], stepId: string, method: PaymentMethod, key?: string) {
  const numbers = new Set<number>();
  for (const { kind, data } of lines) {
    if (data.source !== "stripe" || data.step !== stepId || data.method !== method) continue;
    if ((kind === "step.paid" && data.processorKey === key) ||
        (kind === "step.refunded" && data.processorPaymentKey === key))
      numbers.add(data.p as number);
  }
  const history = entries.filter(entry => numbers.has(entry.p));
  if (!history.some(entry => entry.kind === "payment"))
    throw new YesdocError("bad_processor", "No matching processor payment on this step.");
  return history;
}

/** A whole number of cents above zero. */
function cents(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new YesdocError("bad_amount", `${what} must be a whole number of cents above zero.`);
  return value;
}

function termEvent({ action, intent, ends, summary, stopsLater }: ReturnType<typeof termReviews>[number], key: string, version: number, side: TermSide, now: Date): TermEvent {
  return { key, version, at: now.toISOString(), side, action, intent, ends, summary, ...(stopsLater ? { stopsLater } : {}) };
}

/** An assistant may propose terms. Delivery, identity and the signed form stay with the sender. */
function checkRequestScope(doc: Doc, wanted: Doc) {
  for (const key of ["from", "to", "signers", "currency", "cc", "brand", "expiresAt", "timeZone", "whoMaySign", "form"] as const)
    if (!isDeepStrictEqual(doc[key], wanted[key]))
      throw new YesdocError("ask_parties", `An ask can't change "${key}". Only the parts, the title, the date and the tax can be asked about.`);
}

function supersedeRequests(asks: Ask[], line: LogLine, rev: number) {
  if (!Array.isArray(line.data.supersedes)) return;
  for (const r of line.data.supersedes) {
    const ask = asks.find((one) => one.r === r);
    if (ask) ask.answered = { at: line.at, how: "superseded", rev };
  }
}

/** The ids an ask can be about: parts, and the lines inside them. */
function anchorIds(doc: Doc): Set<string> {
  return new Set(doc.parts.flatMap((part) => [part.id, ...(part.kind === "lines" ? part.items : part.kind === "schedule" ? part.steps : []).map((one) => one.id)]));
}

function oneLine(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.length > 500) throw new YesdocError("bad_note", "A note is up to 500 characters.");
  return unhide(value).trim() || undefined;
}

function picked<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof PickError) throw new YesdocError("bad_pick", error.message);
    throw error;
  }
}

/** A proposal in the older shape becomes parts; a document of parts gets its id. */
function asDoc(input: DocInput | DraftInput, docId: string): Doc {
  if (input && typeof input === "object" && !("parts" in input) && "items" in input) {
    const draft = { ...input, id: docId } as Draft;
    // Enough of the shape to turn it into parts; `check` says the rest.
    if (!Array.isArray(draft.items) || (draft.notices !== undefined && !Array.isArray(draft.notices)))
      throw new YesdocError("bad_draft", "A proposal needs a list of items.");
    return draftToDoc(draft);
  }
  return { ...(input as DocInput), id: docId };
}

/** Checks a document, so a bad one is refused when it is sent, not when the
 * signer taps Sign. The error says the first thing to fix and carries all of
 * them in `details.problems`. A change to a signed document gives the
 * `payments` already on its steps, which its payments are held against. */
export function checkDoc(doc: Doc, payments: readonly StepPayment[] = []): Doc {
  const problems = check(doc);
  if (!problems.length && doc.form)
    doc.parts.forEach((part, i) => {
      if (!["heading", "text", "notice", "schedule"].includes(part.kind))
        problems.push({ at: `parts[${i}]`, problem: `On a form, what is signed is the form itself. Use headings, text, notices and a schedule to say what it agrees to and what comes next: no ${part.kind} parts.` });
    });
  if (!problems.length) {
    const emails = doc.signers.map((one) => one.email.trim().toLowerCase());
    const twice = emails.findIndex((email, at) => emails.indexOf(email) !== at);
    if (twice >= 0) problems.push({ at: `signers[${twice}].email`, problem: "Each signer needs their own email address: the one-time code that proves who signed goes there." });
  }
  if (!problems.length) {
    try {
      // Prices and quantities must stay whole numbers when they are added up.
      const { shown } = previewDoc(doc);
      canonical(shown);
      if (shown.totalCents < 0) problems.push({ at: "parts", problem: `The lines come to ${money(shown.totalCents, doc.currency)}. An agreement can't start below zero. Check the credits and discounts.` });
      else problems.push(...checkPayments(doc, payments).problems);
    } catch (error) {
      problems.push({ at: "parts", problem: (error as Error).message });
    }
  }
  if (problems.length) {
    const { at, problem } = problems[0]!;
    throw new YesdocError("bad_draft", at === "(document)" ? problem : `${at}: ${problem}`, { problems });
  }
  return doc;
}
