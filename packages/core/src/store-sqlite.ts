// The reference store, on SQLite through node:sqlite. Each atomic call runs in
// a BEGIN IMMEDIATE transaction, so it holds even when several processes
// share the same database file.

import { createHash, timingSafeEqual } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { canonical } from "./canonical.ts";
import {
  GENESIS,
  LogConflict,
  VersionConflict,
  type Challenge,
  type ConsumeResult,
  type EventRecord,
  type LogLine,
  type SealRecord,
  type Store,
  type StoredVersion,
} from "./store.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS versions (
  doc_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  bytes TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (doc_id, n)
) STRICT;
CREATE TABLE IF NOT EXISTS log (
  doc_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (doc_id, seq),
  UNIQUE (doc_id, prev)
) STRICT;
CREATE TABLE IF NOT EXISTS blobs (
  sha256 TEXT PRIMARY KEY,
  bytes BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  sent_to TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  max_tries INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS seals (
  sha256 TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  sealed_at TEXT NOT NULL
) STRICT;
`;

type Row = Record<string, SQLInputValue>;

export class SqliteStore implements Store {
  readonly db: DatabaseSync;

  /** `path` is a file, or ":memory:" for a store that lasts as long as this object. */
  constructor(path: string, { readOnly = false } = {}) {
    this.db = new DatabaseSync(path, { timeout: 5000, readOnly });
    if (readOnly) return;
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  /** Runs `work` in one write transaction. */
  private atomic<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async putVersion(version: StoredVersion) {
    this.atomic(() => this.insertVersion(version));
  }

  private insertVersion(version: StoredVersion) {
    const found = this.db
      .prepare("SELECT bytes, fingerprint FROM versions WHERE doc_id = ? AND n = ?")
      .get(version.docId, version.n) as Row | undefined;
    if (found) {
      if (found.bytes !== version.bytes || found.fingerprint !== version.fingerprint)
        throw new VersionConflict(version.docId, version.n);
      return;
    }
    this.db
      .prepare("INSERT INTO versions (doc_id, n, bytes, fingerprint) VALUES (?, ?, ?, ?)")
      .run(version.docId, version.n, version.bytes, version.fingerprint);
  }

  async getVersion(docId: string, n: number): Promise<StoredVersion | undefined> {
    const row = this.db
      .prepare("SELECT bytes, fingerprint FROM versions WHERE doc_id = ? AND n = ?")
      .get(docId, n) as Row | undefined;
    return row && { docId, n, bytes: row.bytes as string, fingerprint: row.fingerprint as string };
  }

  async appendEvent(docId: string, line: LogLine, expectedHead: string) {
    if (line.docId !== docId) throw new Error(`Line belongs to ${line.docId}, not ${docId}`);
    if (line.prev !== expectedHead) throw new Error("A line's prev must be the expected head");
    this.atomic(() => this.insertLine(line));
  }

  private insertLine(line: LogLine) {
    const head = this.headRow(line.docId);
    const actual = (head?.hash as string | undefined) ?? GENESIS;
    if (actual !== line.prev) throw new LogConflict(line.docId, line.prev, actual);
    const seq = ((head?.seq as number | undefined) ?? 0) + 1;
    if (line.seq !== seq) throw new Error(`Line ${line.seq} of ${line.docId} should be ${seq}`);
    this.db
      .prepare("INSERT INTO log (doc_id, seq, at, kind, data, prev, hash) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(line.docId, line.seq, line.at, line.kind, canonical(line.data), line.prev, line.hash);
  }

  async commitEvent(line: LogLine, record: EventRecord) {
    return this.atomic(() => {
      if ("seal" in record && record.consume !== undefined) {
        const now = Date.parse(line.at);
        const used = this.db.prepare(`UPDATE challenges SET used_at = ?
          WHERE id = ? AND code_hash = ? AND doc_id = ? AND n = ? AND used_at IS NULL AND tries < max_tries AND expires_at > ?`)
          .run(now, record.consume.id, record.consume.codeHash, line.docId, record.seal.n, now);
        if (used.changes !== 1) return false;
      }
      // A moved head or a conflicting record rolls back every write here.
      this.insertLine(line);
      if ("version" in record) this.insertVersion(record.version);
      else this.insertSeal(record.seal);
      return true;
    });
  }

  async readLog(docId: string): Promise<LogLine[]> {
    const rows = this.db.prepare("SELECT * FROM log WHERE doc_id = ? ORDER BY seq").all(docId) as Row[];
    return rows.map(toLine);
  }

  async logHead(docId: string): Promise<LogLine | undefined> {
    const row = this.headRow(docId);
    return row && toLine(row);
  }

  private headRow(docId: string) {
    return this.db.prepare("SELECT * FROM log WHERE doc_id = ? ORDER BY seq DESC LIMIT 1").get(docId) as
      | Row
      | undefined;
  }

  async putBlob(bytes: Uint8Array) {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    this.db.prepare("INSERT OR IGNORE INTO blobs (sha256, bytes) VALUES (?, ?)").run(sha256, bytes);
    return sha256;
  }

  async getBlob(sha256: string) {
    const row = this.db.prepare("SELECT bytes FROM blobs WHERE sha256 = ?").get(sha256) as Row | undefined;
    return row && new Uint8Array(row.bytes as Uint8Array);
  }

  async createChallenge(c: Omit<Challenge, "tries">) {
    if (!Number.isSafeInteger(c.maxTries) || c.maxTries < 1) throw new Error("A code needs at least one try");
    this.db
      .prepare(
        `INSERT INTO challenges (id, doc_id, n, fingerprint, sent_to, code_hash, expires_at, max_tries)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(c.id, c.docId, c.n, c.fingerprint, c.to, c.codeHash, c.expiresAt, c.maxTries);
  }

  async consumeChallenge(id: string, codeHash: string, now: number, deferUse = false): Promise<ConsumeResult> {
    return this.atomic((): ConsumeResult => {
      const row = this.db.prepare("SELECT * FROM challenges WHERE id = ?").get(id) as Row | undefined;
      if (!row) return { ok: false, reason: "missing" };
      if (row.used_at !== null) return { ok: false, reason: "used" };
      if (now >= (row.expires_at as number)) return { ok: false, reason: "expired" };
      const maxTries = row.max_tries as number;
      const tries = row.tries as number;
      if (tries >= maxTries) return { ok: false, reason: "locked" };
      if (!sameHash(row.code_hash as string, codeHash)) {
        this.db.prepare("UPDATE challenges SET tries = tries + 1 WHERE id = ?").run(id);
        return { ok: false, reason: "wrong", triesLeft: maxTries - tries - 1 };
      }
      if (!deferUse) this.db.prepare("UPDATE challenges SET used_at = ? WHERE id = ?").run(now, id);
      return {
        ok: true,
        challenge: {
          id,
          docId: row.doc_id as string,
          n: row.n as number,
          fingerprint: row.fingerprint as string,
          to: row.sent_to as string,
          codeHash: row.code_hash as string,
          expiresAt: row.expires_at as number,
          maxTries,
          tries,
        },
      };
    });
  }

  async recordSeal(seal: SealRecord) {
    this.insertSeal(seal);
  }

  private insertSeal(seal: SealRecord) {
    this.db
      .prepare("INSERT INTO seals (sha256, doc_id, n, sealed_at) VALUES (?, ?, ?, ?)")
      .run(seal.sha256, seal.docId, seal.n, seal.sealedAt);
  }

  async findSealByHash(sha256: string): Promise<SealRecord | undefined> {
    const row = this.db.prepare("SELECT * FROM seals WHERE sha256 = ?").get(sha256) as Row | undefined;
    return row && { sha256, docId: row.doc_id as string, n: row.n as number, sealedAt: row.sealed_at as string };
  }
}

function toLine(row: Row): LogLine {
  return {
    docId: row.doc_id as string,
    seq: row.seq as number,
    at: row.at as string,
    kind: row.kind as string,
    data: JSON.parse(row.data as string) as Record<string, unknown>,
    prev: row.prev as string,
    hash: row.hash as string,
  };
}

function sameHash(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
