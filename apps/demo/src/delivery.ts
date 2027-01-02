// Host operations stay separate from the immutable signature record.
// Never store addresses, message bodies, provider errors, IPs or agent notes.
import { sameReminder, type Reminders } from "./reminders.ts";

type Round = { signer: string; round: number };
type Invitation = Round & {
  // Present only on a confirmed bounce. A timestamp reserves the sender
  // notice, zero releases it after a mail outage, "sent" closes it.
  notice?: number | "sent";
};
export type Delivery = {
  rev: number;
  failed: string[]; // signer ids for this revision only
  acceptedAt?: string; // first provider acceptance of an external invitation
  mailedAt?: string; // the latest accepted signing email, to space out reminders
  reminderAt?: string; // reserved before dispatch, even if the provider never confirms
  sending?: true; // reserved, with no outcome recorded yet
  returned?: boolean; // one bit per document, never a reader timeline
  bounces?: number; // emails the provider accepted and later couldn't deliver
  invitations?: Invitation[]; // at most the latest attempt per signer on this revision
  asksUntold?: number[]; // requests whose email to the business was not confirmed
};
export type DeliveryUpdate =
  | { returned: true }
  | { ask: number; told: false }
  | { bounced: string; rev: number; round?: number; at?: number }
  | { noticeFor: string; rev: number; round: number; at: number; sent: boolean }
  | { rev: number; failed: string[]; attempted: string[]; acceptedAt?: string; mailedAt?: string; rounds?: Round[] };

function atRevision(before: Delivery, rev: number): Delivery {
  if (rev === before.rev) return before;
  const { reminderAt, sending, invitations, bounces, ...shared } = before;
  return { ...shared, rev, failed: [] };
}

/** The first per-signer write must carry over every *other* outstanding
 * retry key too. A pre-upgrade shared count tells us the key, not whose
 * email bounced. Leave their notices unset until the provider confirms. */
function attempts(delivery: Delivery): Invitation[] {
  if (delivery.invitations) return delivery.invitations;
  const round = delivery.bounces ?? 0;
  return round ? delivery.failed.map(signer => ({ signer, round })) : [];
}

export function cameBack(delivery: Delivery | undefined, signer: string) {
  return delivery?.invitations?.some(one => one.signer === signer && one.notice !== undefined) ?? false;
}

/** An uncertain send retries the same provider key. Only a confirmed bounce
 * or an explicitly new reminder starts a new round, for this signer alone. */
export function invitationRound(before: Delivery | undefined, rev: number, signer: string, reminder: boolean) {
  const one = before?.rev === rev ? attempts(before).find(i => i.signer === signer) : undefined;
  return (one?.round ?? 0) + (reminder || one?.notice !== undefined ? 1 : 0);
}

export function updateDelivery(previous: Delivery | undefined, event: DeliveryUpdate): Delivery {
  const before: Delivery = previous ?? { rev: 0, failed: [] };
  if ("returned" in event) return { ...before, returned: true };
  if ("ask" in event) return { ...before, asksUntold: [...new Set([...(before.asksUntold ?? []), event.ask])].slice(-50) };
  if ("noticeFor" in event) {
    const one = before.invitations?.find(i => i.signer === event.noticeFor);
    if (event.rev !== before.rev || one?.round !== event.round || one.notice !== event.at) return before;
    return { ...before, invitations: before.invitations!.map(i => i === one ? { ...i, notice: event.sent ? "sent" : 0 } : i) };
  }
  if ("bounced" in event) {
    if (event.rev < before.rev) return before;
    const current = atRevision(before, event.rev);
    const invitations = attempts(current);
    const { bounced: signer, round = 0, at = 0 } = event;
    const last = invitations.find(i => i.signer === signer);
    if (last && last.round > round) return before;
    const notice = last?.round === round ? last.notice : undefined;
    if (notice === "sent") return before;
    if (notice !== undefined && (!at || (notice > 0 && at - notice < SENDING_FOR))) return before;
    return {
      ...current, failed: [...new Set([...current.failed, signer])],
      bounces: (current.bounces ?? 0) + (notice === undefined ? 1 : 0),
      invitations: [...invitations.filter(i => i !== last), { signer, round, notice: at }],
    };
  }
  const result = { ...atRevision(before, Math.max(before.rev, event.rev)) };
  if (event.acceptedAt && (!before.acceptedAt || event.acceptedAt < before.acceptedAt)) result.acceptedAt = event.acceptedAt;
  if (event.mailedAt && (!before.mailedAt || event.mailedAt > before.mailedAt)) result.mailedAt = event.mailedAt;
  if (event.rev < before.rev) return result;
  delete result.sending;
  const failed = new Set(result.failed);
  for (const signer of event.attempted) {
    const round = event.rounds?.find(i => i.signer === signer)?.round ?? 0;
    const last = result.invitations?.find(i => i.signer === signer);
    // A signed provider callback can beat our own acceptance receipt.
    if (last && (last.round > round || (last.round === round && last.notice !== undefined))) continue;
    if (round) result.invitations = [...attempts(result).filter(i => i.signer !== signer), { signer, round }];
    if (event.failed.includes(signer)) failed.add(signer);
    else failed.delete(signer);
  }
  // A failure during preparation can occur before the provider was called.
  for (const id of event.failed) if (!event.attempted.includes(id)) failed.add(id);
  return { ...result, failed: [...failed] };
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
  return { ...atRevision(before ?? { rev, failed: [] }, rev), reminderAt: at, sending: true };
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
