import { LogConflict, nextLine, type LogLine, type Store } from "@yesdoc/core";
import type { Accounts } from "./accounts.ts";
import { html } from "./html.ts";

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
export type PilotEntry = { account: string; plan: Interest; at: string; status: "pilot" | "waitlist" };
function entry(line: LogLine): PilotEntry {
  return { account: String(line.data.account), plan: line.data.plan as Interest, at: line.at, status: line.kind === "pilot.waitlisted" ? "waitlist" : "pilot" };
}

export async function pilotEntries(store: Store) {
  return (await store.readLog(register)).map(entry);
}

export async function joinPilot(store: Store, account: string, plan: Interest, at: Date): Promise<PilotEntry> {
  for (let attempt = 0; ; attempt++) {
    const lines = await store.readLog(register);
    const existing = lines.find((line) => line.data.account === account);
    if (existing) return entry(existing);
    // Compare against the same head used for counting so a competing
    // signup forces another read before the final spot can be assigned.
    const kind = lines.length < PILOT_LIMIT ? "pilot.requested" : "pilot.waitlisted";
    const line = nextLine(register, lines.at(-1), { kind, data: { account, plan }, at });
    try {
      await store.appendEvent(register, line, line.prev);
      return entry(line);
    } catch (error) {
      if (!(error instanceof LogConflict) || attempt >= 7) throw error;
    }
  }
}

export async function pilotReport(store: Store, accounts: Accounts) {
  const entries = await pilotEntries(store);
  return html`<section class="card">
    <h1>Free pilot</h1>
    <p>${Math.min(PILOT_LIMIT, entries.length)} of ${PILOT_LIMIT} in the first group · ${Math.max(0, entries.length - PILOT_LIMIT)} on the waitlist</p>
    <ol>${await Promise.all(entries.map(async (row) => {
      const account = await accounts.get(row.account);
      return html`<li><strong>${account?.email ?? "Deleted account"}</strong> · ${plans[row.plan]} · ${row.status === "pilot" ? "First group" : "Waitlist"} · ${row.at.slice(0, 10)}</li>`;
    }))}</ol>
  </section>`;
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

export function pilotContent({ plan, full, error, email, sentTo, joined, start, assistantSetup }: PilotScreen) {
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
      ${start
        ? html`<p class="pilotFine"><a href="/business/build">${assistantSetup ? "Draft with AI or start another way" : "Start another way"}</a></p>`
        : assistantSetup ? html`<p class="pilotFine"><a href="/business/build#your-ai">Draft in Claude or ChatGPT</a></p>` : ""}` : html`
      <form method="post" action="${path}">
        ${error ? html`<p class="pilotError" role="alert">${error}</p>` : ""}
        ${sentTo ? html`<input type="hidden" name="email" value="${sentTo}">
          <label>Verification code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="64" required autofocus></label>`
          : email ? html`<p>Signed in as <strong>${email}</strong></p><input type="hidden" name="join" value="1">`
          : html`<label>Work email<input type="email" name="email" autocomplete="email" placeholder="you@company.com" maxlength="254" required></label>`}
        <button class="action">${sentTo || email ? (waiting ? "Join waitlist" : "Join the free pilot") : "Send me a code"} <span aria-hidden="true">→</span></button>
        ${sentTo ? html`<button form="pilot-resend" name="email" value="${sentTo}">Send a new code</button>
          <a href="${path}">Change email</a>` : html`
          <small>No card required. No automatic charges.</small>`}
      </form>
      ${sentTo ? html`<form id="pilot-resend" method="post" action="${path}" hidden></form>` : ""}
      <p class="pilotFine">${plan !== "general" ? html`We’ll note your interest in ${plans[plan]}. Joining won’t start a subscription. ` : ""}We use your email for your YesDoc account and pilot updates. <a href="/privacy">Privacy</a></p>`}
  </section>`;
}
