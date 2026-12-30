// Which documents this host has sent, and which business each belongs to.
// The signing service keeps each document's log but has no list of
// documents and no idea of an owner: both are the host's to keep.

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { reserveReminder, updateDelivery, type Delivery, type DeliveryUpdate, type ReminderAttempt } from "./delivery.ts";
import { OWNER } from "./accounts.ts";
import type { PayReminders } from "./pay-reminders.ts";
import type { TermWatch } from "./term-dates.ts";
import type { Unsigned } from "./unsigned.ts";
import type { Weekly } from "./weekly.ts";
import { leased, type Reminders } from "./reminders.ts";

export type IndexedDoc = { docId: string; createdAt: string; owner: string; delivery?: Delivery; reminders?: Reminders };
export type DocPage = { rows: IndexedDoc[]; cursor?: string };
export class DocCursorError extends Error {
  constructor() { super("Open the agreement list again to start a new page."); }
}

/** Rows a daily run picks up when they fall due, one for each document. */
export interface DueRows<Row extends { dueAt: string }> {
  get(docId: string): Promise<Row | undefined>;
  /** Keeps the row, or drops it with nothing. */
  set(docId: string, row?: Row): Promise<void>;
  /** Takes the earliest due by `at` for one run, each held until `until` so no other run takes it. */
  claim(at: string, until: string, limit: number): Promise<{ docId: string; row: Row }[]>;
  /** What a run leaves behind. False when the sender changed the row since the run took it. */
  settle(docId: string, claimed: Row, next?: Row): Promise<boolean>;
}

export interface DocIndex {
  resolveHook?(owner: string, eventId: string): Promise<{ docId: string; ask?: number } | null>;
  /** A bounded owner-only snapshot computed beside the data on hosted installations. */
  founderActivity?(owner: string, since: string, until: string): Promise<import("./delivery.ts").FounderActivity>;
  delivery(docId: string): Promise<Delivery | undefined>;
  recordDelivery(docId: string, event: DeliveryUpdate): Promise<void>;
  /** Reserve a signing reminder before handing it to the mail service. */
  reserveReminder(docId: string, attempt: ReminderAttempt): Promise<boolean>;
  /** The reminders YesDoc sends by itself for this document, if the sender turned them on. */
  reminders(docId: string): Promise<Reminders | undefined>;
  /** Turns them on, or off with nothing. */
  setReminders(docId: string, row?: Reminders): Promise<void>;
  /** Takes the earliest due by `at` for one run, each held until `until` so no other run takes it. */
  claimReminders(at: string, until: string, limit: number): Promise<{ docId: string; reminders: Reminders }[]>;
  /** What a run leaves behind. Ignored when the sender changed them since the run took it. */
  settleReminders(docId: string, claimed: Reminders, next?: Reminders): Promise<void>;
  /** The payment reminders the sender turned on for signed agreements. */
  payReminders: DueRows<PayReminders>;
  /** Agreements out for signing, until the sender has heard they are still unsigned or expired. */
  unsigned: DueRows<Unsigned>;
  /** Signed terms whose renewal or end the sender should hear about in time. */
  termDates: DueRows<TermWatch>;
  /** Senders who asked for the weekly email, by account. */
  weekly: DueRows<Weekly>;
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

function memoryDueRows<Row extends { dueAt: string }>(): DueRows<Row> {
  const rows = new Map<string, Row>();
  return {
    get: async (id) => rows.get(id),
    set: async (id, row) => void (row ? rows.set(id, row) : rows.delete(id)),
    async claim(at, until, limit) {
      const due = [...rows].filter(([, row]) => row.dueAt <= at).sort(([, a], [, b]) => a.dueAt.localeCompare(b.dueAt)).slice(0, limit);
      return due.map(([docId, was]) => {
        const row = { ...was, dueAt: until };
        rows.set(docId, row);
        return { docId, row };
      });
    },
    async settle(id, claimed, next) {
      if (JSON.stringify(rows.get(id)) !== JSON.stringify(claimed)) return false;
      if (next) rows.set(id, next);
      else rows.delete(id);
      return true;
    },
  };
}

function sqliteDueRows<Row extends { dueAt: string }>(db: DatabaseSync, table: string): DueRows<Row> {
  return {
    async get(id) {
      const row = db.prepare(`SELECT row FROM ${table} WHERE doc_id=?`).get(id);
      return row ? JSON.parse(String(row.row)) : undefined;
    },
    async set(id, row) {
      if (row) db.prepare(`INSERT INTO ${table} VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET due_at=excluded.due_at, row=excluded.row`).run(id, row.dueAt, JSON.stringify(row));
      else db.prepare(`DELETE FROM ${table} WHERE doc_id=?`).run(id);
    },
    async claim(at, until, limit) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const due = db.prepare(`SELECT doc_id, row FROM ${table} WHERE due_at <= ? ORDER BY due_at LIMIT ?`).all(at, limit)
          .map((one) => ({ docId: String(one.doc_id), row: { ...JSON.parse(String(one.row)), dueAt: until } as Row }));
        for (const { docId, row } of due) db.prepare(`UPDATE ${table} SET due_at=?, row=? WHERE doc_id=?`).run(until, JSON.stringify(row), docId);
        db.exec("COMMIT");
        return due;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async settle(id, claimed, next) {
      const was = JSON.stringify(claimed);
      const { changes } = next
        ? db.prepare(`UPDATE ${table} SET due_at=?, row=? WHERE doc_id=? AND row=?`).run(next.dueAt, JSON.stringify(next), id, was)
        : db.prepare(`DELETE FROM ${table} WHERE doc_id=? AND row=?`).run(id, was);
      return Number(changes) > 0;
    },
  };
}

export function memoryDocIndex(): DocIndex {
  const status = new Map<string, Delivery>();
  const reminding = new Map<string, Reminders>();
  const rows: LocalRow[] = [];
  return {
    payReminders: memoryDueRows(),
    unsigned: memoryDueRows(),
    termDates: memoryDueRows(),
    weekly: memoryDueRows(),
    delivery: async (id) => status.get(id),
    recordDelivery: async (id, event) => {
      status.set(id, updateDelivery(status.get(id), event));
    },
    async reserveReminder(id, attempt) {
      const next = reserveReminder(status.get(id), reminding.get(id), attempt);
      if (!next) return false;
      status.set(id, next);
      return true;
    },
    reminders: async (id) => reminding.get(id),
    setReminders: async (id, row) => void (row ? reminding.set(id, row) : reminding.delete(id)),
    async claimReminders(at, until, limit) {
      const due = [...reminding].filter(([, row]) => row.dueAt <= at).sort(([, a], [, b]) => a.dueAt.localeCompare(b.dueAt)).slice(0, limit);
      return due.map(([docId, row]) => {
        const reminders = leased(row, until);
        reminding.set(docId, reminders);
        return { docId, reminders };
      });
    },
    async settleReminders(id, claimed, next) {
      if (JSON.stringify(reminding.get(id)) !== JSON.stringify(claimed)) return;
      if (next) reminding.set(id, next);
      else reminding.delete(id);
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
        const delivery = status.get(row.docId), reminders = reminding.get(row.docId);
        matches.push({ ...row, ...(delivery ? { delivery } : {}), ...(reminders ? { reminders } : {}) });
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
    db.exec("CREATE TABLE IF NOT EXISTS host_reminders (doc_id TEXT PRIMARY KEY, due_at TEXT NOT NULL, row TEXT NOT NULL) STRICT");
    db.exec("CREATE INDEX IF NOT EXISTS host_reminders_by_due ON host_reminders(due_at)");
    db.exec("CREATE TABLE IF NOT EXISTS host_pay_reminders (doc_id TEXT PRIMARY KEY, due_at TEXT NOT NULL, row TEXT NOT NULL) STRICT");
    db.exec("CREATE INDEX IF NOT EXISTS host_pay_reminders_by_due ON host_pay_reminders(due_at)");
    db.exec("CREATE TABLE IF NOT EXISTS host_unsigned (doc_id TEXT PRIMARY KEY, due_at TEXT NOT NULL, row TEXT NOT NULL) STRICT");
    db.exec("CREATE INDEX IF NOT EXISTS host_unsigned_by_due ON host_unsigned(due_at)");
    db.exec("CREATE TABLE IF NOT EXISTS host_term_dates (doc_id TEXT PRIMARY KEY, due_at TEXT NOT NULL, row TEXT NOT NULL) STRICT");
    db.exec("CREATE INDEX IF NOT EXISTS host_term_dates_by_due ON host_term_dates(due_at)");
    db.exec("CREATE TABLE IF NOT EXISTS host_weekly (doc_id TEXT PRIMARY KEY, due_at TEXT NOT NULL, row TEXT NOT NULL) STRICT");
    db.exec("CREATE INDEX IF NOT EXISTS host_weekly_by_due ON host_weekly(due_at)");
    db.exec("CREATE INDEX IF NOT EXISTS host_docs_by_created ON host_docs(created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS host_docs_by_owner ON host_docs(owner, created_at)");
  }
  const read = (id: string): Delivery | undefined => {
    const row = db.prepare("SELECT status FROM host_delivery WHERE doc_id=?").get(id);
    return row ? JSON.parse(String(row.status)) : undefined;
  };
  const reminders = (id: string): Reminders | undefined => {
    const row = db.prepare("SELECT row FROM host_reminders WHERE doc_id=?").get(id);
    return row ? JSON.parse(String(row.row)) : undefined;
  };
  const changeDelivery = (id: string, change: (before?: Delivery) => Delivery | undefined) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const next = change(read(id));
      if (next) db.prepare("INSERT INTO host_delivery VALUES (?,?) ON CONFLICT(doc_id) DO UPDATE SET status=excluded.status").run(id, JSON.stringify(next));
      db.exec("COMMIT");
      return !!next;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    payReminders: sqliteDueRows(db, "host_pay_reminders"),
    unsigned: sqliteDueRows(db, "host_unsigned"),
    termDates: sqliteDueRows(db, "host_term_dates"),
    weekly: sqliteDueRows(db, "host_weekly"),
    delivery: async (id) => read(id),
    recordDelivery: async (id, event) => void changeDelivery(id, before => updateDelivery(before, event)),
    reserveReminder: async (id, attempt) => changeDelivery(id, before => reserveReminder(before, reminders(id), attempt)),
    reminders: async (id) => reminders(id),
    async setReminders(id, row) {
      if (row) db.prepare("INSERT INTO host_reminders VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET due_at=excluded.due_at, row=excluded.row").run(id, row.dueAt, JSON.stringify(row));
      else db.prepare("DELETE FROM host_reminders WHERE doc_id=?").run(id);
    },
    async claimReminders(at, until, limit) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const due = db.prepare("SELECT doc_id, row FROM host_reminders WHERE due_at <= ? ORDER BY due_at LIMIT ?").all(at, limit)
          .map((row) => ({ docId: String(row.doc_id), reminders: leased(JSON.parse(String(row.row)), until) }));
        for (const { docId, reminders } of due) db.prepare("UPDATE host_reminders SET due_at=?, row=? WHERE doc_id=?").run(until, JSON.stringify(reminders), docId);
        db.exec("COMMIT");
        return due;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async settleReminders(id, claimed, next) {
      const was = JSON.stringify(claimed);
      if (next) db.prepare("UPDATE host_reminders SET due_at=?, row=? WHERE doc_id=? AND row=?").run(next.dueAt, JSON.stringify(next), id, was);
      else db.prepare("DELETE FROM host_reminders WHERE doc_id=? AND row=?").run(id, was);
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
      const rows = db.prepare(`SELECT d.rowid, d.doc_id, d.created_at, d.owner, s.status, r.row AS reminders
        FROM host_docs d LEFT JOIN host_delivery s ON s.doc_id = d.doc_id LEFT JOIN host_reminders r ON r.doc_id = d.doc_id
        ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
        ORDER BY d.created_at DESC, d.rowid DESC LIMIT ?`).all(...params, limit + 1);
      return localPage(rows.map(row => ({
        docId: String(row.doc_id), owner: String(row.owner), createdAt: String(row.created_at), sequence: Number(row.rowid),
        ...(row.status !== null ? { delivery: JSON.parse(String(row.status)) } : {}),
        ...(row.reminders !== null ? { reminders: JSON.parse(String(row.reminders)) } : {}),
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
