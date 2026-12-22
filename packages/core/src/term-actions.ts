import { fingerprint } from "./canonical.ts";
import { addDays, addMonths, type SettledTerm } from "@yesdoc/schema";

export type TermSide = "sender" | "signer";
type Intent = "notice" | "renew" | "end";
type Action = Intent | "accept" | "decline" | "withdraw";
export type TermEvent = {
  key: string;
  version: number;
  at: string;
  side: TermSide;
  action: Action;
  intent: Intent;
  ends: string;
  summary: string;
};
type Offer = Pick<TermEvent, "action" | "intent" | "ends" | "summary"> & { label: string };
export type CurrentTerm = {
  id: string;
  key: string;
  today: string;
  /** The time zone its days are counted in. */
  timeZone?: string;
  ends: string;
  status: "Renews" | "Ends" | "Ended";
  noticeBy?: string;
  pending?: TermEvent;
  history: TermEvent[];
  offers: Record<TermSide, Offer[]>;
};

// Keep decisions across price-only amendments. A changed term, start date
// or counterparty must never inherit another term's notice.
export function termKey(id: string, term: SettledTerm, email: string) {
  return fingerprint([id, term.starts, term.months, term.renews, term.noticeDays ?? null, email.toLowerCase()]);
}

export function currentTerm(id: string, term: SettledTerm, today: string, key: string, events: TermEvent[], version: number, canAct: boolean): CurrentTerm {
  const history = events.filter(event => event.key === key);
  const last = history.at(-1);
  const decision = history.findLast(e => e.action === "notice" || e.action === "accept");
  let ends = decision?.ends ?? term.ends!;
  const renewing = term.renews && !decision;
  // Always count from the original start so February cannot shift a Jan 31 anchor.
  const boundary = (period: number) => addDays(addMonths(term.starts!, term.months * period), -1);
  const after = (date: string) => {
    const distance = (Number(date.slice(0, 4)) - Number(term.starts!.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(term.starts!.slice(5, 7));
    let period = Math.max(1, Math.floor(distance / term.months));
    while (boundary(period) <= date) period++;
    return boundary(period);
  };
  if (renewing && ends < today) ends = after(addDays(today, -1));
  const ended = ends < today;
  const noticeBy = !ended && decision?.intent !== "notice" && decision?.intent !== "end" && term.noticeDays !== undefined
    ? addDays(ends, -term.noticeDays) : undefined;
  const result: CurrentTerm = { id, key, today, ends, status: ended ? "Ended" : renewing ? "Renews" : "Ends",
    ...(noticeBy ? { noticeBy } : {}), history, offers: { sender: [], signer: [] } };
  if (ended) return result;
  // A proposal expires on a new signed version or when its original period lapses.
  if (last && last.version === version && (last.action === "renew" || last.action === "end") &&
      (last.intent === "renew" ? last.ends === after(ends) : last.ends === ends)) result.pending = last;
  if (!canAct || decision?.intent === "end") return result;
  for (const side of ["sender", "signer"] as const) {
    const offers = result.offers[side];
    // Notice is independent of mutual consent. A pending request cannot block it.
    if (renewing) {
      const stop = noticeBy && today > noticeBy ? after(addDays(today, term.noticeDays! - 1)) : ends;
      offers.push({ action: "notice", intent: "notice", ends: stop, label: "Give notice", summary: `Give notice that the agreement will not renew after ${stop}.` });
    } else if (noticeBy && today < noticeBy && today >= term.starts!) {
      const stop = addDays(today, term.noticeDays!);
      offers.push({ action: "notice", intent: "notice", ends: stop, label: "Give notice", summary: `Give ${term.noticeDays} days’ notice to end the agreement on ${stop}.` });
    }
    if (result.pending) {
      const { intent } = result.pending;
      const what = intent === "renew" ? `extend through ${result.pending.ends}` : "end on approval";
      if (result.pending.side === side) {
        offers.push({ action: "withdraw", intent, ends, label: "Withdraw request", summary: `Withdraw the request to ${what}.` });
      } else {
        offers.push({ action: "accept", intent, ends: intent === "renew" ? result.pending.ends : today,
          label: intent === "renew" ? "Approve renewal" : "Approve early end",
          summary: intent === "renew" ? `Agree to extend the current terms through ${result.pending.ends}.` : `Agree to end the agreement on ${today}.` });
        offers.push({ action: "decline", intent, ends, label: "Decline request", summary: `Decline the request to ${what}.` });
      }
      continue;
    }
    if (!term.renews && decision?.intent !== "notice") {
      const next = after(ends);
      offers.push({ action: "renew", intent: "renew", ends: next, label: "Request renewal", summary: `Request an extension on the same terms through ${next}. The other side must agree.` });
    }
    if (today >= term.starts! && today < ends) offers.push({ action: "end", intent: "end", ends, label: "Request early end",
      summary: "Request an early end effective on the day the other side agrees." });
  }
  return result;
}

/** These URLs select a proposal only. The browser verifies the party and
 * binds confirmation to the reviewed snapshot, independently of the URL.
 * An offer names the dates it depends on, so a link lasts as long as its
 * offer reads the same. */
export function termReviews(docId: string, version: number, term: CurrentTerm, side: TermSide) {
  return term.offers[side].map(offer => {
    const token = fingerprint([docId, version, side, term.key, term.history.length, offer]);
    return { ...offer, token, path: `${side === "sender" ? "/business" : ""}/d/${docId}/term/${token}` };
  });
}
