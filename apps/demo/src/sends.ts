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
  /** True once the mailer accepted the first signing group's invitations. Older sends have no delivery record. */
  mailed?: boolean;
  /** An active mail attempt may finish until this time. */
  mailUntil?: string;
};

export interface WaitingSends {
  /** Replaying the same receipt must preserve the first row and its delivery state. */
  add(send: WaitingSend): Promise<void>;
  byStatus(statusHash: string): Promise<WaitingSend | undefined>;
  byConfirm(confirmHash: string): Promise<WaitingSend | undefined>;
  /** The first caller to file the agreement starts its initial notification. */
  sent(confirmHash: string, docId: string): Promise<boolean>;
  claimMail(confirmHash: string, now: string, until: string): Promise<boolean>;
  recordMail(confirmHash: string, until: string, mailed: boolean): Promise<void>;
  /** How many sends arrived since a time: from one sender address, or in all. */
  countSince(since: string, senderEmail?: string): Promise<number>;
  /** Forgets sends that ran out before a time and were never confirmed. */
  clear(before: string): Promise<void>;
}

export function memoryWaitingSends(): WaitingSends {
  let all: WaitingSend[] = [];
  return {
    async add(send) {
      if (!all.some(one => one.statusHash === send.statusHash)) all.push({ ...send });
    },
    byStatus: async (hash) => all.find((send) => send.statusHash === hash),
    byConfirm: async (hash) => all.find((send) => send.confirmHash === hash),
    async sent(hash, docId) {
      const send = all.find((one) => one.confirmHash === hash);
      if (!send || send.docId) return false;
      send.docId = docId;
      return true;
    },
    async claimMail(hash, now, until) {
      const send = all.find((one) => one.confirmHash === hash);
      if (!send?.docId || send.mailed || (send.mailUntil && send.mailUntil > now)) return false;
      send.mailUntil = until;
      delete send.mailed;
      return true;
    },
    async recordMail(hash, until, mailed) {
      const send = all.find((one) => one.confirmHash === hash);
      if (send?.mailUntil === until) {
        send.mailed = mailed;
        delete send.mailUntil;
      }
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
    doc_id TEXT,
    mailed INTEGER,
    mail_until TEXT
  ) STRICT`);
  const columns = db.prepare("PRAGMA table_info(host_waiting_sends)").all().map((column) => column.name);
  if (!columns.includes("mailed")) db.exec("ALTER TABLE host_waiting_sends ADD COLUMN mailed INTEGER");
  if (!columns.includes("mail_until")) db.exec("ALTER TABLE host_waiting_sends ADD COLUMN mail_until TEXT");
  const read = (row: Record<string, unknown> | undefined): WaitingSend | undefined =>
    row && {
      statusHash: String(row.status_hash),
      confirmHash: String(row.confirm_hash),
      input: String(row.input),
      senderEmail: String(row.sender_email),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
      docId: row.doc_id ? String(row.doc_id) : undefined,
      ...(row.mailed == null ? {} : { mailed: Boolean(row.mailed) }),
      ...(row.mail_until ? { mailUntil: String(row.mail_until) } : {}),
    };
  return {
    async add(send) {
      db.prepare("INSERT INTO host_waiting_sends (status_hash, confirm_hash, input, sender_email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(status_hash) DO NOTHING").run(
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
      return db.prepare("UPDATE host_waiting_sends SET doc_id = ? WHERE confirm_hash = ? AND doc_id IS NULL").run(docId, hash).changes > 0;
    },
    async claimMail(hash, now, until) {
      return db.prepare(`UPDATE host_waiting_sends SET mailed = NULL, mail_until = ? WHERE confirm_hash = ? AND doc_id IS NOT NULL
        AND coalesce(mailed, 0) = 0 AND (mail_until IS NULL OR mail_until <= ?)`).run(until, hash, now).changes > 0;
    },
    async recordMail(hash, until, mailed) {
      db.prepare("UPDATE host_waiting_sends SET mailed = ?, mail_until = NULL WHERE confirm_hash = ? AND mail_until = ?").run(Number(mailed), hash, until);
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
