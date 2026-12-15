// One question about a time. Decisions never sign a document, collect a
// payment or mark a contractual obligation complete. The host authenticates
// each caller before using these operations.
import { YesdocError } from "./errors.ts";
import type { FrozenDoc } from "./parts.ts";
import type { DocState } from "./service.ts";

export type EnableSchedule = {
  id: string;
  n: number;
  signerId: string;
  kind: "delivery" | "installation" | "visit";
  reference: string;
};

export type OfferSchedule = {
  id: string;
  eventId: string;
  start: string;
  end: string;
  timeZone: string;
};

export type AnswerSchedule = {
  id: string;
  eventId: string;
  signerId: string;
  answer: "confirmed" | "reschedule";
};

export type ScheduleRule = EnableSchedule & {
  rev: number;
  status: "watching" | "pending" | "confirmed" | "reschedule" | "cancelled" | "expired" | "superseded";
  createdAt: string;
  eventId?: string;
  start?: string;
  end?: string;
  timeZone?: string;
  answeredAt?: string;
};

function identifier(id: string) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

/** Require whole minutes, as shown to the signer, with an explicit offset.
 * Date.parse alone accepts 24:00 and days that roll into the next month. */
function instant(text: string) {
  const day = typeof text === "string" &&
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::00(?:\.0{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(text)?.[1];
  if (!day || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
    throw new YesdocError("bad_schedule", "Give both times in whole minutes as ISO dates and times with a UTC offset or Z.");
  return new Date(text).toISOString();
}

function namedZone(zone: string) {
  if (typeof zone !== "string" || zone.length > 80 || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function enableSchedule(state: DocState, input: EnableSchedule, now: Date, signed?: FrozenDoc): ScheduleRule {
  const { id, n, signerId, kind, reference } = input;
  if (!identifier(id) || typeof reference !== "string" || !/^[A-Za-z0-9#][A-Za-z0-9._#/-]{0,79}$/.test(reference) ||
      !["delivery", "installation", "visit"].includes(kind))
    throw new YesdocError("bad_schedule", "Use a short rule ID, order reference and a delivery, installation or visit.");
  const rules = state.scheduling ?? [];
  const prior = rules.find(rule => rule.id === id);
  if (prior) {
    if (prior.n === n && prior.signerId === signerId && prior.kind === kind && prior.reference === reference) return prior;
    throw new YesdocError("schedule_conflict", "That rule ID already names a different request.");
  }
  if (state.status !== "signed" || !state.signed || state.signed.n !== n || state.rev !== state.signed.rev ||
      !signed?.signers.some(signer => signer.id === signerId)) {
    throw new YesdocError("schedule_unavailable", "Choose a signer on the current, fully signed version.");
  }
  if (rules.some(r => r.status === "watching" || r.status === "pending"))
    throw new YesdocError("schedule_conflict", "Finish or cancel the existing scheduling request first.");
  if (rules.length >= 50)
    throw new YesdocError("schedule_conflict", "This agreement has reached its limit of 50 scheduling requests.");
  return { id, n, signerId, kind, reference, rev: state.rev, createdAt: now.toISOString(), status: "watching" };
}

function findRule(state: DocState, id: string) {
  const rule = state.scheduling?.find(rule => rule.id === id);
  if (!rule) throw new YesdocError("schedule_unavailable", "No matching scheduling rule on this agreement.");
  return rule;
}

export function offerSchedule(state: DocState, input: OfferSchedule, now: Date): ScheduleRule {
  const { id, eventId, timeZone } = input;
  if (!identifier(eventId) || !namedZone(timeZone))
    throw new YesdocError("bad_schedule", "Give a short update ID and an IANA time zone such as America/Edmonton.");
  const start = instant(input.start);
  const end = instant(input.end);
  const rule = findRule(state, id);
  if (rule.eventId === eventId && rule.start === start && rule.end === end && rule.timeZone === timeZone) return rule;
  if (state.scheduling?.some(r => r.eventId === eventId))
    throw new YesdocError("schedule_conflict", "That supplier update was already used on this agreement.");
  if (rule.status === "pending")
    throw new YesdocError("schedule_conflict", "Cancel the existing request and start a new rule to offer another time.");
  if (rule.status !== "watching")
    throw new YesdocError("schedule_closed", "That scheduling rule is no longer active.");
  const span = Date.parse(end) - Date.parse(start);
  if (Date.parse(start) <= now.getTime() || span <= 0 || span > 86_400_000)
    throw new YesdocError("bad_schedule", "Choose a future window of at most 24 hours, with the end after the start.");
  return { ...rule, status: "pending", eventId, start, end, timeZone };
}

export function cancelSchedule(state: DocState, id: string): ScheduleRule {
  const rule = findRule(state, id);
  if (rule.status === "cancelled") return rule;
  if (rule.status !== "watching" && rule.status !== "pending")
    throw new YesdocError("schedule_closed", "That scheduling rule is no longer active.");
  return { ...rule, status: "cancelled" };
}

export function answerSchedule(state: DocState, input: AnswerSchedule, now: Date): ScheduleRule {
  if (input.answer !== "confirmed" && input.answer !== "reschedule")
    throw new YesdocError("bad_schedule", "Confirm this time or ask for another time.");
  const rule = findRule(state, input.id);
  if (rule.signerId !== input.signerId || !rule.eventId || rule.eventId !== input.eventId)
    throw new YesdocError("schedule_unavailable", "This response does not match the signer and time request.");
  if (rule.status !== "pending" || !rule.start || Date.parse(rule.start) <= now.getTime())
    throw new YesdocError("schedule_closed", "This time request is no longer waiting for an answer.");
  return { ...rule, status: input.answer, answeredAt: now.toISOString() };
}
