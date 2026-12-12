// Which documents this host has sent, and which business each belongs to.
// The signing service keeps each document's log but has no list of
// documents and no idea of an owner: both are the host's to keep.

import type { DatabaseSync } from "node:sqlite";

import { updateDelivery, type Delivery, type DeliveryUpdate } from "./delivery.ts";
import { OWNER } from "./accounts.ts";

export interface DocIndex {
  delivery(docId: string): Promise<Delivery | undefined>;
  recordDelivery(docId: string, event: DeliveryUpdate): Promise<void>;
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
  const status = new Map<string, Delivery>();
  const rows: { docId: string; owner: string; at: string }[] = [];
  return {
    delivery: async (id) => status.get(id),
    recordDelivery: async (id, event) => {
      status.set(id, updateDelivery(status.get(id), event));
    },
    async add(docId, at, owner = OWNER) {
      if (!rows.some((row) => row.docId === docId)) rows.unshift({ docId, owner, at });
    },
    countSince: async (owner, since, most) => Math.min(most, rows.filter((row) => row.owner === owner && row.at > since).length),
    list: async (limit, owner) =>
      rows
        .filter((row) => !owner || row.owner === owner)
        .slice(0, limit)
        .map((row) => row.docId),
    ownerOf: async (docId) => rows.find((row) => row.docId === docId)?.owner,
  };
}

/** Keeps the list in the same SQLite file as the reference store. */
export function sqliteDocIndex(db: DatabaseSync, { readOnly = false } = {}): DocIndex {
  if (!readOnly) {
    db.exec("CREATE TABLE IF NOT EXISTS host_docs (doc_id TEXT PRIMARY KEY, created_at TEXT NOT NULL) STRICT");
    // Lists made before accounts have no owner column: those documents are the key holder's.
    if (
      !db
        .prepare("PRAGMA table_info(host_docs)")
        .all()
        .some((column) => column.name === "owner")
    )
      db.exec(`ALTER TABLE host_docs ADD COLUMN owner TEXT NOT NULL DEFAULT '${OWNER}'`);
    db.exec("CREATE TABLE IF NOT EXISTS host_delivery (doc_id TEXT PRIMARY KEY, status TEXT NOT NULL) STRICT");
  }
  const read = (id: string): Delivery | undefined => {
    const row = db.prepare("SELECT status FROM host_delivery WHERE doc_id=?").get(id);
    return row ? JSON.parse(String(row.status)) : undefined;
  };
  return {
    delivery: async (id) => read(id),
    async recordDelivery(id, event) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const next = updateDelivery(read(id), event);
        db.prepare("INSERT INTO host_delivery VALUES (?,?) ON CONFLICT(doc_id) DO UPDATE SET status=excluded.status").run(id, JSON.stringify(next));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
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
      const row = db
        .prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM host_docs WHERE owner = ? AND created_at > ? LIMIT ?)")
        .get(owner, since, most);
      return Number(row?.n ?? 0);
    },
    async ownerOf(docId) {
      const row = db.prepare("SELECT owner FROM host_docs WHERE doc_id = ?").get(docId);
      return row ? String(row.owner) : undefined;
    },
  };
}
