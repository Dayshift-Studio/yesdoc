// Signing within limits: a person signs a standing permission once, and
// their own agent can then sign small, routine agreements inside it.
//
// The permission is itself a yesdoc document the person signs with the code
// emailed to them (`permissionDoc`). The host keeps the signed permission and
// the facts only it knows (has this person signed with this sender before,
// how much has the agent signed this month). Everything else is read from
// the frozen version: the agent's word counts for nothing. A check that
// misses one rule means nothing is signed and the person is asked instead.
//
// Who decides what:
//   the sender  whether an agent may sign at all (`whoMaySign` on the document)
//   the person  the limits (the rules below), and when to revoke
//   yesdoc      whether a given agreement is inside both, every time

import type { Doc } from "@yesdoc/schema";

import { money } from "./model.ts";
import type { FrozenDoc } from "./parts.ts";

/** A new agreement, or a change order to one already signed. */
export type AgreementKind = "new" | "change";
export const AGREEMENT_KINDS: AgreementKind[] = ["new", "change"];

/** The limits a person sets. Every rule must hold for the agent to sign. */
export type PermissionRules = {
  /** Which senders: only ones the person signed with before ("known"),
   * only these sender accounts, or any. */
  senders: "known" | "any" | { only: { key: string; name: string }[] };
  kinds: AgreementKind[];
  /** The one currency the money limits are in. Agreements in another
   * currency go to the person. */
  currency: string;
  /** The most one agreement may total. */
  perAgreementCents: number;
  /** The most everything the agent signs in a calendar month may add up to. */
  perMonthCents: number;
  /** The most agreements the agent may sign for one sender in 24 hours. */
  perSenderPerDay: number;
  /** The last day the permission holds (YYYY-MM-DD), at most a year out. */
  endsOn: string;
};

/** A permission the person signed. The host keeps it; the service checks it. */
export type Permission = {
  id: string;
  /** The person the agent signs for. Only agreements sent to this address can be signed under it. */
  holder: { name: string; email: string };
  /** The agent: the assistant sign-in the person approved, named for people. */
  agent: { id: string; label: string };
  rules: PermissionRules;
  /** The person's own signature on the permission document. */
  signed: { docId: string; n: number; sealed: string; at: string; proof: string };
  revokedAt?: string;
};

/** What the host knows about one agreement the agent wants to sign. */
export type AgentContext = {
  /** The assistant sign-in asking to sign. */
  agentId: string;
  /** The sender's account, not its name: two businesses can share a name. */
  sender: { key: string; name: string; knownToHolder: boolean };
  /** What the agent has signed under this permission this calendar month. */
  usedThisMonthCents: number;
  /** Agreements the agent signed for this sender in the last 24 hours. */
  fromSenderLast24h: number;
};

/** One agreement as yesdoc reads it, plus the host's context. */
export type AgentRequest = AgentContext & {
  kind: AgreementKind;
  /** The agreement's total, worked out by yesdoc. */
  totalCents: number;
  /** What it adds to the month: the total, or for a change order only the increase. */
  addsCents: number;
  currency: string;
  signerEmail: string;
  whoMaySign: "person" | "person_or_agent";
  form: boolean;
  signers: number;
  /** Places whose wording is addressed to an AI. */
  aimed: number;
  now: Date;
};

/** A rule the agreement misses, said for the agent to pass on to the person. */
export type Miss = { rule: string; says: string };

const DAY = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
/** The longest a permission can run before the person signs a new one. */
export const PERMISSION_MAX_DAYS = 366;

const isoDay = (when: Date) => when.toISOString().slice(0, 10);
const addMonths = (day: string, months: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + months);
  return isoDay(at);
};
const realDate = (value: unknown): value is string => typeof value === "string" && DATE.test(value) && isoDay(new Date(`${value}T00:00:00Z`)) === value;
const cents = (value: unknown, max = 100_000_000) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

/** The limits suggested when a person first turns this on. They are a
 * starting point the person confirms or changes, not a ceiling. */
export function suggestedRules(today: string, currency: string): PermissionRules {
  return { senders: "known", kinds: ["new", "change"], currency, perAgreementCents: 25_000, perMonthCents: 100_000, perSenderPerDay: 2, endsOn: addMonths(today, 6) };
}

/** Problems with limits a person or their assistant wrote. Empty means they can be signed. */
export function checkRules(value: unknown, today: string): Miss[] {
  const out: Miss[] = [];
  const say = (rule: string, says: string) => out.push({ rule, says });
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ rule: "rules", says: "The limits must be an object." }];
  const r = value as Record<string, unknown>;
  const known = ["senders", "kinds", "currency", "perAgreementCents", "perMonthCents", "perSenderPerDay", "endsOn"];
  for (const key of Object.keys(r)) if (!known.includes(key)) say(key, `"${key}" is not a limit. The limits are ${known.join(", ")}.`);
  const senders = r.senders;
  if (senders !== "known" && senders !== "any") {
    const only = senders && typeof senders === "object" ? (senders as Record<string, unknown>).only : undefined;
    if (!Array.isArray(only) || only.length === 0 || only.length > 100 || !only.every((one) => one && typeof one === "object" && typeof (one as Record<string, unknown>).key === "string" && typeof (one as Record<string, unknown>).name === "string"))
      say("senders", `"senders" is "known" (only businesses already signed with), "any", or { "only": [{ "key", "name" }] }.`);
  }
  if (!Array.isArray(r.kinds) || r.kinds.length === 0 || !r.kinds.every((kind) => AGREEMENT_KINDS.includes(kind as AgreementKind)) || new Set(r.kinds).size !== r.kinds.length)
    say("kinds", `"kinds" lists "new" (new agreements), "change" (change orders to signed ones), or both.`);
  if (typeof r.currency !== "string" || !CURRENCY.test(r.currency)) say("currency", `"currency" must be three capital letters, such as CAD.`);
  if (!cents(r.perAgreementCents) || r.perAgreementCents === 0) say("perAgreementCents", `"perAgreementCents" is the most one agreement may total, in cents, more than 0.`);
  if (!cents(r.perMonthCents) || r.perMonthCents === 0) say("perMonthCents", `"perMonthCents" is the most a month may add up to, in cents, more than 0.`);
  else if (cents(r.perAgreementCents) && (r.perAgreementCents as number) > (r.perMonthCents as number)) say("perMonthCents", "The monthly limit can't be lower than the limit for one agreement.");
  if (!Number.isInteger(r.perSenderPerDay) || (r.perSenderPerDay as number) < 1 || (r.perSenderPerDay as number) > 20) say("perSenderPerDay", `"perSenderPerDay" is how many agreements one sender can have signed in 24 hours, 1 to 20.`);
  if (!realDate(r.endsOn)) say("endsOn", `"endsOn" is the last day the permission holds, YYYY-MM-DD.`);
  else if (r.endsOn < today) say("endsOn", "The permission would already have ended. Pick a later day.");
  else if (Date.parse(`${r.endsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) > PERMISSION_MAX_DAYS * DAY) say("endsOn", "A permission can run for a year at most. Sign a new one when it ends.");
  return out;
}

/** The limits in plain sentences, as the person signs them and the certificate shows them. */
export function permissionSays(rules: PermissionRules): string[] {
  const senders =
    rules.senders === "known"
      ? "Only from businesses I have already signed an agreement with on yesdoc."
      : rules.senders === "any"
        ? "From any business."
        : `Only from: ${rules.senders.only.map((one) => one.name).join(", ")}.`;
  const kinds = rules.kinds.length === 2 ? "New agreements, and change orders to agreements I already signed." : rules.kinds[0] === "new" ? "New agreements only, not change orders." : "Change orders to agreements I already signed, not new agreements.";
  return [
    senders,
    kinds,
    `Up to ${money(rules.perAgreementCents, rules.currency)} ${rules.currency} for any one agreement, and up to ${money(rules.perMonthCents, rules.currency)} ${rules.currency} in a calendar month altogether.`,
    `At most ${rules.perSenderPerDay} ${rules.perSenderPerDay === 1 ? "agreement" : "agreements"} from the same business in 24 hours.`,
    "Never an uploaded form, an agreement with other signers, one the sender wants a person to sign, or one with wording addressed to an AI.",
    `Until the end of ${rules.endsOn}, unless I revoke it sooner.`,
  ];
}

/** The document a person signs to give the permission. It walks them
 * through each limit as a question, with the suggested (or asked-for) value
 * picked and a few others beside it: they confirm or change each one, then
 * sign. What they pick is the permission (`permissionRules`). Its words are
 * made from the rules alone, so anyone can make it again and compare. */
export function permissionDoc(input: { id: string; holder: { name: string; email: string }; agentLabel: string; rules: PermissionRules; today: string }): Doc {
  const { holder, agentLabel, rules, today } = input;
  const cur = rules.currency;
  const cash = (cents: number) => `${money(cents, cur)} ${cur}`;
  const amounts = (base: number[], mine: number) => [...new Set([...base, mine])].sort((a, b) => a - b).map((cents) => ({ id: `c${cents}`, text: cash(cents) }));
  const ends = [...new Set([addMonths(today, 3), addMonths(today, 6), addMonths(today, 12), rules.endsOn])]
    .filter((day) => Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) <= PERMISSION_MAX_DAYS * DAY)
    .sort()
    .map((day) => ({ id: `d${day}`, text: `The end of ${day}` }));
  const perDay = [...new Set([1, 2, 3, 5, rules.perSenderPerDay])].sort((a, b) => a - b).map((n) => ({ id: `n${n}`, text: `${n} ${n === 1 ? "agreement" : "agreements"}` }));
  const kinds = rules.kinds.length === 2 ? "both" : rules.kinds[0]!;
  return {
    yesdoc: 1,
    id: input.id,
    title: "Standing permission for my agent to sign",
    from: { name: holder.name, email: holder.email },
    to: { name: `${agentLabel}, acting for ${holder.name}` },
    date: today,
    currency: cur,
    parts: [
      {
        kind: "text",
        id: "what",
        text: `I let my agent (${agentLabel}) sign agreements sent to me at ${holder.email} for me, within the limits below. Anything outside them comes to me to sign myself. Each limit below is suggested: keep it or pick another.`,
      },
      { kind: "heading", id: "limits-heading", text: "My limits" },
      typeof rules.senders === "object"
        ? { kind: "text", id: "senders", text: `Only from: ${rules.senders.only.map((one) => one.name).join(", ")}.` }
        : {
            kind: "choice",
            id: "senders",
            ask: "Which businesses can my agent sign for?",
            options: [
              { id: "known", text: "Only ones I have already signed an agreement with on yesdoc" },
              { id: "any", text: "Any business" },
            ],
            picked: rules.senders,
          },
      {
        kind: "choice",
        id: "kinds",
        ask: "What can it sign?",
        options: [
          { id: "both", text: "New agreements, and change orders to ones I already signed" },
          { id: "new", text: "New agreements only" },
          { id: "change", text: "Change orders to agreements I already signed, only" },
        ],
        picked: kinds,
      },
      { kind: "choice", id: "per-agreement", ask: "The most any one agreement can total", options: amounts([5_000, 10_000, 25_000, 50_000, 100_000], rules.perAgreementCents), picked: `c${rules.perAgreementCents}` },
      { kind: "choice", id: "per-month", ask: "The most everything it signs in a calendar month can add up to", options: amounts([25_000, 50_000, 100_000, 250_000, 500_000], rules.perMonthCents), picked: `c${rules.perMonthCents}` },
      { kind: "choice", id: "per-day", ask: "The most from the same business in 24 hours", options: perDay, picked: `n${rules.perSenderPerDay}` },
      { kind: "choice", id: "ends", ask: "Until when, unless I revoke it sooner", options: ends, picked: `d${rules.endsOn}` },
      { kind: "text", id: "never", text: "Never an uploaded form, an agreement with other signers, one the sender wants a person to sign, or one with wording addressed to an AI." },
      { kind: "notice", id: "told", text: "I am told each time my agent signs. I can revoke this permission at any time; agreements already signed stay signed, except any I undo while the sender allows it." },
      { kind: "acknowledge", id: "bound", text: "I am bound by what my agent signs within these limits, as if I had signed it myself." },
    ],
    signers: [{ id: "holder", name: holder.name, email: holder.email }],
  };
}

/** The limits as the person picked them on the permission they signed.
 * `asked` is what was suggested: anything not asked as a question (a named
 * list of senders) stays as it was. */
export function permissionRules(frozen: Pick<FrozenDoc, "parts" | "currency">, asked: PermissionRules): PermissionRules {
  const picked = (id: string) => {
    const part = frozen.parts.find((one) => one.id === id);
    return part && part.kind === "choice" ? part.picked.id : undefined;
  };
  const cents = (id: string, was: number) => {
    const value = /^c(\d+)$/.exec(picked(id) ?? "")?.[1];
    return value === undefined ? was : Number(value);
  };
  const senders = picked("senders");
  const kinds = picked("kinds");
  const perDay = /^n(\d+)$/.exec(picked("per-day") ?? "")?.[1];
  const ends = /^d(\d{4}-\d{2}-\d{2})$/.exec(picked("ends") ?? "")?.[1];
  return {
    senders: senders === "known" || senders === "any" ? senders : asked.senders,
    kinds: kinds === "both" ? ["new", "change"] : kinds === "new" || kinds === "change" ? [kinds] : asked.kinds,
    currency: frozen.currency,
    perAgreementCents: cents("per-agreement", asked.perAgreementCents),
    perMonthCents: cents("per-month", asked.perMonthCents),
    perSenderPerDay: perDay === undefined ? asked.perSenderPerDay : Number(perDay),
    endsOn: ends ?? asked.endsOn,
  };
}

/** Every rule the agreement misses. Empty means the agent may sign it. */
export function checkAgentSigning(permission: Permission, request: AgentRequest): Miss[] {
  const out: Miss[] = [];
  const miss = (rule: string, says: string) => out.push({ rule, says });
  const { rules } = permission;
  const sender = request.sender.name;
  if (permission.revokedAt) miss("revoked", "Your permission was revoked, so this needs you.");
  if (isoDay(request.now) > rules.endsOn) miss("ended", `Your permission ended on ${rules.endsOn}, so this needs you.`);
  if (request.agentId !== permission.agent.id) miss("agent", "This assistant isn't the one your permission names.");
  if (request.signerEmail.trim().toLowerCase() !== permission.holder.email.trim().toLowerCase()) miss("signer", "This agreement is for someone else to sign.");
  if (request.whoMaySign !== "person_or_agent") miss("sender_asks_person", `${sender} asks for a person to sign this one.`);
  if (request.form) miss("form", "It's an uploaded form, which a person signs.");
  if (request.signers > 1) miss("signers", "It has other signers, so each signs in person.");
  if (request.aimed > 0) miss("aimed", "Some of its wording is addressed to an AI, so it needs you.");
  if (request.currency !== rules.currency) miss("currency", `It's in ${request.currency}; your limits are in ${rules.currency}.`);
  if (!rules.kinds.includes(request.kind)) miss("kind", request.kind === "change" ? "Your permission doesn't cover change orders." : "Your permission covers change orders only, not new agreements.");
  if (rules.senders === "known" && !request.sender.knownToHolder) miss("sender_new", `It's the first agreement from ${sender}.`);
  if (typeof rules.senders === "object" && !rules.senders.only.some((one) => one.key === request.sender.key)) miss("sender_not_listed", `${sender} isn't one of the businesses your permission names.`);
  if (request.totalCents > rules.perAgreementCents)
    miss("per_agreement", `It totals ${money(request.totalCents, request.currency)}, over your ${money(rules.perAgreementCents, rules.currency)} limit for one agreement.`);
  if (request.usedThisMonthCents + request.addsCents > rules.perMonthCents)
    miss("per_month", `It would take this month to ${money(request.usedThisMonthCents + request.addsCents, rules.currency)}, over your ${money(rules.perMonthCents, rules.currency)} monthly limit.`);
  if (request.fromSenderLast24h >= rules.perSenderPerDay) miss("burst", `Your agent already signed ${request.fromSenderLast24h} from ${sender} in the last 24 hours.`);
  return out;
}

/** The checks that passed, in a line each, for the certificate. */
export function checksSay(permission: Permission, request: AgentRequest): string[] {
  const { rules } = permission;
  return [
    `${request.sender.name} allows an agent to sign.`,
    rules.senders === "known" ? `Signed with ${request.sender.name} before: yes.` : rules.senders === "any" ? "Any business: yes." : `${request.sender.name} is named in the permission.`,
    `Kind: ${request.kind === "change" ? "change order" : "new agreement"}.`,
    `Total ${money(request.totalCents, request.currency)} of ${money(rules.perAgreementCents, rules.currency)} for one agreement.`,
    `This month ${money(request.usedThisMonthCents + request.addsCents, rules.currency)} of ${money(rules.perMonthCents, rules.currency)}.`,
    `From this business in 24 hours: ${request.fromSenderLast24h + 1} of ${rules.perSenderPerDay}.`,
    "Not an uploaded form, one signer, no wording addressed to an AI.",
  ];
}

/** A moment as people read it in a sentence, such as "Dec 4, 2026, 4:00 PM UTC". The certificate keeps the exact time. */
export function sayTime(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : `${at.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} UTC`;
}
