// Host operations stay separate from the immutable signature record.
// Never store addresses, message bodies, provider errors, IPs or agent notes.
import { sameReminder, type Reminders } from "./reminders.ts";

export type Delivery = {
  rev: number;
  failed: string[]; // signer ids for this revision only
  acceptedAt?: string; // first provider acceptance of an external invitation
  mailedAt?: string; // the latest accepted signing email, to space out reminders
  reminderAt?: string; // reserved before dispatch, even if the provider never confirms
  sending?: true; // reserved, with no outcome recorded yet
  returned?: boolean; // one bit per document, never a reader timeline
  bounces?: number; // emails the provider accepted and later couldn't deliver
  asksUntold?: number[]; // requests whose email to the business was not confirmed
};
export type DeliveryUpdate = { returned: true } | { bounced: string; rev: number } | { ask: number; told: false } | { rev: number; failed: string[]; attempted: string[]; acceptedAt?: string; mailedAt?: string };

export function updateDelivery(previous: Delivery | undefined, event: DeliveryUpdate): Delivery {
  const before = previous ?? { rev: 0, failed: [] };
  if ("returned" in event) return { ...before, returned: true };
  if ("ask" in event) return { ...before, asksUntold: [...new Set([...(before.asksUntold ?? []), event.ask])].slice(-50) };
  if ("bounced" in event) return event.rev !== before.rev || before.failed.includes(event.bounced) ? before
    : { ...before, failed: [...before.failed, event.bounced], bounces: (before.bounces ?? 0) + 1 };
  const result = { ...before };
  if (event.acceptedAt && (!before.acceptedAt || event.acceptedAt < before.acceptedAt)) result.acceptedAt = event.acceptedAt;
  if (event.mailedAt && (!before.mailedAt || event.mailedAt > before.mailedAt)) result.mailedAt = event.mailedAt;
  if (event.rev < before.rev) return result;
  if (event.rev > before.rev) delete result.reminderAt;
  delete result.sending;
  const untried = event.rev === before.rev ? before.failed.filter((id) => !event.attempted.includes(id)) : [];
  return { ...result, rev: event.rev, failed: [...new Set([...untried, ...event.failed])] };
}

/** A reminder goes out at most once a day, counted from the latest signing email. */
const REMIND_EVERY = 24 * 3_600_000;
/** How long an attempt that never reported back holds off a retry. */
const SENDING_FOR = 5 * 60_000;
export const remindedLately = (delivery: Delivery | undefined, now: Date) => {
  return [delivery?.mailedAt ?? delivery?.acceptedAt, delivery?.reminderAt]
    .some(last => last !== undefined && now.getTime() - Date.parse(last) < REMIND_EVERY);
};

export type ReminderAttempt = { at: string; rev: number; scheduled?: Reminders; retry?: boolean };

/** Shared by the page, the assistant and the daily run. Check and persist this result
 * in one transaction. A reservation is not evidence that an email was accepted. */
export function reserveReminder(before: Delivery | undefined, row: Reminders | undefined, attempt: ReminderAttempt): Delivery | undefined {
  const { at, rev, scheduled, retry } = attempt;
  if (scheduled && !sameReminder(row, scheduled)) return;
  if (before && before.rev > rev) return;
  if (retry) {
    // Recover only failed invitations, never race another retry or reminder.
    // Once an attempt has an outcome, a sender can try the failed ones again.
    if (before?.rev !== rev || !before.failed.length) return;
    if (before.sending && before.reminderAt && Date.parse(at) - Date.parse(before.reminderAt) < SENDING_FOR) return;
  } else if (before?.rev === rev && remindedLately(before, new Date(at))) return;
  // Advance the revision even if a replacement has not received their invite yet.
  return { ...before, rev, failed: before?.rev === rev ? before.failed : [], reminderAt: at, sending: true };
}
/** Whether the list offers a reminder: still open, and the last word was over a day ago. */
export const remindable = (delivery: Delivery | undefined, state: { status: string; head: { at: string } }, now: Date) =>
  state.status !== "signed" && state.status !== "withdrawn" && now.getTime() - Date.parse(state.head.at) >= REMIND_EVERY && !remindedLately(delivery, now);

/** A private activation snapshot. Dates are UTC. Omitted milestones are unknown. */
export type FounderActivity = {
  signedIn?: boolean;
  draftAt?: string;
  reviewAt?: string;
  sentAt?: string;
  repeatAt?: string;
  signedAt?: string;
  signedWithoutInvite?: boolean;
  failed: boolean;
  partial: boolean;
};

export const JOB_SAMPLE = 32;
export const SIGNED_SAMPLE = 4;
type Job = { docId: string; createdAt: string; delivery?: Delivery };
type Completion = { at: string; n: number; fingerprint: string };

export async function deliveryActivity(
  jobs: Job[], since: string, until: string, ownerEmail: string,
  completion: (id: string) => Promise<Completion | undefined>,
  frozen: (id: string, n: number) => Promise<{ bytes: string; fingerprint: string } | undefined>,
): Promise<FounderActivity> {
  // One slot per document, including retries, multiple signers and change orders.
  const sample = jobs.slice(0, JOB_SAMPLE);
  const sends = sample.flatMap(({ delivery, createdAt }) => {
    const at = delivery?.acceptedAt;
    return at && at >= since && at >= createdAt && at <= until ? [at] : [];
  }).sort();
  const result: FounderActivity = {
    ...(sends[0] ? { sentAt: sends[0] } : {}),
    ...(sends[1] ? { repeatAt: sends[1] } : {}),
    failed: false,
    partial: jobs.length > JOB_SAMPLE,
  };
  // Only the first fully signed version counts. Later change approvals cannot
  // turn a paper record or a self-signature into client activation.
  let seen = 0;
  for (const job of sample) {
    const signed = await completion(job.docId);
    if (!signed) {
      if (job.delivery?.failed.length) result.failed = true;
      continue;
    }
    if (++seen > SIGNED_SAMPLE) { result.partial = true; break; }
    if (signed.at < job.createdAt || signed.at < since || signed.at > until) continue;
    const version = await frozen(job.docId, signed.n);
    if (!version || version.fingerprint !== signed.fingerprint) { result.partial = true; continue; }
    const doc = JSON.parse(version.bytes) as import("@yesdoc/core").FrozenDoc;
    if (doc.form?.signedOnPaper) continue;
    const from = doc.from.email?.trim().toLowerCase();
    if (!from) { result.partial = true; continue; }
    if (!doc.signers.some(person => {
      const email = person.email.trim().toLowerCase();
      return email && email !== from && email !== ownerEmail.trim().toLowerCase();
    })) continue;
    if (!result.signedAt || signed.at < result.signedAt) {
      result.signedAt = signed.at;
      const invite = job.delivery?.acceptedAt;
      result.signedWithoutInvite = !invite || invite < job.createdAt || invite > signed.at;
    }
  }
  return result;
}
