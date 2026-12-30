// The record: the agreement's history as both sides and their agents read
// it. Every line of the hash-chained log, in order, with who moved (which
// side, a person on the page or their agent), what each revision changed
// against the one before it, and the locked copy of each version that was
// signed (its fingerprint and the sealed file's hash).
//
// Only what both sides may see goes in: no IP addresses, browsers, code ids
// or full email addresses. The business's own page still shows its full log.

import { methodSays, type PaymentMethod } from "./obligations.ts";
import type { Change, Doc } from "@yesdoc/schema";
import { changes } from "@yesdoc/schema";

import { maskEmail } from "./codes.ts";
import type { LogCheck } from "./log.ts";
import type { LogLine } from "./store.ts";
import type { ScheduleRule } from "./scheduling.ts";

export type RecordActor = { side: "business" | "signer"; via: "page" | "card" | "agent" | "api"; agent?: string; drafted?: "agent" };

export type RecordEntry = {
  seq: number;
  at: string;
  kind: string;
  /** What happened, in a sentence. */
  says: string;
  /** Who did it, when the line says (lines written before 2026-12-07 don't). */
  by?: RecordActor;
  /** The revision this line made or names. */
  rev?: number;
  /** The version (frozen, signed) this line names. */
  n?: number;
  /** For a revision, change order or written-out ask: what it changes against the agreement before it. */
  changes?: Change[];
  /** For a frozen or signed version: the fingerprint of the locked copy. */
  fingerprint?: string;
  /** For a signature: the SHA-256 of the sealed PDF. */
  sealed?: string;
};

export type AgreementRecord = {
  docId: string;
  /** The log checks out: every line follows the one before and none was changed. */
  intact: boolean;
  /** The newest line's hash: each signature page prints the head it was signed on. */
  head: string;
  entries: RecordEntry[];
  /** The version that stands, locked: what was signed, exactly. */
  signed?: { n: number; fingerprint: string; sealed: string; at: string };
};

const asActor = (value: unknown): RecordActor | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const a = value as Record<string, unknown>;
  if ((a.side !== "business" && a.side !== "signer") || !["page", "card", "agent", "api"].includes(a.via as string)) return undefined;
  return { side: a.side, via: a.via as RecordActor["via"], ...(typeof a.agent === "string" && a.agent ? { agent: a.agent } : {}), ...(a.drafted === "agent" ? { drafted: "agent" as const } : {}) };
};

/** Who did it, in words: "Dayshift Studio", "Dayshift Studio’s agent (Claude)", "Northwind Builds’ agent". */
export function byWords(by: RecordActor | undefined, names: { business: string; signer: string }): string {
  if (!by) return "";
  const who = by.side === "business" ? names.business : names.signer;
  if (by.via === "agent") return `${/s$/i.test(who) ? `${who}’` : `${who}’s`} agent${by.agent ? ` (${by.agent})` : ""}`;
  if (by.via === "api") return `${who}, through the API`;
  if (by.via === "card") return `${who}, in their AI chat`;
  return by.drafted ? `${who}, from a draft their AI wrote` : who;
}

/** Builds the record from the log. `readDoc` reads a kept draft by its hash. */
export async function recordOf(docId: string, lines: LogLine[], check: LogCheck, readDoc: (sha: string) => Promise<Doc>, audience: "full" | "shared" = "full"): Promise<AgreementRecord> {
  const privateRequests = new Set<number>();
  const declines = new Set<unknown>();
  const entries: RecordEntry[] = [];
  const revs = new Map<number, string>();
  let inForce: string | undefined;
  let signedDraft: string | undefined;
  let frozenRev: number | undefined;
  let signed: AgreementRecord["signed"];
  const diff = async (before: string | undefined, after: string) => (before && before !== after ? changes(await readDoc(before), await readDoc(after)) : []);

  for (const line of lines) {
    const d = line.data;
    const by = asActor(d.actor);
    const base = { seq: line.seq, at: line.at, kind: line.kind, ...(by ? { by } : {}) };
    const num = (key: string) => (typeof d[key] === "number" ? (d[key] as number) : undefined);
    const text = (key: string) => (typeof d[key] === "string" ? (d[key] as string) : "");
    // The shared audit trail contains the decision, not the signer's private
    // explanation or an unaccepted proposal. The original log remains intact.
    if (audience === "shared" && typeof d.r === "number") {
      if (line.kind === "asked" && d.signerId) privateRequests.add(d.r);
      if (d.declines) declines.add(d.r);
      if (privateRequests.has(d.r) && ["asked", "ask.declined", "ask.replied"].includes(line.kind)) {
        const outcome = line.kind === "asked" ? "submitted" : line.kind === "ask.declined" ? "declined" : "answered";
        entries.push({ ...base, says: d.declines ? "A signer declined." : `Change request ${d.r} ${outcome}.` });
        continue;
      }
    }
    const closed = Array.isArray(d.supersedes) && d.supersedes.length
      ? `${/[.?!]$/.test(text("note")) ? "" : "."} Superseded change ${d.supersedes.length === 1 ? "request" : "requests"} ${d.supersedes.join(", ")}.`
      : "";
    switch (line.kind) {
      case "sent":
        revs.set(1, text("draft"));
        inForce = text("draft");
        entries.push({ ...base, rev: 1, says: `Sent${text("note") ? `: ${text("note")}` : ""}` });
        break;
      case "revised": {
        const before = inForce;
        inForce = text("draft");
        revs.set(num("rev")!, inForce);
        entries.push({ ...base, rev: num("rev"), says: `Revised to revision ${num("rev")}${d.answers ? `, as asked in ask ${d.answers}` : ""}: ${text("note")}${closed}`, changes: await diff(before, inForce) });
        break;
      }
      case "change.proposed": {
        inForce = text("draft");
        revs.set(num("rev")!, inForce);
        entries.push({ ...base, rev: num("rev"), says: `Change order ${num("k")} proposed${d.answers ? `, as asked in ask ${d.answers}` : ""}: ${text("note")}${closed}`, changes: await diff(signedDraft, inForce) });
        break;
      }
      case "change.withdrawn":
        inForce = signedDraft;
        entries.push({ ...base, says: `Change order ${num("k")} withdrawn. The signed version stands${closed}` });
        break;
      case "withdrawn":
        entries.push({ ...base, says: `Agreement withdrawn before everyone signed${text("note") ? `: ${text("note")}` : ""}` });
        break;
      case "request.code":
        entries.push({ ...base, says: "A verification code was requested for a change request." });
        break;
      case "asked": {
        if (d.declines) declines.add(d.r);
        const wanted = text("draft");
        entries.push({ ...base, rev: num("rev"), says: d.declines ? `Declined: ${text("text")}` : `Asked for a change (ask ${num("r")}): ${text("text")}`, ...(wanted ? { changes: await diff(revs.get(num("rev")!) ?? inForce, wanted) } : {}) });
        break;
      }
      case "ask.withdrawn":
        entries.push({ ...base, says: declines.has(d.r) ? "The signer who declined can sign again." : `Change request ${num("r")} withdrawn by the requester.` });
        break;
      case "ask.declined":
        entries.push({ ...base, says: `Change request ${num("r")} declined. ${text("note")}` });
        break;
      case "ask.replied":
        entries.push({ ...base, says: `Answered ask ${num("r")}: ${text("note")}` });
        break;
      case "frozen":
        frozenRev = num("rev");
        entries.push({ ...base, rev: frozenRev, n: num("n"), fingerprint: text("fingerprint"), says: `Went to sign revision ${frozenRev}: version ${num("n")} locked` });
        break;
      case "code.sent":
        entries.push({ ...base, n: num("n"), says: d.demo ? "A code was shown on screen (demo)" : `A one-time code was sent to ${text("to") ? maskEmail(text("to")) : "the signer"}` });
        break;
      case "code.unsent":
        entries.push({ ...base, says: "A code could not be delivered" });
        break;
      case "code.wrong":
        entries.push({ ...base, says: "A wrong code was typed" });
        break;
      case "signature":
        entries.push({ ...base, n: num("n"), fingerprint: text("fingerprint"), sealed: text("sealed"), says: `Signed as "${text("typedName")}"${how(d)}; others still to sign` });
        break;
      case "signed":
        signedDraft = (frozenRev !== undefined ? revs.get(frozenRev) : undefined) ?? inForce;
        signed = { n: num("n")!, fingerprint: text("fingerprint"), sealed: text("sealed"), at: line.at };
        entries.push({ ...base, n: num("n"), fingerprint: text("fingerprint"), sealed: text("sealed"), says: `${d.change ? `Change order ${d.change} signed` : "Signed"} as "${text("typedName")}"${how(d)}: version ${num("n")} sealed` });
        break;
      case "agent.undone":
        // Retired signing-within-limits: kept so old history reads true.
        signed = undefined;
        signedDraft = undefined;
        entries.push({ ...base, n: num("n"), says: `An agent's signature on version ${num("n")} was undone` });
        break;
      case "invoice.sent":
        entries.push({ ...base, n: num("n"), sealed: text("sealed"), says: `Invoice ${text("number") || num("i")} sent${text("due") ? `, due ${text("due")}` : ""}` });
        break;
      case "invoice.voided":
        entries.push({ ...base, says: `Invoice ${text("number") || num("i")} voided: ${text("note")}` });
        break;
      case "payment.received":
        entries.push({ ...base, sealed: text("sealed"), says: `A payment was recorded on invoice ${text("number") || num("i")}` });
        break;
      case "schedule.enabled":
      case "schedule.offered":
      case "schedule.cancelled":
      case "schedule.answered": {
        // Keep the supplier reference, private identifiers and appointment
        // details off the shared history, including its JSON representation.
        const rule = d.rule as ScheduleRule;
        const what = rule.kind;
        const says = line.kind === "schedule.enabled" ? `Enabled ${what} scheduling.` :
          line.kind === "schedule.offered" ? `Proposed ${what === "installation" ? "an" : "a"} ${what} time.` :
          line.kind === "schedule.cancelled" ? `Cancelled the ${what} time request.` :
          rule.status === "confirmed" ? `Confirmed the ${what} time.` : `Requested another ${what} time.`;
        entries.push({ ...base, n: rule.n, says });
        break;
      }
      case "term.action": {
        const event = d.event as import("./term-actions.ts").TermEvent;
        entries.push({ ...base, n: event.version, says: `${event.side === "sender" ? "Sender" : "Signer"} confirmed “${event.summary}”` });
        break;
      }
      case "step.done":
        entries.push({ ...base, says: `Step "${text("step")}" marked done${text("note") ? `: ${text("note")}` : ""}` });
        break;
      case "step.reopened":
        entries.push({ ...base, says: `Step "${text("step")}" marked not done` });
        break;
      case "step.paid": {
        const how = methodSays(text("method") as PaymentMethod);
        const who = text("source") === "stripe" ? "confirmed by the payment processor" : "recorded by the business";
        const what = text("method") === "trust" ? `Held in trust by ${text("heldBy")}` : `Paid${how ? ` by ${how}` : ""}`;
        entries.push({ ...base, ...(text("sealed") ? { sealed: text("sealed") } : {}), says: `${what} on step "${text("step")}", ${((num("amountCents") ?? 0) / 100).toFixed(2)} on ${text("paidOn")}, ${who}${text("reference") ? ` (ref. ${text("reference")})` : ""}` });
        break;
      }
      case "step.refunded":
        entries.push({ ...base, says: `Refunded on step "${text("step")}", ${((num("amountCents") ?? 0) / 100).toFixed(2)} on ${text("paidOn")}, ${text("source") === "stripe" ? "confirmed by the payment processor" : "recorded by the business"}` });
        break;
      default:
        entries.push({ ...base, says: line.kind });
    }
  }
  return { docId, intact: check.ok, head: check.ok ? check.head : "", entries, ...(signed ? { signed } : {}) };
}

/** How the signer's email was confirmed, when it was not a code sent for this signature. */
function how(d: Record<string, unknown>): string {
  const confirmed = d.confirmed as { at?: unknown } | undefined;
  if (!confirmed || typeof confirmed.at !== "string") return "";
  return `, email confirmed by a code in this browser on ${confirmed.at.slice(0, 10)}`;
}
