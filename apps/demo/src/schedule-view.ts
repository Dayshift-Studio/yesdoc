import { createHash } from "node:crypto";
import type { DocState, ScheduleRule, Signer } from "@yesdoc/core";
import { html } from "./html.ts";

// Keep supplier identifiers and event payloads off the shared page. This value
// detects a stale tab, it never authenticates the person submitting an answer.
export const slotKey = (s: ScheduleRule) => createHash("sha256")
  .update(JSON.stringify([s.id, s.n, s.signerId, s.eventId, s.start, s.end, s.timeZone])).digest("hex");
export const scheduleTitle = (s: ScheduleRule) => ({ delivery: "Delivery", installation: "Installation", visit: "Visit" })[s.kind];

export function slotTime(s: ScheduleRule) {
  const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: s.timeZone, timeZoneName: "short" });
  const start = new Date(s.start!), end = new Date(s.end!);
  // An interval spanning a DST change can otherwise look like zero minutes.
  const zone = (at: Date) => fmt.formatToParts(at).find(p => p.type === "timeZoneName")?.value;
  return zone(start) === zone(end) ? fmt.formatRange(start, end) : fmt.format(start) + " to " + fmt.format(end);
}

export function schedulePanel(state: DocState, signers: Pick<Signer, "id" | "name">[], business = false) {
  const s = state.scheduling?.at(-1);
  if (!s || s.status === "superseded" || (!business && (s.status === "watching" || !s.start))) return;
  const who = signers.find(one => one.id === s.signerId)?.name;
  if (!who) return;
  const open = s.status === "pending";
  const title = scheduleTitle(s);
  const label = { watching: "Waiting for a time", pending: business ? "Waiting for " + who : "Does this time work?",
    confirmed: "Time confirmed", reschedule: "Another time requested", expired: "Time offer expired", cancelled: "Time request withdrawn" }[s.status];
  return html`<section class="schedule-answer" id="schedule" aria-label="${title} time">
    <p class="hint">${title} · ${who}</p>
    <h2>${label}</h2>
    ${s.start ? html`<p><strong>${slotTime(s)}</strong></p>` : ""}
    ${business ? html`<p class="hint">Order ${s.reference}. ${s.status === "confirmed" ? "You can arrange the booking." : s.status === "reschedule" ? "Check for another time before offering a new slot." : "Signed terms stay the same."}</p>
      ${s.status === "watching" || open ? html`<form method="post" action="/business/d/${state.docId}/schedule/cancel">
        <input type="hidden" name="slot" value="${slotKey(s)}"><button class="quiet">Withdraw time request</button></form>` : ""}` :
    open ? html`<p class="hint">Only the time is up for confirmation. Signed terms stay the same.</p>
      <form method="post" action="/d/${state.docId}/schedule" class="actions">
        <input type="hidden" name="slot" value="${slotKey(s)}">
        <button name="answer" value="confirmed">Confirm this time</button>
        <button class="quiet" name="answer" value="reschedule">Ask for another time</button>
      </form>` : html`<p class="hint">${s.status === "confirmed" ? "The business can now arrange the booking." : "No time was confirmed."}</p>`}
  </section>`;
}

export function verifySchedule(docId: string, rule: ScheduleRule, answer: "confirmed" | "reschedule",
  proof: { challenge: string; to: string; demoCode?: string; error?: string }) {
  const action = answer === "confirmed" ? "Confirm this time" : "Ask for another time";
  return html`<article class="card narrow request-confirm">
    <h1>${action}</h1>
    <p>${scheduleTitle(rule)} · ${slotTime(rule)}</p>
    <p>Enter the code sent to <strong>${proof.to}</strong>. It expires in 10 minutes.</p>
    ${proof.error ? html`<p role="alert" class="notice error">${proof.error}</p>` : ""}
    ${proof.demoCode ? html`<p>Demo code ${proof.demoCode}</p>` : ""}
    <form method="post" action="/d/${docId}/schedule">
      <input type="hidden" name="slot" value="${slotKey(rule)}">
      <input type="hidden" name="answer" value="${answer}">
      <input type="hidden" name="challenge" value="${proof.challenge}">
      <label class="field"><span>Verification code</span>
        <input name="code" inputmode="numeric" autocomplete="one-time-code" autofocus required maxlength="6" pattern="[0-9]{6}"></label>
      <div class="actions"><button>${action}</button><a href="/d/${docId}#schedule">Back to agreement</a></div>
    </form>
    <p class="hint">This only sends your answer. Your signed terms stay the same.</p>
  </article>`;
}
