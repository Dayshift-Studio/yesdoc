// What an assistant proposed through the connector and a person has not
// sent yet. Agents propose and people send: nothing here reaches a signer
// until someone signed in as the business presses Send.

import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import type { DocInput } from "@yesdoc/core";

import { OWNER } from "./accounts.ts";
import type { Draft } from "./drafts.ts";

export type Proposal = {
  id: string;
  /** The business it was proposed for. Without one, the holder of the business key. */
  owner?: string;
  /** A new document, a revision before signing, or a change order after it. */
  kind: "new" | "revise" | "change";
  /** The document it revises or changes. */
  docId?: string;
  /** The revision in force when it was proposed. */
  baseRev?: number;
  input: DocInput;
  /** The line the signer is told: why there is a revision or a change. */
  note: string;
  at: string;
  status: "waiting" | "sent" | "dismissed";
  /** Reserved when a new send starts, then kept as the document it became. */
  sentDocId?: string;
  /** Initial invitation outcome, independent of later reminders or revisions. Missing means unknown. */
  mailed?: boolean;
};

export interface Proposals {
  /** Insert once. A retry with an existing id preserves its snapshot and status. */
  add(proposal: Proposal): Promise<void>;
  get(id: string): Promise<Proposal | undefined>;
  /** Those still waiting for a person at one business, newest first. */
  waiting(limit: number, owner: string): Promise<Proposal[]>;
  /** Atomically reserves a proposal for sending to one document, or returns its earlier reservation. */
  reserveSend(id: string, docId: string): Promise<string | undefined>;
  /** Marks a waiting proposal sent or dismissed. False when it was already settled. */
  settle(id: string, status: "sent" | "dismissed", sentDocId?: string): Promise<boolean>;
  /** Only the worker that won settle may record the first mail outcome. */
  recordInvitation(id: string, docId: string, mailed: boolean): Promise<void>;
  /** Hands every proposal still waiting for one business to another (a guest confirming its email). */
  reown(from: string, to: string): Promise<void>;
}

/** How many may wait at once, so a runaway assistant can't fill the store. */
export const MAX_WAITING = 50;

/** A linked proposal is a snapshot. Older drafts can still point at one they have since edited. */
export function matchesDraft(draft: Draft, proposal: Proposal): boolean {
  return !draft.taxCheck && (proposal.owner ?? OWNER) === draft.owner && proposal.docId === draft.revises?.docId &&
    isDeepStrictEqual({ yesdoc: 1, parts: [], date: proposal.input.date, ...draft.input }, proposal.input);
}

export function memoryProposals(): Proposals {
  const all = new Map<string, Proposal>();
  return {
    add: async (proposal) => { if (!all.has(proposal.id)) all.set(proposal.id, proposal); },
    get: async (id) => all.get(id),
    waiting: async (limit, owner) => [...all.values()].filter((proposal) => proposal.status === "waiting" && (proposal.owner ?? OWNER) === owner).reverse().slice(0, limit),
    async reserveSend(id, docId) {
      const proposal = all.get(id);
      if (!proposal || proposal.status === "dismissed") return undefined;
      if (proposal.sentDocId) return proposal.sentDocId;
      if (proposal.status !== "waiting") return undefined;
      all.set(id, { ...proposal, sentDocId: docId });
      return docId;
    },
    async settle(id, status, sentDocId) {
      const proposal = all.get(id);
      if (!proposal || proposal.status !== "waiting" || (proposal.sentDocId && proposal.sentDocId !== sentDocId)) return false;
      all.set(id, { ...proposal, status, ...(sentDocId ? { sentDocId } : {}) });
      return true;
    },
    async recordInvitation(id, docId, mailed) {
      const proposal = all.get(id);
      if (proposal?.status === "sent" && proposal.sentDocId === docId && proposal.mailed === undefined)
        all.set(id, { ...proposal, mailed });
    },
    async reown(from, to) {
      for (const [id, proposal] of all) if ((proposal.owner ?? OWNER) === from && proposal.status === "waiting") all.set(id, { ...proposal, owner: to });
    },
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteProposals(db: DatabaseSync): Proposals {
  db.exec("CREATE TABLE IF NOT EXISTS host_proposals (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL) STRICT");
  if (!db.prepare("PRAGMA table_info(host_proposals)").all().some((column) => column.name === "owner"))
    db.exec(`ALTER TABLE host_proposals ADD COLUMN owner TEXT NOT NULL DEFAULT '${OWNER}'`);
  const read = (row: Record<string, unknown> | undefined) => (row ? ({ ...JSON.parse(String(row.body)), status: String(row.status) } as Proposal) : undefined);
  return {
    async add(proposal) {
      db.prepare("INSERT INTO host_proposals (id, created_at, status, body, owner) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING").run(proposal.id, proposal.at, proposal.status, JSON.stringify(proposal), proposal.owner ?? OWNER);
    },
    async get(id) {
      return read(db.prepare("SELECT status, body FROM host_proposals WHERE id = ?").get(id));
    },
    async waiting(limit, owner) {
      const rows = db.prepare("SELECT status, body FROM host_proposals WHERE status = 'waiting' AND owner = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(owner, limit);
      return rows.map((row) => read(row)!);
    },
    async reserveSend(id, docId) {
      const row = db.prepare(`UPDATE host_proposals SET body = json_set(body, '$.sentDocId', COALESCE(json_extract(body, '$.sentDocId'), ?))
        WHERE id = ? AND (status = 'waiting' OR (status = 'sent' AND json_extract(body, '$.sentDocId') IS NOT NULL))
        RETURNING json_extract(body, '$.sentDocId') AS docId`).get(docId, id);
      return row?.docId as string | undefined;
    },
    async settle(id, status, sentDocId) {
      const patch = JSON.stringify({ status, ...(sentDocId ? { sentDocId } : {}) });
      return db.prepare(`UPDATE host_proposals SET status = ?, body = json_patch(body, ?) WHERE id = ? AND status = 'waiting'
        AND (json_extract(body, '$.sentDocId') IS NULL OR json_extract(body, '$.sentDocId') = ?)`).run(status, patch, id, sentDocId ?? null).changes > 0;
    },
    async recordInvitation(id, docId, mailed) {
      db.prepare(`UPDATE host_proposals SET body = json_insert(body, '$.mailed', json(?))
        WHERE id = ? AND status = 'sent' AND json_extract(body, '$.sentDocId') = ?`).run(JSON.stringify(mailed), id, docId);
    },
    async reown(from, to) {
      db.prepare("UPDATE host_proposals SET owner = ?, body = json_set(body, '$.owner', ?) WHERE owner = ? AND status = 'waiting'").run(to, to, from);
    },
  };
}
