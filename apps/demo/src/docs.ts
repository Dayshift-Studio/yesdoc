// Which documents this host has sent, and which business each belongs to.
// The signing service keeps each document's log but has no list of
// documents and no idea of an owner: both are the host's to keep.

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { updateDelivery, type Delivery, type DeliveryUpdate } from "./delivery.ts";
import { OWNER } from "./accounts.ts";

export type IndexedDoc = { docId: string; createdAt: string; owner: string; delivery?: Delivery };
export type DocPage = { rows: IndexedDoc[]; cursor?: string };
export class DocCursorError extends Error {
  constructor() { super("Open the agreement list again to start a new page."); }
}

export interface DocIndex {
  resolveHook?(owner: string, eventId: string): Promise<{ docId: string; ask?: number } | null>;
  /** A bounded owner-only snapshot computed beside the data on hosted installations. */
  founderActivity?(owner: string, since: string, until: string): Promise<import("./delivery.ts").FounderActivity>;
  delivery(docId: string): Promise<Delivery | undefined>;
  recordDelivery(docId: string, event: DeliveryUpdate): Promise<void>;
  /** Without an owner, the document belongs to the holder of the business key. */
  add(docId: string, at: string, owner?: string): Promise<void>;
  /** The newest documents first: one business's, or with no owner given, all of them. */
  list(limit: number, owner?: string): Promise<string[]>;
  /** Newest first. The private cursor belongs to this owner and stays
   * after the last returned document, even when newer documents arrive. */
  page(input: { limit: number; owner?: string; cursor?: string }): Promise<DocPage>;
  /** Whose document it is, if this host sent it. */
  ownerOf(docId: string): Promise<string | undefined>;
  /** How many documents one business sent since `since` (ISO time), counting no higher than `most`. */
  countSince(owner: string, since: string, most: number): Promise<number>;
}

/** Keep the deployment's native cursor inside the host. A browser must
 * receive only the session-bound, authenticated token from the web app. */
export function documentPages(read: DocIndex["page"]): DocIndex["page"] {
  return async ({ limit, owner, cursor }) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RangeError("Choose a page size from 1 to 200.");
    let position: string | undefined;
    if (cursor !== undefined) {
      let pair: unknown;
      try { pair = JSON.parse(cursor); } catch { throw new DocCursorError(); }
      if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== (owner ?? null) ||
          typeof pair[1] !== "string" || !pair[1]) throw new DocCursorError();
      position = pair[1];
    }
    const page = await read({ owner, limit, cursor: position });
    if (owner !== undefined && page.rows.some(r => r.owner !== owner)) throw new DocCursorError();
    if (page.cursor === undefined) return page;
    if (!page.cursor || page.cursor === position) throw new DocCursorError();
    return { rows: page.rows, cursor: JSON.stringify([owner ?? null, page.cursor]) };
  };
}

/** Stream full reports and exports without collecting an account's entire
 * document list in the request. A failed page invalidates the whole report. */
export async function* indexedDocs(docs: DocIndex, owner?: string): AsyncGenerator<IndexedDoc> {
  let cursor: string | undefined;
  do {
    const page = await docs.page({ limit: 100, owner, cursor });
    yield* page.rows;
    cursor = page.cursor;
  } while (cursor !== undefined);
}

type LocalRow = IndexedDoc & { sequence: number };
function localPage(rows: LocalRow[], limit: number): DocPage {
  const page = rows.slice(0, limit).map(({ sequence, ...row }) => row);
  if (rows.length <= limit) return { rows: page };
  return { rows: page, cursor: String(rows[limit - 1]!.sequence) };
}

export function memoryDocIndex(): DocIndex {
  const status = new Map<string, Delivery>();
  const rows: LocalRow[] = [];
  return {
    delivery: async (id) => status.get(id),
    recordDelivery: async (id, event) => {
      status.set(id, updateDelivery(status.get(id), event));
    },
    async add(docId, at, owner = OWNER) {
      if (rows.some((row) => row.docId === docId)) return;
      const i = rows.findIndex(row => row.createdAt <= at);
      rows.splice(i < 0 ? rows.length : i, 0, { docId, owner, createdAt: at, sequence: rows.length + 1 });
    },
    countSince: async (owner, since, most) => Math.min(most, rows.filter((row) => row.owner === owner && row.createdAt > since).length),
    page: documentPages(async ({ limit, cursor, owner }) => {
      const start = cursor === undefined ? 0 : rows.findIndex(r => String(r.sequence) === cursor) + 1;
      if (cursor !== undefined && !start) throw new DocCursorError();
      const matches: LocalRow[] = [];
      for (let i = start; i < rows.length && matches.length <= limit; i++) {
        const row = rows[i]!;
        if (owner !== undefined && row.owner !== owner) continue;
        const delivery = status.get(row.docId);
        matches.push(delivery ? { ...row, delivery } : row);
      }
      return localPage(matches, limit);
    }),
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
    db.exec("CREATE INDEX IF NOT EXISTS host_docs_by_created ON host_docs(created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS host_docs_by_owner ON host_docs(owner, created_at)");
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
    page: documentPages(async ({ limit, owner, cursor }) => {
      const conditions: string[] = [];
      const params: (string | number)[] = [];
      if (owner !== undefined) {
        conditions.push("d.owner = ?");
        params.push(owner);
      }
      if (cursor !== undefined) {
        const anchor = db.prepare("SELECT created_at, owner FROM host_docs WHERE rowid = ?").get(cursor);
        if (!anchor || owner !== undefined && anchor.owner !== owner) throw new DocCursorError();
        conditions.push("(d.created_at, d.rowid) < (?, ?)");
        params.push(String(anchor.created_at), Number(cursor));
      }
      const rows = db.prepare(`SELECT d.rowid, d.doc_id, d.created_at, d.owner, s.status
        FROM host_docs d LEFT JOIN host_delivery s ON s.doc_id = d.doc_id
        ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
        ORDER BY d.created_at DESC, d.rowid DESC LIMIT ?`).all(...params, limit + 1);
      return localPage(rows.map(row => ({
        docId: String(row.doc_id), owner: String(row.owner), createdAt: String(row.created_at), sequence: Number(row.rowid),
        ...(row.status !== null ? { delivery: JSON.parse(String(row.status)) } : {}),
      })), limit);
    }),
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

export function privateDocumentPages(docs: DocIndex, secret: string | Buffer) {
  // Index cursors can include private identifiers. Authenticate each position
  // for its account and operation and keep the database cursor out of URLs.
  const pageKey = createHmac("sha256", secret).update("yesdoc-job-pages-v1").digest();
  return async (owner: string, purpose: string, limit: number, token?: string) => {
    const context = Buffer.from(JSON.stringify([owner, purpose]));
    const invalid = () => new DocCursorError();
    let cursor: string | undefined;
    if (token !== undefined) {
      if (!token || token.length > 4096) throw invalid();
      try {
        const data = Buffer.from(token, "base64url");
        if (data.toString("base64url") !== token || data.length <= 28) throw invalid();
        const cipher = createDecipheriv("aes-256-gcm", pageKey, data.subarray(0, 12));
        cipher.setAAD(context);
        cipher.setAuthTag(data.subarray(-16));
        cursor = Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString();
      } catch { throw invalid(); }
    }
    const page = await docs.page({ owner, limit, cursor });
    if (!page.cursor) return { rows: page.rows };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", pageKey, iv);
    cipher.setAAD(context);
    const next = Buffer.concat([iv, cipher.update(page.cursor), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    return { rows: page.rows, next };
  };
}
