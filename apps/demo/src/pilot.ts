import { createHash } from "node:crypto";
import { LogConflict, nextLine, type LogLine, type Mailer, type Store } from "@yesdoc/core";
import { GUEST, normalEmail, type Account, type Accounts } from "./accounts.ts";
import { chatGPTLink } from "./chatgpt.ts";
import { html, when } from "./html.ts";

// Outside the document ID alphabet. This register never enters agreement
// indexes, public records or signature chains. Email stays on the account.
const register = "host:pilot:founding-v1";
// Size of the first onboarding group. Keep taking requests when it's full.
export const PILOT_LIMIT = 25;
export type Interest = "solo" | "business" | "general";
export function interest(url: URL): Interest {
  const plan = url.searchParams.get("plan");
  return plan === "solo" || plan === "business" ? plan : "general";
}
const plans = { solo: "Solo", business: "Business", general: "General" };
export type PilotEntry = { account: string; plan: Interest; at: string; status: "pilot" | "waitlist"; alertRequested?: boolean; progress?: boolean };
function entry(line: LogLine): PilotEntry {
  return {
    account: String(line.data.account), plan: line.data.plan as Interest, at: line.at,
    status: line.kind === "pilot.waitlisted" ? "waitlist" : "pilot",
    ...(line.kind === "pilot.requested" && line.data.progress === true ? { progress: true } : {}),
    ...(line.data.alertRequested === true ? { alertRequested: true } : {}),
  };
}

export async function pilotEntries(store: Store) {
  return (await store.readLog(register)).map(entry);
}

export async function joinPilot(store: Store, account: string, plan: Interest, at: Date, alertRequested = false, progress = false) {
  for (let attempt = 0; ; attempt++) {
    const lines = await store.readLog(register);
    const existing = lines.find((line) => line.data.account === account);
    if (existing) return { ...entry(existing), created: false, position: existing.seq };
    // Compare against the same head used for counting so a competing
    // signup forces another read before the final spot can be assigned.
    const kind = lines.length < PILOT_LIMIT ? "pilot.requested" : "pilot.waitlisted";
    // Record the request atomically with admission so an interrupted first
    // delivery is distinguishable from a historical signup with no alert.
    const data = { account, plan, ...(progress && kind === "pilot.requested" ? { progress: true } : {}), ...(alertRequested ? { alertRequested: true } : {}) };
    const line = nextLine(register, lines.at(-1), { kind, data, at });
    try {
      await store.appendEvent(register, line, line.prev);
      return { ...entry(line), created: true, position: line.seq };
    } catch (error) {
      if (!(error instanceof LogConflict) || attempt >= 7) throw error;
    }
  }
}

type Signup = (PilotEntry & { position: number }) | { status: "account"; account: string; at: string };
type Alerts = { mailer: Mailer; from: string; to: string; publicUrl: string; now: () => Date; log: (message: string) => void };

// A private delivery history per signup, separate from both the roster and
// every agreement. Keep emails, sign-in codes and provider responses out.
const alertKey = (row: Pick<Signup, "status" | "account">) => `host:founder:${row.status}:${row.account}`;
// Only a verified signup can claim its account alert. A sample awaiting
// verification has a pending marker and cannot count as an active account.
export async function accountSignupConfirmed(store: Store, account: string) {
  const head = await store.logHead(alertKey({ status: "account", account }));
  return !!head && ["sending", "accepted", "unconfirmed"].includes(head.kind);
}
const spot = (row: Signup) => row.status === "account" ? "New account"
  : row.status === "pilot" ? `Pilot spot ${row.position} of ${PILOT_LIMIT}` : `Waitlist spot ${row.position - PILOT_LIMIT}`;

// A sample needs an account to own it before anyone proves control of the
// email. Only these new accounts are eligible for a deferred signup alert.
// Existing accounts without a marker never generate retrospective mail.
export async function accountSignup(store: Store, alerts: Alerts, person: Account, fresh: boolean, via: "sample" | "verified" | "pilot") {
  if (via === "sample" && !fresh || via === "pilot" && fresh) return;
  const row = { status: "account" as const, account: person.id, at: person.createdAt };
  const id = alertKey(row);
  try {
    const previous = fresh ? undefined : await store.logHead(id);
    if (!fresh && previous?.kind !== "pending") return;
    if (via === "verified") return notifyFounder(store, alerts, row, person.email, previous);
    // The pilot register will issue its own alert. Consume any deferred
    // account alert so a later ordinary login can't send a second one.
    const mark = nextLine(id, previous, { kind: via === "sample" ? "pending" : "joined", at: alerts.now() });
    await store.appendEvent(id, mark, mark.prev);
  } catch (error) {
    if (!(error instanceof LogConflict)) alerts.log("yesdoc.delivery.founder_write_failed");
  }
}

export async function notifyFounder(store: Store, alerts: Alerts, row: Signup, email: string, previous?: LogLine) {
  try {
    const id = alertKey(row);
    const claim = nextLine(id, previous, { kind: "sending", at: alerts.now() });
    try {
      await store.appendEvent(id, claim, claim.prev);
    } catch (error) {
      if (error instanceof LogConflict) return;
      throw error;
    }
    let kind = "accepted";
    try {
      await alerts.mailer.send({
        from: alerts.from, to: alerts.to, subject: `YesDoc · ${spot(row)}`, timeoutMs: 3000,
        idempotencyKey: createHash("sha256").update(id).digest("hex"),
        text: [
          email, spot(row), row.status === "account" ? "No pilot spot claimed at signup." : "Plan interest · " + plans[row.plan],
          "Joined · " + new Date(row.at).toUTCString(), "",
          row.status === "pilot" ? "Ask how their first agreement went."
            : row.status === "waitlist" ? "Let them know when a pilot spot opens." : "They verified their email address.",
          "", "Private signup list · " + alerts.publicUrl + "/business/pilots",
        ].join("\n"),
      });
    } catch {
      kind = "unconfirmed";
      alerts.log("yesdoc.delivery.founder_failed");
    }
    const result = nextLine(id, claim, { kind, at: alerts.now() });
    await store.appendEvent(id, result, result.prev);
  } catch {
    // The signup is already saved. Never spend their code and then refuse entry.
    alerts.log("yesdoc.delivery.founder_write_failed");
  }
}

// A crashed request can leave a claim without a result. Give the original
// delivery a minute to finish. Only an owner action retries an uncertain send.
function canRetry(line: LogLine, alerts: Alerts) {
  return line.kind === "unconfirmed" || (line.kind === "sending" && alerts.now().getTime() - Date.parse(line.at) >= 60_000);
}

export async function retryFounder(store: Store, accounts: Accounts, alerts: Alerts, token: string) {
  const match = /^(account|pilot|waitlist)\.([a-zA-Z0-9_-]{1,40})\.([0-9a-f]{64}|missing)$/.exec(token);
  if (!match) return false;
  const status = match[1] as Signup["status"];
  const account = match[2]!;
  const head = await store.logHead(alertKey({ account, status }));
  if (head ? head.hash !== match[3] || !canRetry(head, alerts) : match[3] !== "missing" || status === "account") return false;
  const person = await accounts.get(account);
  if (!person || person.mergedInto || person.email.startsWith(GUEST)) return false;
  if (status === "account") {
    await notifyFounder(store, alerts, { status, account, at: person.createdAt }, person.email, head);
  } else {
    const entries = await pilotEntries(store);
    const i = entries.findIndex(e => e.account === account && e.status === status);
    if (i < 0 || (!head && !entries[i]!.alertRequested)) return false;
    await notifyFounder(store, alerts, { ...entries[i]!, position: i + 1 }, person.email, head);
  }
  return true;
}

export async function pilotReport(store: Store, accounts: Accounts, {
  alerts, usageEnabled, reviewer, page = 1,
}: { alerts?: Alerts; usageEnabled?: boolean; reviewer?: string; page?: number } = {}) {
  const [entries, recent] = await Promise.all([pilotEntries(store), accounts.recentVerified?.(50) ?? []]);
  // Bound account lookups and delivery log reads even with a large waitlist.
  const pageSize = 25;
  const pages = Math.max(1, Math.ceil(entries.length / pageSize));
  const current = Number.isSafeInteger(page) && page > 0 ? Math.min(page, pages) : 1;
  const end = entries.length - (current - 1) * pageSize;
  const visible = entries.slice(Math.max(0, end - pageSize), end).reverse();
  const pilots = new Set(entries.map(row => row.account));
  const others = recent.filter(account => !pilots.has(account.id) && !account.email.startsWith(GUEST) && !account.mergedInto
    && normalEmail(account.email) !== normalEmail(reviewer ?? "")).slice(0, 20);
  async function listRow(row: Signup, email?: string) {
    const delivery = await store.logHead(alertKey(row));
    if (delivery?.kind === "pending") return;
    const missing = !delivery && row.status !== "account" && row.alertRequested;
    const status = missing ? "Alert not sent" : !delivery ? "No alert recorded" : delivery.kind === "accepted" ? "Alert accepted" : "Alert unconfirmed";
    return html`<div><hr><strong>${email ?? "Deleted account"}</strong><br>
      ${row.status === "account" ? "Pilot not claimed" : spot(row) + " · " + plans[row.plan] + " interest"}
      <p class="hint">${when(row.at)} · ${status}</p>
      ${email && alerts && (missing || delivery && canRetry(delivery, alerts)) ? html`<form method="post" action="/business/pilots">
        ${delivery ? html`<p class="hint">Check your inbox first. The original alert may have arrived.</p>` : ""}
        <button class="quiet small" name="retry" value="${row.status}.${row.account}.${delivery?.hash ?? "missing"}">Retry founder alert</button>
      </form>` : ""}
    </div>`;
  }
  const otherRows = (await Promise.all(others.map(({ id: account, createdAt: at, email }) =>
    listRow({ status: "account", account, at }, email)))).filter(row => row !== undefined);
  return html`<section class="card">
    <h1>Pilot signups</h1>
    <p><strong>${Math.min(PILOT_LIMIT, entries.length)} of ${PILOT_LIMIT} pilot spots claimed</strong> · ${Math.max(0, entries.length - PILOT_LIMIT)} on the waitlist</p>
    <p class="hint">Pilot and waitlist entries require a verified signup. Plan interest doesn’t start a subscription.</p>
    <p><a href="/business/analytics">Founder analytics</a>${usageEnabled ? html` · <a href="/business/usage">Seal usage</a>` : ""}</p>
    <p class="hint">${alerts ? "Founder alerts on · Accepted means the mail service took the alert." : "Founder alerts off"}</p>
    ${await Promise.all(visible.map(async (entry, i) =>
      listRow({ ...entry, position: end - i }, (await accounts.get(entry.account))?.email)))}
    ${pages > 1 ? html`<p>
      ${current > 1 ? html`<a href="/business/pilots?page=${current - 1}">Newer</a> ·` : ""}
      Page ${current} of ${pages}
      ${current < pages ? html` · <a href="/business/pilots?page=${current + 1}">Older</a>` : ""}
    </p>` : ""}
  </section>
  ${otherRows.length ? html`<section class="card">
    <h2>Other recent accounts</h2>
    <p class="hint">Creating an account doesn’t reserve a pilot spot. These accounts may also come from an import or a send to yourself.</p>
    ${otherRows}
  </section>` : ""}`;
}

// Only a first action travels with the form. Never store it on the account
// or accept a URL to follow after verification.
export function pilotStart(url: URL) {
  const start = url.searchParams.get("start");
  return start === "quote" || start === "pdf" ? start : undefined;
}

export type PilotScreen = {
  plan: Interest; full: boolean; error?: string; email?: string; sentTo?: string; joined?: PilotEntry;
  start?: ReturnType<typeof pilotStart>;
  assistantSetup?: boolean;
};

export function pilotContent({ plan, full, error, email, sentTo, joined, start, assistantSetup }: PilotScreen, chatGPTListing = false) {
  const query = new URLSearchParams();
  if (plan !== "general") query.set("plan", plan);
  if (start) query.set("start", start);
  const path = query.size ? "/pilot?" + query : "/pilot";
  const waiting = joined ? joined.status === "waitlist" : full;
  const [href, action] = start === "quote" ? ["/business/trades", "Start a quote"]
    : start === "pdf" ? ["/business/upload", "Upload a PDF"]
    : ["/business/build", waiting ? "Start a draft" : "Create your first contract"];
  const heading = joined ? (waiting ? "You’re on the waitlist." : "You’re in the pilot.")
    : sentTo ? "Check your email." : waiting ? "Join the waitlist." : "Join the free pilot.";
  const detail = joined
    ? waiting
      ? html`Your account is ready. You can start drafting now. We’ll email <strong>${email}</strong> when a pilot spot opens up.`
      : html`Signed in as <strong>${email}</strong>. You’ll review everything before you send it.`
    : sentTo ? html`Enter the latest six-digit pilot code for <strong>${sentTo}</strong>. Codes expire after 15 minutes.`
    : waiting ? html`The first group is full. We’ll email you when a spot opens up.`
    : html`Send agreements for free during the pilot. We’ll ask how your first one went and what you’d change.`;
  return html`<section class="pilot" aria-labelledby="pilot-title">
    <h1 id="pilot-title">${heading}</h1><p class="lead">${detail}</p>
    ${joined ? html`<a class="action" href="${href}">${action} <span aria-hidden="true">→</span></a>
      ${chatGPTListing ? html`<p class="pilotFine">${chatGPTLink()} · <a href="/connect">Other assistants</a></p>`
        : start ? html`<p class="pilotFine"><a href="${assistantSetup ? "/connect" : "/business/build"}">${assistantSetup ? "Connect your AI" : "Start another way"}</a></p>`
        : assistantSetup ? html`<p class="pilotFine"><a href="/connect">Connect your AI</a></p>` : ""}` : html`
      <form method="post" action="${path}">
        ${error ? html`<p class="pilotError" role="alert">${error}</p>` : ""}
        ${sentTo ? html`<input type="hidden" name="email" value="${sentTo}">
          <label>Verification code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="64" required autofocus></label>`
          : email ? html`<p>Signed in as <strong>${email}</strong></p><input type="hidden" name="join" value="1">`
          : html`<label>Work email<input type="email" name="email" autocomplete="email" placeholder="you@company.com" maxlength="254" required></label>`}
        ${!waiting && (sentTo || email) ? html`<label class="pilotProgress"><input type="checkbox" name="progress" value="1"><span>Let the founder see when I draft, send and get agreements signed to help me during the pilot. <small>Optional</small></span></label>` : ""}
        <button class="action">${sentTo || email ? (waiting ? "Join waitlist" : "Join the free pilot") : "Send me a code"} <span aria-hidden="true">→</span></button>
        ${sentTo ? html`<button form="pilot-resend" name="email" value="${sentTo}">Send a new code</button>
          <a href="${path}">Change email</a>` : html`
          <small>No card required. No automatic charges.</small>`}
      </form>
      ${sentTo ? html`<form id="pilot-resend" method="post" action="${path}" hidden></form>` : ""}
      <p class="pilotFine">${plan !== "general" ? html`We’ll note your interest in ${plans[plan]}. Joining won’t start a subscription. ` : ""}We use your email for your YesDoc account and pilot updates. <a href="/privacy">Privacy</a></p>`}
  </section>`;
}
