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
// Who may call which step (the business, the signer, a link holder) is the
// host's call; the service does not check it.

import { randomBytes, X509Certificate } from "node:crypto";

import { PDFDocument } from "pdf-lib";
import { verifyPdf, type Status } from "@yesdoc/verify";

import { canonical, fingerprint, sha256 } from "./canonical.ts";
import {
  CODE_TRIES,
  CODE_TTL_MS,
  CODES_PER_VERSION,
  codeHash,
  maskEmail,
  newChallengeId,
  newCode,
  type CodeSender,
} from "./codes.ts";
import { appendLog, checkLog, nextLine, type LogCheck } from "./log.ts";
import { freeze, money, PickError, type Draft, type Frozen, type Picks } from "./model.ts";
import { addSignaturePage, checkMark, drawVersion } from "./pdf.ts";
import type { SealKey } from "./seal-key.ts";
import { saveSealedPdf } from "./seal/pdf-seal.ts";
import { LogConflict, type LogLine, type Store } from "./store.ts";

/** A draft as the business writes it. The service gives it its id. */
export type DraftInput = Omit<Draft, "id">;

/** A step that can't go ahead, with a code an agent can act on and a
 * sentence a person can read. */
export class YesdocError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "YesdocError";
    this.code = code;
    this.details = details;
  }
}

export type DocStatus =
  /** Sent or revised; the signer is reading and picking. */
  | "open"
  /** The signer tapped Sign and version N waits for a signature. */
  | "frozen"
  | "signed";

/** A point on the strip of nodes (docs/product.md). */
export type DocNode =
  | { kind: "sent" | "revised"; seq: number; at: string; rev: number; note?: string }
  | { kind: "signed"; seq: number; at: string; n: number; sealed: string };

export type DocState = {
  docId: string;
  status: DocStatus;
  /** The draft revision in force, and the hash of its blob. */
  rev: number;
  draft: string;
  /** The version waiting for a signature, or the one that was signed. */
  version?: { n: number; fingerprint: string; pdf: string; rev: number };
  /** The highest version number used so far, thrown away or not. */
  lastN: number;
  /** Codes sent for the current version. */
  codes: number;
  signed?: { n: number; fingerprint: string; sealed: string; at: string };
  nodes: DocNode[];
  head: LogLine;
};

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
  /** Where the signing came from, for the log. */
  client?: { ip?: string; userAgent?: string };
};

export type SealCheck = {
  /** The seal inside the file: the check that does not depend on this host. */
  seal: Status;
  problems: string[];
  /** SHA-256 of the file. */
  sha256: string;
  /** SHA-256 of the certificate on the last seal. */
  certificate: string | null;
  /** The last seal was made with this install's key. */
  sealedByThisInstall: boolean;
  /** What this host's store says about the file: only that it still agrees,
   * never names or contents (rule 10). */
  host: { n: number; sealedAt: string } | null;
};

export type ServiceOptions = {
  store: Store;
  sealKey: SealKey;
  /** Delivers codes. Needed unless demo is on. */
  sender?: CodeSender;
  /** Show codes on screen and mark every signature page as carrying no
   * proof of who signed. Hosts turn it on with demoFromEnv(). */
  demo?: boolean;
  /** How the signature page names the sealer, e.g. "the yesdoc install at example.com". */
  sealedBy?: string;
  /** The public check page, printed on the signature page. */
  verifyUrl?: string;
  now?: () => Date;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class SigningService {
  private readonly store: Store;
  private readonly sealKey: SealKey;
  private readonly sender?: CodeSender;
  private readonly demo: boolean;
  private readonly sealedBy: string;
  private readonly verifyUrl?: string;
  private readonly now: () => Date;

  constructor(options: ServiceOptions) {
    this.store = options.store;
    this.sealKey = options.sealKey;
    this.sender = options.sender;
    this.demo = options.demo ?? false;
    this.sealedBy = options.sealedBy ?? "this yesdoc install";
    this.verifyUrl = options.verifyUrl;
    this.now = options.now ?? (() => new Date());
    if (!this.sender && !this.demo)
      throw new YesdocError("no_sender", "Codes need a sender. Pass a sender, or turn on demo mode to show codes on screen.");
  }

  /** The business sends a new document. Returns its id, which is also what the link names. */
  async create(input: DraftInput, note?: string): Promise<{ docId: string; rev: number }> {
    const docId = randomBytes(16).toString("base64url");
    const draft = await this.keepDraft(docId, input);
    const line = nextLine(docId, undefined, { kind: "sent", data: { rev: 1, draft, ...(note ? { note } : {}) }, at: this.now() });
    await this.store.appendEvent(docId, line, line.prev);
    return { docId, rev: 1 };
  }

  /** The business sends a new revision before signing. A version frozen
   * from the old revision is thrown away: the signer starts again. */
  async revise(docId: string, input: DraftInput, note: string): Promise<{ rev: number }> {
    if (typeof note !== "string" || !note.trim())
      throw new YesdocError("note_needed", "Say in a line what changed, so the signer knows why there is a new revision.");
    const state = await this.state(docId);
    if (state.status === "signed")
      throw new YesdocError("signed", "This document is signed. A change after signing is a change order, which is not built yet.");
    const draft = await this.keepDraft(docId, input);
    if (draft === state.draft) throw new YesdocError("unchanged", "This revision is the same as the one in force.");
    const rev = state.rev + 1;
    await this.append(state, "revised", {
      rev,
      draft,
      note: note.trim(),
      ...(state.version ? { discards: state.version.n } : {}),
    });
    return { rev };
  }

  /** Where the document stands, worked out from its log. */
  async state(docId: string): Promise<DocState> {
    const lines = await this.store.readLog(docId);
    if (lines.length === 0) throw new YesdocError("not_found", `No document ${docId}`);
    return fold(docId, lines);
  }

  /** The draft in force. */
  async draft(docId: string): Promise<{ draft: Draft; rev: number; state: DocState }> {
    const state = await this.state(docId);
    return { draft: await this.readDraft(state.draft), rev: state.rev, state };
  }

  /** What the live page shows for these picks: the server's totals, stored nowhere. */
  async preview(docId: string, picks: Picks = {}): Promise<{ frozen: Frozen; fingerprint: string }> {
    const { draft, state } = await this.draft(docId);
    return picked(() => freeze(draft, picks, state.lastN + 1));
  }

  /** The signer taps Sign. The picks become version N, drawn as the PDF the
   * signer will read and sign. `rev` is the revision the signer was looking
   * at: if the business revised since, nothing is frozen. */
  async freeze(docId: string, rev: number, picks: Picks = {}): Promise<{ n: number; fingerprint: string; pdf: string }> {
    const { draft, state } = await this.draft(docId);
    if (state.status === "signed") throw new YesdocError("signed", "This document is already signed.");
    if (rev !== state.rev)
      throw new YesdocError("revised", `The business sent revision ${state.rev}. Read it before signing.`, { rev: state.rev });
    const n = state.lastN + 1;
    const { frozen, fingerprint: print } = picked(() => freeze(draft, picks, n));
    if (frozen.signers.length !== 1)
      throw new YesdocError("one_signer", "Several signers come in a later slice. Set one signer.");
    await this.store.putVersion({ docId, n, bytes: canonical(frozen), fingerprint: print });
    const pdf = await this.store.putBlob(await drawVersion(frozen, print));
    await this.append(state, "frozen", { n, fingerprint: print, pdf, rev, ...(state.version ? { discards: state.version.n } : {}) });
    return { n, fingerprint: print, pdf };
  }

  /** The PDF of version N, as the signer reads it before signing. */
  async versionPdf(docId: string, n: number): Promise<Uint8Array> {
    const line = (await this.store.readLog(docId)).find((l) => l.kind === "frozen" && l.data.n === n);
    if (!line) throw new YesdocError("not_found", `No version ${n} of ${docId}`);
    return this.blob(line.data.pdf as string);
  }

  /** Sends a one-time code for version N to the address the business set. */
  async requestCode(docId: string, n: number): Promise<CodeRequest> {
    const state = await this.state(docId);
    const version = this.waiting(state, n);
    if (state.codes >= CODES_PER_VERSION)
      throw new YesdocError("too_many_codes", `${CODES_PER_VERSION} codes were already sent for this version. Tap Sign again to start over.`);
    const frozen = await this.frozen(docId, version.n, version.fingerprint);
    const signer = frozen.signers[0]!;
    const challengeId = newChallengeId();
    const code = newCode();
    const now = this.now();
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
    await this.store.createChallenge({
      id: challengeId,
      docId,
      n: version.n,
      fingerprint: version.fingerprint,
      to: signer.email,
      codeHash: codeHash(challengeId, code),
      expiresAt: expiresAt.getTime(),
      maxTries: CODE_TRIES,
    });
    await this.append(state, "code.sent", { n: version.n, challenge: challengeId, to: signer.email, demo: this.demo });
    if (this.sender) {
      try {
        await this.sender.send({ to: signer.email, code, title: frozen.title, n: version.n, expiresAt });
      } catch (error) {
        // The log says a code went out, so it must also say this one didn't.
        // The reason stays in the log; the signer only hears that it failed.
        await this.note(docId, "code.unsent", { challenge: challengeId, error: String((error as Error)?.message ?? error).slice(0, 300) });
        throw new YesdocError("code_not_sent", "The code could not be sent. Try again in a moment.");
      }
    }
    return {
      challengeId,
      sentTo: maskEmail(signer.email),
      expiresAt: expiresAt.toISOString(),
      ...(this.demo ? { demoCode: code } : {}),
    };
  }

  /** The signer types the code and signs. Seals the version's pages plus a
   * signature page, and returns the sealed file's hash. */
  async sign(docId: string, input: SignInput): Promise<{ n: number; sealed: string }> {
    const state = await this.state(docId);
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
    const result = await this.store.consumeChallenge(input.challengeId, codeHash(input.challengeId, String(input.code ?? "")), now.getTime());
    if (!result.ok) {
      if (result.reason === "wrong") {
        await this.note(docId, "code.wrong", { challenge: input.challengeId, triesLeft: result.triesLeft });
        throw new YesdocError("code_wrong", `That code is not right. ${result.triesLeft} ${result.triesLeft === 1 ? "try" : "tries"} left.`, { triesLeft: result.triesLeft });
      }
      const why = { missing: "There is no such code.", expired: "That code has expired.", used: "That code was already used.", locked: "Too many wrong tries on that code." }[result.reason];
      throw new YesdocError(`code_${result.reason}`, `${why} Ask for a new one.`);
    }
    const challenge = result.challenge;
    if (challenge.docId !== docId || challenge.n !== version.n || challenge.fingerprint !== version.fingerprint)
      throw new YesdocError("code_superseded", "That code was for another version. Ask for a new one.");

    const frozen = await this.frozen(docId, version.n, version.fingerprint);
    const shown = await this.blob(version.pdf);
    const shownPages = (await PDFDocument.load(shown, { updateMetadata: false })).getPageCount();
    const signedAt = now.toISOString();
    const doc = await addSignaturePage(shown, {
      title: frozen.title,
      n: version.n,
      versionFingerprint: version.fingerprint,
      shownPdfSha256: version.pdf,
      shownPages,
      signerName: frozen.signers[0]!.name,
      typedName,
      proof: this.demo
        ? "Nothing: demo mode showed the code on screen"
        : `A code sent to ${maskEmail(challenge.to)}`,
      signedAt,
      consent: consent(frozen),
      logHead: state.head.hash,
      logLength: state.head.seq,
      sealedBy: this.sealedBy,
      verifyUrl: this.verifyUrl,
      demo: this.demo,
      mark,
    });
    const sealed = await saveSealedPdf(doc, await this.sealKey.identity(), {
      name: this.sealedBy,
      reason: `${frozen.title}, version ${version.n}, signed`,
      signingTime: now,
    });
    const sha = await this.store.putBlob(sealed);
    // The signature page names the head it was drawn on, so "signed" must
    // follow that head directly. If anything was appended since, this
    // throws and nothing counts as signed.
    await this.append(state, "signed", {
      n: version.n,
      fingerprint: version.fingerprint,
      sealed: sha,
      challenge: challenge.id,
      to: challenge.to,
      typedName,
      demo: this.demo,
      ...(input.client?.ip ? { ip: String(input.client.ip) } : {}),
      ...(input.client?.userAgent ? { userAgent: String(input.client.userAgent).slice(0, 500) } : {}),
    }, now);
    await this.store.recordSeal({ sha256: sha, docId, n: version.n, sealedAt: signedAt });
    return { n: version.n, sealed: sha };
  }

  /** The sealed PDF of a signed document. */
  async sealedPdf(docId: string): Promise<Uint8Array> {
    const state = await this.state(docId);
    if (!state.signed) throw new YesdocError("not_signed", "This document is not signed yet.");
    return this.blob(state.signed.sealed);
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
      sealedByThisInstall: certificate !== null && certificate === (await this.sealCertificate()),
      host: record ? { n: record.n, sealedAt: record.sealedAt } : null,
    };
  }

  /** SHA-256 of this install's seal certificate, for the install to publish. */
  async sealCertificate(): Promise<string> {
    const pem = (await this.sealKey.identity()).certificateChainPem[0]!;
    return sha256(new X509Certificate(pem).raw);
  }

  /** The whole log of a document, and whether its chain holds. */
  async audit(docId: string): Promise<{ lines: LogLine[]; check: LogCheck }> {
    const lines = await this.store.readLog(docId);
    if (lines.length === 0) throw new YesdocError("not_found", `No document ${docId}`);
    return { lines, check: checkLog(lines) };
  }

  // Helpers.

  private async keepDraft(docId: string, input: DraftInput): Promise<string> {
    const draft = checkDraft({ ...input, id: docId });
    return this.store.putBlob(new TextEncoder().encode(canonical(draft)));
  }

  private async readDraft(sha: string): Promise<Draft> {
    return JSON.parse(new TextDecoder().decode(await this.blob(sha))) as Draft;
  }

  private async blob(sha: string): Promise<Uint8Array> {
    const bytes = await this.store.getBlob(sha);
    if (!bytes || sha256(bytes) !== sha) throw new Error(`Blob ${sha} is missing or changed`);
    return bytes;
  }

  private async frozen(docId: string, n: number, print: string): Promise<Frozen> {
    const stored = await this.store.getVersion(docId, n);
    if (!stored || stored.fingerprint !== print) throw new Error(`Version ${n} of ${docId} is missing or changed`);
    const frozen = JSON.parse(stored.bytes) as Frozen;
    if (fingerprint(frozen) !== print) throw new Error(`Version ${n} of ${docId} does not match its fingerprint`);
    return frozen;
  }

  /** The version waiting for a signature, which must be version n. */
  private waiting(state: DocState, n: number) {
    if (state.status === "signed") throw new YesdocError("signed", "This document is already signed.");
    if (state.status !== "frozen" || !state.version) throw new YesdocError("not_frozen", "Tap Sign first, so there is a version to sign.");
    if (state.version.n !== n)
      throw new YesdocError("superseded", `Version ${n} was replaced by version ${state.version.n}.`, { n: state.version.n });
    return state.version;
  }

  /** Appends on top of the head this step read. */
  private async append(state: DocState, kind: string, data: Record<string, unknown>, at = this.now()) {
    const line = nextLine(state.docId, state.head, { kind, data, at });
    await this.store.appendEvent(state.docId, line, state.head.hash);
    return line;
  }

  /** Appends a line that doesn't depend on the state, retrying once if the head moved. */
  private async note(docId: string, kind: string, data: Record<string, unknown>) {
    try {
      await appendLog(this.store, docId, { kind, data, at: this.now() });
    } catch (error) {
      if (!(error instanceof LogConflict)) throw error;
      await appendLog(this.store, docId, { kind, data, at: this.now() });
    }
  }
}

/** Works out where a document stands from its log, oldest line first. */
export function fold(docId: string, lines: LogLine[]): DocState {
  const check = checkLog(lines);
  if (!check.ok) throw new Error(`The log of ${docId} is broken at line ${check.seq}: ${check.problem}`);
  let state: Omit<DocState, "head"> | undefined;
  for (const line of lines) {
    const d = line.data;
    if (line.kind === "sent") {
      state = { docId, status: "open", rev: 1, draft: d.draft as string, lastN: 0, codes: 0, nodes: [] };
      state.nodes.push({ kind: "sent", seq: line.seq, at: line.at, rev: 1, ...(d.note ? { note: d.note as string } : {}) });
      continue;
    }
    if (!state) throw new Error(`The log of ${docId} does not start with "sent"`);
    switch (line.kind) {
      case "revised":
        state.rev = d.rev as number;
        state.draft = d.draft as string;
        state.status = "open";
        state.version = undefined;
        state.codes = 0;
        state.nodes.push({ kind: "revised", seq: line.seq, at: line.at, rev: state.rev, note: d.note as string });
        break;
      case "frozen":
        state.lastN = d.n as number;
        state.version = { n: d.n as number, fingerprint: d.fingerprint as string, pdf: d.pdf as string, rev: d.rev as number };
        state.status = "frozen";
        state.codes = 0;
        break;
      case "code.sent":
        state.codes += 1;
        break;
      case "signed":
        state.status = "signed";
        state.signed = { n: d.n as number, fingerprint: d.fingerprint as string, sealed: d.sealed as string, at: line.at };
        state.nodes.push({ kind: "signed", seq: line.seq, at: line.at, n: d.n as number, sealed: d.sealed as string });
        break;
      // "code.wrong", "code.unsent" and kinds from later slices don't move the
      // state. A code that failed to send still counts toward the limit.
    }
  }
  return { ...state!, head: lines.at(-1)! };
}

/** The sentence the signer agrees to, written by the server, not the page. */
export function consent(frozen: Frozen): string {
  const total = money(frozen.totalCents, frozen.currency);
  const named = frozen.currency === "CAD" || frozen.currency === "USD" ? `${total} ${frozen.currency}` : total;
  return `I agree to ${frozen.title}, version ${frozen.n}, for a total of ${named}, and to sign it electronically.`;
}

function picked<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof PickError) throw new YesdocError("bad_pick", error.message);
    throw error;
  }
}

/** Checks a draft's shape, so a bad draft is refused when it is sent, not
 * when the signer taps Sign. */
export function checkDraft(draft: Draft): Draft {
  const bad = (message: string): never => {
    throw new YesdocError("bad_draft", message);
  };
  const text = (value: unknown, name: string, max = 2000) => {
    if (typeof value !== "string" || !value.trim() || value.length > max) bad(`${name} must be text, 1 to ${max} characters`);
  };
  const party = (value: unknown, name: string) => {
    if (!value || typeof value !== "object") bad(`${name} is needed`);
    text((value as { name?: unknown }).name, `${name}.name`, 200);
  };
  if (!draft || typeof draft !== "object") bad("A draft is an object");
  text(draft.title, "title", 200);
  party(draft.from, "from");
  party(draft.to, "to");
  if (typeof draft.date !== "string" || !DATE.test(draft.date)) bad("date must be YYYY-MM-DD");
  if (typeof draft.currency !== "string" || !/^[A-Z]{3}$/.test(draft.currency)) bad("currency must be a three-letter code, such as CAD");
  if (!Array.isArray(draft.items) || draft.items.length === 0 || draft.items.length > 200) bad("items must hold 1 to 200 lines");
  if (new Set(draft.items.map((i) => i?.id)).size !== draft.items.length) bad("Each line needs its own id");
  for (const item of draft.items) {
    text(item?.id, "items[].id", 64);
    text(item?.text, `items.${item.id}.text`);
  }
  if (!Array.isArray(draft.signers) || draft.signers.length !== 1) bad("Set exactly one signer. Several signers come in a later slice.");
  for (const signer of draft.signers) {
    text(signer?.name, "signers[].name", 200);
    if (typeof signer.email !== "string" || !EMAIL.test(signer.email)) bad(`signers.${signer.id}.email must be an email address`);
  }
  try {
    // Checks the lines, groups and numbers the same way signing will.
    canonical(draft);
    freeze(draft, {}, 1);
  } catch (error) {
    bad((error as Error).message);
  }
  return draft;
}
