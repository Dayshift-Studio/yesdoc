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
  /** An early end both sides agreed to on the understanding that payments due
   * after it stop. Early ends agreed before this was said leave them as signed. */
  stopsLater?: true;
};
type Offer = Pick<TermEvent, "action" | "intent" | "ends" | "summary" | "stopsLater"> & { label: string };
export type CurrentTerm = {
  id: string;
  key: string;
  today: string;
  /** The time zone its days are counted in. */
  timeZone?: string;
  ends: string;
  status: "Renews" | "Ends" | "Ended";
  /** The last day to give notice, and the day the agreement then ends. Once
   * the day for this period has passed, it is the day for the next one. */
  noticeBy?: string;
  noticeEnds?: string;
  /** The last day it is sure to run: monthly payments are owed up to here. */
  through: string;
  /** Other payments due after this day stopped with an agreed early end. */
  stopsAfter?: string;
  pending?: TermEvent;
  history: TermEvent[];
  offers: Record<TermSide, Offer[]>;
};

// Keep decisions across price-only amendments. A changed term, start date
// or counterparty must never inherit another term's notice.
export function termKey(id: string, term: SettledTerm, email: string) {
  return fingerprint([id, term.starts, term.months, term.renews, term.noticeDays ?? null, email.toLowerCase(), ...(term.renewMonths ? [term.renewMonths] : [])]);
}

export function currentTerm(id: string, term: SettledTerm, today: string, key: string, events: TermEvent[], version: number, canAct: boolean, pays = false): CurrentTerm {
  const history = events.filter(event => event.key === key);
  const last = history.at(-1);
  const decision = history.findLast(e => e.action === "notice" || e.action === "accept");
  let ends = decision?.ends ?? term.ends!;
  const renewing = term.renews && !decision;
  // Always count from the original start so February cannot shift a Jan 31 anchor.
  const again = term.renewMonths ?? term.months;
  const boundary = (period: number) => addDays(addMonths(term.starts!, term.months + again * (period - 1)), -1);
  const after = (date: string) => {
    const distance = (Number(date.slice(0, 4)) - Number(term.starts!.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(term.starts!.slice(5, 7));
    let period = Math.max(1, Math.floor((distance - term.months) / again) + 1);
    while (boundary(period) <= date) period++;
    return boundary(period);
  };
  if (renewing && ends < today) ends = after(addDays(today, -1));
  const ended = ends < today;
  const days = !ended && decision?.intent !== "notice" && decision?.intent !== "end" ? term.noticeDays : undefined;
  // The end that notice given today would bring. Too late for this period, it is the next one's.
  const stop = renewing && days !== undefined && today > addDays(ends, -days) ? after(addDays(today, days - 1)) : ends;
  const noticeBy = days !== undefined ? addDays(stop, -days) : undefined;
  const result: CurrentTerm = { id, key, today, ends, status: ended ? "Ended" : renewing ? "Renews" : "Ends",
    ...(noticeBy ? { noticeBy, noticeEnds: stop } : {}), through: stop, ...(decision?.stopsLater ? { stopsAfter: decision.ends } : {}), history, offers: { sender: [], signer: [] } };
  if (ended) return result;
  // A proposal expires on a new signed version or when its original period lapses.
  if (last && last.version === version && (last.action === "renew" || last.action === "end") &&
      (last.intent === "renew" ? last.ends === after(ends) : last.ends === ends)) result.pending = last;
  if (!canAct || decision?.intent === "end") return result;
  for (const side of ["sender", "signer"] as const) {
    const offers = result.offers[side];
    // Notice is independent of mutual consent. A pending request cannot block it.
    if (renewing) {
      offers.push({ action: "notice", intent: "notice", ends: stop, label: "Give notice", summary: `Give notice that the agreement will not renew after ${stop}.` });
    } else if (noticeBy && today < noticeBy && today >= term.starts!) {
      const early = addDays(today, term.noticeDays!);
      offers.push({ action: "notice", intent: "notice", ends: early, label: "Give notice", summary: `Give ${term.noticeDays} days’ notice to end the agreement on ${early}.` });
    }
    if (result.pending) {
      const { intent } = result.pending;
      // Only what the other side asked for: a request made before payments were mentioned doesn't stop them.
      const stops = result.pending.stopsLater ? { stopsLater: true as const } : {};
      const what = intent === "renew" ? `extend through ${result.pending.ends}` : "end on approval";
      if (result.pending.side === side) {
        offers.push({ action: "withdraw", intent, ends, label: "Withdraw request", summary: `Withdraw the request to ${what}.` });
      } else {
        offers.push({ action: "accept", intent, ends: intent === "renew" ? result.pending.ends : today,
          label: intent === "renew" ? "Approve renewal" : "Approve early end",
          summary: intent === "renew" ? `Agree to extend the current terms through ${result.pending.ends}.` : `Agree to end the agreement on ${today}.${result.pending.stopsLater ? " Payments due after that day stop." : ""}`, ...stops });
        offers.push({ action: "decline", intent, ends, label: "Decline request", summary: `Decline the request to ${what}.` });
      }
      continue;
    }
    if (!term.renews && decision?.intent !== "notice") {
      const next = after(ends);
      offers.push({ action: "renew", intent: "renew", ends: next, label: "Request renewal", summary: `Request an extension on the same terms through ${next}. The other side must agree.` });
    }
    if (today >= term.starts! && today < ends) offers.push({ action: "end", intent: "end", ends, label: "Request early end",
      summary: `Request an early end effective on the day the other side agrees.${pays ? " Payments due after that day stop." : ""}`, ...(pays ? { stopsLater: true as const } : {}) });
  }
  return result;
}

/** What someone did about the term, to follow their name: "gave notice", "asked to renew through 2027-05-31". */
export function termAct({ action, intent, ends }: Pick<TermEvent, "action" | "intent" | "ends">): string {
  const renewal = intent === "renew";
  switch (action) {
    case "notice": return "gave notice";
    case "renew": return `asked to renew through ${ends}`;
    case "end": return "asked to end the agreement early";
    case "accept": return renewal ? `agreed to renew through ${ends}` : `agreed to end the agreement on ${ends}`;
    case "decline": return `declined to ${renewal ? "renew" : "end the agreement early"}`;
    case "withdraw": return `withdrew the request to ${renewal ? "renew" : "end the agreement early"}`;
  }
}

/** The same, as a sentence for the other side: "Sam Rivera gave notice. The agreement ends 2027-05-31." */
export function termSaid(event: Pick<TermEvent, "action" | "intent" | "ends">, who: string): string {
  return `${who} ${termAct(event)}.${event.action === "notice" ? ` The agreement ends ${event.ends}.` : ""}`;
}

export type TermNews = { at: string; what: string; waiting: boolean };

/** What the other side did about this term, newest first. `waiting` is a request still to be answered. */
export function termNews(term: Pick<CurrentTerm, "history" | "pending">, from: TermSide, who: string): TermNews[] {
  return term.history.filter((event) => event.side === from).map((event) => ({ at: event.at, what: termSaid(event, who), waiting: event === term.pending })).reverse();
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
