// Which documents this host has sent, and which business each belongs to.
// The signing service keeps each document's log but has no list of
// documents and no idea of an owner: both are the host's to keep.

import type { DatabaseSync } from "node:sqlite";

import { OWNER } from "./accounts.ts";

export interface DocIndex {
  /** Without an owner, the document belongs to the holder of the business key. */
  add(docId: string, at: string, owner?: string): Promise<void>;
  /** The newest documents first: one business's, or with no owner given, all of them. */
  list(limit: number, owner?: string): Promise<string[]>;
  /** Whose document it is, if this host sent it. */
  ownerOf(docId: string): Promise<string | undefined>;
  /** How many documents one business sent since `since` (ISO time), counting no higher than `most`. */
  countSince(owner: string, since: string, most: number): Promise<number>;
}

export function memoryDocIndex(): DocIndex {
  const rows: { docId: string; owner: string; at: string }[] = [];
  return {
    async add(docId, at, owner = OWNER) {
      if (!rows.some((row) => row.docId === docId)) rows.unshift({ docId, owner, at });
    },
    countSince: async (owner, since, most) => Math.min(most, rows.filter((row) => row.owner === owner && row.at > since).length),
    list: async (limit, owner) => rows.filter((row) => !owner || row.owner === owner).slice(0, limit).map((row) => row.docId),
    ownerOf: async (docId) => rows.find((row) => row.docId === docId)?.owner,
  };
}

/** Keeps the list in the same SQLite file as the reference store. */
export function sqliteDocIndex(db: DatabaseSync): DocIndex {
  db.exec("CREATE TABLE IF NOT EXISTS host_docs (doc_id TEXT PRIMARY KEY, created_at TEXT NOT NULL) STRICT");
  // Lists made before accounts have no owner column: those documents are the key holder's.
  if (!db.prepare("PRAGMA table_info(host_docs)").all().some((column) => column.name === "owner"))
    db.exec(`ALTER TABLE host_docs ADD COLUMN owner TEXT NOT NULL DEFAULT '${OWNER}'`);
  return {
    async add(docId, at, owner = OWNER) {
      db.prepare("INSERT OR IGNORE INTO host_docs (doc_id, created_at, owner) VALUES (?, ?, ?)").run(docId, at, owner);
    },
    async list(limit, owner) {
      const rows = owner
        ? db.prepare("SELECT doc_id FROM host_docs WHERE owner = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(owner, limit)
        : db.prepare("SELECT doc_id FROM host_docs ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit);
      return rows.map((row) => String(row.doc_id));
    },
    async countSince(owner, since, most) {
      const row = db.prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM host_docs WHERE owner = ? AND created_at > ? LIMIT ?)").get(owner, since, most);
      return Number(row?.n ?? 0);
    },
    async ownerOf(docId) {
      const row = db.prepare("SELECT owner FROM host_docs WHERE doc_id = ?").get(docId);
      return row ? String(row.owner) : undefined;
    },
  };
}
