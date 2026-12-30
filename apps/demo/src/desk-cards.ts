// What the desk card says for each tool: built here on the server, in words
// ready to show, so the card adds nothing up and decides nothing.

import type { BrandLook, PaymentMethod, ScheduleRule } from "@yesdoc/core";

import { inList } from "./html.ts";
import type { DeskCard, DeskRow } from "./desk-view.ts";
import type { Proposal } from "./proposals.ts";
import { slotTime } from "./schedule-view.ts";

const ORDER = { needs: 0, wait: 1, done: 2, off: 3 } as const;
/** What needs the person first, then what is out, then what is done. Newest first in each. */
export const inOrder = (rows: DeskRow[]) =>
  rows.slice().sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || (b.at ?? "").localeCompare(a.at ?? ""));

const with_ = (who?: string) => (who ? ` for ${who}` : "");
/** What pressing an agreement says in the chat, and which one it means. */
export const openIt = (documentId: string, title: string, who?: string) => ({
  say: `Show me “${title}”${with_(who)}.`,
  about: `The person pressed the YesDoc agreement ${documentId} in their list. Open it with get_document.`,
});

export function proposalRow(proposal: Pick<Proposal, "id" | "kind" | "at" | "input">, url: string): DeskRow {
  const who = proposal.input.to?.name, title = proposal.input.title;
  return {
    title,
    ...(who ? { who } : {}),
    state: proposal.kind === "new" ? "ready to send" : proposal.kind === "change" ? "change ready to send" : "revision ready to send",
    tone: "needs",
    at: proposal.at,
    verb: "Review",
    say: `Show me “${title}”${with_(who)} so I can review and send it.`,
    about: `The person pressed the waiting YesDoc proposal ${proposal.id}. Open it with show_proposal. Nothing is sent until they press Send or tell you to.`,
    url,
  };
}

const names = (list: string[]) => (list.length < 3 ? inList(list) : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`);

/** One agreement in the list, from what list_documents already worked out about it. */
export function agreementRow(one: {
  documentId: string; title: string; to: string; at: string; page: string;
  standing: "withdrawn" | "expired" | "signed" | "change" | "out";
  outstanding: { id: string; name: string; status: string; deliveryFailed?: boolean }[];
  signedSoFar: number; signers: number; asks: number; declined?: boolean; term?: { what: string; waiting?: boolean };
  focus?: string; balance?: string; total?: string; remind?: { rev: number }; reminding?: boolean;
}): DeskRow {
  const failed = one.outstanding.filter((s) => s.deliveryFailed).map((s) => s.name);
  const targets = one.outstanding.filter((s) => s.status === "up next");
  const next = targets.map((s) => s.name);
  const needs: [string, string] | undefined =
    one.declined ? ["declined", "Open"]
    : one.asks ? [one.asks === 1 ? "asked for something" : `${one.asks} requests waiting`, "Reply"]
    : one.term?.waiting ? [lower(one.term.what), "Decide"]
    : failed.length ? [`email to ${names(failed)} didn’t go`, "Check"]
    : one.focus && !/ due today$/.test(one.focus) ? [one.focus, "Open"]
    : undefined;
  const plain =
    one.standing === "withdrawn" ? "withdrawn"
    : one.standing === "expired" ? "expired unsigned"
    : one.focus ? one.focus
    : one.standing === "signed" ? (one.balance && one.balance !== "No balance" ? `signed, ${one.balance}` : "signed")
    : one.standing === "change" ? "change waiting to be signed"
    : one.signedSoFar ? `${one.signedSoFar} of ${one.signers} signed${next.length ? `, ${names(next)} next` : ""}`
    : "waiting to be signed";
  return {
    title: one.title,
    who: one.to,
    state: needs?.[0] ?? (one.reminding ? `${plain}, reminders on` : plain),
    tone: needs ? "needs" : one.standing === "signed" ? "done" : one.standing === "withdrawn" || one.standing === "expired" ? "off" : "wait",
    at: one.at,
    ...(one.total ? { amount: one.total } : {}),
    ...(needs ? { verb: needs[1] } : {}),
    ...openIt(one.documentId, one.title, one.to),
    url: one.page,
    ...(!needs && one.remind && next.length ? { remind: { documentId: one.documentId, rev: one.remind.rev, signerIds: targets.map(s => s.id), who: inList(next) } } : {}),
  };
}

/** A sentence that follows "Client name · ". */
const lower = (text: string) => text.replace(/\.$/, "");

export const METHOD_SAYS: Record<PaymentMethod, string> = {
  "e-transfer": "e-Transfer", cheque: "Cheque", cash: "Cash", wire: "Wire", card: "Card", trust: "Held in trust", other: "Other",
} as Record<PaymentMethod, string>;

export function sentCard(o: {
  title: string; from?: string; look?: BrandLook; did: "sent" | "revised" | "proposed"; again?: boolean;
  to: { name: string; email: string; step?: number }[]; cc: string[]; total?: string; mailed?: boolean; later?: string[]; documentId: string; page: string;
}): DeskCard {
  const route = o.to.slice().sort((a, b) => (a.step ?? 1) - (b.step ?? 1));
  const who = names(route.filter(one => !one.step || one.step === 1).map(one => one.name));
  return {
    kind: "done",
    stage: o.again ? "Already sent" : o.did === "sent" ? "Sent" : o.did === "revised" ? "Revision sent" : "Change sent",
    tone: o.mailed === false ? "warn" : "good",
    title: o.title,
    ...(o.from ? { from: o.from } : {}),
    ...(o.look ? { look: o.look } : {}),
    ...(o.later?.length ? { line: `${inList(o.later)} ${o.later.length === 1 ? "is" : "are"} emailed when it’s their turn to sign.` } : {}),
    facts: [
      ...route.map((one) => ({ label: one.step ? `Step ${one.step} · ${one.name}` : one.name, value: one.email })),
      ...(o.cc.length ? [{ label: "Signed copy", value: o.cc.join(", ") }] : []),
      ...(o.total ? [{ label: "Total", value: o.total, strong: true as const }] : []),
    ],
    ...(o.mailed === false ? { warn: `The email didn’t go to everyone. Check the address, or give ${who} the link yourself.` } : {}),
    act: { label: "Open the agreement", url: o.page },
  };
}

export function scheduleCard(title: string, who: string | undefined, rule: ScheduleRule, documentId: string, mailed?: boolean): DeskCard {
  const kind = rule.kind.charAt(0).toUpperCase() + rule.kind.slice(1);
  const stage = { watching: "Allowed", pending: "Asked", confirmed: "Confirmed", reschedule: "Another time", cancelled: "Cancelled", expired: "Expired", superseded: "Replaced" }[rule.status];
  return {
    kind: "done", stage, title, ...(who ? { who: `For ${who}` } : {}),
    tone: rule.status === "cancelled" || rule.status === "expired" || rule.status === "superseded" ? "off" : mailed === false || rule.status === "reschedule" ? "warn" : "good",
    line: rule.status === "watching" ? `One ${rule.kind} time can be offered when it comes in.` : `${kind} time`,
    facts: [
      ...(rule.start ? [{ label: "When", value: slotTime(rule) }] : []),
      { label: "Order", value: rule.reference },
    ],
    ...(mailed === false ? { warn: "The email to them couldn’t be confirmed. Let them know yourself." } : {}),
    // Scheduling answers never carry a link to the agreement.
    act: { label: "Open the agreement", ...openIt(documentId, title, who) },
  };
}
