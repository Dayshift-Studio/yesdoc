// An agreement an assistant is building while someone talks to it. A draft
// may be unfinished. Each batch of moves makes a new revision, and the live
// page at /live/<id> redraws when the revision changes. The person's own
// clicks on that page (a package picked, a line ticked) are kept beside it,
// so the assistant can see them. Nothing here reaches a signer: a finished
// draft becomes a proposal a person reviews and sends.

import type { DatabaseSync } from "node:sqlite";

import { checkPayments, type StepPayment } from "@yesdoc/core";
import { draftShape, type Answers, type Change, type Doc, type DraftInput } from "@yesdoc/schema";

export type Draft = {
  /** Its address, which is also the key to see it: 22 characters, unguessable. */
  id: string;
  owner: string;
  rev: number;
  input: DraftInput;
  /** An unresolved rate or scope belongs to the draft, never to the signer’s copy. */
  taxCheck?: string;
  /** What the last moves changed, said for people and marked on the page. */
  lit: Change[];
  /** What the person tried on the live page, last first. */
  answers: Answers;
  /** When the person last tried something on the page. */
  answeredAt?: string;
  at: string;
  /** The proposal it became, once it went for review. */
  proposalId?: string;
  /** The draft revision that was linked to this proposal, before the link itself advanced rev. */
  proposedFromRev?: number;
  /** The agreement already sent that this draft changes: proposing it makes a revision, or a change order once signed. */
  revises?: { docId: string; baseRev: number; title: string; requestId?: number };
  /** The usual it started from. With `tweak`, the draft is that usual itself: what it says now is what the next one starts from. */
  usual?: { key: string; name: string; tweak?: boolean };
  /** The conversation it was built in, when it was built in YesDoc's own chat. */
  chat?: { role: "person" | "assistant"; text: string; at: string }[];
};

/** A valid document can still omit a tax instruction from the sender, or ask
 * for payments its total doesn't cover. A change to a signed agreement is held
 * against the money already on it, so without `payments` that waits until it
 * is proposed. */
export function reviewDraft(draft: Draft, defaults: { date: string; id?: string; payments?: readonly StepPayment[] }) {
  const { payments, ...rest } = defaults;
  const shape = draftShape(draft.input, rest);
  // A part left off the page may be the lines the payments come from.
  if (!shape.left.length && (payments || !draft.revises))
    shape.problems.push(...checkPayments(shape.doc, payments).problems.map((p) => ({
      ...p, at: p.at.replace(/^parts\[(\d+)\]/, (_, i: string) => shape.doc.parts[Number(i)]!.id),
    })));
  if (draft.taxCheck) shape.problems.unshift({ at: "tax", problem: draft.taxCheck });
  return shape;
}

/** Only an explicit tax edit (including tax: null) resolves the question.
 * The caller has already checked these moves with applyMoves. */
export function taxAfterEdit(draft: Draft, moves: unknown) {
  return Array.isArray(moves) && moves.some(m => m.op === "set_doc" && Object.hasOwn(m.fields, "tax"))
    ? undefined : draft.taxCheck;
}

export interface Drafts {
  get(id: string): Promise<Draft | undefined>;
  add(draft: Draft): Promise<void>;
  /** What the person tried on the page since `next` was read is kept.
   * Saves `next` only if the draft is still at `rev` (and `next.rev` is `rev + 1`): false when someone else moved it first. */
  save(rev: number, next: Draft): Promise<boolean>;
  /** Keeps what the person tried on the page, without a new revision. */
  tried(id: string, answers: Answers, at: string): Promise<void>;
  /** How many one business has made since a time, to cap a runaway assistant. */
  countSince(owner: string, since: string): Promise<number>;
  /** Newest drafts for one business, so an unfinished draft can be picked back up from /business. */
  recent?(owner: string, limit: number): Promise<Draft[]>;
  /** Hands every draft of one business to another (a guest confirming its email). */
  reown(from: string, to: string): Promise<void>;
  /** The draft's revision alone, or undefined when there is no such draft. */
  rev?(id: string): Promise<number | undefined>;
  /** Answers as soon as the draft is past revision `since` (with the new one), or after `ms` with `since`;
   * undefined when there is no such draft. The live page waits on this instead of asking every second. */
  waitForRev?(id: string, since: number, ms: number, signal?: AbortSignal): Promise<number | undefined>;
}

/** An agreement already sent, as a draft to change: everything but its address. */
export function draftFrom(doc: Doc): DraftInput {
  const { id: _id, yesdoc: _version, ...rest } = structuredClone(doc) as Doc & { yesdoc?: unknown };
  return rest;
}

/** The line a signer is shown about a revision or change order made from a draft, when the sender gave none: what changed, briefly. */
export function noteOf(changed: { say: string }[]): string {
  const said = changed.slice(0, 3).map((one) => one.say.replace(/\.$/, ""));
  const more = changed.length > 3 ? `, and ${changed.length - 3} more ${changed.length - 3 === 1 ? "change" : "changes"}` : "";
  const note = `${said.join("; ")}${more}.`;
  return note.length > 500 ? `${note.slice(0, 497)}...` : note;
}

/** Drafts one business may start in a day. */
export const MAX_DRAFTS_A_DAY = 200;

export function memoryDrafts(): Drafts {
  const all = new Map<string, Draft>();
  return {
    get: async (id) => (all.has(id) ? structuredClone(all.get(id)!) : undefined),
    add: async (draft) => void all.set(draft.id, structuredClone(draft)),
    async save(rev, next) {
      const now = all.get(next.id);
      if (!now || now.rev !== rev || next.rev !== rev + 1) return false;
      all.set(next.id, structuredClone(now.answeredAt ? { ...next, answers: now.answers, answeredAt: now.answeredAt } : next));
      return true;
    },
    async tried(id, answers, at) {
      const now = all.get(id);
      if (now) all.set(id, { ...now, answers: structuredClone(answers), answeredAt: at });
    },
    countSince: async (owner, since) => [...all.values()].filter((draft) => draft.owner === owner && draft.at >= since).length,
    recent: async (owner, limit) =>
      [...all.values()]
        .filter((draft) => draft.owner === owner)
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
        .slice(0, limit)
        .map((draft) => structuredClone(draft)),
    async reown(from, to) {
      for (const [id, draft] of all) if (draft.owner === from) all.set(id, { ...draft, owner: to });
    },
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteDrafts(db: DatabaseSync): Drafts {
  db.exec("CREATE TABLE IF NOT EXISTS host_drafts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, rev INTEGER NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL) STRICT");
  const read = (row: Record<string, unknown> | undefined) => (row ? (JSON.parse(String(row.body)) as Draft) : undefined);
  return {
    get: async (id) => read(db.prepare("SELECT body FROM host_drafts WHERE id = ?").get(id)),
    async add(draft) {
      db.prepare("INSERT INTO host_drafts (id, owner, rev, created_at, body) VALUES (?, ?, ?, ?, ?)").run(draft.id, draft.owner, draft.rev, draft.at, JSON.stringify(draft));
    },
    async save(rev, next) {
      if (next.rev !== rev + 1) return false;
      return db.prepare(`UPDATE host_drafts SET rev = ?1, body = CASE WHEN json_extract(body, '$.answeredAt') IS NULL THEN ?2
        ELSE json_set(?2, '$.answers', json_extract(body, '$.answers'), '$.answeredAt', json_extract(body, '$.answeredAt')) END WHERE id = ?3 AND rev = ?4`).run(next.rev, JSON.stringify(next), next.id, rev).changes > 0;
    },
    async tried(id, answers, at) {
      db.prepare("UPDATE host_drafts SET body = json_set(body, '$.answers', json(?), '$.answeredAt', ?) WHERE id = ?").run(JSON.stringify(answers), at, id);
    },
    countSince: async (owner, since) => Number((db.prepare("SELECT COUNT(*) AS n FROM host_drafts WHERE owner = ? AND created_at >= ?").get(owner, since) as { n: number }).n),
    recent: async (owner, limit) =>
      db
        .prepare("SELECT body FROM host_drafts WHERE owner = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
        .all(owner, limit)
        .map((row) => read(row as Record<string, unknown>)!),
    async reown(from, to) {
      db.prepare("UPDATE host_drafts SET owner = ?, body = json_set(body, '$.owner', ?) WHERE owner = ?").run(to, to, from);
    },
  };
}
