// Sends waiting for their sender. A send that arrives with no account
// (POST /api/send) is kept here until the sender opens the link emailed to
// them and confirms it. Only then does it become a document.
//
// Two tokens name a waiting send. The caller gets one, to ask how the send
// is doing. The sender's email carries the other, to confirm it. Only their
// hashes are kept, and the caller's token cannot confirm.

import type { DatabaseSync } from "node:sqlite";

export type WaitingSend = {
  statusHash: string;
  confirmHash: string;
  /** The document as it was posted, already checked. */
  input: string;
  senderEmail: string;
  createdAt: string;
  expiresAt: string;
  /** Set once the sender confirmed and the document exists. */
  docId?: string;
};

export interface WaitingSends {
  add(send: WaitingSend): Promise<void>;
  byStatus(statusHash: string): Promise<WaitingSend | undefined>;
  byConfirm(confirmHash: string): Promise<WaitingSend | undefined>;
  sent(confirmHash: string, docId: string): Promise<void>;
  /** How many sends arrived since a time: from one sender address, or in all. */
  countSince(since: string, senderEmail?: string): Promise<number>;
  /** Forgets sends that ran out before a time and were never confirmed. */
  clear(before: string): Promise<void>;
}

export function memoryWaitingSends(): WaitingSends {
  let all: WaitingSend[] = [];
  return {
    add: async (send) => void all.push({ ...send }),
    byStatus: async (hash) => all.find((send) => send.statusHash === hash),
    byConfirm: async (hash) => all.find((send) => send.confirmHash === hash),
    async sent(hash, docId) {
      const send = all.find((one) => one.confirmHash === hash);
      if (send) send.docId = docId;
    },
    countSince: async (since, email) => all.filter((send) => send.createdAt > since && (!email || send.senderEmail === email)).length,
    async clear(before) {
      all = all.filter((send) => send.docId || send.expiresAt >= before);
    },
  };
}

/** Keeps waiting sends in the same SQLite file as the reference store. */
export function sqliteWaitingSends(db: DatabaseSync): WaitingSends {
  db.exec(`CREATE TABLE IF NOT EXISTS host_waiting_sends (
    status_hash TEXT PRIMARY KEY,
    confirm_hash TEXT NOT NULL UNIQUE,
    input TEXT NOT NULL,
    sender_email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    doc_id TEXT
  ) STRICT`);
  const read = (row: Record<string, unknown> | undefined): WaitingSend | undefined =>
    row && {
      statusHash: String(row.status_hash),
      confirmHash: String(row.confirm_hash),
      input: String(row.input),
      senderEmail: String(row.sender_email),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
      docId: row.doc_id ? String(row.doc_id) : undefined,
    };
  return {
    async add(send) {
      db.prepare("INSERT INTO host_waiting_sends (status_hash, confirm_hash, input, sender_email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        send.statusHash,
        send.confirmHash,
        send.input,
        send.senderEmail,
        send.createdAt,
        send.expiresAt,
      );
    },
    byStatus: async (hash) => read(db.prepare("SELECT * FROM host_waiting_sends WHERE status_hash = ?").get(hash)),
    byConfirm: async (hash) => read(db.prepare("SELECT * FROM host_waiting_sends WHERE confirm_hash = ?").get(hash)),
    async sent(hash, docId) {
      db.prepare("UPDATE host_waiting_sends SET doc_id = ? WHERE confirm_hash = ?").run(docId, hash);
    },
    async countSince(since, email) {
      const row = email
        ? db.prepare("SELECT COUNT(*) AS n FROM host_waiting_sends WHERE created_at > ? AND sender_email = ?").get(since, email)
        : db.prepare("SELECT COUNT(*) AS n FROM host_waiting_sends WHERE created_at > ?").get(since);
      return Number(row?.n ?? 0);
    },
    async clear(before) {
      db.prepare("DELETE FROM host_waiting_sends WHERE doc_id IS NULL AND expires_at < ?").run(before);
    },
  };
}
