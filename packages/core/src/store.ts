// What yesdoc keeps, behind one small interface so a host can use its own
// database. The SQLite reference store is in store-sqlite.ts.
//
// Two calls must be atomic, whatever the backing store: appendEvent (the log
// head can only move from the head the caller saw) and consumeChallenge (a
// code is counted and used in one step, so two tries can never both pass).

/** A frozen version: never changed once stored. */
export type StoredVersion = {
  docId: string;
  n: number;
  /** The canonical JSON of the frozen version (see canonical.ts). */
  bytes: string;
  fingerprint: string;
};

/** One line of a document's hash-chained log (see log.ts). */
export type LogLine = {
  docId: string;
  /** 1 for the first line, then one more each line. */
  seq: number;
  /** ISO 8601 time, UTC. */
  at: string;
  kind: string;
  data: Record<string, unknown>;
  /** The hash of the line before, or GENESIS for the first line. */
  prev: string;
  /** SHA-256 of the canonical line without this field. */
  hash: string;
};

/** A one-time code waiting to be used. The store only sees its hash. */
export type Challenge = {
  id: string;
  docId: string;
  /** The version the code is tied to. */
  n: number;
  fingerprint: string;
  /** Where the code was sent. */
  to: string;
  codeHash: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  /** Wrong tries allowed before the code is locked. */
  maxTries: number;
  /** Wrong tries so far. */
  tries: number;
};

export type ConsumeResult =
  | { ok: true; challenge: Challenge }
  | { ok: false; reason: "missing" | "expired" | "used" | "locked" }
  | { ok: false; reason: "wrong"; triesLeft: number };

/** A sealed PDF the check page can find by its hash. */
export type SealRecord = {
  sha256: string;
  docId: string;
  n: number;
  /** ISO 8601 time, UTC. */
  sealedAt: string;
  /** For hosts tracking use of the separate final seal key. Not part of the public log. */
  final?: boolean;
};

/** The durable record that must become visible with its audit event. */
export type EventRecord = { version: StoredVersion } | { seal: SealRecord; consume?: Pick<Challenge, "id" | "codeHash"> };

export interface Store {
  /** Stores a frozen version. Storing the same version again is a no-op;
   * storing different bytes under the same number throws VersionConflict. */
  putVersion(version: StoredVersion): Promise<void>;
  getVersion(docId: string, n: number): Promise<StoredVersion | undefined>;

  /** Adds `line` only if the document's log head is still `expectedHead`
   * (GENESIS for an empty log). Throws LogConflict otherwise. Atomic. */
  appendEvent(docId: string, line: LogLine, expectedHead: string): Promise<void>;
  /** Commits the line (only on line.prev) and its record in one transaction.
   * For a signature, consume identifies a previously checked code. If it is
   * no longer usable, returns false without changing the log or the seal.
   * Stores providing this method must support deferUse in consumeChallenge. */
  commitEvent?(line: LogLine, record: EventRecord): Promise<boolean>;
  /** The whole log of a document, oldest first. */
  readLog(docId: string): Promise<LogLine[]>;
  /** The newest line, or undefined for an empty log. Before an external
   * action, fresh bypasses request caches and invalidates stale log reads. */
  logHead(docId: string, options?: { fresh?: boolean }): Promise<LogLine | undefined>;

  /** Stores bytes under their SHA-256 (hex) and returns it. */
  putBlob(bytes: Uint8Array): Promise<string>;
  getBlob(sha256: string): Promise<Uint8Array | undefined>;

  /** Stores a new code. Throws if the id is taken. */
  createChallenge(challenge: Omit<Challenge, "tries">): Promise<void>;
  /** Counts wrong tries and consumes a correct code atomically. With deferUse,
   * leave a correct code available until the signature's commitEvent. */
  consumeChallenge(id: string, codeHash: string, now: number, deferUse?: boolean): Promise<ConsumeResult>;

  recordSeal(seal: SealRecord): Promise<void>;
  findSealByHash(sha256: string): Promise<SealRecord | undefined>;
}

/** The `prev` of a log's first line, and the head of an empty log. */
export const GENESIS = "0".repeat(64);

export class LogConflict extends Error {
  constructor(docId: string, expected: string, actual: string) {
    super(`The log of ${docId} moved: expected head ${expected}, found ${actual}`);
    this.name = "LogConflict";
  }
}

export class VersionConflict extends Error {
  constructor(docId: string, n: number) {
    super(`Version ${n} of ${docId} is already stored with other content`);
    this.name = "VersionConflict";
  }
}
