// What an assistant proposed through the connector and a person has not
// sent yet. Agents propose and people send: nothing here reaches a signer
// until someone signed in as the business presses Send.

import type { DatabaseSync } from "node:sqlite";

import type { DocInput } from "@yesdoc/core";

import { OWNER } from "./accounts.ts";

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
  /** The document it became, once sent. */
  sentDocId?: string;
};

export interface Proposals {
  add(proposal: Proposal): Promise<void>;
  get(id: string): Promise<Proposal | undefined>;
  /** Those still waiting for a person at one business, newest first. */
  waiting(limit: number, owner: string): Promise<Proposal[]>;
  /** Marks a waiting proposal sent or dismissed. False when it was already settled. */
  settle(id: string, status: "sent" | "dismissed", sentDocId?: string): Promise<boolean>;
  /** Hands every proposal still waiting for one business to another (a guest confirming its email). */
  reown(from: string, to: string): Promise<void>;
}

/** How many may wait at once, so a runaway assistant can't fill the store. */
export const MAX_WAITING = 50;

export function memoryProposals(): Proposals {
  const all = new Map<string, Proposal>();
  return {
    add: async (proposal) => void all.set(proposal.id, proposal),
    get: async (id) => all.get(id),
    waiting: async (limit, owner) => [...all.values()].filter((proposal) => proposal.status === "waiting" && (proposal.owner ?? OWNER) === owner).reverse().slice(0, limit),
    async settle(id, status, sentDocId) {
      const proposal = all.get(id);
      if (!proposal || proposal.status !== "waiting") return false;
      all.set(id, { ...proposal, status, ...(sentDocId ? { sentDocId } : {}) });
      return true;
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
      db.prepare("INSERT INTO host_proposals (id, created_at, status, body, owner) VALUES (?, ?, ?, ?, ?)").run(proposal.id, proposal.at, proposal.status, JSON.stringify(proposal), proposal.owner ?? OWNER);
    },
    async get(id) {
      return read(db.prepare("SELECT status, body FROM host_proposals WHERE id = ?").get(id));
    },
    async waiting(limit, owner) {
      const rows = db.prepare("SELECT status, body FROM host_proposals WHERE status = 'waiting' AND owner = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(owner, limit);
      return rows.map((row) => read(row)!);
    },
    async settle(id, status, sentDocId) {
      const proposal = await this.get(id);
      if (!proposal || proposal.status !== "waiting") return false;
      const body = JSON.stringify({ ...proposal, status, ...(sentDocId ? { sentDocId } : {}) });
      return db.prepare("UPDATE host_proposals SET status = ?, body = ? WHERE id = ? AND status = 'waiting'").run(status, body, id).changes > 0;
    },
    async reown(from, to) {
      db.prepare("UPDATE host_proposals SET owner = ?, body = json_set(body, '$.owner', ?) WHERE owner = ? AND status = 'waiting'").run(to, to, from);
    },
  };
}
