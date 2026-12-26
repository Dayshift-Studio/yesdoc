// The sender approves everyone in the signing order. Moving to the next
// person is expected, moving reminders to a new address needs another yes.
import { createHash } from "node:crypto";

import type { Doc, DocState } from "@yesdoc/core";

import { normalEmail } from "./accounts.ts";
import type { Delivery } from "./delivery.ts";
import { dueAfter, type Reminders } from "./reminders.ts";

/** Keep email addresses out of reminder rows. Scope the digest to this agreement. */
export function reminderAudience(id: string, doc: Pick<Doc, "from" | "signers">): string {
  return createHash("sha256").update(JSON.stringify([
    id, normalEmail(doc.from.email ?? ""), doc.signers.map(s => normalEmail(s.email)).sort(),
  ])).digest("hex");
}

/** Revisions of one change share approval. Withdrawing that change and
 * proposing another one never transfers the signing reminder schedule. */
export function signingAudience(state: DocState, doc: Doc) {
  const scope = state.change ? `${state.docId}/change/${state.change.proposedRev}` : state.docId;
  return reminderAudience(scope, doc);
}

/** The signing turn can change without a new revision. One signer on
 * one revision is the only unambiguous confirmation from an older client. */
export function sameReminderTargets(doc: Pick<Doc, "signers">, targets: Doc["signers"], approved: unknown): boolean {
  if (approved === undefined) return doc.signers.length === 1;
  return Array.isArray(approved) && approved.length === targets.length && targets.every(s => approved.includes(s.id));
}

export function currentReminders(row: Reminders | undefined, doc: Doc, state: DocState, delivery?: Delivery): Reminders | undefined {
  if (!row || row.left <= 0 || row.after !== (state.signed?.n ?? 0) || row.audience !== signingAudience(state, doc)) return;
  // A manual reminder or next-turn invite can postpone the next automatic
  // email before the scheduler has had a chance to persist the new date.
  const last = delivery?.mailedAt ?? delivery?.acceptedAt;
  const dueAt = last && dueAfter(new Date(last), row.every);
  return dueAt && dueAt > row.dueAt ? { ...row, dueAt } : row;
}
