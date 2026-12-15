// Owner-only activation report. Reconstruct milestones from existing operational
// data on demand. Never send agreement details or recipient identities to the UI.
import type { Store } from "@yesdoc/core";
import { GUEST, OWNER, normalEmail, type Account, type Accounts } from "./accounts.ts";
import { deliveryActivity, JOB_SAMPLE, SIGNED_SAMPLE, type FounderActivity } from "./delivery.ts";
import type { DocIndex } from "./docs.ts";
import type { Drafts } from "./drafts.ts";
import { html, when } from "./html.ts";
import { accountSignupConfirmed, pilotEntries, type Interest } from "./pilot.ts";
import type { Proposals } from "./proposals.ts";

type Options = {
  store: Store; accounts: Accounts; docs: DocIndex; drafts?: Drafts; proposals?: Proposals;
  reviewer?: string; usage: boolean; now: Date; recent: boolean;
};

async function activity({ store, docs, drafts, proposals, now }: Options, person: Account, since: string) {
  const owner = person.id, until = now.toISOString();
  if (docs.founderActivity) return docs.founderActivity(owner, since, until);
  // Disk installations can read the same evidence through the host adapters.
  const [jobs, saved, waiting] = await Promise.all([
    docs.page({ owner, limit: JOB_SAMPLE + 1 }), drafts?.recent?.(owner, 33), proposals?.waiting(1, owner),
  ]);
  const inWindow = (at: string) => at >= since && at <= until;
  const result = await deliveryActivity(jobs.rows.filter(row => inWindow(row.createdAt)), since, until, person.email, async id => {
    const line = (await store.readLog(id)).find(e => e.kind === "signed");
    return line && { at: line.at, n: Number(line.data.n), fingerprint: String(line.data.fingerprint) };
  }, (id, n) => store.getVersion(id, n));
  result.draftAt = saved?.findLast(row => inWindow(row.at))?.at;
  result.reviewAt = waiting?.find(row => inWindow(row.at))?.at;
  if (saved && saved.length > 32 && saved.every(row => inWindow(row.at))) result.partial = true;
  return result;
}

type Business = { email: string; joined: string; plan?: Interest; signals: FounderActivity };

function followUp({ signals: s }: Business) {
  if (s.failed) return { rank: 0, label: "Delivery issue", action: "Check the invitation failure with the sender before suggesting a retry." };
  if (s.partial) return { rank: 5, label: "Partial history", action: "Check the available milestones before following up." };
  if (s.repeatAt) return { rank: 6, label: "Sent again", action: "Ask what brought them back for another job." };
  if (s.signedAt) return { rank: 3, label: "Client signed", action: "Ask how signing went and what would help with the next job." };
  if (s.sentAt) return { rank: 4, label: "Invite accepted by mailer", action: "If the sender needs help, check whether the client received the invitation." };
  if (s.reviewAt) return { rank: 1, label: "Ready for review", action: "Offer to walk through their first review and send." };
  if (s.draftAt) return { rank: 2, label: "Draft saved", action: "Ask what they need to finish their first agreement." };
  return { rank: 2, label: "Joined", action: "Offer to help with a real job or an existing PDF." };
}

function age(iso: string, now: Date) {
  const elapsed = Math.max(0, now.getTime() - Date.parse(iso));
  const days = Math.floor(elapsed / 86_400_000), hours = Math.floor(elapsed / 3_600_000);
  return days ? days + (days === 1 ? " day ago" : " days ago") : hours ? hours + (hours === 1 ? " hour ago" : " hours ago") : "Within the hour";
}

function profile(row: Business, now: Date) {
  const { email, joined, plan, signals: s } = row;
  const stage = followUp(row);
  const event = (label: string, at?: string) => html`<div><dt>${label}</dt><dd>${at ? html`${age(at, now)} · ${when(at)}` : "No record"}</dd></div>`;
  const interest = plan === "solo" ? "Solo interest" : plan === "business" ? "Business interest" : "";
  return html`<details class="founder-row">
    <summary>
      <span><strong>${email}</strong><small>Joined ${age(joined, now).toLowerCase()}${interest ? " · " + interest : ""}</small></span>
      <span class="founder-stage">${stage.label}</span>
    </summary>
    <div class="founder-detail">
      <p>${stage.action}</p>
      <dl>
        ${event("Joined", joined)}
        ${event("Draft saved", s.draftAt)}
        ${s.reviewAt ? event("Awaiting review", s.reviewAt) : ""}
        ${event("First client invite", s.sentAt)}
        ${event("Client signed", s.signedAt)}
        ${event("Second job sent", s.repeatAt)}
      </dl>
      ${s.signedWithoutInvite ? html`<p class="hint">No matching email invitation for the signed job. The sender may have shared the link directly.</p>` : ""}
    </div>
  </details>`;
}

async function cohort(options: Options) {
  const { store, accounts, reviewer, now, recent } = options;
  const register = await pilotEntries(store);
  const excluded = new Set(register.map(entry => entry.account));
  const eligible = (a: Account) => a.id !== OWNER && !a.mergedInto && !a.email.startsWith(GUEST)
    && normalEmail(a.email) !== normalEmail(reviewer ?? "");
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const entries = recent
    ? (await accounts.recentVerified?.(50) ?? []).filter(a => eligible(a) && !excluded.has(a.id)
      && a.createdAt >= since && a.createdAt <= now.toISOString()).slice(0, 25)
      .map(person => ({ account: person.id, at: person.createdAt, person }))
    : register.filter(entry => entry.status === "pilot");
  const rows: FounderActivity[] = [], profiles: Business[] = [];
  let unknown = 0, unavailable = 0;
  for (let i = 0; i < entries.length; i += 6) {
    await Promise.all(entries.slice(i, i + 6).map(async entry => {
      try {
        const person = "person" in entry ? entry.person : await accounts.get(entry.account);
        if (!person) { unavailable++; return; }
        if (!eligible(person)) return;
        const signals = await activity(options, person, entry.at);
        if (recent && !signals.signedIn && !await accountSignupConfirmed(store, person.id)) { unknown++; return; }
        rows.push(signals);
        // Named support is opt-in. This boundary also covers old claims and the
        // entire non-pilot cohort, even when there are very few signups.
        if (!recent && "progress" in entry && entry.progress === true)
          profiles.push({ email: person.email, joined: entry.at, plan: entry.plan, signals });
      } catch { unavailable++; }
    }));
  }
  profiles.sort((a, b) => followUp(a).rank - followUp(b).rank || a.joined.localeCompare(b.joined) || a.email.localeCompare(b.email));
  return { rows, profiles, unknown, unavailable };
}

export async function analyticsPage(options: Options) {
  const { usage, now, recent } = options;
  const { rows, profiles, unknown, unavailable } = await cohort(options);
  const metric = (label: string, key?: "draftAt" | "sentAt" | "signedAt" | "repeatAt") => {
    const count = key ? rows.filter(row => row[key]).length : rows.length;
    return html`<div><dt>${label}</dt><dd>${count}</dd><meter aria-hidden="true" value="${count}" max="${rows.length || 1}"></meter></div>`;
  };
  return html`<section class="founder">
    <h1>Founder analytics</h1>
    <p class="hint">Owner only · <a href="/business/pilots">Pilot signups</a>${usage ? html` · <a href="/business/usage">Seal usage</a>` : ""}</p>
    <nav aria-label="Account group">
      <a href="/business/analytics" ${recent ? "" : html`aria-current="page"`}>Pilot</a>
      <a href="/business/analytics?group=recent" ${recent ? html`aria-current="page"` : ""}>Other accounts</a>
    </nav>
    <p>${recent ? "Verified accounts created in the last 30 days, excluding pilot and waitlist signups." : "Activity since each business joined the pilot."}</p>
    ${unavailable ? html`<p class="notice error">${unavailable} ${unavailable === 1 ? "account unavailable" : "accounts unavailable"}. Totals are incomplete. Reload to retry.</p>` : ""}
    <dl class="founder-metrics">
      ${metric("Accounts")}${metric("Draft saved","draftAt")}${metric("Sent to a client","sentAt")}${metric("Client signed","signedAt")}${metric("Sent again","repeatAt")}
    </dl>
    ${rows.some(s => s.partial) ? html`<p class="notice info">Some histories are partial. Counts show confirmed activity only. Older milestones may be missing.</p>` : ""}
    ${recent ? html`<p class="hint">Aggregate only. We check up to 25 eligible accounts from the 50 most recent records.
      ${unknown ? html`${unknown} ${unknown === 1 ? "account excluded" : "accounts excluded"} because we couldn’t confirm verification.` : ""}</p>` : html`<section class="card">
      <h2>Follow-up</h2>
      <p class="hint">Only businesses that opted in appear here. Earlier signups count toward totals only. No messages are sent.</p>
      ${profiles.length ? profiles.map(row => profile(row, now)) : html`<p>No businesses to follow up with yet.</p>`}
    </section>`}
    <details class="card">
      <summary>How these numbers work</summary>
      <p>Each count is a number of accounts. A draft can be empty, and some senders skip drafts entirely.</p>
      <p>A send means the mail service accepted an invitation to an address outside the stated sender address. Earlier records may lack the sender address or owner comparison. Email aliases can affect counts. Inbox delivery and customer identity are unknown.</p>
      <p>“Client signed” means everyone signed electronically and at least one signer had an address different from the sender and account owner. It includes links shared directly. “Sent again” requires a second job. Resends, extra signers and changes on the same job count once.</p>
      <p>We check the latest ${JOB_SAMPLE} jobs created in the period per business and up to ${SIGNED_SAMPLE} completed versions. Older jobs can lack invitation records. An empty milestone means there’s no evidence in this view.</p>
      <p>As of ${when(now.toISOString())}</p>
    </details>
  </section>`;
}
