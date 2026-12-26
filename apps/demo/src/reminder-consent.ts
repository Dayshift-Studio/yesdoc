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

export function currentReminders(row: Reminders | undefined, doc: Doc, state: DocState, delivery?: Delivery): Reminders | undefined {
  if (!row || row.after !== (state.signed?.n ?? 0) || row.audience !== reminderAudience(state.docId, doc)) return;
  // A manual reminder or next-turn invite can postpone the next automatic
  // email before the scheduler has had a chance to persist the new date.
  const last = delivery?.mailedAt ?? delivery?.acceptedAt;
  const dueAt = last && dueAfter(new Date(last), row.every);
  return dueAt && dueAt > row.dueAt ? { ...row, dueAt } : row;
}
