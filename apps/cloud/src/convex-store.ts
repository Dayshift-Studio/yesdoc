// What yesdoc keeps, kept in Convex: the core's `Store` and the demo host's
// three lists, each a thin call to a function in ../convex/store.ts. The
// atomic steps are single Convex mutations, which run as transactions.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import { anyApi, type FunctionReference } from "convex/server";

import {
  canonical,
  nextLine,
  LogConflict,
  VersionConflict,
  type Challenge,
  type ConsumeResult,
  type DocInput,
  type EventRecord,
  type LogLine,
  type SealRecord,
  type Store,
  type StoredVersion,
} from "@yesdoc/core";
import { OWNER, type Account, type Accounts } from "@yesdoc/demo/src/accounts.ts";
import type { Delivery } from "@yesdoc/demo/src/delivery.ts";
import type { PayReminders } from "@yesdoc/demo/src/pay-reminders.ts";
import type { Reminders } from "@yesdoc/demo/src/reminders.ts";
import { documentPages, type DocPage, type DocIndex, type DueRows } from "@yesdoc/demo/src/docs.ts";
import type { OAuthClient, OAuthCode, OAuthGrant, OAuthStore, OAuthToken } from "@yesdoc/demo/src/oauth.ts";
import type { Proposal, Proposals } from "@yesdoc/demo/src/proposals.ts";
import type { Draft, Drafts } from "@yesdoc/demo/src/drafts.ts";
import type { UsualPref, UsualPrefs } from "@yesdoc/demo/src/usuals.ts";
import type { Screen, Screens } from "@yesdoc/demo/src/screens.ts";
import type { AgentDesk, DeskAsk } from "@yesdoc/demo/src/desk.ts";
import type { EventSub, EventSubs } from "@yesdoc/demo/src/events.ts";
import type { BrandChoice, Brands } from "@yesdoc/demo/src/brands.ts";
import type { NoteSet, ReaderNotes } from "@yesdoc/demo/src/notes.ts";
import type { PlainRead, PlainReads } from "@yesdoc/demo/src/plain-read.ts";
import type { WaitingSend, WaitingSends } from "@yesdoc/demo/src/sends.ts";

/** How Convex is reached: `ConvexHttpClient` from "convex/browser" fits, and so does convex-test in the tests. */
export type ConvexCalls = {
  query(fn: FunctionReference<"query">, args: Record<string, unknown>): Promise<unknown>;
  mutation(fn: FunctionReference<"mutation">, args: Record<string, unknown>): Promise<unknown>;
  /** Optional: Convex tells as soon as a query's answer changes (`ConvexClient.onUpdate`). Returns a way to stop. */
  onUpdate?(fn: FunctionReference<"query">, args: Record<string, unknown>, then: (value: unknown) => void, failed: (error: Error) => void): () => void;
};

/** How often a waiting live page looks at its draft's revision directly: always when Convex can't tell
 * us of changes, and as a backstop when it can, in case its socket dropped while the function slept. */
const LOOK_EVERY = { told: 2000, untold: 700 };

const fns = anyApi.store!;
/** Under Convex's 1 MiB a document, with room to spare. */
const PIECE = 512 * 1024;

/** Convex has no `undefined`: an absent optional field is left out. */
const lean = <T extends Record<string, unknown>>(row: T): T => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as T;

/** What one request has read already. A page reads a document's log several
 * times while it is drawn; each read past the first is free. A write to a
 * document drops what was read of it. */
const reads = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/** Runs `fn` as one request: reads of the same thing inside it go to Convex once. */
export function oneRequest<T>(fn: () => T): T {
  return reads.run(new Map(), fn);
}

/** Blobs and frozen versions never change once stored, so a warm function keeps
 * the ones it read lately, up to a budget. Nothing is kept only here. */
class Lately<V> {
  private readonly kept = new Map<string, { value: V; size: number }>();
  private used = 0;
  private readonly budget: number;
  constructor(budget: number) {
    this.budget = budget;
  }
  get(key: string) {
    const found = this.kept.get(key);
    if (!found) return undefined;
    this.kept.delete(key);
    this.kept.set(key, found);
    return found.value;
  }
  set(key: string, value: V, size: number) {
    if (size > this.budget / 4) return;
    const had = this.kept.get(key);
    if (had) {
      this.used -= had.size;
      this.kept.delete(key);
    }
    this.kept.set(key, { value, size });
    this.used += size;
    for (const [old, { size: oldSize }] of this.kept) {
      if (this.used <= this.budget) break;
      this.kept.delete(old);
      this.used -= oldSize;
    }
  }
}

export class ConvexStore implements Store {
  private readonly convex: ConvexCalls;
  private readonly key: string;
  private readonly blobs = new Lately<Uint8Array>(32 * 1024 * 1024);
  private readonly versions = new Lately<StoredVersion>(8 * 1024 * 1024);

  private readonly pdfStorage: boolean;
  /** The storage setting changes only new writes. Reads always support both formats. */
  constructor(convex: ConvexCalls, key: string, options: { pdfStorage?: boolean } = {}) {
    if (key.length < 24) throw new Error("The store key is too short to keep anyone out. Use 24 characters or more.");
    this.convex = convex;
    this.key = key;
    this.pdfStorage = !!options.pdfStorage;
  }

  private ask<T>(name: string, args: Record<string, unknown> = {}) {
    return this.convex.query(fns[name] as FunctionReference<"query">, { key: this.key, ...args }) as Promise<T>;
  }
  /** Read once per request: the same `key` read again in the same request is answered from the first read. */
  private once<T>(key: string, read: () => Promise<T>): Promise<T> {
    const memo = reads.getStore();
    if (!memo) return read();
    let found = memo.get(key) as Promise<T> | undefined;
    if (!found) {
      found = read();
      memo.set(key, found);
      found.catch(() => memo.delete(key));
    }
    return found;
  }
  private forget(docId: string) {
    reads.getStore()?.delete(`log:${docId}`);
  }
  private tell<T>(name: string, args: Record<string, unknown> = {}) {
    return this.convex.mutation(fns[name] as FunctionReference<"mutation">, { key: this.key, ...args }) as Promise<T>;
  }

  usage() {
    return this.ask<import("@yesdoc/demo/src/usage.ts").Activity>("usage");
  }

  reserveSeal(start: string, limit: number | null, revision: { docId: string; head: string }) {
    return this.tell<{ id: string; attempted: number } | "changed" | null>("reserveSeal", { start, limit, ...revision });
  }
  async finishSeal(id: string, success: boolean) {
    await this.tell("finishSeal", { id, success });
  }
  sealTerm(start: string) {
    return this.ask<{ attempted: number; returned: number; errors: number }>("sealTerm", { start });
  }

  async putVersion(version: StoredVersion) {
    const { docId, n, bytes, fingerprint } = version;
    if ((await this.tell<string>("putVersion", { docId, n, bytes, fingerprint })) === "conflict") throw new VersionConflict(docId, n);
  }

  async getVersion(docId: string, n: number) {
    const key = `${docId}/${n}`;
    const kept = this.versions.get(key);
    if (kept) return { ...kept };
    const found = (await this.ask<StoredVersion | null>("getVersion", { docId, n })) ?? undefined;
    if (found) this.versions.set(key, { ...found }, found.bytes.length);
    return found;
  }

  async appendEvent(docId: string, line: LogLine, expectedHead: string) {
    if (line.docId !== docId) throw new Error(`Line belongs to ${line.docId}, not ${docId}`);
    if (line.prev !== expectedHead) throw new Error("A line's prev must be the expected head");
    await this.append(line);
  }

  commitEvent(line: LogLine, record: EventRecord) {
    return this.append(line, record);
  }

  private async append(line: LogLine, record?: EventRecord) {
    this.forget(line.docId);
    try {
      return await this.appendOnce(line, record);
    } finally {
      this.forget(line.docId);
    }
  }

  private async appendOnce(line: LogLine, record?: EventRecord) {
    const said = await this.tell<{ ok: true } | { ok: false; actual?: string; wantSeq?: number; versionConflict?: number; challengeChanged?: boolean }>("appendEvent", {
      line: { ...line, data: canonical(line.data) }, expectedHead: line.prev, ...(record ? { record } : {}),
    });
    if (said.ok) return true;
    if (said.challengeChanged) return false;
    if (said.versionConflict !== undefined) throw new VersionConflict(line.docId, said.versionConflict);
    if (said.actual !== undefined) throw new LogConflict(line.docId, line.prev, said.actual);
    throw new Error(`Line ${line.seq} of ${line.docId} should be ${said.wantSeq}`);
  }

  async readLog(docId: string, options?: { fresh?: boolean }) {
    if (options?.fresh) this.forget(docId);
    return (await this.once(`log:${docId}`, () => this.ask<StoredLine[]>("readLog", { docId }))).map(toLine);
  }

  async logHead(docId: string) {
    // When this request has the whole log already, its last line is the head.
    const memo = reads.getStore()?.get(`log:${docId}`) as Promise<StoredLine[]> | undefined;
    if (memo) {
      const lines = await memo.catch(() => undefined);
      if (lines) return lines.length ? toLine(lines[lines.length - 1]!) : undefined;
    }
    const row = await this.ask<StoredLine | null>("logHead", { docId });
    return row ? toLine(row) : undefined;
  }

  async putBlob(input: Uint8Array) {
    // Buffer.slice() aliases its source. Retain our own bytes across async writes and warm reads.
    const bytes = new Uint8Array(input);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const toFile = this.pdfStorage && Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).includes("%PDF-");
    const parts = Math.max(1, Math.ceil(bytes.length / PIECE));
    // The last piece goes first, so a blob whose piece 0 is there is whole.
    for (let part = parts - 1; part >= 0; part--) {
      const piece = bytes.buffer.slice(part * PIECE, (part + 1) * PIECE);
      await this.tell("putBlobPart", { sha256, part, parts, bytes: piece, ...(toFile ? { toFile } : {}) });
    }
    this.blobs.set(sha256, bytes, bytes.length);
    return sha256;
  }

  async getBlob(sha256: string) {
    const kept = this.blobs.get(sha256);
    if (kept) return kept.slice();
    const whole = await this.once(`blob:${sha256}`, () => this.readBlob(sha256));
    if (!whole) return undefined;
    this.blobs.set(sha256, whole, whole.length);
    return whole.slice();
  }

  private async readBlob(sha256: string) {
    type Piece = { parts: number; bytes: ArrayBuffer };
    const entry = await this.ask<Piece | { parts: number; file: true } | null>("getBlobPart", { sha256, part: 0 });
    if (!entry) return undefined;
    const read = (part: number) => this.tell<Piece | null>("readBlobPart", { sha256, part });
    const first = "file" in entry ? await read(0) : entry;
    if (!first || !Number.isSafeInteger(first.parts) || first.parts < 1 || first.parts !== entry.parts)
      throw new Error("Blob has an invalid first piece");
    const pieces = [new Uint8Array(first.bytes)];
    for (let part = 1; part < first.parts; part++) {
      const next = await read(part);
      if (!next || next.parts !== first.parts) throw new Error(`Blob ${sha256} is missing piece ${part} of ${first.parts}`);
      pieces.push(new Uint8Array(next.bytes));
    }
    const whole = new Uint8Array(pieces.reduce((size, piece) => size + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    if (createHash("sha256").update(whole).digest("hex") !== sha256) throw new Error(`Blob ${sha256} does not match its hash`);
    return whole;
  }

  async createChallenge(c: Omit<Challenge, "tries">) {
    if (!Number.isSafeInteger(c.maxTries) || c.maxTries < 1) throw new Error("A code needs at least one try");
    const { id, docId, n, fingerprint, to, codeHash, expiresAt, maxTries } = c;
    if (!(await this.tell<boolean>("createChallenge", { challenge: { id, docId, n, fingerprint, to, codeHash, expiresAt, maxTries } })))
      throw new Error(`Challenge ${id} already exists`);
  }

  consumeChallenge(id: string, codeHash: string, now: number, deferUse = false) {
    return this.tell<ConsumeResult>("consumeChallenge", { id, codeHash, now, ...(deferUse ? { deferUse } : {}) });
  }

  async recordSeal(seal: SealRecord) {
    const { sha256, docId, n, sealedAt } = seal;
    if (!(await this.tell<boolean>("recordSeal", { sha256, docId, n, sealedAt }))) throw new Error(`Seal ${sha256} is already recorded`);
  }

  async findSealByHash(sha256: string) {
    return (await this.ask<SealRecord | null>("findSealByHash", { sha256 })) ?? undefined;
  }

  // The demo host's own lists, on the same deployment.

  docIndex(): DocIndex {
    const kept = (row?: { dueAt: string }) => row && { dueAt: row.dueAt, row: JSON.stringify(row) };
    const dueRows = <Row extends { dueAt: string }>(kind: string): DueRows<Row> => ({
      get: async docId => {
        const row = await this.ask<string | null>("getDueRow", { kind, docId });
        return row ? JSON.parse(row) : undefined;
      },
      set: async (docId, row) => void await this.tell("setDueRow", lean({ kind, docId, next: kept(row) })),
      claim: async (at, until, limit) => (await this.tell<{ docId: string; row: string }[]>("claimDueRows", { kind, at, until, limit }))
        .map(({ docId, row }) => ({ docId, row: JSON.parse(row) })),
      settle: (docId, claimed, next) => this.tell<boolean>("settleDueRow", lean({ kind, docId, claimed: JSON.stringify(claimed), next: kept(next) })),
    });
    return {
      payReminders: {
        get: async docId => {
          const row = await this.ask<string | null>("getPayReminders", { docId });
          return row ? JSON.parse(row) : undefined;
        },
        set: async (docId, row) => void await this.tell("setPayReminders", lean({ docId, next: kept(row) })),
        claim: async (at, until, limit) => (await this.tell<{ docId: string; row: string }[]>("claimPayReminders", { at, until, limit }))
          .map(({ docId, row }) => ({ docId, row: JSON.parse(row) })),
        settle: (docId, claimed, next) => this.tell<boolean>("settlePayReminders", lean({ docId, claimed: JSON.stringify(claimed), next: kept(next) })),
      },
      unsigned: dueRows("unsigned"),
      termDates: dueRows("term-dates"),
      weekly: dueRows("weekly"),
      resolveHook: (owner, eventId) => this.ask<{ docId: string; ask?: number } | null>("resolveHook", { owner, eventId }),
      founderActivity: (owner, since, until) => this.ask<import("@yesdoc/demo/src/delivery.ts").FounderActivity>("founderActivity", { owner, since, until }),
      delivery: async docId => (await this.ask<Delivery | null>("getDelivery", { docId })) ?? undefined,
      recordDelivery: async (docId, event) => void await this.tell("recordDelivery", { docId, event }),
      reserveReminder: (docId, attempt) => this.tell<boolean>("reserveSigningReminder", { docId, attempt }),
      reminders: async docId => (await this.ask<Reminders | null>("getReminders", { docId })) ?? undefined,
      setReminders: async (docId, row) => void await this.tell("setReminders", lean({ docId, row })),
      claimReminders: (at, until, limit) => this.tell<{ docId: string; reminders: Reminders }[]>("claimReminders", { at, until, limit }),
      settleReminders: async (docId, claimed, next) => void await this.tell("settleReminders", lean({ docId, claimed, next })),
      add: async (docId, at, owner = OWNER) => void (await this.tell("addDoc", { docId, createdAt: at, owner })),
      list: (limit, owner) => this.ask<string[]>("listDocs", lean({ limit, owner })),
      page: documentPages(input => this.ask<DocPage>("pageDocs", lean(input))),
      ownerOf: async (docId) => (await this.ask<string | null>("ownerOfDoc", { docId })) ?? undefined,
      countSince: (owner, since, most) => this.ask<number>("countDocsSince", { owner, since, most }),
    };
  }

  accounts(): Accounts {
    return {
      recentVerified: limit => this.ask<Account[]>("recentAccounts", { limit }),
      get: async (id) => (await this.ask<Account | null>("getAccount", { id })) ?? undefined,
      ensure: ({ id, email, createdAt }) => this.tell<Account>("ensureAccount", { fresh: { id, email, createdAt } }),
      mergeGuest: (guest, into) => this.tell<boolean>("mergeGuest", { guest, into }),
      putLink: async ({ hash, email, createdAt, expiresAt, code }) => void (await this.tell("putSignInLink", { link: lean({ hash, email, createdAt, expiresAt, code }) })),
      peekLink: async (hash, now) => (await this.ask<string | null>("peekSignInLink", { hash, now })) ?? undefined,
      useLink: async (hash, now) => (await this.tell<string | null>("useSignInLink", { hash, now })) ?? undefined,
      useCode: (email, code, now) => this.tell<boolean>("useSignInCode", { email, code, now }),
      countLinksSince: (since, email) => this.ask<number>("countSignInLinks", lean({ since, email })),
    };
  }

  proposals(): Proposals {
    // The owner is kept beside the proposal to list by, and is not part of what is read back unless it was given.
    // Store the mail result once, separately from the public agreement log. A
    // revision or reminder may later change the document's current delivery record.
    const receiptKey = (id: string) => "host:invitation:" + createHash("sha256").update(id).digest("hex");
    type Kept = Omit<Proposal, "input" | "owner" | "mailed"> & { input: string; owner: string; };
    const read = (row: Kept | null): Proposal | undefined => {
      if (!row) return undefined;
      const { owner, ...rest } = row;
      return { ...rest, input: JSON.parse(row.input) as DocInput, ...(owner === OWNER ? {} : { owner }) };
    };
    return {
      add: async ({ mailed: _receipt, ...proposal }) => void (await this.tell("addProposal", { proposal: lean({ ...proposal, owner: proposal.owner ?? OWNER, input: JSON.stringify(proposal.input) }) })),
      get: async (id) => {
        const proposal = read(await this.ask<Kept | null>("getProposal", { id }));
        if (proposal?.status === "sent" && proposal.sentDocId) {
          const receipt = await this.logHead(receiptKey(id));
          if (typeof receipt?.data.mailed === "boolean") proposal.mailed = receipt.data.mailed;
        }
        return proposal;
      },
      waiting: async (limit, owner) => (await this.ask<Kept[]>("waitingProposals", { limit, owner })).map((row) => read(row)!),
      reserveSend: async (id, docId) => (await this.tell<string | null>("reserveProposalSend", { id, docId })) ?? undefined,
      recordInvitation: async (id, docId, mailed) => {
        const proposal = await this.ask<Kept | null>("getProposal", { id });
        if (proposal?.status !== "sent" || proposal.sentDocId !== docId) return;
        const key = receiptKey(id);
        const line = nextLine(key, undefined, { kind: "invitation.recorded", data: { mailed } });
        try {
          await this.appendEvent(key, line, line.prev);
        } catch (error) {
          // Appending only at genesis makes concurrent or repeated writes first-wins.
          if (!(error instanceof LogConflict)) throw error;
        }
      },
      settle: (id, status, sentDocId) => this.tell<boolean>("settleProposal", lean({ id, status, sentDocId })),
      reown: async (from, to) => void (await this.tell("reownProposals", { from, to })),
    };
  }

  drafts(): Drafts {
    return {
      get: async (id) => {
        const body = await this.ask<string | null>("getDraft", { id });
        return body ? (JSON.parse(body) as Draft) : undefined;
      },
      add: async (draft) => void (await this.tell("addDraft", { draft: { id: draft.id, owner: draft.owner, rev: draft.rev, createdAt: draft.at, body: JSON.stringify(draft) } })),
      save: async (rev, next) => next.rev === rev + 1 && (await this.tell<boolean>("saveDraft", { id: next.id, rev, body: JSON.stringify(next) })),
      tried: async (id, answers, at) => void (await this.tell("triedOnDraft", { id, answers: JSON.stringify(answers), at })),
      countSince: (owner, since) => this.ask<number>("countDrafts", { owner, since }),
      recent: async (owner, limit) => (await this.ask<string[]>("listDrafts", { owner, limit })).map((body) => JSON.parse(body) as Draft),
      reown: async (from, to) => void (await this.tell("reownDrafts", { from, to })),
      rev: async (id) => (await this.ask<number | null>("draftRev", { id })) ?? undefined,
      waitForRev: (id, since, ms, signal) =>
        new Promise<number | undefined>((done) => {
          const stops: (() => void)[] = [];
          let over = false;
          const finish = (rev: number | undefined) => {
            if (over) return;
            over = true;
            for (const stop of stops) stop();
            done(rev);
          };
          const seen = (rev: unknown) => {
            if (rev === null) finish(undefined);
            else if (typeof rev === "number" && rev !== since) finish(rev);
          };
          const look = () => void this.ask<number | null>("draftRev", { id }).then(seen, () => {});
          if (this.convex.onUpdate) {
            try {
              stops.push(this.convex.onUpdate(fns.draftRev as FunctionReference<"query">, { key: this.key, id }, seen, () => {}));
            } catch {
              // No socket: looking directly still answers.
            }
          }
          look();
          const every = setInterval(look, this.convex.onUpdate ? LOOK_EVERY.told : LOOK_EVERY.untold);
          const end = setTimeout(() => finish(since), ms);
          stops.push(() => clearInterval(every), () => clearTimeout(end));
          if (signal?.aborted) finish(since);
          signal?.addEventListener("abort", () => finish(since), { once: true });
        }),
    };
  }

  brands(): Brands {
    return {
      get: async (owner) => (await this.ask<BrandChoice | null>("getBrand", { owner })) ?? undefined,
      set: async (owner, brand, at) => void (await this.tell("setBrand", lean({ owner, brand, at }))),
    };
  }

  usualPrefs(): UsualPrefs {
    return {
      list: async (owner) => (await this.ask<string[]>("listUsualPrefs", { owner })).map((body) => JSON.parse(body) as UsualPref),
      set: async (owner, pref) => void (await this.tell("setUsualPref", { owner, usual: pref.key, body: JSON.stringify(pref) })),
    };
  }

  screens(): Screens {
    return {
      open: (screen, since) => this.tell<boolean>("openScreen", { token: screen.token, code: screen.code, createdAt: screen.at, since }),
      point: (code, since, draftId, owner) => this.tell<boolean>("pointScreen", { code, since, draftId, owner }),
      get: async (token) => (await this.ask<Screen | null>("getScreen", { token })) ?? undefined,
      tally: (token, max) => this.tell<boolean>("tallyScreen", { token, max }),
      reown: async (from, to) => void (await this.tell("reownScreens", { from, to })),
    };
  }

  oauth(): OAuthStore {
    return {
      addClient: async ({ id, name, redirectUris, createdAt }) => void (await this.tell("addOAuthClient", { client: { id, name, redirectUris, createdAt } })),
      client: async (id) => (await this.ask<OAuthClient | null>("getOAuthClient", { id })) ?? undefined,
      countClientsSince: (since) => this.ask<number>("countOAuthClients", { since }),
      putCode: async ({ hash, clientId, account, redirectUri, challenge, resource, expiresAt }) =>
        void (await this.tell("putOAuthCode", { code: lean({ hash, clientId, account, redirectUri, challenge, resource, expiresAt }) })),
      useCode: async (hash, now) => (await this.tell<OAuthCode | null>("useOAuthCode", { hash, now })) ?? undefined,
      putToken: async ({ hash, kind, clientId, account, grant, createdAt, expiresAt }) =>
        void (await this.tell("putOAuthToken", { token: { hash, kind, clientId, account, grant, createdAt, expiresAt } })),
      access: async (hash, now) => (await this.ask<OAuthToken | null>("getOAuthAccess", { hash, now })) ?? undefined,
      useRefresh: async (hash, now) => (await this.tell<OAuthToken | null>("useOAuthRefresh", { hash, now })) ?? undefined,
      grants: (account, now) => this.ask<OAuthGrant[]>("listOAuthGrants", { account, now }),
      endGrant: async (account, grant) => void (await this.tell("endOAuthGrant", { account, grant })),
    };
  }

  /** Assistants that asked to be woken. Convex posts to them itself (convex/events.ts). */
  eventSubs(): EventSubs {
    return {
      get: async (id) => (await this.ask<EventSub | null>("getEventSub", { id })) ?? undefined,
      keep: (sub, now, most) => this.tell<boolean>("keepEventSub", { sub, now, most }),
      drop: async (owner, id) => void (await this.tell("dropEventSub", { owner, id })),
      check: (owner, at, since, most) => this.tell<boolean>("checkEventSub", { owner, at, since, most }),
    };
  }

  waitingSends(): WaitingSends {
    return {
      add: async ({ docId: _docId, mailed: _mailed, mailUntil: _until, ...send }) => void (await this.tell("addWaitingSend", { send })),
      byStatus: async (hash) => (await this.ask<WaitingSend | null>("waitingSendByStatus", { hash })) ?? undefined,
      byConfirm: async (hash) => (await this.ask<WaitingSend | null>("waitingSendByConfirm", { hash })) ?? undefined,
      sent: (hash, docId) => this.tell<boolean>("claimWaitingSend", { hash, docId }),
      claimMail: (hash, now, until) => this.tell<boolean>("claimWaitingSendMail", { hash, now, until }),
      recordMail: async (hash, until, mailed) => void (await this.tell("recordWaitingSendMail", { hash, until, mailed })),
      countSince: (since, senderEmail) => this.ask<number>("countWaitingSends", lean({ since, senderEmail })),
      clear: async (before) => void (await this.tell("clearWaitingSends", { before })),
    };
  }

  plainReads(): PlainReads {
    const parse = (body: string | null) => (body ? (JSON.parse(body) as PlainRead) : undefined);
    return {
      get: async (key) => parse(await this.ask<string | null>("getPlainRead", { readKey: key })),
      keep: async (read) => parse(await this.tell<string>("keepPlainRead", { readKey: read.key, body: JSON.stringify(read) }))!,
    };
  }

  desk(): AgentDesk {
    return {
      sent: async (email, docId, at) => void (await this.tell("deskPut", { email, kind: "sent", ref: docId, at, body: JSON.stringify({ docId, at }), replace: false })),
      inbox: async (email, limit) => (await this.ask<string[]>("deskList", { email, kind: "sent", newest: limit })).map((body) => JSON.parse(body) as { docId: string; at: string }).reverse(),
      told: async (email, docId, at) => void (await this.tell("deskPut", { email, kind: "told", ref: docId, at, body: JSON.stringify({ docId, at }), replace: true })),
      news: async (email, limit) => (await this.ask<string[]>("deskList", { email, kind: "told", newest: limit })).map((body) => JSON.parse(body) as { docId: string; at: string }).reverse(),
      ask: (one, cap) => this.tell<boolean>("deskAsk", { email: one.email, ref: one.id, at: one.askedAt, body: JSON.stringify(one), since: cap.since, most: cap.most }),
      asks: async (email, docId) => (await this.ask<string[]>("deskList", { email, kind: "ask", newest: 500 })).map((body) => JSON.parse(body) as DeskAsk).filter((one) => !docId || one.docId === docId),
      answer: async (email, id, answer) => {
        const body = await this.ask<string | null>("deskGet", { email, kind: "ask", ref: id });
        if (!body) return false;
        return this.tell<boolean>("deskPatch", { email, kind: "ask", ref: id, body: JSON.stringify({ ...(JSON.parse(body) as DeskAsk), answer }) });
      },
      checked: async (email, by, at) => void (await this.tell("deskPut", { email, kind: "seen", ref: "", at, body: JSON.stringify({ by, at }), replace: true })),
      lastChecked: async (email) => {
        const body = await this.ask<string | null>("deskGet", { email, kind: "seen", ref: "" });
        return body ? (JSON.parse(body) as { by: string; at: string }) : undefined;
      },
    };
  }

  readerNotes(): ReaderNotes {
    const get = async (keyHash: string) => {
      const body = await this.ask<string | null>("getReaderNotes", { keyHash });
      return body ? (JSON.parse(body) as NoteSet) : undefined;
    };
    return {
      start: (set, cap) => this.tell<boolean>("startReaderNotes", { keyHash: set.keyHash, docId: set.docId, createdAt: set.createdAt, body: JSON.stringify(set), since: cap.since, most: cap.most }),
      get,
      leave: async (keyHash, left) => {
        const set = await get(keyHash);
        if (!set) return false;
        const body: NoteSet = { keyHash, docId: set.docId, createdAt: set.createdAt, ...left };
        return this.tell<boolean>("leaveReaderNotes", { keyHash, body: JSON.stringify(body) });
      },
      forget: async (keyHash) => void (await this.tell("forgetReaderNotes", { keyHash })),
    };
  }
}

type StoredLine = Omit<LogLine, "data"> & { data: string };

function toLine(row: StoredLine): LogLine {
  return { ...row, data: JSON.parse(row.data) as Record<string, unknown> };
}
