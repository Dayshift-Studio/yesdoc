// The sender's one follow-up on an agreement nobody has finished signing, and
// the note that it expired. Without them, silence reads like a lost email.
// Each round of emails to signers starts the wait again.

import { dueAfter } from "./reminders.ts";

/** Days without an email about it before the sender hears it is still unsigned. */
export const QUIET_DAYS = 3;

export type Unsigned = {
  /** When a run may next pick it up. */
  dueAt: string;
  /** The revision that went out. A later one has its own row. */
  rev: number;
  /** The sender has had the follow-up. Only the expiry is left to say. */
  told?: boolean;
};

/** The first daily run after the deadline has passed. */
const afterExpiry = (expiresAt: string) => {
  const deadline = new Date(expiresAt), day = dueAfter(deadline, 0);
  return day > deadline.toISOString() ? day : dueAfter(deadline, 1);
};

const expiryOf = (doc: { expiresAt?: string }) => doc.expiresAt && !Number.isNaN(Date.parse(doc.expiresAt)) ? afterExpiry(doc.expiresAt) : undefined;

/** What to keep once signers were emailed, or once the last of those emails has been quiet long enough. */
export function waitFor(doc: { expiresAt?: string }, rev: number, mailedAt: Date): Unsigned {
  const quiet = dueAfter(mailedAt, QUIET_DAYS), expiry = expiryOf(doc);
  return { dueAt: expiry && expiry < quiet ? expiry : quiet, rev };
}

/** What is left to watch after the follow-up: the expiry, when there is one. */
export function afterFollowUp(doc: { expiresAt?: string }, rev: number): Unsigned | undefined {
  const dueAt = expiryOf(doc);
  return dueAt ? { dueAt, rev, told: true } : undefined;
}
