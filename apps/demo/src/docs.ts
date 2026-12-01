// Which documents this host has sent. The signing service keeps each
// document's log but has no list of documents: that is the host's to keep.

import type { DatabaseSync } from "node:sqlite";

export interface DocIndex {
  add(docId: string, at: string): Promise<void>;
  /** The newest documents first. */
  list(limit: number): Promise<string[]>;
}

export function memoryDocIndex(): DocIndex {
  const ids: string[] = [];
  return {
    add: async (docId) => void ids.unshift(docId),
    list: async (limit) => ids.slice(0, limit),
  };
}

/** Keeps the list in the same SQLite file as the reference store. */
export function sqliteDocIndex(db: DatabaseSync): DocIndex {
  db.exec("CREATE TABLE IF NOT EXISTS host_docs (doc_id TEXT PRIMARY KEY, created_at TEXT NOT NULL) STRICT");
  return {
    async add(docId, at) {
      db.prepare("INSERT OR IGNORE INTO host_docs (doc_id, created_at) VALUES (?, ?)").run(docId, at);
    },
    async list(limit) {
      const rows = db.prepare("SELECT doc_id FROM host_docs ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit);
      return rows.map((row) => String(row.doc_id));
    },
  };
}
